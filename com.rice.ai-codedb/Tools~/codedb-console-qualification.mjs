// Strict component/receipt data and codec only. No IO, loading, spawn or authority issuance.
// Context is supplied by a trusted local issuer, never accepted from MCP/wire.
// Shape checks are not an authentication mechanism against malicious same-user code.
import {createHash} from 'node:crypto';

export const QUALIFICATION_POLICY = Object.freeze({
  id: 'windows-console-cache-only:v1', wintrustFlags: 0x3080, revocationChecks: 1,
  rootFlags: 0x40000, catalogAlgorithm: 'SHA256', maxCatalogs: 8, maxChain: 16, maxSignatures: 1,
});
const need = (ok, message) => { if (!ok) throw Error(message); };
const ownRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v));
export function exact(v, keys) {
  return ownRecord(v) && Reflect.ownKeys(v).length === keys.length && keys.every(k => {
    const d = Object.getOwnPropertyDescriptor(v, k);
    return d !== undefined && Object.hasOwn(d, 'value') && d.enumerable;
  });
}
const hex = (v, length) => typeof v === 'string' && new RegExp(`^[a-f0-9]{${length}}$`).test(v);
const u32 = v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const stage = v => typeof v === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(v);
export function ordinaryPath(value) {
  need(typeof value === 'string' && value.length <= 4096 && /^[A-Za-z]:\\/.test(value) &&
    !/[\x00-\x1f/]/.test(value), 'Invalid ordinary path');
  const parts = value.slice(3).split('\\');
  need(parts.length > 0 && parts.length <= 127 && parts.every(p => p.length > 0 &&
    p !== '.' && p !== '..' && !/[<>:"|?*]/.test(p) && !/[. ]$/.test(p) &&
    !/^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(p)),
  'Unsupported path alias');
  return value.toLowerCase();
}
export function fileIdentity(v) {
  need(exact(v, ['path', 'volumeId', 'fileId', 'size', 'sha256']) &&
    hex(v.volumeId, 16) && hex(v.fileId, 32) && hex(v.sha256, 64) &&
    typeof v.size === 'bigint' && v.size > 0n && v.size <= 256n * 1024n * 1024n,
  'Invalid bound file identity');
  const key = ordinaryPath(v.path);
  need(key.endsWith('\\conhost.exe'), 'Fixed console file required');
}

// Snapshot before invoking the injected clock. Reject getters, cycles, symbols,
// non-data prototypes and unbounded inputs instead of invoking arbitrary toJSON.
export function copyData(input) {
  let nodes = 0;
  const active = new Set();
  function copy(v, depth) {
    need(++nodes <= 2048 && depth <= 16, 'Evidence capacity exceeded');
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'string') { need(v.length <= 4096, 'Evidence string capacity exceeded'); return v; }
    if (typeof v === 'number') { need(Number.isFinite(v), 'Invalid evidence number'); return v; }
    if (typeof v === 'bigint') {
      need(v >= 0n && v <= 0xffffffffffffffffn, 'Invalid evidence integer'); return v;
    }
    need((ownRecord(v) || Array.isArray(v)) && !active.has(v), 'Invalid evidence object');
    active.add(v);
    let result;
    if (Array.isArray(v)) {
      need(v.length <= 160 && Reflect.ownKeys(v).length === v.length + 1, 'Invalid evidence array');
      result = [];
      for (let i = 0; i < v.length; i++) {
        const d = Object.getOwnPropertyDescriptor(v, String(i));
        need(d && Object.hasOwn(d, 'value') && d.enumerable, 'Invalid evidence array member');
        result.push(copy(d.value, depth + 1));
      }
    } else {
      const keys = Reflect.ownKeys(v);
      need(keys.length <= 32 && keys.every(k => typeof k === 'string' && k.length <= 64),
        'Invalid evidence keys');
      result = Object.create(null);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(v, key);
        need(d && Object.hasOwn(d, 'value') && d.enumerable, 'Evidence getters are not permitted');
        result[key] = copy(d.value, depth + 1);
      }
    }
    active.delete(v);
    return result;
  }
  return copy(input, 0);
}

// Typed canonical tree: records sorted by key, arrays ordered, BigInt tagged as
// a decimal u64. Numbers and strings have separate tags; no JSON type collision.
function canonical(v) {
  if (v === null) return ['null'];
  if (typeof v === 'bigint') return ['u64', v.toString(10)];
  if (typeof v !== 'object') return [typeof v, v];
  if (Array.isArray(v)) return ['array', v.map(canonical)];
  return ['record', Object.keys(v).sort().map(k => [k, canonical(v[k])])];
}
export const qualificationDataHash = value => createHash('sha256').update(JSON.stringify(canonical(value)), 'utf8').digest('hex');

