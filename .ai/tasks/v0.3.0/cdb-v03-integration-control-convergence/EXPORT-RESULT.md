# poc.52 local frozen commit and exact artifact result

Date: 2026-10-28. User approved COMMIT-EXPORT-PLAN.md's local commit/export phase.
Result: PASS at local artifact / contract-isolated level. No consumer acceptance.

## Frozen identity

- Checkout: G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission.
- Branch: codex/install-quarantine-admission.
- Commit: `9f76fd1ea56d22025f7720ba7af9f3ceba77332c`.
- Message: `fix: converge integration control and explicit instance binding`.
- Exact staged scope: 97 paths = 84 reviewed Package paths + 13 task/design records.
  Other historical untracked records were excluded and preserved. No push/tag/Release.
- Package: `0.3.0-preview.5`; generation/sequence: `poc.52 / 52`.
- Generation manifest SHA-256:
  `b53deb86a3a908cd15cf5088069a53984527e729335b26d4979522d80f74ef91`.
- host-current SHA-256:
  `18644669089f6423857d376ccf9d320f0e8f06acc0d6267e1ec90890304d67b3`.
- Runtime contract SHA-256:
  `e8da93a6df9043be27ac0a450455aff770fef8eb7b49f2c981debe429c3d43c7`.

## Artifact

- Existing export route invoked once, from the frozen commit.
- ZIP: `.artifacts/x/9f76fd1/com.rice.ai-codedb.zip`.
- ZIP SHA-256: `48d42451f5777747cf39c52a8e43c3216cebe963d81bba31ab7ecacb31a072e4`.
- ZIP bytes: 5,154,396. Entries: 955. Uncompressed bytes: 19,201,042.
- Complete export output: `.artifacts/x/p52-export.log`.
- Commit-stage and exact-ZIP byte closure: each PASS, source_count=71, mismatch=0.
- Commit-stage and exact-ZIP production materializer read-only admission: each PASS,
  file_count=71; native VerifyOnly on flat and generation copies PASS.
- Every ZIP entry compared against both export stage and exact review extraction:
  955 matches, zero mismatches. `.artifacts/x/9f76fd1/zip-byte-equality.json`.

## Exact extracted consumer evidence

Task adapter: `verify-exact-artifact.mjs`. It redirects only harness import/Package
locations and its fixture parent; no assertions or product producers/consumers are
rewritten. Source and relocated harness hashes, compiler inputs and full logs retained.
Fixture roots stay under the original short checkout output to respect PS5 path limits.

- Extracted Editor + test assemblies: STATIC_COMPILE PASS. Pinned existing compiler,
  reference hashes and defines; `.artifacts/tests/candidate-handoff/integration-control-export-compile-01`.
- Extracted actual C# pure binding producer -> actual PS5/JS consumer + adapter probe:
  CONTRACT_ISOLATED PASS, 11 groups, `.artifacts/e/1cc865/result.json`.
- Extracted binding candidate/activated refusals and actual Coordinator CLI -> native
  daemon -> PS worker/builder: CONTRACT_ISOLATED PASS, 11 groups,
  `.artifacts/e/b88de9/result.json`. Synthetic Provider/Editor lease only; authenticated
  expected-lifecycle stop completed. No real Provider/Unity/MCP operation.
- Both fixtures' generation manifest hashes equal the extracted immutable generation;
  all 955 extracted file hashes unchanged after validation.
- Aggregate: `.artifacts/x/9f76fd1/contract-evidence/result.json`.
- One commit, one export, one exact-artifact evidence invocation; no replay or artifact
  repair. Existing broader public-materializer/classifier suites were not rerun.

## Recorded formatting warning and state

Staged `git diff --check` returned 2 for one extra blank line at EOF in generated
`poc.52/shared/codedb-strict-json.ps1`. Those bytes equal protected poc.51. They were
retained to preserve accepted immutable byte closure; no clean diff-check claim.
Staged manifest-bound hashes matched all 71 source entries before commit, with no
old-generation changes. Tracked worktree and index were clean after validation.
This result and task adapter are postcommit records, deliberately not auto-committed.

## Next boundary

Prepare separate Test7 delivery from this exact ZIP: retain its current old-selection
and failure state, freeze current references/identity, and confirm Unity is closed
before switching references. No consumer access or reference mutation happened here.
Then human-driven migration/removal/Fresh Install as backend plan requires, Ready,
original F01 Manager buttons, and original F1 Editor-offline HLSL A-to-B acceptance.
Do not claim current source/isolated evidence closes those live gates or existing
exit-hang, Play latency, long-duration stability or formal response-identity issues.
