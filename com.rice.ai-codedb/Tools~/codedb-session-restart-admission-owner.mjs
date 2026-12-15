// Adapter between the trusted migration owner and the existing startup gate.
// It does not perform migration, process drain, archive, deletion or authority
// creation. A caller cannot supply a JSON capability or a migration receipt;
// the migration owner is invoked here and its completed result is checked before
// the existing opaque startup-admission capability is issued.
import { performance } from 'node:perf_hooks';
import { createStartupAdmission, captureStartupInventory } from './codedb-session-startup-admission.mjs';
import { canonical, equal, hashBytes, ContractError, locateProject, validateBinding, validateDefinition } from './codedb-session-contract.mjs';

const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key)
    && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value')
    && Object.getOwnPropertyDescriptor(value, key).enumerable === true);
const fail = (code, message) => { throw new ContractError(code, message); };
const id = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const digest = value => hashBytes(Buffer.from(canonical(value)));
const live = deadline => {
  if (!Number.isFinite(deadline) || performance.now() >= deadline)
    fail('BINDING_CONFLICT', 'Original migration deadline expired.');
};
// Capture plain bounded data without invoking getters/toJSON. No caller-owned
// request/policy object survives across the first asynchronous boundary.
function copy(value) {
  let nodes = 0;
  function visit(v, depth) {
    if (++nodes > 4096 || depth > 16) throw new TypeError('Startup input capacity exceeded.');
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'string' && v.length <= 4096) return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (!v || typeof v !== 'object' || ![Object.prototype, null, Array.prototype].includes(Object.getPrototypeOf(v)))
      throw new TypeError('Plain finite startup input required.');
    const array = Array.isArray(v), keys = Reflect.ownKeys(v);
    if (array ? v.length > 512 || keys.length !== v.length + 1 : keys.length > 32)
      throw new TypeError('Startup input member limit exceeded.');
    const result = array ? [] : {};
    for (const key of array ? Array.from({ length: v.length }, (_, i) => String(i)) : keys) {
      const descriptor = Object.getOwnPropertyDescriptor(v, key);
      if (typeof key !== 'string' || !descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable)
        throw new TypeError('Startup input must contain data properties.');
      Object.defineProperty(result, key, { value: visit(descriptor.value, depth + 1), enumerable: true });
    }
    return Object.freeze(result);
  }
  return visit(value, 0);
}

function validateInput(input) {
  if (!exact(input, ['request', 'projectRoot', 'evidence', 'verify', 'policy']))
    throw new TypeError('Exact migration-to-startup input is required.');
  if (!(input.evidence instanceof Uint8Array) || input.evidence.length === 0 || input.evidence.length > 262144)
    throw new TypeError('Bounded original exit/archive evidence is required.');
  if (typeof input.verify !== 'function') throw new TypeError('Trusted startup evidence verifier is required.');
  const request = copy(input.request), policy = copy(input.policy), evidence = Buffer.from(input.evidence);
  const pathPart = v => typeof v === 'string' && v.length > 0 && !/[\\\0\r\n]/.test(v);
  if (!exact(request, ['migration_id', 'project_identity', 'binding', 'previous_binding', 'deadline', 'roots', 'protected_paths'])
      || !id(request.migration_id) || !Array.isArray(request.roots) || request.roots.length < 1
      || request.roots.length > 8 || !request.roots.every(pathPart)
      || !Array.isArray(request.protected_paths) || request.protected_paths.length > 128
      || !request.protected_paths.every(pathPart))
    fail('INCOMPATIBLE_SCHEMA', 'Exact bounded migration request required.');
  validateBinding(request.binding); validateBinding(request.previous_binding);
  if (request.binding.owner_epoch === request.previous_binding.owner_epoch)
    fail('BINDING_CONFLICT', 'Migration must change owner epoch.');
  if (!exact(policy, ['maxEntries', 'maxBytes', 'maxFileBytes'])
      || !Object.values(policy).every(v => Number.isSafeInteger(v) && v > 0)
      || policy.maxEntries > 512 || policy.maxBytes > 33 * 1024 * 1024 || policy.maxFileBytes > 4 * 1024 * 1024)
    throw new TypeError('Bounded startup inventory policy required.');
  const location = locateProject(input.projectRoot);
  if (location.project_identity !== request.project_identity)
    fail('BINDING_CONFLICT', 'Migration project differs from the actual startup project.');
  return Object.freeze({ request, projectRoot: location.project_root, evidence, verify: input.verify, policy });
}

function validateMigrationResult(request, result) {
  const keys = ['migration_id', 'project_identity', 'binding', 'intent_ref', 'terminal_ref', 'outcome'];
  if (!exact(result, keys) || result.outcome !== 'Completed'
      || result.migration_id !== request.migration_id
      || result.project_identity !== request.project_identity
      || !equal(result.binding, request.binding))
    fail('BINDING_CONFLICT', 'Completed migration result is not bound to the requested epoch.');
  validateDefinition(result.intent_ref, 'publication-state', 'record_ref');
  validateDefinition(result.terminal_ref, 'publication-state', 'record_ref');
  return copy(result);
}

