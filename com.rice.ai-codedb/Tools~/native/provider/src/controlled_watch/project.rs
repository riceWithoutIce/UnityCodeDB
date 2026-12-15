// Rice-authored bounded worker-side path/ProjectManager adapter, MIT.
use super::*;
use super::apply::{Planner,PathError,ApplyOutcome};
use super::events::Event;
use crate::indexer::{IndexOptions,is_indexed_source_file};
use crate::tools::ProjectManager;
use std::path::PathBuf;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ProjectError {Limits,Path,Identity,Metadata,Owner(OwnerFault),Ledger(PathError),Apply}
#[derive(Clone, Copy, Debug)]
pub(crate) struct InputLimits {
    pub max_root_utf16:usize,pub max_name_utf16:usize,
    pub max_relative_utf8:usize,pub max_watch_roots:usize,pub max_watch_root_bytes:usize,
}
pub(crate) struct ProjectPaths {
    // Explicit input roots from trusted composition, no fs canonicalize/fallback.
    project:String,roots:Vec<String>,limits:InputLimits,
}
fn fold(path:&str)->String {
    let normalized=path.replace('\\',"/");
    // Canonicalize ordinary/extended drive spellings consistently, while UNC
    // remains outside this deliberately fixed local-drive profile.
    if let Some(rest)=normalized.strip_prefix("//?/") {
        let bytes=rest.as_bytes();
        if bytes.len()>=3 && bytes[0].is_ascii_alphabetic() && bytes[1]==b':' && bytes[2]==b'/' {return rest.to_owned();}
    }
    normalized
}
fn ordinary_absolute(path:&str)->bool {
    let bytes=path.as_bytes();
    bytes.len()>=3 && bytes[0].is_ascii_alphabetic() && bytes[1]==b':' && bytes[2]==b'/' &&
        path[3..].split('/').all(|v|!v.is_empty()&&v!="."&&v!=".."&&!v.contains(':')&&!v.contains('\0'))
}
fn strict_relative(path:&str)->bool {
    !path.is_empty() && !path.contains([':', '\0','\\']) &&
        path.split('/').all(|v|!v.is_empty()&&v!="."&&v!="..")
}
fn relative_under<'a>(root:&str,path:&'a str)->Option<&'a str> {
    if path.len()<=root.len() || path.as_bytes().get(root.len())!=Some(&b'/') {return None;}
    if !path.get(..root.len())?.eq_ignore_ascii_case(root) {return None;}
    path.get(root.len()+1..)
}
impl ProjectPaths {
    pub(crate) fn new(project:&str,roots:&[&str],limits:InputLimits)->Result<Self,ProjectError> {
        if [limits.max_root_utf16,limits.max_name_utf16,limits.max_relative_utf8,
            limits.max_watch_roots,limits.max_watch_root_bytes].contains(&0) {return Err(ProjectError::Limits);}
        limits.max_root_utf16.checked_mul(3).and_then(|v|v.checked_add(limits.max_name_utf16.checked_mul(3)?))
            .ok_or(ProjectError::Limits)?;
        // Cap original strings BEFORE normalization/copy; scratch lives only in
        // this worker call, bounded by these explicit fixed UTF16/UTF8 caps.
        if roots.is_empty() || roots.len()>limits.max_watch_roots || project.len()>limits.max_watch_root_bytes ||
            project.encode_utf16().count()>limits.max_root_utf16 {return Err(ProjectError::Limits);}
        let mut total=project.len();
        for root in roots {
            total=total.checked_add(root.len()).ok_or(ProjectError::Limits)?;
            if total>limits.max_watch_root_bytes || root.encode_utf16().count()>limits.max_root_utf16 {return Err(ProjectError::Limits);}
        }
        let project=fold(project);
        if !ordinary_absolute(&project) {return Err(ProjectError::Path);}
        let mut owned=Vec::new();
        for root in roots {
            let normalized=fold(root);
            if !ordinary_absolute(&normalized) ||
                (!project.eq_ignore_ascii_case(&normalized) && relative_under(&project,&normalized).is_none()) {return Err(ProjectError::Identity);}
            if owned.iter().any(|old:&String|old.eq_ignore_ascii_case(&normalized)) {return Err(ProjectError::Identity);}
            owned.push(normalized);
        }
        Ok(Self {project,roots:owned,limits})
    }
    pub(crate) fn project_root(&self)->&str {&self.project}
    /// Decode only validated bounded native records; never lossy-replace an
    /// unpaired surrogate or normalize dotdot into a trusted project root.
    pub(crate) fn relative(&self,event:&Event)->Result<String,ProjectError> {
        if event.root().len()>self.limits.max_root_utf16 || event.name_utf16_le().len()%2!=0 ||
            event.name_utf16_le().len()/2>self.limits.max_name_utf16 {return Err(ProjectError::Limits);}
        let root=String::from_utf16(event.root()).map_err(|_|ProjectError::Path)?;
        let root=fold(&root);
        // Equivalent callback spelling may establish membership, but only the
        // trusted registered spelling may form an upstream case-sensitive key.
        let root=self.roots.iter().find(|allowed|allowed.eq_ignore_ascii_case(&root)).ok_or(ProjectError::Identity)?;
        let units=event.name_utf16_le().chunks_exact(2).map(|v|u16::from_le_bytes([v[0],v[1]])).collect::<Vec<_>>();
        let name=String::from_utf16(&units).map_err(|_|ProjectError::Path)?;
        let name=fold(&name);
        if !strict_relative(&name) {return Err(ProjectError::Path);}
        let prefix=if root.eq_ignore_ascii_case(&self.project) {""}else{relative_under(&self.project,&root).ok_or(ProjectError::Identity)?};
        let bytes=prefix.len().checked_add(usize::from(!prefix.is_empty())).and_then(|v|v.checked_add(name.len())).ok_or(ProjectError::Limits)?;
        if bytes>self.limits.max_relative_utf8 {return Err(ProjectError::Limits);}
        let mut relative=String::with_capacity(bytes);
        if !prefix.is_empty() {relative.push_str(prefix);relative.push('/');}
        relative.push_str(&name);Ok(relative)
    }
}

