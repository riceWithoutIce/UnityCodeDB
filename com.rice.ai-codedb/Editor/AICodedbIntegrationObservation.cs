using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using AICodedbCurrentInstanceConvergencePlan = Rice.AI.Codedb.Editor.AICodedbEditorLifecycle.AICodedbCurrentInstanceConvergencePlan;

namespace Rice.AI.Codedb.Editor
{
    // A transport reader, not a second integration planner. The Package backend
    // owns plans; this reader rejects unbound, duplicate or contradictory data.
    internal sealed class AICodedbIntegrationObservation
    {
        internal string Integration { get; private set; }
        internal string Compatibility { get; private set; }
        internal string Reason { get; private set; }
        internal string InstanceId { get; private set; }
        internal string ActivationEpoch { get; private set; }
        internal string ObservationId { get; private set; }
        internal string ProducerEpoch { get; private set; }
        internal long Revision { get; private set; }
        internal DateTimeOffset ObservedAtUtc { get; private set; }
        internal AICodedbSupervisorSnapshot RuntimeSnapshot { get; private set; }
        internal string GenerationId { get; private set; }
        internal string CleanupState { get; private set; }
        internal string CleanupDetail { get; private set; }
        internal AICodedbCurrentInstanceConvergencePlan Plan { get; private set; }
        internal AICodedbProductStatus Product { get; private set; }
        internal bool IsRuntimeUnconfirmed => RuntimeSnapshot == null
            && Product.State == AICodedbProductState.Starting;

        internal bool CanReplace(AICodedbIntegrationObservation previous,
            AICodedbSupervisorSnapshot runtimeHighWater = null)
        {
            if (previous == null) return true;
            if (string.Equals(ProducerEpoch, previous.ProducerEpoch, StringComparison.Ordinal))
            {
                if (Revision <= previous.Revision) return false;
            }
            else if (ObservedAtUtc <= previous.ObservedAtUtc) return false;
            var prior = runtimeHighWater ?? previous.RuntimeSnapshot;
            var next = RuntimeSnapshot;
            if (prior == null) return true;
            // New management facts are authoritative even when prerequisite or
            // configuration admission intentionally omitted a runtime read.
            // The cache retains its runtime cursor independently.
            if (next == null) return true;
            if (next.SupervisorId == prior.SupervisorId && next.OwnerEpoch == prior.OwnerEpoch)
                return next.OperationalObservationRevision > prior.OperationalObservationRevision
                    || (next.OperationalObservationRevision == prior.OperationalObservationRevision
                        && next.OperationalObservationId == prior.OperationalObservationId
                        && next.ObservedAtUtc == prior.ObservedAtUtc);
            return next.ObservedAtUtc > prior.ObservedAtUtc;
        }

        private const string Label = "Integration observation";
        private static readonly string[] Fields = {
            "schema_version", "managed_by", "project_identity", "target", "producer_epoch",
            "observation_id", "revision", "observed_at_utc", "selection", "integration",
            "compatibility", "operation", "runtime", "cleanup", "prerequisite", "installed",
            "configured", "mcp_available", "product_state", "plan", "allowed_actions", "reason_code", "detail"
        };

