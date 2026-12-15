import crypto from 'node:crypto';
import { outsideExecution } from './codedb-session-execution-settlement.mjs';
import { performance } from 'node:perf_hooks';
import { exact } from './codedb-session-resource-budget.mjs';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { gateIdentity, validateBinding, validateDefinition, equal, reject, canonical, ContractError } from './codedb-session-contract.mjs';

const MAX_I64 = 9223372036854775807n, MAX_WAIT_MS = 2147483647;
const PROOF_KEYS = ['clock_contract', 'domain_id', 'frequency', 'deadline_ticks'];
const positiveDecimal = /^[1-9][0-9]{0,18}$(?![\s\S])/, domain = /^[0-9a-f]{32}$(?![\s\S])/;
export const LIFECYCLE_CLOCK_CONTRACT = 'qpc-ticks-v1';
export function lifecycleClockError(reason) {
  const code = { CLOCK_PROOF_INVALID: 'INCOMPATIBLE_SCHEMA', CLOCK_BINDING_MISMATCH: 'BINDING_CONFLICT', CLOCK_UNAVAILABLE: 'BACKEND_UNAVAILABLE' }[reason];
  if (!code) throw new TypeError('Known bounded clock reason required.');
  const error = new ContractError(code, reason); error.internal_reason = reason; return error;
}
const clockFail = reason => { throw lifecycleClockError(reason); };
export function validateDeadlineProof(proof) {
  if (!exact(proof, PROOF_KEYS) || typeof proof.clock_contract !== 'string' || typeof proof.domain_id !== 'string'
      || !domain.test(proof.domain_id) || typeof proof.frequency !== 'string' || !positiveDecimal.test(proof.frequency)
      || typeof proof.deadline_ticks !== 'string' || !positiveDecimal.test(proof.deadline_ticks)) clockFail('CLOCK_PROOF_INVALID');
  if (proof.clock_contract !== LIFECYCLE_CLOCK_CONTRACT) clockFail('CLOCK_BINDING_MISMATCH');
  if (BigInt(proof.frequency) > MAX_I64 || BigInt(proof.deadline_ticks) < 2n || BigInt(proof.deadline_ticks) > MAX_I64
      || Buffer.byteLength(canonical(proof)) > 256) clockFail('CLOCK_PROOF_INVALID');
  return proof;
}
export function sameClockBinding(a, b) {
  validateDeadlineProof(a); validateDeadlineProof(b);
  if (a.clock_contract !== b.clock_contract || a.domain_id !== b.domain_id || a.frequency !== b.frequency)
    clockFail('CLOCK_BINDING_MISMATCH');
  return true;
}
// No default reader: this capability is assembled independently in each trusted
// execution environment. Fake reads prove protocol behavior, never QPC sourcing.
export function createLifecycleClock(options) {
  if (!exact(options, ['domain_id', 'read']) || typeof options.domain_id !== 'string' || !domain.test(options.domain_id)
      || typeof options.read !== 'function') throw new TypeError('Explicit bound clock reader required.');
  const read = options.read; let previous = null, frequency = null, unavailable = false;
  const sample = () => {
    if (unavailable) clockFail('CLOCK_UNAVAILABLE');
    let value;
    try { value = read(); } catch { unavailable = true; clockFail('CLOCK_UNAVAILABLE'); }
    if (!exact(value, ['ticks', 'frequency']) || typeof value.ticks !== 'bigint' || typeof value.frequency !== 'bigint'
        || value.ticks < 0n || value.ticks > MAX_I64 || value.frequency <= 0n || value.frequency > MAX_I64
        || previous !== null && value.ticks < previous || frequency !== null && value.frequency !== frequency) {
      unavailable = true; clockFail('CLOCK_UNAVAILABLE');
    }
    previous = value.ticks; frequency = value.frequency; return value.ticks;
  };
  sample();
  const binding = Object.freeze({ clock_contract: LIFECYCLE_CLOCK_CONTRACT, domain_id: options.domain_id, frequency: frequency.toString() });
  const bound = proof => {
    validateDeadlineProof(proof);
    if (!Object.keys(binding).every(k => proof[k] === binding[k])) clockFail('CLOCK_BINDING_MISMATCH');
  };
  const make = ticks => Object.freeze({ ...binding, deadline_ticks: ticks.toString() });
  return Object.freeze({ binding,
    // Capture once at the trusted original work-admission boundary. This is a
    // raw same-domain cutoff, not a conversion from a later performance.now()
    // sample or a caller-supplied now. Replays must retain the original proof.
    deadline(requestMs) {
      if (!Number.isSafeInteger(requestMs) || requestMs <= 0 || requestMs > MAX_WAIT_MS)
        clockFail('CLOCK_PROOF_INVALID');
      const q0 = sample(), duration = BigInt(requestMs) * frequency / 1000n;
      if (duration <= 1n || q0 + duration > MAX_I64) clockFail('CLOCK_PROOF_INVALID');
      return make(q0 + duration);
    },
    pair(drainMs, recoveryMs) {
      if (![drainMs, recoveryMs].every(n => Number.isSafeInteger(n) && n > 0 && n <= MAX_WAIT_MS) || recoveryMs >= drainMs)
        clockFail('CLOCK_PROOF_INVALID');
      const q0 = sample(), drain = BigInt(drainMs) * frequency / 1000n, recovery = BigInt(recoveryMs) * frequency / 1000n;
      if (recovery <= 1n || drain <= 1n || recovery >= drain || q0 + drain > MAX_I64) clockFail('CLOCK_PROOF_INVALID');
      return Object.freeze({ drain_deadline: make(q0 + drain), recovery_deadline: make(q0 + recovery) });
    },
    check(proof) { bound(proof); return sample() < BigInt(proof.deadline_ticks) - 1n; },
    remainingMs(proof) {
      bound(proof); const ticks = BigInt(proof.deadline_ticks) - 1n - sample();
      if (ticks <= 0n) return 0;
      const milliseconds = (ticks * 1000n + frequency - 1n) / frequency;
      return Number(milliseconds > BigInt(MAX_WAIT_MS) ? BigInt(MAX_WAIT_MS) : milliseconds);
    }
  });
}

