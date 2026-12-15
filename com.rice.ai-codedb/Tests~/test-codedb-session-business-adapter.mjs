import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonical, hashBytes } from '../Tools~/codedb-session-contract.mjs';
import { createBusinessExecuteAdapter, createBusinessSessionBridge, decodeBusinessRequest } from '../Tools~/codedb-session-business-adapter.mjs';

// Explicit synthetic policy, not product defaults or measurements.
const policy = Object.freeze({ maxQueryBytes: 32, maxGlobBytes: 64, maxPathBytes: 64, maxLanguageBytes: 16,
  maxQueryResults: 4, maxContextSections: 2, maxReadLines: 3, maxTextResultBytes: 256, maxSourceRefs: 2, maxResultBytes: 1024 });
const binding = { owner_epoch: 'b'.repeat(32) }, identity = 'sha256:' + 'c'.repeat(64), principal = { user: 'fixture' };
const ref = n => ({ relative_path: 'contracts/' + n + '.json', revision: 1, sha256: 'a'.repeat(64) });
const search = { query: 'needle', path_glob: null, limit: 1, language: null, regex: false };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function work(route = 'query.find', payload = search) {
  const payload_json = canonical(payload);
  return { kind: route.split('.')[0], operation_key: 'key', route, scope: 'project',
    payload_json, payload_sha256: hashBytes(Buffer.from(payload_json)), expected_snapshot_revision: 1, deadline: 999999 };
}
function input(request = work(), changes = {}) {
  return { project_identity: identity, binding, operation_id: 'operation-1', challenge: {}, principal, scope: request.scope,
    request, deadline: request.deadline, stages: { begin() { throw new Error('stage must stay unavailable'); } },
    ...(request.kind === 'query' && request.route !== 'query.find' ? { deadline_proof: {
      clock_contract: 'qpc-ticks-v1', domain_id: 'a'.repeat(32), frequency: '1000', deadline_ticks: '1000000' } } : {}), ...changes };
}
function receipt(r, changes = {}) {
  return { project_identity: r.project_identity, binding: r.binding, operation_id: r.operation_id,
    challenge: r.challenge, route: r.route, outcome: 'Completed',
    ...(r.route.startsWith('query.') ? { text: 'hit', completeness: 'Unknown', source_refs: [] } : { observation_ref: ref('observation') }), ...changes };
}
function adapter(owners = {}, p = policy) {
  return createBusinessExecuteAdapter({ policy: p, query: async r => receipt(r), observation: async r => receipt(r), ...owners });
}
function operation() {
  return { cancelled: 0, description: () => ({ operation_id: 'op' }),
    wait: async () => ({ status: 'Completed', operation_id: 'op' }),
    cancel() { this.cancelled++; return { status: 'Cancelled' }; } };
}
function fixture({ attach, submit, cap = 1 } = {}) {
  const state = { attaches: 0, submits: 0, detaches: 0 };
  const session = { submit: request => { state.submits++; return submit ? submit(request) : { status: 'Accepted', operation: operation() }; },
    heartbeat: async () => ({ status: 'Completed' }), detach() { state.detaches++; } };
  const bridge = createBusinessSessionBridge({ workAdmission: { attach() { state.attaches++; return attach ? attach(session) : { status: 'Attached', session }; } },
    sessionRequest: () => ({ role: 'MCP' }), credential: {}, maxMemberships: cap });
  return { bridge, state, session };
}

