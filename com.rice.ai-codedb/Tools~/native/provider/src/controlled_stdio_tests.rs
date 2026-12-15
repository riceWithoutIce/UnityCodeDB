use super::*;
use std::cell::Cell;
use std::rc::Rc;

#[derive(Clone)]struct FakeClock {ticks:Rc<Cell<u64>>,frequency:Rc<Cell<u64>>,failed:Rc<Cell<bool>>}
impl Clock for FakeClock{fn read(&mut self)->Result<Reading,Error>{if self.failed.get(){Err(Error::Clock)}else{Ok(Reading{ticks:self.ticks.get(),frequency:self.frequency.get()})}}}
enum FakeReplyKind {Find(String),Prepared(Result<PreparedSemanticResources,QueryFailure>)}
struct FakeReply {kind:FakeReplyKind,drops:Rc<Cell<usize>>}
impl Reply for FakeReply{fn view(&self)->ReplyView<'_>{match &self.kind{FakeReplyKind::Find(text)=>ReplyView::Find(text),FakeReplyKind::Prepared(Ok(resources))=>ReplyView::SemanticPrepared(Ok(resources)),FakeReplyKind::Prepared(Err(error))=>ReplyView::SemanticPrepared(Err(*error))}}}
impl Drop for FakeReply{fn drop(&mut self){self.drops.set(self.drops.get()+1);}}
struct FakePort {semantic_invalidated:bool,ready:bool,settled:bool,conditions:[bool;4],failed:bool,busy:bool,starts:usize,finds:usize,prepares:usize,retires:usize,stops:usize,reply:Option<FakeReply>,prepared:Option<Result<PreparedSemanticResources,QueryFailure>>,drops:Rc<Cell<usize>>,last_indexed:Option<IndexedQuery>}
impl Port for FakePort {
 type Reply=FakeReply;
 fn start(&mut self)->Result<(),Error>{self.starts+=1;Ok(())}
 fn poll(&mut self)->PortFacts{PortFacts{semantic_invalidated:self.semantic_invalidated,initialized:self.ready,settled:self.settled,admission_closed:self.settled&&self.conditions[0],business_settled:self.settled&&self.conditions[1],background_settled:self.settled&&self.conditions[2],writers_settled:self.settled&&self.conditions[3],failed:self.failed}}
 fn find(&mut self,query:&str,_:u8)->Result<(),Error>{if self.busy{return Err(Error::Busy);}self.finds+=1;self.reply=Some(FakeReply{kind:FakeReplyKind::Find(query.into()),drops:self.drops.clone()});Ok(())}
 fn indexed_query(&mut self,query:IndexedQuery,_:Cutoff)->Result<(),Error>{if self.busy{return Err(Error::Busy);}self.finds+=1;self.reply=Some(FakeReply{kind:FakeReplyKind::Find(format!("{query:?}")),drops:self.drops.clone()});self.last_indexed=Some(query);Ok(())}
 fn prepare_semantic(&mut self,_:PrepareInput,_:Cutoff)->Result<(),Error>{if self.busy{return Err(Error::Busy);}self.prepares+=1;self.reply=self.prepared.take().map(|result|FakeReply{kind:FakeReplyKind::Prepared(result),drops:self.drops.clone()});Ok(())}
 fn take_response(&mut self)->Option<Self::Reply>{self.reply.take()}
 fn retire(&mut self,_:&Deadline)->Result<(),Error>{self.retires+=1;Ok(())}
 fn stop(&mut self){self.stops+=1;}
}
type TestEngine=Engine<FakePort,FakeClock>;
fn context()->Context{Context{project_identity:format!("sha256:{}","a".repeat(64)),binding:json!({"control_contract_id":"test","control_contract_version":1,"control_contract_sha256":"b".repeat(64),"runtime_contract_sha256":"c".repeat(64),"instance_id":"d".repeat(32),"generation_id":"poc.1","activation_epoch":"e".repeat(32),"lifecycle_id":"isolated","owner_epoch":"f".repeat(32)}),provider_identity:json!({"provider_id":"rice/codedb-controlled","version":"0.5.0-controlled-v1","commit":"1".repeat(40),"executable_sha256":"2".repeat(64)}),host_source_id:"3".repeat(32),project_root:"G:/fixture/input/project".into(),domain_id:"4".repeat(32),frequency:1000}}
fn fixture()->TestEngine{let drops=Rc::new(Cell::new(0));Engine::new(context(),Limits{query_bytes:128,max_results:50,response_bytes:8192},FakePort{semantic_invalidated:false,ready:true,settled:false,conditions:[true;4],failed:false,busy:false,starts:0,finds:0,prepares:0,retires:0,stops:0,reply:None,prepared:None,drops,last_indexed:None},FakeClock{ticks:Rc::new(Cell::new(100)),frequency:Rc::new(Cell::new(1000)),failed:Rc::new(Cell::new(false))}).unwrap()}
fn send(e:&mut TestEngine,v:Value)->Result<(),Error>{e.receive(canonical(&v).as_bytes())}
fn init()->Value{json!({"jsonrpc":"2.0","id":"bootstrap.initialize","method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"codedb-session-stdio-profile","version":"1.0.0"}}})}
fn notification()->Value{json!({"jsonrpc":"2.0","method":"notifications/initialized","params":{}})}
fn list()->Value{json!({"jsonrpc":"2.0","id":"bootstrap.tools-list","method":"tools/list","params":{}})}
fn ready(e:&mut TestEngine){send(e,init()).unwrap();assert!(e.output().unwrap().is_some());e.write_completed().unwrap();send(e,notification()).unwrap();send(e,list()).unwrap();e.write_completed().unwrap();assert_eq!(e.phase(),Phase::Ready);}
fn query()->Value{json!({"jsonrpc":"2.0","id":"5".repeat(32),"method":"tools/call","params":{"name":"codedb_find","arguments":{"query":"中文.cs","project":context().project_root,"max_results":50}}})}
fn retire()->Value{let c=context();json!({"jsonrpc":"2.0","id":format!("lifecycle.retire.{}","6".repeat(32)),"method":"codedb/lifecycle/retire","params":{"lifecycle_contract":"codedb-service-lifecycle-v1","project_identity":c.project_identity,"binding":c.binding,"provider_identity":c.provider_identity,"host_source_id":c.host_source_id,"retirement_id":"6".repeat(32),"challenge_nonce":"7".repeat(64),"deadline_proof":{"clock_contract":"qpc-ticks-v1","domain_id":c.domain_id,"frequency":"1000","deadline_ticks":"1000"}}})}
#[test]fn bootstrap_waits_for_actual_initialized_facts(){let mut e=fixture();e.port.ready=false;send(&mut e,init()).unwrap();assert!(e.output().unwrap().is_none());assert_eq!(e.port.starts,1);e.port.ready=true;e.poll().unwrap();let out:String=String::from_utf8(e.output().unwrap().unwrap().to_vec()).unwrap();assert!(out.contains("\"tools\":{}"));e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();e.write_completed().unwrap();assert_eq!(e.phase(),Phase::Ready);}
#[test]fn bootstrap_requires_exact_frozen_client(){let mut e=fixture();let mut v=init();v["params"]["clientInfo"]["name"]=json!("legacy");assert_eq!(send(&mut e,v),Err(Error::Schema));assert_eq!(e.port.starts,0);assert_eq!(e.phase(),Phase::Failed);}
#[test]fn tools_schema_matches_existing_node_bootstrap_exactly(){let mut e=fixture();send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();let response:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();assert_eq!(response["result"]["tools"][0]["inputSchema"],json!({"type":"object","properties":{"query":{"type":"string"},"project":{"type":"string"},"max_results":{"type":"integer"}},"required":["query"]}));}
#[test]fn occupied_original_port_rejects_one_request_without_queue_or_session_failure(){let mut e=fixture();ready(&mut e);e.port.busy=true;send(&mut e,query()).unwrap();assert_eq!(e.phase(),Phase::Ready);assert!(e.business_id.is_none());assert!(e.held_reply.is_none());let response:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();assert_eq!(response["id"],query()["id"]);assert_eq!(response["result"],json!({"content":[{"type":"text","text":"controlled query busy"}],"isError":true}));assert_eq!(e.port.finds,0);assert_eq!(send(&mut e,query()),Err(Error::Busy));e.write_completed().unwrap();assert_eq!(e.port.drops.get(),0);e.port.busy=false;send(&mut e,query()).unwrap();assert_eq!(e.port.finds,1);}
#[test]fn canonical_utf8_and_exact_integer_preserved(){let v=json!({"a":"中文\n\t\u{0000}\u{001b}","b":2});assert_eq!(canonical(&v),"{\"a\":\"中文\\n\\t\\u0000\\u001b\",\"b\":2}");assert_eq!(parse(canonical(&v).as_bytes()).unwrap(),v);for b in [br#"{"a":1,"a":1}"#.as_slice(),br#"{"A":1,"a":2}"#.as_slice(),br#"{"a":1.0}"#.as_slice(),br#"{"a":1e0}"#.as_slice(),br#"{"b":2,"a":1}"#.as_slice(),br#"{"a":9007199254740992}"#.as_slice()]{assert!(parse(b).is_err());}}
#[test]fn business_single_slot_and_lease_survive_write(){let mut e=fixture();ready(&mut e);send(&mut e,query()).unwrap();assert_eq!(send(&mut e,query()),Err(Error::Busy));e.poll().unwrap();assert_eq!(e.port.drops.get(),0);assert_eq!(send(&mut e,query()),Err(Error::Busy));let result:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();assert_eq!(result["result"]["content"][0]["text"],json!("中文.cs"));e.write_completed().unwrap();assert_eq!(e.port.drops.get(),1);assert!(e.business_id.is_none());}
#[test]fn write_failure_keeps_original_business_response(){let mut e=fixture();ready(&mut e);send(&mut e,query()).unwrap();e.poll().unwrap();assert_eq!(e.write_failed(),Error::Write);assert_eq!(e.port.drops.get(),0);assert!(e.held_reply.is_some());assert_eq!(e.port.stops,1);assert!(e.output().is_err());}
#[test]fn project_limit_and_id_reject_before_dispatch(){for change in 0..5{let mut e=fixture();ready(&mut e);let mut v=query();match change{0=>v["params"]["arguments"]["max_results"]=json!(256),1=>v["params"]["arguments"]["max_results"]=json!(0),2=>v["params"]["arguments"]["project"]=json!("G:/another"),3=>v["id"]=json!("lifecycle.foreign"),_=>v["params"]["arguments"]["query"]=json!("x".repeat(129))};assert!(send(&mut e,v).is_err());assert_eq!(e.port.finds,0);}}
#[test]fn retirement_requires_actual_resource_settlement(){let mut e=fixture();ready(&mut e);let request=retire();send(&mut e,request.clone()).unwrap();assert_eq!(e.port.retires,1);e.poll().unwrap();assert!(e.output().unwrap().is_none());send(&mut e,request.clone()).unwrap();assert_eq!(e.port.retires,1);e.port.settled=true;e.poll().unwrap();let response:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();let mut expected=request["params"].clone();expected["terminal"]=json!("Quiesced");expected["conditions"]=json!({"admission_closed":true,"background_settled":true,"business_settled":true,"writers_settled":true});expected["service_quiesced"]=json!(true);expected["journal_refs"]=json!([]);expected["completed_ticks"]=json!("100");assert_eq!(response["result"],expected);e.write_completed().unwrap();assert_eq!(e.phase(),Phase::Quiesced);send(&mut e,request).unwrap();assert!(e.output().unwrap().is_none());assert_eq!(e.port.retires,1);}
#[test]fn retirement_does_not_displace_active_business_or_lease(){let mut e=fixture();ready(&mut e);send(&mut e,query()).unwrap();send(&mut e,retire()).unwrap();e.port.settled=true;e.poll().unwrap();assert!(matches!(e.output.as_ref().unwrap().kind,WriteKind::Business));assert_eq!(e.port.drops.get(),0);e.write_completed().unwrap();e.poll().unwrap();assert!(matches!(e.output.as_ref().unwrap().kind,WriteKind::Retirement));}
#[test]fn every_retirement_condition_is_independently_required(){for index in 0..4{let mut e=fixture();ready(&mut e);send(&mut e,retire()).unwrap();e.port.settled=true;e.port.conditions[index]=false;e.poll().unwrap();assert!(e.output().unwrap().is_none());e.port.conditions[index]=true;e.poll().unwrap();assert!(e.output().unwrap().is_some());}}
#[test]fn binding_nonce_and_conflicting_retirement_fail(){for field in ["project_identity","host_source_id","challenge_nonce"]{let mut e=fixture();ready(&mut e);let mut v=retire();v["params"][field]=json!("invalid");assert!(send(&mut e,v).is_err());assert_eq!(e.port.retires,0);}let mut e=fixture();ready(&mut e);send(&mut e,retire()).unwrap();let mut changed=retire();changed["params"]["challenge_nonce"]=json!("8".repeat(64));assert_eq!(send(&mut e,changed),Err(Error::Binding));assert_eq!(e.port.retires,1);}
#[test]fn malformed_and_wrong_clock_do_not_retire(){for (key,value) in [("domain_id",json!("9".repeat(32))),("frequency",json!("2000")),("deadline_ticks",json!("01000")),("deadline_ticks",json!("9223372036854775808")),("deadline_ticks",json!(1000)),("effective_deadline",json!(1000))]{let mut e=fixture();ready(&mut e);let mut v=retire();v["params"]["deadline_proof"][key]=value;assert!(send(&mut e,v).is_err());assert_eq!(e.port.retires,0);}}
#[test]fn expired_or_late_resource_completion_never_outputs_receipt(){let mut e=fixture();ready(&mut e);e.clock.ticks.set(999);assert_eq!(send(&mut e,retire()),Err(Error::Expired));assert_eq!(e.port.retires,0);let mut e=fixture();ready(&mut e);send(&mut e,retire()).unwrap();e.port.settled=true;e.clock.ticks.set(999);assert_eq!(e.poll(),Err(Error::Expired));assert!(e.output.is_none());}
#[test]fn output_submission_and_write_completion_recheck_original_deadline(){for stage in 0..2{let mut e=fixture();ready(&mut e);send(&mut e,retire()).unwrap();e.port.settled=true;e.poll().unwrap();if stage==1{assert!(e.output().unwrap().is_some());}e.clock.ticks.set(999);if stage==0{assert_eq!(e.output().unwrap_err(),Error::Expired);}else{assert_eq!(e.write_completed(),Err(Error::Expired));}assert_eq!(e.phase(),Phase::Failed);}}
#[test]fn clock_fault_regression_or_frequency_change_is_sticky(){for mode in 0..3{let mut e=fixture();ready(&mut e);send(&mut e,retire()).unwrap();match mode{0=>e.clock.failed.set(true),1=>e.clock.frequency.set(2000),_=>e.clock.ticks.set(99)};assert_eq!(e.poll(),Err(Error::Clock));e.clock.failed.set(false);e.clock.frequency.set(1000);e.clock.ticks.set(100);assert_eq!(e.poll(),Err(Error::Closed));}}
#[test]fn resource_fault_or_eof_never_claims_quiescence(){let mut e=fixture();ready(&mut e);send(&mut e,retire()).unwrap();e.port.failed=true;assert_eq!(e.poll(),Err(Error::Port));assert!(e.output.is_none());let mut e=fixture();ready(&mut e);send(&mut e,retire()).unwrap();e.input_eof();assert!(e.output().is_err());assert_eq!(e.phase(),Phase::Closed);assert_eq!(e.port.stops,1);}
#[test]fn framed_input_is_bounded_and_never_spools_second_command(){let mut f=Framer::new();assert!(f.feed(b"{\"a\"").unwrap().is_none());assert_eq!(f.feed(b":1}\n").unwrap(),Some(b"{\"a\":1}".to_vec()));assert_eq!(f.eof(),Ok(()));let mut f=Framer::new();assert!(f.feed(&vec![b'x';FRAME_MAX]).unwrap().is_none());assert_eq!(f.feed(b"x"),Err(Error::Capacity));assert_eq!(f.feed(b"\n"),Err(Error::Closed));let mut f=Framer::new();assert_eq!(f.feed(b"{}\n{}\n"),Err(Error::Capacity));let mut f=Framer::new();assert_eq!(f.feed(b"{}\r\n"),Err(Error::Schema));}
#[test]fn bad_context_and_missing_identity_reject_before_owner_transfer(){let mut c=context();c.binding["owner_epoch"]=Value::Null;assert!(c.validate().is_err());let mut c=context();c.provider_identity["executable_sha256"]=json!("old");assert!(c.validate().is_err());let mut c=context();c.project_root="G:/root/../escape".into();assert!(c.validate().is_err());}

fn indexed_read()->Value {
 json!({"jsonrpc":"2.0","id":"7".repeat(32),"method":"tools/call","params":{
  "name":"codedb_read","arguments":{"project":"G:/fixture/input/project","path":"Assets/A.cs","start_line":1,"end_line":2,"language":null},
  "deadline_proof":{"clock_contract":"qpc-ticks-v1","domain_id":"4".repeat(32),"frequency":"1000","deadline_ticks":"1000"}}})
}
#[test]fn indexed_query_proof_and_strict_args_reject_before_port_dispatch() {
 for mode in 0..6 {
  let mut e=fixture();ready(&mut e);let mut v=indexed_read();
  match mode {0=>{v["params"].as_object_mut().unwrap().remove("deadline_proof");},
   1=>v["params"]["deadline_proof"]["domain_id"]=json!("8".repeat(32)),
   2=>v["params"]["arguments"]["startLine"]=json!(1),3=>v["params"]["arguments"]["path"]=json!("../escape.cs"),
   4=>v["params"]["arguments"]["language"]=json!("csharp"),_=>v["params"]["arguments"]["end_line"]=json!(201)}
  assert!(send(&mut e,v).is_err());assert_eq!(e.port.finds,0);
 }
}
#[test]fn expired_indexed_request_returns_completed_failure_without_stopping_service() {
 let mut e=fixture();ready(&mut e);e.clock.ticks.set(999);send(&mut e,indexed_read()).unwrap();
 assert_eq!(e.phase(),Phase::Ready);assert_eq!(e.port.finds,0);assert_eq!(e.port.stops,0);
 let response:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();assert_eq!(response["result"]["isError"],json!(true));
 e.write_completed().unwrap();send(&mut e,query()).unwrap();assert_eq!(e.port.finds,1);
}
#[test]fn indexed_query_uses_original_response_slot_and_expiry_cannot_publish_success() {
 let mut e=fixture();ready(&mut e);send(&mut e,indexed_read()).unwrap();e.poll().unwrap();
 assert_eq!(e.port.drops.get(),0);assert_eq!(send(&mut e,query()),Err(Error::Busy));
 e.clock.ticks.set(999);let response:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();
 assert_eq!(response["result"]["isError"],json!(true));assert_eq!(e.port.stops,0);assert_eq!(e.port.drops.get(),0);
 e.write_completed().unwrap();assert_eq!(e.port.drops.get(),1);assert!(e.business_deadline.is_none());
}
#[test]fn text_query_rejects_unsupported_options_and_shares_single_business_slot() {
 let mut e=fixture();ready(&mut e);let mut v=indexed_read();v["params"]["name"]=json!("codedb_text_search");
 v["params"]["arguments"]=json!({"project":"G:/fixture/input/project","query":"needle","path_glob":null,"limit":2,"language":null,"regex":false});
 send(&mut e,v).unwrap();assert_eq!(e.port.finds,1);assert_eq!(send(&mut e,indexed_read()),Err(Error::Busy));
 e.poll().unwrap();e.write_completed().unwrap();assert_eq!(e.port.drops.get(),1);
}

