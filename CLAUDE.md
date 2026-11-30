# velox-browser — Bối cảnh Workspace & Quy tắc Dự án

**Velox Browser** là dự án trình duyệt thế hệ mới lấy AI làm gốc (AI-as-Core), hỗ trợ BYOK + Local/On-Device AI, đồng bộ Zero-Knowledge E2EE trên 4 nhóm nền tảng: **macOS**, **Windows/Linux PC**, **Native iOS (Swift 6 + SwiftUI)** và **Native Android (Kotlin + Jetpack Compose)**. Repo nằm trên ổ ngoài tại `/Volumes/M4ProMax/velox/velox-browser`, cạnh thư mục build Brave `../brave-build.noindex/` — đọc `../START-HERE.md` khi mở trên máy mới.

- **Hướng desktop hiện tại: fork Brave** — đọc `docs/12-BRAVE-FORK-PLAN.md` trước khi làm gì với bản desktop. Tính năng gọi server của Brave chuyển sang server Velox hoặc thuật toán trong app, không chỉ tắt đi.
- Repo này và fork `../brave-build.noindex/src/brave` là hai git repo riêng; chạy `git` trong đúng repo của việc đang làm.

## Bản đồ Tài liệu Đặc tả (`docs/`)

| Tài liệu | Nội dung |
|---|---|
| `docs/01-PRODUCT-ARCHITECTURE-SPEC.md` | Tầm nhìn, kiến trúc Shared Rust Core (`velox-core`) + Native OS Shells (Mac/PC/iOS/Android), 5 Persona, so sánh đối thủ, lộ trình 8 Milestone |
| `docs/02-FUNCTIONAL-REQUIREMENTS.md` | 100 yêu cầu chức năng (`FR-001`..`FR-100`) chia 12 phân hệ + bảng Test Case Checklist (`TC-001`..`TC-100`) |
| `docs/03-NON-FUNCTIONAL-REQUIREMENTS.md` | 36 yêu cầu phi chức năng (`NFR-001`..`NFR-036`): hiệu năng, pin, hộp cát, mã hoá phần cứng, trợ năng, store policy |
| `docs/04-DATA-MODEL-SYNC-SPEC.md` | Kiến trúc FFI Rust (`N-API` / `UniFFI`), SQLite WAL + FTS5 + Vector DDL chuẩn chạy thật, giao thức đồng bộ E2EE CRDT |
| `docs/05-UI-UX-DESIGN-SYSTEM.md` | Hệ thống Design Tokens (Sáng/Tối/Theo hệ thống), thang chữ 6 bậc, bản đồ màn hình Desktop & Mobile Native, 3 trạng thái dữ liệu |
| `docs/06-AI-BYOK-AGENT-PROTOCOL.md` | Giao thức `LLMProviderAdapter`, bảng mã lỗi tiếng Việt, PII/Secret Redactor, `WebMCP`, `Differential AXTree` & Safety Gate |
| `docs/07-UI-UX-AI-OPTIMIZATION-RESEARCH.md` | Nghiên cứu tối ưu UI (Spatial Budget >= 88%, 3-Snap Sheet), UX (Browse for Me, Inline Lens) và AI Core (Prefix Cache, Int8 Vector, Phòng thủ 4 lớp) |
| `docs/08-FRONTIER-LABS-SPEC.md` | Kiến trúc 6+1 tính năng đột phá: Morph, ChronoGit, Cortex Ambient RAG, Shadow Swarm, GhostRoom, AirHud & `velox-mcp` |
| `docs/09-ALGORITHMS-PERFORMANCE-MEMORY-AI-SPEC.md` | 5 thuật toán lõi (Bloom L2, Int8 SIMD, FastCDC, FreezeScore, HLC), tối ưu hiệu năng, giảm ~80% RAM và AI runtime |
| `docs/10-SPATIAL-FLUID-GENERATIVE-UI-SPEC.md` | Spatial Canvas (Semantic Zoom), Fluid Island + Radial Menu, Vật lý Lò xo & Quang học, Lego UI & Anticipatory Raycast |
| `docs/11-COMPETITOR-BENCHMARK-CHROME-ARC-DIA-ZEN.md` | Đối chiếu 14 trục kỹ thuật giữa Chrome, Arc, Dia, Zen Browser và ma trận truy vết triển khai Velox |
| `docs/12-BRAVE-FORK-PLAN.md` | Quyết định fork Brave, bố cục thư mục, lệnh build, hướng xử lý tính năng phụ thuộc server Brave, lộ trình M0–M5 |
| `docs/13-VELOX-UPDATE-SERVER.md` | Server cập nhật thành phần riêng (server Brave từ chối bản fork): go-update + DynamoDB Local + nginx trên server nhà, khoá ký, thứ tự chuyển thành phần U1–U4 |

