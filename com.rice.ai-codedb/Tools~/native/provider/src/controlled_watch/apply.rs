// Rice-authored bounded watch-path ledger, MIT. No filesystem/index/log calls.
use std::any::Any;
use std::mem::{size_of, take};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

#[derive(Clone, Copy, Debug)]
pub(crate) struct PathLimits {
    pub max_known_count:usize, pub max_known_bytes:usize,
    pub max_pending_count:usize, pub max_pending_bytes:usize,
    pub max_apply_count:usize, pub max_apply_bytes:usize,
    pub max_single_path_bytes:usize, pub max_total_count:usize,
    pub max_total_bytes:usize, pub max_prefix_scan:usize,
}
impl PathLimits {
    pub(crate) fn validate(self)->Result<Self,PathError> {
        if [self.max_known_count,self.max_known_bytes,self.max_pending_count,
            self.max_pending_bytes,self.max_apply_count,self.max_apply_bytes,
            self.max_single_path_bytes,self.max_total_count,self.max_total_bytes,
            self.max_prefix_scan].contains(&0) {
            return Err(PathError::InvalidLimits);
        }
        if self.max_single_path_bytes>self.max_known_bytes ||
            self.max_single_path_bytes>self.max_pending_bytes ||
            self.max_single_path_bytes>self.max_apply_bytes ||
            self.max_single_path_bytes>self.max_total_bytes {
            return Err(PathError::InvalidLimits);
        }
        self.max_known_count.checked_mul(size_of::<Entry>()).ok_or(PathError::InvalidLimits)?;
        self.max_pending_count.checked_mul(size_of::<Pending>()).ok_or(PathError::InvalidLimits)?;
        self.max_apply_count.checked_mul(size_of::<String>()).ok_or(PathError::InvalidLimits)?;
        self.max_total_count.checked_mul(size_of::<String>()).ok_or(PathError::InvalidLimits)?;
        Ok(self)
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PathError {
    InvalidLimits, InvalidPath, Capacity, Closed, ApplyFailed, ApplyPanicked,
    PrefixBudget, GateClosed,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ApplyOutcome { Empty, Applied { changed:usize, deleted:usize } }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct MeterFacts {pub total_count:usize,pub total_bytes:usize}
struct Accounting {
    max_count:usize,max_bytes:usize,count:AtomicUsize,bytes:AtomicUsize,
}
#[derive(Clone)]
pub(crate) struct Meter(Arc<Accounting>);
impl Meter {
    pub(crate) fn facts(&self)->MeterFacts {
        MeterFacts {total_count:self.0.count.load(Ordering::Acquire),
            total_bytes:self.0.bytes.load(Ordering::Acquire)}
    }
    fn reserve(&self,count:usize,bytes:usize)->Result<Reservation,PathError> {
        self.0.count.fetch_update(Ordering::AcqRel,Ordering::Acquire,
            |old|old.checked_add(count).filter(|v|*v<=self.0.max_count))
            .map_err(|_|PathError::Capacity)?;
        if self.0.bytes.fetch_update(Ordering::AcqRel,Ordering::Acquire,
            |old|old.checked_add(bytes).filter(|v|*v<=self.0.max_bytes)).is_err() {
            self.0.count.fetch_sub(count,Ordering::AcqRel);return Err(PathError::Capacity);
        }
        Ok(Reservation {meter:self.clone(),count,bytes})
    }
}
struct Reservation {meter:Meter,count:usize,bytes:usize}
impl Drop for Reservation {
    fn drop(&mut self) {
        self.meter.0.bytes.fetch_sub(self.bytes,Ordering::AcqRel);
        self.meter.0.count.fetch_sub(self.count,Ordering::AcqRel);
    }
}
// Field destruction order releases owned String before its quota reservation.
struct Entry {path:String,_reservation:Reservation}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Action {Changed,Deleted}
struct Pending {entry:Entry,action:Action}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct PathFacts {
    pub known_count:usize,pub known_bytes:usize,pub pending_count:usize,
    pub pending_bytes:usize,pub total_count:usize,pub total_bytes:usize,
    pub first_fault:Option<PathError>,pub closed:bool,pub panic_retained:bool,
}
/// Normalized UTF8 relative paths only. No silent normalization, truncation,
/// absolute/drive/UNC/dot components, alternate streams or legacy path fallback.
pub(crate) fn validate_relative(path:&str)->Result<(),PathError> {
    if path.is_empty() || path.contains(['\\','\0',':']) ||
        path.split('/').any(|part|part.is_empty() || part=="." || part=="..") {
        Err(PathError::InvalidPath)
    } else {Ok(())}
}
fn copy_path(path:&str)->Result<String,PathError> {
    let mut owned=String::new();
    owned.try_reserve_exact(path.len()).map_err(|_|PathError::Capacity)?;
    owned.push_str(path);Ok(owned)
}
pub(crate) struct Planner {
    limits:PathLimits,meter:Meter,known:Vec<Entry>,known_bytes:usize,
    pending:Vec<Pending>,pending_bytes:usize,first_fault:Option<PathError>,closed:bool,
    panic_payload:Option<Box<dyn Any+Send>>,
}
impl Planner {
    pub(crate) fn new(limits:PathLimits)->Result<Self,PathError> {
        let limits=limits.validate()?;
        Ok(Self {limits,meter:Meter(Arc::new(Accounting {max_count:limits.max_total_count,
            max_bytes:limits.max_total_bytes,count:AtomicUsize::new(0),bytes:AtomicUsize::new(0)})),
            known:Vec::new(),known_bytes:0,pending:Vec::new(),pending_bytes:0,
            first_fault:None,closed:false,panic_payload:None})
    }
    pub(crate) fn meter(&self)->Meter {self.meter.clone()}
    pub(crate) fn facts(&self)->PathFacts {
        let meter=self.meter.facts();
        PathFacts {known_count:self.known.len(),known_bytes:self.known_bytes,
            pending_count:self.pending.len(),pending_bytes:self.pending_bytes,
            total_count:meter.total_count,total_bytes:meter.total_bytes,
            first_fault:self.first_fault,closed:self.closed,panic_retained:self.panic_payload.is_some()}
    }
    pub(crate) fn known_contains(&self,path:&str)->bool {self.known.iter().any(|entry|entry.path==path)}
    fn open(&self)->Result<(),PathError> {
        if let Some(fault)=self.first_fault {Err(fault)}else if self.closed {Err(PathError::Closed)}else{Ok(())}
    }
    fn fail<T>(&mut self,error:PathError)->Result<T,PathError> {
        self.first_fault.get_or_insert(error);self.closed=true;Err(error)
    }
    fn checked_path(&self,path:&str)->Result<(),PathError> {
        validate_relative(path)?;
        if path.len()>self.limits.max_single_path_bytes {return Err(PathError::Capacity);}
        Ok(())
    }
    /// Bounded borrowed enumeration; even duplicate input rows consume a visit.
    /// A partial seed failure remains registered and cannot dispatch afterward.
    pub(crate) fn seed_known<'a>(&mut self,paths:impl IntoIterator<Item=&'a str>)->Result<(),PathError> {
        self.open()?;
        let mut visits=0usize;
        for path in paths {
            if visits>=self.limits.max_known_count {return self.fail(PathError::Capacity);}
            visits+=1;
            if let Err(error)=self.checked_path(path) {return self.fail(error);}
            if self.known_contains(path) {continue;}
            let count=self.known.len().checked_add(1).ok_or(PathError::Capacity);
            let bytes=self.known_bytes.checked_add(path.len()).ok_or(PathError::Capacity);
            let (Ok(count),Ok(bytes))=(count,bytes) else{return self.fail(PathError::Capacity);};
            if count>self.limits.max_known_count || bytes>self.limits.max_known_bytes {return self.fail(PathError::Capacity);}
            let reservation=match self.meter.reserve(1,path.len()) {Ok(v)=>v,Err(e)=>return self.fail(e)};
            if self.known.try_reserve(1).is_err() {return self.fail(PathError::Capacity);}
            let owned=match copy_path(path) {Ok(v)=>v,Err(e)=>return self.fail(e)};
            self.known.push(Entry {path:owned,_reservation:reservation});self.known_bytes=bytes;
        }
        Ok(())
    }
    fn insert_pending(limits:PathLimits,meter:&Meter,pending:&mut Vec<Pending>,
        pending_bytes:&mut usize,path:&str,action:Action)->Result<(),PathError> {
        if let Some(entry)=pending.iter_mut().find(|entry|entry.entry.path==path) {
            entry.action=action;return Ok(());
        }
        let count=pending.len().checked_add(1).ok_or(PathError::Capacity)?;
        let bytes=pending_bytes.checked_add(path.len()).ok_or(PathError::Capacity)?;
        if count>limits.max_pending_count || bytes>limits.max_pending_bytes {return Err(PathError::Capacity);}
        let reservation=meter.reserve(1,path.len())?;
        pending.try_reserve(1).map_err(|_|PathError::Capacity)?;
        let owned=copy_path(path)?;
        pending.push(Pending {entry:Entry {path:owned,_reservation:reservation},action});
        *pending_bytes=bytes;Ok(())
    }
    fn mark(&mut self,path:&str,action:Action)->Result<(),PathError> {
        self.open()?;
        if let Err(error)=self.checked_path(path) {return self.fail(error);}
        match Self::insert_pending(self.limits,&self.meter,&mut self.pending,&mut self.pending_bytes,path,action) {
            Ok(())=>Ok(()),Err(error)=>self.fail(error),
        }
    }
    pub(crate) fn mark_changed(&mut self,path:&str)->Result<(),PathError> {self.mark(path,Action::Changed)}
    pub(crate) fn mark_deleted(&mut self,path:&str)->Result<(),PathError> {self.mark(path,Action::Deleted)}
    /// Exact file and directory descendants, including names with dots. The
    /// prefix scan budget covers known plus existing pending rows (duplicates
    /// across both count twice). New pending rows are classified by the known
    /// scan and need no second visit. No collected/cloned subtree or directory
    /// guess; deletion replaces earlier pending changes without another copy.
    pub(crate) fn mark_deleted_prefix(&mut self,prefix:&str)->Result<(),PathError> {
        self.open()?;
        if let Err(error)=self.checked_path(prefix) {return self.fail(error);}
        let visits=self.known.len().checked_add(self.pending.len());
        if !matches!(visits,Some(count) if count<=self.limits.max_prefix_scan) {
            return self.fail(PathError::PrefixBudget);
        }
        for pending in &mut self.pending {
            let path=&pending.entry.path;
            if path==prefix || path.strip_prefix(prefix).is_some_and(|suffix|suffix.starts_with('/')) {
                pending.action=Action::Deleted;
            }
        }
        for index in 0..self.known.len() {
            let path=&self.known[index].path;
            let matched=path==prefix || path.strip_prefix(prefix).is_some_and(|suffix|suffix.starts_with('/'));
            if matched {
                let result=Self::insert_pending(self.limits,&self.meter,&mut self.pending,
                    &mut self.pending_bytes,&self.known[index].path,Action::Deleted);
                if let Err(error)=result {return self.fail(error);}
            }
        }
        Ok(())
    }
    /// Validate/preallocate post-success bookkeeping before ANY external effect.
    fn prepare_success(&mut self)->Result<(),PathError> {
        let mut count=self.known.len();let mut bytes=self.known_bytes;let mut additions=0usize;
        // Remove existing rows first so a replacement at the category limit
        // cannot overflow just because its change arrived before its deletion.
        for pending in &self.pending {
            if pending.action==Action::Deleted && self.known_contains(&pending.entry.path) {
                count-=1;bytes-=pending.entry.path.len();
            }
        }
        for pending in &self.pending {
            let exists=self.known_contains(&pending.entry.path);
            if pending.action==Action::Changed && !exists {
                count=count.checked_add(1).ok_or(PathError::Capacity)?;
                bytes=bytes.checked_add(pending.entry.path.len()).ok_or(PathError::Capacity)?;
                additions=additions.checked_add(1).ok_or(PathError::Capacity)?;
            }
        }
        if count>self.limits.max_known_count || bytes>self.limits.max_known_bytes {return Err(PathError::Capacity);}
        // Reserve all possible additions, not net additions: commit order need
        // not depend on which pending deletion happened to precede a change.
        self.known.try_reserve(additions).map_err(|_|PathError::Capacity)?;Ok(())
    }
    fn commit_success(&mut self) {
        // Free deleted known ownership before adding changed rows. Both the
        // final state and every intermediate category state stay within limits.
        for pending in &self.pending {
            if pending.action==Action::Deleted {
                if let Some(index)=self.known.iter().position(|entry|entry.path==pending.entry.path) {
                    let removed=self.known.swap_remove(index);self.known_bytes-=removed.path.len();drop(removed);
                }
            }
        }
        let pending=take(&mut self.pending);self.pending_bytes=0;
        for pending in pending {
            if pending.action==Action::Changed && !self.known_contains(&pending.entry.path) {
                self.known_bytes+=pending.entry.path.len();self.known.push(pending.entry);
            }
            // Redundant changed/deleted entries drop here; new changed Strings
            // move with their existing reservation, never clone after dispatch.
        }
    }
    /// Trusted synchronous consumer owns the Vec arguments only for its call.
    /// No event/owner/business lock is held. Original pending ownership remains
    /// until normal return, and all dispatch clones stay charged through return.
    pub(crate) fn execute(&mut self,mut is_open:impl FnMut()->bool,
        apply:impl FnOnce(Vec<String>,Vec<String>)->Result<(),()>)->Result<ApplyOutcome,PathError> {
        self.open()?;
        if !is_open() {return self.fail(PathError::GateClosed);}
        if self.pending.is_empty() {return Ok(ApplyOutcome::Empty);}
        if self.pending.len()>self.limits.max_apply_count || self.pending_bytes>self.limits.max_apply_bytes {
            return self.fail(PathError::Capacity);
        }
        if let Err(error)=self.prepare_success() {return self.fail(error);}
        // Declared before Vec owners so unwind destroys Strings BEFORE releasing
        // their aggregate quota. The closure consumes both Vecs synchronously.
        let dispatch_quota=match self.meter.reserve(self.pending.len(),self.pending_bytes) {
            Ok(value)=>value,Err(error)=>return self.fail(error),
        };
        let changed_count=self.pending.iter().filter(|entry|entry.action==Action::Changed).count();
        let deleted_count=self.pending.len()-changed_count;
        let mut changed=Vec::new();let mut deleted=Vec::new();
        if changed.try_reserve_exact(changed_count).is_err() || deleted.try_reserve_exact(deleted_count).is_err() {
            return self.fail(PathError::Capacity);
        }
        for entry in &self.pending {
            let copied=match copy_path(&entry.entry.path) {Ok(value)=>value,Err(error)=>return self.fail(error)};
            if entry.action==Action::Changed {changed.push(copied);}else{deleted.push(copied);}
        }
        // This final shared-gate observation is apply admission. A concurrent
        // retirement AFTER admission may let this same registered call finish;
        // it cannot admit a subsequent call or reset any original deadline.
        if !is_open() {return self.fail(PathError::GateClosed);}
        let result=catch_unwind(AssertUnwindSafe(||apply(changed,deleted)));
        drop(dispatch_quota);
        match result {
            Ok(Ok(()))=>{self.commit_success();Ok(ApplyOutcome::Applied {changed:changed_count,deleted:deleted_count})},
            Ok(Err(()))=>self.fail(PathError::ApplyFailed),
            Err(payload)=>{
                // First effect panic closes this planner, so there is no next
                // apply/panic or replacement payload on this owner.
                self.panic_payload=Some(payload);self.fail(PathError::ApplyPanicked)
            },
        }
    }
}

#[cfg(test)]
#[path="path_ledger_tests.rs"]
mod tests;
