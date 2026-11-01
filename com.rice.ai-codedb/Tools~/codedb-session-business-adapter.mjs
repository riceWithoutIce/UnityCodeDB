import crypto from 'node:crypto';
import { canonical, equal, hashBytes, parseStrictBytes, validateDefinition, ContractError } from './codedb-session-contract.mjs';

export const QUERY_ROUTES = Object.freeze(['query.find', 'query.search', 'query.text_search', 'query.read', 'query.context']);
export const BUSINESS_ROUTES = Object.freeze([...QUERY_ROUTES, 'observation.integration',
  'mutation.install', 'mutation.repair', 'mutation.upgrade', 'mutation.uninstall']);

const searchRoutes = new Set(['query.find', 'query.search', 'query.text_search', 'query.context']);
const mutationRoutes = new Set(['mutation.install', 'mutation.repair', 'mutation.upgrade', 'mutation.uninstall']);
const queryPayloadKeys = Object.freeze(['query', 'path_glob', 'limit', 'language', 'regex']);
const readPayloadKeys = Object.freeze(['path', 'start_line', 'end_line', 'language']);
const observationPayloadKeys = Object.freeze(['target_ref', 'input_revision']);
const mutationPayloadKeys = Object.freeze({
  'mutation.install': ['candidate_ref', 'preflight_ref'],
  'mutation.repair': ['target_ref', 'preflight_ref'],
  'mutation.upgrade': ['candidate_ref', 'preflight_ref'],
  'mutation.uninstall': ['target_ref', 'preflight_ref']
});

const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code, message) => { throw new ContractError(code, message); };
const text = (value, label, maximum) => {
  if (typeof value !== 'string' || value.length === 0 || Buffer.byteLength(value, 'utf8') > maximum) fail('INCOMPATIBLE_SCHEMA', `${label} is invalid.`);
  return value;
};
const boundedText = (value, label, maximum) => {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > maximum) fail('INCOMPATIBLE_SCHEMA', `${label} is invalid.`);
  return value;
};
const nullableText = (value, label, maximum) => {
  if (value !== null) text(value, label, maximum);
  return value;
};
const positive = (value, label, maximum = Number.MAX_SAFE_INTEGER) => {
  if (!Number.isSafeInteger(value) || value <= 0 || value > maximum) fail('INCOMPATIBLE_SCHEMA', `${label} is invalid.`);
  return value;
};
const route = value => {
  if (!BUSINESS_ROUTES.includes(value)) fail('CAPABILITY_UNAVAILABLE', `Route ${String(value)} is not available.`);
  return value;
};
const ref = (value, label) => {
  try { validateDefinition(value, 'publication-state', 'record_ref'); }
  catch { fail('BINDING_CONFLICT', `${label} is not a verified record reference.`); }
  return value;
};

function parsePayload(request) {
  const payloadText = request.payload_json;
  if (typeof payloadText !== 'string' || hashBytes(Buffer.from(payloadText, 'utf8')) !== request.payload_sha256) {
    fail('INCOMPATIBLE_SCHEMA', 'Canonical payload bytes are required.');
  }
  let payload;
  try {
    payload = parseStrictBytes(Buffer.from(payloadText, 'utf8'));
    if (canonical(payload) !== payloadText) throw new Error('non-canonical');
  } catch { fail('INCOMPATIBLE_SCHEMA', 'Payload must be strict canonical JSON.'); }
  const name = route(request.route);
  if (searchRoutes.has(name)) {
    if (!exact(payload, queryPayloadKeys)) fail('INCOMPATIBLE_SCHEMA', `${name} payload is not exact.`);
    text(payload.query, 'query', 4096); nullableText(payload.path_glob, 'path_glob', 4096);
    positive(payload.limit, 'limit', 200); nullableText(payload.language, 'language', 64);
    if (typeof payload.regex !== 'boolean') fail('INCOMPATIBLE_SCHEMA', 'regex is invalid.');
  } else if (name === 'query.read') {
    if (!exact(payload, readPayloadKeys)) fail('INCOMPATIBLE_SCHEMA', 'query.read payload is not exact.');
    text(payload.path, 'path', 4096); positive(payload.start_line, 'start_line', 1_000_000);
    positive(payload.end_line, 'end_line', 1_000_000);
    if (payload.end_line < payload.start_line || payload.end_line - payload.start_line + 1 > 200)
      fail('INCOMPATIBLE_SCHEMA', 'query.read line range is invalid.');
    nullableText(payload.language, 'language', 64);
  } else if (name === 'observation.integration') {
    if (!exact(payload, observationPayloadKeys)) fail('INCOMPATIBLE_SCHEMA', 'observation payload is not exact.');
    ref(payload.target_ref, 'target_ref'); validateDefinition(payload.input_revision, 'snapshot-wire', 'revision');
  } else if (mutationRoutes.has(name)) {
    if (!exact(payload, mutationPayloadKeys[name])) fail('INCOMPATIBLE_SCHEMA', `${name} payload is not exact.`);
    ref(payload[name === 'mutation.install' || name === 'mutation.upgrade' ? 'candidate_ref' : 'target_ref'], 'target_ref');
    ref(payload.preflight_ref, 'preflight_ref');
  }
  return Object.freeze({ name, payload: Object.freeze(payload) });
}

