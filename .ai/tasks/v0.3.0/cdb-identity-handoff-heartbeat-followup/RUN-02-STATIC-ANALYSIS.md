# Run 02 static analysis: maintenance lane and automatic Probe

Date: 2026-10-23. Scope: Run 02 receipt plus local delivered-source review.
No source or consumer changes were made.

## Facts from the live snapshot

Run 02 captured Supervisor `maintenance` with reason
`SUPERVISOR_MAINTENANCE`, last event `operation_started`, and operation
`materialize:Probe` in `running / child_running` with `CHILD_ADMITTED`.
The same snapshot reported Coordinator `core_ready`, Provider `ready`, Adapter
`watching`, worker `ready`, one Editor lease, and selected instance `READY`.
The pointer stayed byte-stable. No lifecycle record or appended log byte arrived
during the 30-second context bound.

This establishes a layered state divergence at one instant. It does not establish
the operation's caller, completion, cleanup effect, Manager label, or causal link
to heartbeat or identity handoff.

## Source alignment

1. `AICodedbSupervisorBridge.IsReadyShape` classifies adapter `pending`,
   `building`, `starting`, `restarting`, or worker `starting/restarting` as
   `Maintenance` with reason `SUPERVISOR_MAINTENANCE`; the detail says the
   Provider is ready while the adapter prepares. The status classifier therefore
   intentionally separates Provider readiness from complete project readiness.
2. `AICodedbEditorLifecycle` invokes `RunSupervisorCommand(context,
   "materialize", "Probe", ...)` during several automatic reconcile paths,
   including initial admission, current-instance availability recovery, and
   post-retirement re-probe. A Probe is therefore not limited to a visible
   Manager click.
3. The maintenance command path is described as a Manager intent gate, while
   runtime admission and execution belong to the project Supervisor. The receipt
   has no Manager action id or lifecycle epoch proving which caller started this
   particular Probe.
4. The lifecycle terminal-success predicate excludes Supervisor `Maintenance`,
   `Starting`, `Stopping`, and `Stopped`. A maintenance snapshot should not be
   accepted as an authenticated terminal Ready observation.
5. Existing tests explicitly preserve the distinction: the maintenance lane
   does not replace operational authority, and a running admitted legacy
   maintenance operation must not be retired during handoff.

## Working diagnosis

The evidence currently supports a design interaction, not a confirmed defect:

- automatic lifecycle reconciliation can admit a materializer Probe;
- Supervisor publishes a maintenance operation while Coordinator/Provider remain
  operational;
- Manager/lifecycle presentation may observe the maintenance lane before a
  terminal Probe result is published;
- repeated reconcile triggers or a delayed/uncaptured terminal operation could
  make the user see Starting, Needs attention, Unconfirmed, then Ready.

The missing decisive evidence is an ordered operation timeline: operation start,
child completion or failure, Supervisor readiness return, and the following
reconcile result with the same operation/owner identity. Run 02 captured only the
first point.

## Later read-only state cross-check

After the bounded run, a separate read-only read of the consumer's current
Supervisor files found a later operation with the same `materialize:Probe` name
and maintenance lane:

- later operation id: `40cefe567b5644c8bd21b7fd45b7649b`;
- owner epoch: unchanged `0620a276d306423299fdf88a8aea3674`;
- start/end: `2026-10-23T08:14:42.256Z` to `08:14:47.163Z`;
- `manager_action_id`: empty;
- result: exit code `0`, `PRODUCT_STATE=READY`,
  `CLEANUP_STATE=PENDING`;
- Supervisor after completion: `core_ready`, last event
  `operation_completed` / `materialize:Probe`.

The later operation id differs from Run 02's captured id
`898e9d6320374043808de90865b1cf21`, while the operation key/name and owner
epoch remain consistent. This is consistent with repeated automatic Probe
admission, since no Manager action id is recorded, but the current files retain
only the latest operation and do not identify the initiating lifecycle callback.
It is therefore a strong follow-up clue, not a caller attribution proof.

`CLEANUP_STATE=PENDING` alongside a successful Ready Probe is a separate
convergence signal. It should be traced through the cleanup state producer and
the next reconcile decision before any UI mapping or retry change is proposed.

