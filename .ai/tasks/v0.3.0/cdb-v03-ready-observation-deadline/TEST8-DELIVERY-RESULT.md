# Test8 exact candidate disk delivery

2026-10-29. Status: DELIVERY_PASS_REFERENCES_SWITCHED_RUNTIME_UNCHANGED /
WRITER_STOPPED / DELIVERY_REVIEW_PENDING. No live acceptance is implied.

Fresh human confirmation was “已关闭，授权切换”. One task-owned script executed
once, with no retry/rollback/cleanup. Its receipt root is
`.artifacts/deliveries/3beb2c7-test8-01`. Fresh current/instance/activation and
reference hashes were read and frozen before copying or switching; historical
delivery baselines were not used as current facts.

Source candidate: `3beb2c7ff35ce2159273a5f795b6f2e54ff427fb`, Package
`0.3.0-preview.5`, generation `poc.52`. Exact ZIP SHA256:
`bec072f45371b049c8d20b3bee75ce39db3a8e343ccd65c94765cff6c11a54b5`.
All 19 artifact receipt hashes, artifact review PASS, ZIP identity and all 955
ZIP entry stream hashes were checked before consumer writes. Absolute output
containment, existing ancestor reparse safety, entry traversal/duplicates/
symlinks, absent new destination and absent receipt root were checked.

New Package:
`G:/RiceProgram/Test/CodedbTest/Packages/3beb2c7-poc52-ready-observation/com.rice.ai-codedb`.
All 955 delivered files match the reviewed exact artifact inventory, with no
extra file. Both Test8 JSON references now resolve there:
`file:../../Packages/3beb2c7-poc52-ready-observation/com.rice.ai-codedb`.

Only the CodeDB reference string in `Packages/manifest.json` and
`Packages/packages-lock.json` changed. Prospective JSON, prewrite concurrency
hashes, readback and inverse-replacement byte equality all passed. UTF8 bytes,
line endings and unrelated JSON text were preserved. Both preimages remain in
the delivery receipt directory.

Fresh retained selection:

- Instance: `304a3819f4544037b837b5b9a71ed702`.
- Activation epoch: `4fa09a704e6e48d9870904455fa5c747`.
- Generation: `poc.52`; runtime contract SHA256
  `e8da93a6df9043be27ac0a450455aff770fef8eb7b49f2c981debe429c3d43c7`.

ProjectVersion, current-instance, last-known-good-instance, desired-state,
activation and selected instance manifest were all present and retained exact
bytes. Their hashes were checked again immediately before reference writes and
afterward. Existing activation/current/instance binding matched this candidate's
generation/contract; no activation repair was attempted. The old eebb46c Package
and all its 956 files were retained unchanged. Source ZIP remained unchanged.

The baseline's Chinese authorization literal is mojibake because Windows
PowerShell 5.1 read a UTF8-without-BOM script. The original baseline and log are
preserved. `TEST8-DELIVERY-AUTHORIZATION.json` and the receipt's
`authorization-text-supplement.json` record the exact human text separately.
This literal was evidence text only; paths, replacement bytes and validation
were ASCII/data-driven and unaffected. No script or delivery rerun occurred.

No Unity/UI/CUA/MCP/Provider/IPC/status call, process scan/control, runtime/control/
lease write, Install/Repair/Upgrade/Uninstall, Test7 operation, commit, export,
push/tag/release or cleanup occurred. The switch establishes disk reference
delivery only; it does not prove already-running daemon code replacement,
native Unity import/compilation, Ready or Play/reopen acceptance.

Receipts include `baseline.json`, reference/protected preimages,
`old-package-before.json`, `old-package-after.json`, `delivered-files.json` and
terminal `result.json`. `TEST8-DELIVERY-SNAPSHOT.json` binds these records, script,
baseline, authorization supplement and log. Writer stopped before read-only
delivery review; no Verifier was started. Human opening/acceptance is the next
separate gate after that review.
