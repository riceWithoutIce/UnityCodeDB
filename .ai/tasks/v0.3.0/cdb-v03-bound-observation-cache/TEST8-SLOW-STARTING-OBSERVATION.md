# Test8 slow Starting observation — 2026-10-28

Status: COMPLETE / READ_ONLY_DIAGNOSIS; human subsequently reports Ready.
This is a new live acceptance observation, not another source repair or release acceptance.

## Human observations and identity

- First report: no compilation error, Manager remains Starting; screenshot:
  `C:/Users/admin/AppData/Local/Temp/codex-clipboard-54742c10-9a0a-4a25-8f78-34474534bad2.png`.
- Follow-up: "现在ready了，staring 时间看起来过长了"; screenshot:
  `C:/Users/admin/AppData/Local/Temp/codex-clipboard-3d7b79ac-6076-4365-9195-2876faab6d5e.png`.
  It shows Ready, selected poc.52 instance, and independent Background cleanup Pending.
- Consumer: `G:/RiceProgram/Test/CodedbTest/CodedbTest_8`.
- Delivered Package: `G:/RiceProgram/Test/CodedbTest/Packages/eebb46c-poc52-bound-observation/com.rice.ai-codedb`.
- Source commit: `eebb46c3b1ed2094b44d3e4e59eae2197b7b3b64`.
- Selected instance: `304a3819f4544037b837b5b9a71ed702`;
  activation epoch: `4fa09a704e6e48d9870904455fa5c747`.
- Diagnosis used the existing source checkout and existing consumer/log files only.
  No Unity UI/CUA/MCP/IPC invocation, process scan/control, Install/Repair, test rerun,
  consumer write, commit, export or new delivery was performed.

## Existing live evidence

Times below are UTC; local time is UTC+8.

- Existing supervisor-events.jsonl records supervisor_started at `2026-10-28T13:56:53.988Z`.
- Existing coordinator-state.json: provider_state=ready,
  provider_ready_at_utc=`2026-10-28T13:56:56.973Z`, adapter_state=watching,
  adapter_worker_state=ready, last_event=provider_ready.
- Existing supervisor-state.json read at this diagnosis: publication_phase=listening,
  readiness_state=core_ready, reason_code=COORDINATOR_OPERATIONAL,
  coordinator_failure_category=NONE, selected/target generation=poc.52;
  updated_at_utc=`2026-10-28T14:00:39...Z` in the first field-filtered read.
  These are persisted observations, not a fresh authenticated product query.
- Existing `C:/Users/admin/AppData/Local/Unity/Editor/Editor.log` contains 15
  CODEDB_IPC_DIAGNOSTIC timeout records for materialize/ObserveIntegration.
  First request began `13:56:54.1052934Z`; last recorded request began
  `14:04:02.2178189Z`: failures span about 7 minutes 8 seconds.
  The last record has stage=read, elapsed_ms=1500.321,
  connect_ms=0.051, write_ms=0.072, read_ms=1500.197, received_bytes=0.
  The first has elapsed_ms=1505.888, received_bytes=0.
  Reconcile emits these as warnings at AICodedbEditorLifecycle.cs:737;
  absence of a red compilation error does not imply no operational warning.
- The log contains substantial NUL padding. A bounded FileStream read of at
  most 16 MiB, followed by removal of NULs, recovered the existing text.
  A prior inefficient Get-Content tail reader was cancelled; no Unity/backend process was touched.
- User's second screenshot proves eventual displayed Ready. Neither screenshot
  supplies a precise first-Ready timestamp, so total startup latency is not measured.

## Confirmed source chain and attribution limit

1. `AICodedbSupervisorBridge.cs:464` sets ConnectionTimeoutMilliseconds=1500.
   `SendPipeRequest` at :2813 uses it for connection, then at :2820 also
   establishes a 1500 ms deadline shared by request write and response read.
2. `codedb-project-supervisor.mjs:1676` handles ObserveIntegration as a queued
   query. It captures one runtime status, awaits runMaterializer, and only then
   returns the classification with that exact captured status.
   `runMaterializer` at :2232 starts a PowerShell process and has a separate
   15-minute child execution bound. This is not a lightweight status-only reply.
