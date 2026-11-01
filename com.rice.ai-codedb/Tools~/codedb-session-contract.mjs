// Session v1 foundation. No process launch, legacy lookup or consumer takeover.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const AUTHORITY_RELATIVE_PATH = 'AIWork/.runtime/codedb/control/supervisor';
export const WIRE_LIMIT = 65536;
export const PUBLICATION_LIMIT = 4194304;
export class ContractError extends Error {
  constructor(code, message) { super(message); this.name = 'ContractError'; this.code = code; }
}
export const reject = (code, text) => { throw new ContractError(code, text); };
const invalid = text => reject('INCOMPATIBLE_SCHEMA', text);
export const hashBytes = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

// Parse raw bytes before any ordinary object deserializer can discard keys.
export function parseStrictBytes(input, maximum = WIRE_LIMIT) {
  if (!(input instanceof Uint8Array) || input.length === 0) invalid('Empty or non-byte document.');
  if (input.length > maximum) reject('RESPONSE_TOO_LARGE', 'Document byte limit exceeded.');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input); }
  catch { invalid('Invalid UTF-8.'); }
  if (text.charCodeAt(0) === 0xfeff) invalid('BOM is not allowed.');
  let at = 0;
  const whitespace = () => { while (at < text.length && /[ \t\r\n]/.test(text[at])) at++; };
  const string = () => {
    const start = at++;
    while (at < text.length) {
      if (text[at] === '\\') { at += 2; continue; }
      if (text[at++] === '"') {
        let value;
        try { value = JSON.parse(text.slice(start, at)); } catch { invalid('Invalid JSON string.'); }
        for (let i = 0; i < value.length; i++) {
          const unit = value.charCodeAt(i);
          if (unit >= 0xd800 && unit <= 0xdbff) {
            const low = value.charCodeAt(++i);
            if (!(low >= 0xdc00 && low <= 0xdfff)) invalid('Unpaired surrogate.');
          } else if (unit >= 0xdc00 && unit <= 0xdfff) invalid('Unpaired surrogate.');
        }
        return value;
      }
    }
    invalid('Unclosed JSON string.');
  };
  const value = depth => {
    if (depth > 64) invalid('JSON depth exceeds 64.');
    whitespace();
    if (text[at] === '"') return string();
    if (text[at] === '{') {
      at++; whitespace();
      const result = Object.create(null), names = new Set();
      if (text[at] === '}') { at++; return result; }
      while (true) {
        whitespace();
        if (text[at] !== '"') invalid('Expected object key.');
        const key = string(), folded = key.toUpperCase();
        if (names.has(folded)) invalid('Duplicate or case-ambiguous key.');
        names.add(folded); whitespace();
        if (text[at++] !== ':') invalid('Expected colon.');
        result[key] = value(depth + 1); whitespace();
        if (text[at] === '}') { at++; return result; }
        if (text[at++] !== ',') invalid('Expected object delimiter.');
      }
    }
    if (text[at] === '[') {
      at++; whitespace(); const result = [];
      if (text[at] === ']') { at++; return result; }
      while (true) {
        result.push(value(depth + 1)); whitespace();
        if (text[at] === ']') { at++; return result; }
        if (text[at++] !== ',') invalid('Expected array delimiter.');
      }
    }
    for (const [token, literal] of [['null', null], ['true', true], ['false', false]]) {
      if (text.startsWith(token, at)) { at += token.length; return literal; }
    }
    // Every numeric field in v1 is an exact integer; decimal/exponent tokens
    // are not converted into integers by JS rounding.
    const token = /^-?(?:0|[1-9][0-9]*)/.exec(text.slice(at));
    if (!token) invalid('Invalid JSON token.');
    at += token[0].length;
    if (/[.eE0-9]/.test(text[at] ?? '')) invalid('Expected exact JSON integer.');
    const number = Number(token[0]);
    if (!Number.isSafeInteger(number)) invalid('Integer is outside the exact range.');
    return number;
  };
  const result = value(1); whitespace();
  if (at !== text.length || result === null || Array.isArray(result) || typeof result !== 'object')
    invalid('Expected exactly one JSON object.');
  return result;
}

export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object')
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  return JSON.stringify(value);
}
export const equal = (a, b) => canonical(a) === canonical(b);
export function utcMilliseconds(value) {
  if (typeof value !== 'string' || value.length > 64) invalid('Invalid UTC timestamp.');
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/.exec(value);
  if (!m || +m[1] < 1 || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[4] > 23 || +m[5] > 59 || +m[6] > 59)
    invalid('Invalid UTC calendar time.');
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf()) || date.getUTCFullYear() !== +m[1] || date.getUTCMonth() + 1 !== +m[2] || date.getUTCDate() !== +m[3])
    invalid('Invalid UTC calendar date.');
  return date.valueOf();
}

