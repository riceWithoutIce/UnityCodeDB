# poc.50 / Test7 targeted real acceptance plan

Status: PREPARED; target delivery and execution NOT YET AUTHORIZED.
Later stage-1 disposition: User approved delivery and confirmed Unity closed.
Stage 1 completed DELIVERY_PASS_NOT_ACTIVATED; see POC50-TEST7-DELIVERY-RESULT.md.
The original preparation authority and later-stage proposals below remain distinct;
no Unity launch, activation or MCP execution occurred under stage-1 approval.
After human open: previous-v2 migration gate observed. Direct-Install stage 2 below
is superseded for this retained selection; see POC50-TEST7-MIGRATION-CHECK.md.
Supported next route requires a separate controlled-removal decision. No failed
Install or F1/F2 runtime regression is inferred from this migration restriction.
Later authorization: user requested handling of controlled removal -> verify ->
Install. Public backend preflight/removal completed once with exit 0; selection and
managed registration absent, preserved instance/source verified. See
POC50-TEST7-CONTROLLED-REMOVAL-RESULT.md. Single Install is already authorized but
unattempted pending human open of Test7; real A/B query stages remain separate.
User authorized read-only baseline and preparation after alignment. Target reads
are complete; only these repository task records were written. No target mutation,
Unity/Provider/MCP execution, process control, commit or export in this planning step.
Budget: one baseline/planning window; no test run. Existing S45 task, no new project.

## Fixed candidate and baseline

Commit: 422507ce75eaf7153ba8752360e0695f05d470bd; 0.3.0-preview.5 / poc.50.
ZIP: .artifacts/exports/poc50-s45-f1-f2-freeze-01/com.rice.ai-codedb.zip.
SHA-256: 5653b1e4bd5ea0e7780e08305b44c6c45cc608aa9e81943159f14f258037be3d.
Generation manifest: fd1df641fe83a5ed559121a0a8e38b3ed6c9c417214f5a24254d12f0df330fab.
Exact artifact byte/admission/path gates and 7 scenarios / 36 groups PASS.

Consumer: G:/RiceProgram/Test/CodedbTest/CodedbTest_7; declared Unity 2022.3.62f3.
Current manifest/lock: file:../../Packages/poc48-r4-validation/com.rice.ai-codedb.
Current disk pointer: poc.48 / instance 6f4f6d7fe6a2471a8ee19f62b5fed70a.
Pointer SHA-256: b1e5872dac6940f611f07bb6e120d0b3cff2ec0309607c739f1a21f35963659b.
Instance SHA-256: 1ca4630ef630e04ebde4dcc28aa0dde64726c23ae66c70faa3e4b5f799568b0b.
Old adapter index is zero bytes. Assets has SampleScene.unity, no supported adapter
source. Registration is project-local codedb-codedbtest-7, node, wrapper --root .,
startup timeout 120s. See POC50-TEST7-DISK-BASELINE.json for original pointer.
Unity open/closed state is NOT confirmed; lockfile is not sufficient proof.

## Proposed execution stages, each gated by authority

### 1. Delivery and owned source setup while Unity is confirmed closed

Destination: G:/RiceProgram/Test/CodedbTest/Packages/422507c-poc50-s45-f1-f2/com.rice.ai-codedb.
Refuse an existing/different destination. Verify ZIP hash then extract exactly its
single Package root. Compare all files to the frozen exact extraction; do not
copy worktree source. Preserve current manifest/lock bytes in task-owned artifacts
with hashes before writing only this dependency's reference in both files:
file:../../Packages/422507c-poc50-s45-f1-f2/com.rice.ai-codedb.
No runtime pointer/index edits, old-instance deletion, Uninstall or fixture repair.

Create only Assets/CodeDBValidation/CodeDBPoc50OfflineProbe.hlsl, refusing overwrite.
Three UTF-8 lines, trailing LF:
    // CodeDB poc.50 offline-startup acceptance
    // Task-owned HLSL probe
    // CODEDB_V03_POC50_TEST7_A_20261028
This is a text-index sample; it makes no shader compilation/rendering claim.
Unity-generated .meta is owned by normal import, not manually prewritten.

### 2. Human open and one supported candidate activation

