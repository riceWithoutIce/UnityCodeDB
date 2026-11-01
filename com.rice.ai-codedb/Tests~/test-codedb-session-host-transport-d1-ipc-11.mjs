// One bounded real Windows named-pipe run for D1. The run id and target are fixed;
// this harness rejects every other argument and never starts Unity/MCP/Provider.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { SessionAuthority } from '../Tools~/codedb-session-authority.mjs';
import { SnapshotChannel } from '../Tools~/codedb-session-snapshot-channel.mjs';
import { projectBudget } from '../Tools~/codedb-session-resource-budget.mjs';
import { projectSnapshot } from '../Tools~/codedb-session-projection.mjs';
import { SessionHostTransport } from '../Tools~/codedb-session-host-transport.mjs';
import { canonical, validateBinding } from '../Tools~/codedb-session-contract.mjs';
import { validateEndpoint, validateRoleCapability } from '../Tools~/codedb-session-host-contract.mjs';

const WORKTREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const RUN_ID = 'd1-ipc-11';
const RUN_ROOT = path.join(WORKTREE, '.artifacts', 'codedb', 'slice-d1', 'runs', RUN_ID);
const NODE_EXE = 'F:/Program/nodejs/node.exe';
const DOTNET_EXE = 'C:/Program Files/dotnet/dotnet.exe';
const TEMPLATE_ROOT = path.join(WORKTREE, 'com.rice.ai-codedb', 'Tests~', 'd1-dotnet-client-f1-4-staged');
const CLIENT_ROOT = path.join(RUN_ROOT, 'clients', 'Probe');
const fixedDirectories = ['project/Assets', 'project/Packages', 'project/ProjectSettings', 'clients', 'logs',
  'evidence', 'dotnet-home', 'nuget-empty', 'nuget-cache', 'package', 'clients/Probe'];
const id = c => c.repeat(32);
const nonce = c => c.repeat(64);
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const exists = p => fs.existsSync(p);
const writeJson = (p, value) => fs.writeFileSync(p, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });

function args() {
  const supplied = process.argv.slice(2);
  if (supplied.length !== 1 || supplied[0] !== `--run-id=${RUN_ID}`) throw new Error('Only --run-id=d1-ipc-11 is accepted.');
}

function freshTarget() {
  if (exists(RUN_ROOT)) throw new Error(`Fresh target already exists: ${RUN_ROOT}`);
  fs.mkdirSync(RUN_ROOT, { recursive: true });
  for (const relative of fixedDirectories) fs.mkdirSync(path.join(RUN_ROOT, relative), { recursive: true });
  const resolved = fs.realpathSync(RUN_ROOT);
  if (resolved !== RUN_ROOT) throw new Error('Run root resolved through a redirect.');
  for (const relative of fixedDirectories) {
    const full = path.join(RUN_ROOT, relative);
    if (!fs.realpathSync(full).startsWith(`${resolved}${path.sep}`)) throw new Error(`Target escaped: ${relative}`);
  }
}

function toolVersion(exe, args = ['--version']) {
  const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`${exe} version failed: ${result.stderr}`);
  return result.stdout.trim();
}

function toolHash(exe) { return sha256(fs.readFileSync(exe)); }

function publication(identity, binding) {
  const time = '2026-10-30T00:00:00.000Z';
  return {
    project_identity: identity, binding, committed_at: time, accepted_sources: [], accepted_observation: null,
    internal_facts: {
      backend: { revision: 1, observed_at: time, state: 'Starting', reason_code: 'START_ADMITTED' },
      editor: { revision: 1, service_eligibility: 'Unknown', last_lease_observed_at: null },
      refresh: { revision: 1, state: 'Idle', operation_id: null, started_at: null, deadline_at: null, completed_at: null, failure_code: null }
    }
  };
}

function makeSyntheticAuthority(identity, binding) {
  const projected = projectSnapshot(publication(identity, binding), { project_root: path.join(RUN_ROOT, 'project') }, { operations: [], preflights: [] });
  let revision = projected.snapshot_revision, version = 0, errorCode = null, waiter = null, closed = false;
  const snapshotBytes = () => Buffer.from(canonical({ ...projected, snapshot_revision: revision }), 'utf8');
  const port = {
    metadata: () => ({ version, snapshot_revision: revision, byte_length: snapshotBytes().length, code: closed ? 'BACKEND_UNAVAILABLE' : errorCode }),
    capture: maximum => {
      const metadata = port.metadata();
      if (!metadata.code && metadata.byte_length > maximum) metadata.code = 'RESPONSE_TOO_LARGE';
      return { ...metadata, bytes: metadata.code ? null : snapshotBytes() };
    },
    wait: seen => seen !== version ? Promise.resolve(port.metadata()) : new Promise(resolve => { waiter = resolve; }),
    close: () => { closed = true; const resolve = waiter; waiter = null; resolve?.(null); }
  };
  const authority = Object.create(SessionAuthority.prototype);
  Object.defineProperties(authority, {
    location: { value: { project_identity: identity } }, binding: { value: binding },
    unavailable: { get: () => closed }, openSnapshotObservation: { value: () => port }
  });
  return {
    authority, port,
    publish() { revision++; version++; const resolve = waiter; waiter = null; resolve?.(port.metadata()); },
    fail(code) { errorCode = code; version++; const resolve = waiter; waiter = null; resolve?.(port.metadata()); }
  };
}