pub(crate) trait SourceProbe {
    fn is_source(&mut self,relative:&str)->Result<bool,()>;
    fn is_file(&mut self,relative:&str)->Result<bool,()>;
}
pub(crate) trait ApplyPort {fn apply(&mut self,changed:Vec<String>,deleted:Vec<String>)->Result<(),()>;}

pub(crate) struct ManagerPort {pub(super) manager:Arc<ProjectManager>,root:PathBuf,options:IndexOptions}
impl ManagerPort {
    pub(crate) fn new(manager:Arc<ProjectManager>,paths:&ProjectPaths)->Result<Self,ProjectError> {
        let expected=fold(manager.default_root().to_str().ok_or(ProjectError::Identity)?);
        if !expected.eq_ignore_ascii_case(paths.project_root()) {return Err(ProjectError::Identity);}
        let options=manager.options();
        Ok(Self {manager,root:PathBuf::from(paths.project_root()),options})
    }
    /// The get itself belongs to later service activity/full-index admission.
    /// This adapter bounds only its borrowed known-key snapshot, not manager
    /// cold indexing/index/cache allocations or options.clone's internal memory.
    pub(crate) fn seed_known(&self,planner:&mut Planner)->Result<(),ProjectError> {
        let index=self.manager.get(None).map_err(|_|ProjectError::Apply)?;
        planner.seed_known(index.files.keys().map(String::as_str)).map_err(ProjectError::Ledger)
    }

