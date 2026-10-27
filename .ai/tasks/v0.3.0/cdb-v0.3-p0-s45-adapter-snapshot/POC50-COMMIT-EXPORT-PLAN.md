# poc.50 F1/F2 commit and local export

User said "continue" after the concrete proposal to freeze the poc.50 repair
commit, then perform local export and byte validation. This records that bounded
grant; source repair/review is complete. No delivery or publication authority.

Worktree: .worktrees/cdb-v03-install-quarantine-admission.
Branch: codex/install-quarantine-admission.
Expected parent: a7c8efe00fddf76a397a28c7c605a8773efceea0.
Commit message: fix(codedb): reconcile adapter snapshots at coordinator startup

Commit only the five reviewed modified Package files, complete poc.50 generation,
and this S45 task's new review/repair/freeze records. Generate POC50-COMMIT-FILES.json
from that exact list, with byte hashes and Git-filtered object IDs. Preserve the
two unrelated untracked task directories. No git add -A; reject a nonempty initial
index, changed reviewed hashes, unexpected parent or staged paths. The source
snapshot remains FIX-F1-F2-REVIEW-SNAPSHOT.json; historical reports retain their
pre-commit/unexported descriptions. Preserve frozen older generation/ZIP bytes.

Run the existing commit-derived exporter once, with output root
.artifacts/exports/poc50-s45-f1-f2-freeze-01; refuse overwrite. Commit-stage and exact
ZIP extraction must pass byte closure and production materializer admission.
No repair/reseal flags. Compare commit-stage/extracted file inventories and bytes,
and extracted identities to the reviewed snapshot (account for Git normalization
only outside manifest-bound payload; never silently alter protected payload).

Required affected-consumer artifact verification uses the exact extracted
Package's existing adapter harness once: 7 scenarios / 36 groups, <=30 seconds per
child, <=180 seconds total. Use this worktree as cwd so its existing test-owned
.artifacts/t/<run>/<scenario> layout retains the reviewed <=258-char consumer
budget; all production files still come from the extracted Package. Synthetic
Provider/resolver and controller-bound synthetic Editor demand only. No user's
Provider, Unity, MCP or project. Run extracted path-provenance-only check once.
These checks establish artifact evidence, separate from source-focused PASS.

Stop at first unexpected failure or timeout; retain partial output and commit.
No repair, reseal, replacement export, retry or rollback of a successful commit.
Inherited formatting bytes stay unchanged under the prior approved exception;
do not repair historical payload just to satisfy whitespace style checks.
Staged preflight found exactly one such warning: poc.50/shared/codedb-strict-json.ps1
line 225, new blank line at EOF. It is byte-identical to protected poc.49's file,
SHA-256 cf30671af81fdf06be2a45be2749e35667032324c40005e59ab516aa853e42a4.
Retain this inherited warning under the existing exception; no source-byte repair.

Record commit/tree/parent, exact staged paths, ZIP SHA-256, metadata identities,
separate byte/admission/semantic/path results, test receipts and retained failures
in the new output root. Protect the resulting artifact until successor acceptance
or explicit abandonment review. No cleanup, target-reference switch, delivery,
Unity/Install/Uninstall/real Provider/MCP, agent dispatch, push/tag/Release.
