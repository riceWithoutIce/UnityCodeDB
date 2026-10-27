# Test6 poc.46 one-attempt shutdown diagnostic observation

Date: 2026-10-27. Authority: user agreed to the bounded human-operated shutdown
reproduction with diagnostic output and thread/stack capture. Preparation is
complete; actual Unity acceptance has NOT RUN.

## Scope and ownership

Keep the delivered e7b65d5 poc.46 Package, Test6 manifest/lock and runtime
selection unchanged. No Install, Uninstall, Repair, MCP, source edit, global
environment change, or automatic restart. The human starts and closes Unity.
Unity itself may perform its ordinary project/runtime lifecycle work.

The human-operated launch shortcut starts only the existing Test6 project with
the declared Unity 2022.3.62f3 Editor. It sets CODEDB_EDITOR_DIAGNOSTICS=1 only
in that child environment and redirects Unity logging to this attempt's unique
Editor-Test6.log. No Hub or other Unity project is targeted.

Script: `observe-test6-shutdown.ps1` in this task directory.
Machine-local config and entry point:
`.artifacts/tests/install-handoff/test6-shutdown-bounded-20261027-attempt01/`
(`config.json`, `START-TEST6-DIAGNOSTIC.cmd`). Paths in the ignored config are
local bindings, not a new product identity authority.

## Frozen budgets and stop rules

- One launch, one human normal-close gesture, at most one dump. The launch
  receipt prevents accidental reuse of the same attempt.
- Wait for human Ready/Enter at most 600 seconds. No automatic readiness RPC.
  Compilation error or non-Ready state: do not press Enter; report it and do
  not rerun the shortcut.
- Enter marks the observation window. Human closes Unity immediately.
- If the exact launched process remains alive 45 seconds after Enter, invoke
  one separate capture helper. This threshold is measured from human arming,
  not exact shutdown onset; remaining alive alone does not prove a hang.
- Capture helper maximum 30 seconds, plus at most 3 seconds to reap a timed-out
  helper. Only that helper may be terminated by the observer, never Unity or
  any external runtime process. At worst approximately 678 seconds from launch
  plus preflight overhead. No retries or fallback capturers.
- Verify PID, process start time, exact Editor executable and exact -projectPath
  before arming/capture; reject import workers, batch processes and identity
  changes. Check manifest/lock and critical Package source hashes before launch.
- If Unity exits inside the window, save its exit code and arm-to-observed-exit
  interval, skip capture, and require human confirmation that no force-stop was
  used. This is not an exact shutdown-duration measurement.
- After capture finishes, the human decides whether a hung Unity needs force
  closing. Do not force-close before capture completion unless abandoning the
  evidence attempt is necessary; record that outcome explicitly.

## Capture capability and limits

No ProcDump, CDB, WinDbg or dotnet-dump was found on PATH during preparation.
Use the installed Windows DbgHelp MiniDumpWriteDump API, dump type 0x1820:
normal native thread contexts/stacks, unloaded-module metadata, memory-region
metadata and thread information. No full-memory/private-heap capture option.
Keep the original dump and process-thread inventory locally; do not upload.

Native stack capture is prepared, but actual API success and stack usability
are NOT YET VERIFIED. Native symbol resolution and Mono managed-stack recovery
are separate analysis capabilities, not promised by capture or compile success.
No analyzer download/install is included. A successful dump does not establish
the cause of the shutdown stall. Capturing may perturb process timing.

## Evidence plan and preparation result

L0: PowerShell parser PASS; Validate mode/native declaration compilation PASS.
No Unity launch, native API capture, reproduction, tests or runtime mutation
occurred during preparation. Affected L1 is the single authorized human-run
consumer observation, currently NOT RUN. Product test suites are not relevant
to preparing this observer and were not run.

Retain preparation.json, launched/armed receipts, dedicated Editor log,
result.json and capture.json. If captured, retain threads.json and the original
unity-shutdown.dmp with its SHA-256. A partial dump after helper timeout is not
a valid capture. The output starts ACTIVE and becomes PROTECTED when needed to
explain an unresolved failure; review retention after diagnosis closes.

This run only investigates the shutdown boundary. Existing LIMITED_PASS and
the separate uninstall/cleanup issues are not upgraded or closed.
