// D1 host-control exact contract primitives.
// This module is deliberately transport-agnostic: it validates and signs one
// framed request/response without launching a process or touching Unity state.
import crypto from 'node:crypto';
import { canonical, equal, hashBytes, parseDocument, parseStrictBytes, validateBinding, validateDefinition } from './codedb-session-contract.mjs';

export const HOST_SCHEMA_VERSION = 1;
export const HOST_MAX_BODY_BYTES = 65536;
export const HOST_MAX_FRAME_BYTES = 524288;
export const HOST_ID = /^[0-9a-f]{32}$/;
export const HOST_NONCE = /^[0-9a-f]{64}$/;
export const HOST_SHA256 = /^[0-9a-f]{64}$/;
export const HOST_METHODS = Object.freeze({
  'snapshot.read': [], 'snapshot.subscribe': [],
  'snapshot.next': ['subscription_id', 'wait_ms'],
  'snapshot.unsubscribe': ['subscription_id'], 'session.detach': [],
  'editor.challenge': ['recover_drain_id'], 'editor.respond': ['qualification_id', 'server_nonce'], 'editor.retire': [],
  'work.submit': ['operation_key', 'kind', 'route', 'scope', 'payload_json', 'payload_sha256', 'expected_snapshot_revision', 'request_ms'],
  'work.wait': ['membership_id', 'wait_ms'], 'work.cancel': ['membership_id']
});
export const HOST_ROLES = Object.freeze(['Editor', 'MCP', 'Viewer']);
export const HOST_ERROR_CODES = Object.freeze([
  'HOST_SCHEMA_INVALID', 'AUTHENTICATION_FAILED', 'BINDING_CONFLICT', 'ROLE_FORBIDDEN',
  'REPLAY_REJECTED', 'BUSY', 'CAPABILITY_UNAVAILABLE', 'EDITOR_OFFLINE', 'STALE_OPERATION',
  'OPERATION_CONFLICT', 'DRAIN_TIMEOUT', 'FRAME_TOO_LARGE', 'RESPONSE_TOO_LARGE',
  'PATH_REJECTED', 'BACKEND_UNAVAILABLE'
]);
export const HOST_WORK_FAILURE_REASONS = Object.freeze(['DEADLINE_EXCEEDED', 'EDITOR_OFFLINE', 'OWNER_FAILED',
  'INVALID_EXECUTION_RECEIPT', 'DRAIN_TIMEOUT', 'CLOCK_PROOF_INVALID', 'CLOCK_BINDING_MISMATCH',
  'CLOCK_UNAVAILABLE', 'PERMISSION_DENIED', 'AUTHORITY_RETIRING', 'BACKEND_UNAVAILABLE']);

