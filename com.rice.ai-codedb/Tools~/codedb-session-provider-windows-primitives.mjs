// Windows IO primitives only. Admission, qualification and child lifetime have
// existing owners; no Provider discovery, queue, retry or stop policy here.
import fs from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { parseStrictBytes, ContractError } from './codedb-session-contract.mjs';

const win = path.win32;
const helper = fileURLToPath(new URL('./inspect-codedb-provider-path.ps1', import.meta.url));
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const positive = v => Number.isSafeInteger(v) && v > 0;
const fail = code => { throw new ContractError(code, code); };
const mapped = e => new ContractError(['INCOMPATIBLE_SCHEMA', 'STALE_OPERATION', 'CAPABILITY_UNAVAILABLE', 'BUSY'].includes(e?.code)
  ? e.code : 'CAPABILITY_UNAVAILABLE', ['INCOMPATIBLE_SCHEMA', 'STALE_OPERATION', 'CAPABILITY_UNAVAILABLE', 'BUSY'].includes(e?.code)
  ? e.code : 'CAPABILITY_UNAVAILABLE');
function checkedPath(value) {
  if (typeof value !== 'string' || value.length > 32767 || !/^[A-Za-z]:\\/.test(value)
      || /[\x00-\x1f\x7f<>"|?*]/.test(value) || value.slice(2).includes(':') || win.normalize(value) !== value
      || new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(value)) !== value)
    fail('INCOMPATIBLE_SCHEMA');
  if (value.slice(3) && value.slice(3).split('\\').some(s => !s || s === '.' || s === '..' || /[. ]$/.test(s)
      || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s))) fail('INCOMPATIBLE_SCHEMA');
  return value;
}
function controls(value, withBytes = false) {
  if (!exact(value, withBytes ? ['maxBytes', 'deadline', 'signal'] : ['deadline', 'signal'])
      || !Number.isFinite(value.deadline) || !(value.signal instanceof AbortSignal)
      || withBytes && !positive(value.maxBytes)) fail('INCOMPATIBLE_SCHEMA');
  const captured = Object.freeze({ ...value });
  const check = () => { if (captured.signal.aborted || performance.now() >= captured.deadline) fail('STALE_OPERATION'); };
  check(); return { ...captured, check };
}

