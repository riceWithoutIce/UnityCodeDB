using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace Rice.AI.Codedb.Editor
{
    // Explicit trusted launch operation only. Manager observation never calls it.
    // The caller supplies already-selected installed bytes; this is not a qualifier.
    internal sealed class AICodedbEditorBackendLauncher : IDisposable
    {
        internal sealed class LaunchV2
        {
            readonly Dictionary<string, object> startup, control;
            readonly string fixedRelease,fixedProfile,fixedProject,fixedBinding;
            readonly Action<long> beginRelease;
            readonly Action<int,Task<int>> bindOriginalChild;
            internal readonly IAICodedbOriginalOwnerControl OriginalControl;
            internal readonly string OriginalChannelId;
            internal readonly long OriginalStartedAt, OriginalDeadline;
            internal LaunchV2(long startedAt, long deadline, string mode,
                Dictionary<string, object> previous, string evidenceHash, string channel, string secret,
                string releaseHash,string profileHash,string project,Dictionary<string,object> binding,Action<long> originalBeginRelease,
                IAICodedbOriginalOwnerControl originalControl, Action<int,Task<int>> originalBindChild = null)
            {
                OriginalControl=originalControl??throw new ArgumentNullException(nameof(originalControl));OriginalChannelId=channel;
                beginRelease=originalBeginRelease??throw new ArgumentNullException(nameof(originalBeginRelease));
                bindOriginalChild=originalBindChild;
                fixedRelease=releaseHash;fixedProfile=profileHash;fixedProject=project;fixedBinding=AICodedbSessionClient.Canonical(binding);
                OriginalStartedAt=startedAt;OriginalDeadline=deadline;
                startup=new Dictionary<string,object>{{"mode",mode},{"previous_binding",previous==null?null:Clone(previous)},{"evidence_sha256",evidenceHash}};
                control=new Dictionary<string,object>{{"channel_id",channel},{"pipe_name",@"\\.\pipe\codedb-owner-"+channel},{"secret",secret}};
            }
            internal void BeginReleaseObservation(long originalCutoff){beginRelease(originalCutoff);}
            internal void BindOriginalChild(int originalPid,Task<int> originalExit){bindOriginalChild?.Invoke(originalPid,originalExit);}
            internal Dictionary<string,object> Build(string releaseHash,string profileHash,string project,Dictionary<string,object> binding)
            {
                if(releaseHash!=fixedRelease||profileHash!=fixedProfile||project!=fixedProject||AICodedbSessionClient.Canonical(binding)!=fixedBinding)
                    throw Error("BINDING_CONFLICT");
                return new Dictionary<string,object>{{"schema",Equals(startup["mode"],"RetainedHistory")?"codedb-editor-launch/v3":"codedb-editor-launch/v2"},{"release_sha256",releaseHash},
                    {"profile_id","unity-deterministic-v1"},{"profile_sha256",profileHash},{"project_identity",project},
                    {"binding",Clone(binding)},{"startup",Clone(startup)},
                    {"owner_control",Clone(control)}};
            }
        }

        // Expected bytes come from the trusted installation/launch owner, never
        // from a Manager request or a digest silently taken from the current file.
        internal sealed class SelectedFile
        {
            internal readonly string Path, Sha256;
            internal readonly long Bytes;
            internal SelectedFile(string path, long bytes, string sha256)
            { Path = path; Bytes = bytes; Sha256 = sha256; }
        }
        // Local Editor clock only. Fixed phase names and bounded copies contain
        // no paths, exception messages, credentials or readiness claims. A caller
        // retains this collector even when synchronous construction throws.
        internal sealed class EditorDiagnosticCollector
        {
            private const int MaxRecords = 48, MaxElapsedMs = 300000;
            private static readonly HashSet<string> Phases = new HashSet<string>(new[] {
                "DRIVER_START", "OWNER_BEGIN", "OWNER_IDENTITY", "OWNER_IDENTIFIED", "LAUNCHER_BEGIN",
                "LAUNCHER_IDENTITY", "LAUNCHER_IDENTIFIED", "NODE_FILE_CHECK", "NODE_FILE_CHECKED",
                "ENTRY_FILE_CHECK", "ENTRY_FILE_CHECKED", "MANIFEST_FILE_CHECK", "MANIFEST_FILE_CHECKED",
                "PROFILE_FILE_CHECK", "PROFILE_FILE_CHECKED", "CONFIG_PARSE", "CONFIG_PARSED",
                "PROCESS_START", "PROCESS_STARTED", "HANDLE_TRANSFER", "HANDLES_TRANSFERRED",
                "LAUNCHER_CREATED", "OWNER_ATTACH", "OWNER_CREATED"
            }, StringComparer.Ordinal);
            private readonly object diagnosticGate = new object();
            private readonly long startedAt = Stopwatch.GetTimestamp();
            private readonly List<Dictionary<string, object>> records = new List<Dictionary<string, object>>();
            private string latestPhase, firstFailurePhase;
            private long latestElapsed, firstFailureElapsed;
            private long Elapsed()
            { return Math.Max(0L, Math.Min(MaxElapsedMs, (long)Math.Floor((Stopwatch.GetTimestamp() - startedAt) * 1000.0 / Stopwatch.Frequency))); }
            internal void Mark(string phase)
            {
                if (phase == null || !Phases.Contains(phase)) return;
                lock (diagnosticGate)
                {
                    if (records.Count == MaxRecords) return;
                    latestPhase = phase; latestElapsed = Elapsed();
                    records.Add(new Dictionary<string, object> { { "phase", phase }, { "elapsed_ms", latestElapsed } });
                }
            }
            internal void Fail()
            {
                lock (diagnosticGate)
                {
                    if (firstFailurePhase != null) return;
                    firstFailurePhase = latestPhase; firstFailureElapsed = Elapsed();
                }
            }
            internal Dictionary<string, object> Snapshot()
            {
                lock (diagnosticGate) return new Dictionary<string, object> {
                    { "clock", "editor-launch-stopwatch/v1" },
                    { "records", records.Select(r => (object)new Dictionary<string, object>(r)).ToList() },
                    { "latest_phase", latestPhase }, { "latest_phase_elapsed_ms", latestPhase == null ? (object)null : latestElapsed },
                    { "first_failure_phase", firstFailurePhase },
                    { "first_failure_elapsed_ms", firstFailurePhase == null ? (object)null : firstFailureElapsed },
                    { "record_budget_exhausted", records.Count == MaxRecords }
                };
            }
        }
        internal sealed class Child
        {
            internal readonly Stream Output, Input, Error;
            internal readonly Task<int> Exit;
            internal readonly Action Release;
            internal readonly int OriginalProcessId;
            internal Child(Stream output, Stream input, Stream error, Task<int> exit, Action release, int originalProcessId = 0)
            {
                if (output == null || input == null || error == null || exit == null || release == null
                    || ReferenceEquals(output, input) || ReferenceEquals(output, error) || ReferenceEquals(input, error))
                    throw new ArgumentException("An original child must transfer three distinct streams and its exit owner.");
                Output = output; Input = input; Error = error; Exit = exit; Release = release;
                OriginalProcessId=originalProcessId;
            }
        }

        // An observation of the original stderr stream, never a startup receipt.
        // Only exact allowlisted ASCII records survive the transient line buffer.
        internal sealed class StartupDiagnosticParser
        {
            private const int MaxLineBytes = 128, MaxInputBytes = 8192, MaxRecords = 64, MaxElapsedMs = 300000;
            private const string Prefix = "CDB_STARTUP_V1 ";
            private const string ProviderPrefix = "CDB_PROVIDER_STARTUP_V1 ";
            private static readonly HashSet<string> Phases = new HashSet<string>(new[] {
                "NODE_ENTRY", "LAUNCH_READ", "LAUNCH_VALIDATED", "MANIFEST_READ", "MANIFEST_VALIDATED",
                "PROFILE_READ", "PROFILE_VALIDATED", "BACKEND_PREPARE", "RELEASE_VERIFY", "RELEASE_VERIFIED",
                "SYSTEM_DIGEST", "SYSTEM_VERIFIED", "DIRECTORY_PREPARE", "DIRECTORY_PREPARED",
                "RUNTIME_FILES_WRITE", "RUNTIME_FILES_WRITTEN", "NATIVE_LOAD", "NATIVE_LOADED",
                "SESSION_PREPARE", "SESSION_PREPARED", "DELIVERY_BOUND", "BACKEND_PREPARED", "BACKEND_START",
                "EDITOR_VERIFY", "CHANNEL_OFFER_WRITE", "CHANNEL_OFFER_WRITTEN", "BACKEND_STARTED",
                "BACKEND_LISTEN", "BACKEND_LISTENING", "NATIVE_PREFLIGHT_VERIFIED",
                "EDITOR_RESPONSE_VALIDATED", "EDITOR_VERIFIED", "NATIVE_PREFLIGHT_CONSUMED",
                "PROVIDER_LAUNCH", "PROVIDER_SPAWN_RETURNED", "NATIVE_BOUND", "FAILURE_NATIVE_WAIT",
                "FAILURE_NATIVE_SETTLED", "FAILURE_START_WAIT", "FAILURE_START_SETTLED",
                "FAILURE_RELEASE_WAIT", "FAILURE_RELEASE_SETTLED", "FAILURE_SAMPLING_WAIT",
                "FAILURE_SAMPLING_SETTLED", "FAILURE_AUTHORITY_WAIT", "FAILURE_AUTHORITY_SETTLED",
                "EDITOR_SETTLEMENT_WAIT", "EDITOR_SETTLED",
                "LAUNCHER_PATHS_CHECK", "LAUNCHER_PATHS_CHECKED", "LAUNCHER_FILES_CHECK", "LAUNCHER_FILES_CHECKED",
                "LAUNCHER_PATH_HELPER", "LAUNCHER_PATH_HELPER_DONE",
                "AUTHORITY_FILES_PREPARE", "AUTHORITY_FILES_PREPARED", "PUBLICATION_WORKER_START", "PUBLICATION_WORKER_READY"
            }, StringComparer.Ordinal);
            private static readonly HashSet<string> Failures = new HashSet<string>(new[] {
                "BACKEND_UNAVAILABLE", "STALE_OPERATION", "EDITOR_OFFLINE", "BINDING_CONFLICT",
                "INCOMPATIBLE_SCHEMA", "RESPONSE_TOO_LARGE", "RELEASE_NODE_MISMATCH", "RELEASE_SOURCE_MISMATCH",
                "RELEASE_MANIFEST_MISMATCH", "RELEASE_FILE_MISMATCH", "BACKEND_PATH_REJECTED", "BACKEND_TARGET_EXISTS",
                "BACKEND_CONFIG_INVALID", "BACKEND_OBSERVER_INVALID", "CLOCK_FREQUENCY_UNSAFE", "CAPABILITY_UNAVAILABLE",
                "BACKEND_RUNTIME_CAPACITY", "BACKEND_RUNTIME_INVENTORY_INVALID",
                "DRAIN_TIMEOUT", "NATIVE_PREFLIGHT_UNCONFIRMED", "EDITOR_STARTUP_HANDOFF_REPEATED"
            }, StringComparer.Ordinal);
            private static readonly HashSet<string> ProviderPhases = new HashSet<string>(new[] {
                "spawn", "pipe-open", "descriptor", "host-assemble", "protocol-bootstrap", "first-response"
            }, StringComparer.Ordinal);
            private static readonly HashSet<string> ProviderFailures = new HashSet<string>(new[] {
                "DESCRIPTOR_INVALID", "CLOCK_UNAVAILABLE", "CLOCK_MISMATCH", "LIMITS_INVALID", "HOST_ASSEMBLY_FAILED",
                "STDIN_PIPE_INVALID", "STDOUT_PIPE_INVALID", "WRITER_OPEN_FAILED", "ENGINE_INVALID", "PREPARATION_INVALID",
                "PROTOCOL_SCHEMA", "PROTOCOL_CAPACITY", "PROTOCOL_BUSY", "PROTOCOL_CLOSED", "PROTOCOL_BINDING", "PROTOCOL_CLOCK",
                "PROTOCOL_EXPIRED", "PROTOCOL_PORT", "PROTOCOL_INVALID", "PROTOCOL_WRITE", "CALLBACK_ERROR", "STREAM_ERROR",
                "INPUT_CLOSED", "PROTOCOL_ERROR", "FRAME_TOO_LARGE", "WRITE_ERROR", "BOOTSTRAP_TIMEOUT", "BOOTSTRAP_ABORTED",
                "CHILD_ERROR", "CHILD_EXIT", "TRUNCATED_FRAME", "UNEXPECTED_EOF", "STDERR_TOO_LARGE", "LAUNCH_FAILED", "COMPOSITION_FAILED"
            }, StringComparer.Ordinal);
            private sealed class Record
            {
                internal readonly bool IsFailure;
                internal readonly string Value;
                internal readonly int Elapsed;
                internal readonly string ProviderPhase;
                internal Record(bool failure, string value, int elapsed) { IsFailure = failure; Value = value; Elapsed = elapsed; }
                internal Record(string phase, string code, int elapsed) { ProviderPhase = phase; Value = code; Elapsed = elapsed; }
                internal Dictionary<string, object> ProviderSnapshot()
                { return new Dictionary<string, object> { { "phase", ProviderPhase }, { "code", Value }, { "elapsed_ms", Elapsed } }; }
                internal Dictionary<string, object> Snapshot()
                {
                    return ProviderPhase == null ? new Dictionary<string, object> {
                        { IsFailure ? "failure" : "phase", Value }, { "elapsed_ms", Elapsed }
                    } : new Dictionary<string, object> { { "provider_failure", ProviderSnapshot() }, { "elapsed_ms", Elapsed } };
                }
            }
            private readonly object diagnosticGate = new object();
            private readonly byte[] line = new byte[MaxLineBytes];
            private readonly List<Record> records = new List<Record>();
            private int lineBytes, inputBytes;
            private bool discardLine, complete;
            private Record latestPhase, firstFailure, providerFirstFailure;

            internal void Append(byte[] bytes, int offset, int count)
            {
                if (bytes == null || offset < 0 || count < 0 || offset > bytes.Length - count) return;
                lock (diagnosticGate)
                {
                    if (complete || inputBytes == MaxInputBytes) return;
                    var end = offset + Math.Min(count, MaxInputBytes - inputBytes);
                    for (var at = offset; at < end; at++)
                    {
                        inputBytes++;
                        if (records.Count == MaxRecords) continue;
                        var value = bytes[at];
                        if (value == (byte)'\n')
                        {
                            if (!discardLine) AcceptLine();
                            ClearLine(); discardLine = false;
                        }
                        else if (discardLine) { }
                        // The line budget includes its required LF terminator.
                        else if (value < 32 || value > 126 || lineBytes == MaxLineBytes - 1)
                        { ClearLine(); discardLine = true; }
                        else line[lineBytes++] = value;
                    }
                    if (inputBytes == MaxInputBytes || records.Count == MaxRecords) ClearLine();
                }
            }
            private void AcceptLine()
            {
                var provider = StartsWith(ProviderPrefix);
                if (!provider && !StartsWith(Prefix)) return;
                var prefixBytes = provider ? ProviderPrefix.Length : Prefix.Length;
                var text = Encoding.ASCII.GetString(line, prefixBytes, lineBytes - prefixBytes);
                var fields = text.Split(' ');
                if (fields.Length != 3) return;
                var failure = fields[0] == "failure";
                if (provider)
                {
                    if (providerFirstFailure != null || !ProviderPhases.Contains(fields[0])
                        || !(ProviderFailures.Contains(fields[1]) || Failures.Contains(fields[1]))) return;
                }
                else if ((!failure && fields[0] != "phase") || !(failure ? Failures : Phases).Contains(fields[1])) return;
                if (fields[2].Length == 0) return;
                var elapsed = 0;
                foreach (var digit in fields[2])
                {
                    if (digit < '0' || digit > '9' || elapsed > (MaxElapsedMs - (digit - '0')) / 10) return;
                    elapsed = elapsed * 10 + digit - '0';
                }
                var record = provider ? new Record(fields[0], fields[1], elapsed) : new Record(failure, fields[1], elapsed);
                records.Add(record);
                if (provider) providerFirstFailure = record;
                else if (failure) { if (firstFailure == null) firstFailure = record; }
                else latestPhase = record;
            }
            private bool StartsWith(string prefix)
            { return lineBytes >= prefix.Length && prefix.Select((c, i) => line[i] == (byte)c).All(v => v); }
            private void ClearLine() { Array.Clear(line, 0, line.Length); lineBytes = 0; }
            internal void Complete()
            { lock (diagnosticGate) { complete = true; ClearLine(); discardLine = false; } }
            internal Dictionary<string, object> Snapshot()
            {
                lock (diagnosticGate)
                {
                    // Fresh containers prevent an observer from mutating this parser.
                    return new Dictionary<string, object> {
                        { "records", records.Select(r => (object)r.Snapshot()).ToList() },
                        { "latest_phase", latestPhase == null ? null : latestPhase.Value },
                        { "latest_phase_elapsed_ms", latestPhase == null ? (object)null : latestPhase.Elapsed },
                        { "first_failure", firstFailure == null ? null : firstFailure.Value },
                        { "first_failure_elapsed_ms", firstFailure == null ? (object)null : firstFailure.Elapsed },
                        { "provider_first_failure", providerFirstFailure == null ? null : providerFirstFailure.ProviderSnapshot() },
                        { "parsed_input_bytes", inputBytes }, { "input_budget_exhausted", inputBytes == MaxInputBytes }
                    };
                }
            }
        }

        // Idempotent ownership shared with the existing handoff. It still awaits
        // the ORIGINAL Stream methods; Dispose cannot settle an outstanding IO.
        private sealed class OwnedStream : Stream
        {
            private readonly Stream original;
            private int disposed;
            internal readonly TaskCompletionSource<bool> Closed =
                new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            internal OwnedStream(Stream stream) { original = stream; }
            public override bool CanRead { get { return original.CanRead; } }
            public override bool CanWrite { get { return original.CanWrite; } }
            public override bool CanSeek { get { return false; } }
            public override long Length { get { throw new NotSupportedException(); } }
            public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
            public override Task<int> ReadAsync(byte[] b, int o, int n, CancellationToken c) { return original.ReadAsync(b, o, n, c); }
            public override Task WriteAsync(byte[] b, int o, int n, CancellationToken c) { return original.WriteAsync(b, o, n, c); }
            public override Task FlushAsync(CancellationToken c) { return original.FlushAsync(c); }
            public override int Read(byte[] b, int o, int n) { return original.Read(b, o, n); }
            public override void Write(byte[] b, int o, int n) { original.Write(b, o, n); }
            public override void Flush() { original.Flush(); }
            public override long Seek(long o, SeekOrigin s) { throw new NotSupportedException(); }
            public override void SetLength(long n) { throw new NotSupportedException(); }
            protected override void Dispose(bool disposing)
            {
                if (Interlocked.Exchange(ref disposed, 1) != 0) return;
                // Revocation must not run an original pipe's synchronous close
                // on Unity's update thread. Closed tracks the actual Dispose.
                Task.Run(() => { try { original.Dispose(); } catch { }
                    finally { Closed.TrySetResult(true); } });
            }
        }

        private readonly object gate = new object();
        private readonly int mainThread;
        private readonly long deadline;
        private readonly LaunchV2 parentAttempt;
        private readonly string projectIdentity, bindingJson, schemaDirectory, projectRoot;
        private readonly Dictionary<string, object> binding;
        private readonly OwnedStream input, output, error;
        private readonly CancellationTokenSource cancellation = new CancellationTokenSource();
        private readonly AICodedbEditorStartupHandoff handoff = new AICodedbEditorStartupHandoff();
        private readonly StartupDiagnosticParser nodeStartupDiagnostics = new StartupDiagnosticParser();
        private readonly EditorDiagnosticCollector editorStartupDiagnostics;
        private readonly TaskCompletionSource<AICodedbEditorStartup> tick =
            new TaskCompletionSource<AICodedbEditorStartup>(TaskCreationOptions.RunContinuationsAsynchronously);
        private string pendingSecret, pendingPrincipal, errorTail = "";
        private string startupStage = "Selected";
        private readonly byte[] launchFrame;
        private Dictionary<string, object> delivery;
        internal long OriginalDeadline { get { return deadline; } }
        internal void BeginReleaseObservation(long originalCutoff){parentAttempt.BeginReleaseObservation(originalCutoff);}
        internal IAICodedbOriginalOwnerControl OriginalControl {get{return parentAttempt.OriginalControl;}}
        internal string OriginalControlChannelId {get{return parentAttempt.OriginalChannelId;}}
        internal Dictionary<string, object> Delivery { get { lock (gate) return delivery == null ? null : Clone(delivery); } }
        internal Dictionary<string, object> ViewerDelivery { get { lock (gate) return viewerDelivery == null ? null : Clone(viewerDelivery); } }
        private Dictionary<string, object> viewerDelivery;
        private Dictionary<string, object> mcpDelivery;
        internal Dictionary<string, object> TakeMcpDelivery()
        {
            lock (gate)
            {
                var packet = mcpDelivery;
                mcpDelivery = null;
                return packet;
            }
        }
        internal AICodedbSessionClient.Policy FrontendPolicy { get; private set; }
        internal int HeartbeatMs { get; private set; }
        internal int RequestMs { get; private set; }
        internal int ConnectMs { get; private set; }
        internal int ReleaseMs { get; private set; }
        private bool closed, detached;
        private readonly TaskCompletionSource<bool> channelClosed =
            new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        internal Task Completion { get; private set; }
        internal Task LogSettlement { get; private set; }
        internal Task<int> ProcessExit { get; private set; }
        internal Task OwnershipSettlement { get; private set; }
        internal string ErrorTail { get { lock (gate) return errorTail; } }
        internal Dictionary<string, object> NodeStartupDiagnostics { get { return nodeStartupDiagnostics.Snapshot(); } }
        internal Dictionary<string, object> EditorStartupDiagnostics { get { return editorStartupDiagnostics.Snapshot(); } }
        // Diagnostic-only phase of this one original startup. It never grants
        // readiness or changes the handoff order.
        internal string StartupStage { get { lock (gate) return startupStage; } }
        private void SetStartupStage(string value) { lock (gate) startupStage = value; }

        internal AICodedbEditorBackendLauncher(string nodeExecutable, string entryScript,
            string expectedProjectIdentity, Dictionary<string, object> expectedBinding,
            string schemas, IDictionary<string, string> environment, int originalTimeoutMs,
            Func<ProcessStartInfo, Child> start = null, SelectedFile nodeSelection = null, SelectedFile entrySelection = null,
            SelectedFile manifestSelection = null, SelectedFile profileSelection = null, EditorDiagnosticCollector diagnostics = null, LaunchV2 originalAttempt = null)
        {
            editorStartupDiagnostics = diagnostics ?? new EditorDiagnosticCollector();
            editorStartupDiagnostics.Mark("LAUNCHER_BEGIN");
            try {
            if (originalTimeoutMs <= 0 || originalTimeoutMs > 30000) throw Error("BINDING_CONFLICT");
            // OS ports/claim/control must be explicitly composed by the original
            // parent. There is no production launch/v1 or fake Fresh fallback.
            parentAttempt=originalAttempt??throw Error("CAPABILITY_UNAVAILABLE");
            var originalStartedAt = originalAttempt == null ? Stopwatch.GetTimestamp() : originalAttempt.OriginalStartedAt;
            if(originalStartedAt > Stopwatch.GetTimestamp()) throw Error("BINDING_CONFLICT");
            deadline = originalStartedAt + (long)Math.Ceiling(originalTimeoutMs * (double)Stopwatch.Frequency / 1000);
            if(originalAttempt != null) deadline = Math.Min(deadline, originalAttempt.OriginalDeadline);
            mainThread = Thread.CurrentThread.ManagedThreadId;
            editorStartupDiagnostics.Mark("LAUNCHER_IDENTITY");
            var root = Path.GetDirectoryName(Application.dataPath);
            var location = AICodedbSessionContract.LocateProject(root);
            bindingJson = AICodedbSessionClient.Canonical(expectedBinding);
            binding = AICodedbSessionContract.ParseBytes(Encoding.UTF8.GetBytes(bindingJson), 8188);
            AICodedbSessionContract.GateIdentity(new Dictionary<string, object>
                { { "project_identity", expectedProjectIdentity }, { "binding", binding } }, location,
                Encoding.UTF8.GetBytes(bindingJson), schemas);
            ValidatePath(nodeExecutable); ValidatePath(entryScript);
            if (manifestSelection == null || profileSelection == null) throw Error("RELEASE_FILE_MISMATCH");
            var releaseRoot = Path.GetDirectoryName(Path.GetDirectoryName(entryScript));
            if (!string.Equals(entryScript, Path.Combine(releaseRoot, "Tools~", "codedb-session-editor-main.mjs"), StringComparison.OrdinalIgnoreCase)
                || !string.Equals(nodeExecutable, Path.Combine(releaseRoot, "node", "node.exe"), StringComparison.OrdinalIgnoreCase)
                || !string.Equals(manifestSelection.Path, Path.Combine(releaseRoot, "backend-release.json"), StringComparison.OrdinalIgnoreCase)
                || !string.Equals(profileSelection.Path, Path.Combine(releaseRoot, "Tools~", "codedb-session-runtime-profile.json"), StringComparison.OrdinalIgnoreCase))
                throw Error("RELEASE_FILE_MISMATCH");
            if (!string.Equals(Path.GetFileName(nodeExecutable), "node.exe", StringComparison.OrdinalIgnoreCase)
                || !entryScript.EndsWith(".mjs", StringComparison.OrdinalIgnoreCase) || environment == null)
                throw Error("BINDING_CONFLICT");
            var info = new ProcessStartInfo { FileName = nodeExecutable, Arguments = Quote(entryScript),
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true };
            info.EnvironmentVariables.Clear();
            foreach (var pair in environment)
            {
                if (pair.Key == null || pair.Value == null || pair.Key.IndexOfAny(new[] { '\0', '=' }) >= 0
                    || pair.Value.IndexOf('\0') >= 0 || pair.Key.Equals("NODE_OPTIONS", StringComparison.OrdinalIgnoreCase)
                    || pair.Key.Equals("NODE_PATH", StringComparison.OrdinalIgnoreCase)) throw Error("BINDING_CONFLICT");
                info.EnvironmentVariables.Add(pair.Key, pair.Value);
            }
            if (Stopwatch.GetTimestamp() >= deadline) throw Error("EDITOR_OFFLINE");
            editorStartupDiagnostics.Mark("LAUNCHER_IDENTIFIED");
            projectIdentity = expectedProjectIdentity; schemaDirectory = schemas; projectRoot = root;
            Child child;
            // All four trusted selections are required even for an injected child.
            // Original handles deny write/delete sharing through Process.Start.
            using (var nodeFile = OpenSelected(nodeExecutable, nodeSelection, 256L * 1024 * 1024, "NODE_FILE_CHECK", "NODE_FILE_CHECKED"))
            using (var entryFile = OpenSelected(entryScript, entrySelection, 4L * 1024 * 1024, "ENTRY_FILE_CHECK", "ENTRY_FILE_CHECKED"))
            using (var manifestFile = OpenSelected(manifestSelection.Path, manifestSelection, 262144, "MANIFEST_FILE_CHECK", "MANIFEST_FILE_CHECKED"))
            using (var profileFile = OpenSelected(profileSelection.Path, profileSelection, 4L * 1024 * 1024, "PROFILE_FILE_CHECK", "PROFILE_FILE_CHECKED"))
            {
                editorStartupDiagnostics.Mark("CONFIG_PARSE");
                var profile = ReadDocument(profileFile, 4 * 1024 * 1024);
                var manifest = ReadDocument(manifestFile, 262144);
                CheckSelectedSources(manifest, nodeSelection, entrySelection, profileSelection);
                ConfigureFrontend(profile);
                var startup = Obj(profile["startup"]); Exact(startup, "timeoutMs", "maxLeaseMs");
                var timeout = Int(startup, "timeoutMs", 30000); Int(startup, "maxLeaseMs", 30000);
                deadline = Math.Min(deadline, originalStartedAt + (long)Math.Ceiling(timeout * (double)Stopwatch.Frequency / 1000));
                var launchDocument = parentAttempt.Build(manifestSelection.Sha256,profileSelection.Sha256,projectIdentity,binding);
                launchFrame = Frame(launchDocument);
                editorStartupDiagnostics.Mark("CONFIG_PARSED");
                Check(); editorStartupDiagnostics.Mark("PROCESS_START");
                child = (start ?? StartNative)(info);
                editorStartupDiagnostics.Mark("PROCESS_STARTED");
            }
            // A trusted start implementation transfers all original handles once.
            if (child == null) throw Error("BINDING_CONFLICT");
            editorStartupDiagnostics.Mark("HANDLE_TRANSFER");
            input = new OwnedStream(child.Output); output = new OwnedStream(child.Input); error = new OwnedStream(child.Error);
            ProcessExit = child.Exit;
            editorStartupDiagnostics.Mark("HANDLES_TRANSFERRED");
            EditorApplication.update += Pump; EditorApplication.quitting += Dispose;
            AssemblyReloadEvents.beforeAssemblyReload += Dispose;
            var remaining = (deadline - Stopwatch.GetTimestamp()) * 1000.0 / Stopwatch.Frequency;
            cancellation.CancelAfter(remaining <= 0 ? 0 : (int)Math.Ceiling(remaining));
            // An Async method can block before returning its Task (Mono pipes).
            LogSettlement = Task.Run((Func<Task>)DrainLog);
            Completion = Task.Run(()=>Run(child));
            OwnershipSettlement = ReleaseAfterExit(child);
            editorStartupDiagnostics.Mark("LAUNCHER_CREATED");
            } catch { editorStartupDiagnostics.Fail(); throw; }
        }

        private static Dictionary<string, object> Obj(object value)
        { var d = value as Dictionary<string, object>; if (d == null) throw Error("INCOMPATIBLE_SCHEMA"); return d; }
        private static void Exact(Dictionary<string, object> value, params string[] names)
        { if (value.Count != names.Length || names.Any(n => !value.ContainsKey(n))) throw Error("INCOMPATIBLE_SCHEMA"); }
        private static Dictionary<string, object> Clone(Dictionary<string, object> value)
        { return AICodedbSessionContract.ParseBytes(Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(value)), 8188); }
        private static int Int(Dictionary<string, object> d, string key, int max = int.MaxValue)
        { object n; if (!d.TryGetValue(key, out n) || !(n is long) || (long)n <= 0 || (long)n > max) throw Error("INCOMPATIBLE_SCHEMA"); return (int)(long)n; }
        private static byte[] Frame(Dictionary<string, object> value)
        {
            var b = Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(value));
            if (b.Length == 0 || b.Length > 8188) throw Error("RESPONSE_TOO_LARGE");
            return new[] { (byte)(b.Length >> 24), (byte)(b.Length >> 16), (byte)(b.Length >> 8), (byte)b.Length }.Concat(b).ToArray();
        }
        private static Dictionary<string, object> ReadDocument(FileStream file, int maximum)
        { file.Position = 0; var b = new byte[(int)file.Length]; var at = 0; while (at < b.Length) { var n = file.Read(b, at, b.Length - at); if (n == 0) throw Error("RELEASE_FILE_MISMATCH"); at += n; } return AICodedbSessionContract.ParseBytes(b, maximum); }
        private static void CheckSelectedSources(Dictionary<string, object> manifest, SelectedFile node, SelectedFile entry, SelectedFile profile)
        {
            if (!Equals(manifest["schema"], "codedb-session-backend-release/v2")) throw Error("RELEASE_FILE_MISMATCH");
            var selectedNode = Obj(Obj(manifest["artifacts"])["node"]);
            if (!Equals(selectedNode["path"], "node/node.exe") || !Equals(selectedNode["sha256"], node.Sha256)
                || !(selectedNode["bytes"] is long) || (long)selectedNode["bytes"] != node.Bytes) throw Error("RELEASE_FILE_MISMATCH");
            var rows = manifest["sources"] as List<object>; if (rows == null) throw Error("RELEASE_FILE_MISMATCH");
            foreach (var selected in new[] { entry, profile }) {
                var relative = "Tools~/" + Path.GetFileName(selected.Path);
                var matches = rows.Select(Obj).Where(r => Equals(r["path"], relative)).ToArray();
                if (matches.Length != 1 || !Equals(matches[0]["sha256"], selected.Sha256) || !(matches[0]["bytes"] is long)
                    || (long)matches[0]["bytes"] != selected.Bytes) throw Error("RELEASE_FILE_MISMATCH");
            }
        }
        private void ConfigureFrontend(Dictionary<string, object> profile)
        {
            ReleaseMs=Int(Obj(Obj(Obj(profile["runtime"])["policies"])["work"]),"drainMs",300000);
            Exact(profile, "schema", "id", "startup", "scan", "systemHost", "clock", "roles", "runtime", "frontend");
            if (!Equals(profile["schema"], "codedb-editor-runtime-profile/v1") || !Equals(profile["id"], "unity-deterministic-v1")) throw Error("INCOMPATIBLE_SCHEMA");
            var f = Obj(profile["frontend"]); Exact(f, "policy", "heartbeatMs", "requestMs", "connectMs");
            var p = Obj(f["policy"]); Exact(p, "MaxFrameBytes", "MaxInflight", "MaxPendingSends", "HandshakeMs", "ReceiveFrameMs", "SendMs", "RequestMs");
            FrontendPolicy = new AICodedbSessionClient.Policy { MaxFrameBytes=Int(p,"MaxFrameBytes",524288), MaxInflight=Int(p,"MaxInflight"),
                MaxPendingSends=Int(p,"MaxPendingSends"), HandshakeMs=Int(p,"HandshakeMs"), ReceiveFrameMs=Int(p,"ReceiveFrameMs"), SendMs=Int(p,"SendMs"), RequestMs=Int(p,"RequestMs") };
            FrontendPolicy.Copy(); HeartbeatMs=Int(f,"heartbeatMs"); RequestMs=Int(f,"requestMs"); ConnectMs=Int(f,"connectMs");
        }
        private static SessionContractException Error(string code)
        { return new SessionContractException(code, "Original Editor backend launch rejected."); }
        private static void ValidatePath(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > 4096 || value.IndexOfAny(new[] { '\0', '\r', '\n', '"' }) >= 0
                || !Path.IsPathRooted(value) || !string.Equals(Path.GetFullPath(value), value, StringComparison.OrdinalIgnoreCase))
                throw Error("BINDING_CONFLICT");
        }
        private static string Quote(string value) { return "\"" + value + "\""; } // validated file path, no trailing slash
        private FileStream OpenSelected(string path, SelectedFile selection, long maximum, string beginPhase, string endPhase)
        {
            editorStartupDiagnostics.Mark(beginPhase);
            if (selection == null || !string.Equals(path, selection.Path, StringComparison.OrdinalIgnoreCase)
                || selection.Bytes <= 0 || selection.Bytes > maximum || selection.Sha256 == null
                || !System.Text.RegularExpressions.Regex.IsMatch(selection.Sha256, "\\A[0-9a-f]{64}\\z"))
                throw Error("RELEASE_FILE_MISMATCH");
            for (var current = path; current != null; current = Path.GetDirectoryName(current))
                if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) throw Error("BACKEND_PATH_REJECTED");
            var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            try
            {
                if (file.Length != selection.Bytes) throw Error("RELEASE_FILE_MISMATCH");
                using (var hash = SHA256.Create())
                {
                    var buffer = new byte[65536]; int count;
                    while ((count = file.Read(buffer, 0, buffer.Length)) != 0)
                    {
                        if (Stopwatch.GetTimestamp() >= deadline) throw Error("EDITOR_OFFLINE");
                        hash.TransformBlock(buffer, 0, count, buffer, 0);
                    }
                    hash.TransformFinalBlock(new byte[0], 0, 0);
                    var digest = BitConverter.ToString(hash.Hash).Replace("-", "").ToLowerInvariant();
                    if (digest != selection.Sha256) throw Error("RELEASE_FILE_MISMATCH");
                }
                editorStartupDiagnostics.Mark(endPhase); return file;
            }
            catch { file.Dispose(); throw; }
        }
        private Child StartNative(ProcessStartInfo info)
        {
            var process = new Process { StartInfo = info, EnableRaisingEvents = true };
            var exit = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
            process.Exited += (s, e) => { try { exit.TrySetResult(process.ExitCode); } catch (Exception failure) { exit.TrySetException(failure); } };
            try
            {
                if (!process.Start()) throw Error("EDITOR_OFFLINE");
                SetStartupStage("ProcessStarted");
                return new Child(process.StandardOutput.BaseStream, process.StandardInput.BaseStream,
                    process.StandardError.BaseStream, exit.Task, process.Dispose, process.Id);
            }
            catch { process.Dispose(); throw; }
        }
        private void Check()
        { if (closed || cancellation.IsCancellationRequested || Stopwatch.GetTimestamp() >= deadline) throw Error("EDITOR_OFFLINE"); }
        private async Task<byte[]> ReadExact(int size)
        {
            var bytes = new byte[size]; var offset = 0;
            while (offset < size)
            {
                Task<int> read;
                lock (gate) Check();
                read = input.ReadAsync(bytes, offset, size - offset, cancellation.Token);
                var count = await read.ConfigureAwait(false);
                lock (gate) Check();
                if (count == 0) throw Error("EDITOR_OFFLINE");
                offset += count;
            }
            return bytes;
        }
        private async Task Run(Child originalChild)
        {
            using (cancellation.Token.Register(CloseChannel))
            try
            {
                parentAttempt.BindOriginalChild(originalChild.OriginalProcessId,originalChild.Exit);
                Task write;
                lock (gate) Check();
                write = output.WriteAsync(launchFrame, 0, launchFrame.Length, cancellation.Token);
                await write.ConfigureAwait(false);
                lock (gate) Check();
                write = output.FlushAsync(cancellation.Token);
                await write.ConfigureAwait(false);
                SetStartupStage("LaunchFrameSent");
                lock (gate) Check();
                var header = await ReadExact(4).ConfigureAwait(false);
                var size = ((uint)header[0] << 24) | ((uint)header[1] << 16) | ((uint)header[2] << 8) | header[3];
                if (size == 0 || size > 8188) throw Error("RESPONSE_TOO_LARGE");
                var raw = await ReadExact((int)size).ConfigureAwait(false);
                Dictionary<string, object> offer;
                try { offer = AICodedbEditorRoleDelivery.Read(raw, projectRoot, projectIdentity, binding, FrontendPolicy, schemaDirectory); }
                finally { Array.Clear(raw, 0, raw.Length); }
                var endpoint = Obj(offer["endpoint"]); var capability = Obj(offer["capability"]);
                lock (gate) { Check(); delivery = new Dictionary<string, object> { { "endpoint", Clone(endpoint) }, { "capability", Clone(capability) } };
                    viewerDelivery = new Dictionary<string, object> { { "endpoint", Clone(endpoint) }, { "capability", Clone(Obj(offer["viewer_capability"])) } };
                    if (offer.TryGetValue("mcp_capability", out var mcpCapability))
                        mcpDelivery = new Dictionary<string, object> { { "endpoint", Clone(endpoint) }, { "capability", mcpCapability } };
                    pendingSecret = (string)offer["secret"]; pendingPrincipal = (string)capability["principal_id"]; }
                SetStartupStage("ChannelOfferReceived");
                var startup = await tick.Task.ConfigureAwait(false);
                SetStartupStage("EditorHandoffIssued");
                await startup.Completion.ConfigureAwait(false);
                SetStartupStage("EditorLeaseResponseReceived");
                lock (gate) Check();
            }
            finally
            {
                cancellation.CancelAfter(Timeout.Infinite); CloseChannel();
                await channelClosed.Task.ConfigureAwait(false);
            }
        }
        private void Pump()
        {
            if (Thread.CurrentThread.ManagedThreadId != mainThread) throw Error("EDITOR_OFFLINE");
            lock (gate)
            {
                if (closed) { Detach(); return; }
                try
                {
                    Check(); if (pendingSecret == null) return;
                    var secret = pendingSecret; pendingSecret = null;
                    var remaining = (deadline - Stopwatch.GetTimestamp()) * 1000.0 / Stopwatch.Frequency;
                    if (remaining <= 0) throw Error("EDITOR_OFFLINE");
                    var startup = handoff.Issue(input, output, secret, projectIdentity, binding,
                        schemaDirectory, (int)Math.Floor(remaining), pendingPrincipal);
                    tick.TrySetResult(startup);
                }
                catch (Exception failure) { tick.TrySetException(failure); Dispose(); }
            }
        }
        private async Task DrainLog()
        {
            var bytes = new byte[4096];
            try
            {
                int count;
                while ((count = await error.ReadAsync(bytes, 0, bytes.Length, CancellationToken.None).ConfigureAwait(false)) != 0)
                {
                    // Diagnostic parsing is best effort and never gates the next
                    // original read, startup completion or original IO settlement.
                    try { nodeStartupDiagnostics.Append(bytes, 0, count); } catch { }
                    lock (gate)
                    {
                        errorTail = "[backend stderr omitted]"; // Never retain capability/secret bytes supplied by a child.
                    }
                }
            }
            finally {
                try { nodeStartupDiagnostics.Complete(); } catch { }
                try { error.Dispose(); } catch { } await error.Closed.Task.ConfigureAwait(false);
            }
        }
        private async Task ReleaseAfterExit(Child child)
        {
            await child.Exit.ConfigureAwait(false);
            // An exited original host cannot deliver a fresh startup lease.
            cancellation.Cancel();
            try { await Completion.ConfigureAwait(false); } catch { }
            try { await LogSettlement.ConfigureAwait(false); } catch { }
            child.Release();
        }
        private void CloseChannel()
        {
            lock (gate) {
                if (closed) return;
                closed = true; pendingSecret = null; pendingPrincipal = null; tick.TrySetCanceled();
            }
            // Startup.Dispose now revokes only in-memory eligibility here; its
            // original stream closes remain asynchronous and actually tracked.
            try { handoff.Dispose(); } catch { }
            // Only the in-memory gate closes synchronously. Cancellation callbacks
            // and original closes may block; their actual completion stays owned.
            Task.Run(async () => {
                try { cancellation.Cancel(); } catch { }
                try { input.Dispose(); } catch { } try { output.Dispose(); } catch { }
                await Task.WhenAll(input.Closed.Task, output.Closed.Task).ConfigureAwait(false);
                channelClosed.TrySetResult(true);
            });
        }
        private void Detach()
        {
            if (detached) return; detached = true;
            EditorApplication.update -= Pump; EditorApplication.quitting -= Dispose;
            AssemblyReloadEvents.beforeAssemblyReload -= Dispose;
        }
        public void Dispose()
        {
            lock (gate) mcpDelivery = null;
            CloseChannel(); try { error.Dispose(); } catch { }
            if (Thread.CurrentThread.ManagedThreadId == mainThread) Detach();
        }
    }
}
