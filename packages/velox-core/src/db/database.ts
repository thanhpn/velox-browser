import { randomUUID } from 'node:crypto';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { VELOX_SCHEMA_SQL } from './schema.js';
import type {
  ActionType,
  AiProviderConfigRecord,
  DomainRuleRecord,
  GateDecision,
  GlobalEssentialRecord,
  HistoryPageRecord,
  SpaceRecord,
  TabStateRecord,
  TokenUsageLedgerRow,
} from '../types.js';

const DEFAULT_SENSITIVE_DOMAIN_PATTERNS = [
  'vietcombank.com.vn',
  'techcombank.com',
  'techcombank.com.vn',
  'mbbank.com.vn',
  'bidv.com.vn',
  'vpbank.com.vn',
  'acb.com.vn',
  'paypal.com',
  'wise.com',
  'stripe.com',
];

const RAW_SECRET_IN_KEYCHAIN_REF_RE =
  /(sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{12,})/;

export function extractDomain(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.toLowerCase();
  } catch {
    return rawUrl.toLowerCase();
  }
}

export class VeloxDatabase {
  public readonly raw: DatabaseSync;

  constructor(dbPath = ':memory:') {
    this.raw = new DatabaseSync(dbPath);
    this.raw.exec(VELOX_SCHEMA_SQL);
  }

  close(): void {
    this.raw.close();
  }

  listSchemaObjects(): Array<{ name: string; type: string }> {
    const stmt = this.raw.prepare(
      "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'index') ORDER BY type, name",
    );
    return stmt.all() as Array<{ name: string; type: string }>;
  }

  // --- Spaces & Global Essentials -----------------------------------------
  upsertSpace(space: SpaceRecord): void {
    const stmt = this.raw.prepare(`
      INSERT INTO spaces (id, name, icon, persona, accent_token, session_partition, keep_alive, sort_order, hlc_ts, updated_at, deleted_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        icon = excluded.icon,
        persona = excluded.persona,
        accent_token = excluded.accent_token,
        session_partition = excluded.session_partition,
        keep_alive = excluded.keep_alive,
        sort_order = excluded.sort_order,
        hlc_ts = excluded.hlc_ts,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at
    `);
    stmt.run(
      space.id,
      space.name,
      space.icon,
      space.persona,
      space.accent_token,
      space.session_partition,
      space.keep_alive,
      space.sort_order,
      space.hlc_ts,
      space.updated_at,
      space.deleted_at,
    );
  }

  listSpaces(): SpaceRecord[] {
    const stmt = this.raw.prepare(
      'SELECT * FROM spaces WHERE deleted_at IS NULL ORDER BY sort_order ASC, updated_at DESC',
    );
    return stmt.all() as unknown as SpaceRecord[];
  }

  upsertEssential(item: GlobalEssentialRecord): void {
    const stmt = this.raw.prepare(`
      INSERT INTO global_essentials (id, slot_index, url, title, icon, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6)
      ON CONFLICT(id) DO UPDATE SET
        slot_index = excluded.slot_index,
        url = excluded.url,
        title = excluded.title,
        icon = excluded.icon
    `);
    stmt.run(item.id, item.slot_index, item.url, item.title, item.icon, item.created_at);
  }

  listEssentials(): GlobalEssentialRecord[] {
    const stmt = this.raw.prepare('SELECT * FROM global_essentials ORDER BY slot_index ASC');
    return stmt.all() as unknown as GlobalEssentialRecord[];
  }

  // --- Tabs State ----------------------------------------------------------
  upsertTab(tab: TabStateRecord): void {
    const stmt = this.raw.prepare(`
      INSERT INTO tabs_state (id, space_id, parent_tab_id, split_group_id, url, title, favicon_url, is_pinned, is_frozen, scroll_y, estimated_ram_kb, cached_summary, last_active_at, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
      ON CONFLICT(id) DO UPDATE SET
        space_id = excluded.space_id,
        parent_tab_id = excluded.parent_tab_id,
        split_group_id = excluded.split_group_id,
        url = excluded.url,
        title = excluded.title,
        favicon_url = excluded.favicon_url,
        is_pinned = excluded.is_pinned,
        is_frozen = excluded.is_frozen,
        scroll_y = excluded.scroll_y,
        estimated_ram_kb = excluded.estimated_ram_kb,
        cached_summary = excluded.cached_summary,
        last_active_at = excluded.last_active_at
    `);
    stmt.run(
      tab.id,
      tab.space_id,
      tab.parent_tab_id,
      tab.split_group_id,
      tab.url,
      tab.title,
      tab.favicon_url,
      tab.is_pinned,
      tab.is_frozen,
      tab.scroll_y,
      tab.estimated_ram_kb,
      tab.cached_summary,
      tab.last_active_at,
      tab.created_at,
    );
  }

