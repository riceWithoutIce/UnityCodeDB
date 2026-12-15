using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // An authenticated client of an already-connected stream. It neither locates
    // nor launches a host, reconnects, retries, or owns backend work cancellation.
    public sealed class AICodedbSessionClient : IDisposable
    {
        public sealed class Policy
        {
            public int MaxFrameBytes = 524288, MaxInflight = 4, MaxPendingSends = 2;
            public int HandshakeMs = 1000, ReceiveFrameMs = 1000, SendMs = 1000, RequestMs = 5000;
            internal Policy Copy()
            {
                var value = (Policy)MemberwiseClone();
                if (value.MaxFrameBytes < 5 || value.MaxFrameBytes > 524288 || value.MaxInflight <= 0 || value.MaxPendingSends <= 0
                    || value.HandshakeMs <= 0 || value.ReceiveFrameMs <= 0 || value.SendMs <= 0 || value.RequestMs <= 0)
                    throw new ArgumentException("Finite client policy required.");
                return value;
            }
        }
        private sealed class Pending
        {
            internal string Method;
            internal long Sequence;
            internal string MembershipId;
            internal long Deadline;
            internal TaskCompletionSource<Dictionary<string, object>> Completion = NewCompletion();
            internal Timer Timer;
            internal CancellationTokenRegistration Cancellation;
        }
        private readonly object gate = new object();
        private readonly Stream stream;
        private readonly Policy policy;
        private readonly string schemaDirectory;
        private readonly Dictionary<string, object> endpoint, capability;
        private readonly byte[] secret;
        private readonly SemaphoreSlim writer = new SemaphoreSlim(1, 1);
        private readonly CancellationTokenSource lifetime = new CancellationTokenSource();
        private readonly Dictionary<string, Pending> pending = new Dictionary<string, Pending>(StringComparer.Ordinal);
        private readonly TaskCompletionSource<Dictionary<string, object>> ready = NewCompletion();
        private Dictionary<string, object> hello, challenge, authenticated;
        private Dictionary<string, object> firstClose;
        private string phase = "New";
        private long sequence;
        private long handshakeDeadline;
        private int pendingSends;
        private Timer handshakeTimer;
        private Task reader;
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        private static readonly string[] Routes = { "query.find", "query.search", "query.text_search", "query.read", "query.context", "observation.integration", "mutation.install", "mutation.repair", "mutation.upgrade", "mutation.uninstall" };
        private static readonly string[] Errors = { "HOST_SCHEMA_INVALID", "AUTHENTICATION_FAILED", "BINDING_CONFLICT", "ROLE_FORBIDDEN", "REPLAY_REJECTED", "BUSY", "CAPABILITY_UNAVAILABLE", "EDITOR_OFFLINE", "STALE_OPERATION", "OPERATION_CONFLICT", "DRAIN_TIMEOUT", "FRAME_TOO_LARGE", "RESPONSE_TOO_LARGE", "PATH_REJECTED", "BACKEND_UNAVAILABLE" };
        private static readonly string[] WorkReasons = { "DEADLINE_EXCEEDED", "EDITOR_OFFLINE", "OWNER_FAILED", "INVALID_EXECUTION_RECEIPT", "DRAIN_TIMEOUT", "CLOCK_PROOF_INVALID", "CLOCK_BINDING_MISMATCH", "CLOCK_UNAVAILABLE", "PERMISSION_DENIED", "AUTHORITY_RETIRING", "BACKEND_UNAVAILABLE" };
        private static TaskCompletionSource<Dictionary<string, object>> NewCompletion()
        { return new TaskCompletionSource<Dictionary<string, object>>(TaskCreationOptions.RunContinuationsAsynchronously); }
        private static SessionContractException Error(string code, string message) { return new SessionContractException(code, message); }
        private static long Deadline(int milliseconds) { return Stopwatch.GetTimestamp() + (long)Math.Ceiling(milliseconds * (double)Stopwatch.Frequency / 1000.0); }
        private static void Before(long deadline) { if (Stopwatch.GetTimestamp() >= deadline) throw Error("DEADLINE_EXCEEDED", "Original client deadline elapsed."); }
        private static Dictionary<string, object> Obj(object o) { var d = o as Dictionary<string, object>; if (d == null) throw Error("HOST_SCHEMA_INVALID", "Object required."); return d; }
        private static string Text(Dictionary<string, object> d, string k) { object v; if (!d.TryGetValue(k, out v) || !(v is string)) throw Error("HOST_SCHEMA_INVALID", "String required: " + k); return (string)v; }
        private static long Integer(Dictionary<string, object> d, string k, bool positive = true)
        { object v; if (!d.TryGetValue(k, out v) || !(v is long) || (long)v < (positive ? 1 : 0) || (long)v > 9007199254740991L) throw Error("HOST_SCHEMA_INVALID", "Exact integer required: " + k); return (long)v; }
        private static void Exact(Dictionary<string, object> d, params string[] keys)
        { if (d.Count != keys.Length || keys.Any(k => !d.ContainsKey(k))) throw Error("HOST_SCHEMA_INVALID", "Exact fields differ."); }
        private static void Match(string value, string pattern)
        { if (!Regex.IsMatch(value, "\\A(?:" + pattern + ")\\z", RegexOptions.CultureInvariant)) throw Error("HOST_SCHEMA_INVALID", "Invalid field shape."); }
        private static void Id(Dictionary<string, object> d, string k) { Match(Text(d, k), "[0-9a-f]{32}"); }
        private static void Nonce(Dictionary<string, object> d, string k) { Match(Text(d, k), "[0-9a-f]{64}"); }
        private static Dictionary<string, object> Clone(Dictionary<string, object> d)
        { return AICodedbSessionContract.ParseBytes(Utf8.GetBytes(Canonical(d)), 524284); }
        private static bool Same(object a, object b) { return Canonical(a) == Canonical(b); }
        private static string Hex(byte[] b) { return BitConverter.ToString(b).Replace("-", "").ToLowerInvariant(); }
        private static string RandomHex(int count) { var b = new byte[count]; using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(b); return Hex(b); }
        private static Dictionary<string, object> Unsigned(Dictionary<string, object> d) { var copy = new Dictionary<string, object>(d); copy.Remove("proof"); return copy; }
        private static string Quote(string value)
        {
            var b = new StringBuilder("\"");
            for (var i = 0; i < value.Length; i++)
            {
                var c = value[i];
                if (c == '"' || c == '\\') b.Append('\\').Append(c);
                else if (c == '\b') b.Append("\\b"); else if (c == '\t') b.Append("\\t"); else if (c == '\n') b.Append("\\n");
                else if (c == '\f') b.Append("\\f"); else if (c == '\r') b.Append("\\r");
                else if (c < 32) b.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                else if (char.IsHighSurrogate(c)) { if (i + 1 >= value.Length || !char.IsLowSurrogate(value[i + 1])) throw Error("HOST_SCHEMA_INVALID", "Unpaired surrogate."); b.Append(c).Append(value[++i]); }
                else if (char.IsLowSurrogate(c)) throw Error("HOST_SCHEMA_INVALID", "Unpaired surrogate."); else b.Append(c);
            }
            return b.Append('"').ToString();
        }
        // Exact Node canonical spelling: ordinal keys and JSON.stringify escapes.
        internal static string Canonical(object value)
        {
            if (value == null) return "null"; if (value is string) return Quote((string)value); if (value is bool) return (bool)value ? "true" : "false";
            if (value is int || value is long) { var n = Convert.ToInt64(value, CultureInfo.InvariantCulture); if (n < -9007199254740991L || n > 9007199254740991L) throw Error("HOST_SCHEMA_INVALID", "Unsafe integer."); return n.ToString(CultureInfo.InvariantCulture); }
            var d = value as Dictionary<string, object>; if (d != null) return "{" + string.Join(",", d.Keys.OrderBy(k => k, StringComparer.Ordinal).Select(k => Quote(k) + ":" + Canonical(d[k])).ToArray()) + "}";
            var a = value as IEnumerable<object>; if (a != null) return "[" + string.Join(",", a.Select(Canonical).ToArray()) + "]";
            throw Error("HOST_SCHEMA_INVALID", "Unsupported wire value.");
        }
        private string Proof(string context, Dictionary<string, object> value)
        { using (var hmac = new HMACSHA256(secret)) return Hex(hmac.ComputeHash(Utf8.GetBytes(context + "\0" + Canonical(Unsigned(value))))); }
        private Dictionary<string, object> Signed(string context, Dictionary<string, object> value)
        { var result = Unsigned(value); result["proof"] = Proof(context, result); return result; }
        private void CheckProof(string context, Dictionary<string, object> value)
        { Nonce(value, "proof"); var expected = Proof(context, value); var actual = Text(value, "proof"); var diff = 0; for (var i = 0; i < actual.Length; i++) diff |= actual[i] ^ expected[i]; if (diff != 0) throw Error("AUTHENTICATION_FAILED", "HMAC proof differs."); }
        private void CheckIdentity(Dictionary<string, object> value)
        { if (!Same(value["project_identity"], endpoint["project_identity"]) || !Same(value["binding"], endpoint["binding"]) || !Same(value["endpoint_epoch"], endpoint["endpoint_epoch"])) throw Error("BINDING_CONFLICT", "Endpoint identity differs."); }
        public AICodedbSessionClient(Stream connectedStream, Dictionary<string, object> endpointDocument,
            Dictionary<string, object> roleCapability, Policy finitePolicy, string contractSchemaDirectory)
        {
            stream = connectedStream ?? throw new ArgumentNullException(nameof(connectedStream));
            if (!stream.CanRead || !stream.CanWrite) throw new ArgumentException("Connected duplex stream required.");
            policy = (finitePolicy ?? throw new ArgumentNullException(nameof(finitePolicy))).Copy();
            schemaDirectory = contractSchemaDirectory ?? throw new ArgumentNullException(nameof(contractSchemaDirectory));
            endpoint = Clone(endpointDocument); capability = Clone(roleCapability);
            Exact(endpoint, "schema_version", "kind", "project_identity", "binding", "endpoint_epoch", "pipe_name", "host_protocol_version");
            if (Integer(endpoint, "schema_version") != 1 || Text(endpoint, "kind") != "codedb_session_endpoint" || Integer(endpoint, "host_protocol_version") != 1) throw Error("HOST_SCHEMA_INVALID", "Endpoint tag differs.");
            Match(Text(endpoint, "project_identity"), "sha256:[0-9a-f]{64}"); Id(endpoint, "endpoint_epoch"); Match(Text(endpoint, "pipe_name"), "[\\x21-\\x7e]+");
            if (Utf8.GetByteCount(Text(endpoint, "pipe_name")) > 524284) throw Error("HOST_SCHEMA_INVALID", "Pipe name too large.");
            Exact(capability, "schema_version", "kind", "project_identity", "binding", "endpoint_epoch", "credential_id", "principal_id", "role", "scopes", "secret");
            if (Integer(capability, "schema_version") != 1) throw Error("HOST_SCHEMA_INVALID", "Capability version differs.");
            var role = Text(capability, "role");
            if (!new[] { "Editor", "MCP", "Viewer" }.Contains(role) || Text(capability, "kind") != (role == "MCP" ? "codedb_mcp_capability" : "codedb_role_capability")) throw Error("HOST_SCHEMA_INVALID", "Role capability differs.");
            Id(capability, "credential_id"); Id(capability, "principal_id"); Nonce(capability, "secret"); Id(capability, "endpoint_epoch");
            var scopes = capability["scopes"] as List<object>;
            if (scopes == null || scopes.Count > Routes.Length || scopes.Distinct().Count() != scopes.Count || scopes.Any(s => !(s is string) || !Routes.Contains((string)s) || role == "MCP" && !((string)s).StartsWith("query.", StringComparison.Ordinal))) throw Error("HOST_SCHEMA_INVALID", "Capability scopes differ.");
            AICodedbSessionContract.GateIdentity(endpoint, new Dictionary<string, string> { { "project_identity", Text(endpoint, "project_identity") } }, Utf8.GetBytes(Canonical(endpoint["binding"])), schemaDirectory);
            CheckIdentity(capability);
            secret = Enumerable.Range(0, 32).Select(i => Convert.ToByte(Text(capability, "secret").Substring(i * 2, 2), 16)).ToArray();
        }
        public string Phase { get { lock (gate) return phase; } }
        internal Dictionary<string, object> CopyFirstClose()
        {
            lock (gate)
                return firstClose == null ? null : new Dictionary<string, object>(firstClose);
        }
        public int PendingRequests { get { lock (gate) return pending.Count; } }
        public Task<Dictionary<string, object>> AuthenticateAsync()
        {
            lock (gate)
            {
                if (phase != "New") return ready.Task;
                phase = "Hello"; hello = new Dictionary<string, object> { { "schema_version", 1L }, { "kind", "codedb_host_hello" }, { "project_identity", endpoint["project_identity"] }, { "binding", endpoint["binding"] }, { "endpoint_epoch", endpoint["endpoint_epoch"] }, { "credential_id", capability["credential_id"] }, { "role", capability["role"] }, { "client_nonce", RandomHex(32) } };
                handshakeDeadline = Deadline(policy.HandshakeMs);
                handshakeTimer = new Timer(_ => Close(Error("DEADLINE_EXCEEDED", "Original authentication deadline elapsed."), "handshake_deadline"), null, policy.HandshakeMs, Timeout.Infinite);
                reader = ReadLoop(); SendObserved(hello); return ready.Task;
            }
        }
        private async Task ReadLoop()
        {
            try
            {
                while (!lifetime.IsCancellationRequested)
                {
                    // Only the first byte is idle. Once any frame byte arrives,
                    // one fixed frame deadline covers its remaining header/body.
                    var header = new byte[4]; await ReadExact(header, 0, 1, lifetime.Token).ConfigureAwait(false);
                    var frameDeadline = Deadline(policy.ReceiveFrameMs);
                    using (var frame = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token))
                    using (var deadline = new Timer(_ => Close(Error("DEADLINE_EXCEEDED", "Original partial frame deadline elapsed."), "receive_deadline"), null, policy.ReceiveFrameMs, Timeout.Infinite))
                    {
                        frame.CancelAfter(policy.ReceiveFrameMs); await ReadExact(header, 1, 3, frame.Token).ConfigureAwait(false);
                        var size = ((uint)header[0] << 24) | ((uint)header[1] << 16) | ((uint)header[2] << 8) | header[3];
                        if (size == 0 || size + 4UL > (ulong)policy.MaxFrameBytes) throw Error("FRAME_TOO_LARGE", "Response frame cap exceeded.");
                        var body = new byte[(int)size]; await ReadExact(body, 0, body.Length, frame.Token).ConfigureAwait(false);
                        Before(frameDeadline);
                        Message(AICodedbSessionContract.ParseBytes(body, policy.MaxFrameBytes - 4));
                    }
                }
            }
            catch (Exception e) { Close(e, "receive"); }
        }
        private async Task ReadExact(byte[] bytes, int offset, int count, CancellationToken cancellation)
        { while (count > 0) { var n = await stream.ReadAsync(bytes, offset, count, cancellation).ConfigureAwait(false); if (n == 0) throw new EndOfStreamException(); offset += n; count -= n; } }
        private Dictionary<string, object> HandshakeSigned()
        { return new Dictionary<string, object> { { "hello", hello }, { "challenge", Unsigned(challenge) } }; }
        private void Message(Dictionary<string, object> value)
        {
            lock (gate)
            {
                if (phase == "Closed") return;
                if (phase == "Hello" || phase == "Authenticate") Before(handshakeDeadline);
                if (phase == "Hello")
                {
                    Exact(value, "schema_version", "kind", "project_identity", "binding", "endpoint_epoch", "credential_id", "client_nonce", "server_nonce", "proof");
                    if (Integer(value, "schema_version") != 1 || Text(value, "kind") != "codedb_host_challenge") throw Error("HOST_SCHEMA_INVALID", "Challenge tag differs.");
                    CheckIdentity(value); Nonce(value, "server_nonce"); Id(value, "credential_id");
                    if (!Same(value["credential_id"], hello["credential_id"]) || !Same(value["client_nonce"], hello["client_nonce"])) throw Error("AUTHENTICATION_FAILED", "Challenge transcript differs.");
                    challenge = value; var signed = HandshakeSigned(); signed["proof"] = value["proof"]; CheckProof("codedb-host-v1/server", signed);
                    phase = "Authenticate"; SendObserved(new Dictionary<string, object> { { "schema_version", 1L }, { "kind", "codedb_host_authenticate" }, { "credential_id", value["credential_id"] }, { "client_nonce", value["client_nonce"] }, { "server_nonce", value["server_nonce"] }, { "proof", Proof("codedb-host-v1/client", HandshakeSigned()) } }); return;
                }
                if (phase == "Authenticate")
                {
                    Exact(value, "schema_version", "kind", "project_identity", "binding", "endpoint_epoch", "credential_id", "session_id", "principal_id", "role", "scopes", "client_nonce", "server_nonce", "proof");
                    if (Integer(value, "schema_version") != 1 || Text(value, "kind") != "codedb_host_authenticated") throw Error("HOST_SCHEMA_INVALID", "Authenticated tag differs.");
                    CheckIdentity(value); Id(value, "session_id");
                    foreach (var key in new[] { "credential_id", "principal_id", "role", "scopes" }) if (!Same(value[key], capability[key])) throw Error("AUTHENTICATION_FAILED", "Authenticated role differs.");
                    if (!Same(value["client_nonce"], hello["client_nonce"]) || !Same(value["server_nonce"], challenge["server_nonce"])) throw Error("AUTHENTICATION_FAILED", "Authenticated transcript differs.");
                    CheckProof("codedb-host-v1/authenticated", value); Before(handshakeDeadline); authenticated = value; phase = "Ready"; handshakeTimer.Dispose(); ready.TrySetResult(Clone(value)); return;
                }
                if (phase != "Ready") throw Error("HOST_SCHEMA_INVALID", "Unexpected response.");
                Exact(value, "schema_version", "kind", "request_id", "project_identity", "binding", "endpoint_epoch", "session_id", "sequence", "status", "payload", "proof");
                Pending item; var requestId = Text(value, "request_id"); Id(value, "request_id");
                if (!pending.TryGetValue(requestId, out item)) throw Error("REPLAY_REJECTED", "Unknown or duplicate response.");
                Before(item.Deadline);
                if (Integer(value, "schema_version") != 1 || Text(value, "kind") != "codedb_host_response" || Integer(value, "sequence") != item.Sequence || !Same(value["session_id"], authenticated["session_id"])) throw Error("AUTHENTICATION_FAILED", "Response association differs.");
                CheckIdentity(value); CheckProof("codedb-host-v1/response", value); ValidateResponse(value, item.Method);
                if (Text(value, "status") == "Ok" && (item.Method == "work.wait" || item.Method == "work.cancel")
                    && Text(Obj(value["payload"]), "membership_id") != item.MembershipId) throw Error("AUTHENTICATION_FAILED", "Membership response association differs.");
                Before(item.Deadline);
                pending.Remove(requestId); item.Timer.Dispose(); item.Cancellation.Dispose(); item.Completion.TrySetResult(value);
            }
        }
        private void ValidatePayload(string method, Dictionary<string, object> value)
        {
            switch (method)
            {
                case "snapshot.read": case "snapshot.subscribe": case "session.detach": case "editor.retire": Exact(value); return;
                case "snapshot.next": Exact(value, "subscription_id", "wait_ms"); Id(value, "subscription_id"); Integer(value, "wait_ms"); return;
                case "snapshot.unsubscribe": Exact(value, "subscription_id"); Id(value, "subscription_id"); return;
                case "editor.challenge": Exact(value, "recover_drain_id"); if (value["recover_drain_id"] != null) Id(value, "recover_drain_id"); return;
                case "editor.respond": Exact(value, "qualification_id", "server_nonce"); Id(value, "qualification_id"); Nonce(value, "server_nonce"); return;
                case "work.wait": Exact(value, "membership_id", "wait_ms"); Id(value, "membership_id"); Integer(value, "wait_ms"); return;
                case "work.cancel": Exact(value, "membership_id"); Id(value, "membership_id"); return;
                case "work.submit":
                    Exact(value, "operation_key", "kind", "route", "scope", "payload_json", "payload_sha256", "expected_snapshot_revision", "request_ms");
                    Match(Text(value, "operation_key"), "[A-Za-z0-9][A-Za-z0-9._:-]{0,127}"); Match(Text(value, "scope"), "[A-Za-z0-9._:-]{1,128}");
                    var route = Text(value, "route"); var kind = Text(value, "kind"); if (!new[] { "query", "observation", "mutation" }.Contains(kind) || !Routes.Contains(route) || !route.StartsWith(kind + ".", StringComparison.Ordinal)) throw Error("HOST_SCHEMA_INVALID", "Work route differs.");
                    var bytes = Utf8.GetBytes(Text(value, "payload_json")); if (bytes.Length == 0 || bytes.Length > 65536 || Canonical(AICodedbSessionContract.ParseBytes(bytes, 65536)) != Text(value, "payload_json")) throw Error("HOST_SCHEMA_INVALID", "Canonical payload required.");
                    Nonce(value, "payload_sha256"); if (AICodedbSessionContract.HashBytes(bytes) != Text(value, "payload_sha256")) throw Error("HOST_SCHEMA_INVALID", "Work payload hash differs."); Integer(value, "expected_snapshot_revision"); Integer(value, "request_ms"); return;
                default: throw Error("HOST_SCHEMA_INVALID", "Unknown method.");
            }
        }
        private void ValidateResponse(Dictionary<string, object> value, string method)
        {
            var p = Obj(value["payload"]); var status = Text(value, "status");
            if (new[] { "Cancelled", "DeadlineExceeded", "Closed" }.Contains(status)) { Exact(p); return; }
            if (status != "Ok")
            {
                if (status != "Rejected" && status != "Busy") throw Error("HOST_SCHEMA_INVALID", "Unknown response status.");
                if (p.ContainsKey("kind"))
                {
                    if (!new[] { "snapshot.read", "snapshot.next", "snapshot.subscribe" }.Contains(method)) throw Error("HOST_SCHEMA_INVALID", "Snapshot error outside snapshot method.");
                    var document = AICodedbSessionContract.ParseDocument(Utf8.GetBytes(Canonical(p)), "snapshot-wire", schemaDirectory);
                    if (Text(document, "kind") != "codedb_error" || !Same(p["project_identity"], endpoint["project_identity"]) || !Same(p["binding"], endpoint["binding"]) || status != (Text(p, "code") == "BUSY" ? "Busy" : "Rejected")) throw Error("HOST_SCHEMA_INVALID", "Snapshot error differs.");
                }
                else { Exact(p, "code", "retry_after_ms"); var code = Text(p, "code"); if (!Errors.Contains(code) || status != (code == "BUSY" ? "Busy" : "Rejected")) throw Error("HOST_SCHEMA_INVALID", "Host error differs."); if (p["retry_after_ms"] != null) Integer(p, "retry_after_ms", false); }
                return;
            }
            switch (method)
            {
                case "snapshot.read": case "snapshot.next":
                    Exact(p, "snapshot_json", "snapshot_revision"); var bytes = Utf8.GetBytes(Text(p, "snapshot_json")); var snapshot = AICodedbSessionContract.ParseDocument(bytes, "snapshot-wire", schemaDirectory);
                    if (bytes.Length == 0 || bytes.Length > 65536 || Canonical(snapshot) != Text(p, "snapshot_json") || Text(snapshot, "kind") != "codedb_snapshot" || Integer(p, "snapshot_revision") != Integer(snapshot, "snapshot_revision") || !Same(snapshot["project_identity"], endpoint["project_identity"]) || !Same(snapshot["binding"], endpoint["binding"])) throw Error("HOST_SCHEMA_INVALID", "Snapshot identity/revision differs."); return;
                case "snapshot.subscribe": Exact(p, "subscription_id"); Id(p, "subscription_id"); return;
                case "snapshot.unsubscribe": case "session.detach": Exact(p, "closed"); if (!Equals(p["closed"], true)) throw Error("HOST_SCHEMA_INVALID", "Expected closed."); return;
                case "editor.challenge": Exact(p, "qualification_id", "server_nonce"); Id(p, "qualification_id"); Nonce(p, "server_nonce"); return;
                case "editor.respond": Exact(p, "accepted"); if (!Equals(p["accepted"], true)) throw Error("HOST_SCHEMA_INVALID", "Expected accepted."); return;
                case "editor.retire": Exact(p, "disposition"); if (!Equals(p["disposition"], "Accepted")) throw Error("HOST_SCHEMA_INVALID", "Expected retirement acceptance."); return;
                case "work.submit": Exact(p, "operation_id", "membership_id", "disposition"); Id(p, "operation_id"); Id(p, "membership_id"); if (!new[] { "Accepted", "Joined" }.Contains(Text(p, "disposition"))) throw Error("HOST_SCHEMA_INVALID", "Work disposition differs."); return;
                case "work.wait":
                    Id(p, "operation_id"); Id(p, "membership_id");
                    if (p.ContainsKey("result_json")) { Exact(p, "operation_id", "membership_id", "result_json"); var result = Text(p, "result_json"); if (Canonical(AICodedbSessionContract.ParseBytes(Utf8.GetBytes(result), 65536)) != result) throw Error("HOST_SCHEMA_INVALID", "Canonical work result required."); }
                    else { Exact(p, "operation_id", "membership_id", "reason"); if (!WorkReasons.Contains(Text(p, "reason"))) throw Error("HOST_SCHEMA_INVALID", "Unknown work failure reason."); } return;
                case "work.cancel": Exact(p, "closed", "membership_id"); Id(p, "membership_id"); if (!Equals(p["closed"], true)) throw Error("HOST_SCHEMA_INVALID", "Expected closed membership."); return;
                default: throw Error("HOST_SCHEMA_INVALID", "Unknown response method.");
            }
        }
        public Task<Dictionary<string, object>> RequestAsync(string method, Dictionary<string, object> payload, CancellationToken cancellation = default(CancellationToken), int timeoutMs = 0)
        {
            lock (gate)
            {
                if (phase != "Ready") throw Error("CLOSED", "Authenticated session required.");
                if (timeoutMs == 0) timeoutMs = policy.RequestMs;
                if (timeoutMs <= 0 || timeoutMs > policy.RequestMs) throw new ArgumentException("Original request timeout required.");
                cancellation.ThrowIfCancellationRequested(); var body = Clone(payload); ValidatePayload(method, body);
                if (pending.Count >= policy.MaxInflight || pendingSends >= policy.MaxPendingSends || sequence >= 9007199254740991L) throw Error("BUSY", "Client capacity exhausted; zero dispatch.");
                var requestId = RandomHex(16); var item = new Pending { Method = method, Sequence = ++sequence, Deadline = Deadline(timeoutMs), MembershipId = body.ContainsKey("membership_id") ? Text(body, "membership_id") : null };
                var request = Signed("codedb-host-v1/request", new Dictionary<string, object> { { "schema_version", 1L }, { "kind", "codedb_host_request" }, { "request_id", requestId }, { "project_identity", endpoint["project_identity"] }, { "binding", endpoint["binding"] }, { "endpoint_epoch", endpoint["endpoint_epoch"] }, { "session_id", authenticated["session_id"] }, { "sequence", sequence }, { "method", method }, { "payload", body } });
                // Retain correlation after local cancellation until original
                // response/close; cancellation is not remote work completion.
                pending.Add(requestId, item); item.Timer = new Timer(_ => Close(Error("DEADLINE_EXCEEDED", "Original response deadline elapsed."), "response_deadline"), null, timeoutMs, Timeout.Infinite);
                item.Cancellation = cancellation.Register(() => item.Completion.TrySetException(Error("CANCELLED", "Local wait cancelled; remote occupancy unchanged.")));
                SendObserved(request); return item.Completion.Task;
            }
        }
        public async Task<Dictionary<string, object>> DetachAsync(CancellationToken cancellation = default(CancellationToken))
        { try { return await RequestAsync("session.detach", new Dictionary<string, object>(), cancellation).ConfigureAwait(false); } finally { Dispose(); } }
        public async Task<Dictionary<string, object>> RetireAsync(CancellationToken cancellation = default(CancellationToken))
        {
            var response = await RequestAsync("editor.retire", new Dictionary<string, object>(), cancellation).ConfigureAwait(false);
            if (Text(response, "status") != "Ok") throw Error("BACKEND_UNAVAILABLE", "Original retirement request was not accepted.");
            return response;
        }
        private async void SendObserved(Dictionary<string, object> value)
        { try { await Send(value).ConfigureAwait(false); } catch (Exception e) { Close(e, "send"); } }
        private async Task Send(Dictionary<string, object> value)
        {
            byte[] body;
            lock (gate) { if (phase == "Closed") throw Error("CLOSED", "Closed sender."); if (pendingSends >= policy.MaxPendingSends) throw Error("BUSY", "Sender capacity exhausted."); body = Utf8.GetBytes(Canonical(value)); if (body.Length + 4 > policy.MaxFrameBytes) throw Error("FRAME_TOO_LARGE", "Request frame exceeds cap."); pendingSends++; }
            var acquired = false;
            var sendDeadline = Deadline(policy.SendMs);
            try
            {
                using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token))
                using (var deadline = new Timer(_ => Close(Error("DEADLINE_EXCEEDED", "Original send deadline elapsed."), "send_deadline"), null, policy.SendMs, Timeout.Infinite))
                {
                    timeout.CancelAfter(policy.SendMs); await writer.WaitAsync(timeout.Token).ConfigureAwait(false); acquired = true;
                    Before(sendDeadline);
                    var bytes = new byte[body.Length + 4]; var size = (uint)body.Length; bytes[0] = (byte)(size >> 24); bytes[1] = (byte)(size >> 16); bytes[2] = (byte)(size >> 8); bytes[3] = (byte)size; Buffer.BlockCopy(body, 0, bytes, 4, body.Length);
                    await stream.WriteAsync(bytes, 0, bytes.Length, timeout.Token).ConfigureAwait(false); await stream.FlushAsync(timeout.Token).ConfigureAwait(false);
                    Before(sendDeadline);
                }
            }
            finally { if (acquired) writer.Release(); lock (gate) pendingSends--; }
        }
        private void Close(Exception reason, string source)
        {
            lock (gate)
            {
                if (phase == "Closed") return;
                firstClose = new Dictionary<string, object>
                {
                    { "utc", DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture) },
                    { "source", source },
                    { "phase", phase },
                    { "request_sequence", sequence },
                    { "pending_requests", pending.Count },
                    { "code", (reason as SessionContractException)?.Code
                        ?? (reason is EndOfStreamException ? "END_OF_STREAM" : reason is IOException ? "IO_ERROR" : "BACKEND_UNAVAILABLE") }
                };
                phase = "Closed"; handshakeTimer?.Dispose(); lifetime.Cancel();
                ready.TrySetException(reason);
                foreach (var item in pending.Values) { item.Timer.Dispose(); item.Cancellation.Dispose(); item.Completion.TrySetException(reason); }
                pending.Clear(); Array.Clear(secret, 0, secret.Length); capability["secret"] = "";
                try { stream.Dispose(); } catch { /* preserve the original failure */ }
            }
        }
        public void Dispose() { Close(Error("CLOSED", "Session closed."), "dispose"); }
    }
}
