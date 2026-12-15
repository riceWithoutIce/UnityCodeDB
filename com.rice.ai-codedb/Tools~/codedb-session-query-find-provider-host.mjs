// One authority lifetime, one held child, one existing query/admission assembly.
// The trusted launcher is injected; this module does not discover or spawn IO.
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { canonical, equal, ContractError } from './codedb-session-contract.mjs';
import { exact, validatePolicy } from './codedb-session-resource-budget.mjs';
import { createProviderStdioTransport, createControlledQueryStdioTransport, createControlledSemanticQueryStdioTransport, createControlledDeterministicQueryStdioTransport,
  normalizeSemanticPreparationBootstrap } from './codedb-session-provider-stdio-transport.mjs';
import { createProviderFindAdapter, createControlledProviderFindAdapter, createControlledProviderQueryAdapter,
  createControlledProviderSemanticQueryAdapter, createControlledProviderDeterministicQueryAdapter, validateControlledQueryCapabilities, validateControlledSemanticQueryCapabilities,
  validateControlledDeterministicQueryCapabilities } from './codedb-session-provider-find-adapter.mjs';
import { createQueryFindHost, createQueryHost, createSemanticQueryHost, createDeterministicQueryHost } from './codedb-session-query-find-owner.mjs';
import { createControlledProviderRetirement, validateControlledProviderIdentity } from './codedb-session-controlled-retirement.mjs';
import { requireSemanticQueryQualification } from './codedb-session-semantic-query-qualification.mjs';

const claimed = new WeakSet();
const adapterKeys = ['maxQueryBytes', 'maxQueryResults', 'maxRequestBytes', 'maxResponseBytes', 'maxTerminalBytes', 'maxPending'];
const transportKeys = ['maxControlFrameBytes', 'maxTools', 'maxStderrBytes', 'maxWriteCount', 'maxWriteBytes'];
const providerKeys = ['maxPending', 'maxRequestBytes', 'maxResponseBytes', 'maxPendingBytes'];
const businessKeys = ['maxQueryBytes', 'maxGlobBytes', 'maxPathBytes', 'maxLanguageBytes', 'maxQueryResults',
  'maxContextSections', 'maxReadLines', 'maxTextResultBytes', 'maxSourceRefs', 'maxResultBytes'];
const targetKeys = ['project_identity', 'binding', 'provider_identity', 'input_root', 'selection_verified', 'terminal_response_is_settlement'];
const adapterFunctions = ['authenticate', 'authenticateViewer', 'authorize', 'stop'];
const fixedProvider = { provider_id: 'killop/codedb-mcp', version: '0.5.0-28e3912-c2',
  commit: '28e3912d5cd67ff3499734984f3e3d626a204796',
  executable_sha256: '38c7d07dde2fa9e322ac0dcbb5ca8961921c8ea6aad548e6bd36e2277752e5e7' };
// Largest outbound control frame in the already frozen stdio bootstrap profile.
const controlBytes = Buffer.byteLength(canonical({ jsonrpc: '2.0', id: 'bootstrap.initialize', method: 'initialize',
  params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'codedb-session-stdio-profile', version: '1.0.0' } } })) + 1;
const object = v => v !== null && typeof v === 'object';
const boundedPolicy = (v, keys) => exact(v, keys) && keys.every(k => Number.isSafeInteger(v[k]) && v[k] > 0);
const utf8 = v => typeof v === 'string' && new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(v)) === v;
const freezeCopy = value => {
  const copy = structuredClone(value);
  const freeze = v => { if (object(v)) { Object.values(v).forEach(freeze); Object.freeze(v); } };
  freeze(copy); return copy;
};
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const fail = code => { throw new ContractError(code, code); };

