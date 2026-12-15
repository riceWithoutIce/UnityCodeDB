using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;

namespace Rice.AI.Codedb.Editor
{
    // Bounded, portable wire codec only. No stream discovery or pipe creation.
    internal static class AICodedbOwnerControlCodec
    {
        internal const string Schema="codedb-owner-control/v1";
        internal const int MaxBodyBytes=8188,MaxFrameBytes=8192;
        static readonly UTF8Encoding Utf8=new UTF8Encoding(false,true);
        static readonly string[] Common={"schema","kind","channel_id","project_identity","binding","release_sha256","profile_sha256"};
        static readonly Dictionary<string,string[]> Fields=new Dictionary<string,string[]>{
            {"hello",new[]{"node_nonce"}},{"challenge",new[]{"node_nonce","parent_nonce"}},
            {"authenticate",new[]{"node_nonce","parent_nonce"}},{"accepted",new[]{"node_nonce","parent_nonce"}},
            {"release",new[]{"node_nonce","parent_nonce","receipt"}},{"release_ack",new[]{"node_nonce","parent_nonce","release_body_sha256"}},
            {"evidence.begin",new[]{"node_nonce","parent_nonce","document_sha256","byte_length","chunk_count"}},
            {"evidence.chunk",new[]{"node_nonce","parent_nonce","document_sha256","index","data_base64"}},
            {"evidence.end",new[]{"node_nonce","parent_nonce","document_sha256"}},
            {"evidence.ack",new[]{"node_nonce","parent_nonce","document_sha256","step","index"}},
            {"admission.challenge",new[]{"node_nonce","parent_nonce","challenge"}},
            {"admission.response",new[]{"node_nonce","parent_nonce","receipt"}},
            {"retained-history.challenge",new[]{"node_nonce","parent_nonce","challenge"}},
            {"retained-history.response",new[]{"node_nonce","parent_nonce","receipt"}}};
        static SessionContractException Error(string code="HOST_SCHEMA_INVALID"){return new SessionContractException(code,"Owner-control codec: "+code);}
        static bool Hex(string value,int size){return value!=null&&value.Length==size&&value.All(c=>c>='0'&&c<='9'||c>='a'&&c<='f');}
        static void Need(bool value){if(!value)throw Error();}
        internal static Dictionary<string,object> Map(object value){var map=value as Dictionary<string,object>;Need(map!=null);return map;}
        static void Exact(Dictionary<string,object> value,IEnumerable<string> keys){Need(value!=null);var list=keys.ToArray();Need(value.Count==list.Length&&list.All(value.ContainsKey));}
        static bool Same(object a,object b){return AICodedbSessionClient.Canonical(a)==AICodedbSessionClient.Canonical(b);}
        static bool Int(object value,long min,long max){return value is long&&(long)value>=min&&(long)value<=max||value is int&&(int)value>=min&&(int)value<=max;}
        internal static byte[] Bytes(object value){return Utf8.GetBytes(AICodedbSessionClient.Canonical(value));}
        internal static Dictionary<string,object> Clone(Dictionary<string,object> value){return AICodedbSessionContract.ParseBytes(Bytes(value),65536);}
        internal static void ValidateChallenge(Dictionary<string,object> value)
        {
            Exact(value,new[]{"project_identity","binding","previous_binding","mode","challenge","inventory_sha256","evidence_sha256"});
            Need(Project(value["project_identity"])&&Equals(value["mode"],"Restart")&&Hex(value["challenge"] as string,32)&&Hex(value["inventory_sha256"] as string,64)&&Hex(value["evidence_sha256"] as string,64));
            var next=Map(value["binding"]);var previous=Map(value["previous_binding"]);Binding(next);Binding(previous);
            var copy=Clone(next);copy["owner_epoch"]=previous["owner_epoch"];
            if(Equals(next["owner_epoch"],previous["owner_epoch"])||!Same(copy,previous))throw Error("BINDING_CONFLICT");
        }
        internal static void ValidateRetainedHistoryChallenge(Dictionary<string,object> value)
        {
            Exact(value,new[]{"project_identity","binding","previous_binding","mode","challenge","inventory_sha256","evidence_sha256"});
            Need(Project(value["project_identity"])&&Equals(value["mode"],"RetainedHistory")&&value["previous_binding"]==null
                &&Hex(value["challenge"] as string,32)&&Hex(value["inventory_sha256"] as string,64)&&Hex(value["evidence_sha256"] as string,64));
            Binding(Map(value["binding"]));
        }
        static bool Project(object value){var text=value as string;return text!=null&&text.StartsWith("sha256:",StringComparison.Ordinal)&&Hex(text.Substring(7),64);}
        static void Binding(Dictionary<string,object> value){try{AICodedbParentTransitionHolder.ValidateBinding(value);}catch(SessionContractException){throw Error();}}
        static byte[] Chunk(object value)
        {
            var text=value as string;Need(text!=null&&text.Length>=4&&text.Length<=4096);byte[] bytes;
            try{bytes=Convert.FromBase64String(text);}catch(FormatException){throw Error();}
            Need(Convert.ToBase64String(bytes)==text);if(bytes.Length<1||bytes.Length>3072)throw Error("RESPONSE_TOO_LARGE");return bytes;
        }
        static void Receipt(Dictionary<string,object> value)
        {
            var flags=new[]{"service_quiesced","provider_transport_closed","native_resources_released","original_work_settled","session_transport_closed","publication_settled","authority_released"};
            Exact(value,new[]{"schema","release_id","provider_exit","supervisor_manifest"}.Concat(flags));
            Need(Equals(value["schema"],"codedb-runtime-release/v1")&&Hex(value["release_id"] as string,32)&&flags.All(k=>Equals(value[k],true)));
            var exit=Map(value["provider_exit"]);Exact(exit,new[]{"code","signal"});Need(Int(exit["code"],0,0)&&exit["signal"]==null);
            AICodedbParentTransitionHolder.ValidateManifest(value["supervisor_manifest"]);
        }
        internal static Dictionary<string,object> ValidateBody(Dictionary<string,object> body)
        {
            Need(body!=null&&body.ContainsKey("kind"));var kind=body["kind"] as string;Need(kind!=null&&Fields.ContainsKey(kind));Exact(body,Common.Concat(Fields[kind]));
            Need(Equals(body["schema"],Schema)&&Hex(body["channel_id"] as string,32)&&Project(body["project_identity"])&&Hex(body["release_sha256"] as string,64)&&Hex(body["profile_sha256"] as string,64));Binding(Map(body["binding"]));
            Need(Hex(body["node_nonce"] as string,64)&&(kind=="hello"||Hex(body["parent_nonce"] as string,64)));
            if(kind=="release")Receipt(Map(body["receipt"]));
            if(kind=="release_ack")Need(Hex(body["release_body_sha256"] as string,64));
            if(kind.StartsWith("evidence.",StringComparison.Ordinal))
            {
                Need(Hex(body["document_sha256"] as string,64));
                if(kind=="evidence.begin")Need(Int(body["byte_length"],1,65536)&&Int(body["chunk_count"],1,22));
                if(kind=="evidence.chunk"){Need(Int(body["index"],0,21));Chunk(body["data_base64"]);}
                if(kind=="evidence.ack"){var step=body["step"] as string;Need(step=="begin"?Int(body["index"],-1,-1):step=="end"?Int(body["index"],-2,-2):step=="chunk"&&Int(body["index"],0,21));}
            }
            if(kind=="admission.challenge"||kind=="admission.response")
            {var challenge=Map(body[kind=="admission.challenge"?"challenge":"receipt"]);ValidateChallenge(challenge);if(!Same(challenge["binding"],body["binding"])||!Equals(challenge["project_identity"],body["project_identity"]))throw Error("BINDING_CONFLICT");}
            if(kind=="retained-history.challenge"||kind=="retained-history.response")
            {var challenge=Map(body[kind=="retained-history.challenge"?"challenge":"receipt"]);ValidateRetainedHistoryChallenge(challenge);if(!Same(challenge["binding"],body["binding"])||!Equals(challenge["project_identity"],body["project_identity"]))throw Error("BINDING_CONFLICT");}
            return body;
        }
        static byte[] Secret(string secret){Need(Hex(secret,64));return Enumerable.Range(0,32).Select(i=>Convert.ToByte(secret.Substring(i*2,2),16)).ToArray();}
        static string Proof(Dictionary<string,object> body,string secret)
        {using(var hmac=new HMACSHA256(Secret(secret)))return string.Concat(hmac.ComputeHash(Utf8.GetBytes(Schema+"/"+(string)body["kind"]+"\n"+AICodedbSessionClient.Canonical(body))).Select(b=>b.ToString("x2")));}
        internal static byte[] Encode(Dictionary<string,object> body,string secret)
        {
            var clone=Clone(body);ValidateBody(clone);var raw=Bytes(new Dictionary<string,object>{{"body",clone},{"proof",Proof(clone,secret)}});
            if(raw.Length>MaxBodyBytes)throw Error("RESPONSE_TOO_LARGE");var frame=new byte[raw.Length+4];frame[0]=(byte)(raw.Length>>24);frame[1]=(byte)(raw.Length>>16);frame[2]=(byte)(raw.Length>>8);frame[3]=(byte)raw.Length;Buffer.BlockCopy(raw,0,frame,4,raw.Length);return frame;
        }
        internal static Dictionary<string,object> Decode(byte[] frame,string secret)
        {
            Need(frame!=null&&frame.Length>=5&&frame.Length<=MaxFrameBytes);
            var size=((uint)frame[0]<<24)|((uint)frame[1]<<16)|((uint)frame[2]<<8)|frame[3];Need(size==frame.Length-4&&size<=MaxBodyBytes);
            var raw=new byte[size];Buffer.BlockCopy(frame,4,raw,0,raw.Length);Dictionary<string,object> envelope;
            try{envelope=AICodedbSessionContract.ParseBytes(raw,MaxBodyBytes);}catch(SessionContractException){throw Error();}
            Exact(envelope,new[]{"body","proof"});Need(Hex(envelope["proof"] as string,64)&&Bytes(envelope).SequenceEqual(raw));
            var body=ValidateBody(Map(envelope["body"]));var expected=Proof(body,secret);var actual=(string)envelope["proof"];var diff=0;for(var i=0;i<64;i++)diff|=expected[i]^actual[i];if(diff!=0)throw Error("AUTHENTICATION_FAILED");return body;
        }
        internal static byte[] EnvelopeBytes(byte[] frame){var raw=new byte[frame.Length-4];Buffer.BlockCopy(frame,4,raw,0,raw.Length);return raw;}
    }

