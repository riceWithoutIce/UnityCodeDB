# Task: cdb-v03-integration-control-convergence

## Metadata

- Product: UnityCodeDB; Version: v0.3.0.
- Workflow: codedb-workflow-v2 revision 2.7.
- Status: SOURCE_ISOLATED_REVIEW_PASS (2026-10-28; F01 closed, live gates unrun).
- Planner: current main session; Coder: current main session when entering implementation.
- Review mode: GUARDED; Execution mode: DURABLE_SESSION.
- Delegation authorization: one instance_context_coder for explicit instance context
  and direct regression; one read-only integration_control_verifier authorized.
  Original F01 and immediate regression only for repair re-review.
- Requirement source: user-approved control-flow design, following repeated normal-path
  install/handoff/reopen problems; roadmap runtime responsibility and reinstall contract.
- Base: aa427186371348aba2f91f2e8b320006557c4afe, codex/install-quarantine-admission.
- Checkout: G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission.

## Objective

One backend authority determines integration classification and allowed plans;
management remains reachable without a runnable selected instance, while mutation
continues through existing authenticated admission and transactions. Bridge and
Manager consume bound observations instead of choosing independent recovery routes.
Explicit candidate/runtime context prevents wrong-directory publication.

## Scope

- Semantic interface and branch disposition: INTERFACES.md and the accepted design
  at ../cdb-v03-f1-publication-instance-root/CONTROL-FLOW-DESIGN-DRAFT.md.
- Planned changes: existing Package management, PS classification/admission/engine,
  Node Supervisor management/runtime context, C# Actions/Bridge/Lifecycle/status,
  canonical generation context/worker consumers, and directly affected tests/docs.
- Relevant paths: Editor/AICodedbActions.cs, AICodedbHostPayloadMaterializer.cs,
  AICodedbSupervisorBridge.cs, AICodedbEditorLifecycle.cs, AICodedbProjectIntegrationState.cs,
  AICodedbStatusSnapshot.cs, AICodedbManagerWindow.cs and directly referenced status/
  command readers; Tools~/codedb-project-supervisor.mjs, codedb-instance-engine.ps1,
  materialize-codedb-host-payload.ps1 and their existing canonical context sources.
- New internal contract/readers may be introduced only for the interfaces here;
  no duplicate transaction writer, generic permission framework or new daemon tier.
- Existing immutable generation files, including poc.50 and poc.51, are protected.
  Canonical source changes may later produce one successor with existing generators;
  successor identity is resolved from the canonical source when code is stable,
  never by editing old generation files or inventing hashes.
- Protected: all real consumer projects, registrations, legacy runtime/evidence,
  existing untracked task records, global configuration and external processes.
- Out of scope: automatic cross-version upgrade; exit-hang/Play latency redesign;
  Provider freshness; MCP response identity enhancement; unrelated Discover Read.

## Execution Envelope

- Current user approval accepts the design direction and its scope freeze. This
  task records the implementation boundary; no product execution has happened in
  the scope-freeze phase. Latest user instruction remains the authority for start.
- Delivery authorization: NONE for a successor. Prior poc.51 delivery grant is not
  a grant to replace Test7 again or execute a new real lifecycle operation.
- Internal sequence: authoritative observation/plan -> management/runtime split ->
  migrate callers -> explicit execution context -> state projection -> retire
  replaced branches -> focused public-entry regression -> stable snapshot review.
- Evidence: classify/plan fixtures plus actual isolated public management dispatch
  and existing transaction path; no extracted-function-only substitute for flow.
- L0: changed JS/PS/C# syntax, exact schema producer/consumer closure, branch/reference
  checks, path provenance, canonical Package identity/byte closure when generated.
- Affected L1: matrix in INTERFACES.md, existing Supervisor/retained-entry/adapter
  tests and directly affected activation/Manager fixtures. No full repository run.
- Isolation: repo-local manifest-bound roots and TEMP/TMP; declared Node/PS/native
  inputs; synthetic Provider explicitly CONTRACT_ISOLATED; no machine install,
  network dependency or implicit fallback. Each integration scenario <=180s;
  authenticate and stop only its own owned daemon, preserve failure receipts.
- Workflow corrections: mechanical 2, same-cause semantic attempts 2, independent
  causes 2 before reassessment. No unchanged-environment replay.
- EditMode/Unity/real MCP: NOT_REQUESTED in this task's prepared source envelope.
- Commit/push/export/delivery/cleanup/Release and external board updates excluded.
- Stop for conflicting authority, missing environment closure, external writes,
  new capability/technology adoption, weakened ownership, automatic-upgrade scope
  expansion, or another independent root cause beyond the declared flow.
- Independent review only against a stable snapshot and only with appropriate
  delegation authorization; no child agent started by this preparation.

## Definition Of Done

- All public integration intents converge on one backend policy and transaction
  admission; differing transports cannot implement independent policies.
- Modern runtime tasks have explicit attributable context, no legacy output fallback.
- Backend terminal, activation commit, handoff, runtime and cleanup facts stay separate.
- UI accurately explains migration-required and pending/unknown states.
- Replaced C# and backend decision branches removed from production call chains;
  preserved historical readers are explicitly inventoried.
- Public-entry focused scenarios pass with named evidence level, stable source
  snapshot and completed review; no source/fixture PASS promoted to real acceptance.
- F1 retains its own real offline A-to-B gate; current readiness does not close it.

## Handoff

### F01 repair envelope (2026-10-28)

- Finding: direct Manager generation-script calls omit the explicit binding now
  required by modern script consumers, blocking normal Ready-project actions.
- Repair: shared ProcessRunner attaches authenticated activated instance context
  before direct/durable transport and before argument hashing. Keep strict backend
  revalidation; no environment/legacy fallback, canonical payload or generation change.
- L0 tests: static Editor/test compilation, producer negative admission and original
  argv preservation, ordering of binding before durable argument hash.
- Affected L1 tests: actual compiled C# argument producer -> PS/JS binding readers;
  actual adapter builder/probe using produced argv in a bounded isolated fixture.
- Explicitly not run: Unity/EditMode, real Provider/MCP, original passing batches,
  durable Manager live interaction, consumer delivery/export/commit.
- Test rationale: verify the cross-language interface that F01 proved disconnected,
  with stale/missing epoch rejection and foreign/legacy output sentinels preserved.

- Current status: original independent review found only F01; user authorized repair.
  Repair and focused evidence are in F01-REPAIR-RESULT.md and F01-SOURCE-SNAPSHOT.json.
- Targeted re-review PASS: F01-REREVIEW.md; original blocker closed at source/isolated
  evidence level. Current audit stopped. Original SOURCE-SNAPSHOT.json is preserved.
- Next boundary: separately authorized handoff/real acceptance, retaining existing
  F1 and Manager/durable live evidence gaps. No automatic commit/export/delivery.
- Next risk boundary: real Unity/MCP, successor commit/export/delivery each requires
  applicable explicit authorization; no per-command approval within an authorized phase.
