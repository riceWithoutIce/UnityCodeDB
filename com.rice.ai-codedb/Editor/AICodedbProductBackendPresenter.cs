using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // UI-only orchestration. Runtime remains the sole owner of installation,
    // Entry, Controller and backend lifetime.
    internal sealed class AICodedbProductBackendPresenter : IDisposable
    {
        internal const int QueryLimit = 20;
        internal const int QueryRequestMs = 5000;
        internal const int MaxQueryLength = 512;
        internal const int TextSearchLimit = 20;
        internal const int TextSearchRequestMs = 5000;
        internal const int MaxTextSearchLength = 512;
        internal const int ReadRequestMs = 5000;
        internal const int DefaultReadStartLine = 1;
        internal const int DefaultReadEndLine = 200;
        internal const int MaxReadLineCount = 200;

        readonly IAICodedbProductBackendAccess access;
        readonly HashSet<string> activeCommands = new HashSet<string>(StringComparer.Ordinal);
        CancellationTokenSource queryCancellation;
        long queryVersion;
        CancellationTokenSource readCancellation;
        long readVersion;
        CancellationTokenSource textSearchCancellation;
        long textSearchVersion;
        string textSearchText = "";
        string readPath = "";
        int readStartLine = DefaultReadStartLine;
        int readEndLine = DefaultReadEndLine;
        bool disposed;

        internal AICodedbProductBackendSnapshot Snapshot { get; private set; }
        internal string CommandFailure { get; private set; }
        internal string QueryFailure { get; private set; }
        internal bool QueryBusy { get; private set; }
        internal Dictionary<string, object> QueryResult { get; private set; }
        internal AICodedbProductFindResult QueryFind { get; private set; }
        internal string QueryText { get; set; }
        internal string TextSearchText
        {
            get { return textSearchText; }
            set { if (!String.Equals(textSearchText, value, StringComparison.Ordinal)) { textSearchText = value ?? ""; InvalidateTextSearch(); } }
        }
        internal string TextSearchFailure { get; private set; }
        internal bool TextSearchBusy { get; private set; }
        internal Dictionary<string, object> TextSearchRawResult { get; private set; }
        internal AICodedbProductTextSearchResult TextSearchResult { get; private set; }
        internal string ReadFailure { get; private set; }
        internal bool ReadBusy { get; private set; }
        internal Dictionary<string, object> ReadResult { get; private set; }
        internal string ReadPath
        {
            get { return readPath; }
            set { if (!String.Equals(readPath, value, StringComparison.Ordinal)) { readPath = value ?? ""; InvalidateRead(); } }
        }
        internal int ReadStartLine
        {
            get { return readStartLine; }
            set { if (readStartLine != value) { readStartLine = value; InvalidateRead(); } }
        }
        internal int ReadEndLine
        {
            get { return readEndLine; }
            set { if (readEndLine != value) { readEndLine = value; InvalidateRead(); } }
        }

        internal AICodedbProductBackendPresenter(IAICodedbProductBackendAccess backendAccess)
        { access = backendAccess ?? throw new ArgumentNullException(nameof(backendAccess)); }

        internal void Refresh()
        {
            if (disposed) return;
            try
            {
                var previous = Snapshot;
                var wasQueryable = Snapshot != null && Snapshot.CanFind && !Snapshot.IsRevoked;
                var wasReadable = Snapshot != null && Snapshot.CanRead && !Snapshot.IsRevoked;
                Snapshot = access.ReadOnEditorThread();
                var isQueryable = Snapshot != null && Snapshot.CanFind && !Snapshot.IsRevoked;
                var isReadable = Snapshot != null && Snapshot.CanRead && !Snapshot.IsRevoked;
                var lifecycleChanged = previous != null && (Snapshot == null
                    || previous.LifecycleVersion != Snapshot.LifecycleVersion
                    || !String.Equals(previous.CompilationState, Snapshot.CompilationState, StringComparison.Ordinal));
                if (lifecycleChanged || (wasQueryable && !isQueryable))
                { InvalidateQuery(); InvalidateTextSearch(); }
                if (lifecycleChanged || (wasReadable && !isReadable)) InvalidateRead();
                if (Snapshot != null && Snapshot.IsRevoked)
                    CommandFailure = null;
            }
            catch (Exception error)
            {
                Snapshot = null;
                InvalidateQuery();
                InvalidateTextSearch();
                InvalidateRead();
                CommandFailure = Code(error);
            }
        }

        internal bool CanConfigure { get { return Snapshot != null && !Snapshot.IsRevoked && Snapshot.CanConfigure && !Busy("configure"); } }
        internal bool CanStart { get { return Snapshot != null && !Snapshot.IsRevoked && Snapshot.CanStart && !Busy("start"); } }
        internal bool CanStop { get { return Snapshot != null && !Snapshot.IsRevoked && Snapshot.CanStop && !Busy("stop"); } }
        internal bool CanRestart { get { return Snapshot != null && !Snapshot.IsRevoked && Snapshot.CanRestart && !Busy("restart"); } }
        internal bool CanFind { get { return Snapshot != null && !Snapshot.IsRevoked && Snapshot.CanFind; } }
        internal bool CanRead { get { return Snapshot != null && !Snapshot.IsRevoked && Snapshot.CanRead && !ReadBusy; } }
        internal bool CanTextSearch { get { return Snapshot != null && !Snapshot.IsRevoked && Snapshot.CanTextSearch; } }

        internal string StateLabel
        {
            get
            {
                switch (Snapshot == null ? null : Snapshot.CompilationState)
                {
                    case "Stopping": return "Stopping for compilation";
                    case "Compiling": return "Compiling scripts";
                    case "CompileFailed": return "Compilation failed";
                    case "Blocked": return "Stop not confirmed";
                    default: return DisplayState(Snapshot == null ? null : Snapshot.State, Snapshot != null && Snapshot.IsConfigured);
                }
            }
        }

        internal string CompilationMessage
        {
            get
            {
                switch (Snapshot == null ? null : Snapshot.CompilationState)
                {
                    case "Stopping": return "CodeDB is stopping for script compilation. Waiting for its original work and resources to settle.";
                    case "Compiling": return "Script compilation is in progress. CodeDB actions are temporarily unavailable.";
                    case "Stopped": return "Compilation has finished. Use the enabled Configure, Start or Restart action to continue; CodeDB will not start automatically.";
                    case "CompileFailed": return "Fix the script compilation errors first. CodeDB remains stopped and will not restart automatically.";
                    case "Blocked": return "CodeDB could not confirm a safe stop for compilation. Starting remains blocked; do not start another backend.";
                    default: return null;
                }
            }
        }

        // Completion may precede the next window repaint. Observe the current
        // Runtime lifecycle before accepting even a non-cooperative late reply.
        bool ObserveCompletion()
        {
            if (disposed) return false;
            Refresh();
            return Snapshot != null && !Snapshot.IsRevoked;
        }

        internal Task ConfigureAsync() { return CanConfigure ? RunCommandAsync("configure", () => access.ConfigureOnEditorThreadAsync()) : Task.CompletedTask; }
        internal Task StartAsync() { return CanStart ? RunCommandAsync("start", () => access.StartOnEditorThreadAsync()) : Task.CompletedTask; }
        internal Task StopAsync()
        {
            if (!CanStop) return Task.CompletedTask;
            InvalidateQuery();
            InvalidateTextSearch();
            InvalidateRead();
            return RunCommandAsync("stop", () => access.StopOnEditorThreadAsync());
        }
        internal Task RestartAsync()
        {
            if (!CanRestart) return Task.CompletedTask;
            InvalidateQuery();
            InvalidateTextSearch();
            InvalidateRead();
            return RunCommandAsync("restart", () => access.RestartOnEditorThreadAsync());
        }

        internal Task FindAsync(string query)
        {
            if (!CanFind) return Task.CompletedTask;
            InvalidateTextSearch();
            InvalidateRead();
            var bounded = (query ?? string.Empty).Trim();
            if (bounded.Length == 0)
            {
                QueryFailure = "Enter a file name or project-relative path.";
                QueryResult = null;
                QueryFind = null;
                return Task.CompletedTask;
            }
            if (bounded.Length > MaxQueryLength)
            {
                QueryFailure = "The file name or path is too long.";
                QueryResult = null;
                QueryFind = null;
                return Task.CompletedTask;
            }

            queryVersion++;
            var version = queryVersion;
            if (queryCancellation != null) queryCancellation.Cancel();
            queryCancellation = new CancellationTokenSource();
            QueryText = bounded;
            QueryFailure = null;
            QueryResult = null;
            QueryFind = null;
            QueryBusy = true;
            return FindCoreAsync(version, bounded, queryCancellation.Token);
        }

        internal Task TextSearchAsync(string query)
        {
            InvalidateTextSearch();
            if (!CanTextSearch) return Task.CompletedTask;
            InvalidateQuery();
            InvalidateRead();
            var bounded = query ?? string.Empty;
            if (String.IsNullOrWhiteSpace(bounded))
            {
                TextSearchFailure = "Enter literal text to search.";
                TextSearchRawResult = null;
                TextSearchResult = null;
                return Task.CompletedTask;
            }
            if (bounded.Length > MaxTextSearchLength)
            {
                TextSearchFailure = "The text search query is too long.";
                TextSearchRawResult = null;
                TextSearchResult = null;
                return Task.CompletedTask;
            }

            textSearchText = bounded;
            var version = textSearchVersion;
            textSearchCancellation = new CancellationTokenSource();
            TextSearchFailure = null;
            TextSearchRawResult = null;
            TextSearchResult = null;
            TextSearchBusy = true;
            return TextSearchCoreAsync(version, bounded, textSearchCancellation.Token);
        }

        internal bool SelectTextSearchHit(int index)
        {
            if (TextSearchResult == null || index < 0 || index >= TextSearchResult.Hits.Count) return false;
            var hit = TextSearchResult.Hits[index];
            if (hit == null || String.IsNullOrEmpty(hit.Path)) return false;
            ReadPath = hit.Path;
            return true;
        }

        async Task TextSearchCoreAsync(long version, string query, CancellationToken cancellation)
        {
            try
            {
                var result = await access.TextSearchOnEditorThreadAsync(query, TextSearchLimit, TextSearchRequestMs, cancellation);
                if (ObserveCompletion() && version == textSearchVersion)
                {
                    TextSearchRawResult = result;
                    TextSearchResult = AICodedbProductTextSearchResultParser.Parse(result);
                    TextSearchBusy = false;
                }
            }
            catch (OperationCanceledException)
            {
                if (version == textSearchVersion) TextSearchBusy = false;
            }
            catch (Exception error)
            {
                if (ObserveCompletion() && version == textSearchVersion)
                {
                    TextSearchFailure = Code(error);
                    TextSearchRawResult = null;
                    TextSearchResult = null;
                    TextSearchBusy = false;
                }
            }
        }

        internal Task ReadAsync()
        {
            if (!CanRead) return Task.CompletedTask;
            var path = ReadPath;
            if (!ValidateReadPath(path, out var pathFailure))
            {
                ReadFailure = pathFailure;
                ReadResult = null;
                return Task.CompletedTask;
            }
            if (ReadStartLine < 1 || ReadEndLine < ReadStartLine || ReadEndLine - ReadStartLine >= MaxReadLineCount)
            {
                ReadFailure = "Choose a line range of at most 200 lines, starting at line 1 or later.";
                ReadResult = null;
                return Task.CompletedTask;
            }

            readVersion++;
            var version = readVersion;
            if (readCancellation != null) readCancellation.Cancel();
            readCancellation = new CancellationTokenSource();
            var startLine = ReadStartLine;
            var endLine = ReadEndLine;
            ReadFailure = null;
            ReadResult = null;
            ReadBusy = true;
            return ReadCoreAsync(version, path, startLine, endLine, readCancellation.Token);
        }

        internal bool SelectFindHit(int index)
        {
            if (QueryFind == null || index < 0 || index >= QueryFind.Hits.Count)
                return false;
            var hit = QueryFind.Hits[index];
            if (hit == null || String.IsNullOrEmpty(hit.Path))
                return false;
            ReadPath = hit.Path;
            return true;
        }

        async Task ReadCoreAsync(long version, string path, int startLine, int endLine, CancellationToken cancellation)
        {
            try
            {
                var result = await access.ReadFileOnEditorThreadAsync(path, startLine, endLine, ReadRequestMs, cancellation);
                if (ObserveCompletion() && version == readVersion && String.Equals(path, ReadPath, StringComparison.Ordinal)
                    && startLine == ReadStartLine && endLine == ReadEndLine)
                {
                    ReadResult = result;
                    ReadBusy = false;
                }
            }
            catch (OperationCanceledException)
            {
                if (version == readVersion) ReadBusy = false;
            }
            catch (Exception error)
            {
                if (ObserveCompletion() && version == readVersion)
                {
                    ReadFailure = Code(error);
                    ReadBusy = false;
                }
            }
        }

        static bool ValidateReadPath(string path, out string failure)
        {
            failure = null;
            if (String.IsNullOrEmpty(path)) { failure = "Enter the exact project-relative path copied from Find."; return false; }
            if (!String.Equals(path, path.Trim(), StringComparison.Ordinal)) { failure = "Path must not have leading or trailing spaces."; return false; }
            if (path.StartsWith("/", StringComparison.Ordinal) || path.StartsWith("\\", StringComparison.Ordinal)
                || path.IndexOf('\\') >= 0 || path.IndexOf(':') >= 0) { failure = "Use an exact project-relative path with forward slashes."; return false; }
            var segments = path.Split('/');
            foreach (var segment in segments)
            {
                if (segment.Length == 0 || segment == "." || segment == ".." || segment.EndsWith(".", StringComparison.Ordinal)
                    || segment.EndsWith(" ", StringComparison.Ordinal)) { failure = "Path contains an invalid project-relative segment."; return false; }
                foreach (var character in segment)
                    if (Char.IsControl(character) || "<>:\"|?*".IndexOf(character) >= 0) { failure = "Path contains an invalid file-name character."; return false; }
            }
            return true;
        }

        async Task FindCoreAsync(long version, string query, CancellationToken cancellation)
        {
            try
            {
                var result = await access.FindOnEditorThreadAsync(query, QueryLimit, QueryRequestMs, cancellation);
                if (ObserveCompletion() && version == queryVersion)
                {
                    QueryResult = result;
                    QueryFind = AICodedbProductFindResultParser.Parse(result);
                    QueryBusy = false;
                }
            }
            catch (OperationCanceledException)
            {
                if (version == queryVersion) QueryBusy = false;
            }
            catch (Exception error)
            {
                if (ObserveCompletion() && version == queryVersion)
                {
                    QueryFailure = Code(error);
                    QueryFind = null;
                    QueryBusy = false;
                }
            }
        }

        async Task RunCommandAsync(string command, Func<Task> action)
        {
            if (Busy(command)) return;
            activeCommands.Add(command);
            CommandFailure = null;
            try { await action(); }
            catch (Exception error) { CommandFailure = Code(error); }
            finally
            {
                activeCommands.Remove(command);
                Refresh();
            }
        }

        bool Busy(string command) { return activeCommands.Contains(command); }

        void InvalidateQuery()
        {
            queryVersion++;
            if (queryCancellation != null) queryCancellation.Cancel();
            queryCancellation = null;
            QueryBusy = false;
            QueryResult = null;
            QueryFind = null;
            QueryFailure = null;
        }

        void InvalidateTextSearch()
        {
            textSearchVersion++;
            if (textSearchCancellation != null) textSearchCancellation.Cancel();
            textSearchCancellation = null;
            TextSearchBusy = false;
            TextSearchRawResult = null;
            TextSearchResult = null;
            TextSearchFailure = null;
        }

        void InvalidateRead()
        {
            readVersion++;
            if (readCancellation != null) readCancellation.Cancel();
            readCancellation = null;
            ReadBusy = false;
            ReadResult = null;
            ReadFailure = null;
        }

        internal static string DisplayState(string state, bool configured)
        {
            if (String.Equals(state, "InstallationUnavailable", StringComparison.Ordinal)) return "Unavailable";
            if (!configured || String.Equals(state, "NotConfigured", StringComparison.Ordinal)) return "Not configured";
            switch (state)
            {
                case "Idle": case "StoppedAvailable": return "Stopped";
                case "Preparing": return "Preparing";
                case "Starting": return "Starting";
                case "Attached": return "Running";
                case "Stopping": return "Stopping";
                case "Aborted": return "Startup cancelled";
                case "Unconfirmed": return "State not confirmed";
                case "Unavailable": case "InstallationUnavailable": return "Unavailable";
                default: return String.IsNullOrEmpty(state) ? "Unavailable" : state;
            }
        }

        internal static string FormatResultField(Dictionary<string, object> result, string key)
        {
            if (result == null || !result.ContainsKey(key) || result[key] == null) return "";
            return FormatValue(result[key]);
        }

        static string FormatValue(object value)
        {
            if (value == null) return "";
            var dictionary = value as System.Collections.IDictionary;
            if (dictionary != null)
            {
                foreach (var name in new[] { "relative_path", "path", "file", "uri" })
                    if (dictionary.Contains(name) && dictionary[name] != null)
                        return Convert.ToString(dictionary[name], System.Globalization.CultureInfo.InvariantCulture);
                var pairs = new List<string>();
                foreach (System.Collections.DictionaryEntry pair in dictionary)
                    pairs.Add(Convert.ToString(pair.Key, System.Globalization.CultureInfo.InvariantCulture) + "=" + FormatValue(pair.Value));
                return String.Join(", ", pairs.ToArray());
            }
            var values = value as System.Collections.IEnumerable;
            if (values != null && !(value is string))
            {
                var parts = new List<string>();
                foreach (var item in values) parts.Add(FormatValue(item));
                return String.Join(", ", parts.ToArray());
            }
            return Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture);
        }

        static string Code(Exception error)
        { return (error as SessionContractException) == null ? "BACKEND_UNAVAILABLE" : ((SessionContractException)error).Code; }

        public void Dispose()
        {
            disposed = true;
            Snapshot = null;
            InvalidateQuery();
            InvalidateTextSearch();
            InvalidateRead();
        }
    }
}
