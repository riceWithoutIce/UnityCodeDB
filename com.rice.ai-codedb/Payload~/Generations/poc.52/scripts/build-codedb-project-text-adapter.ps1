#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$ExecutionBinding,[ValidateSet('Manual','Automatic')][string]$Reason = 'Manual')
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\codedb-project-common.ps1"
. (Join-Path $PSScriptRoot '..\shared\codedb-text-adapter-snapshot.ps1')
$context = Get-ProjectCodedbContext -ExecutionBinding $ExecutionBinding
Assert-CodedbUnityProject -Context $context
New-ProjectCodedbTextAdapterRuntime -Context $context
function Enter-TextAdapterBuildLock {
    param(
        [Parameter(Mandatory = $true)]
        [string]$LockPath
    )

    for ($attempt = 0; $attempt -lt 2; $attempt++) {
        try {
            $stream = [System.IO.File]::Open(
                $LockPath,
                [System.IO.FileMode]::CreateNew,
                [System.IO.FileAccess]::Write,
                [System.IO.FileShare]::None
            )
            $metadata = [pscustomobject]@{
                schemaVersion = 1
                processId = $PID
                createdAtUtc = [System.DateTime]::UtcNow.ToString("o")
                reason = $Reason
            } | ConvertTo-Json -Compress
            $bytes = [System.Text.UTF8Encoding]::new($false).GetBytes($metadata + [System.Environment]::NewLine)
            $stream.Write($bytes, 0, $bytes.Length)
            $stream.Flush($true)
            return $stream
        } catch [System.IO.IOException] {
            if ($attempt -gt 0) {
                throw "Shader adapter build lock could not be acquired: $LockPath"
            }

            $ownerPid = 0
            try {
                $owner = Get-Content -LiteralPath $LockPath -Raw | ConvertFrom-Json
                [void][int]::TryParse([string]$owner.processId, [ref]$ownerPid)
            } catch {
                throw "Shader adapter build lock is active or unreadable: $LockPath"
            }

            if ($ownerPid -gt 0 -and $null -ne (Get-Process -Id $ownerPid -ErrorAction SilentlyContinue)) {
                throw "Shader adapter build is already running under PID $ownerPid."
            }

            Remove-Item -LiteralPath $LockPath -Force
        }
    }

    throw "Shader adapter build lock could not be acquired: $LockPath"
}

$buildId = "build-$PID-$([Guid]::NewGuid().ToString('N'))"
$buildRoot = Join-Path $context.TextAdapterTempRoot $buildId
$lockPath = Join-Path $context.TextAdapterTempRoot 'adapter-build.lock'
$lockStream = $null
try {
    [void][IO.Directory]::CreateDirectory($buildRoot)
    $lockStream = Enter-TextAdapterBuildLock -LockPath $lockPath
    $manifest = Invoke-CodedbAdapterSnapshot -Action build -Request @{
        root = $context.UnityRoot; outputRoot = $buildRoot; snapshotId = $buildId; reason = $Reason.ToLowerInvariant()
        providerName = $context.ProviderName; output = ($context.ProviderRuntimeRelativePath + '/adapter/text-index')
    }
    # Diagnostic projections first; index is the sole atomic commit point.
    Publish-CodedbAdapterSnapshot -BuildRoot $buildRoot -DestinationRoot $context.TextAdapterRoot
    Write-Host "[OK] Shader/HLSL text adapter built: $($manifest.fileCount) file(s), $($manifest.lineCount) line(s)."
    Write-Host ([ordered]@{ action = 'adapter_built'; snapshot_id = $manifest.snapshot_id; file_count = $manifest.fileCount; line_count = $manifest.lineCount } | ConvertTo-Json -Compress)
} finally {
    if ($null -ne $lockStream) { $lockStream.Dispose(); Remove-Item -LiteralPath $lockPath -Force -ErrorAction SilentlyContinue }
    # The path is a fixed owned build child, never an input source path.
    if ([IO.Path]::GetDirectoryName($buildRoot) -ne [IO.Path]::GetFullPath($context.TextAdapterTempRoot)) { throw 'Invalid owned build root.' }
    Remove-Item -LiteralPath $buildRoot -Recurse -Force -ErrorAction SilentlyContinue
}
