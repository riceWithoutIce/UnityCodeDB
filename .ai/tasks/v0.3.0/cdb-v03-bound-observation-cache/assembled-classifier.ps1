param([string]$Action,[string]$ProjectRoot,[string]$PayloadRoot)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if ($Action -cne 'ObserveIntegration') { throw 'Only observation is authorized.' }
$facts=Get-Content -LiteralPath (Join-Path $ProjectRoot 'assembled-facts.json') -Raw|ConvertFrom-Json
$mode=(Get-Content -LiteralPath (Join-Path $ProjectRoot 'assembled-mode.txt') -Raw).Trim()
. $facts.classifier_source
# The classifier is production. These are declared lower installation/provider
# facts only: no install, machine prerequisite probe, registry or real Provider.
function Get-MaterializerProjectIdentity { param($ProjectRoot) $facts.project_identity }
function Get-InstanceDesiredState { @{DesiredState='INSTALLED';CleanupState='PENDING';StateId=('a'*32)} }
function Get-ValidatedCurrentInstance { @{InstanceId=$facts.instance_id;Generation=@{GenerationId=$facts.generation_id};GenerationDisposition='CURRENT';ActivationEpoch=$facts.activation_epoch} }
function Get-InstanceActivationContractState { @{Operation=@{Attempt=@{OperationId=('b'*32)};Phase='COMMITTED'};Activation=@{Phase='COMMITTED'}} }
function Get-MaterializerMachinePrerequisiteStatus { @{Current=($mode -cne 'missing-prerequisite');Detail='Synthetic missing prerequisite'} }
function Get-InstanceCurrentReadiness {
    if ($mode -ceq 'missing-configuration') {
        return @{Configured=$false;McpAvailable=$false;RuntimeTransitional=$false;Ready=$false;Reason='Synthetic missing configuration';OperationalObservation=$null}
    }
    if ([string]::IsNullOrWhiteSpace($env:RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS)) {
        return @{Configured=$true;McpAvailable=$false;RuntimeTransitional=$false;Ready=$false;Reason='No runtime evaluated';OperationalObservation=$null}
    }
    $r=$env:RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS|ConvertFrom-Json
    $ready=$r.state -ceq 'core_ready'
    @{Configured=($mode -cne 'terminal');McpAvailable=$ready;RuntimeTransitional=($r.state -ceq 'starting');Ready=$ready;
      Reason=$r.detail;OperationalObservation=@{Present=$true;State=$r.state;Json=$env:RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS}}
}
function Get-VersionedInstanceRetirementCleanupState { 'PENDING' }
function Get-InstanceCleanupSchedulingDisposition { 'RetainedOnly' }
$manifest=@{PackageVersion=$facts.package_version;GenerationId=$facts.generation_id;RuntimeContractSha256=$facts.runtime_contract_sha256}
Write-IntegrationObservation -Manifest $manifest -ProjectRoot $ProjectRoot