## Bản đồ Mã nguồn Triển khai (`crates/`, `packages/`, `apps/`, `chromium-patches/`)

| Thành phần | Vai trò |
|---|---|
| `crates/velox-core` | Lõi 100% Rust (`rusqlite` WAL+FTS5, `blake3`+`zstd` ChronoGit, `argon2`+`XChaCha20-Poly1305`+`X25519`+`HLC`, L2 Bloom Adblock `256 KB`, 4-Layer Privacy `bumpalo`, `Int8` 260B RRF, `FreezeScore`, BYOK/Ollama Router, C-ABI FFI) |
| `crates/velox-mcp` | Local MCP Server JSON-RPC 2.0 bằng Rust thuần có kiểm soát Space Grant & Exclusion List |
| `crates/velox-desktop` | Thư viện host: server axum loopback phục vụ shell UI (`ui/`) + API; cầu nối native `POST /api/native/views` và `HostHandle`. Binary `velox-desktop` = chế độ CLI cũ (mở Chrome `--app`, không hiện được web ngoài trong tab) |
| `crates/velox-app` | Bản thử desktop (`Velox.app`, trước khi chọn fork Brave — chỉ để tham khảo): CEF qua cef-rs, chạy host ở thread nền, mỗi tab là BrowserView overlay. **Workspace riêng** (cần CEF + cmake) — build/chạy bằng `scripts/setup-cef-macos.sh --run`, không bằng `cargo` ở gốc. Dùng kiểu Alloy vì kiểu Chrome chỉ cho 1 BrowserView mỗi cửa sổ |
| `chromium-patches` | Cầu nối `BUILD.gn` + C++ `velox_core_ffi.h` nhúng thẳng `libvelox_core.a` vào cây nguồn `chromium/src` |
| `packages/mobile-swift-core` | Gói lõi Swift 6 chạy thật (`swift test`) cho iOS/macOS (`WKContentRuleList`, Redactor, Int8 Vector, HLC, 1-Thumb/3-Snap/Glance) |
| `apps/android-kotlin` | Lõi Kotlin + Jetpack Compose (`AndroidX WebKit ProfileStore`, Adblock Interceptor, Direct APK SHA-256, 1-Thumb UI) |

## Bản đồ Prototype Thiết kế (`prototypes/`)

| File | Mục đích |
|---|---|
| `prototypes/index.html` | Hub điều phối trung tâm + Inspector thực nghiệm (Theme 3 trạng thái, 5 Persona, Cỡ chữ 100–125%, 4 Trạng thái dữ liệu) |
| `prototypes/desktop-browser.html` | Thiết kế Desktop thích ứng macOS & Windows 11 PC (Tab dọc/ngang/Zen, Split-View, Omnibox, Lens, AI Copilot & Safety Gate) |
| `prototypes/mobile-native.html` | Thiết kế Mobile Native iOS 18 (SwiftUI) & Android 15 (Jetpack Compose) với 6 màn hình tối ưu ngón cái |
| `prototypes/byok-ai-studio.html` | Quản lý khoá BYOK, Router 4 vai trò, Live PII Redactor, biểu đồ ngân sách đơn sắc, Persona Studio |
| `prototypes/ecosystem-sync.html` | Cổng tải 5 đích cài đặt (Mac/Win/Linux/iOS/Android APK OTA + SHA-256) & ghép đôi E2EE 24 từ / QR |
| `prototypes/frontier-labs.html` | Phòng thử nghiệm 6+1 tính năng đột phá (Morph, ChronoGit, Shadow Swarm, Cortex & GhostRoom, AirHud & Local MCP) |
| `prototypes/perf-memory-lab.html` | Mô phỏng toán học `FreezeScore`, ngân sách RAM (-80%), nén nhị phân Int8 260B và đường ống cắt token AI |
| `prototypes/spatial-fluid-ui.html` | Trải nghiệm Spatial Canvas, Đảo Biến Hình, Radial Menu 6 lát, Quang học `--mx`/`--my`, Web Audio & Lego UI |

