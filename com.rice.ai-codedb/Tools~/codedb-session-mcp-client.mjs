// MCP query consumer of the authenticated project session. No Provider launch,
// Editor qualification, legacy lookup, reconnect, retry or second work queue.
import net from 'node:net';
import crypto from 'node:crypto';
import { addAbortListener } from 'node:events';
import { performance } from 'node:perf_hooks';
import { SessionClient } from './codedb-session-client.mjs';
import { canonical, equal, hashBytes, parseStrictBytes, validateDefinition, ContractError } from './codedb-session-contract.mjs';
import { validateEndpoint, validateMcpCapability } from './codedb-session-host-contract.mjs';
import { decodeBusinessRequest, QUERY_ROUTES } from './codedb-session-business-adapter.mjs';

const tools = Object.freeze(Object.fromEntries(QUERY_ROUTES.map(route => [`codedb_${route.slice(6)}`, route])));
const finite = n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const exact = (x, keys) => object(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const fail = (code, text) => { throw new ContractError(code, text); };
const clone = value => structuredClone(value);
const construction = Object.freeze({});
// One bounded poll reserves 25 ms for the owner's timeout response to traverse
// the same session. This is receipt time inside the original business deadline,
// never another work budget or a renewed deadline.
const waitReceiptMs = 25;
function checkedCapabilities(value) {
  if (!object(value) || !Object.keys(value).length || Object.keys(value).some(k => !QUERY_ROUTES.includes(k)))
    throw new TypeError('Explicit owner query capabilities required.');
  const copy = clone(value);
  for (const [route, cap] of Object.entries(copy)) {
    const keys = route === 'query.read' ? ['languages', 'maxReadLines'] : ['pathGlob', 'regex', 'languages', 'maxLimit'];
    if (!exact(cap, keys) || !Array.isArray(cap.languages) || cap.languages.length > 32
        || new Set(cap.languages).size !== cap.languages.length
        || cap.languages.some(l => typeof l !== 'string' || !/^[A-Za-z][A-Za-z0-9_+#.-]{0,31}$/.test(l))
        || route === 'query.read' && !finite(cap.maxReadLines)
        || route !== 'query.read' && (typeof cap.pathGlob !== 'boolean' || typeof cap.regex !== 'boolean' || !finite(cap.maxLimit)))
      throw new TypeError('Exact finite per-route query capabilities required.');
    if (route === 'query.find' && cap.maxLimit > 50) throw new TypeError('Qualified find profile maximum is 50.');
    Object.freeze(cap.languages); Object.freeze(cap);
  }
  return Object.freeze(copy);
}
function checkedOptions({ capabilities, businessPolicy, policy }) {
  const caps = checkedCapabilities(capabilities);
  const keys = ['maxMemberships', 'maxRequestMs', 'maxWaitMs', 'defaultLimit', 'defaultReadLines'];
  if (!exact(policy, keys) || Object.values(policy).some(n => !finite(n)) || policy.maxWaitMs > policy.maxRequestMs)
    throw new TypeError('Explicit finite MCP consumer policy required.');
  // Exercise the existing business policy validator, without dispatch or a new
  // schema interpretation. A valid synthetic query validates every policy key.
  const payload = canonical({ query: 'policy', path_glob: null, limit: 1, language: null, regex: false });
  decodeBusinessRequest({ kind: 'query', operation_key: 'policy-check', payload_json: payload,
    payload_sha256: hashBytes(Buffer.from(payload)), expected_snapshot_revision: 1, route: 'query.find', scope: 'policy', deadline: 1 }, businessPolicy);
  return Object.freeze({ capabilities: caps, businessPolicy: Object.freeze({ ...businessPolicy }), policy: Object.freeze({ ...policy }) });
}
function encode(tool, args, checked) {
  const route = tools[tool], cap = checked.capabilities[route];
  if (!route || !cap) fail('CAPABILITY_UNAVAILABLE', 'Tool has no qualified owner route.');
  if (!object(args)) fail('INCOMPATIBLE_SCHEMA', 'Tool arguments must be an object.');
  const allowed = route === 'query.read' ? ['path', 'start_line', 'end_line', 'language']
    : ['query', 'path_glob', 'limit', 'language', 'regex'];
  if (Object.keys(args).some(key => !allowed.includes(key)))
    fail('INCOMPATIBLE_SCHEMA', 'Unknown or legacy tool fields are not accepted.');
  const language = Object.hasOwn(args, 'language') ? args.language : null;
  if (language !== null && !cap.languages.includes(language)) fail('CAPABILITY_UNAVAILABLE', 'Requested language is unsupported.');
  let payload;
  if (route === 'query.read') {
    const start = Object.hasOwn(args, 'start_line') ? args.start_line : 1;
    const end = Object.hasOwn(args, 'end_line') ? args.end_line : start + Math.min(checked.policy.defaultReadLines, cap.maxReadLines) - 1;
    if (!finite(start) || !finite(end) || end < start || end - start >= cap.maxReadLines)
      fail('INCOMPATIBLE_SCHEMA', 'Requested line window is unsupported.');
    payload = { path: args.path, start_line: start, end_line: end, language };
  } else {
    const glob = Object.hasOwn(args, 'path_glob') ? args.path_glob : null;
    const regex = Object.hasOwn(args, 'regex') ? args.regex : false;
    const limit = Object.hasOwn(args, 'limit') ? args.limit : Math.min(checked.policy.defaultLimit, cap.maxLimit);
    if (glob !== null && !cap.pathGlob || regex === true && !cap.regex)
      fail('CAPABILITY_UNAVAILABLE', 'Requested glob/regex combination is unsupported.');
    if (!finite(limit) || limit > cap.maxLimit) fail('INCOMPATIBLE_SCHEMA', 'Requested result count exceeds route capability.');
    payload = { query: args.query, path_glob: glob, limit, language, regex };
  }
  const payload_json = canonical(payload), payload_sha256 = hashBytes(Buffer.from(payload_json));
  // Shared lexical/path/type gate. Actual IO authorization remains the owner.
  decodeBusinessRequest({ kind: 'query', operation_key: 'encode-check', payload_json, payload_sha256,
    expected_snapshot_revision: 1, route, scope: 'encode', deadline: 1 }, checked.businessPolicy);
  return Object.freeze({ route, payload_json, payload_sha256 });
}
export function encodeMcpQuery(tool, args, options) { return encode(tool, args, checkedOptions(options)); }

export class McpSessionConsumer {
  #client; #scopes; #scope; #checked; #members = new Map(); #submitting = 0; #closed = false;
  constructor({ client, capability, scope, capabilities, businessPolicy, policy }, token) {
    if (token !== construction) throw new TypeError('Use authenticated createMcpSessionConsumer/connectMcpSession.');
    if (!(client instanceof SessionClient)) throw new TypeError('Actual authenticated SessionClient required.');
    validateMcpCapability(capability);
    if (client.state.phase !== 'Ready' || typeof scope !== 'string' || !scope.length || Buffer.byteLength(scope) > 128)
      throw new TypeError('Authenticated MCP client and fixed trusted scope required.');
    this.#client = client; this.#scopes = new Set(capability.scopes); this.#scope = scope;
    this.#checked = checkedOptions({ capabilities, businessPolicy, policy });
  }
  get supportedTools() { return Object.freeze(Object.keys(tools).filter(tool => this.#checked.capabilities[tools[tool]] && this.#scopes.has(tools[tool]))); }
  get resources() { return Object.freeze({ memberships: this.#members.size, pendingSubmissions: this.#submitting,
    closed: this.#closed || this.#client.state.phase === 'Closed' }); }
  async readSnapshot({ signal, timeoutMs } = {}) {
    const response = await this.#client.request('snapshot.read', {}, { signal, timeoutMs });
    if (response.status !== 'Ok') fail(response.payload.code ?? 'BACKEND_UNAVAILABLE', 'Backend snapshot unavailable.');
    // SessionClient has already checked the signed snapshot and its binding.
    return JSON.parse(response.payload.snapshot_json);
  }
  async submit(tool, args, { expectedSnapshotRevision, requestMs = this.#checked.policy.maxRequestMs, signal } = {}) {
    if (this.resources.closed) fail('BACKEND_UNAVAILABLE', 'MCP session is closed.');
    if (signal?.aborted) fail('CANCELLED', 'MCP request cancelled before submission.');
    const query = encode(tool, args, this.#checked);
    if (!this.#scopes.has(query.route)) fail('ROLE_FORBIDDEN', 'Issued capability does not grant this query route.');
    if (!finite(requestMs) || requestMs > this.#checked.policy.maxRequestMs) fail('INCOMPATIBLE_SCHEMA', 'Original request budget is invalid.');
    validateDefinition(expectedSnapshotRevision, 'snapshot-wire', 'revision');
    if (this.#members.size + this.#submitting >= this.#checked.policy.maxMemberships) fail('BUSY', 'MCP membership capacity exhausted; zero submit.');
    const deadline = performance.now() + requestMs;
    const payload = { operation_key: crypto.randomBytes(16).toString('hex'), kind: 'query', route: query.route, scope: this.#scope,
      payload_json: query.payload_json, payload_sha256: query.payload_sha256, expected_snapshot_revision: expectedSnapshotRevision, request_ms: requestMs };
    this.#submitting++;
    try {
      // Cancellation after dispatch can make the returned membership unknown.
      // Close that session rather than dispatch another query or drop capacity.
      const response = await this.#client.request('work.submit', payload, { timeoutMs: requestMs, signal });
      if (response.status !== 'Ok') return Object.freeze({ status: response.status, reason: response.payload.code ?? null });
      if (this.resources.closed) fail('BACKEND_UNAVAILABLE', 'Session closed during submission.');
      const member = { operation: response.payload.operation_id, id: response.payload.membership_id, route: query.route,
        deadline, waiting: false, cancelling: null, cancelled: false };
      if (this.#members.has(member.id)) { this.close(); fail('BINDING_CONFLICT', 'Owner reused an active membership.'); }
      this.#members.set(member.id, member);
      const handle = Object.freeze({ operation_id: member.operation, membership_id: member.id, route: member.route,
        disposition: response.payload.disposition, wait: options => this.#wait(member, options), cancel: () => this.#cancel(member) });
      if (performance.now() >= deadline) return Object.freeze({ status: 'DeadlineExceeded', handle });
      return Object.freeze({ status: response.payload.disposition, handle });
    } catch (error) {
      if (error.code === 'CANCELLED') this.close();
      throw error;
    } finally { this.#submitting--; }
  }
  async #wait(member, { waitMs = this.#checked.policy.maxWaitMs, signal } = {}) {
    if (this.resources.closed) return Object.freeze({ status: 'Closed' });
    if (member.cancelled || !this.#members.has(member.id)) return Object.freeze({ status: 'Cancelled' });
    if (member.waiting) fail('BUSY', 'One local wait per membership.');
    if (!finite(waitMs) || waitMs > this.#checked.policy.maxWaitMs) fail('INCOMPATIBLE_SCHEMA', 'Bounded wait budget required.');
    const now = performance.now(), remaining = Math.floor(member.deadline - now);
    const receiptBudget = Math.min(waitMs + waitReceiptMs, remaining);
    const ownerWaitMs = Math.min(waitMs, receiptBudget - waitReceiptMs);
    if (ownerWaitMs <= 0) return Object.freeze({ status: 'DeadlineExceeded' });
    const cutoff = now + receiptBudget;
    member.waiting = true;
    try {
      const response = await this.#client.request('work.wait', { membership_id: member.id, wait_ms: ownerWaitMs },
        { signal, timeoutMs: receiptBudget });
      if (performance.now() >= cutoff || performance.now() >= member.deadline) return Object.freeze({ status: 'DeadlineExceeded' });
      if (member.cancelled) return Object.freeze({ status: 'Cancelled' });
      if (response.status !== 'Ok') return Object.freeze({ status: response.status, reason: response.payload.code ?? null });
      if (response.payload.operation_id !== member.operation) { this.close(); fail('BINDING_CONFLICT', 'Terminal response belongs to another operation.'); }
      if (Object.hasOwn(response.payload, 'reason')) return Object.freeze({ status: 'Failed', reason: response.payload.reason });
      const result = parseStrictBytes(Buffer.from(response.payload.result_json), this.#checked.businessPolicy.maxResultBytes);
      if (!exact(result, ['route', 'text', 'completeness', 'source_refs']) || result.route !== member.route || typeof result.text !== 'string'
          || Buffer.byteLength(result.text) > this.#checked.businessPolicy.maxTextResultBytes || !['Complete', 'Incomplete', 'Unknown'].includes(result.completeness)
          || !Array.isArray(result.source_refs) || result.source_refs.length > this.#checked.businessPolicy.maxSourceRefs)
        { this.close(); fail('BINDING_CONFLICT', 'Typed query result differs from the original route.'); }
      for (const ref of result.source_refs) validateDefinition(ref, 'publication-state', 'record_ref');
      return Object.freeze({ status: 'Completed', ...result });
    } catch (error) {
      // A valid outer frame does not qualify malformed typed business bytes.
      // Cancellation is local observation only; protocol violations end this
      // original session without reconnect or replacement submission.
      if (error instanceof ContractError && this.#client.state.phase === 'Ready') this.close();
      throw error;
    } finally { member.waiting = false; }
  }
  #cancel(member) {
    if (member.cancelled) return Promise.resolve(Object.freeze({ status: 'Cancelled' }));
    if (this.resources.closed) return Promise.resolve(Object.freeze({ status: 'Closed' }));
    if (member.cancelling) return member.cancelling;
    member.cancelling = this.#client.request('work.cancel', { membership_id: member.id }, { timeoutMs: this.#checked.policy.maxWaitMs }).then(response => {
      if (response.status !== 'Ok') return Object.freeze({ status: response.status, reason: response.payload.code ?? null });
      member.cancelled = true; this.#members.delete(member.id);
      return Object.freeze({ status: 'Cancelled' });
    });
    return member.cancelling;
  }
  close() { if (this.#closed) return; this.#closed = true; this.#members.clear(); this.#client.close(); }
  async detach() { if (this.#closed) return; this.#closed = true; this.#members.clear(); await this.#client.detach({ timeoutMs: this.#checked.policy.maxWaitMs }); }
}

export async function createMcpSessionConsumer(options) {
  if (!options || !(options.client instanceof SessionClient)) throw new TypeError('Actual SessionClient required.');
  const capability = clone(options.capability); validateMcpCapability(capability);
  checkedOptions(options);
  if (typeof options.scope !== 'string' || !options.scope.length || Buffer.byteLength(options.scope) > 128)
    throw new TypeError('Fixed trusted scope required before authentication.');
  const authenticated = await options.client.authenticate();
  if (authenticated.project_identity !== capability.project_identity || !equal(authenticated.binding, capability.binding)
      || authenticated.endpoint_epoch !== capability.endpoint_epoch || authenticated.credential_id !== capability.credential_id
      || authenticated.principal_id !== capability.principal_id || authenticated.role !== 'MCP'
      || !equal(authenticated.scopes, capability.scopes)) fail('BINDING_CONFLICT', 'Actual session does not match the trusted MCP capability.');
  return new McpSessionConsumer({ ...options, capability }, construction);
}

export async function connectMcpSession({ endpoint, capability, scope, capabilities, businessPolicy, policy, clientPolicy,
  connectMs, signal, connect = options => net.createConnection(options) }) {
  validateEndpoint(endpoint); validateMcpCapability(capability);
  if (endpoint.project_identity !== capability.project_identity || !equal(endpoint.binding, capability.binding)
      || endpoint.endpoint_epoch !== capability.endpoint_epoch) fail('BINDING_CONFLICT', 'Endpoint/capability binding differs.');
  if (!/^\\\\\.\\pipe\\[A-Za-z0-9._-]{1,200}$/.test(endpoint.pipe_name)) fail('PATH_REJECTED', 'Only a local Windows named pipe endpoint is accepted.');
  checkedOptions({ capabilities, businessPolicy, policy });
  const clientKeys = ['maxFrameBytes', 'maxInflight', 'maxPendingSendFrames', 'handshakeMs', 'receiveFrameMs', 'sendMs', 'requestMs'];
  if (!exact(clientPolicy, clientKeys) || Object.values(clientPolicy).some(n => !finite(n))
      || clientPolicy.maxFrameBytes < 5 || clientPolicy.maxFrameBytes > 524288 || clientPolicy.requestMs < policy.maxRequestMs
      || typeof scope !== 'string' || !scope.length || Buffer.byteLength(scope) > 128)
    throw new TypeError('Coherent client policy and fixed trusted scope required before connect.');
  if (!finite(connectMs) || typeof connect !== 'function' || signal?.aborted) fail('CANCELLED', 'Invalid or cancelled one-shot connection.');
  const capturedEndpoint = clone(endpoint), capturedCapability = clone(capability);
  const deadline = performance.now() + connectMs;
  let stream, client;
  try {
    stream = connect({ path: capturedEndpoint.pipe_name });
    if (!stream || ['once', 'off', 'destroy'].some(k => typeof stream[k] !== 'function')) throw new TypeError('Owned connection socket required.');
    await new Promise((resolve, reject) => {
      let timer, settled = false;
      const finish = error => {
        if (settled) return; settled = true;
        clearTimeout(timer); stream.off('connect', ready); stream.off('error', failed); stream.off('close', closed); signal?.removeEventListener('abort', abort);
        error ? reject(error) : resolve();
      };
      const ready = () => finish(performance.now() >= deadline ? new ContractError('DEADLINE_EXCEEDED', 'Original connect deadline elapsed.') : null);
      const failed = () => finish(new ContractError('BACKEND_UNAVAILABLE', 'One-shot connection failed.'));
      const closed = () => finish(new ContractError('BACKEND_UNAVAILABLE', 'Socket closed before connection.'));
      const abort = () => finish(new ContractError('CANCELLED', 'Connection cancelled.'));
      stream.once('connect', ready); stream.once('error', failed); stream.once('close', closed); signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => finish(new ContractError('DEADLINE_EXCEEDED', 'Original connect deadline elapsed.')), Math.max(1, deadline - performance.now()));
      if (signal?.aborted) abort();
    });
    client = new SessionClient({ stream, endpoint: capturedEndpoint, capability: capturedCapability, policy: clientPolicy });
    const abort = () => client.close(new ContractError('CANCELLED', 'Authentication cancelled.'));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    try { await client.authenticate(); } finally { signal?.removeEventListener('abort', abort); }
    return await createMcpSessionConsumer({ client, capability: capturedCapability, scope, capabilities, businessPolicy, policy });
  } catch (error) {
    if (client) client.close();
    else if (stream) { stream.on?.('error', () => {}); stream.destroy(); }
    throw error;
  }
}

// The receiver comes from the trusted owner channel, outside MCP stdio.
export async function connectMcpHandoff(receiver, { projectIdentity, signal: handlerSignal, ...options }) {
  const { endpoint, capability, signal: tenureSignal } = receiver.receive();
  if (endpoint.project_identity !== projectIdentity) fail('BINDING_CONFLICT', 'Handoff targets a different project.');
  if (!(tenureSignal instanceof AbortSignal) || tenureSignal.aborted) fail('BACKEND_UNAVAILABLE', 'Handoff is closed.');
  const signal = handlerSignal ? AbortSignal.any([tenureSignal, handlerSignal]) : tenureSignal;
  const consumer = await connectMcpSession({ ...options, endpoint, capability, signal });
  const close = () => {
    subscription[Symbol.dispose]();
    consumer.close();
  };
  const subscription = addAbortListener(signal, close);
  if (signal.aborted || consumer.resources.closed) {
    close();
    fail('BACKEND_UNAVAILABLE', 'Handoff ended before the connection could be used.');
  }
  return Object.freeze({ consumer, signal, close });
}
