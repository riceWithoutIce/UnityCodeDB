# Corrected export prerequisite: reviewable preparation

Date: 2026-10-23. Status: APPROVED / EXECUTED_ONCE / PASS.

The user subsequently approved this exact envelope. One prerequisite check and
one export passed; see [EXPORT-ATTEMPT-03-RESULT.md](EXPORT-ATTEMPT-03-RESULT.md).
The preparation and proposed execution specification below are retained as
historical scope; they do not authorize another attempt.

The user agreed to prepare the corrected prerequisite check before continuing.
This record is not authorization for a new operational attempt.

## Exact correction

[EXPORT-DESKTOP-PREFLIGHT.ps1](EXPORT-DESKTOP-PREFLIGHT.ps1) is task-local; it is
not part of the Package or source commit. It records command discovery success
or error, edition, command type, actual module name/path/version, and the two
expected system paths before deciding admission.

The check accepts the system Utility module's manifest or nested implementation
identity, both derived from the Desktop child's PSHOME. It requires Desktop,
Function, and Microsoft.PowerShell.Utility ownership. It does not execute the
hash command, import a module explicitly, change environment variables, invoke
the exporter, or repair anything. A missing command or unexpected source emits
a FAILED_STOPPED result and exits 1.

## Proposed fresh envelope

1. Preserve both prior failures and receipts. Bind the existing source commit
   e642737e3ca253e6b591d0a117a43fc6ca675a51 and unchanged exporter/validator.
2. Apply only the previously reviewed child-local PSModulePath correction:
   exclude the current Core host Modules directory, derived from its PSHOME;
   preserve every other entry and all parent/global environment state.
3. Invoke the prepared script once through the same nested Windows PowerShell
   boundary. Retain stdout, stderr, exit code and the script hash. Require both
   process success and its explicit COMMAND_SOURCE_RESULT/PASS before export.
4. If admitted, invoke the original exporter once, using the same child-local
   environment and exact commit, at the new destination
   `.artifacts/exports/lifecycle-evidence-e642737-desktop-modules-02` under the
   task worktree. Reject a pre-existing or escaping output root. The exporter
   performs its original staged and exact-ZIP admission/byte-closure gates.
5. Stop on first failure or the existing 120-second command waiting bound.
   A timeout does not authorize termination or replay. Preserve created effects.

No additional environment repair, alternate hashing/validator route, source
change, commit, consumer reference switch, Unity or MCP operation is proposed.
Focused extracted-artifact checks remain a distinct pending gate after export;
this plan does not claim them complete.

## Preparation evidence

PowerShell 7.6.5 AST parsing completed with zero syntax errors; the script body
was not executed. Prepared script SHA-256:
`987737497d9da42c1936758ea87c5612e73fa954938f56229bdddf3fad0b380b`.
Parser success proves syntax, not Desktop command attribution, environment
correction, export closure or runtime behavior. Operational invocation count
remains zero until a new explicit attempt is authorized.
