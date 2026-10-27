# poc.45 first Install result

Date: 2026-10-26. Outcome: `REAL_INSTALL_FAIL / HANDOFF_REJECTED`.

Target: `<external-test-root>/CodedbTest_5`  
Candidate: Package `0.3.0-preview.5`, generation `poc.45`

## Raw command output supplied by the user

```text
Command failed with exit code 6.

Exit Code: 6
Elapsed: 12.00 s

Output:
[CONFIRMED] Install is scoped to CodeDB-owned paths in this Unity project.
[PRODUCT_LAYER PREREQUISITE] CURRENT - Node.js v24.14.1 and CodeDB Provider 0.5.0-28e3912-c2 are verified.
[PRODUCT_LAYER PREREQUISITE] CURRENT - Node.js v24.14.1 and CodeDB Provider 0.5.0-28e3912-c2 are verified.
[INSTALLING] Published immutable generation poc.45.
[PHASE CANDIDATE_VERIFY] READY - initialize, exact tools, usable status, and bounded query succeeded.
[CANDIDATE_HANDOFF_OBSERVATION] {"schema_version":1,"phase":"CANDIDATE_HANDOFF","expected":{"action":"started","lifecycle_id":"unity-bridge","exclusive_lifecycle":false,"provider_state":"ready","adapter_state":["watching","pending","building"]},"observed":{"action":"already_stopped","lifecycle_id":null,"exclusive_lifecycle":null,"provider_state":null,"adapter_state":null,"adapter_worker_state":null},"rejected_fields":["action","lifecycle_id","provider_state","exclusive_lifecycle","adapter_state"],"parse_failed":false,"stdout_chars":395,"stderr_chars":0}
[COMMAND_RESULT] {"schema_version":1,"managed_by":"com.rice.ai-codedb","action":"INSTALL","outcome":"BLOCKED","phase":"CANDIDATE","reason_code":"INSTANCE_CANDIDATE_FAILED","mutated_scopes":["host_runtime","instance_candidate"],"cleanup_state":"PENDING","next_action":"Review the original failure and retained or unknown candidate effects before another confirmed project change; no automatic replay is authorized.","exit_code":6,"detail":"Instance Install failed without selecting an unverified candidate. Candidate watch handoff did not establish a new non-exclusive normal owner. Rejected fields: action, lifecycle_id, provider_state, exclusive_lifecycle, adapter_state."}

Upgrade stages: 1
Page 1 / 1
[HIT] [INSTALLING] Published immutable generation poc.45.

Error:
Instance Install failed without selecting an unverified candidate. Candidate watch handoff did not establish a new non-exclusive normal owner. Rejected fields: action, lifecycle_id, provider_state, exclusive_lifecycle, adapter_state.
```

The supplied text did not include an Action ID. The screenshot shows the
Manager in `Needs attention`, with the previous action retained and cleanup
pending; it also shows the recovery action blocked until the retained failure
is handled. The screenshot is UI evidence only and does not replace the raw
command output.

## Classification

- Candidate verification: PASS.
- Candidate handoff: FAIL; parsed output is structurally valid but reports
  `already_stopped` with all ownership/readiness fields null.
- Instance selection: NOT ESTABLISHED.
- Product readiness: NOT ESTABLISHED.
- Cleanup: PENDING.
- Automatic retry, Uninstall, Repair, Restart, MCP query: NOT RUN.

This reproduces the same real handoff boundary failure seen with the previous
candidate. The successor's static contracts and harnesses passing do not
explain the live returned terminal state, so poc.45 is not accepted as a
runtime handoff fix. Test5 and the retained failed-install evidence remain
unchanged until a separate read-only cause analysis and explicitly authorized
follow-up are completed.
