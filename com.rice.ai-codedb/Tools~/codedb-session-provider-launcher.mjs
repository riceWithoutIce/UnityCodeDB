// Fixed Provider preflight and one synchronous spawn, through trusted primitives.
// No filesystem/process discovery, qualification, business ledger or restart.
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { equal, hashBytes, parseStrictBytes, ContractError } from './codedb-session-contract.mjs';

const win = path.win32;
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const object = v => v !== null && typeof v === 'object';
const hex = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) && v.length === 64;
const positive = v => Number.isSafeInteger(v) && v > 0;
const fail = code => { throw new ContractError(code, code); };
const policyKeys = ['maxPathChars', 'maxAncestorEntries', 'maxManifestBytes', 'maxConfigBytes', 'maxExecutableBytes'];
const primitiveKeys = ['inspectPath', 'readBoundedFile', 'digestBoundedFile', 'spawn'];
const fixed = Object.freeze({ provider_id: 'killop/codedb-mcp', version: '0.5.0-28e3912-c2',
  commit: '28e3912d5cd67ff3499734984f3e3d626a204796',
  executable_sha256: '38c7d07dde2fa9e322ac0dcbb5ca8961921c8ea6aad548e6bd36e2277752e5e7' });
const sameProvider = value => exact(value, Object.keys(fixed)) && Object.keys(fixed).every(k => value[k] === fixed[k]);
const manifestKeys = ['schema_version', 'provider_id', 'version', 'commit', 'sha256', 'executable', 'protocol', 'capability_contract', 'source'];
const manifestExpected = Object.freeze({ schema_version: 2, provider_id: fixed.provider_id, version: fixed.version,
  commit: fixed.commit, sha256: fixed.executable_sha256, executable: 'codebase-mcp.exe',
  protocol: 'codedb-cli-v1', capability_contract: 'codedb-search-tools-v1', source: 'https://github.com/killop/codedb-mcp' });
const utf8 = value => typeof value === 'string'
  && new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(value)) === value;
const freezeCopy = value => {
  const copy = structuredClone(value);
  const freeze = v => { if (object(v)) { Object.values(v).forEach(freeze); Object.freeze(v); } };
  freeze(copy); return copy;
};
function checkedPath(value, maximum) {
  if (!utf8(value) || value.length > maximum || !/^[A-Za-z]:\\/.test(value)
      || /[\x00-\x1f\x7f<>"|?*]/.test(value) || value.slice(2).includes(':')
      || win.normalize(value) !== value) fail('INCOMPATIBLE_SCHEMA');
  const tail = value.slice(3);
  if (tail && tail.split('\\').some(segment => !segment || segment === '.' || segment === '..'
      || /[. ]$/.test(segment) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment)))
    fail('INCOMPATIBLE_SCHEMA');
  return value;
}
const samePath = (a, b) => a.toLowerCase() === b.toLowerCase();
const contains = (root, candidate) => {
  const relative = win.relative(root, candidate);
  return relative === '' || !win.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..\\');
};

