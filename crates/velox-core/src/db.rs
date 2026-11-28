use std::path::Path;
use std::sync::{Arc, Mutex};

use regex::Regex;
use rusqlite::{Connection, OptionalExtension, params};
use uuid::Uuid;

use crate::error::VeloxError;
use crate::types::{
    AiProviderConfigRecord, DomainRuleRecord, GlobalEssentialRecord, HistoryPageRecord,
    MorphRecipeRecord, SpaceRecord, TabStateRecord, TokenUsageLedgerRow,
};

pub const VELOX_SCHEMA_SQL: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;
PRAGMA mmap_size = 268435456;

CREATE TABLE IF NOT EXISTS spaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT NOT NULL,
    persona TEXT NOT NULL CHECK (persona IN ('dev', 'research', 'finance', 'creator', 'everyday')),
    accent_token TEXT NOT NULL,
    session_partition TEXT NOT NULL UNIQUE,
    keep_alive INTEGER NOT NULL DEFAULT 0 CHECK (keep_alive IN (0, 1)),
    sort_order INTEGER NOT NULL DEFAULT 0,
    hlc_ts TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS global_essentials (
    id TEXT PRIMARY KEY,
    slot_index INTEGER NOT NULL UNIQUE,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    icon TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tabs_state (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    parent_tab_id TEXT REFERENCES tabs_state(id) ON DELETE SET NULL,
    split_group_id TEXT,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    favicon_url TEXT,
    is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
    is_frozen INTEGER NOT NULL DEFAULT 0 CHECK (is_frozen IN (0, 1)),
    scroll_y INTEGER NOT NULL DEFAULT 0,
    estimated_ram_kb INTEGER NOT NULL DEFAULT 0,
    cached_summary TEXT,
    last_active_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tabs_space_active
    ON tabs_state (space_id, is_frozen, last_active_at DESC);

CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    folder_path TEXT NOT NULL DEFAULT '/',
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    excerpt TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    hlc_ts TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_space_folder
    ON bookmarks (space_id, folder_path, updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS history_pages (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL UNIQUE,
    domain TEXT NOT NULL,
    title TEXT NOT NULL,
    clean_excerpt TEXT NOT NULL DEFAULT '',
    word_count INTEGER NOT NULL DEFAULT 0,
    total_read_seconds INTEGER NOT NULL DEFAULT 0,
    visit_count INTEGER NOT NULL DEFAULT 1,
    last_visited_at INTEGER NOT NULL,
    deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_history_domain_visited
    ON history_pages (domain, last_visited_at DESC);

CREATE TABLE IF NOT EXISTS history_visits (
    id TEXT PRIMARY KEY,
    page_id TEXT NOT NULL REFERENCES history_pages(id) ON DELETE CASCADE,
    space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
    visited_at INTEGER NOT NULL,
    dwell_seconds INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_visits_time
    ON history_visits (visited_at DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS history_fts USING fts5(
    page_id UNINDEXED,
    title,
    clean_excerpt,
    url,
    tokenize = 'unicode61 remove_diacritics 0'
);

CREATE TABLE IF NOT EXISTS semantic_embeddings (
    page_id TEXT PRIMARY KEY REFERENCES history_pages(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL,
    dims INTEGER NOT NULL DEFAULT 256,
    quantization TEXT NOT NULL DEFAULT 'i8' CHECK (quantization IN ('f32', 'f16', 'i8')),
    vector_blob BLOB NOT NULL,
    norm REAL NOT NULL,
    byte_size INTEGER NOT NULL,
    last_accessed_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_embeddings_lru
    ON semantic_embeddings (last_accessed_at ASC);

CREATE TABLE IF NOT EXISTS shield_domain_rules (
    domain TEXT PRIMARY KEY,
    adblock_enabled INTEGER NOT NULL DEFAULT 1 CHECK (adblock_enabled IN (0, 1)),
    fingerprint_level TEXT NOT NULL DEFAULT 'standard' CHECK (fingerprint_level IN ('off', 'standard', 'strict')),
    ai_excluded INTEGER NOT NULL DEFAULT 0 CHECK (ai_excluded IN (0, 1)),
    hlc_ts TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_provider_configs (
    id TEXT PRIMARY KEY,
    provider_type TEXT NOT NULL CHECK (provider_type IN ('openai', 'anthropic', 'gemini', 'deepseek', 'groq', 'openrouter', 'ollama', 'on_device', 'custom')),
    display_name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    default_model TEXT NOT NULL,
    role_fast_model TEXT,
    role_balanced_model TEXT,
    role_reasoning_model TEXT,
    role_vision_model TEXT,
    keychain_ref_id TEXT NOT NULL,
    priority_order INTEGER NOT NULL DEFAULT 100,
    is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_conversations (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    source_urls_json TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_conv_space_updated
    ON ai_conversations (space_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant', 'tool')),
    content TEXT NOT NULL,
    citations_json TEXT NOT NULL DEFAULT '[]',
    model_used TEXT,
    redacted_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_msg_conv_time
    ON ai_messages (conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS token_usage_ledger (
    usage_date TEXT NOT NULL,
    provider_id TEXT NOT NULL REFERENCES ai_provider_configs(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    cached_input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_micro_usd INTEGER NOT NULL DEFAULT 0,
    request_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (usage_date, provider_id, model_id)
);

CREATE TABLE IF NOT EXISTS agent_action_logs (
    id TEXT PRIMARY KEY,
    conversation_id TEXT REFERENCES ai_conversations(id) ON DELETE SET NULL,
    tab_url TEXT NOT NULL,
    action_type TEXT NOT NULL CHECK (action_type IN ('navigate', 'click_node', 'fill_node', 'select_option', 'scroll', 'extract_table')),
    target_node_ref TEXT NOT NULL,
    gate_decision TEXT NOT NULL CHECK (gate_decision IN ('auto_allowed', 'user_approved', 'user_rejected', 'blocked_policy', 'aborted_by_user')),
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_logs_created
    ON agent_action_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS sync_crdt_oplog (
    op_id TEXT PRIMARY KEY,
    hlc_ts TEXT NOT NULL,
    device_id TEXT NOT NULL,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('space', 'bookmark', 'shield_rule', 'handoff')),
    entity_id TEXT NOT NULL,
    encrypted_payload BLOB NOT NULL,
    acked_by_relay INTEGER NOT NULL DEFAULT 0 CHECK (acked_by_relay IN (0, 1)),
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_pending_hlc
    ON sync_crdt_oplog (acked_by_relay, hlc_ts ASC)
    WHERE acked_by_relay = 0;

CREATE TABLE IF NOT EXISTS morph_recipes (
    id TEXT PRIMARY KEY,
    domain TEXT NOT NULL,
    url_pattern TEXT NOT NULL,
    title TEXT NOT NULL,
    extractor_spec_json TEXT NOT NULL,
    sandbox_bundle_code TEXT NOT NULL,
    schema_hash TEXT NOT NULL,
    is_auto_apply INTEGER NOT NULL DEFAULT 1 CHECK (is_auto_apply IN (0, 1)),
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_morph_domain_auto
    ON morph_recipes (domain, is_auto_apply, updated_at DESC);

CREATE TABLE IF NOT EXISTS chrono_snapshots (
    id TEXT PRIMARY KEY,
    page_id TEXT NOT NULL REFERENCES history_pages(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    snapshot_kind TEXT NOT NULL CHECK (snapshot_kind IN ('text_cas', 'dom_cas')),
    content_blake3 TEXT NOT NULL,
    compressed_blob BLOB NOT NULL,
    byte_size INTEGER NOT NULL,
    captured_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chrono_url_time
    ON chrono_snapshots (url, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_chrono_blake3
    ON chrono_snapshots (content_blake3);

CREATE TABLE IF NOT EXISTS session_branches (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    parent_branch_id TEXT REFERENCES session_branches(id) ON DELETE SET NULL,
    branch_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'merged', 'discarded')),
    tabs_manifest_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_branches_space_status
    ON session_branches (space_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mcp_client_grants (
    client_id TEXT PRIMARY KEY,
    client_name TEXT NOT NULL,
    allowed_spaces_json TEXT NOT NULL DEFAULT '[]',
    allow_shadow_swarm INTEGER NOT NULL DEFAULT 0 CHECK (allow_shadow_swarm IN (0, 1)),
    token_keychain_ref TEXT NOT NULL,
    last_called_at INTEGER,
    revoked_at INTEGER
);
"#;

const DEFAULT_SENSITIVE_DOMAINS: &[&str] = &[
    "vietcombank.com.vn",
    "techcombank.com",
    "techcombank.com.vn",
    "mbbank.com.vn",
    "bidv.com.vn",
    "vpbank.com.vn",
    "acb.com.vn",
    "paypal.com",
    "wise.com",
    "stripe.com",
];

pub fn extract_domain(raw_url: &str) -> String {
    let trimmed = raw_url.trim().to_ascii_lowercase();
    let without_scheme = trimmed
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(&trimmed);
    let authority = without_scheme.split(['/', '?', '#']).next().unwrap_or("");
    let host_port = authority.rsplit('@').next().unwrap_or(authority);
    host_port.split(':').next().unwrap_or(host_port).to_string()
}

fn db_err(e: rusqlite::Error) -> VeloxError {
    VeloxError::from_code("DB_ERROR", Some(&e.to_string()))
}

#[derive(Clone)]
pub struct VeloxDatabase {
    conn: Arc<Mutex<Connection>>,
}

impl VeloxDatabase {
    pub fn open_in_memory() -> Result<Self, VeloxError> {
        let conn = Connection::open_in_memory().map_err(db_err)?;
        conn.execute_batch(VELOX_SCHEMA_SQL).map_err(db_err)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn open_file(path: &Path) -> Result<Self, VeloxError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
        }
        let conn = Connection::open(path).map_err(db_err)?;
        conn.execute_batch(VELOX_SCHEMA_SQL).map_err(db_err)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn with_conn<F, T>(&self, f: F) -> Result<T, VeloxError>
    where
        F: FnOnce(&mut Connection) -> Result<T, VeloxError>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| VeloxError::from_code("DB_LOCK_ERROR", None))?;
        f(&mut guard)
    }

    pub fn list_schema_objects(&self) -> Result<Vec<(String, String)>, VeloxError> {
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table','index') ORDER BY type, name")
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
                .map_err(db_err)?;
            let mut out = Vec::new();
            for item in rows {
                out.push(item.map_err(db_err)?);
            }
            Ok(out)
        })
    }

    pub fn upsert_space(&self, s: &SpaceRecord) -> Result<(), VeloxError> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO spaces (id, name, icon, persona, accent_token, session_partition, keep_alive, sort_order, hlc_ts, updated_at, deleted_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                 ON CONFLICT(id) DO UPDATE SET
                   name=excluded.name, icon=excluded.icon, persona=excluded.persona,
                   accent_token=excluded.accent_token, session_partition=excluded.session_partition,
                   keep_alive=excluded.keep_alive, sort_order=excluded.sort_order,
                   hlc_ts=excluded.hlc_ts, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at",
                params![
                    s.id, s.name, s.icon, s.persona, s.accent_token, s.session_partition,
                    s.keep_alive, s.sort_order, s.hlc_ts, s.updated_at, s.deleted_at
                ],
            )
            .map_err(db_err)?;
            Ok(())
        })
    }

    pub fn list_spaces(&self) -> Result<Vec<SpaceRecord>, VeloxError> {
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare("SELECT id,name,icon,persona,accent_token,session_partition,keep_alive,sort_order,hlc_ts,updated_at,deleted_at FROM spaces WHERE deleted_at IS NULL ORDER BY sort_order ASC, updated_at DESC")
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(SpaceRecord {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        icon: r.get(2)?,
                        persona: r.get(3)?,
                        accent_token: r.get(4)?,
                        session_partition: r.get(5)?,
                        keep_alive: r.get(6)?,
                        sort_order: r.get(7)?,
                        hlc_ts: r.get(8)?,
                        updated_at: r.get(9)?,
                        deleted_at: r.get(10)?,
                    })
                })
                .map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
        })
    }

    pub fn upsert_essential(&self, e: &GlobalEssentialRecord) -> Result<(), VeloxError> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO global_essentials (id, slot_index, url, title, icon, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET slot_index=excluded.slot_index, url=excluded.url, title=excluded.title, icon=excluded.icon",
                params![e.id, e.slot_index, e.url, e.title, e.icon, e.created_at],
            )
            .map_err(db_err)?;
            Ok(())
        })
    }

    pub fn list_essentials(&self) -> Result<Vec<GlobalEssentialRecord>, VeloxError> {
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare("SELECT id,slot_index,url,title,icon,created_at FROM global_essentials ORDER BY slot_index ASC")
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(GlobalEssentialRecord {
                        id: r.get(0)?,
                        slot_index: r.get(1)?,
                        url: r.get(2)?,
                        title: r.get(3)?,
                        icon: r.get(4)?,
                        created_at: r.get(5)?,
                    })
                })
                .map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
        })
    }

    pub fn upsert_tab(&self, t: &TabStateRecord) -> Result<(), VeloxError> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO tabs_state (id,space_id,parent_tab_id,split_group_id,url,title,favicon_url,is_pinned,is_frozen,scroll_y,estimated_ram_kb,cached_summary,last_active_at,created_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)
                 ON CONFLICT(id) DO UPDATE SET
                   space_id=excluded.space_id, parent_tab_id=excluded.parent_tab_id,
                   split_group_id=excluded.split_group_id, url=excluded.url, title=excluded.title,
                   favicon_url=excluded.favicon_url, is_pinned=excluded.is_pinned, is_frozen=excluded.is_frozen,
                   scroll_y=excluded.scroll_y, estimated_ram_kb=excluded.estimated_ram_kb,
                   cached_summary=excluded.cached_summary, last_active_at=excluded.last_active_at",
                params![
                    t.id, t.space_id, t.parent_tab_id, t.split_group_id, t.url, t.title, t.favicon_url,
                    t.is_pinned, t.is_frozen, t.scroll_y, t.estimated_ram_kb, t.cached_summary,
                    t.last_active_at, t.created_at
                ],
            )
            .map_err(db_err)?;
            Ok(())
        })
    }

    pub fn list_tabs_by_space(&self, space_id: Option<&str>) -> Result<Vec<TabStateRecord>, VeloxError> {
        self.with_conn(|conn| {
            let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<TabStateRecord> {
                Ok(TabStateRecord {
                    id: r.get(0)?,
                    space_id: r.get(1)?,
                    parent_tab_id: r.get(2)?,
                    split_group_id: r.get(3)?,
                    url: r.get(4)?,
                    title: r.get(5)?,
                    favicon_url: r.get(6)?,
                    is_pinned: r.get(7)?,
                    is_frozen: r.get(8)?,
                    scroll_y: r.get(9)?,
                    estimated_ram_kb: r.get(10)?,
                    cached_summary: r.get(11)?,
                    last_active_at: r.get(12)?,
                    created_at: r.get(13)?,
                })
            };
            if let Some(sid) = space_id {
                let mut stmt = conn
                    .prepare("SELECT id,space_id,parent_tab_id,split_group_id,url,title,favicon_url,is_pinned,is_frozen,scroll_y,estimated_ram_kb,cached_summary,last_active_at,created_at FROM tabs_state WHERE space_id=?1 ORDER BY is_pinned DESC, last_active_at DESC")
                    .map_err(db_err)?;
                let rows = stmt.query_map(params![sid], map_row).map_err(db_err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
            } else {
                let mut stmt = conn
                    .prepare("SELECT id,space_id,parent_tab_id,split_group_id,url,title,favicon_url,is_pinned,is_frozen,scroll_y,estimated_ram_kb,cached_summary,last_active_at,created_at FROM tabs_state ORDER BY is_pinned DESC, last_active_at DESC")
                    .map_err(db_err)?;
                let rows = stmt.query_map([], map_row).map_err(db_err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
            }
        })
    }

    pub fn set_tab_frozen(&self, tab_id: &str, frozen: bool, summary: Option<&str>) -> Result<(), VeloxError> {
        self.with_conn(|conn| {
            let flag = if frozen { 1i64 } else { 0i64 };
            if let Some(text) = summary {
                conn.execute(
                    "UPDATE tabs_state SET is_frozen=?2, cached_summary=?3, estimated_ram_kb=CASE WHEN ?2=1 THEN 48 ELSE 96000 END WHERE id=?1",
                    params![tab_id, flag, text],
                )
                .map_err(db_err)?;
            } else {
                conn.execute(
                    "UPDATE tabs_state SET is_frozen=?2, estimated_ram_kb=CASE WHEN ?2=1 THEN 48 ELSE 96000 END WHERE id=?1",
                    params![tab_id, flag],
                )
                .map_err(db_err)?;
            }
            Ok(())
        })
    }

    pub fn delete_tab(&self, tab_id: &str) -> Result<(), VeloxError> {
        self.with_conn(|conn| {
            conn.execute("DELETE FROM tabs_state WHERE id=?1", params![tab_id])
                .map_err(db_err)?;
            Ok(())
        })
    }

    pub fn record_page_visit(
        &self,
        url: &str,
        title: &str,
        clean_excerpt: &str,
        space_id: Option<&str>,
        dwell_seconds: i64,
        visited_at: i64,
    ) -> Result<HistoryPageRecord, VeloxError> {
        self.with_conn(|conn| {
            let tx = conn.transaction().map_err(db_err)?;
            let existing_id: Option<String> = tx
                .query_row("SELECT id FROM history_pages WHERE url=?1", params![url], |r| r.get(0))
                .optional()
                .map_err(db_err)?;
            let page_id = existing_id
                .clone()
                .unwrap_or_else(|| format!("page_{}", Uuid::new_v4()));
            let domain = extract_domain(url);
            let words = clean_excerpt.split_whitespace().count() as i64;
            let dwell = dwell_seconds.max(0);

            if existing_id.is_some() {
                tx.execute(
                    "UPDATE history_pages SET title=?2, clean_excerpt=?3, word_count=?4, total_read_seconds=total_read_seconds+?5, visit_count=visit_count+1, last_visited_at=?6, deleted_at=NULL WHERE id=?1",
                    params![page_id, title, clean_excerpt, words, dwell, visited_at],
                )
                .map_err(db_err)?;
                tx.execute("DELETE FROM history_fts WHERE page_id=?1", params![page_id])
                    .map_err(db_err)?;
            } else {
                tx.execute(
                    "INSERT INTO history_pages (id,url,domain,title,clean_excerpt,word_count,total_read_seconds,visit_count,last_visited_at,deleted_at) VALUES (?1,?2,?3,?4,?5,?6,?7,1,?8,NULL)",
                    params![page_id, url, domain, title, clean_excerpt, words, dwell, visited_at],
                )
                .map_err(db_err)?;
            }

            tx.execute(
                "INSERT INTO history_fts (page_id, title, clean_excerpt, url) VALUES (?1,?2,?3,?4)",
                params![page_id, title, clean_excerpt, url],
            )
            .map_err(db_err)?;

            tx.execute(
                "INSERT INTO history_visits (id, page_id, space_id, visited_at, dwell_seconds) VALUES (?1,?2,?3,?4,?5)",
                params![format!("visit_{}", Uuid::new_v4()), page_id, space_id, visited_at, dwell],
            )
            .map_err(db_err)?;

            let rec = tx
                .query_row(
                    "SELECT id,url,domain,title,clean_excerpt,word_count,total_read_seconds,visit_count,last_visited_at,deleted_at FROM history_pages WHERE id=?1",
                    params![page_id],
                    |r| {
                        Ok(HistoryPageRecord {
                            id: r.get(0)?,
                            url: r.get(1)?,
                            domain: r.get(2)?,
                            title: r.get(3)?,
                            clean_excerpt: r.get(4)?,
                            word_count: r.get(5)?,
                            total_read_seconds: r.get(6)?,
                            visit_count: r.get(7)?,
                            last_visited_at: r.get(8)?,
                            deleted_at: r.get(9)?,
                        })
                    },
                )
                .map_err(db_err)?;
            tx.commit().map_err(db_err)?;
            Ok(rec)
        })
    }

    pub fn search_history_fts(&self, query: &str, limit: usize) -> Result<Vec<(String, f64, String, String)>, VeloxError> {
        let terms: Vec<String> = query
            .split_whitespace()
            .map(|t| {
                t.chars()
                    .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
                    .collect::<String>()
            })
            .filter(|s| !s.is_empty())
            .map(|s| format!("\"{s}\"*"))
            .collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let match_expr = terms.join(" OR ");
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare("SELECT f.page_id, bm25(history_fts) AS rank, p.title, p.url FROM history_fts f JOIN history_pages p ON p.id=f.page_id WHERE history_fts MATCH ?1 AND p.deleted_at IS NULL ORDER BY rank ASC LIMIT ?2")
                .map_err(db_err)?;
            let rows = stmt
                .query_map(params![match_expr, limit as i64], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                })
                .map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
        })
    }

    pub fn delete_history_by_domain(&self, domain: &str) -> Result<usize, VeloxError> {
        let norm = domain.to_ascii_lowercase();
        self.with_conn(|conn| {
            let tx = conn.transaction().map_err(db_err)?;
            let mut ids = Vec::new();
            {
                let mut stmt = tx
                    .prepare("SELECT id FROM history_pages WHERE domain=?1")
                    .map_err(db_err)?;
                let rows = stmt.query_map(params![norm], |r| r.get::<_, String>(0)).map_err(db_err)?;
                for id in rows {
                    ids.push(id.map_err(db_err)?);
                }
            }
            for id in &ids {
                tx.execute("DELETE FROM history_fts WHERE page_id=?1", params![id])
                    .map_err(db_err)?;
            }
            let changes = tx
                .execute("DELETE FROM history_pages WHERE domain=?1", params![norm])
                .map_err(db_err)?;
            tx.commit().map_err(db_err)?;
            Ok(changes)
        })
    }

    pub fn upsert_domain_rule(&self, r: &DomainRuleRecord) -> Result<(), VeloxError> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO shield_domain_rules (domain,adblock_enabled,fingerprint_level,ai_excluded,hlc_ts,updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6)
                 ON CONFLICT(domain) DO UPDATE SET
                   adblock_enabled=excluded.adblock_enabled, fingerprint_level=excluded.fingerprint_level,
                   ai_excluded=excluded.ai_excluded, hlc_ts=excluded.hlc_ts, updated_at=excluded.updated_at",
                params![r.domain.to_ascii_lowercase(), r.adblock_enabled, r.fingerprint_level, r.ai_excluded, r.hlc_ts, r.updated_at],
            )
            .map_err(db_err)?;
            Ok(())
        })
    }

    pub fn get_domain_rule(&self, url_or_domain: &str) -> Result<Option<DomainRuleRecord>, VeloxError> {
        let domain = extract_domain(url_or_domain);
        self.with_conn(|conn| {
            conn.query_row(
                "SELECT domain,adblock_enabled,fingerprint_level,ai_excluded,hlc_ts,updated_at FROM shield_domain_rules WHERE domain=?1",
                params![domain],
                |r| {
                    Ok(DomainRuleRecord {
                        domain: r.get(0)?,
                        adblock_enabled: r.get(1)?,
                        fingerprint_level: r.get(2)?,
                        ai_excluded: r.get(3)?,
                        hlc_ts: r.get(4)?,
                        updated_at: r.get(5)?,
                    })
                },
            )
            .optional()
            .map_err(db_err)
        })
    }

    pub fn is_domain_ai_excluded(&self, url_or_domain: &str) -> Result<bool, VeloxError> {
        let domain = extract_domain(url_or_domain);
        if let Some(explicit) = self.get_domain_rule(&domain)? {
            return Ok(explicit.ai_excluded == 1);
        }
        if domain.ends_with(".bank") {
            return Ok(true);
        }
        Ok(DEFAULT_SENSITIVE_DOMAINS
            .iter()
            .any(|p| domain == *p || domain.ends_with(&format!(".{p}"))))
    }

    pub fn upsert_provider_config(&self, cfg: &AiProviderConfigRecord) -> Result<(), VeloxError> {
        let secret_re = Regex::new(r"(sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{12,})")
            .map_err(|e| VeloxError::from_code("REGEX_ERROR", Some(&e.to_string())))?;
        if secret_re.is_match(&cfg.keychain_ref_id) {
            return Err(VeloxError::from_code(
                "SECURITY_VIOLATION",
                Some("keychain_ref_id không được phép chứa API Key thô trong SQLite"),
            ));
        }
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO ai_provider_configs (id,provider_type,display_name,base_url,default_model,role_fast_model,role_balanced_model,role_reasoning_model,role_vision_model,keychain_ref_id,priority_order,is_enabled,updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
                 ON CONFLICT(id) DO UPDATE SET
                   provider_type=excluded.provider_type, display_name=excluded.display_name, base_url=excluded.base_url,
                   default_model=excluded.default_model, role_fast_model=excluded.role_fast_model,
                   role_balanced_model=excluded.role_balanced_model, role_reasoning_model=excluded.role_reasoning_model,
                   role_vision_model=excluded.role_vision_model, keychain_ref_id=excluded.keychain_ref_id,
                   priority_order=excluded.priority_order, is_enabled=excluded.is_enabled, updated_at=excluded.updated_at",
                params![
                    cfg.id, cfg.provider_type, cfg.display_name, cfg.base_url, cfg.default_model,
                    cfg.role_fast_model, cfg.role_balanced_model, cfg.role_reasoning_model, cfg.role_vision_model,
                    cfg.keychain_ref_id, cfg.priority_order, cfg.is_enabled, cfg.updated_at
                ],
            )
            .map_err(db_err)?;
            Ok(())
        })
    }

    pub fn list_provider_configs(&self, only_enabled: bool) -> Result<Vec<AiProviderConfigRecord>, VeloxError> {
        self.with_conn(|conn| {
            let sql = if only_enabled {
                "SELECT id,provider_type,display_name,base_url,default_model,role_fast_model,role_balanced_model,role_reasoning_model,role_vision_model,keychain_ref_id,priority_order,is_enabled,updated_at FROM ai_provider_configs WHERE is_enabled=1 ORDER BY priority_order ASC"
            } else {
                "SELECT id,provider_type,display_name,base_url,default_model,role_fast_model,role_balanced_model,role_reasoning_model,role_vision_model,keychain_ref_id,priority_order,is_enabled,updated_at FROM ai_provider_configs ORDER BY priority_order ASC"
            };
            let mut stmt = conn.prepare(sql).map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(AiProviderConfigRecord {
                        id: r.get(0)?,
                        provider_type: r.get(1)?,
                        display_name: r.get(2)?,
                        base_url: r.get(3)?,
                        default_model: r.get(4)?,
                        role_fast_model: r.get(5)?,
                        role_balanced_model: r.get(6)?,
                        role_reasoning_model: r.get(7)?,
                        role_vision_model: r.get(8)?,
                        keychain_ref_id: r.get(9)?,
                        priority_order: r.get(10)?,
                        is_enabled: r.get(11)?,
                        updated_at: r.get(12)?,
                    })
                })
                .map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
        })
    }

    pub fn record_token_usage_atomic(
        &self,
        usage_date: &str,
        provider_id: &str,
        model_id: &str,
        input_tokens: i64,
        cached_input_tokens: i64,
        output_tokens: i64,
        cost_micro_usd: i64,
    ) -> Result<(), VeloxError> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO token_usage_ledger (usage_date,provider_id,model_id,input_tokens,cached_input_tokens,output_tokens,cost_micro_usd,request_count)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,1)
                 ON CONFLICT(usage_date,provider_id,model_id) DO UPDATE SET
                   input_tokens        = token_usage_ledger.input_tokens + excluded.input_tokens,
                   cached_input_tokens = token_usage_ledger.cached_input_tokens + excluded.cached_input_tokens,
                   output_tokens       = token_usage_ledger.output_tokens + excluded.output_tokens,
                   cost_micro_usd      = token_usage_ledger.cost_micro_usd + excluded.cost_micro_usd,
                   request_count       = token_usage_ledger.request_count + 1",
                params![
                    usage_date,
                    provider_id,
                    model_id,
                    input_tokens.max(0),
                    cached_input_tokens.max(0),
                    output_tokens.max(0),
                    cost_micro_usd.max(0)
                ],
            )
            .map_err(db_err)?;
            Ok(())
        })
    }

    pub fn get_daily_spend_micro_usd(&self, usage_date: &str) -> Result<i64, VeloxError> {
        self.with_conn(|conn| {
            conn.query_row(
                "SELECT COALESCE(SUM(cost_micro_usd), 0) FROM token_usage_ledger WHERE usage_date=?1",
                params![usage_date],
                |r| r.get(0),
            )
            .map_err(db_err)
        })
    }

    pub fn list_token_usage_ledger(&self, usage_date: Option<&str>) -> Result<Vec<TokenUsageLedgerRow>, VeloxError> {
        self.with_conn(|conn| {
            let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<TokenUsageLedgerRow> {
                Ok(TokenUsageLedgerRow {
                    usage_date: r.get(0)?,
                    provider_id: r.get(1)?,
                    model_id: r.get(2)?,
                    input_tokens: r.get(3)?,
                    cached_input_tokens: r.get(4)?,
                    output_tokens: r.get(5)?,
                    cost_micro_usd: r.get(6)?,
                    request_count: r.get(7)?,
                })
            };
            if let Some(d) = usage_date {
                let mut stmt = conn
                    .prepare("SELECT usage_date,provider_id,model_id,input_tokens,cached_input_tokens,output_tokens,cost_micro_usd,request_count FROM token_usage_ledger WHERE usage_date=?1 ORDER BY cost_micro_usd DESC")
                    .map_err(db_err)?;
                let rows = stmt.query_map(params![d], map_row).map_err(db_err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
            } else {
                let mut stmt = conn
                    .prepare("SELECT usage_date,provider_id,model_id,input_tokens,cached_input_tokens,output_tokens,cost_micro_usd,request_count FROM token_usage_ledger ORDER BY usage_date DESC, cost_micro_usd DESC")
                    .map_err(db_err)?;
                let rows = stmt.query_map([], map_row).map_err(db_err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
            }
        })
    }

    pub fn log_agent_action(
        &self,
        tab_url: &str,
        action_type: &str,
        target_node_ref: &str,
        gate_decision: &str,
        created_at: i64,
    ) -> Result<String, VeloxError> {
        let id = format!("act_{}", Uuid::new_v4());
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO agent_action_logs (id, conversation_id, tab_url, action_type, target_node_ref, gate_decision, created_at) VALUES (?1,NULL,?2,?3,?4,?5,?6)",
                params![id, tab_url, action_type, target_node_ref, gate_decision, created_at],
            )
            .map_err(db_err)?;
            Ok(id)
        })
    }

    pub fn upsert_morph_recipe(&self, m: &MorphRecipeRecord) -> Result<(), VeloxError> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO morph_recipes (id,domain,url_pattern,title,extractor_spec_json,sandbox_bundle_code,schema_hash,is_auto_apply,updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)
                 ON CONFLICT(id) DO UPDATE SET
                   url_pattern=excluded.url_pattern, title=excluded.title, extractor_spec_json=excluded.extractor_spec_json,
                   sandbox_bundle_code=excluded.sandbox_bundle_code, schema_hash=excluded.schema_hash,
                   is_auto_apply=excluded.is_auto_apply, updated_at=excluded.updated_at",
                params![
                    m.id, m.domain.to_ascii_lowercase(), m.url_pattern, m.title, m.extractor_spec_json,
                    m.sandbox_bundle_code, m.schema_hash, m.is_auto_apply, m.updated_at
                ],
            )
            .map_err(db_err)?;
            Ok(())
        })
    }

    pub fn list_morph_recipes_for_domain(&self, domain: &str) -> Result<Vec<MorphRecipeRecord>, VeloxError> {
        let d = domain.to_ascii_lowercase();
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare("SELECT id,domain,url_pattern,title,extractor_spec_json,sandbox_bundle_code,schema_hash,is_auto_apply,updated_at FROM morph_recipes WHERE domain=?1 AND is_auto_apply=1 ORDER BY updated_at DESC")
                .map_err(db_err)?;
            let rows = stmt
                .query_map(params![d], |r| {
                    Ok(MorphRecipeRecord {
                        id: r.get(0)?,
                        domain: r.get(1)?,
                        url_pattern: r.get(2)?,
                        title: r.get(3)?,
                        extractor_spec_json: r.get(4)?,
                        sandbox_bundle_code: r.get(5)?,
                        schema_hash: r.get(6)?,
                        is_auto_apply: r.get(7)?,
                        updated_at: r.get(8)?,
                    })
                })
                .map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
        })
    }
}
