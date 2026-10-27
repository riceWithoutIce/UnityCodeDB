$ErrorActionPreference = 'Stop'
$run = (Resolve-Path (Join-Path (Get-Location) '.artifacts/tests/shutdown-diagnostics/export-01')).Path
$zip = Join-Path $run 'com.rice.ai-codedb-shutdown-diagnostics-01.zip'
$extract = Join-Path $run 'extracted'
if (Test-Path -LiteralPath $extract) { Remove-Item -LiteralPath $extract -Recurse -Force }
Expand-Archive -LiteralPath $zip -DestinationPath $extract
$source = (Resolve-Path (Join-Path $run 'com.rice.ai-codedb')).Path
$target = (Resolve-Path $extract).Path
function Inventory([string]$path) {
    $result = @{}
    foreach ($file in Get-ChildItem -LiteralPath $path -Recurse -File) {
        $relative = $file.FullName.Substring($path.Length + 1).Replace('\', '/')
        $result[$relative] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    return $result
}
$left = Inventory $source; $right = Inventory $target; $mismatches = [Collections.Generic.List[string]]::new()
foreach ($key in $left.Keys) { if (-not $right.ContainsKey($key) -or $left[$key] -ne $right[$key]) { $mismatches.Add($key) } }
foreach ($key in $right.Keys) { if (-not $left.ContainsKey($key)) { $mismatches.Add($key) } }
$result = [ordered]@{ source_files=$left.Count; extracted_files=$right.Count; mismatches=$mismatches.Count; zip_sha256=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash }
[IO.File]::WriteAllText((Join-Path $run 'verify.json'), ($result | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
$result | ConvertTo-Json
if ($mismatches.Count -ne 0) { exit 1 }
