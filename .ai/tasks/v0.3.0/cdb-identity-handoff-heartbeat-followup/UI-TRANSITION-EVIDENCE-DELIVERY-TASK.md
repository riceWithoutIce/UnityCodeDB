# Diagnostic Package delivery and CodedbTest_2 handoff

Status: CONSUMER_SWITCH_COMPLETE / UNITY_VALIDATION_PENDING. This task follows
`UI-TRANSITION-EVIDENCE-IMPLEMENTATION-RESULT.md`. The implementation and
offline evidence are complete; this document defines the next separately
authorized delivery gate.

## Candidate scope

Checkout: `<repository-root>/.worktrees/cdb-identity-handoff-heartbeat-followup`.
Deliver only these Package source/test files from the current working tree:

- `com.rice.ai-codedb/Editor/AICodedbManagerWindow.cs`
- `com.rice.ai-codedb/Editor/AICodedbLifecycleEvidence.cs`
- `com.rice.ai-codedb/Editor/AICodedbManagerTransitionEvidence.cs`
- `com.rice.ai-codedb/Editor/AICodedbManagerTransitionEvidence.cs.meta`
- `com.rice.ai-codedb/Tests/Editor/AICodedbManagerUiTests.cs`

The existing dirty observer, payload, validation-project, generated evidence and
other task files remain excluded. No whole-tree staging, cleanup or reset.

## Delivery sequence

1. Freeze the five named file hashes and candidate tree. Create an exact named
   commit only after explicit commit authorization; no merge or push.
2. Export that exact commit with the existing Package exporter. Require byte
   closure and extracted archive inventory/hash closure. Stop on any exporter
   failure; do not regenerate payloads or repair manifests automatically.
3. Only after `CodedbTest_2` is confirmed closed and consumer switching is
   separately authorized, copy the exact extracted Package to a repository
   sibling destination derived from the external project root:
   `../Packages/<candidate-id>-manager-ui-transition/com.rice.ai-codedb`.
   Never use a machine-specific absolute path in durable records.
4. Back up manifest/lock bytes in the task-owned artifact directory, replace
   only their CodeDB file reference, verify unrelated registration and pointer
   bytes, then stop before reopening Unity or calling CodeDB MCP tools.

## Human Unity gate after delivery

The human opens the already switched `CodedbTest_2` project. Record Editor
version, compilation result and Manager state. Run only the prepared focused
Editor tests in one batch, then leave Manager visible and idle for one bounded
observation. The expected diagnostic sidecar is under the project's
`Library/CodeDB/Diagnostics/` directory.

The consumer must report both the sidecar and the existing runtime observer as
separate evidence. `MANAGER_RENDER_INPUT` is not pixel evidence and does not
change readiness authority. Preserve the first anomaly and stop on the first
compile/test/sidecar read failure. Do not Install, Repair, Restart, Uninstall,
retry, alter heartbeat thresholds, or infer root cause from a passing query.

## Current gate status

- Implementation: PASS
- Focused offline helper/fixture: PASS
- Predicate parity against frozen HEAD: PASS (36,864 cases)
- Package path provenance: PASS
- Commit/export: NOT AUTHORIZED / NOT RUN
- Consumer Package switch: NOT AUTHORIZED / NOT RUN
- Unity compile/EditMode/live observation: NOT RUN

Approval needed for the next action: exact named-file commit/export only, or
the larger sequence including closed-project consumer delivery. The two choices
must remain separate so a delivery cannot be mistaken for Unity acceptance.

The exact commit/export and consumer switch are complete; see
`UI-TRANSITION-EVIDENCE-DELIVERY-RESULT.md` and
`UI-TRANSITION-EVIDENCE-CONSUMER-DELIVERY-RESULT.md`. Unity remains unopened for
the separate human validation gate.