export const SESSION_EVENT_KEYS = Object.freeze(['kind', 'project_identity', 'binding', 'expected_commit_revision',
  'observed_at', 'lease_deadline', 'lease_observed_at', 'drain_id', 'drain_deadline', 'recovery_deadline', 'coordinator_fact_ref']);
export function validateSessionEvent(e, location, binding) {
  if (!exact(e, SESSION_EVENT_KEYS) || !['lease', 'editor_drain', 'recover', 'finalize', 'stopped', 'failed'].includes(e.kind))
    reject('INCOMPATIBLE_SCHEMA', 'Invalid local session control event.');
  gateIdentity(e, location, binding); validateDefinition(e.expected_commit_revision, 'snapshot-wire', 'revision');
  validateDefinition(e.observed_at, 'snapshot-wire', 'time');
  if (['lease', 'recover'].includes(e.kind)) {
    if (!Number.isFinite(e.lease_deadline) || e.lease_deadline <= performance.now()) reject('BINDING_CONFLICT', 'Expired verified lease.');
    validateDefinition(e.lease_observed_at, 'snapshot-wire', 'time');
  } else if (e.lease_deadline !== null || e.lease_observed_at !== null) reject('INCOMPATIBLE_SCHEMA', 'Unexpected lease fields.');
  const empty = [e.drain_id, e.drain_deadline, e.recovery_deadline].every(v => v === null);
  if (e.kind === 'lease' || e.kind === 'failed' && e.drain_id === null) {
    if (!empty) reject('INCOMPATIBLE_SCHEMA', 'Unexpected or incomplete drain fields.');
  } else {
    validateDefinition(e.drain_id, 'snapshot-wire', 'id');
    sameClockBinding(e.drain_deadline, e.recovery_deadline);
    if (BigInt(e.recovery_deadline.deadline_ticks) >= BigInt(e.drain_deadline.deadline_ticks)) clockFail('CLOCK_PROOF_INVALID');
  }
  if (e.coordinator_fact_ref !== null) validateDefinition(e.coordinator_fact_ref, 'publication-state', 'fact_ref');
  if (e.kind !== 'recover' && e.coordinator_fact_ref !== null) reject('INCOMPATIBLE_SCHEMA', 'Only recovery can name current Coordinator proof.');
  return e;
}

