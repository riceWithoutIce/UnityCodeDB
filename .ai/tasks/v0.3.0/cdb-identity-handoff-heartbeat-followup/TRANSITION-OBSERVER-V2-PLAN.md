# Passive transition observer with lifecycle evidence

Date: 2026-10-23. Status: APPROVED_ONCE / EXECUTED_ONCE / BASELINE_FAILED_STOPPED.

The user subsequently approved one invocation. It stopped at
DIAGNOSTIC_BASELINE_NOT_OBSERVED before entering the watch window; see
[TRANSITION-OBSERVER-V2-RUN-01-RESULT.md](TRANSITION-OBSERVER-V2-RUN-01-RESULT.md).
The preparation and proposed specification below remain historical. No retry
is authorized by that completed grant.

The user approved preparing the task-side observer and static checks only.
No new observation was started. The current task-worktree script is
[observe-transition-once.mjs](observe-transition-once.mjs).

## Preparation and frozen binding

- Prepared script SHA-256:
  `88689b4370ef81aa160f6af94ba8ae40a99f275350ff34722706ee854b1c44ad`.
- Historical primary-checkout observer SHA-256 remains
  `16994e75130ce3c16c5ab1fca89f2b28c5c6ecb5ea4b267efb228500a9ae97e0`.
- `node --check` completed without syntax errors. No script body, watch loop,
  synthetic scenario, product service or MCP tool was executed.
- Four frozen product files, protected unrelated dirty files and primary Git
  index remain unchanged. No new commit or Package export is required for
  this task-only observer.

Static review covered trigger/context/deadline exits, closure of registered
watchers/timers, bounded log reads, allowlisted output, distinction between
read failures and state transitions, and preservation of the first trigger.
This is preparation evidence; actual watcher and correlation behavior remain
unverified until an authorized operational attempt.

## Proposed operation

Keep the existing CodedbTest_2 Unity Editor open and idle, with Manager left in
its current window. No manual timing, refresh, script edit, Play Mode change,
Install, Repair, Restart, Uninstall or reopen is requested. Human UI reports
are optional supplementary evidence, not a prerequisite for automatic capture.

From `<task-worktree>`, invoke once:

```text
node .ai/tasks/v0.3.0/cdb-identity-handoff-heartbeat-followup/observe-transition-once.mjs <CodedbTest_2-root> 120000
```

The actual external root comes from the user's selected project. Do not use
the preserved historical observer from the primary checkout for this envelope.
The output is a new task-worktree directory under
`.artifacts/tests/identity-handoff-heartbeat/transition-observation-v2-<run-id>/`.
stdout reports only terminal status, relative result path and result SHA-256;
the complete sanitized evidence remains in result.json.

## Read and attribution scope

- Read the selected pointer and selected instance, Supervisor state and current
  optional operation, Coordinator state, and at most eight Editor lease records.
  Observe changes in those directories and the pointer directory.
- Derive the active Package path from the consumer manifest. Bind its diagnostic
  producer's SHA-256 to the frozen candidate's existing file entry.
- Derive the existing Editor log from LOCALAPPDATA. Read up to 512 KiB of its
  tail for baseline, then at most 1 MiB of appended bytes over the whole run.
  No repeated full-log scans or historical operation-directory scans.
- Admit lifecycle records only when the selected instance matches and an
  adjacent Unity stack identifies the active Package's Editor code. Emit only
  allowlisted lifecycle fields, timestamps, hashes and attribution flags; do
  not copy arbitrary log text, stack traces, request bodies or auth fields.
- Retain up to eight baseline lifecycle records and 64 appended matching records.
  A new lifecycle-trigger record must have a valid reconcile epoch and a
  completion timestamp no earlier than observation start. Old baseline records
  cannot trigger a new transition.
- Preserve empty command fields. Do not invent an operation ID, successful
  command result, live-process identity or fresh backend response.

## Trigger and termination

Total observation deadline: 120 seconds, including baseline preparation and
context waiting. Event notifications are coalesced for 100 ms; there is no
periodic filesystem polling loop. Limit backend classification reads to 24 and
event batches to 64. Each runtime JSON read is capped at 1 MiB. Reaching a read
cap is an explicit incomplete observation, not a product failure.

After the baseline, the first backend departure from the Ready shape or a new
valid completed reconcile record showing a non-Ready state/state change retains
one trigger snapshot. If the baseline itself is degraded, preserve it as
ALREADY_IN_TRANSITION; do not claim to have observed its onset.

After retaining a trigger, wait only for its lifecycle context, for at most
30 seconds and never beyond the original total deadline. A log-triggered epoch
can be associated directly with its own record. A backend-triggered snapshot
can be associated with a completed reconcile only by overlapping timestamps;
the report labels this TIME_INTERVAL_OVERLAP_ONLY, not a proved causal link.
Finish immediately when context is available. If context is unavailable at the
bound, retain the transition and explicitly report the missing context.

Terminal distinctions:

- TRANSITION_CAPTURED: first backend/log transition retained; inspect the
  separate context completeness and attribution fields.
- ALREADY_IN_TRANSITION: initial observation already degraded; onset unknown.
- NO_WINDOW_OBSERVED: no qualifying transition within the bounded run, not
  proof that the issue is fixed.
- READ_ERROR / WATCH_UNAVAILABLE / POINTER_CHANGED / observation caps: retain
  first evidence and stop, without retry or environment repair. A missing
  optional operation record alone is allowed; unreadable or malformed state
  records are not converted into a degraded backend classification.

Final pointer stability is checked by original-byte SHA-256. Product files and
logs remain read-only. Only task-owned result artifacts are written. No MCP,
product command, process scan/control, configuration change or recovery action
is included. All watchers and timers created by the observer are closed on exit.

## Interpretation and approval boundary

UI remains NOT_DIRECTLY_READ. Backend and lifecycle records do not establish
the exact Manager label at an instant. Sequential filesystem reads are not an
atomic snapshot. A matching epoch or overlapping time interval supplies context
but does not prove that retirement, heartbeat or an IPC action caused the
transition. Command fields absent from production evidence remain absent.

Preparing this script did not authorize its operational invocation. Request
approval of this complete one-shot envelope once; after approval, execute it
without per-command permission prompts and stop at its terminal result.
