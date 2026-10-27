# S43–S45 fixed-candidate independent review packet

Date: 2026-10-27. State: COMPLETE / FINDINGS_RETURNED_FOR_USER_DISPOSITION.
User approved targeted independent review after the local freeze/export PASS.
User then explicitly selected the route: "请你使用子 verifier agent".
That grant authorizes one task-scoped child Verifier for this packet only.
No delivery or implementation/repair authority is added.

## Route and ownership

Execution mode: FAST_SUBAGENT for this review window, explicitly selected by User;
this changes the review transport without rewriting S45 implementation history.
Review mode: GUARDED; this is source/artifact review, not release ACCEPT.
Delegation: TASK_SPECIFIC, one child Verifier; no recursive delegation.
Receiver: one fresh child with this packet as minimal context.
Profile budget: deep review, one <=30-minute read-only window.
Inherit the parent model/effort; no separate model or reasoning override.
Record actual model/effort if host-provided; otherwise report not provided.
No durable thread creation or cross-session message is authorized.

Coder is stopped; tracked implementation is committed. Reviewer may write only
`S45-VERIFICATION.md` beside this packet; refuse to overwrite an existing report.
No implementation, tests, metadata, prior records, index or runtime mutations.
Return all findings together to User/Planner; never assign repair to Coder.

## One-time snapshot admission

