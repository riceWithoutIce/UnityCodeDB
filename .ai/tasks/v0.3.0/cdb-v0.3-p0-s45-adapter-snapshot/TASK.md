# S45 — Adapter snapshot closure

User authorized implementation on 2026-10-27: “好的 开始”.
Contract: ../cdb-v03-release-gate-candidate-freeze/ADAPTER-SNAPSHOT-CONTRACT.md.
Active envelope: deep, 60 minutes; isolated dynamic suite <=180 seconds, each child scenario <=30 seconds.
Stop at first unexpected scenario failure, preserve receipt. At most two same-cause repairs;
two independent failure causes require reassessment. No broader regression without cause.

## Scope

Create next canonical successor from poc.48 (derive sequence through release closure).
Protect all poc.46/47/48 bytes and existing dirty records. Do not modify Test6/Test7.
Implement schema-2 writer, full decoder, per-query scoped content verification,
single-owner missing/legacy background build and direct consumers. Provider remains
pinned and UNKNOWN; full R4 stays OPEN.

Canonical source: Tools~/codedb-text-adapter-snapshot-contract.json and
Tools~/codedb-text-adapter-snapshot.mjs, with a thin PowerShell helper projected to
successor shared/. PS producer/consumers delegate to the same Node implementation
(Node is an existing prerequisite). Preserve existing PS lock and atomic File.Replace.
No second JSONL codec or fallback parser. Auxiliary projections precede index commit.

Allowed changes: new canonical helpers; successor scripts build/probe/check/refresh/
common/manage-watch and wrapper/instance-worker, coordinator; materializer helper
allowlist, canonical generation/reseal path and release-closure tests; direct Editor
availability branch only if auxiliary manifest gates health; focused tests and task records.
Keep authentication, output cleanup paths and owner process controls unchanged.

Direct-consumer closure discovered during implementation: successor validate-codedb-mcp-project-config.ps1
must not reject registration because an auxiliary manifest is absent; failed-candidate
inventory in codedb-instance-engine.ps1 must accept the schema-2 bound projection.
Keep providerName/output ownership fields in that projection. The retained-candidate
fixture now calls the actual producer rather than writing an empty legacy index.
The Editor manifest row is UI diagnostics only (GetTextAdapterState is used solely
by Manager rendering); no Editor or main-thread I/O change is required.

## Validation

L0 syntax, descriptor/policy binding, protected generation hashes and package admission.
L1 actual PS builder -> Node and PS consumers; whole-index rejection, strict encoding,
line numbering, zero files, source set/content changes, pending build, legacy, auxiliary
loss, budgets, failed atomic publication. Isolated actual Coordinator/adapter worker
startup with explicit Provider fixture, synchronization barriers, authenticated local
fixtures, owned process cleanup. Source assertions alone do not close dynamic gates.
Numeric limits are exactly those in the accepted contract. Test seams only lower limits
or inject barriers; production callers cannot raise limits.

## Exclusions

No commit, export, delivery, Unity launch/tests, real Provider or MCP, Install/Uninstall,
remote changes, Test6/Test7 runtime reads/writes. Do not close full R4 or existing bugs.

## Completion

FOCUSED_IMPLEMENTATION_INTEGRATION_PASS. See RESULT.md / RESULT.json.
Implemented successor: poc.49. Final test command:
`node com.rice.ai-codedb/Tests~/test-codedb-adapter-snapshot.mjs` (26 case groups,
three child scenarios, each <30 seconds; whole final batch <180 seconds).
The canonical source-authoring command was Windows PowerShell 5.1 with explicit
PackageRoot, test-codedb-package-release-closure.ps1 -RepairCanonicalMetadata
-ResealSelectedGeneration. This runs byte closure and actual ValidatePayload;
it does not export or install. Initial creation used -SuccessorGenerationId poc.49.
Protected generations, syntax and source-hash binding PASS. External acceptance
and full R4 remain OPEN; no independently dispatched review was performed.
