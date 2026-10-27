# Cleanup scheduling observer: local freeze and export

Date: 2026-10-27. User approved continuation after the source/focused result
and recommendation to freeze a commit and verify a local export.

## Frozen scope

Branch `codex/install-quarantine-admission`, starting commit
`dddb855dbb870c2bc55092983cf100827ee8e4bb`.

Stage only:

- `com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1`
- This task's `TASK.md`, `RESULT.md`, focused observer fixture and this plan.

Production diff is limited to two observer functions. Package version remains
`0.3.0-preview.5`; selected generation remains `poc.46`. All immutable
generation/payload metadata and other Package bytes must equal the starting
commit. No successor generation or source normalization is needed.

Before commit run the required Package PathProvenanceOnly check, PowerShell
5.1 parser checks and whitespace checks. Record explicit staged file list,
source/evidence hashes and the Package tree. Preserve primary checkout and
unrelated state. The fixture now pins its pre-repair baseline commit explicitly
so rerunning it after the repair commit still reproduces the original defect.

## One local export

Use the frozen commit's unchanged `Tests~/export-codedb-package.ps1`, once,
with an absent output root below this worktree's
`.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/export-<short-commit>/`.
Its normal route requires production payload admission plus payload byte
closure for both commit-stage Package and exact ZIP extraction.

Use Windows PowerShell 5.1 directly with its standard PSModulePath for this
child only, avoiding the previously recorded PowerShell 7 module inheritance
failure. Do not change global/user environment configuration.

Verify every file in the stage, extracted Package and ZIP against frozen Git
blob bytes, including exact file membership. Record ZIP SHA-256, Package Git
tree, complete source inventory, generation/payload/host pointer/wrapper/engine
hashes. Preserve any failure and stop on an admission or semantic mismatch.

Stage the exact committed task fixture at the matching task path alongside the
extracted Package, without editing it. It derives the extracted Package root
and a review-local synthetic output root. Run it once using PowerShell 5.1;
require 65 assertions and manifests naming only the extracted production
sources. Git baseline reads may resolve the parent worktree solely to retrieve
the explicitly named pre-repair baseline. Recheck Package bytes after the run.

## Completion boundary

Write a concise local result and candidate identities after success. A later
documentation-only commit may record that result; it must retain the exact
candidate Package tree. No push/tag/Release, board update, Test6 reference
change, consumer delivery, Unity operation, real MCP or Install/Uninstall is
authorized by this local stage. No Unity shutdown is needed here.
