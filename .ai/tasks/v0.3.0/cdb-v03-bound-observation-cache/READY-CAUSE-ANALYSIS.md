# Ready convergence and Play recovery — read-only cause analysis

Date: 2026-10-28, Asia/Shanghai. Status: COMPLETE / PRIMARY_FAILURE_CLASSIFIED,
with explicit attribution gaps. Product source and consumer state unchanged.

## Scope and authority

User requested: "我们先检测原因，然后再讨论如何从处理" after identifying
similar acceptance-impacting behavior at initial open, Manager reopen and Play
exit. This activates read-only diagnosis of these observations; it does not
authorize source repair, a new reproduction, process control or live RPC.

Read closure: the existing Test8 Editor log, selected Supervisor/Coordinator
state and event/log files, current-instance pointer, delivery receipt, and the
direct observation/cache/Manager/PS consumers. No subagent was dispatched.
No Unity UI/CUA, launch/close, MCP/IPC, Install/Repair, process scan/control,
runtime write, test replay, source edit, staging/commit/export or delivery ran.
Only task-local records and repository-local sanitized evidence were written.

## Evidence identity and preservation

Source checkout: `.worktrees/cdb-v03-install-quarantine-admission`, branch
`codex/install-quarantine-admission`, HEAD
`eebb46c3b1ed2094b44d3e4e59eae2197b7b3b64`. Existing untracked history preserved.

Consumer: `G:/RiceProgram/Test/CodedbTest/CodedbTest_8`.
Delivered Package: `G:/RiceProgram/Test/CodedbTest/Packages/eebb46c-poc52-bound-observation/com.rice.ai-codedb`.

Sanitized existing-file snapshot:
`.artifacts/tests/cdb-v03-ready-cause/readonly-01/evidence.json`.
SHA256: `a3a94451674addadf80d57ca49ceedf9d6f851e42e506846475fe4e19eccfd61`.
It retains file-read UTC boundaries and captured-input hashes, safe diagnostic
fields, structural log markers and selected state fields; no authentication
tokens or raw state dumps. Sequential reads are not an atomic or authenticated
live runtime snapshot.

Binding resolution:
`.artifacts/tests/cdb-v03-ready-cause/readonly-01/binding-resolution.json`.
SHA256: `56c031b65ae251d54f6b2f62533689a1b35653884d636168e1ba39e28e23aaaa`.
All 11 directly consulted production files match their exact delivered-file
receipt hashes. Six initial working-source/deployed byte differences are
CRLF/LF differences; all 11 texts agree after CRLF normalization. Exact consumer
binding uses receipt byte hashes, never normalized hashes. No file was rewritten.

One collection command had a PowerShell parse error before execution; a later
binding-command JavaScript template also failed parsing before execution.
Both were corrected mechanically. The snapshot was written once and preserved;
neither error performed an external attempt or mutated the consumer.

## Live observations and phase attribution

| Trigger | Human result | Current technical evidence |
| --- | --- | --- |
| Initial open | Long Starting, eventually Ready | Reconcile ObserveIntegration response-read timeouts begin at 21:56:54 local |
| Manager close/reopen | Long Starting, eventually Ready | Same deployed cache/observation consumer; exact reopen timestamp and accepted/rejected cache revisions were not recorded |
| Play then Edit | Enter/Exit normal, no hang/error reported; Manager remains Starting at report | Existing log has a Play assembly-reload marker and the same response-read timeouts after it |

The captured log contains **79** materialize/ObserveIntegration IPC timeout
diagnostics, from `2026-10-28T13:56:54.1052934Z` through
`2026-10-28T14:36:42.3827578Z` (21:56:54–22:36:42 local).
All are stage=read, received_bytes=0; elapsed time ranges 1498.363–1513.988 ms.
Connect/write completed quickly. Their total wall-time span is not a measured
duration for any single human Starting occurrence.

There are 42 diagnostics before the Play assembly-reload marker in log order,
and 37 after it. The final preceding request began 14:17:42.754736Z and the
first subsequent one 14:18:29.3799024Z. The marker itself has no precise UTC.
Do not assign all 42 preceding diagnostics to initial open, infer the exact
Manager-reopen boundary, or treat this count as exhaustive successful/failed
observation telemetry; periodic failures do not emit the same warning record.

The same sequential snapshot records Supervisor core_ready /
COORDINATOR_OPERATIONAL, updated 14:37:12.897Z, observation revision 1757,
owner epoch a92a01804437495bb7499d86799deddf, owner started 13:56:53.985Z.
The selected instance and activation remain the named Test8 selection.
Coordinator records Provider ready since 13:56:56.973Z and adapter watching/ready.
Existing event/log records contain no new Supervisor start or Coordinator stop
after the current 13:56 startup. These persisted observations support a
backend/display divergence; they do not substitute for a fresh authenticated
product observation, prove uninterrupted process continuity, or test MCP queries.

## Causal chain confirmed in delivered source

### 1. Complete classification is awaited inside a 1500 ms exchange

- `Editor/AICodedbSupervisorBridge.cs:464`: ConnectionTimeoutMilliseconds=1500.
  At :2813 it bounds connection; at :2820 it is reused as the shared write/read
  deadline. `SendCommandWorker` at :2171 awaits this response before parsing it.
- `Tools~/codedb-project-supervisor.mjs:1676`: ObserveIntegration is queued as a
  query, captures one runtime status, awaits runMaterializer, then returns the
  classifier result paired with that captured status. It does not immediately
  acknowledge pending classification or return a previously completed product.
- `runMaterializer` at :2232 launches a new PowerShell process and waits for
  child completion, with a separate 15-minute bound. The query queue serializes
  query callbacks (:1221); handleClient (:3292) dispatches without a disconnect
  cancellation handoff. Client timeout does not deliver the late result to C#.
