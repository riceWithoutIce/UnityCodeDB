using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    internal enum AICodedbHostPayloadAction
    {
        ObserveIntegration,
        DryRun,
        Probe,
        Verify,
        Upgrade,
        Redeploy,
        Repair,
        Sync,
        Remove,
        RemoveIntegration,
        RemoveIntegrationPreflight,
        UninstallPreflight,
        Uninstall,
        Install,
        Reinstall
    }

    internal static class AICodedbHostPayloadMaterializer
    {
        private const int ReadTimeoutMilliseconds = 120000;
        private const int MutationTimeoutMilliseconds = 600000;

        internal static AICodedbCommandResult ObserveIntegration(
            AICodedbEditorExecutionContext context, CancellationToken cancellationToken)
        {
            return Run(context, AICodedbHostPayloadAction.ObserveIntegration, false, cancellationToken);
        }

        internal static AICodedbCommandResult ObserveIntegration(
            AICodedbEditorExecutionContext context, CancellationToken cancellationToken,
            int remainingMilliseconds)
        {
            return RunBoundedRead(context, AICodedbHostPayloadAction.ObserveIntegration,
                cancellationToken, remainingMilliseconds);
        }

        internal static AICodedbCommandResult ReadStatus()
        {
            return Run(AICodedbHostPayloadAction.DryRun, false);
        }

        internal static Task<AICodedbCommandResult> ReadStatusAsync()
        {
            return ReadStatusAsync(AICodedbPaths.CaptureExecutionContext());
        }

        internal static Task<AICodedbCommandResult> ReadStatusAsync(AICodedbEditorExecutionContext context)
        {
            var arguments = BuildScriptArguments(AICodedbHostPayloadAction.DryRun, false, context.ProjectRoot);
            return AICodedbProcessRunner.RunResolvedPackageMaterializerPowerShellScriptAsync(
                context,
                ReadTimeoutMilliseconds,
                arguments);
        }

        internal static AICodedbCommandResult ReadStatus(AICodedbEditorExecutionContext context)
        {
            return Run(context, AICodedbHostPayloadAction.DryRun, false);
        }

        internal static AICodedbCommandResult ReadStatus(
            AICodedbEditorExecutionContext context,
            CancellationToken cancellationToken)
        {
            return Run(
                context,
                AICodedbHostPayloadAction.DryRun,
                false,
                cancellationToken);
        }

        internal static Task<AICodedbCommandResult> RunProbeAsync()
        {
            return RunAsync(AICodedbHostPayloadAction.Probe, false, ReadTimeoutMilliseconds);
        }

        internal static AICodedbCommandResult RunProbe(AICodedbEditorExecutionContext context)
        {
            return Run(context, AICodedbHostPayloadAction.Probe, false);
        }

        internal static AICodedbCommandResult RunProbe(
            AICodedbEditorExecutionContext context,
            CancellationToken cancellationToken)
        {
            return Run(
                context,
                AICodedbHostPayloadAction.Probe,
                false,
                cancellationToken);
        }

        internal static AICodedbCommandResult RunDryRun()
        {
            return Run(AICodedbHostPayloadAction.DryRun, false);
        }

        internal static AICodedbCommandResult RunVerify()
        {
            return Run(AICodedbHostPayloadAction.Verify, false);
        }

        internal static AICodedbCommandResult RunUpgrade()
        {
            return Run(AICodedbHostPayloadAction.Upgrade, false);
        }

        internal static Task<AICodedbCommandResult> RunUpgradeAsync()
        {
            return RunAsync(
                AICodedbPaths.CaptureExecutionContext(),
                AICodedbHostPayloadAction.Upgrade,
                false,
                MutationTimeoutMilliseconds,
                null);
        }

        internal static AICodedbCommandResult RunUpgrade(AICodedbEditorExecutionContext context)
        {
            return Run(context, AICodedbHostPayloadAction.Upgrade, false);
        }

        internal static AICodedbCommandResult RunUpgrade(
            AICodedbEditorExecutionContext context,
            CancellationToken cancellationToken)
        {
            return Run(
                context,
                AICodedbHostPayloadAction.Upgrade,
                false,
                cancellationToken);
        }

        internal static AICodedbCommandResult RunRedeploy(bool confirmedProjectMutation)
        {
            return Run(AICodedbHostPayloadAction.Redeploy, confirmedProjectMutation);
        }

        internal static AICodedbCommandResult RunRepair()
        {
            return Run(AICodedbHostPayloadAction.Repair, true);
        }

        internal static Task<AICodedbCommandResult> RunRepairAsync()
        {
            return RunAsync(AICodedbHostPayloadAction.Repair, true, MutationTimeoutMilliseconds);
        }

        internal static AICodedbCommandResult RunSync()
        {
            return Run(AICodedbHostPayloadAction.Sync, true);
        }

        internal static AICodedbCommandResult RunRemove()
        {
            return Run(AICodedbHostPayloadAction.Remove, true);
        }

        internal static Task<AICodedbCommandResult> RunRemoveIntegrationAsync(
            AICodedbEditorExecutionContext context, string removalPreflightHandoff)
        {
            return RunAsync(context, AICodedbHostPayloadAction.RemoveIntegration, true,
                MutationTimeoutMilliseconds, removalPreflightHandoff);
        }

        internal static AICodedbCommandResult ReadRemoveIntegrationPreflight(
            AICodedbEditorExecutionContext context,
            CancellationToken cancellationToken)
        {
            return Run(context, AICodedbHostPayloadAction.RemoveIntegrationPreflight,
                false, cancellationToken);
        }

        internal static AICodedbCommandResult ReadRemoveIntegrationPreflight(
            AICodedbEditorExecutionContext context,
            CancellationToken cancellationToken, int remainingMilliseconds)
        {
            return RunBoundedRead(context, AICodedbHostPayloadAction.RemoveIntegrationPreflight,
                cancellationToken, remainingMilliseconds);
        }

        internal static AICodedbCommandResult ReadUninstallPreflight(
            AICodedbEditorExecutionContext context,
            CancellationToken cancellationToken)
        {
            var journal = AICodedbManagerActionJournal.Read(context);
            if (journal.Index != null && journal.State != AICodedbManagerActionIndexState.Empty)
                return AICodedbProcessRunner.RunResolvedPackageMaterializerPowerShellScript(
                    context, ReadTimeoutMilliseconds, cancellationToken,
                    "-Action", "UninstallPreflight", "-ProjectRoot", context.ProjectRoot,
                    "-RetainedCandidateActionId", journal.Index.ActionId);
            return Run(context, AICodedbHostPayloadAction.UninstallPreflight,
                false, cancellationToken);
        }

        internal static AICodedbCommandResult ReadUninstallPreflight(
            AICodedbEditorExecutionContext context,
            CancellationToken cancellationToken, int remainingMilliseconds)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var journal = AICodedbManagerActionJournal.Read(context);
            if (journal.Index != null && journal.State != AICodedbManagerActionIndexState.Empty)
                return AICodedbProcessRunner.RunResolvedPackageMaterializerPowerShellScript(
                    context, Math.Max(1, remainingMilliseconds), cancellationToken,
                    "-Action", "UninstallPreflight", "-ProjectRoot", context.ProjectRoot,
                    "-RetainedCandidateActionId", journal.Index.ActionId);
            return RunBoundedRead(context, AICodedbHostPayloadAction.UninstallPreflight,
                cancellationToken, remainingMilliseconds);
        }

        private static AICodedbCommandResult RunBoundedRead(
            AICodedbEditorExecutionContext context, AICodedbHostPayloadAction action,
            CancellationToken cancellationToken, int remainingMilliseconds)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return AICodedbProcessRunner.RunResolvedPackageMaterializerPowerShellScript(
                context, Math.Max(1, remainingMilliseconds), cancellationToken,
                BuildRuntimeScriptArguments(action, false, context.ProjectRoot));
        }

        internal static Task<AICodedbCommandResult> RunFailedCandidateUninstallRecoveryAsync(
            AICodedbEditorExecutionContext context, string originalActionId)
        {
            if (!AICodedbSupervisorProtocol.IsManagerActionId(originalActionId))
                throw new ArgumentException("An original INSTALL action is required.", nameof(originalActionId));
            // Administrative current-effects disposition; no original command
            // replay, Manager writer stage, or claimed successful old terminal.
            return AICodedbProcessRunner.RunResolvedPackageMaterializerPowerShellScriptAsync(
                context, MutationTimeoutMilliseconds, "-Action", "Uninstall", "-ProjectRoot", context.ProjectRoot,
                "-ConfirmedProjectMutation", "-RetainedCandidateActionId", originalActionId);
        }

        internal static bool HasUninstallPreflight(AICodedbCommandResult result)
        {
            if (result == null || !result.Succeeded || result.OutputDrainIncomplete)
                return false;
            var available = 0;
            foreach (var raw in (result.StandardOutput ?? string.Empty).Split('\n'))
            {
                var line = raw.Trim();
                if (!line.StartsWith("[REMOVAL_PREFLIGHT", StringComparison.Ordinal))
                    continue;
                // Normal uninstall has one classification and no recovery permit.
                if (line != "[REMOVAL_PREFLIGHT] AVAILABLE") return false;
                available++;
            }
            return available == 1;
        }

        internal static bool HasAuthenticatedRemovalPreflight(AICodedbCommandResult result)
        {
            if (result == null || !result.Succeeded)
                return false;
            var matches = 0;
            var handoffMatches = 0;
            foreach (var line in (result.StandardOutput ?? string.Empty).Split('\n'))
            {
                var trimmed = line.Trim();
                if (trimmed.StartsWith("[REMOVAL_PREFLIGHT_HANDOFF] ", StringComparison.Ordinal))
                {
                    if (string.IsNullOrWhiteSpace(trimmed.Substring("[REMOVAL_PREFLIGHT_HANDOFF] ".Length)))
                        return false;
                    handoffMatches++;
                    continue;
                }
                if (!trimmed.StartsWith("[REMOVAL_PREFLIGHT]", StringComparison.Ordinal))
                    continue;
                if (!string.Equals(trimmed, "[REMOVAL_PREFLIGHT] AVAILABLE", StringComparison.Ordinal))
                    return false;
                matches++;
            }
            return matches == 1 && handoffMatches == 1;
        }

        internal static string ReadRemovalPreflightHandoff(AICodedbCommandResult result)
        {
            if (result == null || !result.Succeeded)
                return null;
            string handoff = null;
            var available = 0;
            foreach (var raw in (result.StandardOutput ?? string.Empty).Split('\n'))
            {
                var line = raw.Trim();
                if (line == "[REMOVAL_PREFLIGHT] AVAILABLE") available++;
                const string prefix = "[REMOVAL_PREFLIGHT_HANDOFF] ";
                if (line.StartsWith(prefix, StringComparison.Ordinal))
                {
                    if (handoff != null) return null;
                    handoff = line.Substring(prefix.Length).Trim();
                }
            }
            return available == 1 && !string.IsNullOrWhiteSpace(handoff) ? handoff : null;
        }

        internal static AICodedbCommandResult RunUninstall()
        {
            return Run(AICodedbHostPayloadAction.Uninstall, true);
        }

        internal static Task<AICodedbCommandResult> RunUninstallAsync()
        {
            return RunAsync(AICodedbHostPayloadAction.Uninstall, true, MutationTimeoutMilliseconds);
        }

        internal static AICodedbCommandResult RunInstall()
        {
            return Run(AICodedbHostPayloadAction.Install, true);
        }

        internal static Task<AICodedbCommandResult> RunInstallAsync()
        {
            return RunAsync(AICodedbHostPayloadAction.Install, true, MutationTimeoutMilliseconds);
        }

        internal static AICodedbCommandResult RunReinstall(bool confirmedProjectMutation)
        {
            return Run(AICodedbHostPayloadAction.Reinstall, confirmedProjectMutation);
        }

        internal static Task<AICodedbCommandResult> RunReinstallAsync(bool confirmedProjectMutation)
        {
            return RunAsync(
                AICodedbHostPayloadAction.Reinstall,
                confirmedProjectMutation,
                MutationTimeoutMilliseconds);
        }

        internal static string[] BuildScriptArguments(
            AICodedbHostPayloadAction action,
            bool confirmedProjectMutation)
        {
            return BuildScriptArguments(action, confirmedProjectMutation, AICodedbPaths.ProjectRoot);
        }

        internal static string[] BuildScriptArguments(
            AICodedbHostPayloadAction action,
            bool confirmedProjectMutation,
            string projectRoot)
        {
            var requiresConfirmation = RequiresConfirmation(action);
            if (requiresConfirmation != confirmedProjectMutation)
                throw new ArgumentException(
                    requiresConfirmation
                         ? "Redeploy, Repair, Sync, Remove, RemoveIntegration, Uninstall, Install, and Reinstall require second-level project mutation confirmation."
                        : "Read-only actions and Upgrade do not accept project mutation confirmation.",
                    nameof(confirmedProjectMutation));

            var arguments = new List<string>
            {
                "-Action",
                action.ToString(),
                "-ProjectRoot",
                projectRoot
            };

            if (requiresConfirmation)
                arguments.Add("-ConfirmedProjectMutation");

            return arguments.ToArray();
        }

        private static bool RequiresConfirmation(AICodedbHostPayloadAction action)
        {
            return action == AICodedbHostPayloadAction.Redeploy
                   || action == AICodedbHostPayloadAction.Repair
                   || action == AICodedbHostPayloadAction.Sync
                   || action == AICodedbHostPayloadAction.Remove
                   || action == AICodedbHostPayloadAction.RemoveIntegration
                   || action == AICodedbHostPayloadAction.Uninstall
                   || action == AICodedbHostPayloadAction.Install
                   || action == AICodedbHostPayloadAction.Reinstall;
        }

        private static bool IsMutation(AICodedbHostPayloadAction action)
        {
            return action == AICodedbHostPayloadAction.Upgrade
                   || action == AICodedbHostPayloadAction.Probe
                   || action == AICodedbHostPayloadAction.Redeploy
                   || action == AICodedbHostPayloadAction.Repair
                   || action == AICodedbHostPayloadAction.Sync
                   || action == AICodedbHostPayloadAction.Remove
                   || action == AICodedbHostPayloadAction.RemoveIntegration
                   || action == AICodedbHostPayloadAction.Uninstall
                   || action == AICodedbHostPayloadAction.Install
                   || action == AICodedbHostPayloadAction.Reinstall;
        }

        private static bool RequiresCandidateLeaseHandoff(AICodedbHostPayloadAction action)
        {
            return action == AICodedbHostPayloadAction.Upgrade
                   || action == AICodedbHostPayloadAction.Install
                   || action == AICodedbHostPayloadAction.Reinstall;
        }

        internal static string[] BuildRuntimeScriptArguments(
            AICodedbHostPayloadAction action,
            bool confirmedProjectMutation,
            string projectRoot)
        {
            return BuildRuntimeScriptArguments(action, confirmedProjectMutation, projectRoot, null);
        }

        internal static string[] BuildRuntimeScriptArguments(
            AICodedbHostPayloadAction action,
            bool confirmedProjectMutation,
            string projectRoot,
            string removalPreflightHandoff)
        {
            var arguments = new List<string>(
                BuildScriptArguments(action, confirmedProjectMutation, projectRoot));
            if (IsMutation(action))
            {
                // Resolve once, before ProcessRunner hashes admitted arguments.
                var operationId = Guid.NewGuid().ToString("N");
                var actionId = AICodedbPaths.CurrentActionId;
                if ((action == AICodedbHostPayloadAction.Install
                     || action == AICodedbHostPayloadAction.Reinstall)
                    && !AICodedbSupervisorProtocol.IsManagerActionId(actionId))
                {
                    throw new ArgumentException(
                        "Install and Reinstall require a valid Manager action id for candidate attribution.",
                        nameof(action));
                }
                arguments.Add("-OriginatingActionId");
                arguments.Add(string.IsNullOrEmpty(actionId) ? operationId : actionId);
                arguments.Add("-OriginatingOperationId");
                arguments.Add(operationId);
            }
            if (action == AICodedbHostPayloadAction.RemoveIntegration)
            {
                if (string.IsNullOrWhiteSpace(removalPreflightHandoff))
                    throw new ArgumentException("RemoveIntegration requires an authenticated preflight handoff.", nameof(removalPreflightHandoff));
                arguments.Add("-RemovalPreflightHandoff");
                arguments.Add(removalPreflightHandoff);
            }
            if (RequiresCandidateLeaseHandoff(action)
                && AICodedbEditorLifecycle.TryGetCurrentEditorLeaseIdentity(
                    out var sessionId,
                    out var processId,
                    out var processStartTicks))
            {
                arguments.Add("-EditorSessionId");
                arguments.Add(sessionId);
                arguments.Add("-EditorProcessId");
                arguments.Add(processId.ToString(CultureInfo.InvariantCulture));
                arguments.Add("-EditorProcessStartTicks");
                arguments.Add(processStartTicks);
            }
            return arguments.ToArray();
        }

        private static AICodedbCommandResult Run(
            AICodedbHostPayloadAction action,
            bool confirmedProjectMutation)
        {
            return Run(
                AICodedbPaths.CaptureExecutionContext(),
                action,
                confirmedProjectMutation);
        }

        private static AICodedbCommandResult Run(
            AICodedbEditorExecutionContext context,
            AICodedbHostPayloadAction action,
            bool confirmedProjectMutation)
        {
            return Run(
                context,
                action,
                confirmedProjectMutation,
                CancellationToken.None);
        }

        private static AICodedbCommandResult Run(
            AICodedbEditorExecutionContext context,
            AICodedbHostPayloadAction action,
            bool confirmedProjectMutation,
            CancellationToken cancellationToken)
        {
            string[] arguments;
            try
            {
                arguments = BuildRuntimeScriptArguments(action, confirmedProjectMutation, context.ProjectRoot);
            }
            catch (ArgumentException exception)
            {
                return new AICodedbCommandResult(-1, string.Empty, exception.Message, false);
            }

            var timeout = IsMutation(action) ? MutationTimeoutMilliseconds : ReadTimeoutMilliseconds;
            if (cancellationToken != CancellationToken.None)
            {
                return AICodedbProcessRunner.RunResolvedPackageMaterializerPowerShellScript(
                    context,
                    timeout,
                    cancellationToken,
                    arguments);
            }

            return AICodedbProcessRunner.RunResolvedPackageMaterializerPowerShellScript(
                context,
                timeout,
                arguments);
        }

        private static Task<AICodedbCommandResult> RunAsync(
            AICodedbHostPayloadAction action,
            bool confirmedProjectMutation,
            int timeoutMilliseconds)
        {
            return RunAsync(AICodedbPaths.CaptureExecutionContext(), action, confirmedProjectMutation, timeoutMilliseconds, null);
        }

        private static Task<AICodedbCommandResult> RunAsync(
            AICodedbEditorExecutionContext context,
            AICodedbHostPayloadAction action,
            bool confirmedProjectMutation,
            int timeoutMilliseconds,
            string removalPreflightHandoff)
        {
            return RunAsyncCore(context, action, confirmedProjectMutation, timeoutMilliseconds, removalPreflightHandoff);
        }

        private static Task<AICodedbCommandResult> RunAsyncCore(
            AICodedbEditorExecutionContext context,
            AICodedbHostPayloadAction action,
            bool confirmedProjectMutation,
            int timeoutMilliseconds,
            string removalPreflightHandoff)
        {
            string[] arguments;
            try
            {
                arguments = BuildRuntimeScriptArguments(action, confirmedProjectMutation, context.ProjectRoot, removalPreflightHandoff);
            }
            catch (ArgumentException exception)
            {
                return Task.FromResult(new AICodedbCommandResult(
                    -1,
                    string.Empty,
                    exception.Message,
                    false));
            }

            return AICodedbProcessRunner.RunResolvedPackageMaterializerPowerShellScriptAsync(
                context,
                timeoutMilliseconds,
                arguments);
        }
    }

    internal enum AICodedbProductLayerState
    {
        Unknown,
        Pending,
        Current,
        Missing,
        Blocked,
        Unavailable
    }

    internal enum AICodedbProductState
    {
        Starting,
        Ready,
        NeedsAttention,
        Uninstalled,
        MissingPrerequisite,
        NotIntegrated
    }

    internal enum AICodedbProductAttentionReason
    {
        None,
        ControlContractReinstallRequired,
        InstanceIdentityReinstallRequired,
        ControlContractInvalidOrAmbiguous,
        ControlContractAuthenticationUnavailable,
        ObservationUnconfirmed
    }

    internal enum AICodedbCleanupSchedulingDisposition
    {
        Unknown,
        None,
        RetainedOnly,
        RetirementPending,
        Unresolved
    }

    internal readonly struct AICodedbMaterializerCommandStatus
    {
        internal bool Present { get; }
        internal bool IsValid { get; }
        internal string Action { get; }
        internal string Outcome { get; }
        internal string Phase { get; }
        internal string ReasonCode { get; }
        internal string[] MutatedScopes { get; }
        internal string CleanupState { get; }
        internal string NextAction { get; }
        internal int ExitCode { get; }
        internal string Detail { get; }

        internal AICodedbMaterializerCommandStatus(
            bool present,
            bool isValid,
            string action,
            string outcome,
            string phase,
            string reasonCode,
            string[] mutatedScopes,
            string cleanupState,
            string nextAction,
            int exitCode,
            string detail)
        {
            Present = present;
            IsValid = isValid;
            Action = action ?? string.Empty;
            Outcome = outcome ?? string.Empty;
            Phase = phase ?? string.Empty;
            ReasonCode = reasonCode ?? string.Empty;
            MutatedScopes = mutatedScopes ?? Array.Empty<string>();
            CleanupState = cleanupState ?? string.Empty;
            NextAction = nextAction ?? string.Empty;
            ExitCode = exitCode;
            Detail = detail ?? string.Empty;
        }
    }

    internal enum AICodedbHistoricalNonSuccess
    {
        None,
        InstallPendingEffects,
        UpgradeRefusedWithoutEffects
    }

    internal static class AICodedbMaterializerCommandSemantics
    {
        // Classification does not release admission or clear another operation's effects.
        // Keep strict decoding separate from these bounded, action-specific meanings.
        internal static AICodedbHistoricalNonSuccess ClassifyHistoricalNonSuccess(AICodedbCommandResult result)
        {
            if (result == null || !result.HasAuthoritativeTerminalEvidence || result.ExitCode == 0
                || result.TimedOut || result.OutputOverflow || result.OutputDrainIncomplete)
                return AICodedbHistoricalNonSuccess.None;
            var command = AICodedbMaterializerCommandStatusParser.Parse(result.StandardOutput);
            if (!command.Present || !command.IsValid || command.ExitCode != result.ExitCode
                || (command.Outcome != "BLOCKED" && command.Outcome != "FAILED"))
                return AICodedbHistoricalNonSuccess.None;
            if (command.Action == "INSTALL" && command.Phase == "CANDIDATE"
                && command.CleanupState == "PENDING" && command.MutatedScopes.Length == 2
                && Array.IndexOf(command.MutatedScopes, "host_runtime") >= 0
                && Array.IndexOf(command.MutatedScopes, "instance_candidate") >= 0)
                return AICodedbHistoricalNonSuccess.InstallPendingEffects;
            if (command.Action == "UPGRADE" && command.Phase == "PREFLIGHT"
                && command.CleanupState == "COMPLETE" && command.MutatedScopes.Length == 0)
                return AICodedbHistoricalNonSuccess.UpgradeRefusedWithoutEffects;
            return AICodedbHistoricalNonSuccess.None;
        }
    }

    internal static class AICodedbMaterializerCommandStatusParser
    {
        private const string Prefix = "[COMMAND_RESULT]";
        private const string ManagedBy = "com.rice.ai-codedb";
        private static readonly Regex IdentifierPattern =
            new Regex("^[A-Z][A-Z0-9_]{0,63}$", RegexOptions.CultureInvariant);
        private static readonly Regex ScopePattern =
            new Regex("^[a-z][a-z0-9_]{0,63}$", RegexOptions.CultureInvariant);
        private static readonly HashSet<string> Actions = new HashSet<string>(StringComparer.Ordinal)
        {
            "UPGRADE", "REDEPLOY", "SYNC", "REMOVE", "REMOVEINTEGRATION", "REPAIR", "UNINSTALL", "INSTALL", "REINSTALL"
        };
        private static readonly HashSet<string> Properties = new HashSet<string>(StringComparer.Ordinal)
        {
            "schema_version", "managed_by", "action", "outcome", "phase", "reason_code",
            "mutated_scopes", "cleanup_state", "next_action", "exit_code", "detail"
        };

        internal static AICodedbMaterializerCommandStatus Parse(string output)
        {
            string json = null;
            var count = 0;
            foreach (var line in SplitLines(output))
            {
                var trimmed = line.Trim();
                if (!trimmed.StartsWith(Prefix, StringComparison.Ordinal))
                    continue;
                count++;
                json = trimmed.Substring(Prefix.Length).Trim();
            }
            if (count == 0)
                return default(AICodedbMaterializerCommandStatus);
            if (count != 1 || string.IsNullOrWhiteSpace(json))
                return Invalid("Materializer output must contain exactly one non-empty versioned command result.");

            try
            {
                var value = AICodedbStrictJson.ParseObject(json, "Materializer command result");
                if (value.Count != Properties.Count)
                    throw new InvalidOperationException("Materializer command result properties do not match schema 1.");
                foreach (var name in value.Keys)
                {
                    if (!Properties.Contains(name))
                        throw new InvalidOperationException("Materializer command result contains an unsupported property: " + name + ".");
                }

                var action = AICodedbStrictJson.GetRequiredString(value, "action", "Materializer command result");
                var outcome = AICodedbStrictJson.GetRequiredString(value, "outcome", "Materializer command result");
                var phase = AICodedbStrictJson.GetRequiredString(value, "phase", "Materializer command result");
                var reasonCode = AICodedbStrictJson.GetRequiredString(value, "reason_code", "Materializer command result");
                var scopes = AICodedbStrictJson.GetRequiredStringArray(value, "mutated_scopes", "Materializer command result");
                var cleanupState = AICodedbStrictJson.GetRequiredString(value, "cleanup_state", "Materializer command result");
                var nextAction = AICodedbStrictJson.GetRequiredString(value, "next_action", "Materializer command result");
                var detail = AICodedbStrictJson.GetRequiredString(value, "detail", "Materializer command result");
                var exitCode = AICodedbStrictJson.GetRequiredInt32(value, "exit_code", "Materializer command result");
                if (AICodedbStrictJson.GetRequiredInt32(value, "schema_version", "Materializer command result") != 1
                    || !string.Equals(AICodedbStrictJson.GetRequiredString(value, "managed_by", "Materializer command result"), ManagedBy, StringComparison.Ordinal)
                    || !Actions.Contains(action)
                    || !IdentifierPattern.IsMatch(outcome)
                    || !IdentifierPattern.IsMatch(phase)
                    || !IdentifierPattern.IsMatch(reasonCode)
                    || (!string.Equals(cleanupState, "COMPLETE", StringComparison.Ordinal)
                        && !string.Equals(cleanupState, "PENDING", StringComparison.Ordinal))
                    || string.IsNullOrWhiteSpace(nextAction))
                {
                    throw new InvalidOperationException("Materializer command result identity or values are invalid.");
                }
                var uniqueScopes = new HashSet<string>(StringComparer.Ordinal);
                foreach (var scope in scopes)
                {
                    if (!ScopePattern.IsMatch(scope) || !uniqueScopes.Add(scope))
                        throw new InvalidOperationException("Materializer command result contains an invalid or duplicate mutation scope.");
                }

                return new AICodedbMaterializerCommandStatus(
                    true,
                    true,
                    action,
                    outcome,
                    phase,
                    reasonCode,
                    scopes,
                    cleanupState,
                    nextAction,
                    exitCode,
                    detail);
            }
            catch (Exception exception)
            {
                return Invalid(exception.Message);
            }
        }

        private static AICodedbMaterializerCommandStatus Invalid(string detail)
        {
            return new AICodedbMaterializerCommandStatus(
                true,
                false,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                Array.Empty<string>(),
                string.Empty,
                string.Empty,
                0,
                detail);
        }

        private static string[] SplitLines(string text)
        {
            return (text ?? string.Empty).Split(new[] { "\r\n", "\n" }, StringSplitOptions.None);
        }
    }

    // A transient backend observation, never command outcome or mutation permission.
    internal sealed class AICodedbRetainedEffectsObservation
    {
        internal bool Safe { get; }
        internal string Detail { get; }
        internal HashSet<string> InstanceIds { get; }
        internal bool InstallEligible { get; }
        internal string OperationDetail { get; }
        internal AICodedbEditorExecutionContext Context { get; }

        private AICodedbRetainedEffectsObservation(bool safe, string detail,
            HashSet<string> instanceIds, AICodedbEditorExecutionContext context,
            bool installEligible, string operationDetail)
        {
            Safe = safe; Detail = detail; InstanceIds = instanceIds; Context = context;
            InstallEligible = installEligible; OperationDetail = operationDetail;
        }

        internal static AICodedbRetainedEffectsObservation Parse(
            AICodedbCommandResult result, AICodedbEditorExecutionContext context)
        {
            const string prefix = "[RETAINED_EFFECTS]";
            if (result == null || !result.Succeeded || result.OutputDrainIncomplete) return null;
            string json = null;
            foreach (var raw in (result.StandardOutput ?? string.Empty).Split('\n'))
            {
                var line = raw.Trim();
                if (!line.StartsWith(prefix, StringComparison.Ordinal)) continue;
                if (json != null || line.Length > 16384) return null;
                json = line.Substring(prefix.Length).Trim();
            }
            if (json == null) return null;
            try
            {
                const string label = "retained effects observation";
                var record = AICodedbStrictJson.ParseObject(json, label);
                if (record.Count != 7) return null;
                var state = AICodedbStrictJson.GetRequiredString(record, "state", label);
                if (state != "SAFE" && state != "BLOCKED") return null;
                var observed = new AICodedbEditorExecutionContext(context.Platform,
                    AICodedbStrictJson.GetRequiredString(record, "project_root", label),
                    AICodedbStrictJson.GetRequiredString(record, "package_root", label), context.ProjectDisplayName);
                if (!string.Equals(observed.ProjectRoot, context.ProjectRoot, StringComparison.OrdinalIgnoreCase)
                    || !string.Equals(observed.PackageRoot, context.PackageRoot, StringComparison.OrdinalIgnoreCase))
                    return null;
                var ids = new HashSet<string>(StringComparer.Ordinal);
                foreach (var id in AICodedbStrictJson.GetRequiredStringArray(record, "instance_ids", label))
                    if (!Regex.IsMatch(id, "\\A[0-9a-f]{32}\\z") || !ids.Add(id) || ids.Count > 256) return null;
                if (state == "BLOCKED" && ids.Count != 0) return null;
                var installEligible = AICodedbStrictJson.GetRequiredBoolean(record, "install_eligible", label);
                if (state == "BLOCKED" && installEligible) return null;
                return new AICodedbRetainedEffectsObservation(state == "SAFE",
                    AICodedbStrictJson.GetRequiredString(record, "detail", label), ids, context,
                    installEligible, AICodedbStrictJson.GetRequiredString(record, "operation_detail", label));
            }
            catch (Exception) { return null; }
        }
    }

    internal readonly struct AICodedbProductStatus
    {
        internal AICodedbIntegrationObservation Observation { get; }
        internal AICodedbProductState State { get; }
        internal AICodedbProductLayerState Prerequisite { get; }
        internal AICodedbProductLayerState Installed { get; }
        internal AICodedbProductLayerState Configured { get; }
        internal AICodedbProductLayerState McpAvailable { get; }
        internal AICodedbMaterializerCommandStatus Command { get; }
        internal string Detail { get; }
        internal string DiagnosticDetail { get; }
        internal AICodedbProductAttentionReason AttentionReason { get; }
        internal bool RemovalPreflightPassed { get; }
        internal AICodedbCleanupSchedulingDisposition CleanupSchedulingDisposition { get; }
        internal bool IsReady => State == AICodedbProductState.Ready;
        internal bool RequiresReinstall =>
            State == AICodedbProductState.NeedsAttention
            && (AttentionReason == AICodedbProductAttentionReason.ControlContractReinstallRequired
                || AttentionReason == AICodedbProductAttentionReason.InstanceIdentityReinstallRequired);

        internal AICodedbProductStatus(
            AICodedbProductState state,
            AICodedbProductLayerState installed,
            AICodedbProductLayerState configured,
            AICodedbProductLayerState mcpAvailable,
            string detail,
            AICodedbMaterializerCommandStatus command = default(AICodedbMaterializerCommandStatus),
            AICodedbProductAttentionReason attentionReason = AICodedbProductAttentionReason.None,
            string diagnosticDetail = "",
            bool removalPreflightPassed = false,
            AICodedbCleanupSchedulingDisposition cleanupSchedulingDisposition = AICodedbCleanupSchedulingDisposition.Unknown,
            AICodedbIntegrationObservation observation = null)
            : this(
                state,
                AICodedbProductLayerState.Unknown,
                installed,
                configured,
                mcpAvailable,
                detail,
                command,
                attentionReason,
                diagnosticDetail,
                removalPreflightPassed,
                cleanupSchedulingDisposition, observation)
        {
        }

        internal AICodedbProductStatus(
            AICodedbProductState state,
            AICodedbProductLayerState prerequisite,
            AICodedbProductLayerState installed,
            AICodedbProductLayerState configured,
            AICodedbProductLayerState mcpAvailable,
            string detail,
            AICodedbMaterializerCommandStatus command = default(AICodedbMaterializerCommandStatus),
            AICodedbProductAttentionReason attentionReason = AICodedbProductAttentionReason.None,
            string diagnosticDetail = "",
            bool removalPreflightPassed = false,
            AICodedbCleanupSchedulingDisposition cleanupSchedulingDisposition = AICodedbCleanupSchedulingDisposition.Unknown,
            AICodedbIntegrationObservation observation = null)
        {
            Observation = observation;
            State = state;
            Prerequisite = prerequisite;
            Installed = installed;
            Configured = configured;
            McpAvailable = mcpAvailable;
            Command = command;
            Detail = detail ?? string.Empty;
            DiagnosticDetail = diagnosticDetail ?? string.Empty;
            AttentionReason = attentionReason;
            RemovalPreflightPassed = removalPreflightPassed;
            CleanupSchedulingDisposition = cleanupSchedulingDisposition;
        }
    }

    internal static class AICodedbProductStatusBuilder
    {
        private const string PrerequisitePrefix = "[PRODUCT_LAYER PREREQUISITE]";
        private const string InstalledPrefix = "[PRODUCT_LAYER INSTALLED]";
        private const string ConfiguredPrefix = "[PRODUCT_LAYER CONFIGURED]";
        private const string McpAvailablePrefix = "[PRODUCT_LAYER MCP_AVAILABLE]";
        private const string ProductStatePrefix = "[PRODUCT_STATE]";
        private const string CleanupSchedulingPrefix = "[CLEANUP_SCHEDULING]";

        internal static AICodedbProductStatus Build(
            AICodedbProjectIntegrationStatus integrationStatus,
            AICodedbCommandResult result)
        {
            if (integrationStatus.IsNotIntegrated)
                return new AICodedbProductStatus(AICodedbProductState.NotIntegrated,
                    AICodedbProductLayerState.Unknown, AICodedbProductLayerState.Unknown,
                    AICodedbProductLayerState.Unknown, integrationStatus.Detail);
            if (integrationStatus.IsUninstalled)
            {
                return new AICodedbProductStatus(
                    AICodedbProductState.Uninstalled,
                    AICodedbProductLayerState.Unknown,
                    AICodedbProductLayerState.Unknown,
                    AICodedbProductLayerState.Unknown,
                    integrationStatus.Detail);
            }
            if (!integrationStatus.IsValid)
            {
                return new AICodedbProductStatus(
                    AICodedbProductState.NeedsAttention,
                    AICodedbProductLayerState.Blocked,
                    AICodedbProductLayerState.Blocked,
                    AICodedbProductLayerState.Blocked,
                    integrationStatus.Detail);
            }
            if (result == null)
                return Starting("CodeDB is checking the project integration in the background.");

            var output = result.StandardOutput ?? string.Empty;
            var command = AICodedbMaterializerCommandStatusParser.Parse(output);
            if (command.Present && (!command.IsValid || command.ExitCode != result.ExitCode))
            {
                var commandDetail = command.IsValid
                    ? "Materializer command result exit code does not match the process exit code."
                    : command.Detail;
                return new AICodedbProductStatus(
                    AICodedbProductState.NeedsAttention,
                    AICodedbProductLayerState.Blocked,
                    AICodedbProductLayerState.Blocked,
                    AICodedbProductLayerState.Blocked,
                    AICodedbProductLayerState.Blocked,
                    commandDetail,
                    command);
            }
            var prerequisite = ParseLayer(output, PrerequisitePrefix);
            var installed = ParseLayer(output, InstalledPrefix);
            var configured = ParseLayer(output, ConfiguredPrefix);
            var mcpAvailable = ParseLayer(output, McpAvailablePrefix);
            var declaredState = ReadMarkerValue(output, ProductStatePrefix);
            string cleanupSchedulingDetail;
            var cleanupSchedulingDisposition = ParseCleanupSchedulingDisposition(
                output, out cleanupSchedulingDetail);
            if (prerequisite == AICodedbProductLayerState.Missing
                || string.Equals(declaredState, "MISSING_PREREQUISITE", StringComparison.Ordinal))
            {
                var prerequisiteDetail = FirstMarkedDetail(output);
                if (string.IsNullOrWhiteSpace(prerequisiteDetail))
                    prerequisiteDetail = FirstNonEmptyLine(result.StandardError);
                return new AICodedbProductStatus(
                    AICodedbProductState.MissingPrerequisite,
                    AICodedbProductLayerState.Missing,
                    installed,
                    configured,
                    mcpAvailable,
                    prerequisiteDetail,
                    command);
            }

            var allCurrent = prerequisite == AICodedbProductLayerState.Current
                             && installed == AICodedbProductLayerState.Current
                             && configured == AICodedbProductLayerState.Current
                             && mcpAvailable == AICodedbProductLayerState.Current;

            if (result.Succeeded
                && allCurrent
                && string.Equals(declaredState, "READY", StringComparison.Ordinal))
            {
                return new AICodedbProductStatus(
                    AICodedbProductState.Ready,
                    prerequisite,
                    installed,
                    configured,
                    mcpAvailable,
                    "The Package-owned Host, project registration, and MCP handshake are current.",
                    command,
                    AICodedbProductAttentionReason.None,
                    cleanupSchedulingDetail,
                    false,
                    cleanupSchedulingDisposition);
            }

            var blocked = prerequisite == AICodedbProductLayerState.Blocked
                          || prerequisite == AICodedbProductLayerState.Unavailable
                          || installed == AICodedbProductLayerState.Blocked
                          || configured == AICodedbProductLayerState.Blocked
                          || mcpAvailable == AICodedbProductLayerState.Blocked
                          || mcpAvailable == AICodedbProductLayerState.Unavailable;
            if (!result.Succeeded
                || result.TimedOut
                || blocked
                || string.Equals(declaredState, "NEEDS_ATTENTION", StringComparison.Ordinal))
            {
                var detail = FirstNonEmptyLine(result.StandardError);
                if (string.IsNullOrWhiteSpace(detail))
                    detail = FirstMarkedDetail(output);
                if (string.IsNullOrWhiteSpace(detail))
                    detail = result.GetSummary();
                if (command.Present && command.IsValid && !string.IsNullOrWhiteSpace(command.NextAction))
                    detail = detail + " Next: " + command.NextAction;
                return new AICodedbProductStatus(
                    AICodedbProductState.NeedsAttention,
                    prerequisite,
                    installed,
                    configured,
                    mcpAvailable,
                    detail,
                    command);
            }

            return new AICodedbProductStatus(
                AICodedbProductState.Starting,
                prerequisite,
                installed,
                configured,
                mcpAvailable,
                "CodeDB is converging the Package-owned Host, registration, and MCP handshake.",
                command);
        }

        private static AICodedbProductStatus Starting(string detail)
        {
            return new AICodedbProductStatus(
                AICodedbProductState.Starting,
                AICodedbProductLayerState.Pending,
                AICodedbProductLayerState.Pending,
                AICodedbProductLayerState.Pending,
                AICodedbProductLayerState.Pending,
                detail);
        }

        private static AICodedbProductLayerState ParseLayer(string output, string prefix)
        {
            var value = ReadMarkerValue(output, prefix);
            if (value.StartsWith("CURRENT", StringComparison.Ordinal))
                return AICodedbProductLayerState.Current;
            if (value.StartsWith("MISSING", StringComparison.Ordinal))
                return AICodedbProductLayerState.Missing;
            if (value.StartsWith("PENDING", StringComparison.Ordinal))
                return AICodedbProductLayerState.Pending;
            if (value.StartsWith("BLOCKED", StringComparison.Ordinal))
                return AICodedbProductLayerState.Blocked;
            if (value.StartsWith("UNAVAILABLE", StringComparison.Ordinal))
                return AICodedbProductLayerState.Unavailable;
            return AICodedbProductLayerState.Unknown;
        }

        private static AICodedbCleanupSchedulingDisposition ParseCleanupSchedulingDisposition(
            string output,
            out string detail)
        {
            detail = string.Empty;
            var value = ReadMarkerValue(output, CleanupSchedulingPrefix);
            if (value.StartsWith("{", StringComparison.Ordinal))
            {
                try
                {
                    var document = AICodedbStrictJson.ParseObject(value, "Cleanup scheduling observation");
                    value = AICodedbStrictJson.GetRequiredString(
                        document, "disposition", "Cleanup scheduling observation");
                    if (document.ContainsKey("detail"))
                        detail = AICodedbStrictJson.GetRequiredString(
                            document, "detail", "Cleanup scheduling observation");
                }
                catch (Exception)
                {
                    return AICodedbCleanupSchedulingDisposition.Unresolved;
                }
            }
            AICodedbCleanupSchedulingDisposition disposition;
            return Enum.TryParse(value, false, out disposition)
                && disposition != AICodedbCleanupSchedulingDisposition.Unknown
                ? disposition
                : AICodedbCleanupSchedulingDisposition.Unknown;
        }

        private static string ReadMarkerValue(string output, string prefix)
        {
            var value = string.Empty;
            foreach (var line in SplitLines(output))
            {
                var trimmed = line.Trim();
                if (trimmed.StartsWith(prefix, StringComparison.Ordinal))
                    value = trimmed.Substring(prefix.Length).Trim();
            }
            return value;
        }

        private static string FirstMarkedDetail(string output)
        {
            // Product-layer markers describe state, not the user-facing
            // reason. Prefer the explicit prerequisite/detail lines and only
            // fall back to a layer marker when an older producer omitted them.
            foreach (var line in SplitLines(output))
            {
                var trimmed = line.Trim();
                if (trimmed.StartsWith("[PREREQUISITE]", StringComparison.Ordinal)
                    || trimmed.StartsWith("[DETAIL]", StringComparison.Ordinal))
                {
                    return trimmed;
                }
            }
            foreach (var line in SplitLines(output))
            {
                var trimmed = line.Trim();
                if (trimmed.StartsWith(PrerequisitePrefix, StringComparison.Ordinal)
                    || trimmed.StartsWith(InstalledPrefix, StringComparison.Ordinal)
                    || trimmed.StartsWith(ConfiguredPrefix, StringComparison.Ordinal)
                    || trimmed.StartsWith(McpAvailablePrefix, StringComparison.Ordinal))
                {
                    return trimmed;
                }
            }
            return string.Empty;
        }

        private static string FirstNonEmptyLine(string text)
        {
            foreach (var line in SplitLines(text))
            {
                var trimmed = line.Trim();
                if (!string.IsNullOrWhiteSpace(trimmed))
                    return trimmed;
            }
            return string.Empty;
        }

        private static string[] SplitLines(string text)
        {
            return (text ?? string.Empty).Split(new[] { "\r\n", "\n" }, StringSplitOptions.None);
        }
    }

    internal enum AICodedbHostPayloadState
    {
        Unknown,
        SetupRequired,
        Current,
        Draining,
        UpgradeReady,
        RedeployRequired,
        UpdateRequired,
        Conflict,
        Blocked
    }

    internal readonly struct AICodedbHostPayloadStatus
    {
        internal AICodedbHostPayloadState State { get; }
        internal AICodedbStatusState DisplayState { get; }
        internal string Summary { get; }
        internal string Detail { get; }
        internal string[] ActiveOwners { get; }
        internal int LegacyMcpSessionCount { get; }
        internal int ActiveMcpSessionCount => AICodedbHostPayloadStatusBuilder.CountActiveMcpSessions(ActiveOwners);
        internal int LegacyWatcherCount => AICodedbHostPayloadStatusBuilder.CountLegacyWatchers(ActiveOwners);
        internal bool HasOnlyLegacyWatcherOwners => ActiveOwners.Length > 0 && LegacyWatcherCount == ActiveOwners.Length;
        internal bool IsCurrent => State == AICodedbHostPayloadState.Current || State == AICodedbHostPayloadState.Draining;
        internal bool IsDraining => State == AICodedbHostPayloadState.Draining;
        internal bool CanUpgradeAutomatically => State == AICodedbHostPayloadState.UpgradeReady;
        internal bool CanRedeploy { get; }

        internal AICodedbHostPayloadStatus(
            AICodedbHostPayloadState state,
            AICodedbStatusState displayState,
            string summary,
            string detail,
            string[] activeOwners = null,
            int legacyMcpSessionCount = 0,
            bool canRedeploy = false)
        {
            State = state;
            DisplayState = displayState;
            Summary = summary ?? string.Empty;
            Detail = detail ?? string.Empty;
            ActiveOwners = activeOwners ?? Array.Empty<string>();
            LegacyMcpSessionCount = Math.Max(0, legacyMcpSessionCount);
            CanRedeploy = canRedeploy;
        }

        internal AICodedbStatusItem ToStatusItem()
        {
            switch (DisplayState)
            {
                case AICodedbStatusState.Ok:
                    return AICodedbStatusItem.Ok("Host payload", Summary, Detail);
                case AICodedbStatusState.Warning:
                    return AICodedbStatusItem.Warning("Host payload", Summary, Detail);
                default:
                    return AICodedbStatusItem.Error("Host payload", Summary, Detail);
            }
        }
    }

    internal static class AICodedbHostPayloadStatusBuilder
    {
        private static readonly Regex GenerationOwnerPattern = new Regex(
            @"^\[ACTIVE\]\s+generation\s+([A-Za-z0-9._-]{1,64})\s+(mcp|watcher)\s+PID\s+[0-9]+\s*$",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        private static readonly Regex LegacyOwnerPattern = new Regex(
            @"^\[ACTIVE\]\s+(mcp|watcher)\s+PID\s+[0-9]+\s*$",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        internal static AICodedbHostPayloadStatus Build(
            bool markerExists,
            AICodedbCommandResult result,
            string currentGenerationId = "")
        {
            if (result == null)
                return Unknown("Materializer status has not been checked.");

            var output = result.StandardOutput ?? string.Empty;
            var error = result.StandardError ?? string.Empty;
            var combined = output + "\n" + error;
            var activeOwners = MatchingLines(combined, "[ACTIVE]");
            var legacyMcpSessionCount = CountLegacyMcpSessions(activeOwners);
            var canRedeploy = Contains(output, "[REDEPLOY_READY]");

            if (Contains(combined, "[CONFLICT]") || Contains(combined, "Host payload has conflicts"))
            {
                return new AICodedbHostPayloadStatus(
                    AICodedbHostPayloadState.Conflict,
                    AICodedbStatusState.Error,
                    "CONFLICT",
                    FirstMatchingLine(combined, "[CONFLICT]", "Host payload has conflicts"));
            }

            if (result.TimedOut)
                return Unknown("Materializer DryRun timed out.");

            if (!result.Succeeded)
            {
                var detail = FirstNonEmptyLine(error);
                return Unknown(string.IsNullOrWhiteSpace(detail) ? result.GetSummary() : detail);
            }

            // The immutable-instance engine reports layered readiness instead
            // of the historical "[OK] Host payload" marker. Treat only the
            // complete READY tuple as a current Host result; wrapper startup
            // or a partial layer must remain non-current.
            if (Contains(output, "[PRODUCT_STATE] READY")
                && Contains(output, "[PRODUCT_LAYER INSTALLED] CURRENT")
                && Contains(output, "[PRODUCT_LAYER CONFIGURED] CURRENT")
                && Contains(output, "[PRODUCT_LAYER MCP_AVAILABLE] CURRENT"))
            {
                return new AICodedbHostPayloadStatus(
                    AICodedbHostPayloadState.Current,
                    AICodedbStatusState.Ok,
                    "CURRENT",
                    "The selected immutable CodeDB instance passed its readiness handshake.",
                    activeOwners,
                    legacyMcpSessionCount);
            }

            if (Contains(output, "[OK] Host payload is current.")
                || Contains(output, "[OK] Host payload marker and managed files are current."))
            {
                var draining = HasDrainingOwners(activeOwners, currentGenerationId);
                return new AICodedbHostPayloadStatus(
                    draining ? AICodedbHostPayloadState.Draining : AICodedbHostPayloadState.Current,
                    AICodedbStatusState.Ok,
                    draining ? "CURRENT / DRAINING" : "CURRENT",
                    draining
                        ? "The current generation is ready while legacy or previous-generation sessions finish naturally; no action is required."
                        : AICodedbProjectSettings.HostPayloadMarkerRelativePath,
                    activeOwners,
                    legacyMcpSessionCount);
            }

            if (Contains(output, "[UPGRADE_READY]"))
            {
                return new AICodedbHostPayloadStatus(
                    AICodedbHostPayloadState.UpgradeReady,
                    AICodedbStatusState.Warning,
                    "UPGRADE_READY",
                    FirstMatchingLine(output, "[UPGRADE_READY]"),
                    activeOwners,
                    legacyMcpSessionCount);
            }

            if (Contains(output, "[BLOCKED]"))
            {
                return new AICodedbHostPayloadStatus(
                    AICodedbHostPayloadState.Blocked,
                    AICodedbStatusState.Error,
                    markerExists ? "UPDATE_REQUIRED / BLOCKED" : "SETUP_REQUIRED / BLOCKED",
                    activeOwners.Length > 0
                        ? string.Join("\n", activeOwners)
                        : FirstMatchingLine(output, "[BLOCKED]"),
                    activeOwners,
                    legacyMcpSessionCount,
                    canRedeploy);
            }

            if (canRedeploy)
            {
                return new AICodedbHostPayloadStatus(
                    AICodedbHostPayloadState.RedeployRequired,
                    AICodedbStatusState.Warning,
                    "REDEPLOY_REQUIRED",
                    FirstMatchingLine(output, "[REDEPLOY_READY]"),
                    activeOwners,
                    legacyMcpSessionCount,
                    true);
            }

            if (Contains(output, "[PRODUCT_STATE] MISSING_PREREQUISITE"))
            {
                return new AICodedbHostPayloadStatus(
                    AICodedbHostPayloadState.SetupRequired,
                    AICodedbStatusState.Warning,
                    "MISSING_PREREQUISITE",
                    FirstMatchingLine(output, "[PREREQUISITE]", "[DETAIL]", "[PRODUCT_STATE] MISSING_PREREQUISITE"),
                    activeOwners,
                    legacyMcpSessionCount,
                    canRedeploy);
            }

            // The immutable-instance status path reports a structured product
            // state even when a coordinator is temporarily unavailable. Keep
            // that state and its diagnostic visible instead of falling through
            // to the misleading "unrecognized result" status.
            if (Contains(output, "[PRODUCT_STATE] NEEDS_ATTENTION"))
            {
                return new AICodedbHostPayloadStatus(
                    AICodedbHostPayloadState.Blocked,
                    AICodedbStatusState.Error,
                    "NEEDS_ATTENTION",
                    FirstMatchingLine(output, "[DETAIL]", "[PRODUCT_STATE] NEEDS_ATTENTION"),
                    activeOwners,
                    legacyMcpSessionCount,
                    canRedeploy);
            }

            if (Contains(output, "[PRODUCT_STATE] STARTING"))
            {
                return new AICodedbHostPayloadStatus(
                    AICodedbHostPayloadState.Unknown,
                    AICodedbStatusState.Warning,
                    "STARTING",
                    FirstMatchingLine(output, "[DETAIL]", "[PRODUCT_STATE] STARTING"),
                    activeOwners,
                    legacyMcpSessionCount,
                    canRedeploy);
            }

            if (Contains(output, "[STALE] Host payload can be synchronized"))
            {
                return new AICodedbHostPayloadStatus(
                    markerExists ? AICodedbHostPayloadState.UpdateRequired : AICodedbHostPayloadState.SetupRequired,
                    AICodedbStatusState.Warning,
                    markerExists ? "UPDATE_REQUIRED" : "SETUP_REQUIRED",
                    LastMarkedLine(output),
                    activeOwners,
                    legacyMcpSessionCount);
            }

            return Unknown("Materializer DryRun returned an unrecognized result.");
        }

        private static AICodedbHostPayloadStatus Unknown(string detail)
        {
            return new AICodedbHostPayloadStatus(
                AICodedbHostPayloadState.Unknown,
                AICodedbStatusState.Error,
                "Check Failed",
                detail);
        }

        private static string FirstMatchingLine(string text, params string[] values)
        {
            foreach (var value in values)
            {
                foreach (var line in SplitLines(text))
                {
                    if (Contains(line, value))
                        return line.Trim();
                }
            }

            return FirstNonEmptyLine(text);
        }

        private static string[] MatchingLines(string text, string value)
        {
            var matches = new List<string>();
            foreach (var line in SplitLines(text))
            {
                var trimmed = line.Trim();
                if (trimmed.StartsWith(value, StringComparison.OrdinalIgnoreCase))
                    matches.Add(trimmed);
            }
            return matches.ToArray();
        }

        private static bool HasDrainingOwners(string[] activeOwners, string currentGenerationId)
        {
            foreach (var owner in activeOwners)
            {
                var generationMatch = GenerationOwnerPattern.Match(owner);
                if (generationMatch.Success)
                {
                    if (!string.Equals(generationMatch.Groups[1].Value, currentGenerationId, StringComparison.Ordinal))
                        return true;
                    continue;
                }

                // Legacy host-use leases do not carry a generation. Unknown owner syntax
                // also fails closed so a changed materializer contract remains visible.
                return true;
            }
            return false;
        }

        private static int CountLegacyMcpSessions(string[] activeOwners)
        {
            return CountOwners(activeOwners, "mcp", true);
        }

        internal static int CountActiveMcpSessions(string[] activeOwners)
        {
            return CountOwners(activeOwners, "mcp", false);
        }

        internal static int CountLegacyWatchers(string[] activeOwners)
        {
            return CountOwners(activeOwners, "watcher", true);
        }

        private static int CountOwners(string[] activeOwners, string expectedKind, bool legacyOnly)
        {
            var count = 0;
            foreach (var owner in activeOwners ?? Array.Empty<string>())
            {
                var legacyMatch = LegacyOwnerPattern.Match(owner ?? string.Empty);
                if (legacyMatch.Success)
                {
                    if (string.Equals(legacyMatch.Groups[1].Value, expectedKind, StringComparison.OrdinalIgnoreCase))
                        count++;
                    continue;
                }

                if (legacyOnly)
                    continue;

                var generationMatch = GenerationOwnerPattern.Match(owner ?? string.Empty);
                if (generationMatch.Success
                    && string.Equals(generationMatch.Groups[2].Value, expectedKind, StringComparison.OrdinalIgnoreCase))
                    count++;
            }
            return count;
        }

        private static string LastMarkedLine(string text)
        {
            var match = string.Empty;
            foreach (var line in SplitLines(text))
            {
                var trimmed = line.Trim();
                if (trimmed.StartsWith("[OK]", StringComparison.OrdinalIgnoreCase)
                    || trimmed.StartsWith("[STALE]", StringComparison.OrdinalIgnoreCase)
                    || trimmed.StartsWith("[CONFLICT]", StringComparison.OrdinalIgnoreCase))
                    match = trimmed;
            }

            return match;
        }

        private static string FirstNonEmptyLine(string text)
        {
            foreach (var line in SplitLines(text))
            {
                var trimmed = line.Trim();
                if (!string.IsNullOrWhiteSpace(trimmed))
                    return trimmed;
            }

            return string.Empty;
        }

        private static string[] SplitLines(string text)
        {
            return (text ?? string.Empty).Split(new[] { "\r\n", "\n" }, StringSplitOptions.None);
        }

        private static bool Contains(string text, string value)
        {
            return !string.IsNullOrWhiteSpace(text)
                   && text.IndexOf(value, StringComparison.OrdinalIgnoreCase) >= 0;
        }
    }

    internal enum AICodedbHostUpgradePhase
    {
        Unavailable,
        Installing,
        Switching,
        Rollback,
        Current,
        CheckFailed,
        Historical,
        Invalid
    }

    internal readonly struct AICodedbHostUpgradeStatus
    {
        internal AICodedbHostUpgradePhase Phase { get; }
        internal AICodedbStatusState DisplayState { get; }
        internal string GenerationId { get; }
        internal AICodedbProjectCleanupState CleanupState { get; }
        internal string Summary { get; }
        internal string Detail { get; }

        internal AICodedbHostUpgradeStatus(
            AICodedbHostUpgradePhase phase,
            AICodedbStatusState displayState,
            string generationId,
            string summary,
            string detail,
            AICodedbProjectCleanupState cleanupState = AICodedbProjectCleanupState.Complete)
        {
            Phase = phase;
            DisplayState = displayState;
            GenerationId = generationId ?? string.Empty;
            CleanupState = cleanupState;
            Summary = summary ?? string.Empty;
            Detail = detail ?? string.Empty;
        }

        internal AICodedbStatusItem ToStatusItem(bool hostPayloadMarkerExists)
        {
            if (Phase == AICodedbHostUpgradePhase.Historical)
                return AICodedbStatusItem.Inactive("Host upgrade", Summary, Detail);
            if (!hostPayloadMarkerExists
                && Phase != AICodedbHostUpgradePhase.Unavailable
                && Phase != AICodedbHostUpgradePhase.Invalid)
            {
                return AICodedbStatusItem.Inactive(
                    "Host upgrade",
                    "Historical " + Summary,
                    "No installed host payload marker exists. " + Detail);
            }
            switch (DisplayState)
            {
                case AICodedbStatusState.Ok:
                    return AICodedbStatusItem.Ok("Host upgrade", Summary, Detail);
                case AICodedbStatusState.Inactive:
                    return AICodedbStatusItem.Inactive("Host upgrade", Summary, Detail);
                case AICodedbStatusState.Warning:
                    return AICodedbStatusItem.Warning("Host upgrade", Summary, Detail);
                default:
                    return AICodedbStatusItem.Error("Host upgrade", Summary, Detail);
            }
        }
    }

    internal static class AICodedbHostUpgradeStatusStore
    {
        private const string ManagedBy = "com.rice.ai-codedb";

        internal static AICodedbHostUpgradeStatus Read(string projectRoot)
        {
            return Read(projectRoot, string.Empty);
        }

        internal static AICodedbHostUpgradeStatus Read(string projectRoot, string expectedGenerationId)
        {
            try
            {
                var normalizedRoot = AICodedbPaths.NormalizePath(projectRoot).TrimEnd('/');
                var path = AICodedbPaths.NormalizePath(Path.Combine(
                    normalizedRoot,
                    AICodedbProjectSettings.HostPayloadUpgradeStateRelativePath));
                AssertSafeStatePath(normalizedRoot, path);
                if (!File.Exists(path))
                {
                    return new AICodedbHostUpgradeStatus(
                        AICodedbHostUpgradePhase.Unavailable,
                        AICodedbStatusState.Inactive,
                        string.Empty,
                        "No recorded upgrade",
                        AICodedbProjectSettings.HostPayloadUpgradeStateRelativePath);
                }

                var value = AICodedbStrictJson.ReadObject(path, 64 * 1024, "Host upgrade state");
                return ParseDocument(value, normalizedRoot, path, expectedGenerationId);
            }
            catch (Exception exception)
            {
                return Invalid(exception.Message);
            }
        }

        internal static AICodedbHostUpgradeStatus Parse(
            string json,
            string projectRoot,
            string detailPath)
        {
            return Parse(json, projectRoot, detailPath, string.Empty);
        }

        internal static AICodedbHostUpgradeStatus Parse(
            string json,
            string projectRoot,
            string detailPath,
            string expectedGenerationId)
        {
            try
            {
                var normalizedRoot = AICodedbPaths.NormalizePath(projectRoot).TrimEnd('/');
                var value = AICodedbStrictJson.ParseObject(json, "Host upgrade state");
                return ParseDocument(value, normalizedRoot, detailPath, expectedGenerationId);
            }
            catch (Exception exception)
            {
                return Invalid(exception.Message);
            }
        }

        private static AICodedbHostUpgradeStatus ParseDocument(
            Dictionary<string, object> value,
            string normalizedRoot,
            string detailPath,
            string expectedGenerationId)
        {
            var document = new HostUpgradeStateDocument
            {
                schema_version = AICodedbStrictJson.GetRequiredInt32(value, "schema_version", "Host upgrade state"),
                managed_by = AICodedbStrictJson.GetRequiredString(value, "managed_by", "Host upgrade state"),
                project_root = AICodedbStrictJson.GetRequiredString(value, "project_root", "Host upgrade state"),
                state = AICodedbStrictJson.GetRequiredString(value, "state", "Host upgrade state"),
                generation_id = AICodedbStrictJson.GetRequiredString(value, "generation_id", "Host upgrade state"),
                updated_at_utc = AICodedbStrictJson.GetRequiredString(value, "updated_at_utc", "Host upgrade state"),
                message = AICodedbStrictJson.GetRequiredNullableString(value, "message", "Host upgrade state")
            };
            var cleanupState = AICodedbProjectCleanupState.Complete;
            object cleanupStateValue;
            if (value.TryGetValue("cleanup_state", out cleanupStateValue))
            {
                var cleanupStateText = cleanupStateValue as string;
                if (string.Equals(cleanupStateText, "PENDING", StringComparison.Ordinal))
                    cleanupState = AICodedbProjectCleanupState.Pending;
                else if (!string.Equals(cleanupStateText, "COMPLETE", StringComparison.Ordinal))
                    throw new InvalidOperationException("Host upgrade state has an invalid cleanup_state.");
            }
            DateTime updatedAt;
            if (document.schema_version != 1
                    || !string.Equals(document.managed_by, ManagedBy, StringComparison.Ordinal)
                    || !string.Equals(
                        AICodedbPaths.NormalizePath(document.project_root).TrimEnd('/'),
                        normalizedRoot,
                        StringComparison.OrdinalIgnoreCase)
                    || !IsValidGenerationId(document.generation_id)
                    || !DateTime.TryParse(
                        document.updated_at_utc,
                        CultureInfo.InvariantCulture,
                        DateTimeStyles.RoundtripKind,
                        out updatedAt)
                    || (document.message != null && document.message.Length > 512))
                throw new InvalidOperationException("Host upgrade state has invalid identity or schema.");

            var detail = string.IsNullOrWhiteSpace(document.message)
                ? (detailPath ?? string.Empty)
                : document.message.Trim();
            if (document.state != "INSTALLING"
                && document.state != "SWITCHING"
                && document.state != "ROLLBACK"
                && document.state != "CURRENT"
                && document.state != "CHECK_FAILED")
                throw new InvalidOperationException("Host upgrade state has an unsupported phase.");
            if (!string.IsNullOrWhiteSpace(expectedGenerationId)
                && !string.Equals(document.generation_id, expectedGenerationId, StringComparison.Ordinal))
            {
                return new AICodedbHostUpgradeStatus(
                    AICodedbHostUpgradePhase.Historical,
                    AICodedbStatusState.Inactive,
                    document.generation_id,
                    "Historical " + document.state + " / " + document.generation_id,
                    "Recorded for a previous target generation; current target is " + expectedGenerationId + ". " + detail,
                    cleanupState);
            }
            switch (document.state)
            {
                case "INSTALLING":
                    return Create(AICodedbHostUpgradePhase.Installing, AICodedbStatusState.Warning, document, detail, cleanupState);
                case "SWITCHING":
                    return Create(AICodedbHostUpgradePhase.Switching, AICodedbStatusState.Warning, document, detail, cleanupState);
                case "ROLLBACK":
                    return Create(AICodedbHostUpgradePhase.Rollback, AICodedbStatusState.Error, document, detail, cleanupState);
                case "CURRENT":
                    return Create(AICodedbHostUpgradePhase.Current, AICodedbStatusState.Ok, document, detail, cleanupState);
                case "CHECK_FAILED":
                    return Create(AICodedbHostUpgradePhase.CheckFailed, AICodedbStatusState.Error, document, detail, cleanupState);
                default:
                    throw new InvalidOperationException("Host upgrade state has an unsupported phase.");
            }
        }

        private static AICodedbHostUpgradeStatus Create(
            AICodedbHostUpgradePhase phase,
            AICodedbStatusState displayState,
            HostUpgradeStateDocument document,
            string detail,
            AICodedbProjectCleanupState cleanupState)
        {
            return new AICodedbHostUpgradeStatus(
                phase,
                displayState,
                document.generation_id,
                document.state + " / " + document.generation_id,
                detail,
                cleanupState);
        }

        private static AICodedbHostUpgradeStatus Invalid(string detail)
        {
            return new AICodedbHostUpgradeStatus(
                AICodedbHostUpgradePhase.Invalid,
                AICodedbStatusState.Error,
                string.Empty,
                "CHECK_FAILED",
                detail,
                AICodedbProjectCleanupState.Invalid);
        }

        private static bool IsValidGenerationId(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > 64)
                return false;
            foreach (var character in value)
            {
                if ((character < 'A' || character > 'Z')
                    && (character < 'a' || character > 'z')
                    && (character < '0' || character > '9')
                    && character != '.'
                    && character != '_'
                    && character != '-')
                    return false;
            }
            return true;
        }

        private static void AssertSafeStatePath(string projectRoot, string path)
        {
            var normalizedRoot = AICodedbPaths.NormalizePath(projectRoot).TrimEnd('/');
            var current = AICodedbPaths.NormalizePath(path).TrimEnd('/');
            if (!current.StartsWith(normalizedRoot + "/", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Host upgrade state escapes the Unity project.");

            while (!string.Equals(current, normalizedRoot, StringComparison.OrdinalIgnoreCase))
            {
                if (File.Exists(current) || Directory.Exists(current))
                {
                    var attributes = File.GetAttributes(current);
                    if ((attributes & FileAttributes.ReparsePoint) != 0)
                        throw new InvalidOperationException("Host upgrade state contains a reparse point.");
                }
                var parent = Path.GetDirectoryName(current);
                if (string.IsNullOrWhiteSpace(parent))
                    throw new InvalidOperationException("Host upgrade state has no valid parent.");
                current = AICodedbPaths.NormalizePath(parent).TrimEnd('/');
            }
        }

        [Serializable]
        private sealed class HostUpgradeStateDocument
        {
            public int schema_version;
            public string managed_by;
            public string project_root;
            public string state;
            public string generation_id;
            public string updated_at_utc;
            public string message;
        }
    }
}
