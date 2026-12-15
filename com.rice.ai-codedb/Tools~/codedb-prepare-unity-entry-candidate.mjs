// Offline, reproducible assembly of the Unity Entry qualification candidate.
// This module reads formal package sources and one pinned backend release. It
// never imports task scripts, starts a process, activates a Unity project, or
// copies the fixed Node/Provider bundle.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateInstalledBackendEntry } from './codedb-generate-installed-selection.mjs';
import { selectBackendRelease } from './codedb-session-backend-release.mjs';

const KNOWN_RELEASE_MANIFEST_SHA256 = 'ef130d9406985f31d15cf254797e951459b649fff0e306c16bc4c223a3b8fc7e';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const text = file => fs.readFileSync(file, 'utf8');
const bytes = file => fs.readFileSync(file);
const row = (file, relative = file) => {
  const data = bytes(file); return { path: relative.replaceAll('\\', '/'), bytes: data.length, sha256: sha256(data) };
};
const fail = code => { throw Object.assign(new Error(code), { code }); };
const fresh = file => { if (fs.existsSync(file)) fail('FRESH_OUTPUT_REQUIRED'); };
const mkdir = dir => fs.mkdirSync(dir, { recursive: true });
const copyFile = (source, destination) => { mkdir(path.dirname(destination)); fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL); };
const walk = root => fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
  if (entry.isSymbolicLink()) fail('REPARSE_ENTRY');
  const file = path.join(root, entry.name);
  return entry.isDirectory() ? walk(file) : [file];
}).sort();
const stableHex = value => /^[0-9a-f]{32}$/.test(value);
const identity = (seed, index) => sha256(Buffer.from(`${seed}:${index}`, 'utf8')).slice(0, 32);
const literal = value => '@"' + value.replaceAll('"', '""') + '"';
const candidateEditorSources = new Set([
  'AICodedbBackendInstallation.cs', 'AICodedbEditorBackendLauncher.cs', 'AICodedbEditorBackendOwner.cs',
  'AICodedbEditorRoleDelivery.cs', 'AICodedbEditorStartup.cs', 'AICodedbEditorStartupHandoff.cs',
  'AICodedbManagerObservation.cs', 'AICodedbOwnerControlCodec.cs', 'AICodedbParentLaunchAttempt.cs',
  'AICodedbParentTransitionHolder.cs', 'AICodedbProductBackendSession.cs', 'AICodedbProjectBackendController.cs',
  'AICodedbProjectBackendControlWindow.cs', 'AICodedbProjectBackendEntry.cs', 'AICodedbProjectManagerWindow.cs',
  'AICodedbProjectSessionFrontend.cs', 'AICodedbSessionClient.cs', 'AICodedbSessionContract.cs',
  'AICodedbSessionFrontend.cs', 'AICodedbStrictJson.cs', 'AICodedbViewerConnectionFactory.cs',
  'AICodedbWindowsOwnerControlServer.cs', 'AICodedbWindowsParentLaunchPorts.cs', 'AICodedbWindowsProjectClaim.cs',
  'AICodedbWindowsSupervisorArchive.cs', 'CodeDB.Editor.Product.Candidate.asmdef'
]);
const generatedMetadataGuids = {
  'Editor.meta': 'f7d55f39a9ad63f67a353d62067ad3cf',
  'package.json.meta': 'dd51c94d0c60d4393cc459fbddac0d6c',
  'README.md.meta': 'a96c4ec309cc7764fa9b750c2e1396be',
  'Editor/AICodedbEditorBackendLauncher.cs.meta': 'a3d5485a53938db6c199a385bece517b',
  'Editor/AICodedbEditorStartup.cs.meta': 'acb41526a9ce78dc0b18db28488f11a2',
  'Editor/AICodedbEditorStartupHandoff.cs.meta': '0862afa33a0da2711a9521d3ed3a744b',
  'Editor/AICodedbInstalledBackendEntry.cs.meta': '70a31fdd7a5f6050f05195e019a35738',
  'Editor/AICodedbInstalledBackendSelection.cs.meta': 'c00f04a2068f09174f19467c3a4a15c8',
  'Editor/AICodedbSessionClient.cs.meta': '6dcae781fcafc3dbd2c00e97d7e16d3e',
  'Editor/AICodedbSessionFrontend.cs.meta': '0bb49792d9ae7386144076d3723ed0bc',
  'Editor/CodeDB.Editor.Product.Candidate.asmdef.meta': 'a75f04da3ddc6bf2a19df9eaedae17d1',
  'Editor/UnityEntryInputs.cs.meta': '71253d3573ba912ae5050c1b2ee9eb04',
  'Editor/UnityEntryQualification.cs.meta': '620c411b1f20d10b401dacb69c652e8d'
};
function generatedMetadataContent(relative, guid) {
  if (relative === 'Editor.meta') return `fileFormatVersion: 2\nguid: ${guid}\nfolderAsset: yes\nDefaultImporter:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`;
  const importer = relative === 'package.json.meta' ? 'PackageManifestImporter' : relative === 'README.md.meta' ? 'TextScriptImporter' : relative.endsWith('.asmdef.meta') ? 'AssemblyDefinitionImporter' : 'MonoImporter';
  if (importer === 'MonoImporter') return `fileFormatVersion: 2\nguid: ${guid}\nMonoImporter:\n  serializedVersion: 2\n  defaultReferences: []\n  executionOrder: {}\n  icon: {instanceID: 0}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`;
  return `fileFormatVersion: 2\nguid: ${guid}\n${importer}:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`;
}
function ensureGeneratedMetadata(packageRoot) {
  const generated = [];
  for (const [relative, guid] of Object.entries(generatedMetadataGuids)) {
    const target = path.join(packageRoot, relative);
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, generatedMetadataContent(relative, guid), { flag: 'wx' });
      generated.push({ path: relative, guid, reason: 'deterministic-metadata-completeness' });
    }
  }
  return generated;
}

