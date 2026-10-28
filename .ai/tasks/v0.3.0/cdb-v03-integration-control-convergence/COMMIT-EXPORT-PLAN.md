# poc.52 candidate commit and local export plan

Prepared 2026-10-28; AUTHORIZATION_PENDING. No commit/export/delivery performed.

## Concrete scope

- Checkout: G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission.
- Branch: codex/install-quarantine-admission; expected HEAD:
  aa427186371348aba2f91f2e8b320006557c4afe.
- Proposed commit: `fix: converge integration control and explicit instance binding`.
- Package changes: exact 84 paths in F01-SOURCE-SNAPSHOT.json, mirrored with hashes
  in COMMIT-FILES.json. Every modified/untracked Package path is in this snapshot;
  zero source drift. Include this task's records and the accepted control-flow design.
- Exclude unrelated untracked S45, F1 delivery/export, runtime-manager-reload and
  selected-instance-client task files. Preserve all artifacts and historical state.
- No version/generation bump: Package 0.3.0-preview.5, poc.52, sequence 52.

## Completed preflight

- F01 targeted independent review PASS; original blocker closed at source/isolated level.
- Static compile08 and 11 isolated manager-binding groups PASS; original passed
  suites will not be rerun without a changed input or unresolved concern.
- Required `test-codedb-package-boundary.ps1 -PathProvenanceOnly`: PASS after F01.
  Output also confirms helper projections=3, PS bindings=2, Node bindings=2.
- Read-only Git-filter comparison: all 72 manifest-bound source/metadata files
  preserve their bytes when Git applies current attributes. No line-ending repair
  or regeneration is needed. Ordinary Editor/test text may normalize to LF; the
  exact exported sources therefore need artifact-level evidence rather than a
  claim that all worktree source byte hashes survive Git normalization.
- Package closure/admission already passed before F01. F01 changed no payload
  bytes; commit-derived and exact ZIP closure/admission are mandatory next gates.
- Immutable generation paths remain protected; no prior tracked generation changed.

## Authorized phase requested

1. Recheck HEAD, empty index and the named source hashes. Stage only COMMIT-FILES
   paths, inspect staged scope, preserve immutable bytes, create the single commit.
   If unexpected paths or manifest-bound bytes differ, stop before commit/export.
2. Invoke existing Tests~/export-codedb-package.ps1 from that commit, once, with a
   new repo-local output `.artifacts/x/<short-commit>`. Keep complete stdout/stderr.
   Do not regenerate payloads or repair emitted artifacts in place.
3. Existing export route validates commit-stage and exact extracted ZIP separately:
   byte/hash closure and production materializer read-only admission must both PASS.
   Record exact ZIP SHA-256, counts, generation/host/contract hashes and entry equality.
4. Close the affected execution-binding producer/consumer boundary on extracted
   bytes only. Reuse pinned compiler/reference inputs for extracted C# sources and
   invoke the extracted pure producer/PS reader plus the directly affected binding
   chain under short, manifest-bound repo-local fixture roots. Preserve PS7 producer
   versus PS5 consumer roles; no Unity/real Provider/MCP, no whole-suite replay.
   Existing binding harness derives its fixture parent from Package location and
   has a 258-character conservative path in the worktree. Do not blindly run it
   under nested export paths; prepare a task-local short-root invocation first.
   Failure/missing closure blocks delivery; it does not authorize source repair,
   automatic export replay, or relaxed path/identity checks.
5. Record artifact-specific results and return the candidate identity plus the next
   real-acceptance plan. No automatic follow-on commit of generated results.

The grant requested here covers only the single local commit and local exact-artifact
verification. It excludes push/tag/Release, board changes, consumer delivery, Unity
startup, Install/Uninstall, real MCP, cleanup and desktop control.

## Downstream real acceptance, not authorized here

After artifact closure PASS, use existing Test7 to cover the originally failing
old-selection/migration route, rather than hiding that state in a new project.
Read-only preflight must freeze its then-current Package, selection and runtime;
no assumed current state and no automatic upgrade. Human-confirmed Unity close is
required before a separately authorized delivery/reference switch.

Real stages remain bounded and separately attributable: observe migration state;
confirmed Remove then Fresh Install if the authoritative plan requires them;
verify Ready and representative original F01 Manager actions; then the original
F1 Editor-offline HLSL A-to-B test. New-client MCP status/query boundaries and stop
rules must be frozen before execution. No Ready-only result closes F1, random exit
hang, Play latency, response identity or long-duration stability issues.
