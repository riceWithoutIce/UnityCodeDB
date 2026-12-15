using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace Rice.AI.Codedb.Editor
{
    // Explicit product caller only: no automatic registration, discovery,
    // Manager dependency, reconnect, restart or stale-tenure recovery.
    internal sealed class AICodedbEditorBackendOwner : IDisposable
    {
        private static readonly object ownersGate = new object();
        private static readonly Dictionary<string, AICodedbEditorBackendOwner> activeProjects = new Dictionary<string, AICodedbEditorBackendOwner>(StringComparer.Ordinal);
        private readonly object gate = new object();
        private readonly string projectIdentity;
        private readonly TaskCompletionSource<bool> revoked = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource<bool> revocationSettled = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly int mainThread;
        private readonly string projectRoot, schemas;
        private readonly Dictionary<string, object> binding;
        private readonly string selectedReleaseSha256, selectedProfileSha256;
        private readonly CancellationTokenSource lifetime = new CancellationTokenSource();
        private readonly AICodedbEditorBackendLauncher launcher;
        private readonly AICodedbEditorBackendLauncher.EditorDiagnosticCollector editorStartupDiagnostics;
        private readonly AICodedbSessionConnection.Connector connector;
        private readonly List<Task> originalTasks = new List<Task>();
        private readonly HashSet<Task> businessTasks = new HashSet<Task>();
        private readonly CancellationTokenSource businessLifetime = new CancellationTokenSource();
        private AICodedbSessionConnection connection;
        private AICodedbEditorSessionAdapter adapter;
        private AICodedbViewerConnectionFactory viewerFactory;
        private AICodedbProjectSessionFrontend viewerFrontend;
        private int maximumViewerHandles;
        private Task updateTask = Task.CompletedTask, closeTask;
        private Task localBusinessSettlement, originalControlSettlement = Task.CompletedTask;
        private AICodedbParentTransitionHolder parentTransition;
        private IAICodedbParentStopArchivePort parentStopArchive;
        private bool closed, detached, playPending, stopping;
        private long stopCutoff;
        internal long? OriginalStopCutoff { get { lock (gate) return stopping ? (long?)stopCutoff : null; } }
        internal Task Attachment { get; private set; }
        internal Task TenureSettlement { get; private set; }
        // Business/launcher subset used by ReleaseTenure. The proof holder
        // waits actual TenureSettlement, including original control IO.
        internal Task BusinessTenureSettlement { get; private set; }
        internal Task<int> ProcessExit { get { return launcher.ProcessExit; } }
        internal Task OwnershipSettlement { get { return launcher.OwnershipSettlement; } }
        internal string StartupStage { get { return launcher.StartupStage; } }
        internal Dictionary<string, object> NodeStartupDiagnostics { get { return launcher.NodeStartupDiagnostics; } }
        internal Dictionary<string, object> EditorStartupDiagnostics { get { return editorStartupDiagnostics.Snapshot(); } }
        internal Dictionary<string, object> CopySessionDiagnostic()
        {
            AICodedbSessionConnection currentConnection;
            AICodedbEditorSessionAdapter currentAdapter;
            lock (gate)
            {
                currentConnection = connection;
                currentAdapter = adapter;
            }
            return new Dictionary<string, object>
            {
                { "qualification", currentAdapter?.CopyQualificationDiagnostic() },
                { "first_close", currentConnection?.Client.CopyFirstClose() }
            };
        }
        // Diagnostic-only managed observations. These remain separate from the
        // launcher's StartupStage and never grant readiness or admission.
        private string connectionStage = "NotStarted";
        private string attachmentStage = "NotStarted";
        private string cleanupStage = "NotStarted";
        internal string ConnectionStage { get { lock (gate) return connectionStage; } }
        internal string AttachmentStage { get { lock (gate) return attachmentStage; } }
        internal string CleanupStage { get { lock (gate) return cleanupStage; } }
        internal string State { get; private set; } = "Starting";
        internal string FailureCode { get; private set; }
        internal bool IsRevoked { get { lock (gate) return closed; } }

        // A local reference lookup only. This neither discovers an endpoint nor
        // constructs/restarts an owner. The same original admission reservation
        // retains even a revoked owner until its actual tenure has settled.
        internal static AICodedbEditorBackendOwner FindCurrentProjectOwner(string currentProjectRoot)
        {
            var root = Path.GetFullPath(currentProjectRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            lock (ownersGate)
            {
                foreach (var owner in activeProjects.Values)
                    if (String.Equals(root, Path.GetFullPath(owner.projectRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar), StringComparison.OrdinalIgnoreCase))
                        return owner;
                return null;
            }
        }

        internal AICodedbEditorBackendOwner(string nodeExecutable, string entryScript,
            string expectedProjectIdentity, Dictionary<string, object> expectedBinding,
            string schemaDirectory, IDictionary<string, string> environment, int originalTimeoutMs,
            AICodedbEditorBackendLauncher.SelectedFile nodeSelection,
            AICodedbEditorBackendLauncher.SelectedFile entrySelection,
            AICodedbEditorBackendLauncher.SelectedFile manifestSelection,
            AICodedbEditorBackendLauncher.SelectedFile profileSelection,
            Func<ProcessStartInfo, AICodedbEditorBackendLauncher.Child> start = null,
            AICodedbSessionConnection.Connector connect = null,
            AICodedbEditorBackendLauncher.EditorDiagnosticCollector diagnostics = null,
            AICodedbEditorBackendLauncher.LaunchV2 originalAttempt = null,
            Func<string, Dictionary<string, object>, Tuple<IDisposable, Task>> openMcpDelivery = null)
        {
            editorStartupDiagnostics = diagnostics ?? new AICodedbEditorBackendLauncher.EditorDiagnosticCollector();
            editorStartupDiagnostics.Mark("OWNER_BEGIN");
            try {
            mainThread = Thread.CurrentThread.ManagedThreadId;
            editorStartupDiagnostics.Mark("OWNER_IDENTITY");
            projectRoot = Path.GetDirectoryName(Application.dataPath); schemas = schemaDirectory;
            binding = AICodedbSessionContract.ParseBytes(System.Text.Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(expectedBinding)), 8188);
            connector = connect; projectIdentity = expectedProjectIdentity;
            selectedReleaseSha256 = manifestSelection?.Sha256; selectedProfileSha256 = profileSelection?.Sha256;
            editorStartupDiagnostics.Mark("OWNER_IDENTIFIED");
            lock (ownersGate) {
                if (activeProjects.ContainsKey(projectIdentity)) throw new SessionContractException("BUSY", "Original Editor tenure has not exited and settled.");
                activeProjects.Add(projectIdentity, this);
            }
            try {
            launcher = new AICodedbEditorBackendLauncher(nodeExecutable, entryScript, expectedProjectIdentity,
                binding, schemas, environment, originalTimeoutMs, start, nodeSelection, entrySelection, manifestSelection, profileSelection, editorStartupDiagnostics, originalAttempt);
            originalControlSettlement=launcher.OriginalControl.Settlement;
            EditorApplication.update += OnUpdate;
            EditorApplication.playModeStateChanged += OnUnityPlayModeChanged;
            EditorApplication.quitting += Dispose;
            AssemblyReloadEvents.beforeAssemblyReload += Dispose;
            editorStartupDiagnostics.Mark("OWNER_ATTACH");
            Attachment = Attach(openMcpDelivery); localBusinessSettlement = SettleBusinessLocal();
            BusinessTenureSettlement = SettleBusinessTenure(); TenureSettlement = ReleaseTenure();
            editorStartupDiagnostics.Mark("OWNER_CREATED");
            } catch { lock (ownersGate) activeProjects.Remove(projectIdentity); throw; }
            } catch { editorStartupDiagnostics.Fail(); throw; }
        }
        private async Task ReleaseTenure()
        {
            await revoked.Task.ConfigureAwait(false);
            Task control; lock (gate) control = originalControlSettlement;
            await Task.WhenAll(BusinessTenureSettlement, control).ConfigureAwait(false);
            lock (ownersGate) activeProjects.Remove(projectIdentity);
        }
        private async Task SettleBusinessLocal()
        { await revoked.Task.ConfigureAwait(false); await SettleLocalTasksAsync().ConfigureAwait(false); }
        private async Task SettleBusinessTenure()
        { await revoked.Task.ConfigureAwait(false); await Task.WhenAll(launcher.OwnershipSettlement, localBusinessSettlement).ConfigureAwait(false); }

        // Trusted composition seam only. It does not create a pipe, authenticate
        // arbitrary JSON, or connect the real launcher bootstrap. Associate the
        // original decoded control before business revocation, exactly once.
        internal AICodedbParentTransitionHolder CreateParentTransitionHolder(IAICodedbOriginalOwnerControl originalControl,
            string originalChannelId, long originalReleaseDeadline, Func<long> now = null)
        {
            lock (gate)
            {
                Check();
                if (parentTransition != null) throw new SessionContractException("BUSY", "Original transition observer already associated.");
                if (originalControl == null || originalControl.Settlement == null) throw new ArgumentNullException(nameof(originalControl));
                var holder = new AICodedbParentTransitionHolder(projectIdentity, binding, selectedReleaseSha256,
                    selectedProfileSha256, originalChannelId, originalControl, launcher.ProcessExit, localBusinessSettlement,
                    launcher.OwnershipSettlement, TenureSettlement, originalReleaseDeadline, now, parentStopArchive);
                originalControlSettlement = originalControl.Settlement;
                return parentTransition = holder;
            }
        }
        internal void ConfigureParentStopArchive(IAICodedbParentStopArchivePort original)
        {
            if(original==null)throw new ArgumentNullException(nameof(original));
            lock(gate)
            {
                Check();
                if(parentTransition!=null||parentStopArchive!=null)throw new SessionContractException("BUSY","Original Stop archive already configured.");
                parentStopArchive=original;
            }
        }

        private void Check()
        { if (closed || stopping || lifetime.IsCancellationRequested) throw new SessionContractException("CLOSED", "Original Editor owner revoked or stopping."); }
        // Stop closes business admission immediately, but does not cancel the
        // original initial attachment or a qualification already in flight.
        // Their continuations use the same owner gate and the fixed Stop cutoff.
        private void CheckOriginalAttachment()
        {
            if (closed || lifetime.IsCancellationRequested)
                throw new SessionContractException("CLOSED", "Original Editor owner revoked.");
            AICodedbSessionConnection.Remaining(stopping ? Math.Min(launcher.OriginalDeadline, stopCutoff) : launcher.OriginalDeadline);
        }
        private Task<Dictionary<string, object>> AdmitOriginalQualification(string method, Dictionary<string, object> payload,
            CancellationToken cancellation, long originalDeadline)
        {
            lock (gate)
            {
                if (closed || lifetime.IsCancellationRequested)
                    throw new SessionContractException("CLOSED", "Original Editor owner revoked.");
                var cutoff = stopping ? Math.Min(originalDeadline, stopCutoff) : originalDeadline;
                return connection.Client.RequestAsync(method, payload, cancellation,
                    Math.Min(launcher.RequestMs, AICodedbSessionConnection.Remaining(cutoff)));
            }
        }
        // Trusted narrow business port: credentials and the original client never
        // leave this owner. WorkAdmission retains the sole operation-key history.
        internal Task<Dictionary<string, object>> FindAsync(string operationKey, string query,
            int limit, int requestMs, CancellationToken cancellation)
        {
            if (Thread.CurrentThread.ManagedThreadId != mainThread)
                throw new SessionContractException("EDITOR_OFFLINE", "Original Editor thread required.");
            var utf8 = new System.Text.UTF8Encoding(false, true);
            if (operationKey == null || !System.Text.RegularExpressions.Regex.IsMatch(operationKey,
                    "\\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\\z")
                || String.IsNullOrEmpty(query) || utf8.GetByteCount(query) > 4096
                || limit < 1 || limit > 50 || requestMs < 1 || requestMs > 30000)
                throw new SessionContractException("HOST_SCHEMA_INVALID", "Bounded query.find inputs required.");
            lock (gate)
            {
                CheckBusiness(cancellation, long.MaxValue);
                var task = FindOriginal(operationKey, query, limit,
                    AICodedbSessionConnection.Deadline(requestMs), cancellation);
                businessTasks.Add(task);
                task.ContinueWith(done => {
                    // A caller rejection is not a failed local IO settlement.
                    var observed = done.Exception;
                    lock (gate) businessTasks.Remove(done);
                }, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
                return task;
            }
        }

        internal Task<Dictionary<string, object>> ReadFileAsync(string operationKey, string path,
            int startLine, int endLine, int requestMs, CancellationToken cancellation)
        {
            if (Thread.CurrentThread.ManagedThreadId != mainThread)
                throw new SessionContractException("EDITOR_OFFLINE", "Original Editor thread required.");
            ValidateReadInput(operationKey, path, startLine, endLine, requestMs);
            lock (gate)
            {
                CheckBusiness(cancellation, long.MaxValue);
                var task = ReadOriginal(operationKey, path, startLine, endLine,
                    AICodedbSessionConnection.Deadline(requestMs), cancellation);
                businessTasks.Add(task);
                task.ContinueWith(done => { _ = done.Exception; lock (gate) businessTasks.Remove(done); },
                    CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
                return task;
            }
        }

        internal Task<Dictionary<string, object>> TextSearchAsync(string operationKey, string query,
            int limit, int requestMs, CancellationToken cancellation)
        {
            if (Thread.CurrentThread.ManagedThreadId != mainThread)
                throw new SessionContractException("EDITOR_OFFLINE", "Original Editor thread required.");
            ValidateTextSearchInput(operationKey, query, limit, requestMs);
            lock (gate)
            {
                CheckBusiness(cancellation, long.MaxValue);
                var task = TextSearchOriginal(operationKey, query, limit,
                    AICodedbSessionConnection.Deadline(requestMs), cancellation);
                businessTasks.Add(task);
                task.ContinueWith(done => { _ = done.Exception; lock (gate) businessTasks.Remove(done); },
                    CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
                return task;
            }
        }
        private void CheckBusiness(CancellationToken cancellation, long deadline)
        {
            Check(); cancellation.ThrowIfCancellationRequested();
            if (State != "Attached" || adapter == null || adapter.State != "Qualified" || connection == null)
                throw new SessionContractException("EDITOR_OFFLINE", "Original qualified Editor attachment required.");
            if (deadline != long.MaxValue) AICodedbSessionConnection.Remaining(deadline);
        }
        private Task<Dictionary<string, object>> AdmitFind(string method, Dictionary<string, object> payload,
            CancellationToken cancellation, long deadline)
        {
            lock (gate)
            {
                CheckBusiness(cancellation, deadline);
                var remaining = Math.Min(launcher.FrontendPolicy.RequestMs, AICodedbSessionConnection.Remaining(deadline));
                // wait_ms is bounded by the same original cutoff, not renewed
                // after a snapshot or submit continuation.
                if (method == "work.wait") payload["wait_ms"] = (long)remaining;
                if (method == "work.submit") payload["request_ms"] = (long)AICodedbSessionConnection.Remaining(deadline);
                return connection.Client.RequestAsync(method, payload, cancellation, remaining);
            }
        }
        private async Task<Dictionary<string, object>> FindOriginal(string operationKey, string query,
            int limit, long deadline, CancellationToken cancellation)
        {
            using (var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellation, businessLifetime.Token))
            {
                var token = linked.Token;
                var snapshot = AICodedbSessionConnection.Payload(await AdmitFind("snapshot.read",
                    AICodedbSessionConnection.Data(), token, deadline).ConfigureAwait(false));
                var payload = AICodedbSessionClient.Canonical(AICodedbSessionConnection.Data("query", query,
                    "path_glob", null, "limit", (long)limit, "language", null, "regex", false));
                var submit = AICodedbSessionConnection.Payload(await AdmitFind("work.submit",
                    AICodedbSessionConnection.Data("operation_key", operationKey, "kind", "query", "route", "query.find",
                        "scope", "project", "payload_json", payload, "payload_sha256",
                        AICodedbSessionContract.HashBytes(System.Text.Encoding.UTF8.GetBytes(payload)),
                        "expected_snapshot_revision", snapshot["snapshot_revision"], "request_ms", 1L), token, deadline).ConfigureAwait(false));
                var result = AICodedbSessionConnection.Payload(await AdmitFind("work.wait",
                    AICodedbSessionConnection.Data("membership_id", submit["membership_id"], "wait_ms", 1L), token, deadline).ConfigureAwait(false));
                if (!Equals(result["operation_id"], submit["operation_id"]) || !Equals(result["membership_id"], submit["membership_id"]))
                    throw new SessionContractException("BINDING_CONFLICT", "Original find result association differs.");
                if (!result.ContainsKey("result_json"))
                    throw new SessionContractException((string)result["reason"], "Original find did not complete successfully.");
                var document = AICodedbSessionContract.ParseBytes(System.Text.Encoding.UTF8.GetBytes((string)result["result_json"]), 65536);
                ValidateFindResult(document);
                lock (gate) { CheckBusiness(token, deadline); return document; }
            }
        }

        private async Task<Dictionary<string, object>> ReadOriginal(string operationKey, string path,
            int startLine, int endLine, long deadline, CancellationToken cancellation)
        {
            using (var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellation, businessLifetime.Token))
            {
                var token = linked.Token;
                var snapshot = AICodedbSessionConnection.Payload(await AdmitFind("snapshot.read",
                    AICodedbSessionConnection.Data(), token, deadline).ConfigureAwait(false));
                var payload = AICodedbSessionClient.Canonical(AICodedbSessionConnection.Data(
                    "path", path, "start_line", (long)startLine, "end_line", (long)endLine, "language", null));
                var submit = AICodedbSessionConnection.Payload(await AdmitFind("work.submit",
                    AICodedbSessionConnection.Data("operation_key", operationKey, "kind", "query", "route", "query.read",
                        "scope", "project", "payload_json", payload, "payload_sha256",
                        AICodedbSessionContract.HashBytes(System.Text.Encoding.UTF8.GetBytes(payload)),
                        "expected_snapshot_revision", snapshot["snapshot_revision"], "request_ms", 1L), token, deadline).ConfigureAwait(false));
                var result = AICodedbSessionConnection.Payload(await AdmitFind("work.wait",
                    AICodedbSessionConnection.Data("membership_id", submit["membership_id"], "wait_ms", 1L), token, deadline).ConfigureAwait(false));
                if (!Equals(result["operation_id"], submit["operation_id"]) || !Equals(result["membership_id"], submit["membership_id"]))
                    throw new SessionContractException("BINDING_CONFLICT", "Original read result association differs.");
                if (!result.ContainsKey("result_json"))
                    throw new SessionContractException((string)result["reason"], "Original read did not complete successfully.");
                var document = AICodedbSessionContract.ParseBytes(System.Text.Encoding.UTF8.GetBytes((string)result["result_json"]), 65536);
                ValidateReadResult(document);
                lock (gate) { CheckBusiness(token, deadline); return document; }
            }
        }

        private async Task<Dictionary<string, object>> TextSearchOriginal(string operationKey, string query,
            int limit, long deadline, CancellationToken cancellation)
        {
            using (var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellation, businessLifetime.Token))
            {
                var token = linked.Token;
                var snapshot = AICodedbSessionConnection.Payload(await AdmitFind("snapshot.read", AICodedbSessionConnection.Data(), token, deadline).ConfigureAwait(false));
                var payload = AICodedbSessionClient.Canonical(AICodedbSessionConnection.Data("query", query,
                    "path_glob", null, "limit", (long)limit, "language", null, "regex", false));
                var submit = AICodedbSessionConnection.Payload(await AdmitFind("work.submit", AICodedbSessionConnection.Data(
                    "operation_key", operationKey, "kind", "query", "route", "query.text_search", "scope", "project",
                    "payload_json", payload, "payload_sha256", AICodedbSessionContract.HashBytes(System.Text.Encoding.UTF8.GetBytes(payload)),
                    "expected_snapshot_revision", snapshot["snapshot_revision"], "request_ms", 1L), token, deadline).ConfigureAwait(false));
                var result = AICodedbSessionConnection.Payload(await AdmitFind("work.wait", AICodedbSessionConnection.Data(
                    "membership_id", submit["membership_id"], "wait_ms", 1L), token, deadline).ConfigureAwait(false));
                if (!Equals(result["operation_id"], submit["operation_id"]) || !Equals(result["membership_id"], submit["membership_id"]))
                    throw new SessionContractException("BINDING_CONFLICT", "Original text-search result association differs.");
                if (!result.ContainsKey("result_json")) throw new SessionContractException((string)result["reason"], "Original text search did not complete successfully.");
                var document = AICodedbSessionContract.ParseBytes(System.Text.Encoding.UTF8.GetBytes((string)result["result_json"]), 65536);
                ValidateTextSearchResult(document);
                lock (gate) { CheckBusiness(token, deadline); return document; }
            }
        }

        internal static void ValidateTextSearchInput(string operationKey, string query, int limit, int requestMs)
        {
            var utf8 = new System.Text.UTF8Encoding(false, true); int bytes;
            try { bytes = query == null ? 0 : utf8.GetByteCount(query); }
            catch (System.Text.EncoderFallbackException) { throw new SessionContractException("HOST_SCHEMA_INVALID", "UTF-8 text-search query required."); }
            if (operationKey == null || !System.Text.RegularExpressions.Regex.IsMatch(operationKey, "\\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\\z")
                || String.IsNullOrWhiteSpace(query) || bytes > 4096 || limit < 1 || limit > 50 || requestMs < 1 || requestMs > 30000)
                throw new SessionContractException("HOST_SCHEMA_INVALID", "Bounded literal text-search inputs required.");
            foreach (var ch in query) if (Char.IsControl(ch)) throw new SessionContractException("HOST_SCHEMA_INVALID", "Control text-search query rejected.");
        }

        private static void ValidateTextSearchResult(Dictionary<string, object> result)
        {
            if (result.Count != 4 || !result.ContainsKey("route") || !result.ContainsKey("text") || !result.ContainsKey("completeness") || !result.ContainsKey("source_refs")
                || !Equals(result["route"], "query.text_search") || !(result["text"] is string)
                || new System.Text.UTF8Encoding(false, true).GetByteCount((string)result["text"]) > 49152
                || !(Equals(result["completeness"], "Complete") || Equals(result["completeness"], "Incomplete") || Equals(result["completeness"], "Unknown")))
                throw new SessionContractException("HOST_SCHEMA_INVALID", "Typed query.text_search result required.");
            var refs = result["source_refs"] as List<object>;
            if (refs == null || refs.Count > 50) throw new SessionContractException("HOST_SCHEMA_INVALID", "Bounded source references required.");
            foreach (var item in refs)
            {
                var reference = item as Dictionary<string, object>;
                if (reference == null || reference.Count != 3 || !reference.ContainsKey("relative_path") || !reference.ContainsKey("revision") || !reference.ContainsKey("sha256")
                    || !(reference["relative_path"] is string) || ((string)reference["relative_path"]).Length > 4096
                    || !System.Text.RegularExpressions.Regex.IsMatch((string)reference["relative_path"], "\\A[^/\\\\]+(?:/[^/\\\\]+)*\\z")
                    || !(reference["revision"] is long) || (long)reference["revision"] < 1 || (long)reference["revision"] > 9007199254740991L
                    || !(reference["sha256"] is string) || !System.Text.RegularExpressions.Regex.IsMatch((string)reference["sha256"], "\\A[0-9a-f]{64}\\z"))
                    throw new SessionContractException("HOST_SCHEMA_INVALID", "Typed source reference required.");
            }
        }

        internal static void ValidateReadInput(string operationKey, string path, int startLine, int endLine, int requestMs)
        {
            var utf8 = new System.Text.UTF8Encoding(false, true);
            int pathBytes;
            try { pathBytes = path == null ? 0 : utf8.GetByteCount(path); }
            catch (System.Text.EncoderFallbackException)
            { throw new SessionContractException("HOST_SCHEMA_INVALID", "UTF-8 query.read path required."); }
            if (operationKey == null || !System.Text.RegularExpressions.Regex.IsMatch(operationKey, "\\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\\z")
                || String.IsNullOrEmpty(path) || pathBytes > 4096 || path.IndexOf('\\') >= 0
                || path.StartsWith("/", StringComparison.Ordinal) || path.EndsWith("/", StringComparison.Ordinal)
                || startLine < 1 || endLine < startLine || endLine - startLine >= 200 || requestMs < 1 || requestMs > 30000)
                throw new SessionContractException("HOST_SCHEMA_INVALID", "Bounded query.read inputs required.");
            foreach (var segment in path.Split('/'))
            {
                if (String.IsNullOrEmpty(segment) || segment == "." || segment == ".."
                    || segment.EndsWith(".", StringComparison.Ordinal) || segment.EndsWith(" ", StringComparison.Ordinal)
                    || segment.IndexOfAny(new[] { ':', '*', '?', '"', '<', '>', '|', '\0' }) >= 0
                    || IsDeviceName(segment)) throw new SessionContractException("HOST_SCHEMA_INVALID", "Bounded query.read inputs required.");
                foreach (var character in segment) if (Char.IsControl(character))
                    throw new SessionContractException("HOST_SCHEMA_INVALID", "Bounded query.read inputs required.");
            }
        }

        private static bool IsDeviceName(string value)
        {
            var stem = value.Split('.')[0];
            if (stem.Equals("CON", StringComparison.OrdinalIgnoreCase) || stem.Equals("PRN", StringComparison.OrdinalIgnoreCase)
                || stem.Equals("AUX", StringComparison.OrdinalIgnoreCase) || stem.Equals("NUL", StringComparison.OrdinalIgnoreCase)) return true;
            return stem.Length == 4 && (stem.StartsWith("COM", StringComparison.OrdinalIgnoreCase) || stem.StartsWith("LPT", StringComparison.OrdinalIgnoreCase))
                && (stem[3] >= '1' && stem[3] <= '9' || stem[3] == '\u00b9' || stem[3] == '\u00b2' || stem[3] == '\u00b3');
        }

        private static void ValidateReadResult(Dictionary<string, object> result)
        {
            if (result.Count != 4 || !result.ContainsKey("route") || !result.ContainsKey("text")
                || !result.ContainsKey("completeness") || !result.ContainsKey("source_refs")
                || !Equals(result["route"], "query.read") || !(result["text"] is string)
                || new System.Text.UTF8Encoding(false, true).GetByteCount((string)result["text"]) > 49152
                || !(Equals(result["completeness"], "Complete") || Equals(result["completeness"], "Incomplete") || Equals(result["completeness"], "Unknown")))
                throw new SessionContractException("HOST_SCHEMA_INVALID", "Typed query.read result required.");
            var refs = result["source_refs"] as List<object>;
            if (refs == null || refs.Count > 50) throw new SessionContractException("HOST_SCHEMA_INVALID", "Bounded source references required.");
            foreach (var item in refs)
            {
                var reference = item as Dictionary<string, object>;
                if (reference == null || reference.Count != 3 || !reference.ContainsKey("relative_path")
                    || !reference.ContainsKey("revision") || !reference.ContainsKey("sha256")
                    || !(reference["relative_path"] is string) || ((string)reference["relative_path"]).Length > 4096
                    || !System.Text.RegularExpressions.Regex.IsMatch((string)reference["relative_path"], "\\A[^/\\\\]+(?:/[^/\\\\]+)*\\z")
                    || !(reference["revision"] is long) || (long)reference["revision"] < 1 || (long)reference["revision"] > 9007199254740991L
                    || !(reference["sha256"] is string) || !System.Text.RegularExpressions.Regex.IsMatch((string)reference["sha256"], "\\A[0-9a-f]{64}\\z"))
                    throw new SessionContractException("HOST_SCHEMA_INVALID", "Typed source reference required.");
            }
        }
        private static void ValidateFindResult(Dictionary<string, object> result)
        {
            if (result.Count != 4 || !result.ContainsKey("route") || !result.ContainsKey("text")
                || !result.ContainsKey("completeness") || !result.ContainsKey("source_refs")
                || !Equals(result["route"], "query.find") || !(result["text"] is string)
                || new System.Text.UTF8Encoding(false, true).GetByteCount((string)result["text"]) > 49152
                || !(Equals(result["completeness"], "Complete") || Equals(result["completeness"], "Incomplete") || Equals(result["completeness"], "Unknown")))
                throw new SessionContractException("HOST_SCHEMA_INVALID", "Typed query.find result required.");
            var refs = result["source_refs"] as List<object>;
            if (refs == null || refs.Count > 50) throw new SessionContractException("HOST_SCHEMA_INVALID", "Bounded source references required.");
            foreach (var item in refs)
            {
                var reference = item as Dictionary<string, object>;
                if (reference == null || reference.Count != 3 || !reference.ContainsKey("relative_path")
                    || !reference.ContainsKey("revision") || !reference.ContainsKey("sha256")
                    || !(reference["relative_path"] is string) || ((string)reference["relative_path"]).Length > 4096
                    || !System.Text.RegularExpressions.Regex.IsMatch((string)reference["relative_path"], "\\A[^/\\\\]+(?:/[^/\\\\]+)*\\z")
                    || !(reference["revision"] is long) || (long)reference["revision"] < 1 || (long)reference["revision"] > 9007199254740991L
                    || !(reference["sha256"] is string) || !System.Text.RegularExpressions.Regex.IsMatch((string)reference["sha256"], "\\A[0-9a-f]{64}\\z"))
                    throw new SessionContractException("HOST_SCHEMA_INVALID", "Typed source reference required.");
            }
        }
        // All Managers on this original owner share one bounded Viewer registry.
        // Creating/closing a Manager never constructs another backend owner.
        internal AICodedbManagerSessionSeam CreateManagerSession(int maxViewerHandles)
        {
            lock (gate)
            {
                Check();
                if (State != "Attached") throw new SessionContractException("EDITOR_OFFLINE", "Original Editor attachment required.");
                if (maxViewerHandles < 1 || maxViewerHandles > 64) throw new ArgumentOutOfRangeException(nameof(maxViewerHandles));
                if (viewerFrontend == null)
                {
                    var delivery = launcher.ViewerDelivery;
                    if (delivery == null) throw new SessionContractException("BINDING_CONFLICT", "Original Viewer delivery required.");
                    var identity = new AICodedbFrontendIdentity(projectIdentity, (string)binding["instance_id"], (string)binding["generation_id"]);
                    viewerFactory = new AICodedbViewerConnectionFactory(identity, projectRoot,
                        AICodedbSessionConnection.Object(delivery["endpoint"]), AICodedbSessionConnection.Object(delivery["capability"]),
                        binding, launcher.FrontendPolicy, schemas, launcher.ConnectMs, launcher.RequestMs, lifetime.Token, connector);
                    maximumViewerHandles = maxViewerHandles;
                    viewerFrontend = new AICodedbProjectSessionFrontend(new ViewerPort(identity, viewerFactory), maxViewerHandles);
                }
                else if (maximumViewerHandles != maxViewerHandles)
                    throw new SessionContractException("OPERATION_CONFLICT", "Original Viewer registry capacity is fixed.");
                return new AICodedbManagerSessionSeam(viewerFrontend);
            }
        }
        private sealed class ViewerPort : IAICodedbExistingProjectSessionPort
        {
            readonly AICodedbViewerConnectionFactory factory;
            public AICodedbFrontendIdentity Identity { get; private set; }
            internal ViewerPort(AICodedbFrontendIdentity identity, AICodedbViewerConnectionFactory original)
            { Identity = identity; factory = original; }
            public async Task<IAICodedbExistingFrontendLease> AttachAsync(string role, CancellationToken cancellation)
            {
                if (role != "Viewer") throw new SessionContractException("ROLE_FORBIDDEN", "Manager port is observation-only.");
                return await factory.CreateAsync(cancellation).ConfigureAwait(false);
            }
            public Task OnEditorUpdateAsync(IAICodedbExistingFrontendLease editor, CancellationToken cancellation)
            { throw new SessionContractException("ROLE_FORBIDDEN", "Manager cannot qualify Editor activity."); }
            public Task OnPlayModeChangedAsync(IAICodedbExistingFrontendLease editor, string phase, CancellationToken cancellation)
            { throw new SessionContractException("ROLE_FORBIDDEN", "Manager cannot qualify Editor activity."); }
        }
        private void Retain(Task task) { lock (gate) originalTasks.Add(task); }
        private Tuple<IDisposable, Task> mcpDelivery;
        private async Task Attach(Func<string, Dictionary<string, object>, Tuple<IDisposable, Task>> openMcpDelivery)
        {
            try
            {
                await launcher.Completion.ConfigureAwait(false);
                lock (gate) CheckOriginalAttachment();
                var delivery = launcher.Delivery;
                if (delivery == null) throw new SessionContractException("BINDING_CONFLICT", "Original private delivery required.");
                using (var startup = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token))
                {
                    startup.CancelAfter(AICodedbSessionConnection.Remaining(launcher.OriginalDeadline));
                    lock (gate) connectionStage = "SessionConnectStarted";
                    var connecting = AICodedbSessionConnection.OpenAsync(projectRoot,
                        AICodedbSessionConnection.Object(delivery["endpoint"]), AICodedbSessionConnection.Object(delivery["capability"]),
                        binding, "Editor", launcher.FrontendPolicy, schemas,
                        Math.Min(launcher.ConnectMs, AICodedbSessionConnection.Remaining(launcher.OriginalDeadline)), startup.Token, connector, Retain);
                    var connected = await connecting.ConfigureAwait(false);
                    lock (gate) connectionStage = "SessionConnectCompleted";
                    lock (gate)
                    {
                        if (!closed) {
                            connection = connected;
                            adapter = new AICodedbEditorSessionAdapter(connected, launcher.HeartbeatMs, launcher.RequestMs, AdmitOriginalQualification);
                        }
                    }
                    if (connection != connected) { connected.Dispose(); throw new SessionContractException("CLOSED", "Original Editor owner revoked."); }
                    // Admit the first Editor qualification while the owner gate
                    // is held. Dispose cannot revoke between assignment above
                    // and the adapter's synchronous request admission.
                    Task attach;
                    lock (gate) {
                        CheckOriginalAttachment(); attachmentStage = "EditorAttachStarted";
                        attach = adapter.AttachWithinAsync(launcher.OriginalDeadline, startup.Token);
                    }
                    await attach.ConfigureAwait(false);
                    lock (gate) attachmentStage = "EditorAttachCompleted";
                    AICodedbSessionConnection.Remaining(launcher.OriginalDeadline);
                    lock (gate)
                    {
                        CheckOriginalAttachment();
                        if (stopping) return;
                        var packet = launcher.TakeMcpDelivery();
                        if (packet != null && openMcpDelivery != null)
                            mcpDelivery = openMcpDelivery(projectIdentity, packet);
                        State = "Attached";
                    }
                }
            }
            catch (Exception e) { Revoke(e); throw; }
        }

        private void OnUpdate()
        {
            if (Thread.CurrentThread.ManagedThreadId != mainThread) throw new InvalidOperationException("Editor main thread required.");
            lock (gate)
            {
                if (closed) { DetachEvents(); return; }
                if (stopping) return;
                if (adapter == null || State != "Attached" || !updateTask.IsCompleted) return;
                if (updateTask.IsFaulted || updateTask.IsCanceled) { Revoke(updateTask.Exception); return; }
                try
                {
                    var next = playPending ? adapter.OnPlayModeChangedAsync(lifetime.Token) : adapter.OnEditorUpdateAsync(lifetime.Token);
                    playPending = false; updateTask = ObserveUpdate(next);
                }
                catch (Exception e) { Revoke(e); }
            }
        }
        private async Task ObserveUpdate(Task original)
        { try { await original.ConfigureAwait(false); } catch (Exception e) { Revoke(e); throw; } }
        // Explicit existing Editor lifecycle caller invokes this. Only a flag is
        // coalesced; the next actual Unity update issues at most one request.
        internal void OnPlayModeChanged()
        {
            if (Thread.CurrentThread.ManagedThreadId != mainThread) throw new InvalidOperationException("Editor main thread required.");
            lock (gate) { Check(); playPending = true; }
        }
        private void OnUnityPlayModeChanged(PlayModeStateChange phase)
        {
            if (Thread.CurrentThread.ManagedThreadId != mainThread) throw new InvalidOperationException("Editor main thread required.");
            if (phase != PlayModeStateChange.ExitingEditMode && phase != PlayModeStateChange.EnteredPlayMode
                && phase != PlayModeStateChange.ExitingPlayMode && phase != PlayModeStateChange.EnteredEditMode) return;
            // Revocation may precede main-thread event unregistration. Never
            // requalify a closed domain or throw from that stale callback.
            lock (gate) { if (!closed && !stopping) playPending = true; }
        }
        private void Revoke(Exception e)
        {
            lock (gate)
            {
                if (!closed) { FailureCode = (e as SessionContractException)?.Code ?? "BACKEND_UNAVAILABLE"; State = "Unavailable"; }
            }
            Dispose();
        }
        internal Task CloseAsync(long? originalStopCutoff = null)
        {
            lock (gate) {
                if (closeTask == null) {
                    // One original local Stop budget, created before retirement.
                    // It is unrelated to the now-expired startup cutoff.
                    var now=Stopwatch.GetTimestamp();
                    var maximum=now+(long)Math.Ceiling(launcher.ReleaseMs*(double)Stopwatch.Frequency/1000);
                    var cutoff=originalStopCutoff.HasValue?Math.Min(originalStopCutoff.Value,maximum):maximum;
                    if(cutoff<=now||cutoff>maximum)throw new SessionContractException("DEADLINE_EXCEEDED","Original Stop cutoff exceeds fixed release budget.");
                    if(parentTransition==null)CreateParentTransitionHolder(launcher.OriginalControl,launcher.OriginalControlChannelId,cutoff);
                    launcher.BeginReleaseObservation(cutoff);
                    stopCutoff = cutoff; stopping = true; State = "Stopping";
                    mcpDelivery?.Item1.Dispose();
                    businessLifetime.Cancel();
                    closeTask = Task.Run((Func<Task>)CloseOriginal);
                }
                return closeTask;
            }
        }
        internal AICodedbParentTransitionHolder ParentTransition {get{lock(gate)return parentTransition;}}
        private async Task CloseOriginal()
        {
            // Explicit Stop is distinct from detach/reload lease loss. This
            // receipt is only request acceptance; original proof IO survives
            // business disposal and independently proves service/child exit.
            try {
                await WaitOriginalWithinStop(Attachment).ConfigureAwait(false);
                Task originalUpdate; lock (gate) originalUpdate = updateTask;
                await WaitOriginalWithinStop(originalUpdate).ConfigureAwait(false);
                Task<Dictionary<string, object>> retiring;
                lock (gate) {
                    if (closed || lifetime.IsCancellationRequested || connection == null)
                        throw new SessionContractException("CLOSED", "Original Editor attachment unavailable for retirement.");
                    // Admission and cutoff check share the original owner gate.
                    // No default request timeout can extend the Stop budget.
                    retiring = connection.Client.RequestAsync("editor.retire", new Dictionary<string, object>(), lifetime.Token,
                        Math.Min(launcher.RequestMs, AICodedbSessionConnection.Remaining(stopCutoff)));
                }
                var response = await retiring.ConfigureAwait(false);
                AICodedbSessionConnection.Remaining(stopCutoff);
                if (!Equals(response["status"], "Ok"))
                    throw new SessionContractException("BACKEND_UNAVAILABLE", "Original retirement request was not accepted.");
            }
            finally { Dispose(); }
        }
        private async Task WaitOriginalWithinStop(Task original)
        {
            using (var delayCancellation = new CancellationTokenSource()) {
                var delay = Task.Delay(AICodedbSessionConnection.Remaining(stopCutoff), delayCancellation.Token);
                if (await Task.WhenAny(original, delay).ConfigureAwait(false) != original)
                    throw new SessionContractException("DEADLINE_EXCEEDED", "Original Stop cutoff elapsed; original work remains retained.");
                delayCancellation.Cancel();
                await original.ConfigureAwait(false);
                AICodedbSessionConnection.Remaining(stopCutoff);
            }
        }
        internal async Task SettleLocalTasksAsync()
        {
            // A timeout never completes this promise. Late connector work stays
            // owned even after Attachment failed and the Editor owner revoked.
            lock (gate) cleanupStage = "LocalCleanupStarted";
            try { await Attachment.ConfigureAwait(false); } catch { }
            try { await updateTask.ConfigureAwait(false); } catch { }
            Task cleanup; lock (gate) cleanup = closed ? revocationSettled.Task : Task.CompletedTask;
            await cleanup.ConfigureAwait(false);
            AICodedbViewerConnectionFactory viewers; lock (gate) viewers = closed ? viewerFactory : null;
            if (viewers != null) await viewers.Settlement.ConfigureAwait(false);
            Task mcpSettlement; lock (gate) mcpSettlement = mcpDelivery?.Item2;
            if (mcpSettlement != null) await mcpSettlement.ConfigureAwait(false);
            Task[] tasks; lock (gate) tasks = originalTasks.ToArray();
            await Task.WhenAll(tasks).ConfigureAwait(false);
            Task[] business; lock (gate) business = new List<Task>(businessTasks).ToArray();
            foreach (var task in business) { try { await task.ConfigureAwait(false); } catch { /* caller failure, original IO retained above */ } }
            lock (gate) cleanupStage = "LocalCleanupCompleted";
        }
        private void DetachEvents()
        {
            if (detached) return; detached = true;
            EditorApplication.update -= OnUpdate; EditorApplication.quitting -= Dispose;
            EditorApplication.playModeStateChanged -= OnUnityPlayModeChanged;
            AssemblyReloadEvents.beforeAssemblyReload -= Dispose;
        }
        public void Dispose()
        {
            var begin = false;
            lock (gate) {
                if (!closed) {
                    // Proof observation owns different original IO/tasks and
                    // must survive frontend cancellation and domain revocation.
                    parentTransition?.RevokeBusiness();
                    closed = true; mcpDelivery?.Item1.Dispose(); revoked.TrySetResult(true);
                    if (State != "Unavailable") State = "Closed";
                    begin = true;
                }
            }
            if (begin) {
                try { viewerFactory?.Dispose(); }
                finally { try { launcher.Dispose(); }
                finally {
                    // Cancel/Dispose can synchronously enter an original pipe.
                    // Close admission now; retain actual cleanup independently.
                    Task.Run(() => {
                        try {
                            try { businessLifetime.Cancel(); lifetime.Cancel(); }
                            finally { try { viewerFactory?.Dispose(); }
                                finally { try { adapter?.Dispose(); }
                                finally { try { connection?.Dispose(); } finally { launcher.Dispose(); } } }
                            }
                            revocationSettled.TrySetResult(true);
                        } catch (Exception failure) { revocationSettled.TrySetException(failure); }
                    });
                } }
            }
            if (Thread.CurrentThread.ManagedThreadId == mainThread) DetachEvents();
        }
    }
}
