import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import { parseDocument, validateDocument, validateDefinition, gateIdentity, canonical, equal, hashBytes,
  assertNoReparse, reject, PUBLICATION_LIMIT } from './codedb-session-contract.mjs';
import { projectSnapshot, coordinatorBackend, factKey } from './codedb-session-projection.mjs';
import { validateSessionEvent, validateDeadlineProof } from './codedb-session-lifecycle.mjs';

const { location, binding, lockIdentity } = workerData;
const active = new Int32Array(workerData.active);
const root = location.authority_root, staging = path.join(root, 'publication-staging');
const finalPath = path.join(root, 'publication-state.json');
const ownerBytes = Buffer.from(workerData.ownerBytes);
// Reviewed in-process dependency injection only. No wire request can select IO.
const io = workerData.ioModule ? (await import(workerData.ioModule)).createIO(fs) : fs;
// Supplied only by the trusted worker composition, never by a session event.
// A cloned binding is metadata; it cannot manufacture a clock read capability.
const lifecycleClock = workerData.lifecycleClockModule
  ? (await import(workerData.lifecycleClockModule)).createClock(workerData.lifecycleClockBinding) : null;
if (lifecycleClock && !equal(lifecycleClock.binding, workerData.lifecycleClockBinding))
  throw new Error('Worker lifecycle clock binding differs.');
const bytes = v => Buffer.from(canonical(v));
const size = v => bytes(v).length;
const uuid = () => crypto.randomBytes(16).toString('hex');
const slot = v => `${v.source_kind}:${v.operation_id ?? ''}`;
const rank = v => ['coordinator', 'observation', 'operation'].indexOf(v.source_kind);
const ref = v => Object.fromEntries(['source_kind', 'operation_id', 'producer_epoch', 'source_revision', 'fact_sha256'].map(k => [k, v[k]]));
let state = null, committedBytes = null, poisoned = false, inFlight = false;
// One attempt, independently derived from the worker's accepted context. These
// proofs survive mutation (notably recover clearing nextContext.daily.drain).
let attemptProofs = null;
let previousUtc = -Infinity;
// Current-owner, bounded applicability state. Never recovered into another owner.
// It adds no wire fields or second persistent success credential.
let context = { startup: true, lifecycle: null, leaseDeadline: null, refreshDeadline: null,
  evidence: null, preflights: [], operations: [], events: [], daily: null, retirementReason: null };

function live(deadline) {
  if (Atomics.load(active, 0) !== 1) reject('OWNER_EPOCH_INVALIDATED', 'Owner fence is closed.');
  if (performance.now() >= deadline) reject('BACKEND_UNAVAILABLE', 'Publication deadline expired.');
  for (const proof of attemptProofs ?? []) lifecycleLive(proof);
}
async function ownership(deadline) {
  try {
  live(deadline); assertNoReparse(location.project_root, root);
  for (const name of ['supervisor.lock', 'owner-record.json']) {
    const p = path.join(root, name); assertNoReparse(root, p);
    const st = await io.lstat(p); live(deadline);
    if (!st.isFile() || name === 'supervisor.lock' && (st.dev !== lockIdentity.dev || st.ino !== lockIdentity.ino) || st.size !== ownerBytes.length)
      reject('OWNER_EPOCH_INVALIDATED', 'Ownership file identity differs.');
    const b = await boundedRead(p, 65536, deadline); live(deadline);
    if (!b.equals(ownerBytes)) reject('OWNER_EPOCH_INVALIDATED', 'Verified owner record differs.');
  }
  live(deadline);
  } catch (error) { error.authorityInvalid = true; throw error; }
}
async function boundedRead(p, maximum, deadline) {
  live(deadline);
  const handle = await io.open(p, 'r');
  try {
    live(deadline);
    const b = Buffer.alloc(maximum + 1); let n = 0;
    while (n < b.length) {
      live(deadline); const r = await handle.read(b, n, b.length - n, null); live(deadline);
      if (!r.bytesRead) break; n += r.bytesRead;
    }
    if (n > maximum) reject('RESPONSE_TOO_LARGE', 'Bounded read exceeded limit.');
    return b.subarray(0, n);
  } finally { await handle.close(); live(deadline); }
}
function now() {
  const clock = Date.now();
  if (clock < previousUtc) reject('BACKEND_UNAVAILABLE', 'UTC clock regressed; does not extend any deadline.');
  previousUtc = clock; return new Date(clock).toISOString();
}
function seed() {
  const observed = now();
  return { schema_version: 1, kind: 'codedb_publication_state', project_identity: location.project_identity, binding,
    commit_revision: 1, committed_at: observed, admissions: [], registrations: [], accepted_sources: [], accepted_observation: null,
    internal_facts: {
      backend: { revision: 1, observed_at: observed, state: 'Starting', reason_code: 'START_ADMITTED', coordinator_fact_ref: null },
      editor: { revision: 1, observed_at: observed, service_eligibility: 'Unknown', last_lease_observed_at: null, reason_code: 'LEASE_UNVERIFIED' },
      refresh: { revision: 1, observed_at: observed, state: 'Idle', operation_id: null, started_at: null, deadline_at: null, completed_at: null, failure_code: null }
    }, operation_observations: [], published_snapshot: null };
}

