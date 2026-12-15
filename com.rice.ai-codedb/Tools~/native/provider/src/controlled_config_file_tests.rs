use super::*;
use crate::controlled_config::{ConfigLimits,ConfigOwner};
use crate::controlled_watch::business::{apply_generation_safe_reload,ReloadBackend};
use crate::indexer::IndexOptions;
use std::sync::{Arc,atomic::{AtomicUsize,Ordering}};
use std::time::{Duration,Instant};

fn limits()->ConfigLimits {ConfigLimits::new(512,1024,Duration::from_millis(1)).unwrap()}
fn valid(timing:bool)->Vec<u8> {
    if timing {b"[diagnostics]\ntiming=true\n".to_vec()} else {b"[scan]\n".to_vec()}
}
struct Reader {
    items:Vec<Vec<u8>>,
    next:usize,
    calls:Arc<AtomicUsize>,
    fault:Option<ConfigError>,
    expected_len:Option<usize>,
}
impl ConfigFileReader for Reader {
    fn read(&mut self,_:&Path,_:usize)->Result<Vec<u8>,ConfigError> {
        self.calls.fetch_add(1,Ordering::SeqCst);
        if let Some(error)=self.fault {return Err(error);}
        let bytes=self.items.get(self.next).cloned().unwrap_or_else(||valid(false));
        self.next=self.next.saturating_add(1);
        if self.expected_len.is_some_and(|expected|bytes.len()!=expected) {return Err(ConfigError::Read);}
        Ok(bytes)
    }
    fn close(&mut self)->Result<SourceFacts,ConfigError> {Ok(SourceFacts {finished:true,closed:true})}
}
fn until(owner:&mut ConfigOwner<ConfigFileSource<Reader>>,check:impl Fn(&crate::controlled_config::ConfigFacts)->bool) {
    let deadline=Instant::now()+Duration::from_secs(5);
    while !check(&owner.facts()) {owner.poll();assert!(Instant::now()<deadline,"bounded source fixture");std::thread::yield_now();}
}

#[test]
fn source_hash_deduplicates_unchanged_bytes_and_keeps_revision_monotonic() {
    let calls=Arc::new(AtomicUsize::new(0));
    let source=ConfigFileSource::new(Reader {items:vec![valid(false)],next:0,calls:calls.clone(),fault:None,expected_len:None},"trusted.toml",512,128).unwrap();
    let mut owner=ConfigOwner::new(source,limits());
    until(&mut owner,|facts|facts.high_water==1);
    let deadline=Instant::now()+Duration::from_secs(5);
    while calls.load(Ordering::SeqCst)<2 { owner.poll(); assert!(Instant::now()<deadline,"bounded duplicate sample"); std::thread::yield_now(); }
    assert_eq!(owner.facts().high_water,1);assert!(calls.load(Ordering::SeqCst)>=2);
    owner.retire();until(&mut owner,|facts|facts.joined);
}

#[test]
fn source_revision_advances_only_for_changed_valid_toml() {
    let calls=Arc::new(AtomicUsize::new(0));
    // The first two reads carry identical bytes; only the third changes the
    // hash. This proves duplicate samples do not consume a revision.
    let reader=Reader {items:vec![valid(true),valid(true),valid(false)],next:0,calls:calls.clone(),fault:None,expected_len:None};
    let source=ConfigFileSource::new(reader,"trusted.toml",512,128).unwrap();
    let mut owner=ConfigOwner::new(source,limits());until(&mut owner,|facts|facts.high_water==2);
    let facts=owner.facts();
    assert_eq!(facts.high_water,2);
    assert_eq!(facts.latest_revision,Some(2));
    assert!(calls.load(Ordering::SeqCst)>=3);
    owner.retire();until(&mut owner,|facts|facts.joined);
}

#[test]
fn invalid_empty_or_non_utf8_config_is_rejected_before_submission() {
    assert!(AppConfig::parse_bytes(b"").is_err());
    assert!(AppConfig::parse_bytes(&[0xff,0xfe]).is_err());
    assert!(AppConfig::parse_bytes(b"[scan\n").is_err());
}

#[test]
fn reader_failure_latches_first_fault_and_never_retries_or_finishes() {
    let calls=Arc::new(AtomicUsize::new(0));
    let source=ConfigFileSource::new(Reader {items:vec![],next:0,calls:calls.clone(),fault:Some(ConfigError::Read),expected_len:None},"trusted.toml",512,128).unwrap();
    let mut owner=ConfigOwner::new(source,limits());until(&mut owner,|facts|facts.first_fault.is_some());
    let facts=owner.facts();assert_eq!(facts.first_fault,Some(ConfigError::Read));assert!(facts.source_held);assert_eq!(calls.load(Ordering::SeqCst),1);
}

