// Normal Stop -> Restart owner-control codec. Fake/portable protocol logic only:
// no named-pipe creation, process launch, filesystem archive or admission issue.
import crypto from 'node:crypto';
import { canonical, parseStrictBytes, hashBytes, validateBinding, equal, ContractError } from './codedb-session-contract.mjs';

export const OWNER_CONTROL_SCHEMA = 'codedb-owner-control/v1';
export const MAX_BODY_BYTES = 8188;
export const MAX_FRAME_BYTES = 8192;
export const MAX_EVIDENCE_BYTES = 65536;
export const MAX_CHUNK_BYTES = 3072;
export const MAX_EVIDENCE_CHUNKS = 22;
const fail = (code, message = code) => { throw new ContractError(code, message); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [null, Object.prototype].includes(Object.getPrototypeOf(value));
const exact = (value, keys) => object(value) && Reflect.ownKeys(value).length === keys.length
  && keys.every(k => { const d = Object.getOwnPropertyDescriptor(value, k); return d?.enumerable === true && Object.hasOwn(d, 'value'); });
const hex = (value, length) => typeof value === 'string' && value.length === length && new RegExp(`^[0-9a-f]{${length}}$`).test(value);
const id = value => hex(value, 32);
const digest = value => hex(value, 64);
const project = value => typeof value === 'string' && value.length === 71 && /^sha256:[0-9a-f]{64}$/.test(value);
const bytes = value => Buffer.from(canonical(value), 'utf8');
const clone = value => parseStrictBytes(bytes(value), 262144);
const positive = value => Number.isSafeInteger(value) && value > 0;
const commonKeys = ['schema', 'kind', 'channel_id', 'project_identity', 'binding', 'release_sha256', 'profile_sha256'];
const identityKeys = ['channel_id', 'project_identity', 'binding', 'release_sha256', 'profile_sha256'];
const releaseKeys = ['schema', 'release_id', 'service_quiesced', 'provider_exit', 'provider_transport_closed', 'native_resources_released',
  'original_work_settled', 'session_transport_closed', 'publication_settled', 'authority_released', 'supervisor_manifest'];
const manifestPaths = ['supervisor.lock', 'owner-record.json', 'publication-state.json', 'publication-staging'];

// Reject accessors and exotic values before canonical() can invoke user code.
function dataOnly(value, depth = 0) {
  if (depth > 32) fail('HOST_SCHEMA_INVALID', 'Owner control data is too deep.');
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isSafeInteger(value)) return;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) fail('HOST_SCHEMA_INVALID');
    for (let i = 0; i < value.length; i++) {
      const d = Object.getOwnPropertyDescriptor(value, String(i));
      if (!d || !Object.hasOwn(d, 'value')) fail('HOST_SCHEMA_INVALID'); dataOnly(d.value, depth + 1);
    }
    return;
  }
  if (!object(value)) fail('HOST_SCHEMA_INVALID', 'Plain JSON data required.');
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !d.enumerable || !Object.hasOwn(d, 'value')) fail('HOST_SCHEMA_INVALID');
    dataOnly(d.value, depth + 1);
  }
}

function bindingValid(value) {
  try { validateBinding(value); } catch { fail('HOST_SCHEMA_INVALID', 'Owner control binding is invalid.'); }
}
function identityValid(value) {
  if (!exact(value, ['dev', 'ino']) || !['dev', 'ino'].every(k => typeof value[k] === 'string'
      && /^(?:0|[1-9][0-9]{0,19})$(?![\s\S])/.test(value[k]) && BigInt(value[k]) <= 18446744073709551615n)) fail('HOST_SCHEMA_INVALID', 'File identity invalid.');
}