// The transport normally owns these proofs. Retain only original lifecycle
// events across its synchronous constructor: if construction fails, no channel
// exists to observe them. This observer never reads stdout/stderr data and is
// removed as soon as the transport takes ownership on the successful path.
function observeOriginalSettlement(child, source) {
  const exited = deferred(), closed = deferred(), subscriptions = [];
  let exitProof = null, stdoutEnded = false, stderrEnded = false;
  let childClosed = false, stdoutClosed = false, stderrClosed = false;
  const detach = () => {
    for (const [emitter, event, listener] of subscriptions.splice(0)) emitter.removeListener(event, listener);
  };
  const checkClosed = () => {
    if (childClosed && stdoutClosed && stderrClosed) closed.resolve(Object.freeze({ source,
      stdout_ended: stdoutEnded, stderr_ended: stderrEnded,
      stdout_closed: stdoutClosed, stderr_closed: stderrClosed, child_closed: childClosed }));
    if (exitProof && childClosed && stdoutClosed && stderrClosed) detach();
  };
  const on = (emitter, event, listener) => {
    subscriptions.push([emitter, event, listener]); emitter.on(event, listener);
  };
  try {
    on(child, 'exit', (code, signal) => {
      if (exitProof || !(Number.isSafeInteger(code) && code >= 0 && signal === null
          || code === null && typeof signal === 'string' && signal.length > 0 && signal.length <= 64)) return;
      exitProof = Object.freeze({ source, code, signal }); exited.resolve(exitProof); checkClosed();
    });
    on(child, 'close', () => { childClosed = true; checkClosed(); });
    on(child.stdout, 'end', () => { stdoutEnded = true; });
    on(child.stderr, 'end', () => { stderrEnded = true; });
    on(child.stdout, 'close', () => { stdoutClosed = true; checkClosed(); });
    on(child.stderr, 'close', () => { stderrClosed = true; checkClosed(); });
    // An error alone proves neither process exit nor stream closure. Keep
    // observing the original events without an unhandled EventEmitter error.
    for (const emitter of [child, child.stdin, child.stdout, child.stderr]) on(emitter, 'error', () => {});
  } catch (error) { detach(); throw error; }
  return Object.freeze({ processExited: exited.promise, transportClosed: closed.promise, detach,
    drain() {
      // Failure-only draining discards unread bytes; it performs no parsing,
      // dispatch, replacement launch, or synthesis of an end/close proof.
      for (const stream of [child.stdout, child.stderr]) {
        try { stream.resume?.(); } catch { /* unknown original closure stays pending */ }
      }
    } });
}

export function createQueryFindProviderHost(options) {
  return createProviderHost(options, false);
}

export function createControlledQueryFindProviderHost(options) {
  return createProviderHost(options, true);
}

export function createControlledQueryProviderHost(options) {
  return createProviderHost(options, true, 'indexed');
}

export function createControlledSemanticQueryProviderHost(options) {
  return createProviderHost(options, true, 'semantic');
}

export function createControlledDeterministicQueryProviderHost(options) {
  return createProviderHost(options, true, 'deterministic');
}

