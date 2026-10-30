import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../..');
const outputRoot = path.join(repo, '.artifacts/tests/cdb-v03-runtime-manager-reload');
const candidateFile = path.join(here, '../cdb-v03-release-gate-candidate-freeze/CANDIDATE.json');
const receiptFile = path.join(repo, '.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/delivery-test6-01/receipt.json');
const pointerRel = 'AIWork/.runtime/codedb/control/current-instance.json';
const instanceId = '649381f080514f1d85776391ff528f19';
const epoch = '29c8a0500e0244febe3fccf23fc0e2c4';
const projectId = 'sha256:3a4ae83558fd056e9c9200b1f93f3701ae41c0d833aa5f283b59820600dab8f6';
const reference = 'file:../../Packages/5218091-cleanup-observer/com.rice.ai-codedb';
const workNames = ['FileSystem','Hash','Process','BlockingLock','SynchronousIpc','PowerShellOrNode','Indexing','FullStatus'];
const counterNames = ['domain_reload_count','play_transition_count','manager_open_count','manager_enable_count',
  'manager_repaint_count','manager_tab_change_count','manager_cache_read_count','manager_close_count',
  'manager_status_refresh_in_flight_count','main_thread_violation_count','supervisor_observation_count',
  'supervisor_pid','coordinator_pid'];
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fail = code => {throw new Error(code);};
const norm = p => path.resolve(p).replaceAll('\\','/').toLowerCase();
const samePath = (a,b) => typeof a === 'string' && norm(a) === norm(b);
const utc = () => new Date().toISOString();
function plain(p) {
  const absolute = path.resolve(p), parts = absolute.slice(path.parse(absolute).root.length).split(path.sep);
  let cur = path.parse(absolute).root;
  for (const part of parts) {cur=path.join(cur,part); if(fs.lstatSync(cur).isSymbolicLink()) fail('REDIRECTED_PATH');}
}
function read(p, max=1024*1024) {
  plain(p); const fd=fs.openSync(p,'r');
  try {const s=fs.fstatSync(fd); if(!s.isFile()||s.size>max)fail('SOURCE_BOUND');
    const b=Buffer.alloc(s.size); let offset=0;
    while(offset<b.length){const n=fs.readSync(fd,b,offset,b.length-offset,offset);if(!n)fail('SOURCE_CHANGED');offset+=n;}
    const end=fs.fstatSync(fd); if(end.size<s.size)fail('SOURCE_TRUNCATED');
    return {bytes:b,sha256:digest(b),file_id:`${s.dev}:${s.ino}`,read_at_utc:utc()};
  } finally {fs.closeSync(fd);}
}
function json(p,max) {return JSON.parse(read(p,max).bytes.toString('utf8').replace(/^\uFEFF/,''));}
function save(p,value) {fs.writeFileSync(p,JSON.stringify(value,null,2)+'\n',{flag:'wx'});}
function boundedString(v,pattern=/^[A-Za-z0-9_.:+ -]{1,160}$/) {return typeof v==='string'&&pattern.test(v)?v:null;}
function count(v) {return Number.isSafeInteger(v)&&v>=0?v:null;}
function safePick(obj,keys) {return Object.fromEntries(keys.map(k=>[k,typeof obj?.[k]==='number'?count(obj[k]):boundedString(obj?.[k])]));}
function pathWithin(p,root) {const rel=path.relative(root,p);return rel!==''&&!rel.startsWith('..')&&!path.isAbsolute(rel);}

// Execute only the Package's pure path projection, never its CLI/module body.
export function deriveSupervisorPath(project,contract,source) {
  const marker='function getSupervisorRuntimePath(projectRoot, controlContract) {';
  const start=source.indexOf(marker),end=source.indexOf('\n}',start);
  if(start<0||end<start)fail('CONTRACT_PATH_FUNCTION_MISSING');
  return vm.runInNewContext('('+source.slice(start,end+2)+')',{path},{timeout:1000})(project,contract);
}

