# Uninstall handoff and retained-cleanup classification

Date: 2026-10-27 (Asia/Shanghai)

Status: DIAGNOSIS_PASS / CLEANUP_RETENTION_JUSTIFIED /
OBSERVATION_SOURCE_FIXED / CONSUMER_VALIDATION_NOT_RUN.

The evidence supports two separate conclusions. The old instance is legitimately
eligible for retention while an MCP holder remains, but the cleanup-scheduling
observer failed to classify that retention and emitted `Unresolved`. The
Supervisor handoff warning is therefore an attribution gap in the recovered
command path; it is not evidence that the logical Uninstall itself failed.

## Attributable timeline

1. Test6 first activated instance `0beb8fc386634013b3f21cd402a8d8c7`.
2. The single Uninstall receipt reported:
   `UNINSTALLED / COMPLETE / LOGICAL_UNINSTALL_COMPLETE`, exit code 0,
   `mutated_scopes=[instance_activation]`, and `cleanup_state=PENDING`.
   It also reported `SUPERVISOR_HANDOFF_UNCONFIRMED`.
3. The preserved Supervisor event journal later recorded
   `operation_completed materialize:Uninstall` followed by
   `supervisor_retiring selected_instance_changed_observed`.
4. Fresh Install activated a distinct instance
   `649381f080514f1d85776391ff528f19`; the current and last-known-good
   selections both point to it and its activation operation is COMMITTED.
5. The old removal intent still binds instance `0beb8fc386634013b3f21cd402a8d8c7`.
   Its instance directory contains two MCP lease files. One has a later
   heartbeat than the Fresh Install, while no process liveness was inferred.
   This is sufficient evidence that physical deletion must remain guarded.

## Findings

### F1 — Cleanup retention is supported (P1 lifecycle completeness)

The old instance is bound by a durable removal intent and remains physically
present with MCP lease records. The product's holder checks are designed to
retain such effects instead of stopping an external MCP process. `PENDING`
therefore has a valid safety interpretation in this Test6 state. Fresh Install
also succeeded while the old closure remained retained, so this state did not
block creation of the new current instance.

Evidence:

- [POC46-TEST6-UNINSTALL-RESULT.md](G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/.ai/tasks/v0.3.0/cdb-v03-install-quarantine-admission/POC46-TEST6-UNINSTALL-RESULT.md)
- [POC46-TEST6-FRESH-INSTALL-RESULT.md](G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/.ai/tasks/v0.3.0/cdb-v03-install-quarantine-admission/POC46-TEST6-FRESH-INSTALL-RESULT.md)
- Test6 `AIWork/.runtime/codedb/control/removal-intents/01efcd2bac9544f8bf1b8a1aabf73815.json`
- Test6 old instance `.../instances/0beb8fc386634013b3f21cd402a8d8c7/leases/`

### F2 — Cleanup scheduling observation is defective (P1 observability)

The Fresh Install follow-up Probe returned all current product layers and
`[PRODUCT_STATE] READY`, but also returned:

```text
[CLEANUP_STATE] PENDING
[CLEANUP_SCHEDULING] {"disposition":"Unresolved","inputs":[]}
[CLEANUP_DIAGNOSTIC] ... parameter 'Text' ... null ...
```

The output is emitted by
`Write-InstanceCleanupSchedulingObservation`. Its input inventory hashes
directory-name lists through `Get-TextSha256`; the current source makes the
`Text` parameter mandatory and converts any observer exception into
`disposition=Unresolved` with empty inputs. The exact null-producing call is not
proven without a runtime stack, but the candidate path is narrowed to that
observer and its inventory/hash inputs.

The lifecycle then treats `Unresolved` as a reason to select no retirement:
`ShouldRunInstalledInstanceConvergence` excludes both `RetainedOnly` and
`Unresolved`. This is safe against speculative deletion and prevents repeated
cleanup attempts, but it also hides the decisive reason and can leave a valid
retained closure permanently reported as generic pending.

Relevant source:

- [codedb-instance-engine.ps1:6129](G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1:6129)
- [codedb-instance-engine.ps1:6292](G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1:6292)
- [AICodedbEditorLifecycle.cs:2452](G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/com.rice.ai-codedb/Editor/AICodedbEditorLifecycle.cs:2452)

### F3 — Supervisor handoff warning remains formally unconfirmed (P2 attribution)

The Uninstall receipt came from a recovered backend terminal and explicitly said
it could not confirm Supervisor handoff. The later event journal shows a
retirement event after the Uninstall operation, so the warning is compatible
with eventual retirement. It does not provide authenticated final process
retirement evidence, and the retained MCP leases prevent claiming physical
cleanup completion. The correct classification is
`HANDOFF_EVENTUALLY_OBSERVED / FINAL_RETIREMENT_UNCONFIRMED`, not failure and
not PASS for complete cleanup.

## Decision