export function validateReleaseReceipt(value) {
  dataOnly(value);
  if (!exact(value, releaseKeys) || value.schema !== 'codedb-runtime-release/v1' || !id(value.release_id)
      || !releaseKeys.filter(k => !['schema', 'release_id', 'provider_exit', 'supervisor_manifest'].includes(k)).every(k => value[k] === true)
      || !exact(value.provider_exit, ['code', 'signal']) || value.provider_exit.code !== 0 || value.provider_exit.signal !== null) fail('HOST_SCHEMA_INVALID', 'Complete normal release receipt required.');
  const manifest = value.supervisor_manifest;
  if (!exact(manifest, ['root_identity', 'members']) || !Array.isArray(manifest.members) || manifest.members.length !== 4) fail('HOST_SCHEMA_INVALID', 'Supervisor manifest invalid.');
  identityValid(manifest.root_identity);
  const names = new Set();
  let lockMember = null, ownerMember = null;
  for (const member of manifest.members) {
    if (!exact(member, ['relative_path', 'kind', 'identity', 'byte_length', 'sha256']) || !manifestPaths.includes(member.relative_path)
        || names.has(member.relative_path)) fail('HOST_SCHEMA_INVALID', 'Manifest members are not exact.');
    names.add(member.relative_path); identityValid(member.identity);
    const staging = member.relative_path === 'publication-staging';
    if (staging ? member.kind !== 'directory' || member.byte_length !== 0 || member.sha256 !== null
      : member.kind !== 'file' || !positive(member.byte_length) || member.byte_length > 4194304 || !digest(member.sha256)) fail('HOST_SCHEMA_INVALID', 'Manifest member invalid.');
    if (member.relative_path === 'supervisor.lock') lockMember = member;
    if (member.relative_path === 'owner-record.json') ownerMember = member;
  }
  if (!lockMember || !ownerMember || lockMember.byte_length !== ownerMember.byte_length
      || lockMember.sha256 !== ownerMember.sha256) fail('BINDING_CONFLICT', 'Lock and owner record bytes must match.');
  return value;
}

export function validateAdmissionChallenge(value) {
  dataOnly(value);
  if (!exact(value, ['project_identity', 'binding', 'previous_binding', 'mode', 'challenge', 'inventory_sha256', 'evidence_sha256'])
      || !project(value.project_identity) || value.mode !== 'Restart' || !id(value.challenge)
      || !digest(value.inventory_sha256) || !digest(value.evidence_sha256)) fail('HOST_SCHEMA_INVALID', 'Admission challenge invalid.');
  bindingValid(value.binding); bindingValid(value.previous_binding);
  if (value.binding.owner_epoch === value.previous_binding.owner_epoch
      || !equal({ ...value.binding, owner_epoch: value.previous_binding.owner_epoch }, value.previous_binding)) fail('BINDING_CONFLICT', 'Restart may change only owner_epoch.');
  return value;
}

export function validateRetainedHistoryChallenge(value) {
  dataOnly(value);
  if (!exact(value, ['project_identity', 'binding', 'previous_binding', 'mode', 'challenge', 'inventory_sha256', 'evidence_sha256'])
      || !project(value.project_identity) || value.previous_binding !== null || value.mode !== 'RetainedHistory'
      || !id(value.challenge) || !digest(value.inventory_sha256) || !digest(value.evidence_sha256))
    fail('HOST_SCHEMA_INVALID', 'Retained-history challenge invalid.');
  bindingValid(value.binding); return value;
}

function decodeChunk(value) {
  if (typeof value !== 'string' || value.length < 4 || value.length > 4096
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) fail('HOST_SCHEMA_INVALID', 'Evidence base64 invalid.');
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value) fail('HOST_SCHEMA_INVALID', 'Evidence base64 is not canonical.');
  if (!decoded.length || decoded.length > MAX_CHUNK_BYTES) fail('RESPONSE_TOO_LARGE', 'Evidence chunk limit exceeded.');
  return decoded;
}

function common(body) {
  if (!exact(body, Object.keys(body))) fail('HOST_SCHEMA_INVALID', 'Owner control body must be an object.');
  if (body.schema !== OWNER_CONTROL_SCHEMA || !id(body.channel_id) || !project(body.project_identity)
      || !digest(body.release_sha256) || !digest(body.profile_sha256)) fail('HOST_SCHEMA_INVALID', 'Owner control identity is invalid.');
  bindingValid(body.binding);
}

function noncePair(body, requireParent = true) {
  if (!hex(body.node_nonce, 64) || requireParent && !hex(body.parent_nonce, 64)) fail('HOST_SCHEMA_INVALID', 'Owner control nonce is invalid.');
}