function stamp() { const time = now(); return { time, utc: Date.parse(time), mono: performance.now() }; }
function clockFailure(reason, code) {
  const error = new Error(reason); error.code = code; error.internal_reason = reason; throw error;
}
function boundProof(proof) {
  validateDeadlineProof(proof);
  const expected = workerData.lifecycleClockBinding;
  if (!expected) clockFailure('CLOCK_UNAVAILABLE', 'BACKEND_UNAVAILABLE');
  if (!['clock_contract', 'domain_id', 'frequency'].every(k => proof[k] === expected[k]))
    clockFailure('CLOCK_BINDING_MISMATCH', 'BINDING_CONFLICT');
}
function lifecycleLive(proof) {
  boundProof(proof);
  if (!lifecycleClock) clockFailure('CLOCK_UNAVAILABLE', 'BACKEND_UNAVAILABLE');
  if (!lifecycleClock.check(proof)) clockFailure('DRAIN_TIMEOUT', 'AUTHORITY_RETIRING');
}
function publicationProofsFor(action, input) {
  if (state && ['Stopped', 'Faulted'].includes(state.internal_facts.backend.state)) return [];
  // Only an already validated failure event is exempt, never an arbitrary
  // candidate that happens to contain a terminal state.
  if (action === 'session-control' && input.kind === 'failed'
      || action === 'internal' && input.kind === 'lifecycle' && input.state === 'Faulted') return [];
  if (action === 'session-control') {
    if (input.kind === 'recover') return [input.recovery_deadline, input.drain_deadline];
    if (['editor_drain', 'finalize', 'stopped'].includes(input.kind)) return [input.drain_deadline];
  }
  return context.daily?.drain ? [context.daily.drain.deadline] : [];
}
function at(value) { validateDefinition(value, 'snapshot-wire', 'time'); return Date.parse(value); }
function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !equal(Object.keys(value).sort(), keys.sort()))
    reject('INCOMPATIBLE_SCHEMA', 'Internal event field set differs.');
}
function updateInternal(c, block, value) {
  const previous = c.internal_facts[block], { revision, observed_at, ...old } = previous;
  const { observed_at: observed, revision: ignored, ...next } = value;
  // Original observation time is meaningful for new source refs / lease evidence,
  // but a repeated lifecycle or unchanged summary is not a new internal fact.
  if (equal(old, next)) return false;
  c.internal_facts[block] = { ...value, revision: revision + 1 }; return true;
}
function internalEvent(event, c, ctx, clock) {
  const common = ['kind', 'expected_commit_revision', 'observed_at', 'record_ref'];
  const extra = { lifecycle: ['state'], editor: ['service_eligibility', 'last_lease_observed_at', 'valid_until'],
    refresh: ['state', 'operation_id', 'deadline_at', 'failure_code'],
    operation: ['action', 'operation_id', 'deadline_at'], evidence_invalidated: ['fact_ref'] };
  if (!extra[event?.kind]) reject('INCOMPATIBLE_SCHEMA', 'Unknown internal event.');
  exact(event, [...common, ...extra[event.kind]]);
  validateDefinition(event.record_ref, 'publication-state', 'record_ref');
  validateDefinition(event.expected_commit_revision, 'snapshot-wire', 'revision');
  const observed = at(event.observed_at);
  if (observed > clock.utc) reject('BINDING_CONFLICT', 'Internal event is from the future.');
  const slot = event.kind === 'operation' ? `operation:${event.action}` : event.kind;
  const prior = ctx.events.find(e => e.slot === slot);
  if (prior && equal(prior.event, event)) return { unchanged: true, result: null };
  if (event.expected_commit_revision !== c.commit_revision) reject('BINDING_CONFLICT', 'Internal event captured another commit.');
  if (event.kind === 'lifecycle') {
    if (!['Starting', 'Draining', 'Stopped', 'Faulted'].includes(event.state)) reject('INCOMPATIBLE_SCHEMA', 'Invalid lifecycle event.');
    if (['Stopped', 'Faulted'].includes(ctx.lifecycle) && event.state !== ctx.lifecycle
        || ctx.lifecycle === 'Draining' && event.state === 'Starting')
      reject('AUTHORITY_RETIRING', 'Retiring owner cannot start again.');
    ctx.lifecycle = event.state === 'Starting' ? null : event.state;
    ctx.retirementReason = event.state === 'Starting' ? null : 'ExplicitRetirement';
    ctx.startup = event.state === 'Starting';
    updateInternal(c, 'backend', { state: event.state, observed_at: event.observed_at,
      reason_code: event.state === 'Starting' ? 'START_ADMITTED' : `AUTHORITY_${event.state.toUpperCase()}`, coordinator_fact_ref: null });
  } else if (event.kind === 'editor') {
    if (!['Online', 'Offline', 'Unknown'].includes(event.service_eligibility)) reject('INCOMPATIBLE_SCHEMA', 'Invalid Editor eligibility.');
    if (event.last_lease_observed_at !== null && at(event.last_lease_observed_at) > observed) reject('BINDING_CONFLICT', 'Lease time exceeds summary time.');
    const oldEditor = c.internal_facts.editor;
    if (observed < at(oldEditor.observed_at) || event.last_lease_observed_at !== null && oldEditor.last_lease_observed_at !== null && at(event.last_lease_observed_at) < at(oldEditor.last_lease_observed_at))
      reject('BINDING_CONFLICT', 'Lease summary cannot regress accepted observation times.');
    if (event.service_eligibility === 'Online') {
      if (event.last_lease_observed_at === null || at(event.valid_until) <= clock.utc) reject('BINDING_CONFLICT', 'Online requires a currently valid verified lease.');
      // Replayed identical lease evidence cannot extend the monotonic deadline.
      const same = c.internal_facts.editor.last_lease_observed_at === event.last_lease_observed_at;
      const deadline = clock.mono + at(event.valid_until) - clock.utc;
      ctx.leaseDeadline = same && ctx.leaseDeadline !== null ? Math.min(ctx.leaseDeadline, deadline) : deadline;
    } else {
      if (event.valid_until !== null) reject('INCOMPATIBLE_SCHEMA', 'Non-Online summary has no active deadline.');
      ctx.leaseDeadline = null;
    }
    updateInternal(c, 'editor', { service_eligibility: event.service_eligibility,
      last_lease_observed_at: event.last_lease_observed_at ?? oldEditor.last_lease_observed_at, observed_at: event.observed_at,
      reason_code: { Online: 'EDITOR_ONLINE', Offline: 'EDITOR_OFFLINE', Unknown: 'LEASE_UNVERIFIED' }[event.service_eligibility] });
    if (event.service_eligibility === 'Offline' && !['Stopped', 'Faulted'].includes(ctx.lifecycle)) {
      ctx.retirementReason = 'LegacyEditorOffline';
      ctx.lifecycle = 'Draining'; ctx.startup = false;
      updateInternal(c, 'backend', { state: 'Draining', observed_at: event.observed_at, reason_code: 'AUTHORITY_DRAINING', coordinator_fact_ref: null });
    }
  } else if (event.kind === 'refresh') {
    validateDefinition(event.operation_id, 'snapshot-wire', 'id');
    const deadline = at(event.deadline_at), old = c.internal_facts.refresh;
    if (!['Queued', 'Running', 'Idle', 'Failed'].includes(event.state)) reject('INCOMPATIBLE_SCHEMA', 'Invalid refresh event.');
    if (event.state === 'Idle') {
      const fact = c.accepted_sources.find(f => f.source_kind === 'observation');
      const result = fact && JSON.parse(fact.fact_json);
      if (old.state === 'Idle' && old.operation_id === event.operation_id && old.deadline_at === event.deadline_at &&
          event.failure_code === null && result?.phase === 'Completed' && result.check_operation_id === event.operation_id)
        return { unchanged: true, result: null };
      reject('BINDING_CONFLICT', 'Refresh success is committed together with its accepted Completed fact.');
    }
    if (event.state === 'Queued') {
      if (['Queued', 'Running'].includes(old.state)) {
        if (old.operation_id === event.operation_id && old.deadline_at === event.deadline_at) return { unchanged: true, result: null };
        reject('BUSY', 'Shared refresh already admitted.');
      }
      if (old.operation_id === event.operation_id) reject('BINDING_CONFLICT', 'Terminal refresh cannot be re-admitted.');
      if (c.internal_facts.editor.service_eligibility !== 'Online' || ctx.lifecycle || !['Running', 'Degraded'].includes(c.internal_facts.backend.state))
        reject('BINDING_CONFLICT', 'Refresh service is ineligible.');
      if (deadline <= clock.utc || event.failure_code !== null) reject('BINDING_CONFLICT', 'Queued refresh needs remaining original budget.');
      ctx.refreshDeadline = clock.mono + deadline - clock.utc;
      updateInternal(c, 'refresh', { state: 'Queued', operation_id: event.operation_id, started_at: null,
        deadline_at: event.deadline_at, completed_at: null, failure_code: null, observed_at: event.observed_at });
    } else {
      if (!['Queued', 'Running'].includes(old.state) || old.operation_id !== event.operation_id || old.deadline_at !== event.deadline_at || observed < at(old.observed_at))
        reject('BINDING_CONFLICT', 'Refresh event does not match its admitted attempt.');
      if (event.state === 'Running' && (event.failure_code !== null || clock.mono >= ctx.refreshDeadline)) reject('BINDING_CONFLICT', 'Refresh start is late or invalid.');
      if (event.state === 'Idle' && (old.state !== 'Running' || event.failure_code !== null || clock.mono >= ctx.refreshDeadline)) reject('BINDING_CONFLICT', 'Successful refresh needs an on-time running attempt.');
      if (event.state === 'Failed' && !['CHECK_FAILED', 'RUNTIME_UNCONFIRMED', 'DEADLINE_EXCEEDED', 'CANCELLED'].includes(event.failure_code))
        reject('INCOMPATIBLE_SCHEMA', 'Invalid refresh failure code.');
      updateInternal(c, 'refresh', { ...old, state: event.state, observed_at: event.observed_at,
        started_at: old.started_at ?? (event.state === 'Running' ? event.observed_at : null),
        completed_at: ['Idle', 'Failed'].includes(event.state) ? event.observed_at : null, failure_code: event.failure_code });
      if (['Idle', 'Failed'].includes(event.state)) ctx.refreshDeadline = null;
    }
  } else if (event.kind === 'operation') {
    if (!['install', 'repair', 'upgrade', 'uninstall'].includes(event.action)) reject('INCOMPATIBLE_SCHEMA', 'Unknown action scope.');
    validateDefinition(event.operation_id, 'snapshot-wire', 'id');
    const admission = c.admissions.find(a => a.source_kind === 'operation' && a.operation_id === event.operation_id && a.state === 'Consumed');
    if (!admission || at(event.deadline_at) <= clock.utc) reject('BINDING_CONFLICT', 'Operation scope is not currently admitted.');
    const old = ctx.operations.find(o => o.action === event.action);
    if (ctx.operations.some(o => o.operation_id === event.operation_id && o.action !== event.action)) reject('BINDING_CONFLICT', 'Operation is already bound to another action.');
    if (old && old.operation_id !== event.operation_id) {
      const f = c.accepted_sources.find(f => f.operation_id === old.operation_id);
      const active = c.registrations.some(r => r.registration_request.operation_id === old.operation_id && r.state === 'Active');
      if (active && (!f || !['Completed', 'Failed'].includes(JSON.parse(f.fact_json).phase))) reject('BUSY', 'Action already has a current operation.');
    }
    const value = { action: event.action, operation_id: event.operation_id, deadline_at: event.deadline_at,
      deadline: clock.mono + at(event.deadline_at) - clock.utc };
    if (old?.operation_id === value.operation_id) {
      if (old.deadline_at !== value.deadline_at) reject('BINDING_CONFLICT', 'Operation original deadline cannot change.');
      value.deadline = Math.min(old.deadline, value.deadline);
    }
    ctx.operations = ctx.operations.filter(o => o.action !== event.action); ctx.operations.push(value);
  } else {
    validateDefinition(event.fact_ref, 'publication-state', 'fact_ref');
    if (!c.accepted_observation || !equal(ref(c.accepted_observation), event.fact_ref)) reject('BINDING_CONFLICT', 'Invalidation targets another result.');
    if (ctx.evidence) ctx.evidence.invalid = 'EVIDENCE_INPUT_CHANGED';
  }
  ctx.events = ctx.events.filter(e => e.slot !== slot); ctx.events.push({ slot, event: structuredClone(event) });
  return { result: null };
}

