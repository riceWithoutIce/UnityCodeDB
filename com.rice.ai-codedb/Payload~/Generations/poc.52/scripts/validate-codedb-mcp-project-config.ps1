#requires -Version 5.1

[CmdletBinding()]
param([string]$ExecutionBinding)

Set-StrictMode -Version Latest
. "$PSScriptRoot\codedb-project-common.ps1"
. (Join-Path $PSScriptRoot '..\shared\codedb-mcp-registration-contract.ps1')

$context = Get-ProjectCodedbContext -ExecutionBinding $ExecutionBinding
$script:hasFailure = $false

function Record-Pass {
    param([string]$Message)
    Write-Host "OK: $Message"
}

function Record-Failure {
    param([string]$Message)
    Write-Host "FAIL: $Message"
    $script:hasFailure = $true
}

function Test-ContainsLiteral {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Content,
        [Parameter(Mandatory = $true)]
        [string]$Literal
    )

    return $Content.IndexOf($Literal, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
}

function Get-TomlSection {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Content,
        [Parameter(Mandatory = $true)]
        [string]$Name
    )

    $foundCount = 0
    $capture = $false
    $sectionLines = @()
    foreach ($line in [regex]::Split($Content, '\r\n|\n|\r')) {
        $sectionMatch = [regex]::Match($line, '^\s*\[([^\]]+)\]\s*(?:#.*)?$')
        if ($sectionMatch.Success) {
            $capture = [string]::Equals($sectionMatch.Groups[1].Value, $Name, [StringComparison]::OrdinalIgnoreCase)
            if ($capture) {
                $foundCount += 1
                $capture = $foundCount -eq 1
            }
            continue
        }

        if ($capture) {
            $sectionLines += $line
        }
    }

    return [pscustomobject]@{
        Count = $foundCount
        Content = $sectionLines -join "`n"
    }
}

function Assert-TomlSectionValue {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SectionContent,
        [Parameter(Mandatory = $true)]
        [string]$Key,
        [Parameter(Mandatory = $true)]
        [string]$ExpectedValue,
        [Parameter(Mandatory = $true)]
        [string]$Label
    )

    $escapedKey = [regex]::Escape($Key)
    $assignmentPattern = "(?im)^\s*$escapedKey\s*="
    $expectedPattern = "(?im)^\s*$escapedKey\s*=\s*$([regex]::Escape($ExpectedValue))\s*(?:#.*)?$"
    $assignments = [regex]::Matches($SectionContent, $assignmentPattern)
    if ($assignments.Count -ne 1) {
        Record-Failure "$Label must appear exactly once in the project MCP section."
        return
    }

    if (-not [regex]::IsMatch($SectionContent, $expectedPattern)) {
        Record-Failure "$Label differs from the required project-level value: $Key = $ExpectedValue"
        return
    }

    Record-Pass "$Label matches expected project-level value."
}

function Assert-TomlWorkingDirectory {
    param([Parameter(Mandatory = $true)][string]$SectionContent)

    $assignments = [regex]::Matches($SectionContent, '(?im)^\s*cwd\s*=([^\r\n]*)$')
    if ($assignments.Count -ne 1) {
        Record-Failure "MCP working directory must appear exactly once in the project MCP section."
    } elseif (-not (Test-CodedbMcpWorkingDirectoryValue -Value $assignments[0].Groups[1].Value -ProjectRoot $context.UnityRoot)) {
        Record-Failure "MCP working directory must be an absolute path to the current Unity project root."
    } else {
        Record-Pass "MCP working directory matches the current Unity project root."
    }
}

try {
    Assert-CodedbUnityProject -Context $context
    Record-Pass "Unity project CodeDB markers found."
} catch {
    Record-Failure $_.Exception.Message
}

$projectConfigPath = Join-Path $context.UnityRoot ".codex\config.toml"
$projectConfigRelativePath = ".codex/config.toml"

try {
    Assert-CodedbPathInside -Path $projectConfigPath -Root $context.UnityRoot -Label "project MCP config"
    Record-Pass "Project MCP config path stays inside the Unity project."
} catch {
    Record-Failure $_.Exception.Message
}

