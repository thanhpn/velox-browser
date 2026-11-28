import { describe, expect, it } from 'vitest';
import { VeloxDatabase } from '../src/db/database.js';
import { ChronoGitEngine, fastCdcChunk, myersDiffLines } from '../src/chrono/chronogit.js';

describe('ChronoGitEngine (FastCDC + CAS + Myers Diff + Session Branching)', () => {
  it('reuses identical FastCDC chunks across 96KB edits and deduplicates CAS snapshots', () => {
    const base = Buffer.alloc(96 * 1024);
    for (let i = 0; i < base.length; i++) base[i] = (i * 17 + 3) & 0xff;
    const edited = Buffer.from(base);
    edited[80_000] ^= 0xff; // Single byte change near end

    const chunksA = fastCdcChunk(base);
    const chunksB = fastCdcChunk(edited);
    expect(chunksA.length).toBeGreaterThan(2);
    expect(chunksA[0]?.hash).toBe(chunksB[0]?.hash); // Unmodified prefix chunk reused verbatim
  });

  it('captures CAS snapshots with 0-byte duplicates and produces accurate Myers Diff hunks', () => {
    const db = new VeloxDatabase(':memory:');
    try {
      const page = db.recordPageVisit({
        url: 'https://cloud.example/pricing',
        title: 'Bảng giá Cloud',
        cleanExcerpt: 'Starter $19',
      });
      const chrono = new ChronoGitEngine(db);

      const s1 = chrono.captureSnapshot({
        pageId: page.id,
        url: page.url,
        textContent: 'Starter: $19/tháng\nPro: $49/tháng\nAPI: Bao gồm',
        capturedAt: 1000,
      });
      expect(s1.deduplicated).toBe(false);
      expect(s1.storedBytes).toBeGreaterThan(0);

      const sDup = chrono.captureSnapshot({
        pageId: page.id,
        url: page.url,
        textContent: 'Starter: $19/tháng\nPro: $49/tháng\nAPI: Bao gồm',
        capturedAt: 2000,
      });
      expect(sDup.deduplicated).toBe(true);
      expect(sDup.storedBytes).toBe(0);
      expect(chrono.readSnapshotText(sDup.snapshotId)).toContain('Pro: $49/tháng');

      const s2 = chrono.captureSnapshot({
        pageId: page.id,
        url: page.url,
        textContent: 'Starter: $19/tháng\nPro: $69/tháng\nAPI: Bao gồm',
        capturedAt: 3000,
      });
      const diff = chrono.diffSnapshots(s1.snapshotId, s2.snapshotId);
      expect(diff).toEqual([
        { kind: 'equal', text: 'Starter: $19/tháng' },
        { kind: 'remove', text: 'Pro: $49/tháng' },
        { kind: 'add', text: 'Pro: $69/tháng' },
        { kind: 'equal', text: 'API: Bao gồm' },
      ]);
      expect(myersDiffLines('A', 'B').some((l) => l.kind === 'add')).toBe(true);
    } finally {
      db.close();
    }
  });

  it('creates, merges and discards session branches in DAG', () => {
    const db = new VeloxDatabase(':memory:');
    try {
      db.upsertSpace({
        id: 'sp_res',
        name: 'Research',
        icon: 'book',
        persona: 'research',
        accent_token: '--accent',
        session_partition: 'persist:space-res',
        keep_alive: 0,
        sort_order: 0,
        hlc_ts: '1:0:a',
        updated_at: 10,
        deleted_at: null,
      });
      const chrono = new ChronoGitEngine(db);
      const mainBr = chrono.createBranch({
        spaceId: 'sp_res',
        branchName: 'main',
        tabs: [{ url: 'https://arxiv.org/abs/1', title: 'Paper 1' }],
      });
      const expBr = chrono.createBranch({
        spaceId: 'sp_res',
        branchName: 'compare-benchmarks',
        parentBranchId: mainBr.id,
        tabs: [
          { url: 'https://arxiv.org/abs/1', title: 'Paper 1' },
          { url: 'https://arxiv.org/abs/2', title: 'Paper 2' },
        ],
      });
      const mergedTabs = chrono.mergeBranch(expBr.id);
      expect(mergedTabs).toHaveLength(2);
      const throwaway = chrono.createBranch({
        spaceId: 'sp_res',
        branchName: 'tmp',
        parentBranchId: mainBr.id,
        tabs: [],
      });
      chrono.discardBranch(throwaway.id);
      expect(chrono.listBranches('sp_res').find((b) => b.id === throwaway.id)?.status).toBe('discarded');
    } finally {
      db.close();
    }
  });
});
