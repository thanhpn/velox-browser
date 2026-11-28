use velox_core::chrono::{ChronoGitEngine, SessionBranchTabItem};
use velox_core::db::VeloxDatabase;
use velox_core::memory::index_page_embedding;
use velox_core::sync::HybridLogicalClock;
use velox_core::types::{
    AiProviderConfigRecord, GlobalEssentialRecord, MorphRecipeRecord, SpaceRecord, TabStateRecord,
};
use velox_mcp::VeloxMcpServer;

pub fn seed_initial_workspace_if_empty(
    db: &VeloxDatabase,
    mcp: &VeloxMcpServer,
    base_url: &str,
) {
    if db.list_spaces().map(|v| !v.is_empty()).unwrap_or(false) {
        return;
    }

    let now = 1_764_300_000_000i64;
    let mut clock = HybridLogicalClock::new("velox-desktop-seed", now as u64);

    let spaces = [
        ("sp_dev", "Kỹ thuật Dev", "⌘", "dev", "persist:space-dev", 1, 0),
        ("sp_research", "Nghiên cứu AI", "◈", "research", "persist:space-research", 0, 1),
        ("sp_finance", "Tài chính & Đời sống", "◎", "finance", "persist:space-finance", 0, 2),
    ];
    for (id, name, icon, persona, part, keep_alive, sort_order) in spaces {
        let _ = db.upsert_space(&SpaceRecord {
            id: id.into(),
            name: name.into(),
            icon: icon.into(),
            persona: persona.into(),
            accent_token: "--accent".into(),
            session_partition: part.into(),
            keep_alive,
            sort_order,
            hlc_ts: clock.tick(now as u64),
            updated_at: now,
            deleted_at: None,
        });
    }

    let essentials = [
        ("ess_1", 0, format!("{base_url}/sandbox/welcome"), "Velox Lab", "⚡"),
        ("ess_2", 1, format!("{base_url}/sandbox/pricing"), "Bảng giá", "📊"),
        ("ess_3", 2, format!("{base_url}/sandbox/checkout"), "Checkout", "🛡"),
        ("ess_4", 3, "https://developer.mozilla.org".to_string(), "MDN Docs", "📘"),
    ];
    for (id, slot, url, title, icon) in essentials {
        let _ = db.upsert_essential(&GlobalEssentialRecord {
            id: id.into(),
            slot_index: slot,
            url,
            title: title.into(),
            icon: icon.into(),
            created_at: now,
        });
    }

    let tabs = [
        (
            "tab_welcome",
            "sp_dev",
            None,
            format!("{base_url}/sandbox/welcome"),
            "Kiến trúc Velox & Prefix Cache",
            1,
            0,
            112_000,
            "Phân tích Prefix Cache, Bloom Adblock <= 40us và Pre-DOM Pruning.",
        ),
        (
            "tab_pricing",
            "sp_dev",
            Some("tab_welcome"),
            format!("{base_url}/sandbox/pricing"),
            "Cloud Storage Pricing ($/GB)",
            0,
            0,
            98_000,
            "Starter $19 (100GB), Pro Developer $69 (500GB + API), Team $149 (2TB).",
        ),
        (
            "tab_checkout",
            "sp_dev",
            None,
            format!("{base_url}/sandbox/checkout"),
            "Đơn hàng #VX-9021 (Safety Gate)",
            0,
            1,
            48,
            "Form xác nhận đơn hàng 1,450,000 ₫ gắn nút financial_submit.",
        ),
        (
            "tab_research_1",
            "sp_research",
            None,
            format!("{base_url}/sandbox/welcome"),
            "Hybrid RRF & Matryoshka Int8",
            1,
            0,
            104_000,
            "Nén vector 256-dim thành 260 bytes và hợp nhất xếp hạng BM25 + Vector.",
        ),
        (
            "tab_finance_1",
            "sp_finance",
            None,
            format!("{base_url}/sandbox/pricing"),
            "So sánh Chi phí Cloud ($/GB)",
            0,
            0,
            94_000,
            "Theo dõi biến động giá Cloud Storage theo tháng.",
        ),
    ];
    for (id, sp, parent, url, title, pinned, frozen, ram_kb, summary) in tabs {
        let _ = db.upsert_tab(&TabStateRecord {
            id: id.into(),
            space_id: sp.into(),
            parent_tab_id: parent.map(str::to_string),
            split_group_id: None,
            url,
            title: title.into(),
            favicon_url: None,
            is_pinned: pinned,
            is_frozen: frozen,
            scroll_y: 0,
            estimated_ram_kb: ram_kb,
            cached_summary: Some(summary.into()),
            last_active_at: now,
            created_at: now,
        });
    }

    if let Ok(pricing_page) = db.record_page_visit(
        &format!("{base_url}/sandbox/pricing"),
        "Cloud Storage Pricing ($/GB)",
        "Starter $19/tháng, Pro Developer $69/tháng (API), Team $149/tháng.",
        Some("sp_dev"),
        75,
        now,
    ) {
        let _ = index_page_embedding(
            db,
            &pricing_page.id,
            &format!("{} {}", pricing_page.title, pricing_page.clean_excerpt),
            "velox-hash-256-v1",
            now,
        );
        let chrono = ChronoGitEngine::new(db);
        let _ = chrono.capture_snapshot(
            &pricing_page.id,
            &pricing_page.url,
            "Starter: 100 GB — $19/tháng (Chưa có API)\nPro Developer: 500 GB — $49/tháng (Có API)\nTeam Cluster: 2,000 GB — $129/tháng",
            "text_cas",
            now - 86_400_000,
        );
        let _ = chrono.capture_snapshot(
            &pricing_page.id,
            &pricing_page.url,
            "Starter: 100 GB — $19/tháng (Chưa có API)\nPro Developer: 500 GB — $69/tháng (Có REST + SSE)\nTeam Cluster: 2,000 GB — $149/tháng",
            "text_cas",
            now,
        );
        let _ = chrono.create_branch(
            "sp_dev",
            "main",
            None,
            &[
                SessionBranchTabItem {
                    url: format!("{base_url}/sandbox/welcome"),
                    title: "Kiến trúc Velox & Prefix Cache".into(),
                    scroll_y: 0,
                },
                SessionBranchTabItem {
                    url: format!("{base_url}/sandbox/pricing"),
                    title: "Cloud Storage Pricing ($/GB)".into(),
                    scroll_y: 0,
                },
            ],
            now,
        );
    }

    let _ = db.upsert_provider_config(&AiProviderConfigRecord {
        id: "prov_ollama".into(),
        provider_type: "ollama".into(),
        display_name: "Local Ollama ($0)".into(),
        base_url: "http://127.0.0.1:11434".into(),
        default_model: "qwen2.5:7b".into(),
        role_fast_model: Some("qwen2.5:3b".into()),
        role_balanced_model: Some("qwen2.5:7b".into()),
        role_reasoning_model: Some("qwen2.5:14b".into()),
        role_vision_model: None,
        keychain_ref_id: "local.ollama.none".into(),
        priority_order: 10,
        is_enabled: 1,
        updated_at: now,
    });
    for (id, pt, name, url, model, order) in [
        ("prov_openai", "openai", "OpenAI BYOK", "https://api.openai.com/v1", "gpt-4.1-mini", 20),
        ("prov_anthropic", "anthropic", "Anthropic Claude BYOK", "https://api.anthropic.com", "claude-sonnet-4-5", 30),
        ("prov_gemini", "gemini", "Google Gemini BYOK", "https://generativelanguage.googleapis.com", "gemini-2.5-flash", 40),
    ] {
        let _ = db.upsert_provider_config(&AiProviderConfigRecord {
            id: id.into(),
            provider_type: pt.into(),
            display_name: name.into(),
            base_url: url.into(),
            default_model: model.into(),
            role_fast_model: Some(model.into()),
            role_balanced_model: Some(model.into()),
            role_reasoning_model: Some(model.into()),
            role_vision_model: None,
            keychain_ref_id: format!("velox.byok.{id}"),
            priority_order: order,
            is_enabled: 0,
            updated_at: now,
        });
    }

    let _ = db.upsert_morph_recipe(&MorphRecipeRecord {
        id: "morph_pricing_table".into(),
        domain: "127.0.0.1".into(),
        url_pattern: "/sandbox/pricing".into(),
        title: "So sánh $/GB lọc gói hỗ trợ API".into(),
        extractor_spec_json: r#"{"selector":"table tbody tr","columns":["Gói","Dung lượng","Giá/tháng","API"]}"#.into(),
        sandbox_bundle_code: "return rows.filter(r => r[3].includes('Có'));".into(),
        schema_hash: "blake3_demo_pricing_v1".into(),
        is_auto_apply: 1,
        updated_at: now,
    });

    let _ = mcp.grant_client("claude_desktop", "Claude Desktop (Local MCP)", &["sp_dev", "sp_research"], false);
}
