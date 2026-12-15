// Composition tests use synthetic owner factories, real WorkAdmission/channel/
// budget and no project files, IPC, native helper, child or authority worker.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from '../Tools~/codedb-session-authority.mjs';
import { SessionClient } from '../Tools~/codedb-session-client.mjs';
import { WorkAdmission } from '../Tools~/codedb-session-work-admission.mjs';
import { existingBudget } from '../Tools~/codedb-session-resource-budget.mjs';
import { createSessionRuntime, deterministicSessionRuntimeFactories, sessionRuntimeFactories } from '../Tools~/codedb-session-runtime.mjs';
import { createClock } from './Fixtures/codedb-session-fake-lifecycle-clock.mjs';
import { validateReleaseReceipt } from '../Tools~/codedb-session-owner-control.mjs';

const id = x => x.repeat(32), sha = x => x.repeat(64);
const binding = { control_contract_id: 'codedb', control_contract_version: 1, control_contract_sha256: sha('b'),
  runtime_contract_sha256: sha('c'), instance_id: id('4'), activation_epoch: id('6'), owner_epoch: id('5'),
  generation_id: 'poc.1', lifecycle_id: 'runtime-offline' };
const identity = `sha256:${sha('a')}`;
const policy = { maxAuthentications: 2, maxEditorSessions: 2, maxMcpSessions: 4, maxViewers: 4, maxReads: 4,
  maxSubscriptions: 4, maxSnapshotWaits: 4, maxClientInflight: 2, maxProjectInflight: 6,
  maxActiveQueries: 2, maxQueuedQueries: 2, maxActiveObservations: 1, maxQueuedObservations: 1,
  maxActiveMutations: 1, maxQueuedMutations: 1, maxWaitersPerOperation: 4, maxTotalWorkWaiters: 8,
  maxRetainedOperations: 16, maxRetainedBytes: 262144, maxRequestBytes: 65536, maxResultBytes: 65536,
  maxOperationKeyBytes: 256, maxRequestMs: 1000, drainMs: 600, recoveryWindowMs: 200, maxAtomicStageRemainingMs: 300 };
