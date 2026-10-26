# Repaired candidate freeze and export preparation

Date: 2026-10-26. Status: COMPLETE / LOCAL_EXPORT_AND_FOCUSED_ARTIFACT_PASS.
Scope: prepare the next local commit/export gate after HANDOFF-VERIFICATION.md.
No product edits, commit, export, delivery, Unity operation or real Install were
performed in the preceding preparation. Subsequent user authorization:
"批准提交和本地导出验证". This authorizes the local execution below;
consumer delivery and real Install remain excluded.

## Current source and provenance

- Checkout: `<repository-root>/.worktrees/cdb-v03-install-quarantine-admission`.
- Branch: `codex/install-quarantine-admission`.
- Pre-freeze HEAD: `d84b5ca88b1adb57748b2988aa79cc9c7e6e8be9`.
- That baseline includes quarantine admission and owned-child closure repairs.
  The then-uncommitted changes add prospective pre-child evidence and candidate-to-normal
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

## Authorized execution result

One candidate commit and one successful export, followed by exact-artifact
focused verification. A local record-only commit may update this already
allowlisted plan/result; it does not change the frozen Package identity below.

| Identity | Result |
| --- | --- |
| Frozen candidate commit | `8f8971dd8ac5e940ecf70d53dbc2781dcd4f0c52` |
| Candidate parent | `d84b5ca88b1adb57748b2988aa79cc9c7e6e8be9` |
| Package Git tree | `423c60ae97c54306c99ff881a9d92af112b9af79` |
| Package / generation | `0.3.0-preview.5` / `poc.44` |
| Complete inventory | 674 files |
| ZIP size | 3,518,561 bytes |
| ZIP SHA-256 | `9e599f4df559b4d38916fb551ada1848674db0d81155d2633faba38b2de8087d` |
| Generation manifest SHA-256 | `f7ff1d0777b6d7e4daa846139b22bdf86686e7778234a2a7e8264f6d61694fbb` |
| Stable wrapper SHA-256 | `a54bbd3abaa2007597757b568877be8f86b1334e27c54fd186a3b1f3c853bb8e` |
| Runtime contract SHA-256 | `ebf044f122f8fe878682caf5dee8ba8adb71068ea8bd8d24b5d720cee591acd5` |

Pre-freeze path-provenance and instance-decoder binding gates PASS; Windows
PowerShell 5.1 parsed seven directly relevant scripts; both modified MJS files
passed Node syntax; unstaged/staged whitespace checks PASS. Exact staged path
allowlist: 14. All 674 committed Package file bytes equal working bytes; there
was no Git normalization difference in this freeze. Immutable payload Git blobs
match the baseline. The primary checkout's pre-existing 45 modified/untracked
files, their hashes, status and HEAD remain unchanged.

Exporter source matched its frozen Git blob. Production payload admission and
Package byte closure passed for both commit-staged Package and exact ZIP, with
62 declared payload files and zero mismatches. Native verification was
VerifyOnly, without native compilation or daemon launch. Both full exported
inventories match all 674 frozen Git blobs.

Artifact:
`<worktree-root>/.artifacts/tests/install-handoff/export-8f8971d/com.rice.ai-codedb.zip`.
Canonical execution receipts:
`<worktree-root>/.artifacts/tests/install-handoff/evidence-8f8971d/`.
Preflight/staged/committed manifests and execution helpers:
`<worktree-root>/.artifacts/tests/install-handoff/preflight-20261026-01/`.
These generated copies are Git-ignored; this concise result is tracked.

### Artifact-level semantic evidence

- Handoff: 42 checks PASS; receipt `handoff-02-result.json`, SHA-256
  `35bde109157b7653e8d8e5da0419d389f79efbae847c603a8c4e9dcb044cd54e`.
- Production pre-child writer -> locked Install admission: 12 checks PASS;
  receipt `prechild-02-result.json`, SHA-256
  `bb1327ce89491e7ae21547af475ec58bae2aee71a5a58ff363c25aede6d0f19b`.
- All test input manifests bind the frozen candidate and extracted Package
  hashes. All 674 Package inputs remain unchanged after the checks. Provider,
  Unity, MCP and real Install execution counts are zero. Evidence is HARNESS;
  synthetic external observations do not establish actual lifecycle readiness.
- Unchanged inherited evidence is reused with explicit implementation binding:
  25 producer function bodies and finishOperation are identical to d84b5ca;
  six related files are byte-identical, including materializer, C# reader,
  strict JSON and old reader tests. Of the existing engine functions, 128 are
  unchanged; only candidate construction changes, plus the new handoff helper.
  The prior 11/54/27 producer/PowerShell/C# checks are reused, not rerun or
  relabeled as fresh artifact test executions. See
  `inherited-producer-reader-binding.json` and
  `inherited-engine-reader-binding.json`.

### Local layout and mechanical corrections

Path-length preflight preceded semantic execution. To keep the original test
root restrictions within the existing owning worktree, the same exact ZIP was
also extracted into `<worktree-root>/.artifacts/h/`. All 674 files were compared
against frozen blobs before testing. Three required task helpers were emitted
from the same commit at their original relative paths and hash-verified. No
working Package code was substituted, no root guard changed, and no redirect,
system temp or external output fallback was used. The short tree is ACTIVE
test evidence owned by this task; review it for cleanup after delivery and
acceptance evidence supersede it. The ZIP is the canonical candidate artifact.

The initial test host startup failed before an input manifest, production module
or assertions: direct Node spawn inherited PowerShell 7 module paths, and
PowerShell 5.1 could not load Get-FileHash. The original exit-1 receipt, stderr
and its tmp/local-only output remain preserved. Read-only diagnosis confirmed
the target Utility module existed. A child-local PSModulePath bound to the
target host's own system Modules directory fixed command startup, without
changing Package code or the parent environment. The successful run used fresh
handoff output `b`; original output `a` is retained. This is a pre-semantic
command-environment correction, not a repeated failed product assertion.

Two other read/report construction issues were corrected: a PowerShell foreach
pipeline parse error before path reporting, and decoding the existing UTF-16LE
export log as UTF-8. Both original errors and resolutions are recorded in
`mechanical-corrections.json`. No re-export, artifact repair or semantic failure
replay occurred. The broad paused readmission fixture was not rerun.

### Remaining acceptance

Local candidate freeze, exact export, byte/production closure and the affected
artifact-level HARNESS checks PASS. This does not close the normal real Install
lifecycle, historical Test3 UNKNOWN recovery, Manager fluctuation BUG, formal
response identity or release acceptance. No external project was modified,
Package delivered, Unity opened/closed, backend started, real MCP called,
Install/Uninstall attempted, push/tag/board update or Release performed.

Next: agree one clean acceptance baseline and the exact delivery/reference plan.
Only after that delivery is authorized and Unity is confirmed closed should
the candidate be copied. Retain Test3 as historical failure evidence; do not
erase its UNKNOWN records to turn it into a nominally clean acceptance baseline.
