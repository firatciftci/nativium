#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#ifdef SN_HAS_VPX
#include <vpx/vp8cx.h>
#include <vpx/vpx_encoder.h>

typedef struct {
  vpx_codec_ctx_t codec;
  vpx_image_t image;
  int64_t frame;
} SnVpx;

typedef void (*SnVpxPacket)(void *context, const uint8_t *data, size_t length, int64_t pts, int key);

void *sn_vpx_create(int vp9, uint32_t width, uint32_t height, uint32_t bitrate, uint32_t threads) {
  vpx_codec_iface_t *iface = NULL;
#ifndef __ANDROID__
  if (!vp9) iface = vpx_codec_vp8_cx();
#endif
  if (vp9) iface = vpx_codec_vp9_cx();
  if (iface == NULL) return NULL;
  vpx_codec_enc_cfg_t config;
  if (vpx_codec_enc_config_default(iface, &config, 0) != VPX_CODEC_OK) return NULL;
  config.g_w = width;
  config.g_h = height;
  config.g_timebase.num = 1;
  config.g_timebase.den = 1000000;
  config.rc_target_bitrate = bitrate / 1000 > 0 ? bitrate / 1000 : 1;
  config.rc_end_usage = VPX_VBR;
  config.g_lag_in_frames = 0;
  config.g_error_resilient = 0;
  config.g_threads = threads;
  config.kf_mode = VPX_KF_DISABLED;
  config.rc_min_quantizer = vp9 ? 2 : 2;
  config.rc_max_quantizer = vp9 ? 52 : 58;
  config.rc_undershoot_pct = 100;
  config.rc_overshoot_pct = 15;
  config.rc_buf_initial_sz = 500;
  config.rc_buf_optimal_sz = 600;
  config.rc_buf_sz = 1000;
  config.rc_dropframe_thresh = 0;
  SnVpx *encoder = calloc(1, sizeof(SnVpx));
  if (encoder == NULL) return NULL;
  if (vpx_codec_enc_init(&encoder->codec, iface, &config, 0) != VPX_CODEC_OK) {
    free(encoder);
    return NULL;
  }
  vpx_codec_control(&encoder->codec, VP8E_SET_CPUUSED, vp9 ? 8 : -6);
  if (vp9) {
    vpx_codec_control(&encoder->codec, VP9E_SET_TILE_COLUMNS, 2);
    vpx_codec_control(&encoder->codec, VP9E_SET_ROW_MT, 1);
    vpx_codec_control(&encoder->codec, VP9E_SET_AQ_MODE, 3);
  }
  return encoder;
}

static int drain(SnVpx *encoder, SnVpxPacket packet, void *context) {
  vpx_codec_iter_t iter = NULL;
  const vpx_codec_cx_pkt_t *found;
  while ((found = vpx_codec_get_cx_data(&encoder->codec, &iter)) != NULL) {
    if (found->kind != VPX_CODEC_CX_FRAME_PKT) continue;
    packet(context, found->data.frame.buf, found->data.frame.sz, found->data.frame.pts,
           (found->data.frame.flags & VPX_FRAME_IS_KEY) != 0);
  }
  return 0;
}

int sn_vpx_encode(void *handle, const uint8_t *y, const uint8_t *u, const uint8_t *v, uint32_t width, uint32_t height,
                  int64_t pts, int64_t duration, int key, SnVpxPacket packet, void *context) {
  SnVpx *encoder = handle;
  vpx_image_t image;
  vpx_img_wrap(&image, VPX_IMG_FMT_I420, width, height, 1, (unsigned char *)y);
  image.planes[VPX_PLANE_Y] = (unsigned char *)y;
  image.planes[VPX_PLANE_U] = (unsigned char *)u;
  image.planes[VPX_PLANE_V] = (unsigned char *)v;
  image.stride[VPX_PLANE_Y] = (int)width;
  image.stride[VPX_PLANE_U] = (int)((width + 1) / 2);
  image.stride[VPX_PLANE_V] = (int)((width + 1) / 2);
  vpx_codec_err_t result = vpx_codec_encode(&encoder->codec, &image, pts, (unsigned long)(duration > 0 ? duration : 1),
                                            key ? VPX_EFLAG_FORCE_KF : 0, VPX_DL_REALTIME);
  if (result != VPX_CODEC_OK) return (int)result;
  return drain(encoder, packet, context);
}

int sn_vpx_flush(void *handle, SnVpxPacket packet, void *context) {
  SnVpx *encoder = handle;
  if (vpx_codec_encode(&encoder->codec, NULL, 0, 1, 0, VPX_DL_REALTIME) != VPX_CODEC_OK) return -1;
  return drain(encoder, packet, context);
}

void sn_vpx_destroy(void *handle) {
  SnVpx *encoder = handle;
  vpx_codec_destroy(&encoder->codec);
  free(encoder);
}
#endif

#ifdef SN_HAS_OPUS
#include <opus.h>

void *sn_opus_create(int32_t rate, int channels, int32_t bitrate, int constant) {
  int error = 0;
  OpusEncoder *encoder = opus_encoder_create(rate, channels, OPUS_APPLICATION_AUDIO, &error);
  if (error != OPUS_OK) return NULL;
  opus_encoder_ctl(encoder, OPUS_SET_BITRATE(bitrate));
  opus_encoder_ctl(encoder, OPUS_SET_VBR(constant ? 0 : 1));
  return encoder;
}