function staticCheck(project) {
  plain(project); if(path.basename(project)!=='CodedbTest_6')fail('PROJECT_NAME_CONFLICT');
  for(const d of ['Assets','Packages','ProjectSettings'])plain(path.join(project,d));
  const c=json(candidateFile),receipt=json(receiptFile);
  const manifest=json(path.join(project,'Packages/manifest.json'));
  const lock=json(path.join(project,'Packages/packages-lock.json'));
  if(manifest.dependencies?.['com.rice.ai-codedb']!==reference||lock.dependencies?.['com.rice.ai-codedb']?.version!==reference)fail('PACKAGE_REFERENCE_CONFLICT');
  const packageRoot=path.resolve(project,'Packages',reference.slice(5)); plain(packageRoot);
  const bindings={};
  for(const p of ['package.json','Payload~/payload-manifest.json','Editor/AICodedbEditorLifecycle.cs',
    'Editor/AICodedbSupervisorBridge.cs','Editor/AICodedbShutdownEvidence.cs','Tools~/codedb-instance-engine.ps1']) {
    const expected=c.package.bindings.find(e=>e.path===p);const observed=read(path.join(packageRoot,p));
    if(!expected||expected.sha256!==observed.sha256)fail('CANDIDATE_BYTES_CONFLICT');bindings[p]=observed.sha256;
  }
  // The Supervisor is unchanged since the frozen export; use its frozen inventory.
  const inv=json(path.join(repo,'.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/freeze-01/export-package.json'));
  const supervisor=read(path.join(packageRoot,'Tools~/codedb-project-supervisor.mjs'));
  if(inv.inventory.find(e=>e.path==='Tools~/codedb-project-supervisor.mjs')?.sha256!==supervisor.sha256)fail('SUPERVISOR_SOURCE_CONFLICT');
  const contract=json(path.join(packageRoot,'Payload~/payload-manifest.json')).control_contract;
  const runtime=deriveSupervisorPath(project,contract,supervisor.bytes.toString('utf8'));
  if(!pathWithin(runtime,path.join(project,'AIWork/.runtime/codedb')))fail('RUNTIME_PATH_CONFLICT');
  const settings=read(path.join(project,'ProjectSettings/EditorSettings.asset'));
  if(!/^\s*m_EnterPlayModeOptionsEnabled:\s*0\s*$/m.test(settings.bytes.toString()))fail('DOMAIN_RELOAD_SETTING_CONFLICT');
  const probe=read(path.join(project,'Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs'));
  if(probe.sha256!==receipt.protected_hashes['Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs'])fail('PROBE_CONFLICT');
  return {package_root:packageRoot,package_bindings:bindings,supervisor_sha256:supervisor.sha256,
    control_contract:contract,supervisor_runtime:runtime,editor_settings_sha256:settings.sha256,
    pointer_sha256:receipt.protected_hashes[pointerRel],instance_sha256:receipt.protected_hashes[`AIWork/.runtime/codedb/instances/${instanceId}/instance.json`]};
}

export function parseEvidence(bytes) {
  const records=[];
  for(const line of bytes.toString('utf8').split(/\r?\n/)) {
    const at=line.indexOf('CODEDB_S12_EVIDENCE ');if(at<0)continue;
    if(line.length>65536||records.length>=2048)fail('EVIDENCE_BOUND');
    let v;try{v=JSON.parse(line.slice(at+'CODEDB_S12_EVIDENCE '.length));}catch{fail('EVIDENCE_PARSE_FAILED');}
    if(v.schema_version!==1)fail('EVIDENCE_SCHEMA_CONFLICT');
    records.push({schema_version:1,checkpoint:boundedString(v.checkpoint),...safePick(v,counterNames),
      work_names:Array.isArray(v.work_names)?v.work_names.map(x=>workNames.includes(x)?x:null):null,
      main_thread_work_counts:Array.isArray(v.main_thread_work_counts)?v.main_thread_work_counts.map(count):null,
      selected_instance_id:boundedString(v.selected_instance_id),selected_generation_id:boundedString(v.selected_generation_id)});
  }
  return records;
}
function logEvidence(run) {
  const value=read(path.join(run,'Editor-Test6.log'),16*1024*1024);
  return {...value,records:parseEvidence(value.bytes)};
}
function eventTail(p,offset=null) {
  plain(p);const fd=fs.openSync(p,'r');
  try{const s=fs.fstatSync(fd);if(!s.isFile())fail('EVENT_FILE_INVALID');
    const start=offset===null?Math.max(0,s.size-65536):offset;
    if(s.size<start||s.size-start>1024*1024)fail('EVENT_INTERVAL_BOUND');
    const b=Buffer.alloc(s.size-start);let at=0;while(at<b.length){const n=fs.readSync(fd,b,at,b.length-at,start+at);if(!n)fail('EVENT_CHANGED');at+=n;}
    const text=b.toString('utf8');const trimmed=start>0&&offset===null?text.slice(text.indexOf('\n')+1):text;
    const complete=trimmed===''||trimmed.endsWith('\n');const lines=trimmed.split('\n').filter(Boolean);
    const records=[];for(const [i,line] of lines.entries()){
      if(!complete&&i===lines.length-1)break;
      const v=JSON.parse(line);records.push({sequence:count(v.sequence),at_utc:boundedString(v.at_utc),event:boundedString(v.event,/^[a-z_]{1,80}$/)});
    }
    return {file_id:`${s.dev}:${s.ino}`,size:s.size,complete,records,last_sequence:records.at(-1)?.sequence??null,read_at_utc:utc()};
  } finally{fs.closeSync(fd);}
}

