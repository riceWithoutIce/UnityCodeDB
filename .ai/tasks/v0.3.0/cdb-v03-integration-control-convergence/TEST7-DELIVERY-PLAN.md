# Test7 poc.52 delivery plan

Prepared 2026-10-28. Status: awaiting delivery authorization and current Unity-close
confirmation. Script prepared/AST checked only; consumer files unchanged.

- Source: verified commit `9f76fd1ea56d22025f7720ba7af9f3ceba77332c` ZIP;
  SHA-256 `48d42451f5777747cf39c52a8e43c3216cebe963d81bba31ab7ecacb31a072e4`.
- Destination: `G:/RiceProgram/Test/CodedbTest/Packages/9f76fd1-poc52-integration-control/com.rice.ai-codedb`.
  Destination does not exist; refuse overwriting an existing directory.
- Project: `G:/RiceProgram/Test/CodedbTest/CodedbTest_7`.
- Current manifest and lock: `file:../../Packages/aa42718-poc51-f1-instance-root/com.rice.ai-codedb`.
- New manifest and lock: `file:../../Packages/9f76fd1-poc52-integration-control/com.rice.ai-codedb`.
- Read-only baseline: TEST7-DELIVERY-BASELINE.json, file hashes + pointer + instance.
  Package target currently poc.51, selected instance poc.50
  `baea00352bd94b55aebc05bd3eaed04a`, disk manifest state READY. This is not live Ready.
- Preserve old selected state and original HLSL B marker, version settings, registrations,
  runtime/failure evidence; no new project, no pointer surgery, no sample reset.

## Exact mutation and checks

1. Require current human Unity-closed confirmation; reject baseline drift before writes.
2. Back up manifest/lock exact bytes under checkout `.artifacts/deliveries/poc52-test7-01`.
3. Extract the approved ZIP to the new destination and verify all 955 file hashes;
   check single Package root, path containment, no redirected paths and exact generation.
4. Replace only the single CodeDB reference substring in each JSON file, preserve all
   unrelated bytes, reparse references and verify resolution. Check concurrent drift.
5. Recheck protected pointer, instance, sample/version files and ZIP hash, write receipt.
   Stop on first anomaly, preserve partial evidence; no automatic retry or reset.

Prepared entry: `deliver-poc52-test7.ps1 -UnityClosedConfirmed`.
No current Editor-close evidence has been inferred from disk or process inventory.
No Unity/desktop interaction, Install/Uninstall, MCP, config/registration rewriting,
process control, cleanup, new commit/push/tag/Release is included in this delivery.

## Human observation after delivery

After DELIVERY_PASS_NOT_ACTIVATED, ask the human to open the same Test7 using their
chosen Editor (project declares 2022.3.62f3), check compile and Manager state, and
return screenshot/output before clicking Install/Repair/Uninstall. Existing poc.50
selection must be classified by new backend; no automatic cross-generation upgrade
is assumed. An explicit migration-required state is distinguished from the previous
unexplained Needs attention failure. Freeze any next action from actual backend facts.

Delivery itself does not close original F01 live Manager buttons, F1 offline A-to-B,
full lifecycle, random exit hang, Play latency or formal MCP response attribution.
