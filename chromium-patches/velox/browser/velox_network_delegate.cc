#include "velox/browser/velox_core_ffi.h"

#include <string>

namespace velox {

class VeloxNetworkGate {
 public:
  VeloxNetworkGate() : handle_(velox_core_new()) {}
  ~VeloxNetworkGate() {
    if (handle_) {
      velox_core_free(handle_);
      handle_ = nullptr;
    }
  }

  VeloxNetworkGate(const VeloxNetworkGate&) = delete;
  VeloxNetworkGate& operator=(const VeloxNetworkGate&) = delete;

  // Invoked synchronously from Chromium NetworkService / URLLoaderThrottle::WillStartRequest
  bool ShouldBlockRequest(const std::string& url) const {
    if (!handle_) return false;
    return velox_shield_match_url(handle_, url.c_str()) == 1;
  }

 private:
  VeloxCoreHandle* handle_ = nullptr;
};

}  // namespace velox
