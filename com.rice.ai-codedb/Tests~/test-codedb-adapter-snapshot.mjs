// Isolated production adapter integration. Never opens a user Unity project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import readline from 'node:readline';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
const self = fileURLToPath(import.meta.url), pkg = path.resolve(path.dirname(self), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(pkg, 'Payload~/payload-manifest.json')));
const generation = manifest.generation_id, sourceGeneration = path.join(pkg, 'Payload~/Generations', generation);
const modulePath = path.join(sourceGeneration, 'shared/codedb-text-adapter-snapshot.mjs');
const api = await import(pathToFileURL(modulePath));
const systemRoot = process.env.SystemRoot;
assert.ok(systemRoot && path.isAbsolute(systemRoot), 'Windows SystemRoot is required for this isolated harness');
const ps = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const json = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value) + '\n'); };
const text = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); };
const quoted = value => "'" + value.replaceAll("'", "''") + "'";
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64');
const reports = [];
const sourceHashes = Object.fromEntries([
  'shared/codedb-text-adapter-snapshot.mjs','shared/codedb-text-adapter-snapshot.ps1','shared/codedb-text-adapter-snapshot-contract.json',
  'scripts/build-codedb-project-text-adapter.ps1','scripts/probe-codedb-project-text-adapter.ps1',
  'wrapper/codedb-project-instance-worker.mjs','coordinator/codedb-watch-coordinator.mjs'
].map(name=>[name,hash(fs.readFileSync(path.join(sourceGeneration,name)))]));
sourceHashes['Tools~/codedb-project-supervisor.mjs']=hash(fs.readFileSync(path.join(pkg,'Tools~/codedb-project-supervisor.mjs')));
let root;