- No evidence supports deleting the old instance or its leases.
- No evidence supports replaying Uninstall or Fresh Install.
- The current Install path remains usable and the new instance is current.
- The shutdown `CleanupMono` issue remains a separate open defect.

## Recommended next bounded task

Authorize a focused observer repair only after agreeing the contract:

1. make cleanup-scheduling input hashing null-safe and expose a stable error
   code/call-site when the observer cannot classify;
2. add a focused fixture covering retained-only, retirement-pending and observer
   failure states;
3. verify that `Unresolved` remains non-destructive while `RetainedOnly` is
   reported deterministically.

That repair should not change holder admission, Supervisor ownership, lease
deletion or Install/Uninstall behavior. A later consumer check can confirm the
diagnostic classification; it must not be used to infer physical cleanup unless
the holder evidence is independently clear.

## Focused observer repair

The authorized fixture-first repair was completed without Unity, Provider,
MCP, Install/Uninstall, process control, lease mutation, or cleanup execution.

Reproduction fixture:

- `test-cleanup-scheduling-observer.ps1`
- Synthetic project/control roots only; production PowerShell definitions were
  loaded by AST and executed in an isolated module.
- The original observer reproduced `Unresolved` with an empty-directory
  inventory. The failure detail was `Cannot bind argument to parameter 'Text'
  because it is an empty string.`

Source change:

- `Tools~/codedb-instance-engine.ps1` now converts the sorted directory
  inventory to UTF-8 bytes and hashes it with `Get-BytesSha256`, whose contract
  allows an empty byte array. Non-empty inventory digests remain byte-for-byte
  equivalent to the previous UTF-8 text hash.
- No cleanup state, lease holder, Supervisor handoff, retirement admission,
  retry, timeout, heartbeat, or Manager behavior was changed.

Focused runs (all exit 0):

```text
Mode=RetainedOnly       probe-20
Mode=RetirementPending  probe-21
Mode=ObserverFailure    probe-22
```

Assertions passed:

- `RetainedOnly` and `RetirementPending` emit deterministic dispositions with
  non-empty input snapshots and no diagnostic error.
- `ObserverFailure` remains `Unresolved` with `inputs=[]` and a bounded,
  stable diagnostic (`Cleanup scheduling input bound exceeded.`); it remains
  non-destructive.
- Empty-directory digest is the stable SHA-256 of empty UTF-8 bytes, and the
  non-empty hash matches the prior text-hash result.
- `Get-TextSha256` received zero empty values in all runs.

Static validation:

- PowerShell AST parse: PASS for the production engine and focused fixture.
- `git diff --check`: PASS for the scoped source/task paths.

The initial probe evidence above is superseded by the follow-up below. Package
export, generation publication, Unity validation, real MCP checks, and
lifecycle consumer validation remain NOT RUN.

## Follow-up: production classification and PowerShell 5.1

Evidence correction: `probe-20`, `probe-21` and `probe-22` replaced the
classification function with a test return value and ran on PowerShell 7.
They established inventory hashing and output forwarding only. They did not
prove production `RetainedOnly` / `RetirementPending` classification, Windows
PowerShell 5.1 compatibility, or stable sanitized failure codes. The earlier
source/focused-complete wording was too broad.

The fixture now imports exact production function definitions, preserves the
production hash helper, input reader, classification and authority readers,
and asserts their exact bodies. It builds synthetic instance manifests,
COMMITTED activation/operation documents, a normal removal intent and an
immutable payload copy under the task artifact root. A later versioned
retirement intent produces the real `RetirementPending` case. No real
Install/Uninstall, convergence, cleanup, process observation, Unity or MCP
entry is executed. Temporal failure/output-bound cases alone wrap the exact
input reader with explicit synthetic faults.

Additional source change, within the observer scope:

- Add `error_code`, `error_phase` and `error_type` to the existing schema-1
  scheduling record; existing disposition and input semantics are preserved.
- Emit fixed details instead of raw localized exception messages or paths.
- Preserve stable input evidence on classification failure and clear inputs
  on input failure/change, as before; output overflow remains bounded.
- The existing C# consumer reads disposition/detail without an exact-field
  allowlist, so additive diagnostic fields need no consumer code change.

| Case | Expected result |
| --- | --- |
| Original HEAD input function | Reproduces `ParameterArgumentValidationErrorEmptyStringNotAllowed,Get-TextSha256`; exact fixture stack retained |
| Retained instance + normal removal intent | `RetainedOnly` |
| Identical repeat | Identical complete observation |
| Committed versioned retirement intent | `RetirementPending` |
| Malformed removal intent | `Unresolved`, `CLEANUP_OBSERVATION_AUTHORITY_UNRESOLVED`, `CLASSIFY`; stable inputs retained |
| Oversize input file | `Unresolved`, `CLEANUP_OBSERVATION_INPUT_INVALID`, `INPUTS_BEFORE`; inputs cleared |
| Second input read throws | `Unresolved`, `CLEANUP_OBSERVATION_INPUT_INVALID`, `INPUTS_AFTER`; inputs cleared |
| Input snapshots differ | `Unresolved`, `CLEANUP_OBSERVATION_INPUT_CHANGED`, `COMPARE_INPUTS`; inputs cleared |
| Oversize output | Bounded `Unresolved`, `CLEANUP_OBSERVATION_OUTPUT_BOUND`, `SERIALIZE` |

