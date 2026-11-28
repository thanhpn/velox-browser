export type PersonaId = 'dev' | 'research' | 'finance' | 'creator' | 'everyday';

export type ProviderType =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'deepseek'
  | 'groq'
  | 'openrouter'
  | 'ollama'
  | 'on_device'
  | 'custom';

export type ModelRole = 'fast' | 'balanced' | 'reasoning' | 'vision';

export type FingerprintLevel = 'off' | 'standard' | 'strict';

export type ActionType =
  | 'navigate'
  | 'click_node'
  | 'fill_node'
  | 'select_option'
  | 'scroll'
  | 'extract_table';

export type GateDecision =
  | 'auto_allowed'
  | 'user_approved'
  | 'user_rejected'
  | 'blocked_policy'
  | 'aborted_by_user';

export interface SpaceRecord {
  id: string;
  name: string;
  icon: string;
  persona: PersonaId;
  accent_token: string;
  session_partition: string;
  keep_alive: number;
  sort_order: number;
  hlc_ts: string;
  updated_at: number;
  deleted_at: number | null;
}

export interface GlobalEssentialRecord {
  id: string;
  slot_index: number;
  url: string;
  title: string;
  icon: string;
  created_at: number;
}

export interface TabStateRecord {
  id: string;
  space_id: string;
  parent_tab_id: string | null;
  split_group_id: string | null;
  url: string;
  title: string;
  favicon_url: string | null;
  is_pinned: number;
  is_frozen: number;
  scroll_y: number;
  estimated_ram_kb: number;
  cached_summary: string | null;
  last_active_at: number;
  created_at: number;
}

export interface DomainRuleRecord {
  domain: string;
  adblock_enabled: number;
  fingerprint_level: FingerprintLevel;
  ai_excluded: number;
  hlc_ts: string;
  updated_at: number;
}

export interface AiProviderConfigRecord {
  id: string;
  provider_type: ProviderType;
  display_name: string;
  base_url: string;
  default_model: string;
  role_fast_model: string | null;
  role_balanced_model: string | null;
  role_reasoning_model: string | null;
  role_vision_model: string | null;
  keychain_ref_id: string;
  priority_order: number;
  is_enabled: number;
  updated_at: number;
}

export interface TokenUsageLedgerRow {
  usage_date: string;
  provider_id: string;
  model_id: string;
  input_tokens: number;
  cached_input_tokens: number;
  output_tokens: number;
  cost_micro_usd: number;
  request_count: number;
}

export interface HistoryPageRecord {
  id: string;
  url: string;
  domain: string;
  title: string;
  clean_excerpt: string;
  word_count: number;
  total_read_seconds: number;
  visit_count: number;
  last_visited_at: number;
  deleted_at: number | null;
}
