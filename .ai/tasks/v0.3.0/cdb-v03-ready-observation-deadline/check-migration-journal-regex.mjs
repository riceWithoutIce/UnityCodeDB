// DESIGN ONLY: compile schema regex in ECMA and exercise identifier end anchors.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url));
const schemaName = 'migration-journal.schema.draft.json';
const bytes = fs.readFileSync(path.join(root, schemaName));
const schema = JSON.parse(bytes.toString('utf8'));
const patterns = new Set();
function visit(x) {
  if (!x || typeof x !== 'object') return;
  if (typeof x.pattern === 'string') patterns.add(x.pattern);
  for (const v of Object.values(x)) visit(v);
}
visit(schema);
for (const pattern of patterns) new RegExp(pattern);
const cases = [
  [schema.$defs.id.pattern, 'a'.repeat(32)],
  [schema.$defs.hash.pattern, 'a'.repeat(64)],
  [schema.$defs.file_identity.properties.volume_serial.pattern, 'a'.repeat(16)],
  [schema.$defs.time.pattern, '2026-10-30T00:00:00Z']
];
for (const [pattern, value] of cases) {
  const re = new RegExp(pattern);
  if (!re.test(value) || re.test(`${value}\n`)) throw new Error('End-anchor check failed');
}
const report = {
  status: 'DESIGN_REGEX_CHECK_PASS',
  input_sha256: { [schemaName]: crypto.createHash('sha256').update(bytes).digest('hex') },
  compiled_unique_patterns: patterns.size,
  end_anchor_cases: cases.length,
  scope: 'ECMA regex compilation and four end anchors only; no path, identity, parser or runtime certification'
};
fs.writeFileSync(path.join(root, 'migration-journal.regex-check.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report));
