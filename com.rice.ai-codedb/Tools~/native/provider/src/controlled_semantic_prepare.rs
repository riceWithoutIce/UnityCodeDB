// Rice-authored explicit cold-resource preparation. Owned bytes only: no file,
// URL, model ID, default probing, downloader, worker, queue or query fallback.
use crate::controlled_query::QueryFailure;
use crate::embedding::MinishEmbeddingModel;
use crate::indexer::{Codebase,ReadySemanticResources};
use crate::vector_store::ControlledVectorBuilder;
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashSet;
use std::sync::Arc;

type Result<T>=std::result::Result<T,QueryFailure>;
const JS_SAFE:u64=9_007_199_254_740_991;

/// Every limit is an explicit candidate input, not a product default. Byte
/// accounting bounds the owned inputs/model/vector/text terms we control;
/// third-party tokenizer/allocator/regex overhead is NOT a hard process peak.
#[derive(Clone,Copy,Debug)]
pub(crate) struct PrepareLimits {
    pub manifest_bytes:usize,pub tokenizer_bytes:usize,pub model_bytes:usize,pub config_bytes:usize,
    pub total_input_bytes:usize,pub header_bytes:usize,pub rows:usize,pub dims:usize,
    pub model_f32_bytes:usize,pub json_depth:usize,pub json_nodes:usize,pub json_string_bytes:usize,
    pub vocab_entries:usize,pub max_units:usize,pub max_text_bytes:usize,pub total_text_bytes:usize,
    pub vector_bytes:usize,pub working_bytes:usize,
}
impl PrepareLimits {
    fn validate(self)->Result<()> {
        if [self.manifest_bytes,self.tokenizer_bytes,self.model_bytes,self.config_bytes,self.total_input_bytes,
            self.header_bytes,self.rows,self.dims,self.model_f32_bytes,self.json_depth,self.json_nodes,
            self.json_string_bytes,self.vocab_entries,self.max_units,self.max_text_bytes,self.total_text_bytes,
            self.vector_bytes,self.working_bytes].contains(&0)||self.json_depth>64||
            self.total_input_bytes>u32::MAX as usize||self.manifest_bytes>self.total_input_bytes||
            self.tokenizer_bytes>self.total_input_bytes||self.model_bytes>self.total_input_bytes||self.config_bytes>self.total_input_bytes {
            return Err(QueryFailure::Invalid);
        }
        Ok(())
    }
}

/// Move-only original buffers. Construction checks lengths AND capacities;
/// an oversized Vec reservation cannot be hidden behind a small visible len.
/// The caller's file-input owner must bound acquisition before making them.
#[derive(Debug)]
pub(crate) struct PrepareInput {
    manifest:Vec<u8>,expected_manifest_sha256:[u8;32],tokenizer:Vec<u8>,model:Vec<u8>,config:Vec<u8>,
    limits:PrepareLimits,retained:usize,
}
impl PrepareInput {
    pub(crate) fn from_owned(manifest_bytes:Vec<u8>,expected_manifest_sha256:[u8;32],
        tokenizer:Vec<u8>,model:Vec<u8>,config:Vec<u8>,limits:PrepareLimits)->Result<Self> {
        limits.validate()?;
        let mut retained=0usize;
        for (bytes,max) in [(&manifest_bytes,limits.manifest_bytes),(&tokenizer,limits.tokenizer_bytes),
            (&model,limits.model_bytes),(&config,limits.config_bytes)] {
            if bytes.is_empty()||bytes.len()>max||bytes.capacity()>max {return Err(QueryFailure::Invalid);}
            retained=retained.checked_add(bytes.capacity()).ok_or(QueryFailure::Invalid)?;
        }
        retained=retained.checked_add(std::mem::size_of::<Self>()).ok_or(QueryFailure::Invalid)?;
        if retained>limits.total_input_bytes||retained>limits.working_bytes {return Err(QueryFailure::Invalid);}
        Ok(Self {manifest:manifest_bytes,expected_manifest_sha256,tokenizer,model,config,limits,retained})
    }
    /// Exact retained buffer capacities plus the fixed owned input header. No
    /// cloning/copying of model bytes occurs during original-slot reservation.
    pub(crate) fn retained_bytes(&self)->usize {self.retained}
}

