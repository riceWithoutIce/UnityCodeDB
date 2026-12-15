// Product backend launcher. Explicit artifact/layout only; import performs no IO.
import path from 'node:path';
import { createHash } from 'node:crypto';
import { validateDefinition } from './codedb-session-contract.mjs';
import { startupPhaseObserver } from './codedb-session-startup-diagnostics.mjs';

const win = path.win32;
const PATH_LIMIT = 4096;
const MAX_INPUTS = 32;
const MAX_INPUT_BYTES = 8192;
const HEX64 = /^[0-9a-f]{64}$/u;
// Match the existing Windows inspectPaths transport envelope. Keep this pure
// launcher independent of concrete filesystem/process implementations.
export const controlledLauncherPathBatchLimits = Object.freeze({ maxPaths: 32, maxRequestBytes: 16384 });

const fail = code => { const e = new TypeError(code); e.code = code; throw e; };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => record(value) && Reflect.ownKeys(value).length === keys.length
  && keys.every(key => Object.prototype.propertyIsEnumerable.call(value, key));
const clone = value => structuredClone(value);
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
};

function ordinaryPath(value, name) {
  if (typeof value !== 'string' || value.length === 0 || value.length > PATH_LIMIT
      || !/^[A-Za-z]:[\\/]/u.test(value) || /[\x00-\x1f\x7f<>"|?*]/u.test(value)
      || value.includes(':', 2)) fail('INCOMPATIBLE_SCHEMA');
  const normalized = value.replaceAll('/', '\\');
  if (win.normalize(normalized) !== normalized) fail('INCOMPATIBLE_SCHEMA');
  const parts = normalized.length === 3 ? [] : normalized.slice(3).split('\\');
  if (parts.some(part => !part || part === '.' || part === '..' || /[. ]$/u.test(part)
      || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(part)))
    fail('INCOMPATIBLE_SCHEMA');
  return normalized;
}

const samePath = (a, b) => a.toLowerCase() === b.toLowerCase();
const contains = (root, candidate) => {
  const relative = win.relative(root, candidate);
  return relative === '' || (!win.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..\\'));
};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const identityEqual = (value, expected) => exact(value, Object.keys(expected))
  && Object.keys(expected).every(key => value[key] === expected[key]);

function assertDescriptor(descriptor, artifact) {
  if (!exact(descriptor, ['runtime_root', 'context', 'query_profile']) || descriptor.query_profile !== 'codedb-deterministic-v1') fail('INCOMPATIBLE_SCHEMA');
  if (typeof descriptor.runtime_root !== 'string' || descriptor.runtime_root.includes('\\')) fail('INCOMPATIBLE_SCHEMA');
  const runRoot = ordinaryPath(descriptor.runtime_root, 'runtime_root');
  const c = descriptor.context;
  if (!exact(c, ['project_identity', 'binding', 'provider_identity', 'host_source_id', 'project_root', 'domain_id', 'frequency'])
      || typeof c.project_identity !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(c.project_identity)
      || !record(c.binding) || !identityEqual(c.provider_identity, artifact.provider_identity)
      || !/^[0-9a-f]{32}$/u.test(c.host_source_id) || !/^[0-9a-f]{32}$/u.test(c.domain_id)
      || !Number.isSafeInteger(c.frequency) || c.frequency <= 0) fail('INCOMPATIBLE_SCHEMA');
  validateDefinition(c.binding, 'snapshot-wire', 'binding');
  const project = ordinaryPath(c.project_root, 'project_root');
  const lifecycle = c.binding.lifecycle_id;
  if (typeof lifecycle !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(lifecycle)
      || /[. ]$/.test(lifecycle) || c.project_root.includes('\\')
      || descriptor.runtime_root !== c.project_root + '/Library/CodeDB/backend/' + lifecycle + '/' + c.binding.owner_epoch) fail('BINDING_CONFLICT');
  return { runRoot, project, context: c };
}

function pathPlan(runtimeRoot, projectRoot) {
  const root = ordinaryPath(runtimeRoot), project = ordinaryPath(projectRoot);
  return Object.freeze({
    input: root + '\\config', project, assets: project + '\\Assets',
    config: root + '\\config\\config.toml', storage: root + '\\storage',
    log: root + '\\output\\activity.log', modelSentinel: root + '\\output\\model-sentinel', temp: root + '\\tmp',
    output: root + '\\output',
  });
}

function checkedAdapters(adapters) {
  const keys = ['inspectPaths', 'readBoundedFile', 'digestBoundedFile', 'spawn'];
  if (!exact(adapters, keys) || keys.some(key => typeof adapters[key] !== 'function')) fail('INCOMPATIBLE_SCHEMA');
  return Object.freeze({ ...adapters });
}

/**
 * Prepare one controlled child. The caller supplies all filesystem/process
 * operations; no real operation occurs until the returned launch is invoked.
 */
export async function prepareControlledLauncher(options, observePhase = null) {
  const phase = startupPhaseObserver(observePhase);
  if (!exact(options, ['artifact', 'descriptor', 'inputs', 'environment', 'deadline', 'signal', 'adapters'])) fail('INCOMPATIBLE_SCHEMA');
  if (!exact(options.artifact, ['executable', 'bytes', 'provider_identity', 'entrypoint'])
      || options.artifact.entrypoint !== 'codedb-session-backend-v1'
      || !Number.isSafeInteger(options.artifact.bytes) || options.artifact.bytes <= 0 || options.artifact.bytes > 256 * 1024 * 1024
      || !exact(options.artifact.provider_identity, ['provider_id', 'version', 'commit', 'executable_sha256'])
      || options.artifact.provider_identity.provider_id !== 'rice/codedb-controlled'
      || options.artifact.provider_identity.version !== '0.5.0-controlled-v1'
      || !/^[0-9a-f]{40}$/.test(options.artifact.provider_identity.commit)
      || !HEX64.test(options.artifact.provider_identity.executable_sha256)) fail('INCOMPATIBLE_SCHEMA');
  const artifact = freeze(clone(options.artifact));
  const { runRoot, project, context } = assertDescriptor(options.descriptor, artifact);
  const descriptorCopy = freeze(clone(options.descriptor)), descriptorText = canonicalDescriptor(descriptorCopy);
  // Keep only a digest for startup diagnostics; the descriptor itself never
  // enters a failure record or query result.
  const descriptorSha256 = sha256(Buffer.from(descriptorText, 'utf8'));
  if (Buffer.byteLength(descriptorText, 'utf8') > 8192) fail('INCOMPATIBLE_SCHEMA');
  if (!Array.isArray(options.inputs) || options.inputs.length === 0 || options.inputs.length > MAX_INPUTS)
    fail('INCOMPATIBLE_SCHEMA');
  if (!Number.isFinite(options.deadline) || !(options.signal instanceof AbortSignal)) fail('INCOMPATIBLE_SCHEMA');
  const envKeys = ['SystemRoot', 'WINDIR', 'TEMP', 'TMP'];
  if (!exact(options.environment, envKeys)) fail('INCOMPATIBLE_SCHEMA');
  const environment = Object.fromEntries(envKeys.map(key => [key, ordinaryPath(options.environment[key], key)]));
  if (environment.SystemRoot.toLowerCase() !== environment.WINDIR.toLowerCase()
      || environment.TEMP.toLowerCase() !== pathPlan(runRoot, project).temp.toLowerCase()
      || environment.TMP.toLowerCase() !== pathPlan(runRoot, project).temp.toLowerCase()) fail('BINDING_CONFLICT');
  const adapters = checkedAdapters(options.adapters);
  const plan = pathPlan(runRoot, project);
  const executable = ordinaryPath(artifact.executable, 'executable');
  if (contains(project, executable)) fail('BINDING_CONFLICT');
  const allPaths = [runRoot, plan.input, plan.project, plan.assets, plan.config, plan.storage,
    plan.output, plan.log, plan.modelSentinel, plan.temp, executable];
  const inputRows = options.inputs.map(input => {
    if (!exact(input, ['path', 'bytes', 'sha256']) || typeof input.bytes !== 'number'
        || !Number.isSafeInteger(input.bytes) || input.bytes <= 0 || input.bytes > MAX_INPUT_BYTES
        || !HEX64.test(input.sha256)) fail('INCOMPATIBLE_SCHEMA');
    const file = ordinaryPath(input.path, 'input.path');
    if (file !== plan.config) fail('BINDING_CONFLICT');
    return Object.freeze({ path: file, bytes: input.bytes, sha256: input.sha256 });
  });
  if (new Set(inputRows.map(row => row.path.toLowerCase())).size !== inputRows.length
      || !inputRows.some(row => row.path === plan.config)
      || inputRows.length !== 1) fail('BINDING_CONFLICT');
  inputRows.forEach(row => allPaths.push(row.path));
  const signal = options.signal, deadline = options.deadline;
  const now = () => {
    if (signal.aborted || performance.now() >= deadline) fail('STALE_OPERATION');
  };
  now();
  // Match the native profile limits before the first filesystem capability.
  if (allPaths.some(p => Buffer.byteLength(p.replaceAll('\\', '/'), 'utf8') > 2048)
      || plan.assets.length > 1024) fail('CAPABILITY_UNAVAILABLE');
  const inspected = [];
  const absentPaths = new Set([plan.storage, plan.log, plan.modelSentinel]);
  const filePaths = new Set([plan.config, executable, ...inputRows.map(v => v.path)]);
  const inspections = new Map();
  for (let p of allPaths) {
    const direct = p;
    while (true) {
      const key = p.toLowerCase();
      const kind = p !== direct ? 'Directory' : absentPaths.has(p) ? 'Absent' : filePaths.has(p) ? 'File' : 'Directory';
      if (inspections.has(key) && inspections.get(key).kind !== kind) fail('BINDING_CONFLICT');
      if (!inspections.has(key)) inspections.set(key, {path:p,kind});
      if (inspections.size > 128) fail('CAPABILITY_UNAVAILABLE');
      const parent = win.dirname(p); if (parent === p) break; p = parent;
    }
  }
  let rows = [], requestBytes = 2;
  const flush = async () => {
    if (!rows.length) return;
    now();
    const requested = Object.freeze(rows);
    const observed = await adapters.inspectPaths(requested, Object.freeze({ signal, deadline }));
    now();
    if (!Array.isArray(observed) || observed.length !== requested.length
        || Reflect.ownKeys(observed).length !== observed.length + 1) fail('CAPABILITY_UNAVAILABLE');
    // Bind every result before accepting any prefix. The port cannot substitute
    // a reordered path, a weaker expected kind, or an incomplete receipt batch.
    for (let i = 0; i < requested.length; i++) {
      const row = requested[i], receipt = observed[i];
      if (!exact(receipt, ['kind', 'reparse', 'real_path']) || receipt.kind !== row.expectedKind
          || receipt.reparse !== false || typeof receipt.real_path !== 'string') fail('CAPABILITY_UNAVAILABLE');
      const real = ordinaryPath(receipt.real_path, 'real_path');
      if (!samePath(real, row.path)) fail('BINDING_CONFLICT');
    }
    inspected.push(...requested.map(row => row.path));
    rows = []; requestBytes = 2;
  };
  phase('LAUNCHER_PATHS_CHECK');
  for (const {path:p, kind:expectedKind} of inspections.values()) {
    now();
    const bytes = Buffer.byteLength(JSON.stringify(p));
    if (rows.length === controlledLauncherPathBatchLimits.maxPaths
        || requestBytes + bytes + (rows.length ? 1 : 0) > controlledLauncherPathBatchLimits.maxRequestBytes) await flush();
    rows.push(Object.freeze({ path: p, expectedKind }));
    requestBytes += bytes + (rows.length > 1 ? 1 : 0);
  }
  await flush();
  phase('LAUNCHER_PATHS_CHECKED'); phase('LAUNCHER_FILES_CHECK');
  now();
  const executableDigest = await adapters.digestBoundedFile(executable,
    Object.freeze({ maxBytes: 256 * 1024 * 1024, signal, deadline }));
  now();
  if (!exact(executableDigest, ['bytes', 'sha256']) || !Number.isSafeInteger(executableDigest.bytes)
      || executableDigest.bytes !== artifact.bytes || executableDigest.sha256 !== artifact.provider_identity.executable_sha256) fail('BINDING_CONFLICT');
  const targetBytes = new Map();
  for (const input of inputRows) {
    now();
    const bytes = await adapters.readBoundedFile(input.path, Object.freeze({ maxBytes: MAX_INPUT_BYTES, signal, deadline }));
    now();
    if (!(bytes instanceof Uint8Array) || bytes.byteLength !== input.bytes || sha256(bytes) !== input.sha256) fail('BINDING_CONFLICT');
    targetBytes.set(input.path, input);
  }
  phase('LAUNCHER_FILES_CHECKED');
  const preflight = freeze({ identity: clone(artifact.provider_identity), descriptor: descriptorCopy,
    descriptor_sha256: descriptorSha256, paths: plan,
    environment, executable, inspected_paths: inspected, inputs: inputRows });
  let consumed = false; let held = null; let argvSha256 = null;
  const launch = target => {
    if (consumed) fail('CAPABILITY_UNAVAILABLE');
    consumed = true;
    if (!exact(target, ['input_root', 'provider_identity', 'query_profile']) || target.input_root !== descriptorCopy.context.project_root
        || !identityEqual(target.provider_identity, artifact.provider_identity) || target.query_profile !== descriptorCopy.query_profile) fail('BINDING_CONFLICT');
    now();
    const argv = Object.freeze(['--codedb-session-backend-v1', descriptorText]);
    argvSha256 = sha256(Buffer.from(JSON.stringify(argv), 'utf8'));
    const spawnOptions = Object.freeze({ cwd: plan.project, shell: false, windowsHide: true,
      stdio: Object.freeze(['pipe', 'pipe', 'pipe']), env: Object.freeze({ ...environment }) });
    try { held = adapters.spawn(executable, argv, spawnOptions); }
    catch (error) {
      // The original primitive may have acquired a partial child before failing.
      if (error?.child) held = error.child;
      throw error;
    }
    // Assign ownership before checking the child shape. If a platform adapter
    // returns a late/partial handle, the caller can still drain that exact
    // handle from the error instead of silently losing a created process.
    if (held instanceof Promise) held.catch(() => {});
    const valid = record(held) && typeof held.then !== 'function' && held.stdin && held.stdout && held.stderr
      && typeof held.stdin.end === 'function' && typeof held.stdin.write === 'function'
      && typeof held.stdin.on === 'function' && typeof held.stdout.on === 'function' && typeof held.stderr.on === 'function';
    if (!valid) {
      const error = new TypeError('CAPABILITY_UNAVAILABLE'); error.code = 'CAPABILITY_UNAVAILABLE';
      error.child = held; error.resources = () => Object.freeze({ consumed, child: held }); throw error;
    }
    return held;
  };
  return Object.freeze({ preflight, launch, resources: () => Object.freeze({ consumed, child: held,
    descriptor_sha256: descriptorSha256, argv_sha256: argvSha256 }) });
}

function canonicalDescriptor(value) {
  // Rust requires canonical JSON; this exact serializer intentionally only
  // supports the descriptor's records and preserves integer/string values.
  const sort = v => {
    if (Array.isArray(v)) return `[${v.map(sort).join(',')}]`;
    if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${sort(v[k])}`).join(',')}}`;
    return JSON.stringify(v);
  };
  return sort(value);
}

export { canonicalDescriptor, pathPlan, ordinaryPath, assertDescriptor as validateBackendDescriptor };
