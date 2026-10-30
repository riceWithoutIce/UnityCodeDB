import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
const repo=process.cwd();
const commit='eebb46c3b1ed2094b44d3e4e59eae2197b7b3b64';
const task='.ai/tasks/v0.3.0/cdb-v03-bound-observation-cache';
const output=path.join(repo,'.artifacts/x/eebb46c-bound-observation');
const pkg=path.join(output,'review/com.rice.ai-codedb');
const hosts=path.join(output,'hosts');
const run=path.join(repo,'.artifacts/tests/eebb46c');
assert.equal(fs.existsSync(run),false);assert.equal(fs.existsSync(hosts),false);
fs.mkdirSync(hosts);fs.mkdirSync(run,{recursive:true});
for(const d of ['t','l'])fs.mkdirSync(path.join(run,d));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const hashFile=p=>hash(fs.readFileSync(p));
const json=(p,o)=>fs.writeFileSync(p,JSON.stringify(o,null,2));
const readCommit=p=>execFileSync('git',['show',`${commit}:${p}`],{maxBuffer:16*1024*1024});
const rewrites=[];
const replace=(text,from,to,label)=>{assert.ok(text.includes(from),`Anchor missing ${label}`);rewrites.push({label,from,to});return text.replace(from,to);};
const psQuote=s=>"'"+s.replaceAll("'","''")+"'";
const jsQuote=s=>JSON.stringify(s);
const inventory=()=>{
 const entries=[];
 const walk=(dir,prefix)=>{for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const p=path.join(dir,e.name);if(e.isDirectory())walk(p,prefix+e.name+'/');else entries.push({path:prefix+e.name,sha256:hashFile(p),bytes:fs.statSync(p).size});}};
 walk(pkg,'com.rice.ai-codedb/');return entries;
};
const before=inventory();json(path.join(run,'extraction-before.json'),before);
const zip=path.join(output,'com.rice.ai-codedb.zip');const zipBefore=hashFile(zip);
const producer=JSON.parse(fs.readFileSync(path.join(repo,'.artifacts/tests/bound-observation-publication-check-01/producer-input.json'),'utf8').replace(/^\uFEFF/,''));
for(const tool of [producer.node,producer.powershell])assert.equal(hashFile(tool.path),tool.sha256,'Pinned runtime drift');
const hostSources=[];
for(const name of ['assembled-classifier.ps1','assembled-consumer.cs','assembled-unity-boundary.cs','assembled-host.ps1']){
 const raw=readCommit(task+'/'+name);fs.writeFileSync(path.join(hosts,'commit-'+name),raw);
 let text=raw.toString('utf8');
 if(name==='assembled-host.ps1'){
  text=replace(text,"$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))",`$repo=${psQuote(repo)}`,'host repository evidence authority');
  text=replace(text,"(Join-Path $repo 'com.rice.ai-codedb/Editor')",psQuote(path.join(pkg,'Editor')),'exact extracted Editor sources');
 }
 fs.writeFileSync(path.join(hosts,name),text);
 hostSources.push({name,commit_sha256:hash(raw),adapter_sha256:hashFile(path.join(hosts,name))});
}
let harness=fs.readFileSync(path.join(pkg,'Tests~/test-codedb-project-supervisor.mjs'),'utf8');
harness=replace(harness,`const supervisorScript = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "Tools~",
  "codedb-project-supervisor.mjs");`,`const supervisorScript = ${jsQuote(path.join(pkg,'Tools~/codedb-project-supervisor.mjs'))};`,'exact extracted Node dispatch');
