#requires -Version 7.0
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../../../..')).Path
$run = Join-Path $repo ('.artifacts/tests/identity-handoff-heartbeat/manager-ui-offline-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($run)
$checks = [Collections.Generic.List[string]]::new()
$receipt = [ordered]@{ schema_version = 1; outcome = 'RUNNING'; started_utc = [DateTime]::UtcNow.ToString('o'); checks = $checks; source_hashes = @{}; unity = 'NOT_RUN'; editmode = 'NOT_RUN'; consumer = 'NOT_RUN' }
function Check([bool]$condition, [string]$name) {
    if (-not $condition) { throw "Check failed: $name" }
    $checks.Add($name)
}
try {
    $helperPath = Join-Path $repo 'com.rice.ai-codedb/Editor/AICodedbManagerTransitionEvidence.cs'
    $managerPath = Join-Path $repo 'com.rice.ai-codedb/Editor/AICodedbManagerWindow.cs'
    $helper = [IO.File]::ReadAllText($helperPath)
    $manager = [IO.File]::ReadAllText($managerPath)
    foreach ($path in @($helperPath, $managerPath, (Join-Path $repo 'com.rice.ai-codedb/Editor/AICodedbLifecycleEvidence.cs'), $PSCommandPath)) {
        $receipt.source_hashes[[IO.Path]::GetRelativePath($repo, $path).Replace('\','/')] = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    $fixture = @'
namespace Rice.AI.Codedb.Editor
{
    public static class TransitionFixture
    {
        public static readonly System.Collections.Generic.List<string> Checks = new System.Collections.Generic.List<string>();
        public static string Latest;
        public static string DiskPath;
        private static void Assert(bool condition, string name) { if (!condition) throw new Exception(name); Checks.Add(name); }
        private static Dictionary<string,string> Fields(string value) { return new Dictionary<string,string> { { "value", value } }; }
        private static void Done(AICodedbManagerTransitionEvidence evidence)
        { Assert(System.Threading.SpinWait.SpinUntil(() => !evidence.IsWriting, 5000), "Worker terminates within fixture bound"); }
        public static void Run(string root)
        {
            var key = AICodedbManagerTransitionEvidence.SemanticKey("Ready", "Ok", false, "None");
            var evidence = new AICodedbManagerTransitionEvidence(root, (p,j) => Latest = j);
            evidence.Capture("one", key, Fields("age1/revision1"));
            evidence.Capture("one", key, Fields("age2/revision2"));
            Done(evidence);
            Assert(evidence.Count == 1 && Latest.Contains("BASELINE") && !Latest.Contains("age2"), "Stable presentation deduplicates changing evidence");
            // Internal applications do not call Capture; only final render inputs enter this stream.
            evidence.Capture("one", "Starting|Warning|False|None", Fields("expired-ready-time-preserved"));
            evidence.Capture("one", key, Fields("new-accepted-observation"));
            evidence.Capture("two", key, Fields("new-window"));
            Done(evidence);
            Assert(evidence.Count == 4 && Latest.Contains("expired-ready-time-preserved") && Latest.Contains("new-accepted-observation"), "Visible transitions retain ordered payloads and new windows establish baseline");
            using (var entered = new System.Threading.ManualResetEventSlim())
            using (var release = new System.Threading.ManualResetEventSlim())
            {
                int calls = 0, active = 0, maximum = 0;
                var concurrent = new AICodedbManagerTransitionEvidence(root, (p,j) => {
                    var current = System.Threading.Interlocked.Increment(ref active);
                    maximum = Math.Max(maximum, current);
                    var call = System.Threading.Interlocked.Increment(ref calls);
                    if (call == 1) { entered.Set(); if (!release.Wait(5000)) throw new Exception("Fixture release timeout"); }
                    Latest = j;
                    System.Threading.Interlocked.Decrement(ref active);
                });
                concurrent.Capture("one", "A", Fields("A"));
                Assert(entered.Wait(5000), "Writer enters controlled fixture");
                try {
                    concurrent.Capture("one", "B", Fields("B"));
                    concurrent.Capture("one", "C", Fields("C"));
                    Assert(concurrent.Count == 3 && calls == 1, "Capture does not wait for blocked writer");
                } finally { release.Set(); }
                Done(concurrent);
                Assert(maximum == 1 && calls == 2 && Latest.Contains("\"value\":\"C\""), "Single writer coalesces pending publication without event loss");
            }
            var capped = new AICodedbManagerTransitionEvidence(root, (p,j) => Latest = j);
            for (int i=0; i<66; i++) capped.Capture("one", i.ToString(), Fields("small"));
            Done(capped);
            Assert(capped.Count == 64 && capped.Disposition == "INCOMPLETE_CAP_REACHED" && Latest.Contains("INCOMPLETE_CAP_REACHED"), "Record cap explicit at 64 with preserved admitted events");
            Assert(Encoding.UTF8.GetByteCount(Latest) <= AICodedbManagerTransitionEvidence.MaximumBytes, "Record-cap output fits byte bound");
            var big = new Dictionary<string,string>();
            for (int i=0; i<40; i++) big.Add("field"+i, new string('"',160));
            var bytes = new AICodedbManagerTransitionEvidence(root, (p,j) => Latest = j);
            for (int i=0; i<66; i++) bytes.Capture("one", i.ToString(), big);
            Done(bytes);
            Assert(bytes.Count < 64 && bytes.Disposition == "INCOMPLETE_CAP_REACHED" && Encoding.UTF8.GetByteCount(Latest) <= 128*1024, "Byte reservation bounds escaping-heavy output before admission");
            int failedCalls=0;
            var failed = new AICodedbManagerTransitionEvidence(root, (p,j) => { System.Threading.Interlocked.Increment(ref failedCalls); throw new IOException("synthetic"); });
            failed.Capture("one", "A", Fields("A")); Done(failed);
            failed.Capture("one", "B", Fields("B"));
            Assert(failedCalls == 1 && failed.Count == 1 && failed.Disposition == "INCOMPLETE_OUTPUT_FAILED", "Output failure stops admission without retry or caller exception");
            var missing = new AICodedbManagerTransitionEvidence(null, (p,j) => { throw new Exception("Unexpected publication"); });
            missing.Capture("one", key, Fields(null));
            Assert(missing.Count == 0 && !missing.IsWriting && missing.Disposition == "INCOMPLETE_MISSING_PROJECT_CONTEXT", "Missing context stays explicit with no IO");
            var disk = new AICodedbManagerTransitionEvidence(root);
            disk.Capture("one", "A", Fields("quote\" newline\n surrogate\ud800")); Done(disk);
            disk.Capture("one", "B", Fields(null)); Done(disk);
            var directory = Path.Combine(root,"Library","CodeDB","Diagnostics");
            var paths = Directory.GetFiles(directory,"*.json");
            Assert(paths.Length == 1 && Directory.GetFiles(directory,"*.tmp").Length == 0, "Atomic initial and replacement publication leave one sidecar");
            DiskPath=paths[0]; Latest=File.ReadAllText(DiskPath);
            Assert(new FileInfo(DiskPath).Length <= 128*1024 && Latest.Contains("\\ud800"), "UTF8 sidecar stays bounded and escapes unpaired surrogate");
        }
    }
}
'@
    function Extract-Boundary([string]$text) {
        $start = $text.IndexOf('    internal sealed class AICodedbManagerStatusBoundary')
        $end = $text.IndexOf('    internal sealed class AICodedbManagerActionSession', $start)
        if ($start -lt 0 -or $end -lt $start) { throw 'Production boundary extraction failed' }
        $body = $text.Substring($start, $end-$start)
        # Capture performs disk IO and is not part of the compared in-memory predicate.
        return [regex]::Replace($body, '(?s)        internal static AICodedbManagerStatusBoundary Capture\(.*?(?=        internal bool CanDisplay\()', '')
    }
    $baseline = (& git -C $repo show HEAD:com.rice.ai-codedb/Editor/AICodedbManagerWindow.cs) -join "`n"
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read frozen HEAD predicate' }
    $receipt.baseline_head = (& git -C $repo rev-parse HEAD)
    $currentBoundary = Extract-Boundary $manager
    $oldBoundary = (Extract-Boundary $baseline).Replace('AICodedbManagerStatusBoundary', 'LegacyManagerStatusBoundary')
    $parity = @'
namespace Rice.AI.Codedb.Editor
{
    internal sealed class AICodedbEditorExecutionContext { internal string Id; }
    internal enum AICodedbProductState { Ready, Starting, NeedsAttention }
    internal static class AICodedbManagerWindow {
        internal static bool IsSameStatusContext(AICodedbEditorExecutionContext a, AICodedbEditorExecutionContext b) { return a.Id == b.Id; }
    }
    internal sealed class AICodedbSupervisorSnapshot {
        internal string RuntimePath, TargetGenerationId, RuntimeContractSha256;
        internal bool IsCoreReady, HasOperationalReadinessObservation;
        internal DateTimeOffset ObservedAtUtc;
    }
    public static class BoundaryParityFixture {
        public static int Run() {
            int count=0;
            var now = DateTimeOffset.Parse("2026-10-24T00:00:00Z", CultureInfo.InvariantCulture);
            foreach (var age in new double[] { -1, 0, 30, 30.001, 31, 120 })
            for (int bits=0; bits<1024; bits++) {
                var context = new AICodedbEditorExecutionContext { Id="current" };
                var candidateContext = new AICodedbEditorExecutionContext { Id=(bits&512)==0 ? "current" : "foreign" };
                string generation=(bits&1)==0 ? "generation" : "";
                string contract=(bits&2)==0 ? "hash" : null;
                string runtime=(bits&4)==0 ? "fixture/runtime" : null;
                var current = new AICodedbManagerStatusBoundary(context,generation,contract,runtime);
                var legacy = new LegacyManagerStatusBoundary(context,generation,contract,runtime);
                var observation = (bits&8)==0 ? new AICodedbSupervisorSnapshot {
                    IsCoreReady=(bits&16)==0, HasOperationalReadinessObservation=(bits&32)==0,
                    TargetGenerationId=(bits&64)==0 ? "generation" : "other",
                    RuntimeContractSha256=(bits&128)==0 ? "hash" : "other",
                    RuntimePath=(bits&256)==0 ? "FIXTURE\\runtime/" : "foreign/runtime",
                    ObservedAtUtc=now.AddSeconds(-age)
                } : null;
                foreach (var state in new[] { AICodedbProductState.Ready,AICodedbProductState.Starting,AICodedbProductState.NeedsAttention })
                foreach (var has in new[] { false,true }) {
                    bool expected=legacy.CanDisplay(candidateContext,state,has,observation,now);
                    if (current.CanDisplay(candidateContext,state,has,observation,now)!=expected
                        || (current.DisplayDisposition(candidateContext,state,has,observation,now)=="ACCEPTED")!=expected)
                        throw new Exception("Predicate parity mismatch: "+bits+"/"+age+"/"+state+"/"+has);
                    count++;
                }
            }
            return count;
        }
    }
}
'@
    $boundaries = "namespace Rice.AI.Codedb.Editor {`n" + $currentBoundary + $oldBoundary + "`n}"
    Add-Type -TypeDefinition ($helper + $fixture + $boundaries + $parity) -Language CSharp -CompilerOptions '/langversion:9'
    $receipt.predicate_parity_cases = [Rice.AI.Codedb.Editor.BoundaryParityFixture]::Run()
    Check ($receipt.predicate_parity_cases -eq 36864) 'Current bool boundary and disposition match frozen HEAD across focused evidence/context/freshness combinations'
    [Rice.AI.Codedb.Editor.TransitionFixture]::Run((Join-Path $run 'synthetic-project'))
    foreach ($name in [Rice.AI.Codedb.Editor.TransitionFixture]::Checks) { $checks.Add($name) }
    $document = [Rice.AI.Codedb.Editor.TransitionFixture]::Latest | ConvertFrom-Json
    Check ($document.records.Count -eq 2 -and $document.records[1].value -eq $null) 'Sidecar JSON parses and preserves explicit null'
    Check ($document.boundary_lossless -eq $false) 'No lossless reload or shutdown claim'
    $captureStart = $helper.IndexOf('internal void Capture(')
    $captureEnd = $helper.IndexOf('private static string Limit', $captureStart)
    $capture = $helper.Substring($captureStart, $captureEnd - $captureStart)
    Check (-not ($capture -match 'File\.|Directory\.|Serialize\(|SessionState|Debug\.|Unity|\.Wait\(')) 'Capture boundary has no IO serialization Unity or blocking wait'
    Check (-not ($helper -match 'using Unity|SessionState|Debug\.|Timer|Thread.Sleep|Process\.')) 'Worker helper has no Unity APIs timers process or retry loop'
    Check ($manager -match 'Event.current.type == EventType.Repaint\)\s*CaptureHeaderRenderInput') 'Capture wired to actual Repaint'
    $start = $manager.IndexOf('private void CaptureHeaderRenderInput(')
    $end = $manager.IndexOf('private string GetHeaderTitle()', $start)
    $render = $manager.Substring($start, $end-$start)
    Check (-not ($render -match 'File\.|Directory\.|SessionState|Debug\.|Serialize|Hash|Process\.')) 'Render-input capture reads memory only'
    Check ($render.Contains('if (_renderedEvidenceKey == key)')) 'Per-frame dedup precedes record construction'
    Check ($manager.IndexOf('_expiredReadyAtUtc = _readyObservationAtUtc;') -lt $manager.IndexOf('null, "READY_EXPIRED"')) 'Pre-expiry timestamp retained before status application'
    Check ($manager.Contains('"previous_render_ready_utc"') -and $manager.Contains('"last_internal_apply"') -and $manager.Contains('"candidate_disposition"')) 'Render applied candidate and expiry contexts remain separate'
    # Parse exact changed production sources without pretending this is Unity compilation.
    foreach ($path in @($managerPath, (Join-Path $repo 'com.rice.ai-codedb/Editor/AICodedbLifecycleEvidence.cs'), (Join-Path $repo 'com.rice.ai-codedb/Tests/Editor/AICodedbManagerUiTests.cs'))) {
        $tree = [Microsoft.CodeAnalysis.CSharp.CSharpSyntaxTree]::ParseText([IO.File]::ReadAllText($path))
        $errors = @($tree.GetDiagnostics() | Where-Object Severity -eq 'Error')
        Check ($errors.Count -eq 0) ('CSharp syntax parse: ' + [IO.Path]::GetFileName($path))
    }
    $receipt.outcome = 'PASS'
} catch {
    $receipt.outcome = 'FAIL'
    $receipt.error = $_.Exception.Message
    throw
} finally {
    $receipt.finished_utc = [DateTime]::UtcNow.ToString('o')
    [IO.File]::WriteAllText((Join-Path $run 'receipt.json'), ($receipt | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
    Write-Output ([IO.Path]::GetRelativePath($repo, (Join-Path $run 'receipt.json')).Replace('\','/'))
}
