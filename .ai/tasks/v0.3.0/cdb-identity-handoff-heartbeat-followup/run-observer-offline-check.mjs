// Focused synthetic checks. No consumer reads, Unity, MCP or product processes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const taskDir = path.dirname(fileURLToPath(import.meta.url));
const repository = path.resolve(taskDir, '../../../..');
const observer = path.join(taskDir, 'observe-transition-once.mjs');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const inventory = JSON.parse(fs.readFileSync(path.join(taskDir, 'C-SCHEME-PACKAGE-INVENTORY.json'), 'utf8'));
const sources = ['Editor/AICodedbLifecycleEvidence.cs', 'Editor/AICodedbEditorLifecycle.cs',
  'Tools~/codedb-instance-engine.ps1'];
for (const file of sources) {
  const expected = inventory.files.find(item => item.path === file)?.sha256;
  if (!expected || sha(fs.readFileSync(path.join(repository, 'com.rice.ai-codedb', file))) !== expected)
    throw new Error('Accepted fixture source mismatch: ' + file);
}
const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
const fixtureRoot = path.join(repository, '.artifacts/tests/identity-handoff-heartbeat/offline-fixtures', runId);
fs.mkdirSync(fixtureRoot, { recursive: true });
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.fixture-tmp', JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(file + '.fixture-tmp', file);
};
const updateJson = (file, update) => {
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  update(value);
  writeJson(file, value);
};

function makeFixture(name, { withLog = true, leaseAge = 0, leaseCount = 1,
  missingIdentity = false, notReady = false, baselineRecords = 0 } = {}) {
  const root = path.join(fixtureRoot, name, 'CodedbTest_2');
  const localAppData = path.join(fixtureRoot, name, 'LOCALAPPDATA');
  const instanceId = 'offline-instance-' + name;
  const projectIdentity = 'sha256:offline-project-' + name;
  const instanceRoot = path.join(root, 'AIWork/.runtime/codedb/instances', instanceId);
  const runtime = path.join(root, 'AIWork/.runtime/codedb');
  const packageRoot = path.join(root, 'Packages/fixture/com.rice.ai-codedb');
  for (const file of sources) {
    fs.mkdirSync(path.dirname(path.join(packageRoot, file)), { recursive: true });
    fs.copyFileSync(path.join(repository, 'com.rice.ai-codedb', file), path.join(packageRoot, file));
  }
  const reference = 'file:fixture/com.rice.ai-codedb';
  writeJson(path.join(root, 'Packages/manifest.json'), { dependencies: { 'com.rice.ai-codedb': reference } });
  writeJson(path.join(root, 'Packages/packages-lock.json'), {
    dependencies: { 'com.rice.ai-codedb': { version: reference } }
  });
  const pointerPath = path.join(runtime, 'control/current-instance.json');
  writeJson(pointerPath, {
    project_identity: projectIdentity, instance_id: instanceId,
    activation_epoch: 'offline-activation-' + name, generation_id: 'poc.offline',
    instance_relative_path: 'AIWork/.runtime/codedb/instances/' + instanceId
  });
  writeJson(path.join(instanceRoot, 'instance.json'), {
    state: 'READY', package_version: '0.3.0-preview.5', generation_id: 'poc.offline'
  });
  const supervisorPath = path.join(runtime, 'control/contracts/v0.3-control/v2/supervisor/supervisor-state.json');
  const operationPath = path.join(path.dirname(supervisorPath), 'operation.json');
  writeJson(supervisorPath, {
    readiness_state: 'core_ready', reason_code: 'READY', supervisor_id: missingIdentity ? undefined : 'offline-supervisor',
    supervisor_pid: 1234, owner_epoch: 'offline-owner-1', selected_instance_id: instanceId,
    selected_generation_id: 'poc.offline', activation_epoch: 'offline-activation-' + name,
    operational_readiness: { state: notReady ? 'starting' : 'core_ready', reason_code: 'COORDINATOR_OPERATIONAL',
      observed_at_utc: new Date().toISOString() }
  });
  const coordinatorPath = path.join(instanceRoot, 'watch/coordinator/coordinator-state.json');
  writeJson(coordinatorPath, {
    schema_version: 1, coordinator_pid: 2345, lifecycle_id: 'offline-coordinator',
    provider_state: 'ready', adapter_state: 'watching', adapter_worker_state: 'ready',
    desired_state: 'enabled', editor_demand: 'online', editor_session_count: 1,
    runtime: path.join(instanceRoot, 'watch/coordinator').replaceAll('\\', '/')
  });
  const leaseRoot = path.join(instanceRoot, 'watch/lifecycle/editor-leases');
  fs.mkdirSync(leaseRoot, { recursive: true });
  for (let i = 0; i < leaseCount; i++) {
    const heartbeat = Date.now() - leaseAge;
    writeJson(path.join(leaseRoot, `offline-session-${i}.json`), {
      schema_version: 1, managed_by: 'com.rice.ai-codedb', project_identity: projectIdentity,
      session_id: `offline-session-${i}`, editor_pid: 3456, process_start_ticks: '123456',
      created_at_utc: new Date(heartbeat - 1000).toISOString(), heartbeat_at_utc: new Date(heartbeat).toISOString()
    });
  }
  fs.mkdirSync(path.join(instanceRoot, 'config'), { recursive: true });
  fs.writeFileSync(path.join(instanceRoot, 'config/codedb-mcp.watch.toml'), 'enabled = true\n');
  writeJson(path.join(instanceRoot, 'adapter/text-index/manifest.json'), { schema_version: 1 });
  const logPath = path.join(localAppData, 'Unity/Editor/Editor.log');
  if (withLog) {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.writeFileSync(logPath, 'synthetic offline baseline\n', { flag: 'wx' });
  }
  const fixture = { root, localAppData, instanceId, packageRoot, pointerPath, supervisorPath,
    coordinatorPath, operationPath, leaseRoot, logPath };
  for (let i = 0; i < baselineRecords; i++) appendEvidence(fixture, instanceId, 'Ready');
  return fixture;
}

