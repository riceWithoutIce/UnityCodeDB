$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$sourceRsp = Join-Path $root '.artifacts/tests/candidate-handoff/manager-compile-01/editor.rsp'
$run = Join-Path $root '.artifacts/tests/shutdown-diagnostics/compile-01'
if (Test-Path -LiteralPath $run) { Remove-Item -LiteralPath $run -Recurse -Force }
New-Item -ItemType Directory -Path $run | Out-Null
$lines = [IO.File]::ReadAllLines($sourceRsp)
$output = Join-Path $run 'Rice.AICodedb.Editor.dll'
$new = [Collections.Generic.List[string]]::new()
foreach ($line in $lines) {
    if ($line -match 'AICodedbEditorLifecycle\.cs"$') {
        $new.Add('"' + (Join-Path $root 'com.rice.ai-codedb/Editor/AICodedbShutdownEvidence.cs') + '"')
    }
    if ($line -match '^-out:') { $new.Add('-out:"' + $output + '"') } else { $new.Add($line) }
}
$rsp = Join-Path $run 'editor.rsp'
[IO.File]::WriteAllLines($rsp, $new, [Text.UTF8Encoding]::new($false))
$dotnet = 'F:\unity\unity-2022.3.62f3\Editor\Data\NetCoreRuntime\dotnet.exe'
$csc = 'F:\unity\unity-2022.3.62f3\Editor\Data\DotNetSdkRoslyn\csc.dll'
$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = $dotnet
$start.UseShellExecute = $false
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
$start.Arguments = '"' + $csc + '" /noconfig /nostdlib "@' + $rsp + '"'
$start.WorkingDirectory = $run
$child = [Diagnostics.Process]::Start($start)
$stdout = $child.StandardOutput.ReadToEndAsync()
$stderr = $child.StandardError.ReadToEndAsync()
$child.WaitForExit()
$log = $stdout.Result + "`n" + $stderr.Result
[IO.File]::WriteAllText((Join-Path $run 'compiler.log'), $log, [Text.UTF8Encoding]::new($false))
Write-Output ('EXIT=' + $child.ExitCode)
Write-Output $log
if ($child.ExitCode -ne 0) { exit $child.ExitCode }
Get-FileHash -LiteralPath $output -Algorithm SHA256
$testSourceRsp = Join-Path $root '.artifacts/tests/candidate-handoff/manager-compile-01/tests.rsp'
$testOutput = Join-Path $run 'Rice.AICodedb.Editor.Tests.dll'
$testLines = [IO.File]::ReadAllLines($testSourceRsp)
$testNew = [Collections.Generic.List[string]]::new()
foreach ($line in $testLines) {
    if ($line -match '-out:"[^"]*manager-compile-01\\Rice\.AICodedb\.Editor\.Tests\.dll"') {
        $testNew.Add('-out:"' + $testOutput + '" -r:"' + $output + '"')
    } elseif ($line -match 'manager-compile-01\\Rice\.AICodedb\.Editor\.dll') {
        $testNew.Add('-r:"' + $output + '"')
    } else { $testNew.Add($line) }
}
$testRsp = Join-Path $run 'tests.rsp'
[IO.File]::WriteAllLines($testRsp, $testNew, [Text.UTF8Encoding]::new($false))
$testStart = [Diagnostics.ProcessStartInfo]::new()
$testStart.FileName = $dotnet; $testStart.UseShellExecute = $false
$testStart.RedirectStandardOutput = $true; $testStart.RedirectStandardError = $true
$testStart.Arguments = '"' + $csc + '" /noconfig /nostdlib "@' + $testRsp + '"'
$testStart.WorkingDirectory = $run
$testChild = [Diagnostics.Process]::Start($testStart)
$testOut = $testChild.StandardOutput.ReadToEndAsync(); $testErr = $testChild.StandardError.ReadToEndAsync()
$testChild.WaitForExit()
[IO.File]::WriteAllText((Join-Path $run 'tests-compiler.log'), $testOut.Result + "`n" + $testErr.Result, [Text.UTF8Encoding]::new($false))
Write-Output ('TESTS_EXIT=' + $testChild.ExitCode)
Write-Output ($testOut.Result + "`n" + $testErr.Result)
if ($testChild.ExitCode -ne 0) { exit $testChild.ExitCode }
Get-FileHash -LiteralPath $testOutput -Algorithm SHA256
