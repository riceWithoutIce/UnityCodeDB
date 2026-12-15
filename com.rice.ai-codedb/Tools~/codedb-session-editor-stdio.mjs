// Dedicated redirected startup stdin/stdout only. No discovery, listener, launch,
// filesystem, environment access or IO on import. Never use process log streams.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { Duplex, Readable } from 'node:stream';
import { canonical, equal, validateBinding, ContractError } from './codedb-session-contract.mjs';
import { validateEndpoint, validateRoleCapability, validateMcpCapability } from './codedb-session-host-contract.mjs';
import { prepareEditorSessionBackend } from './codedb-session-editor-backend.mjs';
import { startupPhaseObserver } from './codedb-session-startup-diagnostics.mjs';

const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const error = code => new ContractError(code, code);
const fail = code => { throw error(code); };
const methods = (value, names) => value && names.every(name => typeof value[name] === 'function');
let inheritedStdioOpened = false;

/** Explicitly take ownership of startup IO over fd 0/1 in the trusted child.
 * Node process.stdout has a dummy _destroy that can emit close without closing
 * its OS descriptor. Track fd 0 through explicit fs.read/fs.close callbacks and
 * fd 1 through fs.WriteStream autoClose. ReadStream cannot own numeric fd 0 on
 * affected Node releases because its internal close path treats 0 as falsy.
 * On Windows, libuv fs.close deliberately retains standard descriptors 0..2.
 * Stream settlement revokes startup IO; it does NOT prove descriptor/peer EOF.
 * The original host owns these fixed descriptors until its separately observed
 * process exit. Never require EBADF here or promote callbacks to OS close proof.
 * The child must not also access process.stdin/stdout or write logs to fd 1.
 * No stream is opened until this function is explicitly called.
 *
 * const { input, output } = openEditorInheritedStdio();
 * await prepareEditorStdioBackend({ backend, input, output, maxLeaseMs });
 */
export function openEditorInheritedStdio(injected = null) {
  if (injected !== null && (!exact(injected, ['read', 'close', 'createWriteStream'])
      || !['read', 'close', 'createWriteStream'].every(key => typeof injected[key] === 'function')))
    fail('INCOMPATIBLE_SCHEMA');
  if (inheritedStdioOpened) fail('EDITOR_STARTUP_HANDOFF_REPEATED');
  inheritedStdioOpened = true;
  const api = injected === null ? { read: fs.read, close: fs.close, createWriteStream: fs.createWriteStream } : { ...injected };
  let reading = false, destroyCallback = null, closing = false, destroyIssue = null;
  const closeOriginal = () => {
    if (reading || !destroyCallback || closing) return;
    closing = true;
    let done = false;
    const finished = issue => {
      if (done) return; done = true;
      const callback = destroyCallback; destroyCallback = null;
      callback(destroyIssue ?? issue);
    };
    try { api.close(0, finished); } catch (issue) { finished(issue); }
  };
  const input = new Readable({ highWaterMark: 8192, autoDestroy: true, emitClose: true,
    read(size) {
      if (reading || destroyCallback) return;
      reading = true;
      const bytes = Buffer.alloc(Math.min(Math.max(size, 1), 8192)); let done = false;
      const finished = (issue, count) => {
        if (done) return; done = true; reading = false;
        if (destroyCallback) { destroyIssue ??= issue; closeOriginal(); return; }
        if (issue) { this.destroy(issue); return; }
        if (!Number.isSafeInteger(count) || count < 0 || count > bytes.length) {
          this.destroy(error('EDITOR_OFFLINE')); return;
        }
        this.push(count === 0 ? null : bytes.subarray(0, count));
      };
      try { api.read(0, bytes, 0, bytes.length, null, finished); } catch (issue) { finished(issue); }
    },
    destroy(issue, callback) { destroyIssue = issue; destroyCallback = callback; closeOriginal(); }
  });
  const output = api.createWriteStream(null, { fd: 1, autoClose: true, emitClose: true, highWaterMark: 8192 });
  return Object.freeze({ input, output });
}

/** Supplies the existing Editor backend's trusted primitive ports. The launcher
 * already owns these private pipes. The offer is confidential to that channel,
 * not authentication for a public listener, and grants no runtime qualification.
 */
