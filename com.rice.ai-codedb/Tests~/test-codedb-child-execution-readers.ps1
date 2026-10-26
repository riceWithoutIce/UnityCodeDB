param([Parameter(Mandatory=$true)][string]$RunRoot,
    [ValidateSet('PowerShell','CSharp')][string]$Mode='PowerShell',
    [ValidatePattern('^[0-9]{2}$')][string]$Attempt='01')
$ErrorActionPreference='Stop'
$package=Split-Path $PSScriptRoot -Parent
$primary=Split-Path ((& git -C $package rev-parse --path-format=absolute --git-common-dir).Trim()) -Parent
$run=[IO.Path]::GetFullPath($RunRoot)
$boundary=[IO.Path]::GetFullPath((Join-Path $primary '.artifacts/tests/cdb-v0.3-install-quarantine-admission'))
if(-not $run.StartsWith($boundary+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Run must be task-owned'}
for($cursor=$run;$cursor;$cursor=Split-Path $cursor -Parent){if((Test-Path -LiteralPath $cursor) -and ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Redirected output'}}
$utf8=[Text.UTF8Encoding]::new($false)
$output=Join-Path $run ($Mode+'-'+$Attempt+'-result.json')
if(Test-Path -LiteralPath $output){throw 'Preserve prior reader results'}
if(Test-Path -LiteralPath (Join-Path $run ($Mode+'-'+$Attempt+'-failure.txt'))){throw 'Preserve prior reader failure'}
$fixture=Get-Content -LiteralPath (Join-Path $run 'fixtures.json') -Raw | ConvertFrom-Json
$results=[Collections.Generic.List[object]]::new()
function Check($condition,$label){if(-not $condition){throw "Assertion failed: $label"};$results.Add(@{label=$label;state='PASS'});Write-Host "PASS $label"}
try {
 if($Mode -eq 'PowerShell') {
  if($PSVersionTable.PSEdition -ne 'Desktop'){throw 'Production PowerShell readers require Windows PowerShell 5.1'}
  $parts=[Collections.Generic.List[string]]::new()
  foreach($relative in @('Payload~/AIWork/codedb/shared/codedb-strict-json.ps1','Tools~/materialize-codedb-host-payload.ps1','Tools~/codedb-instance-engine.ps1')) {
   $tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $package $relative),[ref]$tokens,[ref]$errors)
   if($errors.Count){throw "Production parse failed: $relative"}
   foreach($statement in $ast.EndBlock.Statements){if($statement -is [Management.Automation.Language.FunctionDefinitionAst]){$parts.Add($statement.Extent.Text)}}
  }
  $module=New-Module -ScriptBlock ([scriptblock]::Create($parts -join "`n"))
  foreach($case in $fixture.cases) {
   $before=(Get-FileHash -LiteralPath $case.file -Algorithm SHA256).Hash
   $accepted=& $module {
    param($file,$root,$runtime)
    $script:ManagedBy='com.rice.ai-codedb'
    $document=(Read-BoundedJsonDocument -Path $file -Label 'producer fixture' -MaximumBytes 262144).Document
    $a=$false;$b=$false;$messages=@()
    try{Assert-ProjectInstallTerminalResult -Document $document;Assert-ProjectInstallExecutionDisposition -Document $document;$a=$true}catch{$messages+=$_.Exception.Message}
    try{Assert-RemoveIntegrationTerminalOperation -Document $document -ProjectRoot $root -NamespacePath $runtime -Selection ([pscustomobject]@{InstanceId=$document.selected_instance_id;GenerationId=$document.selected_generation_id}) -HistoryAuthorities @([pscustomobject]@{RuntimeContractSha256=$document.runtime_contract_sha256});$b=$true}catch{$messages+=$_.Exception.Message}
    return [pscustomobject]@{Install=$a;Remove=$b;Messages=$messages}
   } $case.file $fixture.context.root $fixture.context.runtime
   Check ($accepted.Install -eq $case.accepted -and $accepted.Remove -eq $case.accepted) ($case.name+': Install/Remove agree ['+($accepted.Messages -join '; ')+']')
   Check ((Get-FileHash -LiteralPath $case.file -Algorithm SHA256).Hash -ceq $before) ($case.name+': original bytes preserved')
  }
  $vector=Get-Content -LiteralPath (Join-Path $run 'vectors.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $actual=& $module {param($values)ConvertTo-SupervisorArgvJson -Arguments $values} $vector.argv
  Check ($actual -ceq $vector.json) 'PowerShell argv serialization matches original JavaScript controls and Unicode'
  $retention=& $module {
   param($run,$source)
   $script:ManagedBy='com.rice.ai-codedb';$script:InstanceControlRelativePath='control';$script:InstancesRelativePath='instances'
   # Only contract-root resolution is synthetic; production retention and all
   # disposition/close/terminal validators run. OS probing is forbidden here.
   function Get-InstanceActivationContractRoot {param($Manifest,$ProjectRoot)Join-Path $ProjectRoot 'contract'}
   function Get-InstanceProjectPath {param($ProjectRoot,$RelativePath,$Label)Join-Path $ProjectRoot $RelativePath}
   function Assert-RemoveIntegrationV2ProcessAbsent {throw 'Unexpected OS probe for observed-close history'}
   $project=Join-Path $run 'retention';$runtime=Join-Path $project 'contract/supervisor';$history=Join-Path $runtime 'operation-history'
   foreach($p in @($history,(Join-Path $project 'control'))){[void][IO.Directory]::CreateDirectory($p)}
   $text=[IO.File]::ReadAllText($source);$protected=@()
   foreach($n in 1..264){
    $d=$text|ConvertFrom-Json;$d.operation_id=$n.ToString('x32');$d.child_execution.operation_id=$d.operation_id
    $d.root=$project;$d.runtime=$runtime;$d.project_identity=Get-MaterializerProjectIdentity -ProjectRoot $project;$d.name='materialize:Probe'
    if($n -eq 261){$d.child_execution.close=$null}
    if($n -eq 262){$d.state='failed';$d.phase='failed';$d.result.exit_code=7}
    if($n -eq 263){$d.PSObject.Properties.Remove('child_execution')}
    $path=Join-Path $history ($d.operation_id+'.json');[IO.File]::WriteAllText($path,($d|ConvertTo-Json -Depth 20),[Text.UTF8Encoding]::new($false))
    if($n -ge 261){$protected+=@{Path=$path;Sha256=Get-FileSha256 -Path $path}}
    if($n -eq 264){[IO.File]::WriteAllBytes((Join-Path $runtime 'operation.json'),[IO.File]::ReadAllBytes($path))}
   }
   $lock=[pscustomobject]@{Stream=[IO.MemoryStream]::new()}
   try{Invoke-SupervisorHistoryRetention -Manifest ([pscustomobject]@{RuntimeContractSha256=$d.runtime_contract_sha256}) -ProjectRoot $project -Lock $lock}finally{$lock.Stream.Dispose()}
   $stable=$true;foreach($p in $protected){if(-not (Test-Path -LiteralPath $p.Path) -or (Get-FileSha256 -Path $p.Path) -cne $p.Sha256){$stable=$false}}
   [pscustomobject]@{Count=@(Get-ChildItem -LiteralPath $history -File).Count;Stable=$stable}
  } $run ($fixture.cases|Where-Object name -eq 'closed-success').file
  Check ($retention.Count -eq 132 -and $retention.Stable) 'Routine retention accepts observed close without null-child probing and preserves canonical/open/failed/legacy bytes'
 } else {
  if($PSVersionTable.PSEdition -ne 'Core'){throw 'Offline C# fixture uses PowerShell Core compiler; no Unity is started'}
  $sources=@('Editor/AICodedbStrictJson.cs','Editor/AICodedbSupervisorTerminalEvidence.cs','Tests~/child-execution-terminal-fixture.cs') | ForEach-Object {Join-Path $package $_}
  Add-Type -Path $sources
  $csRoot=Join-Path $run 'csharp';[void][IO.Directory]::CreateDirectory($csRoot)
  foreach($case in $fixture.cases) {
   $document=Get-Content -LiteralPath $case.file -Raw -Encoding UTF8 | ConvertFrom-Json
   $document.manager_action_id='6'*32
   $path=Join-Path $csRoot ($case.name+'.json')
   [IO.File]::WriteAllText($path,($document|ConvertTo-Json -Depth 32),$utf8)
   $actual=[Rice.AI.Codedb.Editor.ChildExecutionTerminalFixture]::Read($path,$fixture.context.root,$fixture.context.packageRoot,$csRoot)
   Check (($actual -eq 'Terminal') -eq $case.csharp) ($case.name+': exact C# Uninstall reader '+$actual)
  }
  $vector=Get-Content -LiteralPath (Join-Path $run 'vectors.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  Check ([Rice.AI.Codedb.Editor.ChildExecutionTerminalFixture]::ArgvJson([string[]]$vector.argv) -ceq $vector.json) 'C# argv escaping matches original JavaScript controls and Unicode'
 }
 [IO.File]::WriteAllText($output,(@{state='PASS';mode=$Mode;checks=$results.Count;results=$results;evidence='OFFLINE_PRODUCTION_READER_HARNESS';unity='NOT_RUN';consumer_access=0}|ConvertTo-Json -Depth 8),$utf8)
} catch {[IO.File]::WriteAllText((Join-Path $run ($Mode+'-'+$Attempt+'-failure.txt')),($_|Out-String),$utf8);throw}