const transportPolicy = { maxConnections: 8, maxUnauthenticatedConnections: 2, maxHandshakeMs: 500,
  maxReceiveFrameMs: 100, maxSendMs: 100, maxFrameBytes: 524288, maxActiveRequestsPerConnection: 4,
  maxPendingSnapshotWaitsPerConnection: 1, maxPendingWorkWaitsPerConnection: 1,
  maxPendingSendFramesPerConnection: 1, maxPendingFramesPerConnection: 2, maxPendingSendBytesPerConnection: 524288,
  maxProjectPendingSendBytes: 2097152, maxCredentials: 8, maxCredentialBytes: 16384, maxControlSessions: 8, maxSubscriptionsPerSession: 2 };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const request = (ms = 1000) => ({ deadline: performance.now() + ms, signal: new AbortController().signal });
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const clock = createClock();
  const state = { createAuthority: 0, providerFactories: 0, transportFactories: 0, starts: 0, accepts: 0, listens: 0,
    issues: 0, qualifications: 0, nativeReleases: 0, disposes: 0, timeline: [], holdExit: false, holdSocket: false,
    requested: deferred(), exited: deferred(), transported: deferred(), transportSettled: deferred(), startGate: null, qualifyGate: null };
  const observation = { metadata: () => ({ version: 0, snapshot_revision: null, byte_length: 0, code: 'SNAPSHOT_UNAVAILABLE' }),
    capture: () => ({ version: 0, snapshot_revision: null, byte_length: 0, code: 'SNAPSHOT_UNAVAILABLE', bytes: null }),
    wait: () => new Promise(resolve => { observation.wake = resolve; }), close: () => observation.wake?.(null) };
  const authority = Object.create(SessionAuthority.prototype);
  Object.defineProperties(authority, { location: { value: Object.freeze({ project_identity: identity }) }, binding: { value: binding },
    unavailable: { value: false }, commitRevision: { value: 1 }, lifecycleClock: { value: clock }, backendState: { value: 'Starting' },
    openSnapshotObservation: { value: () => observation }, applySessionEvent: { value: async () => {} },
    dispose: { value: async () => { state.disposes++; state.timeline.push('authority-dispose'); } },
    disposeForRestart: { value: async () => {
      state.timeline.push('manifest-with-lock');
      if (state.captureGate) await state.captureGate.promise;
      state.disposes++; state.timeline.push('authority-dispose');
      if (state.captureFailure) throw new Error('synthetic unstable manifest');
      return state.manifest;
    } } });
  const endpoint = { schema_version: 1, kind: 'codedb_session_endpoint', project_identity: identity, binding,
    endpoint_epoch: id('3'), pipe_name: `\\\\.\\pipe\\synthetic-${id('3')}`, host_protocol_version: 1 };
  const credentials = ['Editor', 'MCP', 'Viewer'].map((role, n) => ({
    capability: { schema_version: 1, kind: role === 'MCP' ? 'codedb_mcp_capability' : 'codedb_role_capability',
      project_identity: identity, binding, endpoint_epoch: id('3'), credential_id: id(String(n + 7)), principal_id: id(String(n + 7)),
      role, scopes: role === 'Viewer' ? [] : ['query.find'], secret: sha(String(n + 7)) }, channelCredential: Object.freeze({ role }) }));
  const provider = {
    async start(input) {
      state.starts++; state.timeline.push('provider-start'); state.childHeld = !state.noChild;
      state.hostInput = input;
      if (state.startGate) await state.startGate.promise;
      if (state.startFailure) throw new Error('synthetic start failure');
      const admission = new WorkAdmission({ authority, policy: state.providerInput.policies.work, adapters: { ...state.providerInput.adapters, execute() {},
        stop: async x => ({ project_identity: identity, binding, drain_id: x.drain_id, challenge: x.challenge,
          service_quiesced: true, journal_refs: [] }) } });
      state.admission = admission;
      return { admission };
    },
    close() {
      state.timeline.push('provider-close'); state.admission?.close();
      state.requested.resolve({ requests_settled: true });
      if (!state.holdExit) { state.exited.resolve(state.exitProof ?? { original: 'process' }); state.transported.resolve(state.ioProof ?? { original: 'transport' }); }
      return { status: 'Closed' };
    },
    closeAfterRetirement() { if (state.admission.lifecycle.state !== 'ServiceStopped') throw new Error('Not service stopped.'); return this.close(); },
    get resources() { return { childHeld: Boolean(state.childHeld), launchCount: state.starts }; },
    requestsSettled: state.requested.promise, processExited: state.exited.promise, transportClosed: state.transported.promise
  };
  const transport = {
    accept(socket) { state.accepts++; return { socket }; }, listen() { state.listens++; return Promise.resolve(); },
    close() { state.timeline.push('transport-close'); state.transportClosed = true; if (!state.holdSocket) state.connections = 0;
      if (!state.holdTransportSettlement) state.transportSettled.resolve(); },
    get quiesced() { return state.transportSettled.promise; },
    get resources() { return { connections: state.connections ?? 0, closed: state.transportClosed === true }; }
  };
  const options = {
    authorityOptions: { projectRoot: 'synthetic-no-files', binding, bootstrap: {}, startupAdmission: { opaque: 'preserved' } },
    providerOptions: { target: { project_identity: identity, binding, provider_identity: { artifact: 'synthetic-fixed' } },
      policies: { work: policy }, capabilities: {}, scope: 'project', launch: () => assert.fail('No real launch'), lifecycle: {} },
    endpoint, transportPolicy,
    issuer: { issue(input) {
      state.issues++; assert.equal(input.authority, authority); assert.deepEqual(input.endpoint, endpoint);
      return { credentials, adapters: { authenticate: async x => {
        const issued = credentials.find(c => c.channelCredential === x.credential);
        return issued && { project_identity: identity, binding, request: x.request, challenge: x.challenge,
          principal: { id: issued.capability.principal_id }, scopes: issued.capability.scopes, coordinator_fact_ref: null };
      }, authenticateViewer() {}, authorize() {}, controlEvidence: {} },
        business: { credentialFor: capability => credentials.find(x => x.capability.credential_id === capability.credential_id)?.channelCredential,
          qualificationMs: 500, maxMemberships: 4 } };
    } },
    qualification: {
      async verifyStart(input) {
        state.qualifications++; state.qualificationInput = input;
        if (state.qualifyGate) await state.qualifyGate.promise;
        if (state.qualificationFailure) return true;
        const editor_session_request = { project_identity: identity, binding, role: 'Editor', lease_deadline: input.deadline,
          lease_observed_at: new Date().toISOString(), recover_drain_id: null };
        if (state.editorFailure === 'expired') editor_session_request.lease_deadline = performance.now() - 1;
        if (state.editorFailure === 'MCP') editor_session_request.role = 'MCP';
        return { project_identity: identity, binding, provider_identity: options.providerOptions.target.provider_identity,
          lifecycle_clock_binding: clock.binding, challenge: input.challenge, editor_session_request,
          editor_principal_id: state.editorFailure === 'principal' ? id('0') : id('7') };
      },
      async releaseResources(input) {
        state.nativeReleases++; state.timeline.push('native-release');
        assert.equal(input.providerOwner, provider); assert.equal(input.authority, authority);
        assert.deepEqual(input.process_exit, state.noChild ? null : state.exitProof ?? { original: 'process' });
        assert.deepEqual(input.transport_close, state.noChild ? null : state.ioProof ?? { original: 'transport' });
        if (state.releaseGate) await state.releaseGate.promise;
        if (state.releaseFailure) return { project_identity: identity, binding, challenge: {}, resources_released: true };
        return { project_identity: identity, binding, challenge: input.challenge, resources_released: true };
      }
    },
    factories: {
      async createAuthority(input) { state.createAuthority++; assert.equal(input, options.authorityOptions); return authority; },
      createProviderHost(input) { state.providerFactories++; state.providerInput = input; return provider; },
      createTransport(input) { state.transportFactories++; state.transportInput = input; if (state.transportFailure) throw new Error('synthetic transport failure'); return transport; }
    }
  };
  return { options, state, authority, provider, transport, credentials };
}

