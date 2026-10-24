# Post-repair idle observation 01 — delivered Package attempt

Date: 2026-10-24. Status: `NOT_ESTABLISHED / OBSERVER_BINDING_MISMATCH`.

The user authorized one bounded passive observation after reporting the
delivered `fe08d6e` Package opened with no compile errors and Manager `Ready`.
The frozen observer was invoked exactly once with its 120-second budget. It
stopped during package-binding preflight with `READ_ERROR` and
`ACCEPTED_SOURCE_MISMATCH`; no runtime snapshot or idle transition was read.

The observer still contains the prior `89ebc1f` accepted inventory binding. The
consumer manifest now correctly points to
`file:../../Packages/fe08d6e-c-scheme-observation/com.rice.ai-codedb`, and the
new delivered lifecycle source hashes differ from that old inventory. This is a
stale diagnostic binding after the approved Package switch, not evidence of a
CodeDB runtime failure.

Evidence:

- Artifact: `.artifacts/tests/identity-handoff-heartbeat/post-repair-observation-2026-10-24T12-32-47-415Z-fb3cc8/result.json`
- Artifact SHA-256: `994af65f75b87d4091d815ed0526da9656e62069dc9bb3bc4249fd7ebb1ff9cf`
- Observer SHA-256: `9bbeb2c999541a2e7e35ec4df4b13af16b6a15baf1313217ab118e48a3bc3d8b`
- Pointer was read twice and remained stable at
  `1637870d57dcf07c3817505ebd8516236d5af16521d4d12475463fa8bed50f1a`.
- Snapshots: `0`; watchers registered: `0`; MCP calls: `0`; retries: `0`.

The complete invocation record is retained in
`POST-REPAIR-IDLE-OBSERVATION-01-DELIVERED-PACKAGE-RECEIPT.json`. The existing
successful historical observation receipt was not overwritten.

The one-run authorization is consumed. A follow-up must first update the
observer's accepted Package binding and run its focused offline checks, then
receive a separate live-observation authorization. No observer retry, Package
mutation, Unity control, MCP call, or product change was performed.
