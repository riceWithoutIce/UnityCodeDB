# Retained cleanup scheduling — changed-record consumer closure

Date: 2026-10-23. Status: STATIC-CLOSURE-PREPARED / NOT-DELIVERED.

This record applies to the current uncommitted four-file implementation in the
repository-local worktree. The earlier `e642737` Package and its
`CodedbTest_2` delivery are the preceding lifecycle-evidence diagnostic
envelope; they do not contain this repair.

## Record path

The producer emits one bounded line from the existing materializer command:

```text
[CLEANUP_SCHEDULING] {schema_version, disposition, detail, inputs}
```

`Tools~/codedb-instance-engine.ps1` owns classification and authority checks.
It reuses existing activation, retirement, retention, legacy and generation
readers. The observation is read-only; cleanup mutation and holder checks remain
inside the existing mutation paths. The input binding inventories the selected
control documents and bounded cleanup subjects, plus package identity. It does
not include lease heartbeat contents, credentials, runtime logs, recursive
payload hashing or new main-thread work. The producer reads the binding before
and after classification and emits `Unresolved` if the inputs change or a
bound fails.

The internal dispositions are:

| Disposition | Consumer meaning |
| --- | --- |
| `None` | No cleanup-only work was established. |
| `RetainedOnly` | All remaining Pending effects are covered by validated retention; no cleanup-only maintenance is admitted while the binding stays current. |
| `RetirementPending` | Existing retirement authority remains actionable or awaits holders; preserve the existing bounded retirement path. |
| `Unresolved` | Evidence is missing, malformed, conflicting or incomplete; do not infer retention, completion or deletion authority. |

## Consumer chain

1. `AICodedbHostPayloadMaterializer.ParseCleanupSchedulingDisposition` parses
   the marker and optional diagnostic detail into the internal
   `AICodedbCleanupSchedulingDisposition` field of `AICodedbProductStatus`.
   Missing or legacy markers remain `Unknown`; malformed structured markers
   become `Unresolved`. Ready criteria and public MCP output are unchanged.
2. Lifecycle status-copy helpers preserve the field through cached status
   construction. `BackendNeedsReconcile` reads the field only from a cached
   Ready status and passes it to the installed-instance admission decision.
3. `ShouldRunInstalledInstanceConvergence` still admits missing/invalid current
   instances and all non-Ready recovery. For a Ready/current instance with
   Pending cleanup, `RetainedOnly` and `Unresolved` suppress cleanup-only
   Probe/Upgrade scheduling; `RetirementPending` and `Unknown` retain the
   existing Pending behavior.
4. `ResolveCurrentInstanceConvergencePlan` applies the same distinction after
   an admitted Probe. `RetainedOnly` and `Unresolved` select `None`, while
   actionable/legacy or unknown Pending evidence selects the existing `Retire`
   branch. This does not grant deletion permission or change holder polling.

The cache is process-local and is dropped on domain reload. It is not a new
persistent database, heartbeat source, readiness proof, MCP identity field or
public protocol schema. Input changes, read failures and subject membership
changes invalidate reuse through the existing lifecycle reconcile path.

## Focused evidence already available

- PowerShell syntax and retained MCP fixture checks passed; no Provider was
  launched.
- The affected fixture set passed, including retention, holder, candidate
  failure and two-cycle preservation assertions.
- Roslyn syntax scan reported zero diagnostics for changed C# files.
- `git diff --check` passed for the four changed files.
- Unity EditMode, consumer Package switch and real MCP acceptance have not run
  for this uncommitted repair.

This closure is static source/record mapping only. It does not claim that every
`Unconfirmed`, `Needs attention` or `Starting` transition has this cause.
