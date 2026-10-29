# Ready observation deadline verification

Date: 2026-10-29. Status: NOT_ACCEPTED / original findings remain open.
Role: read-only Verifier; only this report was written. Coder was stopped before
review. No source edits, test reruns, Unity, MCP, real pipe/PS or Test8 operation.

## Snapshot admission

All four hashes in SOURCE-SNAPSHOT.json match the current files. The production
diff contains only SupervisorBridge.cs, ManagerWindow.cs and the project
Supervisor mjs. Existing history/untracked state was preserved.

## Consolidated findings

### F1 — P1 / BLOCKER: required unconfirmed semantics are still absent

This is the original reported Starting failure, not a new audit topic.
Lifecycle.cs:1045-1052 still publishes the earlier management-only product when
the paired runtime request fails. RefreshIntegrationStatusAsync at :1571 simply
returns false for request failure; RecordOperationalObservationFailure at :3439
records diagnostics only. IntegrationObservation.cs:44 accepts any newer
management-only observation even when its product is Starting. ManagerWindow.cs
:781-783 and :813-815 still replace expired/rejected Ready with CreateStarting.
Therefore a timeout, runtime-unobserved result, or freshness expiry can still
appear as backend Starting rather than an explicit unconfirmed current state
with retained historical truth. TASK required behavior 4 is not implemented.

### F2 — P1 / BLOCKER: 15 seconds bounds IPC, not the complete attempt

The request deadline is created inside SendCommandWorker at Bridge.cs:2171 after
identity/protocol work; SendPipeRequest then creates a separate fresh 15-second
deadline at :2832. No common deadline is passed into lifecycle acceptance.
RefreshIntegrationStatusAsync can fall back to direct PS (:1564) and always
awaits removal preflight for CURRENT observations (:1581) before publication
(:1585). Those materializer reads retain ReadTimeoutMilliseconds=120000
(HostPayloadMaterializer.cs:32). The periodic path has no new attempt CTS or
expiry acceptance predicate. ManagerWindow.cs:664 merely substitutes another
independent 15-second Task.Delay for its old 5-second wait, so Manager can still
cancel an otherwise valid 15-second exchange before its required preflight and
acceptance finish. TASK required behaviors 1, 2, 7 and 8 and INTERFACES.md's
complete-attempt claim are not established.

### F3 — P1 / BLOCKER: required compiled/transport evidence is missing

The saved PASS receipt is attributable, but isolated-observation-deadline.mjs
:10-27 only matches source text and repeats remaining-budget arithmetic. It does
not execute production queue/coalescing, C# pipe IO, PS classification, cancellation,
late acceptance, failure presentation, freshness or management-fact scenarios.
It is static evidence, not assembled/transport evidence. No changed C# compile or
strict serialization closure was run. RESULT.md honestly discloses those NOT_RUN
gates, but its L0_PASS/implementation-complete status cannot close the task's
explicit L0 compilation and L1 acceptance promises. No new execution was run by
Verifier because unchanged reruns and live transport were outside this review.

### F4 — P2 / FOLLOW-UP within F2: coalescing uses the first caller's deadline

Node queryRequestKey excludes observation_deadline_epoch_ms (:2322), while
queueQuery returns the first entry's promise (:1198-1199) and executes its captured
request. runMaterializer (:2253-2258) kills the shared classifier using that first
request's remaining time. A second overlapping caller arriving near the first
caller's expiry has a fresh valid budget but shares the first child's imminent
timeout. An already expired queued request is still allowed to spawn with a
1 ms cap (:2255). Textual exclusion of the field proves neither independent
caller lifetime ownership nor safe shared classifier cancellation. This is a
concrete adjacent scenario for the same deadline/coalescing closure, not a
request for a new protocol or wider ownership redesign.

## Confirmed source improvements and limits

The observation exchange constant is 15000 ms; pipe Connect remains 1500 ms.
Manager's literal 5000 ms cutoff is removed. Node ObserveIntegration child cap is
the remaining request time capped at 15000 ms; mutation child cap remains
15 minutes. These source facts and recorded Node parse/diff checks are useful
partial evidence. They do not close F1-F3 or demonstrate real startup latency.

No findings were sent to Coder and no repair was requested. Return this batch to
User/Planner for disposition. No commit/export/delivery or real acceptance gate
was performed.

---

# Second verification — bounded F1-F4 repair

Date: 2026-10-29. Latest status: PARTIAL_PASS / F2_OPEN / NO_DELIVERY_ADMISSION.
This section supersedes the first-round disposition above without deleting its
history. The second Coder was stopped before review. Review is limited to F1-F4
and their immediate regressions. Only VERIFICATION.md was written; no source
changes, repair requests, suite reruns, Unity/MCP/Test8 or process operations.

