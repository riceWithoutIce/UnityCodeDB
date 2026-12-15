// Offline protocol bridge only. Target/source assertions come from the trusted
// project owner; this module never launches, discovers or qualifies a Provider.
import path from 'node:path';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { canonical, equal, parseStrictBytes, ContractError } from './codedb-session-contract.mjs';
import { validateControlledProviderIdentity } from './codedb-session-controlled-retirement.mjs';
import { decodeBusinessRequest } from './codedb-session-business-adapter.mjs';
import { validateDeadlineProof } from './codedb-session-lifecycle.mjs';
import { hashBytes } from './codedb-session-contract.mjs';
import { requireSemanticQueryQualification } from './codedb-session-semantic-query-qualification.mjs';

const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw new ContractError(code, code); };
const utf8 = value => typeof value === 'string'
  && new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(value)) === value;
const id = value => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) && value.length === 32;
const fixedProvider = Object.freeze({ provider_id: 'killop/codedb-mcp', version: '0.5.0-28e3912-c2',
  commit: '28e3912d5cd67ff3499734984f3e3d626a204796',
  executable_sha256: '38c7d07dde2fa9e322ac0dcbb5ca8961921c8ea6aad548e6bd36e2277752e5e7' });
const policyKeys = ['maxQueryBytes', 'maxQueryResults', 'maxRequestBytes', 'maxResponseBytes', 'maxTerminalBytes', 'maxPending'];
const targetKeys = ['project_identity', 'binding', 'provider_identity', 'input_root',
  'selection_verified', 'terminal_response_is_settlement'];
const callbackKeys = ['terminal', 'communicationLost', 'processExited'];
const frozenCopy = value => {
  const copy = structuredClone(value);
  const freeze = v => { if (v !== null && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } };
  freeze(copy); return copy;
};

export function createProviderFindAdapter(options) {
  return createFindAdapter(options, false);
}

// Explicit new artifact profile. The legacy constructor never accepts this
// identity, and this constructor never falls back to the legacy fixed binary.
export function createControlledProviderFindAdapter(options) {
  return createFindAdapter(options, true);
}

// Explicit successor profile. Keeping the old constructors exact prevents an
// old find-only qualification from silently enabling another tool family.
export function validateControlledQueryCapabilities(value) {
  return validateQueryCapabilities(value, false);
}

export function validateControlledSemanticQueryCapabilities(value) {
  return validateQueryCapabilities(value, true);
}

// Mainline five-route profile. It deliberately has the same bounded route
// matrix as the semantic extension, but it does not accept a qualification or
// preparation dependency. The native peer must use its explicit deterministic
// text/symbol execution path.
export function validateControlledDeterministicQueryCapabilities(value) {
  return validateQueryCapabilities(value, true);
}

function validateQueryCapabilities(value, semantic) {
  const routes = ['query.find', 'query.read', 'query.text_search', ...(semantic ? ['query.search', 'query.context'] : [])];
  if (!exact(value, ['terminalResponseIsSettlement', 'routes']) || typeof value.terminalResponseIsSettlement !== 'boolean'
      || !value.routes || typeof value.routes !== 'object' || Array.isArray(value.routes)
      || !Object.hasOwn(value.routes, 'query.find') || Object.keys(value.routes).some(r => !routes.includes(r))
      || semantic && !exact(value.routes, routes))
    throw new TypeError('Exact controlled query route matrix required.');
  const captured = frozenCopy(value);
  for (const [route, cap] of Object.entries(captured.routes)) {
    const read = route === 'query.read';
    if (!exact(cap, read ? ['maxReadLines', 'languages'] : ['maxLimit', 'languages', 'pathGlob', 'regex'])
        || !Array.isArray(cap.languages) || cap.languages.length !== 0
        || read && (!Number.isSafeInteger(cap.maxReadLines) || cap.maxReadLines < 1 || cap.maxReadLines > 200)
        || !read && (!Number.isSafeInteger(cap.maxLimit) || cap.maxLimit < 1 || cap.maxLimit > (route === 'query.context' ? 40 : 50) || cap.pathGlob !== false || cap.regex !== false))
      throw new TypeError('Finite supported indexed-query capability required.');
  }
  return captured;
}

