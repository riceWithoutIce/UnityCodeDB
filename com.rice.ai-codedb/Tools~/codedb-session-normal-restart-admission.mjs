// Offline Restart admission composition.  This module is an injected seam:
// it does not touch Windows mutexes, rename/remove, processes or transports.
// Production owners supply the inspected objects and the original release
// proof port; JSON, booleans and caller-created capabilities are rejected.
import { performance } from 'node:perf_hooks';
import { ContractError, canonical, equal, hashBytes, validateBinding } from './codedb-session-contract.mjs';

const MEMBERS = Object.freeze(['supervisor.lock', 'owner-record.json', 'publication-state.json', 'publication-staging']);
const fail = (code, message) => { throw new ContractError(code, message); };
const own = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k)
    && Object.hasOwn(Object.getOwnPropertyDescriptor(v, k), 'value'));
const clone = value => structuredClone(value);
const clockNow = clock => typeof clock === 'function' ? clock() : performance.now();
const checkDeadline = (deadline, clock) => {
  if (!Number.isFinite(deadline) || clockNow(clock) >= deadline) fail('BINDING_CONFLICT', 'Restart attempt deadline expired.');
};
const identity = value => own(value, ['dev', 'ino'])
  && typeof value.dev === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value.dev)
  && typeof value.ino === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value.ino)
  && BigInt(value.dev) <= 18446744073709551615n && BigInt(value.ino) <= 18446744073709551615n;
const member = value => {
  if (!own(value, ['relative_path', 'kind', 'identity', 'byte_length', 'sha256']) || !identity(value.identity)
      || !Number.isSafeInteger(value.byte_length) || value.byte_length < 0 || value.byte_length > 4 * 1024 * 1024)
    return false;
  if (value.kind === 'directory') return value.relative_path === 'publication-staging'
    && value.byte_length === 0 && value.sha256 === null;
  return value.kind === 'file' && ['supervisor.lock', 'owner-record.json', 'publication-state.json'].includes(value.relative_path)
    && value.byte_length > 0 && typeof value.sha256 === 'string' && /^[0-9a-f]{64}$/.test(value.sha256);
};
function validateManifest(manifest) {
  if (!own(manifest, ['root_identity', 'members']) || !identity(manifest.root_identity)
      || !Array.isArray(manifest.members) || manifest.members.length !== 4 || !manifest.members.every(member))
    fail('BINDING_CONFLICT', 'Exact four-member supervisor manifest required.');
  const names = manifest.members.map(v => v.relative_path);
  if (new Set(names).size !== 4 || MEMBERS.some(name => !names.includes(name)))
    fail('BINDING_CONFLICT', 'Supervisor contains an unknown or missing member.');
  const total = manifest.members.reduce((sum, v) => sum + v.byte_length, 0);
  if (total > 33 * 1024 * 1024) fail('BINDING_CONFLICT', 'Supervisor archive capacity exceeded.');
  return Object.freeze(clone({ root_identity: manifest.root_identity,
    members: manifest.members.slice().sort((a, b) => a.relative_path.localeCompare(b.relative_path)) }));
}
function manifestHash(manifest) { return hashBytes(Buffer.from(canonical(manifest))); }
function sameManifest(a, b) { return equal(validateManifest(a), validateManifest(b)); }

function inspectManifest(snapshot) {
  if (!own(snapshot, ['root_identity', 'members']) || !identity(snapshot.root_identity)
      || !Array.isArray(snapshot.members) || snapshot.members.length !== 4)
    fail('BINDING_CONFLICT', 'Exact supervisor snapshot required.');
  return validateManifest({ root_identity: snapshot.root_identity, members: snapshot.members.map(v => {
    if (v?.kind === 'file' && own(v, ['relative_path', 'kind', 'identity', 'bytes']) && v.bytes instanceof Uint8Array
        && v.bytes.length > 0 && v.bytes.length <= 4 * 1024 * 1024
        && ['supervisor.lock', 'owner-record.json', 'publication-state.json'].includes(v.relative_path))
      return { relative_path: v.relative_path, kind: v.kind, identity: v.identity,
        byte_length: v.bytes.length, sha256: hashBytes(v.bytes) };
    if (v?.kind === 'directory' && own(v, ['relative_path', 'kind', 'identity', 'entries'])
        && Array.isArray(v.entries) && v.entries.length === 0)
      return { relative_path: v.relative_path, kind: v.kind, identity: v.identity, byte_length: 0, sha256: null };
    fail('BINDING_CONFLICT', 'Supervisor files must retain raw bytes and staging must be empty.');
  }) });
}
function capacity(inventory, policy, sourceIdentity) {
  if (!own(policy, ['maxEntries', 'maxBytes', 'maxFileBytes'])
      || !Object.values(policy).every(v => Number.isSafeInteger(v) && v > 0)
      || policy.maxEntries > 512 || policy.maxBytes > 33 * 1024 * 1024 || policy.maxFileBytes > 4 * 1024 * 1024)
    throw new TypeError('Bounded Restart inventory policy required.');
  if (!own(inventory, ['entries', 'archive_root_present', 'destination_parent_identity']) || !Array.isArray(inventory.entries)
      || typeof inventory.archive_root_present !== 'boolean' || !identity(inventory.destination_parent_identity)
      || inventory.destination_parent_identity.dev !== sourceIdentity.dev)
    fail('BINDING_CONFLICT', 'Original complete inventory and same-volume archive parent required.');
  let total = 0;
  for (const entry of inventory.entries) {
    if (!own(entry, ['kind', 'byte_length']) || !['file', 'directory'].includes(entry.kind)
        || !Number.isSafeInteger(entry.byte_length) || entry.byte_length < 0
        || entry.kind === 'directory' && entry.byte_length !== 0
        || entry.byte_length > policy.maxFileBytes) fail('BINDING_CONFLICT', 'Retained file capacity exceeded.');
    total += entry.byte_length;
  }
  const forecast = inventory.entries.length + 1 + Number(!inventory.archive_root_present);
  if (forecast > policy.maxEntries || total > policy.maxBytes) fail('BINDING_CONFLICT', 'Restart retained inventory capacity exceeded.');
}

