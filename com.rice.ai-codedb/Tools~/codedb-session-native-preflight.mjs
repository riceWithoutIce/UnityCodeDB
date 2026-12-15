// One original native preflight. Factory/import do not execute a child or addon.
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { equal, ContractError } from './codedb-session-contract.mjs';
import { exact, copyData, freezeTree, decode, validateTrustedConsoleReceipt, qualificationReceiptSha256,
  validateConsoleComponent, ordinaryPath } from './codedb-console-qualification.mjs';

const owners = new WeakMap(), proofs = new WeakMap();
const error = code => new ContractError(code, code);
const need = (ok, code = 'BINDING_CONFLICT') => { if (!ok) throw error(code); };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const check = input => {
  need(Number.isFinite(input.deadline) && input.signal instanceof AbortSignal, 'INCOMPATIBLE_SCHEMA');
  const remaining = input.deadline - performance.now();
  need(remaining > 0 && remaining <= 2147483647 && !input.signal.aborted, 'STALE_OPERATION');
};
const requestKeys = ['authority', 'target', 'lifecycle_clock_binding', 'challenge', 'deadline', 'signal'];
const sameRequest = (a, b) => a.authority === b.authority && a.challenge === b.challenge && a.signal === b.signal
  && a.deadline === b.deadline && equal(a.target, b.target) && equal(a.lifecycle_clock_binding, b.lifecycle_clock_binding);

export function requireNativePreflight(owner, clock) {
  need(owners.has(owner) && owners.get(owner).clock === clock, 'INCOMPATIBLE_SCHEMA'); return owner;
}
export function consumeNativePreflight(owner, evidence, component, input) {
  const row = proofs.get(evidence), state = owners.get(owner);
  need(state && row && row.owner === owner && row.component === component && !row.used && !state.closed
    && state.settlement === 'Settled' && state.phase === 'Verified' && sameRequest(row.request, input));
  check(input); need(!input.authority.unavailable && input.authority.lifecycleClock === state.clock);
  need(equal(state.clock.binding, row.request.lifecycle_clock_binding));
  row.used = true; return component;
}

