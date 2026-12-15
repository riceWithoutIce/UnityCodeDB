// Local trusted-owner port. It neither drains processes nor archives/removes
// files. Migration/exit owners must finish those effects before issuing this
// single-use capability; no session request can construct it from JSON.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { exact } from './codedb-session-resource-budget.mjs';
import { locateProject, validateBinding, assertNoReparse, canonical, equal, hashBytes, reject } from './codedb-session-contract.mjs';
import { captureRetainedHistoryInventory, validateRetainedHistoryEvidence } from './codedb-session-retained-history.mjs';

const capabilities = new WeakMap();
const consumed = new WeakMap();
const fail = text => reject('BINDING_CONFLICT', text);
const live = deadline => {
  if (!Number.isFinite(deadline) || performance.now() >= deadline) fail('Startup admission original deadline expired.');
};
function limits(value) {
  if (!exact(value, ['maxEntries', 'maxBytes', 'maxFileBytes'])
      || !Object.values(value).every(v => Number.isSafeInteger(v) && v > 0)
      || value.maxEntries > 512 || value.maxBytes > 33 * 1024 * 1024 || value.maxFileBytes > 4 * 1024 * 1024)
    throw new TypeError('Bounded trusted inventory limits required.');
  return Object.freeze({ ...value });
}

// Explicit inventory of one known control root, not legacy discovery. The
// trusted owner compares every retained path with its reviewed journal/receipt.
export function captureStartupInventory({ projectRoot, deadline, policy }) {
  const location = locateProject(projectRoot);
  return capture(location, deadline, limits(policy));
}
function capture(location, deadline, policy, ownedLock = null) {
  live(deadline);
  assertNoReparse(location.project_root, location.control_root);
  const entries = []; let total = 0;
  function walk(directory, prefix) {
    live(deadline); assertNoReparse(location.project_root, directory);
    const handle = fs.opendirSync(directory, { bufferSize: 3 });
    try {
      for (let entry; (entry = handle.readSync()) !== null;) {
        live(deadline);
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        const full = path.join(directory, entry.name);
        if (ownedLock && relative === 'supervisor/supervisor.lock') {
          const stat = fs.lstatSync(full, { bigint: true });
          if (!stat.isFile() || String(stat.dev) !== String(ownedLock.dev) || String(stat.ino) !== String(ownedLock.ino))
            fail('Original newly acquired lock identity changed.');
          continue;
        }
        if (entries.length >= policy.maxEntries) fail('Startup retained inventory entry limit exceeded.');
        assertNoReparse(location.project_root, full);
        const stat = fs.lstatSync(full);
        if (!prefix && (!['supervisor', 'contracts', 'authority-archive'].includes(entry.name) || !stat.isDirectory()))
          fail('Unknown control-root material is not startup-admissible.');
        if (prefix === 'supervisor') fail('Authority must retain no old active files; explicit owner archive required.');
        if (stat.isDirectory()) {
          entries.push({ relative_path: relative, kind: 'directory', dev: stat.dev, ino: stat.ino });
          walk(full, relative);
        } else if (stat.isFile()) {
          if (stat.size > policy.maxFileBytes || total + stat.size > policy.maxBytes)
            fail('Startup retained inventory byte limit exceeded.');
          const fd = fs.openSync(full, 'r');
          let bytes;
          try {
            const initial = fs.fstatSync(fd);
            if (initial.dev !== stat.dev || initial.ino !== stat.ino || initial.size !== stat.size)
              fail('Retained inventory file changed before read.');
            bytes = Buffer.alloc(stat.size + 1); let count = 0;
            while (count < bytes.length) {
              live(deadline); const read = fs.readSync(fd, bytes, count, bytes.length - count, null);
              if (!read) break; count += read;
            }
            const final = fs.fstatSync(fd), current = fs.lstatSync(full);
            if (count !== stat.size || final.dev !== stat.dev || final.ino !== stat.ino
                || final.size !== stat.size || final.mtimeMs !== stat.mtimeMs || final.ctimeMs !== stat.ctimeMs
                || current.dev !== stat.dev || current.ino !== stat.ino || current.size !== stat.size)
              fail('Retained inventory file changed during read.');
            bytes = bytes.subarray(0, count);
          } finally { fs.closeSync(fd); }
          total += bytes.length;
          entries.push({ relative_path: relative, kind: 'file', dev: stat.dev, ino: stat.ino,
            byte_length: bytes.length, sha256: hashBytes(bytes) });
        } else fail('Retained material must be an ordinary file/directory.');
        live(deadline);
      }
    } finally { handle.closeSync(); }
  }
  const rootStat = fs.lstatSync(location.authority_root);
  if (!rootStat.isDirectory()) fail('Explicit authority directory required.');
  walk(location.control_root, '');
  entries.sort((a, b) => a.relative_path < b.relative_path ? -1 : a.relative_path > b.relative_path ? 1 : 0);
  live(deadline);
  return Object.freeze({ project_identity: location.project_identity,
    entries: Object.freeze(entries.map(Object.freeze)), byte_length: total });
}