export class HostContractError extends Error {
  constructor(code, message) { super(message); this.name = 'HostContractError'; this.code = code; }
}
const fail = (code, message) => { throw new HostContractError(code, message); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys, name) => {
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key)))
    fail('HOST_SCHEMA_INVALID', `${name} fields differ.`);
};
const integer = (value, name, { positive = false, nullable = false } = {}) => {
  if (nullable && value === null) return;
  if (!Number.isSafeInteger(value) || (positive ? value <= 0 : value < 0)) fail('HOST_SCHEMA_INVALID', `${name} is not an exact integer.`);
};
const id = (value, name) => { if (typeof value !== 'string' || !HOST_ID.test(value)) fail('HOST_SCHEMA_INVALID', `${name} has invalid id shape.`); };
const nonce = (value, name) => { if (typeof value !== 'string' || !HOST_NONCE.test(value)) fail('HOST_SCHEMA_INVALID', `${name} has invalid nonce shape.`); };
const sha256 = (value, name) => { if (typeof value !== 'string' || !HOST_SHA256.test(value)) fail('HOST_SCHEMA_INVALID', `${name} has invalid sha256 shape.`); };
const utf8Canonical = (value, name, maximum = HOST_MAX_BODY_BYTES) => {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') === 0 || Buffer.byteLength(value, 'utf8') > maximum)
    fail('HOST_SCHEMA_INVALID', `${name} is not a bounded non-empty string.`);
  let parsed;
  try { parsed = parseStrictBytes(Buffer.from(value, 'utf8'), maximum); }
  catch (error) { fail('HOST_SCHEMA_INVALID', `${name} is not strict JSON: ${error.message}`); }
  if (canonical(parsed) !== value) fail('HOST_SCHEMA_INVALID', `${name} is not canonical JSON.`);
  return parsed;
};
const routeKind = value => {
  if (!['query', 'observation', 'mutation'].includes(value)) fail('HOST_SCHEMA_INVALID', 'Invalid work kind.');
};
const identityKeys = ['schema_version', 'kind', 'project_identity', 'binding'];
const authenticatedIdentityKeys = [...identityKeys, 'endpoint_epoch'];
function identityDocument(value, keys, tag) {
  exactKeys(value, keys, tag);
  if (value.schema_version !== 1 || value.kind !== tag) fail('HOST_SCHEMA_INVALID', 'Invalid document tag.');
  if (typeof value.project_identity !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(value.project_identity)) fail('HOST_SCHEMA_INVALID', 'Invalid project identity.');
  try { validateBinding(value.binding); } catch (error) { fail('HOST_SCHEMA_INVALID', `Invalid binding: ${error.message}`); }
  if (keys.includes('endpoint_epoch')) id(value.endpoint_epoch, 'endpoint_epoch');
}
function role(value) { if (!HOST_ROLES.includes(value)) fail('HOST_SCHEMA_INVALID', 'Invalid role.'); }
function scopes(value) {
  const routes = ['query.find', 'query.search', 'query.text_search', 'query.read', 'query.context', 'observation.integration',
    'mutation.install', 'mutation.repair', 'mutation.upgrade', 'mutation.uninstall'];
  if (!Array.isArray(value) || value.length > routes.length || new Set(value).size !== value.length
      || !value.every(scope => routes.includes(scope))) fail('HOST_SCHEMA_INVALID', 'Invalid finite route scopes.');
}
function proof(value) { sha256(value, 'proof'); }

