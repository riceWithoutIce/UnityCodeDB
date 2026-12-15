// Rice-authored Windows completion-routine shell, MIT. Internal, opt-in only.
#![allow(dead_code)]
use super::controlled_core::*;
use std::any::Any;
use std::cell::{Cell, UnsafeCell};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, Mutex, MutexGuard};
use std::sync::atomic::{AtomicBool, Ordering};
use windows_sys::Win32::System::IO::OVERLAPPED;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ShellFault {
    Core(Fault), Policy, Wake(u32), Wait(u32), UnexpectedWait(u32),
    CloseWake(u32), Poisoned, RouteOccupied, ThreadWait(u32), ThreadPanicked,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum WaitResult { Signaled, IoCompletion, Timeout }

/// Sealed trusted OS seam. All methods must be nonpanicking; wait is the only
/// alertable entry, and must run on the same server thread as submit/cancel.
pub(crate) trait WaitPort: Clone + Send + Sync + 'static {
    fn open_wake(&self) -> Result<usize, u32>;
    fn wake(&self, handle: usize) -> Result<(), u32>;
    fn close_wake(&self, handle: usize) -> Result<(), u32>;
    fn wait(&self, handle: usize, milliseconds: u32) -> Result<WaitResult, ShellFault>;
}

#[derive(Clone, Copy)]
pub(crate) struct ShellPolicy { pub poll_milliseconds: u32 }
impl ShellPolicy {
    pub(crate) fn validate(self) -> Result<Self, ShellFault> {
        // Finite polling makes a failed wake observable without resetting D.
        if self.poll_milliseconds == 0 || self.poll_milliseconds == u32::MAX {
            Err(ShellFault::Policy)
        } else { Ok(self) }
    }
}

struct Signals {
    wake: Option<usize>, wake_posted: bool, wake_close_attempted: bool, exited: bool,
    stop: bool, retirement: Option<OwnerDeadline>, first_fault: Option<ShellFault>,
}
pub(crate) struct Control<W: WaitPort> {
    wait: W, signals: Mutex<Signals>, stopping: AtomicBool,
}
impl<W: WaitPort> Control<W> {
    pub(crate) fn new(wait: W) -> Result<Arc<Self>, ShellFault> {
        let wake = wait.open_wake().map_err(ShellFault::Wake)?;
        Ok(Arc::new(Self { wait, stopping: AtomicBool::new(false), signals: Mutex::new(Signals {
            wake: Some(wake), wake_posted: false, wake_close_attempted: false, exited: false,
            stop: false, retirement: None, first_fault: None,
        }) }))
    }
    fn lock(&self) -> MutexGuard<'_, Signals> {
        match self.signals.lock() {
            Ok(guard) => guard,
            Err(poison) => {
                let mut guard = poison.into_inner();
                guard.first_fault.get_or_insert(ShellFault::Poisoned);
                self.stopping.store(true, Ordering::Release);
                guard.stop = true; guard
            }
        }
    }
    fn signal_locked(&self, signals: &mut Signals) {
        // The lock covers ReleaseSemaphore AND CloseHandle. Only the server
        // closes, outside wait. Late operation Drop cannot wake a closed handle.
        if !signals.exited && !signals.wake_posted {
            if let Some(handle) = signals.wake {
                match self.wait.wake(handle) {
                    Ok(()) => signals.wake_posted = true,
                    Err(code) => { signals.first_fault.get_or_insert(ShellFault::Wake(code)); }
                }
            }
        }
    }
    pub(crate) fn stop(&self) {
        self.stopping.store(true, Ordering::Release);
        let mut signals = self.lock();
        if !signals.stop { signals.stop = true; self.signal_locked(&mut signals); }
    }
    /// Private owner input, not wire proof. Completion validates binding first.
    pub(crate) fn retire(&self, deadline: OwnerDeadline) -> Result<(), Fault> {
        let mut signals = self.lock();
        if let Some(original) = signals.retirement {
            return if original == deadline { Ok(()) } else { Err(Fault::DeadlineConflict) };
        }
        if signals.exited { return Err(Fault::Stopping); }
        self.stopping.store(true, Ordering::Release);
        signals.retirement = Some(deadline); signals.stop = true;
        self.signal_locked(&mut signals); Ok(())
    }
    fn fault(&self, fault: ShellFault) {
        self.stopping.store(true, Ordering::Release);
        let mut signals = self.lock(); signals.first_fault.get_or_insert(fault); signals.stop = true;
    }
    fn snapshot(&self) -> (bool, Option<OwnerDeadline>, Option<ShellFault>) {
        let signals = self.lock(); (signals.stop, signals.retirement, signals.first_fault)
    }
    fn handle(&self) -> Option<usize> { self.lock().wake }
    fn retains_native_ownership(&self) -> bool { self.lock().wake.is_some() }
    fn consumed_wake(&self) { self.lock().wake_posted = false; }
    /// Called by the server after all waits/callbacks. Also used on spawn failure
    /// before any server exists. Unknown close retains ownership, without retry.
    pub(crate) fn finish(&self) -> (bool, Option<ShellFault>) {
        let mut signals = self.lock(); signals.exited = true;
        if !signals.wake_close_attempted {
            signals.wake_close_attempted = true;
            if let Some(handle) = signals.wake {
                match self.wait.close_wake(handle) {
                    Ok(()) => signals.wake = None,
                    Err(code) => { signals.first_fault.get_or_insert(ShellFault::CloseWake(code)); }
                }
            }
        }
        (signals.wake.is_none(), signals.first_fault)
    }
}

