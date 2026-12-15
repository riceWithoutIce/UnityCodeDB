// Exact RetainedHistory-only launch adapter. V2 remains Fresh/Restart only.
import { canonical, equal, parseStrictBytes, validateBinding, ContractError } from './codedb-session-contract.mjs';
import { validateEditorLaunch, EDITOR_LAUNCH_MAX_BODY, readEditorLaunchFrame } from './codedb-session-editor-launch-contract.mjs';
import { decodeEditorLaunchV2 } from './codedb-session-editor-launch-v2.mjs';

const fail = (code = 'INCOMPATIBLE_SCHEMA') => { throw new ContractError(code, code); };
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && [null, Object.prototype].includes(Object.getPrototypeOf(v)) && Reflect.ownKeys(v).length === keys.length
  && keys.every(k => { const d = Object.getOwnPropertyDescriptor(v, k); return d?.enumerable && Object.hasOwn(d, 'value'); });
const hex = (v, n) => typeof v === 'string' && v.length === n && new RegExp(`^[0-9a-f]{${n}}$`).test(v);
const keys = ['release_sha256', 'profile_id', 'profile_sha256', 'project_identity', 'binding'];
const clone = v => parseStrictBytes(Buffer.from(canonical(v)), EDITOR_LAUNCH_MAX_BODY);
const frozen = v => { if (v && typeof v === 'object') { Object.values(v).forEach(frozen); Object.freeze(v); } return v; };
function dataOnly(value, depth = 0) {
  if (depth > 32) fail();
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value)) return;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) fail();
    for (let i = 0; i < value.length; i++) { const descriptor = Object.getOwnPropertyDescriptor(value, String(i)); if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail(); dataOnly(descriptor.value, depth + 1); }
    return;
  }
  if (!value || typeof value !== 'object' || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) fail();
  for (const key of Reflect.ownKeys(value)) { const descriptor = Object.getOwnPropertyDescriptor(value, key); if (typeof key !== 'string' || !descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) fail(); dataOnly(descriptor.value, depth + 1); }
}
function common(value) { validateEditorLaunch({ schema: 'codedb-editor-launch/v1', ...Object.fromEntries(keys.map(k => [k, value[k]])) }); }

export function validateEditorLaunchV3(value) {
  dataOnly(value);
  if (!exact(value, ['schema', ...keys, 'startup', 'owner_control']) || value.schema !== 'codedb-editor-launch/v3') fail();
  common(value); validateBinding(value.binding);
  const startup = value.startup, control = value.owner_control;
  if (!exact(startup, ['mode', 'previous_binding', 'evidence_sha256']) || startup.mode !== 'RetainedHistory'
      || startup.previous_binding !== null || !hex(startup.evidence_sha256, 64)) fail();
  if (!exact(control, ['channel_id', 'pipe_name', 'secret']) || !hex(control.channel_id, 32) || !hex(control.secret, 64)
      || typeof control.pipe_name !== 'string' || !/^\\\\\.\\pipe\\codedb-owner-[0-9a-f]{32}$/.test(control.pipe_name)) fail();
  return frozen(clone(value));
}
export function encodeEditorLaunchV3(value) {
  const raw = Buffer.from(canonical(validateEditorLaunchV3(value)));
  if (raw.length > EDITOR_LAUNCH_MAX_BODY) fail('RESPONSE_TOO_LARGE');
  const frame = Buffer.alloc(raw.length + 4); frame.writeUInt32BE(raw.length); raw.copy(frame, 4); return frame;
}
export function decodeEditorLaunchV3(raw) {
  const value = parseStrictBytes(raw, EDITOR_LAUNCH_MAX_BODY);
  if (canonical(value) !== Buffer.from(raw).toString('utf8')) fail();
  return validateEditorLaunchV3(value);
}
export function readEditorLaunchV3(input, control) { return readEditorLaunchFrame(input, control, decodeEditorLaunchV3); }
export function decodeEditorProductLaunch(raw) {
  let value; try { value = parseStrictBytes(raw, EDITOR_LAUNCH_MAX_BODY); } catch { fail(); }
  if (value.schema === 'codedb-editor-launch/v2') return decodeEditorLaunchV2(raw);
  if (value.schema === 'codedb-editor-launch/v3') return decodeEditorLaunchV3(raw);
  fail();
}
export function readEditorProductLaunch(input, control) { return readEditorLaunchFrame(input, control, decodeEditorProductLaunch); }
export function bindEditorLaunchV3(value, { selection, deadline, stageDeadline, clock } = {}) {
  const launch = validateEditorLaunchV3(value);
  if (!exact(selection, keys) || typeof clock !== 'function' || !Number.isFinite(deadline) || !Number.isFinite(stageDeadline)) fail();
  const effective = Math.min(deadline, stageDeadline); if (clock() >= effective) fail('BINDING_CONFLICT');
  if (!keys.every(k => equal(launch[k], selection[k]))) fail('BINDING_CONFLICT');
  return Object.freeze({ launch, deadline: effective });
}
