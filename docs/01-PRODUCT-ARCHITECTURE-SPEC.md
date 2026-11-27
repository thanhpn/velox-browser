# 01. Đặc tả Tổng thể Sản phẩm & Kiến trúc Đa Nền tảng — Velox Browser

**Phiên bản:** 1.0  
**Thương hiệu:** Velox Browser  
**Phạm vi nền tảng:** PC (`Windows 10/11`, `Linux`), Mac (`macOS Apple Silicon & Intel`), Mobile Native (`iOS 17.0+`, `Android 10+ / API 29+`)  
**Định vị:** Trình duyệt thế hệ mới lấy AI làm gốc (AI-as-Core), cho phép người dùng cắm trực tiếp khoá API của bên thứ ba (BYOK) hoặc chạy mô hình AI cục bộ, đồng bộ Zero-Knowledge E2EE đa thiết bị và tự động thích ứng giao diện theo 5 nhóm đối tượng sử dụng.

---

## 1. Tầm nhìn Sản phẩm & Bài toán Thị trường

### 1.1. Hai điểm nghẽn của thế hệ trình duyệt hiện tại
1. **Trình duyệt truyền thống + Tiện ích AI (Chrome, Brave, 360, Edge):**
   - Tiện ích mở rộng bị giam trong hộp cát từng tab (`content_script`), bị chính sách CSP trên nhiều cổng ngân hàng/nội bộ từ chối nạp, làm phình DOM và không thể điều phối xuyên suốt nhiều tab hay tích hợp sâu với tầng mạng, trình tải xuống và lịch sử ngữ nghĩa.
   - Giao diện nhồi nhét hàng loạt thanh bên cố định và quảng cáo thương mại khiến trình duyệt ngày càng nặng nề.
2. **Trình duyệt AI đóng gói thuê bao (Arc Search, Dia, Comet, Perplexity Browser):**
   - Khoá người dùng vào một thuê bao cố định từ `\$20/tháng` trở lên qua máy chủ trung gian của hãng.
   - Người dùng không có quyền chọn mô hình tốt nhất cho từng việc (dùng model đắt tiền cho tác vụ đơn giản), không cắm được mô hình cục bộ (Ollama / Apple Intelligence / Gemma Nano) và phải gửi toàn bộ nội dung đang đọc qua máy chủ hãng thứ ba.

### 1.2. Bốn Trụ cột Giải pháp của Velox Browser
1. **AI-as-Core (AI nằm ở tiến trình điều phối trung tâm):** Đọc trực tiếp cây trợ năng (`AXTree`) và luồng văn bản sạch từ bên ngoài trang web mà không làm biến dạng DOM của website.
2. **BYOK + Local/On-Device AI (Zero-Middleman):** Người dùng cắm API Key riêng (OpenAI, Anthropic, Google Gemini, DeepSeek, Groq, OpenRouter, Custom OpenAI-compatible) lưu trong khoá phần cứng của hệ điều hành, hoặc chạy trực tiếp Ollama / LM Studio / mô hình On-Device với chi phí `\$0`.
3. **Động cơ Duyệt web Tối ưu Lõi & Riêng tư Tuyệt đối:** Chặn quảng cáo/theo dõi ở tầng mạng trước khi tải tài nguyên, tự động đóng băng tab nền giải phóng `> 95%` RAM nhưng vẫn giữ nguyên tóm tắt ngữ cảnh trong đồ thị bộ nhớ, hỗ trợ đa tài khoản cô lập (Multi-Session Containers) ngay trong lõi.
4. **Adaptive Personas (Thích ứng 5 Nhóm Đối tượng):** Một nền tảng duy nhất tự chuyển đổi bố cục, phím tắt, bộ công cụ nổi và System Prompt theo đúng công việc của từng người dùng.

---

## 2. Kiến trúc Kỹ thuật Đa Nền tảng: "Shared Rust Brain, Native OS Shells"

Thay vì viết lặp lại 4 lần toàn bộ logic AI, bộ lọc mạng, tìm kiếm vector và mật mã đồng bộ trên TypeScript, Swift và Kotlin, Velox Browser tách biệt **Lớp Lõi Dùng Chung (`velox-core` bằng Rust)** và **4 Lớp Vỏ Bản Địa (Native OS Shells)** tuân thủ nghiêm ngặt kiến trúc đa tiến trình và quy định cửa hàng ứng dụng của từng hệ điều hành.

