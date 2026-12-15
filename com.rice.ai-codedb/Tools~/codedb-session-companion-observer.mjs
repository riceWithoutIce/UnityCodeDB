import {validateConsoleComponent} from './codedb-console-qualification.mjs';
// Trusted-owner-only, first fixed idle Node fixture. No addon import, discovery,
// spawn, signature verification, timers or termination capability lives here.
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const requireThat = (v, message) => { if (!v) throw Error(message); };
const pid = v => Number.isInteger(v) && v > 0 && v <= 0xffffffff;
const ticks = v => typeof v === 'bigint' && v > 0n && v <= 0xffffffffffffffffn;
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
// The service experiment has its own explicit scope. Scope selection never
// substitutes for native identity, lifecycle, signal or cleanup evidence.
const bounded = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

// Only ordinary drive-absolute paths. Extended drive paths returned by Windows
// are accepted explicitly; UNC, device namespaces, ADS, aliases and dot segments
// are outside this first profile. Native code separately rejects reparse paths.
function pathKey(value) {
  requireThat(bounded(value, 4096), 'Invalid absolute path');
  const path = value.startsWith('\\\\?\\') ? value.slice(4) : value;
  requireThat(/^[A-Za-z]:\\/.test(path) && !/[\x00-\x1f/]/.test(path), 'Invalid absolute path');
  const parts = path.slice(3).split('\\');
  requireThat(parts.length > 0 && parts.length <= 127 && parts.every(p => p.length > 0 && p !== '.' && p !== '..' &&
    !/[<>:"|?*]/.test(p) && !/[. ]$/.test(p) &&
    !/^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(p)),
  'Unsupported path alias');
  return path.toLowerCase();
}

// CIM DateTime is microsecond precision; compare its exact 100 ns interval to
// native FILETIME. No Date millisecond rounding or guessed timing tolerance.
function interval(value) {
  requireThat(typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}0Z$/.test(value), 'Invalid microsecond creation');
  const base = value.slice(0, 19), ms = Date.parse(base + '.000Z');
  requireThat(Number.isFinite(ms) && new Date(ms).toISOString() === base + '.000Z' &&
    ms >= -11644473600000, 'Invalid creation date');
  const lo = (BigInt(ms) + 11644473600000n) * 10000n + BigInt(value.slice(20, 27));
  return {lo, hi: lo + 9n};
}
const contains = (range, time) => range.lo <= time && time <= range.hi;

/**
 * Inputs come from one trusted original process owner, never Manager/MCP wire.
 * qualification is an explicit issuer assertion, NOT proof of a signature.
 * readState reports original ChildProcess events on the SAME now()/deadline
 * domain. Call observe with bounded, complete snapshots throughout the original
 * lifetime; sampling cannot prove that an unsampled descendant never existed.
 * File lock + image pathname checks do not prove exclusive console ownership or
 * identify every backing section of an already loaded image.
 */