function appendEvidence(fixture, selectedInstanceId, afterState = 'Unconfirmed') {
  const document = {
    schema_version: 1, checkpoint: 'reconcile_completed', reconcile_epoch: 1,
    reconcile_started_at_utc: new Date(Date.now() - 300).toISOString(),
    reconcile_completed_at_utc: new Date().toISOString(), field_validity_epoch: 'RECONCILE_1',
    product_state_before: 'Ready', product_state_after: afterState,
    selected_instance_id: selectedInstanceId, selected_generation_id: 'poc.offline',
    supervisor_identity_change_count: 9999
  };
  fs.appendFileSync(fixture.logPath, `CODEDB_S12_EVIDENCE ${JSON.stringify(document)}\n` +
    `at ${fixture.packageRoot.replaceAll('\\', '/')}/Editor/AICodedbLifecycleEvidence.cs:1155\n`);
}

function runObserver(fixture, timeoutMs, actions = []) {
  return new Promise(resolve => {
    const started = performance.now();
    const child = spawn(process.execPath, [observer, fixture.root, String(timeoutMs)], {
      cwd: repository, env: { ...process.env, LOCALAPPDATA: fixture.localAppData },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '', stderr = '', watchdogFired = false, actionError = null, spawnError = null;
    const mutationTimes = [];
    const timers = actions.map(([delay, action]) => setTimeout(() => {
      try { action(); mutationTimes.push({ delay_ms: delay, at_utc: new Date().toISOString() }); }
      catch (error) { actionError = String(error); }
    }, delay));
    // Only this harness-owned child may be killed, never an external process.
    const watchdog = setTimeout(() => { watchdogFired = true; child.kill(); }, timeoutMs + 5000);
    child.stdout.on('data', data => { stdout += data.toString(); });
    child.stderr.on('data', data => { stderr += data.toString(); });
    child.on('error', error => { spawnError = String(error); });
    child.on('close', (code, signal) => {
      clearTimeout(watchdog);
      for (const timer of timers) clearTimeout(timer);
      let receipt = null, report = null, receiptError = null;
      try {
        receipt = JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).at(-1));
        const bytes = fs.readFileSync(path.join(repository, receipt.artifact));
        if (sha(bytes) !== receipt.sha256) throw new Error('Receipt hash mismatch');
        report = JSON.parse(bytes.toString('utf8'));
      } catch (error) { receiptError = String(error); }
      resolve({ code, signal, stdout, stderr, receipt, report, watchdog_fired: watchdogFired,
        action_error: actionError, spawn_error: spawnError, receipt_error: receiptError,
        elapsed_ms: performance.now() - started, mutation_times: mutationTimes });
    });
  });
}

