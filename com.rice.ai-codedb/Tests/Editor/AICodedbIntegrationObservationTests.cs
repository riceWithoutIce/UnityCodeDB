using System;
using System.Collections.Generic;
using NUnit.Framework;

namespace Rice.AI.Codedb.Editor.Tests
{
    internal sealed class AICodedbIntegrationObservationTests
    {
        [Test]
        public void ReadyWithRetainedCleanup_PreservesBoundIndependentFacts()
        {
            var context = AICodedbPaths.CaptureExecutionContext();
            var snapshot = Supervisor(context);
            var observation = Read(Ready(context, snapshot), context, snapshot);
            Assert.That(observation.Product.IsReady, Is.True);
            Assert.That(observation.Product.Observation, Is.SameAs(observation));
            Assert.That(observation.CleanupState, Is.EqualTo("PENDING"));
            Assert.That(observation.Plan, Is.EqualTo(AICodedbEditorLifecycle.AICodedbCurrentInstanceConvergencePlan.None));
            Assert.That(observation.Product.CleanupSchedulingDisposition, Is.EqualTo(AICodedbCleanupSchedulingDisposition.RetainedOnly));
            Assert.That(observation.InstanceId, Is.EqualTo(new string('a', 32)));
            Assert.That(observation.ActivationEpoch, Is.EqualTo(new string('b', 32)));
        }

        [TestCase("project")]
        [TestCase("contract")]
        [TestCase("selection")]
        [TestCase("plan")]
        [TestCase("extra")]
        [TestCase("stale")]
        public void UnboundOrContradictoryObservation_RejectsBeforeRuntimeAdmission(string defect)
        {
            var context = AICodedbPaths.CaptureExecutionContext();
            var snapshot = Supervisor(context);
            var value = Ready(context, snapshot);
            if (defect == "project") value["project_identity"] = "sha256:" + new string('0', 64);
            if (defect == "contract") ((Dictionary<string, object>)value["target"])["runtime_contract_sha256"] = new string('0', 64);
            if (defect == "selection") value["selection"] = null;
            if (defect == "plan") value["plan"] = "Deploy";
            if (defect == "extra") value["implicit_install"] = true;
            if (defect == "stale") value["observed_at_utc"] = DateTimeOffset.UtcNow.AddMinutes(-10).ToString("o");
            Assert.Throws<InvalidOperationException>(() => Read(value, context, snapshot));
        }

        [Test]
        public void DuplicateObservation_DoesNotPickLastOrMergeIdentities()
        {
            var context = AICodedbPaths.CaptureExecutionContext();
            var snapshot = Supervisor(context);
            var line = "[INTEGRATION_OBSERVATION] " + AICodedbSupervisorBridge.SerializeJsonObject(Ready(context, snapshot));
            Assert.Throws<InvalidOperationException>(() => AICodedbIntegrationObservation.Read(
                new AICodedbCommandResult(0, line + "\n" + line, string.Empty, false), context, snapshot));
        }

        private static AICodedbIntegrationObservation Read(Dictionary<string, object> value,
            AICodedbEditorExecutionContext context, AICodedbSupervisorSnapshot snapshot) =>
            AICodedbIntegrationObservation.Read(new AICodedbCommandResult(0,
                "[INTEGRATION_OBSERVATION] " + AICodedbSupervisorBridge.SerializeJsonObject(value), string.Empty, false), context, snapshot);

        private static AICodedbSupervisorSnapshot Supervisor(AICodedbEditorExecutionContext context)
        {
            var contract = AICodedbPackageRuntimeContractStore.Read(context.PackageRoot);
            return AICodedbSupervisorSnapshot.Connected(1, 1234, "fixture-lifecycle",
                AICodedbSupervisorLauncher.GetSupervisorRuntimePath(context.ProjectRoot, contract.ControlContract),
                "ready", "", "disabled", "disabled", "enabled", "online",
                AICodedbSupervisorReadinessState.CoreReady, "COORDINATOR_OPERATIONAL", "fixture readiness",
                "provider_ready", 1, contract.Target.GenerationId, contract.Target.GenerationId, contract.Sha256,
                "CURRENT", 1234, new string('a', 32), AICodedbCoordinatorFailureCategory.None, 1,
                new string('d', 32), 1, "fixture-supervisor", new string('c', 32), 1, new string('b', 32),
                DateTimeOffset.UtcNow);
        }