export function createStartupAdmission({ projectRoot, binding, previousBinding, mode, inventory,
  evidence, verify, deadline, policy }) {
  const location = locateProject(projectRoot);
  validateBinding(binding); validateBinding(previousBinding); live(deadline);
  // One local verification window, never reset at consume/recheck. This is a
  // postcondition check, not a new allowance for migration discovery/effects.
  deadline = Math.min(deadline, performance.now() + 5000);
  if (!['Restart', 'Migration'].includes(mode) || previousBinding.owner_epoch === binding.owner_epoch
      || typeof verify !== 'function' || !(evidence instanceof Uint8Array) || !evidence.length || evidence.length > 262144)
    throw new TypeError('Explicit original exit/archive evidence and trusted verifier required.');
  if (mode === 'Restart' && !equal({ ...previousBinding, owner_epoch: binding.owner_epoch }, binding))
    fail('Normal restart cannot change the execution binding.');
  const checked = limits(policy), actual = capture(location, deadline, checked);
  if (!equal(inventory, actual)) fail('Expected retained inventory differs.');
  const token = Object.freeze(Object.create(null));
  capabilities.set(token, { location, binding: structuredClone(binding), previousBinding: structuredClone(previousBinding),
    mode, inventory: structuredClone(actual), evidence: Buffer.from(evidence), verify, deadline, policy: checked,
    capture: ownedLock => capture(location, deadline, checked, ownedLock) });
  return token;
}

// RetainedHistory is a separate current-admission capability. It does not
// accept a previous binding or reuse the original-exit factory above.
export function createRetainedHistoryAdmission({ projectRoot, binding, inventory, evidence, verify,
  expectedReleaseSha256, expectedProfileSha256, channelId, deadline, policy }) {
  const location = locateProject(projectRoot); validateBinding(binding); live(deadline);
  deadline = Math.min(deadline, performance.now() + 5000);
  if (typeof verify !== 'function' || !(evidence instanceof Uint8Array) || !evidence.length || evidence.length > 65536)
    throw new TypeError('Bound retained-history evidence and trusted verifier required.');
  const checked = limits(policy);
  const captureCurrent = ownedLock => captureRetainedHistoryInventory({ projectRoot: location.project_root, binding,
    expectedReleaseSha256, expectedProfileSha256, deadline, policy: checked,
    ownedLock: ownedLock === null ? null : { dev: ownedLock.dev, ino: ownedLock.ino } });
  const actual = captureCurrent(null);
  if (!equal(inventory, actual)) fail('Expected retained-history inventory differs.');
  const document = validateRetainedHistoryEvidence(Buffer.from(evidence), {
    project_identity: location.project_identity, binding, release_sha256: expectedReleaseSha256,
    profile_sha256: expectedProfileSha256, channel_id: channelId,
    inventory_sha256: hashBytes(Buffer.from(canonical(actual)))
  });
  const token = Object.freeze(Object.create(null));
  capabilities.set(token, { location, binding: structuredClone(binding), previousBinding: null,
    mode: 'RetainedHistory', inventory: structuredClone(actual), evidence: Buffer.from(evidence), verify,
    deadline, policy: checked, capture: captureCurrent, retainedDocument: structuredClone(document) });
  return token;
}

// SessionAuthority consumes before acquiring ownership. The verifier is the
// actual exit/migration owner, not this filesystem port or a wire caller. Its
// receipt binds the raw original proof/journal bytes AND current retained tree.
export async function consumeStartupAdmission(token, location, binding) {
  const state = capabilities.get(token);
  if (!state) fail('Unissued or already consumed startup admission.');
  capabilities.delete(token);
  live(state.deadline);
  if (state.location.project_root !== location.project_root || !equal(state.binding, binding))
    fail('Startup capability belongs to another project or epoch.');
  const inventory = state.capture(null);
  if (!equal(inventory, state.inventory)) fail('Retained material changed after qualification.');
  const challenge = crypto.randomBytes(16).toString('hex');
  const expected = { project_identity: location.project_identity, binding: structuredClone(binding),
    previous_binding: structuredClone(state.previousBinding), mode: state.mode, challenge,
    inventory_sha256: hashBytes(Buffer.from(canonical(inventory))), evidence_sha256: hashBytes(state.evidence) };
  // A caller timeout never authorizes a replacement verifier or writer. This
  // read-only verifier receives no filesystem/process effect capability.
  let timer;
  const work = Promise.resolve().then(() => state.verify({ ...structuredClone(expected), inventory: structuredClone(inventory),
    evidence: Buffer.from(state.evidence), deadline: state.deadline }));
  let receipt;
  try {
    receipt = await Promise.race([work, new Promise((_, rejectPromise) => {
      timer = setTimeout(() => {
        try { fail('Original startup evidence verifier did not settle before its deadline.'); }
        catch (error) { rejectPromise(error); }
      }, Math.max(1, Math.ceil(state.deadline - performance.now())));
    })]);
  } finally { clearTimeout(timer); }
  live(state.deadline);
  if (!exact(receipt, Object.keys(expected)) || !equal(receipt, expected))
    fail('Original exit/archive verifier receipt is not fully bound.');
  if (!equal(state.capture(null), state.inventory))
    fail('Retained material changed during original evidence verification.');
  const lease = Object.freeze(Object.create(null)); consumed.set(lease, state);
  return lease;
}

export function recheckStartupAdmission(lease, location, binding, ownedLock) {
  const state = consumed.get(lease);
  if (!state) fail('Invalid startup admission lease.');
  consumed.delete(lease); live(state.deadline);
  if (state.location.project_root !== location.project_root || !equal(state.binding, binding)
      || !equal(state.capture(ownedLock), state.inventory))
    fail('Startup inventory changed before publication-owner creation.');
}
