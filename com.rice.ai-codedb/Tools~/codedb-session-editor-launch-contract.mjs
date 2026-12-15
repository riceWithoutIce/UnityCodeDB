// Pure launch/profile data validation and one bounded inherited-stream read.
// No IO, native load, credential issuance or process creation on import.
import { canonical, parseStrictBytes, validateBinding, ContractError } from './codedb-session-contract.mjs';
import { validatePolicy } from './codedb-session-resource-budget.mjs';
import { validateSessionHostTransportPolicy } from './codedb-session-host-transport.mjs';
import { validateControlledDeterministicQueryCapabilities } from './codedb-session-provider-find-adapter.mjs';
import { ordinaryPath } from './codedb-session-controlled-launcher.mjs';
import { LIFECYCLE_CLOCK_CONTRACT } from './codedb-session-lifecycle.mjs';

export const EDITOR_PROFILE_ID = 'unity-deterministic-v1';
export const EDITOR_PROFILE_PATH = 'Tools~/codedb-session-runtime-profile.json';
export const EDITOR_MAIN_PATH = 'Tools~/codedb-session-editor-main.mjs';
export const EDITOR_LAUNCH_MAX_BODY = 8188;
export const EDITOR_PROFILE_MAX_BYTES = 65536;
const fail = code => { throw new ContractError(code, code); };
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const shape = (v, keys) => { if (!exact(v, keys)) fail('INCOMPATIBLE_SCHEMA'); };
const positive = (v, max = 2147483647) => Number.isSafeInteger(v) && v > 0 && v <= max;
const hex = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const name = v => typeof v === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(v);
const freeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
const checkedCopy = v => freeze(structuredClone(v));

export function validateEditorLaunch(value) {
  shape(value, ['schema','release_sha256','profile_id','profile_sha256','project_identity','binding']);
  if (value.schema !== 'codedb-editor-launch/v1' || value.profile_id !== EDITOR_PROFILE_ID
      || !hex(value.release_sha256) || !hex(value.profile_sha256)
      || typeof value.project_identity !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(value.project_identity)) fail('INCOMPATIBLE_SCHEMA');
  validateBinding(value.binding); return checkedCopy(value);
}
export function encodeEditorLaunch(value) {
  const bytes = Buffer.from(canonical(validateEditorLaunch(value)));
  if (!bytes.length || bytes.length > EDITOR_LAUNCH_MAX_BODY) fail('RESPONSE_TOO_LARGE');
  const header = Buffer.alloc(4); header.writeUInt32BE(bytes.length); return Buffer.concat([header, bytes]);
}
export function decodeEditorLaunch(bytes) {
  const value = parseStrictBytes(bytes, EDITOR_LAUNCH_MAX_BODY);
  if (canonical(value) !== Buffer.from(bytes).toString('utf8')) fail('INCOMPATIBLE_SCHEMA');
  return validateEditorLaunch(value);
}

// Paused readable/read(n) consumes exactly the original frame. Bytes following
// that frame remain in the SAME stream for the startup adapter; no second fd
// reader, async iterator destroy, flowing data handler or discarded coalescing.
export function readEditorLaunch(input, control) {
  return readEditorLaunchFrame(input, control, decodeEditorLaunch);
}

// Trusted local codec selection only. The v1 public reader remains exact v1;
// a v2 entry explicitly uses its own decoder over the same paused original IO.
export function readEditorLaunchFrame(input, control, decode) {
  if (typeof decode !== 'function') fail('INCOMPATIBLE_SCHEMA');
  if (!input || !['on','off','read','pause'].every(k => typeof input[k] === 'function')
      || !exact(control,['deadline','signal']) || !Number.isFinite(control.deadline)
      || !(control.signal instanceof AbortSignal)) fail('INCOMPATIBLE_SCHEMA');
  if (input.readableFlowing === true || input.listenerCount?.('data') > 0) fail('BINDING_CONFLICT');
  input.pause();
  return new Promise((resolve,reject) => {
    let header = null, count = 4, timer, done = false;
    const finish = (error,value) => {
      if (done) return; done = true; clearTimeout(timer);
      input.off('readable',pump); input.off('end',ended); input.off('close',ended); input.off('error',errored);
      control.signal.removeEventListener('abort',aborted);
      error ? reject(error) : resolve(value);
    };
    const aborted = () => finish(new ContractError('EDITOR_OFFLINE','Original startup input revoked.'));
    const expired = () => {
      const remaining=control.deadline-performance.now();
      if (control.signal.aborted || remaining<=0) aborted(); else timer=setTimeout(expired,Math.ceil(remaining));
    };
    const errored = () => aborted();
    const ended = () => { pump(); if (!done) aborted(); };
    function pump() {
      if (done) return;
      if (control.signal.aborted || performance.now()>=control.deadline) { aborted(); return; }
      try {
        if (!header) {
          header=input.read(4); if (header===null) return;
          if (!(header instanceof Uint8Array) || header.length!==4) fail('INCOMPATIBLE_SCHEMA');
          count=Buffer.from(header).readUInt32BE();
          if (count<1 || count>EDITOR_LAUNCH_MAX_BODY) fail('RESPONSE_TOO_LARGE');
        }
        const body=input.read(count); if (body===null) return;
        if (!(body instanceof Uint8Array) || body.length!==count) fail('INCOMPATIBLE_SCHEMA');
        finish(null,decode(body));
      } catch (error) { finish(error); }
    }
    input.on('readable',pump); input.on('end',ended); input.on('close',ended); input.on('error',errored);
    control.signal.addEventListener('abort',aborted,{once:true}); expired(); pump();
  });
}

