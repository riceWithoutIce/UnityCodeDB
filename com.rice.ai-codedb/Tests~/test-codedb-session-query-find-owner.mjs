import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionAuthority } from '../Tools~/codedb-session-authority.mjs';
import { createProviderPort } from '../Tools~/codedb-session-provider-port.mjs';
import { createQueryFindComposition } from '../Tools~/codedb-session-query-find-owner.mjs';
import { canonical, hashBytes } from '../Tools~/codedb-session-contract.mjs';

const identity = 'sha256:' + 'a'.repeat(64), binding = { owner_epoch: 'b'.repeat(32) };
const policy = { maxQueryBytes: 32, maxGlobBytes: 64, maxPathBytes: 64, maxLanguageBytes: 16,
  maxQueryResults: 4, maxContextSections: 2, maxReadLines: 3, maxTextResultBytes: 256, maxSourceRefs: 2, maxResultBytes: 1024 };
const capabilities = { maxLimit: 4, languages: ['C#'], pathGlob: false, regex: false, terminalResponseIsSettlement: true };
function input(payload = {}, changes = {}) {
  const payload_json = canonical({ query: 'q', path_glob: null, limit: 1, language: null, regex: false, ...payload });
  const deadline = performance.now() + 2000;
  return { project_identity: identity, binding, operation_id: 'op', challenge: {}, principal: { sharing_key: 'project.read' },
    scope: 'project', request: { kind: 'query', operation_key: 'key', route: 'query.find', scope: 'project', deadline,
      payload_json, payload_sha256: hashBytes(Buffer.from(payload_json)), expected_snapshot_revision: 1 },
    deadline, stages: { begin() { throw Error('No mutation'); } }, ...changes };
}
function fixture(caps = {}, observation) {
  const authority = Object.create(SessionAuthority.prototype);
  Object.defineProperties(authority, { location: { value: { project_identity: identity } }, binding: { value: binding } });
  const messages = []; let events;
  const provider = { prepare: message => Object.freeze({ message }),
    subscribe: e => { events = e; }, send: prepared => { messages.push(JSON.parse(prepared.message)); } };
  const port = createProviderPort({ authority, provider, policy: { maxPending: 1, maxRequestBytes: 1024, maxResponseBytes: 1024, maxPendingBytes: 2048 } });
  const options = { authority, providerPort: port, policy, capabilities: { ...capabilities, ...caps }, scope: 'project',
    ...(observation === undefined ? {} : { observation }) };
  const composition = createQueryFindComposition(options);
  return { authority, port, options, composition, messages, get events() { return events; },
    terminal(text = 'hit', outcome = 'Completed') { events.terminal({ request_id: messages.at(-1).request_id, outcome, text }); } };
}

test('trusted observation callback shares business composition without Provider dispatch and closes with host', async () => {
  let calls = 0;
  const ref = { relative_path: 'contracts/result.json', revision: 1, sha256: 'd'.repeat(64) };
  const c = fixture({}, async request => {
    calls++;
    assert.equal(request.route, 'observation.integration');
    return { project_identity: request.project_identity, binding: request.binding, operation_id: request.operation_id,
      challenge: request.challenge, route: request.route, outcome: 'Completed', observation_ref: ref };
  });
  const request = input(), payload_json = canonical({ target_ref: ref, input_revision: 1 });
  request.request = { ...request.request, kind: 'observation', route: 'observation.integration', payload_json,
    payload_sha256: hashBytes(Buffer.from(payload_json)) };
  const result = await c.composition.execute(request);
  assert.equal(result.outcome, 'Completed'); assert.equal(calls, 1); assert.equal(c.messages.length, 0);
  assert.deepEqual(JSON.parse(result.result_json), { observation_ref: ref });
  c.composition.close();
  await assert.rejects(c.composition.execute(request), { code: 'CAPABILITY_UNAVAILABLE' }); assert.equal(calls, 1);
});

