param([switch]$UnityClosedConfirmed)
$ErrorActionPreference='Stop'; Set-StrictMode -Version Latest
if(-not $UnityClosedConfirmed){throw 'Current human Unity-closed confirmation is required before delivery'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$baseline=Get-Content (Join-Path $PSScriptRoot 'TEST8-CLEAN-BASELINE.json') -Raw|ConvertFrom-Json
$artifact=Get-Content (Join-Path $repo '.artifacts/x/9f76fd1/receipt.json') -Raw|ConvertFrom-Json
if($artifact.status -cne 'PASS' -or $artifact.commit -cne $baseline.target_commit -or $artifact.zip_sha256 -cne $baseline.zip_sha256){throw 'Frozen artifact receipt mismatch'}
$project=$baseline.project; $destination=$baseline.destination; $parent=[IO.Path]::GetDirectoryName($destination)
$zipPath=Join-Path $repo '.artifacts/x/9f76fd1/com.rice.ai-codedb.zip'; $source=Join-Path $repo '.artifacts/x/9f76fd1/review/com.rice.ai-codedb'
$receiptRoot=Join-Path $repo '.artifacts/deliveries/poc52-test8-01'; $reference=$baseline.new_reference; $packageId='com.rice.ai-codedb'; $fileCount=[int]$artifact.zip_entries
function Check([bool]$ok,[string]$message){if(-not $ok){throw $message}}
function HashFile([string]$p){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()}
function NoRedirect([string]$p){$cursor=[IO.Path]::GetFullPath($p);while($cursor){if(Test-Path $cursor){Check (([IO.File]::GetAttributes($cursor)-band [IO.FileAttributes]::ReparsePoint)-eq 0) "Redirected path: $cursor"};$next=[IO.Path]::GetDirectoryName($cursor);if($next -eq $cursor){break};$cursor=$next}}
foreach($p in @($repo,$project,$parent,$source,$receiptRoot)){NoRedirect $p}
Check (-not (Test-Path $destination)) 'Destination already exists'; Check (-not (Test-Path $receiptRoot)) 'Delivery receipt already exists; no automatic retry'
foreach($dir in @('Assets','Packages','ProjectSettings')){Check (Test-Path (Join-Path $project $dir) -PathType Container) "Missing project root: $dir"}
Check ((HashFile $zipPath)-eq $baseline.zip_sha256) 'Frozen ZIP hash mismatch'
Check ((HashFile (Join-Path $source 'Payload~/Generations/poc.52/generation-manifest.json'))-eq 'b53deb86a3a908cd15cf5088069a53984527e729335b26d4979522d80f74ef91') 'Generation hash mismatch'
$inventory=@(Get-ChildItem $source -Recurse -File|ForEach-Object{NoRedirect $_.FullName;[pscustomobject]@{path=$_.FullName.Substring($source.Length+1).Replace('\','/');sha256=(HashFile $_.FullName)}})
Check ($inventory.Count -eq $fileCount) 'Unexpected Package file count'
$manifestPath=Join-Path $project 'Packages/manifest.json';$lockPath=Join-Path $project 'Packages/packages-lock.json';$encoding=[Text.UTF8Encoding]::new($false)
$manifestBefore=[IO.File]::ReadAllBytes($manifestPath);$lockBefore=[IO.File]::ReadAllBytes($lockPath);$manifestText=$encoding.GetString($manifestBefore);$lockText=$encoding.GetString($lockBefore)
Check ((HashFile $manifestPath)-eq $baseline.files[0].sha256 -and (HashFile $lockPath)-eq $baseline.files[1].sha256) 'Clean baseline drift'
Check ($manifestText -notmatch 'com\.rice\.ai-codedb') 'Manifest already has CodeDB reference';Check ($lockText -notmatch 'com\.rice\.ai-codedb') 'Lock already has CodeDB entry'
$manifestEntry='    "com.rice.ai-codedb": "'+$reference+'",'+"`n"
$dependencyAnchor="  ""dependencies"": {`n"
Check ([regex]::Matches($manifestText,[regex]::Escape($dependencyAnchor)).Count -eq 1) 'Manifest dependency anchor ambiguous'
$manifestAfter=$manifestText.Replace($dependencyAnchor,$dependencyAnchor+$manifestEntry)
Check ($manifestAfter -ne $manifestText -and $manifestAfter.Contains('"com.rice.ai-codedb": "'+$reference+'"')) 'Manifest insertion failed'
$lockEntry='    "com.rice.ai-codedb": {'+"`n"+'      "version": "'+$reference+'",'+"`n"+'      "depth": 0,'+"`n"+'      "source": "local",'+"`n"+'      "dependencies": {}'+"`n"+'    },'+"`n"
$lockAfter=$lockText.Replace("  ""dependencies"": {`n", "  ""dependencies"": {`n"+$lockEntry)
Check ($lockAfter -ne $lockText -and $lockAfter.Contains('"com.rice.ai-codedb"')) 'Lock insertion failed'
Check ($manifestAfter.Replace($manifestEntry,'') -ceq $manifestText) 'Unrelated manifest bytes changed'
Check ($lockAfter.Replace($lockEntry,'') -ceq $lockText) 'Unrelated lock bytes changed'
$m=$manifestAfter|ConvertFrom-Json;$l=$lockAfter|ConvertFrom-Json;Check ($m.dependencies.$packageId -eq $reference) 'Manifest parse/reference mismatch';Check ($l.dependencies.$packageId.version -eq $reference) 'Lock parse/reference mismatch'
[IO.Directory]::CreateDirectory($receiptRoot)|Out-Null
$receipt=[ordered]@{schema_version=1;status='RUNNING';commit=$baseline.target_commit;generation=$baseline.target_generation;project=$project;destination=$destination;reference=$reference;zip_sha256=$baseline.zip_sha256;generation_manifest_sha256='b53deb86a3a908cd15cf5088069a53984527e729335b26d4979522d80f74ef91';closed_editor_evidence='Human confirmed Test8 Unity closed';steps=@();unity_starts=0;install_calls=0;uninstall_calls=0;mcp_calls=0}
function SaveReceipt{[IO.File]::WriteAllText((Join-Path $receiptRoot 'result.json'),($receipt|ConvertTo-Json -Depth 10),$encoding)}
SaveReceipt
try{
  [IO.Directory]::CreateDirectory((Join-Path $receiptRoot 'preimages/Packages'))|Out-Null;[IO.File]::WriteAllBytes((Join-Path $receiptRoot 'preimages/Packages/manifest.json'),$manifestBefore);[IO.File]::WriteAllBytes((Join-Path $receiptRoot 'preimages/Packages/packages-lock.json'),$lockBefore);$receipt.steps+='original_manifest_and_lock_backed_up';SaveReceipt
  $zip=[IO.Compression.ZipFile]::OpenRead($zipPath);try{Check ($zip.Entries.Count -eq $fileCount) 'Unexpected ZIP count';foreach($entry in $zip.Entries){Check ($entry.FullName.StartsWith('com.rice.ai-codedb/')) 'Unexpected ZIP root';$target=[IO.Path]::GetFullPath((Join-Path $parent $entry.FullName));Check ($target.StartsWith($destination+'\',[StringComparison]::OrdinalIgnoreCase)) 'ZIP path escapes destination'}}finally{$zip.Dispose()}
  [IO.Compression.ZipFile]::ExtractToDirectory($zipPath,$parent);foreach($file in $inventory){Check ((HashFile (Join-Path $destination $file.path))-eq $file.sha256) "Delivered byte mismatch: $($file.path)"};Check (@(Get-ChildItem $destination -Recurse -File).Count -eq $fileCount) 'Delivered count mismatch';$receipt.steps+='all_frozen_zip_files_verified';SaveReceipt
  Check ((HashFile $manifestPath)-eq $baseline.files[0].sha256 -and (HashFile $lockPath)-eq $baseline.files[1].sha256) 'Concurrent reference change'
  [IO.File]::WriteAllText($manifestPath,$manifestAfter,$encoding);[IO.File]::WriteAllText($lockPath,$lockAfter,$encoding);$receipt.steps+='first_install_references_written';SaveReceipt
  $m=Get-Content $manifestPath -Raw|ConvertFrom-Json;$l=Get-Content $lockPath -Raw|ConvertFrom-Json;Check ($m.dependencies.$packageId -eq $reference -and $l.dependencies.$packageId.version -eq $reference) 'Written references mismatch';Check ([IO.Path]::GetFullPath((Join-Path (Split-Path $manifestPath -Parent) $reference.Substring(5))) -eq $destination) 'Reference resolves elsewhere'
  Check ((HashFile (Join-Path $project 'ProjectSettings/ProjectVersion.txt'))-eq $baseline.files[2].sha256) 'Protected Unity version changed';Check ((HashFile $zipPath)-eq $baseline.zip_sha256) 'ZIP changed during delivery'
  $receipt.status='DELIVERY_PASS_NOT_ACTIVATED';$receipt.package_file_count=$fileCount;$receipt.references=@([ordered]@{path='Packages/manifest.json';before_sha256=$baseline.files[0].sha256;after_sha256=(HashFile $manifestPath)},[ordered]@{path='Packages/packages-lock.json';before_sha256=$baseline.files[1].sha256;after_sha256=(HashFile $lockPath)});SaveReceipt;[IO.File]::WriteAllText((Join-Path $receiptRoot 'file-manifest.json'),($inventory|ConvertTo-Json -Depth 5),$encoding);$receipt|ConvertTo-Json -Depth 10
}catch{$receipt.status='DELIVERY_FAILED';$receipt.error=$_.Exception.Message;SaveReceipt;throw}
