// Trusted composition boundary only. No file IO, wire reader, dispatch, model
// decoder, worker or queue. Actual completion supplies a preparation witness;
// remote current-cache validation belongs to the original executing worker.
import { equal, canonical, ContractError } from './codedb-session-contract.mjs';
import { validateDeadlineProof } from './codedb-session-lifecycle.mjs';
import { SEMANTIC_QUERY_PROFILE, SEMANTIC_QUERY_ROUTES } from './codedb-session-semantic-query-qualification.mjs';
import { requireVerifiedSemanticInput } from './codedb-session-semantic-model-input.mjs';

const owners = new WeakMap();
const commonKeys = ['project_identity', 'binding', 'provider_identity', 'host_source_id', 'profile'];
const resourceKeys = ['resource_generation', 'model_manifest_sha256', 'index_revision', 'model_input_bytes',
  'vector_bytes', 'vector_count', 'dimensions'];
const correlationKeys = [...commonKeys, 'preparation_id', 'challenge_nonce', 'deadline_proof', 'model_manifest_sha256', 'model_input_bytes'];
const resourcePolicyKeys = ['maxModelBytes', 'maxVectorBytes', 'maxVectorCount', 'maxDimensions'];
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => {
    const d = Object.getOwnPropertyDescriptor(v, k); return d && Object.hasOwn(d, 'value') && d.enumerable;
  });
const integer = (v, lower = 0) => Number.isSafeInteger(v) && v >= lower;
const hex = (v, n) => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);
const ref = v => typeof v === 'string' && v.length > 0 && Buffer.byteLength(v) <= 256 && !/[\x00-\x20\x7f]/.test(v);
const ticks = v => typeof v === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(v) && BigInt(v) <= 9223372036854775807n;
const fail = code => { throw new ContractError(code, code); };
const copy = value => {
  const result = structuredClone(value);
  const freeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } };
  freeze(result); return result;
};

// Bind the existing channel's actual terminal publication to the original
// preparation owner. The sole channel revokes this owner on invalidation/loss.
// Its witness is not a remote-current claim or independent terminal qualification.
// This creates no reader, request queue or second resource owner.
export function createSemanticResourcePreparationBinding(options) {
  if (!exact(options, ['authority', 'target', 'hostSourceId', 'verifiedInput', 'clock', 'read', 'policy', 'source'])
      || !exact(options.source, ['terminalSettlement'])
      || !Object.values(options.source).every(f => typeof f === 'function'))
    throw new TypeError('Explicit independent terminal source required.');
  const terminalSettlement = options.source.terminalSettlement.bind(options.source);
  let completion = null, published = false;
  const owner = createSemanticResourcePreparationOwner({ ...options, source: {
    terminalSettlement, readCompletion: () => completion,
  } });
  const maxReceiptBytes = options.policy.maxReceiptBytes;
  return Object.freeze({ owner,
    publishCompletion(value) {
      if (!owner.resources.preparationHeld) fail('CAPABILITY_UNAVAILABLE');
      if (published) { owner.revoke(); fail('BINDING_CONFLICT'); }
      published = true;
      // An actual correlated terminal remains observable even after revocation;
      // observe() can settle its original ownership but can never regrant it.
      try {
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || Buffer.byteLength(canonical(value)) > maxReceiptBytes) fail('INCOMPATIBLE_SCHEMA');
        completion = copy(value);
        return owner.observe();
      } catch (e) { owner.revoke(); throw e; }
    },
  });
}

