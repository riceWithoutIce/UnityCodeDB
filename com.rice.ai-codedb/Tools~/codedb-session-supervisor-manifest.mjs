// Called only by the original authority after its writer exits, with its lock
// still held. File metadata is archive evidence, never execution permission.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { equal, ContractError } from './codedb-session-contract.mjs';

const names = ['supervisor.lock', 'owner-record.json', 'publication-state.json', 'publication-staging'];
const fail = () => { throw new ContractError('BINDING_CONFLICT', 'Original supervisor is not stable and archive-admissible.'); };
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const identity = stat => {
  if (![stat.dev, stat.ino].every(v => typeof v === 'bigint' && v >= 0n && v <= 18446744073709551615n)) fail();
  return { dev: String(stat.dev), ino: String(stat.ino) };
};
const same = (a, b) => equal(identity(a), identity(b)) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };

// Original cleanup order, isolated solely so fake tests can prove capture errors
// still close the original lock and writer uncertainty never releases it.
export async function finishOriginalAuthorityRelease({ terminate, capture, close }) {
  await terminate();
  try { return capture === null ? undefined : capture(); }
  finally { close(); }
}

// The explicit system seam supports filesystem-free development tests. Product
// composition uses the native default and never obtains these values from wire.
export function captureOriginalSupervisorManifest({ root, lock, ownerBytes, projectIdentity, binding, deadline }, system = fs, clock = performance.now.bind(performance)) {
  const live = () => { if (!Number.isFinite(deadline) || clock() >= deadline) fail(); };
  const stat = full => { live(); const result = system.lstatSync(full, { bigint: true }); if (result.isSymbolicLink()) fail(); identity(result); return result; };
  function entries(directory) {
    const dir = system.opendirSync(directory, { bufferSize: 3 }); const found = [];
    try { for (let entry; (entry = dir.readSync()) !== null;) { live(); if (found.length === 4) fail(); found.push(entry.name); } }
    finally { dir.closeSync(); }
    return found.sort();
  }
  live();
  if (typeof root !== 'string' || !Buffer.isBuffer(ownerBytes) || !ownerBytes.length) fail();
  const initialRoot = stat(root), originalLock = system.fstatSync(lock, { bigint: true });
  if (!initialRoot.isDirectory() || !originalLock.isFile() || !equal(entries(root), [...names].sort())) fail();
  const members = []; const buffers = new Map(), originals = new Map();
  for (const name of names) {
    const full = path.join(root, name), initial = stat(full); originals.set(name, initial);
    if (name === 'publication-staging') {
      if (!initial.isDirectory() || entries(full).length || !same(initial, stat(full))) fail();
      members.push({ relative_path: name, kind: 'directory', identity: identity(initial), byte_length: 0, sha256: null });
      continue;
    }
    if (!initial.isFile() || initial.size <= 0n || initial.size > 4194304n) fail();
    if (name === 'supervisor.lock' && !same(initial, originalLock)) fail();
    const fd = system.openSync(full, 'r'); let bytes;
    try {
      if (!same(initial, system.fstatSync(fd, { bigint: true }))) fail();
      const buffer = Buffer.alloc(Number(initial.size) + 1); let count = 0;
      while (count < buffer.length) {
        live(); const read = system.readSync(fd, buffer, count, buffer.length - count, null);
        if (!read) break; count += read;
      }
      if (count !== Number(initial.size) || !same(initial, system.fstatSync(fd, { bigint: true })) || !same(initial, stat(full))) fail();
      bytes = buffer.subarray(0, count);
    } finally { system.closeSync(fd); }
    buffers.set(name, bytes);
    members.push({ relative_path: name, kind: 'file', identity: identity(initial), byte_length: bytes.length, sha256: hash(bytes) });
  }
  if (!buffers.get('supervisor.lock').equals(ownerBytes) || !buffers.get('owner-record.json').equals(ownerBytes)) fail();
  let owner;
  try { owner = JSON.parse(ownerBytes.toString('utf8')); } catch { fail(); }
  if (owner.kind !== 'codedb_owner_record' || owner.project_identity !== projectIdentity || !equal(owner.binding, binding)) fail();
  // Check all earlier objects again after the last read, while the original lock
  // is still held. A changed directory entry is not silently recaptured.
  if (!same(initialRoot, stat(root)) || !equal(entries(root), [...names].sort()) || !same(originalLock, system.fstatSync(lock, { bigint: true }))) fail();
  for (const member of members) {
    const current = stat(path.join(root, member.relative_path));
    if (!same(originals.get(member.relative_path), current)) fail();
    if (member.kind === 'directory' && (!current.isDirectory() || entries(path.join(root, member.relative_path)).length)) fail();
    if (member.kind === 'file' && (!current.isFile() || current.size !== BigInt(member.byte_length))) fail();
  }
  live(); return freeze({ root_identity: identity(initialRoot), members });
}
