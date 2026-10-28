#requires -Version 5.1

$script:InstanceSchemaVersion = 1
$script:InstanceControlRelativePath = "AIWork/.runtime/codedb/control"
$script:InstanceCurrentRelativePath = "$($script:InstanceControlRelativePath)/current-instance.json"
$script:InstanceLastKnownGoodRelativePath = "$($script:InstanceControlRelativePath)/last-known-good-instance.json"
$script:InstanceDesiredStateRelativePath = "$($script:InstanceControlRelativePath)/desired-state.json"
$script:InstanceOperationRelativePath = "$($script:InstanceControlRelativePath)/operation.json"
$script:InstanceOperationsRelativePath = "$($script:InstanceControlRelativePath)/operations"
$script:InstanceRetiredRelativePath = "$($script:InstanceControlRelativePath)/retired-instances"
$script:InstanceRemovalIntentsRelativePath = "$($script:InstanceControlRelativePath)/removal-intents"
$script:InstancesRelativePath = "AIWork/.runtime/codedb/instances"
$script:InstanceWorkerRelativePath = "wrapper/codedb-project-instance-worker.mjs"
$script:InstanceAvailabilityRelativePath = "logs/mcp-availability.json"
$script:InstanceRetiringFileName = "retiring.json"
$script:InstanceLeaseDirectoryName = "leases"
$script:InstanceAllowedDirectories = @("config", "index", "adapter", "watch", "leases", "logs", "tmp")
$script:InstanceOptionalDirectories = @("leases")
$script:InstanceControlContractSchemaVersion = 1
$script:InstanceOwnerIdentityVersion = 2
$script:InstanceActivationRecordSchemaVersion = 1
$script:InstanceActivationOperationSchemaVersion = 1
$script:InstanceRetirementIntentSchemaVersion = 1
$script:InstanceActivationRecordMaximumBytes = 64 * 1024
$script:InstanceActivationOperationMaximumBytes = 1024 * 1024
$script:InstanceRetirementIntentMaximumBytes = 128 * 1024
$script:InstanceContractNamespaceRelativePath = "$($script:InstanceControlRelativePath)/contracts"
$script:SupervisorOperationalReadinessEnvironmentVariable = "RICE_CODEDB_SUPERVISOR_OPERATIONAL_READINESS"
$script:SupervisorOperationalReadinessSchemaVersion = 1
$script:SupervisorOperationalReadinessMaximumBytes = 32 * 1024
$script:SupervisorOperationalReadinessMaximumAge = [TimeSpan]::FromMinutes(20)

function Assert-InstanceJsonFieldAllowlist {
    param(
        [AllowNull()]$Object,
        [Parameter(Mandatory = $true)][string[]]$Fields,
        [Parameter(Mandatory = $true)][string]$Label
    )

    $null = Assert-JsonObject -Value $Object -Label $Label
    $allowed = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($field in $Fields) { $null = $allowed.Add($field) }
    $properties = @($Object.PSObject.Properties)
    if ($properties.Count -ne $allowed.Count) {
        throw "$Label does not contain the exact field set."
    }
    foreach ($property in $properties) {
        if (-not $allowed.Contains($property.Name)) {
            throw "$Label contains an unsupported field: $($property.Name)"
        }
    }
}

function Assert-InstanceLowercaseSha256 {
    param(
        [AllowNull()]$Value,
        [Parameter(Mandatory = $true)][string]$Label,
        [switch]$AllowNull
    )

    if ($AllowNull -and $null -eq $Value) { return $null }
    if ($null -eq $Value -or $Value -cnotmatch '^[0-9a-f]{64}$') {
        throw "$Label must be a lowercase SHA-256."
    }
    return $Value
}

function Assert-InstanceAttemptId {
    param(
        [AllowNull()][string]$Value,
        [Parameter(Mandatory = $true)][string]$Label
    )

    if ($null -eq $Value -or $Value -cnotmatch '^[0-9a-f]{32}$') {
        throw "$Label must be a lowercase 32-hex identity."
    }
    return $Value
}

function Assert-InstanceUtcTimestamp {
    param(
        [AllowNull()][string]$Value,
        [Parameter(Mandatory = $true)][string]$Label
    )

    [DateTimeOffset]$parsed = [DateTimeOffset]::MinValue
    if ([string]::IsNullOrWhiteSpace($Value) -or
        -not [DateTimeOffset]::TryParse(
            $Value,
            [Globalization.CultureInfo]::InvariantCulture,
            [Globalization.DateTimeStyles]::RoundtripKind,
            [ref]$parsed) -or
        $parsed.Offset -ne [TimeSpan]::Zero) {
        throw "$Label must be an unambiguous UTC timestamp."
    }
    return $Value
}

function Read-InstanceControlContractIdentity {
    param([Parameter(Mandatory = $true)]$ManifestDocument)

    $property = Get-ExactJsonProperty -Object $ManifestDocument -Name "control_contract" -Label "payload manifest"
    if ($null -eq $property) {
        throw "Payload manifest is missing required property: control_contract"
    }
    $document = Assert-JsonObject -Value $property.Value -Label "payload control contract"
    Assert-InstanceJsonFieldAllowlist `
        -Object $document `
        -Fields @("id", "version", "schema_version", "sha256") `
        -Label "payload control contract"
    $id = Get-RequiredJsonString -Object $document -Name "id" -Label "payload control contract"
    $version = Get-RequiredJsonInt32 -Object $document -Name "version" -Label "payload control contract"
    $schemaVersion = Get-RequiredJsonInt32 -Object $document -Name "schema_version" -Label "payload control contract"
    $sha256 = Get-RequiredJsonString -Object $document -Name "sha256" -Label "payload control contract"
    if ($id -cnotmatch '^[A-Za-z0-9._-]{1,64}$' -or
        $version -ne $script:InstanceOwnerIdentityVersion -or
        $schemaVersion -ne $script:InstanceControlContractSchemaVersion) {
        throw "Payload control contract identity is invalid."
    }
    $null = Assert-InstanceLowercaseSha256 -Value $sha256 -Label "payload control contract sha256"
    $canonicalIdentity = @(
        $script:ManagedBy,
        "control-contract",
        $id,
        $version.ToString([Globalization.CultureInfo]::InvariantCulture),
        $schemaVersion.ToString([Globalization.CultureInfo]::InvariantCulture)
    ) -join "`n"
    $expectedSha256 = Get-TextSha256 -Text $canonicalIdentity
    if (-not [string]::Equals($sha256, $expectedSha256, [StringComparison]::Ordinal)) {
        throw "Payload control contract identity hash is invalid."
    }
    return [pscustomobject]@{
        Id = $id
        Version = $version
        SchemaVersion = $schemaVersion
        Sha256 = $sha256
        CanonicalIdentity = $canonicalIdentity
    }
}

function Assert-InstanceControlContractIdentity {
    param([Parameter(Mandatory = $true)]$ControlContract)

    $id = [string]$ControlContract.Id
    $version = [int]$ControlContract.Version
    $schemaVersion = [int]$ControlContract.SchemaVersion
    $sha256 = [string]$ControlContract.Sha256
    if ($id -cnotmatch '^[A-Za-z0-9._-]{1,64}$' -or
        $version -le 0 -or
        $schemaVersion -ne $script:InstanceControlContractSchemaVersion) {
        throw "Control contract identity is invalid."
    }
    $null = Assert-InstanceLowercaseSha256 -Value $sha256 -Label "control contract sha256"
    $canonicalIdentity = @(
        $script:ManagedBy,
        "control-contract",
        $id,
        $version.ToString([Globalization.CultureInfo]::InvariantCulture),
        $schemaVersion.ToString([Globalization.CultureInfo]::InvariantCulture)
    ) -join "`n"
    if (-not [string]::Equals((Get-TextSha256 -Text $canonicalIdentity), $sha256, [StringComparison]::Ordinal)) {
        throw "Control contract identity hash is invalid."
    }
    return $ControlContract
}

function ConvertTo-InstanceControlContractDocument {
    param([Parameter(Mandatory = $true)]$ControlContract)

    $null = Assert-InstanceControlContractIdentity -ControlContract $ControlContract
    return [pscustomobject][ordered]@{
        id = [string]$ControlContract.Id
        version = [int64]$ControlContract.Version
        schema_version = [int64]$ControlContract.SchemaVersion
        sha256 = [string]$ControlContract.Sha256
    }
}

function Get-InstanceActivationContractPaths {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$ControlContract,
        [Parameter(Mandatory = $true)][string]$OperationId
    )

    $null = Assert-InstanceControlContractIdentity -ControlContract $ControlContract
    $null = Assert-InstanceAttemptId -Value $OperationId -Label "operation_id"
    $fullProjectRoot = [System.IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\', '/')
    if (-not (Test-Path -LiteralPath $fullProjectRoot -PathType Container)) {
        throw "Activation contract project root is unavailable: $fullProjectRoot"
    }
    Assert-NoReparsePoint -Path $fullProjectRoot -Root $fullProjectRoot -Label "activation contract project root"
    $versionText = $ControlContract.Version.ToString([Globalization.CultureInfo]::InvariantCulture)
    $contractRootRelativePath = "$($script:InstanceContractNamespaceRelativePath)/$($ControlContract.Id)/v$versionText"
    $activationRelativePath = "$contractRootRelativePath/activation.json"
    $operationRelativePath = "$contractRootRelativePath/operation.json"
    $operationsRelativePath = "$contractRootRelativePath/operations"
    $operationRootRelativePath = "$operationsRelativePath/$OperationId"
    $retirementsRelativePath = "$contractRootRelativePath/retirements"
    $retirementIntentRelativePath = "$retirementsRelativePath/$OperationId.json"
    $supervisorRelativePath = "$contractRootRelativePath/supervisor"
    $contractRoot = Get-InstanceProjectPath -ProjectRoot $fullProjectRoot -RelativePath $contractRootRelativePath -Label "activation contract root"
    $activationPath = Get-InstanceProjectPath -ProjectRoot $fullProjectRoot -RelativePath $activationRelativePath -Label "activation record"
    $operationPath = Get-InstanceProjectPath -ProjectRoot $fullProjectRoot -RelativePath $operationRelativePath -Label "activation operation journal"
    $operationRoot = Get-InstanceProjectPath -ProjectRoot $fullProjectRoot -RelativePath $operationRootRelativePath -Label "activation operation root"
    $retirementIntentPath = Get-InstanceProjectPath -ProjectRoot $fullProjectRoot -RelativePath $retirementIntentRelativePath -Label "instance retirement intent"
    $supervisorRoot = Get-InstanceProjectPath -ProjectRoot $fullProjectRoot -RelativePath $supervisorRelativePath -Label "Supervisor contract root"
    return [pscustomobject]@{
        ContractRootRelativePath = $contractRootRelativePath
        ActivationRelativePath = $activationRelativePath
        OperationRelativePath = $operationRelativePath
        OperationsRelativePath = $operationsRelativePath
        OperationRootRelativePath = $operationRootRelativePath
        RetirementsRelativePath = $retirementsRelativePath
        RetirementIntentRelativePath = $retirementIntentRelativePath
        SupervisorRelativePath = $supervisorRelativePath
        ContractRoot = $contractRoot
        ActivationPath = $activationPath
        OperationPath = $operationPath
        OperationRoot = $operationRoot
        RetirementIntentPath = $retirementIntentPath
        SupervisorRoot = $supervisorRoot
    }
}

function New-InstanceActivationAttemptIdentity {
    $activationEpoch = [guid]::NewGuid().ToString("N")
    do { $operationId = [guid]::NewGuid().ToString("N") } while ($operationId -ceq $activationEpoch)
    return [pscustomobject]@{ ActivationEpoch = $activationEpoch; OperationId = $operationId }
}

function Assert-InstanceActivationAttemptIdentity {
    param([Parameter(Mandatory = $true)]$Attempt)

    $activationEpoch = Assert-InstanceAttemptId -Value ([string]$Attempt.ActivationEpoch) -Label "activation_epoch"
    $operationId = Assert-InstanceAttemptId -Value ([string]$Attempt.OperationId) -Label "operation_id"
    if ([string]::Equals($activationEpoch, $operationId, [StringComparison]::Ordinal)) {
        throw "activation_epoch and operation_id must be distinct."
    }
    return $Attempt
}

function New-InstanceActivationEvidence {
    param(
        [Parameter(Mandatory = $true)][string]$InstanceId,
        [Parameter(Mandatory = $true)][string]$GenerationId,
        [Parameter(Mandatory = $true)][string]$InstanceManifestSha256,
        [Parameter(Mandatory = $true)][string]$GenerationManifestSha256,
        [Parameter(Mandatory = $true)][ValidateSet("CURRENT", "TRUSTED_PREVIOUS", "NEWER", "SEQUENCE_COLLISION", "INVALID")][string]$GenerationDisposition
    )

    if ($InstanceId -cnotmatch '^[0-9a-f]{32}$') { throw "Activation instance_id is invalid." }
    if ($GenerationId -cnotmatch '^[A-Za-z0-9._-]{1,64}$') { throw "Activation generation_id is invalid." }
    $null = Assert-InstanceLowercaseSha256 -Value $InstanceManifestSha256 -Label "activation instance manifest hash"
    $null = Assert-InstanceLowercaseSha256 -Value $GenerationManifestSha256 -Label "activation generation manifest hash"
    return [pscustomobject][ordered]@{
        instance_id = $InstanceId
        generation_id = $GenerationId
        instance_manifest_sha256 = $InstanceManifestSha256
        generation_manifest_sha256 = $GenerationManifestSha256
        generation_disposition = $GenerationDisposition
    }
}

function Read-InstanceActivationEvidenceDocument {
    param(
        [AllowNull()]$Document,
        [Parameter(Mandatory = $true)][string]$Label,
        [switch]$AllowNull
    )

    if ($AllowNull -and $null -eq $Document) { return $null }
    Assert-InstanceJsonFieldAllowlist `
        -Object $Document `
        -Fields @("instance_id", "generation_id", "instance_manifest_sha256", "generation_manifest_sha256", "generation_disposition") `
        -Label $Label
    $instanceId = Get-RequiredJsonString -Object $Document -Name "instance_id" -Label $Label
    $generationId = Get-RequiredJsonString -Object $Document -Name "generation_id" -Label $Label
    $instanceManifestSha256 = Get-RequiredJsonString -Object $Document -Name "instance_manifest_sha256" -Label $Label
    $generationManifestSha256 = Get-RequiredJsonString -Object $Document -Name "generation_manifest_sha256" -Label $Label
    $disposition = Get-RequiredJsonString -Object $Document -Name "generation_disposition" -Label $Label
    return New-InstanceActivationEvidence `
        -InstanceId $instanceId `
        -GenerationId $generationId `
        -InstanceManifestSha256 $instanceManifestSha256 `
        -GenerationManifestSha256 $generationManifestSha256 `
        -GenerationDisposition $disposition
}

function Test-InstanceActivationEvidenceEqual {
    param(
        [AllowNull()]$Left,
        [AllowNull()]$Right
    )

    if ($null -eq $Left -or $null -eq $Right) { return $null -eq $Left -and $null -eq $Right }
    return [string]::Equals([string]$Left.instance_id, [string]$Right.instance_id, [StringComparison]::Ordinal) -and
        [string]::Equals([string]$Left.generation_id, [string]$Right.generation_id, [StringComparison]::Ordinal) -and
        [string]::Equals([string]$Left.instance_manifest_sha256, [string]$Right.instance_manifest_sha256, [StringComparison]::Ordinal) -and
        [string]::Equals([string]$Left.generation_manifest_sha256, [string]$Right.generation_manifest_sha256, [StringComparison]::Ordinal) -and
        [string]::Equals([string]$Left.generation_disposition, [string]$Right.generation_disposition, [StringComparison]::Ordinal)
}

function New-InstanceRetirementIntentDocument {
    param(
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)]$Attempt,
        [Parameter(Mandatory = $true)]$SelectedInstance,
        [Parameter(Mandatory = $true)]$RetiredInstance,
        [string]$TimestampUtc = [DateTime]::UtcNow.ToString("o")
    )

    $null = Assert-InstanceActivationAttemptIdentity -Attempt $Attempt
    $selected = Read-InstanceActivationEvidenceDocument -Document $SelectedInstance -Label "retirement selected instance"
    $retired = Read-InstanceActivationEvidenceDocument -Document $RetiredInstance -Label "retirement retired instance"
    Assert-InstanceActivationRoleSemantics -Context $Context -Candidate $selected -Current $selected -LastKnownGood $null -PublicationPhase COMMITTED
    if ($retired.generation_disposition -cnotin @("CURRENT", "TRUSTED_PREVIOUS") -or
        [string]::Equals([string]$selected.instance_id, [string]$retired.instance_id, [StringComparison]::Ordinal)) {
        throw "Retirement intent does not identify a distinct trusted previous instance."
    }
    $null = Assert-InstanceUtcTimestamp -Value $TimestampUtc -Label "retirement intent timestamp"
    return [pscustomobject][ordered]@{
        schema_version = [int64]$script:InstanceRetirementIntentSchemaVersion
        managed_by = $script:ManagedBy
        control_contract = ConvertTo-InstanceControlContractDocument -ControlContract $Context.ControlContract
        runtime_contract_sha256 = [string]$Context.RuntimeContractSha256
        project_root = [string]$Context.ProjectRoot
        project_identity = [string]$Context.ProjectIdentity
        activation_epoch = [string]$Attempt.ActivationEpoch
        operation_id = [string]$Attempt.OperationId
        selected_instance = $selected
        retired_instance = $retired
        created_at_utc = $TimestampUtc
    }
}

function Assert-InstanceRetirementIntentDocument {
    param(
        [Parameter(Mandatory = $true)]$Document,
        [Parameter(Mandatory = $true)]$Context
    )

    $label = "instance retirement intent"
    Assert-InstanceJsonFieldAllowlist `
        -Object $Document `
        -Fields @("schema_version", "managed_by", "control_contract", "runtime_contract_sha256", "project_root", "project_identity", "activation_epoch", "operation_id", "selected_instance", "retired_instance", "created_at_utc") `
        -Label $label
    if ((Get-RequiredJsonInt32 -Object $Document -Name "schema_version" -Label $label) -ne $script:InstanceRetirementIntentSchemaVersion -or
        -not [string]::Equals((Get-RequiredJsonString -Object $Document -Name "managed_by" -Label $label), $script:ManagedBy, [StringComparison]::Ordinal)) {
        throw "Instance retirement intent schema or owner is invalid."
    }
    Assert-InstanceActivationContractDocumentContext -Document $Document -Context $Context -Label $label
    $attempt = [pscustomobject]@{
        ActivationEpoch = Get-RequiredJsonString -Object $Document -Name "activation_epoch" -Label $label
        OperationId = Get-RequiredJsonString -Object $Document -Name "operation_id" -Label $label
    }
    $null = Assert-InstanceActivationAttemptIdentity -Attempt $attempt
    if (-not [string]::Equals([string]$attempt.OperationId, [string]$Context.Paths.RetirementIntentRelativePath.Split('/')[-1].Replace('.json', ''), [StringComparison]::Ordinal)) {
        throw "Instance retirement intent does not match its derived operation path."
    }
    $selected = Read-InstanceActivationEvidenceDocument -Document (Get-RequiredJsonPropertyValue -Object $Document -Name "selected_instance" -Label $label) -Label "retirement selected instance"
    $retired = Read-InstanceActivationEvidenceDocument -Document (Get-RequiredJsonPropertyValue -Object $Document -Name "retired_instance" -Label $label) -Label "retirement retired instance"
    Assert-InstanceActivationRoleSemantics -Context $Context -Candidate $selected -Current $selected -LastKnownGood $null -PublicationPhase COMMITTED
    if ($retired.generation_disposition -cnotin @("CURRENT", "TRUSTED_PREVIOUS") -or
        [string]::Equals([string]$selected.instance_id, [string]$retired.instance_id, [StringComparison]::Ordinal)) {
        throw "Retirement intent does not identify a distinct trusted previous instance."
    }
    $timestamp = Assert-InstanceUtcTimestamp -Value (Get-RequiredJsonString -Object $Document -Name "created_at_utc" -Label $label) -Label "retirement intent timestamp"
    return [pscustomobject]@{
        Document = $Document
        Attempt = $attempt
        SelectedInstance = $selected
        RetiredInstance = $retired
        TimestampUtc = $timestamp
    }
}

function Read-InstanceRetirementIntent {
    param([Parameter(Mandatory = $true)]$Context)

    $path = [string]$Context.Paths.RetirementIntentPath
    Assert-NoReparsePoint -Path $path -Root $Context.ProjectRoot -Label "instance retirement intent"
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Instance retirement intent is missing or not a regular file."
    }
    $json = Read-BoundedJsonDocument -Path $path -Label "instance retirement intent" -MaximumBytes $script:InstanceRetirementIntentMaximumBytes
    $validated = Assert-InstanceRetirementIntentDocument -Document $json.Document -Context $Context
    $validated | Add-Member -NotePropertyName Path -NotePropertyValue $path
    $validated | Add-Member -NotePropertyName RelativePath -NotePropertyValue ([string]$Context.Paths.RetirementIntentRelativePath)
    $validated | Add-Member -NotePropertyName Sha256 -NotePropertyValue $json.Sha256
    $validated | Add-Member -NotePropertyName Text -NotePropertyValue $json.Text
    return $validated
}

function Assert-InstanceActivationRoleSemantics {
    param(
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)]$Candidate,
        [AllowNull()]$Current,
        [AllowNull()]$LastKnownGood,
        [AllowNull()][string]$PublicationPhase
    )

    if (-not [string]::Equals([string]$Candidate.generation_id, [string]$Context.TargetGenerationId, [StringComparison]::Ordinal) -or
        -not [string]::Equals([string]$Candidate.generation_manifest_sha256, [string]$Context.TargetGenerationManifestSha256, [StringComparison]::Ordinal) -or
        -not [string]::Equals([string]$Candidate.generation_disposition, "CURRENT", [StringComparison]::Ordinal)) {
        throw "Activation candidate does not match the trusted current target generation."
    }
    foreach ($selection in @($Current, $LastKnownGood)) {
        if ($null -ne $selection -and $selection.generation_disposition -cnotin @("CURRENT", "TRUSTED_PREVIOUS")) {
            throw "Activation current/LKG evidence has an unsafe generation disposition."
        }
    }
    if ([string]::Equals($PublicationPhase, "COMMITTED", [StringComparison]::Ordinal) -and
        ($null -eq $Current -or -not (Test-InstanceActivationEvidenceEqual -Left $Candidate -Right $Current))) {
        throw "Committed activation must select the complete candidate identity as current."
    }
}

function New-InstanceActivationMutationEvidence {
    param(
        [Parameter(Mandatory = $true)][int]$Index,
        [Parameter(Mandatory = $true)][string]$Target,
        [Parameter(Mandatory = $true)][ValidateSet("Write", "Delete")][string]$Mutation,
        [AllowNull()]$DesiredSha256,
        [Parameter(Mandatory = $true)][bool]$ExistedBefore,
        [AllowNull()]$PreImageSha256
    )

    if ($Index -lt 0) { throw "Activation mutation index is invalid." }
    $normalizedTarget = Assert-InstanceTransactionTarget -Target $Target
    if ($Mutation -eq "Write") {
        $null = Assert-InstanceLowercaseSha256 -Value $DesiredSha256 -Label "activation mutation desired hash"
    } elseif ($null -ne $DesiredSha256) {
        throw "Activation delete mutation cannot declare desired bytes."
    }
    if ($ExistedBefore) {
        $null = Assert-InstanceLowercaseSha256 -Value $PreImageSha256 -Label "activation mutation pre-image hash"
    } elseif ($null -ne $PreImageSha256) {
        throw "Activation mutation cannot declare a pre-image for an absent target."
    }
    return [pscustomobject][ordered]@{
        index = [int64]$Index
        target = $normalizedTarget
        mutation = $Mutation.ToLowerInvariant()
        desired_sha256 = $DesiredSha256
        existed_before = $ExistedBefore
        pre_image_sha256 = $PreImageSha256
    }
}

function Read-InstanceActivationMutationEvidenceDocument {
    param(
        [Parameter(Mandatory = $true)]$Document,
        [Parameter(Mandatory = $true)][int]$ExpectedIndex
    )

    $label = "activation mutation evidence"
    Assert-InstanceJsonFieldAllowlist `
        -Object $Document `
        -Fields @("index", "target", "mutation", "desired_sha256", "existed_before", "pre_image_sha256") `
        -Label $label
    $index = Get-RequiredJsonInt32 -Object $Document -Name "index" -Label $label
    $mutationText = Get-RequiredJsonString -Object $Document -Name "mutation" -Label $label
    $mutation = if ($mutationText -ceq "write") { "Write" } elseif ($mutationText -ceq "delete") { "Delete" } else { throw "Activation mutation kind is invalid." }
    if ($index -ne $ExpectedIndex) { throw "Activation mutation evidence is not in exact index order." }
    return New-InstanceActivationMutationEvidence `
        -Index $index `
        -Target (Get-RequiredJsonString -Object $Document -Name "target" -Label $label) `
        -Mutation $mutation `
        -DesiredSha256 (Get-RequiredJsonNullableString -Object $Document -Name "desired_sha256" -Label $label) `
        -ExistedBefore (Get-RequiredJsonBoolean -Object $Document -Name "existed_before" -Label $label) `
        -PreImageSha256 (Get-RequiredJsonNullableString -Object $Document -Name "pre_image_sha256" -Label $label)
}

function New-InstanceActivationContractContext {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$OperationId
    )

    $contract = Assert-InstanceControlContractIdentity -ControlContract $Manifest.ControlContract
    $runtimeContractSha256 = Assert-InstanceLowercaseSha256 `
        -Value ([string]$Manifest.RuntimeContractSha256) `
        -Label "runtime_contract_sha256"
    $targetGenerationId = [string]$Manifest.TargetGenerationId
    if ($targetGenerationId -cnotmatch '^[A-Za-z0-9._-]{1,64}$') {
        throw "Trusted Manifest context has no valid current target generation."
    }
    $targetGenerationManifestSha256 = Assert-InstanceLowercaseSha256 `
        -Value ([string]$Manifest.TargetGenerationManifestSha256) `
        -Label "target generation manifest hash"
    $paths = Get-InstanceActivationContractPaths `
        -ProjectRoot $ProjectRoot `
        -ControlContract $contract `
        -OperationId $OperationId
    return [pscustomobject]@{
        ControlContract = $contract
        RuntimeContractSha256 = $runtimeContractSha256
        TargetGenerationId = $targetGenerationId
        TargetGenerationManifestSha256 = $targetGenerationManifestSha256
        ProjectRoot = [System.IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\', '/')
        ProjectIdentity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
        Paths = $paths
    }
}

function New-InstanceActivationRecordDocument {
    param(
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)]$Attempt,
        [Parameter(Mandatory = $true)]$Candidate,
        [AllowNull()]$Current,
        [AllowNull()]$LastKnownGood,
        [Parameter(Mandatory = $true)][ValidateSet("PREPARED", "ACTIVATING", "COMMITTED")][string]$PublicationPhase,
        [string]$TimestampUtc = [DateTime]::UtcNow.ToString("o")
    )

    $null = Assert-InstanceActivationAttemptIdentity -Attempt $Attempt
    $candidateDocument = Read-InstanceActivationEvidenceDocument -Document $Candidate -Label "activation candidate"
    $currentDocument = Read-InstanceActivationEvidenceDocument -Document $Current -Label "activation current" -AllowNull
    $lastKnownGoodDocument = Read-InstanceActivationEvidenceDocument -Document $LastKnownGood -Label "activation last-known-good" -AllowNull
    Assert-InstanceActivationRoleSemantics `
        -Context $Context `
        -Candidate $candidateDocument `
        -Current $currentDocument `
        -LastKnownGood $lastKnownGoodDocument `
        -PublicationPhase $PublicationPhase
    $null = Assert-InstanceUtcTimestamp -Value $TimestampUtc -Label "activation record timestamp"
    return [pscustomobject][ordered]@{
        schema_version = [int64]$script:InstanceActivationRecordSchemaVersion
        managed_by = $script:ManagedBy
        control_contract = ConvertTo-InstanceControlContractDocument -ControlContract $Context.ControlContract
        runtime_contract_sha256 = [string]$Context.RuntimeContractSha256
        project_root = [string]$Context.ProjectRoot
        project_identity = [string]$Context.ProjectIdentity
        activation_epoch = [string]$Attempt.ActivationEpoch
        operation_id = [string]$Attempt.OperationId
        candidate = $candidateDocument
        current = $currentDocument
        last_known_good = $lastKnownGoodDocument
        publication_phase = $PublicationPhase
        updated_at_utc = $TimestampUtc
    }
}

function New-InstanceActivationOperationDocument {
    param(
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)]$Attempt,
        [Parameter(Mandatory = $true)][ValidateSet("INSTALL", "UPGRADE", "REINSTALL")][string]$Action,
        [Parameter(Mandatory = $true)]$Candidate,
        [AllowNull()]$PreviousActivationRecordSha256,
        [AllowNull()]$RetirementIntentRelativePath,
        [AllowNull()]$RetirementIntentSha256,
        [Parameter(Mandatory = $true)][ValidateSet("PREPARED", "ACTIVATING", "COMMITTED")][string]$Phase,
        [Parameter(Mandatory = $true)][AllowEmptyCollection()][object[]]$Mutations,
        [string]$TimestampUtc = [DateTime]::UtcNow.ToString("o")
    )

    $null = Assert-InstanceActivationAttemptIdentity -Attempt $Attempt
    $candidateDocument = Read-InstanceActivationEvidenceDocument -Document $Candidate -Label "activation operation candidate"
    Assert-InstanceActivationRoleSemantics -Context $Context -Candidate $candidateDocument -Current $null -LastKnownGood $null
    $null = Assert-InstanceLowercaseSha256 `
        -Value $PreviousActivationRecordSha256 `
        -Label "previous activation record hash" `
        -AllowNull
    if (($null -eq $RetirementIntentRelativePath) -ne ($null -eq $RetirementIntentSha256)) {
        throw "Activation operation retirement intent reference is incomplete."
    }
    if ($null -ne $RetirementIntentRelativePath) {
        $normalizedIntentPath = ConvertTo-SafeRelativePath -Path ([string]$RetirementIntentRelativePath) -Label "retirement intent reference"
        if (-not [string]::Equals($normalizedIntentPath, [string]$Context.Paths.RetirementIntentRelativePath, [StringComparison]::Ordinal)) {
            throw "Activation operation retirement intent path is not derived from operation_id."
        }
        $null = Assert-InstanceLowercaseSha256 -Value $RetirementIntentSha256 -Label "retirement intent hash"
    }
    $null = Assert-InstanceUtcTimestamp -Value $TimestampUtc -Label "activation operation timestamp"
    $orderedMutations = New-Object System.Collections.Generic.List[object]
    $seenMutationTargets = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    for ($index = 0; $index -lt $Mutations.Count; $index++) {
        $mutation = Read-InstanceActivationMutationEvidenceDocument -Document $Mutations[$index] -ExpectedIndex $index
        if (-not $seenMutationTargets.Add([string]$mutation.target)) {
            throw "Activation operation journal contains a duplicate mutation target."
        }
        $orderedMutations.Add($mutation)
    }
    return [pscustomobject][ordered]@{
        schema_version = [int64]$script:InstanceActivationOperationSchemaVersion
        managed_by = $script:ManagedBy
        control_contract = ConvertTo-InstanceControlContractDocument -ControlContract $Context.ControlContract
        runtime_contract_sha256 = [string]$Context.RuntimeContractSha256
        project_root = [string]$Context.ProjectRoot
        project_identity = [string]$Context.ProjectIdentity
        activation_epoch = [string]$Attempt.ActivationEpoch
        operation_id = [string]$Attempt.OperationId
        action = $Action
        candidate = $candidateDocument
        previous_activation_record_sha256 = $PreviousActivationRecordSha256
        retirement_intent_path = $RetirementIntentRelativePath
        retirement_intent_sha256 = $RetirementIntentSha256
        phase = $Phase
        updated_at_utc = $TimestampUtc
        mutations = $orderedMutations.ToArray()
    }
}

function Assert-InstanceActivationContractDocumentContext {
    param(
        [Parameter(Mandatory = $true)]$Document,
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)][string]$Label
    )

    $controlDocument = Get-RequiredJsonPropertyValue -Object $Document -Name "control_contract" -Label $Label
    Assert-InstanceJsonFieldAllowlist `
        -Object $controlDocument `
        -Fields @("id", "version", "schema_version", "sha256") `
        -Label "$Label control contract"
    if (-not [string]::Equals((Get-RequiredJsonString -Object $controlDocument -Name "id" -Label $Label), [string]$Context.ControlContract.Id, [StringComparison]::Ordinal) -or
        (Get-RequiredJsonInt32 -Object $controlDocument -Name "version" -Label $Label) -ne [int]$Context.ControlContract.Version -or
        (Get-RequiredJsonInt32 -Object $controlDocument -Name "schema_version" -Label $Label) -ne [int]$Context.ControlContract.SchemaVersion -or
        -not [string]::Equals((Get-RequiredJsonString -Object $controlDocument -Name "sha256" -Label $Label), [string]$Context.ControlContract.Sha256, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $Document -Name "runtime_contract_sha256" -Label $Label), [string]$Context.RuntimeContractSha256, [StringComparison]::Ordinal) -or
        -not [string]::Equals([System.IO.Path]::GetFullPath((Get-RequiredJsonString -Object $Document -Name "project_root" -Label $Label)).TrimEnd('\', '/'), [string]$Context.ProjectRoot, [StringComparison]::OrdinalIgnoreCase) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $Document -Name "project_identity" -Label $Label), [string]$Context.ProjectIdentity, [StringComparison]::Ordinal)) {
        throw "$Label does not match its trusted contract or project context."
    }
}

function Assert-InstanceActivationRecordDocument {
    param(
        [Parameter(Mandatory = $true)]$Document,
        [Parameter(Mandatory = $true)]$Context
    )

    $label = "activation record"
    Assert-InstanceJsonFieldAllowlist `
        -Object $Document `
        -Fields @("schema_version", "managed_by", "control_contract", "runtime_contract_sha256", "project_root", "project_identity", "activation_epoch", "operation_id", "candidate", "current", "last_known_good", "publication_phase", "updated_at_utc") `
        -Label $label
    if ((Get-RequiredJsonInt32 -Object $Document -Name "schema_version" -Label $label) -ne $script:InstanceActivationRecordSchemaVersion -or
        -not [string]::Equals((Get-RequiredJsonString -Object $Document -Name "managed_by" -Label $label), $script:ManagedBy, [StringComparison]::Ordinal)) {
        throw "Activation record schema or owner is invalid."
    }
    Assert-InstanceActivationContractDocumentContext -Document $Document -Context $Context -Label $label
    $attempt = [pscustomobject]@{
        ActivationEpoch = Get-RequiredJsonString -Object $Document -Name "activation_epoch" -Label $label
        OperationId = Get-RequiredJsonString -Object $Document -Name "operation_id" -Label $label
    }
    $null = Assert-InstanceActivationAttemptIdentity -Attempt $attempt
    $candidate = Read-InstanceActivationEvidenceDocument -Document (Get-RequiredJsonPropertyValue -Object $Document -Name "candidate" -Label $label) -Label "activation candidate"
    $current = Read-InstanceActivationEvidenceDocument -Document (Get-RequiredJsonPropertyValue -Object $Document -Name "current" -Label $label) -Label "activation current" -AllowNull
    $lastKnownGood = Read-InstanceActivationEvidenceDocument -Document (Get-RequiredJsonPropertyValue -Object $Document -Name "last_known_good" -Label $label) -Label "activation last-known-good" -AllowNull
    $phase = Get-RequiredJsonString -Object $Document -Name "publication_phase" -Label $label
    if ($phase -cnotin @("PREPARED", "ACTIVATING", "COMMITTED")) {
        throw "Activation record publication phase is invalid."
    }
    Assert-InstanceActivationRoleSemantics `
        -Context $Context `
        -Candidate $candidate `
        -Current $current `
        -LastKnownGood $lastKnownGood `
        -PublicationPhase $phase
    $timestamp = Assert-InstanceUtcTimestamp -Value (Get-RequiredJsonString -Object $Document -Name "updated_at_utc" -Label $label) -Label "activation record timestamp"
    return [pscustomobject]@{
        Document = $Document
        Attempt = $attempt
        Candidate = $candidate
        Current = $current
        LastKnownGood = $lastKnownGood
        Phase = $phase
        TimestampUtc = $timestamp
    }
}

function Assert-InstanceActivationOperationDocument {
    param(
        [Parameter(Mandatory = $true)]$Document,
        [Parameter(Mandatory = $true)]$Context,
        [switch]$AllowLegacyV1CommittedOperation
    )

    $label = "activation operation journal"
    $hasIntentPath = $null -ne $Document.PSObject.Properties["retirement_intent_path"]
    $hasIntentSha = $null -ne $Document.PSObject.Properties["retirement_intent_sha256"]
    if ($hasIntentPath -ne $hasIntentSha) {
        throw "Activation operation retirement intent fields are incomplete."
    }
    $legacyV1Committed = $AllowLegacyV1CommittedOperation -and
        [int]$Context.ControlContract.Version -eq 1 -and
        -not $hasIntentPath -and
        [string]::Equals([string]$Document.phase, "COMMITTED", [StringComparison]::Ordinal)
    $fields = @("schema_version", "managed_by", "control_contract", "runtime_contract_sha256", "project_root", "project_identity", "activation_epoch", "operation_id", "action", "candidate", "previous_activation_record_sha256", "phase", "updated_at_utc", "mutations")
    if (-not $legacyV1Committed) { $fields += @("retirement_intent_path", "retirement_intent_sha256") }
    Assert-InstanceJsonFieldAllowlist `
        -Object $Document `
        -Fields $fields `
        -Label $label
    if ((Get-RequiredJsonInt32 -Object $Document -Name "schema_version" -Label $label) -ne $script:InstanceActivationOperationSchemaVersion -or
        -not [string]::Equals((Get-RequiredJsonString -Object $Document -Name "managed_by" -Label $label), $script:ManagedBy, [StringComparison]::Ordinal)) {
        throw "Activation operation journal schema or owner is invalid."
    }
    Assert-InstanceActivationContractDocumentContext -Document $Document -Context $Context -Label $label
    $attempt = [pscustomobject]@{
        ActivationEpoch = Get-RequiredJsonString -Object $Document -Name "activation_epoch" -Label $label
        OperationId = Get-RequiredJsonString -Object $Document -Name "operation_id" -Label $label
    }
    $null = Assert-InstanceActivationAttemptIdentity -Attempt $attempt
    $action = Get-RequiredJsonString -Object $Document -Name "action" -Label $label
    if ($action -cnotin @("INSTALL", "UPGRADE", "REINSTALL")) { throw "Activation operation action is invalid." }
    $candidate = Read-InstanceActivationEvidenceDocument -Document (Get-RequiredJsonPropertyValue -Object $Document -Name "candidate" -Label $label) -Label "activation operation candidate"
    Assert-InstanceActivationRoleSemantics -Context $Context -Candidate $candidate -Current $null -LastKnownGood $null
    $previousHash = Get-RequiredJsonNullableString -Object $Document -Name "previous_activation_record_sha256" -Label $label
    $null = Assert-InstanceLowercaseSha256 -Value $previousHash -Label "previous activation record hash" -AllowNull
    $retirementIntentRelativePath = if ($legacyV1Committed) { $null } else { Get-RequiredJsonNullableString -Object $Document -Name "retirement_intent_path" -Label $label }
    $retirementIntentSha256 = if ($legacyV1Committed) { $null } else { Get-RequiredJsonNullableString -Object $Document -Name "retirement_intent_sha256" -Label $label }
    if (($null -eq $retirementIntentRelativePath) -ne ($null -eq $retirementIntentSha256)) {
        throw "Activation operation retirement intent reference is incomplete."
    }
    if ($null -ne $retirementIntentRelativePath) {
        $normalizedIntentPath = ConvertTo-SafeRelativePath -Path $retirementIntentRelativePath -Label "retirement intent reference"
        if (-not [string]::Equals($normalizedIntentPath, [string]$Context.Paths.RetirementIntentRelativePath, [StringComparison]::Ordinal)) {
            throw "Activation operation retirement intent path is not derived from operation_id."
        }
        $null = Assert-InstanceLowercaseSha256 -Value $retirementIntentSha256 -Label "retirement intent hash"
    }
    $phase = Get-RequiredJsonString -Object $Document -Name "phase" -Label $label
    if ($phase -cnotin @("PREPARED", "ACTIVATING", "COMMITTED")) { throw "Activation operation phase is invalid." }
    $timestamp = Assert-InstanceUtcTimestamp -Value (Get-RequiredJsonString -Object $Document -Name "updated_at_utc" -Label $label) -Label "activation operation timestamp"
    $mutationDocuments = Get-RequiredJsonArray -Object $Document -Name "mutations" -Label $label
    $mutations = New-Object System.Collections.Generic.List[object]
    $seenMutationTargets = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    for ($index = 0; $index -lt $mutationDocuments.Count; $index++) {
        $mutation = Read-InstanceActivationMutationEvidenceDocument -Document $mutationDocuments[$index] -ExpectedIndex $index
        if (-not $seenMutationTargets.Add([string]$mutation.target)) {
            throw "Activation operation journal contains a duplicate mutation target."
        }
        $mutations.Add($mutation)
    }
    return [pscustomobject]@{
        Document = $Document
        Attempt = $attempt
        Action = $action
        Candidate = $candidate
        PreviousActivationRecordSha256 = $previousHash
        RetirementIntentRelativePath = $retirementIntentRelativePath
        RetirementIntentSha256 = $retirementIntentSha256
        Phase = $phase
        TimestampUtc = $timestamp
        Mutations = $mutations.ToArray()
    }
}

function Read-InstanceActivationRecord {
    param([Parameter(Mandatory = $true)]$Context)

    $path = [string]$Context.Paths.ActivationPath
    Assert-NoReparsePoint -Path $path -Root $Context.ProjectRoot -Label "activation record"
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Activation record is missing or not a regular file." }
    $json = Read-BoundedJsonDocument -Path $path -Label "activation record" -MaximumBytes $script:InstanceActivationRecordMaximumBytes
    $validated = Assert-InstanceActivationRecordDocument -Document $json.Document -Context $Context
    $validated | Add-Member -NotePropertyName Path -NotePropertyValue $path
    $validated | Add-Member -NotePropertyName Sha256 -NotePropertyValue $json.Sha256
    $validated | Add-Member -NotePropertyName Text -NotePropertyValue $json.Text
    return $validated
}

function Read-InstanceActivationOperation {
    param(
        [Parameter(Mandatory = $true)]$Context,
        [switch]$AllowLegacyV1CommittedOperation
    )

    $path = [string]$Context.Paths.OperationPath
    Assert-NoReparsePoint -Path $path -Root $Context.ProjectRoot -Label "activation operation journal"
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Activation operation journal is missing or not a regular file." }
    $json = Read-BoundedJsonDocument -Path $path -Label "activation operation journal" -MaximumBytes $script:InstanceActivationOperationMaximumBytes
    $validated = Assert-InstanceActivationOperationDocument -Document $json.Document -Context $Context -AllowLegacyV1CommittedOperation:$AllowLegacyV1CommittedOperation
    $validated | Add-Member -NotePropertyName Path -NotePropertyValue $path
    $validated | Add-Member -NotePropertyName Sha256 -NotePropertyValue $json.Sha256
    $validated | Add-Member -NotePropertyName Text -NotePropertyValue $json.Text
    return $validated
}

function Assert-InstanceActivationDocumentsMatch {
    param(
        [Parameter(Mandatory = $true)]$Activation,
        [Parameter(Mandatory = $true)]$Operation
    )

    if (-not [string]::Equals([string]$Activation.Attempt.ActivationEpoch, [string]$Operation.Attempt.ActivationEpoch, [StringComparison]::Ordinal) -or
        -not [string]::Equals([string]$Activation.Attempt.OperationId, [string]$Operation.Attempt.OperationId, [StringComparison]::Ordinal) -or
        -not [string]::Equals([string]$Activation.Phase, [string]$Operation.Phase, [StringComparison]::Ordinal) -or
        -not [string]::Equals(
            (ConvertTo-InstanceJsonText -Value $Activation.Candidate),
            (ConvertTo-InstanceJsonText -Value $Operation.Candidate),
            [StringComparison]::Ordinal)) {
        throw "Activation record and operation journal identities do not match."
    }
}

function Publish-InstanceActivationFileIfAbsentOrIdentical {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$Label,
        [Parameter(Mandatory = $true)][int64]$MaximumBytes
    )

    Assert-NoReparsePoint -Path $Path -Root $ProjectRoot -Label $Label
    $desiredBytes = [System.Text.UTF8Encoding]::new($false).GetBytes($Content)
    if (Test-Path -LiteralPath $Path) {
        if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "$Label is not a regular file." }
        $item = Get-Item -LiteralPath $Path -Force
        if ($item.Length -le 0 -or $item.Length -gt $MaximumBytes) { throw "$Label size is outside the accepted range." }
        $existingBytes = [System.IO.File]::ReadAllBytes($Path)
        if ($existingBytes.Length -le 0 -or $existingBytes.Length -gt $MaximumBytes) { throw "$Label size changed outside the accepted range while it was read." }
        if ($existingBytes.Length -ne $desiredBytes.Length) { throw "$Label conflicts with the immutable activation attempt." }
        for ($index = 0; $index -lt $existingBytes.Length; $index++) {
            if ($existingBytes[$index] -ne $desiredBytes[$index]) { throw "$Label conflicts with the immutable activation attempt." }
        }
        return $false
    }
    try {
        Write-DurableUtf8File -Path $Path -Content $Content
        return $true
    } catch {
        if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw }
        $item = Get-Item -LiteralPath $Path -Force
        if ($item.Length -le 0 -or $item.Length -gt $MaximumBytes) { throw "$Label size is outside the accepted range." }
        $existingBytes = [System.IO.File]::ReadAllBytes($Path)
        if ($existingBytes.Length -le 0 -or $existingBytes.Length -gt $MaximumBytes) { throw "$Label size changed outside the accepted range while it was read." }
        if ($existingBytes.Length -ne $desiredBytes.Length) { throw "$Label conflicted during publication." }
        for ($index = 0; $index -lt $existingBytes.Length; $index++) {
            if ($existingBytes[$index] -ne $desiredBytes[$index]) { throw "$Label conflicted during publication." }
        }
        return $false
    }
}

function Assert-FreshInstanceActivationNamespace {
    param([Parameter(Mandatory = $true)]$Context, [switch]$PreserveCurrentSupervisorNamespace)

    $contractRoot = [string]$Context.Paths.ContractRoot
    if (-not (Test-Path -LiteralPath $contractRoot)) { return }
    if (-not (Test-Path -LiteralPath $contractRoot -PathType Container)) {
        throw "Activation contract namespace is not a directory."
    }
    Assert-NoReparsePoint -Path $contractRoot -Root $Context.ProjectRoot -Label "activation contract namespace"
    foreach ($entry in @(Get-ChildItem -LiteralPath $contractRoot -Force)) {
        Assert-NoReparsePoint -Path $entry.FullName -Root $Context.ProjectRoot -Label "activation contract namespace entry"
        if ($PreserveCurrentSupervisorNamespace -and $entry.Name -ceq 'supervisor') {
            if (-not $entry.PSIsContainer) { throw 'Current Supervisor namespace is not a directory.' }
            continue
        }
        if ($entry.Name -ceq "activation.json" -or $entry.Name -ceq "operation.json") {
            if ($entry.PSIsContainer) { throw "Activation contract namespace record is not a regular file: $($entry.Name)" }
            continue
        }
        if ($entry.Name -in @("operations", "retirements")) {
            if (-not $entry.PSIsContainer) { throw "Activation contract child namespace is not a directory: $($entry.Name)" }
            continue
        }
        throw "Activation contract namespace is not fresh: unexpected entry $($entry.Name)"
    }

    $operationsRoot = Get-InstanceProjectPath `
        -ProjectRoot $Context.ProjectRoot `
        -RelativePath $Context.Paths.OperationsRelativePath `
        -Label "activation operations root"
    if (-not (Test-Path -LiteralPath $operationsRoot)) { return }
    if (-not (Test-Path -LiteralPath $operationsRoot -PathType Container)) {
        throw "Activation contract operations root is not a directory."
    }
    foreach ($entry in @(Get-ChildItem -LiteralPath $operationsRoot -Force)) {
        Assert-NoReparsePoint -Path $entry.FullName -Root $Context.ProjectRoot -Label "activation operation directory"
        if (-not $entry.PSIsContainer -or
            -not [string]::Equals($entry.Name, [string]$Context.Paths.OperationRootRelativePath.Split('/')[-1], [StringComparison]::Ordinal)) {
            throw "Activation contract namespace is not fresh: unexpected operation entry $($entry.Name)"
        }
    }
    if (Test-Path -LiteralPath $Context.Paths.OperationRoot) {
        if (-not (Test-Path -LiteralPath $Context.Paths.OperationRoot -PathType Container)) {
            throw "Activation operation root is not a directory."
        }
        if (@(Get-ChildItem -LiteralPath $Context.Paths.OperationRoot -Force).Count -ne 0) {
            throw "Activation operation root contains unexpected evidence."
        }
    }
    $retirementsRoot = Get-InstanceProjectPath `
        -ProjectRoot $Context.ProjectRoot `
        -RelativePath $Context.Paths.RetirementsRelativePath `
        -Label "instance retirements root"
    if (Test-Path -LiteralPath $retirementsRoot) {
        if (-not (Test-Path -LiteralPath $retirementsRoot -PathType Container)) {
            throw "Instance retirements root is not a directory."
        }
        foreach ($entry in @(Get-ChildItem -LiteralPath $retirementsRoot -Force)) {
            Assert-NoReparsePoint -Path $entry.FullName -Root $Context.ProjectRoot -Label "instance retirement intent"
            if ($entry.PSIsContainer -or -not [string]::Equals($entry.Name, "$($Context.Paths.OperationRootRelativePath.Split('/')[-1]).json", [StringComparison]::Ordinal)) {
                throw "Activation contract namespace is not fresh: unexpected retirement entry $($entry.Name)"
            }
        }
    }
}

function Initialize-FreshInstanceActivationContract {
    param(
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)]$ActivationDocument,
        [Parameter(Mandatory = $true)]$OperationDocument,
        [switch]$PreserveCurrentSupervisorNamespace
    )

    $activation = Assert-InstanceActivationRecordDocument -Document $ActivationDocument -Context $Context
    $operation = Assert-InstanceActivationOperationDocument -Document $OperationDocument -Context $Context
    Assert-InstanceActivationDocumentsMatch -Activation $activation -Operation $operation
    if (-not [string]::Equals([string]$activation.Attempt.OperationId, [string]$Context.Paths.OperationRootRelativePath.Split('/')[-1], [StringComparison]::Ordinal)) {
        throw "Activation attempt operation_id does not match its derived operation directory."
    }
    if ($null -ne $operation.PreviousActivationRecordSha256) {
        throw "Fresh activation contract provisioning cannot replace a previous activation record."
    }

    $activationText = ConvertTo-InstanceJsonText -Value $ActivationDocument
    $operationText = ConvertTo-InstanceJsonText -Value $OperationDocument
    foreach ($path in @($Context.Paths.ContractRoot, $Context.Paths.OperationRoot)) {
        Assert-NoReparsePoint -Path $path -Root $Context.ProjectRoot -Label "activation contract directory"
    }
    Assert-FreshInstanceActivationNamespace -Context $Context -PreserveCurrentSupervisorNamespace:$PreserveCurrentSupervisorNamespace
    if (Test-Path -LiteralPath $Context.Paths.ActivationPath) {
        $existingActivation = Read-InstanceActivationRecord -Context $Context
        if (-not [string]::Equals($existingActivation.Text, $activationText, [StringComparison]::Ordinal)) {
            throw "Activation record conflicts with the immutable activation attempt."
        }
    }
    if (Test-Path -LiteralPath $Context.Paths.OperationPath) {
        $existingOperation = Read-InstanceActivationOperation -Context $Context
        if (-not [string]::Equals($existingOperation.Text, $operationText, [StringComparison]::Ordinal)) {
            throw "Activation operation journal conflicts with the immutable activation attempt."
        }
    }
    New-Item -ItemType Directory -Force -Path $Context.Paths.ContractRoot | Out-Null
    Assert-NoReparsePoint -Path $Context.Paths.ContractRoot -Root $Context.ProjectRoot -Label "activation contract root"
    New-Item -ItemType Directory -Force -Path $Context.Paths.OperationRoot | Out-Null
    Assert-NoReparsePoint -Path $Context.Paths.OperationRoot -Root $Context.ProjectRoot -Label "activation operation root"
    Assert-FreshInstanceActivationNamespace -Context $Context -PreserveCurrentSupervisorNamespace:$PreserveCurrentSupervisorNamespace
    $operationCreated = Publish-InstanceActivationFileIfAbsentOrIdentical `
        -Path $Context.Paths.OperationPath `
        -Content $operationText `
        -ProjectRoot $Context.ProjectRoot `
        -Label "activation operation journal" `
        -MaximumBytes $script:InstanceActivationOperationMaximumBytes
    $activationCreated = Publish-InstanceActivationFileIfAbsentOrIdentical `
        -Path $Context.Paths.ActivationPath `
        -Content $activationText `
        -ProjectRoot $Context.ProjectRoot `
        -Label "activation record" `
        -MaximumBytes $script:InstanceActivationRecordMaximumBytes
    $publishedActivation = Read-InstanceActivationRecord -Context $Context
    $publishedOperation = Read-InstanceActivationOperation -Context $Context
    Assert-InstanceActivationDocumentsMatch -Activation $publishedActivation -Operation $publishedOperation
    Assert-FreshInstanceActivationNamespace -Context $Context -PreserveCurrentSupervisorNamespace:$PreserveCurrentSupervisorNamespace
    return [pscustomobject]@{
        Created = $activationCreated -or $operationCreated
        Activation = $publishedActivation
        Operation = $publishedOperation
        Paths = $Context.Paths
    }
}

function Get-InstanceActivationContractRoot {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    $paths = Get-InstanceActivationContractPaths `
        -ProjectRoot $ProjectRoot `
        -ControlContract $Manifest.ControlContract `
        -OperationId ("0" * 32)
    return $paths.ContractRoot
}

function Assert-InstanceActivationContractNamespace {
    param(
        [Parameter(Mandatory = $true)][string]$ContractRoot,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    if (-not (Test-Path -LiteralPath $ContractRoot)) { return }
    if (-not (Test-Path -LiteralPath $ContractRoot -PathType Container)) {
        throw "Activation contract namespace is not a directory."
    }
    Assert-NoReparsePoint -Path $ContractRoot -Root $ProjectRoot -Label "activation contract namespace"
    foreach ($entry in @(Get-ChildItem -LiteralPath $ContractRoot -Force)) {
        Assert-NoReparsePoint -Path $entry.FullName -Root $ProjectRoot -Label "activation contract namespace entry"
        if ($entry.Name -in @("activation.json", "operation.json")) {
            if ($entry.PSIsContainer) { throw "Activation contract namespace record is not a regular file: $($entry.Name)" }
            continue
        }
        if ($entry.Name -in @("operations", "retirements")) {
            if (-not $entry.PSIsContainer) { throw "Activation contract child namespace is not a directory: $($entry.Name)" }
            continue
        }
        if ($entry.Name -ceq "supervisor") {
            if (-not $entry.PSIsContainer) { throw "Activation contract Supervisor namespace is not a directory." }
            continue
        }
        throw "Activation contract namespace contains unexpected entry: $($entry.Name)"
    }
    $operationsRoot = Join-Path $ContractRoot "operations"
    if (Test-Path -LiteralPath $operationsRoot) {
        if (-not (Test-Path -LiteralPath $operationsRoot -PathType Container)) {
            throw "Activation contract operations root is not a directory."
        }
        Assert-NoReparsePoint -Path $operationsRoot -Root $ProjectRoot -Label "activation operations root"
        foreach ($entry in @(Get-ChildItem -LiteralPath $operationsRoot -Force)) {
            Assert-NoReparsePoint -Path $entry.FullName -Root $ProjectRoot -Label "activation operation directory"
            if (-not $entry.PSIsContainer -or $entry.Name -cnotmatch '^[0-9a-f]{32}$') {
                throw "Activation contract operations root contains unexpected entry: $($entry.Name)"
            }
        }
    }
    $retirementsRoot = Join-Path $ContractRoot "retirements"
    if (-not (Test-Path -LiteralPath $retirementsRoot)) { return }
    if (-not (Test-Path -LiteralPath $retirementsRoot -PathType Container)) {
        throw "Instance retirements root is not a directory."
    }
    Assert-NoReparsePoint -Path $retirementsRoot -Root $ProjectRoot -Label "instance retirements root"
    foreach ($entry in @(Get-ChildItem -LiteralPath $retirementsRoot -Force)) {
        Assert-NoReparsePoint -Path $entry.FullName -Root $ProjectRoot -Label "instance retirement intent"
        if ($entry.PSIsContainer -or $entry.Name -cnotmatch '^[0-9a-f]{32}\.json$') {
            throw "Instance retirements root contains unexpected entry: $($entry.Name)"
        }
    }
}

function Get-InstanceActivationContractState {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [switch]$AllowLegacyV1CommittedOperation
    )

    $contractRoot = Get-InstanceActivationContractRoot -Manifest $Manifest -ProjectRoot $ProjectRoot
    if (-not (Test-Path -LiteralPath $contractRoot)) { return $null }
    Assert-InstanceActivationContractNamespace -ContractRoot $contractRoot -ProjectRoot $ProjectRoot
    $activationPath = Join-Path $contractRoot "activation.json"
    $operationPath = Join-Path $contractRoot "operation.json"
    $hasActivation = Test-Path -LiteralPath $activationPath
    $hasOperation = Test-Path -LiteralPath $operationPath
    if ($hasActivation -ne $hasOperation) {
        throw "Activation contract namespace contains only one contract record."
    }
    $operationsRoot = Join-Path $contractRoot "operations"
    $operationDirectories = @(
        if (Test-Path -LiteralPath $operationsRoot -PathType Container) {
            Get-ChildItem -LiteralPath $operationsRoot -Force
        }
    )
    if (-not $hasActivation) {
        if ($operationDirectories.Count -ne 0) {
            throw "Activation contract namespace contains orphaned operation evidence."
        }
        return $null
    }
    if (-not (Test-Path -LiteralPath $operationPath -PathType Leaf) -or
        -not (Test-Path -LiteralPath $activationPath -PathType Leaf)) {
        throw "Activation contract records are not regular files."
    }
    $operationJson = Read-BoundedJsonDocument `
        -Path $operationPath `
        -Label "activation operation journal" `
        -MaximumBytes $script:InstanceActivationOperationMaximumBytes
    $operationId = Get-RequiredJsonString -Object $operationJson.Document -Name "operation_id" -Label "activation operation journal"
    $context = New-InstanceActivationContractContext `
        -Manifest $Manifest `
        -ProjectRoot $ProjectRoot `
        -OperationId $operationId
    $activation = Read-InstanceActivationRecord -Context $context
    $operation = Read-InstanceActivationOperation -Context $context -AllowLegacyV1CommittedOperation:$AllowLegacyV1CommittedOperation
    Assert-InstanceActivationDocumentsMatch -Activation $activation -Operation $operation
    $hasMatchingOperationDirectory = $operationDirectories.Count -eq 1 -and
        [string]::Equals($operationDirectories[0].Name, $operationId, [StringComparison]::Ordinal)
    $operationDirectoryCardinalityIsValid = if ($operation.Phase -ceq "COMMITTED") {
        $operationDirectories.Count -eq 0 -or $hasMatchingOperationDirectory
    } else {
        $hasMatchingOperationDirectory
    }
    if (-not $operationDirectoryCardinalityIsValid) {
        throw "Activation contract operation evidence does not match the authoritative operation_id."
    }
    $retirementsRoot = Join-Path $contractRoot "retirements"
    $retirementEntries = @(
        if (Test-Path -LiteralPath $retirementsRoot -PathType Container) {
            Get-ChildItem -LiteralPath $retirementsRoot -Force
        }
    )
    $retirementIntent = $null
    if ($null -eq $operation.RetirementIntentRelativePath) {
        if ($retirementEntries.Count -ne 0) {
            throw "Activation contract contains an orphaned retirement intent."
        }
    } else {
        if ($retirementEntries.Count -ne 1 -or
            -not [string]::Equals($retirementEntries[0].Name, "$operationId.json", [StringComparison]::Ordinal)) {
            throw "Activation contract retirement evidence does not match the authoritative operation_id."
        }
        $retirementIntent = Read-InstanceRetirementIntent -Context $context
        if (-not [string]::Equals([string]$retirementIntent.RelativePath, [string]$operation.RetirementIntentRelativePath, [StringComparison]::Ordinal) -or
            -not [string]::Equals([string]$retirementIntent.Sha256, [string]$operation.RetirementIntentSha256, [StringComparison]::Ordinal) -or
            -not [string]::Equals([string]$retirementIntent.Attempt.ActivationEpoch, [string]$operation.Attempt.ActivationEpoch, [StringComparison]::Ordinal) -or
            -not [string]::Equals([string]$retirementIntent.Attempt.OperationId, [string]$operation.Attempt.OperationId, [StringComparison]::Ordinal) -or
            -not (Test-InstanceActivationEvidenceEqual -Left $retirementIntent.SelectedInstance -Right $operation.Candidate)) {
            throw "Activation operation and retirement intent identities do not match."
        }
        if ($operation.Phase -ne "COMMITTED" -and
            $null -ne $activation.Current -and
            -not (Test-InstanceActivationEvidenceEqual -Left $retirementIntent.RetiredInstance -Right $activation.Current)) {
            throw "Uncommitted retirement intent does not match the previous current instance."
        }
    }
    return [pscustomobject]@{
        Context = $context
        Activation = $activation
        Operation = $operation
        RetirementIntent = $retirementIntent
        ContractRoot = $contractRoot
    }
}

function Assert-InstanceActivationRecoveryOperationRoot {
    param(
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    $operationRoot = [string]$Context.Paths.OperationRoot
    Assert-NoReparsePoint -Path $operationRoot -Root $ProjectRoot -Label "activation recovery operation root"
    if (-not (Test-Path -LiteralPath $operationRoot -PathType Container)) {
        throw "Activation recovery operation root is missing."
    }
    $children = @(Get-ChildItem -LiteralPath $operationRoot -Force)
    if ($children.Count -ne 2) {
        throw "Activation recovery operation root contains unexpected evidence."
    }
    foreach ($childName in @("stage", "backup")) {
        $child = @($children | Where-Object { [string]::Equals($_.Name, $childName, [StringComparison]::Ordinal) })
        if ($child.Count -ne 1 -or -not $child[0].PSIsContainer) {
            throw "Activation recovery operation root contains unexpected evidence: $childName"
        }
        Assert-NoReparsePoint -Path $child[0].FullName -Root $operationRoot -Label "activation recovery operation directory"
        foreach ($entry in @(Get-ChildItem -LiteralPath $child[0].FullName -Force)) {
            Assert-NoReparsePoint -Path $entry.FullName -Root $child[0].FullName -Label "activation recovery operation evidence"
            $expectedNamePattern = if ($childName -ceq "stage") { '^\d{4}\.new$' } else { '^\d{4}\.bak$' }
            if ($entry.PSIsContainer -or $entry.Name -notmatch $expectedNamePattern) {
                throw "Activation recovery operation root contains unexpected evidence: $($entry.Name)"
            }
            $item = Get-Item -LiteralPath $entry.FullName -Force
            if ($item.Length -le 0 -or $item.Length -gt $script:InstanceActivationOperationMaximumBytes) {
                throw "Activation recovery operation evidence size is outside the accepted range: $($entry.Name)"
            }
        }
    }
    $stageEntries = @(Get-ChildItem -LiteralPath (Join-Path $operationRoot "stage") -Force)
    if ($stageEntries.Count -eq 0) {
        throw "Activation recovery operation root contains no staged activation evidence."
    }
}

function Get-InstanceActivationContractRecoveryState {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    $contractRoot = Get-InstanceActivationContractRoot -Manifest $Manifest -ProjectRoot $ProjectRoot
    if (-not (Test-Path -LiteralPath $contractRoot -PathType Container)) {
        throw "Activation recovery contract namespace is unavailable."
    }
    Assert-InstanceActivationContractNamespace -ContractRoot $contractRoot -ProjectRoot $ProjectRoot
    $activationPath = Join-Path $contractRoot "activation.json"
    $operationPath = Join-Path $contractRoot "operation.json"
    if (-not (Test-Path -LiteralPath $activationPath -PathType Leaf) -or
        -not (Test-Path -LiteralPath $operationPath -PathType Leaf)) {
        throw "Activation recovery requires both contract records."
    }

    $operationJson = Read-BoundedJsonDocument `
        -Path $operationPath `
        -Label "activation operation journal" `
        -MaximumBytes $script:InstanceActivationOperationMaximumBytes
    $operationId = Get-RequiredJsonString -Object $operationJson.Document -Name "operation_id" -Label "activation operation journal"
    $context = New-InstanceActivationContractContext `
        -Manifest $Manifest `
        -ProjectRoot $ProjectRoot `
        -OperationId $operationId
    $activation = Read-InstanceActivationRecord -Context $context
    $operation = Read-InstanceActivationOperation -Context $context
    Assert-InstanceActivationDocumentsMatch -Activation $activation -Operation $operation
    if ($activation.Phase -cne "PREPARED" -or $operation.Phase -cne "PREPARED" -or
        $null -ne $operation.RetirementIntentRelativePath -or
        $null -ne $operation.RetirementIntentSha256) {
        throw "Activation recovery state is not the unbound PREPARED retirement publication window."
    }

    $operationsRoot = Join-Path $contractRoot "operations"
    $operationDirectories = @(
        if (Test-Path -LiteralPath $operationsRoot -PathType Container) {
            Get-ChildItem -LiteralPath $operationsRoot -Force
        }
    )
    if ($operationDirectories.Count -ne 1 -or
        -not $operationDirectories[0].PSIsContainer -or
        -not [string]::Equals($operationDirectories[0].Name, $operationId, [StringComparison]::Ordinal)) {
        throw "Activation recovery operation evidence does not match the authoritative operation_id."
    }
    Assert-InstanceActivationRecoveryOperationRoot -Context $context -ProjectRoot $ProjectRoot

    $retirementsRoot = Join-Path $contractRoot "retirements"
    $retirementEntries = @(
        if (Test-Path -LiteralPath $retirementsRoot -PathType Container) {
            Get-ChildItem -LiteralPath $retirementsRoot -Force
        }
    )
    if ($retirementEntries.Count -ne 1 -or
        $retirementEntries[0].PSIsContainer -or
        -not [string]::Equals($retirementEntries[0].Name, "$operationId.json", [StringComparison]::Ordinal)) {
        throw "Activation recovery retirement evidence does not match the authoritative operation_id."
    }
    $retirementIntent = Read-InstanceRetirementIntent -Context $context
    if (-not [string]::Equals([string]$retirementIntent.Attempt.ActivationEpoch, [string]$activation.Attempt.ActivationEpoch, [StringComparison]::Ordinal) -or
        -not [string]::Equals([string]$retirementIntent.Attempt.OperationId, [string]$activation.Attempt.OperationId, [StringComparison]::Ordinal) -or
        -not (Test-InstanceActivationEvidenceEqual -Left $retirementIntent.SelectedInstance -Right $operation.Candidate) -or
        $null -eq $activation.Current -or
        -not (Test-InstanceActivationEvidenceEqual -Left $retirementIntent.RetiredInstance -Right $activation.Current)) {
        throw "Activation recovery retirement intent identities do not match the PREPARED attempt."
    }

    $current = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot
    $currentEvidence = New-InstanceActivationEvidence `
        -InstanceId $current.InstanceId `
        -GenerationId $current.Generation.GenerationId `
        -InstanceManifestSha256 (Get-FileSha256 -Path $current.ManifestPath) `
        -GenerationManifestSha256 (Get-RequiredJsonString -Object $current.Manifest -Name "generation_manifest_sha256" -Label "current instance manifest") `
        -GenerationDisposition $current.GenerationDisposition
    if (-not (Test-InstanceActivationEvidenceEqual -Left $currentEvidence -Right $retirementIntent.RetiredInstance)) {
        throw "Activation recovery current selection does not match the retired identity."
    }

    $retiredRelativePath = "$($script:InstancesRelativePath)/$($retirementIntent.RetiredInstance.instance_id)"
    $retiredRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $retiredRelativePath -Label "activation recovery retired instance"
    $retired = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $retiredRoot
    $retiredEvidence = New-InstanceActivationEvidence `
        -InstanceId $retired.InstanceId `
        -GenerationId $retired.Generation.GenerationId `
        -InstanceManifestSha256 (Get-FileSha256 -Path $retired.ManifestPath) `
        -GenerationManifestSha256 (Get-RequiredJsonString -Object $retired.Manifest -Name "generation_manifest_sha256" -Label "activation recovery retired instance manifest") `
        -GenerationDisposition $retired.Generation.Disposition
    if (-not (Test-InstanceActivationEvidenceEqual -Left $retiredEvidence -Right $retirementIntent.RetiredInstance)) {
        throw "Activation recovery retired instance closure does not match the intent identity."
    }

    $candidateRelativePath = "$($script:InstancesRelativePath)/$($retirementIntent.SelectedInstance.instance_id)"
    $candidateRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $candidateRelativePath -Label "activation recovery candidate instance"
    $candidate = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $candidateRoot
    $candidateEvidence = New-InstanceActivationEvidence `
        -InstanceId $candidate.InstanceId `
        -GenerationId $candidate.Generation.GenerationId `
        -InstanceManifestSha256 (Get-FileSha256 -Path $candidate.ManifestPath) `
        -GenerationManifestSha256 (Get-RequiredJsonString -Object $candidate.Manifest -Name "generation_manifest_sha256" -Label "activation recovery candidate instance manifest") `
        -GenerationDisposition $candidate.Generation.Disposition
    if (-not (Test-InstanceActivationEvidenceEqual -Left $candidateEvidence -Right $retirementIntent.SelectedInstance)) {
        throw "Activation recovery candidate closure does not match the intent identity."
    }

    return [pscustomobject]@{
        Context = $context
        Activation = $activation
        Operation = $operation
        RetirementIntent = $retirementIntent
        ContractRoot = $contractRoot
        RecoveryCandidate = $candidate
    }
}

function Invoke-TestRetirementIntentBindingInterruption {
    if (-not $PocFixture -or
        -not [string]::Equals([string]$env:CODEDB_TEST_INTERRUPT_RETIREMENT_INTENT_BINDING, "1", [StringComparison]::Ordinal)) {
        return
    }
    [Console]::Error.WriteLine("Injected POC process interruption after durable retirement intent before PREPARED journal binding.")
    [Console]::Error.Flush()
    [Environment]::Exit(88)
}

function New-InstanceActivationSelectionEvidence {
    param(
        [Parameter(Mandatory = $true)][AllowNull()]$Instance,
        [Parameter(Mandatory = $true)]$Context
    )

    if ($null -eq $Instance) { return $null }
    $generationManifestSha256 = Get-RequiredJsonString `
        -Object $Instance.Manifest `
        -Name "generation_manifest_sha256" `
        -Label "selected instance generation manifest"
    return New-InstanceActivationEvidence `
        -InstanceId $Instance.InstanceId `
        -GenerationId $Instance.Generation.GenerationId `
        -InstanceManifestSha256 $Instance.ManifestSha256 `
        -GenerationManifestSha256 $generationManifestSha256 `
        -GenerationDisposition $Instance.Generation.Disposition
}

function New-InstanceActivationCandidateEvidence {
    param(
        [Parameter(Mandatory = $true)]$Candidate,
        [Parameter(Mandatory = $true)]$Context
    )

    return New-InstanceActivationEvidence `
        -InstanceId $Candidate.InstanceId `
        -GenerationId $Context.TargetGenerationId `
        -InstanceManifestSha256 $Candidate.ManifestSha256 `
        -GenerationManifestSha256 $Context.TargetGenerationManifestSha256 `
        -GenerationDisposition "CURRENT"
}

function Publish-InstanceActivationContractPair {
    param(
        [Parameter(Mandatory = $true)]$Context,
        [Parameter(Mandatory = $true)]$ActivationDocument,
        [Parameter(Mandatory = $true)]$OperationDocument,
        [Parameter(Mandatory = $true)][string]$StageRoot
    )

    $activation = Assert-InstanceActivationRecordDocument -Document $ActivationDocument -Context $Context
    $operation = Assert-InstanceActivationOperationDocument -Document $OperationDocument -Context $Context
    Assert-InstanceActivationDocumentsMatch -Activation $activation -Operation $operation
    $activationText = ConvertTo-InstanceJsonText -Value $ActivationDocument
    $operationText = ConvertTo-InstanceJsonText -Value $OperationDocument
    $activationPath = [string]$Context.Paths.ActivationPath
    $operationPath = [string]$Context.Paths.OperationPath
    $oldActivation = if (Test-Path -LiteralPath $activationPath -PathType Leaf) { [System.IO.File]::ReadAllBytes($activationPath) } else { $null }
    $oldOperation = if (Test-Path -LiteralPath $operationPath -PathType Leaf) { [System.IO.File]::ReadAllBytes($operationPath) } else { $null }
    try {
        Publish-InstanceAtomicText -Path $activationPath -Content $activationText -StageRoot $StageRoot
        Publish-InstanceAtomicText -Path $operationPath -Content $operationText -StageRoot $StageRoot
    } catch {
        $publicationError = $_.Exception.Message
        $restoreError = $null
        try {
            foreach ($restore in @(
                    [pscustomobject]@{ Path = $activationPath; Bytes = $oldActivation },
                    [pscustomobject]@{ Path = $operationPath; Bytes = $oldOperation })) {
                if ($null -eq $restore.Bytes) {
                    Remove-Item -LiteralPath $restore.Path -Force -ErrorAction SilentlyContinue
                } else {
                    $restoreStage = Join-Path $StageRoot ("activation-contract-restore-$([guid]::NewGuid().ToString('N')).tmp")
                    try {
                        Write-DurableBytesFile -Path $restoreStage -Bytes $restore.Bytes
                        Publish-TransactionFile -StagePath $restoreStage -TargetPath $restore.Path
                    } finally {
                        Remove-Item -LiteralPath $restoreStage -Force -ErrorAction SilentlyContinue
                    }
                }
            }
        } catch {
            $restoreError = $_.Exception.Message
        }
        if ($null -ne $restoreError) {
            throw "Activation contract pair publication failed and rollback was not proven: $publicationError; $restoreError"
        }
        throw $publicationError
    }
}

function Get-InstanceActivationTransactionEntriesFromContract {
    param(
        [Parameter(Mandatory = $true)]$ContractState,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    $operationRoot = [string]$ContractState.Context.Paths.OperationRoot
    Assert-NoReparsePoint -Path $operationRoot -Root $ProjectRoot -Label "activation operation root"
    if (-not (Test-Path -LiteralPath $operationRoot -PathType Container)) {
        throw "Activation operation evidence directory is missing."
    }
    $entries = New-Object System.Collections.Generic.List[object]
    foreach ($mutation in @($ContractState.Operation.Mutations)) {
        $index = [int]$mutation.index
        $target = Assert-InstanceTransactionTarget -Target ([string]$mutation.target)
        $targetPath = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath $target -Label "instance transaction target"
        $stagePath = if ($mutation.mutation -ceq "write") { Join-Path $operationRoot ("stage\{0:D4}.new" -f $index) } else { $null }
        $backupPath = Join-Path $operationRoot ("backup\{0:D4}.bak" -f $index)
        if ($null -ne $stagePath) { Assert-NoReparsePoint -Path $stagePath -Root $operationRoot -Label "activation operation stage" }
        Assert-NoReparsePoint -Path $backupPath -Root $operationRoot -Label "activation operation backup"
        $entries.Add([pscustomobject]@{
            Index = $index
            Target = $target
            TargetPath = $targetPath
            Mutation = if ($mutation.mutation -ceq "write") { "Write" } else { "Delete" }
            DesiredSha256 = $mutation.desired_sha256
            StagePath = $stagePath
            ExistedBefore = [bool]$mutation.existed_before
            OriginalSha256 = $mutation.pre_image_sha256
            BackupPath = $backupPath
        })
    }
    return $entries.ToArray()
}

function Remove-InstanceActivationContractAttempt {
    param([Parameter(Mandatory = $true)]$ContractState)

    Remove-Item -LiteralPath $ContractState.Activation.Path -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $ContractState.Operation.Path -Force -ErrorAction SilentlyContinue
    if ($null -ne $ContractState.RetirementIntent) {
        Remove-Item -LiteralPath $ContractState.RetirementIntent.Path -Force -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $ContractState.Context.Paths.OperationRoot -Recurse -Force -ErrorAction SilentlyContinue
}

function Invoke-InstanceActivationContractRecovery {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$StageRoot,
        [Parameter(Mandatory = $true)][ValidateSet("Install", "Upgrade", "Reinstall")][string]$ActionName,
        [AllowNull()][string]$FreshInstallUninstallStateId,
        [Parameter(Mandatory = $true)][ref]$RetainedPreviousInstance,
        [Parameter(Mandatory = $true)][ref]$SupersededContractState
    )

    $RetainedPreviousInstance.Value = $null
    $SupersededContractState.Value = $null
    $state = $null
    $ordinaryStateError = $null
    try {
        $state = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot
    } catch {
        $ordinaryStateError = $_.Exception.Message
        try {
            $state = Get-InstanceActivationContractRecoveryState -Manifest $Manifest -ProjectRoot $ProjectRoot
        } catch {
            throw $ordinaryStateError
        }
        Write-Host "[RECOVERY] Accepted the strictly validated unbound PREPARED retirement publication window."
        Write-Host "[RECOVERY] Preserving the verified interrupted candidate without minting retirement authority or stopping a holder."
    }
    if ($null -eq $state) { return $false }
    Write-Host "[RECOVERY] Found versioned activation $($state.Operation.Attempt.OperationId) in phase $($state.Operation.Phase)."
    if ($state.Operation.Phase -eq "PREPARED") {
        Remove-InstanceActivationContractAttempt -ContractState $state
        Write-Host "[RECOVERY] Removed an unstarted versioned activation attempt."
        return $true
    }
    if ($state.Operation.Phase -eq "COMMITTED") {
        if ($ActionName -eq "Install" -and -not [string]::IsNullOrWhiteSpace($FreshInstallUninstallStateId)) {
            $desiredState = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
            if (-not $desiredState.Present -or
                $desiredState.Legacy -or
                $desiredState.DesiredState -ne "UNINSTALLED" -or
                $desiredState.CleanupState -notin @("PENDING", "COMPLETE") -or
                -not [string]::Equals($desiredState.StateId, $FreshInstallUninstallStateId, [StringComparison]::Ordinal)) {
                throw "Fresh Install cannot supersede committed activation evidence without the exact authenticated UNINSTALLED desired state."
            }
            $current = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing
            $lastKnownGood = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -LastKnownGood -AllowMissing
            if ($null -ne $current -or $null -ne $lastKnownGood) {
                throw "Fresh Install cannot supersede committed activation evidence while a selected instance remains."
            }
            $removalIntentPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$($script:InstanceRemovalIntentsRelativePath)/$FreshInstallUninstallStateId.json" -Label "fresh Install removal intent"
            if (Test-Path -LiteralPath $removalIntentPath) {
                $removalIntent = Get-InstanceRemovalIntent -Manifest $Manifest -ProjectRoot $ProjectRoot -StateId $FreshInstallUninstallStateId
                if ($desiredState.CleanupState -ne "PENDING" -or
                    $null -ne $state.RetirementIntent -or
                    [string]$removalIntent.Document.retained_instance_id -cne [string]$state.Operation.Candidate.instance_id -or
                    [string]$removalIntent.Document.activation_sha256 -cne [string]$state.Activation.Sha256 -or
                    [string]$removalIntent.Document.activation_operation_sha256 -cne [string]$state.Operation.Sha256) {
                    throw "Fresh Install removal intent does not bind the retained committed activation."
                }
                $SupersededContractState.Value = $state
                Write-Host "[RECOVERY] Retained the inert removal-intent closure without adopting it as an Install predecessor."
                return $true
            }
            if ($desiredState.CleanupState -eq "PENDING") {
                throw "Pending fresh Install requires the exact durable removal intent."
            }
            $retiredInstanceRoot = Get-InstanceProjectPath `
                -ProjectRoot $ProjectRoot `
                -RelativePath "$($script:InstancesRelativePath)/$($state.Operation.Candidate.instance_id)" `
                -Label "retired committed instance root"
            if (Test-Path -LiteralPath $retiredInstanceRoot) {
                throw "Completed fresh Install cannot supersede activation evidence while its retired instance remains."
            }
            Remove-InstanceActivationContractAttempt -ContractState $state
            Write-Host "[RECOVERY] Superseded completed activation evidence for the exact explicit fresh Install transition."
            return $true
        }
        $selected = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot
        $selectedEvidence = New-InstanceActivationSelectionEvidence -Instance $selected -Context $state.Context
        if (-not (Test-InstanceActivationEvidenceEqual -Left $selectedEvidence -Right $state.Operation.Candidate)) {
            throw "Committed versioned activation does not match current selection."
        }
        Remove-Item -LiteralPath $state.Context.Paths.OperationRoot -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "[RECOVERY] Finalized committed versioned activation evidence."
        return $true
    }

    $entries = Get-InstanceActivationTransactionEntriesFromContract `
        -ContractState $state `
        -ProjectRoot $ProjectRoot
    $rollbackError = $null
    foreach ($entry in @($entries | Sort-Object Index -Descending)) {
        try { Restore-InstanceTransactionEntry -Entry $entry -ProjectRoot $ProjectRoot -AllowUnpublished }
        catch { $rollbackError = $_.Exception.Message; break }
    }
    if ($null -ne $rollbackError) {
        throw "Versioned activation recovery could not prove rollback: $rollbackError"
    }
    Remove-InstanceActivationContractAttempt -ContractState $state
    Write-Host "[RECOVERY] Versioned activation rolled back before selecting a new current instance."
    return $true
}

function Publish-InstanceActivationTransaction {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Candidate,
        [AllowNull()]$PreviousInstance,
        [AllowNull()]$PreviousLastKnownGood,
        [Parameter(Mandatory = $true)][ValidateSet("Install", "Upgrade", "Reinstall")][string]$ActionName,
        [Parameter(Mandatory = $true)][string]$StageRoot,
        [AllowNull()][string]$UninstallStateId,
        [AllowNull()][scriptblock]$VerifyBeforeCommit,
        [AllowNull()][scriptblock]$VerifyBeforeMutation
    )

    $existing = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot
    if ($null -ne $existing) {
        throw "A versioned activation contract already exists and cannot be overwritten by a new attempt."
    }
    $attempt = New-InstanceActivationAttemptIdentity
    $context = New-InstanceActivationContractContext `
        -Manifest $Manifest `
        -ProjectRoot $ProjectRoot `
        -OperationId $attempt.OperationId
    $candidateEvidence = New-InstanceActivationCandidateEvidence -Candidate $Candidate -Context $context
    $currentEvidence = New-InstanceActivationSelectionEvidence -Instance $PreviousInstance -Context $context
    $lastKnownGoodEvidence = New-InstanceActivationSelectionEvidence -Instance $PreviousLastKnownGood -Context $context
    $retirementIntent = $null
    $retirementIntentCreated = $false
    $retirementIntentRelativePath = $null
    $retirementIntentSha256 = $null
    $preparedActivation = New-InstanceActivationRecordDocument `
        -Context $context `
        -Attempt $attempt `
        -Candidate $candidateEvidence `
        -Current $currentEvidence `
        -LastKnownGood $lastKnownGoodEvidence `
        -PublicationPhase PREPARED
    $preparedOperation = New-InstanceActivationOperationDocument `
        -Context $context `
        -Attempt $attempt `
        -Action $ActionName.ToUpperInvariant() `
        -Candidate $candidateEvidence `
        -PreviousActivationRecordSha256 $null `
        -Phase PREPARED `
        -Mutations @()
    Initialize-FreshInstanceActivationContract `
        -Context $context `
        -ActivationDocument $preparedActivation `
        -OperationDocument $preparedOperation `
        -PreserveCurrentSupervisorNamespace | Out-Null

    try {
        if ($null -ne $VerifyBeforeMutation) { & $VerifyBeforeMutation }
        $activation = Get-InstanceActivationEntries `
            -Manifest $Manifest `
            -ProjectRoot $ProjectRoot `
            -Candidate $Candidate `
            -OperationRoot $context.Paths.OperationRoot `
            -ActivationEpoch $attempt.ActivationEpoch `
            -ActionName $ActionName `
            -PreviousInstance $PreviousInstance `
            -UninstallStateId $UninstallStateId `
            -RetainPreviousInstance
        $mutations = @($activation.Entries | ForEach-Object {
            New-InstanceActivationMutationEvidence `
                -Index $_.Index `
                -Target $_.Target `
                -Mutation $_.Mutation `
                -DesiredSha256 $_.DesiredSha256 `
                -ExistedBefore $_.ExistedBefore `
                -PreImageSha256 $_.OriginalSha256
        })
        if ($null -ne $PreviousInstance) {
            $retirementIntent = New-InstanceRetirementIntentDocument `
                -Context $context `
                -Attempt $attempt `
                -SelectedInstance $candidateEvidence `
                -RetiredInstance $currentEvidence
            $retirementIntentText = ConvertTo-InstanceJsonText -Value $retirementIntent
            $retirementsRoot = Split-Path -Parent $context.Paths.RetirementIntentPath
            New-Item -ItemType Directory -Force -Path $retirementsRoot | Out-Null
            Assert-NoReparsePoint -Path $retirementsRoot -Root $ProjectRoot -Label "instance retirements root"
            $retirementIntentCreated = Publish-InstanceActivationFileIfAbsentOrIdentical `
                -Path $context.Paths.RetirementIntentPath `
                -Content $retirementIntentText `
                -ProjectRoot $ProjectRoot `
                -Label "instance retirement intent" `
                -MaximumBytes $script:InstanceRetirementIntentMaximumBytes
            $publishedRetirementIntent = Read-InstanceRetirementIntent -Context $context
            $retirementIntentRelativePath = [string]$publishedRetirementIntent.RelativePath
            $retirementIntentSha256 = [string]$publishedRetirementIntent.Sha256
            Invoke-TestRetirementIntentBindingInterruption
        }
        $preparedOperationWithMutations = New-InstanceActivationOperationDocument `
            -Context $context `
            -Attempt $attempt `
            -Action $ActionName.ToUpperInvariant() `
            -Candidate $candidateEvidence `
            -PreviousActivationRecordSha256 $null `
            -RetirementIntentRelativePath $retirementIntentRelativePath `
            -RetirementIntentSha256 $retirementIntentSha256 `
            -Phase PREPARED `
            -Mutations $mutations
        try {
            Publish-InstanceActivationContractPair `
                -Context $context `
                -ActivationDocument $preparedActivation `
                -OperationDocument $preparedOperationWithMutations `
                -StageRoot $StageRoot
        } catch {
            if ($retirementIntentCreated) {
                Remove-Item -LiteralPath $context.Paths.RetirementIntentPath -Force -ErrorAction SilentlyContinue
            }
            throw
        }

        $activatingActivation = New-InstanceActivationRecordDocument `
            -Context $context `
            -Attempt $attempt `
            -Candidate $candidateEvidence `
            -Current $currentEvidence `
            -LastKnownGood $lastKnownGoodEvidence `
            -PublicationPhase ACTIVATING
        $activatingOperation = New-InstanceActivationOperationDocument `
            -Context $context `
            -Attempt $attempt `
            -Action $ActionName.ToUpperInvariant() `
            -Candidate $candidateEvidence `
            -PreviousActivationRecordSha256 $null `
            -RetirementIntentRelativePath $retirementIntentRelativePath `
            -RetirementIntentSha256 $retirementIntentSha256 `
            -Phase ACTIVATING `
            -Mutations $mutations
        Publish-InstanceActivationContractPair `
            -Context $context `
            -ActivationDocument $activatingActivation `
            -OperationDocument $activatingOperation `
            -StageRoot $StageRoot

        $publishedEntries = New-Object System.Collections.Generic.List[object]
        try {
            if ($null -ne $VerifyBeforeMutation) { & $VerifyBeforeMutation }
            foreach ($entry in @($activation.Entries)) {
                Assert-NoReparsePoint -Path $entry.TargetPath -Root $ProjectRoot -Label "instance activation target"
                if ($entry.ExistedBefore) {
                    if (-not (Test-Path -LiteralPath $entry.TargetPath -PathType Leaf) -or
                        -not [string]::Equals((Get-FileSha256 -Path $entry.TargetPath), [string]$entry.OriginalSha256, [StringComparison]::OrdinalIgnoreCase)) {
                        throw "Instance activation target changed after preflight: $($entry.Target)"
                    }
                } elseif (Test-Path -LiteralPath $entry.TargetPath) {
                    throw "Instance activation target appeared after preflight: $($entry.Target)"
                }
                New-Item -ItemType Directory -Force -Path (Split-Path -Parent $entry.TargetPath) | Out-Null
                if ($entry.Mutation -eq "Write") {
                    if ($entry.ExistedBefore) {
                        [System.IO.File]::Replace($entry.StagePath, $entry.TargetPath, $entry.BackupPath, $true)
                        if (-not [string]::Equals((Get-FileSha256 -Path $entry.BackupPath), [string]$entry.OriginalSha256, [StringComparison]::OrdinalIgnoreCase)) {
                            throw "Instance activation replacement pre-image verification failed: $($entry.Target)"
                        }
                    } else {
                        [System.IO.File]::Move($entry.StagePath, $entry.TargetPath)
                    }
                    if (-not [string]::Equals((Get-FileSha256 -Path $entry.TargetPath), [string]$entry.DesiredSha256, [StringComparison]::OrdinalIgnoreCase)) {
                        throw "Instance activation publication verification failed: $($entry.Target)"
                    }
                } elseif ($entry.ExistedBefore) {
                    [System.IO.File]::Copy($entry.TargetPath, $entry.BackupPath, $true)
                    [System.IO.File]::Delete($entry.TargetPath)
                }
                $publishedEntries.Add($entry)
                Add-MaterializerMutationScope -Scope "instance_activation"
                Invoke-TestFaultAfterMutation
            }
            if ($null -ne $VerifyBeforeCommit) { & $VerifyBeforeCommit }
            $committedActivation = New-InstanceActivationRecordDocument `
                -Context $context `
                -Attempt $attempt `
                -Candidate $candidateEvidence `
                -Current $candidateEvidence `
                -LastKnownGood $candidateEvidence `
                -PublicationPhase COMMITTED
            $committedOperation = New-InstanceActivationOperationDocument `
                -Context $context `
                -Attempt $attempt `
                -Action $ActionName.ToUpperInvariant() `
                -Candidate $candidateEvidence `
                -PreviousActivationRecordSha256 $null `
                -RetirementIntentRelativePath $retirementIntentRelativePath `
                -RetirementIntentSha256 $retirementIntentSha256 `
                -Phase COMMITTED `
                -Mutations $mutations
            Publish-InstanceActivationContractPair `
                -Context $context `
                -ActivationDocument $committedActivation `
                -OperationDocument $committedOperation `
                -StageRoot $StageRoot
            Remove-Item -LiteralPath $context.Paths.OperationRoot -Recurse -Force -ErrorAction SilentlyContinue
        } catch {
            $originalError = $_.Exception.Message
            $rollbackError = $null
            foreach ($entry in @($publishedEntries | Sort-Object Index -Descending)) {
                try { Restore-InstanceTransactionEntry -Entry $entry -ProjectRoot $ProjectRoot }
                catch { $rollbackError = $_.Exception.Message; break }
            }
            if ($null -ne $rollbackError) {
                throw "Instance activation failed and rollback was not proven: $originalError; $rollbackError"
            }
            throw $originalError
        }
        return [pscustomobject]@{
            StateId = $activation.StateId
            CandidateEvidence = $candidateEvidence
            Context = $context
            Attempt = $attempt
            RetirementIntent = $retirementIntent
        }
    } catch {
        throw
    }
}

function ConvertTo-InstanceJsonText {
    param([Parameter(Mandatory = $true)]$Value)

    return (($Value | ConvertTo-Json -Depth 16).Replace("`r`n", "`n").TrimEnd("`n") + "`n")
}

function Publish-InstanceAtomicText {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content,
        [Parameter(Mandatory = $true)][string]$StageRoot
    )

    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Path) | Out-Null
    $stagePath = Join-Path $StageRoot ("instance-write-$([guid]::NewGuid().ToString('N')).tmp")
    try {
        Write-DurableUtf8File -Path $stagePath -Content $Content
        Publish-TransactionFile -StagePath $stagePath -TargetPath $Path
    } finally {
        Remove-Item -LiteralPath $stagePath -Force -ErrorAction SilentlyContinue
    }
}

function Get-InstanceProjectPath {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$RelativePath,
        [Parameter(Mandatory = $true)][string]$Label
    )

    $path = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath $RelativePath -Label $Label
    Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label $Label
    return $path
}

function Get-InstanceDesiredState {
    param([Parameter(Mandatory = $true)][string]$ProjectRoot)

    $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceDesiredStateRelativePath -Label "instance desired state"
    if (-not (Test-Path -LiteralPath $path)) {
        $legacy = Get-ProjectIntegrationState -ProjectRoot $ProjectRoot
        return [pscustomobject]@{
            Present = $legacy.Present
            DesiredState = if ($legacy.Uninstalled) { "UNINSTALLED" } else { "INSTALLED" }
            StateId = $legacy.StateId
            CleanupState = $legacy.CleanupState
            Path = $path
            Legacy = $legacy.Present
        }
    }
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Instance desired state is not a regular file: $path"
    }
    $document = (Read-BoundedJsonDocument -Path $path -Label "instance desired state" -MaximumBytes (64 * 1024)).Document
    $state = Get-RequiredJsonString -Object $document -Name "desired_state" -Label "instance desired state"
    $stateId = Get-RequiredJsonString -Object $document -Name "state_id" -Label "instance desired state"
    $cleanupState = Get-RequiredJsonString -Object $document -Name "cleanup_state" -Label "instance desired state"
    if ((Get-RequiredJsonInt32 -Object $document -Name "schema_version" -Label "instance desired state") -ne 1 -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "managed_by" -Label "instance desired state"), $script:ManagedBy, [StringComparison]::Ordinal) -or
        $state -cnotin @("INSTALLED", "UNINSTALLED") -or
        $stateId -cnotmatch '^[0-9a-f]{32}$' -or
        $cleanupState -cnotin @("COMPLETE", "PENDING") -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "project_identity" -Label "instance desired state"), (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal) -or
        -not [string]::Equals([System.IO.Path]::GetFullPath((Get-RequiredJsonString -Object $document -Name "project_root" -Label "instance desired state")), [System.IO.Path]::GetFullPath($ProjectRoot), [StringComparison]::OrdinalIgnoreCase)) {
        throw "Instance desired state identity or schema is invalid."
    }
    return [pscustomobject]@{
        Present = $true
        DesiredState = $state
        StateId = $stateId
        CleanupState = $cleanupState
        Path = $path
        Legacy = $false
    }
}

function Get-FailedPreparationGeneratedFiles {
    param([string]$ProjectRoot, [string]$InstanceId)
    # Versioned adapter projections and pinned Provider cache.rs declarations.
    # Capture bytes are retained effects, never execution/readiness evidence.
    $root = "$($script:InstancesRelativePath)/$InstanceId"
    $allowed = @{'instance.json' = $true; 'watch/management.lock' = $true; 'watch/coordinator/coordinator.log' = $true}
    foreach ($name in @('codedb-mcp.toml', 'codedb-mcp.watch.toml')) {
        $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$root/config/$name" -Label 'failed candidate config'
        if (-not (Test-Path -LiteralPath $path)) { continue }
        Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label 'failed candidate config'
        $item = Get-Item -LiteralPath $path -Force
        if ($item.PSIsContainer -or $item.Length -gt 131072) { throw 'Failed candidate config is not bounded.' }
        $section = ''; $storage = @(); $logs = @()
        foreach ($line in [IO.File]::ReadAllLines($path)) {
            if ($line -cmatch '^\s*\[([^\]]+)\]\s*(?:#.*)?$') { $section = $Matches[1] }
            elseif ($section -ceq 'storage' -and $line -cmatch '^\s*dir\s*=\s*"([^"]+)"\s*(?:#.*)?$') { $storage += $Matches[1] }
            elseif ($section -ceq 'logging' -and $line -cmatch '^\s*file\s*=\s*"([^"]+)"\s*(?:#.*)?$') { $logs += $Matches[1] }
        }
        if ($storage.Count -ne 1 -or $storage[0] -cne "$root/index") { throw 'Failed candidate config storage is not candidate-bound.' }
        if ($name -ceq 'codedb-mcp.watch.toml') {
            if ($logs.Count -ne 1 -or $logs[0] -cne "$root/logs/codedb-watch.log") { throw 'Failed candidate watch log is not candidate-bound.' }
            $allowed['logs/codedb-watch.log'] = $true
        }
        $allowed["config/$name"] = $true
    }
    $adapterRelative = (Get-CodedbTextAdapterOutputContract).RootRelativePath
    $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$root/$adapterRelative/manifest.json" -Label 'failed candidate adapter'
    if (Test-Path -LiteralPath $path) {
        Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label 'failed candidate adapter'
        $doc = (Read-BoundedJsonDocument -Path $path -Label 'failed candidate adapter' -MaximumBytes 131072).Document
        $slug = ConvertTo-MaterializerProjectSlug -Value (Split-Path -Leaf ([IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\', '/')))
        if ((Get-RequiredJsonInt32 -Object $doc -Name 'schemaVersion' -Label 'failed candidate adapter') -notin @(1, 2) -or
            (Get-RequiredJsonString -Object $doc -Name 'adapter' -Label 'failed candidate adapter') -cne 'shader-hlsl-text-index' -or
            (Get-RequiredJsonString -Object $doc -Name 'output' -Label 'failed candidate adapter') -cne "$root/$adapterRelative" -or
            (Get-RequiredJsonString -Object $doc -Name 'providerName' -Label 'failed candidate adapter') -cne "codedb-$slug-$($InstanceId.Substring(0, 8))") {
            throw 'Failed candidate adapter is not candidate-bound.'
        }
        foreach ($name in @('manifest.json', 'files.jsonl', 'index.jsonl')) { $allowed["$adapterRelative/$name"] = $true }
    }
    $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$root/index/manifest.json" -Label 'failed candidate index'
    if (Test-Path -LiteralPath $path) {
        Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label 'failed candidate index'
        $doc = (Read-BoundedJsonDocument -Path $path -Label 'failed candidate index' -MaximumBytes 131072).Document
        $fields = [ordered]@{payload_file='index';outlines_file='outlines';outlines_index_file='outlines_index';fingerprints_file='fingerprints';deps_file='deps';bm25_postings_file='bm25'}
        $generation = ''
        foreach ($field in $fields.Keys) {
            $name = Get-RequiredJsonString -Object $doc -Name $field -Label 'failed candidate index'
            $suffix = if ($field -ceq 'bm25_postings_file') {'postings'} else {'bin'}
            if ($name -cnotmatch ('^' + $fields[$field] + '\.([0-9]{1,20}\.[0-9]{1,10}\.[0-9]{1,20})\.' + $suffix + '$')) { throw 'Failed candidate index output is unowned.' }
            $token = $Matches[1]
            if ($generation -eq '') {$generation = $token}
            if ($generation -cne $token) { throw 'Failed candidate index output generations conflict.' }
            $allowed["index/$name"] = $true
        }
        $allowed['index/manifest.json'] = $true
    }
    $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$root/watch/lifecycle/desired-state.json" -Label 'failed candidate lifecycle'
    if (Test-Path -LiteralPath $path) {
        Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label 'failed candidate lifecycle'
        $doc = (Read-BoundedJsonDocument -Path $path -Label 'failed candidate lifecycle' -MaximumBytes 131072).Document
        if ((Get-RequiredJsonInt32 -Object $doc -Name 'schema_version' -Label 'failed candidate lifecycle') -ne 1 -or
            (Get-RequiredJsonString -Object $doc -Name 'managed_by' -Label 'failed candidate lifecycle') -cne $script:ManagedBy -or
            (Get-RequiredJsonString -Object $doc -Name 'project_identity' -Label 'failed candidate lifecycle') -cne (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot) -or
            -not [string]::Equals((Get-RequiredJsonString -Object $doc -Name 'project_root' -Label 'failed candidate lifecycle'), [IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\','/'), [StringComparison]::OrdinalIgnoreCase) -or
            (Get-RequiredJsonString -Object $doc -Name 'desired_state' -Label 'failed candidate lifecycle') -cnotin @('enabled','disabled')) { throw 'Failed candidate lifecycle identity conflicts.' }
        $allowed['watch/lifecycle/desired-state.json'] = $true
    }
    return $allowed
}

function Get-FailedPreparationEffects {
    param([string]$ProjectRoot, [string]$InstanceId, [string]$GenerationId, [AllowNull()]$Manifest, [AllowNull()]$Generation)

    # Walk only the candidate and its exact host/bootstrap roots, checking each
    # directory before enumerating children. Never use recursive traversal here.
    $instanceRelative = "$($script:InstancesRelativePath)/$InstanceId"
    $generationRelative = "AIWork/.runtime/codedb/host/generations/$GenerationId"
    $roots = @($instanceRelative, $generationRelative, 'AIWork/codedb')
    $flatDirectories = @{}
    if ($null -ne $Manifest) {
        $flatPaths = @($Manifest.Files | Where-Object { $_.Target.StartsWith('AIWork/codedb/', [StringComparison]::Ordinal) } | ForEach-Object { $_.Target })
        $generationManifestPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath ($generationRelative + '/generation-manifest.json') -Label 'failed preparation bootstrap authority'
        $generationDocument = (Read-BoundedJsonDocument -Path $generationManifestPath -Label 'failed preparation bootstrap authority' -MaximumBytes 1048576).Document
        $flatPaths += @($generationDocument.files | ForEach-Object { 'AIWork/codedb/' + $_.path })
        foreach ($flatPath in $flatPaths) {
            while ($flatPath.Contains('/')) {
                $flatPath = $flatPath.Substring(0, $flatPath.LastIndexOf('/'))
                $flatDirectories[$flatPath] = $true
            }
        }
    }
    $entries = @{}
    $generatedFiles = Get-FailedPreparationGeneratedFiles -ProjectRoot $ProjectRoot -InstanceId $InstanceId
    $queue = New-Object 'System.Collections.Generic.Queue[string]'
    foreach ($root in $roots) { $queue.Enqueue($root) }
    while ($queue.Count -gt 0) {
        $relative = $queue.Dequeue()
        $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $relative -Label 'failed preparation effect'
        Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label "failed preparation effect $relative"
        if (-not (Test-Path -LiteralPath $path)) {
            if ($relative -ceq 'AIWork/codedb') { continue }
            throw "Failed preparation retained effect is missing: $relative."
        }
        $item = Get-Item -LiteralPath $path -Force -ErrorAction Stop
        if ($entries.Count -ge 512) { throw 'Failed preparation effect inventory exceeds 512 entries.' }
        $hash = ''
        if (-not $item.PSIsContainer) {
            $hash = Get-FileSha256 -Path $path
            if ($relative.StartsWith($instanceRelative + '/', [StringComparison]::Ordinal)) {
                $local = $relative.Substring($instanceRelative.Length + 1)
                if (-not $generatedFiles.ContainsKey($local) -and
                    -not (Test-CodedbTextAdapterRetainedOutputPath -RelativePath $local -DescendantOnly) -and
                    $local -cnotmatch '^watch/lifecycle/editor-leases/[0-9a-f]{32}\.json$' -and $local -cnotmatch '^tmp/native-[0-9a-f]{32}\.(stdout|stderr)\.log$') {
                    throw "Failed preparation contains unexpected mutable bytes outside declared output trees: $local."
                }
            } elseif ($relative.StartsWith('AIWork/codedb/', [StringComparison]::Ordinal) -and $null -ne $Manifest) {
                $owned = $Manifest.TargetMap.ContainsKey($relative) -and $hash -ceq [string]$Manifest.TargetMap[$relative].Sha256
                if (-not $owned -and $null -ne $Generation) {
                    $local = $relative.Substring('AIWork/codedb/'.Length)
                    $oldPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath ($generationRelative + '/' + $local) -Label 'old bootstrap source'
                    $owned = (Test-Path -LiteralPath $oldPath -PathType Leaf) -and $hash -ceq (Get-FileSha256 -Path $oldPath)
                    if ($local -ceq 'wrapper/codedb-project-wrapper.mjs') { $owned = $hash -ceq [string]$Generation.StableWrapperSha256 }
                }
                if (-not $owned) { throw 'Failed preparation bootstrap contains unowned or drifted bytes.' }
            }
        } else {
            if ($null -ne $Manifest -and $relative.StartsWith('AIWork/codedb/', [StringComparison]::Ordinal) -and -not $flatDirectories.ContainsKey($relative)) {
                throw 'Failed preparation bootstrap contains an unexpected directory.'
            }
            if ($relative.StartsWith($instanceRelative + '/', [StringComparison]::Ordinal)) {
                $local = $relative.Substring($instanceRelative.Length + 1)
                if ($local -cnotin @($script:InstanceAllowedDirectories + @((Get-CodedbTextAdapterOutputContract).RootRelativePath, 'watch/coordinator', 'watch/lifecycle', 'watch/lifecycle/editor-leases')) -and
                    -not (Test-CodedbTextAdapterRetainedOutputPath -RelativePath $local)) {
                    throw "Failed preparation contains an unexpected mutable directory outside declared output trees: $local."
                }
            }
            foreach ($child in @(Get-ChildItem -LiteralPath $path -Force -ErrorAction Stop)) {
                if ($queue.Count + $entries.Count -ge 512) { throw 'Failed preparation effect inventory exceeds 512 entries.' }
                $queue.Enqueue($relative + '/' + $child.Name)
            }
        }
        # Bootstrap files are shared activation state, authenticated above against
        # Package/selected-generation bytes, rather than immutable candidate effects.
        # The launcher's original observation is also recorded separately.
        if (-not $item.PSIsContainer -and $relative -cin @(Get-InstanceBootstrapTargets)) { continue }
        $entries[$relative] = [ordered]@{ relative_path = $relative; kind = $(if ($item.PSIsContainer) { 'DIRECTORY' } else { 'FILE' }); sha256 = $hash }
    }
    # Bind all ancestors without traversing their unrelated siblings.
    foreach ($root in $roots) {
        $ancestor = $root
        while ($ancestor.Contains('/')) {
            $ancestor = $ancestor.Substring(0, $ancestor.LastIndexOf('/'))
            if (-not $entries.ContainsKey($ancestor)) {
                $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $ancestor -Label 'failed preparation ancestor'
                if (-not (Test-Path -LiteralPath $path -PathType Container)) { throw 'Failed preparation ancestor is missing.' }
                $entries[$ancestor] = [ordered]@{ relative_path = $ancestor; kind = 'DIRECTORY'; sha256 = '' }
            }
        }
    }
    if ($entries.Count -gt 512) { throw 'Failed preparation effect inventory exceeds 512 entries.' }
    $paths = [string[]]@($entries.Keys)
    [Array]::Sort($paths, [StringComparer]::Ordinal)
    foreach ($path in $paths) { $entries[$path] }
}

function Get-FailedPreparationFingerprint {
    param($Document)
    $canonical = [ordered]@{}
    foreach ($name in @('schema_version', 'managed_by', 'project_root', 'project_identity', 'state_id', 'operation_id', 'authority_kind', 'retained_instance_id', 'retained_instance_manifest_sha256', 'retained_generation_id', 'retained_generation_manifest_sha256', 'retained_wrapper_sha256')) {
        $canonical[$name] = $Document.$name
    }
    $canonical.retained_effects = @($Document.retained_effects | ForEach-Object {
        [ordered]@{ relative_path = $_.relative_path; kind = $_.kind; sha256 = $_.sha256 }
    })
    return Get-TextSha256 -Text (ConvertTo-InstanceJsonText -Value $canonical)
}

function Assert-FailedPreparationWrapper {
    param([string]$ProjectRoot, $Document, [AllowNull()]$Manifest, [switch]$AllowActivationHandoff, [switch]$HistoricalObservation)
    $target = 'AIWork/codedb/wrapper/codedb-project-wrapper.mjs'
    $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $target -Label 'retained shared wrapper'
    $actual = ''
    if (Test-Path -LiteralPath $path) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Retained shared wrapper is not a regular file.' }
        $actual = Get-FileSha256 -Path $path
    }
    $original = [string]$Document.retained_wrapper_sha256
    if ($actual -ceq $original) { return 'ORIGINAL' }
    if (-not $AllowActivationHandoff -or $null -eq $Manifest) { throw 'Retained shared wrapper changed outside an Install handoff.' }
    $historicalSelection = $null
    if ($HistoricalObservation) {
        # This branch is read-only and only reachable after the caller has
        # independently classified the selected predecessor as TRUSTED_PREVIOUS.
        # Its runtime authority comes from the Package-declared predecessor tuple,
        # never from the target Package or the retained record's self-declared hash.
        $historicalSelection = Get-ValidatedRemoveIntegrationSelection -Manifest $Manifest -ProjectRoot $ProjectRoot -OwnerIdentityVersion 2
        if ($historicalSelection.Generation.Disposition -cne 'TRUSTED_PREVIOUS') { throw 'Historical wrapper observation requires a Package-declared predecessor selection.' }
        $state = Get-RemoveIntegrationActivationState -Manifest $Manifest -AuthorityKind VERSIONED_V2 -OwnerIdentityVersion 2 -ProjectRoot $ProjectRoot -Selection $historicalSelection
    } else {
        $state = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot
    }
    if ($null -eq $state) { throw 'Retained shared wrapper has no activation handoff authority.' }
    if ($state.Operation.Phase -ceq 'COMMITTED') {
        $selected = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot
        $selectionEvidence = if ($null -ne $historicalSelection) {
            # COMMITTED historical documents record CURRENT relative to the
            # original Package. The historical reader already cross-bound this
            # exact identity; preserve that meaning instead of target disposition.
            New-InstanceActivationEvidence -InstanceId $selected.InstanceId -GenerationId $selected.Generation.GenerationId -InstanceManifestSha256 $selected.ManifestSha256 -GenerationManifestSha256 ([string]$selected.Manifest.generation_manifest_sha256) -GenerationDisposition CURRENT
        } else { New-InstanceActivationSelectionEvidence -Instance $selected -Context $state.Context }
        if ($selected.InstanceId -ceq $Document.retained_instance_id -or $selected.Manifest.state -cne 'READY' -or
            -not (Test-InstanceActivationEvidenceEqual -Left $selectionEvidence -Right $state.Operation.Candidate) -or
            -not (Test-InstanceActivationEvidenceEqual -Left $selectionEvidence -Right $state.Activation.Current) -or
            $actual -cne [string]$selected.Generation.StableWrapperSha256) { throw 'Retained shared wrapper committed authority is invalid.' }
        return 'COMMITTED'
    }
    $canonical = Get-InstanceManifestExpectedHash -Manifest $Manifest -Target $target
    $mutations = @($state.Operation.Mutations | Where-Object { $_.target -ceq $target })
    if ($state.Operation.Phase -cne 'ACTIVATING' -or $state.Operation.Action -cne 'INSTALL' -or
        $state.Operation.Candidate.instance_id -ceq $Document.retained_instance_id -or $mutations.Count -ne 1 -or
        $mutations[0].mutation -cne 'write' -or $mutations[0].desired_sha256 -cne $canonical -or $actual -cne $canonical -or
        [bool]$mutations[0].existed_before -ne (-not [string]::IsNullOrEmpty($original)) -or
        [string]$mutations[0].pre_image_sha256 -cne $original) { throw 'Retained shared wrapper Install journal binding is invalid.' }
    $candidateRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath ($script:InstancesRelativePath + '/' + $state.Operation.Candidate.instance_id) -Label 'wrapper handoff candidate'
    $candidate = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $candidateRoot
    if ($candidate.Manifest.state -cne 'READY' -or (Get-FileSha256 -Path $candidate.ManifestPath) -cne $state.Operation.Candidate.instance_manifest_sha256 -or
        $null -eq (Get-ValidatedInstanceAvailabilityEvidence -ProjectRoot $ProjectRoot -Instance $candidate)) { throw 'Retained shared wrapper handoff candidate is not verified.' }
    return 'INSTALLING'
}

function Assert-FailedPreparationEffects {
    param([string]$ProjectRoot, $Document, [Parameter(Mandatory = $true)]$Manifest)
    $effects = Get-RequiredJsonArray -Object $Document -Name 'retained_effects' -Label 'failed preparation intent'
    if ($effects.Count -eq 0 -or $effects.Count -gt 512) { throw 'Failed preparation effect count is invalid.' }
    $seen = @{}; $previous = ''
    foreach ($effect in $effects) {
        Assert-RemoveIntegrationJsonFields -Object $effect -Label 'failed preparation effect' -Required @('relative_path', 'kind', 'sha256')
        $relative = Get-RequiredJsonString -Object $effect -Name 'relative_path' -Label 'failed preparation effect'
        if ($relative -cne (ConvertTo-SafeRelativePath -Path $relative -Label 'failed preparation effect') -or
            $seen.ContainsKey($relative) -or [StringComparer]::Ordinal.Compare($previous, $relative) -ge 0) { throw 'Failed preparation effect paths are invalid or duplicated.' }
        $seen[$relative] = $true; $previous = $relative
        if (($effect.kind -ceq 'FILE' -and $effect.sha256 -cnotmatch '^[0-9a-f]{64}$') -or
            ($effect.kind -ceq 'DIRECTORY' -and $effect.sha256 -cne '') -or $effect.kind -cnotin @('FILE', 'DIRECTORY')) { throw 'Failed preparation effect type or hash is invalid.' }
    }
    if ((Get-FailedPreparationFingerprint -Document $Document) -cne $Document.authority_fingerprint) { throw 'Failed preparation authority fingerprint changed.' }
    $generationRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath ("AIWork/.runtime/codedb/host/generations/" + $Document.retained_generation_id) -Label 'retained bootstrap generation'
    $generation = [pscustomobject]@{ GenerationRoot = $generationRoot; StableWrapperSha256 = $Document.retained_wrapper_sha256 }
    # Reauthenticate shared bytes on every observation, including when they are
    # excluded from the immutable snapshot. The caller also verifies this retained
    # generation against the Package and the original generation-manifest hash.
    $actual = @(Get-FailedPreparationEffects -ProjectRoot $ProjectRoot -InstanceId $Document.retained_instance_id -GenerationId $Document.retained_generation_id -Manifest $Manifest -Generation $generation)
    # Only fixed bootstrap ancestors may be created by the shared handoff.
    $actual = @($actual | Where-Object {
        if ($seen.ContainsKey($_.relative_path)) { return $true }
        if ($_.kind -ceq 'DIRECTORY' -and $_.relative_path -cin @('AIWork/codedb', 'AIWork/codedb/wrapper', 'AIWork/codedb/shared')) { return $false }
        return $true
    })
    # Preserve historical serialized observations/fingerprints. Older snapshots
    # included this now-shared dependency; its current bytes were authenticated
    # above rather than silently trusting or rewriting the historical hash.
    $immutableEffects = @($effects | Where-Object { $_.relative_path -cne 'AIWork/codedb/shared/codedb-instance-manifest-contract.mjs' })
    if ((ConvertTo-InstanceJsonText -Value $actual) -cne (ConvertTo-InstanceJsonText -Value @($immutableEffects | ForEach-Object { [ordered]@{ relative_path = $_.relative_path; kind = $_.kind; sha256 = $_.sha256 } }))) {
        throw 'Failed preparation retained effect snapshot changed.'
    }
    $root = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$($script:InstancesRelativePath)/$($Document.retained_instance_id)" -Label 'failed preparation instance'
    $evidence = [pscustomobject]@{ InstanceRoot = $root; EditorLeaseRoot = Join-Path $root 'watch/lifecycle/editor-leases' }
    $holders = Get-InstanceEditorLeaseEvidence -Evidence $evidence -ProjectRoot $ProjectRoot
    if ($holders.Live.Count -gt 0 -or $holders.Invalid.Count -gt 0) { throw 'Failed preparation holder is live or ambiguous.' }
}

function Get-FailedPreparationRemovalAuthority {
    param($Manifest, [string]$ProjectRoot, [switch]$AllowNone)
    $controlRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceControlRelativePath -Label 'failed preparation control'
    if (Test-Path -LiteralPath $controlRoot) {
        foreach ($entry in @(Get-ChildItem -LiteralPath $controlRoot -Force)) {
            Assert-NoReparsePoint -Path $entry.FullName -Root $ProjectRoot -Label 'failed preparation control entry'
            if ($entry.Name -cnotin @('operation.json', 'operations', 'desired-state.json', 'removal-intents')) { throw 'Failed preparation conflicts with unknown control authority.' }
        }
    }
    $hostRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath 'AIWork/.runtime/codedb/host' -Label 'failed preparation host'
    if (Test-Path -LiteralPath $hostRoot) {
        foreach ($entry in @(Get-ChildItem -LiteralPath $hostRoot -Force)) {
            Assert-NoReparsePoint -Path $entry.FullName -Root $ProjectRoot -Label 'failed preparation host entry'
            if ($entry.Name -cne 'generations' -or -not $entry.PSIsContainer) { throw 'Failed preparation conflicts with active or unknown host authority.' }
        }
    }
    foreach ($relative in @($script:InstanceCurrentRelativePath, $script:InstanceLastKnownGoodRelativePath, $script:CurrentPointerRelativePath, $script:LastKnownGoodPointerRelativePath,
        "$($script:InstanceControlRelativePath)/contracts", "$($script:InstanceControlRelativePath)/supervisor", $script:InstanceRetiredRelativePath)) {
        $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $relative -Label 'failed preparation conflicting authority'
        if (Test-Path -LiteralPath $path) { throw 'Failed preparation conflicts with selected, active or Supervisor authority.' }
    }
    $root = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstancesRelativePath -Label 'failed preparation instances'
    if (-not (Test-Path -LiteralPath $root -PathType Container)) { throw 'Failed preparation requires one exactly bound instance.' }
    $bound = @{}; $generations = @{}
    foreach ($intent in @(Get-InstanceRemovalIntents -Manifest $Manifest -ProjectRoot $ProjectRoot)) {
        if ($bound.ContainsKey($intent.InstanceId)) { throw 'Failed preparation retained candidate binding is duplicated.' }
        $bound[$intent.InstanceId] = $true
        $generations[[string]$intent.Document.retained_generation_id] = $true
    }
    $instances = @()
    foreach ($item in @(Get-ChildItem -LiteralPath $root -Force)) {
        Assert-NoReparsePoint -Path $item.FullName -Root $ProjectRoot -Label 'failed preparation candidate'
        if (-not $item.PSIsContainer -or $item.Name -cnotmatch '^[0-9a-f]{32}$') { throw 'Failed preparation contains an unknown instance entry.' }
        if (-not $bound.ContainsKey($item.Name)) { $instances += $item }
    }
    if ($instances.Count -eq 0 -and $AllowNone) { return $null }
    if ($instances.Count -ne 1) { throw 'Failed preparation requires one exactly bound instance.' }
    # Bound mutable traversal before the existing full manifest/generation reader.
    $instancePath = Join-Path $instances[0].FullName 'instance.json'
    Assert-NoReparsePoint -Path $instancePath -Root $ProjectRoot -Label 'failed preparation manifest'
    $document = (Read-BoundedJsonDocument -Path $instancePath -Label 'failed preparation manifest' -MaximumBytes 131072).Document
    Assert-InstanceManifestOrigin -Document $document
    if ($document.state -cne 'PROVISIONING' -or $document.verified_at_utc -cne '' -or
        $null -eq $document.PSObject.Properties['originating_action'] -or $document.originating_action.action -cne 'INSTALL') { throw 'Failed preparation requires an unverified original INSTALL manifest.' }
    $generationRoots = @(Get-ChildItem -LiteralPath (Join-Path $hostRoot 'generations') -Force -ErrorAction Stop)
    $generations[[string]$document.generation_id] = $true
    if ($generationRoots.Count -ne $generations.Count) { throw 'Failed preparation host generation is ambiguous.' }
    foreach ($generationRoot in $generationRoots) {
        Assert-NoReparsePoint -Path $generationRoot.FullName -Root $ProjectRoot -Label 'failed preparation generation'
        if (-not $generationRoot.PSIsContainer -or -not $generations.ContainsKey($generationRoot.Name)) { throw 'Failed preparation host generation is ambiguous.' }
    }
    $null = @(Get-FailedPreparationEffects -ProjectRoot $ProjectRoot -InstanceId $instances[0].Name -GenerationId $document.generation_id)
    $evidence = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $instances[0].FullName -AllowProvisioning -FailedPreparation
    $effects = @(Get-FailedPreparationEffects -ProjectRoot $ProjectRoot -InstanceId $evidence.InstanceId -GenerationId $document.generation_id -Manifest $Manifest -Generation $evidence.Generation)
    $holders = Get-InstanceRetirementHolderEvidence -Evidence $evidence -ProjectRoot $ProjectRoot
    if (-not $holders.Clear) { throw 'Failed preparation holder is live or ambiguous.' }
    $null = Get-RepairMcpConfigPlan -ProjectRoot $ProjectRoot -RemoveManagedKeys -UninstallStateId ([guid]::Empty.ToString('N'))
    $wrapperPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath 'AIWork/codedb/wrapper/codedb-project-wrapper.mjs' -Label 'failed preparation shared wrapper'
    $wrapperHash = if (Test-Path -LiteralPath $wrapperPath -PathType Leaf) { Get-FileSha256 -Path $wrapperPath } else { '' }
    return [pscustomobject]@{ Kind = 'FAILED_PREPARATION'; Selection = $null; Evidence = $evidence; Effects = $effects; WrapperSha256 = $wrapperHash; Fingerprint = Get-TextSha256 -Text ((ConvertTo-InstanceJsonText -Value $effects) + 'wrapper=' + $wrapperHash) }
}

function New-FailedPreparationRemovalIntentDocument {
    param([string]$ProjectRoot, [string]$StateId, $Authority)
    $evidence = $Authority.Evidence
    $document = [ordered]@{
        schema_version = 2; managed_by = $script:ManagedBy
        project_root = [IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\', '/')
        project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
        state_id = $StateId; operation_id = $StateId; authority_kind = 'FAILED_PREPARATION'
        authority_fingerprint = ''
        retained_instance_id = $evidence.InstanceId
        retained_instance_manifest_sha256 = Get-FileSha256 -Path $evidence.ManifestPath
        retained_generation_id = [string]$evidence.Manifest.generation_id
        retained_generation_manifest_sha256 = [string]$evidence.Manifest.generation_manifest_sha256
        retained_wrapper_sha256 = [string]$Authority.WrapperSha256
        retained_effects = @($Authority.Effects)
    }
    $document.authority_fingerprint = Get-FailedPreparationFingerprint -Document $document
    if ([Text.Encoding]::UTF8.GetByteCount((ConvertTo-InstanceJsonText -Value $document)) -gt 131072) { throw 'Failed preparation intent exceeds 128 KiB.' }
    return $document
}

function Get-InstanceRemovalIntent {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$StateId,
        [AllowNull()]$Manifest,
        [switch]$HistoricalObservation
    )

    if ($StateId -cnotmatch '^[0-9a-f]{32}$') { throw "Removal intent state identity is invalid." }
    $relativePath = "$($script:InstanceRemovalIntentsRelativePath)/$StateId.json"
    $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $relativePath -Label "project removal intent"
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Project removal intent is missing." }
    $document = (Read-BoundedJsonDocument -Path $path -Label "project removal intent" -MaximumBytes (128 * 1024)).Document
    $schema = Get-RequiredJsonInt32 -Object $document -Name 'schema_version' -Label 'project removal intent'
    $failedPreparation = $schema -eq 2
    $required = @(
        "schema_version", "managed_by", "project_root", "project_identity", "state_id",
        "operation_id", "authority_fingerprint", "selection_sha256", "activation_sha256",
        "activation_operation_sha256", "retained_instance_id", "retained_instance_manifest_sha256",
        "retained_generation_id", "retained_generation_manifest_sha256", "retained_wrapper_sha256"
    )
    $actual = @($document.PSObject.Properties.Name)
    if ($failedPreparation) {
        $required = @($required | Where-Object { $_ -cnotin @('selection_sha256', 'activation_sha256', 'activation_operation_sha256') }) + @('authority_kind', 'retained_effects')
    }
    if ($actual.Count -ne $required.Count -or @($actual | Where-Object { $_ -cnotin $required }).Count -ne 0) {
        throw "Project removal intent fields are invalid."
    }
    $instanceId = Get-RequiredJsonString -Object $document -Name "retained_instance_id" -Label "project removal intent"
    $instanceHash = Get-RequiredJsonString -Object $document -Name "retained_instance_manifest_sha256" -Label "project removal intent"
    $generationHash = Get-RequiredJsonString -Object $document -Name "retained_generation_manifest_sha256" -Label "project removal intent"
    $activationHash = if ($failedPreparation) { '' } else { [string]$document.activation_sha256 }
    $operationHash = if ($failedPreparation) { '' } else { [string]$document.activation_operation_sha256 }
    if ($schema -notin @(1, 2) -or
        -not [string]::Equals([string]$document.managed_by, $script:ManagedBy, [StringComparison]::Ordinal) -or
        -not [string]::Equals([string]$document.project_identity, (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal) -or
        -not [string]::Equals([IO.Path]::GetFullPath([string]$document.project_root), [IO.Path]::GetFullPath($ProjectRoot), [StringComparison]::OrdinalIgnoreCase) -or
        [string]$document.state_id -cne $StateId -or
        [string]$document.operation_id -cne $StateId -or
        [string]$document.authority_fingerprint -cnotmatch '^[0-9a-f]{64}$' -or
        (-not $failedPreparation -and [string]$document.selection_sha256 -cnotmatch '^[0-9a-f]{64}$') -or
        $activationHash -cnotmatch '^(?:[0-9a-f]{64})?$' -or
        $operationHash -cnotmatch '^(?:[0-9a-f]{64})?$' -or
        (($activationHash.Length -eq 0) -ne ($operationHash.Length -eq 0)) -or
        $instanceId -cnotmatch '^[0-9a-f]{32}$' -or
        $instanceHash -cnotmatch '^[0-9a-f]{64}$' -or
        [string]$document.retained_generation_id -cnotmatch '^[A-Za-z0-9._-]{1,64}$' -or
        $generationHash -cnotmatch '^[0-9a-f]{64}$') {
        throw "Project removal intent identity or schema is invalid."
    }
    $wrapperPattern = if ($failedPreparation) { '^(?:[0-9a-f]{64})?$' } else { '^[0-9a-f]{64}$' }
    if ([string]$document.retained_wrapper_sha256 -cnotmatch $wrapperPattern) {
        throw "Project removal intent wrapper identity is invalid."
    }
    $instanceRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$($script:InstancesRelativePath)/$instanceId" -Label "retained removal instance"
    $manifestPath = Join-Path $instanceRoot "instance.json"
    Assert-NoReparsePoint -Path $instanceRoot -Root $ProjectRoot -Label "retained removal instance"
    Assert-NoReparsePoint -Path $manifestPath -Root $ProjectRoot -Label "retained removal instance manifest"
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf) -or
        -not [string]::Equals((Get-FileSha256 -Path $manifestPath), $instanceHash, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Retained removal instance manifest changed."
    }
    $retainedManifest = (Read-BoundedJsonDocument -Path $manifestPath -Label "retained removal instance manifest" -MaximumBytes (128 * 1024)).Document
    if ($failedPreparation) {
        Assert-InstanceManifestOrigin -Document $retainedManifest
        if ($document.authority_kind -cne 'FAILED_PREPARATION' -or $retainedManifest.state -cne 'PROVISIONING' -or
            $retainedManifest.verified_at_utc -cne '' -or $null -eq $retainedManifest.PSObject.Properties['originating_action'] -or $retainedManifest.originating_action.action -cne 'INSTALL') {
            throw 'Failed preparation removal identity is invalid.'
        }
        Assert-FailedPreparationEffects -ProjectRoot $ProjectRoot -Document $document -Manifest $Manifest
        if ($null -eq $Manifest) { throw 'Failed preparation intent requires current Package authority.' }
        $null = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $instanceRoot -AllowProvisioning -FailedPreparation
        $null = Assert-FailedPreparationWrapper -ProjectRoot $ProjectRoot -Document $document -Manifest $Manifest -AllowActivationHandoff -HistoricalObservation:$HistoricalObservation
    }
    if ([string]$retainedManifest.managed_by -cne $script:ManagedBy -or
        [string]$retainedManifest.project_identity -cne [string]$document.project_identity -or
        [string]$retainedManifest.instance_id -cne $instanceId -or
        [string]$retainedManifest.generation_id -cne [string]$document.retained_generation_id -or
        [string]$retainedManifest.generation_manifest_sha256 -cne $generationHash) {
        throw "Retained removal instance identity changed."
    }
    $generationRelativePath = ConvertTo-SafeRelativePath -Path (Get-RequiredJsonString -Object $retainedManifest -Name "generation_relative_path" -Label "retained removal instance manifest") -Label "retained removal generation path"
    if ($generationRelativePath -cne "AIWork/.runtime/codedb/host/generations/$($document.retained_generation_id)") {
        throw "Retained removal generation path changed."
    }
    $generationRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $generationRelativePath -Label "retained removal generation"
    $generationManifestPath = Join-Path $generationRoot "generation-manifest.json"
    Assert-NoReparsePoint -Path $generationRoot -Root $ProjectRoot -Label "retained removal generation"
    Assert-NoReparsePoint -Path $generationManifestPath -Root $ProjectRoot -Label "retained removal generation manifest"
    if (-not (Test-Path -LiteralPath $generationManifestPath -PathType Leaf) -or
        -not [string]::Equals((Get-FileSha256 -Path $generationManifestPath), $generationHash, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Retained removal generation manifest changed."
    }
    return [pscustomobject]@{ Path = $path; Document = $document; InstanceId = $instanceId; InstanceRoot = $instanceRoot }
}

function New-InstanceRemovalIntentDocument {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$StateId,
        [Parameter(Mandatory = $true)][string]$AuthorityFingerprint,
        [Parameter(Mandatory = $true)][string]$SelectionSha256,
        [AllowEmptyString()][string]$ActivationSha256,
        [AllowEmptyString()][string]$ActivationOperationSha256,
        [Parameter(Mandatory = $true)][string]$InstanceId,
        [Parameter(Mandatory = $true)][string]$InstanceManifestSha256,
        [Parameter(Mandatory = $true)][string]$GenerationId,
        [Parameter(Mandatory = $true)][string]$GenerationManifestSha256,
        [Parameter(Mandatory = $true)][string]$WrapperSha256
    )

    return [ordered]@{
        schema_version = 1
        managed_by = $script:ManagedBy
        project_root = [IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\', '/')
        project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
        state_id = $StateId
        operation_id = $StateId
        authority_fingerprint = $AuthorityFingerprint
        selection_sha256 = $SelectionSha256
        activation_sha256 = $ActivationSha256
        activation_operation_sha256 = $ActivationOperationSha256
        retained_instance_id = $InstanceId
        retained_instance_manifest_sha256 = $InstanceManifestSha256
        retained_generation_id = $GenerationId
        retained_generation_manifest_sha256 = $GenerationManifestSha256
        retained_wrapper_sha256 = $WrapperSha256
    }
}

function Get-InstanceRemovalIntents {
    param([Parameter(Mandatory = $true)][string]$ProjectRoot, [AllowNull()]$Manifest, [switch]$HistoricalObservation)

    $root = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceRemovalIntentsRelativePath -Label "project removal intents"
    if (-not (Test-Path -LiteralPath $root)) { return }
    if (-not (Test-Path -LiteralPath $root -PathType Container)) { throw "Project removal intents root is not a directory." }
    foreach ($entry in @(Get-ChildItem -LiteralPath $root -Force)) {
        Assert-NoReparsePoint -Path $entry.FullName -Root $ProjectRoot -Label "project removal intent entry"
        if ($entry.PSIsContainer -or $entry.Name -cnotmatch '^([0-9a-f]{32})\.json$') {
            throw "Project removal intents root contains an unknown entry."
        }
        Get-InstanceRemovalIntent -ProjectRoot $ProjectRoot -StateId $Matches[1] -Manifest $Manifest -HistoricalObservation:$HistoricalObservation
    }
}

function New-InstanceDesiredStateDocument {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][ValidateSet("INSTALLED", "UNINSTALLED")][string]$DesiredState,
        [Parameter(Mandatory = $true)][string]$StateId,
        [Parameter(Mandatory = $true)][ValidateSet("COMPLETE", "PENDING")][string]$CleanupState
    )

    return [ordered]@{
        schema_version = 1
        managed_by = $script:ManagedBy
        desired_state = $DesiredState
        state_id = $StateId
        cleanup_state = $CleanupState
        project_root = [System.IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\', '/')
        project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
        updated_at_utc = [DateTime]::UtcNow.ToString("o")
    }
}

function Get-ValidatedCurrentInstance {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [switch]$AllowMissing,
        [switch]$LastKnownGood
    )

    $selectionRelativePath = if ($LastKnownGood) { $script:InstanceLastKnownGoodRelativePath } else { $script:InstanceCurrentRelativePath }
    $selectionLabel = if ($LastKnownGood) { "last-known-good instance selection" } else { "current instance selection" }
    $selectionPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $selectionRelativePath -Label $selectionLabel
    if (-not (Test-Path -LiteralPath $selectionPath)) {
        if ($AllowMissing) { return $null }
        throw "Current CodeDB instance selection is missing."
    }
    if (-not (Test-Path -LiteralPath $selectionPath -PathType Leaf)) {
        throw "Current CodeDB instance selection is not a regular file."
    }
    $selectionJson = Read-BoundedJsonDocument -Path $selectionPath -Label "current instance selection" -MaximumBytes (64 * 1024)
    $selection = $selectionJson.Document
    $instanceId = Get-RequiredJsonString -Object $selection -Name "instance_id" -Label "current instance selection"
    $instanceRelativePath = ConvertTo-SafeRelativePath -Path (Get-RequiredJsonString -Object $selection -Name "instance_relative_path" -Label "current instance selection") -Label "instance selection path"
    $selectionGenerationId = Get-RequiredJsonString -Object $selection -Name "generation_id" -Label "current instance selection"
    $ownerIdentityVersion = Get-RequiredJsonInt32 -Object $selection -Name "owner_identity_version" -Label "current instance selection"
    $activationEpoch = Get-RequiredJsonString -Object $selection -Name "activation_epoch" -Label "current instance selection"
    $expectedRelativePath = "$($script:InstancesRelativePath)/$instanceId"
    if ((Get-RequiredJsonInt32 -Object $selection -Name "schema_version" -Label "current instance selection") -ne 1 -or
        -not [string]::Equals((Get-RequiredJsonString -Object $selection -Name "managed_by" -Label "current instance selection"), $script:ManagedBy, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $selection -Name "project_identity" -Label "current instance selection"), (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal) -or
        $ownerIdentityVersion -ne $script:InstanceOwnerIdentityVersion -or
        $ownerIdentityVersion -ne [int]$Manifest.OwnerIdentityVersion -or
        $activationEpoch -cnotmatch '^[0-9a-f]{32}$' -or
        $instanceId -cnotmatch '^[0-9a-f]{32}$' -or
        -not [string]::Equals($instanceRelativePath, $expectedRelativePath, [StringComparison]::Ordinal) -or
        $selectionGenerationId -cnotmatch '^[A-Za-z0-9._-]{1,64}$') {
        throw "Current CodeDB instance selection identity is invalid."
    }
    $instanceRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $instanceRelativePath -Label "current instance root"
    if (-not (Test-Path -LiteralPath $instanceRoot -PathType Container)) {
        throw "Current CodeDB instance root is missing."
    }
    $instanceManifestPath = Join-Path $instanceRoot "instance.json"
    Assert-NoReparsePoint -Path $instanceManifestPath -Root $ProjectRoot -Label "current instance manifest"
    $instanceJson = Read-BoundedJsonDocument -Path $instanceManifestPath -Label "current instance manifest" -MaximumBytes (128 * 1024)
    Assert-InstanceManifestOrigin -Document $instanceJson.Document
    $expectedManifestHash = Get-RequiredJsonString -Object $selection -Name "instance_manifest_sha256" -Label "current instance selection"
    if ($expectedManifestHash -cnotmatch '^[0-9a-f]{64}$' -or
        -not [string]::Equals((Get-FileSha256 -Path $instanceManifestPath), $expectedManifestHash, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Current CodeDB instance manifest hash is invalid."
    }
    $instanceManifestDocument = $instanceJson.Document
    $manifestGenerationId = Get-RequiredJsonString -Object $instanceManifestDocument -Name "generation_id" -Label "current instance manifest"
    if ((Get-RequiredJsonInt32 -Object $instanceManifestDocument -Name "schema_version" -Label "current instance manifest") -ne 1 -or
        -not [string]::Equals((Get-RequiredJsonString -Object $instanceManifestDocument -Name "managed_by" -Label "current instance manifest"), $script:ManagedBy, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $instanceManifestDocument -Name "project_identity" -Label "current instance manifest"), (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $instanceManifestDocument -Name "instance_id" -Label "current instance manifest"), $instanceId, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $instanceManifestDocument -Name "instance_relative_path" -Label "current instance manifest"), $instanceRelativePath, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $instanceManifestDocument -Name "state" -Label "current instance manifest"), "READY", [StringComparison]::Ordinal) -or
        $manifestGenerationId -cnotmatch '^[A-Za-z0-9._-]{1,64}$' -or
        -not [string]::Equals($selectionGenerationId, $manifestGenerationId, [StringComparison]::Ordinal)) {
        throw "Current CodeDB instance manifest identity is invalid."
    }
    $generation = Assert-InstanceGenerationClosure -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceManifest $instanceManifestDocument
    Assert-InstanceStableWrapper `
        -ProjectRoot $ProjectRoot `
        -ExpectedSha256 ([string]$generation.StableWrapperSha256) `
        -GenerationRoot $generation.GenerationRoot
    return [pscustomobject]@{
        InstanceId = $instanceId
        InstanceRelativePath = $instanceRelativePath
        InstanceRoot = $instanceRoot
        ManifestPath = $instanceManifestPath
        ManifestSha256 = $expectedManifestHash
        SelectionPath = $selectionPath
        SelectionText = $selectionJson.Text
        Manifest = $instanceManifestDocument
        Generation = $generation
        GenerationDisposition = $generation.Disposition
        OwnerIdentityVersion = $ownerIdentityVersion
        ActivationEpoch = $activationEpoch
    }
}

function Assert-InstanceOriginatingAction {
    param([AllowNull()]$Origin)
    Assert-CodedbInstanceOriginatingAction -Origin $Origin -Label 'candidate originating action'
}

function Assert-InstanceManifestOrigin {
    param([Parameter(Mandatory = $true)]$Document)
    $property = Get-ExactJsonProperty -Object $Document -Name 'originating_action' -Label 'instance manifest'
    if ($null -ne $property) { Assert-InstanceOriginatingAction -Origin $property.Value }
}

function Get-InstanceCandidateCleanupState {
    param([AllowNull()]$Attempt, [Parameter(Mandatory = $true)]$Error)
    if ($Error.Data['InstanceExecutionObservationIncomplete']) { return 'PENDING' }
    if ($null -eq $Attempt) { return 'COMPLETE' }
    try {
        foreach ($path in @($Attempt.InstanceRoot, $Attempt.StagingRoot)) {
            if (-not [string]::IsNullOrEmpty($path) -and (Test-Path -LiteralPath $path)) { return 'PENDING' }
        }
    } catch { return 'PENDING' }
    return 'COMPLETE'
}

function New-InstanceManifestDocument {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$InstanceId,
        [Parameter(Mandatory = $true)][ValidateSet("PROVISIONING", "READY", "RETIRED")][string]$State,
        [Parameter(Mandatory = $true)][string]$CreatedAtUtc,
        [AllowNull()]$OriginatingAction
    )

    $generationManifestTarget = $script:GenerationTargetPrefix + "generation-manifest.json"
    $workerTarget = $script:GenerationTargetPrefix + $script:InstanceWorkerRelativePath
    if (-not $Manifest.TargetMap.ContainsKey($generationManifestTarget) -or -not $Manifest.TargetMap.ContainsKey($workerTarget)) {
        throw "Package payload is missing the $($Manifest.GenerationId) generation manifest or instance worker."
    }
    Assert-InstanceOriginatingAction -Origin $OriginatingAction
    $document = [ordered]@{
        schema_version = $script:InstanceSchemaVersion
        managed_by = $script:ManagedBy
        project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
        instance_id = $InstanceId
        instance_relative_path = "$($script:InstancesRelativePath)/$InstanceId"
        state = $State
        package_version = $Manifest.PackageVersion
        payload_version = $Manifest.PayloadVersion
        payload_sequence = $Manifest.PayloadSequence
        generation_id = $Manifest.GenerationId
        generation_relative_path = $script:GenerationTargetPrefix.TrimEnd('/')
        generation_manifest_sha256 = $Manifest.TargetMap[$generationManifestTarget].Sha256
        bootstrap_protocol = $Manifest.BootstrapProtocol
        worker_relative_path = $script:InstanceWorkerRelativePath
        worker_sha256 = $Manifest.TargetMap[$workerTarget].Sha256
        created_at_utc = $CreatedAtUtc
        verified_at_utc = if ($State -eq "READY") { [DateTime]::UtcNow.ToString("o") } else { "" }
    }
    if ($null -ne $OriginatingAction) { $document.originating_action = $OriginatingAction }
    return $document
}

function Write-InstanceManifest {
    param(
        [Parameter(Mandatory = $true)][string]$InstanceRoot,
        [Parameter(Mandatory = $true)]$Document
    )

    $path = Join-Path $InstanceRoot "instance.json"
    Publish-InstanceAtomicText -Path $path -Content (ConvertTo-InstanceJsonText -Value $Document) -StageRoot (Join-Path $InstanceRoot "tmp")
    return $path
}

function New-InstanceCandidateEditorLease {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$InstanceRoot,
        [Parameter(Mandatory = $true)][string]$InstanceId
    )

    $processIdentity = Get-MaterializerProcessIdentity -ProcessId $PID
    if (-not $processIdentity.Alive -or [string]::IsNullOrWhiteSpace([string]$processIdentity.StartTicks)) {
        throw "Candidate verification cannot establish the materializer process identity."
    }
    $leaseRoot = Join-Path $InstanceRoot "watch\lifecycle\editor-leases"
    New-Item -ItemType Directory -Force -Path $leaseRoot | Out-Null
    $handoff = $script:EditorLeaseHandoff
    if ($null -ne $handoff) {
        $handoffIdentity = Get-MaterializerProcessIdentity -ProcessId $handoff.ProcessId
        if (-not $handoffIdentity.Alive -or
            $null -eq $handoffIdentity.StartTicks -or
            -not [string]::Equals(
                [string]$handoffIdentity.StartTicks,
                [string]$handoff.ProcessStartTicks,
                [StringComparison]::Ordinal)) {
            Throw-MaterializerError `
                -Message "Candidate verification cannot establish the handed-off Unity Editor process identity." `
                -ExitCode 4
        }
        $sessionId = [string]$handoff.SessionId
        $editorPid = [int]$handoff.ProcessId
        $editorStartTicks = [string]$handoff.ProcessStartTicks
    } else {
        $sessionId = "candidate-$InstanceId"
        $editorPid = $PID
        $editorStartTicks = [string]$processIdentity.StartTicks
    }
    $createdAt = [DateTime]::UtcNow.ToString("o")
    $lease = [ordered]@{
        schema_version = 1
        managed_by = $script:ManagedBy
        session_id = $sessionId
        editor_pid = $editorPid
        process_start_ticks = $editorStartTicks
        project_root = [System.IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\', '/')
        project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
        created_at_utc = $createdAt
        heartbeat_at_utc = $createdAt
    }
    $leasePath = Join-Path $leaseRoot "$sessionId.json"
    Publish-InstanceAtomicText -Path $leasePath -Content (ConvertTo-InstanceJsonText -Value $lease) -StageRoot (Join-Path $InstanceRoot "tmp")
    return [pscustomobject]@{
        Path = $leasePath
        Document = $lease
    }
}

function Update-InstanceCandidateEditorLease {
    param(
        [Parameter(Mandatory = $true)]$Lease,
        [Parameter(Mandatory = $true)][string]$InstanceRoot
    )

    Assert-NoReparsePoint -Path $Lease.Path -Root $InstanceRoot -Label "candidate Editor lease"
    $Lease.Document["heartbeat_at_utc"] = [DateTime]::UtcNow.ToString("o")
    Publish-InstanceAtomicText `
        -Path $Lease.Path `
        -Content (ConvertTo-InstanceJsonText -Value $Lease.Document) `
        -StageRoot (Join-Path $InstanceRoot "tmp")
}

function New-InstanceExecutionBinding {
    param($Manifest, [string]$ProjectRoot, [string]$InstanceRoot, [string]$LifecycleId)
    $document = (Read-BoundedJsonDocument -Path (Join-Path $InstanceRoot 'instance.json') -Label 'execution instance' -MaximumBytes (128 * 1024)).Document
    $id = Get-RequiredJsonString -Object $document -Name 'instance_id' -Label 'execution instance'
    $current = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing
    $activated = $null -ne $current -and $current.InstanceId -ceq $id
    if ($activated -and $current.GenerationDisposition -cne 'CURRENT') { throw 'Historical context cannot admit target runtime work.' }
    $origin = Get-ExactJsonProperty -Object $document -Name 'originating_action' -Label 'execution instance'
    $binding = [ordered]@{
        schema_version = 1
        kind = if ($activated) { 'activated' } else { 'candidate' }
        project_root = [IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\', '/')
        project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
        instance_root = [IO.Path]::GetFullPath($InstanceRoot).TrimEnd('\', '/')
        instance_id = $id
        generation_id = $document.generation_id
        generation_manifest_sha256 = $document.generation_manifest_sha256
        runtime_contract_sha256 = $Manifest.RuntimeContractSha256
        control_contract = ConvertTo-InstanceControlContractDocument -ControlContract $Manifest.ControlContract
        lifecycle_id = $LifecycleId
        action_id = if ($null -ne $origin) { $origin.Value.action_id } else { $null }
        operation_id = if ($null -ne $origin) { $origin.Value.operation_id } else { $null }
        activation_epoch = if ($activated) { $current.ActivationEpoch } else { $null }
    }
    return [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($binding | ConvertTo-Json -Depth 8 -Compress)))
}

function Invoke-InstancePowerShellScript {
    param(
        [Parameter(Mandatory = $true)][string]$ScriptPath,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$InstanceRoot,
        [Parameter(Mandatory = $true)]$Manifest,
        [string[]]$Arguments = @(),
        [ValidateRange(1, 600000)][int]$TimeoutMilliseconds = 300000,
        [AllowNull()][scriptblock]$WhileRunning
    )

    $powershell = (Get-Command powershell.exe -CommandType Application -ErrorAction Stop).Source
    $lifecycle = 'candidate-' + (Split-Path -Leaf $InstanceRoot)
    foreach ($key in @('-LifecycleId', '-ExpectedLifecycleId')) {
        $position = [Array]::IndexOf($Arguments, $key)
        if ($position -ge 0 -and $position + 1 -lt $Arguments.Length) { $lifecycle = $Arguments[$position + 1] }
    }
    $binding = New-InstanceExecutionBinding -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceRoot $InstanceRoot -LifecycleId $lifecycle
    $nativeArguments = @("-NoProfile", "-NonInteractive", "-NoLogo", "-ExecutionPolicy", "Bypass", "-File", $ScriptPath, '-ExecutionBinding', $binding) + @($Arguments)
    $result = Invoke-BoundedNativeProcessWithFileOutput `
        -FilePath $powershell `
        -Arguments $nativeArguments `
        -OutputRoot (Join-Path $InstanceRoot "tmp") `
        -TimeoutMilliseconds $TimeoutMilliseconds `
        -Environment @{
            RICE_CODEDB_UNITY_ROOT = [System.IO.Path]::GetFullPath($ProjectRoot)
            RICE_CODEDB_INSTANCE_ROOT = [System.IO.Path]::GetFullPath($InstanceRoot)
        } `
        -WhileRunning $WhileRunning
    if ($result.TimedOut -or -not $result.TerminationConfirmed -or $result.OutputDrainIncomplete) {
        $incomplete = [InvalidOperationException]::new("Instance execution observation is incomplete; candidate effects remain unknown. Observed exit: $($result.ExitCode). $($result.StandardError) $($result.StandardOutput)")
        $incomplete.Data['InstanceExecutionObservationIncomplete'] = $true
        $incomplete.Data['InstanceNativeResult'] = $result
        throw $incomplete
    }
    if ($result.ExitCode -ne 0) {
        $detail = @($result.StandardError, $result.StandardOutput) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        $failure = [InvalidOperationException]::new("Package-owned instance script failed ($([System.IO.Path]::GetFileName($ScriptPath)), exit $($result.ExitCode)): $($detail -join ' ')")
        $failure.Data['InstanceNativeResult'] = $result
        throw $failure
    }
    return $result
}

function Copy-PreservedInstanceRuntimeConfig {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [AllowNull()]$PreviousInstance,
        [Parameter(Mandatory = $true)][string]$InstanceRoot,
        [Parameter(Mandatory = $true)][string]$InstanceRelativePath
    )

    $sources = New-Object System.Collections.Generic.List[object]
    if ($null -ne $PreviousInstance) {
        $sources.Add([pscustomobject]@{
            Path = Join-Path $PreviousInstance.InstanceRoot "config\codedb-mcp.toml"
            Runtime = $PreviousInstance.InstanceRelativePath
        })
    }
    $projectSlug = ConvertTo-MaterializerProjectSlug -Value (Split-Path -Leaf ($ProjectRoot.TrimEnd('\', '/')))
    $legacyRuntime = "AIWork/.runtime/codedb/codedb-$projectSlug"
    $sources.Add([pscustomobject]@{
        Path = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath "$legacyRuntime/config/codedb-mcp.toml" -Label "legacy runtime config"
        Runtime = $legacyRuntime
    })
    $source = @($sources | Where-Object { Test-Path -LiteralPath $_.Path -PathType Leaf } | Select-Object -First 1)
    if ($source.Count -eq 0) { return $false }
    Assert-NoReparsePoint -Path $source[0].Path -Root $ProjectRoot -Label "preserved runtime config"
    $encoding = [System.Text.UTF8Encoding]::new($false, $true)
    $text = [System.IO.File]::ReadAllText($source[0].Path, $encoding)
    if ($text.IndexOf([string]$source[0].Runtime, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
        return $false
    }
    $updated = $text.Replace([string]$source[0].Runtime, $InstanceRelativePath)
    $targetPath = Join-Path $InstanceRoot "config\codedb-mcp.toml"
    [System.IO.File]::WriteAllText($targetPath, $updated, [System.Text.UTF8Encoding]::new($false))
    return $true
}

function Invoke-InstanceCandidateProbe {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$InstanceRelativePath,
        [AllowNull()][scriptblock]$WhileRunning
    )

    if ($PocFixture) {
        Write-Host "[PHASE CANDIDATE_VERIFY] READY - deterministic fixture evidence."
        return [pscustomobject]@{
            availability = "AVAILABLE"
            codedb_status_usable = $true
            codedb_text_search_callable = $true
        }
    }
    $node = (Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $probePath = Join-Path $PSScriptRoot $script:McpAvailabilityProbeName
    $workerTarget = $script:GenerationTargetPrefix + $script:InstanceWorkerRelativePath
    $workerPath = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath $workerTarget -Label "candidate instance worker"
    Assert-NoReparsePoint -Path $workerPath -Root $ProjectRoot -Label "candidate instance worker"
    $result = Invoke-BoundedNativeProcess `
        -FilePath $node `
        -Arguments @(
            $probePath,
            "--project-root", $ProjectRoot,
            "--wrapper", $workerTarget,
            "--instance-root", $InstanceRelativePath,
            "--execution-binding", (New-InstanceExecutionBinding -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceRoot (Join-Path $ProjectRoot $InstanceRelativePath) -LifecycleId ("candidate-" + (Split-Path -Leaf $InstanceRelativePath)))
        ) `
        -TimeoutMilliseconds 180000 `
        -WhileRunning $WhileRunning
    if ($result.TimedOut -or -not $result.TerminationConfirmed -or $result.OutputDrainIncomplete) {
        $incomplete = [InvalidOperationException]::new('Candidate probe observation is incomplete; candidate effects remain unknown.')
        $incomplete.Data['InstanceExecutionObservationIncomplete'] = $true
        throw $incomplete
    }
    if ($result.ExitCode -ne 0) {
        throw "Candidate instance MCP verification failed: $($result.StandardError) $($result.StandardOutput)"
    }
    $lines = @($result.StandardOutput -split "`r?`n" | Where-Object { $_.TrimStart().StartsWith("{") })
    if ($lines.Count -ne 1) { throw "Candidate instance MCP verification returned an ambiguous result." }
    $document = ConvertFrom-StrictJsonText -Text $lines[0] -Label "candidate MCP verification"
    if (-not [string]::Equals((Get-RequiredJsonString -Object $document -Name "availability" -Label "candidate MCP verification"), "AVAILABLE", [StringComparison]::Ordinal) -or
        -not (Get-RequiredJsonBoolean -Object $document -Name "codedb_status_usable" -Label "candidate MCP verification") -or
        -not (Get-RequiredJsonBoolean -Object $document -Name "codedb_text_search_callable" -Label "candidate MCP verification")) {
        throw "Candidate instance did not prove a usable status and bounded query."
    }
    Write-Host "[PHASE CANDIDATE_VERIFY] READY - initialize, exact tools, usable status, and bounded query succeeded."
    return $document
}

function Invoke-InstanceStableEntryProbe {
    param([Parameter(Mandatory = $true)][string]$ProjectRoot)

    if ($PocFixture) { return }
    $node = (Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    # No --instance-root: exercise the registered stable launcher, not a candidate worker.
    $result = Invoke-BoundedNativeProcess -FilePath $node -Arguments @(
        (Join-Path $PSScriptRoot $script:McpAvailabilityProbeName),
        '--project-root', $ProjectRoot
    ) -TimeoutMilliseconds 180000
    if ($result.TimedOut -or -not $result.TerminationConfirmed -or $result.OutputDrainIncomplete -or $result.ExitCode -ne 0) {
        throw "Activated stable-entry MCP verification failed: $($result.StandardError) $($result.StandardOutput)"
    }
    $lines = @($result.StandardOutput -split "`r?`n" | Where-Object { $_.TrimStart().StartsWith('{') })
    if ($lines.Count -ne 1) { throw 'Activated stable-entry probe returned an ambiguous result.' }
    $document = ConvertFrom-StrictJsonText -Text $lines[0] -Label 'activated stable-entry probe'
    if ((Get-RequiredJsonString -Object $document -Name availability -Label 'activated stable-entry probe') -cne 'AVAILABLE' -or
        -not (Get-RequiredJsonBoolean -Object $document -Name codedb_status_usable -Label 'activated stable-entry probe') -or
        -not (Get-RequiredJsonBoolean -Object $document -Name codedb_text_search_callable -Label 'activated stable-entry probe')) {
        throw 'Activated stable entry did not prove usable status and bounded query.'
    }
    Write-Host '[PHASE MCP_AVAILABLE] READY - registered stable entry initialize, tools, status and query succeeded.'
}

function Write-InstanceAvailabilityEvidence {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$InstanceRoot,
        [Parameter(Mandatory = $true)][string]$InstanceId,
        [Parameter(Mandatory = $true)]$Probe
    )

    $document = [ordered]@{
        schema_version = 1
        managed_by = $script:ManagedBy
        project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
        instance_id = $InstanceId
        generation_id = $script:GenerationId
        availability = [string]$Probe.availability
        codedb_status_usable = [bool]$Probe.codedb_status_usable
        codedb_text_search_callable = [bool]$Probe.codedb_text_search_callable
        verified_at_utc = [DateTime]::UtcNow.ToString("o")
    }
    $path = Join-Path $InstanceRoot ($script:InstanceAvailabilityRelativePath.Replace('/', '\'))
    Publish-InstanceAtomicText -Path $path -Content (ConvertTo-InstanceJsonText -Value $document) -StageRoot (Join-Path $InstanceRoot "tmp")
    return $path
}

function Get-ValidatedInstanceAvailabilityEvidence {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Instance
    )

    $path = Join-Path $Instance.InstanceRoot ($script:InstanceAvailabilityRelativePath.Replace('/', '\'))
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $null }
    Assert-NoReparsePoint -Path $path -Root $Instance.InstanceRoot -Label "instance availability evidence"
    $document = (Read-BoundedJsonDocument -Path $path -Label "instance availability evidence" -MaximumBytes (64 * 1024)).Document
    $verifiedText = Get-RequiredJsonString -Object $document -Name "verified_at_utc" -Label "instance availability evidence"
    [DateTimeOffset]$verified = [DateTimeOffset]::MinValue
    if ((Get-RequiredJsonInt32 -Object $document -Name "schema_version" -Label "instance availability evidence") -ne 1 -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "managed_by" -Label "instance availability evidence"), $script:ManagedBy, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "project_identity" -Label "instance availability evidence"), (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "instance_id" -Label "instance availability evidence"), $Instance.InstanceId, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "generation_id" -Label "instance availability evidence"), $script:GenerationId, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "availability" -Label "instance availability evidence"), "AVAILABLE", [StringComparison]::Ordinal) -or
        -not (Get-RequiredJsonBoolean -Object $document -Name "codedb_status_usable" -Label "instance availability evidence") -or
        -not (Get-RequiredJsonBoolean -Object $document -Name "codedb_text_search_callable" -Label "instance availability evidence") -or
        -not [DateTimeOffset]::TryParse($verifiedText, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$verified) -or
        $verified -gt [DateTimeOffset]::UtcNow.AddMinutes(5)) {
        throw "Instance availability evidence identity or result is invalid."
    }
    return [pscustomobject]@{ Path = $path; Document = $document; VerifiedAt = $verified }
}

function Get-InstanceDiagnosticValue {
    param(
        [AllowNull()]$Object,
        [Parameter(Mandatory = $true)][string]$Name
    )

    if ($null -eq $Object) { return $null }
    $property = $Object.PSObject.Properties[$Name]
    if ($null -eq $property) { return $null }
    # Never serialize arbitrary child objects, paths or output into diagnostics.
    $value = $property.Value
    if ($value -is [bool]) { return $value }
    if ($value -is [string] -and $value.Length -le 64 -and $value -cmatch '^[a-z][a-z0-9_-]*$') { return $value }
    return '[invalid or redacted]'
}

function Write-InstanceCandidateHandoffObservation {
    param(
        [AllowNull()]$Status,
        [Parameter(Mandatory = $true)][string]$ExpectedLifecycleId,
        [AllowEmptyString()][AllowNull()][string]$StandardOutput,
        [AllowEmptyString()][AllowNull()][string]$StandardError,
        [AllowEmptyString()][AllowNull()][string[]]$RejectedFields = @(),
        [AllowEmptyString()][AllowNull()][string]$ParseError = ''
    )

    $observed = if ($null -eq $Status) { $null } else {
        [ordered]@{
            action = Get-InstanceDiagnosticValue -Object $Status -Name 'action'
            lifecycle_id = Get-InstanceDiagnosticValue -Object $Status -Name 'lifecycle_id'
            exclusive_lifecycle = Get-InstanceDiagnosticValue -Object $Status -Name 'exclusive_lifecycle'
            provider_state = Get-InstanceDiagnosticValue -Object $Status -Name 'provider_state'
            adapter_state = Get-InstanceDiagnosticValue -Object $Status -Name 'adapter_state'
            adapter_worker_state = Get-InstanceDiagnosticValue -Object $Status -Name 'adapter_worker_state'
        }
    }
    $document = [ordered]@{
        schema_version = 1
        phase = 'CANDIDATE_HANDOFF'
        expected = [ordered]@{
            action = 'started'
            lifecycle_id = $ExpectedLifecycleId
            exclusive_lifecycle = $false
            provider_state = 'ready'
            adapter_state = @('watching', 'pending', 'building')
        }
        observed = $observed
        rejected_fields = @($RejectedFields)
        parse_failed = -not [string]::IsNullOrEmpty($ParseError)
        stdout_chars = ([string]$StandardOutput).Length
        stderr_chars = ([string]$StandardError).Length
    }
    Write-Host ('[CANDIDATE_HANDOFF_OBSERVATION] ' + (($document | ConvertTo-Json -Depth 12 -Compress)))
}

function Complete-InstanceCandidateWatchHandoff {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$InstanceRoot,
        [Parameter(Mandatory = $true)][string]$GenerationRoot,
        [Parameter(Mandatory = $true)][ref]$LifecycleId,
        [Parameter(Mandatory = $true)][ref]$HandoffState,
        [AllowNull()][scriptblock]$WhileRunning
    )

    # The same lifecycle is used by AICodedbSupervisorLauncher. Keep the
    # candidate's exclusive verification owner separate from normal operation.
    $normalLifecycleId = 'unity-bridge'
    if ($PocFixture) {
        $LifecycleId.Value = $normalLifecycleId
        $HandoffState.Value = 'normal_ready'
        return
    }
    $manager = Join-Path $GenerationRoot 'scripts\manage-codedb-project-watch.ps1'
    $HandoffState.Value = 'candidate_releasing'
    $releaseResult = Invoke-InstancePowerShellScript -Manifest $Manifest `
        -ScriptPath $manager -ProjectRoot $ProjectRoot -InstanceRoot $InstanceRoot `
        -Arguments @('-Action', 'Stop', '-ExpectedLifecycleId', $LifecycleId.Value, '-CandidateRelease') `
        -TimeoutMilliseconds 30000 -WhileRunning $WhileRunning

    $releaseLines = @($releaseResult.StandardOutput -split "`r?`n" | Where-Object { $_.TrimStart().StartsWith('{') } | Select-Object -Last 1)
    if ($releaseLines.Count -ne 1) {
        throw 'Candidate release did not return an operation-scoped result.'
    }
    $release = ConvertFrom-StrictJsonText -Text $releaseLines[0] -Label 'candidate release'
    $releaseRejected = New-Object System.Collections.Generic.List[string]
    $expectedRelease = [ordered]@{
        operation = 'candidate_release'
        phase = 'RELEASE'
        action = 'stopped'
        lifecycle_id = [string]$LifecycleId.Value
        owner_disposition = 'released'
    }
    foreach ($expected in $expectedRelease.GetEnumerator()) {
        try {
            if ((Get-RequiredJsonString -Object $release -Name $expected.Key -Label 'candidate release') -cne [string]$expected.Value) {
                $releaseRejected.Add($expected.Key)
            }
        } catch {
            $releaseRejected.Add($expected.Key)
        }
    }
    try {
        if (-not (Get-RequiredJsonBoolean -Object $release -Name 'manual_runtime_preserved' -Label 'candidate release')) {
            $releaseRejected.Add('manual_runtime_preserved')
        }
    } catch {
        $releaseRejected.Add('manual_runtime_preserved')
    }
    if ($releaseRejected.Count -gt 0) {
        throw "Candidate release did not preserve the authenticated handoff contract. Rejected fields: $($releaseRejected -join ', ')."
    }

    # After confirmed release, any new execution belongs to the normal lifecycle.
    # A failed/unknown start must not be cleaned up using the former candidate id.
    $HandoffState.Value = 'candidate_released'
    $LifecycleId.Value = $normalLifecycleId
    $HandoffState.Value = 'normal_starting'
    $result = Invoke-InstancePowerShellScript -Manifest $Manifest `
        -ScriptPath $manager -ProjectRoot $ProjectRoot -InstanceRoot $InstanceRoot `
        -Arguments @('-Action', 'Ensure', '-LifecycleId', $normalLifecycleId, '-RequireNewOwner') `
        -WhileRunning $WhileRunning
    # The watch manager also echoes the Coordinator CLI output. Its final JSON
    # line is the checked start result; do not reinterpret an exit code as Ready.
    $lines = @($result.StandardOutput -split "`r?`n" | Where-Object { $_.TrimStart().StartsWith('{') } | Select-Object -Last 1)
    if ($lines.Count -ne 1) {
        Write-InstanceCandidateHandoffObservation `
            -ExpectedLifecycleId $normalLifecycleId `
            -StandardOutput $result.StandardOutput `
            -StandardError $result.StandardError `
            -RejectedFields @('structured_status')
        throw 'Candidate watch handoff did not return normal-owner readiness.'
    }
    $status = $null
    try {
        $status = ConvertFrom-StrictJsonText -Text $lines[0] -Label 'candidate watch handoff'
    } catch {
        Write-InstanceCandidateHandoffObservation `
            -ExpectedLifecycleId $normalLifecycleId `
            -StandardOutput $result.StandardOutput `
            -StandardError $result.StandardError `
            -RejectedFields @('structured_status') `
            -ParseError $_.Exception.Message
        throw
    }
    $rejected = New-Object System.Collections.Generic.List[string]
    # Diagnostics never substitute for the existing strict authorization getters.
    $expectedStrings = [ordered]@{ action = 'started'; lifecycle_id = $normalLifecycleId; provider_state = 'ready' }
    foreach ($name in $expectedStrings.Keys) {
        try {
            if ((Get-RequiredJsonString -Object $status -Name $name -Label 'candidate watch handoff') -cne $expectedStrings[$name]) { $rejected.Add($name) }
        } catch { $rejected.Add($name) }
    }
    try {
        if (Get-RequiredJsonBoolean -Object $status -Name 'exclusive_lifecycle' -Label 'candidate watch handoff') { $rejected.Add('exclusive_lifecycle') }
    } catch { $rejected.Add('exclusive_lifecycle') }
    try {
        $adapterState = Get-RequiredJsonString -Object $status -Name 'adapter_state' -Label 'candidate watch handoff'
        if (@('watching', 'pending', 'building') -cnotcontains $adapterState) { $rejected.Add('adapter_state') }
    } catch { $rejected.Add('adapter_state') }
    Write-InstanceCandidateHandoffObservation `
        -Status $status `
        -ExpectedLifecycleId $normalLifecycleId `
        -StandardOutput $result.StandardOutput `
        -StandardError $result.StandardError `
        -RejectedFields @($rejected)
    if ($rejected.Count -gt 0) {
        throw "Candidate watch handoff did not establish a new non-exclusive normal owner. Rejected fields: $($rejected -join ', ')."
    }
    $HandoffState.Value = 'normal_ready'
    Write-Host '[PHASE CANDIDATE_HANDOFF] READY - exclusive verification owner released; normal watch owner ready.'
}

function New-VerifiedInstanceCandidate {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$GenerationRoot,
        [AllowNull()]$PreviousInstance,
        [Parameter(Mandatory = $true)]$OriginatingAction,
        [Parameter(Mandatory = $true)][string]$StageRoot,
        [AllowNull()][ref]$CandidateAttempt
    )

    $instanceId = [guid]::NewGuid().ToString("N")
    $relativePath = "$($script:InstancesRelativePath)/$instanceId"
    $instanceRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $relativePath -Label "candidate instance root"
    if (Test-Path -LiteralPath $instanceRoot) { throw "Candidate instance identity collided with an existing path." }
    $createdAt = [DateTime]::UtcNow.ToString("o")
    $document = New-InstanceManifestDocument -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceId $instanceId -State "PROVISIONING" -CreatedAtUtc $createdAt -OriginatingAction $OriginatingAction
    $materializerRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:RuntimeRelativePath -Label 'candidate staging authority'
    Assert-PathInside -Path $StageRoot -Root $materializerRoot -Label 'candidate staging authority'
    Assert-NoReparsePoint -Path $StageRoot -Root $ProjectRoot -Label 'candidate staging authority'
    $stagingRoot = Join-Path $StageRoot ('candidate-' + $instanceId)
    if (Test-Path -LiteralPath $stagingRoot) { throw 'Candidate staging identity collided.' }
    if ($null -ne $CandidateAttempt) {
        $CandidateAttempt.Value = [pscustomobject]@{ InstanceId = $instanceId; InstanceRoot = $instanceRoot; StagingRoot = $stagingRoot; OriginatingAction = $OriginatingAction }
    }
    $lease = $null
    $lifecycleId = "candidate-$instanceId"
    $candidateLifecycleId = $lifecycleId
    $handoffState = 'candidate_active'
    try {
        # The existing materializer staging writer durably publishes the full
        # instance/action association before the candidate namespace appears.
        New-Item -ItemType Directory -Path $stagingRoot | Out-Null
        New-Item -ItemType Directory -Path (Join-Path $stagingRoot 'tmp') | Out-Null
        $null = Write-InstanceManifest -InstanceRoot $stagingRoot -Document $document
        New-Item -ItemType Directory -Force -Path (Split-Path $instanceRoot -Parent) | Out-Null
        Add-MaterializerMutationScope -Scope 'instance_candidate'
        [IO.Directory]::Move($stagingRoot, $instanceRoot)
        $manifestPath = Join-Path $instanceRoot 'instance.json'
        foreach ($directory in $script:InstanceAllowedDirectories) {
            New-Item -ItemType Directory -Force -Path (Join-Path $instanceRoot $directory) | Out-Null
        }
        if ($PocFixture) {
            New-Item -ItemType Directory -Force -Path (Join-Path $instanceRoot "watch\lifecycle") | Out-Null
            New-Item -ItemType File -Force -Path (Join-Path $instanceRoot "index\fixture-ready") | Out-Null
            New-Item -ItemType File -Force -Path (Join-Path $instanceRoot "adapter\fixture-ready") | Out-Null
        } else {
            $lease = New-InstanceCandidateEditorLease -ProjectRoot $ProjectRoot -InstanceRoot $instanceRoot -InstanceId $instanceId
            $leaseHeartbeat = {
                Update-InstanceCandidateEditorLease -Lease $lease -InstanceRoot $instanceRoot
            }.GetNewClosure()
            $prepare = Join-Path $GenerationRoot "scripts\prepare-codedb-project-runtime.ps1"
            $adapter = Join-Path $GenerationRoot "scripts\build-codedb-project-text-adapter.ps1"
            $manager = Join-Path $GenerationRoot "scripts\manage-codedb-project-watch.ps1"
            $null = Invoke-InstancePowerShellScript -Manifest $Manifest -ScriptPath $prepare -ProjectRoot $ProjectRoot -InstanceRoot $instanceRoot -Arguments @("-Force") -WhileRunning $leaseHeartbeat
            if (Copy-PreservedInstanceRuntimeConfig -ProjectRoot $ProjectRoot -PreviousInstance $PreviousInstance -InstanceRoot $instanceRoot -InstanceRelativePath $relativePath) {
                $null = Invoke-InstancePowerShellScript -Manifest $Manifest -ScriptPath $prepare -ProjectRoot $ProjectRoot -InstanceRoot $instanceRoot -WhileRunning $leaseHeartbeat
            }
            $null = Invoke-InstancePowerShellScript -Manifest $Manifest -ScriptPath $adapter -ProjectRoot $ProjectRoot -InstanceRoot $instanceRoot -WhileRunning $leaseHeartbeat
            $null = Invoke-InstancePowerShellScript -Manifest $Manifest `
                -ScriptPath $manager `
                -ProjectRoot $ProjectRoot `
                -InstanceRoot $instanceRoot `
                -Arguments @("-Action", "Ensure", "-LifecycleId", $lifecycleId, "-RequireNewOwner", "-ExclusiveOwner") `
                -WhileRunning $leaseHeartbeat
        }
        $readyDocument = New-InstanceManifestDocument -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceId $instanceId -State "READY" -CreatedAtUtc $createdAt -OriginatingAction $OriginatingAction
        $manifestPath = Write-InstanceManifest -InstanceRoot $instanceRoot -Document $readyDocument
        $probe = Invoke-InstanceCandidateProbe `
            -Manifest $Manifest `
            -ProjectRoot $ProjectRoot `
            -InstanceRelativePath $relativePath `
            -WhileRunning $(if ($PocFixture) { $null } else { $leaseHeartbeat })
        $null = Write-InstanceAvailabilityEvidence -ProjectRoot $ProjectRoot -InstanceRoot $instanceRoot -InstanceId $instanceId -Probe $probe
        if ($TestFailInstanceCandidate) { throw "Injected candidate verification failure before activation." }
        Complete-InstanceCandidateWatchHandoff -Manifest $Manifest `
            -ProjectRoot $ProjectRoot -InstanceRoot $instanceRoot -GenerationRoot $GenerationRoot `
            -LifecycleId ([ref]$lifecycleId) `
            -HandoffState ([ref]$handoffState) `
            -WhileRunning $(if ($PocFixture) { $null } else { $leaseHeartbeat })
        return [pscustomobject]@{
            InstanceId = $instanceId
            InstanceRelativePath = $relativePath
            InstanceRoot = $instanceRoot
            GenerationRoot = $GenerationRoot
            ManifestPath = $manifestPath
            ManifestSha256 = Get-FileSha256 -Path $manifestPath
            LifecycleId = $lifecycleId
            CandidateLifecycleId = $candidateLifecycleId
            HandoffState = $handoffState
            ProbeLeasePath = if ($null -eq $lease) { $null } else { $lease.Path }
            ExecutionObservationComplete = $true
        }
    } catch {
        $originalFailure = $_.Exception
        $originalFailure.Data['InstanceCandidateOrigin'] = $OriginatingAction
        if ($_.Exception.Data['InstanceExecutionObservationIncomplete']) {
            Write-Warning 'Candidate retained without cleanup because its execution effects are unproved.'
            throw $originalFailure
        }
        $candidateExists = Test-Path -LiteralPath $instanceRoot -PathType Container
        if ($candidateExists -and ($handoffState -in @('candidate_active'))) {
            $candidateEvidence = $null
            try {
                $candidateEvidence = Get-ValidatedRetiredInstance `
                    -ProjectRoot $ProjectRoot `
                    -Manifest $Manifest `
                    -InstanceRoot $instanceRoot `
                    -AllowProvisioning
                $stopSucceeded = $PocFixture
                if (-not $PocFixture) {
                    $manager = Join-Path $GenerationRoot "scripts\manage-codedb-project-watch.ps1"
                    try {
                        $null = Invoke-InstancePowerShellScript -Manifest $Manifest -ScriptPath $manager -ProjectRoot $ProjectRoot -InstanceRoot $instanceRoot -Arguments @("-Action", "Stop", "-ExpectedLifecycleId", $candidateLifecycleId, "-CandidateRelease") -TimeoutMilliseconds 30000
                        $stopSucceeded = $true
                    } catch {
                        Write-Warning "Candidate-owned watcher cleanup remains pending: $($_.Exception.Message)"
                    }
                }
                if ($stopSucceeded) {
                    $null = Remove-ValidatedRetiredInstance -Evidence $candidateEvidence -ProjectRoot $ProjectRoot -Manifest $Manifest -AllowProvisioning
                }
            } catch {
                Write-Warning "Candidate instance was retained for safe retirement: $($_.Exception.Message)"
            }
        }
        throw $originalFailure
    }
}

function Assert-InstanceTransactionTarget {
    param([Parameter(Mandatory = $true)][string]$Target)

    $normalized = ConvertTo-SafeRelativePath -Path $Target -Label "instance transaction target"
    if ($normalized -in @(
            $script:InstanceCurrentRelativePath,
            $script:InstanceLastKnownGoodRelativePath,
            $script:InstanceDesiredStateRelativePath,
            $script:CurrentPointerRelativePath,
            $script:LastKnownGoodPointerRelativePath,
            $script:MarkerRelativePath,
            $script:IntegrationStateRelativePath,
            $script:McpConfigRelativePath)) {
        return $normalized
    }
    if ($normalized.StartsWith($script:TargetPrefix, [StringComparison]::OrdinalIgnoreCase) -and
        $script:AllowedTargetPaths.ContainsKey($normalized)) {
        return $normalized
    }
    if ($normalized -in @(
            $script:McpAvailabilityRelativePath,
            "$($script:InstanceControlRelativePath)/supervisor/supervisor-state.json",
            "$($script:InstanceControlRelativePath)/supervisor/supervisor.lock",
            "$($script:InstanceControlRelativePath)/supervisor/supervisor-events.jsonl",
            "$($script:InstanceControlRelativePath)/supervisor/supervisor-error.json")) {
        return $normalized
    }
    if ($normalized -cmatch '^AIWork/\.runtime/codedb/control/contracts/v0\.3-control/v[12]/(?:activation\.json|operation\.json|supervisor/(?:supervisor-state\.json|supervisor\.lock|supervisor-events\.jsonl|supervisor-error\.json))$' -or
        $normalized -ceq "$($script:InstanceControlRelativePath)/contracts/v0.3-control/v1/supervisor/operation.json") {
        return $normalized
    }
    if ($normalized -cmatch '^AIWork/\.runtime/codedb/control/removal-intents/[0-9a-f]{32}\.json$') {
        return $normalized
    }
    if ($normalized -cmatch '^AIWork/\.runtime/codedb/instances/[0-9a-f]{32}/logs/mcp-availability\.json$') {
        return $normalized
    }
    throw "Instance transaction target is outside the reviewed activation surface: $normalized"
}

function New-InstanceTransactionEntry {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$OperationRoot,
        [Parameter(Mandatory = $true)][string]$Target,
        [Parameter(Mandatory = $true)][ValidateSet("Write", "Delete")][string]$Mutation,
        [AllowNull()][byte[]]$DesiredBytes,
        [Parameter(Mandatory = $true)][int]$Index
    )

    $normalizedTarget = Assert-InstanceTransactionTarget -Target $Target
    $targetPath = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath $normalizedTarget -Label "instance transaction target"
    Assert-NoReparsePoint -Path $targetPath -Root $ProjectRoot -Label "instance transaction target"
    if ((Test-Path -LiteralPath $targetPath) -and -not (Test-Path -LiteralPath $targetPath -PathType Leaf)) {
        throw "Instance transaction target is not a regular file: $normalizedTarget"
    }
    $existed = Test-Path -LiteralPath $targetPath -PathType Leaf
    $originalHash = if ($existed) { Get-FileSha256 -Path $targetPath } else { $null }
    $stagePath = $null
    $desiredHash = $null
    if ($Mutation -eq "Write") {
        if ($null -eq $DesiredBytes) { throw "Instance transaction write is missing desired bytes: $normalizedTarget" }
        $stagePath = Join-Path $OperationRoot ("stage\{0:D4}.new" -f $Index)
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $stagePath) | Out-Null
        Write-DurableBytesFile -Path $stagePath -Bytes $DesiredBytes
        $desiredHash = Get-FileSha256 -Path $stagePath
    }
    $backupPath = Join-Path $OperationRoot ("backup\{0:D4}.bak" -f $Index)
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backupPath) | Out-Null
    return [pscustomobject]@{
        Index = $Index
        Target = $normalizedTarget
        TargetPath = $targetPath
        Mutation = $Mutation
        DesiredSha256 = $desiredHash
        StagePath = $stagePath
        ExistedBefore = $existed
        OriginalSha256 = $originalHash
        BackupPath = $backupPath
    }
}

function Write-InstanceOperationJournal {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$OperationId,
        [Parameter(Mandatory = $true)][ValidateSet("PREPARED", "ACTIVATING", "COMMITTED")][string]$State,
        [Parameter(Mandatory = $true)][string]$ActionName,
        [Parameter(Mandatory = $true)][string]$CandidateInstanceId,
        [Parameter(Mandatory = $true)][string]$OperationRoot,
        [Parameter(Mandatory = $true)]$Entries,
        [Parameter(Mandatory = $true)][string]$StageRoot
    )

    $projectPrefix = [System.IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
    $operationRootRelative = [System.IO.Path]::GetFullPath($OperationRoot).Substring($projectPrefix.Length).Replace('\', '/')
    $document = [ordered]@{
        schema_version = 1
        managed_by = $script:ManagedBy
        operation_id = $OperationId
        operation = $ActionName.ToUpperInvariant()
        state = $State
        project_root = [System.IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\', '/')
        project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
        candidate_instance_id = $CandidateInstanceId
        operation_root = $operationRootRelative
        updated_at_utc = [DateTime]::UtcNow.ToString("o")
        entries = @($Entries | ForEach-Object {
            [ordered]@{
                index = $_.Index
                target = $_.Target
                mutation = $_.Mutation.ToLowerInvariant()
                desired_sha256 = $_.DesiredSha256
                stage = if ($null -eq $_.StagePath) { $null } else { [System.IO.Path]::GetFullPath($_.StagePath).Substring($projectPrefix.Length).Replace('\', '/') }
                existed_before = $_.ExistedBefore
                original_sha256 = $_.OriginalSha256
                backup = [System.IO.Path]::GetFullPath($_.BackupPath).Substring($projectPrefix.Length).Replace('\', '/')
            }
        })
    }
    $journalPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceOperationRelativePath -Label "instance operation journal"
    Publish-InstanceAtomicText -Path $journalPath -Content (ConvertTo-InstanceJsonText -Value $document) -StageRoot $StageRoot
}

function Read-InstanceOperationJournal {
    param([Parameter(Mandatory = $true)][string]$ProjectRoot)

    $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceOperationRelativePath -Label "instance operation journal"
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Instance operation journal is not a regular file." }
    $document = (Read-BoundedJsonDocument -Path $path -Label "instance operation journal" -MaximumBytes (1024 * 1024)).Document
    $operationId = Get-RequiredJsonString -Object $document -Name "operation_id" -Label "instance operation journal"
    $operation = Get-RequiredJsonString -Object $document -Name "operation" -Label "instance operation journal"
    $state = Get-RequiredJsonString -Object $document -Name "state" -Label "instance operation journal"
    $operationRootRelative = ConvertTo-SafeRelativePath -Path (Get-RequiredJsonString -Object $document -Name "operation_root" -Label "instance operation journal") -Label "instance operation root"
    $candidateId = Get-RequiredJsonString -Object $document -Name "candidate_instance_id" -Label "instance operation journal"
    if ((Get-RequiredJsonInt32 -Object $document -Name "schema_version" -Label "instance operation journal") -ne 1 -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "managed_by" -Label "instance operation journal"), $script:ManagedBy, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "project_identity" -Label "instance operation journal"), (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal) -or
        $operationId -cnotmatch '^[0-9a-f]{32}$' -or
        $candidateId -cnotmatch '^[0-9a-f]{32}$' -or
        $operation -cnotin @("INSTALL", "UPGRADE", "REINSTALL", "UNINSTALL", "REMOVEINTEGRATION") -or
        $state -cnotin @("PREPARED", "ACTIVATING", "COMMITTED") -or
        (-not $operationRootRelative.StartsWith("$($script:InstancesRelativePath)/$candidateId/tmp/operation-", [StringComparison]::Ordinal) -and
         -not [string]::Equals($operationRootRelative, "$($script:InstanceOperationsRelativePath)/operation-$operationId", [StringComparison]::Ordinal))) {
        throw "Instance operation journal identity or schema is invalid."
    }
    $operationRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $operationRootRelative -Label "instance operation root"
    $entries = New-Object System.Collections.Generic.List[object]
    $seenIndices = @{}
    $seenTargets = @{}
    foreach ($entry in (Get-RequiredJsonArray -Object $document -Name "entries" -Label "instance operation journal")) {
        $null = Assert-JsonObject -Value $entry -Label "instance operation entry"
        $target = Assert-InstanceTransactionTarget -Target (Get-RequiredJsonString -Object $entry -Name "target" -Label "instance operation entry")
        $entryIndex = Get-RequiredJsonInt32 -Object $entry -Name "index" -Label "instance operation entry"
        $mutationText = Get-RequiredJsonString -Object $entry -Name "mutation" -Label "instance operation entry"
        $mutation = if ($mutationText -ceq "write") { "Write" } elseif ($mutationText -ceq "delete") { "Delete" } else { throw "Instance operation entry mutation is invalid." }
        $stageRelative = Get-RequiredJsonNullableString -Object $entry -Name "stage" -Label "instance operation entry"
        $backupRelative = ConvertTo-SafeRelativePath -Path (Get-RequiredJsonString -Object $entry -Name "backup" -Label "instance operation entry") -Label "instance operation backup"
        $desiredHash = Get-RequiredJsonNullableString -Object $entry -Name "desired_sha256" -Label "instance operation entry"
        $originalHash = Get-RequiredJsonNullableString -Object $entry -Name "original_sha256" -Label "instance operation entry"
        $existedBefore = Get-RequiredJsonBoolean -Object $entry -Name "existed_before" -Label "instance operation entry"
        if (($mutation -eq "Write" -and ([string]::IsNullOrWhiteSpace($stageRelative) -or $desiredHash -cnotmatch '^[0-9a-f]{64}$')) -or
            ($mutation -eq "Delete" -and (-not [string]::IsNullOrWhiteSpace($stageRelative) -or $null -ne $desiredHash)) -or
            ($existedBefore -and $originalHash -cnotmatch '^[0-9a-f]{64}$') -or
            (-not $existedBefore -and $null -ne $originalHash)) {
            throw "Instance operation entry evidence is invalid: $target"
        }
        if ($entryIndex -lt 0 -or $seenIndices.ContainsKey($entryIndex) -or $seenTargets.ContainsKey($target)) {
            throw "Instance operation journal contains a duplicate or invalid entry identity."
        }
        $seenIndices[$entryIndex] = $true
        $seenTargets[$target] = $true
        $stagePath = if ($null -eq $stageRelative) { $null } else { Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath (ConvertTo-SafeRelativePath -Path $stageRelative -Label "instance operation stage") -Label "instance operation stage" }
        $backupPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $backupRelative -Label "instance operation backup"
        Assert-PathInside -Path $backupPath -Root $operationRoot -Label "instance operation backup"
        if ($null -ne $stagePath) { Assert-PathInside -Path $stagePath -Root $operationRoot -Label "instance operation stage" }
        $entries.Add([pscustomobject]@{
            Index = $entryIndex
            Target = $target
            TargetPath = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath $target -Label "instance transaction target"
            Mutation = $mutation
            DesiredSha256 = $desiredHash
            StagePath = $stagePath
            ExistedBefore = $existedBefore
            OriginalSha256 = $originalHash
            BackupPath = $backupPath
        })
    }
    return [pscustomobject]@{
        Path = $path
        OperationId = $operationId
        Operation = $operation
        State = $state
        CandidateInstanceId = $candidateId
        OperationRoot = $operationRoot
        Entries = $entries.ToArray()
    }
}

function Restore-InstanceTransactionEntry {
    param(
        [Parameter(Mandatory = $true)]$Entry,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [switch]$AllowUnpublished
    )

    $target = $Entry.TargetPath
    Assert-NoReparsePoint -Path $target -Root $ProjectRoot -Label "instance rollback target"
    if ($AllowUnpublished) {
        $targetExists = Test-Path -LiteralPath $target -PathType Leaf
        $backupExists = Test-Path -LiteralPath $Entry.BackupPath -PathType Leaf
        if ($Entry.ExistedBefore -and -not $backupExists) {
            if ($targetExists -and
                [string]::Equals((Get-FileSha256 -Path $target), [string]$Entry.OriginalSha256, [StringComparison]::OrdinalIgnoreCase)) {
                return
            }
            throw "Instance recovery cannot distinguish an unpublished entry from lost rollback evidence: $($Entry.Target)"
        }
        if (-not $Entry.ExistedBefore -and -not $targetExists) {
            return
        }
    }
    if ($Entry.ExistedBefore) {
        if (-not (Test-Path -LiteralPath $Entry.BackupPath -PathType Leaf)) {
            throw "Instance rollback backup is missing: $($Entry.Target)"
        }
        if (Test-Path -LiteralPath $target -PathType Leaf) {
            $displaced = "$target.rollback-$([guid]::NewGuid().ToString('N')).tmp"
            [System.IO.File]::Replace($Entry.BackupPath, $target, $displaced, $true)
            Remove-Item -LiteralPath $displaced -Force -ErrorAction SilentlyContinue
        } else {
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
            [System.IO.File]::Move($Entry.BackupPath, $target)
        }
        if (-not [string]::Equals((Get-FileSha256 -Path $target), [string]$Entry.OriginalSha256, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Instance rollback verification failed: $($Entry.Target)"
        }
    } elseif (Test-Path -LiteralPath $target) {
        if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Instance rollback target became a non-file: $($Entry.Target)" }
        if ($null -eq $Entry.DesiredSha256 -or
            -not [string]::Equals((Get-FileSha256 -Path $target), [string]$Entry.DesiredSha256, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Instance rollback refuses to delete drifted target: $($Entry.Target)"
        }
        Remove-Item -LiteralPath $target -Force
    }
}

function Invoke-InstanceOperationRecovery {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$StageRoot,
        [AllowNull()]$Manifest
    )

    $journal = Read-InstanceOperationJournal -ProjectRoot $ProjectRoot
    if ($null -eq $journal) { return $false }
    Write-Host "[RECOVERY] Found instance operation $($journal.OperationId) in state $($journal.State)."
    if ($journal.State -eq "COMMITTED") {
        if ($journal.Operation -ceq 'REMOVEINTEGRATION') {
            if ($null -eq $Manifest) { throw 'Committed integration removal recovery requires Package authority before journal cleanup.' }
            Assert-RemoveIntegrationTerminalState -ProjectRoot $ProjectRoot -DesiredState (Get-InstanceDesiredState -ProjectRoot $ProjectRoot) -Manifest $Manifest -AllowEmptyCleanupDirectories
        }
        Remove-Item -LiteralPath $journal.Path -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $journal.OperationRoot -Recurse -Force -ErrorAction SilentlyContinue
        return $true
    }
    if ($journal.State -eq "PREPARED") {
        Remove-Item -LiteralPath $journal.Path -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $journal.OperationRoot -Recurse -Force -ErrorAction SilentlyContinue
        return $true
    }
    $rollbackError = $null
    foreach ($entry in @($journal.Entries | Sort-Object Index -Descending)) {
        try { Restore-InstanceTransactionEntry -Entry $entry -ProjectRoot $ProjectRoot -AllowUnpublished }
        catch { $rollbackError = $_.Exception.Message; break }
    }
    if ($null -ne $rollbackError) {
        throw "Instance activation recovery could not prove rollback: $rollbackError"
    }
    Remove-Item -LiteralPath $journal.Path -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $journal.OperationRoot -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "[RECOVERY] Instance activation rolled back before selecting a new current instance."
    return $true
}

function Publish-InstanceOperation {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$ActionName,
        [Parameter(Mandatory = $true)][string]$CandidateInstanceId,
        [Parameter(Mandatory = $true)]$Entries,
        [Parameter(Mandatory = $true)][string]$StageRoot,
        [Parameter(Mandatory = $true)][string]$OperationRoot,
        [AllowNull()][scriptblock]$VerifyBeforeMutation,
        [AllowNull()][scriptblock]$VerifyBeforeCommit,
        [AllowNull()][scriptblock]$VerifyEffectBoundary,
        [AllowNull()][string]$OperationId
    )

    $journalOperationId = if ([string]::IsNullOrWhiteSpace($OperationId)) { [guid]::NewGuid().ToString("N") } else { $OperationId }
    if ($journalOperationId -cnotmatch '^[0-9a-f]{32}$') { throw "Instance operation identity is invalid." }
    Write-InstanceOperationJournal -ProjectRoot $ProjectRoot -OperationId $journalOperationId -State "PREPARED" -ActionName $ActionName -CandidateInstanceId $CandidateInstanceId -OperationRoot $OperationRoot -Entries $Entries -StageRoot $StageRoot
    Write-InstanceOperationJournal -ProjectRoot $ProjectRoot -OperationId $journalOperationId -State "ACTIVATING" -ActionName $ActionName -CandidateInstanceId $CandidateInstanceId -OperationRoot $OperationRoot -Entries $Entries -StageRoot $StageRoot
    $publishedEntries = New-Object System.Collections.Generic.List[object]
    try {
        if ($null -ne $VerifyBeforeMutation) { & $VerifyBeforeMutation }
        foreach ($entry in @($Entries)) {
            if ($null -ne $VerifyEffectBoundary) { & $VerifyEffectBoundary }
            Assert-NoReparsePoint -Path $entry.TargetPath -Root $ProjectRoot -Label "instance activation target"
            if ($entry.ExistedBefore) {
                if (-not (Test-Path -LiteralPath $entry.TargetPath -PathType Leaf) -or
                    -not [string]::Equals((Get-FileSha256 -Path $entry.TargetPath), [string]$entry.OriginalSha256, [StringComparison]::OrdinalIgnoreCase)) {
                    throw "Instance activation target changed after preflight: $($entry.Target)"
                }
            } elseif (Test-Path -LiteralPath $entry.TargetPath) {
                throw "Instance activation target appeared after preflight: $($entry.Target)"
            }
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $entry.TargetPath) | Out-Null
            if ($entry.Mutation -eq "Write") {
                if ($entry.ExistedBefore) {
                    [System.IO.File]::Replace($entry.StagePath, $entry.TargetPath, $entry.BackupPath, $true)
                    if (-not [string]::Equals((Get-FileSha256 -Path $entry.BackupPath), [string]$entry.OriginalSha256, [StringComparison]::OrdinalIgnoreCase)) {
                        throw "Instance activation replacement pre-image verification failed: $($entry.Target)"
                    }
                } else {
                    [System.IO.File]::Move($entry.StagePath, $entry.TargetPath)
                }
                if (-not [string]::Equals((Get-FileSha256 -Path $entry.TargetPath), [string]$entry.DesiredSha256, [StringComparison]::OrdinalIgnoreCase)) {
                    throw "Instance activation publication verification failed: $($entry.Target)"
                }
            } else {
                if ($entry.ExistedBefore) {
                    [System.IO.File]::Copy($entry.TargetPath, $entry.BackupPath, $true)
                    [System.IO.File]::Delete($entry.TargetPath)
                }
            }
            $publishedEntries.Add($entry)
            Add-MaterializerMutationScope -Scope "instance_activation"
            Invoke-TestFaultAfterMutation
        }
        if ($null -ne $VerifyBeforeCommit) { & $VerifyBeforeCommit }
        Write-InstanceOperationJournal -ProjectRoot $ProjectRoot -OperationId $journalOperationId -State "COMMITTED" -ActionName $ActionName -CandidateInstanceId $CandidateInstanceId -OperationRoot $OperationRoot -Entries $Entries -StageRoot $StageRoot
        $journalPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceOperationRelativePath -Label "instance operation journal"
        Remove-Item -LiteralPath $journalPath -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $OperationRoot -Recurse -Force -ErrorAction SilentlyContinue
    } catch {
        $originalError = $_.Exception.Message
        $rollbackError = $null
        foreach ($entry in @($publishedEntries | Sort-Object Index -Descending)) {
            try { Restore-InstanceTransactionEntry -Entry $entry -ProjectRoot $ProjectRoot }
            catch { $rollbackError = $_.Exception.Message; break }
        }
        if ($null -eq $rollbackError) {
            $journalPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceOperationRelativePath -Label "instance operation journal"
            Remove-Item -LiteralPath $journalPath -Force -ErrorAction SilentlyContinue
            Remove-Item -LiteralPath $OperationRoot -Recurse -Force -ErrorAction SilentlyContinue
            throw $originalError
        }
        throw "Instance activation failed and rollback was not proven: $originalError; $rollbackError"
    }
}

function Add-InstanceTransactionEntryIfNeeded {
    param(
        [Parameter(Mandatory = $true)][AllowEmptyCollection()][System.Collections.Generic.List[object]]$Entries,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$OperationRoot,
        [Parameter(Mandatory = $true)][string]$Target,
        [Parameter(Mandatory = $true)][ValidateSet("Write", "Delete")][string]$Mutation,
        [AllowNull()][byte[]]$DesiredBytes
    )

    $targetPath = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath $Target -Label "instance activation target"
    if ($Mutation -eq "Write" -and (Test-Path -LiteralPath $targetPath -PathType Leaf) -and $null -ne $DesiredBytes) {
        $existing = [System.IO.File]::ReadAllBytes($targetPath)
        if ($existing.Length -eq $DesiredBytes.Length) {
            $same = $true
            for ($index = 0; $index -lt $existing.Length; $index++) {
                if ($existing[$index] -ne $DesiredBytes[$index]) { $same = $false; break }
            }
            if ($same) { return }
        }
    }
    if ($Mutation -eq "Delete" -and -not (Test-Path -LiteralPath $targetPath)) { return }
    $Entries.Add((New-InstanceTransactionEntry -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $Target -Mutation $Mutation -DesiredBytes $DesiredBytes -Index $Entries.Count))
}

function Add-ProjectRemovalDeactivationEntries {
    param(
        [Parameter(Mandatory = $true)][System.Collections.Generic.List[object]]$Entries,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$OperationRoot,
        [Parameter(Mandatory = $true)][string]$StateId,
        [switch]$PublishDesiredLast
    )

    $desired = New-InstanceDesiredStateDocument -ProjectRoot $ProjectRoot -DesiredState "UNINSTALLED" -StateId $StateId -CleanupState "PENDING"
    $desiredBytes = [Text.UTF8Encoding]::new($false).GetBytes((ConvertTo-InstanceJsonText -Value $desired))
    if (-not $PublishDesiredLast) {
        Add-InstanceTransactionEntryIfNeeded -Entries $Entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $script:InstanceDesiredStateRelativePath -Mutation "Write" -DesiredBytes $desiredBytes
    }
    $mcpPlan = Get-RepairMcpConfigPlan -ProjectRoot $ProjectRoot -RemoveManagedKeys -UninstallStateId $StateId
    if (-not $mcpPlan.Current) {
        Add-InstanceTransactionEntryIfNeeded -Entries $Entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $script:McpConfigRelativePath -Mutation "Write" -DesiredBytes $mcpPlan.DesiredBytes
    }
    $legacyState = Get-ProjectIntegrationState -ProjectRoot $ProjectRoot
    if ($legacyState.Present) {
        Add-InstanceTransactionEntryIfNeeded -Entries $Entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $script:IntegrationStateRelativePath -Mutation "Delete" -DesiredBytes $null
    }
    foreach ($target in @($script:InstanceCurrentRelativePath, $script:InstanceLastKnownGoodRelativePath)) {
        Add-InstanceTransactionEntryIfNeeded -Entries $Entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $target -Mutation "Delete" -DesiredBytes $null
    }
    if ($PublishDesiredLast) {
        Add-InstanceTransactionEntryIfNeeded -Entries $Entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $script:InstanceDesiredStateRelativePath -Mutation "Write" -DesiredBytes $desiredBytes
    }
}

function Get-InstanceActivationBytes {
    param([Parameter(Mandatory = $true)]$Manifest,[Parameter(Mandatory = $true)][string]$Target)

    if (-not $Manifest.TargetMap.ContainsKey($Target)) { throw "Payload manifest has no activation source for $Target" }
    return [System.IO.File]::ReadAllBytes([string]$Manifest.TargetMap[$Target].SourcePath)
}

function New-InstanceSelectionDocument {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Candidate,
        [Parameter(Mandatory = $true)][string]$ActivationEpoch
    )

    $null = Assert-InstanceAttemptId -Value $ActivationEpoch -Label "activation_epoch"

    return [ordered]@{
        schema_version = 1
        managed_by = $script:ManagedBy
        project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
        instance_id = $Candidate.InstanceId
        instance_relative_path = $Candidate.InstanceRelativePath
        instance_manifest_sha256 = $Candidate.ManifestSha256
        generation_id = $script:GenerationId
        owner_identity_version = $script:InstanceOwnerIdentityVersion
        activation_epoch = $ActivationEpoch
        activated_at_utc = [DateTime]::UtcNow.ToString("o")
    }
}

function Get-InstanceSelectedInstance {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )
    try { return Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing }
    catch { throw "Existing CodeDB instance selection is ambiguous; Reinstall cannot safely replace it: $($_.Exception.Message)" }
}

function Assert-InstanceNextChangeAdmission {
    # Called by the existing project-lock owner. This is a read-only admission
    # check, not a new journal, executor, process collector or recovery service.
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [AllowNull()]$Candidate,
        [AllowNull()]$FailedPreparationAuthority,
        [AllowNull()][string]$ExpectedFingerprint,
        [switch]$HistoricalRemoval,
        [switch]$HistoricalObservation
    )

    $desired = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
    $current = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing
    $lkg = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -LastKnownGood -AllowMissing
    $bound = @{}
    $failed = @{}
    if ($HistoricalObservation -and (-not $HistoricalRemoval -or $null -eq $current -or $current.GenerationDisposition -cne 'TRUSTED_PREVIOUS')) {
        throw 'Historical effects observation requires an independently validated predecessor selection.'
    }
    foreach ($intent in @(Get-InstanceRemovalIntents -Manifest $Manifest -ProjectRoot $ProjectRoot -HistoricalObservation:$HistoricalObservation)) {
        $bound[$intent.InstanceId] = [string]$intent.Document.retained_instance_manifest_sha256
        if ($intent.Document.schema_version -eq 2) { $failed[$intent.InstanceId] = $true }
    }
    if ($null -ne $FailedPreparationAuthority) {
        $freshAuthority = Get-FailedPreparationRemovalAuthority -Manifest $Manifest -ProjectRoot $ProjectRoot
        if ($freshAuthority.Fingerprint -cne $FailedPreparationAuthority.Fingerprint) { throw 'Failed preparation effect snapshot changed after preflight.' }
        $bound[$freshAuthority.Evidence.InstanceId] = Get-FileSha256 -Path $freshAuthority.Evidence.ManifestPath
        $failed[$freshAuthority.Evidence.InstanceId] = $true
    }
    foreach ($selected in @($current, $lkg)) {
        if ($null -ne $selected) { $bound[$selected.InstanceId] = $selected.ManifestSha256 }
    }
    foreach ($retired in @(Get-ValidatedInstanceRetirementControls -ProjectRoot $ProjectRoot -Manifest $Manifest)) {
        $bound[$retired.InstanceId] = $retired.ManifestSha256
    }
    if ($desired.Present -and -not $desired.Legacy -and $desired.CleanupState -eq 'PENDING' -and $desired.DesiredState -eq 'UNINSTALLED') {
        $intent = Get-InstanceRemovalIntent -Manifest $Manifest -ProjectRoot $ProjectRoot -StateId $desired.StateId
        if ($null -ne $intent) { $bound[[string]$intent.Document.retained_instance_id] = [string]$intent.Document.retained_instance_manifest_sha256 }
    }
    if ($HistoricalRemoval -and $null -ne $current) {
        $selection = Get-ValidatedRemoveIntegrationSelection -Manifest $Manifest -ProjectRoot $ProjectRoot -OwnerIdentityVersion 2
        $contract = Get-RemoveIntegrationActivationState -Manifest $Manifest -AuthorityKind VERSIONED_V2 -OwnerIdentityVersion 2 -ProjectRoot $ProjectRoot -Selection $selection
    } else {
        try { $contract = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot }
        catch { $contract = Get-InstanceActivationContractRecoveryState -Manifest $Manifest -ProjectRoot $ProjectRoot }
    }
    if ($null -ne $contract -and $contract.Operation.Phase -in @('PREPARED', 'ACTIVATING')) {
        $bound[[string]$contract.Operation.Candidate.instance_id] = [string]$contract.Operation.Candidate.instance_manifest_sha256
    }
    if ($null -ne $Candidate) {
        if (-not $Candidate.ExecutionObservationComplete) { throw 'Candidate execution observation is unproved.' }
        $bound[$Candidate.InstanceId] = $Candidate.ManifestSha256
    }
    $instancesRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstancesRelativePath -Label 'next-change instance root'
    if (Test-Path -LiteralPath $instancesRoot) {
        Assert-NoReparsePoint -Path $instancesRoot -Root $ProjectRoot -Label 'next-change instance root'
        foreach ($item in @(Get-ChildItem -LiteralPath $instancesRoot -Force -ErrorAction Stop)) {
            Assert-NoReparsePoint -Path $item.FullName -Root $ProjectRoot -Label 'next-change instance'
            if (-not $item.PSIsContainer -or $item.Name -cnotmatch '^[0-9a-f]{32}$' -or -not $bound.ContainsKey($item.Name)) {
                throw 'Next project change refused: relevant candidate execution is unbound or ambiguous.'
            }
            $evidence = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $item.FullName -AllowProvisioning:($failed.ContainsKey($item.Name)) -FailedPreparation:($failed.ContainsKey($item.Name))
            if (-not [string]::Equals((Get-FileSha256 -Path $evidence.ManifestPath), [string]$bound[$item.Name], [StringComparison]::Ordinal)) {
                throw 'Next project change refused: instance evidence drifted.'
            }
            if (($null -ne $Candidate -and $item.Name -ceq $Candidate.InstanceId) -or
                ($null -ne $contract -and $contract.Operation.Phase -in @('PREPARED', 'ACTIVATING') -and $item.Name -ceq [string]$contract.Operation.Candidate.instance_id)) {
                if ($null -eq (Get-ValidatedInstanceAvailabilityEvidence -ProjectRoot $ProjectRoot -Instance $evidence)) {
                    throw 'Next project change refused: candidate verification is missing.'
                }
            }
        }
    }
    $fingerprint = Get-TextSha256 -Text (@(
        [string]$desired.Present, [string]$desired.Legacy, [string]$desired.DesiredState,
        [string]$desired.CleanupState, [string]$desired.StateId,
        $(if ($null -eq $current) { '' } else { $current.InstanceId + ':' + $current.ManifestSha256 }),
        $(if ($null -eq $lkg) { '' } else { $lkg.InstanceId + ':' + $lkg.ManifestSha256 })
        $(if (-not $HistoricalRemoval -or $null -eq $contract) { '' } else { $contract.Activation.Sha256 + ':' + $contract.Operation.Sha256 })
    ) -join "`n")
    if (-not [string]::IsNullOrEmpty($ExpectedFingerprint) -and $fingerprint -cne $ExpectedFingerprint) {
        throw 'Next project change refused: desired state or selection changed after preflight.'
    }
    return $fingerprint
}

function Get-InstanceRetainedEffectsObservation {
    # Observation only. The confirmed change revalidates under its existing lock.
    param($Manifest, [string]$ProjectRoot, [string]$PackageRoot)
    $ids = @()
    try {
        # Resolve the selected package identity before reading schema-2 intents.
        # This lets the intent/wrapper reader use the same explicit historical
        # authority as the outer observation, while ordinary callers remain strict.
        $current = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing
        $lkg = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -LastKnownGood -AllowMissing
        $historicalSelection = $null -ne $current -and $current.GenerationDisposition -ceq 'TRUSTED_PREVIOUS'
        $intents = @(Get-InstanceRemovalIntents -Manifest $Manifest -ProjectRoot $ProjectRoot -HistoricalObservation:$historicalSelection)
        $bound = @{}
        foreach ($intent in $intents) {
            if ($bound.ContainsKey($intent.InstanceId)) { throw 'Retained candidate binding is duplicated.' }
            $bound[$intent.InstanceId] = $true
            if ($intent.Document.schema_version -eq 2) {
                $retained = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $intent.InstanceRoot -AllowProvisioning -FailedPreparation
                $holders = Get-InstanceRetirementHolderEvidence -Evidence $retained -ProjectRoot $ProjectRoot
                if (-not $holders.Clear) { throw 'Retained failed candidate holder is live or ambiguous.' }
                $ids += $intent.InstanceId
            }
        }
        foreach ($selected in @($current, $lkg)) {
            if ($null -ne $selected -and $selected.InstanceId -cin $ids) { throw 'Retained failed candidate is selected.' }
        }
        # Historical ownership is observation authority, not target-runtime
        # admission. Selection already passed the Package transition closure.
        $historicalSelection = $null -ne $current -and $current.GenerationDisposition -ceq 'TRUSTED_PREVIOUS'
        if ($historicalSelection) {
            $selection = Get-ValidatedRemoveIntegrationSelection -Manifest $Manifest -ProjectRoot $ProjectRoot -OwnerIdentityVersion 2
            $contract = Get-RemoveIntegrationActivationState -Manifest $Manifest -AuthorityKind VERSIONED_V2 -OwnerIdentityVersion 2 -ProjectRoot $ProjectRoot -Selection $selection
        } else {
            try { $contract = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot }
            catch { $contract = Get-InstanceActivationContractRecoveryState -Manifest $Manifest -ProjectRoot $ProjectRoot }
        }
        if ($null -ne $contract -and $contract.Operation.Phase -in @('PREPARED', 'ACTIVATING')) {
            throw 'Activation ownership is pending; retained effects cannot authorize a new operation.'
        }
        $null = Assert-InstanceNextChangeAdmission -Manifest $Manifest -ProjectRoot $ProjectRoot -HistoricalRemoval:$historicalSelection -HistoricalObservation:$historicalSelection
        $desired = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
        $installEligible = $desired.DesiredState -eq 'UNINSTALLED' -or (Test-InstanceFirstInstall -Manifest $Manifest -ProjectRoot $ProjectRoot)
        $operationDetail = if ($installEligible) { 'Existing Install preconditions are present; confirmed dispatch still revalidates.' } else { 'Retained effects are safe, but existing Install requires first-install or explicit UNINSTALLED state. Installed generation migration remains a separate route.' }
        $detail = if ($historicalSelection) { 'Selected predecessor ownership and retained effects are independently validated against Package authority; target runtime readiness and historical removal remain separate checks. Original command outcomes are unchanged.' } else { 'Current retained effects are independently validated; original command outcomes are unchanged.' }
        return [ordered]@{ state = 'SAFE'; project_root = $ProjectRoot; package_root = $PackageRoot; instance_ids = @($ids | Sort-Object); detail = $detail; install_eligible = [bool]$installEligible; operation_detail = $operationDetail }
    } catch {
        return [ordered]@{ state = 'BLOCKED'; project_root = $ProjectRoot; package_root = $PackageRoot; instance_ids = @(); detail = $_.Exception.Message; install_eligible = $false; operation_detail = 'Relevant effects remain unresolved; no new operation is authorized by this observation.' }
    }
}

function Assert-InstancePreflight {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$MarkerPath,
        [AllowNull()]$PreviousInstance,
        [AllowNull()]$RemovalIntent,
        [Parameter(Mandatory = $true)][ValidateSet("Install", "Upgrade", "Reinstall")][string]$ActionName
    )

    if ($null -ne $PreviousInstance -or $null -ne $RemovalIntent) {
        # Once a Package-owned instance is selected, the legacy marker and flat
        # payload are retirement evidence. Reinstall must only prove that its
        # unavoidable stable-launcher target is absent or still Package-owned.
        $wrapperTarget = "$($script:TargetPrefix)wrapper/codedb-project-wrapper.mjs"
        $wrapperPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $wrapperTarget -Label "stable instance wrapper"
        if (Test-Path -LiteralPath $wrapperPath) {
            if (-not (Test-Path -LiteralPath $wrapperPath -PathType Leaf)) {
                throw "Stable instance wrapper target is not a regular file."
            }
            Assert-NoReparsePoint -Path $wrapperPath -Root $ProjectRoot -Label "stable instance wrapper"
            $expectedWrapperHash = if ($null -ne $RemovalIntent) {
                [string]$RemovalIntent.Document.retained_wrapper_sha256
            } else {
                $previousPackageIdentity = Get-InstanceGenerationPackageIdentity `
                    -Manifest $Manifest `
                    -InstanceManifest $PreviousInstance.Manifest
                [string]$previousPackageIdentity.StableWrapperSha256
            }
            if (-not [string]::Equals((Get-FileSha256 -Path $wrapperPath), $expectedWrapperHash, [StringComparison]::OrdinalIgnoreCase)) {
                throw "Stable instance wrapper target contains unowned or drifted bytes."
            }
        }
        Assert-InstanceBootstrapPublication -Manifest $Manifest -ProjectRoot $ProjectRoot -PreviousInstance $PreviousInstance
        return $null
    }

    if ($ActionName -eq "Install") {
        $retirementControls = @(Get-ValidatedInstanceRetirementControls -ProjectRoot $ProjectRoot -Manifest $Manifest)
        if ($retirementControls.Count -gt 0) {
            $null = @(Get-MarkerlessInstanceClosureFiles -Manifest $Manifest -ProjectRoot $ProjectRoot)
            return $null
        }
    }

    $plan = Get-MaterializationPlan -Manifest $Manifest -MarkerPath $MarkerPath -ProjectRoot $ProjectRoot
    $unsafe = @($plan.Files | Where-Object {
        -not $_.IsRuntime -and $_.Status -in @("Conflict", "ManagedDrift", "ManagedMissing")
    })
    if ($unsafe.Count -gt 0) {
        throw "Instance activation is blocked by unowned or drifted Package bootstrap bytes: $($unsafe[0].Target) ($($unsafe[0].Detail))."
    }
    return $plan
}

function Get-InstanceActivationEntries {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Candidate,
        [Parameter(Mandatory = $true)][string]$OperationRoot,
        [Parameter(Mandatory = $true)][string]$ActivationEpoch,
        [Parameter(Mandatory = $true)][ValidateSet("Install", "Upgrade", "Reinstall")][string]$ActionName,
        [AllowNull()]$PreviousInstance,
        [AllowNull()][string]$UninstallStateId,
        [switch]$RetainPreviousInstance
    )

    $entries = New-Object System.Collections.Generic.List[object]
    $wrapperTarget = "$($script:TargetPrefix)wrapper/codedb-project-wrapper.mjs"
    $wrapperBytes = Get-InstanceActivationBytes -Manifest $Manifest -Target $wrapperTarget
    Assert-InstanceBootstrapPublication -Manifest $Manifest -ProjectRoot $ProjectRoot -PreviousInstance $PreviousInstance

    $generationPointerBytes = Get-InstanceActivationBytes -Manifest $Manifest -Target $script:CurrentPointerRelativePath
    foreach ($pointerTarget in @($script:CurrentPointerRelativePath, $script:LastKnownGoodPointerRelativePath)) {
        $pointerLabel = if ([string]::Equals($pointerTarget, $script:CurrentPointerRelativePath, [StringComparison]::Ordinal)) {
            "current generation pointer"
        } else {
            "last-known-good generation pointer"
        }
        $pointerPath = ConvertTo-AbsoluteChildPath `
            -Root $ProjectRoot `
            -RelativePath $pointerTarget `
            -Label $pointerLabel
        if (Test-Path -LiteralPath $pointerPath) {
            if (-not (Test-Path -LiteralPath $pointerPath -PathType Leaf) -or
                $null -eq (Get-ValidatedInstalledGenerationPointer -PointerPath $pointerPath -ProjectRoot $ProjectRoot)) {
                throw "Existing $pointerLabel cannot be replaced by the activation transaction."
            }
        }
        Add-InstanceTransactionEntryIfNeeded `
            -Entries $entries `
            -ProjectRoot $ProjectRoot `
            -OperationRoot $OperationRoot `
            -Target $pointerTarget `
            -Mutation "Write" `
            -DesiredBytes $generationPointerBytes
    }

    $mcpPlanParameters = @{ ProjectRoot = $ProjectRoot }
    if ($ActionName -eq "Install" -and -not [string]::IsNullOrWhiteSpace($UninstallStateId)) {
        $null = Assert-ProjectIntegrationStateId -StateId $UninstallStateId
        $mcpPlanParameters.RestoreUninstalledNamespace = $true
        $mcpPlanParameters.UninstallStateId = $UninstallStateId
    }
    $mcpPlan = Get-RepairMcpConfigPlan @mcpPlanParameters
    if (-not $mcpPlan.Current) {
        Add-InstanceTransactionEntryIfNeeded -Entries $entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $script:McpConfigRelativePath -Mutation "Write" -DesiredBytes $mcpPlan.DesiredBytes
    }

    $stateId = [guid]::NewGuid().ToString("N")
    $cleanupState = if (($RetainPreviousInstance -and $null -ne $PreviousInstance) -or @(Get-InstanceRemovalIntents -Manifest $Manifest -ProjectRoot $ProjectRoot).Count -gt 0) { "PENDING" } else { "COMPLETE" }
    $desired = New-InstanceDesiredStateDocument -ProjectRoot $ProjectRoot -DesiredState "INSTALLED" -StateId $stateId -CleanupState $cleanupState
    $desiredBytes = [System.Text.UTF8Encoding]::new($false).GetBytes((ConvertTo-InstanceJsonText -Value $desired))
    Add-InstanceTransactionEntryIfNeeded -Entries $entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $script:InstanceDesiredStateRelativePath -Mutation "Write" -DesiredBytes $desiredBytes
    $legacyIntegrationPath = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath $script:IntegrationStateRelativePath -Label "legacy integration state"
    if (Test-Path -LiteralPath $legacyIntegrationPath) {
        Add-InstanceTransactionEntryIfNeeded -Entries $entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $script:IntegrationStateRelativePath -Mutation "Delete" -DesiredBytes $null
    }

    $selection = New-InstanceSelectionDocument `
        -ProjectRoot $ProjectRoot `
        -Candidate $Candidate `
        -ActivationEpoch $ActivationEpoch
    $selectionBytes = [System.Text.UTF8Encoding]::new($false).GetBytes((ConvertTo-InstanceJsonText -Value $selection))
    $lkgTarget = $script:InstanceLastKnownGoodRelativePath
    Add-InstanceTransactionEntryIfNeeded -Entries $entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $lkgTarget -Mutation "Write" -DesiredBytes $selectionBytes

    # Publish the stable launcher before the selection pointer. During this
    # short window a new launcher fails closed because no new selection exists;
    # the pointer is the final activation commit point.
    foreach ($target in @(Get-InstanceBootstrapTargets | Where-Object { $_ -cne $wrapperTarget })) {
        $bytes = Get-InstanceActivationBytes -Manifest $Manifest -Target $target
        Add-InstanceTransactionEntryIfNeeded -Entries $entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $target -Mutation 'Write' -DesiredBytes $bytes
    }
    Add-InstanceTransactionEntryIfNeeded -Entries $entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $wrapperTarget -Mutation "Write" -DesiredBytes $wrapperBytes
    Add-InstanceTransactionEntryIfNeeded -Entries $entries -ProjectRoot $ProjectRoot -OperationRoot $OperationRoot -Target $script:InstanceCurrentRelativePath -Mutation "Write" -DesiredBytes $selectionBytes

    return [pscustomobject]@{ Entries = $entries.ToArray(); StateId = $stateId; McpPlan = $mcpPlan }
}

function Get-InstanceManifestExpectedHash {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$Target
    )

    if ($null -eq $Manifest.TargetMap -or -not $Manifest.TargetMap.ContainsKey($Target)) {
        throw "Package payload does not contain the reviewed instance identity: $Target"
    }
    $hash = [string]$Manifest.TargetMap[$Target].Sha256
    if ($hash -notmatch '^[0-9a-fA-F]{64}$') {
        throw "Package payload contains an invalid instance identity hash: $Target"
    }
    return $hash.ToLowerInvariant()
}

function Get-InstanceBootstrapTargets {
    # Fixed direct dependency closure; hashes and source bytes remain manifest-owned.
    return @('AIWork/codedb/wrapper/codedb-project-wrapper.mjs',
        'AIWork/codedb/shared/codedb-instance-manifest-contract.mjs',
        'AIWork/codedb/shared/codedb-execution-binding.mjs',
        'AIWork/codedb/shared/codedb-execution-binding-contract.json')
}

function Assert-InstanceBootstrapPublication {
    param($Manifest, [string]$ProjectRoot, [AllowNull()]$PreviousInstance)

    foreach ($target in @(Get-InstanceBootstrapTargets | Select-Object -Skip 1)) {
        $expected = Get-InstanceManifestExpectedHash -Manifest $Manifest -Target $target
        $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $target -Label 'stable bootstrap dependency'
        Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label 'stable bootstrap dependency'
        if (-not (Test-Path -LiteralPath $path)) { continue }
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Stable bootstrap dependency is not a regular file.' }
        $actual = Get-FileSha256 -Path $path
        if ($actual -ceq $expected) { continue }
        if ($null -ne $PreviousInstance) {
            $relative = $target.Substring('AIWork/codedb/'.Length)
            $previousPath = Join-Path $PreviousInstance.Generation.GenerationRoot $relative
            Assert-NoReparsePoint -Path $previousPath -Root $ProjectRoot -Label 'previous bootstrap dependency'
            if ((Test-Path -LiteralPath $previousPath -PathType Leaf) -and $actual -ceq (Get-FileSha256 -Path $previousPath)) { continue }
        }
        throw "Stable bootstrap dependency contains unowned or drifted bytes: $target"
    }
}

function Assert-InstanceStableWrapper {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$ExpectedSha256,
        [string]$GenerationRoot
    )

    $expected = $ExpectedSha256.ToLowerInvariant()
    if ($expected -notmatch '^[0-9a-f]{64}$') {
        throw "Selected instance has no valid Package-owned stable-wrapper identity."
    }
    $wrapperPath = Get-InstanceProjectPath `
        -ProjectRoot $ProjectRoot `
        -RelativePath "AIWork/codedb/wrapper/codedb-project-wrapper.mjs" `
        -Label "selected stable wrapper"
    if (-not (Test-Path -LiteralPath $wrapperPath -PathType Leaf)) {
        throw "Selected stable wrapper is missing."
    }
    if (-not [string]::Equals((Get-FileSha256 -Path $wrapperPath), $expected, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Selected stable wrapper does not match the Package-declared runtime identity."
    }
    Assert-NoReparsePoint -Path $wrapperPath -Root $ProjectRoot -Label 'selected stable wrapper'
    # Authenticated historical launchers without this import retain their original closure.
    if ([IO.File]::ReadAllText($wrapperPath).Contains('../shared/codedb-instance-manifest-contract.mjs')) {
        $relative = 'shared/codedb-instance-manifest-contract.mjs'
        $dependency = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath ('AIWork/codedb/' + $relative) -Label 'stable bootstrap dependency'
        if (-not $GenerationRoot) { throw 'Stable bootstrap dependency has no authenticated generation.' }
        $source = Join-Path $GenerationRoot $relative
        Assert-NoReparsePoint -Path $dependency -Root $ProjectRoot -Label 'stable bootstrap dependency'
        Assert-NoReparsePoint -Path $source -Root $ProjectRoot -Label 'generation bootstrap dependency'
        if (-not (Test-Path -LiteralPath $dependency -PathType Leaf) -or
            -not (Test-Path -LiteralPath $source -PathType Leaf) -or
            (Get-FileSha256 -Path $dependency) -cne (Get-FileSha256 -Path $source)) {
            throw 'Stable bootstrap dependency is missing or differs from its authenticated generation.'
        }
    }
}

function Get-InstanceGenerationPackageIdentity {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)]$InstanceManifest,
        [switch]$FailedPreparation
    )

    if ($FailedPreparation) {
        Assert-InstanceManifestOrigin -Document $InstanceManifest
        if ($InstanceManifest.state -cne 'PROVISIONING' -or $InstanceManifest.verified_at_utc -cne '' -or
            $null -eq $InstanceManifest.PSObject.Properties['originating_action'] -or $InstanceManifest.originating_action.action -cne 'INSTALL') {
            throw 'Failed preparation generation authority requires unverified original INSTALL.'
        }
    }

    $packageVersion = Get-RequiredJsonString -Object $InstanceManifest -Name "package_version" -Label "retired instance manifest"
    $payloadVersion = Get-RequiredJsonString -Object $InstanceManifest -Name "payload_version" -Label "retired instance manifest"
    $payloadSequence = Get-RequiredJsonInt32 -Object $InstanceManifest -Name "payload_sequence" -Label "retired instance manifest"
    $generationId = Get-RequiredJsonString -Object $InstanceManifest -Name "generation_id" -Label "retired instance manifest"
    $bootstrapProtocol = Get-RequiredJsonInt32 -Object $InstanceManifest -Name "bootstrap_protocol" -Label "retired instance manifest"
    $workerRelativePath = ConvertTo-SafeRelativePath `
        -Path (Get-RequiredJsonString -Object $InstanceManifest -Name "worker_relative_path" -Label "retired instance manifest") `
        -Label "retired instance worker path"
    if (-not [string]::Equals($workerRelativePath, $script:InstanceWorkerRelativePath, [StringComparison]::Ordinal)) {
        throw "Retired instance worker path is not the reviewed Package path."
    }

    $isCurrent = [string]::Equals($packageVersion, [string]$Manifest.PackageVersion, [StringComparison]::Ordinal) -and
        [string]::Equals($payloadVersion, [string]$Manifest.PayloadVersion, [StringComparison]::Ordinal) -and
        $payloadSequence -eq [int]$Manifest.PayloadSequence -and
        [string]::Equals($generationId, [string]$Manifest.GenerationId, [StringComparison]::Ordinal) -and
        $bootstrapProtocol -eq [int]$Manifest.BootstrapProtocol
    if ($isCurrent) {
        $generationTargetPrefix = "AIWork/.runtime/codedb/host/generations/$generationId/"
        return [pscustomobject]@{
            Current = $true
            PackageVersion = $packageVersion
            PayloadVersion = $payloadVersion
            PayloadSequence = $payloadSequence
            GenerationId = $generationId
            BootstrapProtocol = $bootstrapProtocol
            GenerationManifestSha256 = Get-InstanceManifestExpectedHash -Manifest $Manifest -Target ($generationTargetPrefix + "generation-manifest.json")
            WorkerSha256 = Get-InstanceManifestExpectedHash -Manifest $Manifest -Target ($generationTargetPrefix + $workerRelativePath)
            StableWrapperSha256 = Get-InstanceManifestExpectedHash -Manifest $Manifest -Target "AIWork/codedb/wrapper/codedb-project-wrapper.mjs"
            RuntimeContractSha256 = [string]$Manifest.RuntimeContractSha256
        }
    }

    if ($payloadSequence -ge [int]$Manifest.PayloadSequence) {
        throw "Retired instance reuses or exceeds the current payload sequence with a different identity."
    }
    $matches = @($Manifest.BootstrapTransitions | Where-Object {
        [string]::Equals([string]$_.SourcePackageVersion, $packageVersion, [StringComparison]::Ordinal) -and
        [string]::Equals([string]$_.SourcePayloadVersion, $payloadVersion, [StringComparison]::Ordinal) -and
        [int]$_.SourcePayloadSequence -eq $payloadSequence -and
        [string]::Equals([string]$_.SourceGenerationId, $generationId, [StringComparison]::Ordinal) -and
        [int]$_.SourceBootstrapProtocol -eq $bootstrapProtocol
    })
    if ($matches.Count -ne 1) {
        throw "Retired instance is not an exact Package-declared transition."
    }

    $generationTargetPrefix = "AIWork/.runtime/codedb/host/generations/$generationId/"
    $generationManifestTarget = $generationTargetPrefix + "generation-manifest.json"
    $workerTarget = $generationTargetPrefix + $workerRelativePath
    if (-not $FailedPreparation -and ($null -eq $Manifest.RetiredTargetMap -or
        -not $Manifest.RetiredTargetMap.ContainsKey($generationManifestTarget) -or
        -not $Manifest.RetiredTargetMap.ContainsKey($workerTarget))) {
        throw "Package payload does not retain the declared previous generation identity."
    }

    $packageGenerationRoot = ConvertTo-AbsoluteChildPath `
        -Root $Manifest.Root `
        -RelativePath "Generations/$generationId" `
        -Label "Package previous generation"
    $packageGenerationManifestPath = Join-Path $packageGenerationRoot "generation-manifest.json"
    $packageWorkerPath = ConvertTo-AbsoluteChildPath `
        -Root $packageGenerationRoot `
        -RelativePath $workerRelativePath `
        -Label "Package previous generation worker"
    Assert-NoReparsePoint -Path $packageGenerationRoot -Root $Manifest.Root -Label "Package previous generation"
    Assert-NoReparsePoint -Path $packageGenerationManifestPath -Root $packageGenerationRoot -Label "Package previous generation manifest"
    Assert-NoReparsePoint -Path $packageWorkerPath -Root $packageGenerationRoot -Label "Package previous generation worker"
    if (-not (Test-Path -LiteralPath $packageGenerationManifestPath -PathType Leaf) -or
        -not (Test-Path -LiteralPath $packageWorkerPath -PathType Leaf)) {
        throw "Package-preserved previous generation identity is incomplete."
    }

    return [pscustomobject]@{
        Current = $false
        PackageVersion = $packageVersion
        PayloadVersion = $payloadVersion
        PayloadSequence = $payloadSequence
        GenerationId = $generationId
        BootstrapProtocol = $bootstrapProtocol
        GenerationManifestSha256 = Get-FileSha256 -Path $packageGenerationManifestPath
        WorkerSha256 = Get-FileSha256 -Path $packageWorkerPath
        StableWrapperSha256 = [string]$matches[0].SourceStableWrapperSha256
        RuntimeContractSha256 = $(if ($null -eq $matches[0].PSObject.Properties['SourceRuntimeContractSha256']) { $null } else { $matches[0].SourceRuntimeContractSha256 })
    }
}

function Test-InstanceGenerationIdIsPackageSupported {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$GenerationId
    )

    $matches = if ([string]::Equals($GenerationId, [string]$Manifest.GenerationId, [StringComparison]::Ordinal)) { 1 } else { 0 }
    foreach ($transition in @($Manifest.BootstrapTransitions)) {
        if ([string]::Equals($GenerationId, [string]$transition.SourceGenerationId, [StringComparison]::Ordinal)) {
            $matches++
        }
    }
    return $matches -eq 1
}

function Assert-InstanceGenerationClosure {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$InstanceManifest,
        [switch]$FailedPreparation
    )

    $packageIdentity = Get-InstanceGenerationPackageIdentity -Manifest $Manifest -InstanceManifest $InstanceManifest -FailedPreparation:$FailedPreparation
    $generationId = [string]$packageIdentity.GenerationId
    $generationRelativePath = ConvertTo-SafeRelativePath -Path (Get-RequiredJsonString -Object $InstanceManifest -Name "generation_relative_path" -Label "retired instance manifest") -Label "retired instance generation path"
    $expectedGenerationRelativePath = "AIWork/.runtime/codedb/host/generations/$generationId"
    if (-not [string]::Equals($generationRelativePath, $expectedGenerationRelativePath, [StringComparison]::Ordinal)) {
        throw "Retired instance generation path is not the reviewed immutable path."
    }
    $generationRoot = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath $generationRelativePath -Label "retired instance generation"
    Assert-NoReparsePoint -Path $generationRoot -Root $ProjectRoot -Label "retired instance generation"
    if (-not (Test-Path -LiteralPath $generationRoot -PathType Container)) {
        throw "Retired instance generation root is missing."
    }
    $generationManifestPath = Join-Path $generationRoot "generation-manifest.json"
    Assert-NoReparsePoint -Path $generationManifestPath -Root $generationRoot -Label "retired instance generation manifest"
    $expectedGenerationHash = [string]$packageIdentity.GenerationManifestSha256
    $recordedGenerationHash = (Get-RequiredJsonString -Object $InstanceManifest -Name "generation_manifest_sha256" -Label "retired instance manifest").ToLowerInvariant()
    if (-not [string]::Equals($recordedGenerationHash, $expectedGenerationHash, [StringComparison]::OrdinalIgnoreCase) -or
        -not [string]::Equals((Get-FileSha256 -Path $generationManifestPath), $expectedGenerationHash, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Retired instance generation manifest is not Package-owned."
    }

    $generationDocument = (Read-BoundedJsonDocument -Path $generationManifestPath -Label "retired instance generation manifest" -MaximumBytes (1024 * 1024)).Document
    $generationFiles = Get-RequiredJsonArray -Object $generationDocument -Name "files" -Label "retired instance generation manifest"
    if ((Get-RequiredJsonInt32 -Object $generationDocument -Name "schema_version" -Label "retired instance generation manifest") -ne 1 -or
        -not [string]::Equals((Get-RequiredJsonString -Object $generationDocument -Name "managed_by" -Label "retired instance generation manifest"), $script:ManagedBy, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $generationDocument -Name "generation_id" -Label "retired instance generation manifest"), $generationId, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $generationDocument -Name "package_version" -Label "retired instance generation manifest"), [string]$packageIdentity.PackageVersion, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $generationDocument -Name "payload_version" -Label "retired instance generation manifest"), [string]$packageIdentity.PayloadVersion, [StringComparison]::Ordinal) -or
        (Get-RequiredJsonInt32 -Object $generationDocument -Name "payload_sequence" -Label "retired instance generation manifest") -ne [int]$packageIdentity.PayloadSequence -or
        (Get-RequiredJsonInt32 -Object $generationDocument -Name "bootstrap_protocol" -Label "retired instance generation manifest") -ne [int]$packageIdentity.BootstrapProtocol -or
        $generationFiles.Count -eq 0) {
        throw "Retired instance generation manifest identity is invalid."
    }
    $seen = @{}
    foreach ($entry in $generationFiles) {
        $null = Assert-JsonObject -Value $entry -Label "retired instance generation file"
        $relativePath = ConvertTo-SafeRelativePath -Path (Get-RequiredJsonString -Object $entry -Name "path" -Label "retired instance generation file") -Label "retired instance generation file"
        $hash = (Get-RequiredJsonString -Object $entry -Name "sha256" -Label "retired instance generation file").ToLowerInvariant()
        if ($hash -notmatch '^[0-9a-f]{64}$' -or $seen.ContainsKey($relativePath)) {
            throw "Retired instance generation manifest contains a duplicate or invalid file."
        }
        $seen[$relativePath] = $true
        $filePath = ConvertTo-AbsoluteChildPath -Root $generationRoot -RelativePath $relativePath -Label "retired instance generation file"
        if ($FailedPreparation) {
            $packageGenerationRoot = ConvertTo-AbsoluteChildPath -Root $Manifest.Root -RelativePath ("Generations/" + $generationId) -Label 'failed preparation Package generation'
            $packageFile = ConvertTo-AbsoluteChildPath -Root $packageGenerationRoot -RelativePath $relativePath -Label 'failed preparation Package file'
            Assert-NoReparsePoint -Path $packageFile -Root $Manifest.Root -Label 'failed preparation Package file'
            if (-not (Test-Path -LiteralPath $packageFile -PathType Leaf) -or (Get-FileSha256 -Path $packageFile) -cne $hash) {
                throw 'Failed preparation Package generation closure is missing or drifted.'
            }
        }
        Assert-NoReparsePoint -Path $filePath -Root $generationRoot -Label "retired instance generation file"
        if (-not (Test-Path -LiteralPath $filePath -PathType Leaf) -or
            -not [string]::Equals((Get-FileSha256 -Path $filePath), $hash, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Retired instance generation file is missing or drifted: $relativePath"
        }
    }
    Assert-ImmutableGenerationFilesystemClosure -Root $generationRoot -ExpectedFiles (@("generation-manifest.json") + @($seen.Keys)) -Label "retired immutable generation"

    $workerRelativePath = $script:InstanceWorkerRelativePath
    $expectedWorkerHash = [string]$packageIdentity.WorkerSha256
    $recordedWorkerHash = (Get-RequiredJsonString -Object $InstanceManifest -Name "worker_sha256" -Label "retired instance manifest").ToLowerInvariant()
    $workerPath = ConvertTo-AbsoluteChildPath -Root $generationRoot -RelativePath $workerRelativePath -Label "retired instance worker"
    Assert-NoReparsePoint -Path $workerPath -Root $generationRoot -Label "retired instance worker"
    if (-not [string]::Equals($recordedWorkerHash, $expectedWorkerHash, [StringComparison]::OrdinalIgnoreCase) -or
        -not (Test-Path -LiteralPath $workerPath -PathType Leaf) -or
        -not [string]::Equals((Get-FileSha256 -Path $workerPath), $expectedWorkerHash, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Retired instance worker is not Package-owned."
    }
    return [pscustomobject]@{
        GenerationRoot = $generationRoot
        GenerationId = $generationId
        WorkerPath = $workerPath
        StableWrapperSha256 = [string]$packageIdentity.StableWrapperSha256
        Disposition = if ($packageIdentity.Current) { "CURRENT" } else { "TRUSTED_PREVIOUS" }
    }
}

function Get-ValidatedRetiredInstance {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$InstanceRoot,
        [switch]$AllowProvisioning,
        [switch]$FailedPreparation
    )

    Assert-NoReparsePoint -Path $InstanceRoot -Root $ProjectRoot -Label "retired instance"
    if (-not (Test-Path -LiteralPath $InstanceRoot -PathType Container)) {
        throw "Retired instance root is not a directory."
    }
    $instanceId = Split-Path -Leaf $InstanceRoot
    if ($instanceId -cnotmatch '^[0-9a-f]{32}$') {
        throw "Retired instance directory name is not an instance identity."
    }
    $allowedDirectories = @{}
    foreach ($name in $script:InstanceAllowedDirectories) { $allowedDirectories[$name] = $true }
    foreach ($item in @(Get-ChildItem -LiteralPath $InstanceRoot -Force -ErrorAction Stop)) {
        Assert-NoReparsePoint -Path $item.FullName -Root $InstanceRoot -Label "retired instance entry"
        if ($item.PSIsContainer) {
            if (-not $allowedDirectories.ContainsKey($item.Name)) { throw "Retired instance contains an unexpected top-level directory: $($item.Name)" }
        } elseif ($item.Name -ne "instance.json" -and $item.Name -ne $script:InstanceRetiringFileName) {
            throw "Retired instance contains an unexpected top-level file: $($item.Name)"
        }
    }
    foreach ($name in $script:InstanceAllowedDirectories) {
        $directoryPath = Join-Path $InstanceRoot $name
        if ($script:InstanceOptionalDirectories -contains $name -and -not (Test-Path -LiteralPath $directoryPath)) {
            # A released instance lease removes its empty lease directory. Its
            # absence is equivalent to an empty, validated lease root.
            continue
        }
        if (-not (Test-Path -LiteralPath $directoryPath -PathType Container)) {
            throw "Retired instance is missing its owned directory: $name"
        }
    }
    foreach ($item in @(Get-ChildItem -LiteralPath $InstanceRoot -Force -Recurse -ErrorAction Stop)) {
        Assert-NoReparsePoint -Path $item.FullName -Root $InstanceRoot -Label "retired instance closure"
    }

    $manifestPath = Join-Path $InstanceRoot "instance.json"
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw "Retired instance manifest is missing." }
    $document = (Read-BoundedJsonDocument -Path $manifestPath -Label "retired instance manifest" -MaximumBytes (128 * 1024)).Document
    Assert-InstanceManifestOrigin -Document $document
    $state = Get-RequiredJsonString -Object $document -Name "state" -Label "retired instance manifest"
    $expectedStates = @("READY", "RETIRED")
    if ($AllowProvisioning) { $expectedStates += "PROVISIONING" }
    if ($state -cnotin $expectedStates -or
        (Get-RequiredJsonInt32 -Object $document -Name "schema_version" -Label "retired instance manifest") -ne $script:InstanceSchemaVersion -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "managed_by" -Label "retired instance manifest"), $script:ManagedBy, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "project_identity" -Label "retired instance manifest"), (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "instance_id" -Label "retired instance manifest"), $instanceId, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "instance_relative_path" -Label "retired instance manifest"), "$($script:InstancesRelativePath)/$instanceId", [StringComparison]::Ordinal)) {
        throw "Retired instance manifest identity or state is invalid."
    }
    $retiringPath = Join-Path $InstanceRoot $script:InstanceRetiringFileName
    if (Test-Path -LiteralPath $retiringPath) {
        $retiring = (Read-BoundedJsonDocument -Path $retiringPath -Label "retired instance marker" -MaximumBytes (32 * 1024)).Document
        if ((Get-RequiredJsonInt32 -Object $retiring -Name "schema_version" -Label "retired instance marker") -ne 1 -or
            -not [string]::Equals((Get-RequiredJsonString -Object $retiring -Name "managed_by" -Label "retired instance marker"), $script:ManagedBy, [StringComparison]::Ordinal) -or
            -not [string]::Equals((Get-RequiredJsonString -Object $retiring -Name "instance_id" -Label "retired instance marker"), $instanceId, [StringComparison]::Ordinal)) {
            throw "Retired instance marker identity is invalid."
        }
    }
    $generation = Assert-InstanceGenerationClosure -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceManifest $document -FailedPreparation:$FailedPreparation
    return [pscustomobject]@{
        InstanceId = $instanceId
        InstanceRoot = $InstanceRoot
        ManifestPath = $manifestPath
        Manifest = $document
        Generation = $generation
        LeaseRoot = Join-Path $InstanceRoot $script:InstanceLeaseDirectoryName
        EditorLeaseRoot = Join-Path $InstanceRoot "watch\lifecycle\editor-leases"
        CoordinatorStatePath = Join-Path $InstanceRoot "watch\coordinator\coordinator-state.json"
    }
}

function Get-InstanceLeaseEvidence {
    param(
        [Parameter(Mandatory = $true)]$Evidence,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    $live = New-Object System.Collections.Generic.List[object]
    $stale = New-Object System.Collections.Generic.List[object]
    $invalid = New-Object System.Collections.Generic.List[string]
    if (-not (Test-Path -LiteralPath $Evidence.LeaseRoot)) {
        return [pscustomobject]@{ Live = $live.ToArray(); Stale = $stale.ToArray(); Invalid = $invalid.ToArray() }
    }
    if (-not (Test-Path -LiteralPath $Evidence.LeaseRoot -PathType Container)) {
        $invalid.Add($Evidence.LeaseRoot)
        return [pscustomobject]@{ Live = $live.ToArray(); Stale = $stale.ToArray(); Invalid = $invalid.ToArray() }
    }
    Assert-NoReparsePoint -Path $Evidence.LeaseRoot -Root $Evidence.InstanceRoot -Label "instance lease root"
    $now = [DateTimeOffset]::UtcNow
    foreach ($item in @(Get-ChildItem -LiteralPath $Evidence.LeaseRoot -Force -ErrorAction Stop)) {
        try {
            Assert-NoReparsePoint -Path $item.FullName -Root $Evidence.LeaseRoot -Label "instance lease"
            $match = [regex]::Match($item.Name, '^mcp-([0-9]+)-([0-9a-f]{32})\.json$')
            if ($item.PSIsContainer -or -not $match.Success) { throw "invalid instance lease name" }
            $lease = (Read-BoundedJsonDocument -Path $item.FullName -Label "instance lease" -MaximumBytes (64 * 1024)).Document
            $leaseId = Get-RequiredJsonString -Object $lease -Name "lease_id" -Label "instance lease"
            $createdText = Get-RequiredJsonString -Object $lease -Name "created_at_utc" -Label "instance lease"
            $heartbeatText = Get-RequiredJsonString -Object $lease -Name "heartbeat_at_utc" -Label "instance lease"
            [DateTimeOffset]$created = [DateTimeOffset]::MinValue
            [DateTimeOffset]$heartbeat = [DateTimeOffset]::MinValue
            $valid = (Get-RequiredJsonInt32 -Object $lease -Name "schema_version" -Label "instance lease") -eq 1 -and
                (Get-RequiredJsonInt32 -Object $lease -Name "instance_lease_version" -Label "instance lease") -eq 1 -and
                [string]::Equals((Get-RequiredJsonString -Object $lease -Name "managed_by" -Label "instance lease"), $script:ManagedBy, [StringComparison]::Ordinal) -and
                [string]::Equals((Get-RequiredJsonString -Object $lease -Name "owner" -Label "instance lease"), "mcp", [StringComparison]::Ordinal) -and
                [string]::Equals((Get-RequiredJsonString -Object $lease -Name "instance_id" -Label "instance lease"), $Evidence.InstanceId, [StringComparison]::Ordinal) -and
                [string]::Equals((Get-RequiredJsonString -Object $lease -Name "generation_id" -Label "instance lease"), [string]$Evidence.Generation.GenerationId, [StringComparison]::Ordinal) -and
                [string]::Equals($leaseId, [System.IO.Path]::GetFileNameWithoutExtension($item.Name), [StringComparison]::Ordinal) -and
                (Get-RequiredJsonInt32 -Object $lease -Name "pid" -Label "instance lease") -eq [int]$match.Groups[1].Value -and
                (Get-RequiredJsonString -Object $lease -Name "process_start_identity" -Label "instance lease") -match '^[0-9]{1,20}$' -and
                [string]::Equals([System.IO.Path]::GetFullPath((Get-RequiredJsonString -Object $lease -Name "project_root" -Label "instance lease")), [System.IO.Path]::GetFullPath($ProjectRoot), [StringComparison]::OrdinalIgnoreCase) -and
                [string]::Equals((Get-RequiredJsonString -Object $lease -Name "project_identity" -Label "instance lease"), (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal) -and
                [DateTimeOffset]::TryParse($createdText, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$created) -and
                [DateTimeOffset]::TryParse($heartbeatText, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$heartbeat) -and
                $created -le $heartbeat -and
                $heartbeat -le $now.AddMinutes(5)
            if (-not $valid) { throw "invalid instance lease evidence" }
            $leasePid = Get-RequiredJsonInt32 -Object $lease -Name "pid" -Label "instance lease"
            $identity = Get-MaterializerProcessIdentity -ProcessId $leasePid
            $identityMatches = Test-MaterializerGenerationProcessIdentity -ProcessIdentity $identity -LeaseIdentity (Get-RequiredJsonString -Object $lease -Name "process_start_identity" -Label "instance lease")
            if ($identity.Alive -and ($null -eq $identityMatches -or $identityMatches)) {
                $live.Add([pscustomobject]@{ Path = $item.FullName; ProcessId = $leasePid })
            } else {
                $stale.Add([pscustomobject]@{ Path = $item.FullName; ProcessId = $leasePid })
            }
        } catch {
            $invalid.Add($item.FullName)
        }
    }
    return [pscustomobject]@{ Live = $live.ToArray(); Stale = $stale.ToArray(); Invalid = $invalid.ToArray() }
}

function Get-InstanceEditorLeaseEvidence {
    param(
        [Parameter(Mandatory = $true)]$Evidence,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    $live = New-Object System.Collections.Generic.List[object]
    $stale = New-Object System.Collections.Generic.List[object]
    $invalid = New-Object System.Collections.Generic.List[string]
    if (-not (Test-Path -LiteralPath $Evidence.EditorLeaseRoot)) {
        return [pscustomobject]@{ Live = $live.ToArray(); Stale = $stale.ToArray(); Invalid = $invalid.ToArray() }
    }
    if (-not (Test-Path -LiteralPath $Evidence.EditorLeaseRoot -PathType Container)) {
        $invalid.Add($Evidence.EditorLeaseRoot)
        return [pscustomobject]@{ Live = $live.ToArray(); Stale = $stale.ToArray(); Invalid = $invalid.ToArray() }
    }
    Assert-NoReparsePoint -Path $Evidence.EditorLeaseRoot -Root $Evidence.InstanceRoot -Label "instance Editor lease root"
    foreach ($item in @(Get-ChildItem -LiteralPath $Evidence.EditorLeaseRoot -Force -ErrorAction Stop)) {
        try {
            Assert-NoReparsePoint -Path $item.FullName -Root $Evidence.EditorLeaseRoot -Label "instance Editor lease"
            if ($item.PSIsContainer -or $item.Name -notmatch '^[A-Za-z0-9._-]{1,128}\.json$') { throw "invalid editor lease name" }
            $lease = (Read-BoundedJsonDocument -Path $item.FullName -Label "instance Editor lease" -MaximumBytes (64 * 1024)).Document
            $sessionId = Get-RequiredJsonString -Object $lease -Name "session_id" -Label "instance Editor lease"
            if ("$sessionId.json" -cne $item.Name -or
                (Get-RequiredJsonInt32 -Object $lease -Name "schema_version" -Label "instance Editor lease") -ne 1 -or
                -not [string]::Equals((Get-RequiredJsonString -Object $lease -Name "managed_by" -Label "instance Editor lease"), $script:ManagedBy, [StringComparison]::Ordinal) -or
                (Get-RequiredJsonInt32 -Object $lease -Name "editor_pid" -Label "instance Editor lease") -le 0 -or
                (Get-RequiredJsonString -Object $lease -Name "process_start_ticks" -Label "instance Editor lease") -notmatch '^[0-9]+$' -or
                -not [string]::Equals([System.IO.Path]::GetFullPath((Get-RequiredJsonString -Object $lease -Name "project_root" -Label "instance Editor lease")), [System.IO.Path]::GetFullPath($ProjectRoot), [StringComparison]::OrdinalIgnoreCase) -or
                -not [string]::Equals((Get-RequiredJsonString -Object $lease -Name "project_identity" -Label "instance Editor lease"), (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal)) {
                throw "invalid editor lease evidence"
            }
            $editorLeasePid = Get-RequiredJsonInt32 -Object $lease -Name "editor_pid" -Label "instance Editor lease"
            $identity = Get-MaterializerProcessIdentity -ProcessId $editorLeasePid
            if ($identity.Alive -and ($null -eq $identity.StartTicks -or [string]::Equals($identity.StartTicks, (Get-RequiredJsonString -Object $lease -Name "process_start_ticks" -Label "instance Editor lease"), [StringComparison]::Ordinal))) {
                $live.Add([pscustomobject]@{ Path = $item.FullName; ProcessId = $editorLeasePid })
            } else {
                $stale.Add([pscustomobject]@{ Path = $item.FullName; ProcessId = $editorLeasePid })
            }
        } catch {
            $invalid.Add($item.FullName)
        }
    }
    return [pscustomobject]@{ Live = $live.ToArray(); Stale = $stale.ToArray(); Invalid = $invalid.ToArray() }
}

function Get-InstanceCoordinatorEvidence {
    param(
        [Parameter(Mandatory = $true)]$Evidence,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    if (-not (Test-Path -LiteralPath $Evidence.CoordinatorStatePath)) {
        return [pscustomobject]@{ State = "ABSENT"; Path = $Evidence.CoordinatorStatePath }
    }
    try {
        Assert-NoReparsePoint -Path $Evidence.CoordinatorStatePath -Root $Evidence.InstanceRoot -Label "instance coordinator state"
        $state = (Read-BoundedJsonDocument -Path $Evidence.CoordinatorStatePath -Label "instance coordinator state" -MaximumBytes (512 * 1024)).Document
        $runtimePath = [System.IO.Path]::GetFullPath((Get-RequiredJsonString -Object $state -Name "runtime" -Label "instance coordinator state"))
        $expectedRuntime = [System.IO.Path]::GetFullPath((Join-Path $Evidence.InstanceRoot "watch\coordinator"))
        $startedText = Get-RequiredJsonString -Object $state -Name "started_at_utc" -Label "instance coordinator state"
        [DateTimeOffset]$started = [DateTimeOffset]::MinValue
        if ((Get-RequiredJsonInt32 -Object $state -Name "schema_version" -Label "instance coordinator state") -ne 2 -or
            -not [string]::Equals((Get-RequiredJsonString -Object $state -Name "generation_id" -Label "instance coordinator state"), [string]$Evidence.Generation.GenerationId, [StringComparison]::Ordinal) -or
            -not [string]::Equals([System.IO.Path]::GetFullPath((Get-RequiredJsonString -Object $state -Name "root" -Label "instance coordinator state")), [System.IO.Path]::GetFullPath($ProjectRoot), [StringComparison]::OrdinalIgnoreCase) -or
            -not [string]::Equals($runtimePath, $expectedRuntime, [StringComparison]::OrdinalIgnoreCase) -or
            (Get-RequiredJsonInt32 -Object $state -Name "coordinator_pid" -Label "instance coordinator state") -le 0 -or
            [string]::IsNullOrWhiteSpace((Get-RequiredJsonString -Object $state -Name "lifecycle_id" -Label "instance coordinator state")) -or
            -not [DateTimeOffset]::TryParse($startedText, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$started)) {
            throw "invalid coordinator state identity"
        }
        $coordinatorPid = Get-RequiredJsonInt32 -Object $state -Name "coordinator_pid" -Label "instance coordinator state"
        $pids = New-Object System.Collections.Generic.List[int]
        $pids.Add($coordinatorPid)
        foreach ($field in @("provider_pid", "adapter_worker_pid", "adapter_build_pid")) {
            $property = $state.PSObject.Properties[$field]
            if ($null -ne $property -and $null -ne $property.Value) {
                $value = Get-RequiredJsonInt32 -Object $state -Name $field -Label "instance coordinator state"
                if ($value -gt 0) { $pids.Add($value) }
            }
        }
        foreach ($observedPid in @($pids | Select-Object -Unique)) {
            $identity = Get-MaterializerProcessIdentity -ProcessId $observedPid
            if (-not $identity.Alive) { continue }
            if ($observedPid -ne $coordinatorPid) {
                return [pscustomobject]@{ State = "LIVE"; Path = $Evidence.CoordinatorStatePath; ProcessId = $observedPid; Document = $state }
            }
            if ($null -eq $identity.StartUnixMilliseconds -or [int64]$identity.StartUnixMilliseconds -le $started.ToUnixTimeMilliseconds() + 2000) {
                return [pscustomobject]@{ State = "LIVE"; Path = $Evidence.CoordinatorStatePath; ProcessId = $observedPid; Document = $state }
            }
        }
        return [pscustomobject]@{ State = "STALE"; Path = $Evidence.CoordinatorStatePath; Document = $state }
    } catch {
        return [pscustomobject]@{ State = "INVALID"; Path = $Evidence.CoordinatorStatePath; Error = $_.Exception.Message }
    }
}

function Test-InstanceCoordinatorOperational {
    param(
        [Parameter(Mandatory = $true)]$Evidence,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    if ($PocFixture) { return $true }
    $coordinator = Get-InstanceCoordinatorEvidence -Evidence $Evidence -ProjectRoot $ProjectRoot
    if ($coordinator.State -ne "LIVE" -or $null -eq $coordinator.Document) { return $false }
    try {
        $adapterState = Get-RequiredJsonString -Object $coordinator.Document -Name "adapter_state" -Label "instance coordinator state"
        return [string]::Equals((Get-RequiredJsonString -Object $coordinator.Document -Name "provider_state" -Label "instance coordinator state"), "ready", [StringComparison]::Ordinal) -and
            [string]::Equals((Get-RequiredJsonString -Object $coordinator.Document -Name "desired_state" -Label "instance coordinator state"), "enabled", [StringComparison]::Ordinal) -and
            [string]::Equals((Get-RequiredJsonString -Object $coordinator.Document -Name "editor_demand" -Label "instance coordinator state"), "online", [StringComparison]::Ordinal) -and
            [string]::Equals((Get-RequiredJsonString -Object $coordinator.Document -Name "adapter_worker_state" -Label "instance coordinator state"), "ready", [StringComparison]::Ordinal) -and
            @("watching", "pending", "building") -ccontains $adapterState
    } catch {
        return $false
    }
}

function Get-ValidatedInstanceRetirementControls {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Manifest
    )

    $root = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceRetiredRelativePath -Label "retired instance control root"
    if (-not (Test-Path -LiteralPath $root)) { return @() }
    if (-not (Test-Path -LiteralPath $root -PathType Container)) { throw "Retired instance control root is not a directory." }
    $controls = New-Object System.Collections.Generic.List[object]
    foreach ($item in @(Get-ChildItem -LiteralPath $root -Force -ErrorAction Stop)) {
        Assert-NoReparsePoint -Path $item.FullName -Root $root -Label "retired instance control"
        $match = [regex]::Match($item.Name, '^([0-9a-f]{32})\.json$')
        if ($item.PSIsContainer -or -not $match.Success) { throw "Retired instance control entry is invalid: $($item.Name)" }
        $document = (Read-BoundedJsonDocument -Path $item.FullName -Label "retired instance control" -MaximumBytes (32 * 1024)).Document
        $instanceId = Get-RequiredJsonString -Object $document -Name "instance_id" -Label "retired instance control"
        $manifestSha256 = Get-RequiredJsonString -Object $document -Name "instance_manifest_sha256" -Label "retired instance control"
        $createdText = Get-RequiredJsonString -Object $document -Name "created_at_utc" -Label "retired instance control"
        [DateTimeOffset]$created = [DateTimeOffset]::MinValue
        $controlGenerationId = Get-RequiredJsonString -Object $document -Name "generation_id" -Label "retired instance control"
        if ((Get-RequiredJsonInt32 -Object $document -Name "schema_version" -Label "retired instance control") -ne 1 -or
            -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "managed_by" -Label "retired instance control"), $script:ManagedBy, [StringComparison]::Ordinal) -or
            -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "project_identity" -Label "retired instance control"), (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal) -or
            -not [string]::Equals($instanceId, $match.Groups[1].Value, [StringComparison]::Ordinal) -or
            -not (Test-InstanceGenerationIdIsPackageSupported -Manifest $Manifest -GenerationId $controlGenerationId) -or
            $manifestSha256 -cnotmatch '^[0-9a-f]{64}$' -or
            -not [DateTimeOffset]::TryParse($createdText, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$created)) {
            throw "Retired instance control identity is invalid."
        }
        $controls.Add([pscustomobject]@{
            Path = $item.FullName
            InstanceId = $instanceId
            ManifestSha256 = $manifestSha256
        })
    }
    return $controls.ToArray()
}

function Remove-ValidatedRetiredInstance {
    param(
        [Parameter(Mandatory = $true)]$Evidence,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Manifest,
        [switch]$AllowProvisioning
    )

    try {
        $retiredControlPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$($script:InstanceRetiredRelativePath)/$($Evidence.InstanceId).json" -Label "retired instance control marker"
        $manifestSha256 = Get-FileSha256 -Path $Evidence.ManifestPath
        if (-not (Test-Path -LiteralPath $retiredControlPath)) {
            $controlMarker = [ordered]@{
                schema_version = 1
                managed_by = $script:ManagedBy
                project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
                instance_id = $Evidence.InstanceId
                generation_id = $Evidence.Generation.GenerationId
                instance_manifest_sha256 = $manifestSha256
                created_at_utc = [DateTime]::UtcNow.ToString("o")
            }
            Publish-InstanceAtomicText -Path $retiredControlPath -Content (ConvertTo-InstanceJsonText -Value $controlMarker) -StageRoot (Join-Path $Evidence.InstanceRoot "tmp")
        } else {
            $existingControl = @(Get-ValidatedInstanceRetirementControls -ProjectRoot $ProjectRoot -Manifest $Manifest | Where-Object {
                [string]::Equals($_.InstanceId, $Evidence.InstanceId, [StringComparison]::Ordinal)
            })
            if ($existingControl.Count -ne 1 -or
                -not [string]::Equals([string]$existingControl[0].ManifestSha256, $manifestSha256, [StringComparison]::OrdinalIgnoreCase)) {
                throw "Retired instance control does not match the validated instance manifest."
            }
        }
        $retiringPath = Join-Path $Evidence.InstanceRoot $script:InstanceRetiringFileName
        if (-not (Test-Path -LiteralPath $retiringPath)) {
            $marker = [ordered]@{
                schema_version = 1
                managed_by = $script:ManagedBy
                project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
                instance_id = $Evidence.InstanceId
                created_at_utc = [DateTime]::UtcNow.ToString("o")
            }
            Publish-InstanceAtomicText -Path $retiringPath -Content (ConvertTo-InstanceJsonText -Value $marker) -StageRoot (Join-Path $Evidence.InstanceRoot "tmp")
        }
        $rechecked = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $Evidence.InstanceRoot -AllowProvisioning:$AllowProvisioning
        $leases = Get-InstanceLeaseEvidence -Evidence $rechecked -ProjectRoot $ProjectRoot
        $editorLeases = Get-InstanceEditorLeaseEvidence -Evidence $rechecked -ProjectRoot $ProjectRoot
        $coordinator = Get-InstanceCoordinatorEvidence -Evidence $rechecked -ProjectRoot $ProjectRoot
        if ($leases.Invalid.Count -gt 0 -or
            $editorLeases.Invalid.Count -gt 0 -or
            $coordinator.State -eq "INVALID" -or
            $leases.Live.Count -gt 0 -or
            $editorLeases.Live.Count -gt 0 -or
            $coordinator.State -eq "LIVE") {
            return $false
        }
        foreach ($stale in @($leases.Stale + $editorLeases.Stale)) {
            Remove-Item -LiteralPath $stale.Path -Force -ErrorAction Stop
        }
        $finalControl = @(Get-ValidatedInstanceRetirementControls -ProjectRoot $ProjectRoot -Manifest $Manifest | Where-Object {
            [string]::Equals($_.InstanceId, $Evidence.InstanceId, [StringComparison]::Ordinal)
        })
        if ($finalControl.Count -ne 1 -or
            -not [string]::Equals([string]$finalControl[0].ManifestSha256, $manifestSha256, [StringComparison]::OrdinalIgnoreCase) -or
            -not [string]::Equals([System.IO.Path]::GetFullPath([string]$finalControl[0].Path), [System.IO.Path]::GetFullPath($retiredControlPath), [StringComparison]::OrdinalIgnoreCase)) {
            throw "Retired instance control changed before the validated instance could be removed."
        }
        Remove-Item -LiteralPath $rechecked.InstanceRoot -Recurse -Force -ErrorAction Stop
        Add-MaterializerMutationScope -Scope "instance_cleanup"
        Remove-Item -LiteralPath $finalControl[0].Path -Force -ErrorAction Stop
        return $true
    } catch {
        Write-Warning "Retired instance cleanup remains pending: $($_.Exception.Message)"
        return $false
    }
}

function Get-IntentBoundRetiredInstanceEvidence {
    param(
        [Parameter(Mandatory = $true)]$ContractState,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Manifest
    )

    if ($ContractState.Operation.Phase -ne "COMMITTED" -or $null -eq $ContractState.RetirementIntent) {
        throw "Versioned retirement requires one committed activation intent."
    }
    $current = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot
    $currentEvidence = New-InstanceActivationSelectionEvidence -Instance $current -Context $ContractState.Context
    if (-not (Test-InstanceActivationEvidenceEqual -Left $currentEvidence -Right $ContractState.RetirementIntent.SelectedInstance)) {
        throw "Committed retirement intent does not match current selection."
    }
    $retiredIdentity = $ContractState.RetirementIntent.RetiredInstance
    $retiredRelativePath = "$($script:InstancesRelativePath)/$($retiredIdentity.instance_id)"
    $retiredRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $retiredRelativePath -Label "intent-bound retired instance"
    if (-not (Test-Path -LiteralPath $retiredRoot)) {
        return [pscustomobject]@{ Current = $current; Retired = $null; RetiredRoot = $retiredRoot }
    }
    $retired = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $retiredRoot
    if (-not [string]::Equals([string]$retired.InstanceId, [string]$retiredIdentity.instance_id, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-FileSha256 -Path $retired.ManifestPath), [string]$retiredIdentity.instance_manifest_sha256, [StringComparison]::Ordinal) -or
        -not [string]::Equals([string]$retired.Generation.GenerationId, [string]$retiredIdentity.generation_id, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $retired.Manifest -Name "generation_manifest_sha256" -Label "intent-bound retired instance manifest"), [string]$retiredIdentity.generation_manifest_sha256, [StringComparison]::Ordinal) -or
        -not [string]::Equals([string]$retired.Generation.Disposition, [string]$retiredIdentity.generation_disposition, [StringComparison]::Ordinal)) {
        throw "Intent-bound retired instance closure does not match the immutable retirement identity."
    }
    return [pscustomobject]@{ Current = $current; Retired = $retired; RetiredRoot = $retiredRoot }
}

function Get-InstanceRetirementHolderEvidence {
    param(
        [Parameter(Mandatory = $true)]$Evidence,
        [Parameter(Mandatory = $true)][string]$ProjectRoot
    )

    $leases = Get-InstanceLeaseEvidence -Evidence $Evidence -ProjectRoot $ProjectRoot
    $editorLeases = Get-InstanceEditorLeaseEvidence -Evidence $Evidence -ProjectRoot $ProjectRoot
    $coordinator = Get-InstanceCoordinatorEvidence -Evidence $Evidence -ProjectRoot $ProjectRoot
    return [pscustomobject]@{
        Clear = $leases.Invalid.Count -eq 0 -and
            $editorLeases.Invalid.Count -eq 0 -and
            $coordinator.State -ne "INVALID" -and
            $leases.Live.Count -eq 0 -and
            $editorLeases.Live.Count -eq 0 -and
            $coordinator.State -ne "LIVE"
        Stale = @($leases.Stale + $editorLeases.Stale)
    }
}

function Publish-IntentBoundRetirementFence {
    param(
        [Parameter(Mandatory = $true)]$Evidence,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Manifest
    )

    $retiredControlPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$($script:InstanceRetiredRelativePath)/$($Evidence.InstanceId).json" -Label "intent-bound retired instance control"
    $manifestSha256 = Get-FileSha256 -Path $Evidence.ManifestPath
    if (-not (Test-Path -LiteralPath $retiredControlPath)) {
        $controlMarker = [ordered]@{
            schema_version = 1
            managed_by = $script:ManagedBy
            project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
            instance_id = $Evidence.InstanceId
            generation_id = $Evidence.Generation.GenerationId
            instance_manifest_sha256 = $manifestSha256
            created_at_utc = [DateTime]::UtcNow.ToString("o")
        }
        Publish-InstanceAtomicText -Path $retiredControlPath -Content (ConvertTo-InstanceJsonText -Value $controlMarker) -StageRoot (Join-Path $Evidence.InstanceRoot "tmp")
    } else {
        $controls = @(Get-ValidatedInstanceRetirementControls -ProjectRoot $ProjectRoot -Manifest $Manifest | Where-Object {
            [string]::Equals($_.InstanceId, $Evidence.InstanceId, [StringComparison]::Ordinal)
        })
        if ($controls.Count -ne 1 -or
            -not [string]::Equals([string]$controls[0].ManifestSha256, $manifestSha256, [StringComparison]::Ordinal)) {
            throw "Intent-bound retirement control conflicts with the retired instance."
        }
    }
    $retiringPath = Join-Path $Evidence.InstanceRoot $script:InstanceRetiringFileName
    if (-not (Test-Path -LiteralPath $retiringPath)) {
        $marker = [ordered]@{
            schema_version = 1
            managed_by = $script:ManagedBy
            project_identity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
            instance_id = $Evidence.InstanceId
            created_at_utc = [DateTime]::UtcNow.ToString("o")
        }
        Publish-InstanceAtomicText -Path $retiringPath -Content (ConvertTo-InstanceJsonText -Value $marker) -StageRoot (Join-Path $Evidence.InstanceRoot "tmp")
    }
}

function Remove-IntentBoundRetiredInstance {
    param(
        [Parameter(Mandatory = $true)]$ContractState,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Manifest
    )

    $bound = Get-IntentBoundRetiredInstanceEvidence -ContractState $ContractState -ProjectRoot $ProjectRoot -Manifest $Manifest
    if ($null -eq $bound.Retired) { return $true }
    $holders = Get-InstanceRetirementHolderEvidence -Evidence $bound.Retired -ProjectRoot $ProjectRoot
    if (-not $holders.Clear) { return $false }

    Publish-IntentBoundRetirementFence -Evidence $bound.Retired -ProjectRoot $ProjectRoot -Manifest $Manifest
    $recheckedState = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot
    if ($null -eq $recheckedState -or
        -not [string]::Equals([string]$recheckedState.RetirementIntent.Sha256, [string]$ContractState.RetirementIntent.Sha256, [StringComparison]::Ordinal)) {
        throw "Retirement authority changed after the mechanical fence was published."
    }
    $rechecked = Get-IntentBoundRetiredInstanceEvidence -ContractState $recheckedState -ProjectRoot $ProjectRoot -Manifest $Manifest
    $holders = Get-InstanceRetirementHolderEvidence -Evidence $rechecked.Retired -ProjectRoot $ProjectRoot
    if (-not $holders.Clear) { return $false }
    foreach ($stale in @($holders.Stale)) {
        Remove-Item -LiteralPath $stale.Path -Force -ErrorAction Stop
    }

    $finalState = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot
    if ($null -eq $finalState -or
        -not [string]::Equals([string]$finalState.RetirementIntent.Sha256, [string]$ContractState.RetirementIntent.Sha256, [StringComparison]::Ordinal)) {
        throw "Retirement authority changed immediately before deletion."
    }
    $final = Get-IntentBoundRetiredInstanceEvidence -ContractState $finalState -ProjectRoot $ProjectRoot -Manifest $Manifest
    $finalHolders = Get-InstanceRetirementHolderEvidence -Evidence $final.Retired -ProjectRoot $ProjectRoot
    if (-not $finalHolders.Clear -or $finalHolders.Stale.Count -ne 0) { return $false }
    Remove-Item -LiteralPath $final.Retired.InstanceRoot -Recurse -Force -ErrorAction Stop
    $controlPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$($script:InstanceRetiredRelativePath)/$($final.Retired.InstanceId).json" -Label "intent-bound retired instance control"
    Remove-Item -LiteralPath $controlPath -Force -ErrorAction SilentlyContinue
    Add-MaterializerMutationScope -Scope "instance_cleanup"
    return $true
}

function Get-VersionedInstanceRetirementCleanupState {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Manifest,
        [switch]$PerformCleanup
    )

    try {
        $contractState = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot
        $controls = @(Get-ValidatedInstanceRetirementControls -ProjectRoot $ProjectRoot -Manifest $Manifest)
        if ($null -eq $contractState -or $contractState.Operation.Phase -ne "COMMITTED") { return "PENDING" }
        if ($null -eq $contractState.RetirementIntent) {
            return $(if ($controls.Count -eq 0) { "COMPLETE" } else { "PENDING" })
        }
        $retiredId = [string]$contractState.RetirementIntent.RetiredInstance.instance_id
        if (@($controls | Where-Object { -not [string]::Equals($_.InstanceId, $retiredId, [StringComparison]::Ordinal) }).Count -gt 0) {
            return "PENDING"
        }
        $bound = Get-IntentBoundRetiredInstanceEvidence -ContractState $contractState -ProjectRoot $ProjectRoot -Manifest $Manifest
        if ($null -eq $bound.Retired) {
            foreach ($control in @($controls | Where-Object { [string]::Equals($_.InstanceId, $retiredId, [StringComparison]::Ordinal) })) {
                if (-not [string]::Equals([string]$control.ManifestSha256, [string]$contractState.RetirementIntent.RetiredInstance.instance_manifest_sha256, [StringComparison]::Ordinal)) {
                    return "PENDING"
                }
                if ($PerformCleanup) { Remove-Item -LiteralPath $control.Path -Force -ErrorAction Stop }
            }
            return "COMPLETE"
        }
        if (-not $PerformCleanup) { return "PENDING" }
        return $(if (Remove-IntentBoundRetiredInstance -ContractState $contractState -ProjectRoot $ProjectRoot -Manifest $Manifest) { "COMPLETE" } else { "PENDING" })
    } catch {
        Write-Warning "Versioned instance retirement remains pending: $($_.Exception.Message)"
        return "PENDING"
    }
}

function Get-InstanceCleanupState {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Manifest,
        [AllowNull()]$CurrentInstance,
        [switch]$PerformCleanup
    )

    $pending = $false
    try {
        $retainedRemovalInstances = @{}
        foreach ($intent in @(Get-InstanceRemovalIntents -Manifest $Manifest -ProjectRoot $ProjectRoot)) {
            $retainedRemovalInstances[$intent.InstanceId] = $true
        }
        $instancesRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstancesRelativePath -Label "instance root"
        if (-not (Test-Path -LiteralPath $instancesRoot)) { return "COMPLETE" }
        if (-not (Test-Path -LiteralPath $instancesRoot -PathType Container)) { return "PENDING" }
        foreach ($item in @(Get-ChildItem -LiteralPath $instancesRoot -Force -ErrorAction Stop)) {
            Assert-NoReparsePoint -Path $item.FullName -Root $instancesRoot -Label "instance root entry"
            if (-not $item.PSIsContainer) {
                $pending = $true
                continue
            }
            if ($null -ne $CurrentInstance -and [string]::Equals($item.Name, $CurrentInstance.InstanceId, [StringComparison]::OrdinalIgnoreCase)) {
                continue
            }
            if ($retainedRemovalInstances.ContainsKey($item.Name)) {
                $pending = $true
                continue
            }
            try {
                $evidence = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $item.FullName
                $leases = Get-InstanceLeaseEvidence -Evidence $evidence -ProjectRoot $ProjectRoot
                $editorLeases = Get-InstanceEditorLeaseEvidence -Evidence $evidence -ProjectRoot $ProjectRoot
                $coordinator = Get-InstanceCoordinatorEvidence -Evidence $evidence -ProjectRoot $ProjectRoot
                if ($leases.Invalid.Count -gt 0 -or
                    $editorLeases.Invalid.Count -gt 0 -or
                    $coordinator.State -eq "INVALID" -or
                    $leases.Live.Count -gt 0 -or
                    $editorLeases.Live.Count -gt 0 -or
                    $coordinator.State -eq "LIVE") {
                    $pending = $true
                    continue
                }
                if ($PerformCleanup -and -not (Remove-ValidatedRetiredInstance -Evidence $evidence -ProjectRoot $ProjectRoot -Manifest $Manifest)) {
                    $pending = $true
                }
            } catch {
                $pending = $true
            }
        }
    } catch {
        $pending = $true
    }
    if ($pending) { return "PENDING" }
    return "COMPLETE"
}

function Get-InstanceUninstallCleanupState {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)]$Lock,
        [Parameter(Mandatory = $true)][string]$MarkerPath,
        [switch]$PerformCleanup
    )

    $desired = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
    if ($desired.DesiredState -ne "UNINSTALLED" -or $desired.CleanupState -ne "PENDING") {
        throw "Uninstall cleanup requires the authenticated UNINSTALLED / PENDING state."
    }
    $null = Get-InstanceRemovalIntent -Manifest $Manifest -ProjectRoot $ProjectRoot -StateId $desired.StateId
    $instanceState = Get-InstanceCleanupState `
        -ProjectRoot $ProjectRoot `
        -Manifest $Manifest `
        -CurrentInstance $null `
        -PerformCleanup:$PerformCleanup
    if ($instanceState -eq "PENDING") { return "PENDING" }

    try {
        $retirementControls = @(Get-ValidatedInstanceRetirementControls -ProjectRoot $ProjectRoot -Manifest $Manifest)
    } catch {
        Write-Warning "Instance retirement control remains pending: $($_.Exception.Message)"
        return "PENDING"
    }
    $legacyState = Get-UninstallCleanupState -Manifest $Manifest -ProjectRoot $ProjectRoot
    if (-not $PerformCleanup) {
        if ($legacyState -eq "PENDING" -or $retirementControls.Count -gt 0) { return "PENDING" }
        return "COMPLETE"
    }

    if ($legacyState -eq "PENDING") {
        $hasLegacyMarker = Test-Path -LiteralPath $MarkerPath -PathType Leaf
        if (-not $hasLegacyMarker -and $retirementControls.Count -eq 0) {
            Write-Warning "Host cleanup remains pending because no validated legacy marker or retired instance control authorizes the remaining files."
            return "PENDING"
        }
        $requestedExitCodeBeforeCleanup = $script:RequestedExitCode
        try {
            $targetRoot = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath "AIWork/codedb" -Label "uninstall Host root"
            $null = Invoke-Remove `
                -Manifest $Manifest `
                -ProjectRoot $ProjectRoot `
                -TargetRoot $targetRoot `
                -MarkerPath $MarkerPath `
                -ExistingLock $Lock `
                -AllowMarkerlessInstanceClosure:($retirementControls.Count -gt 0)
        } catch {
            $script:RequestedExitCode = $requestedExitCodeBeforeCleanup
            Write-Warning "Host execution closure cleanup remains pending: $($_.Exception.Message)"
            return "PENDING"
        }
        if ((Get-UninstallCleanupState -Manifest $Manifest -ProjectRoot $ProjectRoot) -eq "PENDING") {
            return "PENDING"
        }
    }

    try {
        $retirementControls = @(Get-ValidatedInstanceRetirementControls -ProjectRoot $ProjectRoot -Manifest $Manifest)
        foreach ($control in $retirementControls) {
            Remove-Item -LiteralPath $control.Path -Force -ErrorAction Stop
            Add-MaterializerMutationScope -Scope "instance_cleanup"
        }
        $retiredRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceRetiredRelativePath -Label "retired instance control root"
        if ((Test-Path -LiteralPath $retiredRoot -PathType Container) -and
            @(Get-ChildItem -LiteralPath $retiredRoot -Force).Count -eq 0) {
            Remove-Item -LiteralPath $retiredRoot -Force -ErrorAction Stop
        }
    } catch {
        Write-Warning "Retired instance control cleanup remains pending: $($_.Exception.Message)"
        return "PENDING"
    }
    return "COMPLETE"
}

function Get-CombinedInstanceCleanupState {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)]$Lock,
        [Parameter(Mandatory = $true)][string]$MarkerPath,
        [AllowNull()]$CurrentInstance,
        [switch]$PerformCleanup
    )

    $instanceState = Get-VersionedInstanceRetirementCleanupState `
        -ProjectRoot $ProjectRoot `
        -Manifest $Manifest `
        -PerformCleanup:$PerformCleanup
    if ($instanceState -eq "COMPLETE") {
        # Normal removal intents can retain instances outside the new
        # activation's retirement intent. Account for them without granting
        # additional deletion authority or reclaiming their live leases.
        $instanceState = Get-InstanceCleanupState `
            -ProjectRoot $ProjectRoot `
            -Manifest $Manifest `
            -CurrentInstance $CurrentInstance
    }
    $legacyState = "COMPLETE"
    $requestedExitCodeBeforeCleanup = $script:RequestedExitCode
    if ($instanceState -eq "PENDING") {
        $legacyState = "PENDING"
    } else {
        try {
            $plan = Get-MaterializationPlan `
                -Manifest $Manifest `
                -MarkerPath $MarkerPath `
                -ProjectRoot $ProjectRoot
            $legacyCleanup = Invoke-AutomaticGenerationCleanup `
                -Manifest $Manifest `
                -ProjectRoot $ProjectRoot `
                -Lock $Lock `
                -Plan $plan
            $legacyState = [string]$legacyCleanup.CleanupState
        } catch {
            # Legacy cleanup remains mechanically separate and starts only
            # after the intent-bound instance is no longer a generation owner.
            $script:RequestedExitCode = $requestedExitCodeBeforeCleanup
            $legacyState = "PENDING"
            Write-Warning "Legacy execution closure cleanup remains pending: $($_.Exception.Message)"
        }
    }
    if ($instanceState -eq "PENDING" -or $legacyState -eq "PENDING") {
        return "PENDING"
    }
    return "COMPLETE"
}

function Update-InstanceDesiredCleanupState {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$Lock,
        [Parameter(Mandatory = $true)][ValidateSet("INSTALLED", "UNINSTALLED")][string]$DesiredState,
        [Parameter(Mandatory = $true)][string]$StateId,
        [Parameter(Mandatory = $true)][ValidateSet("COMPLETE", "PENDING")][string]$CleanupState
    )

    $document = New-InstanceDesiredStateDocument -ProjectRoot $ProjectRoot -DesiredState $DesiredState -StateId $StateId -CleanupState $CleanupState
    $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceDesiredStateRelativePath -Label "instance desired state"
    Publish-InstanceAtomicText -Path $path -Content (ConvertTo-InstanceJsonText -Value $document) -StageRoot $Lock.Root
}

function Get-ValidatedInstanceSupervisorOperationalReadiness {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$CurrentInstance
    )

    $json = [Environment]::GetEnvironmentVariable(
        $script:SupervisorOperationalReadinessEnvironmentVariable,
        [EnvironmentVariableTarget]::Process)
    if ([string]::IsNullOrWhiteSpace($json)) {
        return [pscustomobject]@{
            Present = $false
            State = "starting"
            ReasonCode = "SUPERVISOR_OBSERVATION_UNAVAILABLE"
            Detail = "The authenticated Supervisor operational observation is not available yet."
            Document = $null
            Json = ""
        }
    }
    if ([Text.Encoding]::UTF8.GetByteCount($json) -gt $script:SupervisorOperationalReadinessMaximumBytes) {
        throw "Supervisor operational readiness observation exceeds the bounded size."
    }

    $label = "Supervisor operational readiness observation"
    $document = ConvertFrom-StrictJsonText -Text $json -Label $label
    $null = Assert-JsonObject -Value $document -Label $label
    Assert-InstanceJsonFieldAllowlist `
        -Object $document `
        -Fields @(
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
        ) `
        -Label $label

    $schemaVersion = Get-RequiredJsonInt32 -Object $document -Name "schema_version" -Label $label
    $observationId = Get-RequiredJsonString -Object $document -Name "observation_id" -Label $label
    $revision = Get-RequiredJsonInt64 -Object $document -Name "revision" -Label $label
    $observedAtText = Assert-InstanceUtcTimestamp `
        -Value (Get-RequiredJsonString -Object $document -Name "observed_at_utc" -Label $label) `
        -Label "Supervisor operational readiness timestamp"
    $state = Get-RequiredJsonString -Object $document -Name "state" -Label $label
    $reasonCode = Get-RequiredJsonString -Object $document -Name "reason_code" -Label $label
    $detail = Get-RequiredJsonString -Object $document -Name "detail" -Label $label
    $failureCategory = Get-RequiredJsonString -Object $document -Name "coordinator_failure_category" -Label $label
    $projectRootValue = Get-RequiredJsonString -Object $document -Name "project_root" -Label $label
    $runtime = Get-RequiredJsonString -Object $document -Name "runtime" -Label $label
    $controlContract = Assert-InstanceControlContractIdentity -ControlContract $Manifest.ControlContract
    $contractPaths = Get-InstanceActivationContractPaths `
        -ProjectRoot $ProjectRoot `
        -ControlContract $controlContract `
        -OperationId ([guid]::Empty.ToString("N"))
    $reasonAllowlist = @{
        core_ready = @("COORDINATOR_OPERATIONAL")
        starting = @("COORDINATOR_STARTING")
        degraded = @(
            "COORDINATOR_COMPONENT_FAILED",
            "COORDINATOR_START_FAILED",
            "COORDINATOR_STATUS_UNAVAILABLE",
            "SUPERVISOR_STATE_PUBLISH_FAILED"
        )
        stopping = @("SUPERVISOR_STOPPING")
    }
    $failureAllowlist = @(
        "NOT_EVALUATED",
        "NONE",
        "LAUNCH_FAILED",
        "NONZERO_EXIT",
        "STARTUP_TIMEOUT",
        "STATUS_UNAVAILABLE",
        "UNKNOWN_FAILURE"
    )
    [DateTimeOffset]$observedAt = [DateTimeOffset]::Parse(
        $observedAtText,
        [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::RoundtripKind)
    $age = [DateTimeOffset]::UtcNow - $observedAt
    if ($schemaVersion -ne $script:SupervisorOperationalReadinessSchemaVersion -or
        $observationId -cnotmatch '^[0-9a-f]{32}$' -or
        $revision -le 0 -or
        $age -lt [TimeSpan]::FromMinutes(-1) -or
        $age -gt $script:SupervisorOperationalReadinessMaximumAge -or
        -not $reasonAllowlist.ContainsKey($state) -or
        $reasonCode -cnotin $reasonAllowlist[$state] -or
        [string]::IsNullOrWhiteSpace($detail) -or
        $detail.Length -gt 256 -or
        $detail -match '[\r\n]' -or
        $failureCategory -cnotin $failureAllowlist -or
        -not [string]::Equals([System.IO.Path]::GetFullPath($projectRootValue), [System.IO.Path]::GetFullPath($ProjectRoot), [StringComparison]::OrdinalIgnoreCase) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "project_identity" -Label $label), (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot), [StringComparison]::Ordinal) -or
        -not [string]::Equals([System.IO.Path]::GetFullPath($runtime), [System.IO.Path]::GetFullPath($contractPaths.SupervisorRoot), [StringComparison]::OrdinalIgnoreCase) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "selected_instance_id" -Label $label), [string]$CurrentInstance.InstanceId, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "selected_generation_id" -Label $label), [string]$CurrentInstance.Generation.GenerationId, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "target_generation_id" -Label $label), [string]$Manifest.TargetGenerationId, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "runtime_contract_sha256" -Label $label), [string]$Manifest.RuntimeContractSha256, [StringComparison]::Ordinal) -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "generation_disposition" -Label $label), [string]$CurrentInstance.GenerationDisposition, [StringComparison]::Ordinal) -or
        (Get-RequiredJsonInt32 -Object $document -Name "owner_identity_version" -Label $label) -ne [int]$CurrentInstance.OwnerIdentityVersion -or
        -not [string]::Equals((Get-RequiredJsonString -Object $document -Name "activation_epoch" -Label $label), [string]$CurrentInstance.ActivationEpoch, [StringComparison]::Ordinal) -or
        (Get-RequiredJsonString -Object $document -Name "lifecycle_id" -Label $label) -cnotmatch '^[A-Za-z0-9._-]{1,128}$' -or
        (Get-RequiredJsonString -Object $document -Name "supervisor_id" -Label $label) -cnotmatch '^[A-Za-z0-9._-]{1,64}$' -or
        (Get-RequiredJsonString -Object $document -Name "owner_epoch" -Label $label) -cnotmatch '^[0-9a-f]{32}$' -or
        (Get-RequiredJsonInt32 -Object $document -Name "supervisor_pid" -Label $label) -le 0 -or
        ($state -ceq "core_ready" -and $failureCategory -cne "NONE")) {
        throw "Supervisor operational readiness observation identity or values are invalid."
    }

    return [pscustomobject]@{
        Present = $true
        State = $state
        ReasonCode = $reasonCode
        Detail = $detail
        Document = $document
        Json = ($document | ConvertTo-Json -Depth 4 -Compress)
    }
}

function Get-InstanceCurrentReadiness {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)]$CurrentInstance,
        [switch]$LiveProbe
    )

    # Keep registration ownership separate from runtime availability. The
    # current instance can remain selected and correctly registered while a
    # coordinator/availability read is briefly unavailable during Play-mode
    # resume, watcher restart, or an atomic evidence refresh. Collapsing that
    # read failure into Configured=false makes the lifecycle choose Deploy and
    # causes the Manager to offer Reinstall for a still-owned instance.
    $configured = $false
    try {
        $configured = [bool](Get-RepairMcpConfigPlan -ProjectRoot $ProjectRoot).Current
        if (-not $configured) {
            return [pscustomobject]@{
                Ready = $false
                Installed = $true
                Configured = $false
                McpAvailable = $false
                RuntimeTransitional = $false
                Reason = "Project MCP registration is missing or stale."
                OperationalObservation = $null
            }
        }
        $operational = Get-ValidatedInstanceSupervisorOperationalReadiness `
            -Manifest $Manifest `
            -ProjectRoot $ProjectRoot `
            -CurrentInstance $CurrentInstance
        if (-not $operational.Present) {
            return [pscustomobject]@{
                Ready = $false
                Installed = $true
                Configured = $true
                McpAvailable = $false
                RuntimeTransitional = $true
                Reason = $operational.Detail
                OperationalObservation = $null
            }
        }
        if ($operational.State -ceq "core_ready") {
            return [pscustomobject]@{
                Ready = $true
                Installed = $true
                Configured = $true
                McpAvailable = $true
                RuntimeTransitional = $false
                Reason = $operational.Detail
                OperationalObservation = $operational
            }
        }
        $transitional = $operational.State -cin @("starting", "stopping")
        return [pscustomobject]@{
            Ready = $false
            Installed = $true
            Configured = $true
            McpAvailable = $false
            RuntimeTransitional = $transitional
            Reason = $operational.Detail
            OperationalObservation = $operational
        }
    } catch {
        $reason = $_.Exception.Message
        if (-not $configured) {
            # A file can be observed between the atomic replace and the next
            # read. Re-read the registration once before classifying it as
            # genuinely missing; a persistent parse/ownership failure still
            # remains fail-closed.
            try {
                $configured = [bool](Get-RepairMcpConfigPlan -ProjectRoot $ProjectRoot).Current
            } catch {
                $configured = $false
            }
        }
        if ($configured) {
            return [pscustomobject]@{
                Ready = $false
                Installed = $true
                Configured = $true
                McpAvailable = $false
                RuntimeTransitional = $false
                Reason = "Selected instance availability could not be verified: $reason"
                OperationalObservation = $null
            }
        }
        return [pscustomobject]@{
            Ready = $false
            Installed = $true
            Configured = $false
            McpAvailable = $false
            RuntimeTransitional = $false
            Reason = $reason
            OperationalObservation = $null
        }
    }
}

function Test-InstanceSupervisorOnlyControl {
    param([Parameter(Mandatory = $true)]$Manifest, [Parameter(Mandatory = $true)][string]$ProjectRoot)
    $controlRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstanceControlRelativePath -Label 'first Install control evidence'
    if (-not (Test-Path -LiteralPath $controlRoot)) { return $true }
    $contractRoot = Get-InstanceActivationContractRoot -Manifest $Manifest -ProjectRoot $ProjectRoot
    $levels = @('contracts', [IO.Path]::GetFileName([IO.Path]::GetDirectoryName($contractRoot)), [IO.Path]::GetFileName($contractRoot), 'supervisor')
    $path = $controlRoot
    foreach ($name in $levels) {
        if (-not (Test-Path -LiteralPath $path -PathType Container)) { return $false }
        Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label 'first Install control evidence'
        $entries = @(Get-ChildItem -LiteralPath $path -Force)
        if ($entries.Count -ne 1 -or -not $entries[0].PSIsContainer -or $entries[0].Name -cne $name) { return $false }
        $path = $entries[0].FullName
    }
    Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label 'first Install Supervisor evidence'
    return $true
}

function Test-InstanceFirstInstall {
    param([Parameter(Mandatory = $true)]$Manifest, [Parameter(Mandatory = $true)][string]$ProjectRoot)

    if ((Get-InstanceDesiredState -ProjectRoot $ProjectRoot).Present) { return $false }
    if (-not (Test-InstanceSupervisorOnlyControl -Manifest $Manifest -ProjectRoot $ProjectRoot)) { return $false }
    $runtimeRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath 'AIWork/.runtime/codedb' -Label 'first Install runtime evidence'
    if (Test-Path -LiteralPath $runtimeRoot) {
        if (-not (Test-Path -LiteralPath $runtimeRoot -PathType Container)) { return $false }
        $entries = @(Get-ChildItem -LiteralPath $runtimeRoot -Force | Select-Object -First 3)
        if ($entries.Count -gt 2) { return $false }
        foreach ($entry in $entries) {
            Assert-NoReparsePoint -Path $entry.FullName -Root $ProjectRoot -Label 'first Install runtime evidence'
            if (-not $entry.PSIsContainer -or $entry.Name -cnotin @('control', 'payload-materializer')) { return $false }
        }
    }
    foreach ($relative in @('AIWork/codedb', 'AIWork/.runtime/codedb/host', $script:InstancesRelativePath,
        $script:InstanceCurrentRelativePath, $script:InstanceLastKnownGoodRelativePath,
        $script:InstanceOperationRelativePath, $script:InstanceOperationsRelativePath,
        $script:InstanceRetiredRelativePath, $script:InstanceRemovalIntentsRelativePath)) {
        $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $relative -Label 'first Install evidence'
        if (Test-Path -LiteralPath $path) { return $false }
    }
    # A Supervisor may already own the canonical namespace. It does not prove
    # integration; existing activation/operation authority does.
    if ($null -ne (Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot)) { return $false }
    $config = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath '.codex/config.toml' -Label 'first Install registration'
    if (Test-Path -LiteralPath $config) {
        if (-not (Test-Path -LiteralPath $config -PathType Leaf) -or (Get-Item -LiteralPath $config).Length -gt 131072) { return $false }
        if ([IO.File]::ReadAllText($config) -match '(?im)^\s*(?:#\s*)?\[mcp_servers\.codedb-project(?:\.[^\]]+)?\]') { return $false }
    }
    return $true
}

function Get-InstanceRetainedMcpInstallHolders {
    # Installation admission is not deletion authority. Only this Package's
    # authenticated, logically removed READY instance may keep known MCP readers.
    # Unknown identity, failed preparation and runtime writers remain blockers.
    param($Manifest, [string]$ProjectRoot, $Evidence, [string]$RemovalStateId)

    $desired = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
    if (-not $desired.Present -or $desired.Legacy -or
        $desired.DesiredState -cne 'UNINSTALLED' -or $desired.CleanupState -cne 'PENDING' -or
        $Evidence.Manifest.state -cne 'READY' -or
        [string]$Evidence.Manifest.generation_id -cne [string]$Manifest.GenerationId -or
        $null -ne (Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing) -or
        $null -ne (Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -LastKnownGood -AllowMissing)) {
        throw 'Retained MCP Install admission requires the exact logically uninstalled current-Package instance.'
    }
    # Current deactivation still needs its own valid intent. Older readers
    # retain the independently validated intent for their instance, not this
    # latest desired-state identity.
    $currentIntent = Get-InstanceRemovalIntent -Manifest $Manifest -ProjectRoot $ProjectRoot -StateId $desired.StateId
    $intent = if ($RemovalStateId -ceq $desired.StateId) { $currentIntent }
        elseif (-not [string]::IsNullOrWhiteSpace($RemovalStateId)) {
            Get-InstanceRemovalIntent -Manifest $Manifest -ProjectRoot $ProjectRoot -StateId $RemovalStateId
        } else { $null }
    if ($null -eq $intent -or $intent.Document.schema_version -ne 1 -or $intent.InstanceId -cne $Evidence.InstanceId -or
        [string]$intent.Document.retained_instance_manifest_sha256 -cne (Get-FileSha256 -Path $Evidence.ManifestPath) -or
        [string]$intent.Document.retained_wrapper_sha256 -cne [string]$Manifest.TargetMap['AIWork/codedb/wrapper/codedb-project-wrapper.mjs'].Sha256) {
        throw 'Retained MCP Install admission has no matching normal-uninstall closure.'
    }
    $registration = Get-RepairMcpConfigPlan -ProjectRoot $ProjectRoot -RemoveManagedKeys -UninstallStateId $desired.StateId
    if (-not $registration.Current) { throw 'Retained MCP Install admission requires inactive project registration.' }

    $leases = Get-InstanceLeaseEvidence -Evidence $Evidence -ProjectRoot $ProjectRoot
    $editor = Get-InstanceEditorLeaseEvidence -Evidence $Evidence -ProjectRoot $ProjectRoot
    $coordinator = Get-InstanceCoordinatorEvidence -Evidence $Evidence -ProjectRoot $ProjectRoot
    if ($leases.Invalid.Count -gt 0 -or $editor.Invalid.Count -gt 0 -or
        $editor.Live.Count -gt 0 -or $coordinator.State -notin @('ABSENT', 'STALE')) {
        throw 'Retained instance has invalid holders or an active runtime writer; Install remains blocked.'
    }
    foreach ($lease in $leases.Live) {
        $document = (Read-BoundedJsonDocument -Path $lease.Path -Label 'retained MCP Install lease' -MaximumBytes 65536).Document
        $identity = Get-MaterializerProcessIdentity -ProcessId $lease.ProcessId
        # Get-InstanceLeaseEvidence conservatively groups unknown starts with live
        # owners. That classification cannot grant this installation exception.
        if (-not $identity.Alive -or
            (Test-MaterializerGenerationProcessIdentity -ProcessIdentity $identity -LeaseIdentity ([string]$document.process_start_identity)) -ne $true) {
            throw 'Retained MCP process start identity is unknown or changed; Install remains blocked.'
        }
        $command = Get-MaterializerWindowsProcessCommandIdentity -ProcessId $lease.ProcessId
        if ($null -eq $command -or -not (Test-MaterializerProcessExecutableIdentity -ProcessIdentity $command) -or
            [IO.Path]::GetFileName($command.ExecutablePath) -ine 'node.exe' -or $command.Arguments.Count -ne 4 -or
            $command.Arguments[2] -cne '--root') {
            throw 'Retained MCP invocation is unknown; Install remains blocked.'
        }
        $wrapper = [string]$command.Arguments[1]
        $root = [string]$command.Arguments[3]
        $wrapperMatches = if ([IO.Path]::IsPathRooted($wrapper)) {
            Test-MaterializerArgumentPathIdentity -Actual $wrapper -Expected (Join-Path $ProjectRoot 'AIWork/codedb/wrapper/codedb-project-wrapper.mjs')
        } else { $wrapper.Replace('\', '/') -ieq 'AIWork/codedb/wrapper/codedb-project-wrapper.mjs' }
        $rootMatches = $root -eq '.' -or ([IO.Path]::IsPathRooted($root) -and
            (Test-MaterializerArgumentPathIdentity -Actual $root -Expected $ProjectRoot))
        if (-not $wrapperMatches -or -not $rootMatches) {
            throw 'Retained MCP invocation does not bind the registered project wrapper; Install remains blocked.'
        }
        [int]$lease.ProcessId
    }
}

function Assert-ProjectInstallSupervisorQuarantinePair {
    param(
        [Parameter(Mandatory = $true)][string]$StatePath,
        [Parameter(Mandatory = $true)][string]$LockPath,
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$Runtime,
        [Parameter(Mandatory = $true)][string]$Label
    )

    foreach ($path in @($StatePath, $LockPath)) {
        Assert-NoReparsePoint -Path $path -Root $Runtime -Label "$Label path"
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
            throw "$Label is missing its paired record."
        }
        if ((Get-Item -LiteralPath $path).Length -gt 256 * 1024) {
            throw "$Label exceeds its bounded record size."
        }
    }
    $state = (Read-BoundedJsonDocument -Path $StatePath -Label "$Label state" -MaximumBytes (256 * 1024)).Document
    $owner = (Read-BoundedJsonDocument -Path $LockPath -Label "$Label lock" -MaximumBytes (256 * 1024)).Document
    $control = $Manifest.ControlContract
    $null = Assert-InstanceControlContractIdentity -ControlContract $control
    $projectIdentity = Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot
    $expectedPipe = Get-RemoveIntegrationExpectedPipeName -ProjectRoot $ProjectRoot -NamespacePath $Runtime
    $documents = @($state, $owner)
    $commonFields = @(
        "schema_version", "evidence_schema_version", "managed_by", "role", "root",
        "project_identity", "runtime", "control_contract_id", "control_contract_version",
        "control_contract_schema_version", "control_contract_sha256", "control_namespace",
        "owner_identity_version", "activation_epoch", "pipe_name", "generation_id",
        "target_generation_id", "selected_generation_id", "selected_instance_id",
        "runtime_contract_sha256", "supervisor_protocol_version", "generation_disposition",
        "lifecycle_id", "supervisor_id", "owner_epoch", "supervisor_pid"
    )
    foreach ($document in $documents) {
        $null = Assert-JsonObject -Value $document -Label $Label
        $schemaVersion = Get-RequiredJsonInt32 -Object $document -Name "schema_version" -Label $Label
        $evidenceSchemaVersion = Get-RequiredJsonInt32 -Object $document -Name "evidence_schema_version" -Label $Label
        $managedBy = Get-RequiredJsonString -Object $document -Name "managed_by" -Label $Label
        $role = Get-RequiredJsonString -Object $document -Name "role" -Label $Label
        $root = Get-RequiredJsonString -Object $document -Name "root" -Label $Label
        $identity = Get-RequiredJsonString -Object $document -Name "project_identity" -Label $Label
        $runtimeValue = Get-RequiredJsonString -Object $document -Name "runtime" -Label $Label
        $contractId = Get-RequiredJsonString -Object $document -Name "control_contract_id" -Label $Label
        $contractVersion = Get-RequiredJsonInt32 -Object $document -Name "control_contract_version" -Label $Label
        $contractSchemaVersion = Get-RequiredJsonInt32 -Object $document -Name "control_contract_schema_version" -Label $Label
        $contractSha = Get-RequiredJsonString -Object $document -Name "control_contract_sha256" -Label $Label
        $namespace = Get-RequiredJsonString -Object $document -Name "control_namespace" -Label $Label
        $ownerIdentityVersion = Get-RequiredJsonInt32 -Object $document -Name "owner_identity_version" -Label $Label
        $activationEpoch = Get-RequiredJsonString -Object $document -Name "activation_epoch" -Label $Label
        $pipeName = Get-RequiredJsonString -Object $document -Name "pipe_name" -Label $Label
        $generationId = Get-RequiredJsonString -Object $document -Name "generation_id" -Label $Label
        $targetGenerationId = Get-RequiredJsonString -Object $document -Name "target_generation_id" -Label $Label
        $selectedGenerationId = Get-RequiredJsonString -Object $document -Name "selected_generation_id" -Label $Label
        $selectedInstanceId = Get-RequiredJsonString -Object $document -Name "selected_instance_id" -Label $Label
        $runtimeContractSha = Get-RequiredJsonString -Object $document -Name "runtime_contract_sha256" -Label $Label
        $protocolVersion = Get-RequiredJsonInt32 -Object $document -Name "supervisor_protocol_version" -Label $Label
        $generationDisposition = Get-RequiredJsonString -Object $document -Name "generation_disposition" -Label $Label
        $lifecycleId = Get-RequiredJsonString -Object $document -Name "lifecycle_id" -Label $Label
        $supervisorId = Get-RequiredJsonString -Object $document -Name "supervisor_id" -Label $Label
        $ownerEpoch = Get-RequiredJsonString -Object $document -Name "owner_epoch" -Label $Label
        $supervisorPid = Get-RequiredJsonInt32 -Object $document -Name "supervisor_pid" -Label $Label
        $validIdentity = $schemaVersion -eq 3 -and $evidenceSchemaVersion -eq 1 -and
            $managedBy -ceq $script:ManagedBy -and $role -ceq "project-local-supervisor" -and
            (Test-RemoveIntegrationPathEqual -Left $root -Right $ProjectRoot) -and $identity -ceq $projectIdentity -and
            (Test-RemoveIntegrationPathEqual -Left $runtimeValue -Right $Runtime) -and
            $contractId -ceq $control.Id -and $contractVersion -eq $control.Version -and
            $contractSchemaVersion -eq $control.SchemaVersion -and $contractSha -ceq $control.Sha256 -and
            (Test-RemoveIntegrationPathEqual -Left $namespace -Right $Runtime) -and
            $ownerIdentityVersion -eq $script:InstanceOwnerIdentityVersion -and $activationEpoch -cmatch '^[0-9a-f]{32}$' -and
            $pipeName -ieq $expectedPipe -and $generationId -cmatch '^[A-Za-z0-9._-]{1,64}$' -and
            $targetGenerationId -cmatch '^[A-Za-z0-9._-]{1,64}$' -and $selectedGenerationId -cmatch '^[A-Za-z0-9._-]{1,64}$' -and
            $generationId -ceq $selectedGenerationId -and $selectedInstanceId -cmatch '^[0-9a-f]{32}$' -and
            $runtimeContractSha -cmatch '^[0-9a-f]{64}$' -and $protocolVersion -eq 3 -and
            $generationDisposition -cin @("CURRENT", "TRUSTED_PREVIOUS") -and
            (($generationDisposition -ceq "CURRENT") -eq ($generationId -ceq $targetGenerationId)) -and
            $lifecycleId -cmatch '^[A-Za-z0-9._-]{1,128}$' -and $supervisorId -cmatch '^[A-Za-z0-9._-]{1,128}$' -and
            $ownerEpoch -cmatch '^[0-9a-f]{32}$' -and
            $supervisorPid -gt 0
        if (-not $validIdentity) {
            throw "$Label does not match the reviewed historical Supervisor identity."
        }
        $evidence = Get-RequiredJsonPropertyValue -Object $document -Name "owner_evidence" -Label $Label
        if ((Get-RequiredJsonInt32 -Object $evidence -Name "schema_version" -Label "$Label process evidence") -ne 1 -or
            (Get-RequiredJsonInt32 -Object $evidence -Name "pid" -Label "$Label process evidence") -ne
                (Get-RequiredJsonInt32 -Object $document -Name "supervisor_pid" -Label $Label) -or
            (Get-RequiredJsonString -Object $evidence -Name "process_start_identity" -Label "$Label process evidence") -cnotmatch '^[0-9]{1,32}$' -or
            -not [IO.Path]::IsPathRooted((Get-RequiredJsonString -Object $evidence -Name "executable_path" -Label "$Label process evidence")) -or
            (Get-RequiredJsonString -Object $evidence -Name "argv_sha256" -Label "$Label process evidence") -cnotmatch '^[0-9a-f]{64}$' -or
            (Get-RequiredJsonString -Object $evidence -Name "command_line_sha256" -Label "$Label process evidence") -cnotmatch '^[0-9a-f]{64}$') {
            throw "$Label process evidence is malformed."
        }
    }
    foreach ($field in $commonFields) {
        $left = $state.PSObject.Properties[$field].Value
        $right = $owner.PSObject.Properties[$field].Value
        $equal = if ($field -in @('root', 'runtime', 'control_namespace')) {
            Test-RemoveIntegrationPathEqual -Left $left -Right $right
        } else { $left -ceq $right }
        if (-not $equal) { throw "$Label state and lock disagree on $field." }
    }
    $stateEvidence = Get-RequiredJsonPropertyValue -Object $state -Name "owner_evidence" -Label "$Label state"
    $ownerEvidence = Get-RequiredJsonPropertyValue -Object $owner -Name "owner_evidence" -Label "$Label lock"
    if (($stateEvidence.pid -ne $ownerEvidence.pid) -or
        $stateEvidence.process_start_identity -cne $ownerEvidence.process_start_identity -or
        -not (Test-RemoveIntegrationPathEqual -Left $stateEvidence.executable_path -Right $ownerEvidence.executable_path) -or
        $stateEvidence.argv_sha256 -cne $ownerEvidence.argv_sha256 -or
        $stateEvidence.command_line_sha256 -cne $ownerEvidence.command_line_sha256) {
        throw "$Label state and lock identify different owners."
    }
    # Historical identity is evidence of an old owner, never selection authority.
    # Keep the original process check; neither quarantine naming nor age proves exit.
    Assert-RemoveIntegrationV2ProcessAbsent `
        -ProcessId (Get-RequiredJsonInt32 -Object $state -Name "supervisor_pid" -Label "$Label state") `
        -RecordedStartIdentity (Get-RequiredJsonString -Object $stateEvidence -Name "process_start_identity" -Label "$Label process evidence") `
        -Label "$Label original Supervisor owner"
}

function Assert-ProjectInstallExecutionAdmission {
    # Called only by the existing project-lock owner, before recovery or a
    # candidate is created. History is observation, never a replacement owner.
    param($Manifest, [string]$ProjectRoot, [string]$AdmissionPath)
    $receiptRoot = Join-Path ([Environment]::GetEnvironmentVariable('LOCALAPPDATA', 'Process')) 'Rice/CodeDB/manager-actions'
    Assert-NoReparsePoint -Path $AdmissionPath -Root $receiptRoot -Label 'project Install admission'
    $admitted = (Read-BoundedJsonDocument -Path $AdmissionPath -Label 'project Install admission' -MaximumBytes 262144).Document
    $actionRoot = Split-Path -Parent $AdmissionPath
    $identity = (Read-BoundedJsonDocument -Path (Join-Path $actionRoot 'action.json') -Label 'project Install identity' -MaximumBytes 16384).Document
    $claimPath = $AdmissionPath -creplace '\.admitted\.json$', '.claim.json'
    $claim = (Read-BoundedJsonDocument -Path $claimPath -Label 'project Install claim' -MaximumBytes 16384).Document
    if ($identity.execution_route -cne 'project-install-v1' -or $admitted.state -cne 'admitted' -or $claim.state -cne 'claimed' -or
        $admitted.action_id -cne $identity.action_id -or $claim.action_id -cne $admitted.action_id -or
        $claim.stage_id -cne $admitted.stage_id -or $admitted.action_id -cne $OriginatingActionId -or
        $admitted.project_identity -cne (Get-MaterializerProjectIdentity -ProjectRoot $ProjectRoot) -or
        -not [string]::Equals([IO.Path]::GetFullPath($admitted.project_root), [IO.Path]::GetFullPath($ProjectRoot), [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Project Install writer identity is incomplete or conflicting.'
    }
    $writer = Get-MaterializerProcessIdentity -ProcessId ([int]$claim.writer_pid)
    if (-not $writer.Alive -or [string]$writer.StartTicks -cne [string]$claim.writer_start_utc_ticks) {
        throw 'Project Install writer process identity is unavailable or changed.'
    }
    $processes = @(Get-CimInstance -ClassName Win32_Process -ErrorAction Stop |
        Where-Object { $_.Name -in @('powershell.exe','pwsh.exe','node.exe','codebase-mcp.exe') })
    $self = @($processes | Where-Object { [int]$_.ProcessId -eq $PID })
    if ($self.Count -ne 1 -or [int]$self[0].ParentProcessId -ne [int]$claim.writer_pid) {
        throw 'Project Install child is not owned by its authenticated writer.'
    }
    $bound = @{}
    $removalStateIds = @{}
    foreach ($intent in @(Get-InstanceRemovalIntents -Manifest $Manifest -ProjectRoot $ProjectRoot)) {
        $evidence = Get-ValidatedRetiredInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceRoot $intent.InstanceRoot -AllowProvisioning:($intent.Document.schema_version -eq 2) -FailedPreparation:($intent.Document.schema_version -eq 2)
        $bound[$evidence.InstanceId] = $evidence
        $removalStateIds[$evidence.InstanceId] = [string]$intent.Document.state_id
    }
    foreach ($retired in @(Get-ValidatedInstanceRetirementControls -Manifest $Manifest -ProjectRoot $ProjectRoot)) {
        $root = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$($script:InstancesRelativePath)/$($retired.InstanceId)" -Label 'Install retired instance'
        $bound[$retired.InstanceId] = Get-ValidatedRetiredInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceRoot $root
    }
    $retainedMcp = @{}
    foreach ($evidence in $bound.Values) {
        if (-not (Get-InstanceRetirementHolderEvidence -Evidence $evidence -ProjectRoot $ProjectRoot).Clear) {
            foreach ($holderPid in @(Get-InstanceRetainedMcpInstallHolders -Manifest $Manifest -ProjectRoot $ProjectRoot -Evidence $evidence -RemovalStateId $removalStateIds[$evidence.InstanceId])) {
                $retainedMcp[$holderPid] = $true
            }
        }
    }
    foreach ($process in $processes) {
        if ([int]$process.ProcessId -in @($PID, [int]$claim.writer_pid)) { continue }
        if ($retainedMcp.ContainsKey([int]$process.ProcessId)) { continue }
        $line = [string]$process.CommandLine
        # Executable name is not project ownership. Inaccessible unrelated
        # metadata supplies no global absence proof and is not a project veto.
        # Recorded owners/children/holders are checked independently below.
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        if ($line.Replace('\','/').IndexOf($ProjectRoot.Replace('\','/'), [StringComparison]::OrdinalIgnoreCase) -ge 0) {
            throw 'A project-bound execution is still live; Install remains blocked.'
        }
        if ($line.IndexOf('invoke-codedb-manager-action.ps1', [StringComparison]::OrdinalIgnoreCase) -ge 0) {
            if ($line -notmatch '(?i)-ReceiptPath\s+(?:"([^"]+)"|(\S+))') { continue }
            $otherPath = if ($Matches[1]) { $Matches[1] } else { $Matches[2] }
            # A foreign writer does not become this project's authority solely
            # because it uses the same Package script.
            if (-not (Test-Path -LiteralPath $otherPath -PathType Leaf)) { continue }
            Assert-NoReparsePoint -Path $otherPath -Root $receiptRoot -Label 'live writer admission'
            $other = (Read-BoundedJsonDocument -Path $otherPath -Label 'live writer admission' -MaximumBytes 262144).Document
            if ($other.project_identity -ceq $admitted.project_identity) { throw 'Another project Manager writer is live.' }
        }
    }
    $runtime = Join-Path (Get-InstanceActivationContractRoot -Manifest $Manifest -ProjectRoot $ProjectRoot) 'supervisor'
    Assert-RemoveIntegrationContractHierarchy -ProjectRoot $ProjectRoot
    foreach ($relative in @("$($script:InstanceControlRelativePath)/supervisor",
        "$($script:InstanceControlRelativePath)/contracts/v0.3-control/v1/supervisor")) {
        $otherRuntime = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $relative -Label 'Install alternate Supervisor authority'
        Assert-NoReparsePoint -Path $otherRuntime -Root $ProjectRoot -Label 'Install alternate Supervisor authority'
        if (-not (Test-RemoveIntegrationPathEqual -Left $otherRuntime -Right $runtime) -and (Test-Path -LiteralPath $otherRuntime)) {
            throw 'An alternate Supervisor authority remains unknown; Install is blocked.'
        }
    }
    Assert-NoReparsePoint -Path $runtime -Root $ProjectRoot -Label 'Install Supervisor evidence'
    if (-not (Test-Path -LiteralPath $runtime)) { return }
    $histories = @{}
    $historyDocuments = @{}
    $maps = New-Object System.Collections.Generic.List[object]
    $quarantine = @{}
    foreach ($item in @(Get-ChildItem -LiteralPath $runtime -Force -ErrorAction Stop)) {
        Assert-NoReparsePoint -Path $item.FullName -Root $ProjectRoot -Label 'Install Supervisor evidence'
        if (-not $item.PSIsContainer -and
            $item.Name -cmatch '^(supervisor-state\.json|supervisor\.lock)\.stale\.([0-9]{1,17}\.[0-9a-f]{32})$') {
            if ($item.Length -gt 256 * 1024) { throw 'Install Supervisor quarantine evidence exceeds its bounded size.' }
            $kind = $Matches[1]
            $suffix = $Matches[2]
            if (-not $quarantine.ContainsKey($suffix)) { $quarantine[$suffix] = @{} }
            if ($quarantine.Count -gt 32) { throw 'Install Supervisor quarantine pair count exceeds its bounded limit.' }
            if ($quarantine[$suffix].ContainsKey($kind)) { throw 'Install Supervisor quarantine contains a duplicate record.' }
            $quarantine[$suffix][$kind] = $item.FullName
            continue
        }
        if ($item.Name -cin @('supervisor-events.jsonl','supervisor-error.json')) { continue }
        if (-not $item.PSIsContainer -and $item.Name -ceq 'operation.json') { continue }
        if (-not $item.PSIsContainer -or $item.Name -cnotin @('operation-history','manager-actions')) {
            throw 'Supervisor owner, takeover or unknown execution evidence remains; Install is blocked.'
        }
        $records = @(Get-ChildItem -LiteralPath $item.FullName -Force -ErrorAction Stop)
        if ($records.Count -gt 4096) { throw 'Install Supervisor history exceeds its bounded record count.' }
        foreach ($record in $records) {
            Assert-NoReparsePoint -Path $record.FullName -Root $ProjectRoot -Label 'Install Supervisor record'
            if ($record.PSIsContainer -or $record.Name -cnotmatch '^([0-9a-f]{32})\.json$') { throw 'Install Supervisor record identity is unknown.' }
            $document = (Read-BoundedJsonDocument -Path $record.FullName -Label 'Install Supervisor record' -MaximumBytes 262144).Document
            if ($document.managed_by -cne $script:ManagedBy -or $document.project_identity -cne $admitted.project_identity -or
                -not (Test-RemoveIntegrationPathEqual -Left $document.root -Right $ProjectRoot) -or
                -not (Test-RemoveIntegrationPathEqual -Left $document.runtime -Right $runtime)) { throw 'Install Supervisor history has foreign identity.' }
            if ($item.Name -ceq 'operation-history') {
                # Bounded discovery distinguishes inert history from unclosed
                # execution; it does not authenticate every old generation.
                if ($document.schema_version -ne 1 -or $document.operation_id -cne $record.BaseName -or
                    $document.owner_epoch -cnotmatch '^[0-9a-f]{32}$' -or
                    $document.selected_instance_id -cnotmatch '^[0-9a-f]{32}$' -or
                    [string]::IsNullOrWhiteSpace([string]$document.selected_generation_id) -or
                    $document.runtime_contract_sha256 -cnotmatch '^[0-9a-f]{64}$' -or
                    $document.state -cnotin @('completed','failed') -or $document.phase -cne $document.state) {
                    throw 'Supervisor history has pending or unbound execution; Install remains blocked.'
                }
                Assert-ProjectInstallTerminalResult -Document $document
                $histories[$record.BaseName] = Get-FileSha256 -Path $record.FullName
                $historyDocuments[$record.BaseName] = $document
            } else {
                if ($document.schema_version -ne 1 -or $document.manager_action_id -cne $record.BaseName -or $document.operation_ids -isnot [array] -or
                    $document.operation_ids.Count -lt 1 -or $document.operation_ids.Count -gt 16 -or
                    @($document.operation_ids | Where-Object { $_ -cnotmatch '^[0-9a-f]{32}$' }).Count -ne 0 -or
                    $document.latest_operation_id -cne $document.operation_ids[-1]) {
                    throw 'Supervisor action map has ambiguous execution ownership.'
                }
                $maps.Add($document)
            }
        }
    }
    foreach ($suffix in $quarantine.Keys) {
        $pair = $quarantine[$suffix]
        if (-not $pair.ContainsKey('supervisor-state.json') -or -not $pair.ContainsKey('supervisor.lock')) {
            throw 'Install Supervisor quarantine requires a complete state and lock pair.'
        }
        Assert-ProjectInstallSupervisorQuarantinePair `
            -StatePath $pair['supervisor-state.json'] `
            -LockPath $pair['supervisor.lock'] `
            -Manifest $Manifest `
            -ProjectRoot $ProjectRoot `
            -Runtime $runtime `
            -Label ('Install Supervisor quarantine ' + $suffix)
    }
    foreach ($map in $maps) {
        foreach ($operationId in $map.operation_ids) {
            if (-not $histories.ContainsKey([string]$operationId)) { throw 'Supervisor action map has no complete terminal history.' }
            if ($historyDocuments[[string]$operationId].manager_action_id -cne $map.manager_action_id) { throw 'Supervisor map conflicts with terminal history action.' }
        }
    }
    $canonical = Join-Path $runtime 'operation.json'
    if ($histories.Count -gt 0 -and -not (Test-Path -LiteralPath $canonical -PathType Leaf)) {
        throw 'Supervisor history has no current operation anchor; execution remains unknown.'
    }
    if (Test-Path -LiteralPath $canonical) {
        $operation = (Read-BoundedJsonDocument -Path $canonical -Label 'Install canonical operation' -MaximumBytes 262144).Document
        if (-not $histories.ContainsKey([string]$operation.operation_id) -or
            (Get-FileSha256 -Path $canonical) -cne $histories[[string]$operation.operation_id]) { throw 'Supervisor canonical operation lacks matching complete history.' }
        $referenced = @{}
        foreach ($evidence in $bound.Values) {
            $origin = Get-ExactJsonProperty -Object $evidence.Manifest -Name 'originating_action' -Label 'Install retained origin'
            if ($null -ne $origin) {
                Assert-InstanceOriginatingAction -Origin $origin.Value
                # The same field is also used by direct materializer commands;
                # it references Supervisor history only when that id is present.
                $referenced[[string]$origin.Value.operation_id] = $true
            }
        }
        foreach ($document in $historyDocuments.Values) {
            $relevant = $referenced.ContainsKey([string]$document.operation_id) -or $document.operation_id -ceq $operation.operation_id -or
                (-not [string]::IsNullOrEmpty([string]$operation.manager_action_id) -and $document.manager_action_id -ceq $operation.manager_action_id)
            # Selection precedes child validation. Inert history needs complete
            # terminal output and explicit producer disposition; absent owners,
            # labels, or a later uninstall never manufacture that evidence.
            Assert-ProjectInstallExecutionDisposition -Document $document
            if (-not $relevant) { continue }
            if (-not $bound.ContainsKey([string]$document.selected_instance_id)) { throw 'Current Supervisor execution has no retained instance binding.' }
            $evidence = $bound[[string]$document.selected_instance_id]
            $source = Get-InstanceGenerationPackageIdentity -Manifest $Manifest -InstanceManifest $evidence.Manifest
            $selection = [pscustomobject]@{InstanceId=$evidence.InstanceId;GenerationId=$evidence.Generation.GenerationId}
            Assert-RemoveIntegrationTerminalOperation -Document $document -ProjectRoot $ProjectRoot -NamespacePath $runtime -Selection $selection -HistoryAuthorities @($source)
        }
    }
}

function Assert-ProjectInstallTerminalResult {
    param($Document)
    $label = 'Install Supervisor execution result'
    # Structural discovery rejects an incomplete record rather than granting
    # inert-history status from terminal labels alone. It does not re-open old
    # Package closures or inspect their processes.
    Assert-RemoveIntegrationJsonFields -Object $Document -Label 'Install Supervisor terminal' `
        -Required @('schema_version','managed_by','operation_id','key','request_id','name','lane','state','phase','owner_epoch','project_identity','root','runtime','selected_instance_id','selected_generation_id','runtime_contract_sha256','child','started_at_utc','completed_at_utc','result') `
        -Optional @('manager_action_id','error','error_code','handoff_queued','handoff_reason','execution_disposition','child_execution')
    if ($Document.lane -cne 'maintenance' -or $Document.request_id -isnot [string]) { throw 'Install Supervisor terminal request is malformed.' }
    $null = Get-RequiredJsonString -Object $Document -Name key -Label 'Install Supervisor terminal'
    $null = Get-RequiredJsonString -Object $Document -Name name -Label 'Install Supervisor terminal'
    Assert-SupervisorOperationTerminalTiming -Document $Document
    Assert-RemoveIntegrationJsonFields -Object $Document.result -Label $label -Required @('exit_code','stdout','stderr','timed_out','output_overflow','output_drain_incomplete')
    $exitCode = Get-RequiredJsonInt32 -Object $Document.result -Name exit_code -Label $label
    if ($Document.result.stdout -isnot [string] -or $Document.result.stderr -isnot [string] -or
        (($Document.state -ceq 'completed') -ne ($exitCode -eq 0))) { throw 'Install Supervisor terminal result is inconsistent.' }
    foreach ($flag in @('timed_out','output_overflow','output_drain_incomplete')) {
        if ($Document.result.$flag -isnot [bool] -or $Document.result.$flag) { throw 'Install Supervisor execution is incomplete or unknown.' }
    }
}

function Assert-ProjectInstallExecutionDisposition {
    param($Document)
    $disposition = Get-SupervisorOperationExecutionDisposition -Document $Document
    if ($disposition -ceq 'UNKNOWN') { throw 'Install Supervisor execution disposition is unknown.' }
    if ($disposition -ceq 'NO_CHILD') {
        if ($null -ne $Document.PSObject.Properties['child_execution']) { throw 'Supervisor NO_CHILD conflicts with execution evidence.' }
        if ($null -ne $Document.child) { throw 'Supervisor NO_CHILD conflicts with child evidence.' }
        return
    }
    if ($null -ne (Get-SupervisorOperationChildCloseEvidence -Document $Document)) { return }
    if ($null -eq $Document.child) {
        throw 'Install Supervisor execution disposition is incomplete: child evidence is missing.'
    }
    Assert-RemoveIntegrationJsonFields -Object $Document.child -Label 'Install Supervisor child' -Required @('schema_version','pid','process_start_identity','executable_path','argv_sha256','command_line_sha256','command','normalized_argv')
    $childPid = Get-RequiredJsonInt32 -Object $Document.child -Name pid -Label 'Install Supervisor child'
    if ((Get-RequiredJsonInt32 -Object $Document.child -Name schema_version -Label 'Install Supervisor child') -ne 1 -or $childPid -le 0 -or
        $Document.child.process_start_identity -cnotmatch '^[1-9][0-9]{0,18}$' -or
        -not [IO.Path]::IsPathRooted($Document.child.executable_path) -or $Document.child.argv_sha256 -cnotmatch '^[0-9a-f]{64}$' -or
        $Document.child.command_line_sha256 -cnotmatch '^[0-9a-f]{64}$' -or
        -not (Test-RemoveIntegrationPathEqual -Left $Document.child.command -Right $Document.child.executable_path) -or
        $Document.child.normalized_argv -isnot [array] -or $Document.child.normalized_argv.Count -eq 0 -or
        @($Document.child.normalized_argv | Where-Object { $_ -isnot [string] }).Count -ne 0) { throw 'Install Supervisor child identity is malformed.' }
}

function Invoke-InstanceConvergence {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$MarkerPath,
        [Parameter(Mandatory = $true)][ValidateSet("Install", "Upgrade", "Reinstall")][string]$ActionName
    )

    $desiredBefore = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
    $firstInstall = $ActionName -eq 'Install' -and (Test-InstanceFirstInstall -Manifest $Manifest -ProjectRoot $ProjectRoot)
    if ($ActionName -eq "Install" -and $desiredBefore.DesiredState -ne "UNINSTALLED" -and -not $firstInstall) {
        Throw-MaterializerError -Message "Install CodeDB requires a target-bound first Install or a project that is explicitly UNINSTALLED." -ExitCode 4
    }
    if ($ActionName -ne "Install" -and $desiredBefore.DesiredState -eq "UNINSTALLED") {
        Throw-MaterializerError -Message "$ActionName cannot override the project's explicit UNINSTALLED desired state." -ExitCode 4
    }
    $null = Assert-MachinePrerequisiteForAction -Manifest $Manifest -ActionName $ActionName
    $lock = $null
    $candidate = $null
    $candidateAttempt = $null
    $activationCommitted = $false
    $originOperation = [string](Get-Variable -Name OriginatingOperationId -ValueOnly -ErrorAction SilentlyContinue)
    if ([string]::IsNullOrEmpty($originOperation)) { $originOperation = [guid]::NewGuid().ToString('N') }
    $originAction = [string](Get-Variable -Name OriginatingActionId -ValueOnly -ErrorAction SilentlyContinue)
    if ([string]::IsNullOrEmpty($originAction)) { $originAction = $originOperation }
    if ($originAction -cnotmatch '^[0-9a-f]{32}$' -or $originOperation -cnotmatch '^[0-9a-f]{32}$') { throw 'Originating action identity is invalid.' }
    $origin = [ordered]@{
        action = $ActionName.ToUpperInvariant()
        action_id = $originAction
        operation_id = $originOperation
    }
    $generationTransactionRoot = $null
    Set-MaterializerCommandPhase -Phase "PREFLIGHT"
    try {
        $lock = Enter-MaterializerLock -ProjectRoot $ProjectRoot -WaitForExisting -WaitTimeoutMilliseconds 120000
        Invoke-SupervisorHistoryRetention -Manifest $Manifest -ProjectRoot $ProjectRoot -Lock $lock
        $null = Assert-MachinePrerequisiteForAction -Manifest $Manifest -ActionName $ActionName
        $installAdmission = [Environment]::GetEnvironmentVariable('RICE_CODEDB_PROJECT_INSTALL_ADMISSION', 'Process')
        if ($ActionName -eq 'Install' -and -not [string]::IsNullOrEmpty($installAdmission)) {
            $null = Assert-ProjectInstallExecutionAdmission -Manifest $Manifest -ProjectRoot $ProjectRoot -AdmissionPath $installAdmission
        }
        $freshInstallUninstallStateId = if ($ActionName -eq "Install" -and
            $desiredBefore.Present -and
            -not $desiredBefore.Legacy -and
            $desiredBefore.DesiredState -eq "UNINSTALLED" -and
            $desiredBefore.CleanupState -in @("PENDING", "COMPLETE")) {
            $desiredBefore.StateId
        } else {
            $null
        }
        $retainedPreviousInstance = $null
        $supersededContractState = $null
        $activationRecoveryParameters = @{
            Manifest = $Manifest
            ProjectRoot = $ProjectRoot
            StageRoot = $lock.Root
            ActionName = $ActionName
            RetainedPreviousInstance = [ref]$retainedPreviousInstance
            SupersededContractState = [ref]$supersededContractState
        }
        if (-not [string]::IsNullOrWhiteSpace($freshInstallUninstallStateId)) {
            $activationRecoveryParameters.FreshInstallUninstallStateId = $freshInstallUninstallStateId
        }
        $null = Assert-InstanceNextChangeAdmission -Manifest $Manifest -ProjectRoot $ProjectRoot
        $null = Invoke-InstanceActivationContractRecovery @activationRecoveryParameters
        $null = Invoke-InstanceOperationRecovery -ProjectRoot $ProjectRoot -StageRoot $lock.Root -Manifest $Manifest
        $desiredLocked = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
        $pendingInstallHandoff = $null -ne $supersededContractState
        $removalIntent = $null
        if ($ActionName -eq "Install" -and $desiredLocked.CleanupState -eq "PENDING") {
            $removalIntentPath = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$($script:InstanceRemovalIntentsRelativePath)/$($desiredLocked.StateId).json" -Label "fresh Install removal intent"
            if (-not (Test-Path -LiteralPath $removalIntentPath)) {
                throw "Pending fresh Install has no authenticated removal intent."
            }
            $removalIntent = Get-InstanceRemovalIntent -Manifest $Manifest -ProjectRoot $ProjectRoot -StateId $desiredLocked.StateId
        }
        $expectedInstallCleanupState = if ($null -ne $removalIntent) { "PENDING" } else { "COMPLETE" }
        if ($firstInstall -and ($desiredLocked.Present -or -not (Test-InstanceFirstInstall -Manifest $Manifest -ProjectRoot $ProjectRoot))) {
            throw 'First Install evidence changed while waiting for the project operation lock.'
        }
        if ($ActionName -eq "Install" -and -not $firstInstall -and
            ($desiredLocked.DesiredState -ne "UNINSTALLED" -or
             -not $desiredLocked.Present -or
             $desiredLocked.Legacy -or
             $desiredLocked.CleanupState -ne $expectedInstallCleanupState -or
             [string]::IsNullOrWhiteSpace($freshInstallUninstallStateId) -or
             -not [string]::Equals($desiredLocked.StateId, $freshInstallUninstallStateId, [StringComparison]::Ordinal))) {
            throw "Install desired state changed while waiting for the project operation lock."
        }
        if ($ActionName -ne "Install" -and $desiredLocked.DesiredState -eq "UNINSTALLED") {
            throw "$ActionName was cancelled because the project became UNINSTALLED while waiting for the lock."
        }

        $selectedPrevious = Get-InstanceSelectedInstance -Manifest $Manifest -ProjectRoot $ProjectRoot
        if ($pendingInstallHandoff -and $null -ne $selectedPrevious) {
            throw "Pending fresh Install cannot retain an old closure while a current selection exists."
        }
        $previous = if ($null -ne $retainedPreviousInstance) { $retainedPreviousInstance } else { $selectedPrevious }
        if ($ActionName -eq "Upgrade" -and $null -ne $previous -and
            [string]::Equals([string]$previous.GenerationDisposition, "CURRENT", [StringComparison]::Ordinal) -and
            (Get-RequiredJsonInt32 -Object $previous.Manifest -Name "payload_sequence" -Label "current instance manifest") -eq $Manifest.PayloadSequence) {
            $currentReadiness = Get-InstanceCurrentReadiness -Manifest $Manifest -ProjectRoot $ProjectRoot -CurrentInstance $previous -LiveProbe
            if ($currentReadiness.Ready) {
                $cleanupState = $desiredLocked.CleanupState
                if ($cleanupState -eq "PENDING") {
                    Invoke-TestAutomaticCleanupStateCapturedSignal
                    $cleanupState = Get-CombinedInstanceCleanupState `
                        -ProjectRoot $ProjectRoot `
                        -Manifest $Manifest `
                        -Lock $lock `
                        -MarkerPath $MarkerPath `
                        -CurrentInstance $previous `
                        -PerformCleanup
                    if ($desiredLocked.CleanupState -ne $cleanupState) {
                        Update-InstanceDesiredCleanupState `
                            -ProjectRoot $ProjectRoot `
                            -Lock $lock `
                            -DesiredState "INSTALLED" `
                            -StateId $desiredLocked.StateId `
                            -CleanupState $cleanupState
                    }
                }
                Write-Host "[PRODUCT_LAYER INSTALLED] CURRENT"
                Write-Host "[PRODUCT_LAYER CONFIGURED] CURRENT"
                Write-Host "[PRODUCT_LAYER MCP_AVAILABLE] CURRENT"
                Write-Host "[PRODUCT_STATE] READY"
                Write-Host "[RESULT] READY"
                Write-Host "[CLEANUP_STATE] $cleanupState"
                $nextAction = if ($cleanupState -eq "PENDING") {
                    "No action is required; the retired instance will be cleaned after authenticated holders drain."
                } else {
                    "No action required."
                }
                Set-MaterializerCommandOutcome -Outcome "CONVERGED" -ReasonCode "INSTANCE_CURRENT" -CleanupState $cleanupState -NextAction $nextAction
                return
            }
            Write-Host "[CONVERGENCE] Current instance requires replacement: $($currentReadiness.Reason)"
        }

        if ($null -ne $previous) {
            $null = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $previous.InstanceRoot
        }
        $null = Assert-InstancePreflight `
            -Manifest $Manifest `
            -ProjectRoot $ProjectRoot `
            -MarkerPath $MarkerPath `
            -PreviousInstance $previous `
            -RemovalIntent $removalIntent `
            -ActionName $ActionName
        $nextChangeFingerprint = Assert-InstanceNextChangeAdmission -Manifest $Manifest -ProjectRoot $ProjectRoot
        $generationTransactionRoot = Join-Path $lock.Root ("instance-generation-$([guid]::NewGuid().ToString('N'))")
        New-Item -ItemType Directory -Path $generationTransactionRoot | Out-Null
        $generationMutated = $false
        $generationRoot = Publish-ImmutableGeneration `
            -Manifest $Manifest `
            -ProjectRoot $ProjectRoot `
            -TransactionRoot $generationTransactionRoot `
            -RepairPayloadRoot $null `
            -MutationOccurred ([ref]$generationMutated)

        Set-MaterializerCommandPhase -Phase "CANDIDATE"
        $candidate = New-VerifiedInstanceCandidate -Manifest $Manifest -ProjectRoot $ProjectRoot -GenerationRoot $generationRoot -PreviousInstance $previous -OriginatingAction $origin -StageRoot $generationTransactionRoot -CandidateAttempt ([ref]$candidateAttempt)
        $previousLastKnownGood = Get-ValidatedCurrentInstance `
            -Manifest $Manifest `
            -ProjectRoot $ProjectRoot `
            -LastKnownGood `
            -AllowMissing
        if ($ActionName -eq "Install") {
            Invoke-TestInstallAfterRepairHandshake
        }
        if ($pendingInstallHandoff) {
            $desiredBeforeActivation = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
            if (-not $desiredBeforeActivation.Present -or
                $desiredBeforeActivation.Legacy -or
                $desiredBeforeActivation.DesiredState -ne "UNINSTALLED" -or
                $desiredBeforeActivation.CleanupState -ne "PENDING" -or
                -not [string]::Equals($desiredBeforeActivation.StateId, $freshInstallUninstallStateId, [StringComparison]::Ordinal)) {
                throw "Pending fresh Install state changed before activation."
            }
            $contractBeforeActivation = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot
            if ($null -eq $contractBeforeActivation -or
                $contractBeforeActivation.Operation.Phase -ne "COMMITTED" -or
                $null -ne $contractBeforeActivation.RetirementIntent -or
                -not [string]::Equals($contractBeforeActivation.Activation.Sha256, $supersededContractState.Activation.Sha256, [StringComparison]::Ordinal) -or
                -not [string]::Equals($contractBeforeActivation.Operation.Sha256, $supersededContractState.Operation.Sha256, [StringComparison]::Ordinal)) {
                throw "Pending fresh Install committed activation authority changed before handoff."
            }
            $currentBeforeActivation = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing
            $lastKnownGoodBeforeActivation = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -LastKnownGood -AllowMissing
            if ($null -ne $currentBeforeActivation -or $null -ne $lastKnownGoodBeforeActivation) {
                throw "Pending fresh Install selection changed before activation."
            }
            if ($null -ne $removalIntent) {
                $null = Get-InstanceRemovalIntent -Manifest $Manifest -ProjectRoot $ProjectRoot -StateId $freshInstallUninstallStateId
                if ([string]$removalIntent.Document.retained_instance_id -cne [string]$contractBeforeActivation.Operation.Candidate.instance_id -or
                    [string]$removalIntent.Document.activation_sha256 -cne [string]$contractBeforeActivation.Activation.Sha256 -or
                    [string]$removalIntent.Document.activation_operation_sha256 -cne [string]$contractBeforeActivation.Operation.Sha256) {
                    throw "Pending fresh Install removal intent changed before activation."
                }
            } elseif ($null -ne $retainedPreviousInstance) {
                $retainedBeforeActivation = Get-ValidatedRetiredInstance `
                    -ProjectRoot $ProjectRoot `
                    -Manifest $Manifest `
                    -InstanceRoot $retainedPreviousInstance.InstanceRoot
                $retainedBeforeActivation | Add-Member -NotePropertyName InstanceRelativePath -NotePropertyValue $retainedPreviousInstance.InstanceRelativePath
                $retainedBeforeActivation | Add-Member -NotePropertyName ManifestSha256 -NotePropertyValue (Get-FileSha256 -Path $retainedBeforeActivation.ManifestPath)
                $retainedEvidenceBeforeActivation = New-InstanceActivationSelectionEvidence -Instance $retainedBeforeActivation -Context $contractBeforeActivation.Context
                if (-not (Test-InstanceActivationEvidenceEqual -Left $retainedEvidenceBeforeActivation -Right $contractBeforeActivation.Operation.Candidate)) {
                    throw "Pending fresh Install retained closure changed before activation."
                }
            } else {
                $absentInstanceRoot = Get-InstanceProjectPath `
                    -ProjectRoot $ProjectRoot `
                    -RelativePath "$($script:InstancesRelativePath)/$($contractBeforeActivation.Operation.Candidate.instance_id)" `
                    -Label "absent retired committed instance root"
                $absentInstanceItem = $null
                try {
                    $absentInstanceItem = Get-Item -LiteralPath $absentInstanceRoot -Force -ErrorAction Stop
                } catch [System.Management.Automation.ItemNotFoundException] {
                    $absentInstanceItem = $null
                } catch {
                    throw "Pending fresh Install could not recheck the absent instance path: $($_.Exception.Message)"
                }
                if ($null -ne $absentInstanceItem) {
                    throw "Pending fresh Install absent instance variant changed before activation."
                }
            }
            Remove-InstanceActivationContractAttempt -ContractState $contractBeforeActivation
        }
        Set-MaterializerCommandPhase -Phase "ACTIVATION"
        $verification = {
            $selected = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot
            if (-not [string]::Equals([string]$selected.GenerationDisposition, "CURRENT", [StringComparison]::Ordinal) -or
                -not [string]::Equals($selected.InstanceId, $candidate.InstanceId, [StringComparison]::Ordinal)) {
                throw "Activated current-instance pointer did not select the verified candidate."
            }
            $mcpVerification = Get-RepairMcpConfigPlan -ProjectRoot $ProjectRoot
            if (-not $mcpVerification.Current) { throw "Activated project MCP registration did not select the stable instance wrapper." }
            $stateVerification = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
            if ($stateVerification.DesiredState -ne "INSTALLED") { throw "Activated desired state is not INSTALLED." }
        }.GetNewClosure()
        $activation = Publish-InstanceActivationTransaction `
            -Manifest $Manifest `
            -ProjectRoot $ProjectRoot `
            -Candidate $candidate `
            -PreviousInstance $previous `
            -PreviousLastKnownGood $previousLastKnownGood `
            -ActionName $ActionName `
            -StageRoot $lock.Root `
            -UninstallStateId $(if ($ActionName -eq "Install") { $desiredLocked.StateId } else { $null }) `
            -VerifyBeforeMutation {
                $null = Assert-InstanceNextChangeAdmission -Manifest $Manifest -ProjectRoot $ProjectRoot -Candidate $candidate -ExpectedFingerprint $nextChangeFingerprint
            }.GetNewClosure() `
            -VerifyBeforeCommit $verification

        $activationCommitted = $true
        Set-MaterializerCommandPhase -Phase 'ACTIVATED_HANDOFF'
        # A pre-commit candidate owner cannot silently become an activated
        # owner: it has no activation epoch. Release only this operation's
        # authenticated normal owner, then start it with committed binding.
        # Failures below retain the committed activation in the existing catch.
        $activatedLifecycle = $candidate.LifecycleId
        $activatedHandoff = 'normal_ready'
        Complete-InstanceCandidateWatchHandoff -Manifest $Manifest `
            -ProjectRoot $ProjectRoot -InstanceRoot $candidate.InstanceRoot -GenerationRoot $candidate.GenerationRoot `
            -LifecycleId ([ref]$activatedLifecycle) -HandoffState ([ref]$activatedHandoff)
        Write-Host '[PHASE ACTIVATED_HANDOFF] READY - committed instance binding and activation epoch admitted by a new normal owner.'
        Set-MaterializerCommandPhase -Phase 'MCP_AVAILABLE'
        Invoke-InstanceStableEntryProbe -ProjectRoot $ProjectRoot

        $cleanupState = "PENDING"
        $requestedExitCodeBeforeCleanup = $script:RequestedExitCode
        try {
            $cleanupState = Get-CombinedInstanceCleanupState `
                -ProjectRoot $ProjectRoot `
                -Manifest $Manifest `
                -Lock $lock `
                -MarkerPath $MarkerPath `
                -CurrentInstance $candidate `
                -PerformCleanup
            $desiredAfterActivation = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
            if ($desiredAfterActivation.CleanupState -ne $cleanupState) {
                Update-InstanceDesiredCleanupState `
                    -ProjectRoot $ProjectRoot `
                    -Lock $lock `
                    -DesiredState "INSTALLED" `
                    -StateId $activation.StateId `
                    -CleanupState $cleanupState
            }
        } catch {
            $script:RequestedExitCode = $requestedExitCodeBeforeCleanup
            $cleanupState = "PENDING"
            Write-Warning "Post-activation cleanup remains pending: $($_.Exception.Message)"
        }
        $outcome = switch ($ActionName) { "Install" { "INSTALLED" }; "Reinstall" { "REINSTALLED" }; default { "UPGRADED" } }
        Write-Host "[PRODUCT_LAYER INSTALLED] CURRENT"
        Write-Host "[PRODUCT_LAYER CONFIGURED] CURRENT"
        Write-Host "[PRODUCT_LAYER MCP_AVAILABLE] CURRENT"
        Write-Host "[PRODUCT_STATE] READY"
        Write-Host "[RESULT] $outcome"
        Write-Host "[INSTANCE] $($candidate.InstanceId)"
        Write-Host "[CLEANUP_STATE] $cleanupState"
        $nextAction = if ($cleanupState -eq "PENDING") {
            "Start a new Codex task so it reads the selected project instance; maintenance convergence will recheck authenticated holders and retry retired cleanup."
        } else {
            "Start a new Codex task so it reads the selected project instance."
        }
        Write-Host "[NEXT] $nextAction"
        Set-MaterializerCommandPhase -Phase "COMPLETE"
        Set-MaterializerCommandOutcome -Outcome $outcome -ReasonCode "INSTANCE_ACTIVATED" -CleanupState $cleanupState -NextAction $nextAction
    } catch {
        $originalError = $_.Exception
        if (-not $activationCommitted -and $null -ne $candidate) {
            $current = $null
            $currentKnown = $false
            try {
                $current = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing
                $currentKnown = $true
            } catch {
                Write-Warning "Candidate cleanup retained the instance because current selection could not be validated: $($_.Exception.Message)"
            }
            if ($currentKnown -and ($null -eq $current -or -not [string]::Equals($current.InstanceId, $candidate.InstanceId, [StringComparison]::Ordinal))) {
                $stopSucceeded = $PocFixture
                if (-not $PocFixture) {
                    try {
                        $manager = Join-Path $candidate.GenerationRoot "scripts\manage-codedb-project-watch.ps1"
                        $null = Invoke-InstancePowerShellScript -Manifest $Manifest -ScriptPath $manager -ProjectRoot $ProjectRoot -InstanceRoot $candidate.InstanceRoot -Arguments @("-Action", "Stop", "-ExpectedLifecycleId", $candidate.LifecycleId, "-CandidateRelease") -TimeoutMilliseconds 30000
                        $stopSucceeded = $true
                    } catch {
                        Write-Warning "Candidate-owned watcher cleanup remains pending after activation failure: $($_.Exception.Message)"
                    }
                }
                if ($stopSucceeded) {
                    try {
                        $evidence = Get-ValidatedRetiredInstance -ProjectRoot $ProjectRoot -Manifest $Manifest -InstanceRoot $candidate.InstanceRoot
                        $null = Remove-ValidatedRetiredInstance -Evidence $evidence -ProjectRoot $ProjectRoot -Manifest $Manifest
                    } catch {
                        Write-Warning "Candidate instance remains pending after activation failure: $($_.Exception.Message)"
                    }
                }
            }
        }
        $rollbackUnproven = $originalError.Message.IndexOf(
            "rollback was not proven",
            [StringComparison]::OrdinalIgnoreCase) -ge 0
        $reasonCode = if ($activationCommitted -and $script:CommandPhase -ceq 'ACTIVATED_HANDOFF') {
            'INSTANCE_ACTIVATED_HANDOFF_FAILED'
        } elseif ($activationCommitted) {
            'INSTANCE_STABLE_ENTRY_FAILED'
        } elseif ($originalError.Data['InstanceExecutionObservationIncomplete']) {
            'INSTANCE_EXECUTION_OBSERVATION_INCOMPLETE'
        } elseif ($rollbackUnproven) {
            "INSTANCE_ROLLBACK_UNPROVEN"
        } elseif ($script:CommandPhase -eq "CANDIDATE") {
            "INSTANCE_CANDIDATE_FAILED"
        } elseif ($script:CommandPhase -eq "ACTIVATION") {
            "INSTANCE_ACTIVATION_FAILED"
        } else {
            "INSTANCE_CONVERGENCE_FAILED"
        }
        $cleanupState = if ($activationCommitted) { 'PENDING' } else { Get-InstanceCandidateCleanupState -Attempt $candidateAttempt -Error $originalError }
        Set-MaterializerCommandOutcome `
            -Outcome "BLOCKED" `
            -ReasonCode $reasonCode `
            -CleanupState $cleanupState `
            -NextAction "Review the original failure and retained or unknown candidate effects before another confirmed project change; no automatic replay is authorized."
        if ($script:RequestedExitCode -ne 0) { throw $originalError }
        $failureDetail = if ($activationCommitted) {
            "Instance $ActionName activation is COMMITTED but phase $($script:CommandPhase) failed; selected instance and effects are retained. $($originalError.Message)"
        } else { "Instance $ActionName failed without selecting an unverified candidate. $($originalError.Message)" }
        Throw-MaterializerError `
            -Message $failureDetail `
            -ExitCode $(if ($rollbackUnproven) { 7 } else { 6 })
    } finally {
        if ($null -ne $generationTransactionRoot) { Remove-Item -LiteralPath $generationTransactionRoot -Recurse -Force -ErrorAction SilentlyContinue }
        Exit-MaterializerLock -Lock $lock
    }
}

function Get-CurrentProjectRemovalAuthority {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [switch]$AllowNoNewCandidate
    )

    $desired = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
    if ($desired.DesiredState -cnotin @('INSTALLED', 'UNINSTALLED')) { throw 'Current project uninstall desired state is invalid.' }
    $selected = Get-InstanceSelectedInstance -Manifest $Manifest -ProjectRoot $ProjectRoot
    if ($null -eq $selected) {
        return Get-FailedPreparationRemovalAuthority -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowNone:$AllowNoNewCandidate
    }
    if ($desired.DesiredState -cne 'INSTALLED') { throw 'Uninstalled desired state conflicts with selected authority.' }
    $activation = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot
    $selectedEvidence = if ($null -eq $activation) { $null } else {
        New-InstanceActivationSelectionEvidence -Instance $selected -Context $activation.Context
    }
    if ($null -eq $activation -or
        $activation.Operation.Phase -cne "COMMITTED" -or
        $activation.Activation.Phase -cne "COMMITTED" -or
        -not (Test-InstanceActivationEvidenceEqual -Left $activation.Operation.Candidate -Right $selectedEvidence) -or
        -not (Test-InstanceActivationEvidenceEqual -Left $activation.Activation.Current -Right $selectedEvidence)) {
        throw "Uninstall requires committed activation authority for the selected instance."
    }
    $null = Get-RepairMcpConfigPlan -ProjectRoot $ProjectRoot -RemoveManagedKeys -UninstallStateId ([guid]::Empty.ToString("N"))
    return [pscustomobject]@{ Kind = 'INSTALLED'; Selection = $selected; ActivationState = $activation }
}

function Invoke-InstanceUninstall {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$MarkerPath,
        [switch]$AutomaticCleanup
    )

    $lock = $null
    $automaticStateId = $null
    Set-MaterializerCommandPhase -Phase "PREFLIGHT"
    try {
        if ($AutomaticCleanup) {
            $automaticState = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
            if ($automaticState.DesiredState -ne "UNINSTALLED" -or $automaticState.CleanupState -ne "PENDING") {
                Write-Host "[SKIPPED] Automatic uninstall cleanup is not pending."
                Set-MaterializerCommandPhase -Phase "COMPLETE"
                Set-MaterializerCommandOutcome -Outcome "SKIPPED" -ReasonCode "DESIRED_STATE_CURRENT" -CleanupState $automaticState.CleanupState -NextAction "No action required."
                return
            }
            $automaticStateId = $automaticState.StateId
            Invoke-TestAutomaticCleanupStateCapturedSignal
        }
        $lock = Enter-MaterializerLock -ProjectRoot $ProjectRoot -WaitForExisting -WaitTimeoutMilliseconds 120000
        Invoke-SupervisorHistoryRetention -Manifest $Manifest -ProjectRoot $ProjectRoot -Lock $lock
        $initialDesired = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
        $initialAuthority = if ($initialDesired.DesiredState -eq 'INSTALLED' -or -not $AutomaticCleanup) { Get-CurrentProjectRemovalAuthority -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowNoNewCandidate:($initialDesired.DesiredState -eq 'UNINSTALLED') } else { $null }
        $failedAuthority = if ($null -ne $initialAuthority -and $initialAuthority.Kind -ceq 'FAILED_PREPARATION') { $initialAuthority } else { $null }
        $null = Assert-InstanceNextChangeAdmission -Manifest $Manifest -ProjectRoot $ProjectRoot -FailedPreparationAuthority $failedAuthority
        $null = Invoke-InstanceOperationRecovery -ProjectRoot $ProjectRoot -StageRoot $lock.Root -Manifest $Manifest
        $desiredBefore = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
        $currentRemovalAuthority = if ($desiredBefore.DesiredState -eq "INSTALLED" -or -not $AutomaticCleanup) {
            Get-CurrentProjectRemovalAuthority -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowNoNewCandidate:($desiredBefore.DesiredState -eq 'UNINSTALLED')
        } else { $null }
        $previous = if ($null -eq $currentRemovalAuthority) { $null } else { $currentRemovalAuthority.Selection }
        $failedAuthority = if ($null -ne $currentRemovalAuthority -and $currentRemovalAuthority.Kind -ceq 'FAILED_PREPARATION') { $currentRemovalAuthority } else { $null }
        $nextChangeFingerprint = Assert-InstanceNextChangeAdmission -Manifest $Manifest -ProjectRoot $ProjectRoot -FailedPreparationAuthority $failedAuthority
        $recoveryActionVariable = Get-Variable -Name RetainedCandidateActionId -ErrorAction SilentlyContinue
        $recoveryActionId = if ($null -eq $recoveryActionVariable) { '' } else { [string]$recoveryActionVariable.Value }
        if (-not $AutomaticCleanup -and $null -ne $failedAuthority -and
            (@(Get-InstanceRemovalIntents -Manifest $Manifest -ProjectRoot $ProjectRoot).Count -gt 0 -or $recoveryActionId -ne '')) {
            if ($recoveryActionId -eq '') { throw 'Successive failed candidate retention requires explicit original INSTALL recovery confirmation.' }
            $originalRecovery = Get-FailedCandidateActionEvidence -ProjectRoot $ProjectRoot -Candidate $failedAuthority.Evidence -ActionId $recoveryActionId
            $null = Get-FailedCandidateProcessProof -Evidence $originalRecovery -ProjectRoot $ProjectRoot
        }
        # Explicit completion after intent commit publishes only the disposition.
        # It does not repeat Install or mutate/replace an earlier intent.
        if (-not $AutomaticCleanup -and $null -eq $failedAuthority -and $recoveryActionId -ne '') {
            $matches = @()
            foreach ($boundIntent in @(Get-InstanceRemovalIntents -Manifest $Manifest -ProjectRoot $ProjectRoot)) {
                if ($boundIntent.Document.schema_version -ne 2) { continue }
                $boundRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$($script:InstancesRelativePath)/$($boundIntent.InstanceId)" -Label 'retained candidate completion'
                $boundCandidate = Get-ValidatedRetiredInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceRoot $boundRoot -AllowProvisioning -FailedPreparation
                if ($boundCandidate.Manifest.originating_action.action_id -ceq $recoveryActionId) { $matches += [pscustomobject]@{Intent=$boundIntent;Candidate=$boundCandidate} }
            }
            if ($matches.Count -ne 1) { throw 'Explicit failed candidate completion has no unique retained candidate.' }
            Publish-FailedCandidateEffectsRetained -Manifest $Manifest -ProjectRoot $ProjectRoot -Candidate $matches[0].Candidate -ActionId $recoveryActionId -StateId $matches[0].Intent.Document.state_id
            Set-MaterializerCommandPhase -Phase 'COMPLETE'
            Set-MaterializerCommandOutcome -Outcome 'UNINSTALLED' -ReasonCode 'FAILED_CANDIDATE_EFFECTS_RETAINED' -CleanupState 'PENDING' -NextAction 'The original INSTALL remains failed/unknown. A separately confirmed fresh Install may create a distinct candidate.'
            return
        }
        if ($AutomaticCleanup -and
            ($desiredBefore.DesiredState -ne "UNINSTALLED" -or
             $desiredBefore.CleanupState -ne "PENDING" -or
             -not [string]::Equals($desiredBefore.StateId, $automaticStateId, [StringComparison]::Ordinal))) {
            Write-Host "[SKIPPED] Automatic uninstall cleanup became obsolete while waiting for the materializer lock."
            Set-MaterializerCommandPhase -Phase "COMPLETE"
            Set-MaterializerCommandOutcome -Outcome "SKIPPED" -ReasonCode "DESIRED_STATE_CHANGED" -CleanupState "COMPLETE" -NextAction "No action required."
            return
        }
        if ($desiredBefore.DesiredState -eq "UNINSTALLED" -and $null -eq $previous -and $null -eq $failedAuthority) {
            # A repeated logical uninstall is observationally idempotent. The
            # first accepted operation owns cleanup disposition; a later click
            # must not retrigger physical cleanup or touch retained content.
            $cleanupState = [string]$desiredBefore.CleanupState
            if ($AutomaticCleanup) {
                Invoke-TestUninstallAfterMcpHandshake
                $cleanupState = Get-InstanceUninstallCleanupState `
                    -ProjectRoot $ProjectRoot `
                    -Manifest $Manifest `
                    -Lock $lock `
                    -MarkerPath $MarkerPath `
                    -PerformCleanup
                if ($desiredBefore.CleanupState -ne $cleanupState) {
                    Update-InstanceDesiredCleanupState -ProjectRoot $ProjectRoot -Lock $lock -DesiredState "UNINSTALLED" -StateId $desiredBefore.StateId -CleanupState $cleanupState
                }
            }
            $nextAction = if ($cleanupState -eq "PENDING") {
                "The prior instance remains inert and pending; use Install CodeDB to create a fresh integration."
            } else {
                "Use Install CodeDB when this project should be integrated again."
            }
            Write-Host "[RESULT] UNINSTALLED"
            Write-Host "[CLEANUP_STATE] $cleanupState"
            if ($cleanupState -eq "PENDING") {
                Write-Host "[RETAINED] Cleanup remains pending; no external MCP process was stopped."
            }
            Write-Host "[NEXT] $nextAction"
            Set-MaterializerCommandPhase -Phase "COMPLETE"
            Set-MaterializerCommandOutcome -Outcome "UNINSTALLED" -ReasonCode "LOGICAL_UNINSTALL_CURRENT" -CleanupState $cleanupState -NextAction $nextAction
            return
        }

        $operationId = [guid]::NewGuid().ToString("N")
        $operationRoot = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath "$($script:InstanceOperationsRelativePath)/operation-$operationId" -Label "uninstall operation root"
        New-Item -ItemType Directory -Force -Path $operationRoot | Out-Null
        $entries = New-Object System.Collections.Generic.List[object]
        $stateId = if ($desiredBefore.StateId -match '^[0-9a-f]{32}$') { $desiredBefore.StateId } else { [guid]::NewGuid().ToString("N") }
        if ($null -ne $failedAuthority) {
            $stateId = $operationId
            $removalIntent = New-FailedPreparationRemovalIntentDocument -ProjectRoot $ProjectRoot -StateId $stateId -Authority $failedAuthority
            $intentBytes = [Text.UTF8Encoding]::new($false).GetBytes((ConvertTo-InstanceJsonText -Value $removalIntent))
            Add-InstanceTransactionEntryIfNeeded -Entries $entries -ProjectRoot $ProjectRoot -OperationRoot $operationRoot -Target "$($script:InstanceRemovalIntentsRelativePath)/$stateId.json" -Mutation 'Write' -DesiredBytes $intentBytes
        }
        if ($null -ne $previous) {
            $activation = $currentRemovalAuthority.ActivationState
            $removalIntent = New-InstanceRemovalIntentDocument `
                -ProjectRoot $ProjectRoot `
                -StateId $stateId `
                -AuthorityFingerprint ([string]$activation.Activation.Sha256) `
                -SelectionSha256 (Get-TextSha256 -Text $previous.SelectionText) `
                -ActivationSha256 ([string]$activation.Activation.Sha256) `
                -ActivationOperationSha256 ([string]$activation.Operation.Sha256) `
                -InstanceId $previous.InstanceId `
                -InstanceManifestSha256 $previous.ManifestSha256 `
                -GenerationId ([string]$previous.Manifest.generation_id) `
                -GenerationManifestSha256 ([string]$previous.Manifest.generation_manifest_sha256) `
                -WrapperSha256 ([string]$previous.Generation.StableWrapperSha256)
            $intentBytes = [Text.UTF8Encoding]::new($false).GetBytes((ConvertTo-InstanceJsonText -Value $removalIntent))
            Add-InstanceTransactionEntryIfNeeded -Entries $entries -ProjectRoot $ProjectRoot -OperationRoot $operationRoot -Target "$($script:InstanceRemovalIntentsRelativePath)/$stateId.json" -Mutation "Write" -DesiredBytes $intentBytes
        }
        Add-ProjectRemovalDeactivationEntries -Entries $entries -ProjectRoot $ProjectRoot -OperationRoot $operationRoot -StateId $stateId -PublishDesiredLast:($null -ne $failedAuthority)
        Set-MaterializerCommandPhase -Phase "ACTIVATION"
        $currentSelectionPath = ConvertTo-AbsoluteChildPath -Root $ProjectRoot -RelativePath $script:InstanceCurrentRelativePath -Label "current instance selection"
        $verification = {
            if (Test-Path -LiteralPath $currentSelectionPath) { throw "Logical Uninstall did not remove current instance selection." }
            $mcpVerification = Get-RepairMcpConfigPlan `
                -ProjectRoot $ProjectRoot `
                -RemoveManagedKeys `
                -UninstallStateId $stateId
            if (-not $mcpVerification.Current) { throw "Logical Uninstall did not disable the project MCP registration." }
            $stateVerification = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
            if ($stateVerification.DesiredState -ne "UNINSTALLED") { throw "Logical Uninstall did not publish UNINSTALLED desired state." }
        }.GetNewClosure()
        $verifyBeforeMutation = {
            $null = Assert-InstanceNextChangeAdmission -Manifest $Manifest -ProjectRoot $ProjectRoot -ExpectedFingerprint $nextChangeFingerprint -FailedPreparationAuthority $failedAuthority
        }.GetNewClosure()
        $effectBoundary = if ($null -ne $failedAuthority) {
            # The same snapshot and holder proof guard every publication, including
            # the last desired-state write; no readiness/worker script is called.
            $parsedIntent = ConvertFrom-StrictJsonText -Text (ConvertTo-InstanceJsonText -Value $removalIntent) -Label 'emitted failed preparation intent'
            {
                Assert-FailedPreparationEffects -ProjectRoot $ProjectRoot -Document $parsedIntent -Manifest $Manifest
                $null = Assert-FailedPreparationWrapper -ProjectRoot $ProjectRoot -Document $parsedIntent
            }.GetNewClosure()
        } else { $null }
        Publish-InstanceOperation -ProjectRoot $ProjectRoot -ActionName "Uninstall" -CandidateInstanceId $operationId -Entries $entries.ToArray() -StageRoot $lock.Root -OperationRoot $operationRoot -VerifyBeforeMutation $verifyBeforeMutation -VerifyBeforeCommit $verification -VerifyEffectBoundary $effectBoundary -OperationId $operationId
        if ($null -ne $failedAuthority -and $recoveryActionId -ne '') {
                Publish-FailedCandidateEffectsRetained -Manifest $Manifest -ProjectRoot $ProjectRoot -Candidate $failedAuthority.Evidence -ActionId $recoveryActionId -StateId $stateId
            # Retention is an inert current-effects disposition, not cleanup.
            Set-MaterializerCommandPhase -Phase 'COMPLETE'
            Set-MaterializerCommandOutcome -Outcome 'UNINSTALLED' -ReasonCode 'FAILED_CANDIDATE_EFFECTS_RETAINED' -CleanupState 'PENDING' -NextAction 'The failed candidate remains retained. Use separately confirmed Install to create a distinct candidate.'
            return
        }
        Invoke-TestUninstallAfterMcpHandshake
        $cleanupState = Get-InstanceUninstallCleanupState `
            -ProjectRoot $ProjectRoot `
            -Manifest $Manifest `
            -Lock $lock `
            -MarkerPath $MarkerPath `
            -PerformCleanup
        Update-InstanceDesiredCleanupState -ProjectRoot $ProjectRoot -Lock $lock -DesiredState "UNINSTALLED" -StateId $stateId -CleanupState $cleanupState
        $nextAction = if ($cleanupState -eq "PENDING") {
            "The prior instance remains inert and pending; use Install CodeDB to create a fresh integration."
        } else {
            "Use Install CodeDB when this project should be integrated again."
        }
        Write-Host "[RESULT] UNINSTALLED"
        Write-Host "[CLEANUP_STATE] $cleanupState"
        if ($cleanupState -eq "PENDING") {
            Write-Host "[RETAINED] Cleanup remains pending; no external MCP process was stopped."
        }
        Write-Host "[NEXT] $nextAction"
        Set-MaterializerCommandPhase -Phase "COMPLETE"
        Set-MaterializerCommandOutcome -Outcome "UNINSTALLED" -ReasonCode "LOGICAL_UNINSTALL_COMPLETE" -CleanupState $cleanupState -NextAction $nextAction
    } finally {
        Exit-MaterializerLock -Lock $lock
    }
}

function Get-InstanceCleanupSchedulingInputs {
    param([string]$ProjectRoot, $Manifest)

    # Only stable control inputs and subject inventories: never lease heartbeat
    # contents, runtime logs, credentials, or recursive payload hashing.
    $paths = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($relative in @($script:InstanceCurrentRelativePath, $script:InstanceLastKnownGoodRelativePath,
            $script:InstanceDesiredStateRelativePath, $script:InstanceOperationRelativePath,
            $script:MarkerRelativePath, $script:CurrentPointerRelativePath, $script:LastKnownGoodPointerRelativePath)) {
        $null = $paths.Add($relative)
    }
    $contract = "$($script:InstanceContractNamespaceRelativePath)/$($Manifest.ControlContract.Id)/v$($Manifest.ControlContract.Version)"
    foreach ($relative in @("$contract/activation.json", "$contract/operation.json")) { $null = $paths.Add($relative) }
    $collections = @($script:InstanceRemovalIntentsRelativePath, $script:InstanceRetiredRelativePath,
        "$contract/retirements", "$contract/operations", $script:InstancesRelativePath,
        'AIWork/.runtime/codedb/host/generations')
    foreach ($relative in $collections) {
        $null = $paths.Add($relative)
        $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $relative -Label 'cleanup scheduling collection'
        if (Test-Path -LiteralPath $path -PathType Container) {
            Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label 'cleanup scheduling collection'
            foreach ($entry in @(Get-ChildItem -LiteralPath $path -Force -ErrorAction Stop)) {
                Assert-NoReparsePoint -Path $entry.FullName -Root $ProjectRoot -Label 'cleanup scheduling subject'
                if ($relative -eq $script:InstancesRelativePath -and $entry.PSIsContainer) {
                    $null = $paths.Add("$relative/$($entry.Name)/instance.json")
                } elseif ($relative -eq 'AIWork/.runtime/codedb/host/generations' -and $entry.PSIsContainer) {
                    $null = $paths.Add("$relative/$($entry.Name)/generation-manifest.json")
                } elseif (-not $entry.PSIsContainer) { $null = $paths.Add("$relative/$($entry.Name)") }
            }
        }
    }
    foreach ($file in $Manifest.Files) {
        if ($file.Target.StartsWith($script:TargetPrefix, [StringComparison]::OrdinalIgnoreCase) -and
            $file.Target -cnotin @(Get-InstanceBootstrapTargets)) { $null = $paths.Add([string]$file.Target) }
    }
    foreach ($relative in $Manifest.RetiredTargets) {
        if ($relative.StartsWith($script:TargetPrefix, [StringComparison]::OrdinalIgnoreCase)) { $null = $paths.Add([string]$relative) }
    }
    if ($paths.Count -gt 512) { throw 'Cleanup scheduling input bound exceeded.' }
    $records = [Collections.Generic.List[object]]::new()
    $records.Add([ordered]@{
        path = '$package'; kind = 'identity';
        value = "$($Manifest.GenerationId)|$($Manifest.RuntimeContractSha256)|$($Manifest.PackageVersion)"
    })
    foreach ($relative in @($paths | Sort-Object -CaseSensitive)) {
        $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $relative -Label 'cleanup scheduling input'
        Assert-NoReparsePoint -Path $path -Root $ProjectRoot -Label 'cleanup scheduling input'
        $kind = 'missing'; $value = ''
        if (Test-Path -LiteralPath $path -PathType Container) {
            $kind = 'directory'
            $names = [Collections.Generic.List[string]]::new()
            foreach ($entry in @(Get-ChildItem -LiteralPath $path -Force -ErrorAction Stop)) {
                Assert-NoReparsePoint -Path $entry.FullName -Root $ProjectRoot -Label 'cleanup scheduling entry'
                if ($entry.Name.IndexOfAny([char[]]"`r`n") -ge 0) { throw 'Invalid cleanup subject name.' }
                $names.Add($(if ($entry.PSIsContainer) { 'D:' } else { 'F:' }) + $entry.Name)
            }
            if ($names.Count -gt 512) { throw 'Cleanup scheduling inventory bound exceeded.' }
            $names.Sort([StringComparer]::Ordinal)
            # Empty directory inventories are valid and must still produce a
            # deterministic digest. Get-TextSha256 rejects an empty mandatory
            # string parameter, while Get-BytesSha256 explicitly allows an
            # empty byte array and preserves the same UTF-8 text digest.
            $inventoryText = [string]($names -join "`n")
            $value = Get-BytesSha256 -Bytes ([Text.Encoding]::UTF8.GetBytes($inventoryText))
        } elseif (Test-Path -LiteralPath $path -PathType Leaf) {
            if ((Get-Item -LiteralPath $path).Length -gt 1048576) { throw 'Cleanup scheduling file bound exceeded.' }
            $kind = 'file'
            # Bind exact control documents; for payload cleanup targets, the
            # subject inventory only needs membership/presence and package
            # identity above already binds their immutable source.
            if (($relative.StartsWith($script:InstanceControlRelativePath + '/', [StringComparison]::Ordinal) -or
                 $relative -eq $script:CurrentPointerRelativePath -or
                 $relative -eq $script:LastKnownGoodPointerRelativePath)) {
                $value = Get-FileSha256 -Path $path
            } else {
                $value = 'present'
            }
        }
        $records.Add([ordered]@{ path = $relative; kind = $kind; value = $value })
    }
    return $records.ToArray()
}

function Get-InstanceCleanupSchedulingDisposition {
    param([string]$ProjectRoot, $Manifest, $CurrentInstance)

    # Observation only. Mutation functions retain their own authority and holder
    # checks. In particular, a removal intent never grants automatic retirement.
    $contract = Get-InstanceActivationContractState -Manifest $Manifest -ProjectRoot $ProjectRoot
    if ($null -eq $contract -or $contract.Operation.Phase -cne 'COMMITTED') { throw 'No committed cleanup authority.' }
    $controls = @(Get-ValidatedInstanceRetirementControls -ProjectRoot $ProjectRoot -Manifest $Manifest)
    $retiredId = ''; $automatic = $false; $retained = $false
    if ($null -ne $contract.RetirementIntent) {
        $retiredId = [string]$contract.RetirementIntent.RetiredInstance.instance_id
        $bound = Get-IntentBoundRetiredInstanceEvidence -ContractState $contract -ProjectRoot $ProjectRoot -Manifest $Manifest
        $automatic = $null -ne $bound.Retired -or $controls.Count -gt 0
    }
    foreach ($control in $controls) {
        if ($control.InstanceId -cne $retiredId -or
            $control.ManifestSha256 -cne [string]$contract.RetirementIntent.RetiredInstance.instance_manifest_sha256) {
            throw 'Retirement control has no matching automatic authority.'
        }
    }
    $retainedIds = @{}
    foreach ($intent in @(Get-InstanceRemovalIntents -Manifest $Manifest -ProjectRoot $ProjectRoot)) {
        if ($intent.Document.schema_version -ne 1) { throw 'Nonstandard retained effects need explicit cleanup review.' }
        $retainedIds[$intent.InstanceId] = $true
    }
    $root = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:InstancesRelativePath -Label 'cleanup instance inventory'
    if (Test-Path -LiteralPath $root -PathType Container) {
        foreach ($entry in @(Get-ChildItem -LiteralPath $root -Force -ErrorAction Stop)) {
            if (-not $entry.PSIsContainer) { throw 'Unknown cleanup instance subject.' }
            if ($entry.Name -ceq $CurrentInstance.InstanceId) { continue }
            if ($retainedIds.ContainsKey($entry.Name)) { $retained = $true; continue }
            if ($entry.Name -ceq $retiredId) { continue }
            throw 'An instance has neither retention nor automatic retirement authority.'
        }
    } elseif (Test-Path -LiteralPath $root) {
        throw 'Cleanup instance inventory is not a directory.'
    }

    # Do not use the combined cleanup short-circuit as evidence of an empty
    # legacy domain. Known legacy work remains eligible; ambiguous work is not
    # silently classified as intentional retention.
    $marker = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $script:MarkerRelativePath -Label 'legacy cleanup marker'
    $legacy = Get-ValidatedLegacyFlatRetirement -Manifest $Manifest -ProjectRoot $ProjectRoot -MarkerPath $marker
    if ($null -ne $legacy) { $automatic = $true }
    elseif (Test-Path -LiteralPath $marker) { throw 'Legacy marker needs cleanup review.' }
    foreach ($file in $Manifest.Files) {
        if ($file.Target.StartsWith($script:TargetPrefix, [StringComparison]::OrdinalIgnoreCase) -and
            $file.Target -cnotin @(Get-InstanceBootstrapTargets) -and (Test-Path -LiteralPath $file.TargetPath) -and $null -eq $legacy) {
            throw 'Legacy flat residue has no reviewed retirement marker.'
        }
    }
    foreach ($relative in $Manifest.RetiredTargets) {
        if ($relative.StartsWith($script:TargetPrefix, [StringComparison]::OrdinalIgnoreCase) -and
            (Test-Path -LiteralPath (Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $relative -Label 'legacy cleanup target')) -and $null -eq $legacy) {
            throw 'Legacy retired residue needs cleanup review.'
        }
    }
    $generations = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath 'AIWork/.runtime/codedb/host/generations' -Label 'cleanup generations'
    if (Test-Path -LiteralPath $generations -PathType Container) {
        foreach ($entry in @(Get-ChildItem -LiteralPath $generations -Force -ErrorAction Stop)) {
            if (-not $entry.PSIsContainer) { throw 'Unknown generation cleanup subject.' }
            if ($entry.Name -ceq $Manifest.GenerationId) { continue }
            $historical = Get-ValidatedPackageOwnedInstalledGeneration -GenerationId $entry.Name -ProjectRoot $ProjectRoot -PayloadRoot $Manifest.Root
            if ($null -eq $historical -or (Get-RuntimeIdentityDisposition -Manifest $Manifest -Identity $historical) -cne 'TRUSTED_PREVIOUS') {
                throw 'Historical generation needs cleanup review.'
            }
            $automatic = $true
        }
    } elseif (Test-Path -LiteralPath $generations) {
        throw 'Cleanup generations inventory is not a directory.'
    }
    foreach ($relative in @($script:CurrentPointerRelativePath, $script:LastKnownGoodPointerRelativePath)) {
        $path = Get-InstanceProjectPath -ProjectRoot $ProjectRoot -RelativePath $relative -Label 'cleanup generation pointer'
        if (-not (Test-Path -LiteralPath $path)) { continue }
        $pointer = Get-ValidatedInstalledGenerationPointer -PointerPath $path -ProjectRoot $ProjectRoot
        if ($null -eq $pointer) { throw 'Unverified generation cleanup selection.' }
        $disposition = Get-RuntimeIdentityDisposition -Manifest $Manifest -Identity $pointer
        if ($disposition -ceq 'TRUSTED_PREVIOUS') { $automatic = $true }
        elseif ($disposition -cne 'CURRENT') { throw 'Unknown generation cleanup selection.' }
    }
    if ($automatic) { return 'RetirementPending' }
    if ($retained) { return 'RetainedOnly' }
    return 'None'
}

function Write-InstanceCleanupSchedulingObservation {
    param([string]$ProjectRoot, $Manifest, $CurrentInstance)

    $inputs = @(); $disposition = 'Unresolved'; $detail = ''
    $phase = 'INPUTS_BEFORE'; $errorCode = ''; $errorPhase = ''; $errorType = ''
    try {
        $inputs = @(Get-InstanceCleanupSchedulingInputs -ProjectRoot $ProjectRoot -Manifest $Manifest)
        $phase = 'CLASSIFY'
        try { $disposition = Get-InstanceCleanupSchedulingDisposition -ProjectRoot $ProjectRoot -Manifest $Manifest -CurrentInstance $CurrentInstance }
        catch {
            $errorCode = 'CLEANUP_OBSERVATION_AUTHORITY_UNRESOLVED'; $errorPhase = $phase
            $errorType = $_.Exception.GetType().FullName
            $detail = 'Cleanup scheduling authority could not be classified.'
        }
        $phase = 'INPUTS_AFTER'
        $after = @(Get-InstanceCleanupSchedulingInputs -ProjectRoot $ProjectRoot -Manifest $Manifest)
        $phase = 'COMPARE_INPUTS'
        if ((ConvertTo-InstanceJsonText -Value $inputs) -cne (ConvertTo-InstanceJsonText -Value $after)) {
            $errorCode = 'CLEANUP_OBSERVATION_INPUT_CHANGED'
            throw 'Cleanup scheduling inputs changed during observation.'
        }
    } catch {
        $inputs = @(); $disposition = 'Unresolved'
        if ($phase -cne 'COMPARE_INPUTS' -or $errorCode -cne 'CLEANUP_OBSERVATION_INPUT_CHANGED') {
            $errorCode = 'CLEANUP_OBSERVATION_INPUT_INVALID'
        }
        $errorPhase = $phase; $errorType = $_.Exception.GetType().FullName
        # Exception messages can contain absolute paths, document values, or
        # localized OS text. Emit only stable stage/code/type diagnostics.
        $detail = 'Cleanup scheduling input observation could not be completed.'
    }
    $record = [ordered]@{
        schema_version = 1
        disposition = $disposition
        detail = if ($detail) { $detail.Substring(0, [Math]::Min($detail.Length, 2048)) } else { '' }
        error_code = $errorCode
        error_phase = $errorPhase
        error_type = $errorType
        inputs = @($inputs)
    }
    $json = ConvertTo-Json -InputObject $record -Depth 8 -Compress
    if ([Text.Encoding]::UTF8.GetByteCount($json) -gt 131072) {
        $errorCode = 'CLEANUP_OBSERVATION_OUTPUT_BOUND'; $errorPhase = 'SERIALIZE'; $errorType = ''
        $json = '{"schema_version":1,"disposition":"Unresolved","detail":"Cleanup scheduling observation bound exceeded.","error_code":"CLEANUP_OBSERVATION_OUTPUT_BOUND","error_phase":"SERIALIZE","error_type":"","inputs":[]}'
        $detail = 'Cleanup scheduling observation bound exceeded.'
    }
    Write-Host "[CLEANUP_SCHEDULING] $json"
    if ($detail) { Write-Host "[CLEANUP_DIAGNOSTIC] $errorCode phase=$errorPhase type=$errorType" }
}

function Write-InstanceProductStatus {
    param(
        [Parameter(Mandatory = $true)]$Manifest,
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [switch]$LiveProbe,
        [switch]$RequireReady
    )

    $desired = Get-InstanceDesiredState -ProjectRoot $ProjectRoot
    $prerequisite = $script:MachinePrerequisiteStatus
    if ($null -eq $prerequisite) {
        $prerequisite = Get-MaterializerMachinePrerequisiteStatus -Manifest $Manifest
    }
    if (-not $prerequisite.Current) {
        Write-Host "[PRODUCT_STATE] MISSING_PREREQUISITE"
        Write-Host "[PREREQUISITE] $($prerequisite.Detail)"
        Write-Host "[CLEANUP_STATE] $($desired.CleanupState)"
        return $true
    }
    if ($desired.DesiredState -eq "UNINSTALLED") {
        Write-Host "[PRODUCT_LAYER INSTALLED] MISSING"
        Write-Host "[PRODUCT_LAYER CONFIGURED] MISSING"
        Write-Host "[PRODUCT_LAYER MCP_AVAILABLE] UNAVAILABLE"
        Write-Host "[PRODUCT_STATE] UNINSTALLED"
        Write-Host "[CLEANUP_STATE] $($desired.CleanupState)"
        return $true
    }
    $current = $null
    try { $current = Get-ValidatedCurrentInstance -Manifest $Manifest -ProjectRoot $ProjectRoot -AllowMissing }
    catch {
        $detail = $_.Exception.Message
        Write-Host "[PRODUCT_LAYER INSTALLED] BLOCKED"
        Write-Host "[PRODUCT_LAYER CONFIGURED] BLOCKED"
        Write-Host "[PRODUCT_LAYER MCP_AVAILABLE] UNAVAILABLE"
        Write-Host "[PRODUCT_STATE] NEEDS_ATTENTION"
        Write-Host "[INSTANCE] INVALID - $detail"
        if ($RequireReady) {
            Throw-MaterializerError -Message "Current instance availability probe is blocked: $detail" -ExitCode 5
        }
        return $true
    }
    if ($null -eq $current) {
        Write-Host "[PRODUCT_LAYER INSTALLED] MISSING"
        Write-Host "[PRODUCT_LAYER CONFIGURED] MISSING"
        Write-Host "[PRODUCT_LAYER MCP_AVAILABLE] UNAVAILABLE"
        Write-Host "[PRODUCT_STATE] NEEDS_ATTENTION"
        Write-Host "[INSTANCE] NONE"
        if ($RequireReady) {
            Throw-MaterializerError -Message "Current instance availability probe requires a selected Package-owned instance." -ExitCode 5
        }
        return $true
    }
    if (-not [string]::Equals([string]$current.GenerationDisposition, "CURRENT", [StringComparison]::Ordinal)) {
        if ($null -eq $script:MachinePrerequisiteStatus) {
            Write-Host "[PRODUCT_LAYER PREREQUISITE] CURRENT - $($prerequisite.Detail)"
        }
        Write-Host "[PRODUCT_LAYER INSTALLED] MISSING"
        Write-Host "[PRODUCT_LAYER CONFIGURED] PENDING"
        Write-Host "[PRODUCT_LAYER MCP_AVAILABLE] UNAVAILABLE"
        Write-Host "[PRODUCT_STATE] NEEDS_ATTENTION"
        Write-Host "[INSTANCE] TRUSTED_PREVIOUS - $($current.InstanceId) generation $($current.Generation.GenerationId) requires controlled removal and reinstall; automatic handoff is unavailable."
        Write-Host "[CLEANUP_STATE] PENDING"
        if ($RequireReady) {
            Throw-MaterializerError -Message "Current instance availability probe requires handoff from the trusted previous generation." -ExitCode 5
        }
        return $true
    }
    $readiness = Get-InstanceCurrentReadiness `
        -Manifest $Manifest `
        -ProjectRoot $ProjectRoot `
        -CurrentInstance $current `
        -LiveProbe:$LiveProbe
    if ($readiness.Configured) {
        Write-Host "[PRODUCT_LAYER INSTALLED] CURRENT"
        Write-Host "[PRODUCT_LAYER CONFIGURED] CURRENT"
    } else {
        Write-Host "[PRODUCT_LAYER INSTALLED] CURRENT"
        Write-Host "[PRODUCT_LAYER CONFIGURED] MISSING"
    }
    if ($readiness.McpAvailable) {
        Write-Host "[PRODUCT_LAYER MCP_AVAILABLE] CURRENT"
    } elseif ($readiness.RuntimeTransitional) {
        Write-Host "[PRODUCT_LAYER MCP_AVAILABLE] PENDING"
    } else {
        Write-Host "[PRODUCT_LAYER MCP_AVAILABLE] UNAVAILABLE"
    }
    if ($readiness.Ready) {
        Write-Host "[PRODUCT_STATE] READY"
    } elseif ($readiness.RuntimeTransitional) {
        Write-Host "[PRODUCT_STATE] STARTING"
        Write-Host "[DETAIL] $($readiness.Reason)"
    } else {
        Write-Host "[PRODUCT_STATE] NEEDS_ATTENTION"
        Write-Host "[DETAIL] $($readiness.Reason)"
    }
    if ($null -ne $readiness.OperationalObservation) {
        Write-Host "[SUPERVISOR_OPERATIONAL_READINESS] $($readiness.OperationalObservation.Json)"
    } else {
        Write-Host "[SUPERVISOR_OPERATIONAL_READINESS] UNAVAILABLE"
    }
    Write-Host "[INSTANCE] $($current.InstanceId)"
    $cleanupState = Get-VersionedInstanceRetirementCleanupState -ProjectRoot $ProjectRoot -Manifest $Manifest
    if ($desired.CleanupState -eq "PENDING") {
        $cleanupState = "PENDING"
    }
    Write-Host "[CLEANUP_STATE] $cleanupState"
    if ($cleanupState -eq 'PENDING') {
        Write-InstanceCleanupSchedulingObservation -ProjectRoot $ProjectRoot -Manifest $Manifest -CurrentInstance $current
    }
    if ($RequireReady -and -not $readiness.Ready) {
        Throw-MaterializerError -Message "Current instance availability probe did not reach Ready: $($readiness.Reason)" -ExitCode 5
    }
    return $true
}
