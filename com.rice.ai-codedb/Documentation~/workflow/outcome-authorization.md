# Development Workflow v2.8 — Outcome-Based Authorization

Status: active. User-approved on 2026-11-06. This is a normative module of
`codedb-workflow-v2`, not a separate workflow. Its entry point is
[development-workflow.md](../development-workflow.md).

The 2026-11-06 AI-decision amendment below was subsequently approved by the
user. Apply it to active work without rewriting historical grants or results.

## One Grant Per Engineering Outcome

Interpret authorization by the agreed objective and execution envelope. One
implementation grant covers necessary design details, source implementation,
local compilation, focused tests, diagnosis, direct regression repair and
consolidated reporting. Do not request another start approval because a step
uses a new file, another language, a compiler, a task-scoped agent, or a new
evidence directory. Keep the objective, protected state, side-effect boundaries
and resource limits explicit; a task card records the grant and cannot create it.

Routine technical choices belong to the executing AI. Resolve uncertainty
through source, documentation and proportionate checks. User approval is needed
for missing decisive information, changed product/acceptance promises or
material architecture choices, an expanded work package, or important external
effects not already authorized. Commit, delivery/reference switching, push,
publication, installation, irreversible cleanup and control of unrelated
processes retain their existing exact-target authorization requirements.

Scope-only or read-only requests remain scope-only or read-only. Agreement with
this workflow does not itself initiate a build or a real experiment. When an
already presented concrete work package is approved, proceed through all its
included stages without repeating the question. A genuinely separate next
objective still needs its own scope; it is not authorized by a completed task.

## AI Decisions Within The Granted Outcome

The AI owns implementation details, tool and subagent choices, diagnosis,
in-scope defects and direct regressions, and proportionate verification.
Bounded, reversible local checks inside the agreed outcome do not need a
separate grant merely because they start a real local process. This includes
owned helper/fixture verification when the AI can specify isolation, protected
state, cumulative resources and cleanup before execution. Record those facts
once and proceed; do not manufacture command-level approval checkpoints.

Actual production services, existing user/consumer state, formal acceptance,
delivery/reference switching and ungranted important external effects retain
their boundaries. A local-process label is neither an automatic approval
trigger nor permission to operate an unrelated process. Follow explicit user
exclusions and user-approved hard limits even when a check appears harmless.

An AI-authored temporary limit or operation card is an execution control, not
an independent source of human approval requirements. If a routine correction
needs a changed temporary plan, assess and record the reason within the
outcome's remaining cumulative budget; do not reset it or ask solely because
the AI previously wrote "single run". Preserve the original attempt and
record. A user-imposed or explicitly approved hard cap cannot be extended by
this rule; ask only about that additional authority when it is necessary.

## Development Correction And Reruns

Mechanical command errors, fixture defects, ordinary build failures and direct
regressions may be corrected and rerun autonomously inside an authorized work
package. Preserve the failed evidence and use a fresh run directory; record
the reason, change, resource use and new result together. A new RunId is an
evidence identity, not a new approval boundary. Never overwrite an old run or
reset cumulative budgets/counters by renaming it.

Existing task/workflow attempt, active-time and resource limits remain in
force. Before implementation, use the normal bounded correction allowance
instead of inventing zero-retry rules for ordinary development. Repeated
same-cause failure without a new causal hypothesis stops that path for a
consolidated report; do not rerun unchanged work to obtain PASS. Structural
reassessment thresholds still trigger a route review, not an automatic quota
extension. Ask the user when that review requires a changed objective,
architecture, acceptance promise or ungranted effect.

## Development Evidence And Formal Acceptance

Local compilation, pure fake tests and owned isolated fixture tests may all be
included in one engineering work package. Declare any real local fixture
before execution: exact target role, owned roots, resource bounds and cleanup
ownership. Owning the temporary test process permits only the cleanup declared
for that process; it never permits discovery/termination by PID or name of
unrelated processes. Compilation, fake, fixture, real service and release
evidence remain separate even when executed under one grant.

Formal Unity/MCP, consumer and release acceptance retains its declared
first-anomaly, call-count, no-reconnect and no-retry limits. Do not relabel a
formal acceptance attempt as a development test to bypass them. A work package
may pre-authorize a bounded real experiment in one grant; do not ask again at
each step after its prerequisites pass. Without that explicit inclusion,
implementation permission does not authorize the real experiment.

## Evidence Failure Is Not A Global Development Blocker

Keep each failed run and its exact verdict. Identify what it prevents: a
specific evidence claim, a dependent operation, or safe continued execution.
An unconfirmed tool exit can prevent a complete build PASS without preventing
unrelated source work, fake tests or preparation. Continue independent work
whose safety and validity do not depend on the missing proof. If retained
processes can affect the next operation, stop that dependent path until the
ownership/safety prerequisite is resolved; do not merely ignore the failure.

Never promote an artifact or close a product gate through workflow wording.
VCTIP retention, R1, service quiescence, original-handle exit/close and Package
acceptance keep their existing evidence requirements. Passing a later run does
not rewrite an earlier failure.

## Review And Delegation

Follow the current user-level AGENTS.md for routine subagent selection; no
extra per-child permission is needed within the authorized scope. Retain
single-writer ownership, bounded review, stable snapshot admission and any
applicable delegation-depth rules. Do not auto-create a user-owned durable chat.

Independent reviewers remain read-only and return findings together to the
responsible parent; they do not assign repairs or interrupt developers. When
the user requested review only, report findings for user disposition. When
implementation or repair is already authorized, the responsible development
owner assesses and fixes in-scope findings and direct regressions without a
new approval round, regardless of whether a self-check or reviewer found them.
Escalate findings that change scope, product/acceptance promises, architecture
or ungranted important effects. Do not introduce mandatory independent reviews for
every small change; use the agreed NORMAL/GUARDED/RELEASE mode. Necessary checks
passing ends the work package; do not keep expanding review or regression scope.

## Active-Task Migration And Expiry

Apply this revision prospectively. Historical task cards, snapshots and raw
results retain their original bytes and meaning. For an active work package,
record one concise migration mapping identifying the old mechanical approval
clauses, their replacement, the actual user grant and retained risk boundaries.
Do not request separate approval for each obsolete clause.

Only mechanical stage approvals and development-only no-rerun restrictions
covered by that mapping are superseded. User-approved semantic acceptance
limits, protected state, live-call caps, ungranted stages and side effects
remain effective. Other historical tasks do not receive new run authority.
Task-local restrictions expire when their named stage/attempt ends unless the
record explicitly carries a still-relevant risk into the next work package.

Task records should state objective, included actions, exclusions, evidence,
resources, cleanup ownership and decision triggers once. Detailed operation
cards may specify commands and checks, but must not manufacture another human
approval round inside the already authorized envelope.
