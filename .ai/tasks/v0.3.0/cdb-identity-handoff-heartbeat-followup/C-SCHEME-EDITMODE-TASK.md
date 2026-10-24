# C scheme focused EditMode acceptance

Date: 2026-10-24. Status: PASS / HUMAN_REPORTED.
Authorization: human approved focused EditMode and selected manual project
opening and test execution. No agent-owned Unity process is authorized.

## Execution boundary

- Project: `<repository-root>/UnityValidationProject`, where this task's
  repository root is the existing `.worktrees/cdb-identity-handoff-heartbeat-followup`
  checkout. Do not use the primary checkout or a consumer project.
- Editor compatibility: LINE, Unity 2022.3; human owns Editor selection.
  Project metadata declares 2022.3.47f1. Record the actual Editor version.
  Stop if an upgrade or tracked-project conversion is requested.
- Evidence: focused development Unity compilation / EditMode only.
- Purpose: run the three new operational observation tests and the directly
  relevant existing 30-second Manager freshness test family.
- Execution: Unity Test Runner, EditMode, selected tests only; one initial
  batch, no full suite, no unmodified-success rerun.
- Expected duration: tests normally under one minute after compilation;
  maximum observation window ten minutes including import/compilation.
  An import/compile error or test failure ends this attempt; retain evidence.
- Ownership: human opens/runs/closes the Editor. At timeout report the current
  state and preserve the Editor; no automatic process termination.
- Explicitly excluded: consumer reference switching, Package export, commit,
  install/repair/restart/uninstall, real MCP calls and idle acceptance.

## Exact selected tests

Under `Rice.AICodedb.Editor.Tests`, select only:

1. `AICodedbEditorLifecycleTests.OperationalObservationCadence_CoalescesAtMostOnePendingRequest`
2. `AICodedbEditorLifecycleTests.OperationalObservationAcceptance_AllowsAuthenticatedNonReadyStates`
3. `AICodedbEditorLifecycleTests.OperationalObservationSource_IsReadOnlyAndDoesNotEnsureRuntime`
4. `AICodedbManagerUiTests.ManagerReadyFreshness_SharedAcrossDisplayCacheAndExpiry`
   (all six parameter cases: 0, 30, 30.001, 31, 120, -1 seconds).

Namespace: `Rice.AI.Codedb.Editor.Tests`.
Expected leaf-case count: nine. The four method names can also be used as a
semicolon-separated Unity testFilter if a later separately approved CLI route
is chosen; the current owner has selected manual execution.

## Preflight and evidence

Before human execution, corrected one source-test extraction boundary: stop
the inspected read-only worker at the following `ConnectWorker` declaration,
so the test does not accidentally inspect that adjacent reconnect method.
This preserves the forbidden-call assertions. No production change occurred
in this acceptance preparation.

Static source-boundary preflight: PASS. Scoped diff whitespace check: PASS.
These results are not Unity compile or EditMode evidence.

Frozen source hashes (SHA-256):

| Package-relative file | Hash |
| --- | --- |
| Editor/AICodedbSupervisorBridge.cs | 5bf31347fd9f1c9017bfaf8fc847214e4f861b9ceaabc71c5fe7658d90dfd1fc |
| Editor/AICodedbEditorLifecycle.cs | 863135756fc6b73239207f15ec5f9576f55b1d4704f2692f87cb22db96bfcf89 |
| Tests/Editor/AICodedbEditorLifecycleTests.cs | d95eea0765c184bd10f13280b1735bf08ae4507b705581129816162de5ec36e6 |
| Tests/Editor/AICodedbManagerUiTests.cs | 4baef2983504fb2f5608de8dfea0a04c154673a6d4a919f65b4d8b05c96cc0db |

## Human return

Report actual Editor version, compilation outcome and the nine test-case
outcomes. On failure retain the first complete failure message/stack and stop
without retry. Export Test Runner XML if available under the validation
project's `Logs/` directory; raw evidence remains separate from concise task
records. All-pass evidence closes only this selected development test gate;
full read-only behavior, asynchronous cancellation/publication behavior and
real Manager cadence remain limited to the coverage actually executed.

## Result

2026-10-24: human reported "testrun 都通过了" in response to the exact
selected test handoff. The requested nine cases are recorded as PASS on that
human Test Runner report; the agent did not rerun the tests. Actual Editor
version and raw XML were not provided or independently inspected. Do not
infer full-suite, real idle behavior, consumer, MCP or release acceptance.
