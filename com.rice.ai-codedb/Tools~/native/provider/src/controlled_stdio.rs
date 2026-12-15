// Rice-authored bounded, opt-in stdio protocol owner, MIT.
// No IO, process launch, thread, business queue, or substitute resource owner.
use serde_json::{json, Value};
use crate::controlled_query::{IndexedQuery,QueryFailure};
use crate::indexer::ReadySemanticResources;
use crate::controlled_semantic_prepare::{PrepareInput,PrepareLimits,PreparedSemanticResources};
use crate::controlled_semantic_prepare_chunks::{ChunkAssembler,ChunkError,OwnedSemanticTransfer};
use crate::controlled_semantic_prepare_wire::{parse_request,PrepareRequest,WireError};
use crate::controlled_watch::Cutoff;

pub(crate) const FRAME_MAX: usize = 8192;
pub(crate) const WRITE_MAX: usize = FRAME_MAX + 1;
const PROOF_MAX: usize = 256;
const I64_MAX: u64 = i64::MAX as u64;
const SAFE_MAX: u64 = 9007199254740991;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Error { Schema, Capacity, Busy, Closed, Binding, Clock, Expired, Port, Protocol, Write }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Phase { Created, Initializing, AwaitNotification, AwaitTools, AwaitPreparation, Ready, Retiring, Quiesced, Failed, Closed }
#[derive(Clone, Debug)]
pub(crate) struct Context {
    pub project_identity: String, pub binding: Value, pub provider_identity: Value,
    pub host_source_id: String, pub project_root: String, pub domain_id: String, pub frequency: u64,
}
#[derive(Clone, Copy, Debug)]
pub(crate) struct Limits { pub query_bytes: usize, pub max_results: u8, pub response_bytes: usize }
#[derive(Clone, Copy, Debug)]
pub(crate) struct Reading { pub ticks: u64, pub frequency: u64 }
pub(crate) trait Clock { fn read(&mut self) -> Result<Reading, Error>; }
#[derive(Clone, Debug)]
pub(crate) struct Deadline { pub ticks: u64, pub frequency: u64, pub domain: [u8; 16] }
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct PortFacts {
    pub semantic_invalidated: bool,
    pub initialized: bool,
    pub settled: bool,
    pub admission_closed: bool,
    pub business_settled: bool,
    pub background_settled: bool,
    pub writers_settled: bool,
    pub failed: bool,
}
pub(crate) enum ReplyView<'a> {
    Find(&'a str),
    IndexedQuery(Result<&'a str,QueryFailure>),
    SemanticPrepared(Result<&'a PreparedSemanticResources,QueryFailure>),
    Failed,
}
pub(crate) trait Reply { fn view(&self) -> ReplyView<'_>; }
/// poll must report actual original resource facts, never echo the retire input.
/// Reply retains the existing business slot until its actual Drop after write.
pub(crate) trait Port {
    type Reply: Reply;
    fn start(&mut self) -> Result<(), Error>;
    fn poll(&mut self) -> PortFacts;
    fn find(&mut self, query: &str, max_results: u8) -> Result<(), Error>;
    fn indexed_query(&mut self, query:IndexedQuery, cutoff:Cutoff) -> Result<(), Error>;
    /// Trusted startup-only preparation. This is deliberately absent from the
    /// wire tool surface and may be called only before tools/list is emitted.
    fn prepare_semantic(&mut self, input:PrepareInput, cutoff:Cutoff) -> Result<(), Error>;
    fn take_response(&mut self) -> Option<Self::Reply>;
    fn retire(&mut self, deadline: &Deadline) -> Result<(), Error>;
    fn stop(&mut self);
}
#[derive(Clone)]
struct Retirement { request: Value, id: String, deadline: Deadline }
#[derive(Clone, Copy)]
enum WriteKind { Initialize, Preparation, Tools, Business, Retirement, ResourceInvalidation }
struct Output { bytes: Vec<u8>, kind: WriteKind }
pub(crate) struct PreparationPlan { input: PrepareInput, cutoff: Cutoff, request:Option<PrepareRequest> }
impl PreparationPlan {
    pub(crate) fn new(input:PrepareInput, cutoff:Cutoff)->Self { Self {input,cutoff,request:None} }
    /// Compose one already-owned, fully assembled wire transfer into the
    /// existing trusted startup plan. The caller supplies the original
    /// manifest digest and every native limit explicitly; this seam never
    /// opens input_root, re-reads a path, creates defaults or starts work.
    pub(crate) fn from_owned_transfer(transfer:OwnedSemanticTransfer,
        expected_manifest_sha256:[u8;32],limits:PrepareLimits,cutoff:Cutoff)
        ->Result<Self,ChunkError> {
        let input=transfer.into_prepare_input(expected_manifest_sha256,limits)?;
        Ok(Self::new(input,cutoff))
    }
}
/// One-shot bridge from already-framed preparation wire to the existing plan.
/// It owns only the assembler and explicit composition inputs. A rejected
/// chunk or commit permanently closes this operation; no frame is retried or
/// redirected to another reader, queue or preparation owner.
pub(crate) struct OwnedSemanticPreparation {
    assembler:Option<ChunkAssembler>,
    expected_manifest_sha256:[u8;32],
    limits:PrepareLimits,
    cutoff:Cutoff,
    request:PrepareRequest,
    terminal:bool,
}
impl OwnedSemanticPreparation {
    pub(crate) fn from_request_bytes(bytes:&[u8],expected_manifest_sha256:[u8;32],limits:PrepareLimits,cutoff:Cutoff)->Result<Self,ChunkError> {
        let request=parse_request(bytes).map_err(|error|match error {
            WireError::Schema=>ChunkError::Schema,WireError::Capacity=>ChunkError::Capacity,
            WireError::Binding=>ChunkError::Binding,WireError::Protocol=>ChunkError::Protocol,
        })?;
        Self::new(request,expected_manifest_sha256,limits,cutoff)
    }
    pub(crate) fn new(request:PrepareRequest,expected_manifest_sha256:[u8;32],limits:PrepareLimits,cutoff:Cutoff)->Result<Self,ChunkError> {
        // Check trusted composition budgets BEFORE the assembler allocates any
        // request-sized buffers. Wire budgets never authorize their own growth.
        let p=&request.params;
        let bounded=|v:&Value,max:usize|v.as_u64().is_some_and(|n|n>0&&n<=max as u64);
        let digest=expected_manifest_sha256.iter().map(|b|format!("{b:02x}")).collect::<String>();
        if p["model_manifest_sha256"]!=digest || p["deadline_proof"]["frequency"]!=cutoff.frequency.to_string()
            || p["deadline_proof"]["deadline_ticks"]!=cutoff.ticks.to_string()
            || p["deadline_proof"]["domain_id"]!=cutoff.domain.iter().map(|b|format!("{b:02x}")).collect::<String>() {return Err(ChunkError::Binding);}
        if !bounded(&p["transfer"]["manifest_bytes"],limits.manifest_bytes)
            || !bounded(&p["model_input_bytes"],limits.total_input_bytes)
            || !bounded(&p["transfer"]["max_transfer_bytes"],limits.total_input_bytes) {return Err(ChunkError::Capacity);}
        let files=p["files"].as_array().ok_or(ChunkError::Schema)?;
        if files.len()!=3 {return Err(ChunkError::Schema);}
        let mut actual_model=0u64;
        for (file,max) in files.iter().zip([limits.tokenizer_bytes,limits.model_bytes,limits.config_bytes]) {
            if !bounded(&file["bytes"],max) {return Err(ChunkError::Capacity);}
            actual_model=actual_model.checked_add(file["bytes"].as_u64().ok_or(ChunkError::Schema)?).ok_or(ChunkError::Capacity)?;
        }
        let manifest=p["transfer"]["manifest_bytes"].as_u64().ok_or(ChunkError::Schema)?;
        if p["model_input_bytes"]!=actual_model
            || actual_model.checked_add(manifest).is_none_or(|total|total>limits.total_input_bytes as u64) {return Err(ChunkError::Capacity);}
        Ok(Self {assembler:Some(ChunkAssembler::new(request.clone())?),expected_manifest_sha256,limits,cutoff,request,terminal:false})
    }
    pub(crate) fn accept_chunk(&mut self,bytes:&[u8])->Result<(),ChunkError> {
        if self.terminal {return Err(ChunkError::Closed);}
        let result=self.assembler.as_mut().ok_or(ChunkError::Closed)?.accept_chunk(bytes);
        if result.is_err() {self.terminal=true;self.assembler.take();}
        result
    }
    pub(crate) fn commit(&mut self,bytes:&[u8])->Result<PreparationPlan,ChunkError> {
        if self.terminal {return Err(ChunkError::Closed);}
        let mut assembler=self.assembler.take().ok_or(ChunkError::Closed)?;
        let result=assembler.commit(bytes).and_then(|transfer|PreparationPlan::from_owned_transfer(transfer,self.expected_manifest_sha256,self.limits,self.cutoff))
            .map(|mut plan|{plan.request=Some(self.request.clone());plan});
        self.terminal=true;
        result
    }
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum PrepareIngressState { AwaitRequest, AwaitChunks, Ready, Taken, Failed }
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum PrepareFrameKind { Normal, Semantic }
/// Bounded, side-effect-free method probe used by Driver before dispatch. It
/// recognizes only an exact top-level semantic method; strict canonical,
/// schema and identity validation remains owned by PrepareIngress. Completely
/// unparsable bodies stay on the existing Engine error path.
pub(crate) fn classify_preparation_frame(bytes:&[u8])->PrepareFrameKind {
    if bytes.is_empty() || bytes.len()>FRAME_MAX {return PrepareFrameKind::Normal;}
    let Ok(value)=serde_json::from_slice::<Value>(bytes) else {return PrepareFrameKind::Normal;};
    match value.get("method").and_then(Value::as_str) {
        Some("codedb/semantic/prepare"|"codedb/semantic/prepare-chunk"|"codedb/semantic/prepare-commit")=>PrepareFrameKind::Semantic,
        _=>PrepareFrameKind::Normal,
    }
}
/// Offline single-slot router for the semantic preparation frames. It is
/// deliberately independent of Driver: the caller supplies completed frame
/// bodies, and later installs the returned plan into the original Engine.
pub(crate) struct PrepareIngress {
    expected_manifest_sha256:[u8;32],limits:PrepareLimits,cutoff:Cutoff,
    state:PrepareIngressState,operation:Option<OwnedSemanticPreparation>,plan:Option<PreparationPlan>,
}
fn chunk_error(error:Error)->ChunkError {match error {
    Error::Capacity=>ChunkError::Capacity,Error::Schema=>ChunkError::Schema,
    Error::Binding=>ChunkError::Binding,_=>ChunkError::Protocol,
}}
impl PrepareIngress {
    pub(crate) fn new(expected_manifest_sha256:[u8;32],limits:PrepareLimits,cutoff:Cutoff)->Self {
        Self {expected_manifest_sha256,limits,cutoff,state:PrepareIngressState::AwaitRequest,operation:None,plan:None}
    }
    pub(crate) fn state(&self)->PrepareIngressState {self.state}
    pub(crate) fn cutoff(&self)->Cutoff {self.cutoff}
    pub(crate) fn accept_frame(&mut self,bytes:&[u8])->Result<(),ChunkError> {
        if matches!(self.state,PrepareIngressState::Failed|PrepareIngressState::Taken) {return Err(ChunkError::Closed);}
        let result=(||->Result<(),ChunkError>{match self.state {
            PrepareIngressState::AwaitRequest=>{
                let operation=OwnedSemanticPreparation::from_request_bytes(bytes,self.expected_manifest_sha256,self.limits,self.cutoff)?;
                self.operation=Some(operation);self.state=PrepareIngressState::AwaitChunks;Ok(())
            }
            PrepareIngressState::AwaitChunks=>{
                let method=parse(bytes).map_err(chunk_error)?.get("method").and_then(Value::as_str).ok_or(ChunkError::Schema)?.to_owned();
                let operation=self.operation.as_mut().ok_or(ChunkError::Closed)?;
                if method=="codedb/semantic/prepare-chunk" {operation.accept_chunk(bytes)}
                else if method=="codedb/semantic/prepare-commit" {
                    let mut operation=self.operation.take().ok_or(ChunkError::Closed)?;
                    match operation.commit(bytes) {Ok(plan)=>{self.plan=Some(plan);self.state=PrepareIngressState::Ready;Ok(())},Err(error)=>Err(error)}
                } else {Err(ChunkError::Protocol)}
            }
            PrepareIngressState::Ready=>Err(ChunkError::Busy),
            PrepareIngressState::Taken|PrepareIngressState::Failed=>Err(ChunkError::Closed),
        }})();
        if result.is_err() && !matches!(self.state,PrepareIngressState::Ready) {self.operation=None;self.plan=None;self.state=PrepareIngressState::Failed;}
        result
    }
    pub(crate) fn take_plan(&mut self)->Option<PreparationPlan> {
        if self.state!=PrepareIngressState::Ready {return None;}
        self.state=PrepareIngressState::Taken;self.plan.take()
    }
}
pub(crate) struct Engine<P: Port, C: Clock> {
    context: Context, limits: Limits, port: P, clock: C, phase: Phase,
    first_fault: Option<Error>, previous_tick: Option<u64>, business_id: Option<String>,
    held_reply: Option<P::Reply>, output: Option<Output>, retirement: Option<Retirement>,
    completed_receipt: Option<Vec<u8>>, business_deadline:Option<Deadline>,
    semantic_resources:Option<ReadySemanticResources>, preparation_cutoff:Option<Cutoff>,
    preparation:Option<PreparationPlan>,
    preparation_request:Option<PrepareRequest>,
    semantic_invalidation:Option<Value>,semantic_invalidated:bool,invalidation_pending:bool,business_semantic:bool,
    deterministic_profile:bool,
}
fn exact(v: &Value, keys: &[&str]) -> bool {
    v.as_object().is_some_and(|o| o.len() == keys.len() && keys.iter().all(|k| o.contains_key(*k)))
}
fn string<'a>(v: &'a Value, key: &str) -> Result<&'a str, Error> { v.get(key).and_then(Value::as_str).ok_or(Error::Schema) }
fn hex(v: &str, n: usize) -> bool { v.len() == n && v.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) }
fn word(v: &str, max: usize) -> bool { !v.is_empty() && v.len() <= max && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"._:/-".contains(&b)) }
fn positive(v: &Value, key: &str, max: u64) -> bool { v.get(key).and_then(Value::as_u64).is_some_and(|n| n > 0 && n <= max) }
fn decimal(v: &str) -> Result<u64, Error> {
    if v.is_empty() || v.len() > 19 || v.starts_with('0') || !v.bytes().all(|b| b.is_ascii_digit()) { return Err(Error::Schema); }
    v.parse::<u64>().ok().filter(|n| *n <= I64_MAX).ok_or(Error::Schema)
}
fn domain(v: &str) -> Result<[u8; 16], Error> {
    if !hex(v, 32) { return Err(Error::Binding); }
    let mut bytes = [0; 16];
    for (i, pair) in v.as_bytes().chunks_exact(2).enumerate() {
        bytes[i] = u8::from_str_radix(std::str::from_utf8(pair).map_err(|_| Error::Binding)?, 16).map_err(|_| Error::Binding)?;
    }
    Ok(bytes)
}
fn valid_json(v: &Value, depth: usize) -> bool {
    if depth > 64 { return false; }
    match v {
        Value::Number(n) => n.as_i64().is_some_and(|x| x.unsigned_abs() <= SAFE_MAX) || n.as_u64().is_some_and(|x| x <= SAFE_MAX),
        Value::Array(a) => a.iter().all(|v| valid_json(v, depth + 1)),
        Value::Object(o) => {
            let mut folded = std::collections::BTreeSet::new();
            o.iter().all(|(k, v)| k.is_ascii() && folded.insert(k.to_ascii_uppercase()) && valid_json(v, depth + 1))
        }
        _ => true,
    }
}
/// All protocol keys are ASCII. serde_json preserves UTF-8 string content and
/// JSON control escaping; key ordering is made explicit rather than feature-led.
pub(crate) fn canonical(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(o) => {
            let mut keys = o.keys().collect::<Vec<_>>(); keys.sort();
            format!("{{{}}}", keys.into_iter().map(|k| format!("{}:{}", serde_json::to_string(k).unwrap(), canonical(&o[k]))).collect::<Vec<_>>().join(","))
        }
        _ => serde_json::to_string(v).unwrap(),
    }
}
fn parse(bytes: &[u8]) -> Result<Value, Error> {
    if bytes.is_empty() || bytes.len() > FRAME_MAX || bytes.contains(&b'\n') || bytes.contains(&b'\r') { return Err(Error::Capacity); }
    let text = std::str::from_utf8(bytes).map_err(|_| Error::Schema)?;
    let v: Value = serde_json::from_str(text).map_err(|_| Error::Schema)?;
    // This comparison rejects duplicate keys, whitespace, alternate escapes,
    // exponent/decimal integers, and noncanonical order before any dispatch.
    if !v.is_object() || !valid_json(&v, 1) || canonical(&v) != text { return Err(Error::Schema); }
    Ok(v)
}
impl Context {
    pub(crate) fn validate(&self) -> Result<(), Error> {
        if !self.project_identity.starts_with("sha256:") || self.project_identity.len() != 71 || !hex(&self.project_identity[7..], 64)
            || !hex(&self.host_source_id, 32) || !hex(&self.domain_id, 32) || self.frequency == 0 || self.frequency > I64_MAX { return Err(Error::Binding); }
        let b = &self.binding;
        if !exact(b, &["control_contract_id", "control_contract_version", "control_contract_sha256", "runtime_contract_sha256", "instance_id", "generation_id", "activation_epoch", "lifecycle_id", "owner_epoch"])
            || !word(string(b,"control_contract_id")?,64) || !positive(b,"control_contract_version",2147483647)
            || !hex(string(b,"control_contract_sha256")?,64) || !hex(string(b,"runtime_contract_sha256")?,64)
            || !hex(string(b,"instance_id")?,32) || !hex(string(b,"activation_epoch")?,32) || !hex(string(b,"owner_epoch")?,32)
            || !word(string(b,"lifecycle_id")?,128) { return Err(Error::Binding); }
        let generation = string(b,"generation_id")?.strip_prefix("poc.").ok_or(Error::Binding)?;
        decimal(generation).map_err(|_| Error::Binding)?;
        let p = &self.provider_identity;
        if !exact(p,&["provider_id","version","commit","executable_sha256"])
            || string(p,"provider_id")? != "rice/codedb-controlled"
            || string(p,"version")? != "0.5.0-controlled-v1"
            || !hex(string(p,"commit")?,40) || !hex(string(p,"executable_sha256")?,64) { return Err(Error::Binding); }
        let root = self.project_root.replace('\\',"/");
        if root.len() < 4 || root.len() > 2048 || !root.as_bytes()[0].is_ascii_alphabetic() || &root.as_bytes()[1..3] != b":/"
            || root[3..].split('/').any(|s| s.is_empty() || s == "." || s == ".." || s.ends_with(['.',' ']) || s.chars().any(|c| c < ' ' || ":*?\"<>|".contains(c)))
            || !valid_json(b,1) || !valid_json(p,1) { return Err(Error::Binding); }
        if canonical(&json!({"binding":b,"provider_identity":p})).len() > 4096 { return Err(Error::Capacity); }
        Ok(())
    }
}
impl<P: Port,C: Clock> Engine<P,C> {
    pub(crate) fn new(context: Context, limits: Limits, port: P, clock: C) -> Result<Self, Error> {
        context.validate()?;
        if limits.query_bytes == 0 || limits.query_bytes > FRAME_MAX || limits.max_results == 0 || limits.max_results > 50
            || limits.response_bytes == 0 || limits.response_bytes > FRAME_MAX { return Err(Error::Capacity); }
        Ok(Self { context,limits,port,clock,phase:Phase::Created,first_fault:None,previous_tick:None, business_id:None,held_reply:None,output:None,retirement:None,completed_receipt:None,business_deadline:None,semantic_resources:None,preparation_cutoff:None,preparation:None,preparation_request:None,semantic_invalidation:None,semantic_invalidated:false,invalidation_pending:false,business_semantic:false,deterministic_profile:false })
    }
    /// Mainline five-tool profile. It has no semantic preparation slot and its
    /// search/context routes are always text/symbol indexed routes.
    pub(crate) fn new_deterministic(context:Context,limits:Limits,port:P,clock:C)->Result<Self,Error> {
        let mut engine=Self::new(context,limits,port,clock)?;
        engine.deterministic_profile=true;
        Ok(engine)
    }
    /// Explicit opt-in only: current model-sentinel entry keeps calling new().
    /// This owns actual ready resources, not a wire flag. Model manifest and
    /// runtime profile qualification remain the caller owner's separate duty.
    /// Business execution must still validate CURRENT Manager snapshot caches.
    pub(crate) fn new_with_semantic_resources(context:Context,limits:Limits,port:P,clock:C,
        resources:ReadySemanticResources)->Result<Self,Error> {
        if !resources.matches(resources.index()) {return Err(Error::Binding);}
        let root=resources.index().root.to_string_lossy().replace('\\',"/");
        let root=root.strip_prefix("//?/").unwrap_or(&root);
        if !root.eq_ignore_ascii_case(&context.project_root.replace('\\',"/")) {return Err(Error::Binding);}
        let mut engine=Self::new(context,limits,port,clock)?;
        engine.semantic_resources=Some(resources);Ok(engine)
    }
    /// Explicit trusted startup plan. The plan is consumed exactly once after
    /// initialization and before tools/list; the default constructor remains
    /// the unchanged three-tool profile.
    pub(crate) fn new_with_preparation_plan(context:Context,limits:Limits,port:P,clock:C,
        plan:PreparationPlan)->Result<Self,Error> {
        let mut engine=Self::new(context,limits,port,clock)?;
        engine.preparation=Some(plan);Ok(engine)
    }
    /// Install one trusted startup plan before tools/list. This is the future
    /// parser/router seam; it does not read wire bytes, create a reader or
    /// start preparation. A plan cannot be replaced, injected after the
    /// bootstrap phase, or combined with an already-owned resource profile.
    pub(crate) fn install_preparation_plan(&mut self,plan:PreparationPlan)->Result<(),Error> {
        if self.deterministic_profile || self.semantic_resources.is_some() {return Err(Error::Binding);}
        if self.preparation.is_some() {return Err(Error::Busy);}
        if !matches!(self.phase,Phase::Created|Phase::AwaitNotification|Phase::AwaitTools) {return Err(Error::Closed);}
        self.preparation=Some(plan);Ok(())
    }
    /// Install the one plan exposed by the owned ingress without consuming it
    /// when this Engine cannot accept a startup plan. The Engine checks its
    /// own phase and existing owners first; only a Ready ingress is consumed.
    pub(crate) fn install_preparation_from_ingress(&mut self,ingress:&mut PrepareIngress)->Result<(),Error> {
        if self.deterministic_profile || self.semantic_resources.is_some() {return Err(Error::Binding);}
        if self.preparation.is_some() {return Err(Error::Busy);}
        if !matches!(self.phase,Phase::Created|Phase::AwaitNotification|Phase::AwaitTools) {return Err(Error::Closed);}
        match ingress.state() {
            PrepareIngressState::Ready=>{
                let plan=ingress.take_plan().ok_or(Error::Closed)?;
                self.preparation=Some(plan);Ok(())
            }
            PrepareIngressState::AwaitRequest|PrepareIngressState::AwaitChunks=>Err(Error::Busy),
            PrepareIngressState::Failed|PrepareIngressState::Taken=>Err(Error::Closed),
        }
    }
    pub(crate) fn phase(&self) -> Phase { self.phase }
    pub(crate) fn failure(&self) -> Option<Error> { self.first_fault }
    pub(crate) fn has_output(&self) -> bool { self.output.is_some() }
    pub(crate) fn check_preparation_cutoff(&mut self)->Result<(),Error> {
        if self.preparation_cutoff.is_some() {self.timely().map(|_|())}else{Ok(())}
    }
    pub(crate) fn arm_preparation_cutoff(&mut self,cutoff:Cutoff)->Result<(),Error> {
        if cutoff.frequency<=0 || cutoff.frequency as u64!=self.context.frequency
            || cutoff.domain!=domain(&self.context.domain_id)? || cutoff.ticks<=1 {return Err(Error::Binding);}
        if self.preparation_cutoff.is_some_and(|old|old!=cutoff) {return Err(Error::Binding);}
        self.preparation_cutoff=Some(cutoff);self.timely().map(|_|())
    }
    fn fail(&mut self,error:Error) -> Error { self.first_fault.get_or_insert(error); self.phase=Phase::Failed; self.port.stop(); self.first_fault.unwrap() }
    fn reading(&mut self) -> Result<u64, Error> {
        let r=self.clock.read().map_err(|_| Error::Clock)?;
        if r.frequency != self.context.frequency || r.ticks > I64_MAX || self.previous_tick.is_some_and(|v|r.ticks<v) { return Err(Error::Clock); }
        self.previous_tick=Some(r.ticks); Ok(r.ticks)
    }
    fn timely(&mut self) -> Result<u64,Error> {
        let now=self.reading()?;
        if self.retirement.as_ref().is_some_and(|r|now>=r.deadline.ticks-1) { return Err(Error::Expired); }
        if self.preparation_cutoff.as_ref().is_some_and(|cutoff| cutoff.ticks <= 1 || now >= (cutoff.ticks - 1) as u64) { return Err(Error::Expired); }
        Ok(now)
    }
    fn emit(&mut self,id:&str,result:Value,kind:WriteKind) -> Result<(),Error> {
        if self.output.is_some() { return Err(Error::Busy); }
        let mut bytes=canonical(&json!({"jsonrpc":"2.0","id":id,"result":result})).into_bytes();
        let maximum=if matches!(kind,WriteKind::Retirement) {FRAME_MAX}else{self.limits.response_bytes};
        if bytes.len()>maximum { return Err(Error::Capacity); } bytes.push(b'\n');
        self.output=Some(Output {bytes,kind}); Ok(())
    }
    /// One complete frame body without LF. A bounded runtime reader owns framing.
    pub(crate) fn receive(&mut self,bytes:&[u8]) -> Result<(),Error> {
        if matches!(self.phase,Phase::Failed|Phase::Closed) { return Err(Error::Closed); }
        let result=parse(bytes).and_then(|v|self.dispatch(v));
        match result { Ok(())=>Ok(()),Err(Error::Busy)=>Err(Error::Busy),Err(e)=>Err(self.fail(e)) }
    }
    fn dispatch(&mut self,v:Value) -> Result<(),Error> {
        let method=string(&v,"method")?;
        if v.get("jsonrpc")!=Some(&json!("2.0")) {return Err(Error::Schema);}
        if method=="codedb/lifecycle/retire" && matches!(self.phase,Phase::Ready|Phase::Retiring|Phase::Quiesced) {return self.begin_retirement(v);}
        match self.phase {
            Phase::Created=>{
                if !exact(&v,&["jsonrpc","id","method","params"]) || string(&v,"id")? != "bootstrap.initialize" || method!="initialize" {return Err(Error::Protocol);}
                let p=&v["params"];
                if !exact(p,&["protocolVersion","capabilities","clientInfo"]) || string(p,"protocolVersion")?!="2024-11-05"
                    || !exact(&p["capabilities"],&[]) || p["clientInfo"]!=json!({"name":"codedb-session-stdio-profile","version":"1.0.0"}) {return Err(Error::Schema);}
                self.port.start()?;self.phase=Phase::Initializing;self.poll()
            }
            Phase::AwaitNotification=>{
                if self.output.is_some(){return Err(Error::Busy);}
                if !exact(&v,&["jsonrpc","method","params"]) || method!="notifications/initialized" || !exact(&v["params"],&[]) {return Err(Error::Protocol);}
                self.phase=Phase::AwaitTools;Ok(())
            }
            Phase::AwaitTools=>{
                if !exact(&v,&["jsonrpc","id","method","params"]) || method!="tools/list" || string(&v,"id")?!="bootstrap.tools-list" || !exact(&v["params"],&[]) {return Err(Error::Protocol);}
                if let Some(plan)=self.preparation.take() {
                    let cutoff=plan.cutoff;
                    if let Some(request)=plan.request.as_ref() {
                        let p=&request.params;
                        if p["project_identity"]!=self.context.project_identity || p["binding"]!=self.context.binding
                            || p["provider_identity"]!=self.context.provider_identity || p["host_source_id"]!=self.context.host_source_id
                            || cutoff.frequency as u64!=self.context.frequency || cutoff.domain!=domain(&self.context.domain_id)? {return Err(Error::Binding);}
                    }
                    self.preparation_request=plan.request;
                    self.preparation_cutoff=Some(cutoff);
                    self.timely()?;
                    self.port.prepare_semantic(plan.input,cutoff)?;
                    self.phase=Phase::AwaitPreparation;
                    return Ok(());
                }
                self.emit_tools_list()
            }
            Phase::AwaitPreparation=>Err(Error::Busy),
            Phase::Ready=>{
                if !exact(&v,&["jsonrpc","id","method","params"]) || method!="tools/call" || !hex(string(&v,"id")?,32) {return Err(Error::Protocol);}
                if self.business_id.is_some() || self.output.is_some(){return Err(Error::Busy);}
                let p=&v["params"];
                let name=p.get("name").and_then(Value::as_str);
                let semantic=matches!(name,Some("codedb_search"|"codedb_context")) && !self.deterministic_profile;
                if semantic&&!self.deterministic_profile&&self.semantic_resources.is_none() {return Err(Error::Schema);}
                if matches!(name,Some("codedb_read"|"codedb_text_search"|"codedb_search"|"codedb_context")) {
                    if !exact(p,&["arguments","name","deadline_proof"]) {return Err(Error::Schema);}
                    let query=if self.deterministic_profile {
                        IndexedQuery::parse_deterministic(string(p,"name")?,&p["arguments"],&self.context.project_root,self.limits.query_bytes,self.limits.max_results).map_err(|_|Error::Schema)?
                    } else {
                        IndexedQuery::parse(string(p,"name")?,&p["arguments"],&self.context.project_root,self.limits.query_bytes,self.limits.max_results).map_err(|_|Error::Schema)?
                    };
                    let query=if semantic && !self.deterministic_profile {
                        query.bind_semantic(self.semantic_resources.as_ref().ok_or(Error::Binding)?).map_err(|_|Error::Binding)?
                    }else{query};
                    let deadline=self.query_deadline(&p["deadline_proof"])?;
                    let id=string(&v,"id")?;
                    if self.reading()?>=deadline.ticks-1 {return self.emit(id,json!({"content":[{"type":"text","text":QueryFailure::Expired.text()}],"isError":true}),WriteKind::Business);}
                    let cutoff=Cutoff {ticks:deadline.ticks as i64,frequency:deadline.frequency as i64,domain:deadline.domain};
                    return match self.port.indexed_query(query,cutoff) {
                        Ok(())=>{self.business_id=Some(id.to_owned());self.business_deadline=Some(deadline);self.business_semantic=semantic;Ok(())},
                        Err(Error::Busy)=>self.emit(id,json!({"content":[{"type":"text","text":"controlled query busy"}],"isError":true}),WriteKind::Business),
                        Err(error)=>Err(error),
                    };
                }
                if !exact(p,&["arguments","name"]) || string(p,"name")?!="codedb_find" {return Err(Error::Schema);}
                let a=&p["arguments"];
                if !exact(a,&["max_results","project","query"]) {return Err(Error::Schema);}
                let q=string(a,"query")?;let count=a["max_results"].as_u64().ok_or(Error::Schema)?;
                if string(a,"project")?!=self.context.project_root {return Err(Error::Binding);}
                if q.is_empty() || q.len()>self.limits.query_bytes || count==0 || count>u64::from(self.limits.max_results){return Err(Error::Capacity);}
                let id=string(&v,"id")?;
                match self.port.find(q,count as u8) {
                    Ok(())=>{self.business_id=Some(id.to_owned());Ok(())},
                    // Original background work retains its sole lane. Reject
                    // this request without queuing or terminating the session.
                    Err(Error::Busy)=>self.emit(id,json!({"content":[{"type":"text","text":"controlled query busy"}],"isError":true}),WriteKind::Business),
                    Err(error)=>Err(error),
                }
            }
            Phase::Initializing|Phase::Retiring|Phase::Quiesced=>Err(Error::Busy),
            _=>Err(Error::Closed),
        }
    }
    fn emit_tools_list(&mut self)->Result<(),Error> {
        let mut tools=json!([
            {"name":"codedb_find","description":"Bounded read-only source lookup","inputSchema":{"properties":{"max_results":{"type":"integer"},"project":{"type":"string"},"query":{"type":"string"}},"required":["query"],"type":"object"}},
            {"name":"codedb_read","description":"Deadline-bound indexed file window","inputSchema":{"type":"object","additionalProperties":false,"properties":{"project":{"type":"string"},"path":{"type":"string"},"start_line":{"type":"integer"},"end_line":{"type":"integer"},"language":{"type":"null"}},"required":["project","path","start_line","end_line","language"]}},
            {"name":"codedb_text_search","description":"Deadline-bound indexed text lookup","inputSchema":{"type":"object","additionalProperties":false,"properties":{"project":{"type":"string"},"query":{"type":"string"},"path_glob":{"type":"null"},"limit":{"type":"integer"},"language":{"type":"null"},"regex":{"const":false}},"required":["project","query","path_glob","limit","language","regex"]}}
        ]);
        if self.deterministic_profile {
            for (name,description) in [("codedb_search","Deadline-bound deterministic code search"),("codedb_context","Deadline-bound deterministic code context")] {
                tools.as_array_mut().unwrap().push(json!({"name":name,"description":description,"inputSchema":{"type":"object","additionalProperties":false,"properties":{"project":{"type":"string"},"query":{"type":"string"},"path_glob":{"type":"null"},"limit":{"type":"integer"},"language":{"type":"null"},"regex":{"const":false}},"required":["project","query","path_glob","limit","language","regex"]}}));
            }
        } else if self.semantic_resources.is_some() {
            for (name,description) in [("codedb_search","Deadline-bound prepared hybrid lookup"),("codedb_context","Deadline-bound prepared context candidates")] {
                tools.as_array_mut().unwrap().push(json!({"name":name,"description":description,"inputSchema":{"type":"object","additionalProperties":false,"properties":{"project":{"type":"string"},"query":{"type":"string"},"path_glob":{"type":"null"},"limit":{"type":"integer"},"language":{"type":"null"},"regex":{"const":false}},"required":["project","query","path_glob","limit","language","regex"]}}));
            }
        }
        self.emit("bootstrap.tools-list",json!({"tools":tools}),WriteKind::Tools)
    }
    fn query_deadline(&self,proof:&Value)->Result<Deadline,Error> {
        if !exact(proof,&["clock_contract","domain_id","frequency","deadline_ticks"])||canonical(proof).len()>PROOF_MAX {return Err(Error::Schema);}
        if string(proof,"clock_contract")?!="qpc-ticks-v1"||string(proof,"domain_id")?!=self.context.domain_id {return Err(Error::Binding);}
        let frequency=decimal(string(proof,"frequency")?)?;let ticks=decimal(string(proof,"deadline_ticks")?)?;
        if frequency!=self.context.frequency||ticks<2 {return Err(Error::Binding);}
        Ok(Deadline {ticks,frequency,domain:domain(&self.context.domain_id)?})
    }
    fn begin_retirement(&mut self,v:Value)->Result<(),Error>{
        if !exact(&v,&["jsonrpc","id","method","params"]) {return Err(Error::Schema);}
        let p=&v["params"];
        if !exact(p,&["lifecycle_contract","project_identity","binding","provider_identity","host_source_id","retirement_id","challenge_nonce","deadline_proof"]) {return Err(Error::Schema);}
        let rid=string(p,"retirement_id")?;
        if !hex(rid,32)||!hex(string(p,"challenge_nonce")?,64)||string(&v,"id")?!=format!("lifecycle.retire.{rid}")
            || string(p,"lifecycle_contract")?!="codedb-service-lifecycle-v1" || string(p,"project_identity")?!=self.context.project_identity
            || p["binding"]!=self.context.binding || p["provider_identity"]!=self.context.provider_identity || string(p,"host_source_id")?!=self.context.host_source_id {return Err(Error::Binding);}
        if let Some(held)=&self.retirement {
            if held.request!=v {return Err(Error::Binding);}
            // Same owner/request, no second retire, deadline or wire response.
            return Ok(());
        }
        let proof=&p["deadline_proof"];
        if !exact(proof,&["clock_contract","domain_id","frequency","deadline_ticks"]) || canonical(proof).len()>PROOF_MAX {return Err(Error::Schema);}
        if string(proof,"clock_contract")?!="qpc-ticks-v1" || string(proof,"domain_id")?!=self.context.domain_id {return Err(Error::Binding);}
        let frequency=decimal(string(proof,"frequency")?)?;let ticks=decimal(string(proof,"deadline_ticks")?)?;
        if frequency!=self.context.frequency || ticks<2 {return Err(Error::Binding);}
        let deadline=Deadline {ticks,frequency,domain:domain(&self.context.domain_id)?};
        let now=self.reading()?;if now>=ticks-1 {return Err(Error::Expired);}
        self.retirement=Some(Retirement {id:string(&v,"id")?.to_owned(),request:v,deadline:deadline.clone()});
        self.phase=Phase::Retiring;self.port.retire(&deadline)?;Ok(())
    }
    pub(crate) fn poll(&mut self)->Result<(),Error>{
        if matches!(self.phase,Phase::Failed|Phase::Closed){return Err(Error::Closed);}
        let result=self.poll_inner();match result {Ok(())=>Ok(()),Err(e)=>Err(self.fail(e))}
    }
    fn poll_inner(&mut self)->Result<(),Error>{
        if self.phase==Phase::Quiesced{return Ok(());}
        self.timely()?;
        let facts=self.port.poll();
        if facts.semantic_invalidated {self.invalidate_semantic()?;}
        if facts.failed{return Err(Error::Port);}
        if self.invalidation_pending && self.output.is_none() {
            self.emit_invalidation()?;
            return Ok(());
        }
        if self.phase==Phase::Initializing && facts.initialized && self.output.is_none(){
            return self.emit("bootstrap.initialize",json!({"capabilities":{"tools":{}},"protocolVersion":"2024-11-05","serverInfo":{"name":"codedb-mcp","version":"0.5.0"}}),WriteKind::Initialize);
        }
        if self.phase==Phase::AwaitPreparation && self.output.is_none() && self.held_reply.is_none() {
            if let Some(reply)=self.port.take_response() {
                let prepared=match reply.view() {
                    ReplyView::SemanticPrepared(Ok(resources))=>Some(resources.clone()),
                    ReplyView::SemanticPrepared(Err(_))=>None,
                    _=>return Err(Error::Protocol),
                };
                if let Some(resources)=prepared {
                    self.semantic_resources=Some(resources.ready.clone());
                    self.held_reply=Some(reply);
                    let result=if let Some(request)=self.preparation_request.clone() {
                        self.emit_preparation(&request,&resources)
                    }else{self.emit_tools_list()};
                    if let Err(error)=result {
                        self.semantic_resources.take().map(|resources|resources.rollback_prepared());
                        self.held_reply.take();
                        return Err(error);
                    }
                    return Ok(());
                }
                return Err(Error::Port);
            }
        }
        if self.business_id.is_some() && self.output.is_none() && self.held_reply.is_none(){
            if let Some(reply)=self.port.take_response(){
                let id=self.business_id.as_ref().unwrap().clone();
                let result=match reply.view(){
                    ReplyView::Find(text)=>json!({"content":[{"type":"text","text":text}],"isError":false}),
                    ReplyView::IndexedQuery(Ok(text))=>json!({"content":[{"type":"text","text":text}],"isError":false}),
                    ReplyView::IndexedQuery(Err(error))=>json!({"content":[{"type":"text","text":error.text()}],"isError":true}),
                    ReplyView::SemanticPrepared(_)=>return Err(Error::Protocol),
                    ReplyView::Failed=>json!({"content":[{"type":"text","text":"controlled query failed"}],"isError":true})};
                // Retain the original Response even when output construction fails.
                self.held_reply=Some(reply);self.emit(&id,result,WriteKind::Business)?;
            }
        }
        if self.phase==Phase::Retiring && facts.settled && facts.admission_closed && facts.business_settled
            && facts.background_settled && facts.writers_settled
            && self.business_id.is_none() && self.held_reply.is_none() && self.output.is_none(){
            let completed=self.timely()?;let request=self.retirement.as_ref().unwrap();
            let mut result=request.request["params"].clone();let map=result.as_object_mut().unwrap();
            map.insert("terminal".into(),json!("Quiesced"));
            map.insert("conditions".into(),json!({"admission_closed":true,"background_settled":true,"business_settled":true,"writers_settled":true}));
            map.insert("service_quiesced".into(),json!(true));map.insert("journal_refs".into(),json!([]));map.insert("completed_ticks".into(),json!(completed.to_string()));
            let id=request.id.clone();self.emit(&id,result,WriteKind::Retirement)?;
        }
        Ok(())
    }
    fn emit_preparation(&mut self,request:&PrepareRequest,resources:&PreparedSemanticResources)->Result<(),Error> {
        let p=&request.params;
        let sha=resources.model_manifest_sha256.iter().map(|b|format!("{b:02x}")).collect::<String>();
        if p["model_manifest_sha256"]!=sha || p["model_input_bytes"]!=resources.input_bytes
            || resources.dims==0 || resources.vector_count.checked_mul(resources.dims).and_then(|n|n.checked_mul(4))!=Some(resources.vector_bytes) {return Err(Error::Binding);}
        let completed=self.timely()?;
        let mut result=json!({"kind":"semantic_prepared","outcome":"Completed","completed_ticks":completed.to_string(),
            "evidence_ref":format!("semantic-prepared:{}:{}",p["preparation_id"].as_str().ok_or(Error::Schema)?,resources.index_revision),
            "resource_generation":resources.generation,"index_revision":resources.index_revision,
            "vector_bytes":resources.vector_bytes,"vector_count":resources.vector_count,"dimensions":resources.dims});
        for key in ["project_identity","binding","provider_identity","host_source_id","profile","preparation_id","challenge_nonce","deadline_proof","model_manifest_sha256","model_input_bytes"] {
            result.as_object_mut().unwrap().insert(key.into(),p[key].clone());
        }
        let mut invalidation=json!({"resource_generation":resources.generation,"index_revision":resources.index_revision,
            "reason":"RESOURCE_IDENTITY_CHANGED","evidence_ref":format!("semantic-invalidated:{}:{}",p["preparation_id"].as_str().ok_or(Error::Schema)?,resources.index_revision)});
        for key in ["project_identity","binding","provider_identity","host_source_id","profile"] {
            invalidation.as_object_mut().unwrap().insert(key.into(),p[key].clone());
        }
        self.semantic_invalidation=Some(invalidation);
        self.emit(&request.id,result,WriteKind::Preparation)
    }
    fn invalidate_semantic(&mut self)->Result<(),Error> {
        if self.semantic_invalidated {return Ok(());}
        self.semantic_invalidated=true;
        self.semantic_resources.take();
        self.invalidation_pending=self.semantic_invalidation.is_some();
        if self.preparation_cutoff.is_some() {return Err(Error::Binding);}
        // A partially written JSON response cannot be replaced or retracted.
        // Fault/continuity loss withdraws peer qualification; retain its original
        // Response lease and output until owned transport cleanup settles them.
        if self.business_semantic && self.business_id.is_some() {return Err(Error::Binding);}
        Ok(())
    }
    fn emit_invalidation(&mut self)->Result<(),Error> {
        if self.output.is_some() {return Err(Error::Busy);}
        let params=self.semantic_invalidation.as_ref().ok_or(Error::Protocol)?;
        let mut bytes=canonical(&json!({"jsonrpc":"2.0","method":"codedb/semantic/resources-invalidated","params":params})).into_bytes();
        if bytes.len()>FRAME_MAX || bytes.len()>self.limits.response_bytes {return Err(Error::Capacity);}
        bytes.push(b'\n');self.output=Some(Output {bytes,kind:WriteKind::ResourceInvalidation});
        Ok(())
    }
    /// Borrowed sole output; the runtime must synchronously submit these bytes
    /// and call write_completed only after its actual write completion. Recheck
    /// before every submission, so a retained retirement cannot turn into late
    /// success. Writer/transport/process close remain separate evidence.
    pub(crate) fn output(&mut self)->Result<Option<&[u8]>,Error>{
        if matches!(self.phase,Phase::Failed|Phase::Closed){return Err(Error::Closed);}
        if self.preparation_cutoff.is_some() || self.output.as_ref().is_some_and(|o|matches!(o.kind,WriteKind::Retirement)) {
            if let Err(e)=self.timely(){return Err(self.fail(e));}
        }
        // The actual worker already checked before/after execution. Recheck
        // success submission against the same proof while its response lease
        // is still held; expiry is a completed business rejection, not stop.
        if self.output.as_ref().is_some_and(|o|matches!(o.kind,WriteKind::Business)) {
            if let Some(deadline)=self.business_deadline.as_ref() {
                let cutoff=deadline.ticks;
                let now=match self.reading() {Ok(now)=>now,Err(error)=>return Err(self.fail(error))};
                if now>=cutoff-1 {
                    let id=self.business_id.as_ref().ok_or(Error::Protocol)?.clone();
                    self.output.take();self.business_deadline=None;
                    self.emit(&id,json!({"content":[{"type":"text","text":QueryFailure::Expired.text()}],"isError":true}),WriteKind::Business)?;
                }
            }
        }
        Ok(self.output.as_ref().map(|o|o.bytes.as_slice()))
    }
    pub(crate) fn write_completed(&mut self)->Result<(),Error>{
        if matches!(self.phase,Phase::Failed|Phase::Closed){return Err(Error::Closed);}
        let output=self.output.take().ok_or(Error::Protocol)?;
        match output.kind {
            WriteKind::Initialize=>{if let Err(e)=self.check_preparation_cutoff(){return Err(self.fail(e));}self.phase=Phase::AwaitNotification;},
            WriteKind::Preparation=>{if let Err(e)=self.timely(){return Err(self.fail(e));}if let Err(e)=self.emit_tools_list(){return Err(self.fail(e));}},
            WriteKind::Tools=>{if let Err(e)=self.check_preparation_cutoff(){return Err(self.fail(e));}drop(self.held_reply.take());self.preparation_cutoff=None;self.preparation_request=None;self.phase=Phase::Ready;},
            WriteKind::Business=>{drop(self.held_reply.take());self.business_id=None;self.business_deadline=None;self.business_semantic=false;},
            WriteKind::ResourceInvalidation=>{self.invalidation_pending=false;},
            WriteKind::Retirement=>{
                if let Err(e)=self.timely(){return Err(self.fail(e));}
                self.completed_receipt=Some(output.bytes);self.phase=Phase::Quiesced;
            }
        }Ok(())
    }
    pub(crate) fn write_failed(&mut self)->Error{self.fail(Error::Write)}
    /// EOF is a fault/stop request, never a quiescence receipt.
    pub(crate) fn input_eof(&mut self){self.port.stop();self.phase=Phase::Closed;}
    pub(crate) fn into_parts(self)->(P,C){(self.port,self.clock)}
}

