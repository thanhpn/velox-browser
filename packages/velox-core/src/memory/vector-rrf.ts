import type { VeloxDatabase } from '../db/database.js';

export const EMBEDDING_DIMS = 256;
export const INT8_VECTOR_BYTE_SIZE = 4 + EMBEDDING_DIMS; // 260 bytes

export interface HybridSearchHit {
  pageId: string;
  url: string;
  title: string;
  cleanExcerpt: string;
  rrfScore: number;
  vectorCosine: number;
  bm25Rank: number | null;
}

/**
 * Deterministic 256-dim L2-normalized feature-hash embedding so local Ambient RAG
 * works offline immediately even without external Ollama embedding daemon.
 */
export function computeLocalHashEmbedding256(text: string): Float32Array {
  const vec = new Float32Array(EMBEDDING_DIMS);
  const normalized = text.toLowerCase().normalize('NFC');
  const words = normalized.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);

  const addFeature = (token: string, weight: number): void => {
    let h = 2166136261;
    let signH = 0x811c9dc5;
    for (let i = 0; i < token.length; i++) {
      const code = token.charCodeAt(i);
      h = Math.imul(h ^ code, 16777619);
      signH = Math.imul(signH ^ (code * 31), 16777619);
    }
    const bucket = (h >>> 0) % EMBEDDING_DIMS;
    const sign = (signH & 1) === 0 ? 1 : -1;
    vec[bucket] = (vec[bucket] ?? 0) + sign * weight;
  };

  for (const w of words) {
    addFeature(w, 1.5);
    for (let i = 0; i + 3 <= w.length; i++) {
      addFeature(w.slice(i, i + 3), 0.7);
    }
  }

  let normSq = 0;
  for (let i = 0; i < EMBEDDING_DIMS; i++) {
    const v = vec[i]!;
    normSq += v * v;
  }
  const invNorm = normSq > 0 ? 1 / Math.sqrt(normSq) : 0;
  if (invNorm > 0) {
    for (let i = 0; i < EMBEDDING_DIMS; i++) {
      vec[i] = vec[i]! * invNorm;
    }
  }
  return vec;
}

/**
 * Matryoshka Int8 Symmetric Scalar Quantization: 260 bytes fixed payload:
 * [0..3] float32 LE scale = maxAbs / 127, [4..259] int8[256].
 */
export function quantizeFloat32ToInt8Blob(vec: Float32Array): Uint8Array {
  if (vec.length !== EMBEDDING_DIMS) {
    throw new Error(`Expected ${EMBEDDING_DIMS}-dim vector, got ${vec.length}`);
  }
  let maxAbs = 0;
  for (let i = 0; i < EMBEDDING_DIMS; i++) {
    const abs = Math.abs(vec[i]!);
    if (abs > maxAbs) maxAbs = abs;
  }
  const scale = maxAbs > 0 ? maxAbs / 127 : 1;
  const out = new Uint8Array(INT8_VECTOR_BYTE_SIZE);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setFloat32(0, scale, true);

  for (let i = 0; i < EMBEDDING_DIMS; i++) {
    const q = Math.max(-127, Math.min(127, Math.round(vec[i]! / scale)));
    out[4 + i] = q & 0xff;
  }
  return out;
}

export function cosineSimilarityInt8(blobA: Uint8Array, blobB: Uint8Array): number {
  if (blobA.byteLength !== INT8_VECTOR_BYTE_SIZE || blobB.byteLength !== INT8_VECTOR_BYTE_SIZE) {
    throw new Error(`Expected ${INT8_VECTOR_BYTE_SIZE}-byte Int8 vector blob`);
  }
  let dot = 0;
  let normASq = 0;
  let normBSq = 0;
  for (let i = 4; i < INT8_VECTOR_BYTE_SIZE; i++) {
    const a = (blobA[i]! << 24) >> 24;
    const b = (blobB[i]! << 24) >> 24;
    dot += a * b;
    normASq += a * a;
    normBSq += b * b;
  }
  if (normASq === 0 || normBSq === 0) return 0;
  return dot / Math.sqrt(normASq * normBSq);
}

/**
 * Indexes a page into semantic_embeddings (Int8 260-byte blob) and executes Hybrid RRF (k=60).
 */
export function indexPageEmbedding(
  db: VeloxDatabase,
  pageId: string,
  textForEmbedding: string,
  modelId = 'velox-hash-256-v1',
  now = Date.now(),
): void {
  const vec = computeLocalHashEmbedding256(textForEmbedding);
  const blob = quantizeFloat32ToInt8Blob(vec);
  db.raw
    .prepare(
      `INSERT INTO semantic_embeddings (page_id, model_id, dims, quantization, vector_blob, norm, byte_size, last_accessed_at, created_at)
       VALUES (?1, ?2, ?3, 'i8', ?4, 1.0, ?5, ?6, ?6)
       ON CONFLICT(page_id) DO UPDATE SET
         model_id = excluded.model_id,
         vector_blob = excluded.vector_blob,
         byte_size = excluded.byte_size,
         last_accessed_at = excluded.last_accessed_at`,
    )
    .run(pageId, modelId, EMBEDDING_DIMS, blob, blob.byteLength, now);
}

export function hybridSearchRrf(db: VeloxDatabase, query: string, limit = 8): HybridSearchHit[] {
  const K = 60;
  const ftsResults = db.searchHistoryFts(query, 50);
  const bm25RankByPage = new Map<string, number>();
  ftsResults.forEach((row, idx) => bm25RankByPage.set(row.page_id, idx + 1));

  const queryBlob = quantizeFloat32ToInt8Blob(computeLocalHashEmbedding256(query));
  const pages = db.raw
    .prepare(
      `SELECT p.id, p.url, p.title, p.clean_excerpt, p.last_visited_at, e.vector_blob
       FROM history_pages p
       LEFT JOIN semantic_embeddings e ON e.page_id = p.id
       WHERE p.deleted_at IS NULL
       ORDER BY p.last_visited_at DESC
       LIMIT 500`,
    )
    .all() as Array<{
    id: string;
    url: string;
    title: string;
    clean_excerpt: string;
    last_visited_at: number;
    vector_blob: Uint8Array | null;
  }>;

  if (pages.length === 0) return [];

  const scoredVec = pages
    .map((row) => ({
      row,
      cosine: row.vector_blob ? cosineSimilarityInt8(queryBlob, row.vector_blob) : 0,
    }))
    .sort((a, b) => b.cosine - a.cosine);

  const vecRankByPage = new Map<string, number>();
  scoredVec.forEach((item, idx) => vecRankByPage.set(item.row.id, idx + 1));

  const recencySorted = [...pages].sort((a, b) => b.last_visited_at - a.last_visited_at);
  const recencyRankByPage = new Map<string, number>();
  recencySorted.forEach((row, idx) => recencyRankByPage.set(row.id, idx + 1));

  const hits: HybridSearchHit[] = scoredVec.map(({ row, cosine }) => {
    const rBm25 = bm25RankByPage.get(row.id) ?? 999;
    const rVec = vecRankByPage.get(row.id) ?? 999;
    const rRec = recencyRankByPage.get(row.id) ?? 999;
    const rrfScore = 0.45 / (K + rBm25) + 0.45 / (K + rVec) + 0.1 / (K + rRec);
    return {
      pageId: row.id,
      url: row.url,
      title: row.title,
      cleanExcerpt: row.clean_excerpt,
      rrfScore,
      vectorCosine: cosine,
      bm25Rank: bm25RankByPage.get(row.id) ?? null,
    };
  });

  return hits.sort((a, b) => b.rrfScore - a.rrfScore).slice(0, limit);
}