function snapshot(config) {
  const project=config.project,started=utc(),fresh=staticCheck(project);
  if(fresh.supervisor_sha256!==config.static.supervisor_sha256||fresh.editor_settings_sha256!==config.static.editor_settings_sha256)fail('STATIC_BINDING_CHANGED');
  const pointerRead=read(path.join(project,pointerRel)),p=JSON.parse(pointerRead.bytes.toString('utf8'));
  if(pointerRead.sha256!==config.static.pointer_sha256||p.project_identity!==projectId||p.instance_id!==instanceId||p.activation_epoch!==epoch)fail('SELECTED_IDENTITY_CONFLICT');
  const instanceRead=read(path.join(project,`AIWork/.runtime/codedb/instances/${instanceId}/instance.json`));
  if(instanceRead.sha256!==config.static.instance_sha256)fail('INSTANCE_BYTES_CONFLICT');
  const stateRead=read(path.join(fresh.supervisor_runtime,'supervisor-state.json'));
  const coordRead=read(path.join(project,`AIWork/.runtime/codedb/instances/${instanceId}/watch/coordinator/coordinator-state.json`));
  const state=JSON.parse(stateRead.bytes.toString('utf8')),coord=JSON.parse(coordRead.bytes.toString('utf8'));
  if(state.project_identity!==projectId||state.selected_instance_id!==instanceId||state.activation_epoch!==epoch||!samePath(state.root,project)||!samePath(coord.root,project)||coord.generation_id!=='poc.46')fail('RUNTIME_IDENTITY_CONFLICT');
  const operational=state.operational_readiness;
  return {started_utc:started,ended_utc:utc(),pointer_sha256:pointerRead.sha256,instance_sha256:instanceRead.sha256,
    source_read_at_utc:{pointer:pointerRead.read_at_utc,instance:instanceRead.read_at_utc,supervisor:stateRead.read_at_utc,coordinator:coordRead.read_at_utc},
    supervisor:{...safePick(state,['owner_epoch','supervisor_pid','owner_started_at_utc','selected_instance_id','activation_epoch','event_sequence','updated_at_utc','readiness_state']),
      process_start_identity:boundedString(state.owner_evidence?.process_start_identity,/^\d{1,32}$/),
      operational:safePick(operational,['observation_id','revision','observed_at_utc','state','owner_epoch','selected_instance_id','activation_epoch'])},
    coordinator:safePick(coord,['coordinator_pid','started_at_utc','lifecycle_id','provider_pid','provider_state','adapter_worker_pid','adapter_worker_state','adapter_state']),
    observation_only:true,process_authentication_not_rechecked:true};
}

