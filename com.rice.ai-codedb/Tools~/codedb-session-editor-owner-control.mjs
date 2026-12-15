// One original product owner-control connection. No discovery, spawn, archive,
// listener, authority or worker is created on import or by this composition.
import net from 'node:net';
import path from 'node:path';
import { OwnerControlEndpoint } from './codedb-session-owner-control-endpoint.mjs';
import { EvidenceReceiver, validateOwnerControlBody } from './codedb-session-owner-control.mjs';
import { validateEditorLaunchV2 } from './codedb-session-editor-launch-v2.mjs';
import { validateEditorLaunchV3 } from './codedb-session-editor-launch-v3.mjs';
import { canonical, equal, hashBytes, parseStrictBytes, ContractError } from './codedb-session-contract.mjs';
import { captureStartupInventory, createStartupAdmission, createRetainedHistoryAdmission } from './codedb-session-startup-admission.mjs';
import { captureRetainedHistoryInventory, validateRetainedHistoryEvidence } from './codedb-session-retained-history.mjs';
import { selectBackendRelease } from './codedb-session-backend-release.mjs';

const fail = (code = 'BINDING_CONFLICT') => { throw new ContractError(code, code); };
const exact = (v, names) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === names.length && names.every(k => Object.hasOwn(v, k)
    && Object.hasOwn(Object.getOwnPropertyDescriptor(v, k), 'value'));
const digest = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const policy = Object.freeze({ maxEntries: 512, maxBytes: 33 * 1024 * 1024, maxFileBytes: 4 * 1024 * 1024 });
const deferredAdmissions = new WeakMap();
const check = input => { if (!input || !Number.isFinite(input.deadline) || !(input.signal instanceof AbortSignal)
  || input.signal.aborted || performance.now() >= input.deadline) fail('STALE_OPERATION'); };

// The returned task retains the actual connect even when the public startup
// budget expires. No second socket, reconnect or substitute success is issued.
export function openEditorOwnerControl(pipe, input) {
  check(input);
  if (typeof pipe !== 'string' || !/^\\\\\.\\pipe\\codedb-owner-[0-9a-f]{32}$/.test(pipe)) fail('INCOMPATIBLE_SCHEMA');
  const socket = net.createConnection({ path: pipe });
  const originalSettlement = new Promise(resolve => socket.once('close', resolve));
  const retain = reason => { if (reason && typeof reason === 'object' && Object.isExtensible(reason))
    Object.defineProperty(reason, 'ownerControlSettlement', { value: originalSettlement }); return reason; };
  let settled = false, timer;
  return new Promise((resolve, reject) => {
    const remove = () => { clearTimeout(timer); input.signal.removeEventListener('abort', abort); socket.off('connect', connected); };
    const abort = () => { if (settled) return; settled = true; remove(); socket.destroy(); reject(retain(new ContractError('STALE_OPERATION', 'Original owner-control connection expired.'))); };
    const error = reason => { if (!settled) { settled = true; remove(); socket.destroy(); reject(retain(reason)); } };
    const connected = () => { try { check(input); } catch { abort(); return; } if (settled) return; settled = true; remove(); resolve(socket); };
    // Keep the original error sink through socket close; endpoint will install
    // its own observer immediately after this original connection resolves.
    socket.on('error', error); socket.once('close', () => socket.off('error', error)); socket.once('connect', connected);
    input.signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(abort, Math.max(1, Math.ceil(input.deadline - performance.now())));
    if (input.signal.aborted) abort();
  });
}

function parseEvidence(bytes, launch, identity) {
  if (!(bytes instanceof Uint8Array) || bytes.length > 65536 || hashBytes(bytes) !== launch.startup.evidence_sha256) fail();
  const doc = parseStrictBytes(bytes, 65536);
  if (canonical(doc) !== Buffer.from(bytes).toString('utf8') || !exact(doc, ['schema', 'project_identity', 'previous_binding', 'binding',
    'previous_release_sha256', 'previous_profile_sha256', 'old_release_json', 'old_release_sha256', 'outer_settlement', 'archive_commit'])
    || doc.schema !== 'codedb-restart-evidence/v1' || doc.project_identity !== launch.project_identity
    || !equal(doc.binding, launch.binding) || !equal(doc.previous_binding, launch.startup.previous_binding)
    || doc.previous_release_sha256 !== launch.release_sha256 || doc.previous_profile_sha256 !== launch.profile_sha256
    || typeof doc.old_release_json !== 'string' || !doc.old_release_json.length || Buffer.byteLength(doc.old_release_json) > 8188
    || hashBytes(Buffer.from(doc.old_release_json)) !== doc.old_release_sha256) fail();
  const old = parseStrictBytes(Buffer.from(doc.old_release_json), 8188);
  if (canonical(old) !== doc.old_release_json || !exact(old, ['body', 'proof']) || !digest(old.proof)) fail();
  validateOwnerControlBody(old.body);
  const body = old.body;
  if (body.kind !== 'release' || body.channel_id === identity.channel_id || body.project_identity !== launch.project_identity
    || !equal(body.binding, doc.previous_binding) || body.release_sha256 !== doc.previous_release_sha256
    || body.profile_sha256 !== doc.previous_profile_sha256) fail();
  const outer = doc.outer_settlement;
  if (!exact(outer, ['node_exit_code', 'process_exit_observed', 'ownership_settled', 'local_io_settled', 'owner_control_settled', 'tenure_settled'])
    || outer.node_exit_code !== 0 || Object.keys(outer).filter(k => k !== 'node_exit_code').some(k => outer[k] !== true)) fail('STOP_UNCONFIRMED');
  const archive = doc.archive_commit, manifest = body.receipt.supervisor_manifest;
  if (!exact(archive, ['archive_relative_path', 'source_manifest_sha256', 'destination_manifest_sha256', 'source_absent', 'completed'])
    || archive.archive_relative_path !== 'authority-archive/' + doc.previous_binding.owner_epoch
    || archive.source_absent !== true || archive.completed !== true
    || archive.source_manifest_sha256 !== hashBytes(Buffer.from(canonical(manifest)))
    || archive.destination_manifest_sha256 !== archive.source_manifest_sha256) fail();
  return { doc, manifest };
}

