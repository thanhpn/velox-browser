# 06. Giao thức AI BYOK, Tường lửa PII & Agent An toàn — Velox Browser

Tài liệu đặc tả giao diện hợp nhất `LLMProviderAdapter` trong `velox-core`, bảng mã lỗi nghiệp vụ tiếng Việt tập trung, quy tắc lọc thông tin nhạy cảm (`PII & Secret Redactor`) và giao thức điều khiển Agent an toàn qua `Compact AXTree`.

---

## 1. Giao diện Chuẩn hoá Nhà cung cấp AI (`LLMProviderAdapter`)

Mọi nhà cung cấp đám mây lẫn cục bộ đều triển khai cùng một hợp đồng dữ liệu thống nhất tại `velox-core/src/router`:

```typescript
export type ModelRole = 'fast' | 'balanced' | 'reasoning' | 'vision';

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

export interface UnifiedChatRequest {
  requestId: string;
  role: ModelRole;
  systemPrompt: string;
  messages: Array<{
    sender: 'user' | 'assistant' | 'tool';
    text: string;
    untrustedPageContext?: Array<{
      tabId: string;
      url: string;
      title: string;
      extractedText: string; // Luôn được PII Redactor lọc trước khi đóng gói
    }>;
  }>;
  maxOutputTokens: number;
  temperature: number;
  allowFallback: boolean;
}

export interface UnifiedStreamChunk {
  requestId: string;
  deltaText: string;
  modelUsed: string;
  providerId: string;
  finishReason?: 'stop' | 'length' | 'error';
  usage?: {
    inputTokens: number;
    outputTokens: number;
    estimatedCostMicroUsd: number;
  };
}
```

### Quy tắc Định tuyến & Chuỗi Dự phòng (Routing & Fallback)
1. **Ưu tiên On-Device / Local nếu được gán cho `fast`:** Tác vụ đặt tên nhóm tab, gợi ý lệnh, đặt tên file tải về chạy qua Ollama (`127.0.0.1:11434`) hoặc Apple Foundation Models / Gemma Nano trước để giữ chi phí `\$0`.
2. **Kiểm tra Ngân sách Trước Khi Gửi:** Truy vấn tổng `cost_micro_usd` của ngày hiện tại từ `token_usage_ledger`. Nếu `>= daily_budget_micro_usd`, từ chối ngay ở client (chỉ cho phép gọi tiếp nếu chọn model cục bộ `cost = 0`).
3. **Thử lại & Dự phòng:** Nếu gặp HTTP `429` hoặc `503`/`504`, thực hiện backoff `500ms` rồi `1500ms`. Vẫn lỗi và `allowFallback == true` → chuyển sang nhà cung cấp tiếp theo có `is_enabled = 1` theo `priority_order`, đồng thời phát nhãn thông báo đổi model ngay trên tin nhắn trả lời.

---

## 2. Bảng Mã Lỗi Nghiệp vụ Tập trung (Tiếng Việt Nhất quán)

Toàn bộ Desktop, iOS và Android dùng chung một từ điển mã lỗi duy nhất xuất ra từ `velox-core` (mã lạ chưa dịch hiển thị thông báo chung kèm chính mã lỗi đó, không nuốt lỗi):

