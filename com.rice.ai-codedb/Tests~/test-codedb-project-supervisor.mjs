#!/usr/bin/env node

// Narrow Supervisor contract harness. Every process and filesystem mutation is
// isolated to a temporary synthetic Unity project.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Selected watch-manager child context; product spawn intercepted, consumer functions only.
if (process.argv[2] === "--watch-manager-context-fixture") {
  const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const sourceRoot=path.join(repo,"com.rice.ai-codedb");
const sources={supervisor:path.join(sourceRoot,'Tools~/codedb-project-supervisor.mjs'),
 common:path.join(sourceRoot,'Payload~/Generations/poc.44/scripts/codedb-project-common.ps1'),
 watch:path.join(sourceRoot,'Payload~/Generations/poc.44/scripts/manage-codedb-project-watch.ps1')};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const source=fs.readFileSync(sources.supervisor,'utf8');

const run=path.resolve(process.argv[3]);
assert.ok(run.startsWith(path.join(repo,'.artifacts/tests/s42-instance-context')+path.sep));
for(let p=path.dirname(run);;p=path.dirname(p)){
 if(fs.existsSync(p))assert.equal(fs.lstatSync(p).isSymbolicLink(),false);
 if(path.dirname(p)===p)break;
}
assert.equal(fs.existsSync(run),false);fs.mkdirSync(run,{recursive:true});
const project=path.join(run,'project');
const instance=path.join(project,'AIWork/.runtime/codedb/instances','a'.repeat(32));
const foreign=path.join(project,'AIWork/.runtime/codedb/instances','b'.repeat(32));
const leaseRoot=path.join(instance,'watch/lifecycle/editor-leases');
fs.mkdirSync(leaseRoot,{recursive:true});fs.mkdirSync(foreign,{recursive:true});
const projectIdentity='sha256:'+hash(project.replaceAll('\\','/').toLowerCase());
const stamp=new Date().toISOString();
fs.writeFileSync(path.join(leaseRoot,'fixture-session.json'),JSON.stringify({schema_version:1,managed_by:'com.rice.ai-codedb',
 session_id:'fixture-session',editor_pid:12345,process_start_ticks:'123456789',project_root:project,project_identity:projectIdentity,
 created_at_utc:stamp,heartbeat_at_utc:stamp}));
const extract=name=>{const lines=source.split(/\r?\n/);const start=lines.findIndex(l=>new RegExp(`^(?:async )?function ${name}\\(`).test(l));
 const end=lines.findIndex((l,i)=>i>start&&/^(?:async )?function |^await main\(/.test(l));assert.ok(start>=0&&end>start,name);return lines.slice(start,end).join('\n');};
const cases=[];
for(const [name,inheritedInstance] of [['absent',null],['matching',instance],['foreign',foreign],['wrong-unity',foreign],['no-valid-lease',null]]){
 let captured;let admissionCount=0,captureCount=0;
 // Deliberately controlled environment: no host environment secrets enter VM or output.
 const env={RICE_CODEDB_UNITY_ROOT:name==='wrong-unity'?path.join(run,'unrelated-project'):project,FIXTURE_UNRELATED:'preserve'};
 if(inheritedInstance)env.RICE_CODEDB_INSTANCE_ROOT=inheritedInstance;
 const parentBefore={...env};
 const sandbox={process:{platform:'win32',env},setTimeout,clearTimeout,
  prepareOperationChildEvidence:async()=>{admissionCount++;},queueChildEvidenceCapture:()=>{captureCount++;},
  spawn:(command,args,options)=>{
   assert.equal(command,'powershell.exe');assert.ok(args.includes('Stop'));
   assert.equal(options.cwd,project);assert.equal(options.windowsHide,true);
   assert.equal(args[args.indexOf('-ExpectedLifecycleId')+1],'fixture-lifecycle');
   captured={...options.env};
   const child=new EventEmitter();child.pid=999;child.stdout=new EventEmitter();child.stderr=new EventEmitter();
   child.kill=()=>{throw Error('FIXTURE_KILL_FORBIDDEN');};setImmediate(()=>child.emit('close',0,null));return child;
  }};
 sandbox.operationChildCloseRecorder=()=>null;
 const api=vm.runInNewContext(extract('runWatchManager')+'\n'+extract('runChild')+'\n({runWatchManager})',sandbox);
 const result=await api.runWatchManager({root:project,selectedInstance:{instanceRoot:instance},watchManager:'synthetic-watch.ps1'},
  'Stop',{expected_lifecycle_id:'fixture-lifecycle'},{});
 assert.equal(result.code,0);assert.equal(admissionCount,1);assert.equal(captureCount,1);
 assert.equal(captured.RICE_CODEDB_INSTANCE_ROOT,instance);
 assert.equal(captured.RICE_CODEDB_UNITY_ROOT,project);
 assert.deepEqual(env,parentBefore,'Parent environment must remain unchanged');
 assert.equal(captured.FIXTURE_UNRELATED,'preserve');
 cases.push({name,capturedEnvironment:captured});
}
const input=path.join(run,'input.json');
fs.writeFileSync(input,JSON.stringify({project,selectedInstance:instance,projectIdentity,sources,cases}));
const probe=String.raw`param([string]$InputFile)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$fixture=Get-Content -LiteralPath $InputFile -Raw | ConvertFrom-Json
function Import-FixtureFunction([string]$Source,[string]$Name) {
 $tokens=$null;$errors=$null
 $ast=[System.Management.Automation.Language.Parser]::ParseFile($Source,[ref]$tokens,[ref]$errors)
 if($errors.Count -gt 0){throw 'SOURCE_PARSE_FAILED'}
 $nodes=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $Name},$true))
 if($nodes.Count -ne 1){throw 'FUNCTION_EXTRACTION_FAILED'}
 return $nodes[0].Extent.Text
}
# Only function definitions are evaluated. A fixture file supplies PSScriptRoot;
# no original script entry point/imports run.
$functionFile=Join-Path (Split-Path -Parent $InputFile) 'consumer-functions.ps1'
$definitions=(Import-FixtureFunction $fixture.sources.common 'Get-ProjectCodedbContext')+[Environment]::NewLine+(Import-FixtureFunction $fixture.sources.watch 'Get-ActiveEditorSessionIds')
Set-Content -LiteralPath $functionFile -Value $definitions -Encoding UTF8
. $functionFile
function ConvertTo-CodedbProjectSlug { param([string]$Value) return 'fixture-project' }
function Assert-CodedbPathInside { param([string]$Path,[string]$Root,[string]$Label)
 if(-not $Path.StartsWith($Root+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'FIXTURE_PATH_OUTSIDE_ROOT'} }
function Get-CodedbTextAdapterOutputContract { return [pscustomobject]@{RootRelativePath='adapter/text-index';LogsRelativePath='adapter/text-index/logs';TempRelativePath='adapter/text-index/tmp'} }
function Get-ProcessStartTicks { param([int]$ProcessId)
 if($ProcessId -ne 12345){throw 'UNEXPECTED_SYNTHETIC_PID'};return '123456789' }
$reports=@()
foreach($case in $fixture.cases){
 $env:RICE_CODEDB_UNITY_ROOT=$case.capturedEnvironment.RICE_CODEDB_UNITY_ROOT
 $property=$case.capturedEnvironment.PSObject.Properties['RICE_CODEDB_INSTANCE_ROOT']
 $env:RICE_CODEDB_INSTANCE_ROOT=if($null -eq $property){$null}else{[string]$property.Value}
 $context=Get-ProjectCodedbContext
 $projectIdentity=$fixture.projectIdentity
 $editorLeaseRoot=Join-Path $context.ProviderRoot 'watch/lifecycle/editor-leases'
 $derivedLeaseRoot=$editorLeaseRoot
 if($case.name -eq 'no-valid-lease'){
  Remove-Item -LiteralPath (Join-Path $editorLeaseRoot 'fixture-session.json')
  Set-Content -LiteralPath (Join-Path $editorLeaseRoot 'invalid.json') -Value '{"schema_version":99}' -Encoding UTF8
 }
 $sessions=@(Get-ActiveEditorSessionIds)
 $reports += [pscustomobject]@{name=$case.name;selected_instance_used=[string]::Equals($context.ProviderRoot,$fixture.selectedInstance,[StringComparison]::OrdinalIgnoreCase);lease_root_matches=[string]::Equals($derivedLeaseRoot,(Join-Path $fixture.selectedInstance 'watch/lifecycle/editor-leases'),[StringComparison]::OrdinalIgnoreCase);session_count=$sessions.Count}
}
$reports | ConvertTo-Json -Depth 4 -Compress
`;
const probePath=path.join(run,'consumer-probe.ps1');fs.writeFileSync(probePath,probe);
const stdout=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',probePath,'-InputFile',input],
 {encoding:'utf8',timeout:15000,windowsHide:true,maxBuffer:65536});
const consumer=JSON.parse(stdout.trim());
assert.equal(consumer.length,5);
for(const c of consumer){assert.equal(c.selected_instance_used,true);assert.equal(c.lease_root_matches,true);assert.equal(c.session_count,c.name==='no-valid-lease'?0:1);}
const report={status:'WATCH_MANAGER_CONTEXT_PASS',evidence:'OFFLINE_FUNCTION_BOUNDARY',
 production_child_starts:0,consumer_fixture_powershell_invocations:1,live_process_probes:0,ipc_requests:0,
 selected_instance_only_has_synthetic_lease:true,
 cases:consumer,
 sources:Object.fromEntries(Object.entries(sources).map(([name,p])=>[name,{path:path.relative(repo,p).replaceAll('\\','/'),sha256:hash(fs.readFileSync(p))}])),
 limitations:['Synthetic process-start evidence','Controlled inherited environment, not historical child environment','No live retirement or consumer acceptance established']};
fs.writeFileSync(path.join(run,'result.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({result:path.relative(repo,path.join(run,'result.json')).replaceAll('\\','/'),...report},null,2));

process.exit(0);
}

// Complete synthetic service facts shared by the directly coupled fixtures.
function queryServiceFixture(root, instanceRoot, generationRoot, generationId, provider, lifecycleId) {
  return {
    schema_version: 2, root, generation_id: generationId, lifecycle_id: lifecycleId,
    runtime: path.join(instanceRoot, "watch", "coordinator"),
    provider_executable: provider,
    provider_config: path.join(instanceRoot, "config", "codedb-mcp.watch.toml"),
    provider_state: "ready", desired_state: "enabled", editor_demand: "online", editor_session_count: 1,
    adapter_enabled: true, adapter_state: "watching", adapter_worker_state: "ready",
    adapter_builder: path.join(root, "AIWork/codedb/scripts/build-codedb-project-text-adapter.ps1"),
    adapter_worker: path.join(root, "AIWork/codedb/scripts/run-codedb-project-text-adapter-worker.ps1"),
    generation_adapter_builder: path.join(generationRoot, "scripts/build-codedb-project-text-adapter.ps1"),
    generation_adapter_worker: path.join(generationRoot, "scripts/run-codedb-project-text-adapter-worker.ps1"),
    adapter_manifest: path.join(instanceRoot, "adapter/text-index/manifest.json"), adapter_debounce_ms: 750,
    coordinator_pid: process.pid, provider_pid: process.pid, adapter_worker_pid: process.pid
  };
}

// S42: execute original producer and immutable consumer functions, with only
// manifest admission, IPC and process boundaries controlled. No service starts.
if (process.argv[2] === "--query-readiness-contract-fixture") {
  const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const root = path.resolve(process.argv[3]);
  assert.ok(root.startsWith(path.join(repository, ".artifacts/tests/s42-readiness") + path.sep));
  for (let p = path.dirname(root); ; p = path.dirname(p)) {
    if (fs.existsSync(p)) assert.equal(fs.lstatSync(p).isSymbolicLink(), false);
    if (path.dirname(p) === p) break;
  }
  assert.equal(fs.existsSync(root), false, "Preserve previous evidence");
  fs.mkdirSync(root, {recursive:true});
  const supervisorPath = path.join(repository, "com.rice.ai-codedb/Tools~/codedb-project-supervisor.mjs");
  const workerPath = path.join(repository, "com.rice.ai-codedb/Payload~/Generations/poc.44/wrapper/codedb-project-instance-worker.mjs");
  const supervisorSource = fs.readFileSync(supervisorPath, "utf8");
  const extract = (text, name) => {
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex(line => new RegExp(`^(?:async )?function ${name}\\(`).test(line));
    const end = lines.findIndex((line, i) => i > start && /^(?:async )?function |^await main\(/.test(line));
    assert.ok(start >= 0 && end > start, name);
    return lines.slice(start, end).join("\n");
  };
  const project = path.join(root, "project");
  const packageRoot = path.join(root, "package");
  const runtime = path.join(project, "AIWork/.runtime/codedb/control/contracts/v0.3-control/v2/supervisor");
  const selected = {instanceRoot:path.join(project, "AIWork/.runtime/codedb/instances/selected"),
    generationRoot:path.join(project, "AIWork/.runtime/codedb/host/generations/selected-generation"),
    generationId:"selected-generation",instanceId:"selected-instance",activationEpoch:"epoch",disposition:"current"};
  for (const file of [path.join(packageRoot,"Tools~/materialize-codedb-host-payload.ps1"),
    path.join(selected.instanceRoot,"config/codedb-mcp.toml"),
    path.join(selected.instanceRoot,"config/codedb-mcp.watch.toml"),
    path.join(selected.generationRoot,"coordinator/codedb-watch-coordinator.mjs"),
    path.join(selected.generationRoot,"scripts/manage-codedb-project-watch.ps1")]) {
    fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file,"fixture\n");
  }
  fs.mkdirSync(path.join(packageRoot,"Payload~"), {recursive:true});
  let currentStatus = null;
  let launchResult = {code:0,stdout:"started",stderr:""};
  const launches = [], admissions = [], captures = [], cases = [];
  const names = ["buildContext","buildWatchServiceProfile","resolveOperationalReadiness","publishOperationalReadiness",
    "updateReadiness","coordinatorServiceMismatch","coordinatorProcessMayBeAlive","ensureCoordinator",
    "createCoordinatorFailure","coordinatorReadinessTimeout","sanitizeCoordinatorFailureCategory","pathsEqual",
    "assertReviewedPath","assertNoRedirectedAncestors","assertInside","isPathInside","isFile","isDirectory","realDirectory",
    "buildProjectChildEnvironment",
    "validId","positiveInt","canonicalPipeIdentityPath","hash"];
  const sandbox = {fs,path,crypto,Buffer,START_TIMEOUT_MS:30000,OPERATIONAL_READINESS_SCHEMA_VERSION:1,
    process:{platform:process.platform,execPath:process.execPath,kill:pid=>{if(pid===999999)throw Object.assign(new Error("gone"),{code:"ESRCH"});}},
    COORDINATOR_FAILURE_CATEGORIES:new Set(["NOT_EVALUATED","NONE","LAUNCH_FAILED","NONZERO_EXIT","STARTUP_TIMEOUT","STATUS_UNAVAILABLE","UNKNOWN_FAILURE"]),
    TERMINAL_COORDINATOR_STARTUP_FAILURE_CATEGORIES:new Set(["LAUNCH_FAILED","NONZERO_EXIT","STARTUP_TIMEOUT","UNKNOWN_FAILURE"]),
    readPackageRuntimeContract:()=>({controlContract:{},generationId:selected.generationId,ownerIdentityVersion:2,sha256:"contract"}),
    getSupervisorRuntimePath:()=>runtime,readSelectedInstance:()=>selected,createProjectIdentity:()=>"project-identity",
    requestCoordinatorStatus:async()=>currentStatus,persistOperation:()=>{},
    prepareOperationChildEvidence:async(...args)=>{admissions.push(args);},
    operationChildCloseRecorder:()=>null,
    queueChildEvidenceCapture:(...args)=>captures.push(args),
    runChild:async(command,args,cwd,timeout,capture,environment)=>{launches.push({command,args,cwd,timeout,environment});capture({pid:123});return launchResult;}};
  // Use the production filename constants required by the real context builder.
  for(const name of ["STATE_NAME","LOCK_NAME","OPERATION_NAME","OPERATION_HISTORY_NAME","ACTION_OPERATION_NAME",
    "TAKEOVER_CLAIM_NAME","EVENT_NAME","ERROR_NAME"]) {
    sandbox[name]=JSON.parse(supervisorSource.match(new RegExp(`^const ${name} = (.*);$`,"m"))[1]);
  }
  const producer = vm.runInNewContext(names.map(name=>extract(supervisorSource,name)).join("\n")
    + "\n({buildContext,ensureCoordinator,resolveOperationalReadiness,publishOperationalReadiness,updateReadiness,buildProjectChildEnvironment})", sandbox);
  const context = producer.buildContext({root:project,runtime,packageRoot,provider:process.execPath,lifecycleId:"lifecycle"});
  assert.equal(context.providerConfig,path.join(selected.instanceRoot,"config/codedb-mcp.toml"),"Formal CLI config preserved");
  const service = context.watchService;
  const complete = queryServiceFixture(project,selected.instanceRoot,selected.generationRoot,selected.generationId,process.execPath,"lifecycle");
  const worker = vm.runInNewContext(extract(fs.readFileSync(workerPath,"utf8"),"getReadyWatchCoordinatorState")
    + "\ngetReadyWatchCoordinatorState", {
    context:{unityRoot:project,providerExecutablePath:process.execPath,watchConfigPath:service.config,
      watchCoordinatorRuntimePath:context.coordinatorRuntime,textAdapterManifestPath:service.adapterManifest,
      generationId:selected.generationId,legacyAdapterBuilderPath:service.legacyAdapterBuilder,
      legacyAdapterWorkerPath:service.legacyAdapterWorker,adapterBuilderPath:service.adapterBuilder,adapterWorkerPath:service.adapterWorker},
    readWatchCoordinatorState:()=>currentStatus,ADAPTER_OPERATIONAL_STATES:new Set(["watching","pending","building"]),
    normalizeAbsolutePath:value=>typeof value==="string"?path.resolve(value).replaceAll("\\","/").toLowerCase():"",
    processMayBeAlive:pid=>Number.isInteger(pid)&&pid>0&&pid!==999999,countLegacyMcpSessions:()=>0
  });
  const decision = () => producer.resolveOperationalReadiness(context,currentStatus,"NONE");
  const lifecycle = {desiredState:"enabled",editorOnline:true};
  await producer.ensureCoordinator(context);
  assert.equal(launches.length,1);assert.equal(admissions.length,1);assert.equal(captures.length,1);
  const launch=launches[0]; const options=Object.fromEntries(Array.from({length:(launch.args.length-2)/2},(_,i)=>launch.args.slice(2+i*2,4+i*2)));
  assert.equal(launch.command,process.execPath);assert.equal(launch.cwd,project);
  assert.equal(launch.environment.RICE_CODEDB_UNITY_ROOT, project);
  assert.equal(launch.environment.RICE_CODEDB_INSTANCE_ROOT, selected.instanceRoot,
    "Coordinator startup must inherit the selected instance root");
  const environment = producer.buildProjectChildEnvironment(context);
  assert.equal(environment.RICE_CODEDB_UNITY_ROOT, project);
  assert.equal(environment.RICE_CODEDB_INSTANCE_ROOT, selected.instanceRoot);
  assert.equal(launch.args[0],path.join(selected.generationRoot,"coordinator/codedb-watch-coordinator.mjs"));
  assert.equal(launch.args[1],"start");
  for(const [name,value] of Object.entries({"--generation-id":selected.generationId,"--root":project,"--provider":process.execPath,
    "--config":complete.provider_config,"--adapter-builder":complete.generation_adapter_builder,
    "--adapter-worker":complete.generation_adapter_worker,"--adapter-manifest":complete.adapter_manifest,
    "--adapter-debounce-ms":"750","--runtime":complete.runtime,"--lifecycle-id":"lifecycle","--exclusive-lifecycle":"false"})) assert.equal(options[name],value,name);
  assert.equal(launch.timeout,35000);cases.push("derived cold launch and attribution callback");
  fs.renameSync(service.config,service.config+".retained");
  await assert.rejects(()=>producer.ensureCoordinator(context),/watch Provider config/);
  assert.equal(launches.length,1);assert.equal(admissions.length,1);
  fs.renameSync(service.config+".retained",service.config);cases.push("missing watch config refuses before admission");
  for(const adapter_state of ["watching","pending","building"]) {
    currentStatus={...complete,adapter_state};
    assert.equal((await producer.ensureCoordinator(context)).action,"attached");
    assert.equal(decision().state,"core_ready");assert.ok(worker(lifecycle));
  }
  assert.equal(launches.length,1);cases.push("compatible watching pending building reuse without duplicate launch");
  for(const patch of [{provider_config:context.providerConfig},{adapter_enabled:false,adapter_state:"disabled",adapter_worker_state:"disabled"},
    {adapter_state:"disabled"},{adapter_worker_state:"disabled",adapter_worker_pid:null},
    {generation_id:"other-generation"},{generation_adapter_builder:"wrong"},{generation_adapter_worker:"wrong"},
    {adapter_manifest:"wrong"},{adapter_worker:null},{schema_version:1},{exclusive_lifecycle:true,lifecycle_id:"other"}]) {
    currentStatus={...complete,...patch};
    await assert.rejects(()=>producer.ensureCoordinator(context),/query service configuration mismatch/);
    assert.equal(decision().state,"degraded");assert.match(decision().detail,/configuration mismatch/);
    if(!patch.exclusive_lifecycle)assert.equal(worker(lifecycle),null);
  }
  assert.equal(launches.length,1);assert.equal(admissions.length,1);cases.push("incompatible service refuses attach Ready and second admission");
  for(const patch of [{adapter_worker_state:"starting"},
    {adapter_worker_pid:999999},{provider_pid:null},{coordinator_pid:999999},{editor_session_count:0},
    {desired_state:"disabled"},{editor_demand:"offline"},{provider_state:"starting"},{adapter_state:"starting"}]) {
    currentStatus={...complete,...patch};assert.equal(decision().state,"starting");assert.equal(worker(lifecycle),null);
  }
  currentStatus={...complete,adapter_worker_state:"failed"};assert.equal(decision().state,"degraded");
  cases.push("component lifecycle and missing-process facts cannot publish Ready");
  currentStatus=complete;
  const state={coordinator_failure_category:"NONE",root:project,project_identity:"project-identity",activation_epoch:"epoch"};
  producer.updateReadiness(context,state,currentStatus,{state:"running",name:"Probe"});
  assert.equal(state.readiness_state,"maintenance");assert.equal(state.operational_readiness.state,"core_ready");
  const previous=state.operational_readiness;
  currentStatus={...complete,adapter_enabled:false};producer.updateReadiness(context,state,currentStatus,null);
  assert.equal(state.readiness_state,"degraded");assert.equal(state.operational_readiness.revision,previous.revision+1);
  assert.notEqual(state.operational_readiness.observation_id,previous.observation_id);
  assert.equal(state.operational_readiness.activation_epoch,"epoch");cases.push("identity observation revision and maintenance retained");
  currentStatus=null;
  for(const [result,category] of [[{code:4,stderr:"Timed out after 30000 ms waiting for coordinator readiness."},"STARTUP_TIMEOUT"],
    [{code:4,launchFailed:true},"LAUNCH_FAILED"],[{code:4,evidenceFailed:true},"UNKNOWN_FAILURE"],[{code:4},"NONZERO_EXIT"]]) {
    launchResult=result;await assert.rejects(()=>producer.ensureCoordinator(context),e=>e.coordinatorFailureCategory===category);
    assert.equal(producer.resolveOperationalReadiness(context,null,category).state,"degraded");
  }
  cases.push("existing timeout launch and evidence-failure categories preserved");
  fs.writeFileSync(path.join(root,"result.json"),JSON.stringify({evidence:"CONTRACT_ISOLATED",cases,actualChildStarts:0,
    sources:[supervisorPath,workerPath].map(p=>({path:path.relative(repository,p),sha256:crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex")}))},null,2)+"\n");
  console.log(`PASS S42 ${cases.length} contract scenario groups; actual child starts=0; original worker predicate exercised.`);
  process.exit(0);
}

// S34 production writers only. No Supervisor, Provider, network or child starts.
if (process.argv[2] === "--s34-history-fixture") {
  const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const root = path.resolve(process.argv[3]);
  assert.ok(root.startsWith(path.join(repository, ".artifacts/tests/s34-history") + path.sep));
  const append = process.argv[4] === "append";
  for (let current = path.dirname(root); ; current = path.dirname(current)) {
    if (fs.existsSync(current)) assert.equal(fs.lstatSync(current).isSymbolicLink(), false);
    if (path.dirname(current) === current) break;
  }
  assert.equal(fs.existsSync(root), append, "Fresh fixture or explicit owned append required");
  fs.mkdirSync(root, { recursive: true });
  const script = path.join(repository, "com.rice.ai-codedb/Tools~/codedb-project-supervisor.mjs");
  const lines = fs.readFileSync(script, "utf8").split(/\r?\n/);
  const source = name => {
    const start = lines.findIndex(line => new RegExp(`^(?:async )?function ${name}\\(`).test(line));
    const end = lines.findIndex((line, i) => i > start && /^(?:async )?function |^await main\(/.test(line));
    assert.ok(start >= 0 && end > start, name);
    return lines.slice(start, end).join("\n");
  };
  const names = ["completeUnstartedMaintenance", "compactResult", "commandExitCode", "truncate", "persistOperation",
    "operationHistoryFile", "persistManagerActionOperation", "managerActionOperationFile", "ensureOperationEvidenceDirectory",
    "validId", "assertInside", "isPathInside", "assertNoRedirectedAncestors", "assertReviewedPath", "pathsEqual", "writeJson",
    "writeFdJson", "renameWithRetry", "validateManagerActionOperationRecord", "readRequiredJson", "readBoundedBytes",
    "realFile", "parseStrictJson", "requireObject"];
  const producer = vm.runInNewContext(names.map(source).join("\n") + "\n({completeUnstartedMaintenance,compactResult,persistOperation})", {
    fs,path,crypto,process,Buffer,TextDecoder,EVIDENCE_SCHEMA_VERSION:1,OPERATION_RETENTION_LIMIT:16,
    ATOMIC_RENAME_RETRY_DELAYS_MS:[],ATOMIC_RENAME_RETRYABLE_CODES:new Set()
  });
  const project = path.join(root, "project");
  const runtime = path.join(project, "AIWork/.runtime/codedb/control/contracts/v0.3-control/v2/supervisor");
  const context = {root:project,runtime,packageRoot:path.join(repository,"com.rice.ai-codedb"),
    projectIdentity:"sha256:"+crypto.createHash("sha256").update(project.replaceAll("\\","/").toLowerCase()).digest("hex"),
    operationPath:path.join(runtime,"operation.json"),operationHistoryPath:path.join(runtime,"operation-history"),
    actionOperationPath:path.join(runtime,"manager-actions")};
  const fresh = () => ({schema_version:1,managed_by:"com.rice.ai-codedb",operation_id:crypto.randomBytes(16).toString("hex"),
    manager_action_id:"",key:"routine",request_id:crypto.randomBytes(16).toString("hex"),name:"materialize:Probe",lane:"maintenance",
    state:"queued",phase:"queued",owner_epoch:"7".repeat(32),project_identity:context.projectIdentity,root:project,runtime,
    selected_instance_id:"3".repeat(32),selected_generation_id:"fixture-generation",runtime_contract_sha256:"4".repeat(64),
    execution_disposition:"UNKNOWN",child:null,started_at_utc:null});
  if (!append) {
    const queued=fresh(); producer.completeUnstartedMaintenance(queued,"SUPERVISOR_EPOCH_INVALIDATED","selection changed","queued");
    assert.equal(queued.started_at_utc,null);assert.equal(queued.execution_disposition,"NO_CHILD");assert.equal(queued.phase,"failed");
    const admission=fresh();admission.state="running";admission.phase="admitted";admission.started_at_utc=new Date().toISOString();
    producer.completeUnstartedMaintenance(admission,"SUPERVISOR_STATE_PUBLISH_FAILED","publication failed","admission_publication");
    assert.equal(admission.started_at_utc,null);assert.equal(admission.error_code,"SUPERVISOR_STATE_PUBLISH_FAILED");
    const unknown=fresh();unknown.state="running";unknown.phase="child_running";
    assert.throws(()=>producer.completeUnstartedMaintenance(unknown,"SUPERVISOR_EPOCH_INVALIDATED","bad","queued"),/positively unstarted/);
    unknown.execution_disposition="CHILD_ADMITTED";unknown.phase="admitted";
    assert.throws(()=>producer.completeUnstartedMaintenance(unknown,"SUPERVISOR_STATE_PUBLISH_FAILED","bad","admission_publication"),/positively unstarted/);
    const legacy={...queued,execution_disposition:"UNKNOWN",phase:"invalidated",result:{exit_code:4,stdout:"",stderr:"old",timed_out:false}};
    for(const [name,value] of Object.entries({queued,admission,legacy})) fs.writeFileSync(path.join(root,name+".json"),JSON.stringify(value));
    fs.writeFileSync(path.join(root,"context.json"),JSON.stringify(context));
  }
  for(let i=0;i<300;i++) {
    const operation=fresh();operation.state="completed";operation.phase="completed";operation.execution_disposition="NO_CHILD";
    operation.started_at_utc="2026-10-18T00:00:00.000Z";operation.completed_at_utc="2026-10-18T00:00:01.000Z";
    operation.result=producer.compactResult({code:0,stdout:"routine complete",stderr:"",timedOut:false});
    producer.persistOperation(context,operation);
  }
  console.log("PASS S34 original queued/admission terminal and persistOperation writers; 300 routine records; no runtime child.");
  process.exit(0);
}

// S32 original producer -> durable operation fixture; no child or server starts.
if (process.argv[2] === "--s32-disposition-fixture") {
  const root = path.resolve(process.argv[3]);
  const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  assert.ok(root.startsWith(path.join(repository, ".artifacts/tests/s32-install") + path.sep));
  assert.equal(fs.existsSync(root), false, "Preserve prior evidence");
  fs.mkdirSync(root, { recursive: true });
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../Tools~/codedb-project-supervisor.mjs");
  const text = fs.readFileSync(script, "utf8");
  const source = (name) => {
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex(line => new RegExp(`^(?:async )?function ${name}\\(`).test(line));
    const end = lines.findIndex((line, i) => i > start && /^(?:async )?function |^await main\(/.test(line));
    assert.ok(start >= 0 && end > start, name);
    return lines.slice(start, end).join("\n");
  };
  const names = ["certifyNoChildBeforeCoordinatorAdmission", "ensureCoordinator", "buildWatchServiceProfile", "coordinatorServiceMismatch", "resolveOperationalReadiness",
    "coordinatorProcessMayBeAlive", "createCoordinatorFailure", "sanitizeCoordinatorFailureCategory",
    "prepareOperationChildEvidence", "operationChildCloseObserved", "recordChildEvidence", "publicOperation",
    "validatePersistedOperation", "validatePersistedChild", "compactResult", "commandExitCode", "truncate",
    "persistOperation", "operationHistoryFile", "persistManagerActionOperation", "managerActionOperationFile",
    "ensureOperationEvidenceDirectory", "validId", "assertInside", "isPathInside", "assertNoRedirectedAncestors",
    "assertReviewedPath", "pathsEqual", "writeJson", "writeFdJson", "renameWithRetry", "normalizeProcessArgv",
    "normalizeExecutable", "hashArgv", "hash", "requireObject"];
  const finish = text.slice(text.indexOf("  const finishOperation = async ("), text.indexOf("  const startMaintenance ="));
  const project = path.join(path.dirname(root), "admission-project");
  const runtime = path.join(project, "AIWork/.runtime/codedb/control/contracts/v0.3-control/v2/supervisor");
  const context = { root:project, runtime, packageRoot:path.join(root,"package"),
    projectIdentity:"sha256:"+crypto.createHash("sha256").update(project.replaceAll("\\","/").toLowerCase()).digest("hex"),
    operationPath:path.join(runtime,"operation.json"), operationHistoryPath:path.join(runtime,"operation-history"),
    actionOperationPath:path.join(runtime,"manager-actions") };
  context.generationId="fixture-generation";context.lifecycleId="fixture-lifecycle";context.provider=process.execPath;
  const fixtureInstance={instanceRoot:path.join(project,"AIWork/.runtime/codedb/instances/fixture"),
    generationRoot:path.join(project,"AIWork/.runtime/codedb/host/generations/fixture-generation")};
  context.coordinatorRuntime=path.join(fixtureInstance.instanceRoot,"watch/coordinator");
  const readyStatus=queryServiceFixture(project,fixtureInstance.instanceRoot,fixtureInstance.generationRoot,
    context.generationId,context.provider,context.lifecycleId);
  const sandbox = {fs,path,crypto,process,Buffer,context,EVIDENCE_SCHEMA_VERSION:1,OPERATION_RETENTION_LIMIT:16,
    ATOMIC_RENAME_RETRY_DELAYS_MS:[],ATOMIC_RENAME_RETRYABLE_CODES:new Set(),
    COORDINATOR_FAILURE_CATEGORIES:new Set(["NONE","NONZERO_EXIT","UNKNOWN_FAILURE"]),
    TERMINAL_COORDINATOR_STARTUP_FAILURE_CATEGORIES:new Set(["NONZERO_EXIT","UNKNOWN_FAILURE"]),
    requestCoordinatorStatus:async()=>readyStatus,
    runChild:()=>{throw new Error("UNAUTHORIZED_CHILD_LAUNCH");},
    getProcessEvidence:async()=>({available:false,exists:true}),
    resolveCommandExecutable:async()=>process.execPath,validateProcessEvidenceShape:()=>{},
    coordinatorStatus:null,updateReadiness:()=>{},emitSafely:()=>true,queueQuery:async()=>{},refresh:()=>{},
    selectedInstanceChanged:()=>false,scheduleRequestQueue:()=>{}};
  const producer = vm.runInNewContext(names.map(source).join("\n")
    + "\nlet activeOperation=null;const state={};let retirementReason='';let shuttingDown=false;let handoffTimer=null;"
    + "\nconst rememberOperation=value=>persistOperation(context,value);\n"+finish
    + "\n({certifyNoChildBeforeCoordinatorAdmission,ensureCoordinator,buildWatchServiceProfile,prepareOperationChildEvidence,recordChildEvidence,finishOperation,publicOperation,persistOperation,validatePersistedOperation})",sandbox);
  context.watchService=producer.buildWatchServiceProfile(project,fixtureInstance);
  assert.match(text,/runtime_contract_sha256: context\.runtimeContractSha256,\s+execution_disposition: "UNKNOWN",\s+child: null/);
  const cases=[];
  const fresh = () => ({schema_version:1,managed_by:"com.rice.ai-codedb",operation_id:crypto.randomBytes(16).toString("hex"),
    manager_action_id:"",key:"ensure",request_id:crypto.randomBytes(16).toString("hex"),name:"ensure",lane:"maintenance",
    state:"running",phase:"admitted",owner_epoch:"7".repeat(32),project_identity:context.projectIdentity,root:project,runtime,
    selected_instance_id:"3".repeat(32),selected_generation_id:"fixture-generation",runtime_contract_sha256:"4".repeat(64),
    execution_disposition:"UNKNOWN",child:null,started_at_utc:"2026-10-18T00:00:00.000Z"});
  async function save(name,op){
    producer.persistOperation(context,op);
    const target=path.join(root,name+".json");
    fs.copyFileSync(path.join(context.operationHistoryPath,op.operation_id+".json"),target);
    cases.push({name,path:target,operationId:op.operation_id});
  }
  const attached=fresh();
  await producer.finishOperation(attached,await producer.ensureCoordinator(context,attached));
  assert.equal(attached.execution_disposition,"NO_CHILD");assert.equal(attached.child,null);
  assert.equal(producer.publicOperation(attached).execution_disposition,"NO_CHILD");
  await save("ready-no-child",attached);
  const legacy={...attached,operation_id:crypto.randomBytes(16).toString("hex")};delete legacy.execution_disposition;
  await producer.ensureCoordinator(context,legacy);
  assert.equal(legacy.execution_disposition,undefined);assert.equal(producer.publicOperation(legacy).execution_disposition,"UNKNOWN");
  await save("legacy-missing",legacy);
  let mismatchStatus={...readyStatus,exclusive_lifecycle:true,lifecycle_id:"other-lifecycle"};
  sandbox.requestCoordinatorStatus=async()=>mismatchStatus;
  const mismatch=fresh();
  mismatch.name="materialize:Probe";
  mismatch.key=JSON.stringify(["materialize:Probe", "Probe"]);
  await assert.rejects(()=>producer.ensureCoordinator(context,mismatch),/configuration mismatch/);
  assert.equal(mismatch.execution_disposition,"NO_CHILD");
  assert.equal(mismatch.error_code,"COORDINATOR_PRE_ADMISSION_FAILURE");
  assert.equal(mismatch.child,null);
  await producer.finishOperation(mismatch,null,new Error("configuration mismatch"));
  assert.equal(mismatch.state,"failed");
  assert.equal(mismatch.execution_disposition,"NO_CHILD");
  await save("pre-admission-mismatch-no-child", mismatch);
  const persistedMismatch = JSON.parse(fs.readFileSync(
    path.join(context.operationHistoryPath, `${mismatch.operation_id}.json`), "utf8"));
  assert.equal(persistedMismatch.execution_disposition, "NO_CHILD");
  assert.equal(persistedMismatch.error_code, "COORDINATOR_PRE_ADMISSION_FAILURE");
  for (const overrides of [
    {state:"failed"}, {phase:"child_running"}, {execution_disposition:"CHILD_ADMITTED"},
    {child:{pid:99}}, {child_execution:{}}, {execution_disposition:undefined}
  ]) {
    const unresolved = {...fresh(), ...overrides};
    const before = JSON.stringify(unresolved);
    await assert.rejects(() => producer.ensureCoordinator(context, unresolved), /configuration mismatch/);
    assert.equal(JSON.stringify(unresolved), before, "Existing execution evidence must remain unchanged");
  }
  const persistenceFailure = fresh();
  persistenceFailure.error_code = "PRIOR_ERROR";
  sandbox.fs = new Proxy(fs, {get(target, name) {
    if (name === "openSync") return () => {throw new Error("fixture persistence failure");};
    return target[name];
  }});
  try {
    await assert.rejects(() => producer.ensureCoordinator(context, persistenceFailure), /configuration mismatch/);
    assert.equal(persistenceFailure.execution_disposition, "UNKNOWN");
    assert.equal(persistenceFailure.error_code, "PRIOR_ERROR");
  } finally { sandbox.fs = fs; }
  await producer.finishOperation(persistenceFailure, null, new Error("configuration mismatch"));
  await save("pre-admission-persistence-failed", persistenceFailure);
  mismatchStatus=readyStatus;
  sandbox.requestCoordinatorStatus=async()=>mismatchStatus;
  const failed=fresh();await producer.prepareOperationChildEvidence(context,failed,"fixture_spawn_admitted",process.execPath,["fixture"]);
  assert.equal(JSON.parse(fs.readFileSync(context.operationPath)).execution_disposition,"CHILD_ADMITTED");
  await assert.rejects(()=>producer.recordChildEvidence(context,failed,process.execPath,["fixture"],{pid:87654321}),/could not be read/);
  await producer.finishOperation(failed,{code:1,stdout:"",stderr:"capture unknown",timedOut:false});
  await producer.ensureCoordinator(context,failed);
  assert.equal(failed.execution_disposition,"CHILD_ADMITTED");assert.equal(failed.child,null);
  await save("capture-failed",failed);
  failed.state="running";
  await assert.rejects(()=>producer.prepareOperationChildEvidence(context,failed,"second",process.execPath,["fixture"]),/unresolved identity/);
  const admissionError=fresh();
  await producer.prepareOperationChildEvidence(context,admissionError,"fixture_spawn_admitted",process.execPath,["fixture"]);
  await producer.finishOperation(admissionError,null,new Error("admission failed"));
  assert.equal(admissionError.result.output_overflow,false);
  assert.equal(admissionError.result.output_drain_incomplete,true);
  assert.equal(admissionError.execution_disposition,"CHILD_ADMITTED");
  assert.equal(admissionError.child,null);
  await save("admission-error", admissionError);
  admissionError.state="running";
  await assert.rejects(()=>producer.prepareOperationChildEvidence(context,admissionError,"second",process.execPath,["fixture"]),/unresolved identity/);
  const child=fresh();await producer.prepareOperationChildEvidence(context,child,"fixture_spawn_admitted",process.execPath,["fixture"]);
  sandbox.getProcessEvidence=async()=>({available:true,exists:true,pid:87654321,processStartIdentity:"638962990000000000",
    executablePath:process.execPath,argvSha256:crypto.createHash("sha256").update('["fixture"]').digest("hex"),commandLineSha256:"9".repeat(64)});
  await producer.recordChildEvidence(context,child,process.execPath,["fixture"],{pid:87654321});
  const prior=JSON.stringify(child.child);
  await assert.rejects(()=>producer.prepareOperationChildEvidence(context,child,"second",process.execPath,["fixture"]),/live or unknown/);
  assert.equal(JSON.stringify(child.child),prior);
  sandbox.getProcessEvidence=async()=>({available:false,exists:true});
  await assert.rejects(()=>producer.prepareOperationChildEvidence(context,child,"second",process.execPath,["fixture"]),/live or unknown/);
  assert.equal(JSON.stringify(child.child),prior);
  await producer.finishOperation(child,{code:0,stdout:"complete",stderr:"",timedOut:false});
  await save("identified-child",child);
  child.state="running";sandbox.getProcessEvidence=async()=>({available:true,exists:false});
  await producer.prepareOperationChildEvidence(context,child,"second-after-proved-exit",process.execPath,["fixture"]);
  assert.equal(child.execution_disposition,"CHILD_ADMITTED");assert.equal(child.child,null);
  await producer.finishOperation(child,{code:1,stdout:"",stderr:"second capture missing",timedOut:false});
  await save("second-capture-missing",child);
  const conflict={...attached,operation_id:crypto.randomBytes(16).toString("hex"),child:{pid:99}};
  await save("no-child-conflict",conflict);
  const pending={...attached,operation_id:crypto.randomBytes(16).toString("hex"),state:"running",phase:"admitted",execution_disposition:"UNKNOWN"};
  await save("hidden-running",pending);
  fs.writeFileSync(path.join(root,"fixtures.json"),JSON.stringify({context,cases}));
  console.log("PASS original ready/no-spawn -> finishOperation -> persistOperation/public projection; pre-spawn sticky admission, capture failure, legacy unknown, prior live/unknown and second missing capture. HARNESS; status/process inputs mocked; no child launched.");
  process.exit(0);
}

// Bounded S31-D producer-only entry: no Supervisor, Provider or child launch.
if (process.argv[2] === "--terminal-session-fixture") {
  const root = path.resolve(process.argv[3]);
  const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  assert.ok(root.startsWith(path.join(repository, ".artifacts", "tests", "s31d-uninstall-terminal") + path.sep));
  assert.equal(fs.existsSync(root), false, "Preserve earlier evidence");
  fs.mkdirSync(root, { recursive: true });
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../Tools~/codedb-project-supervisor.mjs");
  const lines = fs.readFileSync(script, "utf8").split(/\r?\n/);
  const source = (name) => {
    const start = lines.findIndex(line => line.startsWith(`function ${name}(`));
    const end = lines.findIndex((line, i) => i > start && /^(?:async )?function |^await main\(/.test(line));
    assert.ok(start >= 0 && end > start, name);
    return lines.slice(start, end).join("\n");
  };
  const names = ["compactResult", "commandExitCode", "truncate", "persistOperation", "operationHistoryFile",
    "persistManagerActionOperation", "managerActionOperationFile", "ensureOperationEvidenceDirectory",
    "validId", "assertInside", "isPathInside", "assertNoRedirectedAncestors", "assertReviewedPath", "pathsEqual",
    "writeJson", "writeFdJson", "renameWithRetry", "normalizeProcessArgv", "hashArgv", "hash"];
  const producer = vm.runInNewContext(names.map(source).join("\n")
    + "\n({compactResult,persistOperation,normalizeProcessArgv,hashArgv})", {
      fs, path, crypto, process, Buffer, EVIDENCE_SCHEMA_VERSION: 1, OPERATION_RETENTION_LIMIT: 32,
      ATOMIC_RENAME_RETRY_DELAYS_MS: [], ATOMIC_RENAME_RETRYABLE_CODES: new Set()
    });
  const packageRoot = path.join(root, "package");
  fs.mkdirSync(path.join(packageRoot, "Payload~"), {recursive:true});
  const manifestPath = path.join(repository, "com.rice.ai-codedb", "Payload~", "payload-manifest.json");
  fs.copyFileSync(manifestPath, path.join(packageRoot, "Payload~", "payload-manifest.json"));
  const wrapperRelative = "AIWork/codedb/wrapper/codedb-project-wrapper.mjs";
  fs.mkdirSync(path.dirname(path.join(packageRoot, "Payload~", wrapperRelative)), {recursive:true});
  fs.copyFileSync(path.join(repository,"com.rice.ai-codedb/Payload~",wrapperRelative), path.join(packageRoot,"Payload~",wrapperRelative));
  const manifestBytes = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes);
  const descriptors = [];
  const selectedFixtures = process.argv[4] ? process.argv[4].split(",") : ["success", "failure", "overflow", "timeout", "incomplete"];
  assert.ok(selectedFixtures.length > 0 && selectedFixtures.every(name => ["success", "failure", "overflow", "timeout", "incomplete"].includes(name)));
  for (const name of selectedFixtures) {
    const projectRoot = path.join(root, name);
    const runtime = path.join(projectRoot, "AIWork/.runtime/codedb/control/contracts",
      manifest.control_contract.id, `v${manifest.control_contract.version}`, "supervisor");
    const actionId = crypto.randomBytes(16).toString("hex");
    const operationId = crypto.randomBytes(16).toString("hex");
    const projectKey = crypto.createHash("sha256").update(projectRoot.replaceAll("\\", "/").toLowerCase()).digest("hex");
    const packageKey = crypto.createHash("sha256").update(packageRoot.replaceAll("\\", "/").toLowerCase()).digest("hex");
    const context = { root:projectRoot, runtime, packageRoot, projectIdentity:`sha256:${projectKey}`,
      operationPath:path.join(runtime,"operation.json"), operationHistoryPath:path.join(runtime,"operation-history"),
      actionOperationPath:path.join(runtime,"manager-actions") };
    const argv = producer.normalizeProcessArgv(["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File",
      path.join(packageRoot,"Tools~/materialize-codedb-host-payload.ps1"),"-Action","Uninstall","-ProjectRoot",projectRoot,
      "-PayloadRoot",path.join(packageRoot,"Payload~"),"-OriginatingOperationId",operationId,"-OriginatingActionId",actionId,"-ConfirmedProjectMutation"]);
    const result = producer.compactResult({code:name === "failure" ? 7 : 0,
      stdout:name === "overflow" ? "x".repeat(32769) : "uninstall terminal", stderr:name === "failure" ? "confirmed failure" : "",
      timedOut:name === "timeout", outputDrainIncomplete:name === "incomplete"});
    const operation = {schema_version:1,managed_by:"com.rice.ai-codedb",operation_id:operationId,
      manager_action_id:actionId,key:'["materialize:Uninstall","Uninstall",true,"",false,false,"",0,""]',
      request_id:crypto.randomBytes(16).toString("hex"),name:"materialize:Uninstall",lane:"maintenance",
      state:name === "failure" ? "failed" : "completed",phase:name === "failure" ? "failed" : "completed",
      owner_epoch:crypto.randomBytes(16).toString("hex"),project_identity:context.projectIdentity,root:projectRoot,runtime,
      selected_instance_id:crypto.randomBytes(16).toString("hex"),selected_generation_id:manifest.generation_id,
      runtime_contract_sha256:crypto.createHash("sha256").update(manifestBytes).digest("hex"),
      child:{normalized_argv:argv,argv_sha256:producer.hashArgv(argv)},started_at_utc:"2026-10-17T00:00:00Z",
      completed_at_utc:"2026-10-17T00:00:01Z",result};
    producer.persistOperation(context, operation);
    assert.equal(fs.existsSync(path.join(runtime,"supervisor-state.json")),false);
    const receipts = path.join(root,"receipts");
    const identity = {schema_version:1,managed_by:"com.rice.ai-codedb",storage_layout:"compact-v1",action_id:actionId,
      project_key:projectKey,package_key:packageKey,project_root:projectRoot.replaceAll("\\","/"),package_root:packageRoot.replaceAll("\\","/")};
    const actionDir = path.join(receipts,actionId); fs.mkdirSync(actionDir,{recursive:true});
    fs.writeFileSync(path.join(actionDir,"action.json"),JSON.stringify(identity));
    const indexDir = path.join(receipts,projectKey.slice(0,24)); fs.mkdirSync(indexDir,{recursive:true});
    fs.writeFileSync(path.join(indexDir,`current-action-${actionId}.json`),JSON.stringify({...identity,state:"pending",
      title:"Uninstall CodeDB from Project",effect_class:"ConfirmedProjectMutation",authorization_source:"UserConfirmationAndBackendAdmission"}));
    descriptors.push({name,projectRoot,packageRoot,actionId,operationId,runtime});
  }
  fs.writeFileSync(path.join(root,"fixtures.json"),JSON.stringify({fixtures:descriptors}));
  console.log(`PASS S31-D original compactResult + persistOperation/action-map serialization (${selectedFixtures.length} fixtures; no processes)`);
  process.exit(0);
}

if (process.platform !== "win32") {
  console.log("[DEFERRED] Supervisor named-pipe harness requires Windows.");
  process.exit(0);
}

const supervisorScript = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "Tools~",
  "codedb-project-supervisor.mjs");
const reviewedPackageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reviewedPayloadRoot = path.join(reviewedPackageRoot, "Payload~");
const reviewedManifestPath = path.join(reviewedPayloadRoot, "payload-manifest.json");
const reviewedPayloadManifest = JSON.parse(fs.readFileSync(reviewedManifestPath, "utf8"));
const reviewedStableWrapperPath = path.join(
  reviewedPayloadRoot,
  "AIWork",
  "codedb",
  "wrapper",
  "codedb-project-wrapper.mjs");
const TARGET = Object.freeze({
  packageVersion: reviewedPayloadManifest.package_version,
  payloadVersion: reviewedPayloadManifest.payload_version,
  payloadSequence: reviewedPayloadManifest.payload_sequence,
  generationId: reviewedPayloadManifest.generation_id,
  bootstrapProtocol: reviewedPayloadManifest.bootstrap_protocol
});
const previousTransition = reviewedPayloadManifest.bootstrap_transitions[
  reviewedPayloadManifest.bootstrap_transitions.length - 1];
assert.ok(previousTransition, "The reviewed Package manifest must retain a predecessor transition.");
const PREVIOUS = Object.freeze({
  packageVersion: previousTransition.source_package_version,
  payloadVersion: previousTransition.source_payload_version,
  payloadSequence: previousTransition.source_payload_sequence,
  generationId: previousTransition.source_generation_id,
  bootstrapProtocol: previousTransition.source_bootstrap_protocol
});
const previewVersionMatch = /^(.*-preview\.)(\d+)$/.exec(TARGET.packageVersion);
assert.ok(previewVersionMatch, "The reviewed Package version must use the preview version contract.");
const SYNTHETIC_BUMP_TARGET = Object.freeze({
  packageVersion: `${previewVersionMatch[1]}${Number(previewVersionMatch[2]) + 1}`,
  payloadVersion: `poc.${TARGET.payloadSequence + 1}`,
  payloadSequence: TARGET.payloadSequence + 1,
  generationId: `poc.${TARGET.payloadSequence + 1}`,
  bootstrapProtocol: TARGET.bootstrapProtocol
});
const STABLE_WRAPPER_RELATIVE_PATH = "AIWork/codedb/wrapper/codedb-project-wrapper.mjs";
const TARGET_STABLE_WRAPPER_CONTENT = fs.readFileSync(reviewedStableWrapperPath, "utf8");
const TARGET_BOOTSTRAP_DEPENDENCY_CONTENT = fs.readFileSync(
  path.join(reviewedPayloadRoot, "AIWork", "codedb", "shared", "codedb-instance-manifest-contract.mjs"),
  "utf8");
const PREVIOUS_STABLE_WRAPPER_CONTENT = "// synthetic Package-owned previous stable wrapper\n";
const TARGET_STABLE_WRAPPER_SHA256 = hashBytes(Buffer.from(TARGET_STABLE_WRAPPER_CONTENT, "utf8"));
const PREVIOUS_STABLE_WRAPPER_SHA256 = hashBytes(Buffer.from(PREVIOUS_STABLE_WRAPPER_CONTENT, "utf8"));
const CONTROL_CONTRACT = Object.freeze({
  id: reviewedPayloadManifest.control_contract.id,
  version: reviewedPayloadManifest.control_contract.version,
  schemaVersion: reviewedPayloadManifest.control_contract.schema_version,
  sha256: reviewedPayloadManifest.control_contract.sha256
});
const CONTROL_NAMESPACE_RELATIVE_PATH = [
  "AIWork",
  ".runtime",
  "codedb",
  "control",
  "contracts",
  CONTROL_CONTRACT.id,
  `v${CONTROL_CONTRACT.version}`,
  "supervisor"
].join("/");

function mkdir(directory) { fs.mkdirSync(directory, { recursive: true }); }
function write(file, text) { mkdir(path.dirname(file)); fs.writeFileSync(file, text, "utf8"); }
function jsonText(value) { return `${JSON.stringify(value, null, 2)}\n`; }
function json(file, value) { write(file, jsonText(value)); }
function hashBytes(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function hashFile(file) { return hashBytes(fs.readFileSync(file)); }
function projectIdentity(projectRoot) {
  return `sha256:${hashBytes(Buffer.from(projectRoot.toLowerCase().replace(/\\/g, "/"), "utf8"))}`;
}
function canonicalPipeIdentityPath(value) {
  return path.resolve(value).replace(/\\/g, "/").toLowerCase();
}
function expectedSupervisorPipe(projectRoot, runtime) {
  const identity = `${canonicalPipeIdentityPath(projectRoot)}\n${canonicalPipeIdentityPath(runtime)}`;
  return `\\\\.\\pipe\\codedb-supervisor-${hashBytes(Buffer.from(identity, "utf8")).slice(0, 20)}`;
}

function createFixture(selected = TARGET) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codedb-supervisor-contract-"));
  const runtimeRoot = path.join(root, "AIWork", ".runtime", "codedb");
  const runtime = path.join(root, ...CONTROL_NAMESPACE_RELATIVE_PATH.split("/"));
  const legacyRuntime = path.join(runtimeRoot, "control", "supervisor");
  const packageRoot = path.join(root, "synthetic-package");
  const payloadRoot = path.join(packageRoot, "Payload~");
  const packageGenerationRoot = path.join(payloadRoot, "Generations", selected.generationId);
  const projectGenerationRoot = path.join(runtimeRoot, "host", "generations", selected.generationId);
  const instanceId = crypto.randomBytes(16).toString("hex");
  const activationEpoch = crypto.randomBytes(16).toString("hex");
  const instanceRelativePath = `AIWork/.runtime/codedb/instances/${instanceId}`;
  const instanceRoot = path.join(runtimeRoot, "instances", instanceId);
  const coordinatorRuntime = path.join(instanceRoot, "watch", "coordinator");
  const coordinatorScript = path.join(projectGenerationRoot, "coordinator", "codedb-watch-coordinator.mjs");
  const watchManager = path.join(projectGenerationRoot, "scripts", "manage-codedb-project-watch.ps1");
  const workerRelativePath = "wrapper/codedb-project-instance-worker.mjs";
  const workerPath = path.join(projectGenerationRoot, ...workerRelativePath.split("/"));
  const materializerScript = path.join(packageRoot, "Tools~", "materialize-codedb-host-payload.ps1");
  const coordinatorPipe = `\\\\.\\pipe\\codedb-supervisor-fixture-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  const coordinatorToken = crypto.randomBytes(24).toString("hex");
  const lifecycleId = `fixture-${crypto.randomBytes(8).toString("hex")}`;

  for (const marker of ["Assets", "Packages", "ProjectSettings"]) mkdir(path.join(root, marker));
  for (const directory of ["config", "index", "adapter", "watch", "leases", "logs", "tmp"])
    mkdir(path.join(instanceRoot, directory));
  write(path.join(instanceRoot, "config", "codedb-mcp.toml"), "# synthetic selected Provider config\n");
  write(path.join(instanceRoot, "config", "codedb-mcp.watch.toml"), "# synthetic selected watch Provider config\n");
  write(materializerScript, "# synthetic materializer path identity\n");
  const packageWrapperPath = path.join(payloadRoot, ...STABLE_WRAPPER_RELATIVE_PATH.split("/"));
  const stableWrapperPath = path.join(root, ...STABLE_WRAPPER_RELATIVE_PATH.split("/"));
  write(packageWrapperPath, TARGET_STABLE_WRAPPER_CONTENT);
  const stableBootstrapDependencyPath = path.join(
    root, "AIWork", "codedb", "shared", "codedb-instance-manifest-contract.mjs");
  write(stableBootstrapDependencyPath, TARGET_BOOTSTRAP_DEPENDENCY_CONTENT);
  write(
    stableWrapperPath,
    selected.generationId === TARGET.generationId
      ? TARGET_STABLE_WRAPPER_CONTENT
      : PREVIOUS_STABLE_WRAPPER_CONTENT);

  const generationFiles = new Map([
    ["coordinator/codedb-watch-coordinator.mjs", "// synthetic coordinator path identity\n"],
    ["scripts/manage-codedb-project-watch.ps1", "# synthetic watch manager path identity\n"],
    ["scripts/refresh-codedb-project-if-stale.ps1", "Write-Output '[PASS] synthetic RefreshIfStale'\r\nexit 0\r\n"],
    ["scripts/refresh-codedb-project.ps1", [
      "param([switch]$CleanFirst)",
      "if ($CleanFirst) { Write-Output '[PASS] synthetic RebuildIndex' } else { Write-Output '[PASS] synthetic RefreshIndex' }",
      "exit 0",
      ""
    ].join("\r\n")],
    ["scripts/build-codedb-project-text-adapter.ps1", "Write-Output '[PASS] synthetic BuildShaderAdapter'\r\nexit 0\r\n"],
    ["scripts/clear-codedb-project-index.ps1", "Write-Output '[PASS] synthetic CleanIndex'\r\nexit 0\r\n"],
    ["shared/codedb-instance-manifest-contract.mjs", TARGET_BOOTSTRAP_DEPENDENCY_CONTENT],
    [workerRelativePath, "// synthetic immutable instance worker\n"]
  ]);
  const generationEntries = [];
  for (const [relativePath, content] of generationFiles) {
    const digest = hashBytes(Buffer.from(content, "utf8"));
    generationEntries.push({ path: relativePath, sha256: digest });
    write(path.join(packageGenerationRoot, ...relativePath.split("/")), content);
    write(path.join(projectGenerationRoot, ...relativePath.split("/")), content);
  }
  const generationManifest = {
    schema_version: 1,
    managed_by: "com.rice.ai-codedb",
    generation_id: selected.generationId,
    package_version: selected.packageVersion,
    payload_version: selected.payloadVersion,
    payload_sequence: selected.payloadSequence,
    bootstrap_protocol: selected.bootstrapProtocol,
    files: generationEntries
  };
  const generationManifestText = jsonText(generationManifest);
  const packageGenerationManifest = path.join(packageGenerationRoot, "generation-manifest.json");
  const projectGenerationManifest = path.join(projectGenerationRoot, "generation-manifest.json");
  write(packageGenerationManifest, generationManifestText);
  write(projectGenerationManifest, generationManifestText);

  const contractPath = path.join(payloadRoot, "payload-manifest.json");
  fs.copyFileSync(reviewedManifestPath, contractPath);

  const identity = projectIdentity(root);
  const instanceManifestPath = path.join(instanceRoot, "instance.json");
  json(instanceManifestPath, {
    schema_version: 1,
    managed_by: "com.rice.ai-codedb",
    project_identity: identity,
    instance_id: instanceId,
    instance_relative_path: instanceRelativePath,
    state: "READY",
    package_version: selected.packageVersion,
    payload_version: selected.payloadVersion,
    payload_sequence: selected.payloadSequence,
    generation_id: selected.generationId,
    generation_relative_path: `AIWork/.runtime/codedb/host/generations/${selected.generationId}`,
    generation_manifest_sha256: hashFile(projectGenerationManifest),
    bootstrap_protocol: selected.bootstrapProtocol,
    worker_relative_path: workerRelativePath,
    worker_sha256: hashFile(workerPath),
    created_at_utc: new Date().toISOString(),
    verified_at_utc: new Date().toISOString()
  });
  const selectionPath = path.join(runtimeRoot, "control", "current-instance.json");
  json(selectionPath, {
    schema_version: 1,
    managed_by: "com.rice.ai-codedb",
    project_identity: identity,
    instance_id: instanceId,
    instance_relative_path: instanceRelativePath,
    instance_manifest_sha256: hashFile(instanceManifestPath),
    generation_id: selected.generationId,
    owner_identity_version: 2,
    activation_epoch: activationEpoch,
    activated_at_utc: new Date().toISOString()
  });

  const coordinatorStatePath = path.join(coordinatorRuntime, "coordinator-state.json");
  json(coordinatorStatePath, {
    schema_version: 2,
    managed_by: "com.rice.ai-codedb",
    pipe_name: coordinatorPipe,
    auth_token: coordinatorToken,
    root,
    runtime: coordinatorRuntime,
    generation_id: selected.generationId,
    lifecycle_id: lifecycleId,
    provider_state: "ready",
    provider_start_phase: "ready",
    provider_ready_at_utc: new Date().toISOString(),
    adapter_enabled: false,
    adapter_state: "disabled",
    adapter_worker_state: "disabled",
    adapter_worker: null,
    ...queryServiceFixture(root, instanceRoot, projectGenerationRoot, selected.generationId, "", lifecycleId)
  });

  return {
    root,
    runtime,
    legacyRuntime,
    packageRoot,
    payloadRoot,
    packageGenerationRoot,
    projectGenerationRoot,
    instanceId,
    activationEpoch,
    instanceRoot,
    coordinatorRuntime,
    coordinatorScript,
    coordinatorStatePath,
    coordinatorPipe,
    coordinatorToken,
    watchManager,
    workerPath,
    stableWrapperPath,
    packageWrapperPath,
    targetStableWrapperSha256: TARGET_STABLE_WRAPPER_SHA256,
    previousStableWrapperSha256: PREVIOUS_STABLE_WRAPPER_SHA256,
    materializerScript,
    contractPath,
    contractSha256: hashFile(contractPath),
    selectionPath,
    lifecycleId,
    selected,
    coordinatorServer: null,
    coordinatorStopRequested: false,
    coordinatorReadyPath: null,
    coordinatorStatusRequests: 0
  };
}

function installAdditionalFixtureInstance(fixture, identity) {
  const runtimeRoot = path.join(fixture.root, "AIWork", ".runtime", "codedb");
  const packageGenerationRoot = path.join(fixture.payloadRoot, "Generations", identity.generationId);
  const projectGenerationRoot = path.join(runtimeRoot, "host", "generations", identity.generationId);
  const workerRelativePath = "wrapper/codedb-project-instance-worker.mjs";
  const generationFiles = new Map([
    ["coordinator/codedb-watch-coordinator.mjs", "// synthetic coordinator path identity\n"],
    ["scripts/manage-codedb-project-watch.ps1", "# synthetic watch manager path identity\n"],
    ["shared/codedb-instance-manifest-contract.mjs", TARGET_BOOTSTRAP_DEPENDENCY_CONTENT],
    [workerRelativePath, "// synthetic immutable instance worker\n"]
  ]);
  const generationEntries = [];
  for (const [relativePath, content] of generationFiles) {
    const digest = hashBytes(Buffer.from(content, "utf8"));
    generationEntries.push({ path: relativePath, sha256: digest });
    write(path.join(packageGenerationRoot, ...relativePath.split("/")), content);
    write(path.join(projectGenerationRoot, ...relativePath.split("/")), content);
  }
  const generationManifestText = jsonText({
    schema_version: 1,
    managed_by: "com.rice.ai-codedb",
    generation_id: identity.generationId,
    package_version: identity.packageVersion,
    payload_version: identity.payloadVersion,
    payload_sequence: identity.payloadSequence,
    bootstrap_protocol: identity.bootstrapProtocol,
    files: generationEntries
  });
  const packageGenerationManifest = path.join(packageGenerationRoot, "generation-manifest.json");
  const projectGenerationManifest = path.join(projectGenerationRoot, "generation-manifest.json");
  write(packageGenerationManifest, generationManifestText);
  write(projectGenerationManifest, generationManifestText);

  const instanceId = crypto.randomBytes(16).toString("hex");
  const activationEpoch = crypto.randomBytes(16).toString("hex");
  const instanceRelativePath = `AIWork/.runtime/codedb/instances/${instanceId}`;
  const instanceRoot = path.join(runtimeRoot, "instances", instanceId);
  for (const directory of ["config", "index", "adapter", "watch", "leases", "logs", "tmp"])
    mkdir(path.join(instanceRoot, directory));
  write(path.join(instanceRoot, "config", "codedb-mcp.toml"), "# synthetic selected Provider config\n");
  write(path.join(instanceRoot, "config", "codedb-mcp.watch.toml"), "# synthetic selected watch Provider config\n");
  const workerPath = path.join(projectGenerationRoot, ...workerRelativePath.split("/"));
  const instanceManifestPath = path.join(instanceRoot, "instance.json");
  json(instanceManifestPath, {
    schema_version: 1,
    managed_by: "com.rice.ai-codedb",
    project_identity: projectIdentity(fixture.root),
    instance_id: instanceId,
    instance_relative_path: instanceRelativePath,
    state: "READY",
    package_version: identity.packageVersion,
    payload_version: identity.payloadVersion,
    payload_sequence: identity.payloadSequence,
    generation_id: identity.generationId,
    generation_relative_path: `AIWork/.runtime/codedb/host/generations/${identity.generationId}`,
    generation_manifest_sha256: hashFile(projectGenerationManifest),
    bootstrap_protocol: identity.bootstrapProtocol,
    worker_relative_path: workerRelativePath,
    worker_sha256: hashFile(workerPath),
    created_at_utc: new Date().toISOString(),
    verified_at_utc: new Date().toISOString()
  });
  const selection = {
    schema_version: 1,
    managed_by: "com.rice.ai-codedb",
    project_identity: projectIdentity(fixture.root),
    instance_id: instanceId,
    instance_relative_path: instanceRelativePath,
    instance_manifest_sha256: hashFile(instanceManifestPath),
    generation_id: identity.generationId,
    owner_identity_version: 2,
    activation_epoch: activationEpoch,
    activated_at_utc: new Date().toISOString()
  };
  const stagedSelectionPath = path.join(runtimeRoot, "control", `staged-${instanceId}.json`);
  json(stagedSelectionPath, selection);

  const coordinatorRuntime = path.join(instanceRoot, "watch", "coordinator");
  const coordinatorStatePath = path.join(coordinatorRuntime, "coordinator-state.json");
  json(coordinatorStatePath, {
    schema_version: 2,
    managed_by: "com.rice.ai-codedb",
    pipe_name: fixture.coordinatorPipe,
    auth_token: fixture.coordinatorToken,
    root: fixture.root,
    runtime: coordinatorRuntime,
    generation_id: identity.generationId,
    lifecycle_id: fixture.lifecycleId,
    provider_state: "ready",
    provider_start_phase: "ready",
    provider_ready_at_utc: new Date().toISOString(),
    adapter_enabled: false,
    adapter_state: "disabled",
    adapter_worker_state: "disabled",
    adapter_worker: null,
    ...queryServiceFixture(fixture.root, instanceRoot, projectGenerationRoot, identity.generationId, "", fixture.lifecycleId)
  });

  return {
    instanceId,
    instanceRoot,
    projectGenerationRoot,
    coordinatorRuntime,
    coordinatorStatePath,
    coordinatorScript: path.join(projectGenerationRoot, "coordinator", "codedb-watch-coordinator.mjs"),
    watchManager: path.join(projectGenerationRoot, "scripts", "manage-codedb-project-watch.ps1"),
    stagedSelectionPath,
    activationEpoch
  };
}

function writeUpgradeMaterializer(fixture, stagedSelectionPath) {
  const quote = (value) => String(value).replace(/'/g, "''");
  write(fixture.materializerScript, [
    "param([string]$Action, [string]$ProjectRoot, [string]$PayloadRoot)",
    "if ($Action -eq 'Upgrade') {",
    `  [IO.File]::WriteAllBytes('${quote(fixture.stableWrapperPath)}', [IO.File]::ReadAllBytes('${quote(fixture.packageWrapperPath)}'))`,
    `  [IO.File]::WriteAllBytes('${quote(fixture.selectionPath)}', [IO.File]::ReadAllBytes('${quote(stagedSelectionPath)}'))`,
    "}",
    "Write-Output '[PASS] synthetic materializer'",
    "exit 0",
    ""
  ].join("\r\n"));
}

function rewriteContractForSyntheticTarget(fixture, target, source) {
  const contract = JSON.parse(fs.readFileSync(fixture.contractPath, "utf8"));
  contract.package_version = target.packageVersion;
  contract.payload_version = target.payloadVersion;
  contract.payload_sequence = target.payloadSequence;
  contract.generation_id = target.generationId;
  contract.bootstrap_protocol = target.bootstrapProtocol;
  contract.bootstrap_transitions = [{
    source_tag: "v0.2.5-preview.6",
    source_package_version: source.packageVersion,
    source_payload_version: source.payloadVersion,
    source_payload_sequence: source.payloadSequence,
    source_generation_id: source.generationId,
    source_bootstrap_protocol: source.bootstrapProtocol,
    source_marker_schema_version: 2,
    source_host_use_gate_version: 1,
    source_generation_lease_version: 2,
    source_flat_file_count: 22,
    source_flat_closure_sha256: "a".repeat(64),
    source_stable_wrapper_sha256: TARGET_STABLE_WRAPPER_SHA256
  }];
  json(fixture.contractPath, contract);
  fixture.contractSha256 = hashFile(fixture.contractPath);
}

function writeSlowProbeMaterializer(fixture, counterPath) {
  const quote = (value) => String(value).replace(/'/g, "''");
  write(fixture.materializerScript, [
    "param([string]$Action, [string]$ProjectRoot, [string]$PayloadRoot, [string]$OriginatingActionId, [string]$OriginatingOperationId)",
    "$origin = [ordered]@{ action = $Action; action_id = $OriginatingActionId; operation_id = $OriginatingOperationId } | ConvertTo-Json -Compress",
    `  [IO.File]::WriteAllText('${quote(counterPath + ".origin.json")}', $origin)`,
    "if ($Action -eq 'Probe') {",
    `  $counterPath = '${quote(counterPath)}'`,
    "  $count = if (Test-Path -LiteralPath $counterPath) { [int][IO.File]::ReadAllText($counterPath) } else { 0 }",
    "  [IO.File]::WriteAllText($counterPath, [string]($count + 1))",
    "  Start-Sleep -Milliseconds 2400",
    "}",
    "Write-Output '[PASS] synthetic slow materializer'",
    "exit 0",
    ""
  ].join("\r\n"));
}

function writeQueuedMaintenanceMaterializer(fixture, actionLogPath) {
  const quote = (value) => String(value).replace(/'/g, "''");
  write(fixture.materializerScript, [
    "param([string]$Action, [string]$ProjectRoot, [string]$PayloadRoot)",
    `  [IO.File]::AppendAllText('${quote(actionLogPath)}', $Action + [Environment]::NewLine)`,
    "if ($Action -eq 'Probe') { Start-Sleep -Milliseconds 2400 }",
    "Write-Output ('[PASS] synthetic queued materializer ' + $Action)",
    "exit 0",
    ""
  ].join("\r\n"));
}

function writeRecoveredOperationMaterializer(
  fixture,
  probeCounterPath,
  verifyCounterPath,
  observationPath,
  verifySucceeds) {
  const quote = (value) => String(value).replace(/'/g, "''");
  write(fixture.materializerScript, [
    "param([string]$Action, [string]$ProjectRoot, [string]$PayloadRoot)",
    "if ($Action -eq 'Probe') {",
    `  [IO.File]::WriteAllText('${quote(probeCounterPath)}', 'unexpected')`,
    "  Write-Error 'Recovered operation launched a replacement Probe.'",
    "  exit 9",
    "}",
    "if ($Action -eq 'Verify') {",
    "  if ([string]::IsNullOrWhiteSpace($env:RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS)) {",
    "    Write-Error 'Recovered Verify received no Supervisor operational observation.'",
    "    exit 12",
    "  }",
    "  $operational = $env:RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS | ConvertFrom-Json",
    "  if ($operational.schema_version -ne 1 -or $operational.state -cne 'core_ready' -or $operational.coordinator_failure_category -cne 'NONE') {",
    "    Write-Error 'Recovered Verify received an invalid Supervisor operational observation.'",
    "    exit 13",
    "  }",
    `  [IO.File]::WriteAllText('${quote(observationPath)}', ($operational | ConvertTo-Json -Depth 4 -Compress))`,
    `  $counterPath = '${quote(verifyCounterPath)}'`,
    "  $count = if (Test-Path -LiteralPath $counterPath) { [int][IO.File]::ReadAllText($counterPath) } else { 0 }",
    "  [IO.File]::WriteAllText($counterPath, [string]($count + 1))",
    verifySucceeds
      ? "  Write-Output '[PASS] synthetic recovered operation verification'"
      : "  Write-Error 'synthetic recovered operation verification rejection'",
    `  exit ${verifySucceeds ? 0 : 7}`,
    "}",
    "Write-Error 'Unexpected recovered operation action.'",
    "exit 8",
    ""
  ].join("\r\n"));
}

function writeCoordinatorReadmissionFixture(
  fixture,
  startCounterPath,
  materializerCounterPath,
  failureGatePath,
  failureMessage = "synthetic coordinator start failure") {
  const quote = (value) => String(value).replace(/'/g, "''");
  const scriptQuote = (value) => JSON.stringify(String(value));
  const coordinatorScriptContent = [
    "import fs from 'node:fs';",
    `const counterPath = ${scriptQuote(startCounterPath)};`,
    `const readyPath = ${scriptQuote(fixture.coordinatorReadyPath)};`,
    `const failureGatePath = ${scriptQuote(failureGatePath)};`,
    "const count = fs.existsSync(counterPath) ? Number(fs.readFileSync(counterPath, 'utf8')) : 0;",
    "fs.writeFileSync(counterPath, String(count + 1), 'utf8');",
    "if (fs.existsSync(failureGatePath)) {",
    "  fs.rmSync(failureGatePath, { force: true });",
    `  process.stderr.write(${scriptQuote(failureMessage)});`,
    "  process.exit(4);",
    "}",
    "fs.writeFileSync(readyPath, 'ready', 'utf8');",
    "process.stdout.write('[PASS] synthetic coordinator start\\n');",
    ""
  ].join("\r\n");
  write(fixture.coordinatorScript, coordinatorScriptContent);
  write(
    path.join(fixture.packageGenerationRoot, "coordinator", "codedb-watch-coordinator.mjs"),
    coordinatorScriptContent);
  for (const generationRoot of [fixture.packageGenerationRoot, fixture.projectGenerationRoot]) {
    const manifestPath = path.join(generationRoot, "generation-manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const entry = manifest.files.find((value) => value.path === "coordinator/codedb-watch-coordinator.mjs");
    assert.ok(entry, "Synthetic coordinator manifest entry is missing.");
    entry.sha256 = hashFile(path.join(generationRoot, "coordinator", "codedb-watch-coordinator.mjs"));
    json(manifestPath, manifest);
  }
  const projectGenerationManifestPath = path.join(
    fixture.projectGenerationRoot,
    "generation-manifest.json");
  const instanceManifestPath = path.join(fixture.instanceRoot, "instance.json");
  const instanceManifest = JSON.parse(fs.readFileSync(instanceManifestPath, "utf8"));
  instanceManifest.generation_manifest_sha256 = hashFile(projectGenerationManifestPath);
  json(instanceManifestPath, instanceManifest);
  const selection = JSON.parse(fs.readFileSync(fixture.selectionPath, "utf8"));
  selection.instance_manifest_sha256 = hashFile(instanceManifestPath);
  json(fixture.selectionPath, selection);
  write(fixture.materializerScript, [
    "param([string]$Action, [string]$ProjectRoot, [string]$PayloadRoot)",
    `if ($Action -eq 'Probe' -or $Action -eq 'Upgrade') {`,
    "  if ([string]::IsNullOrWhiteSpace($env:RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS)) {",
    "    Write-Error 'synthetic materializer received no Supervisor operational observation'",
    "    exit 10",
    "  }",
    "  $operational = $env:RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS | ConvertFrom-Json",
    "  if ($operational.schema_version -ne 1 -or $operational.state -cne 'core_ready' -or $operational.coordinator_failure_category -cne 'NONE') {",
    "    Write-Error 'synthetic materializer received an invalid operational observation'",
    "    exit 11",
    "  }",
    `  if (-not (Test-Path -LiteralPath '${quote(fixture.coordinatorReadyPath)}')) {`,
    "    Write-Error 'synthetic coordinator was not ensured before materializer'",
    "    exit 9",
    "  }",
    `  $counterPath = '${quote(materializerCounterPath)}'`,
    "  $count = if (Test-Path -LiteralPath $counterPath) { [int][IO.File]::ReadAllText($counterPath) } else { 0 }",
    "  [IO.File]::WriteAllText($counterPath, [string]($count + 1))",
    "  Write-Output ('[OPERATIONAL_OBSERVATION] ' + ($operational | ConvertTo-Json -Depth 4 -Compress))",
    "}",
    "Write-Output '[PASS] synthetic readmission materializer'",
    "exit 0",
    ""
  ].join("\r\n"));
}

function runSupervisor(fixture, command, extraEnv = {}, includeIdentity = true, additionalArguments = []) {
  const args = [
    supervisorScript,
    command,
    "--root", fixture.root,
    "--runtime", fixture.runtime,
    "--package-root", fixture.packageRoot
  ];
  args.push(...additionalArguments);
  if (includeIdentity) {
    args.push("--lifecycle-id", fixture.lifecycleId, "--supervisor-id", "harness");
  }
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: fixture.root,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, ...extraEnv }
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (chunk) => { stdout += String(chunk); });
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* test child only */ }
    }, 45000);
    child.once("error", (error) => {
      clearTimeout(timer);
      resolve({ status: 1, stdout, stderr: `${stderr}${error.message}`, timedOut });
    });
    child.once("close", (status) => {
      clearTimeout(timer);
      resolve({ status: timedOut ? 124 : (status ?? 1), stdout, stderr, timedOut });
    });
  });
}

async function verifyStableDefaultIdentity() {
  const fixture = createFixture(TARGET);
  try {
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start", {}, false);
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const status = await runSupervisor(fixture, "status", {}, false);
    assert.equal(status.status, 0, `${status.stdout}\n${status.stderr}`);
    assert.match(status.stdout, /\[OK\]/);
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyLegacyAndMismatchedRuntimeRejectedWithoutMutation() {
  const fixture = createFixture(TARGET);
  try {
    const legacy = await runSupervisor(
      fixture,
      "status",
      {},
      true,
      ["--runtime", fixture.legacyRuntime]);
    assert.notEqual(legacy.status, 0);
    assert.match(legacy.stderr, /Package-derived control namespace|control namespace/i);
    assert.equal(fs.existsSync(fixture.runtime), false);
    assert.equal(fs.existsSync(fixture.legacyRuntime), false);

    const mismatchedRuntime = path.join(
      fixture.root,
      "AIWork",
      ".runtime",
      "codedb",
      "control",
      "contracts",
      "other-contract",
      "v1",
      "supervisor");
    const mismatched = await runSupervisor(
      fixture,
      "status",
      {},
      true,
      ["--runtime", mismatchedRuntime]);
    assert.notEqual(mismatched.status, 0);
    assert.match(mismatched.stderr, /Package-derived control namespace|control namespace/i);
    assert.equal(fs.existsSync(mismatchedRuntime), false);

    // Daemon validation must fail before its error-evidence writer is allowed
    // to touch the caller-supplied legacy path.
    const daemon = await runSupervisor(
      fixture,
      "daemon",
      {},
      true,
      ["--runtime", fixture.legacyRuntime]);
    assert.notEqual(daemon.status, 0);
    assert.match(daemon.stderr, /Package-derived control namespace|control namespace/i);
    assert.equal(
      fs.existsSync(path.join(fixture.legacyRuntime, "supervisor-error.json")),
      false);
  } finally {
    await cleanupFixture(fixture);
  }
}

function requestPipe(pipeName, authToken, request, rawLineSink = null) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(pipeName);
    let buffer = "";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("IPC request timed out."));
    }, 5000);
    const finish = (callback, value) => {
      clearTimeout(timer);
      socket.destroy();
      callback(value);
    };
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify({ auth_token: authToken, ...request })}\n`));
    socket.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline >= 0) {
        try {
          const rawLine = buffer.slice(0, newline);
          const response = JSON.parse(rawLine);
          if (rawLineSink) rawLineSink(rawLine);
          finish(resolve, response);
        }
        catch (error) { finish(reject, error); }
      }
    });
    socket.on("error", (error) => finish(reject, error));
  });
}

async function waitForOperation(pipeName, authToken, operationId, timeoutMilliseconds = 15000) {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    const response = await requestPipe(
      pipeName,
      authToken,
      { command: "operation", operation_id: operationId });
    assert.equal(response.operation_id, operationId, "Supervisor operation identity changed while polling.");
    if (response.pending !== true) return response;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Supervisor operation ${operationId} did not reach a terminal state.`);
}

async function waitForManagerAction(pipeName, authToken, actionId, timeoutMilliseconds = 15000) {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    const response = await requestPipe(
      pipeName,
      authToken,
      { command: "manager_action_operation", action: actionId });
    if (response.pending !== true) return response;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Manager action ${actionId} did not reach a terminal state.`);
}

async function startCoordinator(fixture) {
  fixture.coordinatorServer = net.createServer((socket) => {
    socket.setEncoding("utf8");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      let request;
      try { request = JSON.parse(buffer.slice(0, newline)); }
      catch { socket.end(`${JSON.stringify({ ok: false, error_code: "INVALID_JSON" })}\n`); return; }
      if (request.auth_token !== fixture.coordinatorToken) {
        socket.end(`${JSON.stringify({ ok: false, error_code: "UNAUTHORIZED" })}\n`);
        return;
      }
      if (request.command === "stop") fixture.coordinatorStopRequested = true;
      const status = JSON.parse(fs.readFileSync(fixture.coordinatorStatePath, "utf8"));
      if (request.command === "status") {
        fixture.coordinatorStatusRequests += 1;
        if (fixture.coordinatorReadyPath) {
          status.provider_state = fs.existsSync(fixture.coordinatorReadyPath) ? "ready" : "starting";
        }
      }
      if (request.command === "query" && fixture.coordinatorRequestLogPath) {
        fs.appendFileSync(fixture.coordinatorRequestLogPath, "query\n", "utf8");
      }
      socket.end(`${JSON.stringify({
        ok: true,
        status,
        result: request.command === "query" ? { hits: ["query-served"] } : undefined
      })}\n`);
    });
  });
  await new Promise((resolve, reject) => {
    fixture.coordinatorServer.once("error", reject);
    fixture.coordinatorServer.listen(fixture.coordinatorPipe, resolve);
  });
}

async function waitForSupervisorExit(fixture, timeoutMilliseconds = 5000) {
  const statePath = path.join(fixture.runtime, "supervisor-state.json");
  const lockPath = path.join(fixture.runtime, "supervisor.lock");
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    if (!fs.existsSync(statePath) && !fs.existsSync(lockPath)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !fs.existsSync(statePath) && !fs.existsSync(lockPath);
}

async function waitForPath(filePath, timeoutMilliseconds = 5000) {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    if (fs.existsSync(filePath)) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return fs.existsSync(filePath);
}

async function waitForCondition(predicate, timeoutMilliseconds = 5000) {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return predicate();
}

function terminateFixtureSupervisor(state) {
  if (!Number.isInteger(state?.supervisor_pid) || state.supervisor_pid <= 0) return;
  try { process.kill(state.supervisor_pid); } catch { /* already gone */ }
}

async function stopFixtureCoordinator(fixture) {
  if (!fixture.coordinatorServer) return;
  const server = fixture.coordinatorServer;
  fixture.coordinatorServer = null;
  await new Promise((resolve) => server.close(resolve));
}

function isProcessAlive(child) {
  if (!child || !Number.isInteger(child.pid) || child.pid <= 0 || child.exitCode !== null)
    return false;
  try {
    process.kill(child.pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function stopTestProcess(child) {
  if (!isProcessAlive(child)) return;
  const closed = new Promise((resolve) => child.once("close", resolve));
  try { child.kill(); } catch { return; }
  await Promise.race([
    closed,
    new Promise((resolve) => setTimeout(resolve, 2000))
  ]);
}

async function removeFixtureRoot(root) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* retry transient Windows handles */ }
    if (!fs.existsSync(root)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function cleanupFixture(fixture) {
  try {
    if (fs.existsSync(path.join(fixture.runtime, "supervisor-state.json")))
      await runSupervisor(fixture, "stop");
  } catch { /* best effort for an intentionally invalid fixture */ }
  try { await waitForSupervisorExit(fixture); } catch { /* best effort */ }
  try {
    await stopFixtureCoordinator(fixture);
  } catch { /* best effort */ }
  await removeFixtureRoot(fixture.root);
}

async function verifyHappyPath(selected, expectedDisposition) {
  const fixture = createFixture(selected);
  let externalSentinel = null;
  try {
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    assert.match(started.stdout, /STARTED|ATTACHED/);

    const supervisorState = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    assert.equal(supervisorState.schema_version, 3);
    assert.equal(supervisorState.protocol_version, 1);
    assert.equal(supervisorState.project_identity, projectIdentity(fixture.root));
    assert.equal(supervisorState.control_contract_id, CONTROL_CONTRACT.id);
    assert.equal(supervisorState.control_contract_version, CONTROL_CONTRACT.version);
    assert.equal(supervisorState.control_contract_schema_version, CONTROL_CONTRACT.schemaVersion);
    assert.equal(supervisorState.control_contract_sha256, CONTROL_CONTRACT.sha256);
    assert.equal(supervisorState.control_namespace, fixture.runtime);
    assert.equal(supervisorState.owner_identity_version, 2);
    assert.equal(supervisorState.activation_epoch, fixture.activationEpoch);
    assert.equal(supervisorState.runtime, fixture.runtime);
    assert.equal(supervisorState.target_generation_id, TARGET.generationId);
    assert.equal(supervisorState.selected_generation_id, selected.generationId);
    assert.equal(supervisorState.selected_instance_id, fixture.instanceId);
    assert.equal(supervisorState.generation_id, selected.generationId);
    assert.equal(supervisorState.runtime_contract_sha256, fixture.contractSha256);
    assert.equal(supervisorState.supervisor_protocol_version, 3);
    assert.equal(supervisorState.generation_disposition, expectedDisposition);
    assert.equal(supervisorState.pipe_name, expectedSupervisorPipe(fixture.root, fixture.runtime));

    const reattached = await runSupervisor(fixture, "start");
    assert.equal(reattached.status, 0, `${reattached.stdout}\n${reattached.stderr}`);
    assert.match(reattached.stdout, /ATTACHED/);
    const reattachedState = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    assert.equal(
      reattachedState.supervisor_pid,
      supervisorState.supervisor_pid,
      "Domain-reload-style reconnect must preserve the healthy Supervisor PID.");

    const status = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "status" });
    assert.equal(status.ok, true);
    assert.equal(status.status.readiness_state, "core_ready");
    assert.equal(status.status.provider_start_phase, "ready");
    assert.equal(status.status.supervisor_schema_version, 3);
    assert.equal(status.status.operational_readiness.schema_version, 1);
    assert.equal(status.status.operational_readiness.state, "core_ready");
    assert.equal(status.status.operational_readiness.reason_code, "COORDINATOR_OPERATIONAL");
    assert.equal(status.status.operational_readiness.coordinator_failure_category, "NONE");
    assert.equal(status.status.operational_readiness.owner_epoch, supervisorState.owner_epoch);
    assert.equal(status.status.operational_readiness.supervisor_pid, supervisorState.supervisor_pid);
    assert.equal(status.status.generation_disposition, expectedDisposition);
    assert.equal(status.status.control_namespace, fixture.runtime);
    assert.equal(status.status.owner_identity_version, 2);
    assert.equal(status.status.activation_epoch, fixture.activationEpoch);
    assert.equal(status.status.operational_readiness.owner_identity_version, 2);
    assert.equal(status.status.operational_readiness.activation_epoch, fixture.activationEpoch);

    const query = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "query", query: "status" });
    assert.equal(query.ok, true);
    assert.deepEqual(query.result.hits, ["query-served"]);

    const [first, second] = await Promise.all([
      requestPipe(supervisorState.pipe_name, supervisorState.auth_token, { command: "reconcile" }),
      requestPipe(supervisorState.pipe_name, supervisorState.auth_token, { command: "reconcile" })
    ]);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(first.accepted, true);
    assert.equal(first.pending, true);
    assert.equal(second.operation_id, first.operation_id);
    assert.equal(second.reused, true);
    const reconciled = await waitForOperation(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      first.operation_id);
    assert.equal(reconciled.ok, true, reconciled.error || "Reconcile operation failed.");
    assert.equal(reconciled.pending, false);

    const unauthorized = await requestPipe(
      supervisorState.pipe_name,
      "wrong-token",
      { command: "status" });
    assert.equal(unauthorized.ok, false);
    assert.equal(unauthorized.error_code, "UNAUTHORIZED");

    const unauthorizedShutdown = await requestPipe(
      supervisorState.pipe_name,
      "wrong-token",
      { command: "shutdown", expected_lifecycle_id: fixture.lifecycleId });
    assert.equal(unauthorizedShutdown.ok, false);
    assert.equal(unauthorizedShutdown.error_code, "UNAUTHORIZED");
    assert.equal(fs.existsSync(path.join(fixture.runtime, "supervisor-state.json")), true);

    const wrongLifecycleShutdown = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "shutdown", expected_lifecycle_id: `${fixture.lifecycleId}-wrong` });
    assert.equal(wrongLifecycleShutdown.ok, false);
    assert.equal(wrongLifecycleShutdown.error_code, "LIFECYCLE_MISMATCH");
    assert.equal(fixture.coordinatorStopRequested, false);

    externalSentinel = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      { cwd: fixture.root, stdio: "ignore", windowsHide: true });
    assert.equal(isProcessAlive(externalSentinel), true);

    const stopped = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "shutdown", expected_lifecycle_id: fixture.lifecycleId });
    assert.equal(stopped.ok, true, stopped.error || "Authenticated final shutdown failed.");
    assert.equal(await waitForSupervisorExit(fixture), true);
    assert.equal(fixture.coordinatorStopRequested, true);
    assert.equal(isProcessAlive(externalSentinel), true, "Supervisor shutdown signalled an unrelated process.");
  } finally {
    await stopTestProcess(externalSentinel);
    await cleanupFixture(fixture);
  }
}