test('construction does not start/listen; same authority and existing admission ledger/channel assembled once', async () => {
  const f = fixture(), runtime = await createSessionRuntime(f.options);
  assert.equal(f.state.starts, 0); assert.equal(f.state.listens, 0);
  assert.throws(() => runtime.accept({}), { code: 'BACKEND_UNAVAILABLE' });
  assert.throws(() => runtime.listen(), { code: 'BACKEND_UNAVAILABLE' });
  const original = request(); await runtime.start(original);
  assert.equal(f.state.createAuthority, 1); assert.equal(f.state.issues, 1); assert.equal(f.state.providerFactories, 1);
  assert.equal(f.state.transportFactories, 1); assert.equal(f.state.starts, 1); assert.equal(f.state.qualifications, 1);
  assert.equal(f.state.providerInput.authority, f.authority);
  assert.equal(f.state.transportInput.workAdmission, f.state.admission);
  assert.equal(f.state.transportInput.snapshotChannel, f.state.admission.snapshotChannel);
  assert.equal(f.state.transportInput.resourceBudget, existingBudget(f.authority));
  assert.equal(f.state.hostInput.deadline, original.deadline); assert.equal(f.state.hostInput.signal, original.signal);
  runtime.accept({ one: 1 }); runtime.accept({ two: 2 }); await runtime.listen();
  assert.equal(f.state.starts, 1); assert.equal(f.state.accepts, 2); assert.equal(f.state.listens, 1);
  await assert.rejects(runtime.start(request()), /single-use/);
  await runtime.release(request()); assert.equal(f.state.disposes, 1);
  assert.ok(f.state.timeline.indexOf('native-release') < f.state.timeline.indexOf('authority-dispose'));
});

