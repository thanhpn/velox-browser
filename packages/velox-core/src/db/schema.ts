/**
 * Canonical SQLite WAL + FTS5 + Vector DDL for Velox Browser (docs/04 + Global Essentials).
 * Strictly uses single-quoted SQL string literals (DQS=0 safe).
 */
export const VELOX_SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;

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
`;
