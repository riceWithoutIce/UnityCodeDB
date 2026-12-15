import {validateConsoleComponent} from './codedb-console-qualification.mjs';
// Product owner of the original native tokens. No fs, spawn, discovery or addon loading.
// Normal qualification reuses the original observer; failure observation uses
// only tokens acquired by this owner, before those tokens are released.
import { createCompanionObserver } from './codedb-session-companion-observer.mjs';
import { makePrimedPort } from './codedb-session-native-observer-port.mjs';

const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { const error = Error(code); error.code = code; throw error; };
const reasonOf = error => typeof error?.code === 'string' ? error.code : 'NATIVE_OWNER_FAILURE';
const closed = value => value?.closed === true && value.error === null;

export function createNativeOwner(options) {
  if (!exact(options, ['component', 'session', 'snapshot', 'now', 'deadline', 'record', 'wait'])
      || !Number.isFinite(options.deadline)
      || ['snapshot', 'now', 'record', 'wait'].some(k => typeof options[k] !== 'function')) fail('NATIVE_OWNER_OPTIONS');
  const { component: selectedComponent, session, snapshot, now, deadline, record, wait } = options;
  const component = validateConsoleComponent(selectedComponent);
  const methods = ['openFileIdentity', 'openProcess', 'inspectProcess', 'pollExit', 'closeFile', 'closeProcess', 'dispose'];
  if (!session || methods.some(k => typeof session[k] !== 'function')) fail('NATIVE_OWNER_SESSION');
  const api = Object.fromEntries(methods.map(k => [k, session[k].bind(session)]));
  const held = new Map();
  let child = null, observer = null, file = null, original = null, used = false, disposed = false;
  let failure = null, closure = null, last = -Infinity, normalConfirmed = false, killed = false;
  let sessionAttempted = false, sessionClosed = false, failureCleanup = null, cleanupTask = null, observationDone = false;
  // Startup bounds admission only; each later operation keeps its own original control.
  let activeControl = null, pendingSample = null, closeTask = null, closePending = false;
  const state = { alive: false, exit: null, close: null };
  const errors = new Map();
  function noteFailure(code) { failure ??= typeof code === 'string' && code.length <= 128 ? code : 'NATIVE_OWNER_FAILURE'; }
  function diagnostic(operation, role, error) {
    const code = reasonOf(error); errors.set(operation + ':' + role, { operation, role, code }); noteFailure(code);
  }
  function emit(value) { try { record(value); } catch (error) { diagnostic('record', 'owner', error); } }
  function clock(enforce = true) {
    const value = now();
    if (!Number.isFinite(value) || value < last) fail('CLOCK_ERROR');
    last = value;
    if (enforce) {
      if (!activeControl) fail('NATIVE_OWNER_CONTROL_REQUIRED');
      if (activeControl.signal?.aborted) fail('NATIVE_OWNER_ABORTED');
      if (value >= activeControl.deadline) fail('NATIVE_OWNER_DEADLINE');
    }
    return value;
  }
  function retain(value, kind) {
    if (value?.token === undefined || value.token === null || held.has(value.token)) fail('INVALID_OWNED_TOKEN');
    const role = kind === 'file' ? 'file' : [...held.values()].some(v => v.kind === 'process') ? 'companion' : 'original';
    held.set(value.token, { kind, role, attempted: false, closed: false, signaled: false, exitCode: null });
    return value;
  }
  function closeToken(token, kind) {
    const row = held.get(token);
    if (!row || row.kind !== kind) fail('UNKNOWN_OWNED_TOKEN');
    if (row.attempted) return { closed: row.closed, error: row.closed ? null : 1 };
    row.attempted = true;
    try {
      const result = api[kind === 'file' ? 'closeFile' : 'closeProcess'](token);
      row.closed = closed(result); if (!row.closed) diagnostic('close', row.role, { code: 'CLOSE_UNCONFIRMED' });
      return result;
    } catch (error) { diagnostic('close', row.role, error); throw error; }
  }
  function disposeSession() {
    if (sessionAttempted) return { closed: sessionClosed, errors: sessionClosed ? [] : [{ kind: 'process', index: 0, error: 1 }] };
    sessionAttempted = true;
    try {
      const result = api.dispose(); sessionClosed = result?.closed === true && Array.isArray(result.errors) && result.errors.length === 0;
      if (!sessionClosed) diagnostic('dispose', 'session', { code: 'SESSION_CLOSE_UNCONFIRMED' }); return result;
    } catch (error) { diagnostic('dispose', 'session', error); throw error; }
  }
  const trackedSession = {
    openFileIdentity(...args) {
      if ([...held.values()].some(v => v.kind === 'file')) fail('OWNED_FILE_CAPACITY');
      return retain(api.openFileIdentity(...args), 'file');
    },
    openProcess(...args) {
      if ([...held.values()].filter(v => v.kind === 'process').length >= 2) fail('OWNED_PROCESS_CAPACITY');
      return retain(api.openProcess(...args), 'process');
    },
    inspectProcess: (...args) => api.inspectProcess(...args),
    pollExit: (...args) => api.pollExit(...args),
    closeFile: token => closeToken(token, 'file'), closeProcess: token => closeToken(token, 'process'), dispose: disposeSession,
  };
  function event(kind, code, signal) {
    if (state[kind] !== null) { noteFailure('ORIGINAL_EVENT_REPEATED'); return; }
    let at = null; try { at = clock(false); } catch (error) { diagnostic('clock', kind, error); }
    state.alive = false; state[kind] = Object.freeze({ code, signal, at });
  }
  function read() {
    return Object.freeze({ bound: child !== null, disposed, killed, failure, deadline,
      sample_pending: pendingSample !== null, close_pending: closePending,
      state: Object.freeze({ ...state }), observation: observer?.read() ?? null, closure, failureCleanup });
  }
  function bind(ownedChild) {
    if (used) fail('NATIVE_OWNER_REPEATED'); used = true; child = ownedChild;
    activeControl = Object.freeze({ deadline, signal: null });
    try {
      if (!child || typeof child.on !== 'function' || !Number.isInteger(child.pid) || child.pid <= 0) fail('ORIGINAL_CHILD_REQUIRED');
      state.alive = true;
      child.on('exit', (code, signal) => event('exit', code, signal));
      child.on('close', (code, signal) => event('close', code, signal));
      child.on('error', () => noteFailure('ORIGINAL_CHILD_ERROR'));
      clock(); file = trackedSession.openFileIdentity(component.file.path); clock();
      original = trackedSession.openProcess(child.pid); clock();
      const port = makePrimedPort(trackedSession, { file, original }, emit);
      observer = createCompanionObserver({ component, original: { pid: child.pid, creation: original.identity.creation,
        imagePath: original.identity.imagePath, readState: () => ({ ...state }) }, port, now: () => clock(), deadline: Number.MAX_SAFE_INTEGER });
      const result = observer.admit(); emit({ kind: 'native-observation', value: result });
      if (result.failure !== null) fail(result.failure); return read();
    } catch (error) {
      // The caller's finalizer owns failure cleanup, including partial binds.
      // Do not destroy the only native exit evidence before that finalizer runs.
      noteFailure(reasonOf(error)); throw error;
    } finally { activeControl = null; }
  }
  function control(input) {
    if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline)
        || !(input.signal instanceof AbortSignal)) fail('NATIVE_OWNER_CONTROL_REQUIRED');
    return Object.freeze({ deadline: input.deadline, signal: input.signal });
  }
  async function takeSnapshot() {
    clock(); const value = await snapshot(activeControl); clock();
    if (failure !== null) fail(failure);
    const result = observer.observe(value); emit({ kind: 'native-observation', value: result });
    if (result.failure !== null) fail(result.failure);
    return { sampled: true };
  }
  function sample(input) {
    let request;
    try {
      request = control(input);
      if (pendingSample !== null || closeTask !== null || cleanupTask !== null) fail('NATIVE_OWNER_BUSY');
    } catch (error) { return Promise.reject(error); }
    const task = Promise.resolve().then(async () => {
      activeControl = request;
      try {
        if (!observer || disposed) fail('NATIVE_OWNER_NOT_BOUND');
        if (failure !== null) fail(failure);
        return await takeSnapshot();
      } catch (error) { noteFailure(reasonOf(error)); throw error; }
      finally { activeControl = null; pendingSample = null; }
    });
    pendingSample = task; return task;
  }
  function dispose() {
    if (pendingSample !== null || closePending) fail('NATIVE_OWNER_BUSY');
    return releaseLocal();
  }
  function releaseLocal() {
    if (disposed) return read();
    if (!normalConfirmed && !observationDone) fail('FAILURE_OBSERVATION_REQUIRED');
    // Each close is independent, even if observer disposal or an earlier close
    // fails. trackedSession prevents duplicate native token/session closes.
    try { if (observer) closure = observer.dispose(); } catch (error) { diagnostic('dispose', 'observer', error); }
    for (const [token, row] of [...held].reverse()) {
      if (!row.attempted) try { closeToken(token, row.kind); } catch { /* recorded; continue */ }
    }
    if (!sessionAttempted) try { disposeSession(); } catch { /* recorded; continue */ }
    disposed = true; return read();
  }
  function close(input) {
    // The first close owns one immutable request and promise, including on failure.
    if (closeTask !== null) return closeTask;
    let request;
    try {
      request = control(input);
      if (pendingSample !== null || cleanupTask !== null) fail('NATIVE_OWNER_BUSY');
    } catch (error) { return Promise.reject(error); }
    closePending = true;
    closeTask = Promise.resolve().then(async () => {
      activeControl = request;
      try {
        if (!observer || disposed) fail('NATIVE_OWNER_NOT_BOUND'); if (failure !== null) fail(failure);
        await takeSnapshot();
        for (let i = 0; i < 128; i++) {
          clock(); if (failure !== null) fail(failure);
          const result = observer.settle(); emit({ kind: 'native-observation', value: result });
          if (result.failure !== null) fail(result.failure);
          if (result.phase === 'EXIT_CONFIRMED') break;
          await wait(Math.min(10, Math.max(0, request.deadline - last)), activeControl);
        }
        clock();
        const result = observer.read();
        if (result.phase !== 'EXIT_CONFIRMED') fail('EXIT_UNCONFIRMED');
        normalConfirmed = true; releaseLocal();
        if (closure?.phase !== 'PASS' || closure.cleanup?.closed !== true || failure !== null) fail(failure ?? 'CLOSE_UNCONFIRMED');
        return closure;
      } catch (error) { noteFailure(reasonOf(error)); throw error; }
      finally { activeControl = null; closePending = false; }
    });
    return closeTask;
  }
  function cleanupFailure({ reason, deadline: requestedDeadline }) {
    if (cleanupTask !== null) return cleanupTask;
    noteFailure(reason);
    const cutoff = Number.isFinite(requestedDeadline) ? requestedDeadline : -Infinity;
    const originalPending = [pendingSample, closePending ? closeTask : null].filter(Boolean);
    // Promise admission precedes any native operation, so reentrant cleanup
    // callers observe the same task rather than issuing a second termination.
    cleanupTask = Promise.resolve().then(async () => {
      // Unknown original work retains the tokens. Caller timeouts cannot replace
      // this task or make concurrent observation/resource release safe.
      await Promise.allSettled(originalPending);
      activeControl = Object.freeze({ deadline: cutoff, signal: null });
      let polls = 0, confirmed = normalConfirmed, cutoffReached = false;
      const processRows = () => [...held].filter(([, v]) => v.kind === 'process');
      function pollHeld() {
        for (const [token, row] of processRows()) {
          if (row.attempted) continue;
          if (clock(false) >= cutoff) { cutoffReached = true; break; }
          try {
            const value = api.pollExit(token);
            if (!exact(value, ['signaled', 'exitCode']) || typeof value.signaled !== 'boolean'
                || (value.signaled ? !Number.isInteger(value.exitCode) || value.exitCode < 0 || value.exitCode > 0xffffffff : value.exitCode !== null)
                || (row.signaled && (!value.signaled || value.exitCode !== row.exitCode))) fail('INVALID_POLL');
            row.signaled = value.signaled; row.exitCode = value.exitCode;
            const timely = clock(false) < cutoff;
            emit({ kind: 'failure-native-poll', role: row.role, signaled: row.signaled, exitCode: row.exitCode, within_deadline: timely });
            if (!timely) { cutoffReached = true; break; }
          } catch (error) { diagnostic('poll', row.role, error); }
        }
      }
      function exitObserved() {
        const rows = processRows();
        const originalFact = rows.find(([, v]) => v.role === 'original')?.[1];
        return originalFact && rows.every(([, v]) => v.signaled)
          && state.exit !== null && state.close !== null
          && state.exit.code === state.close.code && state.exit.signal === state.close.signal
          && (state.exit.signal !== null || state.exit.code === originalFact.exitCode);
      }
      try {
        if (!disposed && clock(false) < cutoff) {
          pollHeld(); polls++;
          const originalRow = processRows().find(([, v]) => v.role === 'original')?.[1];
          if (!cutoffReached && clock(false) < cutoff && child && !originalRow?.signaled && state.exit === null && !killed && typeof child.kill === 'function') {
            killed = true;
            try { child.kill(); emit({ kind: 'failure-original-termination', requested: true }); }
            catch (error) { diagnostic('terminate', 'original', error); }
          }
          while (!disposed && !cutoffReached && clock(false) < cutoff && polls < 128) {
            pollHeld(); polls++;
            if (!cutoffReached && clock(false) < cutoff && exitObserved()) { confirmed = true; break; }
            await wait(Math.min(10, Math.max(0, cutoff - last)), activeControl);
          }
          // A signaled result is an observation, not permission to renew time.
          if (clock(false) >= cutoff) confirmed = false;
        }
      } catch (error) { diagnostic('failure-observation', 'owner', error); }
      finally {
        observationDone = true;
        emit({ kind: 'failure-observation-complete', confirmed, first_failure: failure });
        try { releaseLocal(); } catch (error) { diagnostic('dispose', 'owner', error); }
        activeControl = null;
      }
      failureCleanup = Object.freeze({ status: confirmed ? 'FAILURE_CLEANUP_OBSERVED' : 'FAILURE_EXIT_UNCONFIRMED',
        normal_success: false, first_failure: failure, emergency_requested: killed,
        coverage: 'ORIGINAL_AND_PREVIOUSLY_BOUND_COMPANION_ONLY',
        child_exit_observed: state.exit !== null, child_close_observed: state.close !== null,
        processes: Object.freeze(processRows().map(([, v]) => Object.freeze({ role: v.role, signaled: v.signaled, exitCode: v.exitCode }))),
        cleanup: Object.freeze({ closed: sessionClosed && [...held.values()].every(v => v.closed) }),
        errors: Object.freeze([...errors.values()].map(Object.freeze)), polls });
      emit({ kind: 'failure-cleanup', value: failureCleanup }); return failureCleanup;
    });
    return cleanupTask;
  }
  return Object.freeze({ bind, sample, close, dispose, read, noteFailure, cleanupFailure });
}