/// Operation end has no join capability. Only one operation end is constructed.
pub(crate) struct Operation<W: WaitPort> { pub(super) control: Arc<Control<W>> }
impl<W: WaitPort> Operation<W> {
    pub(crate) fn request_stop(&self) { self.control.stop(); }
}
impl<W: WaitPort> Drop for Operation<W> { fn drop(&mut self) { self.control.stop(); } }

/// Spawn failure keeps any unknown-close wake owner available to the caller.
pub(crate) struct StartFailure<W: WaitPort> {
    pub fault: ShellFault, retained_control: Option<Arc<Control<W>>>,
}
impl<W: WaitPort> From<ShellFault> for StartFailure<W> {
    fn from(fault: ShellFault) -> Self { Self { fault, retained_control: None } }
}
impl<W: WaitPort> Drop for StartFailure<W> {
    fn drop(&mut self) {
        if let Some(control) = self.retained_control.take() {
            // Same abnormal ownership-contract fallback as Completion Drop.
            // No thread exists, but an unknown-close handle must not be retried.
            std::mem::forget(control);
        }
    }
}

pub(crate) fn finish_spawn<J: JoinPort, C: ClockPort, W: WaitPort>(
    spawned: Result<J,u32>, control: Arc<Control<W>>, clock: C, binding: Sample,
) -> Result<(Operation<W>, Completion<J,C,W>), StartFailure<W>> {
    match spawned {
        Ok(join) => Ok((Operation { control: control.clone() }, Completion::new(join, control, clock, binding))),
        Err(code) => {
            let (reclaimed, fault) = control.finish();
            Err(StartFailure { fault: fault.unwrap_or(ShellFault::ThreadWait(code)),
                retained_control: if reclaimed { None } else { Some(control) } })
        }
    }
}

// A destructor-free TLS cell is accessed only on the server thread. A stable
// boxed Core is registered for precisely its pending/callback lifetime. No &mut
// Core/reference to a Core field survives entry to alertable wait.
#[derive(Clone, Copy)]
struct Route {
    data: *mut (), stop: *const AtomicBool,
    invoke: unsafe fn(*mut (), *const AtomicBool, u32, u32, *mut OVERLAPPED),
}
thread_local! {
    static ROUTE: Cell<Option<Route>> = const { Cell::new(None) };
    static IN_CALLBACK: Cell<bool> = const { Cell::new(false) };
}
struct RouteGuard;
impl RouteGuard {
    fn install<P: OsPort, C: ClockPort, S: EventSink>(core: *mut Core<P,C,S>, stop: &AtomicBool) -> Result<Self, ShellFault> {
        ROUTE.with(|slot| {
            if slot.get().is_some() { return Err(ShellFault::RouteOccupied); }
            slot.set(Some(Route { data: core.cast(), stop, invoke: invoke::<P,C,S> })); Ok(Self)
        })
    }
}
impl Drop for RouteGuard { fn drop(&mut self) { ROUTE.with(|slot| slot.set(None)); } }

