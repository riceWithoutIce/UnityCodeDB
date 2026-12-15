# UnityCodeDB AI Development Artifacts

This directory contains version-controlled planning, execution, verification,
checkpoint, and decision artifacts for the UnityCodeDB repository. It is
process metadata only. It is not package runtime state, generated output, or a
second implementation source of truth.

## Mainline Scope Guard

The active CodeDB line is a Unity plugin with deterministic code indexing and
code queries. Model files, decoder/embedding runtime, vector caches, and
semantic qualification are isolated extension work, not mainline prerequisites
or acceptance gates. See the [D1 scope freeze](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/MAINLINE-SCOPE-FREEZE-20261109.md).
Historical model records remain available for traceability and are not active
work instructions.

## Current product sync — 2026-11-23

M1–M6 have each passed their bounded acceptance on CodedbTest_10. M6 B round
24 covered saving C# while the backend was running, completing its normal
Stop before domain reload, starting explicitly in the new domain, querying
the edited source, and stopping and removing the fixture. The final domain
and protected files passed verification. The next product slice is open for
alignment. See the [M6 closeout](tasks/v0.3.0/cdb-product-m6-scope-20261119/CLOSURE.md).

## Historical product sync — 2026-11-19

M1–M4 are accepted bounded on CodedbTest_10. M3 adds structured Find hits,
exact-path selection into Read, and copying. Its final offline fixtures are
13/13 PASS, exact Unity reference compile has zero warnings/errors, and the
one real operation completed in 47.456s with two tenures, three reads, complete
settlement, and no first failure. See [M3 closeout](tasks/v0.3.0/cdb-product-structured-find-20261118/CLOSURE.md)
for candidate identity and acceptance limits. The selected next slice is M4:
bounded literal text search → select a file → Read, with offline implementation
first. Its [offline integration](tasks/v0.3.0/cdb-product-text-search-20261119/INTEGRATION-RESULT.md)
now passes: UI 17 checks, Runtime focused/regression checks, reviewed
assembly-m4-01, exact 31-source Unity reference compile with 0 warnings/errors.
M4's [one real operation and closeout](tasks/v0.3.0/cdb-product-text-search-20261119/CLOSURE.md)
now pass: 40.624s, two text searches/selections, one Find regression, three
exact reads, 10.059s update, both normal Stops/full settlement and same-Entry
Restart. First failure null, owner0, claim Released, Node/Provider exits0,
Console errors0. Test10 retains assembly-m4-01 with backend stopped. Unknown
and empty source_refs remain unchanged; Presenter/API evidence does not imply
mouse/visual acceptance or publication. The single authorization is complete.
No new Unity operation is authorized by this navigation.

Next-slice [M5 scope proposal](tasks/v0.3.0/cdb-product-m5-scope-20261119/PROPOSAL.md)
recommends a bounded source-change/index-update loop before C# compilation
recovery and formal external-client delivery. It is read-only planning only;
scope is not yet agreed and no M5 implementation/live work has started.

### Prior M1/M2 records

M1 ordinary product entry and normal cold start are **ACCEPTED_BOUNDED** on
CodedbTest_10 / cold-start-01 / assembly-02. See the
[M1 closure02](tasks/v0.3.0/cdb-product-entry-20261118/M1-CLOSURE-02.md) for the
original A/B RESULT.json SHA256 values and candidate/release identities.
The formal Backend Control flow passed Configure with zero startup, Start,
precise-path Find, update, normal Stop and full settlement, same-Entry Restart,
and a new Entry after the user closed/reopened Unity. Frozen observed durations
were 47.672s (A, two tenures) and 24.517s (B, one tenure); these are not performance
benchmarks. Unknown completeness and empty source_refs retain their bounded
file-discovery meaning.

