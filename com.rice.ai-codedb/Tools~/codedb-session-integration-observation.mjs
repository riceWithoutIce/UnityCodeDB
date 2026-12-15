// One shared observation execution owner. WorkAdmission owns scheduling and
// membership; authority owns refresh/publication. No service start or repair.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { createSessionSourceProducer } from './codedb-session-source-producer.mjs';
import { requireIntegrationChecker } from './codedb-session-integration-checker.mjs';
import { exact } from './codedb-session-resource-budget.mjs';
import { canonical, equal, hashBytes, parseDocument, validateBinding, validateDefinition, assertNoReparse, ContractError } from './codedb-session-contract.mjs';

const owners = new WeakMap();
const claimed = new WeakSet();
const fail = code => { throw new ContractError(code, code); };
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const copy = value => freeze(structuredClone(value));
const id = () => randomBytes(16).toString('hex');
const sourceRef = fact => copy(Object.fromEntries(
  ['source_kind', 'operation_id', 'producer_epoch', 'source_revision', 'fact_sha256'].map(k => [k, fact[k]])));
const explicitRejection = error => ['BUSY', 'BINDING_CONFLICT', 'INCOMPATIBLE_SCHEMA', 'RESPONSE_TOO_LARGE'].includes(error?.code);
const integrationEvidence = new WeakMap();
const sameFile = (a, b) => ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(key => a[key] === b[key]);

export function requireIntegrationObservationOwner(owner, authority) {
  if (owners.get(owner) !== authority) throw new TypeError('Original authority-bound observation owner required.');
  return owner;
}

// Authenticates only the original observation owner's pending refresh journal.
// No arbitrary file/event registration, lifecycle permission or qualification.
export function createIntegrationEvidenceOwner(options) {
  if (!exact(options, ['projectIdentity', 'binding'])) fail('INCOMPATIBLE_SCHEMA');
  validateDefinition(options.projectIdentity, 'source-wire', 'wire_project_identity'); validateBinding(options.binding);
  const binding = copy(options.binding), projectIdentity = options.projectIdentity;
  const token = Object.freeze(Object.create(null));
  const state = { binding, projectIdentity, authority: null, owner: null, closed: false, pending: null, verifying: 0 };
  integrationEvidence.set(token, state);
  const check = pending => {
    if (state.closed || !state.authority || state.authority.unavailable) fail('BACKEND_UNAVAILABLE');
    if (!state.owner || owners.get(state.owner) !== state.authority || !pending || state.pending !== pending) fail('BINDING_CONFLICT');
  };
  return Object.freeze({ controlEvidence: Object.freeze({ integration: token }),
    async verifyInternalEvent(input) {
      const pending = state.pending;
      check(pending);
      if (!exact(input, ['event', 'evidence', 'location', 'binding']) || input.evidence?.integration !== token
          || input.location !== state.authority.location || !equal(input.binding, binding)
          || !equal(input.event, pending.event) || pending.used) fail('BINDING_CONFLICT');
      pending.used = true; state.verifying++;
      const journal = pending.journal;
      let handle;
      try {
        check(pending); assertNoReparse(state.authority.location.project_root, journal.file);
        handle = await fs.open(journal.file, 'r'); check(pending);
        const initial = await handle.stat(); check(pending);
        if (!initial.isFile() || !sameFile(initial, journal.stat)) fail('BINDING_CONFLICT');
        const bytes = Buffer.alloc(journal.bytes.length + 1);
        let at = 0;
        while (at < bytes.length) {
          check(pending);
          const read = await handle.read(bytes, at, bytes.length - at, at); check(pending);
          if (!read.bytesRead) break; at += read.bytesRead;
        }
        const held = await handle.stat(); check(pending);
        assertNoReparse(state.authority.location.project_root, journal.file);
        const selected = await fs.lstat(journal.file); check(pending);
        if (!selected.isFile() || !sameFile(held, journal.stat) || !sameFile(selected, journal.stat)
            || at !== journal.bytes.length || !bytes.subarray(0, at).equals(journal.bytes)
            || hashBytes(bytes.subarray(0, at)) !== pending.event.record_ref.sha256) fail('BINDING_CONFLICT');
      } finally {
        try { if (handle) await handle.close(); } finally { state.verifying--; }
      }
      check(pending);
      return Object.freeze({ project_identity: projectIdentity, binding, event: copy(pending.event) });
    },
    close() { state.closed = true; },
    get resources() { return Object.freeze({ bound: state.owner !== null, closed: state.closed,
      publicationInScope: state.pending !== null, verificationPending: state.verifying }); }
  });
}

