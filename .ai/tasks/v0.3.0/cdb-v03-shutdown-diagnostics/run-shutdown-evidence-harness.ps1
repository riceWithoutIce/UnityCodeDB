$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$run = Join-Path $root '.artifacts/tests/shutdown-diagnostics/evidence-harness-01'
if (Test-Path -LiteralPath $run) { Remove-Item -LiteralPath $run -Recurse -Force }
New-Item -ItemType Directory -Path $run | Out-Null
$rspBase = Join-Path $root '.artifacts/tests/candidate-handoff/manager-compile-01/editor.rsp'
$lines = [IO.File]::ReadAllLines($rspBase)
$new = [Collections.Generic.List[string]]::new()
foreach ($line in $lines) {
    if ($line -match '^-out:') { continue }
    if ($line -eq '-target:library') { continue }
    if ($line -match '\\com\.rice\.ai-codedb\\Editor\\.*\.cs"$') { continue }
    if ($line -match 'AssemblyInfo\.cs"$') { continue }
    $new.Add($line)
}
$source = Join-Path $root 'com.rice.ai-codedb/Editor/AICodedbShutdownEvidence.cs'
$harness = Join-Path $root '.ai/tasks/v0.3.0/cdb-v03-shutdown-diagnostics/ShutdownEvidenceHarness.cs'
$out = Join-Path $run 'ShutdownEvidenceHarness.exe'
$new.Insert(0, '-target:exe')
$new.Insert(1, '-out:"' + $out + '"')
$new.Add('"' + $source + '"')
$new.Add('"' + $harness + '"')
$rsp = Join-Path $run 'harness.rsp'
[IO.File]::WriteAllLines($rsp, $new, [Text.UTF8Encoding]::new($false))
$dotnet = 'F:\unity\unity-2022.3.62f3\Editor\Data\NetCoreRuntime\dotnet.exe'
$csc = 'F:\unity\unity-2022.3.62f3\Editor\Data\DotNetSdkRoslyn\csc.dll'
$psi = [Diagnostics.ProcessStartInfo]::new(); $psi.FileName=$dotnet; $psi.UseShellExecute=$false; $psi.RedirectStandardOutput=$true; $psi.RedirectStandardError=$true; $psi.Arguments='"'+$csc+'" /noconfig /nostdlib "@'+$rsp+'"'; $psi.WorkingDirectory=$run
$p=[Diagnostics.Process]::Start($psi);$o=$p.StandardOutput.ReadToEndAsync();$e=$p.StandardError.ReadToEndAsync();$p.WaitForExit();[IO.File]::WriteAllText((Join-Path $run 'compile.log'),$o.Result+"`n"+$e.Result,[Text.UTF8Encoding]::new($false));if($p.ExitCode -ne 0){throw $o.Result+$e.Result}
$mono='F:\unity\unity-2022.3.62f3\Editor\Data\MonoBleedingEdge\bin\mono.exe'; & $mono $out | Tee-Object -FilePath (Join-Path $run 'run.log'); if($LASTEXITCODE -ne 0){throw 'Harness failed'}
[IO.File]::WriteAllText((Join-Path $run 'result.json'),('{"status":"PASS","evidence":"RECORDER_HARNESS"}'),[Text.UTF8Encoding]::new($false))
