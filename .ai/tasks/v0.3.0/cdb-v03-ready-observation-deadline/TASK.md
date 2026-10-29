# Task: cdb-v03-ready-observation-deadline

Date: 2026-10-28. Status: SOURCE_AND_ISOLATED_PASS / UNITY_ACCEPTANCE_DEFERRED.
Workflow: codedb-workflow-v2 revision 2.7. Review mode: GUARDED.
Proposed route: one bounded Coder, stable result admission, then one read-only
Verifier limited to this task and immediate regressions. Delegation for this
new task is PENDING_USER_APPROVAL; no child was started or messaged.
Execution mode on approval: FAST_SUBAGENT / single writer / depth one, source
and isolated evidence only. Later real Unity acceptance is a separate human gate.
Model/reasoning: inherit main session configuration, no override; user's earlier
UI confirmation is gpt-6.1-sol / Max, not independent tool attestation.

## Requirement and accepted decisions

The current Test8 candidate repeatedly shows long Starting on initial open,
Manager reopen and after Play exit, obstructing acceptance. Human Enter/Exit
Play themselves worked without hang/error. Read-only diagnosis established
response-read timeouts and a management-only Starting publication path.

Read the predecessor READY-CAUSE-ANALYSIS.md and READY-REPAIR-DESIGN.md under
../cdb-v03-bound-observation-cache. Preserve them and their historical evidence.
User accepted existing-path repair and separate observation/product semantics,
then accepted this timing combination:

- connection sub-limit: 1500 ms;
- total observation-attempt budget: 15000 ms, inclusive of nested waiting;
- nominal observation cadence: 10000 ms;
- current Ready evidence freshness: 30000 ms from original runtime observation.

The latest agreement settles design/timing; this task card is the concrete
implementation envelope for final execution/delegation authorization.

## Objective

A bounded complete integration observation can finish beyond the old 1500 ms
exchange limit without an earlier contradictory outer timeout. Initial open,
reopen and Play resume use consistent observation outcomes. Observation failure
does not invent backend Starting, refresh old Ready or lose authoritative
management facts. All exact product/runtime binding and ordering gates remain.

## Identity and protection

Use existing checkout explicitly:
G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission.
Branch codex/install-quarantine-admission; admitted source HEAD
eebb46c3b1ed2094b44d3e4e59eae2197b7b3b64. No new worktree.
Read status and source identity once at admission; preserve current untracked
task/history files and all prior passing/failing receipts. No reset/clean,
staging/commit, export/delivery, push/tag/release/board or cleanup.
Protect immutable Payload~/Generations, all consumer projects (including Test8),
registrations/configuration, runtime/control/instance/lease files and processes.
No Unity/UI/CUA/MCP/Provider operation or real Install/Repair/Uninstall/Upgrade.

## Change allowlist and direct closure

Under com.rice.ai-codedb:

- Editor/AICodedbSupervisorBridge.cs: observation request/exchange budget,
  diagnostics and cancellation; preserve existing ordinary short RPC behavior.
- Editor/AICodedbEditorLifecycle.cs: observation lifetime/outcome, cache acceptance
  and scheduled recovery; keep lease, install/upgrade and shutdown behavior intact.
- Editor/AICodedbIntegrationObservation.cs: directly necessary acceptance predicate
  for management facts versus runtime-unobserved presentation; keep cursors.
- Editor/AICodedbManagerWindow.cs and Editor/AICodedbStatusSnapshot.cs: consume
  shared lifetime and truthful Checking/unconfirmed/history presentation.
- Editor/AICodedbHostPayloadMaterializer.cs: existing product/evidence types only
  if needed to carry observation outcome; no new classifier authority.
- Tools~/codedb-project-supervisor.mjs: ObserveIntegration-only query deadline,
  remaining child budget and existing safe coalescing/cancellation closure.
- Tools~/codedb-integration-control.ps1 and Tools~/codedb-instance-engine.ps1:
  only directly necessary read-specific time validation/outcome transport.
  No global long-operation tolerance change without proving direct caller closure.
- Directly affected existing Editor observation/lifecycle/Manager tests and one
  owned isolated transport/assembled harness under this task. Required new .meta
  files only if new Package test files are needed.

Prefer existing files/types. Declare a necessary new internal timing/outcome
type before adding it, within the same Editor responsibility. Do not duplicate
version, runtime path, generation or instance identity authorities.
Read-only dependencies: direct request queue/process runner, existing compiler
and runtime manifests, predecessor assembled hosts/exact-artifact receipts,
workflow validation/package modules, and the stated source consumers. No broad
repository audit/history scan, new technologies, downloads or dependencies.

