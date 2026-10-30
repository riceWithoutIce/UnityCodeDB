$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression.FileSystem
$repo = 'G:\RiceProgram\UnityCodeDB\.worktrees\cdb-v03-install-quarantine-admission'
$project = 'G:\RiceProgram\Test\CodedbTest\CodedbTest_7'
$parent = 'G:\RiceProgram\Test\CodedbTest\Packages\aa42718-poc51-f1-instance-root'
$destination = Join-Path $parent 'com.rice.ai-codedb'
$export = Join-Path $repo '.artifacts/tests/cdb-v03-f1-publication-instance-root/export-aa42718'
$zipPath = Join-Path $export 'com.rice.ai-codedb.zip'
$source = Join-Path $export 'review/com.rice.ai-codedb'
$receiptRoot = Join-Path $repo '.artifacts/deliveries/poc51-test7-01'
$old = 'file:../../Packages/422507c-poc50-s45-f1-f2/com.rice.ai-codedb'
$new = 'file:../../Packages/aa42718-poc51-f1-instance-root/com.rice.ai-codedb'
$expectedZip = '6783031eb5da7a7a5ce2a5819857aa8f996c20dae46f626371ee895557c08c63'
$expectedGeneration = '469aa9eec66a7585bcb6aea956dd62b3faa254fc7d25541ddfca0994a8bc0776'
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
Check ((HashFile (Join-Path $source 'Payload~/Generations/poc.51/generation-manifest.json')) -eq $expectedGeneration) 'Generation hash mismatch'
$inventory = @(Get-ChildItem -LiteralPath $source -Recurse -File | ForEach-Object {
    NoRedirect $_.FullName
    [pscustomobject]@{path=$_.FullName.Substring($source.Length+1).Replace('\','/');sha256=(HashFile $_.FullName)}
})
Check ($inventory.Count -eq 906) 'Unexpected Package file count'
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
$protected = @(foreach($rel in @('Assets/CodeDBValidation/CodeDBPoc50OfflineProbe.hlsl','ProjectSettings/ProjectVersion.txt')) {
    [pscustomobject]@{path=$rel;sha256=(HashFile (Join-Path $project $rel))}
})
[IO.Directory]::CreateDirectory($receiptRoot) | Out-Null
$receipt = [ordered]@{schema_version=1;status='RUNNING';commit='aa427186371348aba2f91f2e8b320006557c4afe';generation='poc.51';project=$project;destination=$destination;reference=$new;zip_sha256=$expectedZip;generation_manifest_sha256=$expectedGeneration;closed_editor_evidence='Current human confirmation: 已关闭，可以交付';steps=@();unity_starts=0;install_calls=0;mcp_calls=0}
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
        Check ($zip.Entries.Count -eq 906) 'Unexpected ZIP count'
        foreach($entry in $zip.Entries){
            Check ($entry.FullName.StartsWith('com.rice.ai-codedb/')) 'Unexpected ZIP root'
            $target = [IO.Path]::GetFullPath((Join-Path $parent $entry.FullName))
            Check ($target.StartsWith($destination+'\',[StringComparison]::OrdinalIgnoreCase)) 'ZIP path escapes destination'
        }
    } finally {$zip.Dispose()}
    [IO.Compression.ZipFile]::ExtractToDirectory($zipPath,$parent)
    foreach($file in $inventory){Check ((HashFile (Join-Path $destination $file.path)) -eq $file.sha256) "Delivered byte mismatch: $($file.path)"}
    Check (@(Get-ChildItem -LiteralPath $destination -File -Recurse).Count -eq 906) 'Delivered count mismatch'
    $receipt.steps += 'all_906_extracted_files_verified'; SaveReceipt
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
    $receipt.package_file_count=906
    $receipt.references=@($edits | ForEach-Object {[ordered]@{path=$_.rel;before_sha256=$_.before_sha256;after_sha256=(HashFile $_.path);unrelated_bytes_preserved=$true}})
    $receipt.protected_files=$protected
    SaveReceipt
    [IO.File]::WriteAllText((Join-Path $receiptRoot 'file-manifest.json'),($inventory|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
    $receipt|ConvertTo-Json -Depth 10
} catch {
    $receipt.status='DELIVERY_FAILED';$receipt.error=$_.Exception.Message;SaveReceipt
    throw
}
