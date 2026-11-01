import assert from 'node:assert/strict';
import fs from 'node:fs';
import { canonical, hashBytes } from '../Tools~/codedb-session-contract.mjs';
import { HOST_MAX_FRAME_BYTES, decodeFrame, encodeFrame, proofFor, withProof, transcript,
  validateHostRequest, verifyProof, HostContractError, validateEndpoint, validateMcpCapability,
  validateBootstrapRequest, validateHello, validateChallenge, validateAuthenticate, validateAuthenticated, handshakeSignedObject } from '../Tools~/codedb-session-host-contract.mjs';

const id = char => char.repeat(32);
const binding = { control_contract_id: 'codedb', control_contract_version: 1,
  control_contract_sha256: 'b'.repeat(64), runtime_contract_sha256: 'c'.repeat(64),
  instance_id: id('4'), generation_id: 'poc.1', activation_epoch: id('6'), lifecycle_id: 'life', owner_epoch: id('5') };
const identity = { project_identity: `sha256:${'a'.repeat(64)}`, binding, endpoint_epoch: id('3'), session_id: id('2') };
const secret = Buffer.from([...Array(32)].map((_, i) => i));
const base = (method, payload) => ({ schema_version: 1, kind: 'codedb_host_request', request_id: id('1'),
  ...identity, sequence: 1, method, payload });
