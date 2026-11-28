import { ChronoGitEngine, VeloxDatabase, indexPageEmbedding } from '@velox/core';
import type { VeloxMcpServer } from '@velox/mcp';

export function seedInitialWorkspaceIfEmpty(
  db: VeloxDatabase,
  mcp: VeloxMcpServer,
  sandboxBaseUrl: string,
): void {
  const existingSpaces = db.listSpaces();
  if (existingSpaces.length > 0) return;

  const now = Date.now();

  db.upsertSpace({
    id: 'sp_dev',
    name: 'Kỹ thuật Dev',
    icon: '⌘',
    persona: 'dev',
    accent_token: '--accent',
    session_partition: 'persist:space-dev',
    keep_alive: 1,
    sort_order: 0,
    hlc_ts: '0001:0000:local',
    updated_at: now,
    deleted_at: null,
  });
  db.upsertSpace({
    id: 'sp_research',
    name: 'Nghiên cứu AI',
    icon: '◈',
    persona: 'research',
    accent_token: '--accent',
    session_partition: 'persist:space-research',
    keep_alive: 0,
    sort_order: 1,
    hlc_ts: '0001:0001:local',
    updated_at: now,
    deleted_at: null,
  });
  db.upsertSpace({
    id: 'sp_finance',
    name: 'Tài chính & Đời sống',
    icon: '◎',
    persona: 'finance',
    accent_token: '--accent',
    session_partition: 'persist:space-finance',
    keep_alive: 0,
    sort_order: 2,
    hlc_ts: '0001:0002:local',
    updated_at: now,
    deleted_at: null,
  });

  // Arc-style Global Essentials across all Spaces
  const essentials = [
    { id: 'ess_1', slot_index: 0, url: `${sandboxBaseUrl}/welcome`, title: 'Velox Lab', icon: '⚡' },
    { id: 'ess_2', slot_index: 1, url: `${sandboxBaseUrl}/pricing`, title: 'Bảng giá', icon: '📊' },
    { id: 'ess_3', slot_index: 2, url: `${sandboxBaseUrl}/checkout`, title: 'Checkout', icon: '🛡' },
    { id: 'ess_4', slot_index: 3, url: 'https://developer.mozilla.org', title: 'MDN Docs', icon: '📘' },
  ];
  for (const ess of essentials) {
    db.upsertEssential({ ...ess, created_at: now });
  }

  // Tabs in sp_dev
  db.upsertTab({
    id: 'tab_welcome',
    space_id: 'sp_dev',
    parent_tab_id: null,
    split_group_id: null,
    url: `${sandboxBaseUrl}/welcome`,
    title: 'Kiến trúc Velox & Prefix Cache',
    favicon_url: null,
    is_pinned: 1,
    is_frozen: 0,
    scroll_y: 0,
    estimated_ram_kb: 112_000,
    cached_summary: 'Phân tích Prefix Cache, Bloom Adblock <= 40us và Pre-DOM Pruning.',
    last_active_at: now,
    created_at: now,
  });
  db.upsertTab({
    id: 'tab_pricing',
    space_id: 'sp_dev',
    parent_tab_id: 'tab_welcome',
    split_group_id: null,
    url: `${sandboxBaseUrl}/pricing`,
    title: 'Cloud Storage Pricing ($/GB)',
    favicon_url: null,
    is_pinned: 0,
    is_frozen: 0,
    scroll_y: 0,
    estimated_ram_kb: 98_000,
    cached_summary: 'Starter $19 (100GB), Pro Developer $69 (500GB + API), Team $149 (2TB).',
    last_active_at: now - 60_000,
    created_at: now - 60_000,
  });
  db.upsertTab({
    id: 'tab_checkout',
    space_id: 'sp_dev',
    parent_tab_id: null,
    split_group_id: null,
    url: `${sandboxBaseUrl}/checkout`,
    title: 'Đơn hàng #VX-9021 (Safety Gate)',
    favicon_url: null,
    is_pinned: 0,
    is_frozen: 1,
    scroll_y: 0,
    estimated_ram_kb: 48,
    cached_summary: 'Form xác nhận đơn hàng 1,450,000 ₫ có gắn nút financial_submit.',
    last_active_at: now - 1_800_000,
    created_at: now - 1_800_000,
  });
  db.upsertTab({
    id: 'tab_research_1',
    space_id: 'sp_research',
    parent_tab_id: null,
    split_group_id: null,
    url: `${sandboxBaseUrl}/welcome`,
    title: 'Hybrid RRF & Matryoshka Int8',
    favicon_url: null,
    is_pinned: 1,
    is_frozen: 0,
    scroll_y: 0,
    estimated_ram_kb: 104_000,
    cached_summary: 'Nén vector 256-dim thành 260 bytes và hợp nhất xếp hạng BM25 + Vector.',
    last_active_at: now - 120_000,
    created_at: now - 120_000,
  });
  db.upsertTab({
    id: 'tab_finance_1',
    space_id: 'sp_finance',
    parent_tab_id: null,
    split_group_id: null,
    url: `${sandboxBaseUrl}/pricing`,
    title: 'So sánh Chi phí Cloud ($/GB)',
    favicon_url: null,
    is_pinned: 0,
    is_frozen: 0,
    scroll_y: 0,
    estimated_ram_kb: 94_000,
    cached_summary: 'Theo dõi biến động giá Cloud Storage theo tháng.',
    last_active_at: now - 300_000,
    created_at: now - 300_000,
  });

  // Seed Semantic Memory + ChronoGit Snapshots so Myers Diff works immediately
  const pricingPage = db.recordPageVisit({
    url: `${sandboxBaseUrl}/pricing`,
    title: 'Cloud Storage Pricing ($/GB)',
    cleanExcerpt: 'Starter $19/tháng, Pro Developer $69/tháng (API), Team $149/tháng.',
    spaceId: 'sp_dev',
    dwellSeconds: 75,
    visitedAt: now,
  });
  indexPageEmbedding(db, pricingPage.id, `${pricingPage.title} ${pricingPage.clean_excerpt}`, 'velox-hash-256-v1', now);

  const welcomePage = db.recordPageVisit({
    url: `${sandboxBaseUrl}/welcome`,
    title: 'Kiến trúc Velox & Prefix Cache',
    cleanExcerpt: 'Canonical Prefix Cache giảm 80% chi phí BYOK và bảo vệ 4 lớp trước Prompt Injection.',
    spaceId: 'sp_dev',
    dwellSeconds: 95,
    visitedAt: now - 5000,
  });
  indexPageEmbedding(db, welcomePage.id, `${welcomePage.title} ${welcomePage.clean_excerpt}`, 'velox-hash-256-v1', now - 5000);

  const chrono = new ChronoGitEngine(db);
  chrono.captureSnapshot({
    pageId: pricingPage.id,
    url: pricingPage.url,
    textContent: 'Starter: 100 GB — $19/tháng (Chưa có API)\nPro Developer: 500 GB — $49/tháng (Có API)\nTeam Cluster: 2,000 GB — $129/tháng',
    capturedAt: now - 86_400_000,
  });
  chrono.captureSnapshot({
    pageId: pricingPage.id,
    url: pricingPage.url,
    textContent: 'Starter: 100 GB — $19/tháng (Chưa có API)\nPro Developer: 500 GB — $69/tháng (Có REST + SSE)\nTeam Cluster: 2,000 GB — $149/tháng',
    capturedAt: now,
  });

  chrono.createBranch({
    spaceId: 'sp_dev',
    branchName: 'main',
    tabs: [
      { url: `${sandboxBaseUrl}/welcome`, title: 'Kiến trúc Velox & Prefix Cache' },
      { url: `${sandboxBaseUrl}/pricing`, title: 'Cloud Storage Pricing ($/GB)' },
    ],
    now,
  });

  // Seed default Local Ollama + BYOK provider entries (secrets kept only in OS Keychain)
  db.upsertProviderConfig({
    id: 'prov_ollama',
    provider_type: 'ollama',
    display_name: 'Local Ollama ($0)',
    base_url: 'http://127.0.0.1:11434',
    default_model: 'qwen2.5:7b',
    role_fast_model: 'qwen2.5:3b',
    role_balanced_model: 'qwen2.5:7b',
    role_reasoning_model: 'qwen2.5:14b',
    role_vision_model: null,
    keychain_ref_id: 'local.ollama.none',
    priority_order: 10,
    is_enabled: 1,
    updated_at: now,
  });
  db.upsertProviderConfig({
    id: 'prov_openai',
    provider_type: 'openai',
    display_name: 'OpenAI BYOK',
    base_url: 'https://api.openai.com/v1',
    default_model: 'gpt-4.1-mini',
    role_fast_model: 'gpt-4.1-nano',
    role_balanced_model: 'gpt-4.1-mini',
    role_reasoning_model: 'o3-mini',
    role_vision_model: 'gpt-4.1',
    keychain_ref_id: 'velox.byok.prov_openai',
    priority_order: 20,
    is_enabled: 0,
    updated_at: now,
  });
  db.upsertProviderConfig({
    id: 'prov_anthropic',
    provider_type: 'anthropic',
    display_name: 'Anthropic Claude BYOK',
    base_url: 'https://api.anthropic.com',
    default_model: 'claude-sonnet-4-5',
    role_fast_model: 'claude-haiku-4-5',
    role_balanced_model: 'claude-sonnet-4-5',
    role_reasoning_model: 'claude-sonnet-4-5',
    role_vision_model: 'claude-sonnet-4-5',
    keychain_ref_id: 'velox.byok.prov_anthropic',
    priority_order: 30,
    is_enabled: 0,
    updated_at: now,
  });
  db.upsertProviderConfig({
    id: 'prov_gemini',
    provider_type: 'gemini',
    display_name: 'Google Gemini BYOK',
    base_url: 'https://generativelanguage.googleapis.com',
    default_model: 'gemini-2.5-flash',
    role_fast_model: 'gemini-2.5-flash-lite',
    role_balanced_model: 'gemini-2.5-flash',
    role_reasoning_model: 'gemini-2.5-pro',
    role_vision_model: 'gemini-2.5-flash',
    keychain_ref_id: 'velox.byok.prov_gemini',
    priority_order: 40,
    is_enabled: 0,
    updated_at: now,
  });

  mcp.grantClient({
    clientId: 'claude_desktop',
    clientName: 'Claude Desktop (Local MCP)',
    allowedSpaces: ['sp_dev', 'sp_research'],
  });
}