```mermaid
flowchart TB
    subgraph Shells["4 Lớp Vỏ Bản Địa Tối Ưu Hệ Điều Hành"]
        Mac["macOS Shell (SwiftUI Bridge + Electron 35 BaseWindow/WebContentsView)"]
        Win["Windows & Linux Shell (Electron 35 BaseWindow/WebContentsView + Fluent/GTK)"]
        iOS["Native iOS Shell (Swift 6 + SwiftUI + WKWebView + WKContentRuleList)"]
        And["Native Android Shell (Kotlin 2.x + Jetpack Compose + AndroidX WebKit)"]
    end

    subgraph FFI["Cầu Nối FFI Tốc Độ Cao (< 0.2ms / lời gọi)"]
        NAPI["N-API Native Addon (.node)"]
        UniSwift["UniFFI Swift (VeloxCore.xcframework)"]
        UniKotlin["UniFFI Kotlin JNI (libvelox_core.so)"]
    end

    subgraph Core["Lõi Dùng Chung Bằng Rust (crates/velox-core)"]
        Router["BYOK Universal LLM Router (SSE Streaming + Retry/Fallback)"]
        Redactor["PII & Secret Redactor (Che thẻ, token, .env trước khi gửi cloud)"]
        Adblock["Network Adblock Engine (adblock-rust: EasyList + EasyPrivacy + ABPVN)"]
        Memory["SQLite WAL + FTS5 + sqlite-vec Semantic Memory"]
        Ledger["Atomic Token Budget Ledger (micro_usd integer)"]
        Sync["Zero-Knowledge E2EE CRDT Sync (XChaCha20-Poly1305 + Argon2id)"]
    end

    Mac & Win <--> NAPI
    iOS <--> UniSwift
    And <--> UniKotlin
    NAPI & UniSwift & UniKotlin <--> Core
```

### 2.1. Kiến trúc Desktop (`macOS` · `Windows 10/11` · `Linux`)
- **Lớp hiển thị Web (V1):** Sử dụng `Electron 35+` (chạy nhân Chromium mới nhất, tách tiến trình hoàn toàn với `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`) dùng mô hình `BaseWindow` + `WebContentsView` Pool. Tuyệt đối **không** dùng thẻ `<webview>` cũ đã lỗi thời.
- **Tinh chỉnh lõi Chromium không cần fork 180 GB ở V1:**
  - Giao thức Chrome DevTools nội bộ (`webContents.debugger`) cho phép Agent đọc `AXTree` rút gọn và thao tác người dùng thật mà không tiêm script nặng vào trang.
  - Phiên lưu trữ cô lập `session.fromPartition('persist:space-<id>')` tạo các Container đăng nhập nhiều tài khoản song song trên cùng một cửa sổ.
  - Cờ tối ưu vận hành: bật `HTTP/3 QUIC`, `BackForwardCache`, vô hiệu hoá toàn bộ Telemetry/Crash Reporter gửi về Google, tích hợp DNS-over-HTTPS (DoH) và hỗ trợ nạp extension Chromium chuẩn qua `session.extensions`.
  - Lớp `velox-core` gắn qua `N-API` xử lý chặn quảng cáo tầng `webRequest.onBeforeRequest`, lập chỉ mục ngữ nghĩa và gọi API LLM trực tiếp bằng Rust không nghẽn Event Loop của UI.
- **Lộ trình V2 (Chromium C++ Fork trên Build Server):** Khi quy mô người dùng đủ lớn và có máy chủ build chuyên dụng (`>= 500 GB NVMe`, `>= 64 GB RAM`), lớp vỏ `BaseWindow` có thể chuyển sang bản fork `Ungoogled-Chromium` / `Brave-core` để hỗ trợ cài đặt trực tiếp từ Chrome Web Store, trong khi toàn bộ giao diện React và 100% lõi `velox-core` giữ nguyên không phải viết lại.

