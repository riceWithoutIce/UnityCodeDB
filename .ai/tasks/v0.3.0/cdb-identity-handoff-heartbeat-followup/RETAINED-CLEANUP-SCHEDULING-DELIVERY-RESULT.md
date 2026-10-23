# Retained cleanup scheduling — commit/export result

Date: 2026-10-23. Status: COMMIT_PASS / EXPORT_PASS / ARTIFACT_CHECKS_PASS / NO_CONSUMER_DELIVERY.

## Commit

- Branch: `codex/retained-cleanup-scheduling`
- Commit: `89ebc1f97a4789838295a9a3697dc5997f0b8728`
- Parent: `e642737e3ca253e6b591d0a117a43fc6ca675a51`
- Tree: `b380fd534cf734f0a114f789325af677f66aa417`
- Scope: exactly four allowlisted product/test files from the proposal.
- Index: empty after commit.

The pre-existing validation-project, payload-generation dirty files and task
records remain outside the commit. No whole-tree staging or cleanup occurred.

## Package export and artifact checks

- Output: `.artifacts/exports/retained-cleanup-scheduling-89ebc1f/`
- ZIP SHA-256: `6b3c2eef36e12a390298fce6a6996363e5bd1672bf468de3cbbc9fb2f144e08e`
- ZIP size: 3,473,702 bytes
- Extracted Package: 667 files / 14,174,712 bytes
- Complete inventory: [RETAINED-CLEANUP-SCHEDULING-PACKAGE-INVENTORY.json](RETAINED-CLEANUP-SCHEDULING-PACKAGE-INVENTORY.json), SHA-256 `18f7076fd613eea6f743c090f4acf30f4df8cf8d9e76436b81a743e9f85c14d9`
- PathProvenanceOnly: PASS
- Affected retained-MCP fixture: PASS, 46 cases, Provider execution 0
- Four changed source hashes: source and extracted bytes match
- Package generation: `poc.44`
- Package version: `0.3.0-preview.5`
- Runtime contract hash: `ebf044f122f8fe878682caf5dee8ba8adb71068ea8bd8d24b5d720cee591acd5`

The result receipt is [RETAINED-CLEANUP-SCHEDULING-DELIVERY-RESULT.json](RETAINED-CLEANUP-SCHEDULING-DELIVERY-RESULT.json), SHA-256 `55d027868804cbd75e7bd1638a06f9e1b154407530bff9eb6f7f91aadfd35485`.

## Remaining gates

`CodedbTest_2` still references the prior `e642737-lifecycle-evidence`
Package in both manifest and lock. No Package copy, reference switch, Unity
operation or MCP call was performed for this repair. Consumer delivery requires
a separate authorization and confirmation that Unity is closed; human Unity
compile/Manager observation and real MCP status/query remain separate gates.