function applicability(c, ctx, clock) {
  const editor = c.internal_facts.editor;
  if (editor.service_eligibility === 'Online' && ctx.leaseDeadline !== null && clock.mono >= ctx.leaseDeadline) {
    ctx.leaseDeadline = null; ctx.startup = false;
    updateInternal(c, 'editor', { ...editor, service_eligibility: 'Offline', reason_code: 'EDITOR_OFFLINE', observed_at: clock.time });
    if (!['Stopped', 'Faulted', 'Draining'].includes(c.internal_facts.backend.state)) {
      ctx.retirementReason ??= ctx.daily?.mode ? 'EditorOffline' : 'LegacyEditorOffline';
      ctx.lifecycle = 'Draining';
      updateInternal(c, 'backend', { state: 'Draining', observed_at: clock.time, reason_code: 'AUTHORITY_DRAINING', coordinator_fact_ref: null });
    }
  }
  if (ctx.refreshDeadline !== null && clock.mono >= ctx.refreshDeadline) {
    ctx.refreshDeadline = null;
    updateInternal(c, 'refresh', { ...c.internal_facts.refresh, state: 'Failed', completed_at: clock.time,
      observed_at: clock.time, failure_code: 'DEADLINE_EXCEEDED' });
  }
  const accepted = c.accepted_observation;
  if (accepted && ctx.evidence?.key === factKey(accepted)) {
    const v = ctx.evidence, inner = JSON.parse(accepted.fact_json);
    const coordinator = c.accepted_sources.find(f => f.source_kind === 'coordinator');
    const registered = c.registrations.some(r => r.producer_epoch === accepted.producer_epoch && r.state === 'Active');
    if (clock.mono >= v.deadline) v.invalid = 'EVIDENCE_EXPIRED';
    if (!v.invalid && (!registered || !coordinator || coordinator.producer_epoch !== inner.evidence.coordinator_fact_ref.producer_epoch)) v.invalid = 'SOURCE_UNCONFIRMED';
    if (!v.invalid && (c.internal_facts.backend.state !== 'Running' || c.internal_facts.editor.service_eligibility !== 'Online')) v.invalid = 'CURRENT_SERVICE_INELIGIBLE';
  }
  for (const f of c.accepted_sources.filter(f => f.source_kind === 'operation')) {
    const inner = JSON.parse(f.fact_json), p = inner.preflight;
    if (!p) continue;
    const k = `${f.producer_epoch}:${canonical(p)}`;
    let validity = ctx.preflights.find(v => v.operation_id === f.operation_id);
    if (!validity || validity.key !== k) {
      const scope = ctx.operations.find(o => o.action === inner.action && o.operation_id === f.operation_id);
      validity = { operation_id: f.operation_id, key: k, deadline: Math.min(scope?.deadline ?? -Infinity,
        clock.mono + at(p.valid_until) - clock.utc), expired: false, invalid: scope ? null : 'NO_CURRENT_OPERATION_SCOPE' };
      if (scope && at(p.valid_until) > at(scope.deadline_at)) reject('BINDING_CONFLICT', 'Preflight exceeds its original operation deadline.');
      ctx.preflights = ctx.preflights.filter(v => v.operation_id !== f.operation_id); ctx.preflights.push(validity);
    }
    if (clock.mono >= validity.deadline) validity.expired = true;
    if (c.internal_facts.editor.service_eligibility !== 'Online' || ctx.lifecycle) validity.invalid ??= 'CURRENT_SERVICE_INELIGIBLE';
  }
}
function sessionControl(event, c, ctx, clock) {
  validateSessionEvent(event, location, binding);
  if (event.expected_commit_revision !== c.commit_revision || at(event.observed_at) > clock.utc)
    reject('BINDING_CONFLICT', 'Session control has stale commit or future time.');
  const terminal = ['Stopped', 'Faulted'].includes(c.internal_facts.backend.state);
  if (event.drain_id !== null) { boundProof(event.drain_deadline); boundProof(event.recovery_deadline); }
  if (event.kind === 'failed' && event.drain_id === null && ctx.daily?.drain)
    reject('BINDING_CONFLICT', 'Null failure cannot replace an active drain.');
  // A later failure or stop cannot rewrite either established terminal. Still
  // reject a conflicting drain rather than treating it as a valid duplicate.
  if (terminal) {
    if (event.drain_id !== null && (!ctx.daily?.drain || ctx.daily.drain.id !== event.drain_id
        || !equal(ctx.daily.drain.deadline, event.drain_deadline) || !equal(ctx.daily.drain.recovery, event.recovery_deadline)))
      reject('BINDING_CONFLICT', 'Terminal drain differs.');
    if (['failed', 'stopped', 'finalize'].includes(event.kind)) return { result: null };
    reject('AUTHORITY_RETIRING', 'Terminal authority cannot recover.');
  }
  const invalidate = () => {
    if (ctx.evidence) ctx.evidence.invalid ??= 'CURRENT_SERVICE_INELIGIBLE';
    for (const p of ctx.preflights) p.invalid ??= 'CURRENT_SERVICE_INELIGIBLE';
    if (['Queued', 'Running'].includes(c.internal_facts.refresh.state)) {
      ctx.refreshDeadline = null;
      updateInternal(c, 'refresh', { ...c.internal_facts.refresh, state: 'Failed', failure_code: 'RUNTIME_UNCONFIRMED',
        observed_at: event.observed_at, completed_at: event.observed_at });
    }
  };
  const lease = () => {
    if (at(event.lease_observed_at) > clock.utc) reject('BINDING_CONFLICT', 'Future lease observation.');
    const old = c.internal_facts.editor;
    if (old.last_lease_observed_at && at(event.lease_observed_at) < at(old.last_lease_observed_at))
      reject('BINDING_CONFLICT', 'Lease evidence regressed.');
    const same = old.last_lease_observed_at === event.lease_observed_at;
    if (ctx.lastVerifiedLease && at(event.lease_observed_at) < at(ctx.lastVerifiedLease.observed)) reject('BINDING_CONFLICT', 'Original lease evidence regressed.');
    const deadline = ctx.lastVerifiedLease?.observed === event.lease_observed_at ? Math.min(ctx.lastVerifiedLease.deadline, event.lease_deadline) : event.lease_deadline;
    if (deadline <= clock.mono) reject('BINDING_CONFLICT', 'Original lease evidence expired.');
    ctx.lastVerifiedLease = { observed: event.lease_observed_at, deadline };
    ctx.leaseDeadline = same && ctx.leaseDeadline !== null ? Math.min(ctx.leaseDeadline, deadline) : deadline;
    updateInternal(c, 'editor', { ...old, observed_at: event.observed_at, service_eligibility: 'Online',
      last_lease_observed_at: event.lease_observed_at, reason_code: 'EDITOR_ONLINE' });
  };
  if (event.kind === 'lease') {
    if (ctx.lifecycle || terminal) reject('AUTHORITY_RETIRING', 'Lease is not recovery authorization.');
    ctx.daily ??= { mode: true, drain: null }; lease(); return { result: null };
  }
  const sameDrain = () => ctx.daily?.drain && ctx.daily.drain.id === event.drain_id
    && equal(ctx.daily.drain.deadline, event.drain_deadline) && equal(ctx.daily.drain.recovery, event.recovery_deadline);
  if (event.kind === 'editor_drain') {
    lifecycleLive(event.drain_deadline);
    if (terminal || ctx.retirementReason && ctx.retirementReason !== 'EditorOffline')
      reject('AUTHORITY_RETIRING', 'Terminal or explicit retirement cannot become recoverable.');
    if (ctx.daily?.drain) {
      if (!sameDrain()) reject('BINDING_CONFLICT', 'Drain cannot replace original deadlines.');
      return { result: null };
    }
    ctx.daily = { mode: true, drain: { id: event.drain_id, deadline: event.drain_deadline,
      recovery: event.recovery_deadline, cutoff: c.accepted_sources.find(f => f.source_kind === 'coordinator')
        ? ref(c.accepted_sources.find(f => f.source_kind === 'coordinator')) : null,
      lease_observed: ctx.lastVerifiedLease?.observed ?? null, finalizing: false } };
    ctx.retirementReason = 'EditorOffline'; ctx.lifecycle = 'Draining'; ctx.startup = false; ctx.leaseDeadline = null;
    updateInternal(c, 'editor', { ...c.internal_facts.editor, observed_at: event.observed_at, service_eligibility: 'Offline', reason_code: 'EDITOR_OFFLINE' });
    updateInternal(c, 'backend', { state: 'Draining', observed_at: event.observed_at, reason_code: 'AUTHORITY_DRAINING', coordinator_fact_ref: null });
    invalidate(); return { result: null };
  }
  if (event.kind === 'recover') {
    lifecycleLive(event.recovery_deadline); lifecycleLive(event.drain_deadline);
    if (!sameDrain() || ctx.retirementReason !== 'EditorOffline' || ctx.daily.drain.finalizing || terminal
        || c.accepted_sources.some(f => f.source_kind === 'coordinator' && ['failed', 'exited'].includes(JSON.parse(f.fact_json).provider_state)))
      reject('AUTHORITY_RETIRING', 'Original drain no longer recoverable.');
    if (ctx.daily.drain.lease_observed !== null && at(event.lease_observed_at) <= at(ctx.daily.drain.lease_observed))
      reject('BINDING_CONFLICT', 'Recovery needs newly authenticated lease evidence.');
    const coordinator = c.accepted_sources.find(f => f.source_kind === 'coordinator'
      && c.registrations.some(r => r.producer_epoch === f.producer_epoch && r.state === 'Active'));
    if (event.coordinator_fact_ref !== null && (!coordinator || !equal(ref(coordinator), event.coordinator_fact_ref)
        || equal(ctx.daily.drain.cutoff, event.coordinator_fact_ref)))
      reject('BINDING_CONFLICT', 'Recovery needs a current newly verified Coordinator input.');
    lease(); invalidate(); ctx.lifecycle = null; ctx.retirementReason = null; ctx.startup = false;
    ctx.daily.drain = null;
    updateInternal(c, 'backend', { observed_at: event.observed_at,
      state: event.coordinator_fact_ref === null ? 'Degraded' : coordinatorBackend(JSON.parse(coordinator.fact_json), false),
      reason_code: event.coordinator_fact_ref === null ? 'SOURCE_UNCONFIRMED' : 'COORDINATOR_FACT_ACCEPTED',
      coordinator_fact_ref: event.coordinator_fact_ref });
    return { result: null };
  }
  if (event.kind === 'finalize') {
    lifecycleLive(event.drain_deadline);
    if (ctx.daily?.drain && !sameDrain()) reject('BINDING_CONFLICT', 'Original drain differs.');
    ctx.daily ??= { mode: true, drain: null };
    ctx.daily.drain ??= { id: event.drain_id, deadline: event.drain_deadline, recovery: event.recovery_deadline, cutoff: null };
    ctx.daily.drain.finalizing = true; ctx.retirementReason = 'ExplicitRetirement'; ctx.startup = false;
    if (!terminal) {
      ctx.lifecycle = 'Draining';
      updateInternal(c, 'backend', { state: 'Draining', observed_at: event.observed_at, reason_code: 'AUTHORITY_DRAINING', coordinator_fact_ref: null });
    }
    invalidate(); return { result: null };
  }
  if (event.kind === 'stopped') {
    if (!sameDrain() || !ctx.daily.drain.finalizing) reject('BINDING_CONFLICT', 'No matching finalization.');
    lifecycleLive(event.drain_deadline);
  } else if (event.drain_id !== null && !sameDrain()) reject('BINDING_CONFLICT', 'Failure drain differs.');
  if (ctx.daily?.drain) ctx.daily.drain.finalizing = true;
  ctx.retirementReason = 'ExplicitRetirement'; ctx.startup = false;
  ctx.lifecycle = event.kind === 'stopped' ? 'Stopped' : 'Faulted';
  // Failed cleanup cannot rewrite an already acknowledged Stopped terminal.
  if (c.internal_facts.backend.state !== 'Stopped') updateInternal(c, 'backend', { state: ctx.lifecycle,
    observed_at: event.observed_at, reason_code: event.kind === 'stopped' ? 'AUTHORITY_STOPPED' : 'AUTHORITY_FAULTED', coordinator_fact_ref: null });
  invalidate(); return { result: null };
}
function nextDeadline(c, ctx) {
  const deadlines = [ctx.leaseDeadline, ctx.refreshDeadline];
  if (ctx.evidence && ctx.evidence.invalid !== 'EVIDENCE_EXPIRED') deadlines.push(ctx.evidence.deadline);
  for (const p of ctx.preflights) if (!p.expired && !p.invalid) deadlines.push(p.deadline);
  return deadlines.filter(v => Number.isFinite(v)).reduce((a, b) => Math.min(a, b), Infinity);
}
function assemble(c, ctx, clock) {
  applicability(c, ctx, clock);
  const snapshot = projectSnapshot(c, location, ctx), old = c.published_snapshot;
  if (old) {
    snapshot.snapshot_revision = old.snapshot_revision; snapshot.snapshot_published_at = old.snapshot_published_at;
    if (equal(snapshot, old)) return false;
    snapshot.snapshot_revision++;
  }
  snapshot.snapshot_published_at = clock.time;
  validateDocument(snapshot, 'snapshot-wire'); c.published_snapshot = snapshot; return true;
}