export function validateOwnerControlBody(body) {
  dataOnly(body);
  if (!object(body) || typeof body.kind !== 'string') fail('HOST_SCHEMA_INVALID', 'Owner control body required.');
  const schemas = {
    hello: ['node_nonce'], challenge: ['node_nonce', 'parent_nonce'], authenticate: ['node_nonce', 'parent_nonce'], accepted: ['node_nonce', 'parent_nonce'],
    release: ['node_nonce', 'parent_nonce', 'receipt'], release_ack: ['node_nonce', 'parent_nonce', 'release_body_sha256'],
    'evidence.begin': ['node_nonce', 'parent_nonce', 'document_sha256', 'byte_length', 'chunk_count'],
    'evidence.chunk': ['node_nonce', 'parent_nonce', 'document_sha256', 'index', 'data_base64'],
    'evidence.end': ['node_nonce', 'parent_nonce', 'document_sha256'],
    'evidence.ack': ['node_nonce', 'parent_nonce', 'document_sha256', 'step', 'index'],
    'admission.challenge': ['node_nonce', 'parent_nonce', 'challenge'],
    'admission.response': ['node_nonce', 'parent_nonce', 'receipt'],
    'retained-history.challenge': ['node_nonce', 'parent_nonce', 'challenge'],
    'retained-history.response': ['node_nonce', 'parent_nonce', 'receipt']
  };
  const extra = schemas[body.kind]; if (!extra) fail('HOST_SCHEMA_INVALID', 'Unknown owner control message kind.');
  const expected = [...commonKeys, ...extra];
  if (!exact(body, expected)) fail('HOST_SCHEMA_INVALID', 'Owner control fields are not exact.');
  common(body);
  if (body.kind === 'hello') { if (!hex(body.node_nonce, 64)) fail('HOST_SCHEMA_INVALID', 'Node nonce invalid.'); }
  else noncePair(body);
  if (body.kind === 'release') validateReleaseReceipt(body.receipt);
  if (body.kind === 'admission.response') validateAdmissionChallenge(body.receipt);
  if (body.kind === 'retained-history.response') validateRetainedHistoryChallenge(body.receipt);
  if (body.kind === 'release_ack' && !digest(body.release_body_sha256)) fail('HOST_SCHEMA_INVALID', 'Release digest invalid.');
  if (body.kind.startsWith('evidence.')) {
    if (!digest(body.document_sha256)) fail('HOST_SCHEMA_INVALID', 'Evidence digest invalid.');
    if (body.kind === 'evidence.begin' && (!positive(body.byte_length) || body.byte_length > MAX_EVIDENCE_BYTES || !positive(body.chunk_count) || body.chunk_count > MAX_EVIDENCE_CHUNKS)) fail('HOST_SCHEMA_INVALID', 'Evidence begin bounds invalid.');
    if (body.kind === 'evidence.chunk') {
      if (!Number.isSafeInteger(body.index) || body.index < 0 || body.index >= MAX_EVIDENCE_CHUNKS) fail('HOST_SCHEMA_INVALID', 'Evidence chunk index invalid.');
      decodeChunk(body.data_base64);
    }
    if (body.kind === 'evidence.ack' && (!['begin', 'chunk', 'end'].includes(body.step) || !Number.isSafeInteger(body.index)
        || (body.step === 'begin' ? body.index !== -1 : body.step === 'end' ? body.index !== -2 : body.index < 0 || body.index >= MAX_EVIDENCE_CHUNKS))) fail('HOST_SCHEMA_INVALID', 'Evidence ACK invalid.');
  }
  if (body.kind === 'admission.challenge') validateAdmissionChallenge(body.challenge);
  if (body.kind === 'retained-history.challenge') validateRetainedHistoryChallenge(body.challenge);
  const challenge = body.kind.endsWith('.challenge') ? body.challenge : body.kind.endsWith('.response') ? body.receipt : null;
  if (challenge && (challenge.project_identity !== body.project_identity || !equal(challenge.binding, body.binding))) fail('BINDING_CONFLICT', 'Admission identity differs from owner channel.');
  return body;
}

function keyBytes(secret) {
  if (typeof secret === 'string' && hex(secret, 64)) return Buffer.from(secret, 'hex');
  if (secret instanceof Uint8Array && secret.length === 32) return Buffer.from(secret);
  fail('HOST_SCHEMA_INVALID', 'Owner control secret must be 32 bytes.');
}
function proof(body, secret) {
  return crypto.createHmac('sha256', keyBytes(secret)).update(OWNER_CONTROL_SCHEMA + '/' + body.kind + '\n' + canonical(body)).digest('hex');
}