async function verifyAsynchronousMaterializerOperation() {
  const fixture = createFixture(TARGET);
  const counterPath = path.join(fixture.root, "slow-probe-count.txt");
  try {
    writeSlowProbeMaterializer(fixture, counterPath);
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const supervisorState = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));

    const admittedAt = Date.now();
    const accepted = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "materialize", action: "Probe", request_id: "slow-probe-1" });
    const admissionMilliseconds = Date.now() - admittedAt;
    assert.equal(accepted.ok, true, accepted.error || "Slow Probe was not admitted.");
    assert.equal(accepted.accepted, true);
    assert.equal(accepted.pending, true);
    assert.ok(
      admissionMilliseconds < 1500,
      `Slow Probe held the IPC request for ${admissionMilliseconds} ms.`);

    const reattached = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "materialize", action: "Probe", request_id: "slow-probe-2" });
    assert.equal(reattached.ok, true);
    assert.equal(reattached.reused, true);
    assert.equal(reattached.operation_id, accepted.operation_id);

    const completed = await waitForOperation(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      accepted.operation_id);
    assert.equal(completed.ok, true, completed.error || "Slow Probe failed.");
    assert.equal(completed.pending, false);
    assert.equal(completed.result.exit_code, 0);
    assert.match(completed.result.stdout, /synthetic slow materializer/);
    assert.equal(fs.readFileSync(counterPath, "utf8"), "1");

    const persisted = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    assert.equal(persisted.operation.operation_id, accepted.operation_id);
    assert.equal(persisted.operation.state, "completed");
    const durableOperation = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "operation.json"),
      "utf8"));
    assert.equal(durableOperation.operation_id, accepted.operation_id);
    assert.equal(durableOperation.state, "completed");

    write(fixture.materializerScript, [
      "param([string]$Action, [string]$ProjectRoot, [string]$PayloadRoot)",
      "Write-Error 'synthetic terminal failure'",
      "exit 4",
      ""
    ].join("\r\n"));
    const failedAdmission = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "materialize", action: "Verify", request_id: "failed-verify" });
    assert.equal(failedAdmission.ok, true);
    assert.equal(failedAdmission.pending, true);
    const failed = await waitForOperation(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      failedAdmission.operation_id);
    assert.equal(failed.ok, false);
    assert.equal(failed.pending, false);
    assert.equal(failed.error_code, "SUPERVISOR_COMMAND_FAILED");
    assert.equal(failed.result.exit_code, 4);
    assert.match(failed.error, /synthetic terminal failure/);
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyManagerActionOperationCorrelation() {
  const fixture = createFixture(TARGET);
  const counterPath = path.join(fixture.root, "manager-action-probe-count.txt");
  const actionId = crypto.randomBytes(16).toString("hex");
  const conflictingActionId = crypto.randomBytes(16).toString("hex");
  const unrelatedActionId = crypto.randomBytes(16).toString("hex");
  try {
    writeSlowProbeMaterializer(fixture, counterPath);
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    let state = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));

    // Treat the acceptance response as lost: recovery uses only the durable
    // action correlation, never the operation id from this response.
    await requestPipe(state.pipe_name, state.auth_token, {
      command: "materialize",
      action: "Probe",
      request_id: crypto.randomBytes(16).toString("hex"),
      manager_action_id: actionId
    });
    const observed = await requestPipe(state.pipe_name, state.auth_token, {
      command: "manager_action_operation",
      action: actionId
    });
    assert.equal(observed.accepted, true);
    assert.equal(observed.operation.manager_action_id, actionId);

    const conflicting = await requestPipe(state.pipe_name, state.auth_token, {
      command: "materialize",
      action: "Probe",
      request_id: crypto.randomBytes(16).toString("hex"),
      manager_action_id: conflictingActionId
    });
    assert.equal(conflicting.ok, false);
    assert.equal(conflicting.error_code, "OPERATION_OWNED_BY_ANOTHER_ACTION");

    const terminal = await waitForManagerAction(state.pipe_name, state.auth_token, actionId);
    assert.equal(terminal.ok, true, terminal.error || "Manager action operation failed.");
    assert.equal(terminal.operation.manager_action_id, actionId);
    assert.equal(fs.readFileSync(counterPath, "utf8"), "1");
    assert.deepEqual(JSON.parse(fs.readFileSync(counterPath + ".origin.json", "utf8")), {
      action: "Probe",
      action_id: actionId,
      operation_id: terminal.operation_id
    }, "The Supervisor must forward the original Manager action and operation identities to the child boundary.");

    const unrelated = await requestPipe(state.pipe_name, state.auth_token, {
      command: "materialize",
      action: "Verify",
      request_id: crypto.randomBytes(16).toString("hex"),
      manager_action_id: unrelatedActionId
    });
    assert.equal(unrelated.accepted, true);
    await waitForOperation(state.pipe_name, state.auth_token, unrelated.operation_id);
    const afterUnrelated = await requestPipe(state.pipe_name, state.auth_token, {
      command: "manager_action_operation",
      action: actionId
    });
    assert.equal(afterUnrelated.operation_id, terminal.operation_id);
    assert.equal(afterUnrelated.pending, false);

    const stopped = await runSupervisor(fixture, "stop");
    assert.equal(stopped.status, 0, `${stopped.stdout}\n${stopped.stderr}`);
    assert.equal(await waitForSupervisorExit(fixture), true);
    const restarted = await runSupervisor(fixture, "start");
    assert.equal(restarted.status, 0, `${restarted.stdout}\n${restarted.stderr}`);
    const eventLines = fs.readFileSync(
      path.join(fixture.runtime, "supervisor-events.jsonl"), "utf8")
      .trimEnd().split("\n").map((line) => JSON.parse(line));
    let sessionSequence = 0;
    let sessionCount = 0;
    for (const event of eventLines) {
      if (event.sequence === 1) {
        assert.equal(event.event, "supervisor_started");
        sessionCount += 1;
      } else {
        assert.equal(event.sequence, sessionSequence + 1);
      }
      sessionSequence = event.sequence;
    }
    assert.ok(sessionCount >= 2, "Restart must append a second session to the existing event stream.");
    state = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    const afterRestart = await requestPipe(state.pipe_name, state.auth_token, {
      command: "manager_action_operation",
      action: actionId
    });
    assert.equal(afterRestart.operation_id, terminal.operation_id);
    assert.equal(afterRestart.pending, false);
    assert.equal(afterRestart.result.exit_code, 0);
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyQueryFirstBoundedMaintenanceQueue() {
  const fixture = createFixture(TARGET);
  const orderPath = path.join(fixture.root, "request-queue-order.txt");
  try {
    writeQueuedMaintenanceMaterializer(fixture, orderPath);
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const supervisorState = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    fixture.coordinatorRequestLogPath = orderPath;

    const active = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "materialize", action: "Probe", request_id: "queue-active-probe" });
    assert.equal(active.ok, true, active.error || "Probe was not accepted by the Supervisor queue.");
    assert.equal(active.pending, true);
    assert.equal(await waitForCondition(() =>
      fs.existsSync(orderPath) && fs.readFileSync(orderPath, "utf8").includes("Probe")), true);

    const queued = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "materialize", action: "Verify", request_id: "queue-pending-verify-1" });
    assert.equal(queued.ok, true, queued.error || "Verify was not queued behind the active Probe.");
    assert.equal(queued.pending, true);
    assert.equal(queued.operation.state, "queued");
    assert.equal(queued.operation.owner_epoch, supervisorState.owner_epoch);
    assert.notEqual(queued.operation_id, active.operation_id);

    const duplicate = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "materialize", action: "Verify", request_id: "queue-pending-verify-2" });
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.reused, true);
    assert.equal(duplicate.operation_id, queued.operation_id);

    const overflow = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "reconcile", request_id: "queue-overflow-reconcile" });
    assert.equal(overflow.ok, false);
    assert.equal(overflow.accepted, false);
    assert.equal(overflow.error_code, "SUPERVISOR_QUEUE_FULL");

    const queriedAt = Date.now();
    const query = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "query", query: "queue-priority", request_id: "queue-priority-query" });
    assert.equal(query.ok, true, query.error || "Query was not served while maintenance was pending.");
    assert.deepEqual(query.result.hits, ["query-served"]);
    assert.ok(Date.now() - queriedAt < 1500, "Query waited for queued maintenance admission.");

    const queuedObservation = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "operation", operation_id: queued.operation_id });
    assert.equal(queuedObservation.pending, true);
    assert.equal(queuedObservation.operation.state, "queued");

    const activeResult = await waitForOperation(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      active.operation_id,
      15000);
    assert.equal(activeResult.ok, true, activeResult.error || "Active Probe failed.");
    const queuedResult = await waitForOperation(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      queued.operation_id,
      15000);
    assert.equal(queuedResult.ok, true, queuedResult.error || "Queued Verify failed.");

    const order = fs.readFileSync(orderPath, "utf8").trim().split(/\r?\n/);
    assert.deepEqual(
      order,
      ["Probe", "query", "Verify"],
      "Query did not run before the pending maintenance operation or queued work ran more than once.");

    const rejected = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "maintenance", action: "CallerProvidedScript", request_id: "maintenance-unsupported" });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error_code, "INVALID_ARGUMENT");

    for (const action of [
      "RefreshIfStale",
      "RefreshIndex",
      "BuildShaderAdapter",
      "CleanIndex",
      "RebuildIndex"
    ]) {
      const admitted = await requestPipe(
        supervisorState.pipe_name,
        supervisorState.auth_token,
        { command: "maintenance", action, request_id: `maintenance-${action}` });
      assert.equal(admitted.ok, true, admitted.error || `${action} was not admitted.`);
      assert.equal(admitted.pending, true);
      assert.equal(admitted.operation.name, `maintenance:${action}`);
      assert.equal(admitted.operation.lane, "maintenance");
      const completed = await waitForOperation(
        supervisorState.pipe_name,
        supervisorState.auth_token,
        admitted.operation_id);
      assert.equal(completed.ok, true, completed.error || `${action} failed.`);
      assert.match(completed.result.stdout, new RegExp(`synthetic ${action}`));
    }
  } finally {
    await cleanupFixture(fixture);
  }
}

