// Fixed product entry. Importing performs no file read, stream acquisition,
// addon load, listener creation or process launch. Only explicit run may do IO.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setTimeout as waitTimer } from 'node:timers/promises';
import { hashBytes, locateProject, ContractError } from './codedb-session-contract.mjs';
import { ordinaryPath } from './codedb-session-controlled-launcher.mjs';
import { selectBackendRelease, assertLoadedBackendSource } from './codedb-session-backend-release.mjs';
import { prepareEditorStdioBackend, openEditorInheritedStdio } from './codedb-session-editor-stdio.mjs';
import { EDITOR_MAIN_PATH, EDITOR_PROFILE_PATH, EDITOR_PROFILE_MAX_BYTES,
  validateEditorRuntimeProfile } from './codedb-session-editor-launch-contract.mjs';
import { readEditorProductLaunch } from './codedb-session-editor-launch-v3.mjs';
import { prepareEditorOwnerControl, openEditorOwnerControl } from './codedb-session-editor-owner-control.mjs';
import { createStartupDiagnosticSink } from './codedb-session-startup-diagnostics.mjs';

const fail = code => { throw new ContractError(code, code); };
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));
const same = (a,b) => ordinaryPath(a).toLowerCase()===ordinaryPath(b).toLowerCase();
const check = control => {
  if (control.signal.aborted||performance.now()>=control.deadline) fail('STALE_OPERATION');
};
const bound = (task,control) => new Promise((resolve,reject)=>{
  let done=false,timer;
  const finish=(fn,v)=>{if(done)return;done=true;clearTimeout(timer);control.signal.removeEventListener('abort',abort);fn(v);};
  const abort=()=>finish(reject,new ContractError('STALE_OPERATION','Original product startup revoked.'));
  const expiry=()=>{const n=control.deadline-performance.now();if(n<=0||control.signal.aborted)abort();else timer=setTimeout(expiry,Math.ceil(n));};
  control.signal.addEventListener('abort',abort,{once:true});expiry();
  Promise.resolve(task).then(v=>{try{check(control);finish(resolve,v);}catch(e){finish(reject,e);}},e=>finish(reject,e));
});

// Original local file handle is retained through read/close, including a late
// operation. This verifies selected bytes/path shape, not publisher trust.
async function readProductFile(file, maximum, control) {
  file=ordinaryPath(file); check(control);
  const ancestry=[]; let current=file;
  while(true){ancestry.push(current);const parent=path.win32.dirname(current);if(parent===current)break;current=parent;}
  let pathStat;
  for(const [i,item] of ancestry.reverse().entries()) {
    const stat=await fs.lstat(item);check(control);
    if(stat.isSymbolicLink()||(i===ancestry.length-1?!stat.isFile():!stat.isDirectory()))fail('BACKEND_PATH_REJECTED');
    const actual=await fs.realpath(item);check(control);if(!same(actual,item))fail('BACKEND_PATH_REJECTED');
    if(i===ancestry.length-1)pathStat=stat;
  }
  let handle,first,result;
  try {
    handle=await fs.open(file,'r');check(control);
    const before=await handle.stat();check(control);
    if(!before.isFile()||before.size<=0||before.size>maximum)fail('RESPONSE_TOO_LARGE');
    if(pathStat.dev!==before.dev||pathStat.ino!==before.ino||pathStat.size!==before.size
        ||pathStat.mtimeMs!==before.mtimeMs||pathStat.ctimeMs!==before.ctimeMs)fail('RELEASE_FILE_MISMATCH');
    const bytes=Buffer.alloc(before.size+1);let offset=0;
    while(offset<bytes.length){const r=await handle.read(bytes,offset,bytes.length-offset,offset);check(control);if(r.bytesRead===0)break;offset+=r.bytesRead;}
    const after=await handle.stat();check(control);
    if(offset!==before.size||before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size
        ||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)fail('RELEASE_FILE_MISMATCH');
    result=bytes.subarray(0,offset);
  }catch(e){first=e;}
  finally{if(handle)try{await handle.close();}catch(e){first??=e;}}
  if(first)throw first;check(control);return result;
}
const nativeContext = () => ({ moduleUrl:import.meta.url,cwd:process.cwd(),
  argv:[...process.argv],execArgv:[...process.execArgv],execPath:process.execPath,
  platform:process.platform,arch:process.arch,version:process.version,abi:'node-v'+process.versions.modules,
  nodeOptions:process.env.NODE_OPTIONS??null,nodePath:process.env.NODE_PATH??null });

