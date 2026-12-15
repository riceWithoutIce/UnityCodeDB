// Trusted launch-owner seam for the private Editor startup channel.
// It performs no process creation, filesystem discovery, listener setup or retry.
import { createEditorStartupOwner } from './codedb-session-editor-startup.mjs';
import { validateBinding, equal, ContractError } from './codedb-session-contract.mjs';

const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const fail = code => { throw new ContractError(code, code); };
const hex = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

/**
 * Creates one Editor handoff for one authority tenure. The trusted primitives
 * are supplied by the actual launcher implementation later; this seam itself
 * never discovers or creates them.
 */
export async function prepareEditorStartupHandoff(options) {
  if (!exact(options, ['authority', 'projectIdentity', 'binding', 'grantId', 'maxLeaseMs', 'issueSecret', 'openInheritedChannel'])
      || !options.authority || typeof options.authority !== 'object'
      || !/^sha256:[0-9a-f]{64}$/.test(options.projectIdentity)
      || options.grantId !== 'Editor'
      || !Number.isSafeInteger(options.maxLeaseMs) || options.maxLeaseMs <= 0 || options.maxLeaseMs > 30000
      || typeof options.issueSecret !== 'function' || typeof options.openInheritedChannel !== 'function') fail('INCOMPATIBLE_SCHEMA');
  validateBinding(options.binding);
  if (options.authority.location?.project_identity !== options.projectIdentity
      || !equal(options.authority.binding, options.binding)) fail('BINDING_CONFLICT');
  // Capture the trusted identity and function ports before any await. A caller
  // cannot replace them while the original secret/channel operation is pending.
  const authority = options.authority, projectIdentity = options.projectIdentity;
  const binding = structuredClone(options.binding), grantId = options.grantId, maxLeaseMs = options.maxLeaseMs;
  const issueSecret = options.issueSecret, openInheritedChannel = options.openInheritedChannel;
  let used = false, closed = false, secret = null, channel = null, owner = null;
  let acquiring = false, failed = false, channelClosed = false, ownerSettled = false, destroyAttempted = false;
  let resolveSettled;
  const settled = new Promise(resolve => { resolveSettled = resolve; });
  const settle = () => {
    if (acquiring) return;
    if (owner ? ownerSettled : (closed || failed) && (channel == null || channelClosed)) {
      resolveSettled();
    }
  };
  const destroy = () => {
    if (destroyAttempted || !channel) return;
    destroyAttempted = true;
    try { channel.destroy?.(); } catch { /* unknown close remains owned */ }
  };
  const close = () => {
    closed = true;
    if (owner) owner.close(); else destroy();
    settle();
  };
  const issue = async () => {
    if (closed) fail('EDITOR_STARTUP_HANDOFF_CLOSED');
    if (used) fail('EDITOR_STARTUP_HANDOFF_REPEATED');
    used = true;
    acquiring = true;
    try {
      if (authority.unavailable === true) fail('BINDING_CONFLICT');
      secret = await issueSecret();
      if (closed) fail('EDITOR_STARTUP_HANDOFF_CLOSED');
      if (!hex(secret)) fail('INCOMPATIBLE_SCHEMA');
      channel = await openInheritedChannel(Object.freeze({ secret, projectIdentity,
        binding: structuredClone(binding), grantId }));
      if (typeof channel?.on === 'function') channel.on('close', () => { channelClosed = true; settle(); });
      if (closed) fail('EDITOR_STARTUP_HANDOFF_CLOSED');
      if (channelClosed) fail('EDITOR_OFFLINE');
      if (!channel || typeof channel !== 'object' || ['on', 'off', 'write', 'destroy'].some(k => typeof channel[k] !== 'function')) fail('CAPABILITY_UNAVAILABLE');
      if (authority.unavailable === true || authority.location?.project_identity !== projectIdentity
          || !equal(authority.binding, binding)) fail('BINDING_CONFLICT');
      owner = createEditorStartupOwner({ stream: channel, secret, projectIdentity, binding, grantId, maxLeaseMs });
      owner.settled.then(() => { ownerSettled = true; settle(); });
      return Object.freeze({ editor: owner.editor, settled, close, get resources() {
        return Object.freeze({ handoff_used: used, closed, secret_issued: secret !== null, channel_acquired: channel !== null,
          owner_phase: owner.resources.phase, owner_failure: owner.resources.failure });
      } });
    } catch (error) {
      // Preserve the original acquired channel. There is no replacement handoff.
      failed = true;
      if (!owner) destroy();
      throw error;
    } finally { acquiring = false; settle(); }
  };
  return Object.freeze({ issue, close, settled, get resources() {
    return Object.freeze({ handoff_used: used, closed, secret_issued: secret !== null, channel_acquired: channel !== null,
      owner_phase: owner?.resources.phase ?? 'Prepared', owner_failure: owner?.resources.failure ?? null });
  } });
}
