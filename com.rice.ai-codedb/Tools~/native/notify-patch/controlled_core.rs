// Rice-authored internal notify8.2.0 overlay, MIT.
#![allow(dead_code)] // Internal overlay is intentionally not selected by legacy APIs.
use std::any::Any;
use std::mem::{align_of, offset_of, size_of};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::ptr::NonNull;
use windows_sys::Win32::System::IO::OVERLAPPED;

const BUFFER_BYTES: usize = 16384;
#[repr(align(4))]
struct AlignedBuffer([u8; BUFFER_BYTES]);
#[repr(C)]
pub(crate) struct ReadOp {
    overlapped: OVERLAPPED,
    buffer: AlignedBuffer,
    slot: usize,
}
const _: () = assert!(offset_of!(ReadOp, overlapped) == 0);
const _: () = assert!(offset_of!(ReadOp, buffer) % 4 == 0);
const _: () = assert!(align_of::<ReadOp>() >= align_of::<OVERLAPPED>());
#[cfg(test)]
impl Drop for ReadOp {
    fn drop(&mut self) { tests::RECLAIMED.fetch_add(1, std::sync::atomic::Ordering::SeqCst); }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum OsStage { OpenDirectory, OpenCompletion, Submit, Cancel, CloseDirectory, CloseCompletion }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Fault {
    Limits, Capacity, Duplicate, Stopping, Protocol, ClockUnavailable, ClockBinding,
    ClockRegressed, DeadlineInvalid, DeadlineConflict, CommandUnknown, StaleCommand,
    SequenceExhausted, InvalidRecord, EventsLost, EventOverflow, HandlerPanic,
    BoundaryPanic, CompletionError(u32), Os(OsStage, u32),
}

/// Native implementation must capture GetLastError before any subsequent API.
pub(crate) trait OsPort {
    fn open_directory(&mut self, path: &[u16]) -> Result<usize, u32>;
    fn open_completion(&mut self) -> Result<usize, u32>;
    /// # Safety
    /// Queued success transfers exclusive OS access until exactly one callback.
    /// Err means no queued IO and no callback. Never call back inline/reenter an
    /// alertable wait. The pointers remain borrowed; the port must not free them.
    unsafe fn submit(&mut self, directory: usize, overlapped: *mut OVERLAPPED,
        buffer: *mut u8, bytes: usize) -> Result<(), u32>;
    fn cancel(&mut self, directory: usize) -> Result<(), u32>;
    fn close(&mut self, handle: usize) -> Result<(), u32>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Sample { pub ticks: i64, pub frequency: i64, pub domain: [u8; 16] }
pub(crate) trait ClockPort { fn read(&mut self) -> Result<Sample, ()>; }
/// Internal owner seam only. Authentication/qualification is NOT done here.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct OwnerDeadline { pub ticks: i64, pub frequency: i64, pub domain: [u8; 16] }

pub(crate) struct EventView<'a> {
    pub root: &'a [u16], pub action: u32, pub relative_utf16_le: &'a [u8],
}
/// Must be nonblocking/nonreentrant. Must enforce cumulative queue count/bytes
/// from the same owner policy; this kernel only bounds one callback's delivery.
/// No manager/index/log/alertable wait or synchronous watcher calls from here.
pub(crate) trait EventSink { fn try_deliver(&mut self, event: EventView<'_>) -> Result<(), ()>; }

#[derive(Clone, Copy, Debug)]
pub(crate) struct Limits {
    pub max_watch_slots: usize,
    pub max_path_utf16_units: usize,
    pub max_retained_path_utf16_units: usize,
    pub max_command_payload_bytes: usize,
    pub max_event_count: usize,
    pub max_event_payload_bytes: usize,
    pub max_single_event_payload_bytes: usize,
    pub command_wait_ticks: i64,
}
impl Limits {
    pub(crate) fn validate(self) -> Result<Self, Fault> {
        if [self.max_watch_slots, self.max_path_utf16_units,
            self.max_retained_path_utf16_units, self.max_command_payload_bytes,
            self.max_event_count, self.max_event_payload_bytes,
            self.max_single_event_payload_bytes].contains(&0) || self.command_wait_ticks <= 0 {
            return Err(Fault::Limits);
        }
        self.max_watch_slots.checked_mul(2).and_then(|v| v.checked_mul(size_of::<ReadOp>()))
            .ok_or(Fault::Limits)?;
        self.max_retained_path_utf16_units.checked_mul(2).ok_or(Fault::Limits)?;
        if self.max_single_event_payload_bytes > self.max_event_payload_bytes {
            return Err(Fault::Limits);
        }
        Ok(self)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase { Active, Stopping }
struct Watch {
    path: Vec<u16>, directory: Option<usize>, completion: Option<usize>,
    phase: Phase, pending: Option<NonNull<ReadOp>>, callback_owned: u8,
    cancel_attempted: bool, directory_close_attempted: bool, completion_close_attempted: bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CommandPhase { Queued, Running, Unknown, Rejected }
struct Command { sequence: u64, deadline: i64, phase: CommandPhase }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Timing { Unbound, Pending, ResourcesBeforeCutoff, Expired, ClockFailed }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ResourceFacts {
    pub resources_reclaimed: bool, pub pending_io: usize, pub callback_frames: usize,
    pub first_fault: Option<Fault>, pub timing: Timing, pub panic_retained: bool,
    pub command_unknown: bool,
}
/// Owns an actual completed ReadOp. Only complete_callback can return its frame.
pub(crate) struct CallbackLease { op: Box<ReadOp> }

pub(crate) struct Core<P, C, S> {
    port: P, clock: C, sink: S, limits: Limits, watches: Vec<Option<Watch>>,
    retained_units: usize, first_fault: Option<Fault>, stopping: bool,
    binding: Sample, last_tick: i64, retirement: Option<OwnerDeadline>, timing: Timing,
    clock_fault: Option<Fault>,
    command: Option<Command>, next_sequence: u64,
    panic_payload: Option<Box<dyn Any + Send>>,
}

impl<P: OsPort, C: ClockPort, S: EventSink> Core<P, C, S> {
    pub(crate) fn new(port: P, mut clock: C, sink: S, limits: Limits) -> Result<Self, Fault> {
        let limits = limits.validate()?;
        let binding = clock.read().map_err(|_| Fault::ClockUnavailable)?;
        if binding.ticks < 0 || binding.frequency <= 0 { return Err(Fault::ClockUnavailable); }
        let mut watches = Vec::new();
        watches.try_reserve_exact(limits.max_watch_slots).map_err(|_| Fault::Capacity)?;
        watches.resize_with(limits.max_watch_slots, || None);
        Ok(Self { port, clock, sink, limits, watches, retained_units: 0,
            first_fault: None, stopping: false, binding, last_tick: binding.ticks,
            retirement: None, timing: Timing::Unbound, command: None, next_sequence: 1,
            clock_fault: None,
            panic_payload: None })
    }

    fn fail(&mut self, fault: Fault) {
        self.first_fault.get_or_insert(fault);
        self.request_stop();
    }
    pub(crate) fn request_stop(&mut self) {
        self.stopping = true;
        for watch in self.watches.iter_mut().flatten() { watch.phase = Phase::Stopping; }
        if let Some(command) = &mut self.command {
            if command.phase == CommandPhase::Queued { command.phase = CommandPhase::Rejected; }
        }
    }
    /// Shell catch boundary only. Never format/drop an arbitrary payload in FFI.
    /// Disable subsequent clock calls too: a panicking clock is not a fallback.
    pub(crate) fn retain_boundary_panic(&mut self, payload: Box<dyn Any + Send>) {
        if self.panic_payload.is_none() { self.panic_payload = Some(payload); }
        else { std::mem::forget(payload); } // secondary unwind payload is untrusted
        self.clock_fault = Some(Fault::BoundaryPanic);
        self.timing = Timing::ClockFailed;
        self.fail(Fault::BoundaryPanic);
    }
    fn now(&mut self) -> Result<i64, Fault> {
        if let Some(fault) = self.clock_fault { return Err(fault); }
        let sample = match self.clock.read() {
            Ok(sample) => sample,
            Err(()) => { self.clock_fault = Some(Fault::ClockUnavailable); self.fail(Fault::ClockUnavailable); self.timing = Timing::ClockFailed; return Err(Fault::ClockUnavailable); }
        };
        let fault = if sample.ticks < 0 { Some(Fault::ClockUnavailable) }
            else if sample.domain != self.binding.domain || sample.frequency != self.binding.frequency { Some(Fault::ClockBinding) }
            else if sample.ticks < self.last_tick { Some(Fault::ClockRegressed) } else { None };
        if let Some(fault) = fault {
            self.clock_fault = Some(fault); self.fail(fault); self.timing = Timing::ClockFailed; return Err(fault);
        }
        self.last_tick = sample.ticks;
        Ok(sample.ticks)
    }
    pub(crate) fn retire(&mut self, deadline: OwnerDeadline) -> Result<(), Fault> {
        if let Some(original) = self.retirement {
            return if original == deadline { Ok(()) } else { Err(Fault::DeadlineConflict) };
        }
        if deadline.ticks < 2 || deadline.frequency != self.binding.frequency || deadline.domain != self.binding.domain {
            return Err(Fault::DeadlineInvalid);
        }
        self.retirement = Some(deadline);
        self.timing = if self.clock_fault.is_some() { Timing::ClockFailed } else { Timing::Pending };
        self.request_stop(); self.observe_time(); Ok(())
    }
    fn observe_time(&mut self) {
        let Some(deadline) = self.retirement else { return; };
        if matches!(self.timing, Timing::Expired | Timing::ClockFailed | Timing::ResourcesBeforeCutoff) { return; }
        match self.now() {
            Err(_) => self.timing = Timing::ClockFailed,
            Ok(now) if now >= deadline.ticks - 1 => self.timing = Timing::Expired,
            Ok(_) => {}
        }
    }

    pub(crate) fn reserve_command(&mut self, path: &[u16]) -> Result<u64, Fault> {
        if self.stopping { return Err(Fault::Stopping); }
        if self.command.is_some() { return Err(Fault::Capacity); }
        let bytes = path.len().checked_mul(2).ok_or(Fault::Capacity)?;
        if path.len() > self.limits.max_path_utf16_units || bytes > self.limits.max_command_payload_bytes { return Err(Fault::Capacity); }
        let now = self.now()?;
        let deadline = now.checked_add(self.limits.command_wait_ticks).ok_or(Fault::Limits)?;
        let sequence = self.next_sequence;
        self.next_sequence = sequence.checked_add(1).ok_or_else(|| { self.fail(Fault::SequenceExhausted); Fault::SequenceExhausted })?;
        self.command = Some(Command { sequence, deadline, phase: CommandPhase::Queued });
        Ok(sequence)
    }
    pub(crate) fn take_command(&mut self, sequence: u64) -> Result<(), Fault> {
        self.poll_command()?;
        if self.stopping { return Err(Fault::Stopping); }
        let command = self.command.as_mut().filter(|c| c.sequence == sequence).ok_or(Fault::StaleCommand)?;
        if command.phase != CommandPhase::Queued { return Err(Fault::Protocol); }
        command.phase = CommandPhase::Running; Ok(())
    }
    pub(crate) fn poll_command(&mut self) -> Result<(), Fault> {
        let Some(command) = &self.command else { return Ok(()); };
        if command.phase == CommandPhase::Unknown { return Err(Fault::CommandUnknown); }
        if command.phase == CommandPhase::Rejected { return Err(Fault::Stopping); }
        let deadline = command.deadline;
        if self.now().is_err() || self.last_tick >= deadline {
            if let Some(command) = &mut self.command { command.phase = CommandPhase::Unknown; }
            self.fail(Fault::CommandUnknown); return Err(Fault::CommandUnknown);
        }
        Ok(())
    }
    pub(crate) fn acknowledge_command(&mut self, sequence: u64) -> Result<(), Fault> {
        if self.command.as_ref().map(|c| c.sequence) != Some(sequence) { return Err(Fault::StaleCommand); }
        self.poll_command()?;
        if self.command.as_ref().map(|c| c.phase) != Some(CommandPhase::Running) { return Err(Fault::Protocol); }
        self.command = None; Ok(())
    }

    pub(crate) fn add_watch(&mut self, path: &[u16]) -> Result<usize, Fault> {
        if self.stopping { return Err(Fault::Stopping); }
        if path.is_empty() || path.contains(&0) || path.len() > self.limits.max_path_utf16_units { return Err(Fault::Capacity); }
        if self.watches.iter().flatten().any(|w| w.path == path) { return Err(Fault::Duplicate); }
        let total = self.retained_units.checked_add(path.len()).ok_or(Fault::Capacity)?;
        if total > self.limits.max_retained_path_utf16_units { return Err(Fault::Capacity); }
        let slot = self.watches.iter().position(Option::is_none).ok_or(Fault::Capacity)?;
        // Reservation and bounded copy happen before any native resource is opened.
        self.retained_units = total;
        self.watches[slot] = Some(Watch { path: path.to_vec(), directory: None, completion: None,
            phase: Phase::Active, pending: None, callback_owned: 0, cancel_attempted: false,
            directory_close_attempted: false, completion_close_attempted: false });
        match self.port.open_directory(path) {
            Ok(handle) => self.watches[slot].as_mut().ok_or(Fault::Protocol)?.directory = Some(handle),
            Err(code) => { self.fail(Fault::Os(OsStage::OpenDirectory, code)); return Err(Fault::Os(OsStage::OpenDirectory, code)); }
        }
        match self.port.open_completion() {
            Ok(handle) => self.watches[slot].as_mut().ok_or(Fault::Protocol)?.completion = Some(handle),
            Err(code) => { self.fail(Fault::Os(OsStage::OpenCompletion, code)); return Err(Fault::Os(OsStage::OpenCompletion, code)); }
        }
        self.submit(slot)?; Ok(slot)
    }
    fn submit(&mut self, slot: usize) -> Result<(), Fault> {
        let watch = self.watches.get_mut(slot).and_then(Option::as_mut).ok_or(Fault::Protocol)?;
        if self.stopping || watch.phase != Phase::Active { return Err(Fault::Stopping); }
        if watch.pending.is_some() || watch.callback_owned > 1 { return Err(Fault::Capacity); }
        let directory = watch.directory.ok_or(Fault::Protocol)?;
        let boxed = Box::new(ReadOp { overlapped: OVERLAPPED::default(),
            buffer: AlignedBuffer([0; BUFFER_BYTES]), slot });
        let raw = Box::into_raw(boxed);
        // SAFETY: exactly one stable allocation; OVERLAPPED is its first field.
        // No alertable wait/callback is allowed inside port.submit.
        unsafe {
            (*raw).overlapped.hEvent = raw.cast();
            watch.pending = NonNull::new(raw);
            if let Err(code) = self.port.submit(directory, raw.cast(), (*raw).buffer.0.as_mut_ptr(), BUFFER_BYTES) {
                watch.pending = None;
                drop(Box::from_raw(raw)); // failed submit never queued an OS callback
                self.fail(Fault::Os(OsStage::Submit, code));
                return Err(Fault::Os(OsStage::Submit, code));
            }
        }
        Ok(())
    }
    pub(crate) fn unwatch(&mut self, slot: usize) -> Result<(), Fault> {
        let watch = self.watches.get_mut(slot).and_then(Option::as_mut).ok_or(Fault::Protocol)?;
        watch.phase = Phase::Stopping; Ok(())
    }
    /// # Safety
    /// Called once only for the actual completion of an outstanding request after
    /// the OS relinquishes its memory access. A matching address is NOT itself
    /// proof that IO completed. No other actor may own/reclaim the allocation.
    pub(crate) unsafe fn begin_callback(&mut self, overlapped: *mut OVERLAPPED) -> Result<CallbackLease, Fault> {
        let slot = self.watches.iter().position(|entry| entry.as_ref().is_some_and(|w|
            w.pending.is_some_and(|p| p.as_ptr().cast::<OVERLAPPED>() == overlapped)));
        let Some(slot) = slot else { self.fail(Fault::Protocol); return Err(Fault::Protocol); };
        let watch = self.watches[slot].as_mut().ok_or(Fault::Protocol)?;
        if watch.callback_owned != 0 { self.fail(Fault::Protocol); return Err(Fault::Protocol); }
        watch.callback_owned = 1;
        let raw = watch.pending.take().ok_or(Fault::Protocol)?;
        // SAFETY: caller guarantees actual completion, registry holds the sole
        // allocation ownership, and the first-field cast is compile-time checked.
        Ok(CallbackLease { op: unsafe { Box::from_raw(raw.as_ptr()) } })
    }
    pub(crate) fn complete_callback(&mut self, lease: CallbackLease, code: u32, bytes: usize) {
        let slot = lease.op.slot;
        if code == 995 { // ERROR_OPERATION_ABORTED
            let expected = self.watches.get(slot).and_then(Option::as_ref).is_some_and(|w| w.phase == Phase::Stopping);
            if !expected { self.fail(Fault::CompletionError(code)); }
            if let Some(watch) = self.watches.get_mut(slot).and_then(Option::as_mut) { watch.phase = Phase::Stopping; }
        } else if code != 0 { self.fail(Fault::CompletionError(code)); }
        else if !self.stopping && self.watches.get(slot).and_then(Option::as_ref).is_some_and(|w| w.phase == Phase::Active) {
            // Preserve notify's requeue-before-event-delivery ordering. The old
            // allocation still exists, so new pending + callback-owned <=2.
            if self.submit(slot).is_ok() {
                if bytes == 0 { self.fail(Fault::EventsLost); }
                else if bytes > BUFFER_BYTES { self.fail(Fault::InvalidRecord); }
                else { self.deliver(slot, &lease.op.buffer.0[..bytes]); }
            }
        }
        // Plain native fields only: no user-defined destructor runs here.
        drop(lease);
        if let Some(watch) = self.watches.get_mut(slot).and_then(Option::as_mut) { watch.callback_owned = 0; }
        // Never close handles here: actual callback return is a shell boundary.
    }
    fn deliver(&mut self, slot: usize, bytes: &[u8]) {
        let mut offset = 0usize;
        let mut count = 0usize;
        let mut payload = 0usize;
        loop {
            let Some(header) = bytes.get(offset..).and_then(|v| v.get(..12)) else { self.fail(Fault::InvalidRecord); return; };
            let word = |at: usize| u32::from_le_bytes([header[at], header[at+1], header[at+2], header[at+3]]) as usize;
            let next = word(0); let action = word(4); let name_bytes = word(8);
            let Some(end) = offset.checked_add(12).and_then(|v| v.checked_add(name_bytes)) else { self.fail(Fault::InvalidRecord); return; };
            if name_bytes == 0 || name_bytes % 2 != 0 || end > bytes.len() || !(1..=5).contains(&action) ||
                (next != 0 && (next < 12 + name_bytes || next % 2 != 0 || offset.checked_add(next).map_or(true, |v| v >= bytes.len()))) {
                self.fail(Fault::InvalidRecord); return;
            }
            let Some(watch) = self.watches.get(slot).and_then(Option::as_ref) else { self.fail(Fault::Protocol); return; };
            let Some(event_bytes) = watch.path.len().checked_mul(2).and_then(|v| v.checked_add(2)).and_then(|v| v.checked_add(name_bytes)) else { self.fail(Fault::EventOverflow); return; };
            count += 1;
            let Some(total) = payload.checked_add(event_bytes) else { self.fail(Fault::EventOverflow); return; };
            if count > self.limits.max_event_count || event_bytes > self.limits.max_single_event_payload_bytes || total > self.limits.max_event_payload_bytes {
                self.fail(Fault::EventOverflow); return;
            }
            payload = total;
            let event = EventView { root: &watch.path, action: action as u32,
                relative_utf16_le: &bytes[offset+12..end] };
            match catch_unwind(AssertUnwindSafe(|| self.sink.try_deliver(event))) {
                Ok(Ok(())) => {},
                Ok(Err(())) => { self.fail(Fault::EventOverflow); return; },
                Err(payload) => {
                    // First panic is the only sink panic: fail closes all later
                    // delivery. No formatting or dropping arbitrary payload in FFI.
                    self.panic_payload = Some(payload);
                    self.fail(Fault::HandlerPanic); return;
                }
            }
            if next == 0 { return; }
            offset += next;
        }
    }

    /// Called only after the native completion routine has returned, not merely
    /// after complete_callback. The shell must not reenter alertable wait in a callback.
    pub(crate) fn server_step(&mut self) {
        if self.watches.iter().flatten().any(|watch| watch.callback_owned != 0) { return; }
        self.observe_time();
        for index in 0..self.watches.len() {
            let mut error = None;
            if let Some(watch) = &mut self.watches[index] {
                if watch.phase != Phase::Stopping { continue; }
                if watch.pending.is_some() {
                    if !watch.cancel_attempted {
                        watch.cancel_attempted = true;
                        if let Some(handle) = watch.directory {
                            if let Err(code) = self.port.cancel(handle) { error = Some(Fault::Os(OsStage::Cancel, code)); }
                        }
                    }
                } else {
                    if let Some(handle) = watch.directory {
                        if !watch.directory_close_attempted {
                            watch.directory_close_attempted = true;
                            match self.port.close(handle) {
                                Ok(()) => watch.directory = None,
                                Err(code) => error = Some(Fault::Os(OsStage::CloseDirectory, code)),
                            }
                        }
                    }
                    if let Some(handle) = watch.completion {
                        if !watch.completion_close_attempted {
                            watch.completion_close_attempted = true;
                            match self.port.close(handle) {
                                Ok(()) => watch.completion = None,
                                Err(code) => { if error.is_none() { error = Some(Fault::Os(OsStage::CloseCompletion, code)); } },
                            }
                        }
                    }
                    if watch.directory.is_none() && watch.completion.is_none() {
                        self.retained_units -= watch.path.len();
                        self.watches[index] = None;
                    }
                }
            }
            if let Some(error) = error { self.fail(error); }
        }
        self.observe_time();
        if self.watches.iter().all(Option::is_none) && self.timing == Timing::Pending {
            self.timing = Timing::ResourcesBeforeCutoff;
        }
    }
    pub(crate) fn facts(&self) -> ResourceFacts {
        ResourceFacts { resources_reclaimed: self.watches.iter().all(Option::is_none),
            pending_io: self.watches.iter().flatten().filter(|w| w.pending.is_some()).count(),
            callback_frames: self.watches.iter().flatten().map(|w| usize::from(w.callback_owned)).sum(),
            first_fault: self.first_fault, timing: self.timing, panic_retained: self.panic_payload.is_some(),
            command_unknown: self.command.as_ref().is_some_and(|c| c.phase == CommandPhase::Unknown) }
    }
}

#[cfg(test)]
#[path = "controlled_core_tests.rs"]
mod tests;