The user chose [file read loop](tasks/v0.3.0/cdb-product-file-read-20261118/TASK.md)
as the next vertical slice. Its Runtime and UI offline deliveries, fresh
assembly-01/reference compilation, and targeted review are now
`ACCEPTED_BOUNDED / PASS`; see [M2 status](tasks/v0.3.0/cdb-product-file-read-20261118/STATUS.md)
and [M2 review](tasks/v0.3.0/cdb-product-file-read-20261118/REVIEW-RESULT.md).
The candidate is accepted for this bounded file-read loop; this does not authorize a new Unity run or broader query expansion. [M1 status](tasks/v0.3.0/cdb-product-entry-20261118/STATUS.md)
and [session ownership](tasks/v0.3.0/cdb-product-entry-20261118/SESSION-ROUTING.md)
retain the completed milestone's record. Proposal01 failure and assembly-04's
original integration snapshot remain historical evidence. Proposal02's bounded
 real run is complete; this navigation does not authorize another Unity/Provider
run, package switch, Resolve, desktop control or publication. Non-blocking nonce,
final timing sample and import-meta follow-ups are recorded in closure02.

## Historical product sync — 2026-11-17

The following records preserve the earlier framework stage and single-developer
organization. They do not override the current M1 dispatch or accepted loop.

The user-approved coordination is one planning chat plus one durable framework
integration developer, with targeted verification after a stable snapshot.
The [completed handoff](tasks/v0.3.0/cdb-mainline-framework-handoff-20261117/RESULT.md)
and [session routing](tasks/v0.3.0/cdb-mainline-framework-handoff-20261117/SESSION-ROUTING.md)
keep product entry, runtime assembly and backend integration under one owner.
The [active offline candidate implementation](tasks/v0.3.0/cdb-mainline-unity-candidate-20261117/TASK.md)
turns formal sources and qualification templates into one reproducible candidate
with pinned backend inputs and bounded query evidence. It includes local
compilation and focused checks, but does not switch Test9 or start a real runtime.

F01-F03 are closed. The authorized Test9 operation subsequently reached actual
29-source compilation/domain admission and Install zero Start, then its single
Start failed at control_begin before spawn. See the
[real result](tasks/v0.3.0/cdb-mainline-unity-candidate-20261117/REAL-OPERATION-01-RESULT.md).
That failed scene used successor-04/attempt-03; no query/update/normal release/Restart
has passed. The unactivated REPAIR-04 candidate was rejected by its
[focused review](tasks/v0.3.0/cdb-mainline-unity-candidate-20261117/REPAIR-04-VERIFICATION.md)
for F04 native IO cancellation/close races. REPAIR-05 and its minimal correction
now close F04; see the
[final focused verification](tasks/v0.3.0/cdb-mainline-unity-candidate-20261117/REPAIR-05-CORRECTION-VERIFICATION.md).
Developer and reviewer have stopped. The user then authorized the concrete
[proposal07](tasks/v0.3.0/cdb-mainline-unity-candidate-20261117/REAL-OPERATION-PROPOSAL-07.md).
Test9's reference is now switched to successor-07/attempt-06; new compilation/domain
admission awaits the user's refresh. No new Install/Start has occurred. Follow
[operation02](tasks/v0.3.0/cdb-mainline-unity-candidate-20261117/REAL-OPERATION-02.md)
for the already authorized single scene; no repeated grant is needed.

The active direction is now the end-to-end framework baseline:
[MAINLINE-FRAMEWORK-BASELINE-20261117.md](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/MAINLINE-FRAMEWORK-BASELINE-20261117.md).
It maps the actual Unity entry, fixed backend bundle, Provider and query return
path, separates qualification assembly from normal product installation, and
defines one Unity Start/find/update/Stop closure before same-Entry Restart.
Startup diagnostics support that outcome; they are not a separate product mainline.
This alignment authorizes no consumer switch or real runtime execution.

The current product baseline and task sequence are recorded in
[MAINLINE-PRODUCT-STATUS-20261117.md](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/MAINLINE-PRODUCT-STATUS-20261117.md)
and [MAINLINE-TASK-SUMMARY-20261117.md](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/MAINLINE-TASK-SUMMARY-20261117.md).
Qualification zero-start installation is verified; ordinary product installation
is not yet accepted. The real Unity Entry is blocked by
`BACKEND_UNAVAILABLE` during startup. The next work package aligns the actual
assembly and completes the Unity loop, using startup stage/code evidence only
to resolve its confirmed startup blocker. Historical
backend navigation below is retained for traceability and does not override
this current route.

