import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {prepare,captureBaseline,captureFinal,deriveSupervisorPath,evaluate,parseEvidence} from './collect.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../../../..');
const root=path.join(repo,'.artifacts/tests/cdb-v03-runtime-manager-reload',`synthetic-${crypto.randomUUID()}`);
fs.mkdirSync(root,{recursive:true});
const project=path.join(root,'projects/CodedbTest_6'),pkg=path.join(root,'projects/Packages/5218091-cleanup-observer/com.rice.ai-codedb');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const write=(p,v)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v)+'\n');};
const copy=p=>write(path.join(pkg,p),fs.readFileSync(path.join(repo,'com.rice.ai-codedb',p)));
const receipt=JSON.parse(fs.readFileSync(path.join(repo,'.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/delivery-test6-01/receipt.json')));
const id='649381f080514f1d85776391ff528f19',epoch='29c8a0500e0244febe3fccf23fc0e2c4';
const projectId='sha256:3a4ae83558fd056e9c9200b1f93f3701ae41c0d833aa5f283b59820600dab8f6';
const reference='file:../../Packages/5218091-cleanup-observer/com.rice.ai-codedb';
const cases=[];let checks=0;
function check(name,fn){fn();checks++;cases.push(name);}
function inventory(dir){const records=[];const walk=p=>{for(const e of fs.readdirSync(p,{withFileTypes:true})){const f=path.join(p,e.name);if(e.isDirectory())walk(f);else records.push([path.relative(dir,f),hash(fs.readFileSync(f))]);}};walk(dir);return JSON.stringify(records.sort());}
function preserved(fn){const before=inventory(project)+inventory(pkg);try{return fn();}finally{assert.equal(inventory(project)+inventory(pkg),before);}}
for(const p of ['package.json','Payload~/payload-manifest.json','Editor/AICodedbEditorLifecycle.cs','Editor/AICodedbSupervisorBridge.cs','Editor/AICodedbShutdownEvidence.cs','Tools~/codedb-instance-engine.ps1','Tools~/codedb-project-supervisor.mjs'])copy(p);
write(path.join(project,'Packages/manifest.json'),{dependencies:{'com.rice.ai-codedb':reference}});
write(path.join(project,'Packages/packages-lock.json'),{dependencies:{'com.rice.ai-codedb':{version:reference}}});
write(path.join(project,'ProjectSettings/EditorSettings.asset'),'EditorSettings:\n  m_EnterPlayModeOptionsEnabled: 0\n');
const probe='namespace CodeDBValidation\n{\n    internal static class CodeDBQueryProbeTest6\n    {\n        internal const string Marker = "CODEDB_V03_TEST6_POC46_20261027";\n    }\n}\n';
write(path.join(project,'Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs'),probe);
check('fixture probe matches frozen real marker bytes',()=>assert.equal(hash(Buffer.from(probe)),receipt.protected_hashes['Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs']));
const pointerPath=path.join(project,'AIWork/.runtime/codedb/control/current-instance.json');
const run=path.join(root,'cli-prepare');
check('production package path projection from actual contract',()=>{
  const manifest=JSON.parse(fs.readFileSync(path.join(pkg,'Payload~/payload-manifest.json')));
  const derived=deriveSupervisorPath(project,manifest.control_contract,fs.readFileSync(path.join(pkg,'Tools~/codedb-project-supervisor.mjs'),'utf8'));
  assert.equal(derived,path.join(project,'AIWork/.runtime/codedb/control/contracts',manifest.control_contract.id,`v${manifest.control_contract.version}`,'supervisor'));
});
check('prepare through real candidate readers preserves fixture inputs',()=>{
  const result=preserved(()=>prepare(project,run));assert.equal(result.status,'PREPARED');assert.equal(result.unity_started,false);
  assert(fs.existsSync(path.join(run,'launch-manual.ps1')));
});
check('repeat prepare refuses overwriting existing run',()=>assert.throws(()=>prepare(project,run),/RUN_PATH_NOT_NEW/));
check('outside output root refuses before writes',()=>assert.throws(()=>prepare(project,path.join(repo,'outside-synthetic-run')),/RUN_PATH_NOT_NEW/));
const names=['FileSystem','Hash','Process','BlockingLock','SynchronousIpc','PowerShellOrNode','Indexing','FullStatus'];
const evidence=(patch={})=>({schema_version:1,checkpoint:'manager_closed',work_names:names,main_thread_work_counts:[0,0,0,0,0,0,0,0],main_thread_violation_count:0,
  domain_reload_count:0,play_transition_count:0,manager_open_count:0,manager_enable_count:0,manager_repaint_count:0,manager_tab_change_count:0,
  manager_cache_read_count:0,manager_close_count:0,manager_status_refresh_in_flight_count:0,supervisor_observation_count:1,
  supervisor_pid:100,coordinator_pid:101,selected_instance_id:id,selected_generation_id:'poc.46',...patch});
