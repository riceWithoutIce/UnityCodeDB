# Integration policy lives beside the existing instance transaction engine.
# Observations never grant mutation authority; execute re-enters locked admission.
function Get-IntegrationSelection {
    param($Manifest, [string]$ProjectRoot)
    try { return Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing }
    catch {
        $modernFailure = $_
        # Explicit historical decoder, never runtime admission or a legacy
        # output fallback. A modern malformed pointer fails this exact v1 reader.
        try { $legacy = Get-ValidatedRemoveIntegrationSelection -Manifest $Manifest -ProjectRoot $ProjectRoot -OwnerIdentityVersion 1 -AllowMissing }
        catch { throw $modernFailure }
        if ($null -eq $legacy) { throw $modernFailure }
        return [pscustomobject]@{ InstanceId = $legacy.InstanceId; Generation = [pscustomobject]@{ GenerationId = $legacy.GenerationId }; GenerationDisposition = 'TRUSTED_PREVIOUS'; ActivationEpoch = $null; OwnerIdentityVersion = 1 }
    }
}

function Get-IntegrationObservation {
    param($Manifest, [string]$ProjectRoot)

    $observation = [ordered]@{
        schema_version = 2
        managed_by = 'com.rice.ai-codedb'
        project_identity = (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot)
        target = [ordered]@{ package_version = $Manifest.PackageVersion; generation_id = $Manifest.GenerationId; runtime_contract_sha256 = $Manifest.RuntimeContractSha256 }
        producer_epoch = [guid]::NewGuid().ToString('N')
        observation_id = [guid]::NewGuid().ToString('N')
        revision = 1
        observed_at_utc = [DateTime]::UtcNow.ToString('o')
        selection = $null
        integration = 'UNRESOLVED'
        compatibility = 'UNRESOLVED'
        operation = $null
        runtime = [ordered]@{ state = 'NOT_EVALUATED'; observation_id = $null; observed_at_utc = $null; evidence = $null; reason = 'Runtime not evaluated.' }
        cleanup = [ordered]@{ state = 'PENDING'; disposition = 'Unresolved'; state_id = $null; detail = '' }
        prerequisite = 'Unknown'
        installed = 'Unknown'
        configured = 'Unknown'
        mcp_available = 'Unavailable'
        product_state = 'NeedsAttention'
        plan = 'Blocked'
        allowed_actions = @()
        reason_code = 'INTEGRATION_UNRESOLVED'
        detail = ''
    }
    try {
        $desired = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
        $current = Get-IntegrationSelection -Manifest $Manifest -ProjectRoot $ProjectRoot
        $observation.cleanup.state = $desired.CleanupState
        $observation.cleanup.state_id = $desired.StateId
        if ($null -ne $current) {
            $observation.selection = [ordered]@{ instance_id = $current.InstanceId; generation_id = $current.Generation.GenerationId; activation_epoch = $current.ActivationEpoch }
            $observation.compatibility = $current.GenerationDisposition
        } else { $observation.compatibility = 'NONE' }
        if ($null -ne $current -and $current.GenerationDisposition -ceq 'CURRENT') {
            $contract = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot
            if ($null -eq $contract) { throw 'Selected instance has no authenticated activation authority.' }
            $observation.operation = [ordered]@{
                operation_id = $contract.Operation.Attempt.OperationId
                phase = $contract.Operation.Phase
                activation_committed = ($contract.Activation.Phase -ceq 'COMMITTED')
                backend_terminal = 'NOT_EVALUATED'
                handoff = 'NOT_EVALUATED'
            }
        }

        # Only these authenticated records determine First/Fresh eligibility.
        # Pointer absence alone is never a first-install proof.
        if ($desired.DesiredState -ceq 'UNINSTALLED') {
            if ($null -ne $current) { throw 'Uninstalled desired state conflicts with a selected instance.' }
            $observation.integration = 'UNINSTALLED'
            $observation.product_state = 'Uninstalled'
            $observation.installed = 'Missing'; $observation.configured = 'Missing'
            $observation.plan = 'None'
            $observation.reason_code = 'LOGICALLY_UNINSTALLED'
            $observation.detail = 'CodeDB integration is disabled. Retained cleanup does not restore runtime authority; explicitly Install to create a fresh integration.'
            $observation.allowed_actions = @('Install', 'Remove')
            return $observation
        }
        if ($null -eq $current -and (Test-InstanceFirstInstall -Manifest $Manifest -ProjectRoot $ProjectRoot)) {
            $observation.integration = 'NOT_INTEGRATED'
            $observation.product_state = 'NotIntegrated'
            $observation.installed = 'Missing'; $observation.configured = 'Missing'
            $observation.plan = 'None'
            $observation.cleanup.state = 'COMPLETE'; $observation.cleanup.disposition = 'None'
            $observation.reason_code = 'FIRST_INSTALL_AVAILABLE'
            $observation.detail = 'No CodeDB integration is present. Explicit Install is available.'
            $observation.allowed_actions = @('Install')
            return $observation
        }
        $observation.integration = 'INSTALLED'
        # Historical removal is independent of target runtime and prerequisites.
        # A live runtime may legitimately refuse removal admission. That must
        # not erase authenticated installation facts or their compatibility.
        # The explanation is not a passed preflight; Execute still proves it.
        $observation.allowed_actions = @('Remove')
        if ($null -eq $current) {
            $observation.reason_code = 'UNSELECTED_EFFECTS_REQUIRE_REVIEW'
            $observation.detail = 'Unselected integration effects remain. Review the original command and remove authenticated integration before a fresh Install.'
            return $observation
        }
        if ($current.GenerationDisposition -cne 'CURRENT') {
            $observation.installed = 'Blocked'; $observation.configured = 'Blocked'
            $observation.reason_code = 'MIGRATION_REQUIRED'
            $observation.detail = 'The selected previous generation is retained for diagnostics. Remove CodeDB Integration, then explicitly Install the current Package. Automatic cross-version upgrade is unavailable.'
            return $observation
        }
        $observation.installed = 'Current'
        $prerequisite = Get-MaterializerMachinePrerequisiteStatus -Manifest $Manifest
        $observation.prerequisite = if ($prerequisite.Current) { 'Current' } else { 'Missing' }
        if (-not $prerequisite.Current) {
            $observation.product_state = 'MissingPrerequisite'
            $observation.reason_code = 'MISSING_PREREQUISITE'
            $observation.detail = $prerequisite.Detail
            return $observation
        }
        $readiness = Get-InstanceCurrentReadiness -Manifest $Manifest -ProjectRoot $ProjectRoot -CurrentInstance $current
        $observation.configured = if ($readiness.Configured) { 'Current' } else { 'Missing' }
        $observation.mcp_available = if ($readiness.McpAvailable) { 'Current' } elseif ($readiness.RuntimeTransitional) { 'Pending' } else { 'Unavailable' }
        $observation.runtime.reason = $readiness.Reason
        $observation.detail = $readiness.Reason
        if ($null -ne $readiness.OperationalObservation -and $readiness.OperationalObservation.Present) {
            $operational = $readiness.OperationalObservation
            $observation.runtime.state = if ($readiness.Ready) { 'READY' } elseif ($operational.State -ceq 'starting') { 'STARTING' } elseif ($operational.State -ceq 'stopping') { 'STOPPING' } else { 'UNAVAILABLE' }
            $document = $operational.Json | ConvertFrom-Json
            $observation.runtime.observation_id = $document.observation_id
            $observation.runtime.observed_at_utc = $document.observed_at_utc
            $observation.runtime.evidence = $document
        }
        $cleanup = Get-VersionedInstanceRetirementCleanupState -ProjectRoot $ProjectRoot -Manifest $Manifest
        if ($desired.CleanupState -ceq 'PENDING') { $cleanup = 'PENDING' }
        $observation.cleanup.state = $cleanup
        if ($cleanup -ceq 'PENDING') {
            try { $observation.cleanup.disposition = Get-InstanceCleanupSchedulingDisposition -ProjectRoot $ProjectRoot -Manifest $Manifest -CurrentInstance $current }
            catch { $observation.cleanup.detail = $_.Exception.Message }
        } else { $observation.cleanup.disposition = 'None' }
        if ($readiness.Ready) {
            $observation.product_state = 'Ready'; $observation.plan = 'None'
            $observation.reason_code = 'READY'
            if ($observation.cleanup.disposition -ceq 'RetirementPending') { $observation.plan = 'Retire' }
        } elseif ($readiness.Configured) {
            $observation.product_state = 'Starting'
            $observation.plan = 'RecoverAvailability'
            $observation.reason_code = 'CURRENT_RUNTIME_OBSERVATION_REQUIRED'
        } else {
            $observation.reason_code = 'CONFIGURATION_REQUIRES_REVIEW'
        }
    } catch {
        $observation.integration = 'UNRESOLVED'; $observation.compatibility = 'UNRESOLVED'
        $observation.product_state = 'NeedsAttention'; $observation.plan = 'Blocked'
        $observation.allowed_actions = @()
        $observation.reason_code = 'INTEGRATION_UNRESOLVED'
        $observation.detail = $_.Exception.Message
    }
    return $observation
}

