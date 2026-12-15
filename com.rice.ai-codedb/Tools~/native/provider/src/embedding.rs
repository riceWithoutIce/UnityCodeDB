use anyhow::{Context, Result};
use model2vec_rs::model::StaticModel;
use std::path::Path;

pub struct MinishEmbeddingModel {
    model: StaticModel,
}

impl MinishEmbeddingModel {
    /// Caller owns and validates all three fixed-file byte buffers and their
    /// SHA/format/budgets before this pure memory decode. No path or model ID
    /// reaches from_pretrained, hub cache discovery or a network code path.
    pub(crate) fn from_controlled_bytes(tokenizer:&[u8],model:&[u8],config:&[u8])->Result<Self> {
        Ok(Self {model:StaticModel::from_bytes(tokenizer,model,config,None)?})
    }
    /// Synthetic two-token/two-dimension model for ownership tests only. No
    /// filesystem, model download, real profile or production loader is used.
    #[cfg(test)]
    pub(crate) fn semantic_test_model()->Self {
        let tokenizer=br#"{"version":"1.0","truncation":null,"padding":null,"added_tokens":[],"normalizer":null,"pre_tokenizer":null,"post_processor":null,"decoder":null,"model":{"type":"WordLevel","vocab":{"[UNK]":0,"needle":1},"unk_token":"[UNK]"}}"#;
        let mut header=br#"{"embeddings":{"dtype":"F32","shape":[2,2],"data_offsets":[0,16]}}"#.to_vec();
        while header.len()%8!=0 {header.push(b' ');}
        let mut tensors=(header.len() as u64).to_le_bytes().to_vec();
        tensors.extend(header);
        for value in [1.0f32,0.0,0.0,1.0] {tensors.extend(value.to_le_bytes());}
        Self {model:StaticModel::from_bytes(tokenizer,&tensors,br#"{"normalize":true}"#,None).expect("synthetic in-memory model")}
    }
    pub fn load(model_id: &str) -> Result<Self> {
        let model = StaticModel::from_pretrained(model_id, None, None, None)
            .with_context(|| format!("failed to load Model2Vec model: {model_id}"))?;
        Ok(Self { model })
    }

    pub fn load_local(path: &Path) -> Result<Self> {
        let display = path.display().to_string();
        let model = StaticModel::from_pretrained(path, None, None, None)
            .with_context(|| format!("failed to load local Model2Vec model: {display}"))?;
        Ok(Self { model })
    }

    pub fn encode(&self, texts: &[String]) -> Vec<Vec<f32>> {
        self.model.encode(texts)
    }

    pub fn encode_one(&self, text: &str) -> Vec<f32> {
        self.model.encode_single(text)
    }
}
