$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$run=Join-Path $repo '.artifacts/tests/eebb46c'
$export=Join-Path $repo '.artifacts/x/eebb46c-bound-observation'
$zipPath=Join-Path $export 'com.rice.ai-codedb.zip'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$before=Get-Content -LiteralPath (Join-Path $run 'extraction-before.json') -Raw|ConvertFrom-Json
$after=Get-Content -LiteralPath (Join-Path $run 'extraction-after.json') -Raw|ConvertFrom-Json
$byPath=@{};foreach($e in $before){$byPath[$e.path]=$e}
$afterByPath=@{};foreach($e in $after){$afterByPath[$e.path]=$e}
$zip=[IO.Compression.ZipFile]::OpenRead($zipPath)
$entries=@()
try {
 foreach($entry in $zip.Entries){
  $stream=$entry.Open();$algorithm=[Security.Cryptography.SHA256]::Create()
  try{$hash=[BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-','').ToLowerInvariant()}
  finally{$stream.Dispose();$algorithm.Dispose()}
  if(-not $byPath.ContainsKey($entry.FullName) -or $byPath[$entry.FullName].sha256 -cne $hash -or $afterByPath[$entry.FullName].sha256 -cne $hash){throw "Entry changed/mismatch $($entry.FullName)"}
  $entries+=@{path=$entry.FullName;sha256=$hash;bytes=$entry.Length}
 }
 if($entries.Count -ne $before.Count -or $entries.Count -ne $after.Count){throw 'Entry count mismatch'}
}finally{$zip.Dispose()}
$artifact=Get-Content -LiteralPath (Join-Path $run 'artifact-verification.json') -Raw|ConvertFrom-Json
$zipHash=(Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
if($zipHash -cne $artifact.zip_sha256 -or -not $artifact.zip_and_extraction_unchanged){throw 'ZIP before/after mismatch'}
@{status='PASS';zip_sha256=$zipHash;count=$entries.Count;entries=$entries;zip_and_extraction_before_after='ALL_IDENTICAL'}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $run 'zip-entry-hashes.json') -Encoding UTF8
Write-Output "PASS ZIP entries=$($entries.Count) match before and after extraction inventories; ZIP SHA unchanged"
