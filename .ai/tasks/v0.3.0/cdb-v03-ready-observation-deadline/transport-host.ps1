param([Parameter(Mandatory=$true)][string]$RunRoot,[Parameter(Mandatory=$true)][string]$PacketFile,[switch]$F2)
$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$run=[IO.Path]::GetFullPath($RunRoot)
if (-not $run.StartsWith((Join-Path $repo '.artifacts/tests/'),[StringComparison]::OrdinalIgnoreCase)) {throw 'Output boundary'}
$priorPath=Join-Path $repo '.artifacts/tests/candidate-handoff/manager-compile-yy/manifest.json'
$prior=Get-Content -LiteralPath $priorPath -Raw|ConvertFrom-Json
function Hash($p){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()}
foreach($e in @($prior.tools)+@($prior.references)){if((Hash $e.path) -cne $e.sha256){throw 'Compiler/reference drift'}}
$dotnet=@($prior.tools|?{[IO.Path]::GetFileName($_.path) -eq 'dotnet.exe'})[0].path
$csc=@($prior.tools|?{[IO.Path]::GetFileName($_.path) -eq 'csc.dll'})[0].path
$boundary=if($F2){'f2-unity-boundary.cs'}else{'assembled-unity-boundary.cs'}
$consumer=if($F2){'f2-consumer.cs'}else{'transport-consumer.cs'}
$sources=@(Get-ChildItem -LiteralPath (Join-Path $repo 'com.rice.ai-codedb/Editor') -Filter '*.cs' -File|Sort-Object Name|% FullName)+@((Join-Path $PSScriptRoot $boundary),(Join-Path $PSScriptRoot $consumer))
$defines=@([IO.File]::ReadAllLines((Join-Path $repo '.artifacts/tests/candidate-handoff/manager-compile-yy/editor.rsp'))|?{$_ -match '^-define:'})
$dll=Join-Path $run 'AssembledConsumer.dll'
$rsp=Join-Path $run 'assembled.rsp'
[IO.File]::WriteAllLines($rsp,[string[]](@('-target:library','-langversion:9.0','-nologo','-debug:portable','-nowarn:0436')+$defines+@($prior.references|%{'-r:"'+$_.path+'"'})+@('-out:"'+$dll+'"')+@($sources|%{'"'+$_+'"'})))
$manifest=@{evidence='ASSEMBLED_ISOLATED';tools=$prior.tools;references=$prior.references;host=@{path=(Get-Process -Id $PID).Path;sha256=(Hash (Get-Process -Id $PID).Path)};
 sources=@($sources|%{@{path=$_;sha256=(Hash $_)}});packet_sha256=(Hash $PacketFile);unity=0;nunit=0;native_unity_boundary='Application only';
 environment=@{TEMP=$env:TEMP;TMP=$env:TMP;LOCALAPPDATA=$env:LOCALAPPDATA;CODEDB_ASSEMBLED_PROJECT=$env:CODEDB_ASSEMBLED_PROJECT};
 f2=[bool]$F2}
$manifest|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $run 'consumer-input.json') -Encoding UTF8
& $dotnet $csc /noconfig /nostdlib "@$rsp" *> (Join-Path $run 'compile.log')
if($LASTEXITCODE -ne 0){throw 'Assembled compile failed; retained compile.log'}
# Resolve existing pinned managed Unity references. No native Unity is loaded or
# launched. Native callbacks are skipped by the explicit Application boundary.
foreach($reference in $prior.references){
    if([IO.Path]::GetFileName($reference.path) -like 'Unity*.dll'){
        [void][System.Runtime.Loader.AssemblyLoadContext]::Default.LoadFromAssemblyPath($reference.path)
    }
}
$asm=[Reflection.Assembly]::LoadFrom($dll)
try { $result=$asm.GetType('Rice.AI.Codedb.Editor.F2Consumer').GetMethod('Run').Invoke($null,@($PacketFile)) } catch { $_ | Format-List * -Force; throw }
[IO.File]::WriteAllText((Join-Path $run 'consumer-result.json'),$result,[Text.UTF8Encoding]::new($false))
Write-Output $result
