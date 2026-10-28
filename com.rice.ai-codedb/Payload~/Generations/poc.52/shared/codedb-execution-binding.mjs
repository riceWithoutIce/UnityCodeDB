// Execution binding is supplied by authenticated management/runtime admission.
// It confines this child to that admission; it cannot authorize activation.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseCodedbInstanceManifest } from './codedb-instance-manifest-contract.mjs';

const fields = ['schema_version', 'kind', 'project_root', 'project_identity',
  'instance_root', 'instance_id', 'generation_id', 'generation_manifest_sha256',
  'runtime_contract_sha256', 'control_contract', 'lifecycle_id', 'action_id',
  'operation_id', 'activation_epoch'];
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const equalPath = (left, right) => path.resolve(left).replaceAll('\\', '/').toLowerCase()
  === path.resolve(right).replaceAll('\\', '/').toLowerCase();
const fail = detail => { throw new Error(`CodeDB execution binding ${detail}`); };
const object = (value, label) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object.`);
  return value;
};
const exact = (value, names, label) => {
  object(value, label);
  if (Object.keys(value).length !== names.length || names.some(name => !Object.hasOwn(value, name))) fail(`${label} has unexpected fields.`);
};

// JSON.parse alone silently accepts duplicate identity fields. Keep the same
// case-ambiguous-key rejection used by the existing PS strict reader.
export function parseExecutionJson(text) {
  if (typeof text !== 'string' || text.charCodeAt(0) === 0xfeff) fail('JSON encoding is invalid.');
  JSON.parse(text); // Validate the complete JSON grammar before token walking.
  let at = 0;
  const space = () => { while (/[ \t\r\n]/.test(text[at] ?? '') && at < text.length) at++; };
  const string = () => {
    const start = at++;
    while (at < text.length) {
      if (text[at] === '\\') { at += 2; continue; }
      if (text[at++] === '"') return JSON.parse(text.slice(start, at));
    }
    fail('JSON string is incomplete.');
  };
  const value = depth => {
    if (depth > 64) fail('JSON nesting is too deep.');
    space();
    if (text[at] === '"') return string();
    if (text[at] === '{') {
      at++; space(); const keys = new Set(), result = Object.create(null);
      if (text[at] === '}') { at++; return result; }
      while (at < text.length) {
        const name = string(), key = name.toLowerCase();
        if (keys.has(key)) fail(`JSON has duplicate or ambiguous field ${name}.`);
        keys.add(key); space(); at++; result[name] = value(depth + 1); space();
        if (text[at++] === '}') return result;
        space();
      }
    }
    if (text[at] === '[') {
      at++; space(); const result = [];
      if (text[at] === ']') { at++; return result; }
      while (at < text.length) {
        result.push(value(depth + 1)); space();
        if (text[at++] === ']') return result;
      }
    }
    const start = at;
    while (at < text.length && !/[ \t\r\n,}\]]/.test(text[at])) at++;
    return JSON.parse(text.slice(start, at));
  };
  return value(1);
}

function reviewedPath(root, file, label) {
  const relative = path.relative(root, file);
  if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) fail(`${label} escapes its root.`);
  let cursor = path.resolve(file);
  for (;;) {
    try { if (fs.lstatSync(cursor).isSymbolicLink()) fail(`${label} traverses a redirected path.`); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (equalPath(cursor, root)) break;
    const parent = path.dirname(cursor);
    if (parent === cursor) fail(`${label} has no contained root.`);
    cursor = parent;
  }
}

function readDocument(root, file, maximum, label) {
  reviewedPath(root, file, label);
  const size = fs.statSync(file).size;
  if (size <= 0 || size > maximum) fail(`${label} size is invalid.`);
  const bytes = fs.readFileSync(file);
  if (bytes.length <= 0 || bytes.length > maximum) fail(`${label} changed size.`);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  return { document: parseExecutionJson(text), bytes, text };
}

export function validateCodedbExecutionBinding(encoded, options) {
  if (typeof encoded !== 'string' || encoded.length === 0 || encoded.length > 24576
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) fail('is required as bounded base64 JSON.');
  const binding = parseExecutionJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(encoded, 'base64')));
  exact(binding, fields, 'document');
  if (binding.schema_version !== 1 || !['candidate', 'activated'].includes(binding.kind)) fail('schema or kind is invalid.');
  for (const name of ['project_identity', 'instance_id', 'generation_id', 'lifecycle_id']) if (typeof binding[name] !== 'string') fail(`${name} must be a string.`);
  for (const name of ['project_root', 'instance_root']) if (typeof binding[name] !== 'string' || !path.isAbsolute(binding[name])) fail(`${name} must be absolute.`);
  for (const name of ['generation_manifest_sha256', 'runtime_contract_sha256']) if (typeof binding[name] !== 'string' || !/^[0-9a-f]{64}$/.test(binding[name])) fail(`${name} is invalid.`);
  if (!/^[0-9a-f]{32}$/.test(binding.instance_id) || !/^poc\.[1-9][0-9]*$/.test(binding.generation_id)
      || !/^[A-Za-z0-9._-]{1,128}$/.test(binding.lifecycle_id)) fail('instance, generation or lifecycle identity is invalid.');
  for (const name of ['action_id', 'operation_id', 'activation_epoch']) {
    if (binding[name] !== null && (typeof binding[name] !== 'string' || !/^[0-9a-f]{32}$/.test(binding[name]))) fail(`${name} is invalid.`);
  }
  if (binding.kind === 'candidate' && (binding.activation_epoch !== null || !binding.action_id || !binding.operation_id)) fail('candidate must identify its original operation without an activation epoch.');
  if (binding.kind === 'activated' && !binding.activation_epoch) fail('activated context requires its committed epoch.');
  const contract = binding.control_contract;
  exact(contract, ['id', 'version', 'schema_version', 'sha256'], 'control contract');
  if (typeof contract.id !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(contract.id) || !Number.isSafeInteger(contract.version) || contract.version <= 0 || contract.version > 2147483647
      || contract.schema_version !== 1 || contract.sha256 !== hash(Buffer.from(['com.rice.ai-codedb', 'control-contract', contract.id, String(contract.version), '1'].join('\n')))) fail('control contract identity is invalid.');
  const root = path.resolve(binding.project_root), instanceRoot = path.join(root, 'AIWork/.runtime/codedb/instances', binding.instance_id);
  const generationRoot = path.join(root, 'AIWork/.runtime/codedb/host/generations', binding.generation_id);
  if (!equalPath(instanceRoot, binding.instance_root) || !equalPath(generationRoot, options.generationRoot)
      || options.projectRoot && !equalPath(root, options.projectRoot)
      || options.lifecycleId && binding.lifecycle_id !== options.lifecycleId) fail('does not match the admitted launch paths or lifecycle.');
  if (binding.project_identity !== 'sha256:' + hash(Buffer.from(root.replaceAll('\\', '/').replace(/\/$/, '').toLowerCase()))) fail('project identity is invalid.');
  reviewedPath(root, instanceRoot, 'instance root'); reviewedPath(root, generationRoot, 'generation root');
  for (const relative of ['config', 'index', 'logs', 'tmp', 'adapter', 'watch', 'leases']) reviewedPath(root, path.join(instanceRoot, relative), 'instance output');
  const generation = readDocument(root, path.join(generationRoot, 'generation-manifest.json'), 1024 * 1024, 'generation manifest');
  if (hash(generation.bytes) !== binding.generation_manifest_sha256 || generation.document.generation_id !== binding.generation_id
      || generation.document.managed_by !== 'com.rice.ai-codedb' || generation.document.schema_version !== 1) fail('generation closure identity differs.');
  const names = new Set();
  if (!Array.isArray(generation.document.files) || generation.document.files.length === 0) fail('generation file closure is missing.');
  for (const entry of generation.document.files) {
    if (!entry || typeof entry.path !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256)
        || entry.path.includes('\\') || entry.path.split('/').some(part => ['', '.', '..'].includes(part)) || names.has(entry.path.toLowerCase())) fail('generation file entry is invalid.');
    names.add(entry.path.toLowerCase());
    const file = path.resolve(generationRoot, entry.path); reviewedPath(generationRoot, file, 'generation file');
    if (fs.statSync(file).size > 16 * 1024 * 1024 || hash(fs.readFileSync(file)) !== entry.sha256) fail('generation file bytes differ.');
  }
  const projectionPath = 'shared/codedb-execution-binding-contract.json';
  if (!names.has(projectionPath)) fail('generation execution contract projection is absent.');
  const projection = readDocument(generationRoot, path.join(generationRoot, projectionPath), 64 * 1024, 'execution contract projection').document;
  exact(projection, ['schema_version', 'managed_by', 'control_contract'], 'execution contract projection');
  exact(projection.control_contract, ['id', 'version', 'schema_version', 'sha256'], 'projected control contract');
  if (projection.schema_version !== 1 || projection.managed_by !== 'com.rice.ai-codedb'
      || ['id', 'version', 'schema_version', 'sha256'].some(name => projection.control_contract[name] !== contract[name])) fail('control contract differs from its immutable generation.');
  const instance = readDocument(root, path.join(instanceRoot, 'instance.json'), 128 * 1024, 'instance manifest');
  const owner = parseCodedbInstanceManifest(instance.text);
  if (owner.schema_version !== 1 || owner.managed_by !== 'com.rice.ai-codedb' || owner.project_identity !== binding.project_identity
      || owner.instance_id !== binding.instance_id || owner.instance_relative_path !== `AIWork/.runtime/codedb/instances/${binding.instance_id}`
      || owner.generation_id !== binding.generation_id || owner.generation_manifest_sha256 !== binding.generation_manifest_sha256
      || owner.generation_relative_path !== `AIWork/.runtime/codedb/host/generations/${binding.generation_id}`
      || owner.package_version !== generation.document.package_version || owner.payload_version !== generation.document.payload_version
      || owner.payload_sequence !== generation.document.payload_sequence || owner.bootstrap_protocol !== generation.document.bootstrap_protocol
      || !['PROVISIONING', 'READY'].includes(owner.state)) fail('instance identity differs.');
  const worker = generation.document.files.find(entry => entry.path === 'wrapper/codedb-project-instance-worker.mjs');
  if (owner.worker_relative_path !== 'wrapper/codedb-project-instance-worker.mjs' || !worker || owner.worker_sha256 !== worker.sha256) fail('worker identity differs.');
  if (binding.kind === 'candidate') {
    if (!owner.originating_action || owner.originating_action.action_id !== binding.action_id || owner.originating_action.operation_id !== binding.operation_id) fail('candidate originating operation differs.');
  } else {
    const selection = readDocument(root, path.join(root, 'AIWork/.runtime/codedb/control/current-instance.json'), 64 * 1024, 'selection').document;
    const activation = readDocument(root, path.join(root, 'AIWork/.runtime/codedb/control/contracts', contract.id, `v${contract.version}`, 'activation.json'), 64 * 1024, 'activation').document;
    if (owner.state !== 'READY' || selection.schema_version !== 1 || selection.managed_by !== 'com.rice.ai-codedb'
        || selection.owner_identity_version !== 2 || selection.instance_relative_path !== owner.instance_relative_path
        || activation.schema_version !== 1 || activation.managed_by !== 'com.rice.ai-codedb'
        || selection.project_identity !== binding.project_identity || selection.instance_id !== binding.instance_id
        || selection.generation_id !== binding.generation_id || selection.activation_epoch !== binding.activation_epoch
        || selection.instance_manifest_sha256 !== hash(instance.bytes) || activation.activation_epoch !== binding.activation_epoch
        || activation.runtime_contract_sha256 !== binding.runtime_contract_sha256 || activation.project_identity !== binding.project_identity
        || !equalPath(activation.project_root, root) || activation.control_contract?.sha256 !== contract.sha256
        || activation.control_contract?.id !== contract.id || activation.control_contract?.version !== contract.version
        || activation.control_contract?.schema_version !== contract.schema_version
        || activation.publication_phase !== 'COMMITTED' || activation.current?.instance_id !== binding.instance_id
        || activation.current?.instance_manifest_sha256 !== hash(instance.bytes)
        || activation.current?.generation_id !== binding.generation_id
        || activation.current?.generation_manifest_sha256 !== binding.generation_manifest_sha256) fail('committed selection differs.');
  }
  return Object.freeze({ ...binding, project_root: root, instance_root: instanceRoot, generation_root: generationRoot });
}

export function assertExecutionPath(binding, actual, relative, label) {
  if (!equalPath(actual, path.join(binding.instance_root, relative))) fail(`${label} is not its bound instance output.`);
  reviewedPath(binding.project_root, actual, label);
}

export function createActivatedCodedbExecutionBinding(selection, controlContract) {
  // The stable bootstrap has already authenticated this exact selection and
  // the contract projection against its immutable generation closure.
  const activation = readDocument(selection.projectRoot, path.join(selection.projectRoot,
    'AIWork/.runtime/codedb/control/contracts', controlContract.id,
    `v${controlContract.version}`, 'activation.json'), 64 * 1024, 'activation').document;
  const document = {
    schema_version: 1, kind: 'activated', project_root: selection.projectRoot,
    project_identity: selection.projectIdentity, instance_root: selection.instanceRoot,
    instance_id: selection.instanceId, generation_id: selection.generationId,
    generation_manifest_sha256: selection.generationManifestSha256,
    runtime_contract_sha256: activation.runtime_contract_sha256,
    control_contract: controlContract, lifecycle_id: 'mcp-wrapper',
    action_id: null, operation_id: null, activation_epoch: selection.activationEpoch
  };
  const encoded = Buffer.from(JSON.stringify(document), 'utf8').toString('base64');
  validateCodedbExecutionBinding(encoded, { generationRoot: selection.generationRoot });
  return encoded;
}
