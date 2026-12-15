// Rice-authored opt-in config source and reload lease ownership, MIT.
// No filesystem, Manager, business worker, or automatic generation replacement.
use std::any::Any;
use std::os::windows::io::AsRawHandle;
use std::panic::{catch_unwind,AssertUnwindSafe};
use std::sync::{Arc,Condvar,Mutex,atomic::{AtomicUsize,Ordering}};
use std::thread::{self,JoinHandle};
use std::time::Duration;
use windows_sys::Win32::Foundation::{HANDLE,WAIT_OBJECT_0,WAIT_TIMEOUT};
use windows_sys::Win32::System::Threading::WaitForSingleObjectEx;

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ConfigError {InvalidLimits,Capacity,Closed,Busy,Poisoned,Spawn,Source,
    Finish,Panicked,Wait,Timeout,Unknown,NotBegun,AlreadyBegun,Unsettled,Abandoned,
    Reload,AlreadyBound,InvalidInput,Parse,Read,GenerationChange,Log(crate::controlled_log::LogError)}
#[derive(Clone,Copy,Debug)]
pub(crate) struct ConfigLimits {max_revision_bytes:usize,max_retained_bytes:usize,poll_interval:Duration}
impl ConfigLimits {
    pub(crate) fn new(max_revision_bytes:usize,max_retained_bytes:usize,poll_interval:Duration)->Result<Self,ConfigError> {
        if max_revision_bytes==0||max_retained_bytes==0||max_revision_bytes>max_retained_bytes||poll_interval.is_zero() {
            return Err(ConfigError::InvalidLimits);
        }
        Ok(Self {max_revision_bytes,max_retained_bytes,poll_interval})
    }
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum SubmitResult {Accepted,Replaced,Stale}
struct Meter {bytes:AtomicUsize}
struct Reservation {meter:Arc<Meter>,bytes:usize}
impl Drop for Reservation {fn drop(&mut self) {self.meter.bytes.fetch_sub(self.bytes,Ordering::AcqRel);}}
// Payload dies before its reservation; cloned Arcs never clone the bytes.
struct Payload {revision:u64,bytes:Vec<u8>,_reservation:Reservation}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ActivityPhase {Reserved,Begun,Failed}
struct Active {payload:Arc<Payload>,phase:ActivityPhase}
struct Core {closed:bool,retired:bool,lane_claimed:bool,high_water:u64,latest:Option<Arc<Payload>>,active:Option<Active>,
    sample_active:bool,source_returned:bool,first_fault:Option<ConfigError>,completed_revision:Option<u64>}
struct Shared {core:Mutex<Core>,wake:Condvar,meter:Arc<Meter>,limits:ConfigLimits}
impl Shared {
    fn close(&self,error:Option<ConfigError>,retired:bool) {
        let mut core=match self.core.lock() {Ok(c)=>c,Err(e)=>e.into_inner()};
        core.closed=true;core.retired|=retired;
        if let Some(error)=error {
            core.first_fault.get_or_insert(error);
            if let Some(active)=core.active.as_mut() {active.phase=ActivityPhase::Failed;}
        }
        // Only unreserved latest is discarded; active ownership is never erased.
        core.latest.take();drop(core);self.wake.notify_all();
    }
}
#[derive(Clone)]
pub(crate) struct ConfigProducer {shared:Arc<Shared>}
/// Bound to one original config owner. No source creation or Manager capability.
pub(crate) struct ConfigLane {shared:Arc<Shared>}
pub(crate) struct ConfigFence {shared:Arc<Shared>}
impl ConfigFence {pub(crate) fn fence(&self) {self.shared.close(None,true);}}
impl ConfigLane {
    pub(crate) fn fence_signal(&self)->ConfigFence {ConfigFence {shared:self.shared.clone()}}
    pub(crate) fn closed(&self)->bool {match self.shared.core.lock() {Ok(core)=>core.closed,Err(_)=>true}}
    pub(crate) fn fence(&self) {self.shared.close(None,true);}
    pub(crate) fn fail(&self,error:ConfigError) {self.shared.close(Some(error),false);}
    pub(crate) fn fault(&self)->Option<ConfigError> {
        match self.shared.core.lock() {Ok(core)=>core.first_fault,Err(_)=>Some(ConfigError::Poisoned)}
    }
    pub(crate) fn occupied(&self)->bool {
        match self.shared.core.lock() {Ok(core)=>core.active.is_some(),Err(_)=>true}
    }
    pub(crate) fn take_latest(&self)->Result<Option<ReloadActivity>,ConfigError> {take_latest(&self.shared)}
}
fn take_latest(shared:&Arc<Shared>)->Result<Option<ReloadActivity>,ConfigError> {
    let mut core=shared.core.lock().map_err(|_|ConfigError::Poisoned)?;
    if core.closed {return Err(ConfigError::Closed);}
    if core.active.is_some() {return Err(ConfigError::Busy);}
    let Some(payload)=core.latest.take()else{return Ok(None)};
    core.active=Some(Active {payload:payload.clone(),phase:ActivityPhase::Reserved});
    Ok(Some(ReloadActivity {shared:shared.clone(),payload:Some(payload),settled:false}))
}
impl ConfigProducer {
    /// Borrowed input: size/quota and revision checks precede any payload copy.
    pub(crate) fn submit(&self,revision:u64,bytes:&[u8])->Result<SubmitResult,ConfigError> {
        let shared=&self.shared;
        let mut core=match shared.core.lock() {Ok(c)=>c,Err(e)=>{
            let mut c=e.into_inner();c.closed=true;c.first_fault.get_or_insert(ConfigError::Poisoned);drop(c);
            shared.wake.notify_all();return Err(ConfigError::Poisoned);
        }};
        if core.closed {return Err(ConfigError::Closed);}
        if revision==0||bytes.len()>shared.limits.max_revision_bytes {return Err(ConfigError::Capacity);}
        if revision<=core.high_water {return Ok(SubmitResult::Stale);}
        let current=shared.meter.bytes.load(Ordering::Acquire);
        let replaced=core.latest.as_ref().map_or(0,|p|p.bytes.len());
        if current.checked_sub(replaced).and_then(|n|n.checked_add(bytes.len())).is_none_or(|n|n>shared.limits.max_retained_bytes) {
            return Err(ConfigError::Capacity);
        }
        let result=if core.latest.is_some() {SubmitResult::Replaced}else{SubmitResult::Accepted};
        // Free replaced bytes before copying: transient old+new allocations also
        // obey the payload budget. Allocation failure leaves latest empty and
        // does not advance the revision high-water mark.
        core.latest.take();
        shared.meter.bytes.fetch_add(bytes.len(),Ordering::AcqRel);
        let reservation=Reservation {meter:shared.meter.clone(),bytes:bytes.len()};
        let mut owned=Vec::new();owned.try_reserve_exact(bytes.len()).map_err(|_|ConfigError::Capacity)?;
        owned.extend_from_slice(bytes);
        core.latest=Some(Arc::new(Payload {revision,bytes:owned,_reservation:reservation}));
        core.high_water=revision;Ok(result)
    }
    pub(crate) fn fence(&self) {self.shared.close(None,true);}
}
#[derive(Clone,Copy,Debug)]
pub(crate) struct SourceFacts {pub finished:bool,pub closed:bool}
/// Exactly one source producer, with no Manager/reload capability. Real
/// read/hash/parse/close adapters are a later integration slice.
pub(crate) trait ConfigSource:Send+'static {
    // A producer Closed propagated after retirement is a normal sampling
    // conclusion only when the shared admission gate is already closed.
    fn sample(&mut self,producer:&ConfigProducer)->Result<(),ConfigError>;
    fn finish(&mut self)->Result<SourceFacts,ConfigError>;
}
struct Exit<S> {source:S,panic:Option<Box<dyn Any+Send>>,facts:SourceFacts}
struct State<S> {shared:Arc<Shared>,startup:Arc<Mutex<Option<S>>>,worker:Option<JoinHandle<Exit<S>>>,
    returned:Option<Exit<S>>,panic:Option<Box<dyn Any+Send>>,joined:bool,os_terminated:bool}