#[derive(Debug,Deserialize)]
#[serde(deny_unknown_fields)]
struct FileFact {bytes:u64,sha256:String}
#[derive(Debug,Deserialize)]
#[serde(deny_unknown_fields)]
struct FileFacts {
    #[serde(rename="tokenizer.json")]tokenizer:FileFact,
    #[serde(rename="model.safetensors")]model:FileFact,
    #[serde(rename="config.json")]config:FileFact,
}
#[derive(Debug,Deserialize)]
#[serde(deny_unknown_fields)]
struct ModelManifest {
    profile:String,generation:String,rows:u64,dims:u64,files:FileFacts,
}
fn hex_digest(value:&str)->Result<[u8;32]> {
    if value.len()!=64||!value.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)) {return Err(QueryFailure::Invalid);}
    let mut digest=[0;32];
    for (i,pair) in value.as_bytes().chunks_exact(2).enumerate() {
        digest[i]=u8::from_str_radix(std::str::from_utf8(pair).map_err(|_|QueryFailure::Invalid)?,16).map_err(|_|QueryFailure::Invalid)?;
    }
    Ok(digest)
}
fn word(value:&str)->bool {
    !value.is_empty()&&value.len()<=128&&value.bytes().all(|b|b.is_ascii_alphanumeric()||b"._:-".contains(&b))
}

/// Actual prepared resources and raw manifest identity. This receipt is not a
/// publication grant, signature assertion or consumer/entry/profile cutover.
#[derive(Clone,Debug,PartialEq,Eq)]
pub(crate) struct PreparedSemanticResources {
    pub ready:ReadySemanticResources,pub model_manifest_sha256:[u8;32],pub input_bytes:usize,
    pub dims:usize,pub vector_count:usize,pub vector_bytes:usize,pub generation:String,pub index_revision:u64,
}
impl PreparedSemanticResources {
    /// Used if the outer original deadline, bounded reply or logging fails
    /// after core publication. Never clear a different owner's replacement.
    pub(crate) fn rollback(&self) {self.ready.rollback_prepared();}
}

/// Windows 10+ fixed SHA256 pseudo-handle: no per-call algorithm/hash handle
/// is created or owned, so no unconfirmed BCrypt resource close is hidden.
#[cfg(windows)]
fn sha256(bytes:&[u8],check:&mut dyn FnMut()->Result<()>)->Result<[u8;32]> {
    use windows_sys::Win32::Security::Cryptography::{BCryptHash,BCRYPT_SHA256_ALG_HANDLE};
    check()?;
    let count=u32::try_from(bytes.len()).map_err(|_|QueryFailure::Invalid)?;let mut digest=[0;32];
    let status=unsafe {BCryptHash(BCRYPT_SHA256_ALG_HANDLE,std::ptr::null(),0,bytes.as_ptr(),count,digest.as_mut_ptr(),32)};
    check()?;
    if status<0 {return Err(QueryFailure::Query);}Ok(digest)
}
#[cfg(not(windows))]
fn sha256(_: &[u8],_:&mut dyn FnMut()->Result<()>)->Result<[u8;32]> {Err(QueryFailure::Unsupported)}

/// Inputs are all already-owned bytes; the native worker independently hashes
/// these exact buffers. The fake hasher is private and used only in unit tests.
pub(crate) fn prepare(index:&Arc<Codebase>,input:PrepareInput,
    check:&mut dyn FnMut()->Result<()>)->Result<PreparedSemanticResources> {
    prepare_with_hash(index,input,check,&mut sha256)
}

