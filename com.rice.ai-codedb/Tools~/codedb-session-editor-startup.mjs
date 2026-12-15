// One private inherited startup channel. No IO, discovery or Unity lease on import.
// The launch owner delivers stream + secret directly to the actual Editor peer;
// callers cannot supply these via Manager/MCP requests or a stored old lease.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { canonical, equal, parseStrictBytes, validateBinding, validateDefinition, ContractError } from './codedb-session-contract.mjs';

const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw new ContractError(code, code); };
const hex = (v, n) => typeof v === 'string' && new RegExp('^[0-9a-f]{' + n + '}$').test(v);
const SCHEMA = 'codedb-editor-startup/v1', LIMIT = 8192;
const mac = (key, kind, body) => createHmac('sha256', key).update(SCHEMA + '/' + kind + '\n' + canonical(body)).digest();

/** A successful startup receipt is a short initial lease, not a heartbeat.
 * Runtime qualification must thereafter use the original authenticated Editor
 * session. Reopening a Viewer never creates this owner or repeats startup.
 */
export function createEditorStartupOwner(options) {
  if (!exact(options, ['stream', 'secret', 'projectIdentity', 'binding', 'grantId', 'maxLeaseMs'])
      || !hex(options.secret, 64) || !/^sha256:[0-9a-f]{64}$/.test(options.projectIdentity)
      || typeof options.grantId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(options.grantId)
      || !Number.isSafeInteger(options.maxLeaseMs) || options.maxLeaseMs <= 0 || options.maxLeaseMs > 30000
      || !options.stream || !['on', 'off', 'write', 'destroy'].every(k => typeof options.stream[k] === 'function')) fail('INCOMPATIBLE_SCHEMA');
  validateBinding(options.binding);
  const binding = structuredClone(options.binding), projectIdentity = options.projectIdentity;
  const stream = options.stream, key = Buffer.from(options.secret, 'hex'), maxLeaseMs = options.maxLeaseMs;
  let used = false, pending = null, failure = null, phase = 'Prepared', timer = null;
  let writePending = false, response = null, frame = Buffer.alloc(0), request = null, nonce = null;
  let channelClosed = false, destroyAttempted = false, resolveSettled;
  const settled = new Promise(resolve => { resolveSettled = resolve; });
  const settle = () => {
    if (!channelClosed || writePending || !['Succeeded', 'Closed'].includes(phase)) return;
    stream.off('close', closed); resolveSettled(Object.freeze({ write_settled: true, channel_closed: true }));
  };
  const destroy = () => {
    if (destroyAttempted) return; destroyAttempted = true;
    try { stream.destroy(); } catch { /* unknown original close stays unsettled */ }
  };
  const check = () => {
    if (!request || request.signal.aborted || performance.now() >= request.deadline) fail('STALE_OPERATION');
    if (request.authority.unavailable) fail('BINDING_CONFLICT');
  };
  const cleanup = () => {
    clearTimeout(timer); request?.signal.removeEventListener('abort', aborted);
    stream.off('data', data); stream.off('end', ended);
    // Keep an error sink on the original owned stream while destroy settles.
    key.fill(0); frame = Buffer.alloc(0);
    destroy(); settle();
  };
  const reject = code => {
    if (phase === 'Succeeded' || phase === 'Closed') return;
    failure ??= code;
    phase = 'Closed'; const owned = pending; pending = null; cleanup(); owned?.reject(new ContractError(failure, failure));
  };
  const aborted = () => reject('STALE_OPERATION');
  const ended = () => { if (response) finish(); else reject('EDITOR_OFFLINE'); };
  const closed = () => { channelClosed = true; ended(); settle(); };
  stream.on('error', () => reject('EDITOR_OFFLINE'));
  stream.on('data', data); stream.on('end', ended); stream.on('close', closed);
  function finish() {
    if (!response || writePending || !pending || !['Waiting', 'Closing'].includes(phase)) return;
    try {
      check();
      // Successful qualification also waits the original close. A refused
      // caller remains bounded; its separate settled promise never guesses.
      if (!channelClosed) { phase = 'Closing'; destroy(); return; }
      const receipt = Object.freeze({ project_identity: projectIdentity, binding: structuredClone(binding), challenge: request.challenge,
        editor_principal_id: request.editor_principal_id,
        editor_session_request: Object.freeze({ project_identity: projectIdentity, binding: structuredClone(binding), role: 'Editor',
          lease_deadline: Math.min(request.deadline, performance.now() + maxLeaseMs), lease_observed_at: response.observed_at, recover_drain_id: null }) });
      phase = 'Succeeded'; const owned = pending; pending = null; cleanup(); owned.resolve(receipt);
    } catch (e) { reject(e.code ?? 'BINDING_CONFLICT'); }
  }
  function data(chunk) {
    try {
      if (phase !== 'Waiting' || response || !(chunk instanceof Uint8Array)) fail('BINDING_CONFLICT');
      check();
      if (frame.length + chunk.length > LIMIT) fail('RESPONSE_TOO_LARGE');
      frame = Buffer.concat([frame, chunk]);
      if (frame.length < 4) return;
      const length = frame.readUInt32BE();
      if (length === 0 || length > LIMIT - 4 || frame.length > length + 4) fail('INCOMPATIBLE_SCHEMA');
      if (frame.length < length + 4) return;
      const envelope = parseStrictBytes(frame.subarray(4), LIMIT - 4);
      if (!exact(envelope, ['body', 'proof']) || !hex(envelope.proof, 64)) fail('BINDING_CONFLICT');
      const b = envelope.body;
      if (!exact(b, ['schema', 'kind', 'project_identity', 'binding', 'nonce', 'editor_principal_id', 'observed_at'])
          || b.schema !== SCHEMA || b.kind !== 'response' || b.project_identity !== projectIdentity || !equal(b.binding, binding)
          || b.nonce !== nonce || b.editor_principal_id !== request.editor_principal_id) fail('BINDING_CONFLICT');
      if (!timingSafeEqual(mac(key, 'response', b), Buffer.from(envelope.proof, 'hex'))) fail('AUTHENTICATION_FAILED');
      validateDefinition(b.observed_at, 'snapshot-wire', 'time');
      if (Date.parse(b.observed_at) > Date.now()) fail('EDITOR_OFFLINE');
      response = b; finish();
    } catch (e) { reject(e.code ?? 'INCOMPATIBLE_SCHEMA'); }
  }
  const verify = input => {
    if (used || phase !== 'Prepared') return Promise.reject(new ContractError('EDITOR_OFFLINE', 'Original Editor startup already used or revoked.'));
    used = true;
    let task = null;
    try {
      if (!exact(input, ['authority', 'challenge', 'deadline', 'signal', 'editor_principal_id'])
          || !input.authority || input.authority.location?.project_identity !== projectIdentity || !equal(input.authority.binding, binding)
          || !hex(input.editor_principal_id, 32) || !input.challenge || typeof input.challenge !== 'object'
          || !Number.isFinite(input.deadline) || !(input.signal instanceof AbortSignal)) fail('BINDING_CONFLICT');
      request = Object.freeze({ ...input }); check(); phase = 'Waiting'; nonce = randomBytes(32).toString('hex');
      task = new Promise((resolve, reject) => { pending = { resolve, reject }; });
      const expiry = () => { const remaining = request.deadline - performance.now();
        if (remaining <= 0) aborted(); else timer = setTimeout(expiry, Math.ceil(remaining)); };
      expiry(); request.signal.addEventListener('abort', aborted, { once: true });
      const body = { schema: SCHEMA, kind: 'challenge', project_identity: projectIdentity, binding,
        nonce, editor_principal_id: request.editor_principal_id };
      const bytes = Buffer.from(canonical({ body, proof: mac(key, 'challenge', body).toString('hex') }));
      if (bytes.length > LIMIT - 4) fail('RESPONSE_TOO_LARGE');
      const header = Buffer.alloc(4); header.writeUInt32BE(bytes.length); check();
      if (phase !== 'Waiting') fail('STALE_OPERATION');
      writePending = true;
      // Backpressure retains this sole slot; only the original callback settles it.
      try { stream.write(Buffer.concat([header, bytes]), error => {
        writePending = false; if (error) reject('EDITOR_OFFLINE'); else finish(); settle();
      }); } catch { writePending = false; reject('EDITOR_OFFLINE'); }
      if (request.signal.aborted) aborted();
      return task;
    } catch (e) { reject(e.code ?? 'BINDING_CONFLICT'); return task ?? Promise.reject(e); }
  };
  return Object.freeze({ editor: Object.freeze({ grantId: options.grantId, verify }), settled,
    close() { if (phase === 'Succeeded') return; reject('EDITOR_OFFLINE'); },
    get resources() { return Object.freeze({ phase, used, writePending, channelClosed, failure }); } });
}
