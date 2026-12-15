using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // Connects once to the supplied current local endpoint. It never reads an old
    // root, starts a process, retries a pipe or selects another owner/credential.
    public sealed class AICodedbSessionConnection : IDisposable
    {
        public delegate Task<Stream> Connector(string localPipeName, int timeoutMs, CancellationToken cancellation);
        private readonly AICodedbSessionClient client;
        public string Role { get; private set; }
        public AICodedbSessionClient Client { get { return client; } }
        private AICodedbSessionConnection(AICodedbSessionClient value, string role) { client = value; Role = role; }
        internal static long Deadline(int milliseconds) { return Stopwatch.GetTimestamp() + (long)Math.Ceiling(milliseconds * (double)Stopwatch.Frequency / 1000); }
        internal static int Remaining(long deadline)
        {
            var remaining = Math.Floor((deadline - Stopwatch.GetTimestamp()) * 1000.0 / Stopwatch.Frequency);
            if (remaining <= 0) throw new SessionContractException("DEADLINE_EXCEEDED", "Original frontend deadline elapsed.");
            return (int)Math.Min(int.MaxValue, remaining);
        }
        internal static Dictionary<string, object> Object(object value)
        { var result = value as Dictionary<string, object>; if (result == null) throw new SessionContractException("HOST_SCHEMA_INVALID", "Object required."); return result; }
        internal static Dictionary<string, object> Data(params object[] pairs)
        { var result = new Dictionary<string, object>(); for (var i = 0; i < pairs.Length; i += 2) result.Add((string)pairs[i], pairs[i + 1]); return result; }
        internal static Dictionary<string, object> Payload(Dictionary<string, object> response)
        {
            var payload = Object(response["payload"]);
            if (!Equals(response["status"], "Ok"))
            {
                object code;
                throw new SessionContractException(payload.TryGetValue("code", out code) && code is string ? (string)code : "BACKEND_UNAVAILABLE", "Frontend request did not succeed.");
            }
            return payload;
        }
        private static byte[] Bytes(Dictionary<string, object> value) { return Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(value)); }
        private static Dictionary<string, object> Clone(Dictionary<string, object> value) { return AICodedbSessionContract.ParseBytes(Bytes(value), 524284); }

        // All checks precede connector invocation. The validation stream has no
        // IO; reusing the actual client codec avoids a second permissive parser.
        public static async Task<AICodedbSessionConnection> OpenAsync(string projectRoot,
            Dictionary<string, object> endpointDocument, Dictionary<string, object> capability,
            Dictionary<string, object> expectedBinding, string expectedRole,
            AICodedbSessionClient.Policy finitePolicy, string schemaDirectory, int connectMs,
            CancellationToken cancellation = default(CancellationToken), Connector connector = null, Action<Task> retainOriginal = null)
        {
            if (connectMs <= 0) throw new ArgumentOutOfRangeException(nameof(connectMs));
            if (finitePolicy == null) throw new ArgumentNullException(nameof(finitePolicy));
            cancellation.ThrowIfCancellationRequested(); var deadline = Deadline(connectMs);
            var endpoint = Clone(endpointDocument); var cap = Clone(capability); var policy = finitePolicy.Copy();
            ValidateDelivery(projectRoot, endpoint, cap, expectedBinding, expectedRole, policy, schemaDirectory);
            var fullPipe = (string)endpoint["pipe_name"];
            const string prefix = "\\\\.\\pipe\\";
            Remaining(deadline);
            Stream stream = null; AICodedbSessionClient session = null;
            using (var owned = CancellationTokenSource.CreateLinkedTokenSource(cancellation))
            {
                Task<Stream> connecting = null;
                try
                {
                    var remaining = Remaining(deadline); owned.CancelAfter(remaining);
                    connecting = (connector ?? ConnectLocalAsync)(fullPipe.Substring(prefix.Length), remaining, owned.Token);
                    if (connecting == null) throw new InvalidOperationException("Connector did not return original operation.");
                    retainOriginal?.Invoke(ObserveFailure(connecting));
                    var delay = Task.Delay(remaining, owned.Token);
                    if (await Task.WhenAny(connecting, delay).ConfigureAwait(false) != connecting)
                    {
                        owned.Cancel();
                        // Preserve responsibility for a late original stream;
                        // never connect again or return it as a healthy session.
                        retainOriginal?.Invoke(ObserveLateStream(connecting));
                        if (retainOriginal == null) Forget(ObserveLateStream(connecting));
                        cancellation.ThrowIfCancellationRequested();
                        throw new SessionContractException("DEADLINE_EXCEEDED", "Original pipe connection deadline elapsed.");
                    }
                    stream = await connecting.ConfigureAwait(false); Remaining(deadline); cancellation.ThrowIfCancellationRequested();
                    if (stream == null) throw new InvalidOperationException("Connected original stream required.");
                    // Track the original connected duplex primitives, not only
                    // client request promises (Dispose may complete those early).
                    var originalIo = new OriginalIoStream(stream); stream = originalIo;
                    retainOriginal?.Invoke(originalIo.Settlement);
                    policy.HandshakeMs = Math.Min(policy.HandshakeMs, Remaining(deadline));
                    session = new AICodedbSessionClient(stream, endpoint, cap, policy, schemaDirectory);
                    var authentication = session.AuthenticateAsync();
                    retainOriginal?.Invoke(ObserveFailure(authentication));
                    var authWait = Task.Delay(Remaining(deadline), owned.Token);
                    if (await Task.WhenAny(authentication, authWait).ConfigureAwait(false) != authentication)
                    {
                        if (retainOriginal == null) Forget(ObserveFailure(authentication));
                        cancellation.ThrowIfCancellationRequested();
                        throw new SessionContractException("DEADLINE_EXCEEDED", "Original connection/authentication deadline elapsed.");
                    }
                    await authentication.ConfigureAwait(false); Remaining(deadline); cancellation.ThrowIfCancellationRequested();
                    return new AICodedbSessionConnection(session, expectedRole);
                }
                catch { if (session != null) session.Dispose(); else stream?.Dispose(); throw; }
                finally { owned.Cancel(); }
            }
        }
        // Validation has no network IO and is shared by private delivery and connection.
        internal static void ValidateDelivery(string projectRoot, Dictionary<string, object> endpoint, Dictionary<string, object> cap,
            Dictionary<string, object> expectedBinding, string expectedRole, AICodedbSessionClient.Policy policy, string schemaDirectory)
        {
            if (expectedRole != "Editor" && expectedRole != "Viewer" && expectedRole != "MCP")
                throw new ArgumentException("Explicit frontend role required.");
            var location = AICodedbSessionContract.LocateProject(projectRoot);
            AICodedbSessionContract.GateIdentity(endpoint, location, Bytes(expectedBinding), schemaDirectory);
            AICodedbSessionContract.GateIdentity(cap, location, Bytes(expectedBinding), schemaDirectory);
            if (!Equals(cap["role"], expectedRole))
                throw new SessionContractException("ROLE_FORBIDDEN", "Explicit frontend capability differs.");
            var fullPipe = endpoint["pipe_name"] as string;
            const string prefix = "\\\\.\\pipe\\";
            if (fullPipe == null || !fullPipe.StartsWith(prefix, StringComparison.Ordinal) || fullPipe.Length > 256
                || !Regex.IsMatch(fullPipe.Substring(prefix.Length), "\\A[A-Za-z0-9._-]+\\z", RegexOptions.CultureInvariant))
                throw new SessionContractException("PATH_REJECTED", "One exact local Windows named-pipe endpoint required.");
            if (!fullPipe.Contains((string)endpoint["endpoint_epoch"])) throw new SessionContractException("BINDING_CONFLICT", "Pipe epoch differs.");
            using (var check = new AICodedbSessionClient(new ValidationStream(), endpoint, cap, policy, schemaDirectory)) { }
            if (expectedRole == "Viewer" && ((List<object>)cap["scopes"]).Count != 0)
                throw new SessionContractException("ROLE_FORBIDDEN", "Read-only Viewer capability required.");
        }
        private static void Forget(Task task) { /* Original task retains its own observer; no success claim. */ }
        private static async Task ObserveLateStream(Task<Stream> original)
        { try { (await original.ConfigureAwait(false))?.Dispose(); } catch { /* preserve original failed connect evidence */ } }
        private static async Task ObserveFailure(Task original)
        { try { await original.ConfigureAwait(false); } catch { /* original stream is closed by its owner */ } }
        private static async Task<Stream> ConnectLocalAsync(string name, int timeoutMs, CancellationToken cancellation)
        {
            var pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous);
            try { await pipe.ConnectAsync(timeoutMs, cancellation).ConfigureAwait(false); return pipe; }
            catch { pipe.Dispose(); throw; }
        }
        public void Dispose() { client.Dispose(); }
        // This reports local original Read/Write/Flush callback settlement after
        // disposal was attempted. It does not prove physical handle closure,
        // peer EOF, service quiescence or any process exit.
        private sealed class OriginalIoStream : Stream
        {
            private readonly object gate = new object();
            private readonly Stream original;
            private readonly TaskCompletionSource<bool> settlement = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            private int pending;
            private bool closed, disposeFinished;
            private Exception disposeFailure;
            internal Task Settlement { get { return settlement.Task; } }
            internal OriginalIoStream(Stream value) { original = value; }
            private void Check() { if (closed) throw new ObjectDisposedException("Original connected IO revoked."); }
            private void Settle()
            {
                if (!closed || !disposeFinished || pending != 0) return;
                if (disposeFailure != null) settlement.TrySetException(disposeFailure); else settlement.TrySetResult(true);
            }
            private void End() { lock (gate) { pending--; Settle(); } }
            private Task<T> Start<T>(Func<Task<T>> begin)
            {
                Task<T> task;
                lock (gate) { Check(); pending++; try { task = begin(); if (task == null) throw new InvalidOperationException("Original IO task required."); } catch { pending--; Settle(); throw; } }
                return Observe(task);
            }
            private Task Start(Func<Task> begin)
            {
                Task task;
                lock (gate) { Check(); pending++; try { task = begin(); if (task == null) throw new InvalidOperationException("Original IO task required."); } catch { pending--; Settle(); throw; } }
                return Observe(task);
            }
            private async Task<T> Observe<T>(Task<T> task) { try { return await task.ConfigureAwait(false); } finally { End(); } }
            private async Task Observe(Task task) { try { await task.ConfigureAwait(false); } finally { End(); } }
            public override Task<int> ReadAsync(byte[] b, int o, int n, CancellationToken c) { return Start(() => original.ReadAsync(b, o, n, c)); }
            public override Task WriteAsync(byte[] b, int o, int n, CancellationToken c) { return Start(() => original.WriteAsync(b, o, n, c)); }
            public override Task FlushAsync(CancellationToken c) { return Start(() => original.FlushAsync(c)); }
            public override bool CanRead { get { return original.CanRead; } }
            public override bool CanWrite { get { return original.CanWrite; } }
            public override bool CanSeek { get { return false; } }
            public override long Length { get { throw new NotSupportedException(); } }
            public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
            public override int Read(byte[] b, int o, int n) { throw new NotSupportedException("Connected client uses tracked async IO only."); }
            public override void Write(byte[] b, int o, int n) { throw new NotSupportedException("Connected client uses tracked async IO only."); }
            public override void Flush() { throw new NotSupportedException("Connected client uses tracked async IO only."); }
            public override long Seek(long o, SeekOrigin s) { throw new NotSupportedException(); }
            public override void SetLength(long n) { throw new NotSupportedException(); }
            protected override void Dispose(bool disposing)
            {
                lock (gate) { if (closed) return; closed = true; }
                try { original.Dispose(); }
                catch (Exception e) { lock (gate) disposeFailure = e; throw; }
                finally { lock (gate) { disposeFinished = true; Settle(); } }
            }
        }
        private sealed class ValidationStream : Stream
        {
            public override bool CanRead { get { return true; } } public override bool CanWrite { get { return true; } } public override bool CanSeek { get { return false; } }
            public override long Length { get { throw new NotSupportedException(); } }
            public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
            public override void Flush() { throw new NotSupportedException(); } public override int Read(byte[] b, int o, int c) { throw new NotSupportedException(); }
            public override void Write(byte[] b, int o, int c) { throw new NotSupportedException(); }
            public override long Seek(long o, SeekOrigin s) { throw new NotSupportedException(); } public override void SetLength(long n) { throw new NotSupportedException(); }
        }
    }

    // The caller is the real Editor lifecycle, never a Manager window or timer
    // worker. Its update events qualify the existing session; an alive background
    // thread cannot keep renewing Editor eligibility while the Editor is absent.
    public sealed class AICodedbEditorSessionAdapter : IDisposable
    {
        // Trusted local owner hook, never supplied by wire/configuration. The
        // original owner rechecks its Stop cutoff at each actual qualification
        // request admission, including the challenge -> respond continuation.
        internal delegate Task<Dictionary<string, object>> QualificationAdmission(string method,
            Dictionary<string, object> payload, CancellationToken cancellation, long originalDeadline);
        private readonly object gate = new object();
        private readonly AICodedbSessionConnection connection;
        private readonly QualificationAdmission originalQualificationAdmission;
        private readonly int heartbeatMs, requestMs;
        private Task inFlight; private bool closed, started; private long nextHeartbeat;
        private DateTime? lastEditorUpdateUtc, lastQualificationRequestUtc, lastQualificationResponseUtc;
        private string lastQualificationMethod;
        public string State { get; private set; } = "Unconfirmed";
        public string FailureCode { get; private set; }
        public AICodedbEditorSessionAdapter(AICodedbSessionConnection editorConnection, int heartbeatIntervalMs, int requestTimeoutMs)
            : this(editorConnection, heartbeatIntervalMs, requestTimeoutMs, null) { }
        internal AICodedbEditorSessionAdapter(AICodedbSessionConnection editorConnection, int heartbeatIntervalMs,
            int requestTimeoutMs, QualificationAdmission originalAdmission)
        {
            if (editorConnection == null || editorConnection.Role != "Editor") throw new SessionContractException("ROLE_FORBIDDEN", "Editor connection required.");
            if (heartbeatIntervalMs <= 0 || requestTimeoutMs <= 0) throw new ArgumentException("Finite Editor update policy required.");
            connection = editorConnection; heartbeatMs = heartbeatIntervalMs; requestMs = requestTimeoutMs;
            originalQualificationAdmission = originalAdmission;
        }
        // Initial/reload attachment optionally carries the authority's current
        // drain identity. It is not a lease duration or a client-created epoch.
        public Task AttachAsync(string recoverDrainId = null, CancellationToken cancellation = default(CancellationToken))
        {
            lock (gate)
            {
                if (started) throw new InvalidOperationException("Editor attachment is single-use.");
                var original = Begin(recoverDrainId, cancellation); started = true; return original;
            }
        }
        internal Task AttachWithinAsync(long originalDeadline, CancellationToken cancellation)
        {
            lock (gate) {
                if (started) throw new InvalidOperationException("Editor attachment is single-use.");
                var original = Begin(null, cancellation, originalDeadline); started = true; return original;
            }
        }
        public Task OnEditorUpdateAsync(CancellationToken cancellation = default(CancellationToken))
        {
            lock (gate)
            {
                lastEditorUpdateUtc = DateTime.UtcNow;
                RequireAttached();
                if (inFlight != null && !inFlight.IsCompleted) return inFlight;
                if (Stopwatch.GetTimestamp() < nextHeartbeat) return Task.CompletedTask;
                return Begin(null, cancellation);
            }
        }
        public Task OnPlayModeChangedAsync(CancellationToken cancellation = default(CancellationToken))
        { lock (gate) { RequireAttached(); return inFlight != null && !inFlight.IsCompleted ? inFlight : Begin(null, cancellation); } }
        private void RequireAttached()
        { if (closed || !started) throw new SessionContractException("CLOSED", "Existing Editor attachment required."); }
        private Task Begin(string recover, CancellationToken cancellation, long originalDeadline = long.MaxValue)
        {
            if (closed) throw new SessionContractException("CLOSED", "Editor adapter closed.");
            if (recover != null && !Regex.IsMatch(recover, "\\A[0-9a-f]{32}\\z", RegexOptions.CultureInvariant)) throw new ArgumentException("Authority drain identity required.");
            if (inFlight != null && !inFlight.IsCompleted) throw new SessionContractException("BUSY", "Original Editor qualification pending.");
            var deadline = Math.Min(originalDeadline, AICodedbSessionConnection.Deadline(requestMs));
            inFlight = Qualify(recover, deadline, cancellation); return inFlight;
        }
        private async Task Qualify(string recover, long deadline, CancellationToken cancellation)
        {
            try
            {
                var challenge = AICodedbSessionConnection.Payload(await RequestQualification("editor.challenge",
                    AICodedbSessionConnection.Data("recover_drain_id", recover), cancellation, deadline).ConfigureAwait(false));
                AICodedbSessionConnection.Payload(await RequestQualification("editor.respond",
                    AICodedbSessionConnection.Data("qualification_id", challenge["qualification_id"], "server_nonce", challenge["server_nonce"]),
                    cancellation, deadline).ConfigureAwait(false));
                AICodedbSessionConnection.Remaining(deadline);
                lock (gate)
                {
                    lastQualificationResponseUtc = DateTime.UtcNow;
                    if (closed) throw new SessionContractException("CLOSED", "Editor adapter closed during qualification.");
                    State = "Qualified";
                    FailureCode = null;
                    nextHeartbeat = AICodedbSessionConnection.Deadline(heartbeatMs);
                }
            }
            catch (Exception e)
            {
                lock (gate) { if (!closed) { FailureCode = (e as SessionContractException)?.Code ?? "BACKEND_UNAVAILABLE"; State = "Unavailable"; closed = true; } }
                connection.Dispose(); throw;
            }
        }
        private Task<Dictionary<string, object>> RequestQualification(string method, Dictionary<string, object> payload,
            CancellationToken cancellation, long originalDeadline)
        {
            lock (gate)
            {
                lastQualificationRequestUtc = DateTime.UtcNow;
                lastQualificationMethod = method;
            }
            if (originalQualificationAdmission != null)
                return originalQualificationAdmission(method, payload, cancellation, originalDeadline);
            return connection.Client.RequestAsync(method, payload, cancellation, AICodedbSessionConnection.Remaining(originalDeadline));
        }
        internal Dictionary<string, object> CopyQualificationDiagnostic()
        {
            lock (gate)
                return new Dictionary<string, object>
                {
                    { "last_editor_update_utc", lastEditorUpdateUtc?.ToString("o") },
                    { "last_qualification_attempt_utc", lastQualificationRequestUtc?.ToString("o") },
                    { "last_qualification_method", lastQualificationMethod },
                    { "last_qualification_success_utc", lastQualificationResponseUtc?.ToString("o") }
                };
        }
        public void BeforeDomainReload() { Dispose(); }
        public void OnEditorShutdown() { Dispose(); }
        public void Dispose() { lock (gate) { if (closed) return; closed = true; State = "Closed"; } connection.Dispose(); }
    }

    // Passive observer. Last accepted backend facts are retained separately
    // from observation availability; a failed read never invents Starting/Ready.
    public sealed class AICodedbViewerSessionAdapter : IDisposable
    {
        private readonly object gate = new object();
        private readonly AICodedbSessionConnection connection;
        private readonly int requestMs;
        private bool closed, subscribing, waiting; private string subscription;
        private Dictionary<string, object> lastSnapshot;
        public string ObservationState { get; private set; } = "Unconfirmed";
        public string FailureCode { get; private set; }
        public AICodedbViewerSessionAdapter(AICodedbSessionConnection viewerConnection, int requestTimeoutMs)
        {
            if (viewerConnection == null || viewerConnection.Role != "Viewer") throw new SessionContractException("ROLE_FORBIDDEN", "Read-only Viewer connection required.");
            if (requestTimeoutMs <= 0) throw new ArgumentException("Finite observation policy required.");
            connection = viewerConnection; requestMs = requestTimeoutMs;
        }
        public Dictionary<string, object> LastSnapshot
        { get { lock (gate) return lastSnapshot == null ? null : AICodedbSessionContract.ParseBytes(Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(lastSnapshot)), 65536); } }
        private void RequireOpen() { if (closed) throw new SessionContractException("CLOSED", "Viewer adapter closed."); }
        public async Task<Dictionary<string, object>> ReadAsync(CancellationToken cancellation = default(CancellationToken))
        { lock (gate) RequireOpen(); return await Observe("snapshot.read", AICodedbSessionConnection.Data(), requestMs, cancellation).ConfigureAwait(false); }
        public async Task SubscribeAsync(CancellationToken cancellation = default(CancellationToken))
        {
            lock (gate) { RequireOpen(); if (subscription != null || subscribing) throw new SessionContractException("BUSY", "One Viewer subscription permitted."); subscribing = true; }
            try
            {
                var payload = AICodedbSessionConnection.Payload(await connection.Client.RequestAsync("snapshot.subscribe", AICodedbSessionConnection.Data(), cancellation, requestMs).ConfigureAwait(false));
                lock (gate) { RequireOpen(); subscription = (string)payload["subscription_id"]; }
            }
            catch (Exception e) { Unavailable(e); throw; }
            finally { lock (gate) subscribing = false; }
        }
        public async Task<Dictionary<string, object>> NextAsync(int waitMs, CancellationToken cancellation = default(CancellationToken))
        {
            string current;
            lock (gate) { RequireOpen(); if (waitMs <= 0 || waitMs >= requestMs) throw new ArgumentOutOfRangeException(nameof(waitMs)); if (subscription == null || waiting) throw new SessionContractException("BUSY", "Existing subscription with one pending wait required."); waiting = true; current = subscription; }
            try { return await Observe("snapshot.next", AICodedbSessionConnection.Data("subscription_id", current, "wait_ms", (long)waitMs), requestMs, cancellation).ConfigureAwait(false); }
            finally { lock (gate) waiting = false; }
        }
        private async Task<Dictionary<string, object>> Observe(string method, Dictionary<string, object> payload, int timeout, CancellationToken cancellation)
        {
            try
            {
                var response = await connection.Client.RequestAsync(method, payload, cancellation, timeout).ConfigureAwait(false);
                // A subscription timeout is no changed snapshot, not a backend
                // transition. The original accepted facts remain exactly intact.
                if (Equals(response["status"], "DeadlineExceeded") && method == "snapshot.next") return null;
                var result = AICodedbSessionConnection.Payload(response);
                var snapshot = AICodedbSessionContract.ParseBytes(Encoding.UTF8.GetBytes((string)result["snapshot_json"]), 65536);
                lock (gate) { RequireOpen(); lastSnapshot = snapshot; ObservationState = "Available"; FailureCode = null; }
                return LastSnapshot;
            }
            catch (Exception e) { Unavailable(e); throw; }
        }
        private void Unavailable(Exception error)
        { lock (gate) { if (!closed) { ObservationState = "Unavailable"; FailureCode = (error as SessionContractException)?.Code ?? "BACKEND_UNAVAILABLE"; } } }
        public void Dispose() { lock (gate) { if (closed) return; closed = true; ObservationState = "Closed"; } connection.Dispose(); }
    }
}
