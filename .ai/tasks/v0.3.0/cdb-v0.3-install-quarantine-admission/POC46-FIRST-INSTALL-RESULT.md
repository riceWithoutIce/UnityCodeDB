# poc.46 Test6 first real Install result

Date: 2026-10-27 (Asia/Shanghai).
Status: REAL_INSTALL_PASS / CANDIDATE_HANDOFF_PASS / CLEANUP_PENDING.

## Human report and visible evidence

Following the single-Install instruction, the user reported Ready and provided
`codex-clipboard-8fa37b1c-ae98-4362-93a5-13176390c1ab.png`.
The screenshot shows:

- CodedbTest_6 header and Overview: Ready; Package v0.3.0-preview.5.
- Last activity: Install CodeDB, Ready, 20.57 s; output details collapsed on success.
- Visible completion notification: Install CodeDB completed. CodeDB is ready.
- Current instance: OK, poc.46; Host generation: OK, poc.46, sequence 46.
- Host payload: OK, CURRENT; selected immutable instance passed readiness handshake.
- Project MCP config: OK, Found; MCP availability: OK, Current.
- Background cleanup: Inactive / In progress; not evidence of complete cleanup.
- Coordinator startup: Inactive / NOT_EVALUATED; do not treat that diagnostic
  alone as proof of either successful or failed live Coordinator startup.

The image is human UI evidence. No formal instance identity is inferred from
the displayed path. Original output, exit code, Action ID, candidate handoff
observation and COMMAND_RESULT have not yet been supplied. UI_READY is supported;
the complete attributable Install/handoff result remains pending that receipt.
No additional Install, retry, MCP call, runtime inspection, cleanup, process
control or lifecycle action was performed by this task after the report.

## Next evidence

Use the visible Copy output button to obtain the complete original Install
output without rerunning the action. Record all phases, terminal result and
cleanup state. Preserve current runtime state; do not click Install/Uninstall,
Repair or Restart to improve evidence. If copying is unavailable, report that
limitation before arranging a bounded read-only receipt inspection.

## Original Install output subsequently supplied by the user

```text
Command completed successfully.

Exit Code: 0
Elapsed: 20.57 s
Action ID: 051f441bad57444b9e27bd2723539815

Output:
[CONFIRMED] Install is scoped to CodeDB-owned paths in this Unity project.
[PRODUCT_LAYER PREREQUISITE] CURRENT - Node.js v24.14.1 and CodeDB Provider 0.5.0-28e3912-c2 are verified.
[PRODUCT_LAYER PREREQUISITE] CURRENT - Node.js v24.14.1 and CodeDB Provider 0.5.0-28e3912-c2 are verified.
[INSTALLING] Published immutable generation poc.46.
[PHASE CANDIDATE_VERIFY] READY - initialize, exact tools, usable status, and bounded query succeeded.
[CANDIDATE_HANDOFF_OBSERVATION] {"schema_version":1,"phase":"CANDIDATE_HANDOFF","expected":{"action":"started","lifecycle_id":"unity-bridge","exclusive_lifecycle":false,"provider_state":"ready","adapter_state":["watching","pending","building"]},"observed":{"action":"started","lifecycle_id":"unity-bridge","exclusive_lifecycle":false,"provider_state":"ready","adapter_state":"watching","adapter_worker_state":"ready"},"rejected_fields":[],"parse_failed":false,"stdout_chars":7804,"stderr_chars":0}
[PHASE CANDIDATE_HANDOFF] READY - exclusive verification owner released; normal watch owner ready.
[PHASE MCP_AVAILABLE] READY - registered stable entry initialize, tools, status and query succeeded.
[RETAINED] generation poc.46 watcher PID 55344 keeps the legacy Host selection and every historical generation.
[DRAINING] Historical CodeDB execution closures remain active; cleanup will retry automatically after their leases drain.
[PRODUCT_LAYER INSTALLED] CURRENT
[PRODUCT_LAYER CONFIGURED] CURRENT
[PRODUCT_LAYER MCP_AVAILABLE] CURRENT
[PRODUCT_STATE] READY
[RESULT] INSTALLED
[INSTANCE] 0beb8fc386634013b3f21cd402a8d8c7
[CLEANUP_STATE] PENDING
[NEXT] Start a new Codex task so it reads the selected project instance; maintenance convergence will recheck authenticated holders and retry retired cleanup.
[COMMAND_RESULT] {"schema_version":1,"managed_by":"com.rice.ai-codedb","action":"INSTALL","outcome":"INSTALLED","phase":"COMPLETE","reason_code":"INSTANCE_ACTIVATED","mutated_scopes":["host_runtime","instance_activation","instance_candidate"],"cleanup_state":"PENDING","next_action":"Start a new Codex task so it reads the selected project instance; maintenance convergence will recheck authenticated holders and retry retired cleanup.","exit_code":0,"detail":""}
```

## Final classification of this attempt

- Real normal-route Install: PASS, exit 0, outcome INSTALLED, phase COMPLETE,
  reason INSTANCE_ACTIVATED. Action and selected instance are explicitly provided.
- Candidate verify: PASS according to the original command receipt.
- Candidate handoff: PASS; started / unity-bridge / non-exclusive false flag /
  provider ready / adapter watching / worker ready, with no rejected fields or
  parse failure. This exercises the real boundary previously rejected as
  already_stopped in Test5. It is one successful repaired-candidate observation.
- Registered stable entry verification: PASS according to installer receipt.
  This does not establish tool exposure or connection identity in a new Codex chat.
- Human Manager state: Ready, consistent with the terminal result.
- Cleanup: PENDING, retained/draining execution reported. No claim of complete
  cleanup, historical recovery or lease/owner exit is made. No agent process
  scan or cleanup was performed to reinterpret that result.
- Next external-client gate: NOT RUN; prepare one target-project chat acceptance
  with one status then one fixed query and first-anomaly stop.
- Close/reopen, Uninstall/Fresh Install, final reopen, long-term stability and
  release acceptance remain uncompleted by this attempt. Test5 historical failure,
  Manager fluctuations and formal MCP response identity remain open.

The prior pending-output sections above describe the earlier checkpoint and are
superseded by this supplied receipt. No additional action, retry, MCP, runtime
mutation, commit or push was performed while recording it.