fn semantic_fixture()->TestEngine {
 let (port,clock)=fixture().into_parts();
 let ready=crate::indexer::semantic_test_index().ready_semantic_resources().unwrap();
 Engine::new_with_semantic_resources(context(),Limits {query_bytes:128,max_results:50,response_bytes:8192},port,clock,ready).unwrap()
}
fn deterministic_fixture()->TestEngine {
 let (port,clock)=fixture().into_parts();
 Engine::new_deterministic(context(),Limits {query_bytes:128,max_results:50,response_bytes:8192},port,clock).unwrap()
}
#[test]fn deterministic_bootstrap_and_all_five_queries_share_original_slot_without_preparation() {
 let _guard=crate::indexer::model_access_probe::forbid();
 let mut e=deterministic_fixture();send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();
 let output:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();
 let names=output["result"]["tools"].as_array().unwrap().iter().map(|tool|tool["name"].as_str().unwrap()).collect::<Vec<_>>();
 assert_eq!(names,vec!["codedb_find","codedb_read","codedb_text_search","codedb_search","codedb_context"]);e.write_completed().unwrap();
 for name in names {
  let request=match name {"codedb_find"=>query(),"codedb_read"=>indexed_read(),_=>semantic_query(name,2)};
  send(&mut e,request).unwrap();assert_eq!(send(&mut e,query()),Err(Error::Busy));
  match name {
   "codedb_read"=>assert!(matches!(e.port.last_indexed,Some(IndexedQuery::Read {..}))),
   "codedb_text_search"=>assert!(matches!(e.port.last_indexed,Some(IndexedQuery::TextSearch {..}))),
   "codedb_search"=>assert!(matches!(e.port.last_indexed,Some(IndexedQuery::DeterministicSearch {..}))),
   "codedb_context"=>assert!(matches!(e.port.last_indexed,Some(IndexedQuery::DeterministicContext {..}))),_=>{}
  }
  e.poll().unwrap();assert_eq!(e.port.drops.get(),e.port.finds-1);e.write_completed().unwrap();
 }
 assert_eq!(e.port.finds,5);assert_eq!(e.port.prepares,0);assert_eq!(e.port.starts,1);assert!(e.semantic_resources.is_none());
}
#[test]fn deterministic_profile_refuses_both_preparation_install_paths_without_consuming_ingress() {
 let mut e=deterministic_fixture();
 assert_eq!(e.install_preparation_plan(preparation_plan()),Err(Error::Binding));
 let mut ingress=ready_ingress();assert_eq!(e.install_preparation_from_ingress(&mut ingress),Err(Error::Binding));
 assert_eq!(ingress.state(),PrepareIngressState::Ready);assert_eq!(e.port.prepares,0);assert!(e.preparation.is_none());
}
fn semantic_query(name:&str,limit:u8)->Value {
 let mut request=indexed_read();request["params"]["name"]=json!(name);
 request["params"]["arguments"]=json!({"project":context().project_root,"query":"needle","path_glob":null,"limit":limit,"language":null,"regex":false});request
}
#[test]fn original_constructor_advertises_exact_three_routes_and_rejects_semantic_wire() {
 let mut e=fixture();send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();
 let output:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();
 let names=output["result"]["tools"].as_array().unwrap().iter().map(|tool|tool["name"].as_str().unwrap()).collect::<Vec<_>>();
 assert_eq!(names,vec!["codedb_find","codedb_read","codedb_text_search"]);
 e.write_completed().unwrap();assert_eq!(send(&mut e,semantic_query("codedb_search",2)),Err(Error::Schema));assert_eq!(e.port.finds,0);
}
#[test]fn explicit_ready_constructor_advertises_five_routes_inside_existing_frame_budget() {
 let mut e=semantic_fixture();send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();
 let bytes=e.output().unwrap().unwrap().to_vec();assert!(bytes.len()<=WRITE_MAX);
 let output:Value=serde_json::from_slice(&bytes).unwrap();let tools=output["result"]["tools"].as_array().unwrap();assert_eq!(tools.len(),5);
 assert_eq!(tools[3]["name"],json!("codedb_search"));assert_eq!(tools[4]["name"],json!("codedb_context"));
 for tool in &tools[3..] {assert_eq!(tool["inputSchema"]["additionalProperties"],json!(false));assert_eq!(tool["inputSchema"]["properties"]["path_glob"],json!({"type":"null"}));}
}
#[test]fn original_ready_capability_travels_with_typed_request_and_existing_slot() {
 for name in ["codedb_search","codedb_context"] {
  let mut e=semantic_fixture();let original=e.semantic_resources.as_ref().unwrap().clone();ready(&mut e);
  send(&mut e,semantic_query(name,2)).unwrap();
  let resources=match e.port.last_indexed.as_ref().unwrap() {
   IndexedQuery::Search {resources,..}|IndexedQuery::Context {resources,..}=>resources.as_ref().unwrap(),_=>panic!("wrong typed route"),
  };
  assert_eq!(resources,&original);assert_eq!(send(&mut e,indexed_read()),Err(Error::Busy));
  e.poll().unwrap();assert_eq!(e.port.drops.get(),0);e.write_completed().unwrap();assert_eq!(e.port.drops.get(),1);
 }
}
#[test]fn replaced_resources_cannot_be_promoted_by_old_five_route_profile() {
 let mut e=semantic_fixture();let index=e.semantic_resources.as_ref().unwrap().index().clone();ready(&mut e);
 *index.model.write()=Some(std::sync::Arc::new(crate::embedding::MinishEmbeddingModel::semantic_test_model()));
 assert!(index.ready_semantic_resources().is_some());
 assert_eq!(send(&mut e,semantic_query("codedb_context",2)),Err(Error::Binding));assert_eq!(e.port.finds,0);
}
#[test]fn semantic_proof_and_canonical_options_are_still_required_before_dispatch() {
 for mode in 0..5 {
  let mut e=semantic_fixture();ready(&mut e);let mut request=semantic_query("codedb_search",2);
  match mode {
   0=>{request["params"].as_object_mut().unwrap().remove("deadline_proof");},
   1=>request["params"]["deadline_proof"]["domain_id"]=json!("8".repeat(32)),
   2=>request["params"]["arguments"]["semantic_ready"]=json!(true),
   3=>request["params"]["arguments"]["regex"]=json!(true),
   _=>request["params"]["arguments"]["limit"]=json!(51),
  }
  assert!(send(&mut e,request).is_err());assert_eq!(e.port.finds,0);
 }
}

