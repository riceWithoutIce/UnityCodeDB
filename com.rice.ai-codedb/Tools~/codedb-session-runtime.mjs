// One production composition seam. Importing this module performs no IO. Only
// an explicit trusted owner creates/starts it; observation never starts a child.
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { WorkAdmission } from './codedb-session-work-admission.mjs';
import { SnapshotChannel } from './codedb-session-snapshot-channel.mjs';
import { createControlledDeterministicQueryProviderHost } from './codedb-session-query-find-provider-host.mjs';
import { SessionHostTransport, validateSessionHostTransportPolicy } from './codedb-session-host-transport.mjs';
import { existingBudget, exact, requireBudget, validatePolicy } from './codedb-session-resource-budget.mjs';
import { equal, canonical, validateDefinition, ContractError } from './codedb-session-contract.mjs';
import { validateEndpoint, validateRoleCapability, validateMcpCapability } from './codedb-session-host-contract.mjs';

const runtimes = new WeakSet();
// The mainline runtime has one explicit, model-free query profile. Semantic
// preparation remains an isolated extension and cannot enter through the
// default composition seam.
const defaults = Object.freeze({ createAuthority: options => SessionAuthority.create(options),
  createProviderHost: createControlledDeterministicQueryProviderHost,
  createTransport: options => new SessionHostTransport(options) });
const fail = code => { throw new ContractError(code, code); };
const copy = value => {
  const result = structuredClone(value);
  const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } };
  freeze(result); return result;
};
function control(input) {
  if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline)
      || input.deadline <= performance.now() || input.deadline - performance.now() > 2147483647
      || !(input.signal instanceof AbortSignal) || input.signal.aborted) fail('STALE_OPERATION');
  return Object.freeze({ deadline: input.deadline, signal: input.signal });
}
function current(input) {
  if (input.signal.aborted || performance.now() >= input.deadline) fail('STALE_OPERATION');
}
function bounded(promise, input) {
  return new Promise((resolve, reject) => {
    let done = false, timer;
    const finish = (fn, value) => {
      if (done) return; done = true; clearTimeout(timer); input.signal.removeEventListener('abort', abort); fn(value);
    };
    const abort = () => finish(reject, new ContractError('STALE_OPERATION', 'Original runtime deadline or cancellation.'));
    const expired = () => {
      if (done) return;
      // Node/Windows timers may wake before the fractional original cutoff.
      // An early wake must not report timeout while the original cleanup can
      // still finish in budget. Re-arm the SAME cutoff, never extend it.
      const remaining = input.deadline - performance.now();
      if (remaining > 0 && !input.signal.aborted) timer = setTimeout(expired, Math.ceil(remaining));
      else abort();
    };
    timer = setTimeout(expired, Math.max(1, Math.ceil(input.deadline - performance.now())));
    input.signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(value => {
      if (input.signal.aborted || performance.now() >= input.deadline) abort();
      else finish(resolve, value);
    }, error => finish(reject, error));
    if (input.signal.aborted || performance.now() >= input.deadline) abort();
  });
}
function issuedRoles(result, endpoint, workPolicy, transportPolicy) {
  if (!exact(result, ['credentials', 'adapters', 'business']) || !Array.isArray(result.credentials)
      || !result.credentials.length || !exact(result.adapters, ['authenticate', 'authenticateViewer', 'authorize', 'controlEvidence'])
      || !['authenticate', 'authenticateViewer', 'authorize'].every(k => typeof result.adapters[k] === 'function')
      || !result.adapters.controlEvidence || typeof result.adapters.controlEvidence !== 'object'
      || !exact(result.business, ['credentialFor', 'qualificationMs', 'maxMemberships'])
      || typeof result.business.credentialFor !== 'function'
      || !Number.isSafeInteger(result.business.qualificationMs) || result.business.qualificationMs <= 0
      || result.business.qualificationMs > workPolicy.maxRequestMs
      || !Number.isSafeInteger(result.business.maxMemberships) || result.business.maxMemberships <= 0
      || result.business.maxMemberships > workPolicy.maxRetainedOperations
      || result.credentials.length > transportPolicy.maxCredentials) throw new TypeError('Bound trusted role issuer output required.');
  const ids = new Set(), secrets = new Set(), roles = new Set();
  const credentials = result.credentials.map(record => {
    if (!exact(record, ['capability', 'channelCredential'])) throw new TypeError('Exact issued credential record required.');
    const capability = copy(record.capability);
    if (capability.role === 'MCP') validateMcpCapability(capability); else validateRoleCapability(capability, capability.role);
    if (capability.project_identity !== endpoint.project_identity || !equal(capability.binding, endpoint.binding)
        || capability.endpoint_epoch !== endpoint.endpoint_epoch || ids.has(capability.credential_id)
        || secrets.has(capability.secret) || capability.role === 'Viewer' && capability.scopes.length !== 0)
      throw new TypeError('Current endpoint, independent role credentials and read-only Viewer required.');
    ids.add(capability.credential_id); secrets.add(capability.secret); roles.add(capability.role);
    return Object.freeze({ capability, channelCredential: record.channelCredential });
  });
  if (!['Editor', 'MCP', 'Viewer'].every(role => roles.has(role))) throw new TypeError('Editor, MCP and Viewer issuance required.');
  if (credentials.reduce((bytes, record) => bytes + Buffer.byteLength(canonical(record.capability)), 0) > transportPolicy.maxCredentialBytes)
    throw new TypeError('Bound role credential bytes exceed transport policy.');
  return Object.freeze({ credentials: Object.freeze(credentials), adapters: Object.freeze({ ...result.adapters }),
    business: Object.freeze({ ...result.business }) });
}
function startupEditor(receipt, authority, credentials, workPolicy) {
  const request = receipt.editor_session_request;
  if (!exact(request, ['project_identity', 'binding', 'role', 'lease_deadline', 'lease_observed_at', 'recover_drain_id'])
      || request.project_identity !== authority.location.project_identity || !equal(request.binding, authority.binding)
      || request.role !== 'Editor' || request.recover_drain_id !== null
      || !Number.isFinite(request.lease_deadline) || request.lease_deadline <= performance.now()
      || request.lease_deadline > performance.now() + workPolicy.maxRequestMs) fail('EDITOR_OFFLINE');
  validateDefinition(request.lease_observed_at, 'snapshot-wire', 'time');
  if (Date.parse(request.lease_observed_at) > Date.now()) fail('EDITOR_OFFLINE');
  const issued = credentials.find(x => x.capability.role === 'Editor' && x.capability.principal_id === receipt.editor_principal_id);
  if (!issued) fail('BINDING_CONFLICT');
  return Object.freeze({ request: copy(request), capability: issued.capability });
}