const lifecycleEvidence = new WeakMap(), lifecycleAuthorities = new WeakSet();
const evidenceCopy = value => {
  const result = structuredClone(value);
  const freeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } };
  freeze(result); return result;
};

// One original lifecycle emitter, not a general control-event issuer. A shallow
// role-issuer copy keeps the opaque member; JSON and look-alike tokens do not.
// This authenticates origin only. Authority/worker retain all transition,
// original-deadline and independent quiescence checks.
export function createLifecycleEvidenceOwner(options) {
  if (!exact(options, ['projectIdentity', 'binding'])) reject('INCOMPATIBLE_SCHEMA', 'Exact lifecycle evidence target required.');
  validateDefinition(options.projectIdentity, 'source-wire', 'wire_project_identity'); validateBinding(options.binding);
  const projectIdentity = options.projectIdentity, binding = evidenceCopy(options.binding);
  const token = Object.freeze(Object.create(null)), state = { projectIdentity, binding, authority: null, closed: false, pending: null };
  lifecycleEvidence.set(token, state);
  const controlEvidence = Object.freeze({ lifecycle: token });
  return Object.freeze({ controlEvidence,
    verifySessionEvent(input) {
      const authority = state.authority, pending = state.pending;
      if (state.closed || !authority || authority.unavailable) reject('BACKEND_UNAVAILABLE', 'Original lifecycle evidence is unavailable.');
      if (!exact(input, ['event', 'evidence', 'challenge', 'location', 'binding'])
          || input.evidence?.lifecycle !== token || input.location !== authority.location || !equal(input.binding, binding)
          || authority.location.project_identity !== projectIdentity || !pending || pending.used
          || !input.challenge || typeof input.challenge !== 'object')
        reject('BINDING_CONFLICT', 'Original pending lifecycle event required.');
      // SessionAuthority alone rebases this field after its original writer
      // settles. No lease, drain, proof, observed time or event kind is renewed.
      const expected = { ...pending.event, expected_commit_revision: authority.commitRevision };
      if (!equal(input.event, expected)) reject('BINDING_CONFLICT', 'Lifecycle event differs from its original publication.');
      validateSessionEvent(input.event, authority.location, binding);
      pending.used = true;
      return Object.freeze({ project_identity: projectIdentity, binding, event: evidenceCopy(input.event), challenge: input.challenge });
    },
    close() { state.closed = true; },
    get resources() { return Object.freeze({ bound: state.authority !== null, closed: state.closed, publicationInScope: state.pending !== null }); }
  });
}