const snapshot=()=>({pointer_sha256:'fixed',supervisor:{owner_epoch:epoch,supervisor_pid:100,process_start_identity:'123456',owner_started_at_utc:'2026-10-27T00:00:00Z',selected_instance_id:id,activation_epoch:epoch,event_sequence:2,operational:{state:'core_ready',revision:2}},coordinator:{coordinator_pid:101,started_at_utc:'2026-10-27T00:00:01Z',provider_pid:102,adapter_worker_pid:103,lifecycle_id:'unity-bridge'}});
const base={snapshot:snapshot(),evidence:evidence(),events:{file_id:'test-file',complete:true,last_sequence:1}};
base.snapshot.supervisor.operational.revision=1;base.snapshot.supervisor.event_sequence=1;
const records=[evidence({checkpoint:'scripts_reloaded',domain_reload_count:1,play_transition_count:1,manager_open_count:1,manager_repaint_count:2,manager_tab_change_count:1,manager_cache_read_count:4,manager_close_count:1}),
 evidence({domain_reload_count:1,play_transition_count:2,manager_open_count:1,manager_repaint_count:3,manager_tab_change_count:1,manager_cache_read_count:5,manager_close_count:1})];
const events={file_id:'test-file',complete:true,records:[{sequence:2,event:'operation_completed'}]};
let result;
check('synthetic real-shaped counter/owner reader classifies narrow success',()=>{result=evaluate(base,snapshot(),records,events);assert.equal(result.r1_instrumented_manager_scenario,'PASS_FOR_INSTRUMENTED_SCENARIO');assert.equal(result.domain_reload,'PASS');assert.equal(result.r2_observed_continuity,'OBSERVED_CONTINUITY_PASS_AUTHENTICATION_LIMITED');assert.equal(result.r2_full_release_gate,'NOT_CLOSED_BY_READ_ONLY_SNAPSHOTS');});
check('nonzero main-thread work fails R1',()=>{const x=structuredClone(records);x[1].main_thread_work_counts[0]=1;assert.equal(evaluate(base,snapshot(),x,events).r1_instrumented_manager_scenario,'FAIL');});
check('missing counters are inconclusive',()=>{const x=structuredClone(records);delete x[1].main_thread_work_counts;assert.equal(evaluate(base,snapshot(),x,events).r1_instrumented_manager_scenario,'INCONCLUSIVE');});
check('restored Manager enable is valid with fresh UI activity',()=>{const b=structuredClone(base),x=structuredClone(records);b.evidence.manager_enable_count=1;for(const e of x){e.manager_open_count=0;e.manager_enable_count=1;}assert.equal(evaluate(b,snapshot(),x,events).r1_instrumented_manager_scenario,'PASS_FOR_INSTRUMENTED_SCENARIO');});
check('positive old UI counters without new interactions do not pass',()=>{const b=structuredClone(base);b.evidence=structuredClone(records[1]);assert.equal(evaluate(b,snapshot(),[structuredClone(records[1])],events).r1_instrumented_manager_scenario,'INCONCLUSIVE');});
check('counter resets are inconclusive',()=>{const x=structuredClone(records);x[1].manager_repaint_count=0;assert.equal(evaluate(base,snapshot(),x,events).r1_instrumented_manager_scenario,'INCONCLUSIVE');});
check('same PID with changed start identity fails continuity',()=>{const x=snapshot();x.supervisor.process_start_identity='999';assert.equal(evaluate(base,x,records,events).r2_observed_continuity,'FAIL');});
check('missing owner identity cannot pass',()=>{const x=snapshot();delete x.supervisor.process_start_identity;assert.equal(evaluate(base,x,records,events).r2_observed_continuity,'INCONCLUSIVE');});
check('no observed reload cannot pass continuity',()=>{const x=structuredClone(records);for(const e of x){e.domain_reload_count=0;e.checkpoint='reconcile_completed';}assert.equal(evaluate(base,snapshot(),x,events).domain_reload,'NOT_ESTABLISHED');assert.equal(evaluate(base,snapshot(),x,events).r2_observed_continuity,'INCONCLUSIVE');});
check('rotated event journal cannot pass',()=>assert.equal(evaluate(base,snapshot(),records,{...events,file_id:'new'}).r2_observed_continuity,'INCONCLUSIVE'));
check('partial final event cannot pass',()=>assert.equal(evaluate(base,snapshot(),records,{...events,complete:false}).r2_observed_continuity,'INCONCLUSIVE'));
check('event sequence gap cannot pass',()=>assert.equal(evaluate(base,snapshot(),records,{...events,records:[{sequence:3,event:'operation_completed'}]}).r2_observed_continuity,'INCONCLUSIVE'));
check('new supervisor event fails continuity',()=>assert.equal(evaluate(base,snapshot(),records,{...events,records:[{sequence:2,event:'supervisor_started'}]}).r2_observed_continuity,'FAIL'));
check('actual log reader excludes secret/free-form fields',()=>{
  const secret='SECRET_SENTINEL_DO_NOT_PERSIST';const raw=Buffer.from('Unity log\nCODEDB_S12_EVIDENCE '+JSON.stringify({...records[1],auth_token:secret,pipe_name:secret,raw_error:secret})+'\nUnity stack\n');
  const safe=parseEvidence(raw);assert.equal(safe.length,1);assert(!JSON.stringify(safe).includes(secret));
});
check('malformed instrumented log fails without retry',()=>assert.throws(()=>parseEvidence(Buffer.from('CODEDB_S12_EVIDENCE {bad}\n')),/EVIDENCE_PARSE_FAILED/));
check('empty evidence never passes R1',()=>assert.equal(evaluate(base,snapshot(),[],events).r1_instrumented_manager_scenario,'INCONCLUSIVE'));
check('baseline needs explicit human Ready',()=>assert.throws(()=>captureBaseline(run,false),/HUMAN_READY_REQUIRED/));
check('final needs explicit human Edit/Ready',()=>assert.throws(()=>captureFinal(run,false),/HUMAN_FINAL_READY_REQUIRED/));