3. `AICodedbEditorLifecycle.cs:1045` performs that paired request in initial
   reconcile. On failure, :1048 publishes the preceding management product
   with absent runtime evidence and returns a warning. Periodic refresh at
   :1554 returns false for an unsuccessful response. Neither creates Ready.
4. Manager consumes the lifecycle cache. `AICodedbStatusSnapshot.cs:211`
   emits "No project status observation is currently in flight." for the
   idle Starting fallback. That wording does not prove the backend is starting.

Confirmed immediate fault: real observation requests exceeded the 1.5-second
response deadline, although connect/write completed, repeatedly preventing
acceptance of product observations. The server-side queued/PowerShell work and
client response budget are mismatched. Exact queue wait, PowerShell startup,
classification duration, and the eventual successful request have NOT been
measured; do not attribute all delay to a single server phase or assert a hang.

The prior assembled 61-check result remains valid for its declared isolated
producer/reader/cache/Manager scenario. `assembled-consumer.cs:91` reads saved
packets and calls production parsing/publication; it does not exercise the
production C# NamedPipe exchange deadline. It cannot establish live startup latency.

## Proposed bounded follow-up, not implementation authorization

- Objective: timely bounded observation through the real Bridge/Node/PS path,
  plus truthful presentation of failed/unconfirmed observation while retaining
  exact evidence binding and all Ready freshness/identity gates.
- Inspect only observation transport/query scheduling and its lifecycle/Manager
  failure projection. Separate connection and classification-response budgets
  or use a bounded pending/completion observation contract; choose the narrow
  route before editing. A global timeout increase is not an established fix.
- Add directly affected isolated transport evidence: classification completion
  beyond 1500 ms, actual bounded completion/cancellation, late-result rejection,
  same-response runtime binding, and explicit failure presentation. Use an
  existing owned fixture; live Test8/Unity remains human controlled.
- No additional retries, freshness extension, forced Ready, reinstall, generation
  change, Test9, consumer modification, commit/export/delivery, or release claim.
- Preserve original source/isolated evidence and these live failures. Eventual
  Ready does not close slow-start convergence. Background cleanup Pending,
  lease-loss, Test7 migration, exit/Play, F1 and release gates remain separate.

Current task: Test8 slow Starting read-only diagnosis.
Current status: COMPLETE / OBSERVATION_TIMEOUT_CLASSIFIED; eventual Ready human-confirmed.
Next notification: User / UnityCodeDB v0.3 Planner.
Next action: decide the bounded observation transport and failure-presentation repair route.
Human decision or authorization required: new repair envelope before source edits or new execution.

## User disposition — defer repair until current testing is complete

User instruction: "嗯 ready 这部分我们需要处理，我们先记下，把当前需要测试的内容完成后，再进行ready的修复".

- Disposition: DEFERRED / REPAIR_AFTER_CURRENT_TESTING. This is a sequencing
  decision and acknowledgment that the issue needs treatment, not acceptance of
  the latency as correct behavior and not authorization to start repair now.
- Preserve the timeout evidence and eventual human-confirmed Ready. Do not
  investigate further, add diagnostics, tune budgets, or change source/consumer
  state while completing current tests.
- Current Test8 human evidence: no compilation error reported; initial Starting
  followed by eventual Ready. Persistent Starting is not the terminal result.
  Startup latency remains unresolved; full runtime/release acceptance is not implied.
- Continue the current candidate's bounded human acceptance. The next adjacent
  display check is closing/reopening only the Manager window while leaving Unity
  open, then reporting the displayed state and any new warning/error. Agent UI,
  automated launch, MCP, mutation actions and process operations remain excluded.
  Do not replay completed Test6 one-shot MCP or Manager/Play tasks against Test8.
- Once current testing is consolidated, return to the separately scoped Ready
  convergence repair above. No automatic implementation, commit/export/delivery,
  new install, or expansion into independent deferred gates is included.

Current task: current Test8 candidate human acceptance.
Current status: IN_PROGRESS / INITIAL_READY_HUMAN_CONFIRMED; slow convergence DEFERRED.
Next notification: User performing the bounded Manager display check.
Next action: finish and consolidate current tests before Ready repair.
Human decision or authorization required: human test result; Ready repair remains deferred.

## Human Manager close/reopen result — 2026-10-28

User report: "关闭重开manager 也是长时间 staring之后ready了".