function capacity(candidate) {
  // Every admitted record reserves its full paired 8KiB plus source/terminal space.
  // Fixed maximum-count reservations leave >384KiB total slack; current serialized
  // sizes still pass independent gates. Retired records never surrender tombstones.
  for (const a of candidate.admissions) {
    const r = candidate.registrations.find(r => r.registration_request.admission_id === a.admission_id);
    if (size(a) + (r ? size(r) : 0) > 8192) reject('RESPONSE_TOO_LARGE', 'Admission/registration pair exceeds reserved budget.');
    // Ensure an unregistered admission can grow into a maximum-field registration.
    if (!r) {
      const request = { schema_version: 1, kind: 'codedb_register_producer', registration_request_id: 'f'.repeat(32), admission_id: a.admission_id,
        project_identity: location.project_identity, binding, source_kind: a.source_kind, operation_id: a.operation_id, expected_producer_epoch: a.expected_producer_epoch };
      if (size(a) + size({ registration_request: request, producer_epoch: 'f'.repeat(32), state: 'Retired' }) > 8192)
        reject('RESPONSE_TOO_LARGE', 'Admission cannot reserve its registration.');
    }
  }
  for (const fact of candidate.accepted_sources) if (size(fact) > 65536) reject('RESPONSE_TOO_LARGE', 'Embedded source exceeds budget.');
  if (candidate.accepted_observation && size(candidate.accepted_observation) > 65536) reject('RESPONSE_TOO_LARGE', 'Accepted evidence exceeds budget.');
  for (const o of candidate.operation_observations) if (size(o) > 16384) reject('RESPONSE_TOO_LARGE', 'Operation observation exceeds budget.');
  if (size(candidate.internal_facts) > 65536 || candidate.published_snapshot && size(candidate.published_snapshot) > 65536)
    reject('RESPONSE_TOO_LARGE', 'Internal facts or snapshot exceed budget.');
  const metadata = { ...candidate, admissions: [], registrations: [], accepted_sources: [], accepted_observation: null,
    internal_facts: null, operation_observations: [], published_snapshot: null };
  if (size(metadata) > 65536) reject('RESPONSE_TOO_LARGE', 'Publication metadata exceeds budget.');
  if (size(candidate) > PUBLICATION_LIMIT) reject('BUSY', 'Publication capacity exhausted.');
}
function validateCandidate(candidate) {
  validateDocument(candidate, 'publication-state'); gateIdentity(candidate, location, binding); capacity(candidate);
  const ids = new Set(), requests = new Set(), consumed = new Set(), epochs = new Set(), slots = new Set();
  for (const a of candidate.admissions) { if (ids.has(a.admission_id)) reject('BINDING_CONFLICT', 'Duplicate admission.'); ids.add(a.admission_id); }
  for (const r of candidate.registrations) {
    const q = r.registration_request; gateIdentity(q, location, binding);
    const a = candidate.admissions.find(a => a.admission_id === q.admission_id);
    if (!a || consumed.has(a.admission_id) || requests.has(q.registration_request_id) || epochs.has(r.producer_epoch) ||
        !['source_kind', 'operation_id', 'expected_producer_epoch'].every(k => equal(a[k], q[k])) ||
        (r.state === 'Active' ? a.state !== 'Consumed' : a.state !== 'Retired')) reject('BINDING_CONFLICT', 'Registration/admission mismatch.');
    consumed.add(a.admission_id); requests.add(q.registration_request_id); epochs.add(r.producer_epoch);
    if (r.state === 'Active') { if (slots.has(slot(q))) reject('BINDING_CONFLICT', 'Duplicate active producer slot.'); slots.add(slot(q)); }
  }
  for (const a of candidate.admissions) if (a.state === 'Consumed' && !consumed.has(a.admission_id)) reject('BINDING_CONFLICT', 'Consumed admission has no registration.');
  const sources = new Set();
  for (const fact of candidate.accepted_sources) {
    gateIdentity(fact, location, binding);
    if (sources.has(slot(fact))) reject('BINDING_CONFLICT', 'Duplicate source slot.'); sources.add(slot(fact));
    const r = candidate.registrations.find(r => r.producer_epoch === fact.producer_epoch && slot(r.registration_request) === slot(fact));
    const content = parseDocument(Buffer.from(fact.fact_json), 'source-content');
    if (!r || r.state === 'Retired' && !(fact.source_kind === 'operation' && ['Completed', 'Failed', 'Cancelled'].includes(content.phase)))
      reject('BINDING_CONFLICT', 'Source has no applicable registration.');
  }
  if (candidate.accepted_observation) {
    const f = candidate.accepted_observation; gateIdentity(f, location, binding);
    if (parseDocument(Buffer.from(f.fact_json), 'source-content').phase !== 'Completed' ||
        !candidate.registrations.some(r => r.producer_epoch === f.producer_epoch && r.registration_request.source_kind === 'observation'))
      reject('BINDING_CONFLICT', 'Accepted observation has no attributed completion.');
  }
  const operations = candidate.accepted_sources.filter(f => f.source_kind === 'operation');
  if (operations.length !== candidate.operation_observations.length) reject('BINDING_CONFLICT', 'Operation index differs.');
  for (const f of operations) {
    const index = candidate.operation_observations.find(o => o.operation_id === f.operation_id);
    if (!index || !equal(index.fact_ref, ref(f)) || !equal(index.journal_ref, parseDocument(Buffer.from(f.fact_json), 'source-content').journal_ref))
      reject('BINDING_CONFLICT', 'Operation reference differs.');
  }
  const coordinator = candidate.internal_facts.backend.coordinator_fact_ref;
  if (coordinator && !candidate.accepted_sources.some(f => equal(ref(f), coordinator))) reject('BINDING_CONFLICT', 'Backend reference differs.');
  if (candidate.published_snapshot) gateIdentity(candidate.published_snapshot, location, binding);
}
function sort(candidate) {
  candidate.admissions.sort((a,b) => a.admission_id.localeCompare(b.admission_id));
  candidate.registrations.sort((a,b) => a.registration_request.registration_request_id.localeCompare(b.registration_request.registration_request_id));
  candidate.accepted_sources.sort((a,b) => rank(a) - rank(b) || (a.operation_id ?? '').localeCompare(b.operation_id ?? ''));
  candidate.operation_observations.sort((a,b) => a.operation_id.localeCompare(b.operation_id));
}

