# Test8 poc.52 clean-install delivery result

Date: 2026-10-28. User authorization: approved after confirming Unity closed.
Result: `DELIVERY_PASS_NOT_ACTIVATED`.

- Project: `G:/RiceProgram/Test/CodedbTest/CodedbTest_8`.
- Source commit: `9f76fd1ea56d22025f7720ba7af9f3ceba77332c`.
- Package/generation: `0.3.0-preview.5 / poc.52`.
- ZIP SHA-256: `48d42451f5777747cf39c52a8e43c3216cebe963d81bba31ab7ecacb31a072e4`.
- Destination: `G:/RiceProgram/Test/CodedbTest/Packages/9f76fd1-poc52-clean-install/com.rice.ai-codedb`.
- All 955 package files were extracted and hash-verified.
- `Packages/manifest.json` and `Packages/packages-lock.json` received only the new
  local CodeDB dependency/lock entry; existing bytes were preserved.
- Before delivery, Test8 had no CodeDB reference and no `AIWork/.runtime/codedb`.
- ProjectVersion and all preflight files remain unchanged.
- Unity starts=0, Install/Uninstall calls=0, MCP calls=0.

## Preserved first attempt

The first prepared invocation failed while parsing the prospective manifest because
the inserted dependency lacked the required comma. It failed before the receipt and
before any consumer write; baseline checks confirmed both Test8 JSON files and the
destination were unchanged. The insertion was corrected and JSON plus unrelated-byte
checks passed before the single successful delivery invocation.

## Evidence

- `.artifacts/deliveries/poc52-test8-01/result.json`
- `.artifacts/deliveries/poc52-test8-01/file-manifest.json`
- `.artifacts/deliveries/poc52-test8-01/preimages/Packages/`
- `.artifacts/x/p52-test8-delivery-corrected.log`
- `.artifacts/x/p52-test8-preflight-failure.json`

## Next human step

Open Test8 manually with the declared Unity Editor and report compile result and
Manager state. It should be a clean-install baseline; do not infer activation from
the disk delivery. Wait for that report before clicking Install.
