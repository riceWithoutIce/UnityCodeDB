# Post-repair observer preparation result

Date: 2026-10-24. Stage: IMPLEMENT / focused offline verification.
Status: PREPARATION COMPLETE. Live observation: NOT RUN.

Scope follows [the preparation task](POST-REPAIR-OBSERVER-PREPARATION-TASK.md)
and [proposal 01](POST-REPAIR-OBSERVATION-PROPOSAL-01.md). This result supersedes
the proposal's historical "not implemented" status for the task observer only.

## Changes and frozen scripts

Only the two task-owned scripts and preparation records were changed in this
slice. Existing dirty product/Unity files and older evidence were preserved.
No product repair, Package delivery, consumer read/write, Unity/MCP call,
live observer run, commit or push was performed.

| Script | SHA-256 |
| --- | --- |
| `observe-transition-once.mjs` | `9bbeb2c999541a2e7e35ec4df4b13af16b6a15baf1313217ab118e48a3bc3d8b` |
| `run-observer-offline-check.mjs` | `0c69ea55585fb94df0bac3f863c91a26c4eb67a025f87d9ddc4168c6824fbe52` |

The observer now separates top-level maintenance from operational readiness,
compares adjacent observed identity tuples with missing-field disclosure, and
uses a single heartbeat expiry timer with the unchanged 90-second predicate.
It never probes process identity or process liveness. Lifecycle log records
remain attributed context; time overlap does not establish causation.

Event sampling uses a fixed pending flush, at most one scheduled sample per
two seconds, rather than a trailing debounce that can be postponed forever.
The baseline, startup-gap and final/context samples share a 64-snapshot cap.
The first maintenance operation has at most eight maintenance/identity trace
entries. Overflow is incomplete evidence, never an automatic retry.

The package binding checks manifest/lock consistency and three consumer source
hashes against the accepted delivery inventory. It explicitly does not claim
a full 667-file Package closure. No machine-specific target path was added.

The total deadline includes setup and at most 30 seconds of trigger context.
Per JSON, log-byte, attributed-record and lease caps remain bounded. Baseline
log overflow now stops with `INCOMPLETE_BOUND_REACHED` instead of shifting out
older records. Pointer change, read/parse failure, log replacement/truncation
and watcher failure remain distinct evidence stops. Timers/watchers close on
normal and error exits. No event remains `NO_EVENT_WITHIN_BOUND`.

## Focused evidence

L0 PASS: `node --check` for both frozen scripts.
Changed-script `git diff --check`: PASS. A broad diff check also encountered
whitespace already present in the unrelated dirty Unity ProjectSettings file;
that file was not changed or cleaned by this slice.

Affected L1 PASS: 15 synthetic integration cases, all using isolated task-local
fixtures and harness-owned observer children. No watchdog kill, spawn/action
error or unexpected stderr occurred; each child's natural exit and registered
watcher closure/timer cleanup were checked. Fixture JSON updates use rename
publication so the event storm does not intentionally expose partial writes.

| Case | Expected and observed result |
| --- | --- |
| Matching appended lifecycle log | Attributed trigger and explicit epoch context |
| Foreign-instance log | Rejected; no event within bound |
| Missing log | Immediate read error |
| Maintenance with operational Ready | No trigger; same operation's completion retained |
| Operational departure | First operational trigger retained |
| Repeated identity, then owner change | One adjacent owner change, despite counter 9999 |
| Partial identity comparison | Missing previous field disclosed; comparable change retained |
| Heartbeat expiry, no file notification | Expiry trigger; 0 raw notifications; age 90124 ms |
| Continuous notifications | 222 notifications, 5 snapshots; trigger before writer stopped |
| Pointer mutation | Pointer-change stop, unstable final hash |
| Malformed state JSON | Read-error stop |
| Log truncation | Replacement/truncation stop |
| Nine lease records | Incomplete-bound stop |
| Nine baseline attributed log records | Incomplete-bound stop; eight retained |
| Initially non-ready | Initial-condition result, not an invented Ready departure |

Final raw receipt, relative to this task checkout:

`.artifacts/tests/identity-handoff-heartbeat/offline-check-2026-10-24T03-50-13-205Z-177e8a.json`

SHA-256: `1449d85b224f32f53e3b6874f616f2f0a7f0653f4a77af1f74a438088eb71573`.
The receipt contains per-case child output, mutation times, observer reports,
artifact hashes, elapsed time and cleanup assertions.

An earlier 14-case PASS receipt was retained at
`.artifacts/tests/identity-handoff-heartbeat/offline-check-2026-10-24T03-48-51-859Z-d24793.json`
(SHA-256 `0835a203269b43576f5a00f423eaacfc7bed7e55f8f5bd65188686c169a63893`).
The final run followed the baseline-log overflow correction and its added case;
it was not a live retry or an unchanged test rerun.

## Limits and next gate

Synthetic checks establish the observer's tested decisions and exits. They do
not establish current consumer readiness, idle stability, actual heartbeat or
identity handoff health, real MCP availability, Unity compilation, UI causation,
120-second real-run performance, or release readiness. Not every possible cap
or operating-system watch failure was injected. UI is always
`NOT_DIRECTLY_READ`; process validation is always `NOT_PROBED`.

Current task: post-repair observer preparation.
Current status: COMPLETE; focused offline PASS; live observation NOT RUN.
Next notification: User in the current development chat.
Next action: after separate authorization and human confirmation of normal
Unity/Manager Ready startup, execute one passive observation within proposal 01.
Human decision or authorization required: the single real-consumer run is a
separate grant under the preparation task; do not infer it from this result.
