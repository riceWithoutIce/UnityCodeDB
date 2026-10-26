# poc.46 freeze and export plan

Date: 2026-10-26. Status: `SCOPE_IDENTIFIED / NOT_COMMITTED`.

## Candidate boundary

The current worktree is based on `eee0e3a51fc821d4700722ab959272fabed89e09`.
The candidate selected by the local payload pointer is `poc.46`, sequence 46,
with 62 declared payload files. The current dirty Package boundary contains
the UI diagnostic consumer, candidate handoff engine, focused fixtures,
canonical closure generator, and the poc.46 payload metadata/generations.

The ten modified Package files relative to HEAD are:

- `Documentation~/v0.3.0-p0-host-action-execution.md`
- `Editor/AICodedbActivityPanel.cs`
- `Editor/AICodedbManagerWindow.cs`
- `Payload~/host-current.json`
- `Payload~/payload-manifest.json`
- `Tests/Editor/AICodedbManagerUiTests.cs`
- `Tests/Editor/OwnerIdentityV2Status.json`
- `Tests~/test-codedb-candidate-watch-handoff.ps1`
- `Tests~/test-codedb-package-release-closure.ps1`
- `Tools~/codedb-instance-engine.ps1`

The complete `Payload~/Generations/poc.45/` and `Payload~/Generations/poc.46/`
directories are part of the candidate closure. They must be staged from their
current bytes together with the two metadata files above; no historical
generation is rewritten.

## Existing evidence bound to this scope

- poc.45 then poc.46 successor closure and production admission: PASS;
- final poc.46 no-generation-change closure: PASS, 62 files, 0 mismatches;
- poc.46 candidate handoff harness: PASS, 59 checks;
- PowerShell parse and `git diff --check`: PASS;
- real Install, Unity, Provider and MCP: NOT RUN.

The idempotence implementation is limited to the canonical closure generator:
already projected anchors are reused, exact predecessor anchors are projected
once, and partial/duplicate/unknown mixtures fail closed. Runtime ownership and
identity checks remain strict.

## Freeze procedure

Before any commit or export, use an explicit path allowlist containing the ten
Package files, both generated generations, the two payload metadata files, and
the task records directly describing this candidate. Preserve all other dirty
or untracked files in the worktree. Capture HEAD, index, status, full staged
Package inventory, and every immutable generation hash before writing a commit.

Export only from that frozen commit. Run production payload admission and exact
Package byte closure on both the staged Package and extracted ZIP. Re-run the
affected handoff fixture against extracted bytes, keeping the evidence level
`HARNESS`. Do not deliver to a Unity project or retry Test5 as part of this
local freeze.

## Explicit exclusions

No Unity project mutation, Install/Uninstall, process control, MCP query,
history deletion, board update, push, tag or release is included. Consumer
delivery and the real lifecycle remain separate gates after this candidate is
reviewed and exported.
