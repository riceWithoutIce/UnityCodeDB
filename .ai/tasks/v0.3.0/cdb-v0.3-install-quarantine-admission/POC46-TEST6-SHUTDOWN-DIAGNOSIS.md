# Test6 poc.46 CleanupMono shutdown diagnosis

Date: 2026-10-27 (Asia/Shanghai). Scope: read-only source and retained-evidence
analysis after the human shutdown observation. No source, configuration, Unity
state, process, MCP, or runtime changes were made.

## Confirmed incident boundary

- Unity 2022.3.62f3 in `CodedbTest_6` displayed `Application.Shutdown.CleanupMono`
  and `Waiting for Unity's code to finish executing` for more than one minute.
- The user then force-killed the Unity process and reopened the project.
  Reopen was successful and Manager returned to Ready.
- The screenshot's `01:21` is the observed busy time at capture, not a total
  shutdown duration. The final exit was forced, so normal shutdown is not a
  passing result.
- No hang stack, thread dump, Unity shutdown trace, or callback completion record
  is retained. The shared Editor.log is mixed across projects and contains no
  attributable `editor_quitting`/CleanupMono completion evidence for this run.

## Candidate-bound source observations

The following hashes are identical in the frozen poc.46 delivery and the review
worktree:

| file | SHA-256 |
| --- | --- |
| `Editor/AICodedbEditorLifecycle.cs` | `863135756FC6B73239207F15EC5F9576F55B1D4704F2692F87CB22DB96BFCF89` |
| `Editor/AICodedbSupervisorBridge.cs` | `5BF31347FD9F1C9017BFAF8FC847214E4F861B9CEAABC71C5FE7658D90DFD1FC` |
| `Editor/AICodedbLifecycleEvidence.cs` | `E939C8D8163EDE9CA4A372A608FC5D7C66E24D83D230438E71DB496048EA865E` |

The quitting callback (`AICodedbEditorLifecycle.cs:570-599`) performs, in one
Unity callback: maintenance cancellation, background lease deletion scheduling,
an owned Supervisor shutdown scheduling, bridge disposal, intent-adapter
disposal, and callback unsubscription. It does not explicitly wait for the
queued tasks. However, `CancellationTokenSource.Cancel()` is synchronous and
can execute registered callbacks on the quitting thread.

The owned shutdown is scheduled on `Task.Run` with `CancellationToken.None`
(`AICodedbEditorLifecycle.cs:2866-2899`, `AICodedbSupervisorBridge.cs:1293-1321`).
The worker performs synchronous file/state work and named-pipe I/O. The pipe
connect and each bounded write/read exchange use a 1500 ms deadline; an I/O
timeout disposes the pipe synchronously before returning. This is a bounded
worker-side risk, not proof that the Unity quitting callback waited on it.

The local intent adapter and bridge cancel active entries while holding their
private locks. Their completion paths also reacquire those locks. The background
scheduler, in contrast, copies its cancellation list under a lock and calls
Cancel outside that lock. Lock/cancellation coupling is worth observing, but no
retained evidence shows a lock cycle in the reported run.

Diagnostic publication is opt-in (`CODEDB_EDITOR_DIAGNOSTICS=1`). Without that
environment variable, lifecycle evidence is written to Unity `SessionState`
and the `editor_quitting_entry`/`return` worker checkpoints are not emitted to
the log. This explains the evidence gap; it does not identify the blocker.

## Separate secondary finding

The mixed Editor.log contains repeated later automatic-uninstall cleanup errors
reporting a missing `current-instance.json`. Those records occur in the
post-uninstall cleanup segment, are not a shutdown stack, and must not be used
as the cause of the earlier CleanupMono hang. They remain a separate handoff /
cleanup issue.

## Diagnosis status

`SHUTDOWN_HANG_REPORTED / CAUSE_UNDETERMINED / NORMAL_CLOSE_NOT_PASS`.

The highest-value next step is a separately authorized, bounded reproduction
with diagnostic publication enabled and a shutdown-time thread/stack capture
that can attribute the wait to a callback, cancellation registration, IPC
worker, or Unity-owned code. No repair or lifecycle rerun is authorized by this
record.
