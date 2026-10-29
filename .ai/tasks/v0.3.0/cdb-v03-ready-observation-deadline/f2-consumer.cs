using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    public static class F2Consumer
    {
        static readonly List<object> Checks = new List<object>();
        static void Check(bool ok, string name) { if (!ok) throw new InvalidOperationException("FAIL " + name); Checks.Add(name); }
        static string Text(Dictionary<string,object> o,string k) => (string)o[k];
        static Dictionary<string,object> Obj(object o) => (Dictionary<string,object>)o;
        static Task<bool> Refresh(AICodedbEditorExecutionContext c, DateTimeOffset d)
        {
            var m=typeof(AICodedbEditorLifecycle).GetMethod("RefreshIntegrationStatusAsync",BindingFlags.NonPublic|BindingFlags.Static,
                null,new[]{typeof(AICodedbEditorExecutionContext),typeof(CancellationToken),typeof(DateTimeOffset)},null);
            if(m==null) throw new InvalidOperationException("F2 lifecycle overload was not found.");
            return (Task<bool>)m.Invoke(null,new object[]{c,CancellationToken.None,d});
        }
        static void Unconfirmed(string name)
        {
            AICodedbEditorLifecycle.TryGetCachedLifecycleStatus(out _,out var p,out _,out _,out _,out _);
            var s=AICodedbStatusSnapshot.CreateCachedStatus("F2",p,false,AICodedbCoordinatorFailureCategory.NotEvaluated,null);
            Check(s.IsObservationUnconfirmed,name);
        }
        static void ClearPreflightCache()
        {
            var f=typeof(AICodedbEditorLifecycle).GetField("_removalPreflightCache",BindingFlags.NonPublic|BindingFlags.Static);
            if(f==null) throw new InvalidOperationException("F2 preflight cache field missing."); f.SetValue(null,null);
        }
        public static string Run(string packetFile)
        {
            var input=AICodedbStrictJson.ParseObject(File.ReadAllText(packetFile),"F2 input");
            var c=new AICodedbEditorExecutionContext(UnityEngine.RuntimePlatform.WindowsEditor,Text(input,"project_root"),Text(input,"package_root"),"F2");
            // Normal lifecycle IPC path: production Bridge observation, then
            // lifecycle-owned awaited preflight and final acceptance.
            var ok=Refresh(c,DateTimeOffset.UtcNow.AddSeconds(15)).GetAwaiter().GetResult();
            Check(ok,"ipc-observation-preflight-accepts");
            AICodedbEditorLifecycle.TryGetCachedLifecycleStatus(out _,out var product,out _,out _,out _,out _);
            Check(product.State==AICodedbProductState.Ready,"ipc-final-Ready:"+product.State+":"+product.Detail+":"+product.DiagnosticDetail);
            var selection=Text(input,"selection_path");
            var original=File.ReadAllText(selection);
            // Cross-stage exhaustion: a slow classifier leaves only the
            // remaining attempt budget for awaited removal preflight.
            File.WriteAllText(Path.Combine(c.ProjectRoot,"classifier-delay.txt"),"8000");
            File.WriteAllText(Path.Combine(c.ProjectRoot,"preflight-delay.txt"),"8000");
            ClearPreflightCache();
            var started=DateTimeOffset.UtcNow;
            ok=Refresh(c,started.AddSeconds(15)).GetAwaiter().GetResult();
            var elapsed=(DateTimeOffset.UtcNow-started).TotalMilliseconds;
            Check(!ok && elapsed>=14000 && elapsed<17500,"shared-budget-exhaustion-across-observation-and-preflight:"+elapsed);
            Unconfirmed("budget-exhaustion-unconfirmed");
            // Late acceptance: mutate the selected activation epoch while the
            // bounded preflight is running. Final selection guard must reject.
            File.WriteAllText(Path.Combine(c.ProjectRoot,"classifier-delay.txt"),"0");
            File.WriteAllText(Path.Combine(c.ProjectRoot,"preflight-delay.txt"),"2500");
            ClearPreflightCache();
            var late=Task.Run(()=>Refresh(c,DateTimeOffset.UtcNow.AddSeconds(15)).GetAwaiter().GetResult());
            Thread.Sleep(350);
            var mutated=original.Replace(Text(AICodedbStrictJson.ParseObject(original,"selection"),"activation_epoch"),new string('f',32));
            File.WriteAllText(selection,mutated);
            Check(!late.GetAwaiter().GetResult(),"selection-change-rejects-late-final-acceptance");
            Unconfirmed("selection-change-unconfirmed");
            File.WriteAllText(selection,original);
            File.WriteAllText(Path.Combine(c.ProjectRoot,"classifier-delay.txt"),"0");
            File.WriteAllText(Path.Combine(c.ProjectRoot,"preflight-delay.txt"),"0");
            return AICodedbSupervisorBridge.SerializeJsonObject(new Dictionary<string,object>{{"status","PASS"},{"evidence","ASSEMBLED_F2_LIFECYCLE_ISOLATED"},{"checks",Checks},{"unity",0L},{"provider",0L},{"not_run","native Unity scheduling/Play/reopen; real Provider/Test8"},{"synthetic","lower installation facts; Application boundary; production IPC; selection activation mutation"}});
        }
    }
}
