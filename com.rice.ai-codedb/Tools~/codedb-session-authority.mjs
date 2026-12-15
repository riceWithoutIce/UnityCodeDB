import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { exact } from './codedb-session-resource-budget.mjs';
import { retainOriginalExecution, outsideExecution } from './codedb-session-execution-settlement.mjs';
import { consumeStartupAdmission, recheckStartupAdmission } from './codedb-session-startup-admission.mjs';
import { captureOriginalSupervisorManifest, finishOriginalAuthorityRelease } from './codedb-session-supervisor-manifest.mjs';
import { startupPhaseObserver } from './codedb-session-startup-diagnostics.mjs';
import { validateSessionEvent, validateDeadlineProof, lifecycleClockError } from './codedb-session-lifecycle.mjs';
import { locateProject, assertNoReparse, validateBinding, validateDefinition, parseDocument, canonical, equal,
  reject, ContractError } from './codedb-session-contract.mjs';

const id = () => crypto.randomBytes(16).toString('hex');
const workerUrl = new URL('./codedb-session-publication-worker.mjs', import.meta.url);
const defaultWorkerFactory = (url, options) => new Worker(url, options);
// Trusted composition selects this local module. No request, clock binding or
// fallback reader may select/construct the worker's independent capability.
const clockModuleUrl = value => {
  if (!(typeof value === 'string' || value instanceof URL)
      || typeof value === 'string' && (value.length > 4096 || /[\x00-\x20\x7f]/.test(value)))
    throw new TypeError('Trusted absolute lifecycle clock module file URL required.');
  let url;
  try { url = new URL(value instanceof URL ? value.href : value); }
  catch { throw new TypeError('Trusted absolute lifecycle clock module file URL required.'); }
  if (url.protocol !== 'file:' || url.hostname || url.search || url.hash || !path.isAbsolute(fileURLToPath(url)))
    throw new TypeError('Trusted absolute lifecycle clock module file URL required.');
  return url.href;
};

