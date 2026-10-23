# Proposed focused EditMode gate — diagnostics only

Date: 2026-10-23. Status: COMPLETE / HUMAN_CONFIRMED_PASS.
The user explicitly approved this proposed human-operated gate with “批准”.
Authorization covers one existing-project open and the three-test batch below,
with the stated observation limit and human-owned open/close. The user then
reported “这几项 test run 都通过”, confirming the declared three tests passed.
This is human-provided evidence; actual Editor version, raw XML and elapsed
time were not provided. No automated launch or second attempt was performed.

## Project and responsibility

Project: `<task-checkout>/UnityValidationProject`, where task-checkout is
`<repository-root>/.worktrees/cdb-identity-handoff-heartbeat-followup`.
Use the existing tracked project. Do not create, copy or replace a project.
Manifest and lock both resolve to this checkout's Package. At preflight no
Library existed, so the first open required normal import; the preflight alone
did not establish dependency availability.

Compatibility: LINE (`2022.3`); project metadata declares `2022.3.47f1`.
The human selects an already available supported Editor and opens/closes the
project. Do not search for, install, auto-select or silently upgrade an Editor.
If opening requires tracked project-contract changes, stop and report the gap.

Purpose: establish compilation and the focused evidence-counter assertions.
Evidence level: development Unity EditMode, not consumer or real MCP behavior.

## Exact test boundary

Assembly: `Rice.AICodedb.Editor.Tests`.
Fixture: `Rice.AI.Codedb.Editor.Tests.AICodedbEditorLifecycleTests`.
Run only these three methods in one EditMode batch through Test Runner:

1. `LifecycleEvidence_CapturesBoundedCallbacksWorkAndContinuityFields`
2. `LifecycleEvidence_BoundsReconcileEpochAndCommandEvidenceToCurrentPass`
3. `LifecycleEvidence_PostAdmissionFieldsAreEnumBoundedAndRestoreSafely`

No full suite, MCP, Install, Repair, runtime observation or CodedbTest_2 change.
These tests do not establish full old-JSON round-trip compatibility or actual
idle-state transition causality; those claims remain outside this gate.

## Bound and evidence

One attempt, no automatic rerun. Expected duration is not established for a cold
import. Maximum observation wait: 300 seconds from opening; record the actual
phase if it is exhausted. A timeout does not authorize terminating Unity.

Record actual Editor version, import/compiler result, test counts and any
original failure. Export Test Runner results, when available, beneath
`<project>/Library/cdt/diagnostic-evidence-20261023-01/`. If the proposed path
already contains evidence, stop rather than overwrite it. Other Unity-generated
state remains in the existing project's ordinary ignored paths.

The human owns project open/close and any surviving process. No automated kill,
global configuration change or cleanup of prior artifacts is authorized.

## Stop and classify

- Compilation/test assertion failure: preserve evidence; classify the failing
  step before proposing a repair.
- Missing Editor, package download requirement, missing dependency or invalid
  project: ENVIRONMENT_INCOMPLETE; stop the affected route.
- Unknown result or unreadable evidence: UNKNOWN; do not report PASS.
- No alternate project, temporary compiler harness, global fallback or product
  workaround. A subsequent attempt requires a recorded prerequisite change and
  a separately agreed envelope.

This gate does not authorize commit, package export, consumer switching or
release acceptance.
