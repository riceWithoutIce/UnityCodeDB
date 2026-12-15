// Project-local MCP entry for the external read-only CodeDB client.
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { locateProject, assertNoReparse, ContractError, equal, hashBytes } from './codedb-session-contract.mjs';
import { selectBackendRelease } from './codedb-session-backend-release.mjs';
import { EDITOR_PROFILE_PATH, EDITOR_PROFILE_MAX_BYTES, validateEditorRuntimeProfile } from './codedb-session-editor-launch-contract.mjs';
import { connectMcpHandoff } from './codedb-session-mcp-client.mjs';
import { receiveProductMcpHandoff } from './codedb-product-mcp-broker.mjs';

const protocolVersion = '2025-06-18';
const serverInfo = Object.freeze({ name: 'rice-ai-codedb-project', version: '0.3.0' });
const brokerTimeoutMs = 5000;
const installedReleaseRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const toolDefinitions = Object.freeze([
  {
    name: 'codedb_status',
    description: 'Read the current project-local CodeDB lifecycle state.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'codedb_find',
    description: 'Find project files through the active CodeDB backend.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      query: { type: 'string' }, path_glob: { type: ['string', 'null'] },
      limit: { type: 'integer', minimum: 1, maximum: 50 }
    }, required: ['query'] },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'codedb_read',
    description: 'Read a bounded project-relative source range through CodeDB.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      path: { type: 'string' }, start_line: { type: 'integer', minimum: 1 },
      end_line: { type: 'integer', minimum: 1 }
    }, required: ['path'] },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
]);

const response = (id, result) => ({ jsonrpc: '2.0', id, result });
const errorResponse = (id, code, message) => ({
  jsonrpc: '2.0', id, error: { code, message }
});
const textResult = (value, isError = false) => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
  structuredContent: value,
  ...(isError ? { isError: true } : {})
});

