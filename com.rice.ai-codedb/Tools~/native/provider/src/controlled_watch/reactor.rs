// Rice-authored bounded synchronous lane, MIT. Opt-in, not a service receipt owner.
use super::*;
use super::apply::{ApplyOutcome,PathFacts,Planner};
use super::project::{apply_held,ApplyPort,ProjectError,ProjectPaths,SourceProbe};
use super::business::{ActivityPort,BudgetLease,Envelope,EnvelopeFacts,Response,ServiceError,ServiceLimits,ServiceReply};
use super::business::ReloadPort;
use crate::controlled_query::{IndexedQuery,QueryFailure,QueryDeadline,QuerySample,execute_checked};
use crate::controlled_semantic_prepare::{PrepareInput,PreparedSemanticResources};
use crate::controlled_config::{ConfigError,ConfigLane,ConfigFence,ReloadActivity,ReloadInput};
use std::any::Any;
use std::os::windows::io::AsRawHandle;
use std::panic::{catch_unwind,AssertUnwindSafe};
use std::sync::mpsc::{self,Receiver,SyncSender,TryRecvError,TrySendError};
use std::thread::{self,JoinHandle};
use windows_sys::Win32::Foundation::{HANDLE,WAIT_OBJECT_0,WAIT_TIMEOUT};
use windows_sys::Win32::System::Threading::WaitForSingleObjectEx;

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ReactorError {Busy,Closed,Spawn,Disconnected,Wait,Panicked,Project(ProjectError),Service(ServiceError)}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum Dispatch {Empty,Submitted}
#[derive(Clone,Copy,Debug)]
pub(crate) struct ReactorFacts {
    pub semantic_invalidated:bool,
    pub owner:OwnerFacts,pub pending:bool,
    pub last_result:Option<Result<ApplyOutcome,ProjectError>>,
    pub first_fault:Option<ReactorError>,pub worker_held:bool,pub worker_joined:bool,
    pub panic_retained:bool,pub returned_paths:Option<PathFacts>,
    pub initialized:bool,pub response_ready:bool,pub envelope:Option<EnvelopeFacts>,
}
type ReloadFn<P>=fn(&mut P,ReloadInput<'_>)->Result<(),ConfigError>;
struct Data<P> {planner:Planner,paths:ProjectPaths,port:P,initialized:bool,reload:Option<ReloadFn<P>>,semantic:Option<crate::indexer::ReadySemanticResources>,semantic_invalidated:bool}
struct Exit<P> {data:Data<P>,panic:Option<Box<dyn Any+Send>>,_failed_lease:Option<BudgetLease>}
enum JobKind {Watch(Batch),Initialize,Find {query:String,max_results:u8,max_reply:usize},IndexedQuery {query:IndexedQuery,cutoff:Cutoff,max_reply:usize},PrepareSemantic {input:PrepareInput,cutoff:Cutoff,max_reply:usize},Reload(ReloadActivity)}
struct Job {kind:JobKind,lease:Option<BudgetLease>}
enum Outcome {Watch(Result<ApplyOutcome,ProjectError>),Service(Result<ServiceReply,ServiceError>)}
struct Completion {outcome:Outcome,lease:Option<BudgetLease>,semantic_invalidated:bool}
fn semantic_invalidation_after(outcome:&Outcome,previous:bool,expected:&mut Option<crate::indexer::ReadySemanticResources>,
    sample:impl FnOnce(&crate::indexer::ReadySemanticResources)->Result<bool,QueryFailure>)->bool {
    if let Outcome::Service(Ok(ServiceReply::SemanticPrepared(Ok(prepared))))=outcome {
        *expected=Some(prepared.ready.clone());
    }
    previous||expected.as_ref().is_some_and(|expected|!matches!(sample(expected),Ok(true)))
}
struct ServiceState {limits:ServiceLimits,envelope:Arc<Envelope>,attempted:bool,preparation_attempted:bool,initialized:bool,response:Option<Response>}
type Startup<P>=Arc<Mutex<Option<Data<P>>>>;
struct State<F:WatchFactory,C:Clock,P> {
    owner:GenerationOwner<F,C>,tx:Option<SyncSender<Job>>,
    results:Receiver<Completion>,worker:Option<JoinHandle<Exit<P>>>,
    startup:Startup<P>,returned:Option<Exit<P>>,join_panic:Option<Box<dyn Any+Send>>,
    pending:bool,last_result:Option<Result<ApplyOutcome,ProjectError>>,
    semantic_invalidated:bool,
    first_fault:Option<ReactorError>,worker_joined:bool,
    service:Option<ServiceState>,
    config:Option<ConfigLane>,
}
/// Sole synchronous dispatch controller. One slot spans the physical channel,
/// running call, unacknowledged reply and any consumer-held Response lease.
/// Control never borrows the worker's planner/manager or waits on its locks.
#[must_use="Retain original control and worker completion through settlement"]
pub(crate) struct Reactor<F:WatchFactory,C:Clock,P> {state:Option<Box<State<F,C,P>>>}

fn run<P:ActivityPort>(startup:Startup<P>,rx:Receiver<Job>,
    results:SyncSender<Completion>,signal:RetirementSignal,config_fence:Option<ConfigFence>)->Exit<P> {
    // This private lock is used only once on startup. Parent control never
    // locks it after a successful spawn, and no business work runs under it.
    let mut data=startup.lock().unwrap_or_else(|e|e.into_inner()).take().expect("one worker startup");
    let mut panic=None;let mut failed_lease=None;
    // One original worker-local reader. Open once lazily; any open/read fault
    // remains failed for every later indexed query, never retry or replace it.
    let mut query_clock:Option<Result<crate::qpc::QpcClock,()>>=None;
    while let Ok(Job {kind,lease})=rx.recv() {
        let mut reload_activity=None;
        let outcome=catch_unwind(AssertUnwindSafe(|| match kind {
            JobKind::Watch(batch)=>Outcome::Watch(apply_held(&mut data.planner,&data.paths,batch,&mut data.port,&signal,||true)),
            JobKind::Initialize=>{
                let result=if signal.admission_closed() {Err(ServiceError::Closed)}
                    else if data.initialized {Err(ServiceError::AlreadyInitialized)}
                    else {data.port.initialize(&mut data.planner).map(|()|{data.initialized=true;ServiceReply::Initialized})};
                Outcome::Service(result)
            },
            JobKind::Find {query,max_results,max_reply}=>{
                let result=if signal.admission_closed() {Err(ServiceError::Closed)}
                    else if !data.initialized {Err(ServiceError::NotInitialized)}
                    else {data.port.find(&query,max_results).and_then(|text|
                        if text.len()>max_reply {Err(ServiceError::OutputTooLarge)}else{Ok(ServiceReply::Find(text))})};
                Outcome::Service(result)
            },
            JobKind::IndexedQuery {query,cutoff,max_reply}=>{
                let result=if signal.admission_closed() {Err(QueryFailure::Query)}
                    else if !data.initialized {Err(QueryFailure::Query)}
                    else {
                        let binding=signal.0.binding;
                        let clock=query_clock.get_or_insert_with(||crate::qpc::QpcClock::open().map_err(|_|()));
                        let query_deadline=QueryDeadline {ticks:cutoff.ticks,frequency:cutoff.frequency,domain:cutoff.domain};
                        let query_binding=QuerySample {ticks:binding.ticks,frequency:binding.frequency,domain:binding.domain};
                        let result=execute_checked(query_deadline,query_binding,||match clock {
                            Ok(clock)=>clock.read().map(|r|QuerySample {ticks:r.ticks,frequency:r.frequency,domain:binding.domain}).map_err(|_|()),
                            Err(())=>Err(()),
                        },|check|data.port.indexed_query(&query,check).and_then(|text|
                            if text.len()>max_reply {Err(QueryFailure::OutputTooLarge)}else{Ok(text)}));
                        if result==Err(QueryFailure::Clock) {*clock=Err(());}
                        result
                    };
                // A completed rejection is a business result, not a service
                // resource fault. The original Response keeps its BudgetLease.
                Outcome::Service(Ok(ServiceReply::IndexedQuery(result)))
            },
            JobKind::PrepareSemantic {input,cutoff,max_reply}=>{
                let result=if signal.admission_closed()||!data.initialized {Err(QueryFailure::Unsupported)}else {
                    let binding=signal.0.binding;
                    let clock=query_clock.get_or_insert_with(||crate::qpc::QpcClock::open().map_err(|_|()));
                    let mut prepared:Option<PreparedSemanticResources>=None;
                    // Preparation is an explicit control activity, not a find
                    // query. It checks the original cross-process QPC proof.
                    let result=execute_checked(
                        QueryDeadline {ticks:cutoff.ticks,frequency:cutoff.frequency,domain:cutoff.domain},
                        QuerySample {ticks:binding.ticks,frequency:binding.frequency,domain:binding.domain},
                        ||match clock {
                            Ok(clock)=>clock.read().map(|r|QuerySample {ticks:r.ticks,frequency:r.frequency,domain:binding.domain}).map_err(|_|()),
                            Err(())=>Err(()),
                        },|check|{
                            let mut guarded=||{check()?;if signal.admission_closed(){Err(QueryFailure::Expired)}else{Ok(())}};
                            guarded()?;
                            let receipt=data.port.prepare_semantic(input,&mut guarded)?;
                            // Large resident resources have their separate
                            // explicit PrepareLimits; this bounds reply metadata.
                            if std::mem::size_of::<PreparedSemanticResources>().checked_add(receipt.generation.capacity()).is_none_or(|bytes|bytes>max_reply) {
                                receipt.rollback();return Err(QueryFailure::OutputTooLarge);
                            }
                            prepared=Some(receipt);Ok(())
                        });
                    if result==Err(QueryFailure::Clock) {*clock=Err(());}
                    match result {
                        Ok(()) if !signal.admission_closed()=>Ok(prepared.take().expect("original preparation receipt")),
                        value=>{
                            if let Some(receipt)=prepared.take(){receipt.rollback();}
                            Err(value.err().unwrap_or(QueryFailure::Expired))
                        },
                    }
                };
                // Only actual worker return supplies a response. Timeout and
                // cancellation never release an executing Job or its lease.
                Outcome::Service(Ok(ServiceReply::SemanticPrepared(result)))
            },
            JobKind::Reload(activity)=>{
                reload_activity=Some(activity);
                let revision=reload_activity.as_ref().unwrap().revision();
                if signal.admission_closed() {
                    // Close original config gate, then explicitly cancel only
                    // known-not-begun work. Never call the business port.
                    reload_activity.as_ref().unwrap().fence();
                }
                let result=match reload_activity.as_mut().unwrap().begin() {
                    Ok(input)=>match data.reload {
                        Some(reload)=>reload(&mut data.port,input),
                        None=>Err(ConfigError::Unknown),
                    },
                    Err(ConfigError::Closed)=>{
                        let activity=reload_activity.take().unwrap();
                        return Outcome::Service(activity.cancel_reserved().map(|()|ServiceReply::ReloadCancelled {revision}).map_err(ServiceError::Config));
                    },
                    Err(error)=>Err(error),
                };
                let result=match result {
                    Ok(())=>reload_activity.take().unwrap().complete(),
                    Err(error)=>{reload_activity.take().unwrap().fail(error);Err(error)},
                };
                Outcome::Service(result.map(|()|ServiceReply::Reloaded {revision}).map_err(ServiceError::Config))
            },
        }));
        match outcome {
            Ok(result)=>{
                // This is the same worker and Manager which performed the job.
                // Sample even failed/partial mutation outcomes before publishing
                // their original completion. This never loads/rebuilds resources.
                match catch_unwind(AssertUnwindSafe(||semantic_invalidation_after(&result,data.semantic_invalidated,&mut data.semantic,
                    |expected|data.port.semantic_resources_current(expected)))) {
                    Ok(invalidated)=>data.semantic_invalidated=invalidated,
                    Err(payload)=>{
                        if let Outcome::Service(Ok(ServiceReply::SemanticPrepared(Ok(receipt))))=&result {receipt.rollback();}
                        data.semantic_invalidated=true;
                        if let Some(fence)=&config_fence {fence.fence();}panic=Some(payload);failed_lease=lease;signal.stop();break;
                    },
                }
                let failed=match &result {Outcome::Watch(value)=>value.is_err(),Outcome::Service(value)=>value.is_err()};
                if failed {if let Some(fence)=&config_fence {fence.fence();}signal.stop();}
                // One outstanding batch means one result maximum. Never wait
                // behind control; a broken invariant closes this executor.
                if let Err(TrySendError::Full(completion)|TrySendError::Disconnected(completion))=results.try_send(Completion {outcome:result,lease,semantic_invalidated:data.semantic_invalidated}) {
                    if let Outcome::Service(Ok(ServiceReply::SemanticPrepared(Ok(receipt))))=&completion.outcome {receipt.rollback();}
                    if let Some(fence)=&config_fence {fence.fence();}signal.stop();break;
                }
                if failed {break;}
            },
            Err(payload)=>{
                if let Some(activity)=reload_activity.take() {activity.fail(ConfigError::Panicked);}
                if let Some(fence)=&config_fence {fence.fence();}panic=Some(payload);failed_lease=lease;signal.stop();break;
            },
        }
    }
    Exit {data,panic,_failed_lease:failed_lease}
}
fn terminated<T>(worker:&JoinHandle<T>)->Result<bool,ReactorError> {
    // Borrowed OS handle; JoinHandle remains its owner. No CloseHandle here.
    // Unlike is_finished, signaled OS termination includes TLS destructors.
    match unsafe {WaitForSingleObjectEx(worker.as_raw_handle() as HANDLE,0,0)} {
        WAIT_OBJECT_0=>Ok(true),WAIT_TIMEOUT=>Ok(false),_=>Err(ReactorError::Wait),
    }
}
impl<F:WatchFactory,C:Clock,P:ActivityPort+Send+'static> Reactor<F,C,P> {
    pub(crate) fn new(owner:GenerationOwner<F,C>,planner:Planner,paths:ProjectPaths,port:P)->Self {
        Self::start(owner,planner,paths,port,false)
    }
    fn start(owner:GenerationOwner<F,C>,planner:Planner,paths:ProjectPaths,port:P,fail_spawn:bool)->Self {
        Self::start_mode(owner,planner,paths,port,fail_spawn,None,None,None)
    }
    pub(crate) fn with_service(owner:GenerationOwner<F,C>,planner:Planner,paths:ProjectPaths,port:P,limits:ServiceLimits)->Self {
        Self::start_mode(owner,planner,paths,port,false,Some(ServiceState {limits,envelope:Envelope::new(),
            attempted:false,preparation_attempted:false,initialized:false,response:None}),None,None)
    }
    pub(crate) fn with_config_service(owner:GenerationOwner<F,C>,planner:Planner,paths:ProjectPaths,port:P,
        limits:ServiceLimits,config:ConfigLane)->Self where P:ReloadPort {
        Self::start_mode(owner,planner,paths,port,false,Some(ServiceState {limits,envelope:Envelope::new(),
            attempted:false,preparation_attempted:false,initialized:false,response:None}),Some(config),Some(P::reload))
    }
    fn start_mode(owner:GenerationOwner<F,C>,planner:Planner,paths:ProjectPaths,port:P,fail_spawn:bool,service:Option<ServiceState>,config:Option<ConfigLane>,reload:Option<ReloadFn<P>>)->Self {
        let signal=owner.signal();
        let (tx,rx)=mpsc::sync_channel(1);let (reply,results)=mpsc::sync_channel(1);
        let startup=Arc::new(Mutex::new(Some(Data {planner,paths,port,initialized:false,reload,semantic:None,semantic_invalidated:false})));
        let owned=startup.clone();let worker_signal=signal.clone();
        let worker_config_fence=config.as_ref().map(ConfigLane::fence_signal);
        let already_closed=signal.admission_closed();
        let spawned=if fail_spawn||already_closed {Err(std::io::Error::other("worker creation rejected"))}else {
            thread::Builder::new().name("rice-service-work".into()).spawn(move||run(owned,rx,reply,worker_signal,worker_config_fence))
        };
        let (worker,first_fault)=match spawned {
            Ok(worker)=>(Some(worker),None),
            Err(_)=>{signal.stop();(None,Some(if already_closed {ReactorError::Closed}else{ReactorError::Spawn}))},
        };
        if worker.is_none() {if let Some(config)=&config {config.fence();}}
        let tx=if worker.is_some(){Some(tx)}else{None};
        Self {state:Some(Box::new(State {owner,tx,results,worker,startup,returned:None,
            join_panic:None,pending:false,last_result:None,semantic_invalidated:false,first_fault,worker_joined:false,service,config}))}
    }
    fn state(&self)->&State<F,C,P> {self.state.as_ref().expect("reactor retained")}
    fn state_mut(&mut self)->&mut State<F,C,P> {self.state.as_mut().expect("reactor retained")}
    pub(crate) fn signal(&self)->RetirementSignal {self.state().owner.signal()}
    /// Start only the generation already owned by this reactor, after all
    /// producer-bearing resources have been transferred to their service owner.
    pub(crate) fn start_watch(&mut self,revision:u64)->Result<(),OwnerFault> {
        let state=self.state_mut();state.sync_config();
        if state.first_fault.is_some()||state.tx.is_none() {state.close_inputs();return Err(OwnerFault::Closed);}
        let result=state.owner.start(revision);
        if result.is_err() {state.close_inputs();}
        result
    }
    pub(crate) fn stop(&mut self) {self.state_mut().close_inputs();}
    pub(crate) fn retire(&mut self,cutoff:Cutoff)->Result<(),OwnerFault> {
        let state=self.state_mut();let result=state.owner.retire(cutoff);
        state.close_inputs();result
    }
    pub(crate) fn dispatch(&mut self)->Result<Dispatch,ReactorError> {
        let state=self.state_mut();state.sync_config();
        if let Some(error)=state.first_fault {return Err(error);}
        if state.occupied() {return Err(ReactorError::Busy);}
        if state.tx.is_none() || !state.owner.apply_admission_open() {return Err(ReactorError::Closed);}
        if state.service.as_ref().is_some_and(|service|!service.initialized) {return Err(ReactorError::Service(ServiceError::NotInitialized));}
        let batch=match state.owner.take_batch() {
            Ok(Some(batch))=>batch,Ok(None)=>return Ok(Dispatch::Empty),
            Err(_)=>{state.fail(ReactorError::Closed);return Err(ReactorError::Closed);},
        };
        // Reserve before handoff; receiver can finish before try_send returns.
        state.pending=true;
        match state.tx.as_ref().unwrap().try_send(Job {kind:JobKind::Watch(batch),lease:None}) {
            Ok(())=>Ok(Dispatch::Submitted),
            Err(TrySendError::Full(job)|TrySendError::Disconnected(job))=>{
                if let JobKind::Watch(batch)=job.kind {batch.fail();}
                state.fail(ReactorError::Disconnected);Err(ReactorError::Disconnected)
            },
        }
    }
    pub(crate) fn initialize(&mut self)->Result<Dispatch,ReactorError> {
        let state=self.state_mut();state.service_admission(false)?;
        let service=state.service.as_mut().unwrap();
        if service.attempted {return Err(ReactorError::Service(ServiceError::AlreadyInitialized));}
        let lease=service.envelope.reserve(0,service.limits).map_err(ReactorError::Service)?;
        service.attempted=true;state.submit_service(Job {kind:JobKind::Initialize,lease:Some(lease)})
    }
    pub(crate) fn find(&mut self,query:&str,max_results:u8)->Result<Dispatch,ReactorError> {
        let state=self.state_mut();state.service_admission(true)?;
        let service=state.service.as_ref().unwrap();
        if query.is_empty()||query.contains('\0')||!(1..=50).contains(&max_results) {return Err(ReactorError::Service(ServiceError::InvalidInput));}
        if query.len()>service.limits.query() {return Err(ReactorError::Service(ServiceError::Capacity));}
        let lease=service.envelope.reserve(query.len(),service.limits).map_err(ReactorError::Service)?;
        let mut owned=String::new();owned.try_reserve_exact(query.len()).map_err(|_|ReactorError::Service(ServiceError::Capacity))?;
        owned.push_str(query);
        let max_reply=service.limits.reply();
        state.submit_service(Job {kind:JobKind::Find {query:owned,max_results,max_reply},lease:Some(lease)})
    }
    pub(crate) fn indexed_query(&mut self,query:IndexedQuery,cutoff:Cutoff)->Result<Dispatch,ReactorError> {
        let state=self.state_mut();state.service_admission(true)?;
        let binding=state.owner.signal().0.binding;
        if cutoff.ticks<2||cutoff.frequency!=binding.frequency||cutoff.domain!=binding.domain {return Err(ReactorError::Service(ServiceError::InvalidInput));}
        let service=state.service.as_ref().unwrap();
        if query.bytes()>service.limits.query() {return Err(ReactorError::Service(ServiceError::Capacity));}
        let lease=service.envelope.reserve(query.bytes(),service.limits).map_err(ReactorError::Service)?;
        let max_reply=service.limits.reply();
        state.submit_service(Job {kind:JobKind::IndexedQuery {query,cutoff,max_reply},lease:Some(lease)})
    }
    pub(crate) fn take_response(&mut self)->Option<Response> {self.state_mut().service.as_mut()?.response.take()}
    pub(crate) fn prepare_semantic(&mut self,input:PrepareInput,cutoff:Cutoff)->Result<Dispatch,ReactorError> {
        let state=self.state_mut();state.service_admission(true)?;
        let binding=state.owner.signal().0.binding;
        if cutoff.ticks<2||cutoff.frequency!=binding.frequency||cutoff.domain!=binding.domain {return Err(ReactorError::Service(ServiceError::InvalidInput));}
        let service=state.service.as_mut().unwrap();
        if service.preparation_attempted {return Err(ReactorError::Service(ServiceError::AlreadyInitialized));}
        // No query-byte ceiling reuse. The same total envelope must explicitly
        // cover ALL owned input capacities, including the manifest and reply.
        let lease=service.envelope.reserve(input.retained_bytes(),service.limits).map_err(ReactorError::Service)?;
        let max_reply=service.limits.reply();service.preparation_attempted=true;
        state.submit_service(Job {kind:JobKind::PrepareSemantic {input,cutoff,max_reply},lease:Some(lease)})
    }
    pub(crate) fn reload_latest(&mut self)->Result<Dispatch,ReactorError> {
        let state=self.state_mut();state.service_admission(true)?;
        let config=state.config.as_ref().ok_or(ReactorError::Service(ServiceError::Protocol))?;
        // Existing original slot is reserved first. Payload remains charged by
        // config's own meter; only reply headroom belongs to this envelope.
        let service=state.service.as_ref().unwrap();
        let lease=service.envelope.reserve(0,service.limits).map_err(ReactorError::Service)?;
        let activity=match config.take_latest().map_err(|error|ReactorError::Service(ServiceError::Config(error)))? {
            Some(activity)=>activity,None=>return Ok(Dispatch::Empty),
        };
        state.owner.request_revision(activity.revision());
        state.submit_service(Job {kind:JobKind::Reload(activity),lease:Some(lease)})
    }
    /// External timeout/unknown is not completion: keep config activity and the
    /// original slot occupied even if a synchronous port later returns success.
    pub(crate) fn fail_config(&mut self,error:ConfigError) {
        let state=self.state_mut();if let Some(config)=&state.config {config.fail(error);}
        state.fail(ReactorError::Service(ServiceError::Config(error)));
    }
    pub(crate) fn poll(&mut self)->ReactorFacts {self.state_mut().poll(false)}
    pub(crate) fn facts(&self)->ReactorFacts {self.state().facts()}
}
impl<F:WatchFactory,C:Clock,P> State<F,C,P> {
    fn sync_config(&mut self) {
        if let Some(error)=self.config.as_ref().and_then(ConfigLane::fault) {
            self.fail(ReactorError::Service(ServiceError::Config(error)));
        } else if self.config.as_ref().is_some_and(ConfigLane::closed) {self.close_inputs();}
    }
    fn occupied(&self)->bool {self.pending||self.service.as_ref().is_some_and(|service|service.envelope.facts().active)||
        self.config.as_ref().is_some_and(ConfigLane::occupied)}
    fn service_admission(&mut self,initialized:bool)->Result<(),ReactorError> {
        self.sync_config();
        if let Some(error)=self.first_fault {return Err(error);}
        if self.occupied() {return Err(ReactorError::Busy);}
        if self.tx.is_none()||!self.owner.apply_admission_open() {return Err(ReactorError::Closed);}
        let service=self.service.as_ref().ok_or(ReactorError::Service(ServiceError::Protocol))?;
        if initialized&&!service.initialized {return Err(ReactorError::Service(ServiceError::NotInitialized));}
        Ok(())
    }
    fn submit_service(&mut self,job:Job)->Result<Dispatch,ReactorError> {
        self.pending=true;
        if let Err(TrySendError::Full(job)|TrySendError::Disconnected(job))=self.tx.as_ref().unwrap().try_send(job) {
            if let JobKind::Reload(activity)=job.kind {activity.fail(ConfigError::Unknown);}
            self.fail(ReactorError::Disconnected);return Err(ReactorError::Disconnected);
        }
        Ok(Dispatch::Submitted)
    }
    fn accept(&mut self,completion:Completion) {
        self.semantic_invalidated|=completion.semantic_invalidated;
        self.pending=false;
        match completion.outcome {
            Outcome::Watch(result)=>{self.last_result=Some(result);if let Err(error)=result {self.fail(ReactorError::Project(error));}},
            Outcome::Service(result)=>{
                let error=result.as_ref().err().copied();
                if let (Some(service),Some(lease))=(&mut self.service,completion.lease) {
                    if matches!(&result,Ok(ServiceReply::Initialized)) {service.initialized=true;}
                    service.response=Some(Response::new(result,lease));
                }else{self.fail(ReactorError::Service(ServiceError::Protocol));}
                if let Some(error)=error {self.fail(ReactorError::Service(error));}
            },
        }
    }
    fn close_inputs(&mut self) {
        // Closing callback ingress alone cannot stop the native producer. This
        // path also runs before abnormal retention, with no future poll assumed.
        if let Some(config)=&self.config {config.fence();}self.owner.stop();self.tx.take();
    }
    fn fail(&mut self,error:ReactorError) {
        self.first_fault.get_or_insert(error);if let Some(config)=&self.config {config.fence();}self.owner.signal().stop();self.tx.take();
    }
    fn poll(&mut self,force_wait_failure:bool)->ReactorFacts {
        self.owner.poll();
        if self.owner.signal().admission_closed() {if let Some(config)=&self.config {config.fence();}self.tx.take();}
        self.sync_config();
        // A reply acknowledges business completion only, not worker termination.
        match self.results.try_recv() {
            Ok(completion)=>self.accept(completion),
            Err(TryRecvError::Disconnected)=>{
                // Final classification follows actual join below; no fabricated
                // success/failure or released slot just because sender closed.
                if !self.owner.signal().admission_closed() {self.fail(ReactorError::Disconnected);}
            },
            Err(TryRecvError::Empty)=>{},
        }
        if let Some(worker)=self.worker.as_ref() {
            let result=if force_wait_failure {Err(ReactorError::Wait)}else{terminated(worker)};
            match result {
                Ok(true)=>{
                    let worker=self.worker.take().unwrap();
                    match worker.join() {
                        Ok(exit)=>{
                            if exit.panic.is_some() {self.fail(ReactorError::Panicked);}
                            self.returned=Some(exit);
                        },
                        Err(payload)=>{self.join_panic=Some(payload);self.fail(ReactorError::Panicked);},
                    }
                    // A terminated producer cannot send after this observation.
                    // Drain a reply sent between the first try_recv and join.
                    if let Ok(completion)=self.results.try_recv() {self.accept(completion);}
                    self.pending=false;self.worker_joined=true;
                    if !self.owner.signal().admission_closed() {self.fail(ReactorError::Disconnected);}
                },
                Ok(false)=>{},Err(error)=>self.fail(error),
            }
        }
        self.facts()
    }
    fn facts(&self)->ReactorFacts {
        ReactorFacts {owner:self.owner.facts(),pending:self.occupied(),last_result:self.last_result,semantic_invalidated:self.semantic_invalidated,
            first_fault:self.first_fault,worker_held:self.worker.is_some(),worker_joined:self.worker_joined,
            panic_retained:self.join_panic.is_some()||self.returned.as_ref().is_some_and(|exit|
                exit.panic.is_some()||exit.data.planner.facts().panic_retained),
            returned_paths:self.returned.as_ref().map(|exit|exit.data.planner.facts()),
            initialized:self.service.as_ref().is_some_and(|service|service.initialized),
            response_ready:self.service.as_ref().is_some_and(|service|service.response.is_some()),
            envelope:self.service.as_ref().map(|service|service.envelope.facts())}
    }
}
impl<F:WatchFactory,C:Clock,P> Drop for Reactor<F,C,P> {
    fn drop(&mut self) {
        if let Some(mut state)=self.state.take() {
            state.close_inputs();
            // No implicit join, detach or replacement. Retain the entire original
            // state on abnormal Drop, including partial-start/native completion.
            // In config-enabled composition, an initialize/find/watch failure
            // can fence an otherwise healthy config source. Source settlement
            // therefore cannot erase the business owner's own failure/panic.
            let config_business_failed=state.config.is_some() &&
                (state.first_fault.is_some()||state.join_panic.is_some()||
                    state.returned.as_ref().is_some_and(|exit|exit.panic.is_some()||
                        exit.data.planner.facts().first_fault.is_some()||exit.data.planner.facts().panic_retained));
            if state.worker.is_some() || !state.owner.facts().watcher_settled ||
                config_business_failed ||
                state.config.as_ref().is_some_and(|config|config.occupied()||config.fault().is_some()) {
                let _=Box::into_raw(state);
            }
        }
    }
}
#[cfg(test)]
#[path="reactor_tests.rs"]
mod tests;
#[cfg(test)]
#[path="service_lane_tests.rs"]
mod service_tests;
#[cfg(test)]
#[path="config_lane_tests.rs"]
mod config_tests;

