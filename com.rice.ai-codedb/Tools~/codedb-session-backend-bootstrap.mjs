// Trusted product composition. No .ai imports, discovery, restart, listener or
// process creation on import. OS/native qualification remains explicit input.
import { prepareRuntimeNativeBinding } from './codedb-session-runtime-native-binding.mjs';
import { createSessionRuntime, deterministicSessionRuntimeFactories } from './codedb-session-runtime.mjs';
import { createSessionRoleIssuer } from './codedb-session-role-issuer.mjs';
import { createFailureFinalizer } from './codedb-session-backend-failure-finalizer.mjs';
import { createSourceAdmissionOwner } from './codedb-session-source-admission-owner.mjs';
import { createLifecycleEvidenceOwner } from './codedb-session-lifecycle.mjs';
import { createIntegrationEvidenceOwner } from './codedb-session-integration-observation.mjs';
import { equal, ContractError } from './codedb-session-contract.mjs';
import { resolveEditorStartupAdmission } from './codedb-session-editor-owner-control.mjs';

const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw new ContractError(code, code); };
const snapshot = value => {
  const result = structuredClone(value);
  const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } };
  freeze(result); return result;
};

/** Prepare one product backend; start is explicit, observation cannot start it.
 * editor.verify is a trusted Editor owner, not a role claim from Manager/MCP.
 * The caller supplies qualified OS capabilities; this function does not certify
 * binaries, synthesize leases, issue native qualification, or renew deadlines.
 */
