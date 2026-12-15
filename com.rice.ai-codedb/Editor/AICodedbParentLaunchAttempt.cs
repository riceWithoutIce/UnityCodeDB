using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // Trusted local ports retain their original responsibilities on failure.
    // There is deliberately no implicit Mutex/rename/pipe implementation here.
    internal interface IAICodedbParentProjectClaim
    {
        Task ReleaseAfterOriginalAttachmentAsync();
        Task Settlement { get; }
    }
    // Only an original attempt which atomically excluded Spawn may use this
    // path. It proves no child was dispatched; it is not an attachment or a
    // normal service-stop receipt. Existing injected ports need not claim it.
    internal interface IAICodedbParentUnspawnedClaim : IAICodedbParentProjectClaim
    {
        Task ReleaseWithoutChildAsync();
    }
    internal interface IAICodedbParentControlServer
    {
        // Implementations bound original accept/connect, first-byte assembly,
        // read and write waits; Settlement includes their actual completion.
        Task<byte[]> ReadFrameAsync();
        Task WriteFrameAsync(byte[] frame);
        Task Settlement { get; }
    }
    // Optional original Windows transport phases. Pure protocol fakes need no
    // OS lifecycle; actual product servers must retain this same connection.
    internal interface IAICodedbParentControlLifecycle : IAICodedbParentControlServer
    {
        void BindOriginalChild(int originalPid, Task<int> originalExit);
        void BeginServiceIdle();
        void BeginReleaseObservation(long originalCutoff);
        Task CloseOriginal();
    }
    internal interface IAICodedbParentLaunchPorts
    {
        Task<IAICodedbParentProjectClaim> ClaimAsync(string projectIdentity, long originalDeadline);
        IAICodedbParentControlServer OpenControl(string channelId, long originalDeadline);
        // Must perform original identity/byte/capacity checks, same-volume rename,
        // destination recheck and new empty active directory under this claim.
        Task<Dictionary<string, object>> ArchiveExactAsync(IAICodedbParentProjectClaim originalClaim,
            Dictionary<string, object> originalManifest, Dictionary<string, object> previousBinding, long originalDeadline);
    }
    // A late original acquisition remains observable even when ClaimAsync
    // faults; no second acquisition or reconstructed ownership is permitted.
    internal interface IAICodedbParentClaimResponsibility
    {
        IAICodedbParentProjectClaim OriginalClaim { get; }
    }

    // Creates one cutoff before any claim; the original tasks remain reachable
    // even if a public caller stops observing this attempt. No retries/rollback.
    internal sealed class AICodedbParentLaunchAttempt
    {
        readonly object spawnGate=new object();
        string startupStage="claim_begin",startupFailure;
        internal static string SafeStartupStage(string stage)
        {
            switch(stage) {
                case "claim_begin":case "claim_ready":case "control_begin":case "control_ready":
                case "archive_begin":case "archive_ready":case "launch_begin":case "launch_returned":
                case "attachment_begin":case "attachment_ready":return stage;
                default:return "unknown";
            }
        }
        internal static string SafeStartupCode(string code)
        {
            switch(code) {
                case "BINDING_CONFLICT":case "DEADLINE_EXCEEDED":case "CAPABILITY_UNAVAILABLE":
                case "EDITOR_OFFLINE":case "BACKEND_UNAVAILABLE":case "HOST_SCHEMA_INVALID":
                case "RELEASE_FILE_MISMATCH":case "BACKEND_PATH_REJECTED":case "BUSY":case "CLOSED":
                case "AUTHENTICATION_FAILED":case "OWNER_CONTROL_CLOSED":case "STOP_UNCONFIRMED":
                case "INCOMPATIBLE_SCHEMA":case "RESPONSE_TOO_LARGE":return code;
                default:return "BACKEND_UNAVAILABLE";
            }
        }
        void MarkStartupStage(string stage)
        {lock(spawnGate){if(startupFailure==null)startupStage=SafeStartupStage(stage);}}
        void FreezeStartupFailure(Exception error)
        {lock(spawnGate){if(startupFailure==null)startupFailure=SafeStartupCode((error as SessionContractException)?.Code);}}
        internal Dictionary<string,object> CopyStartupDiagnostic()
        {lock(spawnGate)return new Dictionary<string,object>{{"startup_stage",startupStage},{"failure_code",startupFailure}};}
        readonly Func<long> clock;readonly IAICodedbParentLaunchPorts ports;
        readonly Dictionary<string,object> binding;readonly string project,releaseHash,profileHash,channel,secret;
        readonly AICodedbParentTransitionHolder previous;
        readonly long startedAt,deadline;readonly Func<byte[]> random;
        IAICodedbParentProjectClaim claim;IAICodedbParentControlServer server;
        AICodedbRestartAttempt reservation;AICodedbParentTenureControl control;
        AICodedbRetainedHistoryAttempt retainedHistory;
        AICodedbEditorBackendLauncher.LaunchV2 launch;byte[] evidence;bool spawned,abortRequested;
        readonly TaskCompletionSource<bool> preparationPublished=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        readonly List<Exception> cleanupFailures=new List<Exception>();
        Task abortSettlement;Exception preparationFailure;
        Task spawnedOwnerSettlement;
        internal Task Preparation { get; private set; }
        internal Task AbortSettlement { get { lock(spawnGate)return abortSettlement; } }
        internal bool AbortRequested { get { lock(spawnGate)return abortRequested; } }
        internal Exception PreparationFailure { get { lock(spawnGate)return preparationFailure; } }
        internal Exception[] AbortFailures { get { lock(spawnGate)return cleanupFailures.ToArray(); } }
        internal Task ClaimSettlement { get { var retained=claim??(ports as IAICodedbParentClaimResponsibility)?.OriginalClaim;return retained==null?null:retained.Settlement; } }
        internal Task ControlSettlement { get { return server==null?null:server.Settlement; } }
        internal void BindOriginalChild(int originalPid,Task<int> originalExit)
        {
            var transport=server as IAICodedbParentControlLifecycle;
            if(transport!=null)transport.BindOriginalChild(originalPid,originalExit);
        }
        internal Task AttachmentSettlement { get; private set; }
        // A spawned owner owns the child/control/local cleanup after an
        // attachment failure. Claim release must wait for that full tenure
        // settlement; otherwise the project mutex can be freed while the
        // child or native handles are still live.
        internal void RegisterSpawnedOwnerSettlement(Task settlement)
        {
            if (settlement == null) throw new ArgumentNullException(nameof(settlement));
            lock (spawnGate)
            {
                if (!spawned || spawnedOwnerSettlement != null) throw Error("BINDING_CONFLICT");
                spawnedOwnerSettlement = settlement;
            }
        }
        internal AICodedbEditorBackendLauncher.LaunchV2 Launch { get { if(launch==null)throw Error("BACKEND_UNAVAILABLE");return launch; } }
        internal AICodedbParentTenureControl OwnerControl { get { if(control==null)throw Error("BACKEND_UNAVAILABLE");return control; } }
        internal long OriginalDeadline { get { return deadline; } }
        internal long OriginalStartedAt { get { return startedAt; } }
        internal AICodedbParentLaunchAttempt(string projectIdentity,Dictionary<string,object> targetBinding,
            string selectedReleaseSha256,string selectedProfileSha256,AICodedbParentTransitionHolder originalPrevious,
            int timeoutMs,IAICodedbParentLaunchPorts originalPorts,Func<long> now=null,long frequency=0,Func<byte[]> randomness=null)
        {
            clock=now??Stopwatch.GetTimestamp;var ticks=frequency==0?Stopwatch.Frequency:frequency;
            startedAt=clock();if(timeoutMs<1||timeoutMs>30000||ticks<1)throw Error("BINDING_CONFLICT");
            deadline=checked(startedAt+(long)Math.Ceiling(timeoutMs*(double)ticks/1000));
            ports=originalPorts??throw new ArgumentNullException(nameof(originalPorts));previous=originalPrevious;
            binding=AICodedbOwnerControlCodec.Clone(targetBinding);AICodedbParentTransitionHolder.ValidateBinding(binding);
            project=projectIdentity;releaseHash=selectedReleaseSha256;profileHash=selectedProfileSha256;random=randomness??RandomBytes;
            channel=Hex(Random(16));secret=Hex(Random(32));
            var probe=Identity();probe["node_nonce"]=new string('0',64);probe["parent_nonce"]=new string('0',64);probe["schema"]=AICodedbOwnerControlCodec.Schema;probe["kind"]="challenge";
            AICodedbOwnerControlCodec.Encode(probe,secret); // exact fixed identity before any effect
            Preparation=Task.Run((Func<Task>)PrepareAsync);
            preparationPublished.TrySetResult(true);
        }
        static byte[] RandomBytes(){var b=new byte[32];using(var rng=RandomNumberGenerator.Create())rng.GetBytes(b);return b;}
        byte[] Random(int length){var b=random();if(b==null||b.Length!=32)throw Error("HOST_SCHEMA_INVALID");return b.Take(length).ToArray();}
        static string Hex(byte[] bytes){return string.Concat(bytes.Select(b=>b.ToString("x2")));}
        static SessionContractException Error(string code){return new SessionContractException(code,"Parent original launch attempt: "+code);}
        void Live(){lock(spawnGate)if(abortRequested)throw Error("CLOSED");if(clock()>=deadline)throw Error("DEADLINE_EXCEEDED");}
        Dictionary<string,object> Identity(){return new Dictionary<string,object>{{"channel_id",channel},{"project_identity",project},{"binding",binding},{"release_sha256",releaseHash},{"profile_sha256",profileHash}};}
        async Task PrepareAsync()
        {
            try { await PrepareOriginalAsync().ConfigureAwait(false); }
            catch(Exception failure) {
                FreezeStartupFailure(failure);
                lock(spawnGate)if(preparationFailure==null)preparationFailure=failure;
                // Cleanup is independently scheduled, not awaited here. Its
                // publication gate also covers a very early constructor race.
                _ = AbortOriginalAsync();throw;
            }
        }
        void CloseOriginalControl(){var lifecycle=server as IAICodedbParentControlLifecycle;if(lifecycle!=null)lifecycle.CloseOriginal();}
        internal Task AbortOriginalAsync()
        {
            lock(spawnGate) {
                if(abortSettlement!=null)return abortSettlement;
                // A throwing spawn delegate may already own a real child. No
                // caller-supplied boolean or absent return value proves zero.
                if(spawned)return abortSettlement=Task.FromException(Error("STOP_UNCONFIRMED"));
                abortRequested=true;
                return abortSettlement=Task.Run((Func<Task>)AbortUnspawnedOriginalAsync);
            }
        }
        void RecordCleanupFailure(Exception failure)
        {lock(spawnGate)cleanupFailures.Add(failure);}
        async Task AbortUnspawnedOriginalAsync()
        {
            await preparationPublished.Task.ConfigureAwait(false);
            // The same public task, including its original archive/acquire,
            // must actually finish. Its failure remains on Preparation; it
            // does not replace later independent cleanup failures.
            try { await Preparation.ConfigureAwait(false); } catch { }
            var controlSettled=server==null;
            if(server!=null) {
                Task requestedClose=null;
                try {
                    var lifecycle=server as IAICodedbParentControlLifecycle;
                    if(lifecycle==null)throw Error("CAPABILITY_UNAVAILABLE");
                    requestedClose=lifecycle.CloseOriginal();
                    if(requestedClose==null)throw Error("BACKEND_UNAVAILABLE");
                } catch(Exception failure) { RecordCleanupFailure(failure); }
                if(requestedClose!=null) {
                    try { await requestedClose.ConfigureAwait(false); }
                    catch(Exception failure) { RecordCleanupFailure(failure); }
                }
                // A close-request failure must not skip observing the actual
                // original IO task. Only successful raw settlement permits the
                // no-child claim release; unknown close keeps the claim owned.
                try {
                    var original=server.Settlement;
                    if(original==null)throw Error("BACKEND_UNAVAILABLE");
                    await original.ConfigureAwait(false);controlSettled=true;
                } catch(Exception failure) { RecordCleanupFailure(failure); }
            }
            IAICodedbParentProjectClaim retained=null;
            try { retained=claim??(ports as IAICodedbParentClaimResponsibility)?.OriginalClaim; }
            catch(Exception failure) { RecordCleanupFailure(failure); }
            if(retained!=null) {
                if(!controlSettled)RecordCleanupFailure(Error("STOP_UNCONFIRMED"));
                else {
                    IAICodedbParentUnspawnedClaim unspawned=null;Task originalRelease=null;
                    try {
                        unspawned=retained as IAICodedbParentUnspawnedClaim;
                        if(unspawned==null)throw Error("CAPABILITY_UNAVAILABLE");
                        originalRelease=unspawned.ReleaseWithoutChildAsync();
                        if(originalRelease==null)throw Error("BACKEND_UNAVAILABLE");
                    } catch(Exception failure) { RecordCleanupFailure(failure); }
                    if(originalRelease!=null)try {
                        await originalRelease.ConfigureAwait(false);
                    } catch(Exception failure) { RecordCleanupFailure(failure); }
                    if(unspawned!=null)try {
                        await retained.Settlement.ConfigureAwait(false);
                    } catch(Exception failure) { RecordCleanupFailure(failure); }
                }
            }
            var failures=AbortFailures;
            if(failures.Length>0)throw new AggregateException("Original unspawned abort did not settle successfully.",failures);
        }
        async Task PrepareOriginalAsync()
        {
            MarkStartupStage("claim_begin");
            Live();claim=await ports.ClaimAsync(project,deadline).ConfigureAwait(false);Live();
            if(claim==null||claim.Settlement==null)throw Error("BACKEND_UNAVAILABLE");
            MarkStartupStage("claim_ready");MarkStartupStage("control_begin");
            server=ports.OpenControl(channel,deadline);Live();if(server==null||server.Settlement==null)throw Error("BACKEND_UNAVAILABLE");
            MarkStartupStage("control_ready");
            control=new AICodedbParentTenureControl(Identity(),secret,server,clock,deadline,()=>Random(32));
            Dictionary<string,object> oldBinding=null;string evidenceHash=null;
            if(previous!=null)
            {
                MarkStartupStage("archive_begin");
                // Available includes actual original Node exit and all outer IO.
                var old=previous.CopyAvailableRelease();var envelope=AICodedbSessionContract.ParseBytes(old,8188);
                var body=AICodedbOwnerControlCodec.Map(envelope["body"]);oldBinding=AICodedbOwnerControlCodec.Map(body["binding"]);
                if(!Equals(body["project_identity"],project)||!Equals(body["release_sha256"],releaseHash)||!Equals(body["profile_sha256"],profileHash))throw Error("BINDING_CONFLICT");
                reservation=previous.ReservePendingEvidence(binding,channel,control,deadline);
                var manifest=AICodedbOwnerControlCodec.Map(AICodedbOwnerControlCodec.Map(body["receipt"])["supervisor_manifest"]);
                Dictionary<string,object> commit;
                if(previous.HasArchivedCommit)commit=previous.CopyArchivedCommit();
                else {Live();commit=await ports.ArchiveExactAsync(claim,AICodedbOwnerControlCodec.Clone(manifest),AICodedbOwnerControlCodec.Clone(oldBinding),deadline).ConfigureAwait(false);Live();}
                ValidateCommit(commit,oldBinding,manifest);
                MarkStartupStage("archive_ready");
                var document=new Dictionary<string,object>{{"schema","codedb-restart-evidence/v1"},{"project_identity",project},
                    {"previous_binding",oldBinding},{"binding",binding},{"previous_release_sha256",releaseHash},{"previous_profile_sha256",profileHash},
                    {"old_release_json",new UTF8Encoding(false,true).GetString(old)},{"old_release_sha256",AICodedbSessionContract.HashBytes(old)},
                    {"outer_settlement",new Dictionary<string,object>{{"node_exit_code",0L},{"process_exit_observed",true},{"ownership_settled",true},{"local_io_settled",true},{"owner_control_settled",true},{"tenure_settled",true}}},
                    {"archive_commit",AICodedbOwnerControlCodec.Clone(commit)}};
                evidence=AICodedbOwnerControlCodec.Bytes(document);if(evidence.Length>65536)throw Error("RESPONSE_TOO_LARGE");
                evidenceHash=AICodedbSessionContract.HashBytes(evidence);reservation.BindEvidence(evidenceHash);
            }
            if(previous==null)
            {
                var historyPorts=ports as IAICodedbRetainedHistoryLaunchPorts;
                if(historyPorts!=null)
                {
                    retainedHistory=await historyPorts.PrepareRetainedHistoryAsync(claim,control,channel,AICodedbOwnerControlCodec.Clone(binding),releaseHash,profileHash,deadline).ConfigureAwait(false);Live();
                    if(retainedHistory!=null){evidence=retainedHistory.Evidence;evidenceHash=retainedHistory.EvidenceHash;}
                }
            }
            launch=new AICodedbEditorBackendLauncher.LaunchV2(startedAt,deadline,previous!=null?"Restart":retainedHistory!=null?"RetainedHistory":"Fresh",oldBinding,evidenceHash,channel,secret,releaseHash,profileHash,project,binding,control.BeginReleaseObservation,control,control.BindOriginalChild);Live();
        }
        static void ValidateCommit(Dictionary<string,object> commit,Dictionary<string,object> oldBinding,Dictionary<string,object> manifest)
        {
            var names=new[]{"archive_relative_path","source_manifest_sha256","destination_manifest_sha256","source_absent","completed"};
            var hash=AICodedbSessionContract.HashBytes(AICodedbOwnerControlCodec.Bytes(manifest));
            if(commit==null||commit.Count!=names.Length||names.Any(k=>!commit.ContainsKey(k))
                ||!Equals(commit["archive_relative_path"],"authority-archive/"+oldBinding["owner_epoch"])
                ||!Equals(commit["source_manifest_sha256"],hash)||!Equals(commit["destination_manifest_sha256"],hash)
                ||!Equals(commit["source_absent"],true)||!Equals(commit["completed"],true))throw Error("BINDING_CONFLICT");
        }
        // The trusted caller transfers the ORIGINAL authority+Editor attachment
        // task, never a wire boolean. Normal attachment release and the atomic
        // unspawned-abort path above remain distinct.
        internal T Spawn<T>(Func<AICodedbEditorBackendLauncher.LaunchV2,AICodedbParentTenureControl,T> originalSpawn,Func<T,Task> originalAuthorityAndEditorAttachment)
        {
            if(originalSpawn==null||originalAuthorityAndEditorAttachment==null)throw new ArgumentNullException();
            // Never synchronously wait for arbitration on Unity's main thread.
            if(!Preparation.IsCompleted)throw Error("BUSY");
            try { Preparation.GetAwaiter().GetResult();Live(); }
            catch { AbortOriginalAsync();throw; }
            lock(spawnGate){if(spawned)throw Error("BUSY");if(abortRequested)throw Error("CLOSED");spawned=true;}
            try {
                MarkStartupStage("launch_begin");
                OwnerControl.Start(evidence,reservation,retainedHistory);
                var child=originalSpawn(Launch,OwnerControl);
                MarkStartupStage("launch_returned");MarkStartupStage("attachment_begin");
                var attached=originalAuthorityAndEditorAttachment(child)??throw Error("BACKEND_UNAVAILABLE");
                AttachmentSettlement=ReleaseClaimAfterAttachmentAsync(attached);
                Live();return child;
            } catch(Exception error) { FreezeStartupFailure(error);CloseOriginalControl();throw; }
        }
        async Task ReleaseClaimAfterAttachmentAsync(Task attached)
        {
            try
            {
                await attached.ConfigureAwait(false);Live();MarkStartupStage("attachment_ready");
            }
            catch(Exception error)
            {
                await HandleAttachmentFailureAsync(error).ConfigureAwait(false); return;
            }
            try { await claim.ReleaseAfterOriginalAttachmentAsync().ConfigureAwait(false); }
            catch(Exception error)
            {
                FreezeStartupFailure(error);
                try { CloseOriginalControl(); }
                catch(Exception closeFailure) { RecordCleanupFailure(closeFailure); }
                throw;
            }
        }
        async Task HandleAttachmentFailureAsync(Exception error)
        {
            FreezeStartupFailure(error);
            try { CloseOriginalControl(); }
            catch(Exception closeFailure) { RecordCleanupFailure(closeFailure); }
            Task ownerSettlement; lock(spawnGate) ownerSettlement=spawnedOwnerSettlement;
            // A direct port/fake may not register an owner settlement. In
            // that case retain the claim and preserve the original error;
            // only the trusted product composition can prove safe release.
            if(ownerSettlement!=null)
            {
                try
                {
                    await ownerSettlement.ConfigureAwait(false);
                    await claim.ReleaseAfterOriginalAttachmentAsync().ConfigureAwait(false);
                }
                catch(Exception cleanupFailure) { RecordCleanupFailure(cleanupFailure); }
            }
            throw error;
        }
    }

    // Same authenticated original slot serves admission then one passive release.
    // Proof-only: there is no retire/command/provider/heartbeat/reconnect route.
    internal sealed class AICodedbParentTenureControl:IAICodedbOriginalOwnerControl,IAICodedbRestartAttemptControl
    {
        readonly object gate=new object();readonly Dictionary<string,object> identity;readonly string secret;
        readonly IAICodedbParentControlServer server;readonly Func<long> clock;readonly long startupDeadline;readonly Func<byte[]> random;
        Task protocol;Task<AICodedbAuthenticatedRelease> releaseRead;Task ack;long? releaseDeadline;Dictionary<string,object> releaseBody;AICodedbAuthenticatedRelease release;
        internal AICodedbParentTenureControl(Dictionary<string,object> fixedIdentity,string originalSecret,IAICodedbParentControlServer originalServer,Func<long> now,long originalDeadline,Func<byte[]> randomness)
        {identity=AICodedbOwnerControlCodec.Clone(fixedIdentity);secret=originalSecret;server=originalServer;clock=now;startupDeadline=originalDeadline;random=randomness;}
        internal Task StartupProtocol { get {lock(gate)return protocol;} }
        internal void BindOriginalChild(int originalPid,Task<int> originalExit)
        {var transport=server as IAICodedbParentControlLifecycle;if(transport!=null)transport.BindOriginalChild(originalPid,originalExit);}
        internal void Start(byte[] evidence,AICodedbRestartAttempt attempt,AICodedbRetainedHistoryAttempt history=null)
        {lock(gate){if(protocol!=null)throw Error("BUSY");var bytes=evidence==null?null:(byte[])evidence.Clone();protocol=Task.Run(()=>AuthenticateAndAdmitAsync(bytes,attempt,history));}}
        internal void BeginReleaseObservation(long originalCutoff)
        {lock(gate){if(releaseDeadline.HasValue||clock()>=originalCutoff)throw Error("DEADLINE_EXCEEDED");releaseDeadline=originalCutoff;
            var transport=server as IAICodedbParentControlLifecycle;if(transport!=null)transport.BeginReleaseObservation(originalCutoff);}}
        static SessionContractException Error(string code){return new SessionContractException(code,"Original parent control: "+code);}
        void Live(bool startup)
        {lock(gate){if(startup?clock()>=startupDeadline:!releaseDeadline.HasValue||clock()>=releaseDeadline.Value)throw Error("DEADLINE_EXCEEDED");}}
        Dictionary<string,object> Body(string kind)
        {var b=AICodedbOwnerControlCodec.Clone(identity);b["schema"]=AICodedbOwnerControlCodec.Schema;b["kind"]=kind;if(kind=="hello")b.Remove("parent_nonce");return b;}
        async Task<Dictionary<string,object>> Read(string kind,bool startup)
        {
            if(startup)Live(true);var frame=await server.ReadFrameAsync().ConfigureAwait(false);Live(startup);
            var b=AICodedbOwnerControlCodec.Decode(frame,secret);var expected=Body(kind);
            foreach(var p in expected)if(!b.ContainsKey(p.Key)||AICodedbSessionClient.Canonical(b[p.Key])!=AICodedbSessionClient.Canonical(p.Value))throw Error("BINDING_CONFLICT");return b;
        }
        async Task Write(Dictionary<string,object> body,bool startup)
        {Live(startup);await server.WriteFrameAsync(AICodedbOwnerControlCodec.Encode(body,secret)).ConfigureAwait(false);Live(startup);}
        async Task AuthenticateAndAdmitAsync(byte[] evidence,AICodedbRestartAttempt attempt,AICodedbRetainedHistoryAttempt history)
        {
            try { await AuthenticateOriginalAsync(evidence,attempt,history).ConfigureAwait(false); }
            catch { CloseOriginal();throw; }
        }
        void CloseOriginal(){var lifecycle=server as IAICodedbParentControlLifecycle;if(lifecycle!=null)lifecycle.CloseOriginal();}
        async Task AuthenticateOriginalAsync(byte[] evidence,AICodedbRestartAttempt attempt,AICodedbRetainedHistoryAttempt history)
        {
            var hello=await Read("hello",true).ConfigureAwait(false);identity["node_nonce"]=hello["node_nonce"];
            var nonce=random();if(nonce==null||nonce.Length!=32)throw Error("HOST_SCHEMA_INVALID");identity["parent_nonce"]=string.Concat(nonce.Select(b=>b.ToString("x2")));
            await Write(Body("challenge"),true).ConfigureAwait(false);await Read("authenticate",true).ConfigureAwait(false);await Write(Body("accepted"),true).ConfigureAwait(false);
            if(attempt!=null||history!=null)
            {
                if(evidence==null||evidence.Length<1||evidence.Length>65536)throw Error("RESPONSE_TOO_LARGE");
                var digest=AICodedbSessionContract.HashBytes(evidence);var count=(evidence.Length+3071)/3072;
                var begin=Body("evidence.begin");begin["document_sha256"]=digest;begin["byte_length"]=(long)evidence.Length;begin["chunk_count"]=(long)count;
                await Write(begin,true).ConfigureAwait(false);await Ack(digest,"begin",-1).ConfigureAwait(false);
                for(var index=0;index<count;index++)
                {var chunk=Body("evidence.chunk");chunk["document_sha256"]=digest;chunk["index"]=(long)index;chunk["data_base64"]=Convert.ToBase64String(evidence,index*3072,Math.Min(3072,evidence.Length-index*3072));await Write(chunk,true).ConfigureAwait(false);await Ack(digest,"chunk",index).ConfigureAwait(false);}
                var end=Body("evidence.end");end["document_sha256"]=digest;await Write(end,true).ConfigureAwait(false);await Ack(digest,"end",-2).ConfigureAwait(false);
                var challenge=await Read(history==null?"admission.challenge":"retained-history.challenge",true).ConfigureAwait(false);
                if(history==null)await attempt.RespondAsync(this,(string)identity["channel_id"],AICodedbOwnerControlCodec.Map(challenge["challenge"])).ConfigureAwait(false);
                else await history.RespondAsync(this,(string)identity["channel_id"],AICodedbOwnerControlCodec.Map(challenge["challenge"])).ConfigureAwait(false);
            }
            var lifecycle=server as IAICodedbParentControlLifecycle;if(lifecycle!=null)lifecycle.BeginServiceIdle();
        }
        async Task Ack(string digest,string step,int index)
        {var ackBody=await Read("evidence.ack",true).ConfigureAwait(false);if(!Equals(ackBody["document_sha256"],digest)||!Equals(ackBody["step"],step)||Convert.ToInt64(ackBody["index"])!=index)throw Error("BINDING_CONFLICT");}
        public Task SendAdmissionResponseAsync(Dictionary<string,object> challenge)
        {
            var body=Body("admission.response");body["receipt"]=AICodedbOwnerControlCodec.Clone(challenge);
            Live(true);
            // The reservation owns late-completion suppression and must consume
            // after this ORIGINAL write fulfills, even if its cutoff just passed.
            return server.WriteFrameAsync(AICodedbOwnerControlCodec.Encode(body,secret));
        }
        internal Task SendRetainedHistoryResponseAsync(Dictionary<string,object> challenge)
        {var body=Body("retained-history.response");body["receipt"]=AICodedbOwnerControlCodec.Clone(challenge);Live(true);
            return server.WriteFrameAsync(AICodedbOwnerControlCodec.Encode(body,secret));}
        public Task<AICodedbAuthenticatedRelease> ReadReleaseAsync()
        {lock(gate)return releaseRead??(releaseRead=Task.Run((Func<Task<AICodedbAuthenticatedRelease>>)ReadOriginalReleaseAsync));}
        async Task<AICodedbAuthenticatedRelease> ReadOriginalReleaseAsync()
        {
            try{return await ReadReleaseCoreAsync().ConfigureAwait(false);}
            catch{CloseOriginal();throw;}
        }
        async Task<AICodedbAuthenticatedRelease> ReadReleaseCoreAsync()
        {
            Task original;lock(gate)original=protocol;if(original==null)throw Error("BACKEND_UNAVAILABLE");await original.ConfigureAwait(false);
            // Waiting here has no startup lifetime timer. Once Stop is requested,
            // original frame assembly/IO deadlines are enforced by the port.
            var frame=await server.ReadFrameAsync().ConfigureAwait(false);Live(false);var body=AICodedbOwnerControlCodec.Decode(frame,secret);var expected=Body("release");
            foreach(var p in expected)if(!body.ContainsKey(p.Key)||AICodedbSessionClient.Canonical(body[p.Key])!=AICodedbSessionClient.Canonical(p.Value))throw Error("BINDING_CONFLICT");
            lock(gate){releaseBody=body;return release=new AICodedbAuthenticatedRelease(this,AICodedbOwnerControlCodec.EnvelopeBytes(frame));}
        }
        public Task AcknowledgeAsync(AICodedbAuthenticatedRelease original)
        {
            lock(gate){if(!ReferenceEquals(original,release)||release==null)throw Error("AUTHENTICATION_FAILED");if(ack!=null)return ack;
                var body=Body("release_ack");body["release_body_sha256"]=AICodedbSessionContract.HashBytes(AICodedbOwnerControlCodec.Bytes(releaseBody));return ack=WriteAckAndCloseAsync(body);}
        }
        async Task WriteAckAndCloseAsync(Dictionary<string,object> body)
        {try{await Write(body,false).ConfigureAwait(false);}finally{CloseOriginal();}}
        public Task Settlement {get{return server.Settlement;}}
    }
}
