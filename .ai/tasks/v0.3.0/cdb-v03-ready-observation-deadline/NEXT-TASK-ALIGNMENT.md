# Ready repair candidate freeze and exact artifact validation

Date: 2026-10-29. Status: LOCAL_COMMIT_EXPORT_AND_ARTIFACT_GATE_PASS.

## Objective and admitted starting point

Freeze the reviewed Ready observation repair as an attributable local candidate,
then validate its exact exported Package before discussing Test8 delivery.
Source/isolated PASS does not establish native Unity behavior or live readiness.

Existing checkout: G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission.
Branch: codex/install-quarantine-admission. Current HEAD verified as
eebb46c3b1ed2094b44d3e4e59eae2197b7b3b64. Seven production files are modified.
SOURCE-SNAPSHOT.json identifies the final reviewed implementation and fixture;
VERIFICATION.md closes original F1-F4 in source/isolated evidence classes.
All dirty/untracked history and first failures are protected.

## Proposed next execution gate: local candidate and export only

1. Prepare an exact path/hash commit manifest before staging. Include only the
   seven reviewed implementation files and explicitly enumerated task records
   and reproducible fixture inputs. Do not stage unrelated task/history files,
   generated .artifacts evidence, consumer data, or the entire .ai directory.
   Verify HEAD, index state, snapshot hashes and immutable payload identity;
   unexpected state stops the gate. No reset, clean or unrelated staging.
2. Make one local commit, then one export using the existing commit-based export
   script into a new output root. No push/tag/release. Record commit identity,
   ZIP SHA256, entry hashes, Package metadata and runtime/generation identity.
   Current preview.5/poc.52 identities are a starting hypothesis for closure,
   not permission to change versions or immutable generations. If admission
   requires a new generation/version/schema, stop and explain before widening.
3. Verify commit-stage and extracted ZIP byte closure and existing read-only
   production admission checks. Confirm selected consumers resolve the changed
   Editor/Tools sources and do not silently continue an older Supervisor path.
   No real consumer, daemon or runtime changes during this gate.
4. Execute bounded artifact-specific evidence using exact extracted production
   sources and commit-derived fixture inputs. Preserve the reviewed assertions:
   actual C# -> NamedPipe -> Node -> PowerShell observation; slow success,
   shared timeout/queue/coalescing and truthful outcome/history; normal lifecycle
   IPC -> preflight -> acceptance, shared-budget exhaustion and epoch rejection.
   Reuse pinned compiler/references and task-owned isolated processes. Do not
   rerun unchanged broad suites or reopen closed findings. Any adapter may
   relocate explicit roots only; no production substitutions/assertion weakening.
   Verify extracted Package bytes remain unchanged after validation.
5. Return exact candidate identity, artifact evidence and all findings in one
   batch. Stable writer completion precedes any needed read-only artifact review.
   Do not automatically commit postcommit receipts or advance to delivery.

The User subsequently instructed continuation of this first gate. On this route,
use one single-writer Coder and a subsequent read-only focused Verifier, inherited
main model/reasoning, with explicit bounded timings and stop conditions.

## Subsequent gates, kept separate

After exact-artifact PASS, prepare a Test8 disk delivery plan against
G:/RiceProgram/Test/CodedbTest/CodedbTest_8. The previous delivery record binds
the consumer to eebb46c/preview.5/poc.52; it is historical, not a current-state
or current-Unity-closed assertion. Require fresh human close confirmation at
reference-switch time. Preserve current instance/generation/activation, old
Package, configuration and failure evidence. Do not silently reuse old runtime
code or automatically Install/Repair/Upgrade to make the repair active; any
activation conflict returns for a separate decision.

After authorized delivery, human owns Editor selection, Unity open/close and
UI operation. Observe the new candidate once at initial open, Manager reopen,
and Play -> Edit, sequentially with stop on first anomaly and no retry/Repair.
Record Checking, actual Starting, Ready, or State unconfirmed, approximate
timings and warnings/errors. A 15-second attempt failure bound is not an overall
startup SLA: 5-second heartbeat/10-second cadence and original 30-second evidence
age remain relevant. The old three reported checks remain historical failures;
new-candidate acceptance cannot relabel them.

MCP/Provider, lease continuity, Test7 migration, shutdown/cleanup, performance
and release remain independent gates. The authorization is local commit/export
and artifact verification only. Browser/UI/CUA/process scanning, Unity/MCP
launch, consumer write and delivery remain excluded. EXPORT-EXECUTION.md records
the admitted execution boundary.
