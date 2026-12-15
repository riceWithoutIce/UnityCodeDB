// Rice-authored opt-in host sequencing, MIT. No wire receipt or UI readiness.
use crate::config::AppConfig;
use crate::controlled_config::{ConfigError,ConfigLimits,ConfigSource,SourceFacts};
use crate::controlled_config_file::{ConfigFileReader,ConfigFileSource,WindowsConfigReader};
use crate::controlled_log::{LogLimits,LogSink};
use crate::controlled_log::file::FileSink;
use crate::controlled_service::{ResourceError,ResourceFacts,ServiceResources};
use crate::controlled_watch::{Clock,Cutoff,OwnerFault,Proof,WatchFactory};
use crate::controlled_watch::apply::{PathLimits,Planner};
use crate::controlled_watch::business::{ReloadPort,Response,ServiceLimits,ServiceReply};
use crate::controlled_watch::project::{InputLimits,ManagerPort,ProjectPaths};
use crate::controlled_watch::reactor::Dispatch;
use crate::controlled_watch::windows::{self,NativeLimits,RawClock,WindowsFactory};
use std::path::{Path,PathBuf};
use std::sync::Arc;

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum HostError {Profile,Path,Limits,Io,AlreadyStarted,NotRunning,Protocol,
    Deadline,Watch(OwnerFault),Resource(ResourceError)}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum Phase {Prepared,Starting,Running,Stopping,LocallySettled}
#[derive(Clone,Copy,Debug)]
pub(crate) struct HostFacts {
    pub phase:Phase,pub first_fault:Option<HostError>,pub initialization_pending:bool,
    pub initialization_consumed:bool,pub resources:ResourceFacts,pub local_success:bool,
}

/// All paths are derived from one trusted, ordinary local-drive run root. This
/// is lexical validation, NOT an OS sandbox or filesystem identity attestation.
#[derive(Clone,Debug)]
pub(crate) struct RunPaths {run:String,project:String,watch:String,config:String,log:String,model:String,storage:String,backend:bool}
impl RunPaths {
    pub(crate) fn new(run:&str,max_path_bytes:usize)->Result<Self,HostError> {
        if max_path_bytes==0||run.len()>max_path_bytes {return Err(HostError::Limits);}
        let run=run.replace('\\',"/");
        let bytes=run.as_bytes();
        if bytes.len()<4||!bytes[0].is_ascii_alphabetic()||!run[1..].starts_with(":/") {return Err(HostError::Path);}
        for part in run[3..].split('/') {
            let stem=part.split('.').next().unwrap_or("").to_ascii_uppercase();
            if part.is_empty()||part=="."||part==".."||part.ends_with(['.',' '])||
                part.chars().any(|c|c<' '||[':', '*','?','"','<','>','|'].contains(&c))||
                ["CON","PRN","AUX","NUL"].contains(&stem.as_str())||
                (stem.len()==4&&(stem.starts_with("COM")||stem.starts_with("LPT"))&&stem.as_bytes()[3].is_ascii_digit()) {
                return Err(HostError::Path);
            }
        }
        let project=format!("{run}/input/project");
        let result=Self {watch:format!("{project}/Assets"),config:format!("{run}/input/config.toml"),
            log:format!("{run}/output/activity.log"),model:format!("{run}/output/model-sentinel"),
            storage:format!("{project}/.controlled-output/storage"),run,project,backend:false};
        if [&result.run,&result.project,&result.watch,&result.config,&result.log,&result.model,&result.storage]
            .iter().any(|p|p.len()>max_path_bytes) {return Err(HostError::Limits);}
        Ok(result)
    }
    /// Product paths bind the actual project and one explicitly selected tenure.
    /// No copied source tree or legacy run-root inference is accepted.
    pub(crate) fn backend(project:&str,runtime:&str,lifecycle:&str,owner_epoch:&str,max_path_bytes:usize)->Result<Self,HostError> {
        if project.contains('\\')||runtime.contains('\\')||lifecycle.is_empty()||lifecycle.len()>128||
            !lifecycle.bytes().all(|c|c.is_ascii_alphanumeric()||[b'.',b'_',b'-'].contains(&c))||
            !lifecycle.as_bytes()[0].is_ascii_alphanumeric()||lifecycle.ends_with('.')||
            owner_epoch.len()!=32||!owner_epoch.bytes().all(|c|c.is_ascii_digit()||(b'a'..=b'f').contains(&c)) {
            return Err(HostError::Path);
        }
        // Reuse the existing local-drive/DOS-segment validator without
        // normalizing the caller's trusted spelling at this boundary.
        Self::new(project,max_path_bytes)?;
        Self::new(runtime,max_path_bytes)?;
        if runtime!=format!("{project}/Library/CodeDB/backend/{lifecycle}/{owner_epoch}") {return Err(HostError::Path);}
        let result=Self {run:runtime.to_owned(),project:project.to_owned(),watch:format!("{project}/Assets"),
            config:format!("{runtime}/config/config.toml"),log:format!("{runtime}/output/activity.log"),
            model:format!("{runtime}/output/model-sentinel"),storage:format!("{runtime}/storage"),backend:true};
        if [&result.run,&result.project,&result.watch,&result.config,&result.log,&result.model,&result.storage]
            .iter().any(|p|p.len()>max_path_bytes) {return Err(HostError::Limits);}
        Ok(result)
    }
    fn storage_config(&self)->&str {if self.backend {&self.storage[self.project.len()+1..]}else{".controlled-output/storage"}}
    fn log_config(&self)->&str {if self.backend {&self.log}else{"output/activity.log"}}
    pub(crate) fn project(&self)->&str {&self.project}
    pub(crate) fn config(&self)->&str {&self.config}
    pub(crate) fn model(&self)->&str {&self.model}
}

