using System;
using System.Collections.Generic;
using System.Globalization;

namespace Rice.AI.Codedb.Editor
{
    internal sealed class AICodedbProductTextSearchHit
    {
        internal string Path { get; }
        internal AICodedbProductTextSearchHit(string path) { Path = path; }
    }

    internal sealed class AICodedbProductTextSearchResult
    {
        internal Dictionary<string, object> RawResult { get; }
        internal string Text { get; }
        internal string Completeness { get; }
        internal string SourceRefs { get; }
        internal IReadOnlyList<AICodedbProductTextSearchHit> Hits { get; }
        internal int RejectedHitCount { get; }

        internal AICodedbProductTextSearchResult(Dictionary<string, object> rawResult, string text,
            string completeness, string sourceRefs, IReadOnlyList<AICodedbProductTextSearchHit> hits, int rejectedHitCount)
        {
            RawResult = rawResult;
            Text = text ?? string.Empty;
            Completeness = completeness ?? string.Empty;
            SourceRefs = sourceRefs ?? string.Empty;
            Hits = hits ?? new AICodedbProductTextSearchHit[0];
            RejectedHitCount = Math.Max(0, rejectedHitCount);
        }
    }

    // Pinned provider format: format_line_hits emits exactly two spaces before
    // each file header and four spaces before each L<line> body row. Only the
    // two-space file headers become selectable paths.
    internal static class AICodedbProductTextSearchResultParser
    {
        internal static AICodedbProductTextSearchResult Parse(Dictionary<string, object> result)
        {
            var text = ReadString(result, "text");
            var hits = new List<AICodedbProductTextSearchHit>();
            var rejected = 0;
            var lines = text.Split(new[] { "\r\n", "\n", "\r" }, StringSplitOptions.None);
            foreach (var line in lines)
            {
                if (line.Length < 3 || line[0] != ' ' || line[1] != ' ' || line[2] == ' ')
                    continue;
                var path = line.Substring(2);
                if (IsProjectRelativePath(path)) hits.Add(new AICodedbProductTextSearchHit(path));
                else rejected++;
            }
            return new AICodedbProductTextSearchResult(result, text, ReadString(result, "completeness"),
                FormatSourceRefs(result), hits, rejected);
        }

        internal static bool IsProjectRelativePath(string path)
        {
            if (String.IsNullOrEmpty(path) || !String.Equals(path, path.Trim(), StringComparison.Ordinal)
                || path.StartsWith("/", StringComparison.Ordinal) || path.StartsWith("\\", StringComparison.Ordinal)
                || path.IndexOf('\\') >= 0 || path.IndexOf(':') >= 0)
                return false;
            var rootEnd = path.IndexOf('/');
            if (rootEnd <= 0) return false;
            var root = path.Substring(0, rootEnd);
            if (!String.Equals(root, "Assets", StringComparison.Ordinal)
                && !String.Equals(root, "Packages", StringComparison.Ordinal)
                && !String.Equals(root, "ProjectSettings", StringComparison.Ordinal)) return false;
            foreach (var segment in path.Split('/'))
            {
                if (segment.Length == 0 || segment == "." || segment == ".."
                    || segment.EndsWith(".", StringComparison.Ordinal) || segment.EndsWith(" ", StringComparison.Ordinal)) return false;
                foreach (var character in segment)
                    if (Char.IsControl(character) || "<>\":|?*".IndexOf(character) >= 0) return false;
            }
            return true;
        }

        static string ReadString(Dictionary<string, object> result, string key)
        {
            if (result == null || !result.ContainsKey(key) || result[key] == null) return string.Empty;
            return Convert.ToString(result[key], CultureInfo.InvariantCulture) ?? string.Empty;
        }

        static string FormatSourceRefs(Dictionary<string, object> result)
        {
            if (result == null || !result.ContainsKey("source_refs") || result["source_refs"] == null) return string.Empty;
            var values = result["source_refs"] as System.Collections.IEnumerable;
            if (values == null || result["source_refs"] is string) return ReadString(result, "source_refs");
            var parts = new List<string>();
            foreach (var value in values) parts.Add(Convert.ToString(value, CultureInfo.InvariantCulture) ?? string.Empty);
            return String.Join(", ", parts.ToArray());
        }
    }
}
