const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../..');
const project = 'G:/RiceProgram/Test/CodedbTest/CodedbTest_6';
const destinationParent = 'G:/RiceProgram/Test/CodedbTest/Packages/5218091-cleanup-observer';
const destination = path.join(destinationParent, 'com.rice.ai-codedb');
const taskArtifacts = path.join(root, '.artifacts/tests/cdb-v03-uninstall-handoff-cleanup');
const source = path.join(taskArtifacts, 'export-5218091/review/com.rice.ai-codedb');
const zip = path.join(taskArtifacts, 'export-5218091/com.rice.ai-codedb.zip');
const receiptRoot = path.join(taskArtifacts, 'delivery-test6-01');
const read = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const mode = process.argv[2];
assert(['--preflight', '--execute'].includes(mode));
if(mode === '--execute') assert.equal(process.argv[3], '--editor-closed-confirmed');
function noRedirect(p) {
  for(let current=path.resolve(p);;current=path.dirname(current)) {
    if(fs.existsSync(current)) {
      assert(!fs.lstatSync(current).isSymbolicLink(), 'Redirected delivery path');
      assert.equal(fs.realpathSync(current).toLowerCase(),current.toLowerCase(),'Aliased delivery path');
    }
    if(path.dirname(current)===current)break;
  }
}
function inventory(dir, prefix='', result={}) {
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    assert(!entry.isSymbolicLink(),'Redirected Package entry');
    const relative=prefix+entry.name, file=path.join(dir,entry.name);
    if(entry.isDirectory())inventory(file,relative+'/',result);
    else {assert(entry.isFile());result[relative]=hash(file);}
  }
  return result;
}
for(const p of [project,destinationParent,source,zip,receiptRoot])noRedirect(p);
assert(!fs.existsSync(destinationParent),'Destination exists; preserve prior delivery');
assert(!fs.existsSync(receiptRoot),'Receipt exists; preserve prior attempt');
const frozen=read(path.join(taskArtifacts,'freeze-01/export-package.json'));
assert.equal(frozen.ref,'5218091daee807a0000866987c553c2a898b8792');
assert.equal(frozen.package_tree,'4351b0a5ca946bde8ca53a4d336a17fdfb9ebf83');
assert.equal(hash(zip),'2ae9323583efb8ca866014e44c6ac815a56bd53192443ab7e9964c6df76cbc35');
const expected=Object.fromEntries(frozen.inventory.map(e=>[e.path,e.sha256]));
assert.equal(Object.keys(expected).length,738);
assert.deepEqual(inventory(source),expected);
for(const p of ['Assets','Packages','ProjectSettings'])assert(fs.statSync(path.join(project,p)).isDirectory());
assert(fs.readFileSync(path.join(project,'ProjectSettings/ProjectVersion.txt'),'utf8').includes('m_EditorVersion: 2022.3.62f3'));
const oldRef='file:../../Packages/shutdown-diagnostics-01/com.rice.ai-codedb';
const reference='file:'+path.relative(path.join(project,'Packages'),destination).split(path.sep).join('/');
assert.equal(reference,'file:../../Packages/5218091-cleanup-observer/com.rice.ai-codedb');
const edits=['Packages/manifest.json','Packages/packages-lock.json'].map(relative=>{
  const file=path.join(project,relative);noRedirect(file);
  const before=fs.readFileSync(file), text=before.toString('utf8');
  assert(Buffer.from(text,'utf8').equals(before),'Invalid UTF-8 input');
  const parsed=read(file),entry=parsed.dependencies['com.rice.ai-codedb'];
  assert.equal(typeof entry==='string'?entry:entry.version,oldRef);
  assert.equal(text.split(oldRef).length,2,'Reference must occur exactly once');
  const after=Buffer.from(text.replace(oldRef,reference),'utf8');
  const updated=JSON.parse(after.toString('utf8').replace(/^\uFEFF/,''));
  if(typeof entry==='string')updated.dependencies['com.rice.ai-codedb']=oldRef;
  else updated.dependencies['com.rice.ai-codedb'].version=oldRef;
  assert.deepEqual(updated,parsed,'Unrelated configuration changed');
  return {relative,file,before,after};
});
const protectedPaths=['.codex/config.toml','ProjectSettings/ProjectVersion.txt',
  'AIWork/.runtime/codedb/control/current-instance.json',
  'AIWork/.runtime/codedb/control/last-known-good-instance.json',
  'AIWork/.runtime/codedb/control/desired-state.json',
  'AIWork/.runtime/codedb/instances/649381f080514f1d85776391ff528f19/instance.json',
  'Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs'];
