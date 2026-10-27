const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const root = fs.realpathSync(process.cwd());
const targetArg = process.argv[2];
const closedArg = process.argv[3];
const mode = process.argv[4];
assert(targetArg, 'Target Unity project path is required');
assert(closedArg === '--editor-closed-confirmed', 'Current closed Editor confirmation required');
assert(mode === '--preflight' || mode === '--execute', 'Mode must be --preflight or --execute');

const project = path.resolve(targetArg);
const packages = path.join(project, 'Packages');
const externalRoot = path.dirname(project);
const sharedPackages = path.join(externalRoot, 'Packages');
const source = path.join(root, 'com.rice.ai-codedb');
const payload = path.join(source, 'Payload~');
const generation = path.join(payload, 'Generations', 'poc.45');
const destinationParent = path.join(sharedPackages, 'poc45-v03-quarantine-admission');
const destination = path.join(destinationParent, 'com.rice.ai-codedb');
const evidenceRoot = path.join(root, '.artifacts', 'tests', 'install-handoff');
const projectLabel = path.basename(project);
const receiptRoot = path.join(evidenceRoot, `delivery-poc45-${projectLabel}-retry-01`);
const reference = 'file:../../Packages/poc45-v03-quarantine-admission/com.rice.ai-codedb';
const packageName = 'com.rice.ai-codedb';
const expectedPackageVersion = '0.3.0-preview.5';
const expectedGeneration = 'poc.45';
const expectedPayloadManifest = '00c974b624e5370fbedb91c4a7bf5e5762ebf3a91f1fb134871b7ed3a3381b5d';
const expectedHostCurrent = '6a9055fe7d99e70d83f49dc7d1c79a53189bde54bd10d18c931d5ade0485bd7d';
const expectedGenerationManifest = 'e904216041d478cbb1d6937e29d211a5386225b6d75817ae490979f271b14627';

const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fileDigest = file => digest(fs.readFileSync(file));
const symbolic = value => value.replaceAll(root, '<worktree-root>').replaceAll(project, '<external-test-root>');

function inside(child, parent) {
  const relative = path.relative(parent, child);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function assertNoRedirect(target) {
  for (let current = path.resolve(target); ; current = path.dirname(current)) {
    if (fs.existsSync(current)) {
      assert(!fs.lstatSync(current).isSymbolicLink(), `Redirected path: ${symbolic(current)}`);
      assert.equal(fs.realpathSync(current).toLowerCase(), current.toLowerCase(), `Path alias: ${symbolic(current)}`);
    }
    const parent = path.dirname(current);
    if (parent === current) break;
  }
}

function inventory(directory, prefix = '') {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    assert(!entry.isSymbolicLink(), `Redirected package entry: ${prefix}${entry.name}`);
    const entryPath = path.join(directory, entry.name);
    const relative = `${prefix}${entry.name}`;
    return entry.isDirectory()
      ? inventory(entryPath, `${relative}/`)
      : [{ path: relative, sha256: fileDigest(entryPath) }];
  }).sort((a, b) => a.path.localeCompare(b.path));
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function assertCleanConsumer() {
  for (const relative of ['AIWork', '.codex', '.runtime', 'Temp/UnityLockfile']) {
    assert(!fs.existsSync(path.join(project, relative)), `Unexpected existing CodeDB/runtime state: ${relative}`);
  }
}

assertNoRedirect(project);
assertNoRedirect(sharedPackages);
assertNoRedirect(source);
assertNoRedirect(destinationParent);
assertNoRedirect(receiptRoot);
assert(inside(project, path.dirname(project)), 'Target project path is invalid');
assert(inside(destinationParent, sharedPackages), 'Destination escapes shared Packages');
assert(inside(receiptRoot, root), 'Receipt escapes worktree');
assert(fs.statSync(path.join(project, 'Assets')).isDirectory());
assert(fs.statSync(packages).isDirectory());
assert(fs.statSync(path.join(project, 'ProjectSettings')).isDirectory());
assert(!fs.existsSync(destinationParent), 'Successor destination already exists');
assert(!fs.existsSync(receiptRoot), 'Successor receipt already exists');
assert(fs.statSync(generation).isDirectory(), 'poc.45 generation is missing');

const packageIdentity = readJson(path.join(source, 'package.json'));
assert.equal(packageIdentity.name, packageName);
assert.equal(packageIdentity.version, expectedPackageVersion);
assert.deepEqual(packageIdentity.dependencies || {}, {});
assert.equal(fileDigest(path.join(payload, 'payload-manifest.json')), expectedPayloadManifest);
assert.equal(fileDigest(path.join(payload, 'host-current.json')), expectedHostCurrent);
assert.equal(fileDigest(path.join(generation, 'generation-manifest.json')), expectedGenerationManifest);
const payloadManifest = readJson(path.join(payload, 'payload-manifest.json'));
const hostCurrent = readJson(path.join(payload, 'host-current.json'));
const generationManifest = readJson(path.join(generation, 'generation-manifest.json'));
assert.equal(payloadManifest.generation_id, expectedGeneration);
assert.equal(hostCurrent.generation_id, expectedGeneration);
assert.equal(generationManifest.generation_id, expectedGeneration);

