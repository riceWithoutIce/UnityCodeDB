import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { WorkAdmission } from './codedb-session-work-admission.mjs';
import { equal, ContractError } from './codedb-session-contract.mjs';
import { createBusinessExecuteAdapter } from './codedb-session-business-adapter.mjs';
import { createProviderPort, requireProviderPort } from './codedb-session-provider-port.mjs';
import { validateControlledQueryCapabilities, validateControlledSemanticQueryCapabilities, validateControlledDeterministicQueryCapabilities } from './codedb-session-provider-find-adapter.mjs';
import { validateDeadlineProof } from './codedb-session-lifecycle.mjs';
import { requireSemanticQueryQualification } from './codedb-session-semantic-query-qualification.mjs';

const compositions = new WeakMap();
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw new ContractError(code, code); };

// Construct execute BEFORE constructing the sole WorkAdmission. This avoids
// a constructor cycle; neither this factory nor a session creates admission.
// Capabilities describe a trusted provider adapter, not inferred tools/list data.
export function createQueryFindComposition({ authority, providerPort, policy, capabilities, scope, observation }) {
  return createComposition({ authority, providerPort, policy, capabilities, scope, observation }, false);
}

export function createQueryComposition({ authority, providerPort, policy, capabilities, scope, observation }) {
  return createComposition({ authority, providerPort, policy, capabilities, scope, observation }, 'indexed');
}

export function createSemanticQueryComposition(options) {
  if (!(exact(options, ['authority', 'providerPort', 'policy', 'capabilities', 'scope', 'qualification'])
      || exact(options, ['authority', 'providerPort', 'policy', 'capabilities', 'scope', 'qualification', 'observation'])))
    throw new TypeError('Exact semantic composition dependencies required.');
  return createComposition(options, 'semantic');
}

export function createDeterministicQueryComposition({ authority, providerPort, policy, capabilities, scope, observation }) {
  return createComposition({ authority, providerPort, policy, capabilities, scope, observation }, 'deterministic');
}

function createComposition({ authority, providerPort, policy, capabilities, scope, qualification: suppliedQualification, observation }, profile) {
  if (observation !== undefined && typeof observation !== 'function') throw new TypeError('Trusted observation execution callback required.');
  const indexed = profile === 'indexed' || profile === 'semantic' || profile === 'deterministic', semantic = profile === 'semantic';
  const qualification = semantic ? requireSemanticQueryQualification(suppliedQualification, { authority }) : null;
  if (indexed) {
    capabilities = (semantic ? validateControlledSemanticQueryCapabilities : profile === 'deterministic'
      ? validateControlledDeterministicQueryCapabilities : validateControlledQueryCapabilities)(capabilities);
    if (capabilities.terminalResponseIsSettlement !== true || !authority?.lifecycleClock?.binding
        || typeof authority.lifecycleClock.check !== 'function') throw new TypeError('Original bound clock and terminal contract required.');
  }
  if (!(authority instanceof SessionAuthority) || typeof scope !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(scope)
      || !indexed && (!exact(capabilities, ['maxLimit', 'languages', 'pathGlob', 'regex', 'terminalResponseIsSettlement'])
      || !Number.isSafeInteger(capabilities.maxLimit) || capabilities.maxLimit <= 0
      || !Array.isArray(capabilities.languages) || capabilities.languages.length > 32
      || !capabilities.languages.every(v => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_+#.-]{0,63}$/.test(v))
      || new Set(capabilities.languages).size !== capabilities.languages.length
      || typeof capabilities.pathGlob !== 'boolean' || typeof capabilities.regex !== 'boolean'
      || capabilities.terminalResponseIsSettlement !== true)) throw new TypeError('Explicit query capability and settle contract required.');
  requireProviderPort(providerPort, authority);
  if (compositions.has(authority)) throw new TypeError('One query composition for this authority lifetime.');
  if (!indexed) capabilities = Object.freeze({ ...capabilities, languages: Object.freeze([...capabilities.languages]) });
  const identity = authority.location.project_identity, binding = structuredClone(authority.binding);
  let closed = false;
  const currentProof = proof => {
    validateDeadlineProof(proof); const clock = authority.lifecycleClock, b = clock.binding;
    if (proof.clock_contract !== b.clock_contract || proof.domain_id !== b.domain_id || proof.frequency !== b.frequency) fail('BINDING_CONFLICT');
    if (!clock.check(proof)) fail('STALE_OPERATION');
  };
  const query = async input => {
    const nonFind = input.route !== 'query.find';
    if (!exact(input, ['project_identity', 'binding', 'operation_id', 'challenge', 'principal', 'scope', 'route', 'payload', 'deadline', 'signal',
      ...(indexed && nonFind ? ['deadline_proof'] : [])])
        || input.project_identity !== identity || !equal(input.binding, binding) || input.scope !== scope
        || !exact(input.principal, ['sharing_key']) || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.principal.sharing_key)) fail('BINDING_CONFLICT');
    const cap = indexed ? capabilities.routes[input.route] : input.route === 'query.find' ? capabilities : null;
    if (closed || !cap) fail('CAPABILITY_UNAVAILABLE');
    qualification?.checkCurrent(input.route);
    const p = input.payload;
    if (input.route === 'query.read') {
      if (p.end_line - p.start_line >= cap.maxReadLines || p.language !== null && !cap.languages.includes(p.language)) fail('CAPABILITY_UNAVAILABLE');
    } else if (p.limit > cap.maxLimit || p.language !== null && !cap.languages.includes(p.language)
        || p.path_glob !== null && !cap.pathGlob || p.regex && !cap.regex) fail('CAPABILITY_UNAVAILABLE');
    if (indexed && nonFind) currentProof(input.deadline_proof);
    if (input.signal.aborted || performance.now() >= input.deadline) fail('STALE_OPERATION');
    const operation = providerPort.dispatch({ operation_id: input.operation_id, deadline: input.deadline,
      tool: `codedb_${input.route.slice(6)}`, arguments: p, signal: input.signal,
      ...(indexed && nonFind ? { deadline_proof: input.deadline_proof } : {}) });
    // No Promise.race or local timeout: the admission owner already reports its
    // original deadline; its execute capacity stays held until actual settle.
    const result = await operation.completion;
    if (result.status !== 'TerminalResponse' || result.late || closed || input.signal.aborted
        || performance.now() >= input.deadline) fail('STALE_OPERATION');
    qualification?.checkCurrent(input.route);
    if (indexed && nonFind) currentProof(input.deadline_proof);
    return { project_identity: input.project_identity, binding: input.binding, operation_id: input.operation_id,
      challenge: input.challenge, route: input.route, outcome: result.outcome,
      text: result.text, completeness: 'Unknown', source_refs: [] };
  };
  const executeBusiness = createBusinessExecuteAdapter({ policy, query, observation: async input => {
    if (closed || !observation) fail('CAPABILITY_UNAVAILABLE');
    return observation(input);
  } });
  const execute = async input => {
    if (input?.request?.kind === 'query' && !(indexed ? Object.hasOwn(capabilities.routes, input.request.route) : input.request.route === 'query.find'))
      fail('CAPABILITY_UNAVAILABLE');
    return executeBusiness(input);
  };
  const api = Object.freeze({ execute, close() { closed = true; qualification?.revoke(); return providerPort.close(); },
    quiesced: providerPort.quiesced, processExited: providerPort.processExited,
    get resources() { return providerPort.resources; } });
  compositions.set(authority, api); return api;
}

