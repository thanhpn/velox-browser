# Velox Browser

> **Trình duyệt AI-as-Core đa nền tảng (macOS · Windows/Linux PC · Native iOS · Native Android) — Cắm API Key của chính bạn (BYOK) hoặc chạy mô hình AI cục bộ, đồng bộ Zero-Knowledge E2EE, tốc độ Chromium tinh chỉnh và giao diện thích ứng theo từng đối tượng người dùng.**

---

## 1. Tổng quan Hệ sinh thái Kỹ thuật

Velox Browser được thiết kế theo mô hình **"Shared Rust Brain (`velox-core`), Native OS Shells"** nhằm giữ tốc độ bản địa và tuân thủ đầy đủ chính sách của từng hệ điều hành mà không trùng lặp logic AI hay bảo mật:

```text
velox-browser/
├── crates/velox-core               ──► Lõi Rust: SQLite WAL+FTS5, Shield, BYOK/Ollama Router, mã hoá, C-ABI FFI
├── crates/velox-mcp                ──► Local MCP Server JSON-RPC 2.0
├── crates/velox-desktop            ──► Host desktop Rust + shell UI (nhân Chromium qua CEF — đang làm)
├── chromium-patches/               ──► Cầu nối BUILD.gn + header C++ nhúng libvelox_core.a vào chromium/src
├── packages/mobile-swift-core      ──► Lõi Swift 6 cho iOS/macOS (`swift test`)
├── apps/android-kotlin             ──► Lõi Kotlin + Jetpack Compose (chưa có khung Gradle)
├── docs/                           ──► 11 tài liệu đặc tả
└── prototypes/                     ──► Bộ thiết kế giao diện tương tác (HTML tĩnh)
```

## Trạng thái

**Alpha, chưa dùng hằng ngày được.** Đặc tả và prototype đã đủ; phần code mới ở mức lõi có test:

- `velox-core`, `velox-mcp`, `mobile-swift-core`: chạy và có test.
- Desktop (macOS): `Velox.app` chạy shell UI của `velox-desktop` và hiển thị trang web thật trong tab bằng Chromium nhúng qua CEF (`crates/velox-app`), có chia đôi màn hình; Velox Shield chặn quảng cáo/tracker trong trang thật; tab đóng hoặc đóng băng được huỷ để trả bộ nhớ. Chưa có: bản Windows/Linux, đóng gói phát hành (ký + notarize).
- iOS / Android: mới có lõi, chưa có app hoàn chỉnh.

Đóng góp (issue, PR) đều được hoan nghênh.

---

## 2. Danh mục Tài liệu Đặc tả (`docs/`)

| STT | Tài liệu | Phạm vi bao phủ |
|---|---|---|
| 01 | [01-PRODUCT-ARCHITECTURE-SPEC.md](docs/01-PRODUCT-ARCHITECTURE-SPEC.md) | Bài toán thị trường, kiến trúc 4 HĐH, giải pháp vượt rào Apple/Google, 5 Persona, so sánh đối thủ, lộ trình 8 Milestone & Out of Scope |
| 02 | [02-FUNCTIONAL-REQUIREMENTS.md](docs/02-FUNCTIONAL-REQUIREMENTS.md) | 100 yêu cầu chức năng (`FR-001` → `FR-100`) chia 12 phân hệ + Bảng Test Case Checklist (`TC-001` → `TC-100`) ánh xạ 1:1 |
| 03 | [03-NON-FUNCTIONAL-REQUIREMENTS.md](docs/03-NON-FUNCTIONAL-REQUIREMENTS.md) | 36 yêu cầu phi chức năng (`NFR-001` → `NFR-036`): độ trễ, bộ nhớ, pin di động, bảo mật phần cứng, WCAG AA, Store compliance |
| 04 | [04-DATA-MODEL-SYNC-SPEC.md](docs/04-DATA-MODEL-SYNC-SPEC.md) | FFI Rust Core, SQLite WAL + FTS5 + Vector DDL hoàn chỉnh, chỉ mục tường minh, cập nhật nguyên tử, đồng bộ CRDT E2EE |
| 05 | [05-UI-UX-DESIGN-SYSTEM.md](docs/05-UI-UX-DESIGN-SYSTEM.md) | Hệ thống Design Tokens (3 trạng thái nền, 5 màu nhấn Persona), thang chữ 6 bậc, đặc tả màn hình Desktop & Mobile Native |
| 06 | [06-AI-BYOK-AGENT-PROTOCOL.md](docs/06-AI-BYOK-AGENT-PROTOCOL.md) | Giao thức `LLMProviderAdapter`, bảng mã lỗi tiếng Việt, PII/Secret Redactor, `WebMCP`, `Differential AXTree` & Safety Gate |
| 07 | [07-UI-UX-AI-OPTIMIZATION-RESEARCH.md](docs/07-UI-UX-AI-OPTIMIZATION-RESEARCH.md) | Nghiên cứu chuyên sâu & đặc tả tối ưu UI (Spatial Budget >= 88%), UX (Ambient & Browse for Me) và AI Core (Prefix Cache, Int8 Vector, Phòng thủ 4 lớp) |
| 08 | [08-FRONTIER-LABS-SPEC.md](docs/08-FRONTIER-LABS-SPEC.md) | Đặc tả khả thi & kiến trúc 6+1 tính năng đột phá: Velox Morph, ChronoGit, Cortex Ambient RAG, Shadow Swarm, GhostRoom E2EE, AirHud & `velox-mcp` |
| 09 | [09-ALGORITHMS-PERFORMANCE-MEMORY-AI-SPEC.md](docs/09-ALGORITHMS-PERFORMANCE-MEMORY-AI-SPEC.md) | Phân tích toán học 5 thuật toán lõi, công nghệ hiệu năng đa tiến trình, kiến trúc giảm ~80% RAM và tối ưu hoá AI/KV-Cache/GBNF |
| 10 | [10-SPATIAL-FLUID-GENERATIVE-UI-SPEC.md](docs/10-SPATIAL-FLUID-GENERATIVE-UI-SPEC.md) | Đặc tả Spatial Canvas (Semantic Zoom), Đảo Biến Hình + Radial Menu, Vật lý Lò xo & Quang học, Lego UI & Đọc vị Quỹ đạo |
| 11 | [11-COMPETITOR-BENCHMARK-CHROME-ARC-DIA-ZEN.md](docs/11-COMPETITOR-BENCHMARK-CHROME-ARC-DIA-ZEN.md) | Đối chiếu 14 trục Chrome, Arc, Dia, Zen Browser → thiết kế lợi thế vượt trội & ma trận truy vết mã nguồn Velox |

