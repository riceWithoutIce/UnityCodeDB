// Product diagnostic finalizer. Original owners/tasks only, never normal acceptance.
const codeOf = error => typeof error?.code === 'string' ? error.code : 'FINALIZER_FAILURE';
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw Object.assign(Error(code), { code }); };

export function createFailureFinalizer(options, observePhase = null) {
  if (!exact(options, ['runtime', 'binding', 'authority', 'startTask', 'sampling', 'deadline', 'now', 'clients', 'record'])
      || !Number.isFinite(options.deadline) || typeof options.now !== 'function' || typeof options.record !== 'function'
      || !Array.isArray(options.clients) || options.clients.length > 8 || options.clients.some(c => typeof c?.close !== 'function')
      || !options.startTask || typeof options.startTask.then !== 'function'
      || !exact(options.sampling, ['stop', 'settled']) || typeof options.sampling.stop !== 'function'
      || !options.sampling.settled || typeof options.sampling.settled.then !== 'function'
      || !['close', 'release'].every(k => typeof options.runtime?.[k] === 'function')
      || typeof options.binding?.cleanupFailure !== 'function' || typeof options.authority?.dispose !== 'function')
    fail('FINALIZER_OPTIONS');
  const { runtime, binding, authority, startTask, deadline, now, record } = options;
  const clients = [...options.clients];
  const phase = value => {
    if (typeof observePhase !== 'function') return;
    try { const result = observePhase(value); if (result instanceof Promise) result.catch(() => {}); } catch {}
  };
  let task = null, firstFailure = null, last = -Infinity;
  const errors = [], steps = [];
  const add = (step, error) => { errors.push({ step, code: codeOf(error) }); };
  const check = () => {
    const time = now(); if (!Number.isFinite(time) || time < last) fail('CLOCK_ERROR'); last = time;
    if (time >= deadline) fail('FINALIZER_DEADLINE'); return time;
  };
  const observedStart = Promise.resolve(startTask).then(() => ({ fulfilled: true }), error => ({ fulfilled: false, code: codeOf(error) }));
  const stopSampling = options.sampling.stop;
  const observedSampling = Promise.resolve(options.sampling.settled).then(() => ({ fulfilled: true }), error => ({ fulfilled: false, code: codeOf(error) }));
  // Observe each ORIGINAL task even when a caller times out. Never retry a
  // cleanup/release/dispose operation, nor use a later caller's cutoff.
  function within(original) {
    return new Promise((resolve, reject) => {
      let done = false, timer;
      const finish = (f, value) => { if (done) return; done = true; clearTimeout(timer); f(value); };
      const expire = () => { try { timer = setTimeout(expire, Math.max(1, Math.ceil(deadline - check()))); }
        catch (error) { finish(reject, error); } };
      Promise.resolve(original).then(value => { try { check(); finish(resolve, value); } catch (error) { finish(reject, error); } },
        error => finish(reject, error));
      expire();
    });
  }
  return Object.freeze({
    run(reason) {
      if (typeof reason !== 'string' || !/^[A-Z_]{1,64}$/.test(reason)) return Promise.reject(Object.assign(Error('FINALIZER_REASON'), { code: 'FINALIZER_REASON' }));
      if (task) return task;
      firstFailure = reason;
      task = Promise.resolve().then(async () => {
        let native = null, startSettled = false, releaseSettled = false, samplingStopped = false, samplingSettled = false, disposed = false, runtimeReleased = false;
        // This synchronous stop prevents NEW samples; its original settled
        // promise still owns any snapshot/helper that was already admitted.
        try { stopSampling(); samplingStopped = true; steps.push('sampling-stop'); } catch (error) { add('sampling-stop', error); }
        // Independent close failures do not skip original native cleanup.
        for (const [index, client] of clients.entries()) try { client.close(); steps.push('client:' + index); } catch (error) { add('client:' + index, error); }
        try { runtime.close(); steps.push('runtime-close'); } catch (error) { add('runtime-close', error); }
        // The original native owner still attempts independent token/session
        // closes after expiry; it forbids late polls/termination itself. Do not
        // skip these closes merely because the observation cutoff has expired.
        try { phase('FAILURE_NATIVE_WAIT'); native = await within(Promise.resolve().then(() => binding.cleanupFailure({ reason, deadline }))); phase('FAILURE_NATIVE_SETTLED'); steps.push('native-cleanup'); }
        catch (error) { add('native-cleanup', error); }
        try { check(); phase('FAILURE_START_WAIT'); await within(observedStart); phase('FAILURE_START_SETTLED'); startSettled = true; steps.push('original-start-settled'); }
        catch (error) { add('original-start', error); }
        // Runtime.release itself waits original request/exit/transport tasks.
        // Its rejection is expected after diagnostic cleanup; wait for that
        // exact settlement before considering local authority disposal.
        let preflightSettled=false;
        try { check(); const value=await within(binding.settlePreflight({deadline,signal:new AbortController().signal})); preflightSettled=value.status==='Settled'; } catch(error){add('original-preflight',error);}
        if (startSettled && preflightSettled) try {
          check();
          phase('FAILURE_RELEASE_WAIT'); const outcome = await within(Promise.resolve().then(() => runtime.release({ deadline, signal: new AbortController().signal }))
            .then(value => ({ value }), error => ({ error: codeOf(error) })));
          phase('FAILURE_RELEASE_SETTLED');
          releaseSettled = true; runtimeReleased = outcome.value?.status === 'Released'; steps.push('original-release-settled');
          if (outcome.error) errors.push({ step: 'runtime-release', code: outcome.error });
        } catch (error) { add('runtime-release', error); }
        // A helper may still be returning after native failure cleanup. It is
        // not part of runtime.release or WorkAdmission's business ledger.
        try { check(); phase('FAILURE_SAMPLING_WAIT'); await within(observedSampling); phase('FAILURE_SAMPLING_SETTLED'); samplingSettled = true; steps.push('original-sampling-settled'); }
        catch (error) { add('original-sampling', error); }
        let safe = false;
        try {
          check(); const b = binding.resources, r = runtime.resources;
          const noNative = native?.status === 'NO_NATIVE_SESSION' && b.launchUsed === false && r.provider.launchCount === 0;
          const observedNative = native?.status === 'FAILURE_CLEANUP_OBSERVED' && native.normal_success === false
            && native.cleanup?.closed === true && native.child_exit_observed === true && native.child_close_observed === true
            && b.nativeDisposed === true && b.spawn_pending === false;
          const work = r.work;
          const emptyWork = work !== null && typeof work === 'object'
            && ['projectInflight', 'activeQueries', 'activeObservations', 'activeMutations'].every(k => work[k] === 0);
          // A failed original bootstrap can launch its child before creating any
          // admission. A null runtime ledger alone does not prove this: the owner
          // must also confirm that no admission or client transport was created.
          const neverAdmitted = r.provider.admissionCreated === false
            && r.admission === null && work === null && r.transport === null;
          // This startup finalizer may dispose only before integration/coordinator binding;
          // unknown producers/tasks cannot be cleared by diagnostic disposal.
          // A bounded runtime.release observation is only a proof when the
          // original release task actually returned Released.  A caught
          // BACKEND_UNAVAILABLE/timeout remains unknown ownership and must
          // keep the authority alive even if the local runtime is closed.
          safe = preflightSettled && startSettled && releaseSettled && runtimeReleased && samplingStopped && samplingSettled
            && r.closed === true && r.provider.closed === true && (noNative || observedNative)
            && (emptyWork || noNative && work === null || neverAdmitted) && (r.transport === null || r.transport?.connections === 0)
            && r.integration?.phase === 'Unbound' && r.coordinator === null;
          if (runtimeReleased && preflightSettled) { disposed = true; steps.push('original-authority-already-released'); }
          else if (safe) { phase('FAILURE_AUTHORITY_WAIT'); await within(Promise.resolve().then(() => { check(); return authority.dispose(); })); phase('FAILURE_AUTHORITY_SETTLED'); disposed = true; steps.push('diagnostic-authority-dispose'); }
        } catch (error) { add('authority-gate', error); }
        // `settlement` is the bounded observation of the ORIGINAL ownership.
        // A local diagnostic disposition can only be called settled after the
        // original start/release/sampling proofs and authority disposal have
        // all completed.  Unknown child/stream ownership remains explicitly
        // UNCONFIRMED; it is never converted into a successful release.
        const result = Object.freeze({ status: disposed ? 'DIAGNOSTIC_LOCAL_RESOURCES_DISPOSED' : 'DIAGNOSTIC_DISPOSITION_UNCONFIRMED',
          settlement: disposed ? 'Settled' : 'UNCONFIRMED',
          first_failure: firstFailure, normal_success: false, service_quiesced: 'UNPROVEN', normal_release_granted: false,
          original_start_settled: startSettled, original_release_settled: releaseSettled,
          original_sampling_stopped: samplingStopped, original_sampling_settled: samplingSettled,
          native_cleanup: native, authority_disposed: disposed, steps: Object.freeze([...steps]), errors: Object.freeze([...errors]) });
        try { record(result); } catch (error) { add('diagnostic-record', error); }
        return result;
      });
      return task;
    }
  });
}
