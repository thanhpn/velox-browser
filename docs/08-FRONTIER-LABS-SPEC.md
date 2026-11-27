# 08. Đặc tả Kỹ thuật 6+1 Tính năng Đột phá Thế hệ Mới (`Frontier Labs`) — Velox Browser

Tài liệu phân tích tính khả thi thực chiến, các bẫy bảo mật/hiệu năng cần tránh và thiết kế kiến trúc chi tiết để triển khai **6 tính năng tương lai + Cổng Local MCP & Companion Extension Bridge** ngay trên nền tảng `velox-core` (Rust) + Native OS Shells (PC, Mac, iOS, Android) mà **không cần viết lại nhân Blink/WebKit**.

---

## 1. Bảng Đánh giá Khả thi & Phân bổ Nền tảng

| Tính năng | Tên mã Velox | Công nghệ Thực thi Cốt lõi | Desktop (Mac/PC) | iOS Native | Android Native | Độ phức tạp |
|---|---|---|---|---|---|---|
| **1. Live DOM Compiler & Personal Mashup** | `Velox Morph` | `AXTree` Data Snapshot + Sandbox `velox-morph://` (`<iframe sandbox="allow-scripts">` opaque origin) + `morph_recipes` SQLite | ✅ Đầy đủ (Phủ trang + Mashup đa tab) | ✅ Morph Card trong Bottom Sheet | ✅ Morph Card + WebView Overlay | Trung bình |
| **2. "Git" Lịch sử & Session Branching** | `ChronoGit` | `BLAKE3` CAS + nén Zstd + Myers Diff trong Rust + Đồ thị DAG tab (`chrono_snapshots`, `session_branches`) | ✅ Đầy đủ (`text_cas` tự động + `dom_cas` theo dõi) | ✅ Đồng bộ nhánh + Diff văn bản | ✅ Đồng bộ nhánh + Diff văn bản | Trung bình |
| **3. Bộ não Ngữ nghĩa Chạy Ngầm** | `Velox Cortex` | `Int8` 256-dim Vector (`256B/trang`) + FTS5 + Ambient Whisper Pill (`cosine >= 0.82`) + Knowledge Graph | ✅ Đầy đủ (Ollama / ONNX / Cloud BYOK) | ✅ Đầy đủ (Apple MLX + Rust FFI) | ✅ Đầy đủ (MediaPipe + JNI Rust) | Thấp – TB |
| **4. Hộp cát Phân thân Agent** | `Shadow Swarm` | Cụm `WebContentsView` nền tắt media + CCTV PiP Dock + `WebMCP` / `Set-of-Mark` + Read-only Cookie Jar | ✅ Tối đa `5` phân thân song song | ⚠️ Tối đa `2` `WKWebView` đọc nhẹ | ⚠️ Tối đa `2` tab nền nhẹ | Cao |
| **5. Web Đa Người Chơi "Bóng Ma"** | `GhostRoom` | Invite-Only E2EE (`#room=...&k=...`) + Yjs CRDT + WebRTC P2P + W3C `TextQuoteSelector` + Push-to-Talk | ✅ Đầy đủ | ✅ Sticky Notes + Audio | ✅ Sticky Notes + Audio | Trung bình |
| **6. Giao diện Không Chạm Cục bộ** | `AirHud` | MediaPipe Hands WASM/WebGPU (`4` cử chỉ) + Silero VAD + `whisper.cpp` trong **tiến trình cắt mạng (`0 byte` Internet)** | ✅ Lean-Back / Café Mode | ⚠️ Chỉ Voice Offline (tránh hao pin cam) | ⚠️ Chỉ Voice Offline | Trung bình |
| **7. Local MCP Server & Thin Extension** | `velox-mcp` | Unix Domain Socket / Named Pipe + JSON-RPC MCP (`mcp_client_grants`) + Chrome/Safari Companion Extension | ✅ Host MCP đầy đủ | ❌ Không mở socket nền (hạn chế iOS) | ⚠️ Localhost loopback khi app mở | Thấp |

---

## 2. Thiết kế Chi tiết Từng Phân hệ Đột phá

