# Task: cdb-v03-shutdown-diagnostics

- Product/version: UnityCodeDB v0.3; workflow codedb-workflow-v2 revision 2.7.
- Status: COMPLETE (source/focused evidence plus one normal consumer diagnostic observation; prior hang unresolved); Coder/Planner: current chat; review mode NORMAL.
- Execution: current isolated checkout; no delegation authorized.
- User grant: "同意 我们先增加日志" following the lightweight shutdown-log proposal.

## Objective and scope

Add always-available, project-local, session-bound bounded shutdown evidence.
Keep shutdown ownership, cancellation, IPC deadlines and product state unchanged.
Allowlist: new Editor shutdown-evidence recorder and meta; lifecycle and bridge
diagnostic call sites; focused recorder harness/tests; a short diagnostic guide;
this task's records and ignored `.artifacts/tests/shutdown-diagnostics/`.
Read closure: these files and their direct references. Preserve frozen poc.46
exports, delivered consumers, Payload~ generations, Tools~ and unrelated work.

## Execution envelope

CONTINUOUS_WITHIN_SCOPE: implement, bounded same-cause repairs, local focused
evidence and consolidate. STANDARD_30M; two mechanical and two semantic
corrections per scenario. Reassess on ownership/behavior/payload changes.
L0: exercise real recorder for nonblocking admission while sink is blocked,
ordering/correlation, cap, sink failure, escaping and rollover/path containment.
Affected L1: compile Editor/tests against existing Unity reference closure and
inspect lifecycle/bridge instrumentation for unchanged control flow. No Unity,
EditMode, live MCP, Install/Uninstall, package delivery, export, commit or push.
No downloads, external process control or runtime config modifications.

## Definition of done and limits

Main-thread diagnostic capture performs only bounded in-memory admission; no
file IO, serialization, wait or synchronous drain. Worker writes capped JSONL
under Library/CodeDB/Diagnostics, retains at most eight recognized session
files, and never deletes other diagnostics. Failure disables diagnostics only.
Record process start identity, project hash, Editor session/domain, Package and
target generation; selected instance/epoch are labeled cached observations.
Record quitting steps and best-effort shutdown worker/IPC outcomes with no raw
request/auth/error output. Missing records remain inconclusive.

External Supervisor final retirement is not proven by an IPC response. Adding
new Supervisor-owned terminal records requires a separate immutable runtime
change; this slice labels acceptance versus completion instead of claiming it.
Human consumer/exit acceptance and delivery remain separate later gates.