test('query and observation receipts preserve exact operation challenge and typed data', async () => {
  for (const request of [...['find', 'search', 'text_search', 'context'].map(name => work('query.' + name)),
    work('query.read', { path: 'Assets/code.cs', start_line: 1, end_line: 1, language: null }),
    work('observation.integration', { target_ref: ref('target'), input_revision: 1 })]) {
    const i = input(request), result = await adapter()(i);
    assert.equal(result.outcome, 'Completed'); assert.equal(result.challenge, i.challenge);
    assert.equal(result.operation_id, i.operation_id); assert.equal(result.journal_ref, null);
  }
});
test('mutation is rejected before callbacks or stage permits; old mutation configuration is rejected', async () => {
  let calls = 0; const execute = adapter({ query: async () => { calls++; }, observation: async () => { calls++; } });
  for (const route of ['mutation.install', 'mutation.repair', 'mutation.upgrade', 'mutation.uninstall']) {
    await assert.rejects(execute(input(work(route, {}))), e => e.code === 'CAPABILITY_UNAVAILABLE');
  }
  assert.equal(calls, 0);
  assert.throws(() => adapter({ mutations: { 'mutation.install': () => { calls++; } } }), TypeError);
});
test('stale operation receipt and stale challenge are rejected for query and observation', async () => {
  for (const request of [work(), work('observation.integration', { target_ref: ref('target'), input_revision: 1 })]) {
    for (const changed of [{ operation_id: 'another-operation' }, { challenge: {} }, { binding: { owner_epoch: 'd'.repeat(32) } }]) {
      const owner = async r => receipt(r, changed);
      await assert.rejects(adapter({ query: owner, observation: owner })(input(request)), e => e.code === 'BINDING_CONFLICT');
    }
  }
});
test('one retained query receipt cannot be relabelled for another operation', async () => {
  let old; const execute = adapter({ query: async r => old ??= receipt(r) });
  await execute(input());
  await assert.rejects(execute(input(work('query.find', { ...search, query: 'other' }), { operation_id: 'op-2' })),
    e => e.code === 'BINDING_CONFLICT');
});
test('identity captured before owner invocation cannot be changed by mutating owner arguments', async () => {
  const execute = adapter({ query: async r => { r.operation_id = 'changed'; r.binding.owner_epoch = 'd'.repeat(32); return receipt(r); } });
  await assert.rejects(execute(input()), e => e.code === 'BINDING_CONFLICT');
});
test('parallel open shares exactly one attach and close detaches once', async () => {
  const gate = deferred(), c = fixture({ attach: () => gate.promise });
  const a = c.bridge.open(), b = c.bridge.open(); await Promise.resolve();
  assert.equal(c.state.attaches, 1); gate.resolve({ status: 'Attached', session: c.session });
  assert.equal((await a).status, 'Attached'); assert.equal((await b).status, 'Attached');
  c.bridge.close(); c.bridge.close(); assert.equal(c.state.detaches, 1);
});
test('close during attach detaches late session and never restores attached state', async () => {
  const gate = deferred(), c = fixture({ attach: () => gate.promise });
  const pending = c.bridge.open(); await Promise.resolve(); c.bridge.close();
  gate.resolve({ status: 'Attached', session: c.session });
  assert.equal((await pending).status, 'Closed'); assert.equal(c.state.detaches, 1);
  assert.equal(c.bridge.resources.attached, false); assert.equal((await c.bridge.open()).status, 'Closed');
});
test('membership capacity reserves before both synchronous and delayed submit completion', async () => {
  for (const delayed of [false, true]) {
    const gate = deferred(), c = fixture({ submit: delayed ? () => gate.promise : undefined });
    await c.bridge.open(); const a = c.bridge.submit(work()), b = c.bridge.submit(work());
    if (delayed) gate.resolve({ status: 'Accepted', operation: operation() });
    assert.equal((await a).status, 'Accepted'); assert.equal((await b).status, 'Busy');
    assert.equal(c.state.submits, 1); assert.equal(c.bridge.resources.memberships, 1);
    assert.equal(c.bridge.resources.pendingSubmissions, 0); c.bridge.close();
  }
});
test('closing pending submit cancels late handle and retains reservation until settlement', async () => {
  const gate = deferred(), op = operation(), c = fixture({ submit: () => gate.promise });
  await c.bridge.open(); const pending = c.bridge.submit(work()); c.bridge.close();
  assert.equal(c.bridge.resources.pendingSubmissions, 1);
  gate.resolve({ status: 'Accepted', operation: op });
  assert.equal((await pending).status, 'Closed'); assert.equal(op.cancelled, 1);
  assert.equal(c.bridge.resources.memberships, 0); assert.equal(c.bridge.resources.pendingSubmissions, 0);
});

