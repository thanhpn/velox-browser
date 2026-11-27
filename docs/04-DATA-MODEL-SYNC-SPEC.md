# 04. Đặc tả Lõi Rust (`velox-core`), Cơ sở dữ liệu SQLite & Đồng bộ E2EE — Velox Browser

Tài liệu đặc tả kiến trúc cầu nối FFI của thư viện lõi `velox-core`, lược đồ cơ sở dữ liệu SQLite WAL + FTS5 + Vector cục bộ (chạy thực thi trực tiếp không lỗi trên SQLite 3.45+) và giao thức đồng bộ Zero-Knowledge E2EE CRDT giữa PC, Mac, iOS và Android.

---

## 1. Kiến trúc Cầu nối Đa Nền tảng (`velox-core`)

`crates/velox-core` là crate Rust duy nhất đóng gói toàn bộ nghiệp vụ không phụ thuộc giao diện:
- `velox_router`: Định tuyến BYOK SSE streaming, retry/backoff, fallback chain.
- `velox_redactor`: Lọc PII & bí mật (`Luhn`, `sk-*`, `AIza*`, `ghp_*`, `Bearer`, `.env`).
- `velox_shield`: Bộ lọc `adblock-rust` + xuất rule cho `WKContentRuleList` (iOS) + Link Tracking Stripper.
- `velox_storage`: Quản lý SQLite WAL, FTS5 BM25, truy vấn tương đồng cosine trên vector nén `INT8/F16` và tính toán ngân sách `micro_usd`.
- `velox_crypto_sync`: Sinh 24 từ BIP-39, dẫn xuất `Argon2id`, mã hoá `XChaCha20-Poly1305` và hợp nhất CRDT theo Hybrid Logical Clock (`HLC`).

```mermaid
flowchart LR
    Core["velox-core (Rust Workspace)"] --> NAPI["napi-rs -> velox_core.node (macOS / Win / Linux)"]
    Core --> Swift["UniFFI -> VeloxCore.xcframework (iOS 17+ Swift 6)"]
    Core --> Kotlin["UniFFI -> libvelox_core.so + Kotlin JNI (Android API 29+)"]
```

---

## 2. Lược đồ Cơ sở dữ liệu SQLite Cục bộ (DDL Chuẩn Chạy Thật)

### Quy ước thiết kế bắt buộc
1. **Không lưu API Key trong SQLite:** Bảng `ai_provider_configs` chỉ lưu `keychain_ref_id` để tra khoá từ phần cứng HĐH (`safeStorage` / iOS Keychain / Android Keystore).
2. **Đơn vị tiền tệ bằng số nguyên (`micro_usd`):** `1 USD = 1,000,000 micro_usd` (tránh sai số dấu phẩy động khi cộng dồn chi phí từng lượt gọi AI).
3. **Mọi chỉ mục đều phục vụ truy vấn thật:** Mỗi câu lệnh `CREATE INDEX` ghi rõ truy vấn được tăng tốc.

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;

-- 1. Không gian làm việc & Persona gắn kèm
CREATE TABLE IF NOT EXISTS spaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT NOT NULL,
    persona TEXT NOT NULL CHECK (persona IN ('dev', 'research', 'finance', 'creator', 'everyday')),
    accent_token TEXT NOT NULL,
    session_partition TEXT NOT NULL UNIQUE,
    keep_alive INTEGER NOT NULL DEFAULT 0 CHECK (keep_alive IN (0, 1)),
    sort_order INTEGER NOT NULL DEFAULT 0,
    hlc_ts TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);

-- 2. Trạng thái Tab (bao gồm Tab đang mở & Tab đang đóng băng)
CREATE TABLE IF NOT EXISTS tabs_state (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    parent_tab_id TEXT REFERENCES tabs_state(id) ON DELETE SET NULL,
    split_group_id TEXT,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    favicon_url TEXT,
    is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
    is_frozen INTEGER NOT NULL DEFAULT 0 CHECK (is_frozen IN (0, 1)),
    scroll_y INTEGER NOT NULL DEFAULT 0,
    estimated_ram_kb INTEGER NOT NULL DEFAULT 0,
    cached_summary TEXT,
    last_active_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);

