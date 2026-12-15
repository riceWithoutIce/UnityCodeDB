// Strict semantic preparation control-frame parser. It has no IO, reader,
// queue, Manager or qualification side effect; the future sole stdio owner
// may call it after routing bytes from its existing reader.
use serde_json::{json,Value};

const FRAME_MAX:usize=8192;
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum WireError {Schema,Capacity,Binding,Protocol}
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct PrepareRequest {pub id:String,pub params:Value}
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) enum PrepareCompletion {Completed {result:Value},Failed {result:Value}}
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct ResourceInvalidation {pub params:Value}

fn exact(v:&Value,keys:&[&str])->bool {v.as_object().is_some_and(|o|o.len()==keys.len()&&keys.iter().all(|k|o.contains_key(*k)))}
fn text<'a>(v:&'a Value,key:&str)->Result<&'a str,WireError> {v.get(key).and_then(Value::as_str).filter(|x|!x.is_empty()).ok_or(WireError::Schema)}
fn hex(v:&str,n:usize)->bool {v.len()==n&&v.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
fn positive(v:&Value,key:&str)->bool {v.get(key).and_then(Value::as_u64).is_some_and(|n|n>0&&n<=9_007_199_254_740_991)}
fn canonical(v:&Value)->String {
    match v {Value::Array(a)=>format!("[{}]",a.iter().map(canonical).collect::<Vec<_>>().join(",")),Value::Object(o)=>{let mut k=o.keys().collect::<Vec<_>>();k.sort();format!("{{{}}}",k.into_iter().map(|k|format!("{}:{}",serde_json::to_string(k).unwrap(),canonical(&o[k]))).collect::<Vec<_>>().join(","))},_=>serde_json::to_string(v).unwrap()}
}
fn parse(bytes:&[u8])->Result<Value,WireError> {
    if bytes.is_empty()||bytes.len()>FRAME_MAX||bytes.contains(&b'\n')||bytes.contains(&b'\r'){return Err(WireError::Capacity);}
    let text=std::str::from_utf8(bytes).map_err(|_|WireError::Schema)?;let value:Value=serde_json::from_str(text).map_err(|_|WireError::Schema)?;
    if canonical(&value)!=text {return Err(WireError::Schema);}Ok(value)
}
pub(crate) fn parse_frame(bytes:&[u8])->Result<Value,WireError> {parse(bytes)}
fn common(v:&Value)->Result<(),WireError> {
    if !text(v,"project_identity")?.starts_with("sha256:")||text(v,"project_identity")?.len()!=71||
        !hex(&text(v,"host_source_id")?,32)||text(v,"profile")?!="controlled-semantic-query-v1"||v.get("binding").is_none()||v.get("provider_identity").is_none(){return Err(WireError::Binding)}Ok(())
}
fn proof(v:&Value)->Result<(),WireError> {
    if !exact(v,&["clock_contract","domain_id","frequency","deadline_ticks"])||text(v,"clock_contract")?!="qpc-ticks-v1"||!hex(text(v,"domain_id")?,32)||!text(v,"frequency")?.bytes().all(|b|b.is_ascii_digit())||!text(v,"deadline_ticks")?.bytes().all(|b|b.is_ascii_digit()){return Err(WireError::Binding)}Ok(())
}
fn request_params(v:&Value)->Result<(),WireError> {
    let keys=["semantic_prepare_contract","project_identity","binding","provider_identity","host_source_id","profile","preparation_id","challenge_nonce","deadline_proof","input_root","model_manifest_sha256","model_input_bytes","files","limits","transfer"];
    if !exact(v,&keys)||text(v,"semantic_prepare_contract")?!="codedb-semantic-prepare-v1"{return Err(WireError::Schema)}
    common(v)?;if !hex(text(v,"preparation_id")?,32)||!hex(text(v,"challenge_nonce")?,64)||!hex(text(v,"model_manifest_sha256")?,64)||!positive(v,"model_input_bytes")||!text(v,"input_root")?.contains(':'){return Err(WireError::Binding)}
    proof(&v["deadline_proof"])?;let files=v["files"].as_array().ok_or(WireError::Schema)?;if files.len()!=3{return Err(WireError::Schema)}
    for (position,file) in files.iter().enumerate() {let expected_name=["tokenizer.json","model.safetensors","config.json"][position];if !exact(file,&["name","bytes","sha256"])||text(file,"name")?!=expected_name||!positive(file,"bytes")||!hex(text(file,"sha256")?,64){return Err(WireError::Schema)}}
    let limits=&v["limits"];if !exact(limits,&["maxModelBytes","maxVectorBytes","maxVectorCount","maxDimensions"])||!["maxModelBytes","maxVectorBytes","maxVectorCount","maxDimensions"].iter().all(|k|positive(limits,k)){return Err(WireError::Capacity)}
    let transfer=&v["transfer"];if !exact(transfer,&["chunk_bytes","max_chunks","max_transfer_bytes","manifest_bytes","manifest_sha256"])||!["chunk_bytes","max_chunks","max_transfer_bytes","manifest_bytes"].iter().all(|k|positive(transfer,k))||!hex(text(transfer,"manifest_sha256")?,64)||text(transfer,"manifest_sha256")?!=text(v,"model_manifest_sha256")?{return Err(WireError::Capacity)}Ok(())
}
pub(crate) fn parse_request(bytes:&[u8])->Result<PrepareRequest,WireError> {
    let value=parse(bytes);let value=value?;if !exact(&value,&["jsonrpc","id","method","params"])||value["jsonrpc"]!="2.0"||text(&value,"method")?!="codedb/semantic/prepare"{return Err(WireError::Protocol)}
    let id=text(&value,"id")?;let suffix=id.strip_prefix("semantic.prepare.").ok_or(WireError::Protocol)?;if !hex(suffix,32){return Err(WireError::Binding)}request_params(&value["params"])?;
    if text(&value["params"],"preparation_id")?!=suffix{return Err(WireError::Binding)}Ok(PrepareRequest{id:id.to_owned(),params:value["params"].clone()})
}
fn response_result(value:&Value,request:&PrepareRequest)->Result<PrepareCompletion,WireError> {
    let success=value.get("outcome").and_then(Value::as_str)==Some("Completed");let common_keys=["kind","project_identity","binding","provider_identity","host_source_id","profile","preparation_id","challenge_nonce","deadline_proof","model_manifest_sha256","model_input_bytes","outcome","completed_ticks","evidence_ref"];
    let keys=if success {vec![common_keys.as_slice(),&["resource_generation","index_revision","vector_bytes","vector_count","dimensions"]].concat()}else{vec![common_keys.as_slice(),&["reason"]].concat()};let refs:Vec<&str>=keys;let refs=refs.as_slice();if !exact(value,refs)||text(value,"kind")?!="semantic_prepared"{return Err(WireError::Schema)}common(value)?;if text(value,"preparation_id")?!=text(&request.params,"preparation_id")?||text(value,"challenge_nonce")?!=text(&request.params,"challenge_nonce")?||value["deadline_proof"]!=request.params["deadline_proof"]||text(value,"model_manifest_sha256")?!=text(&request.params,"model_manifest_sha256")?||value["model_input_bytes"]!=request.params["model_input_bytes"]{return Err(WireError::Binding)}
    if !text(value,"completed_ticks")?.bytes().all(|b|b.is_ascii_digit())||!success&&text(value,"reason").is_err(){return Err(WireError::Schema)}
    if success {for k in ["index_revision","dimensions"]{if !positive(value,k){return Err(WireError::Capacity)}}for k in ["vector_bytes","vector_count"]{if !value.get(k).and_then(Value::as_u64).is_some_and(|n|n<=9_007_199_254_740_991){return Err(WireError::Capacity)}}let bytes=value["vector_bytes"].as_u64().unwrap();let count=value["vector_count"].as_u64().unwrap();let dims=value["dimensions"].as_u64().unwrap();if count.checked_mul(dims).and_then(|x|x.checked_mul(4))!=Some(bytes){return Err(WireError::Capacity)}}
    Ok(if success {PrepareCompletion::Completed{result:value.clone()}}else{PrepareCompletion::Failed{result:value.clone()}})
}
pub(crate) fn parse_response(bytes:&[u8],request:&PrepareRequest)->Result<PrepareCompletion,WireError> {let value=parse(bytes)?;if !exact(&value,&["jsonrpc","id","result"])||value["jsonrpc"]!="2.0"||text(&value,"id")?!=request.id{return Err(WireError::Protocol)}response_result(&value["result"],request)}
pub(crate) fn parse_invalidation(bytes:&[u8],expected:&Value)->Result<ResourceInvalidation,WireError> {let value=parse(bytes)?;if !exact(&value,&["jsonrpc","method","params"])||value["jsonrpc"]!="2.0"||text(&value,"method")?!="codedb/semantic/resources-invalidated"{return Err(WireError::Protocol)}let p=&value["params"];if !exact(p,&["project_identity","binding","provider_identity","host_source_id","profile","resource_generation","index_revision","reason","evidence_ref"])||p["project_identity"]!=expected["project_identity"]||p["binding"]!=expected["binding"]||p["provider_identity"]!=expected["provider_identity"]||p["host_source_id"]!=expected["host_source_id"]||p["profile"]!=expected["profile"]||!positive(p,"index_revision")||text(p,"resource_generation").is_err()||text(p,"reason").is_err()||text(p,"evidence_ref").is_err(){return Err(WireError::Binding)}Ok(ResourceInvalidation{params:p.clone()})}

#[cfg(test)]
#[path="controlled_semantic_prepare_wire_tests.rs"]mod tests;
