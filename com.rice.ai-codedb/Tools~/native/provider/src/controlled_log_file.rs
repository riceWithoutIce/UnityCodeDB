// Rice-authored explicitly owned Windows log sink, MIT. Opt-in only.
use super::{LogError,LogSink,SinkFacts};
use std::fs::{File,OpenOptions};
use std::io::Write;
use std::os::windows::io::IntoRawHandle;
use std::path::Path;
use windows_sys::Win32::Foundation::{CloseHandle,HANDLE};

/// Trusted local primitive seam, not a caller-selected runtime capability.
/// into_raw transfers exclusive ownership exactly once and must not panic.
pub(crate) trait FilePort:Send+'static {
    fn write_all(&mut self,bytes:&[u8])->Result<(),()>;
    fn sync_data(&mut self)->Result<(),()>;
    fn into_raw(self)->usize;
}
impl FilePort for File {
    fn write_all(&mut self,bytes:&[u8])->Result<(),()> {Write::write_all(self,bytes).map_err(|_|())}
    fn sync_data(&mut self)->Result<(),()> {File::sync_data(self).map_err(|_|())}
    fn into_raw(self)->usize {self.into_raw_handle() as usize}
}
/// A failed close leaves the original raw identity unknown/retained. Neither
/// caller nor implementation may retry or close that identity on Drop.
pub(crate) trait ClosePort:Send+'static {fn close(&mut self,owned:usize)->bool;}
pub(crate) struct WindowsClose;
impl ClosePort for WindowsClose {
    fn close(&mut self,owned:usize)->bool {unsafe {CloseHandle(owned as HANDLE)!=0}}
}

