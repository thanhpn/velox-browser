export interface HeadingSection {
  heading: string;
  body: string;
  score: number;
}

export interface PrunedContextResult {
  prunedText: string;
  originalBytes: number;
  prunedBytes: number;
  reductionRatio: number;
  keptFullSections: number;
  totalSections: number;
}

export interface TabContextSlice {
  tabId: string;
  url: string;
  title: string;
  cleanText: string;
}

function tokenizeWords(input: string): string[] {
  return input
    .toLowerCase()
    .normalize('NFC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2);
}

/**
 * 3-Tier Heading-Chunk BM25 Pruner (docs/09 §4.1):
 * Splits document by H1..H3 headings, scores sections with BM25 against query,
 * preserves Top-K sections verbatim and compresses remaining sections to 1-line outline.
 */
export function pruneContextHeadingBm25(
  cleanMarkdown: string,
  query: string,
  options: { maxOutputChars?: number; topKSections?: number } = {},
): PrunedContextResult {
  const maxOutputChars = options.maxOutputChars ?? 4200;
  const topKSections = options.topKSections ?? 3;
  const originalBytes = Buffer.byteLength(cleanMarkdown, 'utf8');

  const lines = cleanMarkdown.split(/\r?\n/);
  const rawSections: Array<{ heading: string; bodyLines: string[] }> = [];
  let current: { heading: string; bodyLines: string[] } = { heading: 'Tổng quan', bodyLines: [] };

  for (const line of lines) {
    if (/^#{1,3}\s+/.test(line.trim())) {
      if (current.bodyLines.length > 0 || rawSections.length > 0) {
        rawSections.push(current);
      }
      current = { heading: line.trim(), bodyLines: [] };
    } else if (line.trim().length > 0) {
      current.bodyLines.push(line.trim());
    }
  }
  if (current.bodyLines.length > 0 || rawSections.length === 0) {
    rawSections.push(current);
  }

  const queryTerms = Array.from(new Set(tokenizeWords(query)));
  const docTokensList = rawSections.map((s) => tokenizeWords(`${s.heading} ${s.bodyLines.join(' ')}`));
  const avgDocLen =
    docTokensList.reduce((acc, list) => acc + list.length, 0) / Math.max(1, docTokensList.length);
  const k1 = 1.5;
  const b = 0.75;

  const scored: Array<HeadingSection & { index: number }> = rawSections.map((sec, idx) => {
    const tokens = docTokensList[idx]!;
    const tf = new Map<string, number>();
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);

    let score = 0;
    for (const qTerm of queryTerms) {
      const f = tf.get(qTerm) ?? 0;
      if (f === 0) continue;
      const df = docTokensList.filter((doc) => doc.includes(qTerm)).length;
      const idf = Math.log(1 + (rawSections.length - df + 0.5) / (df + 0.5));
      const num = f * (k1 + 1);
      const den = f + k1 * (1 - b + b * (tokens.length / Math.max(1, avgDocLen)));
      score += idf * (num / den);
    }

    return {
      index: idx,
      heading: sec.heading,
      body: sec.bodyLines.join('\n'),
      score,
    };
  });

  const rankedIndices = new Set(
    [...scored]
      .sort((a, bScore) => bScore.score - a.score || a.index - bScore.index)
      .slice(0, topKSections)
      .map((s) => s.index),
  );

  const assembled: string[] = [];
  let currentChars = 0;

  for (const sec of scored) {
    const isFull = rankedIndices.has(sec.index);
    const firstSentence = sec.body.split(/(?<=[.!?])\s+/)[0]?.slice(0, 140) ?? '';
    const block = isFull
      ? `${sec.heading}\n${sec.body}`
      : `${sec.heading} — [Tóm tắt: ${firstSentence}]`;
    if (currentChars + block.length + 2 > maxOutputChars && assembled.length > 0) {
      const compactLine = `${sec.heading} — [Đã rút gọn]`;
      if (currentChars + compactLine.length + 2 <= maxOutputChars) {
        assembled.push(compactLine);
        currentChars += compactLine.length + 2;
      }
      continue;
    }
    assembled.push(block);
    currentChars += block.length + 2;
  }

  const prunedText = assembled.join('\n\n').slice(0, maxOutputChars);
  const prunedBytes = Buffer.byteLength(prunedText, 'utf8');
  const reductionRatio =
    originalBytes > 0 ? Math.max(0, 1 - prunedBytes / originalBytes) : 0;

  return {
    prunedText,
    originalBytes,
    prunedBytes,
    reductionRatio,
    keptFullSections: rankedIndices.size,
    totalSections: scored.length,
  };
}

/**
 * Canonical Byte-Identical Prefix Cache Builder (docs/09 §4.2):
 * Always locks order: [System + Persona] -> [Sorted Tab Contexts by tabId] -> [User Query]
 * so Cloud KV/Prompt Prefix Cache reaches 75-90% hits on follow-up turns.
 */
export function buildCanonicalCachedPrefix(input: {
  personaSystemPrompt: string;
  tabs: TabContextSlice[];
  queryForPruning: string;
}): { systemPrefix: string; orderedTabIds: string[]; prefixHashHex: string } {
  const sortedTabs = [...input.tabs].sort((a, b) => a.tabId.localeCompare(b.tabId));
  const serializedTabs = sortedTabs
    .map((tab) => {
      const pruned = pruneContextHeadingBm25(tab.cleanText, input.queryForPruning, {
        maxOutputChars: 2400,
        topKSections: 2,
      });
      return `[TAB id="${tab.tabId}" url="${tab.url}" title="${tab.title}"]\n${pruned.prunedText}\n[/TAB]`;
    })
    .join('\n\n');

  const systemPrefix = serializedTabs
    ? `${input.personaSystemPrompt.trim()}\n\n### NGỮ CẢNH TAB CỐ ĐỊNH (PREFIX CACHE)\n${serializedTabs}`
    : input.personaSystemPrompt.trim();

  // Lightweight deterministic checksum for cache-hit telemetry in UI
  let h = 2166136261;
  for (let i = 0; i < systemPrefix.length; i++) {
    h = Math.imul(h ^ systemPrefix.charCodeAt(i), 16777619);
  }

  return {
    systemPrefix,
    orderedTabIds: sortedTabs.map((t) => t.tabId),
    prefixHashHex: (h >>> 0).toString(16).padStart(8, '0'),
  };
}
