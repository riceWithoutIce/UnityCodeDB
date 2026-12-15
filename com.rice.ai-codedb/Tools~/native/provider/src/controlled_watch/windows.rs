// Rice-authored opt-in Windows composition, MIT. Not selected by upstream main.
use super::*;
use super::events::{PushOutcome, QueueLimits};
use crate::qpc::QpcClock;

// Same overlay sources as the qualified native fixture. Keep native/ directory
// layout in build copies; do not clone/fork the unsafe implementation here.
#[path="../../../notify-patch/controlled_core.rs"]
mod controlled_core;
#[path="../../../notify-patch/controlled_shell.rs"]
mod controlled_shell;
#[path="../../../notify-patch/controlled_windows.rs"]
mod controlled_windows;
use controlled_core::{ClockPort,EventSink,EventView,Limits,OwnerDeadline,Timing};
use controlled_shell::{Completion,CompletionTiming,Operation,ShellFault,ShellPolicy,StartFailure};
use controlled_windows::{WindowsJoin,WindowsWait};

pub(crate) struct RawClock { raw:QpcClock, domain:[u8;16] }
impl RawClock {
    fn open(domain:[u8;16])->Result<Self,()> {Ok(Self {raw:QpcClock::open().map_err(|_|())?,domain})}
}
impl Clock for RawClock {
    fn read(&mut self)->Result<Sample,()> {
        let sample=self.raw.read().map_err(|_|())?;
        Ok(Sample {ticks:sample.ticks,frequency:sample.frequency,domain:self.domain})
    }
}
impl ClockPort for RawClock {
    fn read(&mut self)->Result<controlled_core::Sample,()> {
        let sample=Clock::read(self)?;
        Ok(controlled_core::Sample {ticks:sample.ticks,frequency:sample.frequency,domain:sample.domain})
    }
}
struct CallbackIngress(Ingress);
impl EventSink for CallbackIngress {
    fn try_deliver(&mut self,event:EventView<'_>)->Result<(),()> {
        match self.0.push(event.root,event.action,event.relative_utf16_le) {
            Ok(PushOutcome::Accepted|PushOutcome::Closed)=>Ok(()),
            Err(_)=>Err(()), // sticky queue fault; original core closes all producers
        }
    }
}
/// No independent service_quiesced field. Owns actual operation/completion pair.
pub(crate) struct WindowsResource {
    operation:Operation<WindowsWait>,
    completion:Completion<WindowsJoin,RawClock,WindowsWait>,
}
impl WatchResource for WindowsResource {
    fn retire(&mut self,cutoff:Cutoff)->Result<(),()> {
        self.completion.retire(OwnerDeadline {ticks:cutoff.ticks,frequency:cutoff.frequency,domain:cutoff.domain}).map_err(|_|())
    }
    fn request_stop(&self) {self.operation.request_stop();}
    fn poll(&mut self)->ResourceFacts {
        let facts=self.completion.poll();
        let outcome=facts.outcome;
        let failed=facts.first_fault.is_some() || facts.panic_retained || outcome.is_some_and(|o|
            o.first_shell_fault.is_some() || o.resources.first_fault.is_some() ||
            o.resources.panic_retained || o.resources.command_unknown);
        let proof=if failed {Proof::Failed}else{match facts.timing {
            CompletionTiming::Unbound=>Proof::Unbound,
            CompletionTiming::Pending=>Proof::Pending,
            CompletionTiming::Expired=>Proof::Expired,
            CompletionTiming::ClockFailed=>Proof::Failed,
            CompletionTiming::BeforeCutoff=>if outcome.is_some_and(|o|o.resources.timing==Timing::ResourcesBeforeCutoff) {
                Proof::BeforeCutoff
            }else{Proof::Failed},
        }};
        ResourceFacts {thread_terminated:facts.thread_terminated,joined:facts.joined,
            resources_reclaimed:outcome.is_some_and(|o|o.resources.resources_reclaimed),
            wake_reclaimed:outcome.is_some_and(|o|o.wake_reclaimed),
            pending_io:outcome.map_or(usize::MAX,|o|o.resources.pending_io),
            callback_frames:outcome.map_or(usize::MAX,|o|o.resources.callback_frames),failed,proof}
    }
}
pub(crate) struct NativeLimits {
    pub max_watch_slots:usize,pub max_path_utf16_units:usize,
    pub max_retained_path_utf16_units:usize,pub max_command_payload_bytes:usize,
    pub command_wait_ticks:i64,pub poll_milliseconds:u32,pub queue:QueueLimits,
}
pub(crate) struct WindowsFactory {
    roots:Vec<Vec<u16>>,recursive:bool,limits:Limits,policy:ShellPolicy,domain:[u8;16],
}
impl WatchFactory for WindowsFactory {
    type Resource=WindowsResource;
    type Failure=StartFailure<WindowsWait>;
    fn create(&mut self,ingress:Ingress)->Result<Self::Resource,Self::Failure> {
        let server=RawClock::open(self.domain).map_err(|_|ShellFault::Core(controlled_core::Fault::ClockUnavailable))?;
        let owner=RawClock::open(self.domain).map_err(|_|ShellFault::Core(controlled_core::Fault::ClockUnavailable))?;
        let roots=self.roots.iter().map(Vec::as_slice).collect::<Vec<_>>();
        let (operation,completion)=controlled_windows::create(&roots,self.recursive,self.limits,self.policy,server,owner,CallbackIngress(ingress))?;
        Ok(WindowsResource {operation,completion})
    }
}
#[derive(Clone, Copy, Debug)]
pub(crate) enum SetupError {Clock,Limits,Native(ShellFault)}
/// Called only by the eventual unique service owner, with a trusted same-process
/// domain already selected there. This authenticates no wire/QPC boot identity.
/// All paths and exact limits are prevalidated before native resource creation.
/// Merely constructing the owner opens no watcher or thread.
pub(crate) fn owner(roots:&[&[u16]],recursive:bool,domain:[u8;16],limits:NativeLimits)
    ->Result<GenerationOwner<WindowsFactory,RawClock>,SetupError> {
    let core_limits=Limits {max_watch_slots:limits.max_watch_slots,max_path_utf16_units:limits.max_path_utf16_units,
        max_retained_path_utf16_units:limits.max_retained_path_utf16_units,max_command_payload_bytes:limits.max_command_payload_bytes,
        max_event_count:limits.queue.max_count,max_event_payload_bytes:limits.queue.max_bytes,
        max_single_event_payload_bytes:limits.queue.max_single_bytes,command_wait_ticks:limits.command_wait_ticks};
    let policy=ShellPolicy {poll_milliseconds:limits.poll_milliseconds};
    controlled_windows::preflight(roots,core_limits,policy).map_err(SetupError::Native)?;
    let clock=RawClock::open(domain).map_err(|_|SetupError::Clock)?;
    GenerationOwner::new(WindowsFactory {roots:roots.iter().map(|p|p.to_vec()).collect(),recursive,
        limits:core_limits,policy,domain},clock,limits.queue).map_err(|_|SetupError::Limits)
}
