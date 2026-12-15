$ErrorActionPreference = 'Stop'
try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $inspectPath = $env:CODEDB_PREFLIGHT_PATH
    if ([string]::IsNullOrWhiteSpace($inspectPath)) { throw 'Missing inspection path.' }
    $attributes = [System.IO.File]::GetAttributes($inspectPath)
    $entry = Get-Item -LiteralPath $inspectPath -Force -ErrorAction Stop
    if ($entry -is [System.IO.DirectoryInfo]) { $kind = 'Directory' }
    elseif ($entry -is [System.IO.FileInfo]) { $kind = 'File' }
    else { throw 'Unsupported filesystem entry.' }
    if (($kind -eq 'Directory') -ne (($attributes -band [System.IO.FileAttributes]::Directory) -ne 0)) {
        throw 'Conflicting entry kind.'
    }
    $reparse = ($attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0
    [Console]::Out.WriteLine((@{ kind = $kind; reparse = [bool]$reparse } | ConvertTo-Json -Compress))
    exit 0
}
catch {
    [Console]::Error.WriteLine('PATH_INSPECTION_FAILED')
    exit 1
}