function selectedSource(packageSource, source) {
  const relative = path.relative(packageSource, source).replaceAll('\\', '/');
  return relative === 'package.json' || relative === 'README.md'
    || (relative.startsWith('Editor/') && candidateEditorSources.has(path.basename(relative)))
    || (relative.startsWith('Editor/') && relative.endsWith('.meta')
      && candidateEditorSources.has(path.basename(relative, '.meta')));
}

function validateSelectedMetadata(sources) {
  const seen = new Set();
  for (const source of sources.filter(file => file.endsWith('.meta'))) {
    const content = text(source);
    if (content.includes('\\n') || content.includes('\\r')) fail('METADATA_ESCAPED_NEWLINE');
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const guidLines = lines.filter(line => /^guid\s*:/.test(line));
    const match = guidLines.length === 1 && /^guid: ([0-9a-fA-F]{32})$/.exec(guidLines[0]);
    if (!lines.includes('fileFormatVersion: 2') || !match) fail('METADATA_GUID_INVALID');
    const guid = match[1].toLowerCase();
    if (seen.has(guid)) fail('METADATA_GUID_DUPLICATE');
    seen.add(guid);
  }
}

function verifyFixedBundle(bundleRoot, releaseBytes, releaseSha, expectedSha, expectedId) {
  // The offline caller must supply a separately reviewed pin for a new release.
  // Never derive this expected value from the manifest being verified.
  if (!/^[0-9a-f]{64}$/.test(expectedSha) || releaseSha !== expectedSha) fail('FIXED_RELEASE_MANIFEST_PIN_MISMATCH');
  let selection;
  try { selection = selectBackendRelease({ root: bundleRoot, manifestBytes: releaseBytes, manifestSha256: releaseSha }); }
  catch (error) { fail(error.code || 'FIXED_RELEASE_CONTRACT_INVALID'); }
  if (selection.manifest.release_id !== expectedId || selection.manifest.provider.identity.provider_id !== 'rice/codedb-controlled'
      || selection.manifest.provider.identity.version !== '0.5.0-controlled-v1') fail('FIXED_RELEASE_MISMATCH');
  for (const member of selection.files) {
    if (!fs.existsSync(member.absolute)) fail('BUNDLE_MEMBER_MISSING');
    const actual = bytes(member.absolute);
    if (actual.length !== member.bytes || sha256(actual) !== member.sha256) fail('BUNDLE_MEMBER_MISMATCH');
  }
  return selection;
}

