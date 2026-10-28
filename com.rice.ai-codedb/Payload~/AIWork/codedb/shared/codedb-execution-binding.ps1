#requires -Version 5.1
# Child-local validation only. Admission and transactions stay in management.
. (Join-Path $PSScriptRoot 'codedb-instance-manifest-contract.ps1')

function Get-CodedbBindingHash {
    param([byte[]]$Bytes)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return (($sha.ComputeHash($Bytes) | ForEach-Object { $_.ToString('x2') }) -join '') }
    finally { $sha.Dispose() }
}

function Test-CodedbBindingPathEqual {
    param([string]$Left, [string]$Right)
    return [string]::Equals([IO.Path]::GetFullPath($Left).TrimEnd('\', '/'), [IO.Path]::GetFullPath($Right).TrimEnd('\', '/'), [StringComparison]::OrdinalIgnoreCase)
}

function Assert-CodedbBindingPath {
    param([string]$Root, [string]$Path, [string]$Label)
    $rootPath = [IO.Path]::GetFullPath($Root).TrimEnd('\', '/')
    $current = [IO.Path]::GetFullPath($Path)
    if (-not (Test-CodedbBindingPathEqual $rootPath $current) -and -not $current.StartsWith($rootPath + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw "CodeDB execution binding $Label escapes its root."
    }
    while ($true) {
        if (Test-Path -LiteralPath $current) {
            $item = Get-Item -LiteralPath $current -Force -ErrorAction Stop
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "CodeDB execution binding $Label traverses a redirected path." }
        }
        if (Test-CodedbBindingPathEqual $rootPath $current) { break }
        $current = [IO.Path]::GetDirectoryName($current)
        if ([string]::IsNullOrWhiteSpace($current)) { throw "CodeDB execution binding $Label has no contained root." }
    }
}

function Read-CodedbBindingDocument {
    param([string]$Root, [string]$Path, [int]$MaximumBytes, [string]$Label)
    Assert-CodedbBindingPath $Root $Path $Label
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if ($item.PSIsContainer -or $item.Length -le 0 -or $item.Length -gt $MaximumBytes) { throw "CodeDB execution binding $Label size is invalid." }
    $bytes = [IO.File]::ReadAllBytes($Path)
    if ($bytes.Length -le 0 -or $bytes.Length -gt $MaximumBytes -or ($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191)) { throw "CodeDB execution binding $Label encoding or size changed." }
    $text = [Text.UTF8Encoding]::new($false, $true).GetString($bytes)
    $document = ConvertFrom-StrictJsonText -Text $text -Label "CodeDB execution binding $Label"
    return [pscustomobject]@{ Document = $document; Bytes = $bytes; Text = $text }
}

function Assert-CodedbBindingFields {
    param($Document, [string[]]$Fields, [string]$Label)
    if ($Document -isnot [Management.Automation.PSCustomObject]) { throw "CodeDB execution binding $Label must be an object." }
    $names = @($Document.PSObject.Properties | ForEach-Object { $_.Name })
    if ($names.Count -ne $Fields.Count -or @($names | Where-Object { $Fields -cnotcontains $_ }).Count -gt 0) { throw "CodeDB execution binding $Label has unexpected fields." }
}

function Get-CodedbExecutionBinding {
    param([AllowEmptyString()][string]$Encoded, [Parameter(Mandatory = $true)][string]$GenerationRoot)
    if ([string]::IsNullOrWhiteSpace($Encoded) -or $Encoded.Length -gt 24576 -or $Encoded -cnotmatch '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$') { throw 'CodeDB execution binding is required as bounded base64 JSON.' }
    $text = [Text.UTF8Encoding]::new($false, $true).GetString([Convert]::FromBase64String($Encoded))
    if ($text.Length -eq 0 -or $text[0] -eq [char]0xfeff) { throw 'CodeDB execution binding JSON encoding is invalid.' }
    $binding = ConvertFrom-StrictJsonText -Text $text -Label 'CodeDB execution binding'
    $fields = @('schema_version', 'kind', 'project_root', 'project_identity', 'instance_root', 'instance_id', 'generation_id', 'generation_manifest_sha256', 'runtime_contract_sha256', 'control_contract', 'lifecycle_id', 'action_id', 'operation_id', 'activation_epoch')
    Assert-CodedbBindingFields $binding $fields 'document'
    if ($binding.schema_version -isnot [int64] -or $binding.schema_version -ne 1 -or $binding.kind -cnotin @('candidate', 'activated')) { throw 'CodeDB execution binding schema or kind is invalid.' }
    foreach ($name in @('project_root', 'project_identity', 'instance_root', 'instance_id', 'generation_id', 'generation_manifest_sha256', 'runtime_contract_sha256', 'lifecycle_id')) {
        if ($binding.$name -isnot [string]) { throw "CodeDB execution binding $name must be a string." }
    }
    foreach ($name in @('project_root', 'instance_root')) {
        if (-not [IO.Path]::IsPathRooted($binding.$name) -or -not (Test-CodedbBindingPathEqual $binding.$name ([IO.Path]::GetFullPath($binding.$name)))) { throw "CodeDB execution binding $name must be absolute." }
    }
    foreach ($name in @('generation_manifest_sha256', 'runtime_contract_sha256')) { if ($binding.$name -cnotmatch '^[0-9a-f]{64}$') { throw "CodeDB execution binding $name is invalid." } }
    if ($binding.instance_id -cnotmatch '^[0-9a-f]{32}$' -or $binding.generation_id -cnotmatch '^poc\.[1-9][0-9]*$' -or $binding.lifecycle_id -cnotmatch '^[A-Za-z0-9._-]{1,128}$') { throw 'CodeDB execution binding instance, generation or lifecycle identity is invalid.' }
    foreach ($name in @('action_id', 'operation_id', 'activation_epoch')) { if ($null -ne $binding.$name -and ($binding.$name -isnot [string] -or $binding.$name -cnotmatch '^[0-9a-f]{32}$')) { throw "CodeDB execution binding $name is invalid." } }
    if ($binding.kind -ceq 'candidate' -and ($null -ne $binding.activation_epoch -or $null -eq $binding.action_id -or $null -eq $binding.operation_id)) { throw 'CodeDB execution binding candidate must identify its original operation without an activation epoch.' }
    if ($binding.kind -ceq 'activated' -and $null -eq $binding.activation_epoch) { throw 'CodeDB execution binding activated context requires its committed epoch.' }
    $contract = $binding.control_contract
    Assert-CodedbBindingFields $contract @('id', 'version', 'schema_version', 'sha256') 'control contract'
    if ($contract.id -isnot [string] -or $contract.id -cnotmatch '^[A-Za-z0-9._-]{1,64}$' -or $contract.version -isnot [int64] -or $contract.version -le 0 -or $contract.version -gt 2147483647 -or $contract.schema_version -isnot [int64] -or $contract.schema_version -ne 1 -or $contract.sha256 -isnot [string] -or $contract.sha256 -cne (Get-CodedbBindingHash ([Text.Encoding]::UTF8.GetBytes((@('com.rice.ai-codedb', 'control-contract', $contract.id, [string]$contract.version, '1') -join "`n"))))) { throw 'CodeDB execution binding control contract identity is invalid.' }
    $root = [IO.Path]::GetFullPath($binding.project_root).TrimEnd('\', '/')
    $instanceRoot = Join-Path $root "AIWork/.runtime/codedb/instances/$($binding.instance_id)"
    $expectedGenerationRoot = Join-Path $root "AIWork/.runtime/codedb/host/generations/$($binding.generation_id)"
    if (-not (Test-CodedbBindingPathEqual $instanceRoot $binding.instance_root) -or -not (Test-CodedbBindingPathEqual $expectedGenerationRoot $GenerationRoot)) { throw 'CodeDB execution binding does not match the admitted launch paths.' }
    $identity = 'sha256:' + (Get-CodedbBindingHash ([Text.Encoding]::UTF8.GetBytes($root.Replace('\', '/').ToLowerInvariant())))
    if ($binding.project_identity -cne $identity) { throw 'CodeDB execution binding project identity is invalid.' }
    Assert-CodedbBindingPath $root $instanceRoot 'instance root'
    Assert-CodedbBindingPath $root $GenerationRoot 'generation root'
    foreach ($relative in @('config', 'index', 'logs', 'tmp', 'adapter', 'watch', 'leases')) { Assert-CodedbBindingPath $root (Join-Path $instanceRoot $relative) 'instance output' }
    $generation = Read-CodedbBindingDocument $root (Join-Path $GenerationRoot 'generation-manifest.json') 1MB 'generation manifest'
    if ((Get-CodedbBindingHash $generation.Bytes) -cne $binding.generation_manifest_sha256 -or $generation.Document.generation_id -cne $binding.generation_id -or $generation.Document.managed_by -cne 'com.rice.ai-codedb' -or $generation.Document.schema_version -ne 1) { throw 'CodeDB execution binding generation closure identity differs.' }
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    if ($null -eq $generation.Document.files -or @($generation.Document.files).Count -eq 0) { throw 'CodeDB execution binding generation file closure is missing.' }
    foreach ($entry in $generation.Document.files) {
        if ($entry.path -isnot [string] -or $entry.sha256 -isnot [string] -or $entry.sha256 -cnotmatch '^[0-9a-f]{64}$' -or $entry.path.Contains('\') -or @($entry.path.Split('/') | Where-Object { $_ -cin @('', '.', '..') }).Count -gt 0 -or -not $seen.Add($entry.path)) { throw 'CodeDB execution binding generation file entry is invalid.' }
        $file = Join-Path $GenerationRoot $entry.path
        Assert-CodedbBindingPath $GenerationRoot $file 'generation file'
        $item = Get-Item -LiteralPath $file -Force -ErrorAction Stop
        if ($item.PSIsContainer -or $item.Length -gt 16MB -or (Get-CodedbBindingHash ([IO.File]::ReadAllBytes($file))) -cne $entry.sha256) { throw 'CodeDB execution binding generation file bytes differ.' }
    }
    $projectionPath = 'shared/codedb-execution-binding-contract.json'
    if (-not $seen.Contains($projectionPath)) { throw 'CodeDB execution binding generation execution contract projection is absent.' }
    $projection = (Read-CodedbBindingDocument $GenerationRoot (Join-Path $GenerationRoot $projectionPath) 64KB 'execution contract projection').Document
    Assert-CodedbBindingFields $projection @('schema_version', 'managed_by', 'control_contract') 'execution contract projection'
    Assert-CodedbBindingFields $projection.control_contract @('id', 'version', 'schema_version', 'sha256') 'projected control contract'
    if ($projection.schema_version -ne 1 -or $projection.managed_by -cne 'com.rice.ai-codedb') { throw 'CodeDB execution binding execution contract projection is invalid.' }
    foreach ($name in @('id', 'version', 'schema_version', 'sha256')) {
        if ($projection.control_contract.$name -cne $contract.$name) { throw 'CodeDB execution binding control contract differs from its immutable generation.' }
    }
    $instance = Read-CodedbBindingDocument $root (Join-Path $instanceRoot 'instance.json') 128KB 'instance manifest'
    $owner = ConvertFrom-CodedbInstanceManifestJson -Text $instance.Text -Label 'instance manifest'
    foreach ($name in @('package_version', 'payload_version', 'payload_sequence', 'bootstrap_protocol')) {
        if ($owner[$name] -cne $generation.Document.$name) { throw 'CodeDB execution binding generation contract differs.' }
    }
    if ($owner['schema_version'] -ne 1 -or $owner['managed_by'] -cne 'com.rice.ai-codedb' -or $owner['project_identity'] -cne $identity -or $owner['instance_id'] -cne $binding.instance_id -or $owner['instance_relative_path'] -cne "AIWork/.runtime/codedb/instances/$($binding.instance_id)" -or $owner['generation_id'] -cne $binding.generation_id -or $owner['generation_manifest_sha256'] -cne $binding.generation_manifest_sha256 -or $owner['generation_relative_path'] -cne "AIWork/.runtime/codedb/host/generations/$($binding.generation_id)" -or $owner['state'] -cnotin @('PROVISIONING', 'READY')) { throw 'CodeDB execution binding instance identity differs.' }
    $worker = @($generation.Document.files | Where-Object { $_.path -ceq 'wrapper/codedb-project-instance-worker.mjs' })
    if ($owner['worker_relative_path'] -cne 'wrapper/codedb-project-instance-worker.mjs' -or $worker.Count -ne 1 -or $owner['worker_sha256'] -cne $worker[0].sha256) { throw 'CodeDB execution binding worker identity differs.' }
    if ($binding.kind -ceq 'candidate') {
        if (-not $owner.ContainsKey('originating_action') -or $null -eq $owner['originating_action'] -or $owner['originating_action'].action_id -cne $binding.action_id -or $owner['originating_action'].operation_id -cne $binding.operation_id) { throw 'CodeDB execution binding candidate originating operation differs.' }
    } else {
        $selection = (Read-CodedbBindingDocument $root (Join-Path $root 'AIWork/.runtime/codedb/control/current-instance.json') 64KB 'selection').Document
        $activation = (Read-CodedbBindingDocument $root (Join-Path $root "AIWork/.runtime/codedb/control/contracts/$($contract.id)/v$($contract.version)/activation.json") 64KB 'activation').Document
        if ($selection.schema_version -ne 1 -or $selection.managed_by -cne 'com.rice.ai-codedb' -or $selection.owner_identity_version -ne 2 -or $selection.instance_relative_path -cne $owner['instance_relative_path'] -or $activation.schema_version -ne 1 -or $activation.managed_by -cne 'com.rice.ai-codedb' -or -not (Test-CodedbBindingPathEqual $activation.project_root $root) -or $activation.control_contract.sha256 -cne $contract.sha256 -or $activation.control_contract.id -cne $contract.id -or $activation.control_contract.version -ne $contract.version -or $activation.control_contract.schema_version -ne $contract.schema_version -or $activation.current.generation_id -cne $binding.generation_id -or $activation.current.generation_manifest_sha256 -cne $binding.generation_manifest_sha256) { throw 'CodeDB execution binding committed record identity differs.' }
        if ($owner['state'] -cne 'READY' -or $selection.project_identity -cne $identity -or $selection.instance_id -cne $binding.instance_id -or $selection.generation_id -cne $binding.generation_id -or $selection.activation_epoch -cne $binding.activation_epoch -or $selection.instance_manifest_sha256 -cne (Get-CodedbBindingHash $instance.Bytes) -or $activation.activation_epoch -cne $binding.activation_epoch -or $activation.runtime_contract_sha256 -cne $binding.runtime_contract_sha256 -or $activation.project_identity -cne $identity -or $activation.publication_phase -cne 'COMMITTED' -or $activation.current.instance_id -cne $binding.instance_id -or $activation.current.instance_manifest_sha256 -cne (Get-CodedbBindingHash $instance.Bytes)) { throw 'CodeDB execution binding committed selection differs.' }
    }
    return $binding
}
