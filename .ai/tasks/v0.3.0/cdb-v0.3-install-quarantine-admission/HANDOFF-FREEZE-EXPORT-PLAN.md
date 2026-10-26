# Repaired candidate freeze and export preparation

Date: 2026-10-26. Status: AUTHORIZED / LOCAL_EXECUTION_IN_PROGRESS.
Scope: prepare the next local commit/export gate after HANDOFF-VERIFICATION.md.
No product edits, commit, export, delivery, Unity operation or real Install were
performed in the preceding preparation. Subsequent user authorization:
"批准提交和本地导出验证". This authorizes the local execution below;
consumer delivery and real Install remain excluded.

## Current source and provenance

- Checkout: `<repository-root>/.worktrees/cdb-v03-install-quarantine-admission`.
- Branch: `codex/install-quarantine-admission`.
- HEAD: `d84b5ca88b1adb57748b2988aa79cc9c7e6e8be9`.
- Existing HEAD includes quarantine admission and owned-child closure repairs.
  Uncommitted changes add prospective pre-child evidence and candidate-to-normal
  ownership handoff. Their reviewed hashes still match the result records.
- Prior candidate `11056964da1143955ed69a067361622799e3d6f2` and its successful
  export/delivery are historical. They do not include these repairs. Do not
  modify that task's completed export or reuse its candidate identity.
- Read-only full inventory comparison against the retained exact 1105696 ZIP
  extraction: 669 old files, 674 current working files, six modified files,
  five added files, zero deleted files. The differences are exactly those below.
  Payload, generation, stable wrapper and all other Package bytes match.
- Working inventory SHA-256:
  `3ca3ca777b66b5ad2ab67c4e646b3aa4ce557249207bf376416fdc59f6b3eed5`.
  Format: Package-relative paths ordered by PowerShell `Sort-Object
  -CaseSensitive`, each followed by TAB, lowercase SHA-256, LF; UTF-8 without BOM.
  This is a working-byte observation, not a committed-source manifest.
- Current engine SHA-256:
  `a71f8bf53778ede4225bd4ad5a01d1d0f0a0de713d80364cdfcfb5bacb4a2b5c`.
- Package remains `0.3.0-preview.5`, generation `poc.44`. No successor generation
  or manifest regeneration is proposed by this plan.

Package differences from the old extracted artifact:

| Kind | Package-relative path |
| --- | --- |
| Modified | `Documentation~/v0.3.0-p0-host-action-execution.md` |
| Modified | `Editor/AICodedbSupervisorTerminalEvidence.cs` |
| Modified | `Tests~/test-codedb-project-supervisor.mjs` |
| Modified | `Tools~/codedb-instance-engine.ps1` |
| Modified | `Tools~/codedb-project-supervisor.mjs` |
| Modified | `Tools~/materialize-codedb-host-payload.ps1` |
| Added | `Tests~/child-execution-terminal-fixture.cs` |
| Added | `Tests~/test-codedb-candidate-watch-handoff.ps1` |
| Added | `Tests~/test-codedb-child-execution-readers.ps1` |
| Added | `Tests~/test-codedb-child-execution.mjs` |
| Added | `Tests~/test-codedb-install-quarantine-admission.ps1` |

## Proposed local execution grant

One bounded local freeze/commit and export of the reviewed repair snapshot,
using the existing worktree. No merge into the primary checkout is needed for
commit-derived export. No push, tag, board synchronization or Release is proposed.

Commit only these currently changed Package paths:

- `com.rice.ai-codedb/Documentation~/v0.3.0-p0-host-action-execution.md`
- `com.rice.ai-codedb/Tests~/test-codedb-project-supervisor.mjs`
- `com.rice.ai-codedb/Tests~/test-codedb-candidate-watch-handoff.ps1`
- `com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1`
- `com.rice.ai-codedb/Tools~/codedb-project-supervisor.mjs`