## Required behavior

1. One attempt owns deadline/cancellation. Connection, authentication/queue,
   classification, any already-awaited publication prerequisite and acceptance
   consume remaining time; no layer obtains an additional full 15 seconds.
   The exact start/end boundary must be documented before code changes.
2. Manager's independent 5-second cancellation cannot terminate the same valid
   15-second attempt early. Node observation reads cannot inherit the 15-minute
   mutation cap. Preserve ordinary status, mutation and shutdown timings.
3. Success returns immediately. No immediate retry policy or concurrent duplicate
   classifier. Preserve safe coalescing and isolate caller cancellations; do not
   stop a shared daemon or another valid caller's owned work.
4. Actual bound backend Starting remains Starting. In-flight observation without
   sufficient current evidence is Checking. Timeout/failure or runtime-unobserved
   result is unconfirmed with reason, without overwriting accepted historical
   product truth or claiming old Ready as current after expiry.
5. Real authoritative missing prerequisite/configuration/uninstalled changes
   remain accepted even without runtime evidence. Preserve independent integration
   and runtime high-water cursors, terminal evidence and command/action history.
6. Current Ready must satisfy exact pair, selection/owner/epoch/order and existing
   30-second runtime freshness at publication/display. Cache reads do not re-age.
   PS input tolerance and integration-envelope tolerance are distinct domains.
7. Expired/cancelled/foreign/obsolete results cannot publish into a new lifetime.
   Initial open/reopen/Play resume use the same outcome rules; no new UI-triggered
   materializer/reinstall/reconciliation loop.
8. Existing removal-preflight dependency must fit the declared attempt boundary
   while preserving action safety. If that requires architectural decoupling or
   wider uninstall ownership, return the concrete conflict before widening scope.
9. A 15-second deadline is a failure bound, not a startup SLA or proof of sustained
   Ready. Keep 10-second cadence and 30-second freshness; account for 5-second
   heartbeat scheduling and original snapshot age in evidence/limitations.

## Evidence and isolation

L0: changed Node/PS parse checks, directly affected strict-reader/serialization
closure and static compilation with existing manifest-bound compiler/references.
Do not rerun unchanged broad suites or claim Unity/NUnit from static compilation.

Affected L1: owned isolated scenario using actual compiled C# pipe/exchange,
production Node dispatch and PS classification. Saved-packet-only replay does
not establish this transport gate. Disclose synthetic lower prerequisites,
selection/provider facts, clocks and Unity native-host boundaries. No real Test8
reads/writes or RPC; predecessor sanitized evidence is the live input record.

Minimum adjacent scenarios:

- complete paired observation after more than 1500 ms succeeds within its budget;
- deadline includes nested/queue time; no earlier Manager cutoff or renewed child
  budget; timeout is bounded and displayed unconfirmed;
- cancellation, lifecycle/selection change and late response cannot publish;
- overlapping observation requests preserve one classifier/coalesced ownership;
- management-only runtime-unobserved Starting after prior Ready does not create a
  confirmed runtime transition, while real missing-prerequisite/removal facts work;
- original runtime freshness expiry, exact-pair identity/order, preserved terminal
  and action history; initial/reopen/Play consumer paths where isolated boundary
  permits, with explicit real-Unity scheduling NOT_RUN.

Use repo-local .artifacts/tests/cdb-v03-ready-observation-deadline/<run-id> and
task-owned scripts only; establish absolute containment/reparse safety before
writing. Existing installed runtimes/compiler/references only, no download or
fallback installation. Only owned isolated child processes may run/stop with
established ownership; no external process scans/control. Preserve first failures.
Each scenario <=180 seconds; mechanical corrections 2, semantic repairs 2,
independent causes 2; Coder active DEEP_60M, Verifier 30M. On scope/ownership,
architecture, evidence-class or budget conflict, stop with a classified result.

## Ownership, outputs and done

Planner owns this TASK.md and route decisions. Coder owns allowlisted source/tests,
INTERFACES.md (attempt/outcome closure), RESULT.md and SOURCE-SNAPSHOT.json plus
necessary bounded harness/receipts. Snapshot after the Coder stops. Verifier owns
VERIFICATION.md only, reads implementation/tests, reviews declared behavior and
direct regressions, and does not rerun unchanged tests or assign new repairs.
Return consolidated findings to User; stop at closed original findings and
explicit deferred boundaries. No concurrent Coder/Verifier source work.

