import { createNativePreflight } from './codedb-session-native-preflight.mjs';
// Explicit installed-product assembly. No discovery, startup, listener or IO on import.
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { selectBackendRelease, verifyBackendRelease, assertLoadedBackendSource } from './codedb-session-backend-release.mjs';
import { createBackendWindowsSystem, backendPathBatchLimits } from './codedb-session-backend-windows-system.mjs';
import { prepareBackendClock, backendClockWrapperSource } from './codedb-session-backend-clock.mjs';
import { prepareSessionBackend } from './codedb-session-backend-bootstrap.mjs';
import { ordinaryPath, pathPlan } from './codedb-session-controlled-launcher.mjs';
import { hashBytes, validateBinding, locateProject, equal } from './codedb-session-contract.mjs';
import { validateEndpoint } from './codedb-session-host-contract.mjs';
import { startupPhaseObserver } from './codedb-session-startup-diagnostics.mjs';
import { selectProductIdentity } from './codedb-session-product-locator.mjs';

const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw Object.assign(new TypeError(code), { code }); };
const copy = value => {
  const result = structuredClone(value);
  const freeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } };
  freeze(result); return result;
};
const defaultRuntime = () => ({ platform: process.platform, arch: process.arch, version: process.version,
  node_abi: 'node-v' + process.versions.modules, execPath: process.execPath, execArgv: [...process.execArgv],
  nodeOptions: process.env.NODE_OPTIONS ? process.env.NODE_OPTIONS : null });

// Product constants, not caller/profile overrides. This is startup admission,
// not a promise to impose an OS disk quota on a running Provider.
export const backendRuntimeLimits = Object.freeze({ maxTenures: 16, maxTotalBytes: 8 * 1024 * 1024 * 1024,
  maxEntries: 100000, maxDepth: 16 });

/** Inspect the whole project's retained backend tree before adding a tenure.
 * Original deadline applies to every read, including late completion. No
 * cleanup, path following or previous-storage reuse belongs to this operation.
 * Historical config/output/tmp/storage directories count together as one
 * retained tenure per lifecycle; modern epoch directories each count once.
 * Both layouts contribute all bytes and entries, including when they coexist.
 */
export async function inspectBackendRuntimeCapacity({ root, preparationBytes, deadline, signal }, system = fs, now = () => performance.now()) {
  root = ordinaryPath(root);
  if (!Number.isSafeInteger(preparationBytes) || preparationBytes <= 0 || preparationBytes > 16384
      || !Number.isFinite(deadline) || !(signal instanceof AbortSignal)) fail('INCOMPATIBLE_SCHEMA');
  const check = () => { if (signal.aborted || now() >= deadline) fail('STALE_OPERATION'); };
  let entries = 0, totalBytes = 0, tenures = 0;
  const pending = [{ file: root, depth: 0 }];
  while (pending.length) {
    check(); const { file, depth, retained } = pending.pop();
    let stat;
    try { stat = await system.lstat(file); check(); }
    catch (e) { if (e.code === 'ENOENT' && depth === 0) break; throw e; }
    if (++entries > backendRuntimeLimits.maxEntries || depth > backendRuntimeLimits.maxDepth) fail('BACKEND_RUNTIME_CAPACITY');
    if (stat.isSymbolicLink()) fail('BACKEND_RUNTIME_INVENTORY_INVALID');
    if (stat.isFile()) {
      if (depth < 3 || !Number.isSafeInteger(stat.size) || stat.size < 0) fail('BACKEND_RUNTIME_INVENTORY_INVALID');
      totalBytes += stat.size;
      if (!Number.isSafeInteger(totalBytes) || totalBytes + preparationBytes > backendRuntimeLimits.maxTotalBytes) fail('BACKEND_RUNTIME_CAPACITY');
      continue;
    }
    if (!stat.isDirectory()) fail('BACKEND_RUNTIME_INVENTORY_INVALID');
    if (retained && !retained.counted) {
      retained.counted = true;
      if (++tenures >= backendRuntimeLimits.maxTenures) fail('BACKEND_RUNTIME_CAPACITY');
    }
    const legacyTenure = { counted: false };
    check(); const directory = await system.opendir(file);
    try {
      check();
      for (;;) {
        check(); const member = await directory.read(); check();
        if (member === null) break;
        if (entries + pending.length >= backendRuntimeLimits.maxEntries) fail('BACKEND_RUNTIME_CAPACITY');
        if (typeof member.name !== 'string' || member.name.length === 0 || member.name === '.' || member.name === '..'
            || /[\\/]/.test(member.name)) fail('BACKEND_RUNTIME_INVENTORY_INVALID');
        if (depth === 0 && (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(member.name) || member.name.endsWith('.')))
          fail('BACKEND_RUNTIME_INVENTORY_INVALID');
        let childTenure;
        if (depth === 1) {
          if (/^[0-9a-f]{32}$/.test(member.name)) childTenure = { counted: false };
          else if (['config', 'output', 'tmp', 'storage'].includes(member.name)) childTenure = legacyTenure;
          else fail('BACKEND_RUNTIME_INVENTORY_INVALID');
        }
        pending.push({ file: ordinaryPath(path.win32.join(file, member.name)), depth: depth + 1, retained: childTenure });
      }
    } finally { await directory.close(); }
    check();
  }
  check();
  return Object.freeze({ tenures, entries, totalBytes, preparationBytes });
}

