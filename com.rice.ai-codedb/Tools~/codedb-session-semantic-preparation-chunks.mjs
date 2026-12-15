// Bounded byte transfer inside one semantic preparation operation. This module
// owns ordering and accounting only; the caller supplies the existing single
// writer. It never creates a reader, queue, retry or second child.
import { canonical, hashBytes, ContractError } from './codedb-session-contract.mjs';

const names = Object.freeze(['tokenizer.json', 'model.safetensors', 'config.json']);
const common = ['project_identity', 'binding', 'provider_identity', 'host_source_id', 'profile'];
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const positive = v => Number.isSafeInteger(v) && v > 0;
const hex = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const fail = code => { throw new ContractError(code, code); };
const copy = value => {
  const result = structuredClone(value);
  const freeze = v => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } };
  freeze(result); return result;
};
const frame = (id, method, params) => Buffer.from(canonical({ jsonrpc: '2.0', id, method, params }));

export function createSemanticPreparationChunkTransfer(options) {
  if (!exact(options, ['request', 'manifest', 'files', 'writeFrame', 'policy']) || !exact(options.policy, ['maxFrameBytes', 'maxWriteBytes', 'maxChunkBytes', 'maxChunks', 'maxTransferBytes'])
      || !Object.values(options.policy).every(positive) || typeof options.writeFrame !== 'function')
    throw new TypeError('Exact preparation request, owned files, writer and finite chunk policy required.');
  const request = copy(options.request), policy = Object.freeze({ ...options.policy });
  if (!(options.manifest instanceof Uint8Array) || options.manifest.length === 0 || hashBytes(options.manifest) !== request.model_manifest_sha256)
    fail('BINDING_CONFLICT');
  if (!exact(request, [...common, 'preparation_id', 'challenge_nonce', 'deadline_proof', 'input_root', 'model_manifest_sha256', 'model_input_bytes', 'files', 'limits'])
      || typeof request.preparation_id !== 'string' || !/^[0-9a-f]{32}$/.test(request.preparation_id)
      || !Array.isArray(request.files) || request.files.length !== 3)
    throw new TypeError('Original preparation request required.');
  const files = options.files.map(file => {
    if (!exact(file, ['name', 'bytes']) || !names.includes(file.name) || !(file.bytes instanceof Uint8Array)) fail('INCOMPATIBLE_SCHEMA');
    const expected = request.files.find(item => item.name === file.name);
    if (!expected || file.bytes.length !== expected.bytes || hashBytes(file.bytes) !== expected.sha256) fail('BINDING_CONFLICT');
    return Object.freeze({ name: file.name, bytes: Buffer.from(file.bytes) });
  });
  if (files.length !== 3 || names.some(name => !files.some(file => file.name === name))) fail('INCOMPATIBLE_SCHEMA');
  const total = files.reduce((sum, file) => sum + file.bytes.length, 0);
  const transferTotal = options.manifest.length + total;
  if (!Number.isSafeInteger(total) || total !== request.model_input_bytes || transferTotal > policy.maxTransferBytes) fail('CAPACITY');
  let state = 'Created', sequence = 0, writing = false, failure = null, commit = null;
  const write = async bytes => {
    if (writing) fail('BUSY'); writing = true;
    try { await options.writeFrame(bytes); } catch (error) { failure ??= error?.code ?? 'WRITE_ERROR'; state = 'Failed'; throw error; }
    finally { writing = false; }
  };
  const header = () => frame(`semantic.prepare.${request.preparation_id}`, 'codedb/semantic/prepare', {
    semantic_prepare_contract: 'codedb-semantic-prepare-v1', ...request,
    transfer: { chunk_bytes: policy.maxChunkBytes, max_chunks: policy.maxChunks, max_transfer_bytes: policy.maxTransferBytes,
      manifest_bytes: options.manifest.length, manifest_sha256: request.model_manifest_sha256 },
  });
  const sendChunk = async (file, offset, bytes) => {
    const id = `semantic.prepare.${request.preparation_id}.chunk.${sequence}`;
    const body = frame(id, 'codedb/semantic/prepare-chunk', { semantic_prepare_contract: 'codedb-semantic-prepare-v1',
      ...Object.fromEntries(common.map(key => [key, request[key]])), preparation_id: request.preparation_id,
      challenge_nonce: request.challenge_nonce, deadline_proof: request.deadline_proof, file, offset, sequence: sequence + 1,
      bytes: Buffer.from(bytes).toString('base64'), sha256: hashBytes(bytes) });
    if (body.length > policy.maxFrameBytes || body.length + 1 > policy.maxWriteBytes) fail('REQUEST_TOO_LARGE');
    sequence += 1; await write(body);
  };
  const api = Object.freeze({
    async send() {
      if (state !== 'Created') fail(failure ?? 'BINDING_CONFLICT');
      state = 'Sending'; await write(header());
      let offset = 0;
      const streams = [{ name: 'model-manifest.json', bytes: Buffer.from(options.manifest) }, ...files];
      for (const file of streams) {
        for (let at = 0; at < file.bytes.length; at += policy.maxChunkBytes) {
          if (sequence >= policy.maxChunks) { failure = 'CAPACITY'; state = 'Failed'; fail('CAPACITY'); }
          const part = file.bytes.subarray(at, Math.min(file.bytes.length, at + policy.maxChunkBytes));
          await sendChunk(file.name, at, part); offset += part.length;
        }
      }
      if (offset !== transferTotal) { failure = 'CAPACITY'; state = 'Failed'; fail('CAPACITY'); }
      commit = frame(`semantic.prepare.${request.preparation_id}.commit`, 'codedb/semantic/prepare-commit', {
        semantic_prepare_contract: 'codedb-semantic-prepare-v1', ...Object.fromEntries(common.map(key => [key, request[key]])),
        preparation_id: request.preparation_id, challenge_nonce: request.challenge_nonce, deadline_proof: request.deadline_proof,
        manifest_bytes: options.manifest.length, files: request.files, total_bytes: total, total_transfer_bytes: transferTotal, chunk_count: sequence,
      });
      if (commit.length > policy.maxFrameBytes || commit.length + 1 > policy.maxWriteBytes) { failure = 'REQUEST_TOO_LARGE'; state = 'Failed'; fail('REQUEST_TOO_LARGE'); }
      await write(commit); state = 'AwaitTerminal'; return Object.freeze({ commit: Buffer.from(commit), chunk_count: sequence, total_bytes: total, total_transfer_bytes: transferTotal });
    },
    get snapshot() { return Object.freeze({ state, sequence, writing, failure, commit: commit ? Buffer.from(commit) : null }); },
  });
  return api;
}