test('closing pending wait returns Closed when the owner finishes later', async () => {
  const gate = deferred(), op = operation(); op.wait = () => gate.promise;
  const c = fixture({ submit: () => ({ status: 'Accepted', operation: op }) });
  await c.bridge.open(); const member = await c.bridge.submit(work());
  const pending = c.bridge.wait(member.membership_id); c.bridge.close();
  gate.resolve({ status: 'Completed' });
  assert.equal((await pending).status, 'Closed'); assert.equal(c.state.detaches, 1);
  assert.equal(c.bridge.resources.memberships, 0);
});
test('submit rejection frees pending reservation; cancel and terminal waits free handles without cross-session access', async () => {
  let first = true;
  const c = fixture({ submit: () => { if (first) { first = false; throw new Error('owner failure'); } return { status: 'Accepted', operation: operation() }; } });
  const other = fixture(); await c.bridge.open(); await other.bridge.open();
  await assert.rejects(c.bridge.submit(work()), /owner failure/); assert.equal(c.bridge.resources.pendingSubmissions, 0);
  let a = await c.bridge.submit(work());
  assert.equal((await other.bridge.wait(a.membership_id)).status, 'Rejected');
  assert.equal(c.bridge.cancel(a.membership_id).status, 'Cancelled'); assert.equal(c.bridge.resources.memberships, 0);
  a = await c.bridge.submit(work()); assert.equal((await c.bridge.wait(a.membership_id)).status, 'Completed');
  assert.equal(c.bridge.resources.memberships, 0); c.bridge.close(); other.bridge.close();
});
test('read and glob reject absolute traversal UNC drive NUL and noncanonical separators', () => {
  for (const p of ['../outside.cs', 'Assets/../file.cs', 'C:/file.cs', '//server/share/file.cs', '/file.cs', '\\\\server\\file.cs', 'Assets\\file.cs', 'Assets/./file.cs', 'Assets/fi\0le.cs']) {
    const path = p;
    assert.throws(() => decodeBusinessRequest(work('query.read', { path, start_line: 1, end_line: 1, language: null }), policy));
    assert.throws(() => decodeBusinessRequest(work('query.find', { ...search, path_glob: path }), policy));
  }
  decodeBusinessRequest(work('query.find', { ...search, path_glob: 'Assets/**/*.cs' }), policy);
  decodeBusinessRequest(work('query.read', { path: 'Assets/code.cs', start_line: 1, end_line: 3, language: 'C#' }), policy);
});
test('all policy fields and membership capacity are explicit, finite and immutable at construction', async () => {
  for (const key of Object.keys(policy)) {
    const incomplete = { ...policy }; delete incomplete[key]; assert.throws(() => adapter({}, incomplete), TypeError);
    for (const invalid of [0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])
      assert.throws(() => adapter({}, { ...policy, [key]: invalid }), TypeError);
  }
  assert.throws(() => adapter({}, { ...policy, extra: 1 }), TypeError);
  assert.throws(() => adapter({}, { ...policy, maxResultBytes: 65537 }), TypeError);
  assert.throws(() => adapter({}, { ...policy, maxTextResultBytes: policy.maxResultBytes + 1 }), TypeError);
  assert.throws(() => adapter({}, { ...policy, maxContextSections: policy.maxQueryResults + 1 }), TypeError);
  assert.throws(() => createBusinessSessionBridge({ workAdmission: { attach() {} }, sessionRequest() {} }), TypeError);
  const mutable = { ...policy }, execute = adapter({}, mutable); mutable.maxQueryBytes = 1;
  assert.equal((await execute(input())).outcome, 'Completed');
});
test('explicit query/glob/path/language/result/line/context limits enforce N and N+1', async () => {
  const decode = (r, p = policy) => decodeBusinessRequest(r, p);
  decode(work('query.find', { ...search, query: 'x'.repeat(policy.maxQueryBytes), limit: policy.maxQueryResults }));
  assert.throws(() => decode(work('query.find', { ...search, query: 'x'.repeat(policy.maxQueryBytes + 1) })));
  decode(work('query.find', { ...search, query: '界'.repeat(10) + 'ab' }));
  assert.throws(() => decode(work('query.find', { ...search, query: '界'.repeat(10) + 'abc' })));
  for (const [field, key] of [['path_glob', 'maxGlobBytes'], ['language', 'maxLanguageBytes']]) {
    decode(work('query.find', { ...search, [field]: 'a'.repeat(policy[key]) }));
    assert.throws(() => decode(work('query.find', { ...search, [field]: 'a'.repeat(policy[key] + 1) })));
  }
  decode(work('query.read', { path: 'a'.repeat(policy.maxPathBytes), start_line: 1, end_line: policy.maxReadLines, language: null }));
  assert.throws(() => decode(work('query.read', { path: 'a'.repeat(policy.maxPathBytes + 1), start_line: 1, end_line: 1, language: null })));
  assert.throws(() => decode(work('query.read', { path: 'a', start_line: 1, end_line: policy.maxReadLines + 1, language: null })));
  assert.throws(() => decode(work('query.find', { ...search, language: '中文' })));
  decode(work('query.context', { ...search, limit: policy.maxContextSections }));
  assert.throws(() => decode(work('query.context', { ...search, limit: policy.maxContextSections + 1 })));
  assert.throws(() => decode(work('query.find', { ...search, limit: policy.maxQueryResults + 1 })));
  const owner = changes => async r => receipt(r, changes);
  await adapter({ query: owner({ text: 'x'.repeat(policy.maxTextResultBytes), source_refs: [ref('a'), ref('b')] }) })(input());
  await assert.rejects(adapter({ query: owner({ text: 'x'.repeat(policy.maxTextResultBytes + 1) }) })(input()));
  await assert.rejects(adapter({ query: owner({ source_refs: [ref('a'), ref('b'), ref('c')] }) })(input()));
});
test('encoded total result budget includes JSON escaping and metadata', async () => {
  const result = { route: 'query.find', text: '"'.repeat(16), completeness: 'Unknown', source_refs: [] };
  const size = Buffer.byteLength(canonical(result));
  const owner = async r => receipt(r, { text: result.text });
  await adapter({ query: owner }, { ...policy, maxTextResultBytes: 16, maxResultBytes: size })(input());
  await assert.rejects(adapter({ query: owner }, { ...policy, maxTextResultBytes: 16, maxResultBytes: size - 1 })(input()),
    e => e.code === 'RESPONSE_TOO_LARGE');
});
test('aliases and changed original deadline still reject; owner receives no stage capability', async () => {
  assert.throws(() => decodeBusinessRequest(work('query.references'), policy));
  assert.throws(() => decodeBusinessRequest(work('query.find', { ...search, pattern: 'alias' }), policy));
  await assert.rejects(adapter()(input(work(), { deadline: 999998 })), e => e.code === 'STALE_OPERATION');
  await adapter({ query: async r => { assert.equal('stages' in r, false); return receipt(r); } })(input());
});

test('authorized scope is bound to request and copied shared execution principal reaches owner without stages', async () => {
  let calls = 0;
  const execute = adapter({ query: async r => {
    calls++; assert.equal(r.scope, 'project'); assert.deepEqual(r.principal, { sharing_key: 'scope.read' });
    assert(r.signal instanceof AbortSignal); assert.equal('stages' in r, false);
    r.principal.sharing_key = 'changed'; return receipt(r);
  } });
  const i = input(work(), { principal: { sharing_key: 'scope.read' } });
  await execute(i); assert.equal(i.principal.sharing_key, 'scope.read');
  await assert.rejects(execute(input(work(), { scope: 'outside' })), e => e.code === 'BINDING_CONFLICT');
  assert.equal(calls, 1);
});
