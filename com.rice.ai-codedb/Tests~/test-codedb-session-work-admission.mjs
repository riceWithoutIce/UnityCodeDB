import { fakeLifecycleAuthorityOptions, controlledLifecycleAuthorityOptions } from './fixtures/codedb-session-fake-lifecycle-clock.mjs';
// D0 source/isolated: actual new modules + authority worker, synthetic host/owners.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionAuthority } from '../Tools~/codedb-session-authority.mjs';
import { WorkAdmission, ROUTES } from '../Tools~/codedb-session-work-admission.mjs';
import { createQueryFindHost } from '../Tools~/codedb-session-query-find-owner.mjs';
import { SnapshotChannel } from '../Tools~/codedb-session-snapshot-channel.mjs';
import { projectBudget, validatePolicy, POLICY_KEYS } from '../Tools~/codedb-session-resource-budget.mjs';
import { canonical, hashBytes, locateProject, parseDocument } from '../Tools~/codedb-session-contract.mjs';

const checkout = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const base = process.env.CODEDB_WORK_ADMISSION_TEST_ROOT ?? path.join(checkout, '.artifacts/codedb/slice-d0'); fs.mkdirSync(base, { recursive: true });
const output = fs.mkdtempSync(path.join(base, 'run-'));
const fixture = JSON.parse(fs.readFileSync(path.join(checkout, '.ai/tasks/v0.3.0/cdb-v03-slice-d-preparation/D0-STATE-AND-FIXTURE.json')));
const policy = fixture.fixture_only_policy;
const binding = { control_contract_id: 'session-foundation', control_contract_version: 2, control_contract_sha256: 'b'.repeat(64),
  runtime_contract_sha256: 'c'.repeat(64), instance_id: '1'.repeat(32), generation_id: 'poc.52', activation_epoch: '2'.repeat(32), lifecycle_id: 'isolated', owner_epoch: '3'.repeat(32) };
const selection = process.argv.find(v => v.startsWith('--match='))?.slice(8) ?? null;
const results = [], contexts = [], traces = [], covered = new Set(); let count = 0;
const id = () => (++count).toString(16).padStart(32, '0'), encode = v => Buffer.from(canonical(v));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function until(check, ms = 2200) { const start = performance.now(); while (!check()) { assert(performance.now() - start < ms, 'fixture watchdog'); await delay(2); } }
const doc = c => parseDocument(c.a.readSnapshotBytes(), 'snapshot-wire');
function record(c, value) { const relative_path = `contracts/fixture/${id()}.json`, b = encode(value), p = path.join(c.loc.control_root, relative_path);
  fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b); return { relative_path, revision: 1, sha256: hashBytes(b) }; }
