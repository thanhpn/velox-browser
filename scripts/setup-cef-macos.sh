#!/usr/bin/env bash
# Dựng Velox.app (nhân Chromium qua CEF) trên macOS.
# Lần đầu tải CEF (~360 MB) về ~/.local/share/cef và cài 2 công cụ của cef-rs.
# Dùng: scripts/setup-cef-macos.sh [--run [tham số cho app, vd --url=https://...]]
set -euo pipefail

CEF_VERSION="158.0.0"   # phải khớp phiên bản crate `cef` trong crates/velox-app/Cargo.toml
export CEF_PATH="${CEF_PATH:-${HOME}/.local/share/cef}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

command -v cmake >/dev/null || { echo "Thiếu cmake: brew install cmake ninja" >&2; exit 1; }

if [ ! -d "${CEF_PATH}/Chromium Embedded Framework.framework" ]; then
  command -v export-cef-dir >/dev/null || cargo install export-cef-dir --version "^${CEF_VERSION}" --locked
  export-cef-dir --force "${CEF_PATH}"
fi
command -v bundle-cef-app >/dev/null || \
  cargo install cef --version "${CEF_VERSION}" --features build-util --bin bundle-cef-app --locked

cd "${ROOT}/crates/velox-app"
# Xoá bundle cũ: chép đè binary đã ký tại chỗ làm macOS giết tiến trình (SIGKILL) khi chạy.
rm -rf target/bundle
bundle-cef-app velox -o target/bundle -i com.velox.browser -d Velox -v 0.1.0
echo "Đã dựng: crates/velox-app/target/bundle/velox.app"

if [ "${1:-}" = "--run" ]; then
  shift
  exec ./target/bundle/velox.app/Contents/MacOS/velox "$@"
fi
