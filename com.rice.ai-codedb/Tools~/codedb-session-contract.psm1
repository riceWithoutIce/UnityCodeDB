Set-StrictMode -Version Latest

# Explicit new-protocol adapter. No fallback parser, process launch, or current-entry wiring.
function Initialize-CodedbSessionContract {
    if ($null -eq ('Rice.AI.Codedb.Editor.AICodedbSessionContract' -as [type])) {
        Add-Type -Path @(
            (Join-Path $PSScriptRoot '../Editor/AICodedbStrictJson.cs'),
            (Join-Path $PSScriptRoot '../Editor/AICodedbSessionContract.cs')
        ) -ErrorAction Stop
    }
}

function ConvertFrom-CodedbSessionDocument {
    param([Parameter(Mandatory)][AllowEmptyCollection()][byte[]]$Bytes,
          [Parameter(Mandatory)][ValidateSet('snapshot-wire','source-wire','source-content','publication-state')][string]$Contract)
    Initialize-CodedbSessionContract
    return ,([Rice.AI.Codedb.Editor.AICodedbSessionContract]::ParseDocument(
        $Bytes, $Contract, (Join-Path $PSScriptRoot 'session-contracts')))
}

function Get-CodedbSessionLocation {
    param([Parameter(Mandatory)][string]$ProjectRoot)
    Initialize-CodedbSessionContract
    return ,([Rice.AI.Codedb.Editor.AICodedbSessionContract]::LocateProject($ProjectRoot))
}

function Assert-CodedbSessionIdentity {
    param([Parameter(Mandatory)][AllowEmptyCollection()][byte[]]$Bytes,
          [Parameter(Mandatory)][string]$Contract,
          [Parameter(Mandatory)][string]$ProjectRoot,
          [Parameter(Mandatory)][byte[]]$ExpectedBinding)
    $document = ConvertFrom-CodedbSessionDocument -Bytes $Bytes -Contract $Contract
    $location = Get-CodedbSessionLocation -ProjectRoot $ProjectRoot
    [Rice.AI.Codedb.Editor.AICodedbSessionContract]::GateIdentity(
        $document, $location, $ExpectedBinding, (Join-Path $PSScriptRoot 'session-contracts'))
    return ,$document
}

Export-ModuleMember -Function Initialize-CodedbSessionContract,ConvertFrom-CodedbSessionDocument,Get-CodedbSessionLocation,Assert-CodedbSessionIdentity
