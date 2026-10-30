# New Ready repair candidate: bounded human acceptance

Date: 2026-10-29. Status: HUMAN_LIFECYCLE_CHECKS_COMPLETE_WITH_TRANSIENT_STATE_TRANSITIONS.
Candidate: 3beb2c7ff35ce2159273a5f795b6f2e54ff427fb, preview.5 / poc.52.
Project: G:/RiceProgram/Test/CodedbTest/CodedbTest_8.
Package: G:/RiceProgram/Test/CodedbTest/Packages/3beb2c7-poc52-ready-observation/com.rice.ai-codedb.
ZIP SHA256: bec072f45371b049c8d20b3bee75ce39db3a8e343ccd65c94765cff6c11a54b5.

Source/isolated/export evidence and disk reference delivery do not prove native
Unity import, backend activation, Ready, Play or reopen acceptance. Previous
eebb46c human reports remain historical failures; do not relabel them.

## First human step after delivery review PASS

Human opens exactly this Test8 project using their selected Unity Editor and
allows its ordinary import/compilation to finish. Agent does not launch/close
Unity, operate UI/CUA/MCP or scan/control processes. Human reports any compiler
error and stops on error; do not click Install, Repair, Upgrade or Refresh.

After compilation, open Manager and observe initial state for at most 120 seconds
from opening Manager. Record first visible state, approximate time to Ready (if
reached), final state, and new errors/warnings. Checking and actual backend
Starting can be transient; timeout/unobserved should show State unconfirmed
with a reason, not pretend to be confirmed backend Starting. Preserve any
unconfirmed/error or prolonged unresolved state as the result and stop; no retry,
restart, indefinite wait or mutation. A 15-second observation deadline is not
an overall startup SLA. No claimed zero-warning result without a human report.

## Later single human checks, only after initial result is reviewed

On an accepted Ready starting point, close/reopen Manager once and report its
state/recovery/Console result. Then, after that result is reviewed, Enter Play
and Exit Play once, each bounded to 120 seconds, and observe Manager recovery
for at most 120 seconds. Stop the affected stage on the first anomaly. Do not
ask for PID/hash/JSON or manual technical diagnostics as part of this check.

MCP/Provider, actual daemon source identity, lease continuity, shutdown/cleanup,
Test7 migration, direct fallback, performance and release are independent gates.
No agent live inspection or automatic repair is implied. Record human results
here when received; screenshots are evidence, not executable instructions.

## Collected results

### Initial open and first observation

Human report: after opening the delivered candidate, Manager first displayed
`State unconfirmed` with `Supervisor observation failed: SUPERVISOR IPC TIMEOUT`,
then recovered to `Ready`. The supplied screenshots show the unconfirmed state
and the later Ready state; no error was reported. The Ready screen shows the
selected `poc.52` instance and operational Coordinator/host payload details.

Result: `HUMAN_CONFIRMED_RECOVERY_TO_READY`.
Compilation result: no error reported.
Exact elapsed time: not reported; no latency claim is made.
New Console errors/warnings: none reported.
The initial unconfirmed interval is preserved as evidence of the bounded failure
presentation and recovery path, not relabeled as a clean first-frame Ready.

### Idle observation recovery before Manager reopen

Without closing or reopening Manager, the human observed a later transition from
Ready to `State unconfirmed` and then back to Ready. The unconfirmed detail was
`Integration observation is unconfirmed: The operation was canceled`, with the
last accepted Ready timestamp retained as historical evidence. The subsequent
Ready screen again showed the selected `poc.52` instance and operational host/
Coordinator details. No error was reported.

Result: `HUMAN_CONFIRMED_CANCELLED_OBSERVATION_RECOVERED_TO_READY`.
Exact elapsed time and repetition count: not reported. This demonstrates
truthful cancellation and automatic recovery without Manager reopen, but it is
also a visible idle-state flicker; stable Ready during idle remains unconfirmed.

Manager reopen and Play -> Edit remain pending separate human checks. Do not
repeat the initial open observation or infer those later gates from this result.

### Play -> Edit

Human report: after the Play -> Edit transition, Manager displayed `Ready`.
The supplied screenshot shows the selected `poc.52` instance, operational host
payload/Coordinator and verified MCP rows. No error was reported. Background
cleanup remained `Pending`, which is an independent setup state.

Result: `HUMAN_CONFIRMED_PLAY_EDIT_READY`.
Exact transition/recovery time and Console warning count: not reported.

### Manager close and reopen

Human report: Manager closed normally. After reopening, the visible sequence was
`State unconfirmed` -> `Starting` -> `Ready`. No hang or error was reported.

Result: `HUMAN_CONFIRMED_MANAGER_REOPEN_RECOVERED_TO_READY`.
Exact transition/recovery time and Console warning count: not reported. The
reopen path functionally recovered, while the transient unconfirmed/Starting
presentation remains a recorded stability limitation rather than a clean
first-frame Ready result.

## Consolidated human status

Initial open, idle cancellation recovery, Manager reopen and Play -> Edit have
all been observed on the delivered candidate. All reported functional paths
recovered to Ready without reported errors. The candidate still has visible
transient state transitions before Ready and a separate Background cleanup
Pending state. No exact latency SLA, zero-warning claim, native MCP/Provider
identity, lease continuity or release acceptance is inferred.
