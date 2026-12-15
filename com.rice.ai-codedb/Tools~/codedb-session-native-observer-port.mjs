// Original-token observation adapter. No IO, addon import, process creation or timers.
// Native tokens remain opaque; diagnostics contain bounded copies of facts only.
const need = (ok, message) => { if (!ok) throw Error(message); };
const plain = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const exact = (value, keys) => plain(value) && Reflect.ownKeys(value).length === keys.length &&
  keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && Object.hasOwn(descriptor, 'value') && descriptor.enumerable;
  });
const validNumber = value => typeof value === 'number' && Number.isFinite(value) &&
  !Object.is(value, -0) && (!Number.isInteger(value) || Number.isSafeInteger(value));
const CODEC_LIMITS = Object.freeze({depth:24, nodes:8192, string:8192, keys:64, array:16384});

// Explicit nested typed tree; no user toJSON/getter/reviver or lossy BigInt coercion.
function encode(value) {
  let nodes = 0;
  const active = new Set();
  function visit(input, depth) {
    need(++nodes <= CODEC_LIMITS.nodes && depth <= CODEC_LIMITS.depth, 'CODEC_CAPACITY');
    if (input === null) return ['null'];
    if (typeof input === 'boolean') return ['boolean', input];
    if (typeof input === 'string') {
      need(input.length <= CODEC_LIMITS.string, 'CODEC_CAPACITY'); return ['string', input];
    }
    if (typeof input === 'number') { need(validNumber(input), 'CODEC_NUMBER'); return ['number', input]; }
    if (typeof input === 'bigint') {
      need(input >= 0n && input <= 0xffffffffffffffffn, 'CODEC_U64'); return ['u64', input.toString(10)];
    }
    need((Array.isArray(input) || plain(input)) && !active.has(input), 'CODEC_OBJECT');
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

function decode(tree) {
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
        case 'number': need(validNumber(value), 'CODEC_NUMBER'); result = value; break;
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

export function makePrimedPort(session, {file, original}, record = () => {}) {
  const methods = ['openFileIdentity','openProcess','inspectProcess','pollExit','closeFile','closeProcess','dispose'];
  need(session && methods.every(k => typeof session[k] === 'function') && typeof record === 'function', 'PRIMED_SESSION');
  need(file && original && file.token !== undefined && original.token !== undefined &&
    file.token !== null && original.token !== null && file.token !== original.token &&
    exact(file.identity, ['path','volumeId','fileId','size','sha256']) &&
    exact(original.identity, ['pid','creation','imagePath','signaled']) && pid(original.identity.pid), 'PRIMED_BINDING');
  const fileIdentity = Object.freeze({...file.identity}), originalIdentity = Object.freeze({...original.identity});
  const expectedPath = pathKey(fileIdentity.path), originalPid = originalIdentity.pid;
  const api = Object.fromEntries(methods.map(k => [k, session[k].bind(session)]));
  let fileDelivered = false, originalDelivered = false, companionAttempted = false, disposed = false;
  const labels = new Map([[file.token, 'file'], [original.token, 'original']]);
  const label = token => { need(labels.has(token), 'PRIMED_UNKNOWN_TOKEN'); return labels.get(token); };
  const processFact = value => {
    need(exact(value,['pid','creation','imagePath','signaled']), 'PRIMED_PROCESS_FACT');
    return {pid:value.pid,creation:value.creation,imagePath:value.imagePath,signaled:value.signaled};
  };
  const pollFact = value => {
    need(exact(value,['signaled','exitCode']), 'PRIMED_POLL_FACT');
    return {signaled:value.signaled,exitCode:value.exitCode};
  };
  const closeFact = value => {
    need(exact(value,['closed','error']) && (value.error === null || Number.isInteger(value.error)), 'PRIMED_CLOSE_FACT');
    return {closed:value.closed,error:value.error};
  };
  const disposeFact = value => {
    need(exact(value,['closed','errors']) && Array.isArray(value.errors) && value.errors.length <= 3, 'PRIMED_DISPOSE_FACT');
    return {closed:value.closed,errors:value.errors.map(error => {
      need(exact(error,['kind','index','error']) && ['file','process'].includes(error.kind) &&
        Number.isInteger(error.index) && Number.isInteger(error.error), 'PRIMED_DISPOSE_FACT');
      return {kind:error.kind,index:error.index,error:error.error};
    })};
  };
  function log(operation, kind, args, result) {
    // encode/decode also snapshots the record, rejecting unexpected output types.
    record(decode(encode({operation,kind,arguments:args,result})));
  }
  function native(operation, args, safeArgs, safeResult) {
    try {
      const result = api[operation](...args);
      log(operation, 'native', safeArgs, safeResult(result)); return result;
    } catch (error) {
      // Never serialize arbitrary OS/native error objects, external tokens or handles.
      record({operation,kind:'error',arguments:safeArgs,error:{code:
        typeof error?.code === 'string' ? error.code.slice(0,128) : null,
        win32Code:Number.isInteger(error?.win32Code) ? error.win32Code : null}});
      throw error;
    }
  }
  const live = () => need(!disposed, 'PRIMED_DISPOSED');
  return Object.freeze({
    openFileIdentity(path) {
      live(); need(!fileDelivered && pathKey(path) === expectedPath, 'PRIMED_FILE_DELIVERY');
      fileDelivered = true;
      log('openFileIdentity', 'primed-delivery', [path], {identity:fileIdentity});
      return {token:file.token,identity:fileIdentity};
    },
    openProcess(value) {
      live(); need(pid(value), 'PRIMED_PID');
      if (!originalDelivered) {
        need(value === originalPid, 'PRIMED_ORIGINAL_DELIVERY'); originalDelivered = true;
        log('openProcess', 'primed-delivery', [value], {identity:originalIdentity});
        return {token:original.token,identity:originalIdentity};
      }
      need(value !== originalPid && !companionAttempted, 'PRIMED_COMPANION_CAPACITY');
      companionAttempted = true;
      return native('openProcess', [value], [value], result => {
        need(result && result.token !== undefined && !labels.has(result.token), 'PRIMED_COMPANION_TOKEN');
        labels.set(result.token, 'companion'); return {identity:processFact(result.identity)};
      });
    },
    inspectProcess(token) { live(); return native('inspectProcess',[token],[label(token)], processFact); },
    pollExit(token) { live(); return native('pollExit',[token],[label(token)], pollFact); },
    closeFile(token) { live(); need(label(token) === 'file', 'PRIMED_TOKEN_KIND');
      return native('closeFile',[token],['file'], closeFact); },
    closeProcess(token) { live(); need(label(token) !== 'file', 'PRIMED_TOKEN_KIND');
      return native('closeProcess',[token],[label(token)], closeFact); },
    dispose() {
      // Call the underlying idempotent dispose even after a prior dispose error.
      disposed = true; return native('dispose',[],[], disposeFact);
    },
  });
}

