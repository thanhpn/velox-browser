use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpaceRecord {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub persona: String,
    pub accent_token: String,
    pub session_partition: String,
    pub keep_alive: i64,
    pub sort_order: i64,
    pub hlc_ts: String,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalEssentialRecord {
    pub id: String,
    pub slot_index: i64,
    pub url: String,
    pub title: String,
    pub icon: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TabStateRecord {
    pub id: String,
    pub space_id: String,
    pub parent_tab_id: Option<String>,
    pub split_group_id: Option<String>,
    pub url: String,
    pub title: String,
    pub favicon_url: Option<String>,
    pub is_pinned: i64,
    pub is_frozen: i64,
    pub scroll_y: i64,
    pub estimated_ram_kb: i64,
    pub cached_summary: Option<String>,
    pub last_active_at: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DomainRuleRecord {
    pub domain: String,
    pub adblock_enabled: i64,
    pub fingerprint_level: String,
    pub ai_excluded: i64,
    pub hlc_ts: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiProviderConfigRecord {
    pub id: String,
    pub provider_type: String,
    pub display_name: String,
    pub base_url: String,
    pub default_model: String,
    pub role_fast_model: Option<String>,
    pub role_balanced_model: Option<String>,
    pub role_reasoning_model: Option<String>,
    pub role_vision_model: Option<String>,
    pub keychain_ref_id: String,
    pub priority_order: i64,
    pub is_enabled: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenUsageLedgerRow {
    pub usage_date: String,
    pub provider_id: String,
    pub model_id: String,
    pub input_tokens: i64,
    pub cached_input_tokens: i64,
    pub output_tokens: i64,
    pub cost_micro_usd: i64,
    pub request_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryPageRecord {
    pub id: String,
    pub url: String,
    pub domain: String,
    pub title: String,
    pub clean_excerpt: String,
    pub word_count: i64,
    pub total_read_seconds: i64,
    pub visit_count: i64,
    pub last_visited_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MorphRecipeRecord {
    pub id: String,
    pub domain: String,
    pub url_pattern: String,
    pub title: String,
    pub extractor_spec_json: String,
    pub sandbox_bundle_code: String,
    pub schema_hash: String,
    pub is_auto_apply: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpClientGrantRecord {
    pub client_id: String,
    pub client_name: String,
    pub allowed_spaces_json: String,
    pub allow_shadow_swarm: i64,
    pub token_keychain_ref: String,
    pub last_called_at: Option<i64>,
    pub revoked_at: Option<i64>,
}
