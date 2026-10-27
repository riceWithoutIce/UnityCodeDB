param([Parameter(Mandatory=$true)][string]$RunRoot)
$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$package=Join-Path $repo 'com.rice.ai-codedb'
$payload=Join-Path $package 'Payload~'
$run=[IO.Path]::GetFullPath($RunRoot)
$boundary=Join-Path $repo '.artifacts/tests/successor-poc45'
if(-not $run.StartsWith($boundary+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Outside task output'}
if(Test-Path -LiteralPath $run){throw 'Preserve previous output'}
[void][IO.Directory]::CreateDirectory($run)
function Check([bool]$condition,[string]$label){if(-not $condition){throw $label}; Write-Output ('PASS '+$label)}
function Hash([string]$path){(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()}
$current=Get-Content -LiteralPath (Join-Path $payload 'host-current.json') -Raw|ConvertFrom-Json
$manifest=Get-Content -LiteralPath (Join-Path $payload 'payload-manifest.json') -Raw|ConvertFrom-Json
Check ($current.generation_id -eq 'poc.45' -and $manifest.generation_id -eq 'poc.45' -and [int]$manifest.payload_sequence -eq 45) 'canonical pointer selects poc.45'
$successor=Join-Path $payload 'Generations/poc.45'
$predecessor=Join-Path $payload 'Generations/poc.44'
$manager45=Get-Content -LiteralPath (Join-Path $successor 'scripts/manage-codedb-project-watch.ps1') -Raw
$manager44=Get-Content -LiteralPath (Join-Path $predecessor 'scripts/manage-codedb-project-watch.ps1') -Raw
Check ($manager45.Contains('if (-not $RequireNewOwner -and')) 'successor bypasses running shortcut only for ordinary Ensure'
Check (-not $manager44.Contains('if (-not $RequireNewOwner -and')) 'poc.44 does not receive in-place edits'
Check ($manager45.Contains('-not ([string]$status.adapter_state -in @("watching", "pending", "building"))')) 'successor accepts Coordinator operational adapter states'
Check ($manager44.Contains('$status.adapter_state -ne "watching"')) 'poc.44 strict readiness remains protected'
$engine=Get-Content -LiteralPath (Join-Path $package 'Tools~/codedb-instance-engine.ps1') -Raw
Check ($engine.Contains("@('watching', 'pending', 'building') -cnotcontains `$adapterState")) 'Package caller accepts the same operational adapter states'
$tokens=$null;$errors=$null;$null=[Management.Automation.Language.Parser]::ParseFile((Join-Path $successor 'scripts/manage-codedb-project-watch.ps1'),[ref]$tokens,[ref]$errors)
Check ($errors.Count -eq 0) 'successor watch manager parses in Windows PowerShell'
$node=(Get-Command node.exe -ErrorAction Stop).Source
foreach($relative in @('coordinator/codedb-watch-coordinator.mjs','wrapper/codedb-project-instance-worker.mjs','shared/codedb-instance-manifest-contract.mjs')){
    & $node --check (Join-Path $successor $relative)
    Check ($LASTEXITCODE -eq 0) ('successor Node syntax '+$relative)
}
$generation=Get-Content -LiteralPath (Join-Path $successor 'generation-manifest.json') -Raw|ConvertFrom-Json
Check ($generation.generation_id -eq 'poc.45' -and [int]$generation.payload_sequence -eq 45) 'successor generation manifest identity'
Check ((Hash (Join-Path $successor 'generation-manifest.json')) -eq ([string]$current.generation_manifest_sha256).ToLowerInvariant()) 'pointer generation hash matches successor manifest'
$entry=@($manifest.files|Where-Object source -eq 'Generations/poc.45/generation-manifest.json')[0]
Check ($null -ne $entry -and ([string]$entry.sha256).ToLowerInvariant() -eq ([string]$current.generation_manifest_sha256).ToLowerInvariant()) 'payload manifest binds successor generation hash'
$null=git -C $repo diff --quiet -- 'com.rice.ai-codedb/Payload~/Generations/poc.44'; $predecessorExit=$LASTEXITCODE
Check ($predecessorExit -eq 0) 'predecessor generation remains byte stable'
$result=[ordered]@{status='PASS';evidence='STATIC_SUCCESSOR_CONTRACT';generation='poc.45';checks=13;real_install=0;unity=0;provider=0;mcp=0}
[IO.File]::WriteAllText((Join-Path $run 'result.json'),($result|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))
