# Exact Ready artifact verification

Date: 2026-10-29. Status: PASS / EXACT_ARTIFACT_ISOLATED.
Findings: none within this limited export review. Writer was stopped before
admission. Only this report was written; no product edits, suite reruns,
Unity/MCP/Provider/Test8/consumer operation or process scan was performed.

## Scope and identities

Reviewed candidate: `3beb2c7ff35ce2159273a5f795b6f2e54ff427fb`, parent
`eebb46c3b1ed2094b44d3e4e59eae2197b7b3b64`.
The commit contains exactly the 28 COMMIT-FILES.json paths: seven reviewed
production files and 21 Ready task records/fixture inputs. Independent comparison
found no extra/missing paths or mismatched committed blob identities. No Package
metadata or immutable Payload generation path was changed. Tracked worktree and
index are clean; unrelated untracked history remains.

Exact ZIP: `.artifacts/x/3beb2c7-ready-observation/com.rice.ai-codedb.zip`.
Size: 5137502 bytes; 955 file entries.
SHA256: `bec072f45371b049c8d20b3bee75ce39db3a8e343ccd65c94765cff6c11a54b5`.
Package `0.3.0-preview.5`, generation `poc.52`, runtime contract SHA256
`e8da93a6df9043be27ac0a450455aff770fef8eb7b49f2c981debe429c3d43c7`.
All 19 ARTIFACT-SNAPSHOT receipt hashes and the ZIP hash match.

## Byte closure and production admission

Independent read-only checks found all 955 extracted files byte-identical to
the commit-stage Package and its recorded inventory. Git hash-object comparison
of every extracted file matched the corresponding committed blob. Direct ZIP
stream hashing found every entry equal to that inventory, with no extra or
missing entry. The before/after inventories are byte-identical; current extracted
and stage contents and current ZIP still match their recorded hashes.

The single exporter log records PASS for both commit-stage and exact-ZIP
production payload admission, native source/build/binary binding and byte
closure. Generation, host-current and runtime-contract hashes agree with the
export receipt. No export retry or artifact repair is indicated. This review
verified the retained evidence and bytes; it did not rerun exporter/build gates.

## Exact extracted execution provenance

Both scenario hosts and fixtures were independently reconstructed in memory
from their declared commit inputs plus relocations.json. Their saved bytes match
that reconstruction exactly. The changes are only the declared evidence roots,
extracted Editor/Node/classifier/helper paths and explicit consumer input path.
All four committed consumer/boundary inputs match their relocated copies.

Transport uses the existing commit-derived predecessor AssembledConsumer host,
with its consumer input redirected to the unchanged Ready transport-consumer.cs.
F2 uses the committed Ready F2Consumer host. These are explicit pinned host/input
selections permitted by EXPORT-EXECUTION.md, not modified scenario logic.

For each run, all 37 recorded C# source hashes match: 35 Editor sources originate
under the exact extracted Package and two are committed isolated-host inputs.
The producer Node and classifier hashes match the exact extracted Tools files.
The hosts compile these recorded sources and invoke the expected compiled
consumer; no worktree product source is substituted.

Retained artifact results are PASS: 77 transport assertions and six F2 lifecycle
assertions. They cover the declared pipe/dispatch/classifier path, cancellation,
coalescing, bounded waits, product/history/binding checks and production IPC ->
awaited preflight -> final acceptance, including shared-budget exhaustion and
changed activation epoch. Isolated timings remain measurements of these fixtures,
not a startup SLA or performance acceptance. F1-F4 were not reopened.

## Tools binding and limits

Extracted-source inspection agrees with consumer-tools-binding.json: Launcher
derives Supervisor from captured PackageRoot/Tools; ProcessRunner validates the
resolved Package materializer; Supervisor derives its materializer from its
explicit packageRoot; the materializer loads the adjacent integration classifier.
The isolated adapter provides synthetic lower facts and dot-sources the exact
extracted classifier. This establishes source routing and isolated execution,
not real consumer activation or replacement of an already-running daemon.

Declared NOT_RUN boundaries remain: native Unity import/callbacks/Play/reopen,
NUnit, actual machine prerequisites, real Provider/MCP, Test8 delivery/activation,
lease continuity, real consumer acceptance, performance and release. Direct
fallback is not separately composed by the F2 scenario. Synthetic lower
installation/prerequisite/configuration/coordinator facts, Application shim,
controlled freshness clock and selection mutation remain explicit.

The agreed exact-artifact evidence is closed and no current finding remains.
Next stage is separately authorized Test8 delivery planning and fresh human Unity
close confirmation, as stated in EXPORT-EXECUTION.md; no delivery or activation
was admitted or executed by this review. Verifier stopped.
