#requires -Version 5.1

[CmdletBinding()]
param([string]$ExecutionBinding)

Set-StrictMode -Version Latest
. "$PSScriptRoot\codedb-project-common.ps1"
. (Join-Path $PSScriptRoot '..\shared\codedb-mcp-registration-contract.ps1')

$context = Get-ProjectCodedbContext -ExecutionBinding $ExecutionBinding

Assert-CodedbUnityProject -Context $context
New-ProjectCodedbRuntime -Context $context
Test-ProjectCodedbRuntimeFileOperations -Context $context
$providerPaths = Assert-ProjectCodedbProviderFiles -Context $context
if (-not (Test-Path -LiteralPath $context.WrapperScriptPath -PathType Leaf)) {
    throw "Missing wrapper script: $(ConvertTo-CodedbProjectRelativePath -Context $context -Path $context.WrapperScriptPath)"
}

$draft = [ordered]@{
    name = $context.ProviderName
    cwd = $context.UnityRoot
    command = "node"
    args = @(
        $context.WrapperScriptPath,
        "--root",
        $context.UnityRoot
    )
    defaultProfile = "Discover Read"
    registrationPolicy = "manual-review-only"
    registrationScope = "workspace-local-project-level-preferred"
    globalFallback = "temporary-smoke-fallback-only"
}

$relativeExePath = ConvertTo-CodedbDisplayPath -Context $context -Path $providerPaths.ExecutablePath
$relativeConfigPath = ConvertTo-CodedbProjectRelativePath -Context $context -Path $providerPaths.ConfigPath
$relativeWrapperPath = ConvertTo-CodedbProjectRelativePath -Context $context -Path $context.WrapperScriptPath
$projectConfigPath = ".codex/config.toml"
$workingDirectoryValue = ConvertTo-CodedbMcpWorkingDirectoryValue -ProjectRoot $context.UnityRoot
$projectConfigDraft = @"
[mcp_servers.$($context.ProviderName)]
command = "node"
cwd = $workingDirectoryValue
args = ["$relativeWrapperPath", "--root", "."]
startup_timeout_sec = 120
"@

Write-Host "$($context.ProviderName) MCP registration draft"
Write-Host "Status: review draft only; no MCP client configuration was written."
Write-Host ""
Write-Host "Review gates passed:"
Write-Host "- Unity project CodeDB markers found."
Write-Host "- Runtime create/rename/delete probe passed."
Write-Host "- Machine Provider executable and manifest are verified at $relativeExePath."
Write-Host "- Provider config exists at $relativeConfigPath."
Write-Host "- Wrapper script exists at $relativeWrapperPath."
Write-Host ""
Write-Host "Policy:"
Write-Host "- Server name must be $($context.ProviderName)."
Write-Host "- Formal registration must prefer a workspace-local/project-level MCP configuration."
Write-Host "- User-level or global MCP registration is temporary smoke fallback only after project-level registration is unavailable or insufficient."
Write-Host "- Default first-use profile is Discover Read."
Write-Host "- Wrapper registration exposes only the approved Discover Read tool surface."
Write-Host "- Do not enable write, shell, remote, memory, cross-project, or broad export tools by default."
Write-Host "- Do not commit this printed draft if it contains machine-local absolute paths."
Write-Host ""
Write-Host "Workspace-local/project-level Codex draft:"
Write-Host "- Target file: $projectConfigPath"
Write-Host "- cwd is generated from this Unity project root. Regenerate after moving the project."
Write-Host "- This generated snippet contains a machine-local cwd; do not commit it as a portable template."
Write-Host $projectConfigDraft
Write-Host ""
Write-Host "Machine-local review draft:"
$draft | ConvertTo-Json -Depth 4
