# poc.46 delivery and real Install acceptance plan

Date: 2026-10-27 (Asia/Shanghai). Status: STAGE_LIMITED_PASS / FULL_LIFECYCLE_OPEN.
Accepted bounded stage summary and proposed next tasks:
POC46-STAGE-RESULT-AND-NEXT-TASKS.md. No complete lifecycle or release PASS.
This plan follows POC46-FREEZE-EXPORT-RESULT.md. The user subsequently confirmed
Test6 was created, its Unity Editor closed and delivery permitted. One preflight
and one delivery execution passed; see POC46-DELIVERY-RESULT.md. No project
reset, real Install, Unity launch or MCP call has been performed by this task.
The user subsequently reported no compilation errors; the supplied Manager
screenshot shows Test6 Not installed and no recent command. See the delivery
result's human pre-install report. The next step is the human's single Install
action described in POC46-FIRST-INSTALL-TASK.md. The subsequent user report and
screenshot now show the Install activity completed and Test6 Ready on poc.46;
the user then supplied the original output: exit 0, INSTANCE_ACTIVATED, real
candidate handoff READY with no rejected fields, stable-entry verification READY,
and cleanup PENDING. See POC46-FIRST-INSTALL-RESULT.md for the full receipt.
This closes the first Install checkpoint; subsequent client and lifecycle
observations are recorded below.
The user approved preparing the new-client checkpoint. The task is now
POC46-TEST6-TARGET-CLIENT-TASK.md; one new query probe was created in Test6,
and exact registration/pointer/instance bindings were recorded. No CodeDB RPC
has run in the development chat. The user subsequently forwarded the target-chat
result: exactly one status and one fixed query PASS, disk binding and pointer
stability PASS; formal response identity LIMITED. See
POC46-TEST6-TARGET-CLIENT-RESULT.md. The client task is complete and stopped.
The user then performed close/reopen and reported that closing Unity became
stuck, while reopening succeeded with Manager Ready. The screenshot shows
Application.Shutdown.CleanupMono, busy for 01:21. Normal shutdown is not passed;
cause, total duration and final exit method are unknown. See
POC46-TEST6-CLOSE-REOPEN-RESULT.md (open TEST6-SHUTDOWN-CLEANUPMONO).
Only this observation is recorded; no new diagnosis or lifecycle operation ran.
The user subsequently performed the instructed single Uninstall and reported
success. Screenshot shows Uninstalled and Completed/Exit 0 with a warning.
Original output remains pending; see POC46-TEST6-UNINSTALL-RESULT.md.
The user then supplied the complete receipt: logical uninstall PASS, cleanup
PENDING and Supervisor handoff UNCONFIRMED. Subsequently the user continued the
single Fresh Install checkpoint and provided UI Ready plus the complete output:
exit 0, new instance 649381f080514f1d85776391ff528f19 activated, handoff READY,
no rejected fields, registered stable-entry validation READY. The inert removal
closure was retained without adoption as an Install predecessor. See
POC46-TEST6-FRESH-INSTALL-RESULT.md for the full receipt and evidence boundaries.
Cleanup remains PENDING. The earlier uninstall handoff warning and shutdown stall
remain unresolved. Final close/reopen after Fresh Install and new-client checks
against this new instance have not run; prior client PASS belongs to the first
instance. No full lifecycle or release PASS is declared.

## Candidate authority

- Frozen Package commit: `e7b65d594601fa9396a25447e144c8d6b572273e`.
- Package Git tree: `73d02e8f81c1b533b601c077526322524e57cd7d`.
- Package/generation: `0.3.0-preview.5` / `poc.46`, sequence 46.
- ZIP: `.artifacts/tests/install-handoff/export-e7b65d5/com.rice.ai-codedb.zip`.
- ZIP SHA-256, rechecked before planning:
  `7ca3923f6775d34a14079b5968918ed889c61b81f177f78da6866205e12b6576`.
- Delivery source: that ZIP's `review/com.rice.ai-codedb` extraction, 736 files;
  compare the full inventory to the retained frozen Git inventory before copying.
  Do not substitute the working Package or the historical poc.45 delivery helper.
- Existing local admission/byte closure and extracted 59-check HARNESS pass.
  Their evidence does not establish real Install or handoff success.

## Observed Test5 baseline and route decision

Read-only checks on 2026-10-27 confirm Test5 manifest and lock still reference
`file:../../Packages/poc45-v03-quarantine-admission/com.rice.ai-codedb`.
Test5 has AIWork, no selected current-instance pointer, and declares Unity
2022.3.62f3. Its prior real Install ended with CANDIDATE handoff rejection and
cleanup PENDING; see POC45-FIRST-INSTALL-RESULT.md. Existence checks do not
establish process liveness, clean ownership or the current Editor state.

