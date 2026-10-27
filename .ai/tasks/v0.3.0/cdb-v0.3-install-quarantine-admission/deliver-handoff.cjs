const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),assert=require('node:assert/strict');
const root=fs.realpathSync(process.cwd());
const test=path.resolve(process.argv[2]);
assert(process.argv[3]==='--editor-closed-confirmed','Current closed Editor confirmation required');
const mode=process.argv[4];assert(['--preflight','--execute'].includes(mode));
const commit='8f8971dd8ac5e940ecf70d53dbc2781dcd4f0c52';
const evidence=path.join(root,'.artifacts/tests/install-handoff');
const source=path.join(evidence,'export-8f8971d/review/com.rice.ai-codedb');
const zip=path.join(evidence,'export-8f8971d/com.rice.ai-codedb.zip');
const project=path.join(test,'CodedbTest_4'),packages=path.join(test,'Packages');
const destinationParent=path.join(packages,'8f8971d-v03-watch-handoff'),destination=path.join(destinationParent,'com.rice.ai-codedb');
const receiptRoot=path.join(evidence,'delivery-8f8971d-CodedbTest_4');
const ref='file:../../Packages/8f8971d-v03-watch-handoff/com.rice.ai-codedb';
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const hashFile=p=>hash(fs.readFileSync(p));
const git=(...args)=>cp.execFileSync('git',['-C',root,...args],{maxBuffer:16*1024*1024});
function inside(p,parent){const r=path.relative(parent,p);return r!==''&&!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r);}
function noRedirect(target){for(let c=path.resolve(target);;c=path.dirname(c)){if(fs.existsSync(c)){assert(!fs.lstatSync(c).isSymbolicLink(),'Redirected path');assert.equal(fs.realpathSync(c).toLowerCase(),c.toLowerCase(),'Unresolved path alias');}if(c===path.dirname(c))break;}}
for(const p of [test,project,packages,source,receiptRoot,destinationParent])noRedirect(p);
assert(inside(project,test)&&inside(destinationParent,packages)&&inside(receiptRoot,root));
assert(!fs.existsSync(destinationParent)&&!fs.existsSync(receiptRoot),'Output must be new');
for(const dir of ['Assets','Packages','ProjectSettings'])assert(fs.statSync(path.join(project,dir)).isDirectory());
function cleanBaseline(){for(const p of ['AIWork','.codex','Temp/UnityLockfile'])assert(!fs.existsSync(path.join(project,p)),'Unexpected project state: '+p);}
cleanBaseline();
const expectedZip='9e599f4df559b4d38916fb551ada1848674db0d81155d2633faba38b2de8087d';
assert.equal(hashFile(zip),expectedZip);
const frozen=JSON.parse(fs.readFileSync(path.join(evidence,'preflight-20261026-01/committed.json')));
const verification=JSON.parse(fs.readFileSync(path.join(evidence,'evidence-8f8971d/export-byte-verification.json')));
const focused=JSON.parse(fs.readFileSync(path.join(evidence,'evidence-8f8971d/focused-02-result.json')));
assert.equal(frozen.commit,commit);assert.equal(verification.status,'PASS');assert.equal(verification.zip_sha256,expectedZip);
assert.equal(focused.commit,commit);assert.equal(focused.status,'PASS');assert.equal(focused.checks,54);
assert.equal(git('rev-parse','HEAD:com.rice.ai-codedb').toString().trim(),frozen.package_tree);
function inventory(dir,prefix=''){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{assert(!e.isSymbolicLink(),'Redirected Package entry');const p=path.join(dir,e.name),rel=prefix+e.name;return e.isDirectory()?inventory(p,rel+'/'):[{path:rel,sha256:hashFile(p)}];}).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);}
const files=inventory(source),expected=frozen.manifest.map(r=>({path:r.path.slice('com.rice.ai-codedb/'.length),sha256:r.sha256})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
assert.equal(files.length,674);assert.deepEqual(files,expected);
const identity=JSON.parse(fs.readFileSync(path.join(source,'package.json')));
assert.equal(identity.name,'com.rice.ai-codedb');assert.equal(identity.version,'0.3.0-preview.5');
assert.deepEqual(identity.dependencies||{},{});
const protectedVersion='b51164d22c4d2716ba8aee7f0b59d6b7dd0efa8552fd1db2a8c3b123fae3a1ec';
assert.equal(hashFile(path.join(project,'ProjectSettings/ProjectVersion.txt')),protectedVersion);
const preimages={'Packages/manifest.json':'5e9e9601dc2749a734a4e8f9bebfca0a3b12a8e6842784c5bf0575e0e26d15e1','Packages/packages-lock.json':'2e64daa498edb8d35f9773c45b069a853d71d3364f3d48b6e13c60a8b1f0edf6'};
const edits=Object.entries(preimages).map(([rel,digest])=>{
 const file=path.join(project,rel),before=fs.readFileSync(file),text=before.toString('utf8'),json=JSON.parse(text);
 assert.equal(hash(before),digest,'Preimage drift: '+rel);assert(!Object.hasOwn(json.dependencies,identity.name));
 const value=rel.endsWith('/manifest.json')?ref:{version:ref,depth:0,source:'local',dependencies:{}};
 const newline=text.includes('\r\n')?'\r\n':'\n';
 const entry=JSON.stringify(value,null,2).replaceAll('\n',newline+'    ');
 const insert='    '+JSON.stringify(identity.name)+': '+entry+','+newline;
 let offset=-1;
 const after=text.replace(/("dependencies"\s*:\s*\{)(\r?\n)/,(match,a,b,index)=>{offset=index+a.length+b.length;return a+b+insert;});
 assert(offset>=0);assert.equal(after.slice(0,offset)+after.slice(offset+insert.length),text,'Unrelated JSON bytes changed');
 const parsed=JSON.parse(after);assert.deepEqual(parsed.dependencies[identity.name],value);delete parsed.dependencies[identity.name];assert.deepEqual(parsed,json);
 return {rel,file,before,after:Buffer.from(after,'utf8')};
});
const baseline={head:git('rev-parse','HEAD').toString().trim(),index:git('write-tree').toString().trim(),status:hash(git('status','--porcelain=v1','-z','--untracked-files=all'))};
if(mode==='--preflight'){console.log(JSON.stringify({state:'PREFLIGHT_PASS',project:'<external-test-root>/CodedbTest_4',candidate:commit,files:files.length,reference:ref,preimages:Object.entries(preimages),version_sha256:protectedVersion,consumer_mutations:0}));process.exit(0);}
fs.mkdirSync(receiptRoot);
const result={state:'RUNNING',candidate:commit,project:'<external-test-root>/CodedbTest_4',destination:'<external-test-root>/Packages/8f8971d-v03-watch-handoff/com.rice.ai-codedb',reference:ref,zip_sha256:expectedZip,package_tree:frozen.package_tree,closed_editor_evidence:'Current human confirmation: project created and closed',steps:[]};
const save=()=>fs.writeFileSync(path.join(receiptRoot,'receipt.json'),JSON.stringify(result,null,2));
const step=s=>{result.steps.push(s);save();};save();
try{
 for(const edit of edits){const backup=path.join(receiptRoot,'preimages',edit.rel);fs.mkdirSync(path.dirname(backup),{recursive:true});fs.writeFileSync(backup,edit.before,{flag:'wx'});}step('two_exact_preimages_saved');
 cleanBaseline();for(const edit of edits)assert(fs.readFileSync(edit.file).equals(edit.before),'Concurrent project change');
 fs.mkdirSync(destination,{recursive:true});step('candidate_directory_created');
 for(const file of files){const target=path.join(destination,file.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(source,file.path),target,fs.constants.COPYFILE_EXCL);assert.equal(hashFile(target),file.sha256);}
 assert.deepEqual(inventory(destination),files);step('674_copied_file_hashes_verified');
 cleanBaseline();for(const edit of edits)assert(fs.readFileSync(edit.file).equals(edit.before),'Concurrent project change');
 for(const edit of edits){step('write_pending:'+edit.rel);fs.writeFileSync(edit.file,edit.after);assert(fs.readFileSync(edit.file).equals(edit.after));const parsed=JSON.parse(fs.readFileSync(edit.file));const actual=edit.rel.endsWith('/manifest.json')?parsed.dependencies[identity.name]:parsed.dependencies[identity.name].version;assert.equal(actual,ref);assert.equal(fs.realpathSync(path.resolve(path.dirname(edit.file),actual.slice(5))),fs.realpathSync(destination));step('write_verified:'+edit.rel);}
 assert.equal(hashFile(path.join(project,'ProjectSettings/ProjectVersion.txt')),protectedVersion);cleanBaseline();
 assert.deepEqual(inventory(source),files);assert.deepEqual(inventory(destination),files);assert.equal(hashFile(zip),expectedZip);
 assert.equal(git('rev-parse','HEAD').toString().trim(),baseline.head);assert.equal(git('write-tree').toString().trim(),baseline.index);assert.equal(hash(git('status','--porcelain=v1','-z','--untracked-files=all')),baseline.status);
 result.state='DELIVERY_PASS';result.file_count=files.length;result.protected_version_sha256=protectedVersion;result.references=edits.map(e=>({path:e.rel,before_sha256:hash(e.before),after_sha256:hash(e.after),unrelated_bytes_preserved:true}));result.source_head_index_status_unchanged=true;result.runtime_registration_absent=true;result.unity=0;result.install=0;result.mcp=0;
 fs.writeFileSync(path.join(receiptRoot,'file-manifest.json'),JSON.stringify({commit,files},null,2));save();console.log(JSON.stringify(result,null,2));
}catch(error){result.state='DELIVERY_FAILED';result.error=String(error.message).replaceAll(root,'<worktree-root>').replaceAll(test,'<external-test-root>');save();throw error;}