function generatedInputs({ projectRoot, evidenceRoot, queryFileName, instanceId, activationEpoch, ownerEpoch,
  generationId, lifecycleId, projectIdentity, bundleRoot, contractSha, runtimeSha, timeoutMs }) {
  const source = `// Generated from a fixed candidate input; no runtime discovery or automatic Start.\nusing System;\nusing System.Collections.Generic;\nusing System.IO;\nusing UnityEngine;\nnamespace Rice.AI.Codedb.Editor\n{\n    internal static class UnityEntryInputs\n    {\n        internal const string ProjectRoot = ${literal(projectRoot)};\n        internal const string EvidenceRoot = ${literal(evidenceRoot)};\n        internal const string QueryFileName = ${literal(queryFileName)};\n        internal const string FixedBundleRoot = ${literal(bundleRoot)};\n        internal static AICodedbProjectBackendEntry Install()\n        {\n            if (!String.Equals(Path.GetFullPath(Application.dataPath), Path.GetFullPath(Path.Combine(ProjectRoot, \"Assets\")), StringComparison.OrdinalIgnoreCase))\n                throw new SessionContractException(\"BINDING_CONFLICT\", \"Fixed qualification project required.\");\n            var bytes = File.ReadAllBytes(Path.Combine(ProjectRoot, \"Assets\", QueryFileName));\n            if (bytes.Length != 98 || AICodedbSessionContract.HashBytes(bytes) != \"bb28c1138bfe38fdeca5196b543c14ef52cedaafef33900086e6eed59d6e0b23\")\n                throw new SessionContractException(\"BINDING_CONFLICT\", \"Fixed qualification query input required.\");\n            var binding = new Dictionary<string,object> { { \"control_contract_id\", \"unity-entry-qualification-local\" },\n                { \"control_contract_version\", 1L }, { \"control_contract_sha256\", ${literal(contractSha)} },\n                { \"runtime_contract_sha256\", ${literal(runtimeSha)} }, { \"instance_id\", ${literal(instanceId)} },\n                { \"activation_epoch\", ${literal(activationEpoch)} }, { \"owner_epoch\", ${literal(ownerEpoch)} },\n                { \"generation_id\", ${literal(generationId)} }, { \"lifecycle_id\", ${literal(lifecycleId)} } };\n            return AICodedbInstalledBackendEntry.InstallOnEditorThread(binding, ${literal(projectIdentity)}, ${timeoutMs},\n                new Dictionary<string,string> { { \"SystemRoot\", \"C:\\\\Windows\" }, { \"WINDIR\", \"C:\\\\Windows\" }, { \"TEMP\", ${literal(projectRoot)} }, { \"TMP\", ${literal(projectRoot)} } });\n        }\n    }\n}\n`;
  return source;
}

