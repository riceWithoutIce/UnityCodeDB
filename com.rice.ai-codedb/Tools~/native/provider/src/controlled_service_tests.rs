// Owned fixture threads with fake watch/config/business/sink only.
use super::*;
use crate::controlled_config::{ConfigProducer,SourceFacts,ReloadInput};
use crate::controlled_log::SinkFacts;
use crate::controlled_watch::{Clock,Sample,WatchResource,ResourceFacts as WatchResourceFacts,Proof};
use crate::controlled_watch::apply::PathLimits;
use crate::controlled_watch::business::{ActivityPort,ServiceError,ServiceReply};
use crate::controlled_watch::events::{QueueLimits,PushOutcome,Ingress};
use crate::controlled_watch::project::{SourceProbe,ApplyPort,InputLimits};
use std::cell::RefCell;
use std::sync::{Arc,Mutex,mpsc,atomic::{AtomicUsize,AtomicBool,Ordering}};
use std::time::{Duration,Instant};

fn until(mut ready:impl FnMut()->bool) {
    let deadline=Instant::now()+Duration::from_secs(5);
    while !ready() {assert!(Instant::now()<deadline,"bounded resource fixture");std::thread::yield_now();}
}
struct Gate {entered:mpsc::Sender<()>,resume:mpsc::Receiver<()>}
impl Gate {fn wait(self) {self.entered.send(()).unwrap();self.resume.recv_timeout(Duration::from_secs(5)).expect("release fake resource");}}
fn gate()->(Gate,mpsc::Receiver<()>,mpsc::Sender<()>) {
    let (entered,seen)=mpsc::channel();let (release,resume)=mpsc::channel();(Gate {entered,resume},seen,release)
}
fn entered(seen:mpsc::Receiver<()>) {seen.recv_timeout(Duration::from_secs(5)).expect("fake reached gate");}
struct TlsExit(Option<Gate>);
impl Drop for TlsExit {fn drop(&mut self) {if let Some(gate)=self.0.take() {gate.wait();}}}
thread_local! {static TLS_EXIT:RefCell<Option<TlsExit>>=const {RefCell::new(None)};}
fn install_tls(gate:Option<Gate>) {if let Some(gate)=gate {TLS_EXIT.with(|slot|*slot.borrow_mut()=Some(TlsExit(Some(gate))));}}
struct Native {ingress:Option<Ingress>,settled:bool,creates:usize,stops:usize,retirements:usize}
struct Factory(Arc<Mutex<Native>>);
struct NativeResource(Arc<Mutex<Native>>);
struct FakeClock;
impl Clock for FakeClock {fn read(&mut self)->Result<Sample,()> {Ok(Sample {ticks:10,frequency:1000,domain:[9;16]})}}
impl WatchFactory for Factory {
    type Resource=NativeResource;type Failure=();
    fn create(&mut self,ingress:Ingress)->Result<NativeResource,()> {
        let mut native=self.0.lock().unwrap();native.creates+=1;native.ingress=Some(ingress);Ok(NativeResource(self.0.clone()))
    }
}
impl WatchResource for NativeResource {
    fn retire(&mut self,_:Cutoff)->Result<(),()> {self.0.lock().unwrap().retirements+=1;Ok(())}
    fn request_stop(&self) {self.0.lock().unwrap().stops+=1;}
    fn poll(&mut self)->WatchResourceFacts {
        let settled=self.0.lock().unwrap().settled;
        WatchResourceFacts {thread_terminated:settled,joined:settled,resources_reclaimed:settled,wake_reclaimed:settled,
            pending_io:usize::from(!settled),callback_frames:usize::from(!settled),failed:false,
            proof:if settled {Proof::BeforeCutoff}else{Proof::Pending}}
    }
}
impl Drop for NativeResource {fn drop(&mut self) {self.0.lock().unwrap().ingress.take();}}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum At {Initialize,Find,Apply,Reload}
#[derive(Default)]
struct Trace {calls:Mutex<Vec<At>>,port_drops:AtomicUsize,lines:Mutex<Vec<Vec<u8>>>,finishes:AtomicUsize,sink_drops:AtomicUsize,source_drops:AtomicUsize,samples:AtomicUsize,read_fail:AtomicBool}
struct Port {trace:Arc<Trace>,block:Option<(At,Gate)>,fail:Option<At>,panic:Option<At>,tls:Option<Gate>}
impl Port {
    fn call(&mut self,at:At)->bool {
        self.trace.calls.lock().unwrap().push(at);
        if self.block.as_ref().is_some_and(|(stage,_)|*stage==at) {self.block.take().unwrap().1.wait();}
        install_tls(self.tls.take());assert!(self.panic!=Some(at),"fake activity panic");self.fail==Some(at)
    }
}
impl Drop for Port {fn drop(&mut self) {self.trace.port_drops.fetch_add(1,Ordering::SeqCst);}}
impl SourceProbe for Port {
    fn is_source(&mut self,_:&str)->Result<bool,()> {Ok(true)}
    fn is_file(&mut self,_:&str)->Result<bool,()> {Ok(true)}
}
impl ApplyPort for Port {fn apply(&mut self,_:Vec<String>,_:Vec<String>)->Result<(),()> {if self.call(At::Apply) {Err(())}else{Ok(())}}}
impl ActivityPort for Port {
    fn semantic_resources_current(&mut self,_:&crate::indexer::ReadySemanticResources)->Result<bool,crate::controlled_query::QueryFailure> {Ok(true)}
    fn prepare_semantic(&mut self,_:crate::controlled_semantic_prepare::PrepareInput,check:&mut dyn FnMut()->Result<(),crate::controlled_query::QueryFailure>)->Result<crate::controlled_semantic_prepare::PreparedSemanticResources,crate::controlled_query::QueryFailure> {check()?;Err(crate::controlled_query::QueryFailure::Unsupported)}
    fn indexed_query(&mut self,_:&crate::controlled_query::IndexedQuery,check:&mut dyn FnMut()->Result<(),crate::controlled_query::QueryFailure>)->Result<String,crate::controlled_query::QueryFailure> {check()?;Ok("indexed-fake".into())}
    fn initialize(&mut self,planner:&mut Planner)->Result<(),ServiceError> {
        if self.call(At::Initialize) {Err(ServiceError::Initialization)}else{planner.seed_known(["old.cs"]).map_err(|_|ServiceError::Initialization)}
    }
    fn find(&mut self,_:&str,_:u8)->Result<String,ServiceError> {if self.call(At::Find) {Err(ServiceError::Query)}else{Ok("found".into())}}
}
impl ReloadPort for Port {
    fn reload(&mut self,_:ReloadInput<'_>)->Result<(),ConfigError> {if self.call(At::Reload) {Err(ConfigError::Reload)}else{Ok(())}}
}
struct Source {trace:Arc<Trace>,block:Option<Gate>,tls:Option<Gate>,publish:bool,fail_sample:bool,fail_finish:bool}
impl ConfigSource for Source {
    fn sample(&mut self,producer:&ConfigProducer)->Result<(),ConfigError> {
        self.trace.samples.fetch_add(1,Ordering::SeqCst);
        if let Some(gate)=self.block.take() {gate.wait();}
        install_tls(self.tls.take());
        if self.fail_sample||self.trace.read_fail.load(Ordering::SeqCst) {return Err(ConfigError::Read);}
        if self.publish {producer.submit(1,b"fake config")?;}Ok(())
    }
    fn finish(&mut self)->Result<SourceFacts,ConfigError> {
        if self.fail_finish {Err(ConfigError::Finish)}else{Ok(SourceFacts {finished:true,closed:true})}
    }
}
impl Drop for Source {fn drop(&mut self) {self.trace.source_drops.fetch_add(1,Ordering::SeqCst);}}
struct Sink {trace:Arc<Trace>,block:Option<Gate>,fail_write:bool,fail_finish:bool}
impl LogSink for Sink {
    fn write(&mut self,bytes:&[u8])->Result<(),LogError> {
        self.trace.lines.lock().unwrap().push(bytes.to_vec());if let Some(gate)=self.block.take() {gate.wait();}
        if self.fail_write {Err(LogError::Write)}else{Ok(())}
    }
    fn finish(&mut self)->Result<SinkFacts,LogError> {
        self.trace.finishes.fetch_add(1,Ordering::SeqCst);
        if self.fail_finish {Err(LogError::Finish)}else{Ok(SinkFacts {flushed:true,closed:true})}
    }
}
impl Drop for Sink {fn drop(&mut self) {self.trace.sink_drops.fetch_add(1,Ordering::SeqCst);}}
fn planner()->Planner {Planner::new(PathLimits {max_known_count:16,max_known_bytes:1024,max_pending_count:16,max_pending_bytes:1024,
    max_apply_count:16,max_apply_bytes:1024,max_single_path_bytes:256,max_total_count:64,max_total_bytes:4096,max_prefix_scan:32}).unwrap()}
fn paths()->ProjectPaths {ProjectPaths::new("C:/Project",&["C:/Project"],InputLimits {max_root_utf16:128,max_name_utf16:128,
    max_relative_utf8:256,max_watch_roots:1,max_watch_root_bytes:256}).unwrap()}
fn config_limits()->ConfigLimits {ConfigLimits::new(128,256,Duration::from_millis(1)).unwrap()}
fn log_limits()->LogLimits {LogLimits::new(64,8192,128).unwrap()}
fn service_limits()->ServiceLimits {ServiceLimits::new(8,32,40).unwrap()}
fn owner()->(GenerationOwner<Factory,FakeClock>,Arc<Mutex<Native>>) {
    let native=Arc::new(Mutex::new(Native {ingress:None,settled:false,creates:0,stops:0,retirements:0}));
    let mut owner=GenerationOwner::new(Factory(native.clone()),FakeClock,QueueLimits {max_count:16,max_bytes:16384,max_single_bytes:1024,max_batch_count:16,max_batch_bytes:16384}).unwrap();
    owner.start(1).unwrap();(owner,native)
}
type Service=ServiceResources<Factory,FakeClock,Port,Source,Sink>;
struct Fixture {service:Option<Service>,trace:Arc<Trace>,native:Arc<Mutex<Native>>,releases:Vec<mpsc::Sender<()>>}
impl Fixture {
    fn parts()->(Arc<Trace>,Port,Source,Sink) {
        let trace=Arc::new(Trace::default());
        (trace.clone(),Port {trace:trace.clone(),block:None,fail:None,panic:None,tls:None},
            Source {trace:trace.clone(),block:None,tls:None,publish:true,fail_sample:false,fail_finish:false},
            Sink {trace,block:None,fail_write:false,fail_finish:false})
    }
    fn new(port:Port,source:Source,sink:Sink,limits:LogLimits)->Self {
        let trace=port.trace.clone();let (owner,native)=owner();
        let service=ServiceResources::new(owner,planner(),paths(),port,source,config_limits(),sink,limits,service_limits());
        Self {service:Some(service),trace,native,releases:Vec::new()}
    }
    fn normal()->Self {let (_,port,source,sink)=Self::parts();Self::new(port,source,sink,log_limits())}
    fn s(&mut self)->&mut Service {self.service.as_mut().unwrap()}
    fn until(&mut self,mut ready:impl FnMut(&ResourceFacts)->bool)->ResourceFacts {
        let mut result=None;until(||{let facts=self.s().poll();if ready(&facts) {result=Some(facts);true}else{false}});result.unwrap()
    }
    fn initialize(&mut self) {
        self.s().initialize().unwrap();self.until(|f|f.reactor.is_some_and(|r|r.response_ready));
        let response=self.s().take_response().unwrap();assert_eq!(response.result(),Ok(&ServiceReply::Initialized));drop(response);
    }
    fn push(&self) {
        let root="C:/Project".encode_utf16().collect::<Vec<_>>();let name="new.cs".encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>();
        assert_eq!(self.native.lock().unwrap().ingress.as_ref().unwrap().push(&root,1,&name),Ok(PushOutcome::Accepted));
    }
    fn release(&mut self) {for sender in self.releases.drain(..) {let _=sender.send(());}}
    fn finish(&mut self)->ResourceFacts {
        self.release();self.native.lock().unwrap().settled=true;self.s().stop();
        self.until(|f|f.producers_exited&&f.log.worker_joined)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.release();self.native.lock().unwrap().settled=true;
        if let Some(service)=self.service.as_mut() {
            service.stop();let deadline=Instant::now()+Duration::from_secs(5);
            loop {let facts=service.poll();if facts.producers_exited&&facts.log.worker_joined {break;}
                if Instant::now()>=deadline {break;}std::thread::yield_now();}
        }
    }
}

#[test]
fn four_real_port_routes_share_one_business_lane_and_original_writer() {
    let mut f=Fixture::normal();f.initialize();
    f.s().find("a",50).unwrap();f.until(|r|r.reactor.unwrap().response_ready);drop(f.s().take_response().unwrap());
    f.until(|r|r.config.high_water==1);f.s().reload_latest().unwrap();f.until(|r|r.reactor.unwrap().response_ready);
    assert_eq!(f.s().take_response().unwrap().result(),Ok(&ServiceReply::Reloaded {revision:1}));
    f.push();f.s().dispatch().unwrap();f.until(|r|!r.reactor.unwrap().pending);
    let facts=f.finish();assert!(facts.resources_settled);assert!(facts.log.flushed&&facts.log.sink_closed);
    assert_eq!(*f.trace.calls.lock().unwrap(),vec![At::Initialize,At::Find,At::Reload,At::Apply]);
    assert_eq!(f.trace.lines.lock().unwrap().len(),8);assert_eq!(f.trace.finishes.load(Ordering::SeqCst),1);
    assert_eq!(f.native.lock().unwrap().creates,1);let trace=f.trace.clone();drop(f);
    assert_eq!(trace.port_drops.load(Ordering::SeqCst),1);assert_eq!(trace.source_drops.load(Ordering::SeqCst),1);assert_eq!(trace.sink_drops.load(Ordering::SeqCst),1);
}
#[test]
fn each_blocked_activity_preserves_control_and_delays_writer_fence() {
    for at in [At::Initialize,At::Find,At::Apply,At::Reload] {
        let (_,mut port,source,sink)=Fixture::parts();let (gate,seen,release)=gate();port.block=Some((at,gate));
        let mut f=Fixture::new(port,source,sink,log_limits());f.releases.push(release);
        if at!=At::Initialize {f.initialize();}
        match at {
            At::Initialize=>{f.s().initialize().unwrap();},At::Find=>{f.s().find("a",1).unwrap();},
            At::Apply=>{f.push();f.s().dispatch().unwrap();},At::Reload=>{f.until(|r|r.config.high_water==1);f.s().reload_latest().unwrap();},
        }
        entered(seen);f.native.lock().unwrap().settled=true;f.s().stop();let facts=f.s().poll();
        assert!(facts.stop_requested);assert!(!facts.writer_fenced);assert!(!facts.producers_exited);assert!(facts.reactor.unwrap().worker_held);
        assert!(f.s().find("b",1).is_err());assert_eq!(f.trace.finishes.load(Ordering::SeqCst),0);
        f.release();f.until(|r|r.reactor.unwrap().worker_joined);drop(f.s().take_response());
        assert!(f.finish().resources_settled);
    }
}
#[test]
fn consumer_held_response_blocks_local_success_after_producer_and_writer_exit() {
    let mut f=Fixture::normal();f.initialize();f.s().find("a",1).unwrap();f.until(|r|r.reactor.unwrap().response_ready);
    let response=f.s().take_response().unwrap();assert!(f.s().find("b",1).is_err());
    let facts=f.finish();assert!(facts.producers_exited&&facts.writer_fenced&&facts.log.writer_settled);
    assert!(facts.reactor.unwrap().envelope.unwrap().active);assert!(!facts.resources_settled);
    assert_eq!(response.result(),Ok(&ServiceReply::Find("found".into())));drop(response);
    assert!(f.s().poll().resources_settled);
}
#[test]
fn blocked_config_source_cannot_be_mistaken_for_completed_producer() {
    let (_,port,mut source,sink)=Fixture::parts();let (gate,seen,release)=gate();source.block=Some(gate);
    let mut f=Fixture::new(port,source,sink,log_limits());f.releases.push(release);entered(seen);
    f.native.lock().unwrap().settled=true;f.s().stop();f.until(|r|r.reactor.unwrap().worker_joined);
    let facts=f.s().poll();assert!(!facts.config.joined);assert!(!facts.writer_fenced);assert_eq!(f.trace.finishes.load(Ordering::SeqCst),0);
    assert!(f.finish().resources_settled);
}
#[test]
fn business_tls_exit_must_be_observed_before_logger_fence() {
    let (_,mut port,source,sink)=Fixture::parts();let (gate,seen,release)=gate();port.tls=Some(gate);
    let mut f=Fixture::new(port,source,sink,log_limits());f.releases.push(release);f.initialize();
    f.native.lock().unwrap().settled=true;f.s().stop();entered(seen);let facts=f.s().poll();
    assert!(facts.reactor.unwrap().worker_held);assert!(!facts.reactor.unwrap().worker_joined);assert!(!facts.writer_fenced);
    assert!(f.finish().resources_settled);
}
#[test]
fn config_tls_exit_must_be_observed_before_logger_fence() {
    let (_,port,mut source,sink)=Fixture::parts();let (gate,seen,release)=gate();source.tls=Some(gate);
    let mut f=Fixture::new(port,source,sink,log_limits());f.releases.push(release);f.until(|r|r.config.high_water==1);
    f.native.lock().unwrap().settled=true;f.s().stop();entered(seen);let facts=f.s().poll();
    assert!(facts.config.worker_held);assert!(!facts.config.os_terminated);assert!(!facts.writer_fenced);
    assert!(f.finish().resources_settled);
}
#[test]
fn pending_native_callback_and_io_prevent_early_logger_fence() {
    let mut f=Fixture::normal();f.initialize();f.s().stop();f.until(|r|r.reactor.unwrap().worker_joined&&r.config.joined);
    let facts=f.s().poll();assert!(!facts.watch.watcher_settled);assert!(!facts.writer_fenced);assert!(!facts.producers_exited);
    assert!(f.finish().resources_settled);
}
#[test]
fn blocked_log_write_does_not_block_stop_poll_and_never_proves_writer_settled() {
    let (_,port,source,mut sink)=Fixture::parts();let (gate,seen,release)=gate();sink.block=Some(gate);
    let mut f=Fixture::new(port,source,sink,log_limits());f.releases.push(release);f.initialize();entered(seen);
    f.native.lock().unwrap().settled=true;f.s().stop();let facts=f.until(|r|r.producers_exited);
    assert!(facts.writer_fenced);assert!(!facts.log.worker_joined);assert!(!facts.resources_settled);
    assert_eq!(f.trace.finishes.load(Ordering::SeqCst),0);assert!(f.finish().resources_settled);
}
#[test]
fn log_write_and_finish_faults_retain_resources_and_prevent_success() {
    for write in [true,false] {
        let (_,port,source,mut sink)=Fixture::parts();sink.fail_write=write;sink.fail_finish=!write;
        let mut f=Fixture::new(port,source,sink,log_limits());
        f.s().initialize().unwrap();f.until(|r|r.reactor.unwrap().response_ready||r.reactor.unwrap().worker_joined);
        drop(f.s().take_response());let facts=f.finish();
        assert!(!facts.resources_settled);assert_eq!(facts.log.first_fault,Some(if write {LogError::Write}else{LogError::Finish}));
        assert!(facts.first_fault.is_some());assert_eq!(f.trace.sink_drops.load(Ordering::SeqCst),0);
        let trace=f.trace.clone();drop(f);assert_eq!(trace.sink_drops.load(Ordering::SeqCst),0);
    }
}
#[test]
fn failed_end_log_keeps_completed_business_count_and_blocks_further_work() {
    let (_,port,source,sink)=Fixture::parts();let mut f=Fixture::new(port,source,sink,LogLimits::new(64,8192,50).unwrap());
    f.s().initialize().unwrap();f.until(|r|r.reactor.unwrap().response_ready);
    assert_eq!(f.s().take_response().unwrap().result(),Err(ServiceError::Log(LogError::Capacity)));
    assert_eq!(*f.trace.calls.lock().unwrap(),vec![At::Initialize]);assert!(f.s().find("a",1).is_err());
    let facts=f.finish();assert_eq!(facts.route_fault,Some(LogError::Capacity));assert!(!facts.resources_settled);
}
#[test]
fn initialization_and_query_failures_keep_business_fault_without_retry() {
    for at in [At::Initialize,At::Find] {
        let (_,mut port,source,sink)=Fixture::parts();port.fail=Some(at);let mut f=Fixture::new(port,source,sink,log_limits());
        if at==At::Find {f.initialize();f.s().find("a",1).unwrap();}else{f.s().initialize().unwrap();}
        f.until(|r|r.reactor.unwrap().response_ready);let response=f.s().take_response().unwrap();
        assert_eq!(response.result(),Err(if at==At::Initialize {ServiceError::Initialization}else{ServiceError::Query}));drop(response);
        let facts=f.finish();assert!(facts.first_fault.is_some());assert!(!facts.resources_settled);assert_eq!(facts.route_fault,None);
        assert!(f.s().initialize().is_err());assert!(f.s().find("b",1).is_err());
    }
}
#[test]
fn source_fault_before_binding_preserves_original_cause_and_unstarted_assets() {
    let (trace,port,mut source,sink)=Fixture::parts();source.fail_sample=true;
    let mut config=ConfigOwner::new(source,config_limits());until(||config.poll().joined);
    assert_eq!(config.facts().first_fault,Some(ConfigError::Read));let (owner,native)=owner();
    let service=ServiceResources::compose(owner,planner(),paths(),port,config,Logger::new(sink,log_limits()),service_limits());
    let mut f=Fixture {service:Some(service),trace,native,releases:vec![]};
    assert_eq!(f.s().facts().first_fault,Some(ResourceError::Config(ConfigError::Read)));
    assert!(f.s().facts().unstarted_assets_held);assert!(f.s().facts().reactor.is_none());assert!(f.s().initialize().is_err());
    let facts=f.finish();assert!(facts.producers_exited&&facts.log.writer_settled);assert!(!facts.resources_settled);
    assert!(f.trace.calls.lock().unwrap().is_empty());assert_eq!(f.trace.port_drops.load(Ordering::SeqCst),0);
}
#[test]
fn source_failure_after_binding_closes_original_business_gate_and_preserves_root_error() {
    let mut f=Fixture::normal();f.initialize();f.trace.read_fail.store(true,Ordering::SeqCst);
    let facts=f.until(|r|r.config.first_fault==Some(ConfigError::Read));
    assert!(facts.stop_requested);assert!(facts.watch.admission_closed);assert!(f.s().find("a",1).is_err());
    let facts=f.finish();assert_eq!(facts.first_fault,Some(ResourceError::Config(ConfigError::Read)));
    assert!(facts.log.writer_settled);assert!(!facts.resources_settled);
    assert_eq!(*f.trace.calls.lock().unwrap(),vec![At::Initialize]);
}
#[test]
fn consumed_config_lane_does_not_start_a_non_config_fallback_worker() {
    let (trace,port,source,sink)=Fixture::parts();let config=ConfigOwner::new(source,config_limits());let lane=config.lane().unwrap();drop(lane);
    let (owner,native)=owner();let service=ServiceResources::compose(owner,planner(),paths(),port,config,Logger::new(sink,log_limits()),service_limits());
    let mut f=Fixture {service:Some(service),trace,native,releases:vec![]};
    assert_eq!(f.s().facts().first_fault,Some(ResourceError::Config(ConfigError::AlreadyBound)));assert!(f.s().facts().reactor.is_none());
    assert!(!f.finish().resources_settled);assert!(f.trace.calls.lock().unwrap().is_empty());
}
#[test]
fn source_finish_error_allows_physical_log_drain_without_claiming_service_success() {
    let (_,port,mut source,sink)=Fixture::parts();source.fail_finish=true;
    let mut f=Fixture::new(port,source,sink,log_limits());f.initialize();let facts=f.finish();
    assert_eq!(facts.config.first_fault,Some(ConfigError::Finish));assert!(facts.writer_fenced&&facts.log.writer_settled);
    assert!(!facts.resources_settled);
}
#[test]
fn retirement_preserves_original_cutoff_and_rejects_conflicting_or_invalid_inputs() {
    let mut f=Fixture::normal();let original=Cutoff {ticks:100,frequency:1000,domain:[9;16]};
    assert_eq!(f.s().retire(Cutoff {ticks:0,..original}),Err(OwnerFault::InvalidCutoff));assert!(f.s().facts().stop_requested);
    assert_eq!(f.s().retire(original),Ok(()));assert_eq!(f.s().retire(original),Ok(()));
    assert_eq!(f.s().retire(Cutoff {ticks:101,..original}),Err(OwnerFault::ConflictingCutoff));
    assert_eq!(f.native.lock().unwrap().retirements,1);assert!(f.finish().resources_settled);
}
#[test]
fn business_panic_retains_original_assets_and_does_not_create_a_new_writer_or_worker() {
    let (_,mut port,source,sink)=Fixture::parts();port.panic=Some(At::Initialize);let mut f=Fixture::new(port,source,sink,log_limits());
    f.s().initialize().unwrap();f.until(|r|r.reactor.unwrap().worker_joined);let facts=f.finish();
    assert!(facts.reactor.unwrap().panic_retained);assert!(!facts.resources_settled);assert!(facts.log.writer_settled);
    assert!(f.s().initialize().is_err());assert_eq!(f.native.lock().unwrap().creates,1);assert_eq!(f.trace.port_drops.load(Ordering::SeqCst),0);
}
#[test]
fn premature_drop_with_held_reply_retains_original_joined_assets_without_thread_leak() {
    let mut f=Fixture::normal();f.initialize();f.s().find("a",1).unwrap();f.until(|r|r.reactor.unwrap().response_ready);
    let response=f.s().take_response().unwrap();let facts=f.finish();
    assert!(facts.producers_exited&&facts.log.worker_joined);assert!(!facts.resources_settled);
    assert!(facts.reactor.unwrap().worker_joined&&facts.config.joined);
    let trace=f.trace.clone();drop(f.service.take().unwrap());
    assert_eq!(trace.port_drops.load(Ordering::SeqCst),0);assert_eq!(trace.sink_drops.load(Ordering::SeqCst),0);
    assert_eq!(response.result(),Ok(&ServiceReply::Find("found".into())));drop(response);
    // Only already-joined fake assets are conservatively retained. No actual
    // worker is intentionally left running by this abnormal-Drop fixture.
    assert_eq!(trace.port_drops.load(Ordering::SeqCst),0);
}

fn unstarted_fixture()->Fixture {
    let (trace,port,source,sink)=Fixture::parts();
    let native=Arc::new(Mutex::new(Native {ingress:None,settled:false,creates:0,stops:0,retirements:0}));
    let owner=GenerationOwner::new(Factory(native.clone()),FakeClock,QueueLimits {max_count:16,max_bytes:16384,max_single_bytes:1024,max_batch_count:16,max_batch_bytes:16384}).unwrap();
    let service=ServiceResources::new(owner,planner(),paths(),port,source,config_limits(),sink,log_limits(),service_limits());
    Fixture {service:Some(service),trace,native,releases:vec![]}
}
#[test]
fn original_unstarted_watch_is_started_only_through_owned_resource_transfer() {
    let mut f=unstarted_fixture();assert_eq!(f.native.lock().unwrap().creates,0);
    f.s().start_watch(1).unwrap();assert_eq!(f.native.lock().unwrap().creates,1);
    f.initialize();assert_eq!(*f.trace.calls.lock().unwrap(),vec![At::Initialize]);assert!(f.finish().resources_settled);
}
#[test]
fn stopped_resource_owner_refuses_watch_start_and_keeps_all_inputs_closed() {
    let mut f=unstarted_fixture();f.s().stop();assert_eq!(f.s().start_watch(1),Err(ResourceError::Closed));
    assert_eq!(f.native.lock().unwrap().creates,0);assert!(f.s().facts().config.admission_closed);
    assert!(f.s().initialize().is_err());assert!(f.finish().resources_settled);
}
