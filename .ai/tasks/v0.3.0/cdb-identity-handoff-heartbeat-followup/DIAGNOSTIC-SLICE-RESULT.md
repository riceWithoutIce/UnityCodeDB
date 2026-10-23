# Diagnostic evidence slice — source and validation preparation

Date: 2026-10-23. Status: SOURCE_IMPLEMENTED /
FOCUSED_EDITMODE_HUMAN_CONFIRMED_PASS / PATH_GATE_PASS /
CORRECTED_IPC_FIXTURE_PASS / EXACT_COMMIT_PASS / EXPORT_FAILED_STOPPED.
Commit e642737 exists; export was attempted once and failed before ZIP creation.
No consumer switch.

## Scope and identity

Task checkout: `<repository-root>/.worktrees/cdb-identity-handoff-heartbeat-followup`.
Base HEAD: `61dcd26383c42766763eca2b885b159725b2f7dc` (detached).
The primary checkout and external CodedbTest_2 consumer were not modified by
this slice. Existing payload differences were preserved and excluded.

Changed product/test files:

- `com.rice.ai-codedb/Editor/AICodedbLifecycleEvidence.cs`
- `com.rice.ai-codedb/Editor/AICodedbEditorLifecycle.cs`
- `com.rice.ai-codedb/Tests/Editor/AICodedbEditorLifecycleTests.cs`

The additions record reconcile epoch, UTC timestamps, source stage, before/after
product state, field validity, and the latest command summary. New reconcile
entry clears prior command and post-admission evidence. Operation identity is
explicitly recorded as unavailable; an action ID is not an operation ID.
This is diagnostic instrumentation, not a heartbeat, retirement, readiness or
Manager-state repair. Latest-command evidence is not a complete operation
history or a cross-layer causal tuple.

## Evidence

- PASS: named-file `git diff --check`.
- PASS: all RecordReconcileStarted callers supply previous product state.
- PASS: validation manifest and lock agree on `file:../../com.rice.ai-codedb`;
  resolving from the manifest directory selects this checkout's Package.
- PASS: the existing test assembly references the Editor assembly, and the
  development manifest enables Package tests.
- Source inspection only: additive schema-1 fields have bounded/null-safe restore
  paths. Old-log serialization compatibility has not been executed.
- HUMAN_CONFIRMED_PASS: the user reported “这几项 test run 都通过” after the
  approved three-method EditMode instructions. This is the human result for the
  declared development-project batch; no automated rerun was performed.
- NOT_PROVIDED: actual Editor version, raw Test Runner XML, execution timestamps,
  duration and independent compiler/import logs. Do not invent these values or
  claim independently inspected execution evidence.
- NOT_RUN in this slice: real consumer/MCP observation and release acceptance.
- DEFERRED: L0 execution; no applicable standalone evidence-counter harness was
  identified. No replacement harness will be created inside this slice.
- FAIL: one `powershell.exe -NoProfile -ExecutionPolicy Bypass -File
  com.rice.ai-codedb/Tests~/test-codedb-package-boundary.ps1
  -PathProvenanceOnly` invocation, exit 1. The Package text gate rejected a
  pre-existing fixed drive path in `Tests~/test-codedb-supervisor-ipc-diagnostics.ps1`
  at line 185, used as an invalid-input redaction sample. The file matches HEAD
  `61dcd26`; this diagnostic slice did not introduce the literal. No rerun or
  source repair followed. This supersedes the earlier incorrect NOT_APPLICABLE
  assessment: the current workflow requires this gate for Package text changes.
  This is a test-fixture/path-policy conflict, not an environment dependency
  failure, real private-path disclosure, or evidence that production IPC failed.

Earlier delimiter scanning was not a C# compiler; its test-file mismatch also
occurred in unchanged HEAD and is inconclusive. Earlier temporary Roslyn-harness
creation commands were rejected before execution; that route is closed.
A later read-only hash command had a PowerShell parse error before execution;
the corrected command succeeded. These are tooling observations, not product
failures.

## Frozen source hashes (SHA-256)

| File | SHA-256 |
| --- | --- |
| `Editor/AICodedbLifecycleEvidence.cs` | `b1f7d03121cce11887b88a9bda2b387921db9f9525f66116ac5ad2a5b39a0e36` |
| `Editor/AICodedbEditorLifecycle.cs` | `edbbfe00aae56dbf19290c1fab528617ac16858801204fd1be9c055586d0c720` |
| `Tests/Editor/AICodedbEditorLifecycleTests.cs` | `35a8d9aa33ace4354e4818b51c7d71025e10aa5b5acf32964a596db9ff3c2bc1` |

Paths in this table are relative to `com.rice.ai-codedb/` in the task checkout.

## Next gate

The one human-operated development validation in
[FOCUSED-EDITMODE-REQUEST.md](FOCUSED-EDITMODE-REQUEST.md) is complete by human
confirmation. All three source hashes above were re-read after the report and
remain unchanged; named-file diff checking still passes. Do not rerun the
unchanged tests or create a substitute environment to obtain duplicate evidence.

Next proposed stage: prepare an exact diagnostic-Package delivery proposal for
the existing CodedbTest_2 consumer, followed by a separately bounded observation
of the added evidence. Commit/export/reference switching and consumer Unity
operations are not authorized by this test result. Preserve unrelated payload
differences; do not export the entire dirty checkout as an accepted candidate.
Do not infer root-cause repair, complete old-log JSON compatibility, consumer
acceptance or release readiness from the focused result.

Preparation and the user-authorized test-path correction are recorded in
[DIAGNOSTIC-DELIVERY-PROPOSAL.md](DIAGNOSTIC-DELIVERY-PROPOSAL.md). The corrected
path gate passed once. The one focused IPC fixture run then failed after 21
successful checks because the new full path exceeded the production 64-character
bound while the retained assertion expects short invalid-input classification.
The original three source hashes remain unchanged. Execution stopped with a
retained receipt; there was no retry, product change, commit or consumer switch.
The user subsequently approved a bounded test-only correction with
“批准这次测试”. That correction retained the original short-malformed-input
assertions and added the owned full-path classification/redaction case.
One new path gate passed; one corrected existing IPC harness run passed all
91 checks. The original three hashes are unchanged, and no Unity tests were
rerun. Production code and environment were not changed by the test repair.

The corrected script is now the fourth proposed commit file, SHA-256
`ba386c74116a29458169b9a9dab1592a0788ed999ead831ba9b2e2160ec9020a`.
Successful receipt SHA-256:
`b69df188d884bb8ca66312b10e70822422813b366fa43ac871a6bdf16f773926`.
Its run root is
`<task-checkout>/.artifacts/tests/s42-ipc-diagnostics/e4c9612b72834ba3bfca74afbe630305/`.
All prior failed evidence is preserved. The test prerequisite is closed; do not
repeat unchanged checks or rebuild an environment. The user subsequently
approved commit/export: the exact four-file commit is e642737, but the original
export validator failed to resolve Get-FileHash after production admission
passed. Required byte closure and exact archive remain unestablished. No ZIP,
consumer delivery or retry occurred. See
[COMMIT-EXPORT-RESULT.md](COMMIT-EXPORT-RESULT.md). The real
Ready/Unconfirmed/Needs-attention incident remains unresolved.
