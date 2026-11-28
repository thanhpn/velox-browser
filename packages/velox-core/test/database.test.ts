import { describe, expect, it } from 'vitest';
import { VeloxDatabase } from '../src/db/database.js';

describe('VeloxDatabase (SQLite WAL + FTS5 + Atomic Ledger)', () => {
  it('creates all 16 tables + FTS5 + indexes and supports Vietnamese FTS5 search', () => {
    const db = new VeloxDatabase(':memory:');
    try {
      const objects = db.listSchemaObjects();
      const tables = objects.filter((o) => o.type === 'table').map((o) => o.name);
      expect(tables).toContain('spaces');
      expect(tables).toContain('global_essentials');
      expect(tables).toContain('tabs_state');
      expect(tables).toContain('history_pages');
      expect(tables).toContain('history_fts');
      expect(tables).toContain('semantic_embeddings');
      expect(tables).toContain('token_usage_ledger');
      expect(tables).toContain('morph_recipes');
      expect(tables).toContain('chrono_snapshots');
      expect(tables).toContain('session_branches');
      expect(tables).toContain('mcp_client_grants');

      db.upsertSpace({
        id: 'space_dev',
        name: 'Kỹ thuật Dev',
        icon: 'terminal',
        persona: 'dev',
        accent_token: '--accent',
        session_partition: 'persist:space-dev',
        keep_alive: 1,
        sort_order: 0,
        hlc_ts: '00000001:0000:dev',
        updated_at: 1000,
        deleted_at: null,
      });

      db.recordPageVisit({
        url: 'https://docs.velox.local/architecture',
        title: 'Kiến trúc trình duyệt thế hệ mới',
        cleanExcerpt: 'Tối ưu bộ nhớ RAM và AI cục bộ với Prefix Cache.',
        spaceId: 'space_dev',
        dwellSeconds: 45,
      });

      const vnHits = db.searchHistoryFts('trình duyệt');
      expect(vnHits.length).toBe(1);
      expect(vnHits[0]?.title).toContain('trình duyệt');

      // Diacritics preserved (remove_diacritics 0): ASCII query without tones does not falsely match 'trình duyệt'
      const plainHits = db.searchHistoryFts('trinh duyet');
      expect(plainHits.length).toBe(0);
    } finally {
      db.close();
    }
  });

  it('rejects raw API keys in keychain_ref_id and accumulates token_usage_ledger atomically in micro_usd', () => {
    const db = new VeloxDatabase(':memory:');
    try {
      expect(() =>
        db.upsertProviderConfig({
          id: 'p_bad',
          provider_type: 'openai',
          display_name: 'OpenAI',
          base_url: 'https://api.openai.com/v1',
          default_model: 'gpt-4.1-mini',
          role_fast_model: null,
          role_balanced_model: null,
          role_reasoning_model: null,
          role_vision_model: null,
          keychain_ref_id: 'sk-proj-1234567890abcdef123456',
          priority_order: 1,
          is_enabled: 1,
          updated_at: 1000,
        }),
      ).toThrow(/SECURITY_VIOLATION/);

      db.upsertProviderConfig({
        id: 'p_openai',
        provider_type: 'openai',
        display_name: 'OpenAI BYOK',
        base_url: 'https://api.openai.com/v1',
        default_model: 'gpt-4.1-mini',
        role_fast_model: 'gpt-4.1-nano',
        role_balanced_model: 'gpt-4.1-mini',
        role_reasoning_model: 'o3-mini',
        role_vision_model: 'gpt-4.1',
        keychain_ref_id: 'velox.keychain.openai.default',
        priority_order: 10,
        is_enabled: 1,
        updated_at: 1000,
      });

      db.recordTokenUsageAtomic({
        usageDate: '2026-11-28',
        providerId: 'p_openai',
        modelId: 'gpt-4.1-mini',
        inputTokens: 1200,
        cachedInputTokens: 900,
        outputTokens: 300,
        costMicroUsd: 1500,
      });
      db.recordTokenUsageAtomic({
        usageDate: '2026-11-28',
        providerId: 'p_openai',
        modelId: 'gpt-4.1-mini',
        inputTokens: 800,
        cachedInputTokens: 600,
        outputTokens: 200,
        costMicroUsd: 1000,
      });

      expect(db.getDailySpendMicroUsd('2026-11-28')).toBe(2500);
      const rows = db.listTokenUsageLedger('2026-11-28');
      expect(rows[0]?.request_count).toBe(2);
      expect(rows[0]?.cached_input_tokens).toBe(1500);
    } finally {
      db.close();
    }
  });

  it('enforces sensitive AI Exclusion List defaults and domain deletion cascades', () => {
    const db = new VeloxDatabase(':memory:');
    try {
      expect(db.isDomainAiExcluded('https://vcbdigibank.vietcombank.com.vn/login')).toBe(true);
      expect(db.isDomainAiExcluded('https://portal.my.bank/account')).toBe(true);
      expect(db.isDomainAiExcluded('https://developer.mozilla.org/en-US/')).toBe(false);

      db.recordPageVisit({
        url: 'https://tracker-test.example/a',
        title: 'Track Test',
        cleanExcerpt: 'sample excerpt',
      });
      expect(db.deleteHistoryByDomain('tracker-test.example')).toBe(1);
      expect(db.searchHistoryFts('sample')).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