function mutate(action, input, c, ctx, clock) {
  if (action === 'session-control') return sessionControl(input, c, ctx, clock);
  if (action === 'internal') return internalEvent(input, c, ctx, clock);
  if (action === 'expire') return { result: null };
  if (ctx.lifecycle && ['admit', 'register'].includes(action)) reject('AUTHORITY_RETIRING', 'Retiring authority does not admit new producers.');
  if (action === 'admit') {
    validateDefinition(input, 'publication-state', 'admission');
    if (input.state !== 'Admitted') reject('BINDING_CONFLICT', 'New admission must be Admitted.');
    const existing = c.admissions.find(a => a.admission_id === input.admission_id);
    if (existing) {
      if (existing.state !== 'Admitted' || !equal(existing, input)) reject('BINDING_CONFLICT', 'Admission replay differs or retired.');
      return { unchanged: true, result: structuredClone(existing) };
    }
    if (c.admissions.length >= 256 || c.registrations.length >= 256) reject('BUSY', 'Owner admission budget exhausted.');
    if (input.source_kind === 'operation' && new Set(c.admissions.filter(a => a.source_kind === 'operation').map(a => a.operation_id)).size >= 16)
      reject('BUSY', 'Reserved operation slots exhausted.');
    if (c.admissions.some(a => slot(a) === slot(input) && a.state !== 'Retired')) reject('BUSY', 'Producer slot already admitted.');
    if (input.expected_producer_epoch !== null && !c.registrations.some(r => r.producer_epoch === input.expected_producer_epoch && r.state === 'Retired' && slot(r.registration_request) === slot(input)))
      reject('BINDING_CONFLICT', 'Replacement epoch has no retired predecessor.');
    const previousRegistrations = c.registrations.filter(r => slot(r.registration_request) === slot(input));
    const predecessor = previousRegistrations.find(r => !previousRegistrations.some(next => next.registration_request.expected_producer_epoch === r.producer_epoch));
    if (predecessor && input.expected_producer_epoch !== predecessor.producer_epoch)
      reject('BINDING_CONFLICT', 'Replacement must name the retired predecessor.');
    c.admissions.push(input); return { result: input };
  }
  if (action === 'register') {
    gateIdentity(input, location, binding);
    const existing = c.registrations.find(r => r.registration_request.registration_request_id === input.registration_request_id);
    if (existing) {
      if (existing.state !== 'Active' || !equal(existing.registration_request, input)) reject('BINDING_CONFLICT', 'Registration replay differs or retired.');
      return { unchanged: true, result: registered(existing) };
    }
    const a = c.admissions.find(a => a.admission_id === input.admission_id);
    if (!a || a.state !== 'Admitted' || !['source_kind','operation_id','expected_producer_epoch'].every(k => equal(a[k], input[k])))
      reject('BINDING_CONFLICT', 'Admission is absent, consumed, retired or mismatched.');
    if (c.registrations.length >= 256) reject('BUSY', 'Owner registration budget exhausted.');
    a.state = 'Consumed'; const r = { registration_request: input, producer_epoch: uuid(), state: 'Active' };
    c.registrations.push(r); return { result: registered(r) };
  }
  if (action === 'retire') {
    const a = c.admissions.find(a => a.admission_id === input);
    if (!a) reject('BINDING_CONFLICT', 'Unknown admission.');
    if (a.state === 'Retired') return { unchanged: true, result: null };
    a.state = 'Retired'; const r = c.registrations.find(r => r.registration_request.admission_id === input);
    if (r) r.state = 'Retired';
    c.accepted_sources = c.accepted_sources.filter(f => !r || f.producer_epoch !== r.producer_epoch ||
      f.source_kind === 'operation' && ['Completed','Failed','Cancelled'].includes(parseDocument(Buffer.from(f.fact_json), 'source-content').phase));
    c.operation_observations = c.operation_observations.filter(o => c.accepted_sources.some(f => f.source_kind === 'operation' && f.operation_id === o.operation_id));
    if (r && a.source_kind === 'coordinator' && !ctx.lifecycle) updateInternal(c, 'backend', {
      observed_at: clock.time, state: 'Degraded', reason_code: 'SOURCE_UNCONFIRMED', coordinator_fact_ref: null });
    if (r && a.source_kind === 'observation' && ['Queued', 'Running'].includes(c.internal_facts.refresh.state)) {
      ctx.refreshDeadline = null;
      updateInternal(c, 'refresh', { ...c.internal_facts.refresh, state: 'Failed', observed_at: clock.time,
        completed_at: clock.time, failure_code: 'RUNTIME_UNCONFIRMED' });
    }
    return { result: null };
  }
  if (action === 'source') {
    gateIdentity(input, location, binding);
    const r = c.registrations.find(r => r.producer_epoch === input.producer_epoch && slot(r.registration_request) === slot(input));
    if (!r || r.state !== 'Active') reject('OWNER_EPOCH_INVALIDATED', 'Producer epoch is not active.');
    const previous = c.accepted_sources.find(f => slot(f) === slot(input));
    if (previous && previous.producer_epoch === input.producer_epoch && input.source_revision <= previous.source_revision) {
      if (equal(previous, input)) return { unchanged: true, result: ref(previous) };
      reject('BINDING_CONFLICT', 'Late or conflicting source revision.');
    }
    const content = parseDocument(Buffer.from(input.fact_json), 'source-content');
    if (at(input.observed_at) > clock.utc) reject('BINDING_CONFLICT', 'Source observation time is in the future.');
    if (input.source_kind === 'operation') {
      const scope = ctx.operations.find(o => o.operation_id === input.operation_id);
      const prior = previous && JSON.parse(previous.fact_json);
      if (prior && prior.action !== content.action || scope && scope.action !== content.action)
        reject('BINDING_CONFLICT', 'Operation action differs from its admitted scope.');
      if (prior?.preflight && !equal(prior.preflight, content.preflight)) reject('BINDING_CONFLICT', 'An operation cannot replace or renew its preflight result.');
      if (prior && ['Completed', 'Failed'].includes(prior.phase) && !equal(prior, content)) reject('BINDING_CONFLICT', 'Terminal operation cannot return to another stage.');
      if (prior?.phase === 'Running' && content.phase === 'Preflight') reject('BINDING_CONFLICT', 'Running operation cannot return to preflight admission.');
      if (content.preflight && (at(content.preflight.observed_at) > at(input.observed_at) || at(content.preflight.valid_until) <= at(content.preflight.observed_at)))
        reject('BINDING_CONFLICT', 'Preflight has no valid original observation interval.');
    }
    if (input.source_kind === 'observation') {
      const refresh = c.internal_facts.refresh;
      if (!['Queued', 'Running'].includes(refresh.state) || refresh.operation_id !== content.check_operation_id ||
          ctx.refreshDeadline === null || clock.mono >= ctx.refreshDeadline || at(input.observed_at) < at(refresh.observed_at))
        reject('BINDING_CONFLICT', 'Observation has no matching on-time shared refresh admission.');
      if (content.phase === 'Running') {
        updateInternal(c, 'refresh', { ...refresh, state: 'Running', observed_at: input.observed_at,
          started_at: refresh.started_at ?? input.observed_at });
      } else {
        if (content.phase === 'Completed' && (refresh.state !== 'Running' || at(content.evidence.observed_at) > at(input.observed_at)))
          reject('BINDING_CONFLICT', 'Completion has no real start or valid original evidence time.');
        ctx.refreshDeadline = null;
        updateInternal(c, 'refresh', { ...refresh, state: content.phase === 'Completed' ? 'Idle' : 'Failed',
          observed_at: input.observed_at, completed_at: input.observed_at,
          failure_code: content.phase === 'Completed' ? null : content.reason_code });
      }
    }
    if (input.source_kind === 'observation' && content.phase === 'Completed') {
      if (!c.accepted_sources.some(f => f.source_kind === 'coordinator' && equal(ref(f), content.evidence.coordinator_fact_ref)))
        reject('BINDING_CONFLICT', 'Observation completion has no paired current Coordinator fact.');
      c.accepted_observation = input;
      ctx.evidence = { key: factKey(input), deadline: clock.mono + at(content.evidence.observed_at) + 30000 - clock.utc, invalid: null };
    }
    c.accepted_sources = c.accepted_sources.filter(f => slot(f) !== slot(input)); c.accepted_sources.push(input);
    if (input.source_kind === 'operation') {
      c.operation_observations = c.operation_observations.filter(o => o.operation_id !== input.operation_id);
      c.operation_observations.push({ operation_id: input.operation_id, fact_ref: ref(input), journal_ref: content.journal_ref });
    }
    if (input.source_kind === 'coordinator') {
      if (previous && ctx.evidence && !ctx.evidence.invalid) {
        const old = JSON.parse(previous.fact_json);
        const meaningful = v => [v.provider_state, v.adapter_enabled, v.adapter_state, v.provider_query, v.adapter_query];
        if (!equal(meaningful(old), meaningful(content))) ctx.evidence.invalid = 'EVIDENCE_INPUT_CHANGED';
      }
      if (!ctx.lifecycle) {
        const backend = coordinatorBackend(content, ctx.startup);
        if (backend !== 'Starting') ctx.startup = false;
        updateInternal(c, 'backend', { observed_at: input.observed_at,
          state: backend, reason_code: 'COORDINATOR_FACT_ACCEPTED', coordinator_fact_ref: ref(input) });
      }
    }
    return { result: ref(input) };
  }
  reject('INCOMPATIBLE_SCHEMA', 'Unknown authority command.');
}
function registered(r) {
  const { expected_producer_epoch, ...q } = r.registration_request;
  return { ...q, kind: 'codedb_producer_registered', producer_epoch: r.producer_epoch };
}

