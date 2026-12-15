using System;
using System.Collections.Generic;
using System.Globalization;

namespace Rice.AI.Codedb.Editor
{
    /// <summary>
    /// A single path reported by the backend Find text contract.
    /// </summary>
    internal sealed class AICodedbProductFindHit
    {
        internal string Path { get; }
        internal int? StartLine { get; }
        internal int? EndLine { get; }
        internal string Lanes { get; }

        internal AICodedbProductFindHit(string path, int? startLine, int? endLine, string lanes)
        {
            Path = path;
            StartLine = startLine;
            EndLine = endLine;
            Lanes = lanes ?? string.Empty;
        }

        internal string Location
        {
            get
            {
                if (!StartLine.HasValue)
                    return Path;
                if (EndLine.HasValue && EndLine.Value != StartLine.Value)
                    return Path + ":" + StartLine.Value.ToString(CultureInfo.InvariantCulture)
                        + "-" + EndLine.Value.ToString(CultureInfo.InvariantCulture);
                return Path + ":" + StartLine.Value.ToString(CultureInfo.InvariantCulture);
            }
        }
    }

    /// <summary>
    /// Parsed Find presentation data. The original backend dictionary remains
    /// available so text, completeness and source_refs are never synthesized.
    /// </summary>
    internal sealed class AICodedbProductFindResult
    {
        internal Dictionary<string, object> RawResult { get; }
        internal string Text { get; }
        internal string Completeness { get; }
        internal string SourceRefs { get; }
        internal IReadOnlyList<AICodedbProductFindHit> Hits { get; }
        internal int RejectedHitCount { get; }

        internal AICodedbProductFindResult(Dictionary<string, object> rawResult, string text,
            string completeness, string sourceRefs, IReadOnlyList<AICodedbProductFindHit> hits,
            int rejectedHitCount)
        {
            RawResult = rawResult;
            Text = text ?? string.Empty;
            Completeness = completeness ?? string.Empty;
            SourceRefs = sourceRefs ?? string.Empty;
            Hits = hits ?? new AICodedbProductFindHit[0];
            RejectedHitCount = Math.Max(0, rejectedHitCount);
        }
    }

    /// <summary>
    /// Strict parser for the backend's line-oriented Find output. It accepts
    /// only explicit [HIT] lines and never guesses paths from arbitrary text.
    /// </summary>
    internal static class AICodedbProductFindResultParser
    {
        internal static AICodedbProductFindResult Parse(Dictionary<string, object> result)
        {
            var text = ReadString(result, "text");
            var hits = new List<AICodedbProductFindHit>();
            var rejected = 0;
            var lines = text.Split(new[] { "\r\n", "\n", "\r" }, StringSplitOptions.None);
            foreach (var line in lines)
            {
                if (!line.StartsWith("[HIT] ", StringComparison.Ordinal)
                    && (line.Length == 0 || !Char.IsDigit(line[0])))
                    continue;
                AICodedbProductFindHit hit;
                if (TryParseHit(line, out hit))
                    hits.Add(hit);
                else
                    rejected++;
            }

            return new AICodedbProductFindResult(
                result,
                text,
                ReadString(result, "completeness"),
                FormatSourceRefs(result),
                hits,
                rejected);
        }

        internal static bool TryParseHit(string line, out AICodedbProductFindHit hit)
        {
            hit = null;
            if (String.IsNullOrEmpty(line))
                return false;

            var location = line.StartsWith("[HIT] ", StringComparison.Ordinal)
                ? line.Substring(6)
                : NumberedLocation(line);
            if (location == null)
                return false;
            if (location.Length == 0)
                return false;

            string lanes;
            if (!TryStripLanes(ref location, out lanes))
                return false;

            int? startLine;
            int? endLine;
            if (!TryStripLineRange(ref location, out startLine, out endLine))
                return false;
            if (!IsProjectRelativePath(location))
                return false;

            hit = new AICodedbProductFindHit(location, startLine, endLine, lanes);
            return true;
        }