### 2.2. Kiến trúc Native iOS (`iOS 17.0+` — Swift 6 + SwiftUI)
- **Tuân thủ quy định Apple App Store (Guideline 2.5.6):** Sử dụng `WKWebView` làm động cơ render chính cho phiên bản toàn cầu, bọc sau giao thức `BrowserEngineProtocol` để sẵn sàng bật động cơ Chromium/Blink thông qua `BrowserEngineKit` tại các khu vực pháp lý cho phép (EU DMA).
- **Vượt rào kỹ thuật trên WKWebView:**
  - **Chặn quảng cáo không tốn pin:** Biên dịch bộ lọc EasyList + ABPVN từ Rust sang định dạng JSON của `WKContentRuleList` (giới hạn chuẩn 150,000 rule/danh sách, chạy trực tiếp trong tiến trình mạng C++ của WebKit với `0ms` chi phí JS).
  - **Cô lập Script AI:** Mọi script đọc `AXTree`, Readability và Dịch song ngữ chạy trong `WKContentWorld.defaultClient` tách biệt hoàn toàn khỏi biến toàn cục của website.
  - **Đa tài khoản (Containers):** Khởi tạo `WKWebsiteDataStore(forIdentifier: spaceUUID)` (hỗ trợ từ iOS 17) giúp người dùng đăng nhập đồng thời nhiều tài khoản mạng xã hội/sàn TMĐT trên iPhone.
  - **Khoá phần cứng & AI On-Device:** API Key lưu trong **iOS Keychain** bảo vệ bởi **Secure Enclave** (yêu cầu FaceID/TouchID khi mở xem hoặc xuất); hỗ trợ gọi trực tiếp mô hình **Apple Foundation Models** / **MLX Swift** ngay trên chip Apple Neural Engine.

### 2.3. Kiến trúc Native Android (`Android 10+ / API 29+` — Kotlin 2.x + Jetpack Compose)
- **Động cơ duyệt web kép:**
  - **Bản Play Store & Tiêu chuẩn (`< 35 MB`):** Dùng `AndroidX WebKit` (`WebView` dùng nhân Blink + V8 cập nhật độc lập qua Android System WebView). Tầng mạng chặn quảng cáo bằng `shouldInterceptRequest` chuyển tiếp thẳng tới `velox-core` qua JNI (`< 0.3ms/URL`); giao tiếp DOM dùng `WebMessageCompat` an toàn thay cho `addJavascriptInterface` thô; cô lập đa tài khoản bằng `androidx.webkit.ProfileStore`.
  - **Bản Power Edition (Direct APK OTA V2):** Đóng gói sẵn nhân Chromium/Cromite biên dịch cho `arm64-v8a` để hỗ trợ cài trực tiếp tiện ích mở rộng `.crx` trên điện thoại Android.
- **Khoá phần cứng & Phân phối:** Lưu API Key bằng **Android Keystore (`AES-256-GCM`)** ưu tiên chip bảo mật `StrongBox`; phát hành song song Google Play và tệp **APK ký số SHA-256** tự động kiểm tra cập nhật OTA.

---

## 3. Phân tích 5 Nhóm Đối tượng Người dùng (Adaptive Personas)

