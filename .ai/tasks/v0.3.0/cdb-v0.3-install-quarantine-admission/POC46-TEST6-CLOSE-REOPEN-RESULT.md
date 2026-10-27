# Test6 poc.46 close/reopen observation and open shutdown issue

Date: 2026-10-27 (Asia/Shanghai). Source: human report and supplied screenshot.
Status: REOPEN_UI_READY / SHUTDOWN_HANG_REPORTED / CAUSE_UNDETERMINED.
Local issue key: TEST6-SHUTDOWN-CLEANUPMONO. State: OPEN, not a GitHub issue.

## Observation

The user reported: Unity became stuck while closing; please record it.
Reopening subsequently succeeded and Manager was Ready.

Screenshot `codex-clipboard-5126c977-bb37-4bd3-aafb-a5ad97fa2246.png`
shows the Unity busy dialog with these exact visible strings:

```text
Hold on (busy for 01:21)...
Application.Shutdown.CleanupMono
Waiting for Unity's code to finish executing.
```

The screenshot captures about 81 seconds of busy time at that point, not the
total shutdown duration. The user later clarified that Unity was force-killed
after it remained stuck for more than about one minute, then reopened normally.
The total elapsed time and final shutdown stack remain unknown; the later reopen
does not establish a successful normal shutdown.

## Candidate context and conclusions

Current accepted delivery context: Test6, Unity 2022.3.62f3, Package
0.3.0-preview.5 / poc.46, frozen Package commit
`e7b65d594601fa9396a25447e144c8d6b572273e`.
First real Install/handoff and bounded target-client functionality had passed.
This message did not independently recheck the loaded Package, selected instance,
runtime state or cleanup disposition after reopening.

- Human reopen Manager Ready: PASS as reported.
- Normal shutdown: NOT PASS; hang reported and the process was force-killed.
- Combined close/reopen lifecycle: NOT CLOSED.
- Cause and CodeDB attribution: UNDETERMINED. CleanupMono is an observed Unity
  shutdown phase; it does not identify the component or callback responsible.
- Existing Install/client evidence remains valid for its original checkpoints.
- No conclusion about long-term stability, completed cleanup or release readiness.

## Evidence retention and action boundary

Screenshot copied byte-for-byte to the owning worktree:
`.artifacts/tests/install-handoff/test6-shutdown-hang-20261027/unity-cleanupmono-busy.png`.
Disposition: PROTECTED while this shutdown issue remains open. This is the
canonical retained screenshot; the temporary clipboard path is its source.

The user's request was recording only. No Unity/log/process/lease inspection,
MCP call, source/config/runtime change, retry, process control or new lifecycle
test was performed. No GitHub issue/board update, commit or push was performed.
Any later diagnosis must distinguish Unity shutdown phase, actual callback or
wait ownership and final exit outcome, with a separately agreed bounded scope.
