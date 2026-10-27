# Shutdown diagnostics implementation and consumer result

Status: DIAGNOSTIC_LOG_CLOSED_LOOP_PASS / HANG_NOT_REPRODUCED / ROOT_CAUSE_UNDETERMINED.

The implementation and focused evidence remain PASS. The delivered Test6
consumer observation also completed normally: Unity reached Manager Ready,
was closed normally without force termination, and was reopened successfully
to Ready. This is a successful diagnostic closed loop, but it does not close
the earlier `TEST6-SHUTDOWN-CLEANUPMONO` hang report.

Implemented a bounded observer-only recorder in
`com.rice.ai-codedb/Editor/AICodedbShutdownEvidence.cs` and wired it to the
existing lifecycle and Supervisor shutdown call sites. The recorder captures
session/project/process/package/generation context, lifecycle step begin/end,
cached runtime identity as observation-only data, lease worker scheduling,
shutdown scheduling and asynchronous response/fault classification. It never
waits for the sink, performs no Unity API calls, and does not change admission,
cancellation, IPC deadlines or product state.

Output is session-local JSONL under `Library/CodeDB/Diagnostics`, capped at 128
records and 128 KiB. It rejects reparse-point paths, bounds values, uses a
background writer, and attempts to retain at most eight recognized session files.
Sink failure disables evidence and drains pending records without retrying
product work. A forced process termination can still lose the last records.

Validation:

- Existing editor source plus the new recorder: static compilation PASS.
- Existing editor tests against the changed Editor assembly: static compilation
  PASS (warnings unchanged: two CS4014 and one CS0414 in ManagerWindow).
- Dedicated recorder harness: PASS for nonblocking admission while the sink is
  blocked, asynchronous drain, cap enforcement and sink-failure containment.
- Delivered Test6 Unity consumer observation: PASS for one normal shutdown and
  successful reopen to Ready; no hang reproduced.
- The run did not reproduce the prior CleanupMono stall, so the root cause is
  still undetermined. No repair or recurrence claim is made.

Artifacts are under `.artifacts/tests/shutdown-diagnostics/` and are ignored
generated outputs. They are not release evidence. The frozen poc.46 export and
delivered Test6 Package were not modified.

## Consumer observation

- Project: `G:\RiceProgram\Test\CodedbTest\CodedbTest_6`
- Package/generation: `0.3.0-preview.5` / `poc.46`
- Unity was Ready before the close, closed without a forced process kill, and
  reopened to Ready.
- Diagnostic JSONL:
  `G:\RiceProgram\Test\CodedbTest\CodedbTest_6\Library\CodeDB\Diagnostics\shutdown-04326c38352b4b34b70635e95dcf5fc6.jsonl`
- Evidence SHA-256:
  `5207685DD654A3D729CB299C8598AE6FCB9BE74DFDD184A45511183E52BAAE85`
- Evidence size: 24 JSONL records, 15,374 bytes.
- `editor_quitting` has begin/return; cancellation, lease deletion,
  Supervisor shutdown scheduling, bridge/intent disposal and legacy evidence
  persistence each have begin/end records.
- Shutdown worker recorded identity read begin/end, IPC begin/response, and
  `succeeded=True`; `external_retirement=not_confirmed` remains explicitly
  unproven.
- No timeout, fault, or incomplete final record appeared in this session.

The JSONL is retained as diagnostic evidence. If the stall recurs, collect the
corresponding session file before restarting or force-terminating Unity. Until
then, do not repeat the test or change the shutdown implementation solely from
this normal run.