## D1 Navigation and retained history

The current route is the mainline Unity candidate task linked above. Historical
[backend39 activation](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/m2-product-backend-39/activation-01/RESULT.md),
[backend38 offline repair](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/m2-product-backend-38/RESULT.md),
and [backend37 failure/recovery](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/m2-product-backend-37/RECOVERY-RESULT.md)
retain their original evidence boundaries. Their old pending grants and scene
descriptions do not authorize or describe the current operation.

The current M2 mainline status and successor work are in the
[current mainline plan](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/MAINLINE-CURRENT-PLAN-20261109.md).
The limited M1 service evidence is complete; model-free search/context and
unified integration remain open. Historical service-stop/build work is indexed in
[D1 preparation index](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/README.md).
Its [directory agreement](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/DIRECTORY-LAYOUT.md)
records the confirmed source/build locations and current-machine route.
These are navigation and decision records; historical task results retain
their original evidence scope and paths.

## Authority

The authority order for an active task is:

1. The current user's explicit instruction.
2. `com.rice.ai-codedb/Documentation~/development-workflow.md`.
3. The active version roadmap and its scoped companion documents.
4. The task records under this directory.

The workflow document remains the CodeDB execution authority. The task
structure below records task-specific scope and evidence without copying or
replacing the workflow rules.

The current rules revision is `2.8`; the stable workflow identifier remains
`codedb-workflow-v2` so existing frozen tasks do not require migration.
The [outcome-based authorization module](../com.rice.ai-codedb/Documentation~/workflow/outcome-authorization.md)
governs approval and continuation conflicts in the earlier summaries below:
one work-package grant covers its necessary development stages; formal
acceptance and ungranted external effects retain their boundaries. Current
D1 migration is recorded in
[the 2026-11-06 adoption record](tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/WORKFLOW-AUTHORIZATION-ADOPTION-20261106.md).

## AIServer Context

AIServer memory and wiki results are optional historical context and may be
stale. Queries are off by default. Perform one only when the current user
explicitly requests it or a frozen task card names it as required evidence.
Keep an authorized query narrow, label its result as memory/wiki-derived, and
verify it against the current repository or live evidence. Do not repeatedly
query unchanged context or treat a stale result as a scope, test, or release
decision.

## Roles And Trust

Roles are logical responsibilities. Session names are aliases for traceability
and are not task identities.

```text
Planner:  UnityCodeDB v0.3 Planner
Coder:    UnityCodeDB v0.3 Coder
Verifier: UnityCodeDB v0.3 Verifier
```

Future product versions may use corresponding version-specific sessions. A
session replacement updates the relevant result or checkpoint metadata; it does
not rename or rewrite a frozen TASK.

Each task declares `NORMAL`, `GUARDED`, or `RELEASE` review mode. `NORMAL`
trusts the Coder's bounded result and avoids rerunning unchanged tests;
`GUARDED` adds one targeted Verifier review; `RELEASE` requires independent
acceptance evidence. Trust never authorizes scope expansion, commit, push, or
release claims.

## Execution Profiles

The versioned logical profile catalog is
`.ai/workflows/codedb-workflow-v2/profile-map.md`. Task cards reference a
profile key rather than a thread ID:

```text
v0.3.coder.standard
v0.3.verifier.standard
v0.3.coder.deep
v0.3.verifier.deep
```

`standard` uses `gpt-5.6-sol/high`; `deep` currently uses `gpt-5.6-sol/max`
as a provisional trial setting. Profiles describe role, model, reasoning, and
budget; they can be carried by an authorized task-scoped child or an existing
durable session. Durable sessions retain capacity `1` and manual-only
provisioning. A busy, unknown, or missing durable binding is
`DEFERRED`/`BLOCKED`; the router does not duplicate, interrupt, silently
downgrade, or auto-create a replacement session. Profile selection does not
grant delegation, Unity, test expansion, commit, push, or release authority.
Actual thread bindings and live status are runtime data, not task identity.

## Hybrid Execution Modes

