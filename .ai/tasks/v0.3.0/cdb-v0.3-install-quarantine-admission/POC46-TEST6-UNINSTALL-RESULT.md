# Test6 poc.46 Uninstall checkpoint

Date: 2026-10-27 (Asia/Shanghai). Evidence: human report and screenshot.
Status: LOGICAL_UNINSTALL_PASS / CLEANUP_PENDING / SUPERVISOR_HANDOFF_UNCONFIRMED.

After the instruction to perform one Uninstall, the user reported success and
supplied codex-clipboard-57f4901d-be71-49e0-9687-7b5333607b62.png.
Visible UI:

- CodedbTest_6: Uninstalled; Package v0.3.0-preview.5 remains available.
- CodeDB is uninstalled from this project; automatic installation and watcher
  attachment are disabled according to the displayed text.
- Last activity: Uninstall CodeDB from Project, Completed, Exit 0.
- Command completed with warning. Output details collapsed; Copy output available.

This supports the displayed logical-uninstall outcome and exit zero, but does
not establish the exact warning, cleanup state or Supervisor handoff result.
Do not infer those from historical Test3/Test5 warnings. Original COMMAND_RESULT,
Action ID and full output are pending. Do not declare physical cleanup complete.

Next: obtain Copy output without rerunning Uninstall. Fresh Install is not
started at this checkpoint. The shutdown CleanupMono issue remains OPEN and the
earlier reopen-Ready, Install/handoff and client functional results keep their
separate scopes. No runtime inspection, MCP, retry, process control, source/config
change, commit, push or board update was performed while recording this report.

## Original Uninstall output supplied by the user

```text
Command completed with warning.

Exit Code: 0
Action ID: e7684920f7684e94a71a4cc3c385f977

Output:
[CONFIRMED] Uninstall is scoped to CodeDB-owned paths in this Unity project.
[RESULT] UNINSTALLED
[CLEANUP_STATE] PENDING
[RETAINED] Cleanup remains pending; no external MCP process was stopped.
[NEXT] The prior instance remains inert and pending; use Install CodeDB to create a fresh integration.
[COMMAND_RESULT] {"schema_version":1,"managed_by":"com.rice.ai-codedb","action":"UNINSTALL","outcome":"UNINSTALLED","phase":"COMPLETE","reason_code":"LOGICAL_UNINSTALL_COMPLETE","mutated_scopes":["instance_activation"],"cleanup_state":"PENDING","next_action":"The prior instance remains inert and pending; use Install CodeDB to create a fresh integration.","exit_code":0,"detail":""}

Supervisor handoff warning:
[SUPERVISOR_HANDOFF_UNCONFIRMED] The uninstall command completed, but this recovered backend terminal does not confirm Supervisor handoff. A later action must pass its own ownership and admission checks.
```

## Classification

- Logical Uninstall: PASS; exit 0, outcome UNINSTALLED, phase COMPLETE,
  reason LOGICAL_UNINSTALL_COMPLETE, instance_activation mutated.
- Cleanup: PENDING; prior instance remains inert and pending, and no external
  MCP process was stopped. This is not physical cleanup completion.
- Supervisor handoff: UNCONFIRMED. The recovered backend did not confirm
  ownership transfer; do not reinterpret this as success or failure of a later
  fresh install.
- Manager screenshot and command output agree on Uninstalled/Completed/Exit 0,
  while the warning explains why the UI showed a warning.
- Fresh Install: NOT RUN. No retry, repair, restart, process control, MCP call,
  cleanup, or additional lifecycle operation was executed after this receipt.

This result preserves the historical handoff/cleanup issue for later diagnosis;
it does not close the prior Shutdown CleanupMono issue or release gates.
