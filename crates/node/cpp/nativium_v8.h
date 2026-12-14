#pragma once

#include <js_native_api_types.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef void (*NativiumRelease)(void *context);

napi_value nativium_v8_external_shared_array_buffer(uint8_t *data, size_t length, NativiumRelease release,
                                                    void *context);

bool nativium_v8_set_detachable(napi_value buffer, bool detachable);
bool nativium_v8_is_detachable(napi_value buffer);
bool nativium_v8_detach(napi_value buffer);

napi_value nativium_v8_borrowed_array_buffer(uint8_t *data, size_t length);

typedef struct NativiumResizableBuffer NativiumResizableBuffer;

NativiumResizableBuffer *nativium_v8_resizable_buffer_new(size_t length, size_t max_length);
void nativium_v8_capture_resize(void);
napi_value nativium_v8_resizable_buffer_value(NativiumResizableBuffer *buffer);
uint8_t *nativium_v8_resizable_buffer_data(const NativiumResizableBuffer *buffer);
size_t nativium_v8_resizable_buffer_length(const NativiumResizableBuffer *buffer);
bool nativium_v8_resizable_buffer_resize(NativiumResizableBuffer *buffer, size_t length);
void nativium_v8_resizable_buffer_free(NativiumResizableBuffer *buffer);

typedef struct NativiumGrowableShared NativiumGrowableShared;

NativiumGrowableShared *nativium_v8_growable_shared_new(size_t length, size_t max_length);
napi_value nativium_v8_growable_shared_value(const NativiumGrowableShared *buffer);
uint8_t *nativium_v8_growable_shared_data(const NativiumGrowableShared *buffer);
bool nativium_v8_growable_shared_grow(const NativiumGrowableShared *buffer, size_t length);
void nativium_v8_growable_shared_free(NativiumGrowableShared *buffer);

int32_t nativium_v8_wait(uint8_t *address, uint64_t expected, bool is64, double timeout);
int64_t nativium_v8_notify(uint8_t *address, uint32_t count);

#ifdef __cplusplus
}
#endif