        // The product Entry currently emits numbered Find rows with an
        // explicit score suffix. Accept that canonical form alongside the
        // wrapper's [HIT] form; arbitrary prose is never treated as a path.
        private static string NumberedLocation(string line)
        {
            var dot = line.IndexOf(". ", StringComparison.Ordinal);
            if (dot <= 0)
                return null;
            for (var i = 0; i < dot; i++)
                if (!Char.IsDigit(line[i]))
                    return null;
            var location = line.Substring(dot + 2);
            const string marker = " (score: ";
            if (!location.EndsWith(")", StringComparison.Ordinal))
                return null;
            var scoreStart = location.LastIndexOf(marker, StringComparison.Ordinal);
            if (scoreStart <= 0 || scoreStart + marker.Length >= location.Length - 1)
                return null;
            var score = location.Substring(scoreStart + marker.Length, location.Length - scoreStart - marker.Length - 1);
            foreach (var character in score)
                if (!(Char.IsDigit(character) || character == '.'))
                    return null;
            return location.Substring(0, scoreStart);
        }

        private static bool TryStripLanes(ref string location, out string lanes)
        {
            lanes = string.Empty;
            if (!location.EndsWith("]", StringComparison.Ordinal))
                return true;

            var marker = location.LastIndexOf(" [", StringComparison.Ordinal);
            if (marker < 0)
                return false;
            var value = location.Substring(marker + 2, location.Length - marker - 3);
            if (value.Length == 0 || value.IndexOfAny(new[] { '[', ']' }) >= 0)
                return false;
            foreach (var character in value)
            {
                if (!(Char.IsLetterOrDigit(character) || character == '+' || character == '-' || character == '_'))
                    return false;
            }
            lanes = value;
            location = location.Substring(0, marker);
            return location.Length > 0;
        }

        private static bool TryStripLineRange(ref string location, out int? startLine, out int? endLine)
        {
            startLine = null;
            endLine = null;
            var colon = location.LastIndexOf(':');
            if (colon < 0)
                return true;
            if (colon == 0 || colon == location.Length - 1)
                return false;

            var suffix = location.Substring(colon + 1);
            var dash = suffix.IndexOf('-');
            var startText = dash < 0 ? suffix : suffix.Substring(0, dash);
            var endText = dash < 0 ? null : suffix.Substring(dash + 1);
            int start;
            if (!Int32.TryParse(startText, NumberStyles.None, CultureInfo.InvariantCulture, out start) || start < 1)
                return false;
            if (dash >= 0)
            {
                int end;
                if (endText.Length == 0 || !Int32.TryParse(endText, NumberStyles.None, CultureInfo.InvariantCulture, out end)
                    || end < start)
                    return false;
                endLine = end;
            }
            startLine = start;
            location = location.Substring(0, colon);
            return location.Length > 0;
        }

        private static bool IsProjectRelativePath(string path)
        {
            if (String.IsNullOrEmpty(path) || !String.Equals(path, path.Trim(), StringComparison.Ordinal)
                || path.StartsWith("/", StringComparison.Ordinal) || path.StartsWith("\\", StringComparison.Ordinal)
                || path.IndexOf('\\') >= 0 || path.IndexOf(':') >= 0)
                return false;
            var rootEnd = path.IndexOf('/');
            if (rootEnd <= 0)
                return false;
            var root = path.Substring(0, rootEnd);
            if (!String.Equals(root, "Assets", StringComparison.Ordinal)
                && !String.Equals(root, "Packages", StringComparison.Ordinal)
                && !String.Equals(root, "ProjectSettings", StringComparison.Ordinal))
                return false;
            foreach (var segment in path.Split('/'))
            {
                if (segment.Length == 0 || segment == "." || segment == ".."
                    || segment.EndsWith(".", StringComparison.Ordinal)
                    || segment.EndsWith(" ", StringComparison.Ordinal))
                    return false;
                foreach (var character in segment)
                    if (Char.IsControl(character) || "<>\":|?*".IndexOf(character) >= 0)
                        return false;
            }
            return true;
        }

        private static string ReadString(Dictionary<string, object> result, string key)
        {
            if (result == null || !result.ContainsKey(key) || result[key] == null)
                return string.Empty;
            return Convert.ToString(result[key], CultureInfo.InvariantCulture) ?? string.Empty;
        }

        private static string FormatSourceRefs(Dictionary<string, object> result)
        {
            if (result == null || !result.ContainsKey("source_refs") || result["source_refs"] == null)
                return string.Empty;
            var values = result["source_refs"] as System.Collections.IEnumerable;
            if (values == null || result["source_refs"] is string)
                return ReadString(result, "source_refs");
            var parts = new List<string>();
            foreach (var value in values)
                parts.Add(Convert.ToString(value, CultureInfo.InvariantCulture) ?? string.Empty);
            return String.Join(", ", parts.ToArray());
        }
    }
}
