# S45 F1/F2 bounded repair

User approved on 2026-10-27 after alignment: Coordinator performs bounded startup
reconciliation through the canonical snapshot module; PS query-assisted Read keeps
availability/freshness. Scope is F1/F2 and nearest regressions only.

Base: a7c8efe00fddf76a397a28c7c605a8773efceea0 in the existing explicit worktree.
Protect every poc.46/47/48/49 file and the poc.49 export/evidence byte for byte.
Create canonical next generation (expected poc.50) through the existing generator;
only that unexported successor may be resealed while authoring.

## Implementation and consumer closure

- Factor source-scope observation out of the existing query implementation in
  Tools~/codedb-text-adapter-snapshot.mjs. Query and new startup assessment reuse
  the same decoder, source policy and validation. No new codec or schema.
- Startup assessment uses the existing query ceilings (including 1000 ms,
  query_files/entries/source_bytes). It selects no search hits. FRESH causes no
  startup build; missing/invalid/legacy/policy-unattested/changed or unconfirmed
  assessment queues at most one request through the existing Coordinator queue.
  If normal watcher work already queued/running, coalesce rather than enqueue a
  redundant startup build. No new retry loop; failure retains the old index and
  existing build error path. Log assessment state/reason and queue disposition.
- Change successor Coordinator only. Existing Ensure remains the actual entry
  exercised by regression. Preserve Provider checks, ownership/authentication,
  single worker, atomic publication, watcher buffering and output cleanup rules.
- Change successor PS probe Read to consume the complete query result, report
  INCOMPLETE when unavailable/stale/unknown, and print complete NO HIT only on a
  usable FRESH complete empty result. Preserve explicit Path live-read behavior.
- Consumers: canonical Node query and successor Coordinator; successor PS probe;
  unchanged PS shim/builder and worker import bindings. Generation projection,
  manifests and OwnerIdentityV2Status fixture use the canonical closure route.
  Focused harness uses actual PS Ensure/config/freshness and Coordinator/worker/
  builder, with a synthetic Provider and synthetic authenticated Editor demand.
  The isolated fixture substitutes only the machine Provider resolver helper to
  select its synthetic executable; no real machine prerequisite is read or
  claimed. Ensure/common/config/freshness and the owner/lease/authentication
  logic remain production code. Declare this downstream seam in each receipt.

Allowed source changes: canonical Node helper; new successor; selected metadata
and generated fixture; existing focused adapter harness and task records. A
necessary additional production consumer requires scope reassessment.

## Evidence and budgets

One <=60-minute repair window; isolated dynamic suite <=180 seconds, each child
scenario <=30 seconds. Stop at first unexpected scenario failure and preserve
receipt; permit at most two same-cause bounded repairs, two independent causes
require reassessment. No unchanged broad historical regression.

- Actual Ensure after offline supported-source mutation, no later source events:
  one build, fresh new snapshot, authenticated stop; duplicate Ensure coalesces.
- Valid unchanged startup/auxiliary loss: no build, index bytes unchanged.
- Deferred build failure: prior successful index retained, explicit failed state,
  no unbounded retry. Startup validation ceilings remain bounded; unknown cannot
  silently attest fresh.
- Actual PS query-assisted Read unavailable vs valid complete zero hit; nearest
  stale rejection and explicit Path read. Reuse existing codec/atomic regression
  where the shared refactor directly affects it.
- Node/PS syntax, canonical generation byte/admission closure, protected-generation
  hashes, Package path provenance. No commit-derived artifact claim before export.

After stable result, reuse the authorized stopped child Verifier for one targeted
F1/F2 repair review, only these findings and nearest evidence. No Coder delegation
is granted. Return consolidated disposition to User; no automatic fixes beyond
this envelope. No commit/export/delivery, real Unity/Provider/MCP, Install/Uninstall,
target-project access, cleanup, push or publication. Full R4 remains OPEN.
