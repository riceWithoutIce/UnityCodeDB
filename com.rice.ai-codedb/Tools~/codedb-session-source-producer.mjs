// Trusted background source owner, never a Viewer/Manager request handler.
// Source content comes from the actual coordinator/checker. This module neither
// inspects installation nor infers Ready, starts services, or renews evidence.
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { exact } from './codedb-session-resource-budget.mjs';
import { canonical, equal, hashBytes, parseDocument, validateDefinition, ContractError } from './codedb-session-contract.mjs';

const owners = new WeakMap();
// Only retire() on an original source instance can create these short-lived
// capabilities. There is no public registration/import or wire credential.
const retirements = new WeakMap();
const fail = code => { throw new ContractError(code, code); };
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const copy = value => freeze(structuredClone(value));
const reference = fact => copy(Object.fromEntries(
  ['source_kind', 'operation_id', 'producer_epoch', 'source_revision', 'fact_sha256'].map(key => [key, fact[key]])));

function control(input) {
  if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline)
      || !(input.signal instanceof AbortSignal) || input.deadline - performance.now() > 2147483647)
    throw new TypeError('Original finite deadline and AbortSignal required.');
  return Object.freeze({ deadline: input.deadline, signal: input.signal });
}
function live(authority, request, closed) {
  if (closed || authority.unavailable) fail('BACKEND_UNAVAILABLE');
  if (request.signal.aborted || performance.now() >= request.deadline) fail('STALE_OPERATION');
}
function publication(authority, registration) {
  const current = parseDocument(authority.readPublicationBytes(), 'publication-state');
  if (current.project_identity !== registration.project_identity || !equal(current.binding, registration.binding)
      || !current.registrations.some(r => r.state === 'Active' && r.producer_epoch === registration.producer_epoch
        && r.registration_request.admission_id === registration.admission_id
        && r.registration_request.registration_request_id === registration.registration_request_id
        && r.registration_request.source_kind === registration.source_kind)) fail('OWNER_EPOCH_INVALIDATED');
  return current;
}

// Consumed by the fixed source admission owner after checking its own durable
// execution record. This proves local source closure/settlement only, never
// remote service quiescence, process exit, lock release or native qualification.
export function verifySessionSourceRetirement({ authority, admission, transport, evidence }) {
  const state = retirements.get(evidence);
  if (!state || state.authority !== authority || state.transport !== transport
      || !equal(state.admission, admission)) fail('BINDING_CONFLICT');
  state.check();
  publication(authority, state.registration);
  retirements.delete(evidence);
  return Object.freeze({ project_identity: authority.location.project_identity,
    binding: copy(authority.binding), admission_id: admission.admission_id });
}

