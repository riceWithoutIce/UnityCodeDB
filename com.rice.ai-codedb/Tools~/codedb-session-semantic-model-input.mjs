// Trusted local input owner. No default IO, download, model decoder, Provider
// or qualification promotion. Only the original verified bytes may transfer.
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { equal, hashBytes, parseStrictBytes, ContractError } from './codedb-session-contract.mjs';
import { validateDeadlineProof } from './codedb-session-lifecycle.mjs';
import { validateControlledProviderIdentity } from './codedb-session-controlled-retirement.mjs';

const held = new WeakMap(), win = path.win32;
const names = Object.freeze(['tokenizer.json', 'model.safetensors', 'config.json']);
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const positive = v => Number.isSafeInteger(v) && v > 0;
const hex = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) && v.length === 64;
const fail = code => { throw new ContractError(code, code); };
const copy = value => {
  const result = structuredClone(value);
  const freeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } };
  freeze(result); return result;
};
function checkedPath(p, maximum) {
  if (typeof p !== 'string' || p.length > maximum || !/^[A-Za-z]:\\/.test(p) || win.normalize(p) !== p
      || /[\x00-\x1f\x7f<>"|?*]/.test(p) || p.slice(2).includes(':')
      || new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(p)) !== p
      || p.slice(3) && p.slice(3).split('\\').some(s => !s || s === '.' || s === '..' || /[. ]$/.test(s)
        || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s))) fail('INCOMPATIBLE_SCHEMA');
  return p;
}