export function createSemanticResourcePreparationOwner(options) {
  if (!exact(options, ['authority', 'target', 'hostSourceId', 'verifiedInput', 'clock', 'read', 'policy', 'source'])
      || !exact(options.policy, [...resourcePolicyKeys, 'maxReceiptBytes'])
      || !Object.values(options.policy).every(n => integer(n, 1))
      || !options.clock || typeof options.clock.check !== 'function' || !options.clock.binding
      || typeof options.read !== 'function' || !exact(options.source, ['terminalSettlement', 'readCompletion'])
      || !Object.values(options.source).every(f => typeof f === 'function'))
    throw new TypeError('Verified model input, original clock and trusted preparation sources required.');
  const { authority, clock, read } = options;
  const inputExpected = Object.freeze({ authority, target: copy(options.target), hostSourceId: options.hostSourceId });
  const facts = requireVerifiedSemanticInput(options.verifiedInput,
    inputExpected);
  const verifiedInput = options.verifiedInput;
  if (facts.profile !== SEMANTIC_QUERY_PROFILE || facts.model_input_bytes > options.policy.maxModelBytes
      || !equal(clock.binding, authority.lifecycleClock?.binding))
    throw new TypeError('Current authority clock and bounded verified model input required.');
  if (owners.has(authority)) throw new TypeError('One semantic preparation owner for this authority lifetime.');
  const context = copy(Object.fromEntries(commonKeys.map(k => [k, facts[k]])));
  const policy = copy(options.policy), sources = Object.freeze({ ...options.source });
  let state = 'Created', request = null, begun = null, previous = null, pending = false, revoked = false;
  let prepared = null, terminalSeen = false, firstFailure = null;
  const recordFailure = code => { firstFailure ??= code; if (!revoked) state = 'Unconfirmed'; };
  const revoke = () => { revoked = true; state = 'Revoked'; };
  const currentAuthority = () => {
    if (revoked || authority.unavailable || authority.location.project_identity !== context.project_identity
        || !equal(authority.binding, context.binding)) { revoke(); fail('CAPABILITY_UNAVAILABLE'); }
    try { requireVerifiedSemanticInput(verifiedInput, inputExpected); } catch (e) { revoke(); throw e; }
  };
  const bound = v => { if (!commonKeys.every(k => equal(v[k], context[k]))) fail('BINDING_CONFLICT'); };
  const syncRead = (name, input) => {
    const value = sources[name](input);
    if (value instanceof Promise) { value.catch(() => {}); fail('CAPABILITY_UNAVAILABLE'); }
    return value;
  };
  const sample = proof => {
    const value = read();
    if (!exact(value, ['ticks', 'frequency']) || typeof value.ticks !== 'bigint' || typeof value.frequency !== 'bigint'
        || value.ticks < 0n || value.ticks > 9223372036854775807n || value.frequency <= 0n
        || value.frequency.toString() !== proof.frequency || previous !== null && value.ticks < previous)
      fail('BACKEND_UNAVAILABLE');
    previous = value.ticks; return value.ticks;
  };
  const fresh = proof => {
    if (!clock.check(proof)) fail('STALE_OPERATION');
    const now = sample(proof);
    if (now >= BigInt(proof.deadline_ticks) - 1n) fail('STALE_OPERATION');
    return now;
  };
  const validResources = value => {
    // The correlated original worker supplies its actual index revision.
    // Model release facts cannot predict it; the witness below captures it once.
    if (!ref(value.resource_generation) || value.resource_generation !== facts.model_generation || value.model_manifest_sha256 !== facts.model_manifest_sha256
        || value.model_input_bytes !== facts.model_input_bytes || !integer(value.index_revision, 1)
        || value.dimensions !== facts.dimensions
        || !integer(value.vector_count) || value.vector_count > policy.maxVectorCount
        || !integer(value.dimensions, 1) || value.dimensions > policy.maxDimensions
        || !integer(value.vector_bytes) || value.vector_bytes > policy.maxVectorBytes)
      fail('CAPABILITY_UNAVAILABLE');
    const bytes = value.vector_count * value.dimensions * 4;
    if (!Number.isSafeInteger(bytes) || bytes !== value.vector_bytes) fail('CAPABILITY_UNAVAILABLE');
  };
  const observe = () => {
    if (!request) fail('CAPABILITY_UNAVAILABLE');
    if (terminalSeen) {
      currentAuthority();
      if (!prepared) fail('CAPABILITY_UNAVAILABLE');
      return prepared;
    }
    // Read a possible original terminal even after timeout/revocation. Null is
    // unknown and never releases ownership or supplies a resource qualification.
    let response;
    try {
      response = syncRead('readCompletion', request);
      if (response === null) {
        if (!revoked) { currentAuthority(); fresh(request.deadline_proof); }
        return null;
      }
      const success = response?.outcome === 'Completed';
      const resultKeys = success
        ? ['resource_generation', 'index_revision', 'vector_bytes', 'vector_count', 'dimensions'] : ['reason'];
      if (!exact(response, ['kind', ...correlationKeys, 'outcome', ...resultKeys, 'completed_ticks', 'evidence_ref'])
          || response.kind !== 'semantic_prepared' || !['Completed', 'Failed'].includes(response.outcome)
          || !ticks(response.completed_ticks) || !ref(response.evidence_ref) || !success && !ref(response.reason)
          || Buffer.byteLength(canonical(response)) > policy.maxReceiptBytes)
        fail('INCOMPATIBLE_SCHEMA');
      if (!correlationKeys.every(k => equal(response[k], request[k]))) fail('BINDING_CONFLICT');
      // A correlated actual terminal is settled even if its resources or time
      // fail qualification. This does not grant permission for a replacement.
      terminalSeen = true; pending = false;
      const completed = BigInt(response.completed_ticks), now = sample(request.deadline_proof);
      if (completed < begun || completed > now) fail('BINDING_CONFLICT');
      currentAuthority(); fresh(request.deadline_proof);
      if (completed >= BigInt(request.deadline_proof.deadline_ticks) - 1n) fail('STALE_OPERATION');
      if (!success) fail('CAPABILITY_UNAVAILABLE');
      validResources(response);
      prepared = copy({ kind: 'semantic_preparation_witness', ...context,
        ...Object.fromEntries(resourceKeys.map(k => [k, response[k]])), evidence_ref: response.evidence_ref });
      fresh(request.deadline_proof); currentAuthority(); state = 'PreparedWitness';
      return prepared;
    } catch (error) {
      prepared = null; recordFailure(error?.code ?? 'CAPABILITY_UNAVAILABLE');
      // No completion may be promoted after any preparation uncertainty.
      revoke(); throw error;
    }
  };
  const validateSourceRequest = value => {
    if (!exact(value, [...commonKeys, 'route']) || !SEMANTIC_QUERY_ROUTES.includes(value.route)) fail('CAPABILITY_UNAVAILABLE');
    bound(value); currentAuthority();
  };
  const source = Object.freeze({
    terminalSettlement(value) {
      validateSourceRequest(value);
      const receipt = syncRead('terminalSettlement', value);
      if (!exact(receipt, ['kind', ...commonKeys, 'routes', 'evidence_ref']) || receipt.kind !== 'terminal_settlement'
          || !equal(receipt.routes, SEMANTIC_QUERY_ROUTES) || !ref(receipt.evidence_ref)) fail('CAPABILITY_UNAVAILABLE');
      bound(receipt); currentAuthority(); return copy(receipt);
    },
    preparationWitness(value) {
      validateSourceRequest(value);
      if (!prepared || state !== 'PreparedWitness') fail('CAPABILITY_UNAVAILABLE');
      // Only original preparation and local non-revocation are asserted here.
      // A delayed invalidation cannot make this a synchronous remote sample.
      currentAuthority(); return prepared;
    }
  });
  const api = Object.freeze({
    begin(input) {
      if (request) fail('BINDING_CONFLICT');
      currentAuthority();
      if (!exact(input, ['preparation_id', 'challenge_nonce', 'deadline_proof']) || !hex(input.preparation_id, 32)
          || !hex(input.challenge_nonce, 64)) fail('INCOMPATIBLE_SCHEMA');
      validateDeadlineProof(input.deadline_proof);
      if (!equal(input.deadline_proof, facts.deadline_proof)) fail('BINDING_CONFLICT');
      if (!Object.keys(clock.binding).every(k => input.deadline_proof[k] === clock.binding[k])) fail('BINDING_CONFLICT');
      const captured = copy(input); begun = fresh(captured.deadline_proof);
      const wire = copy({ kind: 'semantic_prepare', ...context, ...captured, input_root: facts.input_root,
        model_manifest_sha256: facts.model_manifest_sha256, model_input_bytes: facts.model_input_bytes, files: facts.files,
        limits: Object.fromEntries(resourcePolicyKeys.map(k => [k, policy[k]])) });
      if (Buffer.byteLength(canonical(wire)) > policy.maxReceiptBytes) fail('REQUEST_TOO_LARGE');
      request = wire; pending = true; state = 'Preparing'; return request;
    },
    observe, source, revoke,
    get resources() { return Object.freeze({ state, preparationHeld: request !== null, unknownPending: pending,
      terminalObserved: terminalSeen, preparationWitnessHeld: prepared !== null && !revoked, revoked, firstFailure }); }
  });
  owners.set(authority, api); return api;
}
