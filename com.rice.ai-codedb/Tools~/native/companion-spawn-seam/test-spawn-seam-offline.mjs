// Pure offline request preparation. No child_process, addon, FFI, or OS process
// API is imported. C++ fake execution is intentionally a separate future gate.
import test from 'node:test';
import assert from 'node:assert/strict';

const reject = () => { throw new TypeError('SPAWN_SEAM_INPUT_REJECTED'); };
const exact = (v, keys) => v && Object.getPrototypeOf(v) === Object.prototype
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const text = (s, max, empty = false) => {
  if (typeof s !== 'string' || (!empty && !s.length) || s.length > max || s.includes('\0')) reject();
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(++i); if (!(next >= 0xdc00 && next <= 0xdfff)) reject();
    } else if (c >= 0xdc00 && c <= 0xdfff) reject();
  }
  return s;
};
function ordinaryPath(s) {
  text(s, 4096);
  if (!/^[A-Za-z]:\\.+/.test(s) || /[\x00-\x1f\x7f/:"<>|?*]/.test(s.slice(3))) reject();
  for (const part of s.slice(3).split('\\')) {
    if (!part || /[. ]$/.test(part) || /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part)) reject();
  }
  return s;
}
export function quoteArgument(s) {
  text(s, 32766, true);
  return '"' + s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1') + '"';
}
export function prepareOfflinePlan(input) {
  if (!exact(input, ['executable', 'cwd', 'argv', 'environment', 'shell', 'detached', 'windowsHide', 'stdio'])
      || input.shell !== false || input.detached !== false || input.windowsHide !== true
      || !Array.isArray(input.argv) || input.argv.length > 16
      || !Array.isArray(input.stdio) || input.stdio.length !== 3
      || !['ignore', 'pipe', 'pipe'].every((v, i) => input.stdio[i] === v)) reject();
  const executable = ordinaryPath(input.executable), cwd = ordinaryPath(input.cwd);
  const argv = input.argv.map(s => text(s, 32766, true));
  const commandLine = [executable, ...argv].map(quoteArgument).join(' ');
  if (commandLine.length > 32766 || !input.environment || Object.getPrototypeOf(input.environment) !== Object.prototype) reject();
  const keys = Object.keys(input.environment).sort();
  if (!keys.length || keys.length > 16 || keys.some(k => !/^[A-Z0-9_]+$/.test(k))) reject();
  const environmentEntries = keys.map(k => k + '=' + text(input.environment[k], 32767, true));
  const environmentBlock = environmentEntries.join('\0') + '\0\0';
  if (environmentBlock.length > 32767) reject();
  return Object.freeze({ executable, cwd, argv: Object.freeze(argv),
    commandLine, environmentEntries: Object.freeze(environmentEntries), environmentBlock,
    // Numerical flags are research/serialization facts, never execution here.
    creationFlags: 0x08000000 | 0x00080000 | 0x00000400,
    inheritedEndpoints: Object.freeze(['stdin:NUL', 'stdout:write', 'stderr:write']),
    lifetimeCreateLimit: 1, maxReadBytes: 65536, maxStreamBytes: 4194304,
    compiled: false, realChildren: 0, productIntegration: false });
}
const fixture = () => ({ executable: 'C:\\fixed\\node.exe', cwd: 'C:\\runs\\fresh',
  argv: ['--version'], environment: { WINDIR: 'C:\\Windows', SYSTEMROOT: 'C:\\Windows' },
  shell: false, detached: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
// Independent CRT parser as oracle for quoting, not a source-text assertion.
function parseCrt(command) {
  let i = 0; const args = [];
  while (i < command.length) {
    while (command[i] === ' ' || command[i] === '\t') i++;
    if (i === command.length) break;
    let value = '', quoted = false;
    while (i < command.length && (quoted || !' \t'.includes(command[i]))) {
      let slashes = 0;
      while (command[i] === '\\') { slashes++; i++; }
      if (command[i] === '"') {
        value += '\\'.repeat(Math.floor(slashes / 2));
        if (slashes % 2) value += '"'; else quoted = !quoted;
        i++;
      } else {
        value += '\\'.repeat(slashes);
        if (i < command.length) value += command[i++];
      }
    }
    args.push(value);
  }
  return args;
}
test('fixed plan preserves three endpoint roles and explicit creation flags', () => {
  const plan = prepareOfflinePlan(fixture());
  assert.equal(plan.creationFlags, 0x08080400);
  assert.deepEqual(plan.inheritedEndpoints, ['stdin:NUL', 'stdout:write', 'stderr:write']);
  assert.equal(plan.lifetimeCreateLimit, 1);
});
test('CRT arguments round trip empty, whitespace, quotes, slashes and Unicode', () => {
  const argv = ['', 'a b', 'a\tb', '"', '\\', 'a\\', '\\\\"', '中😀', 'x\\\\"y\\'];
  const input = fixture(); input.argv = argv;
  assert.deepEqual(parseCrt(prepareOfflinePlan(input).commandLine), [input.executable, ...argv]);
});
test('all short slash/quote strings round trip', () => {
  let values = [''];
  for (let n = 0; n < 5; n++) values = ['', ...values.flatMap(v => ['x', '\\', '"', ' '].map(c => v + c))];
  for (const value of values) assert.deepEqual(parseCrt(quoteArgument(value)), [value]);
});
test('environment is sorted, explicit and ends with exactly two NULs', () => {
  const plan = prepareOfflinePlan(fixture());
  assert.deepEqual(plan.environmentEntries, ['SYSTEMROOT=C:\\Windows', 'WINDIR=C:\\Windows']);
  assert.equal(plan.environmentBlock, 'SYSTEMROOT=C:\\Windows\0WINDIR=C:\\Windows\0\0');
});
test('caller mutation cannot alter prepared plan', () => {
  const input = fixture(), plan = prepareOfflinePlan(input);
  input.argv[0] = 'changed'; input.environment.WINDIR = 'changed';
  assert.deepEqual(plan.argv, ['--version']); assert.match(plan.environmentBlock, /Windows/);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.argv));
});
test('shell, detached and visible options reject before any dispatch', () => {
  for (const [key, value] of [['shell', true], ['shell', 'cmd'], ['detached', true], ['windowsHide', false]]) {
    const input = fixture(); input[key] = value; assert.throws(() => prepareOfflinePlan(input));
  }
});
test('unknown/missing options reject', () => {
  const extra = fixture(); extra.unref = true; assert.throws(() => prepareOfflinePlan(extra));
  const missing = fixture(); delete missing.environment; assert.throws(() => prepareOfflinePlan(missing));
});
test('empty, device, UNC, dot, alias, reserved and stream paths reject', () => {
  for (const bad of ['', 'C:\\', 'relative', '\\\\?\\C:\\a', '\\\\host\\share\\a', 'C:\\a\\..\\b',
    'C:\\a\\.\\b', 'C:\\a\\', 'C:\\a.\\b', 'C:\\a \\b', 'C:\\NUL.txt', 'C:\\COM¹.txt', 'C:\\a:b', 'C:\\a/b']) {
    for (const key of ['cwd', 'executable']) { const input = fixture(); input[key] = bad; assert.throws(() => prepareOfflinePlan(input), bad); }
  }
});
test('path code-unit bound and invalid UTF-16 reject', () => {
  for (const bad of ['C:\\' + 'x'.repeat(4094), 'C:\\a\0b', 'C:\\a\ud800']) {
    const input = fixture(); input.executable = bad; assert.throws(() => prepareOfflinePlan(input));
  }
});
test('argv count, NUL, malformed UTF-16 and command length reject', () => {
  for (const argv of [Array(17).fill(''), ['x\0y'], ['\udfff'], ['x'.repeat(32766)]]) {
    const input = fixture(); input.argv = argv; assert.throws(() => prepareOfflinePlan(input));
  }
});
test('quoted command length accepts its exact bound and rejects the next unit', () => {
  const input = fixture(), base = prepareOfflinePlan({ ...input, argv: [''] }).commandLine.length;
  input.argv = ['x'.repeat(32766 - base)]; assert.equal(prepareOfflinePlan(input).commandLine.length, 32766);
  input.argv[0] += 'x'; assert.throws(() => prepareOfflinePlan(input));
});
test('null, empty, ambiguous key and oversized environments reject', () => {
  for (const environment of [null, {}, { windir: 'x' }, { 'A=B': 'x' }, { A: 'x\0y' },
    { A: '\ud800' }, { A: 'x'.repeat(32767) }, Object.fromEntries(Array.from({ length: 17 }, (_, i) => ['A' + i, 'x']))]) {
    assert.throws(() => prepareOfflinePlan({ ...fixture(), environment }));
  }
});
test('UTF-16 environment length counts both terminal NULs', () => {
  const input = fixture(); input.environment = { A: 'x'.repeat(32763) };
  assert.equal(prepareOfflinePlan(input).environmentBlock.length, 32767);
  input.environment.A += 'x'; assert.throws(() => prepareOfflinePlan(input));
});
test('inherited file descriptors and alternate stdio profiles reject', () => {
  for (const stdio of [['pipe','pipe','pipe'], ['ignore','ignore','ignore'], [0,1,2], Array(3), 'pipe']) {
    assert.throws(() => prepareOfflinePlan({ ...fixture(), stdio }));
  }
});
test('preparation explicitly carries unproved native evidence class', () => {
  const plan = prepareOfflinePlan(fixture());
  assert.equal(plan.compiled, false); assert.equal(plan.realChildren, 0); assert.equal(plan.productIntegration, false);
});
