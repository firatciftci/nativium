#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct SnWasmContext SnWasmContext;
typedef uint32_t (*SnWasmImport)(void *user, uint32_t import, uint32_t base);

typedef int32_t (*SnWasmWait)(uint8_t *address, uint64_t expected, bool is64, double timeout);
typedef int64_t (*SnWasmNotify)(uint8_t *address, uint32_t count);

SnWasmContext *sn_wasm_new(SnWasmImport callback, void *user, bool can_block);
void sn_wasm_set_waiters(SnWasmWait wait, SnWasmNotify notify);
void sn_wasm_set_cache_directory(const char *directory);
void sn_wasm_free(SnWasmContext *context);
uint64_t *sn_wasm_scratch(SnWasmContext *context, size_t *length);
const uint8_t *sn_wasm_text(SnWasmContext *context, size_t *length);
bool sn_wasm_validate(SnWasmContext *context, const uint8_t *data, size_t len);
uint32_t sn_wasm_compile(SnWasmContext *context, const uint8_t *data, size_t len);
double sn_wasm_compile_start(SnWasmContext *context, const uint8_t *data, size_t len);
double sn_wasm_compile_poll(SnWasmContext *context, double job);
double sn_wasm_array_length(SnWasmContext *context, uint32_t handle);
bool sn_wasm_array_copy(SnWasmContext *context, uint32_t handle, uint32_t start, uint32_t count, uint32_t base, bool is_write);
bool sn_wasm_describe(SnWasmContext *context, uint32_t module);
bool sn_wasm_instantiate(SnWasmContext *context, uint32_t module, uint32_t base);
bool sn_wasm_func_type(SnWasmContext *context, uint32_t func);
uint32_t sn_wasm_invoke(SnWasmContext *context, uint32_t func, uint32_t base);
uint32_t sn_wasm_invoke_suspendable(SnWasmContext *context, uint32_t func, uint32_t base);
uint32_t sn_wasm_resume(SnWasmContext *context, uint32_t call, uint32_t status, uint32_t base, uint32_t width);
void sn_wasm_release(SnWasmContext *context, uint32_t handle);
size_t sn_wasm_released(SnWasmContext *context, uint32_t *out, size_t capacity);
uint32_t sn_wasm_memory_new(SnWasmContext *context, double initial, double maximum, bool index64, bool shared);
uint8_t *sn_wasm_memory_data(SnWasmContext *context, uint32_t memory, size_t *length);
double sn_wasm_memory_grow(SnWasmContext *context, uint32_t memory, double delta);
bool sn_wasm_memory_type(SnWasmContext *context, uint32_t memory);
uint32_t sn_wasm_global_new(SnWasmContext *context, const uint8_t *ty, size_t ty_len, bool mutable_, uint32_t base);
bool sn_wasm_global_type(SnWasmContext *context, uint32_t global);
uint32_t sn_wasm_global_get(SnWasmContext *context, uint32_t global, uint32_t base);
uint32_t sn_wasm_global_set(SnWasmContext *context, uint32_t global, uint32_t base);
uint32_t sn_wasm_table_new(SnWasmContext *context, const uint8_t *element, size_t element_len, double initial,
                           double maximum, bool index64, uint32_t base);
bool sn_wasm_table_type(SnWasmContext *context, uint32_t table);
double sn_wasm_table_size(SnWasmContext *context, uint32_t table);
uint32_t sn_wasm_table_get(SnWasmContext *context, uint32_t table, double index, uint32_t base);
uint32_t sn_wasm_table_set(SnWasmContext *context, uint32_t table, double index, uint32_t base);
double sn_wasm_table_grow(SnWasmContext *context, uint32_t table, double delta, uint32_t base);

uint32_t sn_wasm_js_tag(SnWasmContext *context);
uint32_t sn_wasm_tag_new(SnWasmContext *context, const uint8_t *params, size_t params_len);
bool sn_wasm_tag_type(SnWasmContext *context, uint32_t tag);
uint32_t sn_wasm_exception_new(SnWasmContext *context, uint32_t tag, uint32_t base);
uint32_t sn_wasm_exception_tag(SnWasmContext *context, uint32_t exception);
uint32_t sn_wasm_exception_get(SnWasmContext *context, uint32_t exception, uint32_t index, uint32_t base);

typedef struct SnWasmRegion {
  uint8_t *data;
  size_t maximum;
  const uint32_t *length;
  const void *owner;
} SnWasmRegion;

bool sn_wasm_memory_region(SnWasmContext *context, uint32_t memory, SnWasmRegion *region);
void sn_wasm_region_free(const void *owner);
bool sn_wasm_memory_resize(SnWasmContext *context, uint32_t memory, double length);
void *sn_wasm_memory_owner(SnWasmContext *context, uint32_t memory);
void sn_wasm_owner_free(void *owner);
bool sn_wasm_shared_resize(const void *owner, double length);
double sn_wasm_share(SnWasmContext *context, uint32_t handle);
uint32_t sn_wasm_adopt(SnWasmContext *context, double token);
bool sn_wasm_custom_sections(SnWasmContext *context, uint32_t module, const uint8_t *name, size_t name_len);

#ifdef __cplusplus
}
#endif
