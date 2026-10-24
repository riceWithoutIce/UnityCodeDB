// Task-owned passive observer. No product writes, service calls or process control.
// Observe once for <=120 seconds; separate maintenance, readiness and disk liveness.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const rootArg = process.argv[2];
const timeoutMs = Number(process.argv[3] ?? 120000);
if (!rootArg) throw new Error('Usage: node observe-transition-once.mjs <CodedbTest_2-root> [timeout-ms]');
if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000)
  throw new Error('timeout-ms must be an integer between 1000 and 120000');

const root = fs.realpathSync(path.resolve(rootArg));
if (path.basename(root) !== 'CodedbTest_2') throw new Error('Wrong target project');
const runtime = fs.realpathSync(path.join(root, 'AIWork/.runtime/codedb'));
const now = () => new Date().toISOString();
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const inside = (file, base) => file === base || file.startsWith(base + path.sep);
const rel = file => path.relative(root, file).replaceAll('\\', '/');
const pointerPath = path.join(runtime, 'control/current-instance.json');
const maxBytes = 1024 * 1024;
const snapshotIntervalMs = 2000;
const maximumSnapshots = 64;
const heartbeatStaleMs = 90000;
const readRecord = [];
let initialPointer = null;
let initialPointerHash = null;
let lastPointerHash = null;
let instanceRoot = null;
let paths = null;

function fail(code) { throw Object.assign(new Error(code), { code }); }
function errorCode(error) {
  return /^[A-Z_0-9]{1,80}$/.test(error?.code ?? '') ? error.code : 'OBSERVATION_ERROR';
}

function safePath(file, label) {
  const resolved = path.resolve(file);
  if (!inside(resolved, runtime)) fail('PATH_OUT_OF_SCOPE');
  const parent = fs.realpathSync(path.dirname(resolved));
  if (!inside(parent, runtime)) fail('PATH_OUT_OF_SCOPE');
  if (fs.existsSync(resolved) && !inside(fs.realpathSync(resolved), runtime)) fail('PATH_OUT_OF_SCOPE');
  return resolved;
}

function readJson(file, label, optional = false) {
  const resolved = safePath(file, label);
  const record = { file: rel(resolved), read_at_utc: now() };
  readRecord.push(record);
  try {
    const descriptor = fs.openSync(resolved, 'r');
    let bytes;
    try {
      const size = fs.fstatSync(descriptor).size;
      if (size > maxBytes) fail('JSON_SIZE_CAP_REACHED');
      bytes = Buffer.alloc(size);
      if (fs.readSync(descriptor, bytes, 0, size, 0) !== size) fail('SHORT_JSON_READ');
    } finally { fs.closeSync(descriptor); }
    record.sha256 = sha(bytes);
    record.status = 'READ';
    if (resolved === pointerPath) lastPointerHash = record.sha256;
    const value = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_JSON_RECORD');
    return value;
  } catch (error) {
    record.status = error?.code === 'ENOENT' ? 'MISSING' : 'UNREADABLE';
    record.error_code = errorCode(error);
    if (optional && error?.code === 'ENOENT') return null;
    throw Object.assign(new Error('State read failed'), { code: 'STATE_READ_ERROR', detail_code: record.error_code });
  }
}

function checkPointer() {
  const pointer = readJson(pointerPath, 'selected pointer');
  if (initialPointerHash && lastPointerHash !== initialPointerHash) fail('POINTER_CHANGED');
  return pointer;
}

function pick(value, keys) {
  return Object.fromEntries(keys.map(key => {
    const item = value?.[key];
    if (item == null || typeof item === 'boolean' || typeof item === 'number') return [key, item ?? null];
    return [key, typeof item === 'string' && /^[A-Za-z0-9_.:+ -]{0,160}$/.test(item) ? item : 'OMITTED'];
  }));
}

function ageMs(value) {
  const parsed = Date.parse(value ?? '');
  return Number.isFinite(parsed) ? Date.now() - parsed : null;
}

function pathMatches(value, expected) {
  if (typeof value !== 'string') return false;
  return path.resolve(value).replaceAll('\\', '/').toLowerCase()
    === path.resolve(expected).replaceAll('\\', '/').toLowerCase();
}

