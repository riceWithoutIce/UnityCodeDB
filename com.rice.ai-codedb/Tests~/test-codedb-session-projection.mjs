// Synthetic owner receipts and local module IO only; never launches Unity/MCP/Provider.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionAuthority } from '../Tools~/codedb-session-authority.mjs';
import { locateProject, parseDocument, hashBytes, equal } from '../Tools~/codedb-session-contract.mjs';
import { coordinatorBackend } from '../Tools~/codedb-session-projection.mjs';

const checkout = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const evidenceRoot = path.join(checkout, '.artifacts/codedb/slice-b'); fs.mkdirSync(evidenceRoot, { recursive: true });
const output = fs.mkdtempSync(path.join(evidenceRoot, 'run-'));
const selection = process.argv.find(v => v.startsWith('--match='))?.slice(8) ?? null;
const binding = { control_contract_id: 'session-foundation', control_contract_version: 2, control_contract_sha256: 'b'.repeat(64),
  runtime_contract_sha256: 'c'.repeat(64), instance_id: '1'.repeat(32), generation_id: 'poc.52', activation_epoch: '2'.repeat(32), lifecycle_id: 'isolated', owner_epoch: '3'.repeat(32) };
const encode = value => Buffer.from(JSON.stringify(value)), time = ms => new Date(ms ?? Date.now()).toISOString();
const results = [], contexts = []; let count = 0, matrixCases = 0;
const id = () => (++count).toString(16).padStart(32, '0');
const reference = fact => Object.fromEntries(['source_kind', 'operation_id', 'producer_epoch', 'source_revision', 'fact_sha256'].map(k => [k, fact[k]]));
const coordinatorContent = () => ({ schema_version: 1, kind: 'coordinator_fact', provider_state: 'ready', adapter_enabled: true, adapter_state: 'watching',
  provider_query: { state: 'Available', reason_code: 'SERVICE_READY' }, adapter_query: { state: 'Available', reason_code: 'SERVICE_READY' }, reason_code: 'SERVICE_READY', detail: 'Synthetic owner result.' });
