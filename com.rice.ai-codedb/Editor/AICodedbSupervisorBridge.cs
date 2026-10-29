using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    internal enum AICodedbSupervisorConnectionState
    {
        Disconnected,
        Connecting,
        Connected,
        Degraded
    }

    // Connection state answers whether the Bridge reached the project-local
    // process. Readiness is deliberately separate: an authenticated status
    // response can still describe a backend that is starting, rebuilding, or
    // stopped.
    internal enum AICodedbSupervisorReadinessState
    {
        Unknown,
        CoreReady,
        Starting,
        Maintenance,
        Degraded,
        Blocked,
        Stopping,
        Stopped
    }

    internal enum AICodedbCoordinatorFailureCategory
    {
        NotEvaluated,
        None,
        LaunchFailed,
        NonzeroExit,
        StartupTimeout,
        StatusUnavailable,
        UnknownFailure
    }

    internal sealed class AICodedbSupervisorSnapshot
    {
        internal AICodedbSupervisorConnectionState ConnectionState { get; }
        internal int ProtocolVersion { get; }
        internal int CoordinatorSchemaVersion { get; }
        internal AICodedbSupervisorReadinessState ReadinessState { get; }
        internal string ReasonCode { get; }
        internal string Detail { get; }
        internal int CoordinatorProcessId { get; }
        internal string LifecycleId { get; }
        internal string RuntimePath { get; }
        internal string ProviderState { get; }
        internal string ProviderReadyAtUtc { get; }
        internal string AdapterState { get; }
        internal string AdapterWorkerState { get; }
        internal string DesiredState { get; }
        internal string EditorDemand { get; }
        internal string LastEvent { get; }
        internal int SupervisorSchemaVersion { get; }
        internal string TargetGenerationId { get; }
        internal string SelectedGenerationId { get; }
        internal string RuntimeContractSha256 { get; }
        internal string GenerationDisposition { get; }
        internal int SupervisorProcessId { get; }
        internal string SelectedInstanceId { get; }
        internal int OwnerIdentityVersion { get; }
        internal string ActivationEpoch { get; }
        internal int OperationalObservationSchemaVersion { get; }
        internal string OperationalObservationId { get; }
        internal long OperationalObservationRevision { get; }
        internal string SupervisorId { get; }
        internal string OwnerEpoch { get; }
        internal AICodedbCoordinatorFailureCategory CoordinatorFailureCategory { get; }
        internal string CoordinatorFailureCode =>
            AICodedbSupervisorProtocol.GetCoordinatorFailureCategoryCode(CoordinatorFailureCategory);
        internal DateTimeOffset ObservedAtUtc { get; }
        internal bool HasOperationalReadinessObservation =>
            OperationalObservationSchemaVersion == 1
            && !string.IsNullOrWhiteSpace(OperationalObservationId)
            && OperationalObservationRevision > 0;

        internal bool IsConnected => ConnectionState == AICodedbSupervisorConnectionState.Connected;
        internal bool IsConnecting => ConnectionState == AICodedbSupervisorConnectionState.Connecting;
        internal bool IsCoreReady => IsConnected
                                      && ReadinessState == AICodedbSupervisorReadinessState.CoreReady;
        internal AICodedbSupervisorReadinessState RuntimeState => ReadinessState;
        internal string ReadinessCode => AICodedbSupervisorProtocol.GetReadinessCode(ReadinessState);

        private AICodedbSupervisorSnapshot(
            AICodedbSupervisorConnectionState connectionState,
            int protocolVersion,
            int coordinatorSchemaVersion,
            AICodedbSupervisorReadinessState readinessState,
            string reasonCode,
            string detail,
            int coordinatorProcessId,
            string lifecycleId,
            string runtimePath,
            string providerState,
            string providerReadyAtUtc,
            string adapterState,
            string adapterWorkerState,
            string desiredState,
            string editorDemand,
            string lastEvent,
            int supervisorSchemaVersion = 0,
            string targetGenerationId = "",
            string selectedGenerationId = "",
            string runtimeContractSha256 = "",
            string generationDisposition = "",
            int supervisorProcessId = 0,
            string selectedInstanceId = "",
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated,
            int operationalObservationSchemaVersion = 0,
            string operationalObservationId = "",
            long operationalObservationRevision = 0,
            string supervisorId = "",
            string ownerEpoch = "",
            int ownerIdentityVersion = 0,
            string activationEpoch = "",
            DateTimeOffset? observedAtUtc = null)
        {
            ConnectionState = connectionState;
            ProtocolVersion = protocolVersion;
            CoordinatorSchemaVersion = coordinatorSchemaVersion;
            ReadinessState = readinessState;
            ReasonCode = reasonCode ?? string.Empty;
            Detail = detail ?? string.Empty;
            CoordinatorProcessId = coordinatorProcessId;
            LifecycleId = lifecycleId ?? string.Empty;
            RuntimePath = runtimePath ?? string.Empty;
            ProviderState = providerState ?? string.Empty;
            ProviderReadyAtUtc = providerReadyAtUtc ?? string.Empty;
            AdapterState = adapterState ?? string.Empty;
            AdapterWorkerState = adapterWorkerState ?? string.Empty;
            DesiredState = desiredState ?? string.Empty;
            EditorDemand = editorDemand ?? string.Empty;
            LastEvent = lastEvent ?? string.Empty;
            SupervisorSchemaVersion = supervisorSchemaVersion;
            TargetGenerationId = targetGenerationId ?? string.Empty;
            SelectedGenerationId = selectedGenerationId ?? string.Empty;
            RuntimeContractSha256 = runtimeContractSha256 ?? string.Empty;
            GenerationDisposition = generationDisposition ?? string.Empty;
            SupervisorProcessId = supervisorProcessId;
            SelectedInstanceId = selectedInstanceId ?? string.Empty;
            OperationalObservationSchemaVersion = operationalObservationSchemaVersion;
            OperationalObservationId = operationalObservationId ?? string.Empty;
            OperationalObservationRevision = operationalObservationRevision;
            SupervisorId = supervisorId ?? string.Empty;
            OwnerEpoch = ownerEpoch ?? string.Empty;
            OwnerIdentityVersion = ownerIdentityVersion;
            ActivationEpoch = activationEpoch ?? string.Empty;
            CoordinatorFailureCategory = coordinatorFailureCategory;
            ObservedAtUtc = observedAtUtc ?? DateTimeOffset.UtcNow;
        }

        internal static AICodedbSupervisorSnapshot Disconnected(string reasonCode, string detail)
        {
            return new AICodedbSupervisorSnapshot(
                AICodedbSupervisorConnectionState.Disconnected,
                AICodedbSupervisorProtocol.Version,
                0,
                AICodedbSupervisorReadinessState.Unknown,
                reasonCode,
                detail,
                0,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty);
        }

        internal static AICodedbSupervisorSnapshot Degraded(string reasonCode, string detail)
        {
            return new AICodedbSupervisorSnapshot(
                AICodedbSupervisorConnectionState.Degraded,
                AICodedbSupervisorProtocol.Version,
                0,
                AICodedbSupervisorReadinessState.Degraded,
                reasonCode,
                detail,
                0,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty);
        }

        internal static AICodedbSupervisorSnapshot Connecting(
            string detail,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated)
        {
            return new AICodedbSupervisorSnapshot(
                AICodedbSupervisorConnectionState.Connecting,
                AICodedbSupervisorProtocol.Version,
                0,
                AICodedbSupervisorReadinessState.Starting,
                "SUPERVISOR_CONNECTING",
                detail,
                0,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                coordinatorFailureCategory: coordinatorFailureCategory);
        }

        internal static AICodedbSupervisorSnapshot Blocked(string reasonCode, string detail)
        {
            return new AICodedbSupervisorSnapshot(
                AICodedbSupervisorConnectionState.Degraded,
                AICodedbSupervisorProtocol.Version,
                0,
                AICodedbSupervisorReadinessState.Blocked,
                reasonCode,
                detail,
                0,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty);
        }

        internal static AICodedbSupervisorSnapshot Connected(
            int coordinatorSchemaVersion,
            int coordinatorProcessId,
            string lifecycleId,
            string runtimePath,
            string providerState,
            string providerReadyAtUtc,
            string adapterState,
            string adapterWorkerState,
            string desiredState,
            string editorDemand,
            AICodedbSupervisorReadinessState readinessState,
            string reasonCode,
            string detail,
            string lastEvent,
            int supervisorSchemaVersion,
            string targetGenerationId,
            string selectedGenerationId,
            string runtimeContractSha256,
            string generationDisposition,
            int supervisorProcessId,
            string selectedInstanceId,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated,
            int operationalObservationSchemaVersion = 0,
            string operationalObservationId = "",
            long operationalObservationRevision = 0,
            string supervisorId = "",
            string ownerEpoch = "",
            int ownerIdentityVersion = 0,
            string activationEpoch = "",
            DateTimeOffset? observedAtUtc = null)
        {
            return new AICodedbSupervisorSnapshot(
                AICodedbSupervisorConnectionState.Connected,
                AICodedbSupervisorProtocol.Version,
                coordinatorSchemaVersion,
                readinessState,
                reasonCode,
                detail,
                coordinatorProcessId,
                lifecycleId,
                runtimePath,
                providerState,
                providerReadyAtUtc,
                adapterState,
                adapterWorkerState,
                desiredState,
                editorDemand,
                lastEvent,
                supervisorSchemaVersion,
                targetGenerationId,
                selectedGenerationId,
                runtimeContractSha256,
                generationDisposition,
                supervisorProcessId,
                selectedInstanceId,
                coordinatorFailureCategory,
                operationalObservationSchemaVersion,
                operationalObservationId,
                operationalObservationRevision,
                supervisorId,
                ownerEpoch,
                ownerIdentityVersion,
                activationEpoch,
                observedAtUtc);
        }

        internal static AICodedbSupervisorSnapshot Reconnecting(
            AICodedbSupervisorSnapshot previousSnapshot)
        {
            if (previousSnapshot == null
                || !previousSnapshot.HasOperationalReadinessObservation)
            {
                return Connecting(
                    "The project-local Supervisor is being contacted asynchronously.");
            }

            return new AICodedbSupervisorSnapshot(
                AICodedbSupervisorConnectionState.Connecting,
                previousSnapshot.ProtocolVersion,
                previousSnapshot.CoordinatorSchemaVersion,
                previousSnapshot.ReadinessState,
                previousSnapshot.ReasonCode,
                previousSnapshot.Detail,
                previousSnapshot.CoordinatorProcessId,
                previousSnapshot.LifecycleId,
                previousSnapshot.RuntimePath,
                previousSnapshot.ProviderState,
                previousSnapshot.ProviderReadyAtUtc,
                previousSnapshot.AdapterState,
                previousSnapshot.AdapterWorkerState,
                previousSnapshot.DesiredState,
                previousSnapshot.EditorDemand,
                previousSnapshot.LastEvent,
                previousSnapshot.SupervisorSchemaVersion,
                previousSnapshot.TargetGenerationId,
                previousSnapshot.SelectedGenerationId,
                previousSnapshot.RuntimeContractSha256,
                previousSnapshot.GenerationDisposition,
                previousSnapshot.SupervisorProcessId,
                previousSnapshot.SelectedInstanceId,
                previousSnapshot.CoordinatorFailureCategory,
                previousSnapshot.OperationalObservationSchemaVersion,
                previousSnapshot.OperationalObservationId,
                previousSnapshot.OperationalObservationRevision,
                previousSnapshot.SupervisorId,
                previousSnapshot.OwnerEpoch,
                previousSnapshot.OwnerIdentityVersion,
                previousSnapshot.ActivationEpoch,
                previousSnapshot.ObservedAtUtc);
        }
    }

    /// <summary>
    /// A bounded command response returned by the project-local Supervisor.
    /// Status is always optional and is consumed through the Bridge cache;
    /// command output is retained only for the current asynchronous operation.
    /// </summary>
    internal sealed class AICodedbSupervisorCommandResponse
    {
        internal bool Succeeded { get; }
        internal int ExitCode { get; }
        internal string ErrorCode { get; }
        internal string Error { get; }
        internal string StandardOutput { get; }
        internal string StandardError { get; }
        internal AICodedbSupervisorSnapshot Snapshot { get; }
        internal string EventName { get; }
        internal long EventSequence { get; }
        internal bool OneShotFallbackAuthorized { get; }
        internal bool HasOperationEvidence { get; }
        internal bool TimedOut { get; }
        private readonly AICodedbCommandResult _boundTerminalResult;

        internal AICodedbSupervisorCommandResponse(
            bool succeeded,
            int exitCode,
            string errorCode,
            string error,
            string standardOutput,
            string standardError,
            AICodedbSupervisorSnapshot snapshot,
            string eventName,
            long eventSequence,
            bool oneShotFallbackAuthorized = false,
            bool hasOperationEvidence = false,
            bool timedOut = false,
            AICodedbCommandResult boundTerminalResult = null)
        {
            Succeeded = succeeded;
            ExitCode = exitCode;
            ErrorCode = errorCode ?? string.Empty;
            Error = error ?? string.Empty;
            StandardOutput = standardOutput ?? string.Empty;
            StandardError = standardError ?? string.Empty;
            Snapshot = snapshot;
            EventName = eventName ?? string.Empty;
            EventSequence = eventSequence;
            OneShotFallbackAuthorized = oneShotFallbackAuthorized;
            HasOperationEvidence = hasOperationEvidence;
            TimedOut = timedOut;
            _boundTerminalResult = boundTerminalResult;
        }

        internal AICodedbCommandResult ToCommandResult()
        {
            if (_boundTerminalResult != null)
            {
                if (_boundTerminalResult.SupervisorTerminalEvidence != null)
                {
                    if (string.Equals(ErrorCode, "SUPERVISOR_HANDOFF_FAILED", StringComparison.Ordinal))
                        return _boundTerminalResult.WithSupervisorHandoffWarning(ErrorCode,
                            string.IsNullOrWhiteSpace(Error) ? StandardError : Error);
                    if (Snapshot != null && string.Equals(Snapshot.ReasonCode,
                            "SUPERVISOR_HANDOFF_COMPLETE", StringComparison.Ordinal))
                        return _boundTerminalResult.WithSupervisorHandoffWarning(string.Empty, string.Empty);
                }
                return _boundTerminalResult;
            }
            var error = string.IsNullOrWhiteSpace(StandardError) ? Error : StandardError;
            if (!Succeeded && !string.IsNullOrWhiteSpace(ErrorCode))
                error = "[SUPERVISOR:" + ErrorCode + "] " + error;
            return new AICodedbCommandResult(
                ExitCode,
                StandardOutput,
                error,
                TimedOut,
                0,
                OneShotFallbackAuthorized,
                !TimedOut
                && !string.Equals(ErrorCode, "SUPERVISOR_OUTCOME_UNCONFIRMED",
                    StringComparison.Ordinal));
        }
    }

    internal static class AICodedbSupervisorProtocol
    {
        // The envelope and coordinator state schema form the minimum v0.3
        // handshake. The selected immutable coordinator is the project-local
        // Supervisor process; its schema-2 status is the compatibility proof
        // without changing the immutable generation bytes in this task.
        internal const int Version = 1;
        internal const int LegacySupervisorVersionV1 = 1;
        internal const int LegacySupervisorVersion = 2;
        internal const int SupervisorVersion = 3;
        internal const int SupervisorStateSchemaVersion = 3;
        internal const int CoordinatorStateSchemaVersion = 2;
        internal const int OperationalReadinessSchemaVersion = 1;
        internal const int MaximumMessageBytes = 64 * 1024;
        internal const int ConnectionTimeoutMilliseconds = 1500;
        // A complete passive integration observation owns one deadline. The
        // connection limit remains a sub-limit; queueing, classification and
        // response transfer consume the same remaining budget.
        internal const int ObservationTimeoutMilliseconds = 15000;
        internal const int OperationPollIntervalMilliseconds = 100;
        internal const int OperationCompletionTimeoutMilliseconds = 16 * 60 * 1000;
        internal const int LegacySupervisorDrainTimeoutMilliseconds = 30000;
        internal const int HandoffTimeoutMilliseconds = 5000;
        internal const string ClientKind = "unity-bridge";
        internal const string SupervisorRole = "project-local-supervisor";
        private static readonly HashSet<string> OperationalReadinessFields =
            new HashSet<string>(StringComparer.Ordinal)
            {
                "schema_version",
                "observation_id",
                "revision",
                "observed_at_utc",
                "state",
                "reason_code",
                "detail",
                "coordinator_failure_category",
                "project_root",
                "project_identity",
                "runtime",
                "selected_instance_id",
                "selected_generation_id",
                "target_generation_id",
                "runtime_contract_sha256",
                "generation_disposition",
                "owner_identity_version",
                "activation_epoch",
                "lifecycle_id",
                "supervisor_id",
                "owner_epoch",
                "supervisor_pid"
            };

        internal static string GetReadinessCode(AICodedbSupervisorReadinessState state)
        {
            switch (state)
            {
                case AICodedbSupervisorReadinessState.CoreReady: return "CORE_READY";
                case AICodedbSupervisorReadinessState.Starting: return "STARTING";
                case AICodedbSupervisorReadinessState.Maintenance: return "MAINTENANCE";
                case AICodedbSupervisorReadinessState.Degraded: return "DEGRADED";
                case AICodedbSupervisorReadinessState.Blocked: return "BLOCKED";
                case AICodedbSupervisorReadinessState.Stopping: return "STOPPING";
                case AICodedbSupervisorReadinessState.Stopped: return "STOPPED";
                default: return "UNKNOWN";
            }
        }

        internal static AICodedbCoordinatorFailureCategory ParseCoordinatorFailureCategory(
            string value)
        {
            switch (value)
            {
                case null: return AICodedbCoordinatorFailureCategory.NotEvaluated;
                case "NOT_EVALUATED": return AICodedbCoordinatorFailureCategory.NotEvaluated;
                case "NONE": return AICodedbCoordinatorFailureCategory.None;
                case "LAUNCH_FAILED": return AICodedbCoordinatorFailureCategory.LaunchFailed;
                case "NONZERO_EXIT": return AICodedbCoordinatorFailureCategory.NonzeroExit;
                case "STARTUP_TIMEOUT": return AICodedbCoordinatorFailureCategory.StartupTimeout;
                case "STATUS_UNAVAILABLE": return AICodedbCoordinatorFailureCategory.StatusUnavailable;
                case "UNKNOWN_FAILURE": return AICodedbCoordinatorFailureCategory.UnknownFailure;
                default: return AICodedbCoordinatorFailureCategory.UnknownFailure;
            }
        }

        internal static bool IsCoordinatorFailureCategoryCode(string value)
        {
            switch (value)
            {
                case "NOT_EVALUATED":
                case "NONE":
                case "LAUNCH_FAILED":
                case "NONZERO_EXIT":
                case "STARTUP_TIMEOUT":
                case "STATUS_UNAVAILABLE":
                case "UNKNOWN_FAILURE":
                    return true;
                default:
                    return false;
            }
        }

        internal static bool HasExactOperationalReadinessFields(
            Dictionary<string, object> value)
        {
            if (value == null || value.Count != OperationalReadinessFields.Count)
                return false;
            foreach (var field in value.Keys)
            {
                if (!OperationalReadinessFields.Contains(field))
                    return false;
            }
            return true;
        }

        internal static bool IsOperationalReadinessReason(
            string state,
            string reasonCode)
        {
            switch (state)
            {
                case "core_ready":
                    return string.Equals(reasonCode, "COORDINATOR_OPERATIONAL", StringComparison.Ordinal);
                case "starting":
                    return string.Equals(reasonCode, "COORDINATOR_STARTING", StringComparison.Ordinal);
                case "degraded":
                    return string.Equals(reasonCode, "COORDINATOR_COMPONENT_FAILED", StringComparison.Ordinal)
                           || string.Equals(reasonCode, "COORDINATOR_START_FAILED", StringComparison.Ordinal)
                           || string.Equals(reasonCode, "COORDINATOR_STATUS_UNAVAILABLE", StringComparison.Ordinal)
                           || string.Equals(reasonCode, "SUPERVISOR_STATE_PUBLISH_FAILED", StringComparison.Ordinal);
                case "stopping":
                    return string.Equals(reasonCode, "SUPERVISOR_STOPPING", StringComparison.Ordinal);
                default:
                    return false;
            }
        }

        internal static string GetCoordinatorFailureCategoryCode(
            AICodedbCoordinatorFailureCategory category)
        {
            switch (category)
            {
                case AICodedbCoordinatorFailureCategory.NotEvaluated: return "NOT_EVALUATED";
                case AICodedbCoordinatorFailureCategory.None: return "NONE";
                case AICodedbCoordinatorFailureCategory.LaunchFailed: return "LAUNCH_FAILED";
                case AICodedbCoordinatorFailureCategory.NonzeroExit: return "NONZERO_EXIT";
                case AICodedbCoordinatorFailureCategory.StartupTimeout: return "STARTUP_TIMEOUT";
                case AICodedbCoordinatorFailureCategory.StatusUnavailable: return "STATUS_UNAVAILABLE";
                default: return "UNKNOWN_FAILURE";
            }
        }

        /// <summary>
        /// Reduces authenticated Supervisor status into a stable runtime state.
        /// Returning false means the evidence itself is invalid and must not be
        /// presented as a recoverable backend failure.
        /// </summary>
        internal static bool TryResolveReadiness(
            string desiredState,
            string editorDemand,
            string providerState,
            bool adapterEnabled,
            string adapterState,
            string adapterWorkerState,
            bool adapterWorkerConfigured,
            out AICodedbSupervisorReadinessState readiness,
            out string reasonCode,
            out string detail)
        {
            readiness = AICodedbSupervisorReadinessState.Blocked;
            reasonCode = "SUPERVISOR_BLOCKED";
            detail = "The Supervisor returned an unsupported readiness state.";

            if (!IsOneOf(desiredState, "enabled", "disabled")
                || !IsOneOf(editorDemand, "online", "offline")
                || !IsOneOf(
                    providerState,
                    "starting",
                    "ready",
                    "restarting",
                    "failed",
                    "exited",
                    "draining",
                    "stopping",
                    "stopped")
                || !IsOneOf(
                    adapterState,
                    "disabled",
                    "starting",
                    "watching",
                    "pending",
                    "building",
                    "restarting",
                    "failed",
                    "draining",
                    "stopping",
                    "stopped")
                || !IsOneOf(
                    adapterWorkerState,
                    "disabled",
                    "starting",
                    "ready",
                    "restarting",
                    "draining",
                    "stopping",
                    "failed",
                    "stopped"))
            {
                return false;
            }

            if (string.Equals(desiredState, "disabled", StringComparison.Ordinal)
                || string.Equals(editorDemand, "offline", StringComparison.Ordinal)
                || string.Equals(providerState, "stopped", StringComparison.Ordinal))
            {
                readiness = AICodedbSupervisorReadinessState.Stopped;
                reasonCode = "SUPERVISOR_STOPPED";
                detail = "The project Supervisor is not demanded by an active Editor session.";
                return true;
            }

            if (string.Equals(providerState, "failed", StringComparison.Ordinal)
                || string.Equals(providerState, "exited", StringComparison.Ordinal)
                || string.Equals(adapterState, "failed", StringComparison.Ordinal)
                || string.Equals(adapterWorkerState, "failed", StringComparison.Ordinal))
            {
                readiness = AICodedbSupervisorReadinessState.Degraded;
                reasonCode = "SUPERVISOR_DEGRADED";
                detail = "The project Supervisor or one of its owned workers reported a failure.";
                return true;
            }

            if (string.Equals(providerState, "draining", StringComparison.Ordinal)
                || string.Equals(providerState, "stopping", StringComparison.Ordinal)
                || string.Equals(adapterState, "draining", StringComparison.Ordinal)
                || string.Equals(adapterState, "stopping", StringComparison.Ordinal)
                || string.Equals(adapterWorkerState, "draining", StringComparison.Ordinal)
                || string.Equals(adapterWorkerState, "stopping", StringComparison.Ordinal))
            {
                readiness = AICodedbSupervisorReadinessState.Stopping;
                reasonCode = "SUPERVISOR_STOPPING";
                detail = "The project Supervisor is finishing an owned shutdown.";
                return true;
            }

            if (!string.Equals(providerState, "ready", StringComparison.Ordinal))
            {
                readiness = AICodedbSupervisorReadinessState.Starting;
                reasonCode = "SUPERVISOR_STARTING";
                detail = "The project Supervisor is starting or restarting its Provider.";
                return true;
            }

            if (!adapterEnabled)
            {
                if (!string.Equals(adapterState, "disabled", StringComparison.Ordinal)
                    || !string.Equals(adapterWorkerState, "disabled", StringComparison.Ordinal))
                    return false;

                readiness = AICodedbSupervisorReadinessState.CoreReady;
                reasonCode = "CORE_READY";
                detail = "The project Supervisor and Provider are ready.";
                return true;
            }

            if (string.Equals(adapterState, "disabled", StringComparison.Ordinal)
                || (!adapterWorkerConfigured
                    && !string.Equals(adapterWorkerState, "disabled", StringComparison.Ordinal)))
                return false;

            if (string.Equals(adapterState, "pending", StringComparison.Ordinal)
                || string.Equals(adapterState, "building", StringComparison.Ordinal)
                || string.Equals(adapterState, "starting", StringComparison.Ordinal)
                || string.Equals(adapterState, "restarting", StringComparison.Ordinal)
                || string.Equals(adapterWorkerState, "starting", StringComparison.Ordinal)
                || string.Equals(adapterWorkerState, "restarting", StringComparison.Ordinal))
            {
                readiness = AICodedbSupervisorReadinessState.Maintenance;
                reasonCode = "SUPERVISOR_MAINTENANCE";
                detail = "The Provider is ready while the project adapter is preparing.";
                return true;
            }

            if (!string.Equals(adapterState, "watching", StringComparison.Ordinal)
                || (adapterWorkerConfigured
                    && !string.Equals(adapterWorkerState, "ready", StringComparison.Ordinal)))
                return false;

            readiness = AICodedbSupervisorReadinessState.CoreReady;
            reasonCode = "CORE_READY";
            detail = "The project Supervisor, Provider, and enabled adapter are ready.";
            return true;
        }

        internal static bool ShouldReuseReconnect(bool force, bool inFlight)
        {
            return inFlight && !force;
        }

        private static bool IsOneOf(string value, params string[] allowed)
        {
            if (value == null)
                return false;
            foreach (var candidate in allowed)
            {
                if (string.Equals(value, candidate, StringComparison.Ordinal))
                    return true;
            }
            return false;
        }

        internal static string BuildStatusRequest(string authToken, string requestId)
        {
            if (string.IsNullOrWhiteSpace(authToken))
                throw new ArgumentException("An IPC auth token is required.", nameof(authToken));
            if (string.IsNullOrWhiteSpace(requestId))
                throw new ArgumentException("An IPC request id is required.", nameof(requestId));

            var request = "{\"auth_token\":\""
                   + EscapeJson(authToken)
                   + "\",\"command\":\"status\",\"protocol_version\":"
                   + Version.ToString(System.Globalization.CultureInfo.InvariantCulture)
                   + ",\"client_kind\":\""
                   + ClientKind
                   + "\",\"request_id\":\""
                   + EscapeJson(requestId)
                   + "\"}";
            if (Encoding.UTF8.GetByteCount(request) > MaximumMessageBytes)
                throw new ArgumentException("The Supervisor request exceeds the IPC message limit.", nameof(authToken));
            return request;
        }

        internal static string BuildCommandRequest(
            string authToken,
            string requestId,
            string command,
            string action,
            string expectedLifecycleId,
            bool confirmedProjectMutation,
            string managerActionId = null,
            long observationDeadlineUnixMilliseconds = 0)
        {
            if (string.IsNullOrWhiteSpace(authToken))
                throw new ArgumentException("An IPC auth token is required.", nameof(authToken));
            if (string.IsNullOrWhiteSpace(requestId))
                throw new ArgumentException("An IPC request id is required.", nameof(requestId));
            if (string.IsNullOrWhiteSpace(command))
                throw new ArgumentException("A Supervisor command is required.", nameof(command));

            var builder = new StringBuilder();
            builder.Append("{\"auth_token\":\"")
                .Append(EscapeJson(authToken))
                .Append("\",\"command\":\"")
                .Append(EscapeJson(command))
                .Append("\",\"protocol_version\":")
                .Append(Version.ToString(System.Globalization.CultureInfo.InvariantCulture))
                .Append(",\"client_kind\":\"")
                .Append(ClientKind)
                .Append("\",\"request_id\":\"")
                .Append(EscapeJson(requestId))
                .Append("\"");
            if (!string.IsNullOrWhiteSpace(action))
                builder.Append(",\"action\":\"").Append(EscapeJson(action)).Append("\"");
            if (!string.IsNullOrWhiteSpace(expectedLifecycleId))
                builder.Append(",\"expected_lifecycle_id\":\"").Append(EscapeJson(expectedLifecycleId)).Append("\"");
            if (confirmedProjectMutation)
                builder.Append(",\"confirmed_project_mutation\":true");
            if (!string.IsNullOrWhiteSpace(managerActionId))
            {
                if (!IsManagerActionId(managerActionId))
                    throw new ArgumentException("The Manager action id is invalid.", nameof(managerActionId));
                builder.Append(",\"manager_action_id\":\"")
                    .Append(EscapeJson(managerActionId))
                    .Append("\"");
            }
            if (observationDeadlineUnixMilliseconds > 0)
                builder.Append(",\"observation_deadline_epoch_ms\":")
                    .Append(observationDeadlineUnixMilliseconds.ToString(CultureInfo.InvariantCulture));
            builder.Append('}');
            var request = builder.ToString();
            if (Encoding.UTF8.GetByteCount(request) > MaximumMessageBytes)
                throw new ArgumentException("The Supervisor request exceeds the IPC message limit.", nameof(command));
            return request;
        }

        internal static bool IsManagerActionId(string value)
        {
            if (string.IsNullOrWhiteSpace(value) || value.Length != 32)
                return false;
            foreach (var character in value)
            {
                if (!((character >= '0' && character <= '9')
                      || (character >= 'a' && character <= 'f')))
                    return false;
            }
            return true;
        }

        internal static string BuildOperationRequest(
            string authToken,
            string requestId,
            string operationId)
        {
            if (string.IsNullOrWhiteSpace(authToken))
                throw new ArgumentException("An IPC auth token is required.", nameof(authToken));
            if (string.IsNullOrWhiteSpace(requestId))
                throw new ArgumentException("An IPC request id is required.", nameof(requestId));
            if (string.IsNullOrWhiteSpace(operationId))
                throw new ArgumentException("A Supervisor operation id is required.", nameof(operationId));

            var request = "{\"auth_token\":\""
                          + EscapeJson(authToken)
                          + "\",\"command\":\"operation\",\"operation_id\":\""
                          + EscapeJson(operationId)
                          + "\",\"protocol_version\":"
                          + Version.ToString(System.Globalization.CultureInfo.InvariantCulture)
                          + ",\"client_kind\":\""
                          + ClientKind
                          + "\",\"request_id\":\""
                          + EscapeJson(requestId)
                          + "\"}";
            if (Encoding.UTF8.GetByteCount(request) > MaximumMessageBytes)
                throw new ArgumentException("The Supervisor operation request exceeds the IPC message limit.", nameof(operationId));
            return request;
        }

        internal static bool TryGetWindowsPipeName(string value, out string pipeName)
        {
            pipeName = string.Empty;
            const string prefix = @"\\.\pipe\";
            if (string.IsNullOrWhiteSpace(value)
                || !value.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                return false;

            var candidate = value.Substring(prefix.Length);
            if (candidate.Length == 0
                || candidate.IndexOf('\\') >= 0
                || candidate.IndexOf('/') >= 0
                || candidate.IndexOf('\0') >= 0)
                return false;

            pipeName = candidate;
            return true;
        }

        internal static bool TryGetExpectedWindowsPipeName(
            string projectRoot,
            string runtime,
            out string pipeName)
        {
            pipeName = string.Empty;
            if (string.IsNullOrWhiteSpace(projectRoot) || string.IsNullOrWhiteSpace(runtime))
                return false;

            try
            {
                var input = AICodedbPaths.NormalizePath(projectRoot).ToLowerInvariant()
                            + "\n"
                            + AICodedbPaths.NormalizePath(runtime).ToLowerInvariant();
                byte[] digest;
                using (var sha256 = SHA256.Create())
                    digest = sha256.ComputeHash(Encoding.UTF8.GetBytes(input));

                var hex = new StringBuilder(digest.Length * 2);
                for (var index = 0; index < digest.Length; index++)
                    hex.Append(digest[index].ToString("x2", System.Globalization.CultureInfo.InvariantCulture));

                pipeName = "codedb-watch-" + hex.ToString().Substring(0, 20);
                return true;
            }
            catch
            {
                pipeName = string.Empty;
                return false;
            }
        }

        internal static bool TryGetLegacySupervisorPipeName(
            string serializedProjectRoot,
            string serializedRuntime,
            out string pipeName)
        {
            pipeName = string.Empty;
            if (string.IsNullOrWhiteSpace(serializedProjectRoot)
                || string.IsNullOrWhiteSpace(serializedRuntime))
                return false;

            try
            {
                var input = serializedProjectRoot + "\n" + serializedRuntime;
                byte[] digest;
                using (var sha256 = SHA256.Create())
                    digest = sha256.ComputeHash(Encoding.UTF8.GetBytes(input));

                var hex = new StringBuilder(digest.Length * 2);
                for (var index = 0; index < digest.Length; index++)
                    hex.Append(digest[index].ToString("x2", System.Globalization.CultureInfo.InvariantCulture));

                pipeName = "codedb-supervisor-" + hex.ToString().Substring(0, 20);
                return true;
            }
            catch
            {
                pipeName = string.Empty;
                return false;
            }
        }

        internal static bool TryGetExpectedSupervisorPipeName(
            string projectRoot,
            string runtime,
            out string pipeName)
        {
            pipeName = string.Empty;
            if (!TryGetExpectedWindowsPipeName(projectRoot, runtime, out var coordinatorName))
                return false;
            var suffix = coordinatorName.StartsWith("codedb-watch-", StringComparison.OrdinalIgnoreCase)
                ? coordinatorName.Substring("codedb-watch-".Length)
                : coordinatorName;
            pipeName = "codedb-supervisor-" + suffix;
            return true;
        }

        internal static bool IsExpectedSupervisorPipeName(
            string actualPipeName,
            string projectRoot,
            string runtime,
            string serializedProjectRoot,
            string serializedRuntime)
        {
            if (string.IsNullOrWhiteSpace(actualPipeName))
                return false;
            return TryGetExpectedSupervisorPipeName(projectRoot, runtime, out var canonical)
                   && string.Equals(actualPipeName, canonical, StringComparison.OrdinalIgnoreCase);
        }

        internal static bool PathsEqual(string left, string right)
        {
            if (string.IsNullOrWhiteSpace(left) || string.IsNullOrWhiteSpace(right))
                return false;

            try
            {
                return string.Equals(
                    AICodedbPaths.NormalizePath(left).TrimEnd('/', '\\'),
                    AICodedbPaths.NormalizePath(right).TrimEnd('/', '\\'),
                    StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                return false;
            }
        }

        internal static bool IsInsideRoot(string root, string path)
        {
            if (string.IsNullOrWhiteSpace(root) || string.IsNullOrWhiteSpace(path))
                return false;

            try
            {
                var normalizedRoot = AICodedbPaths.NormalizePath(root).TrimEnd('/', '\\');
                var normalizedPath = AICodedbPaths.NormalizePath(path);
                return string.Equals(normalizedRoot, normalizedPath, StringComparison.OrdinalIgnoreCase)
                       || normalizedPath.StartsWith(normalizedRoot + "/", StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                return false;
            }
        }

        internal static string EscapeJson(string value)
        {
            var builder = new StringBuilder(value.Length + 8);
            foreach (var character in value)
            {
                switch (character)
                {
                    case '\\': builder.Append("\\\\"); break;
                    case '"': builder.Append("\\\""); break;
                    case '\r': builder.Append("\\r"); break;
                    case '\n': builder.Append("\\n"); break;
                    case '\t': builder.Append("\\t"); break;
                    default: builder.Append(character); break;
                }
            }
            return builder.ToString();
        }
    }

    internal sealed class AICodedbSupervisorBridge : IDisposable
    {
        // A reconnect can overlap a domain reload. Keep cancellation ownership
        // explicit so the worker and the lifecycle callback cannot dispose the
        // same source twice.
        private sealed class WorkerCancellation : IDisposable
        {
            internal readonly CancellationTokenSource Source = new CancellationTokenSource();
            private int _disposed;

            internal void Cancel()
            {
                try
                {
                    Source.Cancel();
                }
                catch (ObjectDisposedException)
                {
                    // The worker may have completed and disposed the source.
                }
            }

            public void Dispose()
            {
                if (Interlocked.Exchange(ref _disposed, 1) != 0)
                    return;
                Source.Dispose();
            }
        }

        private sealed class SupervisorMessageTooLargeException : InvalidOperationException
        {
            internal SupervisorMessageTooLargeException()
                : base("The Supervisor response exceeds the IPC message limit.")
            {
            }
        }

        private readonly struct SupervisorRuntimeIdentity
        {
            internal string Runtime { get; }
            internal string PipeName { get; }
            internal string AuthToken { get; }
            internal string TargetGenerationId { get; }
            internal string SelectedGenerationId { get; }
            internal string SelectedInstanceId { get; }
            internal string RuntimeContractSha256 { get; }
            internal AICodedbControlContractIdentity ControlContract { get; }
            internal string GenerationDisposition { get; }
            internal int OwnerIdentityVersion { get; }
            internal string ActivationEpoch { get; }
            internal int SupervisorProtocolVersion { get; }
            internal string OwnerEpoch { get; }
            internal int SupervisorProcessId { get; }
            internal string ProcessStartIdentity { get; }
            internal string ExecutablePath { get; }
            internal string ArgvSha256 { get; }

            internal SupervisorRuntimeIdentity(
                string runtime,
                string pipeName,
                string authToken,
                string targetGenerationId,
                string selectedGenerationId,
                string selectedInstanceId,
                string runtimeContractSha256,
                AICodedbControlContractIdentity controlContract,
                string generationDisposition,
                int ownerIdentityVersion,
                string activationEpoch,
                int supervisorProtocolVersion,
                string ownerEpoch,
                int supervisorProcessId,
                string processStartIdentity,
                string executablePath,
                string argvSha256)
            {
                Runtime = runtime;
                PipeName = pipeName;
                AuthToken = authToken;
                TargetGenerationId = targetGenerationId;
                SelectedGenerationId = selectedGenerationId;
                SelectedInstanceId = selectedInstanceId ?? string.Empty;
                RuntimeContractSha256 = runtimeContractSha256;
                ControlContract = controlContract;
                GenerationDisposition = generationDisposition;
                OwnerIdentityVersion = ownerIdentityVersion;
                ActivationEpoch = activationEpoch ?? string.Empty;
                SupervisorProtocolVersion = supervisorProtocolVersion;
                OwnerEpoch = ownerEpoch;
                SupervisorProcessId = supervisorProcessId;
                ProcessStartIdentity = processStartIdentity;
                ExecutablePath = executablePath;
                ArgvSha256 = argvSha256;
            }
        }

        private const long CoordinatorStateMaximumBytes = 128 * 1024;
        private const long SupervisorStateMaximumBytes = 128 * 1024;
        private readonly object _gate = new object();
        private AICodedbSupervisorSnapshot _cachedSnapshot =
            AICodedbSupervisorSnapshot.Disconnected("NOT_CONNECTED", "The CodeDB Supervisor has not been contacted.");
        private Task<AICodedbSupervisorSnapshot> _inFlight;
        private WorkerCancellation _cancellation;
        private Task<AICodedbSupervisorSnapshot> _observationInFlight;
        private WorkerCancellation _observationCancellation;
        private int _observationEpoch;
        private int _epoch;
        private bool _disposed;
        private string _connectedStatePath = string.Empty;

        internal AICodedbSupervisorSnapshot CachedSnapshot
        {
            get
            {
                lock (_gate)
                    return _cachedSnapshot;
            }
        }

        internal Task<AICodedbSupervisorSnapshot> ReconnectAsync(string projectRoot, bool force = false)
        {
            if (string.IsNullOrWhiteSpace(projectRoot))
                return Task.FromResult(AICodedbSupervisorSnapshot.Degraded("INVALID_PROJECT_ROOT", "The Unity project root is empty."));

            lock (_gate)
            {
                if (_disposed)
                    return Task.FromResult(AICodedbSupervisorSnapshot.Disconnected("DISPOSED", "The Unity Editor lifecycle is closing."));
                if (AICodedbSupervisorProtocol.ShouldReuseReconnect(
                        force,
                        _inFlight != null && !_inFlight.IsCompleted))
                    return _inFlight;

                if (force && _cancellation != null)
                    _cancellation.Cancel();

                var cancellation = new WorkerCancellation();
                var epoch = ++_epoch;
                _cachedSnapshot = CreateReconnectInFlightSnapshot(_cachedSnapshot);
                var worker = Task.Run(
                    () => ConnectWorker(projectRoot, cancellation.Source.Token),
                    cancellation.Source.Token);
                _cancellation = cancellation;
                _inFlight = ObserveWorkerAsync(worker, cancellation, epoch);
                return _inFlight;
            }
        }

        /// <summary>
        /// Reads and authenticates an already-published Supervisor state without
        /// starting, materializing, repairing, cleaning up, or taking ownership
        /// of any runtime. This is intentionally separate from ReconnectAsync:
        /// the Editor heartbeat may use it as a passive operational observation.
        /// </summary>
        internal Task<AICodedbSupervisorSnapshot> ObserveOperationalStatusAsync(
            string projectRoot,
            CancellationToken cancellationToken = default(CancellationToken))
        {
            if (cancellationToken.IsCancellationRequested)
                return Task.FromCanceled<AICodedbSupervisorSnapshot>(cancellationToken);
            if (string.IsNullOrWhiteSpace(projectRoot))
                return Task.FromResult(AICodedbSupervisorSnapshot.Degraded(
                    "INVALID_PROJECT_ROOT",
                    "The Unity project root is empty."));

            lock (_gate)
            {
                if (_disposed)
                    return Task.FromResult(AICodedbSupervisorSnapshot.Disconnected(
                        "DISPOSED",
                        "The Unity Editor lifecycle is closing."));
                if (_observationInFlight != null && !_observationInFlight.IsCompleted)
                    return _observationInFlight;
                if (_inFlight != null && !_inFlight.IsCompleted)
                    return Task.FromResult(AICodedbSupervisorSnapshot.Degraded(
                        "SUPERVISOR_RECONNECT_IN_FLIGHT",
                        "Operational observation was deferred while Supervisor reconnect was in flight."));

                var cancellation = new WorkerCancellation();
                var epoch = ++_observationEpoch;
                var worker = Task.Run(
                    () => ObserveOperationalStatusWorker(projectRoot, cancellation.Source.Token),
                    cancellation.Source.Token);
                _observationCancellation = cancellation;
                _observationInFlight = ObserveOperationalWorkerAsync(worker, cancellation, epoch);
                return _observationInFlight;
            }
        }

        internal static AICodedbSupervisorSnapshot CreateReconnectInFlightSnapshot(
            AICodedbSupervisorSnapshot previousSnapshot)
        {
            // Reconnect preserves one complete revision-bound observation or
            // publishes a fresh transitional snapshot. Individual fields are
            // never carried across revisions on their own.
            return AICodedbSupervisorSnapshot.Reconnecting(previousSnapshot);
        }

        internal Task<AICodedbSupervisorCommandResponse> SendCommandAsync(
            string projectRoot,
            string command,
            string action = null,
            string expectedLifecycleId = null,
            bool confirmedProjectMutation = false,
            CancellationToken cancellationToken = default(CancellationToken),
            string managerActionId = null)
        {
            if (cancellationToken.IsCancellationRequested)
                return Task.FromCanceled<AICodedbSupervisorCommandResponse>(cancellationToken);
            if (string.IsNullOrWhiteSpace(projectRoot))
            {
                return Task.FromResult(new AICodedbSupervisorCommandResponse(
                    false,
                    4,
                    "INVALID_PROJECT_ROOT",
                    "The Unity project root is empty.",
                    string.Empty,
                    string.Empty,
                    CachedSnapshot,
                    string.Empty,
                    0));
            }

            return Task.Run(
                () => SendCommandWorker(
                    projectRoot,
                    command,
                    action,
                    expectedLifecycleId,
                    confirmedProjectMutation,
                    cancellationToken,
                    true,
                    managerActionId),
                cancellationToken);
        }

        /// <summary>Read the backend product through an existing authenticated
        /// owner only. A periodic observation never starts or repairs a daemon.</summary>
        internal Task<AICodedbSupervisorCommandResponse> ObserveIntegrationAsync(
            string projectRoot, CancellationToken cancellationToken)
        {
            return ObserveIntegrationAsync(projectRoot, cancellationToken, 0L);
        }

        internal Task<AICodedbSupervisorCommandResponse> ObserveIntegrationAsync(
            string projectRoot,
            CancellationToken cancellationToken,
            long observationDeadlineUnixMilliseconds)
        {
            return Task.Run(() => SendCommandWorker(projectRoot, "materialize", "ObserveIntegration",
                null, false, cancellationToken, false, null, observationDeadlineUnixMilliseconds), cancellationToken);
        }

        internal Task<AICodedbSupervisorCommandResponse> RecoverManagerActionAsync(
            string projectRoot,
            string managerActionId,
            CancellationToken cancellationToken = default(CancellationToken))
        {
            if (!AICodedbSupervisorProtocol.IsManagerActionId(managerActionId))
                throw new ArgumentException("The Manager action id is invalid.", nameof(managerActionId));
            return Task.Run(
                () => SendCommandWorker(
                    projectRoot,
                    "manager_action_operation",
                    managerActionId,
                    null,
                    false,
                    cancellationToken,
                    false,
                    null),
                cancellationToken);
        }

        /// <summary>
        /// Requests final shutdown only when existing Supervisor evidence can
        /// be authenticated. This path never launches a missing Supervisor.
        /// </summary>
        internal Task<AICodedbSupervisorCommandResponse> RequestOwnedShutdownAsync(
            string projectRoot,
            string expectedLifecycleId)
        {
            if (string.IsNullOrWhiteSpace(projectRoot))
            {
                return Task.FromResult(new AICodedbSupervisorCommandResponse(
                    true,
                    0,
                    "SUPERVISOR_ALREADY_STOPPED",
                    string.Empty,
                    string.Empty,
                    string.Empty,
                    AICodedbSupervisorSnapshot.Disconnected(
                        "SUPERVISOR_ALREADY_STOPPED",
                        "No project Supervisor shutdown was required."),
                    string.Empty,
                    0));
            }

            return Task.Run(
                () => SendCommandWorker(
                    projectRoot,
                    "shutdown",
                    null,
                    expectedLifecycleId,
                    false,
                    CancellationToken.None,
                    false));
        }

        internal AICodedbSupervisorCommandResponse SendCommand(
            string projectRoot,
            string command,
            string action = null,
            string expectedLifecycleId = null,
            bool confirmedProjectMutation = false,
            CancellationToken cancellationToken = default(CancellationToken))
        {
            return SendCommandWorker(
                projectRoot,
                command,
                action,
                expectedLifecycleId,
                confirmedProjectMutation,
                cancellationToken);
        }

        internal void Invalidate()
        {
            lock (_gate)
            {
                ++_epoch;
                ++_observationEpoch;
                if (_cancellation != null)
                    _cancellation.Cancel();
                if (_observationCancellation != null)
                    _observationCancellation.Cancel();
                _cachedSnapshot = AICodedbSupervisorSnapshot.Disconnected(
                    "RECONNECT_REQUIRED",
                    "The Unity domain was reloaded; the Supervisor connection will be re-established asynchronously.");
            }
        }

        public void Dispose()
        {
            lock (_gate)
            {
                if (_disposed)
                    return;
                _disposed = true;
                ++_epoch;
                ++_observationEpoch;
                if (_cancellation != null)
                    _cancellation.Cancel();
                if (_observationCancellation != null)
                    _observationCancellation.Cancel();
                _cachedSnapshot = AICodedbSupervisorSnapshot.Disconnected(
                    "DISPOSED",
                    "The Unity Editor lifecycle is closing.");
            }
        }

        private async Task<AICodedbSupervisorSnapshot> ObserveWorkerAsync(
            Task<AICodedbSupervisorSnapshot> worker,
            WorkerCancellation cancellation,
            int epoch)
        {
            AICodedbSupervisorSnapshot result;
            try
            {
                result = await worker.ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                result = AICodedbSupervisorSnapshot.Disconnected(
                    "CANCELLED",
                    "The previous Supervisor connection attempt was superseded.");
            }
            catch (SupervisorMessageTooLargeException)
            {
                result = AICodedbSupervisorSnapshot.Blocked(
                    "RESPONSE_TOO_LARGE",
                    "The Supervisor response exceeds the IPC message limit.");
            }
            catch (InvalidOperationException exception)
            {
                result = AICodedbSupervisorSnapshot.Blocked(
                    "INVALID_SUPERVISOR_EVIDENCE",
                    exception.Message);
            }
            catch (KeyNotFoundException exception)
            {
                result = AICodedbSupervisorSnapshot.Blocked(
                    "INVALID_SUPERVISOR_EVIDENCE",
                    exception.Message);
            }
            catch (DecoderFallbackException exception)
            {
                result = AICodedbSupervisorSnapshot.Blocked(
                    "INVALID_SUPERVISOR_EVIDENCE",
                    "The Supervisor response is not valid UTF-8. " + exception.Message);
            }
            catch (Exception exception)
            {
                result = AICodedbSupervisorSnapshot.Degraded("BRIDGE_ERROR", exception.Message);
            }

            lock (_gate)
            {
                if (epoch == _epoch && !_disposed)
                {
                    _cachedSnapshot = result;
                    _inFlight = null;
                }
            }
            cancellation.Dispose();
            return result;
        }

        private async Task<AICodedbSupervisorSnapshot> ObserveOperationalWorkerAsync(
            Task<AICodedbSupervisorSnapshot> worker,
            WorkerCancellation cancellation,
            int epoch)
        {
            AICodedbSupervisorSnapshot result;
            try
            {
                result = await worker.ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                result = AICodedbSupervisorSnapshot.Disconnected(
                    "CANCELLED",
                    "The operational observation was superseded by an Editor lifecycle boundary.");
            }
            catch (SupervisorMessageTooLargeException)
            {
                result = AICodedbSupervisorSnapshot.Blocked(
                    "RESPONSE_TOO_LARGE",
                    "The Supervisor response exceeds the IPC message limit.");
            }
            catch (InvalidOperationException exception)
            {
                result = AICodedbSupervisorSnapshot.Blocked(
                    "INVALID_SUPERVISOR_EVIDENCE",
                    exception.Message);
            }
            catch (KeyNotFoundException exception)
            {
                result = AICodedbSupervisorSnapshot.Blocked(
                    "INVALID_SUPERVISOR_EVIDENCE",
                    exception.Message);
            }
            catch (DecoderFallbackException exception)
            {
                result = AICodedbSupervisorSnapshot.Blocked(
                    "INVALID_SUPERVISOR_EVIDENCE",
                    "The Supervisor response is not valid UTF-8. " + exception.Message);
            }
            catch (Exception exception)
            {
                result = AICodedbSupervisorSnapshot.Degraded("BRIDGE_ERROR", exception.Message);
            }

            lock (_gate)
            {
                if (epoch == _observationEpoch && !_disposed)
                {
                    _observationInFlight = null;
                    _observationCancellation = null;
                }
            }
            cancellation.Dispose();
            return result;
        }

        private static AICodedbSupervisorSnapshot ObserveOperationalStatusWorker(
            string projectRoot,
            CancellationToken cancellationToken)
        {
            AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.FileSystem);
            AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.SynchronousIpc);
            var normalizedRoot = AICodedbPaths.NormalizePath(projectRoot).TrimEnd('/', '\\');
            try
            {
                var context = AICodedbPaths.CaptureExecutionContext();
                var runtimeContract = AICodedbPackageRuntimeContractStore.Read(context.PackageRoot);
                var statePath = AICodedbSupervisorLauncher.GetSupervisorStatePath(
                    normalizedRoot,
                    runtimeContract.ControlContract);
                if (!File.Exists(statePath))
                {
                    return AICodedbSupervisorSnapshot.Disconnected(
                        "SUPERVISOR_STATE_UNAVAILABLE",
                        "No published project Supervisor state is available for passive observation.");
                }

                cancellationToken.ThrowIfCancellationRequested();
                return ConnectSupervisorWorker(
                    normalizedRoot,
                    statePath,
                    context.PackageRoot,
                    runtimeContract,
                    cancellationToken);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception exception)
            {
                return AICodedbSupervisorSnapshot.Degraded(
                    "SUPERVISOR_OBSERVATION_FAILED",
                    exception.Message);
            }
        }

        private static AICodedbSupervisorSnapshot ConnectWorker(
            string projectRoot,
            CancellationToken cancellationToken)
        {
            AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.FileSystem);
            AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.Process);
            AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.SynchronousIpc);
            AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.PowerShellOrNode);
            var normalizedRoot = AICodedbPaths.NormalizePath(projectRoot).TrimEnd('/', '\\');
            try
            {
                var context = AICodedbPaths.CaptureExecutionContext();
                var runtimeContract = AICodedbPackageRuntimeContractStore.Read(context.PackageRoot);
                var supervisorStatePath = AICodedbSupervisorLauncher.GetSupervisorStatePath(
                    normalizedRoot,
                    runtimeContract.ControlContract);
                var stateExistedBeforeLaunch = File.Exists(supervisorStatePath);
                if (!stateExistedBeforeLaunch && IsCurrentInstanceSelectionMissing(normalizedRoot))
                {
                    return AICodedbSupervisorSnapshot.Disconnected(
                        "CURRENT_INSTANCE_UNAVAILABLE",
                        "No current CodeDB instance is selected.");
                }

                AICodedbLifecycleEvidence.RecordSupervisorEnsure(!stateExistedBeforeLaunch);
                var launch = AICodedbSupervisorLauncher.EnsureStartedAsync(
                        context,
                        cancellationToken)
                    .GetAwaiter()
                    .GetResult();
                if (!launch.Succeeded)
                {
                    // A new owner can publish between the initial state check
                    // and the launcher request. Authenticate that race-created
                    // state, but never bypass the launcher for state that was
                    // already present (it may require stale-owner takeover).
                    if (!stateExistedBeforeLaunch && File.Exists(supervisorStatePath))
                    {
                        return ConnectSupervisorWorker(
                            normalizedRoot,
                            supervisorStatePath,
                            context.PackageRoot,
                            runtimeContract,
                            cancellationToken);
                    }
                    return AICodedbSupervisorSnapshot.Degraded(
                        "SUPERVISOR_START_FAILED",
                        string.IsNullOrWhiteSpace(launch.StandardError)
                            ? launch.StandardOutput
                            : launch.StandardError);
                }
                return ConnectSupervisorWorker(
                    normalizedRoot,
                    supervisorStatePath,
                    context.PackageRoot,
                    runtimeContract,
                    cancellationToken);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception exception)
            {
                return AICodedbSupervisorSnapshot.Degraded("SUPERVISOR_START_FAILED", exception.Message);
            }
        }

        private static AICodedbSupervisorSnapshot ConnectSupervisorWorker(
            string normalizedRoot,
            string statePath,
            string packageRoot,
            AICodedbPackageRuntimeContract runtimeContract,
            CancellationToken cancellationToken)
        {
            try
            {
                var observedIdentity = ReadSupervisorRuntimeIdentity(
                    normalizedRoot,
                    statePath,
                    packageRoot,
                    runtimeContract);
                SupervisorRuntimeIdentity identity;
                if (!TryEnsureCurrentSupervisorProtocol(
                        observedIdentity,
                        out identity,
                        out var protocolError))
                {
                    return AICodedbSupervisorSnapshot.Blocked(
                        "SUPERVISOR_PROTOCOL_HANDOFF_FAILED",
                        protocolError);
                }

                cancellationToken.ThrowIfCancellationRequested();
                var responseLine = SendPipeRequest(
                    identity.PipeName,
                    AICodedbSupervisorProtocol.BuildStatusRequest(
                        identity.AuthToken,
                        Guid.NewGuid().ToString("N")),
                    cancellationToken);
                if (string.IsNullOrWhiteSpace(responseLine))
                {
                    return AICodedbSupervisorSnapshot.Degraded(
                        "SUPERVISOR_UNREACHABLE",
                        "The project Supervisor did not return a status response.");
                }
                return ParseStatusResponse(
                    responseLine,
                    normalizedRoot,
                    identity.SelectedGenerationId,
                    identity.TargetGenerationId,
                    identity.RuntimeContractSha256,
                    identity.GenerationDisposition,
                    identity.Runtime,
                    identity.ControlContract,
                    identity.SelectedInstanceId,
                    identity.OwnerIdentityVersion,
                    identity.ActivationEpoch,
                    identity.SupervisorProcessId);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (InvalidOperationException exception)
            {
                return AICodedbSupervisorSnapshot.Blocked("INVALID_SUPERVISOR_STATE", exception.Message);
            }
            catch (Exception exception)
            {
                return AICodedbSupervisorSnapshot.Degraded("SUPERVISOR_BRIDGE_ERROR", exception.Message);
            }
        }

        private static bool TryEnsureCurrentSupervisorProtocol(
            SupervisorRuntimeIdentity observedIdentity,
            out SupervisorRuntimeIdentity identity,
            out string error)
        {
            identity = observedIdentity;
            error = string.Empty;
            if (observedIdentity.SupervisorProtocolVersion == AICodedbSupervisorProtocol.SupervisorVersion)
                return true;
            error = "Owner Identity v1 Supervisor evidence requires explicit integration removal; protocol handoff is disabled.";
            return false;
        }

        internal static bool WaitForLegacySupervisorIdle(
            string normalizedRoot,
            string statePath,
            int timeoutMilliseconds,
            CancellationToken cancellationToken)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMilliseconds);
            while (File.Exists(statePath))
            {
                cancellationToken.ThrowIfCancellationRequested();
                AICodedbProjectIntegrationStateStore.AssertNoReparsePoint(normalizedRoot, statePath);
                var state = AICodedbStrictJson.ReadObject(
                    statePath,
                    SupervisorStateMaximumBytes,
                    "CodeDB legacy Supervisor state");
                if (!state.ContainsKey("operation") || state["operation"] == null)
                    return true;
                var operation = AICodedbStrictJson.RequireObject(
                    state["operation"],
                    "CodeDB legacy Supervisor operation");
                var operationState = AICodedbStrictJson.GetRequiredString(
                    operation,
                    "state",
                    "CodeDB legacy Supervisor operation");
                if (!string.Equals(operationState, "running", StringComparison.Ordinal))
                    return true;
                if (DateTime.UtcNow >= deadline)
                    return false;
                Thread.Sleep(25);
            }
            return true;
        }

        private static SupervisorRuntimeIdentity ReadSupervisorRuntimeIdentity(
            string normalizedRoot,
            string statePath,
            string packageRoot,
            AICodedbPackageRuntimeContract runtimeContract,
            bool allowMissingSelectedInstance = false)
        {
            const string label = "CodeDB Supervisor state";
            if (runtimeContract == null || !runtimeContract.ControlContract.IsValid)
                throw new InvalidOperationException("Package control contract identity is invalid.");

            AICodedbProjectIntegrationStateStore.AssertNoReparsePoint(normalizedRoot, statePath);
            var state = AICodedbStrictJson.ReadObject(
                statePath,
                SupervisorStateMaximumBytes,
                label);
            var stateSchema = AICodedbStrictJson.GetRequiredInt32(state, "schema_version", label);
            var stateProtocol = AICodedbStrictJson.GetRequiredInt32(state, "protocol_version", label);
            var stateManagedBy = AICodedbStrictJson.GetRequiredString(state, "managed_by", label);
            var stateRole = AICodedbStrictJson.GetRequiredString(state, "role", label);
            var stateRoot = AICodedbStrictJson.GetRequiredString(state, "root", label);
            var stateProjectIdentity = AICodedbStrictJson.GetRequiredString(state, "project_identity", label);
            var controlContractId = AICodedbStrictJson.GetRequiredString(state, "control_contract_id", label);
            var controlContractVersion = AICodedbStrictJson.GetRequiredInt32(state, "control_contract_version", label);
            var controlContractSchemaVersion = AICodedbStrictJson.GetRequiredInt32(
                state,
                "control_contract_schema_version",
                label);
            var controlContractSha256 = AICodedbStrictJson.GetRequiredString(
                state,
                "control_contract_sha256",
                label);
            var controlNamespace = AICodedbStrictJson.GetRequiredString(state, "control_namespace", label);
            var ownerIdentityVersion = AICodedbStrictJson.GetRequiredInt32(
                state,
                "owner_identity_version",
                label);
            var activationEpoch = AICodedbStrictJson.GetRequiredString(
                state,
                "activation_epoch",
                label);
            var stateGenerationId = AICodedbStrictJson.GetRequiredString(state, "generation_id", label);
            var targetGenerationId = AICodedbStrictJson.GetRequiredString(state, "target_generation_id", label);
            var selectedGenerationId = AICodedbStrictJson.GetRequiredString(state, "selected_generation_id", label);
            var selectedInstanceId = AICodedbStrictJson.GetOptionalNullableString(
                state,
                "selected_instance_id",
                label);
            var runtimeContractSha256 = AICodedbStrictJson.GetRequiredString(state, "runtime_contract_sha256", label);
            var supervisorProtocol = AICodedbStrictJson.GetRequiredInt32(state, "supervisor_protocol_version", label);
            var generationDisposition = AICodedbStrictJson.GetRequiredString(state, "generation_disposition", label);
            var stateRuntime = AICodedbStrictJson.GetRequiredString(state, "runtime", label);
            var authToken = AICodedbStrictJson.GetRequiredString(state, "auth_token", label);
            var pipeValue = AICodedbStrictJson.GetRequiredString(state, "pipe_name", label);
            var evidenceSchema = AICodedbStrictJson.GetRequiredInt32(state, "evidence_schema_version", label);
            var supervisorProcessId = AICodedbStrictJson.GetRequiredInt32(state, "supervisor_pid", label);
            var supervisorId = AICodedbStrictJson.GetRequiredString(state, "supervisor_id", label);
            var ownerEpoch = AICodedbStrictJson.GetRequiredString(state, "owner_epoch", label);
            var publicationPhase = AICodedbStrictJson.GetRequiredString(state, "publication_phase", label);
            var ownerEvidence = AICodedbStrictJson.RequireObject(
                state["owner_evidence"],
                "CodeDB Supervisor process evidence");
            var ownerEvidenceSchema = AICodedbStrictJson.GetRequiredInt32(
                ownerEvidence,
                "schema_version",
                "CodeDB Supervisor process evidence");
            var evidencePid = AICodedbStrictJson.GetRequiredInt32(
                ownerEvidence,
                "pid",
                "CodeDB Supervisor process evidence");
            var processStartIdentity = AICodedbStrictJson.GetRequiredString(
                ownerEvidence,
                "process_start_identity",
                "CodeDB Supervisor process evidence");
            var executablePath = AICodedbStrictJson.GetRequiredString(
                ownerEvidence,
                "executable_path",
                "CodeDB Supervisor process evidence");
            var argvSha256 = AICodedbStrictJson.GetRequiredString(
                ownerEvidence,
                "argv_sha256",
                "CodeDB Supervisor process evidence");
            var commandLineSha256 = AICodedbStrictJson.GetRequiredString(
                ownerEvidence,
                "command_line_sha256",
                "CodeDB Supervisor process evidence");
            var expectedRuntime = AICodedbSupervisorLauncher.GetSupervisorRuntimePath(
                normalizedRoot,
                runtimeContract.ControlContract);
            var parsedPipe = AICodedbSupervisorProtocol.TryGetWindowsPipeName(pipeValue, out var pipeName);
            var canonicalPipe = parsedPipe
                                && AICodedbSupervisorProtocol.TryGetExpectedSupervisorPipeName(
                                    normalizedRoot,
                                    expectedRuntime,
                                    out var expectedPipeName)
                                && string.Equals(pipeName, expectedPipeName, StringComparison.OrdinalIgnoreCase);
            var dispositionIsCurrent = string.Equals(
                generationDisposition,
                "CURRENT",
                StringComparison.Ordinal);
            var dispositionIsPrevious = string.Equals(
                generationDisposition,
                "TRUSTED_PREVIOUS",
                StringComparison.Ordinal);
            if (stateSchema != AICodedbSupervisorProtocol.SupervisorStateSchemaVersion
                || evidenceSchema != 1
                || ownerEvidenceSchema != 1
                || stateProtocol != AICodedbSupervisorProtocol.Version
                || supervisorProtocol != AICodedbSupervisorProtocol.SupervisorVersion
                || !string.Equals(stateManagedBy, "com.rice.ai-codedb", StringComparison.Ordinal)
                || !string.Equals(stateRole, AICodedbSupervisorProtocol.SupervisorRole, StringComparison.Ordinal)
                || !AICodedbSupervisorProtocol.PathsEqual(stateRoot, normalizedRoot)
                || !string.Equals(
                    stateProjectIdentity,
                    AICodedbEditorLifecycle.CreateProjectIdentity(normalizedRoot),
                    StringComparison.Ordinal)
                || !string.Equals(
                    controlContractId,
                    runtimeContract.ControlContract.Id,
                    StringComparison.Ordinal)
                || controlContractVersion != runtimeContract.ControlContract.Version
                || controlContractSchemaVersion != runtimeContract.ControlContract.SchemaVersion
                || !string.Equals(
                    controlContractSha256,
                    runtimeContract.ControlContract.Sha256,
                    StringComparison.OrdinalIgnoreCase)
                || !AICodedbSupervisorProtocol.PathsEqual(controlNamespace, expectedRuntime)
                || ownerIdentityVersion != runtimeContract.OwnerIdentityVersion
                || !IsActivationEpoch(activationEpoch)
                || !IsGenerationId(targetGenerationId)
                || !IsGenerationId(selectedGenerationId)
                || !string.Equals(stateGenerationId, selectedGenerationId, StringComparison.Ordinal)
                || (!allowMissingSelectedInstance && !IsInstanceId(selectedInstanceId))
                || (allowMissingSelectedInstance
                    && selectedInstanceId != null
                    && !IsInstanceId(selectedInstanceId))
                || !string.Equals(targetGenerationId, runtimeContract.Target.GenerationId, StringComparison.Ordinal)
                || !IsSha256(runtimeContractSha256)
                || !string.Equals(
                    runtimeContractSha256,
                    runtimeContract.Sha256,
                    StringComparison.OrdinalIgnoreCase)
                || (!dispositionIsCurrent && !dispositionIsPrevious)
                || (dispositionIsCurrent
                    && !string.Equals(targetGenerationId, selectedGenerationId, StringComparison.Ordinal))
                || !AICodedbSupervisorProtocol.PathsEqual(stateRuntime, expectedRuntime)
                || !canonicalPipe
                || string.IsNullOrWhiteSpace(authToken)
                || supervisorProcessId <= 0
                || evidencePid != supervisorProcessId
                || !string.Equals(supervisorId, "unity-bridge", StringComparison.Ordinal)
                || !IsOwnerId(ownerEpoch)
                || (!string.Equals(publicationPhase, "state_published", StringComparison.Ordinal)
                    && !string.Equals(publicationPhase, "listening", StringComparison.Ordinal)
                    && !string.Equals(publicationPhase, "retiring", StringComparison.Ordinal))
                || !IsProcessStartIdentity(processStartIdentity)
                || !Path.IsPathRooted(executablePath)
                || !IsSha256(argvSha256)
                || !IsSha256(commandLineSha256))
            {
                throw new InvalidOperationException(
                    "The project Supervisor state does not match the selected project runtime contract or pipe identity.");
            }

            AICodedbProjectIntegrationStateStore.AssertNoReparsePoint(normalizedRoot, stateRuntime);
            return new SupervisorRuntimeIdentity(
                stateRuntime,
                pipeName,
                authToken,
                targetGenerationId,
                selectedGenerationId,
                selectedInstanceId,
                runtimeContractSha256,
                runtimeContract.ControlContract,
                generationDisposition,
                ownerIdentityVersion,
                activationEpoch,
                supervisorProtocol,
                ownerEpoch,
                supervisorProcessId,
                processStartIdentity,
                executablePath,
                argvSha256);
        }

        private static bool IsOwnerId(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > 128)
                return false;
            foreach (var character in value)
            {
                if ((character >= 'a' && character <= 'z')
                    || (character >= 'A' && character <= 'Z')
                    || (character >= '0' && character <= '9')
                    || character == '.' || character == '_' || character == '-')
                    continue;
                return false;
            }
            return true;
        }

        private static bool IsActivationEpoch(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length != 32)
                return false;
            foreach (var character in value)
            {
                if ((character < '0' || character > '9')
                    && (character < 'a' || character > 'f'))
                    return false;
            }
            return true;
        }

        private static bool IsInstanceId(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length != 32)
                return false;
            foreach (var character in value)
            {
                if ((character >= '0' && character <= '9')
                    || (character >= 'a' && character <= 'f'))
                    continue;
                return false;
            }
            return true;
        }

        private static bool IsProcessStartIdentity(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > 32)
                return false;
            foreach (var character in value)
            {
                if (character < '0' || character > '9')
                    return false;
            }
            return true;
        }

        private static bool IsGenerationId(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > 64)
                return false;
            foreach (var character in value)
            {
                if ((character >= 'a' && character <= 'z')
                    || (character >= 'A' && character <= 'Z')
                    || (character >= '0' && character <= '9')
                    || character == '.'
                    || character == '_'
                    || character == '-')
                    continue;
                return false;
            }
            return true;
        }

        private static bool IsSha256(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length != 64)
                return false;
            foreach (var character in value)
            {
                if ((character >= '0' && character <= '9')
                    || (character >= 'a' && character <= 'f'))
                    continue;
                return false;
            }
            return true;
        }

        private AICodedbSupervisorCommandResponse SendCommandWorker(
            string projectRoot,
            string command,
            string action,
            string expectedLifecycleId,
            bool confirmedProjectMutation,
            CancellationToken cancellationToken,
            bool startIfMissing = true,
            string managerActionId = null)
        {
            return SendCommandWorker(projectRoot, command, action, expectedLifecycleId,
                confirmedProjectMutation, cancellationToken, startIfMissing, managerActionId, 0L);
        }

        private AICodedbSupervisorCommandResponse SendCommandWorker(
            string projectRoot,
            string command,
            string action,
            string expectedLifecycleId,
            bool confirmedProjectMutation,
            CancellationToken cancellationToken,
            bool startIfMissing,
            string managerActionId,
            long observationDeadlineUnixMilliseconds)
        {
            var requestDispatched = false;
            var shutdownDiagnostic = string.Equals(command, "shutdown", StringComparison.Ordinal);
            AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.FileSystem);
            AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.SynchronousIpc);
            AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.PowerShellOrNode);
            try
            {
                var normalizedRoot = AICodedbPaths.NormalizePath(projectRoot).TrimEnd('/', '\\');
                var context = AICodedbPaths.CaptureExecutionContext();
                var runtimeContract = AICodedbPackageRuntimeContractStore.Read(context.PackageRoot);
                var statePath = AICodedbSupervisorLauncher.GetSupervisorStatePath(
                    normalizedRoot,
                    runtimeContract.ControlContract);
                if (!startIfMissing)
                {
                    if (!string.Equals(command, "shutdown", StringComparison.Ordinal)
                        && !string.Equals(command, "manager_action_operation", StringComparison.Ordinal)
                        && !(command == "materialize" && action == "ObserveIntegration"))
                    {
                        return new AICodedbSupervisorCommandResponse(
                            false,
                            4,
                            "SUPERVISOR_START_DISABLED",
                            "The requested Supervisor command cannot start a missing project Supervisor.",
                            string.Empty,
                            string.Empty,
                            AICodedbSupervisorSnapshot.Disconnected(
                                "SUPERVISOR_START_DISABLED",
                                "The requested Supervisor command cannot start a missing project Supervisor."),
                            string.Empty,
                            0);
                    }
                }
                if (!startIfMissing && command == "materialize" && action == "ObserveIntegration"
                    && !File.Exists(statePath))
                {
                    return new AICodedbSupervisorCommandResponse(false, 4, "SUPERVISOR_STATE_UNAVAILABLE",
                        "No published Supervisor is available for passive integration observation.",
                        string.Empty, string.Empty, null, string.Empty, 0);
                }
                if (string.Equals(command, "shutdown", StringComparison.Ordinal))
                {
                    if (!File.Exists(statePath))
                    {
                        if (!startIfMissing && IsCurrentInstanceSelectionMissing(normalizedRoot))
                        {
                            const string detail = "No current CodeDB instance is selected.";
                            return new AICodedbSupervisorCommandResponse(
                                false,
                                4,
                                "CURRENT_INSTANCE_UNAVAILABLE",
                                detail,
                                string.Empty,
                                detail,
                                AICodedbSupervisorSnapshot.Disconnected(
                                    "CURRENT_INSTANCE_UNAVAILABLE",
                                    detail),
                                string.Empty,
                                0);
                        }

                        return new AICodedbSupervisorCommandResponse(
                            true,
                            0,
                            "SUPERVISOR_ALREADY_STOPPED",
                            string.Empty,
                            string.Empty,
                            string.Empty,
                            AICodedbSupervisorSnapshot.Disconnected(
                                "SUPERVISOR_ALREADY_STOPPED",
                                "No running project Supervisor required shutdown."),
                            string.Empty,
                            0);
                    }

                }
                else if (startIfMissing)
                {
                    var stateExistedBeforeLaunch = File.Exists(statePath);
                    if (IsCurrentInstanceSelectionMissing(normalizedRoot)
                        && IsProvenBootstrapFallback(
                            normalizedRoot,
                            AICodedbSupervisorLauncher.GetSupervisorRuntimePath(
                                normalizedRoot,
                                runtimeContract.ControlContract),
                            command,
                            action,
                            confirmedProjectMutation,
                            startIfMissing))
                    {
                        const string detail = "No current CodeDB instance is selected.";
                        return new AICodedbSupervisorCommandResponse(
                            false,
                            4,
                            "CURRENT_INSTANCE_UNAVAILABLE",
                            detail,
                            string.Empty,
                            detail,
                            AICodedbSupervisorSnapshot.Disconnected("CURRENT_INSTANCE_UNAVAILABLE", detail),
                            string.Empty,
                            0,
                            true);
                    }

                    AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.Process);
                    AICodedbLifecycleEvidence.RecordSupervisorEnsure(!stateExistedBeforeLaunch);
                    var launch = AICodedbSupervisorLauncher.EnsureStartedAsync(
                            context,
                            cancellationToken)
                        .GetAwaiter()
                        .GetResult();
                    if (!launch.Succeeded
                        && (stateExistedBeforeLaunch || !File.Exists(statePath)))
                    {
                        return new AICodedbSupervisorCommandResponse(
                            false,
                            launch.ExitCode,
                            "SUPERVISOR_START_FAILED",
                            launch.StandardError,
                            launch.StandardOutput,
                            launch.StandardError,
                            AICodedbSupervisorSnapshot.Degraded("SUPERVISOR_START_FAILED", launch.StandardError),
                            string.Empty,
                            0);
                    }
                }

                if (shutdownDiagnostic) AICodedbShutdownEvidence.Capture("shutdown_worker", "identity_read_begin");
                var observedIdentity = ReadSupervisorRuntimeIdentity(
                    normalizedRoot,
                    statePath,
                    context.PackageRoot,
                    runtimeContract);
                var identity = observedIdentity;
                if (shutdownDiagnostic) AICodedbShutdownEvidence.Capture("shutdown_worker", "identity_read_end");
                if (!string.Equals(command, "shutdown", StringComparison.Ordinal)
                    && !TryEnsureCurrentSupervisorProtocol(
                        observedIdentity,
                        out identity,
                        out var protocolError))
                {
                    return new AICodedbSupervisorCommandResponse(
                        false,
                        4,
                        "SUPERVISOR_PROTOCOL_HANDOFF_FAILED",
                        protocolError,
                        string.Empty,
                        protocolError,
                        AICodedbSupervisorSnapshot.Blocked(
                            "SUPERVISOR_PROTOCOL_HANDOFF_FAILED",
                            protocolError),
                        string.Empty,
                        0);
                }

                var originalRequestId = Guid.NewGuid().ToString("N");
                var isIntegrationObservation = command == "materialize"
                    && action == "ObserveIntegration";
                var exchangeTimeoutMilliseconds = isIntegrationObservation
                    ? GetObservationExchangeTimeoutMilliseconds(observationDeadlineUnixMilliseconds)
                    : AICodedbSupervisorProtocol.ConnectionTimeoutMilliseconds;
                var requestObservationDeadline = isIntegrationObservation
                    ? (observationDeadlineUnixMilliseconds > 0
                        ? observationDeadlineUnixMilliseconds
                        : DateTimeOffset.UtcNow.AddMilliseconds(exchangeTimeoutMilliseconds).ToUnixTimeMilliseconds())
                    : 0L;
                var request = AICodedbSupervisorProtocol.BuildCommandRequest(
                    identity.AuthToken,
                    originalRequestId,
                    command,
                    action,
                    expectedLifecycleId,
                    confirmedProjectMutation,
                    managerActionId,
                    requestObservationDeadline);
                requestDispatched = true;
                var diagnostic = new IpcExchangeDiagnostic("command", command, action, originalRequestId, null);
                if (shutdownDiagnostic)
                    AICodedbShutdownEvidence.Capture("shutdown_ipc", "begin",
                        "request_id=" + originalRequestId);
                var responseLine = SendPipeRequest(identity.PipeName, request, cancellationToken, diagnostic,
                    exchangeTimeoutMilliseconds, requestObservationDeadline);
                if (shutdownDiagnostic)
                    AICodedbShutdownEvidence.Capture("shutdown_ipc", "response");
                if (string.IsNullOrWhiteSpace(responseLine))
                    throw new InvalidOperationException("The project Supervisor closed the command without a response.");
                responseLine = WaitForAcceptedOperation(
                    responseLine,
                    normalizedRoot,
                    identity,
                    cancellationToken,
                    command,
                    action);

                var response = AICodedbStrictJson.ParseObject(responseLine, "CodeDB Supervisor command response");
                var succeeded = AICodedbStrictJson.GetRequiredBoolean(response, "ok", "CodeDB Supervisor command response");
                var errorCode = AICodedbStrictJson.GetOptionalNullableString(response, "error_code", "CodeDB Supervisor command response") ?? string.Empty;
                var error = AICodedbStrictJson.GetOptionalNullableString(response, "error", "CodeDB Supervisor command response") ?? string.Empty;
                var operationId = AICodedbStrictJson.GetOptionalNullableString(
                    response, "operation_id", "CodeDB Supervisor command response");
                var result = response.ContainsKey("result") && response["result"] != null
                    ? AICodedbStrictJson.RequireObject(response["result"], "CodeDB Supervisor command result")
                    : null;
                var exitCode = result == null
                    ? (succeeded ? 0 : 4)
                    : AICodedbStrictJson.GetOptionalNullableInt32(result, "exit_code", "CodeDB Supervisor command result") ?? (succeeded ? 0 : 4);
                var standardOutput = result == null
                    ? string.Empty
                    : AICodedbStrictJson.GetOptionalNullableString(result, "stdout", "CodeDB Supervisor command result") ?? string.Empty;
                var standardError = result == null
                    ? error
                    : AICodedbStrictJson.GetOptionalNullableString(result, "stderr", "CodeDB Supervisor command result") ?? error;
                var timedOut = result != null
                    && AICodedbStrictJson.GetOptionalBoolean(
                        result,
                        "timed_out",
                        "CodeDB Supervisor command result",
                        false);
                AICodedbSupervisorSnapshot snapshot = null;
                string eventName = string.Empty;
                long eventSequence = 0;
                if (response.ContainsKey("status") && response["status"] != null)
                {
                    var status = AICodedbStrictJson.RequireObject(response["status"], "CodeDB Supervisor command status");
                    snapshot = ParseStatusResponse(
                        "{\"ok\":true,\"status\":" + SerializeJsonObject(status) + "}",
                        normalizedRoot,
                        identity.SelectedGenerationId,
                        identity.TargetGenerationId,
                        identity.RuntimeContractSha256,
                        identity.GenerationDisposition,
                        identity.Runtime,
                        identity.ControlContract,
                        identity.SelectedInstanceId,
                        identity.OwnerIdentityVersion,
                        identity.ActivationEpoch,
                        identity.SupervisorProcessId);
                    eventName = AICodedbStrictJson.GetOptionalNullableString(status, "last_event", "CodeDB Supervisor command status") ?? string.Empty;
                    eventSequence = AICodedbStrictJson.GetOptionalNullableInt32(status, "event_sequence", "CodeDB Supervisor command status") ?? 0;
                }
                if (command == "materialize" && action == "ObserveIntegration" && succeeded)
                {
                    if (result == null
                        || AICodedbStrictJson.GetOptionalBoolean(result, "output_overflow", "CodeDB Supervisor command result", false)
                        || AICodedbStrictJson.GetOptionalBoolean(result, "output_drain_incomplete", "CodeDB Supervisor command result", false))
                        throw new InvalidOperationException("Integration observation output is incomplete.");
                    if (snapshot == null || !snapshot.IsConnected || snapshot.OwnerEpoch != identity.OwnerEpoch)
                        throw new InvalidOperationException("Integration observation has no status from its authenticated owner epoch.");
                    // Validate the cross-language response before it can escape
                    // this transport; never match it against the Bridge cache.
                    AICodedbIntegrationObservation.Read(new AICodedbCommandResult(exitCode,
                        standardOutput, standardError, timedOut), context, snapshot);
                }
                var commandSucceeded = succeeded && exitCode == 0;
                AICodedbCommandResult boundTerminalResult = null;
                if (command == "materialize" && action == "Uninstall"
                    && AICodedbSupervisorProtocol.IsManagerActionId(managerActionId)
                    && !string.IsNullOrWhiteSpace(operationId))
                {
                    var bound = AICodedbSupervisorTerminalEvidence.Read(context, managerActionId,
                        operationId, identity.OwnerEpoch, originalRequestId, identity.SelectedInstanceId,
                        identity.SelectedGenerationId, identity.RuntimeContractSha256);
                    if (bound.State == AICodedbManagerActionRecoveryState.Terminal)
                    {
                        if (bound.Result.ExitCode == exitCode && bound.Result.StandardOutput == standardOutput
                            && bound.Result.StandardError == standardError && !timedOut)
                            boundTerminalResult = bound.Result;
                    }
                    if (boundTerminalResult == null)
                        boundTerminalResult = new AICodedbCommandResult(4, standardOutput,
                            "The authenticated returned terminal conflicts with its exact durable binding: " + bound.Detail,
                            false, authoritativeTerminalEvidence: false, actionId: managerActionId,
                            terminalForManagerAction: false,
                            managerActionEvidenceKind: AICodedbManagerActionEvidenceKind.Indeterminate,
                            supervisorTerminalBindingRejected: true);
                }
                var handoffQueued = AICodedbStrictJson.GetOptionalBoolean(
                    response,
                    "handoff_queued",
                    "CodeDB Supervisor command response",
                    false);
                if (ShouldHandoffAfterMaterializerCommand(
                        command,
                        commandSucceeded,
                        handoffQueued))
                {
                    if (!CompleteSupervisorHandoff(
                            normalizedRoot,
                            statePath,
                            identity,
                            handoffQueued,
                            cancellationToken,
                            out var handoffError))
                    {
                        return new AICodedbSupervisorCommandResponse(
                            false,
                            4,
                            "SUPERVISOR_HANDOFF_FAILED",
                            handoffError,
                            standardOutput,
                            handoffError,
                            AICodedbSupervisorSnapshot.Blocked(
                                "SUPERVISOR_HANDOFF_FAILED",
                                handoffError),
                            eventName,
                            eventSequence,
                            boundTerminalResult: boundTerminalResult);
                    }

                    Invalidate();
                    snapshot = AICodedbSupervisorSnapshot.Disconnected(
                        "SUPERVISOR_HANDOFF_COMPLETE",
                        "The previous Supervisor retired after atomic instance activation.");
                }
                return new AICodedbSupervisorCommandResponse(
                    succeeded && exitCode == 0,
                    exitCode,
                    errorCode,
                    error,
                    standardOutput,
                    standardError,
                    snapshot,
                    eventName,
                    eventSequence,
                    false,
                    !string.IsNullOrWhiteSpace(operationId),
                    timedOut,
                    boundTerminalResult);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (InvalidOperationException exception)
            {
                var uncertain = requestDispatched
                    && AICodedbSupervisorProtocol.IsManagerActionId(managerActionId);
                return new AICodedbSupervisorCommandResponse(
                    false,
                    4,
                    uncertain ? "SUPERVISOR_OUTCOME_UNCONFIRMED" : "INVALID_SUPERVISOR_EVIDENCE",
                    exception.Message,
                    string.Empty,
                    exception.Message,
                    AICodedbSupervisorSnapshot.Blocked("INVALID_SUPERVISOR_EVIDENCE", exception.Message),
                    string.Empty,
                    0);
            }
            catch (TimeoutException exception)
            {
                if (shutdownDiagnostic)
                    AICodedbShutdownEvidence.Capture("shutdown_worker", "timeout", exception.GetType().Name);
                var uncertain = requestDispatched
                    && AICodedbSupervisorProtocol.IsManagerActionId(managerActionId);
                return new AICodedbSupervisorCommandResponse(
                    false,
                    124,
                    uncertain ? "SUPERVISOR_OUTCOME_UNCONFIRMED" : "SUPERVISOR_IPC_TIMEOUT",
                    exception.Message,
                    string.Empty,
                    exception.Message,
                    AICodedbSupervisorSnapshot.Degraded("SUPERVISOR_IPC_TIMEOUT", exception.Message),
                    string.Empty,
                    0,
                    false,
                    false,
                    true);
            }
            catch (Exception exception)
            {
                if (shutdownDiagnostic)
                    AICodedbShutdownEvidence.Capture("shutdown_worker", "fault", exception.GetType().Name);
                var uncertain = requestDispatched
                    && AICodedbSupervisorProtocol.IsManagerActionId(managerActionId);
                return new AICodedbSupervisorCommandResponse(
                    false,
                    4,
                    uncertain ? "SUPERVISOR_OUTCOME_UNCONFIRMED" : "SUPERVISOR_COMMAND_FAILED",
                    exception.Message,
                    string.Empty,
                    exception.Message,
                    AICodedbSupervisorSnapshot.Degraded("SUPERVISOR_COMMAND_FAILED", exception.Message),
                    string.Empty,
                    0);
            }
        }

        private static int GetObservationExchangeTimeoutMilliseconds(long deadlineUnixMilliseconds)
        {
            if (deadlineUnixMilliseconds <= 0)
                return AICodedbSupervisorProtocol.ObservationTimeoutMilliseconds;
            var remaining = deadlineUnixMilliseconds - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (remaining <= 0)
                throw new TimeoutException("The integration observation deadline elapsed before IPC dispatch.");
            return (int)Math.Min(
                (long)AICodedbSupervisorProtocol.ObservationTimeoutMilliseconds,
                Math.Max(1L, remaining));
        }

        /// <summary>
        /// A one-shot materializer fallback is safe only for a true bootstrap:
        /// no selected instance exists and the project-local Supervisor control
        /// directory contains no owner, operation, or claim evidence. Any
        /// existing entry is treated as ambiguous and keeps the fallback closed.
        /// </summary>
        private static bool IsProvenBootstrapFallback(
            string normalizedRoot,
            string runtime,
            string command,
            string action,
            bool confirmedProjectMutation,
            bool startIfMissing)
        {
            if (!IsCurrentInstanceSelectionMissing(normalizedRoot)
                || !IsBootstrapFallbackCommandAllowed(
                    command,
                    action,
                    confirmedProjectMutation,
                    startIfMissing))
                return false;

            try
            {
                AICodedbProjectIntegrationStateStore.AssertNoReparsePoint(normalizedRoot, runtime);
                if (!Directory.Exists(runtime))
                    return true;

                var statePath = Path.Combine(runtime, "supervisor-state.json");
                var lockPath = Path.Combine(runtime, "supervisor.lock");
                var allowedNames = new HashSet<string>(StringComparer.Ordinal)
                {
                    "supervisor-state.json",
                    "supervisor.lock",
                    "supervisor-events.jsonl",
                    "supervisor-error.json"
                };
                foreach (var entry in Directory.GetFileSystemEntries(runtime))
                {
                    AICodedbProjectIntegrationStateStore.AssertNoReparsePoint(normalizedRoot, entry);
                    if (Directory.Exists(entry)
                        || !allowedNames.Contains(Path.GetFileName(entry)))
                        return false;
                }
                if (!File.Exists(statePath) || !File.Exists(lockPath))
                    return false;

                var packageRoot = AICodedbPaths.PackageRootPath;
                var runtimeContract = AICodedbPackageRuntimeContractStore.Read(packageRoot);
                var identity = ReadSupervisorRuntimeIdentity(
                    normalizedRoot,
                    statePath,
                    packageRoot,
                    runtimeContract,
                    true);
                var owner = AICodedbStrictJson.ReadObject(
                    lockPath,
                    SupervisorStateMaximumBytes,
                    "CodeDB Supervisor lock");
                return string.Equals(
                           AICodedbStrictJson.GetRequiredString(owner, "managed_by", "CodeDB Supervisor lock"),
                           "com.rice.ai-codedb",
                           StringComparison.Ordinal)
                       && AICodedbSupervisorProtocol.PathsEqual(
                           AICodedbStrictJson.GetRequiredString(owner, "root", "CodeDB Supervisor lock"),
                           normalizedRoot)
                       && AICodedbSupervisorProtocol.PathsEqual(
                           AICodedbStrictJson.GetRequiredString(owner, "runtime", "CodeDB Supervisor lock"),
                           runtime)
                       && string.Equals(
                           AICodedbStrictJson.GetRequiredString(owner, "owner_epoch", "CodeDB Supervisor lock"),
                           identity.OwnerEpoch,
                           StringComparison.Ordinal)
                       && AICodedbStrictJson.GetRequiredInt32(
                           owner,
                           "supervisor_pid",
                           "CodeDB Supervisor lock") == identity.SupervisorProcessId;
            }
            catch
            {
                return false;
            }
        }

        private static bool IsCurrentInstanceSelectionMissing(string normalizedRoot)
        {
            var selectionPath = AICodedbPaths.NormalizePath(Path.Combine(
                normalizedRoot,
                AICodedbProjectSettings.InstanceCurrentRelativePath));
            AICodedbProjectIntegrationStateStore.AssertNoReparsePoint(normalizedRoot, selectionPath);
            return !File.Exists(selectionPath) && !Directory.Exists(selectionPath);
        }

        private static bool IsBootstrapFallbackCommandAllowed(
            string command,
            string action,
            bool confirmedProjectMutation,
            bool startIfMissing)
        {
            if (!startIfMissing
                || !string.Equals(command, "materialize", StringComparison.Ordinal))
                return false;

            if (string.Equals(action, "Probe", StringComparison.Ordinal)
                || string.Equals(action, "Upgrade", StringComparison.Ordinal))
                return !confirmedProjectMutation;

            return confirmedProjectMutation
                   && (string.Equals(action, "Install", StringComparison.Ordinal)
                       || string.Equals(action, "Reinstall", StringComparison.Ordinal)
                       || string.Equals(action, "Uninstall", StringComparison.Ordinal));
        }

        private string WaitForAcceptedOperation(
            string initialResponseLine,
            string normalizedRoot,
            SupervisorRuntimeIdentity identity,
            CancellationToken cancellationToken,
            string command,
            string action)
        {
            const string label = "CodeDB Supervisor operation response";
            var response = AICodedbStrictJson.ParseObject(initialResponseLine, label);
            CacheCommandStatus(response, normalizedRoot, identity);
            if (!AICodedbStrictJson.GetOptionalBoolean(response, "accepted", label, false)
                || !AICodedbStrictJson.GetOptionalBoolean(response, "pending", label, false))
                return initialResponseLine;

            var operationId = AICodedbStrictJson.GetRequiredString(response, "operation_id", label);
            if (!IsOperationId(operationId))
                throw new InvalidOperationException("The Supervisor returned an invalid operation id.");

            var deadline = DateTime.UtcNow.AddMilliseconds(
                AICodedbSupervisorProtocol.OperationCompletionTimeoutMilliseconds);
            while (true)
            {
                WaitForOperationPoll(deadline, cancellationToken);
                var pollRequestId = Guid.NewGuid().ToString("N");
                var responseLine = SendPipeRequest(
                    identity.PipeName,
                    AICodedbSupervisorProtocol.BuildOperationRequest(
                        identity.AuthToken,
                        pollRequestId,
                        operationId),
                    cancellationToken,
                    new IpcExchangeDiagnostic("operation_poll", command, action, pollRequestId, operationId));
                if (string.IsNullOrWhiteSpace(responseLine))
                    throw new InvalidOperationException("The project Supervisor closed an operation query without a response.");

                response = AICodedbStrictJson.ParseObject(responseLine, label);
                var observedOperationId = AICodedbStrictJson.GetRequiredString(
                    response,
                    "operation_id",
                    label);
                if (!string.Equals(observedOperationId, operationId, StringComparison.Ordinal))
                    throw new InvalidOperationException("The Supervisor operation response changed identity.");

                CacheCommandStatus(response, normalizedRoot, identity);
                if (!AICodedbStrictJson.GetOptionalBoolean(response, "pending", label, false))
                    return responseLine;
            }
        }

        private void CacheCommandStatus(
            Dictionary<string, object> response,
            string normalizedRoot,
            SupervisorRuntimeIdentity identity)
        {
            if (!response.ContainsKey("status") || response["status"] == null)
                return;
            var status = AICodedbStrictJson.RequireObject(
                response["status"],
                "CodeDB Supervisor operation status");
            var snapshot = ParseStatusResponse(
                "{\"ok\":true,\"status\":" + SerializeJsonObject(status) + "}",
                normalizedRoot,
                identity.SelectedGenerationId,
                identity.TargetGenerationId,
                identity.RuntimeContractSha256,
                identity.GenerationDisposition,
                identity.Runtime,
                identity.ControlContract,
                identity.SelectedInstanceId,
                identity.OwnerIdentityVersion,
                identity.ActivationEpoch,
                identity.SupervisorProcessId);
            lock (_gate)
            {
                if (!_disposed)
                    _cachedSnapshot = snapshot;
            }
        }

        private static void WaitForOperationPoll(
            DateTime deadline,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var remaining = deadline - DateTime.UtcNow;
            if (remaining <= TimeSpan.Zero)
                throw new TimeoutException("The Supervisor operation did not reach a terminal state within its bounded execution window.");

            var delay = Math.Min(
                AICodedbSupervisorProtocol.OperationPollIntervalMilliseconds,
                Math.Max(1, (int)Math.Min(int.MaxValue, remaining.TotalMilliseconds)));
            for (var waited = 0; waited < delay; waited += 25)
            {
                cancellationToken.ThrowIfCancellationRequested();
                Thread.Sleep(Math.Min(25, delay - waited));
            }
        }

        private static bool IsOperationId(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length != 32)
                return false;
            foreach (var character in value)
            {
                if ((character >= '0' && character <= '9')
                    || (character >= 'a' && character <= 'f'))
                    continue;
                return false;
            }
            return true;
        }

        internal static bool ShouldHandoffAfterMaterializerCommand(
            string command,
            bool commandSucceeded,
            bool handoffQueued)
        {
            return commandSucceeded
                   && handoffQueued
                   && string.Equals(command, "materialize", StringComparison.Ordinal);
        }

        private static bool CompleteSupervisorHandoff(
            string normalizedRoot,
            string statePath,
            SupervisorRuntimeIdentity identity,
            bool handoffAlreadyQueued,
            CancellationToken cancellationToken,
            out string error)
        {
            error = string.Empty;
            if (!handoffAlreadyQueued)
            {
                try
                {
                    var shutdownRequest = AICodedbSupervisorProtocol.BuildCommandRequest(
                        identity.AuthToken,
                        Guid.NewGuid().ToString("N"),
                        "shutdown",
                        null,
                        null,
                        false);
                    var shutdownLine = SendPipeRequest(
                        identity.PipeName,
                        shutdownRequest,
                        cancellationToken);
                    if (string.IsNullOrWhiteSpace(shutdownLine))
                        throw new InvalidOperationException(
                            "The previous Supervisor closed the handoff request without a response.");
                    var shutdown = AICodedbStrictJson.ParseObject(
                        shutdownLine,
                        "CodeDB Supervisor handoff response");
                    if (!AICodedbStrictJson.GetRequiredBoolean(
                            shutdown,
                            "ok",
                            "CodeDB Supervisor handoff response"))
                    {
                        throw new InvalidOperationException(
                            AICodedbStrictJson.GetOptionalNullableString(
                                shutdown,
                                "error",
                                "CodeDB Supervisor handoff response")
                            ?? "The previous Supervisor refused its authenticated handoff.");
                    }
                }
                catch (Exception exception) when (!(exception is OperationCanceledException))
                {
                    if (!WaitForSupervisorRetirement(
                            normalizedRoot,
                            statePath,
                            identity.Runtime,
                            250,
                            cancellationToken))
                    {
                        error = "The selected instance changed, but the authenticated previous Supervisor "
                                + "could not begin handoff: " + exception.Message;
                        return false;
                    }
                    return true;
                }
            }

            if (WaitForSupervisorRetirement(
                    normalizedRoot,
                    statePath,
                    identity.Runtime,
                    AICodedbSupervisorProtocol.HandoffTimeoutMilliseconds,
                    cancellationToken))
                return true;

            error = "The selected instance changed, but retirement of the authenticated previous Supervisor "
                    + "was not confirmed within the bounded handoff window. State/lock disappearance was not observed; "
                    + "this does not establish whether its process is still running.";
            return false;
        }

        private static bool WaitForSupervisorRetirement(
            string normalizedRoot,
            string statePath,
            string runtime,
            int timeoutMilliseconds,
            CancellationToken cancellationToken)
        {
            var lockPath = Path.Combine(runtime, "supervisor.lock");
            AICodedbProjectIntegrationStateStore.AssertNoReparsePoint(normalizedRoot, runtime);
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMilliseconds);
            while (File.Exists(statePath) || File.Exists(lockPath))
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (DateTime.UtcNow >= deadline)
                    return false;
                Thread.Sleep(25);
            }
            return true;
        }

        // Per exchange only: no logging/timers in the per-byte loop. Values are
        // deliberately restricted so a request body, token or path cannot leak.
        internal sealed class IpcExchangeDiagnostic
        {
            private readonly string _kind;
            private readonly string _command;
            private readonly string _action;
            private readonly string _requestId;
            private readonly string _operationId;
            private readonly string _startedAtUtc = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
            private readonly Stopwatch _clock = Stopwatch.StartNew();
            private string _stage = "connect";
            private double _stageStartedMs;
            private double _connectMs;
            private double _writeMs;
            private double _readMs;
            internal int ReceivedBytes { get; set; }

            internal IpcExchangeDiagnostic(string kind, string command, string action,
                string requestId, string operationId)
            {
                _kind = kind == "command" || kind == "operation_poll" ? kind : "other";
                _command = SafeCode(command);
                _action = SafeCode(action);
                _requestId = SafeId(requestId);
                _operationId = SafeId(operationId);
            }

            internal void Enter(string stage)
            {
                var now = _clock.Elapsed.TotalMilliseconds;
                if (_stage == "connect") _connectMs = now - _stageStartedMs;
                else if (_stage == "write") _writeMs = now - _stageStartedMs;
                else if (_stage == "read") _readMs = now - _stageStartedMs;
                _stage = stage;
                _stageStartedMs = now;
            }

            internal string FormatTimeout()
            {
                var now = _clock.Elapsed.TotalMilliseconds;
                var current = now - _stageStartedMs;
                return "[CODEDB_IPC_DIAGNOSTIC] {\"schema_version\":1,\"kind\":\"" + _kind
                    + "\",\"command\":\"" + _command + "\",\"action\":\"" + _action
                    + "\",\"request_id\":\"" + _requestId + "\",\"operation_id\":\"" + _operationId
                    + "\",\"started_at_utc\":\"" + _startedAtUtc + "\",\"stage\":\"" + _stage
                    + "\",\"elapsed_ms\":" + Milliseconds(now)
                    + ",\"connect_ms\":" + Milliseconds(_stage == "connect" ? current : _connectMs)
                    + ",\"write_ms\":" + Milliseconds(_stage == "write" ? current : _writeMs)
                    + ",\"read_ms\":" + Milliseconds(_stage == "read" ? current : _readMs)
                    + ",\"received_bytes\":" + ReceivedBytes.ToString(CultureInfo.InvariantCulture) + "}";
            }

            private static string Milliseconds(double value) => value.ToString("F3", CultureInfo.InvariantCulture);

            private static string SafeCode(string value)
            {
                if (string.IsNullOrEmpty(value) || value.Length > 64) return "not_provided";
                foreach (var character in value)
                    if (!(character >= 'a' && character <= 'z') && !(character >= 'A' && character <= 'Z')
                        && !(character >= '0' && character <= '9') && character != '_' && character != '-')
                        return "omitted";
                return value;
            }

            private static string SafeId(string value)
            {
                if (string.IsNullOrEmpty(value) || value.Length != 32) return "not_provided";
                foreach (var character in value)
                    if (!(character >= '0' && character <= '9') && !(character >= 'a' && character <= 'f'))
                        return "omitted";
                return value;
            }
        }

        // Keep the original three-argument method-group shape for package
        // consumers that inject the transport through Func<...>. Optional
        // parameters do not provide that compatibility on Unity's compiler.
        internal static string SendPipeRequest(
            string pipeName,
            string request,
            CancellationToken cancellationToken)
        {
            return SendPipeRequest(pipeName, request, cancellationToken, null,
                AICodedbSupervisorProtocol.ConnectionTimeoutMilliseconds);
        }

        internal static string SendPipeRequest(
            string pipeName,
            string request,
            CancellationToken cancellationToken,
            IpcExchangeDiagnostic diagnostic = null)
        {
            return SendPipeRequest(pipeName, request, cancellationToken, diagnostic,
                AICodedbSupervisorProtocol.ConnectionTimeoutMilliseconds);
        }

        internal static string SendPipeRequest(
            string pipeName,
            string request,
            CancellationToken cancellationToken,
            IpcExchangeDiagnostic diagnostic,
            int exchangeTimeoutMilliseconds)
        {
            return SendPipeRequest(pipeName, request, cancellationToken, diagnostic,
                exchangeTimeoutMilliseconds, 0);
        }

        internal static string SendPipeRequest(
            string pipeName,
            string request,
            CancellationToken cancellationToken,
            IpcExchangeDiagnostic diagnostic,
            int exchangeTimeoutMilliseconds,
            long observationDeadlineUnixMilliseconds)
        {
            diagnostic = diagnostic ?? new IpcExchangeDiagnostic("other", null, null, null, null);
            if (exchangeTimeoutMilliseconds <= 0)
                throw new ArgumentOutOfRangeException(nameof(exchangeTimeoutMilliseconds));
            var deadline = observationDeadlineUnixMilliseconds > 0
                ? DateTimeOffset.FromUnixTimeMilliseconds(observationDeadlineUnixMilliseconds).UtcDateTime
                : DateTime.UtcNow.AddMilliseconds(exchangeTimeoutMilliseconds);
            try
            {
                using (var pipe = new NamedPipeClientStream(
                           ".",
                           pipeName,
                           PipeDirection.InOut,
                           PipeOptions.Asynchronous))
                {
                    // Unity's Windows NamedPipeClientStream reports CanTimeout=false
                    // and throws when ReadTimeout or WriteTimeout is assigned. Keep
                    // the platform-bounded synchronous connect, then bound the
                    // overlapped message exchange explicitly on this worker.
                    cancellationToken.ThrowIfCancellationRequested();
                    var remaining = (int)Math.Ceiling((deadline - DateTime.UtcNow).TotalMilliseconds);
                    if (remaining <= 0) throw new TimeoutException("The observation expired before connecting.");
                    pipe.Connect(Math.Min(AICodedbSupervisorProtocol.ConnectionTimeoutMilliseconds, remaining));
                    cancellationToken.ThrowIfCancellationRequested();
                    diagnostic.Enter("write");
                    var requestBytes = new UTF8Encoding(false, true).GetBytes(request + "\n");
                    if (requestBytes.Length > AICodedbSupervisorProtocol.MaximumMessageBytes + 1)
                        throw new InvalidOperationException("The Supervisor request exceeds the IPC message limit.");

                    WaitForPipeIo(
                        pipe.WriteAsync(requestBytes, 0, requestBytes.Length, CancellationToken.None),
                        pipe,
                        deadline,
                        cancellationToken);
                    diagnostic.Enter("read");
                    var response = ReadBoundedUtf8Line(pipe, deadline, cancellationToken, diagnostic);
                    diagnostic.Enter("complete");
                    return response;
                }
            }
            catch (TimeoutException exception)
            {
                throw new TimeoutException(exception.Message + " " + diagnostic.FormatTimeout(), exception);
            }
        }

        private static string ReadBoundedUtf8Line(
            PipeStream pipe,
            DateTime deadline,
            CancellationToken cancellationToken,
            IpcExchangeDiagnostic diagnostic)
        {
            using (var response = new MemoryStream())
            {
                var reachedEndOfStream = false;
                var buffer = new byte[1];
                while (true)
                {
                    var count = WaitForPipeIo(
                        pipe.ReadAsync(buffer, 0, buffer.Length, CancellationToken.None),
                        pipe,
                        deadline,
                        cancellationToken);
                    if (count == 0)
                    {
                        reachedEndOfStream = true;
                        break;
                    }
                    diagnostic.ReceivedBytes += count;

                    if (buffer[0] == (byte)'\n' || buffer[0] == (byte)'\r')
                        break;
                    if (response.Length >= AICodedbSupervisorProtocol.MaximumMessageBytes)
                        throw new SupervisorMessageTooLargeException();
                    response.WriteByte(buffer[0]);
                }

                if (response.Length == 0 && reachedEndOfStream)
                    return null;
                return new UTF8Encoding(false, true).GetString(response.ToArray());
            }
        }

        private static void WaitForPipeIo(
            Task ioTask,
            PipeStream pipe,
            DateTime deadline,
            CancellationToken cancellationToken)
        {
            WaitForPipeIoCompletion(ioTask, pipe, deadline, cancellationToken);
            ioTask.GetAwaiter().GetResult();
        }

        private static T WaitForPipeIo<T>(
            Task<T> ioTask,
            PipeStream pipe,
            DateTime deadline,
            CancellationToken cancellationToken)
        {
            WaitForPipeIoCompletion(ioTask, pipe, deadline, cancellationToken);
            return ioTask.GetAwaiter().GetResult();
        }

        private static void WaitForPipeIoCompletion(
            Task ioTask,
            PipeStream pipe,
            DateTime deadline,
            CancellationToken cancellationToken)
        {
            if (ioTask.IsCompleted)
                return;

            var remaining = deadline - DateTime.UtcNow;
            if (remaining <= TimeSpan.Zero)
            {
                AbandonPipeIo(ioTask, pipe);
                cancellationToken.ThrowIfCancellationRequested();
                throw new TimeoutException("The Supervisor IPC request timed out.");
            }

            using (var cancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
            {
                var timeout = Task.Delay(remaining, cancellation.Token);
                var completed = Task.WhenAny(ioTask, timeout).GetAwaiter().GetResult();
                if (ReferenceEquals(completed, ioTask))
                {
                    cancellation.Cancel();
                    return;
                }
            }

            AbandonPipeIo(ioTask, pipe);
            cancellationToken.ThrowIfCancellationRequested();
            throw new TimeoutException("The Supervisor IPC request timed out.");
        }

        private static void AbandonPipeIo(Task ioTask, PipeStream pipe)
        {
            try
            {
                pipe.Dispose();
            }
            catch
            {
                // The caller is already leaving a timed-out/canceled request.
            }

            _ = ioTask.ContinueWith(
                completed => { _ = completed.Exception; },
                CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously,
                TaskScheduler.Default);
        }

        internal static string SerializeJsonObject(Dictionary<string, object> value)
        {
            // Status fields originate from the strict parser and are only
            // re-embedded to reuse the existing readiness reducer. Escaping is
            // deliberately delegated to the framework JSON serializer used by
            // the package's bounded evidence path.
            var builder = new StringBuilder("{");
            var first = true;
            foreach (var pair in value)
            {
                if (!first)
                    builder.Append(',');
                first = false;
                builder.Append('"').Append(AICodedbSupervisorProtocol.EscapeJson(pair.Key)).Append("\":");
                AppendJsonValue(builder, pair.Value);
            }
            builder.Append('}');
            return builder.ToString();
        }

        private static void AppendJsonValue(StringBuilder builder, object value)
        {
            if (value == null)
            {
                builder.Append("null");
                return;
            }
            if (value is string text)
            {
                builder.Append('"').Append(AICodedbSupervisorProtocol.EscapeJson(text)).Append('"');
                return;
            }
            if (value is bool boolean)
            {
                builder.Append(boolean ? "true" : "false");
                return;
            }
            if (value is Dictionary<string, object> document)
            {
                builder.Append(SerializeJsonObject(document));
                return;
            }
            if (value is IList<object> values)
            {
                builder.Append('[');
                for (var index = 0; index < values.Count; index++)
                {
                    if (index > 0)
                        builder.Append(',');
                    AppendJsonValue(builder, values[index]);
                }
                builder.Append(']');
                return;
            }
            if (value is byte
                || value is sbyte
                || value is short
                || value is ushort
                || value is int
                || value is uint
                || value is long
                || value is ulong
                || value is float
                || value is double
                || value is decimal)
            {
                builder.Append(Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture));
                return;
            }
            throw new InvalidOperationException("The Supervisor response contains an unsupported JSON value.");
        }

        internal static string ReadBoundedLine(TextReader reader, CancellationToken cancellationToken)
        {
            if (reader == null)
                throw new ArgumentNullException(nameof(reader));

            var builder = new StringBuilder();
            while (true)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var value = reader.Read();
                if (value < 0)
                    break;

                var character = (char)value;
                if (character == '\n')
                    break;
                if (character == '\r')
                {
                    if (reader.Peek() == '\n')
                        reader.Read();
                    break;
                }

                builder.Append(character);
                // Check periodically so a hostile response cannot force an
                // unbounded allocation, while preserving valid UTF-8 byte
                // limits for multibyte status text.
                if ((builder.Length & 1023) == 0
                    && Encoding.UTF8.GetByteCount(builder.ToString())
                        > AICodedbSupervisorProtocol.MaximumMessageBytes)
                    throw new SupervisorMessageTooLargeException();
            }

            if (Encoding.UTF8.GetByteCount(builder.ToString())
                > AICodedbSupervisorProtocol.MaximumMessageBytes)
                throw new SupervisorMessageTooLargeException();
            return builder.Length == 0 && reader.Peek() < 0
                ? null
                : builder.ToString();
        }

        internal static AICodedbSupervisorSnapshot ParseStatusResponse(
            string responseLine,
            string expectedRoot,
            string expectedSelectedGenerationId,
            string expectedTargetGenerationId,
            string expectedRuntimeContractSha256,
            string expectedGenerationDisposition,
            string expectedRuntime)
        {
            return ParseStatusResponse(
                responseLine,
                expectedRoot,
                expectedSelectedGenerationId,
                expectedTargetGenerationId,
                expectedRuntimeContractSha256,
                expectedGenerationDisposition,
                expectedRuntime,
                AICodedbControlContract.CreateDefaultIdentity(),
                null,
                AICodedbPackageRuntimeContract.CurrentOwnerIdentityVersion,
                null);
        }

        internal static AICodedbSupervisorSnapshot ParseStatusResponse(
            string responseLine,
            string expectedRoot,
            string expectedSelectedGenerationId,
            string expectedTargetGenerationId,
            string expectedRuntimeContractSha256,
            string expectedGenerationDisposition,
            string expectedRuntime,
            AICodedbControlContractIdentity expectedControlContract,
            string expectedSelectedInstanceId = null,
            int expectedOwnerIdentityVersion = AICodedbPackageRuntimeContract.CurrentOwnerIdentityVersion,
            string expectedActivationEpoch = null,
            int expectedSupervisorProcessId = 0)
        {
            var response = AICodedbStrictJson.ParseObject(responseLine, "CodeDB Supervisor response");
            if (!AICodedbStrictJson.GetRequiredBoolean(response, "ok", "CodeDB Supervisor response"))
            {
                var error = AICodedbStrictJson.GetOptionalNullableString(
                    response,
                    "error",
                    "CodeDB Supervisor response") ?? "The Supervisor refused the status request.";
                var errorCode = AICodedbStrictJson.GetOptionalNullableString(
                    response,
                    "error_code",
                    "CodeDB Supervisor response") ?? "SUPERVISOR_REQUEST_FAILED";
                return AICodedbSupervisorSnapshot.Degraded(errorCode, error);
            }

            var status = AICodedbStrictJson.RequireObject(
                response["status"],
                "CodeDB Supervisor status");
            var schema = AICodedbStrictJson.GetRequiredInt32(status, "schema_version", "CodeDB Supervisor status");
            var supervisorSchema = AICodedbStrictJson.GetRequiredInt32(
                status,
                "supervisor_schema_version",
                "CodeDB Supervisor status");
            var responseProtocolVersion = AICodedbStrictJson.GetRequiredInt32(
                status,
                "protocol_version",
                "CodeDB Supervisor status");
            var responseSupervisorProtocol = AICodedbStrictJson.GetRequiredInt32(
                status,
                "supervisor_protocol_version",
                "CodeDB Supervisor status");
            var responseRole = AICodedbStrictJson.GetRequiredString(
                status,
                "role",
                "CodeDB Supervisor status");
            if (responseProtocolVersion != AICodedbSupervisorProtocol.Version
                || responseSupervisorProtocol != AICodedbSupervisorProtocol.SupervisorVersion
                || supervisorSchema != AICodedbSupervisorProtocol.SupervisorStateSchemaVersion)
            {
                return AICodedbSupervisorSnapshot.Blocked(
                    "PROTOCOL_MISMATCH",
                    "The Supervisor returned an unsupported Bridge protocol.");
            }
            if (!string.Equals(
                    responseRole,
                    AICodedbSupervisorProtocol.SupervisorRole,
                    StringComparison.Ordinal))
            {
                return AICodedbSupervisorSnapshot.Blocked(
                    "SUPERVISOR_ROLE_MISMATCH",
                    "The Supervisor response is not owned by the project-local CodeDB Supervisor.");
            }
            if (schema != AICodedbSupervisorProtocol.CoordinatorStateSchemaVersion)
            {
                return AICodedbSupervisorSnapshot.Blocked(
                    "PROTOCOL_MISMATCH",
                    "The Supervisor returned an unsupported status schema.");
            }

            if (!expectedControlContract.IsValid)
            {
                return AICodedbSupervisorSnapshot.Blocked(
                    "SUPERVISOR_IDENTITY_MISMATCH",
                    "The Package control contract identity is invalid.");
            }

            var root = AICodedbStrictJson.GetRequiredString(status, "root", "CodeDB Supervisor status");
            var projectIdentity = AICodedbStrictJson.GetRequiredString(
                status,
                "project_identity",
                "CodeDB Supervisor status");
            var generationId = AICodedbStrictJson.GetRequiredString(
                status,
                "generation_id",
                "CodeDB Supervisor status");
            var targetGenerationId = AICodedbStrictJson.GetRequiredString(
                status,
                "target_generation_id",
                "CodeDB Supervisor status");
            var selectedGenerationId = AICodedbStrictJson.GetRequiredString(
                status,
                "selected_generation_id",
                "CodeDB Supervisor status");
            var selectedInstanceId = AICodedbStrictJson.GetRequiredString(
                status,
                "selected_instance_id",
                "CodeDB Supervisor status");
            var ownerIdentityVersion = AICodedbStrictJson.GetRequiredInt32(
                status,
                "owner_identity_version",
                "CodeDB Supervisor status");
            var activationEpoch = AICodedbStrictJson.GetRequiredString(
                status,
                "activation_epoch",
                "CodeDB Supervisor status");
            var supervisorProcessId = AICodedbStrictJson.GetRequiredInt32(
                status,
                "supervisor_pid",
                "CodeDB Supervisor status");
            Guid parsedSelectedInstanceId;
            if (supervisorProcessId <= 0
                || !Guid.TryParseExact(selectedInstanceId, "N", out parsedSelectedInstanceId)
                || !string.Equals(
                    selectedInstanceId,
                    selectedInstanceId.ToLowerInvariant(),
                    StringComparison.Ordinal))
            {
                return AICodedbSupervisorSnapshot.Blocked(
                    "SUPERVISOR_IDENTITY_MISMATCH",
                    "The Supervisor status contains an invalid process or selected-instance identity.");
            }
            var runtimeContractSha256 = AICodedbStrictJson.GetRequiredString(
                status,
                "runtime_contract_sha256",
                "CodeDB Supervisor status");
            var generationDisposition = AICodedbStrictJson.GetRequiredString(
                status,
                "generation_disposition",
                "CodeDB Supervisor status");
            var runtime = AICodedbStrictJson.GetRequiredString(status, "runtime", "CodeDB Supervisor status");
            var controlContractId = AICodedbStrictJson.GetRequiredString(
                status,
                "control_contract_id",
                "CodeDB Supervisor status");
            var controlContractVersion = AICodedbStrictJson.GetRequiredInt32(
                status,
                "control_contract_version",
                "CodeDB Supervisor status");
            var controlContractSchemaVersion = AICodedbStrictJson.GetRequiredInt32(
                status,
                "control_contract_schema_version",
                "CodeDB Supervisor status");
            var controlContractSha256 = AICodedbStrictJson.GetRequiredString(
                status,
                "control_contract_sha256",
                "CodeDB Supervisor status");
            var controlNamespace = AICodedbStrictJson.GetRequiredString(
                status,
                "control_namespace",
                "CodeDB Supervisor status");
            string expectedControlNamespace;
            try
            {
                expectedControlNamespace = AICodedbControlContract.GetSupervisorRuntimePath(
                    expectedRoot,
                    expectedControlContract);
            }
            catch (Exception exception)
            {
                return AICodedbSupervisorSnapshot.Blocked(
                    "SUPERVISOR_IDENTITY_MISMATCH",
                    exception.Message);
            }
            if (!AICodedbSupervisorProtocol.PathsEqual(root, expectedRoot)
                || !string.Equals(
                    projectIdentity,
                    AICodedbEditorLifecycle.CreateProjectIdentity(expectedRoot),
                    StringComparison.Ordinal)
                || !string.Equals(generationId, selectedGenerationId, StringComparison.Ordinal)
                || !string.Equals(selectedGenerationId, expectedSelectedGenerationId, StringComparison.Ordinal)
                || !string.Equals(targetGenerationId, expectedTargetGenerationId, StringComparison.Ordinal)
                || !string.Equals(runtimeContractSha256, expectedRuntimeContractSha256, StringComparison.Ordinal)
                || !string.Equals(generationDisposition, expectedGenerationDisposition, StringComparison.Ordinal)
                || !AICodedbSupervisorProtocol.PathsEqual(runtime, expectedRuntime)
                || !AICodedbSupervisorProtocol.PathsEqual(expectedRuntime, expectedControlNamespace)
                || !string.Equals(controlContractId, expectedControlContract.Id, StringComparison.Ordinal)
                || controlContractVersion != expectedControlContract.Version
                || controlContractSchemaVersion != expectedControlContract.SchemaVersion
                || !string.Equals(
                    controlContractSha256,
                    expectedControlContract.Sha256,
                    StringComparison.OrdinalIgnoreCase)
                || !AICodedbSupervisorProtocol.PathsEqual(controlNamespace, expectedControlNamespace)
                || ownerIdentityVersion != AICodedbPackageRuntimeContract.CurrentOwnerIdentityVersion
                || (expectedOwnerIdentityVersion > 0
                    && ownerIdentityVersion != expectedOwnerIdentityVersion)
                || !IsActivationEpoch(activationEpoch)
                || (!string.IsNullOrWhiteSpace(expectedActivationEpoch)
                    && !string.Equals(activationEpoch, expectedActivationEpoch, StringComparison.Ordinal))
                || (!string.IsNullOrWhiteSpace(expectedSelectedInstanceId)
                    && !string.Equals(selectedInstanceId, expectedSelectedInstanceId, StringComparison.Ordinal))
                || (expectedSupervisorProcessId > 0 && supervisorProcessId != expectedSupervisorProcessId))
            {
                return AICodedbSupervisorSnapshot.Blocked(
                    "SUPERVISOR_IDENTITY_MISMATCH",
                    "The Supervisor status belongs to a different project, generation, or runtime path.");
            }

            var desiredState = AICodedbStrictJson.GetRequiredString(
                status,
                "desired_state",
                "CodeDB Supervisor status");
            var editorDemand = AICodedbStrictJson.GetRequiredString(
                status,
                "editor_demand",
                "CodeDB Supervisor status");
            var providerState = AICodedbStrictJson.GetRequiredString(
                status,
                "provider_state",
                "CodeDB Supervisor status");
            var providerReadyAtUtc = AICodedbStrictJson.GetRequiredNullableString(
                status,
                "provider_ready_at_utc",
                "CodeDB Supervisor status");
            AICodedbStrictJson.GetRequiredBoolean(
                status,
                "adapter_enabled",
                "CodeDB Supervisor status");
            var adapterState = AICodedbStrictJson.GetRequiredString(
                status,
                "adapter_state",
                "CodeDB Supervisor status");
            var adapterWorkerState = AICodedbStrictJson.GetRequiredString(
                status,
                "adapter_worker_state",
                "CodeDB Supervisor status");
            var adapterWorker = AICodedbStrictJson.GetRequiredNullableString(
                status,
                "adapter_worker",
                "CodeDB Supervisor status");
            var lifecycleId = AICodedbStrictJson.GetRequiredString(
                status,
                "lifecycle_id",
                "CodeDB Supervisor status");
            var supervisorId = AICodedbStrictJson.GetRequiredString(
                status,
                "supervisor_id",
                "CodeDB Supervisor status");
            var ownerEpoch = AICodedbStrictJson.GetRequiredString(
                status,
                "owner_epoch",
                "CodeDB Supervisor status");
            var operational = AICodedbStrictJson.RequireObject(
                status["operational_readiness"],
                "CodeDB Supervisor operational readiness");
            if (!AICodedbSupervisorProtocol.HasExactOperationalReadinessFields(operational))
            {
                return AICodedbSupervisorSnapshot.Blocked(
                    "INVALID_OPERATIONAL_READINESS",
                    "The Supervisor operational readiness field set is invalid.");
            }
            var operationalSchema = AICodedbStrictJson.GetRequiredInt32(
                operational,
                "schema_version",
                "CodeDB Supervisor operational readiness");
            var observationId = AICodedbStrictJson.GetRequiredString(
                operational,
                "observation_id",
                "CodeDB Supervisor operational readiness");
            var observationRevision = AICodedbStrictJson.GetRequiredInt64(
                operational,
                "revision",
                "CodeDB Supervisor operational readiness");
            var observedAtText = AICodedbStrictJson.GetRequiredString(
                operational,
                "observed_at_utc",
                "CodeDB Supervisor operational readiness");
            var reportedReadiness = AICodedbStrictJson.GetRequiredString(
                operational,
                "state",
                "CodeDB Supervisor operational readiness");
            var reasonCode = AICodedbStrictJson.GetRequiredString(
                operational,
                "reason_code",
                "CodeDB Supervisor operational readiness");
            var detail = AICodedbStrictJson.GetRequiredString(
                operational,
                "detail",
                "CodeDB Supervisor operational readiness");
            var failureCode = AICodedbStrictJson.GetRequiredString(
                operational,
                "coordinator_failure_category",
                "CodeDB Supervisor operational readiness");
            var topLevelFailureCode = AICodedbStrictJson.GetRequiredString(
                status,
                "coordinator_failure_category",
                "CodeDB Supervisor status");
            DateTimeOffset observedAtUtc;
            Guid parsedObservationId;
            Guid parsedOwnerEpoch;
            var now = DateTimeOffset.UtcNow;
            if (operationalSchema != AICodedbSupervisorProtocol.OperationalReadinessSchemaVersion
                || observationRevision <= 0
                || !Guid.TryParseExact(observationId, "N", out parsedObservationId)
                || !string.Equals(observationId, observationId.ToLowerInvariant(), StringComparison.Ordinal)
                || !Guid.TryParseExact(ownerEpoch, "N", out parsedOwnerEpoch)
                || !string.Equals(ownerEpoch, ownerEpoch.ToLowerInvariant(), StringComparison.Ordinal)
                || !DateTimeOffset.TryParse(
                    observedAtText,
                    CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind,
                    out observedAtUtc)
                || observedAtUtc.Offset != TimeSpan.Zero
                || observedAtUtc > now.AddMinutes(1)
                || observedAtUtc < now.AddMinutes(-20)
                || !AICodedbSupervisorProtocol.IsOperationalReadinessReason(
                    reportedReadiness,
                    reasonCode)
                || string.IsNullOrWhiteSpace(detail)
                || detail.Length > 256
                || detail.IndexOfAny(new[] { '\r', '\n' }) >= 0
                || !AICodedbSupervisorProtocol.IsCoordinatorFailureCategoryCode(failureCode)
                || !string.Equals(failureCode, topLevelFailureCode, StringComparison.Ordinal)
                || !AICodedbSupervisorProtocol.PathsEqual(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "project_root",
                        "CodeDB Supervisor operational readiness"),
                    root)
                || !string.Equals(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "project_identity",
                        "CodeDB Supervisor operational readiness"),
                    projectIdentity,
                    StringComparison.Ordinal)
                || !AICodedbSupervisorProtocol.PathsEqual(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "runtime",
                        "CodeDB Supervisor operational readiness"),
                    runtime)
                || !string.Equals(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "selected_instance_id",
                        "CodeDB Supervisor operational readiness"),
                    selectedInstanceId,
                    StringComparison.Ordinal)
                || !string.Equals(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "selected_generation_id",
                        "CodeDB Supervisor operational readiness"),
                    selectedGenerationId,
                    StringComparison.Ordinal)
                || !string.Equals(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "target_generation_id",
                        "CodeDB Supervisor operational readiness"),
                    targetGenerationId,
                    StringComparison.Ordinal)
                || !string.Equals(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "runtime_contract_sha256",
                        "CodeDB Supervisor operational readiness"),
                    runtimeContractSha256,
                    StringComparison.Ordinal)
                || AICodedbStrictJson.GetRequiredInt32(
                    operational,
                    "owner_identity_version",
                    "CodeDB Supervisor operational readiness") != ownerIdentityVersion
                || !string.Equals(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "activation_epoch",
                        "CodeDB Supervisor operational readiness"),
                    activationEpoch,
                    StringComparison.Ordinal)
                || !string.Equals(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "generation_disposition",
                        "CodeDB Supervisor operational readiness"),
                    generationDisposition,
                    StringComparison.Ordinal)
                || !string.Equals(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "lifecycle_id",
                        "CodeDB Supervisor operational readiness"),
                    lifecycleId,
                    StringComparison.Ordinal)
                || !string.Equals(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "supervisor_id",
                        "CodeDB Supervisor operational readiness"),
                    supervisorId,
                    StringComparison.Ordinal)
                || !string.Equals(
                    AICodedbStrictJson.GetRequiredString(
                        operational,
                        "owner_epoch",
                        "CodeDB Supervisor operational readiness"),
                    ownerEpoch,
                    StringComparison.Ordinal)
                || AICodedbStrictJson.GetRequiredInt32(
                    operational,
                    "supervisor_pid",
                    "CodeDB Supervisor operational readiness") != supervisorProcessId
                || (string.Equals(reportedReadiness, "core_ready", StringComparison.Ordinal)
                    && !string.Equals(failureCode, "NONE", StringComparison.Ordinal)))
            {
                return AICodedbSupervisorSnapshot.Blocked(
                    "INVALID_OPERATIONAL_READINESS",
                    "The Supervisor operational readiness identity or values are invalid.");
            }

            var coordinatorFailureCategory =
                AICodedbSupervisorProtocol.ParseCoordinatorFailureCategory(failureCode);
            AICodedbSupervisorReadinessState readiness;
            switch (reportedReadiness)
            {
                case "core_ready":
                    readiness = AICodedbSupervisorReadinessState.CoreReady;
                    break;
                case "starting":
                    readiness = AICodedbSupervisorReadinessState.Starting;
                    break;
                case "degraded":
                    readiness = AICodedbSupervisorReadinessState.Degraded;
                    break;
                case "stopping":
                    readiness = AICodedbSupervisorReadinessState.Stopping;
                    break;
                default:
                    return AICodedbSupervisorSnapshot.Blocked(
                        "INVALID_OPERATIONAL_READINESS",
                        "The Supervisor operational readiness state is unsupported.");
            }

            return AICodedbSupervisorSnapshot.Connected(
                schema,
                AICodedbStrictJson.GetOptionalNullableInt32(status, "coordinator_pid", "CodeDB Supervisor status") ?? 0,
                lifecycleId,
                runtime,
                providerState,
                providerReadyAtUtc,
                adapterState,
                adapterWorkerState,
                desiredState,
                editorDemand,
                readiness,
                reasonCode,
                detail,
                AICodedbStrictJson.GetOptionalNullableString(status, "last_event", "CodeDB Supervisor status"),
                supervisorSchema,
                targetGenerationId,
                selectedGenerationId,
                runtimeContractSha256,
                generationDisposition,
                supervisorProcessId,
                selectedInstanceId,
                coordinatorFailureCategory,
                operationalSchema,
                observationId,
                observationRevision,
                supervisorId,
                ownerEpoch,
                ownerIdentityVersion,
                activationEpoch,
                observedAtUtc);
        }
    }
}
