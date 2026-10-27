# poc.46 freeze and export plan

Date: 2026-10-26. Current checkpoint: 2026-10-27,
`COMPLETE / REPAIRED_LOCAL_EXPORT_AND_EXTRACTED_HARNESS_PASS`.
See `POC46-FREEZE-EXPORT-RESULT.md` for the final candidate and evidence.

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

## Byte-policy repair authorized on 2026-10-27

Frozen candidate `cfefbca98e2f5e44a2d8a683008ae20164aeaa03` failed its
first export at production payload admission. The failed export directory
`export-cfefbca` remains retained, without a valid delivery ZIP. Git's existing
`*.ps1 text eol=lf` filter removed three CR bytes from the committed copies of
`scripts/codedb-project-common.ps1` in both poc.45 and poc.46. Their manifests
still describe the original working bytes. No other Package file differed
between the 736-file working inventory and the frozen commit inventory.

The user selected option 1: preserve poc.46 bytes and mark generated payloads
`-text`, then perform one new export verification. Apply the attribute only
under `com.rice.ai-codedb/Payload~/Generations/**`, using the Package-owned
`.gitattributes` after its existing text rules and historical byte exceptions.
The repository root attribute file is unchanged. Restage poc.45 and poc.46
under this policy; the expected blob changes are the two common scripts only.
Preserve all working Package bytes, generation identities, manifests, previous
commits, failure artifacts and unrelated files. Record the repair in a new
commit rather than amending the rejected snapshot. No runtime code or exporter
change is required. The newly exported Package must match every frozen Git
blob and pass both production admission and byte closure. Run the affected
59-check handoff HARNESS on the extracted bytes after export succeeds.

The two inherited EOF whitespace warnings in generated strict-json scripts are
retained because their exact bytes are manifest-bound. The earlier general
diff-check PASS above does not describe the cfefbca staged freeze: that freeze
retained these two warnings. Do not rewrite immutable payloads to remove them.
Restaging original common-script bytes additionally exposes six CR-at-EOL
whitespace warnings (three per generation); these are the intended preserved
bytes, not source edits. Keep those warnings explicit in the repair result.

Local preflight and execution evidence is owned by
`.artifacts/tests/install-handoff/git-byte-policy-20261027/`. This additional
grant includes the byte-policy repair commit, one new export, focused extracted
HARNESS and concise result recording. All exclusions above remain in effect.
