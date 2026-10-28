# Task: cdb-v03-f1-publication-instance-root

## Metadata

- Product: UnityCodeDB
- Version: v0.3.0
- Workflow: codedb-workflow-v2
- Status: COMPLETE
- Review mode: GUARDED
- Execution mode: DURABLE_SESSION (same session; no Coder delegation)
- Requirement source: Test7 real F1 reopen failure and retained diagnostic record

## Objective

Repair the normal Supervisor to Coordinator startup boundary so the selected
instance root is inherited by the Coordinator and its adapter worker. Prevent
adapter publication from falling back to the legacy public runtime while the
Coordinator validates the selected instance snapshot.

## Scope

- In scope: `Tools~/codedb-project-supervisor.mjs`, the directly affected
  Supervisor contract fixture, adapter integration harness, and the
  canonical successor metadata/generation (`poc.51`).
- Out of scope: Unity, real Provider, MCP, Install/Uninstall, consumer delivery,
  external process control/cleanup, commit, export, push, and release publication.
- Protected state: all `poc.50` and earlier generation bytes and retained Test7
  failure evidence.

## Evidence

User grant: "好的 请你进行修复" on 2026-10-28 authorizes the already described
source repair, successor creation and focused regression. No consumer action is
included. The initial minimal edit preceded this record; this card documents that
ordering rather than claiming a pre-edit freeze.

Affected L1 extends the existing Supervisor contract fixture and adapter harness.
The contract fixture has zero starts. Two additional scenarios execute original
ensureCoordinator/runChild -> real Coordinator start/native daemon -> PS worker/
builder from a controlled selected context. The parent environment either lacks
the instance variable or contains a foreign instance. Assert a fresh B snapshot
only in the selected instance; foreign and legacy sentinel trees stay unchanged.
Use existing synthetic Provider/Editor demand only; no Unity, real Provider or
consumer access. Child-local TEMP/TMP and Node/PS/native input hashes are recorded.
Each scenario <=30 seconds, stop at first unexpected failure; at most two
same-cause corrected attempts with fresh output. Authenticated IPC stops only the
scenario-owned daemon. Preserve all original receipts; no new broad regression.
The product snapshot already reviewed remains unchanged while this coverage is
added. Record final test evidence without relabeling CONTRACT_ISOLATED as real.

- `node --check` passed for the changed Supervisor/test and selected poc.51
  Coordinator/worker projections.
- S42 readiness contract fixture passed 7 groups with
  `RICE_CODEDB_INSTANCE_ROOT` asserted on the normal Coordinator launch.
- Package path provenance passed.
- Canonical package closure generated and admitted successor `poc.51`.
- `poc.50` generation manifest SHA-256 remained
  `fd1df641fe83a5ed559121a0a8e38b3ed6c9c417214f5a24254d12f0df330fab`.
- Final S42 receipt after the shared environment-builder assertion:
  `.artifacts/tests/s42-readiness/env-forwarding-fix-05/result.json`.
- Startup-boundary integration PASS: `supervisorAbsent` and `supervisorForeign`,
  each one build and B published only into selected instance; foreign/legacy
  sentinels unchanged; authenticated stop. Receipts in RESULT.md.

## Handoff

- Current status: source repair and focused evidence complete
- Next action: separately authorize exact commit/export, then deliver poc.51 to a
  clean consumer and run fresh real A→B acceptance
- Human decision required: none for this source-only repair; delivery remains
  separately gated