export class SessionLifecycle {
  #authority; #policy; #evidence; #stop; #onDrain; #onUnavailable; #unsettled; #clock;
  #state = 'Serving'; #drain = null; #timer = null; #deadlineTimer = null;
  #queue = []; #publishing = false; #stopPending = false; #failure = null; #quiesceWaiter = null;
  #retirement = null; #resolveRetirement = null;
  #evidenceOwner = null;
  constructor({ authority, policy, evidence, stop, onDrain, onUnavailable = () => {}, unsettled, clock = authority?.lifecycleClock ?? null }) {
    if (clock !== null && (!clock || typeof clock.pair !== 'function' || typeof clock.check !== 'function' || typeof clock.remainingMs !== 'function'))
      throw new TypeError('Explicit trusted lifecycle clock required.');
    this.#authority = authority; this.#policy = policy; this.#evidence = evidence; this.#clock = clock;
    this.#stop = stop; this.#onDrain = onDrain; this.#onUnavailable = onUnavailable; this.#unsettled = unsettled;
    const issuer = lifecycleEvidence.get(evidence?.lifecycle);
    if (issuer) {
      if (issuer.closed || issuer.authority || !(authority instanceof SessionAuthority) || lifecycleAuthorities.has(authority)
          || authority.unavailable || authority.location.project_identity !== issuer.projectIdentity || !equal(authority.binding, issuer.binding))
        reject('BINDING_CONFLICT', 'One original authority lifecycle may claim this evidence.');
      // The selected identity/binding are checked by the verifier as well;
      // capture them here before any emitter can publish an event.
      issuer.authority = authority; lifecycleAuthorities.add(authority); this.#evidenceOwner = issuer;
    }
  }
  get state() { return this.#state; }
  notifyWorkSettled() { const resolve = this.#quiesceWaiter; this.#quiesceWaiter = null; resolve?.(); }
  get description() { return Object.freeze({ state: this.#state, drain: this.#drain && Object.freeze({ ...this.#drain }),
    stopPending: this.#stopPending, pendingPublications: this.#queue.length + Number(this.#publishing), failure: this.#failure }); }
  #completeRetirement() {
    this.#resolveRetirement?.(Object.freeze({ status: this.#state, reason: this.#failure })); this.#resolveRetirement = null;
  }
  #retirementPromise() {
    if (!this.#retirement) this.#retirement = new Promise(resolve => { this.#resolveRetirement = resolve; });
    if (['ServiceStopped', 'Failed'].includes(this.#state)) this.#completeRetirement();
    return this.#retirement;
  }
  #current(proof) {
    if (!this.#clock) clockFail('CLOCK_UNAVAILABLE');
    return this.#clock.check(proof);
  }
  #remaining(proof) {
    if (!this.#clock) clockFail('CLOCK_UNAVAILABLE');
    return this.#clock.remainingMs(proof);
  }
  #newDrain(reason) {
    if (!this.#clock) clockFail('CLOCK_UNAVAILABLE');
    const pair = this.#clock.pair(this.#policy.drainMs, this.#policy.recoveryWindowMs);
    sameClockBinding(pair.drain_deadline, pair.recovery_deadline);
    return Object.freeze({ id: crypto.randomBytes(16).toString('hex'), reason,
      deadline: pair.drain_deadline, recovery_deadline: pair.recovery_deadline });
  }
  async #publish(kind, lease = null, coordinator = null) {
    if (this.#queue.length >= this.#policy.maxEditorSessions + this.#policy.maxMcpSessions + 6) {
      this.#failed('CONTROL_CAPACITY'); throw new Error('Bounded lifecycle control capacity exhausted.');
    }
    return new Promise((resolve, rejectPromise) => {
      this.#queue.push({ kind, lease, coordinator, drain: this.#drain, resolve, reject: rejectPromise }); void this.#flush();
    });
  }
  async #flush() {
    if (this.#publishing) return;
    this.#publishing = true;
    try {
      while (this.#queue.length) {
        const item = this.#queue.shift(), d = item.drain;
        const event = { kind: item.kind, project_identity: this.#authority.location.project_identity, binding: this.#authority.binding,
          expected_commit_revision: this.#authority.commitRevision, observed_at: new Date().toISOString(),
          lease_deadline: item.lease?.deadline ?? null, lease_observed_at: item.lease?.observed ?? null,
          drain_id: item.kind === 'lease' ? null : d?.id ?? null, drain_deadline: item.kind === 'lease' ? null : d?.deadline ?? null,
          recovery_deadline: item.kind === 'lease' ? null : d?.recovery_deadline ?? null, coordinator_fact_ref: item.coordinator };
        let publication = null;
        try {
          if (item.kind !== 'failed' && ['ServiceStopped', 'Failed'].includes(this.#state)) throw new Error('Lifecycle is terminal.');
          if (item.kind !== 'failed' && d && !this.#current(item.kind === 'recover' ? d.recovery_deadline : d.deadline)) {
            this.#failed('DRAIN_TIMEOUT'); throw new Error('Original lifecycle cutoff expired.');
          }
          const leaseBudget = item.lease ? item.lease.deadline - performance.now() : this.#policy.maxRequestMs;
          if (this.#evidenceOwner) {
            if (this.#evidenceOwner.closed) reject('BACKEND_UNAVAILABLE', 'Lifecycle evidence was revoked.');
            publication = { event: evidenceCopy(event), used: false };
            this.#evidenceOwner.pending = publication;
          }
          // Lifecycle publication is independent of the business callback that
          // caused drain/settlement. Its later stopped/failed writes must not
          // inherit that already-finished execution's accounting scope.
          await outsideExecution(() => this.#authority.applySessionEvent(event, this.#evidence,
            Math.min(this.#policy.maxRequestMs, leaseBudget))); item.resolve();
        } catch (e) { this.#failed(e.internal_reason ?? 'PUBLICATION_FAILED', item.kind !== 'failed'); item.reject(e); }
        finally {
          if (publication && this.#evidenceOwner.pending === publication) this.#evidenceOwner.pending = null;
        }
      }
    } finally { this.#publishing = false; }
  }
  async editorOnline(lease, recoverId, coordinator) {
    if (this.#state === 'Serving') {
      if (recoverId !== null) return { status: 'Rejected', reason: 'STALE_OPERATION' };
      try { await this.#publish('lease', lease); return this.#state === 'Serving' ? { status: 'Completed' } : { status: 'Rejected', reason: 'BACKEND_UNAVAILABLE' }; }
      catch { return { status: 'Rejected', reason: 'BACKEND_UNAVAILABLE' }; }
    }
    const d = this.#drain;
    if (this.#state !== 'EditorDrainRecoverable' || recoverId !== d.id) return { status: 'Rejected', reason: 'AUTHORITY_RETIRING' };
    try {
      if (!this.#current(d.recovery_deadline)) { this.#finalize(); return { status: 'Rejected', reason: 'AUTHORITY_RETIRING' }; }
      this.#state = 'Recovering'; await this.#publish('recover', lease, coordinator);
      if (this.#state !== 'Recovering') return { status: 'Rejected', reason: 'AUTHORITY_RETIRING' };
      if (!this.#current(d.recovery_deadline)) { this.#finalize(); return { status: 'Rejected', reason: 'AUTHORITY_RETIRING' }; }
      clearTimeout(this.#timer); clearTimeout(this.#deadlineTimer); this.#state = 'Serving'; this.#drain = null;
      return { status: 'Completed' };
    } catch (e) { this.#failed(e.internal_reason ?? 'PUBLICATION_FAILED'); return { status: 'Rejected', reason: 'BACKEND_UNAVAILABLE' }; }
  }
  editorLost() {
    if (this.#state !== 'Serving') return;
    try {
      this.#drain = this.#newDrain('EditorOffline'); this.#state = 'EditorDrainRecoverable'; this.#onDrain(this.#drain);
      void this.#publish('editor_drain').catch(() => {}); this.#arm();
    } catch (e) { this.#failed(e.internal_reason ?? 'CLOCK_UNAVAILABLE'); }
  }
  retire(...args) {
    if (args.length) reject('INCOMPATIBLE_SCHEMA', 'Retirement takes no caller fields.');
    const completion = this.#retirementPromise();
    if (['ServiceStopped', 'Failed', 'Finalizing'].includes(this.#state)) return completion;
    try {
      this.#drain ??= this.#newDrain('ExplicitRetirement'); this.#onDrain(this.#drain); this.#finalize(); this.#arm();
    } catch (e) { this.#failed(e.internal_reason ?? 'CLOCK_UNAVAILABLE'); }
    return completion;
  }
  #arm() {
    clearTimeout(this.#timer); clearTimeout(this.#deadlineTimer);
    if (['ServiceStopped', 'Failed'].includes(this.#state) || !this.#drain) return;
    const d = this.#drain;
    try {
      if (!this.#current(d.deadline)) { this.#failed('DRAIN_TIMEOUT'); return; }
      if (['EditorDrainRecoverable', 'Recovering'].includes(this.#state)) {
        this.#timer = setTimeout(() => {
          try { if (this.#current(d.recovery_deadline)) this.#arm(); else { this.#finalize(); this.#arm(); } }
          catch (e) { this.#failed(e.internal_reason ?? 'CLOCK_UNAVAILABLE'); }
        }, Math.max(1, this.#remaining(d.recovery_deadline)));
      }
      this.#deadlineTimer = setTimeout(() => {
        try { if (this.#current(d.deadline)) this.#arm(); else this.#failed('DRAIN_TIMEOUT'); }
        catch (e) { this.#failed(e.internal_reason ?? 'CLOCK_UNAVAILABLE'); }
      }, Math.max(1, this.#remaining(d.deadline)));
    } catch (e) { this.#failed(e.internal_reason ?? 'CLOCK_UNAVAILABLE'); }
  }
  #finalize() {
    if (['ServiceStopped', 'Failed', 'Finalizing'].includes(this.#state)) return;
    this.#retirementPromise(); this.#state = 'Finalizing'; clearTimeout(this.#timer); void this.#finish();
  }
  async #finish() {
    try {
      await this.#publish('finalize'); if (this.#state !== 'Finalizing') return;
      const d = this.#drain;
      if (!this.#current(d.deadline)) { this.#failed('DRAIN_TIMEOUT'); return; }
      const challenge = Object.freeze({}), unsettled_ids = this.#unsettled(); this.#stopPending = true;
      const receipt = await this.#stop({ project_identity: this.#authority.location.project_identity,
        binding: this.#authority.binding, drain_id: d.id, deadline: d.deadline, challenge, unsettled_ids });
      if (this.#state !== 'Finalizing') return;
      if (!this.#current(d.deadline)) { this.#failed('DRAIN_TIMEOUT'); return; }
      if (!exact(receipt, ['project_identity', 'binding', 'drain_id', 'challenge', 'service_quiesced', 'journal_refs'])
          || receipt.project_identity !== this.#authority.location.project_identity || !equal(receipt.binding, this.#authority.binding)
          || receipt.drain_id !== d.id || receipt.challenge !== challenge || receipt.service_quiesced !== true
          || !Array.isArray(receipt.journal_refs) || receipt.journal_refs.length > this.#policy.maxRetainedOperations)
        throw new Error('Invalid local stop receipt.');
      for (const ref of receipt.journal_refs) validateDefinition(ref, 'publication-state', 'record_ref');
      while (this.#unsettled().length && this.#state === 'Finalizing') {
        if (!this.#current(d.deadline)) { this.#failed('DRAIN_TIMEOUT'); return; }
        await new Promise(resolve => { this.#quiesceWaiter = resolve; });
      }
      if (this.#state !== 'Finalizing') return;
      if (!this.#current(d.deadline)) { this.#failed('DRAIN_TIMEOUT'); return; }
      await this.#publish('stopped');
      if (this.#state === 'Finalizing') {
        if (!this.#current(d.deadline)) { this.#failed('DRAIN_TIMEOUT'); return; }
        this.#state = 'ServiceStopped'; clearTimeout(this.#deadlineTimer); this.#completeRetirement();
      }
    } catch (e) { this.#failed(e.internal_reason ?? 'STOP_UNCONFIRMED'); }
    finally { this.#stopPending = false; }
  }
  #failed(reason, publish = true) {
    if (['ServiceStopped', 'Failed'].includes(this.#state)) return;
    this.#state = 'Failed'; this.#failure = reason; clearTimeout(this.#timer); clearTimeout(this.#deadlineTimer);
    this.#onUnavailable(reason); this.notifyWorkSettled(); this.#completeRetirement();
    if (publish) void this.#publish('failed').catch(() => {});
  }
}
