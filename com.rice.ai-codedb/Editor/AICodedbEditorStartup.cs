using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace Rice.AI.Codedb.Editor
{
    // Construct only on the real Editor main thread from the trusted launch owner.
    // Streams are dedicated inherited startup pipes, never the query connection,
    // process log streams, a public listener, or an old saved Editor lease.
    public sealed class AICodedbEditorStartup : IDisposable
    {
        private const string Schema = "codedb-editor-startup/v1";
        private const int FrameLimit = 8192;
        private readonly object gate = new object();
        private readonly Stream input, output;
        private readonly byte[] key;
        private readonly string projectIdentity, bindingJson, expectedPrincipal;
        private readonly int mainThread;
        private readonly long deadline;
        private readonly CancellationTokenSource cancellation = new CancellationTokenSource();
        private readonly TaskCompletionSource<Dictionary<string, object>> update =
            new TaskCompletionSource<Dictionary<string, object>>(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource<bool> streamsClosed =
            new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        private Dictionary<string, object> pending;
        private bool closed, detached, responded;
        public Task Completion { get; private set; }

        public AICodedbEditorStartup(Stream backendOutput, Stream backendInput, string secret,
            string expectedProjectIdentity, Dictionary<string, object> binding, string schemaDirectory, int originalTimeoutMs, string editorPrincipalId = null)
        {
            if (originalTimeoutMs <= 0 || originalTimeoutMs > 30000 || editorPrincipalId == null
                || !Regex.IsMatch(editorPrincipalId, "\\A[0-9a-f]{32}\\z", RegexOptions.CultureInvariant)) throw Error("BINDING_CONFLICT");
            deadline = Stopwatch.GetTimestamp() + (long)Math.Ceiling(originalTimeoutMs * (double)Stopwatch.Frequency / 1000);
            // Accessing Application.dataPath and constructing this owner belong to
            // the launcher's Unity main-thread operation, not a Manager window.
            var root = Path.GetDirectoryName(Application.dataPath);
            var location = AICodedbSessionContract.LocateProject(root);
            if (backendOutput == null || backendInput == null || ReferenceEquals(backendOutput, backendInput)
                || !backendOutput.CanRead || !backendInput.CanWrite
                || secret == null || !Regex.IsMatch(secret, "\\A[0-9a-f]{64}\\z", RegexOptions.CultureInvariant)
                || !Equals(location["project_identity"], expectedProjectIdentity))
                throw Error("BINDING_CONFLICT");
            // Reuse the authoritative binding validator, including exact keys.
            var identity = new Dictionary<string, object> { { "project_identity", expectedProjectIdentity }, { "binding", binding } };
            AICodedbSessionContract.GateIdentity(identity, location,
                Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(binding)), schemaDirectory);
            input = backendOutput; output = backendInput; projectIdentity = expectedProjectIdentity;
            bindingJson = AICodedbSessionClient.Canonical(binding); expectedPrincipal = editorPrincipalId;
            key = Enumerable.Range(0, 32).Select(i => Convert.ToByte(secret.Substring(i * 2, 2), 16)).ToArray();
            mainThread = Thread.CurrentThread.ManagedThreadId;
            var remainingMs = (deadline - Stopwatch.GetTimestamp()) * 1000.0 / Stopwatch.Frequency;
            if (remainingMs <= 0) throw Error("EDITOR_OFFLINE");
            cancellation.CancelAfter((int)Math.Ceiling(remainingMs));
            EditorApplication.update += Pump;
            EditorApplication.quitting += Dispose;
            AssemblyReloadEvents.beforeAssemblyReload += Dispose;
            // Async pipe methods can block before returning a Task under Mono.
            Completion = Task.Run((Func<Task>)Run);
        }

        private static SessionContractException Error(string code) { return new SessionContractException(code, "Original Editor startup channel rejected."); }
        private void Check()
        {
            if (closed || cancellation.IsCancellationRequested || Stopwatch.GetTimestamp() >= deadline) throw Error("EDITOR_OFFLINE");
        }
        private static Dictionary<string, object> Obj(object value)
        { var d = value as Dictionary<string, object>; if (d == null) throw Error("INCOMPATIBLE_SCHEMA"); return d; }
        private static void Exact(Dictionary<string, object> d, params string[] keys)
        { if (d.Count != keys.Length || keys.Any(k => !d.ContainsKey(k))) throw Error("INCOMPATIBLE_SCHEMA"); }
        private string Proof(string kind, Dictionary<string, object> body)
        {
            using (var hmac = new HMACSHA256(key))
                return BitConverter.ToString(hmac.ComputeHash(Encoding.UTF8.GetBytes(Schema + "/" + kind + "\n" + AICodedbSessionClient.Canonical(body)))).Replace("-", "").ToLowerInvariant();
        }
        private async Task<byte[]> ReadExact(int size)
        {
            var bytes = new byte[size]; var at = 0;
            while (at < size)
            {
                Task<int> read;
                lock (gate) Check();
                read = input.ReadAsync(bytes, at, size - at, cancellation.Token);
                var count = await read.ConfigureAwait(false);
                lock (gate) Check();
                if (count == 0) throw Error("EDITOR_OFFLINE"); at += count;
            }
            return bytes;
        }
        private async Task Run()
        {
            // Closing the owned pipes also interrupts primitives that ignore a
            // cancellation token; Completion still tracks the original read/write.
            using (cancellation.Token.Register(() => { update.TrySetCanceled(); CloseStreams(); }))
            try
            {
                var header = await ReadExact(4).ConfigureAwait(false);
                var size = ((uint)header[0] << 24) | ((uint)header[1] << 16) | ((uint)header[2] << 8) | header[3];
                if (size == 0 || size > FrameLimit - 4) throw Error("RESPONSE_TOO_LARGE");
                var envelope = AICodedbSessionContract.ParseBytes(await ReadExact((int)size).ConfigureAwait(false), FrameLimit - 4);
                Exact(envelope, "body", "proof"); var body = Obj(envelope["body"]);
                Exact(body, "schema", "kind", "project_identity", "binding", "nonce", "editor_principal_id");
                if (!Equals(body["schema"], Schema) || !Equals(body["kind"], "challenge")
                    || !Equals(body["project_identity"], projectIdentity) || AICodedbSessionClient.Canonical(body["binding"]) != bindingJson
                    || !(body["nonce"] is string) || !Regex.IsMatch((string)body["nonce"], "\\A[0-9a-f]{64}\\z")
                    || !Equals(body["editor_principal_id"], expectedPrincipal) || !(body["editor_principal_id"] is string) || !Regex.IsMatch((string)body["editor_principal_id"], "\\A[0-9a-f]{32}\\z")
                    || !(envelope["proof"] is string) || !Regex.IsMatch((string)envelope["proof"], "\\A[0-9a-f]{64}\\z")) throw Error("BINDING_CONFLICT");
                var expected = Proof("challenge", body); var actual = (string)envelope["proof"]; var diff = 0;
                for (var i = 0; i < expected.Length; i++) diff |= expected[i] ^ actual[i];
                if (diff != 0) throw Error("AUTHENTICATION_FAILED");
                lock (gate) { Check(); pending = body; }
                // Only Pump, invoked by Unity's real update event, can complete it.
                var response = await update.Task.ConfigureAwait(false);
                byte[] bytes;
                lock (gate)
                {
                    Check(); bytes = Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(new Dictionary<string, object>
                    { { "body", response }, { "proof", Proof("response", response) } }));
                }
                if (bytes.Length > FrameLimit - 4) throw Error("RESPONSE_TOO_LARGE");
                header = new[] { (byte)(bytes.Length >> 24), (byte)(bytes.Length >> 16), (byte)(bytes.Length >> 8), (byte)bytes.Length };
                Task write;
                lock (gate) Check();
                write = output.WriteAsync(header, 0, 4, cancellation.Token);
                await write.ConfigureAwait(false);
                lock (gate) Check();
                write = output.WriteAsync(bytes, 0, bytes.Length, cancellation.Token);
                await write.ConfigureAwait(false);
                lock (gate) Check();
                write = output.FlushAsync(cancellation.Token);
                await write.ConfigureAwait(false);
                lock (gate) Check();
            }
            finally
            {
                cancellation.CancelAfter(Timeout.Infinite); CloseStreams();
                // Another thread may own a still-running original Dispose.
                await streamsClosed.Task.ConfigureAwait(false);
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
                    Check(); if (pending == null || responded) return;
                    responded = true;
                    var response = new Dictionary<string, object>(pending) { ["kind"] = "response",
                        ["observed_at"] = DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture) };
                    update.TrySetResult(response); pending = null;
                }
                catch { Dispose(); }
            }
        }
        private void CloseStreams()
        {
            lock (gate)
            {
                if (closed) return;
                closed = true; pending = null; Array.Clear(key, 0, key.Length);
            }
            Task.Run(() => {
                try { cancellation.Cancel(); } catch { }
                try { input.Dispose(); } catch { }
                try { output.Dispose(); } catch { }
                streamsClosed.TrySetResult(true);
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
            update.TrySetCanceled(); CloseStreams();
            if (Thread.CurrentThread.ManagedThreadId == mainThread) Detach();
        }
    }
}
