import { canonical, equal, validateBinding, ContractError } from './codedb-session-contract.mjs';

const keys = Object.freeze(['migration_id', 'project_identity', 'binding', 'previous_binding', 'deadline', 'roots', 'protected_paths']);
const exact = (value, names) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
const fail = (code, message = code) => { throw new ContractError(code, message); };
const clone = value => structuredClone(value);
const id = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const project = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const pathPart = value => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\\\0\r\n]/.test(value);

function validateRequest(input) {
  if (!exact(input, keys) || !id(input.migration_id) || !project(input.project_identity)
      || !Number.isFinite(input.deadline) || input.deadline <= 0 || !Array.isArray(input.roots)
      || input.roots.length === 0 || input.roots.length > 8 || !input.roots.every(pathPart)
      || !Array.isArray(input.protected_paths) || input.protected_paths.length > 128
      || !input.protected_paths.every(pathPart)) fail('INCOMPATIBLE_SCHEMA', 'Migration request is not exact.');
  try { validateBinding(input.binding); validateBinding(input.previous_binding); }
  catch (error) { fail(error.code || 'BINDING_CONFLICT', 'Migration binding is invalid.'); }
  if (input.binding.owner_epoch === input.previous_binding.owner_epoch)
    fail('BINDING_CONFLICT', 'Migration must change owner epoch.');
  return Object.freeze(clone(input));
}

function checkDrain(request, value) {
  if (!exact(value, ['migration_id', 'project_identity', 'previous_binding', 'service_quiesced', 'process_exited', 'lock_released'])
      || value.migration_id !== request.migration_id || value.project_identity !== request.project_identity
      || !equal(value.previous_binding, request.previous_binding)
      || value.service_quiesced !== true || value.process_exited !== true || value.lock_released !== true)
    fail('STOP_UNCONFIRMED', 'Old owner drain is not fully proven.');
  return Object.freeze(clone(value));
}

function checkInventory(value) {
  if (!exact(value, ['revision', 'entries']) || !Number.isSafeInteger(value.revision) || value.revision <= 0
      || !Array.isArray(value.entries) || value.entries.length > 128) fail('INCOMPATIBLE_SCHEMA', 'Inventory is not bounded.');
  const seen = new Set();
  for (const entry of value.entries) {
    if (!exact(entry, ['relative_path', 'kind', 'source_identity', 'byte_length', 'sha256'])
        || !pathPart(entry.relative_path) || !['file', 'directory'].includes(entry.kind)
        || !id(entry.source_identity) || !Number.isSafeInteger(entry.byte_length) || entry.byte_length < 0
        || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256) || seen.has(entry.relative_path))
      fail('INCOMPATIBLE_SCHEMA', 'Inventory entry is invalid.');
    seen.add(entry.relative_path);
  }
  return Object.freeze(clone(value));
}

export function createMigrationOwner(options = {}) {
  if (!exact(options, ['arbitration', 'oldOwner', 'inventory', 'journal', 'transfer'])
      || !options.arbitration || typeof options.arbitration.claim !== 'function'
      || !options.oldOwner || typeof options.oldOwner.drain !== 'function'
      || !options.inventory || typeof options.inventory.capture !== 'function'
      || !options.journal || typeof options.journal.append !== 'function'
      || !options.transfer || typeof options.transfer.copyVerify !== 'function' || typeof options.transfer.remove !== 'function')
    throw new TypeError('Explicit migration owner seams are required.');
  const active = new Map();
  const migrate = raw => {
    const request = validateRequest(raw), fingerprint = canonical(request), prior = active.get(request.migration_id);
    if (prior) {
      if (prior.fingerprint !== fingerprint) return Promise.reject(new ContractError('BINDING_CONFLICT', 'Migration id is already bound.'));
      return prior.promise;
    }
    const promise = (async () => {
      let claim = null, intentRef = null;
      try {
        claim = await options.arbitration.claim(clone(request));
        if (!claim || typeof claim.commit !== 'function' || typeof claim.release !== 'function') fail('BINDING_CONFLICT', 'Migration ownership is incomplete.');
        const drain = checkDrain(request, await options.oldOwner.drain(clone(request)));
        const first = checkInventory(await options.inventory.capture(clone(request)));
        const second = checkInventory(await options.inventory.capture(clone(request)));
        if (!equal(first, second)) fail('INVENTORY_CHANGED', 'Migration inventory did not stabilize.');
        intentRef = await options.journal.append({ kind: 'migration_intent', migration_id: request.migration_id,
          project_identity: request.project_identity, binding: clone(request.binding), previous_binding: clone(request.previous_binding),
          drain, inventory: first, protected_paths: [...request.protected_paths] });
        const copied = await options.transfer.copyVerify({ request: clone(request), inventory: first, journal_ref: clone(intentRef) });
        if (!exact(copied, ['migration_id', 'entries']) || copied.migration_id !== request.migration_id
            || !Array.isArray(copied.entries) || copied.entries.length !== first.entries.length) fail('COPY_UNCONFIRMED', 'Object-bound copy is incomplete.');
        const removed = await options.transfer.remove({ request: clone(request), inventory: first, copied: clone(copied), journal_ref: clone(intentRef) });
        if (!exact(removed, ['migration_id', 'absence']) || removed.migration_id !== request.migration_id || removed.absence !== true)
          fail('MIGRATION_UNCONFIRMED', 'Source absence is not proven.');
        const terminalRef = await options.journal.append({ kind: 'migration_terminal', migration_id: request.migration_id,
          project_identity: request.project_identity, binding: clone(request.binding), intent_ref: clone(intentRef), outcome: 'Completed' });
        const result = Object.freeze({ migration_id: request.migration_id, project_identity: request.project_identity,
          binding: clone(request.binding), intent_ref: clone(intentRef), terminal_ref: clone(terminalRef), outcome: 'Completed' });
        await claim.commit(result); return result;
      } catch (error) {
        if (claim && error?.code !== 'MIGRATION_UNCONFIRMED' && error?.code !== 'COPY_UNCONFIRMED') {
          try { await claim.release(error?.code || 'MIGRATION_FAILED'); } catch { /* retain original failure */ }
        }
        throw error;
      }
    })().finally(() => active.delete(request.migration_id));
    active.set(request.migration_id, { fingerprint, promise }); return promise;
  };
  return Object.freeze({ migrate, get resources() { return Object.freeze({ active: active.size }); } });
}
