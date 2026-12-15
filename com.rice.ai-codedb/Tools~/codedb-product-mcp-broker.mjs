import net from 'node:net';
import { performance } from 'node:perf_hooks';
import { canonical, ContractError, equal, parseStrictBytes } from './codedb-session-contract.mjs';
import { validateEndpoint, validateMcpCapability } from './codedb-session-host-contract.mjs';

const maximumBody = 8188;
const headerSize = 4;

function decodeHandoff(body, projectIdentity) {
  let handoff;
  try {
    handoff = parseStrictBytes(body, maximumBody);
    if (!handoff || Object.keys(handoff).length !== 2
        || !Object.hasOwn(handoff, 'endpoint') || !Object.hasOwn(handoff, 'capability')
        || !body.equals(Buffer.from(canonical(handoff)))) throw new Error();
    validateEndpoint(handoff.endpoint);
    validateMcpCapability(handoff.capability);
  } catch {
    throw new ContractError('INCOMPATIBLE_SCHEMA', 'Invalid MCP broker handoff.');
  }
  const { endpoint, capability } = handoff;
  if (endpoint.project_identity !== projectIdentity || capability.project_identity !== projectIdentity
      || !equal(endpoint.binding, capability.binding) || endpoint.endpoint_epoch !== capability.endpoint_epoch)
    throw new ContractError('BINDING_CONFLICT', 'MCP broker handoff identity differs.');
  return handoff;
}

export async function receiveProductMcpHandoff(projectIdentity, {
  signal, timeoutMs, connect = options => net.createConnection(options)
}) {
  if (typeof projectIdentity !== 'string' || projectIdentity.length !== 71 || !/^sha256:[0-9a-f]{64}$/.test(projectIdentity))
    throw new TypeError('Exact MCP project identity required.');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000
      || !(signal instanceof AbortSignal) || typeof connect !== 'function')
    throw new TypeError('Bounded MCP broker connection options required.');
  const cancelled = () => new ContractError('CANCELLED', 'MCP broker connection cancelled.');
  const expired = () => new ContractError('DEADLINE_EXCEEDED', 'MCP broker connection expired.');
  const unavailable = () => new ContractError('BACKEND_UNAVAILABLE', 'MCP broker connection unavailable.');
  const malformed = () => new ContractError('INCOMPATIBLE_SCHEMA', 'Invalid MCP broker frame.');
  if (signal.aborted) throw cancelled();

  const deadline = performance.now() + timeoutMs;
  const path = String.raw`\\.\pipe\codedb-mcp-${projectIdentity.slice(7)}`;
  let socket;
  try { socket = connect({ path }); } catch { throw unavailable(); }
  return new Promise((resolve, reject) => {
    const frame = Buffer.alloc(headerSize + maximumBody);
    let offset = 0;
    let frameSize;
    let finished = false;
    let timer;

    const finish = (error, handoff) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.off('data', read);
      socket.off('end', end);
      socket.off('close', close);
      signal.removeEventListener('abort', abort);
      socket.destroy();
      frame.fill(0);
      if (error) reject(error);
      else resolve(handoff);
    };
    const abort = () => finish(cancelled());
    const close = () => finish(unavailable());
    function error(cause) {
      // Windows reports EPIPE when the broker disconnects its drained instance.
      if (cause?.code === 'EPIPE' && offset === frameSize) end();
      else finish(unavailable());
    }
    function read(chunk) {
      if (performance.now() >= deadline) return finish(expired());
      if (!Buffer.isBuffer(chunk) || offset + chunk.length > (frameSize ?? frame.length)) return finish(malformed());
      chunk.copy(frame, offset);
      offset += chunk.length;
      if (frameSize === undefined && offset >= headerSize) {
        const length = frame.readUInt32BE();
        frameSize = headerSize + length;
        if (length < 1 || length > maximumBody || offset > frameSize) finish(malformed());
      }
    }
    function end() {
      if (performance.now() >= deadline) return finish(expired());
      if (offset !== frameSize) return finish(malformed());
      try { finish(null, decodeHandoff(frame.subarray(headerSize, frameSize), projectIdentity)); }
      catch (cause) { finish(cause); }
    }
    // Retain the error handler through destruction, which can race a pipe error.
    socket.on('error', error);
    socket.once('close', close);
    socket.once('end', end);
    socket.on('data', read);
    signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => finish(expired()), Math.max(1, Math.ceil(deadline - performance.now())));
    if (signal.aborted) abort();
  });
}
