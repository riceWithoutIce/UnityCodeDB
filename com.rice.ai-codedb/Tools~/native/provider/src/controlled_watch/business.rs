// Rice-authored bounded service envelope and typed business port, MIT.
use super::apply::Planner;
use super::project::{ApplyPort,ManagerPort,SourceProbe};
use crate::indexer::IndexOptions;
use crate::controlled_query::{IndexedQuery,QueryFailure};
use crate::controlled_semantic_prepare::{PrepareInput,PreparedSemanticResources};
use std::sync::{Arc,atomic::{AtomicBool,AtomicUsize,Ordering}};

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ServiceError {
    InvalidLimits,InvalidInput,Capacity,NotInitialized,AlreadyInitialized,
    Initialization,Query,Closed,OutputTooLarge,Protocol,
    #[cfg(windows)] Config(crate::controlled_config::ConfigError),
    #[cfg(windows)] Log(crate::controlled_log::LogError),
}
#[derive(Clone,Copy,Debug)]
pub(crate) struct ServiceLimits {query:usize,reply:usize,total:usize}
impl ServiceLimits {
    pub(crate) fn new(query:usize,reply:usize,total:usize)->Result<Self,ServiceError> {
        if query==0||reply==0||query.checked_add(reply).is_none_or(|sum|sum>total) {
            return Err(ServiceError::InvalidLimits);
        }
        Ok(Self {query,reply,total})
    }
    pub(super) fn query(&self)->usize {self.query}
    pub(super) fn reply(&self)->usize {self.reply}
}
pub(crate) trait ActivityPort:SourceProbe+ApplyPort {
    /// Worker-only current-cache check. Control must never borrow this owner.
    fn semantic_resources_current(&mut self,expected:&crate::indexer::ReadySemanticResources)->Result<bool,QueryFailure>;
    fn prepare_semantic(&mut self,input:PrepareInput,check:&mut dyn FnMut()->Result<(),QueryFailure>)->Result<PreparedSemanticResources,QueryFailure>;
    fn initialize(&mut self,planner:&mut Planner)->Result<(),ServiceError>;
    fn find(&mut self,query:&str,max_results:u8)->Result<String,ServiceError>;
    fn indexed_query(&mut self,query:&IndexedQuery,check:&mut dyn FnMut()->Result<(),QueryFailure>)->Result<String,QueryFailure>;
}
/// Explicit opt-in capability, never a permissive default on ActivityPort.
#[cfg(windows)]
pub(crate) trait ReloadPort:ActivityPort {
    fn reload(&mut self,input:crate::controlled_config::ReloadInput<'_>)->Result<(),crate::controlled_config::ConfigError>;
}

pub(crate) trait ReloadBackend {
    fn reload_options_checked(&self,options:IndexOptions)->Result<(),()>;
}

impl ReloadBackend for crate::tools::ProjectManager {
    fn reload_options_checked(&self,options:IndexOptions)->Result<(),()> {
        self.reload_options(options).map(|_|()).map_err(|_|())
    }
}

pub(crate) fn apply_generation_safe_reload<B:ReloadBackend>(backend:&B,current:&mut IndexOptions,
    next:IndexOptions)->Result<(),crate::controlled_config::ConfigError> {
    if !current.watch_identity_eq(&next) {
        return Err(crate::controlled_config::ConfigError::GenerationChange);
    }
    backend.reload_options_checked(next.clone()).map_err(|_|crate::controlled_config::ConfigError::Reload)?;
    *current=next;Ok(())
}
impl ActivityPort for ManagerPort {
    fn semantic_resources_current(&mut self,expected:&crate::indexer::ReadySemanticResources)->Result<bool,QueryFailure> {
        Ok(self.manager.semantic_resources_current(expected))
    }
    fn prepare_semantic(&mut self,input:PrepareInput,check:&mut dyn FnMut()->Result<(),QueryFailure>)->Result<PreparedSemanticResources,QueryFailure> {
        crate::tools::prepare_controlled_semantic(&self.manager,input,check)
    }
    fn indexed_query(&mut self,query:&IndexedQuery,check:&mut dyn FnMut()->Result<(),QueryFailure>)->Result<String,QueryFailure> {
        crate::tools::dispatch_controlled_indexed(&self.manager,query,check)
    }
    fn initialize(&mut self,planner:&mut Planner)->Result<(),ServiceError> {
        self.seed_known(planner).map_err(|_|ServiceError::Initialization)
    }
    fn find(&mut self,query:&str,max_results:u8)->Result<String,ServiceError> {
        // No caller project/tool/JSON capability is accepted. Only this fixed
        // read-only name can reach the unchanged upstream dispatcher.
        let text=crate::tools::dispatch_controlled_find(&self.manager,query,max_results);
        if text.starts_with("error:") {Err(ServiceError::Query)}else{Ok(text)}
    }
}

#[cfg(windows)]
impl ReloadPort for ManagerPort {
    fn reload(&mut self,input:crate::controlled_config::ReloadInput<'_>)->Result<(),crate::controlled_config::ConfigError> {
        let config=crate::config::AppConfig::parse_bytes(input.bytes).map_err(|_|crate::controlled_config::ConfigError::Parse)?;
        let next=config.index_options();
        self.reload_options_checked(next)
    }
}
#[derive(Debug,PartialEq,Eq)]
pub(crate) enum ServiceReply {Initialized,Find(String),IndexedQuery(Result<String,QueryFailure>),SemanticPrepared(Result<PreparedSemanticResources,QueryFailure>),Reloaded {revision:u64},ReloadCancelled {revision:u64}}
#[derive(Clone,Copy,Debug)]
pub(crate) struct EnvelopeFacts {pub active:bool,pub reserved_bytes:usize}
pub(super) struct Envelope {active:AtomicBool,bytes:AtomicUsize}
impl Envelope {
    pub(super) fn new()->Arc<Self> {Arc::new(Self {active:AtomicBool::new(false),bytes:AtomicUsize::new(0)})}
    pub(super) fn facts(&self)->EnvelopeFacts {
        EnvelopeFacts {active:self.active.load(Ordering::Acquire),reserved_bytes:self.bytes.load(Ordering::Acquire)}
    }
    pub(super) fn reserve(self:&Arc<Self>,input:usize,limits:ServiceLimits)->Result<BudgetLease,ServiceError> {
        let bytes=input.checked_add(limits.reply).filter(|sum|*sum<=limits.total).ok_or(ServiceError::Capacity)?;
        self.active.compare_exchange(false,true,Ordering::AcqRel,Ordering::Acquire).map_err(|_|ServiceError::Capacity)?;
        self.bytes.store(bytes,Ordering::Release);Ok(BudgetLease {envelope:self.clone()})
    }
}
pub(super) struct BudgetLease {envelope:Arc<Envelope>}
impl Drop for BudgetLease {
    fn drop(&mut self) {self.envelope.bytes.store(0,Ordering::Release);self.envelope.active.store(false,Ordering::Release);}
}
/// Actual owned String dies BEFORE its slot/quota token. No Clone or consuming
/// text extraction: caller holds this lease while consuming the borrowed reply.
pub(crate) struct Response {result:Result<ServiceReply,ServiceError>,_lease:BudgetLease}
impl Response {
    pub(super) fn new(result:Result<ServiceReply,ServiceError>,lease:BudgetLease)->Self {Self {result,_lease:lease}}
    pub(crate) fn result(&self)->Result<&ServiceReply,ServiceError> {self.result.as_ref().map_err(|error|*error)}
}

#[cfg(test)]
mod semantic_envelope_tests {
    use super::*;
    #[test]
    fn cold_input_uses_same_total_meter_without_query_ceiling_or_second_slot() {
        let limits=ServiceLimits::new(8,64,1024).unwrap();
        let meter=Envelope::new();
        let original=meter.reserve(512,limits).unwrap();
        assert_eq!(meter.facts().reserved_bytes,576);
        assert!(meter.reserve(1,limits).is_err());
        drop(original);
        assert!(meter.reserve(961,limits).is_err());
        assert!(!meter.facts().active);
    }
    #[test]
    fn returned_failure_is_still_owned_until_original_response_dies() {
        let meter=Envelope::new();let limits=ServiceLimits::new(8,64,1024).unwrap();
        let lease=meter.reserve(512,limits).unwrap();
        let response=Response::new(Ok(ServiceReply::SemanticPrepared(Err(QueryFailure::Expired))),lease);
        assert!(matches!(response.result(),Ok(ServiceReply::SemanticPrepared(Err(QueryFailure::Expired)))));
        assert!(meter.facts().active);
        assert!(meter.reserve(0,limits).is_err());
        drop(response);assert!(!meter.facts().active);
        assert_eq!(meter.facts().reserved_bytes,0);
    }
    #[test]
    fn overflow_rejection_never_creates_an_active_preparation_lease() {
        let meter=Envelope::new();let limits=ServiceLimits::new(8,64,1024).unwrap();
        assert!(meter.reserve(usize::MAX,limits).is_err());
        assert!(!meter.facts().active);assert_eq!(meter.facts().reserved_bytes,0);
    }
}