export function createEditorStdioStartup(options, observePhase = null) {
  const phase = startupPhaseObserver(observePhase);
  if (!exact(options, ['input', 'output', 'projectIdentity', 'binding', 'maxLeaseMs', 'deadline', 'signal'])
      || options.input === options.output
      || !methods(options.input, ['on', 'off', 'pause', 'resume', 'destroy'])
      || !methods(options.output, ['on', 'off', 'write', 'destroy'])
      || options.input._isStdio === true || options.output._isStdio === true
      || typeof options.projectIdentity !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(options.projectIdentity)
      || !Number.isSafeInteger(options.maxLeaseMs) || options.maxLeaseMs <= 0 || options.maxLeaseMs > 30000
      || !Number.isFinite(options.deadline) || !(options.signal instanceof AbortSignal)) fail('INCOMPATIBLE_SCHEMA');
  validateBinding(options.binding);
  const input = options.input, output = options.output, projectIdentity = options.projectIdentity;
  const binding = structuredClone(options.binding), maxLeaseMs = options.maxLeaseMs;
  let deadline = options.deadline, timer, closed = false, failure = null;
  let secret = null, secretUsed = false, openUsed = false, channel = null, delivery = null;
  let inputClosed = false, outputClosed = false, pendingWrites = 0, destroyCallback = null;
  let resolveSettled;
  const settled = new Promise(resolve => { resolveSettled = resolve; });
  const signals = new Set();
  const check = () => {
    if (closed || [...signals].some(signal => signal.aborted) || performance.now() >= deadline) fail('EDITOR_OFFLINE');
  };
  // A pre-revoked call never consumes the caller's still-owned pipes.
  if (options.signal.aborted || performance.now() >= deadline || input.destroyed || output.destroyed) fail('EDITOR_OFFLINE');
  const detachControls = () => {
    clearTimeout(timer);
    for (const signal of signals) signal.removeEventListener('abort', aborted);
  };
  const settle = () => {
    if (!closed || !inputClosed || !outputClosed || pendingWrites !== 0) return;
    detachControls();
    input.off('data', data); input.off('end', ended);
    // Retain original error sinks through close, including late original IO.
    const callback = destroyCallback; destroyCallback = null;
    // These are original stream events/callbacks. Windows standard handles are
    // retained by the original host, whose exit is a separate owner obligation.
    resolveSettled(Object.freeze({ input_closed: true, output_closed: true, writes_settled: true }));
    callback?.(null);
  };
  const close = reason => {
    if (!closed) {
      closed = true; failure ??= reason?.code ?? null; secret = null; delivery = null; detachControls();
      // A destroy request is not proof of original close or write settlement.
      try { if (!inputClosed) input.destroy(); } catch { /* ownership stays unknown */ }
      try { if (!outputClosed) output.destroy(); } catch { /* ownership stays unknown */ }
    }
    settle();
  };
  const revoke = reason => {
    close(reason);
    if (channel && !channel.destroyed) channel.destroy(reason);
  };
  const aborted = () => revoke(error('EDITOR_OFFLINE'));
  const expiry = () => {
    const remaining = deadline - performance.now();
    if (remaining <= 0) aborted(); else timer = setTimeout(expiry, Math.ceil(remaining));
  };
  const bindControl = control => {
    if (!exact(control, ['deadline', 'signal']) || !Number.isFinite(control.deadline) || !(control.signal instanceof AbortSignal))
      fail('INCOMPATIBLE_SCHEMA');
    deadline = Math.min(deadline, control.deadline);
    if (!signals.has(control.signal)) {
      signals.add(control.signal); control.signal.addEventListener('abort', aborted, { once: true });
    }
    clearTimeout(timer);
    try { check(); }
    catch (issue) { revoke(issue); throw issue; }
    expiry();
  };
  function data(bytes) {
    if (!channel || closed) return;
    if (!channel.push(bytes)) input.pause();
  }
  function ended() { if (channel && !closed) channel.push(null); }
  const originalClosed = () => {
    close();
    // A peer's normal close is not an error event. The existing startup owner
    // decides whether it received its authenticated response before that close.
    if (channel && !channel.destroyed) channel.destroy();
    settle();
  };
  input.on('close', () => { inputClosed = true; originalClosed(); });
  output.on('close', () => { outputClosed = true; originalClosed(); });
  input.on('error', () => revoke(error('EDITOR_OFFLINE')));
  output.on('error', () => revoke(error('EDITOR_OFFLINE')));
  input.pause();
  bindControl({ deadline, signal: options.signal });

  // The callback, not write's return value or a drain event, settles this IO.
  const writeOriginal = (bytes, callback) => {
    let done = false; pendingWrites++;
    const finish = issue => {
      if (done) return; done = true; pendingWrites--;
      callback(issue); settle();
    };
    try { output.write(bytes, finish); }
    catch (issue) { finish(issue); }
  };
  const issueSecret = control => {
    check(); if (secretUsed) fail('EDITOR_STARTUP_HANDOFF_REPEATED');
    secretUsed = true;
    if (control !== undefined) bindControl(control);
    secret = randomBytes(32).toString('hex');
    return secret;
  };
  const bindDelivery = packet => {
    check();
    if (delivery || secretUsed || openUsed) fail('EDITOR_STARTUP_HANDOFF_REPEATED');
    const hasMcp = Object.hasOwn(packet ?? {}, 'mcp_capability');
    const keys = ['endpoint', 'capability', 'viewer_capability'];
    if (hasMcp) keys.push('mcp_capability');
    if (!exact(packet, keys)) fail('INCOMPATIBLE_SCHEMA');
    const endpoint = structuredClone(packet.endpoint), capability = structuredClone(packet.capability),
      viewerCapability = structuredClone(packet.viewer_capability);
    validateEndpoint(endpoint); validateRoleCapability(capability, 'Editor'); validateRoleCapability(viewerCapability, 'Viewer');
    const roles = [capability, viewerCapability];
    const mcpCapability = hasMcp ? validateMcpCapability(structuredClone(packet.mcp_capability)) : null;
    if (mcpCapability) roles.push(mcpCapability);
    if (endpoint.project_identity !== projectIdentity || !equal(endpoint.binding, binding)
        || roles.some(value => value.project_identity !== projectIdentity
          || !equal(value.binding, binding) || value.endpoint_epoch !== endpoint.endpoint_epoch)
        || viewerCapability.scopes.length !== 0
        || new Set(roles.map(role => role.credential_id)).size !== roles.length
        || new Set(roles.map(role => role.secret)).size !== roles.length
        || endpoint.pipe_name.length > 256 || !/^\\\\\.\\pipe\\[A-Za-z0-9._-]+$/.test(endpoint.pipe_name)
        || !endpoint.pipe_name.slice(9).includes(endpoint.endpoint_epoch)) fail('BINDING_CONFLICT');
    delivery = Object.freeze({ endpoint, capability, viewer_capability: viewerCapability,
      ...(mcpCapability ? { mcp_capability: mcpCapability } : {}) });
  };
  const openInheritedChannel = async packet => {
    check(); if (openUsed) fail('EDITOR_STARTUP_HANDOFF_REPEATED'); openUsed = true;
    try {
      if (!exact(packet, ['secret', 'projectIdentity', 'binding', 'grantId', 'deadline', 'signal'])
          || !delivery || !secretUsed || secret === null || packet.secret !== secret || packet.grantId !== 'Editor'
          || packet.projectIdentity !== projectIdentity || !equal(packet.binding, binding)) fail('BINDING_CONFLICT');
      bindControl({ deadline: packet.deadline, signal: packet.signal });
      const schema = delivery.mcp_capability ? 'codedb-editor-channel/v4' : 'codedb-editor-channel/v3';
      const bytes = Buffer.from(canonical({ schema, project_identity: projectIdentity, binding, secret, ...delivery }));
      delivery = null;
      if (bytes.length === 0 || bytes.length > 8188) fail('RESPONSE_TOO_LARGE');
      const header = Buffer.alloc(4); header.writeUInt32BE(bytes.length);
      check();
      phase('CHANNEL_OFFER_WRITE');
      await new Promise((resolve, reject) => writeOriginal(Buffer.concat([header, bytes]), issue => issue ? reject(issue) : resolve()));
      phase('CHANNEL_OFFER_WRITTEN');
      check();
      channel = new Duplex({ readableHighWaterMark: 8192, writableHighWaterMark: 8192,
        read() { if (!closed) input.resume(); },
        write(chunk, encoding, callback) {
          try { check(); writeOriginal(chunk, callback); }
          catch (issue) { callback(issue); }
        },
        destroy(issue, callback) {
          destroyCallback = callback; close(issue); settle();
        } });
      // An original stream error can race acquisition before the owner attaches.
      channel.on('error', () => {});
      input.on('data', data); input.on('end', ended);
      return channel;
    } catch (issue) {
      revoke(issue);
      // Keep the existing handoff's acquisition pending while any original IO
      // or close is unknown. A timeout never permits an early authority release.
      await settled;
      throw issue;
    }
  };
  return Object.freeze({ editorStartup: Object.freeze({ maxLeaseMs, issueSecret, openInheritedChannel }), bindDelivery,
    close() { revoke(error('EDITOR_OFFLINE')); }, settled,
    get resources() { return Object.freeze({ delivery_bound: delivery !== null, secret_issued: secretUsed, channel_used: openUsed,
      closed, input_closed: inputClosed, output_closed: outputClosed, pending_writes: pendingWrites, failure }); } });
}

