// Task-owned relocation adapter; production sources and extracted ZIP stay intact.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const task = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(task, '../../../..');
const exportRoot = path.resolve(repo, process.argv[2]);
const powershell = process.argv[3];
assert.ok(path.isAbsolute(powershell));
assert.ok(exportRoot.startsWith(path.join(repo, '.artifacts/x') + path.sep));
const pkg = path.join(exportRoot, 'review/com.rice.ai-codedb');
const run = path.join(exportRoot, 'contract-evidence');
assert.equal(fs.existsSync(run), false, 'Preserve existing evidence');
fs.mkdirSync(run);
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const json = (name, value) => fs.writeFileSync(path.join(run, name), JSON.stringify(value, null, 2));
const inventory = directory => fs.readdirSync(directory, {withFileTypes:true}).flatMap(entry => {
  assert.equal(entry.isSymbolicLink(), false);
  const file = path.join(directory, entry.name);
  return entry.isDirectory() ? inventory(file) : [[path.relative(pkg,file).replaceAll('\\','/'), hash(fs.readFileSync(file))]];
}).sort(([a],[b]) => a.localeCompare(b));
const before = inventory(pkg);
const replace = (text, from, to) => {
  assert.equal(text.split(from).length, 2, 'Expected single test relocation anchor: ' + from);
  return text.replace(from,to);
};
function execute(label, executable, args, timeout=180000) {
  try {
    const stdout = execFileSync(executable,args,{cwd:repo,windowsHide:true,timeout,encoding:'utf8',maxBuffer:8*1024*1024});
    fs.writeFileSync(path.join(run,label+'.stdout.log'),stdout);
    return stdout;
  } catch(error) {
    fs.writeFileSync(path.join(run,label+'.stdout.log'),error.stdout ?? '');
    fs.writeFileSync(path.join(run,label+'.stderr.log'),error.stderr ?? String(error));
    throw error;
  }
}
try {
  const compileSource = path.join(repo,'.ai/tasks/v0.3.0/cdb-v0.3-install-quarantine-admission/compile-handoff-manager.ps1');
  let compile = fs.readFileSync(compileSource,'utf8');
  const quote = value => "'" + value.replaceAll("'","''") + "'";
  compile = replace(compile,"$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))",'$repo = '+quote(repo));
  compile = replace(compile,"$package = Join-Path $repo 'com.rice.ai-codedb'",'$package = '+quote(pkg));
  const compiler = path.join(run,'compile-extracted.ps1');
  fs.writeFileSync(compiler,compile);
  const compileRoot = path.join(repo,'.artifacts/tests/candidate-handoff/integration-control-export-compile-01');
  json('inputs.json',{evidence:'EXACT_ARTIFACT_CONTRACT_ISOLATED',pkg,repo,exportRoot,compileRoot,
    relocation:'Test harness Package/import paths point to exact ZIP extraction; fixture parent stays in original short repository output. No assertion, producer or consumer rewritten.',
    compiler_original_sha256:hash(fs.readFileSync(compileSource)),compiler_relocated_sha256:hash(Buffer.from(compile)),
    powershell:{path:powershell,sha256:hash(fs.readFileSync(powershell))},
    node:{path:process.execPath,version:process.version,sha256:hash(fs.readFileSync(process.execPath))},
    unity:0,real_provider:0,real_mcp:0});
  execute('compile',powershell,['-NoProfile','-File',compiler,
    '-ReferenceManifest',path.join(repo,'.artifacts/tests/candidate-handoff/manager-compile-01/manifest.json'),
    '-DefinesResponse',path.join(repo,'.artifacts/tests/candidate-handoff/manager-compile-01/editor.rsp'),'-RunRoot',compileRoot]);
  const harnessSource = path.join(pkg,'Tests~/test-codedb-execution-binding.mjs');
  let harness = fs.readFileSync(harnessSource,'utf8');
  for (const relative of ['../Payload~/AIWork/codedb/shared/codedb-execution-binding.mjs','../Tools~/codedb-text-adapter-snapshot.mjs'])
    harness=replace(harness,"'"+relative+"'",JSON.stringify(pathToFileURL(path.resolve(path.dirname(harnessSource),relative)).href));
  harness=replace(harness,"const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');",'const pkg = '+JSON.stringify(pkg)+';');
  harness=replace(harness,"const repo = path.dirname(pkg), manifest =",'const repo = '+JSON.stringify(repo)+', manifest =');
  const harnessPath=path.join(run,'relocated-binding-harness.mjs');
  fs.writeFileSync(harnessPath,harness);
  json('harness.json',{original:harnessSource,original_sha256:hash(fs.readFileSync(harnessSource)),
    relocated:harnessPath,relocated_sha256:hash(Buffer.from(harness)),changed_anchors:4});
  const manager=JSON.parse(execute('manager',process.execPath,[harnessPath,'--manager-direct-only','--compile-root',compileRoot,'--producer-powershell',powershell]).trim());
  const chain=JSON.parse(execute('binding-chain',process.execPath,[harnessPath]).trim());
  for(const result of [manager,chain]) {
    assert.equal(result.result,'PASS');
    const receipt=JSON.parse(fs.readFileSync(result.receipt));
    assert.equal(receipt.evidence,'CONTRACT_ISOLATED');
    const input=JSON.parse(fs.readFileSync(path.join(path.dirname(result.receipt),'input.json')));
    assert.equal(hash(fs.readFileSync(path.join(input.roots.generation,'generation-manifest.json'))),
      hash(fs.readFileSync(path.join(pkg,'Payload~/Generations/poc.52/generation-manifest.json'))), 'Fixture projection differs from exact extracted generation');
  }
  assert.deepEqual(inventory(pkg),before,'Exact ZIP extraction changed during evidence');
  json('result.json',{result:'PASS',evidence:'EXACT_ARTIFACT_CONTRACT_ISOLATED',compile:'STATIC_COMPILE_PASS',manager,chain,
    extracted_files:before.length,extracted_unchanged:true,fixture_generation_byte_closure:true,unity:0,real_provider:0,real_mcp:0});
  console.log(JSON.stringify({result:'PASS',receipt:path.join(run,'result.json'),manager_groups:manager.groups,chain_groups:chain.groups}));
} catch(error) {
  json('result.json',{result:'FAIL',error:error.stack,extracted_unchanged:JSON.stringify(inventory(pkg))===JSON.stringify(before)});
  throw error;
}
