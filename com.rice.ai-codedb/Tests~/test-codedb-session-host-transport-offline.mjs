// Offline fake sockets + real SnapshotChannel and shared ResourceBudget.
// Synthetic authority port only: no worker, project files, listen or connect.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionAuthority } from '../Tools~/codedb-session-authority.mjs';
import { SnapshotChannel } from '../Tools~/codedb-session-snapshot-channel.mjs';
import { projectBudget } from '../Tools~/codedb-session-resource-budget.mjs';
import { projectSnapshot } from '../Tools~/codedb-session-projection.mjs';
import { canonical, parseDocument } from '../Tools~/codedb-session-contract.mjs';
import { SessionHostTransport } from '../Tools~/codedb-session-host-transport.mjs';
import { decodeFrame, encodeFrame, withProof, verifyProof, handshakeSignedObject, validateHostResponse,
  validateBootstrapResult, validateRoleCapability } from '../Tools~/codedb-session-host-contract.mjs';

const id = c => c.repeat(32), nonce = c => c.repeat(64);
const binding = { control_contract_id: 'codedb', control_contract_version: 1, control_contract_sha256: nonce('b'),
  runtime_contract_sha256: nonce('c'), instance_id: id('4'), activation_epoch: id('6'), owner_epoch: id('5'), generation_id: 'poc.1', lifecycle_id: 'offline' };
const identity = `sha256:${nonce('a')}`, epoch = id('3');
const endpoint = { schema_version: 1, kind: 'codedb_session_endpoint', project_identity: identity, binding,
  endpoint_epoch: epoch, pipe_name: `\\\\.\\pipe\\codedb-offline-${epoch}`, host_protocol_version: 1 };
const transportPolicy = { maxConnections: 8, maxUnauthenticatedConnections: 2, maxHandshakeMs: 500,
  maxReceiveFrameMs: 100, maxSendMs: 100, maxFrameBytes: 524288, maxActiveRequestsPerConnection: 4,
  maxPendingSnapshotWaitsPerConnection: 1, maxPendingWorkWaitsPerConnection: 1,
  maxPendingSendFramesPerConnection: 1, maxPendingFramesPerConnection: 2, maxPendingSendBytesPerConnection: 524288,
  maxProjectPendingSendBytes: 2097152, maxCredentials: 8, maxCredentialBytes: 16384, maxControlSessions: 8, maxSubscriptionsPerSession: 2 };