// Closed evaluator for the packaged v1 contract vocabulary, not a general
// JSON-Schema library. Unknown assertion keywords fail instead of being ignored.
const keywords = new Set(['$schema', '$comment', '$defs', '$ref', 'title', 'description', 'type', 'properties', 'required',
  'additionalProperties', 'const', 'enum', 'anyOf', 'oneOf', 'allOf', 'if', 'then', 'else', 'not', 'pattern', 'format',
  'minLength', 'maxLength', 'minimum', 'maximum', 'items', 'maxItems', 'minItems', 'uniqueItems',
  'contentMediaType', 'contentSchema']);
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
function validate(value, schema, root, depth = 0) {
  if (depth > 128) invalid('Contract recursion exceeded.');
  if (schema === true) return;
  if (schema === false || !object(schema)) invalid('Rejected contract.');
  for (const k of Object.keys(schema)) if (!keywords.has(k)) invalid('Unsupported contract keyword: ' + k);
  const apply = s => validate(value, s, root, depth + 1);
  const matches = s => { try { apply(s); return true; } catch (e) { if (e instanceof ContractError) return false; throw e; } };
  if (schema.$ref) {
    if (!schema.$ref.startsWith('#/$defs/')) invalid('External schema references are forbidden.');
    const name = schema.$ref.slice(8), target = root.$defs[name];
    if (!target) invalid('Missing contract definition.');
    apply(target);
    const tag = name.replace(/^wire_/, '');
    if (tag === 'time') utcMilliseconds(value);
    if (tag === 'id' && (typeof value !== 'string' || !/^[a-f0-9]{32}$/.test(value))) invalid('Invalid id.');
    if (tag === 'hash' && (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))) invalid('Invalid hash.');
    if (tag === 'project_identity' && (typeof value !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value))) invalid('Invalid project identity.');
    if (tag === 'reason' && (Buffer.byteLength(value, 'utf8') > 1024 || /[\u0000-\u001f\u007f-\u009f]/.test(value))) invalid('Invalid reason text.');
  }
  if (schema.allOf) for (const s of schema.allOf) apply(s);
  if (schema.anyOf && !schema.anyOf.some(matches)) invalid('No contract alternative matched.');
  if (schema.oneOf && schema.oneOf.filter(matches).length !== 1) invalid('Expected one contract alternative.');
  if (schema.not && matches(schema.not)) invalid('Prohibited contract value.');
  if (schema.if) { if (matches(schema.if)) { if (schema.then) apply(schema.then); } else if (schema.else) apply(schema.else); }
  if (Object.hasOwn(schema, 'const') && !equal(value, schema.const)) invalid('Constant differs.');
  if (schema.enum && !schema.enum.some(x => equal(value, x))) invalid('Unknown enumeration value.');
  if (schema.type) {
    const ok = { object: object(value), array: Array.isArray(value), string: typeof value === 'string',
      integer: Number.isSafeInteger(value), boolean: typeof value === 'boolean', null: value === null }[schema.type];
    if (!ok) invalid('Wrong exact JSON type.');
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum || schema.maximum !== undefined && value > schema.maximum) invalid('Number out of range.');
  }
  if (typeof value === 'string') {
    const count = [...value].length;
    if (schema.minLength !== undefined && count < schema.minLength || schema.maxLength !== undefined && count > schema.maxLength) invalid('String length out of range.');
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) invalid('String pattern differs.');
    if (schema.format) { if (schema.format !== 'date-time') invalid('Unsupported format.'); utcMilliseconds(value); }
  }
  if (object(value)) {
    for (const k of schema.required ?? []) if (!Object.hasOwn(value, k)) invalid('Missing required field: ' + k);
    for (const k of Object.keys(value)) {
      if (schema.properties && Object.hasOwn(schema.properties, k)) validate(value[k], schema.properties[k], root, depth + 1);
      else if (schema.additionalProperties === false) invalid('Unknown field: ' + k);
    }
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems || schema.minItems !== undefined && value.length < schema.minItems) invalid('Array limit exceeded.');
    if (schema.uniqueItems && new Set(value.map(canonical)).size !== value.length) invalid('Duplicate array item.');
    if (schema.items) for (const v of value) validate(v, schema.items, root, depth + 1);
  }
}
const schemas = new Map();
function getSchema(name) {
  if (!['snapshot-wire', 'source-wire', 'source-content', 'publication-state'].includes(name)) invalid('Unknown contract.');
  if (!schemas.has(name)) schemas.set(name, parseStrictBytes(fs.readFileSync(new URL(`./session-contracts/${name}.schema.json`, import.meta.url)), 262144));
  return schemas.get(name);
}
export function validateDocument(value, name) {
  const schema = getSchema(name); validate(value, schema, schema);
  semantic(value);
  return value;
}
export function parseDocument(bytes, name) {
  return validateDocument(parseStrictBytes(bytes, name === 'publication-state' ? PUBLICATION_LIMIT : WIRE_LIMIT), name);
}
export function semantic(value) {
  if (!object(value)) return;
  if (value.kind === 'codedb_source_fact') {
    const bytes = Buffer.from(value.fact_json, 'utf8');
    if (hashBytes(bytes) !== value.fact_sha256) invalid('SourceFact raw UTF-8 digest differs.');
    const inner = parseDocument(bytes, 'source-content');
    if (inner.kind !== value.source_kind + '_fact') invalid('SourceFact kind differs from its content.');
  }
  for (const [k, v] of Object.entries(value)) {
    if ((k === 'project_root' || k === 'relative_path') && typeof v === 'string' && v.length > 4096) invalid('UTF-16 path limit exceeded.');
    if (k === 'relative_path' && (path.posix.isAbsolute(v) || /^[A-Za-z]:/.test(v) || v.includes('\\') || v.split('/').some(p => !p || p === '.' || p === '..') || /[\u0000-\u001f\u007f-\u009f:]/.test(v))) invalid('Invalid journal reference path.');
    if (Array.isArray(v)) v.forEach(semantic); else if (object(v)) semantic(v);
  }
  if (value.kind === 'operation_fact' && value.preflight !== null) {
    const elapsed = utcMilliseconds(value.preflight.valid_until) - utcMilliseconds(value.preflight.observed_at);
    if (elapsed < 0 || elapsed > 10000) invalid('Preflight validity exceeds the frozen window.');
  }
}