- `Tools~/materialize-codedb-host-payload.ps1:12604`: ObserveIntegration first
  reads the payload manifest. Read-PayloadManifest (:1381) iterates manifest
  files and verifies source hashes. Classification then reads current integration,
  machine prerequisites, runtime evidence, registration and cleanup facts.

**Confirmed primary fault:** real complete-observation requests repeatedly
exceed the short response deadline. The request includes work outside a cheap
status reply, but transport gives it the connection-sized exchange budget.
The exact split between queue delay, PowerShell startup, payload validation,
prerequisite checks and classification has not been measured. A single slow
subphase, a universal minimum PowerShell duration, and a permanent server hang
are not established.

### 2. A failed paired read can replace product display with management Starting

- `Editor/AICodedbEditorLifecycle.cs:983`: reconcile first performs a separate
  management ObserveIntegration without runtime input. This absence is deliberate.
- `Tools~/codedb-instance-engine.ps1:4871`: no runtime input produces
  SUPERVISOR_OBSERVATION_UNAVAILABLE with the exact screenshot wording,
  "The authenticated Supervisor operational observation is not available yet."
  `Get-InstanceCurrentReadiness` (:5008) preserves configured=true but cannot
  establish Ready. `codedb-integration-control.ps1:141` classifies Starting.
- Lifecycle :1045 requests the paired runtime observation. On failure, :1049
  publishes the **earlier management product** and returns a warning. The
  failed read's result is stored separately, while product/detail remain the
  management Starting classification.
- `Editor/AICodedbIntegrationObservation.cs:29`: a newer management observation
  with no runtime snapshot may replace accepted presentation; the code does
  not restrict that permission to missing prerequisite/configuration facts.
  Lifecycle :2712 publishes this tuple, retaining the runtime ordering cursor
  but replacing the displayed product and its current runtime snapshot.
- Periodic observation (:1554) returns false on unsuccessful response (:1571).
  Its completion records a source-stage failure (:3398), without publishing a
  new explanatory product observation.

**Confirmed source mechanism and matching presentation:** timeout is visible in
Editor warnings but the Manager can show ordinary Starting and "runtime
observation not available" instead of distinguishing a failed observation.
Even after a valid Ready, a newer management-only Starting can replace display
if paired observation fails. Which exact cache revision caused each human
screenshot remains unrecorded. This finding does not justify blocking all
management classifications: real missing-prerequisite/removal facts must remain
authoritative, and runtime high-water ordering must remain intact.

### 3. Reopen and Play both depend on fresh observations to recover

- `Editor/AICodedbManagerWindow.cs:335`: opening restores only a fresh cached
  Ready; coarse persisted Ready becomes Starting. The cache freshness predicate
  uses the existing 30-second limit (:3693). Repaint/update consumes lifecycle
  cache; it does not itself repair or classify the backend.
- Manager :775 expires displayed Ready when its observation is stale. This
  protects against displaying unauthenticated historical readiness indefinitely.
- Lifecycle :538 resumes maintenance/reconcile after Play. The actual log proves
  reconcile resumes: the same failed requests continue after the reload marker.
  Manager Play handoff is display-only and cleared on return to Edit (:925).
- Both periodic (:1554) and reconcile (:1544) eventually use the same complete
  ObserveIntegration request and Bridge exchange budget. Reconcile's scheduled
  retry is 30 seconds; periodic observation is nominally 10 seconds, with existing
  lifecycle guards. The exact request counts/latencies for the periodic path
  are not present in these warnings.

This explains a shared way for all three triggers to expose Starting: valid
fresh display evidence is absent, expired or replaced, and replacement reads
fail. **Initial open and post-Play share a directly observed transport failure;
Manager-reopen common-cause attribution is supported by the source path but
not separately timed.** No separate Play scheduler deadlock is established.

## Remaining gaps and next discussion

Existing evidence is sufficient to discuss a bounded observation-pipeline repair;
it is insufficient to allocate server-phase timings or promise a latency target.
Missing: exact reopen timestamps/cache dispositions, successful Ready request
correlation, queue/child/classification times, and full periodic failure telemetry.
No new reproduction or instrumentation was added to fill these gaps.

Discussion should settle these three behavior contracts before implementation:

1. How complete product classification reaches a client with a bounded wait:
   separate response/completion semantics or publish a completed bound product
   cache behind a short read. Preserve same-observation runtime binding, owner
   and selection identity, cancellation, freshness and ordering.
2. How to accept authoritative management changes while representing missing or
   failed runtime observation explicitly, without presenting it as confirmed
   backend startup or keeping obsolete Ready alive.
3. How initial open, reopen and Play resume consume this same result/failure
   contract, with directly affected transport/cache tests. A longer global
   timeout, retries, freshness extension or forced Ready alone is not an
   evidence-backed resolution of the full chain.

The prior 61-check isolated result covers its declared saved-packet reader/cache
path, not production NamedPipe deadlines or real Editor scheduling. Preserve it
without extending its claims. Uninstall preflight also precedes some cache
publication in this source; its latency is unmeasured and not assigned as an
additional live root cause. Lease loss, Test7 migration, cleanup, F1 and release
gates remain separate.

Current task: Ready convergence/recovery read-only cause analysis.
Current status: COMPLETE / PRIMARY_FAILURE_CLASSIFIED / ATTRIBUTION_LIMITS_RECORDED.
Next notification: User / UnityCodeDB v0.3 Planner.
Next action: discuss the observation wait, failure-publication and recovery
contracts; freeze a bounded repair only after that discussion.
Human decision or authorization required: implementation scope and route;
no source repair or fresh live acceptance is active.