function baseReceipt(input, outcome, resultJson, journalRef) {
  return { project_identity: input.project_identity, binding: input.binding, operation_id: input.operation_id,
    challenge: input.challenge, outcome, result_json: resultJson, journal_ref: journalRef };
}

function ownerResult(input, parsed, result) {
  if (!object(result) || result.project_identity !== input.project_identity || !equal(result.binding, input.binding)
      || result.route !== parsed.name || !['Completed', 'Failed'].includes(result.outcome)) {
    fail('BINDING_CONFLICT', 'Business owner receipt is not bound to this request.');
  }
  if (parsed.name.startsWith('query.')) {
    if (!exact(result, ['project_identity', 'binding', 'route', 'outcome', 'text', 'completeness', 'source_refs']))
      fail('INCOMPATIBLE_SCHEMA', 'Query owner receipt is not typed.');
    boundedText(result.text, 'text', 65536); nullableText(result.completeness, 'completeness', 32);
    if (!['Complete', 'Incomplete', 'Unknown'].includes(result.completeness)) fail('INCOMPATIBLE_SCHEMA', 'Invalid completeness.');
    if (!Array.isArray(result.source_refs) || result.source_refs.length > 64) fail('INCOMPATIBLE_SCHEMA', 'Invalid source_refs.');
    result.source_refs.forEach((value, index) => ref(value, `source_refs[${index}]`));
    return baseReceipt(input, result.outcome, canonical({ route: parsed.name, text: result.text,
      completeness: result.completeness, source_refs: result.source_refs }), null);
  }
  if (parsed.name === 'observation.integration') {
    if (!exact(result, ['project_identity', 'binding', 'route', 'outcome', 'observation_ref']))
      fail('INCOMPATIBLE_SCHEMA', 'Observation owner receipt is not typed.');
    ref(result.observation_ref, 'observation_ref');
    return baseReceipt(input, result.outcome, canonical({ observation_ref: result.observation_ref }), null);
  }
  if (!exact(result, ['project_identity', 'binding', 'route', 'outcome', 'journal_ref', 'terminal_ref', 'stage']))
    fail('INCOMPATIBLE_SCHEMA', 'Mutation owner receipt is not typed.');
  const journalRef = ref(result.journal_ref, 'journal_ref');
  const terminalRef = ref(result.terminal_ref, 'terminal_ref');
  if (!exact(result.stage, ['stage_id', 'remaining_ms'])) fail('INCOMPATIBLE_SCHEMA', 'Mutation stage is not exact.');
  text(result.stage.stage_id, 'stage_id', 128); positive(result.stage.remaining_ms, 'remaining_ms');
  const stage = input.stages?.begin({ stage_id: result.stage.stage_id, remaining_ms: result.stage.remaining_ms, journal_ref: journalRef });
  if (!stage || stage.status !== 'StageGranted' || stage.permit.complete().status !== 'Completed')
    fail('AUTHORITY_RETIRING', 'Mutation stage was not granted and completed.');
  return baseReceipt(input, result.outcome, canonical({ route: parsed.name, operation_id: input.operation_id,
    journal_ref: journalRef, terminal_ref: terminalRef }), journalRef);
}

export function decodeBusinessRequest(request) {
  if (!exact(request, ['kind', 'operation_key', 'payload_json', 'payload_sha256', 'expected_snapshot_revision', 'route', 'scope', 'deadline']))
    fail('INCOMPATIBLE_SCHEMA', 'Work request shape is not exact.');
  if (!['query', 'observation', 'mutation'].includes(request.kind)) fail('INCOMPATIBLE_SCHEMA', 'Invalid work kind.');
  if (!Number.isFinite(request.deadline) || request.deadline <= 0) fail('INCOMPATIBLE_SCHEMA', 'Invalid work deadline.');
  const parsed = parsePayload(request);
  if (!parsed.name.startsWith(`${request.kind}.`)) fail('INCOMPATIBLE_SCHEMA', 'Route kind mismatch.');
  return Object.freeze({ request: Object.freeze({ ...request }), ...parsed });
}