export function assertNoReparse(root, candidate) {
  const base = path.resolve(root), full = path.resolve(candidate), relative = path.relative(base, full);
  if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) reject('BINDING_CONFLICT', 'Path escapes project root.');
  let current = full;
  while (true) {
    try { if (fs.lstatSync(current).isSymbolicLink()) reject('BINDING_CONFLICT', 'Redirected path.'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (current === path.dirname(current)) break;
    current = path.dirname(current);
  }
}
function lowerProjectPathInvariant(value) {
  // Match the existing C# ToLowerInvariant identity algorithm: no contextual
  // final sigma and no multi-scalar expansion of capital dotted I.
  return Array.from(value, scalar => {
    const lower = scalar.toLowerCase();
    return Array.from(lower).length === 1 ? lower : scalar;
  }).join('');
}
export function locateProject(projectRoot) {
  if (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot)) reject('BINDING_CONFLICT', 'Absolute project root required.');
  if (process.platform === 'win32') {
    const portable = projectRoot.replaceAll('\\', '/');
    const qualified = /^[A-Za-z]:\//.test(portable) || /^\/\/(?![?.]\/)[^/]+\/[^/]+(?:\/|$)/.test(portable);
    if (!qualified || portable.split('/').some(part => part !== '.' && part !== '..' && /[. ]$/.test(part)))
      reject('BINDING_CONFLICT', 'Fully qualified Windows path without trailing dot/space aliases required.');
  }
  const root = path.resolve(projectRoot);
  assertNoReparse(root, root);
  for (const [relative, directory] of [['Assets', true], ['Packages/manifest.json', false], ['ProjectSettings/ProjectVersion.txt', false]]) {
    const p = path.join(root, relative); assertNoReparse(root, p);
    let st; try { st = fs.statSync(p); } catch { reject('BINDING_CONFLICT', 'Unity project marker missing.'); }
    if (directory ? !st.isDirectory() : !st.isFile()) reject('BINDING_CONFLICT', 'Invalid project marker.');
  }
  const authorityRoot = path.join(root, AUTHORITY_RELATIVE_PATH); assertNoReparse(root, authorityRoot);
  if (root.length > 4096 || lowerProjectPathInvariant(fs.realpathSync.native(root)) !== lowerProjectPathInvariant(root)) reject('BINDING_CONFLICT', 'Physical project root differs.');
  return Object.freeze({ project_root: root, project_identity: 'sha256:' + hashBytes(Buffer.from(lowerProjectPathInvariant(root).replaceAll('\\', '/'))),
    control_root: path.dirname(authorityRoot), authority_relative_path: AUTHORITY_RELATIVE_PATH, authority_root: authorityRoot });
}
export function gateIdentity(document, location, binding) {
  validateBinding(binding);
  if (document.project_identity !== location.project_identity) reject('BINDING_CONFLICT', 'Project identity differs.');
  if (!object(document.binding)) reject('INCOMPATIBLE_SCHEMA', 'Complete binding required.');
  for (const key of Object.keys(binding)) {
    if (key === 'owner_epoch') continue;
    if (!Object.hasOwn(document.binding, key) || document.binding[key] !== binding[key]) reject('BINDING_CONFLICT', 'Binding differs: ' + key);
  }
  if (document.binding.owner_epoch !== binding.owner_epoch) reject('OWNER_EPOCH_INVALIDATED', 'Owner epoch differs.');
  if (!equal(Object.keys(document.binding).sort(), Object.keys(binding).sort())) reject('INCOMPATIBLE_SCHEMA', 'Binding fields differ.');
}

export function validateBinding(binding) {
  const root = getSchema('source-wire');
  validate(binding, root.$defs.wire_binding, root);
  return binding;
}

export function validateDefinition(value, contract, definition) {
  const root = getSchema(contract);
  if (!Object.hasOwn(root.$defs, definition)) invalid('Unknown contract definition.');
  validate(value, root.$defs[definition], root); semantic(value);
  return value;
}
