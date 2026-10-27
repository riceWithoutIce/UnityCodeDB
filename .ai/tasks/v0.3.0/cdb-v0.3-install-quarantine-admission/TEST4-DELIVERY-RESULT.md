# Test4 fixed handoff candidate delivery result

Date: 2026-10-26. Outcome: DELIVERY_PASS / HUMAN_COMPILE_CONFIRMED / NOT_INSTALLED.
One delivery, exit 0, no retry or rollback. User selected the proposed Test4
route by confirming the project was created and closed. No automated Unity
launch, process inspection/control, product action or MCP call occurred.

## Delivered identity

- Frozen source: `8f8971dd8ac5e940ecf70d53dbc2781dcd4f0c52`.
- Package tree: `423c60ae97c54306c99ff881a9d92af112b9af79`.
- Package / generation: `0.3.0-preview.5` / `poc.44`.
- ZIP SHA-256:
  `9e599f4df559b4d38916fb551ada1848674db0d81155d2633faba38b2de8087d`.
- Destination: `<external-test-root>/Packages/8f8971d-v03-watch-handoff/com.rice.ai-codedb`.
- Project: `<external-test-root>/CodedbTest_4`, Editor `2022.3.62f3`.
- Manifest and lock reference:
  `file:../../Packages/8f8971d-v03-watch-handoff/com.rice.ai-codedb`.

Preflight verified new clean project structure and no CodeDB dependency,
AIWork, .codex or UnityLockfile. Source ZIP hash and all 674 extracted source
files matched the frozen commit's inventory before copy. New destination and
evidence roots were absent and their ancestors were checked for redirects.

The new Package contains exactly 674 files; every destination hash matches
the accepted artifact. Only the CodeDB dependency was inserted into manifest
and lock. Removing the exact inserted text reconstructs both original byte
strings; unrelated JSON bytes and values are preserved. Both references resolve
to the delivered Package. ProjectVersion hash is unchanged. AIWork and .codex
remain absent after delivery. Source HEAD/index/status and artifact bytes remain
unchanged. Other projects and old Packages were not modified.

| File | Before SHA-256 | After SHA-256 |
| --- | --- | --- |
| manifest | `5e9e9601dc2749a734a4e8f9bebfca0a3b12a8e6842784c5bf0575e0e26d15e1` | `ad2c1407ce37de9c94c9be5d4e7fe8f0d0db1d0763dd6725239ef2e7e27127f2` |
| lock | `2e64daa498edb8d35f9773c45b069a853d71d3364f3d48b6e13c60a8b1f0edf6` | `1edb6e7d8625c56c8960f9b48b1524f22b0c822355455b399a046963de770209` |

Evidence: owning worktree's
`.artifacts/tests/install-handoff/delivery-8f8971d-CodedbTest_4/`:
receipt.json, file-manifest.json and two exact JSON preimages. These remain
ACTIVE until the reference rollback window ends and evidence retention is
reviewed. No old Package was overwritten. Rollback is not automatic.

## Next human stage

Manually open Test4 and allow its normal initial import/compilation to finish.
Report compiler errors, if any, and the CodeDB Manager state. A new project
without integration installed need not display Ready. Do not click Install,
Repair, Restart or Uninstall in this initial opening stage. No tests or query
probe creation is needed. If initial import does not settle within five minutes,
record the visible state and stop this stage; that timebox is an observation
budget, not a product startup SLA. Do not restart or repair to force completion.

The next Install task will freeze one action, its output/read budgets and
normal-owner readiness checks after this compile result. Delivery PASS does
not establish Unity compilation, loaded code, Manager readiness, real Install,
target-client functionality, historical recovery or release readiness.
Test3 UNKNOWN history and the Manager fluctuation BUG remain open.

## Initial human opening result

User reports no compilation errors. Supplied screenshot shows Test4,
Package v0.3.0-preview.5, header Not installed and No recent command. Host
payload is Needs Setup; current instance and runtime checks are Inactive or
Not evaluated. Details say the project has no CodeDB integration and Install
is available. This is consistent with the clean uninstalled baseline.

The screenshot also contains the generic sentence "CodeDB could not finish
setup for this project". Record that wording without inferring a failed
installation: no recent action or original failed command is supplied.
No loaded-source identity, live backend state or installation PASS is inferred.
Next human action is defined in TEST4-FIRST-INSTALL-TASK.md; not executed here.
