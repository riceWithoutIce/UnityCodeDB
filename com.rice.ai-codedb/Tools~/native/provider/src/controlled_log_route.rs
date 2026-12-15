// Rice-authored explicit service logging. No global, formatting or IO fallback.
use crate::controlled_config::{ConfigError,ReloadInput};
use crate::controlled_log::{LogError,Producer};
use crate::controlled_watch::apply::Planner;
use crate::controlled_watch::business::{ActivityPort,ReloadPort,ServiceError};
use crate::controlled_watch::project::{ApplyPort,SourceProbe};
use std::sync::{Arc,Mutex};

#[derive(Clone,Copy)]
enum Activity {Initialize,Find,IndexedQuery,SemanticPrepare,Apply,Reload}
impl Activity {
    // Original constant strings only: no unbounded formatting or caller text
    // exists before the existing producer's quota check/copy.
    fn record(self,finished:Option<bool>)->&'static str {
        match (self,finished) {
            (Self::Initialize,None)=>"kind=activity operation=initialize phase=start",
            (Self::Initialize,Some(true))=>"kind=activity operation=initialize phase=finish status=success",
            (Self::Initialize,Some(false))=>"kind=activity operation=initialize phase=finish status=failure",
            (Self::Find,None)=>"kind=activity operation=find phase=start",
            (Self::Find,Some(true))=>"kind=activity operation=find phase=finish status=success",
            (Self::Find,Some(false))=>"kind=activity operation=find phase=finish status=failure",
            (Self::IndexedQuery,None)=>"kind=activity operation=indexed-query phase=start",
            (Self::IndexedQuery,Some(true))=>"kind=activity operation=indexed-query phase=finish status=success",
            (Self::IndexedQuery,Some(false))=>"kind=activity operation=indexed-query phase=finish status=failure",
            (Self::SemanticPrepare,None)=>"kind=activity operation=semantic-prepare phase=start",
            (Self::SemanticPrepare,Some(true))=>"kind=activity operation=semantic-prepare phase=finish status=success",
            (Self::SemanticPrepare,Some(false))=>"kind=activity operation=semantic-prepare phase=finish status=failure",
            (Self::Apply,None)=>"kind=activity operation=apply phase=start",
            (Self::Apply,Some(true))=>"kind=activity operation=apply phase=finish status=success",
            (Self::Apply,Some(false))=>"kind=activity operation=apply phase=finish status=failure",
            (Self::Reload,None)=>"kind=activity operation=reload phase=start",
            (Self::Reload,Some(true))=>"kind=activity operation=reload phase=finish status=success",
            (Self::Reload,Some(false))=>"kind=activity operation=reload phase=finish status=failure",
        }
    }
}
#[derive(Clone)]
pub(crate) struct LogRoute {producer:Producer,fault:Arc<Mutex<Option<LogError>>>}
impl LogRoute {
    pub(crate) fn new(producer:Producer)->Self {Self {producer,fault:Arc::new(Mutex::new(None))}}
    pub(crate) fn fault(&self)->Option<LogError> {
        match self.fault.lock() {Ok(fault)=>*fault,Err(_)=>Some(LogError::Poisoned)}
    }
    fn record(&self,activity:Activity,finished:Option<bool>)->Result<(),LogError> {
        // Only the original single business worker emits. This small lock never
        // spans business/sink IO, and an earlier route fault is sticky.
        let mut fault=self.fault.lock().map_err(|_|LogError::Poisoned)?;
        if let Some(error)=*fault {return Err(error);}
        let result=self.producer.emit(activity.record(finished));
        if let Err(error)=result {*fault=Some(error);}
        result
    }
}
pub(crate) struct LoggedPort<P> {port:P,route:LogRoute}
impl<P> LoggedPort<P> {
    pub(crate) fn new(port:P,route:LogRoute)->Self {Self {port,route}}
}
impl<P:SourceProbe> SourceProbe for LoggedPort<P> {
    fn is_source(&mut self,relative:&str)->Result<bool,()> {self.port.is_source(relative)}
    fn is_file(&mut self,relative:&str)->Result<bool,()> {self.port.is_file(relative)}
}
impl<P:ApplyPort> ApplyPort for LoggedPort<P> {
    fn apply(&mut self,changed:Vec<String>,deleted:Vec<String>)->Result<(),()> {
        self.route.record(Activity::Apply,None).map_err(|_|())?;
        let result=self.port.apply(changed,deleted);
        self.route.record(Activity::Apply,Some(result.is_ok())).map_err(|_|())?;
        result
    }
}
impl<P:ActivityPort> ActivityPort for LoggedPort<P> {
    fn semantic_resources_current(&mut self,expected:&crate::indexer::ReadySemanticResources)->Result<bool,crate::controlled_query::QueryFailure> {
        self.port.semantic_resources_current(expected)
    }
    fn prepare_semantic(&mut self,input:crate::controlled_semantic_prepare::PrepareInput,check:&mut dyn FnMut()->Result<(),crate::controlled_query::QueryFailure>)->Result<crate::controlled_semantic_prepare::PreparedSemanticResources,crate::controlled_query::QueryFailure> {
        use crate::controlled_query::QueryFailure;
        check()?;
        self.route.record(Activity::SemanticPrepare,None).map_err(|_|QueryFailure::Query)?;
        check()?;
        let result=self.port.prepare_semantic(input,check);
        let logged=self.route.record(Activity::SemanticPrepare,Some(result.is_ok()));
        match result {
            Err(error)=>Err(error),
            Ok(prepared)=>{
                if logged.is_err() {prepared.rollback();return Err(QueryFailure::Query);}
                if let Err(error)=check() {prepared.rollback();return Err(error);}
                Ok(prepared)
            },
        }
    }
    fn indexed_query(&mut self,query:&crate::controlled_query::IndexedQuery,check:&mut dyn FnMut()->Result<(),crate::controlled_query::QueryFailure>)->Result<String,crate::controlled_query::QueryFailure> {
        use crate::controlled_query::QueryFailure;
        self.route.record(Activity::IndexedQuery,None).map_err(|_|QueryFailure::Query)?;
        let result=self.port.indexed_query(query,check);
        let logged=self.route.record(Activity::IndexedQuery,Some(result.is_ok()));
        match result {Err(error)=>Err(error),Ok(text)=>logged.map(|()|text).map_err(|_|QueryFailure::Query)}
    }
    fn initialize(&mut self,planner:&mut Planner)->Result<(),ServiceError> {
        self.route.record(Activity::Initialize,None).map_err(ServiceError::Log)?;
        let result=self.port.initialize(planner);
        let logged=self.route.record(Activity::Initialize,Some(result.is_ok()));
        match result {Err(error)=>Err(error),Ok(())=>logged.map_err(ServiceError::Log)}
    }
    fn find(&mut self,query:&str,max_results:u8)->Result<String,ServiceError> {
        self.route.record(Activity::Find,None).map_err(ServiceError::Log)?;
        let result=self.port.find(query,max_results);
        let logged=self.route.record(Activity::Find,Some(result.is_ok()));
        match result {Err(error)=>Err(error),Ok(text)=>logged.map(|()|text).map_err(ServiceError::Log)}
    }
}
impl<P:ReloadPort> ReloadPort for LoggedPort<P> {
    fn reload(&mut self,input:ReloadInput<'_>)->Result<(),ConfigError> {
        self.route.record(Activity::Reload,None).map_err(ConfigError::Log)?;
        let result=self.port.reload(input);
        let logged=self.route.record(Activity::Reload,Some(result.is_ok()));
        match result {Err(error)=>Err(error),Ok(())=>logged.map_err(ConfigError::Log)}
    }
}

#[cfg(test)]
#[path="controlled_log_route_tests.rs"]
mod tests;