const manifestFile = path.join(packages, 'manifest.json');
const lockFile = path.join(packages, 'packages-lock.json');
const preimages = {
  'Packages/manifest.json': { file: manifestFile, bytes: fs.readFileSync(manifestFile) },
  'Packages/packages-lock.json': { file: lockFile, bytes: fs.readFileSync(lockFile) },
};
for (const [relative, item] of Object.entries(preimages)) {
  const json = JSON.parse(item.bytes.toString('utf8'));
  assert(json.dependencies && typeof json.dependencies === 'object', `Missing dependencies: ${relative}`);
  assert(!Object.hasOwn(json.dependencies, packageName), `Existing CodeDB dependency: ${relative}`);
}
assertCleanConsumer();

const files = inventory(source);
assert(files.length > 0, 'Package inventory is empty');
const edits = Object.entries(preimages).map(([relative, item]) => {
  const text = item.bytes.toString('utf8');
  const json = JSON.parse(text);
  const value = relative.endsWith('manifest.json')
    ? reference
    : { version: reference, depth: 0, source: 'local', dependencies: {} };
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const entry = JSON.stringify(value, null, 2).replaceAll('\n', `${newline}    `);
  const insertion = `    ${JSON.stringify(packageName)}: ${entry},${newline}`;
  let offset = -1;
  const after = text.replace(/("dependencies"\s*:\s*\{)(\r?\n)/, (match, open, lineBreak, index) => {
    offset = index + open.length + lineBreak.length;
    return `${open}${lineBreak}${insertion}`;
  });
  assert(offset >= 0, `Dependencies object not found: ${relative}`);
  assert.equal(after.slice(0, offset) + after.slice(offset + insertion.length), text, `Unexpected bytes changed: ${relative}`);
  const parsed = JSON.parse(after);
  assert.deepEqual(parsed.dependencies[packageName], value);
  delete parsed.dependencies[packageName];
  assert.deepEqual(parsed, json);
  return { relative, file: item.file, before: item.bytes, after: Buffer.from(after, 'utf8'), value };
});

const report = {
  state: mode === '--preflight' ? 'PREFLIGHT_PASS' : 'RUNNING',
  project: '<external-test-root>',
  candidate: expectedGeneration,
  package_version: expectedPackageVersion,
  source: '<worktree-root>/com.rice.ai-codedb',
  destination: '<external-test-root>/Packages/poc45-v03-quarantine-admission/com.rice.ai-codedb',
  reference,
  file_count: files.length,
  payload_manifest_sha256: expectedPayloadManifest,
  host_current_sha256: expectedHostCurrent,
  generation_manifest_sha256: expectedGenerationManifest,
  preimages: Object.fromEntries(Object.entries(preimages).map(([rel, item]) => [rel, fileDigest(item.file)])),
  consumer_mutations: 0,
};

if (mode === '--preflight') {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

fs.mkdirSync(receiptRoot, { recursive: false });
const save = () => fs.writeFileSync(path.join(receiptRoot, 'receipt.json'), JSON.stringify(report, null, 2));
const step = name => { report.steps = report.steps || []; report.steps.push(name); save(); };
save();
try {
  for (const edit of edits) {
    const backup = path.join(receiptRoot, 'preimages', edit.relative);
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.writeFileSync(backup, edit.before, { flag: 'wx' });
  }
  step('two_exact_preimages_saved');
  assertCleanConsumer();
  for (const edit of edits) assert(fs.readFileSync(edit.file).equals(edit.before), `Concurrent project change: ${edit.relative}`);
  fs.mkdirSync(destination, { recursive: true });
  step('candidate_directory_created');
  for (const file of files) {
    const target = path.join(destination, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(source, file.path), target, fs.constants.COPYFILE_EXCL);
    assert.equal(fileDigest(target), file.sha256, `Copied hash mismatch: ${file.path}`);
  }
  assert.deepEqual(inventory(destination), files);
  step('candidate_file_hashes_verified');
  assertCleanConsumer();
  for (const edit of edits) assert(fs.readFileSync(edit.file).equals(edit.before), `Concurrent project change: ${edit.relative}`);
  for (const edit of edits) {
    step(`write_pending:${edit.relative}`);
    fs.writeFileSync(edit.file, edit.after);
    assert(fs.readFileSync(edit.file).equals(edit.after));
    const parsed = readJson(edit.file);
    const actual = edit.relative.endsWith('manifest.json') ? parsed.dependencies[packageName] : parsed.dependencies[packageName].version;
    assert.equal(actual, reference);
    assert.equal(fs.realpathSync(path.resolve(path.dirname(edit.file), actual.slice(5))), fs.realpathSync(destination));
    step(`write_verified:${edit.relative}`);
  }
  assertCleanConsumer();
  assert.deepEqual(inventory(destination), files);
  report.state = 'DELIVERY_PASS';
  report.destination_resolved = '<external-test-root>/Packages/poc45-v03-quarantine-admission/com.rice.ai-codedb';
  report.source_and_destination_hashes_verified = true;
  report.runtime_registration_created = false;
  report.install = 0;
  report.mcp = 0;
  fs.writeFileSync(path.join(receiptRoot, 'file-manifest.json'), JSON.stringify({ candidate: expectedGeneration, files }, null, 2));
  save();
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.state = 'DELIVERY_FAILED';
  report.error = symbolic(String(error && error.message ? error.message : error));
  save();
  throw error;
}
