// One codec for the production PS builder, Node query lane and PS diagnostics.
// A query attests an observed source scope, not filesystem linearizability.
import fs from 'node:fs';
import { promises as io } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const descriptor = JSON.parse(fs.readFileSync(new URL('./codedb-text-adapter-snapshot-contract.json', import.meta.url), 'utf8'));
const policyKeys = ['roots', 'extensions', 'exclude_prefixes', 'exclude_fragments', 'path_comparison', 'reparse', 'encoding', 'newline'];
const canonicalPolicy = value => JSON.stringify(Object.fromEntries(policyKeys.map(key => [key, value[key]])));
const validPolicyShape = value => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === policyKeys.length && policyKeys.every(name => Object.hasOwn(value, name))
  && policyKeys.slice(0, 4).every(name => Array.isArray(value[name]) && value[name].every(entry => typeof entry === 'string'))
  && policyKeys.slice(4).every(name => typeof value[name] === 'string');
export const POLICY = descriptor.policy;
export const BUDGETS = Object.freeze(descriptor.budgets);
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export const POLICY_ID = sha(Buffer.from(canonicalPolicy(POLICY)));
const utf8 = bytes => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
const fail = (code, message = code) => Object.assign(new Error(message), { code });
const ordinal = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const key = value => value.toUpperCase();
const integer = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const snapshotIdentity = value => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value);

function work(kind, seam = {}) {
  const limits = { ...BUDGETS };
  // Only explicit in-process test construction can lower limits. CLI has no seam.
  for (const [name, value] of Object.entries(seam.limits ?? {})) {
    if (!(name in limits) || !Number.isSafeInteger(value) || value < 1 || value > limits[name]) throw fail('INVALID_TEST_LIMIT');
    limits[name] = value;
  }
  return { limits, deadline: performance.now() + limits[kind === 'build' ? 'build_ms' : 'query_ms'],
    entries: 0, files: new Set(), bytes: 0, seam,
    check() { if (performance.now() >= this.deadline || seam.signal?.aborted) throw fail('VALIDATION_BUDGET_EXCEEDED'); } };
}