function createProviderHost(options, controlled, profile = 'find') {
  const indexed = profile !== 'find', semantic = profile === 'semantic', deterministic = profile === 'deterministic';
  const functions = controlled ? adapterFunctions.filter(k => k !== 'stop') : adapterFunctions;
  const optionKeys = ['authority', 'target', 'policies', 'capabilities', 'scope', 'adapters', 'launch', ...(controlled ? ['lifecycle'] : []),
    ...(semantic ? ['qualification'] : [])];
  const inputKeys = Object.hasOwn(options ?? {}, 'observation') ? [...optionKeys, 'observation'] : optionKeys;
  if (!(exact(options, inputKeys) || semantic && exact(options, [...inputKeys, 'semanticPreparation']))
      || !(options.authority instanceof SessionAuthority) || typeof options.launch !== 'function'
      || !exact(options.policies, ['adapter', 'transport', 'provider', 'work', 'business'])
      || !boundedPolicy(options.policies.adapter, adapterKeys) || !boundedPolicy(options.policies.transport, transportKeys)
      || !boundedPolicy(options.policies.provider, providerKeys) || !boundedPolicy(options.policies.business, businessKeys)
      || !exact(options.adapters, [...functions, 'controlEvidence'])
      || !functions.every(k => typeof options.adapters[k] === 'function') || !object(options.adapters.controlEvidence)
      || Object.hasOwn(options, 'observation') && typeof options.observation !== 'function')
    throw new TypeError('Exact trusted owner dependencies and explicit policies required.');
  const { authority, scope, launch } = options, t = options.target, c = options.capabilities;
  const { adapter: a, transport: p, provider: r, business: b } = options.policies;
  const matrix = indexed ? (semantic ? validateControlledSemanticQueryCapabilities : deterministic ? validateControlledDeterministicQueryCapabilities : validateControlledQueryCapabilities)(c) : null;
  const find = indexed ? matrix.routes['query.find'] : c;
  if (controlled) validateControlledProviderIdentity(t?.provider_identity);
  validatePolicy(options.policies.work); // Pure validation, never claim a second ledger.
  if (!exact(t, targetKeys) || t.project_identity !== authority.location.project_identity || !equal(t.binding, authority.binding)
      || !controlled && !equal(t.provider_identity, fixedProvider) || !utf8(t.input_root) || !path.win32.isAbsolute(t.input_root)
      || /[\x00-\x1f\x7f]/.test(t.input_root) || typeof t.selection_verified !== 'boolean'
      || typeof t.terminal_response_is_settlement !== 'boolean' || Buffer.byteLength(canonical(t)) > a.maxRequestBytes
      || typeof scope !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(scope)
      || !indexed && !exact(c, ['maxLimit', 'languages', 'pathGlob', 'regex', 'terminalResponseIsSettlement'])
      || !Number.isSafeInteger(find.maxLimit) || find.maxLimit <= 0 || find.maxLimit > a.maxQueryResults
      || !Array.isArray(find.languages) || find.languages.length !== 0 || find.pathGlob !== false || find.regex !== false
      || typeof c.terminalResponseIsSettlement !== 'boolean'
      || a.maxQueryResults > 50 || b.maxQueryResults > a.maxQueryResults || b.maxResultBytes > 65536
      || b.maxTextResultBytes > b.maxResultBytes || b.maxContextSections > b.maxQueryResults
      || r.maxPending !== a.maxPending || r.maxRequestBytes !== a.maxRequestBytes || r.maxResponseBytes !== a.maxTerminalBytes
      || r.maxRequestBytes > r.maxPendingBytes - r.maxResponseBytes
      || !Number.isSafeInteger(a.maxRequestBytes + 1) || !Number.isSafeInteger(p.maxControlFrameBytes + 1)
      || p.maxControlFrameBytes < controlBytes - 1 || p.maxWriteBytes < Math.max(a.maxRequestBytes + 1, controlBytes))
    throw new TypeError('Bound fixed target, supported find capability and coherent cross-layer limits required.');
  if (indexed && (p.maxTools < (semantic || deterministic ? 5 : 3) || !authority.lifecycleClock?.binding || typeof authority.lifecycleClock.check !== 'function'
      || b.maxQueryBytes > a.maxQueryBytes
      || Object.entries(matrix.routes).some(([route, cap]) => route === 'query.read'
        ? cap.maxReadLines > b.maxReadLines : cap.maxLimit > Math.min(a.maxQueryResults, route === 'query.context' ? b.maxContextSections : b.maxQueryResults))))
    throw new TypeError('Indexed query matrix, original clock and profile tool bootstrap budgets required.');
  let lifecycle = null;
  if (controlled) {
    const l = options.lifecycle;
    if (!exact(l, ['context', 'clock', 'policy', 'read'])
        || !exact(l.context, ['project_identity', 'binding', 'provider_identity', 'host_source_id'])
        || l.context.project_identity !== t.project_identity || !equal(l.context.binding, t.binding)
        || !equal(l.context.provider_identity, t.provider_identity)
        || typeof l.context.host_source_id !== 'string' || !/^[0-9a-f]{32}$/.test(l.context.host_source_id)
        || !object(l.clock) || typeof l.clock.check !== 'function' || typeof l.clock.remainingMs !== 'function'
        || indexed && !equal(l.clock.binding, authority.lifecycleClock.binding)
        || typeof l.read !== 'function'
        || !exact(l.policy, ['maxLifecycleInflight', 'maxLifecycleDispatches', 'maxLifecycleFrameBytes', 'maxLifecycleWriteBytes', 'maxBusinessWriteCount', 'maxBusinessWriteBytes'])
        || l.policy.maxLifecycleInflight !== 1 || l.policy.maxLifecycleDispatches !== 1
        || l.policy.maxLifecycleFrameBytes !== 8192 || l.policy.maxLifecycleWriteBytes !== 8193
        || !Number.isSafeInteger(l.policy.maxBusinessWriteCount) || l.policy.maxBusinessWriteCount <= 0
        || !Number.isSafeInteger(l.policy.maxBusinessWriteBytes) || l.policy.maxBusinessWriteBytes < a.maxRequestBytes + 1
        || l.policy.maxBusinessWriteCount > p.maxWriteCount - 1 || l.policy.maxBusinessWriteBytes > p.maxWriteBytes - 8193)
      throw new TypeError('Exact controlled lifecycle context and bounded clock/write capabilities required.');
    lifecycle = Object.freeze({ context: freezeCopy(l.context), policy: freezeCopy(l.policy), read: l.read,
      clock: Object.freeze({ check: l.clock.check.bind(l.clock), remainingMs: l.clock.remainingMs.bind(l.clock) }) });
  }
  const qualification = semantic ? requireSemanticQueryQualification(options.qualification,
    { authority, target: t, hostSourceId: lifecycle.context.host_source_id }) : null;
  // Startup input is captured before launch; it does not grant model or terminal
  // qualification. Only the original trusted owner may accept actual completion.
  const semanticPreparation = Object.hasOwn(options, 'semanticPreparation')
    ? normalizeSemanticPreparationBootstrap(options.semanticPreparation) : null;
  if (claimed.has(authority)) throw new TypeError('One Provider host owner for this authority lifetime.');
  const target = freezeCopy(t), policies = freezeCopy(options.policies), capabilities = freezeCopy(c);
  const adapters = Object.freeze({ ...options.adapters });
  const observation = options.observation;
  claimed.add(authority);
  let phase = 'Created', started = false, starting = false, closed = false, launchCount = 0;
  let coordinatorVersion = 0, coordinatorObservedAt = new Date().toISOString(), coordinatorListener = null;
  const coordinatorContent = current => {
    const states = {
      Created: ['starting', 'Starting', 'SERVICE_STARTING', 'Provider owner created; startup has not begun.'],
      Starting: ['starting', 'Starting', 'SERVICE_STARTING', 'Provider owner is starting its original child.'],
      Bootstrapping: ['starting', 'Starting', 'SERVICE_STARTING', 'Provider owner is bootstrapping the original transport.'],
      Running: ['ready', 'Available', 'SERVICE_READY', 'Provider query owner is available; adapter/index readiness is not asserted.'],
      Closing: ['stopping', 'Unavailable', 'SERVICE_DRAINING', 'Provider owner is closing its original resources.'],
      Failed: ['failed', 'Unavailable', 'COMPONENT_FAILED', 'Provider owner failed; no replacement owner was created.'],
      Exited: ['exited', 'Unavailable', 'COMPONENT_FAILED', 'Original Provider process exited.']
    };
    const [provider_state, queryState, queryReason, detail] = states[current] ?? states.Failed;
    return Object.freeze({ schema_version: 1, kind: 'coordinator_fact', provider_state,
      adapter_enabled: false, adapter_state: 'disabled',
      provider_query: Object.freeze({ state: queryState, reason_code: queryReason }),
      adapter_query: Object.freeze({ state: 'Disabled', reason_code: 'ADAPTER_DISABLED' }),
      reason_code: queryReason === 'SERVICE_READY' ? 'SERVICE_READY' : queryReason,
      detail });
  };
  let latestCoordinator;
  const coordinatorEvent = current => {
    const event = Object.freeze({ version: ++coordinatorVersion, observed_at: coordinatorObservedAt,
      content: coordinatorContent(current) });
    latestCoordinator = event;
    try { coordinatorListener?.(event); } catch { coordinatorListener = null; }
    return event;
  };
  const setPhase = (next, observedAt = new Date().toISOString()) => {
    if (phase === next) return;
    phase = next; coordinatorObservedAt = observedAt; coordinatorEvent(next);
  };
  const initialCoordinator = Object.freeze({ version: ++coordinatorVersion, observed_at: coordinatorObservedAt,
    content: coordinatorContent(phase) });
  latestCoordinator = initialCoordinator;
  let child = null, endHeldInput = null, channel = null, host = null, retirement = null, firstFailure = null, settling = false;
  let startupDiagnosticPhase = 'spawn', startupDiagnosticFailure = null, startupCompleted = false;
  const requests = deferred(), exited = deferred(), transportClosed = deferred();
  const record = (stage, code) => {
    firstFailure ??= Object.freeze({ stage, code });
    if (!startupCompleted && !startupDiagnosticFailure) {
      // Capture before closeInput can add a secondary transport failure. Only
      // the transport's fixed diagnostic codes are projected; never errors,
      // descriptor bytes, paths, control frames or query arguments.
      const internal = channel?.resources.startupDiagnostics?.firstFailure;
      startupDiagnosticFailure = Object.freeze(internal
        ? { phase: internal.phase, code: internal.code }
        : { phase: startupDiagnosticPhase, code });
    }
  };
  const settleRequests = () => {
    if (!closed || starting || settling) return;
    settling = true;
    // Port quiescence only. Authentication, writer and service proofs are separate.
    if (host) host.quiesced.then(() => requests.resolve(Object.freeze({ requests_settled: true })));
    else requests.resolve(Object.freeze({ requests_settled: true }));
  };
  const close = () => {
    closed = true;
    qualification?.revoke();
    if (!firstFailure && !channel?.resources.exitObserved) setPhase('Closing');
    try { host?.close(); }
    finally {
      if (channel) channel.closeInput();
      else if (endHeldInput) {
        const end = endHeldInput; endHeldInput = null;
        try { end(); } catch { record('transport', 'CAPABILITY_UNAVAILABLE'); }
      }
      settleRequests();
    }
    return Object.freeze({ status: 'Closed' });
  };
  const unavailable = terminal => {
    if (!closed) { record('transport', 'CAPABILITY_UNAVAILABLE'); setPhase(terminal ?? 'Failed'); close(); }
  };
  const check = (deadline, signal) => {
    if (closed || signal.aborted || channel?.resources.lost || channel?.resources.exitObserved) fail('CAPABILITY_UNAVAILABLE');
    if (performance.now() >= deadline) fail('STALE_OPERATION');
  };
  return Object.freeze({
    observeCoordinator(listener) {
      if (typeof listener !== 'function') throw new TypeError('Coordinator observer callback required.');
      if (coordinatorListener) throw new TypeError('One Coordinator observer is supported per Provider owner.');
      coordinatorListener = listener;
      try { listener(latestCoordinator); } catch { coordinatorListener = null; }
      return Object.freeze({ close() { if (coordinatorListener === listener) coordinatorListener = null; return Object.freeze({ status: 'Closed' }); } });
    },
    get coordinator() { return latestCoordinator; },
    async start(input) {
      if (started) throw new TypeError('Provider host start is single-use.');
      started = true; starting = true;
      let stage = 'validation', originalSettlement = null;
      try {
        if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline)
            || input.deadline <= performance.now() || input.deadline - performance.now() > 2147483647
            || !(input.signal instanceof AbortSignal) || input.signal.aborted) fail('STALE_OPERATION');
        const { deadline, signal } = input;
        if (!target.selection_verified || !target.terminal_response_is_settlement || !capabilities.terminalResponseIsSettlement)
          fail('CAPABILITY_UNAVAILABLE');
        check(deadline, signal); setPhase('Starting'); stage = 'launch'; launchCount++;
        const held = launch(Object.freeze({ input_root: target.input_root, provider_identity: target.provider_identity,
          ...(deterministic ? { query_profile: 'codedb-deterministic-v1' } : {}) }));
        // Reject an async launcher without leaving its rejection unobserved.
        // Never await it, promote its eventual value to a held child, or retry.
        if (held instanceof Promise) { held.catch(() => {}); fail('LAUNCH_FAILED'); }
        if (!object(held) || typeof held.then === 'function') fail('LAUNCH_FAILED');
        child = held;
        startupDiagnosticPhase = 'pipe-open';
        if (typeof child.stdin?.end === 'function') endHeldInput = child.stdin.end.bind(child.stdin);
        if (![child, child.stdin, child.stdout, child.stderr].every(v => object(v) && typeof v.on === 'function'
            && typeof v.removeListener === 'function')
            || typeof child.stdin.write !== 'function' || !endHeldInput) fail('LAUNCH_FAILED');
        const source = Object.freeze({});
        stage = 'transport';
        originalSettlement = observeOriginalSettlement(child, source);
        channel = (semantic ? createControlledSemanticQueryStdioTransport : deterministic ? createControlledDeterministicQueryStdioTransport : indexed ? createControlledQueryStdioTransport : createProviderStdioTransport)({ child, source, adapterPolicy: policies.adapter, policy: policies.transport,
          ...(controlled ? { lifecycle: { context: lifecycle.context, clock: lifecycle.clock, policy: lifecycle.policy } } : {}),
          ...(semanticPreparation ? { semanticPreparation } : {}) });
        originalSettlement.detach(); originalSettlement = null;
        channel.processExited.then(proof => { exited.resolve(proof); if (closed) setPhase('Exited'); else unavailable('Exited'); });
        channel.transportClosed.then(proof => {
          transportClosed.resolve(proof);
          // A child exit and stream closure are reported by the same transport;
          // let the process-exit proof win this turn before classifying a plain
          // transport loss as a failed Coordinator.
          queueMicrotask(() => { if (!channel?.resources.exitObserved) unavailable(); });
        });
        if (controlled) retirement = createControlledProviderRetirement({ channel, context: lifecycle.context,
          clock: lifecycle.clock, read: lifecycle.read });
        check(deadline, signal); setPhase('Bootstrapping');
        startupDiagnosticPhase = 'protocol-bootstrap';
        const transport = await channel.start({ deadline, signal });
        startupDiagnosticPhase = 'first-response';
        check(deadline, signal); stage = 'composition';
        // The bootstrap schema proves no model or terminal qualification.
        // Both owner-issued qualifications must be current before business assembly.
        qualification?.checkCurrent('query.search');
        // Observe loss through the same sole subscription. No second reader or ledger.
        const observedTransport = Object.freeze({ prepare: transport.prepare, write: transport.write,
          subscribe(events) {
            transport.subscribe({ frame: events.frame,
              communicationLost(event) { events.communicationLost(event); unavailable(); },
              processExited(event) { events.processExited(event); unavailable(); } });
          } });
        const provider = (semantic ? createControlledProviderSemanticQueryAdapter : deterministic ? createControlledProviderDeterministicQueryAdapter : indexed ? createControlledProviderQueryAdapter : controlled ? createControlledProviderFindAdapter : createProviderFindAdapter)(
          { authority, target, policy: policies.adapter, source, transport: observedTransport,
            ...(indexed ? { capabilities, businessPolicy: policies.business } : {}), ...(semantic ? { qualification } : {}) });
        host = (semantic ? createSemanticQueryHost : deterministic ? createDeterministicQueryHost : indexed ? createQueryHost : createQueryFindHost)({ authority, provider, providerPolicy: policies.provider, workPolicy: policies.work,
          businessPolicy: policies.business, capabilities, scope,
          adapters: controlled ? { ...adapters, stop: retirement.stop } : adapters, ...(semantic ? { qualification } : {}),
          ...(observation === undefined ? {} : { observation }) });
        check(deadline, signal); setPhase('Running');
        startupCompleted = true;
        return host;
      } catch (error) {
        const code = stage === 'launch' ? 'LAUNCH_FAILED' : error?.code === 'STALE_OPERATION' ? 'STALE_OPERATION'
          : stage === 'composition' ? 'COMPOSITION_FAILED' : 'CAPABILITY_UNAVAILABLE';
        record(stage, code); setPhase('Failed'); close();
        if (!channel && originalSettlement) {
          originalSettlement.processExited.then(proof => { exited.resolve(proof); setPhase('Exited'); });
          originalSettlement.transportClosed.then(proof => transportClosed.resolve(proof));
          originalSettlement.drain();
        }
        throw new ContractError(firstFailure.code, firstFailure.code);
      } finally { starting = false; settleRequests(); }
    },
    close,
    ...(controlled ? { closeAfterRetirement() {
      if (!host || host.admission.lifecycle.state !== 'ServiceStopped'
          || retirement?.resources.state !== 'ReceiptVerified' || host.resources.pending !== 0)
        fail('CAPABILITY_UNAVAILABLE');
      return close();
    } } : {}),
    get resources() { return Object.freeze({ phase: channel?.resources.exitObserved ? 'Exited' : phase,
      launchCount, childHeld: child !== null, admissionCreated: host !== null, closed, firstFailure,
      startupDiagnostics: Object.freeze({ phase: startupDiagnosticFailure?.phase ?? startupDiagnosticPhase,
        firstFailure: startupDiagnosticFailure,
        stderr: channel?.resources.startupDiagnostics?.stderr ?? Object.freeze({ prefix: '', bytesSeen: 0, retainedBytes: 0, truncated: false }) }),
      coordinator: Object.freeze({ version: coordinatorVersion, observed_at: coordinatorObservedAt,
        content: coordinatorContent(phase) }),
      transport: channel?.resources ?? null, ...(controlled ? { retirement: retirement?.resources ?? null } : {}) }); },
    requestsSettled: requests.promise, processExited: exited.promise, transportClosed: transportClosed.promise
  });
}
