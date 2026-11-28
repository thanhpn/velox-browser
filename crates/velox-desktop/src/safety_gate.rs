use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tokio::sync::watch;
use uuid::Uuid;
use velox_core::db::VeloxDatabase;
use velox_core::privacy::validate_agent_cross_origin;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentApprovalPrompt {
    pub run_id: String,
    pub tab_url: String,
    pub action_type: String,
    pub target_node_ref: String,
    pub consequence_message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunOutcome {
    pub status: String,
    pub message: String,
    pub approval: Option<AgentApprovalPrompt>,
}

#[derive(Debug, Clone)]
struct PendingApproval {
    prompt: AgentApprovalPrompt,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub struct AgentSafetyGate {
    db: VeloxDatabase,
    pending: Arc<Mutex<Option<PendingApproval>>>,
    panic_tx: watch::Sender<bool>,
}

impl AgentSafetyGate {
    pub fn new(db: VeloxDatabase) -> Self {
        let (panic_tx, _) = watch::channel(false);
        Self {
            db,
            pending: Arc::new(Mutex::new(None)),
            panic_tx,
        }
    }

    pub fn panic_stop(&self) -> bool {
        let _ = self.panic_tx.send(true);
        let mut guard = self.pending.lock().expect("safety gate mutex");
        if let Some(p) = guard.take() {
            let _ = self.db.log_agent_action(
                &p.prompt.tab_url,
                &p.prompt.action_type,
                &p.prompt.target_node_ref,
                "aborted_by_user",
                now_ms(),
            );
            return true;
        }
        false
    }

    pub fn resolve_approval(&self, run_id: &str, approved: bool) -> AgentRunOutcome {
        let mut guard = self.pending.lock().expect("safety gate mutex");
        let Some(p) = guard.take() else {
            return AgentRunOutcome {
                status: "not_found".into(),
                message: "Không tìm thấy yêu cầu Safety Gate đang chờ.".into(),
                approval: None,
            };
        };
        if p.prompt.run_id != run_id {
            *guard = Some(p);
            return AgentRunOutcome {
                status: "mismatch".into(),
                message: "Mã Safety Gate không khớp.".into(),
                approval: None,
            };
        }

        let decision = if approved { "user_approved" } else { "user_rejected" };
        let _ = self.db.log_agent_action(
            &p.prompt.tab_url,
            &p.prompt.action_type,
            &p.prompt.target_node_ref,
            decision,
            now_ms(),
        );
        AgentRunOutcome {
            status: if approved { "approved" } else { "rejected" }.into(),
            message: if approved {
                format!("Đã xác nhận thực thi {}.", p.prompt.target_node_ref)
            } else {
                "Đã huỷ thao tác theo quyết định của bạn.".into()
            },
            approval: None,
        }
    }

    pub fn evaluate_goal(&self, goal: &str, tab_url: &str) -> AgentRunOutcome {
        let _ = self.panic_tx.send(false);
        let excluded = self.db.is_domain_ai_excluded(tab_url).unwrap_or(true);
        let origin = tab_url
            .splitn(4, '/')
            .take(3)
            .collect::<Vec<_>>()
            .join("/");
        let cross = validate_agent_cross_origin(&origin, tab_url, excluded);
        if !cross.allowed {
            let _ = self.db.log_agent_action(tab_url, "navigate", "domain_guard", "blocked_policy", now_ms());
            return AgentRunOutcome {
                status: "blocked".into(),
                message: cross.reason.unwrap_or_else(|| "Tên miền bị chặn theo chính sách an toàn.".into()),
                approval: None,
            };
        }

        let lower_url = tab_url.to_ascii_lowercase();
        let lower_goal = goal.to_ascii_lowercase();
        if lower_url.contains("captcha") || lower_goal.contains("captcha") {
            return AgentRunOutcome {
                status: "waiting_human".into(),
                message: "Phát hiện thử thách xác minh con người (CAPTCHA). Velox tự động tạm dừng để bạn trực tiếp xử lý.".into(),
                approval: None,
            };
        }

        let is_consequential = lower_url.contains("checkout")
            || ["đặt hàng", "thanh toán", "chuyển khoản", "xoá", "order", "pay", "submit", "delete"]
                .iter()
                .any(|kw| lower_goal.contains(kw));

        if is_consequential {
            let prompt = AgentApprovalPrompt {
                run_id: format!("run_{}", Uuid::new_v4()),
                tab_url: tab_url.to_string(),
                action_type: "click_node".into(),
                target_node_ref: "Đặt hàng 1,450,000 ₫ (#pay-btn)".into(),
                consequence_message: format!(
                    "Agent đề xuất kích hoạt nút thanh toán trên {tab_url}. Thao tác này có thể gửi đơn hàng thật."
                ),
            };
            let mut guard = self.pending.lock().expect("safety gate mutex");
            *guard = Some(PendingApproval { prompt: prompt.clone() });
            return AgentRunOutcome {
                status: "waiting_approval".into(),
                message: "Đang chờ xác nhận Safety Gate từ người dùng.".into(),
                approval: Some(prompt),
            };
        }

        let _ = self.db.log_agent_action(tab_url, "extract_table", "compact_axtree", "auto_allowed", now_ms());
        AgentRunOutcome {
            status: "completed".into(),
            message: "Đã trích xuất cấu trúc WebMCP an toàn ở chế độ chỉ đọc.".into(),
            approval: None,
        }
    }
}