export function createBusinessExecuteAdapter({ query, observation, mutations = {} } = {}) {
  if (typeof query !== 'function' || typeof observation !== 'function' || !object(mutations))
    throw new TypeError('Explicit business owner adapters required.');
  return async input => {
    if (!object(input) || !exact(input, ['project_identity', 'binding', 'operation_id', 'request', 'deadline', 'challenge', 'stages']))
      fail('INCOMPATIBLE_SCHEMA', 'Execution input is not exact.');
    const parsed = decodeBusinessRequest(input.request);
    if (input.deadline !== input.request.deadline || !Number.isFinite(input.deadline) || input.deadline <= 0)
      fail('STALE_OPERATION', 'Original deadline must be preserved.');
    const owner = parsed.name.startsWith('query.') ? query : parsed.name === 'observation.integration'
      ? observation : mutations[parsed.name];
    if (typeof owner !== 'function') fail('CAPABILITY_UNAVAILABLE', `No owner adapter for ${parsed.name}.`);
    const result = await owner({ project_identity: input.project_identity, binding: input.binding,
      operation_id: input.operation_id, route: parsed.name, payload: parsed.payload,
      deadline: input.deadline, challenge: input.challenge, stages: input.stages });
    return ownerResult(input, parsed, result);
  };
}

const bridgeId = () => crypto.randomBytes(16).toString('hex');

// Host-to-WorkAdmission seam. The transport supplies an already authenticated
// session request and opaque credential; this bridge owns only bounded
// membership handles and delegates work/heartbeat/close to the one admission
// owner. It does not create a second queue, operation history, or deadline.
export function createBusinessSessionBridge({ workAdmission, sessionRequest, credential, maxMemberships = 256 } = {}) {
  if (!workAdmission || typeof workAdmission.attach !== 'function' || typeof sessionRequest !== 'function'
      || !Number.isSafeInteger(maxMemberships) || maxMemberships <= 0 || maxMemberships > 4096)
    throw new TypeError('WorkAdmission, session request factory and finite membership cap required.');
  let closed = false;
  let session = null;
  const memberships = new Map();
  const close = () => {
    if (closed) return { status: 'Closed' };
    closed = true;
    memberships.clear();
    session?.detach?.();
    session = null;
    return { status: 'Closed' };
  };
  const open = async options => {
    if (closed) return { status: 'Closed' };
    if (session) return { status: 'Attached', bridge: api };
    const result = await workAdmission.attach(sessionRequest(), credential, options);
    if (result.status !== 'Attached' || !result.session) return result;
    session = result.session;
    return { status: 'Attached', bridge: api };
  };
  const submit = async (request, options) => {
    if (closed || !session) return { status: 'Closed' };
    if (memberships.size >= maxMemberships) return { status: 'Busy', reason: 'BUSY' };
    const result = await session.submit(request, options);
    if (!result?.operation || typeof result.operation.wait !== 'function' || typeof result.operation.cancel !== 'function') return result;
    const description = result.operation.description?.();
    const membership_id = bridgeId();
    memberships.set(membership_id, result.operation);
    return { status: result.status, operation_id: description?.operation_id ?? null, membership_id };
  };
  const wait = async (membership_id, options) => {
    if (closed || !session) return { status: 'Closed' };
    const operation = memberships.get(membership_id);
    if (!operation) return { status: 'Rejected', reason: 'BINDING_CONFLICT' };
    const result = await operation.wait(options);
    if (result?.status === 'Completed' || result?.status === 'Failed') memberships.delete(membership_id);
    return result;
  };
  const cancel = membership_id => {
    if (closed || !session) return { status: 'Closed' };
    const operation = memberships.get(membership_id);
    if (!operation) return { status: 'Rejected', reason: 'BINDING_CONFLICT' };
    memberships.delete(membership_id);
    return operation.cancel();
  };
  const heartbeat = (request, nextCredential, options) => {
    if (closed || !session) return Promise.resolve({ status: 'Closed' });
    return session.heartbeat(request, nextCredential, options);
  };
  const api = Object.freeze({ open, submit, wait, cancel, heartbeat, close,
    get resources() { return Object.freeze({ memberships: memberships.size, attached: Boolean(session), closed }); } });
  return api;
}
