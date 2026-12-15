// Product Windows primitives. Import/factory perform no IO or process work.
// Fixed artifact admission belongs to the trusted release owner, not this port.
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { parseStrictBytes, ContractError } from './codedb-session-contract.mjs';
import { startupPhaseObserver } from './codedb-session-startup-diagnostics.mjs';

const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const positive = v => Number.isSafeInteger(v) && v > 0;
const fail = code => { throw new ContractError(code, code); };
const samePath = (a, b) => a.toLowerCase() === b.toLowerCase();
// Per-call transport limits; no path result survives a completed operation.
export const backendPathBatchLimits = Object.freeze({ maxPaths: 32, maxRequestBytes: 16384 });
const policyKeys = ['maxHelperBytes', 'maxHelperMs', 'maxSnapshotProcesses', 'maxReadChunkBytes', 'maxPathChars'];
const systemKeys = ['platform', 'arch', 'lstat', 'realpath', 'open', 'execFile', 'spawn', 'load', 'createHash', 'now', 'wait'];
const envKeys = ['SystemRoot', 'WINDIR', 'TEMP', 'TMP'];
const defaults = () => ({ platform: process.platform, arch: process.arch,
  lstat: fs.lstat.bind(fs), realpath: fs.realpath.bind(fs), open: fs.open.bind(fs),
  execFile, spawn, load: createRequire(import.meta.url), createHash,
  now: () => performance.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)) });

