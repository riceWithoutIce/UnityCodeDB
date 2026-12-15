// Own fixture threads with fake IO/business/clock/native facts only.
use super::*;
use crate::controlled_config::{ConfigProducer,ReloadInput};
use crate::controlled_log::{LogError,SinkFacts};
use crate::controlled_watch::{GenerationOwner,Sample,WatchResource,ResourceFacts as NativeFacts};
use crate::controlled_watch::events::{Ingress,PushOutcome,QueueLimits};
use crate::controlled_watch::business::{ActivityPort,ServiceError};
use crate::controlled_watch::project::{ApplyPort,SourceProbe};
use std::sync::{Mutex,mpsc,atomic::{AtomicI64,AtomicUsize,Ordering}};
use std::time::{Duration,Instant};

fn run_paths()->RunPaths {RunPaths::new("C:/ControlledRun",1024).unwrap()}
fn config_bytes(paths:&RunPaths)->Vec<u8> {
    format!(r#"[scan]
extensions = ["cs"]
max_file_bytes = 4096
respect_gitignore = true
root_paths = ["Assets"]
include_paths = []
exclude_paths = []
skip_dirs = ["Library"]
[embedding]
model = "{}"
[diagnostics]
timing = false
slow_file_ms = 0
[watch]
enabled = true
poll_interval_seconds = 1
[storage]
enabled = true
dir = ".controlled-output/storage"
[logging]
enabled = true
file = "output/activity.log"
queue_capacity = 64
flush_interval_ms = 1
"#,paths.model()).into_bytes()
}
#[derive(Default)]
struct Trace {calls:Mutex<Vec<&'static str>>,lines:Mutex<Vec<Vec<u8>>>,finishes:AtomicUsize,
    samples:AtomicUsize,reads:AtomicUsize,closes:AtomicUsize}
struct Reader {bytes:Arc<Mutex<Vec<u8>>>,trace:Arc<Trace>}
impl ConfigFileReader for Reader {
    fn read(&mut self,_:&Path,_:usize)->Result<Vec<u8>,ConfigError> {
        self.trace.reads.fetch_add(1,Ordering::SeqCst);Ok(self.bytes.lock().unwrap().clone())
    }
    fn close(&mut self)->Result<SourceFacts,ConfigError> {
        self.trace.closes.fetch_add(1,Ordering::SeqCst);Ok(SourceFacts {finished:true,closed:true})
    }
}
fn guarded_reader()->(ProfileReader<Reader>,Arc<Mutex<Vec<u8>>>,Arc<Trace>) {
    let paths=run_paths();let bytes=Arc::new(Mutex::new(config_bytes(&paths)));let trace=Arc::new(Trace::default());
    let profile=Profile::parse(paths,&bytes.lock().unwrap(),4096).unwrap();
    (profile.reader(Reader {bytes:bytes.clone(),trace:trace.clone()}),bytes,trace)
}
struct Gate {seen:mpsc::Sender<()>,resume:mpsc::Receiver<()>}
impl Gate {fn wait(self) {let _=self.seen.send(());let _=self.resume.recv_timeout(Duration::from_secs(5));}}
fn gate()->(Gate,mpsc::Receiver<()>,mpsc::Sender<()>) {
    let (seen,observed)=mpsc::channel();let (release,resume)=mpsc::channel();(Gate {seen,resume},observed,release)
}
struct Native {ingress:Option<Ingress>,settled:bool,failed:bool,creates:usize,retirements:usize}
struct Factory {native:Arc<Mutex<Native>>,trace:Arc<Trace>}
struct Resource(Arc<Mutex<Native>>);
struct FakeClock(Arc<AtomicI64>);
impl Clock for FakeClock {
    fn read(&mut self)->Result<Sample,()> {
        let ticks=self.0.load(Ordering::SeqCst);if ticks<0 {Err(())}else{Ok(Sample {ticks,frequency:1000,domain:[7;16]})}
    }
}
impl WatchFactory for Factory {
    type Resource=Resource;type Failure=();
    fn create(&mut self,ingress:Ingress)->Result<Resource,()> {
        self.trace.calls.lock().unwrap().push("watch");let mut native=self.native.lock().unwrap();
        native.creates+=1;native.ingress=Some(ingress);Ok(Resource(self.native.clone()))
    }
}
impl WatchResource for Resource {
    fn retire(&mut self,_:Cutoff)->Result<(),()> {self.0.lock().unwrap().retirements+=1;Ok(())}
    fn request_stop(&self) {}
    fn poll(&mut self)->NativeFacts {
        let state=self.0.lock().unwrap();let done=state.settled;
        NativeFacts {thread_terminated:done,joined:done,resources_reclaimed:done,wake_reclaimed:done,
            pending_io:usize::from(!done),callback_frames:usize::from(!done),failed:state.failed,
            proof:if done {Proof::BeforeCutoff}else{Proof::Pending}}
    }
}
impl Drop for Resource {fn drop(&mut self) {self.0.lock().unwrap().ingress.take();}}
struct Port {trace:Arc<Trace>,block:Option<(&'static str,Gate)>,fail:Option<&'static str>,panic:Option<&'static str>}
impl Port {
    fn call(&mut self,name:&'static str)->bool {
        self.trace.calls.lock().unwrap().push(name);
        if self.block.as_ref().is_some_and(|(at,_)|*at==name) {self.block.take().unwrap().1.wait();}
        assert!(self.panic!=Some(name),"fake port panic");self.fail==Some(name)
    }
}
impl SourceProbe for Port {
    fn is_source(&mut self,_:&str)->Result<bool,()> {Ok(true)}
    fn is_file(&mut self,_:&str)->Result<bool,()> {Ok(true)}
}
impl ApplyPort for Port {fn apply(&mut self,_:Vec<String>,_:Vec<String>)->Result<(),()> {if self.call("apply") {Err(())}else{Ok(())}}}
impl ActivityPort for Port {
    fn semantic_resources_current(&mut self,_:&crate::indexer::ReadySemanticResources)->Result<bool,crate::controlled_query::QueryFailure> {Ok(true)}
    fn prepare_semantic(&mut self,_:crate::controlled_semantic_prepare::PrepareInput,check:&mut dyn FnMut()->Result<(),crate::controlled_query::QueryFailure>)->Result<crate::controlled_semantic_prepare::PreparedSemanticResources,crate::controlled_query::QueryFailure> {check()?;Err(crate::controlled_query::QueryFailure::Unsupported)}
    fn indexed_query(&mut self,_:&crate::controlled_query::IndexedQuery,check:&mut dyn FnMut()->Result<(),crate::controlled_query::QueryFailure>)->Result<String,crate::controlled_query::QueryFailure> {check()?;Ok("indexed-fake".into())}
    fn initialize(&mut self,planner:&mut Planner)->Result<(),ServiceError> {
        if self.call("initialize") {Err(ServiceError::Initialization)}else{planner.seed_known(["Assets/old.cs"]).map_err(|_|ServiceError::Initialization)}
    }
    fn find(&mut self,_:&str,_:u8)->Result<String,ServiceError> {
        if self.call("find") {Err(ServiceError::Query)}else{Ok("found".into())}
    }
}
impl ReloadPort for Port {
    fn reload(&mut self,_:ReloadInput<'_>)->Result<(),ConfigError> {if self.call("reload") {Err(ConfigError::Reload)}else{Ok(())}}
}
struct Source {trace:Arc<Trace>,block:Option<Gate>,publish:bool,fail:bool,
    guarded:Option<ConfigFileSource<ProfileReader<Reader>>>}
impl ConfigSource for Source {
    fn sample(&mut self,producer:&ConfigProducer)->Result<(),ConfigError> {
        self.trace.samples.fetch_add(1,Ordering::SeqCst);
        if let Some(gate)=self.block.take() {gate.wait();}
        if self.fail {return Err(ConfigError::Read);}
        if let Some(guarded)=self.guarded.as_mut() {return guarded.sample(producer);}
        if self.publish {producer.submit(1,b"fake")?;}Ok(())
    }
    fn finish(&mut self)->Result<SourceFacts,ConfigError> {
        if let Some(guarded)=self.guarded.as_mut() {guarded.finish()}else{Ok(SourceFacts {finished:true,closed:true})}
    }
}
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
type Host=ControlledHost<Factory,FakeClock,Port,Source,Sink>;
struct Fixture {host:Option<Host>,trace:Arc<Trace>,native:Arc<Mutex<Native>>,clock:Arc<AtomicI64>,releases:Vec<mpsc::Sender<()>>}
fn planner()->Planner {Planner::new(PathLimits {max_known_count:16,max_known_bytes:2048,max_pending_count:16,max_pending_bytes:2048,
    max_apply_count:16,max_apply_bytes:2048,max_single_path_bytes:256,max_total_count:64,max_total_bytes:8192,max_prefix_scan:32}).unwrap()}
fn paths()->ProjectPaths {ProjectPaths::new("C:/Project",&["C:/Project/Assets"],InputLimits {max_root_utf16:128,max_name_utf16:128,
    max_relative_utf8:256,max_watch_roots:1,max_watch_root_bytes:512}).unwrap()}
fn limits()->QueueLimits {QueueLimits {max_count:16,max_bytes:16384,max_single_bytes:1024,max_batch_count:16,max_batch_bytes:16384}}
impl Fixture {
    fn parts()->(Port,Source,Sink) {
        let trace=Arc::new(Trace::default());
        (Port {trace:trace.clone(),block:None,fail:None,panic:None},
         Source {trace:trace.clone(),block:None,publish:false,fail:false,guarded:None},
         Sink {trace,block:None,fail_write:false,fail_finish:false})
    }
    fn build(port:Port,source:Source,sink:Sink,prestarted:bool)->Self {
        let trace=port.trace.clone();let native=Arc::new(Mutex::new(Native {ingress:None,settled:false,failed:false,creates:0,retirements:0}));
        let clock=Arc::new(AtomicI64::new(10));
        let mut owner=GenerationOwner::new(Factory {native:native.clone(),trace:trace.clone()},FakeClock(clock.clone()),limits()).unwrap();
        if prestarted {owner.start(1).unwrap();}
        let resources=ServiceResources::new(owner,planner(),paths(),port,source,
            ConfigLimits::new(4096,8192,Duration::from_millis(1)).unwrap(),sink,
            LogLimits::new(64,16384,128).unwrap(),ServiceLimits::new(64,128,192).unwrap());
        Self {host:Some(ControlledHost::new(resources)),trace,native,clock,releases:Vec::new()}
    }
    fn normal()->Self {let (port,source,sink)=Self::parts();Self::build(port,source,sink,false)}
    fn h(&mut self)->&mut Host {self.host.as_mut().unwrap()}
    fn until(&mut self,mut predicate:impl FnMut(&HostFacts)->bool)->HostFacts {
        let deadline=Instant::now()+Duration::from_secs(5);
        loop {let facts=self.h().poll();if predicate(&facts) {return facts;}
            assert!(Instant::now()<deadline,"bounded host fixture");std::thread::yield_now();}
    }
    fn start(&mut self) {self.h().start(1).unwrap();self.until(|f|f.phase==Phase::Running);}
    fn response(&mut self)->Response {self.until(|f|f.resources.reactor.unwrap().response_ready);self.h().take_response().unwrap()}
    fn release(&mut self) {for sender in self.releases.drain(..) {let _=sender.send(());}}
    fn finish(&mut self)->HostFacts {
        self.release();self.native.lock().unwrap().settled=true;self.h().stop();
        self.until(|f|f.resources.producers_exited&&f.resources.log.worker_joined)
    }
    fn push(&self,name:&str) {
        let root="C:/Project/Assets".encode_utf16().collect::<Vec<_>>();
        let bytes=name.encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>();
        assert_eq!(self.native.lock().unwrap().ingress.as_ref().unwrap().push(&root,1,&bytes),Ok(PushOutcome::Accepted));
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.release();self.native.lock().unwrap().settled=true;
        if let Some(host)=self.host.as_mut() {
            host.stop();let deadline=Instant::now()+Duration::from_secs(5);
            loop {let facts=host.poll();drop(host.take_response());
                if facts.resources.producers_exited&&facts.resources.log.worker_joined {break;}
                if Instant::now()>=deadline {break;}std::thread::yield_now();}
        }
    }
}

#[test]
fn profile_requires_all_explicit_sections_fields_and_rejects_unknown_aliases() {
    let paths=run_paths();let bytes=config_bytes(&paths);assert!(Profile::parse(paths.clone(),&bytes,4096).is_ok());
    let text=String::from_utf8(bytes).unwrap();
    for line in text.lines().filter(|line|line.contains('=')) {
        let missing=text.replacen(&format!("{line}\n"),"",1);
        assert!(Profile::parse(paths.clone(),missing.as_bytes(),4096).is_err(),"missing {line}");
    }
    assert!(Profile::parse(paths.clone(),text.replace("root_paths =","roots =").as_bytes(),4096).is_err());
    assert!(Profile::parse(paths,text.replace("[scan]","[scan]\nunknown = true").as_bytes(),4096).is_err());
}
#[test]
fn profile_rejects_disabled_watch_log_storage_remote_model_and_path_escape() {
    let paths=run_paths();let text=String::from_utf8(config_bytes(&paths)).unwrap();
    for (from,to) in [("[watch]\nenabled = true","[watch]\nenabled = false"),
        ("[logging]\nenabled = true","[logging]\nenabled = false"),
        ("[storage]\nenabled = true","[storage]\nenabled = false"),
        (paths.model(),"remote-model"),(".controlled-output/storage","../storage"),
        ("output/activity.log","C:/external.log"),("root_paths = [\"Assets\"]","root_paths = [\".\"]"),
        ("include_paths = []","include_paths = [\"outside\"]"),("max_file_bytes = 4096","max_file_bytes = 0")] {
        assert!(Profile::parse(paths.clone(),text.replacen(from,to,1).as_bytes(),4096).is_err(),"{to}");
    }
}
#[test]
fn ordinary_run_paths_are_bounded_and_do_not_accept_unc_dot_ads_or_device_names() {
    for run in ["relative","//server/share","//?/C:/run","C:/run/../other","C:/run/.","C:/run/ads:x","C:/run/NUL","C:/run/trailing.","C:/run/"] {
        assert!(RunPaths::new(run,1024).is_err(),"{run}");
    }
    assert!(RunPaths::new("C:/run",16).is_err());assert!(RunPaths::new("C:/run",0).is_err());
    assert_eq!(RunPaths::new("C:\\run",1024).unwrap().project(),"C:/run/input/project");
}
#[test]
fn reader_allows_diagnostics_but_every_fixed_field_change_is_sticky() {
    let paths=run_paths();let original=String::from_utf8(config_bytes(&paths)).unwrap();
    let (mut reader,bytes,trace)=guarded_reader();
    *bytes.lock().unwrap()=original.replace("timing = false","timing = true").replace("slow_file_ms = 0","slow_file_ms = 99").into_bytes();
    reader.read(Path::new(paths.config()),4096).unwrap();
    for (from,to) in [("enabled = true","enabled = false"),("extensions = [\"cs\"]","extensions = [\"rs\"]"),
        ("poll_interval_seconds = 1","poll_interval_seconds = 2"),("queue_capacity = 64","queue_capacity = 65"),
        ("respect_gitignore = true","respect_gitignore = false"),("model-sentinel","other-model"),
        (".controlled-output/storage",".controlled-output/other"),("output/activity.log","output/other.log")] {
        let (mut guarded,latest,_)=guarded_reader();*latest.lock().unwrap()=original.replacen(from,to,1).into_bytes();
        assert_eq!(guarded.read(Path::new(paths.config()),4096),Err(ConfigError::GenerationChange));
        *latest.lock().unwrap()=original.as_bytes().to_vec();
        assert_eq!(guarded.read(Path::new(paths.config()),4096),Err(ConfigError::GenerationChange));
    }
    reader.close().unwrap();assert_eq!(trace.closes.load(Ordering::SeqCst),1);
}
#[test]
fn reader_rejects_wrong_source_path_missing_field_and_oversized_first_read() {
    let paths=run_paths();let (mut reader,_,trace)=guarded_reader();
    assert_eq!(reader.read(Path::new("C:/other/config.toml"),4096),Err(ConfigError::InvalidInput));
    assert_eq!(trace.reads.load(Ordering::SeqCst),0);
    let (mut reader,bytes,_)=guarded_reader();*bytes.lock().unwrap()=b"[scan]\n".to_vec();
    assert!(reader.read(Path::new(paths.config()),4096).is_err());
    let (mut reader,bytes,_)=guarded_reader();*bytes.lock().unwrap()=vec![b' ';4097];
    assert_eq!(reader.read(Path::new(paths.config()),4096),Err(ConfigError::Capacity));
}
#[test]
fn transferred_resources_start_original_watch_before_index_and_consume_init_lease() {
    let mut f=Fixture::normal();assert_eq!(f.h().facts().phase,Phase::Prepared);
    assert_eq!(f.native.lock().unwrap().creates,0);f.start();
    let facts=f.h().facts();assert!(facts.initialization_consumed);assert!(!facts.initialization_pending);
    assert!(!facts.resources.reactor.unwrap().envelope.unwrap().active);
    assert_eq!(*f.trace.calls.lock().unwrap(),vec!["watch","initialize"]);
    assert!(f.h().take_response().is_none());assert_eq!(f.h().start(2),Err(HostError::AlreadyStarted));
    assert_eq!(f.native.lock().unwrap().creates,1);assert!(f.finish().local_success);
}
#[test]
fn independent_hosts_keep_original_resources_and_writers_separate() {
    let mut a=Fixture::normal();let mut b=Fixture::normal();a.start();b.start();
    a.h().find("a",1).unwrap();drop(a.response());assert_eq!(b.trace.calls.lock().unwrap().len(),2);
    assert!(a.finish().local_success);assert_eq!(b.h().facts().phase,Phase::Running);
    b.h().find("b",1).unwrap();drop(b.response());assert!(b.finish().local_success);
    assert_eq!(a.native.lock().unwrap().creates,1);assert_eq!(b.native.lock().unwrap().creates,1);
    assert_eq!(a.trace.finishes.load(Ordering::SeqCst),1);assert_eq!(b.trace.finishes.load(Ordering::SeqCst),1);
}
#[test]
fn stopped_prepared_host_never_starts_watch_or_index() {
    let mut f=Fixture::normal();f.h().stop();f.h().stop();assert!(f.h().start(1).is_err());
    assert!(f.h().find("a",1).is_err());assert_eq!(f.native.lock().unwrap().creates,0);
    assert!(f.finish().local_success);assert!(f.trace.calls.lock().unwrap().is_empty());
}
#[test]
fn blocked_initialization_allows_stop_and_cannot_dispatch_or_reopen_on_late_success() {
    let (mut port,source,sink)=Fixture::parts();let (gate,seen,release)=gate();port.block=Some(("initialize",gate));
    let mut f=Fixture::build(port,source,sink,false);f.releases.push(release);f.h().start(1).unwrap();
    seen.recv_timeout(Duration::from_secs(5)).unwrap();assert!(f.h().take_response().is_none());
    f.push("new.cs");assert!(f.h().find("a",1).is_err());assert!(f.h().dispatch().is_err());assert!(f.h().reload_latest().is_err());
    f.h().stop();let facts=f.h().poll();assert_eq!(facts.phase,Phase::Stopping);assert!(!facts.resources.writer_fenced);
    f.release();f.until(|facts|facts.initialization_consumed);assert_eq!(f.h().facts().phase,Phase::Stopping);
    assert_eq!(*f.trace.calls.lock().unwrap(),vec!["watch","initialize"]);assert!(f.finish().local_success);
}
#[test]
fn already_started_generation_is_retained_without_second_create_or_initialization() {
    let (port,source,sink)=Fixture::parts();let mut f=Fixture::build(port,source,sink,true);
    assert!(matches!(f.h().start(2),Err(HostError::Resource(ResourceError::Watch(OwnerFault::AlreadyStarted)))));
    assert_eq!(f.native.lock().unwrap().creates,1);assert_eq!(*f.trace.calls.lock().unwrap(),vec!["watch"]);
    assert!(!f.finish().local_success);
}
#[test]
fn held_business_response_preserves_single_slot_and_prevents_local_success() {
    let mut f=Fixture::normal();f.start();f.h().find("a",1).unwrap();let response=f.response();
    assert!(f.h().find("b",1).is_err());assert!(f.h().dispatch().is_err());assert!(f.h().reload_latest().is_err());
    let facts=f.finish();assert!(facts.resources.log.writer_settled);assert!(!facts.local_success);
    assert_eq!(response.result(),Ok(&ServiceReply::Find("found".into())));drop(response);
    assert!(f.h().poll().local_success);
}
#[test]
fn watch_and_reload_share_the_original_business_lane() {
    let (port,mut source,sink)=Fixture::parts();source.publish=true;let mut f=Fixture::build(port,source,sink,false);f.start();
    f.until(|facts|facts.resources.config.high_water==1);f.h().reload_latest().unwrap();
    assert_eq!(f.response().result(),Ok(&ServiceReply::Reloaded {revision:1}));
    f.push("new.cs");f.h().dispatch().unwrap();f.until(|facts|!facts.resources.reactor.unwrap().pending);
    f.h().find("a",1).unwrap();drop(f.response());assert!(f.finish().local_success);
    assert_eq!(*f.trace.calls.lock().unwrap(),vec!["watch","initialize","reload","apply","find"]);
}
#[test]
fn first_source_read_rejects_profile_change_before_any_reload() {
    let (port,mut source,sink)=Fixture::parts();let (reader,bytes,_)=guarded_reader();
    // Mutate before installing the source, so even its first sample is guarded.
    let changed=String::from_utf8(bytes.lock().unwrap().clone()).unwrap().replace("queue_capacity = 64","queue_capacity = 65");
    *bytes.lock().unwrap()=changed.into_bytes();
    source.guarded=Some(ConfigFileSource::new(reader,run_paths().config(),4096,1024).unwrap());
    let mut f=Fixture::build(port,source,sink,false);f.until(|facts|facts.resources.config.first_fault.is_some());
    assert_eq!(f.h().facts().resources.config.first_fault,Some(ConfigError::GenerationChange));
    assert!(f.h().start(1).is_err());assert_eq!(f.native.lock().unwrap().creates,0);
    assert!(!f.trace.calls.lock().unwrap().contains(&"reload"));assert!(!f.finish().local_success);
}
#[test]
fn allowed_diagnostic_first_sample_uses_original_reload_lane_after_initialization() {
    let (port,mut source,sink)=Fixture::parts();let (reader,bytes,_)=guarded_reader();
    let changed=String::from_utf8(bytes.lock().unwrap().clone()).unwrap().replace("timing = false","timing = true");
    *bytes.lock().unwrap()=changed.into_bytes();
    source.guarded=Some(ConfigFileSource::new(reader,run_paths().config(),4096,1024).unwrap());
    let mut f=Fixture::build(port,source,sink,false);f.start();f.until(|facts|facts.resources.config.high_water==1);
    assert_eq!(*f.trace.calls.lock().unwrap(),vec!["watch","initialize"]);
    f.h().reload_latest().unwrap();assert_eq!(f.response().result(),Ok(&ServiceReply::Reloaded {revision:1}));
    assert!(f.finish().local_success);assert_eq!(f.native.lock().unwrap().creates,1);
}
#[test]
fn source_and_native_faults_close_admission_without_replacement() {
    for native_fault in [false,true] {
        let (port,mut source,sink)=Fixture::parts();source.fail=!native_fault;
        let mut f=Fixture::build(port,source,sink,false);
        if native_fault {f.start();f.native.lock().unwrap().failed=true;}
        f.until(|facts|facts.first_fault.is_some());assert!(f.h().find("a",1).is_err());
        assert!(!f.finish().local_success);assert!(f.native.lock().unwrap().creates<=1);
    }
}
#[test]
fn business_failure_or_panic_remains_faulted_after_physical_exit() {
    for panic in [false,true] {
        let (mut port,source,sink)=Fixture::parts();if panic {port.panic=Some("initialize");}else{port.fail=Some("initialize");}
        let mut f=Fixture::build(port,source,sink,false);f.h().start(1).unwrap();f.until(|facts|facts.first_fault.is_some());
        assert!(!f.finish().local_success);assert!(f.h().start(2).is_err());assert_eq!(f.native.lock().unwrap().creates,1);
    }
}
#[test]
fn blocked_sink_never_blocks_control_or_fences_before_producers_exit() {
    let (port,source,mut sink)=Fixture::parts();let (gate,seen,release)=gate();sink.block=Some(gate);
    let mut f=Fixture::build(port,source,sink,false);f.releases.push(release);f.start();seen.recv_timeout(Duration::from_secs(5)).unwrap();
    f.native.lock().unwrap().settled=true;f.h().stop();let facts=f.until(|facts|facts.resources.producers_exited);
    assert!(facts.resources.writer_fenced);assert!(!facts.resources.log.writer_settled);assert!(!facts.local_success);
    assert!(f.finish().local_success);
}
#[test]
fn writer_finish_failure_retains_fault_and_cannot_become_local_success() {
    let (port,source,mut sink)=Fixture::parts();sink.fail_finish=true;let mut f=Fixture::build(port,source,sink,false);f.start();
    let facts=f.finish();assert!(!facts.local_success);assert_eq!(facts.resources.log.first_fault,Some(LogError::Finish));
    assert!(f.h().poll().first_fault.is_some());
}
#[test]
fn repeated_retirement_uses_original_cutoff_and_conflict_closes_admission() {
    let mut f=Fixture::normal();f.start();let cutoff=Cutoff {ticks:100,frequency:1000,domain:[7;16]};
    f.h().retire(cutoff).unwrap();f.h().retire(cutoff).unwrap();assert_eq!(f.native.lock().unwrap().retirements,1);
    let conflict=Cutoff {ticks:101,..cutoff};assert_eq!(f.h().retire(conflict),Err(OwnerFault::ConflictingCutoff));
    assert!(f.h().find("a",1).is_err());assert!(f.h().facts().resources.config.admission_closed);
    assert!(!f.finish().local_success);
}
#[test]
fn invalid_cutoff_still_stops_source_business_and_native_inputs() {
    let mut f=Fixture::normal();f.start();assert_eq!(f.h().retire(Cutoff {ticks:100,frequency:1,domain:[7;16]}),Err(OwnerFault::InvalidCutoff));
    let facts=f.h().poll();assert!(facts.resources.stop_requested&&facts.resources.config.admission_closed&&facts.resources.watch.admission_closed);
    assert!(!f.finish().local_success);
}
#[test]
fn deadline_or_clock_fault_stays_terminal_when_blocked_initialization_completes_late() {
    for clock_fault in [false,true] {
        let (mut port,source,sink)=Fixture::parts();let (gate,seen,release)=gate();port.block=Some(("initialize",gate));
        let mut f=Fixture::build(port,source,sink,false);f.releases.push(release);f.h().start(1).unwrap();
        seen.recv_timeout(Duration::from_secs(5)).unwrap();f.h().retire(Cutoff {ticks:100,frequency:1000,domain:[7;16]}).unwrap();
        f.clock.store(if clock_fault {-1}else{99},Ordering::SeqCst);assert!(f.h().poll().first_fault.is_some());
        f.release();f.until(|facts|facts.initialization_consumed);let facts=f.finish();
        assert_eq!(facts.phase,Phase::Stopping);assert!(!facts.local_success);assert!(f.h().find("a",1).is_err());
    }
}
#[test]
fn missing_native_completion_holds_logger_until_actual_resource_facts_arrive() {
    let mut f=Fixture::normal();f.start();f.h().stop();
    f.until(|facts|facts.resources.config.joined&&facts.resources.reactor.unwrap().worker_joined);
    let facts=f.h().poll();assert!(!facts.resources.producers_exited);assert!(!facts.resources.writer_fenced);assert!(!facts.local_success);
    assert!(f.finish().local_success);
}
#[test]
fn zero_generation_is_rejected_before_native_create_and_business_dispatch() {
    let mut f=Fixture::normal();assert_eq!(f.h().start(0),Err(HostError::Profile));
    assert_eq!(f.native.lock().unwrap().creates,0);assert!(f.trace.calls.lock().unwrap().is_empty());assert!(!f.finish().local_success);
}
#[test]
fn failed_sink_open_starts_no_producer_worker_watch_or_business() {
    let (port,source,_sink)=Fixture::parts();let trace=port.trace.clone();
    let native=Arc::new(Mutex::new(Native {ingress:None,settled:false,failed:false,creates:0,retirements:0}));
    let clock=Arc::new(AtomicI64::new(10));
    let owner=GenerationOwner::new(Factory {native:native.clone(),trace:trace.clone()},FakeClock(clock),limits()).unwrap();
    let result:Result<Host,HostError>=assemble_prepared(owner,planner(),paths(),port,source,
        ConfigLimits::new(4096,8192,Duration::from_millis(1)).unwrap(),LogLimits::new(64,16384,128).unwrap(),
        ServiceLimits::new(64,128,192).unwrap(),||Err(HostError::Io));
    assert!(matches!(result,Err(HostError::Io)));assert_eq!(trace.samples.load(Ordering::SeqCst),0);
    assert_eq!(native.lock().unwrap().creates,0);assert!(trace.calls.lock().unwrap().is_empty());
    assert_eq!(trace.finishes.load(Ordering::SeqCst),0);
}
#[test]
fn initialization_event_overflow_is_faulted_without_false_running_or_replacement() {
    let (mut port,source,sink)=Fixture::parts();let (gate,seen,release)=gate();port.block=Some(("initialize",gate));
    let mut f=Fixture::build(port,source,sink,false);f.releases.push(release);f.h().start(1).unwrap();
    seen.recv_timeout(Duration::from_secs(5)).unwrap();
    let root="C:/Project/Assets".encode_utf16().collect::<Vec<_>>();
    let bytes="new.cs".encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>();
    {let native=f.native.lock().unwrap();let ingress=native.ingress.as_ref().unwrap();
        for _ in 0..16 {assert_eq!(ingress.push(&root,1,&bytes),Ok(PushOutcome::Accepted));}
        assert!(ingress.push(&root,1,&bytes).is_err());}
    assert!(f.h().poll().first_fault.is_some());f.release();f.until(|facts|facts.initialization_consumed);
    assert_eq!(f.h().facts().phase,Phase::Stopping);assert!(!f.finish().local_success);
    assert_eq!(f.native.lock().unwrap().creates,1);assert_eq!(*f.trace.calls.lock().unwrap(),vec!["watch","initialize"]);
}
#[test]
fn blocked_config_sample_preserves_original_source_and_prevents_writer_fence() {
    let (port,mut source,sink)=Fixture::parts();let (gate,seen,release)=gate();source.block=Some(gate);
    let mut f=Fixture::build(port,source,sink,false);f.releases.push(release);
    seen.recv_timeout(Duration::from_secs(5)).unwrap();f.start();f.native.lock().unwrap().settled=true;f.h().stop();
    f.until(|facts|facts.resources.reactor.unwrap().worker_joined);
    let facts=f.h().poll();assert!(facts.resources.config.sample_active);assert!(!facts.resources.config.joined);
    assert!(!facts.resources.writer_fenced);assert!(!facts.local_success);assert!(f.finish().local_success);
}

#[test]
fn backend_paths_bind_actual_project_and_keep_all_outputs_in_tenure_root() {
    let project="G:/UnityProject";
    let runtime="G:/UnityProject/Library/CodeDB/backend/session-01/33333333333333333333333333333333";
    let paths=RunPaths::backend(project,runtime,"session-01","33333333333333333333333333333333",2048).unwrap();
    assert_eq!(paths.project(),project);
    assert_eq!(paths.watch,"G:/UnityProject/Assets");
    assert_eq!(paths.config(),format!("{runtime}/config/config.toml"));
    assert_eq!(paths.storage,format!("{runtime}/storage"));
    assert_eq!(paths.log,format!("{runtime}/output/activity.log"));
    assert_eq!(paths.model(),format!("{runtime}/output/model-sentinel"));
    let text=String::from_utf8(config_bytes(&paths)).unwrap()
        .replace(".controlled-output/storage",paths.storage_config())
        .replace("output/activity.log",&paths.log);
    let profile=Profile::parse(paths.clone(),text.as_bytes(),8192).unwrap();
    let options=profile.initial.index_options();
    assert_eq!(options.storage.dir,"Library/CodeDB/backend/session-01/33333333333333333333333333333333/storage");
    assert_eq!(std::path::Path::new(project).join(&options.storage.dir),std::path::PathBuf::from(&paths.storage));
    for (from,to) in [(paths.storage_config(),".controlled-output/storage"),(&paths.log[..],"output/activity.log")] {
        assert!(Profile::parse(paths.clone(),text.replace(from,to).as_bytes(),8192).is_err());
    }
}
#[test]
fn backend_paths_reject_alternate_roots_and_unsafe_tenure_before_io() {
    let project="G:/UnityProject";
    for (runtime,id) in [
        ("G:/Other/Library/CodeDB/backend/session-01","session-01"),
        ("G:/UnityProject/Library/CodeDB/backend/old","session-01"),
        ("G:/UnityProject/Library/CodeDB/backend/../escape","../escape"),
        ("G:/UnityProject/Library/CodeDB/backend/CON","CON"),
        ("G:/UnityProject/Library/CodeDB/backend/session.","session."),
        ("G:/UnityProject/Library/CodeDB/backend/session:bad","session:bad"),
        ("G:/UnityProject/Library/CodeDB/backend/-leading","-leading"),
    ] {assert!(RunPaths::backend(project,runtime,id,"33333333333333333333333333333333",2048).is_err(),"{runtime}");}
    assert!(RunPaths::backend("G:\\UnityProject","G:/UnityProject/Library/CodeDB/backend/id","id","33333333333333333333333333333333",2048).is_err());
    assert!(RunPaths::backend(project,"G:/UnityProject/Library/CodeDB/backend/id","id","33333333333333333333333333333333",16).is_err());
    let runtime="G:/UnityProject/Library/CodeDB/backend/session-01/33333333333333333333333333333333";
    for epoch in ["", "old", "3333333333333333333333333333333F", "44444444444444444444444444444444"] {
        assert!(RunPaths::backend(project,runtime,"session-01",epoch,2048).is_err());
    }
}