function launch(command, args, options = {}) {
  const child = spawn(command, args, { windowsHide: true, stdio: ['pipe','pipe','pipe'], ...options });
  let stdout = '', stderr = '';
  child.stdout.on('data', value => { stdout += value; if (stdout.length > 1024 * 1024) child.kill(); });
  child.stderr.on('data', value => { stderr += value; if (stderr.length > 1024 * 1024) child.kill(); });
  const done = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr, pid: child.pid })); });
  return { child, done };
}
async function execute(command, args, options) {
  if (command === ps && args.includes('-File')) {
    const i=args.indexOf('-File');
    const invocation='[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); & '+quoted(args[i+1])+' '+args.slice(i+2).map(value=>/^-[A-Za-z]+$/.test(value)?value:quoted(value)).join(' ');
    args=['-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand',Buffer.from(invocation,'utf16le').toString('base64')];
  }
  const run = launch(command, args, options), result = await run.done;
  assert.equal(result.code, 0, JSON.stringify(result)); return result;
}
async function power(script, env = {}) {
  return execute(ps, ['-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand',Buffer.from(script, 'utf16le').toString('base64')], { env: { ...process.env, ...env } });
}
function fixture(name) {
  // Each isolated scenario owns exactly one project. Keep its real consumer
  // paths short enough for the Windows native launcher and PowerShell writers.
  const project = root, instanceId = crypto.randomUUID().replaceAll('-', '');
  const relative = 'AIWork/.runtime/codedb/instances/' + instanceId;
  const instance = path.join(project, relative), gen = path.join(project, 'AIWork/.runtime/codedb/host/generations', generation);
  const runtime=path.join(instance,'watch/coordinator'), buildRoot=path.join(instance,'adapter/text-index/tmp','build-4294967295-'+'a'.repeat(32));
  const consumerPaths=[
    path.join(gen,'native/win-x64/codedb-daemon-launch.exe'),
    path.join(gen,'scripts/fixture-real-builder.ps1'),
    path.join(gen,'coordinator/codedb-watch-coordinator.mjs'),
    path.join(instance,'watch/lifecycle/editor-leases/s45.json'),
    path.join(runtime,'.coordinator-state.json.4294967295.'+'a'.repeat(36)+'.tmp'),
    path.join(instance,'watch/lifecycle','.manual-runtime.json.4294967295.'+'a'.repeat(36)+'.tmp'),
    path.join(buildRoot,'manifest.json.previous'),path.join(buildRoot,'files.jsonl.previous'),path.join(buildRoot,'index.jsonl.previous')
  ];
  assert.ok(consumerPaths.every(p=>p.length<260),'Fixture full consumer/publication path exceeds Windows budget: '+JSON.stringify(consumerPaths));
  json(path.join(root,'fixture-layout.json'),{name,project,max_consumer_chars:Math.max(...consumerPaths.map(p=>p.length)),consumer_paths:consumerPaths,authority:'scenario-owned root derived from current execution context; no alternate root'});
  fs.cpSync(sourceGeneration, gen, { recursive: true });
  for (const directory of ['Assets', 'Packages', 'ProjectSettings']) fs.mkdirSync(path.join(project, directory), { recursive: true });
  text(path.join(project, 'Packages/manifest.json'), '{}\n');
  text(path.join(project, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 2022.3.62f3\n');
  const projectIdentity = 'sha256:' + hash(project.replaceAll('\\','/').toLowerCase());
  const now = new Date().toISOString();
  json(path.join(instance,'instance.json'), { schema_version:1, managed_by:'com.rice.ai-codedb', project_identity:projectIdentity,
    instance_id:instanceId, instance_relative_path:relative, state:'READY', package_version:manifest.package_version,
    payload_version:generation, payload_sequence:manifest.payload_sequence, generation_id:generation,
    generation_relative_path:'AIWork/.runtime/codedb/host/generations/'+generation,
    generation_manifest_sha256:hash(fs.readFileSync(path.join(gen,'generation-manifest.json'))),
    worker_relative_path:'wrapper/codedb-project-instance-worker.mjs', worker_sha256:hash(fs.readFileSync(path.join(gen,'wrapper/codedb-project-instance-worker.mjs'))),
    bootstrap_protocol:1, created_at_utc:now, verified_at_utc:now });
  const output = path.join(instance, 'adapter/text-index'); fs.mkdirSync(output,{recursive:true});
  return { project, instance, relative, gen, output, indexPath:path.join(output,'index.jsonl'), projectIdentity,
    env:{ RICE_CODEDB_UNITY_ROOT:project, RICE_CODEDB_INSTANCE_ROOT:instance } };
}
async function build(f) {
  const result = await execute(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(f.gen,'scripts/build-codedb-project-text-adapter.ps1')],{cwd:f.project,env:{...process.env,...f.env}});
  return { ...result, decoded:await api.decodeSnapshot(f.indexPath) };
}
const query = (f, args = {}, seam = {}) => api.querySnapshot({root:f.project,indexPath:f.indexPath,query:'MARKER',limit:20,...args},seam);
function check(value,state,reason) { assert.equal(value.freshness.overall,state); if(reason) assert.equal(value.freshness.reason,reason); }
function receipt(name, detail = {}) { reports.push({ name, result:'PASS', ...detail }); }

async function codec() {
  const f=fixture('codec');
  check(await query(f),'STARTING','INDEX_MISSING'); receipt('missing');
  const empty=await build(f); assert.equal(empty.decoded.files.length,0); check(await query(f),'FRESH'); receipt('zero-files-production-PS');
  text(path.join(f.project,'Assets/非ASCII.shader'),Buffer.from('\ufeff// header\r\nMARKER\rEND\n'));
  text(path.join(f.project,'Assets/one.hlsl'),'MARKER');
  text(path.join(f.project,'Assets/empty.compute'),'');
  text(path.join(f.project,'Packages/le.cginc'),Buffer.concat([Buffer.from([255,254]),Buffer.from('a\r\nMARKER\n','utf16le')]));
  const be=Buffer.from('x\rMARKER\r','utf16le'); be.swap16();
  text(path.join(f.project,'ProjectSettings/be.hlsl'),Buffer.concat([Buffer.from([254,255]),be]));
  const produced=await build(f), original=fs.readFileSync(f.indexPath);
  assert.equal(produced.decoded.files.length,5); assert.equal(produced.decoded.footer.line_count,8);
  const found=await query(f); check(found,'FRESH','SCOPED_CONTENT_VERIFIED'); assert.equal(found.entries.length,4);
  assert.equal(found.entries.find(v=>v.path.includes('非ASCII')).line,2);
  assert.equal(produced.decoded.files.find(v=>v.path==='Assets/one.hlsl').sha256,hash(Buffer.from('MARKER')));
  receipt('production-PS-to-Node-strict-encodings-and-lines',{snapshot_id:found.freshness.snapshot_id});
  const context=await query(f,{includeContext:true,pathGlob:'Assets/one.hlsl'}); assert.equal(context.entries[0].context.snapshot_id,found.freshness.snapshot_id); assert.deepEqual(context.entries[0].context.lines,['MARKER']);
  receipt('context-bound-to-same-decoded-snapshot');
  const owner=JSON.parse(fs.readFileSync(path.join(f.instance,'instance.json')));
  const cleanup=await power(`$ErrorActionPreference='Stop'; $t=$null;$e=$null; $a=[Management.Automation.Language.Parser]::ParseFile(${quoted(path.join(pkg,'Tests~/test-codedb-retained-entry-routing.ps1'))},[ref]$t,[ref]$e); $definition=@($a.EndBlock.Statements | Where-Object { $_ -is [Management.Automation.Language.FunctionDefinitionAst] -and $_.Name -eq 'Import-EntryDefinitions' })[0]; . ([scriptblock]::Create($definition.Extent.Text)); foreach($p in @('Payload~/AIWork/codedb/shared/codedb-strict-json.ps1','Payload~/AIWork/codedb/shared/codedb-instance-manifest-contract.ps1','Payload~/AIWork/codedb/shared/codedb-text-adapter-output-contract.ps1','Tools~/materialize-codedb-host-payload.ps1','Tools~/codedb-instance-engine.ps1')) { Import-EntryDefinitions (Join-Path ${quoted(pkg)} $p) }; $allowed=Get-FailedPreparationGeneratedFiles -ProjectRoot ${quoted(f.project)} -InstanceId '${owner.instance_id}'; foreach($n in @('manifest.json','files.jsonl','index.jsonl')) { if(-not $allowed.ContainsKey('adapter/text-index/'+$n)){throw 'schema-2 output was not admitted'} }; [Console]::WriteLine('BOUND_SCHEMA2_OUTPUTS_ACCEPTED')`);
  assert.match(cleanup.stdout,/BOUND_SCHEMA2_OUTPUTS_ACCEPTED/); receipt('actual-failed-candidate-inventory-schema2-bound-output');
  const probe=await execute(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(f.gen,'scripts/probe-codedb-project-text-adapter.ps1'),'-Check','Search','-Query','MARKER'],{cwd:f.project,env:{...process.env,...f.env}});
  assert.match(probe.stdout,/SCOPED_CONTENT_VERIFIED/); assert.match(probe.stdout,/非ASCII.shader:2/); receipt('production-PS-reader');
  fs.unlinkSync(path.join(f.output,'manifest.json')); fs.unlinkSync(path.join(f.output,'files.jsonl'));
  check(await query(f),'FRESH'); receipt('auxiliary-loss-does-not-gate-query');
  check(await query(f,{buildState:'building'}),'STALE','ADAPTER_BUILD_PENDING'); receipt('pending-independent-of-snapshot');
  text(path.join(f.project,'Assets/one.hlsl'),'CHANGED'); check(await query(f),'STALE','SOURCE_CHANGED');
  text(path.join(f.project,'Assets/one.hlsl'),'MARKER');
  text(path.join(f.project,'Assets/added.shader'),'MARKER'); check(await query(f),'STALE'); fs.unlinkSync(path.join(f.project,'Assets/added.shader'));
  fs.renameSync(path.join(f.project,'Assets/one.hlsl'),path.join(f.project,'Assets/renamed.hlsl')); check(await query(f),'STALE');
  fs.renameSync(path.join(f.project,'Assets/renamed.hlsl'),path.join(f.project,'Assets/one.hlsl'));
  fs.unlinkSync(path.join(f.project,'Assets/one.hlsl')); check(await query(f),'STALE'); text(path.join(f.project,'Assets/one.hlsl'),'MARKER'); receipt('content-add-delete-rename');
  check(await query(f,{}, {afterEnumeration:async()=>text(path.join(f.project,'Assets/one.hlsl'),'MUTATED')}),'STALE','SOURCE_CHANGED_DURING_VALIDATION');
  text(path.join(f.project,'Assets/one.hlsl'),'MARKER'); receipt('deterministic-source-race');
  const short=await query(f,{limit:1}); check(short,'FRESH'); assert.equal(short.hasMore,true); receipt('truncation-independent-of-freshness');
  for(const [name,bytes] of [['missing-footer',original.subarray(0,original.lastIndexOf(Buffer.from('{"type":"footer"')))],['hash-corrupt',Buffer.from(original.toString().replace('TUFSS0VS','TUFSS0VT'))],['trailing',Buffer.concat([original,Buffer.from('{}\n')])]]) {
    fs.writeFileSync(f.indexPath,bytes); const value=await query(f); check(value,'UNKNOWN','INDEX_INVALID'); assert.equal(value.entries.length,0); receipt(name);
  }
  text(f.indexPath,'{"path":"Assets/one.hlsl","line":1,"textBase64":"TUFSS0VS"}\n'); check(await query(f),'UNKNOWN','INDEX_LEGACY_UNATTESTED'); receipt('legacy-explicit');
  fs.writeFileSync(f.indexPath,original);
  // Recompute the envelope only to exercise the unknown-policy branch, never as a producer oracle.
  const records=original.toString().trimEnd().split('\n').map(v=>JSON.parse(v));
  records[0].policy={...records[0].policy,path_comparison:'future-policy'};
  records[0].policy_id=hash(JSON.stringify(records[0].policy));
  const content=Buffer.from(records.slice(0,-1).map(v=>JSON.stringify(v)+'\n').join(''));
  records.at(-1).content_bytes=content.length; records.at(-1).content_sha256=hash(content);
  fs.writeFileSync(f.indexPath,Buffer.concat([content,Buffer.from(JSON.stringify(records.at(-1))+'\n')]));
  check(await query(f),'UNKNOWN','POLICY_UNATTESTED'); receipt('policy-unattested');
  const malformed=original.toString().trimEnd().split('\n').map(v=>JSON.parse(v));
  malformed[0].policy={}; malformed[0].policy_id=hash('{}');
  const malformedBody=Buffer.from(malformed.slice(0,-1).map(v=>JSON.stringify(v)+'\n').join(''));
  malformed.at(-1).content_bytes=malformedBody.length; malformed.at(-1).content_sha256=hash(malformedBody);
  fs.writeFileSync(f.indexPath,Buffer.concat([malformedBody,Buffer.from(JSON.stringify(malformed.at(-1))+'\n')]));
  const malformedResult=await query(f); check(malformedResult,'UNKNOWN','INDEX_INVALID'); assert.equal(malformedResult.entries.length,0); receipt('malformed-policy-is-not-usable');
  fs.writeFileSync(f.indexPath,original);
  check(await query(f,{}, {limits:{snapshot_bytes:original.length}}),'FRESH');
  check(await query(f,{}, {limits:{snapshot_bytes:original.length-1}}),'UNKNOWN','INDEX_READ_BUDGET_EXCEEDED');
  check(await query(f,{}, {limits:{query_files:1}}),'UNKNOWN','VALIDATION_BUDGET_EXCEEDED');
  check(await query(f,{pathGlob:'Assets/one.hlsl'}, {limits:{query_files:1,query_source_bytes:6}}),'FRESH');
  check(await query(f,{pathGlob:'Assets/one.hlsl'}, {limits:{query_source_bytes:5}}),'UNKNOWN','VALIDATION_BUDGET_EXCEEDED');
  check(await query(f,{}, {limits:{query_entries:1}}),'UNKNOWN','VALIDATION_BUDGET_EXCEEDED');
  const maxRecord=Math.max(...original.toString().trimEnd().split('\n').map(line=>Buffer.byteLength(line)+1));
  check(await query(f,{}, {limits:{record_bytes:maxRecord}}),'FRESH');
  check(await query(f,{}, {limits:{record_bytes:maxRecord-1}}),'UNKNOWN','INDEX_READ_BUDGET_EXCEEDED');
  check(await query(f,{}, {limits:{snapshot_files:4}}),'UNKNOWN','INDEX_READ_BUDGET_EXCEEDED');
  check(await query(f,{}, {limits:{snapshot_lines:7}}),'UNKNOWN','INDEX_READ_BUDGET_EXCEEDED');
  receipt('snapshot-file-byte-entry-budget-boundaries');
  const old=fs.readFileSync(f.indexPath); text(path.join(f.project,'Assets/bad.shader'),Buffer.from([255,255]));
  const failed=await launch(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(f.gen,'scripts/build-codedb-project-text-adapter.ps1')],{cwd:f.project,env:{...process.env,...f.env}}).done;
  assert.notEqual(failed.code,0); assert.deepEqual(fs.readFileSync(f.indexPath),old); receipt('invalid-encoding-build-keeps-old-index');
  fs.unlinkSync(path.join(f.project,'Assets/bad.shader'));
  const external=path.join(root,'external-source'), junction=path.join(f.project,'Assets/redirect');
  text(path.join(external,'must-not-index.shader'),'MARKER OUTSIDE');
  await power(`New-Item -ItemType Junction -Path ${quoted(junction)} -Target ${quoted(external)} | Out-Null`);
  try { const noFollow=await build(f); assert.equal(noFollow.decoded.files.length,5); check(await query(f),'FRESH'); }
  finally { await power(`$target=[IO.Path]::GetFullPath(${quoted(junction)}); if(-not $target.StartsWith(${quoted(f.project+path.sep)},[StringComparison]::OrdinalIgnoreCase)){throw 'cleanup boundary'}; [IO.Directory]::Delete($target)`); }
  receipt('source-junction-not-followed');
}

