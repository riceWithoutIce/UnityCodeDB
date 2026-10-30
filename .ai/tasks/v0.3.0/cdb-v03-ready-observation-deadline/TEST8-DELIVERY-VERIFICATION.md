# Test8 exact disk delivery verification

Date: 2026-10-29. Status: PASS / DISK_REFERENCE_AND_PROTECTION_CLOSURE.
Findings: none within this single delivery review. The writer was stopped before
review. This report is the only file written by Verifier. No consumer/source/
script edits, suite reruns, Unity/UI/MCP/Provider/IPC/status calls, process scans,
runtime/control/lease writes or Install/Repair operations were performed.

## Reviewed identities and authorization

Project: `G:/RiceProgram/Test/CodedbTest/CodedbTest_8`.
Source commit: `3beb2c7ff35ce2159273a5f795b6f2e54ff427fb`.
Exact ZIP SHA256:
`bec072f45371b049c8d20b3bee75ce39db3a8e343ccd65c94765cff6c11a54b5`.
New Package:
`G:/RiceProgram/Test/CodedbTest/Packages/3beb2c7-poc52-ready-observation/com.rice.ai-codedb`.
Both references:
`file:../../Packages/3beb2c7-poc52-ready-observation/com.rice.ai-codedb`.

The fresh human instruction was `已关闭，授权切换`, as recorded in the parent
conversation and the plan. The original baseline's mojibake authorization
literal remains preserved. Both authorization supplements contain the exact
text and have identical recorded hashes. Script inspection confirms this
literal is only assigned to baseline evidence; no path, predicate, reference
replacement or byte assertion depends on it. The encoding issue does not remove
the user's direct authorization or affect the disk operation. No rerun occurred.

## Independent read-only closure

- All 20 TEST8-DELIVERY-SNAPSHOT record hashes match, including script, baseline,
  result, original log, supplements, inventories and retained preimages. The
  source ZIP still has its exact reviewed hash.
- Current new Package inventory has exactly 955 files. Every hash matches the
  exact artifact inventory and delivered-files.json, with no extra/missing file.
- Current manifest.json and packages-lock.json each parse to the one expected
  CodeDB reference and resolve to the new Package directory. Their preimage
  hashes match baseline. Inverse replacement produces byte-for-byte preimage
  equality for both files, preserving unrelated JSON text/encoding/line endings.
- All six protected records are currently present and byte-identical to their
  preimages and frozen hashes: ProjectVersion, current-instance, last-known-good,
  desired-state, activation and the selected instance manifest.
- The old eebb46c Package has 956 files; current hashes match the full prewrite
  inventory. The old before/after inventory receipts are byte-identical.

The delivery script checks containment/reparse ancestors, absent output/receipt
roots, ZIP root/traversal/duplicates/symlinks and stream hashes before extraction;
it rechecks protected/reference hashes around the write and stops on failure.
The terminal receipt records one extraction/reference-switch attempt, completed
readback/protection checks and no retry/rollback/cleanup. No broader artifact or
source review was reopened here.

## Preserved binding

Current instance: `304a3819f4544037b837b5b9a71ed702`.
Activation epoch: `4fa09a704e6e48d9870904455fa5c747`.
Generation: `poc.52`; Package version: `0.3.0-preview.5`.
Runtime contract SHA256:
`e8da93a6df9043be27ac0a450455aff770fef8eb7b49f2c981debe429c3d43c7`.

Read-only checks confirm project identity, selected manifest hash/instance/
generation, last-known-good instance/epoch, committed activation's instance/
epoch/manifest binding and the new Package's version/contract/generation agree.
These are retained disk bindings; no new activation, generation or runtime
repair was performed or inferred.

## Remaining gate and stop

This PASS establishes exact disk reference delivery and protected-byte closure.
It does not establish an already-running daemon's code replacement, native Unity
import/compilation, current Ready, initial-open/reopen/Play acceptance, lease
continuity, MCP or release acceptance. Those gates remain NOT_RUN.

The next human-owned step is to open this exact Test8 project with the selected
Editor and report compilation plus the initial Manager state before any mutation
action. Stop at the first anomaly; later reopen/Play checks are separate. Verifier
did not launch the project and has stopped.