Final command, exit 0:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .ai/tasks/v0.3.0/cdb-v03-uninstall-handoff-cleanup/test-cleanup-scheduling-observer.ps1 -RunRoot G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/ps51-final
```

Final evidence: Windows PowerShell `5.1.19041.6456`, **65 assertions PASS**.
Each observation compares all fixture directory memberships and file hashes
before/after, including the retained holder sentinel. Output assertions exclude
absolute fixture paths and sentinel contents. Empty-directory SHA-256 and
nonempty digest equivalence also pass.

Final artifacts, relative to this worktree:

- `.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/ps51-final/manifest.json`
- `.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/ps51-final/result.json`
- `.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/ps51-final/baseline-failure.json`
- `.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/ps51-final/run.log`
- Per-case `*.stdout.txt` in the same directory.

Earlier follow-up attempts retained: `ps51-01` exposed a fixture error that
copied legacy shared files outside the stable bootstrap set; `ps51-02` then
exposed the fixture's missing retired evidence manifest hash. Both were fixed
in the fixture, without changing production classification or admission. The
corrected run `ps51-03` passed 58 assertions. Adding the directly affected
output-bound case produced the final 65-assertion run; no broad regression was
started.

This is same-session source/focused evidence. Independent review, consumer
Package delivery/Unity checks, physical cleanup completion and formal
Supervisor handoff remain unconfirmed. The shutdown issue remains separately
open. No commit, export, consumer reference change or runtime operation has
been performed in this repair stage.

Final Windows PowerShell 5.1 parser checks for both changed scripts and scoped
`git diff --check` pass. C# sources and immutable payload/generation bytes are
unchanged; C# compilation and Unity EditMode were not run. The fixture proves
the empty-inventory failure mechanism, but the original Test6 runtime exception
has no captured stack; it does not establish that every historical
`Unresolved` result had this cause.

## Local freeze and exact export

The user-approved local freeze/export stage completed after the focused repair.
It did not modify a consumer project, start Unity, run MCP, perform Install or
Uninstall, control processes, delete leases, push, tag, publish, or update a
board.

Candidate commit:

```text
5218091daee807a0000866987c553c2a898b8792
```

The commit's staged tree was `b4bc0ad4950565ad5df8636a26a4322bcf23c788`.
The Package subtree contains 738 files and differs from the pre-repair parent
only at `Tools~/codedb-instance-engine.ps1`; all generation/payload metadata and
immutable `poc.46` bytes are unchanged. The Package path-provenance gate passed
before staging.

Export evidence under `.artifacts/tests/cdb-v03-uninstall-handoff-cleanup/`:

- Commit-stage production payload admission: PASS, 62 declared payload files.
- Commit-stage Package byte closure: PASS, zero mismatches.
- Exact ZIP production payload admission: PASS, 62 declared payload files.
- Exact ZIP byte closure: PASS, zero mismatches.
- Complete Git blob inventory: 738 files, zero mismatches for the staged tree,
  extracted Package and ZIP entries.
- ZIP: 3,905,217 bytes; SHA-256
  `2ae9323583efb8ca866014e44c6ac815a56bd53192443ab7e9964c6df76cbc35`.
- Package tree: `4351b0a5ca946bde8ca53a4d336a17fdfb9ebf83`.
- Generation manifest SHA-256:
  `fcf62785e22adf18068c16483e17d5318f50cc09cf291ac79c6d215313e96c58`.
- Host-current SHA-256:
  `db58da9316199566a8aecbdcb06cc5a96e566f27624581763620a759cff85c65`.
- Payload manifest SHA-256:
  `6a66678c743a378cc30b06b61e21365d31944ac230d7c02a9f1e3dee28267eac`.

The exact committed focused fixture was staged beside the extracted Package
and passed once on Windows PowerShell `5.1.19041.6456` with 65 assertions.
Its manifest binds the extracted Package sources and records zero Unity, MCP,
Provider, native-process or external-client calls. The parent commit is used
only to retrieve the explicitly named pre-repair baseline for defect
reproduction.

The post-export record is documentation-only and leaves the Package tree
unchanged. The exported candidate is therefore suitable for a separately
authorized consumer delivery gate. Unity compile/Ready, real Install and
MCP, lifecycle shutdown, physical cleanup, formal Supervisor handoff and
release acceptance remain unrun.