export function createBackendWindowsSystem(options, suppliedSystem = null) {
  if (!exact(options, ['helper', 'powershell', 'environment', 'policy'])
      || !exact(options.policy, policyKeys) || !Object.values(options.policy).every(positive)
      || options.policy.maxHelperBytes > 2 * 1024 * 1024 || options.policy.maxHelperMs > 2147483647
      || options.policy.maxSnapshotProcesses > 16384 || options.policy.maxReadChunkBytes > 1024 * 1024
      || options.policy.maxPathChars > 32767 || !exact(options.environment, envKeys)) fail('INCOMPATIBLE_SCHEMA');
  const policy = Object.freeze({ ...options.policy });
  function checkedPath(value) {
    if (typeof value !== 'string' || !value.length || value.length > policy.maxPathChars
        || !/^[A-Za-z]:[\\/]/.test(value) || /[\x00-\x1f\x7f<>"|?*]/.test(value)
        || value.slice(2).includes(':')
        || new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(value)) !== value) fail('INCOMPATIBLE_SCHEMA');
    const p = value.replaceAll('/', '\\');
    if (path.win32.normalize(p) !== p || p.slice(3).split('\\').some((part, i, all) =>
      !(p.length === 3 && all.length === 1) && (!part || part === '.' || part === '..' || /[. ]$/.test(part)
        || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)))) fail('INCOMPATIBLE_SCHEMA');
    return p;
  }
  const helper = checkedPath(options.helper), powershell = checkedPath(options.powershell);
  const environment = Object.freeze(Object.fromEntries(envKeys.map(k => [k, checkedPath(options.environment[k])])));
  const expectedPowershell = environment.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  if (!samePath(powershell, expectedPowershell) || !samePath(environment.SystemRoot, environment.WINDIR)
      || !samePath(environment.TEMP, environment.TMP)) fail('BINDING_CONFLICT');
  const source = suppliedSystem ?? defaults();
  if (!exact(source, systemKeys) || source.platform !== 'win32' || source.arch !== 'x64'
      || !systemKeys.slice(2).every(k => typeof source[k] === 'function')) fail('INCOMPATIBLE_SCHEMA');
  const system = Object.freeze({ ...source });
  let busy = false, poisoned = false, last = -Infinity;
  function now() {
    const time = system.now();
    if (!Number.isFinite(time) || time < last) fail('CLOCK_ERROR');
    last = time; return time;
  }
  function control(input, extras = [], allowNullSignal = false) {
    if (!exact(input, ['deadline', 'signal', ...extras]) || !Number.isFinite(input.deadline)
        || !(input.signal instanceof AbortSignal) && !(allowNullSignal && input.signal === null)) fail('INCOMPATIBLE_SCHEMA');
    const captured = Object.freeze({ ...input });
    const check = () => { if (captured.signal?.aborted || now() >= captured.deadline) fail('STALE_OPERATION'); };
    check(); return Object.freeze({ ...captured, check });
  }
  async function exclusive(work) {
    if (poisoned) fail('CAPABILITY_UNAVAILABLE');
    if (busy) fail('BUSY');
    busy = true;
    try { return await work(); } finally { busy = false; }
  }
  function helperResult(mode, target, c) {
    c.check();
    return new Promise((resolve, reject) => {
      let callbackDone = false, closed = false, error = null, out, err, exitCode, exitSignal;
      const finish = () => {
        if (!callbackDone || !closed) return;
        try {
          c.check();
          if (error || exitCode !== 0 || exitSignal !== null || !(out instanceof Uint8Array)
              || !(err instanceof Uint8Array) || out.length > policy.maxHelperBytes
              || err.length !== 0) fail('CAPABILITY_UNAVAILABLE');
          resolve(parseStrictBytes(out, policy.maxHelperBytes));
        } catch (e) { reject(e); }
      };
      const env = { ...environment, PSModulePath: environment.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0\\Modules',
        CODEDB_NATIVE_MODE: mode };
      if (target !== undefined) env[mode === 'inspect-batch' ? 'CODEDB_NATIVE_PATHS' : 'CODEDB_NATIVE_PATH'] = target;
      try {
        const child = system.execFile(powershell, Object.freeze(['-NoLogo', '-NoProfile', '-NonInteractive', '-File', helper]),
          Object.freeze({ shell: false, windowsHide: true, encoding: 'buffer', signal: c.signal,
            maxBuffer: policy.maxHelperBytes, timeout: Math.max(1, Math.floor(Math.min(policy.maxHelperMs, c.deadline - now()))),
            env: Object.freeze(env) }),
          (e, stdout, stderr) => { callbackDone = true; error ??= e; out = stdout; err = stderr; finish(); });
        if (!child || typeof child.on !== 'function') { poisoned = true; fail('CAPABILITY_UNAVAILABLE'); }
        child.on('error', e => { error ??= e; });
        child.on('close', (code, signal) => { closed = true; exitCode = code; exitSignal = signal; finish(); });
      } catch (e) {
        // A malformed/throwing trusted primitive can have created an unknown
        // helper. Poison this port; never replace that original operation.
        poisoned = true; reject(e);
      }
    });
  }
  function inspectedKind(facts, expectedKind) {
    if (exact(facts, ['exists']) && facts.exists === false) {
      if (expectedKind !== 'Absent') fail('BINDING_CONFLICT');
      return 'Absent';
    }
    if (!exact(facts, ['exists', 'ordinary', 'reparse', 'directory']) || facts.exists !== true
        || facts.ordinary !== true || facts.reparse !== false || typeof facts.directory !== 'boolean') fail('CAPABILITY_UNAVAILABLE');
    const kind = facts.directory ? 'Directory' : 'File';
    if (expectedKind !== kind) fail('BINDING_CONFLICT');
    return kind;
  }
  async function inspectFacts(p, expectedKind, facts, c) {
    c.check(); const kind = inspectedKind(facts, expectedKind);
    if (kind === 'Absent') {
      try { await system.lstat(p); fail('BINDING_CONFLICT'); }
      catch (e) { if (e?.code !== 'ENOENT') throw e; }
      c.check(); return Object.freeze({ kind: 'Absent', reparse: false, real_path: p });
    }
    const stat = await system.lstat(p); c.check();
    if (!stat || typeof stat.isSymbolicLink !== 'function' || stat.isSymbolicLink()
        || typeof stat.isFile !== 'function' || typeof stat.isDirectory !== 'function'
        || (kind === 'File' ? !stat.isFile() : !stat.isDirectory())) fail('BINDING_CONFLICT');
    const real = checkedPath(await system.realpath(p)); c.check();
    if (!samePath(real, p)) fail('BINDING_CONFLICT');
    return Object.freeze({ kind, reparse: false, real_path: real });
  }
  async function inspect(p, expectedKind, c) {
    const facts = await helperResult('inspect', p, c); c.check();
    return inspectFacts(p, expectedKind, facts, c);
  }
  function fileOperation(value, input, digest) {
    const p = checkedPath(value), c = control(input, ['maxBytes']);
    if (!positive(c.maxBytes) || c.maxBytes > 256 * 1024 * 1024) fail('INCOMPATIBLE_SCHEMA');
    return exclusive(async () => {
      let handle, failure = null, result;
      try {
        // Bootstrap bytes must be checked before the helper can be executed.
        // This preliminary ordinary-path check uses Node metadata/realpath;
        // later inspectPath adds the Windows attribute helper's reparse check.
        const chain = [];
        for (let part = p; ; part = path.win32.dirname(part)) {
          chain.push(part); if (path.win32.dirname(part) === part) break;
        }
        for (const part of chain.reverse()) {
          c.check(); const stat = await system.lstat(part); c.check();
          if (!stat || typeof stat.isSymbolicLink !== 'function' || stat.isSymbolicLink()
              || typeof stat.isFile !== 'function' || typeof stat.isDirectory !== 'function'
              || (part === p ? !stat.isFile() : !stat.isDirectory())) fail('BINDING_CONFLICT');
          const resolved = checkedPath(await system.realpath(part)); c.check();
          if (!samePath(resolved, part)) fail('BINDING_CONFLICT');
        }
        c.check(); handle = await system.open(p, 'r'); c.check();
        if (!handle || !['stat', 'read', 'close'].every(k => typeof handle[k] === 'function')) {
          poisoned = true; fail('CAPABILITY_UNAVAILABLE');
        }
        const before = await handle.stat(); c.check();
        if (!before?.isFile?.() || !Number.isSafeInteger(before.size) || before.size < 0 || before.size > c.maxBytes) fail('CAPABILITY_UNAVAILABLE');
        let total = 0; const chunks = [], hash = digest ? system.createHash('sha256') : null;
        while (true) {
          c.check(); const buffer = Buffer.alloc(Math.min(policy.maxReadChunkBytes, c.maxBytes - total + 1));
          const row = await handle.read(buffer, 0, buffer.length, null); c.check();
          if (!row || !Number.isSafeInteger(row.bytesRead) || row.bytesRead < 0 || row.bytesRead > buffer.length) fail('CAPABILITY_UNAVAILABLE');
          if (!row.bytesRead) break;
          total += row.bytesRead; if (total > c.maxBytes) fail('CAPABILITY_UNAVAILABLE');
          const piece = buffer.subarray(0, row.bytesRead); if (digest) hash.update(piece); else chunks.push(piece);
        }
        const after = await handle.stat(); c.check();
        if (!after?.isFile?.() || after.size !== before.size || total !== before.size
            || after.dev !== before.dev || after.ino !== before.ino) fail('BINDING_CONFLICT');
        result = digest ? Object.freeze({ bytes: total, sha256: hash.digest('hex') }) : Buffer.concat(chunks, total);
      } catch (e) { failure = e; }
      finally {
        if (handle && typeof handle.close === 'function') try { await handle.close(); }
        catch (e) { poisoned = true; failure ??= e; }
      }
      if (failure) throw failure; c.check(); return result;
    });
  }
  return Object.freeze({
    inspectPath(value, input) {
      const p = checkedPath(value), c = control(input, ['expectedKind']);
      if (!['File', 'Directory', 'Absent'].includes(c.expectedKind)) return Promise.reject(new TypeError('Exact expected path kind required.'));
      return exclusive(() => inspect(p, c.expectedKind, c));
    },
    inspectPaths(values, input, observePhase = null) {
      const phase = startupPhaseObserver(observePhase);
      const c = control(input);
      if (!Array.isArray(values) || values.length < 1 || values.length > backendPathBatchLimits.maxPaths
          || Reflect.ownKeys(values).length !== values.length + 1) fail('INCOMPATIBLE_SCHEMA');
      const captured = Object.freeze(Array.from(values, row => {
        if (!exact(row, ['path', 'expectedKind']) || !['File', 'Directory', 'Absent'].includes(row.expectedKind)) fail('INCOMPATIBLE_SCHEMA');
        return Object.freeze({ path: checkedPath(row.path), expectedKind: row.expectedKind });
      }));
      const request = JSON.stringify(captured.map(row => row.path));
      if (Buffer.byteLength(request, 'utf8') > backendPathBatchLimits.maxRequestBytes) fail('INCOMPATIBLE_SCHEMA');
      return exclusive(async () => {
        phase('LAUNCHER_PATH_HELPER');
        const value = await helperResult('inspect-batch', request, c); c.check();
        phase('LAUNCHER_PATH_HELPER_DONE');
        if (!exact(value, ['paths']) || !Array.isArray(value.paths) || value.paths.length !== captured.length) fail('CAPABILITY_UNAVAILABLE');
        // Bind every result before any metadata work: no prefix acceptance,
        // reordered response, hidden extra fields, or expected-kind substitution.
        for (let i = 0; i < captured.length; i++) {
          const row = value.paths[i];
          if (!exact(row, ['path', 'facts']) || row.path !== captured[i].path) fail('CAPABILITY_UNAVAILABLE');
          inspectedKind(row.facts, captured[i].expectedKind);
        }
        const receipts = [];
        for (let i = 0; i < captured.length; i++) receipts.push(await inspectFacts(captured[i].path,
          captured[i].expectedKind, value.paths[i].facts, c));
        c.check(); return Object.freeze(receipts);
      });
    },
    readBoundedFile: (p, c) => fileOperation(p, c, false),
    digestBoundedFile: (p, c) => fileOperation(p, c, true),
    snapshot(input) {
      const c = control(input);
      return exclusive(async () => {
        const value = await helperResult('processes', undefined, c); c.check();
        if (!exact(value, ['processes']) || !Array.isArray(value.processes) || value.processes.length > policy.maxSnapshotProcesses) fail('CAPABILITY_UNAVAILABLE');
        const ids = new Set();
        const rows = value.processes.map(row => {
          if (!exact(row, ['pid', 'parentPid', 'creation', 'executable'])
              || !Number.isInteger(row.pid) || row.pid <= 0 || row.pid > 0xffffffff || ids.has(row.pid)
              || !Number.isInteger(row.parentPid) || row.parentPid < 0 || row.parentPid > 0xffffffff
              || typeof row.creation !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{7}Z$/.test(row.creation)
              || !Number.isFinite(Date.parse(row.creation))
              || row.executable !== null && typeof row.executable !== 'string') fail('CAPABILITY_UNAVAILABLE');
          ids.add(row.pid);
          if (row.executable !== null) checkedPath(row.executable);
          return Object.freeze({ ...row });
        });
        return Object.freeze({ precision: 'microsecond', processes: Object.freeze(rows) });
      });
    },
    spawn(executable, argv, input) {
      const file = checkedPath(executable);
      if (poisoned || busy) fail(poisoned ? 'CAPABILITY_UNAVAILABLE' : 'BUSY');
      if (!Array.isArray(argv) || argv.length !== 2 || argv[0] !== '--codedb-session-backend-v1'
          || typeof argv[1] !== 'string' || Buffer.byteLength(argv[1]) > 8192
          || !exact(input, ['cwd', 'shell', 'windowsHide', 'stdio', 'env']) || input.shell !== false || input.windowsHide !== true
          || !Array.isArray(input.stdio) || input.stdio.length !== 3 || !input.stdio.every(v => v === 'pipe')
          || !exact(input.env, envKeys)) fail('INCOMPATIBLE_SCHEMA');
      const descriptor = parseStrictBytes(Buffer.from(argv[1]), 8192);
      if (!exact(descriptor, ['runtime_root', 'query_profile', 'context']) || descriptor.query_profile !== 'codedb-deterministic-v1'
          || !samePath(checkedPath(input.cwd), checkedPath(descriptor.context?.project_root))) fail('BINDING_CONFLICT');
      for (const key of envKeys) if (!samePath(checkedPath(input.env[key]), environment[key])) fail('BINDING_CONFLICT');
      // The original ChildProcess or thrown error (including error.child) is
      // returned unchanged to the existing native owner. No second spawn.
      return system.spawn(file, argv, input);
    },
    spawnQualification(executable, argv, input) {
      const file=checkedPath(executable);
      if(poisoned||busy) fail(poisoned?'CAPABILITY_UNAVAILABLE':'BUSY');
      if(!file.toLowerCase().endsWith('\\node\\node.exe') || !Array.isArray(argv)||argv.length!==1
        || !checkedPath(argv[0]).toLowerCase().endsWith('\\tools~\\codedb-session-native-qualification-host.mjs')
        || !exact(input,['cwd','shell','windowsHide','stdio','env'])||input.shell!==false||input.windowsHide!==true
        || !Array.isArray(input.stdio)||input.stdio.length!==3||!input.stdio.every(v=>v==='pipe')||!exact(input.env,envKeys)) fail('INCOMPATIBLE_SCHEMA');
      checkedPath(input.cwd);
      for(const key of envKeys) if(!samePath(checkedPath(input.env[key]),environment[key]))fail('BINDING_CONFLICT');
      return system.spawn(file,argv,input);
    },
    load(value) {
      if (poisoned || busy) fail(poisoned ? 'CAPABILITY_UNAVAILABLE' : 'BUSY');
      return system.load(checkedPath(value));
    },
    now,
    async wait(ms, input) {
      // A failure owner intentionally supplies null cancellation so startup
      // cancellation cannot cancel required observation of already-owned work.
      const c = control(input, [], true);
      if (!Number.isFinite(ms) || ms < 0 || ms > 2147483647) fail('INCOMPATIBLE_SCHEMA');
      const remaining = c.deadline - now();
      if (ms >= remaining) fail('STALE_OPERATION');
      await system.wait(ms); c.check();
    },
  });
}
