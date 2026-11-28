import { createHash, randomUUID } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import type { VeloxDatabase } from '../db/database.js';

export interface DiffHunkLine {
  kind: 'equal' | 'add' | 'remove';
  text: string;
}

export interface SessionBranchTabItem {
  url: string;
  title: string;
  scrollY?: number;
}

export interface SessionBranchRecord {
  id: string;
  space_id: string;
  parent_branch_id: string | null;
  branch_name: string;
  status: 'active' | 'merged' | 'discarded';
  tabs: SessionBranchTabItem[];
  created_at: number;
  updated_at: number;
}

/**
 * FastCDC-inspired Content-Defined Chunking (min 2 KB, avg 8 KB, max 32 KB)
 * using a fast Gear rolling hash table.
 */
const GEAR_TABLE = new Uint32Array(256);
{
  let seed = 0x243f6a88;
  for (let i = 0; i < 256; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    GEAR_TABLE[i] = seed;
  }
}

export function fastCdcChunk(data: Uint8Array): Array<{ hash: string; bytes: Uint8Array }> {
  const MIN_SIZE = 2048;
  const AVG_MASK = 0x1fff; // ~1 in 8192 boundary expectation
  const MAX_SIZE = 32768;

  const chunks: Array<{ hash: string; bytes: Uint8Array }> = [];
  let start = 0;
  while (start < data.length) {
    let end = Math.min(data.length, start + MIN_SIZE);
    let rolling = 0;
    while (end < data.length && end - start < MAX_SIZE) {
      rolling = ((rolling << 1) + GEAR_TABLE[data[end]!]!) >>> 0;
      end += 1;
      if ((rolling & AVG_MASK) === 0) break;
    }
    const slice = data.subarray(start, end);
    const hash = createHash('sha256').update(slice).digest('hex');
    chunks.push({ hash, bytes: slice });
    start = end;
  }
  return chunks;
}

/**
 * Myers O((N+M)D) line diff for readable ChronoGit change inspection.
 */
export function myersDiffLines(oldText: string, newText: string): DiffHunkLine[] {
  const a = oldText.length === 0 ? [] : oldText.split(/\r?\n/);
  const b = newText.length === 0 ? [] : newText.split(/\r?\n/);
  const n = a.length;
  const m = b.length;
  const max = n + m;
  if (max === 0) return [];

  const offset = max;
  const v = new Int32Array(2 * max + 1);
  v.fill(-1);
  v[offset + 1] = 0;
  const trace: Int32Array[] = [];

  for (let d = 0; d <= max; d++) {
    trace.push(new Int32Array(v));
    for (let k = -d; k <= d; k += 2) {
      const idx = offset + k;
      let x: number;
      if (k === -d || (k !== d && v[idx - 1]! < v[idx + 1]!)) {
        x = v[idx + 1]!;
      } else {
        x = v[idx - 1]! + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[idx] = x;
      if (x >= n && y >= m) {
        return backtrackMyers(a, b, trace, d, offset);
      }
    }
  }
  return backtrackMyers(a, b, trace, max, offset);
}

function backtrackMyers(
  a: string[],
  b: string[],
  trace: Int32Array[],
  finalD: number,
  offset: number,
): DiffHunkLine[] {
  const out: DiffHunkLine[] = [];
  let x = a.length;
  let y = b.length;

  for (let d = finalD; d > 0; d--) {
    const v = trace[d]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? k + 1 : k - 1;
    const prevX = v[offset + prevK]!;
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      out.push({ kind: 'equal', text: a[x - 1]! });
      x -= 1;
      y -= 1;
    }

    if (x === prevX) {
      out.push({ kind: 'add', text: b[y - 1]! });
      y -= 1;
    } else {
      out.push({ kind: 'remove', text: a[x - 1]! });
      x -= 1;
    }
  }

  while (x > 0 && y > 0) {
    out.push({ kind: 'equal', text: a[x - 1]! });
    x -= 1;
    y -= 1;
  }

  return out.reverse();
}

export class ChronoGitEngine {
  constructor(private readonly db: VeloxDatabase) {}

