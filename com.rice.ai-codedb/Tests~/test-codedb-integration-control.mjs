// Public management/transaction regression. Fixture runtime, never a consumer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pkg = path.join(repo, 'com.rice.ai-codedb');
const runId = crypto.randomBytes(4).toString('hex');
const run = path.join(repo, '.artifacts/i', runId);
fs.mkdirSync(run, {recursive: true});
const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const environment = {...process.env, LOCALAPPDATA: path.join(run, 'local'), TEMP: path.join(run, 'tmp'), TMP: path.join(run, 'tmp')};
for (const key of Object.keys(environment)) if (key.startsWith('RICE_CODEDB_')) delete environment[key];
fs.mkdirSync(environment.TEMP, {recursive: true});
// This pinned reviewed binary is copied only as prerequisite input. PocFixture
// never executes Provider, native watcher, Supervisor or Unity.
const providerRelative = 'Rice/CodeDB/providers/0.5.0-28e3912-c2';
const providerSource = path.join(process.env.LOCALAPPDATA, providerRelative);
assert.equal(hash(path.join(providerSource, 'codebase-mcp.exe')), '38c7d07dde2fa9e322ac0dcbb5ca8961921c8ea6aad548e6bd36e2277752e5e7');
for (const name of ['codebase-mcp.exe', 'provider-manifest.json']) {
  const target = path.join(environment.LOCALAPPDATA, providerRelative, name);
  fs.mkdirSync(path.dirname(target), {recursive: true}); fs.copyFileSync(path.join(providerSource, name), target);
}
const head = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: repo, encoding: 'utf8'}).trim();
const zip = path.join(run, 'predecessor.zip');
execFileSync('git', ['archive', '--format=zip', `--output=${zip}`, head, 'com.rice.ai-codedb'], {cwd: repo, timeout: 60000});
const unpack = path.join(run, 'old');
const extract = path.join(run, 'extract.ps1');
write(extract, 'param([string]$Zip,[string]$Target) Expand-Archive -LiteralPath $Zip -DestinationPath $Target');
execFileSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', extract, '-Zip', zip, '-Target', unpack], {timeout: 60000, env: environment, windowsHide: true});
const predecessor = path.join(unpack, 'com.rice.ai-codedb');
const manifestPath = path.join(pkg, 'Payload~/payload-manifest.json');
const payload = json(manifestPath);
write(path.join(run, 'inputs.json'), {evidence: 'CONTRACT_ISOLATED', head, source_package: pkg,
  payload_sha256: hash(manifestPath), node: process.execPath, node_sha256: hash(process.execPath),
  powershell: ps, powershell_sha256: hash(ps), provider_source: providerSource,
  provider_sha256: hash(path.join(providerSource, 'codebase-mcp.exe')),
  process_inventory: 'synthetic unrelated process only', provider_executions: 0, unity: 0, real_mcp: 0});
