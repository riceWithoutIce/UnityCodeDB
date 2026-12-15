// Product QPC composition. Importing performs no file read, addon load or IO.
// Release-byte selection is trusted input, not publisher/R1/terminal qualification.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLifecycleClock, LIFECYCLE_CLOCK_CONTRACT } from './codedb-session-lifecycle.mjs';

const MAX_I64 = 9223372036854775807n;
const MAX_ADDON_BYTES = 16 * 1024 * 1024;
const own = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const hex = (value, length) => typeof value === 'string' && new RegExp('^[0-9a-f]{' + length + '}$(?![\\s\\S])').test(value);
const fail = (code, text) => { throw Object.assign(new Error(text), { code }); };
const sha256 = value => createHash('sha256').update(value).digest('hex');
function bindingInput(value) {
  if (!own(value, ['clock_contract', 'domain_id', 'frequency']) || value.clock_contract !== LIFECYCLE_CLOCK_CONTRACT
      || !hex(value.domain_id, 32) || typeof value.frequency !== 'string'
      || !/^[1-9][0-9]{0,18}$(?![\s\S])/.test(value.frequency) || BigInt(value.frequency) > MAX_I64)
    fail('INCOMPATIBLE_SCHEMA', 'Exact QPC binding required.');
  return Object.freeze({ clock_contract: value.clock_contract, domain_id: value.domain_id, frequency: value.frequency });
}
function ordinaryFile(value) {
  if (typeof value !== 'string' || value.length > 4096 || !/^[A-Za-z]:[\\/]/.test(value)
      || /[\x00-\x1f\x7f<>"|?*]/.test(value) || value.slice(2).includes(':'))
    fail('INCOMPATIBLE_SCHEMA', 'Ordinary absolute local file required.');
  const file = value.replaceAll('/', '\\'), parts = file.slice(3).split('\\');
  if (path.win32.normalize(file) !== file || parts.length > 127 || parts.some(part => !part || part === '.' || part === '..'
      || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)))
    fail('INCOMPATIBLE_SCHEMA', 'Path aliases and reserved names are unavailable.');
  return file;
}
function selectionInput(value) {
  if (!own(value, ['addon_path', 'addon_bytes', 'addon_sha256', 'node_abi'])
      || !Number.isSafeInteger(value.addon_bytes) || value.addon_bytes <= 0 || value.addon_bytes > MAX_ADDON_BYTES
      || !hex(value.addon_sha256, 64) || typeof value.node_abi !== 'string'
      || !/^node-v[1-9][0-9]{0,5}$(?![\s\S])/.test(value.node_abi))
    fail('INCOMPATIBLE_SCHEMA', 'Exact release-bound QPC selection required.');
  const file = ordinaryFile(value.addon_path);
  if (!file.toLowerCase().endsWith('.node')) fail('INCOMPATIBLE_SCHEMA', 'Native addon file required.');
  return Object.freeze({ addon_path: file, addon_bytes: value.addon_bytes, addon_sha256: value.addon_sha256, node_abi: value.node_abi });
}
const samePath = (a, b) => ordinaryFile(a).toLowerCase() === ordinaryFile(b).toLowerCase();
function checkedFs(value) {
  const methods = ['lstatSync', 'openSync', 'fstatSync', 'readSync', 'closeSync'];
  if (!value || methods.some(key => typeof value[key] !== 'function') || typeof value.realpathSync?.native !== 'function')
    fail('INCOMPATIBLE_SCHEMA', 'Synchronous bound file primitives required.');
  return Object.freeze({ ...Object.fromEntries(methods.map(key => [key, value[key].bind(value)])), realpath: value.realpathSync.native.bind(value.realpathSync) });
}
function regular(stat, directory) {
  return stat && typeof stat.isSymbolicLink === 'function' && !stat.isSymbolicLink()
    && typeof stat[directory ? 'isDirectory' : 'isFile'] === 'function' && stat[directory ? 'isDirectory' : 'isFile']();
}
function identity(before, after) {
  return before.dev === after.dev && before.ino === after.ino && before.size === after.size
    && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs;
}
function readSelectedFile(api, file, expectedBytes) {
  const parts = file.slice(3).split('\\'), paths = [file.slice(0, 3), ...parts.map((_, i) => file.slice(0, 3) + parts.slice(0, i + 1).join('\\'))];
  let leaf;
  for (const [index, ancestor] of paths.entries()) {
    const stat = api.lstatSync(ancestor), directory = index !== paths.length - 1;
    if (!regular(stat, directory)) fail('BINDING_CONFLICT', 'QPC input has a nonordinary ancestor.');
    // Drive roots are not ordinary files; compare their normalized spelling here.
    const resolved = api.realpath(ancestor);
    if (typeof resolved !== 'string' || path.win32.normalize(resolved.replaceAll('/', '\\')).toLowerCase() !== ancestor.toLowerCase())
      fail('BINDING_CONFLICT', 'QPC input path resolves differently.');
    if (!directory) leaf = stat;
  }
  let fd = null, first = null, result;
  try {
    fd = api.openSync(file, 'r');
    const before = api.fstatSync(fd);
    if (!before || typeof before.isFile !== 'function' || !before.isFile() || !identity(leaf, before)
        || !Number.isSafeInteger(before.size) || before.size !== expectedBytes)
      fail('BINDING_CONFLICT', 'QPC input file identity or exact byte size differs.');
    const bytes = Buffer.alloc(expectedBytes + 1); let offset = 0;
    while (offset < bytes.length) {
      const count = api.readSync(fd, bytes, offset, Math.min(65536, bytes.length - offset), null);
      if (!Number.isSafeInteger(count) || count < 0 || count > Math.min(65536, bytes.length - offset))
        fail('BINDING_CONFLICT', 'Invalid QPC input read.');
      if (count === 0) break;
      offset += count;
    }
    const after = api.fstatSync(fd), final = api.lstatSync(file);
    if (offset !== expectedBytes || !identity(before, after) || !regular(final, false) || !identity(after, final)
        || !samePath(api.realpath(file), file)) fail('BINDING_CONFLICT', 'QPC input changed during original read.');
    result = bytes.subarray(0, offset);
  } catch (error) { first = error; }
  finally {
    if (fd !== null) try { api.closeSync(fd); } catch (error) { first ??= error; }
  }
  if (first) throw first;
  return result;
}

/** No default discovery or environment fallback. Byte/path checks have bounded
 * input, not a strict OS wall-clock guarantee. Caller keeps its original startup
 * deadline around this synchronous capability. Same-user TOCTOU remains outside
 * the trusted-tool boundary; fixed release qualification remains separate. */
export function prepareBackendClock(binding, selection, system = null) {
  const fixedBinding = bindingInput(binding), fixedSelection = selectionInput(selection);
  const input = system ?? { platform: process.platform, arch: process.arch, node_abi: 'node-v' + process.versions.modules,
    fs, load: createRequire(import.meta.url) };
  if (!own(input, ['platform', 'arch', 'node_abi', 'fs', 'load']) || typeof input.load !== 'function')
    fail('INCOMPATIBLE_SCHEMA', 'Exact trusted clock system required.');
  if (input.platform !== 'win32' || input.arch !== 'x64' || input.node_abi !== fixedSelection.node_abi)
    fail('BACKEND_UNAVAILABLE', 'Windows x64 Node ABI differs from release selection.');
  const files = checkedFs(input.fs), load = input.load;
  const bytes = readSelectedFile(files, fixedSelection.addon_path, fixedSelection.addon_bytes);
  if (sha256(bytes) !== fixedSelection.addon_sha256) fail('BINDING_CONFLICT', 'QPC addon fingerprint differs.');
  let addon;
  try { addon = load(fixedSelection.addon_path); } catch { fail('BACKEND_UNAVAILABLE', 'QPC addon unavailable.'); }
  if (!own(addon, ['read']) || typeof addon.read !== 'function') fail('BACKEND_UNAVAILABLE', 'QPC addon export differs.');
  const nativeRead = addon.read;
  let previous = null, unavailable = false;
  const read = () => {
    if (unavailable) fail('BACKEND_UNAVAILABLE', 'Original QPC reader is unavailable.');
    let value;
    try { value = nativeRead(); } catch { unavailable = true; fail('BACKEND_UNAVAILABLE', 'Original QPC read failed.'); }
    if (!own(value, ['ticks', 'frequency']) || typeof value.ticks !== 'bigint' || value.ticks < 0n || value.ticks > MAX_I64
        || typeof value.frequency !== 'bigint' || value.frequency.toString() !== fixedBinding.frequency
        || previous !== null && value.ticks < previous) {
      unavailable = true; fail('BINDING_CONFLICT', 'Original QPC facts differ or regress.');
    }
    previous = value.ticks; return Object.freeze({ ticks: value.ticks, frequency: value.frequency });
  };
  // Lifecycle construction samples once; all callers share the original reader.
  const clock = createLifecycleClock({ domain_id: fixedBinding.domain_id, read });
  return Object.freeze({ clock, read });
}
export function createBackendClock(binding, selection, system = null) {
  return prepareBackendClock(binding, selection, system).clock;
}

/** Deterministic source for the publication worker's existing createClock API.
 * Importing the wrapper is inert. It has no ambient selection or fake fallback. */
export function backendClockWrapperSource(binding, selection, moduleUrl) {
  const fixedBinding = bindingInput(binding), fixedSelection = selectionInput(selection);
  if (!(typeof moduleUrl === 'string' || moduleUrl instanceof URL))
    fail('INCOMPATIBLE_SCHEMA', 'Explicit product clock module URL required.');
  let url;
  try { url = new URL(moduleUrl instanceof URL ? moduleUrl.href : moduleUrl); }
  catch { fail('INCOMPATIBLE_SCHEMA', 'Absolute local product clock module URL required.'); }
  if (url.protocol !== 'file:' || url.hostname || url.search || url.hash || url.href.length > 12288)
    fail('INCOMPATIBLE_SCHEMA', 'Local product clock module URL required.');
  const file = fileURLToPath(url);
  ordinaryFile(file);
  if (path.win32.basename(file) !== 'codedb-session-backend-clock.mjs' || file.replaceAll('\\', '/').split('/').includes('.ai'))
    fail('BINDING_CONFLICT', 'Exact product clock module filename and URL required.');
  url = pathToFileURL(file);
  return '// Generated release-bound product clock. No environment selection.\n'
    + `import { createBackendClock } from ${JSON.stringify(url.href)};\n`
    + `const binding = Object.freeze(${JSON.stringify(fixedBinding)});\n`
    + `const selection = Object.freeze(${JSON.stringify(fixedSelection)});\n`
    + 'export function createClock(requested) {\n'
    + "  if (requested === null || typeof requested !== 'object' || Array.isArray(requested)\n"
    + "      || Reflect.ownKeys(requested).length !== 3 || !Object.keys(binding).every(key => Object.hasOwn(requested, key) && requested[key] === binding[key]))\n"
    + "    throw Object.assign(new Error('Original product QPC binding differs.'), { code: 'BINDING_CONFLICT' });\n"
    + '  return createBackendClock(binding, selection);\n}\n';
}
