// Bounded offline checks for the task-owned passive observer.
// Creates synthetic state/log roots only; never touches a Unity consumer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const taskDir = path.dirname(fileURLToPath(import.meta.url));
const repository = path.resolve(taskDir, '../../../..');
const observer = path.join(taskDir, 'observe-transition-once.mjs');
const candidate = JSON.parse(fs.readFileSync(path.join(taskDir, 'COMMIT-CANDIDATE.json'), 'utf8'));
const producer = candidate.files.find(item => item.path === 'com.rice.ai-codedb/Editor/AICodedbLifecycleEvidence.cs');
if (!producer) throw new Error('Producer candidate is missing');
const producerSource = path.join(repository, 'com.rice.ai-codedb/Editor/AICodedbLifecycleEvidence.cs');
if (crypto.createHash('sha256').update(fs.readFileSync(producerSource)).digest('hex') !== producer.sha256)
  throw new Error('Producer candidate does not match the task source');

const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
const fixtureRoot = path.join(repository, '.artifacts/tests/identity-handoff-heartbeat/offline-fixtures', runId);
fs.mkdirSync(fixtureRoot, { recursive: true });
const observerPackageSource = path.join(repository, 'com.rice.ai-codedb/Editor/AICodedbLifecycleEvidence.cs');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
};

function makeFixture(name, withLog = true) {
  const root = path.join(fixtureRoot, name, 'CodedbTest_2');
  const localAppData = path.join(fixtureRoot, name, 'LOCALAPPDATA');
  const instanceId = 'offline-instance-' + name;
  const instanceRoot = path.join(root, 'AIWork/.runtime/codedb/instances', instanceId);
  const runtime = path.join(root, 'AIWork/.runtime/codedb');
  const packageRoot = path.join(root, 'Packages/fixture/com.rice.ai-codedb');
  fs.mkdirSync(path.join(packageRoot, 'Editor'), { recursive: true });
  fs.copyFileSync(observerPackageSource, path.join(packageRoot, 'Editor/AICodedbLifecycleEvidence.cs'));
  writeJson(path.join(root, 'Packages/manifest.json'), {
    dependencies: { 'com.rice.ai-codedb': 'file:fixture/com.rice.ai-codedb' }
  });
  writeJson(path.join(root, 'AIWork/.runtime/codedb/control/current-instance.json'), {
    project_identity: 'sha256:offline-project-' + name,
    instance_id: instanceId,
    activation_epoch: 'offline-activation-' + name,
    generation_id: 'poc.offline',
    instance_relative_path: 'AIWork/.runtime/codedb/instances/' + instanceId
  });
  writeJson(path.join(instanceRoot, 'instance.json'), {
    state: 'READY', package_version: '0.3.0-preview.5', generation_id: 'poc.offline'
  });
  writeJson(path.join(runtime, 'control/contracts/v0.3-control/v2/supervisor/supervisor-state.json'), {
    readiness_state: 'core_ready', reason_code: 'READY', operational_readiness: {
      state: 'core_ready', reason_code: 'READY', observed_at_utc: new Date().toISOString()
    }
  });
  writeJson(path.join(instanceRoot, 'watch/coordinator/coordinator-state.json'), {
    provider_state: 'ready', adapter_state: 'watching', adapter_worker_state: 'ready',
    desired_state: 'enabled', editor_demand: 'online', editor_session_count: 1,
    runtime: path.join(instanceRoot, 'watch/coordinator').replaceAll('\\', '/')
  });
  fs.mkdirSync(path.join(instanceRoot, 'watch/lifecycle/editor-leases'), { recursive: true });
  fs.mkdirSync(path.join(instanceRoot, 'config'), { recursive: true });
  fs.mkdirSync(path.join(instanceRoot, 'adapter/text-index'), { recursive: true });
  fs.writeFileSync(path.join(instanceRoot, 'config/codedb-mcp.watch.toml'), 'enabled = true\n');
  writeJson(path.join(instanceRoot, 'adapter/text-index/manifest.json'), { schema_version: 1 });
  if (withLog) {
    const logPath = path.join(localAppData, 'Unity/Editor/Editor.log');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.writeFileSync(logPath, 'synthetic offline baseline\n', { flag: 'wx' });
  }
  return { root, localAppData, instanceId, packageRoot };
}

