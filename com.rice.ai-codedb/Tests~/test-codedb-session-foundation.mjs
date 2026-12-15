// Isolated source acceptance only. Never opens Unity, MCP, Provider or consumers.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import assert from 'node:assert/strict';
import { SessionAuthority } from '../Tools~/codedb-session-authority.mjs';
import { parseDocument, parseStrictBytes, locateProject, gateIdentity, hashBytes } from '../Tools~/codedb-session-contract.mjs';

const checkout = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const evidenceRoot = path.join(checkout,'.artifacts/codedb/slice-a'); fs.mkdirSync(evidenceRoot, {recursive:true});
const output = fs.mkdtempSync(path.join(evidenceRoot, 'run-'));
const results = []; let n = 0;
const selection = process.argv.find(v=>v.startsWith('--match='))?.slice(8);
const id = () => (++n).toString(16).padStart(32,'0');
const encode = v => Buffer.from(JSON.stringify(v));
const binding = { control_contract_id:'session-foundation', control_contract_version:2, control_contract_sha256:'b'.repeat(64),
  runtime_contract_sha256:'c'.repeat(64),instance_id:'1'.repeat(32),generation_id:'poc.52',activation_epoch:'2'.repeat(32),lifecycle_id:'isolated',owner_epoch:'3'.repeat(32) };
