// D1 bounded named-pipe host. No top-level IO, launch or legacy discovery.
import net from 'node:net';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { SnapshotChannel } from './codedb-session-snapshot-channel.mjs';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { WorkAdmission } from './codedb-session-work-admission.mjs';
import { createSessionBusinessDispatch } from './codedb-session-business-dispatch.mjs';
import { requireBudget } from './codedb-session-resource-budget.mjs';
import { canonical, equal, parseDocument } from './codedb-session-contract.mjs';
import { validateEndpoint, validateMcpCapability, validateRoleCapability, validateHello, validateAuthenticate,
  validateHostRequest, validateHostResponse, handshakeSignedObject, withProof, verifyProof,
  encodeFrame, decodeFrame, HOST_MAX_FRAME_BYTES } from './codedb-session-host-contract.mjs';

const policyKeys = ['maxConnections', 'maxUnauthenticatedConnections', 'maxHandshakeMs', 'maxReceiveFrameMs',
  'maxSendMs', 'maxFrameBytes', 'maxActiveRequestsPerConnection', 'maxPendingSnapshotWaitsPerConnection',
  'maxPendingWorkWaitsPerConnection', 'maxPendingSendFramesPerConnection', 'maxPendingFramesPerConnection',
  'maxPendingSendBytesPerConnection', 'maxProjectPendingSendBytes', 'maxCredentials', 'maxCredentialBytes',
  'maxControlSessions', 'maxSubscriptionsPerSession'];
const hosts = new WeakMap();
const randomId = () => crypto.randomBytes(16).toString('hex');
const localStatus = { CANCELLED: 'Cancelled', CLOSED: 'Closed', DEADLINE_EXCEEDED: 'DeadlineExceeded' };
const firstMethods = new Set(['snapshot.read', 'snapshot.subscribe', 'snapshot.next', 'snapshot.unsubscribe', 'session.detach']);
function exact(value, keys) { return value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)); }
export function validateSessionHostTransportPolicy(value) {
  if (!exact(value, policyKeys) || !policyKeys.every(key => Number.isSafeInteger(value[key]) && value[key] > 0)
      || value.maxFrameBytes > HOST_MAX_FRAME_BYTES || value.maxFrameBytes < 5
      || value.maxUnauthenticatedConnections > value.maxConnections || value.maxControlSessions > value.maxConnections
      || value.maxPendingSendBytesPerConnection < value.maxFrameBytes
      || value.maxProjectPendingSendBytes < value.maxPendingSendBytesPerConnection
      || ['maxHandshakeMs', 'maxReceiveFrameMs', 'maxSendMs'].some(key => value[key] > 2147483647)
      || value.maxPendingSnapshotWaitsPerConnection + value.maxPendingWorkWaitsPerConnection >= value.maxActiveRequestsPerConnection)
    throw new TypeError('Complete explicit finite transport policy required.');
  return Object.freeze({ ...value });
}