test('qualification request preserves actual target/clock binding, receipt bool is refused before launch', async () => {
  const f = fixture(); f.state.qualificationFailure = true;
  const runtime = await createSessionRuntime(f.options);
  await assert.rejects(runtime.start(request()), { code: 'BINDING_CONFLICT' });
  assert.deepEqual(f.state.qualificationInput.target, f.options.providerOptions.target);
  assert.deepEqual(f.state.qualificationInput.lifecycle_clock_binding, f.authority.lifecycleClock.binding);
  assert.equal(f.state.starts, 0); assert.equal(f.state.transportFactories, 0);
  await runtime.release(request()); assert.equal(f.state.nativeReleases, 0); assert.equal(f.state.disposes, 1);
});

test('role credentials immutable, opaque issuer maps retained, no observer-issued role', async () => {
  const f = fixture(), runtime = await createSessionRuntime(f.options);
  f.credentials[0].capability.secret = sha('f');
  await runtime.start(request());
  assert.equal(f.state.transportInput.credentials[0].capability.secret, sha('7'));
  assert.equal(f.state.transportInput.credentials[0].channelCredential, f.credentials[0].channelCredential);
  assert.equal(f.state.transportInput.business.credentialFor(f.credentials[1].capability), f.credentials[1].channelCredential);
  assert.ok(Object.isFrozen(f.state.transportInput.credentials));
  assert.match(runtime.resources.qualification, /NOT_AUTOMATIC_PRODUCTION_R1/);
  await runtime.release(request());
});

test('current endpoint identity mismatch disposes only created authority; no host or child', async () => {
  const f = fixture(); f.options.endpoint = { ...f.options.endpoint, project_identity: `sha256:${sha('f')}` };
  await assert.rejects(createSessionRuntime(f.options), /belong/);
  assert.equal(f.state.disposes, 1); assert.equal(f.state.providerFactories, 0); assert.equal(f.state.starts, 0);
});

test('duplicate role secrets, missing roles and Viewer business scopes rejected before host creation', async () => {
  for (const change of [f => { f.credentials[1].capability.secret = f.credentials[0].capability.secret; },
    f => { f.credentials.pop(); }, f => { f.credentials[2].capability.scopes = ['query.find']; }]) {
    const f = fixture(); change(f);
    await assert.rejects(createSessionRuntime(f.options));
    assert.equal(f.state.disposes, 1); assert.equal(f.state.providerFactories, 0); assert.equal(f.state.starts, 0);
  }
});

test('one runtime per original authority, closing does not permit replacement owner', async () => {
  const f = fixture(), runtime = await createSessionRuntime(f.options); runtime.close();
  await assert.rejects(createSessionRuntime(f.options), /One runtime/);
  assert.equal(f.state.disposes, 0); // a conflicting factory must not dispose the first owner
  await runtime.release(request()); assert.equal(f.state.disposes, 1); assert.equal(f.state.starts, 0);
});

test('start cancellation/late qualification never dispatches child, late original retained until settle', async () => {
  const f = fixture(); f.state.qualifyGate = deferred();
  const runtime = await createSessionRuntime(f.options), abort = new AbortController();
  const started = runtime.start({ deadline: performance.now() + 1000, signal: abort.signal });
  abort.abort(); await assert.rejects(started, { code: 'STALE_OPERATION' });
  assert.equal(f.state.starts, 0);
  const released = runtime.release(request()); await tick(); assert.equal(f.state.disposes, 0);
  f.state.qualifyGate.resolve(); await released; assert.equal(f.state.starts, 0); assert.equal(f.state.disposes, 1);
});

test('partial provider start failure keeps original child responsibility and cannot retry', async () => {
  const f = fixture(); f.state.startFailure = true; const runtime = await createSessionRuntime(f.options);
  await assert.rejects(runtime.start(request()), /synthetic start/);
  assert.equal(f.state.disposes, 0); assert.equal(f.state.starts, 1);
  await assert.rejects(runtime.start(request()), /single-use/);
  await runtime.release(request()); assert.equal(f.state.nativeReleases, 1); assert.equal(f.state.disposes, 1);
});

