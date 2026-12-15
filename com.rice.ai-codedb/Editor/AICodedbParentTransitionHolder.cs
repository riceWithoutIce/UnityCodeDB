using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // These are trusted in-process ports, not public wire data or proof flags.
    // A real codec must authenticate the original one-shot channel before it
    // returns a receipt. Constructing this local container is not authentication.
    internal interface IAICodedbOriginalOwnerControl
    {
        Task<AICodedbAuthenticatedRelease> ReadReleaseAsync();
        Task AcknowledgeAsync(AICodedbAuthenticatedRelease original);
        Task Settlement { get; }
    }
    internal sealed class AICodedbAuthenticatedRelease
    {
        internal readonly IAICodedbOriginalOwnerControl Origin;
        internal readonly byte[] Bytes;
        internal AICodedbAuthenticatedRelease(IAICodedbOriginalOwnerControl origin, byte[] canonicalEnvelope)
        { Origin = origin; Bytes = canonicalEnvelope == null ? null : (byte[])canonicalEnvelope.Clone(); }
    }
    internal interface IAICodedbRestartAttemptControl
    {
        // The implementation is the same authenticated next-Node slot retained
        // by Reserve, never a connection selected by a challenge JSON payload.
        Task SendAdmissionResponseAsync(Dictionary<string, object> originalChallenge);
    }
    internal interface IAICodedbParentStopArchivePort
    {
        Task<AICodedbParentStopArchiveEffect> ArchiveExactAfterStopAsync(string projectIdentity,
            Dictionary<string, object> originalManifest, Dictionary<string, object> previousBinding,
            long originalStopCutoff);
    }
    internal sealed class AICodedbParentStopArchiveEffect
    {
        readonly object gate=new object();readonly Func<Task> complete;readonly Dictionary<string,object> commit;Task settlement;
        internal AICodedbParentStopArchiveEffect(Dictionary<string,object> originalCommit,Func<Task> originalComplete)
        {commit=AICodedbOwnerControlCodec.Clone(originalCommit??throw new ArgumentNullException(nameof(originalCommit)));complete=originalComplete??throw new ArgumentNullException(nameof(originalComplete));}
        internal Dictionary<string,object> CopyCommit(){return AICodedbOwnerControlCodec.Clone(commit);}
        internal Task CompleteAsync(){lock(gate)return settlement??(settlement=complete()??Task.FromException(new SessionContractException("BACKEND_UNAVAILABLE","Stop archive completion missing.")));}
    }

    // Retains original proof observation after Editor/Viewer business revocation.
    // No Unity API, file IO, process creation, PID lookup or cancellation of the
    // original control tasks is performed by this holder.
    internal sealed class AICodedbParentTransitionHolder
    {
        readonly object gate = new object();
        readonly IAICodedbOriginalOwnerControl control;
        readonly Dictionary<string, object> previous;
        readonly string project, releaseHash, profileHash, channel;
        readonly Task<int> originalExit;
        readonly Task localIo, ownership, tenure;
        readonly IAICodedbParentStopArchivePort stopArchive;
        readonly Func<long> clock;
        readonly long originalDeadline;
        readonly TaskCompletionSource<bool> available = Completion();
        readonly Task proofSettlement;
        string state = "Observing", failure;
        bool businessRevoked;
        byte[] releaseBytes;
        string releaseDigest;
        Dictionary<string, object> releaseManifest, archiveCommit;
        Task releaseAcknowledgement;
        AICodedbRestartAttempt reserved;

        internal AICodedbParentTransitionHolder(string projectIdentity, Dictionary<string, object> previousBinding,
            string selectedReleaseSha256, string selectedProfileSha256, string originalChannelId,
            IAICodedbOriginalOwnerControl originalControl, Task<int> nodeExit, Task localIoSettlement,
            Task originalOwnershipSettlement, Task originalTenureSettlement, long releaseDeadline,
            Func<long> now = null, IAICodedbParentStopArchivePort originalStopArchive = null)
        {
            project = projectIdentity; previous = Copy(previousBinding); releaseHash = selectedReleaseSha256;
            profileHash = selectedProfileSha256; channel = originalChannelId;
            if (!Hex(project?.StartsWith("sha256:", StringComparison.Ordinal) == true ? project.Substring(7) : null, 64)
                || !Hex(releaseHash, 64) || !Hex(profileHash, 64) || !Hex(channel, 32)) throw Error("BINDING_CONFLICT");
            ValidateBinding(previous);
            control = originalControl ?? throw new ArgumentNullException(nameof(originalControl));
            originalExit = nodeExit ?? throw new ArgumentNullException(nameof(nodeExit));
            localIo = localIoSettlement ?? throw new ArgumentNullException(nameof(localIoSettlement));
            ownership = originalOwnershipSettlement ?? throw new ArgumentNullException(nameof(originalOwnershipSettlement));
            tenure = originalTenureSettlement ?? throw new ArgumentNullException(nameof(originalTenureSettlement));
            stopArchive = originalStopArchive;
            clock = now ?? Stopwatch.GetTimestamp; originalDeadline = releaseDeadline;
            Live();
            proofSettlement = Task.Run((Func<Task>)ObserveOriginalAsync);
        }
        static TaskCompletionSource<bool> Completion()
        { return new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously); }
        internal string State { get { lock (gate) return state; } }
        internal string FailureCode { get { lock (gate) return failure; } }
        internal bool BusinessRevoked { get { lock (gate) return businessRevoked; } }
        internal Task ProofSettlement { get { return proofSettlement; } }
        internal Task Availability { get { return available.Task; } }
        // Bounded read-only original diagnostics; no task creation or admission.
        internal Dictionary<string, object> CopyCompilationEvidence()
        {
            lock (gate)
            {
                var result = new Dictionary<string, object> {
                    { "state", state }, { "failure_code", failure },
                    { "proof_settlement", proofSettlement.Status.ToString() },
                    { "availability", available.Task.Status.ToString() },
                    { "release_deadline", originalDeadline },
                    { "release_ack_task", releaseAcknowledgement == null ? null : releaseAcknowledgement.Status.ToString() },
                    { "archive_commit", archiveCommit == null ? null : AICodedbOwnerControlCodec.Clone(archiveCommit) },
                    { "release_sha256", releaseDigest }
                };
                if (releaseBytes != null)
                {
                    var envelope = AICodedbSessionContract.ParseBytes(releaseBytes, 8188);
                    var receipt = Map(Map(envelope["body"])["receipt"]);
                    var summary = new Dictionary<string, object>();
                    foreach (var name in new[] { "service_quiesced", "provider_transport_closed", "native_resources_released", "original_work_settled", "session_transport_closed", "publication_settled", "authority_released", "provider_exit" })
                        summary[name] = receipt[name];
                    result["release_summary"] = summary;
                }
                return result;
            }
        }
        internal byte[] CopyAvailableRelease()
        {
            lock (gate)
            {
                if (state != "Available" && state != "Reserved" && state != "Consumed") throw Error("STOP_UNCONFIRMED");
                return (byte[])releaseBytes.Clone();
            }
        }
        internal bool HasArchivedCommit { get { lock (gate) return archiveCommit != null && (state == "Available" || state == "Reserved" || state == "Consumed"); } }
        internal Dictionary<string, object> CopyArchivedCommit()
        {
            lock (gate)
            {
                if (archiveCommit == null || (state != "Available" && state != "Reserved" && state != "Consumed"))
                    throw Error("STOP_UNCONFIRMED");
                return AICodedbOwnerControlCodec.Clone(archiveCommit);
            }
        }
        internal void RevokeBusiness() { lock (gate) businessRevoked = true; }
        static SessionContractException Error(string code)
        { return new SessionContractException(code, "Original parent transition gate: " + code); }
        void Live() { if (clock() >= originalDeadline) throw Error("DEADLINE_EXCEEDED"); }
        static bool Hex(string value, int size)
        { return value != null && value.Length == size && value.All(c => c >= '0' && c <= '9' || c >= 'a' && c <= 'f'); }
        static Dictionary<string, object> Copy(Dictionary<string, object> value)
        {
            if (value == null) throw Error("BINDING_CONFLICT");
            return AICodedbSessionContract.ParseBytes(Encoding.UTF8.GetBytes(AICodedbSessionClient.Canonical(value)), 65536);
        }
        static bool Same(object a, object b) { return AICodedbSessionClient.Canonical(a) == AICodedbSessionClient.Canonical(b); }
        static void Exact(Dictionary<string, object> value, params string[] keys)
        { if (value == null || value.Count != keys.Length || keys.Any(k => !value.ContainsKey(k))) throw Error("HOST_SCHEMA_INVALID"); }
        static Dictionary<string, object> Map(object value)
        { var map = value as Dictionary<string, object>; if (map == null) throw Error("HOST_SCHEMA_INVALID"); return map; }
        internal static void ValidateBinding(Dictionary<string, object> value)
        {
            Exact(value, "control_contract_id", "control_contract_version", "control_contract_sha256", "runtime_contract_sha256", "instance_id", "activation_epoch", "owner_epoch", "generation_id", "lifecycle_id");
            if (!(value["control_contract_version"] is long) || (long)value["control_contract_version"] < 1 || (long)value["control_contract_version"] > int.MaxValue
                || !Hex(value["control_contract_sha256"] as string,64) || !Hex(value["runtime_contract_sha256"] as string,64)
                || new[]{"instance_id","activation_epoch","owner_epoch"}.Any(k=>!Hex(value[k] as string,32))
                || !Name(value["control_contract_id"] as string,64) || !Name(value["lifecycle_id"] as string,128)
                || !Generation(value["generation_id"] as string)) throw Error("BINDING_CONFLICT");
        }
        static bool Name(string value, int limit)
        { return value != null && value.Length >= 1 && value.Length <= limit && value.All(c => c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '.' || c == '_' || c == '-'); }
        static bool Generation(string value)
        { return value != null && value.Length >= 5 && value.Length <= 64 && value.StartsWith("poc.",StringComparison.Ordinal) && value[4] >= '1' && value[4] <= '9' && value.Skip(5).All(c=>c>='0'&&c<='9'); }
        static void Identity(object value)
        {
            var identity=Map(value);Exact(identity,"dev","ino");
            foreach(var key in new[]{"dev","ino"})
            {
                var raw=identity[key] as string;ulong number;
                if(raw==null||raw.Length<1||raw.Length>20||(raw.Length>1&&raw[0]=='0')||!raw.All(c=>c>='0'&&c<='9')
                    ||!ulong.TryParse(raw,NumberStyles.None,CultureInfo.InvariantCulture,out number))throw Error("HOST_SCHEMA_INVALID");
            }
        }
        internal static void ValidateManifest(object value)
        {
            var manifest=Map(value);Exact(manifest,"root_identity","members");Identity(manifest["root_identity"]);
            var members=manifest["members"] as List<object>;
            if(members==null||members.Count!=4)throw Error("HOST_SCHEMA_INVALID");
            var expected=new HashSet<string>(new[]{"supervisor.lock","owner-record.json","publication-state.json","publication-staging"},StringComparer.Ordinal);
            Dictionary<string,object> owner=null,ownerLock=null;
            foreach(var raw in members)
            {
                var member=Map(raw);Exact(member,"relative_path","kind","identity","byte_length","sha256");Identity(member["identity"]);
                var path=member["relative_path"] as string;
                if(path==null||!expected.Remove(path)||!(member["byte_length"] is long))throw Error("HOST_SCHEMA_INVALID");
                var length=(long)member["byte_length"];
                if(path=="publication-staging")
                {if(!Equals(member["kind"],"directory")||length!=0||member["sha256"]!=null)throw Error("HOST_SCHEMA_INVALID");}
                else if(!Equals(member["kind"],"file")||length<1||length>4194304||!Hex(member["sha256"] as string,64))throw Error("HOST_SCHEMA_INVALID");
                if(path=="supervisor.lock")ownerLock=member;if(path=="owner-record.json")owner=member;
            }
            if(!Equals(owner["byte_length"],ownerLock["byte_length"])||!Equals(owner["sha256"],ownerLock["sha256"]))throw Error("BINDING_CONFLICT");
        }
        void ValidateRelease(AICodedbAuthenticatedRelease value)
        {
            if (value == null || !ReferenceEquals(value.Origin, control) || value.Bytes == null || value.Bytes.Length == 0 || value.Bytes.Length > 8188) throw Error("AUTHENTICATION_FAILED");
            var envelope = AICodedbSessionContract.ParseBytes(value.Bytes, 8188);
            if (AICodedbSessionClient.Canonical(envelope) != new UTF8Encoding(false,true).GetString(value.Bytes)) throw Error("HOST_SCHEMA_INVALID");
            Exact(envelope,"body","proof"); if (!Hex(envelope["proof"] as string,64)) throw Error("AUTHENTICATION_FAILED");
            var body = Map(envelope["body"]);
            Exact(body,"schema","kind","channel_id","project_identity","binding","release_sha256","profile_sha256","node_nonce","parent_nonce","receipt");
            if (!Equals(body["schema"],"codedb-owner-control/v1") || !Equals(body["kind"],"release") || !Equals(body["channel_id"],channel)
                || !Equals(body["project_identity"],project) || !Same(body["binding"],previous) || !Equals(body["release_sha256"],releaseHash)
                || !Equals(body["profile_sha256"],profileHash) || !Hex(body["node_nonce"] as string,64) || !Hex(body["parent_nonce"] as string,64)) throw Error("BINDING_CONFLICT");
            var receipt=Map(body["receipt"]);
            Exact(receipt,"schema","release_id","service_quiesced","provider_exit","provider_transport_closed","native_resources_released","original_work_settled","session_transport_closed","publication_settled","authority_released","supervisor_manifest");
            if (!Equals(receipt["schema"],"codedb-runtime-release/v1") || !Hex(receipt["release_id"] as string,32)) throw Error("HOST_SCHEMA_INVALID");
            foreach(var k in new[]{"service_quiesced","provider_transport_closed","native_resources_released","original_work_settled","session_transport_closed","publication_settled","authority_released"})
                if (!Equals(receipt[k],true)) throw Error("STOP_UNCONFIRMED");
            var exit=Map(receipt["provider_exit"]);Exact(exit,"code","signal");if (!Equals(exit["code"],0L) || exit["signal"]!=null) throw Error("STOP_UNCONFIRMED");
            // The authenticated original source owns filesystem capture. This
            // holder also enforces the exact bounded serialized manifest.
            ValidateManifest(receipt["supervisor_manifest"]);
            lock (gate) releaseManifest=AICodedbOwnerControlCodec.Clone(Map(receipt["supervisor_manifest"]));
        }
        static void ValidateArchiveCommit(Dictionary<string,object> commit,Dictionary<string,object> oldBinding,Dictionary<string,object> manifest)
        {
            var names=new[]{"archive_relative_path","source_manifest_sha256","destination_manifest_sha256","source_absent","completed"};
            var hash=AICodedbSessionContract.HashBytes(AICodedbOwnerControlCodec.Bytes(manifest));
            if(commit==null||commit.Count!=names.Length||names.Any(k=>!commit.ContainsKey(k))
                ||!Equals(commit["archive_relative_path"],"authority-archive/"+oldBinding["owner_epoch"])
                ||!Equals(commit["source_manifest_sha256"],hash)||!Equals(commit["destination_manifest_sha256"],hash)
                ||!Equals(commit["source_absent"],true)||!Equals(commit["completed"],true))throw Error("BINDING_CONFLICT");
        }
        async Task ObserveOriginalAsync()
        {
            Exception first = null;
            try
            {
                var receipt = await control.ReadReleaseAsync().ConfigureAwait(false); Live(); ValidateRelease(receipt);
                lock (gate) { if (state != "Observing") throw Error("DEADLINE_EXCEEDED"); releaseBytes=(byte[])receipt.Bytes.Clone();releaseDigest=AICodedbSessionContract.HashBytes(releaseBytes);state="Acknowledging"; }
                // ACK does not await outer exit: the original Node needs this
                // response before it can close its control stream and exit.
                var acknowledgement = control.AcknowledgeAsync(receipt);
                lock (gate) releaseAcknowledgement = acknowledgement;
                await acknowledgement.ConfigureAwait(false); Live();
                lock (gate) if (state == "Acknowledging") state="AwaitingOuterSettlement";
            }
            catch(Exception e) { first=e; }
            // Retain every actual responsibility even after validation/ACK failure.
            try { await Task.WhenAll(originalExit,localIo,ownership,tenure,control.Settlement).ConfigureAwait(false); }
            catch(Exception e) { if(first==null)first=e; }
            try
            {
                if(first!=null)throw first;
                Live(); if(await originalExit.ConfigureAwait(false)!=0)throw Error("STOP_UNCONFIRMED");
                if(stopArchive!=null)
                {
                    Dictionary<string,object> manifest;
                    lock(gate)manifest=AICodedbOwnerControlCodec.Clone(releaseManifest);
                    AICodedbParentStopArchiveEffect effect=null;
                    Live();effect=await stopArchive.ArchiveExactAfterStopAsync(project,manifest,Copy(previous),originalDeadline).ConfigureAwait(false);
                    if(effect==null)throw Error("BACKEND_UNAVAILABLE");
                    Live();var committed=effect.CopyCommit();ValidateArchiveCommit(committed,previous,manifest);
                    lock(gate)archiveCommit=AICodedbOwnerControlCodec.Clone(committed);
                    // Release the dedicated claim only after the exact commit
                    // is validated and retained by this original holder. Any
                    // unknown effect keeps the original claim responsibility.
                    await effect.CompleteAsync().ConfigureAwait(false);
                    Live();
                }
                lock(gate)
                {
                    if(state!="AwaitingOuterSettlement")throw Error("DEADLINE_EXCEEDED");
                    state="Available";available.TrySetResult(true);
                }
            }
            catch(Exception e)
            {
                lock(gate){state="Unconfirmed";failure=(e as SessionContractException)?.Code??"STOP_UNCONFIRMED";available.TrySetException(e);}
            }
        }
        // Bounds an observation only. It never cancels original IO or completes
        // ProofSettlement; no new control connection is opened on timeout.
        internal async Task WaitAvailableAsync(int timeoutMs, CancellationToken cancellation=default(CancellationToken))
        {
            if(timeoutMs<=0)throw new ArgumentOutOfRangeException(nameof(timeoutMs));
            using(var wait=CancellationTokenSource.CreateLinkedTokenSource(cancellation))
            {
                var delay=Task.Delay(timeoutMs,wait.Token);
                if(await Task.WhenAny(available.Task,delay).ConfigureAwait(false)!=available.Task)
                { cancellation.ThrowIfCancellationRequested();throw Error("DEADLINE_EXCEEDED"); }
                wait.Cancel();await available.Task.ConfigureAwait(false);
            }
        }
        internal AICodedbRestartAttempt Reserve(Dictionary<string,object> targetBinding,string nextChannelId,string evidenceSha256,
            IAICodedbRestartAttemptControl authenticatedNextControl,long attemptDeadline)
        {
            if(!Hex(evidenceSha256,64))throw Error("BINDING_CONFLICT");
            var attempt=ReservePendingEvidence(targetBinding,nextChannelId,authenticatedNextControl,attemptDeadline);
            attempt.BindEvidence(evidenceSha256);return attempt;
        }
        // Reserve the original proof before the archive effect. Its digest can
        // only be bound once the trusted archive port has returned its commit.
        internal AICodedbRestartAttempt ReservePendingEvidence(Dictionary<string,object> targetBinding,string nextChannelId,
            IAICodedbRestartAttemptControl authenticatedNextControl,long attemptDeadline)
        {
            var target=Copy(targetBinding);ValidateBinding(target);
            if(!Hex(nextChannelId,32)||nextChannelId==channel||authenticatedNextControl==null||clock()>=attemptDeadline)throw Error("BINDING_CONFLICT");
            var changed=Copy(previous);changed["owner_epoch"]=target["owner_epoch"];
            if(Equals(previous["owner_epoch"],target["owner_epoch"])||!Same(changed,target))throw Error("BINDING_CONFLICT");
            lock(gate)
            {
                if(state!="Available"||reserved!=null)throw Error("BUSY");
                state="Reserved";
                return reserved=new AICodedbRestartAttempt(this,project,previous,target,nextChannelId,null,releaseDigest,authenticatedNextControl,attemptDeadline,clock);
            }
        }
        internal void Consume(AICodedbRestartAttempt attempt)
        { lock(gate){if(!ReferenceEquals(attempt,reserved)||state!="Reserved")throw Error("BINDING_CONFLICT");state="Consumed";} }
    }

    internal sealed class AICodedbRestartAttempt
    {
        readonly object gate=new object();
        readonly AICodedbParentTransitionHolder holder;
        readonly string project,channel;string evidence;
        readonly Dictionary<string,object> previous,target;
        readonly IAICodedbRestartAttemptControl control;
        readonly long deadline;readonly Func<long> clock;
        string challengeBytes;Task response;
        internal readonly string PreviousReleaseSha256;
        internal AICodedbRestartAttempt(AICodedbParentTransitionHolder original,string projectIdentity,Dictionary<string,object> oldBinding,
            Dictionary<string,object> newBinding,string nextChannel,string evidenceHash,string previousReleaseDigest,
            IAICodedbRestartAttemptControl originalNextControl,long originalDeadline,Func<long> now)
        {holder=original;project=projectIdentity;previous=oldBinding;target=newBinding;channel=nextChannel;evidence=evidenceHash;PreviousReleaseSha256=previousReleaseDigest;control=originalNextControl;deadline=originalDeadline;clock=now;}
        static SessionContractException Error(string code){return new SessionContractException(code,"Reserved restart attempt: "+code);}
        internal void BindEvidence(string digest)
        {lock(gate){if(evidence!=null||response!=null||!Hex(digest,64))throw Error("BINDING_CONFLICT");if(clock()>=deadline)throw Error("DEADLINE_EXCEEDED");evidence=digest;}}
        internal Task RespondAsync(IAICodedbRestartAttemptControl authenticatedOrigin,string nextChannelId,Dictionary<string,object> challenge)
        {
            var raw=AICodedbSessionClient.Canonical(challenge);
            lock(gate)
            {
                if(!ReferenceEquals(authenticatedOrigin,control)||nextChannelId!=channel)throw Error("AUTHENTICATION_FAILED");
                if(response!=null){if(raw!=challengeBytes)throw Error("REPLAY_REJECTED");return response;}
                if(clock()>=deadline)throw Error("DEADLINE_EXCEEDED");
                if(evidence==null)throw Error("BINDING_CONFLICT");
                var names=new[]{"project_identity","binding","previous_binding","mode","challenge","inventory_sha256","evidence_sha256"};
                if(challenge.Count!=names.Length||names.Any(k=>!challenge.ContainsKey(k))||!Equals(challenge["project_identity"],project)
                    ||AICodedbSessionClient.Canonical(challenge["binding"])!=AICodedbSessionClient.Canonical(target)
                    ||AICodedbSessionClient.Canonical(challenge["previous_binding"])!=AICodedbSessionClient.Canonical(previous)
                    ||!Equals(challenge["mode"],"Restart")||!Equals(challenge["evidence_sha256"],evidence)
                    ||!Hex(challenge["challenge"] as string,32)||!Hex(challenge["inventory_sha256"] as string,64))throw Error("BINDING_CONFLICT");
                challengeBytes=raw;
                var copy=AICodedbSessionContract.ParseBytes(Encoding.UTF8.GetBytes(raw),8188);
                response=Task.Run(()=>SendOriginalAsync(copy));return response;
            }
        }
        static bool Hex(string value,int size){return value!=null&&value.Length==size&&value.All(c=>c>='0'&&c<='9'||c>='a'&&c<='f');}
        async Task SendOriginalAsync(Dictionary<string,object> challenge)
        {
            if(clock()>=deadline)throw Error("DEADLINE_EXCEEDED");
            await control.SendAdmissionResponseAsync(challenge).ConfigureAwait(false);
            // A completed original write consumes the record even if observed
            // late. It must never become transferable to a second next Node.
            holder.Consume(this);
            if(clock()>=deadline)throw Error("DEADLINE_EXCEEDED");
        }
    }
}
