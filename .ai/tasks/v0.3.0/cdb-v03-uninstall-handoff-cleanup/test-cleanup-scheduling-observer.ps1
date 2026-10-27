#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$RunRoot,
    [string]$BaselineCommit = 'dddb855dbb870c2bc55092983cf100827ee8e4bb'
)

$ErrorActionPreference = 'Stop'
$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$package = Join-Path $repository 'com.rice.ai-codedb'
$run = [IO.Path]::GetFullPath($RunRoot)
$boundary = [IO.Path]::GetFullPath((Join-Path $repository '.artifacts/tests/cdb-v03-uninstall-handoff-cleanup'))
if (-not $run.StartsWith($boundary + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'RunRoot must be inside this task artifact tree.'
}
for ($cursor = $run; $cursor; $cursor = Split-Path $cursor -Parent) {
    if ((Test-Path -LiteralPath $cursor) -and ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Redirected fixture output refused.'
    }
}
if (Test-Path -LiteralPath $run) { throw 'Preserve prior run; choose a new RunRoot.' }
[void][IO.Directory]::CreateDirectory($run)
$sources = @(
    'Payload~/AIWork/codedb/shared/codedb-strict-json.ps1',
    'Payload~/AIWork/codedb/shared/codedb-instance-manifest-contract.ps1',
    'Payload~/AIWork/codedb/shared/codedb-text-adapter-output-contract.ps1',
    'Tools~/materialize-codedb-host-payload.ps1',
    'Tools~/codedb-instance-engine.ps1')
$parts = [Collections.Generic.List[string]]::new()
$bodies = @{}
foreach ($relative in $sources) {
    $tokens = $null; $errors = $null
    $ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $package $relative), [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw "Production parse failed: $relative" }
    $beforeFunctions = $true
    foreach ($statement in $ast.EndBlock.Statements) {
        if ($statement -is [Management.Automation.Language.FunctionDefinitionAst]) {
            $beforeFunctions = $false
            $parts.Add($statement.Extent.Text)
            $bodies[$statement.Name] = $statement.Body.Extent.Text.Substring(1, $statement.Body.Extent.Text.Length - 2)
        } elseif ($beforeFunctions -and
            (($statement -is [Management.Automation.Language.AssignmentStatementAst] -and $statement.Left.Extent.Text.StartsWith('$script:')) -or
             $statement -is [Management.Automation.Language.ForEachStatementAst])) {
            $parts.Add($statement.Extent.Text)
        }
    }
}
$baselineCommitId = (& git -C $repository rev-parse --verify ($BaselineCommit + '^{commit}')).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve original failing baseline.' }
$baselineText = (& git -C $repository show ($baselineCommitId + ':com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1')) -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Cannot read baseline source.' }
$tokens = $null; $errors = $null
$baselineAst = [Management.Automation.Language.Parser]::ParseInput($baselineText, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Baseline parse failed.' }
$baselineInputs = @($baselineAst.EndBlock.Statements | Where-Object {
    $_ -is [Management.Automation.Language.FunctionDefinitionAst] -and $_.Name -ceq 'Get-InstanceCleanupSchedulingInputs'
})
if ($baselineInputs.Count -ne 1) { throw 'Baseline function cardinality changed.' }
$baselineBody = $baselineInputs[0].Body.Extent.Text
$baselineBody = $baselineBody.Substring(1, $baselineBody.Length - 2)
$module = New-Module -ScriptBlock ([scriptblock]::Create($parts -join "`n"))
$manifestRecord = [ordered]@{
    evidence = 'OFFLINE_FIXTURE'; base = (& git -C $repository rev-parse HEAD).Trim()
    powershell = $PSVersionTable.PSVersion.ToString(); package = $package; run = $run
    source_hashes = @($sources | ForEach-Object { @{path = $_; sha256 = (Get-FileHash -LiteralPath (Join-Path $package $_)).Hash.ToLowerInvariant()} })
    baseline_commit = $baselineCommitId
    baseline_source_git_blob = (& git -C $repository rev-parse ($baselineCommitId + ':com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1')).Trim()
    provider_calls = 0; unity_calls = 0; external_mcp_calls = 0; process_control = 0
}
[IO.File]::WriteAllText((Join-Path $run 'manifest.json'), ($manifestRecord | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
Start-Transcript -LiteralPath (Join-Path $run 'run.log') | Out-Null
try {
& $module {
    param($package, $run, $bodies, $baselineBody)
    $ErrorActionPreference = 'Stop'
    $script:Cases = 0
    $script:ObservedLines = [Collections.Generic.List[string]]::new()
    function Write-Host { param($Object); $script:ObservedLines.Add([string]$Object) }
    function Check($condition, $label) {
        if (-not $condition) { throw "Assertion failed: $label" }
        $script:Cases++; Write-Output "PASS $label"
    }
    # Fail closed if observation unexpectedly attempts process/native work.
    function Get-MaterializerProcessIdentity { throw 'Process inspection forbidden by fixture.' }
    function Invoke-BoundedNativeProcessWithFileOutput { throw 'Native execution forbidden by fixture.' }
    function Get-CimInstance { throw 'Process scan forbidden by fixture.' }
    function Record($path, $document) {
        Assert-PathInside -Path $path -Root $run -Label 'observer fixture record'
        [void][IO.Directory]::CreateDirectory((Split-Path $path -Parent))
        [IO.File]::WriteAllText($path, (ConvertTo-InstanceJsonText -Value $document), [Text.UTF8Encoding]::new($false))
    }
    function Snapshot($root) {
        return (@(Get-ChildItem -LiteralPath $root -Recurse -Force | Sort-Object FullName | ForEach-Object {
            $relative = $_.FullName.Substring($root.Length)
            if ($_.PSIsContainer) { 'D:' + $relative } else { 'F:' + $relative + ':' + (Get-FileSha256 -Path $_.FullName) }
        }) -join "`n")
    }
    function Observe($name, $expectedDisposition, $expectedCode = '', $expectedPhase = '') {
        $before = Snapshot $root
        $script:ObservedLines.Clear()
        Write-InstanceCleanupSchedulingObservation -ProjectRoot $root -Manifest $manifest -CurrentInstance $current
        $after = Snapshot $root
        $lines = @($script:ObservedLines.ToArray())
        [IO.File]::WriteAllLines((Join-Path $run ($name + '.stdout.txt')), [string[]]$lines, [Text.UTF8Encoding]::new($false))
        $records = @($lines | Where-Object { $_.StartsWith('[CLEANUP_SCHEDULING] ') })
        Check ($records.Count -eq 1) "$name emits one record"
        $record = $records[0].Substring('[CLEANUP_SCHEDULING] '.Length) | ConvertFrom-Json
        if ($record.disposition -cne $expectedDisposition -and $record.error_phase -ceq 'CLASSIFY') {
            try { $null = Get-InstanceCleanupSchedulingDisposition -ProjectRoot $root -Manifest $manifest -CurrentInstance $current }
            catch { Record (Join-Path $run ($name + '.fixture-error.json')) @{message=$_.Exception.Message; stack=$_.ScriptStackTrace} }
        }
        Check ($record.schema_version -eq 1 -and $record.disposition -ceq $expectedDisposition) "$name disposition"
        Check ($record.error_code -ceq $expectedCode -and $record.error_phase -ceq $expectedPhase) "$name diagnostic code and phase"
        Check ($before -ceq $after) "$name preserves every fixture file and directory"
        Check (($lines -join "`n").IndexOf($root, [StringComparison]::OrdinalIgnoreCase) -lt 0 -and
            ($lines -join "`n") -notmatch 'SECRET_FIXTURE_VALUE') "$name excludes raw exception values and absolute paths"
        if (-not $expectedCode) {
            Check ($record.inputs.Count -gt 0 -and -not $record.detail -and $lines.Count -eq 1) "$name complete inputs without error"
        } else {
            Check ($lines.Count -eq 2 -and $lines[1].StartsWith('[CLEANUP_DIAGNOSTIC] ' + $expectedCode)) "$name diagnostic marker"
        }
        $script:LastObservation = $record
    }
    foreach ($name in @('Get-TextSha256', 'Get-InstanceCleanupSchedulingInputs', 'Get-InstanceCleanupSchedulingDisposition',
        'Write-InstanceCleanupSchedulingObservation', 'Get-InstanceActivationContractState', 'Get-InstanceRemovalIntents',
        'Get-ValidatedInstanceRetirementControls', 'Get-IntentBoundRetiredInstanceEvidence')) {
        Check ((Get-Command $name).ScriptBlock.ToString() -ceq $bodies[$name]) ('exact production function: ' + $name)
    }
    $root = Join-Path $run 'project'
    foreach ($dir in @('Assets', 'Packages', 'ProjectSettings')) { [void][IO.Directory]::CreateDirectory((Join-Path $root $dir)) }
    $manifest = Read-PayloadManifest -Root (Join-Path $package 'Payload~') -ProjectRoot $root
    # Materialize only synthetic fixture documents and immutable source copies;
    # no production Install/Uninstall, convergence, cleanup or native entry runs.
    foreach ($file in $manifest.Files) {
        if ($file.Target.StartsWith($script:GenerationTargetPrefix, [StringComparison]::Ordinal) -or
            $file.Target -cin @(Get-InstanceBootstrapTargets)) {
            Assert-PathInside -Path $file.TargetPath -Root $run -Label 'immutable fixture copy'
            [void][IO.Directory]::CreateDirectory((Split-Path $file.TargetPath -Parent))
            [IO.File]::Copy($file.SourcePath, $file.TargetPath)
        }
    }
    function New-FixtureInstance($id) {
        $instanceRoot = Join-Path $root ($script:InstancesRelativePath + '/' + $id)
        foreach ($dir in $script:InstanceAllowedDirectories) { [void][IO.Directory]::CreateDirectory((Join-Path $instanceRoot $dir)) }
        $document = New-InstanceManifestDocument -Manifest $manifest -ProjectRoot $root -InstanceId $id -State READY -CreatedAtUtc ([DateTime]::UtcNow.ToString('o'))
        $path = Join-Path $instanceRoot 'instance.json'
        Record $path $document
        return [pscustomobject]@{InstanceId=$id; InstanceRelativePath=($script:InstancesRelativePath+'/'+$id); InstanceRoot=$instanceRoot; ManifestPath=$path; ManifestSha256=(Get-FileSha256 -Path $path)}
    }
    $candidate = New-FixtureInstance ('a'*32)
    $old = New-FixtureInstance ('b'*32)
    $attempt = New-InstanceActivationAttemptIdentity
    $context = New-InstanceActivationContractContext -Manifest $manifest -ProjectRoot $root -OperationId $attempt.OperationId
    $selection = New-InstanceSelectionDocument -ProjectRoot $root -Candidate $candidate -ActivationEpoch $attempt.ActivationEpoch
    Record (Join-Path $root $script:InstanceCurrentRelativePath) $selection
    Record (Join-Path $root $script:InstanceLastKnownGoodRelativePath) $selection
    Record (Join-Path $root $script:InstanceDesiredStateRelativePath) (New-InstanceDesiredStateDocument -ProjectRoot $root -DesiredState INSTALLED -StateId ('c'*32) -CleanupState PENDING)
    $current = Get-ValidatedCurrentInstance -Manifest $manifest -ProjectRoot $root
    $candidateEvidence = New-InstanceActivationCandidateEvidence -Candidate $candidate -Context $context
    $activation = New-InstanceActivationRecordDocument -Context $context -Attempt $attempt -Candidate $candidateEvidence -Current $candidateEvidence -LastKnownGood $candidateEvidence -PublicationPhase COMMITTED
    Record $context.Paths.ActivationPath $activation
    $operation = New-InstanceActivationOperationDocument -Context $context -Attempt $attempt -Action INSTALL -Candidate $candidateEvidence -PreviousActivationRecordSha256 $null -Phase COMMITTED -Mutations @()
    Record $context.Paths.OperationPath $operation
    foreach ($dir in @($script:InstanceRetiredRelativePath, ($context.Paths.RetirementIntentRelativePath | Split-Path -Parent),
        ($script:InstanceContractNamespaceRelativePath + '/' + $manifest.ControlContract.Id + '/v' + $manifest.ControlContract.Version + '/operations'))) {
        [void][IO.Directory]::CreateDirectory((Join-Path $root $dir))
    }
    $removalId = 'd'*32
    $removalPath = Join-Path $root ($script:InstanceRemovalIntentsRelativePath + '/' + $removalId + '.json')
    $intent = New-InstanceRemovalIntentDocument -ProjectRoot $root -StateId $removalId -AuthorityFingerprint ('e'*64) -SelectionSha256 ('f'*64) -ActivationSha256 '' -ActivationOperationSha256 '' -InstanceId $old.InstanceId -InstanceManifestSha256 $old.ManifestSha256 -GenerationId $manifest.GenerationId -GenerationManifestSha256 $manifest.TargetGenerationManifestSha256 -WrapperSha256 $manifest.TargetMap['AIWork/codedb/wrapper/codedb-project-wrapper.mjs'].Sha256
    Record $removalPath $intent
    # A retained holder sentinel must remain untouched. Its contents are outside
    # observer authority and must never appear in the observation output.
    [IO.File]::WriteAllText((Join-Path $old.InstanceRoot 'leases/fixture-holder.json'), 'SECRET_FIXTURE_VALUE', [Text.UTF8Encoding]::new($false))

    $savedInputs = (Get-Command Get-InstanceCleanupSchedulingInputs).ScriptBlock
    try {
        Set-Item Function:script:Get-InstanceCleanupSchedulingInputs ([scriptblock]::Create($baselineBody))
        $failure = $null
        try { $null = Get-InstanceCleanupSchedulingInputs -ProjectRoot $root -Manifest $manifest } catch { $failure = $_ }
        Check ($null -ne $failure -and $failure.FullyQualifiedErrorId -like '*ParameterArgumentValidationError*Get-TextSha256*') 'baseline reproduces empty inventory binding failure'
        Record (Join-Path $run 'baseline-failure.json') @{id=$failure.FullyQualifiedErrorId; stack=$failure.ScriptStackTrace; message=$failure.Exception.Message; evidence='synthetic fixture only'}
    } finally { Set-Item Function:script:Get-InstanceCleanupSchedulingInputs $savedInputs }
    $emptyDigest = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    $inputs = @(Get-InstanceCleanupSchedulingInputs -ProjectRoot $root -Manifest $manifest)
    Check (@($inputs | Where-Object { $_.kind -ceq 'directory' -and $_.value -ceq $emptyDigest }).Count -ge 2) 'empty directories have canonical empty SHA-256'
    $sample = "D:alpha`nF:beta"
    Check ((Get-BytesSha256 -Bytes ([Text.Encoding]::UTF8.GetBytes($sample))) -ceq (Get-TextSha256 -Text $sample)) 'nonempty hash encoding unchanged'
    Observe 'retained-only' 'RetainedOnly'
    $first = ConvertTo-InstanceJsonText $script:LastObservation
    Observe 'retained-repeat' 'RetainedOnly'
    Check ($first -ceq (ConvertTo-InstanceJsonText $script:LastObservation)) 'unchanged observation is deterministic'

    $retired = Get-ValidatedRetiredInstance -ProjectRoot $root -Manifest $manifest -InstanceRoot $old.InstanceRoot
    $retiredEvidence = New-InstanceActivationEvidence -InstanceId $retired.InstanceId -GenerationId $retired.Generation.GenerationId -InstanceManifestSha256 (Get-FileSha256 -Path $retired.ManifestPath) -GenerationManifestSha256 $retired.Manifest.generation_manifest_sha256 -GenerationDisposition $retired.Generation.Disposition
    $retirement = New-InstanceRetirementIntentDocument -Context $context -Attempt $attempt -SelectedInstance $candidateEvidence -RetiredInstance $retiredEvidence
    Record $context.Paths.RetirementIntentPath $retirement
    $operation = New-InstanceActivationOperationDocument -Context $context -Attempt $attempt -Action UPGRADE -Candidate $candidateEvidence -PreviousActivationRecordSha256 $null -RetirementIntentRelativePath $context.Paths.RetirementIntentRelativePath -RetirementIntentSha256 (Get-FileSha256 -Path $context.Paths.RetirementIntentPath) -Phase COMMITTED -Mutations @()
    Record $context.Paths.OperationPath $operation
    Observe 'retirement-pending' 'RetirementPending'

    $removalBytes = [IO.File]::ReadAllBytes($removalPath)
    try {
        [IO.File]::WriteAllText($removalPath, '{SECRET_FIXTURE_VALUE', [Text.UTF8Encoding]::new($false))
        Observe 'authority-failure' 'Unresolved' 'CLEANUP_OBSERVATION_AUTHORITY_UNRESOLVED' 'CLASSIFY'
        Check ($script:LastObservation.inputs.Count -gt 0) 'authority failure retains stable input evidence'
    } finally { [IO.File]::WriteAllBytes($removalPath, $removalBytes) }
    try {
        [IO.File]::WriteAllText($removalPath, ('x' * 1048577), [Text.UTF8Encoding]::new($false))
        Observe 'input-failure' 'Unresolved' 'CLEANUP_OBSERVATION_INPUT_INVALID' 'INPUTS_BEFORE'
        Check ($script:LastObservation.inputs.Count -eq 0) 'invalid inventory clears inputs'
    } finally { [IO.File]::WriteAllBytes($removalPath, $removalBytes) }

    # Only for temporal fault injection, delegate to the exact production input
    # reader; simulate a changed second snapshot or read error without disk writes.
    $script:ActualInputReader = $savedInputs
    function FaultedInputs {
        param($ProjectRoot, $Manifest)
        $script:InputCalls++
        if ($script:InputCalls -eq 2 -and $script:InputFault -ceq 'throw') { throw ('SECRET_FIXTURE_VALUE ' + $ProjectRoot) }
        $records = @(& $script:ActualInputReader -ProjectRoot $ProjectRoot -Manifest $Manifest)
        if ($script:InputCalls -eq 2 -and $script:InputFault -ceq 'change') { $records[0].value = 'synthetic-input-change' }
        if ($script:InputFault -ceq 'oversize') { $records[0].value = 'x' * 131073 }
        return $records
    }
    try {
        Set-Item Function:script:Get-InstanceCleanupSchedulingInputs (Get-Command FaultedInputs).ScriptBlock
        $script:InputCalls=0; $script:InputFault='throw'
        Observe 'second-read-failure' 'Unresolved' 'CLEANUP_OBSERVATION_INPUT_INVALID' 'INPUTS_AFTER'
        Check ($script:LastObservation.inputs.Count -eq 0) 'second read failure clears inputs'
        $script:InputCalls=0; $script:InputFault='change'
        Observe 'input-change' 'Unresolved' 'CLEANUP_OBSERVATION_INPUT_CHANGED' 'COMPARE_INPUTS'
        Check ($script:LastObservation.inputs.Count -eq 0) 'changed input clears inputs'
        $script:InputCalls=0; $script:InputFault='oversize'
        Observe 'output-bound' 'Unresolved' 'CLEANUP_OBSERVATION_OUTPUT_BOUND' 'SERIALIZE'
        Check ($script:LastObservation.inputs.Count -eq 0 -and
            [Text.Encoding]::UTF8.GetByteCount((ConvertTo-InstanceJsonText $script:LastObservation)) -lt 131072) 'oversize output retains bounded diagnostic'
    } finally { Set-Item Function:script:Get-InstanceCleanupSchedulingInputs $savedInputs }
    Record (Join-Path $run 'result.json') @{state='PASS'; assertions=$script:Cases; evidence='OFFLINE_FIXTURE'; classifier='exact production function'; reader='exact production readers; temporal faults explicitly isolated'; powershell=$PSVersionTable.PSVersion.ToString(); unity='NOT_RUN'; real_mcp='NOT_RUN'}
    Write-Output ('PASS cleanup observer; assertions=' + $script:Cases + '; PowerShell=' + $PSVersionTable.PSVersion)
} $package $run $bodies $baselineBody
} finally { Stop-Transcript | Out-Null }
