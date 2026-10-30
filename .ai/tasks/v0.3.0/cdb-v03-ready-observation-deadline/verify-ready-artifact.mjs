import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const task=path.dirname(fileURLToPath(import.meta.url));
const repo=path.resolve(task,'../../../..');
const commit='3beb2c7ff35ce2159273a5f795b6f2e54ff427fb';
const output=path.join(repo,'.artifacts/x/3beb2c7-ready-observation');
const pkg=path.join(output,'review/com.rice.ai-codedb');
const stage=path.join(output,'package/com.rice.ai-codedb');
const evidence=path.join(output,'artifact-evidence');
assert.equal(fs.existsSync(evidence),false,'Preserve first evidence');
for(let p=output;;p=path.dirname(p)){
  if(fs.existsSync(p))assert.equal(fs.lstatSync(p).isSymbolicLink(),false,'No redirected output ancestors');
  if(path.dirname(p)===p)break;
}
fs.mkdirSync(evidence);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const hash=p=>sha(fs.readFileSync(p));
const json=(p,o)=>fs.writeFileSync(p,JSON.stringify(o,null,2));
const show=p=>execFileSync('git',['show',`${commit}:${p}`],{cwd:repo,maxBuffer:32*1024*1024});
function inventory(root){
  const result=[];
  const walk=(dir)=>{for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    assert.equal(e.isSymbolicLink(),false);const p=path.join(dir,e.name);
    if(e.isDirectory())walk(p);else result.push({path:path.relative(root,p).replaceAll('\\','/'),sha256:hash(p),bytes:fs.statSync(p).size});
  }};walk(root);return result.sort((a,b)=>a.path.localeCompare(b.path));
}
const before=inventory(pkg);const stageBefore=inventory(stage);
const zip=path.join(output,'com.rice.ai-codedb.zip');const zipHash=hash(zip);
json(path.join(evidence,'entries-before.json'),before);
assert.deepEqual(before,stageBefore,'Commit stage / exact extraction bytes');
const gitPaths=execFileSync('git',['ls-tree','-r','--name-only',commit,'--','com.rice.ai-codedb'],{cwd:repo,encoding:'utf8'}).trim().split('\n');
assert.equal(gitPaths.length,before.length);
for(const entry of before)assert.equal(sha(show('com.rice.ai-codedb/'+entry.path)),entry.sha256,'Exact commit byte '+entry.path);
json(path.join(evidence,'commit-byte-closure.json'),{status:'PASS',commit,files:before.length,zip_sha256:zipHash});
const prior=JSON.parse(fs.readFileSync(path.join(repo,'.artifacts/tests/cdb-v03-ready-observation-deadline/transport-03/producer-input.json'),'utf8').replace(/^\uFEFF/,''));
const compilePrior=JSON.parse(fs.readFileSync(path.join(repo,'.artifacts/tests/cdb-v03-ready-observation-deadline/transport-03/consumer-input.json'),'utf8').replace(/^\uFEFF/,''));
assert.equal(hash(process.execPath),prior.node.sha256,'Pinned Node');
const ps=compilePrior.host.path;assert.equal(hash(ps),compilePrior.host.sha256,'Pinned PS host');
for(const t of [...compilePrior.tools,...compilePrior.references])assert.equal(hash(t.path),t.sha256,'Pinned compiler/reference');
const ready='.ai/tasks/v0.3.0/cdb-v03-ready-observation-deadline';
const predecessor='.ai/tasks/v0.3.0/cdb-v03-bound-observation-cache';
const relocated=[];
const quote=s=>"'"+s.replaceAll("'","''")+"'";
const js=s=>JSON.stringify(s);
function replace(text,from,to,label){assert.ok(text.includes(from),'Relocation anchor '+label);relocated.push({label,from,to});return text.replaceAll(from,to);}
function fromCommit(relative,dest){const b=show(relative);fs.writeFileSync(dest,b);return b.toString('utf8');}
async function executeScenario(name,f2){
  const hosts=path.join(evidence,name+'-hosts');fs.mkdirSync(hosts);
  const run=path.join(repo,'.artifacts/tests/cdb-v03-ready-observation-deadline/artifact-3beb2c7-'+name);
  assert.equal(fs.existsSync(run),false,'No rerun/overwrite');
  const hostInputs=[];
  for(const n of ['assembled-unity-boundary.cs','f2-unity-boundary.cs','transport-consumer.cs','f2-consumer.cs']){
    const dest=path.join(hosts,n);const original=show(ready+'/'+n);fs.writeFileSync(dest,original);
    hostInputs.push({path:ready+'/'+n,sha256:sha(original)});
  }
  fs.writeFileSync(path.join(hosts,'assembled-classifier.ps1'),show(predecessor+'/assembled-classifier.ps1'));
  // Existing committed host responsibility is compilation/invocation only.
  // Transport uses the existing AssembledConsumer host; F2 uses F2Consumer.
  const hostSource=f2?ready+'/transport-host.ps1':predecessor+'/assembled-host.ps1';
  let host=show(hostSource).toString('utf8');
  host=replace(host,"$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))",'$repo='+quote(repo),name+' host evidence root');
  host=replace(host,"(Join-Path $repo 'com.rice.ai-codedb/Editor')",quote(path.join(pkg,'Editor')),name+' exact extracted Editor');
  if(!f2)host=replace(host,"(Join-Path $PSScriptRoot 'assembled-consumer.cs')",quote(path.join(hosts,'transport-consumer.cs')),'transport consumer input path');
  fs.writeFileSync(path.join(hosts,'transport-host.ps1'),host);
  let fixture=show(ready+'/transport-fixture.mjs').toString('utf8');
  fixture=replace(fixture,"const repo=path.resolve(task,'../../../..');",'const repo='+js(repo)+';',name+' fixture evidence root');
  fixture=replace(fixture,"path.join(repo,'com.rice.ai-codedb/Tests~/test-codedb-project-supervisor.mjs')",js(path.join(pkg,'Tests~/test-codedb-project-supervisor.mjs')),name+' exact fixture helper path');
  fixture=replace(fixture,"path.join(repo,'com.rice.ai-codedb/Tools~/codedb-project-supervisor.mjs')",js(path.join(pkg,'Tools~/codedb-project-supervisor.mjs')),name+' exact Node receipt path');
  fixture=replace(fixture,"path.join(repo,'com.rice.ai-codedb/Tools~/codedb-integration-control.ps1')",js(path.join(pkg,'Tools~/codedb-integration-control.ps1')),name+' exact classifier root');
  fixture=replace(fixture,"path.join(repo,'.ai/tasks/v0.3.0/cdb-v03-bound-observation-cache/assembled-classifier.ps1')",js(path.join(hosts,'assembled-classifier.ps1')),name+' commit classifier adapter input');
  const script=path.join(hosts,'artifact-fixture.mjs');fs.writeFileSync(script,fixture);
  json(path.join(hosts,'input-provenance.json'),{commit,pkg,run,host_source:hostSource,host_original_sha256:sha(show(hostSource)),host_relocated_sha256:sha(Buffer.from(host)),
    fixture_source:ready+'/transport-fixture.mjs',fixture_original_sha256:sha(show(ready+'/transport-fixture.mjs')),fixture_relocated_sha256:hash(script),hostInputs,
    assertions:'unchanged',production:'exact ZIP extraction; no worktree production source'});
  const args=[script,run,...(f2?['--f2']:[])];
  const child=spawn(process.execPath,args,{cwd:repo,windowsHide:true,env:{...process.env,CODEDB_ASSEMBLED_PWSH:ps},stdio:['ignore','pipe','pipe']});
  let out='',err='';child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b);
  const timer=setTimeout(()=>child.kill(),180000);const code=await new Promise(resolve=>child.once('close',resolve));clearTimeout(timer);
  fs.writeFileSync(path.join(evidence,name+'.log'),out+'\n'+err);
  assert.equal(code,0,out+'\n'+err);
  const result=JSON.parse(fs.readFileSync(path.join(run,'consumer-result.json'),'utf8'));
  assert.equal(result.status,'PASS');assert.ok(result.checks.length>=(f2?6:77));
  const sources=JSON.parse(fs.readFileSync(path.join(run,'consumer-input.json'),'utf8').replace(/^\uFEFF/,''));
  for(const input of sources.sources.filter(s=>s.path.includes(`${path.sep}Editor${path.sep}`))) {
    assert.ok(input.path.startsWith(pkg+path.sep),'C# uses extracted Editor');assert.equal(hash(input.path),input.sha256);
  }
  const producer=JSON.parse(fs.readFileSync(path.join(run,'producer-input.json'),'utf8'));
  assert.equal(producer.supervisor_sha256,hash(path.join(pkg,'Tools~/codedb-project-supervisor.mjs')));
  assert.equal(producer.classifier_sha256,hash(path.join(pkg,'Tools~/codedb-integration-control.ps1')));
  console.log(name+' PASS checks='+result.checks.length);
  return {name,status:'PASS',checks:result.checks.length,run,consumer_sha256:hash(path.join(run,'consumer-result.json')),timings:result.timings??null};
}
let result;
try {
  const transport=await executeScenario('transport',false);
  const f2=await executeScenario('f2',true);
  const manifest=JSON.parse(fs.readFileSync(path.join(pkg,'Payload~/payload-manifest.json'),'utf8'));
  const metadata=JSON.parse(fs.readFileSync(path.join(pkg,'package.json'),'utf8'));
  result={status:'PASS',evidence:'EXACT_ARTIFACT_TRANSPORT_AND_LIFECYCLE_ISOLATED',commit,zip_sha256:zipHash,file_count:before.length,
    package_version:metadata.version,generation_id:manifest.generation_id,runtime_contract_sha256:hash(path.join(pkg,'Payload~/payload-manifest.json')),
    scenarios:[transport,f2],unity:0,nunit:0,real_provider:0,consumer_rw:0,not_run:'Unity/Play/reopen/Test8/MCP/real Provider/delivery/release'};
} catch(error){result={status:'FAIL',commit,zip_sha256:zipHash,error:String(error),stack:error.stack};throw error;}
finally{
  const after=inventory(pkg);const unchanged=JSON.stringify(after)===JSON.stringify(before)&&hash(zip)===zipHash;
  json(path.join(evidence,'entries-after.json'),after);json(path.join(evidence,'relocations.json'),relocated);
  json(path.join(evidence,'artifact-result.json'),{...result,zip_and_entries_unchanged:unchanged});
  assert.ok(unchanged,'Artifact mutation');
}
console.log(JSON.stringify(result));