function initializePaths() {
  if (!inside(runtime, root)) fail('PATH_OUT_OF_SCOPE');
  initialPointer = readJson(pointerPath, 'selected pointer');
  initialPointerHash = lastPointerHash;
  if (!initialPointer?.instance_id || !initialPointer?.instance_relative_path
      || !initialPointer?.generation_id || !initialPointer?.project_identity) fail('POINTER_INCOMPLETE');
  instanceRoot = safePath(path.join(root, initialPointer.instance_relative_path), 'selected instance');
  const supervisorRoot = safePath(path.join(runtime, 'control/contracts/v0.3-control/v2/supervisor'), 'Supervisor root');
  const coordinatorRoot = safePath(path.join(instanceRoot, 'watch/coordinator'), 'Coordinator root');
  const leaseRoot = safePath(path.join(instanceRoot, 'watch/lifecycle/editor-leases'), 'Editor lease root');
  paths = {
    pointer: pointerPath, instance: path.join(instanceRoot, 'instance.json'),
    supervisor: path.join(supervisorRoot, 'supervisor-state.json'),
    operation: path.join(supervisorRoot, 'operation.json'),
    coordinator: path.join(coordinatorRoot, 'coordinator-state.json'),
    supervisorRoot, coordinatorRoot, leaseRoot
  };
}

function readLeases() {
  let names = [];
  try {
    names = fs.readdirSync(paths.leaseRoot).filter(name => /^[A-Za-z0-9._-]+\.json$/.test(name)).sort();
  } catch { fail('LEASE_DIRECTORY_UNREADABLE'); }
  if (names.length > 8) fail('LEASE_RECORD_CAP_REACHED');
  return {
    directory_status: 'READ',
    count: names.length,
    truncated: names.length > 8,
    entries: names.slice(0, 8).map(name => {
      const lease = readJson(path.join(paths.leaseRoot, name), 'Editor lease');
      const created = Date.parse(lease?.created_at_utc ?? '');
      const heartbeat = Date.parse(lease?.heartbeat_at_utc ?? '');
      const bound = lease?.schema_version === 1 && lease?.managed_by === 'com.rice.ai-codedb'
        && lease?.project_identity === initialPointer.project_identity
        && typeof lease?.session_id === 'string' && name === `${lease.session_id}.json`;
      const validTime = Number.isFinite(created) && Number.isFinite(heartbeat)
        && created <= heartbeat && heartbeat <= Date.now() + 30000;
      return {
        file: name,
        ...pick(lease, ['schema_version', 'managed_by', 'session_id', 'editor_pid',
          'process_start_ticks', 'project_identity', 'created_at_utc', 'heartbeat_at_utc']),
        heartbeat_age_ms: ageMs(lease?.heartbeat_at_utc),
        heartbeat_time_state: !bound ? 'UNBOUND_METADATA' : !validTime ? 'INVALID_TIME'
          : Date.now() - heartbeat > heartbeatStaleMs ? 'EXPIRED_TIME' : 'CURRENT_TIME',
        filename_matches_session: name === `${lease?.session_id}.json`,
        process_liveness: 'NOT_PROBED'
      };
    })
  };
}

function backendClassification(supervisor, coordinator) {
  const operational = supervisor?.operational_readiness;
  if (!['core_ready', 'starting', 'degraded', 'stopping'].includes(operational?.state)
      || typeof coordinator?.provider_state !== 'string'
      || typeof coordinator?.adapter_state !== 'string'
      || typeof coordinator?.adapter_worker_state !== 'string'
      || !['enabled', 'disabled'].includes(coordinator?.desired_state)
      || !['online', 'offline'].includes(coordinator?.editor_demand)
      || !Number.isInteger(coordinator?.editor_session_count) || coordinator.editor_session_count < 0)
    fail('CLASSIFICATION_FIELDS_INVALID');
  const backend = {
    supervisor_state: supervisor?.readiness_state ?? null,
    supervisor_reason: supervisor?.reason_code ?? null,
    operational_state: operational?.state ?? null,
    operational_reason: operational?.reason_code ?? null,
    provider_state: coordinator?.provider_state ?? null,
    adapter_state: coordinator?.adapter_state ?? null,
    adapter_worker_state: coordinator?.adapter_worker_state ?? null,
    desired_state: coordinator?.desired_state ?? null,
    editor_demand: coordinator?.editor_demand ?? null,
    editor_session_count: coordinator?.editor_session_count ?? null
  };
  const readyShape = backend.operational_state === 'core_ready'
    && backend.provider_state === 'ready'
    && ['watching', 'pending', 'building'].includes(backend.adapter_state)
    && backend.adapter_worker_state === 'ready'
    && backend.desired_state === 'enabled'
    && backend.editor_demand === 'online'
    && Number(backend.editor_session_count) > 0;
  return { backend, classification: readyShape ? 'OPERATIONAL_READY_ON_DISK' : 'OPERATIONAL_NOT_READY_ON_DISK' };
}

