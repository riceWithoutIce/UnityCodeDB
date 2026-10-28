# Result: cdb-v03-f1-publication-instance-root

## Outcome

`COMPLETE / FOCUSED_SOURCE_REPAIR_PASS`

The Supervisor now passes both `RICE_CODEDB_UNITY_ROOT` and the selected
`RICE_CODEDB_INSTANCE_ROOT` when launching the Coordinator. This binds the
Coordinator and adapter worker to the same instance directory used by snapshot
validation. This repairs the missing environment handoff responsible for the
observed selected-instance versus legacy-public publication mismatch.

## Changed files

- `com.rice.ai-codedb/Tools~/codedb-project-supervisor.mjs`
- `com.rice.ai-codedb/Tests~/test-codedb-project-supervisor.mjs`
- `com.rice.ai-codedb/Tests~/test-codedb-adapter-snapshot.mjs`
- canonical successor metadata and generation `poc.51`

## Validation

- S42 fixture: PASS, 7 contract scenario groups; actual child starts 0. The
  final fixture asserts the shared environment builder and the exact launch
  environment. Receipt:
  `.artifacts/tests/s42-readiness/env-forwarding-fix-05/result.json`
- Node syntax: PASS for changed source/test and poc.51 Coordinator/worker.
- Package path provenance: PASS.
- Canonical Package closure and production admission: PASS; poc.51 manifest
  SHA-256 `469aa9eec66a7585bcb6aea956dd62b3faa254fc7d25541ddfca0994a8bc0776`.
- Independent targeted review: `ACCEPT_SCOPED_SOURCE`; no in-scope findings or
  adjacent regression. Review confirmed `runChild` merges the selected
  instance environment and that poc.50 remains byte stable. Final S42 receipt
  SHA-256: `31f4cfd80bccfe0eb51591d8abbc3c8ecf0d343789e703b2a9227cbf70d859b3`.
- New startup-boundary isolated integration (actual Supervisor function +
  runChild -> Coordinator start/native launch -> PS worker/builder, controlled
  selected context/null operation evidence/initial absent status; synthetic
  Provider and Editor demand):
  - missing root variables: PASS, `.artifacts/t/a74e14/result.json`;
  - foreign instance and wrong Unity root: PASS,
    `.artifacts/t/3aaa0a/result.json`.
  Each produced exactly one new B snapshot in the selected instance. Foreign
  and legacy sentinel inventories and inherited environment stayed unchanged.
  Each used authenticated Coordinator stop. Input manifests bind Node, PS,
  native executable, production source hashes and child-local TEMP/TMP.
- Nearest existing poc.51 consumer regressions: Coordinator missing/legacy/
  auxiliary-loss 3 groups PASS (`.artifacts/t/26da0b/result.json`); Ensure current/
  auxiliary-loss 2 groups PASS (`.artifacts/t/87012a/result.json`). These scenarios
  explicitly inject instance context and do not replace the new startup checks.
- The intermediate S42 `env-forwarding-fix-04` assertion failed because VM
  objects have a different prototype under deepStrictEqual. It was corrected
  to primitive field assertions; product bytes were unchanged by that fixture
  correction. Earlier receipts were retained, not overwritten.

## Limits

No real Unity, machine Provider or MCP validation ran after the repair. The new
integration uses extracted production startup functions with a controlled context;
it is not a full Supervisor CLI/admission or real Unity acceptance. The Test7 A→B failure
remains the original real-environment evidence; a fresh consumer delivery and
real A→B reopen acceptance are required before closing F1 in that evidence
class. No commit or export was performed.

## Handoff

- Current task: cdb-v03-f1-publication-instance-root
- Current status: COMPLETE / focused source repair pass
- Next notification: WAITING_FOR_REVIEW_AND_DELIVERY_DECISION
- Next action: authorize exact commit/export, then deliver poc.51 and run fresh
  real A→B acceptance as separate risk-boundary operations