fn exact_table(value:&toml::Value,keys:&[&str])->bool {
    value.as_table().is_some_and(|table|table.len()==keys.len()&&keys.iter().all(|key|table.contains_key(*key)))
}
fn explicit_config(bytes:&[u8],max_bytes:usize)->Result<(AppConfig,toml::Value),ConfigError> {
    if bytes.len()>max_bytes {return Err(ConfigError::Capacity);}
    let text=std::str::from_utf8(bytes).map_err(|_|ConfigError::Parse)?;
    let value:toml::Value=toml::from_str(text).map_err(|_|ConfigError::Parse)?;
    // Validate keys before invoking AppConfig's serde defaults: in particular,
    // missing embedding.model must never probe a machine's default model path.
    if !exact_table(&value,&["scan","embedding","diagnostics","watch","storage","logging"]) {return Err(ConfigError::InvalidInput);}
    for (section,keys) in [
        ("scan",&["extensions","max_file_bytes","respect_gitignore","root_paths","include_paths","exclude_paths","skip_dirs"][..]),
        ("embedding",&["model"][..]),("diagnostics",&["timing","slow_file_ms"][..]),
        ("watch",&["enabled","poll_interval_seconds"][..]),("storage",&["enabled","dir"][..]),
        ("logging",&["enabled","file","queue_capacity","flush_interval_ms"][..]),
    ] {if !exact_table(&value[section],keys) {return Err(ConfigError::InvalidInput);}}
    let config=AppConfig::parse_bytes(bytes).map_err(|_|ConfigError::Parse)?;
    Ok((config,value))
}

#[derive(Clone)]
pub(crate) struct Profile {paths:RunPaths,initial:AppConfig,identity:toml::Value,max_bytes:usize}
impl Profile {
    pub(crate) fn parse(paths:RunPaths,bytes:&[u8],max_bytes:usize)->Result<Self,ConfigError> {
        if max_bytes==0 {return Err(ConfigError::InvalidLimits);}
        let (config,mut identity)=explicit_config(bytes,max_bytes)?;
        if !config.watch.enabled||!config.logging.enabled||!config.storage.enabled||
            config.watch.poll_interval_seconds==0||config.logging.queue_capacity==0||config.logging.flush_interval_ms==0||
            config.scan.max_file_bytes==0||config.scan.extensions.is_empty()||
            config.scan.root_paths!=["Assets"]||!config.scan.include_paths.is_empty()||
            config.embedding.model!=paths.model||config.storage.dir!=paths.storage_config()||config.logging.file!=paths.log_config() {
            return Err(ConfigError::InvalidInput);
        }
        // The experimental profile keeps its historical relative spelling;
        // the backend log is absolute; cache uses one exact project-relative
        // path to the same runtime root, preserving the existing cache contract.
        // The legacy global logger is never selected.
        identity.as_table_mut().unwrap().remove("diagnostics");
        Ok(Self {paths,initial:config,identity,max_bytes})
    }
    fn validate(&self,bytes:&[u8])->Result<(),ConfigError> {
        let (_,mut next)=explicit_config(bytes,self.max_bytes)?;
        next.as_table_mut().unwrap().remove("diagnostics");
        if next!=self.identity {return Err(ConfigError::GenerationChange);}
        Ok(())
    }
    pub(crate) fn reader<R:ConfigFileReader>(&self,reader:R)->ProfileReader<R> {
        ProfileReader {reader,profile:self.clone(),first_fault:None}
    }
}