function authorityExists(location) {
  assertNoReparse(location.project_root, location.authority_root);
  try { return fs.readdirSync(location.authority_root).length > 0; } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function lifecycleState(location) {
  try {
    if (!authorityExists(location)) return { state: 'Stopped', owner_count: 0 };
  } catch {
    return { state: 'Unavailable', reason: 'AUTHORITY_STATE_UNCONFIRMED' };
  }
  return { state: 'Unavailable', reason: 'ACTIVE_BACKEND_HANDOFF_REQUIRED' };
}

function readReleaseFile(root, relativePath, maxBytes) {
  const file = path.join(root, relativePath);
  assertNoReparse(root, file);
  if (!fs.lstatSync(file).isFile()) throw new ContractError('RELEASE_FILE_MISMATCH', 'Expected an installed release file.');
  const fd = fs.openSync(file, 'r');
  try {
    const bytes = Buffer.alloc(maxBytes + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = fs.readSync(fd, bytes, size, bytes.length - size, size);
      if (count === 0) break;
      size += count;
    }
    if (size === 0 || size > maxBytes) throw new ContractError('RELEASE_FILE_MISMATCH', 'Invalid installed release file size.');
    return bytes.subarray(0, size);
  } finally { fs.closeSync(fd); }
}

export function installedMcpConnectionOptions({ endpoint, capability }, root = installedReleaseRoot) {
  const manifestBytes = readReleaseFile(root, 'backend-release.json', 262144);
  const release = selectBackendRelease({ root, manifestBytes, manifestSha256: endpoint.binding.control_contract_sha256 });
  const row = release.sources.find(entry => entry.path === EDITOR_PROFILE_PATH);
  if (!row || row.bytes > EDITOR_PROFILE_MAX_BYTES || row.sha256 !== endpoint.binding.runtime_contract_sha256)
    throw new ContractError('RELEASE_MANIFEST_MISMATCH', 'MCP broker runtime profile differs from the installed release.');
  const bytes = readReleaseFile(root, EDITOR_PROFILE_PATH, row.bytes);
  if (bytes.length !== row.bytes || hashBytes(bytes) !== row.sha256)
    throw new ContractError('RELEASE_FILE_MISMATCH', 'Installed MCP runtime profile differs.');
  const profile = validateEditorRuntimeProfile(bytes);
  const grant = profile.roles.grants.find(entry => entry.grant_id === 'MCP' && entry.role === 'MCP');
  if (!grant || !equal(grant.scopes, capability.scopes))
    throw new ContractError('BINDING_CONFLICT', 'MCP capability differs from the installed runtime grant.');
  const { runtime, frontend } = profile;
  const { MaxFrameBytes, MaxInflight, MaxPendingSends, HandshakeMs, ReceiveFrameMs, SendMs, RequestMs } = frontend.policy;
  const maxRequestMs = Math.min(frontend.requestMs, RequestMs);
  return {
    scope: grant.scope, capabilities: runtime.capabilities.routes, businessPolicy: runtime.policies.business,
    connectMs: frontend.connectMs,
    clientPolicy: {
      maxFrameBytes: MaxFrameBytes, maxInflight: MaxInflight, maxPendingSendFrames: MaxPendingSends,
      handshakeMs: HandshakeMs, receiveFrameMs: ReceiveFrameMs, sendMs: SendMs, requestMs: RequestMs
    },
    policy: {
      maxMemberships: profile.roles.maxMemberships, maxRequestMs, maxWaitMs: maxRequestMs,
      defaultLimit: 20, defaultReadLines: 100
    }
  };
}

export function createProductMcpHandler(projectRoot, {
  getConnectionOptions = installedMcpConnectionOptions, receiveHandoff = receiveProductMcpHandoff
} = {}) {
  const location = locateProject(projectRoot);
  const lifetime = new AbortController();
  let connection;
  let attaching;
  const live = candidate => candidate && !candidate.signal.aborted && !candidate.consumer.resources.closed;
  const ready = snapshot => snapshot?.backend.state === 'Running'
    && snapshot.editor.service_eligibility === 'Online' && snapshot.capabilities.query.state === 'Available';
  const unavailable = candidate => textResult({
    code: 'BACKEND_UNAVAILABLE',
    ...(live(candidate) ? { state: 'Unavailable', reason: 'BACKEND_NOT_READY' } : lifecycleState(location))
  }, true);

  function attach(getReceiverAndOptions) {
    if (lifetime.signal.aborted || attaching || live(connection)) throw new Error('MCP handler already has a connection or is closed.');
    connection?.close();
    connection = undefined;
    attaching = Promise.resolve().then(async () => {
      const { receiver, options } = await getReceiverAndOptions();
      const maxRequestMs = options.policy.maxRequestMs;
      const candidate = await connectMcpHandoff(receiver, { ...options,
        projectIdentity: location.project_identity, signal: lifetime.signal });
      if (lifetime.signal.aborted) {
        candidate.close();
        throw new Error('MCP handler closed during connection.');
      }
      connection = Object.freeze({ ...candidate, maxRequestMs });
      return connection;
    }).finally(() => { attaching = undefined; });
    return attaching;
  }

  async function currentConnection() {
    if (live(connection) || lifetime.signal.aborted) return connection;
    try {
      return await (attaching ?? attach(async () => {
        const signal = lifetime.signal;
        const handoff = await receiveHandoff(location.project_identity, { signal, timeoutMs: brokerTimeoutMs });
        const options = getConnectionOptions(handoff);
        return { receiver: { receive: () => ({ ...handoff, signal }) }, options };
      }));
    } catch { return undefined; }
  }

  async function callTool(name, args) {
    const current = await currentConnection();
    const isQuery = name !== 'codedb_status' && live(current);
    const deadline = isQuery ? performance.now() + current.maxRequestMs : null;
    const signal = isQuery ? AbortSignal.any([current.signal, AbortSignal.timeout(current.maxRequestMs)]) : current?.signal;
    const remainingMs = () => Math.floor(deadline - performance.now());
    const readSnapshot = () => current.consumer.readSnapshot({ signal, timeoutMs: isQuery ? remainingMs() : undefined });
    let snapshot;
    if (live(current)) {
      try { snapshot = await readSnapshot(); }
      catch { /* A later call may observe a newly delivered tenure. */ }
    }
    if (name === 'codedb_status') {
      return textResult({
        schema: 'codedb-project-status/v1', project_root: location.project_root, project_identity: location.project_identity,
        ...(live(current) && ready(snapshot) ? { state: 'Ready', owner_epoch: snapshot.binding.owner_epoch }
          : live(current) ? { state: 'Unavailable', reason: 'BACKEND_NOT_READY' } : lifecycleState(location))
      });
    }
    if (!live(current)) return unavailable();
    const expired = () => signal.aborted || remainingMs() <= 0;
    const deadlineExceeded = () => textResult({ code: 'DeadlineExceeded' }, true);
    if (expired()) return deadlineExceeded();
    if (!ready(snapshot)) return unavailable(current);

    let handle, result;
    try {
      const submit = (revision, requestMs) => current.consumer.submit(name, args, {
        expectedSnapshotRevision: revision, requestMs, signal
      });
      let requestMs = remainingMs();
      if (requestMs <= 0) return deadlineExceeded();
      let submission = await submit(snapshot.snapshot_revision, requestMs);
      // The authenticated owner rejects a stale submit before reserving work.
      // A later wait failure or a lost reply does not establish zero execution.
      if (submission.status === 'Rejected' && submission.reason === 'STALE_OPERATION' && !submission.handle
          && live(current) && !expired()) {
        const latest = await readSnapshot();
        if (!live(current)) return unavailable();
        if (expired()) return deadlineExceeded();
        if (ready(latest) && equal(latest.binding, snapshot.binding)
            && latest.snapshot_revision > snapshot.snapshot_revision) {
          requestMs = remainingMs();
          if (requestMs <= 0) return deadlineExceeded();
          submission = await submit(latest.snapshot_revision, requestMs);
        }
      }
      handle = submission.handle;
      if (live(current) && expired()) return deadlineExceeded();
      if (!handle) return live(current) ? textResult({ code: submission.reason ?? submission.status }, true) : unavailable();
      if (!['Accepted', 'Joined'].includes(submission.status)) return textResult({ code: submission.status }, true);
      result = await handle.wait({ signal });
    } catch (error) {
      if (!live(current)) return unavailable();
      if (expired()) return deadlineExceeded();
      return textResult({ code: /^[A-Z_]{1,64}$/.test(error?.code) ? error.code : 'QUERY_FAILED' }, true);
    } finally {
      if (handle && live(current)) {
        try {
          if ((await handle.cancel()).status !== 'Cancelled') current.close();
        } catch { current.close(); }
      }
    }
    if (!live(current)) return unavailable();
    return result.status === 'Completed'
      ? textResult(result)
      : textResult({ code: result.reason ?? result.status }, true);
  }

  return Object.freeze({
    async attach(receiver, options) {
      await attach(() => ({ receiver, options }));
    },
    close() {
      lifetime.abort();
      connection?.close();
    },
    async handle(message) {
      if (!message || message.id === undefined || message.id === null) return null;
      if (message.jsonrpc !== '2.0') return errorResponse(message.id, -32600, 'INVALID_REQUEST');
      switch (message.method) {
        case 'initialize':
          return response(message.id, { protocolVersion, capabilities: { tools: {} }, serverInfo });
        case 'ping':
          return response(message.id, {});
        case 'tools/list':
          return response(message.id, { tools: structuredClone(toolDefinitions) });
        case 'tools/call': {
          const { name, arguments: args = {} } = message.params ?? {};
          if (!toolDefinitions.some(tool => tool.name === name)) return errorResponse(message.id, -32602, 'UNKNOWN_TOOL');
          return response(message.id, await callTool(name, args));
        }
        default:
          return errorResponse(message.id, -32601, 'METHOD_NOT_FOUND');
      }
    }
  });
}

function readProjectRootArgument() {
  let root = process.env.CODEDB_PROJECT_ROOT;
  for (let index = 2; index < process.argv.length; index += 1) {
    if (process.argv[index] !== '--root' || root !== undefined || index + 1 >= process.argv.length)
      throw new Error('EXACT_PROJECT_ROOT_ARGUMENT_REQUIRED');
    root = process.argv[++index];
  }
  return path.resolve(root ?? process.cwd());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const handler = createProductMcpHandler(readProjectRootArgument());
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of input) {
      if (!line.trim()) continue;
      let message;
      try { message = JSON.parse(line); }
      catch {
        process.stdout.write(JSON.stringify(errorResponse(null, -32700, 'PARSE_ERROR')) + '\n');
        continue;
      }
      const result = await handler.handle(message);
      if (result) process.stdout.write(JSON.stringify(result) + '\n');
    }
  } finally { handler.close(); }
}
