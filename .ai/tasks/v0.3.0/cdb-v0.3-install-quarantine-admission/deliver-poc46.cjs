const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../..');
const evidence = path.join(root, '.artifacts/tests/install-handoff');
const evidenceDir = path.join(evidence, 'git-byte-policy-20261027');
const read = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const frozen = read(path.join(evidenceDir, 'frozen-inventory.json'));
const verified = read(path.join(evidenceDir, 'export-byte-verification.json'));
const short = frozen.head.slice(0, 7);
const exportRoot = path.join(evidence, 'export-' + short);
const source = path.join(exportRoot, 'review/com.rice.ai-codedb');
const name = 'com.rice.ai-codedb';
const zip = path.join(exportRoot, name + '.zip');
const mode = process.argv[3] || process.argv[2];
assert(['--source-check', '--preflight', '--execute'].includes(mode), 'Unknown delivery mode');
function noRedirect(p) {
  for (let current = path.resolve(p); ; current = path.dirname(current)) {
    if (fs.existsSync(current)) {
      assert(!fs.lstatSync(current).isSymbolicLink(), 'Redirected path: ' + current);
      assert.equal(fs.realpathSync(current).toLowerCase(), current.toLowerCase(), 'Aliased path');
    }
    if (path.dirname(current) === current) break;
  }
}
function inventory(dir, prefix = '', result = {}) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    assert(!entry.isSymbolicLink(), 'Redirected Package entry');
    const file = path.join(dir, entry.name); const relative = prefix + entry.name;
    if (entry.isDirectory()) inventory(file, relative + '/', result);
    else { assert(entry.isFile(), 'Non-file Package entry'); result[relative] = hash(file); }
  }
  return result;
}
noRedirect(source); noRedirect(zip);
assert.equal(verified.head, frozen.head);
assert.deepEqual(verified.mismatches, {staged: [], extracted: []});
assert.equal(hash(zip), verified.zipSha256, 'ZIP hash changed');
assert.deepEqual(inventory(source), frozen.files, 'Extracted Package differs from frozen inventory');
const gitTree = cp.spawnSync('git', ['-C', root, 'rev-parse', frozen.head + ':' + name], {encoding:'utf8'});
assert.equal(gitTree.status, 0); assert.equal(gitTree.stdout.trim(), frozen.tree);
const payload = read(path.join(source, 'Payload~/payload-manifest.json'));
const packageJson = read(path.join(source, 'package.json'));
assert.equal(packageJson.name, name); assert.equal(packageJson.version, payload.package_version);
assert.equal(payload.generation_id, 'poc.46', 'Not the approved generation');
const sourceReport = {state:'SOURCE_PASS', candidate_commit:frozen.head, generation:payload.generation_id,
  package_version:packageJson.version, file_count:Object.keys(frozen.files).length, zip_sha256:verified.zipSha256};
