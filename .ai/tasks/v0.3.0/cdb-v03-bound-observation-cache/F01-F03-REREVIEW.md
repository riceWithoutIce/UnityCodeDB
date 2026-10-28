# F01-F03 targeted repair re-review

Status: **BLOCKED_F02_LIFECYCLE_MANAGEMENT_PUBLICATION**. This is a read-only targeted re-review of original F01-F03 and their immediate regressions. The original `VERIFICATION.md`, `RESULT.md`, and `SOURCE-SNAPSHOT.json` were preserved. The admitted repair snapshot matches all 14 repair file hashes and all 3 declared evidence hashes; the Coder was stopped before this review. No Coder test was rerun, and no Unity, NUnit, MCP, real consumer/provider, installation action, process scan/control, generation, packaging, commit, or delivery was performed.

## Evidence admitted

- `.artifacts/tests/bound-observation-assembled-repair-01/result.json`: `PASS`, `ASSEMBLED_ISOLATED`, 8.08 s.
- `.artifacts/tests/bound-observation-assembled-repair-01/consumer-result.json`: `PASS`, `ACTUAL_COMPILED_CONSUMER`, 57 checks.
- `.artifacts/tests/candidate-handoff/repair-compile-01/result.json`: `PASS`, `STATIC_COMPILE`.
- `producer-input.json` records the pinned Node and PowerShell executables, source/classifier hashes, repository-local temporary roots, and the synthetic lower installation/coordinator facts.
- Model/reasoning provenance remains inherited `gpt-6.1-sol / Max`, with no child override or independent runtime attestation.

## F01 — CLOSED for the declared isolated assembled gate

The producer receipt and `com.rice.ai-codedb/Tests~/test-codedb-project-supervisor.mjs` show a real authenticated pipe request `{command:"materialize", action:"ObserveIntegration"}` for each captured packet. The Node daemon executes its production `ObserveIntegration` dispatch, snapshots the public status before awaiting the materializer, invokes the task fixture which dot-sources the production `Tools~/codedb-integration-control.ps1`, and returns the paired status. `assembled-host.ps1` then compiles the actual Editor source set together with the explicit `UnityEngine.Application` test-host boundary and invokes `AssembledConsumer.Run`; the consumer uses the actual strict reader, lifecycle cache publication, status boundary, Manager product projection, terminal handling, and action-history code.

The 57 checks cover Starting -> Ready, the existing 30-second Ready expiry, management-only MissingPrerequisite and NeedsAttention, runtime high-water retention, terminal revision 5 -> Starting revision 10 -> delayed Ready revision 8 rejection, newer Ready acceptance, duplicate/foreign identity rejection, cleanup/admission separation, action-history isolation, and independent `NOT_EVALUATED` management reads. The receipt explicitly declares synthetic installation/provider facts, coordinator IPC, the Application native boundary, and controlled expiry. Therefore F01's previously missing assembled evidence is closed at `ASSEMBLED_ISOLATED` scope. Unity/editor, NUnit, real Provider/MCP/UI, and live consumer acceptance remain open by declaration.

## F02 — BLOCKER / P1: lifecycle management-only publication still passes a null runtime beside an observation

The repair correctly makes `AICodedbIntegrationObservation.CanReplace` accept newer authoritative management facts with `RuntimeSnapshot == null`, while retaining `_acceptedRuntimeHighWater`; the assembled consumer directly proves MissingPrerequisite and NeedsAttention publication, high-water retention, and no Ready re-aging.

However, the new tuple guard in `AICodedbEditorLifecycle.PublishLifecycleStatusCache` requires that any product carrying `productStatus.Observation` be published with the exact same runtime snapshot (`AICodedbEditorLifecycle.cs:2694-2699`). The normal lifecycle path still violates that contract when the backend management observation has no runtime evidence:

- `AICodedbEditorLifecycle.cs:1019` calls `PublishLifecycleStatusCache(result, product, true, null, ...)` in the `!runtimeEligible` branch, after `product = observation.Product` at line 998. `AICodedbIntegrationObservation.Read` always assigns that product's `Observation` reference (`AICodedbIntegrationObservation.cs:161-167`), including `NOT_EVALUATED` runtime observations.
- `AICodedbEditorLifecycle.cs:1049-1050` repeats the same invalid `(product, null)` publication if the authenticated observation command fails after the initial management read.
- `AICodedbEditorLifecycle.cs:3280-3281` makes the same call from the lease-admission management read after `AICodedbIntegrationObservation.Read(statusResult, context)` at line 3269.

Both paths therefore throw `InvalidOperationException("Product publication requires its exact runtime observation.")` instead of publishing the current MissingPrerequisite/NeedsAttention management result. The targeted assembled consumer calls `TryPublishIntegrationObservation` directly and does not traverse either lifecycle call site, so its F02 PASS does not cover this regression. This can make a normal management-only reconcile or admission path fail and hide the backend classification; it is a normal-path product publication blocker. The fix must preserve the management observation tuple while passing its actual null runtime snapshot through the dedicated observation publication path, without re-aging or replacing the retained runtime high-water cursor.

## F03 — CLOSED for the targeted ordering sequence

`TryPublishIntegrationObservation` now orders against `_acceptedIntegrationObservation` and `_acceptedRuntimeHighWater` independently of `_cachedLifecycleProductStatus` and terminal presentation. The admitted consumer receipt proves terminal revision 5, newer Starting runtime revision 20, delayed Ready runtime revision 18 rejection (including a reissued old envelope), and genuinely newer Ready runtime revision 22 acceptance. It also proves duplicate producer refusal and altered owner/activation/revision rejection. The implementation keeps producer revision ordering scoped to producer epoch and runtime ordering to supervisor owner epoch. No F03 blocker or immediate regression was found in the inspected path.

## Scope and identity review

The admitted repair snapshot has the expected allowlisted implementation/tests plus the four task-local assembled inputs; all declared hashes match. The producer input pins the existing Node/PowerShell/compiler/reference manifests and repository-local artifact/TEMP roots. The receipt declares no install, external Provider, Unity native startup, generation, packaging, or delivery mutation. No protected-state, identity, or scope drift was observed in this targeted review.

## Deferred boundaries

This review does not claim Unity/NUnit/runtime/device/UI/provider acceptance, Test7/Test8 acceptance, lease-loss root-cause repair, package/generation byte closure, or release/delivery readiness. Findings are returned once; no repair or expanded audit is authorized by this report.
