# Test6 poc.46 bounded shutdown observation result

Date: 2026-10-27 (Asia/Shanghai).
Status: SINGLE_NORMAL_CLOSE_PASS / HANG_NOT_REPRODUCED / ROOT_CAUSE_UNDETERMINED.
Authority and budgets: POC46-TEST6-SHUTDOWN-OBSERVATION-TASK.md.

## Human and machine evidence

The user confirmed Manager Ready followed by normal Unity closure, with no
force-termination. The observer recorded EXITED_WITHIN_WINDOW, exit code 0,
and unity_stopped_by_observer=false. One launch and one close observation ran;
no dump/helper capture, retry, Install, Uninstall or MCP occurred in this run.

| Event | UTC |
| --- | --- |
| Editor launch receipt | 2026-10-27T03:44:41.3216972Z |
| Human arming receipt | 2026-10-27T03:47:00.7469676Z |
| Exit observation receipt | 2026-10-27T03:47:35.3185970Z |

The measured 34569 ms is arming-to-exit-observation time, including the interval
before the human close gesture. It is not an exact Unity shutdown duration.

Dedicated Editor log diagnostics record:

- editor_quitting_entry, editor_quitting_return and editor_quitting all present.
- Entry count 1 and return count 1.
- EditorQuitting instrumented body maximum 1560 microseconds (1.56 ms).
  The metric excludes entry/return diagnostic publication and final persistence;
  it must not be described as the entire shutdown callback duration.
- Unity's Application.Shutdown.CleanupMono performance sample: total 69.15 ms,
  displayed peak/average 69.2 ms, one sample. The earlier minute-long stall did
  not occur in this observed run.
- At callback entry: reconcile, Manager refresh and intent request activity
  fields all zero; recorded main-thread violation count zero. This only describes
  the recorded counters at that boundary, not every background worker.
- One Supervisor shutdown request was recorded; shutdown_disposition was still
  NOT_EVALUATED at the final published checkpoint. This does not establish either
  completed Supervisor shutdown or failure; the asynchronous result may follow
  the checkpoint and was not independently collected.
- Instance 649381f080514f1d85776391ff528f19, generation poc.46.
- Test6 manifest, packages-lock and the three reviewed Package source hashes
  remained unchanged against preparation bindings.

## Interpretation

This is one successful human-confirmed normal close with diagnostic publication
enabled, not a demonstrated fix. The original hang preceded Fresh Install and
used the first instance; this run used the later installed instance. Diagnostic
launch/environment and runtime state also differ. Do not present the run as an
equivalent control, infer the source of the old hang, or close the old issue.

Because the process exited before the 45-second capture threshold, no dump was
attempted or generated. Native capture/stack-analysis capability remains untested.
The earlier source hazards remain hypotheses; this successful path supplies no
hang-time call stack linking them to the earlier incident.

The bounded observation is complete. Do not repeat it automatically or expand
into source repair, cleanup, process control, tool installation or lifecycle
testing. Keep TEST6-SHUTDOWN-CLEANUPMONO OPEN. The useful next alignment is whether
to retain the issue for a future recurrence or authorize a distinct evidence
scenario; absence of recurrence is not a reason for unbounded retries.

## Canonical evidence and retention

Root: `.artifacts/tests/install-handoff/test6-shutdown-bounded-20261027-attempt01/`.
Keep preparation.json, config.json, launched.json, armed.json, result.json,
analysis.json, the dedicated Editor-Test6.log and observer-terminal.png.
Human confirmation is recorded in this result and analysis.json; result.json is
the unchanged observer-generated receipt.

Editor-Test6.log: 198353 bytes, SHA-256
`4D0034C5BC0DEC3C7BDF8A9D93ABD3876F0385F11BD83A3095160E3CD59CE6C3`.
observer-terminal.png SHA-256
`7B7E4A4DD2B18CF111FEFFD00E815AC4DBE7852C328C558EAA63EFAC3C5A9DDA`.

Disposition: PROTECTED as a reference for the still-open shutdown issue. No raw
logs/dump were committed or uploaded; no commit, push or board update performed.
