// Rice-authored bounded config-file source. Real file IO is opt-in and not
// exercised by this slice; tests use a fake reader.
#![allow(dead_code)]

use crate::config::AppConfig;
use crate::controlled_config::{ConfigError,ConfigProducer,ConfigSource,SourceFacts};
use std::fs::File;
use std::io::Read;
use std::path::{Path,PathBuf};

pub(crate) trait ConfigFileReader: Send+'static {
    fn read(&mut self,path:&Path,max_bytes:usize)->Result<Vec<u8>,ConfigError>;
    fn close(&mut self)->Result<SourceFacts,ConfigError>;
}

pub(crate) struct WindowsConfigReader;
impl ConfigFileReader for WindowsConfigReader {
    fn read(&mut self,path:&Path,max_bytes:usize)->Result<Vec<u8>,ConfigError> {
        let file=File::open(path).map_err(|_|ConfigError::Read)?;
        let metadata=file.metadata().map_err(|_|ConfigError::Read)?;
        if !metadata.is_file() || metadata.len()>max_bytes as u64 {return Err(ConfigError::Capacity);}
        let mut bytes=Vec::new();
        bytes.try_reserve_exact(metadata.len() as usize).map_err(|_|ConfigError::Capacity)?;
        // One extra byte detects growth without allowing an unbounded reader
        // allocation if the opened file grows while it is being read.
        let read_limit=metadata.len().checked_add(1).ok_or(ConfigError::Capacity)?;
        file.take(read_limit).read_to_end(&mut bytes).map_err(|_|ConfigError::Read)?;
        // `read_to_end` is expected to consume the complete file snapshot. A
        // short read must not be parsed or published as a new configuration.
        if bytes.len()!=metadata.len() as usize {return Err(ConfigError::Read);}
        if bytes.len()>max_bytes {return Err(ConfigError::Capacity);}
        Ok(bytes)
    }
    fn close(&mut self)->Result<SourceFacts,ConfigError> {
        Ok(SourceFacts {finished:true,closed:true})
    }
}

pub(crate) struct ConfigFileSource<R> {
    reader:R,path:PathBuf,max_bytes:usize,last_hash:Option<[u8;32]>,next_revision:u64,
}
impl<R> ConfigFileSource<R> {
    pub(crate) fn new(reader:R,path:&str,max_bytes:usize,max_path_bytes:usize)->Result<Self,ConfigError> {
        if max_bytes==0||max_path_bytes==0||path.is_empty()||path.len()>max_path_bytes||path.contains('\0') {
            return Err(ConfigError::InvalidInput);
        }
        Ok(Self {reader,path:PathBuf::from(path),max_bytes,last_hash:None,next_revision:1})
    }
    pub(crate) fn path(&self)->&Path {&self.path}
}
impl<R:ConfigFileReader> ConfigSource for ConfigFileSource<R> {
    fn sample(&mut self,producer:&ConfigProducer)->Result<(),ConfigError> {
        let bytes=self.reader.read(&self.path,self.max_bytes)?;
        if bytes.len()>self.max_bytes {return Err(ConfigError::Capacity);}
        if bytes.is_empty() {return Err(ConfigError::Parse);}
        AppConfig::parse_bytes(&bytes).map_err(|_|ConfigError::Parse)?;
        let digest=*blake3::hash(&bytes).as_bytes();
        if self.last_hash==Some(digest) {return Ok(());}
        let revision=self.next_revision;
        let next=revision.checked_add(1).ok_or(ConfigError::Capacity)?;
        producer.submit(revision,&bytes)?;
        self.last_hash=Some(digest);self.next_revision=next;Ok(())
    }
    fn finish(&mut self)->Result<SourceFacts,ConfigError> {self.reader.close()}
}

#[cfg(test)]
#[path="controlled_config_file_tests.rs"]
mod tests;
