# v0.3.0 legacy workflow branch archive decision

Date: 2026-12-15

Status: **ARCHIVED / PARTIAL / NOT_RELEASE_ACCEPTED**.

Development on `codex/v0.3.0-legacy-workflow` has ended by user decision.
Earlier plans and handoff instructions on this branch are historical.
The [validation project index](../../../validation-projects.md) preserves
the recorded results, including unresolved migration and readiness issues.
This closure adds no Unity, MCP or release acceptance.

## Archived snapshot

| Item | Value |
| --- | --- |
| Branch | `codex/v0.3.0-legacy-workflow` |
| Parent commit and local origin tracking ref at closure | `4a57c7e1f66222f0d80bdacc73dc5b7cecee339c` |
| Package version in source | `0.3.0-preview.5` |
| Unchanged `com.rice.ai-codedb` Git tree | `0690f9fee09541da2d75df6878f53c0114869ce9` |

## Untracked test preserved as evidence

The [original test](test-codedb-session-maintenance-owner.mjs.txt) was found at
`com.rice.ai-codedb/Tests~/test-codedb-session-maintenance-owner.mjs`.
Its SHA-256 is `8b4c75758fb0c9849443f226871c762e73fb1dbccd6d6b64f20c027d6746dc8e`.

Node.js 24.14.1 passed the syntax check. The test runner stopped at import
with `ERR_MODULE_NOT_FOUND` for `codedb-session-contract.mjs`. Both that module
and `codedb-session-maintenance-owner.mjs` are absent from this branch's
`Tools~/` directory. None of the five cases ran. The original bytes are
retained outside the package to avoid adding an unusable test to exports.

## Recovery

The local backup `.backups/UnityCodeDB-legacy-20261215.bundle` contains
this branch's committed history through the archive commit. From the repository
root, restore to a new directory with the following command.

```powershell
git clone --branch codex/v0.3.0-legacy-workflow .backups/UnityCodeDB-legacy-20261215.bundle ../UnityCodeDB-legacy-restored
```

Ignored artifacts, external validation projects and separate worktrees remain
in place outside the backup. This closure is local. No push or release was made.
