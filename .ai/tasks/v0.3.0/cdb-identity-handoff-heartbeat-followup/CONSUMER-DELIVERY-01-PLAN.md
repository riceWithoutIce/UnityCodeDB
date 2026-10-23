# CodedbTest_2 diagnostic Package delivery

Date: 2026-10-23. Status: AUTHORIZED / EXECUTED_ONCE / PASS.

Execution completed without retry. See
[CONSUMER-DELIVERY-01-RESULT.md](CONSUMER-DELIVERY-01-RESULT.md).
The original envelope below is retained as the delivery scope.

The user explicitly approved delivery after the exact-artifact focused PASS,
then answered that the CodedbTest_2 Unity Editor is closed. This is one delivery
envelope; it does not authorize reopening Unity or operating CodeDB services.

## Frozen source

- Commit: `e642737e3ca253e6b591d0a117a43fc6ca675a51`.
- Accepted ZIP SHA-256:
  `82ab329609fe1b6f05ba7fe34a19279fd005b28a3a07c6a20c6d8d8815a18de4`.
- Copy source: `<task-worktree>/.artifacts/exports/lifecycle-evidence-e642737-desktop-modules-02/review/com.rice.ai-codedb/`.
- Full inventory: 667 files / 14,154,570 bytes; production admission, byte
  closure, extracted PathProvenanceOnly and 91 focused IPC checks are PASS.

## Exact external write authority

The explicitly selected consumer is `<consumer-root>` = CodedbTest_2.
Derive its existing sibling Packages root as `<consumer-root>/../Packages/`.
The new, absent destination is
`<consumer-root>/../Packages/e642737-lifecycle-evidence/com.rice.ai-codedb/`.
This external destination is authorized only as the target project's Package
dependency; task outputs and backups stay inside the task worktree.

Back up original manifest/lock bytes at
`<task-worktree>/.backups/cdb-identity-handoff-heartbeat-followup/consumer-delivery-01/`.
Reject a pre-existing backup or destination and any reparse-point escape.

Only these two consumer files may change:

- `<consumer-root>/Packages/manifest.json`, CodeDB dependency value only.
- `<consumer-root>/Packages/packages-lock.json`, CodeDB version value only.

Old reference:
`file:../../Packages/61dcd26-s42-ipc-compile-repair/com.rice.ai-codedb`.

New reference:
`file:../../Packages/e642737-lifecycle-evidence/com.rice.ai-codedb`.

Each file must contain the old byte sequence exactly once. Replace that sequence
without reformatting the JSON or changing any other dependency/lock field.
Resolve both new references from their containing Packages directories and
require they point to the copied Package. Capture original and planned bytes
before writing; verify the full destination inventory before switching.

## Protection and stop rules

Preserve the prior Package, project `.codex/config.toml`, selected pointer,
selected instance manifest, fixed query probe, freshness probe and present
associated meta files. Recheck protected bytes and unrelated worktree state.
No Install, Repair, Restart, Uninstall, module/configuration change, process
termination, Unity launch or MCP call is included.

On first mismatch, copy/write error or partial effect, retain the delivery
receipt, backups and created effects and stop. No retry, overwrite of historical
evidence or automatic rollback. A filesystem copy/reference switch PASS is
separate from later human compilation/Manager state and runtime observation.
