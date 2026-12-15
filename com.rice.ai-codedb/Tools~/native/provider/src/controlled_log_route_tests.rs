// Source routing tests: owned worker and fake sink/business, no real IO.
use super::*;
use crate::controlled_log::{LogLimits,LogSink,Logger,SinkFacts};
use crate::controlled_watch::apply::{PathLimits,Planner};
use std::sync::atomic::{AtomicUsize,Ordering};
use std::time::{Duration,Instant};

#[derive(Default)]
struct Trace {lines:Mutex<Vec<Vec<u8>>>,calls:AtomicUsize}
struct Sink(Arc<Trace>);
impl LogSink for Sink {
    fn write(&mut self,bytes:&[u8])->Result<(),LogError> {self.0.lines.lock().unwrap().push(bytes.to_vec());Ok(())}
    fn finish(&mut self)->Result<SinkFacts,LogError> {Ok(SinkFacts {flushed:true,closed:true})}
}
struct Port {trace:Arc<Trace>,fail:bool}
impl SourceProbe for Port {
    fn is_source(&mut self,_:&str)->Result<bool,()> {Ok(true)}
    fn is_file(&mut self,_:&str)->Result<bool,()> {Ok(true)}
}
impl ApplyPort for Port {
    fn apply(&mut self,_:Vec<String>,_:Vec<String>)->Result<(),()> {
        self.trace.calls.fetch_add(1,Ordering::SeqCst);if self.fail {Err(())}else{Ok(())}
    }
}
impl ActivityPort for Port {
    fn semantic_resources_current(&mut self,_:&crate::indexer::ReadySemanticResources)->Result<bool,crate::controlled_query::QueryFailure> {Ok(true)}
    fn prepare_semantic(&mut self,_:crate::controlled_semantic_prepare::PrepareInput,check:&mut dyn FnMut()->Result<(),crate::controlled_query::QueryFailure>)->Result<crate::controlled_semantic_prepare::PreparedSemanticResources,crate::controlled_query::QueryFailure> {check()?;Err(crate::controlled_query::QueryFailure::Unsupported)}
    fn indexed_query(&mut self,_:&crate::controlled_query::IndexedQuery,check:&mut dyn FnMut()->Result<(),crate::controlled_query::QueryFailure>)->Result<String,crate::controlled_query::QueryFailure> {check()?;Ok("indexed-fake".into())}
    fn initialize(&mut self,_:&mut Planner)->Result<(),ServiceError> {
        self.trace.calls.fetch_add(1,Ordering::SeqCst);if self.fail {Err(ServiceError::Initialization)}else{Ok(())}
    }
    fn find(&mut self,_:&str,_:u8)->Result<String,ServiceError> {
        self.trace.calls.fetch_add(1,Ordering::SeqCst);if self.fail {Err(ServiceError::Query)}else{Ok("ok".into())}
    }
}
impl ReloadPort for Port {
    fn reload(&mut self,_:ReloadInput<'_>)->Result<(),ConfigError> {
        self.trace.calls.fetch_add(1,Ordering::SeqCst);if self.fail {Err(ConfigError::Reload)}else{Ok(())}
    }
}
fn planner()->Planner {
    Planner::new(PathLimits {max_known_count:8,max_known_bytes:256,max_pending_count:8,max_pending_bytes:256,
        max_apply_count:8,max_apply_bytes:256,max_single_path_bytes:64,max_total_count:32,max_total_bytes:1024,max_prefix_scan:16}).unwrap()
}
fn logger(line:usize)->(Logger<Sink>,Arc<Trace>) {
    let trace=Arc::new(Trace::default());(Logger::new(Sink(trace.clone()),LogLimits::new(32,4096,line).unwrap()),trace)
}
fn finish(logger:&mut Logger<Sink>) {
    logger.fence();let deadline=Instant::now()+Duration::from_secs(5);
    while !logger.poll().worker_joined {assert!(Instant::now()<deadline,"bounded fake logger shutdown");std::thread::yield_now();}
}
#[test]
fn all_four_activity_results_use_only_the_explicit_original_logger() {
    for fail in [false,true] {
        let (mut writer,trace)=logger(128);let route=LogRoute::new(writer.producer());
        let mut port=LoggedPort::new(Port {trace:trace.clone(),fail},route.clone());
        assert_eq!(port.initialize(&mut planner()).is_err(),fail);
        assert_eq!(port.find("unlogged user query",50).is_err(),fail);
        assert_eq!(port.apply(vec!["unlogged.cs".into()],vec![]).is_err(),fail);
        assert_eq!(port.reload(ReloadInput {revision:99,bytes:b"unlogged config"}).is_err(),fail);
        assert_eq!(trace.calls.load(Ordering::SeqCst),4);assert_eq!(route.fault(),None);
        finish(&mut writer);
        let lines=trace.lines.lock().unwrap();assert_eq!(lines.len(),8);
        for (index,operation) in [Activity::Initialize,Activity::Find,Activity::Apply,Activity::Reload].into_iter().enumerate() {
            assert_eq!(lines[index*2],[operation.record(None).as_bytes(),b"\n"].concat());
            assert_eq!(lines[index*2+1],[operation.record(Some(!fail)).as_bytes(),b"\n"].concat());
        }
        assert!(writer.facts().writer_settled);
    }
}
#[test]
fn distinct_instances_do_not_share_log_records_or_faults() {
    let (mut first,a)=logger(128);let (mut second,b)=logger(128);
    let route_a=LogRoute::new(first.producer());let route_b=LogRoute::new(second.producer());
    first.fence();let mut pa=LoggedPort::new(Port {trace:a.clone(),fail:false},route_a.clone());
    let mut pb=LoggedPort::new(Port {trace:b.clone(),fail:false},route_b.clone());
    assert_eq!(pa.find("x",1),Err(ServiceError::Log(LogError::Closed)));
    assert_eq!(pb.find("x",1),Ok("ok".into()));
    assert_eq!(route_a.fault(),Some(LogError::Closed));assert_eq!(route_b.fault(),None);
    finish(&mut first);finish(&mut second);
    assert!(a.lines.lock().unwrap().is_empty());assert_eq!(b.lines.lock().unwrap().len(),2);
}
#[test]
fn start_log_rejection_dispatches_no_business_and_stays_sticky() {
    let (mut writer,trace)=logger(128);let route=LogRoute::new(writer.producer());writer.fence();
    let mut port=LoggedPort::new(Port {trace:trace.clone(),fail:false},route.clone());
    assert_eq!(port.initialize(&mut planner()),Err(ServiceError::Log(LogError::Closed)));
    assert_eq!(port.find("x",1),Err(ServiceError::Log(LogError::Closed)));
    assert_eq!(port.apply(vec![],vec![]),Err(()));
    assert_eq!(port.reload(ReloadInput {revision:1,bytes:b"config"}),Err(ConfigError::Log(LogError::Closed)));
    assert_eq!(trace.calls.load(Ordering::SeqCst),0);assert_eq!(route.fault(),Some(LogError::Closed));finish(&mut writer);
}
#[test]
fn failed_finish_record_does_not_turn_executed_business_into_success() {
    let (mut writer,trace)=logger(44);let route=LogRoute::new(writer.producer());
    let mut port=LoggedPort::new(Port {trace:trace.clone(),fail:false},route.clone());
    assert!(Activity::Find.record(None).len()+1<=44);assert!(Activity::Find.record(Some(true)).len()+1>44);
    assert_eq!(port.find("x",1),Err(ServiceError::Log(LogError::Capacity)));
    assert_eq!(trace.calls.load(Ordering::SeqCst),1);assert_eq!(route.fault(),Some(LogError::Capacity));
    assert_eq!(port.find("y",1),Err(ServiceError::Log(LogError::Capacity)));
    assert_eq!(trace.calls.load(Ordering::SeqCst),1);finish(&mut writer);
    assert_eq!(*trace.lines.lock().unwrap(),vec![[Activity::Find.record(None).as_bytes(),b"\n"].concat()]);
}
#[test]
fn static_records_fit_original_quota_with_lf_and_probe_never_emits() {
    for op in [Activity::Initialize,Activity::Find,Activity::Apply,Activity::Reload] {
        for done in [None,Some(false),Some(true)] {assert!(op.record(done).len()+1<=128);}
    }
    let (mut writer,trace)=logger(128);let route=LogRoute::new(writer.producer());
    let mut port=LoggedPort::new(Port {trace:trace.clone(),fail:false},route);
    assert_eq!(port.is_source("anything"),Ok(true));assert_eq!(port.is_file("anything"),Ok(true));
    finish(&mut writer);assert!(trace.lines.lock().unwrap().is_empty());assert_eq!(trace.calls.load(Ordering::SeqCst),0);
}
#[test]
fn business_failure_and_failed_finish_log_preserve_both_facts() {
    let (mut writer,trace)=logger(44);let route=LogRoute::new(writer.producer());
    let mut port=LoggedPort::new(Port {trace:trace.clone(),fail:true},route.clone());
    assert_eq!(port.find("x",1),Err(ServiceError::Query));
    assert_eq!(trace.calls.load(Ordering::SeqCst),1);assert_eq!(route.fault(),Some(LogError::Capacity));
    finish(&mut writer);assert_eq!(trace.lines.lock().unwrap().len(),1);
}
