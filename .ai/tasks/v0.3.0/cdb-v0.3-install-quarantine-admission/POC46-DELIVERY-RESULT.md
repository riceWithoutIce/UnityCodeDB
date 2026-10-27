# poc.46 Test6 delivery result

Date: 2026-10-27 (Asia/Shanghai). Outcome: DELIVERY_PASS / HUMAN_PREINSTALL_PASS.
Human authorization: Test6 created, Unity closed, delivery permitted.

## Candidate and destination

- Frozen candidate: `e7b65d594601fa9396a25447e144c8d6b572273e`.
- Package / generation: `0.3.0-preview.5` / `poc.46`.
- Consumer: `<external-test-root>/CodedbTest_6`, Unity 2022.3.62f3.
- New Package: `<external-test-root>/Packages/e7b65d5-poc46-handoff/com.rice.ai-codedb`.
- Manifest and lock reference:
  `file:../../Packages/e7b65d5-poc46-handoff/com.rice.ai-codedb`.
- Source: accepted `export-e7b65d5/review/com.rice.ai-codedb` extraction.
- ZIP SHA-256, rechecked:
  `7ca3923f6775d34a14079b5968918ed889c61b81f177f78da6866205e12b6576`.
- Source and destination: all 736 files match the retained frozen Git inventory.

## Execution and preservation

One read-only preflight PASS, then one execute PASS, no failure or retry.
Execution UTC: 2026-10-27T02:01:27.907Z to 2026-10-27T02:01:36.237Z.
Manifest and lock had no CodeDB dependency; AIWork, .codex, .runtime,
Library/CodeDB and Temp/UnityLockfile were absent. Version and project structure
matched the declared baseline; destination and delivery receipt were absent.

The only consumer writes were the new Package directory and the two CodeDB
dependency entries. Relative paths were calculated before writing and resolved
back to the actual destination afterward. Existing JSON entries were preserved.
Exact manifest/lock preimages were saved in the task receipt before mutation.
Original SHA-256 values:

- manifest: `5e9e9601dc2749a734a4e8f9bebfca0a3b12a8e6842784c5bf0575e0e26d15e1`.
- lock: `2e64daa498edb8d35f9773c45b069a853d71d3364f3d48b6e13c60a8b1f0edf6`.

Receipt/preimages:
`.artifacts/tests/install-handoff/delivery-poc46-CodedbTest_6/`.
No runtime state/registration was created. Install calls: 0; MCP calls: 0.
No Unity launch, process control, Test5 mutation, cleanup, commit or push occurred.

## Next human gate

User opens CodedbTest_6 manually, waits for normal import/compilation, opens
the CodeDB Manager and reports compilation errors and displayed state.
The expected clean starting state is Not installed. Do not click Install,
Repair, Restart or Uninstall before the compilation/state report is recorded.
Delivery PASS is not proof of loaded Editor code, runtime handoff, Install,
MCP attribution, lifecycle stability or release readiness. Test5's failure and
other open bugs remain open.

## Human pre-install report

On 2026-10-27, the user reported no compilation errors and supplied screenshot
`codex-clipboard-5c88b75e-f8af-4d44-8b98-5c5d763c6e6a.png`.
The visible Manager identifies CodedbTest_6, Package v0.3.0-preview.5 and
Not installed, with Install CodeDB available and Last activity: No recent command.
Diagnostics describe no CodeDB integration and no classified Coordinator startup.
This passes the human pre-install checkpoint. No Install command output has been
reported; the generic setup subtitle does not establish an attempted Install.
No additional agent runtime or MCP validation was performed.
