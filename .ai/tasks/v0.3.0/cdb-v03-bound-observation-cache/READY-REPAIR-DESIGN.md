# Ready repair — bounded design proposal

Date: 2026-10-28. Status: DRAFT / DIRECTION_ACCEPTED / IMPLEMENTATION_NOT_STARTED.

User accepted the direction discussed after READY-CAUSE-ANALYSIS.md: distinguish
backend product readiness from observation success, repair the current bounded
request path first, and preserve backend classification and strict Ready gates.
This document makes the proposed semantics/budgets reviewable; it is not a source
implementation task or authorization to reproduce the incident.

## Accepted direction

- Actual authenticated backend Starting, observation in progress, and observation
  failed/unconfirmed must be distinct presentations.
- Preserve last accepted product observation, its provenance and original time.
  Read failures neither prove a backend transition to Starting nor extend Ready
  freshness. After expiry, show the previous Ready as history and current state
  as unconfirmed rather than claiming current Ready.
- Authoritative prerequisite/configuration/removal changes still take effect
  when runtime evidence is intentionally absent. Do not globally reject
  management-only observations or remove the independent runtime high-water.
- First repair the existing request/cancellation and failure-publication path.
  A new backend completed-product cache/pending-operation protocol is not the
  selected first implementation route.

## Existing constraints discovered during design

- Bridge uses 1500 ms for connection and again for the entire write/read exchange.
- Manager post-command RefreshStatusAsync independently cancels at 5000 ms
  (AICodedbManagerWindow.cs:666); changing only the Bridge cap would leave that
  path unable to consume a slower successful observation.
- Node ObserveIntegration awaits a query/PowerShell child. runMaterializer uses
  a 15-minute child cap shared with other materializer actions. A small read
  must not silently inherit that mutation-sized execution policy.
- LifecycleMaintenanceTimeoutMilliseconds=15000 exists in lifecycle source,
  but the background scheduler does not apply it as an observation deadline.
  Its mere declaration is not evidence of a currently enforced cap.
- Current display Ready freshness is 30 seconds. Existing reconcile cadence is
  30 seconds and operational observation cadence is 10 seconds; none is proposed
  to change as a substitute for fixing this fault.
- Readiness publication can also await WithRemovalPreflight. A query-response
  budget alone therefore cannot establish total startup/Ready latency. Preserve
  this explicit dependency when freezing the implementation closure; do not
  silently promise a 15-second end-to-end startup or expand into uninstall repair.

## Proposed budget and cancellation contract

- Connection retains its 1500 ms upper bound.
- Use one explicit **15-second maximum for a complete observation attempt** as
  the initial engineering limit, with the connection sub-limit inside it. This
  is an upper bound for termination, not a minimum wait or measured latency SLA.
  Successful work returns immediately. Initial project setup/startup as a whole
  is not promised to finish in 15 seconds.
- Carry that attempt's deadline/cancellation through applicable outer wait,
  transport, queued read/classification and publication checks. The exact
  implementation must ensure no outer 5-second wait contradicts the attempt
  budget and no ObserveIntegration child inherits the 15-minute mutation cap.
- Avoid new immediate retries and concurrent duplicate classification. Retain
  existing safe coalescing; cancellation of one caller must not terminate work
  still legitimately observed by another caller. Late work from a cancelled,
  expired, foreign-selection or obsolete lifecycle attempt cannot publish.
- Only owned isolated fixture children may be exercised during implementation
  verification. No broad process scanning/killing or live consumer command is
  part of this proposal. Do not stop the shared Supervisor/Coordinator to cancel
  one observation.
- If propagation/coalescing requires a new pending-operation protocol, backend
  product-cache architecture, wider ownership model or cannot fit a bounded
  source change, stop at that design conflict for route discussion.

## Proposed presentation/publication contract

