#[path = "../src/safety_gate.rs"]
mod safety_gate;
#[path = "../src/seed.rs"]
mod seed;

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
