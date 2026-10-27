$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$run = (Resolve-Path (Join-Path $root '.artifacts/tests/shutdown-diagnostics/export-01')).Path
$source = (Resolve-Path (Join-Path $run 'extracted')).Path
$project = 'G:\RiceProgram\Test\CodedbTest\CodedbTest_6'
$packages = Join-Path $project 'Packages'
$label = 'shutdown-diagnostics-01'
$destinationParent = Join-Path (Split-Path $project -Parent) ('Packages/' + $label)
$destination = Join-Path $destinationParent 'com.rice.ai-codedb'
$receiptRoot = Join-Path $root '.artifacts/tests/shutdown-diagnostics/delivery-test6-01'
function Assert-Path([string]$path) {
    for ($cursor = [IO.Path]::GetFullPath($path); ; $cursor = [IO.Path]::GetDirectoryName($cursor)) {
        if (Test-Path -LiteralPath $cursor) {
            $item = Get-Item -LiteralPath $cursor -Force
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "Reparse point: $cursor" }
        }
        $parent = [IO.Path]::GetDirectoryName($cursor); if ([string]::IsNullOrEmpty($parent) -or $parent -eq $cursor) { break }
    }
}
function Hash([string]$path) { (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() }
function Inventory([string]$path) {
    $result = @{}
    foreach ($file in Get-ChildItem -LiteralPath $path -Recurse -File) {
        $relative = $file.FullName.Substring($path.Length + 1).Replace('\', '/')
        $result[$relative] = Hash $file.FullName
    }
    return $result
}
Assert-Path $project; Assert-Path $source; Assert-Path $destinationParent; Assert-Path $receiptRoot
if (Test-Path -LiteralPath $destinationParent) { throw "Destination exists: $destinationParent" }
if (Test-Path -LiteralPath $receiptRoot) { throw "Receipt exists: $receiptRoot" }
foreach ($required in @('Assets','Packages','ProjectSettings')) { if (-not (Test-Path -LiteralPath (Join-Path $project $required) -PathType Container)) { throw "Missing project root: $required" } }
$manifest = Join-Path $packages 'manifest.json'; $lock = Join-Path $packages 'packages-lock.json'
$oldReference = 'file:../../Packages/e7b65d5-poc46-handoff/com.rice.ai-codedb'
$newReference = 'file:../../Packages/' + $label + '/com.rice.ai-codedb'
foreach ($file in @($manifest,$lock)) {
    $text = [IO.File]::ReadAllText($file); if (($text.Split($oldReference).Count - 1) -ne 1) { throw "Expected one old reference in $file" }
}
$inventory = Inventory $source
$receipt = [ordered]@{status='PREPARED';utc=[DateTime]::UtcNow.ToString('o');project=$project;source=$source;destination=$destination;reference=$newReference;file_count=$inventory.Count;source_inventory=$inventory;preimages=@{manifest=Hash $manifest;lock=Hash $lock};writes=@();package_sha256=Hash (Join-Path $run 'com.rice.ai-codedb-shutdown-diagnostics-01.zip')}
New-Item -ItemType Directory -Path $receiptRoot -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $receiptRoot 'receipt.json'),($receipt|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
foreach ($pair in @(@{source=$manifest;target=(Join-Path $receiptRoot 'preimages/manifest.json')},@{source=$lock;target=(Join-Path $receiptRoot 'preimages/packages-lock.json')})) { New-Item -ItemType Directory -Path (Split-Path $pair.target) -Force | Out-Null; [IO.File]::Copy($pair.source,$pair.target,$false) }
$receipt.status='RUNNING'; [IO.File]::WriteAllText((Join-Path $receiptRoot 'receipt.json'),($receipt|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
try {
    New-Item -ItemType Directory -Path $destinationParent,$destination -Force | Out-Null
    foreach ($relative in $inventory.Keys) { $target=Join-Path $destination ($relative.Replace('/', [IO.Path]::DirectorySeparatorChar)); New-Item -ItemType Directory -Path (Split-Path $target) -Force | Out-Null; [IO.File]::Copy((Join-Path $source ($relative.Replace('/', [IO.Path]::DirectorySeparatorChar))),$target,$false); if ((Hash $target) -ne $inventory[$relative]) { throw "Copy mismatch: $relative" } }
    if ((Inventory $destination).Count -ne $inventory.Count) { throw 'Destination inventory count mismatch' }
    foreach ($file in @($manifest,$lock)) { $text=[IO.File]::ReadAllText($file); $updated=$text.Replace($oldReference,$newReference); [IO.File]::WriteAllText($file,$updated,(New-Object Text.UTF8Encoding($false))); if (([IO.File]::ReadAllText($file).Split($newReference).Count-1) -ne 1) { throw "Reference write mismatch: $file" } }
    $receipt.writes=@($destination,'Packages/manifest.json','Packages/packages-lock.json');$receipt.status='DELIVERY_PASS';$receipt.finished_utc=[DateTime]::UtcNow.ToString('o');$receipt.postimages=@{manifest=Hash $manifest;lock=Hash $lock};$receipt.destination_inventory=Inventory $destination
    [IO.File]::WriteAllText((Join-Path $receiptRoot 'receipt.json'),($receipt|ConvertTo-Json -Depth 10),[Text.UTF8Encoding]::new($false));$receipt|ConvertTo-Json -Depth 5
} catch { $receipt.status='DELIVERY_FAILED';$receipt.error=$_.Exception.Message;$receipt.finished_utc=[DateTime]::UtcNow.ToString('o');[IO.File]::WriteAllText((Join-Path $receiptRoot 'receipt.json'),($receipt|ConvertTo-Json -Depth 10),[Text.UTF8Encoding]::new($false));throw }