The current lifecycle code makes the repeated-work candidate explicit: when the
selected instance is current and integration cleanup is `Pending`,
`ShouldRunInstalledInstanceConvergence` returns true; when the Probe reports
Ready, `ResolveCurrentInstanceConvergencePlan` maps that combination to
`Retire`. Thus a still-pending cleanup can legitimately re-enter the retirement
branch on later reconciles. Whether that is bounded/idempotent or an unintended
repeat loop depends on the cleanup producer and lease-drain result, which this
read-only pass did not inspect.

A further read-only inventory found two instance directories: the selected
`a492...` instance and retained `fe3...` instance. The retained instance has no
Coordinator state and no Editor lease, while `desired-state.json` still records
`INSTALLED` with `cleanup_state=PENDING` from `2026-10-22T02:08:32Z`. This is
consistent with cleanup metadata lagging behind an already-drained retained
instance. It is a strong candidate for why later reconciles continue to select
the retirement branch, but it is not proof that the old directory is safe to
delete or that no external owner remains; no process probing or cleanup action
was performed.

The state contract itself treats `PENDING` as a valid, non-invalid cleanup
value. The materializer/status parser accepts both `PENDING` and `COMPLETE`, and
the status UI describes Pending as background cleanup while the product may
remain Ready. Separately, the lifecycle action gate requests a post-Install
reconcile only when the Install command reports `cleanup_state=COMPLETE`.
Therefore a successful install with retained cleanup effects can leave the
desired-state file Pending and rely on later heartbeat/scheduled reconciliation
to revisit retirement. This is a plausible route to repeated Probe/Retire work;
it remains a hypothesis until the cleanup writer and lease-drain result are
correlated for the old instance.

## Narrow next investigation

Remain read-only and inspect the retained `operation.json`, Supervisor state,
and lifecycle evidence for the same `operation_id`/`owner_epoch`. If a future
observer revision is authorized, it should retain terminal operation snapshots
after an `ALREADY_IN_TRANSITION` baseline, within the existing bounded window;
this is an observer evidence improvement, not a product fix.

Do not yet change readiness mapping, disable maintenance, add retries, or alter
identity/heartbeat logic. First determine whether the Probe completes normally,
is duplicated, remains running beyond its intended bound, or is replaced by a
new owner epoch.

## Cleanup producer trace — 2026-10-23

This section supersedes the earlier suggestion that Pending is merely delayed
metadata for an already-drained instance. No product source, runtime state,
configuration or process was changed; no test, MCP call or observer rerun was
performed. Current file reads are separate observations, not an atomic incident
snapshot. Connection credentials and raw connection state are not retained here.

### Source binding

The consumer manifest still selects
`file:../../Packages/e642737-lifecycle-evidence/com.rice.ai-codedb`.
Four directly inspected files match the delivered Package byte-for-byte:

| File under Package | SHA-256 |
| --- | --- |
| `Tools~/codedb-instance-engine.ps1` | `b8931439f2f77fbebc65f81a3614cedf94b0c5b62f1ddac0e62ae402bf8b045f` |
| `Tools~/codedb-project-supervisor.mjs` | `50260e1a355907a163e7841dc7a076e1917c0cec1e4b0d3f4f6f4a7186e59aca` |
| `Tools~/materialize-codedb-host-payload.ps1` | `4b055fd3a351f3d665dea0c6599cca0d586dfbdc87143ca3e775dbcf25ff9302` |
| `Editor/AICodedbEditorLifecycle.cs` | `edbbfe00aae56dbf19290c1fab528617ac16858801204fd1be9c055586d0c720` |

The final pointer hash check at `2026-10-23T09:06:38Z` still matched
`1637870d57dcf07c3817505ebd8516236d5af16521d4d12475463fa8bed50f1a`.
Unrelated dirty worktree files were preserved.

### Actual cleanup termination conditions

The relevant cleanup functions are in `Tools~/codedb-instance-engine.ps1`,
which the materializer dot-sources. They must not be confused with the legacy
Host cleanup functions in the outer materializer script.

1. `Get-VersionedInstanceRetirementCleanupState` (line 4413) requires a
   committed activation. Without a retirement intent it returns Complete only
   when there are no retirement controls. With an intent, it validates the
   exact bound predecessor and deletion authority; cleanup must either observe
   its absence or safely remove it after holder checks. Exceptions yield
   Pending, with a warning.
