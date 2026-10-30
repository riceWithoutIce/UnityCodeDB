# Test8: Ready followed by persistent Unconfirmed

Date: 2026-10-28. Status: OPEN / REAL_MANAGER_ACCEPTANCE_NOT_PASSED.
Scope of this pass: source and existing file reads only. No product edits,
Unity/UI operation, MCP/IPC, Install/Uninstall/retry, process control or new test run.

## Baseline and human observation

- Project: G:/RiceProgram/Test/CodedbTest/CodedbTest_8.
- Delivered source: 9f76fd1ea56d22025f7720ba7af9f3ceba77332c;
  Package 0.3.0-preview.5 / poc.52.
- Clean pre-delivery baseline is in TEST8-CLEAN-BASELINE.json. It had neither
  a CodeDB Package reference nor AIWork/.runtime/codedb. Test7 migration residue
  is therefore not a prerequisite for this reproduction.
- Human reported compilation without errors, Install followed by Ready, then
  Unconfirmed, and finally explicitly reported that Ready did not recover.
- Selected instance: 304a3819f4544037b837b5b9a71ed702;
  activation epoch: 4fa09a704e6e48d9870904455fa5c747.
- current-instance.json and last-known-good-instance.json select that instance;
  desired-state.json records INSTALLED, cleanup PENDING. These durable records
  do not establish present runtime readiness or an authenticated command terminal.

## Existing runtime chronology

Times below are UTC, directly from existing Test8 files. They are observations,
not proof of the initiating cause or of unrecorded human actions.

| Time | Source | Event |
| --- | --- | --- |
| 07:13:27.226 | selected instance watch/coordinator/coordinator.log | provider_ready |
| 07:13:39.825 | control/contracts/v0.3-control/v2/supervisor/supervisor-events.jsonl | supervisor_started |
| 07:28:16.542 | Coordinator log | coordinator_stop reason=last_editor_lease_gone exit_code=0 |
| 07:28:21.911 | Supervisor events | supervisor_retiring, detail=coordinator_offline |
| 07:28:21.914 | Supervisor events | status_error: owner epoch ended before queued query completed |
| 07:28:36.268 | Supervisor events | another supervisor_started; event sequence restarts at 1 |
| 07:28:38.918 | Coordinator log | provider_ready after restart |
| 07:34:03.618 | Library/CodeDB/Diagnostics/shutdown-59284b197e00483c8f4c353ce139b492.jsonl | editor_quitting begins, reconcile=1, lease_refresh=0, observation=0 |
| 07:34:03.642 | Supervisor events | supervisor_retiring, detail=authenticated_shutdown |
| 07:34:03.814 | Coordinator log | coordinator_stop reason=client_stop exit_code=0 |

The preceding investigation observed core_ready / COORDINATOR_OPERATIONAL with
provider ready and adapter watching. That sample does not prove uninterrupted
readiness: the later retained logs explicitly contain a lease-loss shutdown and
restart. At this pass's read time supervisor-state.json was absent; do not
present the earlier ready sample as current live status. No process probe ran.

## Source findings and remaining attribution gap

1. Observation transport does not carry a complete paired display observation.
   Tools~/codedb-project-supervisor.mjs handles materialize/ObserveIntegration
   via resultResponse, which returns result but no status. The Bridge populates
   response.Snapshot only when status exists. Tools~/codedb-integration-control.ps1
   emits INTEGRATION_OBSERVATION with runtime observation id/time, but not the
   complete operational-readiness evidence consumed by the current Manager
   boundary. AICodedbEditorLifecycle.RunReconcileWorker then publishes the parsed
   product alongside SupervisorBridge.CachedSnapshot, obtained independently.
   The new product result is not correlated to that snapshot's observation id,
   revision or owner epoch at publication.

2. Cache revision is not a complete product-state convergence contract.
   RememberSupervisorSnapshot updates only the Supervisor member and increments
   the cache revision. It does not rebuild the cached product. A new core_ready
   observation alone therefore cannot turn a cached Starting product into Ready.
   Conversely a cached Ready product can be paired with another observation.
   Manager correctly rejects missing/stale Ready evidence, but that rejection
   itself supplies no new coherent product observation.

3. Action presentation still participates in the product headline.
   A completed action with Warning overrides the headline through
   ShouldOverrideProductStatus. Ready expiry or rejected display evidence applies
   Starting, and UpdateProductState records it as the completed action's current
   product state, producing "Completed - checking status" / "status unconfirmed".
   There is also a separate post-command RefreshStatusAsync/StatusSnapshot builder
   path beside the lifecycle cache path. This permits competing status writers;
   it is not evidence that this particular run followed every possible branch.

4. Runtime impact needs its own cause chain.
   Coordinator lease loss and Supervisor restart are established by logs. Why
   the Editor lease was not maintained is NOT_ESTABLISHED. The shutdown counter
   reconcile=1 is a point-in-time value, not proof of one continuously stuck
   reconcile. No transition diagnostic file was present, so exact Manager cache
   revision, display rejection and action override at the reported transition
   cannot be recovered from this run's files.

The absent runtime observation in an independent management read is intentional;
it must not itself be relabeled as the proven exception or root cause.

## Proposed repair boundary for discussion

- Keep the backend as product classifier. Deliver a bound observation and its
  runtime evidence together, preserving selection, epoch and observation
  provenance across Node -> PS -> C# -> cache -> Manager.
- Make cache publication and the handling of a later authenticated runtime
  observation explicit; a revision increment must not join unrelated facts.
- Have the product headline follow the accepted current product observation.
  Keep command history, execution admission and cleanup facts independent.
- Trace Editor lease admission/refresh/deletion alongside observation outcomes;
  repair its lifetime only after the actual missing link is established.
- Direct regression should cover post-install observation, Starting -> Ready,
  fresh evidence after expiry, reordered/foreign epochs, retained command history
  and lease continuity. Individual producer/consumer PASS is insufficient for
  the entire assembled path. Real Unity acceptance remains separate.

No retry-count increase, freshness-window extension, forced Ready, automatic
reinstall or Test9 reset is proposed. Product implementation and fresh runtime
acceptance have not started. F01's previous source/isolated closure remains its
own result and does not close this live failure or Test7 migration.
