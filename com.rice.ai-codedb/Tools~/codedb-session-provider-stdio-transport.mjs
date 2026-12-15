// One held child and one reader. No launch, discovery, retries or business ledger.
import { performance } from 'node:perf_hooks';
import { canonical, equal, parseStrictBytes, ContractError, validateBinding } from './codedb-session-contract.mjs';
import { validateDeadlineProof } from './codedb-session-lifecycle.mjs';
import { createSemanticPreparationChunkTransfer } from './codedb-session-semantic-preparation-chunks.mjs';
import { beginSemanticPreparation, parseSemanticPreparationResponse, parseSemanticResourceInvalidation } from './codedb-session-semantic-preparation-transport.mjs';

const claimed = new WeakSet();
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const object = v => v !== null && typeof v === 'object';
const positive = v => Number.isSafeInteger(v) && v > 0;
const error = code => new ContractError(code, code);
const fail = code => { throw error(code); };
// Native diagnostics are evidence only. Only exact fixed tokens can survive
// redaction; arbitrary stderr (including base64) must never escape this owner.
const nativeDiagnosticCodes = {
  descriptor: ['DESCRIPTOR_INVALID'],
  'host-assemble': ['CLOCK_UNAVAILABLE', 'CLOCK_MISMATCH', 'LIMITS_INVALID', 'HOST_ASSEMBLY_FAILED'],
  'pipe-open': ['STDIN_PIPE_INVALID', 'STDOUT_PIPE_INVALID', 'WRITER_OPEN_FAILED'],
  'protocol-bootstrap': ['ENGINE_INVALID', 'PREPARATION_INVALID', 'PROTOCOL_SCHEMA', 'PROTOCOL_CAPACITY',
    'PROTOCOL_BUSY', 'PROTOCOL_CLOSED', 'PROTOCOL_BINDING', 'PROTOCOL_CLOCK', 'PROTOCOL_EXPIRED',
    'PROTOCOL_PORT', 'PROTOCOL_INVALID', 'PROTOCOL_WRITE'],
  'first-response': ['PROTOCOL_SCHEMA', 'PROTOCOL_CAPACITY', 'PROTOCOL_BUSY', 'PROTOCOL_CLOSED',
    'PROTOCOL_BINDING', 'PROTOCOL_CLOCK', 'PROTOCOL_EXPIRED', 'PROTOCOL_PORT', 'PROTOCOL_INVALID', 'PROTOCOL_WRITE']
};
const nativeDiagnostic = text => {
  const match = /^codedb-startup-failure\/v1 phase=([a-z-]+) code=([A-Z_]+)$/.exec(text);
  return match && nativeDiagnosticCodes[match[1]]?.includes(match[2])
    ? Object.freeze({ phase: match[1], code: match[2] }) : null;
};
const defer = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const adapterKeys = ['maxQueryBytes', 'maxQueryResults', 'maxRequestBytes', 'maxResponseBytes', 'maxTerminalBytes', 'maxPending'];
const policyKeys = ['maxControlFrameBytes', 'maxTools', 'maxStderrBytes', 'maxWriteCount', 'maxWriteBytes'];
const callbacks = ['frame', 'communicationLost', 'processExited'];
const lifecycleLimits = Object.freeze({ maxLifecycleInflight: 1, maxLifecycleDispatches: 1,
  maxLifecycleFrameBytes: 8192, maxLifecycleWriteBytes: 8193 });
const lifecycleContextKeys = ['project_identity', 'binding', 'provider_identity', 'host_source_id'];
const lifecycleInputKeys = ['retirement_id', 'challenge_nonce', 'deadline_proof'];
const hex = (v, length) => typeof v === 'string' && v.length === length && /^[0-9a-f]+$/.test(v);
const immutableCopy = v => {
  const copy = structuredClone(v);
  const freeze = x => { if (object(x)) { Object.values(x).forEach(freeze); Object.freeze(x); } };
  freeze(copy); return copy;
};
const validExit = (code, signal) => Number.isSafeInteger(code) && code >= 0 && signal === null
  || code === null && typeof signal === 'string' && signal.length > 0 && signal.length <= 64;
const businessId = v => typeof v === 'string' && v.length === 32 && /^[0-9a-f]{32}$/.test(v);
const initialize = { jsonrpc: '2.0', id: 'bootstrap.initialize', method: 'initialize', params: {
  protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'codedb-session-stdio-profile', version: '1.0.0' } } };
const initialized = { jsonrpc: '2.0', method: 'notifications/initialized', params: {} };
const list = { jsonrpc: '2.0', id: 'bootstrap.tools-list', method: 'tools/list', params: {} };
const encode = value => Buffer.from(canonical(value) + '\n');
const controlMaximum = Math.max(...[initialize, initialized, list].map(v => encode(v).length));
const findSchema = { type: 'object', properties: { query: { type: 'string' },
  project: { type: 'string' }, max_results: { type: 'integer' } }, required: ['query'] };
const indexedSchemas = {
  codedb_find: findSchema,
  codedb_read: { type: 'object', additionalProperties: false, properties: { project: { type: 'string' }, path: { type: 'string' },
    start_line: { type: 'integer' }, end_line: { type: 'integer' }, language: { type: 'null' } },
    required: ['project', 'path', 'start_line', 'end_line', 'language'] },
  codedb_text_search: { type: 'object', additionalProperties: false, properties: { project: { type: 'string' }, query: { type: 'string' },
    path_glob: { type: 'null' }, limit: { type: 'integer' }, language: { type: 'null' }, regex: { const: false } },
    required: ['project', 'query', 'path_glob', 'limit', 'language', 'regex'] }
};
const semanticSchemas = { ...indexedSchemas,
  codedb_search: indexedSchemas.codedb_text_search,
  codedb_context: indexedSchemas.codedb_text_search };
