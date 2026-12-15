// Trusted qualification-owner port. It neither inspects model files nor grants
// real qualification from a tool list, a boolean, or these schema checks. Node
// checks its preparation witness and local eligibility; only the original worker
// checks the Manager's current resource identity when executing a query.
import { SessionAuthority } from './codedb-session-authority.mjs';
import { equal, ContractError } from './codedb-session-contract.mjs';
import { validateControlledProviderIdentity } from './codedb-session-controlled-retirement.mjs';

export const SEMANTIC_QUERY_PROFILE = 'controlled-semantic-query-v1';
export const SEMANTIC_QUERY_ROUTES = Object.freeze(['query.find', 'query.read', 'query.text_search', 'query.search', 'query.context']);
const common = ['project_identity', 'binding', 'provider_identity', 'host_source_id', 'profile'];
const witnessKeys = ['kind', ...common, 'resource_generation', 'model_manifest_sha256', 'index_revision', 'model_input_bytes',
  'vector_bytes', 'vector_count', 'dimensions', 'evidence_ref'];
const terminalKeys = ['kind', ...common, 'routes', 'evidence_ref'];
const policyKeys = ['maxModelBytes', 'maxVectorBytes', 'maxVectorCount', 'maxDimensions'];
const held = new WeakMap();
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw new ContractError(code, code); };
const integer = (v, lower = 0) => Number.isSafeInteger(v) && v >= lower;
const ref = v => typeof v === 'string' && v.length > 0 && Buffer.byteLength(v) <= 256 && !/[\x00-\x20\x7f]/.test(v);
const copy = value => {
  const result = structuredClone(value);
  const freeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } };
  freeze(result); return result;
};

export function createSemanticQueryQualification(options) {
  if (!exact(options, ['authority', 'target', 'hostSourceId', 'policy', 'source'])
      || !(options.authority instanceof SessionAuthority)
      || !exact(options.policy, policyKeys) || !policyKeys.every(k => integer(options.policy[k], 1))
      || !exact(options.source, ['terminalSettlement', 'preparationWitness'])
      || !['terminalSettlement', 'preparationWitness'].every(k => typeof options.source[k] === 'function')
      || typeof options.hostSourceId !== 'string' || !/^[0-9a-f]{32}$/.test(options.hostSourceId))
    throw new TypeError('Explicit bound qualification owner and finite resource policy required.');
  const { authority } = options, target = options.target;
  validateControlledProviderIdentity(target?.provider_identity);
  if (!target || target.project_identity !== authority.location.project_identity || !equal(target.binding, authority.binding)
      || typeof target.input_root !== 'string' || !target.input_root.length)
    throw new TypeError('Qualification target must belong to the current authority.');
  const context = copy({ project_identity: target.project_identity, binding: target.binding, provider_identity: target.provider_identity,
    host_source_id: options.hostSourceId, profile: SEMANTIC_QUERY_PROFILE });
  const policy = copy(options.policy), source = Object.freeze({ ...options.source }), inputRoot = target.input_root;
  let revoked = false, heldWitness = null;
  function current() {
    if (revoked || authority.unavailable || authority.location.project_identity !== context.project_identity
        || !equal(authority.binding, context.binding)) fail('CAPABILITY_UNAVAILABLE');
  }
  function readSource(name, request) {
    const result = source[name](request);
    if (result instanceof Promise) { result.catch(() => {}); fail('CAPABILITY_UNAVAILABLE'); }
    return result;
  }
  function bound(receipt) {
    if (!common.every(k => equal(receipt[k], context[k]))) fail('BINDING_CONFLICT');
  }
  const api = Object.freeze({
    checkCurrent(route) {
      // Current local admission/delivery qualification, not a synchronous read
      // of remote state or a claim that a delivered result is still latest.
      if (!SEMANTIC_QUERY_ROUTES.includes(route)) fail('CAPABILITY_UNAVAILABLE');
      current();
      const request = Object.freeze({ ...context, route });
      const terminal = readSource('terminalSettlement', request);
      if (!exact(terminal, terminalKeys) || terminal.kind !== 'terminal_settlement'
          || !Array.isArray(terminal.routes) || !equal(terminal.routes, SEMANTIC_QUERY_ROUTES) || !ref(terminal.evidence_ref))
        fail('CAPABILITY_UNAVAILABLE');
      bound(terminal);
      if (route !== 'query.search' && route !== 'query.context') { current(); return; }
      const receipt = readSource('preparationWitness', request);
      if (!exact(receipt, witnessKeys) || receipt.kind !== 'semantic_preparation_witness'
          || !ref(receipt.resource_generation) || !/^[0-9a-f]{64}$/.test(receipt.model_manifest_sha256)
          || !integer(receipt.index_revision, 1) || !integer(receipt.model_input_bytes, 1) || receipt.model_input_bytes > policy.maxModelBytes
          || !integer(receipt.vector_bytes) || receipt.vector_bytes > policy.maxVectorBytes
          || !integer(receipt.vector_count) || receipt.vector_count > policy.maxVectorCount
          || !integer(receipt.dimensions, 1) || receipt.dimensions > policy.maxDimensions || !ref(receipt.evidence_ref))
        fail('CAPABILITY_UNAVAILABLE');
      bound(receipt);
      const vectorBytes = receipt.vector_count * receipt.dimensions * 4;
      if (!Number.isSafeInteger(vectorBytes) || receipt.vector_bytes !== vectorBytes) fail('CAPABILITY_UNAVAILABLE');
      // One original prepared generation. Neither repeated calls nor a
      // replacement callback can automatically promote a changed witness.
      const binding = copy(Object.fromEntries(witnessKeys.filter(k => k !== 'evidence_ref').map(k => [k, receipt[k]])));
      if (heldWitness && !equal(heldWitness, binding)) { revoked = true; fail('BINDING_CONFLICT'); }
      heldWitness ??= binding;
      current();
    },
    revoke() { revoked = true; },
  });
  held.set(api, { authority, context, inputRoot }); return api;
}

export function requireSemanticQueryQualification(qualification, expected) {
  const record = held.get(qualification);
  const keys = Object.keys(expected ?? {});
  if (!record || !keys.includes('authority') || keys.some(k => !['authority', 'target', 'hostSourceId'].includes(k))
      || record.authority !== expected.authority) throw new TypeError('Original semantic qualification owner required.');
  if (Object.hasOwn(expected, 'target') && (!expected.target || expected.target.project_identity !== record.context.project_identity
      || !equal(expected.target.binding, record.context.binding) || !equal(expected.target.provider_identity, record.context.provider_identity)
      || expected.target.input_root !== record.inputRoot)
      || expected.hostSourceId !== undefined && expected.hostSourceId !== record.context.host_source_id)
    throw new TypeError('Semantic qualification belongs to another target or host.');
  return qualification;
}
