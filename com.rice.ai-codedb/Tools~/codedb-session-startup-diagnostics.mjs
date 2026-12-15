// Bounded, sanitized startup observation. This is diagnostic output only: it
// never grants readiness, extends a deadline, retries, or owns original IO.
const PHASES = new Set([
  'NODE_ENTRY','LAUNCH_READ','LAUNCH_VALIDATED','MANIFEST_READ','MANIFEST_VALIDATED',
  'PROFILE_READ','PROFILE_VALIDATED','BACKEND_PREPARE','RELEASE_VERIFY','RELEASE_VERIFIED',
  'SYSTEM_DIGEST','SYSTEM_VERIFIED','DIRECTORY_PREPARE','DIRECTORY_PREPARED',
  'RUNTIME_FILES_WRITE','RUNTIME_FILES_WRITTEN','NATIVE_LOAD','NATIVE_LOADED',
  'SESSION_PREPARE','SESSION_PREPARED','DELIVERY_BOUND','BACKEND_PREPARED',
  'BACKEND_START','EDITOR_VERIFY','CHANNEL_OFFER_WRITE','CHANNEL_OFFER_WRITTEN',
  'BACKEND_STARTED','BACKEND_LISTEN','BACKEND_LISTENING','NATIVE_PREFLIGHT_VERIFIED',
  'EDITOR_RESPONSE_VALIDATED','EDITOR_VERIFIED','NATIVE_PREFLIGHT_CONSUMED','PROVIDER_LAUNCH',
  'PROVIDER_SPAWN_RETURNED','NATIVE_BOUND','FAILURE_NATIVE_WAIT','FAILURE_NATIVE_SETTLED',
  'FAILURE_START_WAIT','FAILURE_START_SETTLED','FAILURE_RELEASE_WAIT','FAILURE_RELEASE_SETTLED',
  'FAILURE_SAMPLING_WAIT','FAILURE_SAMPLING_SETTLED','FAILURE_AUTHORITY_WAIT','FAILURE_AUTHORITY_SETTLED',
  'EDITOR_SETTLEMENT_WAIT','EDITOR_SETTLED',
  'LAUNCHER_PATHS_CHECK','LAUNCHER_PATHS_CHECKED','LAUNCHER_FILES_CHECK','LAUNCHER_FILES_CHECKED',
  'LAUNCHER_PATH_HELPER','LAUNCHER_PATH_HELPER_DONE',
  'AUTHORITY_FILES_PREPARE','AUTHORITY_FILES_PREPARED','PUBLICATION_WORKER_START','PUBLICATION_WORKER_READY'
]);
const FAILURES = new Set([
  'BACKEND_UNAVAILABLE','STALE_OPERATION','EDITOR_OFFLINE','BINDING_CONFLICT',
  'INCOMPATIBLE_SCHEMA','RESPONSE_TOO_LARGE','RELEASE_NODE_MISMATCH',
  'RELEASE_SOURCE_MISMATCH','RELEASE_MANIFEST_MISMATCH','RELEASE_FILE_MISMATCH',
  'BACKEND_PATH_REJECTED','BACKEND_TARGET_EXISTS','BACKEND_CONFIG_INVALID','BACKEND_RUNTIME_CAPACITY','BACKEND_RUNTIME_INVENTORY_INVALID',
  'BACKEND_OBSERVER_INVALID','CLOCK_FREQUENCY_UNSAFE','CAPABILITY_UNAVAILABLE',
  'DRAIN_TIMEOUT','NATIVE_PREFLIGHT_UNCONFIRMED','EDITOR_STARTUP_HANDOFF_REPEATED'
]);
const MAX_LINE = 128, MAX_RECORDS = 64, MAX_ELAPSED = 300000;
// Separate evidence from the public startup error. No raw Provider stderr or
// arbitrary error code is permitted on the Editor diagnostic pipe.
const PROVIDER_PHASES = new Set(['spawn','pipe-open','descriptor','host-assemble','protocol-bootstrap','first-response']);
const PROVIDER_CODES = new Set([...FAILURES,
  'DESCRIPTOR_INVALID','CLOCK_UNAVAILABLE','CLOCK_MISMATCH','LIMITS_INVALID','HOST_ASSEMBLY_FAILED',
  'STDIN_PIPE_INVALID','STDOUT_PIPE_INVALID','WRITER_OPEN_FAILED','ENGINE_INVALID','PREPARATION_INVALID',
  'PROTOCOL_SCHEMA','PROTOCOL_CAPACITY','PROTOCOL_BUSY','PROTOCOL_CLOSED','PROTOCOL_BINDING',
  'PROTOCOL_CLOCK','PROTOCOL_EXPIRED','PROTOCOL_PORT','PROTOCOL_INVALID','PROTOCOL_WRITE',
  'CALLBACK_ERROR','STREAM_ERROR','INPUT_CLOSED','PROTOCOL_ERROR','FRAME_TOO_LARGE','WRITE_ERROR',
  'BOOTSTRAP_TIMEOUT','BOOTSTRAP_ABORTED','CHILD_ERROR','CHILD_EXIT','TRUNCATED_FRAME',
  'UNEXPECTED_EOF','STDERR_TOO_LARGE','LAUNCH_FAILED','COMPOSITION_FAILED'
]);
const validCode = (set, value) => typeof value === 'string' && set.has(value) ? value : 'BACKEND_UNAVAILABLE';
export function createStartupDiagnosticSink(write = () => {}) {
  if (typeof write !== 'function') throw new TypeError('diagnostic writer required');
  const started = performance.now(); let count = 0, firstFailure = null, latest = null, providerFailureSeen = false;
  const emit = (kind, value) => {
    if (count >= MAX_RECORDS) return;
    if (kind === 'phase' && !PHASES.has(value) || kind === 'failure' && firstFailure !== null) return;
    const elapsed = Math.max(0, Math.min(MAX_ELAPSED, Math.floor(performance.now() - started)));
    const code = kind === 'failure' ? validCode(FAILURES, value) : validCode(PHASES, value);
    if (kind === 'failure' && firstFailure === null) firstFailure = code;
    latest = Object.freeze({ kind, code, elapsed_ms: elapsed }); count++;
    const line = `CDB_STARTUP_V1 ${kind} ${code} ${elapsed}\n`;
    if (Buffer.byteLength(line, 'ascii') <= MAX_LINE) { try {
      const result = write(line); if (result instanceof Promise) result.catch(() => {});
    } catch { /* observer cannot affect startup */ } }
  };
  const providerFailure = value => {
    try {
      if (count >= MAX_RECORDS || providerFailureSeen || !value || typeof value !== 'object'
          || Reflect.ownKeys(value).length !== 2 || !Object.hasOwn(value,'phase') || !Object.hasOwn(value,'code')) return;
      const {phase,code} = value;
      if (!PROVIDER_PHASES.has(phase) || !PROVIDER_CODES.has(code)) return;
      const elapsed = Math.max(0, Math.min(MAX_ELAPSED, Math.floor(performance.now() - started)));
      const line = `CDB_PROVIDER_STARTUP_V1 ${phase} ${code} ${elapsed}\n`;
      if (Buffer.byteLength(line,'ascii') > MAX_LINE) return;
      providerFailureSeen = true; count++;
      latest = Object.freeze({kind:'provider_failure',phase,code,elapsed_ms:elapsed});
      try { const result = write(line); if (result instanceof Promise) result.catch(() => {}); } catch {}
    } catch { /* Diagnostic getters and observers cannot change original work. */ }
  };
  return Object.freeze({ phase: value => emit('phase', value), failure: value => emit('failure', value), providerFailure,
    snapshot: () => Object.freeze({ count, first_failure: firstFailure, latest }) });
}
// Trusted in-process observer only; ignored return values never become an IO
// prerequisite. A throwing/rejected observer cannot revoke original work.
export function startupPhaseObserver(observer) {
  return phase => { if (!PHASES.has(phase) || typeof observer !== 'function') return;
    try { const result = observer(phase); if (result instanceof Promise) result.catch(() => {}); } catch {} };
}
export const startupDiagnosticLimits = Object.freeze({ maxLineBytes: MAX_LINE, maxInputBytes: 8192,
  maxRecords: MAX_RECORDS, maxElapsedMs: MAX_ELAPSED });
