import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { exact } from './codedb-session-resource-budget.mjs';
import { gateIdentity, validateDefinition, equal, reject } from './codedb-session-contract.mjs';

export const SESSION_EVENT_KEYS = Object.freeze(['kind', 'project_identity', 'binding', 'expected_commit_revision',
  'observed_at', 'lease_deadline', 'lease_observed_at', 'drain_id', 'drain_deadline', 'recovery_deadline', 'coordinator_fact_ref']);
// Transient local control contract; deliberately distinct from frozen wire files.
export function validateSessionEvent(e, location, binding) {
  if (!exact(e, SESSION_EVENT_KEYS) || !['lease', 'editor_drain', 'recover', 'finalize', 'stopped', 'failed'].includes(e.kind))
    reject('INCOMPATIBLE_SCHEMA', 'Invalid local session control event.');
  gateIdentity(e, location, binding); validateDefinition(e.expected_commit_revision, 'snapshot-wire', 'revision');
  validateDefinition(e.observed_at, 'snapshot-wire', 'time');
  if (['lease', 'recover'].includes(e.kind)) {
    if (!Number.isFinite(e.lease_deadline) || e.lease_deadline <= performance.now()) reject('BINDING_CONFLICT', 'Expired verified lease.');
    validateDefinition(e.lease_observed_at, 'snapshot-wire', 'time');
  } else if (e.lease_deadline !== null || e.lease_observed_at !== null) reject('INCOMPATIBLE_SCHEMA', 'Unexpected lease fields.');
  if (e.kind !== 'lease') {
    validateDefinition(e.drain_id, 'snapshot-wire', 'id');
    if (!Number.isFinite(e.drain_deadline) || !Number.isFinite(e.recovery_deadline) || e.recovery_deadline >= e.drain_deadline)
      reject('INCOMPATIBLE_SCHEMA', 'Original monotonic drain interval required.');
  } else if ([e.drain_id, e.drain_deadline, e.recovery_deadline].some(v => v !== null)) reject('INCOMPATIBLE_SCHEMA', 'Lease cannot carry a drain.');
  if (e.coordinator_fact_ref !== null) validateDefinition(e.coordinator_fact_ref, 'publication-state', 'fact_ref');
  if (e.kind !== 'recover' && e.coordinator_fact_ref !== null) reject('INCOMPATIBLE_SCHEMA', 'Only recovery can name current Coordinator proof.');
  return e;
}

