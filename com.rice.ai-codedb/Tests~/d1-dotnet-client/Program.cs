using System.Buffers.Binary;
using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

static class Probe
{
    const int MaxFrameBytes = 524288;
    static readonly string RunRoot = Environment.GetEnvironmentVariable("CODEDB_D1_RUN_ROOT")
        ?? throw new InvalidOperationException("CODEDB_D1_RUN_ROOT missing");
    static JsonObject Endpoint => ReadObject(Path.Combine(RunRoot, "clients", "endpoint.json"));
    static JsonObject Capability => ReadObject(Path.Combine(RunRoot, "clients", "viewer-capability.json"));

    static JsonObject ReadObject(string path) => JsonNode.Parse(File.ReadAllText(path))?.AsObject()
        ?? throw new InvalidDataException(path);

    static void ClientCloseEvent(string eventName, NamedPipeClientStream pipe, int responses, string? exception = null)
    {
        var record = new
        {
            event_name = eventName,
            observed_at_utc = DateTimeOffset.UtcNow.ToString("O"),
            pipe_is_connected = pipe.IsConnected,
            responses,
            exception
        };
        File.AppendAllText(Path.Combine(RunRoot, "evidence", "close-events-client.jsonl"),
            JsonSerializer.Serialize(record) + Environment.NewLine);
    }

    // Match the host's Node JSON.stringify string escaping. The default
    // System.Text.Json encoder turns embedded quotes into \u0022, which
    // changes the canonical HMAC input for snapshot_json.
    static readonly JsonSerializerOptions CanonicalJsonOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    static string Canonical(JsonNode? node) => Canonical(JsonDocument.Parse(node?.ToJsonString() ?? "null").RootElement);