Done: attributable source/isolated result and stable targeted review, or a concrete
route/evidence blocker. Real initial-open/reopen/Play acceptance, latency SLA,
MCP/lease continuity, Test7 migration, F1, cleanup and release remain separate.
Commit/export/delivery each needs its own later human grant.

Current task: cdb-v03-ready-observation-deadline.
Current status: SOURCE_AND_ISOLATED_PASS / UNITY_ACCEPTANCE_DEFERRED.
Next notification: User in this chat.
Next action: preserve this stable source/isolated result and separately authorize
any native Unity/Test8 acceptance or delivery gate.
Human decision or authorization required: separate authorization for Unity,
Test8, commit/export/delivery; no source repair remains in this task.

## Planner admission after first implementation and review — 2026-10-29

User approved this bounded implementation and sequential delegation route.
One Coder completed and stopped, then one read-only Verifier completed and
stopped. The four SOURCE-SNAPSHOT.json hashes match the current files.

Result is partial implementation, not task completion. F1-F3 remain open:
truthful failure/unconfirmed/history presentation, one complete observation
lifetime including fallback/preflight/acceptance, and required C# compilation
plus actual isolated C# / production Node / PowerShell transport evidence.
F4 is the adjacent coalesced-caller deadline scenario, recorded as P2 FOLLOW-UP.
The saved five-item harness is source-text/arithmetic checking only; it is not
assembled transport evidence. Node syntax and diff checks do not establish the
task's full L0 or L1 gates. INTERFACES.md's complete-attempt claims are unproven.

No post-review repair, commit, export, delivery, Unity/MCP, or Test8 operation
was performed. This section supersedes historical pending-authorization and
implementation-complete descriptions for current route/status purposes.

## Planner admission after authorized repair and re-review — 2026-10-29

User aligned the four-point repair and instructed continuation. The single Coder
repaired within seven production files and stopped. All 14 snapshot hashes and
the final transport source/receipt identities were checked. Final Editor/Tests
static compilation and actual compiled C# NamedPipe / production Node / PS
classification passed. These are isolated evidence, not Unity/Test8 acceptance.

Limited read-only re-review closed F1, F3 and F4 in those evidence classes.
F2 remains the sole original blocker: synchronous reconcile can await the
existing output drain after deadline (up to 1000 ms), and normal complete
lifecycle IPC/fallback + preflight + acceptance composition was NOT_RUN.
F2-ROUTE.md records a concrete recommended strict-15000ms follow-up and the
alternative explicit contract change; neither has been dispatched.

The Coder reported about three minutes beyond DEEP_60M and stopped source/tests
when detected. First failure and this overrun are retained in REPAIR-RESULT.md.
The Verifier completed and stopped without repairs or new suite runs. No
commit/export/delivery, Unity/MCP, real Provider or Test8 operation occurred.
This section supersedes the historical first-round status above.

## Planner admission after strict F2 repair and review — 2026-10-29

The F2-only Coder stopped with the strict 15000ms boundary implemented through
attempt-owned `RunRead`; late output drain cannot publish product, runtime, lease
or lifecycle facts. The assembled f2-08 fixture and pinned compiler passed the
normal IPC -> preflight -> Ready path, cross-stage budget exhaustion and
activation-epoch late-result rejection. The final Verifier confirmed all 17
snapshot hashes and closed F2 within source/assembled evidence. Together F1-F4
are closed within their stated evidence classes.

Native Unity callback scheduling, Play/reopen, real machine prerequisites,
Provider/MCP, Test8, direct-fallback composition, performance and release remain
explicitly NOT_RUN. This result is source/isolated PASS with Unity acceptance
deferred; no commit, export or delivery was performed.

## Strict F2 follow-up authorized — 2026-10-29

User approved F2-ROUTE.md's recommended preservation of strict 15000ms outward
observation lifetime. The existing runner and its safe owned-output drain remain
read-only. One Coder is active for the remaining original F2 only; subsequent
read-only re-review is authorized after its stopped stable snapshot. F1/F3/F4
stay closed in their stated evidence classes. No Test8/live/commit/delivery gate
is authorized. This round is anchored at local 12:14, with 60-minute hard limit;
stop source/tests by 55 minutes to leave time for final attribution records.