fn prepare_with_hash(index:&Arc<Codebase>,input:PrepareInput,check:&mut dyn FnMut()->Result<()>,
    hash:&mut dyn FnMut(&[u8],&mut dyn FnMut()->Result<()>)->Result<[u8;32]>,
)->Result<PreparedSemanticResources> {
    check()?;
    let limits=input.limits;
    if !index.controlled_semantic_caches_empty() {return Err(QueryFailure::Unsupported);}
    // One attempt for this immutable index, including failed attempts. Neither
    // a timeout nor a duplicate request replenishes cold preparation authority.
    index.begin_controlled_semantic_prepare()?;
    // Raw trusted manifest identity; never re-serialize or canonical-rehash it.
    let manifest_sha=hash(&input.manifest,check)?;
    if manifest_sha!=input.expected_manifest_sha256 {return Err(QueryFailure::Invalid);}
    check()?;
    let manifest:ModelManifest=serde_json::from_slice(&input.manifest).map_err(|_|QueryFailure::Invalid)?;
    check()?;
    // Model release bytes are fixed before this runtime index exists. Only the
    // original worker's actual index supplies the receipt's resource revision.
    if manifest.profile!="controlled-semantic-model-v2"||!word(&manifest.generation)||
        index.seq==0||index.seq>JS_SAFE||
        manifest.rows==0||manifest.rows>JS_SAFE||manifest.dims==0||manifest.dims>JS_SAFE {
        return Err(QueryFailure::Invalid);
    }
    let rows=usize::try_from(manifest.rows).map_err(|_|QueryFailure::Invalid)?;
    let dims=usize::try_from(manifest.dims).map_err(|_|QueryFailure::Invalid)?;
    if rows>limits.rows||dims>limits.dims {return Err(QueryFailure::Invalid);}
    let model_f32=rows.checked_mul(dims).and_then(|n|n.checked_mul(4)).ok_or(QueryFailure::Invalid)?;
    if model_f32>limits.model_f32_bytes {return Err(QueryFailure::Invalid);}
    for (bytes,fact) in [(&input.tokenizer,&manifest.files.tokenizer),(&input.model,&manifest.files.model),(&input.config,&manifest.files.config)] {
        check()?;
        if fact.bytes==0||fact.bytes>JS_SAFE||usize::try_from(fact.bytes).ok()!=Some(bytes.len())||hash(bytes,check)?!=hex_digest(&fact.sha256)? {
            return Err(QueryFailure::Invalid);
        }
    }
    validate_model(&input.model,rows,dims,limits,check)?;
    validate_tokenizer(&input.tokenizer,rows,limits,check)?;
    let config=bounded_json(&input.config,limits,check)?;
    if config.get("normalize").and_then(Value::as_bool).is_none() {return Err(QueryFailure::Invalid);}
    check()?;
    let count=index.semantic_units.len();
    if count>limits.max_units {return Err(QueryFailure::Invalid);}
    let vector_bytes=count.checked_mul(dims).and_then(|n|n.checked_mul(4)).ok_or(QueryFailure::Invalid)?;
    if vector_bytes>limits.vector_bytes {return Err(QueryFailure::Invalid);}
    // Controlled storage terms only. Tokenizer/JSON/regex and allocator overhead
    // are separately finite-input bounded, not asserted to fit this hard sum.
    let working=input.retained.checked_add(model_f32).and_then(|n|n.checked_add(vector_bytes))
        .and_then(|n|n.checked_add(dims.checked_mul(4)?)).and_then(|n|n.checked_add(limits.max_text_bytes.checked_mul(3)?))
        .ok_or(QueryFailure::Invalid)?;
    if working>limits.working_bytes {return Err(QueryFailure::Invalid);}
    check()?;
    let model=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||
        MinishEmbeddingModel::from_controlled_bytes(&input.tokenizer,&input.model,&input.config)))
        .map_err(|_|QueryFailure::Query)?.map_err(|_|QueryFailure::Query)?;
    let model=Arc::new(model);
    check()?;
    let mut builder=ControlledVectorBuilder::new(count,dims,limits.vector_bytes)?;
    let mut text_total=0usize;
    for unit in &index.semantic_units {
        check()?;
        let remaining=limits.total_text_bytes.checked_sub(text_total).ok_or(QueryFailure::Invalid)?;
        let text=index.controlled_semantic_text(unit,limits.max_text_bytes.min(remaining),check)?;
        text_total=text_total.checked_add(text.len()).ok_or(QueryFailure::Invalid)?;
        if text_total>limits.total_text_bytes {return Err(QueryFailure::Invalid);}
        check()?;
        // One bounded text, no batch of 1024 source strings or new business
        // lane. The upstream tokenizer may internally use its existing Rayon
        // facility; this source slice does not qualify its thread/exit facts.
        // A synchronous library call can outlive cancellation; its slot stays
        // held and the original guard rejects completion before publication.
        let encoded=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||model.encode_one(&text)))
            .map_err(|_|QueryFailure::Query)?;
        check()?;
        builder.push(&encoded,check)?;
    }
    let vectors=Arc::new(builder.finish(check)?);
    check()?;
    // Consumer fact is the three model-file lengths. Envelope admission uses
    // retained_bytes() separately (manifest + Vec capacities + fixed header).
    let input_bytes=input.tokenizer.len().checked_add(input.model.len()).and_then(|n|n.checked_add(input.config.len()))
        .ok_or(QueryFailure::Invalid)?;
    let ready=index.publish_controlled_semantic(model,vectors,check)?;
    // No fallible work after the locked publication check in this function.
    Ok(PreparedSemanticResources {ready,model_manifest_sha256:manifest_sha,input_bytes,dims,vector_count:count,
        vector_bytes,generation:manifest.generation,index_revision:index.seq})
}