| Hồ sơ (Persona) | Nỗi đau khi dùng trình duyệt cũ | Giao diện & Tối ưu Lõi kích hoạt sẵn trên Velox |
|---|---|---|
| **1. Kỹ sư / Developer** | Mở 40 tab docs, liên tục phải copy lỗi Network/Console sang tab ChatGPT, dễ dán nhầm `.env` hoặc Bearer token lên cloud. | • Thanh Tab Dọc + Chia đôi màn hình (Split-View) + Phím tắt `⌘K`/`Ctrl+K`.<br>• **DevLens**: đọc lỗi Console/HTTP `4xx/5xx` thật giải thích ngay tại chỗ.<br>• Tự tắt cache cho `localhost`; **PII Redactor** tự động che khoá API/token trước khi gửi LLM. |
| **2. Nghiên cứu / Học thuật** | Đọc PDF/tài liệu tiếng Anh dài, đối chiếu 10 nguồn cùng lúc, dịch tự động làm hỏng công thức toán và mất mạch đọc. | • Chế độ Đọc tập trung (`65` ký tự/dòng) + Khung ghi chú cạnh trang.<br>• **Cross-Tab Synthesis**: hỏi chéo 10–20 tab/PDF trả lời kèm trích dẫn `[1][2]` bấm là cuộn tới đoạn gốc.<br>• **Dịch Song Ngữ**: chèn bản dịch bên dưới đoạn gốc, giữ nguyên công thức và thuật ngữ chuyên ngành. |
| **3. Tài chính / Kinh doanh** | Bảng giá bị trình duyệt đóng băng mất dữ liệu trực tiếp; mất thời gian copy bảng số liệu web/PDF vào Excel. | • Khung lưới chia 2–4 màn hình theo dõi trực tiếp; whitelist **Keep-Alive** chống đóng băng tab bảng giá.<br>• **Table Extractor**: bóc mọi bảng số liệu web/PDF thành CSV/Markdown chỉ với 1 lần bấm.<br>• Theo dõi sai lệch số liệu giữa 2 kỳ báo cáo tài chính. |
| **4. Sáng tạo / Vận hành Đa kênh** | Phải dùng 5 profile Chrome nặng nề để đăng nhập 5 tài khoản khách hàng/gian hàng; tốn thời gian trả lời bình luận. | • **Multi-Session Containers** tích hợp ngay trên từng tab/Space — không cần mở nhiều cửa sổ.<br>• AI nạp sẵn bộ giọng văn thương hiệu theo từng Space; tóm tắt hàng loạt đánh giá/bình luận. |
| **5. Phổ thông / Tốc độ & An toàn** | Quá nhiều nút rối rắm, quảng cáo che hết màn hình điện thoại, dễ bấm nhầm trang giả mạo ngân hàng/lừa đảo. | • Thanh ngang tối giản trên Desktop & **1-Thumb Bottom Bar** trên Mobile; tuỳ chọn chữ lớn độ tương phản cao.<br>• **Smart Shield + Anti-Phishing**: chặn quảng cáo Việt Nam (ABPVN) mặc định, AI cảnh báo ngay khi gặp trang giả mạo tài chính/công vụ, tóm tắt tin tức thành 3 ý chính. |

---

## 4. Bảng So sánh Cạnh tranh Toàn diện

| Tiêu chí | **Velox Browser** | **Google Chrome** | **Brave** | **Edge** | **360 Browser** | **Dia / Comet** |
|---|---|---|---|---|---|---|
| **AI tích hợp vào lõi đa tab (AXTree)** | ✅ Đầy đủ | ⚠️ Rời rạc | ⚠️ Leo Sidebar | ⚠️ Copilot khoá MS | ⚠️ Quảng cáo nhiều | ✅ Đầy đủ |
| **Cắm API Key riêng (BYOK đa hãng)** | ✅ Mọi hãng | ❌ Không | ⚠️ Giới hạn BYOM | ❌ Không | ❌ Không | ❌ Khoá gói hãng |
| **Chạy AI Cục bộ / On-Device (`\$0`)** | ✅ Ollama + OS AI | ⚠️ Hạn chế | ⚠️ Cơ bản | ❌ Không | ❌ Không | ❌ Cloud chính |
| **Lọc PII & Khoá nhạy cảm trước khi gửi AI** | ✅ Bắt buộc ở lõi | ❌ Không | ❌ Không | ❌ Không | ❌ Không | ❌ Không |
| **Đa tài khoản cô lập trên 1 cửa sổ (Containers)** | ✅ Mac/PC/iOS/Android | ❌ Phải đổi Profile | ❌ Phải đổi Profile | ❌ Phải đổi Profile | ✅ Có (Desktop) | ❌ Không |
| **Đóng băng Tab giữ nguyên ngữ cảnh cho AI** | ✅ Có | ⚠️ Mất ngữ cảnh | ⚠️ Mất ngữ cảnh | ⚠️ Sleeping Tabs | ✅ Đóng băng thường | ❌ Không |
| **Cá nhân hoá theo 5 Persona** | ✅ Tự thích ứng | ❌ Không | ❌ Không | ❌ Không | ❌ Không | ❌ Không |
| **Đồng bộ Zero-Knowledge E2EE không tài khoản** | ✅ 24 từ + QR | ❌ Tài khoản Google | ✅ Sync Chain | ❌ Tài khoản MS | ❌ Tài khoản 360 | ❌ Tài khoản hãng |
| **Bản Mobile Native 1-ngón cái + Dịch song ngữ** | ✅ SwiftUI & Compose | ⚠️ Thanh trên mặc định | ✅ Thanh dưới tuỳ chọn | ⚠️ Thanh dưới rối | ⚠️ Nhiều tin rác | ⚠️ Mới có iOS |