function project(name) {
  const root = path.join(output,name); for(const dir of ['Assets','Packages','ProjectSettings']) fs.mkdirSync(path.join(root,dir),{recursive:true});
  fs.writeFileSync(path.join(root,'Packages/manifest.json'),'{}'); fs.writeFileSync(path.join(root,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: synthetic'); return root;
}
const root=project('vectors'), location=locateProject(root);
const content = { schema_version:1,kind:'coordinator_fact',provider_state:'ready',adapter_enabled:true,adapter_state:'watching',
  provider_query:{state:'Available',reason_code:'SERVICE_READY'},adapter_query:{state:'Available',reason_code:'SERVICE_READY'},reason_code:'SERVICE_READY',detail:'Synthetic only.' };
function source(reg, inner=content, revision=1, loc=location) {
  const fact_json=typeof inner==='string'?inner:JSON.stringify(inner);
  return {schema_version:1,kind:'codedb_source_fact',project_identity:loc.project_identity,binding:{...binding},
    source_kind:reg.source_kind,operation_id:reg.operation_id,producer_epoch:reg.producer_epoch,source_revision:revision,
    observed_at:new Date().toISOString(),fact_json,fact_sha256:hashBytes(Buffer.from(fact_json))};
}
const base=source({source_kind:'coordinator',operation_id:null,producer_epoch:'4'.repeat(32)});
const vectors=[];
function vector(name,value,expected='OK',options={}) {
  vectors.push({name,contract:'source-wire',base64:(Buffer.isBuffer(value)?value:encode(value)).toString('base64'),expected,gate:false,raw:false,...options});
}
vector('valid source',base); vector('raw whitespace/order retained',source({source_kind:'coordinator',operation_id:null,producer_epoch:'4'.repeat(32)},' \n'+JSON.stringify(content,null,2)+'\n'));
vector('raw depth 64 boundary',Buffer.from('{"x":'+'['.repeat(62)+'0'+']'.repeat(62)+'}'),'OK',{raw:true});
vector('raw depth 65 rejected',Buffer.from('{"x":'+'['.repeat(63)+'0'+']'.repeat(63)+'}'),'INCOMPATIBLE_SCHEMA',{raw:true});
for(const [name,detail,expected] of [['Unicode scalar boundary','🧪'.repeat(256),'OK'],['Unicode scalar overflow','🧪'.repeat(257),'INCOMPATIBLE_SCHEMA'],['reason C1 control','bad\u0085text','INCOMPATIBLE_SCHEMA']])
  vector(name,source({source_kind:'coordinator',operation_id:null,producer_epoch:'4'.repeat(32)},{...content,detail}),expected);
for(const [name,raw] of [ ['BOM',Buffer.concat([Buffer.from([239,187,191]),encode(base)])],['invalid UTF8',Buffer.from([123,34,120,34,58,34,255,34,125])],
 ['duplicate',Buffer.from('{"x":1,"x":2}')],['escaped duplicate',Buffer.from('{"x":1,"\\u0078":2}')],['case ambiguity',Buffer.from('{"kind":1,"Kind":2}')],
 ['unpaired escaped surrogate',Buffer.from('{"x":"\\ud800"}')],['non-object',Buffer.from('[]')],['trailing object',Buffer.from('{}{}')],['empty',Buffer.alloc(0)],
 ['decimal integer',Buffer.from(JSON.stringify(base).replace('"schema_version":1','"schema_version":1.0'))],
 ['exponent integer',Buffer.from(JSON.stringify(base).replace('"schema_version":1','"schema_version":1e0'))],
 ['unsafe integer',Buffer.from(JSON.stringify(base).replace('"source_revision":1','"source_revision":9007199254740992'))] ]) vector(name,raw,'INCOMPATIBLE_SCHEMA');
for(const [name,change] of [['unknown field',v=>v.extra=1],['missing required',v=>delete v.binding.owner_epoch],['null binding',v=>v.binding=null],
 ['wrong type',v=>v.schema_version=true],['zero revision',v=>v.source_revision=0],['hash mismatch',v=>v.fact_sha256='e'.repeat(64)],
 ['calendar invalid',v=>v.observed_at='2026-02-30T00:00:00Z'],['kind mismatch',v=>v.source_kind='observation']]) {
 const v=structuredClone(base);change(v);vector(name,v,'INCOMPATIBLE_SCHEMA');
}
vector('wire over byte limit',Buffer.alloc(65537,32),'RESPONSE_TOO_LARGE');
vector('wire at byte limit',Buffer.concat([encode(base),Buffer.alloc(65536-encode(base).length,32)]));
vector('binding accepted',base,'OK',{gate:true});
for(const [name,change,code] of [['wrong project',v=>v.project_identity='sha256:'+'e'.repeat(64),'BINDING_CONFLICT'],
 ['wrong contract',v=>v.binding.control_contract_id='other','BINDING_CONFLICT'],['old owner',v=>v.binding.owner_epoch='e'.repeat(32),'OWNER_EPOCH_INVALIDATED']]) {
 const v=structuredClone(base);change(v);vector(name,v,code,{gate:true});
}
// Frozen examples are input data only; expected schema/semantic classifications
// remain explicit rather than reusing the design checker as production code.
const design=path.join(checkout,'.ai/tasks/v0.3.0/cdb-v03-ready-observation-deadline');
for(const c of JSON.parse(fs.readFileSync(path.join(design,'snapshot-wire.examples.json'))).cases)
  vector('snapshot '+c.name,c.message,c.schema_valid?'OK':'INCOMPATIBLE_SCHEMA',{contract:'snapshot-wire'});
for(const c of JSON.parse(fs.readFileSync(path.join(design,'source-publication.examples.json'))).cases) {
  if (!c.target || c.target==='publication-state.schema.draft.json') continue; // transition semantics tested below
  vector('source '+c.name,c.document,c.schema_valid && c.document_constraints_valid?'OK':'INCOMPATIBLE_SCHEMA',{contract:c.target.replace('.schema.draft.json','')});
}
for(const v of vectors) if(v.gate){v.projectRoot=root;v.bindingBase64=encode(binding).toString('base64');}
const junction=path.join(output,'junction'); fs.symlinkSync(root,junction,'junction');
const paths=[{name:'normalized project',path:root,expected:'OK'},{name:'relative path',path:'relative',expected:'BINDING_CONFLICT'},
 {name:'missing markers',path:output,expected:'BINDING_CONFLICT'},{name:'junction project',path:junction,expected:'BINDING_CONFLICT'},
 {name:'normalized parent',path:path.join(root,'..',path.basename(root)),expected:'OK'}];
// Repair regressions: real project directories, shared expected rejection rules,
// and explicit invariant lowercase identities independent of the Node locator.
for (const [name, lower] of [['ΑΣ','ασ'],['İ','İ'],['𐐀','𐐨'],['中文','中文']]) {
  const unicodeRoot=project('unicode-'+name);
  const identity='sha256:'+hashBytes(Buffer.from(output.toLowerCase().replaceAll('\\','/')+'/unicode-'+lower));
  paths.push({name:'Unicode project '+name,path:unicodeRoot,expected:'OK',expectedIdentity:identity});
}
paths.push(
 {name:'drive-rooted without drive',path:root.slice(2),expected:'BINDING_CONFLICT'},
 {name:'drive-rooted forward slash',path:root.slice(2).replaceAll('\\','/'),expected:'BINDING_CONFLICT'},
 {name:'drive-relative root',path:root.slice(0,2)+root.slice(3),expected:'BINDING_CONFLICT'},
 {name:'trailing dot alias',path:root+'.',expected:'BINDING_CONFLICT'},
 {name:'trailing space alias',path:root+' ',expected:'BINDING_CONFLICT'},
 {name:'parent trailing dot alias',path:root.replace(path.basename(output),path.basename(output)+'.'),expected:'BINDING_CONFLICT'},
 {name:'ordinary dot navigation',path:root+path.sep+'.'+path.sep,expected:'OK',expectedIdentity:location.project_identity},
 {name:'trailing directory separator',path:root+path.sep,expected:'OK',expectedIdentity:location.project_identity},
 {name:'drive letter case',path:root[0].toLowerCase()+root.slice(1),expected:'OK',expectedIdentity:location.project_identity},
 {name:'forward slash absolute path',path:root.replaceAll('\\','/'),expected:'OK',expectedIdentity:location.project_identity},
 {name:'incomplete UNC root',path:'\\\\server',expected:'BINDING_CONFLICT'}
);
const corpus=path.join(output,'vectors.json');fs.writeFileSync(corpus,JSON.stringify({vectors,paths}));
async function test(name, run) {if(selection && !new RegExp(selection).test(name)){results.push({name,status:'SKIPPED'});return;}const start=performance.now();try {await run();results.push({name,status:'PASS',elapsed_ms:Math.round(performance.now()-start)});console.log('PASS '+name);}catch(e){results.push({name,status:'FAIL',error:e.stack});throw e;}}
async function rejectsCode(promise,code){let caught;try{await promise;}catch(e){caught=e;}assert(caught,`Expected ${code}`);assert.equal(caught.code,code,caught.stack);}
const authorities=[];
function bootstrap(loc,b= binding) {
  const token=Object.freeze({syntheticTransport:id()}), exit=Object.freeze({syntheticExit:id()});
  const adapter={
    async verifyExecution({execution}) {
      const p=path.join(loc.control_root,execution.execution_ref.relative_path);
      const bts=fs.readFileSync(p); const parsed=JSON.parse(bts);
      assert.equal(hashBytes(bts),execution.execution_ref.sha256);assert.equal(parsed.revision,execution.execution_ref.revision);
      assert.equal(parsed.admission_id,execution.admission_id);
      return {project_identity:loc.project_identity,binding:b,admission:structuredClone(execution)};
    },
    async verifyProducer({document,transport}) {if(transport!==token)return false;return {project_identity:loc.project_identity,binding:b,document:structuredClone(document)};},
    async verifyRetirement({admissionId,evidence}) {if(evidence!==exit)return false;return {project_identity:loc.project_identity,binding:b,admission_id:admissionId};},
    async verifyInternalEvent({event,evidence}) {if(evidence!==exit)return false;
      const {record_ref,...payload}=event,raw=fs.readFileSync(path.join(loc.control_root,record_ref.relative_path));
      assert.equal(hashBytes(raw),record_ref.sha256);assert.deepEqual(JSON.parse(raw),payload);
      return {project_identity:loc.project_identity,binding:b,event};}
  };return {adapter,token,exit};
}
async function setup(name, mode) {
  const p=project(name),loc=locateProject(p),b=bootstrap(loc),log=path.join(p,'io-log.jsonl');
  let workerFactory;
  if(mode){
    const module=path.join(p,'io.mjs');fs.writeFileSync(module,faultModule(mode,log));
    workerFactory=(url,options)=>new Worker(url,{...options,workerData:{...options.workerData,ioModule:pathToFileURL(module).href}});
  }
  const a=await SessionAuthority.create({projectRoot:p,binding,bootstrap:b.adapter,workerFactory});authorities.push(a);return {a,loc,...b,log};
}
function admission(ctx,kind='coordinator',operation=null,expected=null,padding='') {
  const admission_id=id(),relative_path=`contracts/fixture/executions/${admission_id}${padding}.json`,p=path.join(ctx.loc.control_root,relative_path);
  fs.mkdirSync(path.dirname(p),{recursive:true});const raw=encode({admission_id,revision:1,kind:'synthetic-execution'});fs.writeFileSync(p,raw);
  return {admission_id,source_kind:kind,operation_id:operation,expected_producer_epoch:expected,
    execution_ref:{relative_path,revision:1,sha256:hashBytes(raw)},state:'Admitted'};
}
function request(ctx,a){return {schema_version:1,kind:'codedb_register_producer',registration_request_id:id(),admission_id:a.admission_id,
  project_identity:ctx.loc.project_identity,binding:{...binding},source_kind:a.source_kind,operation_id:a.operation_id,expected_producer_epoch:a.expected_producer_epoch};}
async function register(ctx,a){await ctx.a.admit(a);const q=request(ctx,a);const r=await ctx.a.register(encode(q),ctx.token);return {q,r};}
function current(ctx){return parseDocument(ctx.a.readPublicationBytes(),'publication-state');}
async function internal(ctx,payload){
  const event={expected_commit_revision:ctx.a.commitRevision,observed_at:new Date().toISOString(),...payload};
  const relative_path=`contracts/fixture/internal/${id()}.json`,p=path.join(ctx.loc.control_root,relative_path),raw=encode(event);
  fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,raw);event.record_ref={relative_path,revision:1,sha256:hashBytes(raw)};
  await ctx.a.applyInternalEvent(event,ctx.exit);
}
function faultModule(mode,log){return `
import fsSync from 'node:fs';
const mode=${JSON.stringify(mode)}, log=${JSON.stringify(log)};
const record=(v)=>fsSync.appendFileSync(log,JSON.stringify(v)+'\\n');
let renames=0,opens=0;
export function createIO(fs) {return {...fs,
 async open(p,...args){
   if(String(p).endsWith('publication-state.json')){record({stage:'verification-read'});if(mode==='verification-timeout')await new Promise(r=>setTimeout(r,650));}
   const h=await fs.open(p,...args);
   if(String(p).endsWith('.tmp')){opens++; if(opens>1 && mode==='prepare'){h.writeFile=async()=>{const err=new Error('injected prepare');err.code='EIO';throw err;};}}
   return h;
 },
 async rename(from,to){
   renames++;record({stage:'rename',renames});
   if(renames>1 && mode==='slow') await new Promise(r=>setTimeout(r,220));
   if(renames>1 && mode==='cpu'){const end=Date.now()+180;while(Date.now()<end){}}
   if(renames>1 && mode==='known-not-applied'){const e=new Error('not applied');e.code='EBUSY';e.notApplied=true;throw e;}
   await fs.rename(from,to);
   if(renames>1 && ['after-replace','verification-timeout'].includes(mode)){const e=new Error('ambiguous after replacement');e.code='EIO';throw e;}
   if(renames>1 && mode==='owner-loss') await fs.writeFile(to.replace('publication-state.json','owner-record.json'),'foreign-owner');
   if(renames>1 && mode==='unknown'){await fs.writeFile(to,'{}');throw new Error('indeterminate');}
 }
};}
`;}

try {
 await test('C#/PowerShell/Node share raw-byte/schema/identity/path vectors',async()=>{
   for(const v of vectors){let code='OK';try{const doc=v.raw?parseStrictBytes(Buffer.from(v.base64,'base64')):parseDocument(Buffer.from(v.base64,'base64'),v.contract);if(v.gate)gateIdentity(doc,locateProject(v.projectRoot),binding);}catch(e){code=e.code;}
     assert.equal(code,v.expected,v.name);}
   for(const v of paths){let code='OK',loc;try{loc=locateProject(v.path);}catch(e){code=e.code;}assert.equal(code,v.expected,v.name);if(v.expectedIdentity)assert.equal(loc.project_identity,v.expectedIdentity,v.name);}
   const ps=spawnSync('pwsh',['-NoProfile','-File',fileURLToPath(new URL('./session-contract-vectors.ps1',import.meta.url)),'-CorpusPath',corpus],{encoding:'utf8',timeout:60000});
   fs.writeFileSync(path.join(output,'powershell-output.txt'),ps.stdout+ps.stderr);assert.equal(ps.status,0,ps.stderr);
   const actual=JSON.parse(ps.stdout.trim());for(const r of actual){const v=vectors.find(v=>v.name===r.name)??paths.find(v=>v.name===r.name);assert.equal(r.code,v.expected,`${r.entry}: ${r.name}`);
     if(r.location)assert.deepEqual(r.location,JSON.parse(JSON.stringify(locateProject(v.path))));}
   fs.writeFileSync(path.join(output,'cross-language-results.json'),JSON.stringify(actual,null,2));
 });
 await test('fresh authority and same-project contract contention; no legacy fallback',async()=>{
   const ctx=await setup('contention');const initial=current(ctx);assert.equal(initial.published_snapshot.backend.state,'Starting');assert.equal(initial.accepted_sources.length,0);
   assert.equal(parseDocument(ctx.a.readSnapshotBytes(),'snapshot-wire').observation.state,'None');
   await rejectsCode(SessionAuthority.create({projectRoot:ctx.loc.project_root,binding:{...binding,control_contract_id:'another'},bootstrap:ctx.adapter}),'BINDING_CONFLICT');
   assert.equal(ctx.a.commitRevision,1);assert.deepEqual(current(ctx),initial);
   for(const name of ['legacy-fixed','mixed']){const p=project(name),l=locateProject(p);fs.mkdirSync(l.authority_root,{recursive:true});fs.writeFileSync(path.join(l.authority_root,'supervisor-state.json'),'old evidence');
     if(name==='mixed')fs.writeFileSync(path.join(l.authority_root,'publication-state.json'),'new-looking');
     await rejectsCode(SessionAuthority.create({projectRoot:p,binding,bootstrap:bootstrap(l).adapter}),'BINDING_CONFLICT');assert.equal(fs.readFileSync(path.join(l.authority_root,'supervisor-state.json'),'utf8'),'old evidence');}
   const p=project('parallel-old-contracts'),l=locateProject(p);
   for(const contract of ['old-a','old-b']){const dir=path.join(l.control_root,'contracts',contract,'v1/supervisor');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'supervisor.lock'),'preserve old owner');}
   await rejectsCode(SessionAuthority.create({projectRoot:p,binding,bootstrap:bootstrap(l).adapter}),'BINDING_CONFLICT');assert(!fs.existsSync(l.authority_root));
 });
 await test('registration replay/consumption/retirement/replacement and identity fencing',async()=>{
   const c=await setup('registration'),a=admission(c),{q,r}=await register(c,a);const revision=c.a.commitRevision;
   assert.deepEqual(await c.a.register(encode(q),c.token),r);assert.equal(c.a.commitRevision,revision);
   await rejectsCode(c.a.register(encode({...q,registration_request_id:id()}),c.token),'BINDING_CONFLICT');
   await rejectsCode(c.a.register(encode({...q,expected_producer_epoch:id()}),c.token),'BINDING_CONFLICT');
   await rejectsCode(c.a.register(encode(q),{}),'BINDING_CONFLICT');
   const f=source(r,content,1,c.loc);await c.a.acceptSource(encode(f),c.token);const accepted=c.a.commitRevision;
   await c.a.acceptSource(encode(f),c.token);assert.equal(c.a.commitRevision,accepted);
   await rejectsCode(c.a.acceptSource(encode({...f,fact_json:f.fact_json+' ',fact_sha256:hashBytes(Buffer.from(f.fact_json+' '))}),c.token),'BINDING_CONFLICT');
   await rejectsCode(c.a.acceptSource(encode({...f,binding:{...binding,owner_epoch:id()}}),c.token),'OWNER_EPOCH_INVALIDATED');
   await rejectsCode(c.a.acceptSource(encode({...f,binding:{...binding,control_contract_id:'wrong'}}),c.token),'BINDING_CONFLICT');
   assert.equal(c.a.commitRevision,accepted);assert.equal(current(c).internal_facts.backend.state,'Running');
   await c.a.retire(a.admission_id,c.exit);await rejectsCode(c.a.register(encode(q),c.token),'BINDING_CONFLICT');
   await rejectsCode(c.a.acceptSource(encode({...f,source_revision:2}),c.token),'OWNER_EPOCH_INVALIDATED');
   assert.equal(current(c).internal_facts.backend.state,'Degraded');assert.equal(current(c).accepted_sources.length,0);
   const replacement=admission(c,'coordinator',null,r.producer_epoch),next=await register(c,replacement);assert.notEqual(next.r.producer_epoch,r.producer_epoch);
   await c.a.acceptSource(encode(source(next.r,content,1,c.loc)),c.token);assert.equal(current(c).accepted_sources[0].source_revision,1);
 });
 await test('256/257 capacity retains tombstones and terminal/retirement updates',async()=>{
   const c=await setup('capacity');let previous=null,last;
   const operation=admission(c,'operation',id()),operationReg=await register(c,operation);
   for(let i=0;i<255;i++){const a=admission(c,'coordinator',null,previous),{q,r}=await register(c,a);last={a,q,r};
     if(i<254)await c.a.retire(a.admission_id,c.exit);previous=r.producer_epoch;}
   assert.equal(current(c).admissions.length,256);assert.equal(current(c).registrations.length,256);
   await c.a.acceptSource(encode(source(last.r,content,1,c.loc)),c.token);
   assert.deepEqual(await c.a.register(encode(last.q),c.token),last.r);
   await c.a.retire(last.a.admission_id,c.exit);
   const terminal={schema_version:1,kind:'operation_fact',action:'repair',phase:'Completed',preflight:null,journal_ref:operation.execution_ref,reason_code:'OPERATION_COMPLETED',detail:'Terminal at full capacity.'};
   await c.a.acceptSource(encode(source(operationReg.r,terminal,1,c.loc)),c.token);await c.a.retire(operation.admission_id,c.exit);
   await rejectsCode(c.a.admit(admission(c,'coordinator',null,last.r.producer_epoch)),'BUSY');
   assert.equal(current(c).registrations.filter(r=>r.state==='Retired').length,256);
 });
 await test('paired byte reservation rejects long encoded paths before preparing',async()=>{
   const c=await setup('pair-budget'),a=admission(c);const relative='contracts/'+Array(25).fill('中'.repeat(100)).join('/')+'/execution.json';
   const raw=encode({admission_id:a.admission_id,revision:1,kind:'synthetic-execution'}),p=path.join(c.loc.control_root,relative);
   fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,raw);a.execution_ref={relative_path:relative,revision:1,sha256:hashBytes(raw)};
   await rejectsCode(c.a.admit(a),'RESPONSE_TOO_LARGE');assert.equal(current(c).admissions.length,0);assert.equal(c.a.commitRevision,1);
   assert.deepEqual(fs.readdirSync(path.join(c.loc.authority_root,'publication-staging')),[]);
 });
 await test('observation progress/failure retain attributed completed evidence',async()=>{
   const c=await setup('observation'),coordinator=await register(c,admission(c)),cf=source(coordinator.r,content,1,c.loc);
   await c.a.acceptSource(encode(cf),c.token);const observer=await register(c,admission(c,'observation'));
   await internal(c,{kind:'editor',service_eligibility:'Online',last_lease_observed_at:new Date().toISOString(),valid_until:new Date(Date.now()+60000).toISOString()});
   const factRef=Object.fromEntries(['source_kind','operation_id','producer_epoch','source_revision','fact_sha256'].map(k=>[k,cf[k]]));
   const completed={schema_version:1,kind:'observation_fact',check_operation_id:id(),phase:'Completed',evidence:{evidence_id:id(),observed_at:cf.observed_at,
     prerequisite:'Passed',installed:'Passed',configured:'Passed',mcp_available:'Passed',coordinator_fact_ref:factRef},reason_code:'EVIDENCE_CONFIRMED',detail:'Synthetic accepted result.'};
   await internal(c,{kind:'refresh',state:'Queued',operation_id:completed.check_operation_id,deadline_at:new Date(Date.now()+15000).toISOString(),failure_code:null});
   await c.a.acceptSource(encode(source(observer.r,{...completed,phase:'Running',evidence:null,reason_code:'CHECK_RUNNING'},1,c.loc)),c.token);
   await c.a.acceptSource(encode(source(observer.r,completed,2,c.loc)),c.token);const accepted=current(c).accepted_observation;
   const progress={...completed,check_operation_id:id(),phase:'Running',evidence:null,reason_code:'CHECK_RUNNING'};
   await internal(c,{kind:'refresh',state:'Queued',operation_id:progress.check_operation_id,deadline_at:new Date(Date.now()+15000).toISOString(),failure_code:null});
   await c.a.acceptSource(encode(source(observer.r,progress,3,c.loc)),c.token);
   await c.a.acceptSource(encode(source(observer.r,{...progress,phase:'Failed',reason_code:'CHECK_FAILED'},4,c.loc)),c.token);
   assert.deepEqual(current(c).accepted_observation,accepted);assert.equal(current(c).accepted_sources.find(f=>f.source_kind==='observation').source_revision,4);
   await c.a.acceptSource(encode(source(coordinator.r,content,2,c.loc)),c.token);assert.deepEqual(current(c).accepted_observation,accepted);
 });
 await test('operation reservation 16/17 and terminal retained after source retirement',async()=>{
   const c=await setup('operations');let last;
   for(let i=0;i<16;i++){const a=admission(c,'operation',id()),r=await register(c,a);last={a,...r};}
   await rejectsCode(c.a.admit(admission(c,'operation',id())),'BUSY');
   const inner={schema_version:1,kind:'operation_fact',action:'repair',phase:'Completed',preflight:{state:'Allowed',observed_at:'2026-10-30T00:00:00Z',valid_until:'2026-10-30T00:00:10Z',reason_code:'PREFLIGHT_ALLOWED'},
     journal_ref:last.a.execution_ref,reason_code:'OPERATION_COMPLETED',detail:'Synthetic terminal.'};
   await c.a.acceptSource(encode(source(last.r,inner,1,c.loc)),c.token);await c.a.retire(last.a.admission_id,c.exit);
   const pub=current(c);assert.equal(pub.accepted_sources.length,1);assert.equal(pub.operation_observations.length,1);
   await rejectsCode(c.a.acceptSource(encode(source(last.r,inner,2,c.loc)),c.token),'OWNER_EPOCH_INVALIDATED');
 });
 await test('ambiguous replacement verifies once; reply and pointer follow full commit',async()=>{
   const c=await setup('ambiguous','after-replace'),a=admission(c);await c.a.admit(a);
   assert.equal(c.a.commitRevision,2);const raw=fs.readFileSync(path.join(c.loc.authority_root,'publication-state.json'));
   assert.equal(hashBytes(raw),hashBytes(c.a.readPublicationBytes()));
   const log=fs.readFileSync(c.log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(log.filter(x=>x.stage==='verification-read').length,1);
 });
 await test('known-not-applied rename retries bounded; failure leaves memory and evidence',async()=>{
   const c=await setup('known-not-applied','known-not-applied'),before=c.a.readPublicationBytes();
   await rejectsCode(c.a.admit(admission(c)),'BACKEND_UNAVAILABLE');assert.equal(c.a.commitRevision,1);assert.deepEqual(c.a.readPublicationBytes(),before);
   const log=fs.readFileSync(c.log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(log.filter(x=>x.stage==='rename').length,4);
   const files=fs.readdirSync(path.join(c.loc.authority_root,'publication-staging'));assert.deepEqual(files,['publication-failure.json']);
   await rejectsCode(c.a.admit(admission(c)),'BACKEND_UNAVAILABLE');assert.equal(fs.readdirSync(path.join(c.loc.authority_root,'publication-staging')).length,1);
 });
 await test('prepare failure leaves prior commit and one bounded diagnostic',async()=>{
   const c=await setup('prepare','prepare'),before=c.a.readPublicationBytes();await rejectsCode(c.a.admit(admission(c)),'BACKEND_UNAVAILABLE');
   assert.deepEqual(c.a.readPublicationBytes(),before);assert.deepEqual(fs.readdirSync(path.join(c.loc.authority_root,'publication-staging')),['publication-failure.json']);
   assert(fs.statSync(path.join(c.loc.authority_root,'publication-staging/publication-failure.json')).size<=4096);
 });
 await test('ambiguous verification has one 500ms logical sub-budget and retains evidence',async()=>{
   const c=await setup('verification-timeout','verification-timeout');await rejectsCode(c.a.admit(admission(c)),'BACKEND_UNAVAILABLE');
   assert.equal(c.a.unavailable,true);assert.equal(c.a.commitRevision,1);
   const log=fs.readFileSync(c.log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(log.filter(x=>x.stage==='verification-read').length,1);
 });
 await test('owner loss after replace has no memory publication or success',async()=>{
   const c=await setup('owner-loss','owner-loss');await rejectsCode(c.a.admit(admission(c)),'OWNER_EPOCH_INVALIDATED');
   assert.equal(c.a.commitRevision,1);assert.equal(c.a.unavailable,true);assert.throws(()=>c.a.readPublicationBytes(),e=>e.code==='BACKEND_UNAVAILABLE');
 });
 await test('indeterminate/corrupt replacement closes admission; no second writer',async()=>{
   const c=await setup('unknown','unknown');await rejectsCode(c.a.admit(admission(c)),'BACKEND_UNAVAILABLE');
   await rejectsCode(c.a.admit(admission(c)),'BACKEND_UNAVAILABLE');assert.equal(c.a.commitRevision,1);
   const log=fs.readFileSync(c.log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(log.filter(x=>x.stage==='verification-read').length,1);assert.equal(log.filter(x=>x.stage==='rename').length,2);
 });
 await test('late IO retains one writer and discards late success; fast read loop stays responsive',async()=>{
   const c=await setup('late','slow');let ticks=0;const interval=setInterval(()=>{ticks++;if(c.a.unavailable)assert.throws(()=>c.a.readSnapshotBytes(),e=>e.code==='BACKEND_UNAVAILABLE');else assert.equal(parseDocument(c.a.readSnapshotBytes(),'snapshot-wire').backend.state,'Starting');},10);
   try{await rejectsCode(c.a.admit(admission(c),75),'BACKEND_UNAVAILABLE');await rejectsCode(c.a.admit(admission(c)),'BACKEND_UNAVAILABLE');
     // dispose gives the original 220ms writer up to 1500ms to settle; it never replaces it.
     // The longer blocked-writer BUSY/release case is covered by publication-gate P13.
     await c.a.dispose();assert.equal(c.a.commitRevision,1);assert.equal(c.a.unavailable,true);assert(ticks>=10);
   }finally{clearInterval(interval);}
   const log=fs.readFileSync(c.log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(log.filter(x=>x.stage==='rename').length,2);
 });
 await test('worker CPU encoding/disk boundary does not block main event loop',async()=>{
   const c=await setup('cpu','cpu');let ticks=0;const interval=setInterval(()=>ticks++,10);try{await c.a.admit(admission(c));assert(ticks>=8);}finally{clearInterval(interval);}
 });
 await test('unknown staging files and redirects are retained and block writing',async()=>{
   const c=await setup('staging'),staging=path.join(c.loc.authority_root,'publication-staging');fs.writeFileSync(path.join(staging,'foreign.txt'),'preserve');
   await rejectsCode(c.a.admit(admission(c)),'BACKEND_UNAVAILABLE');assert.equal(c.a.commitRevision,1);assert.equal(fs.readFileSync(path.join(staging,'foreign.txt'),'utf8'),'preserve');
 });
} catch(e) { console.error(e.stack);process.exitCode=1; }
finally {
 for(const a of authorities) {try{await a.dispose();}catch(e){results.push({name:'worker disposal',status:'FAIL',error:e.message});process.exitCode=1;}}
 fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({evidence:'SOURCE_ISOLATED_ONLY',selection:selection??null,vectors:vectors.length,paths:paths.length,results},null,2));
 console.log(JSON.stringify({output,vectors:vectors.length,paths:paths.length,passed:results.filter(x=>x.status==='PASS').length,failed:results.filter(x=>x.status==='FAIL')},null,2));
}
