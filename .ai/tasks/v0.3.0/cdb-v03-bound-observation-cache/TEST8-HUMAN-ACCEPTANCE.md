# Current Test8 human acceptance — 2026-10-28

Candidate: eebb46c / preview.5 / poc.52, delivered by TEST8-DELIVERY-RESULT.md.
Project: G:/RiceProgram/Test/CodedbTest/CodedbTest_8.
Status: COMPLETE / HUMAN_RESULTS_COLLECTED_WITH_OPEN_READY_RECOVERY_FAILURE.

User sequencing decision: record Ready convergence delay, finish current tests,
then address Ready repair. User subsequently requested "嗯 我们继续" after the
Manager-reopen result. Continue bounded human tests on this candidate; this does
not authorize source repair, agent Unity operation, or a full release suite.

## Collected evidence

| Item | Result | Limit |
| --- | --- | --- |
| Initial compilation | No compilation error reported by human | No automated Unity/NUnit claim |
| Initial Manager observation | Eventually Ready; prolonged Starting | Slow convergence deferred; not a clean latency PASS |
| Manager close/reopen once | Eventually Ready; prolonged Starting again | Exact duration and new Console warnings not reported |
| Enter Play once | Normal entry, no hang or error reported | Human functional evidence only |
| Exit Play once | Normal return, no hang or error reported | Human functional evidence only |
| Manager recovery after Exit Play | Remains Starting at human report; recovery not passed | Exact elapsed time and eventual outcome not established |

Screenshots, timeout evidence and deferred repair are retained separately in
TEST8-SLOW-STARTING-OBSERVATION.md. Do not rerun these completed observations.

## Next bounded human check: Play to Edit once

Purpose: observe the current candidate across one real Editor lifecycle
transition, including Manager state recovery. This is a functional observation,
not instrumented proof of zero main-thread I/O, authenticated owner continuity,
lease stability, MCP availability or performance.

- Start with currently open Test8 and human-reported Ready. Leave Manager visible.
  Human operates Unity; agent does not use UI/CUA/MCP, launch or close Unity,
  scan/control processes, add diagnostics or write consumer files.
- Enter Play once; allow at most 120 seconds to enter. If Unity hangs, emits an
  error, or cannot enter within that bound, stop and report the observed point.
- After successful entry, Exit Play once; allow at most 120 seconds to return
  to Edit. Do not change scenes, save assets or alter Play settings.
- On returning to Edit, observe Manager for at most 120 seconds. Record Ready,
  Starting, Needs attention or another displayed result. If it remains Starting,
  preserve it as the result; do not wait indefinitely or click Refresh/Repair.
- Report whether Enter/Exit succeeded, final Manager state, approximate recovery
  time if visible, and any new warning/error. Do not request human PID/hash/JSON work.
- No retry, reinstall, restart, automatic repair, timeout tuning, cleanup or
  source modification. A natural anomaly ends the affected check and is recorded.

This is a new Test8 candidate observation; do not reuse Test6's consumed one-shot
RPC or instrumented Manager/reload task, its launch scripts or its old receipts.
No real MCP, mutation action or shutdown scenario is included. Additional gates
need their own bounded scope; this record does not assert the whole release is tested.

## Result

User result: "点击play、退出play正常，没有卡住，也没有报错。但是退出后一直卡在 staring".

Screenshot:
`C:/Users/admin/AppData/Local/Temp/codex-clipboard-13b458f1-be93-41a1-a9e1-ccf25187c8c4.png`.
It shows CodedbTest_8 / Starting, selected poc.52 instance, Host payload Checking,
authenticated Supervisor operational observation not yet available, Coordinator
startup NOT_EVALUATED, other readiness details Checking, and independent
Background cleanup Pending. No retained terminal convergence failure is shown.

Enter/Exit Play functionality: HUMAN_CONFIRMED_NORMAL.
Post-Play Manager recovery: NOT_PASSED / STARTING_AT_REPORT.
Exact elapsed time: NOT_REPORTED; do not claim a measured 120-second timeout.
No new warning/error was reported for this scenario. This does not prove no
warning exists in retained logs, backend failure/restart, or MCP availability.
No technical log sampling, diagnostic extension or cause attribution was added.

Stop this scenario at the reported anomaly: no further waiting request, replay,
Refresh/Repair, reinstall or additional live scenario. Preserve this occurrence
alongside initial-open and Manager-reopen slow convergence, distinguishing the
Play-exit trigger and its not-yet-recovered result. Common cause is unconfirmed.

All three human checks arranged in this continuation (initial open, Manager
reopen, one Play/Edit transition) now have results. This is completion of result
collection with open defects, not all-pass acceptance, a completed release suite,
or closure of independent MCP/lease/migration/shutdown/cleanup gates. The next
bounded work is to align the Ready convergence/recovery repair using the saved
evidence; this result does not itself start source repair, export or delivery.

Current task: current Test8 candidate human acceptance.
Current status: COMPLETE / HUMAN_RESULTS_COLLECTED_WITH_OPEN_READY_RECOVERY_FAILURE.
Next notification: User / UnityCodeDB v0.3 Planner.
Next action: align the Ready convergence/recovery repair scope after this
consolidated test result; do not repeat the collected human checks.
Human decision or authorization required: bounded repair scope before source
implementation; no agent Unity, new live scenario, commit/export/delivery or
release authorization is inferred.