#[cfg(test)]
mod semantic_invalidation_tests {
    use super::*;
    #[test]
    fn current_cache_swap_is_detected_even_when_original_capability_matches_held_old_index() {
        let original=crate::indexer::semantic_test_index();
        let expected=original.ready_semantic_resources().unwrap();
        let replacement=crate::indexer::semantic_test_index();
        let current=replacement.ready_semantic_resources().unwrap();
        assert!(expected.matches(&original));assert_ne!(expected,current);
        let mut baseline=Some(expected);
        let result=Outcome::Watch(Ok(ApplyOutcome::Applied {changed:1,deleted:0}));
        assert!(semantic_invalidation_after(&result,false,&mut baseline,|expected|Ok(*expected==current)));
        assert!(baseline.as_ref().unwrap().matches(&original));
    }
    #[test]
    fn failed_or_partial_apply_and_reload_sample_original_current_owner_before_completion() {
        for result in [Outcome::Watch(Err(ProjectError::Apply)),Outcome::Service(Err(ServiceError::Config(ConfigError::Reload))),
            Outcome::Watch(Ok(ApplyOutcome::Applied {changed:1,deleted:0})),Outcome::Service(Ok(ServiceReply::Reloaded {revision:2}))] {
            let mut baseline=Some(crate::indexer::semantic_test_index().ready_semantic_resources().unwrap());let mut reads=0;
            assert!(semantic_invalidation_after(&result,false,&mut baseline,|_|{reads+=1;Ok(false)}));assert_eq!(reads,1);
        }
    }
    #[test]
    fn preparation_establishes_original_baseline_without_renewing_revoked_generation() {
        let ready=crate::indexer::semantic_test_index().ready_semantic_resources().unwrap();
        let receipt=PreparedSemanticResources {ready:ready.clone(),model_manifest_sha256:[1;32],input_bytes:3,dims:4,vector_count:0,vector_bytes:0,generation:"fake.1".into(),index_revision:1};
        let outcome=Outcome::Service(Ok(ServiceReply::SemanticPrepared(Ok(receipt))));let mut baseline=None;
        assert!(!semantic_invalidation_after(&outcome,false,&mut baseline,|value|Ok(*value==ready)));
        assert_eq!(baseline,Some(ready));
        assert!(semantic_invalidation_after(&outcome,true,&mut baseline,|_|panic!("revoked generation cannot be requalified")));
    }
    #[test]
    fn missing_current_sample_permanently_withdraws_without_changing_unprepared_profiles() {
        let outcome=Outcome::Service(Ok(ServiceReply::Find("read-only".into())));let mut baseline=None;
        assert!(!semantic_invalidation_after(&outcome,false,&mut baseline,|_|panic!("unprepared profile has no semantic work")));
        baseline=Some(crate::indexer::semantic_test_index().ready_semantic_resources().unwrap());
        assert!(semantic_invalidation_after(&outcome,false,&mut baseline,|_|Err(QueryFailure::Query)));
        assert!(semantic_invalidation_after(&outcome,true,&mut baseline,|_|Ok(true)));
    }
}
