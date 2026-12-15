import { canonical, equal, validateBinding, ContractError } from './codedb-session-contract.mjs';
import { selectBackendRelease } from './codedb-session-backend-release.mjs';
import { validateBackendDescriptor } from './codedb-session-controlled-launcher.mjs';

const fail = (code, message = code) => { throw new ContractError(code, message); };
const clone = value => structuredClone(value);
const frozenCopy = value => {
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
  return freeze(clone(value));
};
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const identity = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const binding = value => { try { validateBinding(value); return true; } catch { return false; } };

const IDENTITY_KEYS = Object.freeze(['project_identity', 'binding', 'runtime_root', 'provider_identity',
  'query_profile', 'artifact_sha256', 'source_sha256', 'locator_epoch']);
const RETIREMENT_KEYS = Object.freeze(['migration_id', 'project_identity', 'previous_binding', 'service_quiesced',
  'process_exited', 'lock_released', 'source_archived']);
const REQUEST_KEYS = Object.freeze(['identity', 'previous_binding', 'retirement']);

function validateIdentity(value) {
  if (!exact(value, IDENTITY_KEYS) || !identity(value.project_identity) || !binding(value.binding)
      || typeof value.runtime_root !== 'string' || value.runtime_root.length === 0 || value.runtime_root.length > 4096
      || !exact(value.provider_identity, ['provider_id', 'version', 'commit', 'executable_sha256'])
      || value.provider_identity.provider_id !== 'rice/codedb-controlled'
      || value.provider_identity.version !== '0.5.0-controlled-v1'
      || typeof value.provider_identity.commit !== 'string' || !/^[a-f0-9]{40}$/.test(value.provider_identity.commit)
      || !hash(value.provider_identity.executable_sha256) || value.query_profile !== 'codedb-deterministic-v1'
      || value.artifact_sha256 !== value.provider_identity.executable_sha256
      || !hash(value.source_sha256) || !id(value.locator_epoch))
    fail('INCOMPATIBLE_SCHEMA', 'Product runtime identity is not exact.');
  return frozenCopy(value);
}

// Pure mapping from a fixed release/v2 and its exact backend descriptor. Hash
// selection is not disk verification, Editor/native qualification or admission.
export function selectProductIdentity(options) {
  if (!exact(options, ['release', 'descriptor', 'locatorEpoch'])
      || !exact(options.release, ['root', 'manifestBytes', 'manifestSha256'])
      || !exact(options.descriptor, ['runtime_root', 'context', 'query_profile'])) fail('INCOMPATIBLE_SCHEMA');
  const release = selectBackendRelease(options.release), descriptor = frozenCopy(options.descriptor), c = descriptor.context;
  if (!c || !equal(c.provider_identity, release.manifest.provider.identity)
      || descriptor.query_profile !== release.manifest.provider.query_profile) fail('BINDING_CONFLICT');
  validateBackendDescriptor(descriptor, { provider_identity: release.manifest.provider.identity });
  return validateIdentity({ project_identity: c.project_identity, binding: c.binding, runtime_root: descriptor.runtime_root,
    provider_identity: release.manifest.provider.identity, query_profile: descriptor.query_profile,
    artifact_sha256: release.artifacts.provider.sha256, source_sha256: release.manifest.source_sha256,
    locator_epoch: options.locatorEpoch });
}

function validateRetirement(value, projectIdentity, previousBinding) {
  if (!exact(value, RETIREMENT_KEYS) || !id(value.migration_id) || value.project_identity !== projectIdentity
      || !equal(value.previous_binding, previousBinding) || value.service_quiesced !== true
      || value.process_exited !== true || value.lock_released !== true || value.source_archived !== true)
    fail('STOP_UNCONFIRMED', 'Previous product owner has not fully retired.');
  return Object.freeze(clone(value));
}

function validateRequest(raw) {
  if (!exact(raw, REQUEST_KEYS)) fail('INCOMPATIBLE_SCHEMA', 'Product locator request is not exact.');
  const next = validateIdentity(raw.identity);
  const previous = raw.previous_binding === null ? null : raw.previous_binding;
  if (previous !== null && !binding(previous)) fail('BINDING_CONFLICT', 'Previous product binding is invalid.');
  const retirement = validateRetirement(raw.retirement, next.project_identity, previous);
  return Object.freeze({ identity: next, previous_binding: previous === null ? null : clone(previous), retirement });
}