## Stable evidence admitted

- All 14 SOURCE-SNAPSHOT.json hashes match. All 37 C# source hashes in the final
  transport consumer-input.json match current source. The final Node/PS hashes
  and consumer-result.json digest also match transport-03/result.json.
- ready-repair-compile-03/result.json records STATIC_COMPILE PASS for Editor and
  affected test compilation. This is compiler evidence, not NUnit or Unity.
- transport-03/result.json and consumer-result.json record actual compiled C#
  NamedPipe -> production Node dispatch/queue -> production PS classification.
  The fixture replaces lower installation/prerequisite/configuration and
  coordinator facts and the Application native boundary. Its source confirms
  these substitutions; it does not substitute the production pipe, dispatch or
  classifier logic. It contains direct cache/display/reader assertions in the
  compiled consumer as well as transport scenarios.
- Recorded successful slow observation: 2340 ms. Queue-budget failure: 15004 ms.
  Exchange timeout: 15013 ms. Independent bounded preflight cancellation: 1524 ms.
  These isolated timings are not live startup/performance or sustained Ready
  evidence. transport-01's failed history-field expectation is retained; it was
  corrected from Detail to DiagnosticDetail before the final run.

## Original finding disposition

### F1 — CLOSED at source and isolated-consumer boundary

Lifecycle.cs:1778 introduces an unconfirmed outcome without replacing accepted
integration/runtime high-water or terminal evidence. The original Ready runtime
time is retained separately. TryPublishIntegrationObservation (:2936 onwards)
maps management-only Starting to ObservationUnconfirmed while accepting real
missing-prerequisite/configuration/uninstalled facts through their existing
product paths. A paired authenticated Starting retains its backend meaning.
ManagerWindow.cs:774-822 converts expired/rejected Ready into unconfirmed current
state with historical time; StatusSnapshot.cs:190-195, :395-400 and :446 onwards
distinguish Checking, actual Starting and State unconfirmed. Persisted coarse
Ready/Starting alone no longer proves current runtime readiness.

The final consumer exercises initial Checking, authenticated Starting, paired
Ready, failure history, management-only Starting, missing prerequisite/config,
freshness expiry, terminal survival, cursor/identity rejection and action history.
Clock/negative-lifetime and selection guards are synthetic as declared. Actual
initial-open/reopen/Play UI scheduling is NOT_RUN and remains a later human gate;
this does not reopen the source/isolated F1 repair.

### F2 — PARTIALLY REPAIRED, remains P1 / BLOCKER for the frozen contract

The original renewed-budget defect is repaired: lifecycle owns the admission
deadline before dispatch; Bridge uses its absolute deadline; Connect uses
min(1500 ms, remaining); fallback and awaited removal preflight receive the same
token/remaining time; final publication rechecks lifetime, selection and original
runtime freshness. Manager now awaits lifecycle without its own earlier timer.
The async refresh wrapper races completion against the attempt token so owned
output drain cannot hold its outward wait beyond expiry. The original 10 s
cadence, 5 s heartbeat scheduling, 30 s Ready freshness and mutation timings are
preserved.

Two original closure requirements remain open:

1. Synchronous reconcile still waits for the existing ProcessRunner to return.
   ProcessRunner.cs:2248-2258 performs output drain after cancellation; :270 and
   :2316-2322 allow up to 1000 ms for that drain. Lifecycle.cs:975-1000 does not
   apply the async wrapper's outward timeout race to this synchronous owner.
   Deadline/acceptance protection is present, but strict complete-attempt outward
   termination within 15000 ms is not established for reconcile. This is disclosed
   in INTERFACES.md and REPAIR-RESULT.md and must not be called fully closed.
2. The final consumer runs real exchange and bounded preflight separately, and
   invokes actual RefreshIntegrationStatusAsync only with already expired
   admission. It does not execute the complete normal lifecycle composition of
   IPC/fallback, awaited preflight and final acceptance. Thus the newly shared
   ownership across that composition has source support but lacks the required
   assembled execution evidence. Real selection change is also NOT_RUN; the
   current negative selection assertion passes a false acceptance predicate.

This is one remaining original finding, not a new audit. Concrete next route:
User/Planner must settle whether the frozen 15-second outward-return promise
remains strict or explicitly accepts a separately bounded output-drain tail.
Then a bounded Coder/evidence slice should address only that chosen boundary and
execute the missing lifecycle composition with its timeout/late-acceptance case.
No broad runner/uninstall redesign or full audit is required by this review.
Until that disposition and evidence exist, do not claim complete lifecycle PASS
or advance this candidate to exact delivery/human acceptance as task-complete.

### F3 — CLOSED for the original absent compiler/transport evidence