function verifyArchiveInventory(inventory, launch, doc, manifest) {
  if (!inventory || inventory.project_identity !== launch.project_identity || !Array.isArray(inventory.entries)) fail();
  const base = doc.archive_commit.archive_relative_path;
  const entries = inventory.entries.filter(e => e.relative_path === base || e.relative_path.startsWith(base + '/'));
  const root = entries.find(e => e.relative_path === base);
  const sameIdentity = (entry, id) => entry && String(entry.dev) === id.dev && String(entry.ino) === id.ino;
  if (entries.length !== 5 || root?.kind !== 'directory' || !sameIdentity(root, manifest.root_identity)) fail();
  for (const member of manifest.members) {
    const entry = entries.find(e => e.relative_path === base + '/' + member.relative_path);
    if (!sameIdentity(entry, member.identity) || entry.kind !== member.kind
      || member.kind === 'file' && (entry.byte_length !== member.byte_length || entry.sha256 !== member.sha256)) fail();
  }
}

/** Only a local branded preparation can defer admission until static launcher
 * checks finish. Arbitrary functions/JSON cannot masquerade as a gate. */
export async function resolveEditorStartupAdmission(value) {
  if (!value || !deferredAdmissions.has(value)) return value;
  const record = deferredAdmissions.get(value);
  record.task ??= Promise.resolve().then(record.prepare);
  return record.task;
}