// Control API, not a transport/authentication endpoint. A bootstrap adapter must
// supply verified execution/transport receipts. A UUID or boolean is not a receipt.
// Current Manager/MCP do not call this module until the unified cutover.
export class SessionAuthority {
  #worker; #pending = null; #poisoned = false; #uncertain = false; #reserved = false; #closed = false; #flag;
  #disposeTask = null; #restartCapture = false;
  #lock; #record; #bytes = null; #snapshot = null; #revision = 0; #adapter; #binding; #location;
  #expiryTimer = null; #expiryDeadline = null; #expiryDue = false;
  #snapshotRevision = null; #observation = null; #viewVersion = 0; #ownerInvalid = false;
  #backendState = null;
  #lifecycleClock = null;
  #publicationDrain = null;
  #sessionGate = false; #controlWaiter = null;
  #originalWriters = new Set();
  static async create({ projectRoot, binding, bootstrap, lifecycleClock = null, lifecycleClockModule = null, workerFactory = defaultWorkerFactory,
    startupAdmission = null }, observePhase = null) {
    const phase = startupPhaseObserver(observePhase);
    validateBinding(binding);
    if (!bootstrap || !['verifyExecution', 'verifyProducer', 'verifyRetirement'].every(k => typeof bootstrap[k] === 'function'))
      reject('BINDING_CONFLICT', 'Verified bootstrap and transport adapters required.');
    const authority = new SessionAuthority();
    if (lifecycleClock !== null && (!lifecycleClock || typeof lifecycleClock.check !== 'function'
        || typeof lifecycleClock.remainingMs !== 'function' || typeof lifecycleClock.pair !== 'function'
        || !lifecycleClock.binding)) throw new TypeError('Explicit trusted lifecycle clock capability required.');
    if (typeof workerFactory !== 'function') throw new TypeError('Trusted publication worker factory required.');
    if (lifecycleClock !== null) {
      if (!exact(lifecycleClock.binding, ['clock_contract', 'domain_id', 'frequency']))
        throw new TypeError('Exact lifecycle clock binding required.');
      validateDeadlineProof({ ...lifecycleClock.binding, deadline_ticks: '2' });
    }
    const moduleUrl = lifecycleClockModule === null ? null : clockModuleUrl(lifecycleClockModule);
    if (moduleUrl !== null && lifecycleClock === null
        || lifecycleClock !== null && moduleUrl === null && workerFactory === defaultWorkerFactory)
      throw new TypeError('Default publication worker requires the paired trusted clock and module.');
    authority.#lifecycleClock = lifecycleClock;
    authority.#location = locateProject(projectRoot); authority.#binding = structuredClone(binding); authority.#adapter = bootstrap;
    const root = authority.#location.authority_root;
    const startupLease = startupAdmission === null ? null
      : await consumeStartupAdmission(startupAdmission, authority.#location, authority.#binding);
    // This initial entry is deliberately fresh-only. Contract directories (even
    // apparently business-only ones) require the later reviewed inventory receipt;
    // silently ignoring them could create a second authority beside an old owner.
    if (startupLease === null && fs.existsSync(authority.#location.control_root)) {
      const control = fs.opendirSync(authority.#location.control_root, { bufferSize: 3 });
      try {
        let entry;
        while ((entry = control.readSync()) !== null) if (entry.name !== 'supervisor' || !entry.isDirectory())
          reject('BINDING_CONFLICT', 'Existing control material requires explicit migration admission.');
      } finally { control.closeSync(); }
    }
    phase('AUTHORITY_FILES_PREPARE');
    fs.mkdirSync(root, { recursive: true }); assertNoReparse(projectRoot, root);
    // Fresh-only bootstrap. Old or mixed state is evidence for the later explicit
    // migration gate. No scanning contract roots, stale-lock reclaim or recovery.
    const directory = fs.opendirSync(root, { bufferSize: 3 });
    try { if (directory.readSync() !== null) reject('BINDING_CONFLICT', 'Authority root requires explicit migration/exit evidence.'); }
    finally { directory.closeSync(); }
    const nonce = id();
    const record = { schema_version: 1, kind: 'codedb_owner_record', project_identity: authority.#location.project_identity,
      binding: authority.#binding, lock_nonce: nonce };
    const recordBytes = Buffer.from(canonical(record));
    const lockPath = path.join(root, 'supervisor.lock');
    let lock;
    try { lock = fs.openSync(lockPath, 'wx', 0o600); }
    catch (e) { if (e.code === 'EEXIST') reject('BINDING_CONFLICT', 'Project authority already owned.'); throw e; }
    authority.#lock = lock; authority.#record = recordBytes;
    try {
      if (startupLease !== null) recheckStartupAdmission(startupLease, authority.#location, authority.#binding, fs.fstatSync(lock, { bigint: true }));
      fs.writeFileSync(lock, recordBytes); fs.fsyncSync(lock);
      fs.writeFileSync(path.join(root, 'owner-record.json'), recordBytes, { flag: 'wx', mode: 0o600 });
      // Owner record is not a publication success credential.
      const ownerFd = fs.openSync(path.join(root, 'owner-record.json'), 'r+');
      try { fs.fsyncSync(ownerFd); } finally { fs.closeSync(ownerFd); }
      const stat = fs.fstatSync(lock);
      const buffer = new SharedArrayBuffer(4); authority.#flag = new Int32Array(buffer); Atomics.store(authority.#flag, 0, 1);
      phase('AUTHORITY_FILES_PREPARED'); phase('PUBLICATION_WORKER_START');
      authority.#worker = workerFactory(workerUrl, { workerData: { location: authority.#location, binding: authority.#binding,
        ownerBytes: recordBytes, lockIdentity: { dev: stat.dev, ino: stat.ino }, active: buffer,
        lifecycleClockBinding: lifecycleClock === null ? null : structuredClone(lifecycleClock.binding),
        ...(moduleUrl === null ? {} : { lifecycleClockModule: moduleUrl }) } });
      authority.#worker.on('message', message => authority.#complete(message));
      authority.#worker.on('error', error => authority.#fail(error));
      authority.#worker.on('exit', code => {
        // Only an actual worker exit (or its exact reply), never an error
        // notification or public timeout, proves original writer execution ended.
        for (const finish of authority.#originalWriters) finish();
        authority.#originalWriters.clear();
        if (!authority.#closed && (code !== 0 || authority.#pending)) authority.#fail(new Error('Publication worker exited.'));
      });
      await authority.#transaction('initialize', null);
      phase('PUBLICATION_WORKER_READY');
      return authority;
    } catch (error) {
      // Preserve ownership evidence on failed/ambiguous startup; never reclaim it.
      if (authority.#worker) await authority.#worker.terminate();
      fs.closeSync(lock); authority.#closed = true;
      throw error;
    }
  }

  get location() { return this.#location; }
  get binding() { return structuredClone(this.#binding); }
  get commitRevision() { return this.#revision; }
  get snapshotRevision() { return this.#snapshotRevision; }
  get backendState() { return this.#backendState; }
  get lifecycleClock() { return this.#lifecycleClock; }
  get unavailable() { return this.#poisoned || this.#uncertain || this.#closed; }
  // One trusted host port. Only native Promise resolution runs at publication;
  // the host cannot inject a blocking notification/send callback into this loop.
  openSnapshotObservation() {
    if (this.#observation) reject('BUSY', 'Snapshot observation port already claimed.');
    const state = { closed: false, waiter: null }; this.#observation = state;
    const metadata = () => {
      const code = this.#ownerInvalid ? 'OWNER_EPOCH_INVALIDATED'
        : this.unavailable || Atomics.load(this.#flag, 0) !== 1 ? 'BACKEND_UNAVAILABLE'
          : !this.#snapshot ? 'SNAPSHOT_UNAVAILABLE' : null;
      return { version: this.#viewVersion, snapshot_revision: this.#snapshotRevision,
        byte_length: this.#snapshot?.byteLength ?? 0, code };
    };
    return Object.freeze({
      metadata: () => { if (state.closed) reject('BACKEND_UNAVAILABLE', 'Observation port closed.'); return metadata(); },
      capture: maximum => {
        if (state.closed) reject('BACKEND_UNAVAILABLE', 'Observation port closed.');
        const view = metadata();
        if (!view.code && view.byte_length > maximum) view.code = 'RESPONSE_TOO_LARGE';
        return { ...view, bytes: view.code ? null : Buffer.from(this.#snapshot) };
      },
      wait: afterVersion => {
        if (state.closed) return Promise.resolve(null);
        if (state.waiter) reject('BUSY', 'One observation wait permitted.');
        if (afterVersion !== this.#viewVersion) return Promise.resolve(metadata());
        return new Promise(resolve => { state.waiter = resolve; });
      },
      close: () => {
        if (state.closed) return;
        state.closed = true; const resolve = state.waiter; state.waiter = null;
        this.#observation = null; resolve?.(null);
      }
    });
  }
  #notifySnapshot() {
    this.#viewVersion++;
    const state = this.#observation, resolve = state?.waiter;
    if (resolve) { state.waiter = null; resolve({ version: this.#viewVersion }); }
  }
  #wakeControl() { const resolve = this.#controlWaiter; this.#controlWaiter = null; resolve?.(); }
  #waitControl() { return new Promise(resolve => { this.#controlWaiter = resolve; }); }
  readSnapshotBytes() {
    this.#usable();
    if (!this.#snapshot) reject('SNAPSHOT_UNAVAILABLE', 'No snapshot has been published.');
    return Buffer.from(this.#snapshot);
  }
  // Internal diagnostic/control read. Fast snapshot read above never touches disk.
  readPublicationBytes() { this.#usable(); return this.#bytes && Buffer.from(this.#bytes); }
  #usable() {
    if (this.#closed || this.#poisoned || this.#uncertain || Atomics.load(this.#flag, 0) !== 1) reject('BACKEND_UNAVAILABLE', 'Authority is unavailable.');
  }
  #fail(error) {
    this.#poisoned = true; if (this.#flag) Atomics.store(this.#flag, 0, 0);
    this.#notifySnapshot();
    clearTimeout(this.#expiryTimer);
    if (this.#pending) { clearTimeout(this.#pending.timer); this.#pending.reject(new ContractError('BACKEND_UNAVAILABLE', error.message)); this.#pending = null; }
    this.#wakeControl();
  }
  #complete(message) {
    if (message.notice === 'indeterminate') { this.#uncertain = true; this.#notifySnapshot(); return; }
    const pending = this.#pending;
    // #fail may have rejected/cleared the public pending request already.
    // Authority is fenced then, so no replacement writer can be admitted.
    for (const finish of this.#originalWriters) finish();
    this.#originalWriters.clear();
    if (!pending) return;
    this.#pending = null; clearTimeout(pending.timer);
    this.#wakeControl();
    if (pending.expired || performance.now() >= pending.deadline || this.#poisoned) {
      this.#poisoned = true; Atomics.store(this.#flag, 0, 0);
      this.#notifySnapshot();
      pending.reject(new ContractError('BACKEND_UNAVAILABLE', 'Late publication result discarded.')); return;
    }
    if (message.error) {
      if (message.poisoned) { this.#poisoned = true; Atomics.store(this.#flag, 0, 0); this.#notifySnapshot(); }
      const error = new ContractError(message.error.code, message.error.message);
      if (['CLOCK_PROOF_INVALID', 'CLOCK_BINDING_MISMATCH', 'CLOCK_UNAVAILABLE', 'DRAIN_TIMEOUT'].includes(message.error.internal_reason))
        error.internal_reason = message.error.internal_reason;
      pending.reject(error); return;
    }
    if (Atomics.load(this.#flag, 0) !== 1) {
      this.#poisoned = true;
      this.#notifySnapshot();
      pending.reject(new ContractError('OWNER_EPOCH_INVALIDATED', 'Owner was invalidated before publication acknowledgement.')); return;
    }
    const changed = this.#uncertain || this.#snapshotRevision !== message.snapshot_revision;
    // Disk bytes and a worker acknowledgement are not independent online success
    // credentials. Keep every observation gate closed during this synchronous install.
    const previous = [this.#bytes, this.#snapshot, this.#revision, this.#snapshotRevision,
      this.#backendState, this.#publicationDrain];
    this.#uncertain = true;
    try {
      this.#checkPublication(pending.proofs);
      this.#bytes = message.publication; this.#snapshot = message.snapshot; this.#revision = message.revision;
      this.#snapshotRevision = message.snapshot_revision; this.#backendState = message.backend_state;
      this.#publicationDrain = pending.nextDrain;
      this.#checkPublication(pending.proofs);
      if (performance.now() >= pending.deadline || Atomics.load(this.#flag, 0) !== 1)
        reject('BACKEND_UNAVAILABLE', 'Publication acceptance expired or owner was invalidated.');
    } catch (error) {
      // No callback/await exposes the temporary install. Preserve last accepted
      // metadata for diagnostics, while closing reads rather than serving that cache.
      [this.#bytes, this.#snapshot, this.#revision, this.#snapshotRevision,
        this.#backendState, this.#publicationDrain] = previous;
      this.#fail(error); pending.reject(error); return;
    }
    this.#uncertain = false;
    this.#expiryDeadline = message.next_deadline; this.#expiryDue = false; this.#armExpiry();
    if (changed) this.#notifySnapshot();
    pending.resolve(message.result);
  }
  #checkPublication(proofs) {
    for (const proof of proofs) {
      if (!this.#lifecycleClock) throw lifecycleClockError('CLOCK_UNAVAILABLE');
      if (!this.#lifecycleClock.check(proof)) {
        const error = new ContractError('AUTHORITY_RETIRING', 'DRAIN_TIMEOUT');
        error.internal_reason = 'DRAIN_TIMEOUT'; throw error;
      }
    }
  }
  #publicationAttempt(action, input) {
    const terminal = ['Stopped', 'Faulted'].includes(this.#backendState);
    const event = action === 'session-control' ? input : null;
    const failure = event?.kind === 'failed'
      || action === 'internal' && input?.kind === 'lifecycle' && input.state === 'Faulted';
    const drainEvent = event && ['editor_drain', 'finalize', 'stopped', 'recover'].includes(event.kind);
    const proofs = terminal || failure ? [] : event?.kind === 'recover'
      ? [event.recovery_deadline, event.drain_deadline]
      : drainEvent ? [event.drain_deadline] : this.#publicationDrain ? [this.#publicationDrain.deadline] : [];
    let nextDrain = this.#publicationDrain;
    if (!terminal && drainEvent) nextDrain = event.kind === 'recover' ? null
      : { id: event.drain_id, deadline: event.drain_deadline, recovery: event.recovery_deadline };
    return { proofs: structuredClone(proofs), nextDrain: structuredClone(nextDrain) };
  }
  #armExpiry() {
    clearTimeout(this.#expiryTimer);
    if (this.#expiryDeadline === null || this.unavailable) return;
    this.#expiryTimer = setTimeout(() => outsideExecution(() => { this.#expiryDue = true; void this.#runExpiry(); }), Math.max(1, this.#expiryDeadline - performance.now()));
    this.#expiryTimer.unref();
  }
  async #runExpiry() {
    if (!this.#expiryDue || this.unavailable) return;
    // Credential verification holds a control slot, not the publication writer.
    // An adapter that never settles must not indefinitely suppress expiry commits.
    if (this.#pending) return; // one coalesced due event, no queue
    this.#expiryDue = false;
    try { await this.#transaction('expire', null); }
    catch (error) { this.#fail(error); } // never keep serving an uncommittable expired Ready
  }
  async #request(work, budget = 1500) {
    this.#usable();
    if (this.#reserved || this.#pending) reject('BUSY', 'One control/publication request is already in flight.');
    if (!Number.isFinite(budget) || budget <= 0) reject('BACKEND_UNAVAILABLE', 'No remaining parent budget.');
    const deadline = performance.now() + Math.min(budget, 1500); this.#reserved = true;
    let timer;
    const workPromise = Promise.resolve().then(() => work(() => Math.max(0, deadline - performance.now())))
      .finally(() => { this.#reserved = false; this.#wakeControl(); if (this.#expiryDue) queueMicrotask(() => outsideExecution(() => void this.#runExpiry())); });
    retainOriginalExecution(workPromise.then(() => undefined, () => undefined));
    try {
      return await Promise.race([
        workPromise,
        new Promise((_, rejectPromise) => { timer = setTimeout(() => {
          if (this.#pending) { this.#pending.expired = true; this.#poisoned = true; Atomics.store(this.#flag, 0, 0); this.#notifySnapshot(); }
          rejectPromise(new ContractError('BACKEND_UNAVAILABLE', 'Control request budget expired.'));
        }, Math.max(1, deadline - performance.now())); })
      ]);
    } finally { clearTimeout(timer); }
  }
  async #transaction(action, input, budget = 1500) {
    this.#usable();
    if (this.#pending) reject('BUSY', 'One publication attempt is already in flight.');
    if (!Number.isFinite(budget) || budget <= 0) reject('BACKEND_UNAVAILABLE', 'No remaining parent budget.');
    const deadline = performance.now() + Math.min(budget, 1500);
    const attempt = this.#publicationAttempt(action, input);
    return new Promise((resolve, rejectPromise) => {
      const pending = { resolve, reject: rejectPromise, deadline, expired: false, ...attempt };
      pending.timer = setTimeout(() => {
        pending.expired = true; this.#poisoned = true; Atomics.store(this.#flag, 0, 0);
        this.#notifySnapshot();
        // Retain pending until original IO settles: no second writer or close/restart.
        rejectPromise(new ContractError('BACKEND_UNAVAILABLE', 'Publication deadline exceeded; original writer fenced.'));
      }, Math.max(1, deadline - performance.now()));
      this.#pending = pending;
      let finish;
      const original = new Promise(resolveOriginal => { finish = resolveOriginal; });
      this.#originalWriters.add(finish); retainOriginalExecution(original);
      try { this.#worker.postMessage({ action, input, deadline, publicationProofs: attempt.proofs }); }
      catch (error) {
        // postMessage threw synchronously: this attempt never reached the worker.
        this.#originalWriters.delete(finish); finish();
        clearTimeout(pending.timer); this.#pending = null; this.#wakeControl(); rejectPromise(error);
      }
    });
  }
  async admit(execution, budget) {
    // Execution evidence is validated by its actual owner adapter, not self-reported
    // fields from a producer. No business side effect permission is granted here.
    return this.#request(async remaining => {
      const captured = structuredClone(execution);
      validateDefinition(captured, 'publication-state', 'admission');
      if (captured.state !== 'Admitted') reject('BINDING_CONFLICT', 'New admission must be Admitted.');
      const receipt = await this.#adapter.verifyExecution({ execution: captured, location: this.#location, binding: this.binding });
      this.#verifyReceipt(receipt, captured);
      return this.#transaction('admit', receipt.admission, remaining());
    }, budget);
  }
  #verifyReceipt(receipt, expected) {
    if (!receipt || receipt.project_identity !== this.#location.project_identity || !equal(receipt.binding, this.#binding) ||
        !receipt.admission || !equal(receipt.admission, expected)) reject('BINDING_CONFLICT', 'Execution receipt is not fully bound.');
  }
  async register(bytes, transport, budget) {
    return this.#request(async remaining => {
      const request = parseDocument(bytes, 'source-wire');
      if (request.kind !== 'codedb_register_producer') reject('INCOMPATIBLE_SCHEMA', 'Registration request required.');
      await this.#authorize(request, transport);
      return this.#transaction('register', request, remaining());
    }, budget);
  }
  async acceptSource(bytes, transport, budget) {
    return this.#request(async remaining => {
      const fact = parseDocument(bytes, 'source-wire');
      if (fact.kind !== 'codedb_source_fact') reject('INCOMPATIBLE_SCHEMA', 'SourceFact required.');
      await this.#authorize(fact, transport);
      return this.#transaction('source', fact, remaining());
    }, budget);
  }
  async #authorize(document, transport) {
    this.#usable();
    // Only a bound receipt from the injected authenticated transport adapter is
    // accepted. It must bind the exact original request bytes' decoded content.
    const receipt = await this.#adapter.verifyProducer({ document, transport, location: this.#location, binding: this.binding });
    if (!receipt || !equal(receipt.document, document) || receipt.project_identity !== this.#location.project_identity ||
        !equal(receipt.binding, this.#binding)) reject('BINDING_CONFLICT', 'Producer transport receipt is not fully bound.');
  }
  async retire(admissionId, evidence, budget) {
    return this.#request(async remaining => {
      const receipt = await this.#adapter.verifyRetirement({ admissionId, evidence, location: this.#location, binding: this.binding });
      if (!receipt || receipt.admission_id !== admissionId || receipt.project_identity !== this.#location.project_identity ||
          !equal(receipt.binding, this.#binding)) reject('BINDING_CONFLICT', 'Verified source exit/retirement receipt required.');
      return this.#transaction('retire', admissionId, remaining());
    }, budget);
  }
  // Trusted host control input, not a wire permission or a new producer stream.
  async applyInternalEvent(event, evidence, budget) {
    return this.#request(async remaining => {
      if (typeof this.#adapter.verifyInternalEvent !== 'function') reject('BINDING_CONFLICT', 'Verified internal-event adapter required.');
      const captured = structuredClone(event);
      const receipt = await this.#adapter.verifyInternalEvent({ event: captured, evidence, location: this.#location, binding: this.binding });
      if (!receipt || receipt.project_identity !== this.#location.project_identity || !equal(receipt.binding, this.#binding) || !equal(receipt.event, captured))
        reject('BINDING_CONFLICT', 'Internal event receipt is not fully bound.');
      return this.#transaction('internal', captured, remaining());
    }, budget);
  }
  // Trusted local D0 control, distinct from SourceFact or a wire permission.
  async applySessionEvent(event, evidence, budget) {
    this.#usable();
    const captured = structuredClone(event);
    validateSessionEvent(captured, this.#location, this.#binding);
    if (this.#sessionGate) reject('BUSY', 'One local session control admission may wait.');
    if (captured.expected_commit_revision !== this.#revision) reject('BINDING_CONFLICT', 'Session control captured another commit.');
    const milliseconds = budget ?? 1500;
    if (!Number.isFinite(milliseconds) || milliseconds <= 0) reject('BACKEND_UNAVAILABLE', 'No local control budget.');
    const deadline = performance.now() + Math.min(milliseconds, 1500);
    this.#sessionGate = true;
    let timer;
    const work = (async () => {
      // One bounded control admission, not a second writer or a retry loop.
      // Existing expiry is allowed to finish; no B request queue is introduced.
      while (this.#pending || this.#reserved) { this.#usable(); await this.#waitControl(); }
      this.#usable();
      return this.#request(async remaining => {
      // Sequence after the already-admitted writer, before authenticating the
      // complete local event. Caller input was current at admission above.
      captured.expected_commit_revision = this.#revision;
      validateSessionEvent(captured, this.#location, this.#binding);
      // A proof does not authenticate itself or carry a caller clock reading.
      // Authentication below binds the complete event. The worker independently
      // checks its own trusted clock before accepting time-qualified success.
      if (typeof this.#adapter.verifySessionEvent !== 'function') reject('BINDING_CONFLICT', 'Verified session control adapter required.');
      const challenge = Object.freeze({});
      const receipt = await this.#adapter.verifySessionEvent({ event: captured, evidence, challenge,
        location: this.#location, binding: this.binding });
      if (!receipt || !equal(Object.keys(receipt).sort(), ['project_identity', 'binding', 'event', 'challenge'].sort())
          || receipt.challenge !== challenge || receipt.project_identity !== this.#location.project_identity
          || !equal(receipt.binding, this.#binding) || !equal(receipt.event, captured))
        reject('BINDING_CONFLICT', 'Session control receipt is not fully bound.');
      while (this.#pending) { this.#usable(); await this.#waitControl(); }
      if (captured.expected_commit_revision !== this.#revision) reject('BINDING_CONFLICT', 'Session verification overlapped another commit.');
      return this.#transaction('session-control', captured, remaining());
      }, Math.max(0, deadline - performance.now()));
    })().finally(() => { this.#sessionGate = false; });
    retainOriginalExecution(work.then(() => undefined, () => undefined));
    try {
      return await Promise.race([work, new Promise((_, rejectPromise) => {
        timer = setTimeout(() => rejectPromise(new ContractError('BACKEND_UNAVAILABLE', 'Local control original deadline expired.')),
          Math.max(1, Math.ceil(deadline - performance.now())));
      })]);
    } finally { clearTimeout(timer); }
  }
  invalidateOwner() { this.#ownerInvalid = true; this.#poisoned = true; clearTimeout(this.#expiryTimer); Atomics.store(this.#flag, 0, 0); this.#notifySnapshot(); }
  dispose() { return this.#dispose(false, null); }
  // Trusted original runtime only; capture occurs after writer termination and
  // before closing the original lock. An earlier ordinary dispose cannot be
  // upgraded to a restart proof by scanning preserved files afterwards.
  disposeForRestart(deadline) { return this.#dispose(true, deadline); }
  #dispose(capture, deadline) {
    if (this.#disposeTask) {
      if (capture && !this.#restartCapture) return Promise.reject(new ContractError('BINDING_CONFLICT', 'Original final manifest was not captured.'));
      return this.#disposeTask;
    }
    if (this.#closed) return capture ? Promise.reject(new ContractError('BINDING_CONFLICT', 'Original authority already closed.')) : Promise.resolve();
    this.#restartCapture = capture;
    this.#disposeTask = this.#finishDispose(capture, deadline).catch(error => {
      // A busy original writer refused disposal before any effect. Preserve the
      // existing cleanup observation contract once that same writer settles.
      // After closure/termination begins, never manufacture a second operation.
      if (!this.#closed) this.#disposeTask = null;
      throw error;
    });
    return this.#disposeTask;
  }
  async #finishDispose(capture, deadline) {
    // Close is a local owner operation. A preceding session-control admission
    // may still be finishing after WorkAdmission has stopped accepting work;
    // give that original request a bounded chance to settle instead of racing
    // it and reporting a false cleanup failure. Never cancel or replace it.
    const settleDeadline = performance.now() + 1500;
    while (this.#pending || this.#reserved || this.#sessionGate) {
      if (performance.now() >= settleDeadline) reject('BUSY', 'Original request/writer has not settled.');
      await new Promise(resolve => setTimeout(resolve, Math.min(10, Math.max(1, settleDeadline - performance.now()))));
    }
    // This foundation cannot prove real producer exit or archive old files. Preserve
    // all lock/owner/publication evidence for the later controlled exit gate.
    this.#closed = true; clearTimeout(this.#expiryTimer); Atomics.store(this.#flag, 0, 0);
    this.#wakeControl();
    this.#notifySnapshot();
    // Even a refused manifest must not skip original lock cleanup. Conversely,
    // a failed worker termination must retain the lock and cannot prove release.
    return finishOriginalAuthorityRelease({ terminate: () => this.#worker.terminate(), close: () => fs.closeSync(this.#lock),
      capture: capture ? () => {
        assertNoReparse(this.#location.project_root, this.#location.authority_root);
        return captureOriginalSupervisorManifest({ root: this.#location.authority_root, lock: this.#lock,
          ownerBytes: this.#record, projectIdentity: this.#location.project_identity, binding: this.#binding, deadline });
      } : null });
  }
}
