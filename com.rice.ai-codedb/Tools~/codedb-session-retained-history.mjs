// Read-only admission inventory for a new product Entry over history produced
// by this or an older product release. Historical bindings are inert inventory
// metadata, never current-owner or normal-exit authority.
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { canonical, equal, hashBytes, locateProject, parseDocument, parseStrictBytes,
  validateBinding, assertNoReparse, ContractError } from './codedb-session-contract.mjs';

export const RETAINED_HISTORY_POLICY_ID = 'empty-supervisor-verified-history/v3';
const UINT64_MAX = 18446744073709551615n;
const fail = (message = 'Retained history is not admissible.') => { throw new ContractError('BINDING_CONFLICT', message); };
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [null, Object.prototype].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
  });
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const epoch = value => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
const live = deadline => { if (!Number.isFinite(deadline) || performance.now() >= deadline) fail('Retained-history deadline expired.'); };
const u64 = value => {
  if (typeof value !== 'bigint' || value < 0n || value > UINT64_MAX) fail('Filesystem identity is not UInt64.');
  return value.toString(10);
};
const identity = stat => ({ dev: u64(stat.dev), ino: u64(stat.ino) });
const sameStat = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size
  && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.nlink === b.nlink;
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };

function limits(value) {
  if (!exact(value, ['maxEntries', 'maxBytes', 'maxFileBytes'])
      || !Object.values(value).every(v => Number.isSafeInteger(v) && v > 0)
      || value.maxEntries > 512 || value.maxBytes > 33 * 1024 * 1024 || value.maxFileBytes > 4 * 1024 * 1024)
    throw new TypeError('Bounded retained-history inventory limits required.');
  return Object.freeze({ ...value });
}

function names(directory, deadline, maximum = 512) {
  live(deadline);
  const handle = fs.opendirSync(directory, { bufferSize: 3 }), found = [];
  try { for (let item; (item = handle.readSync()) !== null;) {
    live(deadline);
    if (found.length >= maximum) fail('Retained directory entry limit exceeded.');
    const stem = typeof item.name === 'string' ? item.name.split('.')[0].toLowerCase() : '';
    if (typeof item.name !== 'string' || !item.name.length || item.name.length > 255 || item.name === '.' || item.name === '..'
        || /[\x00-\x1f\x7f]/.test(item.name) || /[\\/:*?"<>|]/.test(item.name)
        || /[. ]$/.test(item.name) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(stem)) fail('Illegal retained directory name.');
    found.push(item.name);
  } }
  finally { handle.closeSync(); }
  const folded = new Set();
  for (const name of found) { const key = name.toLowerCase(); if (folded.has(key)) fail('Case-folding name collision.'); folded.add(key); }
  return found.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
}

function stableStat(full, deadline) {
  live(deadline); assertNoReparse(path.dirname(full), full);
  const stat = fs.lstatSync(full, { bigint: true });
  if (stat.isSymbolicLink()) fail('Reparse material is forbidden.');
  identity(stat); return stat;
}

function readStableFile(full, initial, policy, state, deadline) {
  if (!initial.isFile() || initial.nlink !== 1n || initial.size <= 0n
      || initial.size > BigInt(policy.maxFileBytes) || initial.size > BigInt(Number.MAX_SAFE_INTEGER)
      || state.bytes + Number(initial.size) > policy.maxBytes) fail('Retained file bounds or link count invalid.');
  const fd = fs.openSync(full, 'r'); let bytes;
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!sameStat(initial, before)) fail('Retained file changed before read.');
    const buffer = Buffer.alloc(Number(initial.size) + 1); let count = 0;
    while (count < buffer.length) { live(deadline); const read = fs.readSync(fd, buffer, count, buffer.length - count, null); if (!read) break; count += read; }
    const after = fs.fstatSync(fd, { bigint: true }), current = fs.lstatSync(full, { bigint: true });
    if (count !== Number(initial.size) || !sameStat(initial, after) || !sameStat(initial, current)) fail('Retained file changed during read.');
    bytes = buffer.subarray(0, count);
  } finally { fs.closeSync(fd); }
  state.bytes += bytes.length;
  return bytes;
}

function verifyStableFile(full, initial, expected, deadline) {
  const fd = fs.openSync(full, 'r'); let bytes;
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!sameStat(initial, before)) fail('Retained file changed before recheck.');
    const buffer = Buffer.alloc(Number(initial.size) + 1); let count = 0;
    while (count < buffer.length) { live(deadline); const read = fs.readSync(fd, buffer, count, buffer.length - count, null); if (!read) break; count += read; }
    const after = fs.fstatSync(fd, { bigint: true }), current = fs.lstatSync(full, { bigint: true });
    if (count !== Number(initial.size) || !sameStat(initial, after) || !sameStat(initial, current)) fail('Retained file changed during recheck.');
    bytes = buffer.subarray(0, count);
  } finally { fs.closeSync(fd); }
  if (!bytes.equals(expected)) fail('Retained file bytes changed during recheck.');
}