---

## Quy tắc hành vi coding chung (nhúng từ `../.claude/CODING_GUIDELINES.md` — áp dụng MỌI task)

> Nguồn canonical: `../.claude/CODING_GUIDELINES.md` — sửa nội dung dưới đây thì đồng bộ lại cả 2 nơi.

**Tradeoff:** Các quy tắc này thiên về thận trọng hơn tốc độ. Với việc nhỏ/tầm thường, dùng phán đoán hợp lý.

**1. Suy nghĩ trước khi code** — Đừng giả định, đừng giấu sự mơ hồ, nêu rõ trade-off. Nêu rõ giả định của bạn, nếu không chắc thì hỏi. Nếu có nhiều cách hiểu, trình bày cả — đừng tự chọn 1 cách âm thầm. Nếu có cách đơn giản hơn, nói ra. Nếu có gì không rõ, dừng lại, gọi tên đúng chỗ mơ hồ, hỏi.

**2. Đơn giản trước tiên** — Code tối thiểu để giải quyết đúng vấn đề, không có gì mang tính suy đoán. Không thêm tính năng ngoài những gì đã yêu cầu, không tạo abstraction cho code dùng 1 lần, không thêm "linh hoạt/cấu hình" nếu không ai yêu cầu, không viết error handling cho tình huống không thể xảy ra. Nếu viết 200 dòng mà có thể rút còn 50 — viết lại. Tự hỏi: "1 senior engineer có thấy cái này overcomplicated không?"

**3. Thay đổi có phẫu thuật** — Chỉ đụng đúng chỗ cần, chỉ dọn phần mình gây ra. Đừng "cải thiện" code/comment/format lân cận không liên quan, đừng refactor thứ không hỏng, giữ đúng style hiện có. Chỉ xoá import/biến/hàm mà CHÍNH thay đổi của bạn làm thừa ra — dead code có sẵn từ trước thì nêu ra, đừng tự xoá. Phép thử: mỗi dòng thay đổi phải truy ngược được tới yêu cầu của người dùng.

**4. Thực thi hướng-mục-tiêu** — Định nghĩa tiêu chí thành công, lặp tới khi verify được. "Thêm validation" → viết test cho input không hợp lệ rồi làm pass; "Sửa bug" → viết test tái hiện bug rồi làm pass; "Refactor X" → đảm bảo test pass cả trước/sau. Task nhiều bước thì nêu ngắn gọn kế hoạch kèm cách verify từng bước.

**5. Pull đầu phiên, Commit + Push khi hoàn thành việc** — Đầu mỗi phiên: tự quyết định có cần `git pull` không (vd: khả năng remote đã đổi từ máy khác); nếu pull mà conflict thì tự resolve theo nguyên tắc phẫu thuật (mục 3), phức tạp/không rõ ý đồ thì dừng lại hỏi. Mỗi khi 1 task/milestone/fix đã verify xong thì tự commit ngay, không cần hỏi lại (standing permission người dùng đã cho 2026-08-14, áp dụng mọi repo, kể cả sub-agent có Bash). Chỉ `git add` đúng tên file thuộc việc vừa xong — TUYỆT ĐỐI không `git add -A`/`git add .`; chạy `git status` trước để không gom nhầm việc dở dang không liên quan. Message ngắn gọn, nêu "tại sao". Cập nhật 2026-08-15: commit xong thì `git push` luôn, không cần hỏi trước mỗi lần nữa (standing permission); nếu bị reject thì pull/resolve rồi push lại, không `--force` trừ khi được yêu cầu rõ.
