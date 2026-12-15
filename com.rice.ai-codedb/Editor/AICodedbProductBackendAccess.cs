using System;
using System.Collections.Generic;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    internal interface IAICodedbProductBackendAccess
    {
        AICodedbProductBackendSnapshot ReadOnEditorThread();
        Task ConfigureOnEditorThreadAsync();
        Task StartOnEditorThreadAsync();
        Task StopOnEditorThreadAsync();
        Task RestartOnEditorThreadAsync();
        Task<Dictionary<string, object>> FindOnEditorThreadAsync(
            string query, int limit, int requestMs, CancellationToken cancellation);
        Task<Dictionary<string, object>> ReadFileOnEditorThreadAsync(
            string path, int startLine, int endLine, int requestMs, CancellationToken cancellation);
        Task<Dictionary<string, object>> TextSearchOnEditorThreadAsync(
            string query, int limit, int requestMs, CancellationToken cancellation);
    }

    internal sealed class AICodedbProductBackendSnapshot
    {
        internal string State { get; }
        internal string FailureCode { get; }
        internal string CleanupFailureCode { get; }
        internal bool IsConfigured { get; }
        internal bool IsRevoked { get; }
        internal bool CanConfigure { get; }
        internal bool CanStart { get; }
        internal bool CanStop { get; }
        internal bool CanRestart { get; }
        internal bool CanFind { get; }
        internal bool CanRead { get { return CanFind; } }
        internal bool CanTextSearch { get { return CanFind; } }
        // Runtime-owned compilation overlay. These values are observations,
        // never permission to bypass installation or original settlement.
        internal string CompilationState { get; }
        internal long LifecycleVersion { get; }
        internal string CompilationFailureCode { get; }

        internal AICodedbProductBackendSnapshot(string state, string failureCode,
            string cleanupFailureCode, bool isConfigured, bool isRevoked,
            bool canConfigure, bool canStart, bool canStop, bool canRestart, bool canFind,
            string compilationState = null, long lifecycleVersion = 0,
            string compilationFailureCode = null)
        {
            State = state; FailureCode = failureCode; CleanupFailureCode = cleanupFailureCode;
            IsConfigured = isConfigured; IsRevoked = isRevoked; CanConfigure = canConfigure;
            CanStart = canStart; CanStop = canStop; CanRestart = canRestart; CanFind = canFind;
            CompilationState = compilationState; LifecycleVersion = lifecycleVersion;
            CompilationFailureCode = compilationFailureCode;
        }
    }

    // The generated product-entry source registers exactly one trusted installer.
    // This registry is an in-process handoff; it never discovers or adopts an old backend.
    internal static class AICodedbProductBackendAccess
    {
        internal static IAICodedbProductBackendAccess Current { get { return ProductAccess.Instance; } }

        internal static void RegisterTrustedInstaller(Func<AICodedbProjectBackendEntry> installer)
        { ProductAccess.RegisterTrustedInstaller(installer); }

        sealed class ProductAccess : IAICodedbProductBackendAccess
        {
            internal static readonly ProductAccess Instance = new ProductAccess();
            static readonly object editorThreadGate = new object();
            static int editorThreadId;
            readonly object gate = new object();
            Func<AICodedbProjectBackendEntry> installer;
            AICodedbProjectBackendEntry entry;
            long operation;

            internal static void RegisterTrustedInstaller(Func<AICodedbProjectBackendEntry> value)
            {
                RequireEditorThread();
                if (value == null) throw Error("RELEASE_FILE_MISMATCH");
                lock (Instance.gate)
                {
                    if (Instance.installer != null && !ReferenceEquals(Instance.installer, value))
                        throw Error("BINDING_CONFLICT");
                    Instance.installer = value;
                }
            }

            public AICodedbProductBackendSnapshot ReadOnEditorThread()
            {
                RequireEditorThread();
                AICodedbProjectBackendEntry current;
                Func<AICodedbProjectBackendEntry> selected;
                lock (gate) { current = entry; selected = installer; }
                var compilation = AICodedbCompilationLifecycle.State;
                var lifecycleVersion = AICodedbCompilationLifecycle.Version;
                var compilationFailure = AICodedbCompilationLifecycle.FailureCode;
                var admitted = !AICodedbCompilationLifecycle.IsBlocked;
                if (current == null)
                {
                    var unavailable = selected == null;
                    return new AICodedbProductBackendSnapshot(
                        unavailable ? "InstallationUnavailable" : "NotConfigured", null, null,
                        false, false, !unavailable && admitted, false, false, false, false,
                        compilation, lifecycleVersion, compilationFailure);
                }
                return new AICodedbProductBackendSnapshot(current.State, current.FailureCode,
                    current.CleanupFailureCode, true, current.IsRevoked, false,
                    current.CanStart && admitted, current.CanStop && admitted, current.CanRestart && admitted, current.CanFind && admitted,
                    compilation, lifecycleVersion, compilationFailure);
            }

            public Task ConfigureOnEditorThreadAsync()
            {
                try
                {
                    RequireEditorThread();
                    AICodedbCompilationLifecycle.RequireAdmission();
                    Func<AICodedbProjectBackendEntry> selected;
                    lock (gate)
                    {
                        if (entry != null) throw Error("BUSY");
                        selected = installer;
                    }
                    if (selected == null) throw Error("INSTALLATION_UNAVAILABLE");
                    var created = selected();
                    if (created == null) throw Error("RELEASE_FILE_MISMATCH");
                    lock (gate)
                    {
                        if (entry != null) throw Error("BUSY");
                        entry = created;
                    }
                    return Task.CompletedTask;
                }
                catch (Exception error) { return Fault(error); }
            }

            public Task StartOnEditorThreadAsync() { return Invoke(() => { RequireEditorThread(); AICodedbCompilationLifecycle.RequireAdmission(); return RequireEntry().StartOnEditorThread(); }); }
            public Task StopOnEditorThreadAsync() { return Invoke(() => { RequireEditorThread(); AICodedbCompilationLifecycle.RequireAdmission(); return RequireEntry().StopOnEditorThread(); }); }
            public Task RestartOnEditorThreadAsync() { return Invoke(() => { RequireEditorThread(); AICodedbCompilationLifecycle.RequireAdmission(); return RequireEntry().RestartOnEditorThread(); }); }

            public Task<Dictionary<string, object>> FindOnEditorThreadAsync(
                string query, int limit, int requestMs, CancellationToken cancellation)
            {
                try
                {
                    RequireEditorThread();
                    var utf8 = new UTF8Encoding(false, true);
                    if (String.IsNullOrEmpty(query) || utf8.GetByteCount(query) > 4096
                        || limit < 1 || limit > 50 || requestMs < 1 || requestMs > 30000)
                        throw Error("HOST_SCHEMA_INVALID");
                    AICodedbCompilationLifecycle.RequireAdmission();
                    var current = RequireEntry();
                    var key = "product.find." + Interlocked.Increment(ref operation).ToString();
                    return current.FindOnEditorThreadAsync(key, query, limit, requestMs, cancellation);
                }
                catch (Exception error) { return Fault<Dictionary<string, object>>(error); }
            }

            public Task<Dictionary<string, object>> ReadFileOnEditorThreadAsync(
                string path, int startLine, int endLine, int requestMs, CancellationToken cancellation)
            {
                try
                {
                    RequireEditorThread();
                    AICodedbEditorBackendOwner.ValidateReadInput("product.read", path, startLine, endLine, requestMs);
                    AICodedbCompilationLifecycle.RequireAdmission();
                    var current = RequireEntry();
                    var key = "product.read." + Interlocked.Increment(ref operation).ToString();
                    return current.ReadFileOnEditorThreadAsync(key, path, startLine, endLine, requestMs, cancellation);
                }
                catch (Exception error) { return Fault<Dictionary<string, object>>(error); }
            }

            public Task<Dictionary<string, object>> TextSearchOnEditorThreadAsync(
                string query, int limit, int requestMs, CancellationToken cancellation)
            {
                try
                {
                    RequireEditorThread();
                    AICodedbEditorBackendOwner.ValidateTextSearchInput("product.text", query, limit, requestMs);
                    AICodedbCompilationLifecycle.RequireAdmission();
                    var current = RequireEntry();
                    var key = "product.text." + Interlocked.Increment(ref operation).ToString();
                    return current.TextSearchOnEditorThreadAsync(key, query, limit, requestMs, cancellation);
                }
                catch (Exception error) { return Fault<Dictionary<string, object>>(error); }
            }

            AICodedbProjectBackendEntry RequireEntry()
            {
                lock (gate)
                {
                    if (entry == null) throw Error("INSTALLATION_UNAVAILABLE");
                    return entry;
                }
            }

            static void RequireEditorThread()
            {
                var context = SynchronizationContext.Current;
                lock (editorThreadGate)
                {
                    if (editorThreadId == 0)
                    {
                        // Unity installs its editor synchronization context on the
                        // main thread. Do not infer editor affinity from first use
                        // on an arbitrary worker thread.
                        if (context == null) throw Error("EDITOR_OFFLINE");
                        editorThreadId = Thread.CurrentThread.ManagedThreadId;
                    }
                    else if (Thread.CurrentThread.ManagedThreadId != editorThreadId)
                        throw Error("EDITOR_OFFLINE");
                }
            }

            static Task Invoke(Func<Task> action)
            {
                try { return action() ?? Task.CompletedTask; }
                catch (Exception error) { return Fault(error); }
            }
            static Task Fault(Exception error)
            { var source = new TaskCompletionSource<bool>(); source.SetException(error); return source.Task; }
            static Task<T> Fault<T>(Exception error)
            { var source = new TaskCompletionSource<T>(); source.SetException(error); return source.Task; }
            static SessionContractException Error(string code)
            { return new SessionContractException(code, "Product backend access: " + code); }
        }
    }
}
