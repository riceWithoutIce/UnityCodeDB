# Minimal Manager transition evidence proposal 01

Date: 2026-10-24. Stage: ALIGN / proposal complete, not implemented.
Scope: the [remaining UI evidence gap](POST-REPAIR-UI-EVIDENCE-GAP-ANALYSIS.md).
Use the existing repository-local task checkout and preserve other dirty files.

## Source review outcome

The existing `AICodedbLifecycleEvidenceDocument` records Manager activity counts,
reconcile before/after product states and the latest command. It does not record
the Manager's evaluated header presentation, consumed cache revision, applied
Ready timestamp or action-override choice. Therefore it cannot already answer
which UI branch caused a reported transition.

`AICodedbLifecycleEvidence.PersistAndEmit` directly calls SessionState,
JsonUtility and Debug.Log on its caller (lines 1155–1160). It is not an existing
background evidence writer. `EmitWorkerCheckpoint` also calls Unity APIs; its
name does not make it a general worker-safe output route. Do not call either
from GUI transition capture or a new worker. This corrects the earlier proposal's
assumption that an established background output route could simply be reused.

Existing counters and Manager data can be reused. New diagnostic fields and a
small bounded output path are necessary to observe this missing evidence.
Nothing in this source review establishes a new product-state defect.

## Objective and trigger

Explain the input presentation actually evaluated for Manager drawing: its
previous/new semantic state, selected display branch and consumed evidence.
Do not label every internal ApplyStatusSnapshot call as a visible transition:
expiry can produce Starting followed by accepted Ready within one callback,
before any repaint draws that intermediate state.

Capture once at the existing Manager Repaint boundary using the same values
used to draw the header. Take one initial baseline, then record only a changed
semantic presentation key. Include the Activity outcome kind separately so an
Outcome unconfirmed history row cannot be mistaken for the product header.
This is `MANAGER_RENDER_INPUT` evidence, not independent screen/pixel reading.
An invisible/closed Manager supplies no rendered-state observation.

The key includes header status/presentation kind, override choice and relevant
Activity outcome kind. It excludes elapsed text, observation age, timestamps
and cache revision, so normal time/revision changes cannot emit on every frame.
Retain a return to Ready as a transition with its newly applied evidence.

## Minimal record contract

| Group | Required content |
| --- | --- |
| Binding | Schema version, diagnostic session/window identity, monotonic sequence, UTC capture time; existing project/selected-instance identity when available |
| Presentation | Previous/current bounded header kind and severity, underlying product state, Activity outcome kind; baseline versus transition |
| Decision | Product classification, Ready expiry, display-boundary rejection, or action override; distinguish a last internal apply decision from the final rendered branch |
| Cache | Last consumed lifecycle revision; when a candidate was actually evaluated, its candidate revision and display acceptance/rejection disposition |
| Ready evidence | Previously applied observation timestamp/age and the currently applied timestamp/age when present; absence explicit |
| Supervisor context | The consumed snapshot's observation ID/revision, Supervisor ID/owner epoch, selected instance/generation and activation when available; never read disk to fill missing fields |
| Action context | Phase, presentation kind, fresh-product-state flag and whether the override was selected; no raw action/output text |
| Bounds | Admitted record count, overflow/output disposition; absence and incomplete output explicit |

Ready-expiry evidence must capture the old timestamp before ApplyStatusSnapshot
clears it. Candidate context must not be replaced with the last accepted
observation or vice versa. Keep each small in-memory decision snapshot coherent.
When no evaluated candidate exists, say NOT_EVALUATED; do not derive a cause
from whichever disk state happens to be newest.

Reuse existing validity decisions. If detailed rejection codes are needed,
return a bounded disposition from the same existing display-boundary predicate
and retain the bool wrapper. Do not add a parallel authentication classifier,
stronger acceptance checks, a new Ready authority or changed decision order.

## Output and ownership

Reuse `AICodedbLifecycleEvidence` for the diagnostic record/collection helpers;
do not enlarge the existing lifecycle counter document into a UI event history
or overload reconcile epochs as UI event IDs. Keep the old evidence format and
restore behavior intact. The supplementary record has its own schema.