fn preparation_input()->PrepareInput {
 let limits=crate::controlled_semantic_prepare::PrepareLimits{manifest_bytes:64,tokenizer_bytes:64,model_bytes:64,config_bytes:64,total_input_bytes:512,header_bytes:64,rows:1,dims:1,model_f32_bytes:64,json_depth:8,json_nodes:32,json_string_bytes:64,vocab_entries:8,max_units:8,max_text_bytes:64,total_text_bytes:128,vector_bytes:128,working_bytes:1024};
 PrepareInput::from_owned(vec![1], [3;32], vec![1], vec![2], vec![3], limits).unwrap()
}
fn preparation_plan()->PreparationPlan { PreparationPlan::new(preparation_input(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}) }
fn preparation_limits()->PrepareLimits {
 PrepareLimits{manifest_bytes:64,tokenizer_bytes:64,model_bytes:64,config_bytes:64,total_input_bytes:512,header_bytes:64,rows:1,dims:1,model_f32_bytes:64,json_depth:8,json_nodes:32,json_string_bytes:64,vocab_entries:8,max_units:8,max_text_bytes:64,total_text_bytes:128,vector_bytes:128,working_bytes:1024}
}
fn owned_transfer()->OwnedSemanticTransfer {
 OwnedSemanticTransfer{manifest:vec![1,2,3,4],files:vec![("tokenizer.json".into(),vec![5]),("model.safetensors".into(),vec![6,7,8]),("config.json".into(),vec![9])],total_bytes:5,total_transfer_bytes:9,chunk_count:4}
}
fn wire_request()->PrepareRequest {
 let files=json!([{"name":"tokenizer.json","bytes":1,"sha256":"a".repeat(64)},{"name":"model.safetensors","bytes":3,"sha256":"b".repeat(64)},{"name":"config.json","bytes":1,"sha256":"c".repeat(64)}]);
 PrepareRequest{id:"semantic.prepare.".to_owned()+&"1".repeat(32),params:json!({
  "semantic_prepare_contract":"codedb-semantic-prepare-v1","project_identity":context().project_identity,"binding":context().binding,"provider_identity":context().provider_identity,"host_source_id":context().host_source_id,"profile":"controlled-semantic-query-v1","preparation_id":"1".repeat(32),"challenge_nonce":"2".repeat(64),"deadline_proof":{"clock_contract":"qpc-ticks-v1","domain_id":"4".repeat(32),"frequency":"1000","deadline_ticks":"1000"},"input_root":"G:/model","model_manifest_sha256":"03".repeat(32),"model_input_bytes":5,"files":files,"limits":{"maxModelBytes":100,"maxVectorBytes":100,"maxVectorCount":10,"maxDimensions":10},"transfer":{"chunk_bytes":4,"max_chunks":16,"max_transfer_bytes":100,"manifest_bytes":4,"manifest_sha256":"03".repeat(32)}
 })}
}
fn wire_chunk(request:&PrepareRequest,file:&str,offset:usize,sequence:usize,bytes:&str)->Vec<u8> {
 let p=&request.params;canonical(&json!({"jsonrpc":"2.0","id":format!("semantic.prepare.{}.chunk.{}",p["preparation_id"].as_str().unwrap(),sequence),"method":"codedb/semantic/prepare-chunk","params":{"semantic_prepare_contract":"codedb-semantic-prepare-v1","project_identity":p["project_identity"],"binding":p["binding"],"provider_identity":p["provider_identity"],"host_source_id":p["host_source_id"],"profile":p["profile"],"preparation_id":p["preparation_id"],"challenge_nonce":p["challenge_nonce"],"deadline_proof":p["deadline_proof"],"file":file,"offset":offset,"sequence":sequence+1,"bytes":bytes,"sha256":"e".repeat(64)}})).into_bytes()
}
fn wire_commit(request:&PrepareRequest)->Vec<u8> {
 let p=&request.params;canonical(&json!({"jsonrpc":"2.0","id":format!("semantic.prepare.{}.commit",p["preparation_id"].as_str().unwrap()),"method":"codedb/semantic/prepare-commit","params":{"semantic_prepare_contract":"codedb-semantic-prepare-v1","project_identity":p["project_identity"],"binding":p["binding"],"provider_identity":p["provider_identity"],"host_source_id":p["host_source_id"],"profile":p["profile"],"preparation_id":p["preparation_id"],"challenge_nonce":p["challenge_nonce"],"deadline_proof":p["deadline_proof"],"manifest_bytes":4,"files":p["files"],"total_bytes":5,"total_transfer_bytes":9,"chunk_count":4}})).into_bytes()
}
fn prepared_reply()->PreparedSemanticResources {
 let ready=crate::indexer::semantic_test_index().ready_semantic_resources().unwrap();
 PreparedSemanticResources{ready,model_manifest_sha256:[3;32],input_bytes:3,dims:1,vector_count:0,vector_bytes:0,generation:"model.1".into(),index_revision:1}
}
#[test]fn semantic_preparation_reply_cannot_complete_an_ordinary_find() {
 let mut e=fixture();ready(&mut e);send(&mut e,query()).unwrap();
 assert_eq!(e.port.finds,1);
 e.port.reply=Some(FakeReply{kind:FakeReplyKind::Prepared(Ok(prepared_reply())),drops:e.port.drops.clone()});
 assert_eq!(e.poll(),Err(Error::Protocol));assert_eq!(e.phase(),Phase::Failed);
 assert!(e.output.is_none());assert_eq!(e.port.stops,1);
}
fn preparation_fixture(reply:Option<Result<PreparedSemanticResources,QueryFailure>>)->TestEngine {
 let drops=Rc::new(Cell::new(0));
 let port=FakePort{semantic_invalidated:false,ready:true,settled:false,conditions:[true;4],failed:false,busy:false,starts:0,finds:0,prepares:0,retires:0,stops:0,reply:None,prepared:reply,drops:drops.clone(),last_indexed:None};
 Engine::new_with_preparation_plan(context(),Limits{query_bytes:128,max_results:50,response_bytes:8192},port,FakeClock{ticks:Rc::new(Cell::new(100)),frequency:Rc::new(Cell::new(1000)),failed:Rc::new(Cell::new(false))},PreparationPlan::new(preparation_input(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]})).unwrap()
}
fn ready_ingress()->PrepareIngress {
 let request=wire_request();let header=canonical(&json!({"jsonrpc":"2.0","id":request.id.clone(),"method":"codedb/semantic/prepare","params":request.params.clone()})).into_bytes();
 let mut ingress=PrepareIngress::new([3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]});
 ingress.accept_frame(&header).unwrap();
 for (sequence, (file, offset, bytes)) in [("model-manifest.json",0,"AQIDBA=="),("tokenizer.json",0,"BQ=="),("model.safetensors",0,"BgcI"),("config.json",0,"CQ==")].into_iter().enumerate() { ingress.accept_frame(&wire_chunk(&request,file,offset,sequence,bytes)).unwrap(); }
 ingress.accept_frame(&wire_commit(&request)).unwrap();ingress
}
#[test]fn preparation_waits_for_correlated_terminal_then_publishes_five_tools() {
 let mut e=preparation_fixture(Some(Ok(prepared_reply())));send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();assert_eq!(e.phase(),Phase::AwaitPreparation);assert!(e.output().unwrap().is_none());assert_eq!(e.port.prepares,1);assert_eq!(send(&mut e,list()),Err(Error::Busy));e.poll().unwrap();let output:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();assert_eq!(output["result"]["tools"].as_array().unwrap().len(),5);assert!(e.held_reply.is_some());e.write_completed().unwrap();assert_eq!(e.phase(),Phase::Ready);assert_eq!(e.port.drops.get(),1);
}
#[test]fn preparation_failure_is_sticky_and_never_emits_ready_tools() {
 let mut e=preparation_fixture(Some(Err(QueryFailure::Query)));send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();assert_eq!(e.poll(),Err(Error::Port));assert_eq!(e.phase(),Phase::Failed);assert!(e.output.is_none());assert_eq!(e.port.stops,1);
}
#[test]fn preparation_deadline_expires_before_late_terminal() {
 let mut e=preparation_fixture(Some(Ok(prepared_reply())));send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();e.clock.ticks.set(999);assert_eq!(e.poll(),Err(Error::Expired));assert_eq!(e.phase(),Phase::Failed);assert_eq!(e.port.stops,1);assert!(e.output.is_none());
}
#[test]fn preparation_without_terminal_keeps_original_lane_pending() {
 let mut e=preparation_fixture(None);send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();e.poll().unwrap();assert_eq!(e.phase(),Phase::AwaitPreparation);assert!(e.output().unwrap().is_none());assert_eq!(e.port.prepares,1);assert_eq!(e.port.stops,0);
}
#[test]fn owned_transfer_composes_one_explicit_preparation_plan_without_path_or_default_limits() {
 let plan=PreparationPlan::from_owned_transfer(owned_transfer(),[3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}).unwrap();
 let (port,clock)=fixture().into_parts();
 let e=Engine::new_with_preparation_plan(context(),Limits{query_bytes:128,max_results:50,response_bytes:8192},port,clock,plan).unwrap();
 assert_eq!(e.phase(),Phase::Created);
}
#[test]fn owned_transfer_rejects_binding_or_explicit_limit_mismatch_before_plan_creation() {
 let mut wrong_order=owned_transfer();wrong_order.files.swap(0,1);
 assert!(matches!(PreparationPlan::from_owned_transfer(wrong_order,[3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}),Err(ChunkError::Binding)));
 let mut too_small=preparation_limits();too_small.model_bytes=2;
 assert!(matches!(PreparationPlan::from_owned_transfer(owned_transfer(),[3;32],too_small,Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}),Err(ChunkError::Capacity)));
}
#[test]fn owned_wire_preparation_is_terminal_after_first_bad_frame() {
 let mut operation=OwnedSemanticPreparation::new(wire_request(),[3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}).unwrap();
 assert_eq!(operation.accept_chunk(b"{}"),Err(ChunkError::Protocol));
 assert_eq!(operation.accept_chunk(b"{}"),Err(ChunkError::Closed));
 assert!(matches!(operation.commit(b"{}"),Err(ChunkError::Closed)));
}
#[test]fn owned_wire_preparation_parses_only_the_frozen_prepare_request() {
 let request=wire_request();
 let bytes=canonical(&json!({"jsonrpc":"2.0","id":request.id,"method":"codedb/semantic/prepare","params":request.params})).into_bytes();
 assert!(OwnedSemanticPreparation::from_request_bytes(&bytes,[3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}).is_ok());
 let mut invalid=bytes;
 let mut value:Value=serde_json::from_slice(&invalid).unwrap();value["method"]=json!("tools/call");invalid=canonical(&value).into_bytes();
 assert!(matches!(OwnedSemanticPreparation::from_request_bytes(&invalid,[3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}),Err(ChunkError::Protocol)));
}
#[test]fn owned_wire_preparation_accepts_one_complete_transfer_and_yields_existing_plan() {
 let request=wire_request();
 let mut operation=OwnedSemanticPreparation::new(request.clone(),[3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}).unwrap();
 for (sequence, (file, offset, bytes)) in [("model-manifest.json",0,"AQIDBA=="),("tokenizer.json",0,"BQ=="),("model.safetensors",0,"BgcI"),("config.json",0,"CQ==")].into_iter().enumerate() {
  operation.accept_chunk(&wire_chunk(&request,file,offset,sequence,bytes)).unwrap();
 }
 let plan=operation.commit(&wire_commit(&request)).unwrap();
 let (port,clock)=fixture().into_parts();
 let engine=Engine::new_with_preparation_plan(context(),Limits{query_bytes:128,max_results:50,response_bytes:8192},port,clock,plan).unwrap();
 assert_eq!(engine.phase(),Phase::Created);
}
#[test]fn prepare_ingress_routes_one_slot_then_exposes_one_plan() {
 let request=wire_request();let header=canonical(&json!({"jsonrpc":"2.0","id":request.id.clone(),"method":"codedb/semantic/prepare","params":request.params.clone()})).into_bytes();
 let mut ingress=PrepareIngress::new([3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]});
 assert_eq!(ingress.state(),PrepareIngressState::AwaitRequest);ingress.accept_frame(&header).unwrap();assert_eq!(ingress.state(),PrepareIngressState::AwaitChunks);
 for (sequence, (file, offset, bytes)) in [("model-manifest.json",0,"AQIDBA=="),("tokenizer.json",0,"BQ=="),("model.safetensors",0,"BgcI"),("config.json",0,"CQ==")].into_iter().enumerate() { ingress.accept_frame(&wire_chunk(&request,file,offset,sequence,bytes)).unwrap(); }
 ingress.accept_frame(&wire_commit(&request)).unwrap();assert_eq!(ingress.state(),PrepareIngressState::Ready);assert!(ingress.take_plan().is_some());assert_eq!(ingress.state(),PrepareIngressState::Taken);assert_eq!(ingress.take_plan().is_none(),true);
}
#[test]fn prepare_ingress_first_error_is_sticky_and_does_not_retry() {
 let mut ingress=PrepareIngress::new([3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]});
 assert_eq!(ingress.accept_frame(b"{}"),Err(ChunkError::Protocol));assert_eq!(ingress.state(),PrepareIngressState::Failed);assert_eq!(ingress.accept_frame(b"{}"),Err(ChunkError::Closed));
}
#[test]fn trusted_plan_install_is_single_and_bootstrap_bounded() {
 let mut e=fixture();
 e.install_preparation_plan(preparation_plan()).unwrap();
 assert_eq!(e.install_preparation_plan(preparation_plan()),Err(Error::Busy));
 send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();
 assert_eq!(e.phase(),Phase::AwaitPreparation);assert_eq!(e.port.prepares,1);
}
#[test]fn trusted_plan_install_rejects_late_or_existing_resource_profiles() {
 let mut e=fixture();ready(&mut e);assert_eq!(e.install_preparation_plan(preparation_plan()),Err(Error::Closed));
 let mut semantic=semantic_fixture();assert_eq!(semantic.install_preparation_plan(preparation_plan()),Err(Error::Binding));
}
#[test]fn ingress_plan_install_consumes_only_ready_and_preserves_pending_states() {
 let mut e=fixture();let mut pending=PrepareIngress::new([3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]});
 assert_eq!(e.install_preparation_from_ingress(&mut pending),Err(Error::Busy));assert_eq!(pending.state(),PrepareIngressState::AwaitRequest);
 let request=wire_request();let header=canonical(&json!({"jsonrpc":"2.0","id":request.id.clone(),"method":"codedb/semantic/prepare","params":request.params.clone()})).into_bytes();pending.accept_frame(&header).unwrap();
 assert_eq!(e.install_preparation_from_ingress(&mut pending),Err(Error::Busy));assert_eq!(pending.state(),PrepareIngressState::AwaitChunks);
 let mut ready=ready_ingress();assert_eq!(e.install_preparation_from_ingress(&mut ready),Ok(()));assert_eq!(ready.state(),PrepareIngressState::Taken);assert_eq!(e.phase(),Phase::Created);
 assert_eq!(e.install_preparation_from_ingress(&mut ready),Err(Error::Busy));
}
#[test]fn ingress_plan_install_checks_engine_owners_before_consuming_ready_plan() {
 let mut ready_engine=fixture();ready(&mut ready_engine);let mut ingress=ready_ingress();assert_eq!(ready_engine.install_preparation_from_ingress(&mut ingress),Err(Error::Closed));assert_eq!(ingress.state(),PrepareIngressState::Ready);
 let mut semantic=semantic_fixture();let mut ingress=ready_ingress();assert_eq!(semantic.install_preparation_from_ingress(&mut ingress),Err(Error::Binding));assert_eq!(ingress.state(),PrepareIngressState::Ready);
 let mut with_plan=fixture();with_plan.install_preparation_plan(preparation_plan()).unwrap();let mut ingress=ready_ingress();assert_eq!(with_plan.install_preparation_from_ingress(&mut ingress),Err(Error::Busy));assert_eq!(ingress.state(),PrepareIngressState::Ready);
}
#[test]fn ingress_plan_install_rejects_failed_or_taken_ingress() {
 let mut failed=PrepareIngress::new([3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]});assert_eq!(failed.accept_frame(b"{}"),Err(ChunkError::Protocol));let mut e=fixture();assert_eq!(e.install_preparation_from_ingress(&mut failed),Err(Error::Closed));
 let mut taken=ready_ingress();assert!(taken.take_plan().is_some());let mut e=fixture();assert_eq!(e.install_preparation_from_ingress(&mut taken),Err(Error::Closed));assert_eq!(taken.state(),PrepareIngressState::Taken);
}

