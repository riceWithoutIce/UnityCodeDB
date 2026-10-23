# Observer v2 baseline failure: consolidated analysis

Date: 2026-10-23. Scope: retained source and receipts only.
Status: analysis complete; observer correction 01 is implemented and offline-validated. A new live attempt remains separately gated.

## Evidence layers

| Layer | Established evidence | Limit |
| --- | --- | --- |
| Delivered diagnostic Package | Exact delivery completed; human reported Ready and no compilation errors. Earlier bounded log check found attributable new diagnostic fields. | Does not establish continuous readiness or explain state transitions. |
| Run 01 backend baseline | Sequential disk snapshot classified BACKEND_READY; selected pointer remained stable. | A point observation, not a sustained health result or a fresh MCP response. |
| Run 01 log access | Editor.log was readable; final 524,288 bytes of a 5,751,189-byte file were consumed. | No lifecycle record passed all matching conditions. The reason for zero accepted records is unknown. |
| Observer admission | DIAGNOSTIC_BASELINE_NOT_OBSERVED ended initialization before fs.watch registration. Duration was 59 ms; event batches and triggers were zero. | No live observation window was established. |

Sources: [run receipt interpretation](TRANSITION-OBSERVER-V2-RUN-01-RESULT.md),
[human reopen result](HUMAN-REOPEN-01-RESULT.md), and
[observer source](observe-transition-once.mjs).

## Confirmed observer issue

initializeLog requires a matching historical diagnostic record in the bounded
log tail before permitting any watchers to start. Historical context availability
is therefore coupled to observation admission. A legal absence of attributable
history blocks the very mechanism intended to capture future evidence.

This gate was introduced in the task-side observer. It is not a product runtime
precondition. READ_ERROR is the script's broad terminal label here; it does not
mean the log could not be opened or read.

## Unresolved evidence gap

The parser requires the evidence marker, parseable JSON, the selected instance,
presence of reconcile_epoch, and an adjacent stack line matching the delivered
Package's Editor directory within 48 lines. A new marker also replaces a pending
unbound record. Epoch validity is evaluated separately after record acceptance.

The receipt retained no rejection counts or raw tail. It cannot distinguish
missing historical records from records rejected by parsing or attribution.
Changing stack matching or weakening identity attribution is not justified by
the zero-match result alone. No additional log read was made for this analysis.

## Narrow proposed adjustment

1. Treat attributable historical tail records as optional context. Zero accepted
   history records should produce an explicit history-context-not-observed
   result while allowing event monitoring to start.
2. Keep Package producer binding and selected-instance/Package attribution for
   newly accepted records. Preserve actual read failures, invalid required state,
   pointer changes and configured resource limits as stop conditions.
3. Retain small sanitized parser counters for baseline and appended input:
   markers, JSON parse failures, non-target records, missing epoch fields,
   accepted stack bindings, and unbound records. Do not copy raw logs or stacks.
4. Distinguish unavailable historical context from IO failures in output. A
   backend transition without attributable lifecycle context is partial evidence;
   time overlap alone does not prove causality.
5. Preserve the existing byte/time/event limits, first-failure stop and no-retry
   boundary. Do not expand log scans, introduce fallback collectors, or trigger
   refresh, restart, Install or MCP calls.

Before a new live attempt, a separately agreed task-side correction should have
bounded offline checks covering no matching history with later attributable
input, rejection of another project's evidence, and stopping on a real read
failure. These checks would validate observer behavior only.

Correction 01 and those three offline checks are now complete. See
[OBSERVER-CORRECTION-01-RESULT.md](OBSERVER-CORRECTION-01-RESULT.md). The live
consumer observation remains unrun after the correction.

## Product investigation remains open

Ready to Unconfirmed / Needs attention / Starting transitions, idle heartbeat
behavior, retained-instance retirement decisions, and possible repeated cleanup
remain unresolved. Prior observations and successful status/query/freshness
acceptance retain their original scope. This observer failure neither proves
nor disproves those product defects, and does not authorize runtime refactoring.

## Work performed in this organization step

Read retained receipts and the relevant observer source; added this analysis
document only. No observer/product edit, live rerun, wider log read, process
operation, MCP call or consumer change was performed.
