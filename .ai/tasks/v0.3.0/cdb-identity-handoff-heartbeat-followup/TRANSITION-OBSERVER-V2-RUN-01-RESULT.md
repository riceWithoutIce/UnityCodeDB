# Passive observer v2, run 01: baseline not established

Date: 2026-10-23. Status: OBSERVER_BASELINE_NOT_ESTABLISHED / STOPPED.

The user explicitly approved one invocation of
[TRANSITION-OBSERVER-V2-PLAN.md](TRANSITION-OBSERVER-V2-PLAN.md).
The exact prepared script ran once, exited 2, and was not retried or repaired.

## Actual result

- Observer interval: `2026-10-23T07:07:21.447Z` to
  `2026-10-23T07:07:21.506Z`; stopped during initialization, not after 120 seconds.
- Terminal script status: `READ_ERROR`.
- Specific code: `DIAGNOSTIC_BASELINE_NOT_OBSERVED`.
- Backend baseline classification: `BACKEND_READY`.
- Supervisor/operational state: `core_ready`; Provider/worker: `ready`;
  Adapter: `watching`; Editor demand: `online`; one Editor lease observed.
- Active Package reference and diagnostic producer SHA-256 matched the
  delivered candidate.
- Log size at bounded read: 5,751,189 bytes; baseline read: final 524,288 bytes.
- Accepted lifecycle baseline entries: zero. Appended bytes read: zero.
- Event batches: zero; event-based classification reads: zero; first trigger:
  null. Watch registration was not reached.
- Initial/final pointer SHA-256 both
  `1637870d57dcf07c3817505ebd8516236d5af16521d4d12475463fa8bed50f1a`.
- MCP/service calls, manual recovery, process control and retries: zero.

## Interpretation

This result is an observer baseline-admission failure, not evidence of a
product state transition, Package regression or missing diagnostic producer.
The log file was readable; READ_ERROR is the script's broad terminal label,
while the specific code identifies the unmatched baseline condition.

The observer currently requires a matching historical diagnostic record inside
the bounded tail before registering watchers. Its zero-entry result does not
distinguish absent evidence in that tail from evidence rejected by the marker,
selected-instance, epoch-presence or adjacent-stack attribution conditions.
Rejected-record counters were not retained. The raw log tail was deliberately
not copied; consequently the receipt cannot retrospectively resolve that
distinction. The earlier delivered-Package diagnostic-emission observation
remains valid with its original time and limitations.

No observation window was established. Do not report NO_WINDOW_OBSERVED,
TRANSITION_CAPTURED, stable operation over 120 seconds, or a heartbeat/root-cause
conclusion. A Ready baseline is a point-in-time sequential disk observation.

## Evidence

- [TRANSITION-OBSERVER-V2-RUN-01-EXECUTION.json](TRANSITION-OBSERVER-V2-RUN-01-EXECUTION.json):
  exact invocation, prepared-script hash, exit code and complete stdout/stderr.
- Artifact, relative to the task worktree:
  `.artifacts/tests/identity-handoff-heartbeat/transition-observation-v2-2026-10-23T07-07-21-447Z-654e67/result.json`.
- Artifact SHA-256:
  `b179444f5edd744ef560d771257dc7ee7684ebaa8503d662676fd86b41152c38`.

The observation ended and retained its first result. No larger log read,
alternate log path, fallback collector, source/product edit, automatic replay
or environment repair was performed after the failure.

## Next boundary

Before another operational attempt, align the observer's historical-baseline
requirement with its actual purpose: capture a fresh transition and new
attributable lifecycle records. Review the matching condition and missing
rejection counters using the retained source/result first. A potential narrow
correction is to treat historical tail evidence as optional context while
retaining active Package binding and strict attribution of new records, with
explicit counters and context-missing output. This is a proposal only; it does
not authorize implementation, wider scans or another invocation.
