use anyhow::{Result, bail};
use std::collections::HashSet;

pub struct MinishVectorStore {
    vectors: Vec<f32>,
    len: usize,
    dim: usize,
}

/// Single bounded flat store under construction. Holds at most the original
/// finite vector allocation and one caller-owned per-text encoded vector.
pub(crate) struct ControlledVectorBuilder {vectors:Vec<f32>,count:usize,dim:usize,pushed:usize}
impl ControlledVectorBuilder {
    pub(crate) fn new(count:usize,dim:usize,max_bytes:usize)->Result<Self,crate::controlled_query::QueryFailure> {
        use crate::controlled_query::QueryFailure;
        let elements=count.checked_mul(dim).ok_or(QueryFailure::Invalid)?;
        let bytes=elements.checked_mul(std::mem::size_of::<f32>()).ok_or(QueryFailure::Invalid)?;
        if dim==0||bytes>max_bytes {return Err(QueryFailure::Invalid);}
        let mut vectors=Vec::new();vectors.try_reserve_exact(elements).map_err(|_|QueryFailure::Query)?;
        if vectors.capacity().checked_mul(std::mem::size_of::<f32>()).is_none_or(|bytes|bytes>max_bytes) {return Err(QueryFailure::Invalid);}
        Ok(Self {vectors,count,dim,pushed:0})
    }
    pub(crate) fn push(&mut self,vector:&[f32],check:&mut dyn FnMut()->Result<(),crate::controlled_query::QueryFailure>)
        ->Result<(),crate::controlled_query::QueryFailure> {
        use crate::controlled_query::QueryFailure;
        check()?;
        if self.pushed>=self.count||vector.len()!=self.dim||vector.iter().any(|n|!n.is_finite()) {return Err(QueryFailure::Invalid);}
        // Match the original store normalization; reject nonfinite accumulated
        // norm rather than silently publishing an all-zero overflow result.
        let squared=vector.iter().map(|value|value*value).sum::<f32>();
        if !squared.is_finite() {return Err(QueryFailure::Invalid);}
        let norm=squared.sqrt().max(1e-6);
        self.vectors.extend(vector.iter().map(|value|value/norm));self.pushed+=1;
        check()
    }
    pub(crate) fn finish(self,check:&mut dyn FnMut()->Result<(),crate::controlled_query::QueryFailure>)
        ->Result<MinishVectorStore,crate::controlled_query::QueryFailure> {
        check()?;
        if self.pushed!=self.count {return Err(crate::controlled_query::QueryFailure::Invalid);}
        Ok(MinishVectorStore {vectors:self.vectors,len:self.count,dim:self.dim})
    }
}

impl MinishVectorStore {
    pub fn build(vectors: &[Vec<f32>], fallback_dim: usize) -> Result<Self> {
        let dim = vectors
            .iter()
            .find(|vector| !vector.is_empty())
            .map_or(fallback_dim, Vec::len)
            .max(1);
        let mut flat = Vec::with_capacity(vectors.len() * dim);
        for (id, vector) in vectors.iter().enumerate() {
            if vector.len() != dim {
                bail!(
                    "embedding dimension mismatch at vector {id}: expected {dim}, got {}",
                    vector.len()
                );
            }
            let norm = vector
                .iter()
                .map(|value| value * value)
                .sum::<f32>()
                .sqrt()
                .max(1e-6);
            flat.extend(vector.iter().map(|value| value / norm));
        }
        Ok(Self {
            vectors: flat,
            len: vectors.len(),
            dim,
        })
    }

    pub fn query(
        &self,
        query: &[f32],
        top_k: usize,
        selector: Option<&[usize]>,
    ) -> Result<Vec<(usize, f32)>> {
        if self.len == 0 || top_k == 0 {
            return Ok(Vec::new());
        }
        if query.len() != self.dim {
            bail!(
                "embedding dimension mismatch: expected {}, got {}",
                self.dim,
                query.len()
            );
        }
        let query_norm = query
            .iter()
            .map(|value| value * value)
            .sum::<f32>()
            .sqrt()
            .max(1e-6);
        let normalized_query = query
            .iter()
            .map(|value| value / query_norm)
            .collect::<Vec<_>>();
        let allowed = selector.map(|items| items.iter().copied().collect::<HashSet<_>>());
        let mut scores = Vec::new();
        for id in 0..self.len {
            if allowed
                .as_ref()
                .is_some_and(|allowed| !allowed.contains(&id))
            {
                continue;
            }
            let start = id * self.dim;
            let end = start + self.dim;
            let dot = self.vectors[start..end]
                .iter()
                .zip(normalized_query.iter())
                .map(|(left, right)| left * right)
                .sum::<f32>();
            scores.push((id, dot));
        }
        scores.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        scores.truncate(top_k.min(scores.len()));
        Ok(scores)
    }
}