async function atomic() {
  const f=fixture('atomic'); text(path.join(f.project,'Assets/a.shader'),'MARKER'); await build(f);
  const old=fs.readFileSync(f.indexPath), oldId=(await api.decodeSnapshot(f.indexPath)).header.snapshot_id;
  const stage=path.join(root,'staged'); fs.mkdirSync(stage);
  text(path.join(f.project,'Assets/a.shader'),'NEW MARKER');
  await api.buildSnapshot({root:f.project,outputRoot:stage,snapshotId:'staged-barrier'});
  const script=path.join(root,'publish-barrier.ps1');
  text(script,`. ${quoted(path.join(f.gen,'shared/codedb-text-adapter-snapshot.ps1'))}\nPublish-CodedbAdapterSnapshot -BuildRoot ${quoted(stage)} -DestinationRoot ${quoted(f.output)} -BeforeCommit { [Console]::Out.WriteLine('AT_COMMIT'); [Console]::Out.Flush(); if ([Console]::ReadLine() -ne 'RELEASE') { throw 'barrier cancelled' } }\n`);
  const run=launch(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',script]);
  const lines=readline.createInterface({input:run.child.stdout});
  try {
    for await(const line of lines) {
      if(line!=='AT_COMMIT') continue;
      const before=await query(f); check(before,'STALE'); assert.equal(before.freshness.snapshot_id,oldId);
      assert.deepEqual(fs.readFileSync(f.indexPath),old);
      run.child.stdin.end('RELEASE\n'); break;
    }
    const completed=await run.done; assert.equal(completed.code,0,completed.stderr);
  } finally { lines.close(); }
  const after=await query(f); check(after,'FRESH'); assert.equal(after.freshness.snapshot_id,'staged-barrier');
  receipt('actual-PS-publication-barrier-old-before-new-after');
  const stage2=path.join(root,'staged-failure'); fs.mkdirSync(stage2);
  await api.buildSnapshot({root:f.project,outputRoot:stage2,snapshotId:'must-not-commit'});
  const current=fs.readFileSync(f.indexPath);
  const rejected=await power(`$ErrorActionPreference='Stop'; . ${quoted(path.join(f.gen,'shared/codedb-text-adapter-snapshot.ps1'))}; $held=[IO.File]::Open(${quoted(f.indexPath)},[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read); try { try { Publish-CodedbAdapterSnapshot -BuildRoot ${quoted(stage2)} -DestinationRoot ${quoted(f.output)}; throw 'unexpected successful replacement' } catch { if ($_.Exception.Message -eq 'unexpected successful replacement') { throw }; [Console]::WriteLine('EXPECTED_ATOMIC_FAILURE') } } finally { $held.Dispose() }`);
  assert.match(rejected.stdout,/EXPECTED_ATOMIC_FAILURE/); assert.deepEqual(fs.readFileSync(f.indexPath),current);
  check(await query(f),'FRESH'); receipt('replace-failure-preserves-index-despite-projection-mismatch');
  const heldScript=path.join(root,'hold-index.ps1');
  text(heldScript,`$held=[IO.File]::Open(${quoted(f.indexPath)},[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None); try { [Console]::Out.WriteLine('HELD'); [Console]::Out.Flush(); [void][Console]::ReadLine() } finally { $held.Dispose() }`);
  const held=launch(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',heldScript]);
  const heldLines=readline.createInterface({input:held.child.stdout});
  for await(const line of heldLines) {
    if(line==='HELD') { const unavailable=await query(f); check(unavailable,'UNKNOWN','INDEX_UNREADABLE'); assert.equal(unavailable.availability,'unavailable'); held.child.stdin.end('RELEASE\n'); break; }
  }
  heldLines.close(); assert.equal((await held.done).code,0); receipt('unreadable-is-distinct-from-missing');
}

function eventState(statePath) {
  const pending=[];
  const update=()=>{ let value; try { value=JSON.parse(fs.readFileSync(statePath)); } catch { return; }
    for(const waiter of [...pending]) if(waiter.predicate(value)) { pending.splice(pending.indexOf(waiter),1); waiter.resolve(value); }
  };
  const watcher=fs.watch(path.dirname(statePath),update);
  return { wait:predicate=>new Promise(resolve=>{pending.push({predicate,resolve});update();}), close:()=>watcher.close() };
}
async function rpc(f,state,command) {
  const name='\\\\.\\pipe\\codedb-watch-'+hash(f.project.replaceAll('\\','/').toLowerCase()+'\n'+path.dirname(state.statePath).replaceAll('\\','/').toLowerCase()).slice(0,20);
  return new Promise((resolve,reject)=>{
    const socket=net.connect(name), lines=readline.createInterface({input:socket});
    socket.once('error',reject); socket.once('connect',()=>socket.write(JSON.stringify({command,auth_token:state.auth_token,expected_lifecycle_id:'s45-fixture'})+'\n'));
    lines.once('line',line=>{socket.end();lines.close();resolve(JSON.parse(line));});
  });
}
async function coordinator() {
  const f=fixture('coordinator'); text(path.join(f.project,'Assets/a.shader'),'MARKER');
  const lifecycle=path.join(f.instance,'watch/lifecycle'), runtime=path.join(f.instance,'watch/coordinator'); fs.mkdirSync(runtime,{recursive:true});
  const ticks=(await power(`(Get-Process -Id ${process.pid}).StartTime.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture)`)).stdout.trim();
  const now=new Date().toISOString();
  // A synthetic Editor-demand fixture bound to this actual test-controller process.
  // Production identity and lifecycle checks remain enabled; no Unity process is implied.
  json(path.join(lifecycle,'editor-leases/s45.json'),{schema_version:1,managed_by:'com.rice.ai-codedb',session_id:'s45',editor_pid:process.pid,process_start_ticks:ticks,project_root:f.project,project_identity:f.projectIdentity,created_at_utc:now,heartbeat_at_utc:now});
  json(path.join(lifecycle,'desired-state.json'),{schema_version:1,managed_by:'com.rice.ai-codedb',desired_state:'enabled',project_root:f.project,project_identity:f.projectIdentity,updated_at_utc:now});
  const provider=path.join(root,'fixture-provider.exe'), providerSource=path.join(root,'fixture-provider.cs');
  text(providerSource,`using System; using System.Web.Script.Serialization; using System.Collections.Generic; using System.Threading;
public static class P { public static void Main() { var timer=new Timer(_=>Environment.Exit(90),null,28000,Timeout.Infinite); var j=new JavaScriptSerializer(); string line; while((line=Console.ReadLine())!=null) { var q=j.Deserialize<Dictionary<string,object>>(line); if(!q.ContainsKey("id"))continue; object result=q["method"].ToString()=="initialize"?(object)new {serverInfo=new {name="S45-SYNTHETIC-PROVIDER"}}:new {tools=new[]{new {name="codedb_text_search"}}}; Console.WriteLine(j.Serialize(new {jsonrpc="2.0",id=q["id"],result=result})); } timer.Dispose(); } }`);
  await power(`$env:TEMP=${quoted(root)}; $env:TMP=${quoted(root)}; & (Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe') /nologo /target:exe /r:System.Web.Extensions.dll ${quoted('/out:'+provider)} ${quoted(providerSource)}; if($LASTEXITCODE){exit $LASTEXITCODE}`);
  const config=path.join(f.instance,'config/fixture.toml'); text(config,'# synthetic Provider fixture\n');
  // Barrier wrapper only controls admission of the build; actual PS worker and builder run unchanged.
  const pipeName='s45-'+crypto.randomUUID(), pipe='\\\\.\\pipe\\'+pipeName;
  let release;
  const barrier=new Promise(resolve=>{ release=resolve; });
  let connection;
  const server=net.createServer(socket=>{connection=socket;socket.once('data',()=>release());});
  await new Promise(resolve=>server.listen(pipe,resolve));
  const wrapper=path.join(f.project,'fixture-builder.ps1');
  text(wrapper,`param([string]$Reason)\n$p=[IO.Pipes.NamedPipeClientStream]::new('.','${pipeName}',[IO.Pipes.PipeDirection]::InOut); $p.Connect(10000); $w=[IO.StreamWriter]::new($p); $w.AutoFlush=$true; $w.WriteLine('BUILD_ADMITTED'); $r=[IO.StreamReader]::new($p); if($r.ReadLine() -ne 'RELEASE'){throw 'barrier cancelled'}; $p.Dispose(); & ${quoted(path.join(f.gen,'scripts/build-codedb-project-text-adapter.ps1'))} -Reason $Reason\n`);
  const statePath=path.join(runtime,'coordinator-state.json'), states=eventState(statePath);
  check(await query(f),'STARTING','INDEX_MISSING');
  const daemon=launch(process.execPath,[path.join(f.gen,'coordinator/codedb-watch-coordinator.mjs'),'daemon','--runtime',runtime,'--root',f.project,'--provider',provider,'--config',config,'--generation-id',generation,'--lifecycle-id','s45-fixture','--adapter-builder',wrapper,'--adapter-worker',path.join(f.gen,'scripts/run-codedb-project-text-adapter-worker.ps1'),'--adapter-manifest',path.join(f.output,'manifest.json'),'--adapter-debounce-ms','1'],{cwd:f.project,env:{...process.env,...f.env}});
  let stopped=false;
  try {
    await Promise.race([barrier,daemon.done.then(result=>{throw new Error(JSON.stringify(result));})]);
    const building=await states.wait(value=>value.adapter_state==='building');
    assert.equal(building.coordinator_pid,daemon.child.pid); assert.equal(building.adapter_build_attempt_count,1);
    check(await query(f,{buildState:'building'}),'STARTING','INDEX_MISSING');
    const completion=states.wait(value=>value.adapter_build_count===1);
    connection.end('RELEASE\n');
    const complete=await completion;
    assert.equal(complete.adapter_build_attempt_count,1); assert.equal(complete.adapter_last_error,null);
    const found=await query(f); check(found,'FRESH'); assert.equal(found.entries.length,1); assert.equal(found.freshness.snapshot_id,complete.adapter_last_build_id);
    const status=await rpc(f,{...complete,statePath},'status'); assert.equal(status.ok,true); assert.equal(status.status.provider_state,'ready');
    const stop=await rpc(f,{...complete,statePath},'stop'); assert.equal(stop.ok,true);
    const result=await daemon.done; assert.equal(result.code,0,result.stderr); stopped=true;
    receipt('actual-Coordinator-worker-builder-initial-missing-recovery',{queries:3,build_attempts:1,build_completions:1,maximum_parallel_builds_observed:1,
      snapshot_id:found.freshness.snapshot_id,provider:'SYNTHETIC FIXTURE',editor_lease:'synthetic demand bound to actual controller PID/start ticks',owned_processes:[complete.coordinator_pid,complete.adapter_worker_pid,complete.provider_pid],cleanup:'owned daemon stopped through authenticated IPC'});
  } finally {
    connection?.destroy(); server.close(); states.close();
    if(!stopped && daemon.child.exitCode===null) await execute('taskkill.exe',['/PID',String(daemon.child.pid),'/T','/F']);
  }
  // Same actual owner chain, new owned daemon: legacy requires one build;
  // loss of diagnostic projections alone requires none. No sleeps or retry loops.
  for(const condition of ['legacy','auxiliary-loss']) {
    if(condition==='legacy') { text(f.indexPath,'{"path":"Assets/a.shader","line":1,"textBase64":"TUFSS0VS"}\n'); check(await query(f),'UNKNOWN','INDEX_LEGACY_UNATTESTED'); }
    else { fs.unlinkSync(path.join(f.output,'manifest.json')); fs.unlinkSync(path.join(f.output,'files.jsonl')); }
    const initialIndex=fs.readFileSync(f.indexPath), observed=eventState(statePath);
    const owned=launch(process.execPath,[path.join(f.gen,'coordinator/codedb-watch-coordinator.mjs'),'daemon','--runtime',runtime,'--root',f.project,'--provider',provider,'--config',config,'--generation-id',generation,'--lifecycle-id','s45-fixture','--adapter-builder',path.join(f.gen,'scripts/build-codedb-project-text-adapter.ps1'),'--adapter-worker',path.join(f.gen,'scripts/run-codedb-project-text-adapter-worker.ps1'),'--adapter-manifest',path.join(f.output,'manifest.json'),'--adapter-debounce-ms','1'],{cwd:f.project,env:{...process.env,...f.env}});
    let clean=false;
    try {
      const terminal=observed.wait(value=>value.coordinator_pid===owned.child.pid && value.provider_state==='ready'
        && (condition==='legacy'?value.adapter_build_count===1:value.adapter_state==='watching'));
      const state=await Promise.race([terminal,owned.done.then(value=>{throw new Error(JSON.stringify(value));})]);
      assert.equal(state.adapter_build_attempt_count,condition==='legacy'?1:0);
      check(await query(f),'FRESH');
      if(condition==='auxiliary-loss') assert.deepEqual(fs.readFileSync(f.indexPath),initialIndex);
      assert.equal((await rpc(f,{...state,statePath},'stop')).ok,true);
      const result=await owned.done; assert.equal(result.code,0,result.stderr); clean=true;
      receipt('actual-Coordinator-'+condition,{build_attempts:state.adapter_build_attempt_count,build_completions:state.adapter_build_count,cleanup:'authenticated stop'});
    } finally {
      observed.close();
      if(!clean && owned.child.exitCode===null) await execute('taskkill.exe',['/PID',String(owned.child.pid),'/T','/F']);
    }
  }
}

async function ensureFixture(name) {
  const f=fixture(name);
  text(path.join(f.project,'Assets/a.shader'),'OLD MARKER');
  await build(f);
  const ticks=(await power(`(Get-Process -Id ${process.pid}).StartTime.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture)`)).stdout.trim();
  const now=new Date().toISOString(), lifecycle=path.join(f.instance,'watch/lifecycle');
  json(path.join(lifecycle,'editor-leases/s45.json'),{schema_version:1,managed_by:'com.rice.ai-codedb',session_id:'s45',editor_pid:process.pid,process_start_ticks:ticks,project_root:f.project,project_identity:f.projectIdentity,created_at_utc:now,heartbeat_at_utc:now});
  json(path.join(lifecycle,'desired-state.json'),{schema_version:1,managed_by:'com.rice.ai-codedb',desired_state:'enabled',project_root:f.project,project_identity:f.projectIdentity,updated_at_utc:now});
  const provider=path.join(f.project,'fixture-provider.exe'), source=path.join(f.project,'fixture-provider.cs');
  // Synthetic downstream Provider only. Actual Ensure/config/freshness/auth stay enabled.
  text(source,`using System; using System.Web.Script.Serialization; using System.Collections.Generic; using System.Threading;
public static class P { public static void Main() { var timer=new Timer(_=>Environment.Exit(90),null,28000,Timeout.Infinite); var j=new JavaScriptSerializer(); string line; while((line=Console.ReadLine())!=null) { var q=j.Deserialize<Dictionary<string,object>>(line); if(!q.ContainsKey("id"))continue; object result=q["method"].ToString()=="initialize"?(object)new {serverInfo=new {name="S45-SYNTHETIC-PROVIDER"}}:new {tools=new[]{new {name="codedb_text_search"}}}; Console.WriteLine(j.Serialize(new {jsonrpc="2.0",id=q["id"],result=result})); } timer.Dispose(); } }`);
  await power(`$env:TEMP=${quoted(root)}; $env:TMP=${quoted(root)}; & (Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe') /nologo /target:exe /r:System.Web.Extensions.dll ${quoted('/out:'+provider)} ${quoted(source)}; if($LASTEXITCODE){exit $LASTEXITCODE}`);
  // Substitute exactly the external machine-prerequisite resolver in this fixture.
  // Never read a user's machine Provider or claim its hash admission was exercised.
  const resolver=path.join(f.gen,'shared/codedb-machine-provider-contract.ps1');
  text(resolver,fs.readFileSync(resolver,'utf8')+`\nfunction Assert-CodedbMachineProvider { [pscustomobject]@{ ExecutablePath=${quoted(provider)}; ManifestPath=${quoted(source)} } }\n`);
  const config=fs.readFileSync(path.join(f.gen,'codedb-mcp.runtime.example.toml'),'utf8').replaceAll('__CODEDB_PROVIDER_SLUG__',f.relative.slice('AIWork/.runtime/codedb/'.length));
  text(path.join(f.instance,'config/codedb-mcp.toml'),config);
  json(path.join(f.instance,'index/manifest.json'),{created_unix_ms:Date.now()});
  const runtime=path.join(f.instance,'watch/coordinator'); fs.mkdirSync(runtime,{recursive:true});
  return {...f,provider,runtime,statePath:path.join(runtime,'coordinator-state.json')};
}
async function ensure(f) {
  return execute(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(f.gen,'scripts/manage-codedb-project-watch.ps1'),'-Action','Ensure','-LifecycleId','s45-fixture','-AdapterDebounceMilliseconds','100'],{cwd:f.project,env:{...process.env,...f.env}});
}
async function stopFixture(f) {
  return execute(process.execPath,[path.join(f.gen,'coordinator/codedb-watch-coordinator.mjs'),'stop','--runtime',f.runtime,'--root',f.project,'--expected-lifecycle-id','s45-fixture'],{cwd:f.project,env:{...process.env,...f.env}});
}
async function ensureChanged() {
  const f=await ensureFixture('ensure-changed'), old=fs.readFileSync(f.indexPath);
  const oldId=(await api.decodeSnapshot(f.indexPath)).header.snapshot_id;
  text(path.join(f.project,'Assets/a.shader'),'NEW MARKER'); // Offline change; no daemon yet.
  const pipeName='s45-fix-'+crypto.randomUUID(), pipe='\\\\.\\pipe\\'+pipeName;
  let admitted, connection;
  const barrier=new Promise(resolve=>{admitted=resolve;});
  const server=net.createServer(socket=>{connection=socket;socket.once('data',admitted);});
  await new Promise(resolve=>server.listen(pipe,resolve));
  const builder=path.join(f.gen,'scripts/build-codedb-project-text-adapter.ps1');
  const real=path.join(f.gen,'scripts/fixture-real-builder.ps1'); fs.copyFileSync(builder,real);
  text(builder,`param([string]$Reason)\n$p=[IO.Pipes.NamedPipeClientStream]::new('.','${pipeName}',[IO.Pipes.PipeDirection]::InOut); $p.Connect(10000); $w=[IO.StreamWriter]::new($p); $w.AutoFlush=$true; $w.WriteLine('BUILD_ADMITTED'); $r=[IO.StreamReader]::new($p); if($r.ReadLine() -ne 'RELEASE'){throw 'barrier cancelled'}; $p.Dispose(); & ${quoted(real)} -Reason $Reason\n`);
  const states=eventState(f.statePath);
  try {
    const starting=ensure(f);
    await Promise.race([barrier,starting.then(()=>barrier)]);
    const building=await states.wait(s=>s.adapter_state==='building');
    await starting;
    assert.equal(building.adapter_build_attempt_count,1);
    assert.deepEqual(fs.readFileSync(f.indexPath),old);
    check(await query(f),'STALE');
    await ensure(f); // Operational shortcut while the one owner is still building.
    const still=await rpc(f,{...building,statePath:f.statePath},'status');
    assert.equal(still.status.adapter_build_attempt_count,1);
    const completion=states.wait(s=>s.adapter_build_count===1 && s.adapter_state==='watching');
    connection.end('RELEASE\n'); const completed=await completion;
    const found=await query(f); check(found,'FRESH'); assert.equal(found.entries[0].text,'NEW MARKER');
    assert.notEqual(found.freshness.snapshot_id,oldId);
    await ensure(f);
    const stable=await rpc(f,{...completed,statePath:f.statePath},'status');
    assert.equal(stable.status.adapter_build_attempt_count,1); assert.equal(stable.status.adapter_build_count,1);
    const log=fs.readFileSync(path.join(f.runtime,'coordinator.log'),'utf8');
    assert.match(log,/adapter_startup_reconcile state=STALE reason=SOURCE_CHANGED .*disposition=queued/);
    receipt('actual-Ensure-offline-change-single-owner',{build_attempts:1,build_completions:1,ensure_calls:3,old_retained_while_building:true,prerequisite:'synthetic machine Provider resolver only',source_events_after_start:0});
  } finally { connection?.destroy(); server.close(); states.close(); await stopFixture(f); }
}
async function ensureCurrent() {
  const f=await ensureFixture('ensure-current'), old=fs.readFileSync(f.indexPath);
  for(const auxiliaryLoss of [false,true]) {
    if(auxiliaryLoss){fs.unlinkSync(path.join(f.output,'manifest.json'));fs.unlinkSync(path.join(f.output,'files.jsonl'));}
    const logPath=path.join(f.runtime,'coordinator.log');
    const logOffset=fs.existsSync(logPath)?fs.statSync(logPath).size:0;
    const startupLog=()=>fs.readFileSync(logPath).subarray(logOffset).toString('utf8');
    const states=eventState(f.statePath);
    try {
      await ensure(f);
      const state=await states.wait(s=>s.provider_state==='ready' && s.adapter_state==='watching'
        && /adapter_startup_reconcile state=FRESH .*disposition=current/.test(startupLog()));
      assert.equal(state.adapter_build_attempt_count,0); assert.equal(state.adapter_build_count,0);
      check(await query(f),'FRESH'); assert.deepEqual(fs.readFileSync(f.indexPath),old);
      assert.match(startupLog(),/adapter_startup_reconcile state=FRESH .*disposition=current/);
      receipt(auxiliaryLoss?'actual-Ensure-auxiliary-loss-no-build':'actual-Ensure-current-no-build',{build_attempts:0,prerequisite:'synthetic machine Provider resolver only'});
    } finally { states.close(); await stopFixture(f); }
  }
}

// Execute the normal Supervisor startup functions, not the PS Ensure shortcut
// or a harness-injected selected-instance environment. Only the admitted context
// and absent operation record are controlled; actual spawn, daemon launcher,
// Coordinator, worker, builder, validation and authenticated stop are production.
async function supervisorPublication(inheritance) {
  const f=await ensureFixture('supervisor-'+inheritance);
  await execute(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(f.gen,'scripts/prepare-codedb-project-watch-config.ps1')],
    {cwd:f.project,env:{...process.env,...f.env}});
  const inventory=directory=>fs.existsSync(directory)?fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
    assert.equal(entry.isSymbolicLink(),false);
    const file=path.join(directory,entry.name);
    return entry.isDirectory()?inventory(file):[[path.relative(f.project,file),hash(fs.readFileSync(file))]];
  }).sort(([a],[b])=>a.localeCompare(b)):[];
  const foreign=path.join(f.project,'AIWork/.runtime/codedb/instances','f'.repeat(32));
  const legacy=path.join(f.project,'AIWork/.runtime/codedb','codedb-'+path.basename(f.project).toLowerCase());
  text(path.join(foreign,'adapter/text-index/sentinel'),'FOREIGN_UNCHANGED');
  text(path.join(legacy,'adapter/text-index/sentinel'),'LEGACY_UNCHANGED');
  const beforeForeign=inventory(foreign),beforeLegacy=inventory(legacy);
  const old=await api.decodeSnapshot(f.indexPath);
  text(path.join(f.project,'Assets/a.shader'),'NEW MARKER'); // Offline; no coordinator exists yet.
  const inherited={...process.env,TEMP:root,TMP:root,FIXTURE_UNRELATED:'preserve'};
  for(const key of Object.keys(inherited)) if(/^RICE_CODEDB_(INSTANCE|UNITY)_ROOT$/i.test(key)) delete inherited[key];
  if(inheritance==='foreign') {
    inherited.RICE_CODEDB_INSTANCE_ROOT=foreign;
    inherited.RICE_CODEDB_UNITY_ROOT=path.join(f.project,'foreign-project');
  }
  const parentBefore={...inherited};
  const source=fs.readFileSync(path.join(pkg,'Tools~/codedb-project-supervisor.mjs'),'utf8');
  const extract=name=>{
    const lines=source.split(/\r?\n/),start=lines.findIndex(l=>new RegExp(`^(?:async )?function ${name}\\(`).test(l));
    const end=lines.findIndex((l,i)=>i>start&&/^(?:async )?function |^await main\(/.test(l));
    assert.ok(start>=0&&end>start,name);return lines.slice(start,end).join('\n');
  };
  const names=['ensureCoordinator','runChild','buildProjectChildEnvironment','buildWatchServiceProfile',
    'createCoordinatorFailure','coordinatorReadinessTimeout','sanitizeCoordinatorFailureCategory',
    'assertReviewedPath','assertNoRedirectedAncestors','assertInside','isPathInside','pathsEqual'];
  const sandbox={fs,path,spawn,Buffer,setTimeout,clearTimeout,
    process:{platform:process.platform,execPath:process.execPath,env:inherited},
    requestCoordinatorStatus:async()=>null,
    prepareOperationChildEvidence:async(_context,operation)=>assert.equal(operation,null),
    queueChildEvidenceCapture:(_context,operation)=>assert.equal(operation,null),
    operationChildCloseRecorder:(_context,operation)=>{assert.equal(operation,null);return null;},
    COORDINATOR_FAILURE_CATEGORIES:new Set(['STARTUP_TIMEOUT','LAUNCH_FAILED','UNKNOWN_FAILURE','NONZERO_EXIT'])};
  const producer=vm.runInNewContext(names.map(extract).join('\n')+'\n({ensureCoordinator,buildWatchServiceProfile})',sandbox);
  const context={root:f.project,selectedInstance:{instanceRoot:f.instance,generationRoot:f.gen},
    coordinatorScript:path.join(f.gen,'coordinator/codedb-watch-coordinator.mjs'),
    coordinatorRuntime:f.runtime,generationId:generation,provider:f.provider,lifecycleId:'s45-fixture',startupTimeoutMs:10000};
  context.watchService=producer.buildWatchServiceProfile(f.project,context.selectedInstance);
  const states=eventState(f.statePath);
  const input={evidence:'CONTRACT_ISOLATED',inheritance,project:f.project,instance:f.instance,
    foreign,legacy,generation,controlled:['selected context','null operation evidence','initial absent status','synthetic Provider and Editor demand'],
    production:['ensureCoordinator','runChild','Coordinator start','native daemon launcher','PS worker','PS builder','snapshot validator'],
    env:{TEMP:root,TMP:root,root_variables:inheritance},network:'none',
    node:{path:process.execPath,version:process.version,sha256:hash(fs.readFileSync(process.execPath))},
    powershell:{path:ps,sha256:hash(fs.readFileSync(ps))},
    native_sha256:hash(fs.readFileSync(path.join(f.gen,'native/win-x64/codedb-daemon-launch.exe'))),source_hashes:sourceHashes};
  json(path.join(root,'supervisor-input.json'),input);
  let stopped=false;
  try {
    const launchResult=await producer.ensureCoordinator(context);
    assert.equal(launchResult.action,'started');
    const state=await states.wait(s=>s.adapter_state==='failed'||(s.adapter_build_count===1&&s.adapter_state==='watching'));
    assert.equal(state.adapter_state,'watching',state.adapter_last_error);
    assert.equal(state.adapter_build_attempt_count,1);assert.equal(state.adapter_build_count,1);
    const result=await query(f);check(result,'FRESH');assert.equal(result.entries[0].text,'NEW MARKER');
    assert.notEqual(result.freshness.snapshot_id,old.header.snapshot_id);
    assert.equal(result.freshness.snapshot_id,state.adapter_last_build_id);
    assert.deepEqual(inventory(foreign),beforeForeign);assert.deepEqual(inventory(legacy),beforeLegacy);
    assert.deepEqual(inherited,parentBefore,'Supervisor must not mutate its inherited environment');
    const status=await rpc(f,{...state,statePath:f.statePath},'status');assert.equal(status.ok,true);
    const stop=await stopFixture(f);assert.match(stop.stdout,/"action"\s*:\s*"stopped"/);stopped=true;
    receipt('Supervisor-real-publication-'+inheritance,{build_attempts:1,build_completions:1,
      snapshot_id:result.freshness.snapshot_id,foreign_unchanged:true,legacy_unchanged:true,
      inherited_environment_unchanged:true,cleanup:'authenticated Coordinator stop'});
  } finally {states.close();if(!stopped)await stopFixture(f);}
}
const supervisorAbsent=()=>supervisorPublication('absent');
const supervisorForeign=()=>supervisorPublication('foreign');
async function startupFailure() {
  const f=await ensureFixture('startup-failure'), old=fs.readFileSync(f.indexPath);
  text(path.join(f.project,'Assets/a.shader'),Buffer.from([0xff]));
  const states=eventState(f.statePath);
  const daemon=launch(process.execPath,[path.join(f.gen,'coordinator/codedb-watch-coordinator.mjs'),'daemon','--runtime',f.runtime,'--root',f.project,'--provider',f.provider,'--config',path.join(f.instance,'config/codedb-mcp.toml'),'--generation-id',generation,'--lifecycle-id','s45-fixture','--adapter-builder',path.join(f.gen,'scripts/build-codedb-project-text-adapter.ps1'),'--adapter-worker',path.join(f.gen,'scripts/run-codedb-project-text-adapter-worker.ps1'),'--adapter-manifest',path.join(f.output,'manifest.json'),'--adapter-debounce-ms','1'],{cwd:f.project,env:{...process.env,...f.env}});
  let stopped=false;
  try {
    const failed=await Promise.race([states.wait(s=>s.adapter_state==='failed' && s.adapter_build_attempt_count===1),daemon.done.then(r=>{throw new Error(JSON.stringify(r));})]);
    assert.equal(failed.adapter_build_count,0); assert.ok(failed.adapter_last_error);
    assert.deepEqual(fs.readFileSync(f.indexPath),old);
    const status=await rpc(f,{...failed,statePath:f.statePath},'status');
    assert.equal(status.status.adapter_build_attempt_count,1); assert.equal(status.status.adapter_pending_paths.length,0);
    assert.match(fs.readFileSync(path.join(f.runtime,'coordinator.log'),'utf8'),/adapter_startup_reconcile state=STALE reason=SOURCE_CHANGED .*disposition=queued/);
    await rpc(f,{...failed,statePath:f.statePath},'stop'); assert.equal((await daemon.done).code,0); stopped=true;
    receipt('startup-unconfirmed-build-failure-retains-old-without-requeue',{build_attempts:1,build_completions:0,cleanup:'authenticated stop'});
  } finally {states.close();if(!stopped && daemon.child.exitCode===null)await execute('taskkill.exe',['/PID',String(daemon.child.pid),'/T','/F']);}
}
async function probeRead() {
  const f=fixture('probe-read'); text(path.join(f.project,'Assets/a.shader'),'MARKER');
  const run=(extra=[])=>execute(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(f.gen,'scripts/probe-codedb-project-text-adapter.ps1'),'-Check','Read','-Query','ABSENT',...extra],{cwd:f.project,env:{...process.env,...f.env}});
  let r=await run(); assert.match(r.stdout,/\[INCOMPLETE\].*INDEX_MISSING/);assert.doesNotMatch(r.stdout,/\[NO HIT\]/);receipt('PS-Read-missing-not-no-hit');
  await build(f); r=await run();assert.match(r.stdout,/\[NO HIT\].*ABSENT/);assert.doesNotMatch(r.stdout,/\[INCOMPLETE\]/);receipt('PS-Read-fresh-complete-zero');
  text(path.join(f.project,'Assets/a.shader'),'CHANGED MARKER');r=await run();assert.match(r.stdout,/\[INCOMPLETE\].*SOURCE_CHANGED/);assert.doesNotMatch(r.stdout,/\[NO HIT\]/);receipt('PS-Read-stale-not-no-hit');
  text(f.indexPath,'{}\n');r=await run();assert.match(r.stdout,/\[INCOMPLETE\].*INDEX_LEGACY_UNATTESTED/);assert.doesNotMatch(r.stdout,/\[NO HIT\]/);receipt('PS-Read-invalid-not-no-hit');
  r=await run(['-Path','Assets/a.shader']);assert.match(r.stdout,/CHANGED MARKER/);assert.doesNotMatch(r.stdout,/\[INCOMPLETE\]/);receipt('PS-Read-explicit-path-unchanged');
  await build(f);
  const assessed=await api.assessSnapshot({root:f.project,indexPath:f.indexPath},{limits:{query_entries:1}});check(assessed,'UNKNOWN','VALIDATION_BUDGET_EXCEEDED');receipt('startup-assessment-budget-does-not-attest-fresh');
}