// Bind test-owned config to synthetic pointer/instance bytes. Production prepare
// retains the frozen delivery hashes; no real Test6 state is read or edited.
const secret='SECRET_SENTINEL_DO_NOT_PERSIST';
const cfgPath=path.join(run,'config.json'),cfg=JSON.parse(fs.readFileSync(cfgPath));
write(pointerPath,{project_identity:projectId,instance_id:id,activation_epoch:epoch});
const instancePath=path.join(project,`AIWork/.runtime/codedb/instances/${id}/instance.json`);
write(instancePath,{state:'READY',generation_id:'poc.46'});
cfg.static.pointer_sha256=hash(fs.readFileSync(pointerPath));cfg.static.instance_sha256=hash(fs.readFileSync(instancePath));write(cfgPath,cfg);
const statePath=path.join(cfg.static.supervisor_runtime,'supervisor-state.json'),eventPath=path.join(cfg.static.supervisor_runtime,'supervisor-events.jsonl');
const rawState=rev=>({project_identity:projectId,root:project,selected_instance_id:id,activation_epoch:epoch,
  owner_epoch:epoch,supervisor_pid:100,owner_evidence:{process_start_identity:'123456',auth_token:secret,executable_path:secret},
  owner_started_at_utc:'2026-10-27T00:00:00Z',event_sequence:rev,updated_at_utc:'2026-10-27T00:00:03Z',
  operational_readiness:{state:'core_ready',revision:rev,owner_epoch:epoch,selected_instance_id:id,activation_epoch:epoch},auth_token:secret,pipe_name:secret});