export function encodeOwnerControl(body, secret) {
  validateOwnerControlBody(body);
  const unsigned = clone(body), envelope = { body: unsigned, proof: proof(unsigned, secret) };
  const encoded = bytes(envelope);
  if (encoded.length > MAX_BODY_BYTES) fail('RESPONSE_TOO_LARGE', 'Owner control envelope exceeds body limit.');
  const frame = Buffer.allocUnsafe(encoded.length + 4); frame.writeUInt32BE(encoded.length, 0); encoded.copy(frame, 4); return frame;
}

export function decodeOwnerControl(frame, secret) {
  if (!(frame instanceof Uint8Array) || frame.length < 5 || frame.length > MAX_FRAME_BYTES) fail('HOST_SCHEMA_INVALID', 'Owner control frame bounds invalid.');
  const size = Buffer.from(frame).readUInt32BE(0); if (size !== frame.length - 4 || size > MAX_BODY_BYTES) fail('HOST_SCHEMA_INVALID', 'Owner control frame length invalid.');
  const raw = Buffer.from(frame).subarray(4); const envelope = parseStrictBytes(raw, MAX_BODY_BYTES);
  if (!exact(envelope, ['body', 'proof']) || !digest(envelope.proof) || !raw.equals(bytes(envelope))) fail('HOST_SCHEMA_INVALID', 'Owner control envelope is not canonical.');
  validateOwnerControlBody(envelope.body);
  const expected = Buffer.from(proof(envelope.body, secret), 'hex'), actual = Buffer.from(envelope.proof, 'hex');
  if (!crypto.timingSafeEqual(expected, actual)) fail('AUTHENTICATION_FAILED', 'Owner control proof mismatch.');
  return envelope.body;
}

