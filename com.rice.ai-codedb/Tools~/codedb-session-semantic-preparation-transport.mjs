// Single trusted prepare frame binding. It reuses an existing stdio transport
// writer; it does not create a reader, queue, business correlation table or
// qualification grant. The caller's existing reader must call acceptFrame.
import { canonical, equal, parseStrictBytes, ContractError } from './codedb-session-contract.mjs';

const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const hex = (v, n) => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);
const ref = v => typeof v === 'string' && v.length > 0 && Buffer.byteLength(v) <= 256 && !/[\x00-\x20\x7f]/.test(v);
const fail = code => { throw new ContractError(code, code); };
const copy = value => {
  const result = structuredClone(value);
  const freeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } };
  freeze(result); return result;
};
const common = ['project_identity', 'binding', 'provider_identity', 'host_source_id', 'profile'];
const requestKeys = [...common, 'preparation_id', 'challenge_nonce', 'deadline_proof', 'input_root',
  'model_manifest_sha256', 'model_input_bytes', 'files', 'limits'];
const responseCommon = ['kind', ...common, 'preparation_id', 'challenge_nonce', 'deadline_proof',
  'model_manifest_sha256', 'model_input_bytes', 'outcome', 'completed_ticks', 'evidence_ref'];
const successKeys = [...responseCommon, 'resource_generation', 'index_revision', 'vector_bytes', 'vector_count', 'dimensions'];
const failureKeys = [...responseCommon, 'reason'];

// The trusted owner's internal discriminator is consumed once at the wire
// boundary. It is never an optional compatibility field on the wire.
export function beginSemanticPreparation(owner, input) {
  const next = owner.begin(input);
  if (!exact(next, ['kind', ...requestKeys]) || next.kind !== 'semantic_prepare') fail('INCOMPATIBLE_SCHEMA');
  const { kind, ...request } = next;
  if (!hex(request.preparation_id, 32) || !hex(request.challenge_nonce, 64)
      || !ref(request.input_root) || !hex(request.model_manifest_sha256, 64)
      || !Number.isSafeInteger(request.model_input_bytes) || request.model_input_bytes < 1
      || !Array.isArray(request.files) || request.files.length !== 3
      || !exact(request.limits, ['maxModelBytes', 'maxVectorBytes', 'maxVectorCount', 'maxDimensions']))
    fail('INCOMPATIBLE_SCHEMA');
  return copy(request);
}

export function parseSemanticPreparationResponse(request, bytes, maxFrameBytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > maxFrameBytes || bytes.includes(10) || bytes.includes(13)) fail('INCOMPATIBLE_SCHEMA');
  const value = parseStrictBytes(bytes, maxFrameBytes);
  if (canonical(value) !== Buffer.from(bytes).toString('utf8')) fail('INCOMPATIBLE_SCHEMA');
  const id = `semantic.prepare.${request.preparation_id}`;
  if (!exact(value, ['jsonrpc', 'id', 'result']) || value.jsonrpc !== '2.0' || value.id !== id) fail('PROTOCOL_ERROR');
  const result = value.result, success = result?.outcome === 'Completed';
  if (!exact(result, success ? successKeys : failureKeys) || result.kind !== 'semantic_prepared'
      || !['Completed', 'Failed'].includes(result.outcome) || !hex(result.preparation_id, 32)
      || !hex(result.challenge_nonce, 64) || !ref(result.completed_ticks) || !ref(result.evidence_ref)
      || !success && !ref(result.reason)) fail('PROTOCOL_ERROR');
  if (!common.every(k => equal(result[k], request[k]))
      || result.preparation_id !== request.preparation_id || result.challenge_nonce !== request.challenge_nonce
      || !equal(result.deadline_proof, request.deadline_proof)
      || result.model_manifest_sha256 !== request.model_manifest_sha256 || result.model_input_bytes !== request.model_input_bytes)
    fail('BINDING_CONFLICT');
  if (success && (!ref(result.resource_generation) || !Number.isSafeInteger(result.index_revision) || result.index_revision < 1
      || !Number.isSafeInteger(result.vector_bytes) || result.vector_bytes < 0 || !Number.isSafeInteger(result.vector_count)
      || result.vector_count < 0 || !Number.isSafeInteger(result.dimensions) || result.dimensions < 1
      || result.vector_bytes !== result.vector_count * result.dimensions * 4)) fail('PROTOCOL_ERROR');
  return copy(result);
}