async function inspectStaging(deadline) {
  live(deadline); assertNoReparse(root, staging); await io.mkdir(staging, { recursive: true }); live(deadline);
  const dir = await io.opendir(staging, { bufferSize: 3 });
  try {
    live(deadline);
    // Fresh preparation requires an empty directory. Stop at the first retained
    // file/diagnostic/unknown item, within the maximum three-entry inspection cap.
    const entry = await dir.read(); live(deadline);
    if (entry !== null) reject('BACKEND_UNAVAILABLE', 'Staging evidence requires controlled recovery.');
  } finally { await dir.close(); live(deadline); }
}
async function diagnostic(temp, candidate, encoded, stage, error, tempIdentity, deadline) {
  // Only clean a file created by this attempt with both project ownership and exact
  // file identity verified. Existing diagnostics block this before another attempt.
  const p = path.join(staging, 'publication-failure.json');
  const d = bytes({ binding, commit_revision: candidate.commit_revision, sha256: hashBytes(encoded), stage,
    code: String(error.code ?? 'IO_ERROR').slice(0,128) });
  if (d.length > 4096) reject('BACKEND_UNAVAILABLE', 'Failure diagnostic exceeds budget.');
  live(deadline); await io.writeFile(p, d, { flag: 'wx', mode: 0o600 }); live(deadline);
  assertNoReparse(root, temp); const st = await io.lstat(temp); live(deadline);
  if (st.dev !== tempIdentity.dev || st.ino !== tempIdentity.ino || !st.isFile()) reject('OWNER_EPOCH_INVALIDATED', 'Staging file identity changed.');
  live(deadline); await io.unlink(temp); live(deadline);
}
async function commit(candidate, deadline) {
  live(deadline); sort(candidate); validateCandidate(candidate);
  const encoded = bytes(candidate); // isolated from the main fast-read event loop
  if (encoded.length > PUBLICATION_LIMIT) reject('RESPONSE_TOO_LARGE', 'Encoded publication exceeds limit.');
  await ownership(deadline); await inspectStaging(deadline); live(deadline);
  const temp = path.join(staging, `publication-state.${binding.owner_epoch}.${candidate.commit_revision}.${uuid()}.tmp`);
  let tempIdentity, stage = 'prepare', applied = false, ambiguous = false;
  try {
    live(deadline); const handle = await io.open(temp, 'wx', 0o600);
    try {
      live(deadline); tempIdentity = await handle.stat(); live(deadline);
      await handle.writeFile(encoded); live(deadline); await handle.sync(); live(deadline);
    } finally { await handle.close(); live(deadline); }
    await ownership(deadline); assertNoReparse(root, finalPath);
    stage = 'replace';
    for (let attempt = 0; ; attempt++) {
      live(deadline);
      try { await io.rename(temp, finalPath); applied = true; }
      catch (e) {
        // The adapter may classify a proven not-applied OS error. Raw rename
        // rejection alone never proves that no replacement happened.
        if (e.notApplied === true && ['EBUSY','EACCES','EPERM'].includes(e.code) && attempt < 2) {
          live(deadline); await new Promise(resolve => setTimeout(resolve, [25,75][attempt])); live(deadline);
          await ownership(deadline); continue;
        }
        if (e.notApplied === true) throw e;
        ambiguous = true; poisoned = true; parentPort.postMessage({ notice: 'indeterminate' });
        const readDeadline = Math.min(deadline, performance.now() + 500); live(readDeadline);
        const found = await boundedRead(finalPath, PUBLICATION_LIMIT, readDeadline); // exactly one verification read
        live(readDeadline); let decoded;
        try { decoded = parseDocument(found, 'publication-state'); gateIdentity(decoded, location, binding); }
        catch { reject('BACKEND_UNAVAILABLE', 'Committed document failed strict verification.'); }
        if (decoded.commit_revision === candidate.commit_revision && hashBytes(found) === hashBytes(encoded)) {
          await ownership(readDeadline); live(readDeadline); poisoned = false; applied = true;
        } else {
          // A matching prior full commit proves only that this candidate has no
          // success credential. Do not rewrite/retry or accept its new facts.
          if (committedBytes && found.equals(committedBytes)) reject('BACKEND_UNAVAILABLE', 'Prior commit remains; candidate was not accepted.');
          reject('BACKEND_UNAVAILABLE', 'Replacement outcome remains indeterminate.');
        }
      }
      // This read is after IO resolution, outside the rename error classifier.
      // A time failure must not be reinterpreted as an ambiguous OS rename.
      live(deadline); break;
    }
    stage = 'memory'; await ownership(deadline); live(deadline);
    // Disk content is not an independent online success credential. Worker
    // acceptance is guarded here; the main owner still accepts independently.
    state = candidate; committedBytes = encoded;
    live(deadline);
    return encoded;
  } catch (error) {
    if (applied || ambiguous || Atomics.load(active, 0) !== 1 || performance.now() >= deadline
        || error.code === 'OWNER_EPOCH_INVALIDATED' || error.internal_reason) {
      poisoned = true; Atomics.store(active, 0, 0); // retain temp/evidence, never start a second writer
    } else if (tempIdentity) {
      try { await ownership(deadline); await diagnostic(temp, candidate, encoded, stage, error, tempIdentity, deadline); }
      catch { poisoned = true; Atomics.store(active, 0, 0); }
    }
    throw error;
  }
}

