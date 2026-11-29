# Nạp môi trường build Brave cho shell hiện tại: Node 26 + pnpm, không đổi Node mặc định của máy.
# Dùng: source /Volumes/M4ProMax/velox/velox-browser/scripts/brave-env.sh
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
# shellcheck disable=SC1091
. "$NVM_DIR/nvm.sh"
nvm use 26 >/dev/null || { echo "Thiếu Node 26: chạy scripts/setup-new-mac.sh" >&2; return 1; }
VELOX_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/../.." && pwd)"
export VELOX_ROOT
export BRAVE_SRC="$VELOX_ROOT/brave-build.noindex/src/brave"
echo "Node $(node --version), pnpm $(pnpm --version) — brave-core: $BRAVE_SRC"