function readSnapshot(trigger) {
  if (snapshotCount >= maximumSnapshots) fail('OBSERVATION_READ_CAP_REACHED');
  snapshotCount += 1;
  const pointer = checkPointer();
  const instance = readJson(paths.instance, 'selected instance');
  const supervisor = readJson(paths.supervisor, 'Supervisor state');
  const operation = readJson(paths.operation, 'Supervisor operation', true);
  const coordinator = readJson(paths.coordinator, 'Coordinator state');
  const leases = readLeases();
  const { backend, classification } = backendClassification(supervisor, coordinator);
  const operational = supervisor?.operational_readiness;
  return {
    captured_at_utc: now(),
    trigger,
    classification,
    backend,
    pointer: pick(pointer, ['project_identity', 'instance_id', 'activation_epoch', 'generation_id']),
    instance: pick(instance, ['state', 'package_version', 'generation_id']),
    supervisor: {
      ...pick(supervisor, ['readiness_state', 'reason_code', 'coordinator_failure_category',
        'updated_at_utc', 'last_event', 'supervisor_id', 'supervisor_pid', 'owner_epoch',
        'selected_instance_id', 'selected_generation_id', 'activation_epoch']),
      operational_readiness: {
        ...pick(operational, ['observation_id', 'revision', 'observed_at_utc', 'state',
          'reason_code', 'owner_epoch', 'selected_instance_id', 'activation_epoch']),
        age_ms: ageMs(operational?.observed_at_utc)
      }
    },
    operation: pick(operation, ['operation_id', 'owner_epoch', 'name', 'state', 'phase',
      'execution_disposition', 'started_at_utc', 'completed_at_utc']),
    coordinator: {
      ...pick(coordinator, ['schema_version', 'generation_id', 'lifecycle_id', 'provider_state',
        'coordinator_pid',
        'provider_start_phase', 'adapter_enabled', 'adapter_state', 'adapter_worker_state',
        'adapter_debounce_ms', 'desired_state', 'policy_state', 'manual_mode', 'editor_demand',
        'editor_session_count', 'last_lease_scan_at_utc', 'started_at_utc', 'provider_ready_at_utc',
        'last_event', 'adapter_last_event_at_utc']),
      lease_scan_age_ms: ageMs(coordinator?.last_lease_scan_at_utc),
      path_checks: {
        runtime: pathMatches(coordinator?.runtime, paths.coordinatorRoot),
        provider_config_present: fs.existsSync(path.join(instanceRoot, 'config/codedb-mcp.watch.toml')),
        adapter_manifest_present: fs.existsSync(path.join(instanceRoot, 'adapter/text-index/manifest.json'))
      }
    },
    leases
  };
}

const startedAt = now();
const deadline = performance.now() + timeoutMs;
let baseline = null;
let finished = false;
const watchers = [];
let deadlineTimer = null;
let contextTimer = null;
let eventTimer = null;
let heartbeatTimer = null;
let eventBatches = 0;
let snapshotCount = 0;
let lastScheduledSnapshotAt = -Infinity;
let lastSnapshot = null;
let previousIdentity = null;
let firstMaintenanceId = null;
let lastMaintenanceKey = null;
const trace = [];
let pendingLifecycleEvidence = null;
let rawNotifications = 0;
const pendingSources = new Set();
const outputBase = path.join(repository, '.artifacts/tests/identity-handoff-heartbeat');
let resolveDone;
const done = new Promise(resolve => { resolveDone = resolve; });
let firstTrigger = null;
let logState = null;
let packageBinding = null;
const baselineEvidence = [];
const newEvidence = [];
const logCounters = {
  marker_seen: 0,
  json_parse_failed: 0,
  non_target_instance: 0,
  missing_reconcile_epoch: 0,
  stack_unmatched: 0,
  accepted_total: 0,
  accepted_baseline: 0,
  accepted_appended: 0
};
const logFields = [
  'checkpoint', 'reconcile_epoch', 'reconcile_started_at_utc', 'reconcile_completed_at_utc',
  'source_stage', 'product_state_before', 'product_state_after', 'field_validity_epoch',
  'command_action', 'command_outcome', 'command_phase', 'command_reason_code',
  'command_cleanup_state', 'command_identity_disposition', 'command_action_id',
  'selected_instance_id', 'selected_generation_id', 'last_product_state',
  'prerequisite_evidence_disposition', 'coordinator_admission_disposition',
  'post_admission_disposition', 'post_admission_prerequisite_state',
  'post_admission_installed_state', 'post_admission_configured_state',
  'post_admission_mcp_available_state', 'current_instance_state',
  'current_instance_convergence_plan', 'materializer_command_count', 'supervisor_ensure_count',
  'supervisor_observation_count', 'supervisor_identity_change_count'
];

