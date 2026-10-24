# Manager render-input evidence implementation result

Date: 2026-10-24. Review: NORMAL. Implementation and focused offline checks
COMPLETE. Unity compilation, EditMode, Package delivery and live capture NOT_RUN.
This is diagnostic instrumentation, not a heartbeat/readiness defect closure.

## Implemented behavior

- Manager records one baseline per window and subsequent semantic presentation
  changes at actual Repaint. Header kind/severity/override and Activity kind form
  the key; time, age and cache revision cannot generate a per-frame event stream.
- Records distinguish the final render branch, last internal application,
  candidate revision/disposition and applied Supervisor observation. An internal
  Starting followed by Ready before Repaint does not invent a visible Starting.
- Preserve pre-expiry Ready time, expiry time, previous application and previous
  actual Repaint Ready evidence, with explicit null for unavailable timestamps.
  Capture includes product attention reason and bounded action phase/freshness.
- Display-boundary reason codes come from the existing predicate in its original
  order; compatibility bool entry points delegate to that predicate. No threshold,
  classification, authority, label, lease, ownership or product scheduling change.
- Existing memory supplies observation ID/revision, Supervisor/owner identity,
  instance, generation and activation epoch when available. Project identity is
  null because the consumed in-memory snapshot does not expose it. No path hash,
  disk read or inferred identity fills that gap. Candidate NOT_EVALUATED remains
  distinct from an evaluated rejection and from the last applied observation.

The independent BCL helper publishes one domain-session sidecar beneath
`<unity-project>/Library/CodeDB/Diagnostics/manager-ui-transition-<session>.json`.
The root comes from existing execution context; no machine path is embedded.
Existing lifecycle counter schema, SessionState restore and logging stay intact.

GUI capture performs memory operations only. One event-driven worker serializes
and atomically publishes snapshots; one pending publication is coalesced while
all admitted records remain ordered. Limits are 64 admitted records and 128 KiB.
Conservative pre-admission byte reservation can exhaust the byte budget before
64 records. Overflow is INCOMPLETE_CAP_REACHED and stops admission. Publication
failure is INCOMPLETE_OUTPUT_FAILED in memory, stops admission and has no retry.
A failed filesystem cannot guarantee a persisted failure marker; an older file
may be the last successful snapshot. Evidence is never readiness authority.

## Validation

| Evidence | Result |
| --- | --- |
| Exact BCL helper compilation with C# 9 and focused behavioral fixture | PASS |
| Stable presentation dedup, ordered visible transitions, new-window baseline | PASS |
| Controlled blocked writer, nonwaiting admission, single writer/coalesced publication | PASS |
| 64-record cap, escaping-heavy byte bound, explicit output failure/no retry, missing context | PASS |
| Actual synthetic filesystem initial/replacement atomic publish, UTF-8 JSON/null/surrogate handling | PASS |
| Exact current vs frozen HEAD display predicates over 36,864 focused combinations | PASS |
| Changed Manager/lifecycle/Editor-test C# syntax parse and memory/Repaint source wiring | PASS |
| Package boundary -PathProvenanceOnly | PASS |
| Final preservation of original wrapper disclosure-initialization arguments, Manager syntax | PASS |
| Scoped git diff --check | PASS |
| Unity compiler / affected Editor tests / real Manager transition | NOT_RUN |

Predicate fixtures use minimal context/Supervisor type stand-ins and omit the
disk-reading Capture factory. They compare the exact production predicate code
to HEAD, not the Unity assembly. Syntax parsing is not Unity type checking.

The first helper/source fixture passed. Subsequent source review refined previous
Repaint timestamp retention and detailed predicate reasons; the expanded fixture
then passed. Final review restored the original wrapper's initial-disclosure
argument in both diagnostic-source calls; a targeted final source check passed.
No failed attempt or unchanged-success rerun occurred.

Raw receipts, preserved under this checkout:

- `.artifacts/tests/identity-handoff-heartbeat/manager-ui-offline-dcbf5ebab6a240b094b569d0558f7148/receipt.json`
- `.artifacts/tests/identity-handoff-heartbeat/manager-ui-offline-8b362b09e84e469a901de2c11ec4880d/receipt.json`
- `.artifacts/tests/identity-handoff-heartbeat/manager-ui-offline-8b362b09e84e469a901de2c11ec4880d/final-source-check.json`

Prepared affected Editor tests: ManagerRenderEvidence_ReadyAgesAndRevisionsDoNotCreateTransitions,
ManagerRenderEvidence_RecoveryActivityDoesNotImplyHeaderOverride,
ManagerRenderEvidence_DisplayDispositionRetainsBoolBoundary. Adjacent existing
cases: ManagerReadyFreshness_SharedAcrossDisplayCacheAndExpiry,
ManagerReadyExpiry_PrecedesUnchangedLifecycleRevisionGate,
ManagerStatusOverride_PreservesRunningAndTerminalPresentation. Execution remains
a separate Unity gate; no substitute validation project was created.

## Handoff

All edits remain in the existing repository-local task worktree. Existing dirty
observer/payload/validation-project/task files were preserved. No real consumer
was read or modified; no Package was delivered; no Unity, CodeDB service or live
observer was started; no commit or push occurred.

Next stage is separately authorized diagnostic Package delivery, human Unity
compilation and one bounded live capture with Manager visible. This slice has
not extended the observer to consume the sidecar. A consumer run must explicitly
bind the new diagnostic session/file and retain both the render-input and runtime
evidence; it must not treat this stream as independent pixel/UI observation.
Reload/shutdown losslessness, hidden-window observation and public MCP identity
fields are not supplied by this slice.

Current task: minimal Manager render-input diagnostics.
Current status: implementation/offline verification COMPLETE; live acceptance pending.
Next notification: user in the current development chat.