Use this worktree explicitly (the receiver's default cwd differs):
`G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission`.

- Branch: `codex/install-quarantine-admission`.
- Commit: `a7c8efe00fddf76a397a28c7c605a8773efceea0`.
- Tree: `10a93435af3b6222fe1a1dd43601714c4b75bd4c`.
- Parent: `4d2f60a583fe4c8d0046335e5c25f81ea3002306`.
- Package: `0.3.0-preview.5`, selected generation `poc.49`.
- ZIP: `.artifacts/exports/poc49-s45-freeze-01/com.rice.ai-codedb.zip`.
- ZIP SHA-256: `000ea7c86125cc7138065d75bd633235c9299babc08d761ed8b359e7d454d80e`.
- Exact extraction: `.artifacts/exports/poc49-s45-freeze-01/review/com.rice.ai-codedb`.
- Generation manifest: `43e9ea35867156415d2a035b3d2b89b1af5e27ba5e149adc5b6f5fefedd2f652`.
- host-current: `197ab58a8beaf899b09ca76b007e4244199ef9d931250c39276ffd6b4074bc8c`.
- payload manifest: `0541e04577b0b403b9712a5d35ed11a5484d50fd3fca0515bed073daf76c110e`.

Admit these identities once and check tracked source is unchanged. Preserve the
unrelated untracked runtime-manager-reload and selected-instance-client-acceptance
task dirs and this post-commit review packet. They are not the source snapshot.
On mismatch, missing prerequisite, active writer or unavailable read closure,
stop with the exact reason. Do not reset, stash, checkout, clean or create a worktree.

## Requirements and evidence entry points

Read in this order, using bounded chunks:

1. User review boundaries in AGENTS instructions and the existing workflow
   `com.rice.ai-codedb/Documentation~/workflow/coordination.md` and `package-gates.md`.
2. This S45 TASK.md, RESULT.md and RESULT.json; sibling S43/S44 TASK/RESULT records.
3. `../cdb-v03-release-gate-candidate-freeze/ADAPTER-SNAPSHOT-CONTRACT.md` and
   `R4-CAPABILITY-COVERAGE-RECONCILIATION.md` for the accepted boundary.
4. `.artifacts/exports/poc49-s45-freeze-01/EXECUTION-RESULT.json` and
   EXECUTION-RESULT.md, then named direct receipts if necessary.

Existing evidence: commit-stage/exact-extraction byte closure and production
admission PASS; extracted suite 26 groups, 3 scenarios, 15,164 ms, no timeout;
path-provenance PASS. The exact suite receipt is beneath the export root at
`.artifacts/tests/cdb-v03-adapter-snapshot/2026-10-27T13-58-24.984Z-098216/result.json`.
Its SHA-256 is `7d461ee08c7ccb95ad2a5e60a8259ef2769a6795835598724081b8d47b791aef`.
Provider is synthetic; Editor lease is synthetic and bound to actual controller
PID/start ticks. Treat these as isolated actual adapter/Coordinator evidence.

Historical candidate-freeze CANDIDATE.json is poc.46, not this candidate.
Original source results intentionally describe the pre-commit state; the later
EXECUTION-RESULT records authorized export. Do not mix stage identities.
The first harness output-decoding failure and the staged whitespace-check stop
remain preserved. Human approved inherited whitespace exceptions without byte
repairs. No new formatting or historical-generation cleanup finding is needed.

## Frozen review claims and direct closure

1. **Query completeness and freshness:** schema-2 index is the sole authority;
   reject incomplete/corrupt/legacy/policy-invalid records before returning hits.
   Scope/content proof is observed bounded source evidence; context uses the same
   decoded snapshot. Missing Provider attestation remains UNKNOWN/INCOMPLETE.
2. **Normal background recovery/publication:** missing or legacy adapter index
   queues the existing single-owner worker; publication commits index last;
   failure retains the prior authoritative bytes. Auxiliary loss does not alone
   force rebuild or deny Coordinator/config admission.
3. **Real consumers and retained effects:** PS writer and PS/Node readers use
   one canonical codec; the schema change closes config, Ensure, health and
   failed-candidate inventory without broadening owned cleanup paths or claiming
   retained capture bytes as readiness/ownership proof.
4. **Package binding:** canonical helper projections, selected generation and
   materializer audited targets match the extracted candidate; no frozen older
   generation rewrite or permissive unknown-target acceptance was introduced.
5. **Evidence boundary:** scoped source/isolated PASS does not close full R4,
   Provider freshness, formal MCP response identity, Unity/real integration,
   long-term stability, performance, known UI/Play/exit bugs or release gates.

Read the changed hunks and adjacent call sites, not all historical generations:

- New canonical `Tools~/codedb-text-adapter-snapshot-contract.json`,
  `codedb-text-adapter-snapshot.mjs`, `codedb-text-adapter-snapshot.ps1` and
  identical poc.49 shared projections.
- poc.49 `scripts/build-codedb-project-text-adapter.ps1`,
  `probe-codedb-project-text-adapter.ps1`, `check-codedb-project-freshness.ps1`,
  `refresh-codedb-project-if-stale.ps1`, `codedb-project-common.ps1`,
  `manage-codedb-project-watch.ps1`, `validate-codedb-mcp-project-config.ps1`.
- poc.49 `wrapper/codedb-project-instance-worker.mjs` and
  `coordinator/codedb-watch-coordinator.mjs`.
- Inherited S43/S44 semantics: compare poc.46->47->48 changed worker/Coordinator/
  watch-manager sections only as required to assess the cumulative candidate.
- Package `Tools~/codedb-instance-engine.ps1` failed-preparation generated-file
  inventory, `materialize-codedb-host-payload.ps1` helper admission, and
  `Tests~/test-codedb-package-release-closure.ps1` canonical generator/closure.
- `Tests~/test-codedb-adapter-snapshot.mjs`, the changed retained-candidate
  fixture in `test-codedb-host-payload-materializer.ps1`, and the generated
  `Tests/Editor/OwnerIdentityV2Status.json` identity bindings.

Prefix Package-relative paths above with `com.rice.ai-codedb/` for worktree reads.
Use existing git diff/no-index comparison read-only as needed. Do not use old
generation whole-file audits or new exploratory matrices to enlarge this review.

## Findings, stops and exclusions

Report concrete trigger, actual/expected consequence, priority, precise file/line
and existing/missing evidence. BLOCKER is reserved for normal user path failure,
data/config corruption, external-process termination risk or a missing key frozen
promise. Theoretical hardening, rare races, style and unfrozen behavior are
FOLLOW-UP. Full R4's explicitly open Provider/real-runtime gates are not a claim
that this slice already passed them. Do not replace missing evidence with belief.

No test replay, new harness, compile, export, Unity, Provider/MCP calls, target
project access, Install/Uninstall, process control, commit, push or publication.
Do not contact any other session. A necessary consumer beyond this closure gets
one bounded read of its direct binding; if broader work is needed, report it and
stop that dependent path. Do not repair or dispatch repair.

Finish one report: admitted identity, reviewed claims/paths, consolidated material
findings or none, FOLLOW-UPs, unrun gates, actual model/effort and time budget,
and recommendation ACCEPT_SCOPED_SOURCE / FIX / DEFER. Stop after the report.

Current task: cdb-v0.3-p0-s45-adapter-snapshot independent targeted review
Current status: COMPLETE / FAIL; F1 P1 BLOCKER and F2 P2 FOLLOW-UP
Next notification: UnityCodeDB v0.3 Planner / User
Next action: decide finding disposition; no repair has been dispatched
Human decision or authorization required: FIX / DEFER / ACCEPT risk / STOP

## Terminal intake

Child Verifier completed the bounded review and stopped. Only its new
S45-VERIFICATION.md was written; it ran no tests and made no implementation or
artifact changes. Report SHA-256:
`95caa2191731c761fbfd4b50356147dbf96cc2ea60ff509f235f159bb82fbb63`.
Parent consumed the full report and checked HEAD remains a7c8efe with tracked
source unchanged. Original 26-group isolated PASS remains valid for its named
scenarios, while F1's offline-source-change/Ensure trigger was not dynamically
covered. The poc.49 source/export snapshot stays preserved; a later authorized
repair must follow the successor-generation rule rather than rewriting it.
No findings were sent to Coder or repaired. Any repair review is limited to the
user-selected findings and nearest regression, not a new whole-product audit.
