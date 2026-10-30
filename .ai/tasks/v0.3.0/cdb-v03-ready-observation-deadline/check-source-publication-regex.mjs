// Design-only ECMA regex audit. No runtime project discovery or network access.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const files = ["source-content.schema.draft.json", "source-wire.schema.draft.json", "publication-state.schema.draft.json"];
const patterns = new Set();
const hashes = {};
function visit(value) {
  if (Array.isArray(value)) value.forEach(visit);
  else if (value && typeof value === "object") {
    if (typeof value.pattern === "string") patterns.add(value.pattern);
    Object.values(value).forEach(visit);
  }
}
for (const name of files) {
  const bytes = fs.readFileSync(path.join(root, name));
  hashes[name] = crypto.createHash("sha256").update(bytes).digest("hex");
  visit(JSON.parse(bytes.toString("utf8")));
}
for (const pattern of patterns) new RegExp(pattern);
const defs = JSON.parse(fs.readFileSync(path.join(root, files[2]), "utf8")).$defs;
const samples = [
  [defs.wire_id.pattern, "a".repeat(32)],
  [defs.wire_hash.pattern, "b".repeat(64)],
  [defs.wire_reason.pattern, "A bounded reason."],
  [defs.wire_time.pattern, "2026-10-29T10:00:00.000Z"],
];
for (const [pattern, value] of samples) {
  const regex = new RegExp(pattern);
  if (!regex.test(value) || regex.test(value + "\n")) throw new Error("Pattern end-anchor check failed.");
}
const report = { status: "DESIGN_ECMA_REGEX_CHECK_PASS", unique_patterns_compiled: patterns.size,
  end_anchor_samples: samples.length, input_sha256: hashes,
  path_filesystem_character_gate: "NOT_RUN; a shape regex does not validate Windows file names", runtime_parser: "NOT_RUN" };
fs.writeFileSync(path.join(root, "source-publication.regex-check.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ status: report.status, unique_patterns_compiled: patterns.size, end_anchor_samples: samples.length }));