unsafe fn invoke<P: OsPort, C: ClockPort, S: EventSink>(data: *mut (), stop: *const AtomicBool, code: u32, bytes: u32, op: *mut OVERLAPPED) {
    // SAFETY: sealed port supplies only actual completions on this thread.
    // RouteGuard/core lifetime and callback-external wait eliminate aliasing.
    let core = unsafe { &mut *data.cast::<Core<P,C,S>>() };
    let result = catch_unwind(AssertUnwindSafe(|| {
        // Observe the shared retirement gate in EVERY APC, including multiple
        // callbacks delivered before the same alertable wait returns. No mutex
        // or caller clock is needed. A submission already admitted before this
        // stop observation remains in-flight and must still drain normally.
        if unsafe { &*stop }.load(Ordering::Acquire) { core.request_stop(); }
        match unsafe { core.begin_callback(op) } {
            Ok(lease) => core.complete_callback(lease, code, bytes as usize),
            Err(_) => core.request_stop(),
        }
    }));
    if let Err(payload) = result { core.retain_boundary_panic(payload); }
}

/// No allocation/locking/payload formatting or arbitrary destructor in the thunk.
/// A nested APC cannot occur with the sealed port/nonalertable sink contract.
pub(crate) unsafe extern "system" fn completion_routine(code: u32, bytes: u32, op: *mut OVERLAPPED) {
    IN_CALLBACK.with(|entered| {
        if entered.replace(true) { return; } // retain pending ownership on contract violation
        ROUTE.with(|slot| {
            if let Some(route) = slot.get() {
                unsafe { (route.invoke)(route.data, route.stop, code, bytes, op); }
            }
        });
        entered.set(false);
    });
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct ServerOutcome {
    pub resources: ResourceFacts, pub wake_reclaimed: bool,
    pub first_shell_fault: Option<ShellFault>,
}

/// Fixed roots are prevalidated and copied by the creator before native open.
/// This slice intentionally has no mutable watch/configure command API. It does
/// not replace the legacy Watcher trait or claim ordinary-command integration.
pub(crate) fn run_server<P: OsPort, C: ClockPort, S: EventSink, W: WaitPort>(
    core: Box<Core<P,C,S>>, roots: Vec<Vec<u16>>, control: Arc<Control<W>>, policy: ShellPolicy,
) -> ServerOutcome {
    // UnsafeCell is the stable interior-mutability owner. Both server and APC
    // borrow through this raw pointer in disjoint, nonalertable scopes only.
    // No &mut Core is retained/created by the outer owner across native wait.
    let storage = Box::new(UnsafeCell::new(*core));
    let core_ptr = storage.get();
    let route = match RouteGuard::install(core_ptr, &control.stopping) {
        Ok(route) => Some(route),
        Err(fault) => { control.fault(fault); None }
    };
    // No Rust exception may unwind the server while OS requests still own memory.
    // Only bounded trusted operations occur outside this catch; native wait cannot
    // unwind. First panic stops/retires and is retained by the stable core.
    for root in roots {
        let result = catch_unwind(AssertUnwindSafe(|| {
            let core = unsafe { &mut *core_ptr };
            let (stop, retirement, _) = control.snapshot();
            if let Some(deadline) = retirement { let _ = core.retire(deadline); }
            if stop { core.request_stop(); return; }
            if let Err(fault) = core.add_watch(&root) { control.fault(ShellFault::Core(fault)); }
        }));
        if let Err(payload) = result { unsafe { &mut *core_ptr }.retain_boundary_panic(payload); control.stop(); }
        if control.snapshot().0 { break; }
    }
    loop {
        let result = catch_unwind(AssertUnwindSafe(|| {
            let core = unsafe { &mut *core_ptr };
            let (stop, retirement, _) = control.snapshot();
            if let Some(deadline) = retirement {
                if let Err(fault) = core.retire(deadline) { control.fault(ShellFault::Core(fault)); }
            }
            if stop { core.request_stop(); }
            core.server_step();
        }));
        if let Err(payload) = result { unsafe { &mut *core_ptr }.retain_boundary_panic(payload); control.stop(); }
        let facts = unsafe { &*core_ptr }.facts();
        if facts.first_fault.is_some() { control.stop(); }
        if control.snapshot().0 && facts.resources_reclaimed { break; }
        let Some(handle) = control.handle() else { control.fault(ShellFault::Policy); continue; };
        // No core borrow crosses this call. APC runs synchronously inside wait,
        // then returns fully through extern system before next server_step.
        match control.wait.wait(handle, policy.poll_milliseconds) {
            Ok(WaitResult::Signaled) => control.consumed_wake(),
            Ok(WaitResult::IoCompletion | WaitResult::Timeout) => {},
            Err(fault) => {
                control.fault(fault);
                // Failed wake wait is not retried. Keep the same thread alive and
                // use its independent alertable sleep to drain existing APCs.
                // The Windows port implements this recovery inside wait below.
            }
        }
    }
    drop(route); // pending=frames=0, no future APC can reference core
    let resources = unsafe { &*core_ptr }.facts();
    let (wake_reclaimed, first_shell_fault) = control.finish();
    ServerOutcome { resources, wake_reclaimed, first_shell_fault }
}

/// Actual OS termination must be observed before consume_join. is_finished and
/// server-return messages are deliberately absent from this seam.
pub(crate) trait JoinPort {
    fn terminated(&self) -> Result<bool, ShellFault>;
    fn consume_join(self) -> Result<ServerOutcome, Box<dyn Any + Send>>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CompletionTiming { Unbound, Pending, BeforeCutoff, Expired, ClockFailed }
#[must_use = "The service-generation owner must retain completion until joined"]
pub(crate) struct Completion<J: JoinPort, C: ClockPort, W: WaitPort> {
    state: Option<Box<CompletionState<J,C,W>>>,
}
struct CompletionState<J: JoinPort, C: ClockPort, W: WaitPort> {
    join: Option<J>, control: Arc<Control<W>>, clock: C, binding: Sample, last_tick: i64,
    retirement: Option<OwnerDeadline>, timing: CompletionTiming,
    outcome: Option<ServerOutcome>, panic: Option<Box<dyn Any + Send>>,
    first_fault: Option<ShellFault>, terminated: bool,
}
#[derive(Clone, Copy, Debug)]
pub(crate) struct CompletionFacts {
    pub thread_terminated: bool, pub joined: bool, pub timing: CompletionTiming,
    pub outcome: Option<ServerOutcome>, pub first_fault: Option<ShellFault>, pub panic_retained: bool,
}
impl<J: JoinPort, C: ClockPort, W: WaitPort> Completion<J,C,W> {
    pub(crate) fn new(join: J, control: Arc<Control<W>>, clock: C, binding: Sample) -> Self {
        Self { state: Some(Box::new(CompletionState { join: Some(join), control, clock, binding, last_tick: binding.ticks,
            retirement: None, timing: CompletionTiming::Unbound, outcome: None,
            panic: None, first_fault: None, terminated: false })) }
    }
    pub(crate) fn retire(&mut self, deadline: OwnerDeadline) -> Result<(), Fault> {
        self.state.as_mut().expect("completion state retained").retire(deadline)
    }
    pub(crate) fn poll(&mut self) -> CompletionFacts {
        self.state.as_mut().expect("completion state retained").poll()
    }
    pub(crate) fn facts(&self) -> CompletionFacts {
        self.state.as_ref().expect("completion state retained").facts()
    }
}
impl<J: JoinPort, C: ClockPort, W: WaitPort> Drop for Completion<J,C,W> {
    fn drop(&mut self) {
        if let Some(state) = self.state.take() {
            if state.join.is_some() || state.control.retains_native_ownership() {
                state.control.stop();
                // Premature Drop OR terminal unknown-close ownership, NEVER a
                // normal poll timeout. A joined thread alone cannot release an
                // unreclaimed wake handle's terminal ownership record.
                // Retain the already boxed entire bundle including actual join,
                // control/wake ownership and arbitrary payloads. No detach,
                // unknown join, hidden thread or fabricated successful disposal.
                // The service owner must prevent this path and new generations;
                // until that anchor exists this remains internal/unqualified.
                let _ = Box::into_raw(state);
            }
        }
    }
}
impl<J: JoinPort, C: ClockPort, W: WaitPort> CompletionState<J,C,W> {
    pub(crate) fn retire(&mut self, deadline: OwnerDeadline) -> Result<(), Fault> {
        if let Some(original) = self.retirement {
            return if original == deadline { Ok(()) } else { Err(Fault::DeadlineConflict) };
        }
        if deadline.ticks < 2 || deadline.frequency != self.binding.frequency || deadline.domain != self.binding.domain {
            return Err(Fault::DeadlineInvalid);
        }
        self.control.retire(deadline)?;
        self.retirement = Some(deadline);
        if self.timing != CompletionTiming::ClockFailed { self.timing = CompletionTiming::Pending; }
        self.observe_clock(); Ok(())
    }
    fn observe_clock(&mut self) {
        if matches!(self.timing, CompletionTiming::ClockFailed | CompletionTiming::Expired | CompletionTiming::BeforeCutoff) { return; }
        let result = catch_unwind(AssertUnwindSafe(|| self.clock.read()));
        let fault = match result {
            Ok(Ok(sample)) => {
                if sample.ticks < 0 || sample.frequency <= 0 { Some(Fault::ClockUnavailable) }
                else if sample.frequency != self.binding.frequency || sample.domain != self.binding.domain { Some(Fault::ClockBinding) }
                else if sample.ticks < self.last_tick { Some(Fault::ClockRegressed) }
                else {
                    self.last_tick = sample.ticks;
                    if self.retirement.is_some_and(|d| sample.ticks >= d.ticks - 1) { self.timing = CompletionTiming::Expired; }
                    None
                }
            },
            Ok(Err(())) => Some(Fault::ClockUnavailable),
            Err(payload) => {
                if self.panic.is_none() { self.panic = Some(payload); } else { std::mem::forget(payload); }
                Some(Fault::BoundaryPanic)
            }
        };
        if let Some(fault) = fault {
            self.first_fault.get_or_insert(ShellFault::Core(fault));
            self.timing = CompletionTiming::ClockFailed; self.control.stop();
        }
    }
    /// Nonblocking observe. On timeout/error retain exactly the same join owner.
    /// join occurs only after Windows reports real thread termination, and both
    /// sides of join re-read the same original deadline. No hard realtime claim.
    pub(crate) fn poll(&mut self) -> CompletionFacts {
        self.observe_clock();
        if let Some(join) = &self.join {
            match join.terminated() {
                Ok(false) => {},
                Err(fault) => { self.first_fault.get_or_insert(fault); self.control.stop(); },
                Ok(true) => {
                    self.terminated = true; self.observe_clock();
                    if let Some(join) = self.join.take() {
                        match join.consume_join() {
                            Ok(outcome) => self.outcome = Some(outcome),
                            Err(payload) => {
                                self.first_fault.get_or_insert(ShellFault::ThreadPanicked);
                                if self.panic.is_none() { self.panic = Some(payload); } else { std::mem::forget(payload); }
                            }
                        }
                    }
                    self.observe_clock();
                    if self.timing == CompletionTiming::Pending { self.timing = CompletionTiming::BeforeCutoff; }
                }
            }
        }
        self.facts()
    }
    pub(crate) fn facts(&self) -> CompletionFacts {
        CompletionFacts { thread_terminated: self.terminated, joined: self.join.is_none(),
            timing: self.timing, outcome: self.outcome, first_fault: self.first_fault,
            panic_retained: self.panic.is_some() }
    }
}

#[cfg(test)]
#[path = "controlled_shell_tests.rs"]
mod tests;