if (-not (Test-Path -LiteralPath $projectConfigPath)) {
    Record-Failure "Missing project MCP config: $projectConfigRelativePath"
} else {
    $config = Get-Content -LiteralPath $projectConfigPath -Encoding UTF8 -Raw
    $providerPaths = Get-ProjectCodedbProviderPaths -Context $context
    $relativeExePath = ConvertTo-CodedbDisplayPath -Context $context -Path $providerPaths.ExecutablePath
    $relativeConfigPath = ConvertTo-CodedbProjectRelativePath -Context $context -Path $providerPaths.ConfigPath
    $relativeWrapperPath = ConvertTo-CodedbProjectRelativePath -Context $context -Path $context.WrapperScriptPath
    $compatibilityWrapperPath = Join-Path $context.BootstrapRoot "wrapper\codedb-$($context.ProjectSlug)-wrapper.mjs"
    $relativeCompatibilityWrapperPath = ConvertTo-CodedbProjectRelativePath -Context $context -Path $compatibilityWrapperPath

    $serverSectionName = "mcp_servers.$($context.ProviderName)"
    $serverSection = Get-TomlSection -Content $config -Name $serverSectionName
    if ($serverSection.Count -ne 1) {
        Record-Failure "MCP server section [$serverSectionName] must appear exactly once."
    } else {
        Assert-TomlSectionValue -SectionContent $serverSection.Content -Key "command" -ExpectedValue '"node"' -Label "MCP command"
        Assert-TomlWorkingDirectory -SectionContent $serverSection.Content
        Assert-TomlSectionValue -SectionContent $serverSection.Content -Key "startup_timeout_sec" -ExpectedValue "120" -Label "Startup timeout"

        $usesProjectWrapper = Test-ContainsLiteral -Content $serverSection.Content -Literal "args = [`"$relativeWrapperPath`", `"--root`", `".`"]"
        $usesCompatibilityWrapper = (Test-Path -LiteralPath $compatibilityWrapperPath -PathType Leaf) -and
            (Test-ContainsLiteral -Content $serverSection.Content -Literal "args = [`"$relativeCompatibilityWrapperPath`", `"--root`", `".`"]")
        $usesWrapper = (Test-ContainsLiteral -Content $serverSection.Content -Literal 'command = "node"') -and
            ($usesProjectWrapper -or $usesCompatibilityWrapper)
        $usesDirectProvider = (Test-ContainsLiteral -Content $serverSection.Content -Literal "command = `"$relativeExePath`"") -and
            (Test-ContainsLiteral -Content $serverSection.Content -Literal "args = [`"mcp`", `"--root`", `".`", `"--config`", `"$relativeConfigPath`", `"--no-watch`"]")

        if ($usesWrapper) {
            if ($usesProjectWrapper) {
                Record-Pass "Project config uses the package-neutral wrapper MCP command shape."
            } else {
                Record-Pass "Project config uses the host compatibility wrapper MCP command shape."
            }

            $referencedWrapperPath = if ($usesProjectWrapper) { $context.WrapperScriptPath } else { $compatibilityWrapperPath }
            $referencedRelativeWrapperPath = if ($usesProjectWrapper) { $relativeWrapperPath } else { $relativeCompatibilityWrapperPath }
            if (Test-Path -LiteralPath $referencedWrapperPath -PathType Leaf) {
                Record-Pass "Referenced wrapper script exists under tracked codedb files."
            } else {
                Record-Failure "Missing wrapper script: $referencedRelativeWrapperPath"
            }

            if (Test-Path -LiteralPath $context.TextAdapterIndexPath -PathType Leaf) {
                Record-Pass "Shader/HLSL snapshot file is present; query completeness is verified per request."
            } else {
                Record-Pass "Shader/HLSL snapshot is missing; wrapper reports STARTING while the Coordinator builds it."
            }
        } elseif ($usesDirectProvider) {
            Record-Failure "Direct Provider registration is not accepted for formal project MCP configuration. Use the project wrapper."
        } else {
            Record-Failure "Project config must use the project wrapper command shape."
        }
    }

    # command/args are checked against the project wrapper shape above. Other
    # servers and client-owned values are outside this validator's authority.

    try {
        $providerPaths = Assert-ProjectCodedbProviderFiles -Context $context
        Assert-ProjectCodedbRuntimeConfig -Context $context -ProviderPaths $providerPaths
        Record-Pass "Referenced machine Provider and project-local runtime config are valid."
    } catch {
        Record-Failure $_.Exception.Message
    }
}

if ($script:hasFailure) {
    Write-Host "[FAIL] Project-level MCP config validation failed."
    exit 1
}

Write-Host "[OK] Project-level MCP config validation passed."
exit 0