/** Config is model-free: the explicit model sentinel is never consumed by the
 * deterministic entry. Keeping the native config key prevents ambient defaults.
 */
export function backendConfigSource({ projectRoot, binding, scan }) {
  validateBinding(binding);
  if (!exact(scan, ['extensions', 'maxFileBytes', 'respectGitignore', 'excludePaths', 'skipDirs'])
      || !Array.isArray(scan.extensions) || !scan.extensions.length || scan.extensions.length > 32
      || !scan.extensions.every(v => typeof v === 'string' && /^[a-z0-9]{1,16}$/.test(v))
      || new Set(scan.extensions).size !== scan.extensions.length
      || !Number.isSafeInteger(scan.maxFileBytes) || scan.maxFileBytes <= 0 || scan.maxFileBytes > 16 * 1024 * 1024
      || typeof scan.respectGitignore !== 'boolean'
      || ![scan.excludePaths, scan.skipDirs].every(v => Array.isArray(v) && v.length <= 64
        && v.every(s => typeof s === 'string' && s.length > 0 && Buffer.byteLength(s) <= 256 && !/[\x00-\x1f\x7f]/.test(s))))
    fail('BACKEND_CONFIG_INVALID');
  projectRoot = ordinaryPath(projectRoot).replaceAll('\\', '/');
  const lifecycle = binding.lifecycle_id;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(lifecycle) || lifecycle.endsWith('.')) fail('BACKEND_CONFIG_INVALID');
  const runtimeRoot = projectRoot + '/Library/CodeDB/backend/' + lifecycle + '/' + binding.owner_epoch, p = pathPlan(runtimeRoot, projectRoot);
  const quote = value => JSON.stringify(value); // TOML basic strings share these bounded JSON escapes.
  const array = value => '[' + value.map(quote).join(', ') + ']';
  const text = '[scan]\nextensions = ' + array(scan.extensions) + '\nmax_file_bytes = ' + scan.maxFileBytes
    + '\nrespect_gitignore = ' + scan.respectGitignore + '\nroot_paths = ["Assets"]\ninclude_paths = []\nexclude_paths = '
    + array(scan.excludePaths) + '\nskip_dirs = ' + array(scan.skipDirs) + '\n'
    + '[embedding]\nmodel = ' + quote(p.modelSentinel.replaceAll('\\', '/'))
    + '\n[diagnostics]\ntiming = false\nslow_file_ms = 0\n[watch]\nenabled = true\npoll_interval_seconds = 1\n'
    + '[storage]\nenabled = true\ndir = ' + quote('Library/CodeDB/backend/' + lifecycle + '/' + binding.owner_epoch + '/storage')
    + '\n[logging]\nenabled = true\nfile = ' + quote(p.log.replaceAll('\\', '/'))
    + '\nqueue_capacity = 256\nflush_interval_ms = 100\n';
  if (Buffer.byteLength(text) > 8192) fail('BACKEND_CONFIG_INVALID');
  return Object.freeze({ text, bytes: Buffer.byteLength(text), sha256: hashBytes(Buffer.from(text)), runtimeRoot });
}

