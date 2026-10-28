# Task: cdb-v03-bound-observation-cache

## Metadata

- Product: UnityCodeDB; Version: v0.3.0.
- Workflow: codedb-workflow-v2 revision 2.7.
- Status: COMPLETE / SOURCE_ISOLATED_TARGETED_REVIEW_PASS, 2026-10-28. F01/F02/F03 closed; original evidence/reviews preserved. No live acceptance or release claim.
- Planner: parent session; Coder: one bounded child; Verifier: later read-only child.
- Review mode: GUARDED.
- Execution mode: FAST_SUBAGENT; Session policy: SPAWN_BOUNDED.
- Execution profile: v0.3.coder.deep, then v0.3.verifier.deep. Current user model override supersedes the historical catalog: inherit main model/reasoning; user confirmed gpt-6.1-sol / Max in UI. Record inherited configuration honestly, not independently tool-attested settings.
- Delegation authorization: TASK_SPECIFIC plus user's transferred default child workflow.
- Requirement source: Test8 observation handoff, parent read-only source analysis, concrete proposed observation/cache slice, user approval "同意授权开始".

## Objective

One authenticated integration observation carries its exact runtime evidence through Node/PS/C#/lifecycle cache to Manager. Fresh evidence advances Starting to Ready through backend classification; independent cache revisions cannot mix observations or let historical action presentation overwrite current product status.

## Scope

- Checkout: G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission; branch codex/install-quarantine-admission; base 9f76fd1ea56d22025f7720ba7af9f3ceba77332c. Use this checkout explicitly; no new worktree.
- Implementation is the already aligned contract closure, not a new integration authority or architecture selection. Backend remains product classifier and plan authority; C# validates and projects accepted observations.
- Change allowlist under com.rice.ai-codedb: Tools~/codedb-project-supervisor.mjs; Tools~/codedb-integration-control.ps1; Editor/AICodedbIntegrationObservation.cs; Editor/AICodedbSupervisorBridge.cs; Editor/AICodedbEditorLifecycle.cs; Editor/AICodedbManagerWindow.cs; Editor/AICodedbStatusSnapshot.cs; Editor/AICodedbActivityPanel.cs; directly necessary Editor/AICodedbHostPayloadMaterializer.cs, Editor/AICodedbCommandResult.cs and existing product/observation-boundary types when these transport the same response, with necessity recorded before editing.
- Tests: directly affected observation/bridge/cache/Manager test files under Tests/Editor; a focused assembled-path harness under Tests~ or this task directory; its required new Unity .meta files only. Do not alter unrelated tests or test-project configuration.
- Task-owned outputs: RESULT.md, SOURCE-SNAPSHOT.json, bounded fixture scripts and input/receipt manifests. Planner owns TASK.md; Verifier owns VERIFICATION.md only.
- Contract documentation: a task-local INTERFACES.md describing the changed serialized contract and producer/consumer closure; do not rewrite historical frozen task records.
- Read-only dependency closure: DIRECT_REFERENCES_ONLY, existing compiler/harness inputs and workflow modules; prior integration-control TASK/INTERFACES/RESULT, F01 results, TEST8-READY-UNCONFIRMED-OBSERVATION and delivery records.
- Protected: all existing untracked/history/evidence (29 untracked files at admission), immutable Payload~/Generations, all real consumer projects including Test7/Test8, registrations, global configuration, external processes and .git state. No reset, clean, deletion, staging or commit.
- Out of scope: lease lifetime/root-cause repair or new lease diagnostics, Test7 migration, exit/Play redesign, independent full audit, new technologies/dependencies, automatic install/repair/retry, freshness extension, forced Ready, successor generation/export/delivery/release.
- Identity route: existing Package/runtime/control contracts and their current loaders. No duplicated versions, hashes, instance or epoch literals in production.
- Generation transition: NONE in this source slice; never edit immutable generations or regenerate Package identity to hide closure drift. Report any canonical manifest/byte-closure consequence as a deferred packaging gate.
- Snapshot: hash all changed implementation/tests and required evidence inputs after Coder stops; preserve original baseline and failures.

