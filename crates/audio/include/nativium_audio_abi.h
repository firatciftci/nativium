#pragma once
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct SnAudioSink {
  void *context;
  void (*event)(void *context, uint32_t target, uint32_t kind, double a, double b);
  void (*release)(void *context);
} SnAudioSink;

void sn_audio_free_error(char *error);
uint32_t sn_audio_context(const char *options, SnAudioSink sink, char **error);
uint32_t sn_audio_offline(uint32_t channels, uint32_t length, float sample_rate, SnAudioSink sink, char **error);
uint32_t sn_audio_create(uint32_t context, const char *kind, const char *options, char **error);
double sn_audio_call(uint32_t id, const char *method, const double *args, size_t count, char **error);
void sn_audio_write(uint32_t id, const char *method, const double *args, size_t count, const float *data, size_t length,
                    char **error);
void sn_audio_read_floats(uint32_t id, const char *method, const double *args, size_t count, float *out, size_t length,
                          char **error);
void sn_audio_read_bytes(uint32_t id, const char *method, uint8_t *out, size_t length, char **error);
void sn_audio_decode(uint32_t context, uint32_t request, const uint8_t *bytes, size_t length, char **error);
void sn_audio_set_tracks(const void *tracks);
void sn_audio_attach(uint32_t id, SnAudioSink sink, char **error);
void sn_audio_release(uint32_t id);
void sn_audio_adopt(uint32_t id, uint32_t owner);
void sn_audio_release_owner(uint32_t owner);
uint32_t sn_audio_live(void);

#ifdef __cplusplus
}
#endif
