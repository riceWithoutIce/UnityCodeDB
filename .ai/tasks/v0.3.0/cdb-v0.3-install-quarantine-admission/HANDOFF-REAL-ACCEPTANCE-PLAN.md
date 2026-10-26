# Repaired candidate: real normal lifecycle acceptance

Date: 2026-10-26. Status: TEST4_SELECTED / DELIVERY_PASS / HUMAN_OPEN_PENDING.
User requested continuing after local candidate export verification. This plan
prepares delivery and acceptance; it does not authorize consumer mutations,
Unity operation, new-project creation, Install or real MCP calls.

Subsequent user response: CodedbTest_4 has been created and closed. This selects
the proposed new-project route and permits the described delivery to proceed.
Current preflight and one delivery completed; see TEST4-DELIVERY-RESULT.md.
Earlier observations and proposals below remain historical preparation context.

## Objective and baseline decision

Validate one complete normal lifecycle with the fixed candidate, including
Uninstall -> Fresh Install within that same project. Do not switch projects
between stages or use another clean project to bypass a failure in this run.

Read-only preparation confirms the existing external test root contains
CodedbTest_0 through CodedbTest_3 and Packages; CodedbTest_4 is absent.
Test2 manifest/lock both reference 09d345d-v03-quarantine-admission. Test3
manifest/lock both reference d84b5ca-v03-child-close. Both declare Editor
2022.3.62f3 and have AIWork. These are current reference observations, not
claims about loaded Editor code, process liveness or current product state.

Test3's earlier preserved exact-four-record analysis establishes unresolved
UNKNOWN history and the unchanged admission reader's refusal. It is a distinct
historical recovery case; preparation did not reread its history or retry
Install. A future producer fix cannot retroactively certify these records.

Recommended route for user selection: manually create CodedbTest_4 beneath the
existing external test root, with the same Editor version unless the user
chooses otherwise. Human chooses Editor, creates and closes the project. No
AIWork, Library, .codex, installed state, receipt or runtime history is copied
from another project. Test3 and its evidence remain untouched.

Alternative: keep Test3 only under a separately bounded supported recovery or
maintenance reset decision. Such a reset is preparation, not product recovery
PASS. No reset or recovery implementation is proposed in this normal-route plan.
Repository workflow safe-execution.md, Acceptance Project Baseline And
Historical Recovery, assigns this baseline choice to the user.

## Fixed candidate and concrete delivery

- Source commit: `8f8971dd8ac5e940ecf70d53dbc2781dcd4f0c52`.
- Local result commit: `eee0e3a51fc821d4700722ab959272fabed89e09`.
- Package Git tree: `423c60ae97c54306c99ff881a9d92af112b9af79`.
- Package/generation: `0.3.0-preview.5` / `poc.44`, 674 files.
- ZIP SHA-256:
  `9e599f4df559b4d38916fb551ada1848674db0d81155d2633faba38b2de8087d`.
- Source artifact: owning worktree's
  `.artifacts/tests/install-handoff/export-8f8971d/review/com.rice.ai-codedb`.
- Proposed new directory, relative to the existing external test root:
  `Packages/8f8971d-v03-watch-handoff/com.rice.ai-codedb`.
- Proposed manifest and lock reference:
  `file:../../Packages/8f8971d-v03-watch-handoff/com.rice.ai-codedb`.

Before any copy, obtain exact delivery authorization and current human
confirmation that the selected project Editor is closed. Inspect only its
Assets/Packages/ProjectSettings structure, declared Editor version, manifest,
lock, and presence of project-local CodeDB registration/runtime roots. If the
expected clean baseline is not established, stop before writing. Do not clean
it silently or auto-select another project.

Delivery scope: new candidate Package directory and CodeDB entries only in the
selected project's Packages/manifest.json and packages-lock.json. Preserve all
unrelated JSON bytes/values. Record and back up exact preimages before edits.
Use package.json as the dependency identity authority. Lock local entry uses
depth 0, source local, dependencies empty. Require the destination absent and
verify complete file inventory/hashes against the accepted artifact before and
after copying. Confirm both references resolve to that exact directory.

Evidence/backups stay under owning worktree
`.artifacts/tests/install-handoff/delivery-8f8971d-<selected-project>/`.
Require absent owned output and reject redirects. Do not overwrite old Packages,
rewrite MCP configuration, create instance/pointer/leases, install dependencies,
launch backend processes or edit historical projects during delivery. Unity and
product installation own their normal subsequent outputs. Rollback, if needed,
is a separately agreed closed-Editor restoration of the two JSON preimages;
no automatic rollback, replay or Package deletion after failure.

## Staged finite human acceptance

After successful delivery, prepare the precise execution task using the actual
clean preimages and artifact identity. Each product action executes once, no
automatic retry, repair, process stop or undocumented intervention.

1. Human opens selected Editor and reports compilation plus Manager state.
   Initial uninstalled state need not be Ready. On compile or package error,
   stop before Install. This is not a request to run EditMode tests.
2. Human performs one Manager Install and supplies full original output,
   including action ID, command result, cleanup state and any warning. Candidate
   verification, explicit normal-owner handoff and committed activation must
   be attributable. Verify exact resulting selection from bounded read-only
   records; do not equate exit 0 or candidate query with full normal readiness.
3. When normal readiness is observed, the actual target-project chat performs
   one status then one fixed probe query. A task-scoped sample and its creation
   authorization must be explicit in that client's task. Prepare namespace,
   marker, exact identity hashes and stopping rules after installation. No
   substitute service, forced reconnect or development-chat MCP replacement.
4. Human closes/reopens the same project and reports compilation/Manager state.
5. Human performs one Uninstall, retains complete output, and receives a bounded
   exact-action disk check. Logical deactivation, cleanup PENDING/COMPLETE and
   Supervisor handoff evidence are separate outcomes. PENDING alone is not a
   failure or a waiver; identify the actual admitted retained-holder disposition.
6. Human performs one Fresh Install via the supported route in the same project.
   Any refusal is preserved; no clearing history or new project to continue
   this run. On success verify fresh activation and explicit ownership handoff.
7. Human closes/reopens again. Target-project client performs the bounded
   status/query gate against the new on-disk binding; missing formal response
   identity remains LIMITED, not reconstructed from names or paths.

Freeze readiness waiting limits and exact read/call budgets in the execution
task before stage 1. No background observer or repeated polling is authorized
by this plan. Stop dependent steps on first compilation, action, identity,
handoff or tool failure; preserve the original result before repair proposals.
Manager transient states are recorded with observed timing; do not automatically
label the existing fluctuation BUG fixed. Failure or incomplete readiness does
not create a retry budget. Human opening/closing remains human-controlled.

## Completion boundaries

Success establishes this fixed candidate's normal lifecycle only. Historical
Test2/Test3 recovery, long-term heartbeats/Manager stability, formal response
identity, performance and release remain separate gates. Maintain existing bug
records. Do not merge, push, update the board, publish or delete evidence under
this plan. No Unity project has been created or selected, no copy/reference
write or real lifecycle operation has been performed in this preparation.