parentPort.on('message', async ({ action, input, deadline, publicationProofs }) => {
  if (inFlight || poisoned) { parentPort.postMessage({ error: { code: 'BACKEND_UNAVAILABLE', message: 'Writer is unavailable.' }, poisoned }); return; }
  inFlight = true;
  try {
    live(deadline);
    const candidate = state ? structuredClone(state) : seed(), nextContext = structuredClone(context), clock = stamp();
    let outcome;
    if (action === 'initialize') { if (state) reject('BINDING_CONFLICT', 'Owner is already initialized.'); outcome = { result: null }; }
    else outcome = mutate(action, input, candidate, nextContext, clock);
    const expectedProofs = publicationProofsFor(action, input);
    if (!Array.isArray(publicationProofs) || publicationProofs.length > 2 || !equal(publicationProofs, expectedProofs))
      reject('BINDING_CONFLICT', 'Publication qualification differs from the original worker context.');
    attemptProofs = Object.freeze(expectedProofs.map(proof => Object.freeze(structuredClone(proof))));
    live(deadline);
    assemble(candidate, nextContext, clock);
    live(deadline);
    const changed = !state || !equal(candidate, state);
    if (changed) {
      if (state) candidate.commit_revision++;
      candidate.committed_at = clock.time; await commit(candidate, deadline);
    } else await ownership(deadline);
    context = nextContext;
    live(deadline);
    const response = { result: outcome.result, publication: committedBytes,
      snapshot: state.published_snapshot ? bytes(state.published_snapshot) : null, revision: state.commit_revision,
      snapshot_revision: state.published_snapshot?.snapshot_revision ?? null,
      backend_state: state.internal_facts.backend.state,
      next_deadline: Number.isFinite(nextDeadline(state, context)) ? nextDeadline(state, context) : null };
    live(deadline); parentPort.postMessage(response);
  } catch (e) {
    // A stale caller/producer epoch rejects that request only. Actual ownership
    // proof loss closes this authority, including on an otherwise idempotent read.
    if (e.authorityInvalid === true || attemptProofs !== null && (e.internal_reason
        || performance.now() >= deadline || Atomics.load(active, 0) !== 1)) {
      poisoned = true; Atomics.store(active, 0, 0);
    }
    parentPort.postMessage({ error: { code: ['INCOMPATIBLE_SCHEMA','RESPONSE_TOO_LARGE','BINDING_CONFLICT','OWNER_EPOCH_INVALIDATED','AUTHORITY_RETIRING','BUSY','BACKEND_UNAVAILABLE'].includes(e.code) ? e.code : 'BACKEND_UNAVAILABLE',
      internal_reason: ['CLOCK_PROOF_INVALID','CLOCK_BINDING_MISMATCH','CLOCK_UNAVAILABLE','DRAIN_TIMEOUT'].includes(e.internal_reason) ? e.internal_reason : null,
      message: String(e.message).slice(0,256) }, poisoned });
  } finally { attemptProofs = null; inFlight = false; }
});
