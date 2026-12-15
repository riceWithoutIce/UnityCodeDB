import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { captureExecution } from './codedb-session-execution-settlement.mjs';
import { SnapshotChannel } from './codedb-session-snapshot-channel.mjs';
import { projectBudget, exact } from './codedb-session-resource-budget.mjs';
import { SessionLifecycle, validateDeadlineProof } from './codedb-session-lifecycle.mjs';
import { gateIdentity, validateDefinition, canonical, equal, parseStrictBytes, hashBytes } from './codedb-session-contract.mjs';

export const ROUTES = Object.freeze(['query.find', 'query.search', 'query.text_search', 'query.read', 'query.context',
  'observation.integration', 'mutation.install', 'mutation.repair', 'mutation.upgrade', 'mutation.uninstall']);
const requestKeys = ['kind', 'operation_key', 'payload_json', 'payload_sha256', 'expected_snapshot_revision', 'route', 'scope', 'deadline'];
const sessionKeys = ['project_identity', 'binding', 'role', 'lease_deadline', 'lease_observed_at', 'recover_drain_id'];
const rejected = reason => ({ status: reason === 'BUSY' ? 'Busy' : reason === 'OPERATION_CONFLICT' ? 'Conflict' : 'Rejected', reason });
const id = () => crypto.randomBytes(16).toString('hex');
const classKeys = { query: ['activeQueries', 'queuedQueries', 'maxActiveQueries'],
  observation: ['activeObservations', 'queuedObservations', 'maxActiveObservations'],
  mutation: ['activeMutations', 'queuedMutations', 'maxActiveMutations'] };
const terminal = s => ['Completed', 'Failed'].includes(s);
function json(value, maximum) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > maximum) throw new Error('BYTES');
  const parsed = parseStrictBytes(Buffer.from(value), maximum);
  if (canonical(parsed) !== value) throw new Error('CANONICAL');
}

