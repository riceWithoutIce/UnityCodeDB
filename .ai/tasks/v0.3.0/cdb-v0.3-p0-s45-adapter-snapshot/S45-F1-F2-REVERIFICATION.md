# S45 F1/F2 targeted reverification

Date: 2026-10-27. Verdict: PASS.
Recommendation: ACCEPT_SCOPED_SOURCE.
F1: CLOSED_FOR_SCOPED_SOURCE. F2: CLOSED_FOR_SCOPED_SOURCE.
Material nearest-regression findings: none. No new FOLLOW-UP raised.

## Admitted repair snapshot

Reviewed only original F1/F2 and their nearest regressions under
FIX-F1-F2-REVIEW-TASK.md. Coder was stopped. This is the expected uncommitted,
unexported poc.50 authoring candidate based on
a7c8efe00fddf76a397a28c7c605a8773efceea0, not a new exact-commit artifact.

One-time admission matched all six production hashes, current harness hash, and
four parent-receipt hashes in FIX-F1-F2-REVIEW-SNAPSHOT.json. HEAD matches the base;
observed dirty/untracked state corresponds to the repair packet/successor and
preserved prior task directories. This report did not require a clean worktree.

- Canonical Node helper: b335239b628d2aec4666b9a05f518473bb21f9de1d4ab2de3039d94c802f417a.
- Generation manifest: fd1df641fe83a5ed559121a0a8e38b3ed6c9c417214f5a24254d12f0df330fab.
- host-current: 7b1adf97b1b51b9f8320424507d7554b4ad40b76e338c4842afaf2668ea4de80.
- Payload manifest: 289e4875a4c41ac1e0d35237299de8dbd4ed6e23dddd7cfefc01457451a1cee4.
- Coordinator: e37d8ef378f93b448b5b4f06449f785246af467964a53cd235f9ace448e8d425.
- PS probe: 378df2757e713eaaf09063bc5431861ae443463753d82d11ccb7e1636702bd8f.
- Current harness: fc20b2400ddfb014ce9f2802a21d6642bb59c7174258489c3f78c87cb2a4332c.

The canonical Node helper and poc.50 projection match byte for byte. All seven
production source hashes in the retained scenario-parent receipts match current
poc.50 bytes. Direct Ensure, refresh-if-stale, freshness checker, builder, PS shim,
descriptor and wrapper files remain byte-identical to poc.49; only their relevant
bindings were considered. Existing handoff evidence records 33 current generation
files, 127 protected poc.46-49 files and the protected poc.49 ZIP unchanged, plus
authoring byte closure/materializer admission (65 entries) and path provenance PASS.
Those checks were reused, not rerun; no new poc.50 export is claimed.

## F1 disposition - PASS

Original defect: automatic Ensure deferred an offline source change without a
Coordinator startup request, leaving a valid old index indefinitely stale.

Reviewed:
- Tools~/codedb-text-adapter-snapshot.mjs:267-317.
- poc.50 shared projection of the same module.
- poc.50 coordinator/codedb-watch-coordinator.mjs:1149-1166 and directly adjacent
  existing queue/build-failure sections at 854-880 and 971-1013.
- Tests~/test-codedb-adapter-snapshot.mjs:297-397 and corresponding retained receipts.

inspectSnapshot now owns the existing decoder/source observation, policy and query
ceilings; querySnapshot and assessSnapshot share it. Assessment selects no hits,
so clipping cannot substitute for scope completeness. The unchanged descriptor
and work('query') path retain the 1000 ms cooperative budget and numeric ceilings.
An unconfirmed/invalid/missing/legacy/policy-unattested/changed assessment is not
promoted to FRESH.

Coordinator assesses the full supported source scope and queues any non-FRESH
result through the existing pending set/scheduler. It coalesces with pending or
running normal watcher work. A current snapshot adds no request; auxiliary
projection loss is not part of source proof. No new owner or retry mechanism was
introduced. Existing failure state and old-index publication retention remain.

The actual PS Ensure -> DeferAdapter -> Coordinator/worker/builder regression
records an offline mutation with no later source events, three Ensure calls,
exactly one attempt/completion, retained old bytes while building, then a new
snapshot containing NEW MARKER and FRESH. Current and auxiliary-loss startup
each record zero attempts/completions and unchanged index bytes.

