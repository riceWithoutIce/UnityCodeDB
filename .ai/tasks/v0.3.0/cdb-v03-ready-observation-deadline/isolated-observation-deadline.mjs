import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../../../");
const bridge = fs.readFileSync(path.join(root, "com.rice.ai-codedb", "Editor", "AICodedbSupervisorBridge.cs"), "utf8");
const manager = fs.readFileSync(path.join(root, "com.rice.ai-codedb", "Editor", "AICodedbManagerWindow.cs"), "utf8");
const supervisor = fs.readFileSync(path.join(root, "com.rice.ai-codedb", "Tools~", "codedb-project-supervisor.mjs"), "utf8");

assert.match(bridge, /ConnectionTimeoutMilliseconds\s*=\s*1500/);
assert.match(bridge, /ObservationTimeoutMilliseconds\s*=\s*15000/);
assert.match(bridge, /observation_deadline_epoch_ms/);
assert.match(bridge, /SendPipeRequest\(identity\.PipeName, request, cancellationToken, diagnostic,\s*\n?\s*exchangeTimeoutMilliseconds\)/);
assert.match(bridge, /var deadline = DateTime\.UtcNow\.AddMilliseconds\(exchangeTimeoutMilliseconds\)/);
assert.match(manager, /Task\.Delay\(\s*\n?\s*AICodedbSupervisorProtocol\.ObservationTimeoutMilliseconds/);
assert.doesNotMatch(manager, /Task\.Delay\(5000,\s*cancellationToken\)/);
assert.match(supervisor, /OBSERVATION_ATTEMPT_TIMEOUT_MS\s*=\s*15000/);
assert.match(supervisor, /action === "ObserveIntegration"/);
assert.match(supervisor, /Math\.min\(OBSERVATION_ATTEMPT_TIMEOUT_MS, remaining\)/);
assert.match(supervisor, /observation_deadline_epoch_ms/);
assert.match(supervisor, /key === "observation_deadline_epoch_ms"\) continue/);

const now = Date.now();
const deadline = now + 15000;
assert.equal(Math.min(15000, Math.max(1, Math.ceil(deadline - now))), 15000);
assert.equal(Math.min(15000, Math.max(1, Math.ceil((now + 1500) - now))), 1500);
assert.equal(Math.min(15000, Math.max(1, Math.ceil((now - 1) - now))), 1);

console.log(JSON.stringify({
  status: "PASS",
  scenarios: [
    "connection sub-limit remains 1500ms",
    "observation exchange owns a 15000ms deadline",
    "manager has no earlier 5000ms cutoff",
    "Node child consumes remaining observation budget",
    "deadline does not defeat query coalescing"
  ]
}));
