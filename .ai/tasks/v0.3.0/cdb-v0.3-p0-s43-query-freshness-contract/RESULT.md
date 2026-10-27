# Result: cdb-v0.3-p0-s43-query-freshness-contract

日期：2026-10-27。状态：COMPLETE_FOR_A_SOURCE_AND_FOCUSED_EVIDENCE / R4_OPEN。

## Implemented

- Created canonical successor generation `poc.47` through the existing package
  release-closure generator; `poc.46` was not edited.
- Added the freshness contract directly to the successor instance worker so the
  package payload remains within its existing audited target allowlist.
- Provider diagnostics use one bounded `[CODEDB_FRESHNESS]` JSON record. Valid
  records require schema 1, matching lane, explicit state/reason, and a snapshot
  id for FRESH. Missing, malformed, contradictory, or unbounded records become
  UNKNOWN. A legacy `[STALE]` line is retained as STALE.
- Adapter queries report STARTING/INDEX_MISSING when the index or manifest is
  absent, STALE while the coordinator reports pending/building, and UNKNOWN when
  no producer freshness attestation exists. No watcher state is promoted to
  FRESH.
- Provider and adapter records are combined with precedence
  STARTING > STALE > UNKNOWN > FRESH. Search and context print a `[FRESHNESS]`
  line; incomplete results use `[INCOMPLETE]` and cannot be presented as a
  complete zero-hit result.

## Evidence

1. `node --check` successor worker: PASS.
2. Focused `test-query-freshness-contract.mjs`: PASS. It exercises valid FRESH,
   STALE, legacy STALE, malformed/absent UNKNOWN, lane combination, snapshot
   identity, and source assertions that search/context consume the normalized
   record.
3. Existing package release-closure/materializer validation: PASS.
   `file_count=62`, `mismatch_count=0`; generation hash
   `ecc92fa91d23c11bbe03fb6ef6d0eda14aa76bbba149ea8e69c466a202000a2a`;
   host-current hash
   `0781a1326f833c1c57f2daecb457aca7fe91a4b0d16d8a264d5fb0214fc4bfcc`;
   runtime contract hash
   `e7bdc092ea2b661d3e15070c4ea6aa9b5428f6e513d77c0f7fe3997de335cd93`.
4. `git diff --check` on successor and task files: PASS.

## Boundary

This proves the successor source/consumer protocol and package identity closure,
not actual Provider freshness capability. The current Provider response format
has not been changed or verified to emit `[CODEDB_FRESHNESS]`; therefore normal
responses without that evidence correctly remain UNKNOWN. Adapter manifest
freshness is also not proven by this slice. R4 is not closed, and missing-index
background startup remains the separate B slice.

Unity, MCP/IPC, Provider, real indexes, Install/Uninstall, process control,
export, commit, push and publication were not run. The Test6 Editor remains
untouched. No real index, lease, pointer or frozen generation was modified.
