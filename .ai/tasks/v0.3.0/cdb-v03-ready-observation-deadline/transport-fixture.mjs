import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';

const task=path.dirname(fileURLToPath(import.meta.url));
const repo=path.resolve(task,'../../../..');
const run=path.resolve(process.argv[2]);
const f2=process.argv[3]==='--f2';
const prefix=path.join(repo,'.artifacts/tests/cdb-v03-ready-observation-deadline')+path.sep;
assert.ok(run.startsWith(prefix),'Output containment');
for(let p=run;;p=path.dirname(p)) {
  if(fs.existsSync(p)) assert.equal(fs.lstatSync(p).isSymbolicLink(),false,'No redirected ancestors');
  if(path.dirname(p)===p)break;
}
assert.equal(fs.existsSync(run),false,'Preserve previous evidence');
fs.mkdirSync(path.join(run,'tmp'),{recursive:true});
fs.mkdirSync(path.join(run,'localappdata'));
process.env.TEMP=path.join(run,'tmp');process.env.TMP=process.env.TEMP;
process.env.LOCALAPPDATA=path.join(run,'localappdata');
const helperPath=path.join(repo,'com.rice.ai-codedb/Tests~/test-codedb-project-supervisor.mjs');
const source=fs.readFileSync(helperPath,'utf8');
// Reuse only predecessor fixture construction/process helpers. Production
// Supervisor is spawned unchanged. No product implementation is extracted.
const header=source.slice(source.indexOf('import assert'),source.indexOf('// Selected watch-manager'));
const service=source.slice(source.indexOf('function queryServiceFixture('),source.indexOf('// S42:'));
let helpers=source.slice(source.indexOf('const supervisorScript ='),source.indexOf('async function verifyHappyPath('));
helpers=helpers.replaceAll('import.meta.url',JSON.stringify(pathToFileURL(helperPath).href));
const moduleText=header+'\n'+service+'\n'+helpers+'\nexport {createFixture,TARGET,projectIdentity,json,write,hashFile,runSupervisor,startCoordinator,stopFixtureCoordinator};\n';
const helperCopy=path.join(run,'fixture-helpers.mjs');fs.writeFileSync(helperCopy,moduleText);
const h=await import(pathToFileURL(helperCopy));
const fixture=h.createFixture(h.TARGET);
assert.ok(fixture.root.startsWith(process.env.TEMP+path.sep));
const startedAt=Date.now();let state;
const receipt={evidence:f2?'ASSEMBLED_F2_LIFECYCLE_ISOLATED':'ASSEMBLED_TRANSPORT_ISOLATED',helper_source:helperPath,
  helper_sha256:h.hashFile(helperPath),supervisor_sha256:h.hashFile(path.join(repo,'com.rice.ai-codedb/Tools~/codedb-project-supervisor.mjs')),
  classifier_sha256:h.hashFile(path.join(repo,'com.rice.ai-codedb/Tools~/codedb-integration-control.ps1')),
  fixture_root:fixture.root,node:{path:process.execPath,sha256:h.hashFile(process.execPath)},unity:0,real_provider:0};
