# F02 publication claim correction and bounded re-review

Status: **PASS_TARGETED_F01_F02_F03_CLOSED**. The F02 BLOCKER in `F01-F03-REREVIEW.md` was incorrect and is withdrawn. That historical report remains preserved; this report supersedes its F02 blocker and blocked status only. No production change was needed to correct the claimed null/null publication failure.

## Correction

The existing guard at `com.rice.ai-codedb/Editor/AICodedbEditorLifecycle.cs:2694-2699` checks `!ReferenceEquals(productStatus.Observation.RuntimeSnapshot, supervisorSnapshot)`. For management-only observations both arguments are null, so `ReferenceEquals(null, null)` is true, the exception is not thrown, and publication delegates to `TryPublishIntegrationObservation`. I incorrectly interpreted a present Observation reference as requiring a non-null runtime snapshot. Consequently the previously cited lines 1019, 1049-1050, and 3280-3281 do not establish the claimed exception. This was a reviewer reasoning error, not a production defect.

## Direct evidence reviewed

Inputs were `F02-PUBLICATION-CHECK-RESULT.md`, `F02-PUBLICATION-CHECK-SNAPSHOT.json`, their declared direct receipts/manifests, the relevant task-local consumer additions, and the unchanged production guard. Parent admission reports all 14 source/harness hashes and all 8 evidence hashes matching; the snapshot records production unchanged from the admitted repair snapshot and preservation of the original review/evidence. Coder was stopped before this review.

`.artifacts/tests/bound-observation-publication-check-01/result.json` records PASS, ASSEMBLED_ISOLATED, 12.726 seconds. Its `consumer-result.json` records 61 passing checks. The task-local consumer's `PublishManagement` method reads actual production PowerShell classifier packets and calls the actual five-argument `PublishLifecycleStatusCache(result, observation.Product, true, null, null)` at line 48. It verifies:

- MissingPrerequisite and NeedsAttention observations have null runtime evidence and publish successfully through that production entry point.
- Cache revision advances, the exact management Observation remains attached, and the displayed runtime snapshot remains null.
- A reissued older runtime observation is refused afterward, proving management publication retained the accepted runtime high-water cursor.
- A product carrying non-null runtime evidence paired with a null snapshot still throws, preserving the strict tuple guard.

The manifest binds the compiled lifecycle and reader source hashes to the admitted repair hashes and the updated consumer hash. The receipt retains the existing Ready expiry, fresh-evidence recovery, terminal ordering, Manager projection, cleanup/admission separation, action history, and identity rejection checks. No test was rerun by this reviewer.

## Final disposition of original findings

| Finding | Disposition | Evidence boundary |
| --- | --- | --- |
| F01 | CLOSED | Actual Node dispatch -> production PowerShell classifier -> compiled C# reader/cache/Manager consumers in the admitted isolated assembled chain; synthetic lower/native boundaries are declared. |
| F02 | CLOSED | New authoritative management-only MissingPrerequisite/NeedsAttention publish through the actual five-argument lifecycle publication method; runtime high-water and strict non-null runtime pairing remain enforced. Prior re-review BLOCKER withdrawn as incorrect. |
| F03 | CLOSED | Previously reviewed independent integration/runtime ordering cursors and admitted terminal -> newer Starting -> delayed older Ready rejection, followed by newer valid Ready acceptance; the new receipt retains these checks. |

No remaining BLOCKER or FOLLOW-UP is returned within this correction's frozen F01-F03 scope. The targeted review is complete and stops here.

## Provenance and limits

Model/reasoning: inherited main-session configuration recorded as `gpt-6.1-sol / Max`, no override, no independent tool attestation. This review wrote only `F02-PUBLICATION-REREVIEW.md`; it made no production edit, test rerun, Coder request, scope expansion, or broader audit.

Evidence remains ASSEMBLED_ISOLATED plus static compilation, with synthetic installation/provider facts, coordinator IPC, Application native-host boundary, controlled expiry, and adversarial scheduling envelopes declared. Unity/NUnit, real Provider/MCP/UI, Test7/Test8, lease repair, generation/package byte closure, release and delivery acceptance remain unrun and outside this disposition.