if (mode === '--source-check') {console.log(JSON.stringify(sourceReport, null, 2)); process.exit(0);}
assert(process.argv[2] && !process.argv[2].startsWith('--'), 'Project root required');
const project = path.resolve(process.argv[2]);
assert.equal(path.basename(project), 'CodedbTest_6', 'Only the selected Test6 is authorized');
const packages = path.join(project, 'Packages');
const label = short + '-' + payload.generation_id.replaceAll('.', '') + '-handoff';
const destinationParent = path.join(path.dirname(project), 'Packages', label);
const destination = path.join(destinationParent, name);
const receiptRoot = path.join(evidence, 'delivery-poc46-' + path.basename(project));
for (const p of [project, destinationParent, receiptRoot]) noRedirect(p);
for (const p of ['Assets', 'Packages', 'ProjectSettings']) assert(fs.statSync(path.join(project, p)).isDirectory());
assert(!fs.existsSync(destinationParent), 'Destination already exists; preserve it');
assert(!fs.existsSync(receiptRoot), 'Receipt already exists; preserve previous attempt');
const protectedRelative = ['AIWork', '.codex', '.runtime', 'Library/CodeDB', 'Temp/UnityLockfile'];
function cleanConsumer() {
  for (const p of protectedRelative) assert(!fs.existsSync(path.join(project,p)), 'Unexpected existing state: ' + p);
}
cleanConsumer();
const versionFile = path.join(project,'ProjectSettings/ProjectVersion.txt');
const editorVersion = /^m_EditorVersion:\s*(.+)$/m.exec(fs.readFileSync(versionFile,'utf8'))?.[1]?.trim();
assert.equal(editorVersion, '2022.3.62f3', 'Baseline Unity version differs from the plan');
const reference = 'file:' + path.relative(packages, destination).split(path.sep).join('/');
assert.equal(path.resolve(packages, reference.slice(5)).toLowerCase(), destination.toLowerCase());
function prepareEdit(relative) {
  const file = path.join(project, relative); const before = fs.readFileSync(file);
  const text = before.toString('utf8'); const json = read(file);
  assert(json.dependencies && typeof json.dependencies === 'object' && !Array.isArray(json.dependencies));
  assert(!Object.hasOwn(json.dependencies, name), 'Existing CodeDB dependency: ' + relative);
  const lock = relative.endsWith('packages-lock.json');
  const value = lock ? {version:reference, depth:0, source:'local', dependencies:{}} : reference;
  const match = /"dependencies"\s*:\s*\{/.exec(text); assert(match, 'Dependencies object not found');
  const offset = match.index + match[0].length;
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const hasKeys = Object.keys(json.dependencies).length > 0;
  const formatted = JSON.stringify(value, null, 2).replaceAll('\n', newline + '    ');
  const suffix = text.slice(offset);
  const insertion = newline + '    ' + JSON.stringify(name) + ': ' + formatted + (hasKeys ? ',' : '')
    + (/^\r?\n/.test(suffix) ? '' : newline + '  ');
  const after = Buffer.from(text.slice(0,offset) + insertion + suffix, 'utf8');
  assert(after.subarray(0,offset).equals(before.subarray(0,offset)), 'Prefix encoding changed');
  const parsed = JSON.parse(after.toString('utf8').replace(/^\uFEFF/,''));
  assert.deepEqual(parsed.dependencies[name],value); delete parsed.dependencies[name]; assert.deepEqual(parsed,json);
  assert.equal(after.toString('utf8').slice(0,offset) + after.toString('utf8').slice(offset+insertion.length), text);
  return {relative,file,before,after};
}
const edits = ['Packages/manifest.json','Packages/packages-lock.json'].map(prepareEdit);
const report = {...sourceReport, state:'PREFLIGHT_PASS', project, editor_version:editorVersion,
  destination, reference, source, preimages:Object.fromEntries(edits.map(e=>[e.relative,hash(e.file)])),
  install_calls:0, mcp_calls:0, writes:[], steps:[]};
if (mode === '--preflight') {console.log(JSON.stringify(report,null,2)); process.exit(0);}
assert(process.argv[4] === '--editor-closed-confirmed', 'Current human closed-Editor confirmation required');
assert.equal(process.argv.length, 5, 'Unexpected arguments');
report.state='RUNNING'; report.started_utc=new Date().toISOString();
fs.mkdirSync(receiptRoot,{recursive:false});
const save = () => fs.writeFileSync(path.join(receiptRoot,'receipt.json'), JSON.stringify(report,null,2)+'\n');
save();
try {
  for (const edit of edits) {
    const backup=path.join(receiptRoot,'preimages',edit.relative);
    fs.mkdirSync(path.dirname(backup),{recursive:true}); fs.writeFileSync(backup,edit.before,{flag:'wx'});
  }
  report.steps.push('exact_preimages_saved'); save();
  cleanConsumer();
  for(const edit of edits)assert(fs.readFileSync(edit.file).equals(edit.before),'Concurrent project edit');
  fs.mkdirSync(destinationParent); fs.mkdirSync(destination);
  report.writes.push(destination); save();
  for(const relative of Object.keys(frozen.files)) {
    const target=path.join(destination,relative);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(source,relative),target,fs.constants.COPYFILE_EXCL);
    assert.equal(hash(target),frozen.files[relative]);
  }
  assert.deepEqual(inventory(destination),frozen.files); report.steps.push('736_frozen_files_copied_and_verified'); save();
  cleanConsumer();
  for(const edit of edits) {
    noRedirect(edit.file); cleanConsumer();
    assert(fs.readFileSync(edit.file).equals(edit.before),'Concurrent project edit');
    report.steps.push('write_pending:'+edit.relative); save();
    fs.writeFileSync(edit.file,edit.after);
    assert(fs.readFileSync(edit.file).equals(edit.after));
    const actual=read(edit.file).dependencies[name]; const ref=typeof actual==='string'?actual:actual.version;
    assert.equal(fs.realpathSync(path.resolve(packages,ref.slice(5))).toLowerCase(),fs.realpathSync(destination).toLowerCase());
    report.writes.push(edit.relative); save();
  }
  assert.deepEqual(inventory(destination),frozen.files); cleanConsumer();
  report.state='DELIVERY_PASS'; report.finished_utc=new Date().toISOString(); save();
  console.log(JSON.stringify(report,null,2));
} catch(error) {
  report.state='DELIVERY_FAILED'; report.error=String(error.message); report.finished_utc=new Date().toISOString(); save(); throw error;
}