/// Same validation on every source sample, including its first read. A rejected
/// profile is a sticky source fault, never a no-change sample or direct reload.
pub(crate) struct ProfileReader<R> {reader:R,profile:Profile,first_fault:Option<ConfigError>}
impl<R:ConfigFileReader> ConfigFileReader for ProfileReader<R> {
    fn read(&mut self,path:&Path,max_bytes:usize)->Result<Vec<u8>,ConfigError> {
        if let Some(error)=self.first_fault {return Err(error);}
        let result=(|| {
            if path!=Path::new(self.profile.paths.config()) {return Err(ConfigError::InvalidInput);}
            let bytes=self.reader.read(path,max_bytes.min(self.profile.max_bytes))?;
            self.profile.validate(&bytes)?;Ok(bytes)
        })();
        if let Err(error)=result {self.first_fault=Some(error);}
        result
    }
    fn close(&mut self)->Result<SourceFacts,ConfigError> {self.reader.close()}
}

/// Owns only sequencing and the original resources; no second worker, queue,
/// result copy, admission meter or replacement process is introduced here.
#[must_use="Keep the original controlled host through resource completion"]
pub(crate) struct ControlledHost<F:WatchFactory,C:Clock,P:ReloadPort+Send+'static,S:ConfigSource,K:LogSink> {
    resources:ServiceResources<F,C,P,S,K>,phase:Phase,first_fault:Option<HostError>,
    initialization_pending:bool,initialization_consumed:bool,
}
impl<F:WatchFactory,C:Clock,P:ReloadPort+Send+'static,S:ConfigSource,K:LogSink> ControlledHost<F,C,P,S,K> {
    pub(crate) fn new(resources:ServiceResources<F,C,P,S,K>)->Self {
        // Infallible transfer: any already-created producer is now owned here,
        // including startup failure states. Never return Err and discard it.
        let mut host=Self {resources,phase:Phase::Prepared,first_fault:None,
            initialization_pending:false,initialization_consumed:false};
        host.observe();host
    }
    fn fail(&mut self,error:HostError) {self.first_fault.get_or_insert(error);self.stop();}
    fn observe(&mut self) {
        let facts=self.resources.facts();
        if let Some(error)=facts.first_fault {self.fail(HostError::Resource(error));}
        if facts.watch.proof==Proof::Expired {self.fail(HostError::Deadline);}
        if facts.stop_requested&&self.phase!=Phase::LocallySettled {self.phase=Phase::Stopping;}
    }
    pub(crate) fn start(&mut self,revision:u64)->Result<(),HostError> {
        if self.phase!=Phase::Prepared {return Err(HostError::AlreadyStarted);}
        if revision==0 {self.fail(HostError::Profile);return Err(HostError::Profile);}
        self.resources.poll();self.observe();
        if let Some(error)=self.first_fault {return Err(error);}
        if self.phase!=Phase::Prepared {return Err(HostError::NotRunning);}
        self.phase=Phase::Starting;
        if let Err(error)=self.resources.start_watch(revision) {let error=HostError::Resource(error);self.fail(error);return Err(error);}
        match self.resources.initialize() {
            Ok(Dispatch::Submitted)=>{self.initialization_pending=true;Ok(())},
            Ok(Dispatch::Empty)=>{self.fail(HostError::Protocol);Err(HostError::Protocol)},
            Err(error)=>{let error=HostError::Resource(error);self.fail(error);Err(error)},
        }
    }
    fn running(&mut self)->Result<(),HostError> {
        self.observe();
        if let Some(error)=self.first_fault {return Err(error);}
        if self.phase!=Phase::Running {return Err(HostError::NotRunning);}
        Ok(())
    }
    pub(crate) fn find(&mut self,query:&str,max_results:u8)->Result<Dispatch,HostError> {
        self.running()?;let result=self.resources.find(query,max_results).map_err(HostError::Resource);self.observe();result
    }
    pub(crate) fn indexed_query(&mut self,query:crate::controlled_query::IndexedQuery,cutoff:Cutoff)->Result<Dispatch,HostError> {
        self.running()?;let result=self.resources.indexed_query(query,cutoff).map_err(HostError::Resource);self.observe();result
    }
    /// Does not change this host's advertised schemas or grant qualification.
    pub(crate) fn prepare_semantic(&mut self,input:crate::controlled_semantic_prepare::PrepareInput,cutoff:Cutoff)->Result<Dispatch,HostError> {
        self.running()?;let result=self.resources.prepare_semantic(input,cutoff).map_err(HostError::Resource);self.observe();result
    }
    pub(crate) fn dispatch(&mut self)->Result<Dispatch,HostError> {
        self.running()?;let result=self.resources.dispatch().map_err(HostError::Resource);self.observe();result
    }
    pub(crate) fn reload_latest(&mut self)->Result<Dispatch,HostError> {
        self.running()?;let result=self.resources.reload_latest().map_err(HostError::Resource);self.observe();result
    }
    pub(crate) fn take_response(&mut self)->Option<Response> {
        // Initialization's reply belongs to the sequencing owner. For business
        // replies return the original Response unchanged, including its lease.
        if self.initialization_pending {None}else{self.resources.take_response()}
    }
    pub(crate) fn stop(&mut self) {
        self.resources.stop();if self.phase!=Phase::LocallySettled {self.phase=Phase::Stopping;}
    }
    pub(crate) fn retire(&mut self,cutoff:Cutoff)->Result<(),OwnerFault> {
        let result=self.resources.retire(cutoff);self.stop();
        if let Err(error)=result {self.first_fault.get_or_insert(HostError::Watch(error));}
        result
    }
    pub(crate) fn poll(&mut self)->HostFacts {
        self.resources.poll();self.observe();
        if self.initialization_pending {
            if let Some(response)=self.resources.take_response() {
                let result=match response.result() {Ok(ServiceReply::Initialized)=>Ok(()),_=>Err(HostError::Protocol)};
                // Actual response destruction releases the original sole slot.
                drop(response);self.initialization_pending=false;
                match result {Ok(())=>self.initialization_consumed=true,Err(error)=>self.fail(error)}
                self.observe();
                if self.phase==Phase::Starting&&self.first_fault.is_none()&&self.initialization_consumed {self.phase=Phase::Running;}
            }
        }
        if self.phase==Phase::Stopping&&self.first_fault.is_none()&&self.resources.facts().resources_settled {
            self.phase=Phase::LocallySettled;
        }
        self.facts()
    }
    pub(crate) fn facts(&self)->HostFacts {
        let resources=self.resources.facts();
        HostFacts {phase:self.phase,first_fault:self.first_fault,initialization_pending:self.initialization_pending,
            initialization_consumed:self.initialization_consumed,resources,
            local_success:self.phase==Phase::LocallySettled&&self.first_fault.is_none()&&resources.resources_settled}
    }
}
impl<F:WatchFactory,C:Clock,P:ReloadPort+Send+'static,S:ConfigSource,K:LogSink> Drop for ControlledHost<F,C,P,S,K> {
    fn drop(&mut self) {self.resources.stop();} // Original owner implements retention, not implicit join.
}

