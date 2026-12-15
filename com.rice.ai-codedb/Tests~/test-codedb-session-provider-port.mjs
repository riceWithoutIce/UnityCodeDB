import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionAuthority } from '../Tools~/codedb-session-authority.mjs';
import { createProviderPort, requireProviderPort } from '../Tools~/codedb-session-provider-port.mjs';
import { canonical } from '../Tools~/codedb-session-contract.mjs';

const policy = { maxPending: 1, maxRequestBytes: 256, maxResponseBytes: 256, maxPendingBytes: 512 };
const authority = () => Object.create(SessionAuthority.prototype);
function fixture(changes = {}, send) {
  const a = authority(), messages = []; let events;
  const provider = { prepare: message => Object.freeze({ message }),
    send: prepared => { messages.push(JSON.parse(prepared.message)); return send?.(prepared.message); },
    subscribe: e => { events = e; } };
  const port = createProviderPort({ authority: a, provider, policy: { ...policy, ...changes } });
  const dispatch = changes => port.dispatch({ operation_id: 'operation', deadline: performance.now() + 2000,
    tool: 'codedb_find', arguments: { query: 'q' }, signal: new AbortController().signal, ...changes });
  const terminal = (text = 'hit', outcome = 'Completed', request_id = messages.at(-1).request_id) => events.terminal({ request_id, text, outcome });
  return { a, provider, port, messages, get events() { return events; }, dispatch, terminal };
}

