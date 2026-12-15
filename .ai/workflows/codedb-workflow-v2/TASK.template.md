# Task: <task-id>

## Metadata

- Product:
- Mainline classification: MAINLINE_CODEDB | ISOLATED_EXTENSION | HISTORICAL_ONLY
- Version:
- Workflow: codedb-workflow-v2
- Workflow revision: 2.8
- Status: READY
- Planner:
- Coder:
- Verifier: optional
- Review mode: NORMAL | GUARDED | RELEASE
- Execution mode: FAST_SUBAGENT | DURABLE_SESSION
- Execution profile: v<version>.<role>.<level>
- Delegation authorization: NOT_AUTHORIZED | TASK_SPECIFIC | STANDING_WORKFLOW
- Session policy: SPAWN_BOUNDED | REUSE_ONLY | MANUAL_PROVISION
- Requirement source:

## Objective

- Single independently acceptable outcome:

## Scope

- In scope:
- Out of scope:
- Change allowlist:
- Read-only dependency closure: DIRECT_REFERENCES_ONLY | <exact paths>
- Protected state:
- Snapshot binding: optional; required for GUARDED/RELEASE handoff
- Identity authority route: NOT_APPLICABLE | <canonical contract and language loaders>
- Generation transition: NONE | <predecessor protected, successor identity>
- Identity closure: <package/payload/pointer/generation/instance fields>

## Execution Envelope

- Mode: CONTINUOUS_WITHIN_SCOPE
- Approved stages and user grant: <stages, attributable approval and exclusions>
- Authorization unit: ONE_ENGINEERING_OUTCOME (include necessary local build,
  focused checks, repair and bounded reruns; do not add per-step approvals)
- Isolated local development verification: <included checks, owned targets,
  cumulative resources and cleanup; real process creation alone adds no gate>
- Real service experiment / formal acceptance: NONE | <actual grant, class,
  exact targets, operations, cumulative caps and cleanup ownership>
- Development rerun policy: PRESERVE_FAILURE_FRESH_RUN_WITHIN_BUDGET |
  <user-approved semantic/side-effect exception and rationale>
- Owned local helper/fixture checks: <AI-selected necessary checks, isolation,
  cumulative budget and cleanup; local process creation alone adds no approval>
- Additional restrictions: NONE | <USER_BOUNDARY / CONTRACT_GATE / AI_CONTROL;
  actual decision/contract or AI rationale, budget unit, scope and expiry;
  overall card approval alone does not convert incidental AI controls to hard limits>
- Detailed operation card: OPTIONAL | <annex using OPERATION-CARD.template.md;
  same grant, no extra approval stage; see workflow/operation-cards.md>
- Delivery authorization: NONE | <explicit actions, targets, prerequisites and stop conditions>
- Coder actions:
- Evidence scenarios:
- L0 tests:
- Affected L1 tests:
- Explicitly not run:
- Test rationale:
- Path provenance gate: NOT_APPLICABLE | <runtime path sources and pre-freeze focused check>
- Package identity gate:
- Package release closure gate:
- Canonical generator/closure validator:
- Commit-derived artifact and extracted-package paths:
- Cross-hash assertions:
- Unity/external acceptance ordering:
- Direct identity consumers:
- Forbidden duplicated literals:
- Mechanical corrections per scenario: 2
- Corrected semantic attempts per local evidence scenario: 2
- Independent product causes before reassessment: 2
- Active time budget: STANDARD_30M | DEEP_60M | <explicit exception>
- Output budget: V2_DEFAULT | <explicit exception>
- Broad search/full diff/full regression: FORBIDDEN | <exact exception>
- EditMode authorization: NOT_REQUESTED | <exact human-authorized envelope>
- Side-effect authorization: NONE | <exact external/persistent action>
- Attempt-stop conditions and bounded cleanup:
- Autonomous correction / justified reruns within remaining envelope:
- Work-package reassessment conditions:
- User-decision triggers and actual authority source:
- Mode-promotion triggers: DEFAULT_V2_1 | <narrower explicit triggers>
- Structural escalation guard: repairs <count>/2; independent causes <count>/2;
  diagnostic-only checkpoints <count>/3; immediate structural triggers apply
- Model escalation: NONE | REQUEST_ONLY | HUMAN_APPROVED

## Definition Of Done

- Expected result:
- Required evidence:
- Deferred risks:

## Handoff

- Current task:
- Current status:
- Next notification:
- Next action:
- Human decision or authorization required:

The task authorizes the complete envelope, not individual commands. Execution
mode changes transport and continuity only; it never widens scope or authority.
`MAINLINE_CODEDB` tasks may define CodeDB release gates. `ISOLATED_EXTENSION`
tasks must state that they cannot block or silently alter the mainline, and
`HISTORICAL_ONLY` tasks are read-only references that cannot be resumed.
Revision 2.8 outcome-authorization.md governs approval/continuation conflicts:
routine AI decisions and owned local development tests do not need a new grant;
formal acceptance and unlisted important external effects retain their gates.
Record actual user grants; the template itself grants no permission. Already
authorized stages continue without another start approval. Reviewers return
findings together to the parent without assigning repairs. Review-only findings
require User disposition; an existing implementation/FIX grant covers in-scope
findings and direct regression repair regardless of their discoverer. Source ACCEPT does not grant
delivery or unlisted real operations. Included owned local development checks
remain autonomous. A concrete group of delivery actions needs
explicit authorization for the named actions and targets.
`FAST_SUBAGENT` is depth one and single writer: Coder must stop before a
Verifier child starts, and neither child may delegate recursively. A
task-local zero-retry or first-failure stop is valid only for an explicitly
named semantic assertion or side effect with a human-approved risk rationale;
it never disables the workflow's mechanical-correction allowance.
