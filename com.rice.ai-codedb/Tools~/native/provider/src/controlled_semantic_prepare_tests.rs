use super::*;
use crate::types::SemanticUnit;
use serde_json::json;
use std::cell::Cell;

fn limits()->PrepareLimits {
    PrepareLimits {manifest_bytes:16_384,tokenizer_bytes:16_384,model_bytes:16_384,config_bytes:16_384,
        total_input_bytes:131_072,header_bytes:4096,rows:128,dims:64,model_f32_bytes:65_536,
        json_depth:32,json_nodes:4096,json_string_bytes:4096,vocab_entries:128,max_units:128,
        max_text_bytes:4096,total_text_bytes:65_536,vector_bytes:65_536,working_bytes:1_048_576}
}
fn exact(bytes:Vec<u8>)->Vec<u8> {bytes.into_boxed_slice().into_vec()}
// Explicitly synthetic fixture digest, NOT a SHA implementation or hash proof.
fn fake_digest(bytes:&[u8])->[u8;32] {[(bytes.len()%251) as u8;32]}
fn fake_hash(bytes:&[u8],check:&mut dyn FnMut()->Result<()>)->Result<[u8;32]> {check()?;Ok(fake_digest(bytes))}
fn hex(bytes:[u8;32])->String {bytes.iter().map(|value|format!("{value:02x}")).collect()}
fn tokenizer()->Vec<u8> {
    br#"{"version":"1.0","truncation":null,"padding":null,"added_tokens":[],"normalizer":null,"pre_tokenizer":null,"post_processor":null,"decoder":null,"model":{"type":"WordLevel","vocab":{"[UNK]":0,"needle":1},"unk_token":"[UNK]"}}"#.to_vec()
}
fn tensors(values:&[f32])->Vec<u8> {
    let mut header=serde_json::to_vec(&json!({"embeddings":{"dtype":"F32","shape":[2,2],"data_offsets":[0,16]}})).unwrap();
    while header.len()%8!=0 {header.push(b' ');}
    let mut bytes=(header.len() as u64).to_le_bytes().to_vec();bytes.extend(header);
    for value in values {bytes.extend(value.to_le_bytes());}bytes
}
fn raw_manifest(tokenizer:&[u8],model:&[u8],config:&[u8])->Vec<u8> {
    serde_json::to_vec(&json!({"profile":"controlled-semantic-model-v2","generation":"poc.17",
        "rows":2,"dims":2,"files":{
            "tokenizer.json":{"bytes":tokenizer.len(),"sha256":hex(fake_digest(tokenizer))},
            "model.safetensors":{"bytes":model.len(),"sha256":hex(fake_digest(model))},
            "config.json":{"bytes":config.len(),"sha256":hex(fake_digest(config))}}})).unwrap()
}
pub(super) fn input_fixture()->PrepareInput {
    let tokenizer=tokenizer();let model=tensors(&[1.0,0.0,0.0,1.0]);let config=br#"{"normalize":true}"#.to_vec();
    let manifest=raw_manifest(&tokenizer,&model,&config);let expected=fake_digest(&manifest);
    PrepareInput::from_owned(exact(manifest),expected,exact(tokenizer),exact(model),exact(config),limits()).unwrap()
}
fn cold_index(units:usize)->Arc<Codebase> {
    let mut index=crate::indexer::semantic_test_index();
    *index.model.write()=None;*index.vectors.write()=None;
    Arc::get_mut(&mut index).unwrap().semantic_units=(0..units).map(|id|SemanticUnit {id,file_path:format!("Assets/{id}.cs"),text:"needle".into()}).collect();index
}
fn prepare_fake(index:&Arc<Codebase>,input:PrepareInput)->Result<PreparedSemanticResources> {
    prepare_with_hash(index,input,&mut ||Ok(()),&mut fake_hash)
}

