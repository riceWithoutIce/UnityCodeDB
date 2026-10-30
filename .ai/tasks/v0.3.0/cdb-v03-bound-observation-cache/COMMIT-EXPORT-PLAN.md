# Bound observation repair: local commit and exact-artifact plan

Status: PREPARED / AUTHORIZATION_PENDING, 2026-10-28.

The user's "ok 继续" accepts the preceding source/isolated result and authorizes preparation of the next gate. It does not explicitly initiate commit, export, delivery or real lifecycle operations. No staging, commit, export, generation, project reference switch or real Unity operation has happened in this preparation.

## Frozen candidate and exact scope

- Checkout: G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission.
- Branch: codex/install-quarantine-admission; expected HEAD 9f76fd1ea56d22025f7720ba7af9f3ceba77332c. Index is empty.
- Proposed single commit message: `fix: bind runtime observations through lifecycle cache`.
- Exact proposed commit: the 25 paths and current hashes in COMMIT-FILES.json: 10 modified Package implementation/test files and 15 records/harness inputs from this task. No unrelated untracked records, .artifacts evidence, this plan or its scope manifest are implicitly staged. Preserve all existing dirty/untracked/history.
- Source admission: F02-PUBLICATION-CHECK-SNAPSHOT.json current file/evidence/history hashes match. F02-PUBLICATION-REREVIEW.md closes F01/F02/F03 at source/isolated evidence scope. The erroneous interim null/null exception finding is explicitly withdrawn; original report remains preserved.
- Candidate Package remains 0.3.0-preview.5, payload/generation poc.52, sequence 52. No new generation is proposed: changed production files are Package Editor/Tools consumers, outside payload generation projections. Package launcher resolves Tools~/codedb-project-supervisor.mjs; materializer dot-sources Tools~/codedb-integration-control.ps1. Schema-2 INTEGRATION_OBSERVATION producer/decoder is Package PS -> C#; no matching decoder was found in the selected immutable poc.52 generation.
- Artifact identity is the future exact commit + ZIP SHA256, distinct from the previous 9f76fd1 candidate even when Package/payload versions match. Do not present an old installed instance or prior ZIP as this repair's acceptance.

## Completed read-only preflight

- Tests~/test-codedb-package-boundary.ps1 -PathProvenanceOnly: PASS; instance manifest helper projections=3, PS decoding/admission bindings=2, Node bindings=2.
- Tests~/test-codedb-package-release-closure.ps1 with explicit absolute PackageRoot and logical AdmissionProjectRoot under this checkout .artifacts/x: PASS. Production admission file_count=71; byte closure source_count=71, mismatch_count=0; native build VerifyOnly passes for flat and selected-generation copies. This invokes read-only validators, not a build/install. The logical admission root remains absent.
- The first closure invocation failed while evaluating its default PackageRoot (PSScriptRoot empty under this PS5 parameter default). It did not run payload admission or alter source. Passing the explicit absolute PackageRoot resolved this invocation defect once; no product or validator change.
- Actual generation manifest SHA256: b53deb86a3a908cd15cf5088069a53984527e729335b26d4979522d80f74ef91.
- host-current SHA256: 18644669089f6423857d376ccf9d320f0e8f06acc0d6267e1ec90890304d67b3.
- runtime contract SHA256: e8da93a6df9043be27ac0a450455aff770fef8eb7b49f2c981debe429c3d43c7.
- Read-only git hash-object comparison: all 71 payload sources retain identical bytes with current Git filters. No payload, manifest, version or immutable generation changed. Ordinary Editor/test files may normalize line endings; extracted-byte semantic checks remain mandatory.
- Existing isolated assembled receipt: bound-observation-publication-check-01, 61 checks PASS. Existing static compile PASS. No unchanged semantic tests rerun during preparation.

## Requested local phase

1. Re-admit HEAD, empty index and exact COMMIT-FILES hashes. Stage only those paths, inspect staged scope and payload immutability, create one local commit with the message above. Unexpected state stops before commit; no reset/clean or unrelated staging.
2. Invoke existing Tests~/export-codedb-package.ps1 -Commit <new SHA> -OutputRoot .artifacts/x/<new short SHA>-bound-observation once. Output must be new. Preserve first failure and full stdout/stderr. Export uses the frozen commit, never the dirty worktree.
3. Require byte/hash closure and production materializer read-only admission on BOTH commit-stage Package and exact ZIP extraction. Record ZIP SHA256, all entry hashes/counts, contract/generation hashes and exact single Package root. No in-place artifact repair or automatic export replay.
4. Close schema-2 observation and lifecycle/cache/Manager consumers using exact extracted sources in one bounded assembled scenario. This is an artifact-specific check, not a rerun of an unchanged worktree scenario.
   - The exported ZIP intentionally contains Package only. Existing assembled harness refers to repository .ai fixture hosts; prepare a task-owned relocation adapter using commit-derived fixture hosts and exact extracted Node/PS/C# sources.
   - Treat evidence root, Package root, task-host root and compiler/reference-manifest root as separate explicit authorities. Relocate path anchors only; do not change assertions or production method bodies. Do not add repository task content to the consumer ZIP, copy worktree production sources into it, or loosen production ownership checks.
   - Existing pinned Node/PS7/compiler/reference inputs from the accepted receipt are reused with hashes. Compile and execute extracted actual Editor sources. Explicit UnityEngine.Application native boundary, synthetic lower installation/provider/coordinator facts and controlled expiry remain declared; no native Unity initialization or real Provider.
   - The 61-check behavior scope remains observation pairing, Starting -> Ready, expiry -> fresh evidence, old/foreign/epoch rejection, management-only MissingPrerequisite/NeedsAttention via actual five-argument lifecycle publication, runtime high-water retention, terminal ordering and Manager/action separation. Also compile extracted affected Editor/test sources with the existing manifest-bound static compiler.
   - Use short, manifest-bound repo-local fixture/TEMP/TMP/LOCALAPPDATA roots; authenticate only owned fixture shutdown. Each scenario <=180s; mechanical corrections <=2 and semantic corrections <=2 with concrete changed cause. Preserve failing receipts. Missing closure blocks delivery; scope expansion, new dependency, generation/identity mismatch or need for real Unity returns to user.
   - Compare every extracted entry before/after validation; require all unchanged. Keep byte closure, artifact semantic evidence and real acceptance separate.
5. Return EXPORT-RESULT.md with exact candidate identity and evidence. Do not automatically commit postcommit results. Return all in-scope artifact findings once; no new full audit or whole-Package suite.

This approval request is for one local commit, one export and bounded exact-artifact verification. It excludes push/tag/Release/board updates, consumer access/delivery/reference changes, real Install/Uninstall/Repair, Test7/Test8 execution, Unity/MCP/UI, lease diagnostics/repair and cleanup.

## Downstream boundary

After exact-artifact checks pass, prepare a separate delivery plan for existing Test8, preserving its instance, activation and retained failure evidence. Obtain fresh human confirmation that Unity is closed before any reference mutation. Previous shutdown records are not current close confirmation. A Package reference change alone does not establish runtime/instance readiness or authorize reinstall/upgrade. Human owns Editor selection and UI execution. Test7 migration, lease-loss cause, exit/Play issues, F1 and v0.3 release remain independent open gates.
