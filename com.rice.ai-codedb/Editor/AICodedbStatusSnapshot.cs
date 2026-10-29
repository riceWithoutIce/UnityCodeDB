using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    internal sealed class AICodedbStatusSnapshot
    {
        private readonly AICodedbEditorExecutionContext _context;
        internal AICodedbStatusState OverallState { get; }
        internal string OverallTitle { get; }
        internal string OverallDescription { get; }
        internal AICodedbProjectIntegrationStatus ProjectIntegrationStatus { get; }
        internal AICodedbProductStatus ProductStatus { get; }
        internal bool IsObservationUnconfirmed => ProductStatus.AttentionReason
            == AICodedbProductAttentionReason.ObservationUnconfirmed;
        internal bool IsChecking { get; }
        internal AICodedbEditorLifecycle.AICodedbTerminalConvergenceFailure TerminalConvergenceFailureEvidence { get; }
        internal bool IsProjectUninstalled => ProjectIntegrationStatus.IsUninstalled;
        internal bool IsProjectNotIntegrated => ProjectIntegrationStatus.IsNotIntegrated;
        internal AICodedbCurrentInstanceStatus CurrentInstanceStatus { get; }
        internal AICodedbStatusItem CurrentInstance { get; }
        internal AICodedbStatusItem CoordinatorFailure { get; }
        internal AICodedbStatusItem TerminalConvergenceFailure { get; }
        internal AICodedbStatusItem Cleanup { get; }
        internal AICodedbStatusItem ControlContractMigration { get; }
        internal AICodedbHostPayloadStatus HostPayloadStatus { get; }
        internal AICodedbStatusItem HostPayload { get; }
        internal AICodedbStatusItem HostGeneration { get; }
        internal AICodedbStatusItem HostLastKnownGood { get; }
        internal AICodedbStatusItem HostUpgrade { get; }
        internal AICodedbStatusItem HostUpdatePolicy { get; }
        internal AICodedbHostGenerationSelection HostGenerationSelection { get; }
        internal AICodedbHostUpgradeStatus HostUpgradeStatus { get; }
        internal AICodedbHostUpdatePolicy HostUpdatePolicyValue { get; }
        internal AICodedbStatusItem ProviderExecutable { get; }
        internal AICodedbStatusItem ProviderConfig { get; }
        internal AICodedbStatusItem RuntimeConfigTemplate { get; }
        internal AICodedbStatusItem RuntimeDirectory { get; }
        internal AICodedbStatusItem IndexDirectory { get; }
        internal AICodedbStatusItem IndexManifest { get; }
        internal AICodedbStatusItem TextAdapterDirectory { get; }
        internal AICodedbStatusItem TextAdapterManifest { get; }
        internal AICodedbStatusItem ProjectMcpConfig { get; }
        internal AICodedbStatusItem McpAvailability { get; }
        internal AICodedbStatusItem RuntimeBoundary { get; }
        internal AICodedbStatusItem ToolProfile { get; }
        internal string RuntimeRootRelativePath { get; }
        internal string IndexRootRelativePath { get; }
        internal string TextAdapterRootRelativePath { get; }
        internal string WatchRootRelativePath { get; }
        internal string RuntimeContractTargetGenerationId { get; }

        /// <summary>
        /// Captures the current read-only codedb setup status.
        /// </summary>
        private AICodedbStatusSnapshot(
            AICodedbEditorExecutionContext context,
            AICodedbCommandResult hostPayloadResult,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated)
        {
            _context = context;
            var runtimeContract = AICodedbPackageRuntimeContractStore.Read(context.PackageRoot);
            RuntimeContractTargetGenerationId = runtimeContract.Target.GenerationId;
            ProjectIntegrationStatus = AICodedbProjectIntegrationStateStore.Read(context.ProjectRoot,
                AICodedbControlContractMigrationStore.Read(context.ProjectRoot, context.PackageRoot));
            CurrentInstanceStatus = AICodedbCurrentInstanceStore.Read(context.ProjectRoot, context.PackageRoot);
            RuntimeRootRelativePath = CurrentInstanceStatus.IsCurrent
                ? CurrentInstanceStatus.InstanceRelativePath
                : context.RuntimeRelativePath;
            IndexRootRelativePath = RuntimeRootRelativePath + "/index";
            TextAdapterRootRelativePath = RuntimeRootRelativePath + "/adapter/text-index";
            WatchRootRelativePath = RuntimeRootRelativePath + "/watch";
            var hostPayloadMarkerExists = File.Exists(context.GetProjectPath(AICodedbProjectSettings.HostPayloadMarkerRelativePath));
            HostGenerationSelection = AICodedbHostGenerationStore.Resolve(context.ProjectRoot, context.PackageRoot);
            HostPayloadStatus = AICodedbHostPayloadStatusBuilder.Build(
                hostPayloadMarkerExists,
                hostPayloadResult,
                HostGenerationSelection.State == AICodedbHostGenerationState.Current
                    ? HostGenerationSelection.GenerationId
                    : string.Empty);
            ProductStatus = AICodedbProductStatusBuilder.Build(ProjectIntegrationStatus, hostPayloadResult);
            CurrentInstance = CreateCurrentInstanceStatus(CurrentInstanceStatus);
            CoordinatorFailure = CreateCoordinatorFailureStatus(coordinatorFailureCategory);
            Cleanup = CreateCleanupStatus(ProjectIntegrationStatus, ProductStatus.State);
            ControlContractMigration = CreateControlContractMigrationStatus(ProductStatus);
            HostPayload = HostPayloadStatus.ToStatusItem();
            TerminalConvergenceFailureEvidence = null;
            TerminalConvergenceFailure = AICodedbStatusItem.Inactive(
                "Terminal convergence failure",
                "Not retained",
                string.Empty);
            HostUpdatePolicyValue = AICodedbHostUpdatePolicyStore.Read(context.ProjectRoot);
            HostGeneration = CreateHostGenerationStatus(HostGenerationSelection);
            HostLastKnownGood = CreateLastKnownGoodStatus(hostPayloadMarkerExists);
            HostUpgradeStatus = AICodedbHostUpgradeStatusStore.Read(
                context.ProjectRoot,
                runtimeContract.Target.GenerationId);
            HostUpgrade = HostUpgradeStatus.ToStatusItem(hostPayloadMarkerExists);
            HostUpdatePolicy = CreateHostUpdatePolicyStatus(HostUpdatePolicyValue);
            ProviderExecutable = CreateAbsoluteFileStatus("Machine Provider executable", context.MachineProviderExecutablePath);
            ProviderConfig = CreateProviderConfigStatus(RuntimeRootRelativePath + "/config/codedb-mcp.toml");
            RuntimeConfigTemplate = CreateAbsoluteFileStatus("Runtime config template", ResolveRuntimeConfigTemplatePath());
            RuntimeDirectory = CreateDirectoryStatus("Runtime directory", RuntimeRootRelativePath);
            IndexDirectory = CreateDirectoryStatus("Index directory", IndexRootRelativePath);
            IndexManifest = CreateFileStatus("Index manifest", IndexRootRelativePath + "/manifest.json");
            TextAdapterDirectory = CreateDirectoryStatus("Shader adapter directory", TextAdapterRootRelativePath);
            TextAdapterManifest = CreateFileStatus("Shader adapter manifest", TextAdapterRootRelativePath + "/manifest.json");
            ProjectMcpConfig = CreateFileStatus("Project MCP config", AICodedbProjectSettings.ProjectMcpConfigRelativePath);
            McpAvailability = CreateProductLayerStatus(
                "MCP availability",
                ProductStatus.McpAvailable,
                CurrentInstanceStatus.IsCurrent
                    ? RuntimeRootRelativePath + "/logs/mcp-availability.json"
                    : AICodedbProjectSettings.McpAvailabilityStateRelativePath);
            RuntimeBoundary = CreateRuntimeBoundaryStatus(RuntimeRootRelativePath);
            ToolProfile = CreateToolProfileStatus();
            OverallState = ResolveOverallState();
            OverallTitle = CreateOverallTitle(ProductStatus.State, context.ProjectDisplayName);
            OverallDescription = CreateOverallDescription(ProductStatus);
        }

        private AICodedbStatusSnapshot(
            string projectDisplayName,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory)
            : this(projectDisplayName, AICodedbProductState.Starting, coordinatorFailureCategory)
        {
        }

        private AICodedbStatusSnapshot(
            string projectDisplayName,
            AICodedbProductState displayState,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory)
            : this(
                projectDisplayName,
                displayState,
                default(AICodedbProductStatus),
                false,
                displayState == AICodedbProductState.Starting,
                coordinatorFailureCategory,
                null)
        {
        }

        private AICodedbStatusSnapshot(
            string projectDisplayName,
            AICodedbProductStatus productStatus,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory)
            : this(
                projectDisplayName,
                productStatus.State,
                productStatus,
                true,
                false,
                coordinatorFailureCategory,
                null)
        {
        }

        private AICodedbStatusSnapshot(
            string projectDisplayName,
            AICodedbProductState displayState,
            AICodedbProductStatus cachedProductStatus,
            bool hasCachedProductStatus,
            bool statusRefreshInFlight,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory,
            AICodedbEditorLifecycle.AICodedbTerminalConvergenceFailure terminalFailure,
            bool playModeSuspended = false)
        {
            _context = default(AICodedbEditorExecutionContext);
            var productState = displayState;
            var retainedFailure = terminalFailure != null && terminalFailure.IsValid
                ? terminalFailure
                : null;
            if (retainedFailure != null)
            {
                // A validated terminal envelope is stronger than the coarse
                // state key. Project it as an error and never as Checking or
                // Ready while the lifecycle has no newer terminal evidence.
                productState = AICodedbProductState.NeedsAttention;
                cachedProductStatus = retainedFailure.ToProductStatus();
                hasCachedProductStatus = true;
                statusRefreshInFlight = false;
            }
            var cachedReady = productState == AICodedbProductState.Ready;
            var cachedMissingPrerequisite = productState == AICodedbProductState.MissingPrerequisite;
            var cachedUninstalled = productState == AICodedbProductState.Uninstalled;
            var cachedNotIntegrated = productState == AICodedbProductState.NotIntegrated;
            var cachedNeedsAttention = productState == AICodedbProductState.NeedsAttention;
            var showChecking = statusRefreshInFlight
                               && productState == AICodedbProductState.Starting
                               && (!hasCachedProductStatus || cachedProductStatus.Observation?.RuntimeSnapshot == null);
            IsChecking = showChecking;
            // A headline is not evidence of a child layer. Cached displays use
            // the backend observation's independent facts or Unknown.
            var prerequisiteState = hasCachedProductStatus ? cachedProductStatus.Prerequisite : AICodedbProductLayerState.Unknown;
            var layerState = AICodedbProductLayerState.Unknown;
            var fallbackDetail = cachedReady
                ? playModeSuspended
                    ? "The last verified Ready result is retained while Play mode is active; live checks resume after Play."
                    : "The last verified Ready observation is cached; reading this display does not perform a new check."
                : cachedMissingPrerequisite
                    ? playModeSuspended
                        ? "CodeDB dependencies were not configured before Play mode; live checks resume after Play."
                        : "The last observed prerequisite result is cached; reading this display does not perform a new check."
                : cachedUninstalled
                    ? "CodeDB is uninstalled from this project; live checks resume after installation."
                : cachedNotIntegrated
                    ? "This project has no CodeDB integration; use Install CodeDB to begin."
                : cachedNeedsAttention
                    ? "The last CodeDB check needs attention; detailed live checks were not evaluated in this cached result."
                : showChecking
                    ? "Checking project integration in the background."
                    : "No project status observation is currently in flight.";
            var detail = hasCachedProductStatus
                         && !string.IsNullOrWhiteSpace(cachedProductStatus.Detail)
                ? cachedProductStatus.Detail
                : fallbackDetail;
            var bound = hasCachedProductStatus ? cachedProductStatus.Observation : null;
            var runtimeRelativePath = bound != null && bound.InstanceId != null
                ? AICodedbProjectSettings.InstancesRelativePath + "/" + bound.InstanceId : string.Empty;
            ProjectIntegrationStatus = new AICodedbProjectIntegrationStatus(
                cachedUninstalled
                    ? AICodedbProjectIntegrationState.Uninstalled
                    : cachedNotIntegrated ? AICodedbProjectIntegrationState.NotIntegrated : AICodedbProjectIntegrationState.Installed,
                bound == null ? AICodedbProjectCleanupState.None
                    : bound.CleanupState == "COMPLETE" ? AICodedbProjectCleanupState.Complete : AICodedbProjectCleanupState.Pending,
                string.Empty,
                detail);
            ProductStatus = hasCachedProductStatus
                ? cachedProductStatus
                : new AICodedbProductStatus(
                    productState,
                    prerequisiteState,
                    layerState,
                    layerState,
                    layerState,
                    detail);
            TerminalConvergenceFailureEvidence = retainedFailure;
            TerminalConvergenceFailure = retainedFailure == null
                ? AICodedbStatusItem.Inactive(
                    "Terminal convergence failure",
                    "Not retained",
                    string.Empty)
                : AICodedbStatusItem.Error(
                    "Terminal convergence failure",
                    retainedFailure.ReasonCode,
                    retainedFailure.DisplayDetail);
            CurrentInstanceStatus = bound != null && bound.InstanceId != null
                ? new AICodedbCurrentInstanceStatus(
                    bound.Compatibility == "CURRENT" ? AICodedbCurrentInstanceState.Current
                        : bound.Compatibility == "TRUSTED_PREVIOUS" ? AICodedbCurrentInstanceState.TrustedPrevious : AICodedbCurrentInstanceState.Invalid,
                    bound.InstanceId, runtimeRelativePath, string.Empty, string.Empty, bound.GenerationId,
                    string.Empty, string.Empty, 0, 0, detail, activationEpoch: bound.ActivationEpoch)
                : default(AICodedbCurrentInstanceStatus);
            CurrentInstance = retainedFailure != null
                ? AICodedbStatusItem.Error(
                    "Current instance",
                    "Needs attention",
                    retainedFailure.DisplayDetail)
                : bound != null && bound.InstanceId != null
                    ? CreateCurrentInstanceStatus(CurrentInstanceStatus)
                : cachedReady
                ? AICodedbStatusItem.Inactive(
                    "Current instance",
                    "Last verified",
                    playModeSuspended ? "Live instance checks resume after Play mode." : fallbackDetail)
                : CachedUnknown("Current instance", showChecking, detail);
            CoordinatorFailure = CreateCoordinatorFailureStatus(coordinatorFailureCategory);
            Cleanup = bound != null
                ? bound.CleanupState == "COMPLETE"
                    ? AICodedbStatusItem.Ok("Background cleanup", "Complete", "Last backend observation.")
                    : bound.Product.CleanupSchedulingDisposition == AICodedbCleanupSchedulingDisposition.RetainedOnly
                        ? AICodedbStatusItem.Inactive("Background cleanup", "Retained", bound.CleanupDetail)
                        : AICodedbStatusItem.Warning("Background cleanup", "Pending", bound.CleanupDetail)
                : cachedReady
                ? AICodedbStatusItem.Inactive(
                    "Background cleanup",
                    "Not checked",
                    playModeSuspended ? "Live cleanup checks resume after Play mode."
                        : string.IsNullOrWhiteSpace(ProductStatus.DiagnosticDetail)
                            ? "Historical cleanup is not evaluated by this cached readiness display."
                            : ProductStatus.DiagnosticDetail + " Current cleanup is not rechecked by this cached display.")
                : CachedUnknown("Background cleanup", showChecking, detail);
            ControlContractMigration = CreateControlContractMigrationStatus(ProductStatus);
            RuntimeRootRelativePath = runtimeRelativePath;
            IndexRootRelativePath = cachedReady ? runtimeRelativePath + "/index" : string.Empty;
            TextAdapterRootRelativePath = cachedReady ? runtimeRelativePath + "/adapter/text-index" : string.Empty;
            WatchRootRelativePath = cachedReady ? runtimeRelativePath + "/watch" : string.Empty;
            RuntimeContractTargetGenerationId = retainedFailure == null
                ? string.Empty
                : retainedFailure.TargetGenerationId;
            HostPayloadStatus = retainedFailure != null
                ? new AICodedbHostPayloadStatus(
                    AICodedbHostPayloadState.Blocked,
                    AICodedbStatusState.Error,
                    "Needs attention",
                    retainedFailure.DisplayDetail)
                : new AICodedbHostPayloadStatus(
                    cachedReady ? AICodedbHostPayloadState.Current : AICodedbHostPayloadState.Unknown,
                    cachedReady ? AICodedbStatusState.Ok : AICodedbStatusState.Warning,
                    cachedReady ? "Last verified" : showChecking ? "Checking" : "Not evaluated",
                    detail);
            HostGenerationSelection = new AICodedbHostGenerationSelection(
                cachedReady ? AICodedbHostGenerationState.Current : AICodedbHostGenerationState.Unavailable,
                string.Empty,
                string.Empty,
                string.Empty,
                0,
                0,
                string.Empty,
                detail);
            HostUpgradeStatus = new AICodedbHostUpgradeStatus(
                cachedReady ? AICodedbHostUpgradePhase.Current : AICodedbHostUpgradePhase.Unavailable,
                cachedReady ? AICodedbStatusState.Ok : AICodedbStatusState.Inactive,
                string.Empty,
                cachedReady ? "Last verified" : showChecking ? "Checking" : "Not evaluated",
                detail);
            HostUpdatePolicyValue = new AICodedbHostUpdatePolicy(true, true, true, detail);
            HostPayload = HostPayloadStatus.ToStatusItem();
            HostGeneration = cachedReady
                ? AICodedbStatusItem.Inactive("Host generation", "Last verified", detail)
                : CachedUnknown("Host generation", showChecking, detail);
            HostLastKnownGood = cachedReady
                ? AICodedbStatusItem.Inactive("Last known good", "Not checked", detail)
                : CachedUnknown("Last known good", showChecking, detail);
            HostUpgrade = cachedReady
                ? AICodedbStatusItem.Inactive("Host upgrade", "Not checked", detail)
                : CachedUnknown("Host upgrade", showChecking, detail);
            HostUpdatePolicy = cachedReady
                ? AICodedbStatusItem.Inactive("Automatic host updates", "Last verified", detail)
                : CachedUnknown("Automatic host updates", showChecking, detail);
            ProviderExecutable = retainedFailure != null
                ? CreateProductLayerStatus(
                    "Provider executable",
                    ProductStatus.Installed,
                    retainedFailure.DisplayDetail)
                : cachedReady
                ? AICodedbStatusItem.Inactive("Provider executable", "Last verified", detail)
                : CachedUnknown("Provider executable", showChecking, detail);
            ProviderConfig = retainedFailure != null
                ? CreateProductLayerStatus(
                    "Provider config",
                    ProductStatus.Configured,
                    retainedFailure.DisplayDetail)
                : cachedReady
                ? AICodedbStatusItem.Inactive("Provider config", "Last verified", detail)
                : CachedUnknown("Provider config", showChecking, detail);
            RuntimeConfigTemplate = cachedReady
                ? AICodedbStatusItem.Inactive("Runtime config template", "Not checked", detail)
                : CachedUnknown("Runtime config template", showChecking, detail);
            RuntimeDirectory = cachedReady
                ? AICodedbStatusItem.Inactive("Runtime directory", "Last verified", detail)
                : CachedUnknown("Runtime directory", showChecking, detail);
            IndexDirectory = cachedReady
                ? AICodedbStatusItem.Inactive("Index directory", "Not checked", detail)
                : CachedUnknown("Index directory", showChecking, detail);
            IndexManifest = cachedReady
                ? AICodedbStatusItem.Inactive("Index manifest", "Not checked", detail)
                : CachedUnknown("Index manifest", showChecking, detail);
            TextAdapterDirectory = cachedReady
                ? AICodedbStatusItem.Inactive("Shader adapter directory", "Not checked", detail)
                : CachedUnknown("Shader adapter directory", showChecking, detail);
            TextAdapterManifest = cachedReady
                ? AICodedbStatusItem.Inactive("Shader adapter manifest", "Not checked", detail)
                : CachedUnknown("Shader adapter manifest", showChecking, detail);
            ProjectMcpConfig = retainedFailure != null
                ? CreateProductLayerStatus(
                    "Project MCP config",
                    ProductStatus.Configured,
                    retainedFailure.DisplayDetail)
                : cachedReady
                ? AICodedbStatusItem.Inactive("Project MCP config", "Last verified", detail)
                : CachedUnknown("Project MCP config", showChecking, detail);
            McpAvailability = retainedFailure != null
                ? CreateProductLayerStatus(
                    "MCP availability",
                    ProductStatus.McpAvailable,
                    retainedFailure.DisplayDetail)
                : cachedReady
                ? AICodedbStatusItem.Inactive("MCP availability", "Last verified", detail)
                : CachedUnknown("MCP availability", showChecking, detail);
            RuntimeBoundary = cachedReady
                ? AICodedbStatusItem.Inactive("Runtime boundary", "Last verified", detail)
                : CachedUnknown("Runtime boundary", showChecking, detail);
            ToolProfile = AICodedbStatusItem.Ok("Default profile", AICodedbProjectSettings.DefaultToolProfile, "Read-only discovery and source lookup.");
            OverallState = cachedReady
                ? AICodedbStatusState.Ok
                : cachedUninstalled || cachedNotIntegrated
                    ? AICodedbStatusState.Inactive
                : cachedMissingPrerequisite
                    ? AICodedbStatusState.Error
                : cachedNeedsAttention
                    ? AICodedbStatusState.Error
                    : AICodedbStatusState.Warning;
            OverallTitle = showChecking ? projectDisplayName + " · Checking"
                : IsObservationUnconfirmed ? projectDisplayName + " · State unconfirmed"
                : CreateOverallTitle(productState, projectDisplayName);
            OverallDescription = retainedFailure != null
                ? retainedFailure.DisplayDetail
                : cachedReady
                ? playModeSuspended
                    ? "CodeDB was Ready before Play mode. Live checks resume when Play ends."
                    : fallbackDetail
                : productState == AICodedbProductState.Starting && !showChecking
                    ? detail
                    : CreateOverallDescription(ProductStatus);
        }

        /// <summary>
        /// Creates a fresh status snapshot without writing project files.
        /// </summary>
        internal static AICodedbStatusSnapshot Refresh(
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated)
        {
            return new AICodedbStatusSnapshot(
                AICodedbPaths.CaptureExecutionContext(),
                null,
                coordinatorFailureCategory);
        }

        internal static AICodedbStatusSnapshot Refresh(
            AICodedbCommandResult hostPayloadResult,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated)
        {
            if (hostPayloadResult == null)
                throw new ArgumentNullException(nameof(hostPayloadResult));
            return new AICodedbStatusSnapshot(
                AICodedbPaths.CaptureExecutionContext(),
                hostPayloadResult,
                coordinatorFailureCategory);
        }

        internal static AICodedbStatusSnapshot CreateStarting(
            string projectDisplayName,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated)
        {
            return new AICodedbStatusSnapshot(projectDisplayName, coordinatorFailureCategory);
        }

        internal static AICodedbStatusSnapshot CreateObservationUnconfirmed(
            string projectDisplayName, string reason, DateTimeOffset lastReadyAt = default(DateTimeOffset))
        {
            var detail = reason;
            if (lastReadyAt != default(DateTimeOffset))
                detail += " Last accepted Ready: " + lastReadyAt.ToString("o")
                    + "; historical evidence only.";
            return CreateCachedStatus(projectDisplayName, new AICodedbProductStatus(
                AICodedbProductState.NeedsAttention,
                AICodedbProductLayerState.Unknown, AICodedbProductLayerState.Unknown,
                AICodedbProductLayerState.Unknown, AICodedbProductLayerState.Unknown,
                "Current state is unconfirmed.",
                attentionReason: AICodedbProductAttentionReason.ObservationUnconfirmed,
                diagnosticDetail: detail));
        }

        /// <summary>
        /// Creates a display-only Ready snapshot from the lifecycle's last
        /// verified result. It performs no filesystem or process inspection.
        /// </summary>
        internal static AICodedbStatusSnapshot CreateCachedReady(
            string projectDisplayName,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated,
            bool playModeSuspended = false)
        {
            return new AICodedbStatusSnapshot(
                projectDisplayName,
                AICodedbProductState.Ready,
                default(AICodedbProductStatus), false, false,
                coordinatorFailureCategory, null, playModeSuspended);
        }

        /// <summary>
        /// Creates a display-only Missing prerequisite snapshot captured before
        /// Play mode. It performs no filesystem or process inspection.
        /// </summary>
        internal static AICodedbStatusSnapshot CreateCachedMissingPrerequisite(
            string projectDisplayName,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated,
            bool playModeSuspended = false)
        {
            return new AICodedbStatusSnapshot(
                projectDisplayName,
                AICodedbProductState.MissingPrerequisite,
                default(AICodedbProductStatus), false, false,
                coordinatorFailureCategory, null, playModeSuspended);
        }

        /// <summary>
        /// Creates a display-only snapshot from lifecycle SessionState. It is
        /// used while the background worker is between passes so opening the
        /// Manager does not trigger a second status process.
        /// </summary>
        internal static AICodedbStatusSnapshot CreateCachedState(
            string projectDisplayName,
            AICodedbProductState state,
            bool statusRefreshInFlight = false,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated,
            AICodedbEditorLifecycle.AICodedbTerminalConvergenceFailure terminalFailure = null)
        {
            return new AICodedbStatusSnapshot(
                projectDisplayName,
                state,
                default(AICodedbProductStatus),
                false,
                statusRefreshInFlight,
                coordinatorFailureCategory,
                terminalFailure);
        }

        /// <summary>
        /// Creates a display-only snapshot from a lifecycle product result.
        /// The result is already classified on the background worker, so this
        /// method performs no filesystem, process, or migration inspection.
        /// </summary>
        internal static AICodedbStatusSnapshot CreateCachedStatus(
            string projectDisplayName,
            AICodedbProductStatus productStatus,
            bool statusRefreshInFlight = false,
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated,
            AICodedbEditorLifecycle.AICodedbTerminalConvergenceFailure terminalFailure = null)
        {
            return new AICodedbStatusSnapshot(
                projectDisplayName,
                productStatus.State,
                productStatus,
                true,
                statusRefreshInFlight,
                coordinatorFailureCategory,
                terminalFailure);
        }

        internal static Task<AICodedbStatusSnapshot> RefreshAsync(
            AICodedbEditorExecutionContext context,
            AICodedbCommandResult hostPayloadResult,
            CancellationToken cancellationToken = default(CancellationToken),
            AICodedbCoordinatorFailureCategory coordinatorFailureCategory =
                AICodedbCoordinatorFailureCategory.NotEvaluated)
        {
            return Task.Run(() =>
            {
                cancellationToken.ThrowIfCancellationRequested();
                AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.FileSystem);
                AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.Hash);
                AICodedbLifecycleEvidence.RecordWork(AICodedbLifecycleWorkKind.FullStatus);
                var snapshot = new AICodedbStatusSnapshot(
                    context,
                    hostPayloadResult,
                    coordinatorFailureCategory);
                cancellationToken.ThrowIfCancellationRequested();
                return snapshot;
            }, cancellationToken);
        }

        /// <summary>
        /// Returns true when all setup status checks are currently passing.
        /// </summary>
        internal bool IsReady()
        {
            return ProductStatus.IsReady;
        }

        /// <summary>
        /// Returns whether the installed host payload exactly matches this package.
        /// </summary>
        internal bool IsHostPayloadCurrent()
        {
            return HostPayloadStatus.IsCurrent;
        }

        /// <summary>
        /// Returns the current host-payload group status.
        /// </summary>
        internal AICodedbStatusState GetHostPayloadState()
        {
            return HostPayload.State;
        }

        /// <summary>
        /// Returns the current Provider group status.
        /// </summary>
        internal AICodedbStatusState GetProviderState()
        {
            return ProviderExecutable.State;
        }

        /// <summary>
        /// Returns the current Config group status.
        /// </summary>
        internal AICodedbStatusState GetConfigState()
        {
            // The immutable instance owns the active runtime config. The
            // package's legacy example template is diagnostic-only once an
            // instance has been activated.
            return CurrentInstanceStatus.IsCurrent
                ? ProviderConfig.State
                : CombineStates(ProviderConfig.State, RuntimeConfigTemplate.State);
        }

        /// <summary>
        /// Returns the current Runtime group status.
        /// </summary>
        internal AICodedbStatusState GetRuntimeState()
        {
            return CombineStates(RuntimeDirectory.State, RuntimeBoundary.State);
        }

        /// <summary>
        /// Returns the current Index group status.
        /// </summary>
        internal AICodedbStatusState GetIndexState()
        {
            return CombineStates(IndexDirectory.State, IndexManifest.State);
        }

        /// <summary>
        /// Returns the current Shader/HLSL text adapter status.
        /// </summary>
        internal AICodedbStatusState GetTextAdapterState()
        {
            return CombineStates(TextAdapterDirectory.State, TextAdapterManifest.State);
        }

        /// <summary>
        /// Returns the current MCP group status.
        /// </summary>
        internal AICodedbStatusState GetMcpState()
        {
            return CombineStates(ProjectMcpConfig.State, McpAvailability.State);
        }

        /// <summary>
        /// Returns the current Policy group status.
        /// </summary>
        internal AICodedbStatusState GetPolicyState()
        {
            return ToolProfile.State;
        }

        /// <summary>
        /// Combines two status states into the highest severity.
        /// </summary>
        /// <param name="first">First state.</param>
        /// <param name="second">Second state.</param>
        internal static AICodedbStatusState CombineStates(AICodedbStatusState first, AICodedbStatusState second)
        {
            if (first == AICodedbStatusState.Error || second == AICodedbStatusState.Error)
                return AICodedbStatusState.Error;

            if (first == AICodedbStatusState.Warning || second == AICodedbStatusState.Warning)
                return AICodedbStatusState.Warning;

            return AICodedbStatusState.Ok;
        }

        internal static AICodedbStatusState GetHostManagementState(
            AICodedbStatusState payload,
            AICodedbStatusState generation,
            AICodedbStatusState upgrade,
            AICodedbStatusState updatePolicy)
        {
            var state = CombineStates(payload, generation);
            state = CombineStates(state, upgrade);
            return CombineStates(state, updatePolicy);
        }

        /// <summary>
        /// Creates a compact display label for a status state.
        /// </summary>
        /// <param name="state">Status state.</param>
        internal static string GetStateLabel(AICodedbStatusState state)
        {
            switch (state)
            {
                case AICodedbStatusState.Ok:
                    return "OK";
                case AICodedbStatusState.Inactive:
                    return "Inactive";
                case AICodedbStatusState.Warning:
                    return "Needs Setup";
                case AICodedbStatusState.Error:
                    return "Error";
                default:
                    return "Unknown";
            }
        }

        /// <summary>
        /// Computes the highest severity across all setup checks.
        /// </summary>
        private AICodedbStatusState ResolveOverallState()
        {
            switch (ProductStatus.State)
            {
                case AICodedbProductState.Ready:
                    return AICodedbStatusState.Ok;
                case AICodedbProductState.Uninstalled:
                case AICodedbProductState.NotIntegrated:
                    return AICodedbStatusState.Inactive;
                case AICodedbProductState.Starting:
                    return AICodedbStatusState.Warning;
                case AICodedbProductState.MissingPrerequisite:
                    return AICodedbStatusState.Error;
                default:
                    return AICodedbStatusState.Error;
            }
        }

        /// <summary>
        /// Creates the top-level status title.
        /// </summary>
        /// <param name="state">Overall status state.</param>
        private static string CreateOverallTitle(AICodedbProductState state, string projectDisplayName)
        {
            var projectName = string.IsNullOrWhiteSpace(projectDisplayName)
                ? "UnityProject"
                : projectDisplayName;
            switch (state)
            {
                case AICodedbProductState.Ready:
                    return projectName + " · Ready";
                case AICodedbProductState.Starting:
                    return projectName + " · Starting";
                case AICodedbProductState.Uninstalled:
                    return projectName + " · Uninstalled";
                case AICodedbProductState.NotIntegrated:
                    return projectName + " · Not installed";
                case AICodedbProductState.MissingPrerequisite:
                    return projectName + " · Missing prerequisite";
                default:
                    return projectName + " · Needs attention";
            }
        }

        /// <summary>
        /// Creates the top-level status description.
        /// </summary>
        /// <param name="state">Overall status state.</param>
        internal static string CreateOverallDescription(AICodedbProductStatus status)
        {
            switch (status.State)
            {
                case AICodedbProductState.Ready:
                    return "CodeDB is ready for this project. New Codex tasks can use project status and search tools.";
                case AICodedbProductState.Starting:
                    return "CodeDB is preparing this project in the background. You can keep working in Unity.";
                case AICodedbProductState.Uninstalled:
                    return "CodeDB is not connected to this project. The Unity Package remains installed.";
                case AICodedbProductState.MissingPrerequisite:
                    return CreateMissingPrerequisiteDescription(status);
                default:
                    if (status.AttentionReason
                        == AICodedbProductAttentionReason.ControlContractReinstallRequired)
                    {
                        return string.IsNullOrWhiteSpace(status.Detail)
                            ? "This project uses obsolete CodeDB owner evidence. Remove CodeDB Integration, then reinstall the Package to continue."
                            : status.Detail;
                    }
                    if (status.AttentionReason
                        == AICodedbProductAttentionReason.ObservationUnconfirmed)
                        return string.IsNullOrWhiteSpace(status.DiagnosticDetail)
                            ? "The latest integration observation is unconfirmed; the previous Ready result is retained as history only."
                            : status.DiagnosticDetail;
                    if (status.AttentionReason
                        == AICodedbProductAttentionReason.InstanceIdentityReinstallRequired)
                    {
                        return string.IsNullOrWhiteSpace(status.Detail)
                            ? "This project uses an obsolete CodeDB instance identity. Remove CodeDB Integration, then reinstall the Package to continue."
                            : status.Detail;
                    }
                    if (status.AttentionReason
                        == AICodedbProductAttentionReason.ControlContractInvalidOrAmbiguous)
                    {
                        return string.IsNullOrWhiteSpace(status.Detail)
                            ? "CodeDB could not safely identify its control state. No project changes were made."
                            : status.Detail;
                    }
                    if (status.AttentionReason
                        == AICodedbProductAttentionReason.ControlContractAuthenticationUnavailable)
                    {
                        return string.IsNullOrWhiteSpace(status.Detail)
                            ? "CodeDB is waiting for live Supervisor authentication. Retry the status check before making changes."
                            : status.Detail;
                    }
                    return "CodeDB could not finish setup for this project. Review diagnostics before choosing a recovery action.";
            }
        }

        private static AICodedbStatusItem CreateControlContractMigrationStatus(
            AICodedbProductStatus status)
        {
            var diagnostic = string.IsNullOrWhiteSpace(status.DiagnosticDetail)
                ? status.Detail
                : status.DiagnosticDetail;
            switch (status.AttentionReason)
            {
                case AICodedbProductAttentionReason.ControlContractReinstallRequired:
                    return AICodedbStatusItem.Warning(
                        "Control contract migration",
                        "Removal required",
                        diagnostic);
                case AICodedbProductAttentionReason.InstanceIdentityReinstallRequired:
                    return AICodedbStatusItem.Warning(
                        "Instance identity",
                        "Removal required",
                        diagnostic);
                case AICodedbProductAttentionReason.ControlContractInvalidOrAmbiguous:
                    return AICodedbStatusItem.Error(
                        "Control contract migration",
                        "Review required",
                        diagnostic);
                case AICodedbProductAttentionReason.ControlContractAuthenticationUnavailable:
                    return AICodedbStatusItem.Warning(
                        "Control contract authentication",
                        "Retry required",
                        diagnostic);
                default:
                    return AICodedbStatusItem.Inactive(
                        "Control contract migration",
                        "Not required",
                        string.Empty);
            }
        }

        private static string CreateMissingPrerequisiteDescription(AICodedbProductStatus status)
        {
            var reasonCode = status.Command.IsValid ? status.Command.ReasonCode : string.Empty;
            if (reasonCode.IndexOf("NODE", StringComparison.Ordinal) >= 0
                || status.Detail.IndexOf("Node.js", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return "A supported Node.js version is required. Install Node.js, then return to CodeDB Manager.";
            }

            return "CodeDB dependencies are not configured. Use Configure Dependencies to continue.";
        }

        private static AICodedbStatusItem CreateProductLayerStatus(
            string label,
            AICodedbProductLayerState layerState,
            string detail)
        {
            switch (layerState)
            {
                case AICodedbProductLayerState.Current:
                    return AICodedbStatusItem.Ok(label, "Current", detail);
                case AICodedbProductLayerState.Blocked:
                case AICodedbProductLayerState.Unavailable:
                    return AICodedbStatusItem.Error(label, layerState.ToString(), detail);
                default:
                    return AICodedbStatusItem.Warning(label, "Pending", detail);
            }
        }

        /// <summary>
        /// Builds the status item for a required file.
        /// </summary>
        /// <param name="label">Status label.</param>
        /// <param name="relativePath">Unity-project-relative file path.</param>
        private AICodedbStatusItem CreateFileStatus(string label, string relativePath)
        {
            var path = _context.GetProjectPath(relativePath);
            if (File.Exists(path))
                return AICodedbStatusItem.Ok(label, "Found", relativePath);

            return AICodedbStatusItem.Warning(label, "Missing", relativePath);
        }

        private AICodedbStatusItem CreateAbsoluteFileStatus(string label, string absolutePath)
        {
            var detail = ToProjectRelativeDisplayPath(absolutePath);
            if (File.Exists(absolutePath))
                return AICodedbStatusItem.Ok(label, "Found", detail);
            return AICodedbStatusItem.Warning(label, "Missing", detail);
        }

        private AICodedbStatusItem CreateLastKnownGoodStatus(bool hostPayloadMarkerExists)
        {
            const string label = "Last known good";
            var absolutePath = _context.GetProjectPath(AICodedbProjectSettings.HostLastKnownGoodPointerRelativePath);
            var detail = ToProjectRelativeDisplayPath(absolutePath);
            if (!File.Exists(absolutePath))
            {
                return AICodedbStatusItem.Inactive(
                    label,
                    "Not retained",
                    detail + " is created when an existing current generation is upgraded.");
            }

            var selection = AICodedbHostGenerationStore.ResolvePointer(
                _context.ProjectRoot,
                absolutePath,
                _context.PackageRoot);
            if (!hostPayloadMarkerExists)
            {
                return AICodedbStatusItem.Inactive(
                    label,
                    "Historical",
                    "No installed host payload marker exists. " + selection.Detail);
            }
            if (selection.State == AICodedbHostGenerationState.Invalid
                || selection.State == AICodedbHostGenerationState.Unavailable)
                return AICodedbStatusItem.Error(label, "Invalid", selection.Detail);
            if (selection.State == AICodedbHostGenerationState.DowngradeReviewRequired)
                return AICodedbStatusItem.Warning(label, "Newer " + selection.GenerationId, selection.Detail);
            return AICodedbStatusItem.Ok(label, "Retained " + selection.GenerationId, detail);
        }

        private static AICodedbStatusItem CreateCurrentInstanceStatus(AICodedbCurrentInstanceStatus status)
        {
            if (status.IsCurrent)
            {
                return AICodedbStatusItem.Ok(
                    "Current instance",
                    status.GenerationId,
                    status.InstanceRelativePath);
            }
            if (status.IsTrustedPrevious)
            {
                return AICodedbStatusItem.Warning(
                    "Current instance",
                    "Migration required: " + status.GenerationId,
                    status.Detail);
            }
            if (status.State == AICodedbCurrentInstanceState.ObsoleteReinstallRequired)
            {
                return AICodedbStatusItem.Warning(
                    "Current instance",
                    "Removal required",
                    status.Detail);
            }
            if (status.Present)
                return AICodedbStatusItem.Error("Current instance", "Invalid", status.Detail);
            return AICodedbStatusItem.Warning("Current instance", "Not selected", status.Detail);
        }

        internal static AICodedbStatusItem CreateCoordinatorFailureStatus(
            AICodedbCoordinatorFailureCategory category)
        {
            var code = AICodedbSupervisorProtocol.GetCoordinatorFailureCategoryCode(category);
            if (category == AICodedbCoordinatorFailureCategory.None)
            {
                return AICodedbStatusItem.Ok(
                    "Coordinator startup",
                    code,
                    "No Coordinator startup failure is cached.");
            }
            if (category == AICodedbCoordinatorFailureCategory.NotEvaluated)
            {
                return AICodedbStatusItem.Inactive(
                    "Coordinator startup",
                    code,
                    "No Coordinator startup attempt has been classified.");
            }
            return AICodedbStatusItem.Error(
                "Coordinator startup",
                code,
                "Sanitized Supervisor attribution; no child process output is displayed.");
        }

        private static AICodedbStatusItem CreateCleanupStatus(
            AICodedbProjectIntegrationStatus integrationStatus,
            AICodedbProductState productState)
        {
            switch (integrationStatus.CleanupState)
            {
                case AICodedbProjectCleanupState.Pending:
                    return AICodedbStatusItem.Inactive(
                        "Background cleanup",
                        "In progress",
                        productState == AICodedbProductState.Ready
                            ? "CodeDB is ready. Retired Package-owned instances will be removed after their active leases drain."
                            : "Retired Package-owned instances will be removed after their active leases drain.");
                case AICodedbProjectCleanupState.Invalid:
                    return AICodedbStatusItem.Error(
                        "Background cleanup",
                        "Check failed",
                        integrationStatus.Detail);
                default:
                    return AICodedbStatusItem.Inactive(
                        "Background cleanup",
                        "Complete",
                        "No retired Package-owned instance cleanup is pending.");
            }
        }

        private static AICodedbStatusItem CreateHostGenerationStatus(AICodedbHostGenerationSelection selection)
        {
            switch (selection.State)
            {
                case AICodedbHostGenerationState.Current:
                    return AICodedbStatusItem.Ok(
                        "Host generation",
                        selection.GenerationId,
                        $"Package {selection.PackageVersion}, sequence {selection.PayloadSequence}, bootstrap {selection.BootstrapProtocol}");
                case AICodedbHostGenerationState.Legacy:
                    return AICodedbStatusItem.Warning(
                        "Host generation",
                        "Legacy " + selection.GenerationId,
                        "The recognized poc.21 flat payload is awaiting generation migration.");
                case AICodedbHostGenerationState.Previous:
                    return AICodedbStatusItem.Warning(
                        "Host generation",
                        "Previous " + selection.GenerationId,
                        selection.Detail);
                case AICodedbHostGenerationState.DowngradeReviewRequired:
                    return AICodedbStatusItem.Warning(
                        "Host generation",
                        "Downgrade review required: " + selection.GenerationId,
                        selection.Detail);
                case AICodedbHostGenerationState.Unavailable:
                    return AICodedbStatusItem.Warning("Host generation", "Not selected", selection.Detail);
                default:
                    return AICodedbStatusItem.Error("Host generation", "Invalid", selection.Detail);
            }
        }

        private static AICodedbStatusItem CreateHostUpdatePolicyStatus(AICodedbHostUpdatePolicy policy)
        {
            if (!policy.IsValid)
                return AICodedbStatusItem.Error("Automatic host updates", "Invalid", policy.Detail);
            if (policy.IsEnabled)
                return AICodedbStatusItem.Ok("Automatic host updates", policy.IsDefault ? "On (default)" : "On", policy.Detail);
            return AICodedbStatusItem.Inactive("Automatic host updates", "Off", policy.Detail);
        }

        private AICodedbStatusItem CreateProviderConfigStatus(string relativePath)
        {
            var path = _context.GetProjectPath(relativePath);
            if (!File.Exists(path))
                return BuildProviderConfigStatus(false, string.Empty, relativePath);

            try
            {
                return BuildProviderConfigStatus(true, File.ReadAllText(path), relativePath);
            }
            catch (Exception exception)
            {
                return AICodedbStatusItem.Error("Provider config", "Check failed", exception.Message);
            }
        }

        internal static AICodedbStatusItem BuildProviderConfigStatus(bool exists, string config, string detail)
        {
            if (!exists)
                return AICodedbStatusItem.Warning("Provider config", "Missing", detail);

            var currentSection = string.Empty;
            var flushIntervalCount = 0;
            var flushIntervalValid = false;
            using (var reader = new StringReader(config ?? string.Empty))
            {
                string line;
                while ((line = reader.ReadLine()) != null)
                {
                    var commentIndex = line.IndexOf('#');
                    var content = (commentIndex >= 0 ? line.Substring(0, commentIndex) : line).Trim();
                    if (content.StartsWith("[", StringComparison.Ordinal)
                        && content.EndsWith("]", StringComparison.Ordinal)
                        && content.Length > 2)
                    {
                        currentSection = content.Substring(1, content.Length - 2).Trim();
                        continue;
                    }

                    if (!string.Equals(currentSection, "logging", StringComparison.OrdinalIgnoreCase))
                        continue;

                    var separatorIndex = content.IndexOf('=');
                    if (separatorIndex < 0
                        || !string.Equals(content.Substring(0, separatorIndex).Trim(), "flush_interval_ms", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    flushIntervalCount++;
                    int flushIntervalMilliseconds;
                    flushIntervalValid = int.TryParse(content.Substring(separatorIndex + 1).Trim(), out flushIntervalMilliseconds)
                                         && flushIntervalMilliseconds > 0;
                }
            }

            if (flushIntervalCount != 1 || !flushIntervalValid)
            {
                return AICodedbStatusItem.Warning(
                    "Provider config",
                    "Update Required",
                    detail + " is missing a valid [logging].flush_interval_ms. Use Regenerate.");
            }

            return AICodedbStatusItem.Ok("Provider config", "Found", detail);
        }

        /// <summary>
        /// Builds the status item for a required directory.
        /// </summary>
        /// <param name="label">Status label.</param>
        /// <param name="relativePath">Unity-project-relative directory path.</param>
        private AICodedbStatusItem CreateDirectoryStatus(string label, string relativePath)
        {
            var path = _context.GetProjectPath(relativePath);
            if (Directory.Exists(path))
                return AICodedbStatusItem.Ok(label, "Found", relativePath);

            return AICodedbStatusItem.Warning(label, "Missing", relativePath);
        }

        /// <summary>
        /// Checks that the runtime path stays inside the canonical Unity project root.
        /// </summary>
        private AICodedbStatusItem CreateRuntimeBoundaryStatus(string relativePath)
        {
            var path = _context.GetProjectPath(relativePath);
            return IsInsideProject(path)
                ? AICodedbStatusItem.Ok("Runtime boundary", "Project-local", relativePath)
                : AICodedbStatusItem.Error("Runtime boundary", "Outside project", path);
        }

        private string ResolveRuntimeConfigTemplatePath()
        {
            if (HostGenerationSelection.State == AICodedbHostGenerationState.Current
                || HostGenerationSelection.State == AICodedbHostGenerationState.Previous
                || HostGenerationSelection.State == AICodedbHostGenerationState.DowngradeReviewRequired)
            {
                return AICodedbPaths.NormalizePath(Path.Combine(
                    HostGenerationSelection.RootPath,
                    "codedb-mcp.runtime.example.toml"));
            }
            return _context.GetProjectPath(AICodedbProjectSettings.RuntimeConfigTemplateRelativePath);
        }

        private string ToProjectRelativeDisplayPath(string path)
        {
            var normalizedPath = AICodedbPaths.NormalizePath(path);
            var root = _context.ProjectRoot.TrimEnd('/', '\\');
            var prefix = root + "/";
            return normalizedPath.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                ? normalizedPath.Substring(prefix.Length)
                : normalizedPath;
        }

        private bool IsInsideProject(string path)
        {
            var normalizedPath = AICodedbPaths.NormalizePath(path);
            var root = _context.ProjectRoot.TrimEnd('/', '\\');
            return string.Equals(normalizedPath, root, StringComparison.OrdinalIgnoreCase)
                   || normalizedPath.StartsWith(root + "/", StringComparison.OrdinalIgnoreCase);
        }

        private static AICodedbStatusItem Checking(string label)
        {
            return AICodedbStatusItem.Warning(label, "Checking", "Status is loading in the background.");
        }

        private static AICodedbStatusItem CachedUnknown(
            string label,
            bool showChecking,
            string detail)
        {
            return showChecking
                ? Checking(label)
                : AICodedbStatusItem.Inactive(label, "Not evaluated", detail);
        }

        /// <summary>
        /// Checks that the active default capability profile stays read-only.
        /// </summary>
        private static AICodedbStatusItem CreateToolProfileStatus()
        {
            var profile = AICodedbProjectSettings.DefaultToolProfile;
            if (string.Equals(profile, "Discover Read", StringComparison.Ordinal))
                return AICodedbStatusItem.Ok("Default profile", profile, "Read-only discovery and source lookup.");

            return AICodedbStatusItem.Error("Default profile", profile, "Expected Discover Read.");
        }

    }

    internal readonly struct AICodedbStatusItem
    {
        internal string Label { get; }
        internal AICodedbStatusState State { get; }
        internal string Summary { get; }
        internal string Detail { get; }

        /// <summary>
        /// Creates a single status row for the codedb manager.
        /// </summary>
        /// <param name="label">Status label.</param>
        /// <param name="state">Status severity.</param>
        /// <param name="summary">Short status summary.</param>
        /// <param name="detail">Additional detail or path.</param>
        private AICodedbStatusItem(string label, AICodedbStatusState state, string summary, string detail)
        {
            Label = label;
            State = state;
            Summary = summary;
            Detail = detail;
        }

        /// <summary>
        /// Creates an OK status item.
        /// </summary>
        /// <param name="label">Status label.</param>
        /// <param name="summary">Short status summary.</param>
        /// <param name="detail">Additional detail or path.</param>
        internal static AICodedbStatusItem Ok(string label, string summary, string detail)
        {
            return new AICodedbStatusItem(label, AICodedbStatusState.Ok, summary, detail);
        }

        /// <summary>
        /// Creates a warning status item.
        /// </summary>
        /// <param name="label">Status label.</param>
        /// <param name="summary">Short status summary.</param>
        /// <param name="detail">Additional detail or path.</param>
        internal static AICodedbStatusItem Warning(string label, string summary, string detail)
        {
            return new AICodedbStatusItem(label, AICodedbStatusState.Warning, summary, detail);
        }

        /// <summary>
        /// Creates an error status item.
        /// </summary>
        /// <param name="label">Status label.</param>
        /// <param name="summary">Short status summary.</param>
        /// <param name="detail">Additional detail or path.</param>
        internal static AICodedbStatusItem Error(string label, string summary, string detail)
        {
            return new AICodedbStatusItem(label, AICodedbStatusState.Error, summary, detail);
        }

        internal static AICodedbStatusItem Inactive(string label, string summary, string detail)
        {
            return new AICodedbStatusItem(label, AICodedbStatusState.Inactive, summary, detail);
        }
    }

    internal enum AICodedbStatusState
    {
        Ok,
        Inactive,
        Warning,
        Error
    }
}
