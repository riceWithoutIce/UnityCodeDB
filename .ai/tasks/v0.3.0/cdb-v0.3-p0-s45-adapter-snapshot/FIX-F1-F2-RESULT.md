# S45 F1/F2 repair — COMPLETE / scoped review PASS

Terminal conclusion: child Verifier returned PASS / ACCEPT_SCOPED_SOURCE.
F1 and F2 CLOSED_FOR_SCOPED_SOURCE; no material nearest regression found.
Report: S45-F1-F2-REVERIFICATION.md, SHA-256
251ac676e3627038f9726636475c7bb08e51b76cbf48a653504cb98bdcbb9c61.
Parent consumed the complete report. Seven scenarios / 36 passed groups reused
without test replay. Coder and Verifier stopped; no broader audit or follow-up fix.
Next user decision is scoped source acceptance and separate commit/local export.
No commit, export, delivery, real Unity/Provider/MCP or release acceptance occurred.
Full R4, formal response identity and known UI/Play/exit issues remain OPEN.
The following sections retain the chronology of earlier classified stops; their
WAITING/PARTIAL labels are historical and superseded by this terminal conclusion.

Latest state supersedes the historical stops below. User authorized the final
test-only expectation correction. startupFailure PASS (3,662 ms, one group),
probeRead PASS (5,868 ms, six groups), both bounded single executions. Receipts:
`.artifacts/t/58c675/result.json` and `.artifacts/t/d42b13/result.json`.
Together with the preserved 29 passed groups, all seven scenarios have passed
evidence for 36 groups. This is not a replayed whole-suite PASS; failed attempts
remain unchanged. No new production changes or reseal. Current production hashes,
33 generation files, 127 protected prior-generation files and poc.49 ZIP verified.
Earlier authoring closure covered 65 package entries. Stable source/receipt binding:
FIX-F1-F2-REVIEW-SNAPSHOT.json; Coder stopped for targeted F1/F2 child review.
No commit/export/delivery or real-runtime/release acceptance occurred.

2026-10-27. Implementation authored in poc.50; F1/F2 are not closed. Source remains
uncommitted/unexported, based on a7c8efe. Machine receipt: FIX-F1-F2-RESULT.json.

## Implementation and passed evidence

Coordinator now performs bounded startup source observation through the same
canonical helper as queries. Non-current/unconfirmed assessment requests existing
single-owner convergence once; pending/running work coalesces. Existing worker,
authentication, atomic publication and owned cleanup remain unchanged. PS Read
keeps query freshness/availability before complete zero-hit wording.

Canonical authoring byte closure and production materializer admission PASS for
poc.50 (65 declared payload files, zero mismatches). Path-provenance-only PASS.
All 127 tracked poc.46/47/48/49 files and the poc.49 ZIP retain their frozen bytes.

Dynamic suite `.artifacts/t/8c9943/result.json` stopped at first unexpected failure:

- Original 26 codec/atomic/Coordinator case groups: PASS on the changed helper.
- Actual Ensure -> freshness DeferAdapter -> Coordinator/worker/builder offline
  change regression: PASS. One build/completion, three Ensure calls, old index
  retained while building, new marker FRESH afterward, no post-start source edits.
- Provider executable and its machine resolver are explicit synthetic fixtures;
  actual Ensure/common/config/freshness and owner/lifecycle authentication execute.
  Synthetic Editor demand is bound to the actual controller PID/start ticks.

These are 27 passed case groups, not an overall suite PASS or real integration.

## Classified stop

ensureCurrent exceeded its 30-second scenario ceiling (suite elapsed 50,826 ms).
No terminal PASS receipt was emitted for that scenario. Its log records FRESH /
SCOPED_CONTENT_VERIFIED / disposition=current, then provider_ready. The test
incorrectly waits for provider_state=ready AND the transient last_event value
adapter_startup_snapshot_current. Coordinator:1535 later sets last_event to
provider_ready; thus the test can miss its conjunction despite completed startup.

This is an observer-condition defect identified from source/logs, not proof that
the unchanged-startup scenario passed. startupFailure and probeRead were not run
after this first unexpected failure. No further code repair or retry occurred.
The scenario watchdog stopped its own controller. Coordinator's retained log
confirms last_editor_lease_gone and coordinator_stop exit_code=0 afterward.

Earlier two fixture failures and same-scope compact-layout reassessment are
preserved in FIX-F1-F2-CHECKPOINT.md and the original artifacts. The final layout
guard covers full native/script/state/build-publication paths, worst-case PID/UUID
suffixes, <=258 characters here; it uses only the repository-owned root and never
falls back to another drive or modifies production paths.

## Bounded next proposal

Repair only the test's wait condition: observe retained startup reconciliation
evidence together with stable provider/adapter state, rather than a transient
last_event conjunction. Preserve the current timeout receipt. Execute ensureCurrent
once, then startupFailure and probeRead once each only if the prior scenario passes;
<=30 seconds per child, <=180 seconds aggregate, first unexpected failure stops.
Do not rerun the 27 unchanged passed groups. Then one targeted F1/F2 child Verifier
repair review, no full audit. No product change, successor reseal or broad regression
is needed for this proposed observer repair. Any necessary expansion returns to User.

Current task: cdb-v0.3-p0-s45-adapter-snapshot F1/F2 repair
Current status: PARTIAL / observer timeout classified; 27 groups PASS
Next notification: WAITING_FOR_USER_DECISION
Next action: approve the test-only waiting-condition repair and bounded remaining checks
Human decision or authorization required: that single correction/attempt group;
commit/export/delivery and real-environment acceptance remain separate

## Authorized continuation and latest stop

User approved the waiting-condition correction and sequential remaining checks.
Only the harness changed. ensureCurrent now waits for ready/watching plus retained
FRESH/current startup evidence. A byte offset is captured before each Ensure, so
the auxiliary-loss restart cannot reuse the first startup's evidence.

`.artifacts/t/a6561f/result.json`: PASS, 11,517 ms; both unchanged and auxiliary-loss
cases completed with zero builds and unchanged index bytes. Total passed groups
are now 29, reusing the prior 27; the earlier timeout receipt remains untouched.

`.artifacts/t/e94abc/result.json`: FAIL, 3,717 ms, no timeout. startupFailure reached
failed state, one attempt, zero completions, old-index byte retention, error-present
and empty-pending assertions. Its log assertion then expected UNKNOWN /
SOURCE_VALIDATION_UNAVAILABLE, but observed STALE / SOURCE_CHANGED / queued, followed
by invalid-UTF8 build failure. This scenario has no terminal PASS receipt.

Canonical inspectSnapshot detects changed bytes before decodeSource throws; its
existing final stale precedence chooses SOURCE_CHANGED. This is a test expectation
mismatch, not evidence requiring a production change. Owned fixture cleanup ran;
the recorded Coordinator/worker/Provider PIDs were absent at the post-run check.
No generic process cleanup or external process control occurred.

Per the approved first-unexpected-failure stop, probeRead and child repair review
were not started. Correct only startupFailure's expected startup log to
STALE/SOURCE_CHANGED; keep all failed-state, single-build and retention assertions.
Keep the separate UNKNOWN validation-budget assertion in probeRead. Proposed next
envelope: startupFailure once, then probeRead once if prior PASS, <=30s each and
stop on first unexpected failure; targeted F1/F2 review only after stable evidence.
No replay of the 29 passed groups, product edits, reseal, commit or export.

Current status: PARTIAL / 29 groups PASS; startupFailure expectation mismatch
Next notification: WAITING_FOR_USER_DECISION
Human decision: test-only expected-log correction and the two bounded checks above
