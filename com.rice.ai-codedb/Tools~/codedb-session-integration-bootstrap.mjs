// Trusted local bootstrap only: pin expected material, then assemble the existing
// checker and source owner. No discovery, credential issuance, connect or launch.
import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { SessionClient } from './codedb-session-client.mjs';
import { createIntegrationChecker } from './codedb-session-integration-checker.mjs';
import { createIntegrationObservationOwner } from './codedb-session-integration-observation.mjs';
import { QUERY_ROUTES } from './codedb-session-business-adapter.mjs';
import { validateEndpoint } from './codedb-session-host-contract.mjs';
import { exact } from './codedb-session-resource-budget.mjs';
import { assertNoReparse, canonical, equal, hashBytes, validateDefinition, ContractError } from './codedb-session-contract.mjs';

const claimed = new WeakSet();
const groups = ['prerequisite', 'installed', 'configured'];
const fail = code => { throw new ContractError(code, code); };
const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
const copy = x => freeze(structuredClone(x));
const positive = x => Number.isSafeInteger(x) && x > 0;
const taskMaterial = file => path.resolve(file).split(/[\\/]/).some(part => part.toLowerCase() === '.ai');
const unchanged = (a, b) => ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(key => a[key] === b[key]);

export async function prepareIntegrationObservation(options, control) {
  if (!exact(options, ['authority', 'endpoint', 'client', 'inventory', 'admission', 'transport', 'controlEvidence', 'scope', 'policy'])
      || !(options.authority instanceof SessionAuthority) || !(options.client instanceof SessionClient)
      || !options.transport || typeof options.transport !== 'object'
      || !options.controlEvidence || typeof options.controlEvidence !== 'object'
      || typeof options.scope !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(options.scope)
      || !exact(options.inventory, ['input_revision', 'roots', 'files'])
      || !exact(options.inventory.roots, groups) || !exact(options.inventory.files, groups)
      || !exact(options.policy, ['checker', 'observation'])
      || !exact(options.policy.checker, ['maxFiles', 'maxFileBytes', 'maxTotalReadBytes'])
      || !Object.values(options.policy.checker).every(positive)
      || options.policy.checker.maxFileBytes > 2147483647 || options.policy.checker.maxTotalReadBytes > 2147483647
      || !exact(options.policy.observation, ['maxRecords', 'maxRecordBytes', 'maxRequestMs'])
      || !Object.values(options.policy.observation).every(positive)
      || options.policy.observation.maxRecords < 2 || options.policy.observation.maxRecordBytes > 65536
      || options.policy.observation.maxRequestMs > 15000)
    throw new TypeError('Exact trusted integration inventory, original owners and finite policies required.');
  const { authority, client, transport, controlEvidence, scope } = options;
  const endpoint = copy(options.endpoint), inventory = copy(options.inventory), admission = copy(options.admission), policy = copy(options.policy);
  validateEndpoint(endpoint);
  validateDefinition(inventory.input_revision, 'snapshot-wire', 'revision');
  validateDefinition(admission, 'publication-state', 'admission');
  if (admission.source_kind !== 'observation' || admission.operation_id !== null || admission.state !== 'Admitted') fail('BINDING_CONFLICT');
  if (!exact(control, ['deadline', 'signal']) || !Number.isFinite(control.deadline) || !(control.signal instanceof AbortSignal)
      || control.deadline - performance.now() > policy.observation.maxRequestMs)
    throw new TypeError('Original bounded deadline and AbortSignal required.');
  const request = Object.freeze({ deadline: control.deadline, signal: control.signal });
  const identity = authority.location.project_identity, binding = copy(authority.binding);
  const associated = () => {
    const held = client.authenticatedIdentity;
    return held && held.role === 'MCP' && held.project_identity === identity && equal(held.binding, binding)
      && held.endpoint_epoch === endpoint.endpoint_epoch && QUERY_ROUTES.every(route => held.scopes.includes(route));
  };
  const live = () => {
    if (authority.unavailable) fail('BACKEND_UNAVAILABLE');
    if (request.signal.aborted || performance.now() >= request.deadline) fail('STALE_OPERATION');
    if (!associated()) fail('BINDING_CONFLICT');
  };
  if (endpoint.project_identity !== identity || !equal(endpoint.binding, binding)) fail('BINDING_CONFLICT');
  live();
  const authenticated = copy(client.authenticatedIdentity);
  const relativeRoot = `contracts/${binding.control_contract_id}/v${binding.control_contract_version}/integration-targets/${binding.owner_epoch}`;
  const relative_path = `${relativeRoot}/target.json`, targetRoot = path.join(authority.location.control_root, relativeRoot);
  validateDefinition({ relative_path, revision: 1, sha256: '0'.repeat(64) }, 'publication-state', 'record_ref');
  assertNoReparse(authority.location.project_root, targetRoot);
  const seen = new Set([path.join(targetRoot, 'target.json').toLowerCase()]);
  let count = 1;
  for (const group of groups) {
    const root = inventory.roots[group], refs = inventory.files[group];
    if (typeof root !== 'string' || !path.isAbsolute(root) || taskMaterial(root)) fail('BINDING_CONFLICT');
    assertNoReparse(root, root);
    if (!Array.isArray(refs) || !refs.length || refs.length > policy.checker.maxFiles - count) fail('RESPONSE_TOO_LARGE');
    count += refs.length;
    for (const ref of refs) {
      validateDefinition(ref, 'publication-state', 'record_ref');
      const file = path.resolve(root, ref.relative_path), key = file.toLowerCase();
      assertNoReparse(root, file);
      if (taskMaterial(file) || seen.has(key)) fail('BINDING_CONFLICT');
      seen.add(key);
    }
  }
  const document = copy({ schema_version: 1, kind: 'codedb_integration_check_target', project_identity: identity, binding,
    input_revision: inventory.input_revision, files: inventory.files,
    mcp: { endpoint_epoch: authenticated.endpoint_epoch, credential_id: authenticated.credential_id } });
  const raw = Buffer.from(canonical(document));
  if (raw.length > Math.min(65536, policy.checker.maxFileBytes, policy.checker.maxTotalReadBytes)) fail('RESPONSE_TOO_LARGE');
  const target = copy({ target_ref: { relative_path, revision: 1, sha256: hashBytes(raw) }, input_revision: inventory.input_revision });
  if (claimed.has(authority)) fail('BUSY');
  claimed.add(authority); // any attempted pin remains claimed, including failure
  let checker = null, owner = null;
  try {
    live();
    await fs.mkdir(path.dirname(targetRoot), { recursive: true }); live();
    assertNoReparse(authority.location.project_root, targetRoot);
    await fs.mkdir(targetRoot); live();
    assertNoReparse(authority.location.project_root, targetRoot);
    const file = path.join(authority.location.control_root, relative_path);
    const handle = await fs.open(file, 'wx+', 0o600);
    try {
      live(); await handle.writeFile(raw); await handle.sync(); live();
      const before = await handle.stat(); live();
      if (!before.isFile() || before.size !== raw.length) fail('BINDING_CONFLICT');
      const readback = Buffer.alloc(raw.length); let at = 0;
      while (at < raw.length) {
        const { bytesRead } = await handle.read(readback, at, Math.min(65536, raw.length - at), at); live();
        if (!bytesRead) fail('BINDING_CONFLICT'); at += bytesRead;
      }
      assertNoReparse(authority.location.project_root, file);
      const held = await handle.stat(), selected = await fs.lstat(file); live();
      if (!selected.isFile() || !unchanged(before, held) || !unchanged(held, selected) || hashBytes(readback) !== target.target_ref.sha256)
        fail('BINDING_CONFLICT');
    } finally { await handle.close(); }
    live();
    checker = createIntegrationChecker({ authority, ...target, roots: inventory.roots, client, policy: policy.checker });
    owner = await createIntegrationObservationOwner({ authority, admission, transport, checker, controlEvidence, scope,
      policy: policy.observation }, request);
    live();
    return Object.freeze({ owner, target,
      close() { return owner.close(); },
      get quiesced() { return owner.quiesced; },
      get resources() { return Object.freeze({ target, owner: owner.resources }); }
    });
  } catch (error) {
    try { owner?.close(); } finally { checker?.close(); }
    throw error;
  }
}
