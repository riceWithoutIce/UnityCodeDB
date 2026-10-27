# S43–S45 local freeze and export proposal

Status: PREPARED / WAITING_FOR_USER_AUTHORIZATION. Nothing staged or committed.
This proposal records scope; it does not grant permission.

## Exact commit

Worktree: `.worktrees/cdb-v03-install-quarantine-admission`.
Branch: `codex/install-quarantine-admission`.
Expected parent: `4d2f60a583fe4c8d0046335e5c25f81ea3002306`.
Message: `feat(codedb): bind adapter queries to validated snapshots`.

Stage only the paths in COMMIT-FILES.json: 107 current Package changes including
complete poc.47/48/49 generations; S43/S44/S45 task records; and the candidate-
freeze contract/design/evidence directory. The manifest records content hashes
for every listed file except itself, whose exact path is explicitly included.
Do not use `git add -A`. Verify the empty initial index, parent, current content
hashes, generation byte preservation and exact staged path set before committing.
Any unrelated preexisting dirty state remains outside the commit.

This commit includes inherited S43/S44 source work, not just S45. Historical
candidate records remain historical. No frozen generation rewrite is authorized.

## One commit-derived export

Owned new output root, relative to this worktree:
`.artifacts/exports/poc49-s45-freeze-01`.
It is currently absent; refuse to overwrite if it exists at execution time.

1. Resolve the newly created commit and tree. Run the committed export script
   `com.rice.ai-codedb/Tests~/export-codedb-package.ps1 -Commit <new-SHA>
   -OutputRoot .artifacts/exports/poc49-s45-freeze-01` once.
2. The existing exporter archives only that commit's Package, validates byte
   closure and production materializer admission on the commit-stage Package,
   emits one deterministic single-root ZIP, extracts it to `review/`, and runs
   both gates again on that exact extraction. No metadata repair/reseal switches.
3. Run the extracted Package's `Tests~/test-codedb-adapter-snapshot.mjs` once,
   with cwd at the owned export root. This invokes its actual extracted
   generation writer/readers and Coordinator/PS worker: 26 focused case groups,
   child <=30 seconds, suite <=180 seconds. Provider and Editor lease remain
   explicit synthetic fixtures. No worktree production substitute is allowed.
4. Run the extracted Package's path-provenance-only check once. Compare the
   generation manifest, host-current, payload manifest and helper identities
   against the frozen source. Record the commit/tree, archive SHA-256, extraction
   identities, separate byte/admission/semantic results and test receipt paths.

The semantic suite creates and stops only its own isolated authenticated child
processes. These are local fixture tests, not real Provider/Unity/MCP acceptance.

## Stop and retention

Stop at the first unexpected failure, timeout, changed identity or unrelated
staged path. Preserve its logs and partial artifact. No automatic replay,
follow-up repair, reseal, replacement export or rollback of a successful commit
is included. Diagnose and return the original failure to the user.

Owner: S45 / UnityCodeDB v0.3 Planner. Output lifecycle: ACTIVE until this gate
returns; then retain one canonical passed archive/extraction for review, or mark
the failed attempt PROTECTED_EVIDENCE. Test receipts preserve first failures.
Next retention review: successor candidate acceptance or explicit abandonment.
No existing artifact/backup/history cleanup is included.

## Boundaries and handoff

Authorization requested as one bounded group: exact local commit, one local
commit-derived export, and the exact extracted-artifact checks above. Continue
all listed steps without repeated confirmations after approval and prerequisites.
No target delivery/reference switch, Unity operation, Install/Uninstall, real
Provider/MCP, independent-agent dispatch, push, tag, Release or publication.
An independent targeted review and real-environment acceptance remain downstream.

Current task: cdb-v0.3-p0-s45-adapter-snapshot
Current status: freeze proposal complete; source-focused PASS
Next notification: WAITING_FOR_USER_DECISION
Next action: approve or revise this bounded group
Human decision or authorization required: exact local commit/export/checks above
