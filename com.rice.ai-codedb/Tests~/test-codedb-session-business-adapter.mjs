import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { canonical, hashBytes } from '../Tools~/codedb-session-contract.mjs';
import { createBusinessExecuteAdapter, createBusinessSessionBridge, decodeBusinessRequest } from '../Tools~/codedb-session-business-adapter.mjs';

const binding = { control_contract_id: 'codedb.control.v1', control_contract_sha256: 'a'.repeat(64),
  package_id: 'com.rice.ai-codedb', package_version: '0.3.0', payload_version: 'poc.52',
  payload_sequence: 52, generation_id: 'poc.52', bootstrap_protocol: 1, owner_epoch: 'b'.repeat(32) };
const identity = 'sha256:' + 'c'.repeat(64);
const ref = value => ({ relative_path: `contracts/${value}.json`, revision: 1, sha256: crypto.createHash('sha256').update(value).digest('hex') });
const inputBase = { project_identity: identity, binding, operation_id: 'operation-1', deadline: 999999,
  challenge: Object.freeze({}), stages: { begin: () => ({ status: 'StageGranted', permit: { complete: () => ({ status: 'Completed' }) } }) } };
const work = (route, payload, kind = 'query') => {
  const payload_json = canonical(payload); return { kind, operation_key: 'key-1', payload_json,
    payload_sha256: hashBytes(Buffer.from(payload_json)), expected_snapshot_revision: 1, route,
    scope: 'project', deadline: inputBase.deadline };
};
const queryPayload = { query: 'SessionAuthority', path_glob: null, limit: 10, language: null, regex: false };

let called = null;
const execute = createBusinessExecuteAdapter({
  async query(request) { called = request; return { project_identity: identity, binding, route: request.route,
    outcome: 'Completed', text: '[HIT] Assets/Code.cs:1', completeness: 'Unknown', source_refs: [ref('source-1')] }; },
  async observation(request) { return { project_identity: identity, binding, route: request.route, outcome: 'Completed', observation_ref: ref('observation-1') }; }
});

const query = work('query.text_search', queryPayload);
const queryResult = await execute({ ...inputBase, request: query });
assert.equal(queryResult.outcome, 'Completed');
assert.equal(JSON.parse(queryResult.result_json).completeness, 'Unknown');
assert.equal(called.route, 'query.text_search');
assert.equal(canonical(called.payload), canonical(queryPayload));

assert.throws(() => decodeBusinessRequest({ ...query, payload_json: canonical({ query: 'x', pattern: null,
  path_glob: null, limit: 1, language: null, regex: false }), payload_sha256: hashBytes(Buffer.from(canonical({ query: 'x', pattern: null,
  path_glob: null, limit: 1, language: null, regex: false }))) }), /payload is not exact/);
assert.throws(() => decodeBusinessRequest(work('query.references', queryPayload)), /Route/);
assert.rejects(() => execute({ ...inputBase, request: work('mutation.install', { candidate_ref: ref('candidate'), preflight_ref: ref('preflight') }, 'mutation') }), /No owner adapter/);

const mutationExecute = createBusinessExecuteAdapter({
  async query(request) { return { project_identity: identity, binding, route: request.route,
    outcome: 'Completed', text: '', completeness: 'Unknown', source_refs: [] }; },
  async observation(request) { return { project_identity: identity, binding, route: request.route, outcome: 'Completed', observation_ref: ref('observation-2') }; },
  mutations: { 'mutation.install': async request => ({ project_identity: identity, binding, route: request.route,
    outcome: 'Completed', journal_ref: ref('journal-1'), terminal_ref: ref('terminal-1'),
    stage: { stage_id: 'install.stage', remaining_ms: 100 } }) }
});
const mutationResult = await mutationExecute({ ...inputBase,
  request: work('mutation.install', { candidate_ref: ref('candidate'), preflight_ref: ref('preflight') }, 'mutation') });
assert.equal(mutationResult.outcome, 'Completed');
assert.equal(JSON.parse(mutationResult.result_json).route, 'mutation.install');
assert.rejects(() => mutationExecute({ ...inputBase, deadline: inputBase.deadline - 1,
  request: work('mutation.install', { candidate_ref: ref('candidate'), preflight_ref: ref('preflight') }, 'mutation') }), /Original deadline/);

let submitted = 0;
const bridge = createBusinessSessionBridge({
  workAdmission: { async attach() { return { status: 'Attached', session: {
    async submit() { submitted++; return { status: 'Accepted', operation: {
      description: () => ({ operation_id: 'operation-bridge' }),
      wait: async () => ({ status: 'Completed', operation_id: 'operation-bridge' }),
      cancel: () => ({ status: 'Cancelled' })
    } }; },
    heartbeat: async () => ({ status: 'Completed' }), detach: () => {} }
  }; } },
  sessionRequest: () => ({ role: 'MCP' }), credential: { opaque: true }, maxMemberships: 1
});
assert.equal((await bridge.open()).status, 'Attached');
const accepted = await bridge.submit({ key: 'input' });
assert.equal(accepted.operation_id, 'operation-bridge');
assert.equal((await bridge.wait(accepted.membership_id)).status, 'Completed');
assert.equal(bridge.resources.memberships, 0);
assert.equal(submitted, 1);
assert.equal((await bridge.wait(accepted.membership_id)).reason, 'BINDING_CONFLICT');
assert.equal(bridge.close().status, 'Closed');

console.log('PASS business adapter route, typed receipt, alias rejection and mutation closure');
