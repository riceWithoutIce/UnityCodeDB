// Trusted background-source admission owner. Two fixed sources, one tenure.
// Owns durable source-execution records and their independent opaque transports;
// not a business queue, lifecycle verifier, service-stop owner or native qualifier.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { verifySessionSourceRetirement } from './codedb-session-source-producer.mjs';
import { exact } from './codedb-session-resource-budget.mjs';
import { locateProject, validateBinding, validateDefinition, assertNoReparse,
  canonical, equal, hashBytes, parseDocument, ContractError } from './codedb-session-contract.mjs';

const claimed = new WeakSet();
const sources = Object.freeze(['coordinator', 'observation']);
const recordLimit = 4096;
const fail = code => { throw new ContractError(code, 'Original background source admission required.'); };
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const copy = value => freeze(structuredClone(value));
const unchanged = (a, b) => ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(k => a[k] === b[k]);

/** Create before authority assembly, then bind the one real authority. Only the
 * fixed-source verifiers below are supplied: callers must not fill the other bootstrap
 * requirements with success stubs. There is no wire/JSON credential import.
 * Synchronous filesystem work is bounded to two <=4KiB execution records.
 */
export function createSourceAdmissionOwner(options) {
  if (!exact(options, ['projectRoot', 'binding'])) fail('INCOMPATIBLE_SCHEMA');
  validateBinding(options.binding);
  const binding = copy(options.binding), location = locateProject(options.projectRoot);
  const relativeRoot = `contracts/${binding.control_contract_id}/v${binding.control_contract_version}/background-sources/${binding.owner_epoch}`;
  const root = path.join(location.control_root, relativeRoot);
  let authority = null, closed = false;
  const records = new Map();
  const live = () => {
    if (closed || !authority || authority.unavailable) fail('BACKEND_UNAVAILABLE');
  };
  const control = input => {
    if (!exact(input, ['deadline', 'signal']) || !Number.isFinite(input.deadline)
        || input.deadline - performance.now() > 2147483647 || !(input.signal instanceof AbortSignal))
      fail('INCOMPATIBLE_SCHEMA');
    live();
    if (input.signal.aborted || performance.now() >= input.deadline) fail('STALE_OPERATION');
  };
  const identity = input => {
    live();
    if (input?.location?.project_root !== location.project_root
        || input.location.control_root !== location.control_root
        || input.location.project_identity !== location.project_identity || !equal(input.binding, binding))
      fail('BINDING_CONFLICT');
  };
  const current = () => {
    live();
    const publication = parseDocument(authority.readPublicationBytes(), 'publication-state');
    if (publication.project_identity !== location.project_identity || !equal(publication.binding, binding)) fail('BINDING_CONFLICT');
    return publication;
  };
  const readRecord = row => {
    assertNoReparse(location.project_root, row.file);
    const before = fs.lstatSync(row.file);
    if (!before.isFile() || !unchanged(before, row.stat)) fail('BINDING_CONFLICT');
    const fd = fs.openSync(row.file, 'r');
    try {
      if (!unchanged(fs.fstatSync(fd), row.stat)) fail('BINDING_CONFLICT');
      const bytes = Buffer.alloc(row.bytes.length + 1);
      let count = 0;
      while (count < bytes.length) {
        const n = fs.readSync(fd, bytes, count, bytes.length - count, count);
        if (!n) break; count += n;
      }
      assertNoReparse(location.project_root, row.file);
      if (count !== row.bytes.length || !unchanged(fs.fstatSync(fd), row.stat)
          || !unchanged(fs.lstatSync(row.file), row.stat)
          || hashBytes(bytes.subarray(0, count)) !== row.admission.execution_ref.sha256) fail('BINDING_CONFLICT');
    } finally { fs.closeSync(fd); }
    live();
  };
  const verifiers = Object.freeze({
    verifyExecution(input) {
      identity(input);
      const admission = input.execution;
      validateDefinition(admission, 'publication-state', 'admission');
      const row = records.get(admission.source_kind);
      if (!row || row.state !== 'Prepared' || !equal(row.admission, admission)) fail('BINDING_CONFLICT');
      readRecord(row);
      return Object.freeze({ project_identity: location.project_identity, binding, admission: copy(row.admission) });
    },
    verifyProducer(input) {
      identity(input);
      const document = parseDocument(Buffer.from(canonical(input.document)), 'source-wire');
      const row = records.get(document.source_kind);
      if (!row || row.state !== 'Prepared' || input.transport !== row.transport
          || document.project_identity !== location.project_identity || !equal(document.binding, binding)
          || document.operation_id !== null) fail('BINDING_CONFLICT');
      readRecord(row);
      const publication = current();
      if (document.kind === 'codedb_register_producer') {
        if (document.admission_id !== row.admission.admission_id || document.expected_producer_epoch !== null
            || !(publication.admissions.some(a => a.state === 'Admitted' && equal(a, row.admission))
              || row.registration && equal(row.registration, document)
                && publication.registrations.some(r => r.state === 'Active' && equal(r.registration_request, row.registration))))
          fail('BINDING_CONFLICT');
        // Capture the first exact registration attempt. Unknown publication is
        // never permission for a different registration or replacement epoch.
        if (row.registration && !equal(row.registration, document)) fail('BINDING_CONFLICT');
        row.registration ??= copy(document);
      } else if (document.kind === 'codedb_source_fact') {
        if (!row.registration || !publication.registrations.some(r => r.state === 'Active'
            && r.producer_epoch === document.producer_epoch && equal(r.registration_request, row.registration)))
          fail('BINDING_CONFLICT');
      } else fail('BINDING_CONFLICT');
      return Object.freeze({ project_identity: location.project_identity, binding, document: copy(document) });
    },
    verifyRetirement(input) {
      identity(input);
      const row = [...records.values()].find(r => r.admission?.admission_id === input.admissionId);
      if (!row || row.state !== 'Prepared' || !row.registration) fail('BINDING_CONFLICT');
      readRecord(row);
      return verifySessionSourceRetirement({ authority, admission: row.admission,
        transport: row.transport, evidence: input.evidence });
    }
  });
  return Object.freeze({
    verifiers,
    bind(original) {
      if (closed || authority || !(original instanceof SessionAuthority) || claimed.has(original)
          || original.location.project_root !== location.project_root || !equal(original.binding, binding)
          || original.unavailable) fail('BINDING_CONFLICT');
      authority = original; claimed.add(original);
    },
    issue(sourceKind, input) {
      control(input);
      if (!sources.includes(sourceKind)) fail('INCOMPATIBLE_SCHEMA');
      if (records.has(sourceKind) || current().admissions.some(a => a.source_kind === sourceKind)) fail('BUSY');
      const row = { state: 'Unconfirmed', registration: null };
      // Keep a failed/partial claim. Never overwrite its record or create a
      // second producer automatically, even if a caller saw only an error.
      records.set(sourceKind, row);
      const admissionId = randomBytes(16).toString('hex');
      const execution = { schema_version: 1, kind: 'codedb_background_source_execution',
        project_identity: location.project_identity, binding, admission_id: admissionId,
        source_kind: sourceKind, operation_id: null, expected_producer_epoch: null, state: 'Admitted' };
      const bytes = Buffer.from(canonical(execution));
      if (bytes.length > recordLimit) fail('RESPONSE_TOO_LARGE');
      const relative_path = `${relativeRoot}/${sourceKind}.json`, file = path.join(root, `${sourceKind}.json`);
      const admission = copy({ admission_id: admissionId, source_kind: sourceKind, operation_id: null,
        expected_producer_epoch: null, execution_ref: { relative_path, revision: 1, sha256: hashBytes(bytes) }, state: 'Admitted' });
      validateDefinition(admission, 'publication-state', 'admission');
      control(input); assertNoReparse(location.project_root, root);
      fs.mkdirSync(root, { recursive: true });
      control(input); assertNoReparse(location.project_root, root);
      const fd = fs.openSync(file, 'wx+', 0o600);
      let stat;
      try {
        control(input); fs.writeFileSync(fd, bytes); control(input); fs.fsyncSync(fd); control(input);
        stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size !== bytes.length) fail('BINDING_CONFLICT');
        assertNoReparse(location.project_root, file);
        if (!unchanged(fs.lstatSync(file), stat)) fail('BINDING_CONFLICT');
      } finally { fs.closeSync(fd); }
      Object.assign(row, { file, stat, bytes, admission, transport: Object.freeze(Object.create(null)) });
      readRecord(row); control(input); row.state = 'Prepared';
      return Object.freeze({ authority, admission, transport: row.transport });
    },
    close() { closed = true; },
    get resources() {
      return Object.freeze({ bound: authority !== null, closed, claimed: records.size,
        prepared: [...records.values()].filter(r => r.state === 'Prepared').length,
        unconfirmed: [...records.values()].filter(r => r.state === 'Unconfirmed').length });
    }
  });
}
