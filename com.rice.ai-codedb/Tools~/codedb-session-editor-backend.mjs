// Product composition: installed backend plus one private Editor handoff.
// No discovery, process creation or listener on import. External primitives and
// native qualification stay with the trusted caller; this module issues none.
import { prepareInstalledSessionBackend } from './codedb-session-installed-backend.mjs';
import { prepareEditorStartupHandoff } from './codedb-session-editor-startup-launcher.mjs';
import { equal, validateBinding, ContractError } from './codedb-session-contract.mjs';
import { validateEndpoint } from './codedb-session-host-contract.mjs';
import { startupPhaseObserver } from './codedb-session-startup-diagnostics.mjs';

const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw new ContractError(code, code); };
const backendKeys = ['release', 'projectRoot', 'binding', 'hostSourceId', 'clockBinding', 'systemHost', 'scan',
  'authority', 'roles', 'runtime', 'deadline', 'signal'];

// Bounds the caller only. It never treats a timeout as original IO settlement.
function within(task, input) {
  return new Promise((resolve, reject) => {
    let timer, done = false;
    const finish = (fn, value) => {
      if (done) return; done = true; clearTimeout(timer);
      input.signal?.removeEventListener('abort', abort); fn(value);
    };
    const abort = () => finish(reject, new ContractError('DRAIN_TIMEOUT', 'Original Editor handoff has not settled.'));
    const expiry = () => {
      const remaining = input.deadline - performance.now();
      if (remaining <= 0 || input.signal?.aborted) abort(); else timer = setTimeout(expiry, Math.ceil(remaining));
    };
    input.signal?.addEventListener('abort', abort, { once: true }); expiry();
    Promise.resolve(task).then(value => {
      if (performance.now() >= input.deadline || input.signal?.aborted) abort(); else finish(resolve, value);
    }, error => finish(reject, error));
  });
}