// issuer and qualification are trusted in-process ports, never request payloads.
// verifyStart must validate actual fixed artifact/native/clock prerequisites and
// the original authenticated Editor lease; its exact local receipt includes
// editor_session_request and editor_principal_id bound to an issued Editor.
// its bound receipt is not automatic production R1 or service-stop acceptance.
// releaseResources must observe/release the original held native resources; it
// cannot substitute a PID lookup or a new process. The runtime releases authority
// last, after this port and the original provider promises have really settled.
export async function createSessionRuntime(options) {
  if (!exact(options, ['authorityOptions', 'providerOptions', 'endpoint', 'issuer', 'qualification', 'transportPolicy', 'factories'])
      || !exact(options.issuer, ['issue']) || typeof options.issuer.issue !== 'function'
      || !exact(options.qualification, ['verifyStart', 'releaseResources'])
      || !['verifyStart', 'releaseResources'].every(k => typeof options.qualification[k] === 'function')
      || !exact(options.providerOptions, ['target', 'policies', 'capabilities', 'scope', 'launch', 'lifecycle'])
      || !exact(options.factories, ['createAuthority', 'createProviderHost', 'createTransport'])
      || !Object.values(options.factories).every(fn => typeof fn === 'function'))
    throw new TypeError('Explicit runtime owner, issuer, qualification and composition dependencies required.');
  const factories = Object.freeze({ ...options.factories });
  const issuer = Object.freeze({ ...options.issuer }), qualification = Object.freeze({ ...options.qualification });
  const endpoint = copy(options.endpoint), transportPolicy = validateSessionHostTransportPolicy(options.transportPolicy);
  const workPolicy = validatePolicy(options.providerOptions.policies?.work);
  validateEndpoint(endpoint);
  const authority = await factories.createAuthority(options.authorityOptions);
  if (!(authority instanceof SessionAuthority) || runtimes.has(authority)) throw new TypeError('One runtime per real SessionAuthority.');
  runtimes.add(authority);
  let owner, issued;
  try {
    if (endpoint.project_identity !== authority.location.project_identity || !equal(endpoint.binding, authority.binding))
      throw new TypeError('Runtime endpoint must belong to its one authority.');
    // Issuance is a local synchronous owner operation, not an unbounded external
    // discovery or authentication wait while holding an unpublished authority.
    issued = issuedRoles(issuer.issue(Object.freeze({ authority, endpoint })), endpoint, workPolicy, transportPolicy);
    owner = factories.createProviderHost({ ...options.providerOptions, authority, adapters: issued.adapters });
    if (!owner || !['start', 'close', 'closeAfterRetirement'].every(k => typeof owner[k] === 'function'))
      throw new TypeError('Controlled original Provider host owner required.');
  } catch (error) {
    // No child has been started. Dispose only this original local authority;
    // its ownership/publication evidence is retained by SessionAuthority.
    await authority.dispose(); throw error;
  }
  const target = copy(options.providerOptions.target);
  const lifecycleClockBinding = copy(authority.lifecycleClock?.binding ?? null);
  let phase = 'Created', startUsed = false, host = null, transport = null, closed = false;
  let startTask = null, releaseTask = null, firstFailure = null, bootstrapSession = null, bootstrapTimer = null;
  let bootstrapPrincipal = null;
  const record = error => { firstFailure ??= Object.freeze({ code: error?.code ?? 'CAPABILITY_UNAVAILABLE' }); };
  const close = () => {
    if (!closed) {
      closed = true;
      // A local close error must not skip another original owned resource. Its
      // unknown completion remains visible and blocks release through the same
      // original settle/exit promises; it is never repaired by replacing owner.
      try { transport?.close(); } catch (error) { record(error); }
      clearTimeout(bootstrapTimer); bootstrapTimer = null;
      try { bootstrapSession?.detach(); } catch (error) { record(error); }
      bootstrapSession = null;
      try { owner.close(); } catch (error) { record(error); }
      if (phase !== 'Released') phase = 'Closing';
    }
    return Object.freeze({ status: 'Closed' });
  };
  const start = input => {
    if (startUsed || closed) return Promise.reject(new TypeError('Runtime start is single-use; attach cannot restart it.'));
    let request;
    try { request = control(input); } catch (error) { return Promise.reject(error); }
    startUsed = true; phase = 'Qualifying';
    const challenge = Object.freeze({});
    startTask = (async () => {
      try {
        const receipt = await qualification.verifyStart(Object.freeze({ authority, target, lifecycle_clock_binding: lifecycleClockBinding,
          challenge, deadline: request.deadline, signal: request.signal }));
        current(request);
        if (closed || !exact(receipt, ['project_identity', 'binding', 'provider_identity', 'lifecycle_clock_binding', 'challenge',
          'editor_session_request', 'editor_principal_id'])
            || receipt.challenge !== challenge || receipt.project_identity !== authority.location.project_identity
            || !equal(receipt.binding, authority.binding) || !equal(receipt.provider_identity, target.provider_identity)
            || !equal(receipt.lifecycle_clock_binding, lifecycleClockBinding)) fail('BINDING_CONFLICT');
        // verifyStart authenticates the actual Editor source as well as native
        // qualifications. This original lease, not Viewer/MCP attachment, grants
        // launch eligibility; bootstrap latency never renews its cutoff.
        const editor = startupEditor(receipt, authority, issued.credentials, workPolicy);
        const eligibleStart = Object.freeze({ deadline: Math.min(request.deadline, editor.request.lease_deadline), signal: request.signal });
        phase = 'Starting'; host = await owner.start(eligibleStart); current(eligibleStart);
        if (closed) fail('CAPABILITY_UNAVAILABLE');
        if (!(host?.admission instanceof WorkAdmission) || !(host.admission.snapshotChannel instanceof SnapshotChannel))
          throw new TypeError('Provider host must return its sole WorkAdmission and SnapshotChannel.');
        const initial = await host.admission.attach(editor.request, issued.business.credentialFor(editor.capability),
          { signal: request.signal, timeoutMs: Math.max(1, Math.floor(eligibleStart.deadline - performance.now())) });
        if (initial.status !== 'Attached') fail(initial.reason === 'BUSY' ? 'BUSY' : 'EDITOR_OFFLINE');
        bootstrapSession = initial.session; bootstrapPrincipal = editor.capability.principal_id;
        if (closed) { bootstrapSession.detach(); bootstrapSession = null; fail('CAPABILITY_UNAVAILABLE'); }
        current(eligibleStart);
        bootstrapTimer = setTimeout(() => { bootstrapSession?.detach(); bootstrapSession = null; },
          Math.max(1, editor.request.lease_deadline - performance.now()));
        bootstrapTimer.unref();
        const budget = requireBudget(existingBudget(authority), authority);
        const takeBootstrapEditor = capability => {
          if (!bootstrapSession || closed || capability.role !== 'Editor' || capability.principal_id !== bootstrapPrincipal
              || capability.project_identity !== endpoint.project_identity || !equal(capability.binding, endpoint.binding)
              || capability.endpoint_epoch !== endpoint.endpoint_epoch) return null;
          const session = bootstrapSession; bootstrapSession = null;
          clearTimeout(bootstrapTimer); bootstrapTimer = null; return session;
        };
        transport = factories.createTransport({ authority, snapshotChannel: host.admission.snapshotChannel,
          resourceBudget: budget, endpoint, credentials: issued.credentials, policy: transportPolicy,
          workAdmission: host.admission, business: Object.freeze({ ...issued.business, takeBootstrapEditor }) });
        if (!transport || !['accept', 'listen', 'close'].every(k => typeof transport[k] === 'function'))
          throw new TypeError('Bound host transport required.');
        phase = 'Running'; return Object.freeze({ status: 'Running' });
      } catch (error) { record(error); close(); phase = 'Failed'; throw error; }
    })();
    return bounded(startTask, request).catch(error => { record(error); close(); phase = 'Failed'; throw error; });
  };
  const running = () => {
    if (closed || phase !== 'Running' || authority.unavailable || !transport) fail('BACKEND_UNAVAILABLE');
    return transport;
  };
  return Object.freeze({
    start,
    // Both require a started runtime. Neither calls start/launch/issuer again.
    accept: socket => running().accept(socket),
    listen: () => running().listen(),
    retire: () => { if (!host || closed) fail('BACKEND_UNAVAILABLE'); return host.admission.retire(); },
    closeAfterRetirement: () => {
      if (!host || closed) fail('BACKEND_UNAVAILABLE');
      const result = owner.closeAfterRetirement(); transport?.close(); closed = true; phase = 'Closing'; return result;
    },
    close,
    release(input) {
      let request;
      try { request = control(input); } catch (error) { return Promise.reject(error); }
      close();
      if (!releaseTask) {
        releaseTask = (async () => {
          // Keep the actual task, even if its caller times out. No new host,
          // authority or release operation is created on a later observation.
          if (startTask) await startTask.catch(() => {});
          let processExit = null, transportClose = null;
          if (owner.resources?.childHeld) {
            await owner.requestsSettled;
            [processExit, transportClose] = await Promise.all([owner.processExited, owner.transportClosed]);
          }
          // A launch attempt can fail before returning a ChildProcess while its
          // native launcher still owns partial resources. Only that original
          // resource owner can verify their disposition; childHeld=false is not
          // sufficient proof that nothing was allocated.
          if (owner.resources?.childHeld || owner.resources?.launchCount > 0) {
            current(request);
            const challenge = Object.freeze({});
            const receipt = await qualification.releaseResources(Object.freeze({ authority, providerOwner: owner,
              process_exit: processExit, transport_close: transportClose, challenge,
              deadline: request.deadline, signal: request.signal }));
            current(request);
            if (!exact(receipt, ['project_identity', 'binding', 'challenge', 'resources_released'])
                || receipt.project_identity !== authority.location.project_identity || !equal(receipt.binding, authority.binding)
                || receipt.challenge !== challenge || receipt.resources_released !== true) fail('BINDING_CONFLICT');
          }
          // Original socket tasks retain their capacity through close. Do not
          // release publication ownership while an old connection can still run.
          while (transport?.resources.connections > 0) {
            current(request); await new Promise(resolve => setTimeout(resolve, 1));
          }
          current(request); await authority.dispose(); phase = 'Released';
          return Object.freeze({ status: 'Released', service_quiesced: host?.admission.lifecycle.state === 'ServiceStopped',
            process_exit: processExit, transport_close: transportClose });
        })().catch(error => { record(error); phase = 'ReleaseUnconfirmed'; throw error; });
      }
      return bounded(releaseTask, request);
    },
    get resources() { return Object.freeze({ phase, startUsed, closed, firstFailure,
      provider: owner.resources, admission: host?.admission.lifecycle ?? null, transport: transport?.resources ?? null,
      qualification: 'TRUSTED_OWNER_PORT_REQUIRED_NOT_AUTOMATIC_PRODUCTION_R1' }); }
  });
}

// Actual factories are explicit and exported so a trusted composition can use
// them without the runtime detecting environment, installed state or old roots.
export const deterministicSessionRuntimeFactories = defaults;
export const sessionRuntimeFactories = deterministicSessionRuntimeFactories;
