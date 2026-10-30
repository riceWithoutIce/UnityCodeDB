param([switch]$UnityClosedConfirmed)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if(-not $UnityClosedConfirmed){throw 'Current human Unity-closed confirmation is required before delivery'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$baseline=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'TEST7-DELIVERY-BASELINE.json') -Raw|ConvertFrom-Json
$artifact=Get-Content -LiteralPath (Join-Path $repo '.artifacts/x/9f76fd1/receipt.json') -Raw|ConvertFrom-Json
if($artifact.status -cne 'PASS' -or $artifact.commit -cne $baseline.target_commit){throw 'Frozen artifact receipt mismatch'}
$project=$baseline.project
$destination=$baseline.destination
$parent=[IO.Path]::GetDirectoryName($destination)
$export=Join-Path $repo '.artifacts/x/9f76fd1'
$zipPath=Join-Path $export 'com.rice.ai-codedb.zip'
$source=Join-Path $export 'review/com.rice.ai-codedb'
$receiptRoot=Join-Path $repo '.artifacts/deliveries/poc52-test7-01'
$old=$baseline.current_reference
$new=$baseline.new_reference
$expectedZip=$baseline.zip_sha256
$expectedGeneration='b53deb86a3a908cd15cf5088069a53984527e729335b26d4979522d80f74ef91'
$fileCount=[int]$artifact.zip_entries
function Check([bool]$ok,[string]$message) { if(-not $ok){throw $message} }
function HashFile([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }
function NoRedirect([string]$p) {
    $cursor = [IO.Path]::GetFullPath($p)
    while($cursor) {
        if(Test-Path -LiteralPath $cursor) {
            Check (([IO.File]::GetAttributes($cursor) -band [IO.FileAttributes]::ReparsePoint) -eq 0) "Redirected path: $cursor"
        }
        $next = [IO.Path]::GetDirectoryName($cursor)
        if($next -eq $cursor){break}; $cursor=$next
    }
}
foreach($p in @($repo,$project,$parent,$source,$receiptRoot)) { NoRedirect $p }
Check (-not (Test-Path -LiteralPath $parent)) 'Destination already exists'
Check (-not (Test-Path -LiteralPath $receiptRoot)) 'Delivery receipt already exists; no automatic retry'
foreach($dir in @('Assets','Packages','ProjectSettings')) { Check (Test-Path -LiteralPath (Join-Path $project $dir) -PathType Container) "Missing project root: $dir" }
Check ((HashFile $zipPath) -eq $expectedZip) 'Frozen ZIP hash mismatch'
Check ((HashFile (Join-Path $source 'Payload~/Generations/poc.52/generation-manifest.json')) -eq $expectedGeneration) 'Generation hash mismatch'
$inventory = @(Get-ChildItem -LiteralPath $source -Recurse -File | ForEach-Object {
    NoRedirect $_.FullName
    [pscustomobject]@{path=$_.FullName.Substring($source.Length+1).Replace('\','/');sha256=(HashFile $_.FullName)}
})
Check ($inventory.Count -eq $fileCount) 'Unexpected Package file count'
$encoding = [Text.Encoding]::GetEncoding(28591)
$edits = @(foreach($rel in @('Packages/manifest.json','Packages/packages-lock.json')) {
    $p = Join-Path $project $rel; NoRedirect $p
    $before = [IO.File]::ReadAllBytes($p)
    $text = $encoding.GetString($before)
    Check ([regex]::Matches($text,[regex]::Escape($old)).Count -eq 1) "Reference preimage mismatch: $rel"
    $parsed = Get-Content -LiteralPath $p -Raw | ConvertFrom-Json
    $actual = if($rel -eq 'Packages/manifest.json'){$parsed.dependencies.'com.rice.ai-codedb'}else{$parsed.dependencies.'com.rice.ai-codedb'.version}
    Check ($actual -eq $old) "Dependency mismatch: $rel"
    $after = $encoding.GetBytes($text.Replace($old,$new))
    [pscustomobject]@{rel=$rel;path=$p;before=$before;after=$after;before_sha256=(HashFile $p)}
})
$protected = @(foreach($rel in @('Assets/CodeDBValidation/CodeDBPoc50OfflineProbe.hlsl','ProjectSettings/ProjectVersion.txt','AIWork/.runtime/codedb/control/current-instance.json','AIWork/.runtime/codedb/instances/baea00352bd94b55aebc05bd3eaed04a/instance.json')) {
    [pscustomobject]@{path=$rel;sha256=(HashFile (Join-Path $project $rel))}
})
foreach($file in $baseline.files){
    $path=Join-Path $project $file.path; NoRedirect $path
    Check ((HashFile $path) -ceq $file.sha256) ('Preflight baseline drift: '+$file.path)
}
[IO.Directory]::CreateDirectory($receiptRoot) | Out-Null
$receipt = [ordered]@{schema_version=1;status='RUNNING';commit=$baseline.target_commit;generation=$baseline.target_generation;project=$project;destination=$destination;reference=$new;zip_sha256=$expectedZip;generation_manifest_sha256=$expectedGeneration;closed_editor_evidence='Current human confirmation supplied with UnityClosedConfirmed; no process inventory inferred';steps=@();unity_starts=0;install_calls=0;mcp_calls=0}
function SaveReceipt { [IO.File]::WriteAllText((Join-Path $receiptRoot 'result.json'),($receipt|ConvertTo-Json -Depth 10),[Text.UTF8Encoding]::new($false)) }
SaveReceipt
try {
    foreach($edit in $edits){
        $backup=Join-Path $receiptRoot ('preimages/'+$edit.rel)
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backup)) | Out-Null
        [IO.File]::WriteAllBytes($backup,$edit.before)
        Check ((HashFile $backup) -eq $edit.before_sha256) 'Backup byte mismatch'
    }
    $receipt.steps += 'original_manifest_and_lock_backed_up'; SaveReceipt
    $zip = [IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
        Check ($zip.Entries.Count -eq $fileCount) 'Unexpected ZIP count'
        foreach($entry in $zip.Entries){
            Check ($entry.FullName.StartsWith('com.rice.ai-codedb/')) 'Unexpected ZIP root'
            $target = [IO.Path]::GetFullPath((Join-Path $parent $entry.FullName))
            Check ($target.StartsWith($destination+'\',[StringComparison]::OrdinalIgnoreCase)) 'ZIP path escapes destination'
        }
    } finally {$zip.Dispose()}
    [IO.Compression.ZipFile]::ExtractToDirectory($zipPath,$parent)
    foreach($file in $inventory){Check ((HashFile (Join-Path $destination $file.path)) -eq $file.sha256) "Delivered byte mismatch: $($file.path)"}
    Check (@(Get-ChildItem -LiteralPath $destination -File -Recurse).Count -eq $fileCount) 'Delivered count mismatch'
    $receipt.steps += 'all_frozen_zip_files_verified'; SaveReceipt
    foreach($edit in $edits){Check ((HashFile $edit.path) -eq $edit.before_sha256) "Concurrent reference change: $($edit.rel)"}
    foreach($edit in $edits){
        $receipt.steps += ('write_pending:'+ $edit.rel); SaveReceipt
        [IO.File]::WriteAllBytes($edit.path,$edit.after)
        Check ($encoding.GetString([IO.File]::ReadAllBytes($edit.path)) -ceq $encoding.GetString($edit.after)) 'Written reference byte mismatch'
        $json = Get-Content -LiteralPath $edit.path -Raw | ConvertFrom-Json
        $actual = if($edit.rel -eq 'Packages/manifest.json'){$json.dependencies.'com.rice.ai-codedb'}else{$json.dependencies.'com.rice.ai-codedb'.version}
        Check ($actual -eq $new) 'New reference mismatch'
        Check ([IO.Path]::GetFullPath((Join-Path ([IO.Path]::GetDirectoryName($edit.path)) $actual.Substring(5))) -eq $destination) 'Reference resolves elsewhere'
        $receipt.steps += ('write_verified:'+ $edit.rel); SaveReceipt
    }
    foreach($p in $protected){Check ((HashFile (Join-Path $project $p.path)) -eq $p.sha256) "Protected file changed: $($p.path)"}
    Check ((HashFile $zipPath) -eq $expectedZip) 'ZIP changed during delivery'
    $receipt.status='DELIVERY_PASS_NOT_ACTIVATED'
    $receipt.package_file_count=$fileCount
    $receipt.references=@($edits | ForEach-Object {[ordered]@{path=$_.rel;before_sha256=$_.before_sha256;after_sha256=(HashFile $_.path);unrelated_bytes_preserved=$true}})
    $receipt.protected_files=$protected
    SaveReceipt
    [IO.File]::WriteAllText((Join-Path $receiptRoot 'file-manifest.json'),($inventory|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
    $receipt|ConvertTo-Json -Depth 10
} catch {
    $receipt.status='DELIVERY_FAILED';$receipt.error=$_.Exception.Message;SaveReceipt
    throw
}
