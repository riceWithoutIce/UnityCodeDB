import { canonical, equal, validateBinding, validateDefinition, ContractError } from './codedb-session-contract.mjs';

export const MAINTENANCE_ACTIONS = Object.freeze(['install', 'repair', 'upgrade', 'uninstall']);
const operationKeys = Object.freeze([
  'operation_id', 'project_identity', 'binding', 'challenge', 'action', 'journal_ref', 'deadline', 'payload_json'
]);
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && Object.hasOwn(descriptor, 'value') && descriptor.enumerable;
  });
const reject = (code, message = code) => { throw new ContractError(code, message); };
const copy = value => {
  const clone = structuredClone(value);
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } };
  freeze(clone); return clone;
};
const id = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const identity = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);

function validateOperation(input) {
  if (!exact(input, operationKeys) || !id(input.operation_id) || !identity(input.project_identity)
      || !MAINTENANCE_ACTIONS.includes(input.action) || !exact(input.challenge, [])
      || !Object.isFrozen(input.challenge) || !Number.isFinite(input.deadline) || input.deadline <= 0
      || typeof input.payload_json !== 'string' || input.payload_json.length === 0
      || input.payload_json.length > 65536) reject('INCOMPATIBLE_SCHEMA', 'Maintenance request is not exact.');
  try { validateBinding(input.binding); validateDefinition(input.journal_ref, 'publication-state', 'record_ref'); }
  catch (error) { reject(error.code || 'BINDING_CONFLICT', 'Maintenance binding or journal reference is invalid.'); }
  try { if (canonical(JSON.parse(input.payload_json)) !== input.payload_json) throw new Error(); }
  catch { reject('INCOMPATIBLE_SCHEMA', 'Maintenance payload must be canonical JSON.'); }
  return copy(input);
}

function fact(operation, phase, preflight, reason, detail) {
  return Object.freeze({ schema_version: 1, kind: 'operation_fact', action: operation.action, phase,
    preflight: preflight === null ? null : copy(preflight), journal_ref: copy(operation.journal_ref),
    reason_code: reason, detail: String(detail || '') });
}

// Adapter over the already-owned project Supervisor admission. It owns lifecycle
// ordering and operation correlation only; it does not own a queue or process.
export function createMaintenanceOwner(options = {}) {
  if (!exact(options, ['preflight', 'journal', 'admission', 'effect'])
      || !options.preflight || typeof options.preflight.check !== 'function'
      || !options.journal || typeof options.journal.append !== 'function'
      || !options.admission || typeof options.admission.admit !== 'function'
      || !options.effect || typeof options.effect.run !== 'function')
    throw new TypeError('Explicit preflight, journal, admission and effect seams are required.');
  const pending = new Map();
  const execute = raw => {
    const operation = validateOperation(raw);
    const fingerprint = canonical(operation);
    const previous = pending.get(operation.operation_id);
    if (previous) {
      if (previous.fingerprint !== fingerprint) return Promise.reject(new ContractError('BINDING_CONFLICT', 'Operation id is already bound to another request.'));
      return previous.promise;
    }
    const promise = (async () => {
      let lease = null;
      let lastJournal = null;
      try {
        const checked = copy(await options.preflight.check(copy(operation)));
        if (!exact(checked, ['state', 'observed_at', 'valid_until', 'reason_code'])
            || !['Allowed', 'Blocked'].includes(checked.state)) reject('INCOMPATIBLE_SCHEMA', 'Invalid preflight result.');
        if (checked.state === 'Blocked') {
          lastJournal = await options.journal.append(fact(operation, 'Preflight', checked, 'PREFLIGHT_BLOCKED', 'Preflight rejected the operation.'));
          return receipt(operation, 'Failed', { code: 'PREFLIGHT_BLOCKED' }, lastJournal ?? operation.journal_ref);
        }
        lastJournal = await options.journal.append(fact(operation, 'Preflight', checked, 'PREFLIGHT_ALLOWED', 'Preflight allowed the operation.'));
        lease = await options.admission.admit(copy(operation));
        if (!lease || typeof lease.beginStage !== 'function' || typeof lease.settle !== 'function') reject('INCOMPATIBLE_SCHEMA', 'Admission lease is incomplete.');
        let stage;
        try {
          stage = lease.beginStage({ stage_id: `${operation.action}.side_effect`, remaining_ms: Math.max(1, Math.ceil(operation.deadline - performance.now())), journal_ref: copy(operation.journal_ref) });
          if (!stage || typeof stage.complete !== 'function') reject('AUTHORITY_RETIRING', 'Stage permit was not granted.');
        } catch (error) {
          await options.journal.append(fact(operation, 'Failed', checked, 'OPERATION_FAILED', error?.message || String(error)));
          throw error;
        }
        lastJournal = await options.journal.append(fact(operation, 'Running', { ...checked, state: 'Allowed' }, 'JOURNAL_STAGE_CHANGED', 'Side effect stage granted.'));
        let outcome;
        try { outcome = await options.effect.run({ operation: copy(operation), permit: stage, journal_ref: copy(operation.journal_ref) }); }
        catch (error) {
          lastJournal = await options.journal.append(fact(operation, 'Failed', checked, 'OPERATION_FAILED', error?.message || String(error)));
          const failure = receipt(operation, 'Failed', { code: 'OPERATION_FAILED', error: error?.message || String(error) }, lastJournal ?? operation.journal_ref);
          stage.complete();
          await lease.settle(failure);
          throw error;
        }
        if (!outcome || !['Completed', 'Failed', 'Unknown'].includes(outcome.outcome)) reject('INCOMPATIBLE_SCHEMA', 'Side effect outcome is invalid.');
        if (outcome.outcome === 'Unknown') return receipt(operation, 'Failed', { code: 'SETTLEMENT_UNCONFIRMED' }, lastJournal ?? operation.journal_ref, false);
        stage.complete();
        lastJournal = await options.journal.append(fact(operation, outcome.outcome === 'Completed' ? 'Completed' : 'Failed', checked,
          outcome.outcome === 'Completed' ? 'OPERATION_COMPLETED' : 'OPERATION_FAILED', outcome.detail || ''));
        const result = receipt(operation, outcome.outcome, outcome.result ?? {}, lastJournal ?? operation.journal_ref);
        await lease.settle(result);
        return result;
      } catch (error) {
        if (error instanceof ContractError) throw error;
        throw error;
      }
    })().finally(() => pending.delete(operation.operation_id));
    pending.set(operation.operation_id, { fingerprint, promise });
    return promise;
  };
  return Object.freeze({ execute, get resources() { return Object.freeze({ pending: pending.size }); } });
}

function receipt(operation, outcome, result, journalRef, settle = true) {
  return Object.freeze({ project_identity: operation.project_identity, binding: copy(operation.binding), operation_id: operation.operation_id,
    challenge: operation.challenge, outcome, result_json: canonical(result), journal_ref: copy(journalRef), settlement: settle ? 'Settled' : 'Unknown' });
}
