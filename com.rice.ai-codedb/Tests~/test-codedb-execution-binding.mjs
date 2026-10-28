// Contract-isolated execution binding through the original Coordinator/native/
// worker/builder entry points. This does not run Unity or a machine Provider.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateCodedbExecutionBinding, createActivatedCodedbExecutionBinding } from '../Payload~/AIWork/codedb/shared/codedb-execution-binding.mjs';
import { querySnapshot } from '../Tools~/codedb-text-adapter-snapshot.mjs';

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.dirname(pkg), manifest = JSON.parse(fs.readFileSync(path.join(pkg, 'Payload~/payload-manifest.json')));
const source = path.join(pkg, 'Payload~/Generations', manifest.generation_id);
const canonical = path.join(pkg, 'Payload~/AIWork/codedb');
const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const q = text => "'" + text.replaceAll("'", "''") + "'";
const encoded = document => Buffer.from(JSON.stringify(document), 'utf8').toString('base64');
const root = path.join(repo, '.artifacts/e', crypto.randomBytes(3).toString('hex'));
const write = (file, bytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); };
const json = (file, value) => write(file, JSON.stringify(value, null, 2) + '\n');
const reports = [];
const managerDirectOnly = process.argv.includes('--manager-direct-only');
let childEnv, runtime, project, generation, instance, binding, generationDocument, ownedStarted = false;
function receipt(name, detail = {}) { reports.push({ name, result: 'PASS', ...detail }); }
function launch(executable, args, options = {}) {
  const child = spawn(executable, args, { cwd: project ?? root, env: childEnv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...options });
  const timer = managerDirectOnly ? setTimeout(() => child.kill(), 60000) : null;
  let stdout = '', stderr = '';
  child.stdout.on('data', value => { stdout += value; }); child.stderr.on('data', value => { stderr += value; });
  const done = new Promise((resolve, reject) => {
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr, pid: child.pid }); });
  });
  return { child, done };
}
async function execute(executable, args, options) {
  const result = await launch(executable, args, options).done;
  assert.equal(result.code, 0, JSON.stringify(result)); return result;
}
async function power(text) {
  return execute(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from("[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $ErrorActionPreference='Stop'; " + text, 'utf16le').toString('base64')]);
}
function inventory(directory) {
  return fs.existsSync(directory) ? fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    assert.equal(entry.isSymbolicLink(), false);
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? inventory(file) : [[path.relative(directory, file), hash(fs.readFileSync(file))]];
  }).sort(([left], [right]) => left.localeCompare(right)) : [];
}
function waitState(predicate, milliseconds = 25000) {
  const file = path.join(runtime, 'coordinator-state.json');
  let watcher;
  return new Promise((resolve, reject) => {
    const finish = (error, value) => { clearTimeout(timer); watcher?.close(); error ? reject(error) : resolve(value); };
    const inspect = () => {
      try { const value = JSON.parse(fs.readFileSync(file)); if (predicate(value)) finish(null, value); }
      catch { /* Atomic publisher may not have installed its first state yet. */ }
    };
    const timer = setTimeout(() => finish(new Error('Bounded Coordinator state observation expired.')), milliseconds);
    watcher = fs.watch(runtime, inspect); inspect();
  });
}
async function stop() {
  const result = await execute(process.execPath, [path.join(generation, 'coordinator/codedb-watch-coordinator.mjs'), 'stop', '--root', project, '--runtime', runtime, '--expected-lifecycle-id', binding.lifecycle_id]);
  ownedStarted = false; return result;
}
async function setup() {
  assert.equal(process.platform, 'win32');
  fs.mkdirSync(root, { recursive: true });
  project = path.join(root, 'p'); generation = path.join(project, 'AIWork/.runtime/codedb/host/generations', manifest.generation_id);
  const id = crypto.randomUUID().replaceAll('-', ''); instance = path.join(project, 'AIWork/.runtime/codedb/instances', id);
  runtime = path.join(instance, 'watch/coordinator');
  const maximumPublicationPath = path.join(instance, 'adapter/text-index/tmp', 'build-4294967295-' + 'a'.repeat(32), 'manifest.json.previous');
  assert.ok(maximumPublicationPath.length < 260, 'Fixture publication path exceeds the Windows PS5 path budget: ' + maximumPublicationPath);
  const temporary = path.join(root, 'tmp'); fs.mkdirSync(temporary);
  childEnv = { ...process.env, TEMP: temporary, TMP: temporary, RICE_CODEDB_UNITY_ROOT: path.join(root, 'foreign-project'), RICE_CODEDB_INSTANCE_ROOT: path.join(project, 'AIWork/.runtime/codedb/instances', 'f'.repeat(32)) };
  fs.cpSync(source, generation, { recursive: true });
  for (const marker of ['Assets', 'Packages', 'ProjectSettings']) fs.mkdirSync(path.join(project, marker), { recursive: true });
  write(path.join(project, 'Packages/manifest.json'), '{}\n'); write(path.join(project, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 2022.3.62f3\n');
  for (const directory of ['config', 'index', 'adapter', 'logs', 'tmp', 'leases', 'watch/coordinator']) fs.mkdirSync(path.join(instance, directory), { recursive: true });
  const projection = path.join(root, 'project-source.ps1');
  write(projection, `$t=$null;$e=$null;$a=[Management.Automation.Language.Parser]::ParseFile(${q(path.join(pkg, 'Tests~/test-codedb-package-release-closure.ps1'))},[ref]$t,[ref]$e); if($e.Count){throw ($e|Out-String)}; foreach($d in $a.EndBlock.Statements){if($d -is [Management.Automation.Language.FunctionDefinitionAst]){. ([scriptblock]::Create($d.Extent.Text))}}\n` +
    `foreach($s in Get-ChildItem ${q(path.join(generation, 'scripts'))} -Filter '*.ps1' -File){if($s.Name -ceq 'run-codedb-project-text-adapter-worker.ps1'){Copy-Item -LiteralPath (Join-Path ${q(canonical)} ('scripts/'+$s.Name)) -Destination $s.FullName}else{$x=ConvertTo-ExecutionBindingScriptProjection ([IO.File]::ReadAllText($s.FullName)) $s.Name ${q(canonical)};[IO.File]::WriteAllText($s.FullName,$x,[Text.UTF8Encoding]::new($false))}}\n` +
    `$p=${q(path.join(generation, 'coordinator/codedb-watch-coordinator.mjs'))};[IO.File]::WriteAllText($p,(ConvertTo-ExecutionBindingCoordinatorProjection ([IO.File]::ReadAllText($p))),[Text.UTF8Encoding]::new($false));\n` +
    `$p=${q(path.join(generation, 'wrapper/codedb-project-instance-worker.mjs'))};[IO.File]::WriteAllText($p,(ConvertTo-ExecutionBindingWorkerProjection ([IO.File]::ReadAllText($p))),[Text.UTF8Encoding]::new($false));`);
  await power(`& ${q(projection)}`);
  for (const name of ['codedb-execution-binding.mjs', 'codedb-execution-binding.ps1', 'codedb-execution-binding-contract.json']) fs.copyFileSync(path.join(canonical, 'shared', name), path.join(generation, 'shared', name));
  generationDocument = JSON.parse(fs.readFileSync(path.join(generation, 'generation-manifest.json')));
  generationDocument.files = [];
  const collect = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name); return entry.isDirectory() ? collect(file) : [file];
  });
  for (const file of collect(generation).sort()) if (path.basename(file) !== 'generation-manifest.json') generationDocument.files.push({ path: path.relative(generation, file).replaceAll('\\', '/'), sha256: hash(fs.readFileSync(file)) });
  json(path.join(generation, 'generation-manifest.json'), generationDocument);
  const identity = 'sha256:' + hash(Buffer.from(project.replaceAll('\\', '/').toLowerCase()));
  const relative = path.relative(project, instance).replaceAll('\\', '/');
  const now = new Date().toISOString(), action = crypto.randomUUID().replaceAll('-', ''), operation = crypto.randomUUID().replaceAll('-', '');
  const owner = { schema_version: 1, managed_by: 'com.rice.ai-codedb', project_identity: identity, instance_id: id,
    instance_relative_path: relative, state: 'READY', package_version: manifest.package_version, payload_version: manifest.generation_id,
    payload_sequence: manifest.payload_sequence, generation_id: manifest.generation_id, generation_relative_path: path.relative(project, generation).replaceAll('\\', '/'),
    generation_manifest_sha256: hash(fs.readFileSync(path.join(generation, 'generation-manifest.json'))), worker_relative_path: 'wrapper/codedb-project-instance-worker.mjs',
    worker_sha256: hash(fs.readFileSync(path.join(generation, 'wrapper/codedb-project-instance-worker.mjs'))), bootstrap_protocol: 1,
    created_at_utc: now, verified_at_utc: now, originating_action: { action: 'INSTALL', action_id: action, operation_id: operation } };
  json(path.join(instance, 'instance.json'), owner);
  binding = { schema_version: 1, kind: 'candidate', project_root: project, project_identity: identity, instance_root: instance,
    instance_id: id, generation_id: manifest.generation_id, generation_manifest_sha256: owner.generation_manifest_sha256,
    runtime_contract_sha256: hash(fs.readFileSync(path.join(pkg, 'Payload~/payload-manifest.json'))), control_contract: manifest.control_contract,
    lifecycle_id: 'execution-binding-fixture', action_id: action, operation_id: operation, activation_epoch: null };
  const sourceFiles = [fileURLToPath(import.meta.url), path.join(pkg, 'Tests~/test-codedb-package-release-closure.ps1'), ...collect(canonical).filter(file => /execution-binding|codedb-project-common|run-codedb-project-text-adapter-worker|codedb-watch-coordinator|codedb-project-wrapper/.test(file))];
  json(path.join(root, 'input.json'), { evidence: 'CONTRACT_ISOLATED', authority: 'fixture projection of current canonical source over immutable prior generation; not a new Package generation',
    roots: { receipt: root, project, instance, generation, TEMP: temporary, TMP: temporary }, network: 'none',
    controlled_dependencies: ['synthetic Provider protocol endpoint', 'Editor demand bound to this controller PID/start time'],
    node: { path: process.execPath, version: process.version, sha256: hash(fs.readFileSync(process.execPath)) },
    powershell: { path: ps, sha256: hash(fs.readFileSync(ps)) }, native_sha256: hash(fs.readFileSync(path.join(generation, 'native/win-x64/codedb-daemon-launch.exe'))),
    source_hashes: Object.fromEntries(sourceFiles.map(file => [path.relative(pkg, file), hash(fs.readFileSync(file))])) });
  write(path.join(instance, 'config/codedb-mcp.watch.toml'), '# Synthetic protocol-only fixture config\n');
  write(path.join(project, 'Assets/probe.hlsl'), '// BOUND_MARKER_B\n');
  return owner;
}
async function contractCases(owner) {
  assert.equal(validateCodedbExecutionBinding(encoded(binding), { generationRoot: generation }).instance_root, instance);
  receipt('candidate-without-selection-and-with-original-operation');
  for (const [name, update] of [['candidate-fake-epoch', { activation_epoch: 'a'.repeat(32) }], ['foreign-instance', { instance_root: childEnv.RICE_CODEDB_INSTANCE_ROOT }],
    ['wrong-action', { action_id: 'b'.repeat(32) }], ['missing-operation', { operation_id: null }], ['wrong-contract', { generation_manifest_sha256: 'c'.repeat(64) }],
    ['valid-contract-from-another-generation-rejected', { control_contract: { id: 'foreign-control', version: 2, schema_version: 1,
      sha256: hash(Buffer.from(['com.rice.ai-codedb', 'control-contract', 'foreign-control', '2', '1'].join('\n'))) } }]]) {
    assert.throws(() => validateCodedbExecutionBinding(encoded({ ...binding, ...update }), { generationRoot: generation })); receipt(name);
  }
  const foreign = childEnv.RICE_CODEDB_INSTANCE_ROOT, legacy = path.join(project, 'AIWork/.runtime/codedb/codedb-p');
  write(path.join(foreign, 'sentinel'), 'FOREIGN'); write(path.join(legacy, 'sentinel'), 'LEGACY');
  const beforeForeign = inventory(foreign), beforeLegacy = inventory(legacy);
  const common = path.join(generation, 'scripts/codedb-project-common.ps1');
  await power(`. ${q(common)}; $c=Get-ProjectCodedbContext -ExecutionBinding '${encoded(binding)}'; if($c.ProviderRoot -cne ${q(instance)}){throw 'wrong output root'}; 'EXPLICIT_CONTEXT_IGNORES_FOREIGN_ENV'`);
  for (const name of ['build-codedb-project-text-adapter.ps1', 'run-codedb-project-text-adapter-worker.ps1']) {
    const script = path.join(generation, 'scripts', name);
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...(name.startsWith('run-') ? ['-BuilderPath', path.join(generation, 'scripts/build-codedb-project-text-adapter.ps1')] : [])];
    const result = await launch(ps, args).done; assert.notEqual(result.code, 0); assert.match(result.stderr, /execution binding is required/);
  }
  assert.equal(fs.existsSync(path.join(instance, 'adapter/text-index/index.jsonl')), false);
  const refused = await launch(process.execPath, [path.join(generation, 'coordinator/codedb-watch-coordinator.mjs'), 'daemon', '--root', project, '--runtime', runtime, '--provider', process.execPath, '--config', path.join(instance, 'config/codedb-mcp.watch.toml')]).done;
  assert.notEqual(refused.code, 0); assert.equal(fs.existsSync(path.join(runtime, 'coordinator-error.json')), false);
  receipt('missing-binding-refuses-before-builder-worker-or-daemon-output');
  await power(`& ${q(path.join(generation, 'scripts/build-codedb-project-text-adapter.ps1'))} -ExecutionBinding '${encoded(binding)}'`);
  assert.equal((await querySnapshot({ root: project, indexPath: path.join(instance, 'adapter/text-index/index.jsonl'), query: 'BOUND_MARKER_B', limit: 5 })).entries.length, 1);
  assert.deepEqual(inventory(foreign), beforeForeign); assert.deepEqual(inventory(legacy), beforeLegacy);
  receipt('actual-candidate-PS-builder-publishes-only-bound-output-with-foreign-env');
  const epoch = crypto.randomUUID().replaceAll('-', ''), instanceHash = hash(fs.readFileSync(path.join(instance, 'instance.json')));
  const current = { instance_id: binding.instance_id, generation_id: binding.generation_id, instance_manifest_sha256: instanceHash, generation_manifest_sha256: binding.generation_manifest_sha256, generation_disposition: 'CURRENT' };
  const selection = { schema_version: 1, managed_by: 'com.rice.ai-codedb', project_identity: binding.project_identity, instance_id: binding.instance_id,
    generation_id: binding.generation_id, instance_relative_path: owner.instance_relative_path, instance_manifest_sha256: instanceHash, activation_epoch: epoch, owner_identity_version: 2 };
  json(path.join(project, 'AIWork/.runtime/codedb/control/current-instance.json'), selection);
  json(path.join(project, 'AIWork/.runtime/codedb/control/contracts', binding.control_contract.id, `v${binding.control_contract.version}`, 'activation.json'),
    { schema_version: 1, managed_by: 'com.rice.ai-codedb', project_root: project, project_identity: binding.project_identity, control_contract: binding.control_contract,
      runtime_contract_sha256: binding.runtime_contract_sha256, activation_epoch: epoch, operation_id: binding.operation_id, publication_phase: 'COMMITTED', candidate: current, current, last_known_good: null, updated_at_utc: new Date().toISOString() });
  binding = { ...binding, kind: 'activated', activation_epoch: epoch };
  assert.equal(validateCodedbExecutionBinding(encoded(binding), { generationRoot: generation }).activation_epoch, epoch);
  await power(`. ${q(common)}; $c=Get-ProjectCodedbContext -ExecutionBinding '${encoded(binding)}'; if($c.BoundExecution.activation_epoch -cne '${epoch}'){throw 'wrong epoch'}`);
  const stable = createActivatedCodedbExecutionBinding({ projectRoot: project, projectIdentity: binding.project_identity, instanceRoot: instance,
    instanceId: binding.instance_id, generationId: binding.generation_id, generationRoot: generation, generationManifestSha256: binding.generation_manifest_sha256, activationEpoch: epoch }, binding.control_contract);
  assert.equal(validateCodedbExecutionBinding(stable, { generationRoot: generation }).lifecycle_id, 'mcp-wrapper');
  assert.throws(() => validateCodedbExecutionBinding(encoded({ ...binding, activation_epoch: '0'.repeat(32) }), { generationRoot: generation }));
  receipt('activated-and-stable-bootstrap-bind-committed-selection-and-reject-stale-epoch');
}
async function coordinator() {
  const ticks = (await power(`(Get-Process -Id ${process.pid}).StartTime.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture)`)).stdout.trim();
  const now = new Date().toISOString(), lifecycle = path.join(instance, 'watch/lifecycle');
  json(path.join(lifecycle, 'editor-leases/binding.json'), { schema_version: 1, managed_by: 'com.rice.ai-codedb', session_id: 'binding', editor_pid: process.pid, process_start_ticks: ticks,
    project_root: project, project_identity: binding.project_identity, created_at_utc: now, heartbeat_at_utc: now });
  json(path.join(lifecycle, 'desired-state.json'), { schema_version: 1, managed_by: 'com.rice.ai-codedb', desired_state: 'enabled', project_root: project, project_identity: binding.project_identity, updated_at_utc: now });
  const provider = path.join(root, 'provider.exe'), cs = path.join(root, 'provider.cs');
  write(cs, 'using System;using System.Web.Script.Serialization;using System.Collections.Generic;using System.Threading;public static class P{public static void Main(){var timer=new Timer(_=>Environment.Exit(90),null,90000,Timeout.Infinite);var j=new JavaScriptSerializer();string line;while((line=Console.ReadLine())!=null){var q=j.Deserialize<Dictionary<string,object>>(line);if(!q.ContainsKey("id"))continue;object r=q["method"].ToString()=="initialize"?(object)new{serverInfo=new{name="BINDING-SYNTHETIC"}}:new{tools=new[]{new{name="codedb_text_search"}}};Console.WriteLine(j.Serialize(new{jsonrpc="2.0",id=q["id"],result=r}));}timer.Dispose();}}');
  const compilerInput = await power(`$csc=Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'; Add-Type -AssemblyName System.Web.Extensions; @{compiler=$csc;framework_assembly=[System.Web.Script.Serialization.JavaScriptSerializer].Assembly.Location} | ConvertTo-Json -Compress`);
  const compilerPaths = JSON.parse(compilerInput.stdout.trim());
  json(path.join(root, 'compiler-input.json'), { ...compilerPaths, compiler_sha256: hash(fs.readFileSync(compilerPaths.compiler)), framework_assembly_sha256: hash(fs.readFileSync(compilerPaths.framework_assembly)) });
  const compilation = await power(`$csc=Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'; & $csc /nologo /target:exe /r:System.Web.Extensions.dll ${q('/out:' + provider)} ${q(cs)}; if($LASTEXITCODE){exit $LASTEXITCODE}; $csc`);
  json(path.join(root, 'provider-input.json'), { source: cs, source_sha256: hash(fs.readFileSync(cs)), compiler: compilation.stdout.trim(), executable: provider, executable_sha256: hash(fs.readFileSync(provider)), purpose: 'synthetic initialize/tools fixture only' });
  const foreignBefore = inventory(childEnv.RICE_CODEDB_INSTANCE_ROOT), legacy = path.join(project, 'AIWork/.runtime/codedb/codedb-p'), legacyBefore = inventory(legacy);
  write(path.join(project, 'Assets/probe.hlsl'), '// BOUND_MARKER_C\n');
  const waiting = waitState(state => state.provider_state === 'ready' && state.adapter_worker_state === 'ready' && state.adapter_build_count === 1);
  ownedStarted = true;
  const started = await execute(process.execPath, [path.join(generation, 'coordinator/codedb-watch-coordinator.mjs'), 'start', '--runtime', runtime, '--root', project,
    '--provider', provider, '--config', path.join(instance, 'config/codedb-mcp.watch.toml'), '--generation-id', binding.generation_id,
    '--lifecycle-id', binding.lifecycle_id, '--execution-binding', encoded(binding), '--adapter-builder', path.join(generation, 'scripts/build-codedb-project-text-adapter.ps1'),
    '--adapter-worker', path.join(generation, 'scripts/run-codedb-project-text-adapter-worker.ps1'), '--adapter-manifest', path.join(instance, 'adapter/text-index/manifest.json'), '--startup-timeout-ms', '25000']);
  json(path.join(root, 'start-receipt.json'), started);
  const state = await waiting;
  assert.equal(state.adapter_build_attempt_count, 1); assert.equal(state.adapter_last_error, null);
  assert.equal((await querySnapshot({ root: project, indexPath: path.join(instance, 'adapter/text-index/index.jsonl'), query: 'BOUND_MARKER_C', limit: 5 })).entries.length, 1);
  assert.deepEqual(inventory(childEnv.RICE_CODEDB_INSTANCE_ROOT), foreignBefore); assert.deepEqual(inventory(legacy), legacyBefore);
  await stop();
  receipt('original-Coordinator-start-native-daemon-PS-worker-builder-bound-publication', { startup: started, build_attempts: state.adapter_build_attempt_count, build_completions: state.adapter_build_count,
    processes: { coordinator: state.coordinator_pid, adapter_worker: state.adapter_worker_pid, provider: state.provider_pid }, cleanup: 'original CLI authenticated expected-lifecycle stop' });
}
async function managerDirect(owner) {
  const compileArg = process.argv.indexOf('--compile-root');
  assert.ok(compileArg >= 0 && process.argv[compileArg + 1], 'Compiled Editor input required');
  const compileRoot = path.resolve(process.argv[compileArg + 1]);
  const producerArg = process.argv.indexOf('--producer-powershell');
  assert.ok(producerArg >= 0 && path.isAbsolute(process.argv[producerArg + 1]), 'Explicit .NET-compatible producer PowerShell required');
  const producerPowerShell = process.argv[producerArg + 1];
  const compile = JSON.parse(fs.readFileSync(path.join(compileRoot, 'manifest.json')));
  for (const entry of [...compile.sources, ...compile.references, ...compile.tools])
    assert.equal(hash(fs.readFileSync(entry.path)), entry.sha256, 'Compiled input drift: ' + entry.path);
  assert.equal(JSON.parse(fs.readFileSync(path.join(compileRoot, 'result.json'))).status, 'PASS');
  const epoch = crypto.randomUUID().replaceAll('-', ''), instanceHash = hash(fs.readFileSync(path.join(instance, 'instance.json')));
  const current = { instance_id: binding.instance_id, generation_id: binding.generation_id, instance_manifest_sha256: instanceHash,
    generation_manifest_sha256: binding.generation_manifest_sha256, generation_disposition: 'CURRENT' };
  const selection = { schema_version: 1, managed_by: 'com.rice.ai-codedb', project_identity: binding.project_identity, instance_id: binding.instance_id,
    generation_id: binding.generation_id, instance_relative_path: owner.instance_relative_path, instance_manifest_sha256: instanceHash, activation_epoch: epoch, owner_identity_version: 2 };
  json(path.join(project, 'AIWork/.runtime/codedb/control/current-instance.json'), selection);
  json(path.join(project, 'AIWork/.runtime/codedb/control/contracts', binding.control_contract.id, `v${binding.control_contract.version}`, 'activation.json'),
    { schema_version: 1, managed_by: 'com.rice.ai-codedb', project_root: project, project_identity: binding.project_identity, control_contract: binding.control_contract,
      runtime_contract_sha256: binding.runtime_contract_sha256, activation_epoch: epoch, operation_id: binding.operation_id, publication_phase: 'COMMITTED',
      candidate: current, current, last_known_good: null, updated_at_utc: new Date().toISOString() });
  const input = path.join(root, 'manager-fixture.json'), output = path.join(root, 'manager-arguments.json');
  json(input, { project, instance, generation, owner, epoch });
  const producer = path.join(pkg, 'Tests~/test-codedb-manager-binding-producer.ps1');
  json(path.join(root, 'manager-input.json'), { compileRoot, assembly_sha256: hash(fs.readFileSync(path.join(compileRoot, 'Rice.AICodedb.Editor.dll'))),
    producer_sha256: hash(fs.readFileSync(producer)), producer_powershell: { path: producerPowerShell, sha256: hash(fs.readFileSync(producerPowerShell)) },
    evidence: 'ACTUAL_CSHARP_PRODUCER_PS_CONSUMER', unity: 0, provider_execution: 0 });
  await execute(producerPowerShell, ['-NoProfile', '-File', producer, '-CompileRoot', compileRoot, '-Fixture', input, '-PackageRoot', pkg, '-Output', output]);
  const produced = JSON.parse(fs.readFileSync(output));
  assert.equal(produced.producer_rejections, 4);
  const foreign = childEnv.RICE_CODEDB_INSTANCE_ROOT, legacy = path.join(project, 'AIWork/.runtime/codedb/codedb-p');
  write(path.join(foreign, 'sentinel'), 'FOREIGN'); write(path.join(legacy, 'sentinel'), 'LEGACY');
  const foreignBefore = inventory(foreign), legacyBefore = inventory(legacy);
  const common = path.join(generation, 'scripts/codedb-project-common.ps1');
  for (const item of produced.cases) {
    assert.deepEqual(item.arguments.slice(0, -2), item.original_arguments);
    const token = item.arguments.at(-1);
    const value = validateCodedbExecutionBinding(token, { generationRoot: generation });
    assert.equal(value.activation_epoch, epoch); assert.equal(value.lifecycle_id, 'unity-bridge');
    await power(`. ${q(common)}; $c=Get-ProjectCodedbContext -ExecutionBinding '${token}'; if(-not (Test-CodedbBindingPathEqual $c.ProviderRoot ${q(instance)})){throw 'wrong bound root'}; ` +
      `$t=$null;$e=$null;$a=[Management.Automation.Language.Parser]::ParseFile(${q(path.join(generation, 'scripts', item.script))},[ref]$t,[ref]$e); if($e.Count -or 'ExecutionBinding' -cnotin @($a.ParamBlock.Parameters.Name.VariablePath.UserPath)){throw 'consumer parameter absent'}`);
    receipt('manager-' + item.script + '-CSharp-arguments-accepted-by-PS-context');
  }
  const adapter = produced.cases.find(item => item.script === 'probe-codedb-project-text-adapter.ps1');
  await power(`& ${q(path.join(generation, 'scripts/build-codedb-project-text-adapter.ps1'))} -ExecutionBinding '${adapter.arguments.at(-1)}'`);
  const queried = await execute(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(generation, 'scripts', adapter.script), ...adapter.arguments]);
  json(path.join(root, 'manager-probe-receipt.json'), queried);
  assert.match(queried.stdout, /Shader adapter search found 1 hit\(s\)/);
  assert.match(queried.stdout, /\[HIT\] Assets\/probe\.hlsl:1/);
  receipt('actual-adapter-probe-with-CSharp-produced-argv');
  const stale = { ...JSON.parse(Buffer.from(adapter.arguments.at(-1), 'base64')), activation_epoch: '0'.repeat(32) };
  for (const token of ['', encoded(stale)]) {
    const rejected = await launch(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(generation, 'scripts/build-codedb-project-text-adapter.ps1'), '-ExecutionBinding', token]).done;
    assert.notEqual(rejected.code, 0); assert.match(rejected.stderr, /execution binding/i);
  }
  assert.deepEqual(inventory(foreign), foreignBefore); assert.deepEqual(inventory(legacy), legacyBefore);
  const runner = fs.readFileSync(path.join(pkg, 'Editor/AICodedbProcessRunner.cs'), 'utf8');
  const start = runner.indexOf('scriptArguments = BindGenerationScriptArguments(');
  assert.ok(start > 0 && start < runner.indexOf('return RunDurableManagerAction(', start) && start < runner.indexOf('BuildPowerShellStartInfo(context, normalizedScriptPath', start));
  assert.match(runner, /var arguments = scriptArguments \?\? new string\[0\];\s*var scriptSha256[^\n]*\n\s*var argumentSha256 = ComputeSha256\(string.Join\("\\n", arguments\)\)/);
  receipt('missing-stale-rejected-and-foreign-legacy-unchanged');
  receipt('shared-core-binds-before-durable-hash-and-direct-dispatch-static');
}
try {
  const owner = await setup();
  if (managerDirectOnly) await managerDirect(owner);
  else { await contractCases(owner); await coordinator(); }
  json(path.join(root, 'result.json'), { result: 'PASS', evidence: 'CONTRACT_ISOLATED', reports });
  process.stdout.write(JSON.stringify({ result: 'PASS', receipt: path.join(root, 'result.json'), groups: reports.length }) + '\n');
} catch (error) {
  if (ownedStarted) { try { await stop(); } catch (cleanupError) { reports.push({ cleanup: 'UNCONFIRMED', detail: cleanupError.message }); } }
  json(path.join(root, 'result.json'), { result: 'FAIL', evidence: 'CONTRACT_ISOLATED', error: error.stack, reports });
  process.stderr.write(JSON.stringify({ result: 'FAIL', receipt: path.join(root, 'result.json'), error: error.stack }) + '\n'); process.exitCode = 1;
}
