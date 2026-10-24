# Post-repair evidence consolidation and UI gap

Date: 2026-10-24. Stage: read-only analysis / next-slice alignment.
No new real observation, test, consumer read, product edit or delivery occurred.
Only retained artifacts, repository sources and accepted inventory were read;
this task-side analysis record was added. Other dirty files remain untouched.

## Current conclusion

The [single post-repair observation](POST-REPAIR-IDLE-OBSERVATION-01-RESULT.md)
is positive bounded evidence for the intended scheduling change. It does not
close general heartbeat/identity/UI stability. Existing fixed-query acceptance
remains PASS within its original scope; it needs no unchanged repeat here.

From the saved read ledger alone:

| Document | Reads | Distinct content hashes |
| --- | --- | --- |
| Current operation | 62 | 1 |
| Supervisor state | 62 | 61 |
| Coordinator state | 62 | 61 |
| Same selected Editor lease | 62 | 25 |
| Selected pointer | 64, including boundary reads | 1 |
| Selected instance | 62 | 1 |

The same-file sampling gaps were at most about 2.016 seconds. This supports
active state publication with no sampled change of the current-operation file.
It does not count filesystem notifications as maintenance commands. The 131
operational revision increment is not a restart or identity-change count.
The lease's first-observed content-version changes average about 4.933 seconds,
but these are sampled hash changes, not exact heartbeat timestamps or a timing
SLA. Intermediate snapshot bodies were not all retained.

The Coordinator's recorded start predates baseline by about 13h47m. This is
an already-running idle window, not a controlled cold-start, crash recovery or
identity-handoff experiment. No such experiment is implied by this analysis.

## Static source binding

Five repository source files match the accepted delivery inventory by SHA-256.
This binds this static analysis to the recorded delivery, not to a new live
inspection of consumer assemblies or all Package files.

| File under `com.rice.ai-codedb` | SHA-256 |
| --- | --- |
| `Editor/AICodedbManagerWindow.cs` | `f62d589a32c32e31baab29c463a099a5ea002fc42859fbc716d48bf9aecf7dcc` |
| `Editor/AICodedbStatusSnapshot.cs` | `95daed4a1b773f225c57046bbab37eaf531fdbe0304e75a73726c052b784df20` |
| `Editor/AICodedbActivityPanel.cs` | `b37597ba78caaa823b94933a14a385389e20747db03ba05cb1754f67a215ee17` |
| `Editor/AICodedbSupervisorBridge.cs` | `b2fe1c6564ea0bf5f386eaf40e1ca6ace7643f925203ff520ffb202500a2bfe5` |
| `Editor/AICodedbEditorLifecycle.cs` | `6ed53946ec982dd7bb82a13395327ca27c58566f191e9d7f4c985d50ca40f91a` |

## Consumer chain and separate meanings

`AICodedbSupervisorBridge` publishes the accepted cached observation after its
worker/epoch check. `AICodedbEditorLifecycle.RememberSupervisorSnapshot`
(line 2316) updates the lifecycle Supervisor cache and advances its revision;
`PublishLifecycleStatusCache` (line 3502) publishes a complete tuple under the
cache lock. Manager reads that tuple rather than directly treating disk state
as display authority.

`AICodedbManagerWindow.TryApplyCachedLifecycleStatus` (line 743) first handles
displayed-Ready expiry, then reads the lifecycle cache and revision. Context,
authenticated Ready evidence, runtime/generation/contract binding and freshness
are checked before displaying a cached Ready result. Rejection can display
Starting without proving that the Provider stopped.

`AICodedbManagerStatusBoundary` is embedded in `AICodedbManagerWindow.cs`
(line 3569), not a separate source file. Ready freshness is 30 seconds. Manager
uses its applied observation timestamp; disk Supervisor age and Editor lease
age cannot substitute for that consumed-cache timestamp.

The visible terms have multiple producers:

| Presentation | Static route | What is still missing at incident time |
| --- | --- | --- |
| Starting | Product Starting; or displayed Ready expires / cached Ready fails the display boundary | Applied observation age, consumed revision, exact rejection branch |
| Needs attention | Product-state title fallback in `AICodedbStatusSnapshot.CreateOverallTitle` (line 713); or an action-presentation override | Product state/detail versus action override and terminal result |
| CodeDB status unconfirmed | `GetActionStatusTitle` (line 3504), subject to `ShouldOverrideProductStatus` | Action phase, presentation, fresh-product-state flag |
| Outcome unconfirmed | Activity presentation for Recovery in `AICodedbActivityPanel` (line 647) | Whether this was the Activity/history label rather than the product header |

`ShouldOverrideProductStatus` (line 3485) explicitly excludes Recovery from the
product-header override. Therefore Activity Recovery's Outcome unconfirmed
must not be assumed to be the source of every reported Unconfirmed header.
The precise UI location and applied presentation matter. These are possible
code routes, not incident attribution or confirmed new defects.

## Narrow next-slice proposal, not implementation

The next diagnostic question should be: when the visible status changes, which
consumer branch produced it, and what evidence was actually applied? Repeating
the existing disk-only observer cannot directly answer the Manager memory gap.

Before adding code, agree a minimal transition-evidence contract covering:

- Previous/new displayed state and presentation source: product classification,
  Ready expiry, display-boundary rejection, or action override.
- Consumed lifecycle cache revision and the applied Ready observation timestamp
  and age; record evaluated validity/rejection rather than infer it from disk.
- The already-available Supervisor observation/owner identity needed to bind
  that consumed observation; absence remains explicit, never synthesized.
- Action phase, whether a current product state exists, and whether the action
  override was selected. An action ID remains distinct from an operation ID.
- For a displayed return to Ready, the new accepted observation/revision that
  permitted the return, so both ends of the transition can be explained.

First assess reuse of the existing diagnostic record path and in-memory values.
If new fields are needed, keep them transition-driven and bounded, capture only
memory on the Unity main thread, and use the established background evidence
output route. Do not add per-frame logging, another heartbeat/service, disk reads
from GUI callbacks, a public MCP identity schema change or threshold changes.
Raw credentials, full paths and arbitrary action text are outside the record.
The final field schema/output behavior needs a separate implementation scope.

Success for that future slice means one attributable explanation of an actually
captured UI transition, or an honest no-transition result within its agreed
bound. Instrumentation itself does not repair a product defect or establish
root cause. No automatic new run or product edit follows this proposal.

Current task: post-repair evidence consolidation and UI gap analysis.
Current status: COMPLETE; static consumer routes mapped; UI incident evidence missing.
Next notification: User in the current development chat.
Next action: align the minimal UI-transition evidence contract before deciding
whether any product instrumentation is necessary.
Human decision or authorization required: implementation and any real run remain
separate; this analysis authorizes neither and proposes no immediate refactor.

Follow-up source review: the existing PersistAndEmit route is synchronous in
its caller and is not a background writer. Its direct reuse from GUI is not
proposed. See [proposal 01](UI-TRANSITION-EVIDENCE-PROPOSAL-01.md) for the
corrected minimal collection/output boundary and new-work decision.