export function createCompanionObserver(input) {
  requireThat(exact(input,['component','original','port','now','deadline']),'Exact product observer options required');
  const {original,port,now,deadline}=input;
  const component=validateConsoleComponent(input.component), f=component.file;
  const file = Object.freeze({...f}), filePath = pathKey(file.path);
  requireThat(!file.path.startsWith('\\\\?\\'), 'Profile file requires ordinary path');
  requireThat(exact(original, ['pid', 'creation', 'imagePath', 'readState']) && pid(original.pid) &&
    ticks(original.creation) && typeof original.readState === 'function', 'Original process context required');
  const owner = Object.freeze({...original}), originalPath = pathKey(owner.imagePath);
  const operations = ['openFileIdentity', 'openProcess', 'inspectProcess', 'pollExit',
    'closeFile', 'closeProcess', 'dispose'];
  requireThat(port && operations.every(k => typeof port[k] === 'function'), 'Explicit observation port required');
  requireThat(typeof now === 'function' && Number.isFinite(deadline), 'Original monotonic deadline required');
  // Capture methods once. No mutable input/profile can change the chosen role.
  const api = Object.fromEntries(operations.map(k => [k, port[k].bind(port)]));
  let last = -Infinity, failure = null, phase = 'NEW', admitted = false, disposed = false;
  let fileToken, originalToken, companion = null, originalSignaled = false, originalExitCode = null;
  let exitSeen = null, closeSeen = null, confirmed = false, cleanup = null;
  let snapshotSeen = false, postExitSnapshot = false;
  function fail(code) { if (failure === null) failure = code; phase = 'STOP_UNCONFIRMED'; }
  function sample() {
    let value;
    try { value = now(); } catch { fail('CLOCK_ERROR'); throw Error('CLOCK_ERROR'); }
    if (!Number.isFinite(value) || value < last) { fail('CLOCK_ERROR'); throw Error('CLOCK_ERROR'); }
    last = value;
    return value;
  }
  function timely() {
    if (sample() >= deadline) { fail('DEADLINE'); throw Error('DEADLINE'); }
  }
  function call(name, args, retain = () => {}) {
    timely();
    const value = api[name](...args);
    // Retain ownership before a late result/clock error can abort admission.
    retain(value);
    timely();
    return value;
  }
  const bad = (value, code) => { if (!value) throw Error(code); };
  function event(value, current, name) {
    if (value === null) { bad(current === null, name + '_REGRESSED'); return null; }
    bad(exact(value, ['code', 'signal', 'at']) && (value.code === null ||
      (Number.isInteger(value.code) && value.code >= 0 && value.code <= 0xffffffff)) &&
      (value.signal === null || bounded(value.signal, 32)) && Number.isFinite(value.at) &&
      value.at <= last && value.at < deadline, 'INVALID_' + name);
    bad(current === null || (current.code === value.code && current.signal === value.signal &&
      current.at === value.at), name + '_REGRESSED');
    return {...value};
  }
  function childState() {
    timely();
    const s = owner.readState();
    timely();
    bad(exact(s, ['alive', 'exit', 'close']) && typeof s.alive === 'boolean', 'INVALID_ORIGINAL_STATE');
    exitSeen = event(s.exit, exitSeen, 'EXIT'); closeSeen = event(s.close, closeSeen, 'CLOSE');
    bad(!(s.alive && (exitSeen || closeSeen)) && !(closeSeen && !exitSeen), 'INVALID_ORIGINAL_STATE');
    if (closeSeen) bad(closeSeen.at >= exitSeen.at && closeSeen.code === exitSeen.code &&
      closeSeen.signal === exitSeen.signal, 'INVALID_ORIGINAL_CLOSE');
    return s;
  }
  function identity(value, expectedPid, expectedCreation, expectedPath) {
    bad(exact(value, ['pid', 'creation', 'imagePath', 'signaled']) && value.pid === expectedPid &&
      ticks(value.creation) && value.creation === expectedCreation && typeof value.signaled === 'boolean' &&
      pathKey(value.imagePath) === expectedPath, 'PROCESS_IDENTITY_MISMATCH');
    return value;
  }
  function inspectOriginal(live = false) {
    const v = call('inspectProcess', [originalToken]);
    identity(v, owner.pid, owner.creation, originalPath);
    if (live) bad(v.signaled === false && childState().alive, 'ORIGINAL_NOT_LIVE');
  }
  function poll(token, record) {
    const v = call('pollExit', [token]);
    bad(exact(v, ['signaled', 'exitCode']) && typeof v.signaled === 'boolean' &&
      (v.signaled ? Number.isInteger(v.exitCode) && v.exitCode >= 0 && v.exitCode <= 0xffffffff :
        v.exitCode === null), 'INVALID_POLL');
    if (record.signaled) bad(v.signaled && v.exitCode === record.exitCode, 'SIGNAL_REGRESSED');
    record.signaled = v.signaled; record.exitCode = v.exitCode;
  }
  function run(fn) {
    if (disposed || failure !== null) return read();
    try { fn(); } catch (error) {
      // Finite stable diagnostics; do not retain arbitrary native error objects.
      fail(typeof error?.message === 'string' && /^[A-Z_]{1,64}$/.test(error.message) ?
        error.message : 'OBSERVATION_ERROR');
    }
    return read();
  }
  function read() {
    return Object.freeze({phase, failure, admitted, disposed,
      companion: companion === null ? null : Object.freeze({pid: companion.pid, creation: companion.creation,
        signaled: companion.signaled, exitCode: companion.exitCode}),
      originalSignaled, originalExit: exitSeen === null ? null : Object.freeze({...exitSeen}),
      originalClose: closeSeen === null ? null : Object.freeze({...closeSeen}),
      cleanup: cleanup === null ? null : Object.freeze({...cleanup})});
  }
  function admit() { return run(() => {
    bad(!admitted && phase === 'NEW', 'ADMISSION_REPEATED');
    admitted = true;
    bad(childState().alive, 'ORIGINAL_NOT_LIVE');
    const opened = call('openFileIdentity', [file.path], v => { fileToken = v?.token; });
    bad(opened && fileToken !== undefined && exact(opened.identity,
      ['path', 'volumeId', 'fileId', 'size', 'sha256']), 'INVALID_FILE_IDENTITY');
    const actual = opened.identity;
    bad(pathKey(actual.path) === filePath && actual.volumeId === file.volumeId &&
      actual.fileId === file.fileId && actual.size === file.size && actual.sha256 === file.sha256,
      'FILE_IDENTITY_MISMATCH');
    const openedOriginal = call('openProcess', [owner.pid], v => { originalToken = v?.token; });
    bad(originalToken !== undefined, 'INVALID_ORIGINAL_TOKEN');
    identity(openedOriginal.identity, owner.pid, owner.creation, originalPath);
    bad(!openedOriginal.identity.signaled && childState().alive, 'ORIGINAL_NOT_LIVE');
    phase = 'OBSERVING';
  }); }
  function rowsOf(snapshot) {
    bad(exact(snapshot, ['precision', 'processes']) && snapshot.precision === 'microsecond' &&
      Array.isArray(snapshot.processes) && snapshot.processes.length <= 16384, 'INVALID_SNAPSHOT');
    const rows = new Map();
    for (const row of snapshot.processes) {
      bad(exact(row, ['pid', 'parentPid', 'creation', 'executable']) && pid(row.pid) &&
        Number.isInteger(row.parentPid) && row.parentPid >= 0 && row.parentPid <= 0xffffffff &&
        row.pid !== row.parentPid && (row.executable === null || bounded(row.executable, 4096)) &&
        !rows.has(row.pid), 'INVALID_SNAPSHOT_ROW');
      rows.set(row.pid, {...row, range: interval(row.creation)});
    }
    return rows;
  }
  function observe(snapshot) { return run(() => {
    bad(admitted && !confirmed, 'NOT_OBSERVING'); timely();
    const rows = rowsOf(snapshot), state = childState(), parent = rows.get(owner.pid);
    if (state.alive) {
      bad(parent && contains(parent.range, owner.creation) && parent.executable !== null &&
        pathKey(parent.executable) === originalPath, 'ORIGINAL_SNAPSHOT_MISMATCH');
      inspectOriginal(true);
    } else if (parent) {
      bad(contains(parent.range, owner.creation) && parent.executable !== null &&
        pathKey(parent.executable) === originalPath, 'ORIGINAL_GENERATION_CHANGED');
    }
    if (companion !== null) {
      const row = rows.get(companion.pid);
      if (row) bad(contains(row.range, companion.creation) && row.executable !== null &&
        pathKey(row.executable) === filePath && row.parentPid === owner.pid,
      'COMPANION_GENERATION_CHANGED');
    }
    for (const row of rows.values()) {
      if (row.pid === owner.pid) continue;
      if (companion !== null && row.parentPid === companion.pid && row.range.hi >= companion.creation)
        throw Error('COMPANION_DESCENDANT');
      if (row.parentPid !== owner.pid || row.range.hi < owner.creation) continue;
      if (companion !== null) {
        bad(row.pid === companion.pid && contains(row.range, companion.creation), 'SECOND_CANDIDATE');
        continue;
      }
      bad(state.alive && childState().alive, 'UNBOUND_CANDIDATE_AFTER_EXIT');
      bad(row.executable !== null && pathKey(row.executable) === filePath, 'UNKNOWN_DESCENDANT');
      inspectOriginal(true);
      // Reserve the sole slot BEFORE opening; errors must never allow a new one.
      companion = {pid: row.pid, creation: 0n, token: undefined, signaled: false, exitCode: null};
      const opened = call('openProcess', [row.pid], v => { companion.token = v?.token; });
      bad(companion.token !== undefined && opened?.identity && ticks(opened.identity.creation),
        'INVALID_COMPANION_TOKEN');
      companion.creation = opened.identity.creation;
      identity(opened.identity, row.pid, companion.creation, filePath);
      bad(contains(row.range, companion.creation) && companion.creation >= owner.creation &&
        !opened.identity.signaled, 'COMPANION_BINDING_RACE');
      inspectOriginal(true);
    }
    if (companion !== null) {
      poll(companion.token, companion);
      // Once the held token is signaled, Windows may reject a fresh identity
      // query for the exited object. The bind-time identity and this token's
      // poll are the evidence for exit; inspect remains required while it is
      // pending so a live generation change cannot be hidden.
      if (!companion.signaled) {
        const inspected = call('inspectProcess', [companion.token]);
        identity(inspected, companion.pid, companion.creation, filePath);
      }
    }
    timely(); snapshotSeen = true;
    if (!state.alive && state.exit !== null && state.close !== null) postExitSnapshot = true;
  }); }
  function settle() { return run(() => {
    bad(admitted && !confirmed, 'NOT_OBSERVING');
    const state = childState();
    const fact = {signaled: originalSignaled, exitCode: originalExitCode};
    poll(originalToken, fact); originalSignaled = fact.signaled; originalExitCode = fact.exitCode;
    if (!originalSignaled) inspectOriginal();
    if (companion !== null) poll(companion.token, companion);
    if (companion !== null && !companion.signaled) {
      const inspected = call('inspectProcess', [companion.token]);
      identity(inspected, companion.pid, companion.creation, filePath);
    }
    if (exitSeen) bad(exitSeen.code === 0 && exitSeen.signal === null, 'ORIGINAL_EXIT_FAILED');
    if (originalSignaled) bad(originalExitCode === 0, 'ORIGINAL_EXIT_FAILED');
    if (companion?.signaled) bad(companion.exitCode === 0, 'COMPANION_EXIT_FAILED');
    if (snapshotSeen && postExitSnapshot && !state.alive && exitSeen && closeSeen && originalSignaled &&
      (companion === null || companion.signaled)) {
      bad(exitSeen.code === originalExitCode, 'ORIGINAL_EXIT_MISMATCH');
      confirmed = true; phase = 'EXIT_CONFIRMED';
    }
  }); }
  function dispose() {
    if (disposed) return read();
    // No deadline/clock error may skip another owned local resource's close.
    let allClosed = true;
    const attempt = (name, args) => {
      try { timely(); } catch { /* cleanup still required */ }
      try {
        const result = api[name](...args);
        if (!result || result.closed !== true || (name !== 'dispose' && result.error !== null) ||
          (name === 'dispose' && (!Array.isArray(result.errors) || result.errors.length !== 0))) {
          allClosed = false; fail('CLOSE_UNCONFIRMED');
        }
      } catch { allClosed = false; fail('CLOSE_UNCONFIRMED'); }
      try { timely(); } catch { /* recorded sticky, next handle still attempted */ }
    };
    if (companion?.token !== undefined) attempt('closeProcess', [companion.token]);
    if (originalToken !== undefined) attempt('closeProcess', [originalToken]);
    if (fileToken !== undefined) attempt('closeFile', [fileToken]);
    attempt('dispose', []);
    cleanup = {closed: allClosed}; disposed = true;
    if (!confirmed && failure === null) fail('EXIT_UNCONFIRMED');
    phase = confirmed && failure === null && allClosed ? 'PASS' : 'STOP_UNCONFIRMED';
    return read();
  }
  return Object.freeze({admit, observe, settle, dispose, read});
}
