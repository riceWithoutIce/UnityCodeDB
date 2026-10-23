# Passive observer v2, run 02: initial maintenance state captured

Date: 2026-10-23. Status: `ALREADY_IN_TRANSITION` / context not observed.

The user authorized one live passive capture after correction 01. The corrected
observer ran once against CodedbTest_2, did not call MCP, did not control a
process, and did not retry.

## Receipt

- Observer interval: `2026-10-23T07:42:48.949Z` to
  `2026-10-23T07:43:18.989Z`.
- Terminal status: `ALREADY_IN_TRANSITION`.
- Artifact:
  `.artifacts/tests/identity-handoff-heartbeat/transition-observation-v2-2026-10-23T07-42-48-949Z-3334fd/result.json`
- Artifact SHA-256:
  `0f4434fc3152ce4fbbfd270d56ecd75fb70763a5d08acb28aee805f7211b22a9`.
- Process exit code: `0`.
- Initial pointer SHA-256 and final pointer SHA-256 were both
  `1637870d57dcf07c3817505ebd8516236d5af16521d4d12475463fa8bed50f1a`.

## Captured initial snapshot

The observer classified the initial backend state as
`BACKEND_TRANSITION_OR_DEGRADED` because:

| Field | Value |
| --- | --- |
| Supervisor readiness | `maintenance` |
| Supervisor reason | `SUPERVISOR_MAINTENANCE` |
| Supervisor last event | `operation_started` |
| Operation | `materialize:Probe` |
| Operation state/phase | `running` / `child_running` |
| Operation disposition | `CHILD_ADMITTED` |
| Coordinator operational state | `core_ready` |
| Provider / adapter / worker | `ready` / `watching` / `ready` |
| Desired state / editor demand | `enabled` / `online` |
| Editor sessions / leases | `1` / `1` |
| Selected instance state | `READY` |

The snapshot observed a live operation record with an operation ID, owner epoch,
and start time. It did not probe process liveness or inspect the child process.

## Lifecycle and context result

- Historical log bytes read: `524288`.
- Appended log bytes read: `0`.
- Accepted lifecycle records: baseline `0`, appended `0`.
- Parser counters: marker `0`, JSON failures `0`, non-target instance `0`,
  missing epoch `0`, unmatched stack `0`.
- Context status: `NOT_OBSERVED_WITHIN_BOUND`.
- Event batches: `54`; classification reads: `0` because the baseline was
  already outside the Ready shape.

The observer retained the initial degraded snapshot and waited up to the
30-second context bound. No attributable lifecycle evidence was emitted during
that bound, so this run does not identify the operation's completion, cleanup,
heartbeat cause, identity handoff cause, or the exact Manager label.

## Interpretation boundary

This is the first live evidence that Supervisor maintenance can coexist with a
Ready Coordinator/Provider/Adapter and a selected instance whose instance file
still says `READY`. It is evidence of a layered state divergence at the sampled
instant. It is not proof that the operation is erroneous, that it caused a
Manager `Needs attention`/`Starting` presentation, or that it caused repeated
cleanup.

The observer correction is therefore validated operationally for the case that
the backend is already outside the Ready shape and lifecycle context is absent.
The product root cause remains open. Do not rerun this bounded grant or expand
the log scan automatically; analyze the retained operation and state evidence
first, then authorize any separate follow-up.