function runObserver(fixture, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [observer, fixture.root, String(timeoutMs)], {
      cwd: repository, env: { ...process.env, LOCALAPPDATA: fixture.localAppData },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', data => { stdout += data.toString(); });
    child.stderr.on('data', data => { stderr += data.toString(); });
    child.on('error', reject);
    child.on('close', code => {
      const line = stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);
      let receipt;
      try { receipt = JSON.parse(line); } catch (error) {
        reject(new Error(`Observer produced no JSON receipt (exit ${code}): ${stdout}${stderr}`));
        return;
      }
      const artifact = path.join(repository, receipt.artifact);
      resolve({ code, stdout, stderr, receipt, report: JSON.parse(fs.readFileSync(artifact, 'utf8')) });
    });
  });
}

function appendEvidence(fixture, selectedInstanceId, afterState = 'Unconfirmed') {
  const started = new Date(Date.now() - 500).toISOString();
  const completed = new Date().toISOString();
  const document = {
    schema_version: 1, checkpoint: 'reconcile_completed', reconcile_epoch: 1,
    reconcile_started_at_utc: started, reconcile_completed_at_utc: completed,
    field_validity_epoch: 'RECONCILE_1', product_state_before: 'Ready',
    product_state_after: afterState, selected_instance_id: selectedInstanceId,
    selected_generation_id: 'poc.offline'
  };
  const logPath = path.join(fixture.localAppData, 'Unity/Editor/Editor.log');
  fs.appendFileSync(logPath,
    `CODEDB_S12_EVIDENCE ${JSON.stringify(document)}\n` +
    `at ${fixture.packageRoot.replaceAll('\\', '/')}/Editor/AICodedbLifecycleEvidence.cs:1155\n`);
}

const cases = [];
const matching = makeFixture('history-optional');
const matchingRun = runObserver(matching, 5000);
setTimeout(() => appendEvidence(matching, matching.instanceId), 500);
const matchingResult = await matchingRun;
cases.push({
  name: 'no-history-then-attributable-record',
  exit_code: matchingResult.code,
  status: matchingResult.report.result.status,
  history_context_status: matchingResult.report.log_read.history_context_status,
  accepted_appended: matchingResult.report.log_read.parser_counters.accepted_appended,
  assertion: matchingResult.report.result.status === 'TRANSITION_CAPTURED'
    && matchingResult.report.log_read.history_context_status === 'NOT_OBSERVED'
    && matchingResult.report.log_read.parser_counters.accepted_appended === 1
});

const wrong = makeFixture('wrong-instance');
const wrongRunPromise = runObserver(wrong, 1500);
setTimeout(() => appendEvidence(wrong, 'offline-instance-other'), 500);
const wrongResult = await wrongRunPromise;
cases.push({
  name: 'wrong-instance-rejected',
  exit_code: wrongResult.code,
  status: wrongResult.report.result.status,
  non_target_instance: wrongResult.report.log_read.parser_counters.non_target_instance,
  assertion: wrongResult.report.result.status === 'NO_WINDOW_OBSERVED'
    && wrongResult.report.log_read.parser_counters.non_target_instance === 1
});

const unreadable = makeFixture('read-error', false);
const unreadableResult = await runObserver(unreadable, 1500);
cases.push({
  name: 'missing-log-stops',
  exit_code: unreadableResult.code,
  status: unreadableResult.report.result.status,
  error_code: unreadableResult.report.result.error_code,
  assertion: unreadableResult.report.result.status === 'READ_ERROR'
    && unreadableResult.report.result.error_code === 'ENOENT'
});

const report = {
  schema_version: 1,
  status: cases.every(item => item.assertion) ? 'PASS' : 'FAIL',
  run_id: runId,
  observer_sha256: crypto.createHash('sha256').update(fs.readFileSync(observer)).digest('hex'),
  cases,
  fixture_scope: 'Synthetic task-local roots only; no Unity consumer, MCP, product service or process control.'
};
const output = path.join(repository, '.artifacts/tests/identity-handoff-heartbeat/offline-check-' + runId + '.json');
fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ status: report.status, artifact: path.relative(repository, output).replaceAll('\\', '/'), sha256: crypto.createHash('sha256').update(fs.readFileSync(output)).digest('hex') }));
if (report.status !== 'PASS') process.exitCode = 2;
