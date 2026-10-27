import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const workerPath = path.resolve(
  "com.rice.ai-codedb/Payload~/Generations/poc.47/wrapper/codedb-project-instance-worker.mjs");
const source = fs.readFileSync(workerPath, "utf8");
assert.match(source, /collectUnifiedSearchEntries[\s\S]*freshness:\s*combineFreshness/);
assert.match(source, /formatSearchSummary[\s\S]*INCOMPLETE/);
assert.match(source, /routeContextTool[\s\S]*formatFreshnessLine\(search\.freshness\)/);
function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing freshness function ${name}`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}" && --depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`unclosed function ${name}`);
}
const context = vm.createContext({});
vm.runInContext(`const FRESHNESS_STATES = new Set(["FRESH","STALE","UNKNOWN","STARTING"]);\n${extractFunction("normalizeFreshnessState")}\n${extractFunction("unknownFreshness")}\n${extractFunction("parseFreshnessDiagnostic")}\n${extractFunction("combineFreshness")}\n${extractFunction("formatFreshnessLine")}\nthis.api={unknownFreshness,parseFreshnessDiagnostic,combineFreshness,formatFreshnessLine};`, context);
const { unknownFreshness, parseFreshnessDiagnostic, combineFreshness, formatFreshnessLine } = context.api;

const fresh = parseFreshnessDiagnostic(
  '[CODEDB_FRESHNESS] {"schema_version":1,"lane":"provider","state":"FRESH","reason":"PROVIDER_SNAPSHOT","snapshot_id":"p1"}\n[HIT] Assets/A.cs:1',
  "provider");
assert.equal(fresh.overall, "FRESH");
assert.equal(fresh.lanes[0].snapshot_id, "p1");

const stale = parseFreshnessDiagnostic(
  '[CODEDB_FRESHNESS] {"schema_version":1,"lane":"provider","state":"STALE","reason":"SOURCE_CHANGED","snapshot_id":"p2"}',
  "provider");
assert.equal(stale.overall, "STALE");
assert.match(formatFreshnessLine(stale), /overall=STALE/);
assert.equal(parseFreshnessDiagnostic("[STALE] provider index is old", "provider").overall, "STALE");

const malformed = parseFreshnessDiagnostic("[CODEDB_FRESHNESS] {bad}", "provider");
assert.equal(malformed.overall, "UNKNOWN");
assert.equal(malformed.reason, "FRESHNESS_DIAGNOSTIC_INVALID");

const absent = unknownFreshness("shader-adapter", "ADAPTER_FRESHNESS_UNATTESTED");
assert.equal(absent.overall, "UNKNOWN");
assert.equal(combineFreshness([fresh, absent]).overall, "UNKNOWN");
assert.equal(combineFreshness([fresh, stale]).overall, "STALE");
assert.equal(combineFreshness([unknownFreshness("provider", "MISSING")]).overall, "UNKNOWN");

console.log("[PASS] query freshness contract preserves FRESH, STALE, UNKNOWN, lane reasons and snapshot identity.");