test('transport composition failure closes same original host; authority releases after held exit/native resources', async () => {
  const f = fixture(); f.state.transportFailure = true; f.state.holdExit = true;
  const runtime = await createSessionRuntime(f.options); await assert.rejects(runtime.start(request()), /synthetic transport/);
  const released = runtime.release(request()); await tick(); assert.equal(f.state.disposes, 0); assert.equal(f.state.nativeReleases, 0);
  f.state.exited.resolve({ original: 'process' }); f.state.transported.resolve({ original: 'transport' });
  await released; assert.equal(f.state.nativeReleases, 1); assert.equal(f.state.disposes, 1);
});

test('release timeout does not release authority or reset original cleanup, subsequent observation shares task', async () => {
  const f = fixture(); f.state.holdExit = true; const runtime = await createSessionRuntime(f.options); await runtime.start(request());
  await assert.rejects(runtime.release(request(20)), { code: 'STALE_OPERATION' });
  assert.equal(f.state.disposes, 0); assert.equal(f.state.nativeReleases, 0);
  f.state.exited.resolve({ original: 'process' }); f.state.transported.resolve({ original: 'transport' });
  await assert.rejects(runtime.release(request()), { code: 'STALE_OPERATION' });
  assert.equal(f.state.disposes, 0); assert.equal(f.state.nativeReleases, 0); assert.equal(f.state.starts, 1);
});

test('an early timer wake rechecks the original release cutoff without premature timeout or another cleanup', async t => {
  const f = fixture(); f.state.holdExit = true;
  const runtime = await createSessionRuntime(f.options); await runtime.start(request());
  const callbacks = [], originalSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    if (callback.name !== 'expired') return originalSetTimeout(callback, ms);
    callbacks.push({ callback, ms }); return { syntheticTimer: callbacks.length };
  });
  const original = request(1000); let settled = false;
  const released = runtime.release(original); released.then(() => { settled = true; }, () => { settled = true; });
  assert.equal(callbacks.length, 1); callbacks[0].callback(); await tick();
  assert.equal(settled, false); assert.equal(callbacks.length, 2);
  assert(callbacks[1].ms <= callbacks[0].ms); assert.equal(f.state.nativeReleases, 0); assert.equal(f.state.disposes, 0);
  f.state.exited.resolve({ original: 'process' }); f.state.transported.resolve({ original: 'transport' });
  assert.equal((await released).status, 'Released'); assert.equal(f.state.nativeReleases, 1); assert.equal(f.state.disposes, 1);
  assert.equal(f.state.starts, 1);
});

test('unbound native cleanup receipt prevents publication ownership release', async () => {
  const f = fixture(); f.state.releaseFailure = true; const runtime = await createSessionRuntime(f.options); await runtime.start(request());
  await assert.rejects(runtime.release(request()), { code: 'BINDING_CONFLICT' });
  assert.equal(f.state.disposes, 0); assert.equal(f.state.nativeReleases, 1);
  assert.equal(runtime.resources.phase, 'ReleaseUnconfirmed');
});

test('same socket tasks must settle before authority dispose even after native release', async () => {
  const f = fixture(); f.state.holdSocket = true; f.state.connections = 1;
  const runtime = await createSessionRuntime(f.options); await runtime.start(request());
  const released = runtime.release(request()); await tick(); assert.equal(f.state.nativeReleases, 1); assert.equal(f.state.disposes, 0);
  f.state.connections = 0; await released; assert.equal(f.state.disposes, 1);
});

test('late start returns no revived Running transport and retains original release path', async () => {
  const f = fixture(); f.state.startGate = deferred(); const runtime = await createSessionRuntime(f.options);
  await assert.rejects(runtime.start(request(20)), { code: 'STALE_OPERATION' });
  assert.equal(f.state.starts, 1); f.state.startGate.resolve();
  await runtime.release(request()); assert.equal(f.state.transportFactories, 0); assert.equal(f.state.disposes, 1);
});

