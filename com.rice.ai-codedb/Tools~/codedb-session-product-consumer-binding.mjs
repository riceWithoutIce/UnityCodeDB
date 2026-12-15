import { canonical, equal, ContractError } from './codedb-session-contract.mjs';

const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const copy = value => {
  const clone = structuredClone(value);
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
  return freeze(clone);
};
const fail = (code, message = code) => { throw new ContractError(code, message); };
const DESCRIPTOR_KEYS = Object.freeze(['project_identity', 'binding', 'runtime_root', 'provider_identity', 'query_profile', 'artifact_sha256', 'source_sha256']);

// Trusted local identity fence, not an authenticated session/membership owner.
// It owns no queue, process, reconnect, role, or backend bootstrap claim.
export function createProductConsumerBinding(options = {}) {
  if (!exact(options, ['locator', 'projectIdentity', 'binding', 'descriptor', 'composition'])
      || !options.locator || typeof options.locator.resolve !== 'function'
      || typeof options.projectIdentity !== 'string' || !options.binding
      || !exact(options.descriptor, DESCRIPTOR_KEYS)
      || !options.composition || typeof options.composition.dispatch !== 'function'
      || !options.composition.endpoint || options.composition.endpoint.project_identity !== options.projectIdentity
      || !equal(options.composition.endpoint.binding, options.binding))
    throw new TypeError('Exact product locator, binding and composition are required.');

  const locator = options.locator, composition = options.composition;
  const resolve = locator.resolve.bind(locator), forward = composition.dispatch.bind(composition);
  const projectIdentity = options.projectIdentity, binding = copy(options.binding);
  const identity = copy(resolve(projectIdentity, binding));
  if (!identity || identity.project_identity !== projectIdentity || !equal(identity.binding, binding))
    fail('BINDING_CONFLICT', 'Published product identity does not match the consumer binding.');
  const descriptor = copy(options.descriptor);
  if (descriptor.project_identity !== identity.project_identity || !equal(descriptor.binding, identity.binding)
      || descriptor.runtime_root !== identity.runtime_root || !equal(descriptor.provider_identity, identity.provider_identity)
      || descriptor.query_profile !== identity.query_profile || descriptor.artifact_sha256 !== identity.artifact_sha256
      || descriptor.source_sha256 !== identity.source_sha256)
    fail('BINDING_CONFLICT', 'Trusted backend descriptor does not match the published product identity.');
  const fingerprint = canonical(identity);
  let closed = false, invalidated = null;
  const live = () => {
    if (closed) fail('BACKEND_UNAVAILABLE', 'Product consumer binding is closed.');
    if (invalidated) throw invalidated;
    try {
      const current = resolve(projectIdentity, binding);
      if (canonical(current) !== fingerprint) fail('BINDING_CONFLICT', 'Product identity changed during consumer use.');
    } catch (error) { invalidated = error; throw error; }
  };
  const dispatch = async request => {
    live();
    if (!request || typeof request !== 'object' || Array.isArray(request)) fail('INCOMPATIBLE_SCHEMA', 'Consumer request is required.');
    if (Object.hasOwn(request, 'project_identity') && request.project_identity !== projectIdentity)
      fail('BINDING_CONFLICT', 'Consumer request belongs to another project.');
    if (Object.hasOwn(request, 'binding') && !equal(request.binding, binding))
      fail('BINDING_CONFLICT', 'Consumer request belongs to another binding.');
    // Await the ORIGINAL owner: invalidation cannot settle or release its work.
    const result = await forward(copy({ ...request, project_identity: projectIdentity, binding }));
    live();
    return result;
  };
  return Object.freeze({
    identity,
    descriptor,
    dispatch,
    close() { closed = true; return Object.freeze({ status: 'Closed' }); },
    get resources() { return Object.freeze({ closed, queue_count: 0, process_count: 0, locator_epoch: identity.locator_epoch }); }
  });
}