export function createControlledProviderQueryAdapter(options) {
  return createFindAdapter(options, true, 'indexed');
}

export function createControlledProviderSemanticQueryAdapter(options) {
  return createFindAdapter(options, true, 'semantic');
}

export function createControlledProviderDeterministicQueryAdapter(options) {
  return createFindAdapter(options, true, 'deterministic');
}

function createFindAdapter(options, controlled, profile = 'find') {
  const indexed = profile !== 'find', semantic = profile === 'semantic', deterministic = profile === 'deterministic';
  if (!exact(options, ['authority', 'target', 'policy', 'source', 'transport', ...(indexed ? ['capabilities', 'businessPolicy'] : []),
      ...(semantic ? ['qualification'] : [])]))
    throw new TypeError('Exact trusted Provider find dependencies required.');
  const { authority, source } = options;
  if (!(authority instanceof SessionAuthority) || source === null || typeof source !== 'object'
      || !exact(options.policy, policyKeys)
      || !policyKeys.every(k => Number.isSafeInteger(options.policy[k]) && options.policy[k] > 0)
      || options.policy.maxQueryResults > 50 // Fixed Provider find capability; never silently clamp caller policy.
      || !exact(options.transport, ['prepare', 'write', 'subscribe'])
      || typeof options.transport.prepare !== 'function' || typeof options.transport.write !== 'function' || typeof options.transport.subscribe !== 'function')
    throw new TypeError('Authority, source, bounded policy and transport required.');
  const policy = Object.freeze({ ...options.policy }), transport = Object.freeze({ ...options.transport });
  const target = options.target;
  if (controlled) validateControlledProviderIdentity(target?.provider_identity);
  if (!exact(target, targetKeys) || target.project_identity !== authority.location.project_identity
      || !equal(target.binding, authority.binding) || !controlled && !equal(target.provider_identity, fixedProvider)
      || !utf8(target.input_root) || !path.win32.isAbsolute(target.input_root) || /[\x00-\x1f\x7f]/.test(target.input_root)
      || typeof target.selection_verified !== 'boolean' || typeof target.terminal_response_is_settlement !== 'boolean'
      || Buffer.byteLength(canonical(target)) > policy.maxRequestBytes)
    throw new TypeError('Exact bound target and fixed Provider identity required.');
  const held = frozenCopy(target), pending = new Set(), dispatchPrepared = Symbol('prepared Provider find');
  const capabilities = indexed ? validateQueryCapabilities(options.capabilities, semantic || deterministic) : null;
  const qualification = semantic ? requireSemanticQueryQualification(options.qualification,
    { authority, target: held }) : null;
  const businessPolicy = indexed ? frozenCopy(options.businessPolicy) : null;
  if (indexed) {
    const payload_json = canonical({ query: 'policy', path_glob: null, limit: 1, language: null, regex: false });
    decodeBusinessRequest({ kind: 'query', operation_key: 'policy', payload_json, payload_sha256: hashBytes(Buffer.from(payload_json)),
      expected_snapshot_revision: 1, route: 'query.find', scope: 'policy', deadline: 1 }, businessPolicy);
    if (businessPolicy.maxQueryBytes > policy.maxQueryBytes) throw new TypeError('Query byte budget exceeds adapter capability.');
    if (!authority.lifecycleClock || typeof authority.lifecycleClock.check !== 'function' || !authority.lifecycleClock.binding)
      throw new TypeError('Current original authority clock required for indexed queries.');
    for (const [route, cap] of Object.entries(capabilities.routes)) {
      if (route === 'query.read' ? cap.maxReadLines > businessPolicy.maxReadLines
        : cap.maxLimit > Math.min(policy.maxQueryResults, route === 'query.context' ? businessPolicy.maxContextSections : businessPolicy.maxQueryResults))
        throw new TypeError('Route capability exceeds explicit owner policy.');
    }
  }
  const currentProof = proof => {
    validateDeadlineProof(proof);
    const binding = authority.lifecycleClock.binding;
    if (proof.clock_contract !== binding.clock_contract || proof.domain_id !== binding.domain_id || proof.frequency !== binding.frequency)
      fail('BINDING_CONFLICT');
    if (!authority.lifecycleClock.check(proof)) fail('STALE_OPERATION');
  };
  let sink = null, subscribed = false, lost = false, exited = false;
  const lose = () => { lost = true; qualification?.revoke(); sink?.communicationLost(); };
  const current = event => event !== null && typeof event === 'object' && event.source === source;
  const frame = event => {
    if (!current(event) || exited) return;
    if (!exact(event, ['source', 'bytes'])) { lose(); return; }
    let message, terminal;
    try {
      message = parseStrictBytes(event.bytes, policy.maxResponseBytes);
      if (message.jsonrpc !== '2.0' || !id(message.id) || !pending.has(message.id)) throw new Error('Uncorrelated response.');
      if (exact(message, ['jsonrpc', 'id', 'result'])) {
        const r = message.result;
        if (!exact(r, ['content', 'isError']) || typeof r.isError !== 'boolean' || !Array.isArray(r.content)
            || !r.content.every(item => exact(item, ['type', 'text']) && item.type === 'text' && typeof item.text === 'string'))
          throw new Error('Unsupported result.');
        terminal = { request_id: message.id, outcome: r.isError ? 'Failed' : 'Completed', text: r.content.map(v => v.text).join('\n') };
      } else if (exact(message, ['jsonrpc', 'id', 'error'])) {
        const e = message.error;
        if (!(exact(e, ['code', 'message']) || exact(e, ['code', 'message', 'data']))
            || !Number.isSafeInteger(e.code) || typeof e.message !== 'string') throw new Error('Invalid RPC error.');
        terminal = { request_id: message.id, outcome: 'Failed', text: e.message };
      } else throw new Error('Ambiguous response.');
      if (Buffer.byteLength(canonical(terminal)) > policy.maxTerminalBytes) throw new Error('Terminal byte budget exceeded.');
    } catch { lose(); return; }
    // Correlation ends only on a verified terminal or the held-source exit.
    // A communication loss still allows a subsequent valid late terminal.
    pending.delete(message.id); sink.terminal(terminal);
  };
  const callbacks = Object.freeze({
    frame,
    communicationLost(event) {
      if (current(event) && !exited) lose();
    },
    processExited(event) {
      if (!current(event) || exited) return;
      if (!exact(event, ['source', 'code', 'signal'])
          || !(Number.isSafeInteger(event.code) && event.code >= 0 && event.signal === null
            || event.code === null && typeof event.signal === 'string' && event.signal.length > 0 && event.signal.length <= 64)) {
        lose(); return;
      }
      exited = true; qualification?.revoke(); pending.clear(); sink.processExited({ code: event.code, signal: event.signal });
    }
  });
  return Object.freeze({
    subscribe(events) {
      if (subscribed || !exact(events, callbackKeys) || !callbackKeys.every(k => typeof events[k] === 'function'))
        throw new TypeError('One exact Provider port subscriber required.');
      subscribed = true; sink = Object.freeze({ ...events });
      try { transport.subscribe(callbacks); } catch (error) { lose(); throw error; }
    },
    prepare(message, beforeSend) {
      if ((semantic || deterministic) && typeof beforeSend !== 'function') throw new TypeError('Original synchronous dispatch gate required.');
      if (!subscribed || lost || exited || !held.selection_verified
          || !held.terminal_response_is_settlement || indexed && !capabilities.terminalResponseIsSettlement) fail('CAPABILITY_UNAVAILABLE');
      if (typeof message !== 'string') fail('INCOMPATIBLE_SCHEMA');
      if (Buffer.byteLength(message) > policy.maxRequestBytes) fail('REQUEST_TOO_LARGE');
      const m = parseStrictBytes(Buffer.from(message), policy.maxRequestBytes);
      const nonFind = m.tool !== 'codedb_find';
      if (canonical(m) !== message || !exact(m, ['request_id', 'tool', 'arguments', ...(indexed && nonFind ? ['deadline_proof'] : [])])
          || !id(m.request_id)) fail('INCOMPATIBLE_SCHEMA');
      let wireArguments, deadlineProof = null;
      const p = m.arguments, route = `query.${String(m.tool).slice(7)}`;
      if (indexed) {
        const cap = capabilities.routes[route];
        if (!cap || m.tool !== `codedb_${route.slice(6)}`) fail('CAPABILITY_UNAVAILABLE');
        const payload_json = canonical(p);
        decodeBusinessRequest({ kind: 'query', operation_key: 'prepare', payload_json, payload_sha256: hashBytes(Buffer.from(payload_json)),
          expected_snapshot_revision: 1, route, scope: 'prepare', deadline: 1 }, businessPolicy);
        if (route === 'query.read') {
          if (p.language !== null || p.end_line - p.start_line >= cap.maxReadLines || p.end_line > 4294967295
              || Buffer.byteLength(p.path) > policy.maxQueryBytes || /["<>|]/.test(p.path)
              || p.path.split('/').some(part => /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part))) fail('CAPABILITY_UNAVAILABLE');
        } else if (p.language !== null || p.path_glob !== null || p.regex || p.limit > cap.maxLimit
            || route !== 'query.find' && (!p.query.trim().length || p.query.includes('\0'))) fail('CAPABILITY_UNAVAILABLE');
        qualification?.checkCurrent(route);
        if (nonFind) { deadlineProof = frozenCopy(m.deadline_proof); currentProof(deadlineProof); }
        wireArguments = nonFind ? { ...p, project: held.input_root } : { query: p.query, project: held.input_root, max_results: p.limit };
      } else {
        if (m.tool !== 'codedb_find' || !exact(p, ['query', 'path_glob', 'limit', 'language', 'regex'])) fail('INCOMPATIBLE_SCHEMA');
        if (typeof p.query !== 'string' || p.query.length === 0 || Buffer.byteLength(p.query) > policy.maxQueryBytes
          || !Number.isSafeInteger(p.limit) || p.limit <= 0 || p.limit > policy.maxQueryResults
          || !(p.path_glob === null || typeof p.path_glob === 'string')
          || !(p.language === null || typeof p.language === 'string') || typeof p.regex !== 'boolean') fail('INCOMPATIBLE_SCHEMA');
        if (p.path_glob !== null || p.language !== null || p.regex) fail('CAPABILITY_UNAVAILABLE');
        wireArguments = { query: p.query, project: held.input_root, max_results: p.limit };
      }
      if (pending.has(m.request_id)) fail('BINDING_CONFLICT');
      if (pending.size >= policy.maxPending) fail('BUSY');
      const wire = Buffer.from(canonical({ jsonrpc: '2.0', id: m.request_id, method: 'tools/call',
        params: { name: m.tool, arguments: wireArguments, ...(deadlineProof ? { deadline_proof: deadlineProof } : {}) } }));
      if (wire.length > policy.maxRequestBytes) fail('REQUEST_TOO_LARGE');
      const transportPrepared = transport.prepare(wire);
      if (transportPrepared === null || typeof transportPrepared !== 'object' || !Object.isFrozen(transportPrepared)
          || typeof transportPrepared.then === 'function') fail('INCOMPATIBLE_SCHEMA');
      // No reservation or write during preparation. The caller holds this
      // bounded object only until its own synchronous admission checks finish.
      let consumed = false;
      return Object.freeze({ [dispatchPrepared]() {
        if (consumed) fail('BINDING_CONFLICT');
        consumed = true;
        if (lost || exited) fail('CAPABILITY_UNAVAILABLE');
        qualification?.checkCurrent(route);
        if (deadlineProof) currentProof(deadlineProof);
        if (pending.has(m.request_id)) fail('BINDING_CONFLICT');
        if (pending.size >= policy.maxPending) fail('BUSY');
        // The original port owns the local find deadline and current signal.
        // Qualification callbacks cannot extend it before the actual write.
        if (semantic || deterministic) beforeSend();
        pending.add(m.request_id);
        try {
          return Promise.resolve(transport.write(transportPrepared)).catch(error => { lose(); throw error; });
        } catch (error) { lose(); throw error; }
      } });
    },
    send(prepared) {
      if (prepared === null || typeof prepared !== 'object' || !Object.isFrozen(prepared)
          || Reflect.ownKeys(prepared).length !== 1 || !Object.hasOwn(prepared, dispatchPrepared)
          || typeof prepared[dispatchPrepared] !== 'function') fail('INCOMPATIBLE_SCHEMA');
      return prepared[dispatchPrepared]();
    }
  });
}
