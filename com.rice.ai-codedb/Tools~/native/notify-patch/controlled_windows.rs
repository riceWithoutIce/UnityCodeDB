// Rice-authored Windows primitives/factory, MIT. NOT selected by legacy APIs.
#![allow(dead_code)]
use super::controlled_core::*;
use super::controlled_shell::*;
use std::any::Any;
use std::os::windows::io::AsRawHandle;
use std::sync::{Arc, atomic::{AtomicBool, Ordering}};
use std::thread::{self, JoinHandle};
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, HANDLE, INVALID_HANDLE_VALUE,
    WAIT_OBJECT_0, WAIT_IO_COMPLETION, WAIT_TIMEOUT, WAIT_FAILED,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, ReadDirectoryChangesW, FILE_LIST_DIRECTORY,
    FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_SHARE_DELETE, OPEN_EXISTING,
    FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OVERLAPPED,
    FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_CHANGE_DIR_NAME,
    FILE_NOTIFY_CHANGE_ATTRIBUTES, FILE_NOTIFY_CHANGE_SIZE,
    FILE_NOTIFY_CHANGE_LAST_WRITE, FILE_NOTIFY_CHANGE_CREATION, FILE_NOTIFY_CHANGE_SECURITY,
};
use windows_sys::Win32::System::Threading::{
    CreateSemaphoreW, ReleaseSemaphore, WaitForSingleObjectEx, SleepEx,
};
use windows_sys::Win32::System::IO::{CancelIo, OVERLAPPED};

pub(crate) struct WindowsReads { pub recursive: bool }
impl OsPort for WindowsReads {
    fn open_directory(&mut self, path: &[u16]) -> Result<usize, u32> {
        let mut terminated = Vec::with_capacity(path.len() + 1);
        terminated.extend_from_slice(path); terminated.push(0);
        // SAFETY: bounded nul-terminated input; handle transfers to Core.
        let handle = unsafe { CreateFileW(terminated.as_ptr(), FILE_LIST_DIRECTORY,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, std::ptr::null(),
            OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED, std::ptr::null_mut()) };
        if handle == INVALID_HANDLE_VALUE { Err(unsafe { GetLastError() }) }
        else { Ok(handle as usize) }
    }
    fn open_completion(&mut self) -> Result<usize, u32> { open_semaphore() }
    unsafe fn submit(&mut self, directory: usize, overlapped: *mut OVERLAPPED,
        buffer: *mut u8, bytes: usize) -> Result<(), u32> {
        // Kernel fixes buffer bytes to16KiB and owns its valid stable allocation.
        let count = u32::try_from(bytes).map_err(|_| 87_u32)?;
        let filter = FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME |
            FILE_NOTIFY_CHANGE_ATTRIBUTES | FILE_NOTIFY_CHANGE_SIZE | FILE_NOTIFY_CHANGE_LAST_WRITE |
            FILE_NOTIFY_CHANGE_CREATION | FILE_NOTIFY_CHANGE_SECURITY;
        let ok = unsafe { ReadDirectoryChangesW(directory as HANDLE, buffer.cast(), count,
            i32::from(self.recursive), filter, std::ptr::null_mut(), overlapped, Some(completion_routine)) };
        // Immediate capture: no logging/allocation/intervening API.
        if ok == 0 { Err(unsafe { GetLastError() }) } else { Ok(()) }
    }
    fn cancel(&mut self, directory: usize) -> Result<(), u32> {
        // Executed only by the same server thread that submitted the request.
        if unsafe { CancelIo(directory as HANDLE) } == 0 { Err(unsafe { GetLastError() }) } else { Ok(()) }
    }
    fn close(&mut self, handle: usize) -> Result<(), u32> { close(handle) }
}
fn open_semaphore() -> Result<usize, u32> {
    let handle = unsafe { CreateSemaphoreW(std::ptr::null(), 0, 1, std::ptr::null()) };
    if handle.is_null() { Err(unsafe { GetLastError() }) } else { Ok(handle as usize) }
}
fn close(handle: usize) -> Result<(), u32> {
    if unsafe { CloseHandle(handle as HANDLE) } == 0 { Err(unsafe { GetLastError() }) } else { Ok(()) }
}
/// Private per-server wait failure latch. A failed handle wait is never retried;
/// SleepEx remains alertable on the original issuing thread to drain old IO.
#[derive(Clone, Default)]
pub(crate) struct WindowsWait { failed: Arc<AtomicBool> }
impl WaitPort for WindowsWait {
    fn open_wake(&self) -> Result<usize, u32> { open_semaphore() }
    fn wake(&self, handle: usize) -> Result<(), u32> {
        if unsafe { ReleaseSemaphore(handle as HANDLE, 1, std::ptr::null_mut()) } == 0 {
            Err(unsafe { GetLastError() })
        } else { Ok(()) }
    }
    fn close_wake(&self, handle: usize) -> Result<(), u32> { close(handle) }
    fn wait(&self, handle: usize, milliseconds: u32) -> Result<WaitResult, ShellFault> {
        if self.failed.load(Ordering::Relaxed) {
            // SleepEx returns zero on elapsed interval, WAIT_IO_COMPLETION on APC.
            return match unsafe { SleepEx(milliseconds, 1) } {
                0 => Ok(WaitResult::Timeout),
                WAIT_IO_COMPLETION => Ok(WaitResult::IoCompletion),
                value => Err(ShellFault::UnexpectedWait(value)),
            };
        }
        match unsafe { WaitForSingleObjectEx(handle as HANDLE, milliseconds, 1) } {
            WAIT_OBJECT_0 => Ok(WaitResult::Signaled),
            WAIT_IO_COMPLETION => Ok(WaitResult::IoCompletion),
            WAIT_TIMEOUT => Ok(WaitResult::Timeout),
            WAIT_FAILED => {
                let code = unsafe { GetLastError() };
                self.failed.store(true, Ordering::Relaxed); Err(ShellFault::Wait(code))
            },
            value => { self.failed.store(true, Ordering::Relaxed); Err(ShellFault::UnexpectedWait(value)) }
        }
    }
}