export async function prepareProviderLauncher(options) {
  try {
    if (!exact(options, ['target', 'layout', 'policy', 'environment', 'adapters', 'deadline', 'signal'])
        || !exact(options.target, ['input_root', 'provider_identity']) || !sameProvider(options.target.provider_identity)
        || !exact(options.layout, ['provider_root', 'runtime_root', 'config_sha256']) || !hex(options.layout.config_sha256)
        || !exact(options.policy, policyKeys) || !policyKeys.every(k => positive(options.policy[k]))
        || !exact(options.environment, ['SystemRoot', 'WINDIR', 'TEMP', 'TMP'])
        || !exact(options.adapters, primitiveKeys) || !primitiveKeys.every(k => typeof options.adapters[k] === 'function'))
      fail('INCOMPATIBLE_SCHEMA');
    const target = freezeCopy(options.target), layout = freezeCopy(options.layout), policy = freezeCopy(options.policy);
    const environment = freezeCopy(options.environment), adapters = Object.freeze({ ...options.adapters });
    const { deadline, signal } = options;
    if (!Number.isFinite(deadline) || !(signal instanceof AbortSignal)) fail('INCOMPATIBLE_SCHEMA');
    const check = () => { if (signal.aborted || performance.now() >= deadline) fail('STALE_OPERATION'); };
    check();
    const input = checkedPath(target.input_root, policy.maxPathChars);
    const provider = checkedPath(layout.provider_root, policy.maxPathChars);
    const runtime = checkedPath(layout.runtime_root, policy.maxPathChars);
    if (win.dirname(runtime) !== win.join(input, 'AIWork', '.runtime', 'codedb')
        || contains(input, provider) || contains(provider, input)) fail('BINDING_CONFLICT');
    const executable = win.join(provider, 'codebase-mcp.exe'), manifest = win.join(provider, 'provider-manifest.json');
    const configDir = win.join(runtime, 'config'), config = win.join(configDir, 'codedb-mcp.toml'), temp = win.join(runtime, 'tmp');
    [executable, manifest, configDir, config, temp].forEach(p => checkedPath(p, policy.maxPathChars));
    for (const p of Object.values(environment)) checkedPath(p, policy.maxPathChars);
    if (environment.SystemRoot !== environment.WINDIR || environment.TEMP !== temp || environment.TMP !== temp)
      fail('BINDING_CONFLICT');
    const inspections = new Map();
    const add = (initial, kind) => {
      let candidate = initial;
      while (true) {
        const key = candidate.toLowerCase(), prior = inspections.get(key);
        if (prior && prior.kind !== kind) fail('BINDING_CONFLICT');
        if (!prior) {
          if (inspections.size >= policy.maxAncestorEntries) fail('CAPABILITY_UNAVAILABLE');
          inspections.set(key, { path: candidate, kind });
        }
        const parent = win.dirname(candidate); if (parent === candidate) break;
        candidate = parent; kind = 'Directory';
      }
    };
    for (const p of [input, runtime, configDir, temp, provider]) add(p, 'Directory');
    for (const p of [executable, manifest, config]) add(p, 'File');
    // Check all static paths/counts before the first primitive call.
    const checked = [];
    for (const expected of inspections.values()) {
      check();
      const observed = await adapters.inspectPath(expected.path, Object.freeze({ deadline, signal }));
      check();
      if (!exact(observed, ['kind', 'reparse', 'real_path']) || observed.kind !== expected.kind || observed.reparse !== false
          || typeof observed.real_path !== 'string') fail('CAPABILITY_UNAVAILABLE');
      checkedPath(observed.real_path, policy.maxPathChars);
      if (!samePath(observed.real_path, expected.path)) fail('BINDING_CONFLICT');
      checked.push(expected.path);
    }
    const read = async (p, maximum) => {
      check(); const bytes = await adapters.readBoundedFile(p, Object.freeze({ maxBytes: maximum, deadline, signal })); check();
      if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > maximum) fail('INCOMPATIBLE_SCHEMA');
      return Buffer.from(bytes);
    };
    const digest = async (p, maximum) => {
      check(); const result = await adapters.digestBoundedFile(p, Object.freeze({ maxBytes: maximum, deadline, signal })); check();
      if (!exact(result, ['bytes', 'sha256']) || !positive(result.bytes) || result.bytes > maximum || !hex(result.sha256))
        fail('INCOMPATIBLE_SCHEMA');
      return Object.freeze({ ...result });
    };
    const manifestDocument = parseStrictBytes(await read(manifest, policy.maxManifestBytes), policy.maxManifestBytes);
    if (!exact(manifestDocument, manifestKeys) || !equal(manifestDocument, manifestExpected)) fail('BINDING_CONFLICT');
    const exeDigest = await digest(executable, policy.maxExecutableBytes);
    if (exeDigest.sha256 !== fixed.executable_sha256) fail('BINDING_CONFLICT');
    const configDigest = await digest(config, policy.maxConfigBytes);
    if (configDigest.sha256 !== layout.config_sha256) fail('BINDING_CONFLICT');
    const configBytes = await read(config, policy.maxConfigBytes);
    // Bind the actual text bytes too, rather than trusting two inconsistent reads.
    if (configBytes.length !== configDigest.bytes || hashBytes(configBytes) !== layout.config_sha256) fail('BINDING_CONFLICT');
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(configBytes);
    check();
    const preflight = freezeCopy({ input_root: input, provider_identity: target.provider_identity, provider_root: provider,
      runtime_root: runtime, executable, manifest, config, config_sha256: layout.config_sha256,
      executable_sha256: exeDigest.sha256, checked_paths: checked });
    const argv = Object.freeze(['--config', config, 'mcp', input]);
    const spawnOptions = Object.freeze({ cwd: input, shell: false, windowsHide: true,
      stdio: Object.freeze(['pipe', 'pipe', 'pipe']), env: environment });
    let consumed = false;
    const launch = supplied => {
      if (consumed) fail('CAPABILITY_UNAVAILABLE');
      consumed = true;
      if (!exact(supplied, ['input_root', 'provider_identity']) || supplied.input_root !== input
          || !sameProvider(supplied.provider_identity)) fail('BINDING_CONFLICT');
      check();
      let held;
      try { held = adapters.spawn(executable, argv, spawnOptions); }
      catch { fail('CAPABILITY_UNAVAILABLE'); }
      if (held instanceof Promise) { held.catch(() => {}); fail('CAPABILITY_UNAVAILABLE'); }
      if (!object(held) || typeof held.then === 'function'
          || ![held, held.stdin, held.stdout, held.stderr].every(v => object(v) && typeof v.on === 'function')
          || typeof held.stdin.write !== 'function' || typeof held.stdin.end !== 'function'
          || typeof held.stdout.listenerCount !== 'function') fail('CAPABILITY_UNAVAILABLE');
      // Never check time/abort after spawn and discard a handle already acquired.
      // The host receives this child and applies its own original startup cutoff.
      return held;
    };
    return Object.freeze({ launch, preflight });
  } catch (error) {
    const code = ['INCOMPATIBLE_SCHEMA', 'BINDING_CONFLICT', 'CAPABILITY_UNAVAILABLE', 'STALE_OPERATION'].includes(error?.code)
      ? error.code : error instanceof TypeError ? 'INCOMPATIBLE_SCHEMA' : 'CAPABILITY_UNAVAILABLE';
    fail(code);
  }
}
