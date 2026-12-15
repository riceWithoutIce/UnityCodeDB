import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { canonical, ContractError } from './codedb-session-contract.mjs';
import { validateDeadlineProof } from './codedb-session-lifecycle.mjs';

const authorities = new WeakMap(), ports = new WeakMap();
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw new ContractError(code, code); };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

// Trusted provider adapter, not a wire decoder. subscribe delivers verified
// terminal/exit events for the one provider actually held by this project owner.
// The caller must prove this terminal semantics before using a real provider.
export function createProviderPort({ authority, provider, policy }) {
  if (!(authority instanceof SessionAuthority) || !exact(provider, ['prepare', 'send', 'subscribe'])
      || typeof provider.prepare !== 'function' || typeof provider.send !== 'function' || typeof provider.subscribe !== 'function'
      || !exact(policy, ['maxPending', 'maxRequestBytes', 'maxResponseBytes', 'maxPendingBytes'])
      || !Object.values(policy).every(n => Number.isSafeInteger(n) && n > 0)
      || policy.maxRequestBytes > policy.maxPendingBytes - policy.maxResponseBytes)
    throw new TypeError('One authority, trusted provider adapter and explicit bounded policy required.');
  if (authorities.has(authority)) throw new TypeError('Provider port already claimed for this authority lifetime.');
  policy = Object.freeze({ ...policy });
  const pending = new Map(), quiet = deferred(), exited = deferred();
  let accepting = true, closed = false, lost = false, exit = null, retainedBytes = 0;
  const checkQuiet = () => { if (closed && pending.size === 0) quiet.resolve({ service_quiesced: true }); };
  const unsettle = r => { r.state = 'CommunicationLostUnsettled'; };
  const settle = (r, result) => {
    pending.delete(r.id); retainedBytes -= r.bytes; clearTimeout(r.timer);
    r.signal?.removeEventListener('abort', r.abort);
    r.resolve(result); checkQuiet();
  };
  const events = Object.freeze({
    terminal(value) {
      if (!exact(value, ['request_id', 'outcome', 'text'])) return;
      const r = pending.get(value.request_id); if (!r) return;
      if (!['Completed', 'Failed'].includes(value.outcome) || typeof value.text !== 'string'
          || Buffer.byteLength(canonical(value)) > policy.maxResponseBytes) {
        accepting = false; lost = true; unsettle(r); return;
      }
      r.state = 'TerminalResponse';
      settle(r, { status: 'TerminalResponse', outcome: value.outcome, text: value.text,
        late: performance.now() >= r.deadline || r.signal?.aborted === true });
    },
    communicationLost() {
      accepting = false; lost = true;
      for (const r of pending.values()) unsettle(r);
    },
    processExited(proof) {
      if (exit || !exact(proof, ['code', 'signal'])
          || !(Number.isSafeInteger(proof.code) && proof.code >= 0 && proof.signal === null
            || proof.code === null && typeof proof.signal === 'string' && proof.signal.length > 0 && proof.signal.length <= 64)) return;
      exit = Object.freeze({ ...proof }); accepting = false;
      for (const r of pending.values()) { r.state = 'ProcessExited'; settle(r, { status: 'ProcessExited', ...exit }); }
      exited.resolve(exit); checkQuiet();
    }
  });
  // Claim before callbacks can run; a closed/failed port cannot reset its cap.
  authorities.set(authority, true);
  try { provider.subscribe(events); }
  catch (error) { accepting = false; lost = true; throw error; }
  const api = Object.freeze({
    dispatch(input) {
      const remote = ['codedb_read', 'codedb_text_search', 'codedb_search', 'codedb_context'].includes(input?.tool);
      if (!exact(input, ['operation_id', 'deadline', 'tool', 'arguments', 'signal', ...(remote ? ['deadline_proof'] : [])])
          || typeof input.operation_id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.operation_id)
          || input.tool !== 'codedb_find' && !remote || !Number.isFinite(input.deadline)
          || input.deadline <= performance.now() || input.deadline - performance.now() > 2147483647
          || !(input.signal instanceof AbortSignal)) fail('INCOMPATIBLE_SCHEMA');
      if (!accepting || input.signal.aborted) fail('CAPABILITY_UNAVAILABLE');
      const remoteDeadline = remote ? Object.freeze({ ...validateDeadlineProof(input.deadline_proof) }) : null;
      const checkRemote = () => {
        if (!remoteDeadline) return;
        const clock = authority.lifecycleClock;
        if (!clock || !['clock_contract', 'domain_id', 'frequency'].every(k => clock.binding[k] === remoteDeadline[k])) fail('BINDING_CONFLICT');
        if (!clock.check(remoteDeadline)) fail('STALE_OPERATION');
      };
      checkRemote();
      const id = crypto.randomBytes(16).toString('hex');
      const message = canonical({ request_id: id, tool: input.tool, arguments: input.arguments,
        ...(remoteDeadline ? { deadline_proof: remoteDeadline } : {}) });
      const requestBytes = Buffer.byteLength(message), bytes = requestBytes + policy.maxResponseBytes;
      if (requestBytes > policy.maxRequestBytes) fail('REQUEST_TOO_LARGE');
      if (pending.size >= policy.maxPending || bytes > policy.maxPendingBytes - retainedBytes) fail('BUSY');
      // Deterministic local rejection happens before acquiring any reservation.
      // prepare must be synchronous and must neither dispatch nor retain work.
      // The semantic adapter may revalidate an external qualification at send.
      // That synchronous callback can consume the remaining original budget.
      // Let it check this ORIGINAL admission immediately before actual write;
      // the find exception still uses its original local dispatch deadline.
      const beforeSend = () => {
        if (!accepting || input.signal.aborted) fail('CAPABILITY_UNAVAILABLE');
        if (performance.now() >= input.deadline) fail('STALE_OPERATION');
        checkRemote();
      };
      const prepared = provider.prepare(message, beforeSend);
      if (prepared === null || typeof prepared !== 'object' || !Object.isFrozen(prepared)
          || typeof prepared.then === 'function') fail('INCOMPATIBLE_SCHEMA');
      beforeSend();
      if (pending.size >= policy.maxPending || bytes > policy.maxPendingBytes - retainedBytes) fail('BUSY');
      const completion = deferred();
      const r = { id, bytes, deadline: input.deadline, signal: input.signal, state: 'NotDispatched', resolve: completion.resolve };
      r.abort = () => unsettle(r);
      r.timer = setTimeout(() => unsettle(r), Math.ceil(input.deadline - performance.now())); r.timer.unref?.();
      input.signal.addEventListener('abort', r.abort, { once: true });
      pending.set(id, r); retainedBytes += bytes; r.state = 'InFlight';
      // A synchronous throw/write failure may follow partial dispatch. Keep its
      // reservation until verified response or held-process exit, never guess.
      try { Promise.resolve(provider.send(prepared)).catch(() => { if (pending.has(id)) events.communicationLost(); }); }
      catch { events.communicationLost(); }
      return Object.freeze({ completion: completion.promise, description: () => Object.freeze({ state: r.state, request_id: id }) });
    },
    close() { closed = true; accepting = false; checkQuiet(); return { status: 'Closed' }; },
    quiesced: quiet.promise,
    processExited: exited.promise,
    get resources() { return Object.freeze({ pending: pending.size, retainedBytes, accepting, closed, communicationLost: lost, processExited: exit !== null }); }
  });
  ports.set(api, authority); return api;
}

export function requireProviderPort(port, authority) {
  if (ports.get(port) !== authority) throw new TypeError('Provider port must belong to this authority.');
  return port;
}
