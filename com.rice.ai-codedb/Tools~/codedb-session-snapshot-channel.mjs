import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { WIRE_LIMIT, validateBinding, gateIdentity, equal, canonical } from './codedb-session-contract.mjs';
import { requireBudget, existingBudget } from './codedb-session-resource-budget.mjs';

const policyKeys = ['maxAuthentications', 'maxViewers', 'maxReads', 'maxSubscriptions', 'maxWaits', 'maxRequestMs'];
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const reasons = Object.freeze({ INCOMPATIBLE_SCHEMA: 'Invalid snapshot channel request.',
  BINDING_CONFLICT: 'Authenticated current binding required.', OWNER_EPOCH_INVALIDATED: 'Current owner epoch is invalid.',
  SNAPSHOT_UNAVAILABLE: 'No committed snapshot available.', BACKEND_UNAVAILABLE: 'Current authority unavailable.',
  BUSY: 'Snapshot channel capacity exhausted.', RESPONSE_TOO_LARGE: 'Committed response exceeds byte limit.' });

// A local, trusted-host seam, not a transport endpoint. It owns no service lease,
// disk reader, query queue or sender. Each response transfers a bounded byte copy.
export class SnapshotChannel {
  #authority; #identity; #binding; #port; #authenticate; #policy; #closed = false;
  #auth = 0; #reservedViewers = 0; #reads = 0; #waits = 0;
  #viewers = new Set(); #subscriptions = new Set(); #closers = new Set();
  #budget = null;
  constructor({ authority, authenticate, policy, resourceBudget } = {}) {
    if (!(authority instanceof SessionAuthority) || typeof authenticate !== 'function'
        || !exact(policy, policyKeys) || !policyKeys.every(k => Number.isSafeInteger(policy[k]) && policy[k] > 0)
        || policy.maxRequestMs > 2147483647) throw new TypeError('Authority, authenticated host and explicit finite policy required.');
    this.#policy = Object.freeze({ ...policy }); this.#authority = authority; this.#authenticate = authenticate;
    if (existingBudget(authority) && resourceBudget === undefined) throw new TypeError('Existing project ledger integration is mandatory.');
    if (resourceBudget !== undefined) {
      this.#budget = requireBudget(resourceBudget, authority);
      const p = this.#budget.policy;
      if (policy.maxAuthentications !== p.maxAuthentications || policy.maxViewers !== p.maxViewers
          || policy.maxReads !== p.maxReads || policy.maxSubscriptions !== p.maxSubscriptions
          || policy.maxWaits !== p.maxSnapshotWaits || policy.maxRequestMs !== p.maxRequestMs)
        throw new TypeError('Snapshot policy must equal shared ledger subcaps.');
    }
    this.#identity = authority.location.project_identity; this.#binding = Object.freeze(authority.binding);
    this.#port = authority.openSnapshotObservation();
    void this.#pump();
  }
  get resources() {
    return Object.freeze({ authentications: this.#auth, reservedViewers: this.#reservedViewers,
      viewers: this.#viewers.size, reads: this.#reads, subscriptions: this.#subscriptions.size,
      waits: this.#waits, mailboxes: this.#subscriptions.size, closed: this.#closed });
  }
  #options(options = {}) {
    const start = performance.now();
    if (!options || typeof options !== 'object' || Object.keys(options).some(k => !['signal', 'timeoutMs'].includes(k))
        || (options.signal !== undefined && !(options.signal instanceof AbortSignal))) return { start, code: 'INCOMPATIBLE_SCHEMA' };
    const ms = options.timeoutMs ?? this.#policy.maxRequestMs;
    if (!Number.isSafeInteger(ms) || ms <= 0 || ms > this.#policy.maxRequestMs) return { start, code: 'INCOMPATIBLE_SCHEMA' };
    return { start, deadline: start + ms, signal: options.signal, terminal: null };
  }
  #local(control) {
    if (control.terminal) return control.terminal;
    if (this.#closed) return 'CLOSED';
    if (control.signal?.aborted) return 'CANCELLED';
    if (performance.now() >= control.deadline) return 'DEADLINE_EXCEEDED';
    return null;
  }
  #response(control, bytes, revision, rejection = null) {
    const sent = performance.now();
    return { status: 'RESPONSE', bytes, metrics: Object.freeze({ request_received: control.start, response_sent: sent,
      elapsed_ms: sent - control.start, bytes: bytes.byteLength, snapshot_revision: revision,
      rejection, queue_wait_ms: 0, external_work: false }) };
  }
  #error(code, control) {
    const revision = this.#port?.metadata().snapshot_revision ?? null;
    const bytes = Buffer.from(canonical({ schema_version: 1, kind: 'codedb_error', code,
      reason: reasons[code], project_identity: this.#identity, binding: this.#binding,
      current_snapshot_revision: revision, operation_id: null, retry_after_ms: null }));
    return this.#response(control, bytes, revision, code);
  }
  // Cancellation completes only this caller. The original authentication retains
  // its reserved slots until it really settles, even after channel.close().
  #wait(promise, control) {
    return new Promise(resolve => {
      let done = false, timer;
      const finish = value => {
        if (done) return; done = true;
        clearTimeout(timer); control.signal?.removeEventListener('abort', abort);
        this.#closers.delete(close); resolve(value);
      };
      const stop = status => { control.terminal = status; finish({ status }); };
      const abort = () => stop('CANCELLED'), close = () => stop('CLOSED');
      this.#closers.add(close); control.signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => stop('DEADLINE_EXCEEDED'), Math.max(1, control.deadline - performance.now()));
      const local = this.#local(control); if (local) stop(local);
      promise.then(finish, () => finish(this.#error('BINDING_CONFLICT', control)));
    });
  }
  async bind(request, credential, options) {
    const control = this.#options(options), local = this.#local(control);
    if (local) return { status: local };
    if (control.code) return this.#error(control.code, control);
    let captured;
    try {
      if (!exact(request, ['project_identity', 'binding'])) throw new Error();
      validateBinding(request.binding); gateIdentity(request, { project_identity: this.#identity }, this.#binding);
      captured = Object.freeze({ project_identity: request.project_identity, binding: Object.freeze({ ...request.binding }) });
    } catch (error) { return this.#error(Object.hasOwn(reasons, error.code) ? error.code : 'INCOMPATIBLE_SCHEMA', control); }
    if (this.#auth >= this.#policy.maxAuthentications || this.#viewers.size + this.#reservedViewers >= this.#policy.maxViewers)
      return this.#error('BUSY', control);
    const shared = this.#budget?.reserve({ authentications: 1, viewers: 1 });
    if (this.#budget && !shared) return this.#error('BUSY', control);
    this.#auth++; this.#reservedViewers++;
    const challenge = Object.freeze(Object.create(null));
    let settled = false, callerDone = false, released = false, transferred = false;
    const releaseReservation = () => {
      if (settled && callerDone && !released) { released = true; this.#reservedViewers--; if (!transferred) shared?.release(); }
    };
    const work = Promise.resolve().then(() => this.#authenticate({ request: captured, credential,
      project_identity: this.#identity, binding: this.#binding, challenge }))
      .then(receipt => ({ receipt }), () => ({ authError: true })).finally(() => {
        settled = true; this.#auth--; releaseReservation(); this.#releasePort();
      });
    try {
      const outcome = await this.#wait(work, control);
      if (outcome.status) return outcome;
      const stopped = this.#local(control); if (stopped) return { status: stopped };
      const { receipt } = outcome;
      if (!exact(receipt, ['project_identity', 'binding', 'request', 'challenge', 'principal'])
          || receipt.challenge !== challenge || !receipt.principal || typeof receipt.principal !== 'object'
          || Array.isArray(receipt.principal) || receipt.project_identity !== this.#identity
          || !equal(receipt.binding, this.#binding) || !equal(receipt.request, captured)) return this.#error('BINDING_CONFLICT', control);
      const meta = this.#port.metadata();
      if (meta.code && meta.code !== 'SNAPSHOT_UNAVAILABLE') return this.#error(meta.code, control);
      // Split the authenticated reservation into a viewer-only slot atomically
      // in this synchronous continuation; no independent-count fallback exists.
      shared?.release();
      const viewerSlot = this.#budget?.reserve({ viewers: 1 });
      if (this.#budget && !viewerSlot) return this.#error('BUSY', control);
      transferred = true;
      return { status: 'BOUND', viewer: this.#viewer(viewerSlot) };
    } catch { return this.#error('BINDING_CONFLICT', control); }
    finally { callerDone = true; releaseReservation(); }
  }
  #viewer(viewerSlot) {
    const state = { closed: false, subscriptions: new Set(), slot: viewerSlot }; this.#viewers.add(state);
    return Object.freeze({
      read: async options => {
        const control = this.#options(options);
        return (await this.#read(control, () => !state.closed)).response;
      },
      subscribe: () => {
        const control = this.#options();
        if (state.closed || this.#closed) return { status: 'CLOSED' };
        if (this.#subscriptions.size >= this.#policy.maxSubscriptions) return this.#error('BUSY', control);
        const slot = this.#budget?.reserve({ subscriptions: 1 });
        if (this.#budget && !slot) return this.#error('BUSY', control);
        const sub = { closed: false, seen: -1, pending: null, delivering: false, owner: state, slot };
        state.subscriptions.add(sub); this.#subscriptions.add(sub);
        return Object.freeze({ next: options => this.#next(sub, options), close: () => this.#closeSubscription(sub) });
      },
      close: () => {
        if (state.closed) return;
        state.closed = true;
        for (const sub of state.subscriptions) this.#closeSubscription(sub);
        this.#viewers.delete(state);
        state.slot?.release();
      }
    });
  }
  async #read(control, live) {
    const local = this.#local(control);
    if (local || !live()) return { response: { status: local ?? 'CLOSED' } };
    if (control.code) return { response: this.#error(control.code, control) };
    if (this.#reads >= this.#policy.maxReads) return { response: this.#error('BUSY', control) };
    const slot = this.#budget?.reserve({ reads: 1 });
    if (this.#budget && !slot) return { response: this.#error('BUSY', control) };
    this.#reads++;
    try {
      // Keep the copy slot across the local request boundary. No external work,
      // arbitrary send callback or slow queue is awaited here.
      await Promise.resolve();
      const stopped = this.#local(control);
      if (stopped || !live()) return { response: { status: stopped ?? 'CLOSED' } };
      const view = this.#port.capture(WIRE_LIMIT);
      return { version: view.version, response: view.code ? this.#error(view.code, control)
        : this.#response(control, view.bytes, view.snapshot_revision) };
    } finally { slot?.release(); this.#reads--; this.#releasePort(); }
  }
  async #next(sub, options) {
    const control = this.#options(options), local = this.#local(control);
    if (local || sub.closed) return { status: local ?? 'CLOSED' };
    if (control.code) return this.#error(control.code, control);
    if (sub.pending || sub.delivering) return this.#error('BUSY', control);
    if (sub.seen === this.#port.metadata().version) {
      if (this.#waits >= this.#policy.maxWaits) return this.#error('BUSY', control);
      const slot = this.#budget?.reserve({ snapshotWaits: 1 });
      if (this.#budget && !slot) return this.#error('BUSY', control);
      this.#waits++;
      const wake = await new Promise(resolve => {
        let timer;
        const finish = value => {
          clearTimeout(timer); control.signal?.removeEventListener('abort', abort);
          if (value === 'LATEST') sub.delivering = true;
          sub.pending = null; this.#waits--; slot?.release(); resolve(value);
        };
        const abort = () => finish('CANCELLED');
        sub.pending = finish;
        control.signal?.addEventListener('abort', abort, { once: true });
        timer = setTimeout(() => finish('DEADLINE_EXCEEDED'), Math.max(1, control.deadline - performance.now()));
      });
      if (wake !== 'LATEST') return { status: wake };
    }
    sub.delivering = true;
    try {
      const delivered = await this.#read(control, () => !sub.closed);
      if (delivered.response.status === 'RESPONSE' && delivered.response.metrics.rejection !== 'BUSY') sub.seen = delivered.version;
      return delivered.response;
    } finally { sub.delivering = false; }
  }
  #closeSubscription(sub) {
    if (sub.closed) return;
    sub.closed = true; sub.pending?.('CLOSED');
    sub.owner.subscriptions.delete(sub); this.#subscriptions.delete(sub);
    sub.slot?.release();
  }
  async #pump() {
    let version = this.#port.metadata().version;
    while (!this.#closed) {
      const latest = await this.#port.wait(version);
      if (!latest || this.#closed) return;
      version = latest.version;
      for (const sub of this.#subscriptions) if (sub.seen !== version) sub.pending?.('LATEST');
    }
  }
  #releasePort() {
    if (this.#closed && this.#auth === 0 && this.#reads === 0 && this.#port) {
      this.#port.close(); this.#port = null;
    }
  }
  close() {
    if (this.#closed) return;
    this.#closed = true;
    for (const close of this.#closers) close();
    for (const sub of this.#subscriptions) this.#closeSubscription(sub);
    for (const viewer of this.#viewers) { viewer.closed = true; viewer.slot?.release(); }
    this.#viewers.clear(); this.#releasePort();
  }
}