-- Đỡ cho truy vấn: Nạp danh sách tab đang mở theo Space và phát hiện tab quá hạn đóng băng
CREATE INDEX IF NOT EXISTS idx_tabs_space_active
    ON tabs_state (space_id, is_frozen, last_active_at DESC);

-- 3. Dấu trang & Trích đoạn Tri thức (Web Clipper)
CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    folder_path TEXT NOT NULL DEFAULT '/',
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    excerpt TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    hlc_ts TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);

-- Đỡ cho truy vấn: Hiển thị dấu trang còn hiệu lực theo Space và thư mục
CREATE INDEX IF NOT EXISTS idx_bookmarks_space_folder
    ON bookmarks (space_id, folder_path, updated_at DESC)
    WHERE deleted_at IS NULL;

-- 4. Lịch sử Trang Đã Đọc & Chỉ mục Toàn văn FTS5
CREATE TABLE IF NOT EXISTS history_pages (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL UNIQUE,
    domain TEXT NOT NULL,
    title TEXT NOT NULL,
    clean_excerpt TEXT NOT NULL DEFAULT '',
    word_count INTEGER NOT NULL DEFAULT 0,
    total_read_seconds INTEGER NOT NULL DEFAULT 0,
    visit_count INTEGER NOT NULL DEFAULT 1,
    last_visited_at INTEGER NOT NULL,
    deleted_at INTEGER
);

-- Đỡ cho truy vấn: Xoá lịch sử theo tên miền hoặc khoảng thời gian và dọn trang cũ
CREATE INDEX IF NOT EXISTS idx_history_domain_visited
    ON history_pages (domain, last_visited_at DESC);

CREATE TABLE IF NOT EXISTS history_visits (
    id TEXT PRIMARY KEY,
    page_id TEXT NOT NULL REFERENCES history_pages(id) ON DELETE CASCADE,
    space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
    visited_at INTEGER NOT NULL,
    dwell_seconds INTEGER NOT NULL DEFAULT 0
);

