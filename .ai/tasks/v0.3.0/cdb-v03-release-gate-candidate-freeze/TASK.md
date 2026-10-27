# Task: cdb-v03-release-gate-candidate-freeze

## Metadata

- Product/version: UnityCodeDB v0.3; existing Package 0.3.0-preview.5.
- Workflow: codedb-workflow-v2, revision 2.7.
- Status at freeze: READY; date 2026-10-27 (Asia/Shanghai).
- Planner/Coder: current session; Verifier: none for this inventory.
- Review mode: NORMAL for documentary reconciliation, not RELEASE acceptance.
- Execution mode: DURABLE_SESSION; session policy: REUSE_ONLY.
- Execution profile: current session retained; no model override or delegation.
- Delegation authorization: NOT_AUTHORIZED for this task.
- Requirement source: `com.rice.ai-codedb/Documentation~/v0.3.0-roadmap.md`,
  especially Runtime Release Gates and Discover Read Release Gates; existing
  basic-flow preview alignment is context, not a waiver of those gates.

## Objective

Freeze one existing attributable candidate and produce a release-gate matrix
distinguishing exact-candidate, unchanged-component, earlier-candidate,
missing and deferred evidence. This is a planning result, not release approval.

## Scope

- In scope: current dedicated worktree and primary-checkout Git boundaries;
  existing candidate/source/export identities; directly referenced acceptance
  records; preview versus full-v0.3 obligations; smallest next evidence step.
- Change allowlist: this task directory only (TASK.md, RESULT.md and sanitized
  candidate manifest). Generated inspection output, if needed, goes under this
  worktree's `.artifacts/tests/cdb-v03-release-gate-candidate-freeze/`.
- Read-only dependency closure: roadmap/workflow; task results and their named
  export receipts; committed Package, worktree Package and exact existing ZIP.
- Protected: all source, immutable generations, primary dirty/untracked state,
  other worktrees, Test6 references/runtime/leases/logs and earlier receipts.
- Snapshot binding: dedicated checkout HEAD
  `4d2f60a583fe4c8d0046335e5c25f81ea3002306`; export source
  `5218091daee807a0000866987c553c2a898b8792`.
- Identity authority: existing payload manifest and host-current selected
  generation, read as evidence only; generation transition NONE.

## Execution Envelope

- Mode: CONTINUOUS_WITHIN_SCOPE.
- User grant: "进入 v0.3 发布门盘点与候选冻结"; document the agreed shutdown
  deferral (wait for natural recurrence, no new reproduction).
- Actions: read named records; compare Git trees/file hashes and existing ZIP
  membership/bytes; author the inventory and candidate manifest.
- L0 / affected L1: NOT_RUN; no implementation changes. Byte inspection is
  inventory evidence, not a rerun of production admission or runtime tests.
- Path provenance gate: NOT_APPLICABLE; Package text is unchanged.
- Package release closure: reuse attributable existing export admission/closure
  receipts; recheck their binding to the selected source and existing artifact.
- Explicitly not run: Unity/EditMode, Install/Uninstall/Repair/Restart, CodeDB
  RPC/IPC, process/lease inspection or control, acceptance replay, export,
  cleanup, commit/staging, merge/cherry-pick, push/tag/release, board update.
- Delivery authorization: NONE. Side effects: task-owned records only.
- Mechanical corrections: 2; semantic repair attempts: 0 (no product repair).
- Active budget: STANDARD_30M; output budget V2_DEFAULT.
- Broad search/full diff/full regression: FORBIDDEN; bounded task inventories
  and changed-path lists used only to assess evidence reuse.
- Stop: candidate bytes contradict the frozen export; protected state needs
  mutation; a release scope/risk decision is needed. Record the gap; do not fix.
- Escalation: structural triggers in workflow; no automatic agents or new chats.

## Definition Of Done

Record the selected source/tree/artifact/hash identities, evidence per runtime
and Discover Read gate, open/deferred issues and minimal remaining preview
steps. Missing evidence is not implementation failure. No historical PASS is
silently transferred across Package or instance boundaries; no release gate
is waived and no public-release readiness is claimed.

## Handoff

- Current task: cdb-v03-release-gate-candidate-freeze.
- Current status: READY at task freeze; terminal outcome belongs to RESULT.md.
- Next notification: user in this chat.
- Next action: complete read-only inventory and documentary freeze.
- Human decision or authorization required: no for this envelope; yes for later
  operational acceptance, publication or scope/risk disposition.