        private static Dictionary<string, object> Ready(AICodedbEditorExecutionContext context,
            AICodedbSupervisorSnapshot snapshot)
        {
            var contract = AICodedbPackageRuntimeContractStore.Read(context.PackageRoot);
            var evidence = new Dictionary<string, object> {
                ["schema_version"] = 1L, ["observation_id"] = snapshot.OperationalObservationId,
                ["revision"] = snapshot.OperationalObservationRevision, ["observed_at_utc"] = snapshot.ObservedAtUtc.ToString("o"),
                ["state"] = "core_ready", ["reason_code"] = snapshot.ReasonCode, ["detail"] = snapshot.Detail,
                ["coordinator_failure_category"] = "NONE", ["project_root"] = context.ProjectRoot,
                ["project_identity"] = AICodedbEditorLifecycle.CreateProjectIdentity(context.ProjectRoot),
                ["runtime"] = snapshot.RuntimePath, ["selected_instance_id"] = snapshot.SelectedInstanceId,
                ["selected_generation_id"] = snapshot.SelectedGenerationId, ["target_generation_id"] = snapshot.TargetGenerationId,
                ["runtime_contract_sha256"] = snapshot.RuntimeContractSha256, ["generation_disposition"] = snapshot.GenerationDisposition,
                ["owner_identity_version"] = snapshot.OwnerIdentityVersion, ["activation_epoch"] = snapshot.ActivationEpoch,
                ["lifecycle_id"] = snapshot.LifecycleId, ["supervisor_id"] = snapshot.SupervisorId,
                ["owner_epoch"] = snapshot.OwnerEpoch, ["supervisor_pid"] = snapshot.SupervisorProcessId };
            return new Dictionary<string, object> {
                ["schema_version"] = 2L, ["managed_by"] = "com.rice.ai-codedb",
                ["project_identity"] = AICodedbEditorLifecycle.CreateProjectIdentity(context.ProjectRoot),
                ["target"] = new Dictionary<string, object> { ["package_version"] = contract.Target.PackageVersion,
                    ["generation_id"] = contract.Target.GenerationId, ["runtime_contract_sha256"] = contract.Sha256 },
                ["producer_epoch"] = Guid.NewGuid().ToString("N"), ["observation_id"] = Guid.NewGuid().ToString("N"),
                ["revision"] = 1L, ["observed_at_utc"] = snapshot.ObservedAtUtc.ToString("o"),
                ["selection"] = new Dictionary<string, object> { ["instance_id"] = new string('a',32),
                    ["generation_id"] = contract.Target.GenerationId, ["activation_epoch"] = new string('b',32) },
                ["integration"] = "INSTALLED", ["compatibility"] = "CURRENT", ["operation"] = null,
                ["runtime"] = new Dictionary<string, object> { ["state"] = "READY", ["observation_id"] = snapshot.OperationalObservationId,
                    ["observed_at_utc"] = snapshot.ObservedAtUtc.ToString("o"), ["evidence"] = evidence, ["reason"] = "fixture" },
                ["cleanup"] = new Dictionary<string, object> { ["state"] = "PENDING", ["disposition"] = "RetainedOnly", ["state_id"] = null, ["detail"] = "fixture retention" },
                ["prerequisite"] = "Current", ["installed"] = "Current", ["configured"] = "Current", ["mcp_available"] = "Current",
                ["product_state"] = "Ready", ["plan"] = "None", ["allowed_actions"] = new List<object> {
                    new Dictionary<string, object> { ["kind"] = "Remove", ["prerequisite"] = "EXPLICIT_CONFIRMATION_AND_LOCKED_REVALIDATION", ["reason_code"] = "READY" } },
                ["reason_code"] = "READY", ["detail"] = "fixture Ready with retained cleanup"
            };
        }
    }
}