pub(crate) struct WindowsLimits {
    pub max_path_bytes:usize,pub max_config_bytes:usize,pub input:InputLimits,pub paths:PathLimits,
    pub native:NativeLimits,pub config:ConfigLimits,pub log:LogLimits,pub service:ServiceLimits,
}
pub(crate) type WindowsHost=ControlledHost<WindowsFactory,RawClock,ManagerPort,
    ConfigFileSource<ProfileReader<WindowsConfigReader>>,FileSink>;

/// Everything before open_sink is inert prepared state. Keeping this final
/// ownership boundary generic permits fake open failures without real file IO.
fn assemble_prepared<F:WatchFactory,C:Clock,P:ReloadPort+Send+'static,S:ConfigSource,K:LogSink>(
    owner:crate::controlled_watch::GenerationOwner<F,C>,planner:Planner,paths:ProjectPaths,port:P,source:S,
    config_limits:ConfigLimits,log_limits:LogLimits,service_limits:ServiceLimits,
    open_sink:impl FnOnce()->Result<K,HostError>,
)->Result<ControlledHost<F,C,P,S,K>,HostError> {
    let sink=open_sink()?;
    Ok(ControlledHost::new(ServiceResources::new(owner,planner,paths,port,source,config_limits,sink,log_limits,service_limits)))
}