/** Fingerprint only; does not validate truth, trust, policy or issuer authority. */
export function qualificationReceiptSha256(receipt) { return qualificationDataHash(copyData(receipt)); }

export function validateReceipt(r) {
  need(exact(r, ['schema', 'status', 'file', 'policy', 'signature', 'cleanup', 'failure']) &&
    r.schema === 'companion-file-qualification/v1' &&
    ['TRUSTED', 'REJECTED', 'UNKNOWN'].includes(r.status), 'Invalid qualification receipt');
  need(exact(r.policy, Object.keys(QUALIFICATION_POLICY)) &&
    Object.entries(QUALIFICATION_POLICY).every(([k, v]) => r.policy[k] === v), 'Qualification policy mismatch');
  if (r.file !== null) fileIdentity(r.file);
  need(exact(r.cleanup, ['closed', 'errors']) && typeof r.cleanup.closed === 'boolean' &&
    Array.isArray(r.cleanup.errors) && r.cleanup.errors.length <= 33 &&
    r.cleanup.errors.every(e => exact(e, ['kind', 'code']) && stage(e.kind) && u32(e.code)),
  'Invalid cleanup evidence');
  if (r.failure !== null) need(exact(r.failure, ['stage', 'code']) && stage(r.failure.stage) &&
    u32(r.failure.code), 'Invalid failure evidence');
  if (r.signature !== null) {
    const s = r.signature;
    need(exact(s, ['source', 'algorithm', 'wintrustStatus', 'rootPolicyStatus', 'chain', 'catalog']) &&
      ['embedded', 'catalog'].includes(s.source) && (s.algorithm === null ||
        (typeof s.algorithm === 'string' && /^\d+(?:\.\d+){1,31}$/.test(s.algorithm) && s.algorithm.length <= 128)) &&
      (s.wintrustStatus === null || u32(s.wintrustStatus)) && (s.rootPolicyStatus === null || u32(s.rootPolicyStatus)) &&
      Array.isArray(s.chain) && s.chain.length <= QUALIFICATION_POLICY.maxChain &&
      s.chain.every(v => hex(v, 64)), 'Invalid signature evidence');
    if (s.source === 'embedded') need(s.catalog === null, 'Embedded receipt has catalog evidence');
    else if (s.catalog !== null) {
      need(exact(s.catalog, ['path', 'memberTag', 'memberHash']) && hex(s.catalog.memberHash, 64) &&
        s.catalog.memberTag === s.catalog.memberHash.toUpperCase(), 'Invalid catalog membership');
      need(ordinaryPath(s.catalog.path).endsWith('.cat'), 'Invalid catalog path');
    }
  }
}

export function freezeTree(v) {
  if (v && typeof v === 'object') { Object.values(v).forEach(freezeTree); Object.freeze(v); }
  return v;
}


export function validateTrustedConsoleReceipt(input) {
  const r=copyData(input); validateReceipt(r);
  need(r.status==='TRUSTED' && r.failure===null && r.file!==null && r.cleanup.closed===true && r.cleanup.errors.length===0 && r.signature!==null, 'Qualification not settled and trusted');
  const s=r.signature;
  need(s.wintrustStatus===0 && s.rootPolicyStatus===0 && s.chain.length>=1 && (s.source!=='catalog'||s.catalog!==null) && ['2.16.840.1.101.3.4.2.1','2.16.840.1.101.3.4.2.2','2.16.840.1.101.3.4.2.3'].includes(s.algorithm), 'Strong Microsoft signature evidence required');
  return freezeTree(r);
}
export function validateConsoleComponent(input) {
  const c=copyData(input);
  need(exact(c,['schema','file','qualification']) && c.schema==='codedb-console-component/v1' && exact(c.qualification,['policy_id','receipt_sha256']) && c.qualification.policy_id===QUALIFICATION_POLICY.id && hex(c.qualification.receipt_sha256,64),'Invalid product console component');
  fileIdentity(c.file); return freezeTree(c);
}

const codecNumber=v=>Number.isFinite(v) && (!Number.isInteger(v)||Number.isSafeInteger(v)) && !Object.is(v,-0);
export const CODEC_LIMITS = Object.freeze({depth:24, nodes:8192, string:8192, keys:64, array:16384});

