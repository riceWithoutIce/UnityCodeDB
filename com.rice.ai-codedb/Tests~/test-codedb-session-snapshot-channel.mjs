// Source/isolated only. Synthetic authenticated host; actual authority worker IO.
// Never starts Unity, Provider, MCP, transport or a real consumer.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionAuthority } from '../Tools~/codedb-session-authority.mjs';
import { SnapshotChannel } from '../Tools~/codedb-session-snapshot-channel.mjs';
import { locateProject, parseDocument, hashBytes, WIRE_LIMIT } from '../Tools~/codedb-session-contract.mjs';

const checkout = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const base = path.join(checkout, '.artifacts/codedb/slice-c'); fs.mkdirSync(base, { recursive: true });
const output = fs.mkdtempSync(path.join(base, 'run-'));
const selection = process.argv.find(v => v.startsWith('--match='))?.slice(8) ?? null;
const policy = Object.freeze({ maxAuthentications: 2, maxViewers: 4, maxReads: 4,
  maxSubscriptions: 4, maxWaits: 4, maxRequestMs: 1000 });
const binding = { control_contract_id: 'session-foundation', control_contract_version: 2, control_contract_sha256: 'b'.repeat(64),
  runtime_contract_sha256: 'c'.repeat(64), instance_id: '1'.repeat(32), generation_id: 'poc.52',
  activation_epoch: '2'.repeat(32), lifecycle_id: 'isolated', owner_epoch: '3'.repeat(32) };
