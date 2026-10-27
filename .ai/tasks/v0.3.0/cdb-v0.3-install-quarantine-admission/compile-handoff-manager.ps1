param(
    [Parameter(Mandatory=$true)][string]$ReferenceManifest,
    [Parameter(Mandatory=$true)][string]$DefinesResponse,
    [Parameter(Mandatory=$true)][string]$RunRoot
)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$package = Join-Path $repo 'com.rice.ai-codedb'
$run = [IO.Path]::GetFullPath($RunRoot)
$boundary = Join-Path $repo '.artifacts/tests/candidate-handoff'
if (-not $run.StartsWith($boundary + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Outside task output' }
if (Test-Path -LiteralPath $run) { throw 'Preserve prior output' }
for ($cursor=$run; $cursor; $cursor=Split-Path $cursor -Parent) {
    if ((Test-Path -LiteralPath $cursor) -and ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Redirected output' }
}
function Hash($path) { (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() }
$prior = Get-Content -LiteralPath $ReferenceManifest -Raw | ConvertFrom-Json
foreach ($entry in @($prior.tools) + @($prior.references)) {
    if ((Hash $entry.path) -cne $entry.sha256) { throw 'Existing compiler/reference input drift' }
}
$dotnet = @($prior.tools | Where-Object { [IO.Path]::GetFileName($_.path) -eq 'dotnet.exe' })[0].path
$csc = @($prior.tools | Where-Object { [IO.Path]::GetFileName($_.path) -eq 'csc.dll' })[0].path
$defines = @([IO.File]::ReadAllLines($DefinesResponse) | Where-Object { $_ -match '^-define:' })
if (-not $defines.Count) { throw 'Existing compiler defines unavailable' }
foreach ($part in @('', 'tmp', 'local')) { [void][IO.Directory]::CreateDirectory((Join-Path $run $part)) }
$editor = @(Get-ChildItem -LiteralPath (Join-Path $package 'Editor') -Filter '*.cs' -File | Sort-Object Name)
$tests = @(Get-ChildItem -LiteralPath (Join-Path $package 'Tests/Editor') -Filter '*.cs' -File | Sort-Object Name)
$common = @('-target:library', '-langversion:9.0', '-nologo', '-debug:portable') + $defines + @($prior.references | ForEach-Object { '-r:"' + $_.path + '"' })
$dll = Join-Path $run 'Rice.AICodedb.Editor.dll'
[IO.File]::WriteAllLines((Join-Path $run 'editor.rsp'), [string[]]($common + @('-out:"' + $dll + '"') + @($editor | ForEach-Object { '"' + $_.FullName + '"' })))
[IO.File]::WriteAllLines((Join-Path $run 'tests.rsp'), [string[]]($common + @('-out:"' + (Join-Path $run 'Rice.AICodedb.Editor.Tests.dll') + '"', '-r:"' + $dll + '"') + @($tests | ForEach-Object { '"' + $_.FullName + '"' })))
$manifest = @{ evidence='STATIC_COMPILE'; base=(& git -C $repo rev-parse HEAD).Trim(); tools=$prior.tools; references=$prior.references;
    reference_manifest_sha256=(Hash $ReferenceManifest); defines_response_sha256=(Hash $DefinesResponse);
    sources=@(($editor + $tests) | ForEach-Object { @{path=$_.FullName; sha256=(Hash $_.FullName)} });
    output=$run; network='none'; unity=0; test_execution=0; role='existing C# compiler only; no Editor launch' }
[IO.File]::WriteAllText((Join-Path $run 'manifest.json'), ($manifest | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
foreach ($name in @('editor', 'tests')) {
    $psi = [Diagnostics.ProcessStartInfo]::new()
    $psi.FileName=$dotnet; $psi.UseShellExecute=$false; $psi.CreateNoWindow=$true; $psi.WorkingDirectory=$run
    $psi.RedirectStandardOutput=$true; $psi.RedirectStandardError=$true
    $psi.Arguments='"' + $csc + '" /noconfig /nostdlib "@' + (Join-Path $run ($name + '.rsp')) + '"'
    $psi.EnvironmentVariables['TEMP']=Join-Path $run 'tmp'; $psi.EnvironmentVariables['TMP']=Join-Path $run 'tmp'
    $psi.EnvironmentVariables['LOCALAPPDATA']=Join-Path $run 'local'
    $child=[Diagnostics.Process]::Start($psi)
    $stdout=$child.StandardOutput.ReadToEndAsync(); $stderr=$child.StandardError.ReadToEndAsync()
    if (-not $child.WaitForExit(60000)) { throw ('Compiler timeout; owned PID=' + $child.Id) }
    [IO.File]::WriteAllText((Join-Path $run ($name + '.log')), $stdout.Result + [Environment]::NewLine + $stderr.Result, [Text.UTF8Encoding]::new($false))
    $exitCode=$child.ExitCode; $child.Dispose()
    if ($exitCode -ne 0) { throw ($name + ' compilation failed; inspect retained log') }
    Write-Output ('PASS ' + $name + ' static compilation')
}
[IO.File]::WriteAllText((Join-Path $run 'result.json'), '{"status":"PASS","evidence":"STATIC_COMPILE","unity":0,"test_execution":0}', [Text.UTF8Encoding]::new($false))
