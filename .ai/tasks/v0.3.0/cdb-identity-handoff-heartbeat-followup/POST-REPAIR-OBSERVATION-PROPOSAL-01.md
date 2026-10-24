# Post-repair idle observation proposal 01

Date: 2026-10-24. Stage: ALIGN. Status: PREPARED / NOT IMPLEMENTED / NOT RUN.

This is a separate diagnostic envelope after the accepted RetainedOnly repair.
It does not reopen that repair or claim continuous readiness from its functional
acceptance. Earlier observer run grants are consumed; they do not authorize a
new invocation.

## Question and baseline

Determine whether a new idle transition occurs on the delivered
`89ebc1f-retained-cleanup-scheduling` Package and, if observed, distinguish
maintenance activity, operational readiness, disk heartbeat evidence and owner
identity changes. Do not assume that the historical symptom still reproduces.

Use the existing repository-local task checkout and CodedbTest_2 consumer.
No new worktree, Unity project, Package export or reference switch is needed.
Source baseline: code commit `89ebc1f`; acceptance records at `f9737b5`.
Current task observer SHA-256:
`3796b4741ef1c3d6b4d62b2dac7d7c0209faa07094d8031c7b48c8a5da728b76`.
This hash identifies the current implementation, not the proposed revision.

## Task-side changes proposed

- Revise the existing `observe-transition-once.mjs` rather than add a service.
- Report maintenance and operational readiness separately. Top-level
  `maintenance` with operational `core_ready` is a maintenance observation,
  not an operational failure and not a reason to end the run by itself.
- Keep a bounded trace of the first maintenance operation and its observed
  terminal state. Missing terminal evidence remains missing; never scan all
  historical operations or extend the deadline to obtain it.
- Compare adjacent observed identity tuples: Supervisor ID/PID/owner epoch,
  selected instance/generation/activation, and Coordinator PID/lifecycle ID.
  Do not use `supervisor_identity_change_count` as a transition count. PID
  values from files are not independently verified process identities.
- Retain heartbeat timestamps, calculated ages and Coordinator Editor demand.
  Distinguish a disk heartbeat older than 90 seconds from a process/ownership
  failure, which this passive route cannot validate.
- Keep lifecycle before/after state, epoch, stage and latest command evidence
  as context. Empty operation IDs stay empty. Time overlap is association only.

## Observation boundary

The human opens the existing Unity project normally, reports Manager Ready and
leaves it idle. No precisely timed manual capture is required. Current Unity
open/closed state is not assumed by this proposal. A non-ready disk baseline
is retained as an initial observation; it is not described as an observed fall
from Ready and is not automatically repaired or retried.

Read only the selected pointer/instance, Supervisor state/current operation,
Coordinator state, at most eight Editor lease files, the consumer manifest/lock
and the existing Editor log. Bind the consumer Package to the accepted delivery
record and admit log entries only with matching instance and active Package
stack attribution. Do not search other projects or global Codex configuration.

Total deadline: 120 seconds including setup and context collection. Use file
notifications with coalescing and at most one scheduled snapshot per two
seconds; no periodic polling loop or file reread on every raw notification.
Allow at most 64 complete state snapshots, including baseline/trigger/final.
Event-scheduled snapshots must flush the pending latest state within that rate
limit so continuous notifications cannot postpone observation indefinitely.
A single expiry timer may observe an already-read heartbeat crossing its
90-second threshold even if no file event arrives. It shares the snapshot cap.
Timing does not guarantee that every short transition will be captured.

Per JSON file: 1 MiB maximum. Editor log: at most 512 KiB initial tail and 1 MiB
new bytes; retain at most eight baseline and 64 appended attributed records.
Keep at most eight maintenance/identity trace entries; reaching any cap ends
the run as incomplete. Do not silently discard overflow and report success.

On the first operational departure, disk heartbeat expiry or owner-identity
change, retain the first trigger. Only read its context for up to 30 seconds,
inside the original deadline, then exit. A legal identity change is an event
to inspect, not automatically a product failure. Pointer mutation stops the
binding envelope immediately. Read errors, malformed input, log replacement,
watch failures and budget limits stop with their own evidence result.

Write one sanitized report under the existing task checkout's
`.artifacts/tests/identity-handoff-heartbeat/` with a new run ID. Preserve old
receipts. Emit only allowlisted state/identity fields, relative paths, times
and hashes; exclude credentials, raw state documents and arbitrary log text.
Close all observer timers and watchers on exit. No retries or time extensions.

## Claims this route cannot make

- `human_ui_state` remains `NOT_DIRECTLY_READ`: Manager cache age, applied
  observation ID and action override live in Unity memory. A Supervisor
  observation timestamp is not the Manager's displayed-cache timestamp.
- Do not relabel disk predicates as a successful MCP query. No MCP tool,
  Install/Repair/Restart/Uninstall, process scan/control or service launch is
  included. No product/source/configuration changes are included.
- No event within 120 seconds means only `NO_EVENT_WITHIN_BOUND`; it does not
  close heartbeat stability, UI-transition, performance or release acceptance.
- If backend/heartbeat evidence remains healthy but the UI symptom persists,
  return the UI evidence gap for a separate narrowly scoped decision. Do not
  automatically add product logging, browser automation or a substitute probe.

## Preparation and next gate

Before a live run, prepare the task-side revision and reuse
`run-observer-offline-check.mjs` for directly affected scenarios: maintenance
with operational Ready, operational departure, repeated same identity versus
one change, heartbeat expiry without an event, bounds and shutdown cleanup.
Only syntax and task-owned synthetic fixtures are proposed; no Unity/service
or real consumer observation is part of preparation. Freeze the revised script
hash and focused result before requesting the one live-run authorization.

Current task: post-repair bounded observation alignment.
Current status: proposal prepared; observer unchanged; no observation executed.
Next notification: User in the current development chat.
Next action: align and prepare the task-side observer revision plus focused offline checks.
Human decision or authorization required: implementation scope agreement; a live run remains a separate gate.
