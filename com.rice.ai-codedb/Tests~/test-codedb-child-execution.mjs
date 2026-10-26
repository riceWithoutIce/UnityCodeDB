// Focused producer/consumer closure; never starts Supervisor, Unity, Provider or MCP.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { spawn, execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const primary = path.dirname(execFileSync("git", ["-C", packageRoot, "rev-parse", "--path-format=absolute", "--git-common-dir"], {encoding:"utf8"}).trim());
const run = path.resolve(process.argv[2]);
assert.ok(run.startsWith(path.join(primary,".artifacts/tests/cdb-v0.3-install-quarantine-admission")+path.sep));
assert.equal(fs.existsSync(run),false,"Preserve prior attempt");
for(let p=path.dirname(run);;p=path.dirname(p)) {
  if(fs.existsSync(p)) assert.equal(fs.lstatSync(p).isSymbolicLink(),false);
  if(p===path.dirname(p)) break;
}
fs.mkdirSync(run,{recursive:true});
const sourcePath=path.join(packageRoot,"Tools~/codedb-project-supervisor.mjs");
const source=fs.readFileSync(sourcePath,"utf8");
const lines=source.split(/\r?\n/);
function extract(name) {
  const start=lines.findIndex(line=>new RegExp(`^(?:async )?function ${name}\\(`).test(line));
  const end=lines.findIndex((line,i)=>i>start && /^(?:async )?function |^await main\(/.test(line));
  assert.ok(start>=0 && end>start,name);
  return lines.slice(start,end).join("\n");
}
const names=["prepareOperationChildEvidence","operationChildCloseObserved","operationChildCloseRecorder",
  "queueChildEvidenceCapture","recordChildEvidence","runChild","normalizeExecutable","normalizeProcessArgv",
  "hashArgv","hash","pathsEqual","validId","persistOperation","operationHistoryFile",
  "ensureOperationEvidenceDirectory","assertInside","isPathInside","assertNoRedirectedAncestors",
  "assertReviewedPath","writeJson","writeFdJson","renameWithRetry","compactResult","commandExitCode","truncate"];
const finish=source.slice(source.indexOf("  const finishOperation = async ("),source.indexOf("  const startMaintenance ="));
const root=path.join(run,"project"),runtime=path.join(root,"runtime"),receipts=path.join(run,"receipts");
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const context={root,runtime,packageRoot,projectIdentity:"sha256:"+hash(root.replaceAll("\\","/").toLowerCase()),
  operationPath:path.join(runtime,"operation.json"),operationHistoryPath:path.join(runtime,"operation-history")};
fs.mkdirSync(runtime,{recursive:true});
const shell=path.join(process.env.SystemRoot,"System32/WindowsPowerShell/v1.0/powershell.exe");
const sandbox={fs,path,crypto,process,Buffer,setTimeout,clearTimeout,spawn,EVIDENCE_SCHEMA_VERSION:1,
  CHILD_EVIDENCE_CAPTURE_DELAY_MS:250,
  ATOMIC_RENAME_RETRY_DELAYS_MS:[],ATOMIC_RENAME_RETRYABLE_CODES:new Set(),
  resolveCommandExecutable:async command=>command,context,
  getProcessEvidence:async()=>({available:true,exists:false}),
  validateProcessEvidenceShape:()=>{},updateReadiness:()=>{},emitSafely:()=>{},
  selectedInstanceChanged:()=>false,queueQuery:async()=>{},refresh:()=>{},scheduleRequestQueue:()=>{}};
const api=vm.runInNewContext(names.map(extract).join("\n")+
  "\nlet activeOperation=null,coordinatorStatus=null,retirementReason='',shuttingDown=false;const state={};"+
  "\nconst rememberOperation=value=>persistOperation(context,value);\n"+finish+
  "\n({prepareOperationChildEvidence,operationChildCloseObserved,operationChildCloseRecorder,queueChildEvidenceCapture,runChild,finishOperation,persistOperation})",sandbox);
const cases=[],checks=[];
function check(name,body){body();checks.push(name);}
function fresh(){return {schema_version:1,managed_by:"com.rice.ai-codedb",operation_id:crypto.randomBytes(16).toString("hex"),
  manager_action_id:"",key:'["materialize:Uninstall","Uninstall",true,"",false,false,"",0,""]',request_id:"2".repeat(32),
  name:"materialize:Uninstall",lane:"maintenance",state:"running",phase:"admitted",owner_epoch:"3".repeat(32),
  project_identity:context.projectIdentity,root,runtime,selected_instance_id:"4".repeat(32),selected_generation_id:"fixture",
  runtime_contract_sha256:"5".repeat(64),execution_disposition:"UNKNOWN",child:null,started_at_utc:new Date().toISOString()};}
const argv=op=>["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File",
  path.join(packageRoot,"Tools~/materialize-codedb-host-payload.ps1"),"-Action","Uninstall","-ProjectRoot",root,
  "-PayloadRoot",path.join(packageRoot,"Payload~"),"-OriginatingOperationId",op.operation_id,
  "-OriginatingActionId","6".repeat(32),"-ConfirmedProjectMutation"];
function save(name,op,accepted,csharp=accepted){
  const file=path.join(run,name+".json");fs.writeFileSync(file,JSON.stringify(op,null,2));
  cases.push({name,file,accepted,csharp});
}
const clone=value=>JSON.parse(JSON.stringify(value));
function fault(name,base,change,accepted=false,csharp=accepted){const op=clone(base);change(op);save(name,op,accepted,csharp);}
async function terminal(code=0){const op=fresh();await api.prepareOperationChildEvidence(context,op,"test_admitted",shell,argv(op));
  api.operationChildCloseRecorder(context,op)({pid:123456789},code,null);
  await api.finishOperation(op,{code,stdout:"original output",stderr:code?"original failure":"",timedOut:false});return op;}
try {
  const success=await terminal(),failure=await terminal(7);
  save("closed-success",success,true);save("closed-failure",failure,true);
  check("producer failure stays failed",()=>assert.equal(failure.result.exit_code,7));
  check("direct close does not invent OS identity",()=>assert.equal(success.child,null));
  for(const [name,change] of [
    ["open",o=>o.child_execution.close=null],
    ["legacy-null",o=>delete o.child_execution],
    ["owner-conflict",o=>o.child_execution.owner_epoch="0".repeat(32)],
    ["operation-conflict",o=>o.child_execution.operation_id="0".repeat(32)],
    ["attempt-conflict",o=>o.child_execution.attempt_id="invalid"],
    ["hash-conflict",o=>o.child_execution.normalized_argv.push("extra")],
    ["command-relative",o=>o.child_execution.command="powershell.exe"],
    ["pid-invalid",o=>o.child_execution.close.pid=0],
    ["signal-conflict",o=>o.child_execution.close.signal="SIGTERM"],
    ["time-before-start",o=>o.child_execution.close.observed_at_utc="2000-01-01T00:00:00Z"],
    ["time-after-complete",o=>o.child_execution.close.observed_at_utc="2099-01-01T00:00:00Z"],
    ["incomplete-output",o=>o.result.output_drain_incomplete=true],
    ["missing-output-flag",o=>delete o.result.output_overflow],
    ["timeout",o=>o.result.timed_out=true],
    ["state-result-conflict",o=>o.result.exit_code=7],
    ["no-child-conflict",o=>o.execution_disposition="NO_CHILD"],
    ["captured-pid-conflict",o=>o.child={pid:999,argv_sha256:o.child_execution.argv_sha256,command:o.child_execution.command}]
  ]) fault(name,success,change);
  fault("captured-matches",success,o=>o.child={pid:o.child_execution.close.pid,argv_sha256:o.child_execution.argv_sha256,command:o.child_execution.command},true);
  fault("invocation-extra",success,o=>{o.child_execution.normalized_argv.push("extra");o.child_execution.argv_sha256=hash(JSON.stringify(o.child_execution.normalized_argv));},true,false);
  fault("signal-close",failure,o=>{o.child_execution.close.exit_code=null;o.child_execution.close.signal="SIGTERM";},true);
  const unstarted=fresh();unstarted.state="failed";unstarted.phase="failed";unstarted.execution_disposition="NO_CHILD";
  unstarted.completed_at_utc=new Date().toISOString();unstarted.result={exit_code:1,stdout:"",stderr:"unstarted",timed_out:false,output_overflow:false,output_drain_incomplete:false};
  save("unstarted",unstarted,true,false);
  const pending=fresh();await api.prepareOperationChildEvidence(context,pending,"test_admitted",shell,argv(pending));
  const pendingBytes=JSON.stringify(pending);
  await assert.rejects(()=>api.prepareOperationChildEvidence(context,pending,"second",shell,argv(pending)),/unresolved identity/);
  check("second child cannot erase unresolved admission",()=>assert.equal(JSON.stringify(pending),pendingBytes));
  const oldRecorder=api.operationChildCloseRecorder(context,pending);
  oldRecorder({pid:123},0,null);
  await api.prepareOperationChildEvidence(context,pending,"second",shell,argv(pending));
  check("stale callback cannot close a new attempt",()=>assert.throws(()=>oldRecorder({pid:123},0,null),/unique current admission/));
  check("new attempt is open",()=>assert.equal(pending.child_execution.close,null));
  const failingPath=context.operationPath;context.operationPath=path.join(run,"unwritable");fs.mkdirSync(context.operationPath);
  check("persistence failure cannot leave accepted memory close",()=>{
    assert.throws(()=>api.operationChildCloseRecorder(context,pending)({pid:124},0,null));
    assert.equal(pending.child_execution.close,null);
  });context.operationPath=failingPath;
  const interrupted=fresh();await api.prepareOperationChildEvidence(context,interrupted,"test_admitted",shell,argv(interrupted));
  api.operationChildCloseRecorder(context,interrupted)({pid:125},0,null);
  await api.finishOperation(interrupted,null,new Error("interrupted before terminal output publication"));
  check("recovery error cannot mint complete terminal output from close",()=>assert.equal(interrupted.result.output_drain_incomplete,true));
  save("interrupted-after-close",interrupted,false);
  const unavailable=fresh();sandbox.resolveCommandExecutable=async()=>null;
  await assert.rejects(()=>api.prepareOperationChildEvidence(context,unavailable,"test_admitted",shell,argv(unavailable)),/invocation is unavailable/);
  check("pre-spawn invocation rejection preserves UNKNOWN",()=>assert.equal(unavailable.execution_disposition,"UNKNOWN"));
  sandbox.resolveCommandExecutable=async command=>command;
  // A close listener must already exist when a synchronous onSpawn invokes it.
  const fake=new EventEmitter();fake.pid=777;fake.stdout=new EventEmitter();fake.stderr=new EventEmitter();fake.kill=()=>{};
  sandbox.spawn=()=>fake;let recorded=false;
  const immediate=await api.runChild(shell,["fixture"],run,5000,child=>child.emit("close",7,null),null,()=>{recorded=true;});
  check("close listener precedes spawn evidence callback",()=>{assert.equal(recorded,true);assert.equal(immediate.code,7);});
  sandbox.spawn=spawn;
  // Native affected L1: exactly two finite owned Node children, original runner.
  const nativeStart=Date.now();
  for(const code of [0,7]) {
    const op=fresh(),args=["-e",`process.exit(${code})`];
    const executable=await api.prepareOperationChildEvidence(context,op,"native_admitted",process.execPath,args);
    const result=await api.runChild(executable,args,run,5000,
      child=>api.queueChildEvidenceCapture(context,op,executable,args,child),null,api.operationChildCloseRecorder(context,op));
    await api.finishOperation(op,result);
    check(`native short exit ${code} before identity capture`,()=>{assert.equal(op.child,null);assert.equal(result.code,code);assert.ok(op.child_execution.close.pid>0);assert.equal(result.evidenceFailed,false);});
    save("native-"+code,op,true,false);
  }
  assert.ok(Date.now()-nativeStart<45000);
  const vector=["quoted\"","slash\\","\b\t\n\f\r\u0001","中文","café","😀"];
  fs.writeFileSync(path.join(run,"vectors.json"),JSON.stringify({argv:vector,json:JSON.stringify(vector),sha256:hash(JSON.stringify(vector))}));
  fs.writeFileSync(path.join(run,"fixtures.json"),JSON.stringify({context,receipts,cases}));
  fs.writeFileSync(path.join(run,"producer-result.json"),JSON.stringify({state:"PASS",checks,source_sha256:hash(source),native_children:2,native_timeout_ms:5000,consumer_access:0}));
  console.log(`PASS producer ${checks.length} checks; ${cases.length} reader fixtures; 2 finite native Node children. No real Supervisor/Unity/Provider/MCP.`);
} catch(error) {fs.writeFileSync(path.join(run,"producer-failure.txt"),String(error.stack||error));throw error;}
