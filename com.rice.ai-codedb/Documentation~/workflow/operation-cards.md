# Development Workflow v2.8 — Operation Card Generation

Status: active, 2026-11-06. This module implements the user's request to repair
operation cards and their generation rules. It supplements
[Outcome-Based Authorization](outcome-authorization.md); it creates neither a
second authorization system nor permission to start a new experiment.

## Generate From The Objective, Not A Historical Attempt

Use the current [operation card template](../../../.ai/workflows/codedb-workflow-v2/OPERATION-CARD.template.md)
only when commands, resource ownership or evidence ordering need a detailed
card. Otherwise TASK.md is sufficient. An operation card is an execution annex
to one engineering outcome, not a mandatory approval stage. Reference TASK.md
and the grant once; do not copy the entire workflow or a prior failed card.

Record the actual user request, included actions, exclusions, evidence class,
owned targets, protected state, cumulative resources and cleanup responsibility.
Distinguish isolated local development (including a real owned process) from
formal Unity/MCP, consumer or release acceptance. Process creation, a compiler,
a new RunId, a snapshot or a review finding alone does not require permission.
Neither the template nor this distinction authorizes an excluded Provider run.

## Classify Mainline Scope

Every new TASK or operation card declares one classification:

| Classification | Meaning | Mainline effect |
| --- | --- | --- |
| `MAINLINE_CODEDB` | Unity plugin, deterministic code index/query, Provider, IPC or lifecycle work | May define an active CodeDB gate within its grant |
| `ISOLATED_EXTENSION` | Optional capability such as semantic model/embedding work | Cannot become a mainline prerequisite, acceptance gate or user-side install requirement |
| `HISTORICAL_ONLY` | Executed or superseded record retained for traceability | Read-only; cannot be resumed as active instructions |

For the current v0.3 line, model files, decoder, embedding runtime, vector
caches and semantic qualification are `ISOLATED_EXTENSION` unless the user
explicitly creates a separate extension outcome. A new card must not inherit
their paths, budgets or completion conditions into `MAINLINE_CODEDB` work.

## Classify Each Additional Restriction

| Class | Required source and meaning | Who may change it |
| --- | --- | --- |
| USER_BOUNDARY | Actual user instruction or a specifically discussed and adopted risk/acceptance decision; identify the exact clause | User, only if the necessary next action crosses it |
| CONTRACT_GATE | Applicable product/acceptance contract and the claim it protects | Preserve the gate; proposed semantic changes return to the user |
| AI_CONTROL | AI's conservative execution choice, with reason, affected stage and expiry | AI may adjust within the authorized outcome and remaining cumulative envelope; record why |

Approval of an overall work package does not automatically turn every
incidental AI-authored number or "single run/no retry" phrase into a deliberate
user hard boundary. A hard-boundary record must identify the decision that
actually adopted that restriction and its risk/acceptance meaning. Do not infer
it solely from "the user approved my card". Conversely, an explicitly discussed
single-attempt acceptance limit remains binding, even if the AI proposed it.
If the decisive boundary genuinely cannot be recovered, ask once about that
specific ambiguity; do not silently remove it or repeat all previous questions.

Name the unit of every budget: per command, attempt, scenario or work package.
Account for attempts, elapsed time, calls and resources cumulatively. Fresh
directories and corrected plans do not reset counters. AI_CONTROL adjustments
do not extend user/contract limits or override workflow reassessment thresholds.
Every task-local restriction states its scope and expiry; carry it into a new
task only when its underlying risk still applies.

## Separate Stopping An Attempt From Escalating Authority

On an anomaly, stop the affected stimulus, preserve the first failure, then
perform the declared bounded cleanup using owned resources. Record what the
failure blocks. A development failure may return to diagnosis, in-scope repair
and justified fresh-run verification under the same grant. Use the existing
workflow correction allowances and remaining cumulative budget, not unlimited
retries. Stop unchanged same-cause retries without a new causal hypothesis.

"Stop this attempt" does not imply "ask before all further work". State these
separately: attempt-stop condition, cleanup, permitted correction/verification,
work-package reassessment and actual user-decision trigger. Do not relabel a
formal acceptance run to evade its first-anomaly/no-retry/call-count rules.

Ask only for decisive missing information, changed scope or commitments, a
crossed user/contract boundary, or important external effects outside the grant.
Before asking, cite the actual source, exact additional action, consequence
and recommendation. An AI_CONTROL alone is not such a source. Continue useful
independent work when the missing evidence does not affect its safety/validity.

## Evidence And Active-Card Migration

Keep one outcome card and append run results or reference fresh evidence roots.
Do not duplicate a whole preparation package merely to number a corrected run.
Bind each claim to the version/snapshot actually tested; workflow changes cannot
promote failed evidence, close R1/M1 or authorize consumer switching.

Keep executed/frozen cards, snapshots and raw results unchanged. Migrate active
instructions once: identify superseded mechanical clauses, actual grant,
remaining hard boundaries and expiry. If a necessary edit would change a pinned
input, preserve its original bytes and record the successor explicitly before
editing; never assert that the old snapshot still matches the changed file.

## Author Self-Check

Before handing off a generated card, check the following as part of writing it,
not as a new review/approval stage:

- The outcome and grant are traceable; included stages do not ask to start again.
- Development verification and formal acceptance are identified separately.
- Each extra limit has a source/class, unit, scope and expiry; no inherited
  AI_CONTROL is presented as a user requirement.
- Failure cleanup and scoped correction are executable within cumulative bounds;
  only genuine authority changes reach the user.
- Protected state, evidence claims, deferred gates and the completion condition
  are explicit; necessary checks passing ends the work.

For document-only changes, check affected links, template consistency and any
protected snapshots. Do not add runtime tests or mandatory independent audits.
