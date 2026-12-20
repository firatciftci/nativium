#pragma once
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct SnRecorderSink {
  void *context;
  void (*event)(void *context, uint32_t kind, double value);
  void (*release)(void *context);
} SnRecorderSink;

void sn_recorder_set_tracks(const void *table);
void sn_recorder_free_error(char *error);
uint32_t sn_recorder_create(const char *config, SnRecorderSink sink, char **error);
void sn_recorder_pause(uint32_t id);
void sn_recorder_resume(uint32_t id);
void sn_recorder_flush(uint32_t id);
void sn_recorder_stop(uint32_t id);
uint8_t *sn_recorder_take(uint32_t id, size_t *length);
void sn_recorder_free_bytes(uint8_t *bytes, size_t length);
uint32_t sn_recorder_level(uint32_t id);
char *sn_recorder_error(uint32_t id);
void sn_recorder_release(uint32_t id);
void sn_recorder_adopt(uint32_t id, uint32_t owner);
void sn_recorder_release_owner(uint32_t owner);
uint32_t sn_recorder_live(void);

char *sn_recorder_capabilities(void);
void sn_recorder_set_platform(const char *capabilities);

#ifdef __cplusplus
}
#endif