| Mã Lỗi (`error_code`) | Nguyên nhân Kỹ thuật | Thông điệp Hiển thị Người dùng | Hành động Khắc phục Kèm Theo |
|---|---|---|---|
| `AI_KEY_MISSING` | Chưa có khoá trong OS Keychain cho provider đang chọn | Chưa cấu hình khoá API cho nhà cung cấp này. | Nút **"Mở cài đặt khoá BYOK"** |
| `AI_KEY_INVALID` | Nhà cung cấp trả HTTP `401`/`403` | Khoá API không hợp lệ hoặc đã bị thu hồi từ nhà cung cấp. | Nút **"Cập nhật khoá"** |
| `AI_RATE_LIMITED` | Nhà cung cấp trả HTTP `429` sau tối đa 2 lần thử lại | Nhà cung cấp đang giới hạn tần suất gọi (Rate Limit). | Nút **"Chuyển model dự phòng"** / **"Thử lại"** |
| `AI_BUDGET_EXCEEDED` | Tổng `cost_micro_usd` chạm trần ngày/tháng đã cài | Đã đạt hạn mức chi tiêu AI trong ngày để bảo vệ ví của bạn. | Nút **"Dùng AI cục bộ (\$0)"** / **"Điều chỉnh trần"** |
| `AI_LOCAL_DAEMON_OFFLINE` | Không kết nối được `127.0.0.1:11434` hoặc `1234` | Không tìm thấy dịch vụ Ollama/LM Studio đang chạy trên máy. | Nút **"Quét lại"** + hướng dẫn bật daemon |
| `AI_CONTEXT_TOO_LARGE` | Tổng token đầu vào vượt cửa sổ ngữ cảnh của model | Nội dung các tab chọn vượt quá giới hạn độ dài của mô hình này. | Nút **"Tự rút gọn ngữ cảnh"** / **"Bỏ bớt tab"** |
| `AI_DOMAIN_EXCLUDED` | Tên miền nằm trong `AI Exclusion List` (Ngân hàng/Y tế) | Trang này thuộc nhóm nhạy cảm nên AI bị khoá quyền đọc tự động. | Giải thích lý do bảo vệ dữ liệu (nút cho phép đọc tạm 1 lần nếu người dùng chủ động mở khoá) |
| `AGENT_BLOCKED_SENSITIVE_DOMAIN` | Agent cố điều hướng tới trang tài chính bị khoá | Tác vụ tự động bị chặn trên tên miền nhạy cảm để đảm bảo an toàn. | Nút **"Tôi sẽ tự thao tác"** |
| `SYNC_PAIRING_EXPIRED` | Mã QR ghép đôi vượt quá `180 giây` | Mã ghép đôi đã hết hạn để bảo vệ chuỗi đồng bộ. | Nút **"Tạo mã QR mới"** |
| `SYNC_DECRYPT_FAILED` | Sai 24 từ khôi phục hoặc khoá phiên đã bị thu hồi | Không thể giải mã dữ liệu đồng bộ. Kiểm tra lại chuỗi 24 từ hoặc ghép đôi lại. | Nút **"Nhập lại 24 từ"** |

---

## 3. Tường lửa Quyền riêng tư (`PII & Secret Redactor`)

Chạy bắt buộc ngay trong `velox-core` trước khi bất kỳ byte văn bản nào đi ra API đám mây (có thể tắt riêng từng quy tắc đối với Local Ollama trên máy cá nhân):

| Nhóm Dữ liệu Nhạy cảm | Quy tắc Nhận diện | Chuỗi Thay Thế |
|---|---|---|
| **Khoá API & Token** | Regex: `sk-[a-zA-Z0-9_-]{20,}`, `AIza[0-9A-Za-z_-]{35}`, `ghp_[A-Za-z0-9]{36}`, `AKIA[0-9A-Z]{16}`, `Bearer\s+[A-Za-z0-9._-]{20,}` | `[REDACTED_SECRET_#N]` |
| **Biến môi trường (`.env`)** | Dòng dạng `^[A-Z0-9_]*(KEY\|SECRET\|TOKEN\|PASSWORD\|DSN)\s*=\s*\S+` | `<KEY_NAME>=[REDACTED_ENV_#N]` |
| **Số thẻ thanh toán** | Chuỗi 13–19 chữ số (cho phép dấu `-` hoặc khoảng trắng) vượt qua thuật toán kiểm tra **Luhn** | `[REDACTED_CARD_#N]` |
| **Email / SĐT (Tuỳ chọn bật mặc định cho Persona Phổ thông)** | Email chuẩn RFC và số điện thoại Việt Nam `(\+84\|0)(3\|5\|7\|8\|9)[0-9]{8}` | `[REDACTED_EMAIL_#N]` / `[REDACTED_PHONE_#N]` |

