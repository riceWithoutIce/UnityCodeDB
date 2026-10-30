# poc.50 / Test7 stage-1 delivery result

Date: 2026-10-28. Status: DELIVERY_PASS_NOT_ACTIVATED.
Authority: User explicitly approved exact stage-1 delivery and confirmed Test7
Unity closed. Only the approved Package copy, dependency reference replacements
and HLSL probe were written to the target; Unity/Install/MCP were not executed.

Source commit: 422507ce75eaf7153ba8752360e0695f05d470bd.
ZIP SHA-256: 5653b1e4bd5ea0e7780e08305b44c6c45cc608aa9e81943159f14f258037be3d.
Delivered root: G:/RiceProgram/Test/CodedbTest/Packages/422507c-poc50-s45-f1-f2/com.rice.ai-codedb.
All 872 Package files match frozen exact extraction; zero byte mismatches.
Generation manifest: fd1df641fe83a5ed559121a0a8e38b3ed6c9c417214f5a24254d12f0df330fab.

Test7 manifest and packages-lock now reference
file:../../Packages/422507c-poc50-s45-f1-f2/com.rice.ai-codedb.
Only the unique old reference was replaced, preserving every other byte.
Original manifest/lock bytes and hashes are retained under
.artifacts/deliveries/poc50-test7-01/; no automatic rollback or cleanup authorized.

New sample: Assets/CodeDBValidation/CodeDBPoc50OfflineProbe.hlsl.
106 bytes UTF-8/LF; line 3: // CODEDB_V03_POC50_TEST7_A_20261028.
SHA-256: dd6cc0a349caca06faf74db89e48709a51215455345a7c5e31331fe07b04e87f.
No .meta manually created; normal Unity import owns it.

Current pointer unchanged, still poc.48 / 6f4f6d7fe6a2471a8ee19f62b5fed70a.
Pointer SHA-256: b1e5872dac6940f611f07bb6e120d0b3cff2ec0309607c739f1a21f35963659b.
This is successful delivery, not proof of active poc.50 or loaded Editor code.

Machine receipt: .artifacts/deliveries/poc50-test7-01/result.json.
Receipt SHA-256: 938c1748594c0c6a98beeeaa0c48e32f59f9c82b63c0e4afdcefea8a4d2b0f28.
Execution: one delivery, zero retries, no failure. No external process control,
runtime/index edits, old instance deletion, test calls, commit/push or publication.

Next: human chooses Editor and opens Test7, reports compilation and Manager state.
Do not click Install/Repair/Restart/Uninstall yet; first inspect the observed state
and confirm the single supported activation action. Real query stages remain unrun.
