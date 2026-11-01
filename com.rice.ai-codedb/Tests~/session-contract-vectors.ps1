param([Parameter(Mandatory)][string]$CorpusPath)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot '../Tools~/codedb-session-contract.psm1') -Force
Initialize-CodedbSessionContract
$schemaDirectory = Join-Path $PSScriptRoot '../Tools~/session-contracts'
$corpus = Get-Content -LiteralPath $CorpusPath -Raw | ConvertFrom-Json
$results = @()
function Get-ContractCode($exception) {
    $current = $exception
    while ($null -ne $current) {
        if ($current -is [Rice.AI.Codedb.Editor.SessionContractException]) { return $current.Code }
        $current = $current.InnerException
    }
    throw $exception
}
foreach ($v in $corpus.vectors) {
    $bytes = [Convert]::FromBase64String($v.base64)
    $entries = if ($v.raw) { @('csharp') } else { @('csharp','powershell') }
    foreach ($entry in $entries) {
        $code = 'OK'
        try {
            if ($entry -eq 'csharp') {
                $doc = if ($v.raw) { [Rice.AI.Codedb.Editor.AICodedbSessionContract]::ParseBytes($bytes,65536) }
                       else { [Rice.AI.Codedb.Editor.AICodedbSessionContract]::ParseDocument($bytes,$v.contract,$schemaDirectory) }
                if ($v.gate) {
                    $loc = [Rice.AI.Codedb.Editor.AICodedbSessionContract]::LocateProject($v.projectRoot)
                    [Rice.AI.Codedb.Editor.AICodedbSessionContract]::GateIdentity($doc,$loc,[Convert]::FromBase64String($v.bindingBase64),$schemaDirectory)
                }
            } elseif ($v.gate) {
                $null = Assert-CodedbSessionIdentity -Bytes $bytes -Contract $v.contract -ProjectRoot $v.projectRoot -ExpectedBinding ([Convert]::FromBase64String($v.bindingBase64))
            } else {
                $null = ConvertFrom-CodedbSessionDocument -Bytes $bytes -Contract $v.contract
            }
        } catch { $code = Get-ContractCode $_.Exception }
        $results += @{name=$v.name;entry=$entry;code=$code}
    }
}
foreach ($v in $corpus.paths) {
    foreach ($entry in @('csharp','powershell')) {
        $code = 'OK'; $location = $null
        try {
            if ($entry -eq 'csharp') { $location = [Rice.AI.Codedb.Editor.AICodedbSessionContract]::LocateProject($v.path) }
            else { $location = Get-CodedbSessionLocation -ProjectRoot $v.path }
        } catch { $code = Get-ContractCode $_.Exception }
        $results += @{name=$v.name;entry=$entry;code=$code;location=$location}
    }
}
ConvertTo-Json -Depth 12 -Compress -InputObject @($results)