#[test]fn owned_input_moves_without_copy_and_charges_capacities_and_header() {
    let input=input_fixture();let pointer=input.model.as_ptr();
    let expected=input.manifest.capacity()+input.tokenizer.capacity()+input.model.capacity()+input.config.capacity()+std::mem::size_of::<PrepareInput>();
    assert_eq!(input.retained_bytes(),expected);
    let moved=input;assert_eq!(moved.model.as_ptr(),pointer);
}
#[test]fn oversized_reserved_capacity_and_zero_or_overflow_limits_reject_before_prepare() {
    let mut input=input_fixture();input.model.reserve_exact(32_768);
    assert!(PrepareInput::from_owned(input.manifest,input.expected_manifest_sha256,input.tokenizer,input.model,input.config,input.limits).is_err());
    let mut input=input_fixture();input.limits.json_depth=0;
    assert!(PrepareInput::from_owned(input.manifest,input.expected_manifest_sha256,input.tokenizer,input.model,input.config,input.limits).is_err());
}
#[test]fn real_memory_decode_encode_and_flat_vector_publish_bind_exact_original_index() {
    let index=cold_index(2);let input=input_fixture();
    let expected_bytes=input.tokenizer.len()+input.model.len()+input.config.len();let expected_sha=input.expected_manifest_sha256;
    let prepared=prepare_fake(&index,input).unwrap();
    assert!(prepared.ready.matches(&index));assert_eq!(prepared.input_bytes,expected_bytes);
    assert_eq!(prepared.model_manifest_sha256,expected_sha);assert_eq!(prepared.vector_count,2);
    assert_eq!(prepared.dims,2);assert_eq!(prepared.vector_bytes,16);assert_eq!(prepared.generation,"poc.17");
    assert_eq!(prepared.index_revision,index.seq);
    let results=prepared.ready.vectors().query(&[0.0,1.0],2,None).unwrap();assert_eq!(results.len(),2);
}
#[test]fn empty_project_can_prepare_explicit_dimension_zero_vector_store() {
    let index=cold_index(0);let prepared=prepare_fake(&index,input_fixture()).unwrap();
    assert_eq!(prepared.vector_count,0);assert_eq!(prepared.vector_bytes,0);assert_eq!(prepared.dims,2);
    assert!(prepared.ready.matches(&index));assert!(prepared.ready.vectors().query(&[0.0,1.0],2,None).unwrap().is_empty());
}
#[test]fn fixed_model_bytes_prepare_distinct_original_indexes_and_report_actual_revisions() {
    let first=input_fixture();let second=input_fixture();
    assert_eq!(first.manifest,second.manifest);assert_eq!(first.tokenizer,second.tokenizer);
    assert_eq!(first.model,second.model);assert_eq!(first.config,second.config);
    let expected_sha=first.expected_manifest_sha256;
    let mut original=cold_index(1);let mut other=cold_index(1);
    Arc::get_mut(&mut original).unwrap().seq=18;
    Arc::get_mut(&mut other).unwrap().seq=JS_SAFE;
    let prepared=prepare_fake(&original,first).unwrap();let next=prepare_fake(&other,second).unwrap();
    assert_eq!(prepared.model_manifest_sha256,expected_sha);assert_eq!(next.model_manifest_sha256,expected_sha);
    assert_eq!(prepared.index_revision,18);assert_eq!(next.index_revision,JS_SAFE);
    assert!(prepared.ready.matches(&original));assert!(!prepared.ready.matches(&other));
    assert!(next.ready.matches(&other));assert!(!next.ready.matches(&original));
    // Digest values above remain the deliberately synthetic fixture's values;
    // this tests ownership/revision binding, not a real SHA or profile issuer.
}
#[test]fn zero_or_unsafe_runtime_index_revision_rejects_without_publication_or_retry() {
    for seq in [0,JS_SAFE+1,u64::MAX] {
        let mut index=cold_index(1);Arc::get_mut(&mut index).unwrap().seq=seq;
        assert_eq!(prepare_fake(&index,input_fixture()).unwrap_err(),QueryFailure::Invalid);
        assert!(index.controlled_semantic_caches_empty());
        assert_eq!(prepare_fake(&index,input_fixture()).unwrap_err(),QueryFailure::Unsupported);
    }
}
#[test]fn complete_v1_and_v2_with_legacy_index_field_reject_without_publication() {
    for mode in 0..3 {
        let index=cold_index(1);let mut input=input_fixture();
        let mut value:Value=serde_json::from_slice(&input.manifest).unwrap();
        if mode<2 {value["profile"]=json!("controlled-semantic-model-v1");}
        if mode>0 {value["index_revision"]=json!(index.seq);}
        input.manifest=exact(serde_json::to_vec(&value).unwrap());
        input.expected_manifest_sha256=fake_digest(&input.manifest);
        assert_eq!(prepare_fake(&index,input).unwrap_err(),QueryFailure::Invalid);
        assert!(index.controlled_semantic_caches_empty());
    }
}
#[test]fn raw_manifest_sha_is_not_canonicalized_or_trusted_from_structure() {
    let index=cold_index(1);let mut input=input_fixture();input.manifest.push(b' ');
    assert_eq!(prepare_fake(&index,input).unwrap_err(),QueryFailure::Invalid);assert!(index.controlled_semantic_caches_empty());
}
#[test]fn mismatched_file_hash_or_size_and_manifest_generation_are_rejected_without_publication() {
    for mode in 0..4 {
        let index=cold_index(1);let mut input=input_fixture();let mut value:Value=serde_json::from_slice(&input.manifest).unwrap();
        match mode {
            0=>value["files"]["config.json"]["sha256"]=json!("0".repeat(64)),
            1=>value["files"]["config.json"]["bytes"]=json!(999),
            2=>value["rows"]=json!(3),_=>value["generation"]=json!("not/allowed"),
        }
        input.manifest=exact(serde_json::to_vec(&value).unwrap());input.expected_manifest_sha256=fake_digest(&input.manifest);
        assert_eq!(prepare_fake(&index,input).unwrap_err(),QueryFailure::Invalid);assert!(index.controlled_semantic_caches_empty());
    }
}
#[test]fn manifest_duplicate_unknown_and_old_alias_fields_reject() {
    for raw in [br#"{"profile":"a","profile":"b"}"#.as_slice(),br#"{"legacy_model_id":"remote/repo"}"#.as_slice()] {
        let index=cold_index(1);let mut input=input_fixture();input.manifest=raw.to_vec();input.expected_manifest_sha256=fake_digest(raw);
        assert_eq!(prepare_fake(&index,input).unwrap_err(),QueryFailure::Invalid);assert!(index.controlled_semantic_caches_empty());
    }
}
#[test]fn tensor_shape_offsets_unknown_tensor_dtype_and_nonfinite_values_reject() {
    let mut invalid=vec![tensors(&[f32::NAN,0.0,0.0,1.0]),tensors(&[1.0,0.0])];
    let model=tensors(&[1.0,0.0,0.0,1.0]);
    for (field,value) in [("dtype",json!("I8")),("shape",json!([2,3])),("data_offsets",json!([1,17]))] {
        let end=8+u64::from_le_bytes(model[..8].try_into().unwrap()) as usize;
        let mut header:Value=serde_json::from_slice(&model[8..end]).unwrap();header["embeddings"][field]=value;
        let header=serde_json::to_vec(&header).unwrap();let mut bytes=(header.len() as u64).to_le_bytes().to_vec();bytes.extend(header);bytes.extend(&model[end..]);invalid.push(bytes);
    }
    for bytes in invalid {assert!(validate_model(&bytes,2,2,limits(),&mut ||Ok(())).is_err());}
    assert!(validate_model(&model,2,2,limits(),&mut ||Ok(())).is_ok());
}
#[test]fn json_duplicate_keys_depth_nodes_and_strings_are_bounded_during_parse() {
    for raw in [br#"{"a":1,"a":2}"#.as_slice(),br#"[[[[[0]]]]]"#.as_slice(),br#"[1,2,3,4,5]"#.as_slice(),br#""123456789""#.as_slice()] {
        let mut limits=limits();limits.json_depth=3;limits.json_nodes=4;limits.json_string_bytes=8;
        assert!(bounded_json(raw,limits,&mut ||Ok(())).is_err());
    }
}
#[test]fn malformed_or_out_of_row_vocabulary_and_added_tokens_reject_before_decode() {
    for mode in 0..4 {
        let mut value:Value=serde_json::from_slice(&tokenizer()).unwrap();
        match mode {0=>value["model"]["vocab"]["needle"]=json!(2),1=>value["model"]["vocab"]["needle"]=json!(0),
            2=>value["added_tokens"]=json!([{"id":99}]),_=>value["model"]["type"]=json!("unqualified")}
        assert!(validate_tokenizer(&serde_json::to_vec(&value).unwrap(),2,limits(),&mut ||Ok(())).is_err());
    }
}
#[test]fn all_controlled_storage_budgets_reject_without_cache_publication() {
    for mode in 0..7 {
        let index=cold_index(2);let mut input=input_fixture();
        match mode {0=>input.limits.rows=1,1=>input.limits.dims=1,2=>input.limits.model_f32_bytes=15,
            3=>input.limits.vector_bytes=15,4=>input.limits.max_text_bytes=1,5=>input.limits.total_text_bytes=5,
            _=>input.limits.working_bytes=input.retained}
        assert!(prepare_fake(&index,input).is_err());assert!(index.controlled_semantic_caches_empty());
    }
}
#[test]fn original_guard_errors_remain_typed_and_single_attempt_is_not_replenished() {
    let index=cold_index(1);let mut input=input_fixture();input.expected_manifest_sha256=[99;32];
    assert!(prepare_fake(&index,input).is_err());assert_eq!(prepare_fake(&index,input_fixture()).unwrap_err(),QueryFailure::Unsupported);
    let index=cold_index(1);let calls=Cell::new(0);
    let mut check=||{calls.set(calls.get()+1);if calls.get()>=3 {Err(QueryFailure::Clock)}else{Ok(())}};
    assert_eq!(prepare_with_hash(&index,input_fixture(),&mut check,&mut fake_hash).unwrap_err(),QueryFailure::Clock);
    assert!(index.controlled_semantic_caches_empty());
}
#[test]fn publication_postcheck_expiry_rolls_back_both_original_cache_slots() {
    let index=cold_index(1);let model=Arc::new(MinishEmbeddingModel::semantic_test_model());
    let mut builder=ControlledVectorBuilder::new(1,2,8).unwrap();builder.push(&[0.0,1.0],&mut ||Ok(())).unwrap();let vectors=Arc::new(builder.finish(&mut ||Ok(())).unwrap());
    let count=Cell::new(0);let mut check=||{count.set(count.get()+1);if count.get()==2 {Err(QueryFailure::Expired)}else{Ok(())}};
    assert_eq!(index.publish_controlled_semantic(model,vectors,&mut check).unwrap_err(),QueryFailure::Expired);
    assert!(index.controlled_semantic_caches_empty());
}
#[test]fn outer_failure_rollback_clears_only_its_own_complete_publication() {
    let index=cold_index(1);let prepared=prepare_fake(&index,input_fixture()).unwrap();prepared.rollback();
    assert!(index.controlled_semantic_caches_empty());prepared.rollback();assert!(index.controlled_semantic_caches_empty());
    let index=cold_index(1);let prepared=prepare_fake(&index,input_fixture()).unwrap();
    let replacement=Arc::new(MinishEmbeddingModel::semantic_test_model());*index.model.write()=Some(replacement.clone());
    prepared.rollback();assert!(index.model.read().as_ref().is_some_and(|item|Arc::ptr_eq(item,&replacement)));assert!(index.vectors.read().is_some());
}
#[test]fn metadata_text_matches_original_byte_layout_and_rejects_before_copy() {
    let mut index=cold_index(0);let file=crate::types::FileEntry {path:"Assets/A.cs".into(),language:"cs".into(),
        line_count:1,byte_size:1,modified_unix_ms:0,content_hash:String::new(),namespace:Some("Game".into()),
        imports:vec!["One".into(),"Two".into()],symbols:vec![],content:String::new()};
    Arc::get_mut(&mut index).unwrap().files.insert(file.path.clone(),file);
    let unit=SemanticUnit {id:0,file_path:"Assets/A.cs".into(),text:String::new()};
    let text=index.controlled_semantic_text(&unit,4096,&mut ||Ok(())).unwrap();
    assert_eq!(text,"Assets/A.cs\nA Assets\nnamespace Game\nimports One Two\nsymbols ");
    assert_eq!(index.controlled_semantic_text(&unit,4,&mut ||Ok(())).unwrap_err(),QueryFailure::Invalid);
}
#[test]fn checked_builder_rejects_wrong_dimensions_nonfinite_and_excess_units() {
    let mut builder=ControlledVectorBuilder::new(1,2,8).unwrap();
    assert!(builder.push(&[1.0],&mut ||Ok(())).is_err());assert!(builder.push(&[f32::NAN,0.0],&mut ||Ok(())).is_err());
    builder.push(&[0.0,1.0],&mut ||Ok(())).unwrap();assert!(builder.push(&[0.0,1.0],&mut ||Ok(())).is_err());
    assert!(ControlledVectorBuilder::new(usize::MAX,2,usize::MAX).is_err());
}