function archivedCoordinator(publication) {
  const admissions = publication.admissions.filter(admission => admission.source_kind === 'coordinator');
  if (admissions.length === 0) return null;
  const backend = publication.internal_facts.backend;
  const { project_identity, binding } = publication;
  const [admission] = admissions;
  const relative = `contracts/${binding.control_contract_id}/v${binding.control_contract_version}/background-sources/${binding.owner_epoch}/coordinator.json`;
  if (admissions.length !== 1 || backend.state !== 'Stopped' || backend.reason_code !== 'AUTHORITY_STOPPED'
      || !['Consumed', 'Retired'].includes(admission.state) || admission.expected_producer_epoch !== null
      || admission.execution_ref.relative_path !== relative || admission.execution_ref.revision !== 1)
    fail('Archived Coordinator admission is invalid.');
  const bytes = Buffer.from(canonical({ schema_version: 1, kind: 'codedb_background_source_execution',
    project_identity, binding, admission_id: admission.admission_id, source_kind: 'coordinator',
    operation_id: null, expected_producer_epoch: null, state: 'Admitted' }));
  if (hashBytes(bytes) !== admission.execution_ref.sha256) fail('Archived Coordinator execution hash differs.');
  return { relative, bytes };
}

function validateArchive(files, archiveEpoch, projectIdentity) {
  const lock = files.get('supervisor.lock'), ownerBytes = files.get('owner-record.json');
  if (!lock.equals(ownerBytes)) fail('Archived lock and owner record bytes differ.');
  let owner;
  try { owner = parseStrictBytes(ownerBytes, 4194304); } catch { fail('Archived owner record is invalid.'); }
  if (!exact(owner, ['schema_version', 'kind', 'project_identity', 'binding', 'lock_nonce'])
      || owner.schema_version !== 1 || owner.kind !== 'codedb_owner_record'
      || owner.project_identity !== projectIdentity || !epoch(owner.lock_nonce)) fail('Archived owner record schema differs.');
  try { validateBinding(owner.binding); } catch { fail('Archived owner binding invalid.'); }
  if (owner.binding.owner_epoch !== archiveEpoch || owner.binding.control_contract_id !== 'codedb-product-entry'
      || owner.binding.lifecycle_id !== 'codedb-product-entry') fail('Archived owner is not a product Entry binding.');
  let publication;
  try { publication = parseDocument(files.get('publication-state.json'), 'publication-state'); }
  catch { fail('Archived publication state schema invalid.'); }
  if (publication.project_identity !== projectIdentity || !equal(publication.binding, owner.binding))
    fail('Archived publication state identity differs.');
  return publication;
}

