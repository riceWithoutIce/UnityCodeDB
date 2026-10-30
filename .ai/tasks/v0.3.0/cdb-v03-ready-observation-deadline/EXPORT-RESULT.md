# Exact Ready candidate export result

2026-10-29. Status: LOCAL_CANDIDATE_FROZEN / EXACT_ARTIFACT_ISOLATED_PASS /
WRITER_STOPPED / ARTIFACT_REVIEW_PENDING. This is not Test8/Unity acceptance.

## Candidate and one export

One scoped local commit was created:
`3beb2c7ff35ce2159273a5f795b6f2e54ff427fb`
(`fix: bound integration observations and readiness state`).
The parent is `eebb46c3b1ed2094b44d3e4e59eae2197b7b3b64`.
COMMIT-FILES.json enumerates exactly 28 files: seven reviewed production changes
and 21 existing Ready task records/fixture inputs. All 17 reviewed snapshot
hashes matched before staging. Staged and committed paths/blobs matched the
manifest. Index is empty; unrelated untracked history remains. No immutable
payload, Package metadata, version, generation or schema was changed.

The existing commit-derived exporter ran once, without retry:
`com.rice.ai-codedb/Tests~/export-codedb-package.ps1 -Commit 3beb2c7...`
Output root: `.artifacts/x/3beb2c7-ready-observation`.
Both commit-stage and exact-ZIP byte closure and read-only production payload
admission passed. Native-build validation performed by that existing exporter
also passed; no new tool or dependency was installed.

- ZIP: `com.rice.ai-codedb.zip`, 5137502 bytes; 955 entries/files.
- Extracted Package bytes: 19250918.
- SHA256: `bec072f45371b049c8d20b3bee75ce39db3a8e343ccd65c94765cff6c11a54b5`.
- Package version: `0.3.0-preview.5`; generation: `poc.52`.
- Runtime contract SHA256:
  `e8da93a6df9043be27ac0a450455aff770fef8eb7b49f2c981debe429c3d43c7`.
- Generation hash:
  `b53deb86a3a908cd15cf5088069a53984527e729335b26d4979522d80f74ef91`.
- Host-current hash:
  `18644669089f6423857d376ccf9d320f0e8f06acc0d6267e1ec90890304d67b3`.

Every extracted entry matches the corresponding committed Git bytes and the
commit-stage Package. ZIP and all extracted entry hashes were unchanged after
the artifact tests. The entry inventories are retained before and after.

## Exact artifact assertions

`verify-ready-artifact.mjs` reads fixture/consumer/host inputs from this commit
and only relocates explicit root/input paths. C# compiles the exact ZIP Editor;
Node dispatch and PS classifier execute exact ZIP sources. The fixture's
materializer adapter supplies the same reviewed lower facts and dot-sources
the exact extracted classifier. No worktree production source was substituted.

Transport retained all 77 assertions and passed: actual compiled C# NamedPipe
through production Node and PS, slow success, bounded queue/timeout, canceled
first caller plus surviving coalesced caller with one classifier, exact binding,
truthful Starting/Checking/unconfirmed, original Ready history/freshness,
terminal/cursor/action preservation and adjacent guards. Timings were 2347 ms
slow success, 15013 ms queue budget, 15006 ms timeout, 1528 ms bounded preflight.

F2 retained all six assertions and passed: normal production lifecycle IPC →
awaited preflight → final Ready, cross-stage shared-budget exhaustion at
15007.7854 ms → false/unconfirmed, and changed activation epoch → late rejection.
These are isolated timings, not a live startup/performance/SLA measurement.

The current Ready transport host is F2-specific. For the transport scenario,
the adapter selects the existing commit-derived predecessor assembled-host.ps1
whose invocation is AssembledConsumer, and relocates its consumer input path to
the unchanged committed transport-consumer.cs. F2 uses the committed Ready
host/F2Consumer. No invocation logic, consumer assertion or production code was
modified. The source/adapter hashes and each path substitution are retained.

## Consumer resolution and remaining boundaries

Read-only extracted-source binding confirms Launcher derives Supervisor from
captured PackageRoot/Tools; the materializer resolver validates that Package
root; Supervisor derives its materializer there; the materializer loads its
adjacent integration classifier. The isolated fixtures execute those selected
paths. This establishes Package routing, not real consumer activation or an
already-running daemon switching code. No real consumer was read or written.

Synthetic boundaries remain: lower installation/prerequisite/configuration and
coordinator facts, Application native shim, controlled freshness clock and
selection mutation. Native Unity import/callbacks/Play/reopen, NUnit, real
Provider/MCP, Test8, delivery/activation, lease continuity and release remain
NOT_RUN. Direct fallback is not separately composed by the F2 scenario.

No artifact-specific failure occurred; earlier task failures remain intact.
No export retry, in-place product/artifact repair, commit of postcommit receipts,
push/tag/release, consumer operation, Unity/MCP or external process control.
Only owned isolated child processes ran and were authenticated/stopped. Writer
completed and stopped before any artifact Verifier; no Verifier was started.

## Receipts

- `export-once.log`: exporter closure/admission and exact ZIP identity.
- Output `artifact-evidence/commit-manifest-closure.json` and
  `commit-byte-closure.json`: 28 committed files and all 955 exact Package files.
- Output `artifact-evidence/artifact-result.json`: final artifact PASS and
  ZIP/entry immutability.
- Output `artifact-evidence/{transport,f2}-hosts/input-provenance.json` and
  `relocations.json`: commit-derived inputs and path-only relocation.
- `.artifacts/tests/cdb-v03-ready-observation-deadline/artifact-3beb2c7-transport`
  and `artifact-3beb2c7-f2`: actual compile/source/consumer/runtime receipts.
- `ARTIFACT-SNAPSHOT.json`: stable identities and receipt hashes.
