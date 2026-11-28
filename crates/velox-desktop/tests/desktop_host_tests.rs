#[path = "../src/host_helpers.rs"]
mod host_helpers;
#[path = "../src/safety_gate.rs"]
mod safety_gate;
#[path = "../src/seed.rs"]
mod seed;

use host_helpers::{escape_html_text, resolve_provider_defaults, today_iso_utc, validate_preview_url};
use safety_gate::AgentSafetyGate;
use seed::seed_initial_workspace_if_empty;
use velox_core::db::VeloxDatabase;
use velox_mcp::VeloxMcpServer;

#[test]
fn desktop_seed_and_safety_gate_panic_stop_audit() {
    let db = VeloxDatabase::open_in_memory().unwrap();
    let mcp = VeloxMcpServer::new(db.clone(), None);
    seed_initial_workspace_if_empty(&db, &mcp, "http://127.0.0.1:41234");

    assert_eq!(db.list_spaces().unwrap().len(), 3);
    assert_eq!(db.list_essentials().unwrap().len(), 4);
    assert!(db.list_tabs_by_space(Some("sp_dev")).unwrap().len() >= 3);

    let gate = AgentSafetyGate::new(db.clone());

    // 1. Banking domain blocked
    let bank = gate.evaluate_goal("Chuyển khoản", "https://vietcombank.com.vn/transfer");
    assert_eq!(bank.status, "blocked");

    // 2. CAPTCHA challenge pauses cleanly for human (never bypassed)
    let cap = gate.evaluate_goal("Xác minh", "https://shop.example/captcha-check");
    assert_eq!(cap.status, "waiting_human");

    // 3. Checkout triggers Safety Gate -> User Approve -> then new run aborted via Panic Stop
    let out = gate.evaluate_goal("Đặt hàng", "http://127.0.0.1:41234/sandbox/checkout");
    assert_eq!(out.status, "waiting_approval");
    let run_id = out.approval.unwrap().run_id;
    assert_eq!(gate.resolve_approval(&run_id, false).status, "rejected");

    let out2 = gate.evaluate_goal("Đặt hàng", "http://127.0.0.1:41234/sandbox/checkout");
    assert_eq!(out2.status, "waiting_approval");
    assert!(gate.panic_stop());

    let aborted_count: i64 = db
        .with_conn(|conn| {
            conn.query_row(
                "SELECT COUNT(*) FROM agent_action_logs WHERE gate_decision='aborted_by_user'",
                [],
                |r| r.get(0),
            )
            .map_err(|e| velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string())))
        })
        .unwrap();
    assert_eq!(aborted_count, 1);
}

#[test]
fn host_helpers_provider_routing_date_and_ssrf_guard() {
    let (anth_url, anth_model) = resolve_provider_defaults("anthropic", None, None).unwrap();
    assert_eq!(anth_url, "https://api.anthropic.com");
    assert!(anth_model.contains("claude"));

    let (gem_url, gem_model) = resolve_provider_defaults("gemini", None, None).unwrap();
    assert!(gem_url.contains("generativelanguage.googleapis.com"));
    assert!(gem_model.contains("gemini"));

    assert!(resolve_provider_defaults("custom", Some("http://evil.local"), None).is_err());

    let today = today_iso_utc();
    assert_eq!(today.len(), 10);
    assert_eq!(&today[4..5], "-");
    assert_eq!(&today[7..8], "-");

    assert!(validate_preview_url("http://127.0.0.1:41234/sandbox/pricing", "http://127.0.0.1:41234").is_ok());
    assert!(validate_preview_url("https://developer.mozilla.org/vi/", "http://127.0.0.1:41234").is_ok());
    assert!(validate_preview_url("http://169.254.169.254/latest/meta-data", "http://127.0.0.1:41234").is_err());
    assert!(validate_preview_url("file:///etc/passwd", "http://127.0.0.1:41234").is_err());
    assert_eq!(escape_html_text("<script>\"a\"</script>"), "&lt;script&gt;&quot;a&quot;&lt;/script&gt;");
}
