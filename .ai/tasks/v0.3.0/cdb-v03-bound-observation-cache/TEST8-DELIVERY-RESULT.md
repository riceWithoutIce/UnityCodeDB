# Test8 exact Package delivery

Status: **DELIVERY_PASS_REFERENCES_SWITCHED_RUNTIME_UNCHANGED**. One authorized disk delivery completed; no retry, rollback, cleanup, activation or live acceptance is implied.

- Human grant: “test8 当前关闭，授权切换”. Coder inherited the main session's UI-confirmed gpt-6.1-sol / Max without override; no independent model attestation.
- Source commit: `eebb46c3b1ed2094b44d3e4e59eae2197b7b3b64`.
- Exact ZIP SHA256: `603a5d91d98a599e15420b8005f785d51765d6d36da5b8416aef32bc7e075a8d`.
- New Package: `G:/RiceProgram/Test/CodedbTest/Packages/eebb46c-poc52-bound-observation/com.rice.ai-codedb`.
- New manifest and lock reference: `file:../../Packages/eebb46c-poc52-bound-observation/com.rice.ai-codedb`.
- All 955 delivered files match the accepted exact ZIP entry hashes, with no extra files. Source ZIP SHA remains unchanged. The destination was new, ZIP containment/duplicate/symlink checks passed, and no reparse path was admitted.
- Exactly one old reference string was replaced in each of `Packages/manifest.json` and `Packages/packages-lock.json`. JSON parse, reference resolution, before-write concurrency hashes, readback and inverse-replacement byte equality passed. Encoding, line endings, unrelated dependencies and lock fields were preserved.
- Existing selected instance `304a3819f4544037b837b5b9a71ed702`, generation `poc.52`, activation `4fa09a704e6e48d9870904455fa5c747` remain unchanged. ProjectVersion, current-instance, last-known-good-instance, desired-state, activation record and selected instance manifest all retained their exact pre-delivery hashes. All named optional records were present. The prior Package inventory remains unchanged.

Baseline and original byte preimages are preserved under `.artifacts/deliveries/eebb46c-test8-01`, including `baseline.json`, `preimages/`, `old-package-before.json`, `delivered-files.json` and terminal `result.json`. Task-local `TEST8-DELIVERY-BASELINE.json` records the same prewrite bindings. `deliver-eebb46c-test8.ps1` is the dedicated task-owned execution script; the older clean-project script was not executed.

No Unity launch/close, UI, MCP/Provider/IPC/status probe, process scan/control, Install/Uninstall/Repair/Upgrade, runtime/control/lease write, Test7 access, re-export, commit/push or cleanup occurred. Existing installed runtime and retained evidence were preserved. Task delivery records remain uncommitted.

Next human step: manually open `G:/RiceProgram/Test/CodedbTest/CodedbTest_8` with the human-selected Editor, wait for compilation, then report compilation result and Manager state. Observe the initial state before choosing any Install or other mutation action. This delivery does not itself establish runtime readiness.