function projectFile(packageRoot, output, files) {
  const unity = 'F:/unity/unity-2022.3.62f3/Editor/Data/Managed';
  const references = [path.join(unity, 'UnityEditor.dll'), ...['UnityEngine', 'UnityEngine.CoreModule', 'UnityEngine.IMGUIModule'].map(name => path.join(unity, 'UnityEngine', name + '.dll'))];
  const xml = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const compile = files.filter(file => file.path.endsWith('.cs')).map(file => `<Compile Include="${xml(path.join(packageRoot, file.path))}" />`).join('');
  const refs = references.map(file => `<Reference Include="${path.basename(file, '.dll')}"><HintPath>${xml(file)}</HintPath><Private>false</Private></Reference>`).join('');
  fs.writeFileSync(path.join(output, 'UnityEntryCandidate.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.1</TargetFramework><LangVersion>7.3</LangVersion><EnableDefaultCompileItems>false</EnableDefaultCompileItems><ImplicitUsings>disable</ImplicitUsings><Nullable>disable</Nullable><NuGetAudit>false</NuGetAudit><TreatWarningsAsErrors>true</TreatWarningsAsErrors><EnableNETAnalyzers>false</EnableNETAnalyzers><UseSharedCompilation>false</UseSharedCompilation></PropertyGroup><ItemGroup>${compile}${refs}</ItemGroup></Project>\n`, { flag: 'wx' });
  return { references: references.map(file => row(file)) };
}

export function prepareUnityEntryCandidate(options) {
  const root = options.root ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const packageSource = options.packageSource ?? path.join(root, 'com.rice.ai-codedb');
  const bundleRoot = options.bundleRoot ?? path.join(root, '.artifacts/codedb/m2-c-unified-candidate/bundle');
  const outputRoot = options.outputRoot ?? path.join(root, '.artifacts/codedb/mainline-unity-candidate-20261117');
  const attemptId = options.attemptId ?? 'attempt-01';
  const output = path.join(outputRoot, attemptId), packageRoot = path.join(output, 'com.rice.ai-codedb');
  const releaseFile = path.join(bundleRoot, 'backend-release.json');
  const releaseBytes = bytes(releaseFile), releaseSha = sha256(releaseBytes), release = JSON.parse(releaseBytes);
  const verifiedRelease = verifyFixedBundle(bundleRoot, releaseBytes, releaseSha,
    options.expectedReleaseManifestSha256 ?? KNOWN_RELEASE_MANIFEST_SHA256,
    options.expectedReleaseId ?? 'local-c-product-unified-20261116');
  const selectedSources = walk(packageSource).filter(source => selectedSource(packageSource, source));
  validateSelectedMetadata(selectedSources);
  fresh(output);
  if (fs.existsSync(outputRoot) && !fs.statSync(outputRoot).isDirectory()) fail('OUTPUT_PARENT_NOT_DIRECTORY');
  mkdir(outputRoot); fresh(output); mkdir(packageRoot);
  const selected = generateInstalledBackendEntry({ root: bundleRoot, manifestBytes: releaseBytes, manifestSha256: releaseSha });
  const sourceFiles = [];
  for (const source of selectedSources) {
    const relative = path.relative(packageSource, source).replaceAll('\\', '/');
    const destination = path.join(packageRoot, relative); copyFile(source, destination); sourceFiles.push(row(source, relative));
  }
  const qualificationTemplate = path.join(root, 'com.rice.ai-codedb/Tests~/unity-entry-qualification/UnityEntryQualification.cs');
  copyFile(qualificationTemplate, path.join(packageRoot, 'Editor/UnityEntryQualification.cs'));
  const generatedSelection = selected.selectionSource;
  fs.writeFileSync(path.join(packageRoot, 'Editor/AICodedbInstalledBackendSelection.cs'), generatedSelection, { flag: 'wx' });
  fs.writeFileSync(path.join(packageRoot, 'Editor/AICodedbInstalledBackendEntry.cs'), selected.source, { flag: 'wx' });
  fs.writeFileSync(path.join(packageRoot, 'Editor/CodeDB.Editor.Product.Candidate.asmdef'), JSON.stringify({
    name: 'CodeDB.Editor.Product.Candidate', rootNamespace: 'Rice.AI.Codedb.Editor', references: [], includePlatforms: ['Editor'],
    excludePlatforms: [], allowUnsafeCode: false, overrideReferences: false, precompiledReferences: [], autoReferenced: true,
    defineConstraints: [], versionDefines: [], noEngineReferences: false
  }, null, 2) + '\n', { flag: 'wx' });
  const projectRoot = options.projectRoot ?? 'G:/RiceProgram/Test/CodedbTest/CodedbTest_9';
  const projectIdentity = options.projectIdentity ?? 'sha256:9b4802246ea458c1b5c92587cd7845c540fa7ec5d37129921d1182eb9712e6bb';
  const lifecycleId = options.lifecycleId ?? 'unity-entry-mainline-20261117';
  const generationId = options.generationId ?? 'poc.65';
  const instanceId = options.instanceId ?? identity(`${release.release_id}:${projectIdentity}:unity-entry`, 0);
  const activationEpoch = options.activationEpoch ?? identity(`${release.release_id}:${projectIdentity}:${attemptId}`, 1);
  const ownerEpoch = options.ownerEpoch ?? identity(`${release.release_id}:${projectIdentity}:${attemptId}`, 2);
  for (const value of [instanceId, activationEpoch, ownerEpoch]) if (!stableHex(value)) fail('IDENTITY_INVALID');
  const evidenceRoot = options.evidenceRoot ?? `${projectRoot}/AIWork/qualification-evidence/${lifecycleId}/${attemptId}`;
  const inputSource = generatedInputs({ projectRoot, evidenceRoot, queryFileName: 'CodeDBEntryUnityProbe.cs', instanceId, activationEpoch,
    ownerEpoch, generationId, lifecycleId, projectIdentity, bundleRoot, contractSha: '790a51e4785b6076a94e2e2fa161285d592b6535790cccb8463c32383c37ab96',
    runtimeSha: '523fcc19737be4dfe4bcaa7f3517331066fef7d2eb3c7ba49d23d513277a0443', timeoutMs: 30000 });
  fs.writeFileSync(path.join(packageRoot, 'Editor/UnityEntryInputs.cs'), inputSource, { flag: 'wx' });
  const generatedMetadata = ensureGeneratedMetadata(packageRoot);
  validateSelectedMetadata(walk(packageRoot).filter(file => file.endsWith('.meta')));
  const generatedFiles = [
    ['Editor/AICodedbInstalledBackendSelection.cs', generatedSelection], ['Editor/AICodedbInstalledBackendEntry.cs', selected.source],
    ['Editor/UnityEntryInputs.cs', inputSource], ['Editor/UnityEntryQualification.cs', text(qualificationTemplate)],
    ['Editor/CodeDB.Editor.Product.Candidate.asmdef', text(path.join(packageRoot, 'Editor/CodeDB.Editor.Product.Candidate.asmdef'))]
  ];
  for (const [relative] of generatedFiles) sourceFiles.push(row(path.join(packageRoot, relative), relative));
  const files = walk(packageRoot).map(file => row(file, path.relative(packageRoot, file)));
  const bundleFiles = verifiedRelease.files.map(item => ({ path: item.path, bytes: item.bytes, sha256: item.sha256 }));
  const manifest = {
    schema: 'codedb-unity-entry-candidate/v1', status: 'MAINLINE_UNITY_CANDIDATE_PREPARED_NOT_ACTIVATED', candidate_id: 'mainline-unity-candidate-20261117',
    attempt_id: attemptId, qualification_only: true, ordinary_installer_cutover: false, real_unity: 'NOT_RUN', consumer_switched: false,
    package_root: packageRoot, package_identity: { name: 'com.rice.ai-codedb', version: JSON.parse(text(path.join(packageSource, 'package.json'))).version }, files,
    source_inputs: sourceFiles, template_inputs: [row(qualificationTemplate, 'com.rice.ai-codedb/Tests~/unity-entry-qualification/UnityEntryQualification.cs')],
    bundle_root: bundleRoot, bundle_reused_in_place: true, bundle_copied: false,
    fixed_release: { release_id: release.release_id, manifest: row(releaseFile, 'backend-release.json'), provider: release.provider.identity,
      node: release.node, artifacts: bundleFiles },
    generated_selection: { root: selected.root, manifest_sha256: selected.manifestSha256, files: selected.files },
    generated_metadata: generatedMetadata,
    fixed_identity: { project_root: projectRoot, project_identity: projectIdentity, instance_id: instanceId, lifecycle_id: lifecycleId, generation_id: generationId },
    per_run_identity: { activation_epoch: activationEpoch, owner_epoch: ownerEpoch, evidence_root: evidenceRoot },
    query: { route: 'query.find', file: 'Assets/CodeDBEntryUnityProbe.cs', raw_fields: ['route', 'text', 'completeness', 'source_refs'], max_bytes: 65536 },
    protected: { old_candidates: true, old_evidence: true, test9: true, fixed_bundle: true },
    runtime: { start_ms: 30000, find_ms: 5000, update_ms: 10000, update_gap_ms: 3000, stop_ms: 30000, settlement_ms: 25000, total_ms: 200000 }
  };
  fs.writeFileSync(path.join(output, 'CANDIDATE-MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  const project = projectFile(packageRoot, output, files);
  fs.writeFileSync(path.join(output, 'BUILD-INPUTS.json'), JSON.stringify({ status: 'CANDIDATE_BUILD_INPUTS_PREPARED', manifest: row(path.join(output, 'CANDIDATE-MANIFEST.json')), references: project.references, bundle_copied: false, real_runtime_executed: false }, null, 2) + '\n', { flag: 'wx' });
  return Object.freeze({ output, packageRoot, manifest, projectFile: path.join(output, 'UnityEntryCandidate.csproj') });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) fail('NO_RUNTIME_ARGUMENTS');
  const result = prepareUnityEntryCandidate({});
  console.log(JSON.stringify({ status: result.manifest.status, output: result.output, package_files: result.manifest.files.length, bundle_copied: false }));
}
