# Integration control semantic interfaces

Status: frozen semantic interface; Coder implementation/evidence in RESULT.md,
2026-10-28. Independent review and real acceptance remain separate gates.
These are logical interfaces over existing PS/Node/C# transports, not a new public
MCP tool set, service installation or alternate transaction engine.

## 1. Policy and ownership

Package payload-manifest remains version authority. Existing PS management/instance
engine owns integration classification, plan selection and locked mutation admission.
Node owns authenticated IPC, serialized execution and instance runtime supervision.
Bridge validates transport/binding and sends intent; it does not independently choose
deployment, retirement or historical recovery policy. Manager projects cached facts.
Multiple parsers may validate schemas/hashes, but route policy has one implementation.

ManagementContext(project, package) is independent of runnable selection; it resolves
canonical project identity, Package target/contract and existing control namespace.
Selection is absent, authenticated, or unresolved evidence rather than a constructor
precondition. RuntimeContext(selection) requires authenticated operational eligibility.
Unreadable/unknown selection is never normalized to no integration.

Context separation does not authorize creating a second owner/namespace. Management
dispatch reuses current ownership/admission mechanisms and may refuse on conflicting
authority. No generic fallback from failed IPC to a weaker writer is permitted.

## 2. ObserveIntegration

Input: ManagementContext, optional authenticated last runtime observation.
Effect: bounded read-only classification and permitted-action explanation; no writer
startup, candidate creation, cleanup or implicit Install. Missing runtime observation
is runtime NOT_EVALUATED, not installation failure or ownership proof.

Output: IntegrationObservation schema version 1 with the following semantics:

| Field/group | Meaning |
| --- | --- |
| project_identity | Canonical authenticated project binding |
| target | package_version, generation_id, runtime_contract_sha256 |
| selection | nullable authenticated instance_id, generation_id, activation_epoch; unresolved evidence is represented separately |
| observation_id / revision / observed_at_utc | Current observation provenance; revision ordered only within its identified producer epoch |
| integration | NOT_INTEGRATED / INSTALLED / UNINSTALLED / UNRESOLVED |
| compatibility | NONE / CURRENT / TRUSTED_PREVIOUS / NEWER / SEQUENCE_COLLISION / INVALID / UNRESOLVED |
| operation | nullable original action_id/operation_id, phase, outcome, effects and commit facts |
| runtime | NOT_EVALUATED / STARTING / READY / UNAVAILABLE / STOPPING / UNCONFIRMED; includes evidence identity/time and reason |
| cleanup | existing PENDING/COMPLETE fact plus existing scheduler disposition, retained reason and responsible state/intent identity |
| allowed_actions | action kinds with precise prerequisites/reasons; no persistent mutation permission |
| reason_code / detail | Machine disposition and user-readable explanation from the same facts |

Candidate failure, activation commit and logical uninstall come from original
authenticated records, not inferred from pointer absence or headline state.
Empty identity strings must not stand in for a known selected instance. Contradictory
authenticated records produce UNRESOLVED and bounded review, not best-effort selection.

Do not add these fields to operational-readiness schema 1 in place: existing readers
enforce exact fields. Keep integration observation separate; version any changed strict
IPC/state envelope and migrate its producers/consumers together. Existing evidence
retains its declared version. Control namespace changes are not implicit in a schema
change and are not authorized merely to avoid an old owner.

## 3. ExecuteIntegrationIntent

Intent kinds: Install, Remove, lifecycle demand update, ObserveOperation.
Install entry class (First or Fresh) is determined by backend, never trusted from UI.
Remove has ordinary/historical entry context but one ownership/transaction authority.
ObserveOperation is read-only and cannot replay the originating mutation.

Input binding: project/target contract, requested intent, existing action/operation
identity, explicit confirmation for project mutation and confirmed scope, observed
selection/state fingerprint where applicable. Caller-provided values are claims that
must be authenticated against current evidence, not grants.