try {
  let adapter=fs.readFileSync(path.join(repo,'.ai/tasks/v0.3.0/cdb-v03-bound-observation-cache/assembled-classifier.ps1'),'utf8');
  adapter=adapter.replace("if ($Action -cne 'ObserveIntegration')",`if ($Action -ceq 'UninstallPreflight') {
  $delay=[int](Get-Content -LiteralPath (Join-Path $ProjectRoot 'classifier-delay.txt') -Raw)
  Start-Sleep -Milliseconds $delay
  Write-Output '[REMOVAL_PREFLIGHT] UNAVAILABLE'
  return
}
if ($Action -cne 'ObserveIntegration')`);
  adapter=adapter.replace(". $facts.classifier_source",`[IO.File]::AppendAllText((Join-Path $ProjectRoot 'classifier-count.txt'), ('start'+[Environment]::NewLine))
$delay=[int](Get-Content -LiteralPath (Join-Path $ProjectRoot 'classifier-delay.txt') -Raw)
if($delay -gt 0){Start-Sleep -Milliseconds $delay}
. $facts.classifier_source`);
  if(f2){
    adapter=adapter.replace("  $delay=[int](Get-Content -LiteralPath (Join-Path $ProjectRoot 'classifier-delay.txt') -Raw)",
      "  [IO.File]::AppendAllText((Join-Path $ProjectRoot 'f2-stages.txt'), ('preflight-start '+[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()+[Environment]::NewLine))\n  $delay=[int](Get-Content -LiteralPath (Join-Path $ProjectRoot 'preflight-delay.txt') -Raw)");
    adapter=adapter.replace("  Write-Output '[REMOVAL_PREFLIGHT] UNAVAILABLE'", "  [IO.File]::AppendAllText((Join-Path $ProjectRoot 'f2-stages.txt'), ('preflight-end '+[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()+[Environment]::NewLine))\n  Write-Output '[REMOVAL_PREFLIGHT] UNAVAILABLE'");
    adapter=adapter.replace("$delay=[int](Get-Content -LiteralPath (Join-Path $ProjectRoot 'classifier-delay.txt') -Raw)",
      "[IO.File]::AppendAllText((Join-Path $ProjectRoot 'f2-stages.txt'), ('observation-start '+[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()+[Environment]::NewLine))\n$delay=[int](Get-Content -LiteralPath (Join-Path $ProjectRoot 'classifier-delay.txt') -Raw)");
    h.write(path.join(fixture.root,'preflight-delay.txt'),'0');
  }
  fs.writeFileSync(fixture.materializerScript,adapter);
  const facts={classifier_source:path.join(repo,'com.rice.ai-codedb/Tools~/codedb-integration-control.ps1'),
    project_identity:h.projectIdentity(fixture.root),instance_id:fixture.instanceId,activation_epoch:fixture.activationEpoch,
    generation_id:h.TARGET.generationId,package_version:h.TARGET.packageVersion,runtime_contract_sha256:fixture.contractSha256};
  h.json(path.join(fixture.root,'assembled-facts.json'),facts);
  h.write(path.join(fixture.root,'assembled-mode.txt'),'normal');
  h.write(path.join(fixture.root,'classifier-delay.txt'),'0');
  const independent=await h.runSupervisor(fixture,'observe');
  assert.equal(independent.status,0,independent.stderr);
  await h.startCoordinator(fixture);
  const fixtureIdentity=f2?['--lifecycle-id',fixture.lifecycleId,'--supervisor-id','unity-bridge']:[];
  const started=await h.runSupervisor(fixture,'start',{},!f2,fixtureIdentity);assert.equal(started.status,0,started.stderr);
  state=JSON.parse(fs.readFileSync(path.join(fixture.runtime,'supervisor-state.json')));
  const inputPath=path.join(run,'transport-input.json');
  h.json(inputPath,{project_root:fixture.root,package_root:fixture.packageRoot,coordinator_state:fixture.coordinatorStatePath,
    state,selection_path:fixture.selectionPath,independent_stdout:independent.stdout});
  h.json(path.join(run,'producer-input.json'),receipt);
  const ps=process.env.CODEDB_ASSEMBLED_PWSH;
  assert.ok(ps && fs.existsSync(ps),'Existing PowerShell7 host required');
  const child=spawn(ps,['-NoProfile','-File',path.join(task,'transport-host.ps1'),'-RunRoot',run,'-PacketFile',inputPath,...(f2?['-F2']:[])],
    {cwd:repo,windowsHide:true,env:{...process.env,CODEDB_ASSEMBLED_PROJECT:fixture.root},stdio:['ignore','pipe','pipe']});
  let output='',error='';child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>error+=c);
  const timer=setTimeout(()=>child.kill(),170000);
  const code=await new Promise(resolve=>child.once('close',resolve));clearTimeout(timer);
  fs.writeFileSync(path.join(run,'host.log'),output+'\n'+error);
  assert.equal(code,0,output+'\n'+error);
  const consumer=JSON.parse(fs.readFileSync(path.join(run,'consumer-result.json')));
  assert.equal(consumer.status,'PASS');assert.ok(Date.now()-startedAt<180000);
  h.json(path.join(run,'result.json'),{...receipt,status:'PASS',elapsed_ms:Date.now()-startedAt,
    consumer_result_sha256:h.hashFile(path.join(run,'consumer-result.json'))});
  console.log(JSON.stringify(consumer));
} catch(error) {
  h.json(path.join(run,'failure.json'),{...receipt,status:'FAIL',error:String(error),stack:error.stack,elapsed_ms:Date.now()-startedAt});
  throw error;
} finally {
  if(state) {const stopped=await h.runSupervisor(fixture,'stop',{},!f2,
    f2?['--lifecycle-id',fixture.lifecycleId,'--supervisor-id','unity-bridge']:[]);assert.equal(stopped.status,0,stopped.stderr);}
  await h.stopFixtureCoordinator(fixture);
}