2. `Get-InstanceCleanupState` (line 4449) inventories other instance roots.
   Before inspecting leases, it maps every normal removal intent to a retained
   instance. A matching instance sets Pending and is skipped unconditionally.
   `PerformCleanup` does not bypass this retention branch. Other instances
   require valid closure and holder evidence; live/invalid evidence or caught
   errors also produce Pending.
3. `Get-CombinedInstanceCleanupState` (line 4584) invokes the versioned path
   first, then the other-instance inventory if that path is Complete. It does
   not pass PerformCleanup to that inventory. Legacy generation cleanup is
   considered only after instance cleanup is Complete. Both components must
   be Complete for the combined result to be Complete.
4. The current-instance Upgrade fast path (around line 5318) calls combined
   cleanup when desired cleanup is Pending. It writes desired-state cleanup
   only if the value changes. A successful Ready/exit-0 result with Pending
   therefore does not imply missing writeback: the computed result can remain
   Pending by design. Probe reports desired Pending and does not resolve it.

### Consumer evidence selecting the retention branch

- Current and last-known-good pointers select `a492...`.
- The current activation operation is committed INSTALL with
  `retirement_intent_path=null` and `retirement_intent_sha256=null`.
- No `control/retired-instances` directory was observed.
- `control/removal-intents/0efd158a637644e690c0fcae1d5cab15.json` is a schema-1
  removal-intent document naming the retained `fe3...` instance and carrying
  a retained-manifest hash. This pass did not execute its authority validators.
- The old instance still has two MCP lease files. It has no Editor lease file
  and no Coordinator state file. File timestamps alone do not establish whether
  MCP holders are live, dead, stale or identity-reused; no process proof was run.
- Desired state remains Installed/Pending with the original installation
  timestamp. This evidence is consistent with the explicit retention branch,
  not proof that holder-drain detection failed.

If the removal intent passes its normal validators, the cleanup inventory
selects Pending before inspecting these MCP leases. If validation fails, its
catch path also produces Pending. This pass did not execute the validators,
so it does not claim production validation success or deletion authority.

Existing retained-MCP tests deliberately preserve the old removal intent and
old instance across fresh Install, and expect command/desired cleanup Pending
(`Tests~/test-codedb-retained-mcp-install.ps1`, lines 121–128 and 140–145).
Those assertions cover preservation while a synthetic holder remains live;
they do not establish convergence after the holder exits. No tests were run.

### Established mismatch and remaining causal gap

The lifecycle consumer treats every Ready/current/Pending combination as work
for the Retire branch (`AICodedbEditorLifecycle.cs`, lines 2382–2395 and
2437–2440). That branch runs Upgrade followed by Probe (lines 1400–1417), in
addition to its initial Probe. The cleanup producer can preserve Pending for a
normal removal-intent instance irrespective of holder-drain progress. Thus the
same durable inputs permit another retirement attempt on later scheduled
reconciles without any change capable of completing that retained cleanup.

This is a concrete producer/consumer semantic mismatch: Pending represents
both actionable retirement and intentionally retained effects, but scheduling
does not distinguish them. Per-operation queue bounds/deduplication do not
provide a completion condition across separate reconciles. It is an evidenced
repeat-work path, not evidence of concurrent duplicate children.

Supervisor `updateReadiness` (line 1840) publishes maintenance for any running
maintenance operation while preserving a separate operational observation.
This connects repeated maintenance admission to the captured state divergence.
It still does not prove the initiating callback of Run 02, its Manager UI text,
or a shared cause for all Unconfirmed/Needs attention/Starting reports and the
historical S41 query error. No new normal-path query failure or unsafe deletion
was demonstrated; do not label all symptoms one blocker.

### Minimal repair direction for discussion, not implementation approval

Keep retention/deletion authority and holder safety intact. First distinguish
retained effects from automatically actionable cleanup at the scheduling
boundary, so unchanged retained state alone cannot repeatedly request
Upgrade/Probe. Preserve normal initial admission, actual readiness recovery,
and intent-bound retirement after holders drain. Determine that distinction
from existing authority where possible before adding persistent state.

If automatic cleanup of normal removal-intent instances is also desired, that
is a separate ownership/lifecycle decision; do not silently grant it while
fixing repeated scheduling. Do not force Pending to Complete, delete leases or
old instances, hide real readiness loss, or add blanket retries/longer heartbeat
timeouts. Any implementation and focused regression execution require the
next agreed scope. This read-only producer trace is complete.