## Execution Envelope

- Mode: CONTINUOUS_WITHIN_SCOPE.
- Approved stages: scoped diagnosis, implementation, L0 and affected L1, stable Coder return, Planner snapshot admission, one read-only Verifier, consolidated findings to user. No additional start approval inside this envelope.
- Delivery authorization: NONE. EditMode: NOT_REQUESTED; Editor compatibility NONE.
- Bound observation design: preserve project/target/selection/activation identity; retain integration producer epoch/revision/time and exact runtime observation id/revision/owner epoch/time. Capture one immutable runtime input for backend classification and return that same input, not a later independent status. Reject mismatched/stale/foreign/reordered evidence at the proper producer boundary. Revision ordering is scoped to its producer epoch, not global across process starts.
- Cache: publish one accepted product/evidence tuple atomically. Later runtime evidence must explicitly enter the backend observation path before it can advance product; replacing snapshot alone cannot re-age/rebind a product. Avoid command-result to CachedSnapshot joins.
- Manager: use the accepted lifecycle observation for post-command and periodic current status; preserve action history, terminal/effects, admission and cleanup independently. Do not let Completed Warning override accepted current product. No relaxation of strict Ready evidence gates.
- L0: changed JS syntax, PS AST, strict serialized producer/reader closure and directly affected Editor/test static compilation using existing manifest-bound references/compiler. No Unity/NUnit claim from compile alone.
- Affected L1: one focused assembled production-path scenario using actual Node response dispatch, PS backend classifier, actual compiled C# readers/cache/Manager projection where feasible under the existing isolated environment. Cover post-Install observation (synthetic committed integration, no actual Install), Starting -> Ready, expiry then fresh evidence, interleaved/old/foreign epoch evidence refusal, missing runtime NOT_EVALUATED management reads, retained action history, independent cleanup/admission. Must expose the original disconnected path; isolated producer/consumer-only tests do not satisfy this gate. Disclose synthetic clock, provider and Unity boundaries.
- Explicitly not run: previous unchanged passing batches; full suites; real Unity/UI/MCP/Provider; real Install/Uninstall/Repair; Test7/Test8 reads/writes or retries; process scans/control; commit/export/delivery/tag/push/Release/board sync.
- Test rationale: Test8 revealed assembled-path evidence loss and competing publication; verify that exact chain and nearest presentation regressions, not neighboring modules generally.
- Isolation: repo-local .artifacts roots, declared TEMP/TMP, manifest-bound existing Node/PS/compiler/references; no download/network/machine install or unreviewed fallback. Resolve paths before writer starts. Each integration scenario <=180 seconds. Only declared child fixture processes may run and stop with authenticated ownership; no external process control.
- Mechanical corrections per scenario: 2; corrected semantic attempts per local scenario: 2; independent causes before reassessment: 2. Preserve failing receipts; no unchanged replay.
- Active time: DEEP_60M Coder, 30M Verifier; output V2_DEFAULT.
- Broad repository search/full diff/full regression: FORBIDDEN. Changed-path diff and named direct consumers permitted.
- Side effects: source/task-local edits and declared isolated fixtures only.
- Stop/escalate: required new architecture/authority, generation change, protected paths, unknown inputs, exhausted correction budget, additional independent cause, human/live acceptance requirement, or inability to establish assembled-path evidence with existing closure. Return partial/blocker without speculative broad repair.
- Mode promotion: DEFAULT_V2_1; no recursive delegation or silent durable session creation.
- Structural guard starts: repairs 0/2; independent causes 0/2; diagnostic-only checkpoints 0/3. Model escalation NONE; no silent downgrade.

## Definition Of Done

- Same-observation evidence closure from backend response to cache/display, fresh accepted evidence converges product, and historical actions cannot overwrite current product.
- Changed-path L0 and meaningful assembled affected L1 have attributable receipts; missing evidence is stated, never replaced by a source assertion.
- Stable source snapshot, Coder stopped, bounded Verifier result; findings returned once to user for disposition, no automatic reviewer-requested repair.
- Deferred: lease-loss root cause, real Test8/Unity acceptance, F1, Test7 migration, successor packaging identity/byte closure and release gates.