// Actual primitives are only called by the future opt-in runtime stage. They
// are compiled, never called by this slice's fake tests. These checks are a
// trusted-run preflight with TOCTOU limits, not hostile-user filesystem isolation.
fn ordinary_existing(path:&Path,directory:bool)->Result<(),HostError> {
    use std::os::windows::fs::MetadataExt;
    let mut ancestors=path.ancestors().collect::<Vec<_>>();ancestors.reverse();
    for ancestor in ancestors {
        let metadata=std::fs::symlink_metadata(ancestor).map_err(|_|HostError::Io)?;
        if metadata.file_attributes()&0x400!=0 {return Err(HostError::Path);}
        if ancestor!=path&&!metadata.is_dir() {return Err(HostError::Path);}
    }
    let metadata=std::fs::symlink_metadata(path).map_err(|_|HostError::Io)?;
    if if directory {!metadata.is_dir()}else{!metadata.is_file()} {return Err(HostError::Path);}
    Ok(())
}
fn require_absent(path:&Path)->Result<(),HostError> {
    match std::fs::symlink_metadata(path) {
        Err(error) if error.kind()==std::io::ErrorKind::NotFound=>Ok(()),_=>Err(HostError::Path),
    }
}
pub(crate) fn assemble_windows(run:&str,domain:[u8;16],limits:WindowsLimits)->Result<WindowsHost,HostError> {
    let paths=RunPaths::new(run,limits.max_path_bytes)?;
    assemble_windows_paths(paths,domain,limits)
}
pub(crate) fn assemble_backend_windows(project:&str,runtime:&str,lifecycle:&str,owner_epoch:&str,domain:[u8;16],limits:WindowsLimits)->Result<WindowsHost,HostError> {
    let paths=RunPaths::backend(project,runtime,lifecycle,owner_epoch,limits.max_path_bytes)?;
    assemble_windows_paths(paths,domain,limits)
}
fn assemble_windows_paths(paths:RunPaths,domain:[u8;16],limits:WindowsLimits)->Result<WindowsHost,HostError> {
    let output=format!("{}/output",paths.run);
    for directory in [&paths.run,&paths.project,&paths.watch,&output] {
        ordinary_existing(Path::new(directory),true)?;
    }
    ordinary_existing(Path::new(&paths.config),false)?;
    // A fresh empty storage parent is prepared by the exact runtime harness.
    ordinary_existing(Path::new(&paths.storage).parent().ok_or(HostError::Path)?,true)?;
    require_absent(Path::new(&paths.log))?;require_absent(Path::new(&paths.storage))?;require_absent(Path::new(&paths.model))?;
    let mut reader=WindowsConfigReader;
    let bytes=reader.read(Path::new(&paths.config),limits.max_config_bytes).map_err(|_|HostError::Io)?;
    let profile=Profile::parse(paths.clone(),&bytes,limits.max_config_bytes).map_err(|_|HostError::Profile)?;
    let planner=Planner::new(limits.paths).map_err(|_|HostError::Limits)?;
    let project_paths=ProjectPaths::new(&paths.project,&[&paths.watch],limits.input).map_err(|_|HostError::Path)?;
    let manager=Arc::new(crate::tools::ProjectManager::new_lazy(PathBuf::from(&paths.project),profile.initial.index_options()));
    let port=ManagerPort::new(manager,&project_paths).map_err(|_|HostError::Path)?;
    let source=ConfigFileSource::new(profile.reader(reader),&paths.config,limits.max_config_bytes,limits.max_path_bytes)
        .map_err(|_|HostError::Profile)?;
    let watch=paths.watch.encode_utf16().collect::<Vec<_>>();
    let owner=windows::owner(&[&watch],true,domain,limits.native).map_err(|error|match error {
        windows::SetupError::Clock=>HostError::Watch(OwnerFault::ClockUnavailable),
        windows::SetupError::Limits=>HostError::Limits,
        windows::SetupError::Native(_)=>HostError::Watch(OwnerFault::Startup),
    })?;
    // No remaining fallible preflight after acquiring the producer-bearing
    // sink. The infallible resource constructor immediately takes ownership.
    assemble_prepared(owner,planner,project_paths,port,source,limits.config,limits.log,limits.service,
        ||FileSink::open(Path::new(&paths.log)).map_err(|_|HostError::Io))
}

#[cfg(test)]
#[path="controlled_host_tests.rs"]
mod tests;