  listTabsBySpace(spaceId?: string): TabStateRecord[] {
    if (spaceId) {
      const stmt = this.raw.prepare(
        'SELECT * FROM tabs_state WHERE space_id = ?1 ORDER BY is_pinned DESC, last_active_at DESC',
      );
      return stmt.all(spaceId) as unknown as TabStateRecord[];
    }
    const stmt = this.raw.prepare(
      'SELECT * FROM tabs_state ORDER BY is_pinned DESC, last_active_at DESC',
    );
    return stmt.all() as unknown as TabStateRecord[];
  }

  setTabFrozen(tabId: string, frozen: boolean, cachedSummary?: string): void {
    if (cachedSummary !== undefined) {
      this.raw
        .prepare(
          'UPDATE tabs_state SET is_frozen = ?2, cached_summary = ?3, estimated_ram_kb = CASE WHEN ?2 = 1 THEN 48 ELSE estimated_ram_kb END WHERE id = ?1',
        )
        .run(tabId, frozen ? 1 : 0, cachedSummary);
      return;
    }
    this.raw
      .prepare(
        'UPDATE tabs_state SET is_frozen = ?2, estimated_ram_kb = CASE WHEN ?2 = 1 THEN 48 ELSE estimated_ram_kb END WHERE id = ?1',
      )
      .run(tabId, frozen ? 1 : 0);
  }

  deleteTab(tabId: string): void {
    this.raw.prepare('DELETE FROM tabs_state WHERE id = ?1').run(tabId);
  }

  // --- History & FTS5 ------------------------------------------------------
  recordPageVisit(input: {
    pageId?: string;
    url: string;
    title: string;
    cleanExcerpt: string;
    spaceId?: string | null;
    dwellSeconds?: number;
    visitedAt?: number;
  }): HistoryPageRecord {
    const now = input.visitedAt ?? Date.now();
    const domain = extractDomain(input.url);
    const words = input.cleanExcerpt.trim() ? input.cleanExcerpt.trim().split(/\s+/).length : 0;
    const existing = this.raw
      .prepare('SELECT * FROM history_pages WHERE url = ?1')
      .get(input.url) as HistoryPageRecord | undefined;

    const pageId = existing?.id ?? input.pageId ?? `page_${randomUUID()}`;
    const dwell = Math.max(0, Math.round(input.dwellSeconds ?? 0));

    this.raw.exec('BEGIN');
    try {
      if (existing) {
        this.raw
          .prepare(
            `UPDATE history_pages
             SET title = ?2,
                 clean_excerpt = ?3,
                 word_count = ?4,
                 total_read_seconds = total_read_seconds + ?5,
                 visit_count = visit_count + 1,
                 last_visited_at = ?6,
                 deleted_at = NULL
             WHERE id = ?1`,
          )
          .run(pageId, input.title, input.cleanExcerpt, words, dwell, now);
        this.raw.prepare('DELETE FROM history_fts WHERE page_id = ?1').run(pageId);
      } else {
        this.raw
          .prepare(
            `INSERT INTO history_pages (id, url, domain, title, clean_excerpt, word_count, total_read_seconds, visit_count, last_visited_at, deleted_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, NULL)`,
          )
          .run(pageId, input.url, domain, input.title, input.cleanExcerpt, words, dwell, now);
      }

      this.raw
        .prepare(
          'INSERT INTO history_fts (page_id, title, clean_excerpt, url) VALUES (?1, ?2, ?3, ?4)',
        )
        .run(pageId, input.title, input.cleanExcerpt, input.url);

      this.raw
        .prepare(
          'INSERT INTO history_visits (id, page_id, space_id, visited_at, dwell_seconds) VALUES (?1, ?2, ?3, ?4, ?5)',
        )
        .run(`visit_${randomUUID()}`, pageId, input.spaceId ?? null, now, dwell);

      this.raw.exec('COMMIT');
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }

    return this.raw
      .prepare('SELECT * FROM history_pages WHERE id = ?1')
      .get(pageId) as unknown as HistoryPageRecord;
  }

