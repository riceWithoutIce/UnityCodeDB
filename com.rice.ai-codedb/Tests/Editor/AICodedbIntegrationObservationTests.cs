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
            var value = Ready(context);
            var observation = Read(value, context);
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
            var value = Ready(context);
            if (defect == "project") value["project_identity"] = "sha256:" + new string('0', 64);
            if (defect == "contract") ((Dictionary<string, object>)value["target"])["runtime_contract_sha256"] = new string('0', 64);
            if (defect == "selection") value["selection"] = null;
            if (defect == "plan") value["plan"] = "Deploy";
            if (defect == "extra") value["implicit_install"] = true;
            if (defect == "stale") value["observed_at_utc"] = DateTimeOffset.UtcNow.AddMinutes(-10).ToString("o");
            Assert.Throws<InvalidOperationException>(() => Read(value, context));
        }

        [Test]
        public void DuplicateObservation_DoesNotPickLastOrMergeIdentities()
        {
            var context = AICodedbPaths.CaptureExecutionContext();
            var line = "[INTEGRATION_OBSERVATION] " + AICodedbSupervisorBridge.SerializeJsonObject(Ready(context));
            Assert.Throws<InvalidOperationException>(() => AICodedbIntegrationObservation.Read(
                new AICodedbCommandResult(0, line + "\n" + line, string.Empty, false), context));
        }

        private static AICodedbIntegrationObservation Read(Dictionary<string, object> value, AICodedbEditorExecutionContext context) =>
            AICodedbIntegrationObservation.Read(new AICodedbCommandResult(0,
                "[INTEGRATION_OBSERVATION] " + AICodedbSupervisorBridge.SerializeJsonObject(value), string.Empty, false), context);

        private static Dictionary<string, object> Ready(AICodedbEditorExecutionContext context)
        {
            var contract = AICodedbPackageRuntimeContractStore.Read(context.PackageRoot);
            return new Dictionary<string, object> {
                ["schema_version"] = 1L, ["managed_by"] = "com.rice.ai-codedb",
                ["project_identity"] = AICodedbEditorLifecycle.CreateProjectIdentity(context.ProjectRoot),
                ["target"] = new Dictionary<string, object> { ["package_version"] = contract.Target.PackageVersion,
                    ["generation_id"] = contract.Target.GenerationId, ["runtime_contract_sha256"] = contract.Sha256 },
                ["producer_epoch"] = Guid.NewGuid().ToString("N"), ["observation_id"] = Guid.NewGuid().ToString("N"),
                ["revision"] = 1L, ["observed_at_utc"] = DateTimeOffset.UtcNow.ToString("o"),
                ["selection"] = new Dictionary<string, object> { ["instance_id"] = new string('a',32),
                    ["generation_id"] = contract.Target.GenerationId, ["activation_epoch"] = new string('b',32) },
                ["integration"] = "INSTALLED", ["compatibility"] = "CURRENT", ["operation"] = null,
                ["runtime"] = new Dictionary<string, object> { ["state"] = "READY", ["observation_id"] = "synthetic-readiness",
                    ["observed_at_utc"] = DateTimeOffset.UtcNow.ToString("o"), ["reason"] = "fixture" },
                ["cleanup"] = new Dictionary<string, object> { ["state"] = "PENDING", ["disposition"] = "RetainedOnly", ["state_id"] = null, ["detail"] = "fixture retention" },
                ["prerequisite"] = "Current", ["installed"] = "Current", ["configured"] = "Current", ["mcp_available"] = "Current",
                ["product_state"] = "Ready", ["plan"] = "None", ["allowed_actions"] = new List<object> {
                    new Dictionary<string, object> { ["kind"] = "Remove", ["prerequisite"] = "EXPLICIT_CONFIRMATION_AND_LOCKED_REVALIDATION", ["reason_code"] = "READY" } },
                ["reason_code"] = "READY", ["detail"] = "fixture Ready with retained cleanup"
            };
        }
    }
}
