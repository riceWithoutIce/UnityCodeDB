# Verification: bound observation cache

Status: **BLOCKED_REQUIRED_ASSEMBLED_L1**. The stable source was admitted for this single read-only review; this is not full source acceptance, Unity acceptance, delivery or release approval.

## Review identity and boundary

- Task: `cdb-v03-bound-observation-cache`; checkout `G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission`; base `9f76fd1ea56d22025f7720ba7af9f3ceba77332c`.
- Model/reasoning: inherited parent configuration, without an override. TASK records the user's UI confirmation as `gpt-6.1-sol / Max`; this child has no independent runtime tool attestation of the model/reasoning setting.
- Input: TASK.md, RESULT.md, INTERFACES.md, SOURCE-SNAPSHOT.json, the ten named changed source/test files, and their direct producer/consumer references and declared receipts. Coder was stopped before review.
- The ten implementation/test hashes still match SOURCE-SNAPSHOT.json. Review used changed-path diffs and direct references only; no broad audit or full suite.
- No Coder test was rerun and no targeted executable review test was run. No Unity, NUnit, UI, browser, MCP, real consumer/provider, installation action, process scan/control, generation, staging, commit or delivery was performed. The only review-owned write is this file.

## Findings, returned together for user disposition

### F01 — BLOCKER / P1: the frozen assembled L1 gate remains unfulfilled

Evidence: TASK.md:43 explicitly requires actual Node dispatch -> PowerShell classifier -> actual compiled C# reader/cache/Manager projection and states that isolated producer/consumer tests do not satisfy the gate; TASK.md:58 repeats the assembled receipt in the Definition Of Done. RESULT.md:23 and SOURCE-SNAPSHOT.json explicitly acknowledge that this execution was not run.

The inspected receipts support their declared narrower evidence classes: `integration-observe-bound-observation-03/result.json` is CONTRACT_ISOLATED, and its changed harness replaces the materializer with an environment echo (`test-codedb-project-supervisor.mjs:2962`), so it does not exercise the production classifier or C# reader. `integration-plan-bound-observation-03/result.json` is a separate HARNESS with synthetic dependency facts. `candidate-handoff/manager-compile-yy/result.json` is STATIC_COMPILE with `test_execution: 0`. None demonstrates Starting -> Ready, expiry -> fresh Ready, interleaving/foreign rejection, or retained terminal/action behavior through the assembled production path.

Impact: the task's central promise is precisely the connection between independently passing layers, so these receipts cannot close the required acceptance gate. This is an evidence blocker, not a claim that source execution failed. The Coder disclosed the limit correctly. Keep the gate open until the user dispositions the missing evidence or separately authorizes an executable bounded environment; this reviewer did not substitute new tests or live acceptance.

### F02 — FOLLOW-UP / P2: newer management classifications are suppressed after runtime evidence has been cached

Evidence: `AICodedbIntegrationObservation.cs:39` rejects a replacement with null RuntimeSnapshot whenever the installation/compatibility/instance/activation are unchanged. The actual classifier deliberately returns no runtime evidence when a prerequisite becomes missing (`codedb-integration-control.ps1:108-114`) or configuration is missing (`codedb-instance-engine.ps1:5024-5034`). `RefreshIntegrationStatusAsync` submits that fresh backend classification to this same gate (`AICodedbEditorLifecycle.cs:1573-1583`).

Concrete sequence: accept Ready or Starting for the current instance with a runtime snapshot; then remove a prerequisite or make registration non-current while leaving the selected instance/activation unchanged. The backend's new MissingPrerequisite/NeedsAttention observation is well formed but CanReplace returns false. The lifecycle therefore retains the old product instead of publishing the current backend result; Manager may eventually expire Ready to generic Starting, while the specific new management condition remains hidden. Strict Ready freshness is still preserved, so this is not an indefinitely fresh Ready claim.

Disposition suggestion: preserve runtime high-water information separately from acceptance of newer authoritative management facts; add this exact transition to the eventual assembled evidence. No repair was made or requested from Coder.

### F03 — FOLLOW-UP / P2: retaining terminal presentation removes the observation ordering cursor

Evidence: `TryPublishIntegrationObservation` orders against `_cachedLifecycleProductStatus.Observation` at `AICodedbEditorLifecycle.cs:2717`, then may replace that product with `terminal.ToProductStatus()` at lines 2725-2726. A terminal's stored product is reconstructed without Observation at lines 4478-4487. The next publication consequently calls `CanReplace(null)`, which accepts immediately (`AICodedbIntegrationObservation.cs:31`), although the paired cached runtime snapshot may already be newer.

Concrete interleaving: retain a valid terminal at owner revision 5; accept a newer Starting observation at revision 10 while preserving the terminal headline; then finish an older in-flight Ready observation at revision 8. The missing cursor bypasses the revision-10 rejection, and ShouldClearTerminalConvergenceFailure considers revision 8 newer than terminal revision 5 (`AICodedbEditorLifecycle.cs:3049-3066`). Within freshness limits, the old Ready can clear the terminal and replace the newer accepted runtime evidence. The existing same-owner terminal rule alone does not preserve the latest accepted observation's order.

Disposition suggestion: retain the accepted observation/high-water cursor independently of terminal presentation and verify this exact ordering case. This is a static path finding, not a reproduced Unity/runtime failure; no repair was made or requested from Coder.

## Source observations and evidence limits

- Node now clones the public status before awaiting the classifier and returns that same paired status. PowerShell schema 2 echoes the exact operational document, while absent evidence remains NOT_EVALUATED.
- The C# reader validates the strict field set and pairs identities, owner epoch, lifecycle, supervisor, selection, runtime id/revision/time and classification against the authenticated returned snapshot. Ready still requires an authenticated core-ready pair. Bridge validation rejects incomplete observation output.
- Ordinary accepted observations are published under one lifecycle lock, and standalone Bridge/reconnect snapshots no longer replace one member of that tuple. Manager periodic and post-command observations use the backend integration path. Completed Warning remains action history instead of replacing the current product headline.
- Removal preflight remains separately obtained, preserves the observation reference, and does not re-age readiness. Existing authenticated terminal clear rules remain present, subject to F03's cursor loss.
- The observed changed paths remain within the task allowlist. Existing unrelated untracked records remained present in the status snapshot; review did not open or modify protected consumer projects, immutable generations, configuration or Git state. No packaging byte-closure acceptance is claimed.
- L0 / isolated harness / static compilation remain Coder-declared and receipt-inspected evidence. Unity/NUnit execution, real provider/MCP/UI, Test7/Test8, lease-loss cause, packaging and release gates remain open. This review does not infer that Unity was necessary or sufficient to satisfy every possible isolated assembled harness; it records the actual missing gate.

Review complete. Findings are returned once to the parent/user for disposition. No automatic repair, expanded audit or additional acceptance run is authorized by this report.
