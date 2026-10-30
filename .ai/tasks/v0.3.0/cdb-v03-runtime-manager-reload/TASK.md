# Task: cdb-v03-runtime-manager-reload

- Product: UnityCodeDB v0.3; candidate `5218091 / preview.5 / poc.46`.
- Workflow: codedb-workflow-v2 revision 2.7; review mode NORMAL for tooling and
  bounded consumer evidence, not independent RELEASE approval.
- Status: DOING / TOOL_PREPARATION; date 2026-10-27.
- Planner/Coder: current session; execution mode DURABLE_SESSION; REUSE_ONLY;
  current model retained; delegation NOT_AUTHORIZED; no separate Verifier.
- Requirement source: roadmap Runtime Release Gates R1/R2; predecessor
  `../cdb-v03-release-gate-candidate-freeze/NEXT-RUNTIME-GATE-PLAN.md`.
- Explicit grant: user approved preparing collection tools followed by human
  Unity operation. Initial close, process-local diagnostics launch, Manager
  interaction, Enter/Exit Play once are included; no agent Unity launch.

## Scope and protection

Implement task-local bounded collectors and manual launcher instructions, then
consume one human run. Write allowlist: this directory; generated synthetic and
real receipts under `.artifacts/tests/cdb-v03-runtime-manager-reload/` only.
Read-only closure: named current candidate files/contracts; named Test6 static
configuration; during human acceptance, named pointer/instance, derived
Supervisor state/event file and selected Coordinator state, dedicated Editor log.
Protect source, immutable payload, project configuration/probe/meta, other logs,
runtime documents, leases, processes, existing artifacts and primary dirty state.

Canonical identity authority is the frozen candidate payload manifest. Reuse
production `getSupervisorRuntimePath` as a pure path function from the exact
Supervisor source; do not create a second runtime layout authority. No import
of executable supervisor entry points, production commands, Provider or IPC.
Document source hashes and record byte-derived binding separately from runtime
authentication. No generation transition or Package changes.

## Envelope and checks

- CONTINUOUS_WITHIN_SCOPE; STANDARD_30M; V2_DEFAULT output budget.
- L0: Node/PowerShell parse plus synthetic collector CLI scenario covering real
  emitted runtime-shaped records, positive counters/reload, missing counters,
  owner change, event truncation, no reload, secret exclusion and source file
  preservation. Fixtures are task-owned; no real runtime is used to test code.
- Affected L1: exact frozen Package path function + contract route and named
  delivered static bindings; human consumer scenario is separate below.
- Two mechanical and two semantic corrections per scenario; structural
  escalation per workflow. No product repair in this task.
- Not run: full regression/EditMode, Install/Uninstall/MCP/IPC, freshness,
  shutdown reproduction, crash/takeover, process scans/control, Package export,
  cleanup, Git staging/commit/push/tag, board or Release.
- Broad audit/search: forbidden beyond direct collector dependencies.
- Stop on runtime identity conflict, malformed or oversized source, unrelated
  path, incomplete capture, user-side anomaly or approved wait exhaustion. Keep
  first receipts, no live reattempt/extension/repair. Mechanical preparation
  corrections before runtime do not consume human acceptance.

## Human Unity acceptance

Project: existing `<test-projects>/CodedbTest_6`; compatibility LINE 2022.3,
recently reported 2022.3.62f3. User chooses Editor executable; agent never
searches for or starts it. User confirms closed before running manual launcher.
Launcher sets child-only CODEDB_EDITOR_DIAGNOSTICS=1 and dedicated -logFile.
It does not set machine/user environment, select a scene, or alter settings.
One launch, startup wait at most 120s; baseline read after human Ready report.
Manager open/enable, repaint/tab/cache activity then close Manager; Enter Play
once (120s max), Exit Play once (120s max), return Edit/Ready; terminal capture.
Scene total approximately 8min. Keep Editor open at end; no automatic process
cleanup. Human owns later normal closure. Initial close is not a hang test;
on natural stall, stop and preserve existing diagnostics without killing.

Technical capture: two snapshots only, at baseline/final; bounded fixed-interval
logs/events, no polling, raw state dumps or arbitrary free text. Record file read
times and pointer stability; snapshots are not atomic. Never infer authenticated
process continuity from PID equality. Counters/reload/observed identity continuity
and formal evidence limits receive separate verdicts. Missing evidence remains
INCONCLUSIVE, observed conflict FAIL; a tool failure cannot be fixed by adding RPC.

## Done and handoff

Preparation DONE when tools are syntax-checked, meaningful synthetic tests pass,
static candidate bindings verified, one fresh run directory and a human checklist
are ready. Runtime result remains NOT_RUN until human performs actions.
No source acceptance/public release is implied by a tooling PASS.

Current task: cdb-v03-runtime-manager-reload.
Current status: TOOL_PREPARATION.
Next notification: user in current chat.
Next action: finish tools before requesting human Editor choice/open/close.
Human decision or authorization required: no repeated approval within this grant;
human current-state confirmation and Editor route are required for launch.