The user chooses one route before any consumer mutation:

1. Proposed normal-route baseline: create CodedbTest_6 with the same Unity version,
   then close it. Test5 leaves the active normal-route acceptance sequence;
   retain its bytes and open failure evidence without moving or deleting it.
2. Reuse Test5 only after a separately bounded maintenance-reset or supported
   recovery plan is chosen. Name exact owned paths, retained evidence and
   ownership checks first. Do not clear unknown/shared state. A maintenance
   reset does not count as a successful product Uninstall or historical recovery.

The user selected route 1 on 2026-10-27. Target: CodedbTest_6 under the same
external test root. It was absent at the initial read-only check; creation and
current human confirmation that its Editor is closed remain pending. Test5 is
logically removed from this normal-route sequence; no bytes or processes are
changed. Route 2 is not selected. New clean
acceptance cannot close the failure produced by the supported poc.45 Install.
If recovery is intended instead of normal-route acceptance, revise the objective
and evidence boundary before running it; do not silently retry Test5.

## Exact delivery boundary after route selection

Proposed shared destination:
`<external-test-root>/Packages/e7b65d5-poc46-handoff/com.rice.ai-codedb`.
The parent does not currently exist. Derive the file reference from the target
project's Packages directory; the expected sibling-project layout yields
`file:../../Packages/e7b65d5-poc46-handoff/com.rice.ai-codedb`.

Before copying, obtain current human confirmation that the chosen Editor is
closed, check Assets/Packages/ProjectSettings, and verify the chosen clean/reset
baseline without launching components or deleting state. Preserve exact
manifest/lock preimages and compare them again immediately before each write.
The write scope is the new, non-overwritten Package destination, the two CodeDB
dependency entries, and task-owned receipts/preimages only. Preserve unrelated
JSON properties and bytes; calculate and resolve the reference before any write.
Verify all destination bytes against the frozen 736-file inventory afterward.
No runtime registration, pointer, instance or manual-runtime change is delivery.
Preserve any partial failure and stop; do not improvise cleanup or fallback paths.

## Human acceptance stages

1. User opens the delivered project and reports compile errors and Manager state.
   Expected clean start: no compilation errors, Manager Not installed. Existing
   Ready is not proof this candidate was freshly installed or loaded correctly.
2. Following human authorization, click Install once. Retain complete original
   output, exit code, Action ID when provided, phase observations, COMMAND_RESULT,
   selected generation/instance and cleanup state. Stop on the first action error
   or unconfirmed outcome. No automatic retry, Repair, Restart or manual cleanup.
3. An Install success requires the real candidate handoff and activated selection
   to be attributable to poc.46. Report Manager state separately from terminal
   success and cleanup PENDING. If UI lacks Copy output, preserve its display and
   perform only a separately scoped read-only receipt inspection; do not replay.
4. Only after Install succeeds, prepare the target-session bounded real MCP task:
   one status followed by one fixed query, first anomaly stops, no retry. Formal
   identity absent from responses remains LIMITED; never replace it with disk IDs.
5. Close/reopen, Uninstall, Fresh Install and final reopen remain later explicit
   lifecycle stages. Do not bundle them into the first Install attempt.

## Completion and exclusions

This next slice completes when exact delivery, human compilation and one real
Install have attributable outcomes. A local source/export/HARNESS PASS is not
runtime, historical recovery, long-term stability, performance or release PASS.
Manager fluctuation and formal response-identity issues remain separately open.
No push, tag, Release, board update, history deletion, new worktree, Unity process
control or messaging another chat is included in this preparation.

## Prepared delivery entry

Task helper: `deliver-poc46.cjs`. It derives source and destination paths from
the task root, frozen export receipt and supplied project root. It has a
read-only `--source-check` entry and a read-only `--preflight` entry. The
`--execute --editor-closed-confirmed` entry may run once only after current
human confirmation that CodedbTest_6 exists and is closed. Target preflight
must find no CodeDB dependency or runtime state, and destination and receipt
must be absent. No fallback to Test5 or another project is permitted.

Preparation evidence: Node syntax check PASS; read-only source check PASS
for 736 extracted frozen files and the accepted ZIP SHA-256. No consumer
mutation was performed. Project preflight remains pending until Test6 exists;
the initial filesystem check found no CodedbTest_6 directory.

Expected invocation from the owning worktree:

```text
node .ai/tasks/v0.3.0/cdb-v0.3-install-quarantine-admission/deliver-poc46.cjs <external-test-root>/CodedbTest_6 --preflight
node .ai/tasks/v0.3.0/cdb-v0.3-install-quarantine-admission/deliver-poc46.cjs <external-test-root>/CodedbTest_6 --execute --editor-closed-confirmed
```