### 2.1. `Velox Morph` — Live DOM Compiler & Personal Mashup
- **Bẫy cần tránh:** Tiêm trực tiếp mã JS/JSX do AI sinh vào DOM trang web gốc sẽ bị chặn bởi `Content-Security-Policy (CSP)` / `Trusted Types` trên các cổng ngân hàng/SaaS và mở ra lỗ hổng XSS nghiêm trọng nếu trang gốc chứa Prompt Injection.
- **Kiến trúc an toàn 2 bước:**
  1. **Trích xuất Dữ liệu Thuần (`Data-Only Extraction`):** Dùng `AXTree` + `MutationObserver` trích xuất cấu trúc JSON thuần đã qua `PII Redactor` (không lấy `<script>`, không lấy hàm JS của trang gốc).
  2. **Biên dịch & Thực thi Trong Hộp Cát Cô Lập (`Opaque Origin Sandbox`):** Mô hình AI sinh mã giao diện `Preact + CSS Tokens` nạp vào khung `velox-morph://sandbox` (`sandbox="allow-scripts"`, không chia sẻ `cookie`/`localStorage` với trang gốc, chỉ nhận JSON qua `postMessage` có kiểm tra schema).
- **Self-Healing Recipe:** Mỗi bản vá lưu vào bảng `morph_recipes` kèm `schema_hash` của cây cấu trúc trang gốc. Khi trang web đổi layout làm sai khác cấu trúc dữ liệu, trình duyệt tự động kích hoạt 1 lượt biên dịch sửa lại selector bằng tier `Balanced` và cập nhật `schema_hash` mới.

### 2.2. `ChronoGit` — Time-Travel, Myers Diff & Session Branching
- **Chiến lược lưu trữ chống phình ổ đĩa (`Content-Addressable Storage`):**
  - *Mặc định cho mọi trang đọc (`>= 15s`):* Chụp **`text_cas`** (văn bản sạch + cấu trúc đề mục nén Zstd, chỉ `4–12 KB`). Trước khi ghi, tính mã băm **`BLAKE3`**: nếu nội dung giống hệt bản chụp trước, chỉ ghi con trỏ tham chiếu mà tốn **`0 byte`** dữ liệu trùng!
  - *Bản chụp DOM đầy đủ (`dom_cas`):* Chỉ bật cho các trang người dùng ghim theo dõi (`Watch`) hoặc bấm thủ công **"Commit Snapshot"**, lưu DOM rút gọn + hash tài nguyên tĩnh.
- **Myers Diff & Session DAG:**
  - Thư viện `velox-core` chạy thuật toán **Myers Diff** trên hai `chrono_snapshots` bất kỳ của cùng URL để tô sáng chính xác từng dòng giá bán hoặc điều khoản vừa thay đổi.
  - **Session Branching:** Bảng `session_branches` lưu danh sách tab dưới dạng đồ thị cây (DAG). Khi bấm `Branch`, các tab hiện tại được nhân bản tham chiếu (Copy-on-Write) sang nhánh thử nghiệm mới; khi xong có thể `Merge` (chỉ gộp các tab đánh dấu giữ lại) hoặc `Discard` sạch sẽ toàn bộ nhánh nháp.

### 2.3. `Velox Cortex` — Ambient Local RAG & Knowledge Graph
- **Kích hoạt Thông minh Không Gây Phiền:**
  - Khi người dùng đọc trang mới `>= 8 giây` (không thuộc `AI Exclusion List` hay tab ẩn danh), tiến trình nền băm đoạn chính sang vector `Int8 256-dim` (`256 bytes/trang`) và truy vấn so khớp với kho lịch sử cục bộ trong `<= 8ms`.
  - **Ngưỡng Im lặng (Anti-Nagging):** Chỉ khi độ tương đồng `cosine >= 0.82` (và tối đa **`1` lần mỗi trang**), một viên thuốc mờ **`Ambient Whisper Pill`** mới hiện nhẹ ở góc dưới: *"4 tháng trước bạn đọc bài phản biện tại Hacker News (0.89) — Đối chiếu"*.
- **Knowledge Graph (`velox://memory`):** Nhóm các trang đã đọc theo cụm chủ đề bằng thuật toán gom cụm cục bộ không gửi dữ liệu lên đám mây.

