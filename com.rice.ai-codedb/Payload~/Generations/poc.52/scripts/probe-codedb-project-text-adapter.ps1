#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$ExecutionBinding,[ValidateSet('All','Status','Search','Read','Stale')][string]$Check = 'All', [string]$Query = '',
    [switch]$Regex, [string]$Path = '', [int]$StartLine = 0, [int]$EndLine = 0, [ValidateRange(1,200)][int]$Limit = 20)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\codedb-project-common.ps1"
. (Join-Path $PSScriptRoot '..\shared\codedb-text-adapter-snapshot.ps1')
$context = Get-ProjectCodedbContext -ExecutionBinding $ExecutionBinding
Assert-CodedbUnityProject -Context $context
$script:hasFailure = $false
function Write-Fail { param([string]$Message) Write-Host "[FAIL] $Message"; $script:hasFailure = $true }
function Write-NoHit { param([string]$Message) Write-Host "[NO HIT] $Message" }
function Write-Hit { param([string]$Location) Write-Host "[HIT] $Location" }
function Get-FirstMeaningfulQuery { return '' }
function Invoke-SnapshotQuery {
    param([string]$Text = '', [bool]$UseRegex = $false, [int]$MaxResults = 20)
    return Invoke-CodedbAdapterSnapshot -Action query -Request @{ root = $context.UnityRoot; indexPath = $context.TextAdapterIndexPath;
        query = $Text; regex = $UseRegex; pathGlob = $Path; limit = $MaxResults }
}
function Find-TextAdapterMatches {
    param([string]$QueryText, [bool]$UseRegex, [int]$MaxResults)
    $result = Invoke-SnapshotQuery -Text $QueryText -UseRegex $UseRegex -MaxResults $MaxResults
    Write-Host ('[CODEDB_FRESHNESS] ' + ($result.freshness | ConvertTo-Json -Depth 8 -Compress))
    return $result
}
function Get-SourceFileLines {
    param(
        [Parameter(Mandatory = $true)]
        [string]$RelativePath
    )

    $fullPath = Join-Path $context.UnityRoot $RelativePath
    Assert-CodedbPathInside -Path $fullPath -Root $context.UnityRoot -Label "adapter source"

    if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
        throw "Source file is missing: $RelativePath"
    }

    return [System.IO.File]::ReadAllLines($fullPath)
}


function Invoke-TextAdapterRead {
    try {
        $targetPath = $Path.Trim()
        $targetLine = $StartLine

        if ([string]::IsNullOrWhiteSpace($targetPath)) {
            $queryText = $Query.Trim()
            if ([string]::IsNullOrWhiteSpace($queryText)) {
                $queryText = Get-FirstMeaningfulQuery
            }

            if ([string]::IsNullOrWhiteSpace($queryText)) {
                Write-NoHit "Shader adapter read found no indexed query candidate."
                return
            }

            $selection = Find-TextAdapterMatches -QueryText $queryText -UseRegex $Regex.IsPresent -MaxResults 1
            if ($selection.availability -ne 'usable' -or $selection.freshness.overall -ne 'FRESH') {
                Write-Host "[INCOMPLETE] Shader adapter read selection: $($selection.freshness.reason)"
                return
            }
            $matches = @($selection.entries)
            if ($matches.Count -eq 0 -and $selection.hasMore) {
                Write-Host "[INCOMPLETE] Shader adapter read selection: result limit reached."
                return
            }
            if ($matches.Count -eq 0) {
                Write-NoHit "Shader adapter read found no hit for: $queryText"
                return
            }

            $targetPath = $matches[0].Path
            $targetLine = $matches[0].Line
        }

        $lines = @(Get-SourceFileLines -RelativePath $targetPath)
        if ($lines.Length -eq 0) {
            Write-NoHit "Shader adapter read found an empty file: $targetPath"
            return
        }

        if ($targetLine -le 0) {
            $targetLine = 1
        }

        $start = [Math]::Max(1, $targetLine - 3)
        if ($StartLine -gt 0) {
            $start = [Math]::Min($StartLine, $lines.Length)
        }

        $end = $EndLine
        if ($end -le 0) {
            $end = [Math]::Min($lines.Length, $start + 8)
        } else {
            $end = [Math]::Min($end, $lines.Length)
        }

        if ($end -lt $start) {
            $end = $start
        }

        Write-Host "[OK] Shader adapter read $targetPath lines $start-$end."
        Write-Hit "${targetPath}:$start"
        for ($lineNumber = $start; $lineNumber -le $end; $lineNumber++) {
            $displayLine = $lines[$lineNumber - 1]
            Write-Host ("{0,5}: {1}" -f $lineNumber, $displayLine)
        }
    } catch {
        Write-Fail $_.Exception.Message
    }
}


try {
    if ($Check -in @('All','Status')) {
        $snapshot = Invoke-CodedbAdapterSnapshot -Action validate -Request @{ indexPath = $context.TextAdapterIndexPath }
        Write-Host "[OK] Shader adapter snapshot decoded: $($snapshot.file_count) file(s), $($snapshot.line_count) line(s); snapshot=$($snapshot.snapshot_id)"
    }
    if ($Check -in @('All','Search','Stale')) {
        $result = Invoke-SnapshotQuery -Text $Query -UseRegex $Regex.IsPresent -MaxResults $Limit
        Write-Host ('[CODEDB_FRESHNESS] ' + ($result.freshness | ConvertTo-Json -Depth 8 -Compress))
        if ($Check -eq 'Stale') {
            if ($result.freshness.overall -eq 'FRESH') { Write-Host '[OK] Shader adapter scope content verified.' }
            else { Write-Fail "$($result.freshness.overall): $($result.freshness.reason)" }
        } else {
            $complete = $result.freshness.overall -eq 'FRESH' -and -not $result.hasMore
            if (-not $complete) { Write-Host "[INCOMPLETE] Shader adapter snapshot search: $($result.freshness.reason)" }
            elseif (@($result.entries).Count -eq 0) { Write-NoHit "Shader adapter search found no hit for: $Query" }
            else { Write-Host "[OK] Shader adapter search found $(@($result.entries).Count) hit(s)." }
            foreach ($entry in @($result.entries)) { Write-Hit "$($entry.path):$($entry.line)" }
        }
    }
    if ($Check -in @('All','Read')) { Invoke-TextAdapterRead }
} catch { Write-Fail $_.Exception.Message }
if ($script:hasFailure) { exit 1 }
exit 0