export async function createIntegrationObservationOwner(options, control) {
  if (!exact(options, ['authority', 'admission', 'transport', 'checker', 'controlEvidence', 'scope', 'policy'])
      || !(options.authority instanceof SessionAuthority) || !options.controlEvidence || typeof options.controlEvidence !== 'object'
      || typeof options.scope !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(options.scope)
      || !exact(options.policy, ['maxRecords', 'maxRecordBytes', 'maxRequestMs'])
      || !Object.values(options.policy).every(n => Number.isSafeInteger(n) && n > 0)
      || options.policy.maxRecords < 2 || options.policy.maxRecordBytes > 65536 || options.policy.maxRequestMs > 15000)
    throw new TypeError('Original observation dependencies and finite record/request policy required.');
  const { authority, transport, controlEvidence, scope } = options;
  const checker = requireIntegrationChecker(options.checker, authority), policy = copy(options.policy), target = copy(checker.target);
  const admission = copy(options.admission);
  validateDefinition(admission, 'publication-state', 'admission');
  if (admission?.source_kind !== 'observation' || admission.operation_id !== null) fail('BINDING_CONFLICT');
  const binding = copy(authority.binding), identity = authority.location.project_identity;
  const live = request => {
    if (authority.unavailable) fail('BACKEND_UNAVAILABLE');
    if (request.signal.aborted || performance.now() >= request.deadline) fail('STALE_OPERATION');
  };
  const checkedControl = input => {
    if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline) || !(input.signal instanceof AbortSignal)
        || input.deadline - performance.now() > policy.maxRequestMs) throw new TypeError('Original bounded observation control required.');
    const request = Object.freeze({ deadline: input.deadline, signal: input.signal }); live(request); return request;
  };
  const opening = checkedControl(control);
  if (claimed.has(authority)) fail('BUSY');
  const evidenceOwner = integrationEvidence.get(controlEvidence.integration);
  if (evidenceOwner) {
    if (evidenceOwner.closed || evidenceOwner.authority || evidenceOwner.projectIdentity !== identity || !equal(evidenceOwner.binding, binding))
      fail('BINDING_CONFLICT');
    evidenceOwner.authority = authority;
  }
  // A fresh owner directory is bounded by policy. It is not a replacement for
  // startup migration/archive admission, and is never cleared or reused here.
  const relativeRoot = `contracts/${binding.control_contract_id}/v${binding.control_contract_version}/integration-observations/${binding.owner_epoch}`;
  validateDefinition({ relative_path: `${relativeRoot}/owner.json`, revision: 1, sha256: '0'.repeat(64) }, 'publication-state', 'record_ref');
  const root = path.join(authority.location.control_root, relativeRoot);
  assertNoReparse(authority.location.project_root, root);
  claimed.add(authority);
  let producer;
  try { producer = await createSessionSourceProducer({ authority, admission, transport }, opening); }
  catch (error) { if (error?.code === 'BUSY') claimed.delete(authority); throw error; }
  try {
    await fs.mkdir(path.dirname(root), { recursive: true });
    await fs.mkdir(root); live(opening);
  } catch (error) { producer.close(); throw error; }
  let closed = false, flight = null, uncertain = false, records = 0, firstFailure = null, cleanupFailure = null;
  let journalForPublication = null;
  const current = () => {
    const value = parseDocument(authority.readPublicationBytes(), 'publication-state');
    if (value.project_identity !== identity || !equal(value.binding, binding)) fail('BINDING_CONFLICT');
    return value;
  };
  const coordinator = () => {
    const value = current(), source = value.accepted_sources.find(f => f.source_kind === 'coordinator');
    if (!source || !value.registrations.some(r => r.state === 'Active' && r.producer_epoch === source.producer_epoch
        && r.registration_request.source_kind === 'coordinator')) fail('CAPABILITY_UNAVAILABLE');
    return sourceRef(source);
  };
  const active = request => { if (closed || uncertain) fail('BACKEND_UNAVAILABLE'); live(request); };
  async function writeRecord(name, value, request) {
    active(request);
    if (records >= policy.maxRecords) fail('BUSY');
    const raw = Buffer.from(canonical(value));
    if (raw.length > policy.maxRecordBytes) fail('RESPONSE_TOO_LARGE');
    const relative_path = `${relativeRoot}/${name}.json`, file = path.join(authority.location.control_root, relative_path);
    assertNoReparse(authority.location.project_root, file);
    records++;
    const handle = await fs.open(file, 'wx+', 0o600);
    try {
      await handle.writeFile(raw); await handle.sync(); active(request);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== raw.length) fail('BINDING_CONFLICT');
      const captured = Buffer.alloc(raw.length);
      let at = 0;
      while (at < raw.length) {
        active(request);
        const read = await handle.read(captured, at, raw.length - at, at);
        if (!read.bytesRead) fail('BINDING_CONFLICT'); at += read.bytesRead;
      }
      assertNoReparse(authority.location.project_root, file);
      const held = await handle.stat(), selected = await fs.lstat(file);
      if (!selected.isFile() || held.dev !== selected.dev || held.ino !== selected.ino || held.size !== raw.length
          || held.mtimeMs !== stat.mtimeMs || hashBytes(captured) !== hashBytes(raw)) fail('BINDING_CONFLICT');
      active(request);
      const ref = copy({ relative_path, revision: 1, sha256: hashBytes(raw) });
      if (evidenceOwner && value.kind === 'refresh' && name === `refresh-${value.operation_id}`)
        journalForPublication = Object.freeze({ file, stat, bytes: Buffer.from(raw) });
      return ref;
    } finally { await handle.close(); }
  }
  async function source(content, request) {
    try { return await producer.publish({ content, observed_at: new Date().toISOString() }, request); }
    catch (error) { if (producer.resources.settlement === 'Unconfirmed') uncertain = true; throw error; }
  }
  const execute = input => {
    let request, captured, initialCoordinator;
    try {
      if (!exact(input, ['project_identity', 'binding', 'operation_id', 'challenge', 'principal', 'scope', 'route', 'payload', 'deadline', 'signal'])
          || input.project_identity !== identity || !equal(input.binding, binding) || input.scope !== scope
          || input.route !== 'observation.integration' || !exact(input.principal, ['sharing_key'])
          || typeof input.principal.sharing_key !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.principal.sharing_key)
          || !exact(input.payload, ['target_ref', 'input_revision']) || !equal(input.payload, target)) fail('BINDING_CONFLICT');
      validateDefinition(input.operation_id, 'snapshot-wire', 'id');
      request = checkedControl({ deadline: input.deadline, signal: input.signal }); active(request);
      if (flight) fail('BUSY');
      if (records > policy.maxRecords - 2) fail('BUSY');
      captured = Object.freeze({ operation_id: input.operation_id, challenge: input.challenge, payload: copy(input.payload) });
      initialCoordinator = coordinator();
    } catch (error) { return Promise.reject(error); }
    const task = (async () => {
      let queued = false, terminal = false;
      const running = { schema_version: 1, kind: 'observation_fact', check_operation_id: captured.operation_id,
        phase: 'Running', evidence: null, reason_code: 'CHECK_RUNNING', detail: 'Integration inspection is running.' };
      try {
        const remaining = Math.floor(request.deadline - performance.now());
        if (remaining <= 0) fail('STALE_OPERATION');
        const event = { kind: 'refresh', expected_commit_revision: authority.commitRevision, observed_at: new Date().toISOString(),
          state: 'Queued', operation_id: captured.operation_id, deadline_at: new Date(Date.now() + remaining).toISOString(), failure_code: null };
        const record_ref = await writeRecord(`refresh-${captured.operation_id}`, event, request);
        active(request);
        let publication = null;
        try {
          if (evidenceOwner) {
            if (evidenceOwner.closed) fail('BACKEND_UNAVAILABLE');
            if (!journalForPublication) fail('BINDING_CONFLICT');
            publication = { event: copy({ ...event, record_ref }), journal: journalForPublication, used: false };
            evidenceOwner.pending = publication;
          }
          await authority.applyInternalEvent({ ...event, record_ref }, controlEvidence, request.deadline - performance.now());
        }
        catch (error) { if (!explicitRejection(error)) uncertain = true; throw error; }
        finally {
          if (publication && evidenceOwner.pending === publication) evidenceOwner.pending = null;
          journalForPublication = null;
        }
        queued = true; active(request);
        await source(running, request); active(request);
        let inspected;
        try { inspected = await checker.inspect({ ...captured.payload, ...request }); }
        catch (error) { if (checker.resources.settlement === 'Unconfirmed') uncertain = true; throw error; }
        active(request);
        const keys = ['prerequisite', 'installed', 'configured', 'mcp_available'];
        if (!exact(inspected, ['observed_at', ...keys]) || !keys.every(k => ['Passed', 'Failed', 'NotChecked'].includes(inspected[k])))
          fail('BINDING_CONFLICT');
        validateDefinition(inspected.observed_at, 'snapshot-wire', 'time');
        if (Date.parse(inspected.observed_at) < Date.parse(event.observed_at) || Date.parse(inspected.observed_at) > Date.now()
            || !equal(initialCoordinator, coordinator())) fail('BINDING_CONFLICT');
        const index = keys.findIndex(k => inspected[k] !== 'Passed');
        if (index >= 0 && inspected[keys[index]] !== 'Failed') fail('CAPABILITY_UNAVAILABLE');
        const { observed_at, ...checks } = inspected;
        const content = { ...running, phase: 'Completed', evidence: { evidence_id: id(), observed_at,
          ...checks, coordinator_fact_ref: initialCoordinator }, reason_code: index < 0 ? 'EVIDENCE_CONFIRMED'
          : ['PREREQUISITE_FAILED', 'INSTALLATION_UNCONFIRMED', 'CONFIGURATION_UNCONFIRMED', 'MCP_UNCONFIRMED'][index],
          detail: 'Integration inspection completed against the fixed target.' };
        const accepted = await source(content, request); terminal = true; active(request);
        const fact = current().accepted_observation;
        if (!fact || !equal(sourceRef(fact), accepted) || JSON.parse(fact.fact_json).check_operation_id !== captured.operation_id)
          fail('BINDING_CONFLICT');
        const observation_ref = await writeRecord(`result-${captured.operation_id}`, {
          schema_version: 1, kind: 'codedb_integration_observation_record', project_identity: identity, binding,
          operation_id: captured.operation_id, ...captured.payload, source_fact_ref: accepted, source_fact: fact
        }, request);
        active(request);
        return Object.freeze({ project_identity: identity, binding, operation_id: captured.operation_id,
          challenge: captured.challenge, route: 'observation.integration', outcome: 'Completed', observation_ref });
      } catch (error) {
        firstFailure ??= error?.code ?? 'BACKEND_UNAVAILABLE';
        if (queued && !terminal && !closed && !uncertain && !request.signal.aborted && performance.now() < request.deadline) {
          try {
            // Completed may already have committed before its caller timed out.
            // Do not overwrite a terminal fact with a guessed failure.
            const fact = current().accepted_observation, done = fact && JSON.parse(fact.fact_json);
            if (!(done?.phase === 'Completed' && done.check_operation_id === captured.operation_id))
              await source({ ...running, phase: 'Failed', reason_code: 'CHECK_FAILED', detail: 'Integration inspection failed.' }, request);
          } catch (cleanup) { cleanupFailure ??= cleanup?.code ?? 'BACKEND_UNAVAILABLE'; }
        }
        throw error;
      }
    })();
    flight = task;
    task.then(() => { flight = null; }, () => { flight = null; });
    return task;
  };
  const api = Object.freeze({ execute,
    close() { closed = true; if (evidenceOwner) evidenceOwner.closed = true;
      try { checker.close(); } finally { producer.close(); } return Object.freeze({ status: 'Closed' }); },
    get quiesced() {
      return (flight ? flight.then(() => undefined, () => undefined) : Promise.resolve()).then(async () => {
        if (uncertain) fail('BACKEND_UNAVAILABLE');
        await checker.quiesced; await producer.quiesced;
      });
    },
    get resources() { return Object.freeze({ closed, records, inflight: Number(flight !== null || uncertain),
      settlement: uncertain ? 'Unconfirmed' : flight ? 'Pending' : 'Settled', firstFailure, cleanupFailure }); },
    get registration() { return producer.registration; }
  });
  owners.set(api, authority); if (evidenceOwner) evidenceOwner.owner = api; return api;
}