export class WorkAdmission {
  #authority; #budget; #policy; #adapters; #channel; #lifecycle;
  #sessions = new Set(); #records = new Map(); #flights = new Set(); #queues = { query: [], observation: [], mutation: [] };
  #closed = false; #everEditor = false; #leaseTimer = null; #closers = new Set(); #scheduling = false;
  constructor({ authority, policy, adapters } = {}) {
    if (!(authority instanceof SessionAuthority) || !exact(adapters, ['authenticate', 'authenticateViewer', 'authorize', 'execute', 'stop', 'controlEvidence'])
        || !['authenticate', 'authenticateViewer', 'authorize', 'execute', 'stop'].every(k => typeof adapters[k] === 'function')
        || !adapters.controlEvidence || typeof adapters.controlEvidence !== 'object') throw new TypeError('Exact trusted D0 adapters required.');
    this.#authority = authority; this.#budget = projectBudget(authority, policy); this.#policy = this.#budget.policy;
    this.#adapters = Object.freeze({ ...adapters }); this.#budget.claimManager();
    this.#channel = new SnapshotChannel({ authority, authenticate: adapters.authenticateViewer, resourceBudget: this.#budget,
      policy: { maxAuthentications: policy.maxAuthentications, maxViewers: policy.maxViewers, maxReads: policy.maxReads,
        maxSubscriptions: policy.maxSubscriptions, maxWaits: policy.maxSnapshotWaits, maxRequestMs: policy.maxRequestMs } });
    this.#lifecycle = new SessionLifecycle({ authority, policy: this.#policy, evidence: adapters.controlEvidence,
      stop: adapters.stop, onDrain: d => this.#drain(d), onUnavailable: reason => this.#unavailable(reason),
      unsettled: () => [...this.#flights].map(f => f.id) });
    void this.#watchBudget();
  }
  get snapshotChannel() { return this.#channel; }
  ownsAuthority(authority) { return this.#authority === authority; }
  get resources() { return this.#budget.usage; }
  get lifecycle() { return this.#lifecycle.description; }
  #control(options = {}, session = null, deadline = null) {
    const now = performance.now(), timeout = options?.timeoutMs ?? this.#policy.maxRequestMs;
    if (!options || typeof options !== 'object' || Object.keys(options).some(k => !['signal', 'timeoutMs'].includes(k))
        || options.signal !== undefined && !(options.signal instanceof AbortSignal) || !Number.isSafeInteger(timeout)
        || timeout <= 0 || timeout > this.#policy.maxRequestMs) return { invalid: true };
    return { signal: options.signal, deadline: Math.min(deadline ?? Infinity, now + timeout), session, ended: null };
  }
  #local(c) {
    if (c.invalid) return rejected('INCOMPATIBLE_SCHEMA');
    if (c.ended) return { status: c.ended };
    if (this.#closed || c.session?.closed) return { status: 'Closed' };
    if (c.signal?.aborted) return { status: 'Cancelled' };
    if (performance.now() >= c.deadline) return { status: 'DeadlineExceeded' };
    return null;
  }
  #await(promise, c) {
    return new Promise(resolve => {
      let done = false, timer;
      const finish = value => {
        if (done) return; done = true; clearTimeout(timer); c.signal?.removeEventListener('abort', abort);
        this.#closers.delete(close); c.session?.closers.delete(close); c.cancel = null; resolve(value);
      };
      const stop = status => { c.ended = status; finish({ status }); };
      c.cancel = stop;
      const abort = () => stop('Cancelled'), close = () => stop('Closed');
      this.#closers.add(close); c.session?.closers.add(close);
      c.signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => stop('DeadlineExceeded'), Math.max(1, Math.ceil(c.deadline - performance.now())));
      const local = this.#local(c); if (local) finish(local);
      promise.then(finish, () => finish(rejected('ADAPTER_FAILED')));
    });
  }
  #sessionRequest(request) {
    if (!exact(request, sessionKeys) || !['Editor', 'MCP'].includes(request.role)) throw new Error();
    gateIdentity(request, this.#authority.location, this.#authority.binding);
    if (request.role === 'MCP') {
      if ([request.lease_deadline, request.lease_observed_at, request.recover_drain_id].some(v => v !== null)) throw new Error();
    } else {
      if (!Number.isFinite(request.lease_deadline) || request.lease_deadline <= performance.now()
          || request.lease_deadline > performance.now() + this.#policy.maxRequestMs) throw new Error();
      validateDefinition(request.lease_observed_at, 'snapshot-wire', 'time');
      if (Date.parse(request.lease_observed_at) > Date.now()) throw new Error();
      if (request.recover_drain_id !== null) validateDefinition(request.recover_drain_id, 'snapshot-wire', 'id');
    }
    const captured = structuredClone(request); Object.freeze(captured.binding); return Object.freeze(captured);
  }
  #validIdentity(receipt, request, challenge) {
    return exact(receipt, ['project_identity', 'binding', 'request', 'challenge', 'principal', 'scopes', 'coordinator_fact_ref'])
      && receipt.challenge === challenge && receipt.principal && typeof receipt.principal === 'object' && !Array.isArray(receipt.principal)
      && receipt.project_identity === this.#authority.location.project_identity && equal(receipt.binding, this.#authority.binding)
      && equal(receipt.request, request) && Array.isArray(receipt.scopes) && receipt.scopes.length <= ROUTES.length
      && new Set(receipt.scopes).size === receipt.scopes.length && receipt.scopes.every(s => ROUTES.includes(s))
      && (request.role === 'Editor' || receipt.coordinator_fact_ref === null);
  }
  #validAuthorization(r, request, principal, challenge, sharingKey = null) {
    return exact(r, ['project_identity', 'binding', 'request', 'challenge', 'principal', 'allowed', 'sharing_key'])
      && r.project_identity === this.#authority.location.project_identity && equal(r.binding, this.#authority.binding)
      && equal(r.request, request) && r.challenge === challenge && equal(r.principal, principal) && r.allowed === true
      && typeof r.sharing_key === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(r.sharing_key)
      && (sharingKey === null || r.sharing_key === sharingKey);
  }
  #authorization(request, principal, challenge) {
    return this.#adapters.authorize({ request: structuredClone(request), principal: structuredClone(principal), challenge });
  }
  async #authenticate(request, credential, options, session = null) {
    const control = this.#control(options, session); const local = this.#local(control); if (local) return local;
    let captured;
    try { captured = this.#sessionRequest(request); } catch (e) { return rejected(e.code ?? 'INCOMPATIBLE_SCHEMA'); }
    if (session && captured.role !== session.role) return rejected('BINDING_CONFLICT');
    if (session?.authenticating || session?.pendingControl) return rejected('BUSY');
    const roleKey = captured.role === 'Editor' ? 'editorSessions' : 'mcpSessions';
    const slot = this.#budget.reserve({ authentications: 1, ...(!session ? { [roleKey]: 1 } : {}) });
    if (!slot) return rejected('BUSY');
    if (session) session.authenticating = true;
    const challenge = Object.freeze({}); let settled = false, callerDone = false, transferred = false;
    const release = () => { if (settled && callerDone) { if (!transferred) slot.release(); if (session) session.authenticating = false; this.#releaseSession(session); } };
    const work = Promise.resolve().then(() => this.#adapters.authenticate({ request: captured, credential, challenge }))
      .then(receipt => ({ receipt }), () => ({ failed: true })).finally(() => { settled = true; release(); });
    let created = null;
    try {
      const outcome = await this.#await(work, control); if (outcome.status) return outcome;
      const receipt = outcome.receipt;
      if (!this.#validIdentity(receipt, captured, challenge)
          || session && (!equal(receipt.principal, session.principal) || !equal(receipt.scopes, session.scopes))) return rejected('BINDING_CONFLICT');
      if (receipt.coordinator_fact_ref !== null) validateDefinition(receipt.coordinator_fact_ref, 'publication-state', 'fact_ref');
      const stopped = this.#local(control); if (stopped) return stopped;
      if (session) {
        if (session.role === 'Editor' && session.observed === captured.lease_observed_at)
          session.deadline = Math.min(session.deadline, captured.lease_deadline);
        else { session.deadline = captured.lease_deadline; session.observed = captured.lease_observed_at; }
      } else {
        slot.release(); const own = this.#budget.reserve({ [roleKey]: 1 });
        if (!own) return rejected('BUSY'); transferred = true;
        created = session = { role: captured.role, principal: structuredClone(receipt.principal), scopes: [...receipt.scopes],
          deadline: captured.lease_deadline, observed: captured.lease_observed_at, slot: own, closed: false,
          closers: new Set(), members: new Set(), authenticating: false, verified: captured.role !== 'Editor', pendingControl: false };
        this.#sessions.add(session);
      }
      if (session.role === 'Editor') {
        const best = this.#bestEditor(true);
        if (!best || session.deadline <= performance.now()) { if (created) this.#detach(created); return rejected('EDITOR_OFFLINE'); }
        session.pendingControl = true;
        const publishingSession = session;
        const publication = this.#lifecycle.editorOnline({ deadline: best.deadline, observed: best.observed }, captured.recover_drain_id, receipt.coordinator_fact_ref)
          .finally(() => { publishingSession.pendingControl = false; this.#releaseSession(publishingSession); });
        const accepted = await this.#await(publication, control);
        if (accepted.status !== 'Completed') { if (created) this.#detach(created); return accepted; }
        session.verified = true;
        this.#everEditor = true; this.#armLeases();
      }
      const late = this.#local(control); if (late) { if (created) this.#detach(created); return late; }
      return created ? { status: 'Attached', session: this.#handle(created) } : { status: 'Completed' };
    } catch { if (created) this.#detach(created); return rejected('BINDING_CONFLICT'); }
    finally { callerDone = true; release(); }
  }
  attach(request, credential, options) { return this.#authenticate(request, credential, options); }
  #handle(s) {
    return Object.freeze({ heartbeat: (request, credential, options) => this.#authenticate(request, credential, options, s),
      submit: (request, options) => this.#submit(s, request, options),
      submitWire: (request, options) => this.#submitWire(s, request, options),
      // Only this authenticated original Editor handle may request retirement.
      // Acceptance is not the lifecycle's asynchronous stop/exit proof.
      retire: (...args) => {
        if (args.length) return rejected('INCOMPATIBLE_SCHEMA');
        if (s.role !== 'Editor') return rejected('PERMISSION_DENIED');
        if (s.closed || !s.verified || s.deadline <= performance.now() || this.#closed || this.#authority.unavailable)
          return rejected('EDITOR_OFFLINE');
        return this.retire();
      }, detach: () => this.#detach(s) });
  }
  #bestEditor(includePending = false) { return [...this.#sessions].filter(s => !s.closed && s.role === 'Editor' && (includePending || s.verified) && s.deadline > performance.now()).sort((a, b) => b.deadline - a.deadline)[0] ?? null; }
  #eligible() {
    this.#expireLeases();
    return !this.#closed && !this.#authority.unavailable && this.#lifecycle.state === 'Serving' && this.#bestEditor()
      && !['Draining', 'Stopped', 'Faulted'].includes(this.#authority.backendState);
  }
  #armLeases() {
    clearTimeout(this.#leaseTimer);
    const best = this.#bestEditor(); if (!best) return;
    this.#leaseTimer = setTimeout(() => this.#expireLeases(), Math.max(1, best.deadline - performance.now()));
  }
  #expireLeases() {
    if (this.#everEditor && !this.#bestEditor()) this.#lifecycle.editorLost();
    this.#armLeases();
  }
  #releaseSession(s) {
    if (s?.closed && !s.authenticating && !s.pendingControl && !s.pendingCredentials && s.members.size === 0) s.slot.release();
  }
  #detach(s) {
    if (s.closed) return; s.closed = true;
    for (const close of s.closers) close();
    for (const member of s.members) { this.#cancel(member, 'Closed'); member.record.members.delete(member.mapKey); }
    this.#sessions.delete(s); this.#releaseSession(s);
    if (s.role === 'Editor') { if (!this.#bestEditor() && this.#everEditor) this.#lifecycle.editorLost(); this.#armLeases(); }
  }
  #workRequest(request) {
    if (!exact(request, requestKeys) || !Object.hasOwn(classKeys, request.kind) || !ROUTES.includes(request.route)
        || !request.route.startsWith(request.kind + '.') || typeof request.scope !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(request.scope)
        || typeof request.operation_key !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(request.operation_key)) throw new Error();
    if (Buffer.byteLength(request.operation_key) > this.#policy.maxOperationKeyBytes) throw new RangeError('KEY_TOO_LARGE');
    if (Buffer.byteLength(canonical(request)) > this.#policy.maxRequestBytes) throw new RangeError('REQUEST_TOO_LARGE');
    json(request.payload_json, this.#policy.maxRequestBytes);
    if (hashBytes(Buffer.from(request.payload_json)) !== request.payload_sha256) throw new Error();
    validateDefinition(request.expected_snapshot_revision, 'snapshot-wire', 'revision');
    if (!Number.isFinite(request.deadline)) throw new Error();
    return Object.freeze({ ...request });
  }
  // Wire duration becomes an absolute deadline exactly once in this owner.
  // Replays use the same retained operation record; there is no transport ticket
  // or second deadline/history map that could renew work after reconnect.
  #submitWire(s, input, options) {
    const keys = requestKeys.filter(k => k !== 'deadline').concat('request_ms');
    if (!exact(input, keys) || !Number.isSafeInteger(input.request_ms) || input.request_ms <= 0
        || input.request_ms > this.#policy.maxRequestMs) return rejected('INCOMPATIBLE_SCHEMA');
    const prior = this.#records.get(input.operation_key);
    if (prior && prior.wireRequestMs !== input.request_ms) return rejected('OPERATION_CONFLICT');
    const { request_ms, ...payload } = input;
    let remoteDeadline = prior?.remoteDeadline ?? null;
    if (!prior && input.kind === 'query' && input.route !== 'query.find') {
      const local = this.#local(this.#control(options, s)); if (local) return local;
      try {
        // Capture the original shared-clock budget BEFORE the local deadline.
        // No later adapter converts a remaining/performance budget or creates a
        // second remote cutoff. Replays retain the original record/flight proof.
        remoteDeadline = this.#authority.lifecycleClock.deadline(request_ms);
        validateDeadlineProof(remoteDeadline);
        if (!this.#authority.lifecycleClock.check(remoteDeadline)) return rejected('STALE_OPERATION');
        remoteDeadline = Object.freeze({ ...remoteDeadline });
      } catch { return rejected('BACKEND_UNAVAILABLE'); }
    }
    return this.#submit(s, { ...payload, deadline: prior?.request.deadline ?? performance.now() + request_ms }, options, request_ms, remoteDeadline);
  }
  #submit(s, input, options, wireRequestMs = null, remoteDeadline = null) {
    const control = this.#control(options, s), local = this.#local(control); if (local) return local;
    let request;
    try { request = this.#workRequest(input); } catch (e) { return rejected(e instanceof RangeError ? e.message : 'INCOMPATIBLE_SCHEMA'); }
    if (!s.scopes.includes(request.route)) return rejected('PERMISSION_DENIED');
    // The raw local-only API cannot invent a shared-clock proof from an old
    // performance deadline. Non-find queries enter through original wire intake.
    if (request.kind === 'query' && request.route !== 'query.find' && remoteDeadline === null) return rejected('CAPABILITY_UNAVAILABLE');
    this.#expireLeases();
    const fingerprint = canonical(request), prior = this.#records.get(request.operation_key);
    if (prior) {
      if (prior.fingerprint !== fingerprint || prior.wireRequestMs !== wireRequestMs) return rejected('OPERATION_CONFLICT');
      if (!this.#eligible()) return rejected('EDITOR_OFFLINE');
      return this.#membership(s, prior, 'Joined', wireRequestMs !== null);
    }
    if (!this.#eligible()) return rejected('EDITOR_OFFLINE');
    if (this.#authority.snapshotRevision !== request.expected_snapshot_revision) return rejected('STALE_OPERATION');
    const now = performance.now();
    if (request.deadline <= now || request.deadline > now + this.#policy.maxRequestMs) return rejected('STALE_OPERATION');
    const shareKey = canonical({ kind: request.kind, payload_json: request.payload_json, expected_snapshot_revision: request.expected_snapshot_revision,
      route: request.route, scope: request.scope });
    let flight = request.kind === 'mutation' ? null : [...this.#flights].find(f => f.shareKey === shareKey && !terminal(f.state));
    const reservedBytes = Buffer.byteLength(fingerprint) + (remoteDeadline ? Buffer.byteLength(canonical(remoteDeadline)) : 0) + this.#policy.maxResultBytes;
    const retention = this.#budget.reserve({ retainedOperations: 1, retainedBytes: reservedBytes });
    if (!retention) return rejected('BUSY');
    let project, classSlot, clientSlot;
    if (!flight) {
      project = this.#budget.reserve({ projectInflight: 1 });
      const [active, queued] = classKeys[request.kind];
      classSlot = this.#budget.reserve({ [active]: 1 });
      const activeNow = Boolean(classSlot);
      if (!classSlot) classSlot = this.#budget.reserve({ [queued]: 1 });
      if (!project || !classSlot) { retention.release(); project?.release(); classSlot?.release(); return rejected('BUSY'); }
      flight = { id: id(), request, shareKey, deadline: request.deadline, originalDeadline: request.deadline, lifecycleConstraint: null, remoteDeadline,
        state: activeNow ? 'Admitted' : 'Queued', project, classSlot, records: new Set(), clients: new Set(),
        timer: null, stage: null, drained: false, finished: false, result: null, reason: null, activeNow, sharingKey: null };
    }
    clientSlot = this.#budget.reserve({}, { client: s });
    if (!clientSlot) { retention.release(); if (!this.#flights.has(flight)) { project?.release(); classSlot?.release(); } return rejected('BUSY'); }
    const record = { key: request.operation_key, request, fingerprint, wireRequestMs, remoteDeadline, flight, retention, members: new Map() };
    this.#records.set(record.key, record); flight.records.add(record);
    const member = this.#member(s, record, clientSlot, wireRequestMs !== null);
    if (!this.#flights.has(flight)) {
      this.#flights.add(flight); if (!flight.activeNow) this.#queues[request.kind].push(flight);
      this.#armFlight(flight);
    }
    this.#schedule();
    return { status: flight.records.size > 1 ? 'Joined' : 'Accepted', operation: member.handle };
  }
  #membership(s, record, status, independent = false) {
    const old = independent ? null : record.members.get(s); if (old) return old.cancelled ? { status: 'Cancelled' } : { status, operation: old.handle };
    if (terminal(record.flight.state)) return { status, operation: this.#terminalHandle(s, record) };
    const slot = terminal(record.flight.state) ? null : this.#budget.reserve({}, { client: s });
    if (!terminal(record.flight.state) && !slot) return rejected('BUSY');
    return { status, operation: this.#member(s, record, slot, independent).handle };
  }
  #terminalHandle(s, record, deliveryAllowed = null, deadline = null) {
    const f = record.flight;
    const canDeliver = () => (deliveryAllowed ? deliveryAllowed() : this.#eligible())
      && (f.state !== 'Completed' || !this.#constraintFailure(f));
    let cancelled = false, pending = null;
    return Object.freeze({ wait: async options => {
      const control = this.#control(options, s, deadline), local = this.#local(control); if (local) return local;
      if (cancelled) return { status: 'Cancelled' };
      if (pending) return rejected('BUSY');
      if (!canDeliver() || !s.scopes.includes(f.request.route)) return rejected('EDITOR_OFFLINE');
      const slot = this.#budget.reserve({ authentications: 1 }, { client: s }); if (!slot) return rejected('BUSY');
      const challenge = Object.freeze({}); s.pendingCredentials = (s.pendingCredentials ?? 0) + 1; pending = control;
      const work = Promise.resolve().then(() => this.#authorization(record.request, s.principal, challenge))
        .then(r => ({ allowed: this.#validAuthorization(r, record.request, s.principal, challenge, f.sharingKey) }), () => ({ allowed: false }))
        .finally(() => { slot.release(); s.pendingCredentials--; pending = null; this.#releaseSession(s); });
      const result = await this.#await(work, control); if (result.status) return result;
      if (!result.allowed) return rejected('PERMISSION_DENIED');
      return canDeliver() && !s.closed && !cancelled ? this.#result(f) : rejected('EDITOR_OFFLINE');
    }, cancel: () => { if (s.closed) return { status: 'Closed' };
      if (!s.scopes.includes(record.request.route)) return rejected('PERMISSION_DENIED');
      cancelled = true; pending?.cancel?.('Cancelled'); return { status: 'Cancelled' }; },
    description: () => Object.freeze({ operation_id: f.id, state: f.state, original_deadline: f.originalDeadline,
      lifecycle_constraint: f.lifecycleConstraint, reason: f.reason }) });
  }
  #member(s, record, slot, independent = false) {
    let authorizedResolve;
    const member = { session: s, record, slot, cancelled: false, pending: null, handle: null,
      authState: 'Pending', authPending: false, authorizedResolve: null,
      authorizedPromise: new Promise(resolve => { authorizedResolve = resolve; }) };
    member.authorizedResolve = authorizedResolve;
    member.handle = Object.freeze({ wait: options => this.#waitWork(member, options),
      cancel: () => member.session.closed ? { status: 'Closed' }
        : !member.session.scopes.includes(record.request.route) ? rejected('PERMISSION_DENIED') : this.#cancel(member, 'Cancelled'),
      description: () => Object.freeze({ operation_id: record.flight.id, state: record.flight.state,
        original_deadline: record.flight.originalDeadline, lifecycle_constraint: record.flight.lifecycleConstraint, reason: record.flight.reason }) });
    member.mapKey = independent ? member : s;
    record.members.set(member.mapKey, member); s.members.add(member); record.flight.clients.add(member); return member;
  }
  #cancel(member, status) {
    member.cancelled = true; member.pending?.({ status });
    // Real execution and its client occupancy remain reserved until settle.
    if (member.record.flight.finished) { member.slot?.release(); member.session.members.delete(member); member.record.flight.clients.delete(member); this.#releaseSession(member.session); }
    return { status };
  }
  async #waitWork(member, options) {
    const c = this.#control(options, member.session, terminal(member.record.flight.state) ? null
      : Math.min(member.record.flight.deadline, member.record.request.deadline)), local = this.#local(c);
    if (local) return local; if (member.cancelled) return { status: 'Cancelled' };
    if (!this.#deliveryAllowed(member)) return rejected('EDITOR_OFFLINE');
    const f = member.record.flight;
    if (terminal(f.state) && member.authState === 'Allowed') return this.#terminalHandle(member.session, member.record, () => !member.cancelled && this.#deliveryAllowed(member), c.deadline).wait(options);
    if (member.authState === 'Denied') return rejected('PERMISSION_DENIED');
    if (member.pending) return rejected('BUSY');
    const slot = this.#budget.reserve({ workWaiters: 1 }, { operation: f }); if (!slot) return rejected('BUSY');
    let wake;
    const promise = new Promise(resolve => { wake = resolve; member.pending = resolve; });
    try {
      if (member.authState !== 'Allowed') {
        const authorized = await this.#await(Promise.race([member.authorizedPromise, promise]), c);
        if (authorized.status) return authorized;
        if (member.authState !== 'Allowed') return rejected('PERMISSION_DENIED');
      }
      if (terminal(f.state)) return this.#deliveryAllowed(member) ? this.#terminalHandle(member.session, member.record, () => !member.cancelled && this.#deliveryAllowed(member), c.deadline).wait(options) : rejected('EDITOR_OFFLINE');
      const result = await this.#await(promise, c);
      if (result.status) return result;
      if (member.cancelled || member.session.closed) return { status: member.session.closed ? 'Closed' : 'Cancelled' };
      if (!this.#deliveryAllowed(member)) return rejected('EDITOR_OFFLINE');
      return this.#terminalHandle(member.session, member.record, () => !member.cancelled && this.#deliveryAllowed(member), c.deadline).wait(options);
    } finally { if (member.pending === wake) member.pending = null; slot.release(); }
  }
  #result(f) { return f.state === 'Completed' ? { status: 'Completed', operation_id: f.id, result_json: f.result }
    : { status: 'Failed', operation_id: f.id, reason: f.reason }; }
  #deliveryAllowed(member) {
    const f = member.record.flight;
    if (member.session.closed || !member.session.scopes.includes(f.request.route)) return false;
    if (f.state === 'Completed' && this.#constraintFailure(f)) return false;
    return this.#eligible() || f.drained && f.request.kind !== 'mutation' && performance.now() < f.deadline
      && ['EditorDrainRecoverable', 'Finalizing'].includes(this.#lifecycle.state);
  }
  #constraintFailure(f) {
    if (!f.lifecycleConstraint && !f.remoteDeadline) return null;
    try {
      const clock = this.#authority.lifecycleClock;
      if (!clock) return 'CLOCK_UNAVAILABLE';
      if (f.remoteDeadline && !clock.check(f.remoteDeadline)) return 'DEADLINE_EXCEEDED';
      return !f.lifecycleConstraint || clock.check(f.lifecycleConstraint.proof) ? null : 'DRAIN_TIMEOUT';
    } catch (e) { return ['CLOCK_PROOF_INVALID', 'CLOCK_BINDING_MISMATCH', 'CLOCK_UNAVAILABLE'].includes(e.internal_reason)
      ? e.internal_reason : 'CLOCK_UNAVAILABLE'; }
  }
  #flightFailure(f) {
    // Clock domains are checked separately. Only local business/stage values
    // are compared with performance.now; ticks never enter their Math.min.
    return this.#constraintFailure(f) ?? (performance.now() >= f.deadline ? 'DEADLINE_EXCEEDED'
      : f.drained && f.stage && performance.now() >= f.stage.deadline ? 'DRAIN_TIMEOUT' : null);
  }
  #armFlight(f) {
    clearTimeout(f.timer);
    let remaining = Math.max(0, f.deadline - performance.now());
    if (f.drained && f.stage) remaining = Math.min(remaining, Math.max(0, f.stage.deadline - performance.now()));
    if (f.lifecycleConstraint) {
      try { remaining = Math.min(remaining, this.#authority.lifecycleClock.remainingMs(f.lifecycleConstraint.proof)); }
      catch { remaining = 0; }
    }
    if (f.remoteDeadline) {
      try { remaining = Math.min(remaining, this.#authority.lifecycleClock.remainingMs(f.remoteDeadline)); }
      catch { remaining = 0; }
    }
    f.timer = setTimeout(() => {
      const reason = this.#flightFailure(f);
      if (!reason) { this.#armFlight(f); return; }
      this.#terminal(f, 'Failed', reason);
      if (['Queued', 'Admitted'].includes(f.executionState ?? f.state) && !f.running) this.#settled(f);
    }, Math.max(1, Math.ceil(remaining)));
  }
  #terminal(f, state, reason, result = null) {
    if (terminal(f.state)) return;
    f.executionState = f.state; f.state = state; f.reason = reason; f.result = result;
    for (const member of f.clients) member.pending?.({ ready: true });
  }
  #settled(f) {
    f.executionSettled = true;
    if (f.finished || [...f.clients].some(m => m.authPending)) return;
    f.finished = true; clearTimeout(f.timer); f.project.release(); f.classSlot.release();
    this.#flights.delete(f);
    this.#lifecycle.notifyWorkSettled();
    const q = this.#queues[f.request.kind], index = q.indexOf(f); if (index >= 0) q.splice(index, 1);
    for (const member of f.clients) {
      member.slot?.release(); member.record.members.delete(member.mapKey); member.session.members.delete(member); this.#releaseSession(member.session);
    }
    f.clients.clear();
    this.#schedule();
  }
  #schedule() {
    if (this.#scheduling) return; this.#scheduling = true;
    try {
      for (const f of this.#flights) if (!terminal(f.state)) {
        const failure = this.#flightFailure(f);
        if (failure) {
          this.#terminal(f, 'Failed', failure);
          if (!f.running) this.#settled(f);
        }
      }
      for (const [kind, queue] of Object.entries(this.#queues)) {
        while (queue.length && this.#budget.usage[classKeys[kind][0]] < this.#policy[classKeys[kind][2]]) {
          const f = queue.shift(); if (f.finished || terminal(f.state)) continue;
          f.classSlot.release(); f.classSlot = this.#budget.reserve({ [classKeys[kind][0]]: 1 });
          f.activeNow = true; f.state = 'Admitted';
        }
      }
      for (const f of this.#flights) if (!terminal(f.state)) for (const member of f.clients) if (member.authState === 'Pending' && !member.authPending) {
        const auth = this.#budget.reserve({ authentications: 1 }); if (!auth) break;
        member.authPending = true; void this.#authorizeMember(f, member, auth);
      }
      for (const f of this.#flights) if (f.activeNow && f.state === 'Admitted' && !f.running) {
        if (f.drained || !this.#eligible()) { this.#terminal(f, 'Failed', 'EDITOR_OFFLINE'); this.#settled(f); continue; }
        if (![...f.clients].some(m => m.authState === 'Allowed')) {
          if ([...f.clients].every(m => m.authState === 'Denied')) { this.#terminal(f, 'Failed', 'PERMISSION_DENIED'); this.#settled(f); }
          continue;
        }
        f.running = true; f.state = 'Running'; void this.#run(f);
      }
    } finally { this.#scheduling = false; }
  }
  async #watchBudget() {
    while (!this.#closed || this.#flights.size) {
      this.#schedule(); const version = this.#budget.version; await this.#budget.wait(version);
    }
  }
  async #authorizeMember(f, member, slot) {
    const challenge = Object.freeze({});
    try {
      const r = await this.#authorization(member.record.request, member.session.principal, challenge);
      if (!this.#validAuthorization(r, member.record.request, member.session.principal, challenge, f.sharingKey)
          || member.session.closed || member.cancelled
          || this.#constraintFailure(f)
          || performance.now() >= Math.min(f.deadline, member.record.request.deadline)) throw new Error();
      if (f.sharingKey === null) f.sharingKey = r.sharing_key;
      member.authState = 'Allowed';
    } catch { member.authState = 'Denied'; }
    finally {
      member.authPending = false; slot.release(); member.authorizedResolve({ authorized: true });
      if (f.executionSettled) this.#settled(f); else this.#schedule();
    }
  }
  async #run(f) {
    let execution;
    try {
      const proof = Object.freeze({});
      execution = captureExecution(() => {
        const failure = this.#flightFailure(f);
        if (failure) { this.#terminal(f, 'Failed', failure); return null; }
        return this.#adapters.execute({ project_identity: this.#authority.location.project_identity,
        binding: this.#authority.binding, operation_id: f.id, request: f.request, deadline: f.deadline, challenge: proof,
        principal: Object.freeze({ sharing_key: f.sharingKey }), scope: f.request.scope,
        stages: Object.freeze({ begin: request => this.#stage(f, request) }),
        ...(f.remoteDeadline ? { deadline_proof: f.remoteDeadline } : {}) });
      });
      const work = execution.result.then(async receipt => {
        const settlement = await execution.settled;
        return settlement.status === 'Settled' ? { receipt } : { failed: true };
      }, () => ({ failed: true }));
      const response = await this.#await(work, { deadline: f.deadline, signal: null, session: null, ended: null });
      const failure = this.#flightFailure(f);
      if (response.status || terminal(f.state) || failure) {
        this.#terminal(f, 'Failed', failure ?? 'DEADLINE_EXCEEDED'); await work; return;
      }
      const result = response.receipt;
      if (!exact(result, ['project_identity', 'binding', 'operation_id', 'challenge', 'outcome', 'result_json', 'journal_ref'])
          || result.project_identity !== this.#authority.location.project_identity || !equal(result.binding, this.#authority.binding)
          || result.operation_id !== f.id || result.challenge !== proof || !['Completed', 'Failed'].includes(result.outcome)) throw new Error();
      json(result.result_json, this.#policy.maxResultBytes);
      if (f.request.kind === 'mutation') {
        validateDefinition(result.journal_ref, 'publication-state', 'record_ref');
        if (!f.stage || !f.stage.completed) throw new Error();
      } else if (result.journal_ref !== null) throw new Error();
      const finalFailure = this.#flightFailure(f);
      if (finalFailure) this.#terminal(f, 'Failed', finalFailure);
      else this.#terminal(f, result.outcome, result.outcome === 'Failed' ? 'OWNER_FAILED' : null, result.result_json);
    } catch { this.#terminal(f, 'Failed', 'INVALID_EXECUTION_RECEIPT'); }
    finally {
      // Public failure/timeout does not release original execution capacity.
      // Unknown transport loss retains this existing bounded flight, without a
      // retry, new queue or a fabricated never-resolving completion promise.
      if (!execution || (await execution.settled).status === 'Settled') this.#settled(f);
      else { f.executionUnconfirmed = true; clearTimeout(f.timer); }
    }
  }
  #stage(f, request) {
    if (!exact(request, ['stage_id', 'remaining_ms', 'journal_ref']) || typeof request.stage_id !== 'string'
        || !/^[A-Za-z0-9._:-]{1,128}$/.test(request.stage_id) || !Number.isSafeInteger(request.remaining_ms)
        || request.remaining_ms <= 0 || request.remaining_ms > this.#policy.maxAtomicStageRemainingMs) return rejected('INCOMPATIBLE_SCHEMA');
    try { validateDefinition(request.journal_ref, 'publication-state', 'record_ref'); } catch { return rejected('BINDING_CONFLICT'); }
    if (f.request.kind !== 'mutation' || f.state !== 'Running' || f.drained || !this.#eligible() || f.stage && !f.stage.completed)
      return rejected('AUTHORITY_RETIRING');
    const stage = { id: request.stage_id, deadline: Math.min(f.deadline, performance.now() + request.remaining_ms), completed: false };
    f.stage = stage;
    const valid = () => !stage.completed && !f.finished && !this.#constraintFailure(f)
      && performance.now() < Math.min(stage.deadline, f.deadline);
    return { status: 'StageGranted', permit: Object.freeze({ deadline: stage.deadline, valid,
      complete: () => { if (!valid()) return rejected('STALE_OPERATION'); stage.completed = true; return { status: 'Completed' }; } }) };
  }
  #drain(d) {
    for (const f of this.#flights) {
      try {
        validateDeadlineProof(d.deadline);
        const old = f.lifecycleConstraint?.proof;
        if (old && !['clock_contract', 'domain_id', 'frequency'].every(k => old[k] === d.deadline[k])) {
          this.#terminal(f, 'Failed', 'CLOCK_BINDING_MISMATCH'); continue;
        }
        if (!old || BigInt(d.deadline.deadline_ticks) < BigInt(old.deadline_ticks))
          f.lifecycleConstraint = Object.freeze({ source_drain_id: d.id, proof: Object.freeze({ ...d.deadline }) });
      } catch { this.#terminal(f, 'Failed', 'CLOCK_PROOF_INVALID'); continue; }
      f.drained = true;
      if (!f.running) { this.#terminal(f, 'Failed', 'EDITOR_OFFLINE'); this.#settled(f); }
      else if (f.request.kind === 'mutation' && !f.stage) { this.#terminal(f, 'Failed', 'EDITOR_OFFLINE'); this.#armFlight(f); }
      else this.#armFlight(f);
    }
  }
  #unavailable(reason) {
    for (const f of this.#flights) {
      this.#terminal(f, 'Failed', reason);
      if (!f.running) this.#settled(f);
    }
  }
  retire(...args) { this.#lifecycle.retire(...args); return { status: 'Accepted' }; }
  close() {
    if (this.#closed) return { status: 'Closed' };
    this.#closed = true; this.#lifecycle.retire(); clearTimeout(this.#leaseTimer);
    this.#channel.close(); for (const close of this.#closers) close();
    for (const s of this.#sessions) this.#detach(s);
    return { status: 'Closed' };
  }
}
