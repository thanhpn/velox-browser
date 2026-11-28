# Velox Browser — Chromium C++ Source & CEF Integration (`chromium-patches/`)

Kiến trúc chuẩn công nghiệp (tương đồng cách **Brave**, **Arc**, **Edge** kết hợp Chromium C++ với Rust):

1. **Chế độ chạy tức thì trên máy trạm (`crates/velox-desktop`):**
   - Dùng Rust Workspace làm bộ não và tiến trình điều khiển trực tiếp nhân Chromium (`CEF_RUNTIME_STYLE_CHROME` qua crate `cef`, hoặc Chromium Binary + WebSocket CDP `Fetch.enable` trên `velox-desktop`).
   - 0% Node.js, 0% Electron.

2. **Chế độ biên dịch thẳng vào cây `chromium/src` (Cloud CI / SSD `>= 200 GB`):**
   - Biên dịch `crates/velox-core` thành thư viện tĩnh bản địa `target/release/libvelox_core.a` (`cargo build --release -p velox-core`).
   - Nhúng `chromium-patches/velox/` vào `//velox` trong `chromium/src/BUILD.gn` và gọi C-ABI `velox_core_ffi.h` trực tiếp từ `NetworkDelegate` / `OmniboxClassifier` của Chromium C++ (`0` IPC serialize overhead).

## Lệnh build thư viện tĩnh Rust cho Chromium C++
```bash
cargo build --release -p velox-core
# Sinh ra: target/release/libvelox_core.a (macOS arm64 / x86_64 / Linux / Windows .lib)
```