The first implementation's source-regex harness is no longer the sole evidence:
final C# compilation and actual C#->Node->PS transport are attributable to the
stable snapshot. The observed >1500 ms success, actual timeout/queue behavior,
overlap, classifier counts and production-reader/cache assertions directly close
the original absent-evidence finding. The missing full composition is tracked
once under F2 above; it prevents a whole-task L1 claim. Unity/NUnit/Provider/MCP/
Test8 and real callback/scheduler acceptance remain NOT_RUN, not implied PASS.

### F4 — CLOSED at the shared-operation/isolated transport boundary

Node queueQuery now creates an operation-owned deadline at admission (:1210),
rejects expired entries before running them (:1241), and passes the remaining
operation budget to ObserveIntegration's child (:1684-1693, :2256 onwards).
The shared classifier no longer inherits the first caller's deadline. Per-caller
Bridge/lifecycle deadlines still bound their wait/acceptance; canceling one pipe
caller does not terminate the classifier serving another caller. The final
overlap scenario cancels the first caller, lets the later caller succeed and
records one classifier. Queue/child remaining-time and timeout/no-retry cases
also passed. No new backend cache/pending protocol or shared-daemon stop was used.

## Stop and disposition

F1, F3 and F4 are closed within the stated evidence classes; F2 remains the sole
original blocker. No additional full-audit findings were opened. The Coder's
reported approximately three-minute overrun of its 60-minute budget is preserved
in REPAIR-RESULT.md; this review did not extend that budget or run more work.
Return this batch to User/Planner for the bounded F2 route decision. Verifier
stopped. No commit/export/delivery or live acceptance occurred.

---

# Final F2-only verification

Date: 2026-10-29. Status: F2 CLOSED WITH DECLARED ACCEPTANCE BOUNDARIES.
This is a limited re-review of the original F2 finding and its immediate
regressions. Earlier sections remain intact. No source edits, suite reruns,
Unity/MCP/Test8 operations, or repair requests were made.

## Snapshot and evidence admission

All 17 entries in the updated SOURCE-SNAPSHOT.json match the current files.
The pinned `ready-f2-compile-01/result.json` is STATIC_COMPILE PASS. The final
`f2-08/consumer-result.json` is `ASSEMBLED_F2_LIFECYCLE_ISOLATED` PASS with six
checks; it declares `unity=0` and `provider=0`. Its fixture uses production
compiled C# lifecycle/Bridge, production Supervisor IPC and production
PowerShell classifier, while lower installation facts, coordinator state and
the Application boundary are synthetic. No native Unity process is implied.

## F2 finding disposition

### Strict outward reconcile boundary — CLOSED for the frozen contract

`AICodedbObservationAttempt.RunRead` now races each synchronous reconcile read
against the attempt-owned token and absolute deadline. The management read and
awaited removal preflight both use this handoff. At expiry, the caller returns
without waiting for the owned ProcessRunner's existing output drain; a fault is
observed by continuation and the detached read has no publication path. The
reconcile worker's catch/publish path and `CanAcceptObservation` recheck attempt
lifetime, revision, selection and identity before publication. This closes the
previous 1000 ms drain-tail blocker under the accepted contract: the drain may
continue privately, but cannot extend the lifecycle return or publish facts.

### Composed production evidence — CLOSED at the isolated boundary

Final f2-08 exercised the required production chain: IPC observation, lifecycle
removal preflight, and final Ready acceptance. It also exercised a shared delay
across observation and preflight, measured 15007.0322 ms, returned false and
displayed ObservationUnconfirmed; the small scheduling overshoot is expected
around an absolute deadline and does not represent a renewed budget. The
activation_epoch mutation during delayed preflight rejected final publication
and displayed unconfirmed. These directly close the requested cross-stage and
late-selection cases for this source/assembled evidence class.

## Immediate regression review

No immediate regression was found in the frozen scope. Existing mutation,
lease, shutdown and ProcessRunner ownership remain unchanged. The normal
production IPC -> preflight -> Ready path passed, while timeout and changed epoch
paths refused late publication. Updated interfaces explicitly keep the 10 s
cadence, 5 s heartbeat scheduling, 30 s runtime freshness and 1500 ms connect
sub-limit.

## Remaining boundaries

The f2-08 fixture does not run native Unity callback scheduling, Play/reopen,
real machine prerequisites, Provider/MCP, Test8, consumer acceptance,
performance or release gates. It does not separately compose direct Supervisor
fallback; that branch retains the same attempt-owned read path but remains
unrun. These are declared NOT_RUN gates, not F2 failures or inferred passes.

F2 is therefore closed for source and assembled transport/lifecycle evidence;
do not claim Unity/Test8 or release acceptance from this review. No commit,
export or delivery admission was performed. Verifier stopped.