export function validateEndpoint(value) {
  identityDocument(value, [...authenticatedIdentityKeys, 'pipe_name', 'host_protocol_version'], 'codedb_session_endpoint');
  if (value.host_protocol_version !== 1 || typeof value.pipe_name !== 'string' || !/^[\x21-\x7e]+$/.test(value.pipe_name)
      || Buffer.byteLength(value.pipe_name) > HOST_MAX_FRAME_BYTES - 4) fail('HOST_SCHEMA_INVALID', 'Invalid endpoint pipe/version.');
  return value;
}
export function validateMcpCapability(value) {
  identityDocument(value, [...authenticatedIdentityKeys, 'credential_id', 'principal_id', 'role', 'scopes', 'secret'], 'codedb_mcp_capability');
  id(value.credential_id, 'credential_id'); id(value.principal_id, 'principal_id'); nonce(value.secret, 'secret'); scopes(value.scopes);
  if (value.role !== 'MCP' || value.scopes.some(scope => !scope.startsWith('query.'))) fail('HOST_SCHEMA_INVALID', 'MCP capability role/scope differs.');
  return value;
}
export function validateRoleCapability(value, expectedRole) {
  identityDocument(value, [...authenticatedIdentityKeys, 'credential_id', 'principal_id', 'role', 'scopes', 'secret'], 'codedb_role_capability');
  id(value.credential_id, 'credential_id'); id(value.principal_id, 'principal_id'); nonce(value.secret, 'secret'); scopes(value.scopes);
  if (!['Editor', 'Viewer'].includes(expectedRole) || value.role !== expectedRole) fail('HOST_SCHEMA_INVALID', 'Role capability position differs.');
  return value;
}
export function validateBootstrapRequest(value) {
  identityDocument(value, [...identityKeys, 'bootstrap_nonce', 'package_content_sha256'], 'codedb_host_bootstrap');
  nonce(value.bootstrap_nonce, 'bootstrap_nonce'); sha256(value.package_content_sha256, 'package_content_sha256');
  return value;
}
export function validateBootstrapResult(value) {
  identityDocument(value, [...identityKeys, 'bootstrap_nonce', 'endpoint', 'editor_capability', 'viewer_capability'], 'codedb_host_bootstrap_result');
  nonce(value.bootstrap_nonce, 'bootstrap_nonce'); validateEndpoint(value.endpoint);
  validateRoleCapability(value.editor_capability, 'Editor'); validateRoleCapability(value.viewer_capability, 'Viewer');
  for (const nested of [value.endpoint, value.editor_capability, value.viewer_capability]) {
    if (nested.project_identity !== value.project_identity || !equal(nested.binding, value.binding)
        || nested.endpoint_epoch !== value.endpoint.endpoint_epoch) fail('BINDING_CONFLICT', 'Bootstrap nested identity differs.');
  }
  if (value.editor_capability.credential_id === value.viewer_capability.credential_id
      || value.editor_capability.secret === value.viewer_capability.secret) fail('HOST_SCHEMA_INVALID', 'Role capability credentials must be independent.');
  return value;
}
export function validateHello(value) {
  identityDocument(value, [...authenticatedIdentityKeys, 'credential_id', 'role', 'client_nonce'], 'codedb_host_hello');
  id(value.credential_id, 'credential_id'); role(value.role); nonce(value.client_nonce, 'client_nonce'); return value;
}
export function validateChallenge(value) {
  identityDocument(value, [...authenticatedIdentityKeys, 'credential_id', 'client_nonce', 'server_nonce', 'proof'], 'codedb_host_challenge');
  id(value.credential_id, 'credential_id'); nonce(value.client_nonce, 'client_nonce'); nonce(value.server_nonce, 'server_nonce'); proof(value.proof); return value;
}
export function validateAuthenticate(value) {
  exactKeys(value, ['schema_version', 'kind', 'credential_id', 'client_nonce', 'server_nonce', 'proof'], 'authenticate');
  if (value.schema_version !== 1 || value.kind !== 'codedb_host_authenticate') fail('HOST_SCHEMA_INVALID', 'Invalid authenticate tag.');
  id(value.credential_id, 'credential_id'); nonce(value.client_nonce, 'client_nonce'); nonce(value.server_nonce, 'server_nonce'); proof(value.proof); return value;
}
export function validateAuthenticated(value) {
  identityDocument(value, [...authenticatedIdentityKeys, 'credential_id', 'session_id', 'principal_id', 'role', 'scopes', 'client_nonce', 'server_nonce', 'proof'], 'codedb_host_authenticated');
  id(value.credential_id, 'credential_id'); id(value.session_id, 'session_id'); id(value.principal_id, 'principal_id');
  role(value.role); scopes(value.scopes); nonce(value.client_nonce, 'client_nonce'); nonce(value.server_nonce, 'server_nonce'); proof(value.proof); return value;
}
export function handshakeSignedObject(hello, challenge) {
  validateHello(hello); validateChallenge(challenge);
  if (hello.project_identity !== challenge.project_identity || !equal(hello.binding, challenge.binding)
      || hello.endpoint_epoch !== challenge.endpoint_epoch || hello.credential_id !== challenge.credential_id
      || hello.client_nonce !== challenge.client_nonce) fail('BINDING_CONFLICT', 'Handshake transcripts differ.');
  return { hello, challenge: unsigned(challenge) };
}

export function unsigned(value) {
  if (!object(value)) fail('HOST_SCHEMA_INVALID', 'Signed value must be an object.');
  const copy = { ...value }; delete copy.proof; return copy;
}

export function transcript(context, value) {
  if (typeof context !== 'string' || context.length === 0 || context.includes('\0')) fail('HOST_SCHEMA_INVALID', 'Invalid HMAC context.');
  return Buffer.concat([Buffer.from(context, 'utf8'), Buffer.from([0]), Buffer.from(canonical(unsigned(value)), 'utf8')]);
}

export function proofFor(context, value, secret) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32) fail('HOST_SCHEMA_INVALID', 'Credential secret must be 32 raw bytes.');
  return crypto.createHmac('sha256', secret).update(transcript(context, value)).digest('hex');
}

export function withProof(context, value, secret) {
  const result = { ...unsigned(value), proof: proofFor(context, value, secret) };
  return Object.freeze(result);
}

