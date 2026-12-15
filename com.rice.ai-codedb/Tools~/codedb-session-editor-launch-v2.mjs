// Independent exact v2 data adapter. Not wired to editor-main, the v1 launch
// reader, stdio, Windows pipes or real process creation.
import { canonical, equal, parseStrictBytes, validateBinding, ContractError } from './codedb-session-contract.mjs';
import { validateEditorLaunch, EDITOR_LAUNCH_MAX_BODY, readEditorLaunchFrame } from './codedb-session-editor-launch-contract.mjs';

const fail = (code='INCOMPATIBLE_SCHEMA') => { throw new ContractError(code, code); };
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && [null,Object.prototype].includes(Object.getPrototypeOf(v)) && Reflect.ownKeys(v).length===keys.length
  && keys.every(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return d?.enumerable && Object.hasOwn(d,'value');});
const hex=(v,n)=>typeof v==='string'&&v.length===n&&new RegExp(`^[0-9a-f]{${n}}$`).test(v);
const keys=['release_sha256','profile_id','profile_sha256','project_identity','binding'];
function data(v,depth=0) {
  if(depth>16)fail();if(v===null||typeof v==='string'||typeof v==='boolean'||Number.isSafeInteger(v))return;
  if(!exact(v,Reflect.ownKeys(v)))fail();for(const k of Reflect.ownKeys(v))data(v[k],depth+1);
}
const frozen=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(frozen);Object.freeze(v);}return v;};
const clone=v=>parseStrictBytes(Buffer.from(canonical(v)),EDITOR_LAUNCH_MAX_BODY);
function common(value) {
  const projected={schema:'codedb-editor-launch/v1',...Object.fromEntries(keys.map(k=>[k,value[k]]))};
  // Reuse only the common-field validator via an explicit exact v1 projection.
  // The v2 document itself is never handed to the v1 parser or launch reader.
  validateEditorLaunch(projected);
}
export function validateEditorLaunchV2(value) {
  data(value);
  if(!exact(value,['schema',...keys,'startup','owner_control'])||value.schema!=='codedb-editor-launch/v2')fail();
  common(value);
  const s=value.startup,c=value.owner_control;
  if(!exact(s,['mode','previous_binding','evidence_sha256'])||!['Fresh','Restart'].includes(s.mode))fail();
  if(s.mode==='Fresh') {if(s.previous_binding!==null||s.evidence_sha256!==null)fail();}
  else {
    validateBinding(s.previous_binding);
    if(!hex(s.evidence_sha256,64))fail();
    if(s.previous_binding.owner_epoch===value.binding.owner_epoch
      ||!equal({...s.previous_binding,owner_epoch:value.binding.owner_epoch},value.binding))fail('BINDING_CONFLICT');
  }
  if(!exact(c,['channel_id','pipe_name','secret'])||!hex(c.channel_id,32)||!hex(c.secret,64)
      ||typeof c.pipe_name!=='string'||!/^\\\\\.\\pipe\\codedb-owner-[0-9a-f]{32}$/.test(c.pipe_name))fail();
  return frozen(clone(value));
}
export function encodeEditorLaunchV2(value) {
  const raw=Buffer.from(canonical(validateEditorLaunchV2(value)));
  if(raw.length>EDITOR_LAUNCH_MAX_BODY)fail('RESPONSE_TOO_LARGE');
  const frame=Buffer.alloc(raw.length+4);frame.writeUInt32BE(raw.length);raw.copy(frame,4);return frame;
}
export function decodeEditorLaunchV2(raw) {
  const value=parseStrictBytes(raw,EDITOR_LAUNCH_MAX_BODY);
  if(canonical(value)!==Buffer.from(raw).toString('utf8'))fail();return validateEditorLaunchV2(value);
}
export function readEditorLaunchV2(input, control) {
  return readEditorLaunchFrame(input, control, decodeEditorLaunchV2);
}

// `selection` and `previousSelection` are trusted fixed local product inputs,
// not caller wire data. No clock is serialized and no phase starts a new budget.
export function bindEditorLaunchV2(value,{selection,previousSelection,deadline,stageDeadline,clock}={}) {
  const launch=validateEditorLaunchV2(value);
  if(typeof clock!=='function'||!Number.isFinite(deadline)||!Number.isFinite(stageDeadline))fail();
  if(!exact(selection,keys))fail();data(selection);common(selection);
  const effective=Math.min(deadline,stageDeadline);
  if(clock()>=effective)fail('BINDING_CONFLICT');
  if(!keys.every(k=>equal(launch[k],selection[k])))fail('BINDING_CONFLICT');
  if(launch.startup.mode==='Fresh') {if(previousSelection!==null)fail('BINDING_CONFLICT');}
  else {
    if(!exact(previousSelection,keys))fail();data(previousSelection);common(previousSelection);
    if(!equal(previousSelection.binding,launch.startup.previous_binding)
      ||!keys.filter(k=>k!=='binding').every(k=>equal(previousSelection[k],selection[k])))fail('BINDING_CONFLICT');
  }
  return Object.freeze({launch,deadline:effective});
}
