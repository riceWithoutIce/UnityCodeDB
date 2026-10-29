# Remaining F2 route for User decision

Date: 2026-10-29. Status: CLOSED / SOURCE_AND_ISOLATED_PASS.

The stopped second Coder and read-only re-review close F1, F3 and F4 within
source/isolated evidence. F2 alone remains open. No Test8 or delivery admission.

## Recommended boundary

Preserve the already accepted 15000 ms outward observation lifetime. Do not
silently amend it to 15000 ms plus 1000 ms drain. The existing process runner
and its safe owned-output drain remain unchanged.

One proposed bounded follow-up should give the synchronous reconcile observation
owner the equivalent bounded completion/cancellation handoff already present in
passive refresh. Cancellation/expiry must prevent late product or lifetime
publication while any already owned output drain finishes. Preserve existing
maintenance command ownership, lease/shutdown behavior, no retries, and all
identity/freshness/cursor gates. If this cannot be done within existing lifecycle
ownership, report that concrete conflict before changing the runner or uninstall
architecture.

Alternative for an explicit User contract change: accept a separately bounded
drain tail of up to 1000 ms after the 15000 ms observation/acceptance deadline.
This changes the frozen outward-return requirement and still requires actual
composition evidence; it does not by itself close F2.

## Evidence needed, regardless of boundary choice

Extend only this task's existing isolated fixture to execute the normal lifecycle
entry through production IPC or direct fallback, awaited removal preflight and
final publication. Include successful composition, a shared-budget exhaustion
across stages, late-result rejection, and actual isolated selection change before
acceptance where the fixture permits. Report injected native/lower prerequisites
explicitly. Retain first failures and bind compile/receipts to the stopped source
hashes. Do not rerun unchanged broad suites or reopen F1/F3/F4.

Use existing compiler/references and task-owned isolated processes only. No live
Unity, MCP, Provider, Test8, consumer switch, commit/export/delivery. The existing
allowlist remains; a runner change is not proposed. Proposed execution is one
single-writer Coder followed by one read-only re-review of F2 and immediate
regressions, with the original bounded time/repair limits enforced.

The User approved the recommended strict-15000ms route. The F2-only Coder
completed and stopped, and the read-only re-review closed F2 within source and
assembled lifecycle evidence. Native Unity/Test8 and delivery remain separate
gates and were not run.
