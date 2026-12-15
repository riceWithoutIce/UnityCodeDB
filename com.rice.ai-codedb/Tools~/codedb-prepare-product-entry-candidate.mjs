// Offline ordinary-product candidate assembly. It validates one reviewed
// release pin, copies its members once, and emits only the formal Entry/API/UI
// closure. It never starts Unity, Node, Provider, native code or a backend.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateProductEntryAssembly } from './codedb-generate-product-entry.mjs';
import { selectBackendRelease } from './codedb-session-backend-release.mjs';

const DEFAULT_RELEASE_SHA256 = '793268bf1e7a50791a39787579627729cb7b2ad1e22cfac7129309677ece149d';
const DEFAULT_RELEASE_ID = 'local-c-product-inventory-compat-20261118';
const MAX_BUNDLE_BYTES = 128 * 1024 * 1024;
const RUNTIME_CLOSURE = Object.freeze([
  'Editor/AICodedbEditorBackendLauncher.cs', 'Editor/AICodedbEditorBackendOwner.cs',
  'Editor/AICodedbEditorRoleDelivery.cs', 'Editor/AICodedbViewerConnectionFactory.cs',
  'Editor/AICodedbProjectSessionFrontend.cs', 'Editor/AICodedbEditorStartup.cs',
  'Editor/AICodedbEditorStartupHandoff.cs', 'Editor/AICodedbSessionFrontend.cs',
  'Editor/AICodedbSessionClient.cs', 'Editor/AICodedbSessionContract.cs',
  'Editor/AICodedbStrictJson.cs', 'Editor/AICodedbParentTransitionHolder.cs',
  'Editor/AICodedbOwnerControlCodec.cs', 'Editor/AICodedbParentLaunchAttempt.cs',
  'Editor/AICodedbBackendInstallation.cs', 'Editor/AICodedbProductBackendSession.cs',
  'Editor/AICodedbProjectBackendController.cs', 'Editor/AICodedbWindowsProjectClaim.cs',
  'Editor/AICodedbWindowsOwnerControlServer.cs', 'Editor/AICodedbWindowsMcpDelivery.cs', 'Editor/AICodedbWindowsSupervisorArchive.cs',
  'Editor/AICodedbWindowsParentLaunchPorts.cs', 'Editor/AICodedbProjectBackendEntry.cs',
  'Editor/AICodedbRetainedHistoryAttempt.cs', 'Editor/AICodedbWindowsRetainedHistoryInventory.cs',
  'Editor/AICodedbProductBackendAccess.cs', 'Editor/AICodedbProductBackendPresenter.cs',
  'Editor/AICodedbProductBackendView.cs', 'Editor/AICodedbProductFindResult.cs',
  'Editor/AICodedbProductTextSearchResult.cs', 'Editor/AICodedbCompilationLifecycle.cs',
  'Editor/AICodedbProjectBackendControlWindow.cs',
  'Editor/Rice.AICodedb.Editor.asmdef', 'Editor/Rice.AICodedb.Editor.asmdef.meta',
  'package.json', 'package.json.meta', 'Documentation~/product-backend-entry.md'
]);
const GENERATED_METADATA_GUIDS = Object.freeze({
  'Editor.meta': 'f7d55f39a9ad63f67a353d62067ad3cf',
  'README.md.meta': 'a96c4ec309cc7764fa9b750c2e1396be',
  'backend-release.json.meta': 'f8e92e3320301c7de8a0363dfed99d8f',
  'Documentation~.meta': '89349ce79091c34b55ce7c1b8cd00c4c',
  'Documentation~/product-backend-entry.md.meta': '38b9aecb6ae4c85953f4f54000f7d083',
  'Editor/AICodedbEditorBackendLauncher.cs.meta': 'a3d5485a53938db6c199a385bece517b',
  'Editor/AICodedbEditorStartup.cs.meta': 'acb41526a9ce78dc0b18db28488f11a2',
  'Editor/AICodedbEditorStartupHandoff.cs.meta': '0862afa33a0da2711a9521d3ed3a744b',
  'Editor/AICodedbSessionClient.cs.meta': '6dcae781fcafc3dbd2c00e97d7e16d3e',
  'Editor/AICodedbSessionFrontend.cs.meta': '0bb49792d9ae7386144076d3723ed0bc'
});

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = file => fs.readFileSync(file);
const row = (file, relative) => ({ path: relative.replaceAll('\\', '/'), bytes: bytes(file).length, sha256: sha256(bytes(file)) });
const fail = code => { throw Object.assign(new Error(code), { code }); };
const fresh = file => { if (fs.existsSync(file)) fail('FRESH_OUTPUT_REQUIRED'); };
const mkdir = dir => fs.mkdirSync(dir, { recursive: true });
const copyFile = (source, destination) => {
  const stat = fs.lstatSync(source);
  if (!stat.isFile() || stat.isSymbolicLink()) fail('REPARSE_ENTRY');
  mkdir(path.dirname(destination)); fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
};
const walk = root => fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
  if (entry.isSymbolicLink()) fail('REPARSE_ENTRY');
  const file = path.join(root, entry.name);
  return entry.isDirectory() ? walk(file) : [file];
}).sort();
function generatedMetadataContent(relative, guid) {
  if (relative === 'Editor.meta' || relative === 'Documentation~.meta')
    return `fileFormatVersion: 2\nguid: ${guid}\nfolderAsset: yes\nDefaultImporter:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`;
  if (relative === 'README.md.meta' || relative.endsWith('.md.meta') || relative.endsWith('.json.meta'))
    return `fileFormatVersion: 2\nguid: ${guid}\nTextScriptImporter:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`;
  return `fileFormatVersion: 2\nguid: ${guid}\nMonoImporter:\n  serializedVersion: 2\n  defaultReferences: []\n  executionOrder: {}\n  icon: {instanceID: 0}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`;
}
function ensureGeneratedMetadata(packageRoot) {
  const generated = [];
  for (const [relative, guid] of Object.entries(GENERATED_METADATA_GUIDS)) {
    const target = path.join(packageRoot, relative);
    if (fs.existsSync(target)) continue;
    mkdir(path.dirname(target));
    fs.writeFileSync(target, generatedMetadataContent(relative, guid), { flag: 'wx' });
    generated.push({ path: relative, guid, reason: 'deterministic-metadata-completeness' });
  }
  return generated;
}
function validatePackageMetadata(packageRoot) {
  const seen = new Set();
  for (const meta of walk(packageRoot).filter(file => file.endsWith('.meta'))) {
    const content = fs.readFileSync(meta, 'utf8');
    if (content.includes('\\n') || content.includes('\\r')) fail('METADATA_ESCAPED_NEWLINE');
    const guidLines = content.replace(/\r\n/g, '\n').split('\n').filter(line => /^guid\s*:/.test(line));
    const match = guidLines.length === 1 && /^guid: ([0-9a-fA-F]{32})$/.exec(guidLines[0]);
    if (!match) fail('METADATA_GUID_INVALID');
    const guid = match[1].toLowerCase();
    if (seen.has(guid)) fail('METADATA_GUID_DUPLICATE');
    seen.add(guid);
  }
}
const validateMember = item => {
  if (!fs.existsSync(item.absolute)) fail('BUNDLE_MEMBER_MISSING');
  const actual = bytes(item.absolute);
  if (actual.length !== item.bytes || sha256(actual) !== item.sha256) fail('BUNDLE_MEMBER_MISMATCH');
};

