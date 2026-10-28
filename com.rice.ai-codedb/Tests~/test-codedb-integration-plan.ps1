#requires -Version 5.1
param([Parameter(Mandatory = $true)][string]$RunRoot)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$package = Split-Path $PSScriptRoot -Parent
$repository = Split-Path $package -Parent
$run = [IO.Path]::GetFullPath($RunRoot)
if (-not $run.StartsWith((Join-Path $repository '.artifacts/tests/') , [StringComparison]::OrdinalIgnoreCase) -or
    (Test-Path -LiteralPath $run)) { throw 'Use a new repository-local receipt directory.' }
$source = Join-Path $package 'Tools~/codedb-integration-control.ps1'
. $source
$script:disposition = 'RetainedOnly'
$script:runtimeReady = $true
$script:desiredState = 'INSTALLED'
function Get-MaterializerProjectIdentity { 'sha256:' + ('a' * 64) }
function Get-InstanceDesiredState { @{ DesiredState = $script:desiredState; CleanupState = 'PENDING'; StateId = ('b' * 32) } }
function Get-ValidatedCurrentInstance { @{ InstanceId = ('c' * 32); Generation = @{ GenerationId = 'poc.52' }; GenerationDisposition = 'CURRENT'; ActivationEpoch = ('d' * 32) } }
function Get-InstanceActivationContractState { @{ Operation = @{ Attempt = @{ OperationId = ('e' * 32) }; Phase = 'COMMITTED' }; Activation = @{ Phase = 'COMMITTED' } } }
function Get-MaterializerMachinePrerequisiteStatus { @{ Current = $true } }
function Get-InstanceCurrentReadiness {
    $observation = if ($script:runtimeReady) { @{ Present = $true; State = 'core_ready'; Json = '{"observation_id":"fixture","observed_at_utc":"2026-10-28T00:00:00Z"}' } } else { $null }
    @{ Configured = $true; McpAvailable = $script:runtimeReady; RuntimeTransitional = $false; Ready = $script:runtimeReady; Reason = 'Synthetic runtime observation'; OperationalObservation = $observation }
}
function Get-VersionedInstanceRetirementCleanupState { 'PENDING' }
function Get-InstanceCleanupSchedulingDisposition {
    if ($script:disposition -eq 'throw') { throw 'Unknown retained evidence' }
    $script:disposition
}
$manifest = @{ PackageVersion = '0.3.0-preview.5'; GenerationId = 'poc.52'; RuntimeContractSha256 = ('f' * 64) }
$checks = [Collections.Generic.List[string]]::new()
function Check($condition, $label) { if (-not $condition) { throw $label }; $checks.Add($label) }
foreach ($disposition in @('RetainedOnly', 'None', 'throw')) {
    $script:disposition = $disposition
    foreach ($pass in 1..3) {
        $observation = Get-IntegrationObservation -Manifest $manifest -ProjectRoot $run
        Check ($observation.product_state -ceq 'Ready' -and $observation.plan -ceq 'None') "ready-$disposition-observation-$pass-no-retirement"
        Check ($observation.operation.activation_committed -and $observation.operation.backend_terminal -ceq 'NOT_EVALUATED' -and $observation.operation.handoff -ceq 'NOT_EVALUATED') "independent-terminal-$disposition-$pass"
    }
}
$script:disposition = 'RetirementPending'
$observation = Get-IntegrationObservation -Manifest $manifest -ProjectRoot $run
Check ($observation.product_state -ceq 'Ready' -and $observation.plan -ceq 'Retire') 'authenticated-automatic-retirement-separate-from-readiness'
$script:runtimeReady = $false
$observation = Get-IntegrationObservation -Manifest $manifest -ProjectRoot $run
Check ($observation.runtime.state -ceq 'NOT_EVALUATED' -and $observation.plan -ceq 'RecoverAvailability' -and $observation.operation.activation_committed) 'missing-runtime-preserves-install-commit'
$script:desiredState = 'UNINSTALLED'
$observation = Get-IntegrationObservation -Manifest $manifest -ProjectRoot $run
Check ($observation.integration -ceq 'UNRESOLVED' -and $observation.plan -ceq 'Blocked' -and $observation.allowed_actions.Count -eq 0) 'contradictory-selected-uninstalled-rejects'
New-Item -ItemType Directory -Path $run | Out-Null
@{status='PASS';evidence='HARNESS';checks=@($checks);source_sha256=(Get-FileHash -LiteralPath $source).Hash.ToLowerInvariant();dependency_facts='synthetic';unity=0;real_mcp=0} |
    ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $run 'result.json') -Encoding UTF8
Write-Output ('PASS integration-plan checks=' + $checks.Count)
