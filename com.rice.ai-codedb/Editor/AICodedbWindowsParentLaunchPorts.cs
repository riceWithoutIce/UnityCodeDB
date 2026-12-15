using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // One explicit installation-owned attempt. No Manager/status observer may
    // acquire another claim, discover a PID, or replace these original ports.
    internal sealed class AICodedbWindowsParentLaunchPorts : IAICodedbParentLaunchPorts, IAICodedbParentClaimResponsibility, IAICodedbParentStopArchivePort, IAICodedbRetainedHistoryLaunchPorts
    {
        readonly object gate=new object();readonly string project;
        readonly IAICodedbWindowsClaimSystem claimSystem;readonly IAICodedbOwnerPipeSystem pipeSystem;
        readonly AICodedbWindowsSupervisorArchive archive;readonly int frameMs,sendMs;
        readonly AICodedbWindowsRetainedHistoryInventory history;
        readonly Func<long> clock;
        AICodedbWindowsProjectClaim claim;AICodedbWindowsOwnerControlServer control;
        bool claimAttempted,controlAttempted,archiveAttempted;long deadline;
        bool stopArchiveAttempted;AICodedbWindowsProjectClaim stopArchiveClaim;
        string stopArchiveFailure;
        internal Task<AICodedbParentStopArchiveEffect> StopArchiveTask {get;private set;}
        internal Task StopArchiveClaimSettlement {get{lock(gate)return stopArchiveClaim==null?null:stopArchiveClaim.Settlement;}}
        internal string StopArchiveFailureCode {get{lock(gate)return stopArchiveFailure;}}
        internal string StopArchiveClaimState {get{lock(gate)return stopArchiveClaim==null?null:stopArchiveClaim.State;}}
        internal Task<Dictionary<string,object>> ArchiveSettlement {get;private set;}
        public IAICodedbParentProjectClaim OriginalClaim {get{lock(gate)return claim;}}
        internal AICodedbWindowsParentLaunchPorts(string originalProjectRoot,string projectIdentity,
            int receiveFrameMs=5000,int originalSendMs=5000,
            IAICodedbWindowsClaimSystem trustedClaimSystem=null,IAICodedbOwnerPipeSystem trustedPipeSystem=null,
            IAICodedbSupervisorArchiveSystem trustedArchiveSystem=null,Func<long> now=null,string schemaDirectory=null)
        {
            if(receiveFrameMs<1||receiveFrameMs>300000||originalSendMs<1||originalSendMs>300000)throw Error("HOST_SCHEMA_INVALID");
            project=projectIdentity;frameMs=receiveFrameMs;sendMs=originalSendMs;
            claimSystem=trustedClaimSystem;pipeSystem=trustedPipeSystem;clock=now??Stopwatch.GetTimestamp;
            archive=new AICodedbWindowsSupervisorArchive(originalProjectRoot,projectIdentity,trustedArchiveSystem,clock);
            history=new AICodedbWindowsRetainedHistoryInventory(originalProjectRoot,projectIdentity,schemaDirectory,trustedArchiveSystem,clock);
        }
        public async Task<IAICodedbParentProjectClaim> ClaimAsync(string projectIdentity,long originalDeadline)
        {
            lock(gate){if(claimAttempted||projectIdentity!=project)throw Error("BINDING_CONFLICT");
                claimAttempted=true;deadline=originalDeadline;Live(originalDeadline);}
            try{
                var original=await AICodedbWindowsProjectClaim.AcquireAsync(projectIdentity,originalDeadline,claimSystem).ConfigureAwait(false);
                lock(gate)claim=original;return original;
            }catch(Exception error){lock(gate)claim=AICodedbWindowsProjectClaim.RetainedFrom(error);throw;}
        }
        void Live(long cutoff){if(clock()>=cutoff)throw Error("DEADLINE_EXCEEDED");}
        void Held(IAICodedbParentProjectClaim original,long cutoff)
        {Live(cutoff);if(cutoff!=deadline||claim==null||!ReferenceEquals(original,claim)||!claim.IsHeldFor(project))throw Error("BINDING_CONFLICT");}
        public IAICodedbParentControlServer OpenControl(string channelId,long originalDeadline)
        {
            lock(gate){Held(claim,originalDeadline);if(controlAttempted)throw Error("BUSY");controlAttempted=true;
                control=new AICodedbWindowsOwnerControlServer(channelId,originalDeadline,frameMs,sendMs,pipeSystem);return control;}
        }
        public Task<Dictionary<string,object>> ArchiveExactAsync(IAICodedbParentProjectClaim originalClaim,
            Dictionary<string,object> originalManifest,Dictionary<string,object> previousBinding,long originalDeadline)
        {
            lock(gate){Held(originalClaim,originalDeadline);if(control==null||archiveAttempted)throw Error("BINDING_CONFLICT");archiveAttempted=true;
                var manifest=AICodedbOwnerControlCodec.Clone(originalManifest);var previous=AICodedbOwnerControlCodec.Clone(previousBinding);
                return ArchiveSettlement=Task.Run(()=>{
                    lock(gate)Held(originalClaim,originalDeadline);
                    var committed=archive.Archive(manifest,previous,originalDeadline);
                    lock(gate)Held(originalClaim,originalDeadline);return committed;
                });}
        }
        public Task<AICodedbParentStopArchiveEffect> ArchiveExactAfterStopAsync(string projectIdentity,
            Dictionary<string,object> originalManifest,Dictionary<string,object> previousBinding,long originalStopCutoff)
        {
            lock(gate)
            {
                if(stopArchiveAttempted||projectIdentity!=project)throw Error("BINDING_CONFLICT");
                stopArchiveAttempted=true;Live(originalStopCutoff);
            }
            return StopArchiveTask=Task.Run(async () =>
            {
                AICodedbWindowsProjectClaim held=null;
                try
                {
                    held=await AICodedbWindowsProjectClaim.AcquireAsync(projectIdentity,originalStopCutoff,claimSystem).ConfigureAwait(false);
                    lock(gate)stopArchiveClaim=held;
                    if(held.AbandonedObserved)throw Error("STOP_UNCONFIRMED");
                    Live(originalStopCutoff);
                    var committed=archive.Archive(AICodedbOwnerControlCodec.Clone(originalManifest),
                        AICodedbOwnerControlCodec.Clone(previousBinding),originalStopCutoff);
                    Live(originalStopCutoff);
                    return new AICodedbParentStopArchiveEffect(committed,async ()=>
                    {
                        await held.ReleaseWithoutChildAsync().ConfigureAwait(false);
                        await held.Settlement.ConfigureAwait(false);
                    });
                }
                catch(Exception failure)
                {
                    held=held??AICodedbWindowsProjectClaim.RetainedFrom(failure);
                    lock(gate)
                    {
                        if(held!=null)stopArchiveClaim=held;
                        stopArchiveFailure=(failure as SessionContractException)?.Code??"BACKEND_UNAVAILABLE";
                    }
                    // A late/abandoned acquisition or an archive exception has
                    // unknown filesystem effect. Preserve the exact held claim;
                    // no retry, rollback, reconstruction, or implicit release.
                    throw;
                }
            });
        }
        public Task<AICodedbRetainedHistoryAttempt> PrepareRetainedHistoryAsync(IAICodedbParentProjectClaim originalClaim,
            AICodedbParentTenureControl originalControl,string channel,Dictionary<string,object> binding,
            string release,string profile,long originalDeadline)
        {
            return Task.Run(()=>{
                Action held=()=>{lock(gate){Held(originalClaim,originalDeadline);if(claim.AbandonedObserved||control==null)throw Error("STOP_UNCONFIRMED");}};
                Func<Dictionary<string,object>> capture=()=>{held();var inventory=history.CaptureIfRetained(release,profile,binding,originalDeadline);held();return inventory;};
                var first=capture();if(first==null)return null;
                var second=capture();if(AICodedbSessionClient.Canonical(first)!=AICodedbSessionClient.Canonical(second))throw Error("BINDING_CONFLICT");
                return new AICodedbRetainedHistoryAttempt(originalControl,project,channel,binding,release,profile,first,capture,held,originalDeadline,clock);
            });
        }
        static SessionContractException Error(string code){return new SessionContractException(code,"Original Windows parent ports: "+code);}
    }
}
