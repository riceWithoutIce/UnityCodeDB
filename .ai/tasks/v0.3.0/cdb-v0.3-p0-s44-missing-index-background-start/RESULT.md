# Result: cdb-v0.3-p0-s44-missing-index-background-start

日期：2026-10-27。状态：COMPLETE_FOR_SOURCE_AND_FOCUSED_EVIDENCE / R4_OPEN。

## Changes

- Successor `poc.48` keeps the Coordinator admission path when the adapter
  manifest or `index.jsonl` is absent. The prior synchronous manifest assertion
  was removed from the successor only.
- Startup watches the normal project roots and queues one synthetic initial
  build marker when either required adapter artifact is missing. The existing
  adapter worker and `scheduleAdapterBuild` remain the only build owner.
- The watch manager skips its pre-start conditional refresh only for the missing
  artifact case, reports `[STARTING]`, and proceeds to Coordinator startup. It
  does not change candidate verification or add retries.
- The worker maps missing adapter files to `STARTING/INDEX_MISSING`, preserves
  other lane results, and emits `[INCOMPLETE]` rather than a complete no-hit.

## Evidence

- `node --check` for successor worker and Coordinator: PASS.
- PowerShell parser check for successor watch manager: PASS.
- `test-missing-index-start.mjs`: PASS.
- Canonical package closure / production admission for `poc.48`: PASS,
  62 files, zero mismatches.
  - generation manifest SHA-256:
    `d31c2fe829041274bcf89cb6f197bbc0ae0f5c81149ebcc1a9ab3cf80b891c7f`
  - host-current SHA-256:
    `181bc8721e30d4dc58bcca90a2af7b9989a25e1ec91f89180d91093f691923fc`
  - runtime contract SHA-256:
    `c806c6ad56b5c386f86d137f500b066ff12e679e2371db1eb453cf469403a03a`

## Boundary

No Unity, MCP/IPC, Provider, real index, Install/Uninstall, process control,
export, commit, push or publication was run. This does not prove real empty
project indexing or close R4; it establishes the bounded source contract and
the existing owner’s background scheduling path. `poc.47` and `poc.46` remain
protected.