/** Test composition accepts primitive ports only, not launch data or proof.
 * Production runEditorProductMain always captures the actual native ports.
 * No injection object is accepted from argv/stdin/env or the public runner.
 */
export function createEditorMainRunner(ports, diagnosticWriter = null) {
  if(!exact(ports,['context','readFile','locateProject','openStdio','openOwnerControl','prepareBackend','random','wait'])
      ||!Object.values(ports).every(v=>typeof v==='function')
      ||diagnosticWriter!==null&&typeof diagnosticWriter!=='function')fail('INCOMPATIBLE_SCHEMA');
  const api=Object.freeze({...ports});let used=false;
  return async function run() {
    if(arguments.length||used)fail('EDITOR_STARTUP_HANDOFF_REPEATED');used=true;
    const startedAt=performance.now(),abort=new AbortController();
    let deadline=startedAt+30000,timer,streams=null,installed=null,originalBackend=null;
    let cleanupTask=null,prepareTask=null,lifecycleTask=null,stdioSettled=null,editorChannelSettled=null,normalReleaseTask=null;
    let startupStreamsSettled=false;
    let ownerControl=null,ownerControlTask=null,ownerControlSettlement=null,ownerControlSettled=false;
    const selectedReads=new Set();
    const control=()=>Object.freeze({deadline,signal:abort.signal});
    const arm=()=>{clearTimeout(timer);timer=setTimeout(()=>abort.abort(),Math.max(1,Math.ceil(deadline-performance.now())));};arm();
    const cleanup=reason=>{
      if(cleanupTask)return cleanupTask;
      abort.abort();clearTimeout(timer);
      // The cleanup has its own original bounded drain cutoff. It does not
      // renew the expired startup or allow any new successful business work.
      const cutoff=performance.now()+30000;
      cleanupTask=(async()=>{
        try{streams?.input.destroy();}catch{}
        try{streams?.output.destroy();}catch{}
        // A prepare may return its original owner after caller timeout. Keep
        // that original task/owner responsibility in this same settlement.
        await Promise.all([...selectedReads].map(task=>task.catch(()=>{})));
        if(prepareTask)await prepareTask.catch(()=>{});
        if(ownerControlTask)await ownerControlTask.catch(()=>{});
        // Closing this separate proof observer is diagnostic cleanup only.
        // Retain its actual IO settlement; no normal restart proof is issued.
        const controlClose=ownerControl?.close();
        if(controlClose&&!ownerControlSettlement)retainControlSettlement(controlClose);
        // Stream close and Editor-channel settlement are diagnostic evidence,
        // not prerequisites for native authority disposal. On Windows the
        // inherited fd 0/1 close callbacks can remain pending after destroy;
        // waiting here would leak the child and its owner indefinitely.
        stdioSettled?.catch(()=>{});
        editorChannelSettled?.catch(()=>{});
        // Do not race a second cleanup against an already owned normal release.
        if(normalReleaseTask)try{return await normalReleaseTask;}catch{}
        if(originalBackend) {
          const result=await originalBackend.cleanupFailure({reason,deadline:cutoff});
          return Object.freeze({...result,startup_streams_settled:startupStreamsSettled,owner_control_settled:ownerControlSettled,
            owner_control_settlement:ownerControlSettled?'Settled':'Unconfirmed',
            startup_streams_settlement:startupStreamsSettled?'Settled':'Unconfirmed'});
        }
        return Object.freeze({backend_created:false,startup_streams_settled:startupStreamsSettled,owner_control_settled:ownerControlSettled,
          owner_control_settlement:ownerControlSettled?'Settled':'Unconfirmed',
          startup_streams_settlement:startupStreamsSettled?'Settled':'Unconfirmed',normal_success:false});
      })();
      return cleanupTask;
    };
    const retainControlSettlement=task=>{
      ownerControlSettlement=Promise.resolve(task).then(()=>{ownerControlSettled=true;});ownerControlSettlement.catch(()=>{});
    };
    const diagnostic = createStartupDiagnosticSink(diagnosticWriter ?? undefined);
    const observeProviderFailure = () => {
      // Read only the original owner's fixed first failure before cleanup can
      // close streams. Missing evidence never becomes a fabricated failure.
      try { diagnostic.providerFailure(originalBackend?.resources?.runtime?.provider?.startupDiagnostics?.firstFailure); } catch {}
    };
    diagnostic.phase('NODE_ENTRY');
    try {
      const c=api.context();
      if(!exact(c,['moduleUrl','cwd','argv','execArgv','execPath','platform','arch','version','abi','nodeOptions','nodePath'])
          ||c.platform!=='win32'||c.arch!=='x64'||!Array.isArray(c.argv)||c.argv.length!==2
          ||!Array.isArray(c.execArgv)||c.execArgv.length||c.nodeOptions!==null||c.nodePath!==null)fail('RELEASE_NODE_MISMATCH');
      const moduleFile=ordinaryPath(fileURLToPath(c.moduleUrl));
      const root=ordinaryPath(path.win32.dirname(path.win32.dirname(moduleFile)));
      if(!same(moduleFile,path.win32.join(root,EDITOR_MAIN_PATH))||!same(c.argv[1],moduleFile)||!same(c.argv[0],c.execPath))fail('RELEASE_SOURCE_MISMATCH');
      const cwd=ordinaryPath(c.cwd),location=api.locateProject(cwd);check(control());
      diagnostic.phase('LAUNCH_READ'); streams=api.openStdio();
      if(!exact(streams,['input','output'])||streams.input===streams.output)fail('INCOMPATIBLE_SCHEMA');
      // Retain error sinks between the launch reader and startup adapter. A
      // filesystem await must not leave an inherited stream error unobserved.
      stdioSettled=Promise.all([streams.input,streams.output].map(stream=>new Promise(resolve=>{
        const errored=()=>abort.abort();stream.on('error',errored);
        const closed=()=>{stream.off('error',errored);resolve();};
        if(stream.closed===true)closed();else stream.once('close',closed);
      }))).then(()=>{startupStreamsSettled=true;});
      const launch=await readEditorProductLaunch(streams.input,control());check(control());
      if(launch.project_identity!==location.project_identity)fail('BINDING_CONFLICT');
      diagnostic.phase('LAUNCH_VALIDATED');
      const readSelected=async(file,limit)=>{
        const original=Promise.resolve().then(()=>api.readFile(file,limit,control()));selectedReads.add(original);
        original.then(()=>selectedReads.delete(original),()=>selectedReads.delete(original));
        return bound(original,control());
      };
      diagnostic.phase('MANIFEST_READ'); const manifestBytes=await readSelected(path.win32.join(root,'backend-release.json'),262144);check(control());
      const releaseInput=Object.freeze({root,manifestBytes,manifestSha256:launch.release_sha256});
      const release=selectBackendRelease(releaseInput);
      assertLoadedBackendSource(release,c.moduleUrl,EDITOR_MAIN_PATH);
      if(!same(release.artifacts.node.absolute,c.execPath)||release.manifest.node.version!==c.version||release.manifest.node.abi!==c.abi)fail('RELEASE_NODE_MISMATCH');
      diagnostic.phase('MANIFEST_VALIDATED');
      const profileRow=release.sources.find(v=>v.path===EDITOR_PROFILE_PATH);
      if(!profileRow||profileRow.sha256!==launch.profile_sha256||profileRow.bytes>EDITOR_PROFILE_MAX_BYTES)fail('RELEASE_MANIFEST_MISMATCH');
      diagnostic.phase('PROFILE_READ'); const profileBytes=await readSelected(profileRow.absolute,profileRow.bytes);check(control());
      if(!(profileBytes instanceof Uint8Array)||profileBytes.length!==profileRow.bytes||hashBytes(profileBytes)!==launch.profile_sha256)fail('RELEASE_FILE_MISMATCH');
      const profile=validateEditorRuntimeProfile(profileBytes); diagnostic.phase('PROFILE_VALIDATED'); diagnostic.phase('BACKEND_PREPARE');
      deadline=Math.min(deadline,startedAt+profile.startup.timeoutMs);arm();check(control());
      ownerControlTask=prepareEditorOwnerControl({launch,selection:releaseInput,projectRoot:cwd,
        readFile:async(file,max,_original)=>readSelected(file,max),openControl:api.openOwnerControl,random:api.random,
        frameMs:profile.frontend.policy.ReceiveFrameMs,sendMs:profile.frontend.policy.SendMs,...control()})
        .then(value=>{ownerControl=value;retainControlSettlement(value.settlement);
          ownerControlSettlement.then(()=>{
            if(!normalReleaseTask&&!cleanupTask)cleanup('BACKEND_UNAVAILABLE').catch(()=>{});
          }).catch(()=>{});
          check(control());return value;},error=>{
          if(error?.ownerControlSettlement)retainControlSettlement(error.ownerControlSettlement);throw error;
        });
      await bound(ownerControlTask,control());
      const nextId=()=>{const bytes=api.random(16);if(!(bytes instanceof Uint8Array)||bytes.length!==16)fail('INCOMPATIBLE_SCHEMA');return Buffer.from(bytes).toString('hex');};
      const hostSourceId=nextId(),domain=nextId(),epoch=nextId();
      const endpoint={schema_version:1,kind:'codedb_session_endpoint',project_identity:launch.project_identity,binding:launch.binding,
        endpoint_epoch:epoch,pipe_name:'\\\\.\\pipe\\codedb-session-'+epoch,host_protocol_version:1};
      const preparing=api.prepareBackend({backend:{release:releaseInput,projectRoot:cwd,binding:launch.binding,hostSourceId,
        clockBinding:{...profile.clock,domain_id:domain},systemHost:profile.systemHost,scan:profile.scan,
        authority:{startupAdmission:ownerControl.startupAdmission},roles:profile.roles,runtime:{...profile.runtime,endpoint},...control()},
        input:streams.input,output:streams.output,maxLeaseMs:profile.startup.maxLeaseMs}, null, diagnostic.phase);
      // Retain the ORIGINAL prepare promise even if caller cutoff wins. A late
      // owner is revoked and finalized, never lost or accepted as a success.
      const captured=Promise.resolve(preparing).then(value=>{
        installed=value;originalBackend=value.backend;
        if(abort.signal.aborted||performance.now()>=deadline)fail('STALE_OPERATION');
        return value;
      },error=>{
        if(error?.preparedBackend)originalBackend=error.preparedBackend;
        if(error?.editorChannelSettled)editorChannelSettled=error.editorChannelSettled;
        throw error;
      });
      prepareTask=captured;
      await bound(captured,control()); diagnostic.phase('BACKEND_PREPARED');
      if(ownerControl.resources.closed)fail('BACKEND_UNAVAILABLE');
      diagnostic.phase('BACKEND_START');
      await bound(originalBackend.start(control()),control());check(control());
      if(ownerControl.resources.closed)fail('BACKEND_UNAVAILABLE');
      diagnostic.phase('BACKEND_STARTED');
      const startupControl=control();
      const coordinator=await bound(originalBackend.bindCoordinator(startupControl),startupControl);
      if(coordinator?.status!=='Bound'||!coordinator.firstRef)fail('CAPABILITY_UNAVAILABLE');
      if(ownerControl.resources.closed)fail('BACKEND_UNAVAILABLE');
      diagnostic.phase('BACKEND_LISTEN');
      await bound(originalBackend.listen(),control());check(control());
      if(ownerControl.resources.closed)fail('BACKEND_UNAVAILABLE');
      diagnostic.phase('BACKEND_LISTENING');
      clearTimeout(timer);
      // Observe only the original lifecycle/native owner. This timer never
      // issues an Editor heartbeat, successful query, replacement or recovery.
      lifecycleTask=(async()=>{
        try {
          while(!abort.signal.aborted) {
            const resources=originalBackend.resources,runtime=resources?.runtime;
            const phase=runtime?.phase,state=runtime?.admission?.state;
            if(state==='ServiceStopped') {
              // ServiceStopped is the original verified lifecycle state. Keep
              // process/transport/native release evidence with their owners.
              const releaseControl=Object.freeze({deadline:performance.now()+profile.runtime.policies.work.drainMs,
                signal:new AbortController().signal});
              normalReleaseTask=(async()=>{originalBackend.closeAfterRetirement();return ownerControl.releaseForRestart(originalBackend,releaseControl);})();
              const released=await normalReleaseTask;
              return Object.freeze({status:'Released',release:released});
            }
            if(state==='Failed'||phase==='Failed'||phase==='Closing') {
              const code=resources?.runtime?.firstFailure??resources?.runtime?.admission?.failure;
              fail(typeof code==='string'&&/^[A-Z_]{1,64}$/.test(code)?code:'BACKEND_UNAVAILABLE');
            }
            if(phase==='Released')return Object.freeze({status:'Released'});
            if(phase!=='Running'||!['Serving','EditorDrainRecoverable','Recovering','Finalizing'].includes(state))fail('BACKEND_UNAVAILABLE');
            if(state==='Serving'&&runtime?.coordinator?.failure)fail('CAPABILITY_UNAVAILABLE');
            await api.wait(1000,abort.signal);
            if(abort.signal.aborted)break;
            // Re-read state before sampling: retirement may have completed
            // during the wait, in which case close the original service first.
            const updated=originalBackend.resources?.runtime;
            if(updated?.admission?.state==='ServiceStopped'||updated?.admission?.state==='Failed'||updated?.phase!=='Running')continue;
            const sampleControl=Object.freeze({deadline:performance.now()+Math.min(5000,profile.runtime.policies.work.maxRequestMs),signal:abort.signal});
            await bound(originalBackend.sample(sampleControl),sampleControl);
          }
          return Object.freeze({status:'Revoked',normal_success:false});
        }catch(error) {
          if(abort.signal.aborted)return Object.freeze({status:'Revoked',normal_success:false});
          const reason=typeof error?.code==='string'&&/^[A-Z_]{1,64}$/.test(error.code)?error.code:'BACKEND_UNAVAILABLE';
          diagnostic.failure(reason);
          const settlement=cleanup(reason);settlement.catch(()=>{});
          if(error&&typeof error==='object'&&Object.isExtensible(error))Object.defineProperty(error,'cleanupSettled',{value:settlement});
          throw error;
        }
      })();
      lifecycleTask.catch(()=>{});
      // Keep the actual original backend alive. No forced exit, automatic
      // restart, synthetic service-stop proof or background Editor heartbeat.
      return Object.freeze({backend:originalBackend,endpoint:Object.freeze(endpoint),
        profileId:profile.id,completion:lifecycleTask,cleanupFailure:reason=>cleanup(reason),
        get cleanupSettled(){return cleanupTask;},get ownerControlSettlement(){return ownerControlSettlement;}});
    } catch(error) {
      if(error?.preparedBackend)originalBackend=error.preparedBackend;
      if(error?.editorChannelSettled)editorChannelSettled=error.editorChannelSettled;
      const reason=typeof error?.code==='string'&&/^[A-Z_]{1,64}$/.test(error.code)?error.code:'BACKEND_UNAVAILABLE';
      observeProviderFailure();
      diagnostic.failure(reason);
      const settlement=cleanup(reason);
      // Do not replace the primary failure with a cleanup error or wait forever.
      settlement.catch(()=>{});
      if(error&&typeof error==='object'&&Object.isExtensible(error))
        Object.defineProperties(error,{cleanupSettled:{value:settlement},
          ...(!Object.hasOwn(error,'ownerControlSettlement')?{ownerControlSettlement:{value:ownerControlSettlement}}:{})});
      throw error;
    }
  };
}

let productRun=null;
export function runEditorProductMain() {
  if(arguments.length)fail('INCOMPATIBLE_SCHEMA');
  if(!productRun) {
    // A failed diagnostic pipe is not a startup cancellation or proof. Keep
    // this sink explicit-run-only and retain no error/secret bytes.
    process.stderr.on('error', () => {});
    productRun=createEditorMainRunner({context:nativeContext,readFile:readProductFile,locateProject,
      openStdio:openEditorInheritedStdio,openOwnerControl:openEditorOwnerControl,prepareBackend:prepareEditorStdioBackend,random:randomBytes,
      wait:(ms,signal)=>waitTimer(ms,undefined,{signal})}, line => { process.stderr.write(line); });
  }
  return productRun();
}
// No main on import. The exact Node executable/script argv are verified before
// opening stdin; command-line switches and ambient preload are unavailable.
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  // Original startup/lifecycle catch records only an allowlisted first code;
  // never append arbitrary error.code/message bytes to the diagnostic pipe.
  runEditorProductMain().then(handle=>handle.completion).catch(()=>{process.exitCode=1;});
}
