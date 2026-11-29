#!/usr/bin/env bash
# Cài công cụ cần để làm tiếp Velox trên một máy Mac mới (công cụ gắn với từng máy, không mang theo ổ được).
# Chạy lại nhiều lần không sao: thứ gì có rồi thì bỏ qua.
# Dùng: /Volumes/M4ProMax/velox/velox-browser/scripts/setup-new-mac.sh
set -euo pipefail

ok()   { printf '  ✓ %s\n' "$1"; }
need() { printf '  ✗ %s\n' "$1"; MISSING=1; }
MISSING=0

echo "== Xcode (bắt buộc, cài từ App Store; Brave cần macOS SDK ≥ 15.4)"
if SDK=$(xcrun --sdk macosx --show-sdk-version 2>/dev/null); then ok "macOS SDK $SDK"; else need "Chưa có Xcode đầy đủ: cài Xcode rồi chạy 'sudo xcode-select -s /Applications/Xcode.app'"; fi
# Từ Xcode 26, Metal Toolchain (ANGLE của Chromium cần để biên dịch shader) là thành phần tải riêng.
if xcodebuild -showComponent MetalToolchain 2>/dev/null | grep -q 'Status: installed'; then ok "Metal Toolchain"; else
  echo "  … tải Metal Toolchain (~700MB)"; xcodebuild -downloadComponent MetalToolchain && ok "Metal Toolchain" || need "Metal Toolchain: chạy 'xcodebuild -downloadComponent MetalToolchain'"
fi

echo "== Homebrew + cmake/ninja (cmake cho bản thử CEF)"
if command -v brew >/dev/null; then
  brew list cmake >/dev/null 2>&1 || brew install cmake
  brew list ninja >/dev/null 2>&1 || brew install ninja
  ok "cmake, ninja"
else
  need "Chưa có Homebrew: xem https://brew.sh"
fi

echo "== Rust (crates của Velox)"
if command -v cargo >/dev/null || [ -x "$HOME/.cargo/bin/cargo" ]; then ok "cargo"; else
  if command -v brew >/dev/null; then brew install rustup && rustup-init -y --no-modify-path && ok "rustup (thêm \$HOME/.cargo/bin vào PATH)"; else need "Rust"; fi
fi

echo "== Node 26 + pnpm qua nvm (chỉ cho build Brave; không đổi Node mặc định của máy)"
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "$NVM_DIR/nvm.sh"
  PREV_DEFAULT=$(nvm version default 2>/dev/null || true)
  nvm install 26 >/dev/null
  # Cài bản mới có thể kéo alias default (vd lts/*) sang 26 → trả về như cũ.
  if [ -n "$PREV_DEFAULT" ] && [ "$PREV_DEFAULT" != "N/A" ]; then nvm alias default "$PREV_DEFAULT" >/dev/null; fi
  nvm exec 26 npm install -g pnpm >/dev/null 2>&1
  ok "Node $(nvm version 26), pnpm $(nvm exec 26 pnpm --version 2>/dev/null | tail -1)"
else
  need "Chưa có nvm: xem https://github.com/nvm-sh/nvm#installing-and-updating"
fi

echo
if [ "$MISSING" = 0 ]; then echo "Đủ công cụ. Tiếp theo: xem /Volumes/M4ProMax/velox/START-HERE.md"; else echo "Còn thiếu mục đánh dấu ✗ ở trên."; exit 1; fi