User chooses Editor and opens Test7; report compilation/Manager result. No automatic
launch or substitution. A Package reference switch alone does not activate the new
generation. After recording current UI/actions, use one explicitly authorized
Install CodeDB action to create/activate the poc.50 candidate, rather than assuming
automatic migration. If the product has already changed activation unexpectedly,
pause and record it instead of issuing a redundant Install. Save full command
output/action ID and pointer/instance/generation bindings. No Uninstall/Repair/
Restart, retry or manual pointer edit. Candidate must bind poc.50 and its exact
generation hash before any MCP acceptance. This is an upgrade/activation route,
not a clean-install claim. Prior poc.48 instance/evidence remain protected.

### 3. Baseline A: bounded real adapter query

Prepare a separate forwardable client task only after actual activation identities
are known. In Test7 context, exact namespace mcp__codedb_codedbtest_7__*.
One codedb_status({}), then one codedb_text_search:
{"query":"CODEDB_V03_POC50_TEST7_A_20261028","path_glob":"Assets/CodeDBValidation/CodeDBPoc50OfflineProbe.hlsl","regex":false,"limit":5}
Require status READY / poc.50 / expected manifest and one exact line-3 adapter hit.
Adapter lane must be FRESH, no hasMore/incomplete result. This exact .hlsl path
selects adapter-only; it does not require or attest Provider freshness. Preserve
raw responses, timing, source bytes/hash and pointer before/after. No other RPC.
Missing formal project_identity/instance_id/activation_epoch => LIMITED; do not
substitute disk/path/wrapper identity. First anomaly stops, no wait/retry.

### 4. Establish the offline-change trigger, then human reopen

After baseline A, user normally closes Unity. Read only the named selected
Coordinator ownership/state/lease evidence and authenticated process identity to
prove the old owner has stopped; no generic process inventory/control or external
process termination. Freeze the precise observation/collector read closure before
running it. If a live owner remains, exit hangs, or stop is unconfirmed, stop this
route; do not replace the scenario with a live source edit or manufacture closure.

With no Coordinator running, preserve the schema-2 index hash/snapshot_id and
change only line 3 A -> B:
    // CODEDB_V03_POC50_TEST7_B_20261028
Record original/replacement bytes and hashes. Prove index bytes remain unchanged
before reopen. Start a separately authorized bounded observer, read-only against
this instance's coordinator.log/state and adapter index. It records startup
assessment, queued/coalesced disposition, build attempts/completions/errors and
snapshot publication, <=180 seconds total, no MCP polling or process control.
User reopens Test7 once; no further edits/refresh/rebuild/Install or manual action.
If not converged within the window, preserve original evidence and stop; do not
extend observation, retry, force cleanup or create another project automatically.

### 5. Baseline B: one independent real query after observed convergence

Only after observer records successful automatic publication, prepare the B client
task: status once then the same path/arguments, query changed only to B marker.
Require new exact line-3 B hit, adapter FRESH, changed snapshot_id attributable to
automatic startup reconciliation and unchanged pointer during each call pair.
No retry or old-marker extra query. Total maximum CodeDB calls for A+B: 2 status,
2 text_search, other RPC 0. Independent stages, not continuous query polling.

## Evidence claims and stops

F1 real trigger PASS requires all: valid A snapshot; owner stopped; source changed
offline; no extra source event; poc.50 startup reconciliation/normal publication;
fresh B query. Ready alone, later live watcher event or Install prebuild cannot
stand in for that trigger. No real timing/performance SLA or exact lifetime build
count is promised; report observed/coalesced startup work accurately.

F2 PS Read is already source-reviewed and exact-artifact-tested; this real scenario
does not independently replay missing/stale PS Read or delete a real index.
This is not the old R4 missing-index test and does not reopen its second phase.
Provider attestation, .unity/C# coverage, formal response identity, full R4,
long-term stability, UI/Play/exit issues and release remain OPEN.

No cleanup, extra project creation, automatic workaround, push/tag/Release or
publication. Preserve failures and all earlier instances. Any unexpected product
transition, exhausted external attempt or changed authority returns to User.
Prepare concrete client/collector packets from actual post-activation identity
before requesting those later execution stages; this plan does not authorize them.

Immediate approval proposal: stage 1 only, exact delivery/reference change/probe
creation, after human confirms Test7 Unity closed. No Unity launch or Install under
that grant. Later human operation and runtime evidence stay separately gated.