### 2.4. `Velox Shadow Swarm` — Parallel Shadow Viewports (CCTV PiP Dock)
```mermaid
flowchart LR
    Cmd["Lệnh từ Omnibox / MCP"] --> Split["Chia tác vụ thành N luồng (N <= 5 Desktop, <= 2 Mobile)"]
    Split --> P1["Shadow #1 (Cookie Read-Only / Ephemeral)"]
    Split --> P2["Shadow #2 (Tắt ảnh/video để tăng tốc 3x)"]
    Split --> P3["Shadow #3 (WebMCP / Set-of-Mark #nodeId)"]
    P1 & P2 & P3 --> Watch{"Gặp CAPTCHA hoặc Thanh toán?"}
    Watch -->|An toàn| Aggregate["Gom kết quả -> 1 Bảng đối chiếu duy nhất"]
    Watch -->|CAPTCHA / Anti-Bot| PauseHuman["Tạm dừng: Yêu cầu người dùng tự xác thực"]
    Watch -->|Thanh toán / Submit| Gate["Safety Gate: Khoá cứng chờ duyệt tay"]
```
- **Quy tắc Bất khả Xâm phạm:**
  1. Các phân thân chỉ dùng phân vùng cookie tách biệt hoặc bản sao chỉ-đọc từ phiên chính; bị khoá cứng không thể thực hiện `POST` thanh toán/xoá tài khoản.
  2. Khi một phân thân gặp màn hình CAPTCHA, Cloudflare challenge hoặc tường xác thực người dùng, hệ thống **tuyệt đối không tự giải, không mô phỏng vượt rào**, mà đổi khung mini đó sang trạng thái **`Chờ xác thực người dùng`** để chủ máy bấm vào xử lý trực tiếp hoặc bỏ qua nguồn đó.

### 2.5. `GhostRoom` — Invite-Only E2EE Multiplayer Layer
- **Bảo mật Không Gian Chung:** Tuyệt đối **không** tự ghép phòng công khai theo URL. Phòng chỉ mở khi người dùng bấm **"Tạo Ghost Room"** sinh đường dẫn mời dạng `https://velox.link/join#room=<uuid>&k=<base64url_key>` (khoá đối xứng `k` nằm sau dấu `#` nên không bao giờ đi lên máy chủ signaling). Bị khoá cứng trên các tên miền ngân hàng/y tế (`AI Exclusion List`).
- **Đồng bộ P2P & Neo Văn Bản Chính Xác:**
  - Dùng **Yjs CRDT** qua **WebRTC DataChannel** (kèm audio Push-to-Talk khi giữ phím `Space`).
  - Highlight và Sticky Note lưu theo chuẩn W3C **`TextQuoteSelector` (`exact` + `prefix 32 chars` + `suffix 32 chars`)** thay vì CSS selector thô, giúp ghi chú bám đúng câu chữ dù hai người dùng mở trên màn hình `4K` và `iPhone 15` khác hoàn toàn độ phân giải.

### 2.6. `AirHud` — Zero-Cloud Gesture & Whisper HUD (`Network-Isolated Process`)
- Chạy **100% ngoại tuyến** trong tiến trình hộp cát bị cắt hoàn toàn quyền truy cập mạng (`Network-Isolated Utility Process` — `0 byte` ra Internet).
- Chỉ kích hoạt khi người dùng chủ động bật **Lean-Back / Café Mode**, tự động tắt camera nếu không phát hiện bàn tay quá `5 phút`.
- Giới hạn **4 cử chỉ có tỷ lệ nhận nhầm `< 1%`** qua MediaPipe Hands WASM/WebGPU (`Chụm & kéo`: cuộn trang; `Phẩy trái`: đóng tab; `Xòe tay dừng`: tạm dừng audio/scroll; `Chỉ 2 ngón`: bật Mic) kết hợp **Silero VAD** + **`whisper.cpp` (Desktop) / Apple Speech On-Device (iOS)** để nhận lệnh thoại thì thầm.

### 2.7. `velox-mcp` — Cổng Local MCP Server & Thin Companion Extension
- `velox-core` mở máy chủ MCP cục bộ qua **Unix Domain Socket / Windows Named Pipe** với token xác thực lưu trong Keychain và phân quyền từng Space trong bảng `mcp_client_grants`:
  - `velox.list_tabs(space_id)`: Liệt kê tiêu đề/URL các tab (ẩn mọi tab thuộc `AI Exclusion List` và tab ẩn danh).
  - `velox.read_clean_page(tab_id)`: Trả về nội dung Readability đã qua `Invisible DOM Sanitizer` và `PII Redactor`.
  - `velox.diff_snapshots(url, from_ts, to_ts)`: Trả về bản Myers Diff giữa 2 thời điểm lưu trong ChronoGit.
  - `velox.shadow_research(queries[])`: Kích hoạt tối đa 5 phân thân đọc song song (chỉ khi `allow_shadow_swarm = 1` và trả về bảng dữ liệu sạch).
- Đồng thời, một **Thin Extension (Manifest V3 / Safari Web Extension)** có thể gắn vào Chrome/Arc/Safari sẵn có của người dùng để đẩy trang đọc về `velox-core` qua Native Messaging, dùng chung kho Ambient RAG và ChronoGit ngay cả trước khi người dùng chuyển hẳn sang Velox Browser.