export async function prepareEditorOwnerControl({ launch: value, selection, projectRoot, readFile, openControl,
  captureInventory = captureStartupInventory, admissionFactory = createStartupAdmission, random, frameMs, sendMs, deadline, signal }) {
  const launch = value?.schema === 'codedb-editor-launch/v3' ? validateEditorLaunchV3(value) : validateEditorLaunchV2(value);
  const input = Object.freeze({ deadline, signal }); check(input);
  if (typeof readFile !== 'function' || typeof openControl !== 'function' || typeof captureInventory !== 'function' || typeof admissionFactory !== 'function') fail('INCOMPATIBLE_SCHEMA');
  const selected = selectBackendRelease(selection);
  if (selected.manifestSha256 !== launch.release_sha256) fail();
  const identity = { channel_id: launch.owner_control.channel_id, project_identity: launch.project_identity, binding: launch.binding,
    release_sha256: launch.release_sha256, profile_sha256: launch.profile_sha256 };
  const stream = await openControl(launch.owner_control.pipe_name, input);
  try { check(input); } catch (error) {
    const settlement = new Promise(resolve => { if (stream.closed === true) resolve(); else stream.once('close', resolve); });
    stream.destroy(); Object.defineProperty(error, 'ownerControlSettlement', { value: settlement }); throw error;
  }
  let endpoint;
  try { endpoint = new OwnerControlEndpoint({ stream, secret: launch.owner_control.secret, identity, frameMs, sendMs,
    startupMode: launch.startup.mode, ...(random ? { random } : {}) }); }
  catch (error) {
    const settlement = new Promise(resolve => { if (stream.closed === true) resolve(); else stream.once('close', resolve); });
    stream.destroy();
    if (error && typeof error === 'object' && Object.isExtensible(error)) Object.defineProperty(error, 'ownerControlSettlement', { value: settlement });
    throw error;
  }
  let originalEvidence = null, document = null;
  const body = (kind, extra) => ({ schema: 'codedb-owner-control/v1', kind, ...endpoint.authenticatedIdentity, ...extra });
  try {
    await endpoint.authenticate(input); check(input);
    if (launch.startup.mode !== 'Fresh') {
      const receiver = new EvidenceReceiver();
      for (;;) {
        const wire = await endpoint.receive(input); check(input);
        if (!['evidence.begin', 'evidence.chunk', 'evidence.end'].includes(wire.kind) || wire.document_sha256 !== launch.startup.evidence_sha256) fail();
        const kind = wire.kind.slice(9), meta = Object.fromEntries(Object.entries(wire).filter(([k]) => ['document_sha256', 'byte_length', 'chunk_count', 'index', 'data_base64'].includes(k)));
        const result = receiver[kind](meta);
        await endpoint.send(body('evidence.ack', { document_sha256: wire.document_sha256, step: result.step, index: result.index }), input);
        if (kind === 'end') {
          originalEvidence = Buffer.from(result.bytes);
          document = launch.startup.mode === 'Restart' ? parseEvidence(originalEvidence, launch, identity)
            : validateRetainedHistoryEvidence(originalEvidence);
          break;
        }
      }
    }
    if (endpoint.resources.closed) fail('BACKEND_UNAVAILABLE');
    const deferredAdmission = launch.startup.mode === 'Fresh' ? null : Object.freeze(Object.create(null));
    if (deferredAdmission) deferredAdmissions.set(deferredAdmission, { prepare: async () => {
      check(input);
      // Original and target release/profile bytes are re-read from the one
      // fixed installation. Normal Restart cannot select a different release.
      for (let copy = 0; copy < 2; copy++) {
        const manifestBytes = await readFile(path.win32.join(selected.root, 'backend-release.json'), 262144, input); check(input);
        if (hashBytes(manifestBytes) !== launch.release_sha256) fail('RELEASE_FILE_MISMATCH');
        const profile = selected.sources.find(r => r.path === 'Tools~/codedb-session-runtime-profile.json');
        const profileBytes = await readFile(profile.absolute, profile.bytes, input); check(input);
        if (profileBytes.length !== profile.bytes || hashBytes(profileBytes) !== launch.profile_sha256) fail('RELEASE_FILE_MISMATCH');
      }
      const retained = launch.startup.mode === 'RetainedHistory';
      const inventory = retained
        ? captureRetainedHistoryInventory({ projectRoot, binding: launch.binding, expectedReleaseSha256: launch.release_sha256,
          expectedProfileSha256: launch.profile_sha256, deadline, policy })
        : await captureInventory({ projectRoot, deadline, policy });
      check(input);
      if (retained) {
        const expected = { project_identity: launch.project_identity, binding: launch.binding,
          release_sha256: launch.release_sha256, profile_sha256: launch.profile_sha256,
          channel_id: identity.channel_id, inventory_sha256: hashBytes(Buffer.from(canonical(inventory))) };
        validateRetainedHistoryEvidence(originalEvidence, expected);
      } else verifyArchiveInventory(inventory, launch, document.doc, document.manifest);
      let verificationTask = null, verificationChallenge = null;
      const verify = challenge => {
        const wireChallenge = Object.fromEntries(['project_identity', 'binding', 'previous_binding', 'mode', 'challenge', 'inventory_sha256', 'evidence_sha256'].map(k => [k, challenge[k]]));
        if (verificationTask) {
          if (!equal(verificationChallenge, wireChallenge)) fail('BINDING_CONFLICT');
          return verificationTask;
        }
        check(input);
        if (!equal(challenge.inventory, inventory) || !(challenge.evidence instanceof Uint8Array)
          || !Buffer.from(challenge.evidence).equals(originalEvidence) || !Number.isFinite(challenge.deadline) || challenge.deadline > deadline) fail();
        verificationChallenge = structuredClone(wireChallenge);
        const original = Object.freeze({ deadline: challenge.deadline, signal });
        verificationTask = (async () => {
          const challengeKind = retained ? 'retained-history.challenge' : 'admission.challenge';
          const responseKind = retained ? 'retained-history.response' : 'admission.response';
          await endpoint.send(body(challengeKind, { challenge: wireChallenge }), original);
          const response = await endpoint.receive(original); check(original);
          if (response.kind !== responseKind || !equal(response.receipt, wireChallenge)) fail();
          return response.receipt;
        })();
        return verificationTask;
      };
      const token = retained
        ? createRetainedHistoryAdmission({ projectRoot, binding: launch.binding, inventory,
          evidence: Buffer.from(originalEvidence), verify, expectedReleaseSha256: launch.release_sha256,
          expectedProfileSha256: launch.profile_sha256, channelId: identity.channel_id, deadline, policy })
        : await admissionFactory({ projectRoot, binding: launch.binding, previousBinding: launch.startup.previous_binding,
          mode: 'Restart', inventory, evidence: Buffer.from(originalEvidence), verify, deadline, policy });
      check(input);
      if (!token || Reflect.ownKeys(token).length !== 0) fail();
      return token;
    }, task: null });
    return Object.freeze({ startupAdmission: deferredAdmission,
      releaseForRestart: (backend, releaseControl) => endpoint.releaseForRestart(backend, releaseControl),
      close: () => endpoint.close(), get settlement() { return endpoint.quiesced; },
      get resources() { return endpoint.resources; } });
  } catch (error) {
    endpoint.close().catch(() => {});
    if (error && typeof error === 'object' && Object.isExtensible(error))
      Object.defineProperty(error, 'ownerControlSettlement', { value: endpoint.quiesced });
    throw error;
  }
}
