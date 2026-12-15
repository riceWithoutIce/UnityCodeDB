use super::*;
use crate::controlled_semantic_prepare::{PrepareInput, PrepareLimits};
use crate::controlled_semantic_prepare_wire::PrepareRequest;
use serde_json::{json, Value};

fn canonical(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(o) => { let mut k = o.keys().collect::<Vec<_>>(); k.sort(); format!("{{{}}}", k.into_iter().map(|k| format!("{}:{}", serde_json::to_string(k).unwrap(), canonical(&o[k]))).collect::<Vec<_>>().join(",")) }
        _ => serde_json::to_string(v).unwrap(),
    }
}
fn req() -> PrepareRequest {
    let f = json!([{"name":"tokenizer.json","bytes":2,"sha256":"a".repeat(64)}, {"name":"model.safetensors","bytes":3,"sha256":"b".repeat(64)}, {"name":"config.json","bytes":1,"sha256":"c".repeat(64)}]);
    PrepareRequest { id: "semantic.prepare.".to_owned() + &"1".repeat(32), params: json!({
        "semantic_prepare_contract":"codedb-semantic-prepare-v1", "project_identity":"sha256:".to_owned()+&"d".repeat(64), "binding":{"generation_id":"poc.1"}, "provider_identity":{"provider_id":"rice/codedb-controlled"}, "host_source_id":"7".repeat(32), "profile":"controlled-semantic-query-v1", "preparation_id":"1".repeat(32), "challenge_nonce":"2".repeat(64), "deadline_proof":{"clock_contract":"qpc-ticks-v1","domain_id":"9".repeat(32),"frequency":"1000","deadline_ticks":"2000"}, "input_root":"G:/model", "model_manifest_sha256":"3".repeat(64), "model_input_bytes":6, "files":f, "limits":{"maxModelBytes":100,"maxVectorBytes":100,"maxVectorCount":10,"maxDimensions":10}, "transfer":{"chunk_bytes":4,"max_chunks":16,"max_transfer_bytes":100,"manifest_bytes":4,"manifest_sha256":"3".repeat(64)}
    }) }
}
fn chunk(r: &PrepareRequest, file: &str, offset: usize, sequence: usize, data: &str) -> Vec<u8> {
    let p = &r.params;
    canonical(&json!({"jsonrpc":"2.0","id":format!("semantic.prepare.{}.chunk.{}", p["preparation_id"].as_str().unwrap(), sequence), "method":"codedb/semantic/prepare-chunk", "params":{"semantic_prepare_contract":"codedb-semantic-prepare-v1","project_identity":p["project_identity"],"binding":p["binding"],"provider_identity":p["provider_identity"],"host_source_id":p["host_source_id"],"profile":p["profile"],"preparation_id":p["preparation_id"],"challenge_nonce":p["challenge_nonce"],"deadline_proof":p["deadline_proof"],"file":file,"offset":offset,"sequence":sequence+1,"bytes":data,"sha256":"e".repeat(64)}})).into_bytes()
}
fn commit(r: &PrepareRequest, total_bytes: usize, total_transfer_bytes: usize, chunk_count: usize) -> Vec<u8> {
    canonical(&json!({"jsonrpc":"2.0","id":"semantic.prepare.".to_owned()+&"1".repeat(32)+".commit","method":"codedb/semantic/prepare-commit","params":{"semantic_prepare_contract":"codedb-semantic-prepare-v1","project_identity":r.params["project_identity"],"binding":r.params["binding"],"provider_identity":r.params["provider_identity"],"host_source_id":r.params["host_source_id"],"profile":r.params["profile"],"preparation_id":r.params["preparation_id"],"challenge_nonce":r.params["challenge_nonce"],"deadline_proof":r.params["deadline_proof"],"manifest_bytes":4,"files":r.params["files"],"total_bytes":total_bytes,"total_transfer_bytes":total_transfer_bytes,"chunk_count":chunk_count}})).into_bytes()
}
fn limits() -> PrepareLimits {
    PrepareLimits { manifest_bytes: 8, tokenizer_bytes: 8, model_bytes: 8, config_bytes: 8, total_input_bytes: 512, header_bytes: 8, rows: 1, dims: 1, model_f32_bytes: 16, json_depth: 8, json_nodes: 32, json_string_bytes: 32, vocab_entries: 8, max_units: 8, max_text_bytes: 16, total_text_bytes: 32, vector_bytes: 32, working_bytes: 1024 }
}

#[test]
fn ordered_chunks_and_commit_produce_owned_manifest_and_files() {
    let r = req(); let mut a = ChunkAssembler::new(r.clone()).unwrap();
    for (file, data) in [("model-manifest.json", "YWJjZA=="), ("tokenizer.json", "YQ=="), ("tokenizer.json", "Yg=="), ("model.safetensors", "Y2Nj"), ("config.json", "ZA==")] {
        let seq = a.next_sequence; let off = a.offsets[a.expected.iter().position(|x| x.name == file).unwrap()]; a.accept_chunk(&chunk(&r, file, off, seq, data)).unwrap();
    }
    let result = a.commit(&commit(&r, 6, 10, 5)).unwrap();
    assert_eq!(result.manifest, b"abcd"); assert_eq!(result.total_bytes, 6); assert_eq!(result.total_transfer_bytes, 10); assert_eq!(result.chunk_count, 5); assert_eq!(result.files.len(), 3);
    let input = result.into_prepare_input([3; 32], limits()).unwrap(); assert_eq!(input.retained_bytes(), 10 + std::mem::size_of::<PrepareInput>());
}
#[test]
fn sequence_offset_and_chunk_budget_are_checked() { let r = req(); let mut a = ChunkAssembler::new(r.clone()).unwrap(); assert!(a.accept_chunk(&chunk(&r, "model-manifest.json", 0, 1, "YWJjZA==")).is_err()); }
#[test]
fn commit_before_all_chunks_rejects() { let r = req(); let mut a = ChunkAssembler::new(r.clone()).unwrap(); assert!(a.commit(&commit(&r, 6, 10, 0)).is_err()); }

#[test]
fn canonical_base64_padding_checks_decoded_unused_bits() {
    for (encoded, expected) in [("AQ==", vec![1]), ("BQ==", vec![5]), ("CQ==", vec![9]),
        ("Bgc=", vec![6,7]), ("BgcI", vec![6,7,8]), ("AQIDBA==", vec![1,2,3,4])] {
        assert_eq!(decode64(encoded), Ok(expected));
    }
    for encoded in ["AR==", "AAB=", "A===", "AQ==AAAA", "AQ", "AA?="] {
        assert_eq!(decode64(encoded), Err(ChunkError::Schema));
    }
}
