#requires -Version 5.1
# Shared PS entrypoint; codec and policy are owned by the adjacent Node module.
function Invoke-CodedbAdapterSnapshot {
    param([ValidateSet('build','query','validate')][string]$Action, [Parameter(Mandatory = $true)]$Request)
    $modulePath = Join-Path $PSScriptRoot 'codedb-text-adapter-snapshot.mjs'
    $json = ConvertTo-Json -InputObject $Request -Depth 12 -Compress
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
    $node = (Get-Command node -ErrorAction Stop).Source
    $output = & $node $modulePath $Action $encoded
    if ($LASTEXITCODE -ne 0) { throw "Adapter snapshot $Action failed (exit $LASTEXITCODE)." }
    return ($output | ConvertFrom-Json -ErrorAction Stop)
}

function Publish-CodedbAdapterArtifact {
    param([string]$SourcePath, [string]$DestinationPath)
    if (-not [IO.File]::Exists($SourcePath)) { throw "Missing generated adapter artifact: $SourcePath" }
    if ([IO.File]::Exists($DestinationPath)) {
        $backup = $SourcePath + '.previous'
        try { [IO.File]::Replace($SourcePath, $DestinationPath, $backup, $true) }
        finally { if ([IO.File]::Exists($backup)) { [IO.File]::Delete($backup) } }
    } else { [IO.File]::Move($SourcePath, $DestinationPath) }
}

function Publish-CodedbAdapterSnapshot {
    param([string]$BuildRoot, [string]$DestinationRoot, [scriptblock]$BeforeCommit)
    foreach ($name in @('files.jsonl','manifest.json')) {
        Publish-CodedbAdapterArtifact -SourcePath (Join-Path $BuildRoot $name) -DestinationPath (Join-Path $DestinationRoot $name)
    }
    # In-process barrier seam for isolated tests; production passes no callback.
    if ($null -ne $BeforeCommit) { & $BeforeCommit }
    Publish-CodedbAdapterArtifact -SourcePath (Join-Path $BuildRoot 'index.jsonl') -DestinationPath (Join-Path $DestinationRoot 'index.jsonl')
}
