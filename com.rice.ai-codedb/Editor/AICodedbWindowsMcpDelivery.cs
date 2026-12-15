using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // The owner holds one local pipe and one immutable frame for its tenure.
    internal sealed class AICodedbWindowsMcpDelivery : IDisposable
    {
        const int FrameLimit = 8192;
        const int SendTimeoutMs = 2000;
        readonly object gate = new object();
        readonly AICodedbWindowsOwnerControlServer.NativeWindowsPipe pipe;
        readonly byte[] frame;
        bool closed;

        internal Task Settlement { get; }

        AICodedbWindowsMcpDelivery(AICodedbWindowsOwnerControlServer.NativeWindowsPipe pipe, byte[] frame)
        {
            this.pipe = pipe;
            this.frame = frame;
            Settlement = Task.Run(ServeAsync);
        }

        internal static string PipeName(string projectIdentity)
        {
            const string prefix = "sha256:";
            if (projectIdentity == null || projectIdentity.Length != prefix.Length + 64
                || !projectIdentity.StartsWith(prefix, StringComparison.Ordinal))
                throw Error("HOST_SCHEMA_INVALID");

            for (var index = prefix.Length; index < projectIdentity.Length; index++)
            {
                var c = projectIdentity[index];
                if (!(c >= '0' && c <= '9' || c >= 'a' && c <= 'f'))
                    throw Error("HOST_SCHEMA_INVALID");
            }

            return "codedb-mcp-" + projectIdentity.Substring(prefix.Length);
        }

        internal static AICodedbWindowsMcpDelivery Start(string projectIdentity, Dictionary<string, object> delivery)
        {
            var name = PipeName(projectIdentity);
            if (delivery == null || delivery.Count == 0) throw Error("HOST_SCHEMA_INVALID");

            var body = new UTF8Encoding(false, true).GetBytes(AICodedbSessionClient.Canonical(delivery));
            try
            {
                if (body.Length > FrameLimit - 4) throw Error("RESPONSE_TOO_LARGE");

                var result = new byte[body.Length + 4];
                result[0] = (byte)(body.Length >> 24);
                result[1] = (byte)(body.Length >> 16);
                result[2] = (byte)(body.Length >> 8);
                result[3] = (byte)body.Length;
                Buffer.BlockCopy(body, 0, result, 4, body.Length);

                try
                {
                    return new AICodedbWindowsMcpDelivery(
                        AICodedbWindowsOwnerControlServer.CreateMcpDeliveryPipe(name, FrameLimit), result);
                }
                catch
                {
                    Array.Clear(result, 0, result.Length);
                    throw;
                }
            }
            finally
            {
                Array.Clear(body, 0, body.Length);
            }
        }

        async Task ServeAsync()
        {
            try
            {
                while (!IsClosed())
                {
                    try
                    {
                        await pipe.AcceptAsync().ConfigureAwait(false);
                        await SendAsync().ConfigureAwait(false);
                    }
                    catch (IOException) { }
                    finally
                    {
                        pipe.DisconnectPeer();
                    }
                }
            }
            catch (SessionContractException error) when (IsClosed() && error.Code == "CLOSED") { }
            finally
            {
                Dispose();
                try { await pipe.Closed.ConfigureAwait(false); }
                finally { Array.Clear(frame, 0, frame.Length); }
            }
        }

        async Task SendAsync()
        {
            using (var timer = new CancellationTokenSource())
            {
                var timeout = Task.Delay(SendTimeoutMs, timer.Token);
                var original = WriteFrameAsync(timer.Token);
                try
                {
                    if (await Task.WhenAny(original, timeout).ConfigureAwait(false) == timeout)
                    {
                        timer.Cancel();
                        // Cancellation can race the worker entering native I/O.
                        // Keep cancelling until the original write/flush settles.
                        while (!original.IsCompleted)
                        {
                            pipe.CancelPeerIo();
                            await Task.WhenAny(original, Task.Delay(1)).ConfigureAwait(false);
                        }
                    }
                    await original.ConfigureAwait(false);
                }
                finally { timer.Cancel(); }
            }
        }

        async Task WriteFrameAsync(CancellationToken send)
        {
            await pipe.WriteAsync(frame, 0, frame.Length).ConfigureAwait(false);
            if (!send.IsCancellationRequested)
                await pipe.FlushAsync().ConfigureAwait(false);
        }

        bool IsClosed()
        {
            lock (gate) return closed;
        }

        public void Dispose()
        {
            lock (gate)
            {
                if (closed) return;
                pipe.Close();
                closed = true;
            }
        }

        static SessionContractException Error(string code)
        {
            return new SessionContractException(code, "Project MCP delivery: " + code);
        }
    }
}

