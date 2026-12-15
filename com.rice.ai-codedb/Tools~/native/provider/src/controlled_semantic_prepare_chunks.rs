// In-memory receiver for one bounded preparation transfer. It consumes frames
// from the future original reader but owns no reader, queue, worker or IO.
use serde_json::Value;
use crate::controlled_semantic_prepare::{PrepareInput, PrepareLimits};
use crate::controlled_semantic_prepare_wire::{parse_frame, PrepareRequest};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ChunkError { Schema, Capacity, Binding, Protocol, Busy, Closed }

#[derive(Debug)]
struct Expected { name: String, bytes: usize, sha256: String }

#[derive(Debug)]
pub(crate) struct OwnedSemanticTransfer {
    pub(crate) manifest: Vec<u8>,
    pub(crate) files: Vec<(String, Vec<u8>)>,
    pub(crate) total_bytes: usize,
    pub(crate) total_transfer_bytes: usize,
    pub(crate) chunk_count: usize,
}

impl OwnedSemanticTransfer {
    /// Consume the verified transfer into the existing owned-byte preparation
    /// input. Limits and the expected manifest digest are trusted composition
    /// inputs; this method never opens a path or invents defaults.
    pub(crate) fn into_prepare_input(self, expected_manifest_sha256: [u8; 32], limits: PrepareLimits) -> Result<PrepareInput, ChunkError> {
        if self.files.len() != 3 || self.total_transfer_bytes != self.manifest.len().checked_add(self.total_bytes).ok_or(ChunkError::Capacity)? {
            return Err(ChunkError::Capacity);
        }
        let mut files = self.files.into_iter();
        let (tokenizer_name, tokenizer) = files.next().ok_or(ChunkError::Capacity)?;
        let (model_name, model) = files.next().ok_or(ChunkError::Capacity)?;
        let (config_name, config) = files.next().ok_or(ChunkError::Capacity)?;
        if files.next().is_some() || tokenizer_name != "tokenizer.json" || model_name != "model.safetensors" || config_name != "config.json" {
            return Err(ChunkError::Binding);
        }
        PrepareInput::from_owned(self.manifest, expected_manifest_sha256, tokenizer, model, config, limits)
            .map_err(|_| ChunkError::Capacity)
    }
}

pub(crate) struct ChunkAssembler {
    request: PrepareRequest,
    expected: Vec<Expected>,
    buffers: Vec<Vec<u8>>,
    offsets: Vec<usize>,
    chunk_bytes: usize,
    max_chunks: usize,
    max_transfer_bytes: usize,
    model_bytes: usize,
    next_sequence: usize,
    total: usize,
    finished: bool,
}

fn exact(v: &Value, keys: &[&str]) -> bool {
    v.as_object().is_some_and(|o| o.len() == keys.len() && keys.iter().all(|k| o.contains_key(*k)))
}
fn text<'a>(v: &'a Value, key: &str) -> Result<&'a str, ChunkError> {
    v.get(key).and_then(Value::as_str).filter(|x| !x.is_empty()).ok_or(ChunkError::Schema)
}
fn positive(v: &Value, key: &str) -> Result<usize, ChunkError> {
    let n = v.get(key).and_then(Value::as_u64).ok_or(ChunkError::Schema)?;
    if n == 0 || n > usize::MAX as u64 { return Err(ChunkError::Capacity); }
    Ok(n as usize)
}
fn nonnegative(v: &Value, key: &str) -> Result<usize, ChunkError> {
    let n = v.get(key).and_then(Value::as_u64).ok_or(ChunkError::Schema)?;
    if n > usize::MAX as u64 { return Err(ChunkError::Capacity); }
    Ok(n as usize)
}
fn hex(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}
fn decode64(value: &str) -> Result<Vec<u8>, ChunkError> {
    if value.is_empty() || value.len() % 4 != 0 { return Err(ChunkError::Schema); }
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(value.len() / 4 * 3);
    let val = |c: u8| -> Option<u8> {
        Some(match c {
            b'A'..=b'Z' => c - b'A', b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52, b'+' => 62, b'/' => 63,
            _ => return None,
        })
    };
    for (index, quad) in bytes.chunks_exact(4).enumerate() {
        let last = index == bytes.len() / 4 - 1;
        let a = val(quad[0]).ok_or(ChunkError::Schema)?;
        let b = val(quad[1]).ok_or(ChunkError::Schema)?;
        if (quad[2] == b'=' || quad[3] == b'=') && !last { return Err(ChunkError::Schema); }
        if quad[2] == b'=' && quad[3] != b'=' { return Err(ChunkError::Schema); }
        let c = if quad[2] == b'=' { 0 } else { val(quad[2]).ok_or(ChunkError::Schema)? };
        let d = if quad[3] == b'=' { 0 } else { val(quad[3]).ok_or(ChunkError::Schema)? };
        out.push((a << 2) | (b >> 4));
        if quad[2] != b'=' { out.push((b << 4) | (c >> 2)); }
        if quad[3] != b'=' { out.push((c << 6) | d); }
        if quad[2] == b'=' && b & 15 != 0 || quad[3] == b'=' && quad[2] != b'=' && c & 3 != 0 {
            return Err(ChunkError::Schema);
        }
    }
    Ok(out)
}