const numericPolicy = (v, keys) => {
  shape(v,keys); if (!keys.every(k => positive(v[k], Number.MAX_SAFE_INTEGER))) fail('INCOMPATIBLE_SCHEMA');
};
export function validateEditorRuntimeProfile(bytes) {
  const p=parseStrictBytes(bytes,EDITOR_PROFILE_MAX_BYTES);
  shape(p,['schema','id','startup','scan','systemHost','clock','roles','runtime','frontend']);
  if (p.schema!=='codedb-editor-runtime-profile/v1'||p.id!==EDITOR_PROFILE_ID) fail('INCOMPATIBLE_SCHEMA');
  shape(p.startup,['timeoutMs','maxLeaseMs']);
  if (!positive(p.startup.timeoutMs,30000)||!positive(p.startup.maxLeaseMs,30000)) fail('INCOMPATIBLE_SCHEMA');
  const s=p.scan; shape(s,['extensions','maxFileBytes','respectGitignore','excludePaths','skipDirs']);
  if (!Array.isArray(s.extensions)||!s.extensions.length||s.extensions.length>32||new Set(s.extensions).size!==s.extensions.length
      || !s.extensions.every(v=>typeof v==='string'&&/^[a-z0-9]{1,16}$/.test(v))||!positive(s.maxFileBytes,16777216)
      || typeof s.respectGitignore!=='boolean'||![s.excludePaths,s.skipDirs].every(v=>Array.isArray(v)&&v.length<=64
        &&v.every(t=>typeof t==='string'&&t.length>0&&Buffer.byteLength(t)<=256&&!/[\x00-\x1f\x7f]/.test(t)))) fail('INCOMPATIBLE_SCHEMA');
  shape(p.systemHost,['root','powershell']); ordinaryPath(p.systemHost.root); shape(p.systemHost.powershell,['bytes','sha256']);
  if (!positive(p.systemHost.powershell.bytes,67108864)||!hex(p.systemHost.powershell.sha256)) fail('INCOMPATIBLE_SCHEMA');
  shape(p.clock,['clock_contract','frequency']);
  if (p.clock.clock_contract!==LIFECYCLE_CLOCK_CONTRACT||typeof p.clock.frequency!=='string'
      || !/^[1-9][0-9]{0,18}$/.test(p.clock.frequency)||!Number.isSafeInteger(Number(p.clock.frequency))
      || Number(p.clock.frequency).toString()!==p.clock.frequency) fail('INCOMPATIBLE_SCHEMA');
  const r=p.runtime; shape(r,['transportPolicy','policies','capabilities','scope','lifecyclePolicy']);
  const h=validateSessionHostTransportPolicy(r.transportPolicy);
  shape(r.policies,['adapter','transport','provider','work','business']);
  const {adapter:a,transport:t,provider:q,work:w,business:b}=r.policies;
  validatePolicy(w);
  numericPolicy(a,['maxQueryBytes','maxQueryResults','maxRequestBytes','maxResponseBytes','maxTerminalBytes','maxPending']);
  numericPolicy(t,['maxControlFrameBytes','maxTools','maxStderrBytes','maxWriteCount','maxWriteBytes']);
  numericPolicy(q,['maxPending','maxRequestBytes','maxResponseBytes','maxPendingBytes']);
  numericPolicy(b,['maxQueryBytes','maxGlobBytes','maxPathBytes','maxLanguageBytes','maxQueryResults','maxContextSections','maxReadLines','maxTextResultBytes','maxSourceRefs','maxResultBytes']);
  const c=validateControlledDeterministicQueryCapabilities(r.capabilities);
  if (!name(r.scope)||a.maxQueryResults>50||b.maxQueryResults>a.maxQueryResults||b.maxResultBytes>65536
      ||b.maxTextResultBytes>b.maxResultBytes||b.maxContextSections>b.maxQueryResults||b.maxQueryBytes>a.maxQueryBytes
      ||q.maxPending!==a.maxPending||q.maxRequestBytes!==a.maxRequestBytes||q.maxResponseBytes!==a.maxTerminalBytes
      ||q.maxRequestBytes>q.maxPendingBytes-q.maxResponseBytes||!Number.isSafeInteger(a.maxRequestBytes+1)
      ||!Number.isSafeInteger(t.maxControlFrameBytes+1)||t.maxControlFrameBytes<8192||t.maxTools<5
      ||t.maxWriteBytes<Math.max(a.maxRequestBytes+1,8193)
      ||Object.entries(c.routes).some(([route,v])=>route==='query.read'?v.maxReadLines>b.maxReadLines
        :v.maxLimit>Math.min(a.maxQueryResults,route==='query.context'?b.maxContextSections:b.maxQueryResults))) fail('INCOMPATIBLE_SCHEMA');
  const l=r.lifecyclePolicy;
  numericPolicy(l,['maxLifecycleInflight','maxLifecycleDispatches','maxLifecycleFrameBytes','maxLifecycleWriteBytes','maxBusinessWriteCount','maxBusinessWriteBytes']);
  if (l.maxLifecycleInflight!==1||l.maxLifecycleDispatches!==1||l.maxLifecycleFrameBytes!==8192||l.maxLifecycleWriteBytes!==8193
      ||l.maxBusinessWriteCount>t.maxWriteCount-1||l.maxBusinessWriteBytes<a.maxRequestBytes+1
      ||l.maxBusinessWriteBytes>t.maxWriteBytes-8193) fail('INCOMPATIBLE_SCHEMA');
  const g=p.roles; shape(g,['grants','enabledRoutes','maxGrants','qualificationMs','maxMemberships']);
  const routes=Object.keys(c.routes);
  if (!positive(g.maxGrants)||!positive(g.qualificationMs)||g.qualificationMs>w.maxRequestMs||!positive(g.maxMemberships)
      ||g.maxMemberships>w.maxRetainedOperations||!Array.isArray(g.enabledRoutes)||g.enabledRoutes.length!==routes.length
      ||new Set(g.enabledRoutes).size!==routes.length||!g.enabledRoutes.every(k=>routes.includes(k))
      ||!Array.isArray(g.grants)||g.grants.length<3||g.grants.length>g.maxGrants||g.grants.length>h.maxCredentials) fail('INCOMPATIBLE_SCHEMA');
  const ids=new Set(),roleNames=new Set();
  for (const grant of g.grants) {
    shape(grant,['grant_id','role','scopes','scope','share_group']);
    if (!name(grant.grant_id)||ids.has(grant.grant_id)||!['Editor','MCP','Viewer'].includes(grant.role)||!name(grant.scope)
        ||!name(grant.share_group)||!Array.isArray(grant.scopes)||new Set(grant.scopes).size!==grant.scopes.length
        ||!grant.scopes.every(k=>g.enabledRoutes.includes(k))||grant.role==='Viewer'&&grant.scopes.length!==0
        ||grant.role==='MCP'&&grant.scopes.some(k=>!k.startsWith('query.'))) fail('INCOMPATIBLE_SCHEMA');
    ids.add(grant.grant_id);roleNames.add(grant.role);
  }
  if (!['Editor','MCP','Viewer'].every(k=>roleNames.has(k))||g.grants.find(v=>v.grant_id==='Editor')?.role!=='Editor') fail('INCOMPATIBLE_SCHEMA');
  const f=p.frontend; shape(f,['policy','heartbeatMs','requestMs','connectMs']);
  numericPolicy(f.policy,['MaxFrameBytes','MaxInflight','MaxPendingSends','HandshakeMs','ReceiveFrameMs','SendMs','RequestMs']);
  if (Object.values(f.policy).some(v=>!positive(v))||f.policy.MaxFrameBytes<5||f.policy.MaxFrameBytes>Math.min(h.maxFrameBytes,524288)
      ||!positive(f.heartbeatMs)||!positive(f.requestMs)||!positive(f.connectMs,30000)
      ||f.heartbeatMs>=p.startup.maxLeaseMs||f.requestMs>w.maxRequestMs
      ||['HandshakeMs','ReceiveFrameMs','SendMs','RequestMs'].some(k=>!positive(f.policy[k]))) fail('INCOMPATIBLE_SCHEMA');
  return checkedCopy(p);
}
