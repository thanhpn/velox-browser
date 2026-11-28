import { describe, expect, it } from 'vitest';
import { VeloxDatabase } from '../src/db/database.js';
import {
  INT8_VECTOR_BYTE_SIZE,
  computeLocalHashEmbedding256,
  cosineSimilarityInt8,
  hybridSearchRrf,
  indexPageEmbedding,
  quantizeFloat32ToInt8Blob,
} from '../src/memory/vector-rrf.js';

describe('VeloxSemanticMemory (Matryoshka Int8 260B & Hybrid RRF)', () => {
  it('quantizes 256-dim vector into exact 260-byte blob with < 0.015 cosine error', () => {
    const v1 = computeLocalHashEmbedding256('sqlite wal fts5 hybrid search memory optimization');
    const v2 = computeLocalHashEmbedding256('hybrid search sqlite fts5 vector quantization');
    const v3 = computeLocalHashEmbedding256('bún chả hà nội món ngon cuối tuần');

    const b1 = quantizeFloat32ToInt8Blob(v1);
    const b2 = quantizeFloat32ToInt8Blob(v2);
    const b3 = quantizeFloat32ToInt8Blob(v3);

    expect(b1.byteLength).toBe(INT8_VECTOR_BYTE_SIZE);

    let floatDot = 0;
    for (let i = 0; i < 256; i++) floatDot += v1[i]! * v2[i]!;
    const qCos = cosineSimilarityInt8(b1, b2);
    expect(Math.abs(floatDot - qCos)).toBeLessThan(0.015);
    expect(qCos).toBeGreaterThan(cosineSimilarityInt8(b1, b3));
  });

  it('fuses SQLite FTS5 BM25 + Int8 Cosine + Recency via Hybrid RRF (k=60)', () => {
    const db = new VeloxDatabase(':memory:');
    try {
      const p1 = db.recordPageVisit({
        url: 'https://docs.velox.local/cache',
        title: 'Prefix Cache Anthropic & DeepSeek',
        cleanExcerpt: 'Cố định thứ tự byte để giảm 80% chi phí token BYOK.',
        visitedAt: 1000,
      });
      indexPageEmbedding(db, p1.id, `${p1.title} ${p1.clean_excerpt}`, 'velox-hash-256-v1', 1000);

      const p2 = db.recordPageVisit({
        url: 'https://news.example/recipe',
        title: 'Công thức pha cà phê muối Huế',
        cleanExcerpt: 'Cà phê phin đậm đà kết hợp kem mặn.',
        visitedAt: 2000,
      });
      indexPageEmbedding(db, p2.id, `${p2.title} ${p2.clean_excerpt}`, 'velox-hash-256-v1', 2000);

      const hits = hybridSearchRrf(db, 'giảm chi phí token Prefix Cache', 5);
      expect(hits[0]?.pageId).toBe(p1.id);
      expect(hits[0]?.bm25Rank).toBe(1);
    } finally {
      db.close();
    }
  });
});