---

## 4. Giao thức Agent Điều khiển Web Qua `WebMCP`, `Differential AXTree` & Cổng Phanh An Toàn

### 4.1. Định dạng `WebMCP` & `Compact AXTree Snapshot / Diff Patch`
Agent ưu tiên đọc danh sách công cụ có cấu trúc do trang web khai báo qua chuẩn **`WebMCP` (`navigator.modelContext`)**; nếu trang web không khai báo WebMCP, hệ thống dùng `Compact AXTree` ở bước 1 và gửi bản chênh lệch `AxTreeDiffPatch` từ bước 2 trở đi (giảm 75–90% token):

```typescript
export interface WebMcpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    consequentialHint?: boolean; // true -> ép dừng tại Safety Gate
    untrustedContentHint?: boolean;
  };
}

export interface AxTreeDiffPatch {
  baseSnapshotSeq: number;
  targetSnapshotSeq: number;
  addedNodes: Array<{ id: number; role: string; label: string; value?: string; riskLevel?: string }>;
  updatedNodes: Array<{ id: number; value?: string; checked?: boolean }>;
  removedNodeIds: number[];
}
```

```text
[PAGE] url="https://shop.example/checkout" title="Xác nhận đơn hàng"
[#1] heading "Chi tiết thanh toán"
[#2] textbox "Họ và tên" value="Nguyễn Văn A"
[#3] textbox "Địa chỉ nhận hàng" value="" required=true
[#4] radio "Thanh toán khi nhận hàng (COD)" checked=true
[#5] radio "Thẻ nội địa / QR" checked=false
[#6] button "Đặt hàng 1,450,000 ₫" risk_level="financial_submit"
```

### 4.2. Máy Trạng thái Cổng Phanh An Toàn (`Safety Gate`)

```mermaid
stateDiagram-v2
    [*] --> Planning: "Người dùng giao tác vụ"
    Planning --> Observing: "Đọc Compact AXTree (<untrusted_page_content>)"
    Observing --> PolicyCheck: "LLM đề xuất bước tiếp theo (ví dụ click_node #6)"
    PolicyCheck --> Executing: "Thao tác an toàn (cuộn, đọc, lọc, điền ô tìm kiếm)"
    PolicyCheck --> WaitingApproval: "Thao tác có risk_level (thanh toán, gửi form, xoá, đổi quyền)"
    Executing --> Observing: "Hoàn tất bước -> Cập nhật log"
    WaitingApproval --> Executing: "Người dùng bấm Xác nhận rõ hậu quả"
    WaitingApproval --> Aborted: "Người dùng từ chối"
    Observing --> Aborted: "Người dùng bấm Esc / Panic Stop (<= 50ms)"
    Executing --> Completed: "Đạt mục tiêu hoặc tối đa 15 bước"
    Completed --> [*]
    Aborted --> [*]
```

- **Quy tắc chống Prompt Injection 4 lớp:** Trước khi trích xuất, **Invisible DOM Sanitizer** loại bỏ mọi phần tử `display:none`, `opacity < 0.05`, `font-size < 2px` hoặc trùng màu nền; sau đó `PII Redactor` che dữ liệu nhạy cảm; toàn bộ dữ liệu trang web được bọc trong thẻ gắn **Session Nonce** ngẫu nhiên `<untrusted_ctx_<session_nonce> tab_id="..."> ... </untrusted_ctx_<session_nonce>>` kèm bộ kiểm duyệt `Cross-Origin Exfiltration Guard` ở hàm `PolicyCheck` của Rust chặn mọi lệnh chuyển hướng hoặc rò rỉ dữ liệu phát sinh từ nội dung web.