Lock-time admission: revalidate Package target, selection, operation state, owned
closure, confirmation scope, process/holder proof. Stale plans are rejected or freshly
explained without starting a different mutation. A lifecycle demand is not permission
to Install or Remove; only already-authorized current-runtime maintenance is automatic.
Use existing queues, deduplication, journal and project lock. No second recovery journal.

Result semantics: original action/operation identity; original phase/outcome and
effects; commit state; backend terminal/exit observation; handoff state; subsequent
runtime observation reference; cleanup result. Required truthful combinations include:
- backend completed + handoff unconfirmed;
- activation committed + stable-entry verification failed;
- logical uninstall complete + cleanup pending;
- installation complete + runtime observation not yet current.

Existing COMMAND_RESULT remains attributable; UI does not rewrite its success/failure
to match current runtime state. Extend/version existing result transport as required,
preserving original raw evidence. No new result store may become another mutation owner.

## 4. Execution binding

CandidateExecutionContext: project identity/root, target generation/contract, original
action/operation, candidate instance/root, verification lifecycle, allowed output roots.
No fabricated activation_epoch before activation. Exclusive candidate owner rights do
not grant current-selection authority or permit concurrent normal runtime admission.

ActivatedExecutionContext: authenticated selected instance/root, committed activation
epoch, generation/contract, project identity/root, lifecycle/owner binding, output roots.
The selected worker remains pinned for its existing connection; new activation does
not rebind or terminate external MCP clients.

Context must be explicitly provided and validated across management -> Supervisor ->
Coordinator -> native launcher -> worker -> builder. Arguments or bounded context
documents may carry it; environment is at most a derived transport, never authority
to silently switch instances. Modern entry without required binding fails before
output writes. Unknown or foreign environment cannot redirect selected outputs.
Historical non-instance context has a separate declared compatibility entry and
cannot be selected as fallback for a failed modern task.

## 5. Replaced decisions

Production callers of C# TryRouteHistoricalRemoval and
ResolveCurrentInstanceConvergencePlan move to backend observation/intent. Their old
policy bodies are removed after migration; retain safety checks as backend/transport
validation with actual references. Installation completion routes by authenticated
activation/runtime facts rather than an independent cleanup COMPLETE predicate.

Historical RemoveIntegration and ordinary Uninstall share backend policy/transaction
admission. Keep historical evidence decoders required by the removal contract; retire
duplicate product policy. Node buildContext's selected-only construction becomes
runtime-specific; management dispatch does not require business service readiness.
Modern Get-ProjectCodedbContext loses implicit public-output fallback through canonical
source change; old immutable generations remain byte-exact.

Inventory every retained entry/compatibility reader and its reason. No hidden legacy
writer or temporary bypass survives the final stable snapshot.

## 6. Focused evidence acceptance

1. First Install through public management entry without preselected instance.
2. Authenticated previous instance reports migration-required; runtime not admitted;
   ownership-based removal plan independently reachable. No mutation merely on open.
3. Confirmed logical uninstall/PENDING then independently confirmed Fresh Install:
   old closure inert, new activation distinct, unrelated registration untouched.
4. Changed target, selection or holder between Observe and Execute fails locked
   revalidation; no stale action plan confers writing authority.
5. Missing/foreign environment: explicit modern binding is used or task rejects;
   selected outputs attributable and foreign/legacy sentinels unchanged.
6. Failed candidate verification/handoff preserves original operation/effects and
   never selects an unverified candidate; no automatic mutation retry.
7. Committed activation + failing stable entry retains commit fact and reports real
   failed phase, without false rollback or replacement candidate.
8. Backend complete + unconfirmed handoff remains separately observable; bounded
   observation does not replay Install/Remove.
9. Ready with retained-only cleanup remains Ready; no repeated no-op cleanup loop.
10. Current instance reopen + offline A-to-B publishes solely to selected instance;
    fresh snapshot/query evidence closes F1 only at its own evidence level.

Use actual public backend entry/dispatch, production engine and bound process closure.
Synthetic Provider evidence stays CONTRACT_ISOLATED. Test syntax, exact strict-reader
closure and necessary adjacent regression; no full-suite expansion without cause.
Final real consumer gate is separate and uses a frozen Package after stable review.