export function verifyProof(context, value, secret) {
  if (!object(value) || typeof value.proof !== 'string' || !/^[0-9a-f]{64}$/.test(value.proof)) return false;
  const expected = proofFor(context, value, secret);
  return crypto.timingSafeEqual(Buffer.from(value.proof, 'hex'), Buffer.from(expected, 'hex'));
}

export function validateHostRequest(value) {
  exactKeys(value, ['schema_version', 'kind', 'request_id', 'project_identity', 'binding', 'endpoint_epoch', 'session_id', 'sequence', 'method', 'payload', 'proof'], 'request');
  if (value.schema_version !== HOST_SCHEMA_VERSION || value.kind !== 'codedb_host_request') fail('HOST_SCHEMA_INVALID', 'Invalid request tag.');
  id(value.request_id, 'request_id'); id(value.endpoint_epoch, 'endpoint_epoch'); id(value.session_id, 'session_id');
  if (typeof value.project_identity !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(value.project_identity)) fail('HOST_SCHEMA_INVALID', 'Invalid project identity.');
  try { validateBinding(value.binding); } catch (error) { fail('HOST_SCHEMA_INVALID', `Invalid binding: ${error.message}`); }
  integer(value.sequence, 'sequence', { positive: true });
  if (typeof value.method !== 'string' || !Object.hasOwn(HOST_METHODS, value.method)) fail('HOST_SCHEMA_INVALID', 'Unknown method.');
  if (typeof value.proof !== 'string' || !/^[0-9a-f]{64}$/.test(value.proof)) fail('HOST_SCHEMA_INVALID', 'Invalid proof.');
  validateMethodPayload(value.method, value.payload);
  return value;
}

export function validateMethodPayload(method, payload) {
  if (!Object.hasOwn(HOST_METHODS, method)) fail('HOST_SCHEMA_INVALID', 'Unknown method.');
  const keys = HOST_METHODS[method]; exactKeys(payload, keys, `${method} payload`);
  if (method === 'snapshot.next') { id(payload.subscription_id, 'subscription_id'); integer(payload.wait_ms, 'wait_ms', { positive: true }); }
  if (method === 'snapshot.unsubscribe') id(payload.subscription_id, 'subscription_id');
  if (method === 'editor.challenge' && payload.recover_drain_id !== null) id(payload.recover_drain_id, 'recover_drain_id');
  if (method === 'editor.respond') { id(payload.qualification_id, 'qualification_id'); nonce(payload.server_nonce, 'server_nonce'); }
  if (method === 'work.wait') { id(payload.membership_id, 'membership_id'); integer(payload.wait_ms, 'wait_ms', { positive: true }); }
  if (method === 'work.cancel') id(payload.membership_id, 'membership_id');
  if (method === 'work.submit') {
    routeKind(payload.kind);
    if (typeof payload.operation_key !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(payload.operation_key)) fail('HOST_SCHEMA_INVALID', 'Invalid operation_key.');
    if (!['query.find', 'query.search', 'query.text_search', 'query.read', 'query.context', 'observation.integration',
      'mutation.install', 'mutation.repair', 'mutation.upgrade', 'mutation.uninstall'].includes(payload.route)
        || !payload.route.startsWith(`${payload.kind}.`)) fail('HOST_SCHEMA_INVALID', 'Invalid route.');
    if (typeof payload.scope !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(payload.scope)) fail('HOST_SCHEMA_INVALID', 'Invalid scope.');
    sha256(payload.payload_sha256, 'payload_sha256'); utf8Canonical(payload.payload_json, 'payload_json');
    if (hashBytes(Buffer.from(payload.payload_json, 'utf8')) !== payload.payload_sha256) fail('HOST_SCHEMA_INVALID', 'payload_sha256 mismatch.');
    integer(payload.expected_snapshot_revision, 'expected_snapshot_revision', { positive: true }); integer(payload.request_ms, 'request_ms', { positive: true });
  }
  return payload;
}