pub(crate) struct FileSink<F:FilePort=File,C:ClosePort=WindowsClose> {
    file:Option<F>,closer:C,unknown_close:Option<usize>,
    facts:SinkFacts,first_fault:Option<LogError>,
}
impl FileSink<File,WindowsClose> {
    /// Later service startup must register this activity/returned sink before
    /// exposing a producer. No directories, fallback path or global logger.
    pub(crate) fn open(path:&Path)->Result<Self,LogError> {
        let file=OpenOptions::new().create(true).append(true).open(path).map_err(|_|LogError::Write)?;
        Ok(Self::from_file(file,WindowsClose))
    }
}
impl<F:FilePort,C:ClosePort> FileSink<F,C> {
    pub(crate) fn from_file(file:F,closer:C)->Self {
        Self {file:Some(file),closer,unknown_close:None,
            facts:SinkFacts {flushed:false,closed:false},first_fault:None}
    }
    pub(crate) fn facts(&self)->SinkFacts {self.facts}
    pub(crate) fn file_retained(&self)->bool {self.file.is_some()}
    pub(crate) fn unknown_close(&self)->Option<usize> {self.unknown_close}
}
impl<F:FilePort,C:ClosePort> LogSink for FileSink<F,C> {
    fn write(&mut self,bytes:&[u8])->Result<(),LogError> {
        if let Some(error)=self.first_fault {return Err(error);}
        if self.facts.closed {return Err(LogError::Write);}
        // Install the sticky fault BEFORE calling an external primitive: an
        // unwind caught by the owner must never permit another write attempt.
        self.first_fault=Some(LogError::Write);
        self.file.as_mut().ok_or(LogError::Write)?.write_all(bytes).map_err(|_|LogError::Write)?;
        self.first_fault=None;Ok(())
    }
    fn finish(&mut self)->Result<SinkFacts,LogError> {
        if let Some(error)=self.first_fault {return Err(error);}
        if self.facts.closed {return Ok(self.facts);}
        self.first_fault=Some(LogError::Finish);
        self.file.as_mut().ok_or(LogError::Finish)?.sync_data().map_err(|_|LogError::Finish)?;
        self.facts.flushed=true;
        // File::drop cannot supply an observed close result. Explicitly transfer
        // exclusive ownership, retaining raw identity BEFORE the one close call.
        let raw=self.file.take().ok_or(LogError::Finish)?.into_raw();
        self.unknown_close=Some(raw);self.first_fault=Some(LogError::Close);
        if !self.closer.close(raw) {return Err(LogError::Close);}
        self.unknown_close=None;self.facts.closed=true;self.first_fault=None;
        Ok(self.facts)
    }
}
impl<F:FilePort,C:ClosePort> Drop for FileSink<F,C> {
    fn drop(&mut self) {
        // Only explicit successful finish may release this owned file. A failed
        // or prematurely discarded sink must not silently File::drop-close or
        // retry an unknown close. Normal owner retains the actual sink itself.
        if let Some(file)=self.file.take() {std::mem::forget(file);}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::panic::{catch_unwind,AssertUnwindSafe};
    use std::sync::{Arc,Mutex};

    #[derive(Default)]
    struct Trace {events:Vec<&'static str>,payload:Vec<u8>,file_drops:usize}
    struct FakeFile {trace:Arc<Mutex<Trace>>,write_fail:bool,sync_fail:bool}
    impl FilePort for FakeFile {
        fn write_all(&mut self,bytes:&[u8])->Result<(),()> {
            let mut trace=self.trace.lock().unwrap();trace.events.push("write");
            if self.write_fail {Err(())}else{trace.payload.extend_from_slice(bytes);Ok(())}
        }
        fn sync_data(&mut self)->Result<(),()> {
            self.trace.lock().unwrap().events.push("sync");if self.sync_fail {Err(())}else{Ok(())}
        }
        fn into_raw(self)->usize {
            self.trace.lock().unwrap().events.push("transfer");
            // Model moving the descriptor out of its file owner, not closing it.
            std::mem::forget(self);71
        }
    }
    impl Drop for FakeFile {fn drop(&mut self) {self.trace.lock().unwrap().file_drops+=1;}}
    struct FakeClose {trace:Arc<Mutex<Trace>>,fail:bool,panic:bool}
    impl ClosePort for FakeClose {
        fn close(&mut self,owned:usize)->bool {
            assert_eq!(owned,71);self.trace.lock().unwrap().events.push("close");
            assert!(!self.panic,"fake close panic");!self.fail
        }
    }
    fn sink(write_fail:bool,sync_fail:bool,close_fail:bool,close_panic:bool)
        ->(FileSink<FakeFile,FakeClose>,Arc<Mutex<Trace>>) {
        let trace=Arc::new(Mutex::new(Trace::default()));
        (FileSink::from_file(FakeFile {trace:trace.clone(),write_fail,sync_fail},
            FakeClose {trace:trace.clone(),fail:close_fail,panic:close_panic}),trace)
    }
    #[test]
    fn writes_then_syncs_transfers_and_observes_one_explicit_close() {
        let (mut sink,trace)=sink(false,false,false,false);
        sink.write(b"hello\n").unwrap();let facts=sink.finish().unwrap();
        assert!(facts.flushed&&facts.closed);assert!(!sink.file_retained());assert_eq!(sink.unknown_close(),None);
        sink.finish().unwrap();assert_eq!(sink.write(b"late"),Err(LogError::Write));drop(sink);
        let trace=trace.lock().unwrap();assert_eq!(trace.events,vec!["write","sync","transfer","close"]);
        assert_eq!(trace.payload,b"hello\n");assert_eq!(trace.file_drops,0);
    }
    #[test]
    fn first_write_error_retains_file_and_forbids_write_finish_retry() {
        let (mut sink,trace)=sink(true,false,false,false);
        assert_eq!(sink.write(b"line"),Err(LogError::Write));assert!(sink.file_retained());
        assert_eq!(sink.write(b"retry"),Err(LogError::Write));assert!(matches!(sink.finish(),Err(LogError::Write)));
        assert!(!sink.facts().flushed&&!sink.facts().closed);assert_eq!(sink.unknown_close(),None);
        assert_eq!(trace.lock().unwrap().events,vec!["write"]);
    }
    #[test]
    fn sync_failure_retains_file_without_close_or_retry() {
        let (mut sink,trace)=sink(false,true,false,false);
        assert!(matches!(sink.finish(),Err(LogError::Finish)));assert!(sink.file_retained());
        assert!(matches!(sink.finish(),Err(LogError::Finish)));assert_eq!(sink.write(b"late"),Err(LogError::Finish));
        assert!(!sink.facts().flushed&&!sink.facts().closed);assert_eq!(sink.unknown_close(),None);
        assert_eq!(trace.lock().unwrap().events,vec!["sync"]);
    }
    #[test]
    fn failed_close_retains_unknown_identity_without_retry_or_drop_close() {
        let (mut sink,trace)=sink(false,false,true,false);
        assert!(matches!(sink.finish(),Err(LogError::Close)));assert_eq!(sink.unknown_close(),Some(71));
        assert!(sink.facts().flushed&&!sink.facts().closed);assert!(!sink.file_retained());
        assert!(matches!(sink.finish(),Err(LogError::Close)));assert_eq!(sink.write(b"late"),Err(LogError::Close));
        drop(sink);assert_eq!(trace.lock().unwrap().events,vec!["sync","transfer","close"]);
    }
    #[test]
    fn close_panic_keeps_sticky_failure_and_original_raw_identity() {
        let (mut sink,trace)=sink(false,false,false,true);
        assert!(catch_unwind(AssertUnwindSafe(||sink.finish())).is_err());
        assert_eq!(sink.unknown_close(),Some(71));assert!(matches!(sink.finish(),Err(LogError::Close)));
        drop(sink);assert_eq!(trace.lock().unwrap().events,vec!["sync","transfer","close"]);
    }
    #[test]
    fn premature_drop_never_uses_implicit_file_destructor_as_completion() {
        let (sink,trace)=sink(false,false,false,false);drop(sink);
        let trace=trace.lock().unwrap();assert_eq!(trace.file_drops,0);assert!(trace.events.is_empty());
    }
}