async function rejectsCode(promise, code) { await assert.rejects(promise, error => error.code === code); }
function record(ctx, value) {
  const relative_path = `contracts/fixture/records/${id()}.json`, raw = encode(value), p = path.join(ctx.loc.control_root, relative_path);
  fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, raw);
  return { relative_path, revision: 1, sha256: hashBytes(raw) };
}
async function setup(name, fault) {
  const root = path.join(output, name);
  for (const p of ['Assets', 'Packages', 'ProjectSettings']) fs.mkdirSync(path.join(root, p), { recursive: true });
  fs.writeFileSync(path.join(root, 'Packages/manifest.json'), '{}'); fs.writeFileSync(path.join(root, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: synthetic');
  const ctx = { root, loc: locateProject(root), token: Object.freeze({ syntheticTransport: id() }), host: Object.freeze({ syntheticHost: id() }), trace: [] };
  const read = ref => { const raw = fs.readFileSync(path.join(ctx.loc.control_root, ref.relative_path)); assert.equal(hashBytes(raw), ref.sha256); return JSON.parse(raw); };
  const bootstrap = {
    async verifyExecution({ execution }) { assert.equal(read(execution.execution_ref).admission_id, execution.admission_id); return { project_identity: ctx.loc.project_identity, binding, admission: execution }; },
    async verifyProducer({ document, transport }) { return transport === ctx.token && { project_identity: ctx.loc.project_identity, binding, document }; },
    async verifyRetirement({ admissionId, evidence }) { return evidence === ctx.host && { project_identity: ctx.loc.project_identity, binding, admission_id: admissionId }; },
    async verifyInternalEvent({ event, evidence }) {
      if (evidence !== ctx.host) return false;
      if (ctx.verificationWait) await ctx.verificationWait;
      const { record_ref, ...payload } = event; assert.deepEqual(read(record_ref), payload);
      return { project_identity: ctx.loc.project_identity, binding, event };
    }
  };
  let workerFactory;
  if (fault) {
    ctx.arm = path.join(root, 'fault-armed'); const module = path.join(root, 'fault.mjs');
    fs.writeFileSync(module, `import sync from 'node:fs';const arm=${JSON.stringify(ctx.arm)};export function createIO(fs){return {...fs,
      async open(p,...args){const h=await fs.open(p,...args);if(String(p).endsWith('.tmp')&&sync.existsSync(arm)&&${JSON.stringify(fault)}==='prepare')h.writeFile=async()=>{throw new Error('injected projection prepare');};return h;},
      async rename(a,b){await fs.rename(a,b);if(sync.existsSync(arm)&&${JSON.stringify(fault)}==='ambiguous')throw new Error('injected projection reply loss');}
    };}`);
    workerFactory = (url, options) => new Worker(url, { ...options, workerData: { ...options.workerData, ioModule: pathToFileURL(module).href } });
  }
  ctx.a = await SessionAuthority.create({ projectRoot: root, binding, bootstrap, workerFactory }); contexts.push(ctx); return ctx;
}
function publication(ctx) { return parseDocument(ctx.a.readPublicationBytes(), 'publication-state'); }
function snapshot(ctx) { const value = parseDocument(ctx.a.readSnapshotBytes(), 'snapshot-wire'); ctx.trace.push(structuredClone(value)); return value; }
async function event(ctx, payload) {
  const value = { expected_commit_revision: ctx.a.commitRevision, observed_at: time(), ...payload };
  value.record_ref = record(ctx, value); await ctx.a.applyInternalEvent(value, ctx.host); return value;
}
async function online(ctx, validFor = 60000) {
  const now = Date.now(); return event(ctx, { kind: 'editor', service_eligibility: 'Online', last_lease_observed_at: time(now), valid_until: time(now + validFor) });
}
async function register(ctx, kind = 'coordinator', operation_id = null, predecessor = null) {
  const admission_id = id(), admission = { admission_id, source_kind: kind, operation_id, expected_producer_epoch: predecessor,
    execution_ref: record(ctx, { admission_id, revision: 1, kind: 'synthetic-execution' }), state: 'Admitted' };
  await ctx.a.admit(admission);
  const request = { schema_version: 1, kind: 'codedb_register_producer', registration_request_id: id(), admission_id,
    project_identity: ctx.loc.project_identity, binding, source_kind: kind, operation_id, expected_producer_epoch: predecessor };
  const reg = await ctx.a.register(encode(request), ctx.token); return { admission, reg, revision: 0 };
}
async function send(ctx, producer, inner, observed = time()) {
  const fact_json = JSON.stringify(inner), fact = { schema_version: 1, kind: 'codedb_source_fact', project_identity: ctx.loc.project_identity, binding,
    source_kind: producer.reg.source_kind, operation_id: producer.reg.operation_id, producer_epoch: producer.reg.producer_epoch,
    source_revision: ++producer.revision, observed_at: observed, fact_json, fact_sha256: hashBytes(Buffer.from(fact_json)) };
  await ctx.a.acceptSource(encode(fact), ctx.token); return fact;
}
async function queued(ctx, operation_id = id(), budget = 15000) {
  const deadline_at = time(Date.now() + budget); await event(ctx, { kind: 'refresh', state: 'Queued', operation_id, deadline_at, failure_code: null });
  return { operation_id, deadline_at };
}
async function begin(ctx, observer) {
  const refresh = await queued(ctx), inner = { schema_version: 1, kind: 'observation_fact', check_operation_id: refresh.operation_id,
    phase: 'Running', evidence: null, reason_code: 'CHECK_RUNNING', detail: 'Synthetic shared check.' };
  await send(ctx, observer, inner); return { refresh, inner };
}
async function ready(name, options = {}) {
  const ctx = await setup(name, options.fault), coordinator = await register(ctx), original = time(Date.now() - (options.age ?? 0));
  const fact = await send(ctx, coordinator, coordinatorContent(), original); await online(ctx);
  const observer = await register(ctx, 'observation'), check = await begin(ctx, observer);
  const completed = { ...check.inner, phase: 'Completed', evidence: { evidence_id: id(), observed_at: original,
    prerequisite: 'Passed', installed: 'Passed', configured: 'Passed', mcp_available: 'Passed', coordinator_fact_ref: reference(fact) },
    reason_code: 'EVIDENCE_CONFIRMED' };
  const accepted = await send(ctx, observer, completed);
  assert.equal(snapshot(ctx).observation.state, 'Ready'); return Object.assign(ctx, { coordinator, observer, accepted, completed });
}
async function test(name, run) {
  if (selection && !new RegExp(selection).test(name)) { results.push({ name, status: 'SKIPPED' }); return; }
  const start = performance.now();
  try { await run(); results.push({ name, status: 'PASS', elapsed_ms: Math.round(performance.now() - start) }); console.log('PASS ' + name); }
  catch (error) { results.push({ name, status: 'FAIL', error: error.stack }); console.error('FAIL ' + name + '\n' + error.stack); }
}

await test('backend mapping covers provider/adapter combinations and startup authority', async () => {
  for (const startup of [false, true]) for (const provider of ['starting', 'ready', 'draining', 'stopping', 'stopped', 'failed', 'restarting', 'exited'])
    for (const adapter of ['disabled', 'starting', 'pending', 'building', 'watching', 'draining', 'stopping', 'stopped', 'failed', 'restarting']) {
      const content = { ...coordinatorContent(), provider_state: provider, adapter_enabled: adapter !== 'disabled', adapter_state: adapter };
      const expected = ['failed', 'exited'].includes(provider) ? 'Faulted'
        : provider === 'ready' && ['disabled', 'pending', 'building', 'watching'].includes(adapter) ? 'Running'
          : startup && ['starting', 'restarting'].includes(provider) ? 'Starting' : 'Degraded';
      assert.equal(coordinatorBackend(content, startup), expected); matrixCases++;
    }
});
await test('first complete snapshot does not wait for sources; reads are immutable and inert', async () => {
  const ctx = await setup('initial'), first = snapshot(ctx), revision = ctx.a.commitRevision;
  assert.equal(first.backend.state, 'Starting'); assert.equal(first.editor.service_eligibility, 'Unknown'); assert.equal(first.observation.state, 'None');
  assert.equal(first.observation.source_revision, null); assert.equal(first.observation.result_revision, null);
  for (const action of Object.values(first.capabilities)) assert.equal(action.state, 'Blocked');
  assert.equal(first.capabilities.query.revision, null); assert.equal(first.capabilities.install.revision, null);
  const bytes = ctx.a.readSnapshotBytes(); bytes.fill(0); assert.deepEqual(snapshot(ctx), first); assert.equal(ctx.a.commitRevision, revision);
  const registered = await register(ctx); assert.deepEqual(snapshot(ctx), first); assert(ctx.a.commitRevision > revision);
  const captured = ctx.a.commitRevision; await ctx.a.register(encode(publication(ctx).registrations[0].registration_request), ctx.token); assert.equal(ctx.a.commitRevision, captured);
  assert(registered.reg.producer_epoch);
});
await test('internal events require bound verified receipts and exact current commit', async () => {
  const ctx = await setup('host-gate'), first = snapshot(ctx), before = ctx.a.commitRevision;
  await rejectsCode(ctx.a.applyInternalEvent({ kind: 'editor', service_eligibility: 'Online' }, true), 'BINDING_CONFLICT');
  const valid = await online(ctx); const revision = ctx.a.commitRevision; await ctx.a.applyInternalEvent(valid, ctx.host); assert.equal(ctx.a.commitRevision, revision);
  const stale = { kind: 'lifecycle', state: 'Faulted', expected_commit_revision: before, observed_at: time() }; stale.record_ref = record(ctx, stale);
  await rejectsCode(ctx.a.applyInternalEvent(stale, ctx.host), 'BINDING_CONFLICT');
  const malformed = { kind: 'lifecycle', state: 'Faulted', unexpected: true, expected_commit_revision: revision, observed_at: time() }; malformed.record_ref = record(ctx, malformed);
  await rejectsCode(ctx.a.applyInternalEvent(malformed, ctx.host), 'INCOMPATIBLE_SCHEMA'); assert.equal(ctx.a.unavailable, false);
  assert.equal(first.editor.source_revision + 1, snapshot(ctx).editor.source_revision);
});
await test('ready survives progress failure and ordinary Coordinator revision without renewed evidence', async () => {
  const ctx = await ready('retain'), prior = snapshot(ctx), check = await begin(ctx, ctx.observer);
  let current = snapshot(ctx); assert.equal(current.observation.state, 'Ready'); assert.equal(current.refresh.state, 'Running');
  await send(ctx, ctx.observer, { ...check.inner, phase: 'Failed', reason_code: 'CHECK_FAILED' });
  current = snapshot(ctx); assert.equal(current.observation.state, 'Ready'); assert.equal(current.refresh.state, 'Failed');
  assert.equal(current.observation.accepted_evidence_observed_at, prior.observation.accepted_evidence_observed_at);
  assert.equal(current.observation.result_revision, prior.observation.result_revision); assert(current.observation.source_revision > prior.observation.source_revision);
  const before = snapshot(ctx); await send(ctx, ctx.coordinator, { ...coordinatorContent(), detail: 'A later ordinary notification.' });
  current = snapshot(ctx); assert.equal(current.observation.state, 'Ready'); assert.equal(current.observation.accepted_evidence_observed_at, before.observation.accepted_evidence_observed_at);
  assert.equal(publication(ctx).accepted_observation.fact_sha256, ctx.accepted.fact_sha256); assert.equal(current.backend.state, 'Running');
});
await test('negative Completed replaces previous Ready; failed completion is not a new result', async () => {
  const ctx = await ready('negative'), check = await begin(ctx, ctx.observer), cf = publication(ctx).accepted_sources.find(f => f.source_kind === 'coordinator');
  const negative = { ...check.inner, phase: 'Completed', evidence: { ...ctx.completed.evidence, evidence_id: id(), observed_at: time(),
    prerequisite: 'Passed', installed: 'Failed', configured: 'NotChecked', mcp_available: 'NotChecked', coordinator_fact_ref: reference(cf) }, reason_code: 'INSTALLATION_UNCONFIRMED' };
  await send(ctx, ctx.observer, negative); assert.equal(snapshot(ctx).observation.state, 'Unconfirmed');
  assert.equal(snapshot(ctx).observation.reason, 'INSTALLATION_UNCONFIRMED'); assert.notEqual(publication(ctx).accepted_observation.fact_sha256, ctx.accepted.fact_sha256);
});
await test('actual runtime invalidation cannot revive old Ready after component recovery', async () => {
  const ctx = await ready('runtime-invalidation');
  await send(ctx, ctx.coordinator, { ...coordinatorContent(), provider_state: 'failed', provider_query: { state: 'Unavailable', reason_code: 'COMPONENT_FAILED' }, reason_code: 'COMPONENT_FAILED' });
  assert.equal(snapshot(ctx).backend.state, 'Faulted'); assert.equal(snapshot(ctx).observation.state, 'Unconfirmed');
  await send(ctx, ctx.coordinator, coordinatorContent()); assert.equal(snapshot(ctx).backend.state, 'Running'); assert.equal(snapshot(ctx).observation.state, 'Unconfirmed');
  assert.equal(snapshot(ctx).observation.result_revision, ctx.accepted.source_revision);
});
await test('explicit input invalidation and Editor Unknown do not counterfeit backend Starting', async () => {
  const ctx = await ready('explicit-invalidation');
  await event(ctx, { kind: 'evidence_invalidated', fact_ref: reference(ctx.accepted) }); assert.equal(snapshot(ctx).observation.state, 'Unconfirmed');
  await event(ctx, { kind: 'editor', service_eligibility: 'Unknown', last_lease_observed_at: snapshot(ctx).editor.last_lease_observed_at, valid_until: null });
  const s = snapshot(ctx); assert.equal(s.backend.state, 'Running'); assert.equal(s.editor.service_eligibility, 'Unknown'); assert.equal(s.capabilities.query.state, 'Blocked');
  await online(ctx); assert.equal(snapshot(ctx).observation.state, 'Unconfirmed');
});
await test('expiry publishes without reads and never rewrites original evidence times', async () => {
  const ctx = await ready('evidence-expiry', { age: 29500 }), before = snapshot(ctx), revision = ctx.a.commitRevision;
  await delay(650); // no snapshot reads or explicit expiry calls while deadline passes
  const disk = parseDocument(fs.readFileSync(path.join(ctx.loc.authority_root, 'publication-state.json')), 'publication-state');
  assert(disk.commit_revision > revision); assert.equal(disk.published_snapshot.observation.state, 'Stale');
  const after = snapshot(ctx); assert.equal(after.observation.accepted_evidence_observed_at, before.observation.accepted_evidence_observed_at);
  assert.equal(after.observation.result_revision, before.observation.result_revision); assert.equal(after.backend.source_revision, before.backend.source_revision);
  assert.equal(hashBytes(ctx.a.readPublicationBytes()), hashBytes(fs.readFileSync(path.join(ctx.loc.authority_root, 'publication-state.json'))));
});
await test('expiry is not starved by a host receipt awaiting authentication', async () => {
  const ctx = await ready('receipt-expiry', { age: 29500 });
  let release; ctx.verificationWait = new Promise(resolve => { release = resolve; });
  // Capture an event, then hold verification without owning the publication writer.
  const attempt = event(ctx, { kind: 'lifecycle', state: 'Faulted' }).then(() => 'accepted', error => error.code);
  await delay(650);
  const disk = parseDocument(fs.readFileSync(path.join(ctx.loc.authority_root, 'publication-state.json')), 'publication-state');
  assert.equal(disk.published_snapshot.observation.state, 'Stale');
  release(); assert.equal(await attempt, 'BINDING_CONFLICT'); ctx.verificationWait = null;
  assert.equal(ctx.a.unavailable, false); assert.equal(snapshot(ctx).backend.state, 'Running');
});
await test('queued timeout has no fake start; failed terminal survives rejected and merged admissions', async () => {
  const ctx = await ready('queued-timeout'), queuedCheck = await queued(ctx, id(), 180), before = ctx.a.commitRevision;
  await event(ctx, { kind: 'refresh', state: 'Queued', ...queuedCheck, failure_code: null }); assert.equal(ctx.a.commitRevision, before);
  await rejectsCode(queued(ctx, id()), 'BUSY'); await delay(280);
  let s = snapshot(ctx); assert.equal(s.refresh.state, 'Failed'); assert.equal(s.refresh.started_at, null); assert.equal(s.refresh.failure, 'DEADLINE_EXCEEDED'); assert.equal(s.observation.state, 'Ready');
  const terminal = s.refresh; await rejectsCode(queued(ctx, id(), -1), 'BINDING_CONFLICT'); assert.deepEqual(snapshot(ctx).refresh, terminal);
  await ctx.a.retire(ctx.observer.admission.admission_id, ctx.host); s = snapshot(ctx); assert.equal(s.observation.state, 'Unconfirmed');
});
await test('all six capabilities use own owner results; operation scope is never a new-operation grant', async () => {
  const ctx = await ready('capabilities'); assert.equal(snapshot(ctx).capabilities.query.state, 'Available'); assert.equal(snapshot(ctx).capabilities.refresh.state, 'Available');
  for (const action of ['install', 'repair', 'upgrade', 'uninstall']) {
    assert.equal(snapshot(ctx).capabilities[action].state, 'Blocked'); assert.equal(snapshot(ctx).capabilities[action].revision, null);
    const producer = await register(ctx, 'operation', id()), deadline_at = time(Date.now() + 7000);
    await event(ctx, { kind: 'operation', action, operation_id: producer.reg.operation_id, deadline_at });
    const inner = { schema_version: 1, kind: 'operation_fact', action, phase: 'Preflight', preflight: { state: 'Allowed', observed_at: time(), valid_until: deadline_at, reason_code: 'PREFLIGHT_ALLOWED' },
      journal_ref: producer.admission.execution_ref, reason_code: 'PREFLIGHT_ALLOWED', detail: 'Synthetic action-specific owner preflight.' };
    await send(ctx, producer, inner); assert.equal(snapshot(ctx).capabilities[action].state, 'Available');
    await send(ctx, producer, { ...inner, phase: 'Running', reason_code: 'JOURNAL_STAGE_CHANGED' }); assert.equal(snapshot(ctx).capabilities[action].state, 'Blocked');
    await send(ctx, producer, { ...inner, phase: 'Completed', reason_code: 'OPERATION_COMPLETED' }); await ctx.a.retire(producer.admission.admission_id, ctx.host);
    assert.equal(snapshot(ctx).capabilities[action].state, 'Blocked'); assert.equal(snapshot(ctx).capabilities[action].revision, producer.revision);
  }
});
await test('preflight exact parent deadline expires autonomously and does not affect integration Ready', async () => {
  const ctx = await ready('preflight-expiry'), producer = await register(ctx, 'operation', id()), deadline_at = time(Date.now() + 300);
  await event(ctx, { kind: 'operation', action: 'uninstall', operation_id: producer.reg.operation_id, deadline_at });
  const inner = { schema_version: 1, kind: 'operation_fact', action: 'uninstall', phase: 'Preflight', preflight: { state: 'Allowed', observed_at: time(), valid_until: deadline_at, reason_code: 'PREFLIGHT_ALLOWED' },
    journal_ref: producer.admission.execution_ref, reason_code: 'PREFLIGHT_ALLOWED', detail: 'Synthetic short parent budget.' };
  await send(ctx, producer, inner); const first = snapshot(ctx); assert.equal(first.capabilities.uninstall.state, 'Available');
  await delay(420); const current = snapshot(ctx); assert.equal(current.capabilities.uninstall.state, 'Stale'); assert.equal(current.observation.state, 'Ready');
  assert.equal(current.capabilities.uninstall.revision, first.capabilities.uninstall.revision); assert.equal(current.observation.accepted_evidence_observed_at, first.observation.accepted_evidence_observed_at);
});
await test('preflight action and original deadline cannot be changed to borrow permissions', async () => {
  const ctx = await ready('preflight-fencing'), producer = await register(ctx, 'operation', id()), deadline_at = time(Date.now() + 5000);
  await event(ctx, { kind: 'operation', action: 'repair', operation_id: producer.reg.operation_id, deadline_at });
  await rejectsCode(event(ctx, { kind: 'operation', action: 'upgrade', operation_id: producer.reg.operation_id, deadline_at }), 'BINDING_CONFLICT');
  const inner = { schema_version: 1, kind: 'operation_fact', action: 'repair', phase: 'Preflight', preflight: { state: 'Allowed', observed_at: time(), valid_until: time(Date.now() + 6000), reason_code: 'PREFLIGHT_ALLOWED' },
    journal_ref: producer.admission.execution_ref, reason_code: 'PREFLIGHT_ALLOWED', detail: 'Synthetic scope fence.' };
  const revision = ctx.a.commitRevision;
  await rejectsCode(send(ctx, producer, inner), 'BINDING_CONFLICT'); assert.equal(ctx.a.commitRevision, revision);
  inner.preflight.valid_until = deadline_at; await send(ctx, producer, inner); assert.equal(snapshot(ctx).capabilities.repair.state, 'Available');
  await rejectsCode(send(ctx, producer, { ...inner, action: 'upgrade' }), 'BINDING_CONFLICT'); assert.equal(snapshot(ctx).capabilities.upgrade.revision, null);
  await rejectsCode(send(ctx, producer, { ...inner, preflight: { ...inner.preflight, observed_at: time() } }), 'BINDING_CONFLICT');
});
await test('last verified lease expiry drains without reads; new Online cannot restart retiring owner', async () => {
  const ctx = await ready('lease-expiry'); await online(ctx, 200); await delay(320);
  let s = snapshot(ctx); assert.equal(s.editor.service_eligibility, 'Offline'); assert.equal(s.backend.state, 'Draining');
  for (const cap of Object.values(s.capabilities)) assert.equal(cap.state, 'Offline');
  await rejectsCode(register(ctx, 'operation', id()), 'AUTHORITY_RETIRING');
  await online(ctx); s = snapshot(ctx); assert.equal(s.backend.state, 'Draining'); assert.equal(s.observation.state, 'Unconfirmed');
  await rejectsCode(event(ctx, { kind: 'lifecycle', state: 'Starting' }), 'AUTHORITY_RETIRING');
  await event(ctx, { kind: 'lifecycle', state: 'Stopped' }); assert.equal(snapshot(ctx).backend.state, 'Stopped');
});
for (const initial of ['Stopped', 'Faulted', 'Draining', 'Starting', 'Running', 'Degraded']) {
  await test(`lease expiry preserves lifecycle priority: ${initial}`, async () => {
    const ctx = initial === 'Starting' ? await setup('lease-priority-' + initial) : await ready('lease-priority-' + initial);
    if (initial === 'Degraded') await send(ctx, ctx.coordinator, { ...coordinatorContent(), adapter_state: 'failed',
      adapter_query: { state: 'Unavailable', reason_code: 'COMPONENT_FAILED' } });
    await online(ctx, 250);
    if (['Stopped', 'Faulted', 'Draining'].includes(initial)) await event(ctx, { kind: 'lifecycle', state: initial });
    const before = snapshot(ctx), internalBefore = publication(ctx).internal_facts.backend, acceptedBefore = publication(ctx).accepted_observation;
    assert.equal(before.backend.state, initial); assert.equal(before.editor.service_eligibility, 'Online');
    await delay(400); // let the real worker expiry commit run without any reads
    const disk = parseDocument(fs.readFileSync(path.join(ctx.loc.authority_root, 'publication-state.json')), 'publication-state');
    const after = snapshot(ctx), preserve = ['Stopped', 'Faulted', 'Draining'].includes(initial);
    assert.equal(after.backend.state, preserve ? initial : 'Draining');
    assert.equal(after.editor.service_eligibility, 'Offline');
    assert.equal(after.editor.source_revision, before.editor.source_revision + 1);
    assert.equal(after.editor.last_lease_observed_at, before.editor.last_lease_observed_at);
    assert(after.snapshot_revision > before.snapshot_revision);
    assert.deepEqual(after.backend, disk.published_snapshot.backend);
    assert.deepEqual(publication(ctx).accepted_observation, acceptedBefore);
    if (preserve) {
      assert.deepEqual(after.backend, before.backend); // reason, original time, source revision
      assert.deepEqual(disk.internal_facts.backend, internalBefore); // includes lifecycle FactRef
    } else {
      assert.equal(after.backend.reason, 'AUTHORITY_DRAINING');
      assert.equal(after.backend.source_revision, before.backend.source_revision + 1);
      assert(Date.parse(after.backend.observed_at) >= Date.parse(before.backend.observed_at));
    }
    for (const capability of Object.values(after.capabilities)) assert.equal(capability.state, 'Offline');
    assert.notEqual(after.observation.state, 'Ready');
    if (initial === 'Stopped') await rejectsCode(event(ctx, { kind: 'lifecycle', state: 'Faulted' }), 'AUTHORITY_RETIRING');
  });
}
await test('query routing cannot borrow adapter success or promote restarting into new startup', async () => {
  const ctx = await ready('routing'), c = coordinatorContent();
  await send(ctx, ctx.coordinator, { ...c, provider_query: { state: 'Unavailable', reason_code: 'INDEX_NOT_READY' } });
  assert.equal(snapshot(ctx).backend.state, 'Running'); assert.equal(snapshot(ctx).capabilities.query.state, 'Blocked');
  await send(ctx, ctx.coordinator, { ...c, adapter_state: 'failed', adapter_query: { state: 'Unavailable', reason_code: 'COMPONENT_FAILED' } });
  assert.equal(snapshot(ctx).backend.state, 'Degraded'); assert.equal(snapshot(ctx).capabilities.query.state, 'Available');
  await send(ctx, ctx.coordinator, { ...c, provider_state: 'restarting', provider_query: { state: 'Starting', reason_code: 'SERVICE_STARTING' } });
  assert.equal(snapshot(ctx).backend.state, 'Degraded'); assert.equal(snapshot(ctx).capabilities.query.state, 'Starting');
});
await test('late and mismatched facts never publish mixed or unadmitted check results', async () => {
  const ctx = await ready('source-fencing'), before = ctx.a.readSnapshotBytes();
  const invalid = { ...ctx.completed, check_operation_id: id() };
  await rejectsCode(send(ctx, ctx.observer, invalid), 'BINDING_CONFLICT'); assert.deepEqual(ctx.a.readSnapshotBytes(), before);
  await ctx.a.retire(ctx.coordinator.admission.admission_id, ctx.host); assert.equal(snapshot(ctx).backend.state, 'Degraded'); assert.equal(snapshot(ctx).observation.state, 'Unconfirmed');
  await rejectsCode(send(ctx, ctx.coordinator, coordinatorContent()), 'OWNER_EPOCH_INVALIDATED');
});
await test('projection prepare failure preserves prior publication and snapshot revisions', async () => {
  const ctx = await ready('prepare-failure', { fault: 'prepare' }), before = ctx.a.readSnapshotBytes(), revision = ctx.a.commitRevision;
  fs.writeFileSync(ctx.arm, 'prepare'); await rejectsCode(event(ctx, { kind: 'lifecycle', state: 'Faulted' }), 'BACKEND_UNAVAILABLE');
  assert.equal(ctx.a.commitRevision, revision); assert.deepEqual(ctx.a.readSnapshotBytes(), before);
  assert.deepEqual(fs.readdirSync(path.join(ctx.loc.authority_root, 'publication-staging')), ['publication-failure.json']);
});
await test('ambiguous projection replacement verifies one complete candidate before pointer publication', async () => {
  const ctx = await ready('ambiguous-projection', { fault: 'ambiguous' }), before = snapshot(ctx); fs.writeFileSync(ctx.arm, 'ambiguous');
  await event(ctx, { kind: 'lifecycle', state: 'Faulted' }); const current = snapshot(ctx);
  assert.equal(current.backend.state, 'Faulted'); assert(current.snapshot_revision > before.snapshot_revision);
  assert.equal(hashBytes(ctx.a.readPublicationBytes()), hashBytes(fs.readFileSync(path.join(ctx.loc.authority_root, 'publication-state.json'))));
});

for (const ctx of contexts) {
  fs.writeFileSync(path.join(ctx.root, 'snapshot-trace.json'), JSON.stringify(ctx.trace, null, 2));
  try { await ctx.a.dispose(); } catch (e) { results.push({ name: 'cleanup ' + path.basename(ctx.root), status: 'FAIL', error: e.stack }); }
}
const report = { status: results.some(r => r.status === 'FAIL') ? 'FAIL' : 'PASS', selection, environment: { node: process.version },
  matrix_cases: matrixCases, contexts: contexts.length, results, not_run: ['Unity', 'MCP', 'Provider', 'real consumers', 'product performance', 'release'] };
fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2));
console.log('EVIDENCE ' + path.relative(checkout, output)); process.exitCode = report.status === 'PASS' ? 0 : 1;
