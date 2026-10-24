#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$ConsumerRoot,
    [Parameter(Mandatory=$true)][string]$SourcePackage,
    [Parameter(Mandatory=$true)][string]$DestinationPackage,
    [Parameter(Mandatory=$true)][string]$BackupRoot,
    [Parameter(Mandatory=$true)][string]$ReceiptPath
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$phase='PREFLIGHT'; $status='FAILED_STOPPED'; $errorDetail=''; $copyCount=0; $copyBytes=0
$before=[ordered]@{}; $after=[ordered]@{}; $beforeProtected=@(); $afterProtected=@()
function Hash-File([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
function Assert-NoReparse([string]$Path,[string]$Label) { $item=Get-Item -LiteralPath $Path -Force; if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "$Label is a reparse point." } }
function Assert-Tree([string]$Root,[string]$Label) { Assert-NoReparse $Root $Label; foreach($item in @(Get-ChildItem -LiteralPath $Root -Force -Recurse)){ if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw "$Label contains a reparse point."} } }
function Inventory([string]$Root) {
    $files=@(Get-ChildItem -LiteralPath $Root -Recurse -File | Sort-Object FullName)
    $entries=foreach($file in $files){[ordered]@{path=$file.FullName.Substring($Root.Length+1).Replace('\','/');length=$file.Length;sha256=(Hash-File $file.FullName)}}
    [ordered]@{file_count=$files.Count;total_bytes=(($files|Measure-Object Length -Sum).Sum);files=@($entries)}
}
function Count-Bytes([byte[]]$Bytes,[byte[]]$Needle) {
    $count=0; for($i=0;$i -le $Bytes.Length-$Needle.Length;$i++){ $equal=$true; for($j=0;$j -lt $Needle.Length;$j++){if($Bytes[$i+$j] -ne $Needle[$j]){$equal=$false;break}}; if($equal){$count++} }; return $count
}
function Replace-Once([byte[]]$Bytes,[byte[]]$Old,[byte[]]$New) {
    $at=-1; for($i=0;$i -le $Bytes.Length-$Old.Length;$i++){ $equal=$true; for($j=0;$j -lt $Old.Length;$j++){if($Bytes[$i+$j] -ne $Old[$j]){$equal=$false;break}}; if($equal){if($at -ge 0){throw 'CodeDB reference occurs more than once.'};$at=$i} }; if($at -lt 0){throw 'CodeDB reference was not found.'}
    $out=New-Object byte[] ($Bytes.Length-$Old.Length+$New.Length); [Array]::Copy($Bytes,0,$out,0,$at); [Array]::Copy($New,0,$out,$at,$New.Length); [Array]::Copy($Bytes,$at+$Old.Length,$out,$at+$New.Length,$Bytes.Length-$at-$Old.Length); return $out
}
try {
    $consumer=[IO.Path]::GetFullPath($ConsumerRoot); $source=[IO.Path]::GetFullPath($SourcePackage); $destination=[IO.Path]::GetFullPath($DestinationPackage); $backup=[IO.Path]::GetFullPath($BackupRoot); $receipt=[IO.Path]::GetFullPath($ReceiptPath)
    $manifest=Join-Path $consumer 'Packages/manifest.json'; $lock=Join-Path $consumer 'Packages/packages-lock.json'
    if(!(Test-Path -LiteralPath $consumer -PathType Container)){throw 'Consumer root missing.'}; if(!(Test-Path -LiteralPath $source -PathType Container)){throw 'Source Package missing.'}; if(Test-Path -LiteralPath $destination){throw 'Destination Package already exists.'}; if(Test-Path -LiteralPath $backup){throw 'Backup already exists.'}
    Assert-Tree $source 'Source Package'; $unity=@(Get-CimInstance Win32_Process | Where-Object {$_.Name -match '^Unity(\.exe)?$' -and $_.CommandLine -and $_.CommandLine.IndexOf('CodedbTest_2',[StringComparison]::OrdinalIgnoreCase) -ge 0}); if($unity.Count -ne 0){throw 'CodedbTest_2 Unity process is still running.'}
    $manifestBytes=[IO.File]::ReadAllBytes($manifest); $lockBytes=[IO.File]::ReadAllBytes($lock); $manifestText=[Text.Encoding]::UTF8.GetString($manifestBytes); $lockText=[Text.Encoding]::UTF8.GetString($lockBytes)
    $refMatches=[regex]::Matches($manifestText,'file:\.\./\.\./Packages/[^"\r\n]+/com\.rice\.ai-codedb'); if($refMatches.Count -ne 1){throw "Manifest CodeDB reference count is $($refMatches.Count)."}; $oldRef=$refMatches[0].Value; if($lockText.IndexOf($oldRef,[StringComparison]::Ordinal) -lt 0){throw 'Lock does not contain the manifest reference.'}
    $newRef='file:../../Packages/e5729b2-manager-ui-transition/com.rice.ai-codedb'; $oldBytes=[Text.Encoding]::UTF8.GetBytes($oldRef); $newBytes=[Text.Encoding]::UTF8.GetBytes($newRef)
    $before.manifest_sha256=Hash-File $manifest; $before.lock_sha256=Hash-File $lock; $before.source_inventory=Inventory $source
    $protected=@((Join-Path $consumer '.codex/config.toml'),(Join-Path $consumer 'AIWork/.runtime/codedb/control/current-instance.json'),(Join-Path $consumer 'Assets/CodeDBValidation/CodeDBQueryProbe.cs'),(Join-Path $consumer 'Assets/CodeDBValidation/CodeDBQueryProbe.cs.meta'),(Join-Path $consumer 'Assets/CodeDBValidation/CodeDBFreshnessProbeS41.cs'),(Join-Path $consumer 'Assets/CodeDBValidation/CodeDBFreshnessProbeS41.cs.meta')) | Where-Object {Test-Path -LiteralPath $_ -PathType Leaf}
    foreach($p in $protected){$beforeProtected += [ordered]@{path=$p.Substring($consumer.Length+1).Replace('\','/');sha256=Hash-File $p}}
    $pointer=Join-Path $consumer 'AIWork/.runtime/codedb/control/current-instance.json'; if(Test-Path -LiteralPath $pointer){$selected=(Join-Path $consumer ((Get-Content -Raw -LiteralPath $pointer|ConvertFrom-Json).instance_relative_path+'/instance.json'));if(Test-Path -LiteralPath $selected){$protected+=$selected;$beforeProtected += [ordered]@{path=$selected.Substring($consumer.Length+1).Replace('\','/');sha256=Hash-File $selected}}}
    $before.protected=@($beforeProtected); $phase='BACKUP'; New-Item -ItemType Directory -Force -Path $backup | Out-Null; [IO.File]::WriteAllBytes((Join-Path $backup 'manifest.json.before'),$manifestBytes); [IO.File]::WriteAllBytes((Join-Path $backup 'packages-lock.json.before'),$lockBytes)
    $phase='COPY'; New-Item -ItemType Directory -Force -Path (Split-Path $destination -Parent) | Out-Null; Copy-Item -LiteralPath $source -Destination $destination -Recurse -Force; $copied=Inventory $destination; if(($copied|ConvertTo-Json -Depth 12) -cne ($before.source_inventory|ConvertTo-Json -Depth 12)){throw 'Copied inventory differs from source.'};$copyCount=$copied.file_count;$copyBytes=$copied.total_bytes
    $phase='REFERENCE_SWITCH'; $newManifest=Replace-Once $manifestBytes $oldBytes $newBytes; $newLock=Replace-Once $lockBytes $oldBytes $newBytes; [IO.File]::WriteAllBytes($manifest,$newManifest); [IO.File]::WriteAllBytes($lock,$newLock)
    if((Count-Bytes ([IO.File]::ReadAllBytes($manifest)) $newBytes) -ne 1 -or (Count-Bytes ([IO.File]::ReadAllBytes($lock)) $newBytes) -ne 1){throw 'New CodeDB reference verification failed.'}
    $phase='POSTCHECK'; $after.manifest_sha256=Hash-File $manifest; $after.lock_sha256=Hash-File $lock; $after.destination_inventory=Inventory $destination; foreach($p in $protected){$afterProtected += [ordered]@{path=$p.Substring($consumer.Length+1).Replace('\','/');sha256=Hash-File $p}};$after.protected=@($afterProtected);if(($before.protected|ConvertTo-Json -Depth 8) -cne ($after.protected|ConvertTo-Json -Depth 8)){throw 'Protected consumer bytes changed.'};$status='PASS'
} catch {$errorDetail=$_.Exception.Message} finally {$record=[ordered]@{schema_version=1;status=$status;phase=$phase;error=$errorDetail;consumer_root='<consumer-root>';source_package='<task-export>/review/com.rice.ai-codedb';destination_package='<consumer-root>/../Packages/e5729b2-manager-ui-transition/com.rice.ai-codedb';backup_root='<task-root>/.backups/consumer-delivery-manager-ui-e5729b2';old_reference=if($oldRef){$oldRef}else{'NOT_READ'};new_reference='file:../../Packages/e5729b2-manager-ui-transition/com.rice.ai-codedb';copy_file_count=$copyCount;copy_bytes=$copyBytes;before=$before;after=$after;unity_process_count=0;install='NOT_RUN';mcp='NOT_RUN'};New-Item -ItemType Directory -Force -Path (Split-Path $receipt -Parent)|Out-Null;[IO.File]::WriteAllText($receipt,($record|ConvertTo-Json -Depth 15),[Text.UTF8Encoding]::new($false))};if($status -ne 'PASS'){exit 1}
