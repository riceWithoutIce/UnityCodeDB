# S45 F1/F2 repair checkpoint and bounded fixture-layout proposal

2026-10-27. Status: PARTIAL / SAME_SCOPE_REASSESSMENT_RESOLVED.
The approved implementation is authored in unexported successor poc.50, but its
new dynamic regressions have not passed. F1 and F2 remain OPEN. No source ACCEPT,
commit, export, delivery, real Unity/Provider/MCP or repair review is claimed.

## Work completed

- Canonical helper factors existing source observation into one shared boundary;
  query and new startup assessment consume the same validation/policy/budgets.
- poc.50 Coordinator assesses the current source scope and queues at most one
  initial convergence request; pending/running work coalesces. Logs carry state,
  reason, snapshot and disposition. Unknown does not attest freshness.
- poc.50 PS Read retains structured query availability/freshness before deciding
  complete zero-hit output. Explicit Path reading keeps its existing route.
- Canonical successor creation and authoring reseal/byte/admission closure PASS.
  Selected generation manifest:
  `fd1df641fe83a5ed559121a0a8e38b3ed6c9c417214f5a24254d12f0df330fab`.
  host-current:
  `7b1adf97b1b51b9f8320424507d7554b4ad40b76e338c4842afaf2668ea4de80`.
  payload manifest:
  `289e4875a4c41ac1e0d35237299de8dbd4ed6e23dddd7cfefc01457451a1cee4`.
- Node syntax checked after implementation. No dynamic PASS inferred from syntax.
- Read-only blob comparison: all 127 tracked poc.46/47/48/49 files match frozen
  bytes. HEAD remains a7c8efe; poc.49 archive was not touched.

## Preserved failed attempts

1. `.artifacts/tests/cdb-v03-adapter-snapshot/2026-10-27T14-29-09.113Z-707de1/result.json`:
   fixture replaced the entire machine Provider helper, removing the production
   Get-CodedbFileSha256 function needed by instance admission. No target daemon
   started. Corrected this test-only seam to retain the full helper and append
   only a synthetic Assert-CodedbMachineProvider resolver.
2. `.artifacts/tests/cdb-v03-adapter-snapshot/2026-10-27T14-29-41.274Z-beaeb7/result.json`:
   actual Ensure reached provider=OK / adapter=STALE / DeferAdapter and generated
   actual watch config. Native launcher spawn then returned ENOENT. Launcher file
   exists, but its full fixture path is 264 characters; existing lifecycle path
   is 282. This is consistent with Windows executable launch path limits; the
   shorter route must still prove the attribution, not assume success.

Both attempts are fixture/execution-boundary failures and contain no successful
case-group receipts. The second independent cause reaches the original repair
envelope's explicit reassessment condition; dynamic work stopped. No third
attempt, product path workaround or further test-only repair was performed.
Original failures and their runtime/output evidence remain protected in place.

## Same-envelope reassessment and bounded next action

Modify only the focused harness's test-owned root/layout. Keep all production
source and frozen snapshots unchanged. Use this worktree-relative suite root:
`.artifacts/t/<6-hex-RunId>/`, with one-character scenario/project directories.
This is a routine fixture layout correction within the existing harness allowlist
and repository-owned output scope; no new implementation/side-effect authority
is required. No C-drive temp roots,
fallback root selection, junction, external directory or production long-path
bypass. Existing evidence remains at its original location; no move/delete.

The first shortened draft passed the executable-only length calculation but
the full publication guard rejected paths up to 270 characters before any run.
The final layout therefore removes duplicate project/scenario nesting and uses
the compact root above. Calculate complete exercised consumer paths, including
native/script launches, instance records and maximum PID/UUID publication/staging
suffixes, in each fixture before creating project consumers. Refuse any >=260
characters; no launch under a rejected layout. Record that bound and root source
with the suite evidence, not a separate layout system.

Then execute the single expanded seven-scenario suite once under the original
<=30-second child / <=180-second suite ceilings, stopping at the first unexpected
failure without another repair/replay. Reuse the original 26 affected codec/
atomic/Coordinator groups with the added Ensure/Read/failure regressions; this
shared-module refactor justifies those directly coupled checks. If PASS, complete
the required path-provenance/protected-byte checks and targeted child Verifier
repair review. No broad historical suite or external acceptance is added.

Current task: cdb-v0.3-p0-s45-adapter-snapshot F1/F2 repair
Current status: PARTIAL / two fixture causes classified / same-scope root correction
Next notification: UnityCodeDB v0.3 Planner / User after the bounded result
Next action: execute one bounded suite; stop at its first unexpected failure
Human decision or authorization required: any further repair/replay after failure;
commit/export/delivery and external acceptance gates remain separate