// Sole host assembly, no launch or wire IO. Authentication/qualification and
// shutdown evidence remain explicit trusted dependencies, never legacy state.
export function createQueryFindHost({ authority, provider, providerPolicy, workPolicy, businessPolicy, capabilities, scope, adapters, observation }) {
  return createHost({ authority, provider, providerPolicy, workPolicy, businessPolicy, capabilities, scope, adapters, observation }, false);
}

export function createQueryHost({ authority, provider, providerPolicy, workPolicy, businessPolicy, capabilities, scope, adapters, observation }) {
  return createHost({ authority, provider, providerPolicy, workPolicy, businessPolicy, capabilities, scope, adapters, observation }, 'indexed');
}

export function createSemanticQueryHost(options) {
  const keys = ['authority', 'provider', 'providerPolicy', 'workPolicy', 'businessPolicy', 'capabilities', 'scope', 'adapters', 'qualification'];
  if (!(exact(options, keys) || exact(options, [...keys, 'observation']))) throw new TypeError('Exact semantic host dependencies required.');
  return createHost(options, 'semantic');
}

export function createDeterministicQueryHost(options) {
  return createHost(options, 'deterministic');
}

function createHost({ authority, provider, providerPolicy, workPolicy, businessPolicy, capabilities, scope, adapters,
  qualification, observation }, profile) {
  const indexed = profile === 'indexed' || profile === 'semantic' || profile === 'deterministic', semantic = profile === 'semantic';
  if (!exact(adapters, ['authenticate', 'authenticateViewer', 'authorize', 'stop', 'controlEvidence'])
      || !['authenticate', 'authenticateViewer', 'authorize', 'stop'].every(k => typeof adapters[k] === 'function'))
    throw new TypeError('Exact trusted host adapters required.');
  const dependencies = Object.freeze({ ...adapters });
  const port = createProviderPort({ authority, provider, policy: providerPolicy });
  let composition;
  try { composition = (semantic ? createSemanticQueryComposition : profile === 'deterministic'
    ? createDeterministicQueryComposition : indexed ? createQueryComposition : createQueryFindComposition)(
    { authority, providerPort: port, policy: businessPolicy, capabilities, scope, ...(semantic ? { qualification } : {}),
      ...(observation === undefined ? {} : { observation }) }); }
  catch (error) { port.close(); throw error; }
  let admission;
  try {
    admission = new WorkAdmission({ authority, policy: workPolicy, adapters: { ...dependencies, execute: composition.execute,
      stop: async input => {
        // Keep retirement transport usable until the stop adapter resolves.
        // Receipt validation remains with the existing lifecycle owner;
        // port quiescence and the later close/EOF are separate steps.
        const receipt = await dependencies.stop(input);
        composition.close(); await composition.quiesced;
        return receipt;
      } } });
  } catch (error) { composition.close(); throw error; }
  return Object.freeze({ admission, get resources() { return port.resources; },
    close() { admission.close(); return composition.close(); },
    quiesced: composition.quiesced, processExited: composition.processExited });
}
