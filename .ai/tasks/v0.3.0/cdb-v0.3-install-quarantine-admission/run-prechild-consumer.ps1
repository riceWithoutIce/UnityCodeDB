param([Parameter(Mandatory=$true)][string]$RunRoot)
$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$package=Join-Path $repo 'com.rice.ai-codedb'
$run=[IO.Path]::GetFullPath($RunRoot)
$boundary=Join-Path $repo '.artifacts/tests/s32-install'
if(-not $run.StartsWith($boundary+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Outside task output'}
if(Test-Path -LiteralPath $run){throw 'Preserve previous output'}
for($cursor=$run;$cursor;$cursor=Split-Path $cursor -Parent){if((Test-Path -LiteralPath $cursor) -and ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Redirected output'}}
foreach($part in @('','tmp','local')){[void][IO.Directory]::CreateDirectory((Join-Path $run $part))}
$env:LOCALAPPDATA=Join-Path $run 'local';$env:TEMP=Join-Path $run 'tmp';$env:TMP=$env:TEMP
$node=(Get-Command node.exe -ErrorAction Stop).Source
$files=@('Tools~/codedb-project-supervisor.mjs','Tests~/test-codedb-project-supervisor.mjs',
 'Tools~/codedb-instance-engine.ps1','Tools~/materialize-codedb-host-payload.ps1',
 'Payload~/AIWork/codedb/shared/codedb-strict-json.ps1',
 'Payload~/AIWork/codedb/shared/codedb-instance-manifest-contract.ps1')
$manifest=@{evidence='HARNESS';base=(& git -C $repo rev-parse HEAD).Trim();network='none';
 roots=@{checkout=$repo;output=$run;tmp=$env:TEMP;local=$env:LOCALAPPDATA};
 roles='Node VM producer and Windows PowerShell locked consumer only; no service starts';
 node=@{path=$node;version=(& $node --version);sha256=(Get-FileHash $node).Hash.ToLowerInvariant()};
 powershell=@{path=(Get-Process -Id $PID).Path;version=$PSVersionTable.PSVersion.ToString()};
 sources=@($files|ForEach-Object{@{path=$_;sha256=(Get-FileHash (Join-Path $package $_)).Hash.ToLowerInvariant()}})}
[IO.File]::WriteAllText((Join-Path $run 'manifest.json'),($manifest|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
& $node (Join-Path $package 'Tests~/test-codedb-project-supervisor.mjs') --s32-disposition-fixture (Join-Path $run 'producer') 2>&1 | Tee-Object -FilePath (Join-Path $run 'producer.log')
if($LASTEXITCODE -ne 0){throw 'Producer failed'}
& (Join-Path $PSScriptRoot 'test-prechild-consumer.ps1') -RunRoot $run -PackageRoot $package 2>&1 | Tee-Object -FilePath (Join-Path $run 'consumer.log')
