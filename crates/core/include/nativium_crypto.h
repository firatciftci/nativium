#ifndef NATIVIUM_CRYPTO_H
#define NATIVIUM_CRYPTO_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif // __cplusplus

uint64_t sn_crypto_key_new(const uint8_t *bytes, size_t length, bool extractable);

uint64_t sn_crypto_key_random(size_t length, bool extractable);

void sn_crypto_key_retain(uint64_t handle);

void sn_crypto_key_release(uint64_t handle);

bool sn_crypto_key_extractable(uint64_t handle);

size_t sn_crypto_key_read(uint64_t handle, uint8_t *out, size_t capacity);

void sn_crypto_set_seal_key(const uint8_t *key);

size_t sn_crypto_seal(uint64_t handle, uint8_t *out, size_t capacity);

uint64_t sn_crypto_unseal(const uint8_t *sealed, size_t length);

bool sn_ed25519_public(uint64_t handle, uint8_t *out);

bool sn_ed25519_sign(uint64_t handle, const uint8_t *message, size_t length, uint8_t *out);

bool sn_ed25519_verify(const uint8_t *public_,
                       const uint8_t *message,
                       size_t length,
                       const uint8_t *signature);

bool sn_x25519_public(uint64_t handle, uint8_t *out);

bool sn_x25519_derive(uint64_t handle, const uint8_t *peer, uint8_t *out);

size_t sn_aes_gcm(const uint8_t *key,
                  size_t key_length,
                  const uint8_t *iv,
                  size_t iv_length,
                  const uint8_t *aad,
                  size_t aad_length,
                  const uint8_t *data,
                  size_t data_length,
                  bool encrypt,
                  uint8_t *out,
                  size_t capacity);

#ifdef __cplusplus
}  // extern "C"
#endif  // __cplusplus

#endif  /* NATIVIUM_CRYPTO_H */