// Does not run business work or stop processes. Its owner supplies one bounded
// stop adapter; only the authority worker publishes the resulting facts.
export class SessionLifecycle {
  #authority; #policy; #evidence; #stop; #onDrain; #unsettled;
  #state = 'Serving'; #drain = null; #timer = null; #deadlineTimer = null;
  #queue = []; #publishing = false; #stopPending = false; #failure = null;
  #quiesceWaiter = null;
  constructor({ authority, policy, evidence, stop, onDrain, unsettled }) {
    this.#authority = authority; this.#policy = policy; this.#evidence = evidence;
    this.#stop = stop; this.#onDrain = onDrain; this.#unsettled = unsettled;
  }
  get state() { return this.#state; }
  notifyWorkSettled() { const resolve = this.#quiesceWaiter; this.#quiesceWaiter = null; resolve?.(); }
  get description() { return Object.freeze({ state: this.#state, drain: this.#drain && { ...this.#drain },
    stopPending: this.#stopPending, pendingPublications: this.#queue.length + Number(this.#publishing), failure: this.#failure }); }
  async #publish(kind, lease = null, coordinator = null) {
    if (this.#queue.length >= this.#policy.maxEditorSessions + this.#policy.maxMcpSessions + 6) {
      this.#failed('CONTROL_CAPACITY'); throw new Error('Bounded lifecycle control capacity exhausted.');
    }
    return new Promise((resolve, rejectPromise) => {
      this.#queue.push({ kind, lease, coordinator, drain: this.#drain && { ...this.#drain }, resolve, reject: rejectPromise });
      void this.#flush();
    });
  }
  async #flush() {
    if (this.#publishing) return;
    this.#publishing = true;
    while (this.#queue.length) {
      const item = this.#queue.shift(), d = item.drain;
      const event = { kind: item.kind, project_identity: this.#authority.location.project_identity, binding: this.#authority.binding,
        expected_commit_revision: this.#authority.commitRevision, observed_at: new Date().toISOString(),
        lease_deadline: item.lease?.deadline ?? null, lease_observed_at: item.lease?.observed ?? null,
        drain_id: item.kind === 'lease' ? null : d.id, drain_deadline: item.kind === 'lease' ? null : d.deadline,
        recovery_deadline: item.kind === 'lease' ? null : d.recovery_deadline, coordinator_fact_ref: item.coordinator };
      const end = item.kind === 'failed' ? performance.now() + this.#policy.maxRequestMs
        : item.kind === 'recover' ? Math.min(d.recovery_deadline, item.lease.deadline)
          : d ? d.deadline : item.lease.deadline;
      try { await this.#authority.applySessionEvent(event, this.#evidence, Math.min(this.#policy.maxRequestMs, end - performance.now())); item.resolve(); }
      catch (e) { this.#failed('PUBLICATION_FAILED'); item.reject(e); }
    }
    this.#publishing = false;
  }
  async editorOnline(lease, recoverId, coordinator) {
    if (this.#state === 'Serving') {
      if (recoverId !== null) return { status: 'Rejected', reason: 'STALE_OPERATION' };
      try { await this.#publish('lease', lease); return { status: 'Completed' }; }
      catch { return { status: 'Rejected', reason: 'BACKEND_UNAVAILABLE' }; }
    }
    const d = this.#drain;
    if (this.#state !== 'EditorDrainRecoverable' || recoverId !== d.id || performance.now() >= d.recovery_deadline)
      return { status: 'Rejected', reason: 'AUTHORITY_RETIRING' };
    // Claim recovery before awaiting publication; finalization checks this state
    // again, but original deadline still bounds the transaction and all work.
    this.#state = 'Recovering';
    try {
      await this.#publish('recover', lease, coordinator);
      if (this.#state !== 'Recovering' || performance.now() >= d.recovery_deadline) {
        this.#finalize(); return { status: 'Rejected', reason: 'AUTHORITY_RETIRING' };
      }
      clearTimeout(this.#timer); clearTimeout(this.#deadlineTimer);
      this.#state = 'Serving'; this.#drain = null; return { status: 'Completed' };
    } catch { return { status: 'Rejected', reason: 'BACKEND_UNAVAILABLE' }; }
  }
  editorLost() {
    if (this.#state !== 'Serving') return;
    const now = performance.now();
    this.#drain = { id: crypto.randomBytes(16).toString('hex'), reason: 'EditorOffline',
      deadline: now + this.#policy.drainMs, recovery_deadline: now + this.#policy.recoveryWindowMs };
    this.#state = 'EditorDrainRecoverable'; this.#onDrain(this.#drain);
    void this.#publish('editor_drain').catch(() => {});
    this.#arm();
  }
  retire() {
    if (['ServiceStopped', 'Failed', 'Finalizing'].includes(this.#state)) return;
    const now = performance.now();
    if (!this.#drain) this.#drain = { id: crypto.randomBytes(16).toString('hex'), reason: 'ExplicitRetirement',
      deadline: now + this.#policy.drainMs, recovery_deadline: now + this.#policy.recoveryWindowMs };
    else this.#drain.reason = 'ExplicitRetirement';
    this.#onDrain(this.#drain); this.#finalize(); this.#arm();
  }
  #arm() {
    clearTimeout(this.#timer); clearTimeout(this.#deadlineTimer);
    const d = this.#drain;
    if (this.#state === 'EditorDrainRecoverable') this.#timer = setTimeout(() => this.#finalize(), Math.max(1, Math.ceil(d.recovery_deadline - performance.now())));
    this.#deadlineTimer = setTimeout(() => {
      if (!['ServiceStopped', 'Failed'].includes(this.#state)) {
        this.#failed('DRAIN_TIMEOUT'); void this.#publish('failed').catch(() => {});
      }
    }, Math.max(1, Math.ceil(d.deadline - performance.now())));
  }
  #finalize() {
    if (['ServiceStopped', 'Failed', 'Finalizing'].includes(this.#state)) return;
    this.#state = 'Finalizing'; clearTimeout(this.#timer);
    void this.#finish();
  }
  async #finish() {
    try { await this.#publish('finalize'); }
    catch { return; }
    if (this.#state !== 'Finalizing') return;
    const d = this.#drain, challenge = Object.freeze({}), unsettled_ids = this.#unsettled();
    this.#stopPending = true;
    try {
      const receipt = await this.#stop({ project_identity: this.#authority.location.project_identity,
        binding: this.#authority.binding, drain_id: d.id, deadline: d.deadline, challenge, unsettled_ids });
      if (this.#state !== 'Finalizing' || performance.now() >= d.deadline) return;
      if (!exact(receipt, ['project_identity', 'binding', 'drain_id', 'challenge', 'service_quiesced', 'journal_refs'])
          || receipt.project_identity !== this.#authority.location.project_identity || !equal(receipt.binding, this.#authority.binding)
          || receipt.drain_id !== d.id || receipt.challenge !== challenge || receipt.service_quiesced !== true
          || !Array.isArray(receipt.journal_refs) || receipt.journal_refs.length > this.#policy.maxRetainedOperations)
        throw new Error('Invalid local stop receipt.');
      for (const ref of receipt.journal_refs) validateDefinition(ref, 'publication-state', 'record_ref');
      while (this.#unsettled().length && this.#state === 'Finalizing' && performance.now() < d.deadline)
        await new Promise(resolve => { this.#quiesceWaiter = resolve; });
      if (this.#state !== 'Finalizing' || performance.now() >= d.deadline) return;
      await this.#publish('stopped');
      if (this.#state === 'Finalizing') { this.#state = 'ServiceStopped'; clearTimeout(this.#deadlineTimer); }
    } catch { this.#failed('STOP_UNCONFIRMED'); void this.#publish('failed').catch(() => {}); }
    finally { this.#stopPending = false; }
  }
  #failed(reason) {
    this.#state = 'Failed'; this.#failure = reason; clearTimeout(this.#timer); clearTimeout(this.#deadlineTimer);
    this.#onDrain(this.#drain ?? { deadline: performance.now(), recovery_deadline: performance.now(), reason: 'Failure' });
    this.notifyWorkSettled();
  }
}