// Envelope only. Method-aware error/result unions remain blocked by the exact
// draft's conflicting snapshot error representations; callers must not treat
// this as a complete response validator or an authenticated transport endpoint.
export function validateHostResponseEnvelope(value) {
  exactKeys(value, ['schema_version', 'kind', 'request_id', 'project_identity', 'binding', 'endpoint_epoch', 'session_id', 'sequence', 'status', 'payload', 'proof'], 'response');
  if (value.schema_version !== HOST_SCHEMA_VERSION || value.kind !== 'codedb_host_response') fail('HOST_SCHEMA_INVALID', 'Invalid response tag.');
  id(value.request_id, 'request_id'); id(value.endpoint_epoch, 'endpoint_epoch'); id(value.session_id, 'session_id');
  if (typeof value.project_identity !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(value.project_identity)) fail('HOST_SCHEMA_INVALID', 'Invalid project identity.');
  try { validateBinding(value.binding); } catch (error) { fail('HOST_SCHEMA_INVALID', `Invalid binding: ${error.message}`); }
  integer(value.sequence, 'sequence', { positive: true });
  if (!['Ok', 'Rejected', 'Busy', 'Cancelled', 'DeadlineExceeded', 'Closed'].includes(value.status)) fail('HOST_SCHEMA_INVALID', 'Invalid response status.');
  if (!object(value.payload)) fail('HOST_SCHEMA_INVALID', 'Response payload must be an object.');
  if (typeof value.proof !== 'string' || !/^[0-9a-f]{64}$/.test(value.proof)) fail('HOST_SCHEMA_INVALID', 'Invalid proof.');
  return value;
}

// Method-specific closed unions. A successful codec result alone never grants
// Editor qualification or proves a business owner/real transport is available.
export function validateHostResponse(value, method) {
  validateHostResponseEnvelope(value);
  if (!Object.hasOwn(HOST_METHODS, method)) fail('HOST_SCHEMA_INVALID', 'Unknown response method.');
  const payload = value.payload;
  if (['Cancelled', 'DeadlineExceeded', 'Closed'].includes(value.status)) { exactKeys(payload, [], 'local wait end'); return value; }
  if (value.status !== 'Ok') {
    if (payload.kind === 'codedb_error') {
      if (!['snapshot.read', 'snapshot.next', 'snapshot.subscribe'].includes(method)) fail('HOST_SCHEMA_INVALID', 'Frozen C error outside snapshot method.');
      let parsed; try { parsed = parseDocument(Buffer.from(canonical(payload)), 'snapshot-wire'); }
      catch { fail('HOST_SCHEMA_INVALID', 'Invalid frozen snapshot error.'); }
      if (parsed.kind !== 'codedb_error' || value.status !== (parsed.code === 'BUSY' ? 'Busy' : 'Rejected')
          || parsed.project_identity !== value.project_identity || !equal(parsed.binding, value.binding)) fail('HOST_SCHEMA_INVALID', 'Snapshot error envelope differs.');
    } else {
      exactKeys(payload, ['code', 'retry_after_ms'], 'host error');
      if (!HOST_ERROR_CODES.includes(payload.code) || value.status !== (payload.code === 'BUSY' ? 'Busy' : 'Rejected')) fail('HOST_SCHEMA_INVALID', 'Invalid host error/status.');
      integer(payload.retry_after_ms, 'retry_after_ms', { nullable: true });
    }
    return value;
  }
  if (['snapshot.read', 'snapshot.next'].includes(method)) {
    exactKeys(payload, ['snapshot_json', 'snapshot_revision'], 'snapshot result');
    const parsed = utf8Canonical(payload.snapshot_json, 'snapshot_json');
    let snapshot; try { snapshot = parseDocument(Buffer.from(canonical(parsed)), 'snapshot-wire'); validateDefinition(payload.snapshot_revision, 'snapshot-wire', 'revision'); }
    catch { fail('HOST_SCHEMA_INVALID', 'Invalid strict snapshot result.'); }
    if (snapshot.kind !== 'codedb_snapshot' || snapshot.snapshot_revision !== payload.snapshot_revision
        || snapshot.project_identity !== value.project_identity || !equal(snapshot.binding, value.binding)) fail('HOST_SCHEMA_INVALID', 'Snapshot result identity/revision differs.');
  } else if (method === 'snapshot.subscribe') { exactKeys(payload, ['subscription_id'], 'subscribe result'); id(payload.subscription_id, 'subscription_id'); }
  else if (['snapshot.unsubscribe', 'session.detach'].includes(method)) {
    exactKeys(payload, ['closed'], 'close result'); if (payload.closed !== true) fail('HOST_SCHEMA_INVALID', 'closed must be true.');
  } else if (method === 'editor.challenge') {
    exactKeys(payload, ['qualification_id', 'server_nonce'], 'qualification challenge');
    id(payload.qualification_id, 'qualification_id'); nonce(payload.server_nonce, 'server_nonce');
  } else if (method === 'editor.respond') {
    exactKeys(payload, ['accepted'], 'qualification result');
    if (payload.accepted !== true) fail('HOST_SCHEMA_INVALID', 'accepted must be true on success.');
  } else if (method === 'editor.retire') {
    exactKeys(payload, ['disposition'], 'editor retirement result');
    if (payload.disposition !== 'Accepted') fail('HOST_SCHEMA_INVALID', 'Retirement was not accepted.');
  } else if (method === 'work.submit') {
    exactKeys(payload, ['operation_id', 'membership_id', 'disposition'], 'work admission');
    id(payload.operation_id, 'operation_id'); id(payload.membership_id, 'membership_id');
    if (!['Accepted', 'Joined'].includes(payload.disposition)) fail('HOST_SCHEMA_INVALID', 'Invalid admission disposition.');
  } else if (method === 'work.wait') {
    const completed = Object.hasOwn(payload, 'result_json');
    exactKeys(payload, ['operation_id', 'membership_id', completed ? 'result_json' : 'reason'], 'work terminal');
    id(payload.operation_id, 'operation_id'); id(payload.membership_id, 'membership_id');
    if (completed) utf8Canonical(payload.result_json, 'result_json');
    else if (!HOST_WORK_FAILURE_REASONS.includes(payload.reason)) fail('HOST_SCHEMA_INVALID', 'Unknown work failure reason.');
  } else if (method === 'work.cancel') {
    exactKeys(payload, ['closed', 'membership_id'], 'cancel result');
    id(payload.membership_id, 'membership_id');
    if (payload.closed !== true) fail('HOST_SCHEMA_INVALID', 'closed must be true.');
  }
  return value;
}

