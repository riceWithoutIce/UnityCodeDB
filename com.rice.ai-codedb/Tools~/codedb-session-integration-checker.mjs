// Read-only checks of one trusted current target. No discovery, installation,
// process creation, reconnect, legacy identity decoding or Ready projection.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { SessionAuthority } from './codedb-session-authority.mjs';
import { SessionClient } from './codedb-session-client.mjs';
import { QUERY_ROUTES } from './codedb-session-business-adapter.mjs';
import { exact } from './codedb-session-resource-budget.mjs';
import { assertNoReparse, canonical, equal, hashBytes, parseDocument, parseStrictBytes,
  validateDefinition, ContractError } from './codedb-session-contract.mjs';

const checkers = new WeakMap();
const groups = Object.freeze(['prerequisite', 'installed', 'configured']);
const fail = code => { throw new ContractError(code, code); };
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const copy = value => freeze(structuredClone(value));
const positive = n => Number.isSafeInteger(n) && n > 0;
const unchanged = (a, b) => ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(key => a[key] === b[key]);

export function requireIntegrationChecker(checker, authority) {
  if (checkers.get(checker) !== authority) throw new TypeError('Original authority-owned integration checker required.');
  return checker;
}

export function createIntegrationChecker(options) {
  if (!exact(options, ['authority', 'target_ref', 'input_revision', 'roots', 'client', 'policy'])
      || !(options.authority instanceof SessionAuthority) || !(options.client instanceof SessionClient)
      || !exact(options.roots, groups) || !Object.values(options.roots).every(root => typeof root === 'string' && path.isAbsolute(root))
      || !exact(options.policy, ['maxFiles', 'maxFileBytes', 'maxTotalReadBytes'])
      || !Object.values(options.policy).every(positive) || options.policy.maxFileBytes > 2147483647
      || options.policy.maxTotalReadBytes > 2147483647)
    throw new TypeError('Fixed authority, target, trusted roots, held SessionClient and finite policy required.');
  const { authority, client } = options, targetRef = copy(options.target_ref), inputRevision = options.input_revision;
  validateDefinition(targetRef, 'publication-state', 'record_ref');
  validateDefinition(inputRevision, 'snapshot-wire', 'revision');
  const roots = copy(options.roots), policy = copy(options.policy), identity = authority.location.project_identity,
    binding = copy(authority.binding), controlRoot = authority.location.control_root;
  if (typeof controlRoot !== 'string' || !path.isAbsolute(controlRoot)) throw new TypeError('Original control root required.');
  let closed = false, inflight = null, uncertain = false;
  function live(input) {
    if (closed || authority.unavailable || uncertain) fail('BACKEND_UNAVAILABLE');
    if (input.signal.aborted || performance.now() >= input.deadline) fail('STALE_OPERATION');
  }
  async function readBound(root, ref, input, budget, capture = false) {
    live(input); validateDefinition(ref, 'publication-state', 'record_ref');
    const full = path.resolve(root, ref.relative_path);
    assertNoReparse(root, full); live(input);
    let handle;
    try {
      handle = await fs.open(full, 'r'); live(input);
      const before = await handle.stat(); live(input);
      if (!before.isFile()) fail('BINDING_CONFLICT');
      if (before.size > policy.maxFileBytes || before.size > policy.maxTotalReadBytes - budget.bytes) fail('RESPONSE_TOO_LARGE');
      const digest = createHash('sha256'), raw = capture ? Buffer.alloc(before.size) : null;
      const chunk = Buffer.alloc(Math.min(65536, before.size || 1)); let at = 0;
      while (at < before.size) {
        const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, before.size - at), at); live(input);
        if (!bytesRead) fail('BINDING_CONFLICT'); at += bytesRead;
        digest.update(chunk.subarray(0, bytesRead)); if (raw) chunk.copy(raw, at - bytesRead, 0, bytesRead);
      }
      budget.bytes += before.size;
      const extra = Buffer.alloc(1), tail = await handle.read(extra, 0, 1, before.size); live(input);
      if (tail.bytesRead) fail('BINDING_CONFLICT');
      const after = await handle.stat(); live(input);
      assertNoReparse(root, full);
      const current = await fs.lstat(full); live(input);
      if (!current.isFile() || !unchanged(before, after) || !unchanged(after, current)) fail('BINDING_CONFLICT');
      const digestHex = digest.digest('hex');
      return { ...(capture ? { raw } : {}), digest: digestHex, matches: digestHex === ref.sha256 };
    } finally { if (handle) await handle.close(); }
  }
  function target(raw) {
    if (raw.length > 65536) fail('RESPONSE_TOO_LARGE');
    const document = parseStrictBytes(raw);
    if (canonical(document) !== raw.toString('utf8')
        || !exact(document, ['schema_version', 'kind', 'project_identity', 'binding', 'input_revision', 'files', 'mcp'])
        || document.schema_version !== 1 || document.kind !== 'codedb_integration_check_target'
        || document.project_identity !== identity || !equal(document.binding, binding) || document.input_revision !== inputRevision
        || !exact(document.files, groups) || !exact(document.mcp, ['endpoint_epoch', 'credential_id'])) fail('BINDING_CONFLICT');
    validateDefinition(document.mcp.endpoint_epoch, 'snapshot-wire', 'id');
    validateDefinition(document.mcp.credential_id, 'snapshot-wire', 'id');
    let count = 1; const seen = new Set([path.resolve(controlRoot, targetRef.relative_path).toLowerCase()]);
    for (const group of groups) {
      const refs = document.files[group];
      if (!Array.isArray(refs) || !refs.length || refs.length > policy.maxFiles - count) fail('RESPONSE_TOO_LARGE');
      count += refs.length;
      for (const ref of refs) {
        validateDefinition(ref, 'publication-state', 'record_ref');
        const full = path.resolve(roots[group], ref.relative_path).toLowerCase();
        if (seen.has(full)) fail('BINDING_CONFLICT'); seen.add(full);
      }
    }
    if (count > policy.maxFiles) fail('RESPONSE_TOO_LARGE');
    return copy(document);
  }
  function associated(document) {
    const authenticated = client.authenticatedIdentity;
    return authenticated && authenticated.role === 'MCP' && authenticated.project_identity === identity
      && equal(authenticated.binding, binding) && authenticated.endpoint_epoch === document.mcp.endpoint_epoch
      && authenticated.credential_id === document.mcp.credential_id
      && QUERY_ROUTES.every(route => authenticated.scopes.includes(route));
  }
  const inspect = value => {
    let input;
    try {
      if (!exact(value, ['target_ref', 'input_revision', 'deadline', 'signal']) || !Number.isFinite(value.deadline)
          || value.deadline - performance.now() > 2147483647 || !(value.signal instanceof AbortSignal))
        throw new TypeError('Exact fixed target and original deadline/signal required.');
      if (!equal(value.target_ref, targetRef) || value.input_revision !== inputRevision) fail('BINDING_CONFLICT');
      input = Object.freeze({ deadline: value.deadline, signal: value.signal }); live(input);
      if (inflight) fail('BUSY');
    } catch (error) { return Promise.reject(error); }
    const task = (async () => {
      const observedAt = new Date().toISOString(), budget = { bytes: 0 };
      const first = await readBound(controlRoot, targetRef, input, budget, true);
      if (!first.matches) fail('BINDING_CONFLICT');
      const document = target(first.raw), result = { observed_at: observedAt,
        prerequisite: 'Passed', installed: 'Passed', configured: 'Passed', mcp_available: 'NotChecked' };
      const checkFiles = async () => {
        for (const group of groups) for (const ref of document.files[group]) {
          try { if (!(await readBound(roots[group], ref, input, budget)).matches) result[group] = 'Failed'; }
          catch (error) {
            if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'BINDING_CONFLICT'].includes(error?.code)) result[group] = 'Failed';
            else throw error;
          }
        }
      };
      await checkFiles(); live(input);
      if (associated(document)) {
        try {
          const remaining = Math.floor(input.deadline - performance.now());
          if (remaining <= 0) fail('STALE_OPERATION');
          const response = await client.request('snapshot.read', {}, { timeoutMs: Math.min(remaining, client.requestLimitMs), signal: input.signal });
          live(input);
          const snapshot = response.status === 'Ok' ? parseDocument(Buffer.from(response.payload.snapshot_json), 'snapshot-wire') : null;
          result.mcp_available = snapshot && snapshot.project_identity === identity && equal(snapshot.binding, binding)
            && response.project_identity === identity && equal(response.binding, binding) && associated(document) ? 'Passed' : 'Failed';
        } catch (error) {
          // SessionClient cancellation can settle the public wait before its
          // original correlation. Do not report false successful quiescence.
          if (client.state.phase === 'Ready' && client.state.pendingRequests > 0) uncertain = true;
          if (input.signal.aborted || performance.now() >= input.deadline || closed || uncertain) throw error;
          result.mcp_available = 'Failed';
        }
      } else result.mcp_available = 'Failed';
      live(input);
      const second = await readBound(controlRoot, targetRef, input, budget);
      if (!second.matches || second.digest !== first.digest) fail('BINDING_CONFLICT');
      await checkFiles(); live(input);
      if (!associated(document)) result.mcp_available = 'Failed';
      return freeze(result);
    })();
    inflight = task; task.then(() => { inflight = null; }, () => { inflight = null; }); return task;
  };
  const api = Object.freeze({ inspect,
    get target() { return copy({ target_ref: targetRef, input_revision: inputRevision }); },
    close() { closed = true; return Object.freeze({ status: 'Closed' }); },
    get quiesced() {
      const settled = () => { if (uncertain) fail('BACKEND_UNAVAILABLE'); };
      return inflight ? inflight.then(settled, settled) : Promise.resolve().then(settled);
    },
    get resources() { return Object.freeze({ closed, inflight: Number(inflight !== null || uncertain),
      settlement: uncertain ? 'Unconfirmed' : inflight ? 'Pending' : 'Settled' }); }
  });
  checkers.set(api, authority); return api;
}