function initializeLog() {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'Packages/manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
  const reference = manifest.dependencies?.['com.rice.ai-codedb'];
  if (typeof reference !== 'string' || !reference.startsWith('file:')) fail('PACKAGE_REFERENCE_UNEXPECTED');
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'Packages/packages-lock.json'), 'utf8').replace(/^\uFEFF/, ''));
  if (lock.dependencies?.['com.rice.ai-codedb']?.version !== reference) fail('PACKAGE_LOCK_MISMATCH');
  const packageRoot = fs.realpathSync(path.resolve(root, 'Packages', reference.slice(5)));
  const inventoryBytes = fs.readFileSync(new URL('./C-SCHEME-PACKAGE-INVENTORY.json', import.meta.url));
  const inventory = JSON.parse(inventoryBytes.toString('utf8').replace(/^\uFEFF/, ''));
  const sourceBindings = ['Editor/AICodedbLifecycleEvidence.cs', 'Editor/AICodedbEditorLifecycle.cs',
    'Tools~/codedb-instance-engine.ps1'].map(file => {
    const expected = inventory.files.find(item => item.path === file)?.sha256;
    const actual = sha(fs.readFileSync(path.join(packageRoot, file)));
    if (!expected || actual !== expected) fail('ACCEPTED_SOURCE_MISMATCH');
    return { file, sha256: actual };
  });
  if (!process.env.LOCALAPPDATA) fail('LOG_ROOT_UNAVAILABLE');
  const logPath = path.join(process.env.LOCALAPPDATA, 'Unity/Editor/Editor.log');
  const stat = fs.statSync(logPath);
  const offset = Math.max(0, stat.size - 512 * 1024);
  packageBinding = { reference, manifest_lock_match: true, inventory_sha256: sha(inventoryBytes),
    source_bindings: sourceBindings, scope: 'THREE_DIAGNOSTIC_AND_REPAIR_SOURCES_NOT_FULL_PACKAGE_CLOSURE' };
  logState = {
    path: logPath, device: stat.dev, inode: stat.ino, offset,
    baseline_bytes: 0, appended_bytes: 0, decoder: new StringDecoder('utf8'),
    carry: '', pending: null, initializing: true,
    sourceFragment: packageRoot.replaceAll('\\', '/').toLowerCase() + '/editor/'
  };
  readLog(true, offset > 0);
  logState.initializing = false;
}

function acceptEvidence(pending) {
  const document = pending.document;
  const epochValid = Number.isInteger(document.reconcile_epoch) && document.reconcile_epoch > 0
    && document.field_validity_epoch === `RECONCILE_${document.reconcile_epoch}`;
  const entry = {
    observed_at_utc: now(), evidence_sha256: sha(Buffer.from(pending.raw)),
    instance_and_package_stack_match: true, epoch_fields_valid: epochValid,
    ...pick(document, logFields)
  };
  logCounters.accepted_total += 1;
  if (logState.initializing) {
    if (baselineEvidence.length >= 8) fail('BASELINE_LOG_RECORD_CAP_REACHED');
    baselineEvidence.push(entry);
    logCounters.accepted_baseline += 1;
    return;
  }
  if (newEvidence.length >= 64) fail('LOG_RECORD_CAP_REACHED');
  newEvidence.push(entry);
  logCounters.accepted_appended += 1;
  const before = document.product_state_before;
  const after = document.product_state_after;
  const completedAt = Date.parse(document.reconcile_completed_at_utc);
  if (!firstTrigger && epochValid && document.checkpoint === 'reconcile_completed'
      && Number.isFinite(completedAt) && completedAt >= Date.parse(startedAt)
      && typeof before === 'string' && before && typeof after === 'string' && after
      && (after !== 'Ready' || before !== after)) {
    pendingLifecycleEvidence ??= entry;
  }
}

