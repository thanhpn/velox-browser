# 11. Đối chiếu Đối thủ Chiến lược: Chrome, Arc, Dia, Zen Browser → Lợi thế Vượt trội của Velox Browser

Tài liệu phân tích sâu kiến trúc, điểm mạnh và điểm nghẽn thực tế của **Google Chrome**, **The Browser Company Arc**, **Dia** và **Zen Browser** trên 14 trục kỹ thuật — từ đó khóa chặt thiết kế triển khai thực tế của **Velox Browser** để vượt trội rõ ràng thay vì chỉ sao chép giao diện.

---

## 1. Bảng Đối chiếu 14 Trục Kỹ thuật (Chrome vs Arc vs Dia vs Zen vs Velox)

| # | Trục Đánh giá | Google Chrome | Arc Browser | Dia | Zen Browser | **Velox Browser (Lợi thế Thực thi)** |
|---|---|---|---|---|---|---|
| **1** | **Nhân kết xuất & Tương thích Web** | Blink + V8 chuẩn công nghiệp | Blink + V8 | Blink + V8 | Gecko (thiếu một số API WebGPU/WebSerial/Ext Chrome) | **Chromium (`WebContentsView` sandbox)** giữ 100% tương thích Web/DevTools |
| **2** | **RAM 30 Tab thực tế** | ~4,200–4,800 MB | ~4,500+ MB (ngốn RAM, nặng GPU) | ~3,000+ MB | ~2,600 MB (Tab Unloader tốt) | **~640–910 MB (-80%)** nhờ Pre-DOM Network Adblock + 2-Stage `FreezeScore` Hibernation |
| **3** | **Tự do Tài khoản & Telemetry** | Gắn Google Account, telemetry sâu | Bắt buộc tạo tài khoản Arc Cloud | Bắt buộc tài khoản Dia Cloud | Không ép đăng nhập | **0 bắt buộc đăng nhập**, Sync E2EE 24 từ BIP-39 + QR X25519 + `ChaCha20-Poly1305` |
| **4** | **Global Essentials + Pinned Tabs** | Chỉ có Pinned tab cơ bản | Khai sinh Essentials dùng chung mọi Space | Tối giản hoá, bỏ bớt tổ chức Space | Essentials + Workspace tốt | **Global Essentials (`2×2/4` ô bền vững)** tách bạch khỏi Pinned & Today Tabs theo Space |
| **5** | **Cách ly Phiên Đa Tài khoản** | Phải mở cả cửa sổ Profile riêng | Profile gắn vào Space | Chưa hỗ trợ Container cô lập sâu | Firefox Multi-Account Containers rất mạnh | **`persist:space-<id>` Partition** cách ly cookie/IndexedDB ngay trong 1 cửa sổ |
| **6** | **Compact Mode (Giải phóng Không gian)** | F11 toàn màn hình cứng nhắc | `⌘S` ẩn sidebar (vẫn giữ khung trên) | Khung ngang truyền thống | **Hover-Edge Compact Mode** (`~99%` màn hình) rất được yêu thích | **Zen Hover-Edge Compact Mode (`⌘\`)**: thanh công cụ trượt nổi khi rê `<= 6px` mép + Dynamic Island HUD |
| **7** | **Glance / Peek Xem nhanh Link** | Không có | Little Arc / Peek (`Shift+Click`) | Không nổi bật | **Glance (`Alt+Click`)** modal bo góc giữ nguyên cuộn trang mẹ | **Velox Glance Preview (`Alt+Click`)**: native `WebContentsView` bo góc + **AI 3 gạch đầu dòng TL;DR tức thì** + `Promote to Tab` / `Split-View` |
| **8** | **Split-View Đa Khung** | Tối đa chia 2 hạn chế / flag | Hỗ trợ Split View ngang/dọc | Chia đôi cơ bản | Split-View tối đa 4 ô linh hoạt | **4 Chế độ Bố cục (`1`, `2 dọc`, `2 ngang`, `4 ô lưới`)** + `@split` gom toàn bộ ô vào 1 ngữ cảnh AI |
| **9** | **Thanh Lệnh Ý định (`Omnibox < 15ms`)** | Gõ URL / Search nhanh | Command Bar `⌘T` đẹp nhưng nặng | **Intent-First Command Bar** phân biệt Search/Chat/Tab rất mượt | Command Bar tiêu chuẩn | **Intent Classifier `< 15ms`** (`URL` · `Search` · `Lệnh >` · `Tính toán` · `@tabs/@memory`) chạy thuần local |
| **10** | **Chủ quyền AI (BYOK + Local `$0`)** | Khoá cứng Gemini | Max AI cố định đám mây | Khoá cứng gói thuê bao Dia Pro | Không có lõi AI gốc | **BYOK 7+ nhà cung cấp** (OpenAI, Anthropic, Gemini, DeepSeek, Groq, OpenRouter, Custom) + **Local Ollama `$0`** + Prefix Cache (`-75..90%`) + Trần `micro_usd` |
| **11** | **Phòng thủ Prompt Injection & PII** | Safe Browsing URL | Không lọc PII trước LLM | Xử lý phía server Dia | Không có | **Tường lửa 4 lớp**: Invisible DOM Sanitizer + Luhn/Secret Redactor + `<untrusted_ctx_<nonce>>` + Cross-Origin Exfiltration Guard |
| **12** | **ChronoGit (Time-Travel & Branching)** | History danh sách URL phẳng | Auto-Archive đóng tab | Chat history riêng | Tab tree cơ bản | **CAS FastCDC/BLAKE3 Snapshots + Myers Diff** so thay đổi giá/điều khoản + **Session Branching DAG** (`branch`/`merge`/`discard`) |
| **13** | **Spatial Canvas & Generative UI** | Không có | Easel tĩnh | Kỹ năng tuỳ biến văn bản | Không có | **Spatial Canvas (`⌘M`) Semantic Zoom 3 cấp** + **Lego UI JSON Schema** (`0 eval()`, tương tác `FormulaSlider`) |
| **14** | **Local MCP & Mobile Native Parity** | Không có MCP server gốc | Arc Search iOS khá khác bản Desktop | Chưa đồng bộ Android | Chỉ Desktop | **`velox-mcp` JSON-RPC 2.0** chia sẻ tri thức có phân quyền Space + **iOS Swift 6 & Android Kotlin Compose** dùng chung lõi |

---

## 2. Những Sai lầm Chiến lược của Đối thủ mà Velox Tuyệt đối Tránh
1. **Tránh cái bẫy của Arc (Nặng RAM & Ngừng phát triển tính năng mới):** Arc dùng quá nhiều layer hiệu ứng trong suốt và giữ nguyên renderer cho tab ghim, khiến laptop 16 GB nóng máy; sau đó nhà phát triển chuyển hướng sang Dia và đưa Arc vào chế độ bảo trì. **Giải pháp của Velox:** Giới hạn depth <= 3, quang học CSS `--mx`/`--my` nhẹ thay `backdrop-filter` diện rộng, và kết hợp **Two-Stage `FreezeScore` + Pre-DOM Bloom Adblock (`<= 40 µs`)**.
2. **Tránh cái bẫy của Dia (Khoá hệ sinh thái AI & Cắt giảm công cụ Power User):** Dia đánh đổi Spaces/Sidebar để làm chat bar đơn giản và thu phí gói AI đóng. **Giải pháp của Velox:** Giữ **Omnibox Ý định `< 15ms`** nhưng cho người dùng **tự cắm API key (`OS Keychain`) hoặc chạy Ollama `$0`** và vẫn bật được Rail Dọc / Compact / Split 4 ô khi cần.
3. **Tránh khoảng trống của Chrome & Zen:** Chrome quá bảo thủ về tổ chức tab và quyền riêng tư; Zen xuất sắc về Compact Mode, Glance và Containers nhưng chạy Gecko và không có lõi AI, Ambient RAG hay ChronoGit. **Giải pháp của Velox:** Lấy toàn bộ ưu điểm UX của Zen + Arc đặt lên **Chromium + `@velox/core` + `velox-mcp`**.

---

## 3. Ma trận Truy vết Triển khai (Từ Đặc tả Tới Mã Nguồn Chạy Thật)

| Tính năng Vượt trội | Module / File Triển khai Chính | Bài kiểm thử Xác minh |
|---|---|---|
| L2 Bloom Adblock (`256 KB`) + Tracking Stripper + Anti-Phishing + `WKContentRuleList` | `packages/velox-core/src/shield/adblock.ts` | `packages/velox-core/test/shield.test.ts` |
| SQLite WAL + FTS5 (`unicode61`) + `global_essentials` + Atomic `micro_usd` Ledger | `packages/velox-core/src/db/schema.ts`, `database.ts` | `packages/velox-core/test/database.test.ts` |
| Tường lửa 4 lớp (DOM Sanitizer, Luhn/Secret Redactor, Session Nonce, Cross-Origin Guard) | `packages/velox-core/src/privacy/redactor.ts` | `packages/velox-core/test/redactor.test.ts` |
| `Int8` 260B Vector Quantizer + `Hybrid RRF (k=60)` | `packages/velox-core/src/memory/vector-rrf.ts` | `packages/velox-core/test/vector-rrf.test.ts` |
| `FreezeScore` + 6-bit `GuardMask` + `AnticipatoryRaycaster` | `packages/velox-core/src/tabs/freeze-score.ts` | `packages/velox-core/test/freeze-score.test.ts` |
| ChronoGit (FastCDC Rolling Hash + CAS + Myers Diff + Session Branch DAG) | `packages/velox-core/src/chrono/chronogit.ts` | `packages/velox-core/test/chronogit.test.ts` |
| Omnibox Intent `<15ms`, 3-Tier Context Pruner, Prefix Cache, Lego UI Validator, BYOK + Ollama Router | `packages/velox-core/src/ai/*.ts` | `packages/velox-core/test/ai-router.test.ts` |
| Zero-Knowledge E2EE (`24 từ`, `scrypt`+`HKDF`, `ChaCha20-Poly1305`, QR `180s`, 96-bit `HLC`) | `packages/velox-core/src/sync/e2ee-crdt.ts` | `packages/velox-core/test/sync-e2ee.test.ts` |
| Local MCP Server JSON-RPC 2.0 (`velox-mcp`) có kiểm soát Space & Exclusion List | `packages/velox-mcp/src/server.ts` | `packages/velox-mcp/test/mcp-server.test.ts` |
| Desktop Chromium (`BaseWindow` + `WebContentsView` + Glance + Split-4 + Hover Compact + Safety Gate + Electron Keychain) | `apps/desktop/src/main/*`, `apps/desktop/src/renderer/*` | `apps/desktop/scripts/smoke-e2e.mjs` + `apps/desktop/test/*` |
| Mobile Native iOS (Swift 6) & Android (Kotlin Compose) | `packages/mobile-swift-core/*`, `apps/android-kotlin/*` | `swift test` + Contract parity |