/**
 * Creates the exact archive fake. `inspect` and `rename` are injected pure
 * fakes; no filesystem operation is performed by this module.
 */
export function createRestartSupervisorArchive({ inspect, inspectInventory, rename, createEmpty, clock } = {}) {
  if (typeof inspect !== 'function' || typeof inspectInventory !== 'function'
      || typeof rename !== 'function' || typeof createEmpty !== 'function')
    throw new TypeError('Injected supervisor inspection, rename and empty-root seams are required.');
  return Object.freeze({
    archive({ previousBinding, manifest, deadline, policy }) {
      checkDeadline(deadline, clock);
      validateBinding(previousBinding);
      const source = 'supervisor', destination = `authority-archive/${previousBinding.owner_epoch}`;
      const expected = validateManifest(manifest);
      const current = inspect(source);
      if (!current || !sameManifest(inspectManifest(current), expected)) fail('BINDING_CONFLICT', 'Supervisor manifest changed before archive.');
      const originalFiles = current.members.filter(v => ['supervisor.lock', 'owner-record.json'].includes(v.relative_path));
      if (Buffer.compare(Buffer.from(originalFiles[0].bytes), Buffer.from(originalFiles[1].bytes)) !== 0)
        fail('BINDING_CONFLICT', 'Original lock and owner record bytes differ.');
      if (inspect(destination) !== null) fail('BINDING_CONFLICT', 'Archive destination already exists.');
      capacity(inspectInventory(), policy, expected.root_identity);
      checkDeadline(deadline, clock);
      if (!sameManifest(inspectManifest(inspect(source)), expected) || inspect(destination) !== null)
        fail('BINDING_CONFLICT', 'Supervisor or destination changed during archive preflight.');
      rename(source, destination);
      checkDeadline(deadline, clock);
      if (inspect(source) !== null) fail('BINDING_CONFLICT', 'Supervisor source remains after archive.');
      const archived = inspect(destination);
      if (!archived || !sameManifest(inspectManifest(archived), expected)) fail('BINDING_CONFLICT', 'Archived supervisor identity changed.');
      checkDeadline(deadline, clock);
      createEmpty(source);
      const empty = inspect(source);
      if (!own(empty, ['root_identity', 'members']) || !identity(empty.root_identity)
          || !Array.isArray(empty.members) || empty.members.length !== 0
          || equal(empty.root_identity, expected.root_identity)) fail('BINDING_CONFLICT', 'New supervisor root is not a distinct empty directory.');
      checkDeadline(deadline, clock);
      return Object.freeze({ archive_relative_path: destination, source_manifest_sha256: manifestHash(expected),
        destination_manifest_sha256: manifestHash(inspectManifest(archived)), source_absent: true, completed: true });
    }
  });
}

function bindingRestartOnly(binding, previous) {
  validateBinding(binding); validateBinding(previous);
  if (binding.owner_epoch === previous.owner_epoch) fail('BINDING_CONFLICT', 'Restart must change owner_epoch.');
  const changed = Object.keys({ ...binding, ...previous }).filter(k => binding[k] !== previous[k]);
  if (changed.some(k => k !== 'owner_epoch')) fail('BINDING_CONFLICT', 'Execution binding change requires Migration.');
}

/**
 * Composes project arbitration, trusted original release proof, exact archive,
 * native/host preflight and the existing Restart admission factory.  All
 * injected effects are invoked only after the preceding checks pass.
 */