function consumeLogLine(line) {
  const marker = 'CODEDB_S12_EVIDENCE ';
  const position = line.indexOf(marker);
  if (position >= 0) {
    if (logState.pending) logCounters.stack_unmatched += 1;
    logState.pending = null;
    logCounters.marker_seen += 1;
    const raw = line.slice(position + marker.length).trim();
    let document;
    try { document = JSON.parse(raw); } catch { logCounters.json_parse_failed += 1; return; }
    if (document?.selected_instance_id !== initialPointer.instance_id) {
      logCounters.non_target_instance += 1;
      return;
    }
    if (!Object.hasOwn(document, 'reconcile_epoch')) {
      logCounters.missing_reconcile_epoch += 1;
      return;
    }
    logState.pending = { document, raw, lines: 0 };
    return;
  }
  const pending = logState.pending;
  if (!pending) return;
  pending.lines += 1;
  if (line.replaceAll('\\', '/').toLowerCase().includes(logState.sourceFragment)) {
    logState.pending = null;
    acceptEvidence(pending);
  } else if (pending.lines >= 48) {
    logState.pending = null;
    logCounters.stack_unmatched += 1;
  }
}

function readLog(isBaseline = false, discardFirstLine = false) {
  const descriptor = fs.openSync(logState.path, 'r');
  let bytes;
  try {
    const stat = fs.fstatSync(descriptor);
    if (stat.dev !== logState.device || stat.ino !== logState.inode || stat.size < logState.offset)
      fail('LOG_REPLACED_OR_TRUNCATED');
    const length = stat.size - logState.offset;
    if (isBaseline && length > 512 * 1024) fail('BASELINE_LOG_SIZE_CAP_REACHED');
    if (!isBaseline && logState.appended_bytes + length > 1024 * 1024) fail('APPENDED_LOG_SIZE_CAP_REACHED');
    if (length === 0) return;
    bytes = Buffer.alloc(length);
    if (fs.readSync(descriptor, bytes, 0, length, logState.offset) !== length) fail('SHORT_LOG_READ');
    logState.offset += length;
    if (isBaseline) logState.baseline_bytes += length;
    else logState.appended_bytes += length;
  } finally { fs.closeSync(descriptor); }
  const lines = (logState.carry + logState.decoder.write(bytes)).split('\n');
  logState.carry = lines.pop();
  if (logState.carry.length > 64 * 1024) fail('LOG_LINE_SIZE_CAP_REACHED');
  if (discardFirstLine) lines.shift();
  for (const line of lines) {
    if (finished) break;
    if (line.length > 64 * 1024) fail('LOG_LINE_SIZE_CAP_REACHED');
    consumeLogLine(line.replace(/\r$/, ''));
  }
}

function contextEvidence() {
  if (!firstTrigger) return null;
  const candidates = [...baselineEvidence, ...newEvidence].filter(entry =>
    entry.epoch_fields_valid && entry.checkpoint === 'reconcile_completed');
  if (firstTrigger.kind === 'lifecycle_evidence') {
    const entry = candidates.findLast(item => item.reconcile_epoch === firstTrigger.reconcile_epoch);
    return entry ? { relation: 'EXPLICIT_TRIGGER_EPOCH', evidence: entry } : null;
  }
  const at = Date.parse(firstTrigger.classification_observed_at_utc ?? firstTrigger.observed_at_utc);
  const entry = candidates.findLast(item => {
    const start = Date.parse(item.reconcile_started_at_utc);
    const end = Date.parse(item.reconcile_completed_at_utc);
    return Number.isFinite(start) && Number.isFinite(end) && start <= at && at <= end;
  });
  return entry ? { relation: 'TIME_INTERVAL_OVERLAP_ONLY', evidence: entry } : null;
}

function recordTrace(entry) {
  if (trace.length >= 8) fail('TRACE_RECORD_CAP_REACHED');
  trace.push(entry);
}

function identityTuple(snapshot) {
  const s = snapshot.supervisor;
  return {
    supervisor_id: s.supervisor_id, supervisor_pid: s.supervisor_pid, owner_epoch: s.owner_epoch,
    selected_instance_id: s.selected_instance_id, selected_generation_id: s.selected_generation_id,
    activation_epoch: s.activation_epoch, coordinator_pid: snapshot.coordinator.coordinator_pid,
    coordinator_lifecycle_id: snapshot.coordinator.lifecycle_id
  };
}

function hasIdentity(value) {
  return typeof value === 'number' ? Number.isSafeInteger(value) && value > 0
    : typeof value === 'string' && value.length > 0 && value !== 'OMITTED';
}