function startupVerifier(input, result) {
  const expectedBinding = Object.freeze({ migration_id: input.request.migration_id,
    migration_request_sha256: digest(input.request), migration_result_sha256: digest(result) });
  return async challenge => {
    live(input.request.deadline);
    if (challenge.project_identity !== input.request.project_identity || challenge.mode !== 'Migration'
        || !equal(challenge.binding, input.request.binding) || !equal(challenge.previous_binding, input.request.previous_binding)
        || challenge.deadline > input.request.deadline || challenge.evidence_sha256 !== hashBytes(input.evidence))
      fail('BINDING_CONFLICT', 'Startup challenge differs from original migration.');
    const { inventory, evidence, deadline, ...startup } = challenge;
    const expected = copy({ ...startup, ...expectedBinding });
    // The trusted verifier must check the original evidence against these
    // original journal refs/request. Merely echoing the old startup challenge
    // is insufficient. This adapter does not establish their real provenance.
    const receipt = await input.verify({ ...structuredClone(challenge), evidence: Buffer.from(evidence),
      migration_request: copy(input.request), migration_result: copy(result) });
    live(input.request.deadline);
    if (!exact(receipt, Object.keys(expected)) || !equal(receipt, expected))
      fail('BINDING_CONFLICT', 'Original migration evidence receipt is not fully bound.');
    return startup;
  };
}

function fingerprint(input) {
  // Function identity is checked separately in the active map. The byte hash
  // keeps equivalent-looking JSON from replacing original proof bytes.
  return canonical({ request: input.request, projectRoot: input.projectRoot,
    evidence_sha256: hashBytes(input.evidence), evidence_length: input.evidence.length,
    policy: input.policy });
}

// One owner seam: migration completion is the only source allowed to qualify a
// restart/migration admission. It coalesces equivalent calls by migration_id,
// but never retries a failed migration or manufactures a replacement token.
export function createRestartAdmissionOwner(options = {}) {
  if (!exact(options, ['migrationOwner', 'inventoryCapture', 'admissionFactory'])
      || !options.migrationOwner || typeof options.migrationOwner.migrate !== 'function'
      || typeof options.inventoryCapture !== 'function'
      || typeof options.admissionFactory !== 'function')
    throw new TypeError('Explicit migration, inventory and startup-admission seams are required.');
  const migrate = options.migrationOwner.migrate.bind(options.migrationOwner);
  const capture = options.inventoryCapture, issue = options.admissionFactory;
  let retained = null, pending = false;
  const prepare = raw => {
    const input = validateInput(raw), request = input.request;
    const signature = fingerprint(input);
    const previous = retained;
    if (previous) {
      if (previous.signature !== signature || previous.verify !== input.verify)
        return Promise.reject(new ContractError('BINDING_CONFLICT', 'Migration id is already bound to another startup request.'));
      return previous.promise;
    }
    live(request.deadline);
    // Retain before invoking injected owners, including synchronous reentry.
    pending = true;
    const promise = Promise.resolve().then(async () => {
      live(request.deadline);
      const result = validateMigrationResult(request, copy(await migrate(copy(request))));
      // The migration owner result is deliberately not accepted as an
      // inventory snapshot. Capture the current retained tree through the
      // trusted local port and let createStartupAdmission capture it again at
      // issuance; any change is therefore rejected by the existing gate.
      const deadline = request.deadline;
      live(deadline);
      const inventory = copy(await capture({ projectRoot: input.projectRoot, deadline, policy: input.policy }));
      live(deadline);
      if (!inventory || inventory.project_identity !== request.project_identity)
        fail('BINDING_CONFLICT', 'Migration project identity differs from retained inventory.');
      const token = await issue({
        projectRoot: input.projectRoot,
        binding: copy(request.binding),
        previousBinding: copy(request.previous_binding),
        mode: 'Migration',
        inventory,
        evidence: Buffer.from(input.evidence),
        verify: startupVerifier(input, result),
        deadline,
        policy: input.policy
      });
      live(deadline);
      if (!token || typeof token !== 'object' || Array.isArray(token) || Reflect.ownKeys(token).length !== 0)
        throw new TypeError('Startup admission factory must return an opaque empty capability.');
      return token;
    }).finally(() => { pending = false; });
    retained = { signature, verify: input.verify, promise };
    return promise;
  };
  return Object.freeze({ prepare, get resources() { return Object.freeze({ pending: Number(pending), retained: Number(retained !== null) }); } });
}

export function createDefaultRestartAdmissionOwner(migrationOwner) {
  return createRestartAdmissionOwner({ migrationOwner,
    inventoryCapture: captureStartupInventory, admissionFactory: createStartupAdmission });
}