/// One LF reader buffer. It rejects rather than spooling queued frames; the
/// runtime feeds one completed body to Engine before accepting another chunk.
pub(crate) struct Framer {partial:Vec<u8>,failed:bool}
impl Framer {
    pub(crate) fn new()->Self{Self{partial:Vec::new(),failed:false}}
    pub(crate) fn feed(&mut self,chunk:&[u8])->Result<Option<Vec<u8>>,Error>{
        if self.failed{return Err(Error::Closed);}
        let result=(||{
            if let Some(at)=chunk.iter().position(|b|*b==b'\n'){
                if at+1!=chunk.len()||self.partial.len()+at>FRAME_MAX{return Err(Error::Capacity);}
                self.partial.extend_from_slice(&chunk[..at]);let body=std::mem::take(&mut self.partial);
                if body.is_empty()||body.contains(&b'\r'){return Err(Error::Schema);}Ok(Some(body))
            }else{
                if self.partial.len()+chunk.len()>FRAME_MAX{return Err(Error::Capacity);}
                self.partial.extend_from_slice(chunk);Ok(None)
            }
        })();if result.is_err(){self.failed=true;}result
    }
    pub(crate) fn eof(&mut self)->Result<(),Error>{self.failed=true;if self.partial.is_empty(){Ok(())}else{Err(Error::Schema)}}
}

#[cfg(test)]
#[path="controlled_stdio_tests.rs"]mod tests;
