# Integration control branch disposition

Stable Coder snapshot, 2026-10-28. Paths below are relative to com.rice.ai-codedb.

| Entry or decision | Disposition and responsibility |
| --- | --- |
| Tools~/codedb-integration-control.ps1 | Single integration classification/plan authority; explanatory observations cannot authorize mutations. |
| Materializer Install/Uninstall/RemoveIntegration | Common Invoke-IntegrationIntent after existing confirmation checks; existing engine locks, effect admission and transactions remain authoritative. |
| Historical removal | Existing exact v1/v2 decoders and ownership preflight remain. Current removal uses existing instance uninstall. Historical removal uses authenticated removal handoff and existing transaction. |
| V2 selection before Supervisor startup | Version comes from an exact authenticated selection, not directory existence. Missing Supervisor namespace is empty evidence; committed activation, holder checks and locked fingerprint checks still apply. |
| Supervisor buildManagementContext / observe | Package/project-bound read path without selection or daemon startup. |
| Supervisor buildContext / runtime IPC | Requires authenticated selected instance; original control namespace and strict operational-readiness schema remain. |
| Supervisor materialize ObserveIntegration | Read queue supplies authenticated runtime observation; no maintenance admission, Coordinator startup or operation replay. |
| C# RunReconcileWorker | Reads backend plan, validates binding, publishes lease and executes existing transport; no independent deployment or historical route policy. |
| C# explicit watcher lease preparation | Uses independent ObserveIntegration and rereads selected instance/epoch; no prerequisite Probe through an unavailable Supervisor. |
| TryRouteHistoricalRemoval / ResolveCurrentInstanceConvergencePlan | Production definitions/callers removed. |
| TryResolveControlContractMigrationBlock / TryResolveObsoleteInstanceBlock | Independent C# route bodies removed. |
| BackendNeedsReconcile / ShouldRunInstalledInstanceConvergence / RecoverCurrentInstanceAvailability / ShouldRunAutomaticUninstallCleanup | Old independent production policy bodies removed. |
| C# legacy host/status compatibility helpers | Retained for existing host command readers and direct tests; not called by the new RunReconcileWorker. They do not grant current runtime admission. |
| AICodedbCurrentInstanceConvergencePlan.Deploy enum | Retained serialized/test compatibility token; new observation reader rejects it. Backend never produces automatic Deploy. |
| Old private fallback helpers in Actions | Removed after Install/Uninstall management dispatch migration; no alternate writer path remains in these actions. |
| Modern Get-ProjectCodedbContext | Requires explicit execution binding; no inherited environment or flat-output fallback. |
| Get-LegacyProjectCodedbContext | Explicitly named compatibility definition; no caller in modern canonical production scripts. |
| Coordinator CLI status/stop | Retained authenticated owned-control mechanism, including historical owners. No weak context-purpose exception. |
| Candidate execution binding | Original action/operation + instance/generation/contract; activation_epoch is null before commit. |
| Activated execution binding | Exact selected instance + committed epoch. Long-lived candidate-bound owner is explicitly released/restarted after commit. |
| Failed postcommit owner handoff | Keeps COMMITTED selection/effects and reports INSTANCE_ACTIVATED_HANDOFF_FAILED; no rollback fiction or automatic replay. |
| Stable entry failure | Keeps COMMITTED selection/effects and original failed phase. |
| Manager cached facts | Bound observation supplies layers, instance and cleanup. A Ready headline does not manufacture child facts or instance identity. |
| Legacy immutable generations | Existing tracked generation files, including poc.50/51, unchanged; one generated successor poc.52. |

RETIRED-TESTS.json records tests tied to removed C# route policies. Identity, byte,
lease and strict-reader checks remain where still applicable. New backend/public
entry and execution-binding regressions replace the policy assertions. New NUnit
tests are statically compiled only; no claim that they ran in Unity.
