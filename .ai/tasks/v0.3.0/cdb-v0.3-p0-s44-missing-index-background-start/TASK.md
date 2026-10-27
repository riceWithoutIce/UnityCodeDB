# Task: cdb-v0.3-p0-s44-missing-index-background-start

## Metadata

- Product: UnityCodeDB v0.3
- Workflow: codedb-workflow-v2 revision 2.7
- Status: COMPLETE_FOR_SOURCE_AND_FOCUSED_EVIDENCE
- Predecessor: `cdb-v0.3-p0-s43-query-freshness-contract`, successor `poc.47`
- Successor: `poc.48`, generated through the canonical package release-closure
  route
- Review mode: GUARDED
- Execution mode: DURABLE_SESSION / REUSE_ONLY

## Objective

Allow an existing project instance with a missing Provider/adapter index to
publish the authenticated Coordinator and Provider control service, return a
bounded `STARTING` / `INDEX_MISSING` query result, and queue exactly one initial
adapter build under the existing adapter worker owner. Candidate admission is
not weakened and no synchronous query wait is added.

## Scope

Changed successor copies only:

- `coordinator/codedb-watch-coordinator.mjs`
- `scripts/manage-codedb-project-watch.ps1`
- `wrapper/codedb-project-instance-worker.mjs`

The coordinator permits the output manifest to be absent at startup, queues one
initial build when manifest or index is missing, and retains normal post-build
manifest validation. The watch manager skips only the pre-start freshness repair
when the index is absent and reports the bounded starting condition. The worker
maps missing adapter input to `STARTING/INDEX_MISSING` and continues bounded
mixed-lane queries.

Protected: all earlier generations, Test6 runtime/index/leases, Provider,
Unity, frozen dirty state, and existing receipts. No real index is removed.

## Evidence

- Node syntax checks for successor worker and Coordinator.
- PowerShell 5.1 parser check for the successor watch manager.
- Isolated source-contract fixture asserting missing-index startup does not
  require a pre-existing manifest, exactly one initial build queue marker is
  installed, and worker output uses STARTING/INDEX_MISSING.
- Canonical package closure and production payload admission for `poc.48`.

Explicitly not run: Unity, MCP/IPC, Provider, real indexes, Install/Uninstall,
process control, full regression, export, commit, push or publication.

## Acceptance boundary

This proves the successor source contract and isolated scheduling evidence. It
does not prove a real Provider can build an empty project index, a user-facing
SLA, or complete R4. Real missing-index acceptance remains a later independent
gate. `poc.47` and earlier generations remain retained.