export function evaluate(base,final,records,events) {
  const b=base.evidence,f=records.at(-1),reasons=[];
  const hasCounts=v=>v&&JSON.stringify(v.work_names)===JSON.stringify(workNames)&&v.main_thread_work_counts?.length===8&&v.main_thread_work_counts.every(x=>count(x)!==null)&&count(v.main_thread_violation_count)!==null;
  let r1='INCONCLUSIVE',reload='INCONCLUSIVE',continuity='INCONCLUSIVE';
  const monotonic=records.every((v,i)=>counterNames.filter(k=>!['supervisor_pid','coordinator_pid','manager_status_refresh_in_flight_count'].includes(k)).every(k=>count(v[k])!==null&&count((i?records[i-1]:b)?.[k])!==null&&v[k]>=(i?records[i-1]:b)[k]));
  if(!hasCounts(b)||!f||!records.every(hasCounts)||!monotonic)reasons.push('MISSING_OR_RESET_COUNTER_EVIDENCE');
  else if(records.some(v=>v.main_thread_work_counts.some(x=>x!==0)||v.main_thread_violation_count!==0)||b.main_thread_work_counts.some(x=>x!==0)||b.main_thread_violation_count!==0)r1='FAIL';
  else {
    const delta=k=>count(f[k])!==null&&count(b[k])!==null&&f[k]>b[k];
    const manager=(f.manager_open_count>0||f.manager_enable_count>0)&&['manager_repaint_count','manager_tab_change_count','manager_cache_read_count','manager_close_count'].every(delta);
    if(manager&&f.manager_status_refresh_in_flight_count===0)r1='PASS_FOR_INSTRUMENTED_SCENARIO';
    else reasons.push('MANAGER_SCENARIO_NOT_PROVEN');
  }
  if(count(b?.domain_reload_count)!==null&&count(f?.domain_reload_count)!==null)reload=f.domain_reload_count>b.domain_reload_count&&records.some(v=>v.checkpoint==='scripts_reloaded')?'PASS':'NOT_ESTABLISHED';
  const same=(a,z,keys)=>keys.every(k=>a?.[k]!==null&&a?.[k]!==undefined&&a[k]===z?.[k]);
  const supKeys=['owner_epoch','supervisor_pid','process_start_identity','owner_started_at_utc','selected_instance_id','activation_epoch'];
  const coKeys=['coordinator_pid','started_at_utc','provider_pid','adapter_worker_pid','lifecycle_id'];
  const defined=(obj,keys)=>keys.every(k=>obj?.[k]!==null&&obj?.[k]!==undefined);
  if(!defined(base.snapshot.supervisor,supKeys)||!defined(final.supervisor,supKeys)||!defined(base.snapshot.coordinator,coKeys)||!defined(final.coordinator,coKeys))reasons.push('OWNER_EVIDENCE_INCOMPLETE');
  else if(base.snapshot.pointer_sha256!==final.pointer_sha256||!same(base.snapshot.supervisor,final.supervisor,supKeys)||!same(base.snapshot.coordinator,final.coordinator,coKeys))continuity='FAIL';
  else {
    const first=base.events.last_sequence,seqs=events.records.map(e=>e.sequence),last=final.supervisor.event_sequence;
    const complete=events.file_id===base.events.file_id&&base.events.complete&&events.complete&&count(first)!==null&&seqs.every((n,i)=>n===first+i+1)&&last===first+seqs.length;
    const bad=events.records.some(e=>['supervisor_started','supervisor_retiring','coordinator_start_failed','operation_recovery_error'].includes(e.event));
    if(bad)continuity='FAIL';
    else if(complete&&reload==='PASS'&&final.supervisor.operational.state==='core_ready'&&final.supervisor.operational.revision>base.snapshot.supervisor.operational.revision&&f?.supervisor_pid===final.supervisor.supervisor_pid&&f?.coordinator_pid===final.coordinator.coordinator_pid&&f?.selected_instance_id===instanceId)continuity='OBSERVED_CONTINUITY_PASS_AUTHENTICATION_LIMITED';
    else reasons.push('CONTINUITY_TIMELINE_INCOMPLETE');
  }
  return {r1_instrumented_manager_scenario:r1,domain_reload:reload,r2_observed_continuity:continuity,
    r2_full_release_gate:'NOT_CLOSED_BY_READ_ONLY_SNAPSHOTS',reasons,
    limits:['instrumented paths only','non-atomic snapshots','no process probes or authenticated IPC','no proof of absent unlogged transient owners','no shutdown/maintenance/freshness/performance claim']};
}

