use std::collections::HashMap;

use rusqlite::params;
use serde::Serialize;

use crate::db::VeloxDatabase;
use crate::error::VeloxError;

pub const EMBEDDING_DIMS: usize = 256;
pub const INT8_VECTOR_BYTE_SIZE: usize = 4 + EMBEDDING_DIMS; // 260 bytes fixed

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HybridSearchHit {
    pub page_id: String,
    pub url: String,
    pub title: String,
    pub clean_excerpt: String,
    pub rrf_score: f64,
    pub vector_cosine: f64,
    pub bm25_rank: Option<usize>,
}

fn fnv_hash_weight(token: &str, vec: &mut [f32; EMBEDDING_DIMS], weight: f32) {
    let mut h = 2166136261u32;
    let mut sign_h = 0x811c_9dc5u32;
    for ch in token.chars() {
        let code = ch as u32;
        h = (h ^ code).wrapping_mul(16777619);
        sign_h = (sign_h ^ code.wrapping_mul(31)).wrapping_mul(16777619);
    }
    let bucket = (h as usize) % EMBEDDING_DIMS;
    let sign = if (sign_h & 1) == 0 { 1.0 } else { -1.0 };
    vec[bucket] += sign * weight;
}

/// Deterministic 256-dim L2-normalized word + 3-gram feature hash embedding.
pub fn compute_local_hash_embedding_256(text: &str) -> [f32; EMBEDDING_DIMS] {
    let mut vec = [0.0f32; EMBEDDING_DIMS];
    let lower = text.to_lowercase();
    for word in lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 2)
    {
        fnv_hash_weight(word, &mut vec, 1.5);
        let chars: Vec<char> = word.chars().collect();
        for win in chars.windows(3) {
            let tri: String = win.iter().collect();
            fnv_hash_weight(&tri, &mut vec, 0.7);
        }
    }

    let norm_sq: f32 = vec.iter().map(|v| v * v).sum();
    if norm_sq > 0.0 {
        let inv = 1.0 / norm_sq.sqrt();
        for v in &mut vec {
            *v *= inv;
        }
    }
    vec
}

/// Matryoshka Int8 Symmetric Scalar Quantizer: [0..4] f32 LE scale, [4..260] i8[256].
pub fn quantize_f32_to_int8_blob(vec: &[f32; EMBEDDING_DIMS]) -> [u8; INT8_VECTOR_BYTE_SIZE] {
    let max_abs = vec.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    let scale = if max_abs > 0.0 { max_abs / 127.0 } else { 1.0 };
    let mut out = [0u8; INT8_VECTOR_BYTE_SIZE];
    out[..4].copy_from_slice(&scale.to_le_bytes());
    for (i, &v) in vec.iter().enumerate() {
        let q = (v / scale).round().clamp(-127.0, 127.0) as i8;
        out[4 + i] = q as u8;
    }
    out
}

/// Integer dot-product cosine similarity auto-vectorizable on ARM64 NEON & x86 AVX2.
pub fn cosine_similarity_int8(a: &[u8], b: &[u8]) -> f64 {
    if a.len() != INT8_VECTOR_BYTE_SIZE || b.len() != INT8_VECTOR_BYTE_SIZE {
        return 0.0;
    }
    let mut dot = 0i32;
    let mut norm_a = 0i32;
    let mut norm_b = 0i32;
    for i in 4..INT8_VECTOR_BYTE_SIZE {
        let va = i32::from(a[i] as i8);
        let vb = i32::from(b[i] as i8);
        dot += va * vb;
        norm_a += va * va;
        norm_b += vb * vb;
    }
    if norm_a == 0 || norm_b == 0 {
        return 0.0;
    }
    f64::from(dot) / (f64::from(norm_a) * f64::from(norm_b)).sqrt()
}

