// One held controlled service, one retirement dispatch. No launch, process
// discovery, business ledger or inference of quiescence from pipe/exit events.
import crypto from 'node:crypto';
import { canonical, equal, validateBinding, validateDefinition, ContractError } from './codedb-session-contract.mjs';
import { validateDeadlineProof } from './codedb-session-lifecycle.mjs';

const keys = ['project_identity', 'binding', 'provider_identity', 'host_source_id'];
const inputKeys = ['project_identity', 'binding', 'drain_id', 'deadline', 'challenge', 'unsettled_ids'];
const exact = (v, names) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === names.length && names.every(k => {
    const d = Object.getOwnPropertyDescriptor(v, k); return d && Object.hasOwn(d, 'value') && d.enumerable;
  });
const hex = (v, size) => typeof v === 'string' && new RegExp('^[0-9a-f]{' + size + '}$', 'u').test(v) && v.length === size;
const reject = code => { throw new ContractError(code, code); };
const copy = v => {
  const c = structuredClone(v);
  const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } };
  freeze(c); return c;
};
export function validateControlledProviderIdentity(identity) {
  if (!exact(identity, ['provider_id', 'version', 'commit', 'executable_sha256'])
      || identity.provider_id !== 'rice/codedb-controlled' || identity.version !== '0.5.0-controlled-v1'
      || !hex(identity.commit, 40) || !hex(identity.executable_sha256, 64))
    throw new TypeError('Explicit controlled artifact identity required; legacy identity is not a fallback.');
  return identity;
}
export function createControlledProviderRetirement(options) {
  if (!exact(options, ['channel', 'context', 'clock', 'read'])
      || !options.channel || typeof options.channel.startRetirement !== 'function'
      || !options.clock || typeof options.clock.check !== 'function' || typeof options.read !== 'function'
      || !exact(options.context, keys) || !/^sha256:[0-9a-f]{64}$/.test(options.context.project_identity)
      || !hex(options.context.host_source_id, 32)) throw new TypeError('Explicit held channel and trusted clock/context required.');
  validateBinding(options.context.binding); validateControlledProviderIdentity(options.context.provider_identity);
  const context = copy(options.context), channel = options.channel, clock = options.clock, read = options.read;
  let captured = null, result = null, dispatched = false, failure = null, state = 'Created', previous = null, frequency = null;
  const fresh = proof => {
    if (!clock.check(proof)) reject('DRAIN_TIMEOUT');
    let r; try { r = read(); } catch { reject('BACKEND_UNAVAILABLE'); }
    if (!exact(r, ['ticks', 'frequency']) || typeof r.ticks !== 'bigint' || typeof r.frequency !== 'bigint'
        || r.ticks < 0n || r.ticks > 9223372036854775807n || r.frequency <= 0n
        || r.frequency.toString() !== proof.frequency || previous !== null && r.ticks < previous
        || frequency !== null && r.frequency !== frequency) reject('BACKEND_UNAVAILABLE');
    previous = r.ticks; frequency = r.frequency;
    if (r.ticks >= BigInt(proof.deadline_ticks) - 1n) reject('DRAIN_TIMEOUT');
    return r.ticks;
  };
  const stop = input => {
    // Capture one local invocation before async work. A repeated invocation can
    // only share the original promise, with the original unforgeable challenge.
    if (!exact(input, inputKeys) || input.project_identity !== context.project_identity
        || !equal(input.binding, context.binding) || !hex(input.drain_id, 32)
        || !exact(input.challenge, []) || !Object.isFrozen(input.challenge)
        || !Array.isArray(input.unsettled_ids) || input.unsettled_ids.length > 256
        || !input.unsettled_ids.every(v => hex(v, 32)) || new Set(input.unsettled_ids).size !== input.unsettled_ids.length)
      reject('BINDING_CONFLICT');
    validateDeadlineProof(input.deadline);
    const identity = copy({ project_identity: input.project_identity, binding: input.binding,
      drain_id: input.drain_id, deadline: input.deadline, unsettled_ids: input.unsettled_ids });
    if (captured) {
      if (captured.challenge !== input.challenge || !equal(captured.identity, identity)) reject('BINDING_CONFLICT');
      return result;
    }
    captured = { challenge: input.challenge, identity };
    const wireInput = copy({ retirement_id: input.drain_id, challenge_nonce: crypto.randomBytes(32).toString('hex'),
      deadline_proof: identity.deadline });
    const expected = { lifecycle_contract: 'codedb-service-lifecycle-v1', ...context, ...wireInput };
    result = (async () => {
      try {
        const begun = fresh(identity.deadline); state = 'Dispatched'; dispatched = true;
        const response = await channel.startRetirement(wireInput);
        const now = fresh(identity.deadline);
        if (!exact(response, ['jsonrpc', 'id', 'result']) || response.jsonrpc !== '2.0'
            || response.id !== 'lifecycle.retire.' + wireInput.retirement_id
            || Buffer.byteLength(canonical(response)) > 8192) reject('STOP_UNCONFIRMED');
        const receipt = response.result;
        if (!exact(receipt, [...Object.keys(expected), 'terminal', 'conditions', 'service_quiesced', 'journal_refs', 'completed_ticks'])
            || !Object.keys(expected).every(k => equal(receipt[k], expected[k]))
            || receipt.terminal !== 'Quiesced'
            || !exact(receipt.conditions, ['admission_closed', 'business_settled', 'background_settled', 'writers_settled'])
            || !Object.values(receipt.conditions).every(v => v === true)
            || receipt.service_quiesced !== true || !Array.isArray(receipt.journal_refs) || receipt.journal_refs.length !== 0
            || typeof receipt.completed_ticks !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(receipt.completed_ticks)
            || BigInt(receipt.completed_ticks) < begun || BigInt(receipt.completed_ticks) > now
            || BigInt(receipt.completed_ticks) >= BigInt(identity.deadline.deadline_ticks) - 1n)
          reject('STOP_UNCONFIRMED');
        for (const ref of receipt.journal_refs) validateDefinition(ref, 'publication-state', 'record_ref');
        fresh(identity.deadline); state = 'ReceiptVerified';
        // This is a verified remote resource declaration. Port quiescence,
        // publication commit, input close and process exit stay with their owners.
        return Object.freeze({ project_identity: context.project_identity, binding: context.binding,
          drain_id: identity.drain_id, challenge: captured.challenge, service_quiesced: true,
          journal_refs: copy(receipt.journal_refs) });
      } catch (e) { state = 'Unconfirmed'; failure = e.code ?? 'STOP_UNCONFIRMED'; throw e; }
    })();
    result.catch(() => {}); return result;
  };
  return Object.freeze({ stop, get resources() { return Object.freeze({ state, dispatched, failure }); } });
}
