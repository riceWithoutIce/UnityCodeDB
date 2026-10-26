# Candidate-to-normal ownership handoff verification

Date: 2026-10-26.
Verdict: `NO_BLOCKING_FINDINGS_IN_REVIEWED_SCOPE`.
Review mode: guarded, read-only, same-session independent pass over the completed
handoff slice. No source or test edits were made during this review. No tests were
rerun; the submitted receipts were inspected and the changed call sites were
traced against their existing contracts.

## Admitted snapshot

Checkout: `<repository-root>/.worktrees/cdb-v03-install-quarantine-admission`.
Branch: `codex/install-quarantine-admission`.
Base: `d84b5ca88b1adb57748b2988aa79cc9c7e6e8be9`.
Current source hashes are recorded in `HANDOFF-RESULT.md`. The worktree remains
uncommitted and the candidate has not been exported or delivered.

Reused receipts:

- `.artifacts/tests/candidate-handoff/handoff-03/result.json`: `HARNESS`, 42 checks,
  `status=PASS`.
- `.artifacts/tests/s32-install/handoff-prechild-consumer-02/consumer-result.json`:
  `HARNESS`, 12 checks, `status=PASS`.

The receipts declare synthetic native/watch/process prerequisites and no Provider,
Unity or MCP execution. They are accepted only at the HARNESS evidence level.

## Review findings

| Boundary | Finding |
| --- | --- |
| Candidate owner release | `Complete-InstanceCandidateWatchHandoff` sends Stop with the exact candidate lifecycle. The existing watch coordinator rejects a foreign lifecycle; no bare PID, process name or file deletion path was introduced. |
| Normal owner admission | The next Ensure uses the existing Unity Launcher lifecycle `unity-bridge` and `-RequireNewOwner`, without `-ExclusiveOwner`. Its JSON output is parsed and requires `started`, matching lifecycle, non-exclusive ownership, Provider `ready` and Adapter `watching`. |
| Activation order | The handoff is called after candidate MCP verification and before `Publish-InstanceActivationTransaction`. The existing stable-entry probe remains after committed activation. |
| Failed release/start | Stop failure or incomplete observation throws before activation. A normal-start failure or mismatched response also throws. The candidate catch tracks `handoffState`; after release/start has begun it does not reuse the candidate lifecycle to stop an unconfirmed normal owner. |
| Postcommit failure | Existing transaction semantics remain: stable-entry failure after commit retains selection and reports `INSTANCE_STABLE_ENTRY_FAILED`; no invented rollback was added. |
| Lease behavior | The existing candidate lease heartbeat is passed to both bounded native calls. No human Editor lease is removed or repurposed by this slice. |
| Adjacent pre-child repair | The producer-to-Install admission receipt remains PASS after the engine change. Historical UNKNOWN and pending-child guards remain refused. |

No actionable BLOCKER or P1 was found in the reviewed diff. The use of the
literal `unity-bridge` is supported by the existing `AICodedbSupervisorLauncher`
arguments and is covered by the focused assertion. No unrelated heartbeat,
Manager UI, response identity or historical recovery behavior was changed.

## Limits and handoff

The review does not establish:

- Unity compilation or real Manager state;
- real candidate verification, Coordinator stop/start, Provider or MCP behavior;
- Test3 historical UNKNOWN recovery;
- long-duration Ready/Needs attention/Starting stability;
- response identity completeness or release readiness.

The next gate is an explicitly authorized candidate export/delivery followed by
one bounded real Install lifecycle. Keep the original Test3 records and failure
receipts. Do not commit, switch Package references, or rerun Install as part of
this read-only review.
