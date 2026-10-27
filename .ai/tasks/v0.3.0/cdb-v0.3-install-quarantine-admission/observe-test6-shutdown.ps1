[CmdletBinding()]
param(
    [ValidateSet('Validate','Launch','Capture')][string]$Mode = 'Validate',
    [Parameter(Mandatory)][string]$ConfigPath,
    [int]$TargetProcessId,
    [long]$TargetStartTicks
)
$ErrorActionPreference = 'Stop'
$cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$run = [IO.Path]::GetFullPath($cfg.run)
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$owned = [IO.Path]::GetFullPath((Join-Path $repo '.artifacts/tests/install-handoff'))
if (-not $run.StartsWith($owned + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Output escaped the task artifact root.' }
for ($ancestor = Get-Item -LiteralPath $run; $null -ne $ancestor; $ancestor = $ancestor.Parent) {
    if (($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Output ancestor is a reparse point.' }
}
function Write-Record([string]$Name, $Value) {
    $path = Join-Path $run $Name
    $Value | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $path -Encoding utf8NoBOM
}
function Assert-Target([int]$ProcessNumber, [long]$StartTicks) {
    $target = Get-Process -Id $ProcessNumber -ErrorAction Stop
    if ($target.StartTime.ToUniversalTime().Ticks -ne $StartTicks -or $target.Path -ine $cfg.editor) { throw 'Process identity changed.' }
    $info = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessNumber"
    $projectMatch = [regex]::Match($info.CommandLine, '(?i)(?:^|\s)"?-projectpath"?\s+(?:"([^"]+)"|(\S+))')
    $projectArg = if ($projectMatch.Groups[1].Success) { $projectMatch.Groups[1].Value } else { $projectMatch.Groups[2].Value }
    if (-not $projectMatch.Success -or [IO.Path]::GetFullPath($projectArg) -ine [IO.Path]::GetFullPath($cfg.project)) { throw 'Target is not the exact Test6 Editor.' }
    if ($info.CommandLine -match '(?i)assetimportworker|(?:^|\s)"?-batchmode') { throw 'Import worker or batch process rejected.' }
    return $target
}
$native = @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class Test6ShutdownDump {
    [DllImport("dbghelp.dll", SetLastError=true)]
    public static extern bool MiniDumpWriteDump(IntPtr process, uint processId,
        SafeFileHandle file, uint type, IntPtr exception, IntPtr streams, IntPtr callback);
}
'@
if (-not ('Test6ShutdownDump' -as [type])) { Add-Type -TypeDefinition $native }
if ($Mode -eq 'Validate') {
    foreach ($required in @($cfg.editor, $cfg.powershell, (Join-Path $cfg.project 'ProjectSettings/ProjectVersion.txt'))) {
        if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw 'A configured prerequisite is absent.' }
    }
    'VALIDATE_PASS: script loaded and native declaration compiled; no Unity launch or dump performed.'
    exit 0
}
if ($Mode -eq 'Capture') {
    try {
        $target = Assert-Target $TargetProcessId $TargetStartTicks
        $threads = @($target.Threads | ForEach-Object {
            [ordered]@{ id=$_.Id; state=[string]$_.ThreadState }
        })
        Write-Record 'threads.json' @{ utc=[DateTime]::UtcNow.ToString('o'); pid=$target.Id; threads=$threads }
        $target = Assert-Target $TargetProcessId $TargetStartTicks
        $dumpPath = Join-Path $run 'unity-shutdown.dmp'
        $stream = [IO.File]::Open($dumpPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
        try {
            # Normal thread contexts/stacks + unloaded modules + virtual-memory map + thread info.
            # No full-memory or private-heap option; managed stack reconstruction is not guaranteed.
            $ok = [Test6ShutdownDump]::MiniDumpWriteDump($target.Handle, [uint32]$target.Id,
                $stream.SafeFileHandle, [uint32]0x1820, [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero)
            if (-not $ok) { throw ('MiniDumpWriteDump Win32 error ' + [Runtime.InteropServices.Marshal]::GetLastWin32Error()) }
        } finally { $stream.Dispose() }
        Write-Record 'capture.json' @{ status='DUMP_CAPTURED'; utc=[DateTime]::UtcNow.ToString('o'); pid=$target.Id; dump_type='0x1820'; bytes=(Get-Item -LiteralPath $dumpPath).Length; sha256=(Get-FileHash -LiteralPath $dumpPath -Algorithm SHA256).Hash; managed_stacks='NOT_GUARANTEED'; retention='PROTECTED' }
        exit 0
    } catch {
        Write-Record 'capture.json' @{ status='CAPTURE_FAILED'; utc=[DateTime]::UtcNow.ToString('o'); error=$_.Exception.Message }
        exit 1
    }
}
# Launch is invoked by the human using the prepared CMD file, never by the agent.
$launchReceipt = Join-Path $run 'launched.json'
if (Test-Path -LiteralPath $launchReceipt) { throw 'This one-attempt run was already launched; automatic replay is disabled.' }
$existing = @(Get-CimInstance Win32_Process -Filter "Name='Unity.exe'" | Where-Object {
    $match = [regex]::Match($_.CommandLine, '(?i)(?:^|\s)"?-projectpath"?\s+(?:"([^"]+)"|(\S+))')
    $value = if ($match.Groups[1].Success) { $match.Groups[1].Value } else { $match.Groups[2].Value }
    $match.Success -and [IO.Path]::GetFullPath($value) -ieq [IO.Path]::GetFullPath($cfg.project)
})
if ($existing.Count -ne 0) { throw 'Test6 is already open; no second Editor will be started.' }
foreach ($binding in $cfg.bindings) {
    if ((Get-FileHash -LiteralPath $binding.path -Algorithm SHA256).Hash -ine $binding.sha256) { throw 'Frozen candidate binding changed.' }
}
Write-Record 'launched.json' @{ status='LAUNCH_RESERVED'; utc=[DateTime]::UtcNow.ToString('o'); single_attempt=$true }
$editorProcess = $null
$captureProcess = $null
try {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName=$cfg.editor; $start.UseShellExecute=$false
    $start.WorkingDirectory=$cfg.project
    foreach ($arg in @('-projectPath',$cfg.project,'-logFile',(Join-Path $run 'Editor-Test6.log'))) { $start.ArgumentList.Add($arg) }
    $start.Environment['CODEDB_EDITOR_DIAGNOSTICS']='1'
    $editorProcess=[Diagnostics.Process]::Start($start)
    $startTicks=$editorProcess.StartTime.ToUniversalTime().Ticks
    Write-Record 'launched.json' @{ status='EDITOR_LAUNCHED'; utc=[DateTime]::UtcNow.ToString('o'); pid=$editorProcess.Id; start_utc_ticks=$startTicks; diagnostics='child_environment_only'; ready_wait_max_seconds=600; capture_at_seconds_after_arm=45; capture_max_seconds=30 }
    Write-Host 'Wait for Test6 Manager Ready. Then press ENTER here and immediately close Test6 normally.'
    Write-Host 'Do not kill Unity until CAPTURE FINISHED / observer exit is reported. Other Unity projects are not targeted.'
    $readyClock=[Diagnostics.Stopwatch]::StartNew()
    $armed=$false
    while ($readyClock.Elapsed.TotalSeconds -lt 600) {
        if ($editorProcess.HasExited) { break }
        if ([Console]::KeyAvailable -and [Console]::ReadKey($true).Key -eq [ConsoleKey]::Enter) { $armed=$true; break }
        Start-Sleep -Milliseconds 250
    }
    if (-not $armed) {
        $state = if ($editorProcess.HasExited) { 'EXITED_BEFORE_ARM' } else { 'NOT_ARMED_TIMEOUT' }
        Write-Record 'result.json' @{status=$state; utc=[DateTime]::UtcNow.ToString('o'); unity_stopped_by_observer=$false }
        Write-Host $state
        exit 0
    }
    $null=Assert-Target $editorProcess.Id $startTicks
    Write-Record 'armed.json' @{ utc=[DateTime]::UtcNow.ToString('o'); pid=$editorProcess.Id; meaning='Human reports Ready; close now. Timer starts before the close gesture, not exact shutdown onset.' }
    Write-Host 'ARMED: close Test6 normally now. At 45 seconds, one capture will run if Unity remains alive.'
    $closeClock=[Diagnostics.Stopwatch]::StartNew()
    while (-not $editorProcess.HasExited -and $closeClock.Elapsed.TotalSeconds -lt 45) { Start-Sleep -Milliseconds 250 }
    if ($editorProcess.HasExited) {
        Write-Record 'result.json' @{ status='EXITED_WITHIN_WINDOW'; utc=[DateTime]::UtcNow.ToString('o'); arm_to_exit_observation_ms=$closeClock.ElapsedMilliseconds; exit_code=$editorProcess.ExitCode; natural_exit='HUMAN_CONFIRMATION_REQUIRED'; unity_stopped_by_observer=$false }
        Write-Host 'EXITED_WITHIN_WINDOW: no dump needed. Please report how you closed Unity.'
        exit 0
    }
    $null=Assert-Target $editorProcess.Id $startTicks
    $collector=[Diagnostics.ProcessStartInfo]::new()
    $collector.FileName=$cfg.powershell; $collector.UseShellExecute=$false; $collector.CreateNoWindow=$true
    foreach ($arg in @('-NoProfile','-File',$PSCommandPath,'-Mode','Capture','-ConfigPath',$ConfigPath,'-TargetProcessId',[string]$editorProcess.Id,'-TargetStartTicks',[string]$startTicks)) { $collector.ArgumentList.Add($arg) }
    $captureProcess=[Diagnostics.Process]::Start($collector)
    if (-not $captureProcess.WaitForExit(30000)) {
        # Only the exact helper created above may be terminated; never stop Unity or descendants.
        $captureProcess.Kill(); $null=$captureProcess.WaitForExit(3000)
        Write-Record 'result.json' @{ status='CAPTURE_HELPER_TIMEOUT'; utc=[DateTime]::UtcNow.ToString('o'); unity_stopped_by_observer=$false; partial_dump='DO_NOT_TREAT_AS_VALID' }
    } else {
        Write-Record 'result.json' @{ status='CAPTURE_ATTEMPT_FINISHED'; utc=[DateTime]::UtcNow.ToString('o'); helper_exit_code=$captureProcess.ExitCode; capture=(Get-Content -LiteralPath (Join-Path $run 'capture.json') -Raw | ConvertFrom-Json); unity_stopped_by_observer=$false; root_cause='NOT_ESTABLISHED' }
    }
    Write-Host 'CAPTURE FINISHED. Observer stopped. You may now decide whether to force-close a hung Unity.'
} catch {
    Write-Record 'result.json' @{ status='OBSERVER_FAILED'; utc=[DateTime]::UtcNow.ToString('o'); error=$_.Exception.Message; unity_stopped_by_observer=$false }
    throw
} finally {
    if ($null -ne $captureProcess) { $captureProcess.Dispose() }
    if ($null -ne $editorProcess) { $editorProcess.Dispose() }
}