async function setup(name, overrides = {}) {
  const root = path.join(output, name); for (const p of ['Assets', 'Packages', 'ProjectSettings']) fs.mkdirSync(path.join(root, p), { recursive: true });
  fs.writeFileSync(path.join(root, 'Packages/manifest.json'), '{}'); fs.writeFileSync(path.join(root, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: synthetic');
  const c = { root, loc: locateProject(root), token: Object.freeze({ synthetic: id() }), executeCount: 0, authorizeCount: 0, stopCount: 0, releases: [] };
  const bootstrap = {
    async verifyExecution({ execution }) { return { project_identity: c.loc.project_identity, binding, admission: execution }; },
    async verifyProducer({ document, transport }) { return transport === c.token && { project_identity: c.loc.project_identity, binding, document }; },
    async verifyRetirement({ admissionId }) { return { project_identity: c.loc.project_identity, binding, admission_id: admissionId }; },
    async verifyInternalEvent({ event }) { return { project_identity: c.loc.project_identity, binding, event }; },
    async verifySessionEvent({ event, evidence, challenge }) { return evidence === c.token && { project_identity: c.loc.project_identity, binding, event, challenge }; }
  };
  c.a = await SessionAuthority.create({ projectRoot: root, binding, bootstrap, ...(overrides.clockOptions ?? fakeLifecycleAuthorityOptions()) });
  const p = { ...policy, ...(overrides.policy ?? {}) }; c.policy = p;
  const principal = Object.freeze({ synthetic: 'same-authenticated-principal' });
  const adapters = {
    async authenticate(x) {
      if (c.authGate) await c.authGate.promise;
      return x.credential === c.token && { project_identity: c.loc.project_identity, binding, request: x.request,
        challenge: x.challenge, principal, scopes: ROUTES, coordinator_fact_ref: c.recoveryRef ?? null };
    },
    async authenticateViewer(x) {
      if (c.authGate) await c.authGate.promise;
      return x.credential === c.token && { project_identity: c.loc.project_identity, binding, request: x.request, challenge: x.challenge, principal };
    },
    async authorize(x) { c.authorizeCount++; if (c.authorizeGate) await c.authorizeGate.promise;
      return { project_identity: c.loc.project_identity, binding, request: x.request, challenge: x.challenge, principal: x.principal,
        allowed: !c.deniedKeys?.has(x.request.operation_key), sharing_key: c.sharingKeys?.get(x.request.operation_key) ?? 'fixture.shared' }; },
    async execute(x) { c.executeCount++; if (c.executeOverride) return c.executeOverride(x);
      if (c.workGate) await c.workGate.promise;
      return { project_identity: c.loc.project_identity, binding, operation_id: x.operation_id, challenge: x.challenge,
        outcome: 'Completed', result_json: canonical({ key: x.request.operation_key }), journal_ref: null }; },
    async stop(x) { c.stopCount++; if (c.stopGate) await c.stopGate.promise;
      return { project_identity: c.loc.project_identity, binding, drain_id: x.drain_id, challenge: x.challenge, service_quiesced: true, journal_refs: [] }; },
    controlEvidence: c.token, ...(overrides.adapters ?? {})
  };
  c.adapters = adapters;
  if (overrides.queryFind) {
    c.providerMessages = [];
    const { execute, ...hostAdapters } = adapters;
    c.hostOptions = { authority: c.a,
      provider: { prepare: message => Object.freeze({ message }), subscribe: e => { c.providerEvents = e; },
        send: prepared => { c.providerMessages.push(JSON.parse(prepared.message)); } },
      providerPolicy: { maxPending: 2, maxRequestBytes: 4096, maxResponseBytes: 4096, maxPendingBytes: 16384 },
      workPolicy: p,
      businessPolicy: { maxQueryBytes: 32, maxGlobBytes: 64, maxPathBytes: 64, maxLanguageBytes: 16, maxQueryResults: 4,
        maxContextSections: 2, maxReadLines: 3, maxTextResultBytes: 256, maxSourceRefs: 2, maxResultBytes: 1024 },
      capabilities: { maxLimit: 4, languages: [], pathGlob: false, regex: false, terminalResponseIsSettlement: true },
      scope: 'fixture.scope', adapters: hostAdapters };
    c.host = createQueryFindHost(c.hostOptions);
    c.manager = c.host.admission;
  } else c.manager = new WorkAdmission({ authority: c.a, policy: p, adapters });
  contexts.push(c); return c;
}
function sessionRequest(c, role = 'MCP', recover = null, leaseMs = 950) {
  return { project_identity: c.loc.project_identity, binding: structuredClone(binding), role,
    lease_deadline: role === 'Editor' ? performance.now() + leaseMs : null,
    lease_observed_at: role === 'Editor' ? new Date().toISOString() : null, recover_drain_id: recover };
}
async function attach(c, role = 'MCP', recover = null, leaseMs = 950) {
  const result = await c.manager.attach(sessionRequest(c, role, recover, leaseMs), c.token);
  assert.equal(result.status, 'Attached', canonical(result)); return result.session;
}
function work(c, key, kind = 'query', extra = {}) {
  const payload_json = canonical({ fixture: 'input' });
  return { kind, operation_key: key, payload_json, payload_sha256: hashBytes(Buffer.from(payload_json)),
    expected_snapshot_revision: c.a.snapshotRevision, route: kind === 'query' ? 'query.find' : kind === 'observation' ? 'observation.integration' : 'mutation.install',
    scope: 'fixture.scope', deadline: performance.now() + 850, ...extra };
}
async function source(c, producer, inner) {
  const fact_json = canonical(inner), fact = { schema_version: 1, kind: 'codedb_source_fact', project_identity: c.loc.project_identity, binding,
    source_kind: producer.kind, operation_id: producer.operation, producer_epoch: producer.epoch, source_revision: ++producer.revision,
    observed_at: new Date().toISOString(), fact_json, fact_sha256: hashBytes(Buffer.from(fact_json)) };
  await c.a.acceptSource(encode(fact), c.token); return fact;
}
async function producer(c, kind = 'coordinator', operation = null) {
  const admission_id = id(); await c.a.admit({ admission_id, source_kind: kind, operation_id: operation, expected_producer_epoch: null,
    execution_ref: record(c, { admission_id }), state: 'Admitted' });
  const r = await c.a.register(encode({ schema_version: 1, kind: 'codedb_register_producer', registration_request_id: id(), admission_id,
    project_identity: c.loc.project_identity, binding, source_kind: kind, operation_id: operation, expected_producer_epoch: null }), c.token);
  return { kind, operation, epoch: r.producer_epoch, revision: 0 };
}
const coordinator = () => ({ schema_version: 1, kind: 'coordinator_fact', provider_state: 'ready', adapter_enabled: true, adapter_state: 'watching',
  provider_query: { state: 'Available', reason_code: 'SERVICE_READY' }, adapter_query: { state: 'Available', reason_code: 'SERVICE_READY' }, reason_code: 'SERVICE_READY', detail: 'Synthetic D0 owner.' });
const ref = f => Object.fromEntries(['source_kind', 'operation_id', 'producer_epoch', 'source_revision', 'fact_sha256'].map(k => [k, f[k]]));
async function internal(c, payload) { const event = { expected_commit_revision: c.a.commitRevision, observed_at: new Date().toISOString(), ...payload };
  event.record_ref = record(c, event); await c.a.applyInternalEvent(event, c.token); }
function evidence(c, label, keys = []) { traces.push({ label, usage: c.manager.resources, lifecycle: c.manager.lifecycle }); keys.forEach(k => covered.add(k)); }
function accepts(r) { assert(['Accepted', 'Joined'].includes(r.status), canonical(r)); return r.operation; }
function rejects(r, reason) { assert.equal(r.reason, reason, canonical(r)); }
async function test(name, run) {
  if (selection && !new RegExp(selection).test(name)) { results.push({ name, status: 'SKIPPED' }); return; }
  const start = performance.now();
  try { await run(); results.push({ name, status: 'PASS', elapsed_ms: performance.now() - start }); console.log('PASS ' + name); }
  catch (e) { results.push({ name, status: 'FAIL', error: e.stack }); console.error('FAIL ' + name + '\n' + e.stack); }
  fs.writeFileSync(path.join(output, 'progress.json'), JSON.stringify({ selection, results, traces }, null, 2));
}

await test('explicit coherent policy and owner ledger cannot be bypassed by double manager channel fallback or rebuild', async () => {
  for (const k of POLICY_KEYS) assert.throws(() => validatePolicy({ ...policy, [k]: 0 }), TypeError);
  for (const p of [{ ...policy, extra: 1 }, { ...policy, recoveryWindowMs: policy.drainMs }, { ...policy, maxAtomicStageRemainingMs: policy.drainMs + 1 },
    { ...policy, maxClientInflight: policy.maxProjectInflight + 1 }, { ...policy, maxRequestBytes: 65537 }]) assert.throws(() => validatePolicy(p), TypeError);
  const c = await setup('composition');
  assert.throws(() => new WorkAdmission({ authority: c.a, policy, adapters: c.adapters }), TypeError);
  assert.throws(() => new SnapshotChannel({ authority: c.a, authenticate: c.adapters.authenticateViewer,
    policy: { maxAuthentications: 2, maxViewers: 4, maxReads: 4, maxSubscriptions: 4, maxWaits: 4, maxRequestMs: 1000 } }), TypeError);
  assert.throws(() => projectBudget(c.a, { ...policy, maxReads: 5 }), TypeError);
  c.manager.close(); assert.throws(() => new WorkAdmission({ authority: c.a, policy, adapters: c.adapters }), TypeError);
  await until(() => ['ServiceStopped', 'Failed'].includes(c.manager.lifecycle.state)); evidence(c, 'owner ledger retained after close');
});
await test('two authenticated MCP sessions plus viewer and Editor share one observation and isolate waiter cancellation', async () => {
  const c = await setup('shared'), editor = await attach(c, 'Editor'), a = await attach(c), b = await attach(c);
  const bound = await c.manager.snapshotChannel.bind({ project_identity: c.loc.project_identity, binding }, c.token); assert.equal(bound.status, 'BOUND');
  c.workGate = deferred(); const request = work(c, 'observation.1', 'observation');
  const one = accepts(a.submit(request)), two = accepts(b.submit({ ...request, operation_key: 'observation.2', deadline: request.deadline - 1 }));
  assert.equal(one.description().operation_id, two.description().operation_id);
  const abort = new AbortController(), wa = one.wait({ signal: abort.signal }), wb = two.wait(); abort.abort();
  assert.equal((await wa).status, 'Cancelled'); await until(() => c.executeCount === 1);
  const first = doc(c), fast = await bound.viewer.read(); assert.deepEqual(parseDocument(fast.bytes, 'snapshot-wire'), first);
  evidence(c, 'one shared observation two clients one viewer'); c.workGate.resolve(); assert.equal((await wb).status, 'Completed');
  assert.equal(c.executeCount, 1); assert.equal(c.manager.resources.projectInflight, 0);
  bound.viewer.close(); a.detach(); b.detach(); editor.detach();
});
await test('same key replay precedes revision admission and changed payload revision scope or deadline conflicts', async () => {
  const c = await setup('idempotency'); await attach(c, 'Editor'); const m = await attach(c);
  const request = work(c, 'query.same'), original = accepts(m.submit(request)); assert.equal((await original.wait()).status, 'Completed');
  await internal(c, { kind: 'editor', service_eligibility: 'Unknown', last_lease_observed_at: null, valid_until: null });
  assert(c.a.snapshotRevision > request.expected_snapshot_revision);
  const replay = accepts(m.submit(request)); assert.equal((await replay.wait()).status, 'Completed'); assert.equal(c.executeCount, 1);
  for (const change of [{ payload_json: '{}', payload_sha256: hashBytes(Buffer.from('{}')) }, { expected_snapshot_revision: request.expected_snapshot_revision + 1 },
    { scope: 'different.scope' }, { deadline: request.deadline + 1 }]) rejects(m.submit({ ...request, ...change }), 'OPERATION_CONFLICT');
  rejects(m.submit({ ...request, operation_key: 'new.key' }), 'STALE_OPERATION'); evidence(c, 'idempotent replay not reexecution');
});
await test('shared authentication cap includes C; cancellation timeout and detach do not free unsettled callback capacity', async () => {
  const c = await setup('auth-cap'); c.authGate = deferred();
  const abort = new AbortController(), one = c.manager.attach(sessionRequest(c), c.token, { signal: abort.signal });
  const view = c.manager.snapshotChannel.bind({ project_identity: c.loc.project_identity, binding }, c.token, { timeoutMs: 15 });
  rejects(await c.manager.attach(sessionRequest(c), c.token), 'BUSY'); abort.abort(); assert.equal((await one).status, 'Cancelled');
  assert.equal((await view).status, 'DEADLINE_EXCEEDED'); assert.equal(c.manager.resources.authentications, 2);
  evidence(c, 'auth N+1 shared with snapshot', ['maxAuthentications']);
  c.authGate.resolve(); await until(() => c.manager.resources.authentications === 0); assert.equal(c.manager.resources.mcpSessions, 0); assert.equal(c.manager.resources.viewers, 0);
  rejects(await c.manager.attach({ ...sessionRequest(c), binding: { ...binding, owner_epoch: '9'.repeat(32) } }, c.token), 'OWNER_EPOCH_INVALIDATED');
  rejects(await c.manager.attach(sessionRequest(c), true), 'BINDING_CONFLICT');
});
await test('Editor MCP and snapshot count boundaries use shared project ledger and converge', async () => {
  const c = await setup('sessions');
  const editors = [await attach(c, 'Editor'), await attach(c, 'Editor')]; rejects(await c.manager.attach(sessionRequest(c, 'Editor'), c.token), 'BUSY');
  const mcps = []; for (let i = 0; i < policy.maxMcpSessions; i++) mcps.push(await attach(c)); rejects(await c.manager.attach(sessionRequest(c), c.token), 'BUSY');
  const viewers = []; for (let i = 0; i < policy.maxViewers; i++) viewers.push((await c.manager.snapshotChannel.bind({ project_identity: c.loc.project_identity, binding }, c.token)).viewer);
  const denied = await c.manager.snapshotChannel.bind({ project_identity: c.loc.project_identity, binding }, c.token); assert.equal(parseDocument(denied.bytes, 'snapshot-wire').code, 'BUSY');
  const reads = await Promise.all([...Array(5)].map(() => viewers[0].read())); assert.equal(reads.filter(r => r.metrics.rejection === 'BUSY').length, 1);
  const subs = viewers.map(v => v.subscribe()); assert.equal(parseDocument(viewers[0].subscribe().bytes, 'snapshot-wire').code, 'BUSY');
  for (const s of subs) await s.next(); const waits = subs.map(s => s.next());
  evidence(c, 'session snapshot N+1', ['maxEditorSessions', 'maxMcpSessions', 'maxViewers', 'maxReads', 'maxSubscriptions', 'maxSnapshotWaits']);
  subs.forEach(s => s.close()); assert((await Promise.all(waits)).every(r => r.status === 'CLOSED'));
  viewers.forEach(v => v.close()); mcps.forEach(s => s.detach()); editors.forEach(s => s.detach());
});
await test('separate FIFO class slots queues project and client caps retain actual unsettled execution', async () => {
  const c = await setup('queues', { policy: { ...policy, maxResultBytes: 4096 } }); await attach(c, 'Editor'); const clients = [await attach(c), await attach(c), await attach(c)]; c.workGate = deferred();
  const operations = [];
  for (let i = 0; i < 4; i++) operations.push(accepts(clients[Math.floor(i / 2)].submit(work(c, 'q.' + i, 'query', { payload_json: canonical({ i }), payload_sha256: hashBytes(encode({ i })) }))));
  rejects(clients[2].submit(work(c, 'q.extra')), 'BUSY'); rejects(clients[0].submit(work(c, 'client.extra', 'observation')), 'BUSY');
  evidence(c, 'query active2 queue2 and client2', ['maxActiveQueries', 'maxQueuedQueries', 'maxClientInflight']);
  const observations = [accepts(clients[2].submit(work(c, 'o.1', 'observation'))), accepts(clients[2].submit(work(c, 'o.2', 'observation', { scope: 'other.scope' })))];
  evidence(c, 'project6 observation active1 queue1', ['maxProjectInflight', 'maxActiveObservations', 'maxQueuedObservations']);
  await until(() => c.executeCount === 3); operations[0].cancel(); clients[0].detach();
  assert.equal(c.manager.resources.projectInflight, 6); assert.equal(c.manager.resources.mcpSessions, 3);
  c.workGate.resolve(); await until(() => c.manager.resources.projectInflight === 0); assert.equal(c.manager.resources.mcpSessions, 2);
  assert.equal((await observations[1].wait()).status, 'Completed');
});
await test('single mutation writer has independent bounded FIFO and atomic stage permissions', async () => {
  const c = await setup('mutations'); await attach(c, 'Editor'); const a = await attach(c), b = await attach(c); c.workGate = deferred();
  c.executeOverride = async x => {
    const journal_ref = record(c, { operation_id: x.operation_id });
    const stage = x.stages.begin({ stage_id: 'atomic.1', remaining_ms: 250, journal_ref }); assert.equal(stage.status, 'StageGranted');
    rejects(x.stages.begin({ stage_id: 'atomic.overlap', remaining_ms: 100, journal_ref }), 'AUTHORITY_RETIRING');
    await c.workGate.promise; assert.equal(stage.permit.complete().status, 'Completed');
    return { project_identity: c.loc.project_identity, binding, operation_id: x.operation_id, challenge: x.challenge, outcome: 'Completed', result_json: '{}', journal_ref };
  };
  const one = accepts(a.submit(work(c, 'm.1', 'mutation'))), two = accepts(b.submit(work(c, 'm.2', 'mutation')));
  rejects(b.submit(work(c, 'm.3', 'mutation')), 'BUSY'); await until(() => c.executeCount === 1);
  evidence(c, 'single writer1 queue1', ['maxActiveMutations', 'maxQueuedMutations']);
  c.workGate.resolve(); assert.equal((await one.wait()).status, 'Completed'); assert.equal((await two.wait()).status, 'Completed'); assert.equal(c.executeCount, 2);
});
await test('per operation and total work waiter caps isolate cancellation and return bounded latest result', async () => {
  const c = await setup('waiters', { policy: { ...policy, maxClientInflight: 3, maxResultBytes: 4096 } }); await attach(c, 'Editor'); const clients = [];
  for (let i = 0; i < 4; i++) clients.push(await attach(c)); c.workGate = deferred();
  const req = work(c, 'shared.a'), opsA = clients.map(s => accepts(s.submit(req))), reqB = work(c, 'shared.b', 'query', { scope: 'b' });
  const opsB = clients.map(s => accepts(s.submit(reqB))), waits = [...opsA, ...opsB].map(o => o.wait());
  rejects(await opsA[0].wait(), 'BUSY'); assert.equal(c.manager.resources.workWaiters, 8);
  const reqC = work(c, 'third', 'observation'), third = accepts(clients[0].submit(reqC)); rejects(await third.wait(), 'BUSY');
  evidence(c, 'work waiter8 per operation4', ['maxWaitersPerOperation', 'maxTotalWorkWaiters']);
  opsA[0].cancel(); c.workGate.resolve(); const all = await Promise.all(waits); assert.equal(all.filter(x => x.status === 'Cancelled').length, 1);
  assert.equal(c.manager.resources.workWaiters, 0);
});
await test('key request result retained count and byte limits preserve terminal replay fences', async () => {
  const c = await setup('bytes', { policy: { ...policy, maxRetainedOperations: 2 } }); await attach(c, 'Editor'); const m = await attach(c);
  const tooKey = work(c, 'a'.repeat(257)); rejects(m.submit(tooKey), 'KEY_TOO_LARGE'); covered.add('maxOperationKeyBytes');
  const huge = canonical('x'.repeat(policy.maxRequestBytes)); rejects(m.submit(work(c, 'huge', 'query', { payload_json: huge, payload_sha256: hashBytes(Buffer.from(huge)) })), 'REQUEST_TOO_LARGE'); covered.add('maxRequestBytes');
  for (const key of ['one', 'two']) { const op = accepts(m.submit(work(c, key))); assert.equal((await op.wait()).status, 'Completed'); }
  rejects(m.submit(work(c, 'three')), 'BUSY'); evidence(c, 'retained operations2+1', ['maxRetainedOperations']);
  const b = await setup('retained-bytes'); await attach(b, 'Editor'); const bm = await attach(b);
  for (let i = 0; i < 3; i++) assert.equal((await accepts(bm.submit(work(b, 'key.' + i))).wait()).status, 'Completed');
  rejects(bm.submit(work(b, 'key.3')), 'BUSY'); evidence(b, 'retained bytes reserved next result refuses', ['maxRetainedBytes']);
  const r = await setup('result-bytes'); await attach(r, 'Editor'); const rm = await attach(r);
  r.executeOverride = x => ({ project_identity: r.loc.project_identity, binding, operation_id: x.operation_id, challenge: x.challenge,
    outcome: 'Completed', result_json: canonical('x'.repeat(policy.maxResultBytes)), journal_ref: null });
  assert.equal((await accepts(rm.submit(work(r, 'oversize.result'))).wait()).reason, 'INVALID_EXECUTION_RECEIPT'); covered.add('maxResultBytes');
});
await test('original queued and execution deadlines never restart; timeout retains unsettled execution and detached client', async () => {
  const c = await setup('deadline'); await attach(c, 'Editor'); const m = await attach(c); c.workGate = deferred();
  const request = work(c, 'deadline.1', 'query', { deadline: performance.now() + 55 }), op = accepts(m.submit(request));
  await until(() => c.executeCount === 1); const waiting = op.wait(); await delay(75); assert(['DeadlineExceeded', 'Failed'].includes((await waiting).status));
  assert.equal(c.manager.resources.projectInflight, 1); m.detach(); assert.equal(c.manager.resources.mcpSessions, 1);
  evidence(c, 'timeout keeps unsettled project and client'); c.workGate.resolve(); await until(() => c.manager.resources.projectInflight === 0); assert.equal(c.manager.resources.mcpSessions, 0);
  const session = await attach(c); rejects(session.submit(work(c, 'over-budget', 'query', { deadline: performance.now() + 1001 })), 'STALE_OPERATION');
  covered.add('maxRequestMs');
});
await test('Editor offline closes new work while viewer reads; same binding explicit fresh reauthentication recovers Degraded', async () => {
  const c = await setup('recovery'), ed = await attach(c, 'Editor'), m = await attach(c);
  const bound = await c.manager.snapshotChannel.bind({ project_identity: c.loc.project_identity, binding }, c.token);
  ed.detach(); const d = c.manager.lifecycle.drain; assert.equal(c.manager.lifecycle.state, 'EditorDrainRecoverable');
  rejects(m.submit(work(c, 'offline')), 'EDITOR_OFFLINE'); await until(() => doc(c).editor.service_eligibility === 'Offline');
  assert.equal(parseDocument((await bound.viewer.read()).bytes, 'snapshot-wire').backend.state, 'Draining');
  const noRecovery = await c.manager.attach(sessionRequest(c, 'Editor'), c.token); rejects(noRecovery, 'AUTHORITY_RETIRING');
  const recovered = await attach(c, 'Editor', d.id); assert.equal(c.manager.lifecycle.state, 'Serving'); assert.equal(doc(c).backend.state, 'Degraded');
  assert.notEqual(doc(c).backend.state, 'Starting'); assert.equal(c.manager.lifecycle.drain, null);
  recovered.detach(); assert.notEqual(c.manager.lifecycle.drain.id, d.id); evidence(c, 'recover original window then actual new loss', ['recoveryWindowMs']); bound.viewer.close();
});
await test('recovery current Coordinator cannot use predrain cache and never revives old Ready or preflight', async () => {
  const c = await setup('fresh-recovery'), cp = await producer(c), initialFact = await source(c, cp, coordinator());
  const ed = await attach(c, 'Editor'), observer = await producer(c, 'observation');
  const check = id(), deadline_at = new Date(Date.now() + 800).toISOString(); await internal(c, { kind: 'refresh', state: 'Queued', operation_id: check, deadline_at, failure_code: null });
  await source(c, observer, { schema_version: 1, kind: 'observation_fact', check_operation_id: check, phase: 'Running', evidence: null, reason_code: 'CHECK_RUNNING', detail: 'synthetic' });
  await source(c, observer, { schema_version: 1, kind: 'observation_fact', check_operation_id: check, phase: 'Completed', evidence: { evidence_id: id(), observed_at: new Date().toISOString(),
    prerequisite: 'Passed', installed: 'Passed', configured: 'Passed', mcp_available: 'Passed', coordinator_fact_ref: ref(initialFact) }, reason_code: 'EVIDENCE_CONFIRMED', detail: 'synthetic' });
  assert.equal(doc(c).observation.state, 'Ready');
  const operation = id(), owner = await producer(c, 'operation', operation), untilAt = new Date(Date.now() + 750).toISOString();
  await internal(c, { kind: 'operation', action: 'install', operation_id: operation, deadline_at: untilAt });
  await source(c, owner, { schema_version: 1, kind: 'operation_fact', action: 'install', phase: 'Preflight', preflight: {
    state: 'Allowed', observed_at: new Date().toISOString(), valid_until: untilAt, reason_code: 'PREFLIGHT_ALLOWED' },
    journal_ref: record(c, { operation }), reason_code: 'PREFLIGHT_ALLOWED', detail: 'Synthetic original preflight.' });
  assert.equal(doc(c).capabilities.install.state, 'Available'); const before = doc(c);
  ed.detach(); await until(() => doc(c).backend.state === 'Draining'); const d = c.manager.lifecycle.drain;
  const fresh = await source(c, cp, coordinator()); c.recoveryRef = ref(fresh);
  await attach(c, 'Editor', d.id); const after = doc(c);
  assert.equal(after.backend.state, 'Running'); assert.equal(after.observation.state, 'Unconfirmed');
  assert.equal(after.observation.accepted_evidence_observed_at, before.observation.accepted_evidence_observed_at);
  assert.equal(after.capabilities.install.state, 'Blocked'); assert.equal(after.capabilities.install.reason, 'CURRENT_SERVICE_INELIGIBLE');
  assert.equal(after.observation.result_revision, before.observation.result_revision); evidence(c, 'fresh current source recovers without old Ready/preflight');
  const old = await setup('stale-recovery'), op = await producer(old), cached = await source(old, op, coordinator()), oldEditor = await attach(old, 'Editor');
  oldEditor.detach(); await until(() => doc(old).backend.state === 'Draining'); old.recoveryRef = ref(cached);
  rejects(await old.manager.attach(sessionRequest(old, 'Editor', old.manager.lifecycle.drain.id), old.token), 'BACKEND_UNAVAILABLE');
  evidence(old, 'stale Coordinator ref rejected');
});
await test('recovery window boundary explicit retirement terminal priority and original drain timeout are bounded', async () => {
  const c = await setup('window'), ed = await attach(c, 'Editor'); c.stopGate = deferred(); ed.detach(); const d = c.manager.lifecycle.drain;
  await delay(policy.recoveryWindowMs + 25); rejects(await c.manager.attach(sessionRequest(c, 'Editor', d.id), c.token), 'AUTHORITY_RETIRING');
  assert.equal(c.manager.lifecycle.drain.deadline, d.deadline); assert.equal(c.manager.lifecycle.state, 'Finalizing');
  await until(() => c.manager.lifecycle.state === 'Failed'); assert.equal(c.manager.lifecycle.failure, 'DRAIN_TIMEOUT'); assert.equal(c.manager.lifecycle.stopPending, true);
  evidence(c, 'drain deadline original and late stop held', ['drainMs']); c.stopGate.resolve(); await until(() => !c.manager.lifecycle.stopPending);
  const e = await setup('explicit'), editor = await attach(e, 'Editor'); e.manager.retire(); rejects(await e.manager.attach(sessionRequest(e, 'Editor'), e.token), 'AUTHORITY_RETIRING');
  await until(() => ['ServiceStopped', 'Failed'].includes(e.manager.lifecycle.state)); editor.detach(); await delay(10); assert.notEqual(doc(e).backend.state, 'Draining');
});
await test('drain allows only original current mutation stage and never admits another side effect', async () => {
  const c = await setup('stage-drain'), ed = await attach(c, 'Editor'), m = await attach(c); const gate = deferred(); c.releases.push(gate.resolve);
  let permit, nextRejected;
  c.executeOverride = async x => {
    const journal_ref = record(c, { operation: x.operation_id });
    rejects(x.stages.begin({ stage_id: 'too-long', remaining_ms: 301, journal_ref }), 'INCOMPATIBLE_SCHEMA');
    const first = x.stages.begin({ stage_id: 'stage.1', remaining_ms: 300, journal_ref }); assert.equal(first.status, 'StageGranted'); permit = first.permit;
    await gate.promise; assert.equal(permit.complete().status, 'Completed');
    nextRejected = x.stages.begin({ stage_id: 'stage.2', remaining_ms: 100, journal_ref });
    return { project_identity: c.loc.project_identity, binding, operation_id: x.operation_id, challenge: x.challenge, outcome: 'Completed', result_json: '{}', journal_ref };
  };
  const op = accepts(m.submit(work(c, 'stage.work', 'mutation'))); await until(() => permit); ed.detach();
  assert(permit.valid()); gate.resolve(); await until(() => nextRejected); rejects(nextRejected, 'AUTHORITY_RETIRING');
  assert.equal(c.manager.resources.projectInflight, 0); rejects(await op.wait(), 'EDITOR_OFFLINE'); evidence(c, 'atomic stage300+1 and no next stage', ['maxAtomicStageRemainingMs']);
});

await test('each shared caller receives independent business authorization including terminal replay', async () => {
  const c = await setup('per-caller'); await attach(c, 'Editor'); const a = await attach(c), b = await attach(c);
  c.workGate = deferred(); c.deniedKeys = new Set(['denied']);
  const first = work(c, 'allowed'), one = accepts(a.submit(first)), denied = accepts(b.submit({ ...first, operation_key: 'denied' }));
  rejects(await denied.wait(), 'PERMISSION_DENIED'); await until(() => c.executeCount === 1);
  c.workGate.resolve(); assert.equal((await one.wait()).status, 'Completed'); assert.equal(c.executeCount, 1);
  c.deniedKeys.add('allowed'); rejects(await accepts(b.submit(first)).wait(), 'PERMISSION_DENIED');
  evidence(c, 'per caller authorization cannot borrow flight result');
});
await test('never settled business authorization retains shared auth project and detached session until actual settlement', async () => {
  const c = await setup('stalled-business-auth', { policy: { ...policy, maxResultBytes: 4096 } }); await attach(c, 'Editor'); const m = await attach(c); c.authorizeGate = deferred();
  const one = accepts(m.submit(work(c, 'auth.a', 'query', { deadline: performance.now() + 50 }))),
    two = accepts(m.submit(work(c, 'auth.b', 'query', { scope: 'b', deadline: performance.now() + 50 })));
  await until(() => c.manager.resources.authentications === 2); await delay(70);
  assert.equal(c.executeCount, 0); assert.equal(c.manager.resources.projectInflight, 2); one.cancel(); two.cancel(); m.detach();
  assert.equal(c.manager.resources.mcpSessions, 1); assert.equal(c.manager.resources.authentications, 2);
  const blocked = await c.manager.snapshotChannel.bind({ project_identity: c.loc.project_identity, binding }, c.token);
  assert.equal(parseDocument(blocked.bytes, 'snapshot-wire').code, 'BUSY');
  c.authorizeGate.resolve(); await until(() => c.manager.resources.authentications === 0 && c.manager.resources.projectInflight === 0);
  assert.equal(c.manager.resources.mcpSessions, 0); assert.equal(c.executeCount, 0); evidence(c, 'stalled auth stays bounded through timeout and disconnect');
});
await test('exact key256 request65536 result65536 and retained262144 byte boundaries are enforced', async () => {
  const c = await setup('exact-bytes'); await attach(c, 'Editor'); const m = await attach(c);
  c.executeOverride = x => ({ project_identity: c.loc.project_identity, binding, operation_id: x.operation_id, challenge: x.challenge,
    outcome: 'Completed', result_json: canonical({ value: 'r'.repeat(65524) }), journal_ref: null });
  for (const start of ['a', 'b']) {
    const request = work(c, start.repeat(256)), empty = { ...request, payload_json: '{"value":""}' };
    const fill = policy.maxRequestBytes - Buffer.byteLength(canonical(empty));
    request.payload_json = canonical({ value: 'p'.repeat(fill) }); request.payload_sha256 = hashBytes(Buffer.from(request.payload_json));
    assert.equal(Buffer.byteLength(canonical(request)), 65536); const op = accepts(m.submit(request)), result = await op.wait();
    assert.equal(result.status, 'Completed'); assert.equal(Buffer.byteLength(result.result_json), 65536);
  }
  assert.equal(c.manager.resources.retainedBytes, 262144); rejects(m.submit(work(c, 'next.byte')), 'BUSY');
  evidence(c, 'exact encoded byte boundaries', ['maxOperationKeyBytes', 'maxRequestBytes', 'maxResultBytes', 'maxRetainedBytes']);
});
await test('default sixteen retained keys plus one refuse without deleting terminal fences', async () => {
  const c = await setup('retained16', { policy: { ...policy, maxResultBytes: 4096 } }); await attach(c, 'Editor'); const m = await attach(c);
  const originals = [];
  for (let n = 0; n < 16; n++) { const request = work(c, 'retained.' + n); originals.push(request); assert.equal((await accepts(m.submit(request)).wait()).status, 'Completed'); }
  assert.equal(c.manager.resources.retainedOperations, 16); rejects(m.submit(work(c, 'retained.16')), 'BUSY');
  assert.equal((await accepts(m.submit(originals[0])).wait()).status, 'Completed'); assert.equal(c.executeCount, 16);
  evidence(c, 'sixteen retained keys plus one', ['maxRetainedOperations']);
});
await test('queued work expires at original admission deadline and is never executed after queue release', async () => {
  const c = await setup('queued-deadline', { policy: { ...policy, maxResultBytes: 4096 } }); await attach(c, 'Editor'); const a = await attach(c), b = await attach(c); c.workGate = deferred();
  accepts(a.submit(work(c, 'running.a'))); accepts(a.submit(work(c, 'running.b', 'query', { scope: 'b' })));
  const request = work(c, 'queued', 'query', { scope: 'c', deadline: performance.now() + 40 }), op = accepts(b.submit(request));
  await delay(65); assert.equal(c.executeCount, 2); assert.equal(op.description().original_deadline, request.deadline);
  assert.equal(op.description().state, 'Failed'); assert.equal(c.manager.resources.queuedQueries, 0);
  c.workGate.resolve(); await until(() => c.manager.resources.projectInflight === 0); assert.equal(c.executeCount, 2);
  evidence(c, 'queue does not restart original budget');
});
await test('original admitted read-only query can finish inside drain but new query and MCP recovery stay forbidden', async () => {
  const c = await setup('query-drain'), ed = await attach(c, 'Editor'), m = await attach(c); c.workGate = deferred();
  const op = accepts(m.submit(work(c, 'already.query'))); await until(() => c.executeCount === 1); const result = op.wait();
  ed.detach(); const d = c.manager.lifecycle.drain; rejects(m.submit(work(c, 'new.query')), 'EDITOR_OFFLINE');
  c.workGate.resolve(); assert.equal((await result).status, 'Completed'); assert.deepEqual(op.description().lifecycle_constraint, { source_drain_id: d.id, proof: d.deadline }); assert.equal(Object.hasOwn(op.description(), 'effective_deadline'), false);
  const wrong = { ...sessionRequest(c), recover_drain_id: d.id }; rejects(await m.heartbeat(wrong, c.token), 'INCOMPATIBLE_SCHEMA');
  evidence(c, 'admitted query bounded delivery during drain');
});
await test('heartbeat same lease cannot extend original qualification and last Editor alone controls drain', async () => {
  const c = await setup('lease-original'), request = sessionRequest(c, 'Editor', null, 120), result = await c.manager.attach(request, c.token);
  assert.equal(result.status, 'Attached'); const heartbeat = await result.session.heartbeat({ ...request, lease_deadline: performance.now() + 500 }, c.token);
  assert.equal(heartbeat.status, 'Completed'); await until(() => c.manager.lifecycle.state === 'EditorDrainRecoverable', 500);
  const d = c.manager.lifecycle.drain; await delay(5); assert.equal(c.manager.lifecycle.drain.deadline, d.deadline);
  evidence(c, 'same heartbeat never renews original evidence');
});
await test('joined caller retains its earlier original deadline without shortening shared execution', async () => {
  const c = await setup('joined-deadline'); await attach(c, 'Editor'); const a = await attach(c), b = await attach(c); c.workGate = deferred();
  const original = work(c, 'original'), one = accepts(a.submit(original)); await until(() => c.executeCount === 1);
  const joined = { ...original, operation_key: 'earlier.waiter', deadline: performance.now() + 40 }, two = accepts(b.submit(joined));
  const result = await Promise.race([two.wait(), delay(120).then(() => ({ status: 'Stalled' }))]);
  assert.equal(result.status, 'DeadlineExceeded'); assert.equal(c.manager.resources.projectInflight, 1);
  assert.equal(one.description().original_deadline, original.deadline); c.workGate.resolve(); assert.equal((await one.wait()).status, 'Completed');
  evidence(c, 'joined caller original deadline isolated from shared flight');
});

await test('query find integrated host shares one fake Provider dispatch across separately authorized memberships', async () => {
  const c = await setup('query-find-host', { queryFind: true }); await attach(c, 'Editor');
  assert.throws(() => createQueryFindHost(c.hostOptions), /already claimed/);
  const a = await attach(c), b = await attach(c);
  const payload_json = canonical({ query: 'q', path_glob: null, limit: 1, language: null, regex: false });
  const request = work(c, 'query.host.a', 'query', { payload_json, payload_sha256: hashBytes(Buffer.from(payload_json)) });
  const one = accepts(a.submit(request)), two = accepts(b.submit({ ...request, operation_key: 'query.host.b' }));
  const result = two.wait(); await until(() => c.providerMessages.length === 1);
  assert.equal(c.manager.resources.projectInflight, 1); one.cancel();
  c.providerEvents.terminal({ request_id: c.providerMessages[0].request_id, text: 'real-shaped synthetic hit', outcome: 'Completed' });
  const received = await result; assert.equal(received.status, 'Completed');
  assert.equal(JSON.parse(received.result_json).completeness, 'Unknown');
  assert.equal(c.providerMessages.length, 1); assert.equal(c.host.resources.pending, 0);
  assert(c.authorizeCount >= 3, 'independent authorizations and delivery');
  c.host.close(); await c.host.quiesced; assert.equal(c.host.resources.processExited, false);
  c.providerEvents.processExited({ code: 0, signal: null }); await c.host.processExited;
});

await test('query find timeout and communication loss retain actual host admission until held process exits', async () => {
  const c = await setup('query-find-timeout', { queryFind: true }); await attach(c, 'Editor'); const m = await attach(c);
  const payload_json = canonical({ query: 'q', path_glob: null, limit: 1, language: null, regex: false });
  const op = accepts(m.submit(work(c, 'query.timeout', 'query', { payload_json, payload_sha256: hashBytes(Buffer.from(payload_json)), deadline: performance.now() + 65 })));
  await until(() => c.providerMessages.length === 1); c.providerEvents.communicationLost();
  const result = await op.wait(); assert(['DeadlineExceeded', 'Failed'].includes(result.status));
  assert.equal(c.manager.resources.projectInflight, 1); assert.equal(c.host.resources.pending, 1);
  c.host.close(); assert.equal(c.manager.resources.projectInflight, 1);
  c.providerEvents.processExited({ code: 1, signal: null });
  await until(() => c.manager.resources.projectInflight === 0); await c.host.quiesced;
  assert.equal(c.host.resources.retainedBytes, 0); assert.equal((await op.wait()).status, 'Closed');
});

await test('different authorization sharing keys never execute or deliver another membership scope', async () => {
  const c = await setup('sharing-keys'); await attach(c, 'Editor'); const a = await attach(c), b = await attach(c);
  c.workGate = deferred(); c.sharingKeys = new Map([['share.a', 'visibility.a'], ['share.b', 'visibility.b']]);
  let execution;
  c.executeOverride = async x => { execution = x; await c.workGate.promise; return {
    project_identity: c.loc.project_identity, binding, operation_id: x.operation_id, challenge: x.challenge,
    outcome: 'Completed', result_json: canonical({ shared: true }), journal_ref: null }; };
  const request = work(c, 'share.a'), one = accepts(a.submit(request)); await until(() => c.executeCount === 1);
  const other = accepts(b.submit({ ...request, operation_key: 'share.b' }));
  rejects(await other.wait(), 'PERMISSION_DENIED');
  assert.deepEqual(execution.principal, { sharing_key: 'visibility.a' });
  assert.equal(execution.scope, request.scope); assert.equal(c.executeCount, 1);
  c.workGate.resolve(); assert.equal((await one.wait()).status, 'Completed');
  rejects(await accepts(b.submit({ ...request, operation_key: 'share.b' })).wait(), 'PERMISSION_DENIED');
});

await test('revocation between execution authorization and result delivery rejects success including same handle replay', async () => {
  const c = await setup('delivery-revocation'); await attach(c, 'Editor'); const m = await attach(c); c.workGate = deferred();
  const op = accepts(m.submit(work(c, 'revoke'))); await until(() => c.executeCount === 1); const pending = op.wait();
  c.deniedKeys = new Set(['revoke']); c.workGate.resolve(); rejects(await pending, 'PERMISSION_DENIED');
  rejects(await op.wait(), 'PERMISSION_DENIED');
  m.detach(); assert.equal(op.cancel().status, 'Closed');
});

await test('lifecycle proof stays separate from business cutoff and old flights retain one constraint across recovery', async () => {
  const controlled = controlledLifecycleAuthorityOptions();
  const c = await setup('clock-separation', { clockOptions: controlled.options });
  const ed = await attach(c, 'Editor'), m = await attach(c); c.workGate = deferred();
  const request = work(c, 'old.flight'), old = accepts(m.submit(request));
  await until(() => c.executeCount === 1); ed.detach(); const first = c.manager.lifecycle.drain;
  assert.equal(old.description().original_deadline, request.deadline);
  assert.deepEqual(old.description().lifecycle_constraint, { source_drain_id: first.id, proof: first.deadline });
  assert(BigInt(first.deadline.deadline_ticks) > 1000000000000000n);
  assert.equal(Object.hasOwn(old.description(), 'effective_deadline'), false);
  const recovered = await attach(c, 'Editor', first.id); recovered.detach(); const second = c.manager.lifecycle.drain;
  assert.notEqual(first.id, second.id);
  assert.equal(old.description().lifecycle_constraint.source_drain_id, first.id, 'equal cutoff does not add or replace history');
  await attach(c, 'Editor', second.id);
  controlled.setTicks(BigInt(first.deadline.deadline_ticks));
  const waiting = old.wait(); c.workGate.resolve(); const settled = await waiting;
  assert.equal(settled.status, 'Failed'); assert.equal(settled.reason, 'DRAIN_TIMEOUT');
  await until(() => c.manager.resources.projectInflight === 0);
  assert.equal(c.manager.lifecycle.state, 'Serving', 'expired old flight cannot retire recovered service');
  const fresh = accepts(m.submit(work(c, 'fresh.flight')));
  assert.equal(fresh.description().lifecycle_constraint, null);
  assert.equal((await fresh.wait()).status, 'Completed');
  assert.equal(old.description().original_deadline, request.deadline);
});

await test('completed query replay and original handle both retain the drain proof after recovery', async () => {
  for (const mode of ['expired', 'clock-failed']) {
    const controlled = controlledLifecycleAuthorityOptions();
    const c = await setup('terminal-proof-' + mode, { clockOptions: controlled.options });
    const ed = await attach(c, 'Editor'), m = await attach(c); c.workGate = deferred();
    const request = work(c, 'terminal.replay'), op = accepts(m.submit(request));
    await until(() => c.executeCount === 1); const waiting = op.wait(); ed.detach();
    const drain = c.manager.lifecycle.drain; c.workGate.resolve();
    assert.equal((await waiting).status, 'Completed'); await until(() => c.manager.resources.projectInflight === 0);
    await attach(c, 'Editor', drain.id);
    assert.equal((await accepts(m.submit(request)).wait()).status, 'Completed');
    controlled.setTicks(mode === 'expired' ? BigInt(drain.deadline.deadline_ticks) : 999999999999999n);
    rejects(await op.wait(), 'EDITOR_OFFLINE');
    rejects(await accepts(m.submit(request)).wait(), 'EDITOR_OFFLINE');
    assert.equal(op.description().state, 'Completed', 'delivery denial does not rewrite terminal history');
    assert.deepEqual(op.description().lifecycle_constraint, { source_drain_id: drain.id, proof: drain.deadline });
    assert.equal(c.executeCount, 1, 'replay never reexecutes');
  }
});

await test('missing lifecycle clock fails without fabricated proof or freeing unsettled execution', async () => {
  const c = await setup('clock-unavailable', { clockOptions: {} });
  const ed = await attach(c, 'Editor'), m = await attach(c); c.workGate = deferred();
  const request = work(c, 'clock.failure'), op = accepts(m.submit(request));
  await until(() => c.executeCount === 1); ed.detach();
  assert.equal(c.manager.lifecycle.state, 'Failed'); assert.equal(c.manager.lifecycle.failure, 'CLOCK_UNAVAILABLE');
  assert.equal(c.manager.lifecycle.drain, null); assert.equal(op.description().lifecycle_constraint, null);
  assert.equal(op.description().reason, 'CLOCK_UNAVAILABLE'); assert.equal(op.description().original_deadline, request.deadline);
  assert.equal(c.manager.resources.projectInflight, 1);
  c.workGate.resolve(); await until(() => c.manager.resources.projectInflight === 0);
  assert.equal(op.description().reason, 'CLOCK_UNAVAILABLE', 'late success cannot rewrite established failure');
});

await test('missing malformed and changed authorization sharing keys fail closed without legacy defaults', async () => {
  for (const sharing_key of [undefined, '', 'bad key', 'x'.repeat(129)]) {
    const c = await setup('missing-key-' + id(), { adapters: { async authorize(x) {
      return { project_identity: c.loc.project_identity, binding, request: x.request, principal: x.principal,
        challenge: x.challenge, allowed: true, ...(sharing_key === undefined ? {} : { sharing_key }) };
    } } });
    await attach(c, 'Editor'); const m = await attach(c), op = accepts(m.submit(work(c, 'invalid.key')));
    rejects(await op.wait(), 'PERMISSION_DENIED'); assert.equal(c.executeCount, 0);
  }
});

for (const c of contexts) {
  c.providerEvents?.processExited({ code: 0, signal: null });
  for (const key of ['authGate', 'authorizeGate', 'workGate', 'stopGate']) c[key]?.resolve(); for (const release of c.releases) release();
  c.manager.close();
}
await delay(650);
const cleanup = [];
for (const c of contexts) {
  try { await c.a.dispose(); cleanup.push({ root: c.root, status: 'PASS' }); }
  catch (e) { cleanup.push({ name: 'fixture cleanup', status: 'FAIL', root: c.root, manager: c.manager.resources, error: e.stack }); }
}
fs.writeFileSync(path.join(output, 'policy-coverage.json'), JSON.stringify({ fixture: policy, fields: POLICY_KEYS.length, covered: [...covered].sort(), missing: POLICY_KEYS.filter(k => !covered.has(k)), traces }, null, 2));
fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ evidence: 'D0_SOURCE_ISOLATED_ONLY', selection, environment: { node: process.version, platform: process.platform, arch: process.arch }, results, cleanup }, null, 2));
console.log(JSON.stringify({ output, passed: results.filter(r => r.status === 'PASS').length, failed: results.filter(r => r.status === 'FAIL'), skipped: results.filter(r => r.status === 'SKIPPED').length, cleanup, missing_policy: POLICY_KEYS.filter(k => !covered.has(k)) }, null, 2));
if (results.some(r => r.status === 'FAIL') || cleanup.some(r => r.status === 'FAIL')) process.exitCode = 1;
