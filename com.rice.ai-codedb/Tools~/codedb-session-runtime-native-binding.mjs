import {exact as dataExact, copyData, freezeTree} from './codedb-console-qualification.mjs';
import { requireNativePreflight, consumeNativePreflight } from './codedb-session-native-preflight.mjs';
// Product startup/native ownership binding. No fs, addon load, discovery,
// queue or listener. Original opaque native preflight and Editor proof are
// combined here; a historical experiment profile is never accepted.
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { canonical, hashBytes, equal, ContractError, validateDefinition } from './codedb-session-contract.mjs';
import { createNativeOwner } from './codedb-session-native-owner.mjs';
import { prepareControlledLauncher, ordinaryPath } from './codedb-session-controlled-launcher.mjs';

const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw new ContractError(code, code); };
const copy = v => {
  const result = structuredClone(v);
  const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } };
  freeze(result); return result;
};
const control = input => {
  if (!Number.isFinite(input.deadline) || !(input.signal instanceof AbortSignal)) fail('INCOMPATIBLE_SCHEMA');
  if (input.signal.aborted || performance.now() >= input.deadline) fail('STALE_OPERATION');
};
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
// Bound the caller, retain the original task. Timeout never creates a replacement
// close or renews the original operation cutoff. Startup has its own cutoff;
// it is not a lifetime expiry for the persistent backend.
function bounded(task, input) {
  return new Promise((resolve, reject) => {
    let ended = false, timer;
    const finish = (fn, value) => {
      if (ended) return; ended = true; clearTimeout(timer); input.signal.removeEventListener('abort', abort); fn(value);
    };
    const abort = () => finish(reject, new ContractError('STALE_OPERATION', 'Original cutoff/cancellation'));
    const expiry = () => {
      const remaining = input.deadline - performance.now();
      if (remaining > 0 && !input.signal.aborted) timer = setTimeout(expiry, Math.ceil(remaining)); else abort();
    };
    timer = setTimeout(expiry, Math.max(1, Math.ceil(input.deadline - performance.now())));
    input.signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(task).then(value => {
      try { control(input); finish(resolve, value); } catch (error) { finish(reject, error); }
    }, error => finish(reject, error));
    if (input.signal.aborted || performance.now() >= input.deadline) abort();
  });
}

