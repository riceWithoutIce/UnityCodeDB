# Test4 first Install failure and bounded receipt recovery

Date: 2026-10-26. Outcome: REAL_INSTALL_FAIL / HANDOFF_CHECK_REJECTED.
Candidate: 8f8971dd8ac5e940ecf70d53dbc2781dcd4f0c52.
Human reported Install failed; screenshot shows Needs attention, Host payload
Check Failed, no selected instance, Outcome unconfirmed and retained pending
candidate effects. User cannot access Copy output. No user retry is requested.

## Authoritative retained command evidence

Action: `557dac20192e44a887958eccab20b40c`.
Execution route: `project-install-v1`.
Originating operation argument: `122d9da8d8ad45a1ba8a6b160c6f31b5`.
Stage: `41dabb3d447bc095f4446be38c50b389faff23313481257171759482e5a4c5eb`.
Original terminal completed at `2026-10-26T10:03:11.2487359Z`.
Elapsed: 17102 ms. Exit: 6. timed_out, output_overflow and
output_drain_incomplete are all false. Action/stage IDs match admission,
claim and terminal; resolved index disposition is CommandTerminal.

Recovered complete stdout:

```text
[CONFIRMED] Install is scoped to CodeDB-owned paths in this Unity project.
[PRODUCT_LAYER PREREQUISITE] CURRENT - Node.js v24.14.1 and CodeDB Provider 0.5.0-28e3912-c2 are verified.
[PRODUCT_LAYER PREREQUISITE] CURRENT - Node.js v24.14.1 and CodeDB Provider 0.5.0-28e3912-c2 are verified.
[INSTALLING] Published immutable generation poc.44.
[PHASE CANDIDATE_VERIFY] READY - initialize, exact tools, usable status, and bounded query succeeded.
[COMMAND_RESULT] {"schema_version":1,"managed_by":"com.rice.ai-codedb","action":"INSTALL","outcome":"BLOCKED","phase":"CANDIDATE","reason_code":"INSTANCE_CANDIDATE_FAILED","mutated_scopes":["host_runtime","instance_candidate"],"cleanup_state":"PENDING","next_action":"Review the original failure and retained or unknown candidate effects before another confirmed project change; no automatic replay is authorized.","exit_code":6,"detail":"Instance Install failed without selecting an unverified candidate. Candidate watch handoff did not establish a new non-exclusive normal owner."}
```

Recovered stderr:

```text
Instance Install failed without selecting an unverified candidate. Candidate watch handoff did not establish a new non-exclusive normal owner.
```

The selected pointer was absent at the snapshot. The queried Supervisor
manager-action map was absent; this initial action's actual retained evidence
is in its direct Manager receipt directory. Absence of that map is not evidence
of absent execution. No current process liveness is established by these reads.

## Source trace and limit

The new Complete-InstanceCandidateWatchHandoff parses a final JSON line and
requires action started, lifecycle unity-bridge, exclusive_lifecycle false,
provider ready, adapter watching. The observed error is its combined
value-rejection message, distinct from missing JSON or strict field decoding
errors. At least one checked value was unacceptable at this boundary; the
exact returned JSON is not in the recovered terminal output. No specific
field, race, owner mismatch or actual backend failure is yet established.

The existing manage-watch script has several Ensure branches and independently
validates some start results. Its output-selection and ownership semantics need
source-level examination against this caller, without executing them. Do not
weaken the check or assume the simulated PASS proves the actual response shape.

Screenshot Outcome unconfirmed coexists with a retained complete exit-6
terminal and a CommandTerminal resolved index. Record this evidence discrepancy;
the screenshot alone cannot replace command failure or establish its UI cause.
The generic UI sentence and unavailable Copy output may be related, but are
not independently diagnosed here.

## Read scope and evidence

No runtime or project modifications were made. Two task-owned helper scripts
perform bounded reads and write only sanitized evidence under the owning
worktree. First snapshot: five exact action/index/pointer metadata checks,
no recursion. Second snapshot: one immediate name listing in this exact Action
ID's private Manager directory (maximum 16 names), requiring one admitted stage,
then at most five exact action/stage receipt reads, maximum 4 MiB per file.
No wider Manager/runtime/history/log directory scan, token-bearing state, lease,
global Editor log or process inventory was read. No RPC or tool test was run.

Artifacts under owning worktree
`.artifacts/tests/install-handoff/test4-first-install-failure-01/`:

- snapshot.json SHA-256:
  `8897e7996affc19fe93e192d968452f03a3a29f8dbb7b610d5c6e9466abc3244`.
- action-terminal.json SHA-256:
  `b3aa51b1d8f4f9a07b448d47f0c63e6585bc841d63165fcb333531ac10e2e2eb`.

Source lookup initially searched older primary-checkout files; all handoff
conclusions above use the fixed isolated candidate. Two mechanical searches
used an unmatched shell wildcard or the wrong coordinator subdirectory; these
were corrected without executing production code or touching evidence.

## Disposition

Stop the real lifecycle sequence at this first failure. No new Install,
Uninstall, Repair, Restart, Unity cycle, Package switch, cleanup, history edit,
process control, code repair or new test project is performed or proposed as
an automatic continuation. Retain Test4 and the original candidate evidence.

Next bounded work: read-only caller/watch-manager/Coordinator contract analysis,
including why the current harness did not expose this real response. If decisive
runtime return evidence is required, first identify its exact owner/path and
read budget; do not initiate an unbounded log hunt. Any repair and fresh real
attempt follow the resulting aligned scope. Historical recovery, UI attribution,
heartbeat stability and release gates remain open.
