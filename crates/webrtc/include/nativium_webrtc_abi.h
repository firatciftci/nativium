#pragma once
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef void (*SnWebRTCWake)(void *context);

uint32_t sn_webrtc_init(SnWebRTCWake wake, void *context);
void sn_webrtc_detach(uint32_t channel);
double sn_webrtc_call(uint32_t op, const void *args, size_t args_len, void *out, size_t out_len, const void *data,
                      size_t data_len);
size_t sn_webrtc_poll(uint32_t channel, void *out, size_t out_len);
void sn_webrtc_release(uint32_t id);

#ifdef __cplusplus
}
#endif