    static string Canonical(JsonElement value)
    {
        return value.ValueKind switch
        {
            JsonValueKind.Object => "{" + string.Join(",", value.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal)
                .Select(p => JsonSerializer.Serialize(p.Name, CanonicalJsonOptions) + ":" + Canonical(p.Value))) + "}",
            JsonValueKind.Array => "[" + string.Join(",", value.EnumerateArray().Select(Canonical)) + "]",
            JsonValueKind.String => JsonSerializer.Serialize(value.GetString(), CanonicalJsonOptions),
            JsonValueKind.Number => value.GetRawText(),
            JsonValueKind.True => "true",
            JsonValueKind.False => "false",
            JsonValueKind.Null => "null",
            _ => throw new InvalidDataException("Unsupported JSON value")
        };
    }

    static byte[] Secret()
    {
        var text = Capability["secret"]?.GetValue<string>() ?? throw new InvalidDataException("secret");
        if (text.Length != 64) throw new InvalidDataException("secret length");
        return Convert.FromHexString(text);
    }

    static JsonObject Unsigned(JsonObject input)
    {
        var result = input.DeepClone()!.AsObject();
        result.Remove("proof");
        return result;
    }

    static JsonObject HandshakeSigned(JsonObject hello, JsonObject challenge)
    {
        var challengeUnsigned = Unsigned(challenge);
        return new JsonObject { ["hello"] = hello.DeepClone(), ["challenge"] = challengeUnsigned };
    }

    static string Proof(string context, JsonNode unsigned, byte[] secret)
    {
        using var hmac = new HMACSHA256(secret);
        var prefix = Encoding.UTF8.GetBytes(context);
        var body = Encoding.UTF8.GetBytes(Canonical(unsigned));
        var transcript = new byte[prefix.Length + 1 + body.Length];
        Buffer.BlockCopy(prefix, 0, transcript, 0, prefix.Length);
        transcript[prefix.Length] = 0;
        Buffer.BlockCopy(body, 0, transcript, prefix.Length + 1, body.Length);
        return Convert.ToHexString(hmac.ComputeHash(transcript)).ToLowerInvariant();
    }

    static JsonObject Signed(JsonObject value, string context, byte[] secret)
    {
        var result = Unsigned(value);
        result["proof"] = Proof(context, result, secret);
        return result;
    }

    static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    static async Task WriteFrame(Stream stream, JsonObject value, CancellationToken cancellationToken)
    {
        var bytes = Encoding.UTF8.GetBytes(Canonical(value));
        Assert(bytes.Length + 4 <= MaxFrameBytes, "frame too large");
        var header = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(header, (uint)bytes.Length);
        await stream.WriteAsync(header, cancellationToken);
        await stream.WriteAsync(bytes, cancellationToken);
        await stream.FlushAsync(cancellationToken);
    }

    static async Task<byte[]> ReadExact(Stream stream, int length, CancellationToken cancellationToken)
    {
        var bytes = new byte[length];
        var offset = 0;
        while (offset < length)
        {
            var read = await stream.ReadAsync(bytes.AsMemory(offset, length - offset), cancellationToken);
            if (read == 0) throw new EndOfStreamException();
            offset += read;
        }
        return bytes;
    }

    static async Task<JsonObject> ReadFrame(Stream stream, CancellationToken cancellationToken)
    {
        var header = await ReadExact(stream, 4, cancellationToken);
        var length = BinaryPrimitives.ReadUInt32BigEndian(header);
        Assert(length > 0 && length + 4 <= MaxFrameBytes, "invalid frame length");
        var body = await ReadExact(stream, checked((int)length), cancellationToken);
        return JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("frame object");
    }

    static NamedPipeClientStream NewPipe()
    {
        var full = Endpoint["pipe_name"]?.GetValue<string>() ?? throw new InvalidDataException("pipe_name");
        const string prefix = "\\\\.\\pipe\\";
        Assert(full.StartsWith(prefix, StringComparison.Ordinal), "pipe prefix");
        return new NamedPipeClientStream(".", full[prefix.Length..], PipeDirection.InOut, PipeOptions.Asynchronous);
    }

    static JsonObject Hello(byte[] secret)
    {
        return new JsonObject
        {
            ["schema_version"] = 1, ["kind"] = "codedb_host_hello",
            ["project_identity"] = Endpoint["project_identity"]!.GetValue<string>(),
            ["binding"] = Endpoint["binding"]!.DeepClone(), ["endpoint_epoch"] = Endpoint["endpoint_epoch"]!.GetValue<string>(),
            ["credential_id"] = Capability["credential_id"]!.GetValue<string>(),
            ["role"] = Capability["role"]!.GetValue<string>(), ["client_nonce"] = RandomHex(32)
        };
    }

    static string RandomHex(int bytes) => Convert.ToHexString(RandomNumberGenerator.GetBytes(bytes)).ToLowerInvariant();

    static async Task<(NamedPipeClientStream Pipe, JsonObject Authenticated, byte[] Secret)> Connect(CancellationToken cancellationToken)
    {
        var secret = Secret();
        var pipe = NewPipe();
        await pipe.ConnectAsync(1000, cancellationToken);
        var hello = Hello(secret);
        await WriteFrame(pipe, hello, cancellationToken);
        var challenge = await ReadFrame(pipe, cancellationToken);
        Assert(challenge["kind"]?.GetValue<string>() == "codedb_host_challenge", "challenge kind");
        var signed = HandshakeSigned(hello, challenge);
        Assert(Proof("codedb-host-v1/server", signed, secret) == challenge["proof"]!.GetValue<string>(), "server proof");
        var authenticate = new JsonObject
        {
            ["schema_version"] = 1, ["kind"] = "codedb_host_authenticate",
            ["credential_id"] = hello["credential_id"]!.GetValue<string>(),
            ["client_nonce"] = hello["client_nonce"]!.GetValue<string>(),
            ["server_nonce"] = challenge["server_nonce"]!.GetValue<string>(),
            ["proof"] = Proof("codedb-host-v1/client", signed, secret)
        };
        await WriteFrame(pipe, authenticate, cancellationToken);
        var authenticated = await ReadFrame(pipe, cancellationToken);
        Assert(authenticated["kind"]?.GetValue<string>() == "codedb_host_authenticated", "authenticated kind");
        Assert(Proof("codedb-host-v1/authenticated", Unsigned(authenticated), secret) == authenticated["proof"]!.GetValue<string>(), "authenticated proof");
        return (pipe, authenticated, secret);
    }

    static JsonObject Request(JsonObject auth, byte[] secret, int sequence, string method, JsonObject payload)
    {
        var request = new JsonObject
        {
            ["schema_version"] = 1, ["kind"] = "codedb_host_request", ["request_id"] = sequence.ToString("x32"),
            ["project_identity"] = Endpoint["project_identity"]!.GetValue<string>(), ["binding"] = Endpoint["binding"]!.DeepClone(),
            ["endpoint_epoch"] = Endpoint["endpoint_epoch"]!.GetValue<string>(), ["session_id"] = auth["session_id"]!.GetValue<string>(),
            ["sequence"] = sequence, ["method"] = method, ["payload"] = payload
        };
        return Signed(request, "codedb-host-v1/request", secret);
    }

    static async Task<JsonObject> ReadResponse(Stream pipe, JsonObject request, byte[] secret, CancellationToken cancellationToken)
    {
        var response = await ReadFrame(pipe, cancellationToken);
        Assert(response["request_id"]?.GetValue<string>() == request["request_id"]?.GetValue<string>(), "request association");
        Assert(Proof("codedb-host-v1/response", Unsigned(response), secret) == response["proof"]!.GetValue<string>(), "response proof");
        return response;
    }

    static async Task ScenarioSingleRead()
    {
        using var timeout = new CancellationTokenSource(3000);
        var (pipe, auth, secret) = await Connect(timeout.Token); await using var pipeLifetime = pipe;
        {
            var request = Request(auth, secret, 1, "snapshot.read", new JsonObject());
            await WriteFrame(pipe, request, timeout.Token);
            var response = await ReadResponse(pipe, request, secret, timeout.Token);
            Assert(response["status"]?.GetValue<string>() == "Ok", "single read status");
            var payload = response["payload"]!.AsObject();
            Assert(payload["snapshot_json"]!.GetValue<string>().Length > 0, "non-empty snapshot");
            Assert(payload["snapshot_revision"]!.GetValue<int>() > 0, "snapshot revision");
        }
        Console.WriteLine("PASS ipc single snapshot.read");
    }

    static async Task ScenarioTwoReads()
    {
        using var timeout = new CancellationTokenSource(3000);
        var (pipe, auth, secret) = await Connect(timeout.Token); await using var pipeLifetime = pipe;
        {
            var a = Request(auth, secret, 1, "snapshot.read", new JsonObject());
            var b = Request(auth, secret, 2, "snapshot.read", new JsonObject());
            await WriteFrame(pipe, a, timeout.Token); await WriteFrame(pipe, b, timeout.Token);
            var seen = new HashSet<string>();
            for (var i = 0; i < 2; i++)
            {
                var response = await ReadFrame(pipe, timeout.Token);
                Assert(response["status"]?.GetValue<string>() == "Ok", "two read status");
                Assert(Proof("codedb-host-v1/response", Unsigned(response), secret) == response["proof"]!.GetValue<string>(), "two read proof");
                seen.Add(response["request_id"]!.GetValue<string>());
            }
            Assert(seen.SetEquals(new[] { a["request_id"]!.GetValue<string>(), b["request_id"]!.GetValue<string>() }), "two request ids");
        }
        Console.WriteLine("PASS ipc two concurrent snapshot.read");
    }

    static async Task ScenarioCapacityBoundary()
    {
        using var timeout = new CancellationTokenSource(4000);
        var (pipe, auth, secret) = await Connect(timeout.Token); await using var pipeLifetime = pipe;
        {
            for (var i = 1; i <= 3; i++) await WriteFrame(pipe, Request(auth, secret, i, "snapshot.read", new JsonObject()), timeout.Token);
            var responses = 0; var closed = false;
            try { while (true) { await ReadFrame(pipe, timeout.Token); responses++; } }
            catch (EndOfStreamException error) { closed = true; ClientCloseEvent("client_disconnect_observed", pipe, responses, error.GetType().Name); }
            catch (IOException error) { closed = true; ClientCloseEvent("client_disconnect_observed", pipe, responses, error.GetType().Name); }
            catch (OperationCanceledException) when (timeout.IsCancellationRequested)
            {
                // A cancelled read is only evidence of the bounded observation
                // window. Count it as a close only when the pipe reports that
                // the server side has actually disconnected.
                closed = !pipe.IsConnected;
                ClientCloseEvent(closed ? "client_disconnect_observed" : "client_read_window_ended", pipe, responses, nameof(OperationCanceledException));
            }
            Assert(closed, "capacity boundary closes connection");
            Console.WriteLine($"PASS ipc F1 three-read boundary responses={responses} connection_closed=true");
        }
    }

    static async Task ScenarioPendingAndDetach()
    {
        using var timeout = new CancellationTokenSource(4000);
        var (pipe, auth, secret) = await Connect(timeout.Token); await using var pipeLifetime = pipe;
        {
            var subscribe = Request(auth, secret, 1, "snapshot.subscribe", new JsonObject());
            await WriteFrame(pipe, subscribe, timeout.Token); var subResponse = await ReadResponse(pipe, subscribe, secret, timeout.Token);
            var sub = subResponse["payload"]!["subscription_id"]!.GetValue<string>();
            var first = Request(auth, secret, 2, "snapshot.next", new JsonObject { ["subscription_id"] = sub, ["wait_ms"] = 500 });
            await WriteFrame(pipe, first, timeout.Token); await ReadResponse(pipe, first, secret, timeout.Token);
            var next = Request(auth, secret, 3, "snapshot.next", new JsonObject { ["subscription_id"] = sub, ["wait_ms"] = 500 });
            var read = Request(auth, secret, 4, "snapshot.read", new JsonObject());
            var unsubscribe = Request(auth, secret, 5, "snapshot.unsubscribe", new JsonObject { ["subscription_id"] = sub });
            await WriteFrame(pipe, next, timeout.Token); await WriteFrame(pipe, read, timeout.Token); await WriteFrame(pipe, unsubscribe, timeout.Token);
            var statuses = new Dictionary<string, string>();
            for (var i = 0; i < 3; i++) { var response = await ReadFrame(pipe, timeout.Token); statuses[response["request_id"]!.GetValue<string>()] = response["status"]!.GetValue<string>(); }
            Assert(statuses[read["request_id"]!.GetValue<string>()] == "Ok", "pending read remains usable");
            Assert(statuses[unsubscribe["request_id"]!.GetValue<string>()] == "Ok", "unsubscribe succeeds");
            Assert(statuses[next["request_id"]!.GetValue<string>()] == "Closed", "pending next wakes closed");
        }
        Console.WriteLine("PASS ipc pending next plus read and unsubscribe");
    }

    static async Task ScenarioTwoSessions()
    {
        using var timeout = new CancellationTokenSource(4000);
        var a = await Connect(timeout.Token); var b = await Connect(timeout.Token);
        await using var aLifetime = a.Pipe; await using var bLifetime = b.Pipe;
        var ar = Request(a.Authenticated, a.Secret, 1, "snapshot.read", new JsonObject());
        var br = Request(b.Authenticated, b.Secret, 1, "snapshot.read", new JsonObject());
        await WriteFrame(a.Pipe, ar, timeout.Token); await WriteFrame(b.Pipe, br, timeout.Token);
        Assert((await ReadResponse(a.Pipe, ar, a.Secret, timeout.Token))["status"]?.GetValue<string>() == "Ok", "session A");
        Assert((await ReadResponse(b.Pipe, br, b.Secret, timeout.Token))["status"]?.GetValue<string>() == "Ok", "session B");
        await a.Pipe.DisposeAsync();
        var br2 = Request(b.Authenticated, b.Secret, 2, "snapshot.read", new JsonObject()); await WriteFrame(b.Pipe, br2, timeout.Token);
        Assert((await ReadResponse(b.Pipe, br2, b.Secret, timeout.Token))["status"]?.GetValue<string>() == "Ok", "session B after A close");
        Console.WriteLine("PASS ipc two sessions isolation after one close");
    }

    static async Task<int> Main()
    {
        await ScenarioSingleRead(); await ScenarioTwoReads(); await ScenarioCapacityBoundary(); await ScenarioPendingAndDetach(); await ScenarioTwoSessions();
        Console.WriteLine(JsonSerializer.Serialize(new { status = "PASS", checks = 5, evidence = "REAL_WINDOWS_NAMED_PIPE_NODE_DOTNET_SYNTHETIC_AUTHORITY", unity = false }));
        return 0;
    }
}