test('default composition exports actual factories without starting any resource', () => {
  assert.deepEqual(Object.keys(sessionRuntimeFactories), ['createAuthority', 'createProviderHost', 'createTransport']);
  assert.ok(Object.isFrozen(sessionRuntimeFactories));
  assert.equal(sessionRuntimeFactories, deterministicSessionRuntimeFactories);
  assert.equal(sessionRuntimeFactories.createProviderHost.name, 'createControlledDeterministicQueryProviderHost');
});

test('transport and business policy invalidity stops before Provider launch or authority creation when possible', async () => {
  const f = fixture(); f.options.transportPolicy = { ...transportPolicy, maxConnections: 0 };
  await assert.rejects(createSessionRuntime(f.options), /transport policy/);
  assert.equal(f.state.createAuthority, 0); assert.equal(f.state.starts, 0);
  const g = fixture(), issue = g.options.issuer.issue;
  g.options.issuer.issue = x => { const issued = issue(x); issued.business.qualificationMs = policy.maxRequestMs + 1; return issued; };
  await assert.rejects(createSessionRuntime(g.options), /role issuer/);
  assert.equal(g.state.disposes, 1); assert.equal(g.state.providerFactories, 0); assert.equal(g.state.starts, 0);
});

test('local transport close failure still closes original Provider and retains original failure', async () => {
  const f = fixture(); f.transport.close = () => { throw new Error('synthetic close failure'); };
  const runtime = await createSessionRuntime(f.options); await runtime.start(request());
  const released = await runtime.release(request()); assert.equal(released.status, 'Released');
  assert.ok(f.state.timeline.includes('provider-close')); assert.equal(f.state.disposes, 1);
  assert.equal(runtime.resources.firstFailure.code, 'CAPABILITY_UNAVAILABLE');
});

test('launch requires bound current Editor qualification, not MCP, expired lease or foreign principal', async () => {
  for (const failure of ['expired', 'MCP', 'principal']) {
    const f = fixture(); f.state.editorFailure = failure; const runtime = await createSessionRuntime(f.options);
    await assert.rejects(runtime.start(request())); assert.equal(f.state.starts, 0);
    await runtime.release(request()); assert.equal(f.state.disposes, 1);
  }
});

test('initial Editor session handed off once to same trusted role, no second reservation even with maxEditorSessions one', async () => {
  const f = fixture(); f.options.providerOptions.policies.work = { ...policy, maxEditorSessions: 1 };
  const runtime = await createSessionRuntime(f.options); await runtime.start(request());
  const take = f.state.transportInput.business.takeBootstrapEditor;
  assert.equal(take(f.credentials[1].capability), null);
  assert.equal(take({ ...f.credentials[0].capability, principal_id: id('0') }), null);
  const session = take(f.credentials[0].capability); assert.equal(typeof session.heartbeat, 'function');
  assert.equal(take(f.credentials[0].capability), null); assert.equal(f.state.admission.resources.editorSessions, 1);
  session.detach(); await runtime.release(request()); assert.equal(f.state.disposes, 1);
});

test('untransferred initial Editor lease expires and cannot be renewed by observations', async () => {
  const f = fixture(), runtime = await createSessionRuntime(f.options); await runtime.start(request(40));
  assert.equal(f.state.admission.resources.editorSessions, 1); runtime.accept({});
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(f.state.transportInput.business.takeBootstrapEditor(f.credentials[0].capability), null);
  assert.notEqual(f.state.admission.lifecycle.state, 'Serving');
  await runtime.release(request()); assert.equal(f.state.disposes, 1);
});

