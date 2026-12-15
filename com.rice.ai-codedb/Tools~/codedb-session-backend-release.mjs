// Product release selection is data validation, never publisher or runtime qualification.
import path from 'node:path';
import { canonical, hashBytes, parseStrictBytes } from './codedb-session-contract.mjs';
import { ordinaryPath } from './codedb-session-controlled-launcher.mjs';

const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const hex = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const positive = (v, maximum) => Number.isSafeInteger(v) && v > 0 && v <= maximum;
const fail = code => { throw Object.assign(new TypeError(code), { code }); };
const freeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
const names = Object.freeze({ node: 'node/node.exe', provider: 'provider/rice-codedb-controlled.exe',
  qpc: 'native/codedb-qpc.node', observer: 'native/codedb-companion-observer.node', qualification: 'native/codedb-companion-qualification.node', helper: 'Tools~/inspect-codedb-backend.ps1' });
const sourceRequired = ['Tools~/codedb-session-editor-main.mjs', 'Tools~/codedb-session-runtime-profile.json',
  'Tools~/codedb-session-native-qualification-host.mjs','Tools~/codedb-session-installed-backend.mjs', 'Tools~/codedb-session-backend-bootstrap.mjs',
  'Tools~/codedb-session-backend-clock.mjs', 'Tools~/codedb-session-backend-windows-system.mjs',
  ...['publication-state', 'snapshot-wire', 'source-content', 'source-wire'].map(n => 'Tools~/session-contracts/' + n + '.schema.json')];
const maximum = Object.freeze({ node: 256 * 1024 * 1024, provider: 256 * 1024 * 1024,
  qpc: 16 * 1024 * 1024, observer: 16 * 1024 * 1024, qualification: 16 * 1024 * 1024, helper: 65536 });