function inspectSnapshot(snapshot, initial = false) {
  const conditions = [];
  if (snapshot.classification !== 'OPERATIONAL_READY_ON_DISK')
    conditions.push({ kind: 'operational_state', classification: snapshot.classification });
  const current = identityTuple(snapshot);
  const missing = Object.keys(current).filter(key => !hasIdentity(current[key]));
  const previousMissing = previousIdentity
    ? Object.keys(previousIdentity).filter(key => !hasIdentity(previousIdentity[key])) : [];
  const changed = previousIdentity ? Object.keys(current).filter(key =>
    hasIdentity(current[key]) && hasIdentity(previousIdentity[key]) && current[key] !== previousIdentity[key]) : [];
  snapshot.identity_comparison = {
    disposition: initial ? 'BASELINE' : missing.length || previousMissing.length
      ? 'INCOMPLETE' : 'ADJACENT_OBSERVATIONS',
    missing_fields: missing, previous_missing_fields: previousMissing, changed_fields: changed,
    process_identity_validation: 'NOT_PROBED'
  };
  if (changed.length) {
    const entry = { kind: 'identity_change', observed_at_utc: snapshot.captured_at_utc,
      changed_fields: changed, previous: previousIdentity, current };
    recordTrace(entry);
    conditions.push(entry);
  }
  previousIdentity = current;

  const operation = snapshot.operation;
  const maintenance = snapshot.supervisor.readiness_state === 'maintenance' || operation.state === 'running';
  if (firstMaintenanceId === null && maintenance)
    firstMaintenanceId = { value: operation.operation_id };
  if (firstMaintenanceId && operation.operation_id === firstMaintenanceId.value) {
    const key = JSON.stringify([snapshot.supervisor.readiness_state, operation]);
    if (key !== lastMaintenanceKey) {
      recordTrace({ kind: 'maintenance_observation', observed_at_utc: snapshot.captured_at_utc,
        supervisor_state: snapshot.supervisor.readiness_state,
        operational_state: snapshot.backend.operational_state, operation });
      lastMaintenanceKey = key;
    }
  }

  const currentCount = snapshot.leases.entries.filter(entry => entry.heartbeat_time_state === 'CURRENT_TIME').length;
  const expiredCount = snapshot.leases.entries.filter(entry => entry.heartbeat_time_state === 'EXPIRED_TIME').length;
  snapshot.heartbeat = {
    disposition: currentCount ? 'CURRENT_TIMESTAMP_PRESENT' : expiredCount ? 'EXPIRED_TIMESTAMPS_ONLY' : 'NOT_ESTABLISHED',
    current_timestamp_count: currentCount, expired_timestamp_count: expiredCount,
    threshold_ms: heartbeatStaleMs, process_identity_validation: 'NOT_PROBED'
  };
  if (!currentCount && expiredCount)
    conditions.push({ kind: 'disk_heartbeat_expiry', evidence: snapshot.heartbeat });
  lastSnapshot = snapshot;
  armHeartbeatExpiry(snapshot);
  return conditions;
}

function armHeartbeatExpiry(snapshot) {
  if (heartbeatTimer) clearTimeout(heartbeatTimer);
  heartbeatTimer = null;
  if (firstTrigger || finished) return;
  const expiries = snapshot.leases.entries.filter(entry => entry.heartbeat_time_state === 'CURRENT_TIME')
    .map(entry => Date.parse(entry.heartbeat_at_utc) + heartbeatStaleMs + 1);
  if (!expiries.length) return;
  const delay = Math.max(1, Math.min(...expiries) - Date.now());
  if (delay >= deadline - performance.now()) return;
  heartbeatTimer = setTimeout(() => {
    heartbeatTimer = null;
    pendingSources.add('heartbeat_expiry');
    scheduleChanges();
  }, delay);
}

function captureTrigger(kind, detail, snapshot, terminal = false) {
  if (finished || firstTrigger) return;
  const observedAt = now();
  firstTrigger = { kind, observed_at_utc: observedAt, ...detail, snapshot };
  if (heartbeatTimer) clearTimeout(heartbeatTimer);
  heartbeatTimer = null;
  const context = contextEvidence();
  if (context || terminal) { completeObservation(context); return; }
  const remaining = Math.max(0, deadline - performance.now());
  contextTimer = setTimeout(() => guarded(() => sampleChanges(['context_deadline'], true)), Math.min(30000, remaining));
}

function capturedStatus() {
  return firstTrigger?.kind === 'baseline' ? 'INITIAL_CONDITION_OBSERVED' : 'TRANSITION_CAPTURED';
}