// The trusted owner supplies its existing SnapshotChannel and its very same
// authority ledger. This class never constructs another channel or WorkAdmission.
// channelCredential is an opaque receipt credential owned by that channel's
// existing authenticateViewer adapter; wire clients cannot choose it.
export class SessionHostTransport {
  #authority; #channel; #budget; #endpoint; #policy; #credentials = new Map(); #credentialSlot;
  #connections = new Set(); #unauthenticated = 0; #sessions = 0; #sendBytes = 0; #diagnostics;
  #server = null; #closed = false; #started = false;
  #serverClosed = true; #quiesced; #finishQuiescence;
  #workAdmission; #business; #serverFactory;
  constructor({ authority, snapshotChannel, resourceBudget, endpoint, credentials, policy, diagnostics, workAdmission = null, business = null,
    serverFactory = listener => net.createServer(listener) }) {
    if (!(authority instanceof SessionAuthority) || !(snapshotChannel instanceof SnapshotChannel)) throw new TypeError('Real authority and SnapshotChannel required.');
    const budget = requireBudget(resourceBudget, authority); validateEndpoint(endpoint);
    if (workAdmission !== null || business !== null) {
      if (!(workAdmission instanceof WorkAdmission) || !workAdmission.ownsAuthority(authority) || workAdmission.snapshotChannel !== snapshotChannel
          || !(exact(business, ['credentialFor', 'qualificationMs', 'maxMemberships'])
            || exact(business, ['credentialFor', 'qualificationMs', 'maxMemberships', 'takeBootstrapEditor']))
          || typeof business.credentialFor !== 'function' || business.takeBootstrapEditor !== undefined && typeof business.takeBootstrapEditor !== 'function'
          || !Number.isSafeInteger(business.qualificationMs) || business.qualificationMs <= 0 || business.qualificationMs > budget.policy.maxRequestMs
          || !Number.isSafeInteger(business.maxMemberships) || business.maxMemberships <= 0 || business.maxMemberships > budget.policy.maxRetainedOperations)
        throw new TypeError('Same owner WorkAdmission and explicit trusted business policy required.');
    }
    if (endpoint.project_identity !== authority.location.project_identity || !equal(endpoint.binding, authority.binding)
        || !/^\\\\\.\\pipe\\[^\\/\x00-\x20\x7f]+$/.test(endpoint.pipe_name)
        || !endpoint.pipe_name.includes(endpoint.endpoint_epoch)) throw new TypeError('Current owner named-pipe endpoint required.');
    if (hosts.has(authority)) throw new TypeError('One transport for this authority lifetime; rebuild cannot reset unsettled capacity.');
    if (diagnostics !== undefined && typeof diagnostics !== 'function') throw new TypeError('Diagnostics observer must be a function.');
    if (typeof serverFactory !== 'function') throw new TypeError('Trusted server factory required.');
    this.#serverFactory = serverFactory;
    this.#diagnostics = diagnostics ?? null;
    this.#policy = validateSessionHostTransportPolicy(policy); this.#authority = authority; this.#channel = snapshotChannel; this.#budget = budget;
    this.#endpoint = structuredClone(endpoint);
    this.#workAdmission = workAdmission; this.#business = business === null ? null : Object.freeze({ ...business });
    if (!Array.isArray(credentials) || !credentials.length || credentials.length > policy.maxCredentials) throw new TypeError('Finite owner-issued credentials required.');
    let credentialBytes = 0; const issuedSecrets = new Set();
    for (const entry of credentials) {
      if (!exact(entry, ['capability', 'channelCredential'])) throw new TypeError('Exact trusted credential record required.');
      const cap = structuredClone(entry.capability);
      if (cap.role === 'MCP') validateMcpCapability(cap); else validateRoleCapability(cap, cap.role);
      if (cap.project_identity !== endpoint.project_identity || !equal(cap.binding, endpoint.binding) || cap.endpoint_epoch !== endpoint.endpoint_epoch
          || this.#credentials.has(cap.credential_id) || issuedSecrets.has(cap.secret)) throw new TypeError('Duplicate or stale capability.');
      issuedSecrets.add(cap.secret);
      credentialBytes += Buffer.byteLength(canonical(cap));
      this.#credentials.set(cap.credential_id, { capability: cap, channelCredential: entry.channelCredential });
    }
    if (credentialBytes > policy.maxCredentialBytes) throw new TypeError('Credential byte cap exceeded.');
    const slot = budget.reserve({ retainedBytes: credentialBytes }); if (!slot) throw new TypeError('Project ledger credential capacity exhausted.');
    this.#credentialSlot = slot; hosts.set(authority, this);
    this.#quiesced = new Promise(resolve => { this.#finishQuiescence = resolve; });
  }
  get resources() { return Object.freeze({ connections: this.#connections.size, unauthenticated: this.#unauthenticated,
    controlSessions: this.#sessions, pendingSendBytes: this.#sendBytes, closed: this.#closed }); }
  // Actual original server close plus all retained socket tasks, not merely a
  // close request or connections==0. Owner-control uses its separate transport.
  get quiesced() { return this.#quiesced; }
  #diagnostic(event, state) {
    if (!this.#diagnostics) return;
    try { this.#diagnostics(Object.freeze({ event, endpoint_epoch: this.#endpoint.endpoint_epoch })); } catch { /* diagnostics must not affect transport */ }
  }
  // Explicit runtime entry. Offline tests only call accept() with a fake Duplex;
  // they never call this method or perform any listen/connect operation.
  async listen() {
    if (this.#closed || this.#started || this.#authority.unavailable || process.platform !== 'win32') throw new TypeError('Fresh Windows transport required.');
    this.#started = true;
    const server = this.#server = this.#serverFactory(socket => this.accept(socket));
    this.#serverClosed = false;
    server.once('close', () => { this.#serverClosed = true; this.#releaseCredentials(); });
    await new Promise((resolve, reject) => {
      const failed = error => { server.off('listening', ready); reject(error); };
      const ready = () => {
        server.off('error', failed);
        if (this.#closed) { server.close(); reject(new Error('Transport closed during listen admission.')); }
        else resolve();
      };
      server.once('error', failed); server.once('listening', ready); server.listen(this.#endpoint.pipe_name);
    }).catch(error => { this.close(); throw error; });
    server.on('error', () => this.close());
  }
  accept(socket) {
    if (!socket || !['on', 'once', 'off', 'write', 'destroy'].every(key => typeof socket[key] === 'function')) throw new TypeError('Duplex socket required.');
    if (this.#closed || this.#authority.unavailable || this.#connections.size >= this.#policy.maxConnections
        || this.#unauthenticated >= this.#policy.maxUnauthenticatedConnections) { socket.destroy(); return null; }
    const connectionSlot = this.#budget.reserve({}, { client: socket });
    const authSlot = this.#budget.reserve({ authentications: 1 });
    if (!connectionSlot || !authSlot) { connectionSlot?.release(); authSlot?.release(); socket.destroy(); return null; }
    const state = { socket, closed: false, closeObserved: false, phase: 'Connected', slot: connectionSlot, authSlot,
      hello: null, challenge: null, credential: null, sessionId: null, viewer: null, business: null, sequence: 0,
      header: Buffer.alloc(4), headerAt: 0, body: null, bodyAt: 0, receiveSlot: null, receiveTimer: null,
      handshakeTimer: null, deadline: performance.now() + this.#policy.maxHandshakeMs, controller: new AbortController(),
      tasks: new Set(), active: new Map(), snapshotWaits: 0, workWaits: 0, subscriptions: new Map(), sends: new Set(), sendBytes: 0,
      pendingFrames: 0, writing: null, sendQueue: [], sessionCounted: false, unauthed: true };
    this.#connections.add(state); this.#unauthenticated++;
    state.handshakeTimer = setTimeout(() => this.#close(state), this.#policy.maxHandshakeMs);
    socket.on('data', chunk => this.#receive(state, chunk));
    socket.on('error', () => this.#close(state)); socket.on('end', () => this.#close(state));
    socket.on('close', () => { state.closeObserved = true; this.#diagnostic('node_socket_close_observed', state); this.#close(state); this.#settleClose(state); });
    return Object.freeze({ close: () => this.#close(state), get closed() { return state.closed; } });
  }
  #task(state, promise) {
    const task = Promise.resolve(promise).catch(() => this.#close(state)).finally(() => { state.tasks.delete(task); this.#settleClose(state); });
    state.tasks.add(task); return task;
  }
  #receive(state, chunk) {
    if (state.closed) return;
    if (!(chunk instanceof Uint8Array)) return this.#close(state);
    let at = 0;
    try {
      while (at < chunk.length && !state.closed) {
        if (!state.receiveTimer) state.receiveTimer = setTimeout(() => this.#close(state), this.#policy.maxReceiveFrameMs);
        if (state.headerAt < 4) {
          const n = Math.min(4 - state.headerAt, chunk.length - at);
          state.header.set(chunk.subarray(at, at + n), state.headerAt); at += n; state.headerAt += n;
          if (state.headerAt < 4) continue;
          const size = state.header.readUInt32BE(0);
          if (size === 0 || size + 4 > this.#policy.maxFrameBytes) { this.#close(state); break; }
          state.receiveSlot = this.#budget.reserve({ retainedBytes: size });
          if (!state.receiveSlot) { this.#close(state); break; }
          state.body = Buffer.allocUnsafe(size); state.bodyAt = 0;
        }
        const n = Math.min(state.body.length - state.bodyAt, chunk.length - at);
        state.body.set(chunk.subarray(at, at + n), state.bodyAt); state.bodyAt += n; at += n;
        if (state.bodyAt !== state.body.length) continue;
        clearTimeout(state.receiveTimer); state.receiveTimer = null;
        // A bounded owned frame is transferred to a task. Its byte reservation
        // remains held until parse/dispatch really settles, including on close.
        const owned = state.body, slot = state.receiveSlot;
        state.body = null; state.receiveSlot = null; state.headerAt = 0;
        if (state.pendingFrames >= this.#policy.maxPendingFramesPerConnection) { slot.release(); this.#close(state); break; }
        state.pendingFrames++;
        const frame = Buffer.allocUnsafe(owned.length + 4); frame.writeUInt32BE(owned.length, 0); owned.copy(frame, 4);
        // Retention must cover the temporary second byte copy too.
        const copySlot = this.#budget.reserve({ retainedBytes: frame.length });
        if (!copySlot) { slot.release(); state.pendingFrames--; this.#close(state); break; }
        const dispatched = this.#message(state, frame); state.pendingFrames--;
        this.#task(state, dispatched.finally(() => { slot.release(); copySlot.release(); }));
      }
    } catch { this.#close(state); }
  }
  #same(value) { return value.project_identity === this.#endpoint.project_identity && equal(value.binding, this.#endpoint.binding)
    && value.endpoint_epoch === this.#endpoint.endpoint_epoch && !this.#authority.unavailable; }
  async #message(state, frame) {
    const value = decodeFrame(frame, this.#policy.maxFrameBytes);
    if (state.closed) return;
    if (state.phase === 'Connected') {
      validateHello(value);
      const credential = this.#credentials.get(value.credential_id);
      if (!credential || value.role !== credential.capability.role || !this.#same(value) || performance.now() >= state.deadline) return this.#close(state);
      state.hello = value; state.credential = credential; state.phase = 'ChallengeIssued';
      const challenge = { schema_version: 1, kind: 'codedb_host_challenge', project_identity: value.project_identity,
        binding: value.binding, endpoint_epoch: value.endpoint_epoch, credential_id: value.credential_id,
        client_nonce: value.client_nonce, server_nonce: crypto.randomBytes(32).toString('hex'), proof: '0'.repeat(64) };
      const signed = handshakeSignedObject(value, challenge), secret = Buffer.from(credential.capability.secret, 'hex');
      challenge.proof = withProof('codedb-host-v1/server', signed, secret).proof; state.challenge = challenge;
      await this.#send(state, challenge); return;
    }
    if (state.phase === 'ChallengeIssued') {
      validateAuthenticate(value); const { hello, challenge, credential } = state;
      const secret = Buffer.from(credential.capability.secret, 'hex');
      if (performance.now() >= state.deadline || value.credential_id !== hello.credential_id || value.client_nonce !== hello.client_nonce
          || value.server_nonce !== challenge.server_nonce || !verifyProof('codedb-host-v1/client',
            { ...handshakeSignedObject(hello, challenge), proof: value.proof }, secret) || !this.#same(hello)) return this.#close(state);
      state.phase = 'Binding';
      // Cryptographic handshake work has synchronously settled. Transfer to C's
      // own auth reservation without a yield or a second work-admission ledger.
      state.authSlot.release(); state.authSlot = null;
      const timeoutMs = Math.floor(state.deadline - performance.now());
      if (timeoutMs <= 0 || this.#sessions >= this.#policy.maxControlSessions) return this.#close(state);
      const bound = await this.#channel.bind({ project_identity: this.#endpoint.project_identity, binding: this.#endpoint.binding },
        credential.channelCredential, { signal: state.controller.signal, timeoutMs: Math.min(timeoutMs, this.#budget.policy.maxRequestMs) });
      if (bound.status !== 'BOUND' || state.closed || performance.now() >= state.deadline || !this.#same(hello)) { bound.viewer?.close(); return this.#close(state); }
      if (this.#sessions >= this.#policy.maxControlSessions) { bound.viewer.close(); return this.#close(state); }
      state.viewer = bound.viewer; state.sessionId = randomId(); state.sessionCounted = true; this.#sessions++;
      if (this.#business && credential.capability.role !== 'Viewer') {
        const workCredential = this.#business.credentialFor(structuredClone(credential.capability));
        if (workCredential === undefined || workCredential === null || typeof workCredential?.then === 'function') return this.#close(state);
        const initialSession = credential.capability.role === 'Editor'
          ? this.#business.takeBootstrapEditor?.(structuredClone(credential.capability)) ?? null : null;
        try {
          state.business = createSessionBusinessDispatch({ workAdmission: this.#workAdmission, capability: credential.capability,
            credential: workCredential, resourceBudget: this.#budget, qualificationMs: this.#business.qualificationMs,
            maxMemberships: this.#business.maxMemberships, signal: state.controller.signal, initialSession });
        } catch (error) { initialSession?.detach?.(); throw error; }
        const opened = await state.business.open(Math.min(timeoutMs, this.#budget.policy.maxRequestMs));
        if (opened.status !== 'Attached' || state.closed || performance.now() >= state.deadline) return this.#close(state);
      }
      state.unauthed = false; this.#unauthenticated--; clearTimeout(state.handshakeTimer); state.handshakeTimer = null;
      state.phase = 'Authenticated';
      const cap = credential.capability;
      await this.#send(state, withProof('codedb-host-v1/authenticated', { schema_version: 1, kind: 'codedb_host_authenticated',
        project_identity: cap.project_identity, binding: cap.binding, endpoint_epoch: cap.endpoint_epoch,
        credential_id: cap.credential_id, session_id: state.sessionId, principal_id: cap.principal_id, role: cap.role, scopes: cap.scopes,
        client_nonce: hello.client_nonce, server_nonce: challenge.server_nonce }, secret));
      return;
    }
    if (state.phase !== 'Authenticated') return this.#close(state);
    validateHostRequest(value);
    const secret = Buffer.from(state.credential.capability.secret, 'hex');
    if (!this.#same(value) || value.session_id !== state.sessionId || !verifyProof('codedb-host-v1/request', value, secret)) return this.#close(state);
    if (value.sequence <= state.sequence) return this.#reply(state, value, 'Rejected', { code: 'REPLAY_REJECTED', retry_after_ms: null });
    if (state.active.has(value.request_id)) return this.#close(state);
    if (state.active.size >= this.#policy.maxActiveRequestsPerConnection) return this.#reply(state, value, 'Busy', { code: 'BUSY', retry_after_ms: 1 });
    const waiting = value.method === 'snapshot.next', workWaiting = value.method === 'work.wait';
    if (waiting && state.snapshotWaits >= this.#policy.maxPendingSnapshotWaitsPerConnection) return this.#reply(state, value, 'Busy', { code: 'BUSY', retry_after_ms: 1 });
    if (workWaiting && state.workWaits >= this.#policy.maxPendingWorkWaitsPerConnection) return this.#reply(state, value, 'Busy', { code: 'BUSY', retry_after_ms: 1 });
    const slot = this.#budget.reserve({}, { client: state.socket });
    if (!slot) return this.#reply(state, value, 'Busy', { code: 'BUSY', retry_after_ms: 1 });
    // Sequence advances only once the request is admitted. Completion order is
    // independent, so a pending next cannot serialize quick read/unsubscribe.
    state.sequence = value.sequence; state.active.set(value.request_id, value); if (waiting) state.snapshotWaits++; if (workWaiting) state.workWaits++;
    try {
      if (!firstMethods.has(value.method)) {
        const forbidden = state.credential.capability.role === 'Viewer' || value.method.startsWith('editor.') && state.credential.capability.role !== 'Editor';
        if (forbidden || !state.business) return await this.#reply(state, value, 'Rejected', { code: forbidden ? 'ROLE_FORBIDDEN' : 'CAPABILITY_UNAVAILABLE', retry_after_ms: null });
        if (workWaiting && value.payload.wait_ms > this.#budget.policy.maxRequestMs)
          return await this.#reply(state, value, 'Rejected', { code: 'HOST_SCHEMA_INVALID', retry_after_ms: null });
        const result = await state.business.dispatch(value.method, value.payload);
        return await this.#reply(state, value, result.status, result.payload);
      }
      if (waiting && value.payload.wait_ms > this.#budget.policy.maxRequestMs) return await this.#reply(state, value, 'Rejected', { code: 'HOST_SCHEMA_INVALID', retry_after_ms: null });
      if (value.method === 'snapshot.read') return await this.#channelReply(state, value, await state.viewer.read({ signal: state.controller.signal }));
      if (value.method === 'snapshot.subscribe') {
        if (state.subscriptions.size >= this.#policy.maxSubscriptionsPerSession) return await this.#reply(state, value, 'Busy', { code: 'BUSY', retry_after_ms: 1 });
        const subscription = state.viewer.subscribe();
        if (typeof subscription.next !== 'function') return await this.#channelReply(state, value, subscription);
        const subscriptionId = randomId(); state.subscriptions.set(subscriptionId, subscription);
        return await this.#reply(state, value, 'Ok', { subscription_id: subscriptionId });
      }
      if (value.method === 'session.detach') {
        state.viewer.close(); state.viewer = null;
        await this.#reply(state, value, 'Ok', { closed: true }); this.#close(state); return;
      }
      const subscription = state.subscriptions.get(value.payload.subscription_id);
      if (!subscription) return await this.#reply(state, value, 'Rejected', { code: 'ROLE_FORBIDDEN', retry_after_ms: null });
      if (value.method === 'snapshot.unsubscribe') {
        subscription.close(); state.subscriptions.delete(value.payload.subscription_id);
        return await this.#reply(state, value, 'Ok', { closed: true });
      }
      return await this.#channelReply(state, value, await subscription.next({ signal: state.controller.signal, timeoutMs: value.payload.wait_ms }));
    } finally { state.active.delete(value.request_id); if (waiting) state.snapshotWaits--; if (workWaiting) state.workWaits--; slot.release(); }
  }
  async #channelReply(state, request, result) {
    if (localStatus[result.status]) return this.#reply(state, request, localStatus[result.status], {});
    if (result.status !== 'RESPONSE') throw new TypeError('Unexpected C channel result.');
    const document = parseDocument(result.bytes, 'snapshot-wire');
    if (document.kind === 'codedb_error') return this.#reply(state, request, document.code === 'BUSY' ? 'Busy' : 'Rejected', document);
    return this.#reply(state, request, 'Ok', { snapshot_json: canonical(document), snapshot_revision: document.snapshot_revision });
  }
  #reply(state, request, status, payload) {
    if (state.closed) return Promise.resolve();
    const value = withProof('codedb-host-v1/response', { schema_version: 1, kind: 'codedb_host_response', request_id: request.request_id,
      project_identity: this.#endpoint.project_identity, binding: this.#endpoint.binding, endpoint_epoch: this.#endpoint.endpoint_epoch,
      session_id: state.sessionId, sequence: request.sequence, status, payload }, Buffer.from(state.credential.capability.secret, 'hex'));
    validateHostResponse(value, request.method); return this.#send(state, value);
  }
  #send(state, value) {
    if (state.closed) return Promise.reject(new Error('Closed sender.'));
    const frameBytes = Buffer.byteLength(canonical(value), 'utf8') + 4;
    // At most one in-flight writer and one explicitly bounded queued frame.
    // Both copies/bytes are charged from enqueue through callback+drain settle.
    if (state.sendQueue.length >= this.#policy.maxPendingSendFramesPerConnection
        || state.sends.size >= this.#policy.maxPendingFramesPerConnection
        || frameBytes > this.#policy.maxFrameBytes
        || state.sendBytes + frameBytes > this.#policy.maxPendingSendBytesPerConnection
        || this.#sendBytes + frameBytes > this.#policy.maxProjectPendingSendBytes) {
      this.#close(state); return Promise.reject(new Error('Finite send budget exhausted.'));
    }
    const slot = this.#budget.reserve({ retainedBytes: frameBytes });
    if (!slot) { this.#close(state); return Promise.reject(new Error('Shared send byte ledger exhausted.')); }
    let frame;
    try { frame = encodeFrame(value, this.#policy.maxFrameBytes); } catch (error) { slot.release(); this.#close(state); return Promise.reject(error); }
    return new Promise((resolve, reject) => {
      const send = { finish: null, start: null }; let done = false, callbackDone = false, drainDone = true, returned = false;
      const finish = error => {
        if (done) return; done = true; clearTimeout(timer); state.socket.off('drain', drain);
        state.sends.delete(send); const queued = state.sendQueue.indexOf(send); if (queued >= 0) state.sendQueue.splice(queued, 1);
        if (state.writing === send) state.writing = null;
        state.sendBytes -= frame.length; this.#sendBytes -= frame.length; slot.release();
        error ? reject(error) : resolve();
        if (!state.closed && !state.writing && state.sendQueue.length) state.sendQueue.shift().start();
        this.#settleClose(state);
      };
      const ready = () => { if (returned && callbackDone && drainDone) finish(); };
      const drain = () => { drainDone = true; ready(); };
      // The queue does not start a fresh send clock when it reaches the writer.
      const timer = setTimeout(() => this.#close(state), this.#policy.maxSendMs);
      send.finish = finish;
      send.start = () => {
        if (done || state.closed) return finish(new Error('Closed sender.'));
        state.writing = send;
        try {
          const ok = state.socket.write(frame, error => { if (error) { this.#close(state); finish(error); } else { callbackDone = true; ready(); } });
          drainDone = ok; if (!ok) state.socket.once('drain', drain); returned = true; ready();
        } catch (error) { this.#close(state); finish(error); }
      };
      state.sends.add(send); state.sendBytes += frame.length; this.#sendBytes += frame.length;
      if (!state.writing) send.start(); else state.sendQueue.push(send);
    });
  }
  #close(state) {
    if (!state.closed) {
      this.#diagnostic('server_close_requested', state);
      state.closed = true; state.phase = 'Closed'; clearTimeout(state.receiveTimer); clearTimeout(state.handshakeTimer);
      state.controller.abort(); state.viewer?.close(); state.viewer = null; state.business?.close(); state.business = null;
      for (const sub of state.subscriptions.values()) sub.close(); state.subscriptions.clear();
      state.receiveSlot?.release(); state.receiveSlot = null; state.body = null;
      state.socket.destroy();
    }
    if (state.closeObserved) {
      for (const send of [...state.sends]) send.finish(new Error('Socket closed.'));
      this.#settleClose(state);
    }
  }
  #settleClose(state) {
    if (!state.closed || !state.closeObserved || state.tasks.size || state.sends.size || !this.#connections.has(state)) return;
    state.authSlot?.release(); state.authSlot = null; state.slot.release();
    if (state.unauthed) { this.#unauthenticated--; state.unauthed = false; }
    if (state.sessionCounted) { this.#sessions--; state.sessionCounted = false; }
    this.#connections.delete(state); this.#releaseCredentials();
  }
  #releaseCredentials() {
    if (this.#closed && !this.#connections.size) {
      this.#credentialSlot?.release(); this.#credentialSlot = null; this.#credentials.clear();
      if (this.#serverClosed) this.#finishQuiescence(Object.freeze({ closed: true }));
    }
  }
  close() {
    if (this.#closed) return; this.#closed = true;
    for (const state of this.#connections) this.#close(state);
    if (this.#server?.listening) this.#server.close(); this.#releaseCredentials();
  }
}