test('one port per authority lifetime, explicit coherent positive policy and owner binding', () => {
  const c = fixture(); assert.equal(requireProviderPort(c.port, c.a), c.port);
  assert.throws(() => requireProviderPort(c.port, authority()));
  c.port.close(); assert.throws(() => createProviderPort({ authority: c.a, provider: c.provider, policy }));
  for (const key of Object.keys(policy)) for (const n of [0, -1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => createProviderPort({ authority: authority(), provider: c.provider, policy: { ...policy, [key]: n } }));
  assert.throws(() => fixture({ maxPendingBytes: 511 }));
});

test('dispatch reserves exactly once, no queue, valid terminal releases bytes and bounded correlation', async () => {
  const c = fixture(), op = c.dispatch(); assert.equal(op.description().state, 'InFlight');
  assert.throws(() => c.dispatch(), e => e.code === 'BUSY'); assert.equal(c.messages.length, 1);
  c.events.terminal({ request_id: 'foreign', text: 'wrong', outcome: 'Completed' });
  assert.equal(c.port.resources.pending, 1); c.terminal();
  assert.deepEqual(await op.completion, { status: 'TerminalResponse', outcome: 'Completed', text: 'hit', late: false });
  assert.equal(op.description().state, 'TerminalResponse'); assert.equal(c.port.resources.retainedBytes, 0);
  c.port.close(); assert.deepEqual(await c.port.quiesced, { service_quiesced: true });
  assert.equal(c.port.resources.processExited, false);
});

test('original deadline expires without settling; late response frees capacity without delivery success', async () => {
  const c = fixture(), deadline = performance.now() + 20, op = c.dispatch({ deadline }); let resolved = false;
  op.completion.then(() => { resolved = true; });
  await delay(40); assert.equal(resolved, false); assert.equal(op.description().state, 'CommunicationLostUnsettled');
  assert.equal(c.port.resources.pending, 1); assert.throws(() => c.dispatch(), e => e.code === 'BUSY');
  c.terminal(); assert.equal((await op.completion).late, true); assert.equal(c.port.resources.pending, 0); c.port.close();
});

test('abort and close retain unsettled reservation until verified terminal, quiet is separate from exit', async () => {
  const c = fixture(), controller = new AbortController(), op = c.dispatch({ signal: controller.signal });
  controller.abort(); c.port.close(); let quiet = false; c.port.quiesced.then(() => { quiet = true; });
  await Promise.resolve(); assert.equal(quiet, false); assert.equal(c.port.resources.pending, 1);
  assert.equal(op.description().state, 'CommunicationLostUnsettled'); c.terminal();
  assert.equal((await op.completion).late, true); await c.port.quiesced;
  assert.equal(c.port.resources.processExited, false);
  c.events.processExited({ code: 0, signal: null }); assert.deepEqual(await c.port.processExited, { code: 0, signal: null });
});

test('communication loss and partial send failure do not settle; held process exit does', async () => {
  for (const send of [undefined, () => { throw Error('partial write'); }, () => Promise.reject(Error('write failed'))]) {
    const c = fixture({}, send), op = c.dispatch(); c.events.communicationLost(); await Promise.resolve();
    assert.equal(c.port.resources.pending, 1); assert.equal(c.port.resources.communicationLost, true);
    assert.throws(() => c.dispatch(), e => e.code === 'CAPABILITY_UNAVAILABLE');
    c.events.processExited({ code: null, signal: null }); assert.equal(c.port.resources.pending, 1);
    c.events.processExited({ code: 1, signal: null });
    assert.equal((await op.completion).status, 'ProcessExited'); assert.equal(op.description().state, 'ProcessExited');
    assert.equal(c.port.resources.retainedBytes, 0); c.port.close(); await c.port.quiesced;
  }
});

test('request and response full UTF8 N/N+1 budgets, invalid response retains evidence occupancy', async () => {
  const encodedRequest = canonical({ request_id: '0'.repeat(32), tool: 'codedb_find', arguments: { query: 'q' } });
  const bytes = Buffer.byteLength(encodedRequest);
  const c = fixture({ maxRequestBytes: bytes }), op = c.dispatch(); c.terminal(); await op.completion; c.port.close();
  const small = fixture({ maxRequestBytes: bytes - 1 });
  assert.throws(() => small.dispatch(), e => e.code === 'REQUEST_TOO_LARGE'); assert.equal(small.port.resources.pending, 0); small.port.close();
  const n = Buffer.byteLength(canonical({ request_id: '0'.repeat(32), outcome: 'Completed', text: '界' }));
  const good = fixture({ maxResponseBytes: n }), goodOp = good.dispatch(); good.terminal('界'); await goodOp.completion; good.port.close();
  const bad = fixture({ maxResponseBytes: n - 1 }), badOp = bad.dispatch(); bad.terminal('界');
  assert.equal(bad.port.resources.pending, 1); assert.equal(badOp.description().state, 'CommunicationLostUnsettled');
  bad.events.processExited({ code: 0, signal: null }); await badOp.completion; bad.port.close();
});

test('project byte cap counts response reservation and rejects N+1 independently from request count', async () => {
  const size = Buffer.byteLength(canonical({ request_id: '0'.repeat(32), tool: 'codedb_find', arguments: { query: 'q' } })) + 256;
  const c = fixture({ maxPending: 2, maxRequestBytes: size - 256, maxPendingBytes: size }); const op = c.dispatch();
  assert.equal(c.port.resources.retainedBytes, size); assert.throws(() => c.dispatch(), e => e.code === 'BUSY');
  c.terminal(); await op.completion; c.port.close();
});

test('prepare rejection leaves reservations and connection untouched, next dispatch still completes', async () => {
  const c = fixture(), original = c.provider.prepare;
  c.provider.prepare = () => { throw Object.assign(Error('local byte rejection'), { code: 'REQUEST_TOO_LARGE' }); };
  assert.throws(() => c.dispatch(), e => e.code === 'REQUEST_TOO_LARGE');
  assert.deepEqual(c.port.resources, { pending: 0, retainedBytes: 0, accepting: true, closed: false,
    communicationLost: false, processExited: false });
  assert.equal(c.messages.length, 0);
  c.provider.prepare = original;
  const op = c.dispatch(); c.terminal(); assert.equal((await op.completion).outcome, 'Completed');
  c.port.close(); await c.port.quiesced;
});

test('port requires the new synchronous preparation contract without a legacy fallback', async () => {
  const c = fixture();
  assert.throws(() => createProviderPort({ authority: authority(), policy,
    provider: { send() {}, subscribe() {} } }), TypeError);
  for (const prepare of [() => undefined, () => ({}), () => Promise.resolve({}),
    () => Object.freeze({ then() {} })]) {
    c.provider.prepare = prepare;
    assert.throws(() => c.dispatch(), e => e.code === 'INCOMPATIBLE_SCHEMA');
    assert.equal(c.port.resources.pending, 0); assert.equal(c.port.resources.retainedBytes, 0);
    assert.equal(c.port.resources.communicationLost, false); assert.equal(c.messages.length, 0);
  }
  c.port.close(); await c.port.quiesced;
});

test('port rechecks original cancellation and deadline after synchronous preparation before reserving', async () => {
  const c = fixture(), controller = new AbortController();
  c.provider.prepare = message => { controller.abort(); return Object.freeze({ message }); };
  assert.throws(() => c.dispatch({ signal: controller.signal }), e => e.code === 'CAPABILITY_UNAVAILABLE');
  c.provider.prepare = message => {
    const start = performance.now(); while (performance.now() - start < 40) { /* synchronous fake work */ }
    return Object.freeze({ message });
  };
  assert.throws(() => c.dispatch({ deadline: performance.now() + 30 }), e => e.code === 'STALE_OPERATION');
  assert.equal(c.port.resources.pending, 0); assert.equal(c.port.resources.retainedBytes, 0);
  assert.equal(c.port.resources.communicationLost, false); assert.equal(c.messages.length, 0);
  c.port.close(); await c.port.quiesced;
});