## Handoff

- Current task: this bounded source repair.
- Current status: authorized targeted FIX complete. Final F02-PUBLICATION-CHECK-SNAPSHOT.json file/evidence/history hashes admitted; F02-PUBLICATION-REREVIEW.md closes F01/F02/F03 with no remaining in-scope finding. Coder and Verifier stopped.
- Next notification: consolidated source/isolated result to user.
- Next action: stop this task's repair/review. Preserve implementation dirty state, original failure evidence and the review correction. The interim null/null guard blocker was erroneous and withdrawn; its direct check retained production unchanged.
- Human decision required: source disposition and a separate next-gate authorization. Real Unity/consumer/lease/packaging/delivery/commit/release remain outside this completion.

## Targeted repair amendment (2026-10-28)

- User grant: "同意 修复" approves F02/F03 repair and F01 isolated assembled evidence, followed by review limited to those findings and their nearest regressions. No new start approval needed between these stages.
- Reference baseline: SOURCE-SNAPSHOT.json (ten initial source/test hashes) and VERIFICATION.md (original F01-F03); preserve both verbatim. Before edits admit this baseline and current dirty/untracked state. Do not rewrite the historical RESULT.md.
- F02: accept newer authoritative missing-prerequisite/configuration/management classifications even when their runtime evidence is absent, without discarding the last accepted runtime high-water cursor or refreshing readiness. Keep current presentation and observation-ordering state separate.
- F03: retain accepted integration and runtime ordering cursors independently of terminal presentation. The concrete sequence terminal revision 5 -> Starting revision 10 (terminal retained) -> old Ready revision 8 must reject old Ready before terminal clearing. A genuinely newer valid observation must still advance state according to the existing terminal rules.
- F01: build one bounded isolated assembled path using actual Node ObserveIntegration dispatch -> actual PS backend classifier -> actual compiled C# strict reader, cache/publication transition and Manager presentation consumer. Synthetic lower installation/provider/Unity host facts must be declared. An echo materializer, disconnected C# compile, copied production method body or assertions replacing actual consumers do not close this gate. Use existing installed runtimes/compiler/reference manifests, no Unity start or dependency download. If necessary, factor directly relevant cache ordering/projection into an internal pure type used by the production callers; this is bounded testability refactoring within the existing product authority, not a new classifier or test-only bypass. Declare any added direct type and reason in repair result.
- Evidence scenarios remain bounded to original DoD plus exact F02/F03 sequences: post-install Starting -> Ready; expiry then fresh evidence; runtime/producer/foreign epoch and out-of-order refusal; management result with missing runtime; terminal preservation; Completed action history; cleanup/admission separation. Use controlled time inputs only where already supported or explicitly recorded as synthetic; do not alter freshness/retry values or weaken readiness.
- Initial failed fixtures and latest passing receipts must be retained and clearly attributed; a fresh correction allowance applies to these targeted repair scenarios (mechanical 2, semantic 2, independent causes 2). No unchanged replay or broad-suite regression.
- Coder outputs: F01-F03-REPAIR-RESULT.md, F01-F03-REPAIR-SNAPSHOT.json, necessary task-local assembled harness/input manifests; append targeted interface clarification only if needed. Include invocation, all effective environment inputs, execution/hash closure, actual consumers exercised, unrun real-environment boundaries and model/reasoning provenance. No mutation of protected history.
- Coder active time DEEP_60M. Stop at complete stable result or actual evidence/authority blocker, with an honest partial result. Parent does not write implementation during this phase.
- Verifier owns only F01-F03-REREVIEW.md; read-only implementation/tests, original findings and immediate regressions only, no new full audit or unchanged Coder reruns. Admit new hashes and declared assembled evidence. Stop when original blocker closes, agreed evidence passes and deferred boundaries are explicit; return any remaining findings once to user.
