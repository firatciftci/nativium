#pragma once
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

uint8_t sn_gpu_init(void);
double sn_gpu_call(uint32_t op, void *args, size_t args_len, void *out, size_t out_len, void *data, size_t data_len);
size_t sn_gpu_poll(void *out, size_t out_len);
void sn_gpu_release(uint32_t id);
void sn_gpu_set_window(uint32_t canvas, void *window);

#ifdef __cplusplus
}
#endif