// admission is an execution record verified by authority's existing bootstrap
// adapter, not a producer-issued grant. transport is its opaque authenticated
// source credential. Neither is derived from an Editor/Viewer role capability.
// A failed opening remains claimed: an uncertain registration cannot silently
// become a second producer in the same authority lifetime.
export async function createSessionSourceProducer(options, input) {
  if (!exact(options, ['authority', 'admission', 'transport']) || !(options.authority instanceof SessionAuthority)
      || !options.transport || typeof options.transport !== 'object')
    throw new TypeError('Original authority, verified execution admission and source transport required.');
  const { authority, transport } = options, admission = copy(options.admission), request = control(input);
  validateDefinition(admission, 'publication-state', 'admission');
  if (!['coordinator', 'observation'].includes(admission.source_kind) || admission.operation_id !== null
      || admission.state !== 'Admitted') fail('BINDING_CONFLICT');
  live(authority, request, false);
  let kinds = owners.get(authority);
  if (!kinds) { kinds = new Set(); owners.set(authority, kinds); }
  if (kinds.has(admission.source_kind)) fail('BUSY');
  kinds.add(admission.source_kind);
  const identity = authority.location.project_identity, binding = copy(authority.binding);
  const registrationRequest = copy({ schema_version: 1, kind: 'codedb_register_producer',
    project_identity: identity, binding, registration_request_id: randomBytes(16).toString('hex'),
    admission_id: admission.admission_id, source_kind: admission.source_kind, operation_id: null,
    expected_producer_epoch: admission.expected_producer_epoch });
  const bytes = Buffer.from(canonical(registrationRequest));
  parseDocument(bytes, 'source-wire');
  let admitted;
  try { admitted = await authority.admit(admission, request.deadline - performance.now()); }
  catch (error) {
    // BUSY on the initial admit is an explicit pre-commit rejection. Release
    // only this opening claim so the owner may make a later explicit attempt.
    // An admission/registration with unknown effects remains claimed.
    if (error?.code === 'BUSY') kinds.delete(admission.source_kind);
    throw error;
  }
  if (!equal(admitted, admission)) fail('BINDING_CONFLICT');
  live(authority, request, false);
  const registered = copy(await authority.register(bytes, transport, request.deadline - performance.now()));
  parseDocument(Buffer.from(canonical(registered)), 'source-wire');
  const { expected_producer_epoch, ...expected } = registrationRequest;
  if (!equal(registered, { ...expected, kind: 'codedb_producer_registered', producer_epoch: registered.producer_epoch }))
    fail('BINDING_CONFLICT');
  live(authority, request, false);
  publication(authority, registered);

  let closed = false, failed = false, inflight = null, revision = 0, lastRef = null, uncertain = false;
  let retirement = null, retirementControl = null, retirementState = 'None';
  const retireSource = authority.retire.bind(authority);
  const publish = (value, input) => {
    let request, document, raw;
    try {
      request = control(input); live(authority, request, closed || failed);
      if (inflight) fail('BUSY');
      if (!exact(value, ['content', 'observed_at'])) throw new TypeError('Exact source content and original observation time required.');
      validateDefinition(value.observed_at, 'snapshot-wire', 'time');
      // Preserve the caller's original observation time; publishing is not a
      // new observation. Capture content before the first asynchronous call.
      const factJson = canonical(value.content);
      const content = parseDocument(Buffer.from(factJson), 'source-content');
      if (content.kind !== `${admission.source_kind}_fact`) fail('BINDING_CONFLICT');
      if (revision >= Number.MAX_SAFE_INTEGER) fail('BUSY');
      document = copy({ schema_version: 1, kind: 'codedb_source_fact', project_identity: identity, binding,
        source_kind: admission.source_kind, operation_id: null, producer_epoch: registered.producer_epoch,
        source_revision: revision + 1, observed_at: value.observed_at,
        fact_json: factJson, fact_sha256: hashBytes(Buffer.from(factJson)) });
      raw = Buffer.from(canonical(document)); parseDocument(raw, 'source-wire');
      publication(authority, registered);
      live(authority, request, closed || failed);
    } catch (error) { return Promise.reject(error); }
    revision = document.source_revision;
    // There is no local Promise.race. The authority's own call can still time
    // out before its original authentication/writer settles; that case stays
    // explicitly unconfirmed and cannot become successful local quiescence.
    const task = (async () => {
      let accepted;
      try { accepted = await authority.acceptSource(raw, transport, request.deadline - performance.now()); }
      catch (error) {
        // These are explicit pre-commit rejections from the existing authority.
        // A later check may submit a new revision; this method never retries it.
        if (!['BUSY', 'BINDING_CONFLICT', 'INCOMPATIBLE_SCHEMA', 'RESPONSE_TOO_LARGE'].includes(error?.code)) {
          failed = true; uncertain = true;
        }
        throw error;
      }
      const expectedRef = reference(document);
      try {
        if (!equal(accepted, expectedRef)) fail('BINDING_CONFLICT');
        const current = publication(authority, registered);
        if (!current.accepted_sources.some(fact => equal(fact, document))) fail('BINDING_CONFLICT');
        lastRef = expectedRef;
      } catch (error) { failed = true; throw error; }
      // A committed fact is not a successful delivery to a closed/cancelled or
      // late caller. It remains attributable in the one authority publication.
      live(authority, request, closed || failed);
      return expectedRef;
    })();
    inflight = task;
    task.then(() => { inflight = null; }, () => { inflight = null; });
    return task;
  };
  const retire = input => {
    let request;
    try {
      request = control(input);
      if (retirement) {
        if (request.deadline !== retirementControl.deadline || request.signal !== retirementControl.signal)
          fail('BINDING_CONFLICT');
        return retirement;
      }
      live(authority, request, false);
    } catch (error) { return Promise.reject(error); }
    retirementControl = request; closed = true; retirementState = 'Closing';
    // Publish is closed synchronously. Retain this task before calling any
    // injected authority verifier; a repeated failure cannot create a new try.
    retirement = Promise.resolve().then(async () => {
      if (inflight) await inflight.catch(() => {});
      if (uncertain || inflight) fail('BACKEND_UNAVAILABLE');
      live(authority, request, false);
      publication(authority, registered);
      const evidence = Object.freeze(Object.create(null));
      const check = () => {
        live(authority, request, false);
        if (!closed || inflight || uncertain || retirementState !== 'Verifying') fail('BACKEND_UNAVAILABLE');
      };
      retirements.set(evidence, { authority, admission, transport, registration: registered, check });
      retirementState = 'Verifying';
      try {
        check();
        await retireSource(admission.admission_id, evidence, request.deadline - performance.now());
        live(authority, request, false);
        const current = parseDocument(authority.readPublicationBytes(), 'publication-state');
        if (!current.admissions.some(a => a.admission_id === admission.admission_id && a.state === 'Retired')
            || !current.registrations.some(r => r.producer_epoch === registered.producer_epoch
              && r.registration_request.admission_id === admission.admission_id && r.state === 'Retired'))
          fail('BINDING_CONFLICT');
        retirementState = 'Retired'; return Object.freeze({ status: 'Retired', admission_id: admission.admission_id });
      } finally { retirements.delete(evidence); }
    }).catch(error => { retirementState = 'Unconfirmed'; throw error; });
    return retirement;
  };
  return Object.freeze({
    publish,
    retire,
    close() { closed = true; return Object.freeze({ status: 'Closed' }); },
    get quiesced() {
      const settled = () => { if (uncertain) fail('BACKEND_UNAVAILABLE'); };
      return inflight ? inflight.then(settled, settled) : Promise.resolve().then(settled);
    },
    get registration() { return registered; },
    get lastRef() { return lastRef; },
    get resources() { return Object.freeze({ closed, failed, inflight: Number(inflight !== null || uncertain), sourceRevision: revision,
      settlement: uncertain ? 'Unconfirmed' : inflight ? 'Pending' : 'Settled', retirement: retirementState }); }
  });
}