pub(crate) struct WindowsJoin(JoinHandle<ServerOutcome>);
impl JoinPort for WindowsJoin {
    fn terminated(&self) -> Result<bool, ShellFault> {
        // Borrowed handle remains owned by JoinHandle. Never CloseHandle here.
        match unsafe { WaitForSingleObjectEx(self.0.as_raw_handle() as HANDLE, 0, 0) } {
            WAIT_OBJECT_0 => Ok(true), WAIT_TIMEOUT => Ok(false),
            WAIT_FAILED => Err(ShellFault::ThreadWait(unsafe { GetLastError() })),
            value => Err(ShellFault::UnexpectedWait(value)),
        }
    }
    fn consume_join(self) -> Result<ServerOutcome, Box<dyn Any + Send>> { self.0.join() }
}

// Preserve the creator's initial binding as Core's first sample; subsequent raw
// reads are checked by Core against that SAME frequency/domain/tick baseline.
struct PrimedClock<C> { first: Option<Sample>, inner: C }
impl<C: ClockPort> ClockPort for PrimedClock<C> {
    fn read(&mut self) -> Result<Sample, ()> {
        if let Some(sample) = self.first.take() { Ok(sample) } else { self.inner.read() }
    }
}

/// One fixed-root server, created only by a future service-generation owner.
/// Clock ports must wrap the already-qualified raw QPC in the trusted same-domain
/// owner; this module authenticates no clock identity and has no fallback clock.
/// No mutable Watcher trait/ordinary commands are exposed by this slice.
pub(crate) fn create<C: ClockPort + Send + 'static, O: ClockPort, S: EventSink + Send + 'static>(
    roots: &[&[u16]], recursive: bool, limits: Limits, policy: ShellPolicy,
    mut server_clock: C, mut owner_clock: O, sink: S,
) -> Result<(Operation<WindowsWait>, Completion<WindowsJoin,O,WindowsWait>), StartFailure<WindowsWait>> {
    preflight(roots, limits, policy)?;
    let server_binding = server_clock.read().map_err(|_| ShellFault::Core(Fault::ClockUnavailable))?;
    let owner_binding = owner_clock.read().map_err(|_| ShellFault::Core(Fault::ClockUnavailable))?;
    validate_bindings(server_binding, owner_binding)?;
    let copies = roots.iter().map(|p| p.to_vec()).collect::<Vec<_>>();
    let control = Control::new(WindowsWait::default())?;
    let worker_control = control.clone();
    let spawned = thread::Builder::new().name("rice-controlled-notify".into()).spawn(move || {
        let clock = PrimedClock { first: Some(server_binding), inner: server_clock };
        match Core::new(WindowsReads { recursive }, clock, sink, limits) {
            Ok(core) => run_server(Box::new(core), copies, worker_control, policy),
            Err(fault) => startup_failed(worker_control, fault),
        }
    });
    // Spawn failure has no thread and no watch resources. The shared helper is
    // fake-tested; it closes wake once and retains an unknown close if necessary.
    finish_spawn(spawned.map(WindowsJoin).map_err(|e| e.raw_os_error().unwrap_or(0) as u32),
        control, owner_clock, owner_binding)
}

pub(crate) fn validate_bindings(server: Sample, owner: Sample) -> Result<(), ShellFault> {
    if server.ticks < 0 || owner.ticks < 0 || server.frequency <= 0 || owner.frequency <= 0 {
        return Err(ShellFault::Core(Fault::ClockUnavailable));
    }
    if server.frequency != owner.frequency || server.domain != owner.domain {
        return Err(ShellFault::Core(Fault::ClockBinding));
    }
    Ok(())
}
pub(crate) fn preflight(roots: &[&[u16]], limits: Limits, policy: ShellPolicy) -> Result<(), ShellFault> {
    limits.validate().map_err(ShellFault::Core)?; policy.validate()?;
    if roots.len() > limits.max_watch_slots { return Err(ShellFault::Core(Fault::Capacity)); }
    let mut total = 0usize;
    for (index, root) in roots.iter().enumerate() {
        let bytes = root.len().checked_mul(2).ok_or(ShellFault::Core(Fault::Capacity))?;
        total = total.checked_add(root.len()).ok_or(ShellFault::Core(Fault::Capacity))?;
        if root.is_empty() || root.contains(&0) || root.len() > limits.max_path_utf16_units ||
            bytes > limits.max_command_payload_bytes || total > limits.max_retained_path_utf16_units {
            return Err(ShellFault::Core(Fault::Capacity));
        }
        if roots[..index].contains(root) { return Err(ShellFault::Core(Fault::Duplicate)); }
    }
    Ok(())
}
fn startup_failed<W: WaitPort>(control: Arc<Control<W>>, fault: Fault) -> ServerOutcome {
    let (wake_reclaimed, first_shell_fault) = control.finish();
    ServerOutcome { resources: ResourceFacts { resources_reclaimed: true, pending_io: 0,
        callback_frames: 0, first_fault: Some(fault), timing: Timing::Unbound,
        panic_retained: false, command_unknown: false }, wake_reclaimed, first_shell_fault }
}