export async function prepareRuntimeNativeBinding(options, observePhase = null) {
  const phase = value => {
    if (typeof observePhase !== 'function') return;
    try { const result = observePhase(value); if (result instanceof Promise) result.catch(() => {}); } catch {}
  };
  if (!exact(options, ['launcher', 'clock', 'editor', 'native'])
      || !exact(options.editor, ['verify']) || typeof options.editor.verify !== 'function'
      || !exact(options.native, ['preflight', 'createSession', 'snapshot', 'now', 'deadline', 'record', 'wait'])
      || ['createSession', 'snapshot', 'now', 'record', 'wait'].some(k => typeof options.native[k] !== 'function')
      || options.native.deadline !== options.launcher?.deadline
      || !options.clock || !['deadline', 'check'].every(k => typeof options.clock[k] === 'function')) fail('INCOMPATIBLE_SCHEMA');
  const native = Object.freeze({ ...options.native, preflight: requireNativePreflight(options.native.preflight, options.clock) });
  let component = null;
  const clock = options.clock, clockBinding = copy(clock.binding), verifyEditor = options.editor.verify;
  const descriptor = copy(options.launcher.descriptor), c = descriptor.context;
  if (clockBinding.clock_contract !== 'qpc-ticks-v1' || c?.domain_id !== clockBinding.domain_id
      || String(c?.frequency) !== clockBinding.frequency) fail('BINDING_CONFLICT');
  const target = copy({ project_identity: c.project_identity, binding: c.binding, provider_identity: c.provider_identity,
    input_root: c.project_root, selection_verified: true, terminal_response_is_settlement: true });
  let authority = null, qualified = false, startUsed = false, launchUsed = false;
  let editorLease = null, startControl = null, originalChild = null, nativeOwner = null;
  let firstFailure = null, releaseTask = null, releaseInput = null, released = false, normalExit = false;
  let failureCleanupTask = null, failureCleanupInput = null;
  let nativeResult = null, childObservable = false, spawnTask = null, spawnSettled = true;
  let argvSha256 = null;
  let nativeBoundObserved = false;
  const exit = deferred(), transport = deferred();
  const childFacts = { exit: null, close: null, stdout_end: false, stderr_end: false, stdout_close: false, stderr_close: false };
  const remember = error => { firstFailure ??= typeof error?.code === 'string' ? error.code : 'NATIVE_BINDING_FAILURE'; };
  function checkStreams() {
    if (childFacts.close && childFacts.stdout_end && childFacts.stderr_end && childFacts.stdout_close && childFacts.stderr_close) transport.resolve();
  }
  function captureChild(child) {
    originalChild = child;
    if (!child || typeof child.on !== 'function') fail('CAPABILITY_UNAVAILABLE');
    child.on('exit', (code, signal) => {
      if (childFacts.exit) { remember({ code: 'ORIGINAL_EVENT_REPEATED' }); return; }
      childFacts.exit = Object.freeze({ code, signal }); exit.resolve();
    });
    child.on('close', (code, signal) => {
      if (childFacts.close) { remember({ code: 'ORIGINAL_EVENT_REPEATED' }); return; }
      childFacts.close = Object.freeze({ code, signal }); checkStreams();
    });
    child.on('error', error => remember(error));
    if (typeof child.stdout?.on !== 'function' || typeof child.stderr?.on !== 'function') fail('CAPABILITY_UNAVAILABLE');
    for (const [name, stream] of [['stdout', child.stdout], ['stderr', child.stderr]]) {
      stream.on('end', () => { childFacts[name + '_end'] = true; checkStreams(); });
      stream.on('close', () => { childFacts[name + '_close'] = true; checkStreams(); });
    }
    childObservable = true;
  }
  function retainSpawnedChild(child) {
    let observationError = null;
    try { captureChild(child); } catch (error) { observationError = error; }
    // Native exit observation/termination does not require usable stdio. Even a
    // partial ChildProcess must reach the original owner before shape rejection.
    try { nativeOwner.bind(child); nativeBoundObserved = true; } catch (error) { observationError ??= error; }
    if (observationError) throw observationError;
  }
  // Capture the actual capability functions before the asynchronous preflight.
  const spawn = options.launcher.adapters.spawn;
  const launcher = await prepareControlledLauncher({ ...options.launcher, adapters: {
    ...options.launcher.adapters,
    spawn(executable, argv, spawnOptions) {
      // Create the native session lazily. Rejected startup creates no session.
      argvSha256 = hashBytes(Buffer.from(JSON.stringify(argv), 'utf8'));
      const session = native.createSession();
      try { nativeOwner = createNativeOwner({ component, session, snapshot: native.snapshot,
        now: native.now, deadline: native.deadline, record: native.record, wait: native.wait }); }
      catch (error) { try { session.dispose(); } catch { /* keep original failure */ } throw error; }
      let child;
      try { child = spawn(executable, argv, spawnOptions); }
      catch (error) {
        // A trusted primitive may report an already acquired partial child.
        // Retain it; its failure cannot make ownership disappear.
        if (error?.child) {
          try { retainSpawnedChild(error.child); } catch { /* native owner retains partial tokens */ }
        }
        throw error;
      }
      if (child && typeof child.then === 'function') {
        // Async spawn is NEVER accepted as a valid startup. Nevertheless its
        // one original settlement is owned, including rejection/late child.
        spawnSettled = false;
        spawnTask = Promise.resolve(child).then(retainSpawnedChild).catch(error => {
          if (error?.child && originalChild === null) try { retainSpawnedChild(error.child); } catch { /* retained */ }
          remember(error);
        }).finally(() => { spawnSettled = true; });
        fail('CAPABILITY_UNAVAILABLE');
      }
      retainSpawnedChild(child); return child;
    }
  } }, observePhase);
  const start = input => {
    if (startUsed) return Promise.reject(new TypeError('Native startup verification is single-use.'));
    startUsed = true;
    // Capture exact data and original capabilities before scheduling any work.
    let original;
    try {
      if(!dataExact(input,['authority','target','lifecycle_clock_binding','challenge','deadline','signal']))fail('INCOMPATIBLE_SCHEMA');
      original=Object.freeze({authority:input.authority,target:freezeTree(copyData(input.target)),lifecycle_clock_binding:freezeTree(copyData(input.lifecycle_clock_binding)),
        challenge:input.challenge,deadline:input.deadline,signal:input.signal});
    }catch(error){return Promise.reject(error);}
    const request = Object.freeze({ ...original, deadline: Math.min(original.deadline, native.deadline) });
    const task = Promise.resolve().then(async () => {
      control(request);
      if (!dataExact(original, ['authority', 'target', 'lifecycle_clock_binding', 'challenge', 'deadline', 'signal'])
          || !(original.authority instanceof SessionAuthority) || original.authority.unavailable
          || !equal(original.target, target) || original.authority.location.project_identity !== target.project_identity
          || !equal(original.authority.binding, target.binding) || original.authority.lifecycleClock !== clock
          || !equal(original.lifecycle_clock_binding, clockBinding)) fail('BINDING_CONFLICT');
      authority = original.authority;
      // Validate availability through the original clock object, never a fake
      // conversion from a fresh performance.now(). This is not production R1.
      if (!clock.check(clock.deadline(1000))) fail('STALE_OPERATION');
      const preflightRequest=Object.freeze({ authority, target, lifecycle_clock_binding:clockBinding, challenge:original.challenge,
        deadline:request.deadline, signal:request.signal });
      const nativeQualification=await native.preflight.verify(preflightRequest);
      phase('NATIVE_PREFLIGHT_VERIFIED');
      control(request);
      const editor = await verifyEditor(Object.freeze({ authority, challenge: original.challenge, deadline: request.deadline, signal: request.signal }));
      control(request);
      if (!exact(editor, ['project_identity', 'binding', 'challenge', 'editor_session_request', 'editor_principal_id'])
          || editor.challenge !== original.challenge || editor.project_identity !== target.project_identity || !equal(editor.binding, target.binding)) fail('BINDING_CONFLICT');
      const lease = editor.editor_session_request;
      if (!exact(lease, ['project_identity', 'binding', 'role', 'lease_deadline', 'lease_observed_at', 'recover_drain_id'])
          || lease.project_identity !== target.project_identity || !equal(lease.binding, target.binding) || lease.role !== 'Editor'
          || lease.recover_drain_id !== null || !Number.isFinite(lease.lease_deadline)
          || lease.lease_deadline <= performance.now()) fail('EDITOR_OFFLINE');
      phase('EDITOR_RESPONSE_VALIDATED');
      validateDefinition(lease.lease_observed_at, 'snapshot-wire', 'time');
      validateDefinition(editor.editor_principal_id, 'snapshot-wire', 'id');
      if (Date.parse(lease.lease_observed_at) > Date.now()) fail('EDITOR_OFFLINE');
      editorLease = copy(lease); startControl = Object.freeze({ deadline: Math.min(request.deadline, lease.lease_deadline), signal: request.signal });
      control(startControl);
      component=consumeNativePreflight(native.preflight,nativeQualification.evidence,nativeQualification.component,preflightRequest);
      phase('EDITOR_VERIFIED'); phase('NATIVE_PREFLIGHT_CONSUMED');
      qualified = true;
      return Object.freeze({ project_identity: target.project_identity, binding: target.binding, provider_identity: target.provider_identity,
        lifecycle_clock_binding: clockBinding, challenge: original.challenge, editor_session_request: editorLease, editor_principal_id: editor.editor_principal_id });
    }).catch(error => { remember(error); throw error; });
    return bounded(task, request).catch(error => { qualified = false; native.preflight.close(); remember(error); throw error; });
  };
  function launch(input) {
    if (launchUsed) fail('CAPABILITY_UNAVAILABLE'); launchUsed = true;
    try {
      if (!qualified || firstFailure || !authority || authority.unavailable) fail('CAPABILITY_UNAVAILABLE');
      control(startControl);
      // The prepared launcher validates exact profile/target before spawn.
      phase('PROVIDER_LAUNCH');
      const result = launcher.launch(input);
      phase('PROVIDER_SPAWN_RETURNED');
      if (nativeBoundObserved) phase('NATIVE_BOUND');
      return result;
    } catch (error) { remember(error); throw error; }
  }
  function releaseResources(input) {
    try {
      control(input);
      if (!exact(input, ['authority', 'providerOwner', 'process_exit', 'transport_close', 'challenge', 'deadline', 'signal'])
          || input.authority !== authority || !launchUsed || !input.providerOwner
          || input.providerOwner.resources?.launchCount !== 1) fail('BINDING_CONFLICT');
      if (releaseInput && (input.authority !== releaseInput.authority || input.providerOwner !== releaseInput.providerOwner
          || input.challenge !== releaseInput.challenge || input.deadline !== releaseInput.deadline || input.signal !== releaseInput.signal)) fail('BINDING_CONFLICT');
    } catch (error) { return Promise.reject(error); }
    if (!releaseTask) {
      releaseInput = Object.freeze({ ...input });
      const request = releaseInput;
      releaseTask = Promise.resolve().then(async () => {
        if ((await native.preflight.settled).status !== 'Settled') fail('CAPABILITY_UNAVAILABLE');
        if (!nativeOwner) fail('CAPABILITY_UNAVAILABLE');
        if (spawnTask) await spawnTask;
        if (!originalChild || !childObservable) {
          // Dispose an allocated native session even when spawn returned no
          // usable ChildProcess. Unknown process disposition is NOT released.
          nativeResult = await nativeOwner.cleanupFailure({ reason: firstFailure ?? 'PARTIAL_LAUNCH', deadline: request.deadline });
          fail('CAPABILITY_UNAVAILABLE');
        }
        if (request.providerOwner.resources.childHeld) {
          const [actualExit, actualClose] = await Promise.all([request.providerOwner.processExited, request.providerOwner.transportClosed]);
          if (actualExit !== input.process_exit || actualClose !== input.transport_close || actualExit.source !== actualClose.source
              || actualClose.stdout_ended !== true || actualClose.stderr_ended !== true || actualClose.child_closed !== true) fail('BINDING_CONFLICT');
        } else {
          // Partial native bind can throw before host captures the child. Its
          // original native owner still owns cleanup; never substitute a PID.
          if (input.process_exit !== null || input.transport_close !== null) fail('BINDING_CONFLICT');
          nativeOwner.noteFailure(firstFailure ?? 'PARTIAL_LAUNCH');
          originalChild.stdin?.end?.(); originalChild.stdout?.resume?.(); originalChild.stderr?.resume?.();
          nativeResult = await nativeOwner.cleanupFailure({ reason: firstFailure ?? 'PARTIAL_LAUNCH', deadline: request.deadline });
        }
        await Promise.all([exit.promise, transport.promise]); control(request);
        const facts = childFacts;
        if (!equal(facts.exit, facts.close) || input.process_exit && (input.process_exit.code !== facts.exit.code || input.process_exit.signal !== facts.exit.signal)) fail('BINDING_CONFLICT');
        if (!nativeResult && !firstFailure && facts.exit.code === 0 && facts.exit.signal === null) {
          try {
            nativeResult = await nativeOwner.close(Object.freeze({ deadline: request.deadline, signal: request.signal }));
            normalExit = nativeResult.phase === 'PASS' && nativeResult.cleanup?.closed === true;
          } catch (error) { remember(error); }
        }
        if (!normalExit && !nativeResult?.status) {
          nativeResult = await nativeOwner.cleanupFailure({ reason: firstFailure ?? 'ORIGINAL_EXIT_FAILED', deadline: request.deadline });
        }
        control(request);
        // Failure cleanup proves only the original and PREVIOUSLY BOUND
        // companion. It cannot prove absence of an unknown late descendant or
        // promote partial launch/abnormal exit into this normal release gate.
        if (!normalExit) fail('CAPABILITY_UNAVAILABLE');
        if (nativeOwner.read().disposed !== true) fail('CAPABILITY_UNAVAILABLE');
        released = true;
        return Object.freeze({ project_identity: target.project_identity, binding: target.binding,
          challenge: input.challenge, resources_released: true });
      }).catch(error => { remember(error); throw error; });
    }
    return bounded(releaseTask, releaseInput);
  }
  return Object.freeze({ target, launch,
    settlePreflight(input) { native.preflight.close(); return bounded(native.preflight.settled,input).then(result=>{if(result.status!=='Settled')fail('CAPABILITY_UNAVAILABLE');return result;}); },
    qualification: Object.freeze({ verifyStart: start, releaseResources }),
    cleanupFailure(input) {
      if (!exact(input, ['reason', 'deadline']) || typeof input.reason !== 'string'
          || !/^[A-Z_]{1,64}$/.test(input.reason) || !Number.isFinite(input.deadline)) fail('INCOMPATIBLE_SCHEMA');
      remember({ code: input.reason }); qualified = false;
      if (failureCleanupInput && (input.reason !== failureCleanupInput.reason || input.deadline !== failureCleanupInput.deadline))
        fail('BINDING_CONFLICT');
      if (failureCleanupTask) return failureCleanupTask;
      failureCleanupInput = Object.freeze({ ...input });
      native.preflight.close();
      const preflightSettled=bounded(native.preflight.settled,{deadline:input.deadline,signal:new AbortController().signal});
      if (!nativeOwner) {
        failureCleanupTask = preflightSettled.then(value=>Object.freeze({ status:value.status==='Settled'?'NO_NATIVE_SESSION':'PREFLIGHT_UNCONFIRMED', normal_success:false }));
        return failureCleanupTask;
      }
      const clean = () => nativeOwner.cleanupFailure({ reason: firstFailure, deadline: failureCleanupInput.deadline });
      // Startup cancellation cannot cancel required cleanup of an already
      // created original child. This separate explicit cleanup cutoff is fixed
      // on first use and never renewed by subsequent callers.
      const nativeCleanup = spawnTask ? bounded(spawnTask.then(clean), {
        deadline: failureCleanupInput.deadline, signal: new AbortController().signal }) : clean();
      failureCleanupTask=Promise.all([preflightSettled,nativeCleanup]).then(([value,result])=>value.status==='Settled'?result:Object.freeze({status:'PREFLIGHT_UNCONFIRMED',normal_success:false}));
      return failureCleanupTask;
    },
    async sample(input) {
      if (!exact(input, ['deadline', 'signal'])) fail('INCOMPATIBLE_SCHEMA');
      control(input);
      if (!nativeOwner || released) fail('CAPABILITY_UNAVAILABLE');
      try { return await nativeOwner.sample(input); } catch (error) { remember(error); throw error; }
    },
    get resources() { return Object.freeze({ startUsed, qualified, launchUsed, childHeld: originalChild !== null,
      nativeBound: nativeOwner?.read().bound ?? false, nativeDisposed: nativeOwner?.read().disposed ?? false,
      released, normal_exit: normalExit, spawn_pending: !spawnSettled, firstFailure, native_result: nativeResult,
      child_facts: copy(childFacts), preflight: native.preflight.resources,
      descriptor_sha256: hashBytes(Buffer.from(canonical(descriptor))), argv_sha256: argvSha256 }); }
  });
}
