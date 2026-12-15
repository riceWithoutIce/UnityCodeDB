// Rice-authored watch-generation ownership, MIT. Opt-in library component only.
#![allow(dead_code)]
pub(crate) mod events;
pub(crate) mod apply;
pub(crate) mod project;
pub(crate) mod business;
#[cfg(windows)]
pub(crate) mod reactor;
#[cfg(windows)]
pub(crate) mod windows;
use events::{Batch, EventQueue, Ingress, QueueControl, QueueError, QueueFacts, QueueLimits};
use std::sync::{Arc, Mutex};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Sample { pub ticks:i64, pub frequency:i64, pub domain:[u8;16] }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Cutoff { pub ticks:i64, pub frequency:i64, pub domain:[u8;16] }
/// Private trusted composition port. No wire time, caller-now or fallback clock.
pub(crate) trait Clock { fn read(&mut self)->Result<Sample,()>; }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Proof { Unbound, Pending, BeforeCutoff, Expired, Failed }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum OwnerFault {
    ClockUnavailable, ClockBinding, ClockRegressed, InvalidCutoff, ConflictingCutoff,
    Startup, Resource, RetirementRejected, Queue(QueueError), Poisoned, AlreadyStarted, Closed,
}
#[derive(Clone, Copy, Debug)]
pub(crate) struct ResourceFacts {
    pub thread_terminated:bool, pub joined:bool, pub resources_reclaimed:bool,
    pub wake_reclaimed:bool, pub pending_io:usize, pub callback_frames:usize,
    pub failed:bool, pub proof:Proof,
}
impl ResourceFacts {
    fn settled(self)->bool { self.thread_terminated && self.joined && self.resources_reclaimed &&
        self.wake_reclaimed && self.pending_io==0 && self.callback_frames==0 }
}
/// A resource retains its actual completion on poll timeout. Retirement errors
/// do not consume it. Stop has no join capability; join stays inside poll.
pub(crate) trait WatchResource {
    fn retire(&mut self,cutoff:Cutoff)->Result<(),()>;
    fn request_stop(&self);
    fn poll(&mut self)->ResourceFacts;
}
pub(crate) trait WatchFactory {
    type Resource:WatchResource;
    type Failure;
    fn create(&mut self,ingress:Ingress)->Result<Self::Resource,Self::Failure>;
}
struct SignalState { retirement:Option<Cutoff>, poisoned:bool }
struct Signals { state:Mutex<SignalState>, queue:QueueControl, binding:Sample }
/// Signals share the original owner's gate only. They cannot create, replace,
/// poll, drop, join or take resources. No independent service owner/registry.
#[derive(Clone)]
pub(crate) struct RetirementSignal(Arc<Signals>);
impl RetirementSignal {
    /// Same ingress gate, not another admission owner or a wire permission.
    pub(crate) fn admission_closed(&self)->bool {self.0.queue.facts().closed}
    pub(crate) fn retire(&self,cutoff:Cutoff)->Result<(),OwnerFault> {
        let binding=self.0.binding;
        if cutoff.ticks<2 || cutoff.frequency!=binding.frequency || cutoff.domain!=binding.domain {
            return Err(OwnerFault::InvalidCutoff);
        }
        let mut state=match self.0.state.lock() {
            Ok(state)=>state,
            Err(poison)=>{
                let mut state=poison.into_inner();state.poisoned=true;self.0.queue.close();
                return Err(OwnerFault::Poisoned);
            }
        };
        if let Some(original)=state.retirement {
            return if original==cutoff {Ok(())}else{Err(OwnerFault::ConflictingCutoff)};
        }
        state.retirement=Some(cutoff);
        // Gate closes before retire returns. In-flight reserved events remain
        // counted; no callback blocking or service-resource wait under this lock.
        self.0.queue.close();Ok(())
    }
    pub(crate) fn stop(&self) { self.0.queue.close(); }
}
#[derive(Clone, Copy, Debug)]
pub(crate) struct OwnerFacts {
    pub creation_attempted:bool, pub resource_held:bool, pub startup_failure_held:bool,
    pub admission_closed:bool, pub native:Option<ResourceFacts>, pub queue:QueueFacts,
    pub watcher_settled:bool, pub proof:Proof, pub first_fault:Option<OwnerFault>,
    pub active_revision:Option<u64>, pub latest_revision:Option<u64>,
}
struct State<F:WatchFactory,C:Clock> {
    factory:F,clock:C,binding:Sample,last_tick:i64,clock_failed:bool,
    signal:RetirementSignal,ingress:Option<Ingress>,queue:EventQueue,
    resource:Option<F::Resource>,startup_failure:Option<F::Failure>,creation_attempted:bool,
    retirement:Option<Cutoff>,retirement_forwarded:bool,proof:Proof,
    native:Option<ResourceFacts>,watcher_settled:bool,first_fault:Option<OwnerFault>,
    active_revision:Option<u64>,latest_revision:Option<u64>,
}
/// This NONCLONE component owns exactly one watch generation. A service owner
/// must hold it until settled and enforce one per project. No replacement API
/// exists here, even after failure/expiry or a config revision change.
#[must_use="Retain the generation owner through real completion and event settlement"]
pub(crate) struct GenerationOwner<F:WatchFactory,C:Clock> { state:Option<Box<State<F,C>>> }
impl<F:WatchFactory,C:Clock> GenerationOwner<F,C> {
    pub(crate) fn new(factory:F,mut clock:C,limits:QueueLimits)->Result<Self,OwnerFault> {
        let binding=clock.read().map_err(|_|OwnerFault::ClockUnavailable)?;
        if binding.ticks<0 || binding.frequency<=0 {return Err(OwnerFault::ClockUnavailable);}
        let (ingress,queue,control)=events::queue(limits).map_err(OwnerFault::Queue)?;
        let signal=RetirementSignal(Arc::new(Signals { queue:control,binding,
            state:Mutex::new(SignalState {retirement:None,poisoned:false}) }));
        Ok(Self {state:Some(Box::new(State { factory,clock,binding,last_tick:binding.ticks,clock_failed:false,
            signal,ingress:Some(ingress),queue,resource:None,startup_failure:None,creation_attempted:false,
            retirement:None,retirement_forwarded:false,proof:Proof::Unbound,native:None,
            watcher_settled:false,first_fault:None,active_revision:None,latest_revision:None }))})
    }
    fn state(&self)->&State<F,C> {self.state.as_ref().expect("generation state retained")}
    fn state_mut(&mut self)->&mut State<F,C> {self.state.as_mut().expect("generation state retained")}
    pub(crate) fn signal(&self)->RetirementSignal {self.state().signal.clone()}
    /// Nonblocking stop forwarding, including abnormal retaining owners that
    /// will no longer poll. Does not join, replace or release original resources.
    pub(crate) fn stop(&self) {
        let state=self.state();state.signal.stop();
        if let Some(resource)=&state.resource {resource.request_stop();}
    }
    pub(crate) fn start(&mut self,revision:u64)->Result<(),OwnerFault> {self.state_mut().start(revision)}
    pub(crate) fn request_revision(&mut self,revision:u64) {
        // One bounded coalescing marker, no queued generation or automatic spawn.
        let state=self.state_mut();
        state.latest_revision=Some(state.latest_revision.map_or(revision,|old|old.max(revision)));
    }
    pub(crate) fn retire(&mut self,cutoff:Cutoff)->Result<(),OwnerFault> {
        self.state().signal.retire(cutoff)?;self.state_mut().sync_stop();Ok(())
    }
    pub(crate) fn take_batch(&mut self)->Result<Option<Batch>,OwnerFault> {
        let state=self.state_mut();state.sync_stop();
        if state.signal.0.queue.facts().closed {return Err(OwnerFault::Closed);}
        state.queue.take_batch().map_err(OwnerFault::Queue)
    }
    pub(crate) fn poll(&mut self)->OwnerFacts {self.state_mut().poll()}
    pub(crate) fn facts(&self)->OwnerFacts {self.state().facts()}
    /// Worker dispatch preflight on the original clock/gate; final concurrent
    /// admission observation is made immediately before the synchronous call.
    pub(crate) fn apply_admission_open(&mut self)->bool {
        let state=self.state_mut();state.sync_stop();state.now();state.sync_stop();
        !state.signal.0.queue.facts().closed && state.first_fault.is_none()
    }
}
impl<F:WatchFactory,C:Clock> Drop for GenerationOwner<F,C> {
    fn drop(&mut self) {
        if let Some(state)=self.state.take() {
            // Normal service owner keeps this object. An accidental premature
            // Drop must not detach a native thread, lose partial creation or
            // release occupied generation capacity. Never a poll-timeout path.
            if !state.watcher_settled && state.creation_attempted {
                state.signal.stop();
                if let Some(resource)=&state.resource {resource.request_stop();}
                let _=Box::into_raw(state);
            }
        }
    }
}
impl<F:WatchFactory,C:Clock> State<F,C> {
    fn fail(&mut self,fault:OwnerFault) {
        self.first_fault.get_or_insert(fault);
        if self.proof!=Proof::Expired {self.proof=Proof::Failed;}
        self.signal.stop();
    }
    fn now(&mut self)->Option<i64> {
        if self.clock_failed {return None;}
        let sample=match self.clock.read() {
            Ok(sample)=>sample,Err(())=>{self.clock_failed=true;self.fail(OwnerFault::ClockUnavailable);return None;}
        };
        let fault=if sample.ticks<0 || sample.frequency<=0 {Some(OwnerFault::ClockUnavailable)}
            else if sample.frequency!=self.binding.frequency || sample.domain!=self.binding.domain {Some(OwnerFault::ClockBinding)}
            else if sample.ticks<self.last_tick {Some(OwnerFault::ClockRegressed)}else{None};
        if let Some(fault)=fault {self.clock_failed=true;self.fail(fault);return None;}
        self.last_tick=sample.ticks;
        if self.retirement.is_some_and(|d|sample.ticks>=d.ticks-1) && self.proof==Proof::Pending {
            self.proof=Proof::Expired;self.signal.stop();
        }
        Some(sample.ticks)
    }
    fn start(&mut self,revision:u64)->Result<(),OwnerFault> {
        self.sync_stop();
        if self.creation_attempted {return Err(OwnerFault::AlreadyStarted);}
        if self.signal.0.queue.facts().closed {return Err(OwnerFault::Closed);}
        if self.now().is_none() {return Err(self.first_fault.unwrap_or(OwnerFault::ClockUnavailable));}
        // Reserve generation BEFORE calling any factory/native spawn. A shared
        // retirement may arrive during this call but cannot admit another create.
        self.creation_attempted=true;self.active_revision=Some(revision);
        self.latest_revision=Some(self.latest_revision.map_or(revision,|old|old.max(revision)));
        let ingress=self.ingress.take().ok_or(OwnerFault::AlreadyStarted)?;
        match self.factory.create(ingress) {
            Ok(resource)=>self.resource=Some(resource),
            Err(failure)=>{self.startup_failure=Some(failure);self.fail(OwnerFault::Startup);}
        }
        self.sync_stop();
        if self.startup_failure.is_some() {Err(OwnerFault::Startup)}else{Ok(())}
    }
    fn sync_stop(&mut self) {
        let (retirement,poisoned)=match self.signal.0.state.lock() {
            Ok(state)=>(state.retirement,state.poisoned),
            Err(poison)=>{let state=poison.into_inner();(state.retirement,true)},
        };
        if poisoned {self.fail(OwnerFault::Poisoned);}
        if let Some(fault)=self.signal.0.queue.facts().fault {self.fail(OwnerFault::Queue(fault));}
        if let Some(cutoff)=retirement {
            if self.retirement.is_none() {
                self.retirement=Some(cutoff);
                if self.first_fault.is_none() && self.proof==Proof::Unbound {self.proof=Proof::Pending;}
            }
            if !self.retirement_forwarded {
                if let Some(resource)=&mut self.resource {
                    // Mark once BEFORE call. Failure never triggers retries or
                    // a refreshed native cutoff, and resource stays held.
                    self.retirement_forwarded=true;
                    if resource.retire(cutoff).is_err() {self.fail(OwnerFault::RetirementRejected);}
                }
            }
        }
        if self.signal.0.queue.facts().closed {
            if let Some(resource)=&self.resource {resource.request_stop();}
        }
    }
    fn poll(&mut self)->OwnerFacts {
        self.sync_stop();
        if !self.watcher_settled {
            self.now();self.sync_stop();
            if let Some(resource)=&mut self.resource {
                let facts=resource.poll();self.native=Some(facts);
                if facts.failed {self.fail(OwnerFault::Resource);}
            }
            // No manager/index/log/business lock exists in this component. Once
            // admission closes, raw unprocessed events are discarded in bounded
            // drains; an admitted external batch stays charged until completion.
            if self.signal.0.queue.facts().closed {
                if let Err(error)=self.queue.discard_closed() {self.fail(OwnerFault::Queue(error));}
            }
            self.sync_stop();self.now();
            let queue=self.signal.0.queue.facts();
            let native_settled=self.native.is_some_and(ResourceFacts::settled);
            let never_started=!self.creation_attempted;
            self.watcher_settled=queue.closed && queue.retained_count==0 && queue.retained_bytes==0 &&
                !queue.batch_active && (native_settled || never_started);
            if self.watcher_settled && self.proof==Proof::Pending {
                // Watcher facts only. Resource timing must agree with original D;
                // no bool here can assert business or writer completion.
                if never_started || self.native.is_some_and(|f|f.proof==Proof::BeforeCutoff) {
                    self.proof=Proof::BeforeCutoff;
                } else {self.fail(OwnerFault::Resource);}
            }
        }
        self.facts()
    }
    fn facts(&self)->OwnerFacts {
        let queue=self.signal.0.queue.facts();
        OwnerFacts {creation_attempted:self.creation_attempted,resource_held:self.resource.is_some(),
            startup_failure_held:self.startup_failure.is_some(),admission_closed:queue.closed,
            native:self.native,queue,watcher_settled:self.watcher_settled,proof:self.proof,
            first_fault:self.first_fault,active_revision:self.active_revision,latest_revision:self.latest_revision}
    }
}

#[cfg(test)]
#[path="controlled_watch_tests.rs"]
mod tests;
