import crypto from 'node:crypto';
import { canonical, equal, hashBytes, parseStrictBytes, validateDefinition, ContractError } from './codedb-session-contract.mjs';
import { validateDeadlineProof } from './codedb-session-lifecycle.mjs';

export const QUERY_ROUTES = Object.freeze(['query.find', 'query.search', 'query.text_search', 'query.read', 'query.context']);
export const BUSINESS_ROUTES = Object.freeze([...QUERY_ROUTES, 'observation.integration',
  'mutation.install', 'mutation.repair', 'mutation.upgrade', 'mutation.uninstall']);

const searchRoutes = new Set(['query.find', 'query.search', 'query.text_search', 'query.context']);
const queryPayloadKeys = Object.freeze(['query', 'path_glob', 'limit', 'language', 'regex']);
const readPayloadKeys = Object.freeze(['path', 'start_line', 'end_line', 'language']);
const observationPayloadKeys = Object.freeze(['target_ref', 'input_revision']);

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

const policyKeys = ['maxQueryBytes', 'maxGlobBytes', 'maxPathBytes', 'maxLanguageBytes', 'maxQueryResults',
  'maxContextSections', 'maxReadLines', 'maxTextResultBytes', 'maxSourceRefs', 'maxResultBytes'];
function checkedPolicy(policy) {
  if (!exact(policy, policyKeys) || !policyKeys.every(k => Number.isSafeInteger(policy[k]) && policy[k] > 0)
      || policy.maxResultBytes > 65536 || policy.maxTextResultBytes > policy.maxResultBytes
      || policy.maxContextSections > policy.maxQueryResults) throw new TypeError('Complete explicit finite business policy required.');
  return Object.freeze({ ...policy });
}
// Lexical gate only: the filesystem owner must resolve reparse points and
// enforce current project scope and caller authorization at the actual IO.
function relativePath(value, label, maximum, glob = false) {
  text(value, label, maximum);
  if (/^[\/\\]/.test(value) || /[\\:\x00-\x1f\x7f]/.test(value)
      || value.split('/').some(s => !s || s === '.' || s === '..' || /[. ]$/.test(s))
      || (!glob && /[*?\[\]{}]/.test(value))) fail('INCOMPATIBLE_SCHEMA', 'Invalid project-relative ' + label);
}
function language(value, policy) {
  if (value === null) return;
  text(value, 'language', policy.maxLanguageBytes);
  if (!/^[A-Za-z][A-Za-z0-9_+#.-]*$/.test(value)) fail('INCOMPATIBLE_SCHEMA', 'Invalid ASCII language tag.');
}
function parsePayload(request, policy) {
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
    text(payload.query, 'query', policy.maxQueryBytes);
    if (payload.path_glob !== null) relativePath(payload.path_glob, 'path_glob', policy.maxGlobBytes, true);
    positive(payload.limit, 'limit', name === 'query.context' ? policy.maxContextSections : policy.maxQueryResults);
    language(payload.language, policy);
    if (typeof payload.regex !== 'boolean') fail('INCOMPATIBLE_SCHEMA', 'regex is invalid.');
  } else if (name === 'query.read') {
    if (!exact(payload, readPayloadKeys)) fail('INCOMPATIBLE_SCHEMA', 'query.read payload is not exact.');
    relativePath(payload.path, 'path', policy.maxPathBytes); positive(payload.start_line, 'start_line');
    positive(payload.end_line, 'end_line');
    if (payload.end_line < payload.start_line || payload.end_line - payload.start_line >= policy.maxReadLines)
      fail('INCOMPATIBLE_SCHEMA', 'query.read line range is invalid.');
    language(payload.language, policy);
  } else if (name === 'observation.integration') {
    if (!exact(payload, observationPayloadKeys)) fail('INCOMPATIBLE_SCHEMA', 'observation payload is not exact.');
    ref(payload.target_ref, 'target_ref'); validateDefinition(payload.input_revision, 'snapshot-wire', 'revision');
  }
  return Object.freeze({ name, payload: Object.freeze(payload) });
}

function baseReceipt(input, outcome, resultJson, journalRef) {
  return { project_identity: input.project_identity, binding: input.binding, operation_id: input.operation_id,
    challenge: input.challenge, outcome, result_json: resultJson, journal_ref: journalRef };
}

function ownerResult(input, parsed, result, policy) {
  if (!object(result) || result.project_identity !== input.project_identity || !equal(result.binding, input.binding)
      || result.operation_id !== input.operation_id || result.challenge !== input.challenge
      || result.route !== parsed.name || !['Completed', 'Failed'].includes(result.outcome)) {
    fail('BINDING_CONFLICT', 'Business owner receipt is not bound to this request.');
  }
  if (parsed.name.startsWith('query.')) {
    if (!exact(result, ['project_identity', 'binding', 'operation_id', 'challenge', 'route', 'outcome', 'text', 'completeness', 'source_refs']))
      fail('INCOMPATIBLE_SCHEMA', 'Query owner receipt is not typed.');
    boundedText(result.text, 'text', policy.maxTextResultBytes); nullableText(result.completeness, 'completeness', 32);
    if (!['Complete', 'Incomplete', 'Unknown'].includes(result.completeness)) fail('INCOMPATIBLE_SCHEMA', 'Invalid completeness.');
    if (!Array.isArray(result.source_refs) || result.source_refs.length > policy.maxSourceRefs) fail('INCOMPATIBLE_SCHEMA', 'Invalid source_refs.');
    result.source_refs.forEach((value, index) => ref(value, `source_refs[${index}]`));
    return baseReceipt(input, result.outcome, canonical({ route: parsed.name, text: result.text,
      completeness: result.completeness, source_refs: result.source_refs }), null);
  }
  if (parsed.name === 'observation.integration') {
    if (!exact(result, ['project_identity', 'binding', 'operation_id', 'challenge', 'route', 'outcome', 'observation_ref']))
      fail('INCOMPATIBLE_SCHEMA', 'Observation owner receipt is not typed.');
    ref(result.observation_ref, 'observation_ref');
    return baseReceipt(input, result.outcome, canonical({ observation_ref: result.observation_ref }), null);
  }
  fail('CAPABILITY_UNAVAILABLE', 'Mutation owner integration is unavailable.');
}

export function decodeBusinessRequest(request, policy) {
  policy = checkedPolicy(policy);
  if (!exact(request, ['kind', 'operation_key', 'payload_json', 'payload_sha256', 'expected_snapshot_revision', 'route', 'scope', 'deadline']))
    fail('INCOMPATIBLE_SCHEMA', 'Work request shape is not exact.');
  if (!['query', 'observation', 'mutation'].includes(request.kind)) fail('INCOMPATIBLE_SCHEMA', 'Invalid work kind.');
  if (!Number.isFinite(request.deadline) || request.deadline <= 0) fail('INCOMPATIBLE_SCHEMA', 'Invalid work deadline.');
  if (request.kind === 'mutation') fail('CAPABILITY_UNAVAILABLE', 'Mutation owner integration is unavailable.');
  const parsed = parsePayload(request, policy);
  if (!parsed.name.startsWith(`${request.kind}.`)) fail('INCOMPATIBLE_SCHEMA', 'Route kind mismatch.');
  return Object.freeze({ request: Object.freeze({ ...request }), ...parsed });
}

export function createBusinessExecuteAdapter(options) {
  if (!exact(options, ['query', 'observation', 'policy']) || typeof options.query !== 'function' || typeof options.observation !== 'function')
    throw new TypeError('Explicit query/observation owners and policy required; mutations are closed.');
  const policy = checkedPolicy(options.policy), { query, observation } = options;
  return async input => {
    const remote = input?.request?.kind === 'query' && input.request.route !== 'query.find';
    if (!exact(input, ['project_identity', 'binding', 'operation_id', 'request', 'deadline', 'challenge', 'principal', 'scope', 'stages',
      ...(remote ? ['deadline_proof'] : [])]))
      fail('INCOMPATIBLE_SCHEMA', 'Execution input is not exact.');
    const deadlineProof = remote ? Object.freeze({ ...validateDeadlineProof(input.deadline_proof) }) : null;
    const parsed = decodeBusinessRequest(input.request, policy);
    if (input.deadline !== input.request.deadline) fail('STALE_OPERATION', 'Original deadline must be preserved.');
    if (input.scope !== input.request.scope || typeof input.scope !== 'string' || input.scope.length === 0
        || !object(input.principal)) fail('BINDING_CONFLICT', 'Authorized owner scope is not bound to the request.');
    const expected = Object.freeze({ project_identity: input.project_identity, binding: structuredClone(input.binding),
      operation_id: input.operation_id, challenge: input.challenge, principal: structuredClone(input.principal), scope: input.scope });
    const controller = new AbortController();
    const remaining = input.deadline - performance.now();
    if (remaining <= 0) fail('STALE_OPERATION', 'Original deadline has expired.');
    const timer = setTimeout(() => controller.abort(), remaining); timer.unref?.();
    try {
      const result = await (parsed.name.startsWith('query.') ? query : observation)({ ...expected,
        binding: structuredClone(expected.binding), principal: structuredClone(expected.principal), route: parsed.name,
        scope: expected.scope, payload: parsed.payload, deadline: input.deadline, signal: controller.signal,
        ...(deadlineProof ? { deadline_proof: deadlineProof } : {}) });
      if (performance.now() >= input.deadline) fail('STALE_OPERATION', 'Late owner result is not deliverable.');
      const receipt = ownerResult(expected, parsed, result, policy);
      if (Buffer.byteLength(receipt.result_json) > policy.maxResultBytes) fail('RESPONSE_TOO_LARGE', 'Encoded result exceeds policy.');
      return receipt;
    } finally { clearTimeout(timer); }
  };
}

const bridgeId = () => crypto.randomBytes(16).toString('hex');

// Host-to-WorkAdmission seam. The transport supplies an already authenticated
// session request and opaque credential; this bridge owns only bounded
// membership handles and delegates work/heartbeat/close to the one admission
// owner. It does not create a second queue, operation history, or deadline.
export function createBusinessSessionBridge({ workAdmission, sessionRequest, credential, maxMemberships, initialSession = null } = {}) {
  if (!workAdmission || typeof workAdmission.attach !== 'function' || typeof sessionRequest !== 'function'
      || !Number.isSafeInteger(maxMemberships) || maxMemberships <= 0
      || initialSession !== null && !['heartbeat', 'submit', 'submitWire', 'detach'].every(k => typeof initialSession[k] === 'function'))
    throw new TypeError('WorkAdmission, session request factory and finite membership cap required.');
  let closed = false;
  let session = initialSession;
  let opening = null, pendingSubmissions = 0;
  const memberships = new Map();
  const wireMemberships = new Set();
  const close = () => {
    if (closed) return { status: 'Closed' };
    closed = true;
    memberships.clear();
    wireMemberships.clear();
    session?.detach?.();
    session = null;
    return { status: 'Closed' };
  };
  const open = options => {
    if (closed) return Promise.resolve({ status: 'Closed' });
    if (session) return Promise.resolve({ status: 'Attached', bridge: api });
    if (opening) return opening;
    opening = Promise.resolve().then(() => closed ? { status: 'Closed' }
      : workAdmission.attach(sessionRequest(), credential, options)).then(result => {
      if (closed) { if (result.status === 'Attached') result.session.detach(); return { status: 'Closed' }; }
      if (result.status !== 'Attached') return result;
      session = result.session;
      return { status: 'Attached', bridge: api };
    }).finally(() => { opening = null; });
    return opening;
  };
  const submit = async (request, options, wire = false) => {
    if (closed || !session) return { status: 'Closed' };
    if (memberships.size + pendingSubmissions >= maxMemberships) return { status: 'Busy', reason: 'BUSY' };
    pendingSubmissions++;
    try {
      if (wire && typeof session.submitWire !== 'function') return { status: 'Rejected', reason: 'CAPABILITY_UNAVAILABLE' };
      const result = await (wire ? session.submitWire(request, options) : session.submit(request, options));
      if (closed) { result?.operation?.cancel(); return { status: 'Closed' }; }
      if (!result?.operation) return result;
      const membership_id = bridgeId();
      memberships.set(membership_id, result.operation);
      if (wire) wireMemberships.add(membership_id);
      return { status: result.status, operation_id: result.operation.description().operation_id, membership_id };
    } finally { pendingSubmissions--; }
  };
  const wait = async (membership_id, options) => {
    if (closed || !session) return { status: 'Closed' };
    const operation = memberships.get(membership_id);
    if (!operation) return { status: 'Rejected', reason: 'BINDING_CONFLICT' };
    const result = await operation.wait(options);
    if (closed) return { status: 'Closed' };
    // Wire terminal handles remain bounded and re-authorize through the same
    // original owner on replay. Raw bridge callers keep their consume-once API.
    if ((result?.status === 'Completed' || result?.status === 'Failed') && !wireMemberships.has(membership_id)) memberships.delete(membership_id);
    return result;
  };
  const cancel = membership_id => {
    if (closed || !session) return { status: 'Closed' };
    const operation = memberships.get(membership_id);
    if (!operation) return { status: 'Rejected', reason: 'BINDING_CONFLICT' };
    memberships.delete(membership_id);
    wireMemberships.delete(membership_id);
    return operation.cancel();
  };
  const heartbeat = (request, nextCredential, options) => {
    if (closed || !session) return Promise.resolve({ status: 'Closed' });
    return session.heartbeat(request, nextCredential, options);
  };
  const retire = () => closed || !session ? { status: 'Closed' }
    : typeof session.retire !== 'function' ? { status: 'Rejected', reason: 'CAPABILITY_UNAVAILABLE' } : session.retire();
  const api = Object.freeze({ open, submit, submitWire: (request, options) => submit(request, options, true), wait, cancel, heartbeat, retire, close,
    get resources() { return Object.freeze({ memberships: memberships.size, pendingSubmissions, attaching: Boolean(opening), attached: Boolean(session), closed }); } });
  return api;
}
