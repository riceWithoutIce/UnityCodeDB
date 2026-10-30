# F1 poc.51 frozen export

User authorized exact commit/export and subsequent Test7 delivery/real A-to-B
acceptance on 2026-10-28. Delivery requires current confirmation that Unity is
closed; no desktop control or Unity launch is included here.

- Commit: `aa427186371348aba2f91f2e8b320006557c4afe`
- Generation: `poc.51`; Package: `0.3.0-preview.5`
- Generation manifest SHA-256:
  `469aa9eec66a7585bcb6aea956dd62b3faa254fc7d25541ddfca0994a8bc0776`
- ZIP: `.artifacts/tests/cdb-v03-f1-publication-instance-root/export-aa42718/com.rice.ai-codedb.zip`
- ZIP SHA-256:
  `6783031eb5da7a7a5ce2a5819857aa8f996c20dae46f626371ee895557c08c63`
- ZIP bytes: 4,895,755; Package files: 906; uncompressed bytes: 18,578,799.
- Commit-derived Package closure and production admission: PASS, 65 sources,
  zero mismatches. Exact ZIP extraction closure/admission: independently PASS.
- All 906 ZIP entry hashes match both export extraction trees.
- Machine-readable receipt: export directory `receipt.json`.

The export command ran once. Its final stdout was not retained across session
polling. The exact ZIP extraction validator was run independently once to establish
the missing final gate; the export was not repeated.

`git diff --cached --check` reported one extra blank line at EOF in generated
`poc.51/shared/codedb-strict-json.ps1`. It is byte-identical to protected poc.50
and was retained to preserve canonical generation closure. This is a formatting
warning, not a claimed clean diff-check result. No Package bytes changed after
the accepted source snapshot. Unrelated untracked task records were excluded
from the commit.

## Prepared delivery

- Destination:
  `G:/RiceProgram/Test/CodedbTest/Packages/aa42718-poc51-f1-instance-root/com.rice.ai-codedb`
- Reference:
  `file:../../Packages/aa42718-poc51-f1-instance-root/com.rice.ai-codedb`
- Use the verified ZIP, refuse an existing destination, and compare every file.
- Preserve original Test7 manifest and lock with hashes before changing only
  their CodeDB reference. Preserve existing probe and runtime/failure evidence.
- Read-only preflight confirmed current references still select
  `422507c-poc50-s45-f1-f2`; existing probe is the original poc.50 B marker.
  This is a reference preflight, not evidence that Unity is currently closed.
- Do not reset the probe or modify activation pointers as part of delivery.
  Freeze actual post-activation candidate identity and A/B sample steps before
  real acceptance; old poc.50 acceptance is not poc.51 evidence.

Next prerequisite: human confirms Test7 Unity currently closed. Then complete
the already-authorized delivery, with human open/activation and bounded client
acceptance handled at their declared boundaries. No push/tag/Release occurred.
