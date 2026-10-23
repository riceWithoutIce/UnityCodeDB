#requires -Version 5.1
# Task-local prerequisite observation only; no export or environment writes.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$command = $null
$discoveryError = $null
try {
    $command = Get-Command Get-FileHash -ErrorAction Stop
} catch {
    $discoveryError = $_.Exception.Message
}

$utilityRoot = Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility'
$manifestPath = [IO.Path]::GetFullPath((Join-Path $utilityRoot 'Microsoft.PowerShell.Utility.psd1'))
$implementationPath = [IO.Path]::GetFullPath((Join-Path $utilityRoot 'Microsoft.PowerShell.Utility.psm1'))
$commandType = $null
$moduleName = $null
$modulePath = $null
$moduleVersion = $null
if ($null -ne $command) {
    $commandType = $command.CommandType.ToString()
    if ($null -ne $command.Module) {
        $moduleName = $command.Module.Name
        $modulePath = $command.Module.Path
        $moduleVersion = $command.Module.Version.ToString()
    }
}

# Retain observed values before any source-admission decision, including failure.
[ordered]@{
    schema_version = 1
    phase = 'COMMAND_SOURCE_OBSERVATION'
    edition = $PSVersionTable.PSEdition
    powershell_version = $PSVersionTable.PSVersion.ToString()
    command_visible = ($null -ne $command)
    command_type = $commandType
    module_name = $moduleName
    module_path = $modulePath
    module_version = $moduleVersion
    expected_manifest_path = $manifestPath
    expected_implementation_path = $implementationPath
    discovery_error = $discoveryError
} | ConvertTo-Json -Depth 3 -Compress | Write-Output

$systemUtilityPath = $false
if (-not [string]::IsNullOrWhiteSpace($modulePath)) {
    $actualPath = [IO.Path]::GetFullPath($modulePath)
    $systemUtilityPath = (
        [string]::Equals($actualPath, $manifestPath, [StringComparison]::OrdinalIgnoreCase) -or
        [string]::Equals($actualPath, $implementationPath, [StringComparison]::OrdinalIgnoreCase)
    )
}
$accepted = (
    $PSVersionTable.PSEdition -eq 'Desktop' -and
    $commandType -eq 'Function' -and
    $moduleName -eq 'Microsoft.PowerShell.Utility' -and
    $systemUtilityPath
)
$status = if ($accepted) { 'PASS' } else { 'FAILED_STOPPED' }
[ordered]@{
    schema_version = 1
    phase = 'COMMAND_SOURCE_RESULT'
    status = $status
    exporter_invocations = 0
} | ConvertTo-Json -Compress | Write-Output
if (-not $accepted) { exit 1 }
exit 0
