# Live sidecar and lifecycle cadence analysis

Date: 2026-10-24. Read-only follow-up to
`UI-TRANSITION-EVIDENCE-LIVE-SIDECAR-RESULT.md`.

## Direct evidence

The sidecar records a Ready observation at `15:45:11.672 +08:00`, then a
Repaint at `15:45:46.691 +08:00` rejects the candidate with
`READY_OBSERVATION_NOT_FRESH`. The age is about 35.019 seconds, beyond the
existing Manager freshness boundary of 30 seconds. The candidate still says
`COORDINATOR_OPERATIONAL` and revision `270`. A new revision `308` is observed
at `15:45:46.663`; the next Repaint at `15:45:46.811` accepts it and displays
Ready. Instance, generation and activation identity remain the same across the
rejection and recovery.

## Static cadence mapping

- `AICodedbEditorLifecycle.HeartbeatIntervalSeconds` is 5 seconds.
- `OnEditorUpdate` returns until the heartbeat deadline, then when maintenance
  is active calls `ShouldQueueScheduledReconcile` and `QueueLeaseRefresh`.
- `ShouldQueueScheduledReconcile` uses `ReconcileRetrySeconds = 30` and can
  return false when the cached integration/instance state says no convergence is
  needed or when a reconcile is already in flight.
- `RequestBackgroundStatusObservation` routes to `QueueSupervisorReconnect`,
  but the normal heartbeat path does not invoke it when no reconcile is needed.
- `RememberSupervisorSnapshot` advances the lifecycle cache revision only after
  a reconnect/reconcile response supplies a Supervisor snapshot.
- Manager display uses the same cache but rejects Ready after 30 seconds of
  observation age before the revision gate; this is the path recorded as
  `DISPLAY_BOUNDARY_REJECTED`.

## Bounded conclusion

The observed `Starting` interval is explained by a cadence mismatch:

1. heartbeat cadence keeps the Editor lease alive;
2. observation refresh is conditional on reconcile/reconnect work;
3. Manager freshness requires a new operational observation within the same
   30-second window.

This is evidence of an observation-liveness/display-freshness coupling. It is
not evidence of a backend readiness loss, identity handoff, MCP failure, or
heartbeat lease failure. The sidecar contains no action override or Needs
Attention branch for this event.

## Scope boundary

No threshold, scheduling, Supervisor ownership or cache behavior was changed.
No code modification is authorized by this analysis. The next design task is to
choose whether to decouple the display freshness contract from observation
cadence, make operational observation refresh an explicit bounded heartbeat
operation, or retain the behavior and surface it as a diagnostic state. Any
choice requires a separate proposal and focused tests; do not add a retry loop
or weaken identity validation based on this single capture.