startupFailure records one attempt, zero completions, explicit failure/error,
empty pending paths, retained old index bytes and authenticated stop. Its corrected
STALE/SOURCE_CHANGED expectation matches established source precedence: changed
bytes set stale before invalid decoding, and stale survives the later unavailable
validation branch. Failed-state, attempt-count and byte-retention gates were not
weakened. The direct bounded assessment regression records UNKNOWN /
VALIDATION_BUDGET_EXCEEDED rather than freshness on exhausted limits.

F1 is closed for this source/isolated evidence scope.

## F2 disposition - PASS

Original defect: query-assisted PS Read discarded availability/freshness, then
printed complete NO HIT when its index could not supply usable entries.

Reviewed poc.50 scripts/probe-codedb-project-text-adapter.ps1:21-25,60-79 and
Tests~/test-codedb-adapter-snapshot.mjs:398-407.

The helper returns the complete result. Query-assisted Read requires usable/FRESH
selection, emits INCOMPLETE for unavailable/stale/unknown, and permits complete
zero-hit wording only for an empty, non-truncated usable/FRESH result. Explicit
Path continues through the unchanged live-read branch.

Existing actual PS receipts cover missing index, complete fresh zero-hit, stale
source, invalid/legacy index and explicit Path live-read. Missing/stale/invalid
cases assert INCOMPLETE and absence of NO HIT. The separate sixth group checks
bounded startup assessment. F2 is closed for the original trigger and adjacent
read behavior.

## Existing evidence reused without replay

| Parent receipt | Used scenarios | Passed groups | Recorded outcome |
| --- | --- | ---: | --- |
| .artifacts/t/8c9943/result.json | c codec; a atomic; w Coordinator; e ensureChanged | 27 | Those four children PASS; parent remains FAIL after later ensureCurrent timeout |
| .artifacts/t/a6561f/result.json | u ensureCurrent | 2 | PASS; 11517 ms; no timeout |
| .artifacts/t/58c675/result.json | f startupFailure | 1 | PASS; 3662 ms; no timeout |
| .artifacts/t/d42b13/result.json | r probeRead | 6 | PASS; 5868 ms; no timeout |

All seven named child result.json files were read and their assertions inspected.
Total: 36 passed groups across seven scenarios assembled from preserved and
authorized follow-up evidence. This is not an overall suite replay PASS.
The earlier fixture failures, ensureCurrent timeout and startupFailure expectation
failure remain historical failures; their classifications were read from RESULT
and CHECKPOINT, not replaced or relabeled.

The unchanged-startup observer repair uses stable ready/watching state plus retained
FRESH/current reconciliation log, with an offset captured before each startup;
the auxiliary-loss case cannot reuse the previous startup's log proof.

## Limits and stop

Provider executable and machine Provider resolver are explicit synthetic seams.
Actual PS Ensure/common/config/freshness and Coordinator/worker/builder paths run
in the cited evidence; Editor demand is synthetic and controller-identity-bound.
This does not prove real machine Provider prerequisite/hash admission or real Unity.

Verifier ran no tests/harnesses, compile, export, Unity/Provider/MCP or target-project
operations, process control, Git mutations, delivery, push or publication. Only this
new report was written, refusing overwrite. Prior reports/receipts/artifacts remain.
No recursive delegation or other-task repair dispatch occurred.

Formal response identity, Provider attestation, real Unity/Play/exit/UI behavior,
long-term stability, representative performance, full R4 and release remain OPEN.
The frozen poc.49 artifact is not represented as containing these poc.50 repairs.
Commit/export/delivery and any real-environment acceptance require their own gate.

Actual host model/reasoning effort: not provided; inherited parent settings with
no override. One <=30-minute window; admission timestamp 22:47:20 +08:00.
Original blocker is closed, agreed targeted evidence is present, and no material
nearest regression was found. Stop this repair review; no broader audit requested.

Current task: S45 F1/F2 targeted repair review
Current status: COMPLETE / PASS; F1 and F2 closed for scoped source
Next notification: UnityCodeDB v0.3 Planner / User
Next action: User disposes ACCEPT_SCOPED_SOURCE recommendation
Human decision or authorization required: source acceptance; no commit/export/delivery authorized by this report
Review completed: 2026-10-27T22:49:42.6276777+08:00