Also commit exactly these records under this task directory:
`HANDOFF-NEXT-PLAN.md`, `HANDOFF-RESULT.md`, `HANDOFF-TASK.md`,
`HANDOFF-VERIFICATION.md`, `PRECHILD-SCOPED-REVIEW.md`, `REPAIR-RESULT.md`,
`run-prechild-consumer.ps1`, `test-prechild-consumer.ps1`, and this plan.
No blanket staging or primary-checkout record copying. Proposed commit message:
`fix(codedb): complete candidate runtime ownership handoff`.

Before commit, verify reviewed source hashes, unchanged HEAD and unrelated state;
run the required Package `-PathProvenanceOnly` gate, affected syntax checks and
diff check. Capture the full staged Package byte manifest, staged path allowlist
and immutable identity hashes. Compare committed blobs against staged bytes and
record ordinary Git filtering explicitly; do not infer raw-byte equality from
content equality or silently normalize immutable bytes.

Re-use existing 42-check handoff and 12-check producer/consumer HARNESS receipts
only for matching source bytes. The source-level focused review remains
`NO_BLOCKING_FINDINGS_IN_REVIEWED_SCOPE`. This is not a new whole-product review.

Export once from the resulting frozen commit, using that commit's unchanged
`Tests~/export-codedb-package.ps1`, with no repair flags. New output:
`<worktree-root>/.artifacts/tests/install-handoff/export-<commit-short>/`.
Outer execution receipt:
`<worktree-root>/.artifacts/tests/install-handoff/evidence-<commit-short>/`.
Require both paths absent and resolved within the owning worktree, without
junction escapes. Keep raw output and original failures; stop on admission or
semantic failure rather than retrying another export.

Require production payload admission and complete Package byte closure on both
the commit-staged Package and exact ZIP extraction. Compare all extracted files
against frozen commit blobs, not just the old 669-file manifest. Record ZIP hash,
Package Git tree, full file manifest and canonical generation/wrapper hashes.

## Exact-artifact focused verification

Before later consumer delivery, use the exact extracted Package for the changed
record producer/real-reader closure and handoff fixture. Preserve their HARNESS
classification; native/watch/process observations remain synthetic.

- Reuse the pre-child producer and locked Install admission entry with the
  extracted Package's supervisor, engine and decoding dependencies.
- Reuse the 42-check candidate handoff fixture from that extracted Package.
- Task helpers currently derive repository-relative support paths. Stage only
  the required frozen task helpers at their expected relative paths alongside
  the extracted Package, under its owned review root. Bind fixture/output roots
  there, verify helper hashes and source manifests, and check that no production
  file resolves back to the working Package. Do not substitute worktree code or
  edit shipped helpers to bypass root restrictions. Any unavailable dependency
  or isolation failure is reported before delivery, without an external fallback.
- Check which inherited child-record reader tests are affected by commit/blob
  differences before reusing their earlier evidence. Re-run only the directly
  affected closure against extracted bytes; do not replay an unchanged broad
  suite or the paused broad coordinator-readmission fixture.

Budget: one local STANDARD_30M execution envelope, one export attempt. Mechanical
command corrections before semantic execution may be corrected within the
workflow; they do not authorize a failed semantic gate to be replayed. Preserve
failure evidence and report any scope/authority conflict.

## Later human acceptance boundary

After local export and exact-artifact checks pass, agree the real acceptance
baseline and exact delivery edits separately. Test3's four historical UNKNOWN
records remain unchanged; the prospective fix cannot certify their past runs.
Recommend a clean acceptance baseline for the repaired normal lifecycle while
keeping historical recovery open. No new project or maintenance reset is chosen
or performed here.

Only actual Package delivery/reference switching needs a fresh confirmation that
the chosen Unity Editor is closed. No Unity close is needed for this local
preparation or proposed local export. Human compile/Ready, real Install,
close/reopen, Uninstall/Fresh Install and target-client status/query remain
separate acceptance steps. A clean-baseline PASS cannot close historical
recovery, Manager fluctuations, formal response identity or release readiness.