const runner = path.join(run, 'entry.ps1');
write(runner, `param([string]$Script,[string]$Root,[string]$Action,[switch]$FailCandidate)
$ErrorActionPreference='Stop'
function global:Get-CimInstance {
 param($ClassName,$ErrorAction)
 if($ClassName -cne 'Win32_Process'){throw 'Unexpected process service.'}
 [pscustomobject]@{ProcessId=424244;Name='powershell.exe';CommandLine='unrelated synthetic process'}
}
$parameters=@{Action=$Action;ProjectRoot=$Root;PocFixture=$true}
if($FailCandidate){$parameters.TestFailInstanceCandidate=$true}
# Preserve the public -File entry's top-level function scope. A nested & script
# scope makes existing GetNewClosure callbacks lose their function definitions.
. $Script @parameters
exit $LASTEXITCODE
`);
let calls = 0;
function invoke(packageRoot, root, action, {fail = false, expected = 0, readiness = null} = {}) {
  calls++;
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', runner,
    '-Script', path.join(packageRoot, 'Tools~/materialize-codedb-host-payload.ps1'), '-Root', root, '-Action', action];
  if (fail) args.push('-FailCandidate');
  const env = {...environment};
  if (readiness) env.RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS = JSON.stringify(readiness);
  const result = spawnSync(ps, args, {cwd: root, env, windowsHide: true, timeout: 180000, encoding: 'utf8', maxBuffer: 1024 * 1024});
  const label = `${calls}-${action}`;
  write(path.join(run, `${label}.stdout.txt`), result.stdout || ''); write(path.join(run, `${label}.stderr.txt`), result.stderr || '');
  assert.ifError(result.error); assert.equal(result.status, expected, `${label}: ${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
const marker = (output, label) => {
  const lines = output.split(/\r?\n/).filter(line => line.startsWith(`[${label}] `));
  assert.equal(lines.length, 1, label); return JSON.parse(lines[0].slice(label.length + 3));
};
function project(name) {
  const projectRunId = crypto.randomBytes(16).toString('hex');
  const root = path.join(run, `AIWork/.runtime/codedb/materializer-poc/${projectRunId}/fixture`);
  for (const part of ['Assets', 'Packages', 'ProjectSettings']) fs.mkdirSync(path.join(root, part), {recursive: true});
  write(path.join(root, 'Packages/manifest.json'), {dependencies: {}});
  write(path.join(root, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 2022.3.62f3');
  write(path.join(root, '.rice-ai-codedb-poc-fixture.json'), {schema_version: 1, managed_by: 'com.rice.ai-codedb', purpose: 'host-payload-materializer-poc', run_id: projectRunId});
  write(path.join(root, '.codex/config.toml'), '[mcp_servers.unrelated]\ncommand = "unrelated-fixture"\n');
  return root;
}
const selectionPath = root => path.join(root, 'AIWork/.runtime/codedb/control/current-instance.json');
const digest = root => {
  const rows = [];
  function walk(dir) { for (const entry of fs.readdirSync(dir, {withFileTypes: true}).sort((a,b) => a.name.localeCompare(b.name))) {
    const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else rows.push(`${path.relative(root,file)}:${hash(file)}`);
  }} walk(root); return rows.join('\n');
};
const checks = [];
try {
  const root = project('p');
  let before = digest(root);
  let observed = marker(invoke(pkg, root, 'ObserveIntegration'), 'INTEGRATION_OBSERVATION');
  assert.equal(observed.integration, 'NOT_INTEGRATED'); assert.equal(observed.selection, null);
  assert.equal(observed.plan, 'None'); assert.equal(digest(root), before); checks.push('first-management-observe-readonly');
  marker(invoke(predecessor, root, 'Install'), 'COMMAND_RESULT');
  const original = json(selectionPath(root)); before = digest(root);
  observed = marker(invoke(pkg, root, 'ObserveIntegration'), 'INTEGRATION_OBSERVATION');
  assert.equal(observed.compatibility, 'TRUSTED_PREVIOUS'); assert.equal(observed.reason_code, 'MIGRATION_REQUIRED');
  assert.equal(observed.plan, 'Blocked'); assert.equal(observed.runtime.state, 'NOT_EVALUATED');
  assert.equal(digest(root), before); checks.push('previous-migration-managed-without-runtime');
  // Install cannot replay or implicitly upgrade this retained selection.
  const refused = marker(invoke(pkg, root, 'Install', {expected: 4}), 'COMMAND_RESULT');
  assert.equal(refused.mutated_scopes.length, 0); assert.equal(json(selectionPath(root)).instance_id, original.instance_id);
  checks.push('installed-previous-install-refused-before-effects');
  const removed = marker(invoke(pkg, root, 'Uninstall'), 'COMMAND_RESULT');
  assert.equal(removed.outcome, 'UNINSTALLED'); assert.equal(fs.existsSync(selectionPath(root)), false);
  observed = marker(invoke(pkg, root, 'ObserveIntegration'), 'INTEGRATION_OBSERVATION');
  assert.equal(observed.integration, 'UNINSTALLED'); assert.equal(observed.runtime.state, 'NOT_EVALUATED');
  assert.equal(observed.plan, 'None'); checks.push('unified-confirmed-historical-remove');
  const installed = marker(invoke(pkg, root, 'Install'), 'COMMAND_RESULT');
  assert.equal(installed.outcome, 'INSTALLED'); const fresh = json(selectionPath(root));
  assert.notEqual(fresh.instance_id, original.instance_id); assert.notEqual(fresh.activation_epoch, original.activation_epoch);
  assert.ok(fs.readFileSync(path.join(root, '.codex/config.toml'),'utf8').includes('[mcp_servers.unrelated]'));
  checks.push('fresh-install-distinct-committed-preserves-unrelated');
  before = digest(root); observed = marker(invoke(pkg, root, 'ObserveIntegration'), 'INTEGRATION_OBSERVATION');
  assert.equal(observed.compatibility, 'CURRENT'); assert.equal(observed.runtime.state, 'NOT_EVALUATED');
  assert.equal(observed.plan, 'RecoverAvailability'); assert.equal(observed.operation.activation_committed, true);
  assert.equal(digest(root), before); checks.push('missing-runtime-is-not-install-failure');
  const readiness = {schema_version: 1, observation_id: crypto.randomBytes(16).toString('hex'), revision: 1,
    observed_at_utc: new Date().toISOString(), state: 'core_ready', reason_code: 'COORDINATOR_OPERATIONAL', detail: 'Synthetic authenticated input; no runtime executed.', coordinator_failure_category: 'NONE',
    project_root: root, project_identity: observed.project_identity,
    runtime: path.join(root, `AIWork/.runtime/codedb/control/contracts/${payload.control_contract.id}/v${payload.control_contract.version}/supervisor`),
    selected_instance_id: fresh.instance_id, selected_generation_id: fresh.generation_id, target_generation_id: payload.generation_id,
    runtime_contract_sha256: hash(manifestPath), generation_disposition: 'CURRENT', owner_identity_version: 2,
    activation_epoch: fresh.activation_epoch, lifecycle_id: 'unity-bridge', supervisor_id: 'fixture', owner_epoch: crypto.randomBytes(16).toString('hex'), supervisor_pid: process.pid};
  observed = marker(invoke(pkg, root, 'ObserveIntegration', {readiness}), 'INTEGRATION_OBSERVATION');
  assert.equal(observed.product_state, 'Ready'); assert.equal(observed.runtime.state, 'READY');
  assert.equal(observed.operation.backend_terminal, 'NOT_EVALUATED'); assert.equal(digest(root), before);
  checks.push('runtime-ready-independent-from-terminal-and-cleanup');
  // Wrong binding cannot turn a retained observation into a usable runtime.
  readiness.activation_epoch = '0'.repeat(32); readiness.observed_at_utc = new Date().toISOString();
  observed = marker(invoke(pkg, root, 'ObserveIntegration', {readiness}), 'INTEGRATION_OBSERVATION');
  assert.notEqual(observed.product_state, 'Ready'); assert.equal(digest(root), before); checks.push('foreign-runtime-evidence-rejected');
  const failedRoot = project('f');
  const failed = marker(invoke(pkg, failedRoot, 'Install', {fail: true, expected: 6}), 'COMMAND_RESULT');
  assert.equal(failed.reason_code, 'INSTANCE_CANDIDATE_FAILED'); assert.equal(fs.existsSync(selectionPath(failedRoot)), false);
  assert.ok(failed.mutated_scopes.includes('instance_candidate')); checks.push('candidate-failure-original-effects-no-selection');
  write(path.join(run, 'result.json'), {status: 'PASS', evidence: 'CONTRACT_ISOLATED', checks, calls, provider_executions: 0, unity: 0, real_mcp: 0});
  console.log(JSON.stringify({status: 'PASS', checks: checks.length, run}));
} catch (error) {
  write(path.join(run, 'result.json'), {status: 'FAIL', evidence: 'CONTRACT_ISOLATED', checks, calls, error: String(error)});
  throw error;
}
