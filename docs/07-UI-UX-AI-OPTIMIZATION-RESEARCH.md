# 07. Nghiên cứu Sâu & Đặc tả Tối ưu Toàn diện UI, UX và Lõi AI (V1.1) — Velox Browser

Tài liệu tổng hợp các nâng cấp kiến trúc **UI (Thị giác & Công thái học)**, **UX (Không gian Ngữ cảnh Không Ma Sát)** và **AI Core (Tiết kiệm 75–90% Token BYOK, chuẩn `WebMCP` & Phòng thủ 4 Lớp)** dựa trên thực tế vận hành các trình duyệt AI thế hệ 2025–2026 (Dia, Perplexity Comet, Arc Search, W3C `WebMCP`).

---

## 1. Chẩn đoán Ba Điểm Nghẽn của Trình duyệt AI Thế hệ Đầu

1. **Hội chứng "Ngộp Thanh Bên" (Sidebar Fatigue):**
   - Để cả thanh tab dọc (`248px`) lẫn thanh AI Copilot (`340px`) mở thường trực trên màn hình `1280px` khiến khung đọc nội dung chỉ còn `692px` (~54% chiều rộng), buộc người dùng phải đóng tay liên tục hoặc mất tập trung khi đọc tài liệu dài.
2. **Ma sát Gõ Lệnh & Lệch Tầm Nhìn (Prompt Friction & Gaze Jumping):**
   - Các trình duyệt gắn chatbot bên cạnh ép người dùng tự nghĩ prompt, tự kéo mắt từ giữa màn hình sang rìa phải rồi quay lại tìm đoạn gốc. Với Mobile, việc mở AI thay thế cả màn hình đang đọc làm đứt mạch tiếp nhận thông tin.
3. **Đốt Token BYOK & Độ Trễ Vòng Lặp Agent:**
   - Gửi lại toàn bộ `AXTree` (`35–45 KB`) ở mỗi bước Agent (10 bước tốn `~100,000` input tokens) và thay đổi thứ tự prompt ở đầu mỗi lượt làm vô hiệu hoá bộ nhớ đệm tiền tố (Prefix Cache) của Anthropic/OpenAI/Gemini/DeepSeek.

---

## 2. Mười Tinh chỉnh Đột phá về UI & Công thái học

| Mã | Nguyên tắc Tối ưu | Quy định Kỹ thuật Đo được | Nền tảng |
|---|---|---|---|
| **UI-01** | **Ngân sách Không gian Đọc `>= 88%`** | Thanh bên trái thu gọn xuống dải biểu tượng `56px`; thanh AI Copilot mặc định đóng ở chế độ đọc và chỉ mở khi gọi, giữ diện tích hiển thị trang web `>= 88%` chiều rộng trên màn hình `1280px`. | Desktop |
| **UI-02** | **Thanh Công cụ Biến hình Theo 5 Persona** | Khi đổi Persona hoặc Space, dải ngữ cảnh đầu viewport (`36px`) tự biến hình thành bộ công cụ đặc thù của đúng nghề đó (`DevLens`, `Academic Lens`, `Market Table Engine`, `Multi-Session Switcher`, `Khiên An Toàn`) thay vì chỉ đổi màu nhấn. | All |
| **UI-03** | **Tín hiệu Trực tiếp Trên Trang (On-Page Target Ring)** | Khi Agent Safety Gate tạm dừng trước hành động nhạy cảm, chính phần tử mục tiêu trên trang web hiện viền cảnh báo đứt nét `2px` kèm nhãn nút duyệt tại chỗ. | Desktop / Mobile |
| **UI-04** | **Inline Selection Result Card** | Quét chọn văn bản trên trang mở Selection Lens ngay sát vùng chọn; bấm *Giải thích* hoặc *Bóc bảng* hiển thị thẻ kết quả ngay dưới đoạn văn mà không cần mở Sidebar phải. | Desktop |
| **UI-05** | **True 3-Snap Sliding Bottom Sheet** | AI Sheet trên iOS/Android trượt phủ ở đáy ở 3 nấc (`Peek 30%`, `Half 55%`, `Full 92%`) bằng `transform: translateY(...)`, giữ nguyên bài báo hiển thị phía trên để đối chiếu. | iOS / Android |
| **UI-06** | **Scroll-Aware Compact Bar (`34px`)** | Khi người dùng cuộn đọc xuống trên di động, thanh điều hướng đáy `88pt/dp` thu gọn mượt thành viên thuốc mảnh `34pt/dp` hiển thị tên miền + `% tiến độ đọc`; chạm 1 lần bung lại đầy đủ. | iOS / Android |
| **UI-07** | **Dynamic Island / Live Pill Cho Commute Audio** | Khi phát âm thanh đọc tóm tắt bài viết ở nền, Dynamic Island (iOS) / Notification Pill (Android) hiển thị trạng thái sóng âm và tốc độ đọc (`1.25x`) trực tiếp không che nội dung. | iOS / Android |
| **UI-08** | **Chuyển động Thuần GPU (`120–200ms`)** | Thu gọn thanh bên, mở Sheet và thu thanh đáy chỉ biến đổi `transform` và `opacity` theo đường cong `cubic-bezier(0.16, 1, 0.3, 1)`, đạt `0` Layout Reflow và tự tắt khi bật `prefers-reduced-motion`. | All |
| **UI-09** | **Ước tính Chi phí Trước Khi Gửi (`Pre-Send Badge`)** | Ngay phía trên nút Gửi của AI Copilot luôn hiển thị `~tokens`, tỷ lệ trúng Prefix Cache (`Cache Hit %`) và chi phí ước tính chính xác tới `\$0.0001` (hoặc `\$0.00` với Ollama/On-Device). | All |
| **UI-10** | **Tính Nhất quán Dấu Tiếng Việt & Thang Chữ Đóng** | Toàn bộ 5 Persona giữ nguyên thang chữ 6 bậc và bảo đảm độ tương phản `>= 4.5:1` ở cả 3 trạng thái `Theo hệ thống` (không nhãn), `Sáng`, `Tối`. | All |