| Evidence | Current presentation | Cache handling |
| --- | --- | --- |
| Complete fresh authenticated Ready | Ready | Accept exact paired product/runtime tuple |
| Complete authenticated backend Starting | Starting | Accept actual runtime transition |
| A new observation is in flight without sufficient current evidence | Checking | Preserve last valid product/time separately |
| Observation times out/fails or completes without necessary runtime evidence | State unconfirmed, with reason | Never invent runtime Starting or re-age Ready |
| Previous Ready has expired | Current unconfirmed; previous Ready/time in history | Preserve history, remove current Ready claim |
| New authoritative missing prerequisite/configuration/uninstalled fact | Existing specific product state | Accept management fact; preserve independent ordering cursors |
| Cancelled/obsolete/foreign result | No publication into the current lifetime | Preserve current lifetime and its accepted facts |

Observation progress/outcome belongs beside the accepted backend product, not
as a replacement backend classifier or a blanket new product enum. Preserve
terminal convergence evidence and historical command/effects/cleanup semantics.
Initial open, reopen and Play resume consume the same observation outcome rules.

## Proposed implementation and evidence closure

Expected direct files: Bridge request/exchange, lifecycle observation/cache,
Manager and status snapshot presentation, the integration-observation acceptance
predicate where necessary, Node ObserveIntegration query/child bounds, and their
directly affected tests. Reuse existing product/evidence types where sufficient.
No payload generation, installation policy, lease repair, query Provider/index,
Test7 migration, cleanup action or general UI redesign is included.

Focused evidence must cover the actual C# pipe/exchange with production Node
dispatch and PS classification under owned isolated fixture inputs, rather than
only replaying saved packets. Required adjacent cases: success after more than
1500 ms; bounded timeout; outer cancellation and late-result rejection;
coalesced observation ownership; management-only Starting after a prior Ready;
freshness expiry; real missing-prerequisite/removal facts; exact paired evidence
and ordering. Reuse prior passing evidence where unchanged; no blanket full rerun.

Live initial/reopen/Play acceptance remains a later human-owned stage after
source/isolated evidence and separately authorized exact delivery. Current Test8
is preserved. No real Install/Repair, Unity launch, MCP, commit/export/delivery,
release, or child-agent dispatch is authorized by this design note.

Before implementation, freeze one bounded task with exact allowlist, effective
budget propagation, runtime/publication boundary and evidence scenarios. If the
removal-preflight dependency prevents this contract, return the concrete conflict
for discussion instead of widening scope during coding.

Current task: Ready repair design discussion.
Current status: DIRECTION_ACCEPTED / CONCRETE_CONTRACT_PROPOSED.
Next notification: User / UnityCodeDB v0.3 Planner.
Next action: settle the proposed attempt budget and publication semantics, then
freeze the bounded implementation task.
Human decision or authorization required: final implementation envelope;
production source and current consumer remain unchanged.

## Timing coordination discussion — 2026-10-28

User requests joint coordination of the timing constants. Values below remain
a concrete proposal, not implemented or measured performance conclusions.
Read-only inspection was limited to existing direct source; no live run occurred.

| Responsibility | Current | Proposed treatment |
| --- | --- | --- |
| NamedPipe connection | C# 1500 ms | Retain as connection sub-limit |
| Complete ObserveIntegration attempt | C# also uses 1500 ms for exchange | Propose one 15000 ms total attempt deadline, including connection, queue wait, classification and result acceptance |
| Manager observation wrapper | Independent 5000 ms Task.Delay | Consume the same attempt deadline/cancellation; no separate earlier cutoff or additional full wait |
| Node ObserveIntegration child | Shared 15-minute materializer cap | Bound only this read to its remaining attempt budget; queue time consumes that budget, no fresh 15 seconds at child start |
| Lifecycle periodic observation | 10 seconds | Retain nominal cadence; one in-flight attempt/coalescing, no new immediate retry policy |
| Lifecycle heartbeat | 5 seconds | Retain; account for its scheduling granularity when evaluating refresh latency |
| Scheduled reconcile | 30 seconds | Retain its separate maintenance/reconciliation role; readiness observation should not depend solely on this slower loop |
| Current Ready evidence freshness | Manager 30 seconds; Node authenticated status comparison 30 seconds | Preserve the existing original-observation-based gates and verify the full acceptance chain; never refresh timestamps on cache read |
| Initial reconcile delay | 1.5 seconds | Keep separate from IPC timeout; it defers initial Editor work, not a response deadline |
| Manager cache retry/check cadence | 1.5-second transient cache check; 5-second host-status cadence | These are cache/scheduling intervals, not backend command retries or complete observation bounds; do not apply them as request cancellation |

