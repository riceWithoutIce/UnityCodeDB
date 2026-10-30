"""Record source anchors/hashes only; never discovers a consumer or runtime root."""
import hashlib
import json
from pathlib import Path

TASK = Path(__file__).resolve().parent
REPO = TASK.parents[3]
entries = [
    ("locator-csharp", "Editor/AICodedbControlContract.cs", "internal static string GetSupervisorRuntimePath(", "A", "C# path locator", "Currently uses contract namespace; return validated project-level authority root."),
    ("launcher", "Editor/AICodedbSupervisorLauncher.cs", "internal static Task<AICodedbCommandResult> EnsureStartedAsync(", "A", "Supervisor launch", "Package contract currently selects runtime path; separate root location from binding admission."),
    ("bridge", "Editor/AICodedbSupervisorBridge.cs", "private static SupervisorRuntimeIdentity ReadSupervisorRuntimeIdentity(", "A/C", "Authenticated bridge", "Currently validates old runtime/state identity; consume one locator and new publication schema."),
    ("editor-lease", "Editor/AICodedbEditorLifecycle.cs", "internal static bool TryGetCurrentEditorLeaseIdentity(", "B", "Editor lease identity", "Move lease eligibility aggregation to Supervisor; retain real Editor lease producer responsibility."),
    ("editor-observation", "Editor/AICodedbEditorLifecycle.cs", "result = attempt.RunRead(() => AICodedbHostPayloadMaterializer.ObserveIntegration(", "B", "Integration observation", "Currently runs materializer/classifier from lifecycle; share admitted observation producer and source revision."),
    ("manager-read", "Editor/AICodedbManagerWindow.cs", "internal static AICodedbManagerStatusBoundary Capture(", "C", "Manager observation boundary", "Currently captures contract-specific runtime and display boundary; attach/read/subscribe consume published snapshot."),
    ("migration-store", "Editor/AICodedbControlContract.cs", "internal static class AICodedbControlContractMigrationStore", "A", "Explicit migration classification", "Existing code knows current, versioned v1 and legacy fixed roots; normal reads must not fall back to them."),
    ("supervisor-locator", "Tools~/codedb-project-supervisor.mjs", "function getSupervisorRuntimePath(projectRoot, controlContract)", "A", "Node root locator", "Currently constructs control/contracts/<id>/v<version>/supervisor; remove contract from root selection."),
    ("supervisor-publication", "Tools~/codedb-project-supervisor.mjs", "async function runDaemon(raw)", "A/B/C", "Sole authority and publication writer", "Current mutable state/dispatch must adopt producer registration, one publication commit and isolated disk work."),
    ("coordinator-start", "Tools~/codedb-project-supervisor.mjs", "async function ensureCoordinator(context, operation = null)", "B", "Coordinator startup and callback", "Bind admission/execution records and Supervisor-issued producer epoch; no callback may select another root."),
    ("stable-wrapper", "Payload~/AIWork/codedb/wrapper/codedb-project-wrapper.mjs", "function resolveSelectedInstance(unityRoot)", "A/D", "MCP stable entry", "Currently selects and launches a generation worker; add project-root locator and current authority admission without consumer-specific copies."),
    ("mcp-query", "Payload~/Generations/poc.52/wrapper/codedb-project-instance-worker.mjs", "async function invokeProviderTool(name, args, timing)", "D", "MCP query/refresh route", "Currently reads effective lifecycle and routes to Coordinator; route admission through project authority with current Editor eligibility."),
    ("mcp-lease", "Payload~/Generations/poc.52/wrapper/codedb-project-instance-worker.mjs", "function acquireInstanceLifetimeLease()", "D", "MCP attach/heartbeat/detach", "Current instance lifetime lease protects files, but does not grant no-Unity service eligibility; add bounded client attachment."),
    ("coordinator-fact", "Payload~/Generations/poc.52/coordinator/codedb-watch-coordinator.mjs", "function sanitizeStatus(state)", "B", "Coordinator source projection", "Map actual owned component/query facts to exact source content; do not publish integration Ready."),
    ("activation-records", "Tools~/codedb-instance-engine.ps1", "function Get-InstanceActivationContractPaths {", "A/B", "Activation/journal paths", "Keep contract-scoped activation/journals, separate their Supervisor authority path from contract root."),
    ("observation-owner", "Tools~/codedb-integration-control.ps1", "function Get-IntegrationObservation {", "B", "Observation input materialization", "Current invocation creates a new producer GUID/revision 1; map actual checks to the admitted shared source, no fabricated revisions."),
    ("removal-current", "Tools~/codedb-instance-engine.ps1", "function Get-CurrentProjectRemovalAuthority {", "A/B", "Current uninstall admission", "Keep selected instance/activation/journal checks, obtain project authority separately and bind this operation preflight."),
    ("removal-history", "Tools~/materialize-codedb-host-payload.ps1", "function Get-RemoveIntegrationAuthority {", "A/B", "Legacy removal/classification", "Currently enumerates VERSIONED_V1/V2/LEGACY_FIXED authorities; confine historical decoders to explicit migration/retirement."),
    ("install-admission", "Editor/AICodedbInstallAdmission.cs", "var runtime = AICodedbSupervisorLauncher.GetSupervisorRuntimePath(", "A/B", "Install admission evidence", "Use same locator and new identity/publication gates; do not treat old state/lock pair as new success."),
    ("terminal-evidence", "Editor/AICodedbSupervisorTerminalEvidence.cs", "var runtime = AICodedbSupervisorLauncher.GetSupervisorRuntimePath(", "A/B", "Operation terminal evidence", "Consume exact current operation/journal references without reviving obsolete root/state formats."),
]
records = []
for key, relative, anchor, stage, role, gap in entries:
    source = REPO / "com.rice.ai-codedb" / relative
    raw = source.read_bytes()
    lines = raw.decode("utf-8-sig").splitlines()
    hits = [i + 1 for i, line in enumerate(lines) if anchor in line]
    assert len(hits) == 1, (relative, anchor, hits)
    records.append(dict(id=key, source="com.rice.ai-codedb/" + relative, anchor=anchor, line=hits[0],
        sha256=hashlib.sha256(raw).hexdigest(), slice=stage, role=role, current_gap=gap,
        target_authority_relative_path="AIWork/.runtime/codedb/control/supervisor",
        actual_new_call_chain="NOT_IMPLEMENTED", runtime_scenarios="NOT_RUN"))
report = dict(status="STATIC_ENTRY_ANCHORS_VERIFIED / MIGRATION_BEHAVIOR_NOT_RUN", entries=records,
              scope="Package source and poc.52 baseline only; no consumer/runtime enumeration or mutation")
(TASK / "control-root.entry-map.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps(dict(status="STATIC_ENTRY_ANCHORS_VERIFIED", entries=len(records))))