- The requested Manager-only close/reopen observation is complete. Human reports
  prolonged Starting followed by Ready. Do not repeat this check to obtain a
  faster result or start the deferred repair.
- Starting screenshot:
  `C:/Users/admin/AppData/Local/Temp/codex-clipboard-a3c53099-7449-46cb-8089-bd5e7ff9649e.png`.
  It shows CodedbTest_8 / Starting, selected instance poc.52, Host payload Checking,
  an authenticated Supervisor operational observation not yet available,
  Coordinator startup NOT_EVALUATED, and Background cleanup Pending.
- Eventual Ready screenshot:
  `C:/Users/admin/AppData/Local/Temp/codex-clipboard-4d31e45c-00b2-4330-9f97-1c95be94e8f8.png`.
  It shows Ready, Host payload OK / Last verified, selected instance poc.52,
  Coordinator startup NONE, terminal convergence failure not retained, and
  independent Background cleanup Pending.
- Evidence verdicts: eventual Ready HUMAN_CONFIRMED; immediate retention of
  Ready on window reopen NOT_OBSERVED; slow convergence REPRODUCED_BY_HUMAN.
  Exact duration NOT_MEASURED; presence/absence of new Console warnings/errors
  NOT_REPORTED. Screenshots do not establish backend restart, authenticated
  continuity, MCP functionality, or that this occurrence has the same root cause
  as the earlier logged IPC timeouts. No additional log/source diagnosis was run.
- Keep both startup and Manager-reopen occurrences under the deferred Ready
  convergence issue, with trigger and evidence distinguished. This is issue
  grouping, not a confirmed common-cause attribution or a clean acceptance PASS.
- The initial-open and Manager-reopen observations are collected. This does not
  mark all current tests or independent Play/MCP/lease/release gates complete.

Current task: current Test8 candidate human acceptance.
Current status: MANAGER_REOPEN_OBSERVATION_COMPLETE / EVENTUAL_READY / SLOW_CONVERGENCE_DEFERRED.
Next notification: User / UnityCodeDB v0.3 Planner.
Next action: consolidate this result with remaining explicitly scoped tests;
finish current testing before scheduling the Ready repair.
Human decision or authorization required: no repeat of this observation;
Ready implementation remains deferred under the user's sequencing decision.

## Human Play-exit occurrence — 2026-10-28

- User reports Enter Play and Exit Play normal, without hang or error, but
  Manager remains Starting after returning to Edit.
- Screenshot: `C:/Users/admin/AppData/Local/Temp/codex-clipboard-13b458f1-be93-41a1-a9e1-ccf25187c8c4.png`.
- Detailed verdict and consolidated current-test result are in
  TEST8-HUMAN-ACCEPTANCE.md. Post-Play recovery is NOT_PASSED; unlike the earlier
  two occurrences, subsequent Ready has not been reported. Exact elapsed time
  is not provided. Do not infer an exhausted measured 120-second budget.
- Preserve this distinct trigger under the Ready convergence/recovery follow-up;
  common cause with initial/reopen delays or earlier IPC timeouts is unconfirmed.
- The currently arranged human checks are collected with an open recovery
  defect. Stop the Play scenario without waiting extension/retry. No new log
  reads, source investigation, implementation or live operation was performed.
- Next route: consolidate results with User/Planner and align the bounded Ready
  repair. The user's sequencing prerequisite (finish these current checks first)
  is now met; no source repair or new execution begins in this result-recording turn.

## User activates cause analysis after current checks — 2026-10-28

User requests cause detection first, followed by discussion of treatment, because
all three triggers affect acceptance. The read-only diagnosis is complete in
READY-CAUSE-ANALYSIS.md, with a preserved sanitized snapshot and exact delivered
file bindings. It identifies repeated response-deadline failures before/after
Play and the management-Starting publication path; exact per-trigger cache
attribution and server-phase timings remain limited. This supersedes the earlier
pause on investigation, while retaining the separate implementation decision.
No new live reproduction, source repair or operational retry was performed.

Current status: READ_ONLY_CAUSE_ANALYSIS_COMPLETE / READY_REPAIR_DISCUSSION_PENDING.
Next action: discuss the contracts identified in READY-CAUSE-ANALYSIS.md before
freezing and authorizing a bounded repair.