  captureSnapshot(input: {
    pageId: string;
    url: string;
    textContent: string;
    kind?: 'text_cas' | 'dom_cas';
    capturedAt?: number;
  }): { snapshotId: string; digest: string; deduplicated: boolean; storedBytes: number } {
    const digest = createHash('sha256').update(input.textContent, 'utf8').digest('hex');
    const existing = this.db.raw
      .prepare('SELECT id, byte_size FROM chrono_snapshots WHERE content_blake3 = ?1 LIMIT 1')
      .get(digest) as { id: string; byte_size: number } | undefined;

    const snapshotId = `snap_${randomUUID()}`;
    const capturedAt = input.capturedAt ?? Date.now();
    const kind = input.kind ?? 'text_cas';

    if (existing) {
      // CAS hit: store zero duplicate blob bytes while preserving timestamp pointer
      this.db.raw
        .prepare(
          `INSERT INTO chrono_snapshots (id, page_id, url, snapshot_kind, content_blake3, compressed_blob, byte_size, captured_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7)`,
        )
        .run(snapshotId, input.pageId, input.url, kind, digest, Buffer.alloc(0), capturedAt);
      return { snapshotId, digest, deduplicated: true, storedBytes: 0 };
    }

    const compressed = deflateSync(Buffer.from(input.textContent, 'utf8'), { level: 6 });
    this.db.raw
      .prepare(
        `INSERT INTO chrono_snapshots (id, page_id, url, snapshot_kind, content_blake3, compressed_blob, byte_size, captured_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      )
      .run(snapshotId, input.pageId, input.url, kind, digest, compressed, compressed.byteLength, capturedAt);

    return { snapshotId, digest, deduplicated: false, storedBytes: compressed.byteLength };
  }

  readSnapshotText(snapshotId: string): string {
    const row = this.db.raw
      .prepare('SELECT content_blake3, compressed_blob, byte_size FROM chrono_snapshots WHERE id = ?1')
      .get(snapshotId) as
      | { content_blake3: string; compressed_blob: Uint8Array; byte_size: number }
      | undefined;

    if (!row) throw new Error(`Snapshot not found: ${snapshotId}`);
    if (row.byte_size > 0 && row.compressed_blob.byteLength > 0) {
      return inflateSync(row.compressed_blob).toString('utf8');
    }

    const canonical = this.db.raw
      .prepare(
        'SELECT compressed_blob FROM chrono_snapshots WHERE content_blake3 = ?1 AND byte_size > 0 LIMIT 1',
      )
      .get(row.content_blake3) as { compressed_blob: Uint8Array } | undefined;

    if (!canonical) {
      throw new Error(`CAS payload missing for digest ${row.content_blake3}`);
    }
    return inflateSync(canonical.compressed_blob).toString('utf8');
  }

  listSnapshotsByUrl(url: string): Array<{ id: string; content_blake3: string; byte_size: number; captured_at: number }> {
    return this.db.raw
      .prepare('SELECT id, content_blake3, byte_size, captured_at FROM chrono_snapshots WHERE url = ?1 ORDER BY captured_at DESC')
      .all(url) as Array<{ id: string; content_blake3: string; byte_size: number; captured_at: number }>;
  }

  diffSnapshots(olderSnapshotId: string, newerSnapshotId: string): DiffHunkLine[] {
    const oldText = this.readSnapshotText(olderSnapshotId);
    const newText = this.readSnapshotText(newerSnapshotId);
    return myersDiffLines(oldText, newText);
  }

  // --- Session Branching DAG ----------------------------------------------
  createBranch(input: {
    spaceId: string;
    branchName: string;
    parentBranchId?: string | null;
    tabs: SessionBranchTabItem[];
    now?: number;
  }): SessionBranchRecord {
    const id = `br_${randomUUID()}`;
    const now = input.now ?? Date.now();
    this.db.raw
      .prepare(
        `INSERT INTO session_branches (id, space_id, parent_branch_id, branch_name, status, tabs_manifest_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?6, ?6)`,
      )
      .run(id, input.spaceId, input.parentBranchId ?? null, input.branchName, JSON.stringify(input.tabs), now);
    return {
      id,
      space_id: input.spaceId,
      parent_branch_id: input.parentBranchId ?? null,
      branch_name: input.branchName,
      status: 'active',
      tabs: input.tabs,
      created_at: now,
      updated_at: now,
    };
  }

  listBranches(spaceId: string): SessionBranchRecord[] {
    const rows = this.db.raw
      .prepare('SELECT * FROM session_branches WHERE space_id = ?1 ORDER BY updated_at DESC')
      .all(spaceId) as Array<{
      id: string;
      space_id: string;
      parent_branch_id: string | null;
      branch_name: string;
      status: 'active' | 'merged' | 'discarded';
      tabs_manifest_json: string;
      created_at: number;
      updated_at: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      space_id: r.space_id,
      parent_branch_id: r.parent_branch_id,
      branch_name: r.branch_name,
      status: r.status,
      tabs: JSON.parse(r.tabs_manifest_json) as SessionBranchTabItem[],
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));
  }

  mergeBranch(branchId: string, now = Date.now()): SessionBranchTabItem[] {
    const row = this.db.raw
      .prepare('SELECT * FROM session_branches WHERE id = ?1')
      .get(branchId) as { id: string; parent_branch_id: string | null; tabs_manifest_json: string } | undefined;
    if (!row) throw new Error(`Branch not found: ${branchId}`);

    const branchTabs = JSON.parse(row.tabs_manifest_json) as SessionBranchTabItem[];
    this.db.raw
      .prepare("UPDATE session_branches SET status = 'merged', updated_at = ?2 WHERE id = ?1")
      .run(branchId, now);

    if (row.parent_branch_id) {
      const parent = this.db.raw
        .prepare('SELECT tabs_manifest_json FROM session_branches WHERE id = ?1')
        .get(row.parent_branch_id) as { tabs_manifest_json: string } | undefined;
      if (parent) {
        const parentTabs = JSON.parse(parent.tabs_manifest_json) as SessionBranchTabItem[];
        const seenUrls = new Set(parentTabs.map((t) => t.url));
        const merged = [...parentTabs, ...branchTabs.filter((t) => !seenUrls.has(t.url))];
        this.db.raw
          .prepare('UPDATE session_branches SET tabs_manifest_json = ?2, updated_at = ?3 WHERE id = ?1')
          .run(row.parent_branch_id, JSON.stringify(merged), now);
        return merged;
      }
    }
    return branchTabs;
  }

  discardBranch(branchId: string, now = Date.now()): void {
    this.db.raw
      .prepare("UPDATE session_branches SET status = 'discarded', updated_at = ?2 WHERE id = ?1")
      .run(branchId, now);
  }
}