New tasks declare one execution mode:

| Mode | Use |
| --- | --- |
| `FAST_SUBAGENT` | One bounded, continuous, task-scoped Coder/Verifier pipeline with a frozen allowlist and no human environment wait. |
| `DURABLE_SESSION` | Architecture, route reassessment, multi-turn history, human Unity/external handoff, release, or durable independent review. |

`FAST_SUBAGENT` is depth one and single writer. Planner may spawn at most one
Coder child, admit its stopped snapshot, then spawn at most one read-only
Verifier child. They never write concurrently and neither child may recursively
delegate. Planner owns task/route/decision records, Coder owns allowlisted
implementation and `RESULT.md`, and Verifier owns only `VERIFICATION.md`.

Every child requires the delegation state recorded in the frozen task:
`TASK_SPECIFIC` or a separately granted `STANDING_WORKFLOW`. Otherwise the
state is `NOT_AUTHORIZED` and Planner asks the human before spawning. A child
that reaches architecture/scope expansion, structural reassessment, a human
Unity/external handoff, a release gate, or another continuity boundary returns
`MODE_PROMOTION_REQUIRED` and stops. Planner decides the durable route; the
child does not self-promote.

Current project delegation status: `STANDING_WORKFLOW / ACTIVE`, granted
`2026-09-16` under the limits in the authoritative workflow. This authorizes
eligible task-scoped child creation only; all Unity, Git publication, release,
scope-expansion, destructive-action, and durable-session gates remain intact.

Durable session history is useful context, but Markdown remains the source of
handoff truth in both modes. Important decisions, identities, findings,
deferred evidence, and the next-role pointer must be recorded in the task
packet.

## Unity Safety

Coder and Verifier sessions never create a Unity project, launch Unity, or run
Unity validation in a hidden or background process. The standard validation
project and a task card do not authorize a Unity run; an explicit request must
name the project, criterion, command/filter, wait limit, and cleanup owner.

When Unity MCP is unavailable or a required MCP call fails, the session stops
that evidence path, preserves the original error, and notifies the human. It
does not retry in the background, switch endpoints, create a substitute
project, or relabel a direct probe as Unity/MCP evidence. The gate is recorded
as `BLOCKED` or `DEFERRED`.

## Test Scope

Every `TASK.md` names its evidence scenarios, `L0` tests, directly affected
`L1` tests, explicitly unrun tests, and the rationale for the boundary. A
focused scenario is one named filter or one tightly coupled harness for the
same behavior, not a full repository suite. Attempt counts, correction rules,
review limits, and route reassessment are defined by the project workflow and
recorded through the v2 templates; this index does not duplicate them.

## Package Identity Authority

Tasks that change Package, payload, generation, pointer, instance, or release
identity must declare one canonical contract route and its language-specific
readers. Runtime scripts may validate or project that contract but may not
carry independent version or sequence literals. Package-boundary evidence must
verify the complete package/payload/pointer/generation/instance closure and
scan direct consumers for duplicated identity declarations.

Immutable generations are successor-only after freeze or external observation.
An identity mismatch found in an external consumer is a structural finding:
stop retries, preserve the failed generation and runtime evidence, and route a
single authority-refactor task before any further Unity or Package acceptance.

## Task Flow

```text
TASK -> RESULT -> (optional VERIFICATION) -> (optional DECISION)
  ^
  +-- CHECKPOINT is created only for an external interruption/block, handoff, or evidence contradiction

TASK/RESULT -> ROUTE-REASSESSMENT -> HUMAN DECISION
               (only when the structural escalation gate triggers)
```

`TASK` is frozen before implementation. `RESULT` reports Coder facts and does
not accept the task. A `RESULT` may contain a commit proposal, but it never
authorizes a commit. `VERIFICATION` is read-only targeted evidence when the
task's review mode requires it. `DECISION` records a human disposition when one
is needed. `ROUTE-REASSESSMENT` freezes repeated-blocker evidence and returns
the route to Planner/User before more patches, tests, or Verifier work.

## Completion Routing

Every terminal task handoff appends the following footer to the relevant task
record and the session's completion message:

