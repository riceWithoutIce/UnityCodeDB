# Export attempt 02: prerequisite check stopped

Date: 2026-10-23. Status: PREFLIGHT_CHECK_FAILED / EXPORT_NOT_RUN.

The user approved the bounded envelope proposed in
[EXPORT-COMMAND-DIAGNOSIS.md](EXPORT-COMMAND-DIAGNOSIS.md): one child-local
module-path adjustment, one nested command-source check, then one unchanged
exporter invocation only if that check passed. This attempt stopped at the
prerequisite check. It was not retried.

## Effects and evidence

- Removed only the dynamically derived Core host Modules directory from the
  launch child's PSModulePath. All other entries were retained. No persistent
  machine, user or parent environment change was made.
- The nested Desktop check exited 1 with the explicit guard error
  `Unexpected Get-FileHash source; stop`.
- Get-Command Get-FileHash with ErrorAction Stop completed before this guard;
  the command was therefore resolvable in this probe. The former missing-command
  failure was not observed here.
- Exporter calls: 0. No output directory, ZIP or extracted Package was created
  at `.artifacts/exports/lifecycle-evidence-e642737-desktop-modules-01`.
- No product/source change, commit, reference switch, Unity/MCP operation,
  module installation or explicit module import.
- The original failed export and all previous receipts remain preserved.

Raw receipt: [EXPORT-ATTEMPT-02-PREFLIGHT.json](EXPORT-ATTEMPT-02-PREFLIGHT.json).
Its top-level status records the failed prerequisite check; it is not an
exporter failure receipt.

## Check defect and evidence limit

The new guard expected the command's Module.Path to equal the system Utility
function implementation file `Microsoft.PowerShell.Utility.psm1`. The module
is manifest-backed; implementation-file location and loaded module identity
must not be assumed identical. Static inspection already showed a system
Utility manifest with a nested implementation file, so using only the latter
as the expected module identity was an unjustified restriction in this check.

The probe also emitted command metadata only after its guard. As the guard
failed, the actual command type, edition and module path were not retained.
Consequently this receipt cannot identify which guard term differed or prove
that the environment correction remains insufficient. This is a prerequisite
check/evidence defect, not evidence of a new product or Package defect.

## Next boundary

No further environment adjustment or export retry was performed. A corrected
bounded check should emit actual command metadata before asserting, distinguish
the system module manifest from its implementation file, and require Desktop
edition, function command type, and system Utility ownership derived from the
child's PSHOME. It must retain actual values on failure and must not introduce
an additional module search-path change or relax Package closure.

Any fresh operational attempt needs a new explicit envelope because this
approved one stopped on its first failure. The commit remains
e642737e3ca253e6b591d0a117a43fc6ca675a51. Consumer delivery and runtime-transition
root-cause acceptance remain pending.