pub fn index_page_embedding(
    db: &VeloxDatabase,
    page_id: &str,
    text: &str,
    model_id: &str,
    now_ms: i64,
) -> Result<(), VeloxError> {
    let vec = compute_local_hash_embedding_256(text);
    let blob = quantize_f32_to_int8_blob(&vec);
    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO semantic_embeddings (page_id,model_id,dims,quantization,vector_blob,norm,byte_size,last_accessed_at,created_at)
             VALUES (?1,?2,?3,'i8',?4,1.0,?5,?6,?6)
             ON CONFLICT(page_id) DO UPDATE SET
               model_id=excluded.model_id, vector_blob=excluded.vector_blob, byte_size=excluded.byte_size, last_accessed_at=excluded.last_accessed_at",
            params![page_id, model_id, EMBEDDING_DIMS as i64, blob.as_slice(), blob.len() as i64, now_ms],
        )
        .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
        Ok(())
    })
}

pub fn hybrid_search_rrf(
    db: &VeloxDatabase,
    query: &str,
    limit: usize,
) -> Result<Vec<HybridSearchHit>, VeloxError> {
    const K: f64 = 60.0;
    let fts_hits = db.search_history_fts(query, 50)?;
    let mut bm25_rank = HashMap::new();
    for (idx, (pid, _, _, _)) in fts_hits.iter().enumerate() {
        bm25_rank.insert(pid.clone(), idx + 1);
    }

    let query_blob = quantize_f32_to_int8_blob(&compute_local_hash_embedding_256(query));
    let rows: Vec<(String, String, String, String, i64, Option<Vec<u8>>)> = db.with_conn(|conn| {
        let mut stmt = conn
            .prepare("SELECT p.id,p.url,p.title,p.clean_excerpt,p.last_visited_at,e.vector_blob FROM history_pages p LEFT JOIN semantic_embeddings e ON e.page_id=p.id WHERE p.deleted_at IS NULL ORDER BY p.last_visited_at DESC LIMIT 500")
            .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
        let mapped = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
            .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
        mapped
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))
    })?;

    if rows.is_empty() {
        return Ok(Vec::new());
    }

    let mut vec_scored: Vec<(usize, f64)> = rows
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let cos = r
                .5
                .as_ref()
                .map(|b| cosine_similarity_int8(&query_blob, b))
                .unwrap_or(0.0);
            (i, cos)
        })
        .collect();
    vec_scored.sort_by(|a, b| b.1.total_cmp(&a.1));

    let mut vec_rank = vec![999usize; rows.len()];
    for (rank_idx, &(row_idx, _)) in vec_scored.iter().enumerate() {
        vec_rank[row_idx] = rank_idx + 1;
    }

    let mut recency_idx: Vec<usize> = (0..rows.len()).collect();
    recency_idx.sort_by(|&a, &b| rows[b].4.cmp(&rows[a].4));
    let mut rec_rank = vec![999usize; rows.len()];
    for (r_idx, &row_idx) in recency_idx.iter().enumerate() {
        rec_rank[row_idx] = r_idx + 1;
    }

    let mut out: Vec<HybridSearchHit> = vec_scored
        .into_iter()
        .map(|(idx, cos)| {
            let row = &rows[idx];
            let r_bm25 = bm25_rank.get(&row.0).copied().unwrap_or(999);
            let r_vec = vec_rank[idx];
            let r_rec = rec_rank[idx];
            let score = 0.45 / (K + r_bm25 as f64) + 0.45 / (K + r_vec as f64) + 0.10 / (K + r_rec as f64);
            HybridSearchHit {
                page_id: row.0.clone(),
                url: row.1.clone(),
                title: row.2.clone(),
                clean_excerpt: row.3.clone(),
                rrf_score: score,
                vector_cosine: cos,
                bm25_rank: bm25_rank.get(&row.0).copied(),
            }
        })
        .collect();
    out.sort_by(|a, b| b.rrf_score.total_cmp(&a.rrf_score));
    out.truncate(limit);
    Ok(out)
}