function configFor(run) {
  const absolute=path.resolve(run);if(!pathWithin(absolute,outputRoot))fail('RUN_PATH_OUTSIDE_TASK');plain(absolute);
  const c=json(path.join(absolute,'config.json'));if(!samePath(c.run,absolute)||!samePath(c.project,path.resolve(c.project)))fail('RUN_CONFIG_CONFLICT');return c;
}
function notStopped(run) {
  if(['error-baseline.json','error-final.json'].some(p=>fs.existsSync(path.join(run,p))))fail('RUN_PREVIOUSLY_STOPPED');
}
export function prepare(project,run) {
  project=path.resolve(project);run=path.resolve(run);
  if(!pathWithin(run,outputRoot)||fs.existsSync(run))fail('RUN_PATH_NOT_NEW');
  fs.mkdirSync(outputRoot,{recursive:true});plain(outputRoot);
  const checked=staticCheck(project);fs.mkdirSync(run);
  const config={schema_version:1,prepared_utc:utc(),project,run,static:checked};save(path.join(run,'config.json'),config);
  fs.copyFileSync(path.join(here,'launch-manual.ps1'),path.join(run,'launch-manual.ps1'),fs.constants.COPYFILE_EXCL);
  return {status:'PREPARED',run:path.relative(repo,run).replaceAll('\\','/'),unity_started:false};
}
export function captureBaseline(run,human) {
  if(!human)fail('HUMAN_READY_REQUIRED');const c=configFor(run);notStopped(run);if(fs.existsSync(path.join(run,'baseline.json')))fail('BASELINE_ALREADY_CAPTURED');
  const launch=json(path.join(run,'launched.json'));if(launch.diagnostic_environment!=='child_only')fail('LAUNCH_EVIDENCE_MISSING');
  const snap=snapshot(c),log=logEvidence(run);if(!log.records.length)fail('DIAGNOSTICS_NOT_PUBLISHED');
  if(snap.supervisor.operational.state!=='core_ready'||snap.coordinator.provider_state!=='ready'||snap.coordinator.adapter_worker_state!=='ready')fail('BASELINE_NOT_READY');
  const events=eventTail(path.join(c.static.supervisor_runtime,'supervisor-events.jsonl'));
  const value={schema_version:1,captured_utc:utc(),human_ready_report:true,snapshot:snap,
    log:{bytes:log.bytes.length,sha256:log.sha256,file_id:log.file_id,read_at_utc:log.read_at_utc},evidence:log.records.at(-1),events};
  save(path.join(run,'baseline.json'),value);return {status:'BASELINE_CAPTURED',evidence_checkpoint:value.evidence.checkpoint};
}
export function captureFinal(run,human) {
  if(!human)fail('HUMAN_FINAL_READY_REQUIRED');const c=configFor(run);notStopped(run);if(fs.existsSync(path.join(run,'result.json')))fail('FINAL_ALREADY_CAPTURED');
  const base=json(path.join(run,'baseline.json')),snap=snapshot(c),log=logEvidence(run);
  if(log.file_id!==base.log.file_id||log.bytes.length<base.log.bytes||digest(log.bytes.subarray(0,base.log.bytes))!==base.log.sha256)fail('EDITOR_LOG_REPLACED_OR_CHANGED');
  const records=parseEvidence(log.bytes.subarray(base.log.bytes));
  const events=eventTail(path.join(c.static.supervisor_runtime,'supervisor-events.jsonl'),base.events.size);
  const result={schema_version:1,captured_utc:utc(),human_returned_edit_ready:true,verdict:evaluate(base,snap,records,events),snapshot:snap,evidence:records,events,
    log:{bytes:log.bytes.length,sha256:log.sha256,file_id:log.file_id,read_at_utc:log.read_at_utc},mcp_calls:0,ipc_calls:0,process_probes:0};
  save(path.join(run,'result.json'),result);return {status:'FINAL_CAPTURED',...result.verdict};
}

async function main() {
  const [action,...args]=process.argv.slice(2);const get=k=>{const i=args.indexOf(k);return i<0?null:args[i+1];};
  let run=get('--run');
  try {
    if(!run)fail('RUN_ARGUMENT_REQUIRED');
    if(action==='prepare'){if(!get('--project'))fail('PROJECT_ARGUMENT_REQUIRED');console.log(JSON.stringify(prepare(get('--project'),run)));}
    else if(action==='baseline')console.log(JSON.stringify(captureBaseline(run,args.includes('--human-ready'))));
    else if(action==='final')console.log(JSON.stringify(captureFinal(run,args.includes('--human-edit-ready'))));
    else fail('UNKNOWN_ACTION');
  }catch(e){const code=/^[A-Z_]+$/.test(e.message)?e.message:'CAPTURE_FAILED';
    const error={status:'STOPPED_NO_RETRY',error_code:code,at_utc:utc(),mcp_calls:0,unity_started_by_collector:false};
    if(run&&fs.existsSync(run)&&pathWithin(path.resolve(run),outputRoot)){
      const name=path.join(run,`error-${action}.json`);if(!fs.existsSync(name))save(name,error);
    }
    console.log(JSON.stringify(error));process.exitCode=1;
  }
}
if(process.argv[1]&&samePath(process.argv[1],fileURLToPath(import.meta.url)))await main();
