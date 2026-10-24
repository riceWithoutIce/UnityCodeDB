# Post-repair observer preparation

Date: 2026-10-24. Stage: IMPLEMENT. User grant: “同意 继续” after proposal 01.
Objective: prepare the existing task observer and focused synthetic checks for
the [agreed envelope](POST-REPAIR-OBSERVATION-PROPOSAL-01.md).

Allowlist: `observe-transition-once.mjs`, `run-observer-offline-check.mjs`,
this preparation record and its result. Preserve all product and consumer
files and pre-existing dirty state. Use the existing repository-local checkout.

Baseline observer SHA-256: `3796b4741ef1c3d6b4d62b2dac7d7c0209faa07094d8031c7b48c8a5da728b76`.
Baseline offline harness SHA-256: `badbed295f62b5f5e09d55075b0d05a79be1ef4e8836aca547fe4f754ff5e91c`.

L0: Node syntax checks for the two changed scripts.
Affected L1: existing task-local synthetic observer harness, extended only for
maintenance/operational separation, adjacent identity, timestamp expiry,
bounded event sampling, attribution, error/cap exits and timer/watcher cleanup.
Keep genuine 90-second expiry semantics; fixture timestamps may start near the
expiry boundary. Do not shorten production thresholds through test overrides.

Tests use isolated roots under the existing task-worktree `.artifacts` area.
Only test-owned observer children may be launched and bounded by the harness.
No real consumer reads, live observer invocation, Unity/MCP, product service,
process scanning, delivery, commit, push or global configuration change.
Do not repeat unchanged successful checks. Preserve any failure receipt before
same-cause correction within the existing workflow budget.

Done: focused checks complete, exact script hashes and limitations recorded.
Live-run authorization remains separate and has not been granted.