Other existing constants that must not silently become the read deadline:
mutation operation completion 16 minutes, lifecycle maintenance constant
15 seconds, explicit post-Provider reconcile wait 60 seconds, removal preflight
cache 120 seconds, process inspection 5 seconds, shutdown handoff 5 seconds.
Their names alone do not establish equivalent responsibilities or enforced
observation budgets. Limit changes to the directly affected observation path.

### Separate age-validation domains

- `codedb-instance-engine.ps1:31` accepts Supervisor input up to 20 minutes old
  (and up to one minute ahead) in its shared validator. That validator is also
  used by other instance/maintenance paths. This is not the Manager's current
  Ready promise. Do not change its global limit to 30 seconds without auditing
  those direct callers and freezing any necessary scope expansion.
- `AICodedbIntegrationObservation.cs:93` accepts an integration envelope up to
  two minutes old and up to five seconds ahead. Its producer timestamp differs
  from the nested runtime observation's timestamp. This parser tolerance also
  does not renew runtime freshness or authorize display of old Ready.
- The repair must explicitly ensure that a read accepted as **current Ready**
  satisfies the existing 30-second runtime freshness and identity gates at
  publication/display. If a stricter read-specific validator is needed, keep
  it distinct from long-operation historical input tolerance. No freshness
  extension or weaker validation is proposed.

### Required timing relationships

1. One attempt owns its start, deadline and cancellation. Nested waits use
   remaining time; connection, queue and child work cannot each obtain another
   full 15-second allowance. Manager, Bridge and Node must agree on that rule.
2. A successful attempt returns immediately. Reaching its deadline publishes
   an explicit observation failure/unconfirmed outcome, never synthetic backend
   Starting. Cancelled/late results do not update the current lifetime's cache.
3. A 10-second cadence and 15-second maximum require overlap handling. A tick
   while an attempt runs must not launch another classifier. Existing safe
   coalescing and caller lifetime ownership must be preserved.
4. Freshness is measured from the authenticated runtime observation's original
   time, not response receipt or repaint. A snapshot can already have aged
   during classification. Therefore 10-second cadence, 15-second attempt bound,
   and 5-second heartbeat granularity do not prove continuous Ready under
   worst-case timing. Do not claim that 10+15+5=30 alone establishes this.
5. Keep freshness=30 seconds. If full observations routinely approach the
   maximum or dependencies consume the margin, record unconfirmed/stale state
   and investigate that cost/scheduling; do not extend freshness to hide it.
6. The 15-second proposal limits one observation, not full Editor startup or
   an entire reconcile/mutation. Existing removal-preflight publication coupling
   remains an explicit design dependency before implementation scope is frozen.

C# should have one named observation timing policy consumed by its callers;
Node/PS need the corresponding per-attempt budget semantics, not independently
reset hardcoded durations. Preserve connection and unrelated maintenance timing
policies. Exact transport of remaining budget and queue/cancellation behavior
must be made concrete in the bounded task before code changes.

Current status: TIMING_TABLE_PROPOSED / NUMERIC_BUDGET_DISCUSSION_PENDING.
Next action: agree the 15-second attempt limit and the shared-deadline/freshness
rules, then freeze implementation and its targeted timing evidence.

## Timing decision — user accepted

User replied "同意" to the coordinated proposal. The accepted combination is
1500 ms connection sub-limit, 15000 ms total observation attempt budget,
10000 ms nominal observation cadence, and 30000 ms current Ready freshness.
Manager's separate 5000 ms cutoff must follow the shared attempt lifetime;
ObserveIntegration uses remaining budget rather than the mutation child cap.
Preserve heartbeat/reconcile responsibilities, single in-flight/coalescing,
original observation times, and cancellation/late-result rejection. The 20-minute
PS input and two-minute integration-envelope tolerances are not current Ready
freshness and require direct-caller review before any tightening.

This closes the numeric discussion. Implementation is scoped in
../cdb-v03-ready-observation-deadline/TASK.md for the next execution decision.
No production constants or consumer state have been modified.
