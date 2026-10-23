# Exact diagnostic commit and export request

Date: 2026-10-23. Status: EXECUTED_ONCE / COMMIT_PASS / EXPORT_FAILED_STOPPED.
The user explicitly approved this exact commit/export-only request with “批准”.
The grant covers one sequence below and stops before any consumer switch.
Execution is recorded in [COMMIT-EXPORT-RESULT.md](COMMIT-EXPORT-RESULT.md).
The first export failure stopped the sequence; no replay is active.
This request covers a source commit and internal exact-commit Package export
only. Consumer reference switching and Unity operations are separate gates.

## Frozen candidate

Checkout: `<repository-root>/.worktrees/cdb-identity-handoff-heartbeat-followup`.
Base HEAD: `61dcd26383c42766763eca2b885b159725b2f7dc`, currently detached.
Proposed branch: `codex/lifecycle-evidence-diagnostics` (not yet created).
Commit subject: `Record bounded reconcile diagnostic evidence`.
Expected complete tree: `2996504cb712470e62f6f60573dec9867c1ebe7a`.

[COMMIT-CANDIDATE.json](COMMIT-CANDIDATE.json) binds the four exact paths,
raw SHA-256 values, Git blob IDs, file modes and base. It was derived read-only
from the base tree plus the four current file byte streams. No Git objects,
index entries, branch or commit were written during this preparation.

Exact commit allowlist:

1. `com.rice.ai-codedb/Editor/AICodedbLifecycleEvidence.cs`
2. `com.rice.ai-codedb/Editor/AICodedbEditorLifecycle.cs`
3. `com.rice.ai-codedb/Tests/Editor/AICodedbEditorLifecycleTests.cs`
4. `com.rice.ai-codedb/Tests~/test-codedb-supervisor-ipc-diagnostics.ps1`

All other files remain base bytes in the proposed commit. Preserve unrelated
payload differences, validation-project changes, untracked generated meta and
task records. No whole-tree staging, source normalization or cleanup.

## Existing evidence

- Three focused EditMode methods: human confirmed PASS; actual Editor version
  and raw XML were not provided. Do not upgrade evidence attribution.
- PathProvenanceOnly: PASS after the test-only path correction.
- Corrected IPC fixture: 91 checks PASS. Retained receipt and source hashes are
  linked from [DIAGNOSTIC-DELIVERY-PROPOSAL.md](DIAGNOSTIC-DELIVERY-PROPOSAL.md).
- Named-file diff checking: PASS. Index currently empty; all four source hashes
  match the frozen candidate. No unchanged Unity rerun is proposed.

## Proposed authorized sequence

1. Recheck checkout/base, empty index, four raw hashes, expected modes and absent
   proposed branch. Record the primary index hash without modifying it. Create
   the named task branch at the frozen base. Stage only the four exact raw blobs
   with their frozen modes, bypassing content filters, and check indexed scope,
   blob hashes and complete tree against COMMIT-CANDIDATE.json. Create one commit
   with the subject above. Verify one parent, four-path scope and expected tree.
2. Use the existing exporter from the frozen base, whose file is unchanged:

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File com.rice.ai-codedb/Tests~/export-codedb-package.ps1 -Commit <new-full-commit> -OutputRoot .artifacts/exports/lifecycle-evidence-<sha7>
   ```

   Resolve output under the task checkout; require a new destination. The
   exporter archives only the exact commit and validates byte closure and
   production payload admission for commit-stage and exact extracted ZIP.
   Preserve all prior exports; no generation/payload regeneration or repairs.
3. Check the exact extracted Package's four raw hashes against the frozen
   candidate. Run its PathProvenanceOnly check once, then its existing IPC
   diagnostics harness once with PowerShell 7. This artifact-stage invocation
   verifies that the shipped fixture binds the shipped Bridge; it is distinct
   from the completed source-checkout run. Use the exporter's owned review tree
   and the harness's existing `.artifacts/tests` root derived there. Do not use
   system temp, an alternative project or replacement compiler harness.
4. Record parent/commit/tree, complete Package inventory, ZIP hash, exact
   extracted source hashes and gate results in one delivery result. Confirm
   the primary index is unchanged and unrelated worktree files were preserved.
   Stop before any consumer copy, manifest/lock write or Unity operation.

Do not claim a globally clean checkout. This is one scoped candidate, not a
public release, root-cause fix or acceptance of observed runtime transitions.

## Bounds and exclusions

One closed commit/export/artifact-validation sequence. Stop on source/base/index
drift, output collision, unexpected commit scope, closure/admission/semantic
failure or timeout. Report already-created effects; no automatic retry, rollback
or workaround. Ordinary commands stop waiting at 120 seconds; the focused
artifact test stops waiting at 300 seconds. Timeouts do not authorize process
termination. Preserve failure receipts.

No primary checkout merge/sync, push, publication, external Package copy,
consumer config change, Install/Repair/Restart/Uninstall, Unity/MCP use or
external-process control. No requirement to close CodedbTest_2 for this source
commit/export-only gate. Preserve the current consumer; its closed state will
be requested only before a later separately approved reference switch.

## Approval source

The repository validation workflow states: “Commit, export, project reference
switching, push and publish retain explicit human authorization.” Approval of
the bounded test correction did not authorize these operations. Request approval
of this concrete commit/export-only sequence once; do not repeat it while the
approved scope and prerequisites remain unchanged.
