using System;
using System.Collections.Generic;
using System.IO;
using System.Globalization;
using UnityEngine;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    public static class AssembledConsumer
    {
        private static readonly List<object> Checks = new List<object>();
        private static AICodedbEditorExecutionContext Context;
        private static AICodedbPackageRuntimeContract Contract;
        private static AICodedbManagerStatusBoundary Boundary;
        private static void Check(bool condition, string name)
        {
            if (!condition) throw new InvalidOperationException("FAIL " + name);
            Checks.Add(name);
        }
        private static Dictionary<string, object> Obj(object value) => (Dictionary<string, object>)value;
        private static string Text(Dictionary<string, object> value, string name) => (string)value[name];
        private static Dictionary<string, object> Clone(Dictionary<string, object> value) =>
            AICodedbStrictJson.ParseObject(AICodedbSupervisorBridge.SerializeJsonObject(value), "adversarial clone");
        private static AICodedbIntegrationObservation Read(Dictionary<string, object> packet, out AICodedbCommandResult result)
        {
            var response = Obj(packet["response"]);
            var status = Obj(response["status"]);
            var paired = AICodedbSupervisorBridge.ParseStatusResponse(
                AICodedbSupervisorBridge.SerializeJsonObject(response), Context.ProjectRoot,
                Contract.Target.GenerationId, Contract.Target.GenerationId, Contract.Sha256, "CURRENT",
                AICodedbSupervisorLauncher.GetSupervisorRuntimePath(Context.ProjectRoot, Contract.ControlContract),
                Contract.ControlContract, Text(status, "selected_instance_id"), Contract.OwnerIdentityVersion,
                Text(status, "activation_epoch"), AICodedbStrictJson.GetRequiredInt32(status,"supervisor_pid","fixture"));
            var command = Obj(response["result"]);
            result = new AICodedbCommandResult(0, Text(command, "stdout"), Text(command, "stderr"), false);
            return AICodedbIntegrationObservation.Read(result, Context, paired);
        }
        private static bool Publish(Dictionary<string, object> packet)
        {
            var observation = Read(packet, out var result);
            return AICodedbEditorLifecycle.TryPublishIntegrationObservation(result, observation, observation.Product);
        }
        private static void PublishManagement(Dictionary<string, object> packet, string expected)
        {
            var observation=Read(packet,out var result);
            Check(observation.RuntimeSnapshot==null,"F02-management-null-runtime-"+expected);
            AICodedbEditorLifecycle.TryGetCachedLifecycleStatus(out _,out _,out _,out _,out _,out var before);
            AICodedbEditorLifecycle.PublishLifecycleStatusCache(result,observation.Product,true,null,null);
            AICodedbEditorLifecycle.TryGetCachedLifecycleStatus(out _,out var product,out _,out var snapshot,out _,out var after);
            Check(after>before && ReferenceEquals(product.Observation,observation) && snapshot==null,
                "F02-lifecycle-explicit-null-pair-"+expected);
            Display(expected);
        }
        private static AICodedbStatusSnapshot Display(string expected, bool expectTerminal = false)
        {
            Check(AICodedbEditorLifecycle.TryGetCachedLifecycleStatus(out var result, out var product,
                out var hasProduct, out var snapshot, out var terminal, out var revision), "cache-present-" + expected);
            Check(Boundary.CanDisplay(Context, product.State, hasProduct, snapshot, DateTimeOffset.UtcNow), "manager-boundary-" + expected);
            var display = AICodedbStatusSnapshot.CreateCachedStatus("Isolated", product, false,
                snapshot == null ? AICodedbCoordinatorFailureCategory.NotEvaluated : snapshot.CoordinatorFailureCategory, terminal);
            Check(display.ProductStatus.State.ToString() == expected, "manager-product-" + expected);
            Check((terminal != null) == expectTerminal, "terminal-presence-" + expected);
            return display;
        }
        private static Dictionary<string, object> Reissued(Dictionary<string, object> packet)
        {
            var clone = Clone(packet);
            var output = Obj(Obj(clone["response"])["result"]);
            const string marker = "[INTEGRATION_OBSERVATION] ";
            var value = AICodedbStrictJson.ParseObject(Text(output,"stdout").Trim().Substring(marker.Length),"reissued fixture");
            value["producer_epoch"] = Guid.NewGuid().ToString("N");
            value["observation_id"] = Guid.NewGuid().ToString("N");
            value["observed_at_utc"] = DateTimeOffset.UtcNow.ToString("o");
            output["stdout"] = marker + AICodedbSupervisorBridge.SerializeJsonObject(value);
            return clone;
        }
        private static void RejectAltered(Dictionary<string, object> packet, string field, object value)
        {
            var clone=Clone(packet);
            var command=Obj(Obj(clone["response"])["result"]);
            const string marker="[INTEGRATION_OBSERVATION] ";
            var doc=AICodedbStrictJson.ParseObject(Text(command,"stdout").Trim().Substring(marker.Length),"negative fixture");
            Obj(Obj(doc["runtime"])["evidence"])[field]=value;
            command["stdout"]=marker+AICodedbSupervisorBridge.SerializeJsonObject(doc);
            var rejected=false;
            try { Read(clone,out _); } catch(InvalidOperationException) { rejected=true; }
            Check(rejected,"reader-rejects-altered-"+field);
        }
        private static Dictionary<string,object> State;
        private static string CoordinatorState;
        private static readonly List<object> Timings = new List<object>();
        private static void Delay(int milliseconds) => File.WriteAllText(Path.Combine(Context.ProjectRoot,"classifier-delay.txt"),milliseconds.ToString());
        private static void Mode(string mode) => File.WriteAllText(Path.Combine(Context.ProjectRoot,"assembled-mode.txt"),mode);
        private static int Count() => File.ReadAllLines(Path.Combine(Context.ProjectRoot,"classifier-count.txt")).Length;
        private static Dictionary<string,object> Exchange(string command, CancellationToken token, string marker = null,
            DateTimeOffset? admitted = null)
        {
            var deadline=admitted ?? DateTimeOffset.UtcNow.AddMilliseconds(15000);
            var request=AICodedbSupervisorProtocol.BuildCommandRequest(Text(State,"auth_token"),Guid.NewGuid().ToString("N"),
                command,command=="materialize"?"ObserveIntegration":null,null,false,null,deadline.ToUnixTimeMilliseconds());
            if(marker!=null) request=request.Substring(0,request.Length-1)+",\"fixture_query\":\""+marker+"\"}";
            var pipe=Text(State,"pipe_name");
            if(pipe.StartsWith(@"\\.\pipe\",StringComparison.OrdinalIgnoreCase))pipe=pipe.Substring(9);
            var line=AICodedbSupervisorBridge.SendPipeRequest(pipe,request,token,null,
                Math.Max(1,(int)(deadline-DateTimeOffset.UtcNow).TotalMilliseconds),deadline.ToUnixTimeMilliseconds());
            return AICodedbStrictJson.ParseObject(line,"actual transport response");
        }
        private static Dictionary<string,object> Observe(string marker=null) =>
            new Dictionary<string,object>{{"response",Exchange("materialize",CancellationToken.None,marker)}};
        private static void Provider(string state)
        {
            var prior=Obj(Exchange("status",CancellationToken.None)["status"]);
            var revision=Convert.ToInt64(Obj(prior["operational_readiness"])["revision"]);
            var coordinator=AICodedbStrictJson.ParseObject(File.ReadAllText(CoordinatorState),"synthetic coordinator");
            coordinator["provider_state"]=state;
            File.WriteAllText(CoordinatorState,AICodedbSupervisorBridge.SerializeJsonObject(coordinator));
            var expected=state=="ready"?"core_ready":state=="starting"?"starting":"degraded";
            var wait=Stopwatch.StartNew();
            while(wait.ElapsedMilliseconds<7000)
            {
                var current=Obj(Obj(Exchange("status",CancellationToken.None)["status"])["operational_readiness"]);
                if(Text(current,"state")==expected && Convert.ToInt64(current["revision"])>revision)return;
                Thread.Sleep(50);
            }
            throw new InvalidOperationException("Synthetic coordinator convergence failed: "+state);
        }
        private static void ShowUnconfirmed(string name)
        {
            AICodedbEditorLifecycle.TryGetCachedLifecycleStatus(out _,out var product,out _,out _,out var terminal,out _);
            var display=AICodedbStatusSnapshot.CreateCachedStatus("Isolated",product,false,
                AICodedbCoordinatorFailureCategory.NotEvaluated,terminal);
            Check(display.IsObservationUnconfirmed && display.OverallTitle.Contains("unconfirmed"),name);
        }
        public static string Run(string packetFile)
        {
            var input=AICodedbStrictJson.ParseObject(File.ReadAllText(packetFile),"transport fixture input");
            Context=new AICodedbEditorExecutionContext(RuntimePlatform.WindowsEditor,Text(input,"project_root"),Text(input,"package_root"),"Isolated");
            Contract=AICodedbPackageRuntimeContractStore.Read(Context.PackageRoot);
            Boundary=AICodedbManagerStatusBoundary.Capture(Context);
            State=Obj(input["state"]);CoordinatorState=Text(input,"coordinator_state");
            Check(AICodedbStatusSnapshot.CreateStarting("Isolated").IsChecking,"initial-inflight-is-Checking");
            Provider("starting");
            var starting=Observe();Check(Publish(starting),"actual-bound-Starting-published");
            var startingDisplay=Display("Starting");
            Check(!startingDisplay.IsChecking,"actual-backend-Starting-is-not-Checking");
            Provider("ready");Delay(2000);
            var sw=Stopwatch.StartNew();var ready=Observe();sw.Stop();
            Check(sw.ElapsedMilliseconds>1500 && sw.ElapsedMilliseconds<15000,"actual-CSharp-pipe-Node-PS-succeeds-after-1500ms");
            Timings.Add(new Dictionary<string,object>{{"scenario","slow-success"},{"elapsed_ms",sw.ElapsedMilliseconds}});
            Check(Publish(ready),"actual-paired-Ready-published");Display("Ready");
            var runtime=Read(ready,out _).RuntimeSnapshot;
            AICodedbEditorLifecycle.PublishUnconfirmedObservation("Synthetic failure outcome");ShowUnconfirmed("failure-is-unconfirmed");
            AICodedbEditorLifecycle.TryGetCachedLifecycleStatus(out _,out var failureProduct,out _,out _,out _,out var failedRevision);
            Check(failureProduct.DiagnosticDetail.Contains(runtime.ObservedAtUtc.ToString("o",CultureInfo.InvariantCulture)),"failure-retains-original-Ready-time");
            var management=AICodedbIntegrationObservation.Read(new AICodedbCommandResult(0,Text(input,"independent_stdout"),"",false),Context);
            // Reissue only the management envelope clock/id; its PS classification
            // and absent runtime remain the independently produced values.
            const string marker="[INTEGRATION_OBSERVATION] ";
            var mgmtDoc=AICodedbStrictJson.ParseObject(Text(input,"independent_stdout").Trim().Substring(marker.Length),"management reissue");
            mgmtDoc["producer_epoch"]=Guid.NewGuid().ToString("N");mgmtDoc["observation_id"]=Guid.NewGuid().ToString("N");mgmtDoc["observed_at_utc"]=DateTimeOffset.UtcNow.ToString("o");
            var mgmtResult=new AICodedbCommandResult(0,marker+AICodedbSupervisorBridge.SerializeJsonObject(mgmtDoc),"",false);
            management=AICodedbIntegrationObservation.Read(mgmtResult,Context);
            Check(management.IsRuntimeUnconfirmed,"production-management-Starting-has-no-runtime");
            Check(AICodedbEditorLifecycle.TryPublishIntegrationObservation(mgmtResult,management,management.Product),"management-unconfirmed-published");
            ShowUnconfirmed("management-Starting-after-Ready-is-unconfirmed");
            Delay(0);Mode("missing-prerequisite");Check(Publish(Observe()),"missing-prerequisite-accepted");Display("MissingPrerequisite");
            Mode("missing-configuration");Check(Publish(Observe()),"missing-configuration-accepted");Display("NeedsAttention");Mode("normal");
            Provider("ready");var fresh=Observe();Check(Publish(fresh),"fresh-Ready-restored");Display("Ready");
            AICodedbEditorLifecycle.PublishUnconfirmedObservation("Obsolete failure",failedRevision);
            Display("Ready");Check(true,"old-attempt-failure-cannot-overwrite-newer-product");
            var candidate=Read(Reissued(fresh),out var candidateResult);
            using(var cancelled=new CancellationTokenSource())
            {
                cancelled.Cancel();
                Check(!AICodedbEditorLifecycle.TryPublishIntegrationObservation(candidateResult,candidate,candidate.Product,
                    ()=>!cancelled.IsCancellationRequested),"cancelled-lifetime-cannot-publish");
            }
            Check(!AICodedbEditorLifecycle.TryPublishIntegrationObservation(candidateResult,candidate,candidate.Product,
                ()=>false),"obsolete-selection-or-lifetime-guard-cannot-publish");
            Check(!Publish(fresh),"duplicate-producer-refused");RejectAltered(fresh,"owner_epoch",new string('f',32));
            RejectAltered(fresh,"activation_epoch",new string('f',32));RejectAltered(fresh,"revision",99999L);
            Check(!Boundary.CanDisplay(Context,AICodedbProductState.Ready,true,runtime,runtime.ObservedAtUtc.AddSeconds(31)),"original-30s-runtime-freshness");
            var expired=AICodedbStatusSnapshot.CreateObservationUnconfirmed("Isolated","Ready expired",runtime.ObservedAtUtc);
            Check(expired.IsObservationUnconfirmed && expired.ProductStatus.DiagnosticDetail.Contains(runtime.ObservedAtUtc.ToString("o")),"expired-Ready-displays-unconfirmed-with-history");
            // A first caller cancels at 500 ms; the second has its independent
            // deadline. Production coalescing must run exactly one classifier.
            Delay(2000);var before=Count();
            using(var firstCancel=new CancellationTokenSource(500))
            {
                var first=Task.Run(()=> {try{Exchange("materialize",firstCancel.Token);return false;}catch(OperationCanceledException){return true;}});
                Thread.Sleep(200);
                var second=Task.Run(()=>Exchange("materialize",CancellationToken.None));
                Check(first.GetAwaiter().GetResult(),"first-pipe-caller-cancelled");
                Check((bool)second.GetAwaiter().GetResult()["ok"],"later-coalesced-caller-survives-first-cancellation");
            }
            Check(Count()==before+1,"overlap-one-production-classifier");
            // Two distinct production keys: the second child gets only the
            // remainder after waiting behind the first classifier.
            Delay(11000);before=Count();sw.Restart();
            var blocker=Task.Run(()=>Exchange("materialize",CancellationToken.None,"queue-owner"));
            Thread.Sleep(1000);
            var queuedAt=Stopwatch.StartNew();bool queueFailed=false;
            try {var queued=Exchange("materialize",CancellationToken.None,"queue-waiter");queueFailed=!(bool)queued["ok"];}
            catch(TimeoutException){queueFailed=true;}
            queuedAt.Stop();Check((bool)blocker.GetAwaiter().GetResult()["ok"],"queue-owner-completed");
            Check(queueFailed && queuedAt.ElapsedMilliseconds>=13500 && queuedAt.ElapsedMilliseconds<16500,"queue-and-child-share-15000ms-operation-bound");
            Timings.Add(new Dictionary<string,object>{{"scenario","queue-budget"},{"elapsed_ms",queuedAt.ElapsedMilliseconds}});
            Thread.Sleep(400);Check(Count()==before+2,"queue-waiter-has-one-bounded-owned-child");
            Delay(20000);before=Count();sw.Restart();bool timedOut=false;
            try {var timeout=Exchange("materialize",CancellationToken.None);timedOut=!(bool)timeout["ok"];}
            catch(TimeoutException){timedOut=true;}
            sw.Stop();Check(timedOut && sw.ElapsedMilliseconds>=14000 && sw.ElapsedMilliseconds<16500,"actual-15000ms-exchange-timeout-bound");
            Timings.Add(new Dictionary<string,object>{{"scenario","timeout"},{"elapsed_ms",sw.ElapsedMilliseconds}});
            AICodedbEditorLifecycle.PublishUnconfirmedObservation("Actual exchange exceeded observation deadline");ShowUnconfirmed("timeout-presentation-unconfirmed");
            Thread.Sleep(500);Check(Count()==before+1,"timeout-does-not-retry-classifier");Delay(0);
            Provider("failed");Mode("terminal");Check(Publish(Observe()),"terminal-published");Display("NeedsAttention",true);
            AICodedbEditorLifecycle.PublishUnconfirmedObservation("Post-terminal timeout");
            AICodedbEditorLifecycle.TryGetCachedLifecycleStatus(out _,out var terminalProduct,out _,out _,out var terminal,out _);
            Check(terminal!=null && AICodedbStatusSnapshot.CreateCachedStatus("Isolated",terminalProduct,false,
                AICodedbCoordinatorFailureCategory.NotEvaluated,terminal).TerminalConvergenceFailureEvidence!=null,"terminal-survives-observation-failure");
            Mode("normal");Provider("starting");var newerStarting=Observe();Check(Publish(newerStarting),"newer-Starting-accepted-with-terminal");Display("NeedsAttention",true);
            Check(!Publish(Reissued(fresh)),"older-runtime-does-not-clear-terminal");
            Provider("ready");Check(Publish(Observe()),"genuinely-newer-Ready-clears-terminal");Display("Ready");
            var action=new AICodedbUserActionStatus();action.Start("Install",0d);
            action.Complete(new AICodedbCommandResult(0,"original action","",false),AICodedbProductState.NeedsAttention,true,1d);
            Check(!AICodedbManagerWindow.ShouldOverrideProductStatus(action.Phase,action.BuildPresentation(2d),action.HasFreshProductState),"action-history-cannot-override-current-product");
            // Exercise an already expired admission through the real lifecycle
            // wrapper; it must publish no late Ready and spawn no classifier.
            before=Count();
            var refresh=typeof(AICodedbEditorLifecycle).GetMethod("RefreshIntegrationStatusAsync",
                System.Reflection.BindingFlags.Static|System.Reflection.BindingFlags.NonPublic,null,
                new[]{typeof(AICodedbEditorExecutionContext),typeof(CancellationToken),typeof(DateTimeOffset)},null);
            var expiredWork=(Task<bool>)refresh.Invoke(null,new object[]{Context,CancellationToken.None,DateTimeOffset.UtcNow.AddMilliseconds(-1)});
            Check(!expiredWork.GetAwaiter().GetResult(),"lifecycle-expired-queued-admission-returns-false");
            ShowUnconfirmed("lifecycle-expired-admission-is-unconfirmed");
            Check(Count()==before,"expired-admission-spawns-no-classifier");
            Delay(20000);sw.Restart();bool preflightFailed=false;
            using(var preflightLifetime=new CancellationTokenSource(1500))
            {
                try {preflightFailed=!AICodedbHostPayloadMaterializer.ReadUninstallPreflight(Context,preflightLifetime.Token,1500).Succeeded;}
                catch(OperationCanceledException){preflightFailed=true;}
            }
            sw.Stop();Check(preflightFailed && sw.ElapsedMilliseconds<3500,"actual-owned-preflight-honors-cancellation-and-remaining-budget");
            Timings.Add(new Dictionary<string,object>{{"scenario","bounded-preflight"},{"elapsed_ms",sw.ElapsedMilliseconds}});Delay(0);
            return AICodedbSupervisorBridge.SerializeJsonObject(new Dictionary<string,object>{["status"]="PASS",
                ["evidence"]="ASSEMBLED_TRANSPORT_ISOLATED",["checks"]=Checks,["timings"]=Timings,["unity"]=0L,["nunit"]=0L,
                ["synthetic_boundaries"]="lower installation/prerequisite/configuration and coordinator facts; Application native boundary; management-envelope reissue; freshness clock now+31; canAccept false cancellation/selection guard",
                ["not_run"]="Unity scheduling/Play/reopen; complete lifecycle IPC+fallback+preflight chain execution; real selection change during native lifecycle; real Provider/Test8"});
        }
    }
}
