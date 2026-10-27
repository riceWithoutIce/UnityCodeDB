# poc.45 clean-consumer delivery task

Status: PREPARED / TARGET_REQUIRED

This task delivers the reviewed successor generation `poc.45` to one fresh
consumer project. It does not repair, clean, or reuse the historical
`CodedbTest_4` project. The previous poc.44 delivery and its Install failure
remain retained evidence.

## Candidate

- Package version: `0.3.0-preview.5`
- Generation: `poc.45`
- Payload manifest SHA-256: `00c974b624e5370fbedb91c4a7bf5e5762ebf3a91f1fb134871b7ed3a3381b5d`
- Host-current SHA-256: `6a9055fe7d99e70d83f49dc7d1c79a53189bde54bd10d18c931d5ade0485bd7d`
- Generation manifest SHA-256: `e904216041d478cbb1d6937e29d211a5386225b6d75817ae490979f271b14627`
- Source: `<worktree-root>/com.rice.ai-codedb`

## Target preflight

The target must be a newly created Unity project under the external test root,
with Unity closed. It must contain `Assets`, `Packages`, and `ProjectSettings`,
and must not contain CodeDB-owned runtime state (`AIWork`, `.codex`, `.runtime`,
or `Temp/UnityLockfile`). Both manifest and lock must omit
`com.rice.ai-codedb`. The destination
`Packages/poc45-v03-quarantine-admission/com.rice.ai-codedb` and its receipt
directory must be absent.

Run from the successor worktree:

```text
node .ai/tasks/v0.3.0/cdb-v0.3-install-quarantine-admission/deliver-successor-poc45.cjs <target-project> --editor-closed-confirmed --preflight
```

Only after a `PREFLIGHT_PASS`, and with the same closed Editor confirmation,
the execute mode may be used once:

```text
node .ai/tasks/v0.3.0/cdb-v0.3-install-quarantine-admission/deliver-successor-poc45.cjs <target-project> --editor-closed-confirmed --execute
```

The script writes only the new Package directory, the two CodeDB dependency
entries, and its task-owned receipt/preimage files. It does not create
`AIWork`, instance/pointer/lease state, MCP registration, or runtime
processes. It never overwrites an existing Package or automatically rolls
back a partial delivery.

## Human gate after delivery

The user opens the same target project manually and waits for normal import.
The user reports compiler errors and Manager state. No Install, Repair,
Restart, or Uninstall is clicked until that report is recorded. If the human
then authorizes one Install, the complete original output must be retained.
The first action error stops the sequence; there is no automatic retry.
