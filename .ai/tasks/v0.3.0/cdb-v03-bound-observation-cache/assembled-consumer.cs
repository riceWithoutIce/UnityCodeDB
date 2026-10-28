using System;
using System.Collections.Generic;
using System.IO;
using System.Globalization;
using UnityEngine;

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
        public static string Run(string packetFile)
        {
            var input=AICodedbStrictJson.ParseObject(File.ReadAllText(packetFile),"assembled input");
            Context=new AICodedbEditorExecutionContext(RuntimePlatform.WindowsEditor,Text(input,"project_root"),Text(input,"package_root"),"Isolated");
            Contract=AICodedbPackageRuntimeContractStore.Read(Context.PackageRoot);
            Boundary=AICodedbManagerStatusBoundary.Capture(Context);
            var packets=Obj(input["packets"]);
            var starting=Obj(packets["starting"]);
            var ready=Obj(packets["ready"]);
            Check(Publish(starting),"post-commit-starting-published");
            Display("Starting");
            Check(Publish(ready),"starting-to-ready-published");
            var first=Display("Ready");
            Check(first.ProductStatus.CleanupSchedulingDisposition==AICodedbCleanupSchedulingDisposition.RetainedOnly,"retained-cleanup-independent");
            Check(!first.ProductStatus.RemovalPreflightPassed,"observation-does-not-grant-removal-admission");
            var runtime=Read(ready,out _).RuntimeSnapshot;
            Check(!Boundary.CanDisplay(Context,AICodedbProductState.Ready,true,runtime,runtime.ObservedAtUtc.AddSeconds(31)),"ready-expiry-existing-30s-boundary");
            var mismatched=Read(ready,out var readyResult);
            var strict=false;
            try { AICodedbEditorLifecycle.PublishLifecycleStatusCache(readyResult,mismatched.Product,true,null,null); }
            catch(InvalidOperationException) { strict=true; }
            Check(strict,"F02-nonnull-runtime-cannot-publish-with-null-snapshot");
            PublishManagement(Obj(packets["missing-prerequisite"]),"MissingPrerequisite");
            PublishManagement(Obj(packets["missing-configuration"]),"NeedsAttention");
            Check(!Publish(Reissued(starting)),"F02-management-preserves-runtime-high-water");
            Check(Publish(Obj(packets["fresh-ready"])),"fresh-evidence-after-management-published");
            Display("Ready");
            Check(Publish(Obj(packets["terminal"])),"F03-terminal-published");
            Display("NeedsAttention",true);
            // Runtime order is terminal < old Ready < new Starting. Delivery
            // deliberately completes Starting before that older Ready.
            Check(Publish(Obj(packets["later-starting"])),"F03-newer-starting-published");
            Display("NeedsAttention",true);
            Check(!Publish(Obj(packets["old-ready"])),"F03-original-delayed-ready-rejected");
            Check(!Publish(Reissued(Obj(packets["old-ready"]))),"F03-reissued-old-runtime-rejected-before-terminal-clear");
            Display("NeedsAttention",true);
            Check(Publish(Obj(packets["newest-ready"])),"F03-genuinely-newer-ready-published");
            Display("Ready");
            var newest=Obj(packets["newest-ready"]);
            Check(!Publish(newest),"duplicate-integration-producer-refused");
            RejectAltered(newest,"owner_epoch",new string('f',32));
            RejectAltered(newest,"activation_epoch",new string('f',32));
            RejectAltered(newest,"revision",99999L);
            var action=new AICodedbUserActionStatus();
            action.Start("Install CodeDB",0d);
            action.Complete(new AICodedbCommandResult(0,"original successful action","",false),AICodedbProductState.NeedsAttention,true,1d);
            var warning=action.BuildPresentation(2d);
            Check(warning.State==AICodedbStatusState.Warning,"completed-warning-retained-in-action-history");
            Check(!AICodedbManagerWindow.ShouldOverrideProductStatus(action.Phase,warning,action.HasFreshProductState),"completed-warning-cannot-override-current-product");
            action.UpdateProductState(AICodedbProductState.Ready);
            Check(action.BuildPresentation(3d).StatusLabel=="Completed","action-history-converges-separately");
            // This packet comes from the actual independent Node management
            // dispatch with no operational environment, using the same PS classifier.
            var management=Obj(packets["independent-management"]);
            var raw=Obj(Obj(management["response"])["result"]);
            var managementRead=AICodedbIntegrationObservation.Read(new AICodedbCommandResult(0,Text(raw,"stdout"),Text(raw,"stderr"),false),Context);
            Check(managementRead.RuntimeSnapshot==null && managementRead.Product.State==AICodedbProductState.Starting,"independent-management-NOT_EVALUATED");
            return AICodedbSupervisorBridge.SerializeJsonObject(new Dictionary<string,object>{
                ["status"]="PASS",["evidence"]="ASSEMBLED_ISOLATED",["checks"]=Checks,
                ["unity"]=0L,["nunit"]=0L,["real_provider"]=0L,
                ["synthetic_boundaries"]="installation/prerequisite/configuration facts; coordinator IPC; Application native boundary; expiry clock now+31; adversarial reissued integration envelope only"});
        }
    }
}
