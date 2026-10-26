param([Parameter(Mandatory=$true)][string]$RunRoot,
      [Parameter(Mandatory=$true)][string]$PackageRoot)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if($PSVersionTable.PSEdition -ne 'Desktop'){throw 'Use Windows PowerShell 5.1'}
$repository=Split-Path ([IO.Path]::GetFullPath($PackageRoot)) -Parent
$run=[IO.Path]::GetFullPath($RunRoot)
$boundary=Join-Path $repository '.artifacts/tests/s32-install'
if(-not $run.StartsWith($boundary+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Output outside worktree test root'}
$output=Join-Path $run 'consumer-result.json'
if(Test-Path -LiteralPath $output){throw 'Preserve previous result'}
$setup=Join-Path $repository '.ai/tasks/v0.3.0/cdb-v0.3-p0-s32-install-project-command-closure/test-admission.ps1'
# Reuse original locked-admission setup. Only OS and retained-instance facts
# are synthetic; production admission, JSON, terminal and disposition readers run.
. $setup -RunRoot $run -PackageRoot $PackageRoot -SetupOnly
$fixture=Get-Content -LiteralPath (Join-Path $run 'producer/fixtures.json') -Raw | ConvertFrom-Json
$runtime=Join-Path (Get-InstanceActivationContractRoot -Manifest $manifest -ProjectRoot $project) 'supervisor'
if(-not (Test-RemoveIntegrationPathEqual -Left $runtime -Right $fixture.context.runtime)){throw 'Producer/consumer context mismatch'}
$script:Retained=$true
function Get-InstanceRemovalIntents {
 param($Manifest,$ProjectRoot)
 [pscustomobject]@{InstanceId=$script:Evidence.InstanceId;InstanceRoot=$script:Evidence.InstanceRoot;
 Document=[pscustomobject]@{schema_version=1;state_id=('a'*32)}}
}
$canonical=Join-Path $runtime 'operation.json'
$historyRoot=Join-Path $runtime 'operation-history'
$checks=[Collections.Generic.List[string]]::new()
function Check([string]$label,[bool]$refused,[string]$reason=''){
 $caught=$false;$lock=$null;$message=''
 try{
  $lock=Enter-MaterializerLock -ProjectRoot $project
  Assert-ProjectInstallExecutionAdmission -Manifest $manifest -ProjectRoot $project -AdmissionPath $admission
 }catch{$caught=$true;$message=$_.Exception.Message}
 finally{Exit-MaterializerLock -Lock $lock}
 if($caught -ne $refused){throw "Unexpected admission ${label}: $message"}
 if($reason -and $message -notlike ('*'+$reason+'*')){throw "Admission $label produced unexpected reason: $message"}
}
function Select-ProducerCase([string]$name){
 foreach($id in @($fixture.cases.operationId | Select-Object -Unique)){
  $p=Join-Path $historyRoot ($id+'.json');if(Test-Path -LiteralPath $p){[IO.File]::Delete($p)}
 }
 if(Test-Path -LiteralPath $canonical){[IO.File]::Delete($canonical)}
 $case=@($fixture.cases | Where-Object name -CEQ $name)
 if($case.Count -ne 1){throw 'Missing producer case'}
 Copy-Item -LiteralPath $case[0].path -Destination $canonical
 Copy-Item -LiteralPath $case[0].path -Destination (Join-Path $historyRoot ($case[0].operationId+'.json'))
}
function Expect([string]$label,[bool]$rejected,[string]$reason=''){
 Check $label $rejected $reason
 $checks.Add($label)
}
$inputHashes=@($fixture.cases | ForEach-Object {@{path=$_.path;sha256=(Get-FileSha256 -Path $_.path)}})
try {
 Select-ProducerCase 'pre-admission-mismatch-no-child'
 Expect 'failed pre-child Probe NO_CHILD accepted by full locked Install admission' $false
 $d=Get-Content -LiteralPath $canonical -Raw | ConvertFrom-Json
 if($d.state -cne 'failed' -or $d.result.exit_code -ne 1){throw 'Command failure changed to success'}
 $checks.Add('accepted execution remains original failed command')
 Select-ProducerCase 'ready-no-child'
 Expect 'existing ready NO_CHILD still accepted' $false
 Select-ProducerCase 'pre-admission-persistence-failed'
 Expect 'failed publication remains UNKNOWN and refused' $true 'execution disposition is unknown'
 Select-ProducerCase 'legacy-missing'
 Expect 'legacy missing disposition remains refused' $true 'execution disposition is unknown'
 foreach($name in @('capture-failed','second-capture-missing')){
  Select-ProducerCase $name
  Expect ($name+' remains refused') $true 'child evidence is missing'
 }
 Select-ProducerCase 'no-child-conflict'
 Expect 'NO_CHILD conflicting child remains refused' $true 'conflicts with child evidence'
 Select-ProducerCase 'pre-admission-mismatch-no-child'
 $d=Get-Content -LiteralPath $canonical -Raw | ConvertFrom-Json
 $d.execution_disposition='UNKNOWN'
 Json $canonical $d;Json (Join-Path $historyRoot ($d.operation_id+'.json')) $d
 Expect 'explicit historical UNKNOWN is not inferred from the same mismatch text' $true 'execution disposition is unknown'
 Select-ProducerCase 'pre-admission-mismatch-no-child'
 $d=Get-Content -LiteralPath $canonical -Raw | ConvertFrom-Json
 $d.result.output_drain_incomplete=$true
 Json $canonical $d;Json (Join-Path $historyRoot ($d.operation_id+'.json')) $d
 Expect 'NO_CHILD does not bypass terminal completeness' $true 'incomplete or unknown'
 Select-ProducerCase 'pre-admission-mismatch-no-child'
 $hidden=@($fixture.cases | Where-Object name -CEQ 'hidden-running')[0]
 Copy-Item -LiteralPath $hidden.path -Destination (Join-Path $historyRoot ($hidden.operationId+'.json'))
 Expect 'canonical NO_CHILD does not hide pending history' $true 'pending or unbound execution'
 foreach($p in $inputHashes){if((Get-FileSha256 -Path $p.path) -cne $p.sha256){throw 'Producer input bytes changed'}}
 $checks.Add('all producer input bytes preserved')
 $record=@{status='PASS';evidence='HARNESS';checks=$checks.Count;results=@($checks);
 production_entry='Assert-ProjectInstallExecutionAdmission';os_observations='synthetic';
 retained_instance_closure='synthetic';provider=0;unity=0;mcp=0;runtime_access=0;inputs=$inputHashes}
 [IO.File]::WriteAllText($output,($record|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
 Write-Output ('PASS pre-child producer -> full Install admission; checks='+$checks.Count)
} catch {
 [IO.File]::WriteAllText((Join-Path $run 'consumer-failure.txt'),($_|Out-String),[Text.UTF8Encoding]::new($false));throw
}
