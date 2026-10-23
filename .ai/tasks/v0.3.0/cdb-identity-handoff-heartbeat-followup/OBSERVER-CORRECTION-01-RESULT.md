# Passive observer correction 01: offline validation

Date: 2026-10-23. Status: OFFLINE_PASS / LIVE_NOT_RUN.

The task-owned observer was corrected after Run 01 stopped before watcher
registration because it required historical lifecycle evidence in the bounded
log tail. Historical evidence is now optional context. The observer still
requires the selected instance and delivered Package attribution for newly
accepted records, and real state/log/pointer failures remain terminal.

## Changes

- Removed the `DIAGNOSTIC_BASELINE_NOT_OBSERVED` startup stop.
- Added bounded, sanitized parser counters for markers, JSON failures,
  non-target instances, missing epochs, unmatched stacks and accepted records.
- Added `history_context_status` to the result's log section:
  `OBSERVED` or `NOT_OBSERVED`.
- Kept the 512 KiB baseline and 1 MiB appended-log limits, 120-second overall
  bound, 30-second context bound, first-trigger behavior and no-retry rule.
- No Unity Package, product source, consumer project, MCP registration or live
  service was modified.

Observer SHA-256 after correction:
`3796b4741ef1c3d6b4d62b2dac7d7c0209faa07094d8031c7b48c8a5da728b76`

Offline harness SHA-256:
`badbed295f62b5f5e09d55075b0d05a79be1ef4e8836aca547fe4f754ff5e91c`

## Bounded offline checks

Harness receipt:
[offline-check-2026-10-23T07-30-10-449Z-7966bc.json](../../../../.artifacts/tests/identity-handoff-heartbeat/offline-check-2026-10-23T07-30-10-449Z-7966bc.json)

Receipt SHA-256:
`e2de53889e59ac3e24bd3f06f02d5244b4fe264e4c834b0f652c5f20f793ff7b`

| Case | Result | Evidence |
| --- | --- | --- |
| No historical record, then attributable new record | PASS | `TRANSITION_CAPTURED`; `history_context_status=NOT_OBSERVED`; one appended record accepted |
| Wrong selected instance | PASS | `NO_WINDOW_OBSERVED`; one non-target record counted and rejected |
| Missing log file | PASS | `READ_ERROR`; `ENOENT`; initialization stops |

The harness used synthetic task-local roots and spawned only the task-owned
observer. It did not open Unity, call MCP, touch the consumer, start a product
service, or control an external process. The generated fixture directories are
task-local evidence and contain no consumer data.

## Boundary

This validates observer admission, attribution filtering and terminal read
errors only. It does not establish that CodedbTest_2 will emit a transition,
that Manager labels match backend states, or that heartbeat/identity handoff
causes are fixed. A new live passive capture requires a separate authorization.
