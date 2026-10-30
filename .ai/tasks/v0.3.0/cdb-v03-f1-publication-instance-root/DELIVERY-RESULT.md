# poc.51 / Test7 delivery

Date: 2026-10-28. Result: `DELIVERY_PASS_NOT_ACTIVATED`.
Authority: previously approved delivery plus current human confirmation that
CodedbTest_7 Unity is closed and delivery may proceed.

- Commit: `aa427186371348aba2f91f2e8b320006557c4afe`.
- Package: `0.3.0-preview.5`, generation `poc.51`.
- Delivered to:
  `G:/RiceProgram/Test/CodedbTest/Packages/aa42718-poc51-f1-instance-root/com.rice.ai-codedb`.
- Frozen ZIP SHA-256:
  `6783031eb5da7a7a5ce2a5819857aa8f996c20dae46f626371ee895557c08c63`.
- Generation manifest SHA-256:
  `469aa9eec66a7585bcb6aea956dd62b3faa254fc7d25541ddfca0994a8bc0776`.
- All 906 delivered files match the verified exact ZIP extraction.
- Only the unique CodeDB reference in each of Test7 manifest/lock was replaced:
  `file:../../Packages/aa42718-poc51-f1-instance-root/com.rice.ai-codedb`.
  Other bytes were preserved. Both references resolve to the delivered folder.
- Preimages and machine receipt:
  `.artifacts/deliveries/poc51-test7-01/preimages/Packages/` and `result.json`.
- Manifest SHA-256 after:
  `a419775879cda8e719a16d67cf498318da5d11fe6f1a607dcf9c7ab3a4e0d1a0`.
- Lock SHA-256 after:
  `55950f38d42eb14ddb044432960658fe3d709e2a8f965162893a2cfc5c8d7903`.
- Existing HLSL probe stayed at the original poc.50 B marker, SHA-256
  `71b7468a2c2ab946e103818d860dd5711b3644fd000f7f7b12db7d9d27157e6d`.
  ProjectVersion.txt unchanged. No runtime, index, activation, historical Package
  or failure-evidence writes were performed.

Execution: once; no retry. Unity starts 0; Install calls 0; MCP calls 0.
No desktop control, process control, cleanup, push or release publication.
Windows PowerShell decoded the receipt's embedded Chinese confirmation string
incorrectly from the BOM-less script. The original receipt is retained; the
actual human confirmation is the current chat reply: "已关闭，可以交付".
This metadata encoding issue did not affect paths, hashes or delivery bytes.

Next: user manually opens Test7 in their selected Unity Editor, then reports
compilation and Manager state. Do not infer active poc.51 from reference delivery.
Do not click Install/Repair/Restart/Uninstall until the opening result is aligned.
Real candidate activation and bounded A-to-B startup acceptance remain unrun.
