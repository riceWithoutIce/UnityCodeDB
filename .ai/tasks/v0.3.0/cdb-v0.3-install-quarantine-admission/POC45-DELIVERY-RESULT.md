# poc.45 clean-consumer delivery result

Date: 2026-10-26. Outcome: `DELIVERY_PASS / HUMAN_OPEN_PENDING`.

## Candidate and destination

- Target: `<external-test-root>/CodedbTest_5`
- Package version: `0.3.0-preview.5`
- Generation: `poc.45`
- Destination: `<external-test-root>/Packages/poc45-v03-quarantine-admission/com.rice.ai-codedb`
- Manifest and lock reference: `file:../../Packages/poc45-v03-quarantine-admission/com.rice.ai-codedb`
- Delivered files: 705

Candidate identity was checked before delivery:

| Object | SHA-256 |
| --- | --- |
| payload manifest | `00c974b624e5370fbedb91c4a7bf5e5762ebf3a91f1fb134871b7ed3a3381b5d` |
| host-current | `6a9055fe7d99e70d83f49dc7d1c79a53189bde54bd10d18c931d5ade0485bd7d` |
| poc.45 generation manifest | `e904216041d478cbb1d6937e29d211a5386225b6d75817ae490979f271b14627` |

All 705 destination files match the source inventory. The consumer had no
CodeDB dependency or runtime state at preflight. Only its manifest and lock
dependency entries were written; no `AIWork`, `.runtime`, instance, pointer,
lease, MCP registration, or process was created.

## Preserved first attempt

The first delivery attempt stopped after copying the Package and writing only
the manifest because its helper incorrectly resolved the shared Package path.
Its receipt remains at
`<worktree-root>/.artifacts/tests/install-handoff/delivery-poc45-CodedbTest_5/`.
With explicit authorization, the wrong directory was removed and the manifest
was restored byte-for-byte. The corrected delivery then used the separate
`delivery-poc45-CodedbTest_5-retry-01/` receipt. The lock preimage remained
unchanged during rollback and was written only by the corrected attempt.

## Human next stage

Open `CodedbTest_5` manually and wait for normal Unity import/compilation.
Report compiler errors and the Manager state. Do not click Install, Repair,
Restart, or Uninstall until that report is recorded. Delivery PASS does not
establish loaded Editor code, Manager readiness, real Install, MCP identity,
or lifecycle stability.