// Explicit nested typed tree; no user toJSON/getter/reviver or lossy BigInt coercion.
export function encode(value) {
  let nodes = 0;
  const active = new Set();
  function visit(input, depth) {
    need(++nodes <= CODEC_LIMITS.nodes && depth <= CODEC_LIMITS.depth, 'CODEC_CAPACITY');
    if (input === null) return ['null'];
    if (typeof input === 'boolean') return ['boolean', input];
    if (typeof input === 'string') {
      need(input.length <= CODEC_LIMITS.string, 'CODEC_CAPACITY'); return ['string', input];
    }
    if (typeof input === 'number') { need(codecNumber(input), 'CODEC_NUMBER'); return ['number', input]; }
    if (typeof input === 'bigint') {
      need(input >= 0n && input <= 0xffffffffffffffffn, 'CODEC_U64'); return ['u64', input.toString(10)];
    }
    need((Array.isArray(input) || ownRecord(input)) && !active.has(input), 'CODEC_OBJECT');
    active.add(input);
    let result;
    if (Array.isArray(input)) {
      need(input.length <= CODEC_LIMITS.array && Reflect.ownKeys(input).length === input.length + 1, 'CODEC_ARRAY');
      result = ['array', Array.from({length:input.length}, (_, i) => {
        const d = Object.getOwnPropertyDescriptor(input, String(i));
        need(d && Object.hasOwn(d, 'value') && d.enumerable, 'CODEC_ARRAY');
        return visit(d.value, depth + 1);
      })];
    } else {
      const keys = Reflect.ownKeys(input);
      need(keys.length <= CODEC_LIMITS.keys && keys.every(k => typeof k === 'string' && k.length <= 256), 'CODEC_KEYS');
      result = ['record', keys.sort().map(key => {
        const d = Object.getOwnPropertyDescriptor(input, key);
        need(d && Object.hasOwn(d, 'value') && d.enumerable, 'CODEC_GETTER');
        return [key, visit(d.value, depth + 1)];
      })];
    }
    active.delete(input); return result;
  }
  return visit(value, 0);
}

export function decode(tree) {
  let nodes = 0;
  const active = new Set();
  const dense = value => {
    need(Array.isArray(value) && value.length <= CODEC_LIMITS.array &&
      Reflect.ownKeys(value).length === value.length + 1, 'CODEC_TREE_ARRAY');
    for (let i = 0; i < value.length; i++) {
      const d = Object.getOwnPropertyDescriptor(value, String(i));
      need(d && Object.hasOwn(d, 'value') && d.enumerable, 'CODEC_TREE_ARRAY');
    }
  };
  function visit(input, depth) {
    need(++nodes <= CODEC_LIMITS.nodes && depth <= CODEC_LIMITS.depth, 'CODEC_CAPACITY');
    dense(input); need(!active.has(input), 'CODEC_CYCLE'); active.add(input);
    need(input.length >= 1 && typeof input[0] === 'string', 'CODEC_TAG');
    const tag = input[0]; let result;
    if (tag === 'null') { need(input.length === 1, 'CODEC_TAG'); result = null; }
    else {
      need(input.length === 2, 'CODEC_TAG'); const value = input[1];
      switch (tag) {
        case 'boolean': need(typeof value === 'boolean', 'CODEC_BOOLEAN'); result = value; break;
        case 'number': need(codecNumber(value), 'CODEC_NUMBER'); result = value; break;
        case 'string': need(typeof value === 'string' && value.length <= CODEC_LIMITS.string, 'CODEC_STRING'); result = value; break;
        case 'u64':
          need(typeof value === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value), 'CODEC_U64');
          result = BigInt(value); need(result <= 0xffffffffffffffffn, 'CODEC_U64'); break;
        case 'array': dense(value); result = value.map(v => visit(v, depth + 1)); break;
        case 'record': {
          dense(value); need(value.length <= CODEC_LIMITS.keys, 'CODEC_KEYS'); result = {}; let previous;
          for (const pair of value) {
            dense(pair); need(pair.length === 2 && typeof pair[0] === 'string' && pair[0].length <= 256 &&
              (previous === undefined || previous < pair[0]), 'CODEC_RECORD_ORDER');
            previous = pair[0];
            Object.defineProperty(result, pair[0], {value:visit(pair[1], depth + 1), enumerable:true,
              writable:true, configurable:true});
          }
          break;
        }
        default: throw Error('CODEC_TAG');
      }
    }
    active.delete(input); return result;
  }
  return visit(tree, 0);
}

const pathKey = value => {
  need(typeof value === 'string' && value.length > 0 && value.length <= 4096, 'PRIMED_PATH');
  const path = value.startsWith('\\\\?\\') ? value.slice(4) : value;
  need(/^[A-Za-z]:\\/.test(path) && !/[\x00-\x1f/]/.test(path), 'PRIMED_PATH');
  return path.toLowerCase();
};
const pid = value => Number.isInteger(value) && value > 0 && value <= 0xffffffff;

