using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // Observation only. Producers never wait for the sink or call Unity APIs.
    internal sealed class AICodedbShutdownEvidence
    {
        internal const int MaximumRecords = 128;
        internal const int MaximumBytes = 128 * 1024;
        internal const int RetainedSessions = 8;
        internal static AICodedbShutdownEvidence Current;
        private readonly ConcurrentQueue<Record> _pending = new ConcurrentQueue<Record>();
        private readonly string _path;
        private readonly string _identity;
        private readonly Action<string, string> _append;
        private int _admitted;
        private int _draining;
        private int _failed;
        private int _capped;
        private int _bytes;
        private int _written;
        private readonly long _started = Stopwatch.GetTimestamp();

        private struct Record
        {
            internal string Stage, State, Detail, Utc;
            internal long Elapsed, Operation;
            internal int Thread;
        }

        internal AICodedbShutdownEvidence(string projectRoot, string projectIdentity,
            string editorSession, int editorPid, string startTicks, string packageVersion,
            string targetGeneration, Action<string, string> append = null)
        {
            var domain = Guid.NewGuid().ToString("N");
            _path = Path.Combine(projectRoot, "Library", "CodeDB", "Diagnostics", "shutdown-" + domain + ".jsonl");
            _identity = "\"schema_version\":1,\"evidence\":\"EDITOR_SHUTDOWN\",\"boundary_lossless\":false"
                + ",\"project_identity\":" + Quote(projectIdentity) + ",\"editor_session\":" + Quote(editorSession)
                + ",\"domain\":" + Quote(domain) + ",\"editor_pid\":" + editorPid.ToString(CultureInfo.InvariantCulture)
                + ",\"process_start_ticks\":" + Quote(startTicks) + ",\"package_version\":" + Quote(packageVersion)
                + ",\"target_generation\":" + Quote(targetGeneration);
            _append = append ?? Append;
        }

        internal bool Failed => Volatile.Read(ref _failed) != 0;
        internal int Written => Volatile.Read(ref _written);

        internal static void Capture(string stage, string state, string detail = null, long operation = 0)
        {
            Volatile.Read(ref Current)?.Enqueue(stage, state, detail, operation);
        }

        internal static long Begin(string stage, string detail = null)
        {
            var operation = Stopwatch.GetTimestamp();
            Capture(stage, "begin", detail, operation);
            return operation;
        }

        internal static void Step(string stage, Action action)
        {
            var operation = Begin(stage);
            try { action(); Capture(stage, "end", operation: operation); }
            catch { Capture(stage, "fault", operation: operation); throw; }
        }

        internal void Enqueue(string stage, string state, string detail = null, long operation = 0)
        {
            try
            {
                if (Failed || Volatile.Read(ref _capped) != 0
                    || Interlocked.Increment(ref _admitted) > MaximumRecords) return;
                _pending.Enqueue(new Record
                {
                    Stage = Limit(stage, 64), State = Limit(state, 32), Detail = Limit(detail, 512),
                    Operation = operation, Thread = Thread.CurrentThread.ManagedThreadId,
                    Utc = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture),
                    Elapsed = Stopwatch.GetTimestamp() - _started
                });
                Schedule();
            }
            catch { Interlocked.Exchange(ref _failed, 1); }
        }

        private void Schedule()
        {
            if (Interlocked.CompareExchange(ref _draining, 1, 0) == 0)
                Task.Run((Action)Drain);
        }

        private void Drain()
        {
            try
            {
                while (!Failed && _pending.TryDequeue(out var record))
                {
                    var sequence = Written + 1;
                    var text = "{" + _identity + ",\"sequence\":" + sequence.ToString(CultureInfo.InvariantCulture)
                        + ",\"utc\":" + Quote(record.Utc) + ",\"elapsed_ticks\":" + record.Elapsed.ToString(CultureInfo.InvariantCulture)
                        + ",\"stopwatch_frequency\":" + Stopwatch.Frequency.ToString(CultureInfo.InvariantCulture)
                        + ",\"thread\":" + record.Thread.ToString(CultureInfo.InvariantCulture)
                        + ",\"stage\":" + Quote(record.Stage) + ",\"state\":" + Quote(record.State)
                        + ",\"operation\":" + record.Operation.ToString(CultureInfo.InvariantCulture)
                        + ",\"detail\":" + Quote(record.Detail)
                        + ",\"admission_cap\":" + MaximumRecords + ",\"byte_cap\":" + MaximumBytes + "}\n";
                    var bytes = Encoding.UTF8.GetByteCount(text);
                    if (_bytes + bytes > MaximumBytes) { Interlocked.Exchange(ref _capped, 1); break; }
                    _append(_path, text);
                    _bytes += bytes;
                    Interlocked.Increment(ref _written);
                }
            }
            catch { Interlocked.Exchange(ref _failed, 1); }
            finally
            {
                Interlocked.Exchange(ref _draining, 0);
                if (Failed || Volatile.Read(ref _capped) != 0)
                    while (_pending.TryDequeue(out _)) { }
                else if (!_pending.IsEmpty) Schedule();
            }
        }

        private void Append(string path, string text)
        {
            var directory = Path.GetDirectoryName(path);
            // Check all existing ancestors before creating directories or touching files.
            for (var cursor = directory; !string.IsNullOrEmpty(cursor); cursor = Path.GetDirectoryName(cursor))
                if (Directory.Exists(cursor) && (File.GetAttributes(cursor) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("Diagnostic path redirected.");
            Directory.CreateDirectory(directory);
            if (File.Exists(path) && (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Diagnostic file redirected.");
            File.AppendAllText(path, text, new UTF8Encoding(false));
            if (Written != 0) return;
            var files = new DirectoryInfo(directory).GetFiles("shutdown-*.jsonl");
            Array.Sort(files, (a, b) => b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));
            var kept = 1; // Current file always retained, even if clocks differ.
            foreach (var file in files)
            {
                var token = file.Name.Substring(9, file.Name.Length - 15);
                if (file.FullName == path || !Guid.TryParseExact(token, "N", out _)
                    || (file.Attributes & FileAttributes.ReparsePoint) != 0) continue;
                if (kept++ < RetainedSessions) continue;
                try { file.Delete(); } catch { /* Retention is best effort, never retry product work. */ }
            }
        }

        private static string Limit(string value, int maximum)
        {
            return value == null || value.Length <= maximum ? value : value.Substring(0, maximum);
        }

        private static string Quote(string value)
        {
            if (value == null) return "null";
            var text = new StringBuilder("\"");
            foreach (var c in Limit(value, 512))
            {
                if (c == '"' || c == '\\') text.Append('\\').Append(c);
                else if (c < 32 || char.IsSurrogate(c)) text.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                else text.Append(c);
            }
            return text.Append('"').ToString();
        }
    }
}
