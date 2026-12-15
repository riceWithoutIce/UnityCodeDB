use super::*;
use crate::controlled_stdio::{
    canonical, classify_preparation_frame, Context, Deadline, Limits, PortFacts, PrepareFrameKind,
    PrepareIngress, PrepareIngressState, Reading, Reply, ReplyView,
};
use crate::controlled_semantic_prepare::PrepareLimits;
use crate::controlled_semantic_prepare_chunks::ChunkError;
use crate::controlled_semantic_prepare_wire::PrepareRequest;
use crate::controlled_watch::Cutoff;
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::rc::Rc;

#[derive(Clone)]
struct TestClock(Rc<Cell<u64>>);
impl Clock for TestClock {
    fn read(&mut self) -> Result<Reading, Error> {
        Ok(Reading {
            ticks: self.0.get(),
            frequency: 1000,
        })
    }
}
#[derive(Default)]
struct State {
    semantic_invalidated: bool,
    finds: usize,
    retires: usize,
    stops: usize,
    drops: usize,
    settled: bool,
    response_ready: bool,
}
struct TestReply {
    state: Rc<RefCell<State>>,
}
impl Reply for TestReply {
    fn view(&self) -> ReplyView<'_> {
        ReplyView::Find("中文.cs")
    }
}
impl Drop for TestReply {
    fn drop(&mut self) {
        self.state.borrow_mut().drops += 1;
    }
}
struct TestPort {
    state: Rc<RefCell<State>>,
    reply: Option<TestReply>,
}
impl Port for TestPort {
    fn indexed_query(&mut self,_:crate::controlled_query::IndexedQuery,_:crate::controlled_watch::Cutoff)->Result<(),Error> {
        self.find("semantic",1)
    }
    type Reply = TestReply;
    fn start(&mut self) -> Result<(), Error> {
        Ok(())
    }
    fn poll(&mut self) -> PortFacts {
        let settled = self.state.borrow().settled;
        PortFacts {
            initialized: true,
            settled,
            admission_closed: settled,
            business_settled: settled,
            background_settled: settled,
            writers_settled: settled,
            failed: false,
            semantic_invalidated: self.state.borrow().semantic_invalidated,
        }
    }
    fn find(&mut self, _: &str, _: u8) -> Result<(), Error> {
        self.state.borrow_mut().finds += 1;
        self.reply = Some(TestReply {
            state: self.state.clone(),
        });
        Ok(())
    }
    fn prepare_semantic(&mut self, _: crate::controlled_semantic_prepare::PrepareInput, _: crate::controlled_watch::Cutoff) -> Result<(), Error> {
        Ok(())
    }
    fn take_response(&mut self) -> Option<TestReply> {
        if self.state.borrow().response_ready {
            self.reply.take()
        } else {
            None
        }
    }
    fn retire(&mut self, _: &Deadline) -> Result<(), Error> {
        self.state.borrow_mut().retires += 1;
        Ok(())
    }
    fn stop(&mut self) {
        self.state.borrow_mut().stops += 1;
    }
}
struct TestWriter {
    bytes: Vec<u8>,
    maximum: usize,
    flush_pending: usize,
    fail_write: bool,
    fail_flush: bool,
    invalid_count: Option<usize>,
    asynchronous: bool,
    inflight: Option<Vec<u8>>,
    submissions: usize,
    flushes: usize,
}
impl Default for TestWriter {
    fn default() -> Self {
        Self {
            bytes: Vec::new(),
            maximum: WRITE_MAX,
            flush_pending: 0,
            fail_write: false,
            fail_flush: false,
            invalid_count: None,
            asynchronous: false,
            inflight: None,
            submissions: 0,
            flushes: 0,
        }
    }
}
impl Writer for TestWriter {
    fn write(&mut self, bytes: &[u8]) -> Result<usize, IoError> {
        if self.fail_write {
            return Err(IoError::Failed);
        }
        if let Some(count) = self.invalid_count {
            return Ok(count);
        }
        if self.asynchronous {
            if let Some(inflight) = self.inflight.take() {
                assert_eq!(bytes, inflight.as_slice());
                self.bytes.extend_from_slice(&inflight);
                return Ok(inflight.len());
            }
            self.submissions += 1;
            self.inflight = Some(bytes.to_vec());
            return Err(IoError::Pending);
        }
        self.submissions += 1;
        let n = bytes.len().min(self.maximum);
        self.bytes.extend_from_slice(&bytes[..n]);
        Ok(n)
    }
    fn flush(&mut self) -> Result<(), IoError> {
        self.flushes += 1;
        if self.fail_flush {
            return Err(IoError::Failed);
        }
        if self.flush_pending > 0 {
            self.flush_pending -= 1;
            return Err(IoError::Pending);
        }
        Ok(())
    }
}
enum Input {
    Bytes(Vec<u8>),
    Pending,
    Eof,
    Failure,
    Invalid(usize),
}
struct TestReader(VecDeque<Input>);
impl Reader for TestReader {
    fn read(&mut self, scratch: &mut [u8]) -> Result<ReadProgress, IoError> {
        match self.0.pop_front().unwrap() {
            Input::Bytes(bytes) => {
                scratch[..bytes.len()].copy_from_slice(&bytes);
                Ok(ReadProgress::Bytes(bytes.len()))
            }
            Input::Pending => Ok(ReadProgress::Pending),
            Input::Eof => Ok(ReadProgress::Eof),
            Input::Failure => Err(IoError::Failed),
            Input::Invalid(n) => Ok(ReadProgress::Bytes(n)),
        }
    }
}
type TestDriver = Driver<TestPort, TestClock, TestWriter>;
fn context() -> Context {
    Context {
        project_identity: format!("sha256:{}", "a".repeat(64)),
        binding: json!({"control_contract_id":"test","control_contract_version":1,"control_contract_sha256":"b".repeat(64),"runtime_contract_sha256":"c".repeat(64),"instance_id":"d".repeat(32),"generation_id":"poc.1","activation_epoch":"e".repeat(32),"lifecycle_id":"isolated","owner_epoch":"f".repeat(32)}),
        provider_identity: json!({"provider_id":"rice/codedb-controlled","version":"0.5.0-controlled-v1","commit":"1".repeat(40),"executable_sha256":"2".repeat(64)}),
        host_source_id: "3".repeat(32),
        project_root: "G:/fixture/input/project".into(),
        domain_id: "4".repeat(32),
        frequency: 1000,
    }
}
fn fixture() -> (TestDriver, Rc<RefCell<State>>, Rc<Cell<u64>>) {
    let state = Rc::new(RefCell::new(State {
        response_ready: true,
        ..State::default()
    }));
    let ticks = Rc::new(Cell::new(100));
    let engine = Engine::new(
        context(),
        Limits {
            query_bytes: 128,
            max_results: 50,
            response_bytes: 8192,
        },
        TestPort {
            state: state.clone(),
            reply: None,
        },
        TestClock(ticks.clone()),
    )
    .unwrap();
    (Driver::new(engine, TestWriter::default()), state, ticks)
}
fn frame(value: Value) -> Vec<u8> {
    let mut bytes = canonical(&value).into_bytes();
    bytes.push(b'\n');
    bytes
}
fn init() -> Value {
    json!({"jsonrpc":"2.0","id":"bootstrap.initialize","method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"codedb-session-stdio-profile","version":"1.0.0"}}})
}
fn notification() -> Value {
    json!({"jsonrpc":"2.0","method":"notifications/initialized","params":{}})
}
fn list() -> Value {
    json!({"jsonrpc":"2.0","id":"bootstrap.tools-list","method":"tools/list","params":{}})
}
fn query() -> Value {
    json!({"jsonrpc":"2.0","id":"5".repeat(32),"method":"tools/call","params":{"name":"codedb_find","arguments":{"query":"中文.cs","project":context().project_root,"max_results":50}}})
}
fn retire() -> Value {
    let c = context();
    json!({"jsonrpc":"2.0","id":format!("lifecycle.retire.{}","6".repeat(32)),"method":"codedb/lifecycle/retire","params":{"lifecycle_contract":"codedb-service-lifecycle-v1","project_identity":c.project_identity,"binding":c.binding,"provider_identity":c.provider_identity,"host_source_id":c.host_source_id,"retirement_id":"6".repeat(32),"challenge_nonce":"7".repeat(64),"deadline_proof":{"clock_contract":"qpc-ticks-v1","domain_id":c.domain_id,"frequency":"1000","deadline_ticks":"1000"}}})
}
fn preparation_limits() -> PrepareLimits {
    PrepareLimits {
        manifest_bytes: 64,
        tokenizer_bytes: 64,
        model_bytes: 64,
        config_bytes: 64,
        total_input_bytes: 512,
        header_bytes: 64,
        rows: 1,
        dims: 1,
        model_f32_bytes: 64,
        json_depth: 8,
        json_nodes: 32,
        json_string_bytes: 64,
        vocab_entries: 8,
        max_units: 8,
        max_text_bytes: 64,
        total_text_bytes: 128,
        vector_bytes: 128,
        working_bytes: 1024,
    }
}
fn preparation_request() -> PrepareRequest {
    let files = json!([
        {"name":"tokenizer.json","bytes":1,"sha256":"a".repeat(64)},
        {"name":"model.safetensors","bytes":3,"sha256":"b".repeat(64)},
        {"name":"config.json","bytes":1,"sha256":"c".repeat(64)}
    ]);
    PrepareRequest {
        id: "semantic.prepare.".to_owned() + &"1".repeat(32),
        params: json!({
            "semantic_prepare_contract":"codedb-semantic-prepare-v1","project_identity":context().project_identity,"binding":context().binding,"provider_identity":context().provider_identity,"host_source_id":context().host_source_id,"profile":"controlled-semantic-query-v1","preparation_id":"1".repeat(32),"challenge_nonce":"2".repeat(64),"deadline_proof":{"clock_contract":"qpc-ticks-v1","domain_id":"4".repeat(32),"frequency":"1000","deadline_ticks":"1000"},"input_root":"G:/model","model_manifest_sha256":"03".repeat(32),"model_input_bytes":5,"files":files,"limits":{"maxModelBytes":100,"maxVectorBytes":100,"maxVectorCount":10,"maxDimensions":10},"transfer":{"chunk_bytes":4,"max_chunks":16,"max_transfer_bytes":100,"manifest_bytes":4,"manifest_sha256":"03".repeat(32)}
        }),
    }
}
fn preparation_chunk(request: &PrepareRequest, file: &str, offset: usize, sequence: usize, bytes: &str) -> Vec<u8> {
    let p = &request.params;
    canonical(&json!({"jsonrpc":"2.0","id":format!("semantic.prepare.{}.chunk.{}",p["preparation_id"].as_str().unwrap(),sequence),"method":"codedb/semantic/prepare-chunk","params":{"semantic_prepare_contract":"codedb-semantic-prepare-v1","project_identity":p["project_identity"],"binding":p["binding"],"provider_identity":p["provider_identity"],"host_source_id":p["host_source_id"],"profile":p["profile"],"preparation_id":p["preparation_id"],"challenge_nonce":p["challenge_nonce"],"deadline_proof":p["deadline_proof"],"file":file,"offset":offset,"sequence":sequence+1,"bytes":bytes,"sha256":"e".repeat(64)}})).into_bytes()
}
fn preparation_commit(request: &PrepareRequest) -> Vec<u8> {
    let p = &request.params;
    canonical(&json!({"jsonrpc":"2.0","id":format!("semantic.prepare.{}.commit",p["preparation_id"].as_str().unwrap()),"method":"codedb/semantic/prepare-commit","params":{"semantic_prepare_contract":"codedb-semantic-prepare-v1","project_identity":p["project_identity"],"binding":p["binding"],"provider_identity":p["provider_identity"],"host_source_id":p["host_source_id"],"profile":p["profile"],"preparation_id":p["preparation_id"],"challenge_nonce":p["challenge_nonce"],"deadline_proof":p["deadline_proof"],"manifest_bytes":4,"files":p["files"],"total_bytes":5,"total_transfer_bytes":9,"chunk_count":4}})).into_bytes()
}
fn ready_ingress() -> PrepareIngress {
    let request = preparation_request();
    let header = canonical(&json!({"jsonrpc":"2.0","id":request.id.clone(),"method":"codedb/semantic/prepare","params":request.params.clone()})).into_bytes();
    let mut ingress = PrepareIngress::new([3; 32], preparation_limits(), Cutoff {ticks:1000, frequency:1000, domain:[0x44; 16]});
    ingress.accept_frame(&header).unwrap();
    for (sequence, (file, offset, bytes)) in [("model-manifest.json",0,"AQIDBA=="),("tokenizer.json",0,"BQ=="),("model.safetensors",0,"BgcI"),("config.json",0,"CQ==")].into_iter().enumerate() {
        ingress.accept_frame(&preparation_chunk(&request, file, offset, sequence, bytes)).unwrap();
    }
    ingress.accept_frame(&preparation_commit(&request)).unwrap();
    ingress
}
fn finish(driver: &mut TestDriver) {
    for _ in 0..WRITE_MAX + 4 {
        if driver.write_step().unwrap() == OutputProgress::Completed {
            return;
        }
    }
    panic!("bounded fake writer did not complete");
}
fn ready(driver: &mut TestDriver) {
    driver.feed(&frame(init())).unwrap();
    finish(driver);
    let mut chunk = frame(notification());
    chunk.extend(frame(list()));
    driver.feed(&chunk).unwrap();
    finish(driver);
    assert_eq!(driver.phase(), Phase::Ready);
    driver.writer.bytes.clear();
    driver.writer.submissions = 0;
    driver.writer.flushes = 0;
}
#[test]
fn invalidation_during_partial_or_inflight_semantic_output_preserves_original_writer_and_lease() {
    for inflight in [false,true] {
        let state=Rc::new(RefCell::new(State {response_ready:true,..State::default()}));
        let resources=crate::indexer::semantic_test_index().ready_semantic_resources().unwrap();
        let engine=Engine::new_with_semantic_resources(context(),Limits {query_bytes:128,max_results:50,response_bytes:8192},
            TestPort {state:state.clone(),reply:None},TestClock(Rc::new(Cell::new(100))),resources).unwrap();
        let mut driver=Driver::new(engine,TestWriter::default());ready(&mut driver);
        driver.writer.maximum=1;driver.writer.asynchronous=inflight;
        let request=json!({"jsonrpc":"2.0","id":"5".repeat(32),"method":"tools/call","params":{"name":"codedb_search","arguments":{"project":context().project_root,"query":"needle","path_glob":null,"limit":2,"language":null,"regex":false},"deadline_proof":{"clock_contract":"qpc-ticks-v1","domain_id":context().domain_id,"frequency":"1000","deadline_ticks":"1000"}}});
        driver.feed(&frame(request)).unwrap();driver.poll().unwrap();
        assert_eq!(driver.write_step().unwrap(),if inflight {OutputProgress::Pending}else{OutputProgress::Progress});
        let submitted=driver.writer.submissions;let prefix=driver.writer.bytes.clone();
        state.borrow_mut().semantic_invalidated=true;
        assert_eq!(driver.poll(),Err(Error::Binding));assert_eq!(state.borrow().drops,0);
        assert_eq!(driver.write_step(),Err(Error::Closed));assert_eq!(driver.writer.submissions,submitted);assert_eq!(driver.writer.bytes,prefix);
        assert_eq!(driver.writer.inflight.is_some(),inflight);assert_eq!(state.borrow().stops,1);
    }
}
fn await_tools(driver: &mut TestDriver) {
    driver.feed(&frame(init())).unwrap();
    finish(driver);
    driver.feed(&frame(notification())).unwrap();
    assert_eq!(driver.phase(), Phase::AwaitTools);
}
fn preparation_header(request: &PrepareRequest) -> Vec<u8> {
    let mut bytes = canonical(&json!({"jsonrpc":"2.0","id":request.id.clone(),"method":"codedb/semantic/prepare","params":request.params.clone()})).into_bytes();
    bytes.push(b'\n');
    bytes
}
fn preparation_body_with_lf(bytes: Vec<u8>) -> Vec<u8> {
    let mut framed=bytes;framed.push(b'\n');framed
}

#[test]
fn classifier_is_exact_and_side_effect_free() {
    assert_eq!(classify_preparation_frame(b"{"), PrepareFrameKind::Normal);
    assert_eq!(classify_preparation_frame(&frame(init())), PrepareFrameKind::Normal);
    let request=preparation_request();
    assert_eq!(classify_preparation_frame(&preparation_header(&request)), PrepareFrameKind::Semantic);
    assert_eq!(classify_preparation_frame(br#"{"method":"codedb/semantic/prepare","extra":1}"#), PrepareFrameKind::Semantic);
}

#[test]
fn attached_ingress_routes_one_transfer_then_returns_to_engine_tools_list() {
    let (mut driver, _, _) = fixture();
    await_tools(&mut driver);
    driver.attach_preparation_ingress(PrepareIngress::new([3; 32], preparation_limits(), Cutoff {ticks:1000, frequency:1000, domain:[0x44; 16]})).unwrap();
    let request=preparation_request();
    driver.feed(&preparation_header(&request)).unwrap();
    for (sequence, (file, offset, bytes)) in [("model-manifest.json",0,"AQIDBA=="),("tokenizer.json",0,"BQ=="),("model.safetensors",0,"BgcI"),("config.json",0,"CQ==")].into_iter().enumerate() {
        driver.feed(&preparation_body_with_lf(preparation_chunk(&request,file,offset,sequence,bytes))).unwrap();
    }
    driver.feed(&preparation_body_with_lf(preparation_commit(&request))).unwrap();
    assert_eq!(driver.phase(), Phase::AwaitTools);
    assert!(driver.preparation_ingress.is_none());
    driver.feed(&frame(list())).unwrap();
    assert_eq!(driver.phase(), Phase::AwaitPreparation);
}

#[test]
fn trusted_ingress_is_armed_before_initialize_and_routes_coalesced_notification_header_chunk() {
    let (mut driver, _, _) = fixture();
    driver.configure_preparation_ingress(PrepareIngress::new([3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]})).unwrap();
    driver.feed(&frame(init())).unwrap();
    while driver.output_pending() {driver.write_step().unwrap();}
    assert_eq!(driver.phase(),Phase::AwaitNotification);
    let request=preparation_request();let mut coalesced=frame(notification());coalesced.extend(preparation_header(&request));
    coalesced.extend(preparation_body_with_lf(preparation_chunk(&request,"model-manifest.json",0,0,"AQIDBA==")));
    driver.feed(&coalesced).unwrap();assert_eq!(driver.phase(),Phase::AwaitTools);
    assert_eq!(driver.preparation_ingress.as_ref().unwrap().state(),PrepareIngressState::AwaitChunks);
}
#[test]
fn trusted_ingress_original_cutoff_applies_during_initialization() {
    let (mut driver, _, ticks) = fixture();
    driver.configure_preparation_ingress(PrepareIngress::new([3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]})).unwrap();
    driver.feed(&frame(init())).unwrap();ticks.set(999);assert_eq!(driver.poll(),Err(Error::Expired));assert_eq!(driver.phase(),Phase::Failed);
}
#[test]
fn expired_ingress_feed_is_rejected_before_accepting_header_without_an_outer_poll() {
    let (mut driver, _, ticks) = fixture();await_tools(&mut driver);
    driver.attach_preparation_ingress(PrepareIngress::new([3;32],preparation_limits(),Cutoff{ticks:1000,frequency:1000,domain:[0x44;16]})).unwrap();
    ticks.set(999);assert_eq!(driver.feed(&preparation_header(&preparation_request())),Err(Error::Expired));
    assert_eq!(driver.phase(),Phase::Failed);assert_eq!(driver.preparation_ingress.as_ref().unwrap().state(),PrepareIngressState::AwaitRequest);
}

#[test]
fn attached_ingress_rejects_normal_interleave_and_semantic_failure_without_fallback() {
    let (mut driver, _, _) = fixture();
    await_tools(&mut driver);
    driver.attach_preparation_ingress(PrepareIngress::new([3; 32], preparation_limits(), Cutoff {ticks:1000, frequency:1000, domain:[0x44; 16]})).unwrap();
    assert_eq!(driver.feed(&frame(list())), Err(Error::Busy));
    assert_eq!(driver.phase(), Phase::Failed);

    let (mut driver, _, _) = fixture();
    await_tools(&mut driver);
    driver.attach_preparation_ingress(PrepareIngress::new([3; 32], preparation_limits(), Cutoff {ticks:1000, frequency:1000, domain:[0x44; 16]})).unwrap();
    let bad=canonical(&json!({"jsonrpc":"2.0","id":format!("semantic.prepare.{}","1".repeat(32)),"method":"codedb/semantic/prepare","params":{}})).into_bytes();
    assert_eq!(driver.feed(&preparation_body_with_lf(bad)), Err(Error::Schema));
    assert_eq!(driver.phase(), Phase::Failed);
    assert_eq!(driver.preparation_ingress.as_ref().unwrap().state(), PrepareIngressState::Failed);
}

#[test]
fn ingress_attach_is_phase_bounded_and_does_not_accept_completed_or_duplicate_owner() {
    let (mut driver, _, _) = fixture();
    let pending=PrepareIngress::new([3; 32], preparation_limits(), Cutoff {ticks:1000, frequency:1000, domain:[0x44; 16]});
    assert_eq!(driver.attach_preparation_ingress(pending), Err(Error::Busy));
    await_tools(&mut driver);
    driver.attach_preparation_ingress(PrepareIngress::new([3; 32], preparation_limits(), Cutoff {ticks:1000, frequency:1000, domain:[0x44; 16]})).unwrap();
    assert_eq!(driver.attach_preparation_ingress(PrepareIngress::new([3; 32], preparation_limits(), Cutoff {ticks:1000, frequency:1000, domain:[0x44; 16]})), Err(Error::Busy));
    let mut completed=ready_ingress();
    let (mut other, _, _) = fixture(); await_tools(&mut other);
    assert_eq!(other.attach_preparation_ingress(completed), Err(Error::Closed));
}

#[test]
fn fragmented_reader_and_multiframe_chunk_use_one_framer() {
    let (mut d, _, _) = fixture();
    let bytes = frame(init());
    let mut reader = TestReader(VecDeque::from([
        Input::Pending,
        Input::Bytes(bytes[..7].to_vec()),
        Input::Bytes(bytes[7..].to_vec()),
    ]));
    let mut scratch = [0; WRITE_MAX];
    assert_eq!(
        d.read_step(&mut reader, &mut scratch),
        Ok(ReadProgress::Pending)
    );
    d.read_step(&mut reader, &mut scratch).unwrap();
    assert_eq!(d.phase(), Phase::Created);
    d.read_step(&mut reader, &mut scratch).unwrap();
    finish(&mut d);
    let mut combined = frame(notification());
    combined.extend(frame(list()));
    d.feed(&combined).unwrap();
    finish(&mut d);
    assert_eq!(d.phase(), Phase::Ready);
}
#[test]
fn readable_peer_bootstrap_input_waits_for_actual_write_and_flush_acknowledgement() {
    let (mut d, _, _) = fixture();
    d.feed(&frame(init())).unwrap();
    let mut reader = TestReader(VecDeque::from([Input::Bytes(frame(notification()))]));
    let mut scratch = [0; WRITE_MAX];
    d.writer.asynchronous = true;
    d.writer.flush_pending = 1;
    assert!(d.output_pending());
    assert_eq!(d.write_step(), Ok(OutputProgress::Pending));
    assert_eq!(
        d.read_step(&mut reader, &mut scratch),
        Ok(ReadProgress::Pending)
    );
    assert_eq!(reader.0.len(), 1);
    assert_eq!(d.write_step(), Ok(OutputProgress::Progress));
    assert_eq!(
        d.read_step(&mut reader, &mut scratch),
        Ok(ReadProgress::Pending)
    );
    assert_eq!(reader.0.len(), 1);
    assert_eq!(d.write_step(), Ok(OutputProgress::Pending));
    assert_eq!(
        d.read_step(&mut reader, &mut scratch),
        Ok(ReadProgress::Pending)
    );
    assert_eq!(reader.0.len(), 1);
    assert_eq!(d.write_step(), Ok(OutputProgress::Completed));
    assert!(!d.output_pending());
    assert!(matches!(
        d.read_step(&mut reader, &mut scratch),
        Ok(ReadProgress::Bytes(_))
    ));
    assert!(reader.0.is_empty());
    assert_eq!(d.phase(), Phase::AwaitTools);
    d.feed(&frame(list())).unwrap();
    reader.0.push_back(Input::Bytes(frame(query())));
    assert_eq!(
        d.read_step(&mut reader, &mut scratch),
        Ok(ReadProgress::Pending)
    );
    assert_eq!(reader.0.len(), 1);
    finish(&mut d);
    assert!(matches!(
        d.read_step(&mut reader, &mut scratch),
        Ok(ReadProgress::Bytes(_))
    ));
    assert_eq!(d.phase(), Phase::Ready);
    assert!(reader.0.is_empty());
}
#[test]
fn readable_peer_eof_waits_for_retirement_receipt_flush_acknowledgement() {
    let (mut d, state, _) = fixture();
    ready(&mut d);
    d.feed(&frame(retire())).unwrap();
    state.borrow_mut().settled = true;
    d.poll().unwrap();
    d.writer.asynchronous = true;
    let mut reader = TestReader(VecDeque::from([Input::Eof]));
    let mut scratch = [0; 8];
    assert_eq!(d.write_step(), Ok(OutputProgress::Pending));
    assert_eq!(
        d.read_step(&mut reader, &mut scratch),
        Ok(ReadProgress::Pending)
    );
    assert_eq!(reader.0.len(), 1);
    assert_eq!(d.write_step(), Ok(OutputProgress::Progress));
    assert_eq!(
        d.read_step(&mut reader, &mut scratch),
        Ok(ReadProgress::Pending)
    );
    assert_eq!(reader.0.len(), 1);
    assert_eq!(d.write_step(), Ok(OutputProgress::Completed));
    assert_eq!(d.phase(), Phase::Quiesced);
    assert!(!d.output_pending());
    assert_eq!(
        d.read_step(&mut reader, &mut scratch),
        Ok(ReadProgress::Eof)
    );
    assert!(reader.0.is_empty());
    assert_eq!(d.phase(), Phase::Closed);
}
#[test]
fn utf8_input_can_split_at_every_byte() {
    let (mut d, state, _) = fixture();
    ready(&mut d);
    for byte in frame(query()) {
        d.feed(&[byte]).unwrap();
    }
    assert_eq!(state.borrow().finds, 1);
    d.poll().unwrap();
    finish(&mut d);
    let response: Value = serde_json::from_slice(&d.writer.bytes).unwrap();
    assert_eq!(response["result"]["content"][0]["text"], json!("中文.cs"));
}
#[test]
fn partial_write_and_pending_flush_hold_original_response_lease() {
    let (mut d, state, _) = fixture();
    ready(&mut d);
    d.feed(&frame(query())).unwrap();
    d.poll().unwrap();
    d.writer.maximum = 7;
    d.writer.flush_pending = 2;
    while d.written < d.engine.output().unwrap().unwrap().len() {
        assert_eq!(d.write_step(), Ok(OutputProgress::Progress));
        assert_eq!(state.borrow().drops, 0);
    }
    let submissions = d.writer.submissions;
    assert_eq!(d.write_step(), Ok(OutputProgress::Pending));
    assert_eq!(state.borrow().drops, 0);
    assert_eq!(d.write_step(), Ok(OutputProgress::Pending));
    assert_eq!(state.borrow().drops, 0);
    assert_eq!(d.write_step(), Ok(OutputProgress::Completed));
    assert_eq!(state.borrow().drops, 1);
    assert_eq!(d.writer.submissions, submissions);
    assert_eq!(d.write_step(), Ok(OutputProgress::Idle));
    assert_eq!(d.writer.bytes.iter().filter(|b| **b == b'\n').count(), 1);
}
#[test]
fn asynchronous_pending_polls_the_same_submission_without_duplicate_bytes() {
    let (mut d, state, _) = fixture();
    ready(&mut d);
    d.feed(&frame(query())).unwrap();
    d.poll().unwrap();
    d.writer.asynchronous = true;
    assert_eq!(d.write_step(), Ok(OutputProgress::Pending));
    assert_eq!(d.written, 0);
    assert_eq!(d.write_step(), Ok(OutputProgress::Progress));
    assert_eq!(state.borrow().drops, 0);
    assert_eq!(d.write_step(), Ok(OutputProgress::Completed));
    assert_eq!(d.writer.submissions, 1);
    assert_eq!(state.borrow().drops, 1);
    assert_eq!(d.writer.bytes.iter().filter(|b| **b == b'\n').count(), 1);
}
#[test]
fn retirement_during_business_waits_for_actual_response_write_and_facts() {
    let (mut d, state, _) = fixture();
    ready(&mut d);
    state.borrow_mut().response_ready = false;
    let mut chunk = frame(query());
    chunk.extend(frame(retire()));
    d.feed(&chunk).unwrap();
    assert_eq!(state.borrow().finds, 1);
    assert_eq!(state.borrow().retires, 1);
    d.poll().unwrap();
    assert_eq!(d.write_step(), Ok(OutputProgress::Idle));
    state.borrow_mut().response_ready = true;
    state.borrow_mut().settled = true;
    d.poll().unwrap();
    d.writer.flush_pending = 1;
    assert_eq!(d.write_step(), Ok(OutputProgress::Progress));
    assert_eq!(d.write_step(), Ok(OutputProgress::Pending));
    d.poll().unwrap();
    assert_eq!(state.borrow().drops, 0);
    finish(&mut d);
    assert_eq!(state.borrow().drops, 1);
    d.poll().unwrap();
    finish(&mut d);
    assert_eq!(d.phase(), Phase::Quiesced);
    let frames: Vec<Value> = d
        .writer
        .bytes
        .split(|b| *b == b'\n')
        .filter(|b| !b.is_empty())
        .map(|b| serde_json::from_slice(b).unwrap())
        .collect();
    assert_eq!(frames.len(), 2);
    assert_eq!(frames[0]["id"], json!("5".repeat(32)));
    assert_eq!(frames[1]["result"]["terminal"], json!("Quiesced"));
}
#[test]
fn retirement_is_accepted_during_pending_output_and_not_duplicated() {
    let (mut d, state, _) = fixture();
    ready(&mut d);
    d.feed(&frame(query())).unwrap();
    d.poll().unwrap();
    d.writer.asynchronous = true;
    assert_eq!(d.write_step(), Ok(OutputProgress::Pending));
    let mut requests = frame(retire());
    requests.extend(frame(retire()));
    d.feed(&requests).unwrap();
    assert_eq!(state.borrow().retires, 1);
    assert_eq!(state.borrow().drops, 0);
    finish(&mut d);
}
#[test]
fn consumed_busy_frame_is_terminal_and_cannot_hide_following_retirement() {
    let (mut d, state, _) = fixture();
    ready(&mut d);
    let mut chunk = frame(query());
    chunk.extend(frame(query()));
    chunk.extend(frame(retire()));
    assert_eq!(d.feed(&chunk), Err(Error::Busy));
    assert_eq!(d.failure(), Some(Error::Busy));
    assert_eq!(d.phase(), Phase::Failed);
    assert_eq!(state.borrow().finds, 1);
    assert_eq!(state.borrow().retires, 0);
    assert_eq!(d.feed(&frame(retire())), Err(Error::Closed));
    assert_eq!(d.poll(), Err(Error::Closed));
    assert_eq!(d.write_step(), Err(Error::Closed));
    assert_eq!(state.borrow().stops, 1);
}
#[test]
fn bootstrap_cannot_skip_actual_output_flush() {
    let (mut d, state, _) = fixture();
    let mut chunk = frame(init());
    chunk.extend(frame(notification()));
    assert_eq!(d.feed(&chunk), Err(Error::Busy));
    assert_eq!(d.failure(), Some(Error::Busy));
    assert_eq!(state.borrow().stops, 1);
    assert!(d.writer.bytes.is_empty());
}
#[test]
fn write_and_flush_errors_never_release_response_or_resume() {
    for flush in [false, true] {
        let (mut d, state, _) = fixture();
        ready(&mut d);
        d.feed(&frame(query())).unwrap();
        d.poll().unwrap();
        if flush {
            d.write_step().unwrap();
            d.writer.fail_flush = true;
        } else {
            d.writer.fail_write = true;
        }
        assert_eq!(d.write_step(), Err(Error::Write));
        assert_eq!(state.borrow().drops, 0);
        assert_eq!(d.failure(), Some(Error::Write));
        assert_eq!(d.write_step(), Err(Error::Closed));
    }
}
#[test]
fn invalid_writer_counts_are_terminal() {
    for count in [0, WRITE_MAX + 1] {
        let (mut d, _, _) = fixture();
        d.feed(&frame(init())).unwrap();
        d.writer.invalid_count = Some(count);
        assert_eq!(d.write_step(), Err(Error::Write));
        assert_eq!(d.phase(), Phase::Failed);
    }
}
#[test]
fn retirement_expiry_before_flush_never_claims_quiesced() {
    let (mut d, state, ticks) = fixture();
    ready(&mut d);
    d.feed(&frame(retire())).unwrap();
    state.borrow_mut().settled = true;
    d.poll().unwrap();
    d.write_step().unwrap();
    ticks.set(999);
    assert_eq!(d.write_step(), Err(Error::Expired));
    assert_eq!(d.phase(), Phase::Failed);
    assert_eq!(d.writer.flushes, 0);
}
#[test]
fn eof_is_separate_from_quiescence_and_truncated_body_is_terminal() {
    let (mut d, state, _) = fixture();
    ready(&mut d);
    d.feed(&frame(retire())).unwrap();
    let mut reader = TestReader(VecDeque::from([Input::Eof]));
    assert_eq!(d.read_step(&mut reader, &mut [0; 8]), Ok(ReadProgress::Eof));
    assert_eq!(d.phase(), Phase::Closed);
    assert_eq!(state.borrow().stops, 1);
    let (mut d, _, _) = fixture();
    d.feed(b"{").unwrap();
    assert_eq!(d.eof(), Err(Error::Schema));
    assert_eq!(d.phase(), Phase::Failed);
}
#[test]
fn framing_and_chunk_limits_are_terminal_without_dispatch() {
    for bytes in [
        vec![b'x'; WRITE_MAX + 1],
        vec![b'x'; WRITE_MAX],
        b"{}\r\n".to_vec(),
        b"\n".to_vec(),
    ] {
        let (mut d, state, _) = fixture();
        assert!(d.feed(&bytes).is_err());
        assert_eq!(d.phase(), Phase::Failed);
        assert_eq!(state.borrow().finds, 0);
        assert_eq!(d.feed(b"\n"), Err(Error::Closed));
    }
}
#[test]
fn invalid_reader_counts_and_failures_are_terminal() {
    for input in [Input::Failure, Input::Invalid(0), Input::Invalid(9)] {
        let (mut d, _, _) = fixture();
        let mut reader = TestReader(VecDeque::from([input]));
        assert_eq!(d.read_step(&mut reader, &mut [0; 8]), Err(Error::Port));
        assert_eq!(d.phase(), Phase::Failed);
    }
    let (mut d, _, _) = fixture();
    let mut reader = TestReader(VecDeque::new());
    assert_eq!(d.read_step(&mut reader, &mut []), Err(Error::Capacity));
}
#[test]
fn parts_preserve_unique_writer_and_engine_ownership() {
    let (mut d, _, _) = fixture();
    ready(&mut d);
    let (engine, writer) = d.into_parts();
    assert_eq!(engine.phase(), Phase::Ready);
    assert!(writer.bytes.is_empty());
}
#[test]
fn driver_install_from_ingress_consumes_only_ready_plan() {
    let (mut driver, _, _) = fixture();
    let mut pending = PrepareIngress::new([3; 32], preparation_limits(), Cutoff {ticks:1000, frequency:1000, domain:[0x44; 16]});
    assert_eq!(driver.install_preparation_from_ingress(&mut pending), Err(Error::Busy));
    assert_eq!(pending.state(), PrepareIngressState::AwaitRequest);
    let mut ready = ready_ingress();
    assert_eq!(driver.install_preparation_from_ingress(&mut ready), Ok(()));
    assert_eq!(ready.state(), PrepareIngressState::Taken);
    assert_eq!(driver.phase(), Phase::Created);
}
#[test]
fn driver_install_from_ingress_preserves_ready_plan_on_engine_or_driver_rejection() {
    let (mut driver, _, _) = fixture();
    ready(&mut driver);
    let mut ingress = ready_ingress();
    assert_eq!(driver.install_preparation_from_ingress(&mut ingress), Err(Error::Closed));
    assert_eq!(ingress.state(), PrepareIngressState::Ready);

    let (mut closed, _, _) = fixture();
    closed.eof().unwrap();
    let mut ingress = ready_ingress();
    assert_eq!(closed.install_preparation_from_ingress(&mut ingress), Err(Error::Closed));
    assert_eq!(ingress.state(), PrepareIngressState::Ready);
}
#[test]
fn driver_install_from_ingress_rejects_failed_or_taken_without_routing_frames() {
    let (mut driver, _, _) = fixture();
    let mut failed = PrepareIngress::new([3; 32], preparation_limits(), Cutoff {ticks:1000, frequency:1000, domain:[0x44; 16]});
    assert_eq!(failed.accept_frame(b"{}"), Err(ChunkError::Protocol));
    assert_eq!(driver.install_preparation_from_ingress(&mut failed), Err(Error::Closed));
    assert_eq!(failed.state(), PrepareIngressState::Failed);

    let (mut driver, _, _) = fixture();
    let mut taken = ready_ingress();
    assert!(taken.take_plan().is_some());
    assert_eq!(driver.install_preparation_from_ingress(&mut taken), Err(Error::Closed));
    assert_eq!(taken.state(), PrepareIngressState::Taken);
}