function makePolicy() {
  const fixture = JSON.parse(fs.readFileSync(path.join(WORKTREE, '.ai', 'tasks', 'v0.3.0', 'cdb-v03-slice-d-preparation', 'D0-STATE-AND-FIXTURE.json'), 'utf8'));
  return { ...fixture.fixture_only_policy, maxAuthentications: 8, maxViewers: 8, maxClientInflight: 16,
    maxProjectInflight: 64, maxRetainedBytes: 4194304 };
}

function makeTransportPolicy() {
  return {
    maxConnections: 8, maxUnauthenticatedConnections: 2, maxHandshakeMs: 1000, maxReceiveFrameMs: 1000, maxSendMs: 1000,
    maxFrameBytes: 524288, maxActiveRequestsPerConnection: 4, maxPendingSnapshotWaitsPerConnection: 1,
    maxPendingWorkWaitsPerConnection: 1, maxPendingSendFramesPerConnection: 1, maxPendingFramesPerConnection: 2,
    maxPendingSendBytesPerConnection: 524288, maxProjectPendingSendBytes: 2097152, maxCredentials: 8,
    maxCredentialBytes: 16384, maxControlSessions: 8, maxSubscriptionsPerSession: 2
  };
}

function copyClientTemplate() {
  for (const name of ['Probe.csproj', 'Program.cs', 'global.json']) {
    const source = path.join(TEMPLATE_ROOT, name);
    if (!fs.statSync(source).isFile()) throw new Error(`Missing fixed client template: ${name}`);
    fs.copyFileSync(source, path.join(CLIENT_ROOT, name), fs.constants.COPYFILE_EXCL);
  }
  writeJson(path.join(RUN_ROOT, 'nuget-empty', 'README.json'), { purpose: 'empty offline source', run_id: RUN_ID });
  fs.writeFileSync(path.join(RUN_ROOT, 'nuget.config'), '<configuration><packageSources><clear /></packageSources></configuration>\n', { flag: 'wx' });
}

