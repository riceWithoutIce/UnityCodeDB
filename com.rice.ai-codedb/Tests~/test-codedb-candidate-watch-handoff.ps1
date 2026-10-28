#requires -Version 5.1
param([Parameter(Mandatory = $true)][string]$RunRoot)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -ne 'Desktop') { throw 'Use Windows PowerShell 5.1' }
$package = Split-Path $PSScriptRoot -Parent
$repository = Split-Path $package -Parent
$run = [IO.Path]::GetFullPath($RunRoot)
$boundary = Join-Path $repository '.artifacts/tests/candidate-handoff'
if (-not $run.StartsWith($boundary + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Output outside worktree fixture root' }
if (Test-Path -LiteralPath $run) { throw 'Preserve previous run' }
for ($cursor = $run; $cursor; $cursor = Split-Path $cursor -Parent) {
    if ((Test-Path -LiteralPath $cursor) -and ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Redirected output' }
}
foreach ($part in @('', 'tmp', 'local')) { [void][IO.Directory]::CreateDirectory((Join-Path $run $part)) }
$env:LOCALAPPDATA = Join-Path $run 'local'
$env:TEMP = Join-Path $run 'tmp'
$env:TMP = $env:TEMP
$env:RICE_CODEDB_PROJECT_INSTALL_ADMISSION = ''
$inputs = @('Payload~/AIWork/codedb/shared/codedb-strict-json.ps1',
    'Payload~/AIWork/codedb/shared/codedb-instance-manifest-contract.ps1',
    'Payload~/AIWork/codedb/shared/codedb-text-adapter-output-contract.ps1',
    'Payload~/AIWork/codedb/shared/codedb-mcp-registration-contract.ps1',
    'Tools~/materialize-codedb-host-payload.ps1', 'Tools~/codedb-instance-engine.ps1')
$parts = [Collections.Generic.List[string]]::new()
foreach ($relative in $inputs) {
    $tokens = $null; $errors = $null
    $ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $package $relative), [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw "Production parse failed: $relative" }
    $beforeFunctions = $true
    foreach ($statement in $ast.EndBlock.Statements) {
        if ($statement -is [Management.Automation.Language.FunctionDefinitionAst]) {
            $beforeFunctions = $false; $parts.Add($statement.Extent.Text)
        } elseif ($beforeFunctions -and (($statement -is [Management.Automation.Language.AssignmentStatementAst] -and
            $statement.Left.Extent.Text.StartsWith('$script:')) -or $statement -is [Management.Automation.Language.ForEachStatementAst])) {
            $parts.Add($statement.Extent.Text)
        }
    }
}
$manifest = @{ evidence = 'HARNESS'; base = (& git -C $repository rev-parse HEAD).Trim();
    roots = @{ checkout = $repository; output = $run; tmp = $env:TEMP; local = $env:LOCALAPPDATA };
    network = 'none'; roles = 'test PowerShell only; native watch commands, ownership and readiness are synthetic';
    powershell = @{ version = $PSVersionTable.PSVersion.ToString(); path = (Get-Process -Id $PID).Path };
    sources = @($inputs | ForEach-Object { @{ path = $_; sha256 = (Get-FileHash -LiteralPath (Join-Path $package $_)).Hash.ToLowerInvariant() } }) }
[IO.File]::WriteAllText((Join-Path $run 'manifest.json'), ($manifest | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
$module = New-Module -ScriptBlock ([scriptblock]::Create($parts -join "`n"))
Start-Transcript -Path (Join-Path $run 'run.log') | Out-Null
try {
    & $module {
        param($package, $run)
        $ErrorActionPreference = 'Stop'
        $script:Checks = [Collections.Generic.List[string]]::new()
        $script:Calls = [Collections.Generic.List[object]]::new()
        $script:OriginalHandoff = (Get-Command Complete-InstanceCandidateWatchHandoff).ScriptBlock
        $script:OriginalStableProbe = (Get-Command Invoke-InstanceStableEntryProbe).ScriptBlock
        $script:Mode = 'ready'
        $script:Owner = ''; $script:Exclusive = $true
        $script:ManualMode = 'none'
        $script:PocFixture = $true; $script:Action = 'Install'
        $script:TestFailInstanceCandidate = $false
        function Check($condition, [string]$label) {
            if (-not $condition) { throw "Assertion failed: $label" }
            $script:Checks.Add($label); Write-Host "PASS $label"
        }
        function Reject([scriptblock]$body, [string]$reason, [string]$label) {
            $message = ''; try { & $body | Out-Null } catch { $message = $_.Exception.Message }
            Check ($message.Contains($reason)) ($label + ' [' + $message + ']')
        }
        function Reset-Result {
            $script:RequestedExitCode = 0; $script:CommandOutcome = ''; $script:CommandReasonCode = ''
            $script:CommandCleanupState = ''; $script:CommandNextAction = ''; $script:CommandMutatedScopes.Clear()
            $script:Calls.Clear()
        }
        function Fresh([string]$name) {
            $root = Join-Path $run $name
            foreach ($dir in @('Assets', 'Packages', 'ProjectSettings')) { [void][IO.Directory]::CreateDirectory((Join-Path $root $dir)) }
            return @{ Root = $root; Manifest = (Read-PayloadManifest -Root (Join-Path $package 'Payload~') -ProjectRoot $root) }
        }
        # Only external observations/commands are synthetic. Actual candidate,
        # handoff, activation, selection and terminal-result functions execute.
        function Get-MaterializerMachinePrerequisiteStatus {
            param($Manifest)
            return [pscustomobject]@{ Current = $true; State = 'CURRENT'; ReasonCode = 'FIXTURE_CURRENT'; Detail = 'Synthetic prerequisite'; NextAction = ''; NodePath = ''; NodeVersion = 'fixture'; ProviderVersion = 'fixture'; ProviderRoot = ''; ProviderManifestPath = ''; ProviderExecutablePath = '' }
        }
        function Get-MaterializerProcessIdentity { throw 'External process observation forbidden' }
        function Invoke-BoundedNativeProcessWithFileOutput { throw 'Native process execution forbidden' }
        function Invoke-BoundedNativeProcess { throw 'Native probe execution forbidden' }
        function Invoke-InstancePowerShellScript {
            param($Manifest, $ScriptPath, $ProjectRoot, $InstanceRoot, $Arguments, $TimeoutMilliseconds, $WhileRunning)
            if ([IO.Path]::GetFileName($ScriptPath) -cne 'manage-codedb-project-watch.ps1') { throw 'Undeclared native command' }
            $binding = New-InstanceExecutionBinding -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceRoot $InstanceRoot -LifecycleId 'unity-bridge'
            $bound = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($binding)) | ConvertFrom-Json
            $script:Calls.Add(@{ arguments = @($Arguments); project = $ProjectRoot; instance = $InstanceRoot; binding = $bound })
            if ($script:Mode -ceq 'activated-handoff' -and $bound.kind -ceq 'activated' -and $Arguments[1] -ceq 'Ensure') { throw 'Synthetic committed handoff failure' }
            if ($WhileRunning) { & $WhileRunning }
            if ($Arguments[1] -ceq 'Stop') {
                if ($script:Mode -ceq 'stop-failed') { throw 'Synthetic stop failed' }
                if ($script:Mode -ceq 'stop-unknown') {
                    $failure = [InvalidOperationException]::new('Synthetic stop observation incomplete')
                    $failure.Data['InstanceExecutionObservationIncomplete'] = $true; throw $failure
                }
                if ($Arguments[3] -cne $script:Owner) { throw 'Foreign lifecycle refused' }
                $candidateRelease = $Arguments -ccontains '-CandidateRelease'
                $script:Owner = ''
                if (-not $candidateRelease) { $script:ManualMode = 'stopped' }
                $release = if ($candidateRelease) {
                    @{ operation = 'candidate_release'; phase = 'RELEASE'; action = 'stopped'; lifecycle_id = $Arguments[3]; owner_disposition = 'released'; manual_runtime_preserved = $true }
                } else { @{ action = 'stopped' } }
                return [pscustomobject]@{ StandardOutput = ($release | ConvertTo-Json -Compress) }
            }
            if ($Arguments[1] -cne 'Ensure' -or $Arguments -ccontains '-ExclusiveOwner' -or
                $Arguments -cnotcontains '-RequireNewOwner') { throw 'Unexpected normal-owner start' }
            if ($script:Owner) { throw 'Require-new refused existing owner' }
            $script:Owner = $Arguments[3]; $script:Exclusive = $false
            if ($script:Mode -ceq 'start-failed') { throw 'Synthetic normal start failed' }
            $status = @{ action = 'started'; lifecycle_id = $script:Owner; exclusive_lifecycle = $false; provider_state = 'ready'; adapter_state = 'watching'; adapter_worker_state = 'ready' }
            switch ($script:Mode) {
                'wrong-lifecycle' { $status.lifecycle_id = 'foreign' }
                'exclusive' { $status.exclusive_lifecycle = $true }
                'not-ready' { $status.provider_state = 'starting' }
                'boolean-string' { $status.exclusive_lifecycle = 'false' }
                'boolean-number' { $status.exclusive_lifecycle = 0 }
                'nested-field' { $status.action = @{ path = ('X' + ':' + [char]92 + 'private' + [char]92 + 'secret') } }
                'pending' { $status.adapter_state = 'pending' }
                'building' { $status.adapter_state = 'building' }
                'attached' { $status.action = 'attached' }
                'missing-output' { return [pscustomobject]@{ StandardOutput = 'no JSON' } }
                'malformed-output' { return [pscustomobject]@{ StandardOutput = '{invalid' } }
            }
            return [pscustomobject]@{ StandardOutput = ('diagnostic line' + "`n" + ($status | ConvertTo-Json -Compress)) }
        }
        function Complete-InstanceCandidateWatchHandoff {
            param($Manifest, $ProjectRoot, $InstanceRoot, $GenerationRoot, [ref]$LifecycleId, [ref]$HandoffState, $WhileRunning)
            # The POC candidate stands for a successful exclusive verification.
            # Execute the real handoff branch with native observations stubbed.
            $script:Owner = if ($script:Mode -ceq 'foreign') { 'foreign' } else { $LifecycleId.Value }
            $script:Exclusive = $true; $script:PocFixture = $false
            try {
                & $script:OriginalHandoff -Manifest $Manifest -ProjectRoot $ProjectRoot -InstanceRoot $InstanceRoot -GenerationRoot $GenerationRoot -LifecycleId $LifecycleId -HandoffState $HandoffState -WhileRunning $WhileRunning
            } finally { $script:PocFixture = $true }
        }
        function Invoke-InstanceStableEntryProbe {
            param($ProjectRoot)
            $script:Calls.Add(@{ arguments = @('stable-probe'); project = $ProjectRoot })
            if ($script:Mode -ceq 'postcommit-probe') { throw 'Synthetic postcommit stable probe failure' }
            if ($script:Owner -cne 'unity-bridge' -or $script:Exclusive) { throw 'Stable probe saw candidate/foreign ownership' }
            & $script:OriginalStableProbe -ProjectRoot $ProjectRoot
        }
        $launcher = [IO.File]::ReadAllText((Join-Path $package 'Editor/AICodedbSupervisorLauncher.cs'))
        Check ($launcher.Contains('"--lifecycle-id", "unity-bridge"')) 'normal handoff lifecycle matches existing Unity launcher'
        $currentIdentity = Get-Content -LiteralPath (Join-Path $package 'Payload~/host-current.json') -Raw | ConvertFrom-Json
        $worker = [IO.File]::ReadAllText((Join-Path $package ('Payload~/Generations/' + [string]$currentIdentity.generation_id + '/wrapper/codedb-project-instance-worker.mjs')))
        $queryStart = $worker.IndexOf('async function invokeProviderTool(')
        $queryEnd = $worker.IndexOf('function applyCoordinatorTiming(', $queryStart)
        $query = $worker.Substring($queryStart, $queryEnd - $queryStart)
        Check ($query.Contains('requestCoordinatorQuery') -and $query -notmatch '\bspawn\s*\(') 'current immutable query path forwards to existing coordinator'

        $ready = Fresh 'success'; Reset-Result
        Invoke-InstanceConvergence -Manifest $ready.Manifest -ProjectRoot $ready.Root -MarkerPath (Join-Path $ready.Root $script:MarkerRelativePath) -ActionName Install
        $selected = Get-ValidatedCurrentInstance -Manifest $ready.Manifest -ProjectRoot $ready.Root
        $activation = Get-InstanceActivationContractState -Manifest $ready.Manifest -ProjectRoot $ready.Root
        Check ($script:Calls.Count -eq 5 -and $script:Calls[0].arguments[1] -ceq 'Stop' -and $script:Calls[0].arguments -ccontains '-CandidateRelease' -and $script:Calls[1].arguments[1] -ceq 'Ensure' -and $script:Calls[2].arguments[1] -ceq 'Stop' -and $script:Calls[2].arguments -ccontains '-CandidateRelease' -and $script:Calls[3].arguments[1] -ceq 'Ensure' -and $script:Calls[4].arguments[0] -ceq 'stable-probe') 'real convergence orders candidate release/start, committed release/start, then stable probe'
        Check ($script:Calls[0].binding.kind -ceq 'candidate' -and $script:Calls[1].binding.kind -ceq 'candidate' -and $script:Calls[2].binding.kind -ceq 'activated' -and $script:Calls[3].binding.kind -ceq 'activated' -and $script:Calls[3].binding.activation_epoch -ceq $selected.ActivationEpoch) 'committed handoff replaces candidate binding with exact selected epoch'
        Check ($script:Calls[0].arguments[3] -ceq ('candidate-' + $selected.InstanceId)) 'release is bound to this candidate lifecycle'
        Check ($activation.Operation.Phase -ceq 'COMMITTED' -and $script:CommandOutcome -ceq 'INSTALLED') 'handoff success reaches production committed activation'
        Check ($script:Owner -ceq 'unity-bridge' -and -not $script:Exclusive) 'normal owner remains after final read-only probe'
        Check ($script:ManualMode -ceq 'none') 'candidate release preserves manual runtime intent'
        $diagnostic = @(Write-InstanceCandidateHandoffObservation -Status ([pscustomobject]@{
            action = @{ secret = 'never-copy' }; lifecycle_id = ('x' * 10000);
            exclusive_lifecycle = $false; provider_state = 'ready'; adapter_state = ('X' + ':' + [char]92 + 'private' + [char]92 + 'secret')
        }) -ExpectedLifecycleId 'unity-bridge' -StandardOutput ('private-output' * 10000) -StandardError 'private-error' -ParseError 'private-parser' 6>&1)
        $diagnosticText = ($diagnostic | ForEach-Object { $_.ToString() }) -join ''
        $diagnosticJson = $diagnosticText.Substring('[CANDIDATE_HANDOFF_OBSERVATION] '.Length) | ConvertFrom-Json
        Check ($diagnosticText.Length -lt 2048 -and $diagnosticText -notmatch 'never-copy|private-output|private-error|private-parser|private\\secret') 'diagnostics bound fields and omit raw/private child output'
        Check ($diagnosticJson.observed.exclusive_lifecycle -is [bool] -and -not $diagnosticJson.observed.exclusive_lifecycle -and $diagnosticJson.parse_failed -and $diagnosticJson.stdout_chars -eq 140000) 'diagnostics preserve typed scalar, parse flag and output size'
        foreach ($mode in @('pending', 'building')) {
            $script:Mode = $mode; $fixture = Fresh $mode; Reset-Result
            Invoke-InstanceConvergence -Manifest $fixture.Manifest -ProjectRoot $fixture.Root -MarkerPath (Join-Path $fixture.Root $script:MarkerRelativePath) -ActionName Install
            Check ($script:CommandOutcome -ceq 'INSTALLED' -and $script:Owner -ceq 'unity-bridge' -and -not $script:Exclusive) ($mode + ' is accepted as Coordinator operational readiness')
        }
        foreach ($mode in @('foreign', 'stop-failed', 'stop-unknown', 'start-failed', 'wrong-lifecycle', 'exclusive', 'not-ready', 'attached', 'missing-output', 'malformed-output', 'boolean-string', 'boolean-number', 'nested-field')) {
            $script:Mode = $mode; $fixture = Fresh $mode; Reset-Result
            Reject { Invoke-InstanceConvergence -Manifest $fixture.Manifest -ProjectRoot $fixture.Root -MarkerPath (Join-Path $fixture.Root $script:MarkerRelativePath) -ActionName Install } 'without selecting an unverified candidate' ($mode + ' remains failure')
            Check (-not (Test-Path -LiteralPath (Join-Path $fixture.Root $script:InstanceCurrentRelativePath)) -and $script:CommandOutcome -ceq 'BLOCKED') ($mode + ' cannot activate candidate')
            Check (@($script:Calls | Where-Object { $_.arguments[0] -ceq 'stable-probe' }).Count -eq 0) ($mode + ' does not reach stable probe')
            if ($mode -in @('foreign', 'stop-failed', 'stop-unknown')) {
                Check ($script:Calls.Count -eq 1) ($mode + ' admits no normal start or retry')
            }
            if ($mode -ceq 'foreign') { Check ($script:Owner -ceq 'foreign') 'foreign owner remains untouched' }
            if ($mode -ceq 'stop-unknown') { Check ($script:CommandCleanupState -ceq 'PENDING') 'unknown stop retains pending effects' }
        }
        $script:Mode = 'ready'; $script:TestFailInstanceCandidate = $true
        $failed = Fresh 'candidate-failure'; Reset-Result
        Reject { Invoke-InstanceConvergence -Manifest $failed.Manifest -ProjectRoot $failed.Root -MarkerPath (Join-Path $failed.Root $script:MarkerRelativePath) -ActionName Install } 'Injected candidate verification failure' 'existing candidate failure preserved'
        Check ($script:Calls.Count -eq 0) 'failed candidate never enters handoff'
        $script:TestFailInstanceCandidate = $false
        $script:Mode = 'postcommit-probe'; $failed = Fresh 'postcommit'; Reset-Result
        Reject { Invoke-InstanceConvergence -Manifest $failed.Manifest -ProjectRoot $failed.Root -MarkerPath (Join-Path $failed.Root $script:MarkerRelativePath) -ActionName Install } 'COMMITTED' 'stable probe failure is honestly postcommit'
        $committed = Get-InstanceActivationContractState -Manifest $failed.Manifest -ProjectRoot $failed.Root
        Check ($committed.Operation.Phase -ceq 'COMMITTED' -and $script:CommandReasonCode -ceq 'INSTANCE_STABLE_ENTRY_FAILED' -and $script:CommandCleanupState -ceq 'PENDING') 'postcommit failure retains committed selection without success'
        $script:Mode = 'activated-handoff'; $failed = Fresh 'activated-handoff'; Reset-Result
        Reject { Invoke-InstanceConvergence -Manifest $failed.Manifest -ProjectRoot $failed.Root -MarkerPath (Join-Path $failed.Root $script:MarkerRelativePath) -ActionName Install } 'COMMITTED' 'activated handoff failure retains commit fact'
        $committed = Get-InstanceActivationContractState -Manifest $failed.Manifest -ProjectRoot $failed.Root
        Check ($committed.Operation.Phase -ceq 'COMMITTED' -and $script:CommandReasonCode -ceq 'INSTANCE_ACTIVATED_HANDOFF_FAILED' -and $script:CommandCleanupState -ceq 'PENDING') 'activated handoff reports decisive phase without rollback or replay'
        $result = @{ status = 'PASS'; evidence = 'HARNESS'; checks = $script:Checks.Count; results = @($script:Checks); native_children = 0; unity = 0; provider = 0; mcp = 0; history_recovery = 0 }
        [IO.File]::WriteAllText((Join-Path $run 'result.json'), ($result | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
        Write-Host ('PASS candidate handoff checks=' + $script:Checks.Count)
    } $package $run
} catch {
    [IO.File]::WriteAllText((Join-Path $run 'failure.txt'), ($_ | Out-String), [Text.UTF8Encoding]::new($false))
    throw
} finally { Stop-Transcript | Out-Null }