// Bounds the caller, never the original stream responsibility.
const waitWithin = (task, control) => new Promise((resolve, reject) => {
  let timer, done = false;
  const finish = (fn, value) => {
    if (done) return; done = true; clearTimeout(timer);
    control.signal?.removeEventListener('abort', abort); fn(value);
  };
  const abort = () => finish(reject, error('DRAIN_TIMEOUT'));
  const expiry = () => {
    const remaining = control.deadline - performance.now();
    if (remaining <= 0 || control.signal?.aborted) abort(); else timer = setTimeout(expiry, Math.ceil(remaining));
  };
  control.signal?.addEventListener('abort', abort, { once: true }); expiry();
  task.then(value => {
    if (performance.now() >= control.deadline || control.signal?.aborted) abort(); else finish(resolve, value);
  }, issue => finish(reject, issue));
});

/** Actual private stdio selection for the existing product backend assembly.
 * The trusted launch owner supplies the fixed installed backend inputs. Neither
 * stdio selection nor a file fingerprint issues native or Editor qualification.
 */
export async function prepareEditorStdioBackend(options, injected = null, observePhase = null) {
  const phase = startupPhaseObserver(observePhase);
  const backendKeys = ['release', 'projectRoot', 'binding', 'hostSourceId', 'clockBinding', 'systemHost', 'scan',
    'authority', 'roles', 'runtime', 'deadline', 'signal'];
  if (!exact(options, ['backend', 'input', 'output', 'maxLeaseMs']) || !exact(options.backend, backendKeys)
      || !Number.isFinite(options.backend.deadline) || !(options.backend.signal instanceof AbortSignal)
      || injected !== null && (!exact(injected, ['prepareEditorBackend']) || typeof injected.prepareEditorBackend !== 'function'))
    fail('INCOMPATIBLE_SCHEMA');
  validateBinding(options.backend.binding); validateEndpoint(options.backend.runtime?.endpoint);
  const binding = structuredClone(options.backend.binding), endpoint = structuredClone(options.backend.runtime.endpoint);
  if (!equal(endpoint.binding, binding)) fail('BINDING_CONFLICT');
  // The validated trusted profile may name its Viewer grant independently.
  // No public request chooses a grant and no new role credential is issued.
  const viewers = Array.isArray(options.backend.roles?.grants) ? options.backend.roles.grants.filter(value => value?.role === 'Viewer') : [];
  if (viewers.length !== 1 || !Array.isArray(viewers[0].scopes) || viewers[0].scopes.length !== 0
      || typeof viewers[0].grant_id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$(?![\s\S])/.test(viewers[0].grant_id)) fail('INCOMPATIBLE_SCHEMA');
  const viewerGrantId = viewers[0].grant_id;
  const mcpGrant = options.backend.roles.grants.find(grant => grant.grant_id === 'MCP' && grant.role === 'MCP');
  const backend = { ...options.backend, binding, runtime: { ...options.backend.runtime, endpoint } };
  const adapter = createEditorStdioStartup({ input: options.input, output: options.output,
    projectIdentity: endpoint.project_identity, binding, maxLeaseMs: options.maxLeaseMs,
    deadline: backend.deadline, signal: backend.signal }, phase);
  const editorChannel = Object.freeze({ settled: adapter.settled, get resources() { return adapter.resources; } });
  let installed;
  try {
    installed = await (injected?.prepareEditorBackend ?? prepareEditorSessionBackend)({ backend, editorStartup: adapter.editorStartup }, null, observePhase);
    adapter.bindDelivery({ endpoint, capability: installed.backend.capabilityFor('Editor'),
      viewer_capability: installed.backend.capabilityFor(viewerGrantId),
      ...(mcpGrant ? { mcp_capability: installed.backend.capabilityFor(mcpGrant.grant_id) } : {}) });
    phase('DELIVERY_BOUND');
  } catch (issue) {
    adapter.close();
    // A failed preflight can precede secret/channel acquisition. Still expose
    // both original pipe responsibilities without blocking the error forever.
    let rejected = issue;
    if (!issue || typeof issue !== 'object' || !Object.isExtensible(issue)
        || Object.hasOwn(issue, 'editorChannelSettled')) {
      rejected = error(typeof issue?.code === 'string' ? issue.code : 'EDITOR_OFFLINE');
      Object.defineProperty(rejected, 'cause', { value: issue });
    }
    Object.defineProperty(rejected, 'editorChannelSettled', { value: adapter.settled });
    if (installed?.backend) Object.defineProperty(rejected, 'preparedBackend', { value: installed.backend });
    throw rejected;
  }
  const original = installed.backend;
  let releaseInput = null, releaseTask = null, cleanupInput = null, cleanupTask = null, releaseMode = null;
  let cleanupChannelSettlement = 'NotStarted';
  const close = () => { adapter.close(); return original.close(); };
  return Object.freeze({ ...installed, editorChannel, backend: Object.freeze({ ...original,
    close,
    release(input) {
      if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline) || !(input.signal instanceof AbortSignal))
        return Promise.reject(error('INCOMPATIBLE_SCHEMA'));
      if (releaseMode === 'Restart' || releaseInput && (input.deadline !== releaseInput.deadline || input.signal !== releaseInput.signal))
        return Promise.reject(error('BINDING_CONFLICT'));
      if (!releaseTask) {
        releaseMode = 'Ordinary'; releaseInput = Object.freeze({ ...input });
        releaseTask = (async () => {
          close(); await waitWithin(adapter.settled, releaseInput);
          if (performance.now() >= releaseInput.deadline || releaseInput.signal.aborted) fail('DRAIN_TIMEOUT');
          return original.release(releaseInput);
        })();
      }
      return releaseTask;
    },
    releaseForRestart(input) {
      if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline) || !(input.signal instanceof AbortSignal))
        return Promise.reject(error('INCOMPATIBLE_SCHEMA'));
      if (releaseMode === 'Ordinary' || cleanupTask || typeof original.releaseForRestart !== 'function'
          || releaseInput && (input.deadline !== releaseInput.deadline || input.signal !== releaseInput.signal))
        return Promise.reject(error('BINDING_CONFLICT'));
      if (!releaseTask) {
        if (input.signal.aborted || performance.now() >= input.deadline) return Promise.reject(error('DRAIN_TIMEOUT'));
        releaseMode = 'Restart'; releaseInput = Object.freeze({ ...input });
        releaseTask = (async () => {
          close(); await waitWithin(adapter.settled, releaseInput);
          if (performance.now() >= releaseInput.deadline || releaseInput.signal.aborted) fail('DRAIN_TIMEOUT');
          return waitWithin(Promise.resolve().then(() => original.releaseForRestart(releaseInput)), releaseInput);
        })();
      }
      return releaseTask;
    },
    cleanupFailure(input) {
      if (!exact(input, ['reason', 'deadline']) || !/^[A-Z_]{1,64}$/.test(input.reason) || !Number.isFinite(input.deadline))
        return Promise.reject(error('INCOMPATIBLE_SCHEMA'));
      if (cleanupInput && (input.reason !== cleanupInput.reason || input.deadline !== cleanupInput.deadline))
        return Promise.reject(error('BINDING_CONFLICT'));
      if (!cleanupTask) {
        cleanupInput = Object.freeze({ ...input });
        cleanupTask = (async () => {
          close();
          // Native authority cleanup must start immediately. Waiting for the
          // inherited stdio close event first can deadlock on Windows fd 0/1:
          // the original host owns those descriptors and libuv may retain
          // them after destroy(). Channel settlement is evidence reported
          // separately; it is never a prerequisite for disposing the owner.
          cleanupChannelSettlement = 'Unconfirmed';
          const channelSettlement = adapter.settled.then(
            value => { cleanupChannelSettlement = 'Settled'; return value; },
            issue => { cleanupChannelSettlement = 'Failed'; throw issue; });
          const originalCleanup = Promise.resolve().then(() => original.cleanupFailure(cleanupInput));
          // Do not make owner settlement wait for this diagnostic promise.
          // Its original observer updates the resource evidence independently;
          // the original authority result controls the cleanup outcome.
          channelSettlement.catch(() => {});
          return originalCleanup;
        })();
      }
      return cleanupTask;
    },
    get resources() { return Object.freeze({ ...original.resources, editorChannel: Object.freeze({ ...adapter.resources,
      cleanup_channel_settlement: cleanupChannelSettlement }) }); }
  }) });
}
