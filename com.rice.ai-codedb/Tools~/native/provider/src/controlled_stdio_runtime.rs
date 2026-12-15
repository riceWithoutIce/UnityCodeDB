// Rice-authored opt-in experiment composition, MIT. No legacy entry fallback.
// This module is compiled offline; real IO requires its own exact run card.
use crate::controlled_config::ConfigLimits;
use crate::controlled_host::{self, RunPaths, WindowsLimits};
use crate::controlled_log::LogLimits;
use crate::controlled_stdio::{canonical, Context, Engine, Error, Limits, Phase, Port, PrepareIngress, WRITE_MAX};
use crate::controlled_semantic_prepare::PrepareLimits;
use crate::controlled_watch::Cutoff;
use crate::controlled_stdio_driver::{Driver, IoError, Reader, ReadProgress, Writer};
use crate::controlled_stdio_host::{HostPort, RawClock};
use crate::controlled_watch::apply::PathLimits;
use crate::controlled_watch::business::ServiceLimits;
use crate::controlled_watch::events::QueueLimits;
use crate::controlled_watch::project::InputLimits;
use crate::controlled_watch::windows::NativeLimits;
use crate::qpc::QpcClock;
use serde_json::Value;
use std::sync::mpsc::{self, Receiver, SyncSender, TryRecvError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

#[derive(Debug)]
pub struct RuntimeFailure;
/// Privacy-preserving diagnostic only. The fields are fixed local labels and
/// never contain descriptor, nonce, query, path or operating-system error text.
/// This is neither a service-stop receipt nor permission to retry the launch.
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub struct RuntimeDiagnosticFailure {phase:Option<&'static str>,code:&'static str,reported:bool}
impl RuntimeDiagnosticFailure {
    fn new(phase:&'static str,code:&'static str)->Self {Self {phase:Some(phase),code,reported:false}}
    // Post-bootstrap cleanup/runtime failures must not masquerade as startup.
    fn after_startup()->Self {Self {phase:None,code:"",reported:false}}
    pub fn diagnostic_line(&self)->Option<String> {
        self.phase.map(|phase|format!("codedb-startup-failure/v1 phase={} code={}",phase,self.code))
    }
    /// Emit at most once, before potentially lengthy resource cleanup. Calling
    /// this again from the entry point cannot duplicate or replace the fault.
    pub fn report(&mut self) {
        if !self.reported {if let Some(line)=self.diagnostic_line(){eprintln!("{line}");}self.reported=true;}
    }
}
fn protocol_failure(error:Error,first_write:bool)->RuntimeDiagnosticFailure {
    let code=match error {
        Error::Schema=>"PROTOCOL_SCHEMA",Error::Capacity=>"PROTOCOL_CAPACITY",
        Error::Busy=>"PROTOCOL_BUSY",Error::Closed=>"PROTOCOL_CLOSED",
        Error::Binding=>"PROTOCOL_BINDING",Error::Clock=>"PROTOCOL_CLOCK",
        Error::Expired=>"PROTOCOL_EXPIRED",Error::Port=>"PROTOCOL_PORT",
        Error::Protocol=>"PROTOCOL_INVALID",Error::Write=>"PROTOCOL_WRITE",
    };
    RuntimeDiagnosticFailure::new(if first_write {"first-response"}else{"protocol-bootstrap"},code)
}
struct SemanticStartup { digest:[u8;32], limits:PrepareLimits, cutoff:Cutoff, service:ServiceLimits }
struct Descriptor { run: String, context: Context, semantic:Option<SemanticStartup>, deterministic: bool, backend: bool }
fn descriptor(text: &str) -> Result<Descriptor, RuntimeFailure> { descriptor_mode(text,false) }
fn backend_descriptor(text: &str) -> Result<Descriptor, RuntimeFailure> { descriptor_mode(text,true) }
fn descriptor_mode(text: &str, backend:bool) -> Result<Descriptor, RuntimeFailure> {
    if text.len() > 8192 { return Err(RuntimeFailure); }
    let v: Value = serde_json::from_str(text).map_err(|_| RuntimeFailure)?;
    fn exact(v: &Value, keys: &[&str]) -> bool {
        v.as_object().is_some_and(|o| o.len() == keys.len() && keys.iter().all(|k| o.contains_key(*k)))
    }
    fn s(v: &Value, k: &str) -> Result<String, RuntimeFailure> {
        v[k].as_str().map(str::to_owned).ok_or(RuntimeFailure)
    }
    let deterministic = v.get("query_profile").is_some();
    let base = if deterministic { ["run_root", "context", "query_profile"].as_slice() } else { ["run_root", "context"].as_slice() };
    let with_semantic = if deterministic { ["run_root", "context", "query_profile", "semantic_prepare"].as_slice() }
        else { ["run_root", "context", "semantic_prepare"].as_slice() };
    let shape=if backend {exact(&v,&["runtime_root","context","query_profile"])}
        else {exact(&v,base)||exact(&v,with_semantic)};
    if canonical(&v)!=text||!shape {return Err(RuntimeFailure);}
    if deterministic && s(&v, "query_profile")? != "codedb-deterministic-v1" { return Err(RuntimeFailure); }
    let c = &v["context"];
    if !exact(c, &["project_identity", "binding", "provider_identity", "host_source_id", "project_root", "domain_id", "frequency"]) {
        return Err(RuntimeFailure);
    }
    let run = s(&v, if backend {"runtime_root"}else{"run_root"})?;
    let project = s(c, "project_root")?;
    let paths = if backend {
        RunPaths::backend(&project,&run,c["binding"]["lifecycle_id"].as_str().ok_or(RuntimeFailure)?,
            c["binding"]["owner_epoch"].as_str().ok_or(RuntimeFailure)?,2048)
    }else{RunPaths::new(&run,2048)}.map_err(|_|RuntimeFailure)?;
    // No path normalization/alternate selector fallback at the trust boundary.
    if project != paths.project() || run.contains('\\') { return Err(RuntimeFailure); }
    let context=Context {
        project_identity:s(c,"project_identity")?, binding:c["binding"].clone(), provider_identity:c["provider_identity"].clone(),
        host_source_id:s(c,"host_source_id")?, project_root:project, domain_id:s(c,"domain_id")?,
        frequency:c["frequency"].as_u64().ok_or(RuntimeFailure)?,
    };
    let semantic=if let Some(p)=v.get("semantic_prepare") {
        if !exact(p,&["expected_manifest_sha256","deadline_proof","limits","service"]) {return Err(RuntimeFailure);}
        let digest_text=s(p,"expected_manifest_sha256")?;
        if digest_text.len()!=64 {return Err(RuntimeFailure);}
        let mut digest=[0;32];
        for (i,part) in digest_text.as_bytes().chunks_exact(2).enumerate() {
            if !part.iter().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(b)){return Err(RuntimeFailure);}
            digest[i]=u8::from_str_radix(std::str::from_utf8(part).map_err(|_|RuntimeFailure)?,16).map_err(|_|RuntimeFailure)?;
        }
        let proof=&p["deadline_proof"];
        if !exact(proof,&["clock_contract","domain_id","frequency","deadline_ticks"])
            || s(proof,"clock_contract")?!="qpc-ticks-v1" || s(proof,"domain_id")?!=context.domain_id {return Err(RuntimeFailure);}
        let decimal=|key:&str|->Result<i64,RuntimeFailure>{let value=s(proof,key)?;if value.is_empty() || value.len()>19
            || value.starts_with('0') || !value.bytes().all(|b|b.is_ascii_digit()) {return Err(RuntimeFailure);}value.parse().map_err(|_|RuntimeFailure)};
        let frequency=decimal("frequency")?;let ticks=decimal("deadline_ticks")?;
        if frequency<=0 || frequency as u64!=context.frequency || ticks<=1 {return Err(RuntimeFailure);}
        let l=&p["limits"];
        let keys=["manifest_bytes","tokenizer_bytes","model_bytes","config_bytes","total_input_bytes","header_bytes","rows","dims","model_f32_bytes","json_depth","json_nodes","json_string_bytes","vocab_entries","max_units","max_text_bytes","total_text_bytes","vector_bytes","working_bytes"];
        if !exact(l,&keys) {return Err(RuntimeFailure);}
        let n=|v:&Value,key:&str|->Result<usize,RuntimeFailure>{v[key].as_u64().filter(|n|*n>0 && *n<=9_007_199_254_740_991)
            .and_then(|n|usize::try_from(n).ok()).ok_or(RuntimeFailure)};
        let prepare=PrepareLimits {manifest_bytes:n(l,"manifest_bytes")?,tokenizer_bytes:n(l,"tokenizer_bytes")?,model_bytes:n(l,"model_bytes")?,config_bytes:n(l,"config_bytes")?,
            total_input_bytes:n(l,"total_input_bytes")?,header_bytes:n(l,"header_bytes")?,rows:n(l,"rows")?,dims:n(l,"dims")?,model_f32_bytes:n(l,"model_f32_bytes")?,
            json_depth:n(l,"json_depth")?,json_nodes:n(l,"json_nodes")?,json_string_bytes:n(l,"json_string_bytes")?,vocab_entries:n(l,"vocab_entries")?,max_units:n(l,"max_units")?,
            max_text_bytes:n(l,"max_text_bytes")?,total_text_bytes:n(l,"total_text_bytes")?,vector_bytes:n(l,"vector_bytes")?,working_bytes:n(l,"working_bytes")?};
        let service=&p["service"];
        if !exact(service,&["query_bytes","reply_bytes","total_bytes"]) {return Err(RuntimeFailure);}
        let query=n(service,"query_bytes")?;let reply=n(service,"reply_bytes")?;
        if query<prepare.total_input_bytes.max(128) || reply<4096 || prepare.json_depth>64 || prepare.total_input_bytes>u32::MAX as usize
            || [prepare.manifest_bytes,prepare.tokenizer_bytes,prepare.model_bytes,prepare.config_bytes].iter().any(|n|*n>prepare.total_input_bytes) {return Err(RuntimeFailure);}
        Some(SemanticStartup {digest,limits:prepare,cutoff:Cutoff {ticks,frequency,domain:domain(&context.domain_id)?},service:ServiceLimits::new(query,reply,n(service,"total_bytes")?).map_err(|_|RuntimeFailure)?})
    }else{None};
    if deterministic && semantic.is_some() { return Err(RuntimeFailure); }
    Ok(Descriptor {run,context,semantic,deterministic,backend})
}
fn domain(text: &str) -> Result<[u8;16],RuntimeFailure> {
    if text.len()!=32 || !text.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)) { return Err(RuntimeFailure); }
    let mut value=[0;16];
    for (i,part) in text.as_bytes().chunks_exact(2).enumerate() {
        value[i]=u8::from_str_radix(std::str::from_utf8(part).map_err(|_|RuntimeFailure)?,16).map_err(|_|RuntimeFailure)?;
    }
    Ok(value)
}
fn limits(frequency:i64)->Result<WindowsLimits,RuntimeFailure> {
    Ok(WindowsLimits {max_path_bytes:2048,max_config_bytes:8192,
        input:InputLimits {max_root_utf16:1024,max_name_utf16:256,max_relative_utf8:256,max_watch_roots:1,max_watch_root_bytes:4096},
        paths:PathLimits {max_known_count:64,max_known_bytes:16384,max_pending_count:64,max_pending_bytes:16384,
            max_apply_count:32,max_apply_bytes:8192,max_single_path_bytes:256,max_total_count:192,max_total_bytes:49152,max_prefix_scan:128},
        native:NativeLimits {max_watch_slots:1,max_path_utf16_units:1024,max_retained_path_utf16_units:1024,
            max_command_payload_bytes:4096,command_wait_ticks:frequency,poll_milliseconds:2,
            queue:QueueLimits {max_count:64,max_bytes:262144,max_single_bytes:4096,max_batch_count:32,max_batch_bytes:131072}},
        config:ConfigLimits::new(8192,16384,Duration::from_millis(100)).map_err(|_|RuntimeFailure)?,
        log:LogLimits::new(256,32768,128).map_err(|_|RuntimeFailure)?,
        service:ServiceLimits::new(128,4096,4224).map_err(|_|RuntimeFailure)?})
}