export function createSemanticModelInputVerifier(options) {
  const policyKeys = ['maxPathChars', 'maxAncestorEntries', 'maxManifestBytes', 'maxFileBytes', 'maxTotalBytes'];
  if (!exact(options, ['authority', 'target', 'hostSourceId', 'policy', 'adapters', 'clock'])
      || !(options.authority instanceof SessionAuthority) || !exact(options.policy, policyKeys)
      || !policyKeys.every(k => positive(options.policy[k])) || !exact(options.adapters, ['inspectPath', 'readBoundedFile'])
      || !['inspectPath', 'readBoundedFile'].every(k => typeof options.adapters[k] === 'function')
      || !options.clock || typeof options.clock.check !== 'function'
      || typeof options.hostSourceId !== 'string' || !/^[0-9a-f]{32}$/.test(options.hostSourceId))
    throw new TypeError('Original authority, fixed target, finite input policy and trusted bounded IO required.');
  const authority = options.authority, originalTarget = options.target;
  validateControlledProviderIdentity(originalTarget?.provider_identity);
  if (!originalTarget || originalTarget.project_identity !== authority.location.project_identity
      || !equal(originalTarget.binding, authority.binding)) throw new TypeError('Current target authority required.');
  const policy = copy(options.policy), target = copy({ project_identity: originalTarget.project_identity,
    binding: originalTarget.binding, provider_identity: originalTarget.provider_identity, input_root: originalTarget.input_root });
  checkedPath(target.input_root, policy.maxPathChars);
  const adapters = Object.freeze({ ...options.adapters }), clock = options.clock;
  const context = copy({ project_identity: target.project_identity, binding: target.binding, provider_identity: target.provider_identity,
    host_source_id: options.hostSourceId, profile: 'controlled-semantic-query-v1', input_root: target.input_root });
  let busy = false, started = false, failed = false, completed = false;
  function current() {
    if (failed || authority.unavailable || authority.location.project_identity !== target.project_identity
        || !equal(authority.binding, target.binding) || originalTarget.project_identity !== target.project_identity
        || !equal(originalTarget.binding, target.binding) || !equal(originalTarget.provider_identity, target.provider_identity)
        || originalTarget.input_root !== target.input_root) fail('CAPABILITY_UNAVAILABLE');
  }
  const verify = input => {
    if (busy) return Promise.reject(new ContractError('BUSY', 'Original input IO is still unsettled.'));
    if (started || failed) return Promise.reject(new ContractError('CAPABILITY_UNAVAILABLE', 'Original input owner is single-use.'));
    started = true; busy = true;
    let deadline, signal, proof;
    try {
      if (!exact(input, ['modelRoot', 'manifestSha256', 'manifestBytes', 'evidenceRef', 'deadline', 'deadlineProof', 'signal'])
          || !hex(input.manifestSha256) || !positive(input.manifestBytes) || input.manifestBytes > policy.maxManifestBytes
          || typeof input.evidenceRef !== 'string' || !input.evidenceRef.length || Buffer.byteLength(input.evidenceRef) > 256
          || /[\x00-\x20\x7f]/.test(input.evidenceRef) || !Number.isFinite(input.deadline)
          || !(input.signal instanceof AbortSignal)) fail('INCOMPATIBLE_SCHEMA');
      checkedPath(input.modelRoot, policy.maxPathChars);
      validateDeadlineProof(input.deadlineProof);
      deadline = input.deadline; signal = input.signal; proof = copy(input.deadlineProof);
    } catch (e) { failed = true; busy = false; return Promise.reject(e); }
    const captured = copy({ modelRoot: input.modelRoot, manifestSha256: input.manifestSha256,
      manifestBytes: input.manifestBytes, evidenceRef: input.evidenceRef });
    const check = () => { current(); if (signal.aborted || performance.now() >= deadline || !clock.check(proof)) fail('STALE_OPERATION'); };
    const work = (async () => {
      check();
      const manifestPath = win.join(captured.modelRoot, 'model-manifest.json');
      const inspections = new Map();
      const add = (initial, kind) => {
        for (let p = initial; ; p = win.dirname(p)) {
          checkedPath(p, policy.maxPathChars);
          const key = p.toLowerCase();
          if (inspections.has(key) && inspections.get(key).kind !== kind) fail('BINDING_CONFLICT');
          if (!inspections.has(key)) {
            if (inspections.size >= policy.maxAncestorEntries) fail('CAPABILITY_UNAVAILABLE');
            inspections.set(key, { path: p, kind });
          }
          if (win.dirname(p) === p) break;
          kind = 'Directory';
        }
      };
      add(captured.modelRoot, 'Directory'); add(manifestPath, 'File');
      for (const name of names) add(win.join(captured.modelRoot, name), 'File');
      for (const entry of inspections.values()) {
        check(); const observed = await adapters.inspectPath(entry.path, Object.freeze({ deadline, signal })); check();
        if (!exact(observed, ['kind', 'reparse', 'real_path']) || observed.kind !== entry.kind || observed.reparse !== false
            || typeof observed.real_path !== 'string' || observed.real_path.toLowerCase() !== entry.path.toLowerCase())
          fail('BINDING_CONFLICT');
      }
      const read = async (p, maximum, size, sha256) => {
        check(); const bytes = await adapters.readBoundedFile(p, Object.freeze({ maxBytes: maximum, deadline, signal })); check();
        if (!(bytes instanceof Uint8Array) || bytes.length !== size || bytes.length > maximum) fail('BINDING_CONFLICT');
        // Own a stable copy before hashing. The primitive may retain/mutate its
        // returned buffer; that never changes the bytes later passed to native.
        const owned = Buffer.from(bytes);
        if (hashBytes(owned) !== sha256) fail('BINDING_CONFLICT');
        return owned;
      };
      const manifestBytes = await read(manifestPath, policy.maxManifestBytes, captured.manifestBytes, captured.manifestSha256);
      const manifest = parseStrictBytes(manifestBytes, policy.maxManifestBytes);
      // Model release facts are fixed before the child creates its index.
      // The actual runtime index revision belongs only to the worker receipt.
      if (!exact(manifest, ['profile', 'generation', 'rows', 'dims', 'files'])
          || manifest.profile !== 'controlled-semantic-model-v2' || typeof manifest.generation !== 'string'
          || !/^[A-Za-z0-9._:-]{1,128}$/.test(manifest.generation)
          || !['rows', 'dims'].every(k => positive(manifest[k])) || !exact(manifest.files, names)) fail('INCOMPATIBLE_SCHEMA');
      let total = 0;
      for (const name of names) {
        const file = manifest.files[name];
        if (!exact(file, ['bytes', 'sha256']) || !positive(file.bytes) || file.bytes > policy.maxFileBytes || !hex(file.sha256)) fail('INCOMPATIBLE_SCHEMA');
        total += file.bytes;
        if (!Number.isSafeInteger(total) || total > policy.maxTotalBytes) fail('CAPABILITY_UNAVAILABLE');
      }
      const files = [], factsFiles = [];
      for (const name of names) {
        const file = manifest.files[name], bytes = await read(win.join(captured.modelRoot, name), policy.maxFileBytes, file.bytes, file.sha256);
        if (name !== 'model.safetensors') {
          const json = parseStrictBytes(bytes, policy.maxFileBytes);
          if (!json || typeof json !== 'object' || Array.isArray(json)) fail('INCOMPATIBLE_SCHEMA');
        }
        files.push(Object.freeze({ name, bytes })); factsFiles.push({ name, bytes: bytes.length, sha256: file.sha256 });
      }
      check();
      const facts = copy({ ...context, model_manifest_sha256: captured.manifestSha256, model_input_bytes: total,
        model_generation: manifest.generation, rows: manifest.rows, dimensions: manifest.dims,
        deadline_proof: proof, files: factsFiles, evidence_ref: captured.evidenceRef });
      const capsule = Object.freeze({ facts });
      held.set(capsule, { authority, target, context, current, facts, manifestBytes, files, taken: false });
      completed = true; return capsule;
    })().catch(e => { failed = true; throw e; }).finally(() => { busy = false; });
    // The caller may stop waiting, but the original IO keeps its busy ownership
    // until its actual promise settles. No retry can overlap an unknown read.
    return new Promise((resolve, reject) => {
      let done = false, timer;
      const finish = (fn, value) => { if (done) return; done = true; clearTimeout(timer); signal.removeEventListener('abort', abort); fn(value); };
      const abort = () => { failed = true; finish(reject, new ContractError('STALE_OPERATION', 'Original input operation expired or cancelled.')); };
      const arm = () => {
        if (!done) timer = setTimeout(wake, Math.max(1, Math.min(2147483647, Math.ceil(deadline - performance.now()))));
      };
      const wake = () => {
        if (done) return;
        // A timer is a wakeup, not proof of expiry. Early/fractional wakes and
        // the platform's maximum wait retain the same original cutoffs.
        try { check(); arm(); } catch (e) { failed = true; finish(reject, e); }
      };
      signal.addEventListener('abort', abort, { once: true });
      arm();
      work.then(value => finish(resolve, value), e => finish(reject, e));
      if (signal.aborted || performance.now() >= deadline) abort();
    });
  };
  return Object.freeze({ verify, get resources() { return Object.freeze({ busy, started, failed, completed }); } });
}

function requireRecord(capsule, expected) {
  const record = held.get(capsule);
  if (!record || !exact(expected, ['authority', 'target', 'hostSourceId']) || expected.authority !== record.authority)
    throw new TypeError('Original verified semantic input capsule required.');
  record.current();
  const t = expected.target;
  if (!t || t.project_identity !== record.target.project_identity || !equal(t.binding, record.target.binding)
      || !equal(t.provider_identity, record.target.provider_identity) || t.input_root !== record.target.input_root
      || expected.hostSourceId !== record.context.host_source_id) fail('BINDING_CONFLICT');
  return record;
}
export function requireVerifiedSemanticInput(capsule, expected) { return requireRecord(capsule, expected).facts; }
export function takeVerifiedSemanticBytes(capsule, expected) {
  const record = requireRecord(capsule, expected);
  if (record.taken) fail('CAPABILITY_UNAVAILABLE');
  record.taken = true;
  const bytes = Object.freeze({ manifest_bytes: record.manifestBytes, files: Object.freeze(record.files) });
  record.manifestBytes = null; record.files = null;
  return bytes;
}