// The mainline deterministic profile exposes the same five wire tools as the
// semantic extension, but it never accepts preparation frames or model state.
const deterministicSchemas = semanticSchemas;

// Trusted, explicit bootstrap input. This captures original bytes and callbacks
// before a child is claimed; it does not begin preparation or issue qualification.
export function normalizeSemanticPreparationBootstrap(config) {
  if (!exact(config, ['owner', 'input', 'manifest', 'files', 'policy', 'publishCompletion'])
      || !object(config.owner) || typeof config.owner.begin !== 'function' || typeof config.owner.revoke !== 'function'
      || typeof config.publishCompletion !== 'function'
      || !exact(config.input, ['preparation_id', 'challenge_nonce', 'deadline_proof'])
      || !hex(config.input.preparation_id, 32) || !hex(config.input.challenge_nonce, 64)
      || !exact(config.policy, ['maxFrameBytes', 'maxWriteBytes', 'maxChunkBytes', 'maxChunks', 'maxTransferBytes'])
      || !Object.values(config.policy).every(positive) || !Number.isSafeInteger(config.policy.maxFrameBytes + 1)
      || config.policy.maxWriteBytes < config.policy.maxFrameBytes + 1
      || !(config.manifest instanceof Uint8Array) || config.manifest.length === 0
      || !Array.isArray(config.files) || config.files.length !== 3)
    throw new TypeError('One trusted preparation owner, original input/bytes and finite transfer policy required.');
  validateDeadlineProof(config.input.deadline_proof);
  const names = ['tokenizer.json', 'model.safetensors', 'config.json'];
  if (config.files.some(f => !exact(f, ['name', 'bytes']) || !names.includes(f.name) || !(f.bytes instanceof Uint8Array))
      || names.some(name => config.files.filter(f => f.name === name).length !== 1))
    throw new TypeError('Three exact owned model byte buffers required.');
  const total = config.files.reduce((sum, f) => sum + f.bytes.length, config.manifest.length);
  if (!Number.isSafeInteger(total) || total > config.policy.maxTransferBytes) fail('CAPACITY');
  return Object.freeze({ owner: Object.freeze({ begin: config.owner.begin.bind(config.owner), revoke: config.owner.revoke.bind(config.owner) }),
    input: immutableCopy(config.input), manifest: Buffer.from(config.manifest),
    files: Object.freeze(config.files.map(f => Object.freeze({ name: f.name, bytes: Buffer.from(f.bytes) }))),
    policy: immutableCopy(config.policy), publishCompletion: config.publishCompletion });
}

export function createProviderStdioTransport(options) {
  return createStdioTransport(options, false);
}

export function createControlledQueryStdioTransport(options) {
  return createStdioTransport(options, 'indexed');
}

export function createControlledSemanticQueryStdioTransport(options) {
  return createStdioTransport(options, 'semantic');
}

export function createControlledDeterministicQueryStdioTransport(options) {
  return createStdioTransport(options, 'deterministic');
}

