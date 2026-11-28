#ifndef VELOX_BROWSER_CORE_FFI_H_
#define VELOX_BROWSER_CORE_FFI_H_

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct VeloxCoreHandle VeloxCoreHandle;

VeloxCoreHandle* velox_core_new(void);
void velox_core_free(VeloxCoreHandle* handle);
void velox_string_free(char* s);

// Returns 1 if blocked by L2-Cache Bloom Adblock (<= 40us), 0 otherwise.
int32_t velox_shield_match_url(const VeloxCoreHandle* handle, const char* url);

// Caller must free returned JSON string with velox_string_free().
char* velox_omnibox_classify_json(const char* input);
char* velox_redact_text_json(const char* input, int32_t redact_contact_pii);

#ifdef __cplusplus
}
#endif

#endif  // VELOX_BROWSER_CORE_FFI_H_