const sign = value => withProof('codedb-host-v1/request', value, secret);
let passed = 0;
function test(name, check) { check(); passed++; console.log(`PASS ${name}`); }
const read = sign(base('snapshot.read', {}));
test('strict request and canonical frame round-trip', () => {
  validateHostRequest(read); assert.equal(canonical(decodeFrame(encodeFrame(read))), canonical(read));
});
test('HMAC validates raw secret and rejects tampering', () => {
  assert.equal(verifyProof('codedb-host-v1/request', read, secret), true);
  assert.equal(verifyProof('codedb-host-v1/response', read, secret), false);
  assert.equal(verifyProof('codedb-host-v1/request', { ...read, sequence: 2 }, secret), false);
  assert.throws(() => proofFor('codedb-host-v1/request', read, Buffer.alloc(31)), HostContractError);
});
test('published HMAC arithmetic vector is reproducible', () => {
  const file = new URL('../../.ai/tasks/v0.3.0/cdb-v03-slice-d1-preparation/HOST-CONTROL-VECTORS.json', import.meta.url);
  // This vector is cryptographic arithmetic only; its old binding hash prefixes
  // are deliberately not accepted as a valid frozen wire_binding.
  const vector = JSON.parse(fs.readFileSync(file, 'utf8')).vectors[0];
  assert.equal(canonical(vector.unsigned_request), vector.canonical_unsigned_utf8);
  assert.equal(transcript(vector.context, vector.unsigned_request).toString('hex'), vector.transcript_hex);
  assert.equal(proofFor(vector.context, vector.unsigned_request, Buffer.from(vector.secret_hex, 'hex')), vector.proof_hex);
});
test('legal wire and unique handshake vectors reproduce in both contexts', () => {
  const vector = JSON.parse(fs.readFileSync(new URL('../../.ai/tasks/v0.3.0/cdb-v03-slice-d1-preparation/HOST-CONTROL-LEGAL-VECTORS.json', import.meta.url), 'utf8'));
  validateHostRequest(vector.request); validateHello(vector.hello); validateChallenge(vector.challenge);
  const raw = Buffer.from(vector.secret_hex, 'hex'), signed = handshakeSignedObject(vector.hello, vector.challenge);
  assert.equal(canonical(signed), vector.handshake_canonical_utf8);
  assert.equal(transcript('codedb-host-v1/request', vector.request).toString('hex'), vector.request_transcript_hex);
  assert.equal(proofFor('codedb-host-v1/server', signed, raw), vector.server_proof_hex);
  assert.equal(proofFor('codedb-host-v1/client', signed, raw), vector.client_proof_hex);
  assert.notEqual(vector.server_proof_hex, vector.client_proof_hex);
});
test('exact keys and membership-only wait/cancel', () => {
  assert.throws(() => validateHostRequest(sign({ ...base('snapshot.read', {}), unexpected: true })), HostContractError);
  validateHostRequest(sign(base('work.wait', { membership_id: id('7'), wait_ms: 1000 })));
  validateHostRequest(sign(base('work.cancel', { membership_id: id('7') })));
  assert.throws(() => validateHostRequest(sign(base('work.wait', { operation_id: id('7'), wait_ms: 1000 }))), HostContractError);
  assert.throws(() => validateHostRequest(sign(base('work.reserve', {}))), HostContractError);
});
test('work digest and frozen binding have no fallback', () => {
  const payload = { operation_key: 'k1', kind: 'query', route: 'query.find', scope: 'project', payload_json: '{}',
    payload_sha256: hashBytes(Buffer.from('{}')), expected_snapshot_revision: 1, request_ms: 20 };
  validateHostRequest(sign(base('work.submit', payload)));
  assert.throws(() => validateHostRequest(sign(base('work.submit', { ...payload, payload_sha256: '0'.repeat(64) }))), HostContractError);
  assert.throws(() => validateHostRequest(sign({ ...base('snapshot.read', {}), binding: { ...binding, control_contract_sha256: `sha256:${binding.control_contract_sha256}` } })), HostContractError);
});
test('frame rejects oversize length before parsing and rejects partial/trailing bytes', () => {
  const oversized = Buffer.alloc(4); oversized.writeUInt32BE(HOST_MAX_FRAME_BYTES, 0);
  assert.throws(() => decodeFrame(oversized), error => error.code === 'FRAME_TOO_LARGE');
  const frame = encodeFrame(read);
  assert.throws(() => decodeFrame(frame.subarray(0, frame.length - 1)), HostContractError);
  assert.throws(() => decodeFrame(Buffer.concat([frame, Buffer.from([0])])), HostContractError);
});
test('duplicate keys, invalid UTF8 and noncanonical frames reject', () => {
  for (const body of [Buffer.from('{"a":1,"a":2}'), Buffer.from('{ "a":1}'), Buffer.from([0xff])]) {
    const header = Buffer.alloc(4); header.writeUInt32BE(body.length, 0);
    assert.throws(() => decodeFrame(Buffer.concat([header, body])));
  }
});
test('envelope cap is separate from 64KiB business body', () => {
  const frame = encodeFrame({ body: 'x'.repeat(65536) }); assert.ok(frame.length > 65536);
  assert.equal(decodeFrame(frame).body.length, 65536);
  assert.throws(() => encodeFrame({ body: 'x'.repeat(HOST_MAX_FRAME_BYTES) }), error => error.code === 'FRAME_TOO_LARGE');
});
test('endpoint bootstrap and MCP capability exact fields and role', () => {
  const common = { schema_version: 1, project_identity: identity.project_identity, binding };
  const endpoint = { ...common, kind: 'codedb_session_endpoint', endpoint_epoch: identity.endpoint_epoch,
    pipe_name: '\\\\.\\pipe\\codedb-test', host_protocol_version: 1 };
  validateEndpoint(endpoint);
  assert.throws(() => validateEndpoint({ ...endpoint, unexpected: 1 }), HostContractError);
  const capability = { ...common, kind: 'codedb_mcp_capability', endpoint_epoch: identity.endpoint_epoch,
    credential_id: id('7'), principal_id: id('8'), role: 'MCP', scopes: ['query.find'], secret: secret.toString('hex') };
  validateMcpCapability(capability);
  assert.throws(() => validateMcpCapability({ ...capability, role: 'Editor' }), HostContractError);
  assert.throws(() => validateMcpCapability({ ...capability, scopes: ['mutation.install'] }), HostContractError);
  validateBootstrapRequest({ ...common, kind: 'codedb_host_bootstrap', bootstrap_nonce: 'd'.repeat(64), package_content_sha256: 'e'.repeat(64) });
});
test('handshake shape validators reject unknown fields and tags', () => {
  const common = { schema_version: 1, project_identity: identity.project_identity, binding, endpoint_epoch: identity.endpoint_epoch };
  const hello = { ...common, kind: 'codedb_host_hello', credential_id: id('7'), role: 'Viewer', client_nonce: 'd'.repeat(64) };
  validateHello(hello); assert.throws(() => validateHello({ ...hello, proof: 'f'.repeat(64) }), HostContractError);
  validateChallenge({ ...common, kind: 'codedb_host_challenge', credential_id: id('7'), client_nonce: 'd'.repeat(64), server_nonce: 'e'.repeat(64), proof: 'f'.repeat(64) });
  validateAuthenticate({ schema_version: 1, kind: 'codedb_host_authenticate', credential_id: id('7'), client_nonce: 'd'.repeat(64), server_nonce: 'e'.repeat(64), proof: 'f'.repeat(64) });
  const authenticated = { ...common, kind: 'codedb_host_authenticated', credential_id: id('7'), session_id: id('8'), principal_id: id('9'),
    role: 'Viewer', scopes: [], client_nonce: 'd'.repeat(64), server_nonce: 'e'.repeat(64), proof: 'f'.repeat(64) };
  validateAuthenticated(authenticated);
  assert.throws(() => validateAuthenticated({ ...authenticated, kind: 'codedb_host_authenticate' }), HostContractError);
});
console.log(JSON.stringify({ status: 'PASS', checks: passed, evidence: 'OFFLINE_CONTRACT_CODEC_ONLY', ipc: false, unity: false }));
