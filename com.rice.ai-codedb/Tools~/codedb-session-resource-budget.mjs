import { equal } from './codedb-session-contract.mjs';

export const POLICY_KEYS = Object.freeze(['maxAuthentications', 'maxEditorSessions', 'maxMcpSessions', 'maxViewers',
  'maxReads', 'maxSubscriptions', 'maxSnapshotWaits', 'maxClientInflight', 'maxProjectInflight',
  'maxActiveQueries', 'maxQueuedQueries', 'maxActiveObservations', 'maxQueuedObservations',
  'maxActiveMutations', 'maxQueuedMutations', 'maxWaitersPerOperation', 'maxTotalWorkWaiters',
  'maxRetainedOperations', 'maxRetainedBytes', 'maxRequestBytes', 'maxResultBytes', 'maxOperationKeyBytes',
  'maxRequestMs', 'drainMs', 'recoveryWindowMs', 'maxAtomicStageRemainingMs']);
export const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export function validatePolicy(policy) {
  if (!exact(policy, POLICY_KEYS) || !POLICY_KEYS.every(k => Number.isSafeInteger(policy[k]) && policy[k] > 0)
      || ['maxRequestMs', 'drainMs', 'recoveryWindowMs', 'maxAtomicStageRemainingMs'].some(k => policy[k] > 2147483647)
      || policy.recoveryWindowMs >= policy.drainMs || policy.maxAtomicStageRemainingMs > policy.drainMs
      || policy.maxClientInflight > policy.maxProjectInflight || policy.maxWaitersPerOperation > policy.maxTotalWorkWaiters
      || policy.maxActiveMutations !== 1 || policy.maxActiveObservations !== 1
      || policy.maxRequestBytes > 65536 || policy.maxResultBytes > 65536 || policy.maxOperationKeyBytes > policy.maxRequestBytes
      || policy.maxRetainedBytes < policy.maxRequestBytes + policy.maxResultBytes
      || ['maxActiveQueries', 'maxQueuedQueries', 'maxQueuedObservations', 'maxQueuedMutations'].some(k => policy[k] > policy.maxProjectInflight))
    throw new TypeError('Complete, finite and coherent trusted D0 policy required.');
  return Object.freeze({ ...policy });
}
const caps = Object.freeze({ authentications: 'maxAuthentications', editorSessions: 'maxEditorSessions', mcpSessions: 'maxMcpSessions',
  viewers: 'maxViewers', reads: 'maxReads', subscriptions: 'maxSubscriptions', snapshotWaits: 'maxSnapshotWaits',
  projectInflight: 'maxProjectInflight', activeQueries: 'maxActiveQueries', queuedQueries: 'maxQueuedQueries',
  activeObservations: 'maxActiveObservations', queuedObservations: 'maxQueuedObservations', activeMutations: 'maxActiveMutations',
  queuedMutations: 'maxQueuedMutations', workWaiters: 'maxTotalWorkWaiters', retainedOperations: 'maxRetainedOperations', retainedBytes: 'maxRetainedBytes' });
const budgets = new WeakMap(), branded = new WeakSet();
export const existingBudget = authority => budgets.get(authority) ?? null;
// The authority lifetime is the retention boundary. Closing an adapter cannot
// reset this ledger, its policy or its unique manager claim.
export function projectBudget(authority, policy) {
  const checked = validatePolicy(policy), previous = budgets.get(authority);
  if (previous) { if (!equal(previous.policy, checked)) throw new TypeError('Owner policy cannot change.'); return previous; }
  const ledger = new ResourceBudget(authority, checked); budgets.set(authority, ledger); return ledger;
}
export function requireBudget(ledger, authority) {
  if (!branded.has(ledger) || ledger.authority !== authority || budgets.get(authority) !== ledger)
    throw new TypeError('Current authority shared ledger required.');
  return ledger;
}
class ResourceBudget {
  #counts = Object.fromEntries(Object.keys(caps).map(k => [k, 0])); #clients = new Map(); #operations = new Map(); #manager = false;
  #version = 0; #waiter = null;
  constructor(authority, policy) { this.authority = authority; this.policy = policy; branded.add(this); Object.freeze(this); }
  claimManager() { if (this.#manager) throw new TypeError('D0 manager already claimed for this owner.'); this.#manager = true; }
  get version() { return this.#version; }
  wait(after) {
    if (after !== this.#version) return Promise.resolve(this.#version);
    if (this.#waiter) throw new TypeError('One manager ledger wait permitted.');
    return new Promise(resolve => { this.#waiter = resolve; });
  }
  #changed() { this.#version++; const resolve = this.#waiter; this.#waiter = null; resolve?.(this.#version); }
  get usage() { return Object.freeze({ ...this.#counts, clientInflight: [...this.#clients.values()], operationWaiters: [...this.#operations.values()], managerClaimed: this.#manager }); }
  reserve(amounts, { client = null, operation = null } = {}) {
    if (!amounts || typeof amounts !== 'object' || Object.entries(amounts).some(([k, n]) => !Object.hasOwn(caps, k) || !Number.isSafeInteger(n) || n < 0))
      throw new TypeError('Finite named resource reservation required.');
    if (Object.entries(amounts).some(([k, n]) => this.#counts[k] + n > this.policy[caps[k]])
        || client && (this.#clients.get(client) ?? 0) >= this.policy.maxClientInflight
        || operation && (this.#operations.get(operation) ?? 0) >= this.policy.maxWaitersPerOperation) return null;
    for (const [k, n] of Object.entries(amounts)) this.#counts[k] += n;
    if (client) this.#clients.set(client, (this.#clients.get(client) ?? 0) + 1);
    if (operation) this.#operations.set(operation, (this.#operations.get(operation) ?? 0) + 1);
    this.#changed();
    let released = false;
    return Object.freeze({ release: () => {
      if (released) return; released = true;
      for (const [k, n] of Object.entries(amounts)) this.#counts[k] -= n;
      for (const [map, key] of [[this.#clients, client], [this.#operations, operation]]) if (key) {
        const n = map.get(key) - 1; if (n) map.set(key, n); else map.delete(key);
      }
      this.#changed();
    } });
  }
}
