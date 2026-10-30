param(
    [Parameter(Mandatory = $true)][string]$UnityEditor,
    [Parameter(Mandatory = $true)][switch]$EditorClosedConfirmed
)
$ErrorActionPreference = 'Stop'
# Run manually by the human. The collector never invokes this script.
if (-not $EditorClosedConfirmed) { throw 'EDITOR_CLOSED_CONFIRMATION_REQUIRED' }
$run = [IO.Path]::GetFullPath($PSScriptRoot)
$config = Get-Content -LiteralPath (Join-Path $run 'config.json') -Raw | ConvertFrom-Json
if ([IO.Path]::GetFullPath($config.run) -ne $run) { throw 'RUN_CONFIG_CONFLICT' }
$editor = [IO.Path]::GetFullPath($UnityEditor)
if (-not (Test-Path -LiteralPath $editor -PathType Leaf) -or [IO.Path]::GetFileName($editor) -ne 'Unity.exe') { throw 'HUMAN_UNITY_EDITOR_ROUTE_REQUIRED' }
if ($editor.Contains('"') -or $config.project.Contains('"') -or $run.Contains('"')) { throw 'UNSUPPORTED_QUOTE_IN_PATH' }
$intent = Join-Path $run 'launch-intent.json'
$log = Join-Path $run 'Editor-Test6.log'
if ((Test-Path -LiteralPath $intent) -or (Test-Path -LiteralPath $log)) { throw 'LAUNCH_ALREADY_CONSUMED' }
$utf8 = New-Object Text.UTF8Encoding($false)
$stream = [IO.File]::Open($intent, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
try {
    $bytes = $utf8.GetBytes((@{ schema_version = 1; at_utc = [DateTime]::UtcNow.ToString('o'); human_editor_closed = $true } | ConvertTo-Json))
    $stream.Write($bytes, 0, $bytes.Length)
} finally { $stream.Dispose() }
$start = New-Object Diagnostics.ProcessStartInfo
$start.FileName = $editor
$start.Arguments = '-projectPath "' + $config.project + '" -logFile "' + $log + '"'
$start.WorkingDirectory = $config.project
$start.UseShellExecute = $false
$start.CreateNoWindow = $false
$start.EnvironmentVariables['CODEDB_EDITOR_DIAGNOSTICS'] = '1'
$process = [Diagnostics.Process]::Start($start)
[IO.File]::WriteAllText((Join-Path $run 'launched.json'), (@{
    schema_version = 1
    at_utc = [DateTime]::UtcNow.ToString('o')
    unity_pid = $process.Id
    diagnostic_environment = 'child_only'
    human_launch = $true
} | ConvertTo-Json), $utf8)
Write-Output 'HUMAN_LAUNCH_RECORDED. Wait at most 120 seconds for no compiler errors and Manager Ready; then report Ready before using Manager or Play.'
