# S43-S45 independent targeted verification

Date: 2026-10-27. Verdict: FAIL. Recommendation: FIX.
Scope: GUARDED / FAST_SUBAGENT / TASK_SPECIFIC; one stopped-Coder snapshot.
This is scoped source/artifact review, not release ACCEPT.

## Snapshot admitted once

- Branch: codex/install-quarantine-admission.
- Commit: a7c8efe00fddf76a397a28c7c605a8773efceea0.
- Tree: 10a93435af3b6222fe1a1dd43601714c4b75bd4c.
- Parent: 4d2f60a583fe4c8d0046335e5c25f81ea3002306.
- Package: 0.3.0-preview.5; selected generation: poc.49.
- ZIP: .artifacts/exports/poc49-s45-freeze-01/com.rice.ai-codedb.zip.
- ZIP SHA-256: 000ea7c86125cc7138065d75bd633235c9299babc08d761ed8b359e7d454d80e.
- Exact extraction: .artifacts/exports/poc49-s45-freeze-01/review/com.rice.ai-codedb.
- Extracted generation manifest: 43e9ea35867156415d2a035b3d2b89b1af5e27ba5e149adc5b6f5fefedd2f652.
- Extracted host-current: 197ab58a8beaf899b09ca76b007e4244199ef9d931250c39276ffd6b4074bc8c.
- Extracted payload manifest: 0541e04577b0b403b9712a5d35ed11a5484d50fd3fca0515bed073daf76c110e.
- Tracked source was unchanged at admission. Untracked review packet and the two
  separately named task directories matched the permitted state and were preserved.
  Parent attested Coder stopped and no concurrent source writer.

## Review closure and positive evidence

Read REVIEW-TASK, workflow coordination/package gates, S43/S44/S45 TASK/RESULT
records, the adapter snapshot contract, R4 reconciliation, and exact export receipts.
Reviewed canonical descriptor/Node/PS helpers; poc.49 build/probe/check/refresh/common/
watch-manager/config validation; changed worker and Coordinator sections; required
poc.46->47->48 inherited changes; failed-candidate inventory; materializer helper
admission; generator/release-closure and affected retained fixture/identity fixture.

One necessary bounded direct-binding read was added: poc.49
scripts/prepare-codedb-project-watch-config.ps1:1-127, bound at
scripts/manage-codedb-project-watch.ps1:620,794. It generates watch configuration;
it does not forward a deferred adapter rebuild. No wider consumer audit was opened.

Source evidence supports: full schema-2 envelope/footer validation before hits;
same-buffer source hashing/line production; one canonical codec and byte-identical
three helper projections; per-request scoped source observation; same-snapshot
adapter context; auxiliary-first/index-last atomic publication; unchanged retained
output paths and owner bindings; exact audited helper additions with unknown targets
still rejected by materialize-codedb-host-payload.ps1:1212-1228.

Reused, without execution, the exact extracted suite receipt:
.artifacts/exports/poc49-s45-freeze-01/.artifacts/tests/cdb-v03-adapter-snapshot/2026-10-27T13-58-24.984Z-098216/result.json.
Its actual SHA-256 matched 7d461ee08c7ccb95ad2a5e60a8259ef2769a6795835598724081b8d47b791aef.
It records PASS for three scenarios, 26 groups, 15164 ms, all exit code 0 and no
timeout. Seven recorded production source hashes matched both worktree and exact
extraction. Existing export.log independently records commit-stage and exact-ZIP
byte closure (65 sources, zero mismatches) and production admission PASS.
Path-provenance PASS was also retained. These tests are isolated adapter evidence:
Provider is synthetic; Editor lease is synthetic and bound to real controller identity.

## Consolidated findings

### F1 - P1 / BLOCKER: deferred stale adapter has no startup build request

Primary: com.rice.ai-codedb/Payload~/Generations/poc.49/coordinator/codedb-watch-coordinator.mjs:1150-1153.
Direct cause/closure: scripts/manage-codedb-project-watch.ps1:780-783;
scripts/refresh-codedb-project-if-stale.ps1:64-75; Coordinator:1130-1144;
query helper shared/codedb-text-adapter-snapshot.mjs:282-302.