// A narrow product locator owner. It owns one published identity and has no
// process, queue, migration effect, or consumer lifecycle side effects.
export function createProductLocator(options = {}) {
  if (!exact(options, ['store', 'journal']) || !options.store || typeof options.store.read !== 'function'
      || typeof options.store.publish !== 'function' || !options.journal || typeof options.journal.append !== 'function')
    throw new TypeError('Explicit product locator store and journal are required.');
  let current = null, closed = false, publishing = null;
  const live = () => { if (closed) fail('BACKEND_UNAVAILABLE', 'Product locator is closed.'); };
  const read = () => {
    live(); const value = options.store.read();
    if (value === null || value === undefined) return null;
    return validateIdentity(value);
  };
  const publish = raw => {
    live(); const request = validateRequest(raw), fingerprint = canonical(request);
    if (publishing) {
      if (publishing.fingerprint !== fingerprint) return Promise.reject(new ContractError('BUSY', 'Locator publication is pending.'));
      return publishing.promise;
    }
    const promise = (async () => {
      const existing = read();
      if (existing !== null) {
        if (equal(existing, request.identity)) return existing;
        if (request.previous_binding === null || !equal(existing.binding, request.previous_binding))
          fail('BINDING_CONFLICT', 'Published identity does not match the retired owner.');
      } else if (request.previous_binding !== null) {
        fail('STALE_OPERATION', 'Retirement refers to an absent owner.');
      }
      const journalRef = await options.journal.append({ kind: 'product_identity_publish',
        project_identity: request.identity.project_identity, binding: clone(request.identity.binding),
        previous_binding: request.previous_binding === null ? null : clone(request.previous_binding),
        retirement: clone(request.retirement) });
      const published = await options.store.publish({ identity: clone(request.identity), journal_ref: clone(journalRef) });
      if (!published || !equal(published, request.identity)) fail('BINDING_CONFLICT', 'Published identity differs.');
      current = request.identity;
      return current;
    })().finally(() => { publishing = null; });
    publishing = { fingerprint, promise }; return promise;
  };
  return Object.freeze({
    read,
    publish,
    resolve(projectIdentity, expectedBinding = null) {
      live(); const value = read();
      if (value === null || value.project_identity !== projectIdentity) fail('BACKEND_UNAVAILABLE', 'No current product identity.');
      if (expectedBinding !== null && !equal(value.binding, expectedBinding)) fail('BINDING_CONFLICT', 'Stale product identity.');
      return value;
    },
    close() { closed = true; return Object.freeze({ status: 'Closed' }); },
    get resources() { return Object.freeze({ closed, published: current !== null, pending: publishing !== null }); }
  });
}

// Coordinates an already Running installed backend with the locator without
// taking ownership of process, listener, credential, queue or locator lifecycle.
// The locator remains the sole publication owner and validates retirement.
export function createProductPublicationGate(options = {}) {
  if (!exact(options, ['installed', 'locator']) || !options.installed
      || typeof options.installed.productIdentityFor !== 'function'
      || !options.installed.backend || typeof options.installed.backend !== 'object'
      || !options.locator || typeof options.locator.publish !== 'function')
    throw new TypeError('Installed backend and product locator are required.');
  const installed = options.installed, backend = installed.backend, locator = options.locator;
  let closed = false;
  const publish = input => {
    if (closed) return Promise.reject(new ContractError('BACKEND_UNAVAILABLE', 'Publication gate is closed.'));
    if (!exact(input, ['locatorEpoch', 'previous_binding', 'retirement']))
      return Promise.reject(new ContractError('INCOMPATIBLE_SCHEMA', 'Exact publication input required.'));
    let resources;
    try { resources = backend.resources; } catch (error) { return Promise.reject(error); }
    if (!resources?.runtime || resources.runtime.phase !== 'Running')
      return Promise.reject(new ContractError('BACKEND_UNAVAILABLE', 'Installed backend is not Running.'));
    let identity;
    try { identity = installed.productIdentityFor(input.locatorEpoch); }
    catch (error) { return Promise.reject(error); }
    try {
      return Promise.resolve(locator.publish({ identity, previous_binding: input.previous_binding, retirement: input.retirement }));
    } catch (error) {
      return Promise.reject(error);
    }
  };
  return Object.freeze({
    publish,
    close() { closed = true; return Object.freeze({ status: 'Closed' }); },
    get resources() { return Object.freeze({ closed }); }
  });
}
