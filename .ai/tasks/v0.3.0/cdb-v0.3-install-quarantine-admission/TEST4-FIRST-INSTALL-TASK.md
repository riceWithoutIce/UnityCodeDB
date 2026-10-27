# Test4 first real Install: human action task

Date: 2026-10-26. Status: FAILED / DOWNSTREAM_ACCEPTANCE_STOPPED.
Baseline: delivered candidate 8f8971dd8ac5e940ecf70d53dbc2781dcd4f0c52,
Package 0.3.0-preview.5, generation poc.44; Test4, Editor 2022.3.62f3.
Delivery byte closure and focused artifact HARNESS PASS are recorded separately.
Human reports compilation without errors; screenshot shows Not installed,
no recent command and Install available. No initial installation is claimed.

## One human action

Click Install CodeDB once in the Test4 Manager. Accept only its normal scoped
confirmation if displayed. Wait for the command's terminal result; copy its
complete output through Copy output, including Action ID, Exit Code, warning,
COMMAND_RESULT and all phase lines. Report Manager state afterward and any
observed transitions. Do not click Install again, Repair, Restart or Uninstall,
reload scripts, restart Unity or switch Package to force a result.

If a command error or compile exception occurs, stop dependent acceptance steps
and retain its original output. After successful completion, allow at most five
minutes of passive observation for normal readiness. If it does not reach
Ready, report the visible state and elapsed estimate; do not retry. This is an
observation budget, not a startup-performance promise. If the action remains
in progress for fifteen minutes, report it as incomplete and stop observation;
do not kill or restart components. No automated polling or timer is started.

## Evidence required before a PASS

Inspect the supplied command outcome, cleanup disposition and normal-owner
handoff phase. Expected repaired phase:
`[PHASE CANDIDATE_HANDOFF] READY - exclusive verification owner released; normal watch owner ready.`
Candidate verification and normal owner readiness are distinct. Exit 0,
cleanup PENDING, a candidate query or a screenshot alone do not establish the
entire lifecycle. Preserve missing phases, warnings and state transitions.

After the result is supplied, prepare a bounded exact-action read-only task
using its actual action/instance IDs. Read only explicitly identified action,
terminal, activation and selection records, with per-file limits; freeze that
exact file list before inspection. No runtime directory scan, token-bearing
state/lease/log read, process probe, status RPC or additional product action is
included in this human step. No exact file list can yet be frozen because this
action has not created its IDs. Response attribution and real target-client
status/query receive their own subsequent bounded task.

This task does not authorize the development chat to launch Unity, run Install
through shell/MCP, edit files in the project, create a probe, control processes,
recover historical projects or publish/commit. No task messaging is performed.