const dependencies = () => ({ fs, runtime: defaultRuntime(), windowsSystem: null, clockSystem: null,
  prepareBackend: prepareSessionBackend, record() {}, now: () => performance.now() });

/** The trusted installer supplies the release digest and runtime qualification
 * separately. File hashes never issue native/terminal/Editor acceptance.
 * Future callers own partial on-disk preparation; this entry never deletes it.
 */
export async function prepareInstalledSessionBackend(options, injected = null, observePhase = null) {
  const phase = startupPhaseObserver(observePhase);
  if (!exact(options, ['release', 'projectRoot', 'binding', 'hostSourceId', 'clockBinding', 'systemHost', 'scan',
    'editor', 'authority', 'roles', 'runtime', 'deadline', 'signal'])
      || !exact(options.release, ['root', 'manifestBytes', 'manifestSha256'])
      || !exact(options.systemHost, ['root', 'powershell']) || !exact(options.systemHost.powershell, ['bytes', 'sha256'])
      || !Number.isSafeInteger(options.systemHost.powershell.bytes) || options.systemHost.powershell.bytes <= 0
      || options.systemHost.powershell.bytes > 64 * 1024 * 1024 || !/^[0-9a-f]{64}$/.test(options.systemHost.powershell.sha256)
      || !exact(options.authority, ['startupAdmission'])
      || !exact(options.roles, ['grants', 'enabledRoutes', 'maxGrants', 'qualificationMs', 'maxMemberships'])
      || !exact(options.runtime, ['endpoint', 'transportPolicy', 'policies', 'capabilities', 'scope', 'lifecyclePolicy'])
      || typeof options.hostSourceId !== 'string' || !/^[0-9a-f]{32}$/.test(options.hostSourceId)) fail('INCOMPATIBLE_SCHEMA');
  // Capture mutable input before the first asynchronous operation.
  const release = selectBackendRelease(options.release), binding = copy(options.binding);
  // Retain the selected RAW bytes, including permitted formatting. Re-encoding
  // the manifest would no longer match its original installer-supplied digest.
  const identityRelease = Object.freeze({ root: release.root, manifestSha256: release.manifestSha256,
    manifestBytes: Buffer.from(options.release.manifestBytes) });
  const config = backendConfigSource({ projectRoot: options.projectRoot, binding, scan: options.scan });
  const projectRoot = ordinaryPath(options.projectRoot).replaceAll('\\', '/'), p = pathPlan(config.runtimeRoot, projectRoot);
  const clockBinding = copy(options.clockBinding), runtimeOptions = copy(options.runtime);
  // The native clock contract carries an i64 decimal, while the product
  // descriptor is intentionally JSON/Number based. Reject values that cannot
  // be represented exactly before creating directories or loading any addon.
  if (!Number.isSafeInteger(Number(clockBinding.frequency))
      || Number(clockBinding.frequency).toString() !== clockBinding.frequency) fail('CLOCK_FREQUENCY_UNSAFE');
  const projectIdentity = locateProject(projectRoot).project_identity;
  validateEndpoint(runtimeOptions.endpoint);
  if (runtimeOptions.endpoint.project_identity !== projectIdentity || !equal(runtimeOptions.endpoint.binding, binding)) fail('BINDING_CONFLICT');
  const editor = Object.freeze({ ...options.editor }), authority = Object.freeze({ ...options.authority });
  const roleOptions = copy(options.roles);
  const hostSourceId = options.hostSourceId, control = Object.freeze({ deadline: options.deadline, signal: options.signal });
  const api = { ...dependencies(), ...(injected ?? {}) };
  const check = () => {
    if (!Number.isFinite(control.deadline) || !(control.signal instanceof AbortSignal) || control.signal.aborted
        || api.now() >= control.deadline) fail('STALE_OPERATION');
  };
  check();
  // The first ancestry/release checks run before the fresh runtime directory
  // exists. Use the already verified project root as an explicit bootstrap
  // temp location; once the runtime temp directory is created, all product
  // helper calls use that project-owned directory instead.
  const bootstrapEnvironment = Object.freeze({ SystemRoot: ordinaryPath(options.systemHost.root), WINDIR: ordinaryPath(options.systemHost.root), TEMP: projectRoot, TMP: projectRoot });
  const powershell = path.win32.join(bootstrapEnvironment.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const powershellSelection = copy(options.systemHost.powershell);
  const bootstrapIo = createBackendWindowsSystem({ helper: release.artifacts.helper.absolute, powershell, environment: bootstrapEnvironment,
    policy: { maxHelperBytes: 2097152, maxHelperMs: 5000, maxSnapshotProcesses: 16384, maxReadChunkBytes: 65536, maxPathChars: 4096 } }, api.windowsSystem);
  // Bind the code actually executing this assembly to the selected installed root.
  assertLoadedBackendSource(release, import.meta.url, 'Tools~/codedb-session-installed-backend.mjs');
  phase('RELEASE_VERIFY');
  const fileReceipt = await verifyBackendRelease(release, { readBoundedFile: bootstrapIo.readBoundedFile, runtime: api.runtime }, control);
  phase('RELEASE_VERIFIED'); phase('SYSTEM_DIGEST');
  const powershellBytes = await bootstrapIo.digestBoundedFile(powershell, { ...control, maxBytes: powershellSelection.bytes });
  if (powershellBytes.bytes !== powershellSelection.bytes || powershellBytes.sha256 !== powershellSelection.sha256) fail('BACKEND_SYSTEM_HOST_MISMATCH');
  phase('SYSTEM_VERIFIED');
  check();
  const selectedQpc = release.artifacts.qpc;
  const clockSelection = Object.freeze({ addon_path: selectedQpc.absolute, addon_bytes: selectedQpc.bytes,
    addon_sha256: selectedQpc.sha256, node_abi: release.manifest.node.abi });
  const wrapper = backendClockWrapperSource(clockBinding, clockSelection,
    pathToFileURL(path.win32.join(release.root, 'Tools~/codedb-session-backend-clock.mjs')).href);
  const wrapperFile = path.win32.join(p.input, 'clock.mjs');
  const root = ordinaryPath(config.runtimeRoot), library = path.win32.join(ordinaryPath(projectRoot), 'Library');
  // Inspect original ancestry with the fixed, hash-checked helper. New directories
  // are confined to this project's Library/CodeDB/backend/<lifecycle>/<epoch>.
  const chain = async file => {
    const items = []; let current = ordinaryPath(file);
    while (true) { items.push(current); const parent = path.win32.dirname(current); if (parent === current) break; current = parent; }
    // Keep every original chain and its creation boundary. Only the helper
    // process startup is shared; no ancestor receipt is cached or reused.
    let rows = [], requestBytes = 2;
    const flush = async () => {
      if (!rows.length) return;
      check(); const observed = await bootstrapIo.inspectPaths(rows, control); check();
      for (const item of observed) if (item.kind !== 'Directory' || item.reparse !== false) fail('BACKEND_PATH_REJECTED');
      rows = []; requestBytes = 2;
    };
    for (const item of items.reverse()) {
      check(); const bytes = Buffer.byteLength(JSON.stringify(item));
      if (rows.length === backendPathBatchLimits.maxPaths
          || requestBytes + bytes + (rows.length ? 1 : 0) > backendPathBatchLimits.maxRequestBytes) await flush();
      rows.push({ path: item, expectedKind: 'Directory' }); requestBytes += bytes + (rows.length > 1 ? 1 : 0);
    }
    await flush();
  };
  phase('DIRECTORY_PREPARE'); await chain(projectRoot);
  const mkdir = async (dir, fresh) => {
    check(); let exists = false;
    try {
      const stat = await api.fs.lstat(dir); check();
      if (stat.isSymbolicLink() || !stat.isDirectory() || fresh) fail('BACKEND_TARGET_EXISTS'); exists = true;
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (!exists) { check(); await api.fs.mkdir(dir); check(); }
    await chain(dir);
  };
  for (const dir of [library, path.win32.join(library, 'CodeDB'), path.win32.join(library, 'CodeDB/backend')]) await mkdir(dir, false);
  await inspectBackendRuntimeCapacity({ root: path.win32.join(library, 'CodeDB/backend'),
    preparationBytes: config.bytes + Buffer.byteLength(wrapper, 'utf8'), ...control }, api.fs, api.now);
  await mkdir(path.win32.dirname(root), false);
  await mkdir(root, true);
  for (const dir of [p.input, p.output, p.temp]) await mkdir(dir, true);
  phase('DIRECTORY_PREPARED');
  const environment = Object.freeze({ SystemRoot: bootstrapEnvironment.SystemRoot, WINDIR: bootstrapEnvironment.WINDIR, TEMP: p.temp, TMP: p.temp });
  const io = createBackendWindowsSystem({ helper: release.artifacts.helper.absolute, powershell, environment,
    policy: { maxHelperBytes: 2097152, maxHelperMs: 5000, maxSnapshotProcesses: 16384, maxReadChunkBytes: 65536, maxPathChars: 4096 } }, api.windowsSystem);
  const write = async (file, text) => {
    let handle, error;
    try { check(); handle = await api.fs.open(file, 'wx'); check(); await handle.writeFile(text, 'utf8'); check(); await handle.sync(); check(); }
    catch (e) { error = e; }
    finally { if (handle) try { await handle.close(); } catch (e) { error ??= e; } }
    if (error) throw error; check();
  };
  phase('RUNTIME_FILES_WRITE'); await write(p.config, config.text); await write(wrapperFile, wrapper);
  phase('RUNTIME_FILES_WRITTEN'); phase('NATIVE_LOAD');
  // All fixed byte and path checks precede the first addon load.
  const { clock, read } = prepareBackendClock(clockBinding, clockSelection, api.clockSystem);
  check();
  const observer = io.load(release.artifacts.observer.absolute);
  if (!exact(observer, ['createObserver']) || typeof observer.createObserver !== 'function') fail('BACKEND_OBSERVER_INVALID');
  phase('NATIVE_LOADED');
  const preflight = createNativePreflight({ release, clock, cwd: ordinaryPath(projectRoot), environment,
    spawn: io.spawnQualification, createObserver: observer.createObserver });
  const descriptor = { runtime_root: config.runtimeRoot, query_profile: release.manifest.provider.query_profile,
    context: { project_identity: projectIdentity, binding, provider_identity: release.manifest.provider.identity,
      host_source_id: hostSourceId, project_root: projectRoot, domain_id: clockBinding.domain_id, frequency: Number(clockBinding.frequency) } };
  const identityDescriptor = copy(descriptor);
  let sessionUsed = false, launcherHelperObserved = false;
  const inspectLauncherPaths = (rows, input) => {
    // Observe only the first helper interval. The outer launcher phases cover
    // every batch; deep paths must not consume the original failure/cleanup
    // diagnostic budget. No path receipt or work is skipped/cached here.
    const helperPhase = launcherHelperObserved ? null : phase;
    launcherHelperObserved = true;
    return io.inspectPaths(rows, input, helperPhase);
  };
  phase('SESSION_PREPARE');
  const backend = await api.prepareBackend({ launcher: { artifact: { executable: release.artifacts.provider.absolute,
    bytes: release.artifacts.provider.bytes, provider_identity: release.manifest.provider.identity, entrypoint: release.manifest.provider.entrypoint },
    descriptor, inputs: [{ path: p.config, bytes: config.bytes, sha256: config.sha256 }], environment, ...control,
    adapters: { inspectPaths: inspectLauncherPaths, readBoundedFile: io.readBoundedFile,
      digestBoundedFile: io.digestBoundedFile, spawn: io.spawn } },
    clock, editor, authority: { ...authority, lifecycleClockModule: pathToFileURL(wrapperFile).href }, roles: roleOptions,
    runtime: { ...runtimeOptions, readClock: read },
    native: { preflight,
      createSession() {
        if (sessionUsed) fail('BACKEND_NATIVE_SESSION_REPEATED'); sessionUsed = true;
        return observer.createObserver();
      }, snapshot: io.snapshot, now: io.now, deadline: control.deadline, record: api.record, wait: io.wait } }, phase);
  phase('SESSION_PREPARED');
  return Object.freeze({ backend, release: Object.freeze({ manifestSha256: release.manifestSha256, sourceSha256: release.manifest.source_sha256,
    filesVerified: fileReceipt.files, runtimeQualified: false }), runtimeRoot: root, descriptor: identityDescriptor,
    // Trusted local metadata only: no publication, credential issuance, start,
    // current-liveness claim or retirement evidence is created by this method.
    productIdentityFor(locatorEpoch) {
      return selectProductIdentity({ release: identityRelease, descriptor: identityDescriptor, locatorEpoch });
    } });
}