export function createNormalRestartAdmissionOwner(options = {}) {
  const required = ['claimProject', 'releaseOwner', 'archiveOwner', 'preflight', 'inventoryCapture', 'admissionFactory', 'authorityFactory'];
  if (!own(options, [...required, 'clock']) || required.filter(k => k !== 'releaseOwner').some(k => typeof options[k] !== 'function')
      || typeof options.releaseOwner?.verifyAndReserve !== 'function' || typeof options.clock !== 'function')
    throw new TypeError('Explicit Restart owner seams are required.');
  const { claimProject, releaseOwner, archiveOwner, preflight, inventoryCapture, admissionFactory, authorityFactory } = options;
  const clock = options.clock;
  let attempt = null;
  return Object.freeze({
    prepare(input = {}) {
      try {
      if (!own(input, ['projectRoot', 'binding', 'previousBinding', 'deadline', 'policy']))
        throw new TypeError('Exact Restart preparation input required.');
      const { projectRoot, deadline } = input;
      const binding = clone(input.binding), previousBinding = clone(input.previousBinding), policy = clone(input.policy);
      if (typeof projectRoot !== 'string' || projectRoot.length === 0) throw new TypeError('Explicit project root required.');
      if (attempt) fail('BINDING_CONFLICT', 'Restart attempt is already reserved or consumed.');
      // Reserve the single record before invoking any injected owner, including
      // synchronous reentry. Retain original resources even when delivery fails.
      const record = attempt = { state: 'Pending', stage: 'Validating', failure: null,
        claim: null, proof: null, archive: null, admission: null, authority: null, task: null };
      record.task = (async () => { try {
        bindingRestartOnly(binding, previousBinding); checkDeadline(deadline, clock);
        record.stage = 'ProjectClaim';
        record.claim = await claimProject({ projectRoot, binding: clone(binding), previousBinding: clone(previousBinding), deadline });
        if (!record.claim || typeof record.claim !== 'object') fail('BINDING_CONFLICT', 'Project arbitration was not acquired.');
        checkDeadline(deadline, clock);
        record.stage = 'OriginalProof';
        let proof = record.proof = await releaseOwner.verifyAndReserve({ projectRoot, binding: clone(binding), previousBinding: clone(previousBinding), deadline });
        if (!proof || typeof proof !== 'object' || typeof proof.verify !== 'function'
            || !proof.manifest || !(proof.evidence instanceof Uint8Array) || !proof.evidence.length
            || proof.evidence.length > 65536) fail('BINDING_CONFLICT', 'Trusted original release proof port required.');
        proof = Object.freeze({ manifest: clone(proof.manifest), evidence: Buffer.from(proof.evidence), verify: proof.verify });
        checkDeadline(deadline, clock);
        record.stage = 'Archive';
        const archive = record.archive = await archiveOwner({ projectRoot, previousBinding: clone(previousBinding), manifest: clone(proof.manifest), deadline, policy });
        if (!archive || archive.source_absent !== true || archive.completed !== true) fail('BINDING_CONFLICT', 'Archive commit is incomplete.');
        checkDeadline(deadline, clock);
        record.stage = 'Preflight';
        const ready = await preflight({ projectRoot, binding: clone(binding), deadline });
        if (!ready || ready.ready !== true) fail('BINDING_CONFLICT', 'Native/host preflight failed.');
        checkDeadline(deadline, clock);
        record.stage = 'Inventory';
        const inventory = await inventoryCapture({ projectRoot, deadline, policy });
        checkDeadline(deadline, clock);
        record.stage = 'Admission';
        const admission = record.admission = await admissionFactory({ projectRoot, binding: clone(binding), previousBinding: clone(previousBinding),
          mode: 'Restart', inventory, evidence: Buffer.from(proof.evidence), verify: proof.verify, deadline, policy });
        checkDeadline(deadline, clock);
        if (!admission || typeof admission !== 'object' || Array.isArray(admission) || Reflect.ownKeys(admission).length !== 0)
          throw new TypeError('Restart admission factory must return an opaque empty capability.');
        record.stage = 'Authority';
        const authority = record.authority = await authorityFactory({ projectRoot, binding: clone(binding), startupAdmission: admission, deadline });
        checkDeadline(deadline, clock);
        record.state = 'Completed';
        return Object.freeze({ authority, archive, claim: record.claim });
      } catch (error) {
        // Deliberately no release/retry/cleanup call: an unknown effect keeps
        // the project claim and original evidence for the owning process.
        record.state = 'Failed'; record.failure = error?.code ?? 'BACKEND_UNAVAILABLE'; throw error;
      } })();
      return record.task;
      } catch (error) { return Promise.reject(error); }
    },
    // Observation exposes no original proof, evidence, verifier or admission
    // token. Neither a public timeout nor this snapshot settles original work.
    get settlement() { return attempt?.task ?? null; },
    get resources() { return Object.freeze({ attempted: attempt !== null, pending: attempt?.state === 'Pending',
      state: attempt?.state ?? 'Unused', stage: attempt?.stage ?? null, firstFailure: attempt?.failure ?? null,
      claimHeld: attempt?.claim != null, proofHeld: attempt?.proof != null,
      admissionHeld: attempt?.admission != null, authorityHeld: attempt?.authority != null }); },
    holdsOriginal(value) { return value != null && (attempt?.claim === value || attempt?.authority === value); }
  });
}

export { MEMBERS, validateManifest, manifestHash };