const specifications = [];
function test(name, options, timeout, actions, assert) {
  specifications.push(async () => {
    const fixture = makeFixture(name, options);
    const output = await runObserver(fixture, timeout, actions(fixture));
    const r = output.report;
    const infrastructure = !output.watchdog_fired && !output.action_error && !output.spawn_error
      && !output.receipt_error && !output.signal && output.stderr === '' && r
      && r.resources.watchers_registered === r.resources.watchers_closed && r.resources.timers_cleared
      && r.snapshot_count <= r.snapshot_limit && r.human_ui_state === 'NOT_DIRECTLY_READ'
      && (output.code === 0) === ['NO_EVENT_WITHIN_BOUND', 'TRANSITION_CAPTURED', 'INITIAL_CONDITION_OBSERVED'].includes(r.result.status);
    return { name, assertion: Boolean(infrastructure && assert(r)), ...output };
  });
}
const noEvent = r => r.result.status === 'NO_EVENT_WITHIN_BOUND' && r.first_trigger === null;
test('matching-log', {}, 3500, f => [[700, () => appendEvidence(f, f.instanceId)]],
  r => r.first_trigger?.kind === 'lifecycle_evidence' && r.result.context_status === 'OBSERVED'
    && r.log_read.history_context_status === 'NOT_OBSERVED' && r.log_read.parser_counters.accepted_appended === 1);
test('foreign-log', {}, 3000, f => [[700, () => appendEvidence(f, 'offline-other')]],
  r => noEvent(r) && r.log_read.parser_counters.non_target_instance === 1);
test('missing-log', { withLog: false }, 2000, () => [],
  r => r.result.status === 'READ_ERROR' && r.result.error_code === 'ENOENT');
test('maintenance', {}, 5600, f => [
  [700, () => {
    writeJson(f.operationPath, { operation_id: 'offline-op', state: 'running', phase: 'executing' });
    updateJson(f.supervisorPath, s => { s.readiness_state = 'maintenance'; s.reason_code = 'SUPERVISOR_MAINTENANCE'; });
  }],
  [3000, () => {
    updateJson(f.operationPath, s => { s.state = 'completed'; s.phase = 'completed'; });
    updateJson(f.supervisorPath, s => { s.readiness_state = 'core_ready'; s.reason_code = 'READY'; });
  }]
], r => noEvent(r) && r.maintenance_terminal_evidence === 'OBSERVED_ON_DISK'
  && r.observation_trace.some(t => t.supervisor_state === 'maintenance' && t.operational_state === 'core_ready'));
test('operational-departure', {}, 3500, f => [[700, () => updateJson(f.supervisorPath, s => {
  s.operational_readiness.state = 'starting'; s.operational_readiness.reason_code = 'COORDINATOR_STARTING';
})]], r => r.first_trigger?.kind === 'operational_state'
  && r.first_trigger.snapshot.backend.operational_state === 'starting');
test('adjacent-identity', {}, 6200, f => [
  [700, () => { appendEvidence(f, f.instanceId, 'Ready'); updateJson(f.supervisorPath, s => { s.last_event = 'same-owner-1'; }); }],
  [2700, () => updateJson(f.supervisorPath, s => { s.last_event = 'same-owner-2'; })],
  [3300, () => updateJson(f.supervisorPath, s => { s.owner_epoch = 'offline-owner-2'; })]
], r => r.first_trigger?.kind === 'identity_change'
  && JSON.stringify(r.first_trigger.changed_fields) === '["owner_epoch"]'
  && r.observation_trace.filter(t => t.kind === 'identity_change').length === 1
  && r.log_read.parser_counters.accepted_appended === 1);