```text
Current task:
Current status:
Next notification:
Next action:
Human decision or authorization required:
```

The footer identifies the next role/session and bounded action in order. It is
an explicit coordination record only and never grants delegation. Durable
session routing does not automatically dispatch, poll, wait, duplicate, or
interrupt another session. Under an already authorized `FAST_SUBAGENT` task,
Planner may perform the depth-one child lifecycle without busy polling or
duplicate dispatch. `WAITING_FOR_USER_DECISION` is used when no role should be
notified yet.

Default routing is Coder -> Planner for completed implementation, Planner ->
Verifier for review, and Verifier -> Planner/User for findings and disposition.
A session may record this route, but it must not bypass the routing owner or
turn the footer into an automatic cross-session dispatch.

## Task storage

Create a task directory only when a task is frozen:

```text
.ai/tasks/<version>/<task-id>/
  TASK.md
  RESULT.md            # Coder terminal result or blocking report
  VERIFICATION.md      # only for GUARDED/RELEASE or explicit request
  DECISION.md          # only when a human disposition is needed
  ROUTE-REASSESSMENT.md # only after the structural escalation gate triggers
  CHECKPOINT.md        # only for interruption/recovery
```

Use `.ai/tasks/shared/<task-id>/` for a task whose contract intentionally spans
product versions. The task ID is immutable and must not contain a session name.
Do not create empty optional files. Raw logs and generated output stay outside
the task documents.

## TASK.md Minimum Shape

Use the versioned recording templates instead of copying a historical task:

- `.ai/workflows/codedb-workflow-v2/TASK.template.md`
- `.ai/workflows/codedb-workflow-v2/OPERATION-CARD.template.md` (optional annex)
- `.ai/workflows/codedb-workflow-v2/RESULT.template.md`
- `.ai/workflows/codedb-workflow-v2/VERIFICATION.template.md`

The templates do not define authority. Their field meanings, default budgets,
continuation rules, and stop conditions come only from
`com.rice.ai-codedb/Documentation~/development-workflow.md`.

For operation cards, follow [Operation Card Generation](../com.rice.ai-codedb/Documentation~/workflow/operation-cards.md).
Generate from the current outcome and grant, not a historical attempt. Separate
user/contract boundaries from AI controls, and attempt-stop conditions from
actual user-decision triggers; a fresh development RunId adds no approval gate.

When the route-reassessment gate triggers, Coder stops the affected repair and
records the frozen identity and evidence. Planner creates
`ROUTE-REASSESSMENT.md`; the user chooses `CONTINUE_PATCH`, `REFACTOR`,
`REDESIGN`, `DEFER`, or `STOP`. Numeric thresholds are mandatory escalation
limits, not patch quotas. The authoritative triggers, counters, document shape,
and role boundaries are defined in the project workflow.

## Version control rules

- Repository-owned export copies belong under root `.artifacts/`; residual
  recovery copies belong under root `.backups/`. Both storage roots are ignored
  by Git, but are not disposable. Track concise provenance, consumer references,
  hashes, and retention decisions in existing task records instead of copying
  raw output or backup trees here. The normative destination, exception, and
  migration rules are in the workflow's "Repository-Local Development Artifacts
  And Backups" section; this index does not authorize a migration or cleanup.
- Concise task records are tracked.
- Checkpoints are tracked; raw logs and temporary command output are not.
- Do not store secrets, machine identities, or unnecessary absolute paths.
- Do not put generated Unity state, Provider state, or runtime files here.
- Do not overwrite an existing result, verification attempt, or decision.
- Code sessions must not auto-commit after implementation. A human must
  explicitly initiate the exact commit operation; push and publish require
  separate confirmation.
- Implementation commits must not silently include administrative task files.
- The logical session profile map is versioned; volatile thread bindings and live
  status stay outside frozen task identity and are not copied into task cards.
- Routine `git diff`, full history scans, and repeated status checks are not
  required. Use a targeted Git check only when the task's review mode or an
  explicitly requested commit requires it.

The default budget profile and validation boundaries come from the project
workflow. A task records only its profile and any explicitly authorized
override.