harness=replace(harness,'const reviewedPackageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");',`const reviewedPackageRoot = ${jsQuote(pkg)};`,'exact extracted manifest authority');
harness=replace(harness,'    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");',`    const repo = ${jsQuote(repo)};`,'assembled evidence repository');
harness=replace(harness,'    const task = path.join(repo, ".ai/tasks/v0.3.0/cdb-v03-bound-observation-cache");',`    const task = ${jsQuote(hosts)};`,'commit-derived task host authority');
harness=replace(harness,'classifier_source: path.join(repo, "com.rice.ai-codedb/Tools~/codedb-integration-control.ps1")',`classifier_source: ${jsQuote(path.join(pkg,'Tools~/codedb-integration-control.ps1'))}`,'exact extracted PS classifier');
fs.writeFileSync(path.join(hosts,'artifact-harness.mjs'),harness);
const compilePath='.ai/tasks/v0.3.0/cdb-v0.3-install-quarantine-admission/compile-handoff-manager.ps1';
let compiler=readCommit(compilePath).toString('utf8');
compiler=replace(compiler,"$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))",`$repo = ${psQuote(repo)}`,'static evidence repository');
compiler=replace(compiler,"$package = Join-Path $repo 'com.rice.ai-codedb'",`$package = ${psQuote(pkg)}`,'static exact extracted Package');
compiler=replace(compiler,"$boundary = Join-Path $repo '.artifacts/tests/candidate-handoff'",`$boundary = ${psQuote(run)}`,'static output evidence authority');
fs.writeFileSync(path.join(hosts,'compile-artifact.ps1'),compiler);
json(path.join(run,'relocation-input.json'),{commit,zip_sha256:zipBefore,package_root:pkg,host_root:hosts,evidence_root:run,
 hostSources,rewrites,harness_original_sha256:hashFile(path.join(pkg,'Tests~/test-codedb-project-supervisor.mjs')),
 harness_adapter_sha256:hashFile(path.join(hosts,'artifact-harness.mjs')),compiler_source_sha256:hash(readCommit(compilePath)),
 compiler_adapter_sha256:hashFile(path.join(hosts,'compile-artifact.ps1')),production_mutation:'none',assertion_changes:'none'});
const env={...process.env,TEMP:path.join(run,'t'),TMP:path.join(run,'t'),LOCALAPPDATA:path.join(run,'l'),
 RICE_CODEDB_SUPERVISOR_TEST_FILTER:'bound-observation-assembled',CODEDB_ASSEMBLED_RUN:run,CODEDB_ASSEMBLED_PWSH:producer.powershell.path};
let result;
try{
 const c=spawnSync(producer.powershell.path,['-NoProfile','-File',path.join(hosts,'compile-artifact.ps1'),
 '-ReferenceManifest',path.join(repo,'.artifacts/tests/candidate-handoff/manager-compile-01/manifest.json'),
 '-DefinesResponse',path.join(repo,'.artifacts/tests/candidate-handoff/manager-compile-01/editor.rsp'),'-RunRoot',path.join(run,'static')],
 {cwd:repo,windowsHide:true,env,encoding:'utf8',timeout:180000});
 fs.writeFileSync(path.join(run,'static-host.log'),(c.stdout??'')+'\n'+(c.stderr??''));assert.equal(c.status,0,c.stdout+c.stderr);
 const a=spawnSync(producer.node.path,[path.join(hosts,'artifact-harness.mjs')],{cwd:repo,windowsHide:true,env,encoding:'utf8',timeout:180000});
 fs.writeFileSync(path.join(run,'assembled-host.log'),(a.stdout??'')+'\n'+(a.stderr??''));assert.equal(a.status,0,a.stdout+a.stderr);
 const consumer=JSON.parse(fs.readFileSync(path.join(run,'consumer-result.json'),'utf8'));
 assert.equal(consumer.status,'PASS');assert.equal(consumer.checks.length,61);
 result={status:'PASS',commit,zip_sha256:zipBefore,zip_entries:before.length,assembled_checks:consumer.checks.length,
 evidence:'EXACT_ARTIFACT_ASSEMBLED_ISOLATED',static_compile:'PASS',production_mutation:'none',unity:0,real_provider:0};
}catch(error){result={status:'FAIL',error:String(error),stack:error.stack,commit,zip_sha256:zipBefore};throw error;}
finally{
 const after=inventory();json(path.join(run,'extraction-after.json'),after);
 const same=JSON.stringify(before)===JSON.stringify(after)&&hashFile(zip)===zipBefore;
 json(path.join(run,'artifact-verification.json'),{...result,zip_and_extraction_unchanged:same});
 assert.ok(same,'Artifact bytes changed');
}
console.log(JSON.stringify(result));
