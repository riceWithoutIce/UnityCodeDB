$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression.FileSystem
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$project='G:\RiceProgram\Test\CodedbTest\CodedbTest_8'
$destinationParent='G:\RiceProgram\Test\CodedbTest\Packages\eebb46c-poc52-bound-observation'
$destination=Join-Path $destinationParent 'com.rice.ai-codedb'
$oldParent='G:\RiceProgram\Test\CodedbTest\Packages\9f76fd1-poc52-clean-install'
$oldPackage=Join-Path $oldParent 'com.rice.ai-codedb'
$oldReference='file:../../Packages/9f76fd1-poc52-clean-install/com.rice.ai-codedb'
$newReference='file:../../Packages/eebb46c-poc52-bound-observation/com.rice.ai-codedb'
$receiptRoot=Join-Path $repo '.artifacts/deliveries/eebb46c-test8-01'
$zipPath=Join-Path $repo '.artifacts/x/eebb46c-bound-observation/com.rice.ai-codedb.zip'
$zipHash='603a5d91d98a599e15420b8005f785d51765d6d36da5b8416aef32bc7e075a8d'
$utf8=[Text.UTF8Encoding]::new($false,$true)
function Check([bool]$ok,[string]$message){if(-not $ok){throw $message}}
function HashFile([string]$p){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()}
function ByteEqual([byte[]]$a,[byte[]]$b){[Convert]::ToBase64String($a) -ceq [Convert]::ToBase64String($b)}
function NoRedirect([string]$p){
 $cursor=[IO.Path]::GetFullPath($p)
 while($cursor){if(Test-Path -LiteralPath $cursor){Check (([IO.File]::GetAttributes($cursor)-band [IO.FileAttributes]::ReparsePoint)-eq 0) "Redirected path: $cursor"};$next=[IO.Path]::GetDirectoryName($cursor);if($next -eq $cursor){break};$cursor=$next}
}
function Inventory([string]$root){
 @(Get-ChildItem -LiteralPath $root -Recurse -File|Sort-Object FullName|ForEach-Object{NoRedirect $_.FullName;@{path=$_.FullName.Substring($root.Length+1).Replace('\','/');sha256=(HashFile $_.FullName)}})
}
function WriteJson([string]$p,$o){[IO.File]::WriteAllText($p,($o|ConvertTo-Json -Depth 15),$utf8)}
foreach($p in @($repo,$project,$destinationParent,$oldPackage,$receiptRoot,$zipPath)){NoRedirect $p}
Check (-not(Test-Path -LiteralPath $destinationParent)) 'New destination parent exists; no overwrite'
Check (Test-Path -LiteralPath ([IO.Path]::GetDirectoryName($destinationParent)) -PathType Container) 'Packages parent missing'
Check (-not(Test-Path -LiteralPath $receiptRoot)) 'Delivery receipt exists; no retry'
Check (-not(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'TEST8-DELIVERY-BASELINE.json'))) 'Baseline already exists'
foreach($dir in @('Assets','Packages','ProjectSettings')){Check (Test-Path -LiteralPath (Join-Path $project $dir) -PathType Container) "Missing project $dir"}
Check ((HashFile $zipPath) -ceq $zipHash) 'Source ZIP hash mismatch'
$export=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'EXPORT-EVIDENCE.json') -Raw|ConvertFrom-Json
Check ($export.status -ceq 'PASS' -and $export.commit -ceq 'eebb46c3b1ed2094b44d3e4e59eae2197b7b3b64' -and $export.zip.sha256 -ceq $zipHash) 'Artifact evidence identity mismatch'
$expected=Get-Content -LiteralPath (Join-Path $repo '.artifacts/tests/eebb46c/zip-entry-hashes.json') -Raw|ConvertFrom-Json
Check ($expected.status -ceq 'PASS' -and $expected.count -eq 955 -and $expected.zip_sha256 -ceq $zipHash) 'Entry inventory identity mismatch'
$entries=@{};foreach($entry in $expected.entries){$entries[$entry.path]=$entry}
$zip=[IO.Compression.ZipFile]::OpenRead($zipPath)
try{
 Check ($zip.Entries.Count -eq 955) 'ZIP entry count mismatch'
 $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($entry in $zip.Entries){
  Check ($entry.FullName.StartsWith('com.rice.ai-codedb/',[StringComparison]::Ordinal)) 'ZIP root mismatch'
  Check ($entry.FullName -notmatch '\\|:|(^|/)\.\.?(/|$)|//') 'Invalid ZIP entry path'
  Check ($seen.Add($entry.FullName)) 'Duplicate ZIP target'
  Check ((($entry.ExternalAttributes -shr 16)-band 0xF000) -ne 0xA000) 'ZIP symlink forbidden'
  $target=[IO.Path]::GetFullPath((Join-Path $destinationParent $entry.FullName))
  Check ($target.StartsWith($destination+'\',[StringComparison]::OrdinalIgnoreCase)) 'ZIP target escapes destination'
  Check ($entries.ContainsKey($entry.FullName)) 'Unexpected ZIP target'
 }
}finally{$zip.Dispose()}
$references=@()
foreach($relative in @('Packages/manifest.json','Packages/packages-lock.json')){
 $p=Join-Path $project $relative;NoRedirect $p
 $bytes=[IO.File]::ReadAllBytes($p);$text=$utf8.GetString($bytes)
 Check (ByteEqual $bytes $utf8.GetBytes($text)) 'Reference UTF8 roundtrip mismatch'
 Check ([regex]::Matches($text,[regex]::Escape($oldReference)).Count -eq 1) "Old reference not unique: $relative"
 Check (-not $text.Contains($newReference)) 'New reference already present'
 $after=$text.Replace($oldReference,$newReference)
 Check (ByteEqual $bytes $utf8.GetBytes($after.Replace($newReference,$oldReference))) 'Unrelated text change'
 $parsed=$after|ConvertFrom-Json
 if($relative -eq 'Packages/manifest.json'){Check ($parsed.dependencies.'com.rice.ai-codedb' -ceq $newReference) 'Manifest prospective mismatch'}
 else{Check ($parsed.dependencies.'com.rice.ai-codedb'.version -ceq $newReference) 'Lock prospective mismatch'}
 $references+=@{path=$relative;absolute=$p;before_sha256=(HashFile $p);before=$bytes;after=$utf8.GetBytes($after)}
}
$protectedRelative=@('ProjectSettings/ProjectVersion.txt','AIWork/.runtime/codedb/control/current-instance.json','AIWork/.runtime/codedb/control/last-known-good-instance.json','AIWork/.runtime/codedb/control/desired-state.json','AIWork/.runtime/codedb/control/contracts/v0.3-control/v2/activation.json')
$currentPath=Join-Path $project 'AIWork/.runtime/codedb/control/current-instance.json'
$current=Get-Content -LiteralPath $currentPath -Raw|ConvertFrom-Json
$instancePath=[IO.Path]::GetFullPath((Join-Path $project ($current.instance_relative_path+'/instance.json')))
Check ($instancePath.StartsWith((Join-Path $project 'AIWork/.runtime/codedb/instances')+'\',[StringComparison]::OrdinalIgnoreCase)) 'Selected instance path escapes root'
Check ($current.instance_relative_path -ceq ('AIWork/.runtime/codedb/instances/'+$current.instance_id)) 'Selected instance relative path mismatch'
NoRedirect $instancePath
Check ((HashFile $instancePath) -ceq $current.instance_manifest_sha256) 'Selected instance manifest hash mismatch'
$protectedRelative+=($current.instance_relative_path+'/instance.json')
$protected=@();foreach($relative in $protectedRelative){$p=Join-Path $project $relative;NoRedirect $p;$present=Test-Path -LiteralPath $p -PathType Leaf;$protected+=@{path=$relative;present=$present;sha256=$(if($present){HashFile $p}else{$null})}}
$oldInventory=Inventory $oldPackage
Check ($oldInventory.Count -gt 0) 'Old package missing'
$baseline=[ordered]@{status='FROZEN_PREWRITE';commit=$export.commit;zip_sha256=$zipHash;project=$project;destination=$destination;old_package=$oldPackage;old_reference=$oldReference;new_reference=$newReference;human_confirmation='test8 当前关闭，授权切换';instance_id=$current.instance_id;activation_epoch=$current.activation_epoch;selected_generation=$current.generation_id;references=@($references|ForEach-Object{@{path=$_.path;sha256=$_.before_sha256}});protected=$protected;old_package_files=$oldInventory.Count;model='inherited gpt-6.1-sol / Max; no override'}
[IO.Directory]::CreateDirectory($receiptRoot)|Out-Null
$receipt=[ordered]@{status='RUNNING';commit=$export.commit;zip_sha256=$zipHash;project=$project;destination=$destination;reference=$newReference;instance_id=$current.instance_id;activation_epoch=$current.activation_epoch;steps=@();unity=0;mcp=0;install=0;runtime_writes=0}
function SaveReceipt{WriteJson (Join-Path $receiptRoot 'result.json') $receipt}
SaveReceipt
try{
 foreach($reference in $references){$backup=Join-Path (Join-Path $receiptRoot 'preimages') $reference.path;[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backup))|Out-Null;[IO.File]::WriteAllBytes($backup,$reference.before)}
 foreach($file in $protected){if($file.present){$backup=Join-Path (Join-Path $receiptRoot 'preimages') $file.path;[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backup))|Out-Null;[IO.File]::WriteAllBytes($backup,[IO.File]::ReadAllBytes((Join-Path $project $file.path)))}}
 WriteJson (Join-Path $receiptRoot 'baseline.json') $baseline
 WriteJson (Join-Path $PSScriptRoot 'TEST8-DELIVERY-BASELINE.json') $baseline
 WriteJson (Join-Path $receiptRoot 'old-package-before.json') $oldInventory
 $receipt.steps+='baseline_and_preimages_frozen';SaveReceipt
 Check (-not(Test-Path -LiteralPath $destinationParent)) 'Concurrent destination creation';NoRedirect $destinationParent
 [IO.Compression.ZipFile]::ExtractToDirectory($zipPath,$destinationParent)
 $delivered=Inventory $destination
 Check ($delivered.Count -eq 955) 'Delivered count mismatch'
 foreach($file in $delivered){Check ($file.sha256 -ceq $entries['com.rice.ai-codedb/'+$file.path].sha256) "Delivered file mismatch: $($file.path)"}
 WriteJson (Join-Path $receiptRoot 'delivered-files.json') $delivered
 $receipt.steps+='all_955_delivered_bytes_match_exact_zip';SaveReceipt
 foreach($reference in $references){Check ((HashFile $reference.absolute) -ceq $reference.before_sha256) 'Concurrent reference changes'}
 foreach($reference in $references){NoRedirect $reference.absolute;Check ((HashFile $reference.absolute) -ceq $reference.before_sha256) 'Concurrent reference write';[IO.File]::WriteAllBytes($reference.absolute,$reference.after);$receipt.steps+=('reference_written:'+ $reference.path);SaveReceipt}
 foreach($reference in $references){
  $written=[IO.File]::ReadAllBytes($reference.absolute);Check (ByteEqual $written $reference.after) 'Reference readback differs'
  $text=$utf8.GetString($written);$parsed=$text|ConvertFrom-Json
  Check (ByteEqual $reference.before $utf8.GetBytes($text.Replace($newReference,$oldReference))) 'Inverse byte equality failed'
  if($reference.path -eq 'Packages/manifest.json'){$resolvedReference=$parsed.dependencies.'com.rice.ai-codedb'}else{$resolvedReference=$parsed.dependencies.'com.rice.ai-codedb'.version}
  Check ($resolvedReference -ceq $newReference) 'Reference parse mismatch'
  $resolved=[IO.Path]::GetFullPath((Join-Path ([IO.Path]::GetDirectoryName($reference.absolute)) $resolvedReference.Substring(5)))
  Check ($resolved -ceq $destination) 'Reference destination mismatch'
 }
 foreach($file in $protected){$p=Join-Path $project $file.path;Check ((Test-Path -LiteralPath $p -PathType Leaf) -eq $file.present) 'Protected presence changed';if($file.present){Check ((HashFile $p) -ceq $file.sha256) "Protected bytes changed: $($file.path)"}}
 $oldAfter=Inventory $oldPackage;Check (($oldAfter|ConvertTo-Json -Compress) -ceq ($oldInventory|ConvertTo-Json -Compress)) 'Old package changed'
 Check ((HashFile $zipPath) -ceq $zipHash) 'ZIP changed during delivery'
 $receipt.status='DELIVERY_PASS_REFERENCES_SWITCHED_RUNTIME_UNCHANGED';$receipt.package_file_count=955;$receipt.protected=$protected;$receipt.references=@($references|ForEach-Object{@{path=$_.path;before_sha256=$_.before_sha256;after_sha256=(HashFile $_.absolute)}});$receipt.steps+='references_readback_inverse_bytes_protected_and_old_package_verified';SaveReceipt
 $receipt|ConvertTo-Json -Depth 10
}catch{$receipt.status='DELIVERY_FAILED_PARTIAL_PRESERVED';$receipt.error=$_.Exception.Message;SaveReceipt;throw}