export function createWindowsProviderPrimitives(options) {
  if (!exact(options, ['powershellExecutable', 'policy', 'system'])
      || !exact(options.policy, ['maxHelperOutputBytes', 'maxReadChunkBytes', 'maxInspectionCalls'])
      || !Object.values(options.policy).every(positive)) fail('INCOMPATIBLE_SCHEMA');
  const powershell = checkedPath(options.powershellExecutable);
  const suffix = '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  if (!powershell.endsWith(suffix)) fail('INCOMPATIBLE_SCHEMA');
  const systemRoot = checkedPath(powershell.slice(0, -suffix.length));
  const s = options.system === null ? { platform: process.platform, nodeVersion: process.versions.node,
    lstat: fs.lstat.bind(fs), realpath: fs.realpath.bind(fs), open: fs.open.bind(fs), execFile, spawn, createHash } : options.system;
  const keys = ['platform', 'nodeVersion', 'lstat', 'realpath', 'open', 'execFile', 'spawn', 'createHash'];
  if (!exact(s, keys) || s.platform !== 'win32' || typeof s.nodeVersion !== 'string' || !/^(22|24)\.\d+\.\d+$/.test(s.nodeVersion)
      || !keys.slice(2).every(k => typeof s[k] === 'function')) fail('INCOMPATIBLE_SCHEMA');
  const system = Object.freeze({ ...s }), policy = Object.freeze({ ...options.policy });
  let busy = false, poisoned = false, inspectionCalls = 0;
  const exclusive = async work => {
    if (poisoned) fail('CAPABILITY_UNAVAILABLE');
    if (busy) fail('BUSY');
    busy = true;
    try { return await work(); } catch (e) { throw mapped(e); }
    finally { busy = false; }
  };
  const helperResult = c => new Promise((resolve, reject) => {
    let callbackDone = false, closed = false, callbackError = null, stdout, stderr, closeCode, closeSignal;
    const finish = () => {
      if (!callbackDone || !closed) return;
      try { c.check(); } catch (e) { reject(mapped(e)); return; }
      if (callbackError || closeCode !== 0 || closeSignal !== null) { reject(mapped(callbackError)); return; }
      if (!(stdout instanceof Uint8Array) || !(stderr instanceof Uint8Array)
          || stdout.length > policy.maxHelperOutputBytes || stderr.length > policy.maxHelperOutputBytes) {
        reject(mapped(null)); return;
      }
      try {
        c.check();
        const document = parseStrictBytes(stdout, policy.maxHelperOutputBytes);
        if (!exact(document, ['kind', 'reparse']) || !['File', 'Directory'].includes(document.kind) || typeof document.reparse !== 'boolean')
          fail('CAPABILITY_UNAVAILABLE');
        resolve(Object.freeze({ ...document }));
      } catch (e) { reject(mapped(e)); }
    };
    try {
      const child = system.execFile(powershell, Object.freeze(['-NoLogo', '-NoProfile', '-NonInteractive', '-File', helper]),
        Object.freeze({ shell: false, windowsHide: true, encoding: 'buffer',
          maxBuffer: policy.maxHelperOutputBytes, timeout: Math.min(2147483647, Math.max(1, Math.ceil(c.deadline - performance.now()))),
          signal: c.signal, env: Object.freeze({ SystemRoot: systemRoot, WINDIR: systemRoot, CODEDB_PREFLIGHT_PATH: c.path }) }),
        (error, out, err) => { callbackDone = true; callbackError ??= error; stdout = out; stderr = err; finish(); });
      if (!child || typeof child.on !== 'function') { poisoned = true; reject(mapped(null)); return; }
      child.on('close', (code, signal) => { closed = true; closeCode = code; closeSignal = signal; finish(); });
      child.on('error', error => { callbackError ??= error; });
    } catch (e) { reject(mapped(e)); }
  });
  const fileOperation = (p, supplied, digest) => {
    checkedPath(p); const c = controls(supplied, true);
    return exclusive(async () => {
      let handle, failure = null, value;
      try {
        c.check(); handle = await system.open(p, 'r');
        if (!handle || !['stat', 'read', 'close'].every(k => typeof handle[k] === 'function')) { poisoned = true; fail('CAPABILITY_UNAVAILABLE'); }
        c.check(); const stat = await handle.stat(); c.check();
        if (!stat || typeof stat.isFile !== 'function' || !stat.isFile() || !Number.isSafeInteger(stat.size)
            || stat.size < 0 || stat.size > c.maxBytes) fail('CAPABILITY_UNAVAILABLE');
        let total = 0; const chunks = [], hash = digest ? system.createHash('sha256') : null;
        while (true) {
          c.check();
          const remaining = c.maxBytes - total;
          const size = remaining >= policy.maxReadChunkBytes ? policy.maxReadChunkBytes : remaining + 1;
          const buffer = Buffer.alloc(size);
          const result = await handle.read(buffer, 0, size, null); c.check();
          if (!result || !Number.isSafeInteger(result.bytesRead) || result.bytesRead < 0 || result.bytesRead > size)
            fail('CAPABILITY_UNAVAILABLE');
          if (result.bytesRead === 0) break;
          if (result.bytesRead > remaining) fail('CAPABILITY_UNAVAILABLE');
          total += result.bytesRead;
          const piece = buffer.subarray(0, result.bytesRead);
          if (digest) hash.update(piece); else chunks.push(piece);
        }
        value = digest ? Object.freeze({ bytes: total, sha256: hash.digest('hex') }) : Buffer.concat(chunks, total);
      } catch (e) { failure = mapped(e); }
      finally {
        if (handle && typeof handle.close === 'function') {
          try { await handle.close(); } catch (e) { poisoned = true; failure ??= mapped(e); }
        }
      }
      if (failure) throw failure;
      c.check(); return value;
    });
  };
  return Object.freeze({
    async inspectPath(p, supplied) {
      checkedPath(p); const c = controls(supplied);
      return exclusive(async () => {
        if (inspectionCalls >= policy.maxInspectionCalls) fail('CAPABILITY_UNAVAILABLE');
        inspectionCalls++; c.check(); const stat = await system.lstat(p); c.check();
        const kind = stat && typeof stat.isFile === 'function' && stat.isFile() ? 'File'
          : stat && typeof stat.isDirectory === 'function' && stat.isDirectory() ? 'Directory' : null;
        if (!kind) fail('CAPABILITY_UNAVAILABLE');
        const result = await helperResult({ ...c, path: p }); c.check();
        if (kind !== result.kind) fail('CAPABILITY_UNAVAILABLE');
        const realPath = await system.realpath(p); c.check(); checkedPath(realPath);
        return Object.freeze({ kind, reparse: result.reparse, real_path: realPath });
      });
    },
    readBoundedFile: async (p, c) => fileOperation(p, c, false),
    digestBoundedFile: async (p, c) => fileOperation(p, c, true),
    spawn(executable, argv, input) {
      checkedPath(executable);
      if (poisoned || busy) fail(poisoned ? 'CAPABILITY_UNAVAILABLE' : 'BUSY');
      if (win.basename(executable) !== 'codebase-mcp.exe' || !Array.isArray(argv) || argv.length !== 4
          || argv[0] !== '--config' || argv[2] !== 'mcp'
          || !exact(input, ['cwd', 'shell', 'windowsHide', 'stdio', 'env']) || input.cwd !== argv[3]
          || input.shell !== false || input.windowsHide !== true || !Array.isArray(input.stdio)
          || input.stdio.length !== 3 || !input.stdio.every(v => v === 'pipe')
          || !exact(input.env, ['SystemRoot', 'WINDIR', 'TEMP', 'TMP'])) fail('INCOMPATIBLE_SCHEMA');
      checkedPath(argv[1]); checkedPath(argv[3]); Object.values(input.env).forEach(checkedPath);
      if (input.env.SystemRoot !== input.env.WINDIR || input.env.TEMP !== input.env.TMP) fail('INCOMPATIBLE_SCHEMA');
      return system.spawn(executable, argv, input);
    }
  });
}
