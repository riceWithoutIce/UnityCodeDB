# Observation freshness cadence proposal

Date: 2026-10-24. Stage: ALIGN / READ-ONLY. This proposal follows the live
sidecar and cadence analysis. No implementation or threshold change is included.

## Problem contract

Manager Ready evidence expires after 30 seconds. The Editor lifecycle heartbeat
runs every 5 seconds, but ordinary heartbeat work refreshes the Editor lease and
only starts reconcile when the 30-second convergence gate says work is needed.
The current bridge reconnect path also calls `EnsureStartedAsync`, so using it as
a frequent observation ticker would mix passive observation with process/owner
convergence. The sidecar proved this can display Starting for about 35 seconds
of observation age and return Ready when a new operational observation arrives.

## Candidate directions

### A. Increase the Manager freshness threshold

Change the 30-second boundary to tolerate the observed cadence gap. This is the
smallest code change, but it hides observation liveness and allows stale Ready
evidence to remain visible longer. It does not establish a heartbeat or handoff
guarantee. Not recommended.

### B. Call the existing reconnect path on every heartbeat

Reuse `QueueSupervisorReconnect(false)` at a sub-30-second interval. This would
refresh the observation, but `ReconnectAsync` calls `EnsureStartedAsync`, reads
and authenticates owner state, and performs IPC. It couples a passive freshness
need to startup/owner convergence and may add process checks or contention to
the Editor heartbeat. Not recommended without a bounded load measurement.

### C. Add a dedicated read-only operational observation operation

Add one bridge operation that authenticates the currently selected Supervisor
state and requests/parses status without calling `EnsureStartedAsync` or changing
owner/convergence state. Lifecycle schedules it independently from reconcile,
with one in-flight request and a coalesced pending request. A 10-15 second
cadence leaves margin under the existing 30-second display contract. It updates
the same coherent Supervisor snapshot/cache revision and records failures as
observation evidence; it does not promote readiness or start recovery.

This preserves the current freshness authority while making its producer cadence
explicit. It requires focused tests for missing state, stale owner, reconnect
handoff, cancellation, one in-flight request, revision monotonicity and no
`EnsureStartedAsync` call.

### D. Display a diagnostic stale state while preserving the last Ready header

Keep the current cache producer and expose a separate evidence-only stale marker.
This avoids false `Starting`, but changes the Manager presentation contract and
would require a product decision about the user-facing label. It is not a pure
diagnostic addition.

## Recommendation

Prefer **C**, with the operation kept inside existing Supervisor bridge and
intent-adapter ownership. Do not change the 30-second threshold, readiness
classifier, MCP schema, lease heartbeat, or reconcile cleanup scheduling.
Use a bounded cadence lower than 30 seconds, skip during compile/update/play
maintenance, and coalesce requests rather than queue an unbounded stream. Keep
the existing reconnect path for cold start, domain reload and explicit recovery.

## Required focused validation before implementation

- Source contract: observation operation does not invoke `EnsureStartedAsync`,
  mutation commands, cleanup or process launch.
- Scheduler contract: one in-flight observation, one coalesced pending request,
  no retry loop, no main-thread IPC.
- Identity contract: state authentication and generation/contract/instance
  binding remain the existing bridge predicates; no disk-derived identity is
  invented for the Manager sidecar.
- Cache contract: only complete coherent snapshots advance the revision; stale
  or rejected observations do not clear the last accepted observation silently.
- Timing contract: a normal idle path can supply an accepted operational
  observation before 30 seconds without claiming a hard SLA.
- Regression: existing reconcile, lease heartbeat, domain reload, and Manager
  display-boundary tests remain unchanged.

Implementation, Package delivery and another live run require separate approval.
