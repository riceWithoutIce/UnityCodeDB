# C scheme exact commit and diagnostic Package delivery

Date: 2026-10-24. Status: COMMIT_EXPORT_PASS / CONSUMER_BYTES_VERIFIED / BOUNDED_OBSERVATION_COMPLETE / FOLLOW_UP_DEFERRED.
Human explicitly approved the six-file commit and exact export on this date.
The user subsequently approved consumer delivery and confirmed the target Unity
project was closed. Copy and reference switching completed; an independent
read-only postcheck verified the delivered bytes after the delivery script's
postcheck argument error. Both receipts remain retained; the script was not rerun.
Completed commit/export evidence is recorded in
[C-SCHEME-IMPLEMENTATION-RESULT.md](C-SCHEME-IMPLEMENTATION-RESULT.md).

## Snapshot

Task checkout: `<repository-root>/.worktrees/cdb-identity-handoff-heartbeat-followup`.
Branch: `codex/retained-cleanup-scheduling`.
Base commit: `e5729b287d3bcd6a0dafaf9371db0a167e615015`.
The Git index is empty at preparation. All four source hashes in
[C-SCHEME-EDITMODE-TASK.md](C-SCHEME-EDITMODE-TASK.md) still match.
Nine selected EditMode cases passed according to the human Test Runner report;
raw XML and the actual test-time Editor version were not provided.

## Proposed commit

Subject: `Refresh operational observations without runtime convergence`.

Exactly six files are allowed:

- `com.rice.ai-codedb/Editor/AICodedbEditorLifecycle.cs`
- `com.rice.ai-codedb/Editor/AICodedbSupervisorBridge.cs`
- `com.rice.ai-codedb/Tests/Editor/AICodedbEditorLifecycleTests.cs`
- `.ai/tasks/v0.3.0/cdb-identity-handoff-heartbeat-followup/C-SCHEME-IMPLEMENTATION-RESULT.md`
- `.ai/tasks/v0.3.0/cdb-identity-handoff-heartbeat-followup/C-SCHEME-EDITMODE-TASK.md`
- `.ai/tasks/v0.3.0/cdb-identity-handoff-heartbeat-followup/C-SCHEME-DELIVERY-PLAN.md`

Preserve and exclude all existing observer, payload, validation-project,
unrelated task, and untracked meta changes. No whole-tree staging, reset,
cleanup, merge or push. Before commit, recheck the four frozen source hashes,
the exact staged file set and scoped whitespace checks. If these differ,
stop and report the changed precondition.

## Exact export after approved commit

Use the existing `com.rice.ai-codedb/Tests~/export-codedb-package.ps1` with
`-Commit <new-full-commit>` and repository-local
`-OutputRoot .artifacts/exports/c-scheme-observation-<short-commit>`.
Export only the committed tree, never the dirty worktree Package.

Require exporter success, commit-staged byte closure, production payload
admission and exact ZIP closure. Verify the extracted inventory and the
delivered C scheme file hashes against the commit. Record the new full commit,
ZIP SHA-256, inventory, generation and runtime-contract identities in this
task's result. Do not repair or regenerate payload/manifests on a failed gate.
Keep the failed output and stop the affected operation.

Package version remains `0.3.0-preview.5`; runtime generation remains `poc.44`.
This is a diagnostic candidate, not a release or public distribution.

## Consumer switch (separately authorized and completed)

Consumer: existing external `CodedbTest_2` Unity project.
Current manifest and lock reference, both verified during preparation:
`file:../../Packages/e5729b2-manager-ui-transition/com.rice.ai-codedb`.

After explicit consumer delivery authorization and confirmation the consumer
Unity Editor is closed:

1. Derive a new destination from the supplied consumer root:
   `../Packages/<short-commit>-c-scheme-observation/com.rice.ai-codedb`.
   Require a new destination, copy the exact exporter `review` Package, and
   verify complete inventory/hash equality. Do not overwrite the old Package.
2. Retain preimage manifest and lock bytes under task-owned
   `.backups/c-scheme-delivery-<short-commit>/` before switching references.
3. Replace only the CodeDB reference in manifest and lock with
   `file:../../Packages/<short-commit>-c-scheme-observation/com.rice.ai-codedb`.
   Preserve the existing `testables` declaration and all unrelated bytes.
4. Verify registration, current pointer, selected instance manifest and both
   validation probes including existing meta files remain byte-stable.
   Preserve the receipt and backups on any anomaly; do not auto-retry or
   invoke product recovery operations.
5. Stop before reopening Unity, calling MCP or running idle observation.

Do not reuse the prior delivery script without adapting and reviewing its
candidate-specific reference: that script contains the old commit slug.
All new durable paths derive from repository/consumer roots; no machine paths
become product configuration or tracked provenance.

## Subsequent acceptance gates

The human opens `CodedbTest_2` and reports compilation and Manager state.
Only after that gate and a separately specified observation budget should a
bounded idle observation check operational snapshot cadence and visible state
transitions, including preservation of the existing 30-second expiry rule.
No Install, Repair, Restart, Uninstall, manual startup or true MCP query is
part of this delivery proposal. Source tests and Package closure do not prove
that the real Ready transition problem is resolved.

The separately authorized bounded idle observation has now completed without a
configured transition, heartbeat expiry or identity change. This closes the
current diagnostic slice as bounded evidence; longer-term stability and direct
Manager UI state remain deferred until a recurrence or a separately requested
UI evidence task.