export function prepareProductEntryCandidate(options = {}) {
  const root = options.root ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const packageSource = options.packageSource ?? path.join(root, 'com.rice.ai-codedb');
  const bundleRoot = options.bundleRoot ?? path.join(root, '.artifacts/codedb/mainline-unity-candidate-20261117/successor-12/backend-bundle');
  const outputRoot = options.outputRoot ?? path.join(root, '.artifacts/codedb/product-entry-20261118/runtime');
  const attemptId = options.attemptId ?? 'assembly-01';
  const output = path.join(outputRoot, attemptId);
  fresh(output);
  const releaseFile = path.join(bundleRoot, 'backend-release.json');
  const releaseBytes = bytes(releaseFile);
  const releaseSha256 = sha256(releaseBytes);
  if (releaseSha256 !== (options.expectedReleaseManifestSha256 ?? DEFAULT_RELEASE_SHA256)) fail('FIXED_RELEASE_MANIFEST_PIN_MISMATCH');
  const release = JSON.parse(releaseBytes);
  if (release.release_id !== (options.expectedReleaseId ?? DEFAULT_RELEASE_ID)) fail('FIXED_RELEASE_MISMATCH');
  let selected;
  try { selected = selectBackendRelease({ root: bundleRoot, manifestBytes: releaseBytes, manifestSha256: releaseSha256 }); }
  catch (error) { fail(error.code || 'RELEASE_SCHEMA_INVALID'); }
  for (const member of selected.files) validateMember(member);
  const bundleBytes = selected.files.reduce((total, member) => total + member.bytes, 0);
  const installedReleaseBytes = bundleBytes + releaseBytes.length;
  if (installedReleaseBytes > MAX_BUNDLE_BYTES) fail('BUNDLE_TOO_LARGE');
  for (const relative of RUNTIME_CLOSURE) {
    const source = path.join(packageSource, relative);
    if (!fs.existsSync(source)) fail('RUNTIME_CLOSURE_MEMBER_MISSING');
  }
  mkdir(output); const packageRoot = path.join(output, 'com.rice.ai-codedb'); mkdir(packageRoot);
  const copiedSources = [];
  // The release manifest is a required installed file, separate from the
  // members it inventories. The bridge resolves it relative to packageRoot.
  const installedManifest = path.join(packageRoot, 'backend-release.json');
  copyFile(releaseFile, installedManifest);
  validateMember({ absolute: installedManifest, bytes: releaseBytes.length, sha256: releaseSha256 });
  const installedManifestRow = row(installedManifest, 'com.rice.ai-codedb/backend-release.json');
  copiedSources.push(installedManifestRow);
  for (const relative of RUNTIME_CLOSURE) {
    const source = path.join(packageSource, relative), destination = path.join(packageRoot, relative);
    copyFile(source, destination); copiedSources.push(row(destination, `com.rice.ai-codedb/${relative}`));
    if (relative.endsWith('.cs')) {
      const meta = source + '.meta', metaDestination = destination + '.meta';
      if (fs.existsSync(meta)) { copyFile(meta, metaDestination); copiedSources.push(row(metaDestination, `com.rice.ai-codedb/${relative}.meta`)); }
    }
  }
  const generated = generateProductEntryAssembly({ root: bundleRoot, manifestBytes: releaseBytes, manifestSha256: releaseSha256 }, { generationId: 'poc.100' });
  const bridge = path.join(packageRoot, 'Editor/AICodedbProductBackendRelease.cs');
  const bridgeMeta = bridge + '.meta';
  fs.writeFileSync(bridge, generated.source, { flag: 'wx' });
  fs.writeFileSync(bridgeMeta, generated.meta, { flag: 'wx' });
  copiedSources.push(row(bridge, 'com.rice.ai-codedb/Editor/AICodedbProductBackendRelease.cs'));
  copiedSources.push(row(bridgeMeta, 'com.rice.ai-codedb/Editor/AICodedbProductBackendRelease.cs.meta'));
  const documentationSource = path.join(packageSource, 'Documentation~/product-backend-entry.md');
  const readme = path.join(packageRoot, 'README.md');
  copyFile(documentationSource, readme);
  copiedSources.push(row(readme, 'com.rice.ai-codedb/README.md'));
  const documentationRow = copiedSources.find(item => item.path === 'com.rice.ai-codedb/Documentation~/product-backend-entry.md');
  if (!documentationRow) fail('PRODUCT_DOCUMENTATION_NOT_COPIED');
  const copiedRelease = [];
  for (const member of selected.files) {
    const destination = path.join(packageRoot, member.path.replaceAll('/', path.sep));
    copyFile(member.absolute, destination); copiedRelease.push(row(destination, `com.rice.ai-codedb/${member.path}`));
  }
  const generatedMetadata = ensureGeneratedMetadata(packageRoot);
  for (const item of generatedMetadata) {
    const metadata = path.join(packageRoot, item.path);
    copiedSources.push(row(metadata, `com.rice.ai-codedb/${item.path}`));
  }
  validatePackageMetadata(packageRoot);
  const manifest = {
    schema: 'codedb-product-entry-candidate/v1', status: 'OFFLINE_CANDIDATE_PREPARED_NOT_ACTIVATED',
    candidate_id: 'product-entry-20261118', attempt_id: attemptId, real_unity: false,
    real_backend: false, consumer_switched: false, package_root: packageRoot,
    release: { release_id: release.release_id, manifest: installedManifestRow,
      manifest_sha256: releaseSha256, bundle_bytes: bundleBytes, bundle_member_count: selected.files.length,
      installed_file_count: selected.files.length + 1, installed_bytes: installedReleaseBytes,
      copied_once: true, hardlinks: false, members: copiedRelease },
    documentation: { source: 'Documentation~/product-backend-entry.md', source_sha256: documentationRow.sha256,
      files: ['com.rice.ai-codedb/Documentation~/product-backend-entry.md', 'com.rice.ai-codedb/README.md'] },
    runtime_closure: RUNTIME_CLOSURE, excluded_legacy_initializers: ['Editor/AICodedbEditorLifecycle.cs', 'Editor/AICodedbLifecycleEvidence.cs'],
    source_files: copiedSources, generated_metadata: generatedMetadata,
    protected: { old_candidates: true, old_bundle: true, test9: true }
  };
  fs.writeFileSync(path.join(output, 'ASSEMBLY-MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  return Object.freeze({ output, packageRoot, manifest });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) fail('NO_RUNTIME_ARGUMENTS');
  const result = prepareProductEntryCandidate({});
  console.log(JSON.stringify({ status: result.manifest.status, output: result.output,
    release_id: result.manifest.release.release_id, bundle_member_count: result.manifest.release.bundle_member_count,
    bundle_bytes: result.manifest.release.bundle_bytes, real_unity: false }));
}
