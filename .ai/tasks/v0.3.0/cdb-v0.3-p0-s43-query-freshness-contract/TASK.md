# Task: cdb-v0.3-p0-s43-query-freshness-contract

## Metadata

- Product: UnityCodeDB
- Version: v0.3.0 / preview.5 successor
- Workflow: codedb-workflow-v2 revision 2.7
- Status: COMPLETE
- Planner/Coder: current session
- Review mode: GUARDED
- Execution mode: DURABLE_SESSION
- Session policy: REUSE_ONLY
- Requirement source: `Documentation~/v0.3.0-roadmap.md` freshness lanes and
  Runtime/Discover Read gates
- Predecessor: frozen `poc.46`, never edit in place
- Proposed successor: `poc.47`, package version remains preview.5 unless the
  identity route requires a separately aligned version change

## Objective

Make query results carry an explicit, attributable freshness outcome across the
Provider and adapter lanes, preserving old or uncertain results as STALE or
UNKNOWN instead of silently presenting them as complete. The result semantics
must reach search and context consumers through one worker contract.

## Scope and allowlist

In scope:

- successor generation copies of the poc.46 instance worker;
- direct worker result parsing, freshness normalization and bounded formatter;
- direct focused Node harness additions for Provider diagnostics, adapter status,
  mixed lanes, no-hit and context propagation;
- generation and payload identity metadata produced by the existing package
  identity route;
- this task's evidence records.

Out of scope: Provider implementation redesign, missing-index background startup,
Supervisor ownership, Manager/Bridge behavior, real Unity/MCP/Install, formal
response identity fields, performance, and the deferred shutdown/Play issues.

Protected: poc.46 bytes and all earlier generations, Test6 runtime/index/lease,
primary dirty state, old receipts and exports. No real index is deleted or edited.

## Frozen result contract

Every search/context response has a normalized freshness record before output:

`schema_version=1`, `overall` in `FRESH|STALE|UNKNOWN|STARTING`, `lanes` with
`provider` and/or `shader-adapter`, stable `reason`, and optional `snapshot_id`.

The worker may only report FRESH when the relevant producer explicitly supplies
freshness evidence. Provider text accepts one bounded diagnostic form:
`[CODEDB_FRESHNESS] {json}`. Unknown or malformed diagnostics become UNKNOWN.
Adapter results use the existing manifest/pending state only as evidence; absent
an explicit producer attestation they remain UNKNOWN. A no-hit with STALE,
UNKNOWN or STARTING is never formatted as a complete no-hit. Existing tool names
and arguments stay unchanged.

## Consumer closure

Producer: Provider text diagnostic or adapter manifest/state observation.
Decoder: successor worker `parseProviderSearchOutput` and adapter observation.
Normalizer: worker `collectUnifiedSearchEntries`.
Consumers: `formatUnifiedSearchResult`, `routeContextTool`, and all search tools.
Serializer: existing text response with a `[FRESHNESS]` line before hits.
Focused evidence: direct worker/harness fixtures only; no Unity or real Provider.

## Execution and evidence envelope

- User grant: direct approval to proceed with A design slice.
- L0: Node syntax and one named freshness-contract fixture batch.
- Affected L1: none; Unity/EditMode not requested.
- Explicitly not run: Unity, MCP/IPC, Provider, Install/Uninstall, process
  control, real indexes, full regression, export, commit, push or publication.
- Stop on contract ambiguity, identity drift, poc.46 mutation, or any failed
  focused scenario; preserve first failure and do not retry unchanged input.
- Generation transition must use the existing canonical identity/materializer
  route. No manual manifest hash edits.

## Definition of done

The successor source and focused harness prove freshness diagnostics are retained,
malformed/absent evidence is UNKNOWN, adapter uncertainty is explicit, mixed lane
results retain the strongest applicable reason, no-hit is not silently complete,
and context carries the same line. Package identity closure is separate and must
be recorded before any later delivery decision.