int32_t sn_opus_encode(void *handle, const float *samples, int frames, uint8_t *out, int32_t capacity) {
  return opus_encode_float(handle, samples, frames, out, capacity);
}

int32_t sn_opus_lookahead(void *handle) {
  opus_int32 lookahead = 0;
  opus_encoder_ctl((OpusEncoder *)handle, OPUS_GET_LOOKAHEAD(&lookahead));
  return lookahead;
}

void sn_opus_destroy(void *handle) { opus_encoder_destroy(handle); }
#endif

#ifdef SN_HAS_AOM
#include <aom/aom_encoder.h>
#include <aom/aomcx.h>

typedef void (*SnAomPacket)(void *context, const uint8_t *data, size_t length, int64_t pts, int key);

void *sn_aom_create(uint32_t width, uint32_t height, uint32_t bitrate, uint32_t threads) {
  aom_codec_iface_t *iface = aom_codec_av1_cx();
  aom_codec_enc_cfg_t config;
  if (aom_codec_enc_config_default(iface, &config, AOM_USAGE_REALTIME) != AOM_CODEC_OK) return NULL;
  config.g_w = width;
  config.g_h = height;
  config.g_timebase.num = 1;
  config.g_timebase.den = 1000000;
  config.rc_target_bitrate = bitrate / 1000 > 0 ? bitrate / 1000 : 1;
  config.rc_end_usage = AOM_VBR;
  config.g_lag_in_frames = 0;
  config.g_threads = threads;
  config.g_profile = 0;
  config.kf_mode = AOM_KF_DISABLED;
  config.rc_dropframe_thresh = 0;
  aom_codec_ctx_t *codec = calloc(1, sizeof(aom_codec_ctx_t));
  if (codec == NULL) return NULL;
  if (aom_codec_enc_init(codec, iface, &config, 0) != AOM_CODEC_OK) {
    free(codec);
    return NULL;
  }
  aom_codec_control(codec, AOME_SET_CPUUSED, 9);
  aom_codec_control(codec, AV1E_SET_ROW_MT, 1);
  aom_codec_control(codec, AV1E_SET_TILE_COLUMNS, threads > 1 ? 1 : 0);
  aom_codec_control(codec, AV1E_SET_AQ_MODE, 3);
  aom_codec_control(codec, AV1E_SET_COEFF_COST_UPD_FREQ, 3);
  aom_codec_control(codec, AV1E_SET_MODE_COST_UPD_FREQ, 3);
  aom_codec_control(codec, AV1E_SET_MV_COST_UPD_FREQ, 3);
  return codec;
}

static int aom_drain(aom_codec_ctx_t *codec, SnAomPacket packet, void *context) {
  aom_codec_iter_t iter = NULL;
  const aom_codec_cx_pkt_t *found;
  while ((found = aom_codec_get_cx_data(codec, &iter)) != NULL) {
    if (found->kind != AOM_CODEC_CX_FRAME_PKT) continue;
    packet(context, found->data.frame.buf, found->data.frame.sz, found->data.frame.pts,
           (found->data.frame.flags & AOM_FRAME_IS_KEY) != 0);
  }
  return 0;
}

int sn_aom_encode(void *handle, const uint8_t *y, const uint8_t *u, const uint8_t *v, uint32_t width, uint32_t height,
                  int64_t pts, int64_t duration, int key, SnAomPacket packet, void *context) {
  aom_codec_ctx_t *codec = handle;
  aom_image_t image;
  aom_img_wrap(&image, AOM_IMG_FMT_I420, width, height, 1, (unsigned char *)y);
  image.planes[AOM_PLANE_Y] = (unsigned char *)y;
  image.planes[AOM_PLANE_U] = (unsigned char *)u;
  image.planes[AOM_PLANE_V] = (unsigned char *)v;
  image.stride[AOM_PLANE_Y] = (int)width;
  image.stride[AOM_PLANE_U] = (int)((width + 1) / 2);
  image.stride[AOM_PLANE_V] = (int)((width + 1) / 2);
  aom_codec_err_t result =
      aom_codec_encode(codec, &image, pts, (unsigned long)(duration > 0 ? duration : 1), key ? AOM_EFLAG_FORCE_KF : 0);
  if (result != AOM_CODEC_OK) return (int)result;
  return aom_drain(codec, packet, context);
}

int sn_aom_flush(void *handle, SnAomPacket packet, void *context) {
  aom_codec_ctx_t *codec = handle;
  if (aom_codec_encode(codec, NULL, 0, 1, 0) != AOM_CODEC_OK) return -1;
  return aom_drain(codec, packet, context);
}

size_t sn_aom_header(void *handle, uint8_t *out, size_t capacity) {
  aom_fixed_buf_t *header = aom_codec_get_global_headers(handle);
  if (header == NULL) return 0;
  size_t length = header->sz;
  if (length <= capacity) memcpy(out, header->buf, length);
  free(header->buf);
  free(header);
  return length;
}

void sn_aom_destroy(void *handle) {
  aom_codec_destroy(handle);
  free(handle);
}
#endif