function Write-IntegrationObservation {
    param($Manifest, [string]$ProjectRoot)
    $observation = Get-IntegrationObservation -Manifest $Manifest -ProjectRoot $ProjectRoot
    $observation.allowed_actions = @($observation.allowed_actions | ForEach-Object {
        [ordered]@{ kind = $_; prerequisite = 'EXPLICIT_CONFIRMATION_AND_LOCKED_REVALIDATION'; reason_code = $observation.reason_code }
    })
    Write-Host ('[INTEGRATION_OBSERVATION] ' + ($observation | ConvertTo-Json -Depth 12 -Compress))
}

function Invoke-IntegrationIntent {
    param($Manifest, [string]$ProjectRoot, [string]$Intent, [string]$MarkerPath, [string]$PreflightHandoff = '')
    # This is the common public dispatch. Observation is explanatory, never a
    # durable permission. Each engine entry repeats its ownership checks under
    # the existing project lock and keeps its original operation/receipt.
    if ($Intent -ceq 'Install') {
        Invoke-InstanceConvergence -Manifest $Manifest -ProjectRoot $ProjectRoot -MarkerPath $MarkerPath -ActionName 'Install'
        return
    }
    if ($Intent -cne 'Remove') { throw 'Unknown integration intent.' }
    $observation = Get-IntegrationObservation -Manifest $Manifest -ProjectRoot $ProjectRoot
    if ($observation.integration -ceq 'NOT_INTEGRATED') {
        Set-MaterializerCommandPhase -Phase 'COMPLETE'
        Set-MaterializerCommandOutcome -Outcome 'NO_ACTION_NEEDED' -ReasonCode 'NOT_INTEGRATED' -CleanupState 'COMPLETE' -NextAction 'No action required.'
        return
    }
    $current = Get-IntegrationSelection -Manifest $Manifest -ProjectRoot $ProjectRoot
    if ($null -ne $current -and $current.GenerationDisposition -cne 'CURRENT') {
        $authority = Get-RemoveIntegrationAuthority -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing
        if ($null -eq $authority) { throw 'Historical removal authority could not be authenticated.' }
        if ([string]::IsNullOrWhiteSpace($PreflightHandoff)) {
            $config = Get-RepairMcpConfigPlan -ProjectRoot $ProjectRoot -RemoveManagedKeys -UninstallStateId ([guid]::Empty.ToString('N'))
            $PreflightHandoff = New-RemoveIntegrationPreflightHandoff -Authority $authority -ConfigPlan $config -ProjectRoot $ProjectRoot
        }
        Invoke-RemoveIntegration -Manifest $Manifest -ProjectRoot $ProjectRoot -PreflightHandoff $PreflightHandoff
    } elseif (-not [string]::IsNullOrWhiteSpace($PreflightHandoff)) {
        Invoke-RemoveIntegration -Manifest $Manifest -ProjectRoot $ProjectRoot -PreflightHandoff $PreflightHandoff
    } else {
        Invoke-InstanceUninstall -Manifest $Manifest -ProjectRoot $ProjectRoot -MarkerPath $MarkerPath
    }
}
