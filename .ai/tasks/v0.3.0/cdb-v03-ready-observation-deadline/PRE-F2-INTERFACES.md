# Ready observation repair interfaces

2026-10-29 bounded F1-F4 repair; supersedes first implementation claims.
FIRST-IMPLEMENTATION-INTERFACES.md preserves the original record.

The internal lifecycle-owned AICodedbObservationAttempt begins at passive refresh
admission, before Task.Run, or before reconcile/operational adapter dispatch.
Its deadline is admission + 15000 ms. One token/deadline covers identity work,
pipe connect/write/read, the caller's queue wait, direct PS fallback, awaited
removal preflight and final publication. Manager awaits lifecycle without an
independent timer. This internal owner is not a new product or backend protocol.

Bridge sends observation_deadline_epoch_ms and uses that absolute deadline for
exchange. Connect is min(1500 ms, remaining). Nested materializer reads receive
remaining time and the same token. Passive refresh has one cancellation race so
output drain cannot extend its outward lifetime. Reconcile retains its existing
synchronous maintenance worker: cancellation blocks acceptance but owned output
drain can outlive expiry. A strict 15000 ms whole-reconcile return is NOT proven.
The process runner is read-only; no mutation-wide timeout was introduced.

Reconcile initial management read, paired runtime read and preflight share an
attempt. Existing admitted Upgrade/Ensure retains its mutation lifetime; its
subsequent passive observation starts a separate attempt. 15 seconds is a
failure/acceptance bound, not a startup SLA.

Node creates its coalesced operation deadline at queue admission, independently
of the first caller's deadline. Caller cancellation cannot kill shared work.
Queue waiting reduces the operation's child budget; expired entries cannot
spawn. ObserveIntegration never inherits the 15-minute mutation timeout.
The caller's own deadline still bounds its wait/acceptance. No retry/cache API.

Actual paired backend Starting remains Starting. An initial in-flight read
without runtime is Checking. Failed/timed-out/runtime-unobserved management
Starting becomes NeedsAttention + ObservationUnconfirmed and State unconfirmed.
Last accepted Ready time remains historical evidence, never re-aged current
Ready. Missing prerequisite/configuration/uninstalled facts remain authoritative
without runtime. Integration/runtime high-water cursors, terminal convergence
failure and action history remain. Failure publication is revision-guarded.
Final publication rejects expired/cancelled work, changed selection/epoch and
Ready older than its runtime's original 30-second freshness. Manager preserves
Ready history for unconfirmed outcomes and does not infer live Starting from
persisted Ready/Starting alone.

Cadence remains 10s, heartbeat scheduling 5s, freshness 30s from runtime evidence.
Ordinary reads/mutations/shutdown timings and immutable payloads are preserved.
Actual transport evidence is separate from synthetic freshness/acceptance guards.
Real Unity callback/Play/reopen, full lifecycle IPC+fallback+preflight composition
and real selection change during native lifecycle were NOT_RUN.
