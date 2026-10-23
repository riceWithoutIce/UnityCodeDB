# Implementation result — retained cleanup scheduling

Date: 2026-10-23
Stage: IMPLEMENT complete; Unity/consumer acceptance remains separate.

## Changes

- `Tools~/codedb-instance-engine.ps1` now emits a bounded, read-only
  `CLEANUP_SCHEDULING` observation when cleanup is Pending. The producer reuses
  existing authority readers, distinguishes `RetainedOnly`,
  `RetirementPending`, `None` and `Unresolved`, and binds the observation to
  bounded control/subject input inventory. It performs no cleanup mutation.
- `Editor/AICodedbHostPayloadMaterializer.cs` parses that marker into an
  internal disposition and preserves a bounded diagnostic detail. Ready
  criteria and public MCP output are unchanged.
- `Editor/AICodedbEditorLifecycle.cs` consumes the disposition at both the
  scheduled admission gate and convergence-plan selection. `RetainedOnly` and
  `Unresolved` no longer create cleanup-only Probe/Upgrade work; missing or
  legacy markers retain the previous Pending behavior.
- `Tests/Editor/AICodedbEditorLifecycleTests.cs` adds RetainedOnly and malformed
  observation cases. Existing Pending/Retire expectations remain unchanged.

## Verification

- PowerShell parser: PASS for the engine and outer materializer.
- Existing retained-MCP production harness, L0-only: PASS, 17 cases, no
  Provider execution (final run `repair-20261023-g`).
- Existing retained-MCP production harness, affected broader fixture: PASS, 46
  cases, no Provider execution. Existing intent, holder, candidate-failure and
  two-cycle preservation assertions remain green. The final follow-up change
  only added bounded diagnostic detail to the observation record; the final
  L0 rerun passed after that change.
- Roslyn source syntax scan: PASS (zero syntax diagnostics in changed C# files).
  A standalone compile was not claimed because UnityEditor, UnityEngine, NUnit
  and project-local dependent assemblies are unavailable outside Unity.
- `git diff --check` for changed files: PASS. Pre-existing dirty
  `UnityValidationProject/ProjectSettings/ProjectSettings.asset` and payload
  files were preserved; their unrelated whitespace warnings were not changed.

## Evidence boundaries

No Unity process, EditMode test, consumer Package switch, MCP call, Provider
launch, install/uninstall operation, commit or publication was performed. The
new C# tests are present but require the authorized Unity EditMode gate to run.
The change addresses the evidenced repeated cleanup admission path; it does
not claim that every `Unconfirmed`, `Needs attention` or `Starting` transition
has one cause.