const protectedHashes=Object.fromEntries(protectedPaths.map(p=>{noRedirect(path.join(project,p));return [p,hash(path.join(project,p))];}));
const selection=read(path.join(project,'AIWork/.runtime/codedb/control/current-instance.json'));
assert.equal(selection.instance_id,'649381f080514f1d85776391ff528f19');
assert.equal(selection.activation_epoch,'29c8a0500e0244febe3fccf23fc0e2c4');
assert.equal(selection.generation_id,'poc.46');
const state=read(path.join(project,'AIWork/.runtime/codedb/control/desired-state.json'));
assert.equal(state.desired_state,'INSTALLED');assert.equal(state.cleanup_state,'PENDING');
const report={status:'PREFLIGHT_PASS',candidate_commit:frozen.ref,package_tree:frozen.package_tree,
  project,source,destination,reference,previous_reference:oldRef,file_count:738,
  zip_sha256:hash(zip),protected_hashes:protectedHashes,
  preimage_hashes:Object.fromEntries(edits.map(e=>[e.relative,hash(e.file)])),
  human_editor_closed:true,unity_calls:0,install_calls:0,uninstall_calls:0,mcp_calls:0,writes:[],steps:[]};
if(mode==='--preflight'){console.log(JSON.stringify(report,null,2));process.exit(0);}
fs.mkdirSync(receiptRoot,{recursive:false});
const save=()=>fs.writeFileSync(path.join(receiptRoot,'receipt.json'),JSON.stringify(report,null,2)+'\n');
const checkProtected=()=>{for(const [p,h]of Object.entries(protectedHashes))assert.equal(hash(path.join(project,p)),h,'Protected binding changed: '+p);};
report.status='RUNNING';report.started_utc=new Date().toISOString();save();
try {
  for(const e of edits){const backup=path.join(receiptRoot,'preimages',e.relative);fs.mkdirSync(path.dirname(backup),{recursive:true});fs.writeFileSync(backup,e.before,{flag:'wx'});}
  report.steps.push('exact_preimages_saved');save();
  checkProtected();
  fs.mkdirSync(destinationParent);fs.mkdirSync(destination);
  report.writes.push(destination);save();
  for(const [p,h] of Object.entries(expected)){
    const target=path.join(destination,p);fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(source,p),target,fs.constants.COPYFILE_EXCL);assert.equal(hash(target),h);
  }
  assert.deepEqual(inventory(destination),expected);report.steps.push('738_files_copied_and_verified');save();
  for(const e of edits){
    checkProtected();assert(fs.readFileSync(e.file).equals(e.before),'Concurrent package-reference modification');
    report.steps.push('write_pending:'+e.relative);save();
    fs.writeFileSync(e.file,e.after);assert(fs.readFileSync(e.file).equals(e.after));
    report.writes.push(e.relative);save();
    assert.equal(fs.realpathSync(path.resolve(project,'Packages',reference.slice(5))).toLowerCase(),fs.realpathSync(destination).toLowerCase());
  }
  checkProtected();assert.deepEqual(inventory(destination),expected);
  report.postimage_hashes=Object.fromEntries(edits.map(e=>[e.relative,hash(e.file)]));
  report.status='DELIVERY_PASS';report.finished_utc=new Date().toISOString();save();
  console.log(JSON.stringify(report,null,2));
}catch(error){report.status='DELIVERY_FAILED';report.error=error.message;report.finished_utc=new Date().toISOString();save();throw error;}