export async function prepareSessionBackend(options, observePhase = null) {
  if (!exact(options, ['launcher', 'clock', 'native', 'editor', 'authority', 'roles', 'runtime'])
      || !exact(options.editor, ['grantId', 'verify']) || typeof options.editor.verify !== 'function'
      || typeof options.editor.grantId !== 'string'
      || !exact(options.authority, ['lifecycleClockModule', 'startupAdmission'])
      || !exact(options.roles, ['grants', 'enabledRoutes', 'maxGrants', 'qualificationMs', 'maxMemberships'])
      || !exact(options.runtime, ['endpoint', 'transportPolicy', 'policies', 'capabilities', 'scope', 'lifecyclePolicy', 'readClock'])
      || typeof options.runtime.readClock !== 'function') fail('INCOMPATIBLE_SCHEMA');
  const c = snapshot(options.launcher.descriptor.context), endpoint = snapshot(options.runtime.endpoint);
  if (endpoint.project_identity !== c.project_identity || !equal(endpoint.binding, c.binding)) fail('BINDING_CONFLICT');
  const editorGrant = options.roles?.grants?.find(g => g.grant_id === options.editor.grantId);
  if (editorGrant?.role !== 'Editor') fail('BINDING_CONFLICT');
  // Capture trusted settings before async preflight, preserving function ports
  // separately so a later caller cannot silently swap policy or clock identity.
  const settings = snapshot({ endpoint, transportPolicy: options.runtime.transportPolicy, policies: options.runtime.policies,
    capabilities: options.runtime.capabilities, scope: options.runtime.scope, lifecyclePolicy: options.runtime.lifecyclePolicy });
  const authoritySettings = Object.freeze({ ...options.authority });
  const clock = options.clock, readClock = options.runtime.readClock;
  const roleSettings = snapshot(options.roles);
  const verify = options.editor.verify, grantId = options.editor.grantId;
  let authority = null;
  let roles;
  const binding = await prepareRuntimeNativeBinding({ launcher: options.launcher, clock: options.clock, native: options.native,
    editor: { async verify(input) {
      if (input.authority !== authority) fail('BINDING_CONFLICT');
      const principal = roles.capabilityFor(grantId).principal_id;
      // Supply the original issued principal as a challenge to the trusted
      // Editor owner. Require its receipt to match; never fill missing facts.
      const receipt = await verify(Object.freeze({ ...input, editor_principal_id: principal }));
      if (receipt?.editor_principal_id !== principal) fail('BINDING_CONFLICT');
      return receipt;
    } } }, observePhase);
  // Compose the actual narrow owners here, after launcher preflight. Neither
  // caller-supplied verifiers nor imported JSON credentials enter this path.
  const source = createSourceAdmissionOwner({ projectRoot: c.project_root, binding: c.binding });
  const lifecycle = createLifecycleEvidenceOwner({ projectIdentity: c.project_identity, binding: c.binding });
  const integration = createIntegrationEvidenceOwner({ projectIdentity: c.project_identity, binding: c.binding });
  const closeEvidence = () => { source.close(); lifecycle.close(); integration.close(); };
  const bootstrap = Object.freeze({ ...source.verifiers,
    verifySessionEvent: lifecycle.verifySessionEvent, verifyInternalEvent: integration.verifyInternalEvent });
  let runtime;
  try {
    roles = createSessionRoleIssuer({ ...roleSettings,
      controlEvidence: Object.freeze({ ...lifecycle.controlEvidence, ...integration.controlEvidence }) });
    // Fixed launcher/clock/path prechecks have completed. The branded Editor
    // Restart gate now captures current inventory immediately before authority;
    // actual native qualification still uses that original authority later.
    const startupAdmission = await resolveEditorStartupAdmission(authoritySettings.startupAdmission);
    runtime = await createSessionRuntime({
    authorityOptions: { projectRoot: c.project_root, binding: c.binding, bootstrap,
      lifecycleClock: clock, lifecycleClockModule: authoritySettings.lifecycleClockModule, startupAdmission },
    endpoint, transportPolicy: settings.transportPolicy, factories: deterministicSessionRuntimeFactories,
    providerOptions: { target: binding.target, launch: binding.launch, scope: settings.scope,
      capabilities: settings.capabilities, policies: settings.policies,
      lifecycle: { context: { project_identity: c.project_identity, binding: c.binding, provider_identity: c.provider_identity,
        host_source_id: c.host_source_id }, clock, read: readClock, policy: settings.lifecyclePolicy } },
    issuer: { issue(input) {
      authority = input.authority; source.bind(authority); return roles.issuer.issue(input);
    } }, qualification: binding.qualification,
    }, observePhase);
  } catch (error) { if (!authority || authority.unavailable) closeEvidence(); throw error; }
  let startTask = Promise.resolve(), startUsed = false, finalizer = null, cleanupInput = null, cleanupTask = null;
  let cleanupPrerequisite = null;
  let normalReleaseTask = null, normalReleaseMode = null, normalReleaseInput = null;
  let sampleTask = Promise.resolve(), sampling = false, samplingClosed = false;
  // Methods always delegate to these exact owners. There is no factory on any
  // attach/reopen/reconnect path and no replacement launch after a failed start.
  return Object.freeze({
    start(input) {
      if (startUsed) return runtime.start(input);
      startUsed = true; startTask = runtime.start(input); return startTask;
    }, accept: socket => runtime.accept(socket), listen: () => runtime.listen(),
    // Trusted local owner methods. Credentials are generated for this one
    // runtime, never accepted from a Viewer/Manager/MCP request or a wire field.
    bindCoordinator(input) {
      try {
        if (runtime.resources.phase !== 'Running') fail('BACKEND_UNAVAILABLE');
        if (runtime.resources.admission?.state !== 'Serving') fail('AUTHORITY_RETIRING');
        const issued = source.issue('coordinator', input);
        return runtime.bindCoordinator({ admission: issued.admission, transport: issued.transport }, input);
      } catch (error) { return Promise.reject(error); }
    },
    bindIntegration(value, input) {
      try {
        if (runtime.resources.phase !== 'Running') fail('BACKEND_UNAVAILABLE');
        if (runtime.resources.admission?.state !== 'Serving') fail('AUTHORITY_RETIRING');
        if (!exact(value, ['client', 'inventory', 'policy'])) fail('INCOMPATIBLE_SCHEMA');
        const issued = source.issue('observation', input);
        return runtime.bindIntegration({ ...value, admission: issued.admission, transport: issued.transport }, input);
      } catch (error) { return Promise.reject(error); }
    },
    retire: () => runtime.retire(), closeAfterRetirement: () => runtime.closeAfterRetirement(),
    close: () => runtime.close(),
    release(input) {
      if (sampling) return Promise.reject(new TypeError('Original native sample must settle before release.'));
      if(normalReleaseMode==='Restart')return Promise.reject(new ContractError('BINDING_CONFLICT','Original release purpose cannot change.'));
      if(normalReleaseTask)return normalReleaseTask;
      if(!exact(input,['deadline','signal'])||!Number.isFinite(input.deadline)||!(input.signal instanceof AbortSignal))return Promise.reject(new TypeError('Original release control required.'));
      const request=Object.freeze({...input});
      normalReleaseMode='Ordinary'; normalReleaseInput=request;
      samplingClosed = true; normalReleaseTask=binding.settlePreflight(request).then(() => runtime.release(request)).then(result => { closeEvidence(); return result; });
      return normalReleaseTask;
    },
    // Trusted local lifecycle port only. No session or owner-control wire route
    // is added here, and an ordinary release cannot be upgraded to this receipt.
    releaseForRestart(input) {
      if(!exact(input,['deadline','signal'])||!Number.isFinite(input.deadline)||!(input.signal instanceof AbortSignal))
        return Promise.reject(new TypeError('Original restart release control required.'));
      if(normalReleaseMode==='Ordinary'||cleanupTask||sampling)
        return Promise.reject(new ContractError('BINDING_CONFLICT','Original normal service release is unavailable.'));
      if(normalReleaseInput&&(input.deadline!==normalReleaseInput.deadline||input.signal!==normalReleaseInput.signal))
        return Promise.reject(new ContractError('BINDING_CONFLICT','Original restart release cutoff cannot be renewed.'));
      if(!normalReleaseTask) {
        if(input.signal.aborted||performance.now()>=input.deadline)return Promise.reject(new ContractError('STALE_OPERATION','Original restart release expired.'));
        const request=Object.freeze({...input});normalReleaseInput=request;normalReleaseMode='Restart';samplingClosed=true;
        normalReleaseTask=Promise.resolve().then(()=>binding.settlePreflight(request))
          .then(()=>runtime.releaseForRestart(request)).then(result=>{closeEvidence();return result;});
      }
      return normalReleaseTask;
    },
    sample(input) {
      if (sampling || samplingClosed) return Promise.reject(new TypeError('One original native observation at a time.'));
      sampling = true;
      sampleTask = binding.sample(input).finally(() => { sampling = false; }); return sampleTask;
    },
    // Diagnostic cleanup has no normal release/service-stop authority. Caller
    // still waits original runtime release; unknown work keeps authority held.
    cleanupFailure(input, originalEditorSettled = null) {
      if (!exact(input, ['reason', 'deadline']) || typeof input.reason !== 'string' || !/^[A-Z_]{1,64}$/.test(input.reason)
          || !Number.isFinite(input.deadline) || originalEditorSettled !== null && typeof originalEditorSettled?.then !== 'function')
        return Promise.reject(new TypeError('Exact diagnostic reason and original cutoff required.'));
      if (cleanupInput && (input.reason !== cleanupInput.reason || input.deadline !== cleanupInput.deadline))
        return Promise.reject(new TypeError('Diagnostic cleanup cannot renew its original cutoff.'));
      if (cleanupInput && cleanupPrerequisite !== originalEditorSettled)
        return Promise.reject(new TypeError('Original Editor settlement cannot be replaced.'));
      if (!finalizer) {
        cleanupInput = Object.freeze({ ...input });
        cleanupPrerequisite = originalEditorSettled;
        // Private Editor composition supplies its ORIGINAL handoff settlement,
        // never a wire/caller receipt. Native cleanup runs first inside the
        // finalizer, while disposal must retain every original startup writer.
        const originalStartSettled = originalEditorSettled === null ? startTask
          : Promise.all([startTask.catch(() => {}), Promise.resolve(originalEditorSettled).catch(() => {})]);
        finalizer = createFailureFinalizer({ runtime, binding, authority, startTask: originalStartSettled,
          sampling: { stop() { samplingClosed = true; }, settled: sampleTask }, clients: [], deadline: input.deadline,
          now: () => performance.now(), record() {} }, observePhase);
      }
      cleanupTask ??= finalizer.run(input.reason).then(result => {
        if (result.authority_disposed === true) closeEvidence(); return result;
      });
      return cleanupTask;
    },
    capabilityFor: id => roles.capabilityFor(id),
    get resources() { return Object.freeze({ runtime: runtime.resources, native: binding.resources,
      evidence: Object.freeze({ source: source.resources, lifecycle: lifecycle.resources, integration: integration.resources }) }); }
  });
}