-- Đỡ cho truy vấn: Lịch sử truy cập theo dòng thời gian gần nhất
CREATE INDEX IF NOT EXISTS idx_visits_time
    ON history_visits (visited_at DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS history_fts USING fts5(
    page_id UNINDEXED,
    title,
    clean_excerpt,
    url,
    tokenize = 'unicode61 remove_diacritics 0'
);

-- 5. Kho Vector Ngữ nghĩa Cục bộ (mặc định Int8 256-dim = 256 bytes/trang, đồng bộ vòng đời với history_pages)
CREATE TABLE IF NOT EXISTS semantic_embeddings (
    page_id TEXT PRIMARY KEY REFERENCES history_pages(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL,
    dims INTEGER NOT NULL DEFAULT 256,
    quantization TEXT NOT NULL DEFAULT 'i8' CHECK (quantization IN ('f32', 'f16', 'i8')),
    vector_blob BLOB NOT NULL,
    norm REAL NOT NULL,
    byte_size INTEGER NOT NULL,
    last_accessed_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);

-- Đỡ cho truy vấn: Thuật toán LRU dọn vector ít dùng khi chạm ngưỡng trần 500 MB
CREATE INDEX IF NOT EXISTS idx_embeddings_lru
    ON semantic_embeddings (last_accessed_at ASC);

-- 6. Luật Khiên Bảo vệ & Miễn trừ AI theo Tên miền
CREATE TABLE IF NOT EXISTS shield_domain_rules (
    domain TEXT PRIMARY KEY,
    adblock_enabled INTEGER NOT NULL DEFAULT 1 CHECK (adblock_enabled IN (0, 1)),
    fingerprint_level TEXT NOT NULL DEFAULT 'standard' CHECK (fingerprint_level IN ('off', 'standard', 'strict')),
    ai_excluded INTEGER NOT NULL DEFAULT 0 CHECK (ai_excluded IN (0, 1)),
    hlc_ts TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

-- 7. Cấu hình Nhà cung cấp BYOK (KHÔNG chứa API Key thô)
CREATE TABLE IF NOT EXISTS ai_provider_configs (
    id TEXT PRIMARY KEY,
    provider_type TEXT NOT NULL CHECK (provider_type IN ('openai', 'anthropic', 'gemini', 'deepseek', 'groq', 'openrouter', 'ollama', 'on_device', 'custom')),
    display_name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    default_model TEXT NOT NULL,
    role_fast_model TEXT,
    role_balanced_model TEXT,
    role_reasoning_model TEXT,
    role_vision_model TEXT,
    keychain_ref_id TEXT NOT NULL,
    priority_order INTEGER NOT NULL DEFAULT 100,
    is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
    updated_at INTEGER NOT NULL
);

-- 8. Hội thoại AI & Tin nhắn Ngữ cảnh
CREATE TABLE IF NOT EXISTS ai_conversations (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    source_urls_json TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

-- Đỡ cho truy vấn: Danh sách hội thoại gần nhất trong mỗi Space
CREATE INDEX IF NOT EXISTS idx_ai_conv_space_updated
    ON ai_conversations (space_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant', 'tool')),
    content TEXT NOT NULL,
    citations_json TEXT NOT NULL DEFAULT '[]',
    model_used TEXT,
    redacted_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

-- Đỡ cho truy vấn: Nạp toàn bộ luồng tin nhắn của một hội thoại theo thứ tự thời gian
CREATE INDEX IF NOT EXISTS idx_ai_msg_conv_time
    ON ai_messages (conversation_id, created_at ASC);

-- 9. Sổ cái Token & Ngân sách Chi tiêu theo Ngày (Số nguyên micro_usd + đo Prefix Cache)
CREATE TABLE IF NOT EXISTS token_usage_ledger (
    usage_date TEXT NOT NULL,
    provider_id TEXT NOT NULL REFERENCES ai_provider_configs(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    cached_input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_micro_usd INTEGER NOT NULL DEFAULT 0,
    request_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (usage_date, provider_id, model_id)
);

-- 10. Nhật ký Kiểm toán Agent & Cổng Phanh An toàn
CREATE TABLE IF NOT EXISTS agent_action_logs (
    id TEXT PRIMARY KEY,
    conversation_id TEXT REFERENCES ai_conversations(id) ON DELETE SET NULL,
    tab_url TEXT NOT NULL,
    action_type TEXT NOT NULL CHECK (action_type IN ('navigate', 'click_node', 'fill_node', 'select_option', 'scroll', 'extract_table')),
    target_node_ref TEXT NOT NULL,
    gate_decision TEXT NOT NULL CHECK (gate_decision IN ('auto_allowed', 'user_approved', 'user_rejected', 'blocked_policy', 'aborted_by_user')),
    created_at INTEGER NOT NULL
);

-- Đỡ cho truy vấn: Hiển thị nhật ký kiểm toán gần nhất và xoá bản ghi quá 30 ngày
CREATE INDEX IF NOT EXISTS idx_agent_logs_created
    ON agent_action_logs (created_at DESC);

-- 11. Nhật ký Hoạt động CRDT Đồng bộ Zero-Knowledge E2EE
CREATE TABLE IF NOT EXISTS sync_crdt_oplog (
    op_id TEXT PRIMARY KEY,
    hlc_ts TEXT NOT NULL,
    device_id TEXT NOT NULL,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('space', 'bookmark', 'shield_rule', 'handoff')),
    entity_id TEXT NOT NULL,
    encrypted_payload BLOB NOT NULL,
    acked_by_relay INTEGER NOT NULL DEFAULT 0 CHECK (acked_by_relay IN (0, 1)),
    created_at INTEGER NOT NULL
);

-- Đỡ cho truy vấn: Lấy các bản ghi CRDT chưa đẩy lên relay theo thứ tự HLC
CREATE INDEX IF NOT EXISTS idx_sync_pending_hlc
    ON sync_crdt_oplog (acked_by_relay, hlc_ts ASC)
    WHERE acked_by_relay = 0;

-- 12. Bản vá giao diện AI chạy trong hộp cát (Velox Morph)
CREATE TABLE IF NOT EXISTS morph_recipes (
    id TEXT PRIMARY KEY,
    domain TEXT NOT NULL,
    url_pattern TEXT NOT NULL,
    title TEXT NOT NULL,
    extractor_spec_json TEXT NOT NULL,
    sandbox_bundle_code TEXT NOT NULL,
    schema_hash TEXT NOT NULL,
    is_auto_apply INTEGER NOT NULL DEFAULT 1 CHECK (is_auto_apply IN (0, 1)),
    updated_at INTEGER NOT NULL
);

-- Đỡ cho truy vấn: Tự động tìm và áp dụng Morph Recipe ngay khi người dùng mở lại domain
CREATE INDEX IF NOT EXISTS idx_morph_domain_auto
    ON morph_recipes (domain, is_auto_apply, updated_at DESC);

-- 13. Ảnh chụp Lịch sử ChronoGit (Content-Addressable Storage BLAKE3)
CREATE TABLE IF NOT EXISTS chrono_snapshots (
    id TEXT PRIMARY KEY,
    page_id TEXT NOT NULL REFERENCES history_pages(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    snapshot_kind TEXT NOT NULL CHECK (snapshot_kind IN ('text_cas', 'dom_cas')),
    content_blake3 TEXT NOT NULL,
    compressed_blob BLOB NOT NULL,
    byte_size INTEGER NOT NULL,
    captured_at INTEGER NOT NULL
);

-- Đỡ cho truy vấn: Lấy lịch sử các phiên bản theo thời gian của một URL và khử trùng lặp BLAKE3
CREATE INDEX IF NOT EXISTS idx_chrono_url_time
    ON chrono_snapshots (url, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_chrono_blake3
    ON chrono_snapshots (content_blake3);

-- 14. Nhánh Phiên Làm việc (Session Branching DAG)
CREATE TABLE IF NOT EXISTS session_branches (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    parent_branch_id TEXT REFERENCES session_branches(id) ON DELETE SET NULL,
    branch_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'merged', 'discarded')),
    tabs_manifest_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

-- Đỡ cho truy vấn: Liệt kê các nhánh đang hoạt động theo Space để chuyển nhánh tức thì
CREATE INDEX IF NOT EXISTS idx_branches_space_status
    ON session_branches (space_id, status, updated_at DESC);

-- 15. Cấp quyền cho Client kết nối Cổng Local MCP (velox-mcp)
CREATE TABLE IF NOT EXISTS mcp_client_grants (
    client_id TEXT PRIMARY KEY,
    client_name TEXT NOT NULL,
    allowed_spaces_json TEXT NOT NULL DEFAULT '[]',
    allow_shadow_swarm INTEGER NOT NULL DEFAULT 0 CHECK (allow_shadow_swarm IN (0, 1)),
    token_keychain_ref TEXT NOT NULL,
    last_called_at INTEGER,
    revoked_at INTEGER
);
```

### Quy tắc Cập nhật Nguyên tử (Chống Đọc-Sửa-Ghi Mất Dữ Liệu)
Mọi phép cộng dồn chi phí token và thời gian đọc **bắt buộc** thực hiện trực tiếp bằng một câu SQL `INSERT ... ON CONFLICT DO UPDATE`, tuyệt đối không đọc ra bộ nhớ rồi ghi đè:

```sql
INSERT INTO token_usage_ledger (usage_date, provider_id, model_id, input_tokens, cached_input_tokens, output_tokens, cost_micro_usd, request_count)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)
ON CONFLICT(usage_date, provider_id, model_id) DO UPDATE SET
    input_tokens        = token_usage_ledger.input_tokens + excluded.input_tokens,
    cached_input_tokens = token_usage_ledger.cached_input_tokens + excluded.cached_input_tokens,
    output_tokens       = token_usage_ledger.output_tokens + excluded.output_tokens,
    cost_micro_usd      = token_usage_ledger.cost_micro_usd + excluded.cost_micro_usd,
    request_count       = token_usage_ledger.request_count + 1;
```

---

## 3. Giao thức Đồng bộ Zero-Knowledge E2EE CRDT

### 3.1. Chuỗi Khoá & Ghép Đôi Đa Thiết Bị Không Tài Khoản
- **Nguồn khoá gốc:** Thiết bị đầu tiên sinh cụm **24 từ BIP-39** (`256-bit` entropy).
- **Dẫn xuất khoá chủ (`MasterKey`):** `Argon2id(mnemonic_bytes, salt_chain_id, m=65536 KiB, t=3, p=4) -> 32 bytes`.
- **Phân tầng khoá con (HKDF-SHA256):**
  - `SyncDataKey`: Dùng để mã hoá từng phép biến đổi CRDT bằng `XChaCha20-Poly1305` (mỗi gói tin kèm `24-byte` nonce ngẫu nhiên CSPRNG + `AAD = entity_type || entity_id || hlc_ts`).
  - `RelayAuthKey`: Dùng để ký yêu cầu gửi/nhận với Relay Server mà không bao giờ làm lộ `SyncDataKey`.

```mermaid
sequenceDiagram
    participant PC as "Desktop Mac/PC (Đã có Sync Chain)"
    participant Relay as "Zero-Knowledge Relay (Chỉ thấy Ciphertext)"
    participant Mobile as "iOS / Android App (Thiết bị mới)"

    PC->>PC: "Sinh cặp khoá tạm X25519 + PairingSession (hiệu lực 180s)"
    PC->>Mobile: "Hiển thị QR Code chứa (session_id, ephemeral_pub, relay_url)"
    Mobile->>Mobile: "Sinh X25519 tạm của Mobile + quét QR"
    Mobile->>Relay: "Gửi join_request(session_id, mobile_pub)"
    Relay->>PC: "Chuyển tiếp mobile_pub"
    PC->>PC: "Tính shared_secret -> Mã hoá 24 từ chủ bằng XChaCha20-Poly1305"
    PC->>Relay: "Đẩy encrypted_seed_bundle (TTL 60s, đọc 1 lần)"
    Mobile->>Relay: "Tải encrypted_seed_bundle và giải mã"
    Mobile->>Mobile: "Lưu khoá vào Secure Enclave / Android Keystore & Kéo CRDT OpLog"
```

### 3.2. Phạm vi Đồng bộ & Quy tắc Giải quyết Xung đột
| Thực thể | Đồng bộ tự động E2EE? | Quy tắc Hợp nhất (CRDT) |
|---|---|---|
| **Spaces & Personas** | Có | Last-Write-Wins theo `hlc_ts` từng trường; xoá mềm qua `deleted_at`. |
| **Bookmarks & Web Clips** | Có | LWW-Element-Set theo `hlc_ts`; trùng URL trong cùng thư mục giữ bản mới nhất. |
| **Shield Domain Rules** | Có | LWW theo `domain` + `hlc_ts`. |
| **Tab Handoff & AI Chat Snapshot** | Theo lệnh hoặc Space đang ghim | Gói đẩy một lần (ephemeral push) tới `target_device_id`, giữ nguyên câu hỏi và trích dẫn `[1][2]`. |
| **API Keys (BYOK)** | **KHÔNG đồng bộ tự động qua mây** | Khoá API chỉ nằm trong phần cứng từng máy (chỉ cho phép chuyển trực tiếp qua luồng QR cục bộ nếu người dùng bật xác thực sinh trắc học 2 đầu). |