// Validation helpers below are deliberately narrower than from_pretrained's
// permissive format support. No unknown tensor or quantization is ignored.
struct JsonBudget<'a> {limits:PrepareLimits,nodes:usize,check:&'a mut dyn FnMut()->Result<()>,fault:Option<QueryFailure>}
impl JsonBudget<'_> {
    fn admit<E:serde::de::Error>(&mut self,depth:usize)->std::result::Result<(),E> {
        if let Err(error)=(self.check)() {self.fault=Some(error);return Err(E::custom("original guard rejected"));}
        self.nodes=self.nodes.checked_add(1).ok_or_else(||E::custom("JSON node overflow"))?;
        if depth>self.limits.json_depth||self.nodes>self.limits.json_nodes {return Err(E::custom("JSON budget"));}Ok(())
    }
    fn text<E:serde::de::Error>(&self,value:&str)->std::result::Result<(),E> {
        if value.len()>self.limits.json_string_bytes {return Err(E::custom("JSON string budget"));}Ok(())
    }
}
struct JsonSeed<'a,'b> {budget:&'a mut JsonBudget<'b>,depth:usize}
impl<'de> serde::de::DeserializeSeed<'de> for JsonSeed<'_,'_> {
    type Value=Value;
    fn deserialize<D:serde::Deserializer<'de>>(self,deserializer:D)->std::result::Result<Value,D::Error> {
        self.budget.admit::<D::Error>(self.depth)?;deserializer.deserialize_any(self)
    }
}
impl<'de> serde::de::Visitor<'de> for JsonSeed<'_,'_> {
    type Value=Value;
    fn expecting(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result {f.write_str("finite bounded duplicate-free JSON")}
    fn visit_bool<E:serde::de::Error>(self,value:bool)->std::result::Result<Value,E> {Ok(Value::Bool(value))}
    fn visit_unit<E:serde::de::Error>(self)->std::result::Result<Value,E> {Ok(Value::Null)}
    fn visit_none<E:serde::de::Error>(self)->std::result::Result<Value,E> {Ok(Value::Null)}
    fn visit_u64<E:serde::de::Error>(self,value:u64)->std::result::Result<Value,E> {Ok(Value::Number(value.into()))}
    fn visit_i64<E:serde::de::Error>(self,value:i64)->std::result::Result<Value,E> {Ok(Value::Number(value.into()))}
    fn visit_f64<E:serde::de::Error>(self,value:f64)->std::result::Result<Value,E> {
        serde_json::Number::from_f64(value).map(Value::Number).ok_or_else(||E::custom("nonfinite JSON number"))
    }
    fn visit_str<E:serde::de::Error>(self,value:&str)->std::result::Result<Value,E> {
        self.budget.text::<E>(value)?;Ok(Value::String(value.to_owned()))
    }
    fn visit_string<E:serde::de::Error>(self,value:String)->std::result::Result<Value,E> {
        self.budget.text::<E>(&value)?;Ok(Value::String(value))
    }
    fn visit_seq<A:serde::de::SeqAccess<'de>>(self,mut seq:A)->std::result::Result<Value,A::Error> {
        let mut values=Vec::new();
        while let Some(value)=seq.next_element_seed(JsonSeed {budget:&mut *self.budget,depth:self.depth+1})? {values.push(value);}
        Ok(Value::Array(values))
    }
    fn visit_map<A:serde::de::MapAccess<'de>>(self,mut map:A)->std::result::Result<Value,A::Error> {
        use serde::de::Error;
        let mut values=serde_json::Map::new();
        while let Some(key)=map.next_key::<String>()? {
            self.budget.admit::<A::Error>(self.depth+1)?;self.budget.text::<A::Error>(&key)?;
            if values.contains_key(&key) {return Err(A::Error::custom("duplicate JSON key"));}
            let value=map.next_value_seed(JsonSeed {budget:&mut *self.budget,depth:self.depth+1})?;
            values.insert(key,value);
        }Ok(Value::Object(values))
    }
}
fn bounded_json(bytes:&[u8],limits:PrepareLimits,check:&mut dyn FnMut()->Result<()>)->Result<Value> {
    use serde::de::DeserializeSeed;
    check()?;
    let mut budget=JsonBudget {limits,nodes:0,check,fault:None};
    let mut decoder=serde_json::Deserializer::from_slice(bytes);
    let result=JsonSeed {budget:&mut budget,depth:1}.deserialize(&mut decoder);
    if let Some(error)=budget.fault {return Err(error);}
    let value=result.map_err(|_|QueryFailure::Invalid)?;
    decoder.end().map_err(|_|QueryFailure::Invalid)?;
    (budget.check)()?;Ok(value)
}
fn validate_model(bytes:&[u8],rows:usize,dims:usize,limits:PrepareLimits,check:&mut dyn FnMut()->Result<()>)->Result<()> {
    check()?;
    if bytes.len()<8 {return Err(QueryFailure::Invalid);}
    let header_len=usize::try_from(u64::from_le_bytes(bytes[..8].try_into().map_err(|_|QueryFailure::Invalid)?)).map_err(|_|QueryFailure::Invalid)?;
    if header_len==0||header_len>limits.header_bytes {return Err(QueryFailure::Invalid);}
    let end=8usize.checked_add(header_len).filter(|n|*n<=bytes.len()).ok_or(QueryFailure::Invalid)?;
    let header=bounded_json(&bytes[8..end],limits,check)?;
    let object=header.as_object().ok_or(QueryFailure::Invalid)?;
    if object.len()!=1||!object.contains_key("embeddings") {return Err(QueryFailure::Unsupported);}
    let tensor=&object["embeddings"];let fields=tensor.as_object().ok_or(QueryFailure::Invalid)?;
    if fields.len()!=3||!fields.contains_key("dtype")||!fields.contains_key("shape")||!fields.contains_key("data_offsets")||
        tensor["dtype"].as_str()!=Some("F32") {return Err(QueryFailure::Unsupported);}
    let shape=tensor["shape"].as_array().ok_or(QueryFailure::Invalid)?;
    let offsets=tensor["data_offsets"].as_array().ok_or(QueryFailure::Invalid)?;
    let expected=rows.checked_mul(dims).and_then(|n|n.checked_mul(4)).ok_or(QueryFailure::Invalid)?;
    if shape.len()!=2||shape[0].as_u64()!=Some(rows as u64)||shape[1].as_u64()!=Some(dims as u64)||
        offsets.len()!=2||offsets[0].as_u64()!=Some(0)||offsets[1].as_u64()!=Some(expected as u64)||bytes.len()-end!=expected {
        return Err(QueryFailure::Invalid);
    }
    for (n,value) in bytes[end..].chunks_exact(4).enumerate() {
        if n%1024==0 {check()?;}
        if !f32::from_le_bytes(value.try_into().map_err(|_|QueryFailure::Invalid)?).is_finite() {return Err(QueryFailure::Invalid);}
    }
    check()
}
fn validate_tokenizer(bytes:&[u8],rows:usize,limits:PrepareLimits,check:&mut dyn FnMut()->Result<()>)->Result<()> {
    let value=bounded_json(bytes,limits,check)?;
    let model=value.get("model").and_then(Value::as_object).ok_or(QueryFailure::Invalid)?;
    let kind=model.get("type").and_then(Value::as_str).ok_or(QueryFailure::Invalid)?;
    let vocab=model.get("vocab").ok_or(QueryFailure::Invalid)?;
    let mut ids=HashSet::new();
    match kind {
        "WordLevel"|"WordPiece"|"BPE"=>{
            let entries=vocab.as_object().ok_or(QueryFailure::Invalid)?;
            if entries.is_empty()||entries.len()>limits.vocab_entries {return Err(QueryFailure::Invalid);}
            for id in entries.values() {check()?;let id=id.as_u64().filter(|id|*id<(rows as u64)).ok_or(QueryFailure::Invalid)?;
                if !ids.insert(id) {return Err(QueryFailure::Invalid);}
            }
        },
        "Unigram"=>{
            let entries=vocab.as_array().ok_or(QueryFailure::Invalid)?;
            if entries.is_empty()||entries.len()>limits.vocab_entries||entries.len()>rows {return Err(QueryFailure::Invalid);}
            for entry in entries {check()?;let entry=entry.as_array().ok_or(QueryFailure::Invalid)?;
                if entry.len()!=2||entry[0].as_str().is_none()||entry[1].as_f64().is_none_or(|n|!n.is_finite()) {return Err(QueryFailure::Invalid);}
            }
        },
        _=>return Err(QueryFailure::Unsupported),
    }
    let added=value.get("added_tokens").and_then(Value::as_array).ok_or(QueryFailure::Invalid)?;
    if added.len()>limits.vocab_entries {return Err(QueryFailure::Invalid);}
    for entry in added {check()?;if entry.get("id").and_then(Value::as_u64).is_none_or(|id|id>=rows as u64) {return Err(QueryFailure::Invalid);}}
    check()
}

#[cfg(test)]
#[path="controlled_semantic_prepare_tests.rs"]mod tests;

/// Synthetic owned input for original-lane fake tests only. Its digest is a
/// marked fake and is never accepted as real SHA evidence or profile input.
#[cfg(test)]
pub(crate) fn semantic_test_prepare_input()->PrepareInput {tests::input_fixture()}