---

## 3. Tám Quy luật UX Không Ma Sát (Beyond-Sidebar Ambient UX)

1. **`velox://newtab` — Trang Bắt đầu Cục bộ `0ms` & Tiếp nối Ngữ cảnh:** Không gọi mạng lúc mở tab mới; hiển thị ngay các phiên làm việc dang dở từ SQLite cục bộ, thanh nhập ý định thống nhất ở tâm màn hình và nút **"Browse for Me"**.
2. **Chế độ *"Browse for Me"* (Ephemeral Synthesis Page):** Khi người dùng nhập câu hỏi tìm hiểu nhiều khía cạnh, trình duyệt tự mở/đọc song song `3–5` trang kết quả hàng đầu ở luồng nền và dựng thành **1 trang tổng hợp sạch không quảng cáo** gồm: tóm tắt đầu trang, bảng so sánh tiêu chí, và các thẻ nguồn `[1][2][3]` bấm nhảy tới trang gốc.
3. **Ngăn chọn Ngữ cảnh Trước Khi Gửi (`@tabs` Chip Picker):** Người dùng thấy rõ từng tab đang được đính kèm vào câu hỏi (có thể bấm `✕` bỏ bớt tab không liên quan để giảm token và tăng độ chính xác).
4. **Hành động Xác nhận Rõ Hậu quả:** Mọi thao tác nguy hiểm (gửi thanh toán trên Agent, thu hồi thiết bị đồng bộ, xoá lịch sử tên miền) không hỏi chung chung *"Bạn có chắc không?"* mà nêu rõ số tiền, tên thiết bị hoặc phạm vi dữ liệu bị ảnh hưởng.
5. **Dịch Song Ngữ Không Đè Mất Bối cảnh:** Chèn khối dịch dịu ngay bên dưới đoạn văn gốc và bỏ qua 100% các thẻ `<code>`, `<pre>`, `<math>`.
6. **Phản hồi Tức thì Dưới `300ms`:** Các nút chuyển Space, đóng băng tab, bật/tắt PII Redactor phản hồi giao diện tức thời; trạng thái chờ AI dùng khung xương giữ đúng chiều cao thẻ để tránh nhảy layout.
7. **Thử Lại & Dự phòng Một Chạm Khi Lỗi:** Mọi lỗi từ hãng AI đều hiện đúng mã lỗi tiếng Việt chuẩn kèm nút **"Chuyển sang Ollama cục bộ (\$0)"** hoặc **"Dùng model dự phòng"**.
8. **Onboarding Không Rào Cản:** Khởi đầu trong `< 30 giây` với nút "Bỏ qua" rõ ràng cho phần nhập dữ liệu và cắm API Key.

---

## 4. Kiến trúc Tối ưu Lõi AI Thế hệ 2 trong `velox-core`

```mermaid
flowchart TB
    Input["Truy vấn Người dùng / Tác vụ Agent"] --> Intent["Bộ Phân loại Ý định (< 15ms)"]
    Intent -->|URL| Direct["Điều hướng Chromium Trực tiếp (0ms AI)"]
    Intent -->|Hỏi / Tóm tắt| Prewarm["Speculative Context Cache (Đọc sẵn khi dừng >= 5s)"]
    Intent -->|Tự động hoá Web| CheckMCP{"Trang có WebMCP navigator.modelContext?"}

    CheckMCP -->|Có| WebMCP["Gọi Tool JSON Schema (0 token đọc DOM)"]
    CheckMCP -->|Không| DiffAX["Chụp Differential AXTree Patch (1.5-3 KB/bước)"]

    Prewarm & WebMCP & DiffAX --> Sanitize["Lọc DOM Tàng hình + PII & Secret Redactor"]
    Sanitize --> Prefix["Đóng gói Canonical Prefix Cache [System+Persona | TabContext | Query]"]
    Prefix --> Budget["Kiểm tra Trần micro_usd + Chọn Tier (Ollama / Cloud BYOK)"]
    Budget --> Gate{"Safety Gate (consequentialHint / risk_level)"}
    Gate -->|An toàn| Exec["Thực thi & Cập nhật cached_input_tokens"]
    Gate -->|Nhạy cảm| HITL["Khoá cứng + Highlight Nút Trên Trang Chờ Duyệt"]
```