type Handle = *mut std::ffi::c_void;
#[link(name="kernel32")]
unsafe extern "system" {
    fn GetStdHandle(which:u32)->Handle;
    fn GetFileType(handle:Handle)->u32;
    fn GetLastError()->u32;
    fn PeekNamedPipe(handle:Handle,buffer:*mut u8,size:u32,read:*mut u32,available:*mut u32,left:*mut u32)->i32;
    fn ReadFile(handle:Handle,buffer:*mut u8,size:u32,read:*mut u32,overlapped:*mut std::ffi::c_void)->i32;
    fn WriteFile(handle:Handle,buffer:*const u8,size:u32,written:*mut u32,overlapped:*mut std::ffi::c_void)->i32;
    fn GetCurrentProcess()->Handle;
    fn DuplicateHandle(source:Handle,handle:Handle,target:Handle,result:*mut Handle,access:u32,inherit:i32,options:u32)->i32;
    fn CloseHandle(handle:Handle)->i32;
}
fn pipe(which:u32)->Result<Handle,RuntimeFailure> {
    // SAFETY: no retained pointer; the borrowed standard handle stays open for
    // this process lifetime. Reject console/file handles rather than changing mode.
    let handle=unsafe{GetStdHandle(which)};
    if handle.is_null() || handle as isize == -1 || unsafe{GetFileType(handle)}!=3 {return Err(RuntimeFailure);}
    Ok(handle)
}
struct PipeReader(Handle);
impl Reader for PipeReader {
    fn read(&mut self,scratch:&mut [u8])->Result<ReadProgress,IoError> {
        let mut available=0;
        // SAFETY: handle was checked as a pipe; output pointer is writable.
        if unsafe{PeekNamedPipe(self.0,std::ptr::null_mut(),0,std::ptr::null_mut(),&mut available,std::ptr::null_mut())}==0 {
            return if unsafe{GetLastError()}==109 {Ok(ReadProgress::Eof)}else{Err(IoError::Failed)};
        }
        if available==0 {return Ok(ReadProgress::Pending);}
        let count=(available as usize).min(scratch.len());let mut read=0;
        // Only this reader consumes stdin, so Peek's available bytes cannot be
        // consumed by another local reader. No blocking read for absent data.
        if unsafe{ReadFile(self.0,scratch.as_mut_ptr(),count as u32,&mut read,std::ptr::null_mut())}==0 {
            return Err(IoError::Failed);
        }
        if read==0 {Ok(ReadProgress::Eof)}else{Ok(ReadProgress::Bytes(read as usize))}
    }
}
struct OwnedHandle(isize);
impl Drop for OwnedHandle {fn drop(&mut self){unsafe{CloseHandle(self.0 as Handle)};}}
struct PipeWriter {
    sender:Option<SyncSender<Vec<u8>>>, completed:Receiver<Result<usize,IoError>>,
    worker:Option<JoinHandle<()>>, inflight:Option<usize>,
}
impl PipeWriter {
    fn open(handle:Handle)->Result<Self,RuntimeFailure> {
        let process=unsafe{GetCurrentProcess()};let mut copy=std::ptr::null_mut();
        // The worker owns a non-inheritable duplicate; it never closes stdout's
        // original process handle. SAME_ACCESS=2, no extra privilege requested.
        if unsafe{DuplicateHandle(process,handle,process,&mut copy,0,0,2)}==0 {return Err(RuntimeFailure);}
        let owned=OwnedHandle(copy as isize);
        let (sender,input)=mpsc::sync_channel::<Vec<u8>>(1);
        let (output,completed)=mpsc::sync_channel(1);
        let worker=thread::Builder::new().name("controlled-stdio-writer".into()).spawn(move||{
            let owned=owned;
            while let Ok(bytes)=input.recv() {
                let mut offset=0;let mut failed=false;
                while offset<bytes.len() {
                    let mut written=0;
                    // SAFETY: this worker exclusively writes the held duplicate;
                    // bytes remain alive until each synchronous call completes.
                    let ok=unsafe{WriteFile(owned.0 as Handle,bytes[offset..].as_ptr(),(bytes.len()-offset) as u32,&mut written,std::ptr::null_mut())};
                    if ok==0 || written==0 || written as usize>bytes.len()-offset {failed=true;break;}
                    offset+=written as usize;
                }
                if output.send(if failed{Err(IoError::Failed)}else{Ok(offset)}).is_err(){break;}
                if failed{break;}
            }
            drop(owned);
        }).map_err(|_|RuntimeFailure)?;
        Ok(Self{sender:Some(sender),completed,worker:Some(worker),inflight:None})
    }
    fn finish(&mut self,deadline:Instant)->bool {
        self.sender.take();
        while self.worker.as_ref().is_some_and(|w|!w.is_finished()) && Instant::now()<deadline {thread::sleep(Duration::from_millis(2));}
        if self.worker.as_ref().is_some_and(|w|w.is_finished()) {return self.worker.take().unwrap().join().is_ok();}
        false // A blocked IO is unknown, never a fake successful cancellation.
    }
}
impl Writer for PipeWriter {
    fn write(&mut self,bytes:&[u8])->Result<usize,IoError> {
        if let Some(length)=self.inflight {
            if bytes.len()!=length {return Err(IoError::Failed);}
            return match self.completed.try_recv() {
                Ok(result)=>{self.inflight=None;result},Err(TryRecvError::Empty)=>Err(IoError::Pending),_=>Err(IoError::Failed),
            };
        }
        if bytes.is_empty() || bytes.len()>WRITE_MAX {return Err(IoError::Failed);}
        self.sender.as_ref().ok_or(IoError::Failed)?.try_send(bytes.to_vec()).map_err(|_|IoError::Failed)?;
        self.inflight=Some(bytes.len());Err(IoError::Pending)
    }
    fn flush(&mut self)->Result<(),IoError> {
        // WriteFile completion delivers to the pipe. FlushFileBuffers would
        // wait for the peer's read and is not a transport delivery credential.
        if self.inflight.is_none(){Ok(())}else{Err(IoError::Pending)}
    }
}

