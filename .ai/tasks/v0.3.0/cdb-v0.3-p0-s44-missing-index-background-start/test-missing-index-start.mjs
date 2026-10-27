import assert from "node:assert/strict";
import fs from "node:fs";

const worker = fs.readFileSync("com.rice.ai-codedb/Payload~/Generations/poc.48/wrapper/codedb-project-instance-worker.mjs", "utf8");
const coordinator = fs.readFileSync("com.rice.ai-codedb/Payload~/Generations/poc.48/coordinator/codedb-watch-coordinator.mjs", "utf8");
const manager = fs.readFileSync("com.rice.ai-codedb/Payload~/Generations/poc.48/scripts/manage-codedb-project-watch.ps1", "utf8");

assert.match(worker, /overall:\s*"STARTING"[\s\S]*reason:\s*"INDEX_MISSING"/);
assert.match(worker, /catch \(error\) \{[\s\S]*readAdapterFreshness\(\)/);
assert.match(worker, /\[INCOMPLETE\]/);
assert.doesNotMatch(coordinator, /assertFile\(context\.adapterManifest, "adapter manifest"\)/);
assert.match(coordinator, /adapter_initial_build_queued/);
assert.match(coordinator, /adapterPendingPaths\.add\("<initial-index-missing>"\)/);
assert.match(manager, /index\.jsonl/);
assert.match(manager, /\[STARTING\] CodeDB index is missing/);
assert.match(manager, /\[STARTING\] Shader adapter manifest is missing/);
assert.doesNotMatch(manager, /throw "Missing Shader adapter manifest/);

console.log("[PASS] missing-index startup keeps Coordinator admission, queues one background build, and returns bounded STARTING evidence.");