impl ChunkAssembler {
    pub(crate) fn new(request: PrepareRequest) -> Result<Self, ChunkError> {
        let files = request.params["files"].as_array().ok_or(ChunkError::Schema)?;
        if files.len() != 3 { return Err(ChunkError::Schema); }
        let transfer = &request.params["transfer"];
        if !exact(transfer, &["chunk_bytes", "max_chunks", "max_transfer_bytes", "manifest_bytes", "manifest_sha256"]) {
            return Err(ChunkError::Schema);
        }
        let manifest_bytes = positive(transfer, "manifest_bytes")?;
        let manifest_sha256 = text(transfer, "manifest_sha256")?;
        if !hex(manifest_sha256) || manifest_sha256 != text(&request.params, "model_manifest_sha256")? {
            return Err(ChunkError::Binding);
        }
        let mut expected = vec![Expected {
            name: "model-manifest.json".to_owned(), bytes: manifest_bytes, sha256: manifest_sha256.to_owned(),
        }];
        let mut buffers = vec![Vec::with_capacity(manifest_bytes)];
        let mut offsets = vec![0];
        let mut model_bytes = 0usize;
        for (position, file) in files.iter().enumerate() {
            let name = text(file, "name")?;
            let bytes = positive(file, "bytes")?;
            let sha256 = text(file, "sha256")?;
            let expected_name = ["tokenizer.json", "model.safetensors", "config.json"][position];
            if name != expected_name || !hex(sha256) {
                return Err(ChunkError::Schema);
            }
            model_bytes = model_bytes.checked_add(bytes).ok_or(ChunkError::Capacity)?;
            expected.push(Expected { name: name.to_owned(), bytes, sha256: sha256.to_owned() });
            buffers.push(Vec::with_capacity(bytes)); offsets.push(0);
        }
        if model_bytes != positive(&request.params, "model_input_bytes")? { return Err(ChunkError::Capacity); }
        let chunk_bytes = positive(transfer, "chunk_bytes")?;
        let max_chunks = positive(transfer, "max_chunks")?;
        let max_transfer_bytes = positive(transfer, "max_transfer_bytes")?;
        let transfer_bytes = manifest_bytes.checked_add(model_bytes).ok_or(ChunkError::Capacity)?;
        if transfer_bytes > max_transfer_bytes { return Err(ChunkError::Capacity); }
        Ok(Self { request, expected, buffers, offsets, chunk_bytes, max_chunks, max_transfer_bytes,
            model_bytes, next_sequence: 0, total: 0, finished: false })
    }

