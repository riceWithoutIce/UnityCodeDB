# Retained cleanup scheduling — exact commit/export proposal

Date: 2026-10-23. Status: PREPARED / AWAITING COMMIT-EXPORT AUTHORIZATION.

This is a new delivery envelope for the current four-file repair. It must not
reuse the earlier `e642737` diagnostic export or its consumer switch. No Git
commit, Package export, consumer copy, manifest write or Unity operation has
been performed for this repair.

## Frozen source boundary

- Checkout: `<repository-root>/.worktrees/cdb-identity-handoff-heartbeat-followup`
- Base HEAD: `e642737e3ca253e6b591d0a117a43fc6ca675a51`
- Proposed branch: `codex/retained-cleanup-scheduling` (create only after approval)
- Proposed subject: `Avoid repeated cleanup scheduling for retained effects`
- Index: must be empty immediately before the approved sequence

Exact product/test allowlist, with current working-tree SHA-256 and Git blob:

| Path | SHA-256 | Git blob |
| --- | --- | --- |
| `com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1` | `1fd30107b3229d6a118d1f004d2ea868b3c330f5ba46d9259cd4bac16e86589d` | `02306d22a04fd600507e9921bab85db7ec38d198` |
| `com.rice.ai-codedb/Editor/AICodedbHostPayloadMaterializer.cs` | `395ea102eca638bbaa572b67d984d85364cfbf660eefe9fc021dadb9a38e9402` | `6a8483f3352d08779529f7d16bb022805fed6d7c` |
| `com.rice.ai-codedb/Editor/AICodedbEditorLifecycle.cs` | `6ed53946ec982dd7bb82a13395327ca27c58566f191e9d7f4c985d50ca40f91a` | `6357a8f62c38e91c629b4bb4f0a0a4a936972517` |
| `com.rice.ai-codedb/Tests/Editor/AICodedbEditorLifecycleTests.cs` | `f454cb1f447f79e7c3a058e09e13b8094ea1600346b5cd7572609f1feb781ed3` | `08cc372edf3511272f8e5224605a8ea114d00e05` |

All other dirty files remain excluded and must be preserved, including the
validation-project settings, payload generation files and the untracked test
metadata. No whole-tree staging or normalization is allowed.

## One bounded sequence after approval

1. Recheck base, branch absence, empty index, allowlist bytes/modes and all
   unrelated dirty-state fingerprints. Create the proposed branch and commit
   exactly the four paths. Verify parent, scope, raw hashes and complete tree.
2. Run the existing exporter against that exact new commit into a new
   repository-local task artifact directory. Require commit-stage and exact ZIP
   extraction byte closure, production payload admission and complete inventory
   equality. Do not regenerate generations or repair exporter behavior in this
   envelope.
3. On the exact extracted Package, run the existing PathProvenanceOnly gate
   once and the affected focused fixture set once. Confirm all four frozen
   source hashes and no machine-local absolute paths in the shipped artifact.
4. Record commit/parent/tree, Package version and generation, ZIP hash,
   extracted Package inventory, focused results, and preservation checks. Stop
   before consumer copy or manifest/lock changes.

## Package identity and provenance checks

The candidate is an internal Package repair on the existing v0.3 baseline:
Package version remains `0.3.0-preview.5`, generation remains `poc.44`, and no
immutable generation or public MCP schema is changed. The artifact checks must
bind the extracted Package to the exact commit, reject machine-local absolute
paths, compare the complete inventory and preserve the prior Package. These
checks are required before any later consumer delivery proposal.

## Separate later gates

Consumer delivery requires a new explicit authorization, confirmation that
`CodedbTest_2` is closed, a sibling Package destination derived from the
consumer root, exact inventory verification and a reference-only manifest/lock
replacement. Unity reopen, compile/Manager observation and real MCP status/query
are separate human/client gates. This proposal makes no claim about heartbeat,
identity handoff or all transient UI states.

The sequence stops on base/index drift, scope drift, closure/admission failure,
path-provenance failure or timeout. There is no automatic retry, rollback,
consumer switch or process control.
