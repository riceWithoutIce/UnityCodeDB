# Diagnostic Package delivery preparation

Date: 2026-10-23. Status: PATH_GATE_PASS / CORRECTED_IPC_FIXTURE_PASS /
EXACT_COMMIT_PASS / EXPORT_FAILED_STOPPED / NO_CONSUMER_DELIVERY.
This proposal preserves the three-test human PASS and records a distinct
delivery prerequisite failure. No commit, export or consumer switch occurred.
The path/fixture prerequisite has since been closed by the separately approved
corrected test attempt below. The exact commit/export-only approval request is
[COMMIT-EXPORT-REQUEST.md](COMMIT-EXPORT-REQUEST.md), with frozen candidate
[COMMIT-CANDIDATE.json](COMMIT-CANDIDATE.json). Consumer switching remains outside
that request.
The user subsequently approved the exact commit/export-only request. Commit
`e642737e3ca253e6b591d0a117a43fc6ca675a51` contains the frozen four files.
Its export stopped because the original byte-closure validator could not
resolve Get-FileHash. No ZIP or consumer switch occurred. See
[COMMIT-EXPORT-RESULT.md](COMMIT-EXPORT-RESULT.md) for effects and stop boundary;
the proposal below preserves its preparation history.

## Candidate boundary

Checkout: `<repository-root>/.worktrees/cdb-identity-handoff-heartbeat-followup`.
Base: `61dcd26383c42766763eca2b885b159725b2f7dc`, detached HEAD.
Frozen three-file hashes are in
[DIAGNOSTIC-SLICE-RESULT.md](DIAGNOSTIC-SLICE-RESULT.md).
The user-approved correction adds exactly one test script to the future
commit allowlist: `com.rice.ai-codedb/Tests~/test-codedb-supervisor-ipc-diagnostics.ps1`,
SHA-256 `ba386c74116a29458169b9a9dab1592a0788ed999ead831ba9b2e2160ec9020a`.
The four files are the complete proposed source/test commit scope.
The proposed future branch is `codex/lifecycle-evidence-diagnostics`; its creation
and one exact named-file commit would be part of a later approved delivery.
Proposed commit subject: `Record bounded reconcile diagnostic evidence`.

Exclude existing payload differences, validation ProjectSettings whitespace
changes, generated untracked test meta, and task records from this product-only
commit. Preserve them in place. Do not use whole-tree staging or discard them.

Package version remains `0.3.0-preview.5`; generation remains `poc.44`. This is
an internal diagnostic candidate identified by source commit and archive hash,
not a new public release or a mutation of an immutable generation.

## Changed-record consumer boundary

Record: `AICodedbLifecycleEvidenceDocument`, schema 1 with added integer/string
fields. Producer: EvidenceCounter.Capture, serialized by
AICodedbLifecycleEvidence.PersistAndEmit through JsonUtility.ToJson to the
existing SessionState key and CODEDB_S12_EVIDENCE log prefix.
Runtime reader: GetCounter -> JsonUtility.FromJson of the same document type
-> EvidenceCounter.Restore. Additions are optional for old records. Lifecycle
is the instrumentation caller; no readiness/admission decision consumes these
new fields. Existing offline timeline analysis selects named fields from JSON
and does not currently project the additions. Extending that observer is a
separate bounded observation preparation step, not a condition to change product
state behavior. Human-confirmed focused tests cover counters, epoch reset and
existing post-admission restore; full old-JSON round-trip execution is unproven.

## Mandatory preflight failure

