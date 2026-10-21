# Task: S39 project MCP working directory registration

## Metadata
- Product: UnityCodeDB; Version: v0.3
- Workflow: codedb-workflow-v2; revision: 2.6
- Status: COMPLETE (source and isolated validation only); Review mode: NORMAL
- Planner/Coder: current development session; Verifier: not requested
- Execution mode: DURABLE_SESSION; delegation: NOT_AUTHORIZED
- Requirement source: user approved dynamic project-derived cwd and explicitly
  required proportionate validation, without hardcoded machine paths.

## Objective and scope
- Generate a machine-local absolute cwd from the verified Unity project root.
- Use the same values for creation and repair; validate actual cwd/root equality
  rather than one literal representation. Update the draft and targeted tests.
- Preserve unrelated config, existing publication/backup/drift guards, original
  command/args/stdio/timeout and user-owned Unity/Codex startup.
- Base: 237c72d9980114b99887fb8e805658447dd8d4fd, isolated managed worktree.
- Protected: original checkout dirty state; external projects and Package;
  historical generations through poc.43 (exact Git bytes retained); global config.
- Allowlist: materializer registration functions; one pure registration helper;
  successor generation scripts/draft/metadata; necessary payload/host/status
  cross-hashes; focused tests; integration contract; this task's records.
- No full TOML parser, unrelated config audit, new background repair/reload,
  new dependency, runtime/query change, Unconfirmed work or historical cleanup.

## Execution envelope
- User grant: IMPLEMENT and focused source validation following agreed scope.
- Delivery authorization: GRANTED on 2026-10-21 after the prepared delivery
  plan was presented; user response: "同意 批准". Exact commit (no push),
  export verification and CodedbTest_1 Package-reference switch only.
- L0: test-codedb-mcp-cwd.ps1, production registration generator/planner and cwd
  contract under owned temporary roots; both supported PowerShell hosts.
- Affected L1: focused harness -Mode Flow, using the actual config publisher and
  successor validator/draft; package closure/admission
  for new generation and cross-hashes, not release acceptance.
- Test refinement before execution: the older aggregate -McpConfigOnly fixture
  hardcodes 46 total managed entries while the delivered manifest already has
  60. It is not expanded/repaired here. The new bounded Flow scenario exercises
  the same production planner/publisher and the immediate cwd consumers, without
  assembling unrelated Provider/watch lifecycle fixtures.
- Explicitly not run: full materializer suite, Unity/EditMode, real MCP/Provider,
  external Install/Reinstall, performance, upgrade and release acceptance.
- Rationale: changes affect serialized registration and its immediate consumers;
  owned fixtures replace machine dependencies, never real consumer state.
- Child processes: existing focused fixture roles only, no real server startup.
- Corrected semantic attempts per local scenario: 2; unchanged reruns forbidden.
- Unity complexity: Low; Editor requirement NONE; EditMode NOT_REQUESTED.
- Evidence class: CONTRACT_ISOLATED; native/static closure checks separate.
- Stop on external dependency/root/ownership conflict; preserve evidence.

## Definition of done
- New/old/stale-root registrations compute correct cwd and are idempotent;
  formatting-equivalent current paths accepted; wrong/missing cwd rejected.
- Spaces/Unicode and TOML escaping covered; unrelated config retained.
- One new generation; immutable predecessor bytes unchanged; static closure
  and declared focused checks pass or exact limitation recorded.
- Stable source diff/result returned; delivery and real-client acceptance remain
  separate user-owned gates. No new operational attempt authorized.

## Handoff
- Source/result: RESULT.md; raw source hashes in the local evidence manifest.
- New successor: poc.44; prior generations preserved as exact Git bytes.
- Source-phase delivery authorization was NONE; no commit, export, external
  project modification, Unity launch or real CodeDB/MCP call occurred then.
- Subsequent bounded delivery grant: DELIVERY-PLAN.md. Execution outcomes must
  be recorded separately; authorization alone is not evidence of delivery.
- The source validation gate is complete; delivery and real-client identity/query
  acceptance require their separately agreed human-owned sequence.