test('launch throws before returning held child still requires original native owner resource disposition', async () => {
  const f = fixture(); f.state.noChild = true; f.state.startFailure = true;
  const runtime = await createSessionRuntime(f.options); await assert.rejects(runtime.start(request()), /synthetic start/);
  await runtime.release(request()); assert.equal(f.state.nativeReleases, 1); assert.equal(f.state.disposes, 1);
});

test('integration binding never starts runtime and unbound callback stays unavailable', async () => {
  const f = fixture(), runtime = await createSessionRuntime(f.options);
  await assert.rejects(runtime.bindIntegration({}, request()), { code: 'BACKEND_UNAVAILABLE' });
  assert.equal(f.state.starts, 0); assert.equal(f.state.providerFactories, 1);
  assert.throws(() => f.state.providerInput.observation({}), { code: 'CAPABILITY_UNAVAILABLE' });
  await runtime.start(request());
  assert.throws(() => f.state.providerInput.observation({}), { code: 'CAPABILITY_UNAVAILABLE' });
  assert.equal(runtime.resources.integration.phase, 'Unbound'); await runtime.release(request());
});

test('runtime rejects foreign authenticated identity before preparing targets or consuming bind', async () => {
  const f = fixture(), runtime = await createSessionRuntime(f.options); await runtime.start(request());
  const client = Object.create(SessionClient.prototype);
  const c = f.credentials[1].capability;
  Object.defineProperty(client, 'authenticatedIdentity', { value: { project_identity: c.project_identity,
    binding: c.binding, endpoint_epoch: c.endpoint_epoch, credential_id: c.credential_id,
    principal_id: id('0'), role: 'MCP', scopes: c.scopes } });
  await assert.rejects(runtime.bindIntegration({ client, inventory: {}, admission: {}, transport: {}, policy: {} }, request()), { code: 'BINDING_CONFLICT' });
  assert.equal(runtime.resources.integration.used, false); assert.equal(f.state.starts, 1); await runtime.release(request());
});

test('retirement prevents a new integration binding without reissuing or restarting', async () => {
  const f = fixture(), runtime = await createSessionRuntime(f.options); await runtime.start(request()); runtime.retire();
  await assert.rejects(runtime.bindIntegration({}, request()), { code: 'AUTHORITY_RETIRING' });
  assert.equal(f.state.starts, 1); assert.equal(f.state.issues, 1); await runtime.release(request());
});

async function restartFixture() {
  const f = fixture(), source = Object.freeze({ original: 'held-native-source' });
  f.state.exitProof = { source, code: 0, signal: null };
  f.state.ioProof = { source, stdout_closed: true, stderr_closed: true, child_closed: true };
  f.state.manifest = { root_identity: { dev: '1', ino: '2' }, members: [
    ...['supervisor.lock', 'owner-record.json', 'publication-state.json'].map((relative_path, i) => ({
      relative_path, kind: 'file', identity: { dev: '1', ino: String(i + 3) }, byte_length: 16, sha256: sha('a') })),
    { relative_path: 'publication-staging', kind: 'directory', identity: { dev: '1', ino: '6' }, byte_length: 0, sha256: null }
  ] }; // The authority owns original byte/identity capture; codec validates wire shape.
  const runtime = await createSessionRuntime(f.options); await runtime.start(request());
  runtime.retire();
  for (let i = 0; i < 20 && f.state.admission.lifecycle.state === 'Finalizing'; i++) await tick();
  assert.equal(f.state.admission.lifecycle.state, 'ServiceStopped');
  return { ...f, runtime };
}

test('normal restart attestation is generated only after explicit stop and all original releases', async () => {
  const f = await restartFixture();
  const receipt = await f.runtime.releaseForRestart(request());
  validateReleaseReceipt(receipt);
  assert.equal(receipt.schema, 'codedb-runtime-release/v1'); assert.equal(receipt.service_quiesced, true);
  assert.deepEqual(receipt.provider_exit, { code: 0, signal: null });
  assert.deepEqual(receipt.supervisor_manifest, f.state.manifest); assert.ok(Object.isFrozen(receipt.supervisor_manifest));
  assert.equal(receipt.provider_exit.source, undefined); assert.match(receipt.release_id, /^[a-f0-9]{32}$/);
  assert.equal(f.state.disposes, 1); assert.equal(f.state.nativeReleases, 1);
  assert.ok(f.state.timeline.indexOf('native-release') < f.state.timeline.indexOf('manifest-with-lock'));
  assert.ok(f.state.timeline.indexOf('manifest-with-lock') < f.state.timeline.indexOf('authority-dispose'));
  assert.equal(await f.runtime.releaseForRestart(request()), receipt);
  assert.equal(f.state.disposes, 1);
});

