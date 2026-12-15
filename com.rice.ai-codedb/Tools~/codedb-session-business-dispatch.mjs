// Authenticated transport-to-owner routing only. No listener, launcher, queue or
// operation history. WorkAdmission and its existing bridge own all memberships.
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createBusinessSessionBridge } from './codedb-session-business-adapter.mjs';
import { HOST_ERROR_CODES, HOST_WORK_FAILURE_REASONS } from './codedb-session-host-contract.mjs';

const id = () => crypto.randomBytes(16).toString('hex');
const error = code => ({ status: code === 'BUSY' ? 'Busy' : 'Rejected', payload: { code, retry_after_ms: code === 'BUSY' ? 1 : null } });
function mapped(result) {
  if (['Cancelled', 'DeadlineExceeded', 'Closed'].includes(result?.status)) return { status: result.status, payload: {} };
  const code = { INCOMPATIBLE_SCHEMA: 'HOST_SCHEMA_INVALID', KEY_TOO_LARGE: 'HOST_SCHEMA_INVALID',
    REQUEST_TOO_LARGE: 'HOST_SCHEMA_INVALID', PERMISSION_DENIED: 'ROLE_FORBIDDEN',
    AUTHORITY_RETIRING: 'BACKEND_UNAVAILABLE' }[result?.reason] ?? result?.reason;
  return error(HOST_ERROR_CODES.includes(code) ? code : 'CAPABILITY_UNAVAILABLE');
}

export function createSessionBusinessDispatch({ workAdmission, capability, credential, resourceBudget, qualificationMs, maxMemberships, signal, initialSession = null }) {
  let lease = null, closed = false, pending = null, qualificationSlot = null, responses = 0, editorQualified = false;
  const recent = new Map();
  const sessionRequest = () => ({ project_identity: capability.project_identity, binding: capability.binding, role: capability.role,
    lease_deadline: capability.role === 'Editor' ? lease.deadline : null,
    lease_observed_at: capability.role === 'Editor' ? lease.observed : null,
    recover_drain_id: capability.role === 'Editor' ? lease.recover : null });
  const bridge = createBusinessSessionBridge({ workAdmission, sessionRequest, credential, maxMemberships, initialSession });
  const options = timeoutMs => ({ signal, timeoutMs });
  const remember = (q, result) => {
    recent.set(q.id, { ...q, result });
    while (recent.size > 2) recent.delete(recent.keys().next().value);
    return result;
  };
  const editorRespond = async payload => {
    const old = recent.get(payload.qualification_id);
    if (old) return old.nonce === payload.server_nonce && performance.now() < old.deadline ? old.result : error('REPLAY_REJECTED');
    const q = pending;
    if (!q || q.id !== payload.qualification_id || q.nonce !== payload.server_nonce) return error('REPLAY_REJECTED');
    if (q.responding) return error('BUSY');
    if (performance.now() >= q.deadline) { pending = null; return remember(q, error('REPLAY_REJECTED')); }
    q.responding = true;
    lease = q;
    const remaining = Math.max(1, Math.floor(q.deadline - performance.now()));
    responses++;
    try {
      const result = bridge.resources.attached
        ? await bridge.heartbeat(sessionRequest(), credential, options(remaining)) : await bridge.open(options(remaining));
      if (closed) return { status: 'Closed', payload: {} };
      pending = null;
      const accepted = ['Attached', 'Completed'].includes(result.status) && performance.now() < q.deadline;
      if (accepted) editorQualified = true;
      return remember(q, accepted ? { status: 'Ok', payload: { accepted: true } }
        : ['Attached', 'Completed'].includes(result.status) ? error('EDITOR_OFFLINE') : mapped(result));
    } finally {
      responses--;
      if (closed && !responses) { qualificationSlot?.release(); qualificationSlot = null; }
    }
  };
  return Object.freeze({
    async open(timeoutMs) { return capability.role === 'MCP' ? bridge.open(options(timeoutMs)) : { status: 'Attached' }; },
    async dispatch(method, payload) {
      if (closed) return { status: 'Closed', payload: {} };
      if (method.startsWith('editor.')) {
        if (capability.role !== 'Editor') return error('ROLE_FORBIDDEN');
        if (method === 'editor.retire') {
          if (!bridge.resources.attached || !editorQualified) return error('EDITOR_OFFLINE');
          const result = bridge.retire();
          return result.status === 'Accepted' ? { status: 'Ok', payload: { disposition: 'Accepted' } } : mapped(result);
        }
        if (method === 'editor.respond') return editorRespond(payload);
        if (pending && performance.now() >= pending.deadline && !pending.responding) pending = null;
        if (pending) return error('BUSY');
        if (!qualificationSlot) {
          qualificationSlot = resourceBudget.reserve({ retainedBytes: 4096 });
          if (!qualificationSlot) return error('BUSY');
        }
        // Original parent-side qualification/lease cutoff is captured before
        // publication/authentication; response arrival never starts a new lease.
        pending = { id: id(), nonce: crypto.randomBytes(32).toString('hex'), deadline: performance.now() + qualificationMs,
          observed: new Date().toISOString(), recover: payload.recover_drain_id, responding: false };
        return { status: 'Ok', payload: { qualification_id: pending.id, server_nonce: pending.nonce } };
      }
      if (!['Editor', 'MCP'].includes(capability.role)) return error('ROLE_FORBIDDEN');
      if (!bridge.resources.attached || capability.role === 'Editor' && !editorQualified) return error('EDITOR_OFFLINE');
      if (method === 'work.submit') {
        if (!capability.scopes.includes(payload.route)) return error('ROLE_FORBIDDEN');
        const result = await bridge.submitWire(payload, options(resourceBudget.policy.maxRequestMs));
        return ['Accepted', 'Joined'].includes(result.status) ? { status: 'Ok', payload: {
          operation_id: result.operation_id, membership_id: result.membership_id, disposition: result.status } } : mapped(result);
      }
      if (method === 'work.cancel') {
        const result = bridge.cancel(payload.membership_id);
        return result.status === 'Cancelled' ? { status: 'Ok', payload: { closed: true, membership_id: payload.membership_id } } : mapped(result);
      }
      const result = await bridge.wait(payload.membership_id, options(payload.wait_ms));
      if (result.status === 'Completed') return { status: 'Ok', payload: {
        operation_id: result.operation_id, membership_id: payload.membership_id, result_json: result.result_json } };
      if (result.status === 'Failed') return HOST_WORK_FAILURE_REASONS.includes(result.reason)
        ? { status: 'Ok', payload: { operation_id: result.operation_id, membership_id: payload.membership_id, reason: result.reason } }
        : error('CAPABILITY_UNAVAILABLE');
      return mapped(result);
    },
    close() {
      if (closed) return;
      closed = true; bridge.close(); pending = null; recent.clear();
      if (!responses) { qualificationSlot?.release(); qualificationSlot = null; }
    }
  });
}
