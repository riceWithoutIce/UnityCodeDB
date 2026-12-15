using System;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // Local, optional product port. JSON cannot supply a claim or verifier.
    internal interface IAICodedbRetainedHistoryLaunchPorts
    {
        Task<AICodedbRetainedHistoryAttempt> PrepareRetainedHistoryAsync(IAICodedbParentProjectClaim claim,
            AICodedbParentTenureControl control, string channel, Dictionary<string,object> binding,
            string release, string profile, long deadline);
    }

    // A present-tense authorization, never an old exit/normal-Stop credential.
    internal sealed class AICodedbRetainedHistoryAttempt
    {
        readonly object gate=new object();
        readonly AICodedbParentTenureControl origin;
        readonly string project,channel,inventoryHash,evidenceHash,bindingJson;
        readonly long deadline;readonly Func<long> now;
        readonly Func<Dictionary<string,object>> recapture;
        readonly Action held;
        readonly byte[] evidence;
        bool dispatched;
        internal AICodedbRetainedHistoryAttempt(AICodedbParentTenureControl control,string projectIdentity,
            string originalChannel,Dictionary<string,object> binding,string release,string profile,
            Dictionary<string,object> inventory,Func<Dictionary<string,object>> capture,Action originalHeld,
            long cutoff,Func<long> clock)
        {
            origin=control??throw new ArgumentNullException(nameof(control));project=projectIdentity;channel=originalChannel;
            recapture=capture??throw new ArgumentNullException(nameof(capture));held=originalHeld??throw new ArgumentNullException(nameof(originalHeld));
            deadline=cutoff;now=clock??throw new ArgumentNullException(nameof(clock));bindingJson=AICodedbSessionClient.Canonical(binding);
            inventoryHash=AICodedbSessionContract.HashBytes(AICodedbOwnerControlCodec.Bytes(inventory));
            evidence=AICodedbOwnerControlCodec.Bytes(new Dictionary<string,object>{{"schema","codedb-retained-history-evidence/v1"},
                {"policy_id","empty-supervisor-verified-history/v3"},{"project_identity",project},{"binding",AICodedbOwnerControlCodec.Clone(binding)},
                {"release_sha256",release},{"profile_sha256",profile},{"channel_id",channel},{"inventory_sha256",inventoryHash}});
            evidenceHash=AICodedbSessionContract.HashBytes(evidence);Live();
        }
        internal byte[] Evidence {get{return (byte[])evidence.Clone();}}
        internal string EvidenceHash {get{return evidenceHash;}}
        void Live(){if(now()>=deadline)throw Error("DEADLINE_EXCEEDED");held();}
        internal async Task RespondAsync(AICodedbParentTenureControl control,string originalChannel,Dictionary<string,object> challenge)
        {
            lock(gate){if(dispatched)throw Error("REPLAY_REJECTED");dispatched=true;}
            Live();if(!ReferenceEquals(control,origin)||channel!=originalChannel)throw Error("AUTHENTICATION_FAILED");
            AICodedbOwnerControlCodec.ValidateRetainedHistoryChallenge(challenge);
            if(!Equals(challenge["project_identity"],project)||AICodedbSessionClient.Canonical(challenge["binding"])!=bindingJson
                ||!Equals(challenge["inventory_sha256"],inventoryHash)||!Equals(challenge["evidence_sha256"],evidenceHash))throw Error("BINDING_CONFLICT");
            var current=recapture();Live();
            if(AICodedbSessionContract.HashBytes(AICodedbOwnerControlCodec.Bytes(current))!=inventoryHash)throw Error("BINDING_CONFLICT");
            await origin.SendRetainedHistoryResponseAsync(challenge).ConfigureAwait(false);Live();
            // The original launch attempt retains the claim until real authority
            // + Editor attachment, including after this response completes.
        }
        static SessionContractException Error(string code){return new SessionContractException(code,"Retained history admission: "+code);}
    }
}