export function encodeFrame(value, maximum = HOST_MAX_FRAME_BYTES) {
  if (!Number.isSafeInteger(maximum) || maximum < 5 || maximum > HOST_MAX_FRAME_BYTES) fail('HOST_SCHEMA_INVALID', 'Invalid frame cap.');
  const text = canonical(value), length = Buffer.byteLength(text, 'utf8');
  if (length + 4 > maximum) fail('FRAME_TOO_LARGE', 'Frame exceeds the host limit.');
  const frame = Buffer.allocUnsafe(length + 4); frame.writeUInt32BE(length, 0); frame.write(text, 4, 'utf8');
  // Reuse the strict integer/surrogate/depth gate without allocating a second body copy.
  parseStrictBytes(frame.subarray(4), maximum - 4); return frame;
}

export function decodeFrame(frame, maximum = HOST_MAX_FRAME_BYTES) {
  if (!Number.isSafeInteger(maximum) || maximum < 5 || maximum > HOST_MAX_FRAME_BYTES) fail('HOST_SCHEMA_INVALID', 'Invalid frame cap.');
  if (!(frame instanceof Uint8Array) || frame.length < 4) fail('HOST_SCHEMA_INVALID', 'Incomplete frame header.');
  const length = Buffer.from(frame).readUInt32BE(0);
  if (length + 4 > maximum) fail('FRAME_TOO_LARGE', 'Frame length exceeds the host limit.');
  if (frame.length !== length + 4) fail('HOST_SCHEMA_INVALID', 'Frame is partial or has trailing bytes.');
  const body = Buffer.from(frame).subarray(4), value = parseStrictBytes(body, maximum - 4);
  if (!Buffer.from(canonical(value), 'utf8').equals(body)) fail('HOST_SCHEMA_INVALID', 'Frame body is not canonical.');
  return value;
}