---

## 5. Lộ trình Triển khai 8 Milestone & Phạm vi Ngoài Mục tiêu (Out of Scope V1)

### 5.1. Lộ trình Triển khai (8 Milestone)

| Mốc | Trọng tâm | Sản phẩm Bàn giao Đo được |
|---|---|---|
| **M1** | **Rust Core Nền tảng (`velox-core`)** | Biên dịch sạch `N-API`, `UniFFI Swift`, `UniFFI Kotlin`; hoàn chỉnh SQLite WAL + FTS5 + `adblock-rust` + PII Redactor với unit test đạt `>= 90%` độ phủ. |
| **M2** | **Desktop Shell (Mac & PC) — Lõi Duyệt Web** | `BaseWindow` + `WebContentsView` Pool, Tab Dọc/Ngang/Zen, Split-View, Spaces cô lập session, Tab Freezer, Smart Shield & Download Manager. |
| **M3** | **BYOK Router & Trí tuệ Ngữ cảnh (Desktop)** | Vault khoá OS Keychain, streaming SSE cho 6+ hãng & Ollama, Omnibox phân loại `< 15ms`, hỏi `@tabs`, Selection Lens, Dịch song ngữ & Semantic History. |
| **M4** | **Adaptive Personas & CDP Agent An toàn** | Onboarding 3 bước `< 30 giây`, 5 Persona hoàn chỉnh, DevLens, Table Extractor, Agent CDP chạy qua AXTree kèm Cổng Phanh An Toàn & phím `Esc` `< 50ms`. |
| **M5** | **Native iOS App (`Swift 6` + `SwiftUI`)** | `WKWebView` + `WKContentRuleList`, `WKWebsiteDataStore(forIdentifier:)`, 1-Thumb Bottom Bar, Commute Audio, FaceID BYOK Vault, Share Extension & Widget. |
| **M6** | **Native Android App (`Kotlin` + `Compose`)** | `AndroidX WebKit` + `ProfileStore`, JNI Adblock, Bottom Omnibox, Biometric Keystore, Custom Tabs trình duyệt mặc định & Direct APK OTA ký số SHA-256. |
| **M7** | **Đồng bộ Zero-Knowledge E2EE & Handoff** | Ghép đôi 24 từ / QR trong `180 giây`, CRDT Sync Spaces/Bookmarks/History, Handoff phiên đọc + hội thoại AI tức thì giữa PC ↔ Mac ↔ iOS ↔ Android. |
| **M8** | **Kiểm thử Toàn diện & Phát hành V1** | Hoàn thành 100% Test Case Checklist (`TC-001`..`TC-080`), kiểm định bảo mật/hiệu năng/WCAG AA, phát hành `.dmg`, `.exe`, `.AppImage`, App Store, Play Store & APK. |
| **M9** | **Frontier AI Labs & Hệ sinh thái MCP** | Triển khai `Velox Morph` (sandboxed), `ChronoGit` (`BLAKE3 CAS` + Myers Diff + Session DAG), `Cortex Ambient RAG`, `Shadow Swarm`, `GhostRoom E2EE`, `AirHud` cắt mạng và cổng `velox-mcp` + Thin Extension Bridge (`FR-081`..`FR-095`). |

### 5.2. Phạm vi Ngoài Mục tiêu V1 (Out of Scope)
Để giữ tiến độ gọn và tránh phình phạm vi ở giai đoạn V1, các hạng mục sau **chưa thực hiện trong V1** (đưa sang V2):
1. Tự biên dịch nhân C++ Chromium từ mã nguồn gốc (`180 GB` mã nguồn) trên máy phát triển cá nhân.
2. Xây dựng kho/chợ tiện ích mở rộng độc quyền tách biệt khỏi hệ sinh thái Chromium.
3. Lưu trữ hộ API Key hoặc chạy proxy tính phí thuê bao qua máy chủ trung gian của Velox.
4. Hỗ trợ cài trực tiếp file `.crx` trên bản iOS toàn cầu (do giới hạn quy định App Store ngoài khu vực EU).