export function createNativePreflight(options) {
  need(exact(options, ['release', 'clock', 'cwd', 'environment', 'spawn', 'createObserver'])
    && typeof options.spawn === 'function' && typeof options.createObserver === 'function', 'INCOMPATIBLE_SCHEMA');
  const { release, clock, spawn, createObserver } = options;
  need(release?.manifest?.schema === 'codedb-session-backend-release/v2' && Object.isFrozen(release)
    && typeof clock?.check === 'function' && typeof clock?.deadline === 'function', 'INCOMPATIBLE_SCHEMA');
  const host = release.sources.find(row => row.path === 'Tools~/codedb-session-native-qualification-host.mjs');
  need(host && release.artifacts.qualification && release.artifacts.node, 'INCOMPATIBLE_SCHEMA');
  const cwd = options.cwd, environment = freezeTree(copyData(options.environment)); ordinaryPath(cwd.replaceAll('/', '\\'));
  need(exact(environment, ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']), 'INCOMPATIBLE_SCHEMA');
  for (const value of Object.values(environment)) ordinaryPath(value.replaceAll('/', '\\'));
  const clockBinding = freezeTree(copyData(clock.binding));
  const clockCheck = clock.check.bind(clock), clockDeadline = clock.deadline.bind(clock);
  const original = deferred(), early = deferred(); early.promise.catch(() => {});
  const state = { clock, phase: 'New', settlement: 'Pending', closed: false, attempt_count: 0, child_held: false,
    first_failure: null, request: null, result: null, promise: null };
  let owner;
  const remember = e => {
    state.first_failure ??= typeof e?.code === 'string' && e.code.length <= 128 ? e.code : 'NATIVE_PREFLIGHT_FAILURE';
    if (state.child_held) state.settlement = 'Unconfirmed';
    early.reject(error(state.first_failure));
  };
  async function run(request) {
    let child = null, childDone = false, spawnAttempted = false, session = null, token = null, cleanupOkay = true;
    let body = null, cutoff = Math.min(request.deadline, performance.now() + 20000);
    const c = Object.freeze({ deadline: cutoff, signal: request.signal });
    const active = () => { check(c); need(!state.closed && !state.first_failure, 'STALE_OPERATION'); };
    async function retain(value) {
      child = value; state.child_held = true;
      const done = deferred(), facts = { exit: null, close: null, stdout_end: false, stdout_close: false, stderr_end: false, stderr_close: false };
      let stdout = [], count = { stdout: 0, stderr: 0 };
      const complete = () => {
        if (facts.exit && facts.close && facts.stdout_end && facts.stdout_close && facts.stderr_end && facts.stderr_close) {
          childDone = true; state.child_held = false; done.resolve();
        }
      };
      need(child && typeof child.on === 'function', 'CAPABILITY_UNAVAILABLE');
      child.on('error', remember);
      for (const kind of ['exit', 'close']) child.on(kind, (code, signal) => {
        if (facts[kind]) remember(error('ORIGINAL_EVENT_REPEATED'));
        else facts[kind] = { code, signal };
        complete();
      });
      for (const name of ['stdout', 'stderr']) {
        const stream = child[name];
        if (typeof stream?.on !== 'function') { remember(error('CAPABILITY_UNAVAILABLE')); continue; }
        stream.on('data', bytes => {
          if (!(bytes instanceof Uint8Array)) { remember(error('INCOMPATIBLE_SCHEMA')); return; }
          count[name] += bytes.length;
          if (count[name] > 262144) { stdout = []; remember(error('CAPACITY_EXCEEDED')); return; }
          if (name === 'stdout' && !state.first_failure) stdout.push(Buffer.from(bytes));
        });
        stream.on('error', remember);
        for (const kind of ['end', 'close']) stream.on(kind, () => { facts[name + '_' + kind] = true; complete(); });
        stream.resume?.();
      }
      try { need(typeof child.stdin?.end === 'function', 'CAPABILITY_UNAVAILABLE'); child.stdin.on?.('error', remember); child.stdin.end(); }
      catch (e) { remember(e); }
      await done.promise;
      need(equal(facts.exit, facts.close) && facts.exit.code === 0 && facts.exit.signal === null, 'CAPABILITY_UNAVAILABLE');
      need(!state.first_failure, state.first_failure ?? 'NATIVE_PREFLIGHT_FAILURE');
      body = Buffer.concat(stdout, count.stdout);
    }
    try {
      active();
      let spawned;
      try { spawnAttempted = true; spawned = spawn(release.artifacts.node.absolute, [host.absolute], {
        cwd, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: environment }); }
      catch (e) { if (e?.child) { remember(e); await retain(e.child); } throw e; }
      if (spawned && typeof spawned.then === 'function') {
        // A sync spawn is required, but retain and observe its original late effect.
        remember(error('CAPABILITY_UNAVAILABLE'));
        try { await retain(await spawned); } catch (e) { if (e?.child && child === null) await retain(e.child); throw e; }
      } else await retain(spawned);
      active();
      need(body.length > 1 && body[body.length - 1] === 10 && !body.subarray(0, -1).includes(10)
        && !(body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf), 'INCOMPATIBLE_SCHEMA');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(0, -1));
      const receipt = validateTrustedConsoleReceipt(decode(JSON.parse(text)));
      active(); session = createObserver();
      need(session && ['openFileIdentity', 'closeFile', 'dispose'].every(k => typeof session[k] === 'function'), 'CAPABILITY_UNAVAILABLE');
      const api = Object.fromEntries(['openFileIdentity', 'closeFile', 'dispose'].map(k => [k, session[k].bind(session)]));
      // Save the original methods before another await or caller mutation.
      session = api;
      const file = session.openFileIdentity(receipt.file.path);
      if (file?.token !== undefined && file.token !== null) token = file.token;
      need(token !== null && exact(file.identity,['path','volumeId','fileId','size','sha256']) && ordinaryPath(file.identity.path)===ordinaryPath(receipt.file.path) && ['volumeId','fileId','size','sha256'].every(k=>file.identity[k]===receipt.file[k]), 'BINDING_CONFLICT');
      active();
      state.result = { receipt, component: validateConsoleComponent({ schema: 'codedb-console-component/v1',
        file: receipt.file, qualification: { policy_id: receipt.policy.id, receipt_sha256: qualificationReceiptSha256(receipt) } }) };
    } catch (e) { remember(e); }
    finally {
      if (token !== null) try { const closed = await session.closeFile(token); need(closed?.closed === true && closed.error === null, 'CLOSE_UNCONFIRMED'); }
      catch (e) { cleanupOkay = false; remember(e); }
      if (session) try { const closed = await session.dispose(); need(closed?.closed === true && Array.isArray(closed.errors) && closed.errors.length === 0, 'CLOSE_UNCONFIRMED'); }
      catch (e) { cleanupOkay = false; remember(e); }
      state.settlement = cleanupOkay && (!spawnAttempted || childDone) ? 'Settled' : 'Unconfirmed';
      try { active(); } catch (e) { remember(e); }
      if (state.first_failure || state.closed || !state.result || state.settlement !== 'Settled') {
        state.phase = state.closed ? 'Closed' : 'Failed'; state.result = null;
        original.resolve(Object.freeze({ status: state.settlement })); throw error(state.first_failure ?? 'CAPABILITY_UNAVAILABLE');
      }
      state.phase = 'Verified';
      const component = state.result.component, evidence = Object.freeze(Object.create(null));
      proofs.set(evidence, { owner, component, request, release, used: false });
      state.result = Object.freeze({ evidence, component });
      original.resolve(Object.freeze({ status: 'Settled' }));
    }
    return state.result;
  }
  owner = Object.freeze({
    verify(input) {
      try {
        need(exact(input, requestKeys), 'INCOMPATIBLE_SCHEMA');
        const captured = Object.freeze({ authority: input.authority, challenge: input.challenge, signal: input.signal, deadline: input.deadline,
          target: freezeTree(copyData(input.target)), lifecycle_clock_binding: freezeTree(copyData(input.lifecycle_clock_binding)) });
        if (state.request) { need(sameRequest(state.request, captured)); return state.promise; }
        check(captured); need(!state.closed, 'STALE_OPERATION');
        const a = captured.authority, t = captured.target;
        need(exact(t,['project_identity','binding','provider_identity','input_root','selection_verified','terminal_response_is_settlement'])
          && t.selection_verified===true && t.terminal_response_is_settlement===true
          && ordinaryPath(t.input_root.replaceAll('/','\\'))===ordinaryPath(cwd.replaceAll('/','\\'))
          && a instanceof SessionAuthority && !a.unavailable && a.lifecycleClock === clock && a.location.project_identity === t.project_identity
          && equal(a.binding, t.binding) && equal(t.provider_identity, release.manifest.provider.identity)
          && equal(captured.lifecycle_clock_binding, clockBinding) && equal(clock.binding, clockBinding)
          && captured.challenge !== null && typeof captured.challenge === 'object');
        need(clockCheck(clockDeadline(1)), 'STALE_OPERATION');
        state.request = captured; state.attempt_count = 1; state.phase = 'Running';
        const task = Promise.resolve().then(() => run(captured));
        task.catch(() => {});
        state.promise = new Promise((resolve, reject) => {
          let ended = false, timer;
          const finish = (fn, v) => { if (ended) return; ended = true; clearTimeout(timer); captured.signal.removeEventListener('abort', abort); fn(v); };
          const abort = () => { remember(error('STALE_OPERATION')); finish(reject, error('STALE_OPERATION')); };
          captured.signal.addEventListener('abort', abort, { once: true });
          timer = setTimeout(abort, Math.max(1, Math.ceil(Math.min(20000, captured.deadline - performance.now()))));
          Promise.race([task, early.promise]).then(v => { try { check(captured); need(!state.closed, 'STALE_OPERATION'); finish(resolve, v); } catch (e) { finish(reject, e); } }, e => finish(reject, e));
          if (captured.signal.aborted) abort();
        });
        return state.promise;
      } catch (e) { return Promise.reject(e); }
    },
    close() {
      if (state.closed) return;
      state.closed = true;
      if (state.phase === 'New') { state.phase = 'Closed'; state.settlement = 'Settled'; original.resolve(Object.freeze({ status: 'Settled' })); }
      else { state.phase = 'Closing'; remember(error('STALE_OPERATION')); }
    },
    get settled() { return original.promise; },
    get resources() { return Object.freeze({ phase: state.phase, attempt_count: state.attempt_count, child_held: state.child_held,
      settlement: state.settlement, first_failure: state.first_failure }); },
  });
  owners.set(owner, state); return owner;
}