// A withdrawal refers to the original, actually completed resource generation;
// it is never a new readiness fact or a substitute for a missing terminal.
export function parseSemanticResourceInvalidation(request, terminal, bytes, maxFrameBytes) {
  if (!request || terminal?.outcome !== 'Completed') fail('PROTOCOL_ERROR');
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > maxFrameBytes || bytes.includes(10) || bytes.includes(13)) fail('INCOMPATIBLE_SCHEMA');
  const event = parseStrictBytes(bytes, maxFrameBytes);
  if (canonical(event) !== Buffer.from(bytes).toString('utf8')
      || !exact(event, ['jsonrpc', 'method', 'params']) || event.jsonrpc !== '2.0' || event.method !== 'codedb/semantic/resources-invalidated'
      || !exact(event.params, [...common, 'resource_generation', 'index_revision', 'reason', 'evidence_ref'])
      || !ref(event.params.resource_generation) || !Number.isSafeInteger(event.params.index_revision) || event.params.index_revision < 1
      || !ref(event.params.reason) || !ref(event.params.evidence_ref)) fail('PROTOCOL_ERROR');
  const params = event.params;
  if (!common.every(k => equal(params[k], request[k]))
      || params.resource_generation !== terminal.resource_generation || params.index_revision !== terminal.index_revision)
    fail('BINDING_CONFLICT');
  return copy(params);
}

export function createSemanticPreparationTransport(options) {
  if (!exact(options, ['owner', 'transport', 'publishCompletion', 'onResourceInvalidated', 'policy'])
      || !options.owner || typeof options.owner.begin !== 'function' || typeof options.owner.revoke !== 'function'
      || !options.transport || typeof options.transport.prepare !== 'function' || typeof options.transport.write !== 'function'
      || typeof options.publishCompletion !== 'function' || typeof options.onResourceInvalidated !== 'function'
      || !exact(options.policy, ['maxFrameBytes', 'maxWriteBytes'])
      || !Number.isSafeInteger(options.policy.maxFrameBytes) || options.policy.maxFrameBytes < 256
      || !Number.isSafeInteger(options.policy.maxWriteBytes) || options.policy.maxWriteBytes < options.policy.maxFrameBytes + 1)
    throw new TypeError('One original owner, writer, completion sink and bounded frame policy required.');
  const { owner, transport, publishCompletion, onResourceInvalidated } = options;
  const policy = Object.freeze({ ...options.policy });
  let request = null, wire = null, writePromise = null, writeCompleted = false, terminal = null;
  let invalidated = false, failed = null, revoked = false;
  const revoke = () => { if (!revoked) { revoked = true; try { owner.revoke(); } catch {} } };
  const api = Object.freeze({
    start(input) {
      if (request || failed || invalidated) fail(failed ?? (request ? 'BINDING_CONFLICT' : 'CAPABILITY_UNAVAILABLE'));
      request = beginSemanticPreparation(owner, input);
      const message = { jsonrpc: '2.0', id: `semantic.prepare.${request.preparation_id}`, method: 'codedb/semantic/prepare',
        params: { semantic_prepare_contract: 'codedb-semantic-prepare-v1', ...request } };
      const bytes = Buffer.from(canonical(message));
      if (bytes.length > policy.maxFrameBytes || bytes.length + 1 > policy.maxWriteBytes) fail('REQUEST_TOO_LARGE');
      wire = bytes;
      const token = transport.prepare(bytes); writePromise = Promise.resolve(transport.write(token));
      writePromise.then(() => { writeCompleted = true; }, () => { failed ??= 'WRITE_ERROR'; revoke(); });
      return Object.freeze({ id: message.id, bytes: Buffer.from(bytes), completion: api.completion });
    },
    acceptFrame(bytes) {
      if (!request || failed || invalidated || terminal) fail(failed ?? 'CAPABILITY_UNAVAILABLE');
      if (!writeCompleted) return false;
      try { terminal = parseSemanticPreparationResponse(request, bytes, policy.maxFrameBytes); } catch (e) { failed ??= e.code ?? 'PROTOCOL_ERROR'; revoke(); throw e; }
      publishCompletion(terminal); return true;
    },
    invalidate(event) {
      let params;
      try {
        if (failed || invalidated || !writeCompleted) fail('PROTOCOL_ERROR');
        params = parseSemanticResourceInvalidation(request, terminal, Buffer.from(canonical(event)), policy.maxFrameBytes);
      } catch (e) { failed ??= e.code ?? 'PROTOCOL_ERROR'; revoke(); throw e; }
      invalidated = true; revoke(); onResourceInvalidated(params);
      return true;
    },
    get completion() { return Object.freeze({ state: failed ? 'Failed' : invalidated ? 'Revoked' : terminal ? 'Settled' : writeCompleted ? 'AwaitingTerminal' : request ? 'Writing' : 'Created', writeCompleted, terminal: terminal ? copy(terminal) : null }); },
    get request() { return request ? copy(request) : null; },
    get wire() { return wire ? Buffer.from(wire) : null; },
  });
  return api;
}
