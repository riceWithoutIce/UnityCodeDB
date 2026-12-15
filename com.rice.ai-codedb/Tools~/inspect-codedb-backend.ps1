$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$mode = $env:CODEDB_NATIVE_MODE
$target = $env:CODEDB_NATIVE_PATH
$targets = $env:CODEDB_NATIVE_PATHS
function Get-Entry([string]$literal) {
    try { return Get-Item -LiteralPath $literal -Force -ErrorAction Stop }
    catch [System.Management.Automation.ItemNotFoundException] { return $null }
}
function Get-PathFacts([string]$literal) {
    $entry = Get-Entry $literal
    if ($null -eq $entry) { return @{ exists = $false } }
    $directory = $entry -is [System.IO.DirectoryInfo]
    $ordinary = $directory -or ($entry -is [System.IO.FileInfo])
    $reparse = (($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
    return @{ exists = $true; ordinary = [bool]$ordinary; directory = [bool]$directory; reparse = [bool]$reparse }
}
$document = switch ($mode) {
    'inspect' {
        if ([string]::IsNullOrEmpty($target) -or -not [string]::IsNullOrEmpty($targets)) { throw 'Missing or conflicting fixed path' }
        Get-PathFacts $target
        break
    }
    'inspect-batch' {
        if (-not [string]::IsNullOrEmpty($target) -or [string]::IsNullOrEmpty($targets) -or
            [System.Text.Encoding]::UTF8.GetByteCount($targets) -gt 16384) { throw 'Invalid batch selector' }
        # Preserve singleton/nested arrays on Windows PowerShell 5.1 by parsing
        # inside a fixed object. The lexical frame still rejects scalar input.
        if (-not $targets.StartsWith('[') -or -not $targets.EndsWith(']')) { throw 'Batch must be a JSON array' }
        $parsed = ConvertFrom-Json -InputObject ('{"paths":' + $targets + '}') -ErrorAction Stop
        if ($parsed.paths -isnot [Array]) { throw 'Batch paths must remain an array' }
        $paths = $parsed.paths
        if ($paths.Count -lt 1 -or $paths.Count -gt 32) { throw 'Batch path count limit' }
        foreach ($literal in $paths) {
            if ($literal -isnot [string] -or $literal.Length -lt 3 -or $literal.Length -gt 32767 -or
                $literal -notmatch '^[A-Za-z]:\\' -or $literal -match '[\x00-\x1f\x7f<>"|?*]' -or
                $literal.Substring(2).Contains(':')) { throw 'Invalid literal batch path' }
        }
        $rows = [System.Collections.Generic.List[object]]::new()
        foreach ($literal in $paths) { $rows.Add(@{ path = $literal; facts = (Get-PathFacts $literal) }) }
        @{ paths = @($rows.ToArray()) }
        break
    }
    'processes' {
        if (-not [string]::IsNullOrEmpty($target) -or -not [string]::IsNullOrEmpty($targets)) { throw 'Process snapshot has no path selector' }
        $processes = [System.Collections.Generic.List[object]]::new()
        foreach ($entry in Get-CimInstance -ClassName Win32_Process -ErrorAction Stop) {
            if ($entry.ProcessId -eq 0) { continue }
            if ($processes.Count -ge 16384) { throw 'Process inventory limit' }
            if ($null -eq $entry.CreationDate) { throw 'Unknown process creation time' }
            $creation = $entry.CreationDate.ToUniversalTime().ToString('o', [Globalization.CultureInfo]::InvariantCulture)
            $executable = $(if ([string]::IsNullOrEmpty($entry.ExecutablePath)) { $null } else { [string]$entry.ExecutablePath })
            $processes.Add(@{ pid = [long]$entry.ProcessId; parentPid = [long]$entry.ParentProcessId; creation = $creation; executable = $executable })
        }
        @{ processes = @($processes.ToArray()) }
        break
    }
    default { throw 'Unsupported helper mode' }
}
$json = ConvertTo-Json -InputObject $document -Depth 6 -Compress
if ([System.Text.Encoding]::UTF8.GetByteCount($json) -gt 2097152) { throw 'Helper byte limit' }
[Console]::Write($json)