    // Original fixed duplex port: authenticates every frame and handshake before
    // minting the holder receipt. Delegates retain original transport tasks; this
    // adapter neither opens a connection nor selects transport from wire input.
    internal sealed class AICodedbDecodedOriginalOwnerControl:IAICodedbOriginalOwnerControl
    {
        readonly object gate=new object();readonly Dictionary<string,object> identity;readonly string secret;
        readonly Func<Task<byte[]>> read;readonly Func<byte[],Task> write;readonly Task settlement;
        readonly bool dynamicNonces;readonly Func<byte[]> random;readonly Func<bool> current;
        Task<AICodedbAuthenticatedRelease> originalRead;Task originalAck;AICodedbAuthenticatedRelease release;Dictionary<string,object> releaseBody;
        internal AICodedbDecodedOriginalOwnerControl(Dictionary<string,object> fixedIdentity,string originalSecret,Func<Task<byte[]>> originalReadFrame,Func<byte[],Task> originalWriteFrame,Task originalSettlement,Func<byte[]> randomNonce=null,Func<bool> originalIsCurrent=null)
        {
            identity=AICodedbOwnerControlCodec.Clone(fixedIdentity);secret=originalSecret;read=originalReadFrame??throw new ArgumentNullException(nameof(originalReadFrame));write=originalWriteFrame??throw new ArgumentNullException(nameof(originalWriteFrame));settlement=originalSettlement??throw new ArgumentNullException(nameof(originalSettlement));
            dynamicNonces=!identity.ContainsKey("node_nonce")&&!identity.ContainsKey("parent_nonce");random=randomNonce??NewNonce;current=originalIsCurrent??(()=>true);
            var probe=Body("challenge");if(dynamicNonces){probe["node_nonce"]=new string('0',64);probe["parent_nonce"]=new string('0',64);}
            AICodedbOwnerControlCodec.Encode(probe,secret);
        }
        static byte[] NewNonce(){var bytes=new byte[32];using(var rng=RandomNumberGenerator.Create())rng.GetBytes(bytes);return bytes;}
        void Live(){if(!current())throw new SessionContractException("STALE_OPERATION","Original owner-control cutoff expired.");}
        async Task WriteCurrent(byte[] frame){Live();await write(frame).ConfigureAwait(false);Live();}
        Dictionary<string,object> Body(string kind)
        {var body=AICodedbOwnerControlCodec.Clone(identity);body["schema"]=AICodedbOwnerControlCodec.Schema;body["kind"]=kind;if(kind=="hello")body.Remove("parent_nonce");return body;}
        async Task<Dictionary<string,object>> ReadKind(string kind)
        {
            Live();var frame=await read().ConfigureAwait(false);Live();var body=AICodedbOwnerControlCodec.Decode(frame,secret);var expected=Body(kind);
            foreach(var pair in expected)if(!body.ContainsKey(pair.Key)||AICodedbSessionClient.Canonical(body[pair.Key])!=AICodedbSessionClient.Canonical(pair.Value))throw new SessionContractException("BINDING_CONFLICT","Original control identity/phase differs.");
            return body;
        }
        public Task<AICodedbAuthenticatedRelease> ReadReleaseAsync(){lock(gate)return originalRead??(originalRead=Task.Run((Func<Task<AICodedbAuthenticatedRelease>>)ReadOriginalAsync));}
        async Task<AICodedbAuthenticatedRelease> ReadOriginalAsync()
        {
            var hello=await ReadKind("hello").ConfigureAwait(false);
            if(dynamicNonces){identity["node_nonce"]=hello["node_nonce"];var nonce=random();if(nonce==null||nonce.Length!=32)throw new SessionContractException("HOST_SCHEMA_INVALID","Original 32-byte randomness required.");identity["parent_nonce"]=string.Concat(nonce.Select(b=>b.ToString("x2")));}
            await WriteCurrent(AICodedbOwnerControlCodec.Encode(Body("challenge"),secret)).ConfigureAwait(false);
            await ReadKind("authenticate").ConfigureAwait(false);await WriteCurrent(AICodedbOwnerControlCodec.Encode(Body("accepted"),secret)).ConfigureAwait(false);
            // Retain the exact verified bytes, never reserialize the proof record.
            Live();var frame=await read().ConfigureAwait(false);Live();var body=AICodedbOwnerControlCodec.Decode(frame,secret);var expected=Body("release");
            foreach(var pair in expected)if(!body.ContainsKey(pair.Key)||AICodedbSessionClient.Canonical(body[pair.Key])!=AICodedbSessionClient.Canonical(pair.Value))throw new SessionContractException("BINDING_CONFLICT","Original release identity differs.");
            lock(gate){releaseBody=body;return release=new AICodedbAuthenticatedRelease(this,AICodedbOwnerControlCodec.EnvelopeBytes(frame));}
        }
        public Task AcknowledgeAsync(AICodedbAuthenticatedRelease original)
        {
            lock(gate)
            {
                if(!ReferenceEquals(original,release)||release==null)throw new SessionContractException("AUTHENTICATION_FAILED","Original decoded receipt required.");
                if(originalAck==null){var ack=Body("release_ack");ack["release_body_sha256"]=AICodedbSessionContract.HashBytes(AICodedbOwnerControlCodec.Bytes(releaseBody));originalAck=WriteCurrent(AICodedbOwnerControlCodec.Encode(ack,secret));}return originalAck;
            }
        }
        public Task Settlement{get{return settlement;}}
    }
}
