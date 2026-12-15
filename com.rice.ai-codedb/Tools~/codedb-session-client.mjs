// Authenticated session over an already-connected owner-supplied Duplex.
// No discovery, filesystem IO, process launch, reconnect or request retry.
import crypto from 'node:crypto';
import { equal } from './codedb-session-contract.mjs';
import { retainOriginalExecution } from './codedb-session-execution-settlement.mjs';
import { validateEndpoint, validateMcpCapability, validateRoleCapability, validateHello,
  validateChallenge, validateAuthenticated, validateHostRequest, validateHostResponse,
  validateMethodPayload, handshakeSignedObject, withProof, verifyProof, encodeFrame,
  decodeFrame, HOST_MAX_FRAME_BYTES } from './codedb-session-host-contract.mjs';

export class SessionClientError extends Error {
  constructor(code, message) { super(message); this.name = 'SessionClientError'; this.code = code; }
}
const error = (code, message) => new SessionClientError(code, message);
const finite = n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;
const randomId = () => crypto.randomBytes(16).toString('hex');
const ignoredClosedStreamError = () => {};

export class SessionClient {
  #stream; #endpoint; #cap; #secret; #policy; #phase = 'New'; #hello; #challenge; #session;
  #header = Buffer.alloc(4); #headerAt = 0; #body = null; #bodyAt = 0;
  #receiveTimer = null; #handshakeTimer = null; #ready; #resolveReady; #rejectReady;
  #handshakeDeadline = 0; #receiveDeadline = 0;
  #pending = new Map(); #sequence = 0; #sends = new Set(); #queue = []; #writing = null;
  #onData; #onError; #onClose;
  constructor({ stream, endpoint, capability, policy }) {
    validateEndpoint(endpoint);
    if (capability?.role === 'MCP') validateMcpCapability(capability); else validateRoleCapability(capability, capability?.role);
    if (capability.project_identity !== endpoint.project_identity || !equal(capability.binding, endpoint.binding)
        || capability.endpoint_epoch !== endpoint.endpoint_epoch) throw error('BINDING_CONFLICT', 'Capability and endpoint differ.');
    const keys = ['maxFrameBytes', 'maxInflight', 'maxPendingSendFrames', 'handshakeMs', 'receiveFrameMs', 'sendMs', 'requestMs'];
    if (!policy || Object.keys(policy).length !== keys.length || keys.some(k => !finite(policy[k]))
        || policy.maxFrameBytes < 5 || policy.maxFrameBytes > HOST_MAX_FRAME_BYTES)
      throw new TypeError('Explicit finite client policy required.');
    if (!stream || ['on', 'off', 'write', 'destroy'].some(k => typeof stream[k] !== 'function')) throw new TypeError('Connected Duplex required.');
    this.#stream = stream; this.#endpoint = structuredClone(endpoint); this.#cap = structuredClone(capability);
    this.#secret = Buffer.from(capability.secret, 'hex'); this.#policy = Object.freeze({ ...policy });
    this.#ready = new Promise((resolve, reject) => { this.#resolveReady = resolve; this.#rejectReady = reject; });
    // A constructor can be closed before authenticate() is called.
    this.#ready.catch(() => {});
    this.#onData = chunk => this.#receive(chunk); this.#onError = () => this.close(error('CLOSED', 'Session stream failed.'));
    this.#onClose = () => this.close(error('CLOSED', 'Session stream ended.'));
    stream.on('data', this.#onData); stream.on('error', this.#onError); stream.on('close', this.#onClose); stream.on('end', this.#onClose);
  }
  get state() { return Object.freeze({ phase: this.#phase, pendingRequests: this.#pending.size, pendingSendFrames: this.#sends.size }); }
  get requestLimitMs() { return this.#policy.requestMs; }
  // Current authenticated association only; never expose the channel secret.
  // Closing the held session removes this capability observation immediately.
  get authenticatedIdentity() {
    if (this.#phase !== 'Ready') return null;
    const c = this.#cap;
    return Object.freeze({ project_identity: c.project_identity, binding: Object.freeze(structuredClone(c.binding)),
      endpoint_epoch: c.endpoint_epoch, credential_id: c.credential_id, principal_id: c.principal_id,
      role: c.role, scopes: Object.freeze([...c.scopes]) });
  }
  authenticate() {
    if (this.#phase !== 'New') return this.#ready;
    this.#phase = 'Hello';
    const e = this.#endpoint, c = this.#cap;
    this.#hello = { schema_version: 1, kind: 'codedb_host_hello', project_identity: e.project_identity,
      binding: e.binding, endpoint_epoch: e.endpoint_epoch, credential_id: c.credential_id, role: c.role,
      client_nonce: crypto.randomBytes(32).toString('hex') };
    validateHello(this.#hello);
    this.#handshakeDeadline = performance.now() + this.#policy.handshakeMs;
    this.#handshakeTimer = setTimeout(() => this.close(error('DEADLINE_EXCEEDED', 'Authentication deadline elapsed.')), this.#policy.handshakeMs);
    this.#send(this.#hello).catch(e => this.close(e)); return this.#ready;
  }
  #same(value) { return value.project_identity === this.#endpoint.project_identity && equal(value.binding, this.#endpoint.binding)
    && value.endpoint_epoch === this.#endpoint.endpoint_epoch; }
  #receive(chunk) {
    if (this.#phase === 'Closed') return;
    try {
      if (!(chunk instanceof Uint8Array)) throw error('HOST_SCHEMA_INVALID', 'Byte stream required.');
      let at = 0;
      while (at < chunk.length && this.#phase !== 'Closed') {
        if (!this.#receiveTimer) { this.#receiveDeadline = performance.now() + this.#policy.receiveFrameMs;
          this.#receiveTimer = setTimeout(() => this.close(error('DEADLINE_EXCEEDED', 'Partial frame deadline elapsed.')), this.#policy.receiveFrameMs); }
        if (performance.now() >= this.#receiveDeadline) throw error('DEADLINE_EXCEEDED', 'Original frame deadline elapsed.');
        if (this.#headerAt < 4) {
          const n = Math.min(4 - this.#headerAt, chunk.length - at);
          this.#header.set(chunk.subarray(at, at + n), this.#headerAt); this.#headerAt += n; at += n;
          if (this.#headerAt < 4) continue;
          const size = this.#header.readUInt32BE(0);
          if (!size || size + 4 > this.#policy.maxFrameBytes) throw error('FRAME_TOO_LARGE', 'Response frame cap exceeded.');
          this.#body = Buffer.allocUnsafe(size); this.#bodyAt = 0;
        }
        const n = Math.min(this.#body.length - this.#bodyAt, chunk.length - at);
        this.#body.set(chunk.subarray(at, at + n), this.#bodyAt); this.#bodyAt += n; at += n;
        if (this.#bodyAt !== this.#body.length) continue;
        const frame = Buffer.allocUnsafe(this.#body.length + 4); this.#header.copy(frame); this.#body.copy(frame, 4);
        this.#headerAt = 0; this.#body = null; clearTimeout(this.#receiveTimer); this.#receiveTimer = null;
        this.#message(decodeFrame(frame, this.#policy.maxFrameBytes));
      }
    } catch (e) { this.close(e); }
  }
  #message(value) {
    if (['Hello', 'Authenticate'].includes(this.#phase) && performance.now() >= this.#handshakeDeadline)
      throw error('DEADLINE_EXCEEDED', 'Original authentication deadline elapsed.');
    if (this.#phase === 'Hello') {
      validateChallenge(value);
      const signed = handshakeSignedObject(this.#hello, value);
      if (!this.#same(value) || !verifyProof('codedb-host-v1/server', { ...signed, proof: value.proof }, this.#secret))
        throw error('AUTHENTICATION_FAILED', 'Server challenge rejected.');
      this.#challenge = value; this.#phase = 'Authenticate';
      this.#send({ schema_version: 1, kind: 'codedb_host_authenticate', credential_id: value.credential_id,
        client_nonce: value.client_nonce, server_nonce: value.server_nonce,
        proof: withProof('codedb-host-v1/client', signed, this.#secret).proof }).catch(e => this.close(e)); return;
    }
    if (this.#phase === 'Authenticate') {
      validateAuthenticated(value);
      if (!this.#same(value) || value.credential_id !== this.#cap.credential_id || value.principal_id !== this.#cap.principal_id
          || value.role !== this.#cap.role || !equal(value.scopes, this.#cap.scopes)
          || value.client_nonce !== this.#hello.client_nonce || value.server_nonce !== this.#challenge.server_nonce
          || !verifyProof('codedb-host-v1/authenticated', value, this.#secret)) throw error('AUTHENTICATION_FAILED', 'Authenticated identity differs.');
      if (performance.now() >= this.#handshakeDeadline) throw error('DEADLINE_EXCEEDED', 'Original authentication deadline elapsed.');
      this.#session = structuredClone(value); this.#phase = 'Ready'; clearTimeout(this.#handshakeTimer);
      this.#handshakeTimer = null; this.#resolveReady(Object.freeze(structuredClone(value))); return;
    }
    if (this.#phase !== 'Ready') throw error('HOST_SCHEMA_INVALID', 'Unexpected session frame.');
    const pending = this.#pending.get(value.request_id);
    if (!pending) throw error('REPLAY_REJECTED', 'Unknown or duplicate response.');
    if (performance.now() >= pending.deadline) throw error('DEADLINE_EXCEEDED', 'Original response deadline elapsed.');
    validateHostResponse(value, pending.method);
    if (!this.#same(value) || value.session_id !== this.#session.session_id || value.sequence !== pending.sequence
        || !verifyProof('codedb-host-v1/response', value, this.#secret)) throw error('AUTHENTICATION_FAILED', 'Response association differs.');
    if (value.status === 'Ok' && ['work.wait', 'work.cancel'].includes(pending.method)
        && value.payload.membership_id !== pending.membershipId) throw error('AUTHENTICATION_FAILED', 'Membership response association differs.');
    if (performance.now() >= pending.deadline) throw error('DEADLINE_EXCEEDED', 'Original response deadline elapsed.');
    this.#pending.delete(value.request_id); clearTimeout(pending.timer); pending.signal?.removeEventListener('abort', pending.abort);
    pending.finishExecution?.();
    pending.resolve(value);
  }
  request(method, payload = {}, { signal, timeoutMs = this.#policy.requestMs } = {}) {
    if (this.#phase !== 'Ready') return Promise.reject(error('CLOSED', 'Authenticated session required.'));
    if (!finite(timeoutMs) || timeoutMs > this.#policy.requestMs) return Promise.reject(new TypeError('Bounded original request timeout required.'));
    if (signal?.aborted) return Promise.reject(error('CANCELLED', 'Local wait cancelled before dispatch.'));
    try { validateMethodPayload(method, payload); } catch (e) { return Promise.reject(e); }
    if (this.#pending.size >= this.#policy.maxInflight || this.#sends.size >= this.#policy.maxPendingSendFrames)
      return Promise.reject(error('BUSY', 'Client capacity exhausted; zero dispatch.'));
    if (!Number.isSafeInteger(this.#sequence + 1)) return Promise.reject(error('BUSY', 'Session sequence exhausted.'));
    const request = withProof('codedb-host-v1/request', { schema_version: 1, kind: 'codedb_host_request', request_id: randomId(),
      project_identity: this.#endpoint.project_identity, binding: this.#endpoint.binding, endpoint_epoch: this.#endpoint.endpoint_epoch,
      session_id: this.#session.session_id, sequence: ++this.#sequence, method, payload: structuredClone(payload) }, this.#secret);
    validateHostRequest(request);
    return new Promise((resolve, reject) => {
      // A locally cancelled wait retains its bounded correlation slot until the
      // original response arrives or the connection closes. It cannot claim
      // backend work cancellation or free remote occupancy.
      const pending = { resolve, reject, method, sequence: request.sequence, membershipId: payload.membership_id,
        deadline: performance.now() + timeoutMs, signal, abort: () => reject(error('CANCELLED', 'Local wait cancelled; remote occupancy unchanged.')), timer: null };
      // A matching authenticated snapshot reply proves this read handler ended.
      // Other RPC replies (e.g. work.submit/wait) do not prove business execution
      // completion and must never be treated as such by this transport hook.
      if (method === 'snapshot.read') {
        const original = new Promise((finish, unknown) => { pending.finishExecution = finish; pending.unknownExecution = unknown; });
        original.catch(() => {}); retainOriginalExecution(original);
      }
      pending.timer = setTimeout(() => this.close(error('DEADLINE_EXCEEDED', 'Original response deadline elapsed; session closed.')), timeoutMs);
      this.#pending.set(request.request_id, pending); signal?.addEventListener('abort', pending.abort, { once: true });
      this.#send(request).catch(e => this.close(e));
    });
  }
  async detach(options) { try { return await this.request('session.detach', {}, options); } finally { this.close(); } }
  #send(value) {
    if (this.#phase === 'Closed') return Promise.reject(error('CLOSED', 'Closed sender.'));
    if (this.#sends.size >= this.#policy.maxPendingSendFrames) return Promise.reject(error('BUSY', 'Finite sender exhausted.'));
    let frame; try { frame = encodeFrame(value, this.#policy.maxFrameBytes); } catch (e) { return Promise.reject(e); }
    return new Promise((resolve, reject) => {
      const send = { start: null, finish: null }; let done = false, returned = false, callbackDone = false, drainDone = true;
      const deadline = performance.now() + this.#policy.sendMs;
      const ready = () => { if (performance.now() >= deadline) this.close(error('DEADLINE_EXCEEDED', 'Original send deadline elapsed.'));
        else if (returned && callbackDone && drainDone) send.finish(); };
      const drain = () => { drainDone = true; ready(); };
      const timer = setTimeout(() => this.close(error('DEADLINE_EXCEEDED', 'Original send deadline elapsed.')), this.#policy.sendMs);
      send.finish = failure => {
        if (done) return; done = true; clearTimeout(timer); this.#stream.off('drain', drain); this.#sends.delete(send);
        const at = this.#queue.indexOf(send); if (at >= 0) this.#queue.splice(at, 1);
        if (this.#writing === send) this.#writing = null;
        failure ? reject(failure) : resolve();
        if (this.#phase !== 'Closed' && !this.#writing && this.#queue.length) this.#queue.shift().start();
      };
      send.start = () => {
        if (performance.now() >= deadline) { this.close(error('DEADLINE_EXCEEDED', 'Queued send deadline elapsed.')); return; }
        this.#writing = send; this.#stream.on('drain', drain);
        try {
          const accepted = this.#stream.write(frame, failure => { if (failure) { this.close(failure); return; } callbackDone = true; ready(); });
          drainDone = accepted !== false; returned = true; ready();
        } catch (e) { this.close(e); }
      };
      this.#sends.add(send); if (this.#writing) this.#queue.push(send); else send.start();
    });
  }
  close(reason = error('CLOSED', 'Session closed.')) {
    if (this.#phase === 'Closed') return;
    this.#phase = 'Closed'; clearTimeout(this.#receiveTimer); clearTimeout(this.#handshakeTimer);
    this.#body = null; this.#secret.fill(0); this.#cap.secret = '';
    this.#rejectReady(reason);
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer); pending.signal?.removeEventListener('abort', pending.abort);
      pending.unknownExecution?.(reason); pending.reject(reason);
    }
    this.#pending.clear(); for (const send of [...this.#sends]) send.finish(reason);
    this.#stream.off('data', this.#onData); this.#stream.off('end', this.#onClose); this.#stream.off('close', this.#onClose);
    // Retain a harmless error observer until destroy finishes; stream errors
    // after disposal must not become an unhandled EventEmitter exception.
    this.#stream.off('error', this.#onError); this.#stream.on('error', ignoredClosedStreamError); this.#stream.destroy();
  }
}