write(statePath,rawState(1));
write(path.join(project,`AIWork/.runtime/codedb/instances/${id}/watch/coordinator/coordinator-state.json`),
  {root:project,generation_id:'poc.46',...snapshot().coordinator,provider_state:'ready',adapter_worker_state:'ready',adapter_state:'watching',auth_token:secret});
write(eventPath,JSON.stringify({sequence:1,event:'supervisor_started',at_utc:'2026-10-27T00:00:00Z',detail:secret})+'\n');
write(path.join(run,'launched.json'),{diagnostic_environment:'child_only',human_launch:true});
write(path.join(run,'Editor-Test6.log'),'CODEDB_S12_EVIDENCE '+JSON.stringify({...evidence(),auth_token:secret})+'\n');
check('actual baseline file reader preserves all fixture source bytes',()=>assert.equal(preserved(()=>captureBaseline(run,true)).status,'BASELINE_CAPTURED'));
check('duplicate baseline cannot recapture',()=>assert.throws(()=>captureBaseline(run,true),/BASELINE_ALREADY_CAPTURED/));
const initialLog=fs.readFileSync(path.join(run,'Editor-Test6.log'));
write(statePath,rawState(2));
fs.appendFileSync(eventPath,JSON.stringify({sequence:2,event:'operation_completed',at_utc:'2026-10-27T00:00:04Z',detail:secret})+'\n');
fs.appendFileSync(path.join(run,'Editor-Test6.log'),records.map(v=>'CODEDB_S12_EVIDENCE '+JSON.stringify({...v,raw_error:secret})).join('\n')+'\n');
check('actual final file reader and event interval produce bounded result',()=>{const r=preserved(()=>captureFinal(run,true));assert.equal(r.r1_instrumented_manager_scenario,'PASS_FOR_INSTRUMENTED_SCENARIO');assert.equal(r.r2_observed_continuity,'OBSERVED_CONTINUITY_PASS_AUTHENTICATION_LIMITED');});
check('sanitized capture receipts contain no token/path/free-text sentinel',()=>{for(const p of ['baseline.json','result.json'])assert(!fs.readFileSync(path.join(run,p),'utf8').includes(secret));});
check('duplicate terminal capture cannot add evidence',()=>assert.throws(()=>captureFinal(run,true),/FINAL_ALREADY_CAPTURED/));
const broken=path.join(root,'log-rotation');fs.mkdirSync(broken);write(path.join(broken,'config.json'),{...cfg,run:broken});
write(path.join(broken,'baseline.json'),JSON.parse(fs.readFileSync(path.join(run,'baseline.json'))));
write(path.join(broken,'Editor-Test6.log'),'replacement\n');
check('actual replaced/truncated Editor log stops capture',()=>assert.throws(()=>preserved(()=>captureFinal(broken,true)),/EDITOR_LOG_REPLACED_OR_CHANGED/));
write(path.join(broken,'error-final.json'),{status:'STOPPED_NO_RETRY'});
check('a stopped real-run directory cannot resume',()=>assert.throws(()=>captureFinal(broken,true),/RUN_PREVIOUSLY_STOPPED/));
check('production prepared baseline hash was replaced only in synthetic config',()=>{
  assert.notEqual(cfg.static.pointer_sha256,receipt.protected_hashes['AIWork/.runtime/codedb/control/current-instance.json']);assert(initialLog.length>0);
});
const report={status:'PASS',assertions:checks,cases,run:path.relative(repo,root).replaceAll('\\','/'),fixture_only:true,unity_calls:0,mcp_calls:0,ipc_calls:0,process_probes:0,product_commands:0,source_inventory_preserved:true};
write(path.join(root,'result.json'),report);console.log(JSON.stringify(report));
