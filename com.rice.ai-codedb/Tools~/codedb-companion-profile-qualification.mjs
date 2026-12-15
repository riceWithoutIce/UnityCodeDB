// Isolated experiment issuer. Product startup never imports this module.
import {QUALIFICATION_POLICY, exact, ordinaryPath, fileIdentity, copyData, validateReceipt, freezeTree, qualificationDataHash as hash, qualificationReceiptSha256} from './codedb-console-qualification.mjs';
export {QUALIFICATION_POLICY, qualificationReceiptSha256};
const need=(ok,message)=>{if(!ok)throw Error(message);};
const hex=(v,n)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(v);
const PROFILE_SCOPES = Object.freeze([
  'fixed-idle-node-fixture',
  'controlled-windows-component-fixture',
  'controlled-stdio-service-experiment',
]);

/**
 * Only a trusted local qualification owner may supply qualificationContext.
 * It must independently bind native evidence to actual tool/source artifacts.
 * No structural validation can distinguish a malicious fabricated native receipt.
 * This module never upgrades native UNKNOWN or rejected facts into TRUSTED.
 */
export function createFixedFixtureProfile(input) {
  need(exact(input, ['receipt', 'qualificationContext']), 'Explicit qualification inputs required');
  const context = input.qualificationContext;
  const contextKeys = ['evidenceKind', 'policyId', 'scope', 'expectedFile', 'receiptSha256', 'sourceSha256',
    'artifactSha256', 'nodeSha256', 'startedAt', 'completedAt', 'now', 'deadline'];
  need(exact(context, contextKeys) && typeof context.now === 'function', 'Trusted qualification context required');
  const now = context.now;
  const {now: ignored, ...data} = context;
  const c = copyData(data), r = copyData(input.receipt);
  validateReceipt(r);
  need(c.evidenceKind === 'native-cache-only' && c.policyId === QUALIFICATION_POLICY.id,
    'Actual fixed native qualification evidence required');
  need(PROFILE_SCOPES.includes(c.scope), 'Unsupported companion profile scope');
  for (const k of ['receiptSha256', 'sourceSha256', 'artifactSha256', 'nodeSha256'])
    need(hex(c[k], 64), 'Bound evidence digests required');
  fileIdentity(c.expectedFile);
  need(Number.isFinite(c.startedAt) && Number.isFinite(c.completedAt) && Number.isFinite(c.deadline) &&
    c.startedAt <= c.completedAt && c.completedAt < c.deadline, 'Qualification deadline not met');
  const first = now();
  need(Number.isFinite(first) && first >= c.completedAt && first < c.deadline, 'Qualification clock or deadline error');
  need(hash(r) === c.receiptSha256, 'Qualification receipt fingerprint mismatch');
  need(r.status === 'TRUSTED' && r.failure === null && r.file !== null &&
    r.cleanup.closed && r.cleanup.errors.length === 0 && r.signature !== null,
  'Qualification not settled and trusted');
  const s = r.signature;
  need(s.wintrustStatus === 0 && s.rootPolicyStatus === 0 && s.chain.length >= 1 &&
    (s.source !== 'catalog' || s.catalog !== null) &&
    ['2.16.840.1.101.3.4.2.1', '2.16.840.1.101.3.4.2.2', '2.16.840.1.101.3.4.2.3'].includes(s.algorithm),
  'Strong Microsoft signature evidence required');
  need(ordinaryPath(r.file.path) === ordinaryPath(c.expectedFile.path) &&
    ['volumeId', 'fileId', 'size', 'sha256'].every(k => r.file[k] === c.expectedFile[k]),
  'Qualified target changed');
  const evidenceSha256 = hash({schema: 'companion-profile-evidence/v1', receipt: r, context: c});
  const last = now();
  need(Number.isFinite(last) && last >= first && last < c.deadline, 'Qualification clock or deadline error');
  return freezeTree({schema: 'companion-profile/v1', role: 'windows-console-companion',
    scope: c.scope, qualification: {status: 'verified', evidenceSha256,
      policyId: QUALIFICATION_POLICY.id}, file: {...r.file}});
}