  searchHistoryFts(query: string, limit = 10): Array<{ page_id: string; rank: number; title: string; url: string }> {
    const sanitized = query
      .trim()
      .split(/\s+/)
      .map((term) => term.replace(/[^\p{L}\p{N}_-]/gu, ''))
      .filter((term) => term.length > 0)
      .map((term) => `"${term}"*`)
      .join(' OR ');

    if (!sanitized) return [];

    const stmt = this.raw.prepare(`
      SELECT f.page_id, bm25(history_fts) AS rank, p.title, p.url
      FROM history_fts f
      JOIN history_pages p ON p.id = f.page_id
      WHERE history_fts MATCH ?1 AND p.deleted_at IS NULL
      ORDER BY rank ASC
      LIMIT ?2
    `);
    return stmt.all(sanitized, limit) as Array<{ page_id: string; rank: number; title: string; url: string }>;
  }

  deleteHistoryByDomain(domain: string): number {
    const normalized = domain.toLowerCase();
    const pages = this.raw
      .prepare('SELECT id FROM history_pages WHERE domain = ?1')
      .all(normalized) as Array<{ id: string }>;
    if (pages.length === 0) return 0;
    this.raw.exec('BEGIN');
    try {
      const delFts = this.raw.prepare('DELETE FROM history_fts WHERE page_id = ?1');
      for (const row of pages) {
        delFts.run(row.id);
      }
      const res = this.raw.prepare('DELETE FROM history_pages WHERE domain = ?1').run(normalized);
      this.raw.exec('COMMIT');
      return Number(res.changes);
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }

  // --- Shield Domain Rules & Exclusion List -------------------------------
  upsertDomainRule(rule: DomainRuleRecord): void {
    this.raw
      .prepare(
        `INSERT INTO shield_domain_rules (domain, adblock_enabled, fingerprint_level, ai_excluded, hlc_ts, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(domain) DO UPDATE SET
           adblock_enabled = excluded.adblock_enabled,
           fingerprint_level = excluded.fingerprint_level,
           ai_excluded = excluded.ai_excluded,
           hlc_ts = excluded.hlc_ts,
           updated_at = excluded.updated_at`,
      )
      .run(
        rule.domain.toLowerCase(),
        rule.adblock_enabled,
        rule.fingerprint_level,
        rule.ai_excluded,
        rule.hlc_ts,
        rule.updated_at,
      );
  }

  getDomainRule(domainOrUrl: string): DomainRuleRecord | undefined {
    const domain = extractDomain(domainOrUrl);
    return this.raw
      .prepare('SELECT * FROM shield_domain_rules WHERE domain = ?1')
      .get(domain) as DomainRuleRecord | undefined;
  }

  isDomainAiExcluded(domainOrUrl: string): boolean {
    const domain = extractDomain(domainOrUrl);
    const explicit = this.getDomainRule(domain);
    if (explicit) {
      return explicit.ai_excluded === 1;
    }
    if (domain.endsWith('.bank')) return true;
    return DEFAULT_SENSITIVE_DOMAIN_PATTERNS.some(
      (pattern) => domain === pattern || domain.endsWith(`.${pattern}`),
    );
  }

  // --- AI Providers & Atomic Token Ledger ---------------------------------
  upsertProviderConfig(cfg: AiProviderConfigRecord): void {
    if (RAW_SECRET_IN_KEYCHAIN_REF_RE.test(cfg.keychain_ref_id)) {
      throw new Error(
        'SECURITY_VIOLATION: keychain_ref_id must reference OS Keychain, never store a raw API key in SQLite.',
      );
    }
    this.raw
      .prepare(
        `INSERT INTO ai_provider_configs (
          id, provider_type, display_name, base_url, default_model,
          role_fast_model, role_balanced_model, role_reasoning_model, role_vision_model,
          keychain_ref_id, priority_order, is_enabled, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
        ON CONFLICT(id) DO UPDATE SET
          provider_type = excluded.provider_type,
          display_name = excluded.display_name,
          base_url = excluded.base_url,
          default_model = excluded.default_model,
          role_fast_model = excluded.role_fast_model,
          role_balanced_model = excluded.role_balanced_model,
          role_reasoning_model = excluded.role_reasoning_model,
          role_vision_model = excluded.role_vision_model,
          keychain_ref_id = excluded.keychain_ref_id,
          priority_order = excluded.priority_order,
          is_enabled = excluded.is_enabled,
          updated_at = excluded.updated_at`,
      )
      .run(
        cfg.id,
        cfg.provider_type,
        cfg.display_name,
        cfg.base_url,
        cfg.default_model,
        cfg.role_fast_model,
        cfg.role_balanced_model,
        cfg.role_reasoning_model,
        cfg.role_vision_model,
        cfg.keychain_ref_id,
        cfg.priority_order,
        cfg.is_enabled,
        cfg.updated_at,
      );
  }

  listProviderConfigs(onlyEnabled = false): AiProviderConfigRecord[] {
    const sql = onlyEnabled
      ? 'SELECT * FROM ai_provider_configs WHERE is_enabled = 1 ORDER BY priority_order ASC'
      : 'SELECT * FROM ai_provider_configs ORDER BY priority_order ASC';
    return this.raw.prepare(sql).all() as unknown as AiProviderConfigRecord[];
  }

  recordTokenUsageAtomic(entry: {
    usageDate: string;
    providerId: string;
    modelId: string;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    costMicroUsd: number;
  }): void {
    this.raw
      .prepare(
        `INSERT INTO token_usage_ledger (
          usage_date, provider_id, model_id, input_tokens, cached_input_tokens, output_tokens, cost_micro_usd, request_count
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)
        ON CONFLICT(usage_date, provider_id, model_id) DO UPDATE SET
          input_tokens        = token_usage_ledger.input_tokens + excluded.input_tokens,
          cached_input_tokens = token_usage_ledger.cached_input_tokens + excluded.cached_input_tokens,
          output_tokens       = token_usage_ledger.output_tokens + excluded.output_tokens,
          cost_micro_usd      = token_usage_ledger.cost_micro_usd + excluded.cost_micro_usd,
          request_count       = token_usage_ledger.request_count + 1`,
      )
      .run(
        entry.usageDate,
        entry.providerId,
        entry.modelId,
        Math.max(0, Math.round(entry.inputTokens)),
        Math.max(0, Math.round(entry.cachedInputTokens)),
        Math.max(0, Math.round(entry.outputTokens)),
        Math.max(0, Math.round(entry.costMicroUsd)),
      );
  }

  getDailySpendMicroUsd(usageDate: string): number {
    const row = this.raw
      .prepare(
        'SELECT COALESCE(SUM(cost_micro_usd), 0) AS total FROM token_usage_ledger WHERE usage_date = ?1',
      )
      .get(usageDate) as { total: number };
    return Number(row.total);
  }

  listTokenUsageLedger(usageDate?: string): TokenUsageLedgerRow[] {
    if (usageDate) {
      return this.raw
        .prepare('SELECT * FROM token_usage_ledger WHERE usage_date = ?1 ORDER BY cost_micro_usd DESC')
        .all(usageDate) as unknown as TokenUsageLedgerRow[];
    }
    return this.raw
      .prepare('SELECT * FROM token_usage_ledger ORDER BY usage_date DESC, cost_micro_usd DESC')
      .all() as unknown as TokenUsageLedgerRow[];
  }

  // --- Agent Audit Logs ----------------------------------------------------
  logAgentAction(input: {
    conversationId?: string | null;
    tabUrl: string;
    actionType: ActionType;
    targetNodeRef: string;
    gateDecision: GateDecision;
    createdAt?: number;
  }): string {
    const id = `act_${randomUUID()}`;
    this.raw
      .prepare(
        `INSERT INTO agent_action_logs (id, conversation_id, tab_url, action_type, target_node_ref, gate_decision, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .run(
        id,
        input.conversationId ?? null,
        input.tabUrl,
        input.actionType,
        input.targetNodeRef,
        input.gateDecision,
        input.createdAt ?? Date.now(),
      );
    return id;
  }

  listAgentLogs(limit = 50): Array<{
    id: string;
    conversation_id: string | null;
    tab_url: string;
    action_type: ActionType;
    target_node_ref: string;
    gate_decision: GateDecision;
    created_at: number;
  }> {
    return this.raw
      .prepare('SELECT * FROM agent_action_logs ORDER BY created_at DESC LIMIT ?1')
      .all(limit as SQLInputValue) as Array<{
      id: string;
      conversation_id: string | null;
      tab_url: string;
      action_type: ActionType;
      target_node_ref: string;
      gate_decision: GateDecision;
      created_at: number;
    }>;
  }
}