test('absent observation callback stays unavailable and invalid callback fails before Provider subscription', async () => {
  assert.throws(() => fixture({}, {}), /callback required/);
  const c = fixture(), request = input(), target_ref = { relative_path: 'contracts/target.json', revision: 1, sha256: 'd'.repeat(64) };
  const payload_json = canonical({ target_ref, input_revision: 1 });
  request.request = { ...request.request, kind: 'observation', route: 'observation.integration', payload_json,
    payload_sha256: hashBytes(Buffer.from(payload_json)) };
  await assert.rejects(c.composition.execute(request), { code: 'CAPABILITY_UNAVAILABLE' });
  assert.equal(c.messages.length, 0); c.composition.close();
});

test('one composition per authority, constructor claims survive close, no top-level IO', () => {
  const c = fixture(); assert.throws(() => createQueryFindComposition(c.options));
  c.composition.close(); assert.throws(() => createQueryFindComposition(c.options)); assert.equal(c.messages.length, 0);
});

test('exact callback produces correlated typed Unknown result; real freshness is never invented', async () => {
  const c = fixture(), request = input({ language: 'C#', limit: 4 }), result = c.composition.execute(request);
  assert.equal(c.messages.length, 1); assert.deepEqual(c.messages[0].arguments, JSON.parse(request.request.payload_json));
  c.terminal(); const r = await result; assert.equal(r.challenge, request.challenge); assert.equal(r.operation_id, 'op');
  assert.deepEqual(JSON.parse(r.result_json), { route: 'query.find', text: 'hit', completeness: 'Unknown', source_refs: [] });
  c.composition.close(); await c.composition.quiesced; assert.equal(c.port.resources.processExited, false);
});

test('unsupported regex language glob route and scope reject with zero provider calls', async () => {
  const c = fixture();
  for (const payload of [{ regex: true }, { language: 'HLSL' }, { path_glob: 'Assets/*.cs' }, { limit: 5 }, { path_glob: '../outside.cs' }])
    await assert.rejects(c.composition.execute(input(payload)));
  await assert.rejects(c.composition.execute(input({}, { scope: 'another' })), e => e.code === 'BINDING_CONFLICT');
  const route = input(); route.request.route = 'query.search';
  await assert.rejects(c.composition.execute(route), e => e.code === 'CAPABILITY_UNAVAILABLE');
  assert.equal(c.messages.length, 0); c.composition.close();
});

test('wrong project binding and caller principal cannot replace shared execution scope', async () => {
  const c = fixture();
  for (const changes of [{ project_identity: 'wrong' }, { binding: { owner_epoch: 'wrong' } }, { principal: { caller: 'first' } }])
    await assert.rejects(c.composition.execute(input({}, changes)), e => e.code === 'BINDING_CONFLICT');
  assert.equal(c.messages.length, 0); c.composition.close();
});

test('owner holds execute past deadline and close until real terminal then discards late output', async () => {
  const c = fixture(), request = input(); request.deadline = request.request.deadline = performance.now() + 20;
  let settled = false;
  const result = c.composition.execute(request); const observed = assert.rejects(result, e => e.code === 'STALE_OPERATION').then(() => { settled = true; });
  await delay(40); assert.equal(settled, false); assert.equal(c.port.resources.pending, 1);
  c.composition.close(); c.terminal(); await observed; await c.composition.quiesced;
  assert.equal(c.port.resources.retainedBytes, 0);
});

test('provider failure remains Failed; process exit settles outstanding execute without success', async () => {
  const c = fixture(), failed = c.composition.execute(input()); c.terminal('tool error', 'Failed');
  assert.equal((await failed).outcome, 'Failed');
  const exited = c.composition.execute(input()); const observed = assert.rejects(exited, e => e.code === 'STALE_OPERATION');
  c.events.communicationLost(); assert.equal(c.port.resources.pending, 1);
  c.events.processExited({ code: 1, signal: null }); await observed; c.composition.close();
  await c.composition.processExited;
});

test('no implicit settlement guarantee and capabilities copied before caller mutation', async () => {
  assert.throws(() => fixture({ terminalResponseIsSettlement: false }));
  const c = fixture(); c.options.capabilities.languages.push('HLSL'); c.options.capabilities.regex = true;
  await assert.rejects(c.composition.execute(input({ language: 'HLSL' })), e => e.code === 'CAPABILITY_UNAVAILABLE');
  await assert.rejects(c.composition.execute(input({ regex: true })), e => e.code === 'CAPABILITY_UNAVAILABLE');
  assert.equal(c.messages.length, 0); c.composition.close();
});
