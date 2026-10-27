// Bounded exact-action disk evidence. No scans, imports, RPCs or process probes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const repo=path.resolve(process.cwd()),project=path.resolve(process.argv[2]);
const action='557dac20192e44a887958eccab20b40c';
assert(/^[a-f0-9]{32}$/.test(action));
const manager=path.join(process.env.LOCALAPPDATA,'Rice/CodeDB/manager-actions');
const runtime=path.join(project,'AIWork/.runtime/codedb/control/contracts/v0.3-control/v2/supervisor');
const output=path.join(repo,'.artifacts/tests/install-handoff/test4-first-install-failure-01');
assert(!fs.existsSync(output),'Preserve earlier evidence');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const records={};let count=0;
function guard(p,base){const r=path.relative(base,p);assert(!r.startsWith('..')&&!path.isAbsolute(r));for(let c=p;;c=path.dirname(c)){if(fs.existsSync(c))assert(!fs.lstatSync(c).isSymbolicLink(),'Redirected path');if(c===path.dirname(c))break;}}
function read(label,p,base,max=262144,presence=false){guard(p,base);assert(++count<=10);const row={observed_utc:new Date().toISOString()};records[label]=row;if(!fs.existsSync(p)){row.exists=false;return null;}const s=fs.statSync(p);assert(s.isFile()&&s.size<=max);row.exists=true;row.bytes=s.size;if(presence){row.content_read=false;return null;}const bytes=fs.readFileSync(p);row.sha256=hash(bytes);const value=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));row.value=value;return value;}
const map=read('action_map',path.join(runtime,'manager-actions',action+'.json'),project);
if(map){assert.equal(map.manager_action_id,action);assert(Array.isArray(map.operation_ids)&&map.operation_ids.length===1);const id=map.latest_operation_id;assert(/^[a-f0-9]{32}$/.test(id)&&id===map.operation_ids[0]);read('operation',path.join(runtime,'operation-history',id+'.json'),project,4194304);}
const manifest=read('action_manifest',path.join(manager,action,'action.json'),manager);
const key=hash(path.resolve(project).replaceAll('\\','/').replace(/\/$/,'').toLowerCase());
const indices=path.join(manager,key.slice(0,24));
read('current_index',path.join(indices,'current-action-'+action+'.json'),manager);
read('resolved_index',path.join(indices,'resolved-action-'+action+'.json'),manager);
// Follow only exact, action-manifest-declared stage IDs; never enumerate receipts.
const stage=manifest?.stages?.length===1?manifest.stages[0]:null;
const stageId=typeof stage==='string'?stage:stage?.stage_id;
if(stageId&&/^[a-f0-9]{64}$/.test(stageId))read('stage_terminal',path.join(manager,action,stageId.slice(0,16)+'.terminal.json'),manager,4194304);
read('selected_pointer_presence',path.join(project,'AIWork/.runtime/codedb/control/current-instance.json'),project,262144,true);
function clean(v){if(typeof v==='string'){let s=v.replaceAll('\\','/');for(const [p,label]of [[project,'<test4-root>'],[repo,'<worktree-root>'],[manager,'<manager-actions-root>']])s=s.replace(new RegExp(p.replaceAll('\\','/').replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'),label);return s.replace(/\b[a-z]:\/[^\r\n"'<>]+/gi,'<machine-path>');}if(Array.isArray(v))return v.map(clean);if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,/token|secret|password|credential/i.test(k)?'<redacted>':clean(x)]));return v;}
const result=clean({action_id:action,atomic_snapshot:false,records_read:count,records});guard(output,repo);fs.mkdirSync(output);const bytes=JSON.stringify(result,null,2)+'\n';fs.writeFileSync(path.join(output,'snapshot.json'),bytes,{flag:'wx'});
const op=records.operation?.value;
console.log(JSON.stringify({artifact:path.relative(repo,output).replaceAll('\\','/')+'/snapshot.json',sha256:hash(bytes),records_read:count,presence:Object.fromEntries(Object.entries(records).map(([k,v])=>[k,v.exists])),manifest_fields:manifest?Object.keys(manifest):null,manifest_stages:clean(manifest?.stages),operation:clean(op?{id:op.operation_id,state:op.state,phase:op.phase,disposition:op.execution_disposition,result:op.result,error:op.error,child_close:op.child_execution?.close}:null),current_index:clean(records.current_index?.value),resolved_index:clean(records.resolved_index?.value)},null,2));