        internal static AICodedbIntegrationObservation Read(
            AICodedbCommandResult result, AICodedbEditorExecutionContext context,
            AICodedbSupervisorSnapshot pairedSnapshot = null)
        {
            if (result == null || !result.Succeeded || result.OutputDrainIncomplete)
                throw new InvalidOperationException("Integration observation did not complete.");
            const string prefix = "[INTEGRATION_OBSERVATION] ";
            string json = null;
            foreach (var line in (result.StandardOutput ?? string.Empty).Split('\n'))
            {
                if (!line.StartsWith(prefix, StringComparison.Ordinal)) continue;
                if (json != null) throw new InvalidOperationException("Duplicate integration observations.");
                json = line.Substring(prefix.Length).TrimEnd('\r');
            }
            if (json == null || json.Length > 65536) throw new InvalidOperationException("Missing or oversized integration observation.");
            var value = AICodedbStrictJson.ParseObject(json, Label);
            Exact(value, Fields);
            var contract = AICodedbPackageRuntimeContractStore.Read(context.PackageRoot);
            var target = Object(value, "target");
            Exact(target, "package_version", "generation_id", "runtime_contract_sha256");
            if (AICodedbStrictJson.GetRequiredInt32(value, "schema_version", Label) != 2
                || Text(value, "managed_by") != "com.rice.ai-codedb"
                || Text(value, "project_identity") != AICodedbEditorLifecycle.CreateProjectIdentity(context.ProjectRoot)
                || Text(target, "package_version") != contract.Target.PackageVersion
                || Text(target, "generation_id") != contract.Target.GenerationId
                || Text(target, "runtime_contract_sha256") != contract.Sha256
                || AICodedbStrictJson.GetRequiredInt64(value, "revision", Label) <= 0)
                throw new InvalidOperationException("Integration observation binding is invalid.");
            Identifier(Text(value, "producer_epoch")); Identifier(Text(value, "observation_id"));
            DateTimeOffset time;
            if (!DateTimeOffset.TryParse(Text(value, "observed_at_utc"), CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind, out time)
                || time > DateTimeOffset.UtcNow.AddSeconds(5) || time < DateTimeOffset.UtcNow.AddMinutes(-2))
                throw new InvalidOperationException("Integration observation time is invalid or stale.");
            var selection = value["selection"] as Dictionary<string, object>;
            string instance = null, epoch = null;
            if (value["selection"] != null)
            {
                if (selection == null) throw new InvalidOperationException("Selection must be null or an object.");
                Exact(selection, "instance_id", "generation_id", "activation_epoch");
                instance = Text(selection, "instance_id");
                epoch = selection["activation_epoch"] == null ? null : Text(selection, "activation_epoch");
                Identifier(instance); if (epoch != null) Identifier(epoch);
                if (string.IsNullOrWhiteSpace(Text(selection, "generation_id"))) throw new InvalidOperationException("Empty selected generation.");
            }
            var runtime = Object(value, "runtime");
            Exact(runtime, "state", "observation_id", "observed_at_utc", "evidence", "reason");
            OneOf(Text(runtime, "state"), "NOT_EVALUATED", "STARTING", "READY", "UNAVAILABLE", "STOPPING", "UNCONFIRMED");
            var runtimeSnapshot = BindRuntime(runtime, pairedSnapshot, context, contract,
                instance, epoch, selection == null ? null : Text(selection, "generation_id"));
            var cleanup = Object(value, "cleanup");
            Exact(cleanup, "state", "disposition", "state_id", "detail");
            OneOf(Text(cleanup, "state"), "PENDING", "COMPLETE");
            var disposition = EnumValue<AICodedbCleanupSchedulingDisposition>(Text(cleanup, "disposition"));
            var integration = Text(value, "integration");
            OneOf(integration, "NOT_INTEGRATED", "INSTALLED", "UNINSTALLED", "UNRESOLVED");
            var compatibility = Text(value, "compatibility");
            OneOf(compatibility, "NONE", "CURRENT", "TRUSTED_PREVIOUS", "NEWER", "SEQUENCE_COLLISION", "INVALID", "UNRESOLVED");
            var plan = EnumValue<AICodedbCurrentInstanceConvergencePlan>(Text(value, "plan"));
            var product = EnumValue<AICodedbProductState>(Text(value, "product_state"));
            if (plan == AICodedbCurrentInstanceConvergencePlan.Deploy
                || (compatibility == "CURRENT" && (selection == null || epoch == null || Text(selection, "generation_id") != contract.Target.GenerationId))
                || ((plan == AICodedbCurrentInstanceConvergencePlan.Retire || plan == AICodedbCurrentInstanceConvergencePlan.RecoverAvailability)
                    && (integration != "INSTALLED" || compatibility != "CURRENT" || selection == null))
                || (product == AICodedbProductState.Ready && (Text(runtime, "state") != "READY"
                    || selection == null || runtimeSnapshot == null || !runtimeSnapshot.IsCoreReady)))
                throw new InvalidOperationException("Integration observation contains contradictory runtime admission.");
            var actions = value["allowed_actions"] as List<object>;
            if (actions == null) throw new InvalidOperationException("Action explanation must be an array.");
            var unique = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in actions)
            {
                var action = item as Dictionary<string, object>;
                if (action == null) throw new InvalidOperationException("Invalid action explanation.");
                Exact(action, "kind", "prerequisite", "reason_code");
                var kind = Text(action, "kind");
                if ((kind != "Install" && kind != "Remove") || !unique.Add(kind)
                    || Text(action, "prerequisite") != "EXPLICIT_CONFIRMATION_AND_LOCKED_REVALIDATION"
                    || string.IsNullOrWhiteSpace(Text(action, "reason_code")))
                    throw new InvalidOperationException("Invalid action explanation.");
            }
            if (value["operation"] != null)
            {
                var operation = Object(value, "operation");
                Exact(operation, "operation_id", "phase", "activation_committed", "backend_terminal", "handoff");
                Identifier(Text(operation, "operation_id"));
                AICodedbStrictJson.GetRequiredBoolean(operation, "activation_committed", Label);
                OneOf(Text(operation, "phase"), "PREPARED", "ACTIVATING", "COMMITTED");
                OneOf(Text(operation, "backend_terminal"), "NOT_EVALUATED");
                OneOf(Text(operation, "handoff"), "NOT_EVALUATED");
            }
            var reason = Text(value, "reason_code");
            var observation = new AICodedbIntegrationObservation {
                Integration = integration, Compatibility = compatibility, Reason = reason,
                InstanceId = instance, ActivationEpoch = epoch, ObservationId = Text(value, "observation_id"), Plan = plan,
                ProducerEpoch = Text(value, "producer_epoch"), Revision = AICodedbStrictJson.GetRequiredInt64(value, "revision", Label),
                ObservedAtUtc = time, RuntimeSnapshot = runtimeSnapshot,
                GenerationId = selection == null ? null : Text(selection, "generation_id"),
                CleanupState = Text(cleanup, "state"), CleanupDetail = Text(cleanup, "detail")
            };
            observation.Product = new AICodedbProductStatus(product,
                    EnumValue<AICodedbProductLayerState>(Text(value, "prerequisite")),
                    EnumValue<AICodedbProductLayerState>(Text(value, "installed")),
                    EnumValue<AICodedbProductLayerState>(Text(value, "configured")),
                    EnumValue<AICodedbProductLayerState>(Text(value, "mcp_available")), Text(value, "detail"),
                    attentionReason: reason == "MIGRATION_REQUIRED" ? AICodedbProductAttentionReason.InstanceIdentityReinstallRequired : AICodedbProductAttentionReason.None,
                    cleanupSchedulingDisposition: disposition, observation: observation);
            return observation;
        }