Trigger: a valid schema-2 snapshot exists, a supported shader/HLSL file changes
while the Coordinator is stopped, then normal automatic Ensure starts it with an
otherwise ready Provider and no further source edits.

The freshness checker detects SOURCE_CHANGED, but Ensure now always calls
refresh-if-stale with DeferAdapter. That branch discards adapter rebuilding and
does not pass the refresh need to Coordinator. Startup seeds its watcher baseline
from current files, then schedules an initial build only for absent/invalid/legacy/
unrecognized-policy index. A structurally valid old snapshot passes that check.
Thus no pending path/build is queued for the offline change. Subsequent Ensure
also takes the already-operational shortcut at manage-codedb-project-watch.ps1:764-772.

Actual consequence from the source chain: ordinary automatic startup can remain
on the old snapshot indefinitely; new marker hits remain absent and queries remain
STALE/INCOMPLETE until an additional source event or explicit manual rebuild.
Expected: deferring the existing stale repair to the sole owner must preserve a
background convergence request. This is a normal automatic-refresh regression,
not a demand to close Provider freshness, full R4 or a latency SLA.

Evidence: source-confirmed; not dynamically replayed. Existing Coordinator scenarios
in Tests~/test-codedb-adapter-snapshot.mjs:212-280 cover missing, legacy and
auxiliary-loss startup, not an existing valid snapshot changed while stopped;
they launch Coordinator directly rather than the Ensure/defer handoff.
User disposition is required. Verifier did not assign a repair.

### F2 - P2 / FOLLOW-UP: query-assisted PS Read still prints complete NO HIT for unavailable search

Primary: com.rice.ai-codedb/Payload~/Generations/poc.49/scripts/probe-codedb-project-text-adapter.ps1:60-63.
Adjacent binding: same file:21-25,127-130.

Trigger: invoke Check=Read with Query supplied and no Path, while index is missing,
invalid or otherwise returns no usable entries. Find-TextAdapterMatches prints
freshness, then returns only entries; its caller unconditionally prints
"[NO HIT] Shader adapter read found no hit" on an empty list and exits successfully.
The incomplete/availability state is lost at that decision, unlike the rewritten
Search branch at lines 120-124. Preserve an incomplete/unavailable read-selection
outcome instead of the complete no-hit wording. Explicit Path live reads and the
wrapper search/context path are unaffected by this finding.

Evidence: source-confirmed; existing PS-reader scenario at
Tests~/test-codedb-adapter-snapshot.mjs:101-102 exercises Check=Search only.
This diagnostic consumer follow-up does not independently block this slice.

## Evidence limits and disposition

No tests or harnesses were executed by Verifier. No compile, export, Unity,
Provider/MCP calls, real project access, Install/Uninstall, process control,
Git mutation, delivery, push or publication occurred. Only this new report was
written; historical records and all artifacts were preserved.

Existing isolated PASS remains valid for its named scenarios. It does not prove
the F1 trigger, formal MCP response identity, real Ensure/config/Editor integration,
Provider attestation/freshness, native Unity behavior, long-term stability,
representative performance, known UI/Play/exit issues, full R4 or release acceptance.
Those gates remain NOT RUN / OPEN and are not converted into new blockers here.

Actual host model and reasoning effort: not provided; parent settings inherited,
no separate override. Budget: one <=30-minute window; admission checkpoint
22:07:23 +08:00, report prepared after 22:12:43 +08:00 (same bounded window).
No recursive agent or other-session contact.

Recommendation: FIX F1 before accepting the scoped source candidate. User may
defer F2 explicitly. A later repair review should inspect only F1 and its nearest
Ensure/startup regression (and F2 only if included in User's repair disposition);
do not restart a whole-product audit.

Current task: cdb-v0.3-p0-s45-adapter-snapshot independent targeted review
Current status: COMPLETE / FAIL; one BLOCKER and one FOLLOW-UP consolidated
Next notification: UnityCodeDB v0.3 Planner / User
Next action: User decides FIX / DEFER / ACCEPT risk / STOP for these findings
Human decision or authorization required: finding disposition; no repair dispatched
