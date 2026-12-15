// Trusted backend bridge: the original Provider owner supplies Coordinator
// facts; this module only publishes those facts through the existing source
// producer. It never starts, polls, reconnects or creates a second producer.
import { performance } from 'node:perf_hooks';
import { setTimeout as wait } from 'node:timers/promises';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { createSessionSourceProducer } from './codedb-session-source-producer.mjs';
import { canonical, parseDocument, validateDefinition, ContractError } from './codedb-session-contract.mjs';
import { exact } from './codedb-session-resource-budget.mjs';

const fail = code => { throw new ContractError(code, code); };
const copy = value => structuredClone(value);
const control = input => {
  if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline)
      || input.deadline <= performance.now() || input.deadline - performance.now() > 2147483647
      || !(input.signal instanceof AbortSignal) || input.signal.aborted) fail('STALE_OPERATION');
  return Object.freeze({ deadline: input.deadline, signal: input.signal });
};
const validEvent = event => {
  if (!exact(event, ['version', 'observed_at', 'content']) || !Number.isSafeInteger(event.version) || event.version < 1
      || typeof event.observed_at !== 'string') throw new TypeError('Exact Coordinator owner event required.');
  validateDefinition(event.observed_at, 'snapshot-wire', 'time');
  const content = parseDocument(Buffer.from(canonical(event.content)), 'source-content');
  if (content.kind !== 'coordinator_fact') throw new TypeError('Coordinator fact required.');
  return Object.freeze({ version: event.version, observed_at: event.observed_at, content });
};

export async function createCoordinatorSourceBridge(options, input, publicationMs = 1500) {
  if (!exact(options, ['authority', 'owner', 'admission', 'transport'])
      || !(options.authority instanceof SessionAuthority) || !options.owner
      || typeof options.owner.observeCoordinator !== 'function'
      || !Number.isSafeInteger(publicationMs) || publicationMs < 1 || publicationMs > 2147483647)
    throw new TypeError('Trusted Coordinator owner and original authority required.');
  const request = control(input), { authority, owner } = options;
  const admission = copy(options.admission);
  if (admission.source_kind !== 'coordinator' || admission.operation_id !== null || admission.state !== 'Admitted')
    fail('BINDING_CONFLICT');
  const producer = await createSessionSourceProducer({ authority, admission, transport: options.transport }, request);
  let closed = false, observing = true, inflight = null, pending = null, failure = null;
  let lastVersion = 0, firstRef = null, lastRef = null, deliveredVersion = 0;
  let detach;
  const stopObservation = () => {
    if (!observing) return;
    observing = false;
    try { detach?.close?.(); } catch (error) { failure ??= error; }
    detach = null;
  };
  const close = () => {
    if (closed) return Object.freeze({ status: 'Closed' });
    closed = true; pending = null;
    request.signal.removeEventListener('abort', close);
    stopObservation(); producer.close();
    return Object.freeze({ status: 'Closed' });
  };
  const publishNext = () => {
    if (closed || failure || inflight || !pending) return;
    const { event, publication } = pending; pending = null;
    if (event.version <= deliveredVersion) return queueMicrotask(publishNext);
    inflight = (async () => {
      while (!closed) {
        if (publication.signal.aborted || performance.now() >= publication.deadline)
          fail('STALE_OPERATION');
        try {
          const ref = await producer.publish({ content: event.content, observed_at: event.observed_at }, publication);
          deliveredVersion = event.version;
          firstRef ??= ref;
          lastRef = ref;
          return;
        } catch (error) {
          // The authority can reject before a commit when its writer is busy.
          // Keep the original observation and deadline, coalescing newer facts.
          if (error?.code !== 'BUSY') throw error;
          if (firstRef && pending) return;
          await wait(Math.min(10, Math.max(1, Math.ceil(publication.deadline - performance.now()))),
            undefined, { signal: publication.signal });
        }
      }
    })()
      .catch(error => {
        if (!closed) { failure ??= error; close(); }
      })
      .finally(() => { inflight = null; if (pending && !closed && !failure) queueMicrotask(publishNext); });
  };
  const observe = raw => {
    if (closed || failure) return;
    let event;
    try { event = validEvent(raw); }
    catch (error) { failure ??= error; close(); return; }
    if (event.version <= lastVersion) return;
    // Startup uses its original cutoff. Later observations have their own
    // fixed publication cutoff and remain under the same owner signal.
    const publication = lastVersion === 0 ? request
      : Object.freeze({ deadline: performance.now() + publicationMs, signal: request.signal });
    lastVersion = event.version; pending = { event, publication }; publishNext();
  };
  request.signal.addEventListener('abort', close, { once: true });
  try {
    if (request.signal.aborted) fail('STALE_OPERATION');
    const subscription = owner.observeCoordinator(observe);
    if (typeof subscription?.close !== 'function') throw new TypeError('Coordinator observer close handle required.');
    if (!observing) subscription.close(); else detach = subscription;
    if (lastVersion === 0 && !failure) fail('CAPABILITY_UNAVAILABLE');
  } catch (error) { failure ??= error; close(); }
  // A synchronous replay is part of the Provider observer contract. Retain the
  // bridge and its actual settlement even if its first publication fails.
  if (inflight) await inflight;
  return Object.freeze({ close, get quiesced() {
    return (async () => {
      while (inflight) await inflight;
      return producer.quiesced;
    })();
  }, get registration() { return producer.registration; }, get firstRef() { return firstRef; },
  get lastRef() { return lastRef; }, get resources() {
    return Object.freeze({ closed, observing, lastVersion, deliveredVersion, pending: Number(pending !== null),
      failure: failure ? Object.freeze({ code: failure.code ?? 'CAPABILITY_UNAVAILABLE' }) : null,
      settlement: producer.resources.settlement, source_revision: producer.resources.sourceRevision });
  } });
}