const basePolicy = JSON.parse(fs.readFileSync(new URL('../../.ai/tasks/v0.3.0/cdb-v03-slice-d-preparation/D0-STATE-AND-FIXTURE.json', import.meta.url))).fixture_only_policy;
const ledgerPolicy = { ...basePolicy, maxClientInflight: 16, maxProjectInflight: 64, maxAuthentications: 8, maxViewers: 8, maxRetainedBytes: 4194304 };
class FakeSocket extends EventEmitter {
  frames = []; destroyed = false; block = false; callbacks = [];
  write(bytes, callback) {
    if (this.destroyed) throw new Error('Fake closed.');
    this.frames.push(Buffer.from(bytes));
    if (this.block) this.callbacks.push(callback); else queueMicrotask(() => callback());
    return !this.block;
  }
  feed(bytes) { if (!this.destroyed) this.emit('data', bytes); }
  flush() { for (const cb of this.callbacks.splice(0)) cb(); this.emit('drain'); }
  destroy() { if (this.destroyed) return; this.destroyed = true; queueMicrotask(() => this.emit('close')); }
}
async function until(check, label = 'condition', ms = 2000) {
  const start = performance.now(); while (!check()) { assert.ok(performance.now() - start < ms, `Offline watchdog: ${label}`); await delay(1); }
}
function setup(overrides = {}) {
  const time = '2026-10-30T00:00:00.000Z';
  const publication = { project_identity: identity, binding, committed_at: time, accepted_sources: [], accepted_observation: null,
    internal_facts: { backend: { revision: 1, observed_at: time, state: 'Starting', reason_code: 'START_ADMITTED' },
      editor: { revision: 1, service_eligibility: 'Unknown', last_lease_observed_at: null },
      refresh: { revision: 1, state: 'Idle', operation_id: null, started_at: null, deadline_at: null, completed_at: null, failure_code: null } } };
  const snapshot = projectSnapshot(publication, { project_root: 'G:\\SyntheticOffline' }, { operations: [], preflights: [] });
  let revision = 1, version = 0, wake = null, errorCode = null;
  const meta = () => ({ version, snapshot_revision: revision, byte_length: Buffer.byteLength(canonical(snapshot)), code: errorCode });
  const port = { metadata: meta, capture: () => ({ ...meta(), bytes: errorCode ? null : Buffer.from(canonical(snapshot)) }),
    wait: seen => seen !== version ? Promise.resolve(meta()) : new Promise(resolve => { wake = resolve; }),
    close: () => { wake?.(null); wake = null; } };
  const authority = Object.create(SessionAuthority.prototype);
  Object.defineProperties(authority, { location: { value: { project_identity: identity } }, binding: { value: binding },
    unavailable: { value: false }, openSnapshotObservation: { value: () => port } });
  const ledger = projectBudget(authority, ledgerPolicy);
  const credentials = ['Editor', 'MCP', 'Viewer'].map((role, i) => ({
    capability: { schema_version: 1, kind: role === 'MCP' ? 'codedb_mcp_capability' : 'codedb_role_capability', project_identity: identity,
      binding, endpoint_epoch: epoch, credential_id: id(String(7 + i)), principal_id: id(String(7 + i)), role, scopes: role === 'Viewer' ? [] : ['query.find'], secret: nonce(String(7 + i)) },
    channelCredential: Object.freeze({ synthetic: role })
  }));
  let authRelease = null;
  const authGate = overrides.holdAuth ? new Promise(resolve => { authRelease = resolve; }) : null;
  const channel = new SnapshotChannel({ authority, resourceBudget: ledger,
    policy: { maxAuthentications: ledgerPolicy.maxAuthentications, maxViewers: ledgerPolicy.maxViewers, maxReads: ledgerPolicy.maxReads,
      maxSubscriptions: ledgerPolicy.maxSubscriptions, maxWaits: ledgerPolicy.maxSnapshotWaits, maxRequestMs: ledgerPolicy.maxRequestMs },
    authenticate: async x => { if (authGate) await authGate; return credentials.some(record => record.channelCredential === x.credential)
      && { project_identity: identity, binding, request: x.request, challenge: x.challenge, principal: { synthetic: true } }; } });
  const policy = { ...transportPolicy, ...overrides.policy };
  const host = new SessionHostTransport({ authority, snapshotChannel: channel, resourceBudget: ledger, endpoint, credentials, policy,
    ...(overrides.serverFactory ? { serverFactory: overrides.serverFactory } : {}) });
  return { authority, ledger, channel, host, credentials, policy, releaseAuth: () => authRelease?.(),
    publish: () => { snapshot.snapshot_revision = ++revision; version++; const resolve = wake; wake = null; resolve?.(meta()); },
    error: code => { errorCode = code; version++; const resolve = wake; wake = null; resolve?.(meta()); },
    async close() { host.close(); await until(() => host.resources.connections === 0, 'all connection tasks settle'); channel.close(); await until(() => ledger.usage.authentications === 0, 'C authentication settles'); assert.equal(ledger.usage.retainedBytes, 0); assert.deepEqual(ledger.usage.clientInflight, []); } };
}
async function authenticate(c, role = 'Viewer', socket = new FakeSocket()) {
  const record = c.credentials.find(x => x.capability.role === role), cap = record.capability, secret = Buffer.from(cap.secret, 'hex');
  c.host.accept(socket);
  const hello = { schema_version: 1, kind: 'codedb_host_hello', project_identity: identity, binding, endpoint_epoch: epoch,
    credential_id: cap.credential_id, role, client_nonce: nonce('d') };
  socket.feed(encodeFrame(hello)); await until(() => socket.frames.length === 1 || socket.destroyed, 'server challenge');
  assert.equal(socket.destroyed, false);
  const challenge = decodeFrame(socket.frames[0]);
  assert.equal(verifyProof('codedb-host-v1/server', { ...handshakeSignedObject(hello, challenge), proof: challenge.proof }, secret), true);
  const proof = withProof('codedb-host-v1/client', handshakeSignedObject(hello, challenge), secret).proof;
  socket.feed(encodeFrame({ schema_version: 1, kind: 'codedb_host_authenticate', credential_id: cap.credential_id,
    client_nonce: hello.client_nonce, server_nonce: challenge.server_nonce, proof }));
  return { socket, cap, secret, hello, challenge, async bound() {
    await until(() => socket.frames.length >= 2 || socket.destroyed, 'authenticated receipt'); assert.equal(socket.destroyed, false);
    const authenticated = decodeFrame(socket.frames[1]); assert.equal(verifyProof('codedb-host-v1/authenticated', authenticated, secret), true);
    let sequence = 0;
    return { socket, cap, secret, session: authenticated.session_id, send(method, payload = {}, custom = {}) {
      const request = withProof('codedb-host-v1/request', { schema_version: 1, kind: 'codedb_host_request', request_id: (++sequence).toString(16).padStart(32, '0'),
        project_identity: identity, binding, endpoint_epoch: epoch, session_id: authenticated.session_id, sequence, method, payload, ...custom }, secret);
      socket.feed(encodeFrame(request)); return request;
    }, async response(request) {
      await until(() => socket.frames.some(bytes => decodeFrame(bytes).request_id === request.request_id) || socket.destroyed, 'associated response');
      const frame = socket.frames.find(bytes => decodeFrame(bytes).request_id === request.request_id); assert.ok(frame, 'connection stayed usable');
      const response = decodeFrame(frame); validateHostResponse(response, request.method); assert.equal(verifyProof('codedb-host-v1/response', response, secret), true); return response;
    } };
  } };
}
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`PASS ${name}`); }
await test('quiescence waits for original fake server close even with no connections', async () => {
  const server = new EventEmitter(); server.listening = false; let closeCalls = 0;
  server.listen = () => { server.listening = true; queueMicrotask(() => server.emit('listening')); };
  server.close = () => { closeCalls++; server.listening = false; };
  const c = setup({ serverFactory: () => server }); await c.host.listen();
  let settled = false; c.host.quiesced.then(() => { settled = true; }); c.host.close();
  await delay(1); assert.equal(closeCalls, 1); assert.equal(settled, false);
  server.emit('close'); await c.host.quiesced; assert.equal(settled, true); await c.close();
});
await test('quiescence waits for original fake socket close tasks after close request', async () => {
  const c = setup(); const socket = new FakeSocket();
  socket.destroy = () => { socket.destroyed = true; }; c.host.accept(socket);
  let settled = false; c.host.quiesced.then(() => { settled = true; }); c.host.close();
  await delay(1); assert.equal(settled, false); socket.emit('close'); await c.host.quiesced;
  assert.equal(settled, true); await c.close();
});
await test('role bootstrap positional exact and unique handshake signature', async () => {
  const c = setup(); const editor = c.credentials[0].capability, viewer = c.credentials[2].capability;
  validateBootstrapResult({ schema_version: 1, kind: 'codedb_host_bootstrap_result', project_identity: identity, binding,
    bootstrap_nonce: nonce('d'), endpoint, editor_capability: editor, viewer_capability: viewer });
  assert.throws(() => validateRoleCapability(viewer, 'Editor'));
  assert.throws(() => validateBootstrapResult({ schema_version: 1, kind: 'codedb_host_bootstrap_result', project_identity: identity, binding,
    bootstrap_nonce: nonce('d'), endpoint, editor_capability: editor, viewer_capability: { ...viewer, secret: editor.secret } }));
  await c.close();
});
await test('authenticated positive snapshot and full frozen error stay distinct', async () => {
  const c = setup(); const s = await (await authenticate(c)).bound();
  let response = await s.response(s.send('snapshot.read'));
  assert.equal(response.status, 'Ok'); assert.equal(parseDocument(Buffer.from(response.payload.snapshot_json), 'snapshot-wire').kind, 'codedb_snapshot');
  assert.throws(() => validateHostResponse({ ...response, payload: { snapshot_json: '{"invalid":true}', snapshot_revision: 1 } }, 'snapshot.read'));
  assert.throws(() => validateHostResponse({ ...response, payload: { ...response.payload, snapshot_revision: 2 } }, 'snapshot.read'));
  for (const code of ['INCOMPATIBLE_SCHEMA', 'SNAPSHOT_UNAVAILABLE', 'STARTING', 'EDITOR_OFFLINE', 'BACKEND_UNAVAILABLE',
    'AUTHORITY_RETIRING', 'BINDING_CONFLICT', 'OWNER_EPOCH_INVALIDATED', 'BUSY', 'RESPONSE_TOO_LARGE']) {
    const error = { schema_version: 1, kind: 'codedb_error', code, reason: 'SYNTHETIC_FROZEN_ERROR', project_identity: identity,
      binding, current_snapshot_revision: 1, operation_id: null, retry_after_ms: null };
    validateHostResponse({ ...response, status: code === 'BUSY' ? 'Busy' : 'Rejected', payload: error }, 'snapshot.read');
    assert.throws(() => validateHostResponse({ ...response, status: 'Ok', payload: error }, 'snapshot.read'));
  }
  c.error('SNAPSHOT_UNAVAILABLE'); response = await s.response(s.send('snapshot.read'));
  assert.equal(response.status, 'Rejected'); assert.equal(response.payload.kind, 'codedb_error'); assert.equal(response.payload.code, 'SNAPSHOT_UNAVAILABLE');
  c.error('OWNER_EPOCH_INVALIDATED'); response = await s.response(s.send('snapshot.read')); assert.equal(response.payload.code, 'OWNER_EPOCH_INVALIDATED');
  c.error('BUSY'); response = await s.response(s.send('snapshot.read')); assert.equal(response.status, 'Busy');
  await c.close();
});
await test('pending next does not block same connection read unsubscribe or another session', async () => {
  const c = setup(), s = await (await authenticate(c)).bound(), other = await (await authenticate(c, 'MCP')).bound();
  const sub = (await s.response(s.send('snapshot.subscribe'))).payload.subscription_id;
  await s.response(s.send('snapshot.next', { subscription_id: sub, wait_ms: 500 }));
  const waiting = s.send('snapshot.next', { subscription_id: sub, wait_ms: 500 });
  await until(() => c.channel.resources.waits === 1, 'one pending C wait');
  assert.equal((await s.response(s.send('snapshot.read'))).status, 'Ok');
  assert.equal((await other.response(other.send('snapshot.read'))).status, 'Ok');
  assert.equal((await s.response(s.send('snapshot.unsubscribe', { subscription_id: sub }))).payload.closed, true);
  assert.equal((await s.response(waiting)).status, 'Closed'); assert.equal(c.channel.resources.waits, 0);
  await c.close();
});
await test('latest-only next and per-connection N/N+1 wait capacity', async () => {
  const c = setup(), s = await (await authenticate(c)).bound();
  const sub = (await s.response(s.send('snapshot.subscribe'))).payload.subscription_id;
  await s.response(s.send('snapshot.next', { subscription_id: sub, wait_ms: 500 }));
  const waiting = s.send('snapshot.next', { subscription_id: sub, wait_ms: 500 }); await until(() => c.channel.resources.waits === 1);
  assert.equal((await s.response(s.send('snapshot.next', { subscription_id: sub, wait_ms: 500 }))).status, 'Busy');
  c.publish(); c.publish(); const result = await s.response(waiting); assert.equal(result.payload.snapshot_revision, 3);
  await c.close();
});
await test('unconnected work and editor qualification never claim success', async () => {
  const c = setup(), viewer = await (await authenticate(c)).bound(), mcp = await (await authenticate(c, 'MCP')).bound();
  const membership = { membership_id: id('e'), wait_ms: 10 };
  assert.equal((await viewer.response(viewer.send('work.wait', membership))).payload.code, 'ROLE_FORBIDDEN');
  assert.equal((await mcp.response(mcp.send('work.wait', membership))).payload.code, 'CAPABILITY_UNAVAILABLE');
  assert.equal((await mcp.response(mcp.send('editor.challenge', { recover_drain_id: null }))).payload.code, 'ROLE_FORBIDDEN');
  await c.close();
});
await test('partial frame timeout keeps original deadline while bytes drip', async () => {
  const c = setup({ policy: { maxReceiveFrameMs: 20 } }), socket = new FakeSocket(); c.host.accept(socket);
  socket.feed(Buffer.from([0])); await delay(12); socket.feed(Buffer.from([0]));
  await until(() => socket.destroyed, 'original partial-frame timeout', 1000);
  assert.equal(socket.frames.length, 0); await c.close();
});
await test('send backpressure timeout and close settle all byte reservations', async () => {
  const c = setup({ policy: { maxSendMs: 20 } }), s = await (await authenticate(c)).bound();
  s.socket.block = true; s.send('snapshot.read');
  await until(() => c.host.resources.pendingSendBytes > 0, 'send retained during callback/drain');
  await until(() => s.socket.destroyed, 'original send timeout', 1000);
  await c.close(); assert.equal(c.host.resources.pendingSendBytes, 0);
});
await test('bounded sender N/N+1 closes only its connection and preserves healthy authority', async () => {
  const c = setup(), s = await (await authenticate(c)).bound(); s.socket.block = true;
  s.send('snapshot.read'); await until(() => c.host.resources.pendingSendBytes > 0);
  const original = c.host.resources.pendingSendBytes;
  s.send('snapshot.read'); await until(() => c.host.resources.pendingSendBytes > original);
  s.send('snapshot.read'); await until(() => s.socket.destroyed);
  await until(() => c.host.resources.connections === 0); assert.equal(c.host.resources.pendingSendBytes, 0);
  const healthy = await (await authenticate(c, 'MCP')).bound(); assert.equal((await healthy.response(healthy.send('snapshot.read'))).status, 'Ok');
  await c.close();
});
await test('first write error does not dispatch an already queued frame', async () => {
  const c = setup(), s = await (await authenticate(c)).bound(); s.socket.block = true;
  s.send('snapshot.read'); await until(() => s.socket.callbacks.length === 1);
  const firstBytes = c.host.resources.pendingSendBytes, written = s.socket.frames.length;
  s.send('snapshot.read'); await until(() => c.host.resources.pendingSendBytes > firstBytes);
  s.socket.callbacks.shift()(new Error('SYNTHETIC_WRITE_ERROR'));
  await until(() => s.socket.destroyed); assert.equal(s.socket.frames.length, written);
  await c.close();
});
await test('detach closes and wakes its pending next without stopping another session', async () => {
  const c = setup(), s = await (await authenticate(c)).bound(), other = await (await authenticate(c, 'MCP')).bound();
  const sub = (await s.response(s.send('snapshot.subscribe'))).payload.subscription_id;
  await s.response(s.send('snapshot.next', { subscription_id: sub, wait_ms: 500 }));
  const waiting = s.send('snapshot.next', { subscription_id: sub, wait_ms: 500 }); await until(() => c.channel.resources.waits === 1);
  assert.equal((await s.response(s.send('session.detach'))).payload.closed, true);
  await until(() => s.socket.destroyed && c.channel.resources.waits === 0);
  assert.equal((await other.response(other.send('snapshot.read'))).status, 'Ok'); await c.close();
});
await test('replay rejects and wrong current identity closes without changing authority', async () => {
  const c = setup(), s = await (await authenticate(c)).bound();
  await s.response(s.send('snapshot.read'));
  assert.equal((await s.response(s.send('snapshot.read', {}, { sequence: 1, request_id: id('f') }))).payload.code, 'REPLAY_REJECTED');
  s.send('snapshot.read', {}, { session_id: id('e') }); await until(() => s.socket.destroyed);
  const healthy = await (await authenticate(c, 'MCP')).bound(); assert.equal((await healthy.response(healthy.send('snapshot.read'))).status, 'Ok');
  await c.close();
});
await test('forged role and oversize length fail before channel binding', async () => {
  const c = setup(), roleSocket = new FakeSocket(), largeSocket = new FakeSocket();
  c.host.accept(roleSocket);
  roleSocket.feed(encodeFrame({ schema_version: 1, kind: 'codedb_host_hello', project_identity: identity, binding,
    endpoint_epoch: epoch, credential_id: c.credentials[2].capability.credential_id, role: 'Editor', client_nonce: nonce('d') }));
  await until(() => roleSocket.destroyed); assert.equal(roleSocket.frames.length, 0);
  c.host.accept(largeSocket); const header = Buffer.alloc(4); header.writeUInt32BE(524288, 0); largeSocket.feed(header);
  await until(() => largeSocket.destroyed); assert.equal(c.channel.resources.viewers, 0); await c.close();
});
await test('connection N/N+1 and irreversible same-authority host claim', async () => {
  const c = setup({ policy: { maxConnections: 2, maxControlSessions: 2 } });
  const a = new FakeSocket(), b = new FakeSocket(), excess = new FakeSocket(); c.host.accept(a); c.host.accept(b); c.host.accept(excess);
  assert.equal(excess.destroyed, true); assert.equal(c.host.resources.connections, 2);
  assert.throws(() => new SessionHostTransport({ authority: c.authority, snapshotChannel: c.channel, resourceBudget: c.ledger,
    endpoint, credentials: c.credentials, policy: c.policy }));
  await c.close();
});
await test('disconnect retains true C authentication occupancy until adapter settles', async () => {
  const c = setup({ holdAuth: true }), auth = await authenticate(c);
  await until(() => c.channel.resources.authentications === 1); auth.socket.destroy();
  await until(() => c.host.resources.connections === 0); assert.equal(c.ledger.usage.authentications, 1);
  c.releaseAuth(); await until(() => c.ledger.usage.authentications === 0); await c.close();
});
console.log(JSON.stringify({ status: 'PASS', checks: passed, evidence: 'OFFLINE_FAKE_SOCKET_REAL_C_CHANNEL_SHARED_LEDGER_SYNTHETIC_AUTHORITY', real_listen: false, fake_listen: true, connect: false, unity: false }));