Proposed output: one new diagnostic sidecar per Editor diagnostic session under
`<unity-project>/Library/CodeDB/Diagnostics/manager-ui-transition-<session>.json`.
Resolve the project root from the existing in-memory execution context; no
hardcoded machine path, global registration or Supervisor/MCP state-file write.
Output is diagnostic evidence, never an installation or readiness authority.
New session files preserve old evidence; cleanup remains separately authorized.

Main-thread capture reads memory and enqueues a bounded plain record only.
No filesystem, process, IPC, Debug.Log, SessionState persistence or serialization
inside the GUI callback. A single event-driven worker serializes plain data and
atomically publishes the bounded sidecar. Use existing BCL/runtime capabilities;
no new dependency, watcher, periodic timer, daemon or product command.
The worker must not call Unity/SessionState APIs.

Bound the session at 64 admitted records and 128 KiB output, at most one writer
and one coalesced pending publication. Retain admitted records in order; do not
silently discard transitions while a writer runs. Overflow explicitly marks
INCOMPLETE and stops new admission for that diagnostic session. No repeated
output retry, wait on the GUI thread, runtime recovery or status reclassification
is authorized by a diagnostic write failure. New observer logic may consume
this sidecar only under a separately agreed observation task.

Normal Manager-open idle diagnosis is the slice. No new shutdown/reload recovery
protocol is proposed. A process boundary may leave an incomplete final output;
do not claim lossless cross-domain or final-shutdown evidence from this design.

## Proposed implementation envelope

- `Editor/AICodedbManagerWindow.cs`: capture already-evaluated branch provenance,
  preserve old expiry evidence, and collect final Repaint presentation once.
- `Editor/AICodedbLifecycleEvidence.cs`: bounded supplementary record, semantic
  deduplication/collection and diagnostic-only single-writer output helper.
- Existing focused Manager/lifecycle Editor tests: exercise the scenarios below.
  A small helper file is acceptable only if needed to keep this code isolated;
  no unrelated module or runtime architecture refactor is included.

Do not change Supervisor/Coordinator ownership, authentication, leases, heartbeat
thresholds, scheduling, public MCP response identity, UI state labels or actions.
No Package delivery, consumer reference change, Unity launch, process control,
real observer run, commit or push is part of implementation preparation.

## Verification proposal

| Focused case | Required result |
| --- | --- |
| Ready, repeated Repaints and revision/age changes | One baseline; no frame-by-frame event stream |
| Ready expires; revision unchanged | Correct old timestamp/age and expiry cause survive capture |
| Starting internally then Ready before Repaint | Record final render input; do not invent a visible Starting frame |
| Display-boundary rejection | Same existing bool result; evaluated candidate and accepted cache remain distinct |
| New accepted Ready after a visible non-ready state | A return event retains the accepted observation/revision |
| Action override versus Activity Recovery | Product/header and Activity origins remain distinguishable |
| Overflow, output error, queued publication | Bounded records/output/concurrency; explicit incomplete/error; no recovery retry |
| Missing context, reload/new diagnostic session | Explicit missing fields/new baseline; no invented continuity |
| GUI boundary and output worker | Capture has no IO/serialization; writer uses no Unity API; diagnostics do not change classification |

L0: applicable syntax/path-provenance checks and focused record/output checks
using task-local synthetic directories. Affected L1: named Manager evidence and
direct display-boundary cases in the existing Editor tests. Select the exact
filters after the approved code scope is implemented. Do not rerun the full
suite or use a substitute Unity/consumer project. If Unity execution is needed,
prepare the human-owned project/filter/budget handoff separately.
Source/synthetic evidence, human Unity tests, Package delivery and real UI
transition attribution remain distinct gates. No test was run for this proposal.

Current task: minimal Manager transition-evidence design.
Current status: PROPOSAL COMPLETE; existing-record gap confirmed; NOT IMPLEMENTED.
Next notification: User in the current development chat.
Next action: agree the supplementary bounded sidecar and source/test envelope,
then implement only if that change is explicitly approved.
Human decision or authorization required: the proposed product instrumentation
and sidecar writer are new work beyond the completed static analysis; real
delivery/Unity/observation/commit remain separate.