test('partial-comparison', { missingIdentity: true }, 3500, f => [[700, () =>
  updateJson(f.supervisorPath, s => { s.supervisor_id = 'offline-supervisor'; s.owner_epoch = 'offline-owner-2'; })]],
  r => r.first_trigger?.kind === 'identity_change'
    && r.first_trigger.snapshot.identity_comparison.disposition === 'INCOMPLETE'
    && r.first_trigger.snapshot.identity_comparison.previous_missing_fields.includes('supervisor_id')
    && JSON.stringify(r.first_trigger.changed_fields) === '["owner_epoch"]');
test('heartbeat-without-events', { leaseAge: 86000 }, 7000, () => [],
  r => r.first_trigger?.kind === 'disk_heartbeat_expiry' && r.raw_notifications === 0
    && r.first_trigger.snapshot.trigger.includes('heartbeat_expiry')
    && r.first_trigger.snapshot.leases.entries[0].heartbeat_age_ms > 90000);
test('event-storm', {}, 5500, f => {
  const actions = [];
  for (let ms = 700; ms <= 4000; ms += 30) actions.push([ms, () =>
    updateJson(f.supervisorPath, s => { s.last_event = 'storm-' + ms; if (ms >= 1800) s.operational_readiness.state = 'starting'; })]);
  return actions;
}, r => r.first_trigger?.kind === 'operational_state' && r.raw_notifications > r.snapshot_count * 4
  && r.snapshot_count <= 6
  && Date.parse(r.first_trigger.observed_at_utc) - Date.parse(r.started_at_utc) < 4000);
test('pointer-change', {}, 3500, f => [[700, () => updateJson(f.pointerPath, p => { p.activation_epoch = 'changed'; })]],
  r => r.result.status === 'POINTER_CHANGED' && r.final_pointer_stable === false);
test('malformed-state', {}, 3500, f => [[700, () => fs.writeFileSync(f.supervisorPath, '{invalid')]],
  r => r.result.status === 'READ_ERROR' && r.result.error_code === 'STATE_READ_ERROR');
test('log-truncation', {}, 3500, f => [[700, () => fs.writeFileSync(f.logPath, '')]],
  r => r.result.status === 'READ_ERROR' && r.result.error_code === 'LOG_REPLACED_OR_TRUNCATED');
test('lease-cap', { leaseCount: 9 }, 2000, () => [],
  r => r.result.status === 'INCOMPLETE_BOUND_REACHED' && r.result.error_code === 'LEASE_RECORD_CAP_REACHED');
test('baseline-log-cap', { baselineRecords: 9 }, 2000, () => [],
  r => r.result.status === 'INCOMPLETE_BOUND_REACHED' && r.result.error_code === 'BASELINE_LOG_RECORD_CAP_REACHED'
    && r.lifecycle_evidence.baseline.length === 8);
test('initial-not-ready', { notReady: true }, 1800, () => [],
  r => r.result.status === 'INITIAL_CONDITION_OBSERVED' && r.first_trigger.kind === 'baseline');

// Cases have independent synthetic roots; collect every result, including failures.
const settled = await Promise.allSettled(specifications.map(run => run()));
const cases = settled.map((item, index) => item.status === 'fulfilled' ? item.value
  : { name: 'fixture-' + index, assertion: false, error: String(item.reason) });
const report = {
  schema_version: 1, status: cases.every(item => item.assertion) ? 'PASS' : 'FAIL', run_id: runId,
  observer_sha256: sha(fs.readFileSync(observer)), harness_sha256: sha(fs.readFileSync(fileURLToPath(import.meta.url))),
  cases, fixture_scope: 'Synthetic task-local roots only. Child watchdog controls only harness-owned observers.'
};
const output = path.join(repository, '.artifacts/tests/identity-handoff-heartbeat/offline-check-' + runId + '.json');
const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
fs.writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ status: report.status, artifact: path.relative(repository, output).replaceAll('\\', '/'),
  sha256: sha(bytes), cases: cases.map(c => ({ name: c.name, pass: c.assertion, status: c.report?.result.status })) }));
if (report.status !== 'PASS') process.exitCode = 2;