const results = [], contexts = [], channels = [], samples = [], scenarios = [];
let counter = 0;
const id = () => (++counter).toString(16).padStart(32, '0');
const encode = v => Buffer.from(JSON.stringify(v)), time = () => new Date().toISOString();
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const receipt = ({ request, challenge, project_identity, binding }) => ({ request, challenge, project_identity, binding, principal: Object.freeze({ synthetic: true }) });
const req = c => ({ project_identity: c.loc.project_identity, binding: structuredClone(binding) });
function response(r, code) {
  assert.equal(r.status, 'RESPONSE'); const doc = parseDocument(r.bytes, 'snapshot-wire');
  assert.equal(r.metrics.bytes, r.bytes.byteLength); assert.equal(r.metrics.queue_wait_ms, 0); assert.equal(r.metrics.external_work, false);
  assert(r.metrics.response_sent >= r.metrics.request_received);
  if (code) { assert.equal(doc.kind, 'codedb_error'); assert.equal(doc.code, code); assert.equal(r.metrics.rejection, code); }
  else { assert.equal(doc.kind, 'codedb_snapshot'); assert.equal(r.metrics.snapshot_revision, doc.snapshot_revision); }
  return doc;
}
async function eventually(check, budget = 2000) {
  const start = performance.now(); while (!check()) { assert(performance.now() - start < budget, 'fixture watchdog'); await delay(2); }
}
function record(c, value) {
  const relative_path = `contracts/fixture/records/${id()}.json`, bytes = encode(value);
  fs.mkdirSync(path.dirname(path.join(c.loc.control_root, relative_path)), { recursive: true });
  fs.writeFileSync(path.join(c.loc.control_root, relative_path), bytes);
  return { relative_path, revision: 1, sha256: hashBytes(bytes) };
}
async function setup(name, fault = null, receiptShape = null) {
  const root = path.join(output, name);
  for (const p of ['Assets', 'Packages', 'ProjectSettings']) fs.mkdirSync(path.join(root, p), { recursive: true });
  fs.writeFileSync(path.join(root, 'Packages/manifest.json'), '{}');
  fs.writeFileSync(path.join(root, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: synthetic');
  const c = { root, loc: locateProject(root), token: Object.freeze({ synthetic: id() }), calls: 0 };
  const bootstrap = {
    async verifyExecution({ execution }) { c.calls++; return { project_identity: c.loc.project_identity, binding, admission: execution }; },
    async verifyProducer({ document, transport }) { c.calls++; return transport === c.token && { project_identity: c.loc.project_identity, binding, document }; },
    async verifyRetirement({ admissionId }) { c.calls++; return { project_identity: c.loc.project_identity, binding, admission_id: admissionId }; },
    async verifyInternalEvent({ event, evidence }) {
      c.calls++; if (c.slowHost) await c.slowHost;
      return evidence === c.token && { project_identity: c.loc.project_identity, binding, event };
    }
  };
  let ioModule;
  c.gate = new Int32Array(new SharedArrayBuffer(12));
  if (fault) {
    ioModule = path.join(root, 'io-fixture.mjs');
    fs.writeFileSync(ioModule, `import {workerData} from 'node:worker_threads';
import {setTimeout as delay} from 'node:timers/promises';
const gate=new Int32Array(workerData.cGate), mode=${JSON.stringify(fault)};
export function createIO(fs){return {...fs,
async open(p,...args){const h=await fs.open(p,...args);if(String(p).endsWith('.tmp')&&Atomics.load(gate,0)&&mode==='prepare')h.writeFile=async()=>{throw new Error('fixture prepare failure');};return h;},
async rename(a,b){if(Atomics.load(gate,0)&&['slow','late'].includes(mode)){Atomics.store(gate,1,1);while(!Atomics.load(gate,2))await delay(2);}await fs.rename(a,b);
if(Atomics.load(gate,0)&&['ambiguous','corrupt'].includes(mode)){if(mode==='corrupt')await fs.writeFile(b,'corrupt');throw new Error('fixture replacement receipt loss');}}
};}`);
  }
  const workerFactory = (url, options) => {
    const worker = new Worker(url, { ...options, workerData: { ...options.workerData,
      ...(ioModule ? { ioModule: pathToFileURL(ioModule).href, cGate: c.gate.buffer } : {}) } });
    c.worker = worker;
    if (receiptShape) {
      // Synthetic receipt boundary only: cannot arise from the real publisher.
      const on = worker.on.bind(worker);
      worker.on = (name, listener) => on(name, name === 'message' ? message => {
        if (!message.error && !message.notice) {
          if (receiptShape === 'empty') { message.snapshot = null; message.snapshot_revision = null; }
          else if (receiptShape === 'oversize') message.snapshot = Buffer.alloc(WIRE_LIMIT + 1, 32);
        }
        listener(message);
      } : listener);
    }
    return worker;
  };
  c.a = await SessionAuthority.create({ projectRoot: root, binding, bootstrap, workerFactory }); contexts.push(c); return c;
}
function channel(c, options = {}) {
  const ch = new SnapshotChannel({ authority: c.a, authenticate: x => x.credential === c.token && receipt(x), policy, ...options }); channels.push(ch); return ch;
}
async function viewer(c, ch) { const r = await ch.bind(req(c), c.token); assert.equal(r.status, 'BOUND'); return r.viewer; }
async function event(c, payload, budget) {
  const value = { expected_commit_revision: c.a.commitRevision, observed_at: time(), ...payload };
  value.record_ref = record(c, value); return c.a.applyInternalEvent(value, c.token, budget);
}
async function admission(c) {
  const admission_id = id(), value = { admission_id, source_kind: 'coordinator', operation_id: null, expected_producer_epoch: null,
    execution_ref: record(c, { admission_id, revision: 1 }), state: 'Admitted' };
  await c.a.admit(value); return value;
}
async function test(name, work) {
  if (selection && !new RegExp(selection).test(name)) { results.push({ name, status: 'SKIPPED' }); return; }
  const start = performance.now();
  try { await work(); results.push({ name, status: 'PASS', elapsed_ms: performance.now() - start }); console.log('PASS ' + name); }
  catch (e) { results.push({ name, status: 'FAIL', error: e.stack }); console.error('FAIL ' + name + '\n' + e.stack); }
  fs.writeFileSync(path.join(output, 'progress.json'), JSON.stringify({ selection, results }, null, 2));
}
const settledZero = ch => ['authentications', 'reservedViewers', 'viewers', 'reads', 'subscriptions', 'waits', 'mailboxes'].every(k => ch.resources[k] === 0);

await test('explicit trusted policy is mandatory; one observation port per authority', async () => {
  const c = await setup('policy');
  for (const p of [undefined, {}, { ...policy, maxReads: 0 }, { ...policy, maxWaits: Infinity }, { ...policy, extra: 1 }, { ...policy, maxRequestMs: 2147483648 }])
    assert.throws(() => new SnapshotChannel({ authority: c.a, authenticate: receipt, policy: p }), TypeError);
  const ch = channel(c); assert.throws(() => channel(c), e => e.code === 'BUSY'); ch.close(); assert(settledZero(ch)); channel(c).close();
});
await test('authentication binds full immutable request and challenge; UUID boolean and wrong receipts rejected', async () => {
  const c = await setup('authentication');
  for (const auth of [() => true, () => id(), () => { throw new Error('untrusted detail'); },
    x => ({ ...receipt(x), challenge: {} }), x => ({ ...receipt(x), binding: { ...binding, owner_epoch: '9'.repeat(32) } }),
    x => ({ ...receipt(x), request: {} }), x => ({ ...receipt(x), principal: null }), x => ({ ...receipt(x), extra: 1 })]) {
    const ch = channel(c, { authenticate: auth }); response(await ch.bind(req(c), c.token), 'BINDING_CONFLICT'); ch.close(); assert(settledZero(ch));
  }
  const ch = channel(c);
  response(await ch.bind(req(c), true), 'BINDING_CONFLICT');
  response(await ch.bind({ ...req(c), project_identity: 'sha256:' + '9'.repeat(64) }, c.token), 'BINDING_CONFLICT');
  response(await ch.bind({ ...req(c), binding: { ...binding, owner_epoch: '9'.repeat(32) } }, c.token), 'OWNER_EPOCH_INVALIDATED');
  response(await ch.bind({ ...req(c), binding: { ...binding, extra: 1 } }, c.token), 'INCOMPATIBLE_SCHEMA');
  response(await ch.bind({ ...req(c), extra: true }, c.token), 'INCOMPATIBLE_SCHEMA');
  response(await ch.bind(req(c), c.token, { timeoutMs: 1001 }), 'INCOMPATIBLE_SCHEMA');
  const v = await viewer(c, ch); assert(Object.isFrozen(v)); v.close(); ch.close();
  const gate = deferred(); let captured;
  const delayed = channel(c, { authenticate: async x => { captured = x; await gate.promise; return receipt(x); } });
  const original = req(c), bound = delayed.bind(original, c.token); await eventually(() => captured);
  original.binding.owner_epoch = '9'.repeat(32); original.project_identity = 'mutated';
  assert(Object.isFrozen(captured.request.binding)); gate.resolve(); (await bound).viewer.close(); delayed.close();
});
await test('first repeated reads are copied inert committed bytes and two viewers are independent', async () => {
  const c = await setup('inert'), ch = channel(c), v1 = await viewer(c, ch), v2 = await viewer(c, ch);
  const before = c.a.readSnapshotBytes(), first = response(await v1.read()), commit = c.a.commitRevision, calls = c.calls;
  const bytes = await v1.read(); bytes.bytes.fill(0); assert.deepEqual(c.a.readSnapshotBytes(), before);
  const originalRead = fs.readFileSync, originalOpen = fs.opendirSync;
  try {
    fs.readFileSync = fs.opendirSync = () => { throw new Error('fast path attempted disk'); };
    for (let n = 0; n < 12; n++) assert.deepEqual(response(await v2.read()), first);
  } finally { fs.readFileSync = originalRead; fs.opendirSync = originalOpen; }
  assert.equal(c.a.commitRevision, commit); assert.equal(c.calls, calls);
  const s1 = v1.subscribe(), s2 = v2.subscribe(); response(await s1.next()); response(await s2.next());
  const pending = s1.next(); v1.close(); assert.equal((await pending).status, 'CLOSED');
  response(await v2.read()); assert.equal(ch.resources.viewers, 1); assert.equal(ch.resources.subscriptions, 1);
  v2.close(); ch.close(); assert(settledZero(ch));
});
await test('latest subscription initial race slow consumers and reconnect skip history without missed latest', async () => {
  const c = await setup('latest'), ch = channel(c), v = await viewer(c, ch), sub = v.subscribe();
  await event(c, { kind: 'lifecycle', state: 'Draining' });
  const initial = response(await sub.next()); assert.equal(initial.backend.state, 'Draining');
  for (const service_eligibility of ['Offline', 'Unknown', 'Offline'])
    await event(c, { kind: 'editor', service_eligibility, last_lease_observed_at: null, valid_until: null });
  const latest = response(await sub.next()); assert.equal(latest.snapshot_revision, parseDocument(c.a.readSnapshotBytes(), 'snapshot-wire').snapshot_revision);
  assert(latest.snapshot_revision > initial.snapshot_revision + 1); assert.equal(ch.resources.mailboxes, 1);
  assert.equal((await sub.next({ timeoutMs: 15 })).status, 'DEADLINE_EXCEEDED');
  const waiting = sub.next(); await event(c, { kind: 'lifecycle', state: 'Stopped' }); assert.equal(response(await waiting).backend.state, 'Stopped');
  v.close(); const nextViewer = await viewer(c, ch), nextSub = nextViewer.subscribe();
  assert.equal(response(await nextSub.next()).backend.state, 'Stopped'); ch.close(); assert(settledZero(ch));
});
await test('commit revision without snapshot change does not notify or renew snapshot time', async () => {
  const c = await setup('unchanged'), ch = channel(c), v = await viewer(c, ch), sub = v.subscribe();
  const before = response(await sub.next()), commit = c.a.commitRevision, wait = sub.next({ timeoutMs: 40 });
  await admission(c); assert(c.a.commitRevision > commit); assert.equal((await wait).status, 'DEADLINE_EXCEEDED');
  assert.deepEqual(response(await v.read()), before); ch.close();
});
await test('read subscription wait caps enforce N and N+1; BUSY retains latest mailbox', async () => {
  const c = await setup('caps'), ch = channel(c, { policy: { ...policy, maxReads: 1, maxSubscriptions: 2, maxWaits: 1 } }), v = await viewer(c, ch);
  const reads = await Promise.all([v.read(), v.read()]); response(reads[0]); response(reads[1], 'BUSY');
  const a = v.subscribe(), b = v.subscribe(); response(v.subscribe(), 'BUSY');
  const occupying = v.read(), blocked = a.next(); response(await occupying); response(await blocked, 'BUSY'); response(await a.next()); response(await b.next());
  const abort = new AbortController(), waiting = a.next({ signal: abort.signal });
  response(await a.next(), 'BUSY'); response(await b.next(), 'BUSY'); assert.equal(ch.resources.waits, 1);
  abort.abort(); assert.equal((await waiting).status, 'CANCELLED'); assert.equal(ch.resources.waits, 0);
  assert.equal((await a.next({ timeoutMs: 10 })).status, 'DEADLINE_EXCEEDED');
  const next = b.next(); b.close(); assert.equal((await next).status, 'CLOSED');
  await event(c, { kind: 'lifecycle', state: 'Faulted' }); response(await a.next()); ch.close(); assert(settledZero(ch));
});
await test('authentication and viewer caps enforce N and N+1 with no hidden queue', async () => {
  const c = await setup('auth-caps'), gate = deferred();
  const ch = channel(c, { policy: { ...policy, maxAuthentications: 2, maxViewers: 3 }, authenticate: async x => { await gate.promise; return receipt(x); } });
  const a = ch.bind(req(c), c.token), b = ch.bind(req(c), c.token);
  response(await ch.bind(req(c), c.token), 'BUSY'); assert.equal(ch.resources.authentications, 2); assert.equal(ch.resources.reservedViewers, 2);
  gate.resolve(); const va = (await a).viewer, vb = (await b).viewer, vc = await viewer(c, ch);
  response(await ch.bind(req(c), c.token), 'BUSY'); assert.equal(ch.resources.viewers, 3);
  va.close(); const replacement = await viewer(c, ch); assert.equal(ch.resources.viewers, 3);
  vb.close(); vc.close(); replacement.close(); ch.close(); assert(settledZero(ch));
});
await test('cancelled and timed out authentication retains slots until true settlement including rebuild', async () => {
  const c = await setup('auth-cancel'), gate = deferred();
  const ch = channel(c, { policy: { ...policy, maxAuthentications: 1, maxViewers: 1 }, authenticate: async x => { await gate.promise; return receipt(x); } });
  const abort = new AbortController(), attempt = ch.bind(req(c), c.token, { signal: abort.signal });
  await eventually(() => ch.resources.authentications === 1); abort.abort(); assert.equal((await attempt).status, 'CANCELLED');
  response(await ch.bind(req(c), c.token), 'BUSY'); assert.equal(ch.resources.authentications, 1); assert.equal(ch.resources.reservedViewers, 1);
  ch.close(); assert.throws(() => channel(c), e => e.code === 'BUSY'); gate.resolve(); await eventually(() => settledZero(ch));
  const gate2 = deferred(), timed = channel(c, { policy: { ...policy, maxViewers: 1 }, authenticate: async x => { await gate2.promise; return receipt(x); } });
  assert.equal((await timed.bind(req(c), c.token, { timeoutMs: 10 })).status, 'DEADLINE_EXCEEDED');
  response(await timed.bind(req(c), c.token), 'BUSY'); timed.close(); assert.throws(() => channel(c), e => e.code === 'BUSY');
  gate2.resolve(); await eventually(() => settledZero(timed)); const last = channel(c); (await viewer(c, last)).close(); last.close();
});
await test('close abort and request deadline release only local resources; late auth never creates viewer', async () => {
  const c = await setup('close'), ch = channel(c), v = await viewer(c, ch), sub = v.subscribe(); response(await sub.next());
  const abort = new AbortController(); abort.abort(); assert.equal((await v.read({ signal: abort.signal })).status, 'CANCELLED');
  assert.equal((await sub.next({ signal: abort.signal })).status, 'CANCELLED');
  response(await v.read({ timeoutMs: Infinity }), 'INCOMPATIBLE_SCHEMA');
  const reading = v.read(), waiting = sub.next(); ch.close();
  assert.equal((await reading).status, 'CLOSED'); assert.equal((await waiting).status, 'CLOSED');
  assert.equal((await v.read()).status, 'CLOSED'); assert.equal((await ch.bind(req(c), c.token)).status, 'CLOSED'); assert(settledZero(ch));
  const gate = deferred(), auth = channel(c, { authenticate: async x => { await gate.promise; return receipt(x); } });
  const pending = auth.bind(req(c), c.token); auth.close(); assert.equal((await pending).status, 'CLOSED');
  assert.equal(auth.resources.authentications, 1); gate.resolve(); await eventually(() => settledZero(auth)); assert.equal(c.a.unavailable, false);
});
await test('no first pointer and oversize receipt are structured errors without copying or fallback', async () => {
  for (const [shape, code] of [['empty', 'SNAPSHOT_UNAVAILABLE'], ['oversize', 'RESPONSE_TOO_LARGE']]) {
    const c = await setup(shape, null, shape), ch = channel(c), v = await viewer(c, ch);
    const doc = response(await v.read(), code); if (shape === 'empty') assert.equal(doc.current_snapshot_revision, null);
    response(await v.subscribe().next(), code); ch.close();
  }
});
await test('Starting Draining Stopped Faulted and Unknown Offline remain committed facts', async () => {
  const c = await setup('states'), ch = channel(c), v = await viewer(c, ch);
  let s = response(await v.read()); assert.equal(s.backend.state, 'Starting'); assert.equal(s.editor.service_eligibility, 'Unknown');
  for (const state of ['Draining', 'Stopped']) {
    await event(c, { kind: 'lifecycle', state }); assert.equal(response(await v.read()).backend.state, state);
  }
  await event(c, { kind: 'editor', service_eligibility: 'Offline', last_lease_observed_at: null, valid_until: null });
  s = response(await v.read()); assert.equal(s.editor.service_eligibility, 'Offline'); assert.equal(s.backend.state, 'Stopped');
  assert(Object.values(s.capabilities).every(x => x.state === 'Offline')); ch.close();
  const f = await setup('faulted-state'), fc = channel(f), fv = await viewer(f, fc);
  await event(f, { kind: 'lifecycle', state: 'Faulted' }); assert.equal(response(await fv.read()).backend.state, 'Faulted');
  await assert.rejects(event(f, { kind: 'lifecycle', state: 'Stopped' }), e => e.code === 'AUTHORITY_RETIRING');
  assert.equal(response(await fv.read()).backend.state, 'Faulted'); fc.close();
});
await test('owner invalidation worker fault and disposal wake subscriptions without old pointer', async () => {
  for (const fault of ['owner', 'worker', 'dispose']) {
    const c = await setup('loss-' + fault), ch = channel(c), v = await viewer(c, ch), sub = v.subscribe(); response(await sub.next());
    const pending = sub.next();
    if (fault === 'owner') c.a.invalidateOwner(); else if (fault === 'worker') c.worker.emit('error', new Error('synthetic worker failure')); else await c.a.dispose();
    const code = fault === 'owner' ? 'OWNER_EPOCH_INVALIDATED' : 'BACKEND_UNAVAILABLE';
    response(await pending, code); response(await v.read(), code); response(await ch.bind(req(c), c.token), code); ch.close();
  }
});
await test('candidate is hidden during actual worker IO; successful ambiguous replacement notifies only committed bytes', async () => {
  const c = await setup('candidate', 'slow'), ch = channel(c), v = await viewer(c, ch), sub = v.subscribe();
  const before = response(await sub.next()); Atomics.store(c.gate, 0, 1);
  const changing = event(c, { kind: 'lifecycle', state: 'Faulted' }); await eventually(() => Atomics.load(c.gate, 1) === 1);
  assert.deepEqual(response(await v.read()), before); assert.equal((await sub.next({ timeoutMs: 15 })).status, 'DEADLINE_EXCEEDED');
  const pending = sub.next(); Atomics.store(c.gate, 2, 1); await changing;
  const changed = response(await pending); assert.equal(changed.backend.state, 'Faulted'); assert(changed.snapshot_revision > before.snapshot_revision); ch.close();
  const d = await setup('ambiguous', 'ambiguous'), dc = channel(d), dv = await viewer(d, dc), ds = dv.subscribe(); response(await ds.next());
  Atomics.store(d.gate, 0, 1); const wait = ds.next(); await event(d, { kind: 'lifecycle', state: 'Stopped' });
  // An indeterminate notice may precede successful read-back. Always converge to
  // the acknowledged committed snapshot, never to the unverified candidate.
  const first = await wait, firstDoc = parseDocument(first.bytes, 'snapshot-wire');
  if (firstDoc.kind === 'codedb_error') { assert.equal(firstDoc.code, 'BACKEND_UNAVAILABLE'); assert.equal(response(await ds.next()).backend.state, 'Stopped'); }
  else assert.equal(response(first).backend.state, 'Stopped');
  assert.equal(response(await dv.read()).backend.state, 'Stopped'); dc.close();
});
await test('failed corrupt and late publication cannot expose or notify candidate snapshot', async () => {
  for (const fault of ['prepare', 'corrupt', 'late']) {
    const c = await setup('failure-' + fault, fault), ch = channel(c), v = await viewer(c, ch), sub = v.subscribe();
    const before = response(await sub.next()); Atomics.store(c.gate, 0, 1);
    const waiting = sub.next({ timeoutMs: 200 });
    const changing = event(c, { kind: 'lifecycle', state: 'Faulted' }, fault === 'late' ? 40 : undefined);
    await assert.rejects(changing, e => e.code === 'BACKEND_UNAVAILABLE');
    if (fault === 'prepare') { assert.equal((await waiting).status, 'DEADLINE_EXCEEDED'); assert.deepEqual(response(await v.read()), before); }
    else {
      response(await waiting, 'BACKEND_UNAVAILABLE'); response(await v.read(), 'BACKEND_UNAVAILABLE');
      if (fault === 'late') { await assert.rejects(c.a.dispose(), e => e.code === 'BUSY'); Atomics.store(c.gate, 2, 1); await delay(60); response(await v.read(), 'BACKEND_UNAVAILABLE'); }
      assert.equal(c.a.commitRevision, 1);
    }
    ch.close();
  }
});

async function measure(c, v, name, n = 64, concurrency = 4) {
  let next = 0; const rows = [];
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < n) {
      const index = next++, result = await v.read(); response(result);
      const row = { scenario: name, index, ...result.metrics }; rows.push(row); samples.push(row);
    }
  }));
  const sorted = rows.map(r => r.elapsed_ms).sort((a, b) => a - b), q = fraction => sorted[Math.ceil(sorted.length * fraction) - 1];
  const summary = { name, samples: n, concurrency, payload_bytes: [...new Set(rows.map(r => r.bytes))],
    p50_ms: q(.5), p95_ms: q(.95), p99_ms: q(.99), max_ms: sorted.at(-1), rejections: rows.filter(r => r.rejection).length };
  scenarios.push(summary); return summary;
}
await test('isolated latency samples complete before slow host authentication observation query maintenance and IO release', async () => {
  const c = await setup('measure', 'slow'); let authenticationGate;
  const ch = channel(c, { authenticate: async x => { if (x.credential === 'hold') await authenticationGate; return receipt(x); } });
  const v = await viewer(c, ch);
  await measure(c, v, 'first-viewer-read-existing-authority', 1, 1);
  await measure(c, v, 'subsequent-reads');
  for (const kind of ['authentication', 'observation', 'query', 'maintenance', 'publication-io']) {
    const start = performance.now(), gate = deferred(); let pending, released = false, done = false;
    if (kind === 'authentication') {
      // Same channel authentication is real local occupancy; hold callback while
      // existing viewer reads. The callback is a synthetic authenticated host.
      authenticationGate = gate.promise; pending = ch.bind(req(c), 'hold');
      await measure(c, v, 'slow-authentication'); done = true;
    } else if (kind === 'observation') {
      // Actual injected host-control verification wait, not a Provider probe.
      c.slowHost = gate.promise; pending = event(c, { kind: 'lifecycle', state: 'Draining' });
      await measure(c, v, 'slow-host-observation-fixture'); done = true;
    } else {
      if (kind === 'publication-io') {
        Atomics.store(c.gate, 0, 1); pending = event(c, { kind: 'editor', service_eligibility: 'Offline', last_lease_observed_at: null, valid_until: null });
        await eventually(() => Atomics.load(c.gate, 1) === 1);
      } else pending = gate.promise; // Explicit synthetic occupancy, no real queue exists in C.
      await measure(c, v, kind === 'publication-io' ? 'slow-actual-worker-io' : 'synthetic-slow-' + kind); done = true;
    }
    assert(done && !released, 'all reads must finish while slow gate is still held');
    await delay(Math.max(0, 400 - (performance.now() - start)));
    assert(!released); released = true; gate.resolve(); if (kind === 'publication-io') Atomics.store(c.gate, 2, 1);
    const outcome = await pending; if (outcome?.viewer) outcome.viewer.close(); c.slowHost = null;
    scenarios.at(-1).slow_gate_held_ms = performance.now() - start;
    scenarios.at(-1).reads_finished_before_release = done;
  }
  ch.close();
});

for (const ch of channels) ch.close();
for (const c of contexts) {
  Atomics.store(c.gate, 2, 1);
  try { await c.a.dispose(); } catch (e) { results.push({ name: 'fixture disposal', status: 'FAIL', error: e.stack }); }
}
fs.writeFileSync(path.join(output, 'latency-raw.json'), JSON.stringify(samples, null, 2));
fs.writeFileSync(path.join(output, 'latency-summary.json'), JSON.stringify({ evidence: 'ISOLATED_NOT_PRODUCT_SLA',
  clock: 'performance.now monotonic milliseconds', time_origin: performance.timeOrigin, policy,
  fixture_watchdog_ms: 2000, slow_gate_ms: 400, payload: 'actual unpadded schema-valid committed snapshots', scenarios }, null, 2));
fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ evidence: 'SOURCE_ISOLATED_ONLY', selection,
  environment: { node: process.version, platform: process.platform, arch: process.arch }, results }, null, 2));
const failed = results.filter(r => r.status === 'FAIL');
console.log(JSON.stringify({ output, passed: results.filter(r => r.status === 'PASS').length, failed, skipped: results.filter(r => r.status === 'SKIPPED').length }, null, 2));
if (failed.length) process.exitCode = 1;