/// Experimental profile only: prepared fresh run tree, trusted descriptor,
/// explicit inherited pipes, 120s scenario plus 30s abnormal cleanup. This does
/// not attest a descriptor's Provider hash or qualify an R1 clock domain; the
/// trusted launch owner must bind those to its fixed artifact before a real run.
pub fn run(text:&str)->Result<(),RuntimeDiagnosticFailure> {
    run_descriptor(descriptor(text).map_err(|_|RuntimeDiagnosticFailure::new("descriptor","DESCRIPTOR_INVALID"))?)
}
/// Explicit product-owned entry: actual project paths, no experimental
/// descriptor fallback, no semantic preparation and no experiment lifetime cap.
/// Native/resource identity and admission still belong to the original owner.
pub fn run_backend(text:&str)->Result<(),RuntimeDiagnosticFailure> {
    run_descriptor(backend_descriptor(text).map_err(|_|RuntimeDiagnosticFailure::new("descriptor","DESCRIPTOR_INVALID"))?)
}
fn run_descriptor(descriptor:Descriptor)->Result<(),RuntimeDiagnosticFailure> {
    // Validate/copy this selector before acquiring any worker or native IO.
    let tenure=if descriptor.backend {
        Some((descriptor.context.binding["lifecycle_id"].as_str()
            .ok_or_else(||RuntimeDiagnosticFailure::new("descriptor","DESCRIPTOR_INVALID"))?.to_owned(),
            descriptor.context.binding["owner_epoch"].as_str()
            .ok_or_else(||RuntimeDiagnosticFailure::new("descriptor","DESCRIPTOR_INVALID"))?.to_owned()))
    }else{None};
    let mut clock=QpcClock::open().map_err(|_|RuntimeDiagnosticFailure::new("host-assemble","CLOCK_UNAVAILABLE"))?;
    let sample=clock.read().map_err(|_|RuntimeDiagnosticFailure::new("host-assemble","CLOCK_UNAVAILABLE"))?;
    if u64::try_from(sample.frequency).ok()!=Some(descriptor.context.frequency){
        return Err(RuntimeDiagnosticFailure::new("host-assemble","CLOCK_MISMATCH"));
    }
    let domain=domain(&descriptor.context.domain_id).map_err(|_|RuntimeDiagnosticFailure::new("descriptor","DESCRIPTOR_INVALID"))?;
    let mut reader=PipeReader(pipe((-10i32) as u32)
        .map_err(|_|RuntimeDiagnosticFailure::new("pipe-open","STDIN_PIPE_INVALID"))?);
    let output=pipe((-11i32) as u32).map_err(|_|RuntimeDiagnosticFailure::new("pipe-open","STDOUT_PIPE_INVALID"))?;
    // Validate the entire context before any resource-owning assembly.
    descriptor.context.validate().map_err(|_|RuntimeDiagnosticFailure::new("descriptor","DESCRIPTOR_INVALID"))?;
    // Acquire the IO worker before the resource-bearing host; if host preflight
    // fails, explicitly finish this idle writer instead of detaching a thread.
    let mut writer=PipeWriter::open(output).map_err(|_|RuntimeDiagnosticFailure::new("pipe-open","WRITER_OPEN_FAILED"))?;
    let mut host_limits=limits(sample.frequency).map_err(|_|RuntimeDiagnosticFailure::new("host-assemble","LIMITS_INVALID"))?;
    if let Some(semantic)=descriptor.semantic.as_ref() {
        if sample.ticks>=semantic.cutoff.ticks-1 {
            let mut failure=RuntimeDiagnosticFailure::new("protocol-bootstrap","PREPARATION_INVALID");failure.report();
            writer.finish(Instant::now()+Duration::from_secs(30));return Err(failure);
        }
        host_limits.service=semantic.service;
    }
    let assembled=if descriptor.backend {
        controlled_host::assemble_backend_windows(&descriptor.context.project_root,&descriptor.run,
            tenure.as_ref().map(|t|t.0.as_str()).unwrap_or(""),tenure.as_ref().map(|t|t.1.as_str()).unwrap_or(""),domain,host_limits)
    }else{controlled_host::assemble_windows(&descriptor.run,domain,host_limits)};
    let host=match assembled {
        Ok(host)=>host,
        Err(_)=>{
            let mut failure=RuntimeDiagnosticFailure::new("host-assemble","HOST_ASSEMBLY_FAILED");failure.report();
            writer.finish(Instant::now()+Duration::from_secs(30));return Err(failure);
        }
    };
    let engine=if descriptor.deterministic {
        Engine::new_deterministic(descriptor.context,Limits{query_bytes:128,max_results:50,response_bytes:8192},HostPort::new(host,1),RawClock(clock))
    } else {
        Engine::new(descriptor.context,Limits{query_bytes:128,max_results:50,response_bytes:8192},HostPort::new(host,1),RawClock(clock))
    }.map_err(|_|RuntimeDiagnosticFailure::new("protocol-bootstrap","ENGINE_INVALID"))?;
    let mut driver=Driver::new(engine,writer);
    let until=if descriptor.backend {None}else{Some(Instant::now()+Duration::from_secs(120))};
    let mut scratch=[0u8;WRITE_MAX];
    let mut first_response_completed=false;
    let mut bootstrap_completed=false;
    let mut failure_during_first_write=false;
    let outcome=(||->Result<(),Error>{
        if let Some(semantic)=descriptor.semantic {
            driver.configure_preparation_ingress(PrepareIngress::new(semantic.digest,semantic.limits,semantic.cutoff))?;
        }
        loop {
            if until.is_some_and(|cutoff|Instant::now()>=cutoff){return Err(Error::Expired);}
            driver.poll()?;
            // first-response names the native's first response WRITE attempt,
            // not delivery or observation by Node. A read/parse fault before
            // output exists remains protocol-bootstrap.
            failure_during_first_write=!first_response_completed&&driver.output_pending();
            driver.write_step()?;
            failure_during_first_write=false;
            if driver.phase()==Phase::AwaitNotification {first_response_completed=true;}
            if driver.phase()==Phase::Ready {bootstrap_completed=true;}
            // Do not admit the next protocol phase while the sole writer still
            // owns an unconfirmed frame; immediate peer replies stay ordered.
            if driver.output_pending() { thread::sleep(Duration::from_millis(1)); continue; }
            let quiesced=driver.phase()==Phase::Quiesced;
            if driver.read_step(&mut reader,&mut scratch)?==ReadProgress::Eof {
                return if quiesced {Ok(())}else{Err(Error::Closed)};
            }
            thread::sleep(Duration::from_millis(2));
        }
    })();
    let mut original_failure=outcome.as_ref().err().map(|error|if bootstrap_completed {
        RuntimeDiagnosticFailure::after_startup()
    }else{protocol_failure(*error,failure_during_first_write)});
    // Preserve and emit the original protocol error before cleanup. Later
    // writer/host settlement failures can never overwrite this evidence.
    if let Some(failure)=original_failure.as_mut(){failure.report();}
    let (engine,mut writer)=driver.into_parts();
    let cleanup=Instant::now()+Duration::from_secs(30);
    // Engine retains the actual Response lease until the original writer has
    // finished. Unknown WriteFile termination preserves both owners intact.
    let writer_joined=writer.finish(cleanup);
    if !writer_joined {
        std::mem::forget(engine);std::mem::forget(writer);
        return Err(original_failure.unwrap_or_else(RuntimeDiagnosticFailure::after_startup));
    }
    let (mut port,_clock)=engine.into_parts();port.host.stop();
    while !port.host.facts().resources.resources_settled && Instant::now()<cleanup {
        port.poll();
        // A failed transport cannot deliver a business reply. Explicitly drop
        // only its original pending response; this is cleanup, never success.
        drop(port.host.take_response());
        thread::sleep(Duration::from_millis(2));
    }
    let settled=port.host.facts().resources.resources_settled;
    if !settled {std::mem::forget(port);} // original unresolved ownership retained to process boundary
    if outcome.is_ok() && settled && writer_joined {Ok(())}
    else{Err(original_failure.unwrap_or_else(RuntimeDiagnosticFailure::after_startup))}
}

#[cfg(test)]
#[path="controlled_stdio_runtime_tests.rs"]mod tests;