export class EvidenceReceiver {
  #active = null;
  #used = false;
  #failed = false;
  begin(meta) {
    dataOnly(meta);
    if (this.#used) fail('BUSY', 'Only one evidence document is permitted per attempt.');
    if (!exact(meta, ['document_sha256', 'byte_length', 'chunk_count']) || !digest(meta.document_sha256) || !positive(meta.byte_length) || meta.byte_length > MAX_EVIDENCE_BYTES || !positive(meta.chunk_count) || meta.chunk_count > MAX_EVIDENCE_CHUNKS) fail('HOST_SCHEMA_INVALID', 'Evidence begin is invalid.');
    this.#used = true; this.#active = { ...meta, chunks: [], total: 0, next: 0 };
    return Object.freeze({ step: 'begin', index: -1 });
  }
  chunk(meta) {
    dataOnly(meta);
    if (!this.#active || this.#failed) fail('BUSY', 'No usable evidence document is active.');
    if (!exact(meta, ['document_sha256', 'index', 'data_base64']) || meta.document_sha256 !== this.#active.document_sha256 || meta.index !== this.#active.next || typeof meta.data_base64 !== 'string') fail('HOST_SCHEMA_INVALID', 'Evidence chunk order differs.');
    if (this.#active.next >= this.#active.chunk_count) fail('HOST_SCHEMA_INVALID', 'Evidence chunk count exceeded.');
    const decoded = decodeChunk(meta.data_base64);
    if (this.#active.total + decoded.length > this.#active.byte_length) fail('RESPONSE_TOO_LARGE', 'Evidence chunk bytes exceed declared length.');
    this.#active.chunks.push(decoded); this.#active.total += decoded.length; this.#active.next++;
    return Object.freeze({ step: 'chunk', index: meta.index });
  }
  end(meta) {
    dataOnly(meta);
    if (this.#failed || !this.#active || !exact(meta, ['document_sha256']) || meta.document_sha256 !== this.#active.document_sha256 || this.#active.next !== this.#active.chunk_count || this.#active.total !== this.#active.byte_length) fail('HOST_SCHEMA_INVALID', 'Evidence end is incomplete.');
    const state = this.#active, data = Buffer.concat(state.chunks);
    if (hashBytes(data) !== state.document_sha256) { this.#failed = true; fail('BINDING_CONFLICT', 'Evidence digest differs.'); }
    this.#active = null;
    return Object.freeze({ step: 'end', index: -2, bytes: data });
  }
  get active() { return this.#active !== null; }
}

export class ChallengeReplay {
  #challenge = null;
  #result;
  resolve(challenge, result) {
    if (!id(challenge)) fail('HOST_SCHEMA_INVALID', '32-character hex challenge key required.');
    if (this.#challenge !== null) {
      if (this.#challenge !== challenge) fail('BINDING_CONFLICT', 'Only the original challenge can be replayed.');
      return this.#result;
    }
    this.#challenge = challenge; this.#result = result; return result;
  }
  run(challenge, factory) {
    if (typeof factory !== 'function') fail('HOST_SCHEMA_INVALID', 'Challenge task factory required.');
    // Reserve synchronously; the factory runs at most once, including rejection.
    if (this.#challenge !== null) return this.resolve(challenge, undefined);
    if (!id(challenge)) fail('HOST_SCHEMA_INVALID', '32-character hex challenge key required.');
    return this.resolve(challenge, Promise.resolve().then(factory));
  }
  get size() { return this.#challenge === null ? 0 : 1; }
}

// Pure transcript state, shared by fake transports and future endpoint adapters.
// record() is called only after successful frame authentication. It never grants
// admission, validates real files, launches a child or supplies release proof.
export class OwnerControlProtocol {
  #startupMode;
  #identity;
  #step = 0;
  #closed = false;
  #pending = null;
  #evidence = new EvidenceReceiver();
  #evidenceDone = false;
  #document = null;
  #release = null;
  #released = false;
  #admission = null;
  #admissionDone = false;
  constructor(identity, startupMode = null) {
    if (startupMode !== null && !['Fresh', 'Restart', 'RetainedHistory'].includes(startupMode)) fail('HOST_SCHEMA_INVALID');
    this.#startupMode = startupMode;
    dataOnly(identity);
    const base = exact(identity, identityKeys);
    if (!base && !exact(identity, [...identityKeys, 'node_nonce', 'parent_nonce'])) fail('HOST_SCHEMA_INVALID', 'Exact channel identity required.');
    validateOwnerControlBody({ schema: OWNER_CONTROL_SCHEMA, kind: 'challenge', ...identity,
      ...(base ? { node_nonce: '0'.repeat(64), parent_nonce: '0'.repeat(64) } : {}) });
    this.#identity = clone(identity);
  }
  record(direction, body) {
    if (this.#closed) fail('OWNER_CONTROL_CLOSED', 'Owner control is closed.');
    try { return this.#record(direction, body); }
    catch (error) { this.#closed = true; throw error; }
  }
  #record(direction, body) {
    if (!['node', 'parent'].includes(direction)) fail('HOST_SCHEMA_INVALID', 'Control direction invalid.');
    validateOwnerControlBody(body);
    const handshake = [['node', 'hello'], ['parent', 'challenge'], ['node', 'authenticate'], ['parent', 'accepted']];
    if (!identityKeys.every(k => equal(body[k], this.#identity[k]))) fail('BINDING_CONFLICT', 'Control identity mismatch.');
    // Learn peer nonces only at their authenticated first transcript position.
    // No launch field or pre-shared fake identity supplies the peer randomness.
    if (this.#step === 0 && direction === 'node' && body.kind === 'hello' && this.#identity.node_nonce === undefined)
      this.#identity.node_nonce = body.node_nonce;
    if (this.#step === 1 && direction === 'parent' && body.kind === 'challenge' && this.#identity.parent_nonce === undefined)
      this.#identity.parent_nonce = body.parent_nonce;
    if (body.node_nonce !== this.#identity.node_nonce || body.kind !== 'hello' && body.parent_nonce !== this.#identity.parent_nonce)
      fail('BINDING_CONFLICT', 'Control nonce mismatch.');
    if (this.#step < handshake.length) {
      if (direction !== handshake[this.#step][0] || body.kind !== handshake[this.#step][1]) fail('AUTHENTICATION_FAILED', 'Control handshake order differs.');
      this.#step++; return;
    }
    if (handshake.some(([, kind]) => body.kind === kind)) fail('AUTHENTICATION_FAILED', 'Handshake cannot be replayed.');
    if (this.#startupMode === 'Fresh' && (body.kind.startsWith('evidence.') || body.kind.startsWith('admission.')
        || body.kind.startsWith('retained-history.')))
      fail('BINDING_CONFLICT', 'Fresh startup cannot receive previous-tenure evidence.');
    if (this.#startupMode === 'Restart' && body.kind.startsWith('retained-history.'))
      fail('BINDING_CONFLICT', 'Restart cannot use retained-history messages.');
    if (this.#startupMode === 'RetainedHistory' && body.kind.startsWith('admission.'))
      fail('BINDING_CONFLICT', 'RetainedHistory cannot use restart admission messages.');
    if (this.#pending) {
      const expected = this.#pending;
      if (expected.kind === 'evidence.ack') {
        if (direction !== 'node' || body.kind !== expected.kind || body.document_sha256 !== expected.document_sha256
            || body.step !== expected.step || body.index !== expected.index) fail('BINDING_CONFLICT', 'Serial evidence ACK differs.');
        this.#pending = null;
        if (expected.step === 'end') this.#evidenceDone = true;
        return;
      }
      if (expected.kind === 'release_ack') {
        if (direction !== 'parent' || body.kind !== expected.kind || body.release_body_sha256 !== this.#release) fail('BINDING_CONFLICT', 'Release ACK differs.');
        this.#pending = null; this.#released = true; return;
      }
      // The same exact challenge observes one original exchange; never a second slot.
      const challengeKind = this.#startupMode === 'RetainedHistory' ? 'retained-history.challenge' : 'admission.challenge';
      const responseKind = this.#startupMode === 'RetainedHistory' ? 'retained-history.response' : 'admission.response';
      if (direction === 'node' && body.kind === challengeKind && equal(body.challenge, this.#admission)) return;
      if (direction !== 'parent' || body.kind !== responseKind || !equal(body.receipt, this.#admission)) fail('BINDING_CONFLICT', 'Admission response differs.');
      this.#pending = null; this.#admissionDone = true; return;
    }
    if (this.#released) fail('OWNER_CONTROL_CLOSED', 'Release exchange already completed.');
    if (body.kind.startsWith('evidence.') && body.kind !== 'evidence.ack') {
      if (direction !== 'parent' || this.#admission !== null || this.#release !== null) fail('BINDING_CONFLICT', 'Evidence direction or phase differs.');
      const meta = Object.fromEntries(Object.entries(body).filter(([k]) => ['document_sha256', 'byte_length', 'chunk_count', 'index', 'data_base64'].includes(k)));
      const step = body.kind.slice(9), result = this.#evidence[step](meta);
      this.#document = body.document_sha256;
      this.#pending = { kind: 'evidence.ack', document_sha256: this.#document, step: result.step, index: result.index };
      return result.bytes;
    }
    const challengeKind = this.#startupMode === 'RetainedHistory' ? 'retained-history.challenge' : 'admission.challenge';
    const responseKind = this.#startupMode === 'RetainedHistory' ? 'retained-history.response' : 'admission.response';
    if (direction === 'node' && body.kind === challengeKind) {
      if (!this.#evidenceDone || body.challenge.evidence_sha256 !== this.#document) fail('BINDING_CONFLICT', 'Completed evidence required for admission.');
      if (this.#admission !== null) {
        if (!equal(this.#admission, body.challenge)) fail('BINDING_CONFLICT', 'Admission challenge conflict.');
        return;
      }
      this.#admission = clone(body.challenge); this.#pending = { kind: responseKind }; return;
    }
    if (direction === 'parent' && body.kind === responseKind && this.#admissionDone && equal(body.receipt, this.#admission)) return;
    if (direction === 'node' && body.kind === 'release' && this.#release === null && !this.#evidence.active) {
      if (this.#startupMode === 'RetainedHistory' && !this.#admissionDone)
        fail('BINDING_CONFLICT', 'RetainedHistory release cannot precede admission.');
      this.#release = hashBytes(bytes(body)); this.#pending = { kind: 'release_ack' }; return;
    }
    fail('BINDING_CONFLICT', 'Control operation is out of phase.');
  }
  close() { this.#closed = true; }
  get snapshot() { return Object.freeze({ authenticated: this.#step === 4, closed: this.#closed,
    pending: this.#pending?.kind ?? null, evidenceComplete: this.#evidenceDone, admissionComplete: this.#admissionDone, releaseComplete: this.#released }); }
}