export async function prepareEditorSessionBackend(options, injected = null, observePhase = null) {
  const phase = startupPhaseObserver(observePhase);
  if (!exact(options, ['backend', 'editorStartup']) || !exact(options.backend, backendKeys)
      || !exact(options.editorStartup, ['maxLeaseMs', 'issueSecret', 'openInheritedChannel'])
      || !Number.isSafeInteger(options.editorStartup.maxLeaseMs) || options.editorStartup.maxLeaseMs <= 0
      || options.editorStartup.maxLeaseMs > 30000
      || typeof options.editorStartup.issueSecret !== 'function' || typeof options.editorStartup.openInheritedChannel !== 'function'
      || !Number.isFinite(options.backend.deadline) || !(options.backend.signal instanceof AbortSignal)
      || injected !== null && (!exact(injected, ['prepareInstalledBackend']) || typeof injected.prepareInstalledBackend !== 'function'))
    fail('INCOMPATIBLE_SCHEMA');
  validateBinding(options.backend.binding);
  validateEndpoint(options.backend.runtime?.endpoint);
  const endpoint = structuredClone(options.backend.runtime.endpoint), binding = structuredClone(options.backend.binding);
  if (!equal(endpoint.binding, binding)) fail('BINDING_CONFLICT');
  const projectIdentity = endpoint.project_identity, deadline = options.backend.deadline, signal = options.backend.signal;
  const { maxLeaseMs, issueSecret, openInheritedChannel } = options.editorStartup;
  const prepare = injected?.prepareInstalledBackend ?? prepareInstalledSessionBackend;
  let handoff = null, verification = null, started = false, closed = false, controller = null;
  let cleanupTask = null, cleanupInput = null, releaseTask = null, releaseInput = null, releaseMode = null;
  let cleanupHandoffSettlement = 'NotStarted';
  const closeEditor = () => {
    closed = true; controller?.abort(); handoff?.close();
  };
  const editor = Object.freeze({ grantId: 'Editor', verify(input) {
    phase('EDITOR_VERIFY');
    if (verification || closed) return Promise.reject(new ContractError('EDITOR_OFFLINE', 'Original Editor handoff already used or closed.'));
    if (!exact(input, ['authority', 'challenge', 'deadline', 'signal', 'editor_principal_id'])
        || !Number.isFinite(input.deadline) || !(input.signal instanceof AbortSignal)
        || !/^[0-9a-f]{32}$/.test(input.editor_principal_id))
      return Promise.reject(new ContractError('INCOMPATIBLE_SCHEMA', 'Exact original startup request required.'));
    // The actual runtime creates this authority and issues the principal before
    // verify is called. Do not construct a second authority to break this cycle.
    controller = new AbortController();
    const controls = Object.freeze({ deadline: Math.min(deadline, input.deadline),
      signal: AbortSignal.any([signal, input.signal, controller.signal]) });
    const check = () => { if (controls.signal.aborted || performance.now() >= controls.deadline) fail('STALE_OPERATION'); };
    const abort = () => closeEditor();
    controls.signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(closeEditor, Math.max(1, Math.ceil(controls.deadline - performance.now())));
    verification = (async () => {
      try {
        check();
        handoff = await prepareEditorStartupHandoff({ authority: input.authority, projectIdentity, binding,
          grantId: 'Editor', maxLeaseMs,
          async issueSecret() { check(); const secret = await issueSecret(controls); check(); return secret; },
          openInheritedChannel(packet) {
            check();
            // Acquisition is awaited by the original handoff, which owns even a
            // channel returned after cancellation; never throw away that stream.
            return openInheritedChannel(Object.freeze({ ...packet, ...controls }));
          } });
        if (closed || controls.signal.aborted) handoff.close();
        check(); const issued = await handoff.issue(); check();
        return await issued.editor.verify(Object.freeze({ ...input, ...controls }));
      } finally {
        clearTimeout(timer); controls.signal.removeEventListener('abort', abort);
        handoff?.close();
      }
    })();
    return verification;
  } });
  const installed = await prepare({ ...options.backend, editor }, null, phase);
  const backend = installed.backend;
  const settleEditor = async () => {
    phase('EDITOR_SETTLEMENT_WAIT');
    if (verification) await verification.catch(() => {});
    if (handoff) await handoff.settled;
    phase('EDITOR_SETTLED');
  };
  return Object.freeze({ ...installed, backend: Object.freeze({ ...backend,
    start(input) {
      if (started || closed) return Promise.reject(new ContractError('EDITOR_OFFLINE', 'Backend start cannot replace the original handoff.'));
      started = true;
      return backend.start(input).catch(error => { closeEditor(); throw error; });
    },
    close() { closeEditor(); return backend.close(); },
    release(input) {
      if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline) || !(input.signal instanceof AbortSignal))
        return Promise.reject(new ContractError('INCOMPATIBLE_SCHEMA', 'Exact original release request required.'));
      if (releaseMode === 'Restart' || releaseInput && (input.deadline !== releaseInput.deadline || input.signal !== releaseInput.signal))
        return Promise.reject(new ContractError('BINDING_CONFLICT', 'Original release cutoff cannot be renewed.'));
      if (!releaseTask) {
        releaseMode = 'Ordinary'; releaseInput = Object.freeze({ ...input }); closeEditor();
        releaseTask = (async () => { await within(settleEditor(), releaseInput); return backend.release(releaseInput); })();
      }
      return releaseTask;
    },
    releaseForRestart(input) {
      if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline) || !(input.signal instanceof AbortSignal))
        return Promise.reject(new ContractError('INCOMPATIBLE_SCHEMA', 'Exact original restart release request required.'));
      if (releaseMode === 'Ordinary' || cleanupTask || typeof backend.releaseForRestart !== 'function'
          || releaseInput && (input.deadline !== releaseInput.deadline || input.signal !== releaseInput.signal))
        return Promise.reject(new ContractError('BINDING_CONFLICT', 'Original restart release purpose/cutoff cannot change.'));
      if (!releaseTask) {
        if (input.signal.aborted || performance.now() >= input.deadline)
          return Promise.reject(new ContractError('DRAIN_TIMEOUT', 'Original restart release expired.'));
        releaseMode = 'Restart'; releaseInput = Object.freeze({ ...input }); closeEditor();
        releaseTask = (async () => {
          await within(settleEditor(), releaseInput);
          return within(Promise.resolve().then(() => backend.releaseForRestart(releaseInput)), releaseInput);
        })();
      }
      return releaseTask;
    },
    cleanupFailure(input) {
      if (!exact(input, ['reason', 'deadline']) || !/^[A-Z_]{1,64}$/.test(input.reason) || !Number.isFinite(input.deadline))
        return Promise.reject(new ContractError('INCOMPATIBLE_SCHEMA', 'Exact original cleanup request required.'));
      if (cleanupInput && (input.reason !== cleanupInput.reason || input.deadline !== cleanupInput.deadline))
        return Promise.reject(new ContractError('BINDING_CONFLICT', 'Original cleanup cutoff cannot be renewed.'));
      if (!cleanupTask) {
        cleanupInput = Object.freeze({ ...input }); closeEditor(); backend.close();
        // Native/runtime failure cleanup must not wait for the private channel
        // to close: inherited stdio may not deliver that event on Windows.
        // The backend finalizer still owns its original start/writer safety
        // gates; this only removes an unrelated prerequisite before it runs.
        cleanupHandoffSettlement = 'Unconfirmed';
        const originalEditorSettled = settleEditor();
        originalEditorSettled.then(() => { cleanupHandoffSettlement = 'Settled'; },
          () => { cleanupHandoffSettlement = 'Failed'; });
        cleanupTask = Promise.resolve().then(() => backend.cleanupFailure(cleanupInput, originalEditorSettled));
      }
      return cleanupTask;
    },
    get resources() { return Object.freeze({ ...backend.resources, editorStartup: Object.freeze({
      verification_used: verification !== null, closed, handoff: handoff?.resources ?? null,
      cleanup_handoff_settlement: cleanupHandoffSettlement }) }); }
  }) });
}