Command, run once from the task checkout:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File com.rice.ai-codedb/Tests~/test-codedb-package-boundary.ps1 -PathProvenanceOnly
```

Exit 1. Error: `Package contains a machine-local absolute path:
Tests~/test-codedb-supervisor-ipc-diagnostics.ps1`.
Line 185 passes a fixed drive-root path into IpcExchangeDiagnostic as a negative
redaction input. This file matches the accepted base byte-for-byte; no new
diagnostic-slice edit caused it. The test intentionally uses invalid/private
input; the finding is the fixed-path fixture conflicting with Package path
provenance, not evidence of an actual secret disclosure.

The existing workflow requires the focused gate for Package text changes and
does not exempt synthetic drive literals. Stop here: no exception, rule
weakening, literal hiding through concatenation, replacement harness or retry.

## Minimum proposed correction, requiring scope agreement

Change only `Tests~/test-codedb-supervisor-ipc-diagnostics.ps1`: derive the
negative path input from its already-owned `$run` fixture root and pass it into
SafeFields as an argument. Keep the quote/newline/private-string rejection
intent and all existing redaction assertions. Do not alter the production
transport, timeouts or output schema. The existing harness already has a
repository-owned run root and TEMP/TMP redirection; add no environment class.

After separately agreeing that correction, use one corrected path-provenance
attempt and one focused existing IPC-diagnostics harness run in its supported
PowerShell 7 environment. Stop on failure and classify it; no substitute compiler
or unchanged test replay. Revise the exact commit allowlist/hashes to include
that script only if its correction and focused evidence pass. The three unchanged
Unity tests need not be repeated for a PowerShell-test-only correction.

## Authorized correction attempt — terminal result

The user approved the proposed minimal path correction with “这个路径需要修改
批准修改”. Only the IPC test script was changed: SafeFields accepts the existing
owned fixture path, and the original quote/newline suffix and assertions were
retained. No production file was changed by this correction.

- Corrected PathProvenanceOnly run: PASS, exit 0, including existing helper
  projection and caller-binding checks.
- One `pwsh.exe -NoProfile -File
  com.rice.ai-codedb/Tests~/test-codedb-supervisor-ipc-diagnostics.ps1` run:
  FAIL, exit 1, after 21 successful checks. PowerShell 7.6.5 / .NET 10.0.11.
- Failure: `Malformed fields omitted without serializing sensitive input`.
- Receipt: `<task-checkout>/.artifacts/tests/s42-ipc-diagnostics/0befec0ad13e403c815c338810dd83f3/receipt.json`.
- Receipt SHA-256: `bd8b7b9f9c312a7dbe84c8ba1b204899c8ffd55e4afc74bd58d9095d32232088`.
- Corrected script SHA-256: `bedd602aca0ecd31484603357a5ad776ad520d5cd0df1687016f6c667bec99d6`.
- Named-file diff checking: PASS. The original three diagnostic-slice hashes
  were re-read and remain unchanged; their human EditMode PASS is retained.

Classification: TEST_FIXTURE_INPUT_EXPECTATION_MISMATCH. The replacement
command input is 163 characters in this run. Production SafeCode first returns
`not_provided` for values longer than 64, before checking invalid characters;
the existing short malformed-input assertion requires `omitted`. The correction
did not account for that established precedence. This is not a missing runtime,
product regression or permission to relax the production bound. Source inspection
supports this classification; the actual safe-field response is not separately
captured in the receipt, so no raw response is invented here.

No rerun or further code correction followed the failure. Preserve both prior
path-gate failure and this fixture receipt. The one-attempt envelope is consumed.

Proposed next correction, requiring a new bounded agreement: retain a short
malformed input derived relative to the owned fixture root for the original
`omitted` assertion, and separately cover the owned absolute input with the
existing length-first semantics (`not_provided` above 64, otherwise `omitted`).
Both must reject private content. Keep production code and all original
assertions; do not shorten the task checkout, add an alternative harness, or
change global environment state to make the sample fit. No Unity test rerun is
needed for this test-only change. Delivery remains unready until corrected
fixture evidence passes.

## Separately approved corrected test attempt — PASS

The user approved the next correction and one validation with “批准这次测试”.
The script now derives both the absolute negative-input path and its short
relative form from the existing owned run root. The short form retains all
original malformed-field assertions; a fourth SafeFields case checks the full
path against the existing length-first classification and verifies absence of
private path/string content. No production code or environment was changed.

Each command ran once after this correction:

- PathProvenanceOnly: PASS, exit 0; canonical helper projections and caller
  bindings also passed.
- Existing PowerShell 7 IPC-diagnostics harness: PASS, exit 0, 91 checks.
  PowerShell 7.6.5 / .NET 10.0.11. The raw receipt records outcome PASS and
  sanitized safe-field responses. Short malformed command is `omitted`; the
  owned full path in this run is `not_provided`. Original timeout, cancellation,
  method-group compatibility, correlation and transport checks passed.
- Named-file diff checking: PASS. The three diagnostic-slice source hashes
  remain unchanged; their earlier human EditMode PASS is retained, not rerun.

Receipt: `<task-checkout>/.artifacts/tests/s42-ipc-diagnostics/e4c9612b72834ba3bfca74afbe630305/receipt.json`.
Receipt SHA-256: `b69df188d884bb8ca66312b10e70822422813b366fa43ac871a6bdf16f773926`.
Script SHA-256: `ba386c74116a29458169b9a9dab1592a0788ed999ead831ba9b2e2160ec9020a`.
Production Bridge hash remains
`b2fe1c6564ea0bf5f386eaf40e1ca6ace7643f925203ff520ffb202500a2bfe5`.

The preceding failure receipt remains retained. The focused prerequisite is
now closed; no more unchanged test runs are needed. No Unity, product service,
consumer configuration, commit/export or delivery operation occurred in this
test-only attempt. Exact-commit export closure is a later gate, not implied by
these results.

## Later exact delivery sequence, not active

1. After the prerequisite is closed, freeze named-file hashes, base, empty index
   and intended tree. Commit only the agreed files on the task branch; preserve
   all other changes. No merge, push, global configuration or history rewrite.
2. Run the existing `Tests~/export-codedb-package.ps1 -Commit <exact-commit>
   -OutputRoot <task-checkout>/.artifacts/exports/lifecycle-evidence-<sha7>`.
   Refuse an existing output. Require byte closure and production payload
   admission for both commit-stage Package and exact extracted ZIP. No generation
   regeneration or manifest repairs. Compare the committed/extracted changed
   files with frozen hashes and record full inventory plus archive hash.
3. Only with separate closed-project delivery authority and human confirmation
   that CodedbTest_2 is closed: derive its sibling Package destination from the
   external project root as `../Packages/<sha7>-lifecycle-evidence/com.rice.ai-codedb`.
   Copy the exact extracted Package once, verify every file against the export
   inventory, and preserve the prior Package. Back up current manifest/lock
   bytes into task-owned `.backups` before a unique reference replacement.
4. Replace only the CodeDB reference in manifest and lock. Verify untouched
   registration, pointer and protected probes, and record before/after hashes.
   On a partial write, preserve effects and stop; no automatic rollback/retry.
   Stop before reopening Unity or running CodeDB operations.

The latest read-only consumer check still has both references at
`file:../../Packages/61dcd26-s42-ipc-compile-repair/com.rice.ai-codedb`.
Selected instance is `a492a5e936c14e4da3ed7e4cc7c8c16c`, generation `poc.44`;
current registration retains its project-derived cwd. These are point-in-time
disk observations, not live readiness or response-identity evidence. Recheck at
any future approved switch; this preparation does not establish Unity is closed.

## Separate later observation

After delivery, agree a single human reopen and bounded capture that projects
the new fields. Preserve first anomaly, do not perform Install/Repair/Restart,
do not change heartbeat/admission logic, and do not infer root cause from a
passing query or a UI label. Observation duration, trigger, safe fields and
termination belong in that later envelope. Nothing schedules or starts it here.
