param(
    [Parameter(Mandatory=$true)][string]$CompileRoot,
    [Parameter(Mandatory=$true)][string]$Fixture,
    [Parameter(Mandatory=$true)][string]$PackageRoot,
    [Parameter(Mandatory=$true)][string]$Output
)
$ErrorActionPreference = 'Stop'
# Reflection does not unwrap PSObject values inside an object[] argument.
# Keep this interop conversion in the fixture, outside the product producer.
Add-Type -TypeDefinition @'
using System;
using System.Reflection;
using System.Management.Automation;
public static class ManagerBindingReflection {
    public static object Invoke(MethodBase method, object target, object[] values) {
        for (int i=0;i<values.Length;i++) {
            while(values[i] is PSObject) values[i]=((PSObject)values[i]).BaseObject;
        }
        var ctor=method as ConstructorInfo;
        return ctor!=null ? ctor.Invoke(values) : ((MethodInfo)method).Invoke(target,values);
    }
}
'@
$inputs = Get-Content -LiteralPath $Fixture -Raw | ConvertFrom-Json
$compile = Get-Content -LiteralPath (Join-Path $CompileRoot 'manifest.json') -Raw | ConvertFrom-Json
# Actual compiled Editor code, pure argument producer only. No Unity API calls.
foreach ($reference in $compile.references) {
    if ([IO.Path]::GetFileName($reference.path) -eq 'UnityEngine.CoreModule.dll') {
        [void][Reflection.Assembly]::LoadFrom($reference.path)
    }
}
$assembly = [Reflection.Assembly]::LoadFrom((Join-Path $CompileRoot 'Rice.AICodedb.Editor.dll'))
$flags = [Reflection.BindingFlags]'NonPublic,Public,Instance,Static'
$prefix = 'Rice.AI.Codedb.Editor.'
$contextType = $assembly.GetType($prefix+'AICodedbEditorExecutionContext', $true)
$contextCtor = @($contextType.GetConstructors($flags))[0]
$platform = [Enum]::Parse($contextCtor.GetParameters()[0].ParameterType, 'WindowsEditor')
$context = [ManagerBindingReflection]::Invoke($contextCtor,$null,@($platform, [string]$inputs.project, $PackageRoot, 'BindingFixture'))
$statusType = $assembly.GetType($prefix+'AICodedbCurrentInstanceStatus', $true)
$statusCtor = @($statusType.GetConstructors($flags))[0]
$stateType = $statusCtor.GetParameters()[0].ParameterType
$contract = [ManagerBindingReflection]::Invoke($assembly.GetType($prefix+'AICodedbPackageRuntimeContractStore', $true).GetMethod('Read',$flags),$null,@($PackageRoot))
$method = $assembly.GetType($prefix+'AICodedbProcessRunner', $true).GetMethod('BuildActivatedScriptArguments',$flags)
function Selected([string]$state, [string]$epoch, [string]$generationId) {
    $o = $inputs.owner
    return [ManagerBindingReflection]::Invoke($statusCtor,$null,@([Enum]::Parse($stateType,$state), [string]$o.instance_id, [string]$o.instance_relative_path,
        [string]$inputs.instance, [string]$inputs.generation, $generationId, [string]$o.package_version, [string]$o.payload_version,
        [int]$o.payload_sequence, [int]$o.bootstrap_protocol, '', 2, $epoch))
}
$selected = Selected 'Current' $inputs.epoch $inputs.owner.generation_id
$cases = @(
    @{script='verify-codedb-project.ps1'; args=@()},
    @{script='check-codedb-project-freshness.ps1'; args=@()},
    @{script='prepare-codedb-project-runtime.ps1'; args=@('-Force')},
    @{script='emit-codedb-mcp-registration-draft.ps1'; args=@()},
    @{script='validate-codedb-mcp-project-config.ps1'; args=@()},
    @{script='probe-codedb-project-index.ps1'; args=@('-Check','CustomProbe','-Language','CSharp','-Query','literal $value with spaces')},
    @{script='probe-codedb-project-text-adapter.ps1'; args=@('-Check','Search','-Query','BOUND_MARKER_B')},
    @{script='manage-codedb-project-watch.ps1'; args=@('-Action','Status')}
)
$outputCases = @()
foreach ($case in $cases) {
    $scriptPath = Join-Path $inputs.generation ('scripts/'+$case.script)
    $arguments = [string[]]$case.args
    $result = [string[]][ManagerBindingReflection]::Invoke($method,$null,@($context,$scriptPath,$selected,$contract,[string]$inputs.owner.generation_manifest_sha256,$arguments))
    if ($result.Count -ne $arguments.Count+2 -or $result[-2] -cne '-ExecutionBinding') { throw 'Binding argument missing' }
    for ($i=0;$i -lt $arguments.Count;$i++) { if($result[$i] -cne $arguments[$i]) { throw 'Original argument changed' } }
    $outputCases += @{script=$case.script; arguments=$result; original_arguments=$arguments}
}
$negativeCount = 0
foreach ($defect in @('missing-selection','missing-epoch','wrong-generation','foreign-script')) {
    $candidate = $selected; $scriptPath = Join-Path $inputs.generation 'scripts/verify-codedb-project.ps1'
    if($defect -eq 'missing-selection') { $candidate=Selected 'Missing' $inputs.epoch $inputs.owner.generation_id }
    if($defect -eq 'missing-epoch') { $candidate=Selected 'Current' '' $inputs.owner.generation_id }
    if($defect -eq 'wrong-generation') { $candidate=Selected 'Current' $inputs.epoch 'poc.1' }
    if($defect -eq 'foreign-script') { $scriptPath=Join-Path $inputs.project 'foreign/scripts/verify-codedb-project.ps1' }
    $rejected=$false
    try { [void][ManagerBindingReflection]::Invoke($method,$null,@($context,$scriptPath,$candidate,$contract,[string]$inputs.owner.generation_manifest_sha256,[string[]]@())) }
    catch {
        $errorCause=$_.Exception
        while($errorCause.InnerException) { $errorCause=$errorCause.InnerException }
        if($errorCause -isnot [InvalidOperationException]) { throw }; $rejected=$true
    }
    if(-not $rejected) { throw ('Producer accepted '+$defect) }; $negativeCount++
}
[IO.File]::WriteAllText($Output,(@{cases=$outputCases;producer_rejections=$negativeCount} | ConvertTo-Json -Depth 10),[Text.UTF8Encoding]::new($false))
