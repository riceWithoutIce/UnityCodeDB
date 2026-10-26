#requires -Version 5.1
param([Parameter(Mandatory=$true)][string]$RunRoot)
$ErrorActionPreference='Stop'
if($PSVersionTable.PSEdition -ne 'Desktop'){throw 'Use the production Windows PowerShell 5.1 host for this fixture.'}
$package=Split-Path $PSScriptRoot -Parent
$primary=Split-Path ((& git -C $package rev-parse --path-format=absolute --git-common-dir).Trim()) -Parent
$run=[IO.Path]::GetFullPath($RunRoot)
$boundary=[IO.Path]::GetFullPath((Join-Path $primary '.artifacts/tests/cdb-v0.3-install-quarantine-admission'))
if(-not $run.StartsWith($boundary+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Run must be task-owned'}
for($cursor=$run;$cursor;$cursor=Split-Path $cursor -Parent){if((Test-Path -LiteralPath $cursor) -and ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Redirected output'}}
if(Test-Path -LiteralPath $run){throw 'Preserve prior run'}
foreach($part in @('','local','tmp')){[void][IO.Directory]::CreateDirectory((Join-Path $run $part))}
$env:LOCALAPPDATA=Join-Path $run 'local';$env:TEMP=Join-Path $run 'tmp';$env:TMP=$env:TEMP
$env:RICE_CODEDB_PROJECT_INSTALL_ADMISSION=''
$parts=[Collections.Generic.List[string]]::new()
$inputs=@('Payload~/AIWork/codedb/shared/codedb-strict-json.ps1','Payload~/AIWork/codedb/shared/codedb-instance-manifest-contract.ps1','Payload~/AIWork/codedb/shared/codedb-text-adapter-output-contract.ps1','Payload~/AIWork/codedb/shared/codedb-mcp-registration-contract.ps1','Tools~/materialize-codedb-host-payload.ps1','Tools~/codedb-instance-engine.ps1')
foreach($relative in $inputs){
 $tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $package $relative),[ref]$tokens,[ref]$errors)
 if($errors.Count){throw "Production parse failed: $relative"};$beforeFunctions=$true
 foreach($statement in $ast.EndBlock.Statements){
  if($statement -is [Management.Automation.Language.FunctionDefinitionAst]){$beforeFunctions=$false;$parts.Add($statement.Extent.Text)}
  elseif($beforeFunctions -and (($statement -is [Management.Automation.Language.AssignmentStatementAst] -and $statement.Left.Extent.Text.StartsWith('$script:')) -or $statement -is [Management.Automation.Language.ForEachStatementAst])){$parts.Add($statement.Extent.Text)}
 }
}
$module=New-Module -ScriptBlock ([scriptblock]::Create($parts -join "`n"))
$manifest=@{evidence='HARNESS';base=(& git -C $package rev-parse HEAD).Trim();network='none';fixture=$run;local=$env:LOCALAPPDATA;temp=$env:TEMP;package=$package;processes='One test PowerShell; synthetic process observations; no Provider, Unity, MCP or process control';powershell=@{path=(Get-Process -Id $PID).Path;version=$PSVersionTable.PSVersion.ToString()};sources=@($inputs|ForEach-Object{@{path=$_;sha256=(Get-FileHash -LiteralPath (Join-Path $package $_) -Algorithm SHA256).Hash.ToLowerInvariant()}})}
[IO.File]::WriteAllText((Join-Path $run 'manifest.json'),($manifest|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
Start-Transcript -Path (Join-Path $run 'run.log')|Out-Null
try{& $module {
 param($package,$run)
 $script:Results=[Collections.Generic.List[object]]::new()
 function Check($condition,$label){if(-not $condition){throw "Assertion failed: $label"};$script:Results.Add(@{label=$label;state='PASS'});Write-Host "PASS $label"}
 function Record($path,$value){Assert-NoReparsePoint -Path $path -Root $run -Label 'fixture record';[void][IO.Directory]::CreateDirectory((Split-Path $path -Parent));[IO.File]::WriteAllText($path,($value|ConvertTo-Json -Depth 16),[Text.UTF8Encoding]::new($false))}
 function Reject($body,$reason,$label){$message='';try{& $body|Out-Null}catch{$message=$_.Exception.Message};Check ($message -like ('*'+$reason+'*')) ($label+' ['+$message+']')}
 # Only OS observations are replaced: production parsing/path/identity/admission stay intact.
 $script:WriterId=123456789;$script:OwnerId=234567890;$script:OwnerMode='absent';$script:WriterAlive=$true;$script:ProcessObservations=0
 function Get-MaterializerProcessIdentity {param([int]$ProcessId)
  if($ProcessId -eq $script:WriterId){return [pscustomobject]@{Alive=$script:WriterAlive;StartTicks='638962993000000000'}}
  if($ProcessId -ne $script:OwnerId){throw 'Undeclared process observation'};$script:ProcessObservations++
  switch($script:OwnerMode){
   'absent'{return [pscustomobject]@{Alive=$false;StartTicks=$null}}
   'live'{return [pscustomobject]@{Alive=$true;StartTicks='638962992000000001'}}
   'reused'{return [pscustomobject]@{Alive=$true;StartTicks='638962994000000001'}}
   'unknown'{return [pscustomobject]@{Alive=$true;StartTicks=$null}}
   'unavailable'{throw 'Synthetic inaccessible identity'}
   default{throw 'Undeclared process mode'}
  }
 }
 function Get-CimInstance {param($ClassName,$ErrorAction);return $script:Rows}
 $root=Join-Path $run 'project';foreach($dir in @('Assets','Packages','ProjectSettings')){[void][IO.Directory]::CreateDirectory((Join-Path $root $dir))}
 $manifest=Read-PayloadManifest -Root (Join-Path $package 'Payload~') -ProjectRoot $root
 $runtime=Join-Path (Get-InstanceActivationContractRoot -Manifest $manifest -ProjectRoot $root) 'supervisor';[void][IO.Directory]::CreateDirectory($runtime)
 $script:OriginatingActionId='1'*32;$actionRoot=Join-Path $env:LOCALAPPDATA ('Rice/CodeDB/manager-actions/'+$script:OriginatingActionId);$admission=Join-Path $actionRoot 'stage.admitted.json'
 Record (Join-Path $actionRoot 'action.json') @{execution_route='project-install-v1';action_id=$script:OriginatingActionId}
 Record $admission @{state='admitted';action_id=$script:OriginatingActionId;stage_id=('2'*64);project_root=$root;project_identity=(Get-MaterializerProjectIdentity -ProjectRoot $root)}
 Record (Join-Path $actionRoot 'stage.claim.json') @{state='claimed';action_id=$script:OriginatingActionId;stage_id=('2'*64);writer_pid=$script:WriterId;writer_start_utc_ticks='638962993000000000'}
 $script:Rows=@([pscustomobject]@{Name='powershell.exe';ProcessId=$PID;ParentProcessId=$script:WriterId;CommandLine='fixture child'},[pscustomobject]@{Name='powershell.exe';ProcessId=$script:WriterId;ParentProcessId=0;CommandLine='fixture writer'})
 $admit={$lock=Enter-MaterializerLock -ProjectRoot $root;try{Assert-ProjectInstallExecutionAdmission -Manifest $manifest -ProjectRoot $root -AdmissionPath $admission}finally{Exit-MaterializerLock -Lock $lock}}
 & $admit;Check ($script:ProcessObservations -eq 0) 'no-quarantine normal admission unchanged'
 $statePath=Join-Path $runtime ('supervisor-state.json.stale.1792636589842.'+('a'*32));$lockPath=Join-Path $runtime ('supervisor.lock.stale.1792636589842.'+('a'*32))
 $owner=[ordered]@{schema_version=3;evidence_schema_version=1;managed_by='com.rice.ai-codedb';role='project-local-supervisor';root=$root;project_identity=(Get-MaterializerProjectIdentity -ProjectRoot $root);runtime=$runtime;control_contract_id=$manifest.ControlContract.Id;control_contract_version=2;control_contract_schema_version=1;control_contract_sha256=$manifest.ControlContract.Sha256;control_namespace=$runtime;owner_identity_version=2;activation_epoch=('a'*32);pipe_name=(Get-RemoveIntegrationExpectedPipeName -ProjectRoot $root -NamespacePath $runtime);generation_id='removed-old-generation';target_generation_id='removed-old-generation';selected_generation_id='removed-old-generation';selected_instance_id=('b'*32);runtime_contract_sha256=('c'*64);supervisor_protocol_version=3;generation_disposition='CURRENT';lifecycle_id='historical';supervisor_id='historical';owner_epoch=('f'*32);owner_evidence=@{schema_version=1;pid=$script:OwnerId;process_start_identity='638962992000000000';executable_path=(Join-Path $run 'historical-node/node.exe');argv_sha256=('d'*64);command_line_sha256=('e'*64)};supervisor_pid=$script:OwnerId;publication_phase='state_published';owner_started_at_utc='2026-10-22T00:00:00Z'}
 Record $lockPath $owner
 $state=@{};foreach($key in $owner.Keys){$state[$key]=$owner[$key]};$state.publication_phase='listening';$state.readiness_state='maintenance';$state.updated_at_utc='2026-10-22T00:00:12Z';Record $statePath $state
 $before=@((Get-FileSha256 $statePath),(Get-FileSha256 $lockPath))
 $output=@(& $admit);Check ($output.Count -eq 0 -and $script:ProcessObservations -eq 1) 'historical selection and dynamic metadata do not require current Package closure'
 Check ((Get-FileSha256 $statePath) -ceq $before[0] -and (Get-FileSha256 $lockPath) -ceq $before[1]) 'accepted quarantine bytes preserved'
 $script:OwnerMode='live';Reject $admit 'original process is still alive' 'live original owner blocked'
 $script:OwnerMode='unknown';Reject $admit 'identity is unavailable' 'unknown original identity blocked'
 $script:OwnerMode='unavailable';Reject $admit 'identity is unavailable' 'inaccessible original identity blocked'
 $script:OwnerMode='reused';& $admit;Check $true 'changed start identity proves PID reuse without touching replacement';$script:OwnerMode='absent'
 function Fault($file,$change,$reason,$label){$bytes=[IO.File]::ReadAllBytes($file);try{$doc=(Read-BoundedJsonDocument -Path $file -Label 'fixture fault' -MaximumBytes 262144).Document;& $change $doc;Record $file $doc;Reject $admit $reason $label}finally{[IO.File]::WriteAllBytes($file,$bytes)}}
 $savedLock=[IO.File]::ReadAllBytes($lockPath);try{[IO.File]::Delete($lockPath);Reject $admit 'complete state and lock pair' 'missing counterpart blocked'}finally{[IO.File]::WriteAllBytes($lockPath,$savedLock)}
 Fault $lockPath {param($d)$d.owner_epoch='0'*32} 'disagree' 'conflicting owner epoch blocked'
 Fault $lockPath {param($d)$d.owner_evidence.process_start_identity='638962991000000000'} 'different owners' 'conflicting process start blocked'
 Fault $lockPath {param($d)$d.project_identity='sha256:'+('0'*64)} 'historical Supervisor identity' 'foreign project blocked'
 Fault $lockPath {param($d)$d.control_namespace=$run} 'historical Supervisor identity' 'foreign control namespace blocked'
 Fault $lockPath {param($d)$d.owner_evidence.argv_sha256='invalid'} 'process evidence is malformed' 'malformed process fingerprint blocked'
 $savedState=[IO.File]::ReadAllBytes($statePath);$savedOwner=[IO.File]::ReadAllBytes($lockPath)
 try{
  foreach($file in @($statePath,$lockPath)){$d=(Read-BoundedJsonDocument -Path $file -Label 'fixture start identity' -MaximumBytes 262144).Document;$d.owner_evidence.process_start_identity='638962992000000001';Record $file $d}
  Reject $admit 'invalid or not comparable' 'uncomparable recorded start remains blocked even when PID is absent'
 }finally{[IO.File]::WriteAllBytes($statePath,$savedState);[IO.File]::WriteAllBytes($lockPath,$savedOwner)}
 $stateBytes=[IO.File]::ReadAllBytes($statePath);try{[IO.File]::WriteAllBytes($statePath,[byte[]]::new(262145));Reject $admit 'bounded size' 'oversized quarantine blocked'}finally{[IO.File]::WriteAllBytes($statePath,$stateBytes)}
 foreach($name in @('unknown.json','supervisor-state.json','supervisor.lock','supervisor-takeover.claim')){$file=Join-Path $runtime $name;try{Record $file @{};Reject $admit 'owner, takeover or unknown execution evidence' ('current/unknown record blocked: '+$name)}finally{[IO.File]::Delete($file)}}
 # Real task-owned junction exercises the production path guard.
 $redirect=Join-Path $runtime ('supervisor-state.json.stale.1.'+('3'*32));$target=Join-Path $run 'junction-target';[void][IO.Directory]::CreateDirectory($target)
 try{New-Item -ItemType Junction -Path $redirect -Target $target|Out-Null;Reject $admit 'reparse point' 'redirected quarantine entry blocked'}finally{if(Test-Path -LiteralPath $redirect){[IO.Directory]::Delete($redirect)}}
 $extras=[Collections.Generic.List[string]]::new()
 try{foreach($n in 1..32){$suffix=$n.ToString()+'.'+('4'*32);foreach($prefix in @('supervisor-state.json','supervisor.lock')){$file=Join-Path $runtime ($prefix+'.stale.'+$suffix);Record $file $owner;$extras.Add($file)}};Reject $admit 'pair count exceeds' 'quarantine count bounded at 32 pairs'}finally{foreach($file in $extras){[IO.File]::Delete($file)}}
 # Accepted quarantine cannot mask pending/incomplete history or its canonical anchor.
 $history=Join-Path $runtime ('operation-history/'+('5'*32)+'.json')
 $operation=@{schema_version=1;managed_by='com.rice.ai-codedb';operation_id=('5'*32);key='fixture';request_id=('6'*32);name='materialize:Uninstall';lane='maintenance';state='queued';phase='queued';owner_epoch=('f'*32);project_identity=(Get-MaterializerProjectIdentity -ProjectRoot $root);root=$root;runtime=$runtime;selected_instance_id=('b'*32);selected_generation_id='removed-old-generation';runtime_contract_sha256=('c'*64);child=$null;started_at_utc='2026-10-22T00:00:00Z';completed_at_utc='2026-10-22T00:00:01Z';result=@{exit_code=0;stdout='';stderr='';timed_out=$false;output_overflow=$false;output_drain_incomplete=$false};execution_disposition='NO_CHILD'}
 $canonicalPath=Join-Path $runtime 'operation.json'
 try{
  Record $history $operation;Reject $admit 'pending or unbound execution' 'accepted pair cannot hide queued history'
  $operation.state='completed';$operation.phase='completed';$operation.result.output_drain_incomplete=$true;Record $history $operation;Reject $admit 'incomplete or unknown' 'accepted pair cannot hide incomplete output'
  $operation.result.output_drain_incomplete=$false;Record $history $operation;Reject $admit 'no current operation anchor' 'accepted pair cannot bypass canonical history anchor'
  $operation.execution_disposition='UNKNOWN';Record $history $operation;[IO.File]::WriteAllBytes($canonicalPath,[IO.File]::ReadAllBytes($history))
  Reject $admit 'execution disposition is unknown' 'accepted pair cannot bypass unknown child execution'
  $operation.execution_disposition='CHILD_ADMITTED';$operation.state='failed';$operation.phase='failed';$operation.result.exit_code=1;Record $history $operation;[IO.File]::WriteAllBytes($canonicalPath,[IO.File]::ReadAllBytes($history))
  $historyBefore=Get-FileSha256 $history
  Reject $admit 'child evidence is missing' 'accepted pair rejects admitted history without child evidence'
  Check ((Get-FileSha256 $history) -ceq $historyBefore -and (Get-FileSha256 $canonicalPath) -ceq $historyBefore) 'missing child refusal preserves canonical and historical evidence'
 }finally{[IO.File]::Delete($history);[IO.File]::Delete($canonicalPath)}
 $script:WriterAlive=$false;Reject $admit 'writer process identity' 'quarantine grants no writer ownership';$script:WriterAlive=$true
 $script:Rows+=,[pscustomobject]@{Name='node.exe';ProcessId=345678901;ParentProcessId=0;CommandLine=('node --root '+$root)};Reject $admit 'project-bound execution' 'quarantine cannot admit live competing project execution';$script:Rows=$script:Rows[0..1]
 Check ((Get-FileSha256 $statePath) -ceq $before[0] -and (Get-FileSha256 $lockPath) -ceq $before[1]) 'all admission cases preserve original quarantine'
 Record (Join-Path $run 'result.json') @{state='PASS';evidence='HARNESS';cases=$script:Results.Count;results=$script:Results;production_entry='Assert-ProjectInstallExecutionAdmission';process_control=0;consumer_access=0;provider_execution=0;network='none'}
 Write-Host ('PASS quarantine admission cases='+$script:Results.Count+'; HARNESS, not real Install acceptance')
} $package $run}catch{[IO.File]::WriteAllText((Join-Path $run 'failure.txt'),($_|Out-String),[Text.UTF8Encoding]::new($false));throw}finally{Stop-Transcript|Out-Null}
