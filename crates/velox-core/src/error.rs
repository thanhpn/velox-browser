use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VeloxErrorInfo {
    pub code: String,
    pub message_vi: String,
    pub recovery_action: String,
}

#[derive(Debug, Error)]
#[error("[{code}] {message_vi}")]
pub struct VeloxError {
    pub code: String,
    pub message_vi: String,
    pub recovery_action: String,
}

impl VeloxError {
    pub fn from_code(code: &str, detail: Option<&str>) -> Self {
        let info = resolve_velox_error(code);
        let msg = match detail {
            Some(d) if !d.is_empty() => format!("{} ({})", info.message_vi, d),
            _ => info.message_vi,
        };
        Self {
            code: info.code,
            message_vi: msg,
            recovery_action: info.recovery_action,
        }
    }

    pub fn info(&self) -> VeloxErrorInfo {
        VeloxErrorInfo {
            code: self.code.clone(),
            message_vi: self.message_vi.clone(),
            recovery_action: self.recovery_action.clone(),
        }
    }
}

pub fn resolve_velox_error(code: &str) -> VeloxErrorInfo {
    let (msg, action) = match code {
        "AI_KEY_MISSING" => (
            "Chưa cấu hình khoá API cho nhà cung cấp này.",
            "Mở cài đặt khoá BYOK",
        ),
        "AI_KEY_INVALID" => (
            "Khoá API không hợp lệ hoặc đã bị thu hồi từ nhà cung cấp.",
            "Cập nhật khoá",
        ),
        "AI_RATE_LIMITED" => (
            "Nhà cung cấp đang giới hạn tần suất gọi (Rate Limit).",
            "Chuyển model dự phòng",
        ),
        "AI_BUDGET_EXCEEDED" => (
            "Đã đạt hạn mức chi tiêu AI trong ngày để bảo vệ ví của bạn.",
            "Dùng AI cục bộ ($0)",
        ),
        "AI_LOCAL_DAEMON_OFFLINE" => (
            "Không tìm thấy dịch vụ Ollama/LM Studio đang chạy trên máy.",
            "Quét lại Ollama",
        ),
        "AI_CONTEXT_TOO_LARGE" => (
            "Nội dung các tab chọn vượt quá giới hạn độ dài của mô hình này.",
            "Tự rút gọn ngữ cảnh",
        ),
        "AI_DOMAIN_EXCLUDED" => (
            "Trang này thuộc nhóm nhạy cảm nên AI bị khoá quyền đọc tự động.",
            "Mở khoá tạm 1 lần",
        ),
        "AGENT_BLOCKED_SENSITIVE_DOMAIN" => (
            "Tác vụ tự động bị chặn trên tên miền nhạy cảm để đảm bảo an toàn.",
            "Tôi sẽ tự thao tác",
        ),
        "SYNC_PAIRING_EXPIRED" => (
            "Mã ghép đôi đã hết hạn để bảo vệ chuỗi đồng bộ.",
            "Tạo mã QR mới",
        ),
        "SYNC_DECRYPT_FAILED" => (
            "Không thể giải mã dữ liệu đồng bộ. Kiểm tra lại chuỗi 24 từ hoặc ghép đôi lại.",
            "Nhập lại 24 từ",
        ),
        _ => {
            return VeloxErrorInfo {
                code: code.to_string(),
                message_vi: format!(
                    "Đã xảy ra sự cố hệ thống ({code}). Vui lòng thử lại hoặc chuyển chế độ dự phòng."
                ),
                recovery_action: "Thử lại".to_string(),
            };
        }
    };
    VeloxErrorInfo {
        code: code.to_string(),
        message_vi: msg.to_string(),
        recovery_action: action.to_string(),
    }
}
