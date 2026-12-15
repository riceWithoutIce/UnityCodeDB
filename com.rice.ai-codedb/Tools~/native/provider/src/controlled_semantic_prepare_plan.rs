// Startup ordering owner for the future semantic profile. This is a pure
// state machine: no IO, reader, worker, model, queue or qualification grant.
use crate::controlled_semantic_prepare_wire::{PrepareCompletion,PrepareRequest};

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum PlanState {Legacy,AwaitInitialization,AwaitPrepareWrite,Preparing,Prepared,ToolsListed,Failed,Retiring}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum PlanError {Busy,Protocol,Closed,PreparationFailed}
pub(crate) struct SemanticPreparePlan {state:PlanState,request:Option<PrepareRequest>,write_completed:bool,resources_held:bool}
impl SemanticPreparePlan {
    pub(crate) fn legacy()->Self {Self {state:PlanState::Legacy,request:None,write_completed:false,resources_held:false}}
    pub(crate) fn explicit(request:PrepareRequest)->Self {Self {state:PlanState::AwaitInitialization,request:Some(request),write_completed:false,resources_held:false}}
    pub(crate) fn state(&self)->PlanState {self.state}
    pub(crate) fn initialize_complete(&mut self)->Result<(),PlanError> {match self.state {PlanState::AwaitInitialization=>{self.state=PlanState::AwaitPrepareWrite;Ok(())},PlanState::Legacy=>Err(PlanError::Protocol),_=>Err(PlanError::Busy)}}
    pub(crate) fn prepare_written(&mut self)->Result<(),PlanError> {match self.state {PlanState::AwaitPrepareWrite=>{self.write_completed=true;self.state=PlanState::Preparing;Ok(())},_=>Err(PlanError::Busy)}}
    pub(crate) fn completion(&mut self,value:PrepareCompletion)->Result<(),PlanError> {
        if self.state!=PlanState::Preparing||!self.write_completed{return Err(PlanError::Busy);}
        match value {PrepareCompletion::Completed {..}=>{self.resources_held=true;self.state=PlanState::Prepared;Ok(())},PrepareCompletion::Failed {..}=>{self.state=PlanState::Failed;Err(PlanError::PreparationFailed)}}
    }
    pub(crate) fn tools_list(&mut self)->Result<u8,PlanError> {match self.state {PlanState::Legacy=>{self.state=PlanState::ToolsListed;Ok(3)},PlanState::Prepared=>{self.state=PlanState::ToolsListed;Ok(5)},PlanState::AwaitInitialization|PlanState::AwaitPrepareWrite|PlanState::Preparing=>Err(PlanError::Busy),PlanState::Failed|PlanState::Retiring=>Err(PlanError::Closed),PlanState::ToolsListed=>Err(PlanError::Busy)}}
    pub(crate) fn retire(&mut self)->Result<(),PlanError> {match self.state {PlanState::Preparing|PlanState::AwaitPrepareWrite=>Err(PlanError::Busy),PlanState::Legacy|PlanState::Prepared|PlanState::ToolsListed=>{self.state=PlanState::Retiring;Ok(())},PlanState::AwaitInitialization=>Err(PlanError::Busy),PlanState::Failed|PlanState::Retiring=>Err(PlanError::Closed)}}
    pub(crate) fn invalidate(&mut self) {if self.state!=PlanState::Retiring {self.resources_held=false;self.state=PlanState::Failed;}}
    pub(crate) fn request_id(&self)->Option<&str> {self.request.as_ref().map(|v|v.id.as_str())}
    pub(crate) fn resources_held(&self)->bool {self.resources_held}
}

#[cfg(test)]
#[path="controlled_semantic_prepare_plan_tests.rs"]mod tests;
