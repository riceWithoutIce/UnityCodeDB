// Original injected owner-control duplex only. No discovery, connect, listen,
// spawn or fallback. A future trusted launcher supplies this one retained IO.
import { performance } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';
import { canonical, ContractError } from './codedb-session-contract.mjs';
import { encodeOwnerControl, decodeOwnerControl, OwnerControlProtocol, OWNER_CONTROL_SCHEMA,
  MAX_BODY_BYTES, MAX_FRAME_BYTES } from './codedb-session-owner-control.mjs';

const error = (code, message = code) => new ContractError(code, message);
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); promise.catch(() => {}); return { promise, resolve, reject }; };

export class OwnerControlEndpoint {
  #stream; #secret; #identity; #protocol; #role; #clock; #frameMs; #sendMs;
  #bytes = Buffer.alloc(0); #size = null; #frameTimer = null;
  #read = null; #inbox = null; #write = null;
  #closed = false; #closeObserved = false; #failure = null; #settled = deferred();
  #handshake = null; #release = null; #random; #dynamic;
  constructor({ stream, secret, identity, role = 'node', frameMs, sendMs, clock = performance.now.bind(performance), random = randomBytes, startupMode = null }) {
    if (!stream || !['on', 'off', 'write', 'destroy'].every(k => typeof stream[k] === 'function')
        || !['node', 'parent'].includes(role) || !Number.isSafeInteger(frameMs) || frameMs <= 0
        || !Number.isSafeInteger(sendMs) || sendMs <= 0 || typeof clock !== 'function' || typeof random !== 'function') throw new TypeError('Original duplex and finite owner-control budgets required.');
    this.#protocol = new OwnerControlProtocol(identity, startupMode);
    // Validate secret before installing any observers; no IO is written.
    this.#dynamic = !Object.hasOwn(identity, 'node_nonce');
    const probe = { schema: OWNER_CONTROL_SCHEMA, kind: 'challenge', ...identity,
      ...(this.#dynamic ? { node_nonce: '0'.repeat(64), parent_nonce: '0'.repeat(64) } : {}) }; encodeOwnerControl(probe, secret);
    this.#stream = stream; this.#secret = typeof secret === 'string' ? secret : Buffer.from(secret);
    this.#identity = JSON.parse(canonical(identity)); this.#role = role; this.#clock = clock; this.#frameMs = frameMs; this.#sendMs = sendMs;
    this.#random = random;
    if (this.#dynamic && role === 'node') this.#identity.node_nonce = this.#nonce();
    stream.on('data', this.#onData); stream.on('error', this.#onError); stream.on('close', this.#onClose); stream.on('drain', this.#onDrain);
  }
  #nonce() { const value = this.#random(32); if (!(value instanceof Uint8Array) || value.length !== 32) throw error('HOST_SCHEMA_INVALID'); return Buffer.from(value).toString('hex'); }
  #check(input) {
    if (!input || Object.keys(input).sort().join(',') !== 'deadline,signal' || !Number.isFinite(input.deadline)
        || input.deadline <= this.#clock() || !(input.signal instanceof AbortSignal) || input.signal.aborted) throw error('STALE_OPERATION');
  }
  #wait(promise, input, cutoff = input.deadline) {
    return new Promise((resolve, reject) => {
      let done = false, timer;
      const finish = (fn, value) => { if (done) return; done = true; clearTimeout(timer); input.signal.removeEventListener('abort', abort); fn(value); };
      const abort = () => { const reason = error('STALE_OPERATION', 'Original owner-control cutoff or cancellation.'); this.#fail(reason); finish(reject, reason); };
      const expire = () => { const left = cutoff - this.#clock(); if (left > 0 && !input.signal.aborted) timer = setTimeout(expire, Math.ceil(left)); else abort(); };
      timer = setTimeout(expire, Math.max(1, Math.ceil(cutoff - this.#clock()))); input.signal.addEventListener('abort', abort, { once: true });
      promise.then(value => { if (input.signal.aborted || this.#clock() >= cutoff) abort(); else finish(resolve, value); }, reason => finish(reject, reason));
      if (input.signal.aborted || this.#clock() >= cutoff) abort();
    });
  }
  #body(kind, extra = {}) { const body = { schema: OWNER_CONTROL_SCHEMA, kind, ...this.#identity, ...extra }; if (kind === 'hello') delete body.parent_nonce; return body; }
  #fail(reason) { this.#failure ??= reason; this.close(); }
  #onError = reason => this.#fail(reason instanceof Error ? reason : error('BACKEND_UNAVAILABLE'));
  #onData = data => {
    if (this.#closed) return;
    try {
      if (!(data instanceof Uint8Array)) throw error('HOST_SCHEMA_INVALID');
      if (!data.length) return;
      if (this.#inbox) throw error('BUSY', 'One original inbound frame slot is occupied.');
      if (!this.#bytes.length) this.#frameTimer = setTimeout(() => this.#fail(error('STALE_OPERATION', 'Original frame assembly cutoff.')), this.#frameMs);
      if (this.#bytes.length + data.length > MAX_FRAME_BYTES) throw error('RESPONSE_TOO_LARGE');
      this.#bytes = Buffer.concat([this.#bytes, data]);
      if (this.#bytes.length >= 4 && this.#size === null) {
        this.#size = this.#bytes.readUInt32BE(0);
        if (this.#size < 1 || this.#size > MAX_BODY_BYTES) throw error('HOST_SCHEMA_INVALID');
      }
      if (this.#size !== null && this.#bytes.length >= this.#size + 4) {
        if (this.#bytes.length !== this.#size + 4) throw error('HOST_SCHEMA_INVALID', 'Trailing or batched control frames refused.');
        const body = decodeOwnerControl(this.#bytes, this.#secret);
        this.#protocol.record(this.#role === 'node' ? 'parent' : 'node', body);
        if (this.#dynamic && this.#role === 'parent' && body.kind === 'hello') {
          this.#identity.node_nonce = body.node_nonce; this.#identity.parent_nonce = this.#nonce();
        }
        if (this.#dynamic && this.#role === 'node' && body.kind === 'challenge') this.#identity.parent_nonce = body.parent_nonce;
        clearTimeout(this.#frameTimer); this.#frameTimer = null; this.#bytes = Buffer.alloc(0); this.#size = null;
        if (this.#read) { const read = this.#read; this.#read = null; read.resolve(body); }
        else this.#inbox = body;
      }
    } catch (reason) { this.#fail(reason); }
  };
  #onDrain = () => { if (this.#write) { this.#write.drained = true; this.#finishWrite(); } };
  #finishWrite() {
    const write = this.#write;
    if (!write || !write.returned || !write.callback || !write.drained && !this.#closeObserved) return;
    this.#write = null;
    if (write.failure || this.#closed) write.reject(write.failure ?? this.#failure ?? error('OWNER_CONTROL_CLOSED'));
    else write.resolve();
    this.#finishClose();
  }
  #onClose = () => {
    this.#closeObserved = true; this.#closed = true; this.#protocol.close();
    clearTimeout(this.#frameTimer); this.#frameTimer = null; this.#bytes = Buffer.alloc(0); this.#size = null; this.#inbox = null;
    this.#read?.reject(this.#failure ?? error('OWNER_CONTROL_CLOSED')); this.#read = null;
    this.#finishWrite(); this.#finishClose();
  };
  #finishClose() {
    if (!this.#closeObserved || this.#write) return;
    this.#stream.off('data', this.#onData); this.#stream.off('error', this.#onError); this.#stream.off('close', this.#onClose); this.#stream.off('drain', this.#onDrain);
    this.#settled.resolve();
  }
  send(body, input) {
    try { this.#check(input); if (this.#closed) throw this.#failure ?? error('OWNER_CONTROL_CLOSED'); if (this.#write) throw error('BUSY'); }
    catch (reason) { return Promise.reject(reason); }
    let bytes;
    const sendCutoff = Math.min(input.deadline, this.#clock() + this.#sendMs);
    try {
      if (this.#dynamic && (body.node_nonce !== this.#identity.node_nonce || body.kind !== 'hello' && body.parent_nonce !== this.#identity.parent_nonce)) throw error('BINDING_CONFLICT');
      bytes = encodeOwnerControl(body, this.#secret); this.#protocol.record(this.#role, body);
    }
    catch (reason) { this.#fail(reason); return Promise.reject(reason); }
    const write = this.#write = { ...deferred(), returned: false, callback: false, drained: false, failure: null };
    try {
      const ready = this.#stream.write(bytes, reason => { write.callback = true; write.failure = reason ?? null; if (reason) this.#fail(reason); this.#finishWrite(); });
      write.drained ||= ready === true; write.returned = true; this.#finishWrite();
    } catch (reason) { write.returned = true; write.callback = true; write.drained = true; write.failure = reason; this.#fail(reason); this.#finishWrite(); }
    return this.#wait(write.promise, input, sendCutoff);
  }
  receive(input) {
    try { this.#check(input); if (this.#closed) throw this.#failure ?? error('OWNER_CONTROL_CLOSED'); if (this.#read) throw error('BUSY'); }
    catch (reason) { return Promise.reject(reason); }
    if (this.#inbox) { const body = this.#inbox; this.#inbox = null; return Promise.resolve(body); }
    const read = this.#read = deferred(); return this.#wait(read.promise, input);
  }
  authenticate(input) {
    try { this.#check(input); } catch (reason) { return Promise.reject(reason); }
    this.#handshake ??= (async () => {
      if (this.#role === 'node') {
        await this.send(this.#body('hello'), input); await this.receive(input);
        await this.send(this.#body('authenticate'), input); await this.receive(input);
      } else {
        await this.receive(input); await this.send(this.#body('challenge'), input);
        await this.receive(input); await this.send(this.#body('accepted'), input);
      }
      return Object.freeze({ authenticated: true });
    })();
    return this.#wait(this.#handshake, input);
  }
  releaseForRestart(runtime, input) {
    try { this.#check(input); if (this.#role !== 'node' || typeof runtime?.releaseForRestart !== 'function') throw error('BINDING_CONFLICT'); }
    catch (reason) { return Promise.reject(reason); }
    this.#release ??= (async () => {
      if (!this.#protocol.snapshot.authenticated) throw error('AUTHENTICATION_FAILED');
      const receipt = await runtime.releaseForRestart(input);
      this.#check(input); await this.send(this.#body('release', { receipt }), input);
      // Protocol verifies the parent's ACK against the original canonical body.
      const ack = await this.receive(input);
      if (ack.kind !== 'release_ack' || !this.#protocol.snapshot.releaseComplete) throw error('BINDING_CONFLICT');
      this.close(); await this.#settled.promise; this.#check(input); return Object.freeze({ released: true });
    })().catch(reason => { this.#fail(reason); throw reason; });
    return this.#wait(this.#release, input);
  }
  close() {
    if (!this.#closed) { this.#closed = true; this.#protocol.close(); clearTimeout(this.#frameTimer); this.#frameTimer = null;
      this.#read?.reject(this.#failure ?? error('OWNER_CONTROL_CLOSED')); this.#read = null;
      try { this.#stream.destroy(); } catch (reason) { this.#failure ??= reason; }
    }
    return this.#settled.promise;
  }
  get quiesced() { return this.#settled.promise; }
  get authenticatedIdentity() {
    if (!this.#protocol.snapshot.authenticated || this.#closed) return null;
    return JSON.parse(canonical(this.#identity));
  }
  get resources() { return Object.freeze({ closed: this.#closed, closeObserved: this.#closeObserved, pendingWrite: this.#write !== null,
    pendingRead: this.#read !== null, retainedFrameBytes: this.#bytes.length, retainedInboundFrame: this.#inbox !== null, failure: this.#failure?.code ?? null }); }
}
