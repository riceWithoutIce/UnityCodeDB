# Test6 poc.46 Fresh Install result

Date: 2026-10-27 (Asia/Shanghai). Status: REAL_FRESH_INSTALL_AND_HANDOFF_PASS / CLEANUP_PENDING.

After the logical Uninstall checkpoint (cleanup PENDING and Supervisor handoff
UNCONFIRMED), the user performed one Fresh Install and reported Ready with the
supplied screenshot `codex-clipboard-30376801-0097-403b-990d-56d77957150a.png`.

Visible UI evidence:

- CodedbTest_6: Ready; Package v0.3.0-preview.5.
- Last activity: Install CodeDB, Ready, 24.63 s.
- Current instance: OK, generation poc.46; displayed instance path ends in
  `649381f080514f1d85776391ff528f19` (display evidence only).
- Host payload, Host generation, Machine Provider executable, Project MCP config
  and MCP availability all display OK/Current or Found.
- Background cleanup remains In progress, so cleanup is not complete.

The original command output, Action ID, exit code, candidate handoff observation,
COMMAND_RESULT and final cleanup state have not yet been supplied. The screenshot
supports UI Ready only; it does not establish a successful Fresh Install receipt
or prove Supervisor handoff. No additional retry, MCP call, runtime scan,
process control or lifecycle operation was performed while recording this image.

Next: use Copy output without rerunning Install. Preserve the complete receipt;
stop if it reports failure or unconfirmed outcome.

## Original command output subsequently supplied by the user

```text
Command completed successfully.

Exit Code: 0
Elapsed: 24.63 s
Action ID: ab4b9c45b6ed43fd8f1440411e477a27

Output:
[CONFIRMED] Install is scoped to CodeDB-owned paths in this Unity project.
[PRODUCT_LAYER PREREQUISITE] CURRENT - Node.js v24.14.1 and CodeDB Provider 0.5.0-28e3912-c2 are verified.
[PRODUCT_LAYER PREREQUISITE] CURRENT - Node.js v24.14.1 and CodeDB Provider 0.5.0-28e3912-c2 are verified.
[RECOVERY] Found versioned activation 6afa18d2c82a433bbe136fe9472df4b8 in phase COMMITTED.
[RECOVERY] Retained the inert removal-intent closure without adopting it as an Install predecessor.
[INSTALLING] Reusing the complete immutable generation poc.46.
[PHASE CANDIDATE_VERIFY] READY - initialize, exact tools, usable status, and bounded query succeeded.
[CANDIDATE_HANDOFF_OBSERVATION] {"schema_version":1,"phase":"CANDIDATE_HANDOFF","expected":{"action":"started","lifecycle_id":"unity-bridge","exclusive_lifecycle":false,"provider_state":"ready","adapter_state":["watching","pending","building"]},"observed":{"action":"started","lifecycle_id":"unity-bridge","exclusive_lifecycle":false,"provider_state":"ready","adapter_state":"watching","adapter_worker_state":"ready"},"rejected_fields":[],"parse_failed":false,"stdout_chars":7802,"stderr_chars":0}
[PHASE CANDIDATE_HANDOFF] READY - exclusive verification owner released; normal watch owner ready.
[PHASE MCP_AVAILABLE] READY - registered stable entry initialize, tools, status and query succeeded.
[PRODUCT_LAYER INSTALLED] CURRENT
[PRODUCT_LAYER CONFIGURED] CURRENT
[PRODUCT_LAYER MCP_AVAILABLE] CURRENT
[PRODUCT_STATE] READY
[RESULT] INSTALLED
[INSTANCE] 649381f080514f1d85776391ff528f19
[CLEANUP_STATE] PENDING
[NEXT] Start a new Codex task so it reads the selected project instance; maintenance convergence will recheck authenticated holders and retry retired cleanup.
[COMMAND_RESULT] {"schema_version":1,"managed_by":"com.rice.ai-codedb","action":"INSTALL","outcome":"INSTALLED","phase":"COMPLETE","reason_code":"INSTANCE_ACTIVATED","mutated_scopes":["instance_activation","instance_candidate"],"cleanup_state":"PENDING","next_action":"Start a new Codex task so it reads the selected project instance; maintenance convergence will recheck authenticated holders and retry retired cleanup.","exit_code":0,"detail":""}
```

## Final classification

- Real Fresh Install: PASS; exit 0, INSTALLED / COMPLETE / INSTANCE_ACTIVATED.
- Retained removal-intent boundary: the installer reports retaining the inert
  closure without treating it as the Install predecessor. The pending-removal
  starting state did not block this attempt. This does not prove physical cleanup
  or all historical recovery paths; Test5 remains a distinct unresolved sample.
- Immutable generation poc.46 reused; new selected instance explicitly reported:
  `649381f080514f1d85776391ff528f19`. Prior selected instance from the first
  Install was `0beb8fc386634013b3f21cd402a8d8c7`.
- Candidate verify and candidate handoff: PASS according to the original receipt;
  new non-exclusive unity-bridge owner started, provider ready, adapter watching,
  worker ready, no rejected fields or parse failure.
- Registered stable-entry MCP availability: PASS according to installer receipt.
  A new target-client invocation after Fresh Install has NOT RUN; earlier client
  evidence belongs to the prior instance and is not reassigned to this one.
- Human Manager: Ready. Cleanup: PENDING. No shutdown success or completed
  Supervisor uninstall handoff can be inferred from this later Install success.
- Final close/reopen after Fresh Install: NOT RUN. The earlier shutdown stall at
  Application.Shutdown.CleanupMono remains OPEN, cause undetermined. The entire
  lifecycle and release gates remain unclosed.

This supplied output supersedes the earlier pending-output checkpoint above.
No additional Install, retry, runtime inspection, MCP, process control, file
mutation outside task records, commit, board update or push was performed while
recording this result.