function createStdioTransport(options, profile) {
  const indexed = profile === 'indexed' || profile === 'semantic' || profile === 'deterministic',
    semantic = profile === 'semantic', deterministic = profile === 'deterministic';
  const schemas = semantic || deterministic ? deterministicSchemas : indexedSchemas;
  if (!(exact(options, ['child', 'source', 'adapterPolicy', 'policy'])
      || exact(options, ['child', 'source', 'adapterPolicy', 'policy', 'lifecycle'])
      || semantic && exact(options, ['child', 'source', 'adapterPolicy', 'policy', 'lifecycle', 'semanticPreparation']))
      || !object(options.child) || !object(options.source)
      || !exact(options.adapterPolicy, adapterKeys) || !adapterKeys.every(k => positive(options.adapterPolicy[k]))
      || options.adapterPolicy.maxQueryResults > 50
      || !exact(options.policy, policyKeys) || !policyKeys.every(k => positive(options.policy[k])))
    throw new TypeError('Exact held-child dependencies and explicit bounded policies required.');
  if (indexed && (!Object.hasOwn(options, 'lifecycle') || options.policy.maxTools < (semantic || deterministic ? 5 : 3)))
    throw new TypeError('Explicit controlled lifecycle and three-tool budget required.');
  const { child, source } = options;
  const adapter = Object.freeze({ ...options.adapterPolicy }), policy = Object.freeze({ ...options.policy });
  const suppliedLifecycle = Object.hasOwn(options, 'lifecycle') ? options.lifecycle : null;
  let lifecycleConfig = null;
  if (suppliedLifecycle !== null) {
    const l = suppliedLifecycle, p = l?.policy;
    if (!exact(l, ['context', 'clock', 'policy']) || !exact(l.context, lifecycleContextKeys)
        || !exact(p, [...Object.keys(lifecycleLimits), 'maxBusinessWriteCount', 'maxBusinessWriteBytes'])
        || !Object.keys(lifecycleLimits).every(k => p[k] === lifecycleLimits[k])
        || !positive(p.maxBusinessWriteCount) || !positive(p.maxBusinessWriteBytes)
        || p.maxBusinessWriteCount > policy.maxWriteCount - p.maxLifecycleInflight
        || p.maxBusinessWriteBytes > policy.maxWriteBytes - p.maxLifecycleWriteBytes
        || p.maxBusinessWriteBytes < adapter.maxRequestBytes + 1
        || !object(l.clock) || typeof l.clock.check !== 'function' || typeof l.clock.remainingMs !== 'function'
        || typeof l.context.project_identity !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(l.context.project_identity)
        || !object(l.context.binding) || !object(l.context.provider_identity) || !hex(l.context.host_source_id, 32))
      throw new TypeError('Explicit bound lifecycle context, clock and component/total write budgets required.');
    validateBinding(l.context.binding);
    // These owner-supplied identities are correlations, never clock qualification
    // or a claim that the held Provider implements the lifecycle protocol.
    lifecycleConfig = Object.freeze({ context: immutableCopy(l.context), clock: l.clock, policy: Object.freeze({ ...p }) });
  } else if (Object.hasOwn(options, 'lifecycle')) throw new TypeError('Omit unavailable lifecycle capability; null is not configuration.');
  const preparationConfig = Object.hasOwn(options, 'semanticPreparation') ? normalizeSemanticPreparationBootstrap(options.semanticPreparation) : null;
  const preparationClock = preparationConfig ? Object.freeze({ check: lifecycleConfig.clock.check.bind(lifecycleConfig.clock),
    remainingMs: lifecycleConfig.clock.remainingMs.bind(lifecycleConfig.clock) }) : null;
  if (preparationConfig && (preparationConfig.policy.maxFrameBytes > policy.maxControlFrameBytes
      || preparationConfig.policy.maxWriteBytes > policy.maxWriteBytes))
    throw new TypeError('Preparation frame/write limits must fit the original control lane.');
  const { stdin, stdout, stderr } = child;
  if (![child, stdin, stdout, stderr].every(v => object(v) && typeof v.on === 'function')
      || typeof stdin.write !== 'function' || typeof stdin.end !== 'function'
      || typeof stdout.listenerCount !== 'function' || stdout.listenerCount('data') !== 0 || stdout.listenerCount('readable') !== 0
      || child.exitCode != null || child.signalCode != null
      || claimed.has(child) || !Number.isSafeInteger(adapter.maxRequestBytes + 1)
      || !Number.isSafeInteger(policy.maxControlFrameBytes + 1)
      || policy.maxWriteBytes < Math.max(adapter.maxRequestBytes + 1, controlMaximum)
      || policy.maxControlFrameBytes < controlMaximum - 1)
    throw new TypeError('One fresh child, exclusive stdout reader and coherent byte limits required.');
  const writeInput = stdin.write.bind(stdin), endInput = stdin.end.bind(stdin);
  claimed.add(child);
  let phase = 'Created', protocolReady = false, inputClosed = false, lost = false, firstFailure = null;
  let sink = null, lossDelivered = false, exitDelivered = false, exitProof = null;
  let stdoutEnded = false, stderrEnded = false, stdoutClosed = false, stderrClosed = false, childClosed = false;
  let partial = Buffer.alloc(0), discarding = false, stderrBytesSeen = 0;
  let stderrRetainedBytes = 0, stderrPrefix = '', stderrLine = '', stderrLineDiscarded = false, stderrRedactionTruncated = false;
  let startupFailure = null;
  const diagnosticPhase = () => !started ? 'pipe-open' : (phase === 'Initializing' && control?.written
    || protocolReady) ? 'first-response' : 'protocol-bootstrap';
  const captureStartupFailure = (code, at = diagnosticPhase()) => {
    if (!protocolReady) startupFailure ??= Object.freeze({ phase: at, code });
  };
  const appendStderr = text => {
    const room = Math.min(policy.maxStderrBytes, 512) - stderrPrefix.length;
    if (text.length > room) stderrRedactionTruncated = true;
    if (room > 0) stderrPrefix += text.slice(0, room);
  };
  const stderrLineEnd = () => {
    const text = stderrLine.endsWith('\r') ? stderrLine.slice(0, -1) : stderrLine;
    const diagnostic = stderrLineDiscarded ? null : nativeDiagnostic(text);
    if (diagnostic) {
      captureStartupFailure(diagnostic.code, diagnostic.phase);
      appendStderr(text + '\n');
    } else appendStderr('[redacted]\n');
    stderrLine = ''; stderrLineDiscarded = false;
  };
  let pendingWriteBytes = 0, backpressured = false;
  const writes = new Set(), exited = defer(), closed = defer(), tokenKey = Symbol('stdio write');
  let started = false, startup = null, startupDone = false, timer = null, startupSignal = null, abort = null, deadline = null, control = null;
  let lifecycle = null;
  let preparation = null, preparationDrain = null, preparationRevoked = false, semanticInvalidation = null;
  const revokePreparation = () => {
    if (preparationConfig && !preparationRevoked) {
      preparationRevoked = true; try { preparationConfig.owner.revoke(); } catch {}
    }
  };

  const finishLifecycle = (failure, response = null) => {
    if (!lifecycle || lifecycle.done) return;
    lifecycle.done = true; clearTimeout(lifecycle.timer); lifecycle.timer = null;
    lifecycle.state = failure ? 'Unconfirmed' : 'ResponseObserved';
    if (failure) {
      lifecycle.failure = failure.code;
      lifecycle.reason = ['CLOCK_PROOF_INVALID', 'CLOCK_BINDING_MISMATCH', 'CLOCK_UNAVAILABLE'].includes(failure.internal_reason)
        ? failure.internal_reason : failure.code === 'DRAIN_TIMEOUT' ? 'DRAIN_TIMEOUT' : null;
      lifecycle.completion.reject(failure);
    }
    else lifecycle.completion.resolve(immutableCopy(response));
  };

  const cleanStartup = () => {
    clearTimeout(timer); timer = null;
    startupSignal?.removeEventListener('abort', abort); startupSignal = null; abort = null;
  };
  const rejectStartup = code => {
    preparationDrain?.reject(error(code)); preparationDrain = null;
    revokePreparation();
    if (!startup || startupDone) return;
    startupDone = true; cleanStartup(); control = null; startup.reject(error(code));
  };
  const callbackFailed = () => {
    captureStartupFailure('CALLBACK_ERROR');
    firstFailure ??= Object.freeze({ code: 'CALLBACK_ERROR', phase: diagnosticPhase() }); lost = true;
    if (!exitProof && !inputClosed) phase = 'Failed';
    rejectStartup('CAPABILITY_UNAVAILABLE');
    finishLifecycle(error('CAPABILITY_UNAVAILABLE'));
  };
  const notifyLoss = () => {
    if (!sink || !lost || lossDelivered) return;
    lossDelivered = true;
    try { sink.communicationLost({ source }); } catch { callbackFailed(); }
  };
  const markLoss = (code, rejectCode = 'CAPABILITY_UNAVAILABLE') => {
    captureStartupFailure(code);
    firstFailure ??= Object.freeze({ code, phase: diagnosticPhase() }); lost = true;
    if (!exitProof && !inputClosed) phase = 'Failed';
    rejectStartup(rejectCode); notifyLoss();
    revokePreparation();
    finishLifecycle(error('CAPABILITY_UNAVAILABLE'));
  };
  const notifyExit = () => {
    if (!sink || !exitProof || exitDelivered) return;
    exitDelivered = true;
    try { sink.processExited(exitProof); } catch { callbackFailed(); }
  };
  const checkClosed = () => {
    if (childClosed && stdoutClosed && stderrClosed) closed.resolve(Object.freeze({
      source, stdout_ended: stdoutEnded, stderr_ended: stderrEnded,
      stdout_closed: stdoutClosed, stderr_closed: stderrClosed, child_closed: childClosed }));
  };
  const capacity = (size, kind = 'bootstrap') => {
    if (backpressured || writes.size >= policy.maxWriteCount || size > policy.maxWriteBytes - pendingWriteBytes) fail('BUSY');
    if (kind === 'business' && lifecycleConfig) {
      const own = [...writes].filter(r => r.kind === 'business');
      if (own.length >= lifecycleConfig.policy.maxBusinessWriteCount
          || size > lifecycleConfig.policy.maxBusinessWriteBytes - own.reduce((n, r) => n + r.bytes, 0)) fail('BUSY');
    }
  };
  const available = () => {
    if (!protocolReady || !sink || inputClosed || lost || exitProof || lifecycle || semanticInvalidation) fail('CAPABILITY_UNAVAILABLE');
  };
  const release = r => {
    if (!writes.delete(r)) return;
    pendingWriteBytes -= r.bytes;
    queueMicrotask(tryLifecycleWrite);
  };
  const physicalWrite = (wire, kind = 'bootstrap') => {
    capacity(wire.length, kind);
    const completion = defer(), r = { kind, bytes: wire.length, completion, settled: false, callbackDone: false };
    writes.add(r); pendingWriteBytes += r.bytes;
    const finish = err => {
      if (r.callbackDone) return;
      r.callbackDone = true; release(r);
      if (r.settled) return;
      r.settled = true;
      if (err) { markLoss('WRITE_ERROR'); completion.reject(error('CAPABILITY_UNAVAILABLE')); }
      else completion.resolve();
    };
    try {
      if (writeInput(wire, finish) === false && !exitProof) backpressured = true;
    } catch {
      // A synchronous throw can follow a partial write. Keep write accounting
      // until its callback or the held child's actual exit, like the port.
      markLoss('WRITE_ERROR');
      if (!r.settled) { r.settled = true; completion.reject(error('CAPABILITY_UNAVAILABLE')); }
    }
    return completion.promise;
  };
  const transport = Object.freeze({
    subscribe(events) {
      if (sink || !exact(events, callbacks) || !callbacks.every(k => typeof events[k] === 'function'))
        throw new TypeError('One exact bridge subscriber required.');
      sink = Object.freeze({ ...events }); notifyLoss(); notifyExit();
    },
    prepare(bytes) {
      available();
      if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.includes(10) || bytes.includes(13)) fail('INCOMPATIBLE_SCHEMA');
      if (bytes.length > adapter.maxRequestBytes) fail('REQUEST_TOO_LARGE');
      capacity(bytes.length + 1, 'business');
      const wire = Buffer.allocUnsafe(bytes.length + 1); wire.set(bytes); wire[bytes.length] = 10;
      let consumed = false;
      return Object.freeze({ [tokenKey]() {
        if (consumed) fail('BINDING_CONFLICT');
        consumed = true; available(); capacity(wire.length, 'business');
        return physicalWrite(wire, 'business');
      } });
    },
    write(token) {
      if (!object(token) || !Object.isFrozen(token) || Reflect.ownKeys(token).length !== 1
          || !Object.hasOwn(token, tokenKey) || typeof token[tokenKey] !== 'function') fail('INCOMPATIBLE_SCHEMA');
      return token[tokenKey]();
    }
  });
  const bootstrapActive = () => startup !== null && !startupDone && !lost && !inputClosed && !exitProof;
  const checkPreparation = () => {
    if (!bootstrapActive()) fail('CAPABILITY_UNAVAILABLE');
    if (performance.now() >= deadline || !preparationClock.check(preparationConfig.input.deadline_proof)) fail('STALE_OPERATION');
    const remaining = preparationClock.remainingMs(preparationConfig.input.deadline_proof);
    if (!Number.isFinite(remaining) || remaining <= 0 || remaining > 2147483647) fail('STALE_OPERATION');
    return remaining;
  };
  const sendPreparation = async () => {
    try {
      checkPreparation();
      const request = beginSemanticPreparation(preparationConfig.owner, preparationConfig.input);
      if (!lifecycleContextKeys.every(k => equal(request[k], lifecycleConfig.context[k]))
          || request.profile !== 'controlled-semantic-query-v1'
          || request.preparation_id !== preparationConfig.input.preparation_id
          || request.challenge_nonce !== preparationConfig.input.challenge_nonce
          || !equal(request.deadline_proof, preparationConfig.input.deadline_proof)) fail('BINDING_CONFLICT');
      const transfer = createSemanticPreparationChunkTransfer({ request, manifest: preparationConfig.manifest,
        files: preparationConfig.files, policy: preparationConfig.policy, writeFrame: async bytes => {
          checkPreparation();
          if (bytes.length > preparationConfig.policy.maxFrameBytes || bytes.length + 1 > preparationConfig.policy.maxWriteBytes) fail('REQUEST_TOO_LARGE');
          await physicalWrite(Buffer.concat([bytes, Buffer.from('\n')]));
          checkPreparation();
          if (backpressured) {
            preparationDrain = defer();
            await preparationDrain.promise;
            checkPreparation();
          }
        } });
      preparation = { request, transfer, terminal: null, published: false };
      await transfer.send(); checkPreparation();
      phase = 'ListingTools'; control = { id: list.id, written: false, received: false }; sendControl(list);
    } catch (e) { markLoss(e?.code ?? 'PROTOCOL_ERROR', e?.code === 'STALE_OPERATION' ? 'STALE_OPERATION' : 'CAPABILITY_UNAVAILABLE'); }
  };
  const sendControl = value => {
    const held = control;
    try {
      physicalWrite(encode(value)).then(() => {
        if (control === held && bootstrapActive()) { held.written = true; advance(); }
      }, () => {}); // physicalWrite has already recorded loss and rejected start.
    } catch { markLoss('WRITE_ERROR'); }
  };
  function advance() {
    if (!bootstrapActive()) return;
    if (performance.now() >= deadline) { markLoss('BOOTSTRAP_TIMEOUT', 'STALE_OPERATION'); return; }
    if (phase === 'PreparingSemantic') return;
    if (phase === 'ListingTools' && preparation?.terminal && control.written && !preparation.published) {
      try {
        checkPreparation();
        preparation.published = true;
        const returned = preparationConfig.publishCompletion(preparation.terminal);
        if (returned instanceof Promise) { returned.catch(() => {}); fail('CALLBACK_ERROR'); }
        checkPreparation();
        if (preparation.terminal.outcome !== 'Completed') { markLoss('SEMANTIC_PREPARATION_FAILED'); return; }
      } catch (e) { markLoss(e?.code ?? 'CALLBACK_ERROR'); return; }
    }
    if (!bootstrapActive() || !control) return;
    if (!control.written || !control.received || backpressured) return;
    if (phase === 'Initializing') {
      phase = 'Notifying'; control = { id: null, written: false, received: true }; sendControl(initialized);
    } else if (phase === 'Notifying') {
      if (preparationConfig) {
        phase = 'PreparingSemantic'; control = null; void sendPreparation();
      } else { phase = 'ListingTools'; control = { id: list.id, written: false, received: false }; sendControl(list); }
    } else if (phase === 'ListingTools') {
      if (preparationConfig) {
        try { checkPreparation(); } catch (e) { markLoss(e.code, 'STALE_OPERATION'); return; }
        if (!preparation?.published || preparation.terminal?.outcome !== 'Completed') return;
      }
      protocolReady = true; phase = 'Ready'; control = null; startupDone = true; cleanStartup(); startup.resolve(transport);
    }
  }
  const remainingLifecycle = () => {
    const proof = lifecycle.input.deadline_proof;
    if (!lifecycleConfig.clock.check(proof)) fail('DRAIN_TIMEOUT');
    const remaining = lifecycleConfig.clock.remainingMs(proof);
    if (!Number.isFinite(remaining) || remaining < 0 || remaining > 2147483647) fail('BACKEND_UNAVAILABLE');
    return Math.max(1, Math.ceil(remaining));
  };
  const armLifecycle = () => {
    if (!lifecycle || lifecycle.done) return;
    try {
      clearTimeout(lifecycle.timer);
      lifecycle.timer = setTimeout(() => {
        if (!lifecycle || lifecycle.done) return;
        try { remainingLifecycle(); tryLifecycleWrite(); armLifecycle(); }
        catch (e) { finishLifecycle(e instanceof ContractError ? e : error('BACKEND_UNAVAILABLE')); }
      }, remainingLifecycle());
    } catch (e) { finishLifecycle(e instanceof ContractError ? e : error('BACKEND_UNAVAILABLE')); }
  };
  function tryLifecycleWrite() {
    if (!lifecycle || lifecycle.done || lifecycle.dispatched) return;
    if (!protocolReady || inputClosed || lost || exitProof) { finishLifecycle(error('CAPABILITY_UNAVAILABLE')); return; }
    try {
      remainingLifecycle(); capacity(lifecycle.wire.length, 'lifecycle');
    } catch (e) {
      if (e.code !== 'BUSY') finishLifecycle(e instanceof ContractError ? e : error('BACKEND_UNAVAILABLE'));
      return; // One held control slot waits on the same physical stdin; no queue.
    }
    lifecycle.dispatched = true; lifecycle.state = 'InFlight';
    physicalWrite(lifecycle.wire, 'lifecycle').then(() => {
      lifecycle.writeCompleted = true;
      if (lifecycle.response && !lifecycle.done) {
        try { remainingLifecycle(); finishLifecycle(null, lifecycle.response); }
        catch (e) { finishLifecycle(e instanceof ContractError ? e : error('BACKEND_UNAVAILABLE')); }
      }
    }, () => finishLifecycle(error('CAPABILITY_UNAVAILABLE')));
  }
  const startRetirement = input => {
    if (!lifecycleConfig) fail('CAPABILITY_UNAVAILABLE');
    if (!exact(input, lifecycleInputKeys) || !hex(input.retirement_id, 32) || !hex(input.challenge_nonce, 64)) fail('INCOMPATIBLE_SCHEMA');
    validateDeadlineProof(input.deadline_proof);
    if (Buffer.byteLength(canonical(input.deadline_proof)) > 256) fail('INCOMPATIBLE_SCHEMA');
    const captured = immutableCopy(input);
    if (lifecycle) {
      if (!equal(lifecycle.input, captured)) fail('BINDING_CONFLICT');
      return lifecycle.completion.promise;
    }
    if (!protocolReady || !sink || inputClosed || lost || exitProof) fail('CAPABILITY_UNAVAILABLE');
    // Full canonical envelope, independent proof/frame/write/total budgets.
    // No identity/now/deadline can be supplied in addition to these exact keys.
    const request = { jsonrpc: '2.0', id: 'lifecycle.retire.' + captured.retirement_id,
      method: 'codedb/lifecycle/retire', params: { lifecycle_contract: 'codedb-service-lifecycle-v1',
        ...lifecycleConfig.context, ...captured } };
    let wire;
    try {
      const body = Buffer.from(canonical(request));
      if (body.length > lifecycleConfig.policy.maxLifecycleFrameBytes) fail('REQUEST_TOO_LARGE');
      if (body.length + 1 > lifecycleConfig.policy.maxLifecycleWriteBytes || body.length + 1 > policy.maxWriteBytes) fail('REQUEST_TOO_LARGE');
      parseStrictBytes(body, lifecycleConfig.policy.maxLifecycleFrameBytes);
      wire = Buffer.concat([body, Buffer.from('\n')]);
      if (!lifecycleConfig.clock.check(captured.deadline_proof)) fail('DRAIN_TIMEOUT');
    } catch (e) { if (e instanceof ContractError) throw e; fail('BACKEND_UNAVAILABLE'); }
    lifecycle = { input: captured, wire, id: request.id, completion: defer(), timer: null, response: null,
      dispatched: false, writeCompleted: false, done: false, failure: null, reason: null, state: 'WaitingForWrite' };
    // Keep one final promise permanently, including failures. The caller owns
    // interpreting the response and proving actual Provider resource quiescence.
    const result = lifecycle.completion.promise; result.catch(() => {});
    armLifecycle(); tryLifecycleWrite(); return result;
  };
  const validInitialize = value => exact(value, ['protocolVersion', 'capabilities', 'serverInfo'])
    && value.protocolVersion === '2024-11-05' && exact(value.capabilities, ['tools']) && exact(value.capabilities.tools, [])
    && exact(value.serverInfo, ['name', 'version']) && value.serverInfo.name === 'codedb-mcp' && value.serverInfo.version === '0.5.0';
  const validTools = value => {
    if (!exact(value, ['tools']) || !Array.isArray(value.tools) || value.tools.length < 1 || value.tools.length > policy.maxTools) return false;
    const names = new Set();
    for (const tool of value.tools) {
      if (!exact(tool, ['name', 'description', 'inputSchema']) || typeof tool.name !== 'string' || !tool.name.length
          || names.has(tool.name) || typeof tool.description !== 'string' || !object(tool.inputSchema) || Array.isArray(tool.inputSchema)) return false;
      names.add(tool.name);
    }
    if (indexed) return value.tools.length === Object.keys(schemas).length
      && value.tools.every(t => Object.hasOwn(schemas, t.name) && equal(t.inputSchema, schemas[t.name]));
    const find = value.tools.find(t => t.name === 'codedb_find');
    return find !== undefined && equal(find.inputSchema, findSchema);
  };
  const frame = (bytes, hadCR = false) => {
    if (exitProof) return;
    let message;
    try { message = parseStrictBytes(bytes, protocolReady && lifecycleConfig
      ? Math.max(adapter.maxResponseBytes, lifecycleConfig.policy.maxLifecycleFrameBytes)
      : protocolReady ? adapter.maxResponseBytes : policy.maxControlFrameBytes); }
    catch { markLoss('PROTOCOL_ERROR'); return; }
    if (preparationConfig && message.method === 'codedb/semantic/resources-invalidated') {
      try {
        if (semanticInvalidation || lost || inputClosed || hadCR) fail('PROTOCOL_ERROR');
        semanticInvalidation = parseSemanticResourceInvalidation(preparation?.request, preparation?.terminal,
          bytes, preparationConfig.policy.maxFrameBytes);
        revokePreparation();
        // Preserve the original write and business-response ownership. The
        // existing composition guard rejects delivery after owner revocation;
        // actual terminals can still settle through the original subscriber.
        if (!protocolReady) { markLoss('SEMANTIC_RESOURCES_INVALIDATED'); return; }
        if (!exitProof && !inputClosed) phase = 'SemanticInvalidated';
      } catch (e) { markLoss(e?.code ?? 'PROTOCOL_ERROR'); }
      return;
    }
    if (!protocolReady) {
      if (!bootstrapActive()) { markLoss('PROTOCOL_ERROR'); return; }
      if (preparationConfig && phase === 'ListingTools' && typeof message.id === 'string' && message.id.startsWith('semantic.')) {
        if (!preparation || preparation.terminal || control.received || hadCR) { markLoss('PROTOCOL_ERROR'); return; }
        try {
          checkPreparation();
          preparation.terminal = parseSemanticPreparationResponse(preparation.request, bytes, preparationConfig.policy.maxFrameBytes);
          advance();
        } catch (e) { markLoss(e?.code ?? 'PROTOCOL_ERROR'); }
        return;
      }
      if (preparationConfig && phase === 'ListingTools' && !preparation?.terminal) { markLoss('PROTOCOL_ERROR'); return; }
      if (!control?.id || control.received || !exact(message, ['jsonrpc', 'id', 'result'])
          || message.jsonrpc !== '2.0' || message.id !== control.id
          || !(phase === 'Initializing' ? validInitialize(message.result) : phase === 'ListingTools' && validTools(message.result))) {
        markLoss('PROTOCOL_ERROR'); return;
      }
      control.received = true; advance(); return;
    }
    if (lifecycleConfig && typeof message.id === 'string' && message.id.startsWith('lifecycle.')) {
      if (!lifecycle || !lifecycle.dispatched || lifecycle.response || lifecycle.done || message.id !== lifecycle.id
          || message.jsonrpc !== '2.0' || bytes.length > lifecycleConfig.policy.maxLifecycleFrameBytes
          || hadCR
          || canonical(message) !== Buffer.from(bytes).toString('utf8')
          || !(exact(message, ['jsonrpc', 'id', 'result']) || exact(message, ['jsonrpc', 'id', 'error']))) {
        markLoss('PROTOCOL_ERROR'); return;
      }
      try {
        remainingLifecycle();
        lifecycle.response = immutableCopy(message);
        if (lifecycle.writeCompleted) finishLifecycle(null, lifecycle.response);
      } catch (e) { finishLifecycle(e instanceof ContractError ? e : error('BACKEND_UNAVAILABLE')); }
      return;
    }
    // Routing checks never become a second business correlation table.
    // RPC errors are not qualified by this real-channel profile.
    if (bytes.length > adapter.maxResponseBytes || message.jsonrpc !== '2.0' || !businessId(message.id) || Object.hasOwn(message, 'error')
        || !exact(message, ['jsonrpc', 'id', 'result']) || !sink) { markLoss('PROTOCOL_ERROR'); return; }
    try { sink.frame({ source, bytes }); } catch { markLoss('CALLBACK_ERROR'); }
  };
  const data = chunk => {
    if (exitProof) return;
    if (!(chunk instanceof Uint8Array)) { markLoss('PROTOCOL_ERROR'); return; }
    // Scan before copying; no unbounded concatenation of a whole input chunk.
    const input = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    let from = 0;
    while (from < input.length) {
      const newline = input.indexOf(10, from), end = newline < 0 ? input.length : newline;
      if (!discarding) {
        const maximum = protocolReady && lifecycleConfig ? Math.max(adapter.maxResponseBytes, lifecycleConfig.policy.maxLifecycleFrameBytes)
          : protocolReady ? adapter.maxResponseBytes : policy.maxControlFrameBytes;
        const length = partial.length + end - from;
        const last = end > from ? input[end - 1] : partial.at(-1);
        if (length > maximum + 1 || length === maximum + 1 && last !== 13) {
          partial = Buffer.alloc(0); discarding = true; markLoss('FRAME_TOO_LARGE');
        } else {
          const piece = input.subarray(from, end);
          if (piece.length) partial = Buffer.concat([partial, piece], length);
        }
      }
      if (newline < 0) return;
      if (discarding) { discarding = false; partial = Buffer.alloc(0); }
      else {
        let whole = partial; partial = Buffer.alloc(0);
        const hadCR = whole.at(-1) === 13;
        if (hadCR) whole = whole.subarray(0, -1);
        frame(whole, hadCR);
      }
      from = newline + 1;
    }
  };
  stdout.on('data', data);
  stdout.on('end', () => {
    stdoutEnded = true;
    markLoss(partial.length || discarding ? 'TRUNCATED_FRAME' : 'UNEXPECTED_EOF'); partial = Buffer.alloc(0); discarding = false;
  });
  stdout.on('close', () => { stdoutClosed = true; markLoss('STREAM_ERROR'); checkClosed(); });
  stdout.on('error', () => markLoss('STREAM_ERROR'));
  stderr.on('data', chunk => {
    if (!(chunk instanceof Uint8Array)) { markLoss('STREAM_ERROR'); return; }
    stderrBytesSeen = Math.min(Number.MAX_SAFE_INTEGER, stderrBytesSeen + chunk.length);
    const take = Math.min(chunk.length, policy.maxStderrBytes - stderrRetainedBytes);
    // Consume only the bounded prefix; keep at most one ASCII marker line.
    // Unknown and oversized lines are redacted, including split UTF-8/control bytes.
    for (let i = 0; i < take; i++) {
      const byte = chunk[i];
      if (byte === 10) stderrLineEnd();
      else if (!stderrLineDiscarded) {
        if (byte < 32 && byte !== 13 || byte > 126 || stderrLine.length >= 127) {
          stderrLine = ''; stderrLineDiscarded = true; stderrRedactionTruncated = true;
        } else stderrLine += String.fromCharCode(byte);
      }
    }
    stderrRetainedBytes += take;
    if (stderrBytesSeen > policy.maxStderrBytes) markLoss('STDERR_TOO_LARGE');
  });
  stderr.on('end', () => { stderrEnded = true; });
  stderr.on('close', () => { stderrClosed = true; markLoss('STREAM_ERROR'); checkClosed(); });
  stderr.on('error', () => markLoss('STREAM_ERROR'));
  stdin.on('error', () => markLoss('STREAM_ERROR'));
  stdin.on('drain', () => {
    backpressured = false;
    const held = preparationDrain; preparationDrain = null; held?.resolve();
    advance(); tryLifecycleWrite();
  });
  child.on('error', () => markLoss('CHILD_ERROR'));
  child.on('exit', (code, signal) => {
    if (exitProof) return;
    if (!validExit(code, signal)) { markLoss('CHILD_ERROR'); return; }
    captureStartupFailure('CHILD_EXIT');
    exitProof = Object.freeze({ source, code, signal }); phase = 'Exited'; backpressured = false;
    rejectStartup('CAPABILITY_UNAVAILABLE');
    finishLifecycle(error('CAPABILITY_UNAVAILABLE'));
    for (const r of writes) {
      release(r);
      if (!r.settled) { r.settled = true; r.completion.reject(error('CAPABILITY_UNAVAILABLE')); }
    }
    exited.resolve(exitProof); notifyExit();
  });
  child.on('close', () => { childClosed = true; markLoss('STREAM_ERROR'); checkClosed(); });
  return Object.freeze({
    startRetirement,
    start(input) {
      if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline) || input.deadline <= performance.now()
          || input.deadline - performance.now() > 2147483647 || !(input.signal instanceof AbortSignal) || input.signal.aborted)
        throw new TypeError('One future absolute bootstrap deadline and live signal required.');
      if (started) throw new TypeError('Bootstrap is single-use.');
      started = true; startup = defer();
      if (lost || inputClosed || exitProof) { rejectStartup('CAPABILITY_UNAVAILABLE'); return startup.promise; }
      deadline = input.deadline; startupSignal = input.signal;
      abort = () => markLoss('BOOTSTRAP_ABORTED'); startupSignal.addEventListener('abort', abort, { once: true });
      try {
        const remaining = preparationConfig ? Math.min(deadline - performance.now(), checkPreparation()) : deadline - performance.now();
        timer = setTimeout(() => markLoss('BOOTSTRAP_TIMEOUT', 'STALE_OPERATION'), Math.ceil(remaining));
      } catch (e) { markLoss(e?.code ?? 'STALE_OPERATION', 'STALE_OPERATION'); return startup.promise; }
      phase = 'Initializing'; control = { id: initialize.id, written: false, received: false }; sendControl(initialize);
      return startup.promise;
    },
    closeInput() {
      if (!inputClosed) {
        inputClosed = true; if (!exitProof) phase = 'InputClosed'; markLoss('INPUT_CLOSED');
        try { endInput(); } catch { markLoss('STREAM_ERROR'); }
      }
      return { status: 'InputClosed' };
    },
    get resources() { return Object.freeze({
      phase, protocolReady, inputClosed, lost, firstFailure,
      pendingWriteCount: writes.size, pendingWriteBytes, partialBytes: partial.length,
      ...(preparationConfig ? { semanticInvalidation: semanticInvalidation ? immutableCopy(semanticInvalidation) : null } : {}),
      lifecycle: lifecycle ? Object.freeze({ state: lifecycle.state, dispatched: lifecycle.dispatched,
        writeCompleted: lifecycle.writeCompleted, responseObserved: lifecycle.response !== null,
        failure: lifecycle.failure, reason: lifecycle.reason }) : null,
      retainedStderrBytes: stderrRetainedBytes, stderrBytesSeen,
      stderrPrefix: stderrPrefix + (stderrLine || stderrLineDiscarded
        ? '[redacted]'.slice(0, Math.max(0, Math.min(policy.maxStderrBytes, 512) - stderrPrefix.length)) : ''),
      startupDiagnostics: Object.freeze({ phase: startupFailure?.phase ?? diagnosticPhase(), firstFailure: startupFailure,
        stderr: Object.freeze({ prefix: stderrPrefix + (stderrLine || stderrLineDiscarded
          ? '[redacted]'.slice(0, Math.max(0, Math.min(policy.maxStderrBytes, 512) - stderrPrefix.length)) : ''),
          bytesSeen: stderrBytesSeen, retainedBytes: stderrRetainedBytes,
          truncated: stderrBytesSeen > stderrRetainedBytes || stderrRedactionTruncated
            || (stderrLine.length > 0 || stderrLineDiscarded) && '[redacted]'.length > Math.min(policy.maxStderrBytes, 512) - stderrPrefix.length }) }),
      backpressured,
      stdoutEnded, stderrEnded, stdoutClosed, stderrClosed, childClosed,
      exitObserved: exitProof !== null,
      exitProof: exitProof ? Object.freeze({ code: exitProof.code, signal: exitProof.signal }) : null
    }); },
    processExited: exited.promise, transportClosed: closed.promise
  });
}