    pub(crate) fn accept_chunk(&mut self, bytes: &[u8]) -> Result<(), ChunkError> {
        if self.finished { return Err(ChunkError::Closed); }
        let value = parse_frame(bytes).map_err(|_| ChunkError::Schema)?;
        if !exact(&value, &["jsonrpc", "id", "method", "params"]) || value["jsonrpc"] != "2.0" || text(&value, "method")? != "codedb/semantic/prepare-chunk" {
            return Err(ChunkError::Protocol);
        }
        let params = &value["params"];
        let keys = ["semantic_prepare_contract", "project_identity", "binding", "provider_identity", "host_source_id", "profile", "preparation_id", "challenge_nonce", "deadline_proof", "file", "offset", "sequence", "bytes", "sha256"];
        if !exact(params, &keys) || text(params, "semantic_prepare_contract")? != "codedb-semantic-prepare-v1" { return Err(ChunkError::Schema); }
        for key in ["project_identity", "binding", "provider_identity", "host_source_id", "profile", "preparation_id", "challenge_nonce", "deadline_proof"] {
            if params[key] != self.request.params[key] { return Err(ChunkError::Binding); }
        }
        let sequence = positive(params, "sequence")?.checked_sub(1).ok_or(ChunkError::Schema)?;
        let preparation_id = self.request.params["preparation_id"].as_str().ok_or(ChunkError::Schema)?;
        if sequence != self.next_sequence || text(&value, "id")? != format!("semantic.prepare.{preparation_id}.chunk.{sequence}") { return Err(ChunkError::Protocol); }
        if sequence >= self.max_chunks { return Err(ChunkError::Capacity); }
        let name = text(params, "file")?;
        let index = self.expected.iter().position(|f| f.name == name).ok_or(ChunkError::Binding)?;
        let offset = nonnegative(params, "offset")?;
        if offset != self.offsets[index] { return Err(ChunkError::Protocol); }
        let decoded = decode64(text(params, "bytes")?)?;
        let end = offset.checked_add(decoded.len()).ok_or(ChunkError::Capacity)?;
        let transfer_end = self.total.checked_add(decoded.len()).ok_or(ChunkError::Capacity)?;
        if decoded.is_empty() || decoded.len() > self.chunk_bytes || end > self.expected[index].bytes || transfer_end > self.max_transfer_bytes { return Err(ChunkError::Capacity); }
        if !hex(text(params, "sha256")?) { return Err(ChunkError::Schema); }
        self.buffers[index].extend_from_slice(&decoded); self.offsets[index] = end; self.total = transfer_end; self.next_sequence += 1; Ok(())
    }

    pub(crate) fn commit(&mut self, bytes: &[u8]) -> Result<OwnedSemanticTransfer, ChunkError> {
        if self.finished { return Err(ChunkError::Closed); }
        let value = parse_frame(bytes).map_err(|_| ChunkError::Schema)?;
        if !exact(&value, &["jsonrpc", "id", "method", "params"]) || value["jsonrpc"] != "2.0" || text(&value, "method")? != "codedb/semantic/prepare-commit" { return Err(ChunkError::Protocol); }
        let p = &value["params"];
        let keys = ["semantic_prepare_contract", "project_identity", "binding", "provider_identity", "host_source_id", "profile", "preparation_id", "challenge_nonce", "deadline_proof", "manifest_bytes", "files", "total_bytes", "total_transfer_bytes", "chunk_count"];
        if !exact(p, &keys) || text(p, "semantic_prepare_contract")? != "codedb-semantic-prepare-v1" { return Err(ChunkError::Schema); }
        for key in ["project_identity", "binding", "provider_identity", "host_source_id", "profile", "preparation_id", "challenge_nonce", "deadline_proof"] {
            if p[key] != self.request.params[key] { return Err(ChunkError::Binding); }
        }
        let preparation_id = self.request.params["preparation_id"].as_str().ok_or(ChunkError::Schema)?;
        if text(&value, "id")? != format!("semantic.prepare.{preparation_id}.commit") { return Err(ChunkError::Protocol); }
        let expected_total = self.expected.iter().map(|item| item.bytes).try_fold(0usize, |sum, bytes| sum.checked_add(bytes)).ok_or(ChunkError::Capacity)?;
        if p["files"] != self.request.params["files"] || positive(p, "manifest_bytes")? != self.expected[0].bytes || positive(p, "total_bytes")? != self.model_bytes || positive(p, "total_transfer_bytes")? != self.total || positive(p, "chunk_count")? != self.next_sequence || self.expected.iter().zip(self.offsets.iter()).any(|(expected, actual)| expected.bytes != *actual) || self.total != expected_total { return Err(ChunkError::Capacity); }
        self.finished = true;
        let mut buffers = std::mem::take(&mut self.buffers);
        let manifest = buffers.remove(0);
        let files = self.expected.iter().skip(1).zip(buffers).map(|(expected, buffer)| (expected.name.clone(), buffer)).collect();
        Ok(OwnedSemanticTransfer { manifest, files, total_bytes: self.model_bytes, total_transfer_bytes: self.total, chunk_count: self.next_sequence })
    }
}

#[cfg(test)]
#[path="controlled_semantic_prepare_chunks_tests.rs"]
mod tests;