#[derive(Clone,Copy,Debug)]
pub(crate) struct ConfigFacts {
    pub admission_closed:bool,pub retired:bool,pub high_water:u64,pub latest_revision:Option<u64>,
    pub active_revision:Option<u64>,pub activity_phase:Option<ActivityPhase>,pub retained_bytes:usize,
    pub sample_active:bool,pub source_returned:bool,pub worker_held:bool,pub os_terminated:bool,pub joined:bool,
    pub source_finished:bool,pub source_closed:bool,pub source_held:bool,pub panic_retained:bool,
    pub first_fault:Option<ConfigError>,pub completed_revision:Option<u64>,pub config_settled:bool,
}
#[must_use="Retain config owner until source completion and activity settlement"]
pub(crate) struct ConfigOwner<S> {state:Option<Box<State<S>>>}
/// Reserved handoff to the service's existing single lane, not a business worker.
#[must_use="Begin before reload and explicitly settle; Drop retains unknown activity"]
pub(crate) struct ReloadActivity {shared:Arc<Shared>,payload:Option<Arc<Payload>>,settled:bool}
pub(crate) struct ReloadInput<'a> {pub revision:u64,pub bytes:&'a [u8]}
impl ReloadActivity {
    pub(crate) fn fence(&self) {self.shared.close(None,true);}
    pub(crate) fn revision(&self)->u64 {self.payload.as_ref().expect("activity held").revision}
    /// Gate and retire share one mutex. A pre-retire reservation cannot begin
    /// after retirement; an already begun activity must explicitly settle.
    pub(crate) fn begin(&mut self)->Result<ReloadInput<'_>,ConfigError> {
        let mut core=self.shared.core.lock().map_err(|_|ConfigError::Poisoned)?;
        let revision=self.revision();
        if core.closed {return Err(ConfigError::Closed);}
        let active=core.active.as_mut().filter(|a|a.payload.revision==revision).ok_or(ConfigError::Unsettled)?;
        if active.phase==ActivityPhase::Begun {return Err(ConfigError::AlreadyBegun);}
        if active.phase!=ActivityPhase::Reserved {return Err(ConfigError::Unsettled);}
        active.phase=ActivityPhase::Begun;drop(core);
        let payload=self.payload.as_ref().unwrap();Ok(ReloadInput {revision,bytes:&payload.bytes})
    }
    pub(crate) fn complete(mut self)->Result<(),ConfigError> {
        let mut core=self.shared.core.lock().map_err(|_|ConfigError::Poisoned)?;
        let revision=self.revision();
        let active=core.active.as_ref().filter(|a|a.payload.revision==revision).ok_or(ConfigError::Unsettled)?;
        if active.phase==ActivityPhase::Reserved {return Err(ConfigError::NotBegun);}
        if active.phase!=ActivityPhase::Begun {return Err(ConfigError::Unsettled);}
        core.completed_revision=Some(revision);
        // Destroy the lease's byte owner before freeing shared occupancy.
        self.payload.take();core.active.take();self.settled=true;Ok(())
    }
    /// Explicitly settle a known-not-started reservation after retirement. No
    /// input was exposed and the closed gate cannot admit its begin afterward.
    pub(crate) fn cancel_reserved(mut self)->Result<(),ConfigError> {
        let mut core=self.shared.core.lock().map_err(|_|ConfigError::Poisoned)?;
        let revision=self.revision();
        let active=core.active.as_ref().filter(|a|a.payload.revision==revision).ok_or(ConfigError::Unsettled)?;
        if active.phase==ActivityPhase::Begun {return Err(ConfigError::AlreadyBegun);}
        if active.phase!=ActivityPhase::Reserved||!core.closed {return Err(ConfigError::Unsettled);}
        self.payload.take();core.active.take();self.settled=true;Ok(())
    }
    pub(crate) fn fail(mut self,error:ConfigError) {self.mark_failed(error);self.settled=true;}
    fn mark_failed(&self,error:ConfigError) {
        let mut core=match self.shared.core.lock() {Ok(c)=>c,Err(e)=>e.into_inner()};
        core.first_fault.get_or_insert(error);core.closed=true;core.latest.take();
        if let Some(active)=core.active.as_mut().filter(|a|a.payload.revision==self.revision()) {active.phase=ActivityPhase::Failed;}
        drop(core);self.shared.wake.notify_all();
    }
}
impl Drop for ReloadActivity {fn drop(&mut self) {if !self.settled {self.mark_failed(ConfigError::Abandoned);}}}
fn run<S:ConfigSource>(shared:Arc<Shared>,startup:Arc<Mutex<Option<S>>>)->Exit<S> {
    let mut source=startup.lock().unwrap_or_else(|e|e.into_inner()).take().expect("single config source");
    let producer=ConfigProducer {shared:shared.clone()};
    let mut facts=SourceFacts {finished:false,closed:false};
    let outcome=catch_unwind(AssertUnwindSafe(||->Result<(),ConfigError> {
        loop {
            let mut core=shared.core.lock().map_err(|_|ConfigError::Poisoned)?;
            if core.closed {break;}
            core.sample_active=true;drop(core);
            let result=source.sample(&producer);
            let mut core=shared.core.lock().map_err(|_|ConfigError::Poisoned)?;
            core.sample_active=false;
            if let Err(error)=result {
                if !(error==ConfigError::Closed&&core.closed) {drop(core);return Err(error);}
            }
            if core.closed {break;}
            // Timeout schedules another sample, never proves stop completion.
            let (core,_)=shared.wake.wait_timeout_while(core,shared.limits.poll_interval,|c|!c.closed)
                .map_err(|_|ConfigError::Poisoned)?;
            drop(core);
        }
        facts=source.finish()?;
        if !facts.finished||!facts.closed {return Err(ConfigError::Finish);}
        Ok(())
    }));
    let panic=match outcome {
        Ok(Ok(()))=>None,
        Ok(Err(error))=>{shared.close(Some(error),false);None},
        Err(payload)=>{shared.close(Some(ConfigError::Panicked),false);Some(payload)},
    };
    let mut core=shared.core.lock().unwrap_or_else(|e|e.into_inner());
    core.sample_active=false;core.source_returned=true;drop(core);
    Exit {source,panic,facts}
}
impl<S:ConfigSource> ConfigOwner<S> {
    pub(crate) fn new(source:S,limits:ConfigLimits)->Self {Self::start(source,limits,false)}
    fn start(source:S,limits:ConfigLimits,fail_spawn:bool)->Self {
        let shared=Arc::new(Shared {core:Mutex::new(Core {closed:false,retired:false,lane_claimed:false,high_water:0,latest:None,active:None,
            sample_active:false,source_returned:false,first_fault:None,completed_revision:None}),wake:Condvar::new(),
            meter:Arc::new(Meter {bytes:AtomicUsize::new(0)}),limits});
        let startup=Arc::new(Mutex::new(Some(source)));let owned=startup.clone();let worker_shared=shared.clone();
        let spawned=if fail_spawn {Err(std::io::Error::other("injected config spawn failure"))}else{
            thread::Builder::new().name("rice-config-source".into()).spawn(move||run(worker_shared,owned))
        };
        let worker=match spawned {Ok(worker)=>Some(worker),Err(_)=>{shared.close(Some(ConfigError::Spawn),false);None}};
        Self {state:Some(Box::new(State {shared,startup,worker,returned:None,panic:None,joined:false,os_terminated:false}))}
    }
    fn state(&self)->&State<S> {self.state.as_ref().expect("config owner retained")}
    fn state_mut(&mut self)->&mut State<S> {self.state.as_mut().expect("config owner retained")}
    pub(crate) fn producer(&self)->ConfigProducer {ConfigProducer {shared:self.state().shared.clone()}}
    /// Irreversible single binding. The returned non-Clone token can be moved
    /// into exactly one reactor; shutdown/failure never reissues it.
    pub(crate) fn lane(&self)->Result<ConfigLane,ConfigError> {
        let shared=&self.state().shared;let mut core=shared.core.lock().map_err(|_|ConfigError::Poisoned)?;
        if core.closed {return Err(ConfigError::Closed);}
        if core.lane_claimed {return Err(ConfigError::AlreadyBound);}
        core.lane_claimed=true;Ok(ConfigLane {shared:shared.clone()})
    }
    pub(crate) fn retire(&self) {self.state().shared.close(None,true);}
    /// External original-budget expiry/unknown observation does not release
    /// the in-flight lease or infer activity/source success.
    pub(crate) fn fail(&self,error:ConfigError) {self.state().shared.close(Some(error),false);}
    pub(crate) fn take_latest(&self)->Result<Option<ReloadActivity>,ConfigError> {
        take_latest(&self.state().shared)
    }
    pub(crate) fn poll(&mut self)->ConfigFacts {self.state_mut().poll(false)}
    pub(crate) fn facts(&self)->ConfigFacts {self.state().facts()}
}
impl<S> State<S> {
    fn poll(&mut self,force_wait_failure:bool)->ConfigFacts {
        if let Some(worker)=self.worker.as_ref() {
            let wait=if force_wait_failure {Err(ConfigError::Wait)}else{
                match unsafe {WaitForSingleObjectEx(worker.as_raw_handle() as HANDLE,0,0)} {
                    WAIT_OBJECT_0=>Ok(true),WAIT_TIMEOUT=>Ok(false),_=>Err(ConfigError::Wait),
                }
            };
            match wait {
                Ok(true)=>{
                    self.os_terminated=true;
                    match self.worker.take().unwrap().join() {
                        Ok(exit)=>self.returned=Some(exit),
                        Err(payload)=>{self.panic=Some(payload);self.shared.close(Some(ConfigError::Panicked),false);},
                    }
                    self.joined=true;
                },
                Ok(false)=>{},Err(error)=>self.shared.close(Some(error),false),
            }
        }
        self.facts()
    }
    fn facts(&self)->ConfigFacts {
        let core=match self.shared.core.lock() {Ok(c)=>c,Err(e)=>e.into_inner()};
        let bytes=self.shared.meter.bytes.load(Ordering::Acquire);
        let source_finished=self.returned.as_ref().is_some_and(|exit|exit.facts.finished);
        let source_closed=self.returned.as_ref().is_some_and(|exit|exit.facts.closed);
        ConfigFacts {admission_closed:core.closed,retired:core.retired,high_water:core.high_water,
            latest_revision:core.latest.as_ref().map(|p|p.revision),active_revision:core.active.as_ref().map(|a|a.payload.revision),
            activity_phase:core.active.as_ref().map(|a|a.phase),retained_bytes:bytes,
            sample_active:core.sample_active,source_returned:core.source_returned,worker_held:self.worker.is_some(),
            os_terminated:self.os_terminated,joined:self.joined,source_finished,source_closed,
            source_held:self.worker.is_some()||self.returned.is_some()||self.startup.lock().unwrap_or_else(|e|e.into_inner()).is_some(),
            panic_retained:self.panic.is_some()||self.returned.as_ref().is_some_and(|exit|exit.panic.is_some()),
            first_fault:core.first_fault,completed_revision:core.completed_revision,
            config_settled:core.closed&&core.active.is_none()&&bytes==0&&self.os_terminated&&self.joined&&
                source_finished&&source_closed&&core.first_fault.is_none()}
    }
}
impl<S> Drop for ConfigOwner<S> {
    fn drop(&mut self) {
        if let Some(state)=self.state.take() {
            state.shared.close(None,true);
            // No timeout/detach/drop-as-success path; failed/incomplete owners
            // preserve source, original handle and active payload ownership.
            if !state.facts().config_settled {let _=Box::into_raw(state);}
        }
    }
}
#[cfg(test)]
#[path="config_owner_tests.rs"]
mod tests;