export function canonicalPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.includes(':') || value.includes('\0')
      || value.split('/').some(part => !part || part === '.' || part === '..' || /[ .]$/.test(part))) throw fail('INDEX_INVALID', 'Invalid source path');
  return value;
}
function supported(value) {
  const lower = value.toLowerCase();
  return POLICY.roots.some(root => lower.startsWith(root.toLowerCase() + '/'))
    && POLICY.extensions.includes(path.posix.extname(lower))
    && !excluded(value);
}
function excluded(value) {
  const lower = value.toLowerCase();
  return POLICY.exclude_prefixes.some(prefix => lower.startsWith(prefix.toLowerCase()))
    || POLICY.exclude_fragments.some(fragment => ('/' + lower + '/').includes(fragment.toLowerCase()));
}
export function scopeMatcher(scope = '') {
  scope = String(scope).replaceAll('\\', '/');
  if (!scope) return { scope: '', exact: false, matches: () => true, supported: true };
  canonicalPath(scope);
  const exact = !/[*?]/.test(scope);
  let expression = '';
  for (let i = 0; i < scope.length; i++) {
    const c = scope[i];
    if (c === '*' && scope[i + 1] === '*') {
      i++;
      if (scope[i + 1] === '/') { expression += '(?:.*/)?'; i++; } else expression += '.*';
    } else if (c === '*') expression += '[^/]*';
    else if (c === '?') expression += '[^/]';
    else expression += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  const regex = new RegExp('^' + expression + '$', 'i');
  const extension = path.posix.extname(scope).toLowerCase();
  return { scope, exact, matches: value => regex.test(value),
    supported: exact ? supported(scope) : (!extension || /[*?]/.test(extension) || POLICY.extensions.includes(extension)) };
}
function signature(stat) { return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'); }
async function safeStat(root, relative, w) {
  let current = root;
  for (const part of relative.split('/')) {
    w.check(); current = path.join(current, part);
    const stat = await io.lstat(current, { bigint: true });
    if (stat.isSymbolicLink()) throw fail('SOURCE_VALIDATION_UNAVAILABLE', 'Reparse source is excluded');
  }
  w.check(); return io.lstat(current, { bigint: true });
}
async function enumerate(root, scope, w, query) {
  const records = new Map();
  const add = async relative => {
    if (!supported(relative) || !scope.matches(relative)) return;
    if (query) { w.files.add(key(relative)); if (w.files.size > w.limits.query_files) throw fail('VALIDATION_BUDGET_EXCEEDED'); }
    if (records.size >= w.limits.snapshot_files) throw fail(query ? 'VALIDATION_BUDGET_EXCEEDED' : 'BUILD_BUDGET_EXCEEDED');
    const folded = key(relative);
    if (records.has(folded)) throw fail('SOURCE_VALIDATION_UNAVAILABLE', 'Case-colliding source paths');
    records.set(folded, { path: relative, signature: signature(await safeStat(root, relative, w)) });
  };
  if (scope.exact) {
    try { const stat = await safeStat(root, scope.scope, w); if (stat.isFile()) await add(scope.scope); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    return records;
  }
  const visit = async relative => {
    w.check();
    if (!(await safeStat(root, relative, w)).isDirectory()) throw fail('SOURCE_VALIDATION_UNAVAILABLE');
    let directory;
    try { directory = await io.opendir(path.join(root, relative)); }
    catch (error) { if (error.code === 'ENOENT' && POLICY.roots.includes(relative)) return; throw error; }
    try {
      for await (const entry of directory) {
        w.check();
        if (++w.entries > w.limits.query_entries && query) throw fail('VALIDATION_BUDGET_EXCEEDED');
        const candidate = relative + '/' + entry.name;
        if (excluded(candidate) || entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) await visit(candidate);
        else if (entry.isFile()) await add(candidate);
      }
    } finally { /* for-await closes opendir, including throw/return. */ }
  };
  for (const relative of POLICY.roots) {
    try { if ((await safeStat(root, relative, w)).isDirectory()) await visit(relative); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return records;
}

async function readBytes(file, max, w, budgetCode, source = false, expectedSignature) {
  w.check(); const handle = await io.open(file, 'r');
  try {
    const before = await handle.stat({ bigint: true });
    if (expectedSignature && signature(before) !== expectedSignature) throw fail('SOURCE_CHANGED_DURING_VALIDATION');
    if (!before.isFile() || before.size > BigInt(max)) throw fail(budgetCode);
    const chunks = []; let size = 0;
    while (true) {
      w.check();
      const buffer = Buffer.alloc(Math.min(w.limits.chunk_bytes, max - size + 1));
      const { bytesRead } = await handle.read(buffer);
      if (bytesRead === 0) break;
      size += bytesRead;
      if (source) w.bytes += bytesRead;
      if (size > max || (source && w.bytes > w.limits.query_source_bytes)) throw fail(budgetCode);
      chunks.push(buffer.subarray(0, bytesRead));
    }
    w.check(); const after = await handle.stat({ bigint: true });
    if (signature(before) !== signature(after)) throw fail('SOURCE_CHANGED_DURING_VALIDATION');
    return { bytes: Buffer.concat(chunks, size), signature: signature(after) };
  } finally { await handle.close(); }
}
export function decodeSource(bytes) {
  let encoding = 'utf-8', body = bytes;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) body = bytes.subarray(3);
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) { encoding = 'utf-16le'; body = bytes.subarray(2); }
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) { encoding = 'utf-16be'; body = bytes.subarray(2); }
  const text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(body);
  const lines = text === '' ? [] : text.split(/\r\n|\r|\n/);
  if (text.endsWith('\r') || text.endsWith('\n')) lines.pop();
  return { encoding, lines };
}

// Stream records; never read/split the whole JSONL before enforcing record limits.
export async function decodeSnapshot(indexPath, seam = {}, existingWork) {
  const w = existingWork ?? work('query', seam);
  w.check(); const handle = await io.open(indexPath, 'r');
  const files = [], seenPaths = new Set(), hash = crypto.createHash('sha256');
  let header, footer, current, pending = Buffer.alloc(0), total = 0, contentBytes = 0, lineCount = 0;
  const finishFile = () => { if (current && current.lines.length !== current.line_count) throw fail('INDEX_INVALID', 'Line count mismatch'); };
  try {
    if ((await handle.stat()).size > w.limits.snapshot_bytes) throw fail('INDEX_READ_BUDGET_EXCEEDED');
    while (true) {
      w.check();
      const buffer = Buffer.alloc(w.limits.chunk_bytes);
      const { bytesRead } = await handle.read(buffer);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > w.limits.snapshot_bytes) throw fail('INDEX_READ_BUDGET_EXCEEDED');
      pending = Buffer.concat([pending, buffer.subarray(0, bytesRead)]);
      let end;
      while ((end = pending.indexOf(10)) !== -1) {
        w.check();
        if (end + 1 > w.limits.record_bytes) throw fail('INDEX_READ_BUDGET_EXCEEDED');
        const raw = pending.subarray(0, end + 1); pending = pending.subarray(end + 1);
        if (footer || end === 0 || raw.includes(13)) throw fail('INDEX_INVALID');
        let record;
        try { record = JSON.parse(utf8(raw.subarray(0, -1))); } catch { throw fail('INDEX_INVALID'); }
        if (!record || typeof record !== 'object' || Array.isArray(record)) throw fail('INDEX_INVALID');
        if (!header) {
          if (record?.type !== 'header' || record.schema_version !== 2) throw fail('INDEX_LEGACY_UNATTESTED');
          if (!snapshotIdentity(record.snapshot_id) || !validPolicyShape(record.policy) || !digest(record.policy_id)
              || record.policy_id !== sha(Buffer.from(canonicalPolicy(record.policy))) || !Number.isFinite(Date.parse(record.generated_at_utc))) throw fail('INDEX_INVALID');
          header = record;
        } else if (record.type === 'file') {
          finishFile(); canonicalPath(record.path);
          if (!supported(record.path) || !integer(record.byte_size, BUDGETS.source_file_bytes) || !digest(record.sha256)
              || !integer(record.line_count, BUDGETS.snapshot_lines) || !['utf-8', 'utf-16le', 'utf-16be'].includes(record.encoding)
              || seenPaths.has(key(record.path)) || (current && ordinal(current.path, record.path) >= 0)) throw fail('INDEX_INVALID');
          if (files.length >= w.limits.snapshot_files || record.line_count > w.limits.snapshot_lines) throw fail('INDEX_READ_BUDGET_EXCEEDED');
          seenPaths.add(key(record.path));
          current = { ...record, lines: [] }; files.push(current);
        } else if (record.type === 'line') {
          if (!current || record.path !== current.path || record.line !== current.lines.length + 1
              || typeof record.textBase64 !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(record.textBase64)) throw fail('INDEX_INVALID');
          let text; try { text = utf8(Buffer.from(record.textBase64, 'base64')); } catch { throw fail('INDEX_INVALID'); }
          if (/[\r\n]/.test(text) || current.lines.length >= current.line_count) throw fail('INDEX_INVALID');
          if (++lineCount > w.limits.snapshot_lines) throw fail('INDEX_READ_BUDGET_EXCEEDED');
          current.lines.push(text);
        } else if (record.type === 'footer') {
          finishFile(); footer = record;
          if (footer.snapshot_id !== header.snapshot_id || footer.file_count !== files.length || footer.line_count !== lineCount
              || footer.content_bytes !== contentBytes || footer.content_sha256 !== hash.digest('hex')) throw fail('INDEX_INVALID');
        } else throw fail('INDEX_INVALID');
        if (!footer) { hash.update(raw); contentBytes += raw.length; }
      }
      if (pending.length >= w.limits.record_bytes) throw fail('INDEX_READ_BUDGET_EXCEEDED');
    }
    if (pending.length || !header || !footer) throw fail('INDEX_INVALID');
    return { header, footer, files, policyRecognized: header.policy_id === POLICY_ID && canonicalPolicy(header.policy) === canonicalPolicy(POLICY) };
  } finally { await handle.close(); }
}

export async function buildSnapshot({ root, outputRoot, snapshotId, reason = 'manual', providerName, output }, seam = {}) {
  if (!snapshotIdentity(snapshotId)) throw fail('INVALID_BUILD_ID');
  const w = work('build', seam), scope = scopeMatcher();
  const sources = await enumerate(root, scope, w, false);
  const indexPath = path.join(outputRoot, 'index.jsonl');
  const handle = await io.open(indexPath, 'wx');
  const hash = crypto.createHash('sha256'); let contentBytes = 0, totalBytes = 0, lineCount = 0;
  const files = [];
  const write = async (record, content = true) => {
    w.check(); const bytes = Buffer.from(JSON.stringify(record) + '\n');
    if (bytes.length > w.limits.record_bytes || totalBytes + bytes.length > w.limits.snapshot_bytes) throw fail('BUILD_BUDGET_EXCEEDED');
    totalBytes += bytes.length;
    if (content) { contentBytes += bytes.length; hash.update(bytes); }
    await handle.writeFile(bytes);
  };
  try {
    await write({ type: 'header', schema_version: 2, snapshot_id: snapshotId, policy: POLICY, policy_id: POLICY_ID, generated_at_utc: new Date().toISOString() });
    for (const source of [...sources.values()].sort((a, b) => ordinal(a.path, b.path))) {
      if (signature(await safeStat(root, source.path, w)) !== source.signature) throw fail('SOURCE_CHANGED_DURING_VALIDATION');
      const data = await readBytes(path.join(root, source.path), w.limits.source_file_bytes, w, 'BUILD_BUDGET_EXCEEDED', false, source.signature);
      if (data.signature !== source.signature) throw fail('SOURCE_CHANGED_DURING_VALIDATION');
      const decoded = decodeSource(data.bytes);
      lineCount += decoded.lines.length;
      if (lineCount > w.limits.snapshot_lines) throw fail('BUILD_BUDGET_EXCEEDED');
      const record = { type: 'file', path: source.path, byte_size: data.bytes.length, sha256: sha(data.bytes), line_count: decoded.lines.length, encoding: decoded.encoding };
      files.push(record); await write(record);
      for (let i = 0; i < decoded.lines.length; i++) await write({ type: 'line', path: source.path, line: i + 1, textBase64: Buffer.from(decoded.lines[i]).toString('base64') });
    }
    await write({ type: 'footer', snapshot_id: snapshotId, file_count: files.length, line_count: lineCount, content_bytes: contentBytes, content_sha256: hash.digest('hex') }, false);
    await handle.sync();
  } finally { await handle.close(); }
  const validated = await decodeSnapshot(indexPath, {}, w);
  const manifest = { schemaVersion: 2, snapshot_id: snapshotId, buildId: snapshotId, generatedAtUtc: validated.header.generated_at_utc,
    adapter: 'shader-hlsl-text-index', roots: POLICY.roots, extensions: POLICY.extensions, policy_id: POLICY_ID,
    buildMode: 'full-atomic', buildReason: reason, fileCount: files.length, lineCount,
    index_content_sha256: validated.footer.content_sha256, providerName, output };
  await io.writeFile(path.join(outputRoot, 'manifest.json'), JSON.stringify(manifest) + '\n');
  await io.writeFile(path.join(outputRoot, 'files.jsonl'), files.map(file => JSON.stringify({ ...file, snapshot_id: snapshotId, index_content_sha256: validated.footer.content_sha256 }) + '\n').join(''));
  return manifest;
}

function result(state, reason, availability, snapshot, scope, started, extra = {}) {
  const lane = { lane: 'shader-adapter', state, reason, snapshot_id: snapshot?.header.snapshot_id ?? null,
    scope, validation: 'scoped_content_validation', observed_start_utc: started, observed_end_utc: new Date().toISOString() };
  return { entries: [], hasMore: false, availability, freshness: { schema_version: 1, overall: state, lanes: [lane], reason, snapshot_id: lane.snapshot_id }, ...extra };
}
// Queries and startup reconciliation observe sources through this single boundary.
// Startup does not select hits or mistake a clipped query for a complete scope proof.
async function inspectSnapshot({ root, indexPath, pathGlob = '', buildState = '' }, seam = {}) {
  const w = work('query', seam), started = new Date().toISOString(); let snapshot;
  let scope;
  try { scope = scopeMatcher(pathGlob); }
  catch { return { failure: result('UNKNOWN', 'SCOPE_UNSUPPORTED', 'unavailable', null, pathGlob, started) }; }
  try { snapshot = await decodeSnapshot(indexPath, {}, w); }
  catch (error) {
    const reason = error.code === 'ENOENT' ? 'INDEX_MISSING' : ['INDEX_INVALID', 'INDEX_LEGACY_UNATTESTED', 'INDEX_READ_BUDGET_EXCEEDED'].includes(error.code) ? error.code
      : error.code === 'VALIDATION_BUDGET_EXCEEDED' ? 'INDEX_READ_BUDGET_EXCEEDED' : 'INDEX_UNREADABLE';
    return { failure: result(reason === 'INDEX_MISSING' ? 'STARTING' : 'UNKNOWN', reason, reason === 'INDEX_MISSING' ? 'missing' : 'unavailable', null, scope.scope, started) };
  }
  let state = 'FRESH', reason = 'SCOPED_CONTENT_VERIFIED', stale = false, exhausted = false;
  const indexed = new Map(snapshot.files.filter(file => scope.matches(file.path)).map(file => [key(file.path), file]));
  if (!scope.supported) { state = 'UNKNOWN'; reason = 'SCOPE_UNSUPPORTED'; }
  else if (!snapshot.policyRecognized) { state = 'UNKNOWN'; reason = 'POLICY_UNATTESTED'; }
  else {
    try {
      const before = await enumerate(root, scope, w, true);
      if (before.size !== indexed.size || [...before.keys()].some(name => !indexed.has(name))) stale = true;
      await seam.afterEnumeration?.();
      for (const source of before.values()) {
        if (signature(await safeStat(root, source.path, w)) !== source.signature) throw fail('SOURCE_CHANGED_DURING_VALIDATION');
        const read = await readBytes(path.join(root, source.path), w.limits.source_file_bytes, w, 'VALIDATION_BUDGET_EXCEEDED', true, source.signature);
        if (read.signature !== source.signature) throw fail('SOURCE_CHANGED_DURING_VALIDATION');
        const record = indexed.get(key(source.path));
        if (!record || record.sha256 !== sha(read.bytes) || record.byte_size !== read.bytes.length) stale = true;
        decodeSource(read.bytes); // Invalid encoding never attests a current source.
      }
      await seam.afterValidation?.();
      // Re-enumeration shares entry/file/deadline ceilings with the first pass.
      const after = await enumerate(root, scope, w, true);
      if (before.size !== after.size || [...before].some(([name, record]) => after.get(name)?.signature !== record.signature)) throw fail('SOURCE_CHANGED_DURING_VALIDATION');
    } catch (error) {
      if (error.code === 'SOURCE_CHANGED_DURING_VALIDATION' || error.code === 'ENOENT') { stale = true; reason = 'SOURCE_CHANGED_DURING_VALIDATION'; }
      else { state = 'UNKNOWN'; exhausted = error.code === 'VALIDATION_BUDGET_EXCEEDED'; reason = exhausted ? error.code : 'SOURCE_VALIDATION_UNAVAILABLE'; }
    }
    if (stale) { state = 'STALE'; if (reason !== 'SOURCE_CHANGED_DURING_VALIDATION') reason = 'SOURCE_CHANGED'; }
    else if (state === 'FRESH' && ['pending', 'building'].includes(buildState)) { state = 'STALE'; reason = 'ADAPTER_BUILD_PENDING'; }
  }
  return { w, started, snapshot, scope, state, reason, exhausted, indexed };
}

export async function assessSnapshot({ root, indexPath }, seam = {}) {
  const view = await inspectSnapshot({ root, indexPath }, seam);
  if (view.failure) return view.failure;
  const { state, reason, snapshot, scope, started, exhausted } = view;
  return result(state, reason, 'usable', snapshot, scope.scope, started, { budget_exhausted: exhausted });
}

export async function querySnapshot({ root, indexPath, query = '', pathGlob = '', regex = false, limit = 20, buildState = '', includeContext = false }, seam = {}) {
  const view = await inspectSnapshot({ root, indexPath, pathGlob, buildState }, seam);
  if (view.failure) return view.failure;
  const { w, started, snapshot, scope, indexed } = view;
  let { state, reason, exhausted } = view;
  const entries = []; let hasMore = false;
  try {
    const pattern = regex ? new RegExp(query, 'i') : null;
    for (const record of indexed.values()) {
      for (let i = 0; i < record.lines.length; i++) {
        w.check(); const text = record.lines[i];
        if (pattern ? pattern.test(text) : text.toLowerCase().includes(query.toLowerCase())) {
          if (entries.length >= Math.min(200, Math.max(1, limit))) { hasMore = true; break; }
          const start = Math.max(0, i - 3), end = Math.min(record.lines.length, i + 6);
          entries.push({ path: record.path, line: i + 1, text,
            ...(includeContext ? { context: { snapshot_id: snapshot.header.snapshot_id, start_line: start + 1, lines: record.lines.slice(start, end) } } : {}) });
        }
      }
      if (hasMore) break;
    }
    w.check();
  } catch (error) {
    if (error.code !== 'VALIDATION_BUDGET_EXCEEDED') throw error;
    exhausted = true; hasMore = true;
    if (state !== 'STALE') { state = 'UNKNOWN'; reason = 'VALIDATION_BUDGET_EXCEEDED'; }
  }
  return result(state, reason, 'usable', snapshot, scope.scope, started, { entries, hasMore, budget_exhausted: exhausted,
    file_count: snapshot.files.length, line_count: snapshot.footer.line_count, content_sha256: snapshot.footer.content_sha256,
    regex_deadline: regex ? 'cooperative-only' : undefined });
}

async function cli() {
  const [action, encoded] = process.argv.slice(2);
  if (!encoded || encoded.length > 32768) throw fail('INVALID_REQUEST');
  const request = JSON.parse(utf8(Buffer.from(encoded, 'base64')));
  let value;
  if (action === 'build') value = await buildSnapshot(request);
  else if (action === 'query') value = await querySnapshot(request);
  else if (action === 'validate') {
    const decoded = await decodeSnapshot(request.indexPath);
    value = { snapshot_id: decoded.header.snapshot_id, content_sha256: decoded.footer.content_sha256, file_count: decoded.files.length, line_count: decoded.footer.line_count, policy_recognized: decoded.policyRecognized };
  } else throw fail('INVALID_ACTION');
  // WinPS 5.1 native output decoding varies with the active console code page.
  process.stdout.write(JSON.stringify(value).replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli().catch(error => { process.stderr.write(`${error.code ?? 'SNAPSHOT_FAILED'}: ${error.message}\n`); process.exitCode = 1; });
}