test('ordinary Released is not upgradeable into restart evidence', async () => {
  const f = await restartFixture(); await f.runtime.release(request());
  await assert.rejects(f.runtime.releaseForRestart(request()), { code: 'BINDING_CONFLICT' });
  assert.equal(f.state.timeline.includes('manifest-with-lock'), false);
});

test('serving or unstarted runtime refuses restart proof without triggering release', async () => {
  const f = fixture(), runtime = await createSessionRuntime(f.options);
  await assert.rejects(runtime.releaseForRestart(request()), { code: 'BINDING_CONFLICT' });
  await runtime.start(request());
  await assert.rejects(runtime.releaseForRestart(request()), { code: 'BINDING_CONFLICT' });
  assert.equal(f.state.nativeReleases, 0); assert.equal(f.state.disposes, 0); await runtime.release(request());
});

test('abnormal original exit, foreign source or incomplete transport never attests normal restart', async () => {
  for (const mutate of [s => { s.exitProof.code = 1; }, s => { s.exitProof.signal = 'SIGTERM'; },
    s => { s.ioProof.source = {}; }, s => { s.ioProof.stderr_closed = false; }]) {
    const f = await restartFixture(); mutate(f.state);
    await assert.rejects(f.runtime.releaseForRestart(request()), { code: 'BINDING_CONFLICT' });
    await assert.rejects(f.runtime.releaseForRestart(request()), { code: 'BINDING_CONFLICT' });
    assert.equal(f.state.nativeReleases, 1); assert.equal(f.state.disposes, 1);
  }
});

test('native uncertainty or unstable final manifest refuses attestation without a replacement release', async () => {
  for (const key of ['releaseFailure', 'captureFailure']) {
    const f = await restartFixture(); f.state[key] = true;
    await assert.rejects(f.runtime.releaseForRestart(request()));
    await assert.rejects(f.runtime.releaseForRestart(request()));
    assert.equal(f.state.nativeReleases, 1); assert.equal(f.state.disposes, key === 'captureFailure' ? 1 : 0);
  }
});

test('late final capture cannot deliver success or reset the original restart release deadline', async () => {
  const f = await restartFixture(); f.state.captureGate = deferred();
  const pending = f.runtime.releaseForRestart(request(20));
  await assert.rejects(pending, { code: 'STALE_OPERATION' });
  f.state.captureGate.resolve(); await tick();
  await assert.rejects(f.runtime.releaseForRestart(request()), { code: 'STALE_OPERATION' });
  assert.equal(f.state.disposes, 1); assert.equal(f.state.nativeReleases, 1);
});

test('transport close error refuses restart proof even when connections are zero; original Provider cleanup still runs', async () => {
  const f = await restartFixture(); f.transport.close = () => { throw Error('original transport close failure'); };
  await assert.rejects(f.runtime.releaseForRestart(request()), { code: 'BACKEND_UNAVAILABLE' });
  assert.equal(f.state.nativeReleases, 1); assert.equal(f.state.disposes, 0);
});

test('normal restart waits for actual original transport settlement, independent of zero connections', async () => {
  const f = await restartFixture(); f.state.holdTransportSettlement = true;
  const pending = f.runtime.releaseForRestart(request()); await tick();
  assert.equal(f.state.nativeReleases, 1); assert.equal(f.state.disposes, 0);
  f.state.transportSettled.resolve(); await pending; assert.equal(f.state.disposes, 1);
});