function loadSupervisorSnapshotPredicates() {
  const lines = fs.readFileSync(supervisorScript, "utf8").split(/\r?\n/);
  const functionSource = (name) => {
    const start = lines.findIndex((line) => line.startsWith(`function ${name}(`));
    assert.notEqual(start, -1, `Missing production predicate ${name}.`);
    const next = lines.findIndex((line, index) => index > start
      && /^(?:async )?function |^await main\(/.test(line));
    assert.notEqual(next, -1, `Missing boundary after production predicate ${name}.`);
    return lines.slice(start, next).join("\n");
  };
  const constantSource = (name) => {
    const line = lines.find((value) => value.startsWith(`const ${name} = `));
    assert.ok(line, `Missing production constant ${name}.`);
    return line;
  };
  const fieldsStart = lines.findIndex((line) => line.startsWith("const OPERATIONAL_READINESS_FIELDS = "));
  const fieldsEnd = lines.findIndex((line, index) => index > fieldsStart
    && line.startsWith("const { command, options }"));
  assert.ok(fieldsStart >= 0 && fieldsEnd > fieldsStart);
  const categoriesStart = lines.findIndex((line) => line.startsWith("const COORDINATOR_FAILURE_CATEGORIES = "));
  const categoriesEnd = lines.findIndex((line, index) => index > categoriesStart && line.startsWith("const "));
  assert.ok(categoriesStart >= 0 && categoriesEnd > categoriesStart);
  return vm.runInNewContext([
    constantSource("SUPERVISOR_PROTOCOL_VERSION"),
    constantSource("OPERATIONAL_READINESS_SCHEMA_VERSION"),
    constantSource("OPERATIONAL_READINESS_MAX_AGE_MS"),
    lines.slice(categoriesStart, categoriesEnd).join("\n"),
    lines.slice(fieldsStart, fieldsEnd).join("\n"),
    ...["requireObject", "validId", "pathsEqual", "stableSupervisorIdentityMatches",
      "validateOperationalReadinessObservation", "authenticatedStatusMatches"].map(functionSource),
    "({ identityMatches: stableSupervisorIdentityMatches, matches: authenticatedStatusMatches })"
  ].join("\n"), { path, process: { platform: process.platform } }, { timeout: 1000 });
}

function verifySnapshotPredicateBoundaries(predicates, state, status) {
  const previous = state.operational_readiness;
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const sameSnapshot = { ...status, operational_readiness: clone(previous) };
  assert.equal(predicates.matches(state, sameSnapshot), true, "Identical snapshot must remain admissible.");
  const rejected = (label, mutate) => {
    const changed = clone(sameSnapshot);
    mutate(changed);
    assert.equal(predicates.matches(state, changed), false, `${label} unexpectedly passed.`);
  };
  rejected("owner mismatch", (value) => { value.owner_epoch = crypto.randomBytes(16).toString("hex"); });
  rejected("selection mismatch", (value) => { value.selected_instance_id = crypto.randomBytes(16).toString("hex"); });
  rejected("same-revision conflict", (value) => { value.operational_readiness.detail = "Conflicting snapshot."; });
  rejected("revision regression", (value) => { value.operational_readiness.revision = previous.revision - 1; });
  rejected("reused observation ID", (value) => { value.operational_readiness.revision += 1; });
  rejected("timestamp regression", (value) => {
    value.operational_readiness = clone(status.operational_readiness);
    value.operational_readiness.observed_at_utc = new Date(Date.parse(previous.observed_at_utc) - 1).toISOString();
  });
  rejected("foreign readiness owner", (value) => {
    value.operational_readiness = clone(status.operational_readiness);
    value.operational_readiness.owner_epoch = crypto.randomBytes(16).toString("hex");
  });
  rejected("unknown readiness field", (value) => { value.operational_readiness.unknown = true; });
  const staleState = clone(state);
  staleState.operational_readiness.observed_at_utc = new Date(Date.now() - 31000).toISOString();
  assert.equal(predicates.matches(staleState, {
    ...status, operational_readiness: clone(staleState.operational_readiness)
  }), false, "Stale authenticated snapshot unexpectedly passed.");
}

async function verifyOwnerEvidenceAndSingleStarter() {
  const fixture = createFixture(TARGET);
  try {
    await startCoordinator(fixture);
    const [first, second] = await Promise.all([
      runSupervisor(fixture, "start", { RICE_CODEDB_SUPERVISOR_LISTEN_DELAY_MS: "1200" }),
      new Promise((resolve) => setTimeout(
        () => resolve(runSupervisor(fixture, "start")),
        150))
    ]);
    assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
    assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
    assert.match(first.stdout + second.stdout, /STARTED|ATTACHED/);
    const state = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    assert.equal(state.schema_version, 3);
    assert.equal(state.evidence_schema_version, 1);
    assert.equal(state.publication_phase, "listening");
    assert.equal(typeof state.owner_epoch, "string");
    assert.equal(state.owner_evidence.pid, state.supervisor_pid);
    assert.match(state.owner_evidence.process_start_identity, /^\d+$/);
    assert.match(state.owner_evidence.argv_sha256, /^[0-9a-f]{64}$/);
    assert.match(state.owner_evidence.command_line_sha256, /^[0-9a-f]{64}$/);
    assert.equal(
      [first.stdout, second.stdout].filter((output) => output.includes("STARTED")).length,
      1,
      "Concurrent starters must converge on one daemon rather than publish two STARTED owners.");

    const predicates = loadSupervisorSnapshotPredicates();
    await requestPipe(state.pipe_name, state.auth_token, { command: "status" });
    assert.equal(await waitForCondition(() => {
      const current = JSON.parse(fs.readFileSync(path.join(fixture.runtime, "supervisor-state.json"), "utf8"));
      return current.operational_readiness.revision > state.operational_readiness.revision;
    }), true, "Normal refresh did not advance the readiness snapshot.");
    const refreshed = await requestPipe(state.pipe_name, state.auth_token, { command: "status" });
    assert.equal(refreshed.ok, true);
    assert.equal(refreshed.status.command_line_sha256,
      state.owner_evidence.command_line_sha256,
      "Public status must bind the authenticated owner command line.");
    const stableOwnerMatches = predicates.identityMatches(state, refreshed.status);
    const readinessSnapshotEqual = state.operational_readiness.observation_id
        === refreshed.status.operational_readiness.observation_id
      && state.operational_readiness.revision === refreshed.status.operational_readiness.revision;
    assert.equal(stableOwnerMatches, true, "Normal refresh changed the stable owner.");
    assert.equal(readinessSnapshotEqual, false, "Fixture did not exercise the original exact-snapshot rejection.");
    assert.equal(predicates.matches(state, refreshed.status), true, "Same owner with advanced readiness was rejected.");
    verifySnapshotPredicateBoundaries(predicates, state, refreshed.status);
    const attached = await runSupervisor(fixture, "start");
    assert.equal(attached.status, 0, "Same owner did not remain admissible after refresh.");
    assert.match(attached.stdout, /ATTACHED/);
    const finalState = JSON.parse(fs.readFileSync(path.join(fixture.runtime, "supervisor-state.json"), "utf8"));
    assert.equal(predicates.identityMatches(state, finalState), true, "Refresh reconnect changed the stable owner.");
    console.log(`[EVIDENCE] owner_refresh stable_owner_match=${stableOwnerMatches} readiness_snapshot_equal=${readinessSnapshotEqual} advanced_snapshot_admitted=true concurrent_started_count=1 negative_snapshot_boundaries=PASS`);
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyProvenStaleOwnerTakeover() {
  const fixture = createFixture(TARGET);
  try {
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const statePath = path.join(fixture.runtime, "supervisor-state.json");
    const lockPath = path.join(fixture.runtime, "supervisor.lock");
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    try { process.kill(state.supervisor_pid); } catch { /* fixture owner may already have exited */ }
    assert.equal(await waitForCondition(
      () => !isProcessAlive({ pid: state.supervisor_pid, exitCode: null }),
      5000), true);
    const deadPid = 999999;
    state.supervisor_pid = deadPid;
    state.owner_evidence.pid = deadPid;
    state.operational_readiness.supervisor_pid = deadPid;
    assert.equal(
      state.operational_readiness.supervisor_pid,
      state.supervisor_pid,
      "Stale-owner fixture readiness must remain bound to the synthetic dead Supervisor PID.");
    fs.writeFileSync(statePath, jsonText(state), "utf8");
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    lock.supervisor_pid = deadPid;
    lock.owner_evidence.pid = deadPid;
    fs.writeFileSync(lockPath, jsonText(lock), "utf8");

    assert.equal(state.owner_epoch, lock.owner_epoch);
    assert.equal(state.owner_evidence.process_start_identity, lock.owner_evidence.process_start_identity);
    assert.equal(state.owner_evidence.executable_path.toLowerCase(), lock.owner_evidence.executable_path.toLowerCase());
    assert.equal(state.owner_evidence.argv_sha256, lock.owner_evidence.argv_sha256);
    assert.equal(state.owner_evidence.command_line_sha256, lock.owner_evidence.command_line_sha256);
    assert.equal(state.pipe_name, lock.pipe_name);
    assert.equal(state.selected_instance_id, lock.selected_instance_id);
    assert.equal(state.selected_generation_id, lock.selected_generation_id);
    assert.equal(state.runtime_contract_sha256, lock.runtime_contract_sha256);

    const recovered = await runSupervisor(fixture, "start");
    assert.equal(recovered.status, 0, `${recovered.stdout}\n${recovered.stderr}`);
    const current = JSON.parse(fs.readFileSync(statePath, "utf8"));
    assert.notEqual(current.supervisor_pid, deadPid);
    assert.notEqual(current.owner_epoch, state.owner_epoch);
    assert.ok(
      fs.readdirSync(fixture.runtime).some((name) => name.startsWith("supervisor-state.json.stale.")),
      "Stale state must be quarantined instead of deleted in place.");
    assert.ok(
      fs.readdirSync(fixture.runtime).some((name) => name.startsWith("supervisor.lock.stale.")),
      "Stale lock must be quarantined instead of silently removed.");
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyPidReuseIsAmbiguousAndNeverStopped() {
  const fixture = createFixture(TARGET);
  let sentinel = null;
  try {
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const statePath = path.join(fixture.runtime, "supervisor-state.json");
    const lockPath = path.join(fixture.runtime, "supervisor.lock");
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    try { process.kill(state.supervisor_pid); } catch { /* fixture owner may already have exited */ }
    assert.equal(await waitForCondition(
      () => !isProcessAlive({ pid: state.supervisor_pid, exitCode: null }),
      5000), true);
    sentinel = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      cwd: fixture.root,
      stdio: "ignore",
      windowsHide: true
    });
    assert.equal(isProcessAlive(sentinel), true);
    state.supervisor_pid = sentinel.pid;
    state.owner_evidence.pid = sentinel.pid;
    fs.writeFileSync(statePath, jsonText(state), "utf8");
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    lock.supervisor_pid = sentinel.pid;
    lock.owner_evidence.pid = sentinel.pid;
    fs.writeFileSync(lockPath, jsonText(lock), "utf8");

    const blocked = await runSupervisor(fixture, "start");
    assert.notEqual(blocked.status, 0, `${blocked.stdout}\n${blocked.stderr}`);
    assert.match(blocked.stderr, /live but its start identity|invalid|ambiguous/i);
    assert.equal(isProcessAlive(sentinel), true, "PID-reused unrelated process must remain alive.");
    const unchanged = JSON.parse(fs.readFileSync(statePath, "utf8"));
    assert.equal(unchanged.supervisor_pid, sentinel.pid);

    // An empty Windows process-start identity is not evidence of a stale
    // owner. It must remain invalid/ambiguous and must not permit takeover.
    state.owner_evidence.process_start_identity = "";
    fs.writeFileSync(statePath, jsonText(state), "utf8");
    lock.owner_evidence.process_start_identity = "";
    fs.writeFileSync(lockPath, jsonText(lock), "utf8");
    const emptyIdentity = await runSupervisor(fixture, "status");
    assert.notEqual(emptyIdentity.status, 0);
    assert.match(emptyIdentity.stderr, /invalid|ambiguous|identity/i);
    assert.equal(isProcessAlive(sentinel), true, "Invalid empty process identity must not stop the sentinel.");
  } finally {
    await stopTestProcess(sentinel);
    await cleanupFixture(fixture);
  }
}

async function verifyOperationReattachesAfterSupervisorLoss() {
  const fixture = createFixture(TARGET);
  try {
    const counterPath = path.join(fixture.root, "crash-recovery-probe-count.txt");
    writeSlowProbeMaterializer(fixture, counterPath);
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const statePath = path.join(fixture.runtime, "supervisor-state.json");
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    const accepted = await requestPipe(
      state.pipe_name,
      state.auth_token,
      { command: "materialize", action: "Probe", request_id: "crash-recovery-1" });
    assert.equal(accepted.pending, true);
    const operationPath = path.join(fixture.runtime, "operation.json");
    assert.equal(await waitForPath(operationPath), true);
    assert.equal(await waitForCondition(() => {
      try { return JSON.parse(fs.readFileSync(operationPath, "utf8")).child?.pid > 0; }
      catch { return false; }
    }), true, fs.readFileSync(operationPath, "utf8"));
    try { process.kill(state.supervisor_pid); } catch { /* fixture owner may already have exited */ }
    assert.equal(await waitForCondition(() => !isProcessAlive({ pid: state.supervisor_pid, exitCode: null }), 5000), true);

    const restarted = await runSupervisor(fixture, "start");
    assert.equal(restarted.status, 0, `${restarted.stdout}\n${restarted.stderr}`);
    const current = JSON.parse(fs.readFileSync(statePath, "utf8"));
    const completed = await waitForOperation(current.pipe_name, current.auth_token, accepted.operation_id, 15000);
    assert.equal(completed.operation_id, accepted.operation_id);
    assert.equal(completed.pending, false);
    assert.equal(fs.readFileSync(counterPath, "utf8"), "1", "Recovery must not launch a second materializer child.");
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyMissingChildEvidenceBlocksBlindRetry() {
  const fixture = createFixture(TARGET);
  try {
    const counterPath = path.join(fixture.root, "missing-child-retry-count.txt");
    writeSlowProbeMaterializer(fixture, counterPath);
    const operationId = crypto.randomUUID().replaceAll("-", "");
    json(path.join(fixture.runtime, "operation.json"), {
      schema_version: 1,
      managed_by: "com.rice.ai-codedb",
      operation_id: operationId,
      key: JSON.stringify(["materialize:Probe", "Probe", false, "", false, false, "", 0, ""]),
      request_id: "crash-before-child-evidence",
      name: "materialize:Probe",
      lane: "maintenance",
      state: "running",
      phase: "admitted",
      owner_epoch: crypto.randomUUID().replaceAll("-", ""),
      project_identity: projectIdentity(fixture.root),
      root: fixture.root,
      runtime: fixture.runtime,
      selected_instance_id: fixture.instanceId,
      selected_generation_id: TARGET.generationId,
      runtime_contract_sha256: fixture.contractSha256,
      child: null,
      started_at_utc: new Date().toISOString()
    });

    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const state = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    const terminal = await waitForOperation(
      state.pipe_name,
      state.auth_token,
      operationId);
    assert.equal(terminal.pending, false);
    assert.equal(terminal.ok, false);
    assert.match(terminal.error, /before its child identity was durably recorded/i);
    assert.equal(
      fs.existsSync(counterPath),
      false,
      "A recovered operation without child identity must never launch a replacement materializer.");
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyRecordedChildAlreadyAbsentFailsClosed() {
  const fixture = createFixture(TARGET);
  try {
    const counterPath = path.join(fixture.root, "absent-recorded-child-retry-count.txt");
    const verifyCounterPath = path.join(fixture.root, "absent-recorded-child-verify-count.txt");
    const observationPath = path.join(fixture.root, "absent-recorded-child-operational-observation.json");
    const operationId = crypto.randomUUID().replaceAll("-", "");
    const absentPid = 2147483647;
    assert.equal(
      isProcessAlive({ pid: absentPid, exitCode: null }),
      false,
      "The reserved fixture PID must be absent before recovery starts.");
    writeRecoveredOperationMaterializer(fixture, counterPath, verifyCounterPath, observationPath, false);
    json(path.join(fixture.runtime, "operation.json"), {
      schema_version: 1,
      managed_by: "com.rice.ai-codedb",
      operation_id: operationId,
      key: JSON.stringify(["materialize:Probe", "Probe", false, "", false, false, "", 0, ""]),
      request_id: "recorded-child-already-absent",
      name: "materialize:Probe",
      lane: "maintenance",
      state: "running",
      phase: "child_running",
      owner_epoch: crypto.randomUUID().replaceAll("-", ""),
      project_identity: projectIdentity(fixture.root),
      root: fixture.root,
      runtime: fixture.runtime,
      selected_instance_id: fixture.instanceId,
      selected_generation_id: TARGET.generationId,
      runtime_contract_sha256: fixture.contractSha256,
      child: {
        schema_version: 1,
        pid: absentPid,
        process_start_identity: "1",
        executable_path: path.resolve(process.execPath),
        argv_sha256: "a".repeat(64),
        command_line_sha256: "b".repeat(64),
        command: process.execPath,
        normalized_argv: ["synthetic-absent-child"]
      },
      started_at_utc: new Date().toISOString()
    });

    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const state = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    const terminal = await waitForOperation(
      state.pipe_name,
      state.auth_token,
      operationId);

    assert.equal(terminal.pending, false);
    assert.equal(terminal.ok, false);
    assert.match(
      terminal.error,
      /could not be verified/i);
    assert.equal(
      fs.existsSync(counterPath),
      false,
      "An absent recorded child must never launch a replacement materializer.");
    assert.equal(fs.readFileSync(verifyCounterPath, "utf8"), "1");
    const recoveredObservation = JSON.parse(fs.readFileSync(observationPath, "utf8"));
    const terminalObservation = terminal.status.operational_readiness;
    assert.deepEqual(recoveredObservation, terminalObservation);
    assert.equal(terminalObservation.observation_id, recoveredObservation.observation_id);
    assert.equal(terminalObservation.revision, recoveredObservation.revision);
    assert.equal(terminalObservation.owner_epoch, state.owner_epoch);
    assert.equal(terminalObservation.selected_instance_id, fixture.instanceId);
    assert.equal(terminalObservation.selected_generation_id, TARGET.generationId);
    assert.ok(
      fixture.coordinatorStatusRequests > 0,
      "Coordinator status must be established before persisted operation recovery.");
    const durable = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "operation.json"),
      "utf8"));
    assert.equal(durable.operation_id, operationId);
    assert.equal(durable.state, "failed");
    assert.match(
      durable.error,
      /could not be verified/i);
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyRecordedChildAlreadyAbsentUsesAuthoritativeVerifier() {
  const fixture = createFixture(TARGET);
  try {
    const probeCounterPath = path.join(fixture.root, "verified-absent-child-probe-count.txt");
    const verifyCounterPath = path.join(fixture.root, "verified-absent-child-verify-count.txt");
    const observationPath = path.join(fixture.root, "verified-absent-child-operational-observation.json");
    const operationId = crypto.randomUUID().replaceAll("-", "");
    const absentPid = 2147483647;
    assert.equal(
      isProcessAlive({ pid: absentPid, exitCode: null }),
      false,
      "The reserved fixture PID must be absent before recovery starts.");
    writeRecoveredOperationMaterializer(fixture, probeCounterPath, verifyCounterPath, observationPath, true);
    json(path.join(fixture.runtime, "operation.json"), {
      schema_version: 1,
      managed_by: "com.rice.ai-codedb",
      operation_id: operationId,
      key: JSON.stringify(["materialize:Probe", "Probe", false, "", false, false, "", 0, ""]),
      request_id: "recorded-child-verified-after-exit",
      name: "materialize:Probe",
      lane: "maintenance",
      state: "running",
      phase: "child_running",
      owner_epoch: crypto.randomUUID().replaceAll("-", ""),
      project_identity: projectIdentity(fixture.root),
      root: fixture.root,
      runtime: fixture.runtime,
      selected_instance_id: fixture.instanceId,
      selected_generation_id: TARGET.generationId,
      runtime_contract_sha256: fixture.contractSha256,
      child: {
        schema_version: 1,
        pid: absentPid,
        process_start_identity: "1",
        executable_path: path.resolve(process.execPath),
        argv_sha256: "a".repeat(64),
        command_line_sha256: "b".repeat(64),
        command: process.execPath,
        normalized_argv: ["synthetic-verified-absent-child"]
      },
      started_at_utc: new Date().toISOString()
    });

    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const state = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    const terminal = await waitForOperation(
      state.pipe_name,
      state.auth_token,
      operationId);

    assert.equal(terminal.pending, false);
    assert.equal(terminal.ok, true, terminal.error || "Recovered operation verification failed.");
    assert.equal(fs.existsSync(probeCounterPath), false);
    assert.equal(fs.readFileSync(verifyCounterPath, "utf8"), "1");
    const recoveredObservation = JSON.parse(fs.readFileSync(observationPath, "utf8"));
    const terminalObservation = terminal.status.operational_readiness;
    assert.deepEqual(recoveredObservation, terminalObservation);
    assert.equal(terminalObservation.observation_id, recoveredObservation.observation_id);
    assert.equal(terminalObservation.revision, recoveredObservation.revision);
    assert.equal(terminalObservation.owner_epoch, state.owner_epoch);
    assert.equal(terminalObservation.selected_instance_id, fixture.instanceId);
    assert.equal(terminalObservation.selected_generation_id, TARGET.generationId);
    assert.ok(
      fixture.coordinatorStatusRequests > 0,
      "Coordinator status must be established before persisted operation recovery.");
    const durable = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "operation.json"),
      "utf8"));
    assert.equal(durable.operation_id, operationId);
    assert.equal(durable.state, "completed");
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyCoordinatorOfflineRetirement() {
  const fixture = createFixture(TARGET);
  try {
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    await stopFixtureCoordinator(fixture);
    fs.rmSync(fixture.coordinatorStatePath, { force: true });

    assert.equal(
      await waitForSupervisorExit(fixture, 12000),
      true,
      "A Supervisor whose previously healthy coordinator is gone must retire without another Unity callback.");
    assert.equal(fixture.coordinatorStopRequested, false);
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyCoordinatorReadinessTimeoutClassification() {
  const fixture = createFixture(TARGET);
  const startCounterPath = path.join(fixture.root, "coordinator-timeout-start-count.txt");
  const materializerCounterPath = path.join(fixture.root, "coordinator-timeout-materializer-count.txt");
  const failureGatePath = path.join(fixture.root, "coordinator-timeout-gate.txt");
  try {
    fixture.coordinatorReadyPath = path.join(fixture.root, "coordinator-timeout-ready.marker");
    write(failureGatePath, "timeout-first\n");
    writeCoordinatorReadmissionFixture(
      fixture,
      startCounterPath,
      materializerCounterPath,
      failureGatePath,
      "[ERROR] Timed out after 30000 ms waiting for coordinator readiness.");
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const statePath = path.join(fixture.runtime, "supervisor-state.json");
    assert.equal(await waitForPath(statePath), true);
    const classified = await waitForCondition(() => {
      try {
        return JSON.parse(fs.readFileSync(statePath, "utf8")).coordinator_failure_category === "STARTUP_TIMEOUT";
      } catch {
        return false;
      }
    });
    assert.equal(classified, true, `Coordinator readiness timeout was not classified: ${fs.existsSync(statePath) ? fs.readFileSync(statePath, "utf8") : "missing state"}`);
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    assert.equal(state.coordinator_failure_category, "STARTUP_TIMEOUT");
    assert.equal(state.operational_readiness.coordinator_failure_category, "STARTUP_TIMEOUT");
    assert.equal(state.operational_readiness.reason_code, "COORDINATOR_START_FAILED");
    assert.equal(fs.readFileSync(startCounterPath, "utf8"), "1");
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyCoordinatorReadmissionBeforeMaterializer() {
  const fixture = createFixture(TARGET);
  const startCounterPath = path.join(fixture.root, "coordinator-start-count.txt");
  const materializerCounterPath = path.join(fixture.root, "readmission-materializer-count.txt");
  const failureGatePath = path.join(fixture.root, "coordinator-failure-gate.txt");
  const initialSupervisorPid = { value: 0 };
  try {
    fixture.coordinatorReadyPath = path.join(fixture.root, "coordinator-ready.marker");
    write(failureGatePath, "fail-first\n");
    writeCoordinatorReadmissionFixture(
      fixture,
      startCounterPath,
      materializerCounterPath,
      failureGatePath);
    await startCoordinator(fixture);
    const coordinatorOwner = fixture.coordinatorServer;

    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const statePath = path.join(fixture.runtime, "supervisor-state.json");
    assert.equal(await waitForPath(statePath), true);
    assert.equal(await waitForCondition(() => {
      try {
        return JSON.parse(fs.readFileSync(statePath, "utf8")).coordinator_failure_category === "NONZERO_EXIT";
      } catch {
        return false;
      }
    }, 5000), true, "The startup failure category was not published.");
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    initialSupervisorPid.value = state.supervisor_pid;
    assert.equal(isProcessAlive({ pid: state.supervisor_pid, exitCode: null }), true);
    assert.equal(fs.readFileSync(startCounterPath, "utf8"), "1");
    assert.equal(fs.existsSync(fixture.coordinatorReadyPath), false);
    assert.equal(state.coordinator_failure_category, "NONZERO_EXIT");
    assert.equal(state.operational_readiness.schema_version, 1);
    assert.equal(state.operational_readiness.state, "degraded");
    assert.equal(state.operational_readiness.reason_code, "COORDINATOR_START_FAILED");
    assert.equal(state.operational_readiness.coordinator_failure_category, "NONZERO_EXIT");
    const failedStatus = await requestPipe(
      state.pipe_name,
      state.auth_token,
      { command: "status" });
    assert.equal(failedStatus.status.provider_state, "starting");
    assert.equal(failedStatus.status.operational_readiness.state, "degraded");
    assert.equal(failedStatus.status.operational_readiness.reason_code, "COORDINATOR_START_FAILED");
    assert.equal(state.last_event, "coordinator_start_failed");
    assert.equal(state.last_event_detail, "NONZERO_EXIT");
    assert.doesNotMatch(
      JSON.stringify({
        coordinator_failure_category: state.coordinator_failure_category,
        last_event: state.last_event,
        last_event_detail: state.last_event_detail
      }),
      /synthetic coordinator start failure/);

    const probe = await requestPipe(
      state.pipe_name,
      state.auth_token,
      { command: "materialize", action: "Probe", request_id: "coordinator-readmission-probe" });
    assert.equal(probe.pending, true);
    const probeResult = await waitForOperation(state.pipe_name, state.auth_token, probe.operation_id);
    assert.equal(probeResult.ok, true, probeResult.error || "Probe re-admission failed.");
    assert.equal(probeResult.status.coordinator_failure_category, "NONE");
    assert.equal(probeResult.status.provider_state, "ready");
    assert.equal(probeResult.status.operational_readiness.state, "core_ready");
    assert.equal(probeResult.status.operational_readiness.reason_code, "COORDINATOR_OPERATIONAL");
    assert.equal(probeResult.status.operational_readiness.coordinator_failure_category, "NONE");
    const probeObservationLine = probeResult.result.stdout
      .split(/\r?\n/)
      .find((line) => line.startsWith("[OPERATIONAL_OBSERVATION] "));
    assert.ok(probeObservationLine, "Probe did not receive the Supervisor observation.");
    const probeObservation = JSON.parse(
      probeObservationLine.slice("[OPERATIONAL_OBSERVATION] ".length));
    assert.equal(
      probeResult.status.operational_readiness.observation_id,
      probeObservation.observation_id,
      "The terminal command status must identify the observation passed to PowerShell.");
    assert.equal(
      probeResult.status.operational_readiness.revision,
      probeObservation.revision,
      "The terminal command status must retain the PowerShell observation revision.");
    assert.equal(fs.readFileSync(startCounterPath, "utf8"), "2");
    assert.equal(fs.readFileSync(materializerCounterPath, "utf8"), "1");
    assert.equal(fs.existsSync(fixture.coordinatorReadyPath), true);
    assert.equal(fixture.coordinatorServer, coordinatorOwner);
    const durableProbe = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "operation.json"),
      "utf8"));
    const probeActionIndex = durableProbe.child.normalized_argv.indexOf("-Action");
    assert.equal(probeActionIndex >= 0, true);
    assert.equal(durableProbe.child.normalized_argv[probeActionIndex + 1], "Probe");

    fs.rmSync(fixture.coordinatorReadyPath, { force: true });
    assert.equal(await waitForCondition(() => {
      try {
        const current = JSON.parse(fs.readFileSync(statePath, "utf8"));
        return current.coordinator_failure_category === "NONE"
          && current.operational_readiness.state === "starting"
          && current.operational_readiness.reason_code === "COORDINATOR_STARTING"
          && current.operational_readiness.coordinator_failure_category === "NONE";
      } catch {
        return false;
      }
    }, 5000), true, "A neutral startup category with a non-ready Coordinator must remain starting.");
    const neutralStartingStatus = await requestPipe(
      state.pipe_name,
      state.auth_token,
      { command: "status" });
    assert.equal(neutralStartingStatus.status.provider_state, "starting");
    assert.equal(neutralStartingStatus.status.coordinator_failure_category, "NONE");
    assert.equal(neutralStartingStatus.status.operational_readiness.state, "starting");
    const upgrade = await requestPipe(
      state.pipe_name,
      state.auth_token,
      { command: "materialize", action: "Upgrade", request_id: "coordinator-readmission-upgrade" });
    assert.equal(upgrade.pending, true);
    const upgradeResult = await waitForOperation(state.pipe_name, state.auth_token, upgrade.operation_id);
    assert.equal(upgradeResult.ok, true, upgradeResult.error || "Upgrade re-admission failed.");
    assert.equal(upgradeResult.status.operational_readiness.state, "core_ready");
    assert.equal(fs.readFileSync(startCounterPath, "utf8"), "3");
    assert.equal(fs.readFileSync(materializerCounterPath, "utf8"), "2");
    assert.equal(fs.existsSync(fixture.coordinatorReadyPath), true);
    assert.equal(fixture.coordinatorServer, coordinatorOwner);

    fs.rmSync(fixture.coordinatorReadyPath, { force: true });
    write(failureGatePath, "fail-next\n");
    const failedProbe = await requestPipe(
      state.pipe_name,
      state.auth_token,
      { command: "materialize", action: "Probe", request_id: "coordinator-readmission-failure" });
    assert.equal(failedProbe.pending, true);
    const failedResult = await waitForOperation(
      state.pipe_name,
      state.auth_token,
      failedProbe.operation_id);
    assert.equal(failedResult.ok, false);
    assert.match(failedResult.error, /synthetic coordinator start failure/);
    assert.equal(failedResult.status.coordinator_failure_category, "NONZERO_EXIT");
    assert.equal(failedResult.status.operational_readiness.state, "degraded");
    assert.equal(
      failedResult.status.operational_readiness.coordinator_failure_category,
      "NONZERO_EXIT");
    assert.doesNotMatch(
      JSON.stringify({
        coordinator_failure_category: failedResult.status.coordinator_failure_category,
        last_event: failedResult.status.last_event,
        last_event_detail: failedResult.status.last_event_detail
      }),
      /synthetic coordinator start failure/,
      "Authenticated status/event attribution must not expose the synthetic child stderr.");
    assert.equal(fs.readFileSync(startCounterPath, "utf8"), "4");
    assert.equal(fs.readFileSync(materializerCounterPath, "utf8"), "2");
    assert.equal(fixture.coordinatorServer, coordinatorOwner);
    assert.equal(
      JSON.parse(fs.readFileSync(statePath, "utf8")).supervisor_pid,
      initialSupervisorPid.value,
      "Coordinator re-admission must not create a duplicate outer Supervisor owner.");
    assert.ok(fixture.coordinatorStatusRequests >= 4, "Each re-admission must inspect coordinator status.");
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyActivationHandoff() {
  const fixture = createFixture(PREVIOUS);
  try {
    const target = installAdditionalFixtureInstance(fixture, TARGET);
    writeUpgradeMaterializer(fixture, target.stagedSelectionPath);
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const previousState = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    assert.equal(previousState.generation_disposition, "TRUSTED_PREVIOUS");

    const accepted = await requestPipe(
      previousState.pipe_name,
      previousState.auth_token,
      { command: "materialize", action: "Upgrade" });
    assert.equal(accepted.ok, true, accepted.error || "Upgrade was not admitted.");
    assert.equal(accepted.accepted, true);
    assert.equal(accepted.pending, true);
    const upgraded = await waitForOperation(
      previousState.pipe_name,
      previousState.auth_token,
      accepted.operation_id);
    assert.equal(upgraded.ok, true, upgraded.error || "Upgrade failed.");
    assert.equal(upgraded.pending, false);
    assert.equal(upgraded.handoff_queued, true);
    assert.equal(upgraded.handoff_reason, "selected_instance_changed");
    assert.equal(await waitForSupervisorExit(fixture), true);
    assert.equal(fixture.coordinatorStopRequested, true);

    const selection = JSON.parse(fs.readFileSync(fixture.selectionPath, "utf8"));
    assert.equal(selection.instance_id, target.instanceId);
    assert.equal(selection.generation_id, TARGET.generationId);

    fixture.instanceId = target.instanceId;
    fixture.instanceRoot = target.instanceRoot;
    fixture.projectGenerationRoot = target.projectGenerationRoot;
    fixture.coordinatorRuntime = target.coordinatorRuntime;
    fixture.coordinatorStatePath = target.coordinatorStatePath;
    fixture.coordinatorScript = target.coordinatorScript;
    fixture.watchManager = target.watchManager;
    fixture.selected = TARGET;
    write(fixture.stableWrapperPath, TARGET_STABLE_WRAPPER_CONTENT);
    fixture.coordinatorStopRequested = false;

    const restarted = await runSupervisor(fixture, "start");
    assert.equal(restarted.status, 0, `${restarted.stdout}\n${restarted.stderr}`);
    const currentState = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    assert.equal(currentState.selected_generation_id, TARGET.generationId);
    assert.equal(currentState.selected_instance_id, target.instanceId);
    assert.equal(currentState.generation_disposition, "CURRENT");
    assert.equal(currentState.pipe_name, expectedSupervisorPipe(fixture.root, fixture.runtime));
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifySyntheticContractTargetBump() {
  const fixture = createFixture(TARGET);
  const target = installAdditionalFixtureInstance(fixture, SYNTHETIC_BUMP_TARGET);
  try {
    rewriteContractForSyntheticTarget(fixture, SYNTHETIC_BUMP_TARGET, TARGET);
    writeUpgradeMaterializer(fixture, target.stagedSelectionPath);
    await startCoordinator(fixture);

    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const previousState = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    assert.equal(previousState.target_generation_id, SYNTHETIC_BUMP_TARGET.generationId);
    assert.equal(previousState.selected_generation_id, TARGET.generationId);
    assert.equal(previousState.generation_disposition, "TRUSTED_PREVIOUS");

    const accepted = await requestPipe(
      previousState.pipe_name,
      previousState.auth_token,
      { command: "materialize", action: "Upgrade" });
    assert.equal(accepted.ok, true, accepted.error || "Synthetic target upgrade was not admitted.");
    const upgraded = await waitForOperation(
      previousState.pipe_name,
      previousState.auth_token,
      accepted.operation_id);
    assert.equal(upgraded.ok, true, upgraded.error || "Synthetic target upgrade failed.");
    assert.equal(upgraded.handoff_queued, true);
    assert.equal(await waitForSupervisorExit(fixture, 15000), true);

    const selection = JSON.parse(fs.readFileSync(fixture.selectionPath, "utf8"));
    assert.equal(selection.instance_id, target.instanceId);
    assert.equal(selection.generation_id, SYNTHETIC_BUMP_TARGET.generationId);
    assert.equal(
      hashFile(fixture.stableWrapperPath),
      TARGET_STABLE_WRAPPER_SHA256,
      "Synthetic target activation must route through the Package-owned stable wrapper.");

    fixture.instanceId = target.instanceId;
    fixture.instanceRoot = target.instanceRoot;
    fixture.projectGenerationRoot = target.projectGenerationRoot;
    fixture.coordinatorRuntime = target.coordinatorRuntime;
    fixture.coordinatorStatePath = target.coordinatorStatePath;
    fixture.coordinatorScript = target.coordinatorScript;
    fixture.watchManager = target.watchManager;
    fixture.selected = SYNTHETIC_BUMP_TARGET;
    fixture.coordinatorStopRequested = false;

    const restarted = await runSupervisor(fixture, "start");
    assert.equal(restarted.status, 0, `${restarted.stdout}\n${restarted.stderr}`);
    const currentState = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    assert.equal(currentState.target_generation_id, SYNTHETIC_BUMP_TARGET.generationId);
    assert.equal(currentState.selected_generation_id, SYNTHETIC_BUMP_TARGET.generationId);
    assert.equal(currentState.generation_disposition, "CURRENT");
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyRejected(label, selected, mutate, expectedError) {
  const fixture = createFixture(selected);
  try {
    mutate(fixture);
    const result = await runSupervisor(fixture, "status");
    assert.notEqual(result.status, 0, `${label} unexpectedly passed.\n${result.stdout}`);
    assert.match(result.stderr, expectedError, `${label} returned an unexpected error.`);
    assert.equal(
      fs.existsSync(fixture.runtime),
      false,
      `${label} wrote Supervisor runtime evidence before validation completed.`);
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyOwnerIdentityV1ContractRejected() {
  const fixture = createFixture(TARGET);
  try {
    const contract = JSON.parse(fs.readFileSync(fixture.contractPath, "utf8"));
    contract.owner_identity_version = 1;
    contract.control_contract.version = 1;
    contract.control_contract.sha256 = hashBytes(Buffer.from([
      "com.rice.ai-codedb",
      "control-contract",
      "v0.3-control",
      "1",
      "1"
    ].join("\n"), "utf8"));
    json(fixture.contractPath, contract);
    const rejected = await runSupervisor(fixture, "status");
    assert.notEqual(rejected.status, 0, "Owner Identity v1 unexpectedly entered the v2 runtime.");
    assert.match(rejected.stderr, /Owner Identity|runtime contract|version|namespace/i);
    assert.equal(fs.existsSync(fixture.runtime), false);
  } finally {
    await cleanupFixture(fixture);
  }
}

async function verifyMismatchedAndMalformedV2OwnersRejected() {
  const fixture = createFixture(TARGET);
  try {
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const statePath = path.join(fixture.runtime, "supervisor-state.json");
    const lockPath = path.join(fixture.runtime, "supervisor.lock");
    const originalState = fs.readFileSync(statePath, "utf8");
    const originalLock = fs.readFileSync(lockPath, "utf8");

    const mismatchedLock = JSON.parse(originalLock);
    mismatchedLock.activation_epoch = crypto.randomBytes(16).toString("hex");
    json(lockPath, mismatchedLock);
    const mismatched = await runSupervisor(fixture, "status");
    assert.notEqual(mismatched.status, 0, "Mismatched v2 state/lock unexpectedly passed.");
    assert.match(mismatched.stderr, /identity|owner|activation|invalid|ambiguous/i);

    fs.writeFileSync(lockPath, originalLock, "utf8");
    const malformedState = JSON.parse(originalState);
    const malformedLock = JSON.parse(originalLock);
    malformedState.activation_epoch = "not-an-attempt-id";
    malformedLock.activation_epoch = "not-an-attempt-id";
    json(statePath, malformedState);
    json(lockPath, malformedLock);
    const malformed = await runSupervisor(fixture, "status");
    assert.notEqual(malformed.status, 0, "Malformed v2 owner unexpectedly passed.");
    assert.match(malformed.stderr, /identity|owner|epoch|invalid|ambiguous/i);

    fs.writeFileSync(statePath, originalState, "utf8");
    fs.writeFileSync(lockPath, originalLock, "utf8");
  } finally {
    await cleanupFixture(fixture);
  }
}

const OWNER_IDENTITY_V2_CSHARP_NORMALIZATIONS = Object.freeze([
  "status.activation_epoch",
  "status.argv_sha256",
  "status.control_namespace",
  "status.coordinator_pid",
  "status.coordinator_runtime",
  "status.executable_path",
  "status.lifecycle_id",
  "status.last_event_detail",
  "status.operational_readiness.activation_epoch",
  "status.operational_readiness.lifecycle_id",
  "status.operational_readiness.observation_id",
  "status.operational_readiness.observed_at_utc",
  "status.operational_readiness.owner_epoch",
  "status.operational_readiness.project_identity",
  "status.operational_readiness.project_root",
  "status.operational_readiness.revision",
  "status.operational_readiness.runtime",
  "status.operational_readiness.selected_instance_id",
  "status.operational_readiness.supervisor_pid",
  "status.owner_epoch",
  "status.pipe_name",
  "status.process_start_identity",
  "status.project_identity",
  "status.provider_ready_at_utc",
  "status.root",
  "status.runtime",
  "status.selected_instance_id",
  "status.supervisor_pid",
  "status.updated_at_utc"
]);

function collectChangedPaths(left, right, prefix = "") {
  if (Object.is(left, right)) return [];
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object")
    return [prefix];
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  return keys.flatMap((key) => collectChangedPaths(
    left[key],
    right[key],
    prefix ? `${prefix}.${key}` : key));
}

function collectDecodedStringLeaves(value, prefix = "") {
  if (typeof value === "string") return [{ path: prefix, value }];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => collectDecodedStringLeaves(
    child,
    prefix ? `${prefix}.${key}` : key));
}

function assertDecodedFixtureLeavesAreSanitized(value, fixture, supervisorState) {
  const pathValues = [fixture.root, process.execPath, os.homedir(), os.tmpdir()];
  const identityValues = [
    supervisorState.auth_token,
    fixture.coordinatorToken,
    fixture.lifecycleId,
    fixture.instanceId,
    fixture.activationEpoch
  ];
  const forbidden = [
    ...pathValues.flatMap((candidate) => {
      const normalized = candidate.replace(/\\/g, "/");
      return [candidate, normalized, normalized.replace(/\//g, "\\")]
        .filter((entry, index, entries) => entry && entries.indexOf(entry) === index)
        .map((entry) => ({ value: entry.toLowerCase(), kind: "path" }));
    }),
    ...identityValues
      .filter(Boolean)
      .map((entry) => ({ value: entry.toLowerCase(), kind: "identity" }))
  ];
  const leaves = collectDecodedStringLeaves(value);
  for (const leaf of leaves) {
    const decoded = leaf.value.toLowerCase();
    for (const candidate of forbidden) {
      assert.equal(
        decoded.includes(candidate.value),
        false,
        `Sanitized fixture leaf ${leaf.path} retained a ${candidate.kind} value.`);
    }
  }
}

function normalizeOwnerIdentityV2CsharpFixture(response) {
  const normalized = JSON.parse(JSON.stringify(response));
  const status = normalized.status;
  const operational = status.operational_readiness;
  const normalizedRoot = "fixture://project";
  const normalizedRuntime = `${normalizedRoot}/${CONTROL_NAMESPACE_RELATIVE_PATH}`;
  const normalizedInstanceId = "0123456789abcdef0123456789abcdef";
  const normalizedActivationEpoch = "1234567890abcdef1234567890abcdef";
  const normalizedLifecycleId = "node-owner-v2-fixture";
  const normalizedOwnerEpoch = "abcdefabcdefabcdefabcdefabcdefab";
  const normalizedSupervisorPid = 424200001;
  const normalizedCoordinatorPid = 424200002;
  const normalizedTimestamp = "2000-01-01T00:00:00.000Z";

  status.root = normalizedRoot;
  status.project_identity = projectIdentity(normalizedRoot);
  status.runtime = normalizedRuntime;
  status.control_namespace = normalizedRuntime;
  status.pipe_name = expectedSupervisorPipe(normalizedRoot, normalizedRuntime);
  status.activation_epoch = normalizedActivationEpoch;
  status.selected_instance_id = normalizedInstanceId;
  status.supervisor_pid = normalizedSupervisorPid;
  status.coordinator_pid = normalizedCoordinatorPid;
  status.lifecycle_id = normalizedLifecycleId;
  status.owner_epoch = normalizedOwnerEpoch;
  status.process_start_identity = "123456789012345678";
  status.executable_path = "fixture://node";
  status.argv_sha256 = hashBytes(Buffer.from("owner-identity-v2-csharp-fixture", "utf8"));
  status.provider_ready_at_utc = normalizedTimestamp;
  status.coordinator_runtime = `${normalizedRoot}/AIWork/.runtime/codedb/instances/${normalizedInstanceId}/watch/coordinator`;
  status.updated_at_utc = normalizedTimestamp;
  status.last_event_detail = "fixture diagnostic detail";

  operational.observation_id = "11111111111111111111111111111111";
  operational.revision = 7000001;
  operational.observed_at_utc = normalizedTimestamp;
  operational.project_root = normalizedRoot;
  operational.project_identity = status.project_identity;
  operational.runtime = normalizedRuntime;
  operational.selected_instance_id = normalizedInstanceId;
  operational.activation_epoch = normalizedActivationEpoch;
  operational.lifecycle_id = normalizedLifecycleId;
  operational.owner_epoch = normalizedOwnerEpoch;
  operational.supervisor_pid = normalizedSupervisorPid;
  return normalized;
}

async function verifyOwnerIdentityV2CsharpFixture() {
  const fixture = createFixture(TARGET);
  try {
    await startCoordinator(fixture);
    const started = await runSupervisor(fixture, "start");
    assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    const supervisorState = JSON.parse(fs.readFileSync(
      path.join(fixture.runtime, "supervisor-state.json"),
      "utf8"));
    let rawStatusLine = "";
    const response = await requestPipe(
      supervisorState.pipe_name,
      supervisorState.auth_token,
      { command: "status" },
      (line) => { rawStatusLine = line; });
    assert.ok(rawStatusLine.length > 0, "The authenticated Supervisor status line was not captured.");
    assert.deepEqual(JSON.parse(rawStatusLine), response);
    assert.equal(response.ok, true);
    assert.equal(response.status.owner_identity_version, 2);
    assert.equal(response.status.operational_readiness.owner_identity_version, 2);
    assert.equal(response.status.activation_epoch, fixture.activationEpoch);
    assert.equal(response.status.operational_readiness.activation_epoch, fixture.activationEpoch);
    assert.equal(response.status.selected_instance_id, fixture.instanceId);
    assert.equal(response.status.operational_readiness.selected_instance_id, fixture.instanceId);
    assert.equal(response.status.target_generation_id, TARGET.generationId);
    assert.equal(response.status.selected_generation_id, TARGET.generationId);
    assert.equal(response.status.operational_readiness.target_generation_id, TARGET.generationId);
    assert.equal(response.status.operational_readiness.selected_generation_id, TARGET.generationId);
    assert.equal(response.status.supervisor_pid, supervisorState.supervisor_pid);
    assert.equal(response.status.operational_readiness.supervisor_pid, supervisorState.supervisor_pid);
    assert.equal(response.status.operation, null);

    const normalized = normalizeOwnerIdentityV2CsharpFixture(response);
    const changedPaths = collectChangedPaths(response, normalized).sort();
    assert.deepEqual(changedPaths, [...OWNER_IDENTITY_V2_CSHARP_NORMALIZATIONS].sort());
    assert.equal(normalized.status.owner_identity_version, response.status.owner_identity_version);
    assert.equal(
      normalized.status.operational_readiness.owner_identity_version,
      response.status.operational_readiness.owner_identity_version);
    assert.equal(normalized.status.control_contract_id, response.status.control_contract_id);
    assert.equal(normalized.status.control_contract_version, response.status.control_contract_version);
    assert.equal(normalized.status.control_contract_sha256, response.status.control_contract_sha256);
    assert.equal(normalized.status.runtime_contract_sha256, response.status.runtime_contract_sha256);
    assert.equal(normalized.status.target_generation_id, response.status.target_generation_id);
    assert.equal(normalized.status.selected_generation_id, response.status.selected_generation_id);
    assert.equal(
      normalized.status.operational_readiness.runtime_contract_sha256,
      response.status.operational_readiness.runtime_contract_sha256);
    assert.equal(normalized.status.activation_epoch, normalized.status.operational_readiness.activation_epoch);
    assert.equal(normalized.status.owner_epoch, normalized.status.operational_readiness.owner_epoch);
    assert.equal(normalized.status.supervisor_pid, normalized.status.operational_readiness.supervisor_pid);

    assertDecodedFixtureLeavesAreSanitized(normalized, fixture, supervisorState);
    const normalizedText = jsonText(normalized);
    assert.equal(normalizedText.includes('"auth_token"'), false);

    console.log(`[OWNER_IDENTITY_V2_CSHARP_FIXTURE] ${JSON.stringify({
      raw_status_sha256: hashBytes(Buffer.from(rawStatusLine, "utf8")),
      normalized_sample_sha256: hashBytes(Buffer.from(normalizedText, "utf8")),
      normalizations: OWNER_IDENTITY_V2_CSHARP_NORMALIZATIONS,
      sample_base64: Buffer.from(normalizedText, "utf8").toString("base64")
    })}`);
  } finally {
    await cleanupFixture(fixture);
  }
}

async function main() {
  if (process.env.RICE_CODEDB_SUPERVISOR_TEST_FILTER === "bound-observation-assembled") {
    const run = path.resolve(process.env.CODEDB_ASSEMBLED_RUN);
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    assert.ok(run.startsWith(path.join(repo, ".artifacts", "tests") + path.sep));
    assert.equal(fs.existsSync(path.join(run, "packets.json")), false, "Preserve previous receipts");
    assert.ok(os.tmpdir().startsWith(run + path.sep), "Declared repository-local TEMP/TMP required");
    const task = path.join(repo, ".ai/tasks/v0.3.0/cdb-v03-bound-observation-cache");
    const fixture = createFixture(TARGET);
    const packets = {};
    let state;
    const startedAt = Date.now();
    try {
      fs.copyFileSync(path.join(task, "assembled-classifier.ps1"), fixture.materializerScript);
      const manifest = JSON.parse(fs.readFileSync(fixture.contractPath));
      const facts = { classifier_source: path.join(repo, "com.rice.ai-codedb/Tools~/codedb-integration-control.ps1"),
        project_identity: projectIdentity(fixture.root), instance_id: fixture.instanceId,
        activation_epoch: fixture.activationEpoch, generation_id: TARGET.generationId,
        package_version: TARGET.packageVersion, runtime_contract_sha256: fixture.contractSha256 };
      json(path.join(fixture.root,"assembled-facts.json"), facts);
      write(path.join(fixture.root,"assembled-mode.txt"), "normal");
      const independent = await runSupervisor(fixture,"observe");
      assert.equal(independent.status,0,independent.stderr);
      assert.equal(fs.existsSync(path.join(fixture.runtime,"supervisor-state.json")),false);
      packets["independent-management"]={response:{ok:true,result:{stdout:independent.stdout,stderr:independent.stderr}}};
      await startCoordinator(fixture);
      const started = await runSupervisor(fixture,"start");
      assert.equal(started.status,0,started.stderr);
      state=JSON.parse(fs.readFileSync(path.join(fixture.runtime,"supervisor-state.json")));
      let lastRevision=0;
      const capture=async(name, providerState, mode="normal")=>{
        write(path.join(fixture.root,"assembled-mode.txt"),mode);
        const coordinator=JSON.parse(fs.readFileSync(fixture.coordinatorStatePath));
        coordinator.provider_state=providerState;
        json(fixture.coordinatorStatePath,coordinator);
        const expected=providerState==="ready"?"core_ready":providerState==="starting"?"starting":"degraded";
        const deadline=Date.now()+6000;
        let status;
        do {
          status=(await requestPipe(state.pipe_name,state.auth_token,{command:"status"})).status;
          if(status.operational_readiness.state===expected && status.operational_readiness.revision>lastRevision)break;
          await new Promise(resolve=>setTimeout(resolve,40));
        } while(Date.now()<deadline);
        assert.equal(status.operational_readiness.state,expected,`Fixture convergence: ${name}`);
        assert.ok(status.operational_readiness.revision>lastRevision,`Fresh fixture runtime: ${name}`);
        const response=await requestPipe(state.pipe_name,state.auth_token,{command:"materialize",action:"ObserveIntegration"});
        assert.equal(response.ok,true,JSON.stringify(response));
        assert.equal(response.result.exit_code,0,JSON.stringify(response));
        assert.ok(response.result.stdout.startsWith("[INTEGRATION_OBSERVATION] "),response.result.stdout);
        packets[name]={response};
        lastRevision=response.status.operational_readiness.revision;
      };
      await capture("starting","starting");
      await capture("ready","ready");
      await capture("missing-prerequisite","ready","missing-prerequisite");
      await capture("missing-configuration","ready","missing-configuration");
      await capture("fresh-ready","ready");
      await capture("terminal","failed","terminal");
      await capture("old-ready","ready");
      await capture("later-starting","starting");
      await capture("newest-ready","ready");
      const packetFile=path.join(run,"packets.json");
      json(packetFile,{project_root:fixture.root,package_root:fixture.packageRoot,packets});
      const input={source_sha256:hashFile(supervisorScript),classifier_sha256:hashFile(facts.classifier_source),
        adapter_sha256:hashFile(path.join(task,"assembled-classifier.ps1")),node:{path:process.execPath,sha256:hashFile(process.execPath)},
        powershell:{path:process.env.CODEDB_ASSEMBLED_PWSH,sha256:hashFile(process.env.CODEDB_ASSEMBLED_PWSH)},
        fixture: {root:fixture.root,package_root:fixture.packageRoot,runtime:fixture.runtime,facts,
          contract_sha256:hashFile(fixture.contractPath)},
        environment:{TEMP:process.env.TEMP,TMP:process.env.TMP,LOCALAPPDATA:process.env.LOCALAPPDATA},
        boundaries:"Synthetic installation facts/coordinator IPC; actual Node dispatch and actual PS classifier; no install or external Provider"};
      json(path.join(run,"producer-input.json"),input);
      const host=spawn(process.env.CODEDB_ASSEMBLED_PWSH,["-NoProfile","-File",path.join(task,"assembled-host.ps1"),
        "-RunRoot",run,"-PacketFile",packetFile],{cwd:repo,windowsHide:true,env:{...process.env,CODEDB_ASSEMBLED_PROJECT:fixture.root},stdio:["ignore","pipe","pipe"]});
      let output="",error="";
      host.stdout.on("data",c=>output+=c);host.stderr.on("data",c=>error+=c);
      const code=await new Promise(resolve=>host.once("close",resolve));
      write(path.join(run,"host.log"),output+"\n"+error);
      assert.equal(code,0,output+"\n"+error);
      assert.equal(JSON.parse(fs.readFileSync(path.join(run,"consumer-result.json"))).status,"PASS");
      assert.ok(Date.now()-startedAt<180000,"One bounded assembled scenario <=180 seconds");
      json(path.join(run,"result.json"),{status:"PASS",evidence:"ASSEMBLED_ISOLATED",elapsed_ms:Date.now()-startedAt,
        packets_sha256:hashFile(packetFile),consumer_result_sha256:hashFile(path.join(run,"consumer-result.json")),unity:0,real_provider:0});
      console.log("[PASS] Assembled actual Node -> PS classifier -> compiled C# reader/cache/Manager consumer.");
    } catch(error) {
      json(path.join(run,"failure.json"),{status:"FAIL",error:String(error),stack:error.stack,elapsed_ms:Date.now()-startedAt});
      throw error;
    } finally {
      // Authenticated owned-fixture shutdown only. Preserve all fixture files.
      if(state){const stopped=await runSupervisor(fixture,"stop");assert.equal(stopped.status,0,stopped.stderr);}
      await stopFixtureCoordinator(fixture);
    }
    return;
  }
  if (process.env.RICE_CODEDB_SUPERVISOR_TEST_FILTER === "integration-observe") {
    const fixture = createFixture(TARGET);
    const receipts = [];
    try {
      write(fixture.materializerScript, [
        "param([string]$Action,[string]$ProjectRoot,[string]$PayloadRoot)",
        "if ($Action -cne 'ObserveIntegration') { throw 'Mutation forbidden by observe fixture' }",
        "Write-Output ('[OBSERVE_TRANSPORT] ' + $env:RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS)",
        "exit 0"
      ].join("\r\n"));
      const selection = fs.readFileSync(fixture.selectionPath);
      fs.unlinkSync(fixture.selectionPath);
      const independent = await runSupervisor(fixture, "observe");
      assert.equal(independent.status, 0, independent.stderr);
      assert.equal(independent.stdout.trim(), "[OBSERVE_TRANSPORT]");
      assert.equal(fs.existsSync(fixture.runtime), false, "Management observation must not start a Supervisor");
      receipts.push({ check: "management-without-selection-no-daemon", result: independent });
      fs.writeFileSync(fixture.selectionPath, selection);
      await startCoordinator(fixture);
      const started = await runSupervisor(fixture, "start");
      assert.equal(started.status, 0, started.stderr);
      const state = JSON.parse(fs.readFileSync(path.join(fixture.runtime, "supervisor-state.json")));
      const operation = path.join(fixture.runtime, "operation.json");
      const before = fs.existsSync(operation) ? fs.readFileSync(operation) : null;
      const response = await requestPipe(state.pipe_name, state.auth_token,
        { command: "materialize", action: "ObserveIntegration" });
      assert.equal(response.ok, true, JSON.stringify(response));
      assert.equal(response.pending, undefined, "Observation cannot become maintenance admission");
      const prefix = "[OBSERVE_TRANSPORT] ";
      assert.ok(response.result.stdout.startsWith(prefix));
      const readiness = JSON.parse(response.result.stdout.slice(prefix.length));
      assert.equal(readiness.selected_instance_id, fixture.instanceId);
      assert.equal(readiness.activation_epoch, fixture.activationEpoch);
      assert.equal(readiness.owner_epoch, state.owner_epoch);
       assert.ok(response.status, "ObserveIntegration must return its bound Supervisor status.");
       assert.equal(response.status.owner_epoch, state.owner_epoch);
       assert.equal(response.status.operational_readiness.observation_id, readiness.observation_id);
       assert.equal(response.status.operational_readiness.revision, readiness.revision);
       assert.equal(response.status.operational_readiness.observed_at_utc, readiness.observed_at_utc);
       assert.equal(response.status.operational_readiness.activation_epoch, readiness.activation_epoch);
       assert.equal(response.status.operational_readiness.selected_instance_id, readiness.selected_instance_id);
      assert.deepEqual(fs.existsSync(operation) ? fs.readFileSync(operation) : null, before);
      receipts.push({ check: "authenticated-ipc-forwards-current-evidence-without-mutation", response });
      const result = { status: "PASS", evidence: "CONTRACT_ISOLATED", supervisor_source_sha256: hashFile(supervisorScript),
        receipts, provider: "synthetic IPC", unity: 0, real_mcp: 0 };
      if (process.env.RICE_CODEDB_SUPERVISOR_OBSERVE_RESULT)
        json(process.env.RICE_CODEDB_SUPERVISOR_OBSERVE_RESULT, result);
      console.log("[PASS] Independent management and authenticated IPC integration observation.");
    } finally { await cleanupFixture(fixture); }
    return;
  }
  assert.equal(
    expectedSupervisorPipe(
      ["G:", "RiceProgram", "Test", "Test"].join("\\"),
      ["G:", "RiceProgram", "Test", "Test", ...CONTROL_NAMESPACE_RELATIVE_PATH.split("/")].join("\\")),
    "\\\\.\\pipe\\codedb-supervisor-4a8c46bec290917c83a6");
  if (process.env.RICE_CODEDB_SUPERVISOR_TEST_FILTER === "owner-identity-v2-csharp-fixture") {
    await verifyOwnerIdentityV2CsharpFixture();
    console.log("[PASS] Actual Supervisor status was normalized into a provenance-backed Owner Identity v2 C# fixture.");
    return;
  }
  if (process.env.RICE_CODEDB_SUPERVISOR_TEST_FILTER === "owner-identity-v2") {
    await verifyHappyPath(TARGET, "CURRENT");
    await verifyOwnerEvidenceAndSingleStarter();
    await verifyProvenStaleOwnerTakeover();
    await verifyOwnerIdentityV1ContractRejected();
    await verifyMismatchedAndMalformedV2OwnersRejected();
    await verifyPidReuseIsAmbiguousAndNeverStopped();
    console.log("[PASS] Owner Identity v2 publishes authenticated core_ready evidence and rejects stale, v1, mismatched, malformed, and unknown owners fail-closed.");
    return;
  }
  if (process.env.RICE_CODEDB_SUPERVISOR_TEST_FILTER === "request-queue") {
    await verifyQueryFirstBoundedMaintenanceQueue();
    console.log("[PASS] Supervisor query-first bounded maintenance queue owns priority, coalescing, admission, and owner-epoch binding.");
    return;
  }
  if (process.env.RICE_CODEDB_SUPERVISOR_TEST_FILTER === "manager-action-correlation") {
    await verifyManagerActionOperationCorrelation();
    console.log("[PASS] Supervisor Manager action correlation survives lost acceptance, unrelated operations, and restart.");
    return;
  }
  if (process.env.RICE_CODEDB_SUPERVISOR_TEST_FILTER === "coordinator-readmission") {
    await verifyCoordinatorReadmissionBeforeMaterializer();
    await verifyCoordinatorReadinessTimeoutClassification();
    await verifyRecordedChildAlreadyAbsentUsesAuthoritativeVerifier();
    await verifyRecordedChildAlreadyAbsentFailsClosed();
    console.log("[PASS] Supervisor coordinator re-admission and persisted-child recovery preserve authoritative operation evidence.");
    return;
  }
  if (process.env.RICE_CODEDB_SUPERVISOR_TEST_FILTER === "coordinator-readiness-timeout") {
    await verifyCoordinatorReadinessTimeoutClassification();
    console.log("[PASS] Coordinator readiness timeout output is classified as STARTUP_TIMEOUT.");
    return;
  }
  if (process.env.RICE_CODEDB_SUPERVISOR_TEST_FILTER === "recorded-child-absent") {
    await verifyRecordedChildAlreadyAbsentFailsClosed();
    console.log("[PASS] Supervisor fails closed when a durably recorded operation child is already absent.");
    return;
  }
  await verifyHappyPath(TARGET, "CURRENT");
  await verifyHappyPath(PREVIOUS, "TRUSTED_PREVIOUS");
  await verifyStableDefaultIdentity();
  await verifyLegacyAndMismatchedRuntimeRejectedWithoutMutation();
  await verifyOwnerEvidenceAndSingleStarter();
  await verifyProvenStaleOwnerTakeover();
  await verifyPidReuseIsAmbiguousAndNeverStopped();
  await verifyAsynchronousMaterializerOperation();
  await verifyQueryFirstBoundedMaintenanceQueue();
  await verifyOperationReattachesAfterSupervisorLoss();
  await verifyMissingChildEvidenceBlocksBlindRetry();
  await verifyRecordedChildAlreadyAbsentFailsClosed();
  await verifyCoordinatorOfflineRetirement();
  await verifyCoordinatorReadinessTimeoutClassification();
  await verifyActivationHandoff();
  await verifySyntheticContractTargetBump();

  await verifyRejected("duplicate runtime-contract key", TARGET, (fixture) => {
    const source = fs.readFileSync(fixture.contractPath, "utf8");
    fs.writeFileSync(
      fixture.contractPath,
      source.replace(
        '"generation_id": "poc.34",',
        '"generation_id": "poc.34",\n  "generation_id": "poc.34",'),
      "utf8");
  }, /duplicate|case-ambiguous/i);

  await verifyRejected("tampered selected file", TARGET, (fixture) => {
    fs.appendFileSync(fixture.workerPath, "// tampered\n", "utf8");
  }, /hash|bytes|closure|drifted/i);

  await verifyRejected("wrong current stable wrapper", TARGET, (fixture) => {
    write(fixture.stableWrapperPath, PREVIOUS_STABLE_WRAPPER_CONTENT);
  }, /stable wrapper|runtime identity|hash|bytes/i);

  await verifyRejected("wrong previous stable wrapper", PREVIOUS, (fixture) => {
    write(fixture.stableWrapperPath, TARGET_STABLE_WRAPPER_CONTENT);
  }, /stable wrapper|runtime identity|hash|bytes/i);

  await verifyRejected("missing stable wrapper", TARGET, (fixture) => {
    fs.rmSync(fixture.stableWrapperPath, { force: true });
  }, /stable wrapper|missing|file/i);

  await verifyRejected("Package stable wrapper drift", TARGET, (fixture) => {
    write(fixture.packageWrapperPath, "// drifted Package wrapper\n");
  }, /stable wrapper|identity|hash|bytes/i);

  await verifyRejected("extra selected file", TARGET, (fixture) => {
    write(path.join(fixture.projectGenerationRoot, "extra.txt"), "extra\n");
  }, /undeclared filesystem entry/i);

  await verifyRejected("extra selected empty directory", TARGET, (fixture) => {
    mkdir(path.join(fixture.projectGenerationRoot, "empty-extra"));
  }, /undeclared (?:filesystem entry|directory)/i);

  await verifyRejected("selected path escape", TARGET, (fixture) => {
    const selection = JSON.parse(fs.readFileSync(fixture.selectionPath, "utf8"));
    selection.instance_relative_path = "AIWork/.runtime/codedb/instances/../escaped";
    json(fixture.selectionPath, selection);
  }, /identity is invalid|path/i);

  await verifyRejected("selected generation junction", TARGET, (fixture) => {
    const target = path.join(fixture.root, "junction-target");
    mkdir(target);
    fs.symlinkSync(target, path.join(fixture.projectGenerationRoot, "redirected"), "junction");
  }, /undeclared filesystem entry|symbolic link|junction|redirected/i);

  await verifyRejected("newer selected generation", {
    ...TARGET,
    packageVersion: "future-package",
    payloadVersion: "poc.35",
    payloadSequence: 35,
    generationId: "poc.35"
  }, () => {}, /NEWER/);

  await verifyRejected("same-sequence collision", {
    ...TARGET,
    payloadVersion: "collision",
    generationId: "poc.34-collision"
  }, () => {}, /SEQUENCE_COLLISION/);

  await verifyRejected("undeclared previous generation", {
    ...TARGET,
    payloadVersion: "poc.31",
    payloadSequence: 31,
    generationId: "poc.31"
  }, () => {}, /INVALID/);

  const callerPathOverride = createFixture(TARGET);
  try {
    const mismatched = await runSupervisor(
      callerPathOverride,
      "status",
      {},
      true,
      ["--payload-root", path.join(callerPathOverride.root, "caller-selected-payload")]);
    assert.notEqual(mismatched.status, 0);
    assert.match(mismatched.stderr, /Package-derived runtime path|payload root/i);
  } finally {
    await cleanupFixture(callerPathOverride);
  }

  const forged = createFixture(TARGET);
  try {
    await startCoordinator(forged);
    json(path.join(forged.runtime, "supervisor-state.json"), {
      schema_version: 2,
      protocol_version: 1,
      role: "project-local-supervisor",
      managed_by: "com.rice.ai-codedb",
      root: forged.root,
      project_identity: projectIdentity(forged.root),
      runtime: forged.runtime,
      pipe_name: "\\\\.\\pipe\\codedb-forged-supervisor",
      generation_id: TARGET.generationId,
      target_generation_id: TARGET.generationId,
      selected_generation_id: TARGET.generationId,
      runtime_contract_sha256: forged.contractSha256,
      supervisor_protocol_version: 1,
      generation_disposition: "CURRENT",
      lifecycle_id: forged.lifecycleId,
      auth_token: crypto.randomBytes(24).toString("hex")
    });
    const forgedStop = await runSupervisor(forged, "stop");
    assert.notEqual(forgedStop.status, 0);
    assert.equal(forged.coordinatorStopRequested, false);
  } finally {
    await cleanupFixture(forged);
  }

  console.log("[PASS] Supervisor Package-root routing, runtime contract, asynchronous operation polling, single-flight reuse, terminal failure, reconnect continuity, authenticated shutdown, offline retirement, activation handoff, strict evidence, and immutable closure boundaries.");
}

await main();
