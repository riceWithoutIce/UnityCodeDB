// Offline environment seams only. The complete reader and strict parser compile
// unchanged alongside these stubs. This does not validate Unity/action journals.
using System;
using System.IO;
using System.Text;
using System.Security.Cryptography;
using System.Collections.Generic;
namespace Rice.AI.Codedb.Editor
{
    internal sealed class AICodedbEditorExecutionContext
    {
        internal string ProjectRoot, PackageRoot;
    }
    internal static class AICodedbPaths
    {
        internal static string FixtureRoot;
        internal static string GetManagerActionProjectKey(AICodedbEditorExecutionContext c)
        {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(c.ProjectRoot.Replace('\\','/').ToLowerInvariant()))).Replace("-", "").ToLowerInvariant();
        }
        internal static string GetManagerActionPackageKey(AICodedbEditorExecutionContext c) { return "fixture-package"; }
        internal static string GetManagerActionIndexPath(AICodedbEditorExecutionContext c, string id) { return Path.Combine(FixtureRoot, "index.json"); }
        internal static string NormalizePath(string p) { return Path.GetFullPath(p).Replace('\\','/'); }
    }
    internal static class AICodedbSupervisorProtocol
    {
        internal static bool IsManagerActionId(string id) { return id == new string('6',32); }
    }
    internal static class AICodedbProcessRunner
    {
        internal static void ValidateActionManifest(AICodedbEditorExecutionContext c, string id) { }
    }
    internal sealed class FixtureContract { internal object ControlContract = new object(); }
    internal static class AICodedbPackageRuntimeContractStore
    {
        internal static FixtureContract Read(string p) { return new FixtureContract(); }
    }
    internal static class AICodedbSupervisorLauncher
    {
        internal static string GetSupervisorRuntimePath(string p, object c) { return Path.Combine(p,"runtime"); }
    }
    internal sealed class AICodedbCommandResult
    {
        internal int ExitCode;
        internal AICodedbCommandResult(int exitCode, string stdout, string stderr, bool timedOut,
            bool authoritativeTerminalEvidence, string actionId, AICodedbSupervisorTerminalEvidence supervisorTerminalEvidence,
            string supervisorHandoffWarningCode, string supervisorHandoffWarningDetail) { ExitCode=exitCode; }
    }
    internal sealed class AICodedbManagerActionRecoveryOutcome
    {
        internal string State;
        internal AICodedbCommandResult Result;
        internal static AICodedbManagerActionRecoveryOutcome NotFound(string s) { return new AICodedbManagerActionRecoveryOutcome {State="NotFound"}; }
        internal static AICodedbManagerActionRecoveryOutcome Pending(string s) { return new AICodedbManagerActionRecoveryOutcome {State="Pending"}; }
        internal static AICodedbManagerActionRecoveryOutcome Conflict(string s) { return new AICodedbManagerActionRecoveryOutcome {State="Conflict"}; }
        internal static AICodedbManagerActionRecoveryOutcome Terminal(AICodedbCommandResult r) { return new AICodedbManagerActionRecoveryOutcome {State="Terminal",Result=r}; }
    }
    public static class ChildExecutionTerminalFixture
    {
        public static string ArgvJson(string[] argv)
        {
            var escape=typeof(AICodedbSupervisorTerminalEvidence).GetMethod("Escape",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Static);
            var b=new StringBuilder("[");
            for(var i=0;i<argv.Length;i++) { if(i!=0)b.Append(',');b.Append('"').Append((string)escape.Invoke(null,new object[]{argv[i]})).Append('"'); }
            return b.Append(']').ToString();
        }
        private static string S(Dictionary<string,object> d,string k) { return AICodedbStrictJson.GetRequiredString(d,k,"fixture"); }
        private static string Q(string s) { return "\""+s.Replace("\\","\\\\").Replace("\"","\\\"")+"\""; }
        public static string Read(string source,string project,string package,string output)
        {
            var op=AICodedbStrictJson.ReadObject(source,262144,"original producer operation");
            var c=new AICodedbEditorExecutionContext {ProjectRoot=project,PackageRoot=package};
            AICodedbPaths.FixtureRoot=output;
            var action=new string('6',32);var runtime=Path.Combine(project,"runtime");
            File.WriteAllText(Path.Combine(output,"index.json"),"{\"title\":\"Uninstall CodeDB from Project\",\"state\":\"pending\",\"action_id\":"+Q(action)+
                ",\"project_key\":"+Q(AICodedbPaths.GetManagerActionProjectKey(c))+",\"package_key\":\"fixture-package\",\"project_root\":"+Q(project)+",\"package_root\":"+Q(package)+"}");
            var fields=new StringBuilder("{\"schema_version\":1,\"managed_by\":\"com.rice.ai-codedb\",\"terminal_binding_schema_version\":1");
            foreach(var k in new[]{"manager_action_id","project_identity","root","runtime","owner_epoch","request_id","selected_instance_id","selected_generation_id","runtime_contract_sha256"})
                fields.Append(',').Append(Q(k)).Append(':').Append(Q(S(op,k)));
            fields.Append(",\"package_root\":").Append(Q(package)).Append(",\"operation_ids\":[").Append(Q(S(op,"operation_id"))).Append("],\"latest_operation_id\":").Append(Q(S(op,"operation_id"))).Append('}');
            Directory.CreateDirectory(Path.Combine(runtime,"manager-actions"));Directory.CreateDirectory(Path.Combine(runtime,"operation-history"));
            File.WriteAllText(Path.Combine(runtime,"manager-actions",action+".json"),fields.ToString());
            File.Copy(source,Path.Combine(runtime,"operation-history",S(op,"operation_id")+".json"),true);
            var outcome=AICodedbSupervisorTerminalEvidence.Read(c,action);
            if(outcome.State=="Terminal" && outcome.Result.ExitCode!=AICodedbStrictJson.GetRequiredInt32(AICodedbStrictJson.RequireObject(op["result"],"result"),"exit_code","result"))
                throw new InvalidOperationException("Original failure was changed.");
            return outcome.State;
        }
    }
}