function runProcess(exe, argv, env, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, argv, { cwd: WORKTREE, env, windowsHide: true });
    const stdout = [], stderr = [];
    child.stdout.on('data', data => stdout.push(Buffer.from(data)));
    child.stderr.on('data', data => stderr.push(Buffer.from(data)));
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${exe} timed out`)); }, timeoutMs);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', (code, signal) => {
      clearTimeout(timer); resolve({ code, signal, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') });
    });
  });
}

async function main() {
  args();
  if (process.platform !== 'win32') throw new Error('The authorized run requires Windows named pipes.');
  const identity = `sha256:${sha256(Buffer.from(RUN_ROOT, 'utf8'))}`;
  const binding = { control_contract_id: 'codedb', control_contract_version: 1, control_contract_sha256: sha256(Buffer.from('d1-host-contract')),
    runtime_contract_sha256: sha256(Buffer.from('d0-runtime-contract')), instance_id: id('4'), activation_epoch: id('6'), owner_epoch: id('5'),
    generation_id: 'poc.2', lifecycle_id: 'd1-ipc-11' };
  const endpointEpoch = id('3');
  const endpoint = { schema_version: 1, kind: 'codedb_session_endpoint', project_identity: identity, binding, endpoint_epoch: endpointEpoch,
    pipe_name: `\\\\.\\pipe\\codedb-d1-ipc-11-${endpointEpoch}`, host_protocol_version: 1 };
  const secret = crypto.randomBytes(32).toString('hex');
  const capability = { schema_version: 1, kind: 'codedb_role_capability', project_identity: identity, binding, endpoint_epoch: endpointEpoch,
    credential_id: id('7'), principal_id: id('8'), role: 'Viewer', scopes: [], secret };
  validateBinding(binding);
  validateEndpoint(endpoint);
  validateRoleCapability(capability, 'Viewer');
  for (const name of ['Probe.csproj', 'Program.cs', 'global.json']) if (!fs.statSync(path.join(TEMPLATE_ROOT, name)).isFile()) throw new Error(`Missing fixed client template: ${name}`);
  freshTarget();
  copyClientTemplate();
  writeJson(path.join(RUN_ROOT, 'clients', 'endpoint.json'), endpoint);
  writeJson(path.join(RUN_ROOT, 'clients', 'viewer-capability.json'), capability);
  const input = { run_id: RUN_ID, target_root: RUN_ROOT, node: { path: NODE_EXE, version: toolVersion(NODE_EXE), sha256: toolHash(NODE_EXE) },
    dotnet: { path: DOTNET_EXE, version: toolVersion(DOTNET_EXE), sha256: toolHash(DOTNET_EXE) },
    source_files: ['com.rice.ai-codedb/Tools~/codedb-session-host-contract.mjs', 'com.rice.ai-codedb/Tools~/codedb-session-host-transport.mjs',
      'com.rice.ai-codedb/Tests~/d1-dotnet-client-f1-4-staged/Program.cs', 'com.rice.ai-codedb/Tests~/d1-dotnet-client-f1-4-staged/Probe.csproj'],
    policy: makeTransportPolicy(), listen_connect: true, unity_mcp_provider: false };
  writeJson(path.join(RUN_ROOT, 'evidence', 'runtime-input.json'), input);

  const ledgerPolicy = makePolicy();
  const synthetic = makeSyntheticAuthority(identity, binding);
  const ledger = projectBudget(synthetic.authority, ledgerPolicy);
  const closeEvents = [];
  const viewerReceipt = Object.freeze({ synthetic: 'Viewer' });
  const viewerAuth = async x => x.credential === viewerReceipt && { project_identity: identity, binding,
    request: x.request, challenge: x.challenge, principal: { synthetic: true } };
  const channel = new SnapshotChannel({ authority: synthetic.authority, resourceBudget: ledger, authenticate: viewerAuth,
    policy: { maxAuthentications: ledgerPolicy.maxAuthentications, maxViewers: ledgerPolicy.maxViewers, maxReads: ledgerPolicy.maxReads,
      maxSubscriptions: ledgerPolicy.maxSubscriptions, maxWaits: ledgerPolicy.maxSnapshotWaits, maxRequestMs: ledgerPolicy.maxRequestMs } });
  const host = new SessionHostTransport({ authority: synthetic.authority, snapshotChannel: channel, resourceBudget: ledger, endpoint,
    credentials: [{ capability, channelCredential: viewerReceipt }], policy: makeTransportPolicy(),
    diagnostics: event => closeEvents.push({ ...event, observed_at_utc: new Date().toISOString() }) });
  await host.listen();
  fs.writeFileSync(path.join(RUN_ROOT, 'evidence', 'host-listening.json'), JSON.stringify({ endpoint, started: new Date().toISOString() }, null, 2) + '\n', { flag: 'wx' });
  const env = { ...process.env, CODEDB_D1_RUN_ROOT: RUN_ROOT, DOTNET_CLI_HOME: path.join(RUN_ROOT, 'dotnet-home'),
    NUGET_PACKAGES: path.join(RUN_ROOT, 'nuget-cache'), DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    NUGET_XMLDOC_MODE: 'skip' };
  let restore, client;
  try {
    restore = await runProcess(DOTNET_EXE, ['restore', path.join(CLIENT_ROOT, 'Probe.csproj'), '--configfile', path.join(RUN_ROOT, 'nuget.config'), '--ignore-failed-sources'], env, 30000);
    fs.writeFileSync(path.join(RUN_ROOT, 'logs', 'dotnet-restore.stdout.log'), restore.stdout, { flag: 'wx' });
    fs.writeFileSync(path.join(RUN_ROOT, 'logs', 'dotnet-restore.stderr.log'), restore.stderr, { flag: 'wx' });
    if (restore.code !== 0) throw new Error(`dotnet restore failed: ${restore.code}`);
    client = await runProcess(DOTNET_EXE, ['run', '--project', path.join(CLIENT_ROOT, 'Probe.csproj'), '--no-restore'], env, 90000);
    fs.writeFileSync(path.join(RUN_ROOT, 'logs', 'dotnet-client.stdout.log'), client.stdout, { flag: 'wx' });
    fs.writeFileSync(path.join(RUN_ROOT, 'logs', 'dotnet-client.stderr.log'), client.stderr, { flag: 'wx' });
    if (client.code !== 0) throw new Error(`dotnet client failed: ${client.code}`);
  } finally {
    host.close(); channel.close();
    await new Promise(resolve => { const until = Date.now() + 5000; const tick = () => { if (host.resources.connections === 0 || Date.now() >= until) resolve(); else setTimeout(tick, 10); }; tick(); });
    writeJson(path.join(RUN_ROOT, 'evidence', 'close-events.json'), { run_id: RUN_ID, events: closeEvents,
      host_resources_after_close: host.resources, ledger_usage_after_close: ledger.usage });
  }
  const result = { status: 'PASS', run_id: RUN_ID, contract: 'SOURCE_OFFLINE_PASS', transport: 'REAL_NODE_NET_DOTNET_NAMED_PIPE_PASS',
    synthetic_authority: true, unity: false, mcp: false, provider: false, restore_exit: restore.code, client_exit: client.code,
    host_resources_after_close: host.resources, ledger_usage_after_close: ledger.usage };
  writeJson(path.join(RUN_ROOT, 'evidence', 'run-result.json'), result);
  console.log(JSON.stringify(result));
}

main().catch(error => { console.error(JSON.stringify({ status: 'FAILED', run_id: RUN_ID, error: error.message })); process.exitCode = 1; });
