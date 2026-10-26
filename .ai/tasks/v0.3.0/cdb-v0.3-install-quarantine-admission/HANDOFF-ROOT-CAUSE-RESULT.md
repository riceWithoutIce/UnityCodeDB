# Candidate handoff root-cause result

Date: 2026-10-26. Review mode: bounded read-only analysis after the first
real poc.45 Install failure in `CodedbTest_5`.

## Established runtime sequence

The retained instance record shows that candidate verification created a
`READY` poc.45 instance and completed before the handoff failure. The same
record contains the originating Install action and the instance identity. A
bounded read of the exact instance lifecycle files shows:

- `desired-state.json`: `enabled`;
- `manual-runtime.json`: `mode = stopped`;
- `manual-runtime.json.editor_session_ids`: the active Unity Editor session;
- no evidence was taken from global logs or process inventory.

The command output then reports `action = already_stopped` with null lifecycle,
provider and adapter fields. This matches the source control flow:

1. `Complete-InstanceCandidateWatchHandoff` first invokes the watch manager
   with `-Action Stop` to release the candidate owner.
2. The watch manager's `Stop` branch writes a manual runtime marker with
   `mode = stopped` for the active Editor session.
3. The same handoff invokes `Ensure -LifecycleId unity-bridge -RequireNewOwner`.
4. `Ensure` reads the manual marker, enters its `manualMode -eq "stopped"`
   branch, calls Coordinator `stop`, prints the resulting
   `already_stopped` JSON, and exits before the normal owner is started.
5. The caller parses that terminal JSON as the candidate handoff result and
   rejects every expected ownership/readiness field.

Relevant source locations in the reviewed poc.45 payload:

- `scripts/manage-codedb-project-watch.ps1`: the `Stop` branch writes the
  manual stopped marker; the `Ensure` branch honors it and exits early.
- `coordinator/codedb-watch-coordinator.mjs`: a stop request without a live
  coordinator returns `action = already_stopped`.
- `Tools~/codedb-instance-engine.ps1`: candidate handoff performs `Stop`, then
  `Ensure -RequireNewOwner`, and validates the last structured JSON result.

## Conclusion

The successor's RequireNewOwner and adapter-state changes are not sufficient
because the handoff reuses the user-facing `Stop` action for an internal
candidate-owner release. That action mutates persistent manual runtime intent,
so the subsequent normal Ensure is intentionally suppressed. The real
failure is therefore a lifecycle-command responsibility leak, not a provider
readiness or adapter-state mismatch.

No code was changed by this analysis. Test5 remains in the failed-install
state with cleanup pending. No retry, Uninstall, Repair, Restart, process
control, or MCP call was performed.

## Candidate repair direction for separate authorization

Keep user-facing `Stop` semantics unchanged. Add an explicitly internal
candidate-release path that stops only the authenticated candidate lifecycle
and preserves manual runtime intent, or pass an internal preserve-manual-state
flag through the existing release call. The following normal `Ensure` must
then be allowed to establish `unity-bridge` ownership. The repair must retain
the existing owner, generation, lifecycle and worker checks and add a focused
regression proving that candidate release cannot leave `manual-runtime.json`
in `stopped` mode.

This result does not authorize a repair, cleanup of Test5, or a new real
Install attempt.
