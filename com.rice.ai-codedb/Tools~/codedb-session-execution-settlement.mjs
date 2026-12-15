// Trusted in-process execution accounting. No wire receipt, queue, polling,
// cancellation authority or service-quiescence claim is created here.
import { AsyncLocalStorage } from 'node:async_hooks';

const executions = new AsyncLocalStorage();

// Independent background expiry is not a child of the request that armed it.
export const outsideExecution = callback => executions.run(undefined, callback);

// Invoke at the original operation, before exposing its public result. A
// resolving promise proves that exact operation ended; rejection means unknown.
// Ordinary failed work that actually ended must normalize its rejection first.
export function retainOriginalExecution(original) {
  const scope = executions.getStore();
  if (!scope) return;
  if (scope.done) throw new Error('Original execution registered after settlement.');
  scope.pending++;
  Promise.resolve(original).then(() => scope.release(false), () => scope.release(true));
}

export function captureExecution(callback) {
  if (typeof callback !== 'function') throw new TypeError('Trusted execution callback required.');
  let resolve;
  const settled = new Promise(r => { resolve = r; });
  const scope = { pending: 1, unknown: false, done: false, release(unknown) {
    this.unknown ||= unknown;
    if (--this.pending === 0) {
      this.done = true;
      resolve(Object.freeze({ status: this.unknown ? 'Unconfirmed' : 'Settled' }));
    }
  } };
  const result = Promise.resolve().then(() => executions.run(scope, callback));
  result.then(() => scope.release(false), () => scope.release(false));
  return Object.freeze({ result, settled });
}
