// Rice-authored owned log producer/writer, MIT. No legacy-global logger routing.
use std::any::Any;
use std::collections::VecDeque;
use std::mem::size_of;
use std::os::windows::io::AsRawHandle;
use std::panic::{catch_unwind,AssertUnwindSafe};
use std::sync::{Arc,Mutex,Condvar,atomic::{AtomicUsize,Ordering}};
use std::thread::{self,JoinHandle};
use windows_sys::Win32::Foundation::{HANDLE,WAIT_OBJECT_0,WAIT_TIMEOUT};
use windows_sys::Win32::System::Threading::WaitForSingleObjectEx;
#[path="controlled_log_file.rs"]
pub(crate) mod file;

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum LogError {InvalidLimits,Capacity,Closed,Poisoned,Spawn,Write,Finish,Close,Panicked,Wait}
#[derive(Clone,Copy,Debug)]
pub(crate) struct LogLimits {count:usize,bytes:usize,line:usize}
impl LogLimits {
    pub(crate) fn new(count:usize,bytes:usize,line:usize)->Result<Self,LogError> {
        if count==0||bytes==0||line==0||line>bytes||count.checked_mul(size_of::<Line>()).is_none() {
            return Err(LogError::InvalidLimits);
        }
        Ok(Self {count,bytes,line})
    }
}
#[derive(Clone,Copy,Debug)]
pub(crate) struct SinkFacts {pub flushed:bool,pub closed:bool}
/// Service composition transfers exclusive ownership of its opened sink. No
/// producer or observer has a write/finish capability beyond this owned worker.
pub(crate) trait LogSink:Send+'static {
    fn write(&mut self,bytes:&[u8])->Result<(),LogError>;
    fn finish(&mut self)->Result<SinkFacts,LogError>;
}
struct Meter {count:AtomicUsize,bytes:AtomicUsize}
struct Reservation {meter:Arc<Meter>,bytes:usize}
impl Drop for Reservation {
    fn drop(&mut self) {self.meter.bytes.fetch_sub(self.bytes,Ordering::AcqRel);self.meter.count.fetch_sub(1,Ordering::AcqRel);}
}
// String is destroyed before its reservation, including current/failed writes.
struct Line {text:String,_reservation:Reservation}
struct Queue {closed:bool,fault:Option<LogError>,lines:VecDeque<Line>}
struct Shared {queue:Mutex<Queue>,wake:Condvar,meter:Arc<Meter>,limits:LogLimits}
impl Shared {
    fn close(&self,error:Option<LogError>) {
        let mut queue=match self.queue.lock() {Ok(q)=>q,Err(e)=>e.into_inner()};
        queue.closed=true;if let Some(error)=error {queue.fault.get_or_insert(error);}
        drop(queue);self.wake.notify_one();
    }
}
#[derive(Clone)]
pub(crate) struct Producer {shared:Arc<Shared>}
impl Producer {
    pub(crate) fn emit(&self,text:&str)->Result<(),LogError> {
        let shared=&self.shared;
        let mut queue=match shared.queue.lock() {
            Ok(q)=>q,Err(e)=>{let mut q=e.into_inner();q.closed=true;q.fault.get_or_insert(LogError::Poisoned);drop(q);shared.wake.notify_one();return Err(LogError::Poisoned);}
        };
        if queue.closed {return Err(LogError::Closed);}
        let bytes=text.len().checked_add(1).filter(|n|*n<=shared.limits.line).ok_or(LogError::Capacity)?;
        let count=shared.meter.count.load(Ordering::Acquire);
        let total=shared.meter.bytes.load(Ordering::Acquire);
        if count.checked_add(1).is_none_or(|n|n>shared.limits.count)||total.checked_add(bytes).is_none_or(|n|n>shared.limits.bytes) {
            return Err(LogError::Capacity);
        }
        // Serialized admissions, concurrent releases can only decrease totals.
        shared.meter.count.fetch_add(1,Ordering::AcqRel);shared.meter.bytes.fetch_add(bytes,Ordering::AcqRel);
        let reservation=Reservation {meter:shared.meter.clone(),bytes};
        let mut owned=String::new();owned.try_reserve_exact(bytes).map_err(|_|LogError::Capacity)?;
        owned.push_str(text);owned.push('\n');
        queue.lines.try_reserve(1).map_err(|_|LogError::Capacity)?;
        queue.lines.push_back(Line {text:owned,_reservation:reservation});
        drop(queue);shared.wake.notify_one();Ok(())
    }
}
struct Exit<S> {sink:S,failed_line:Option<Line>,panic:Option<Box<dyn Any+Send>>,facts:SinkFacts}
struct State<S> {
    shared:Arc<Shared>,startup:Arc<Mutex<Option<S>>>,worker:Option<JoinHandle<Exit<S>>>,returned:Option<Exit<S>>,
    panic:Option<Box<dyn Any+Send>>,worker_joined:bool,first_fault:Option<LogError>,
}
#[derive(Clone,Copy,Debug)]
pub(crate) struct LogFacts {
    pub admission_closed:bool,pub retained_count:usize,pub retained_bytes:usize,
    pub first_fault:Option<LogError>,pub worker_held:bool,pub worker_joined:bool,
    pub flushed:bool,pub sink_closed:bool,pub writer_settled:bool,pub panic_retained:bool,
    pub failed_line_retained:bool,pub startup_sink_retained:bool,
}
#[must_use="Fence producers and observe real writer completion before releasing owner"]
pub(crate) struct Logger<S> {state:Option<Box<State<S>>>}
fn run<S:LogSink>(shared:Arc<Shared>,startup:Arc<Mutex<Option<S>>>)->Exit<S> {
    let mut sink=startup.lock().unwrap_or_else(|e|e.into_inner()).take().expect("single log writer");
    let mut current=None;let mut facts=SinkFacts {flushed:false,closed:false};
    let outcome=catch_unwind(AssertUnwindSafe(||->Result<(),LogError> {
        loop {
            let mut queue=shared.queue.lock().map_err(|_|LogError::Poisoned)?;
            while queue.lines.is_empty()&&!queue.closed {
                queue=shared.wake.wait(queue).map_err(|_|LogError::Poisoned)?;
            }
            if queue.fault.is_some() {return Err(queue.fault.unwrap());}
            match queue.lines.pop_front() {
                Some(line)=>{drop(queue);current=Some(line);sink.write(current.as_ref().unwrap().text.as_bytes())?;current.take();},
                None=>{drop(queue);break;},
            }
        }
        facts=sink.finish()?;
        if !facts.flushed||!facts.closed {return Err(LogError::Finish);}
        Ok(())
    }));
    let panic=match outcome {
        Ok(Ok(()))=>None,Ok(Err(error))=>{shared.close(Some(error));None},
        Err(payload)=>{shared.close(Some(LogError::Panicked));Some(payload)},
    };
    Exit {sink,failed_line:current,panic,facts}
}
impl<S:LogSink> Logger<S> {
    pub(crate) fn new(sink:S,limits:LogLimits)->Self {Self::start(sink,limits,false)}
    fn start(sink:S,limits:LogLimits,fail_spawn:bool)->Self {
        let shared=Arc::new(Shared {queue:Mutex::new(Queue {closed:false,fault:None,lines:VecDeque::new()}),
            wake:Condvar::new(),meter:Arc::new(Meter {count:AtomicUsize::new(0),bytes:AtomicUsize::new(0)}),limits});
        let startup=Arc::new(Mutex::new(Some(sink)));let owned=startup.clone();let writer=shared.clone();
        let spawned=if fail_spawn {Err(std::io::Error::other("injected spawn failure"))}else{
            thread::Builder::new().name("rice-log-writer".into()).spawn(move||run(writer,owned))
        };
        let (worker,first_fault)=match spawned {Ok(worker)=>(Some(worker),None),Err(_)=>{shared.close(Some(LogError::Spawn));(None,Some(LogError::Spawn))}};
        Self {state:Some(Box::new(State {shared,startup,worker,returned:None,panic:None,worker_joined:false,first_fault}))}
    }
    fn state(&self)->&State<S> {self.state.as_ref().expect("log owner retained")}
    fn state_mut(&mut self)->&mut State<S> {self.state.as_mut().expect("log owner retained")}
    pub(crate) fn producer(&self)->Producer {Producer {shared:self.state().shared.clone()}}
    pub(crate) fn fence(&self) {self.state().shared.close(None);}
    pub(crate) fn poll(&mut self)->LogFacts {self.state_mut().poll(false)}
    pub(crate) fn facts(&self)->LogFacts {self.state().facts()}
}
impl<S> State<S> {
    fn poll(&mut self,force_wait_failure:bool)->LogFacts {
        if let Some(worker)=self.worker.as_ref() {
            let wait=if force_wait_failure {Err(LogError::Wait)}else {
                match unsafe {WaitForSingleObjectEx(worker.as_raw_handle() as HANDLE,0,0)} {
                    WAIT_OBJECT_0=>Ok(true),WAIT_TIMEOUT=>Ok(false),_=>Err(LogError::Wait),
                }
            };
            match wait {
                Ok(true)=>{
                    match self.worker.take().unwrap().join() {
                        Ok(exit)=>self.returned=Some(exit),
                        Err(payload)=>{self.panic=Some(payload);self.shared.close(Some(LogError::Panicked));},
                    }
                    self.worker_joined=true;
                },
                Ok(false)=>{},Err(error)=>{self.first_fault.get_or_insert(error);self.shared.close(Some(error));},
            }
        }
        self.facts()
    }
    fn facts(&self)->LogFacts {
        let (closed,fault)=match self.shared.queue.lock() {Ok(q)=>(q.closed,q.fault),Err(e)=>{let q=e.into_inner();(q.closed,Some(LogError::Poisoned))}};
        let count=self.shared.meter.count.load(Ordering::Acquire);let bytes=self.shared.meter.bytes.load(Ordering::Acquire);
        let flushed=self.returned.as_ref().is_some_and(|exit|exit.facts.flushed);
        let sink_closed=self.returned.as_ref().is_some_and(|exit|exit.facts.closed);
        // Shared fault is first-writer-wins across producer, sink and waiter;
        // a later wait observation cannot replace an earlier sink failure.
        let first_fault=fault.or(self.first_fault);
        LogFacts {admission_closed:closed,retained_count:count,retained_bytes:bytes,first_fault,
            worker_held:self.worker.is_some(),worker_joined:self.worker_joined,flushed,sink_closed,
            writer_settled:closed&&count==0&&bytes==0&&self.worker_joined&&flushed&&sink_closed&&first_fault.is_none(),
            panic_retained:self.panic.is_some()||self.returned.as_ref().is_some_and(|exit|exit.panic.is_some()),
            failed_line_retained:self.returned.as_ref().is_some_and(|exit|exit.failed_line.is_some()),
            startup_sink_retained:if self.worker.is_none()&&!self.worker_joined {self.startup.lock().unwrap_or_else(|e|e.into_inner()).is_some()}else{false}}
    }
}
impl<S> Drop for Logger<S> {
    fn drop(&mut self) {
        if let Some(state)=self.state.take() {
            state.shared.close(None);
            if !state.facts().writer_settled {let _=Box::into_raw(state);}
        }
    }
}
#[cfg(test)]
#[path="log_owner_tests.rs"]
mod tests;
