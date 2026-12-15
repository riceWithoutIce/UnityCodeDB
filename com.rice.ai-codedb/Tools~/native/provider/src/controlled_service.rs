// Rice-authored local resource composition, opt-in Windows profile only.
// These facts are not a protocol receipt, readiness or service_quiesced proof.
use crate::controlled_config::{ConfigError,ConfigFacts,ConfigLimits,ConfigOwner,ConfigSource};
use crate::controlled_log::{LogError,LogFacts,LogLimits,LogSink,Logger};
use crate::controlled_log_route::{LoggedPort,LogRoute};
use crate::controlled_watch::{Clock,Cutoff,GenerationOwner,OwnerFacts,OwnerFault,WatchFactory};
use crate::controlled_watch::apply::Planner;
use crate::controlled_watch::business::{ReloadPort,Response,ServiceLimits};
use crate::controlled_watch::project::ProjectPaths;
use crate::controlled_watch::reactor::{Dispatch,Reactor,ReactorError,ReactorFacts};

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ResourceError {Closed,Config(ConfigError),Log(LogError),Watch(OwnerFault),Reactor(ReactorError)}
#[derive(Clone,Copy,Debug)]
pub(crate) struct ResourceFacts {
    pub reactor:Option<ReactorFacts>,pub watch:OwnerFacts,pub config:ConfigFacts,pub log:LogFacts,
    pub first_fault:Option<ResourceError>,pub route_fault:Option<LogError>,
    pub stop_requested:bool,pub writer_fenced:bool,pub producers_exited:bool,
    pub unstarted_assets_held:bool,pub resources_settled:bool,
}
struct Unstarted<F:WatchFactory,C:Clock,P> {
    owner:GenerationOwner<F,C>,_planner:Planner,_paths:ProjectPaths,_port:LoggedPort<P>,
}
struct State<F:WatchFactory,C:Clock,P:ReloadPort+Send+'static,S:ConfigSource,K:LogSink> {
    reactor:Option<Reactor<F,C,LoggedPort<P>>>,unstarted:Option<Unstarted<F,C,P>>,
    config:ConfigOwner<S>,logger:Logger<K>,route:LogRoute,
    stop_requested:bool,writer_fenced:bool,first_fault:Option<ResourceError>,
}
#[must_use="Keep the original service resource owner through explicit completion"]
pub(crate) struct ServiceResources<F:WatchFactory,C:Clock,P:ReloadPort+Send+'static,S:ConfigSource,K:LogSink> {
    state:Option<Box<State<F,C,P,S,K>>>,
}
impl<F:WatchFactory,C:Clock,P:ReloadPort+Send+'static,S:ConfigSource,K:LogSink> ServiceResources<F,C,P,S,K> {
    /// Source and sink are transferred from trusted composition. Opening files,
    /// selecting generations or a Manager and choosing limits happen outside.
    pub(crate) fn new(owner:GenerationOwner<F,C>,planner:Planner,paths:ProjectPaths,port:P,
        source:S,config_limits:ConfigLimits,sink:K,log_limits:LogLimits,service_limits:ServiceLimits)->Self {
        Self::compose(owner,planner,paths,port,ConfigOwner::new(source,config_limits),
            Logger::new(sink,log_limits),service_limits)
    }
    fn compose(owner:GenerationOwner<F,C>,planner:Planner,paths:ProjectPaths,port:P,
        config:ConfigOwner<S>,logger:Logger<K>,service_limits:ServiceLimits)->Self {
        let route=LogRoute::new(logger.producer());let port=LoggedPort::new(port,route.clone());
        let (reactor,unstarted,first_fault)=match config.lane() {
            Ok(lane)=>(Some(Reactor::with_config_service(owner,planner,paths,port,service_limits,lane)),None,None),
            Err(error)=>{
                // A source can fail between spawn and binding. Keep all original
                // assets without starting a second/fallback business worker.
                config.retire();owner.stop();
                let cause=config.facts().first_fault.unwrap_or(error);
                (None,Some(Unstarted {owner,_planner:planner,_paths:paths,_port:port}),Some(ResourceError::Config(cause)))
            },
        };
        let mut state=Box::new(State {reactor,unstarted,config,logger,route,
            stop_requested:first_fault.is_some(),writer_fenced:false,first_fault});
        state.observe_faults();Self {state:Some(state)}
    }
    fn state(&self)->&State<F,C,P,S,K> {self.state.as_ref().expect("original resource owner retained")}
    fn state_mut(&mut self)->&mut State<F,C,P,S,K> {self.state.as_mut().expect("original resource owner retained")}
    fn admission(&mut self)->Result<&mut Reactor<F,C,LoggedPort<P>>,ResourceError> {
        let state=self.state_mut();state.observe_faults();
        if let Some(error)=state.first_fault {return Err(error);}
        if state.stop_requested {return Err(ResourceError::Closed);}
        state.reactor.as_mut().ok_or(ResourceError::Closed)
    }
    pub(crate) fn start_watch(&mut self,revision:u64)->Result<(),ResourceError> {
        let result=self.admission()?.start_watch(revision).map_err(ResourceError::Watch);
        if let Err(error)=result {let state=self.state_mut();state.first_fault.get_or_insert(error);state.close_inputs();}
        result
    }
    pub(crate) fn initialize(&mut self)->Result<Dispatch,ResourceError> {self.admission()?.initialize().map_err(ResourceError::Reactor)}
    pub(crate) fn find(&mut self,query:&str,max_results:u8)->Result<Dispatch,ResourceError> {self.admission()?.find(query,max_results).map_err(ResourceError::Reactor)}
    pub(crate) fn indexed_query(&mut self,query:crate::controlled_query::IndexedQuery,cutoff:Cutoff)->Result<Dispatch,ResourceError> {
        self.admission()?.indexed_query(query,cutoff).map_err(ResourceError::Reactor)
    }
    /// Trusted typed startup owner only; not an MCP tool or a lazy query path.
    pub(crate) fn prepare_semantic(&mut self,input:crate::controlled_semantic_prepare::PrepareInput,cutoff:Cutoff)->Result<Dispatch,ResourceError> {
        self.admission()?.prepare_semantic(input,cutoff).map_err(ResourceError::Reactor)
    }
    pub(crate) fn dispatch(&mut self)->Result<Dispatch,ResourceError> {self.admission()?.dispatch().map_err(ResourceError::Reactor)}
    pub(crate) fn reload_latest(&mut self)->Result<Dispatch,ResourceError> {self.admission()?.reload_latest().map_err(ResourceError::Reactor)}
    pub(crate) fn take_response(&mut self)->Option<Response> {self.state_mut().reactor.as_mut()?.take_response()}
    pub(crate) fn stop(&mut self) {self.state_mut().close_inputs();}
    pub(crate) fn retire(&mut self,cutoff:Cutoff)->Result<(),OwnerFault> {
        let state=self.state_mut();
        let result=if let Some(reactor)=state.reactor.as_mut() {reactor.retire(cutoff)}
            else if let Some(unstarted)=state.unstarted.as_mut() {unstarted.owner.retire(cutoff)}else{Err(OwnerFault::Closed)};
        state.close_inputs();result
    }
    pub(crate) fn poll(&mut self)->ResourceFacts {self.state_mut().poll()}
    pub(crate) fn facts(&self)->ResourceFacts {self.state().facts()}
}
impl<F:WatchFactory,C:Clock,P:ReloadPort+Send+'static,S:ConfigSource,K:LogSink> State<F,C,P,S,K> {
    fn close_inputs(&mut self) {
        self.stop_requested=true;self.config.retire();
        if let Some(reactor)=self.reactor.as_mut() {reactor.stop();}
        if let Some(unstarted)=self.unstarted.as_mut() {unstarted.owner.stop();}
    }
    fn watch(&self)->OwnerFacts {
        if let Some(reactor)=self.reactor.as_ref() {reactor.facts().owner}
        else {self.unstarted.as_ref().expect("either original reactor or unstarted assets").owner.facts()}
    }
    fn observe_faults(&mut self) {
        if self.first_fault.is_none() {
            // Deterministic observation order; underlying resources keep their
            // own first faults. No cross-thread timestamp order is fabricated.
            self.first_fault=self.route.fault().map(ResourceError::Log)
                .or_else(||self.logger.facts().first_fault.map(ResourceError::Log))
                .or_else(||self.config.facts().first_fault.map(ResourceError::Config))
                .or_else(||self.reactor.as_ref().and_then(|r|r.facts().first_fault).map(ResourceError::Reactor))
                .or_else(||self.watch().first_fault.map(ResourceError::Watch));
        }
        if self.first_fault.is_some()||self.watch().admission_closed||self.config.facts().admission_closed {self.close_inputs();}
    }
    fn producers_exited(&self)->bool {
        let business_exited=match self.reactor.as_ref().map(Reactor::facts) {
            Some(facts)=>!facts.worker_held && (facts.worker_joined||facts.first_fault==Some(ReactorError::Spawn)||facts.first_fault==Some(ReactorError::Closed)),
            None=>self.unstarted.is_some(),
        };
        let config=self.config.facts();
        let source_exited=!config.worker_held&&!config.sample_active &&
            ((config.os_terminated&&config.joined)||config.first_fault==Some(ConfigError::Spawn));
        // watcher_settled includes the original callback/IO/queue/resource
        // completion. A partial unknown native startup cannot pass this gate.
        self.stop_requested&&business_exited&&source_exited&&self.watch().watcher_settled
    }
    fn poll(&mut self)->ResourceFacts {
        if let Some(reactor)=self.reactor.as_mut() {reactor.poll();}
        if let Some(unstarted)=self.unstarted.as_mut() {unstarted.owner.poll();}
        self.config.poll();self.logger.poll();self.observe_faults();
        if !self.writer_fenced&&self.producers_exited() {
            self.logger.fence();self.writer_fenced=true;
        }
        self.logger.poll();self.observe_faults();self.facts()
    }
    fn facts(&self)->ResourceFacts {
        let reactor=self.reactor.as_ref().map(Reactor::facts);let watch=self.watch();
        let config=self.config.facts();let log=self.logger.facts();let route_fault=self.route.fault();
        let producer_done=self.producers_exited();
        let business_settled=reactor.is_some_and(|r|r.worker_joined&&!r.worker_held&&!r.pending&&!r.response_ready&&
            !r.panic_retained&&r.first_fault.is_none()&&r.envelope.is_some_and(|e|!e.active&&e.reserved_bytes==0)&&
            r.returned_paths.is_some_and(|p|p.first_fault.is_none()&&!p.panic_retained&&p.pending_count==0));
        ResourceFacts {reactor,watch,config,log,first_fault:self.first_fault,route_fault,
            stop_requested:self.stop_requested,writer_fenced:self.writer_fenced,producers_exited:producer_done,
            unstarted_assets_held:self.unstarted.is_some(),resources_settled:producer_done&&business_settled&&
                config.config_settled&&self.writer_fenced&&log.writer_settled&&route_fault.is_none()&&
                self.first_fault.is_none()&&watch.first_fault.is_none()}
    }
}
impl<F:WatchFactory,C:Clock,P:ReloadPort+Send+'static,S:ConfigSource,K:LogSink> Drop for ServiceResources<F,C,P,S,K> {
    fn drop(&mut self) {
        if let Some(mut state)=self.state.take() {
            state.close_inputs();
            if !state.facts().resources_settled {
                // Keep logger alive with all original producer-bearing assets.
                // Dropping Logger here would fence before producers can exit.
                let _=Box::into_raw(state);
            }
        }
    }
}

#[cfg(test)]
#[path="controlled_service_tests.rs"]
mod tests;
