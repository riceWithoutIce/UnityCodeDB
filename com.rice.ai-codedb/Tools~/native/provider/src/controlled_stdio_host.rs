// Opt-in bridge to the original Host. No second business lane or result copy.
use crate::controlled_host::{WindowsHost,HostError,Phase as HostPhase};
use crate::controlled_service::ResourceError;
use crate::controlled_watch::{Cutoff,Proof};
use crate::controlled_query::IndexedQuery;
use crate::controlled_watch::business::{Response,ServiceReply,ServiceError};
use crate::controlled_watch::reactor::{Dispatch,ReactorError};
use crate::controlled_semantic_prepare::{PrepareInput,PreparedSemanticResources};
use crate::controlled_stdio::{Clock,Deadline,Error,Port,PortFacts,Reading,Reply,ReplyView};

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ResponseKind {Find,IndexedQuery,SemanticPrepared,Reload,Failed,Other}
#[derive(Clone,Copy)]
pub(crate) struct Snapshot {facts:PortFacts,running:bool,pending:bool,response_ready:bool}
/// Narrow original-owner seam, permitting scheduler tests without OS resources.
pub(crate) trait Access {
    type Response:Reply;
    fn start(&mut self,revision:u64)->Result<(),Error>;
    fn poll(&mut self);
    fn snapshot(&self)->Snapshot;
    fn find(&mut self,query:&str,max:u8)->Result<Dispatch,Error>;
    fn indexed_query(&mut self,query:IndexedQuery,cutoff:Cutoff)->Result<Dispatch,Error>;
    fn prepare_semantic(&mut self,input:PrepareInput,cutoff:Cutoff)->Result<Dispatch,Error>;
    fn reload(&mut self)->Result<Dispatch,Error>;
    fn dispatch(&mut self)->Result<Dispatch,Error>;
    fn take_response(&mut self)->Option<Self::Response>;
    fn kind(response:&Self::Response)->ResponseKind;
    fn retire(&mut self,deadline:&Deadline)->Result<(),Error>;
    fn stop(&mut self);
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Pending {Idle,Find,Prepare,Reload,Watch}
pub(crate) struct HostPort<H:Access=WindowsHost> {
    pub host:H,revision:u64,pending:Pending,failed:bool,
}
impl<H:Access> HostPort<H> {
    pub(crate) fn new(host:H,revision:u64)->Self {Self {host,revision,pending:Pending::Idle,failed:false}}
    fn fail(&mut self) {if !self.failed {self.failed=true;self.host.stop();}}
    fn advance(&mut self) {
        let mut s=self.host.snapshot();
        match self.pending {
            Pending::Reload if s.response_ready=>{
                // This is the sole response owned by the background reload.
                // Destruction releases its original envelope before new work.
                let valid=match self.host.take_response() {
                    Some(response)=>H::kind(&response)==ResponseKind::Reload,
                    None=>false,
                };
                if !valid {self.fail();return;}
                self.pending=Pending::Idle;s=self.host.snapshot();
            }
            Pending::Find|Pending::Prepare|Pending::Watch if !s.pending&&!s.response_ready=>self.pending=Pending::Idle,
            Pending::Idle|Pending::Watch if s.response_ready=>{self.fail();return;}
            _=>{},
        }
        if s.facts.failed {self.fail();return;}
        // Continue draining a submitted reload while stopping, but never submit
        // new work after retirement or while a worker/Response lease is held.
        if self.failed||!s.running||self.pending!=Pending::Idle||s.pending||s.response_ready{return;}
        match self.host.reload() {
            Ok(Dispatch::Submitted)=>{self.pending=Pending::Reload;return;}
            Ok(Dispatch::Empty)=>{},
            Err(Error::Busy)=>return,
            Err(_)=>{self.fail();return;}
        }
        match self.host.dispatch() {
            Ok(Dispatch::Submitted)=>self.pending=Pending::Watch,
            Ok(Dispatch::Empty)|Err(Error::Busy)=>{},
            Err(_)=>self.fail(),
        }
    }
}
impl<H:Access> Port for HostPort<H> {
    type Reply=H::Response;
    fn start(&mut self)->Result<(),Error>{self.host.start(self.revision)}
    fn find(&mut self,query:&str,max:u8)->Result<(),Error>{
        if self.failed{return Err(Error::Port);}
        let s=self.host.snapshot();
        if s.facts.failed {self.fail();return Err(Error::Port);}
        if self.pending!=Pending::Idle||s.pending||s.response_ready{return Err(Error::Busy);}
        match self.host.find(query,max)? {
            Dispatch::Submitted=>{self.pending=Pending::Find;Ok(())},
            Dispatch::Empty=>{self.fail();Err(Error::Protocol)},
        }
    }
    fn indexed_query(&mut self,query:IndexedQuery,cutoff:Cutoff)->Result<(),Error>{
        if self.failed {return Err(Error::Port);}
        let s=self.host.snapshot();
        if s.facts.failed {self.fail();return Err(Error::Port);}
        if self.pending!=Pending::Idle||s.pending||s.response_ready {return Err(Error::Busy);}
        match self.host.indexed_query(query,cutoff)? {
            Dispatch::Submitted=>{self.pending=Pending::Find;Ok(())},
            Dispatch::Empty=>{self.fail();Err(Error::Protocol)},
        }
    }
    fn prepare_semantic(&mut self,input:PrepareInput,cutoff:Cutoff)->Result<(),Error>{
        if self.failed {return Err(Error::Port);}
        let s=self.host.snapshot();
        if s.facts.failed {self.fail();return Err(Error::Port);}
        if self.pending!=Pending::Idle||s.pending||s.response_ready {return Err(Error::Busy);}
        match self.host.prepare_semantic(input,cutoff)? {
            Dispatch::Submitted=>{self.pending=Pending::Prepare;Ok(())},
            Dispatch::Empty=>{self.fail();Err(Error::Protocol)},
        }
    }
    fn take_response(&mut self)->Option<Self::Reply>{
        if self.failed||!matches!(self.pending,Pending::Find|Pending::Prepare){return None;}
        let response=self.host.take_response()?;
        let kind=H::kind(&response);
        let valid=match self.pending {
            Pending::Find=>matches!(kind,ResponseKind::Find|ResponseKind::IndexedQuery|ResponseKind::Failed),
            Pending::Prepare=>matches!(kind,ResponseKind::SemanticPrepared),
            _=>false,
        };
        if !valid {self.fail();return None;}
        // Keep Find pending until original facts confirm the external Response
        // lease has actually dropped; taking a reply alone never frees a lane.
        Some(response)
    }
    fn retire(&mut self,deadline:&Deadline)->Result<(),Error>{self.host.retire(deadline)}
    fn stop(&mut self){self.host.stop();}
    fn poll(&mut self)->PortFacts{
        self.host.poll();self.advance();let mut facts=self.host.snapshot().facts;
        facts.failed|=self.failed;facts
    }
}
fn map_error(error:HostError)->Error {
    match error {HostError::Resource(ResourceError::Reactor(ReactorError::Busy))=>Error::Busy,_=>Error::Port}
}
fn service_reply_view(result:Result<&ServiceReply,ServiceError>)->ReplyView<'_> {
        match result{
            Ok(ServiceReply::Find(text))=>ReplyView::Find(text),
            Ok(ServiceReply::IndexedQuery(result))=>ReplyView::IndexedQuery(result.as_ref().map(|text|text.as_str()).map_err(|e|*e)),
            Ok(ServiceReply::SemanticPrepared(Ok(resources)))=>ReplyView::SemanticPrepared(Ok(resources)),
            Ok(ServiceReply::SemanticPrepared(Err(error)))=>ReplyView::SemanticPrepared(Err(*error)),
            _=>ReplyView::Failed,
        }
}
fn service_response_kind(result:Result<&ServiceReply,ServiceError>)->ResponseKind {
    match result {
        Ok(ServiceReply::Find(_))=>ResponseKind::Find,
        Ok(ServiceReply::IndexedQuery(_))=>ResponseKind::IndexedQuery,
        Ok(ServiceReply::SemanticPrepared(_))=>ResponseKind::SemanticPrepared,
        Ok(ServiceReply::Reloaded{..}|ServiceReply::ReloadCancelled{..})=>ResponseKind::Reload,
        Err(_)=>ResponseKind::Failed,_=>ResponseKind::Other,
    }
}
impl Reply for Response {
    fn view(&self)->ReplyView<'_> {service_reply_view(self.result())}
}
impl Access for WindowsHost {
    type Response=Response;
    fn start(&mut self,revision:u64)->Result<(),Error>{WindowsHost::start(self,revision).map_err(map_error)}
    fn poll(&mut self){WindowsHost::poll(self);}
    fn snapshot(&self)->Snapshot {
        let f=self.facts();let r=f.resources;
        let business_settled=r.reactor.is_some_and(|v|v.worker_joined&&!v.worker_held&&!v.pending&&!v.response_ready
            &&v.first_fault.is_none()&&v.envelope.is_some_and(|e|!e.active&&e.reserved_bytes==0));
        let background_settled=r.watch.watcher_settled&&r.watch.proof==Proof::BeforeCutoff&&r.config.config_settled
            &&r.config.joined&&r.config.os_terminated&&r.config.source_closed&&r.config.source_finished;
        let writers_settled=r.writer_fenced&&r.producers_exited&&r.log.writer_settled&&r.log.worker_joined
            &&r.log.flushed&&r.log.sink_closed;
        Snapshot {running:f.phase==HostPhase::Running&&!f.initialization_pending,
            pending:r.reactor.is_some_and(|v|v.pending),response_ready:r.reactor.is_some_and(|v|v.response_ready),
            facts:PortFacts {initialized:f.phase==HostPhase::Running&&f.initialization_consumed,
                semantic_invalidated:r.reactor.is_some_and(|v|v.semantic_invalidated),
                settled:f.local_success&&r.resources_settled,admission_closed:r.stop_requested,
                business_settled,background_settled,writers_settled,
                failed:f.first_fault.is_some()||r.first_fault.is_some()||r.route_fault.is_some()}}
    }
    fn find(&mut self,query:&str,max:u8)->Result<Dispatch,Error>{WindowsHost::find(self,query,max).map_err(map_error)}
    fn indexed_query(&mut self,query:IndexedQuery,cutoff:Cutoff)->Result<Dispatch,Error>{WindowsHost::indexed_query(self,query,cutoff).map_err(map_error)}
    fn prepare_semantic(&mut self,input:PrepareInput,cutoff:Cutoff)->Result<Dispatch,Error>{WindowsHost::prepare_semantic(self,input,cutoff).map_err(map_error)}
    fn reload(&mut self)->Result<Dispatch,Error>{self.reload_latest().map_err(map_error)}
    fn dispatch(&mut self)->Result<Dispatch,Error>{WindowsHost::dispatch(self).map_err(map_error)}
    fn take_response(&mut self)->Option<Response>{WindowsHost::take_response(self)}
    fn kind(response:&Response)->ResponseKind {
        service_response_kind(response.result())
    }
    fn retire(&mut self,deadline:&Deadline)->Result<(),Error>{
        WindowsHost::retire(self,Cutoff {ticks:i64::try_from(deadline.ticks).map_err(|_|Error::Clock)?,frequency:i64::try_from(deadline.frequency).map_err(|_|Error::Clock)?,domain:deadline.domain}).map_err(|_|Error::Port)
    }
    fn stop(&mut self){WindowsHost::stop(self);}
}
pub(crate) struct RawClock(pub crate::qpc::QpcClock);
impl Clock for RawClock {
    fn read(&mut self)->Result<Reading,Error>{
        let r=self.0.read().map_err(|_|Error::Clock)?;
        Ok(Reading {ticks:u64::try_from(r.ticks).map_err(|_|Error::Clock)?,frequency:u64::try_from(r.frequency).map_err(|_|Error::Clock)?})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::controlled_query::QueryFailure;
    use crate::controlled_semantic_prepare::{PrepareLimits,PrepareInput};
    use std::cell::Cell;
    use std::rc::Rc;
    struct FakeReply {kind:ResponseKind,semantic:Option<Result<PreparedSemanticResources,QueryFailure>>,held:Rc<Cell<bool>>,drops:Rc<Cell<usize>>}
    impl Reply for FakeReply {fn view(&self)->ReplyView<'_>{match self.kind {
        ResponseKind::SemanticPrepared=>match self.semantic.as_ref().expect("semantic reply") {Ok(resources)=>ReplyView::SemanticPrepared(Ok(resources)),Err(error)=>ReplyView::SemanticPrepared(Err(*error))},
        _=>ReplyView::Find("original"),
    }}}
    impl Drop for FakeReply {fn drop(&mut self){self.held.set(false);self.drops.set(self.drops.get()+1);}}
    struct Fake {
        semantic_invalidated:bool,
        running:bool,pending:bool,ready:bool,held:Rc<Cell<bool>>,drops:Rc<Cell<usize>>,
        response:Option<FakeReply>,reload:Result<Dispatch,Error>,watch:Result<Dispatch,Error>,
        find:Result<Dispatch,Error>,prepare:Result<Dispatch,Error>,reloads:usize,watches:usize,finds:usize,indexed:usize,prepares:usize,takes:usize,stops:usize,prepare_cutoff:Option<Cutoff>,
    }
    impl Fake {
        fn new()->Self {Self {semantic_invalidated:false,running:true,pending:false,ready:false,held:Rc::new(Cell::new(false)),drops:Rc::new(Cell::new(0)),response:None,
            reload:Ok(Dispatch::Empty),watch:Ok(Dispatch::Empty),find:Ok(Dispatch::Submitted),prepare:Ok(Dispatch::Submitted),reloads:0,watches:0,finds:0,indexed:0,prepares:0,takes:0,stops:0,prepare_cutoff:None}}
        fn complete(&mut self,kind:ResponseKind) {
            self.pending=false;self.ready=true;self.held.set(true);
            self.response=Some(FakeReply {kind,semantic:None,held:self.held.clone(),drops:self.drops.clone()});
        }
        fn complete_semantic(&mut self,result:Result<PreparedSemanticResources,QueryFailure>) {
            self.pending=false;self.ready=true;self.held.set(true);
            self.response=Some(FakeReply {kind:ResponseKind::SemanticPrepared,semantic:Some(result),held:self.held.clone(),drops:self.drops.clone()});
        }
    }
    impl Access for Fake {
        type Response=FakeReply;
        fn start(&mut self,_:u64)->Result<(),Error>{Ok(())}
        fn poll(&mut self){}
        fn snapshot(&self)->Snapshot {Snapshot {facts:PortFacts {semantic_invalidated:self.semantic_invalidated,..PortFacts::default()},running:self.running,pending:self.pending||self.held.get(),response_ready:self.ready}}
        fn find(&mut self,_:&str,_:u8)->Result<Dispatch,Error>{self.finds+=1;if self.find==Ok(Dispatch::Submitted){self.pending=true;}self.find}
        fn indexed_query(&mut self,_:IndexedQuery,_:Cutoff)->Result<Dispatch,Error>{self.indexed+=1;self.pending=true;Ok(Dispatch::Submitted)}
        fn prepare_semantic(&mut self,_:PrepareInput,cutoff:Cutoff)->Result<Dispatch,Error>{self.prepares+=1;self.prepare_cutoff=Some(cutoff);if self.prepare==Ok(Dispatch::Submitted){self.pending=true;}self.prepare}
        fn reload(&mut self)->Result<Dispatch,Error>{self.reloads+=1;if self.reload==Ok(Dispatch::Submitted){self.pending=true;}self.reload}
        fn dispatch(&mut self)->Result<Dispatch,Error>{self.watches+=1;if self.watch==Ok(Dispatch::Submitted){self.pending=true;}self.watch}
        fn take_response(&mut self)->Option<FakeReply>{self.takes+=1;self.ready=false;self.response.take()}
        fn kind(response:&FakeReply)->ResponseKind{response.kind}
        fn retire(&mut self,_:&Deadline)->Result<(),Error>{self.running=false;Ok(())}
        fn stop(&mut self){self.running=false;self.stops+=1;}
    }
    fn preparation_input()->PrepareInput {
        let limits=PrepareLimits{manifest_bytes:64,tokenizer_bytes:64,model_bytes:64,config_bytes:64,total_input_bytes:512,header_bytes:64,rows:1,dims:1,model_f32_bytes:64,json_depth:8,json_nodes:32,json_string_bytes:64,vocab_entries:8,max_units:8,max_text_bytes:64,total_text_bytes:128,vector_bytes:128,working_bytes:1024};
        PrepareInput::from_owned(vec![1],[3;32],vec![1],vec![2],vec![3],limits).unwrap()
    }
    fn prepared_resources()->PreparedSemanticResources {
        let ready=crate::indexer::semantic_test_index().ready_semantic_resources().unwrap();
        PreparedSemanticResources{ready,model_manifest_sha256:[3;32],input_bytes:3,dims:1,vector_count:0,vector_bytes:0,generation:"model.1".into(),index_revision:1}
    }
    #[test]fn background_reload_response_is_consumed_before_find(){
        let mut p=HostPort::new(Fake::new(),1);p.host.reload=Ok(Dispatch::Submitted);p.poll();
        assert_eq!(p.find("q",1),Err(Error::Busy));assert_eq!(p.host.finds,0);
        p.host.complete(ResponseKind::Reload);p.host.reload=Ok(Dispatch::Empty);p.poll();
        assert_eq!(p.host.drops.get(),1);assert_eq!(p.host.takes,1);assert!(p.find("q",1).is_ok());
        p.host.complete(ResponseKind::Find);let response=p.take_response().unwrap();assert_eq!(response.kind,ResponseKind::Find);
    }
    #[test]fn resource_invalidation_survives_internal_background_reload_consumption() {
        let mut p=HostPort::new(Fake::new(),1);p.host.reload=Ok(Dispatch::Submitted);p.poll();
        p.host.complete(ResponseKind::Reload);p.host.reload=Ok(Dispatch::Empty);p.host.semantic_invalidated=true;
        let facts=p.poll();assert!(facts.semantic_invalidated);assert_eq!(p.host.drops.get(),1);assert!(!facts.failed);
        assert!(p.poll().semantic_invalidated);
    }
    #[test]fn background_reload_drains_after_retire_without_redispatch(){
        let mut p=HostPort::new(Fake::new(),1);p.host.reload=Ok(Dispatch::Submitted);p.poll();
        p.retire(&Deadline {ticks:100,frequency:1,domain:[1;16]}).unwrap();p.host.complete(ResponseKind::Reload);p.poll();
        assert_eq!(p.host.drops.get(),1);assert_eq!(p.host.reloads,1);assert_eq!(p.host.watches,0);assert!(!p.failed);
    }
    #[test]fn find_response_and_external_lease_are_never_stolen_or_bypassed(){
        let mut p=HostPort::new(Fake::new(),1);p.find("q",1).unwrap();p.poll();assert_eq!(p.host.reloads,0);
        p.host.complete(ResponseKind::Find);p.poll();assert_eq!(p.host.takes,0);
        let response=p.take_response().unwrap();p.poll();assert_eq!(p.host.drops.get(),0);assert_eq!(p.host.reloads,0);
        assert_eq!(p.find("q",1),Err(Error::Busy));drop(response);p.poll();assert_eq!(p.host.reloads,1);
        assert!(p.find("q",1).is_ok());
    }
    #[test]fn indexed_query_and_find_share_one_response_lease(){
        let mut p=HostPort::new(Fake::new(),1);
        let request=IndexedQuery::Read {path:"Assets/A.cs".into(),start_line:1,end_line:2};
        p.indexed_query(request,Cutoff {ticks:100,frequency:1000,domain:[1;16]}).unwrap();
        assert_eq!(p.find("q",1),Err(Error::Busy));p.host.complete(ResponseKind::IndexedQuery);
        let response=p.take_response().unwrap();p.poll();assert_eq!(p.host.drops.get(),0);
        assert_eq!(p.find("q",1),Err(Error::Busy));drop(response);p.poll();assert!(p.find("q",1).is_ok());
    }
    #[test]fn semantic_prepare_uses_shared_pending_slot_and_typed_reply(){
        let mut p=HostPort::new(Fake::new(),1);
        p.prepare_semantic(preparation_input(),Cutoff {ticks:100,frequency:1000,domain:[1;16]}).unwrap();
        assert_eq!(p.host.prepares,1);assert_eq!(p.find("q",1),Err(Error::Busy));
        p.host.complete_semantic(Ok(prepared_resources()));p.poll();assert_eq!(p.host.takes,0);
        let response=p.take_response().unwrap();assert!(matches!(response.view(),ReplyView::SemanticPrepared(Ok(_))));
        p.poll();assert_eq!(p.find("q",1),Err(Error::Busy));drop(response);p.poll();assert!(p.find("q",1).is_ok());
    }
    #[test]fn semantic_prepare_error_and_foreign_reply_fail_closed(){
        let mut p=HostPort::new(Fake::new(),1);p.prepare_semantic(preparation_input(),Cutoff {ticks:100,frequency:1000,domain:[1;16]}).unwrap();p.host.complete_semantic(Err(QueryFailure::Query));let response=p.take_response().unwrap();assert!(matches!(response.view(),ReplyView::SemanticPrepared(Err(QueryFailure::Query))));drop(response);p.poll();assert!(!p.failed);
        let mut p=HostPort::new(Fake::new(),1);p.prepare_semantic(preparation_input(),Cutoff {ticks:100,frequency:1000,domain:[1;16]}).unwrap();p.host.complete(ResponseKind::Find);assert!(p.take_response().is_none());assert!(p.failed);assert_eq!(p.host.stops,1);
    }
    #[test]fn production_service_mapping_recognizes_both_semantic_outcomes(){
        // Exercise the exact mapping functions used by WindowsHost::kind and
        // Response::view, without exposing the reactor's private lease constructor.
        let success=ServiceReply::SemanticPrepared(Ok(prepared_resources()));
        assert_eq!(service_response_kind(Ok(&success)),ResponseKind::SemanticPrepared);
        let expected=match &success {ServiceReply::SemanticPrepared(Ok(r))=>r,_=>unreachable!()};
        assert!(matches!(service_reply_view(Ok(&success)),ReplyView::SemanticPrepared(Ok(r)) if std::ptr::eq(r,expected)));
        for error in [QueryFailure::Invalid,QueryFailure::Unsupported,QueryFailure::Expired,QueryFailure::Clock,QueryFailure::Query,QueryFailure::OutputTooLarge] {
            let failure=ServiceReply::SemanticPrepared(Err(error));
            assert_eq!(service_response_kind(Ok(&failure)),ResponseKind::SemanticPrepared);
            assert!(matches!(service_reply_view(Ok(&failure)),ReplyView::SemanticPrepared(Err(actual)) if actual==error));
        }
        for (reply,kind) in [(ServiceReply::Find("find".into()),ResponseKind::Find),
            (ServiceReply::IndexedQuery(Ok("indexed".into())),ResponseKind::IndexedQuery),
            (ServiceReply::Reloaded{revision:1},ResponseKind::Reload),
            (ServiceReply::ReloadCancelled{revision:1},ResponseKind::Reload),
            (ServiceReply::Initialized,ResponseKind::Other)] {
            assert_eq!(service_response_kind(Ok(&reply)),kind);
            assert!(!matches!(service_reply_view(Ok(&reply)),ReplyView::SemanticPrepared(_)));
        }
        assert_eq!(service_response_kind(Err(ServiceError::Query)),ResponseKind::Failed);
        assert!(matches!(service_reply_view(Err(ServiceError::Query)),ReplyView::Failed));
    }
    #[test]fn prepare_rejects_every_foreign_response_kind_and_stops_once(){
        for kind in [ResponseKind::Find,ResponseKind::IndexedQuery,ResponseKind::Reload,ResponseKind::Failed,ResponseKind::Other] {
            let mut p=HostPort::new(Fake::new(),1);
            p.prepare_semantic(preparation_input(),Cutoff{ticks:100,frequency:1000,domain:[1;16]}).unwrap();
            p.host.complete(kind);p.poll();assert_eq!(p.host.takes,0);
            assert!(p.take_response().is_none());assert!(p.poll().failed);
            assert!(p.take_response().is_none());assert_eq!(p.host.takes,1);
            assert_eq!(p.host.stops,1);assert_eq!(p.host.drops.get(),1);
        }
    }
    #[test]fn semantic_response_cannot_enter_find_indexed_reload_watch_or_idle_lane(){
        for lane in 0..5 {
            let mut p=HostPort::new(Fake::new(),1);
            match lane {
                0=>p.find("q",1).unwrap(),
                1=>p.indexed_query(IndexedQuery::Read{path:"Assets/A.cs".into(),start_line:1,end_line:1},Cutoff{ticks:100,frequency:1000,domain:[1;16]}).unwrap(),
                2=>{p.host.reload=Ok(Dispatch::Submitted);p.poll();},
                3=>{p.host.watch=Ok(Dispatch::Submitted);p.poll();},
                _=>{},
            }
            p.host.complete_semantic(Ok(prepared_resources()));
            if lane<2 {assert!(p.take_response().is_none());}
            assert!(p.poll().failed);assert_eq!(p.host.stops,1);
            assert!(p.poll().failed);assert_eq!(p.host.stops,1);
        }
    }
    #[test]fn preparation_preserves_original_cutoff_and_slot_through_external_lease(){
        let mut p=HostPort::new(Fake::new(),1);
        let cutoff=Cutoff{ticks:123,frequency:456,domain:[7;16]};
        p.prepare_semantic(preparation_input(),cutoff).unwrap();
        let forwarded=p.host.prepare_cutoff.unwrap();
        assert_eq!((forwarded.ticks,forwarded.frequency,forwarded.domain),(cutoff.ticks,cutoff.frequency,cutoff.domain));
        for stage in 0..3 {
            let response=if stage==2 {Some(p.take_response().unwrap())}else{None};
            assert_eq!(p.prepare_semantic(preparation_input(),cutoff),Err(Error::Busy));
            assert_eq!(p.find("q",1),Err(Error::Busy));
            assert_eq!(p.indexed_query(IndexedQuery::Read{path:"Assets/A.cs".into(),start_line:1,end_line:1},cutoff),Err(Error::Busy));
            p.poll();assert_eq!((p.host.prepares,p.host.finds,p.host.indexed,p.host.reloads,p.host.watches),(1,0,0,0,0));
            if stage==0 {p.host.complete_semantic(Ok(prepared_resources()));}
            if stage==2 {assert_eq!(p.host.drops.get(),0);drop(response);}
        }
        p.poll();p.prepare_semantic(preparation_input(),cutoff).unwrap();assert_eq!(p.host.prepares,2);
    }
    #[test]fn existing_business_pending_or_response_lease_blocks_preparation(){
        let cutoff=Cutoff{ticks:100,frequency:1000,domain:[1;16]};
        for indexed in [false,true] {
            let mut p=HostPort::new(Fake::new(),1);
            if indexed {p.indexed_query(IndexedQuery::Read{path:"Assets/A.cs".into(),start_line:1,end_line:1},cutoff).unwrap();}else{p.find("q",1).unwrap();}
            assert_eq!(p.prepare_semantic(preparation_input(),cutoff),Err(Error::Busy));
            p.host.complete(if indexed {ResponseKind::IndexedQuery}else{ResponseKind::Find});
            assert_eq!(p.prepare_semantic(preparation_input(),cutoff),Err(Error::Busy));
            let response=p.take_response().unwrap();p.poll();
            assert_eq!(p.prepare_semantic(preparation_input(),cutoff),Err(Error::Busy));
            assert_eq!(p.host.prepares,0);drop(response);p.poll();
            p.prepare_semantic(preparation_input(),cutoff).unwrap();assert_eq!(p.host.prepares,1);
        }
    }
    #[test]fn watch_pending_uses_same_lane_and_releases_only_after_actual_completion(){
        let mut p=HostPort::new(Fake::new(),1);p.host.watch=Ok(Dispatch::Submitted);p.poll();p.poll();
        assert_eq!(p.host.watches,1);assert_eq!(p.find("q",1),Err(Error::Busy));assert_eq!(p.host.takes,0);
        p.host.pending=false;p.host.watch=Ok(Dispatch::Empty);p.poll();assert!(p.find("q",1).is_ok());
    }
    #[test]fn busy_is_retained_but_other_background_errors_stop_once(){
        let mut p=HostPort::new(Fake::new(),1);p.host.reload=Err(Error::Busy);assert!(!p.poll().failed);assert_eq!(p.host.watches,0);
        p.host.reload=Err(Error::Port);assert!(p.poll().failed);assert_eq!(p.host.stops,1);assert!(p.poll().failed);assert_eq!(p.host.stops,1);
        let mut p=HostPort::new(Fake::new(),1);p.host.watch=Err(Error::Port);assert!(p.poll().failed);assert_eq!(p.host.stops,1);
    }
    #[test]fn find_busy_and_response_kind_errors_cannot_misassociate(){
        let mut p=HostPort::new(Fake::new(),1);p.host.find=Err(Error::Busy);assert_eq!(p.find("q",1),Err(Error::Busy));assert_eq!(p.pending,Pending::Idle);
        p.host.find=Ok(Dispatch::Submitted);p.find("q",1).unwrap();p.host.complete(ResponseKind::Reload);assert!(p.take_response().is_none());assert!(p.poll().failed);
        let mut p=HostPort::new(Fake::new(),1);p.host.reload=Ok(Dispatch::Submitted);p.poll();p.host.complete(ResponseKind::Find);assert!(p.poll().failed);
    }
}