const scenarios={codec,atomic,coordinator,ensureChanged,ensureCurrent,startupFailure,probeRead,supervisorAbsent,supervisorForeign};
const scenarioDirectories={codec:'c',atomic:'a',coordinator:'w',ensureChanged:'e',ensureCurrent:'u',startupFailure:'f',probeRead:'r',supervisorAbsent:'s',supervisorForeign:'v'};
const mode=process.argv[2];
if(mode==='--scenario') {
  root=path.resolve(process.argv[4]); fs.mkdirSync(root,{recursive:true});
  try {
    await scenarios[process.argv[3]]();
    json(path.join(root,'result.json'),{status:'PASS',scenario:process.argv[3],cases:reports});
  } catch(error) { json(path.join(root,'result.json'),{status:'FAIL',scenario:process.argv[3],cases:reports,error:error.stack}); process.stderr.write(error.stack+'\n'); process.exitCode=1; }
} else {
  root=path.resolve('.artifacts/t',crypto.randomUUID().replaceAll('-','').slice(0,6));
  fs.mkdirSync(path.dirname(root),{recursive:true});
  fs.mkdirSync(root,{recursive:false});
  const started=Date.now(); const cases=[];
  const selected=mode==='--only'?[process.argv[3]]:Object.keys(scenarios);
  assert.ok(selected.every(name=>Object.hasOwn(scenarios,name)));
  for(const name of selected) {
    const run=launch(process.execPath,[self,'--scenario',name,path.join(root,scenarioDirectories[name])]);
    let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true; void execute('taskkill.exe',['/PID',String(run.child.pid),'/T','/F']).catch(()=>{});},Math.min(30000,180000-(Date.now()-started)));
    const result=await run.done; clearTimeout(timer);
    json(path.join(root,name+'-process.json'),{...result,timedOut}); cases.push({scenario:name,directory:scenarioDirectories[name],...result,timedOut});
    if(result.code!==0||timedOut) { process.exitCode=1; break; }
  }
  const result={status:process.exitCode?'FAIL':'PASS',generation,source_hashes:sourceHashes,elapsed_ms:Date.now()-started,scenario_budget_ms:30000,suite_budget_ms:180000,cases};
  json(path.join(root,'result.json'),result); process.stdout.write(JSON.stringify({status:result.status,artifact:path.join(root,'result.json'),scenarios:cases.length})+'\n');
}
