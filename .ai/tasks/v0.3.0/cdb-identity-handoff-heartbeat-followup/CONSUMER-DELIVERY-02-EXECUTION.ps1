param(
    [Parameter(Mandatory=$true)][string]$ConsumerRoot,
    [Parameter(Mandatory=$true)][string]$SourcePackage,
    [Parameter(Mandatory=$true)][string]$DestinationPackage,
    [Parameter(Mandatory=$true)][string]$BackupRoot,
    [Parameter(Mandatory=$true)][string]$ReceiptPath
)
$ErrorActionPreference = 'Stop'
$phase = 'PREFLIGHT'
$status = 'FAILED_STOPPED'
$errorDetail = ''
$before = [ordered]@{}; $beforeProtectedRecords = @()
$after = [ordered]@{}; $afterProtectedRecords = @()
$copyCount = 0
$copyBytes = 0
function Assert-NoReparse([string]$Path, [string]$Label) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "$Label is a reparse point: $Path" }
}
function Assert-TreeNoReparse([string]$Root, [string]$Label) {
    Assert-NoReparse $Root $Label
    foreach ($item in @(Get-ChildItem -LiteralPath $Root -Force -Recurse -ErrorAction Stop)) {
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "$Label contains a reparse point: $($item.FullName)" }
    }
}
function Hash-File([string]$Path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant() }
function Get-TreeInventory([string]$Root) {
    $files = @(Get-ChildItem -LiteralPath $Root -Recurse -File | Sort-Object FullName)
    $items = foreach ($file in $files) {
        $relative = $file.FullName.Substring($Root.Length + 1).Replace('\','/')
        [ordered]@{path=$relative; length=$file.Length; sha256=(Hash-File $file.FullName)}
    }
    [ordered]@{file_count=$files.Count; total_bytes=(($files | Measure-Object Length -Sum).Sum); files=@($items)}
}
function Replace-Bytes([byte[]]$Bytes, [byte[]]$Old, [byte[]]$New) {
    $matches = [Collections.Generic.List[int]]::new()
    for ($i=0; $i -le $Bytes.Length - $Old.Length; $i++) {
        $same = $true
        for ($j=0; $j -lt $Old.Length; $j++) { if ($Bytes[$i + $j] -ne $Old[$j]) { $same = $false; break } }
        if ($same) { $matches.Add($i) }
    }
    if ($matches.Count -ne 1) { throw "Expected exactly one CodeDB reference, found $($matches.Count)" }
    $output = New-Object byte[] ($Bytes.Length - $Old.Length + $New.Length)
    [Array]::Copy($Bytes, 0, $output, 0, $matches[0])
    [Array]::Copy($New, 0, $output, $matches[0], $New.Length)
    [Array]::Copy($Bytes, $matches[0] + $Old.Length, $output, $matches[0] + $New.Length, $Bytes.Length - $matches[0] - $Old.Length)
    return $output
}
try {
    $consumer = [IO.Path]::GetFullPath($ConsumerRoot)
    $source = [IO.Path]::GetFullPath($SourcePackage)
    $destination = [IO.Path]::GetFullPath($DestinationPackage)
    $backup = [IO.Path]::GetFullPath($BackupRoot)
    $manifestPath = Join-Path $consumer 'Packages/manifest.json'
    $lockPath = Join-Path $consumer 'Packages/packages-lock.json'
    $oldRef = 'file:../../Packages/e642737-lifecycle-evidence/com.rice.ai-codedb'
    $newRef = 'file:../../Packages/89ebc1f-retained-cleanup-scheduling/com.rice.ai-codedb'
    if (-not (Test-Path -LiteralPath $consumer -PathType Container)) { throw 'Consumer root missing.' }
    if (-not (Test-Path -LiteralPath $source -PathType Container)) { throw 'Exported source Package missing.' }
    if (Test-Path -LiteralPath $destination) { throw 'Destination Package already exists.' }
    if (Test-Path -LiteralPath $backup) { throw 'Backup directory already exists.' }
    Assert-TreeNoReparse $source 'Exported source Package'
    foreach ($parent in @((Split-Path $destination -Parent), (Split-Path $backup -Parent))) {
        if (Test-Path -LiteralPath $parent) { Assert-NoReparse $parent 'Destination parent' }
    }
    $unity = @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object {$_.Name -match '^Unity(\.exe)?$' -and $_.CommandLine -and $_.CommandLine.IndexOf('CodedbTest_2',[StringComparison]::OrdinalIgnoreCase) -ge 0})
    if ($unity.Count -ne 0) { throw 'CodedbTest_2 Unity process is still running.' }
    $manifestBytes = [IO.File]::ReadAllBytes($manifestPath)
    $lockBytes = [IO.File]::ReadAllBytes($lockPath)
    $oldBytes = [Text.Encoding]::UTF8.GetBytes($oldRef)
    $newBytes = [Text.Encoding]::UTF8.GetBytes($newRef)
    $before.manifest_sha256 = (Hash-File $manifestPath)
    $before.lock_sha256 = (Hash-File $lockPath)
    $before.source_inventory = Get-TreeInventory $source
    $priorPackage = Join-Path (Split-Path $consumer -Parent) 'Packages/e642737-lifecycle-evidence/com.rice.ai-codedb'
    if (Test-Path -LiteralPath $priorPackage) { Assert-TreeNoReparse $priorPackage 'Prior Package'; $before.prior_inventory = Get-TreeInventory $priorPackage }
    $protected = @(
        (Join-Path $consumer '.codex/config.toml'),
        (Join-Path $consumer 'AIWork/.runtime/codedb/control/current-instance.json'),
        (Join-Path $consumer 'Assets/CodeDBValidation/CodeDBQueryProbe.cs'),
        (Join-Path $consumer 'Assets/CodeDBValidation/CodeDBQueryProbe.cs.meta'),
        (Join-Path $consumer 'Assets/CodeDBValidation/CodeDBFreshnessProbeS41.cs'),
        (Join-Path $consumer 'Assets/CodeDBValidation/CodeDBFreshnessProbeS41.cs.meta')
    )
    $pointerPath = Join-Path $consumer 'AIWork/.runtime/codedb/control/current-instance.json'
    if (Test-Path -LiteralPath $pointerPath) {
        $pointer = Get-Content -Raw -LiteralPath $pointerPath | ConvertFrom-Json
        $selected = Join-Path $consumer ($pointer.instance_relative_path + '/instance.json')
        $protected += $selected
    }
    $protected = @($protected | Where-Object {Test-Path -LiteralPath $_ -PathType Leaf})
    foreach ($path in $protected) { $beforeProtectedRecords += [ordered]@{path=$path.Substring($consumer.Length+1).Replace('\','/');sha256=(Hash-File $path)} }; $before.protected = @($beforeProtectedRecords)
    $phase = 'BACKUP'
    New-Item -ItemType Directory -Force -Path $backup | Out-Null
    [IO.File]::WriteAllBytes((Join-Path $backup 'manifest.json.before'),$manifestBytes)
    [IO.File]::WriteAllBytes((Join-Path $backup 'packages-lock.json.before'),$lockBytes)
    $phase = 'COPY'
    New-Item -ItemType Directory -Force -Path (Split-Path $destination -Parent) | Out-Null
    Copy-Item -LiteralPath $source -Destination $destination -Recurse -Force
    $copyInventory = Get-TreeInventory $destination
    if (($copyInventory | ConvertTo-Json -Depth 8) -cne ($before.source_inventory | ConvertTo-Json -Depth 8)) { throw 'Copied Package inventory differs from exported source.' }
    $copyCount = $copyInventory.file_count; $copyBytes = $copyInventory.total_bytes
    $phase = 'REFERENCE_SWITCH'
    $newManifestBytes = Replace-Bytes $manifestBytes $oldBytes $newBytes
    $newLockBytes = Replace-Bytes $lockBytes $oldBytes $newBytes
    [IO.File]::WriteAllBytes($manifestPath,$newManifestBytes)
    [IO.File]::WriteAllBytes($lockPath,$newLockBytes)
    if (([Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($manifestPath))).Split($newRef).Count -ne 2) { throw 'Manifest new reference verification failed.' }
    if (([Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($lockPath))).Split($newRef).Count -ne 2) { throw 'Lock new reference verification failed.' }
    $phase = 'POSTCHECK'
    $after.manifest_sha256 = (Hash-File $manifestPath)
    $after.lock_sha256 = (Hash-File $lockPath)
    $after.destination_inventory = Get-TreeInventory $destination
    foreach ($path in $protected) { $afterProtectedRecords += [ordered]@{path=$path.Substring($consumer.Length+1).Replace('\','/');sha256=(Hash-File $path)} }; $after.protected = @($afterProtectedRecords)
    $beforeProtected = @($beforeProtectedRecords); $afterProtected = @($afterProtectedRecords)
    if (($beforeProtected | ConvertTo-Json -Depth 5) -cne ($afterProtected | ConvertTo-Json -Depth 5)) { throw 'Protected consumer bytes changed.' }
    $status = 'PASS'
} catch {
    $errorDetail = $_.Exception.Message
} finally {
    $receipt = [ordered]@{schema_version=1;status=$status;phase=$phase;error=$errorDetail;consumer_root='<consumer-root>';source_package='<task-export>/review/com.rice.ai-codedb';destination_package='<consumer-root>/../Packages/89ebc1f-retained-cleanup-scheduling/com.rice.ai-codedb';backup_root='<task-root>/.backups/consumer-delivery-02';old_reference='file:../../Packages/e642737-lifecycle-evidence/com.rice.ai-codedb';new_reference='file:../../Packages/89ebc1f-retained-cleanup-scheduling/com.rice.ai-codedb';copy_file_count=$copyCount;copy_bytes=$copyBytes;before=$before;after=$after;unity_process_count=0;install='NOT_RUN';mcp='NOT_RUN'}
    [IO.File]::WriteAllText($ReceiptPath,($receipt | ConvertTo-Json -Depth 12),[Text.UTF8Encoding]::new($false))
}
if ($status -ne 'PASS') { exit 1 }