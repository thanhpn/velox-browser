#!/usr/bin/env bash
set -euo pipefail

# Installs official Prebuilt CEF binary distribution (~250 MB) for macOS Apple Silicon
# and builds velox-desktop with Chromium Embedded Framework Chrome-Style Runtime.
CEF_DIR="${HOME}/.local/share/cef"
if [ ! -d "${CEF_DIR}" ]; then
  cargo install export-cef-dir
  export-cef-dir --force "${CEF_DIR}"
fi

export CEF_PATH="${CEF_DIR}"
export DYLD_FALLBACK_LIBRARY_PATH="${DYLD_FALLBACK_LIBRARY_PATH:-}:${CEF_PATH}:${CEF_PATH}/Chromium Embedded Framework.framework/Libraries"
cargo build --release -p velox-desktop --features cef-runtime
echo "Built Velox Desktop with Prebuilt Chromium CEF at target/release/velox-desktop"