    /// Apply only same-generation option changes through the existing manager.
    /// The identity check and option snapshot update stay in this adapter so
    /// callers cannot reach the private cached options field directly.
    #[cfg(windows)]
    pub(crate) fn reload_options_checked(&mut self,next:IndexOptions)->Result<(),crate::controlled_config::ConfigError> {
        super::business::apply_generation_safe_reload(self.manager.as_ref(),&mut self.options,next)
    }
}
impl SourceProbe for ManagerPort {
    fn is_source(&mut self,relative:&str)->Result<bool,()> {
        is_indexed_source_file(&self.root,&self.root.join(relative),&self.options).map_err(|_|())
    }
    fn is_file(&mut self,relative:&str)->Result<bool,()> {
        match std::fs::metadata(self.root.join(relative)) {
            Ok(metadata)=>Ok(metadata.is_file()),
            Err(error) if error.kind()==std::io::ErrorKind::NotFound=>Ok(false),
            Err(_)=>Err(()),
        }
    }
}
impl ApplyPort for ManagerPort {
    fn apply(&mut self,changed:Vec<String>,deleted:Vec<String>)->Result<(),()> {
        self.manager.apply_default_changes(changed,deleted).map(|_|()).map_err(|_|())
    }
}

pub(crate) fn plan_batch(planner:&mut Planner,paths:&ProjectPaths,batch:&Batch,probe:&mut impl SourceProbe)
    ->Result<(),ProjectError> {
    for event in batch.iter() {
        let relative=paths.relative(event)?;
        // Windows action2=remove,4=rename-old. File/directory cannot be determined
        // from extension after removal. Expand bounded known descendants even if
        // the directory name contains a dot, AND retain an exact-file removal.
        if matches!(event.action(),2|4) {
            planner.mark_deleted_prefix(&relative).map_err(ProjectError::Ledger)?;
            if planner.known_contains(&relative) || probe.is_source(&relative).map_err(|_|ProjectError::Metadata)? {
                planner.mark_deleted(&relative).map_err(ProjectError::Ledger)?;
            }
        } else if probe.is_source(&relative).map_err(|_|ProjectError::Metadata)? &&
            probe.is_file(&relative).map_err(|_|ProjectError::Metadata)? {
            planner.mark_changed(&relative).map_err(ProjectError::Ledger)?;
        } else if planner.known_contains(&relative) {
            planner.mark_deleted(&relative).map_err(ProjectError::Ledger)?;
        }
    }
    Ok(())
}

/// Actual synchronous manager work is outside all generation/queue/lifecycle
/// locks. A final original gate observation admits exactly one call. Retirement
/// after that admission may let the in-flight call finish, without a second call.
pub(crate) fn apply_next<F:WatchFactory,C:Clock>(owner:&mut GenerationOwner<F,C>,planner:&mut Planner,
    paths:&ProjectPaths,port:&mut (impl SourceProbe+ApplyPort))->Result<ApplyOutcome,ProjectError> {
    if !owner.apply_admission_open() {return Err(ProjectError::Owner(OwnerFault::Closed));}
    let Some(batch)=owner.take_batch().map_err(ProjectError::Owner)? else {return Ok(ApplyOutcome::Empty);};
    let signal=owner.signal();
    apply_held(planner,paths,batch,port,&signal,||owner.apply_admission_open())
}

/// One original charged Batch, handed to an owned synchronous executor. Its
/// controller keeps polling the original clock/resource while this function runs.
/// preflight preserves apply_next's clock observation after planning; the worker
/// uses the same shared gate (retirement closes it immediately), no new clock.
pub(crate) fn apply_held(planner:&mut Planner,paths:&ProjectPaths,batch:Batch,
    port:&mut (impl SourceProbe+ApplyPort),signal:&RetirementSignal,
    preflight:impl FnOnce()->bool)->Result<ApplyOutcome,ProjectError> {
    if signal.admission_closed() {
        batch.fail();return Err(ProjectError::Owner(OwnerFault::Closed));
    }
    if let Err(error)=plan_batch(planner,paths,&batch,port) {
        batch.fail();signal.stop();return Err(error);
    }
    if !preflight() || signal.admission_closed() {
        batch.fail();return Err(ProjectError::Owner(OwnerFault::Closed));
    }
    let result=planner.execute(||!signal.admission_closed(),|changed,deleted|port.apply(changed,deleted));
    match result {
        Ok(outcome)=>{batch.complete();Ok(outcome)},
        Err(error)=>{batch.fail();signal.stop();Err(ProjectError::Ledger(error))},
    }
}

#[cfg(test)]
#[path="project_apply_tests.rs"]
mod tests;