fn wire_preparation_engine()->TestEngine {
 let mut e=fixture();let mut ingress=ready_ingress();e.install_preparation_from_ingress(&mut ingress).unwrap();
 let mut reply=prepared_reply();reply.input_bytes=5;e.port.prepared=Some(Ok(reply));e
}
fn wire_semantic_ready()->TestEngine {
 let mut e=wire_preparation_engine();send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();e.poll().unwrap();e.write_completed().unwrap();e.write_completed().unwrap();e
}
#[test]fn original_resource_invalidation_withdraws_once_and_preserves_original_wire_identity() {
 let mut e=wire_semantic_ready();e.port.semantic_invalidated=true;e.poll().unwrap();
 assert!(e.semantic_resources.is_none());assert!(e.semantic_invalidated);
 let bytes=e.output().unwrap().unwrap().to_vec();let event:Value=serde_json::from_slice(&bytes).unwrap();
 assert_eq!(event["method"],"codedb/semantic/resources-invalidated");assert_eq!(event["params"]["resource_generation"],"model.1");assert_eq!(event["params"]["index_revision"],1);
 assert_eq!(event["params"]["reason"],"RESOURCE_IDENTITY_CHANGED");assert_eq!(event["params"]["evidence_ref"],format!("semantic-invalidated:{}:1","1".repeat(32)));
 assert!(crate::controlled_semantic_prepare_wire::parse_invalidation(&bytes[..bytes.len()-1],&wire_request().params).is_ok());
 e.poll().unwrap();assert_eq!(e.output().unwrap().unwrap(),bytes.as_slice());e.write_completed().unwrap();e.poll().unwrap();assert!(e.output().unwrap().is_none());
 assert_eq!(send(&mut e,semantic_query("codedb_search",2)),Err(Error::Schema));assert_eq!(e.port.finds,0);
}
#[test]fn invalidation_defers_behind_original_nonsemantic_response_and_does_not_release_lease() {
 let mut e=wire_semantic_ready();send(&mut e,query()).unwrap();e.poll().unwrap();let original=e.output().unwrap().unwrap().to_vec();let drops=e.port.drops.get();
 e.port.semantic_invalidated=true;e.poll().unwrap();assert_eq!(e.output().unwrap().unwrap(),original.as_slice());assert_eq!(e.port.drops.get(),drops);
 e.write_completed().unwrap();assert_eq!(e.port.drops.get(),drops+1);e.poll().unwrap();let event:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();assert_eq!(event["method"],"codedb/semantic/resources-invalidated");
}
#[test]fn invalidation_during_semantic_response_faults_without_rewriting_or_releasing_original_output() {
 let mut e=wire_semantic_ready();send(&mut e,semantic_query("codedb_search",2)).unwrap();e.poll().unwrap();let original=e.output.as_ref().unwrap().bytes.clone();let drops=e.port.drops.get();
 e.port.semantic_invalidated=true;assert_eq!(e.poll(),Err(Error::Binding));assert_eq!(e.phase(),Phase::Failed);assert!(e.semantic_resources.is_none());assert_eq!(e.output.as_ref().unwrap().bytes,original);assert_eq!(e.port.drops.get(),drops);assert!(e.held_reply.is_some());
}
#[test]fn direct_fake_semantic_profile_withdraws_without_manufacturing_preparation_metadata() {
 let mut e=semantic_fixture();ready(&mut e);e.port.semantic_invalidated=true;e.poll().unwrap();assert!(e.semantic_resources.is_none());assert!(e.output().unwrap().is_none());assert!(e.semantic_invalidation.is_none());
}
#[test]fn wire_bootstrap_receipt_precedes_tools_and_keeps_original_response_lease() {
 let mut e=wire_preparation_engine();send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();e.poll().unwrap();
 let bytes=e.output().unwrap().unwrap().to_vec();let value:Value=serde_json::from_slice(&bytes).unwrap();assert_eq!(value["id"],wire_request().id);
 assert_eq!(value["result"]["outcome"],"Completed");assert_eq!(value["result"]["vector_count"],0);assert_eq!(value["result"]["vector_bytes"],0);
 assert!(crate::controlled_semantic_prepare_wire::parse_response(&bytes[..bytes.len()-1],&wire_request()).is_ok());
 assert_eq!(e.port.drops.get(),0);assert!(e.preparation_cutoff.is_some());assert_eq!(e.phase(),Phase::AwaitPreparation);
 e.write_completed().unwrap();let tools:Value=serde_json::from_slice(e.output().unwrap().unwrap()).unwrap();assert_eq!(tools["id"],"bootstrap.tools-list");assert_eq!(tools["result"]["tools"].as_array().unwrap().len(),5);assert_eq!(e.port.drops.get(),0);
 e.write_completed().unwrap();assert_eq!(e.phase(),Phase::Ready);assert_eq!(e.port.drops.get(),1);assert!(e.preparation_cutoff.is_none());
}
#[test]fn wire_preparation_deadline_protects_both_actual_write_completions() {
 for complete_receipt in [false,true] {
  let mut e=wire_preparation_engine();send(&mut e,init()).unwrap();e.write_completed().unwrap();send(&mut e,notification()).unwrap();send(&mut e,list()).unwrap();e.poll().unwrap();
  if complete_receipt {e.write_completed().unwrap();}e.clock.ticks.set(999);
  assert_eq!(e.write_completed(),Err(Error::Expired));assert_eq!(e.phase(),Phase::Failed);assert_eq!(e.port.drops.get(),0);assert!(e.held_reply.is_some());
 }
}
#[test]fn wire_preparation_rejects_untrusted_allocation_and_manifest_deadline_before_buffers() {
 for choice in 0..4 {let mut request=wire_request();match choice {
  0=>request.params["transfer"]["manifest_bytes"]=json!(1000000),
  1=>request.params["files"][1]["bytes"]=json!(1000000),
  2=>request.params["model_manifest_sha256"]=json!("f".repeat(64)),
  _=>request.params["deadline_proof"]["deadline_ticks"]=json!("2000")};
  assert!(OwnedSemanticPreparation::new(request,[3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}).is_err());
 }
}
#[test]fn wire_preparation_rejects_combined_capacities_even_when_each_file_is_within_its_cap() {
 let mut request=wire_request();let mut limits=preparation_limits();limits.total_input_bytes=128;
 request.params["model_input_bytes"]=json!(100);request.params["transfer"]["max_transfer_bytes"]=json!(128);
 for file in request.params["files"].as_array_mut().unwrap() {file["bytes"]=json!(64);}
 assert!(matches!(OwnedSemanticPreparation::new(request,[3;32],limits,Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}),Err(ChunkError::Capacity)));
}
#[test]fn trusted_preparation_deadline_guards_initialize_submission_and_actual_completion() {
 for completed in [false,true] {
  let mut e=fixture();e.arm_preparation_cutoff(Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]}).unwrap();
  send(&mut e,init()).unwrap();assert!(e.output().unwrap().is_some());e.clock.ticks.set(999);
  let result=if completed {e.write_completed()}else{e.output().map(|_|())};
  assert_eq!(result,Err(Error::Expired));assert_eq!(e.phase(),Phase::Failed);
 }
}