### 4.1. Giao thức Kép: `WebMCP` (`navigator.modelContext`) + `Differential AXTree Patch`
- **Luồng 1 (`WebMCP` Native Discovery):** Đối với các website hỗ trợ chuẩn `WebMCP`, trình duyệt đọc trực tiếp danh sách công cụ và JSON Schema từ `navigator.modelContext` (`0` tốn token phân tích HTML), truyền trực tiếp cờ `consequentialHint` vào Safety Gate.
- **Luồng 2 (`Differential AXTree Patch`):** Với các website truyền thống, từ bước thứ 2 trở đi của Agent, `velox-core` chỉ tính toán phần chênh lệch (thêm/sửa/xoá node) so với `AXTree` bước trước, giảm dung lượng payload từ `35–45 KB` xuống còn `1.5–3 KB` mỗi bước (**tiết kiệm `75%` đến `90%` token vòng lặp Agent**).

### 4.2. Canonical Prompt Prefix Caching (Giảm `75–90%` Chi phí Input BYOK)
`velox-core` đóng gói byte đầu vào theo đúng thứ tự bất biến để đạt tỷ lệ trúng Cache cao nhất trên Anthropic Prompt Caching, OpenAI Prompt Caching, Gemini Context Caching và DeepSeek Context Caching:
1. **Khối 1 (Bất biến dài hạn):** `System Prompt + Persona Rules` (đóng dấu Cache Breakpoint #1).
2. **Khối 2 (Bất biến theo phiên đọc):** Nội dung các Tab đã ghim ở dạng tĩnh sắp xếp cố định theo `tab_id` tăng dần — tuyệt đối không chèn dấu thời gian động `now()` vào Khối 1 hay Khối 2! (đóng dấu Cache Breakpoint #2).
3. **Khối 3 (Biến thiên):** Chỉ câu hỏi mới nhất của người dùng hoặc `AXTree Diff` của bước hiện tại.

### 4.3. Speculative Context Pre-Warming & Matryoshka `Int8` 256-dim Vectors
- **Speculative Pre-Warming:** Khi người dùng dừng cuộn trên một trang đọc được `>= 5 giây` (và trang không nằm trong danh sách loại trừ ngân hàng/ẩn danh), worker nền bóc tách sẵn `Readability` + `Compact AXTree` vào bộ nhớ đệm RAM ngắn hạn (`TTL 10 phút`). Khi người dùng bấm nút AI hoặc chọn văn bản, độ trễ chuẩn bị ngữ cảnh giảm từ `80ms` xuống **`0ms`**.
- **Lượng tử hoá Vector `Int8 256-dim`:** Nén vector nhúng từ `float32 1536-dim` (`6,144 bytes/trang`) xuống `Int8 256-dim` (`256 bytes/trang`, giảm **95.8% dung lượng ổ đĩa**). Lưu `100,000` trang lịch sử ngữ nghĩa chỉ tốn **`~25.6 MB`** thay vì `614 MB`, và độ trễ tìm kiếm cosine trên CPU giảm xuống `< 8ms`.

### 4.4. Kiến trúc Phòng thủ Prompt Injection 4 Lớp (Chạy Tất Định Trong Rust)
1. **Lớp 1 — Invisible DOM Sanitizer:** Trước khi tạo ngữ cảnh cho AI, loại bỏ toàn bộ nút văn bản ẩn về thị giác (`display:none`, `visibility:hidden`, `opacity < 0.05`, `font-size < 2px`, kích thước bounding box `0x0`, hoặc văn bản có độ tương phản `< 1.1:1` trùng màu nền).
2. **Lớp 2 — Session-Nonce Delimiters:** Bọc toàn bộ nội dung trang web trong thẻ gắn mã ngẫu nhiên sinh mới theo từng phiên chạy `<untrusted_ctx_a9f3c2 ...> ... </untrusted_ctx_a9f3c2>` (trang web không thể đoán trước nonce để đóng thẻ giả).
3. **Lớp 3 — PII & Secret Redactor:** Thay thế toàn bộ khoá bí mật, biến `.env`, số thẻ hợp lệ Luhn trước khi rời khỏi máy.
4. **Lớp 4 — Cross-Origin Exfiltration Guard:** Tại tầng mạng Rust, nếu trong chuỗi ngữ cảnh vừa đọc xuất hiện một URL/tên miền mới phát sinh từ trang web không tin cậy mà Agent cố gọi `navigate` hoặc chèn dữ liệu vào URL query gửi sang tên miền đó, hàm `PolicyCheck` khoá chặn tức thì.