#[test]
fn partial_input_is_rejected_before_submission() {
    let calls=Arc::new(AtomicUsize::new(0));
    let complete=valid(false);
    let source=ConfigFileSource::new(Reader {
        items:vec![complete.clone()],next:0,calls:calls.clone(),fault:None,
        expected_len:Some(complete.len()+1),
    },"trusted.toml",512,128).unwrap();
    let mut owner=ConfigOwner::new(source,limits());
    until(&mut owner,|facts|facts.first_fault==Some(ConfigError::Read));
    let facts=owner.facts();
    assert_eq!(facts.high_water,0);
    assert_eq!(facts.latest_revision,None);
    assert_eq!(calls.load(Ordering::SeqCst),1);
}

#[derive(Default)] struct Backend {calls:AtomicUsize}
impl ReloadBackend for Backend {
    fn reload_options_checked(&self,_:IndexOptions)->Result<(),()> {self.calls.fetch_add(1,Ordering::SeqCst);Ok(())}
}
#[test]
fn generation_change_is_rejected_before_backend_reload() {
    let backend=Backend::default();
    for field in 0..7 {
        let mut current=IndexOptions::default();let mut changed=current.clone();
        match field {
            0=>changed.extensions.push("zig".into()),
            1=>changed.max_file_bytes+=1,
            2=>changed.respect_gitignore=!changed.respect_gitignore,
            3=>changed.root_paths.push("src".into()),
            4=>changed.include_paths.push("src".into()),
            5=>changed.exclude_paths.push("generated".into()),
            6=>changed.skip_dirs.push("generated".into()),
            _=>unreachable!(),
        }
        assert_eq!(apply_generation_safe_reload(&backend,&mut current,changed),Err(ConfigError::GenerationChange));
        assert!(current.watch_identity_eq(&IndexOptions::default()));
    }
    assert_eq!(backend.calls.load(Ordering::SeqCst),0);
}

#[test]
fn backend_failure_preserves_current_option_snapshot() {
    struct FailingBackend;
    impl ReloadBackend for FailingBackend {fn reload_options_checked(&self,_:IndexOptions)->Result<(),()> {Err(())}}
    let mut current=IndexOptions::default();let original=current.clone();let mut next=current.clone();
    next.diagnostics.timing=!current.diagnostics.timing;next.embedding_model="changed".into();next.storage.dir="changed".into();
    assert_eq!(apply_generation_safe_reload(&FailingBackend,&mut current,next),Err(ConfigError::Reload));
    assert!(current.watch_identity_eq(&original));assert!(current.cache_identity_eq(&original));
    assert_eq!(current.diagnostics.timing,original.diagnostics.timing);
}

#[test]
fn oversized_fake_input_is_rejected_before_submission() {
    let source=ConfigFileSource::new(Reader {items:vec![vec![b' ';513]],next:0,calls:Arc::new(AtomicUsize::new(0)),fault:None,expected_len:None},"trusted.toml",512,128).unwrap();
    let mut owner=ConfigOwner::new(source,limits());until(&mut owner,|facts|facts.first_fault==Some(ConfigError::Capacity));
    assert_eq!(owner.facts().high_water,0);assert_eq!(owner.facts().latest_revision,None);
}

#[test]
fn reader_close_failure_is_retained_by_original_owner() {
    struct CloseFail;
    impl ConfigFileReader for CloseFail {
        fn read(&mut self,_:&Path,_:usize)->Result<Vec<u8>,ConfigError> {Ok(valid(false))}
        fn close(&mut self)->Result<SourceFacts,ConfigError> {Err(ConfigError::Finish)}
    }
    let source=ConfigFileSource::new(CloseFail,"trusted.toml",512,128).unwrap();
    let mut owner=ConfigOwner::new(source,limits());let deadline=Instant::now()+Duration::from_secs(5);
    while owner.facts().high_water==0 {owner.poll();assert!(Instant::now()<deadline);std::thread::yield_now();}
    owner.retire();
    while !owner.facts().joined {owner.poll();assert!(Instant::now()<deadline);std::thread::yield_now();}
    assert_eq!(owner.facts().first_fault,Some(ConfigError::Finish));assert!(owner.facts().source_held);assert!(!owner.facts().config_settled);
}
#[test]
fn same_watch_identity_updates_snapshot_after_one_backend_reload() {
    let backend=Backend::default();let mut current=IndexOptions::default();let mut next=current.clone();next.diagnostics.timing=true;next.storage.dir="other".into();
    assert_eq!(apply_generation_safe_reload(&backend,&mut current,next.clone()),Ok(()));assert_eq!(backend.calls.load(Ordering::SeqCst),1);assert_eq!(current.diagnostics.timing,true);assert_eq!(current.storage.dir,next.storage.dir);
}
#[test]
fn trusted_path_is_bounded_and_nul_is_rejected() {
    assert!(ConfigFileSource::new(Reader {items:vec![],next:0,calls:Arc::new(AtomicUsize::new(0)),fault:None,expected_len:None},"",512,128).is_err());
    assert!(ConfigFileSource::new(Reader {items:vec![],next:0,calls:Arc::new(AtomicUsize::new(0)),fault:None,expected_len:None},"a\0b",512,128).is_err());
    assert!(ConfigFileSource::new(Reader {items:vec![],next:0,calls:Arc::new(AtomicUsize::new(0)),fault:None,expected_len:None},"a",512,0).is_err());
}
