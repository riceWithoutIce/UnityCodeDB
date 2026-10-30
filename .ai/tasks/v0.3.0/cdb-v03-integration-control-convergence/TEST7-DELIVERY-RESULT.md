# Test7 poc.52 delivery result

Date: 2026-10-28. User grant: `unity 已经关闭 同意授权`.
Result: DELIVERY_PASS_NOT_ACTIVATED. Delivery script invoked once; no replay.

- Source commit: `9f76fd1ea56d22025f7720ba7af9f3ceba77332c`.
- Package/generation: `0.3.0-preview.5 / poc.52`.
- ZIP SHA-256: `48d42451f5777747cf39c52a8e43c3216cebe963d81bba31ab7ecacb31a072e4`.
- Project: `G:/RiceProgram/Test/CodedbTest/CodedbTest_7`.
- Delivered Package:
  `G:/RiceProgram/Test/CodedbTest/Packages/9f76fd1-poc52-integration-control/com.rice.ai-codedb`.
- All 955 extracted file hashes match the verified ZIP extraction.
- Manifest and lock now both reference:
  `file:../../Packages/9f76fd1-poc52-integration-control/com.rice.ai-codedb`.
- Original manifest and lock backed up and byte-verified. Independent postcheck
  confirmed only the approved reference substring changed; unrelated bytes preserved.
- Pointer, instance manifest, original B-marker HLSL sample and Unity version file
  retain their preflight hashes. Selected instance remains
  `baea00352bd94b55aebc05bd3eaed04a / poc.50`; epoch unchanged.
- Unity starts=0, Install calls=0, MCP calls=0; no UI/process/config/registration
  control, cleanup, commit, push or Release.

## Evidence

- `.artifacts/deliveries/poc52-test7-01/result.json`.
- `.artifacts/deliveries/poc52-test7-01/file-manifest.json`.
- `.artifacts/deliveries/poc52-test7-01/preimages/Packages/`.
- `.artifacts/x/p52-test7-delivery.log`.

The outer shell wrapper incorrectly tested `$LASTEXITCODE` after a pure PowerShell
script, where its value was null, and reported a failure after successful completion.
The retained delivery terminal receipt already says DELIVERY_PASS_NOT_ACTIVATED.
Read-only independent postchecks of both reference postimages, exact replacement
bytes and protected hashes passed. No second delivery attempt or rollback occurred.

## Human handoff

Open the same Test7 manually using the human-selected Editor. First report compile
result and Manager state, including migration/attention text, before clicking Install,
Repair or Uninstall. Current delivery does not activate poc.52 and does not establish
Ready. The preserved poc.50 selection is intentional input for migration assessment.
No automatic upgrade, runtime reset or new-project substitute was performed.