const relative = v => typeof v === 'string' && v.length <= 1024 && !v.includes('\\')
  && v.split('/').length > 1 && !v.split('/').some(p => !p || p === '.' || p === '..')
  && !path.win32.isAbsolute(v) && !/[\x00-\x1f\x7f<>:"|?*]/.test(v)
  && ordinaryPath('C:/' + v);

/** The trusted installer fixes root + manifestSha256. No disk/ambient discovery. */
export function selectBackendRelease({ root, manifestBytes, manifestSha256 }) {
  root = ordinaryPath(root);
  if (!hex(manifestSha256) || !(manifestBytes instanceof Uint8Array)
      || manifestBytes.length === 0 || manifestBytes.length > 262144
      || hashBytes(manifestBytes) !== manifestSha256) fail('RELEASE_MANIFEST_MISMATCH');
  const m = parseStrictBytes(manifestBytes, 262144);
  if (!exact(m, ['schema', 'release_id', 'platform', 'arch', 'node', 'provider', 'artifacts', 'sources', 'source_sha256'])
      || m.schema !== 'codedb-session-backend-release/v2' || m.platform !== 'win32' || m.arch !== 'x64'
      || typeof m.release_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(m.release_id)
      || !exact(m.node, ['version', 'abi']) || !/^v(?:22|24)\.[0-9]+\.[0-9]+$/.test(m.node.version)
      || !/^node-v[0-9]+$/.test(m.node.abi)
      || !exact(m.provider, ['identity', 'entrypoint', 'query_profile'])
      || m.provider.entrypoint !== 'codedb-session-backend-v1' || m.provider.query_profile !== 'codedb-deterministic-v1'
      || !exact(m.provider.identity, ['provider_id', 'version', 'commit', 'executable_sha256'])
      || m.provider.identity.provider_id !== 'rice/codedb-controlled' || m.provider.identity.version !== '0.5.0-controlled-v1'
      || !/^[0-9a-f]{40}$/.test(m.provider.identity.commit) || !hex(m.provider.identity.executable_sha256)
      || !exact(m.artifacts, Object.keys(names)) || !Array.isArray(m.sources) || !m.sources.length || m.sources.length > 1024
      || !hex(m.source_sha256) || hashBytes(Buffer.from(canonical(m.sources))) !== m.source_sha256) fail('RELEASE_SCHEMA_INVALID');
  const seen = new Set();
  const row = (value, max) => {
    if (!exact(value, ['path', 'bytes', 'sha256']) || !relative(value.path) || !positive(value.bytes, max) || !hex(value.sha256)
        || seen.has(value.path.toLowerCase())) fail('RELEASE_SCHEMA_INVALID');
    seen.add(value.path.toLowerCase());
    return { ...value, absolute: path.win32.join(root, value.path) };
  };
  const artifacts = Object.fromEntries(Object.entries(names).map(([role, name]) => {
    if (m.artifacts[role].path !== name) fail('RELEASE_SCHEMA_INVALID');
    return [role, row(m.artifacts[role], maximum[role])];
  }));
  if (artifacts.provider.sha256 !== m.provider.identity.executable_sha256) fail('RELEASE_MANIFEST_MISMATCH');
  const sources = m.sources.map(v => {
    if (!v.path.startsWith('Tools~/') || !(v.path.endsWith('.mjs') || v.path.endsWith('.json'))
        || v.path.split('/').includes('native') || v.path.split('/').includes('.ai')) fail('RELEASE_SCHEMA_INVALID');
    return row(v, 4 * 1024 * 1024);
  });
  if (!sourceRequired.every(p => sources.some(v => v.path === p))
      || sources.reduce((total, v) => total + v.bytes, 0) > 16 * 1024 * 1024) fail('RELEASE_SCHEMA_INVALID');
  return freeze({ root, manifestSha256, manifest: structuredClone(m), artifacts, sources,
    files: [...Object.values(artifacts), ...sources] });
}

/** Verify the selected bytes before any helper, addon or child is used. */
export async function verifyBackendRelease(selection, { readBoundedFile, runtime }, control) {
  const check = () => {
    if (!Number.isFinite(control?.deadline) || !(control.signal instanceof AbortSignal)
        || control.signal.aborted || performance.now() >= control.deadline) fail('STALE_OPERATION');
  };
  check();
  if (!exact(runtime, ['platform', 'arch', 'version', 'node_abi', 'execPath', 'execArgv', 'nodeOptions'])
      || runtime.platform !== 'win32' || runtime.arch !== 'x64' || runtime.version !== selection.manifest.node.version
      || runtime.node_abi !== selection.manifest.node.abi || !Array.isArray(runtime.execArgv) || runtime.execArgv.length
      || runtime.nodeOptions !== null || ordinaryPath(runtime.execPath).toLowerCase() !== selection.artifacts.node.absolute.toLowerCase())
    fail('RELEASE_NODE_MISMATCH');
  const sourceBytes = new Map();
  for (const row of selection.files) {
    check(); const bytes = await readBoundedFile(row.absolute, Object.freeze({ ...control, maxBytes: row.bytes })); check();
    if (!(bytes instanceof Uint8Array) || bytes.length !== row.bytes || hashBytes(bytes) !== row.sha256) fail('RELEASE_FILE_MISMATCH');
    if (row.path.endsWith('.mjs')) sourceBytes.set(row.path, bytes);
  }
  // Packaged modules use explicit relative static imports and worker URLs. Do
  // not accept a manifest which verifies only the entry while omitting its
  // actual source dependencies. Dynamic schema names are enumerated above.
  for (const [file, bytes] of sourceBytes) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    for (const match of text.matchAll(/(?:from\s*|import\s*\(|new URL\()\s*['"](\.[^'"]+\.(?:mjs|json))['"]/g)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]));
      if (!selection.sources.some(r => r.path === target)) fail('RELEASE_SOURCE_CLOSURE_MISSING');
    }
  }
  return Object.freeze({ manifest_sha256: selection.manifestSha256, files: selection.files.length, runtime_qualified: false });
}

export function assertLoadedBackendSource(selection, moduleUrl, relativePath) {
  const row = selection.sources.find(r => r.path === relativePath);
  if (!row || new URL(moduleUrl).protocol !== 'file:') fail('RELEASE_SOURCE_MISMATCH');
  // fileURLToPath uses the host OS; Windows semantics are the product boundary.
  const url = new URL(moduleUrl), pathname = decodeURIComponent(url.pathname);
  if (url.hostname || url.search || url.hash || ordinaryPath(pathname.replace(/^\/([A-Za-z]:)/, '$1')).toLowerCase()
      !== row.absolute.toLowerCase()) fail('RELEASE_SOURCE_MISMATCH');
  return row;
}
