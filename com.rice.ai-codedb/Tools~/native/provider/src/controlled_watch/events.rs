// Rice-authored bounded raw watch-event ingress, MIT. No index/fs/log work here.
use std::mem::size_of;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender, TryRecvError, TrySendError};
use std::sync::Arc;

#[derive(Clone, Copy, Debug)]
pub(crate) struct QueueLimits {
    pub max_count: usize,
    pub max_bytes: usize,
    pub max_single_bytes: usize,
    pub max_batch_count: usize,
    pub max_batch_bytes: usize,
}
impl QueueLimits {
    pub(crate) fn validate(self) -> Result<Self, QueueError> {
        if [self.max_count, self.max_bytes, self.max_single_bytes,
            self.max_batch_count, self.max_batch_bytes].contains(&0)
            || self.max_single_bytes > self.max_bytes
            || self.max_single_bytes > self.max_batch_bytes
            || self.max_batch_count > self.max_count
            || self.max_batch_bytes > self.max_bytes {
            return Err(QueueError::InvalidLimits);
        }
        self.max_count.checked_mul(size_of::<Event>()).ok_or(QueueError::InvalidLimits)?;
        self.max_batch_count.checked_mul(size_of::<Event>()).ok_or(QueueError::InvalidLimits)?;
        Ok(self)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub(crate) enum QueueError {
    InvalidLimits = 1,
    Overflow = 2,
    Disconnected = 3,
    UnsettledBatch = 4,
    BatchFailed = 5,
    BatchBusy = 6,
    InvalidEvent = 7,
    NotClosed = 8,
}
impl QueueError {
    fn decode(value: u8) -> Option<Self> {
        match value {
            0 => None,
            1 => Some(Self::InvalidLimits),
            2 => Some(Self::Overflow),
            3 => Some(Self::Disconnected),
            4 => Some(Self::UnsettledBatch),
            5 => Some(Self::BatchFailed),
            6 => Some(Self::BatchBusy),
            7 => Some(Self::InvalidEvent),
            8 => Some(Self::NotClosed),
            _ => Some(Self::InvalidEvent), // no external setter for this slot
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PushOutcome { Accepted, Closed }

struct Shared {
    limits: QueueLimits,
    closed: AtomicBool,
    first_fault: AtomicU8,
    retained_count: AtomicUsize,
    retained_bytes: AtomicUsize,
    batch_active: AtomicBool,
}
impl Shared {
    fn fault(&self, error: QueueError) {
        let _ = self.first_fault.compare_exchange(0, error as u8, Ordering::AcqRel, Ordering::Acquire);
        self.closed.store(true, Ordering::Release);
    }
    fn error(&self) -> Option<QueueError> { QueueError::decode(self.first_fault.load(Ordering::Acquire)) }
    fn reserve(self: &Arc<Self>, bytes: usize) -> Result<Option<Reservation>, QueueError> {
        if self.closed.load(Ordering::Acquire) { return Ok(None); }
        // Count includes reservations still being copied/sent and events held by
        // the consumer. Queue capacity is never treated as a free second budget.
        if self.retained_count.fetch_update(Ordering::AcqRel, Ordering::Acquire,
            |old| old.checked_add(1).filter(|next| *next <= self.limits.max_count)).is_err() {
            if self.closed.load(Ordering::Acquire) { return Ok(None); }
            self.fault(QueueError::Overflow); return Err(QueueError::Overflow);
        }
        if self.retained_bytes.fetch_update(Ordering::AcqRel, Ordering::Acquire,
            |old| old.checked_add(bytes).filter(|next| *next <= self.limits.max_bytes)).is_err() {
            self.retained_count.fetch_sub(1, Ordering::AcqRel);
            if self.closed.load(Ordering::Acquire) { return Ok(None); }
            self.fault(QueueError::Overflow); return Err(QueueError::Overflow);
        }
        let reservation = Reservation { shared: self.clone(), bytes };
        // A close that wins before this second gate observation rejects without
        // copying. A push admitted before a concurrent close may finish send;
        // its retained reservation AND native completion still prevent settlement.
        if self.closed.load(Ordering::Acquire) { drop(reservation); Ok(None) }
        else { Ok(Some(reservation)) }
    }
}

/// Owns the accounting reservation until the actual owned Event is destroyed.
struct Reservation { shared: Arc<Shared>, bytes: usize }
impl Drop for Reservation {
    fn drop(&mut self) {
        self.shared.retained_bytes.fetch_sub(self.bytes, Ordering::AcqRel);
        self.shared.retained_count.fetch_sub(1, Ordering::AcqRel);
    }
}

/// UTF16 payload only. These limits do not measure Vec/header/allocator overhead.
pub(crate) struct Event {
    root: Vec<u16>, name_utf16_le: Vec<u8>, action: u32, bytes: usize,
    _reservation: Reservation,
}
impl Event {
    pub(crate) fn root(&self) -> &[u16] { &self.root }
    pub(crate) fn name_utf16_le(&self) -> &[u8] { &self.name_utf16_le }
    pub(crate) fn action(&self) -> u32 { self.action }
    pub(crate) fn bytes(&self) -> usize { self.bytes }
}

#[derive(Clone)]
pub(crate) struct QueueControl { shared: Arc<Shared> }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct QueueFacts {
    pub closed: bool,
    pub fault: Option<QueueError>,
    pub retained_count: usize,
    pub retained_bytes: usize,
    pub batch_active: bool,
}
impl QueueControl {
    pub(crate) fn close(&self) { self.shared.closed.store(true, Ordering::Release); }
    pub(crate) fn facts(&self) -> QueueFacts {
        QueueFacts {
            closed: self.shared.closed.load(Ordering::Acquire),
            fault: self.shared.error(),
            retained_count: self.shared.retained_count.load(Ordering::Acquire),
            retained_bytes: self.shared.retained_bytes.load(Ordering::Acquire),
            batch_active: self.shared.batch_active.load(Ordering::Acquire),
        }
    }
}

pub(crate) struct Ingress { tx: SyncSender<Event>, shared: Arc<Shared> }
impl Ingress {
    /// Nonblocking callback boundary: checked accounting before copies, no mutex
    /// waits, filesystem/index/log calls, or unbounded overflow diagnostics.
    pub(crate) fn push(&self, root: &[u16], action: u32, name_utf16_le: &[u8])
        -> Result<PushOutcome, QueueError> {
        if self.shared.closed.load(Ordering::Acquire) { return Ok(PushOutcome::Closed); }
        if root.is_empty() || root.contains(&0) || name_utf16_le.is_empty()
            || name_utf16_le.len() % 2 != 0 || !(1..=5).contains(&action) {
            self.shared.fault(QueueError::InvalidEvent); return Err(QueueError::InvalidEvent);
        }
        let bytes = root.len().checked_mul(2).and_then(|v| v.checked_add(2))
            .and_then(|v| v.checked_add(name_utf16_le.len()));
        let Some(bytes) = bytes.filter(|v| *v <= self.shared.limits.max_single_bytes) else {
            self.shared.fault(QueueError::Overflow); return Err(QueueError::Overflow);
        };
        let Some(reservation) = self.shared.reserve(bytes)? else { return Ok(PushOutcome::Closed); };
        let mut copied_root = Vec::new();
        if copied_root.try_reserve_exact(root.len()).is_err() {
            self.shared.fault(QueueError::Overflow); return Err(QueueError::Overflow);
        }
        let mut copied_name = Vec::new();
        if copied_name.try_reserve_exact(name_utf16_le.len()).is_err() {
            self.shared.fault(QueueError::Overflow); return Err(QueueError::Overflow);
        }
        copied_root.extend_from_slice(root); copied_name.extend_from_slice(name_utf16_le);
        let event = Event { root: copied_root, name_utf16_le: copied_name, action, bytes, _reservation: reservation };
        match self.tx.try_send(event) {
            Ok(()) => Ok(PushOutcome::Accepted),
            Err(TrySendError::Full(_event)) => {
                self.shared.fault(QueueError::Overflow); Err(QueueError::Overflow)
            }
            Err(TrySendError::Disconnected(_event)) => {
                self.shared.fault(QueueError::Disconnected); Err(QueueError::Disconnected)
            }
        }
    }
}

pub(crate) struct EventQueue {
    rx: Receiver<Event>, shared: Arc<Shared>, lookahead: Option<Event>,
}
impl EventQueue {
    /// At most one application-held batch. Events never leave their original
    /// count/byte quota merely because they were removed from the channel.
    pub(crate) fn take_batch(&mut self) -> Result<Option<Batch>, QueueError> {
        if let Some(error) = self.shared.error() { return Err(error); }
        if self.shared.closed.load(Ordering::Acquire) { return Ok(None); }
        if self.shared.batch_active.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).is_err() {
            return Err(QueueError::BatchBusy);
        }
        let mut events = Vec::new();
        if events.try_reserve_exact(self.shared.limits.max_batch_count).is_err() {
            self.shared.batch_active.store(false, Ordering::Release);
            self.shared.fault(QueueError::Overflow); return Err(QueueError::Overflow);
        }
        let mut bytes = 0usize;
        while events.len() < self.shared.limits.max_batch_count {
            let next = match self.lookahead.take() {
                Some(event) => Some(event),
                None => match self.rx.try_recv() {
                    Ok(event) => Some(event),
                    Err(TryRecvError::Empty) => None,
                    Err(TryRecvError::Disconnected) => {
                        // A producer ending while active is an explicit failure;
                        // planned retirement closes admission before dropping it.
                        if !self.shared.closed.load(Ordering::Acquire) {
                            self.shared.fault(QueueError::Disconnected);
                        }
                        None
                    }
                },
            };
            let Some(event) = next else { break; };
            let Some(total) = bytes.checked_add(event.bytes) else {
                self.shared.fault(QueueError::Overflow); break;
            };
            if total > self.shared.limits.max_batch_bytes {
                // This is one retained event from the original quota, not a
                // copied second queue or a free pending payload.
                self.lookahead = Some(event); break;
            }
            bytes = total; events.push(event);
        }
        if self.shared.closed.load(Ordering::Acquire) || events.is_empty() {
            drop(events);
            self.shared.batch_active.store(false, Ordering::Release);
            return match self.shared.error() { Some(error) => Err(error), None => Ok(None) };
        }
        Ok(Some(Batch { events, bytes, shared: self.shared.clone(), explicitly_settled: false }))
    }

    /// Intentional retirement may discard unapplied raw events; it does not make
    /// the index current. A separately held Batch is never touched by this call.
    pub(crate) fn discard_closed(&mut self) -> Result<usize, QueueError> {
        if !self.shared.closed.load(Ordering::Acquire) { return Err(QueueError::NotClosed); }
        let mut discarded = 0usize;
        for _ in 0..self.shared.limits.max_count {
            let event = self.lookahead.take().or_else(|| self.rx.try_recv().ok());
            let Some(event) = event else { break; };
            drop(event); discarded += 1;
        }
        Ok(discarded)
    }
}
impl Drop for EventQueue {
    fn drop(&mut self) {
        self.shared.closed.store(true, Ordering::Release);
        // Receiver's own destruction drops any remaining bounded queued Events;
        // their reservations release only as each actual Event is destroyed.
    }
}

/// Completion is explicit. Dropping this guard is never business/application
/// success, and errors do not reinsert a clone into another unmeasured queue.
pub(crate) struct Batch {
    events: Vec<Event>, bytes: usize, shared: Arc<Shared>, explicitly_settled: bool,
}
impl Batch {
    pub(crate) fn iter(&self) -> impl ExactSizeIterator<Item = &Event> { self.events.iter() }
    pub(crate) fn len(&self) -> usize { self.events.len() }
    pub(crate) fn bytes(&self) -> usize { self.bytes }
    pub(crate) fn complete(mut self) { self.explicitly_settled = true; }
    pub(crate) fn fail(mut self) {
        self.shared.fault(QueueError::BatchFailed); self.explicitly_settled = true;
    }
}
impl Drop for Batch {
    fn drop(&mut self) {
        if !self.explicitly_settled { self.shared.fault(QueueError::UnsettledBatch); }
        self.events.clear(); // release actual quota BEFORE making batch slot free
        self.shared.batch_active.store(false, Ordering::Release);
    }
}

pub(crate) fn queue(limits: QueueLimits) -> Result<(Ingress, EventQueue, QueueControl), QueueError> {
    let limits = limits.validate()?;
    let shared = Arc::new(Shared { limits, closed: AtomicBool::new(false), first_fault: AtomicU8::new(0),
        retained_count: AtomicUsize::new(0), retained_bytes: AtomicUsize::new(0), batch_active: AtomicBool::new(false) });
    let (tx, rx) = mpsc::sync_channel(limits.max_count);
    Ok((Ingress { tx, shared: shared.clone() }, EventQueue { rx, shared: shared.clone(), lookahead: None },
        QueueControl { shared }))
}