### Lệnh Chạy & Kiểm thử Mã nguồn Thực thi (`cargo test` + `swift test`)
```bash
cargo test --workspace
cargo run -p velox-desktop
cd packages/mobile-swift-core && swift test
```

### Chạy bản desktop với nhân Chromium (macOS, Apple Silicon)

`crates/velox-app` nhúng Chromium qua [CEF](https://github.com/chromiumembedded/cef) bằng [cef-rs](https://github.com/tauri-apps/cef-rs). Crate này có workspace riêng nên `cargo test --workspace` ở gốc không cần CEF.

Shell UI (HTML do `velox-desktop` phục vụ trên cổng loopback) phủ cả cửa sổ; trang web của mỗi tab là một BrowserView riêng đặt đè đúng vào vùng nội dung mà shell báo qua `POST /api/native/views`. CEF chạy kiểu Alloy vì kiểu Chrome chỉ cho một BrowserView mỗi cửa sổ.

```bash
brew install cmake ninja              # một lần
scripts/setup-cef-macos.sh --run      # lần đầu tải CEF (~360 MB) về ~/.local/share/cef, dựng và mở Velox.app
scripts/setup-cef-macos.sh --run --url=https://wikipedia.org   # mở thẳng một URL
```

Profile (cookie, đăng nhập) lưu ở `~/Library/Application Support/Velox`; đặt `VELOX_PROFILE_DIR` để dùng thư mục khác.

**Lỗi đã biết**
- Bản debug ký ad-hoc nên có thể bị macOS hỏi mật khẩu Keychain cho "Chromium Safe Storage" sau mỗi lần build lại; app đã bật `--use-mock-keychain` cho bản debug để tránh việc này. Nếu vẫn bị hỏi, chọn **Deny**.

---

## 3. Xem & Kiểm thử Bộ Thiết kế Tương tác (`prototypes/`)

Bộ prototype chạy thuần HTML5 + CSS Tokens + Vanilla JS (không phụ thuộc Tailwind CDN hay bundler, hỗ trợ đầy đủ 3 trạng thái nền, 5 Persona, cỡ chữ trợ năng 100%–125%, và 4 trạng thái dữ liệu).

```bash
python3 -m http.server 8765   # chạy ở thư mục gốc repo
```

Sau đó mở trình duyệt tới:
- `http://localhost:8765/prototypes/index.html` — Hub trình diễn tổng hợp kèm thanh Inspector thực nghiệm.
- `http://localhost:8765/prototypes/desktop-browser.html` — Bản Desktop (chuyển đổi trực tiếp macOS ↔ Windows 11 PC, Tab Dọc/Ngang/Zen, Split-View, Omnibox, Copilot & Safety Gate).
- `http://localhost:8765/prototypes/mobile-native.html` — Bản Mobile Native (iOS 18 SwiftUI & Android 15 Jetpack Compose, 6 màn hình 1 ngón cái).
- `http://localhost:8765/prototypes/byok-ai-studio.html` — Trung tâm Khoá BYOK, Router 4 vai trò, Live PII Redactor, Ngân sách & Persona Studio.
- `http://localhost:8765/prototypes/ecosystem-sync.html` — Trang tải 5 nền tảng (kèm SHA-256 APK OTA) & Ghép đôi đồng bộ E2EE 24 từ / QR.
- `http://localhost:8765/prototypes/frontier-labs.html` — Phòng thử nghiệm tương tác 6+1 tính năng đột phá (Morph, ChronoGit, Shadow Swarm, Cortex & GhostRoom, AirHud & Local MCP).
- `http://localhost:8765/prototypes/perf-memory-lab.html` — Phòng mô phỏng định lượng Thuật toán (`FreezeScore`, `Int8` 260-byte SIMD), Ngân sách RAM & Đường ống AI.
- `http://localhost:8765/prototypes/spatial-fluid-ui.html` — Phòng trải nghiệm Spatial Canvas, Đảo Biến Hình + Radial Menu, Quang học `--mx`/`--my`, Lego UI & Anticipatory Raycast.

---

## Giấy phép

Phát hành theo [Mozilla Public License 2.0](LICENSE). Bạn được dùng, sửa và phân phối, kể cả trong sản phẩm thương mại; phần sửa trên các file của dự án phải được công khai theo cùng giấy phép.
