# Successor closure idempotence result

Date: 2026-10-26. Outcome: `FOCUSED_IDEMPOTENCE_PASS / REAL_INSTALL_NOT_RUN`.

## Problem addressed

The canonical successor generator could project the watch-manager source once,
but a later successor run treated the already projected input as the old source
shape. The closure preflight then stopped before creating the next generation.
This was a generator/closure-input compatibility defect; it did not authorize
loosening runtime ownership, identity, lease, or readiness checks.

## Narrow change

`Tests~/test-codedb-package-release-closure.ps1` now applies each watch-manager
projection with a strict idempotent transform:

- an exact already projected anchor is reused unchanged;
- the exact predecessor anchor is transformed once;
- a duplicate, partial, or structurally unknown mixture fails closed.

The production watch manager, Coordinator, instance engine, and public Stop
semantics were not changed in this slice.

## Evidence

Starting from the frozen poc.44 payload, the canonical route successfully
created poc.45 and then used that projected poc.45 as the input for poc.46.
Both runs passed production payload admission and byte closure (`62` declared
files, `0` mismatches). The final local pointer selects poc.46 and retains the
predecessor transition history. The poc.44 source was not edited.

| Item | Result |
| --- | --- |
| PowerShell 5.1 parser for closure script | PASS |
| poc.45 closure/admission | PASS |
| poc.46 closure/admission from poc.45 | PASS |
| poc.46 candidate handoff harness | PASS, 59 checks |
| Real Install / Unity / Provider / MCP | NOT RUN |

Receipts:

- `.artifacts/tests/successor-idempotence/poc45.log`
- `.artifacts/tests/successor-idempotence/poc46.log`
- `.artifacts/tests/successor-idempotence/final-poc46-closure.log`
- `.artifacts/tests/candidate-handoff/handoff-14/result.json`

Final local identities:

- payload/generation: `poc.46`, sequence `46`, `62` files;
- `payload-manifest.json`: `6a66678c743a378cc30b06b61e21365d31944ac230d7c02a9f1e3dee28267eac`;
- `host-current.json`: `db58da9316199566a8aecbdcb06cc5a96e566f27624581763620a759cff85c65`;
- poc.45 generation manifest: `b909e51ac58393b115e463c5b32680e6c09c105d981913a14d0a5b156b086d25`;
- poc.46 generation manifest: `fcf62785e22adf18068c16483e17d5318f50cc09cf291ac79c6d215313e96c58`;
- closure script: `ffece841c0d85732afb9ca7c5b6e9a34d7dbc53942b387a46cab38c0e7045387`.

The final no-generation-change closure rerun also passed with the same poc.46
payload, generation and runtime-contract hashes.

The local poc.45/poc.46 payloads are reviewable generated candidates only. No
consumer project was changed, no Install retry was made, and no commit, export,
delivery, board update, or release was performed.
