import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { WorkAdmission } from './codedb-session-work-admission.mjs';
import { equal, ContractError } from './codedb-session-contract.mjs';
import { createBusinessExecuteAdapter } from './codedb-session-business-adapter.mjs';
import { createProviderPort, requireProviderPort } from './codedb-session-provider-port.mjs';

const compositions = new WeakMap();
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw new ContractError(code, code); };

// Construct execute BEFORE constructing the sole WorkAdmission. This avoids
// a constructor cycle; neither this factory nor a session creates admission.
// Capabilities describe a trusted provider adapter, not inferred tools/list data.
export function createQueryFindComposition({ authority, providerPort, policy, capabilities, scope }) {
  if (!(authority instanceof SessionAuthority) || typeof scope !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(scope)
      || !exact(capabilities, ['maxLimit', 'languages', 'pathGlob', 'regex', 'terminalResponseIsSettlement'])
      || !Number.isSafeInteger(capabilities.maxLimit) || capabilities.maxLimit <= 0
      || !Array.isArray(capabilities.languages) || capabilities.languages.length > 32
      || !capabilities.languages.every(v => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_+#.-]{0,63}$/.test(v))
      || new Set(capabilities.languages).size !== capabilities.languages.length
      || typeof capabilities.pathGlob !== 'boolean' || typeof capabilities.regex !== 'boolean'
      || capabilities.terminalResponseIsSettlement !== true) throw new TypeError('Explicit query.find capability and settle contract required.');
  requireProviderPort(providerPort, authority);
  if (compositions.has(authority)) throw new TypeError('One query composition for this authority lifetime.');
  capabilities = Object.freeze({ ...capabilities, languages: Object.freeze([...capabilities.languages]) });
  const identity = authority.location.project_identity, binding = structuredClone(authority.binding);
  let closed = false;
  const query = async input => {
    if (!exact(input, ['project_identity', 'binding', 'operation_id', 'challenge', 'principal', 'scope', 'route', 'payload', 'deadline', 'signal'])
        || input.project_identity !== identity || !equal(input.binding, binding) || input.scope !== scope
        || !exact(input.principal, ['sharing_key']) || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.principal.sharing_key)) fail('BINDING_CONFLICT');
    if (closed || input.route !== 'query.find') fail('CAPABILITY_UNAVAILABLE');
    const p = input.payload;
    if (p.limit > capabilities.maxLimit || p.language !== null && !capabilities.languages.includes(p.language)
        || p.path_glob !== null && !capabilities.pathGlob || p.regex && !capabilities.regex) fail('CAPABILITY_UNAVAILABLE');
    if (input.signal.aborted || performance.now() >= input.deadline) fail('STALE_OPERATION');
    const operation = providerPort.dispatch({ operation_id: input.operation_id, deadline: input.deadline,
      tool: 'codedb_find', arguments: p, signal: input.signal });
    // No Promise.race or local timeout: the admission owner already reports its
    // original deadline; its execute capacity stays held until actual settle.
    const result = await operation.completion;
    if (result.status !== 'TerminalResponse' || result.late || closed || input.signal.aborted
        || performance.now() >= input.deadline) fail('STALE_OPERATION');
    return { project_identity: input.project_identity, binding: input.binding, operation_id: input.operation_id,
      challenge: input.challenge, route: input.route, outcome: result.outcome,
      text: result.text, completeness: 'Unknown', source_refs: [] };
  };
  const execute = createBusinessExecuteAdapter({ policy, query, observation: async () => fail('CAPABILITY_UNAVAILABLE') });
  const api = Object.freeze({ execute, close() { closed = true; return providerPort.close(); },
    quiesced: providerPort.quiesced, processExited: providerPort.processExited,
    get resources() { return providerPort.resources; } });
  compositions.set(authority, api); return api;
}

// Sole host assembly, no launch or wire IO. Authentication/qualification and
// shutdown evidence remain explicit trusted dependencies, never legacy state.
export function createQueryFindHost({ authority, provider, providerPolicy, workPolicy, businessPolicy, capabilities, scope, adapters }) {
  if (!exact(adapters, ['authenticate', 'authenticateViewer', 'authorize', 'stop', 'controlEvidence'])
      || !['authenticate', 'authenticateViewer', 'authorize', 'stop'].every(k => typeof adapters[k] === 'function'))
    throw new TypeError('Exact trusted host adapters required.');
  const dependencies = Object.freeze({ ...adapters });
  const port = createProviderPort({ authority, provider, policy: providerPolicy });
  let composition;
  try { composition = createQueryFindComposition({ authority, providerPort: port, policy: businessPolicy, capabilities, scope }); }
  catch (error) { port.close(); throw error; }
  let admission;
  try {
    admission = new WorkAdmission({ authority, policy: workPolicy, adapters: { ...dependencies, execute: composition.execute,
      stop: async input => {
        composition.close(); await composition.quiesced;
        return dependencies.stop(input);
      } } });
  } catch (error) { composition.close(); throw error; }
  return Object.freeze({ admission, get resources() { return port.resources; },
    close() { admission.close(); return composition.close(); },
    quiesced: composition.quiesced, processExited: composition.processExited });
}
