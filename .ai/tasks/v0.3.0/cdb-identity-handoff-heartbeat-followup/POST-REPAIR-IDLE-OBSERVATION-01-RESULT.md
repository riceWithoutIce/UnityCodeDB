# Post-repair idle observation 01 result

Date: 2026-10-24. Status: NO_EVENT_WITHIN_BOUND / single invocation complete.
This is bounded observational evidence, not an idle-stability PASS or proof of
heartbeat/identity-handoff repair. The authorized invocation has ended.

## Authority and preserved evidence

User authorized the single run and then confirmed:
"Unity 已打开，Manager Ready，将保持静置". UI start state is human-provided.
The [task](POST-REPAIR-IDLE-OBSERVATION-01-TASK.md) and
[proposal](POST-REPAIR-OBSERVATION-PROPOSAL-01.md) supplied the frozen boundary.

The observer was invoked once against the existing consumer from the existing
repository-local task checkout, with timeout 120000 ms. It exited naturally
with code 0; the only stdout was its JSON result receipt. No error output was
observed. The same frozen observer hash was verified before and after:
`9bbeb2c999541a2e7e35ec4df4b13af16b6a15baf1313217ab118e48a3bc3d8b`.

Raw report, relative to the task checkout:
`.artifacts/tests/identity-handoff-heartbeat/post-repair-observation-2026-10-24T04-04-25-022Z-beeec5/result.json`

Independently recomputed report SHA-256:
`20279406c64d84823b69234af36673c01321814c2458b997026d5b76c841c97e`.
See [invocation receipt](POST-REPAIR-IDLE-OBSERVATION-01-RECEIPT.json).
Post-exit analysis read only generated evidence and the task observer, not
additional consumer state or live logs.

## Observations

| Item | Evidence |
| --- | --- |
| Start UTC | `2026-10-24T04:04:25.022Z` |
| End UTC | `2026-10-24T04:06:25.042Z` |
| Recorded duration | 120.020 seconds, including terminal reads |
| Terminal status | `NO_EVENT_WITHIN_BOUND` |
| First trigger | null |
| State snapshots evaluated | 62 of maximum 64 |
| Raw notifications / event batches | 449 / 60 |
| Watchers registered / closed | 5 / 5 |
| Timer cleanup | reported complete; child exited naturally |
| Pointer stable | true; initial and final SHA-256 identical |
| Maintenance/identity trace | empty |
| Maintenance terminal evidence | `NOT_OBSERVED` |

Pointer SHA-256:
`1637870d57dcf07c3817505ebd8516236d5af16521d4d12475463fa8bed50f1a`.

Package reference and lock matched the accepted
`89ebc1f-retained-cleanup-scheduling` delivery. The three diagnostic/repair
source hashes matched its inventory. This is the observer's stated three-file
binding, not a fresh full-Package closure verification.

Baseline and final snapshots both classified as `OPERATIONAL_READY_ON_DISK`:
operational state `core_ready`, Provider `ready`, Adapter `watching`, Adapter
worker `ready`, desired state `enabled`, Editor demand `online`, session count 1.
No configured operational-departure condition was captured in sampled states.

Baseline and final observed identity tuples matched, with no missing fields.
No adjacent tuple change was captured. These are file fields, not independently
validated processes or MCP response identities. Operational observation IDs and
revisions changed as expected for new observations; they are not owner changes.

One attributed Editor lease had a current timestamp at baseline and final.
Heartbeat age was 3456 ms initially and 1584 ms finally; its recorded heartbeat
advanced from `04:04:21.6265617Z` to `04:06:23.4576795Z`. No disk-heartbeat expiry
was captured. The process itself was not probed.

The retained current-operation record was the same completed `materialize:Probe`
at both endpoints, completed on the previous day. It is historical context, not
a maintenance operation newly completed by this run. No maintenance trace or
new maintenance terminal evidence was captured.

## Log and attribution limits

The configured Editor log supplied 49119 baseline bytes and zero appended bytes.
Two evidence markers were seen: one foreign-instance record rejected and one
instance-and-package-attributed baseline record retained. No JSON parse failure,
unmatched stack, missing epoch or omitted baseline record was reported.

The attributed record was historical: reconcile epoch 1 completed on
`2026-10-23T14:17:38.1279285Z`, Starting to Ready, convergence complete, with
one materializer command and one Supervisor ensure. It is not a new reconcile
or a causal explanation for this observation window. Zero appended bytes means
only that the configured log did not grow during the read window; it does not
establish that Unity stopped or that heartbeats ceased.

## Conclusion and stop

Within this single sampled 120-second window, no configured operational,
adjacent-identity, disk-heartbeat or attributed lifecycle trigger was captured.
The pointer binding remained stable and the observer stayed within its bounds.
There was no error, cap exhaustion, retry, extension or second observation.

The report preserves baseline/final snapshot bodies, any first trigger/trace,
and read hashes/times. It does not preserve every intermediate snapshot body or
provide continuous coverage of short transitions. UI remains
`NOT_DIRECTLY_READ`, process liveness/identity remains `NOT_PROBED`, and MCP
calls remain zero. No product/config/source mutation, Package delivery,
service/process control, Unity launch, commit or push occurred in this run.

This evidence neither reproduces the earlier symptom nor closes its root cause,
long-term stability, Manager UI, identity-response, performance or release gates.
No automatic longer run, extra query, product logging change or refactor follows.

Current task: post-repair idle observation 01.
Current status: COMPLETE; NO_EVENT_WITHIN_BOUND; authorized run consumed.
Next notification: User in the current development chat.
Next action: align on whether this bounded evidence is sufficient for the
current diagnostic slice or whether a separate evidence gap merits a new task.
Human decision or authorization required: any new real observation or change
requires its own agreed scope; no additional work has been launched.
