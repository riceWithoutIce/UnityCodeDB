using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Rice.AI.Codedb.Editor
{
    public sealed class SessionContractException : InvalidOperationException
    {
        public string Code { get; private set; }
        public SessionContractException(string code, string message) : base(message) { Code = code; }
    }

    // Pure System facade shared by Editor callers and the explicit PowerShell adapter.
    // It does not discover an owner, launch services, or consult legacy state.
    public static class AICodedbSessionContract
    {
        public const string AuthorityRelativePath = "AIWork/.runtime/codedb/control/supervisor";
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        private static readonly HashSet<string> Keywords = new HashSet<string>(
            ("$schema,$comment,$defs,$ref,title,description,type,properties,required,additionalProperties,const,enum," +
             "anyOf,oneOf,allOf,if,then,else,not,pattern,format,minLength,maxLength,minimum,maximum,items,maxItems,minItems,uniqueItems," +
             "contentMediaType,contentSchema").Split(','));

        private static void Fail(string message) { throw new SessionContractException("INCOMPATIBLE_SCHEMA", message); }
        private static void Conflict(string message) { throw new SessionContractException("BINDING_CONFLICT", message); }
        private static Dictionary<string, object> Obj(object value) { return value as Dictionary<string, object>; }
        private static List<object> Arr(object value) { return value as List<object>; }
        private static object Get(Dictionary<string, object> value, string name)
        { object result; return value.TryGetValue(name, out result) ? result : null; }

        public static Dictionary<string, object> ParseBytes(byte[] bytes, int maximum)
        {
            if (bytes == null || bytes.Length == 0) Fail("Empty document.");
            if (bytes.Length > maximum) throw new SessionContractException("RESPONSE_TOO_LARGE", "Document byte limit exceeded.");
            try
            {
                var text = Utf8.GetString(bytes);
                if (text[0] == '\ufeff') Fail("BOM is forbidden.");
                var value = AICodedbStrictJson.ParseObject(text, "Session contract");
                ExactNumbers(value);
                return value;
            }
            catch (SessionContractException) { throw; }
            catch (Exception e) when (e is InvalidOperationException || e is DecoderFallbackException)
            { throw new SessionContractException("INCOMPATIBLE_SCHEMA", e.Message); }
        }

        private static void ExactNumbers(object value)
        {
            if (value is double || value is long && Math.Abs((decimal)(long)value) > 9007199254740991m)
                Fail("Expected an exact integer in the safe wire range.");
            var d = Obj(value); var a = Arr(value);
            if (d != null) foreach (var v in d.Values) ExactNumbers(v);
            if (a != null) foreach (var v in a) ExactNumbers(v);
        }

        private static Dictionary<string, object> Schema(string directory, string name)
        {
            if (!new[] { "snapshot-wire", "source-wire", "source-content", "publication-state" }.Contains(name)) Fail("Unknown contract.");
            return ParseBytes(File.ReadAllBytes(Path.Combine(directory, name + ".schema.json")), 262144);
        }

        public static Dictionary<string, object> ParseDocument(byte[] bytes, string name, string schemaDirectory)
        {
            var value = ParseBytes(bytes, name == "publication-state" ? 4194304 : 65536);
            var schema = Schema(schemaDirectory, name);
            Validate(value, schema, schema, 0);
            Semantic(value, schemaDirectory);
            return value;
        }

        private static bool Same(object a, object b)
        {
            var da = Obj(a); var db = Obj(b); var aa = Arr(a); var ab = Arr(b);
            if (da != null || db != null) return da != null && db != null && da.Count == db.Count &&
                da.All(kv => db.ContainsKey(kv.Key) && Same(kv.Value, db[kv.Key]));
            if (aa != null || ab != null) return aa != null && ab != null && aa.Count == ab.Count && aa.Zip(ab, Same).All(x => x);
            return Equals(a, b);
        }

        private static bool Matches(object value, object schema, Dictionary<string, object> root, int depth)
        { try { Validate(value, schema, root, depth + 1); return true; } catch (SessionContractException) { return false; } }

        // Closed vocabulary for the four packaged contracts. An unsupported assertion fails closed.
        private static void Validate(object value, object raw, Dictionary<string, object> root, int depth)
        {
            if (depth > 128) Fail("Contract recursion exceeded.");
            if (raw is bool) { if (!(bool)raw) Fail("Rejected contract."); return; }
            var s = Obj(raw); if (s == null) Fail("Invalid contract object.");
            foreach (var key in s.Keys) if (!Keywords.Contains(key)) Fail("Unsupported contract keyword: " + key);
            var reference = Get(s, "$ref") as string;
            if (reference != null)
            {
                if (!reference.StartsWith("#/$defs/", StringComparison.Ordinal)) Fail("External reference forbidden.");
                var name = reference.Substring(8); var defs = Obj(root["$defs"]);
                if (!defs.ContainsKey(name)) Fail("Unknown contract reference.");
                Validate(value, defs[name], root, depth + 1);
                var tag = name.StartsWith("wire_", StringComparison.Ordinal) ? name.Substring(5) : name;
                if (tag == "time") UtcMilliseconds(value as string);
                if (tag == "reason" && (Utf8.GetByteCount((string)value) > 1024 || Regex.IsMatch((string)value, "[\u0000-\u001f\u007f-\u009f]"))) Fail("Invalid reason text.");
            }
            foreach (var key in new[] { "allOf", "anyOf", "oneOf" })
            {
                var list = Arr(Get(s, key)); if (list == null) continue;
                if (key == "allOf") { foreach (var sub in list) Validate(value, sub, root, depth + 1); }
                else { var count = list.Count(sub => Matches(value, sub, root, depth)); if (key == "anyOf" ? count == 0 : count != 1) Fail("Contract alternative differs."); }
            }
            if (s.ContainsKey("not") && Matches(value, s["not"], root, depth)) Fail("Prohibited value.");
            if (s.ContainsKey("if"))
            { var key = Matches(value, s["if"], root, depth) ? "then" : "else"; if (s.ContainsKey(key)) Validate(value, s[key], root, depth + 1); }
            if (s.ContainsKey("const") && !Same(value, s["const"])) Fail("Constant differs.");
            if (s.ContainsKey("enum") && !Arr(s["enum"]).Any(x => Same(value, x))) Fail("Unknown enumeration value.");
            var type = Get(s, "type") as string;
            if (type != null)
            {
                var ok = type == "object" ? Obj(value) != null : type == "array" ? Arr(value) != null :
                    type == "string" ? value is string : type == "integer" ? value is long :
                    type == "boolean" ? value is bool : type == "null" && value == null;
                if (!ok) Fail("Wrong exact JSON type.");
            }
            if (value is long)
            {
                if (s.ContainsKey("minimum") && (long)value < (long)s["minimum"] || s.ContainsKey("maximum") && (long)value > (long)s["maximum"]) Fail("Number out of range.");
            }
            if (value is string)
            {
                var text = (string)value; var count = text.Length - text.Count(char.IsHighSurrogate);
                if (s.ContainsKey("minLength") && count < (long)s["minLength"] || s.ContainsKey("maxLength") && count > (long)s["maxLength"]) Fail("String length differs.");
                if (s.ContainsKey("pattern") && !Regex.IsMatch(text, (string)s["pattern"], RegexOptions.CultureInvariant)) Fail("Pattern differs.");
                if (s.ContainsKey("format")) { if ((string)s["format"] != "date-time") Fail("Unknown format."); UtcMilliseconds(text); }
            }
            var d = Obj(value);
            if (d != null)
            {
                foreach (var key in Arr(Get(s, "required")) ?? new List<object>()) if (!d.ContainsKey((string)key)) Fail("Missing required field: " + key);
                var props = Obj(Get(s, "properties"));
                foreach (var kv in d)
                    if (props != null && props.ContainsKey(kv.Key)) Validate(kv.Value, props[kv.Key], root, depth + 1);
                    else if (Equals(Get(s, "additionalProperties"), false)) Fail("Unknown field: " + kv.Key);
            }
            var a = Arr(value);
            if (a != null)
            {
                if (s.ContainsKey("minItems") && a.Count < (long)s["minItems"] || s.ContainsKey("maxItems") && a.Count > (long)s["maxItems"]) Fail("Array count differs.");
                if (Equals(Get(s, "uniqueItems"), true)) for (var i = 0; i < a.Count; i++) for (var j = 0; j < i; j++) if (Same(a[i], a[j])) Fail("Duplicate item.");
                if (s.ContainsKey("items")) foreach (var item in a) Validate(item, s["items"], root, depth + 1);
            }
        }

        public static long UtcMilliseconds(string value)
        {
            if (value == null || value.Length > 64 || !Regex.IsMatch(value, @"\A[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z\z")) Fail("Invalid UTC timestamp.");
            // Calendar check at seconds precision; fractions stay in original bytes for hashing.
            DateTimeOffset instant;
            if (!DateTimeOffset.TryParseExact(value.Substring(0, 19) + "Z", "yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal, out instant)) Fail("Invalid UTC calendar time.");
            var dot = value.IndexOf('.'); var ms = 0;
            if (dot >= 0) ms = int.Parse((value.Substring(dot + 1, value.Length - dot - 2) + "000").Substring(0, 3), CultureInfo.InvariantCulture);
            return (instant.UtcDateTime.Ticks - 621355968000000000L) / 10000 + ms;
        }

        public static string HashBytes(byte[] bytes)
        { using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant(); }

        private static void Semantic(object value, string directory)
        {
            var d = Obj(value); if (d == null) { var a = Arr(value); if (a != null) foreach (var item in a) Semantic(item, directory); return; }
            if (Equals(Get(d, "kind"), "codedb_source_fact"))
            {
                var bytes = Utf8.GetBytes((string)d["fact_json"]);
                if (HashBytes(bytes) != (string)d["fact_sha256"]) Fail("Raw SourceFact hash differs.");
                var inner = ParseDocument(bytes, "source-content", directory);
                if ((string)inner["kind"] != (string)d["source_kind"] + "_fact") Fail("Source content kind differs.");
            }
            foreach (var kv in d)
            {
                if ((kv.Key == "project_root" || kv.Key == "relative_path") && kv.Value is string && ((string)kv.Value).Length > 4096) Fail("UTF-16 path limit exceeded.");
                if (kv.Key == "relative_path")
                {
                    var p = (string)kv.Value;
                    if (p.Contains("\\") || Regex.IsMatch(p, "[\u0000-\u001f\u007f-\u009f:]") || p.Split('/').Any(x => x == "" || x == "." || x == "..")) Fail("Unsafe record path.");
                }
                Semantic(kv.Value, directory);
            }
            if (Equals(Get(d, "kind"), "operation_fact") && d["preflight"] != null)
            {
                var p = Obj(d["preflight"]); var elapsed = UtcMilliseconds((string)p["valid_until"]) - UtcMilliseconds((string)p["observed_at"]);
                if (elapsed < 0 || elapsed > 10000) Fail("Preflight validity exceeds window.");
            }
        }

        public static void AssertNoReparse(string root, string candidate)
        {
            var basis = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var full = Path.GetFullPath(candidate);
            if (!full.Equals(basis, StringComparison.OrdinalIgnoreCase) && !full.StartsWith(basis + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) Conflict("Path escapes project.");
            for (var current = full; !string.IsNullOrEmpty(current); current = Path.GetDirectoryName(current))
            {
                try { if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) Conflict("Redirected path."); }
                catch (FileNotFoundException) { } catch (DirectoryNotFoundException) { }
            }
        }

        public static Dictionary<string, string> LocateProject(string projectRoot)
        {
            if (string.IsNullOrEmpty(projectRoot)) Conflict("Absolute project root required.");
            var portable = projectRoot.Replace('\\', '/');
            if (!Regex.IsMatch(portable, @"\A(?:[A-Za-z]:/|//(?![?.]/)[^/]+/[^/]+(?:/|$))") ||
                portable.Split('/').Any(part => part != "." && part != ".." && (part.EndsWith(".", StringComparison.Ordinal) || part.EndsWith(" ", StringComparison.Ordinal))))
                Conflict("Fully qualified Windows path without trailing dot/space aliases required.");
            var root = Path.GetFullPath(projectRoot);
            // Preserve a volume/share root; trimming G:\ to G: would reintroduce
            // a drive-relative path after the fully-qualified input check.
            if (root.Length > Path.GetPathRoot(root).Length) root = root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            if (root.Length > 4096) Conflict("Project path exceeds limit.");
            AssertNoReparse(root, root);
            foreach (var marker in new[] { "Assets", "Packages/manifest.json", "ProjectSettings/ProjectVersion.txt" })
            {
                var p = Path.Combine(root, marker); AssertNoReparse(root, p);
                if (marker == "Assets" ? !Directory.Exists(p) : !File.Exists(p)) Conflict("Unity marker missing.");
            }
            var authority = Path.GetFullPath(Path.Combine(root, AuthorityRelativePath)); AssertNoReparse(root, authority);
            return new Dictionary<string, string> { { "project_root", root }, { "project_identity", "sha256:" + HashBytes(Utf8.GetBytes(root.ToLowerInvariant().Replace('\\', '/'))) },
                { "control_root", Path.GetDirectoryName(authority) }, { "authority_relative_path", AuthorityRelativePath }, { "authority_root", authority } };
        }

        public static void GateIdentity(Dictionary<string, object> document, Dictionary<string, string> location,
            byte[] expectedBindingBytes, string schemaDirectory)
        {
            var expected = ParseBytes(expectedBindingBytes, 65536); var schema = Schema(schemaDirectory, "source-wire");
            Validate(expected, Obj(schema["$defs"])["wire_binding"], schema, 0);
            if (!Equals(Get(document, "project_identity"), location["project_identity"])) Conflict("Project identity differs.");
            var actual = Obj(Get(document, "binding")); if (actual == null) Fail("Complete binding required.");
            Validate(actual, Obj(schema["$defs"])["wire_binding"], schema, 0);
            foreach (var kv in expected.Where(x => x.Key != "owner_epoch")) if (!Same(Get(actual, kv.Key), kv.Value)) Conflict("Binding differs: " + kv.Key);
            if (!Same(actual["owner_epoch"], expected["owner_epoch"])) throw new SessionContractException("OWNER_EPOCH_INVALIDATED", "Owner epoch differs.");
        }
    }
}