export function captureRetainedHistoryInventory({ projectRoot, binding, expectedReleaseSha256,
  expectedProfileSha256, deadline, policy, ownedLock = null }) {
  const checked = limits(policy); validateBinding(binding);
  if (!digest(expectedReleaseSha256) || !digest(expectedProfileSha256)) throw new TypeError('Pinned release/profile digests required.');
  const location = locateProject(projectRoot); live(deadline);
  const control = location.control_root; assertNoReparse(location.project_root, control);
  const controlStat = stableStat(control, deadline);
  if (!controlStat.isDirectory()) fail('Control root must be a directory.');
  const top = names(control, deadline);
  const archiveOnly = ['authority-archive', 'supervisor'];
  const withContracts = ['authority-archive', 'contracts', 'supervisor'];
  if (!equal(top, archiveOnly) && !equal(top, withContracts)) fail('Exact retained-history control layout required.');
  const state = { entries: [], bytes: 0, files: [], historicalBindings: [] };
  const directories = new Map(), sourceRecords = new Map(), sourceDirectories = new Map();
  const listings = new Map();
  const addDirectory = (relative, full) => {
    if (state.entries.length >= checked.maxEntries) fail('Retained entry limit exceeded.');
    const stat = stableStat(full, deadline); if (!stat.isDirectory()) fail('Expected ordinary directory.');
    state.entries.push({ relative_path: relative, kind: 'directory', ...identity(stat) });
    directories.set(relative, { full, stat }); return stat;
  };
  const addFile = (relative, full) => {
    if (state.entries.length >= checked.maxEntries) fail('Retained entry limit exceeded.');
    const stat = stableStat(full, deadline), bytes = readStableFile(full, stat, checked, state, deadline);
    state.entries.push({ relative_path: relative, kind: 'file', ...identity(stat),
      byte_length: bytes.length, sha256: hashBytes(bytes), nlink: u64(stat.nlink) });
    state.files.push({ full, stat, bytes });
    return bytes;
  };
  const checkNames = (full, expected) => {
    if (!equal(names(full, deadline), expected)) fail('Retained directory layout differs.');
    listings.set(full, expected);
  };
  addDirectory('authority-archive', path.join(control, 'authority-archive'));
  addDirectory('supervisor', path.join(control, 'supervisor'));
  const supervisorNames = names(path.join(control, 'supervisor'), deadline);
  if (ownedLock === null) { if (supervisorNames.length) fail('Supervisor must be empty.'); }
  else {
    if (!exact(ownedLock, ['dev', 'ino'])) throw new TypeError('Exact acquired lock identity required.');
    if (!equal(supervisorNames, ['supervisor.lock'])) fail('Only the newly acquired lock may be excluded.');
    const current = stableStat(path.join(control, 'supervisor', 'supervisor.lock'), deadline);
    if (!current.isFile() || u64(current.dev) !== String(ownedLock.dev) || u64(current.ino) !== String(ownedLock.ino))
      fail('Excluded lock is not the actual newly acquired lock.');
  }
  const archiveRoot = path.join(control, 'authority-archive');
  const epochs = names(archiveRoot, deadline);
  listings.set(archiveRoot, epochs);
  for (const archiveEpoch of epochs) {
    if (!epoch(archiveEpoch) || archiveEpoch === binding.owner_epoch) fail('Archive epoch name invalid or reused.');
    const relativeRoot = `authority-archive/${archiveEpoch}`, fullRoot = path.join(archiveRoot, archiveEpoch);
    addDirectory(relativeRoot, fullRoot);
    checkNames(fullRoot, ['owner-record.json', 'publication-staging', 'publication-state.json', 'supervisor.lock']);
    const staging = path.join(fullRoot, 'publication-staging'); addDirectory(`${relativeRoot}/publication-staging`, staging);
    checkNames(staging, []);
    const files = new Map();
    for (const name of ['owner-record.json', 'publication-state.json', 'supervisor.lock']) {
      files.set(name, addFile(`${relativeRoot}/${name}`, path.join(fullRoot, name)));
    }
    const publication = validateArchive(files, archiveEpoch, location.project_identity);
    const { control_contract_sha256, runtime_contract_sha256 } = publication.binding;
    if (control_contract_sha256 !== expectedReleaseSha256 || runtime_contract_sha256 !== expectedProfileSha256)
      state.historicalBindings.push({ owner_epoch: archiveEpoch, control_contract_sha256, runtime_contract_sha256 });
    const record = archivedCoordinator(publication);
    if (record === null) continue;
    sourceRecords.set(record.relative, record.bytes);
    const parts = record.relative.split('/');
    for (let i = 1; i < parts.length; i++) {
      const directory = parts.slice(0, i).join('/');
      if (!sourceDirectories.has(directory)) sourceDirectories.set(directory, new Set());
      sourceDirectories.get(directory).add(parts[i]);
    }
  }
  if (!equal(top, sourceRecords.size ? withContracts : archiveOnly))
    fail('Exact retained-history control layout required.');
  for (const [relative, children] of sourceDirectories) {
    const full = path.join(control, relative);
    addDirectory(relative, full);
    checkNames(full, [...children].sort());
  }
  for (const [relative, expected] of sourceRecords) {
    const bytes = addFile(relative, path.join(control, relative));
    if (!bytes.equals(expected)) fail('Retained Coordinator execution record differs.');
  }
  state.entries.sort((a, b) => a.relative_path < b.relative_path ? -1 : a.relative_path > b.relative_path ? 1 : 0);
  const currentControl = stableStat(control, deadline);
  if (!sameStat(controlStat, currentControl) || !equal(names(control, deadline), top)) fail('Control root changed during inventory.');
  for (const { full, stat } of directories.values()) {
    const current = stableStat(full, deadline);
    if (!sameStat(stat, current) || !current.isDirectory()) fail('Retained directory changed during inventory.');
  }
  for (const file of state.files) verifyStableFile(file.full, file.stat, file.bytes, deadline);
  if (ownedLock === null && names(path.join(control, 'supervisor'), deadline).length) fail('Supervisor changed during inventory.');
  for (const [full, expected] of listings)
    if (!equal(names(full, deadline), expected)) fail('Retained directory members changed during inventory.');
  live(deadline);
  return freeze({ project_identity: location.project_identity, control_identity: identity(controlStat),
    entries: state.entries, byte_length: state.bytes, historical_bindings: state.historicalBindings });
}

export function validateRetainedHistoryEvidence(bytes, expected) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > 65536) fail('Retained-history evidence bounds invalid.');
  let value; try { value = parseStrictBytes(bytes, 65536); } catch { fail('Retained-history evidence invalid.'); }
  const keys = ['schema', 'policy_id', 'project_identity', 'binding', 'release_sha256', 'profile_sha256', 'channel_id', 'inventory_sha256'];
  if (canonical(value) !== Buffer.from(bytes).toString('utf8') || !exact(value, keys)
      || value.schema !== 'codedb-retained-history-evidence/v1' || value.policy_id !== RETAINED_HISTORY_POLICY_ID
      || !digest(value.release_sha256) || !digest(value.profile_sha256) || !/^[0-9a-f]{32}$/.test(value.channel_id)
      || !digest(value.inventory_sha256)) fail('Retained-history evidence schema invalid.');
  try { validateBinding(value.binding); } catch { fail('Retained-history evidence binding invalid.'); }
  if (expected && !keys.filter(k => k !== 'schema' && k !== 'policy_id').every(k => equal(value[k], expected[k])))
    fail('Retained-history evidence identity differs.');
  return freeze(value);
}