function completeObservation(context = contextEvidence()) {
  writeResult({ status: firstTrigger ? capturedStatus() : 'NO_EVENT_WITHIN_BOUND',
    context_status: firstTrigger ? (context ? 'OBSERVED' : 'NOT_OBSERVED_WITHIN_BOUND') : 'NOT_APPLICABLE', context });
}

function closeAll() {
  let closed = 0;
  for (const watcher of watchers) { watcher.close(); closed += 1; }
  for (const timer of [deadlineTimer, contextTimer, eventTimer, heartbeatTimer]) if (timer) clearTimeout(timer);
  deadlineTimer = contextTimer = eventTimer = heartbeatTimer = null;
  return { watchers_registered: watchers.length, watchers_closed: closed,
    timers_cleared: [deadlineTimer, contextTimer, eventTimer, heartbeatTimer].every(timer => timer === null) };
}

function writeResult(result) {
  if (finished) return;
  finished = true;
  const resources = closeAll();
  let finalPointer = null;
  let finalPointerHash = null;
  try {
    finalPointer = readJson(pointerPath, 'final selected pointer');
    finalPointerHash = lastPointerHash;
    if (initialPointerHash && finalPointerHash !== initialPointerHash)
      result = { ...result, status: 'POINTER_CHANGED' };
  } catch (error) {
    result = { ...result, prior_status: result.status, status: 'READ_ERROR', error_code: errorCode(error) };
  }
  const report = {
    evidence: 'ONE_SHOT_DISK_AND_LIFECYCLE_LOG_PROJECTION',
    started_at_utc: startedAt,
    ended_at_utc: now(),
    timeout_ms: timeoutMs,
    human_ui_state: 'NOT_DIRECTLY_READ',
    ui_state_limit: 'Unconfirmed and some Needs attention presentations may be Manager cache/action overrides and are not inferred from backend files.',
    correlation_limit: 'A shared reconcile epoch or time overlap supplies context, not causal proof or an invented operation ID.',
    filesystem_limit: 'State files and logs are read sequentially, not as an atomic cross-process snapshot.',
    package_binding: packageBinding,
    baseline,
    last_snapshot: lastSnapshot,
    observation_trace: trace,
    maintenance_terminal_evidence: firstMaintenanceId && trace.some(entry =>
      entry.kind === 'maintenance_observation' && entry.operation.operation_id === firstMaintenanceId.value
      && ['completed', 'failed', 'cancelled', 'canceled'].includes(entry.operation.state))
      ? 'OBSERVED_ON_DISK' : 'NOT_OBSERVED',
    result,
    first_trigger: firstTrigger,
    lifecycle_evidence: { baseline: baselineEvidence, appended: newEvidence },
    log_read: { source: 'LOCALAPPDATA/Unity/Editor/Editor.log', baseline_bytes: logState?.baseline_bytes ?? 0,
      appended_bytes: logState?.appended_bytes ?? 0, final_read_offset: logState?.offset ?? null,
      history_context_status: baselineEvidence.length > 0 ? 'OBSERVED' : 'NOT_OBSERVED',
      baseline_records_omitted: logCounters.accepted_baseline - baselineEvidence.length,
      parser_counters: { ...logCounters } },
    event_batches: eventBatches,
    snapshot_count: snapshotCount,
    snapshot_limit: maximumSnapshots,
    raw_notifications: rawNotifications,
    resources,
    initial_pointer_sha256: initialPointerHash,
    final_pointer_sha256: finalPointerHash,
    final_pointer_stable: initialPointerHash ? finalPointerHash === initialPointerHash : null,
    final_pointer: pick(finalPointer, ['project_identity', 'instance_id', 'activation_epoch', 'generation_id']),
    reads: readRecord
  };
  if (!['TRANSITION_CAPTURED', 'INITIAL_CONDITION_OBSERVED', 'NO_EVENT_WITHIN_BOUND'].includes(result.status)) process.exitCode = 2;
  try {
    let current = repository;
    for (const component of path.relative(repository, outputBase).split(path.sep)) {
      current = path.join(current, component);
      if (fs.existsSync(current)) {
        if (fs.lstatSync(current).isSymbolicLink() || !inside(fs.realpathSync(current), repository)) fail('OUTPUT_PATH_OUT_OF_SCOPE');
      } else fs.mkdirSync(current);
    }
    const folder = path.join(outputBase, 'post-repair-observation-' + startedAt.replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex'));
    fs.mkdirSync(folder);
    const file = path.join(folder, 'result.json');
    const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
    fs.writeFileSync(file, bytes, { flag: 'wx' });
    console.log(JSON.stringify({ status: result.status, artifact: path.relative(repository, file).replaceAll('\\', '/'), sha256: sha(bytes) }));
  } catch (error) {
    process.exitCode = 2;
    console.error(JSON.stringify({ status: 'ARTIFACT_WRITE_FAILED', error_code: errorCode(error), observation_status: result.status }));
  } finally { resolveDone(); }
}

function guarded(action) {
  if (finished) return;
  try { action(); } catch (error) {
    writeResult({ status: error?.code === 'POINTER_CHANGED' ? 'POINTER_CHANGED'
      : /_CAP_REACHED$/.test(error?.detail_code ?? error?.code ?? '') ? 'INCOMPLETE_BOUND_REACHED' : 'READ_ERROR',
      error_code: errorCode(error), detail_code: error?.detail_code ?? null });
  }
}

function sampleChanges(sources, terminal = false) {
  if (finished) return;
  readLog();
  const snapshot = readSnapshot(sources.join('+'));
  const conditions = inspectSnapshot(snapshot);
  if (pendingLifecycleEvidence && !firstTrigger) {
    conditions.push({ kind: 'lifecycle_evidence', reconcile_epoch: pendingLifecycleEvidence.reconcile_epoch,
      evidence: pendingLifecycleEvidence });
    pendingLifecycleEvidence = null;
  }
  if (!firstTrigger && conditions.length) {
    const [first, ...coObserved] = conditions;
    captureTrigger(first.kind, { ...first, co_observed_conditions: coObserved }, snapshot, terminal);
  }
  if (finished) return;
  const context = contextEvidence();
  if (terminal || (firstTrigger && context)) completeObservation(context);
}

function processChanges() {
  eventTimer = null;
  if (finished) return;
  if (performance.now() >= deadline) { sampleChanges(['deadline'], true); return; }
  const sources = [...pendingSources];
  pendingSources.clear();
  eventBatches += 1;
  lastScheduledSnapshotAt = performance.now();
  sampleChanges(sources);
}

function scheduleChanges() {
  if (finished || eventTimer) return;
  // Fixed scheduling from the first pending notification, never a resettable
  // trailing debounce: a busy writer cannot postpone snapshots indefinitely.
  const delay = Math.max(100, lastScheduledSnapshotAt + snapshotIntervalMs - performance.now());
  if (delay >= deadline - performance.now()) return;
  eventTimer = setTimeout(() => guarded(processChanges), delay);
}

function onChange(source, eventType, filename) {
  if (finished) return;
  const name = filename ? String(filename) : '';
  const allowed = { supervisor: ['supervisor-state.json', 'operation.json'], coordinator: ['coordinator-state.json'],
    pointer: ['current-instance.json'], log: ['editor.log'] };
  if (source === 'leases' && name && !/^[A-Za-z0-9._-]+\.json$/.test(name)) return;
  if (allowed[source] && name && !allowed[source].includes(name.toLowerCase())) return;
  rawNotifications += 1;
  pendingSources.add(source);
  scheduleChanges();
}

guarded(() => {
  deadlineTimer = setTimeout(() => guarded(() => sampleChanges(['deadline'], true)), Math.max(0, deadline - performance.now()));
  initializePaths();
  initializeLog();
  baseline = readSnapshot('baseline');
  const initialConditions = inspectSnapshot(baseline, true);
  const directories = [['supervisor', paths.supervisorRoot], ['coordinator', paths.coordinatorRoot],
    ['leases', paths.leaseRoot], ['pointer', path.dirname(pointerPath)], ['log', path.dirname(logState.path)]];
  for (const [source, directory] of directories) {
    try {
      const watcher = fs.watch(directory, { persistent: false }, (eventType, filename) => onChange(source, eventType, filename));
      watcher.on('error', error => writeResult({ status: 'WATCH_UNAVAILABLE', source, error_code: errorCode(error) }));
      watchers.push(watcher);
    } catch (error) {
      writeResult({ status: 'WATCH_UNAVAILABLE', source, error_code: errorCode(error) });
      return;
    }
  }
  if (initialConditions.length) captureTrigger('baseline', { initial_conditions: initialConditions }, baseline);
  // Close the baseline-to-watch registration gap without a periodic polling loop.
  if (!finished) { pendingSources.add('startup_gap'); processChanges(); }
});
await done;