        // The backend document and authenticated response are one observation.
        // A same-id but altered field is not a compatible replacement.
        private static AICodedbSupervisorSnapshot BindRuntime(Dictionary<string, object> runtime,
            AICodedbSupervisorSnapshot snapshot, AICodedbEditorExecutionContext context,
            AICodedbPackageRuntimeContract contract, string instance, string epoch, string generation)
        {
            if (runtime["evidence"] == null)
            {
                if (Text(runtime, "state") != "NOT_EVALUATED" || runtime["observation_id"] != null
                    || runtime["observed_at_utc"] != null)
                    throw new InvalidOperationException("Missing paired runtime evidence.");
                return null;
            }
            var evidence = Object(runtime, "evidence");
            if (!AICodedbSupervisorProtocol.HasExactOperationalReadinessFields(evidence)
                || snapshot == null || !snapshot.IsConnected || !snapshot.HasOperationalReadinessObservation)
                throw new InvalidOperationException("Runtime observation has no authenticated paired snapshot.");
            var state = Text(evidence, "state");
            var expectedState = snapshot.IsCoreReady ? "core_ready"
                : snapshot.ReadinessState == AICodedbSupervisorReadinessState.Starting ? "starting"
                : snapshot.ReadinessState == AICodedbSupervisorReadinessState.Stopping ? "stopping" : "degraded";
            var expectedProductRuntime = state == "core_ready" ? "READY"
                : state == "starting" ? "STARTING" : state == "stopping" ? "STOPPING" : "UNAVAILABLE";
            DateTimeOffset runtimeTime;
            if (!DateTimeOffset.TryParse(Text(evidence, "observed_at_utc"), CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind, out runtimeTime)
                || runtimeTime != snapshot.ObservedAtUtc || runtimeTime.Offset != TimeSpan.Zero
                || Text(runtime, "state") != expectedProductRuntime || state != expectedState
                || Text(runtime, "observation_id") != snapshot.OperationalObservationId
                || Text(runtime, "observed_at_utc") != Text(evidence, "observed_at_utc")
                || Text(evidence, "observation_id") != snapshot.OperationalObservationId
                || AICodedbStrictJson.GetRequiredInt64(evidence, "revision", Label) != snapshot.OperationalObservationRevision
                || AICodedbStrictJson.GetRequiredInt32(evidence, "schema_version", Label) != snapshot.OperationalObservationSchemaVersion
                || Text(evidence, "owner_epoch") != snapshot.OwnerEpoch
                || Text(evidence, "supervisor_id") != snapshot.SupervisorId
                || Text(evidence, "lifecycle_id") != snapshot.LifecycleId
                || AICodedbStrictJson.GetRequiredInt32(evidence, "supervisor_pid", Label) != snapshot.SupervisorProcessId
                || AICodedbStrictJson.GetRequiredInt32(evidence, "owner_identity_version", Label) != snapshot.OwnerIdentityVersion
                || !AICodedbSupervisorProtocol.PathsEqual(Text(evidence, "project_root"), context.ProjectRoot)
                || Text(evidence, "project_identity") != AICodedbEditorLifecycle.CreateProjectIdentity(context.ProjectRoot)
                || Text(evidence, "selected_instance_id") != instance || instance != snapshot.SelectedInstanceId
                || Text(evidence, "activation_epoch") != epoch || epoch != snapshot.ActivationEpoch
                || Text(evidence, "selected_generation_id") != generation || generation != snapshot.SelectedGenerationId
                || Text(evidence, "target_generation_id") != contract.Target.GenerationId
                || Text(evidence, "target_generation_id") != snapshot.TargetGenerationId
                || Text(evidence, "runtime_contract_sha256") != contract.Sha256
                || Text(evidence, "runtime_contract_sha256") != snapshot.RuntimeContractSha256
                || Text(evidence, "generation_disposition") != snapshot.GenerationDisposition
                || !AICodedbSupervisorProtocol.PathsEqual(Text(evidence, "runtime"), snapshot.RuntimePath)
                || Text(evidence, "reason_code") != snapshot.ReasonCode || Text(evidence, "detail") != snapshot.Detail
                || Text(evidence, "coordinator_failure_category") != snapshot.CoordinatorFailureCode)
                throw new InvalidOperationException("Runtime evidence does not match its exact paired snapshot.");
            return snapshot;
        }

        private static string Text(Dictionary<string, object> value, string key) => AICodedbStrictJson.GetRequiredString(value, key, Label);
        private static Dictionary<string, object> Object(Dictionary<string, object> value, string key) =>
            value[key] as Dictionary<string, object> ?? throw new InvalidOperationException("Invalid " + key + " object.");
        private static void Identifier(string text) { if (!Regex.IsMatch(text, "\\A[0-9a-f]{32}\\z")) throw new InvalidOperationException("Invalid observation identifier."); }
        private static void Exact(Dictionary<string, object> value, params string[] names)
        {
            if (value.Count != names.Length) throw new InvalidOperationException("Unexpected observation fields.");
            foreach (var name in names) if (!value.ContainsKey(name)) throw new InvalidOperationException("Missing observation field " + name);
        }
        private static void OneOf(string value, params string[] choices) { if (Array.IndexOf(choices, value) < 0) throw new InvalidOperationException("Invalid observation value " + value); }
        private static T EnumValue<T>(string text) where T : struct
        {
            T result;
            if (!Enum.TryParse(text, false, out result) || !Enum.IsDefined(typeof(T), result) || result.ToString() != text)
                throw new InvalidOperationException("Invalid observation enum " + text);
            return result;
        }
    }
}
