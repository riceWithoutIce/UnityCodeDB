# F01-F03 targeted repair result

Status: **SOURCE_STABLE_FOR_TARGETED_REREVIEW**.

The original [RESULT.md](/G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/.ai/tasks/cdb-v03-bound-observation-cache/RESULT.md), [SOURCE-SNAPSHOT.json](/G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/.ai/tasks/cdb-v03-bound-observation-cache/SOURCE-SNAPSHOT.json), and [VERIFICATION.md](/G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/.ai/tasks/cdb-v03-bound-observation-cache/VERIFICATION.md) were preserved verbatim before repair. The original ten source hashes matched 10/10 at admission.

## Repairs

- F02: lifecycle now retains an accepted integration cursor and accepted runtime high-water snapshot independently of the displayed product/terminal envelope. New authoritative MissingPrerequisite and NeedsAttention management observations with NOT_EVALUATED runtime evidence are accepted; they do not erase or refresh the runtime high-water cursor. Ready admission remains bound to fresh authenticated runtime evidence.
- F03: replacement checks use the independent cursors. A delayed older runtime observation is rejected after terminal presentation has been retained, while a genuinely newer authenticated observation can clear/replace terminal state under existing terminal rules. Producer revision ordering remains scoped to producer epoch and runtime ordering to supervisor owner epoch.
- F01: added a task-local assembled harness that invokes the actual Node Supervisor dispatch and owned IPC fixture, the production Tools~/codedb-integration-control.ps1 classifier, then compiles and executes all actual Editor sources plus actual C# strict reader, lifecycle cache, status snapshot, Manager boundary and action projection. The only host shim is UnityEngine.Application to skip native Unity initialization; no production method body is copied into the fixture.

## Receipts

- .artifacts/tests/bound-observation-assembled-repair-01/result.json: PASS, ASSEMBLED_ISOLATED, 8.08s. The consumer receipt lists 57 checks covering post-commit Starting → Ready, 30-second Ready expiry, management-only MissingPrerequisite/NeedsAttention, runtime high-water retention, terminal revision 5 → Starting revision 10 → delayed Ready revision 8 rejection, fresh Ready acceptance, duplicate/foreign epoch rejection, cleanup/admission separation, action-history isolation and NOT_EVALUATED independent management reads.
- .artifacts/tests/candidate-handoff/repair-compile-01/result.json: PASS, STATIC_COMPILE for actual Editor and affected Tests sources against existing manifest-bound compiler/references.
- Node --check, PowerShell AST parse and git diff --check: PASS. Existing unrelated receipts and dirty/untracked records remain preserved.

## Boundaries

Unity Editor/NUnit, real Provider/MCP/UI, Test7/Test8, lease/root-cause repair, generation/package changes, staging/commit/push and delivery remain unrun and unauthorized. The assembled receipt is isolated evidence: lower installation/provider facts, coordinator IPC and controlled expiry are synthetic; the actual Node dispatch, production PowerShell classifier, compiled C# readers/cache and Manager projections execute in one chain. No release or live acceptance claim is made.

## Handoff

Parent may admit F01-F03-REPAIR-SNAPSHOT.json and launch the targeted read-only Verifier limited to F01-F03 and nearest regressions.
