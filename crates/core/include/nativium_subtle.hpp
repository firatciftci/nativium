#pragma once

#include <jsi/jsi.h>

#if __has_include(<NativiumCore/nativium_crypto.h>)
#include <NativiumCore/nativium_crypto.h>
#else
#include <nativium_crypto.h>
#endif

#include <dlfcn.h>

#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

namespace nativium {

struct SubtleReply {
  std::vector<std::vector<uint8_t>> results;
  std::string error;
};

using SubtlePlatform = std::function<SubtleReply(const std::string &op, const std::vector<std::vector<uint8_t>> &args)>;

namespace subtle {

namespace jsi = facebook::jsi;

struct Crypto {
  decltype(&sn_aes_gcm) aes_gcm;
  decltype(&sn_chacha20_poly1305) chacha20_poly1305;
  decltype(&sn_crypto_key_extractable) crypto_key_extractable;
  decltype(&sn_crypto_key_new) crypto_key_new;
  decltype(&sn_crypto_key_random) crypto_key_random;
  decltype(&sn_crypto_key_read) crypto_key_read;
  decltype(&sn_crypto_key_release) crypto_key_release;
  decltype(&sn_crypto_seal) crypto_seal;
  decltype(&sn_crypto_set_seal_key) crypto_set_seal_key;
  decltype(&sn_crypto_unseal) crypto_unseal;
  decltype(&sn_ed25519_public) ed25519_public;
  decltype(&sn_ed25519_sign) ed25519_sign;
  decltype(&sn_ed25519_verify) ed25519_verify;
  decltype(&sn_ml_dsa_public) ml_dsa_public;
  decltype(&sn_ml_dsa_sign) ml_dsa_sign;
  decltype(&sn_ml_dsa_verify) ml_dsa_verify;
  decltype(&sn_ml_kem_decapsulate) ml_kem_decapsulate;
  decltype(&sn_ml_kem_encapsulate) ml_kem_encapsulate;
  decltype(&sn_ml_kem_public) ml_kem_public;
  decltype(&sn_x25519_derive) x25519_derive;
  decltype(&sn_x25519_public) x25519_public;
};

inline const Crypto *loadCrypto() {
  static const Crypto *loaded = []() -> const Crypto * {
#ifdef __APPLE__
    void *unit = dlopen("@rpath/NativiumSubtle.framework/NativiumSubtle", RTLD_NOW | RTLD_LOCAL);
#else
    void *unit = dlopen("libnativium_subtle.so", RTLD_NOW | RTLD_LOCAL);
#endif
    if (unit == nullptr) return nullptr;
    static Crypto table;
    auto load = [unit](auto &slot, const char *name) {
      slot = reinterpret_cast<std::remove_reference_t<decltype(slot)>>(dlsym(unit, name));
      return slot != nullptr;
    };
    bool isComplete = load(table.aes_gcm, "sn_aes_gcm") &&
                      load(table.chacha20_poly1305, "sn_chacha20_poly1305") &&
                      load(table.crypto_key_extractable, "sn_crypto_key_extractable") &&
                      load(table.crypto_key_new, "sn_crypto_key_new") &&
                      load(table.crypto_key_random, "sn_crypto_key_random") &&
                      load(table.crypto_key_read, "sn_crypto_key_read") &&
                      load(table.crypto_key_release, "sn_crypto_key_release") &&
                      load(table.crypto_seal, "sn_crypto_seal") &&
                      load(table.crypto_set_seal_key, "sn_crypto_set_seal_key") &&
                      load(table.crypto_unseal, "sn_crypto_unseal") &&
                      load(table.ed25519_public, "sn_ed25519_public") &&
                      load(table.ed25519_sign, "sn_ed25519_sign") &&
                      load(table.ed25519_verify, "sn_ed25519_verify") &&
                      load(table.ml_dsa_public, "sn_ml_dsa_public") &&
                      load(table.ml_dsa_sign, "sn_ml_dsa_sign") &&
                      load(table.ml_dsa_verify, "sn_ml_dsa_verify") &&
                      load(table.ml_kem_decapsulate, "sn_ml_kem_decapsulate") &&
                      load(table.ml_kem_encapsulate, "sn_ml_kem_encapsulate") &&
                      load(table.ml_kem_public, "sn_ml_kem_public") &&
                      load(table.x25519_derive, "sn_x25519_derive") &&
                      load(table.x25519_public, "sn_x25519_public");
    return isComplete ? &table : nullptr;
  }();
  return loaded;
}

struct Failure {
  std::string error;
};

inline const Crypto &crypto() {
  const Crypto *loaded = loadCrypto();
  if (loaded == nullptr) throw Failure{"NotSupportedError:this build doesn't link web-crypto, because the build found no use of it; add \"web-crypto\" to capabilities.include in nativium()"};
  return *loaded;
}

class KeyHandle final : public jsi::HostObject {
 public:
  explicit KeyHandle(uint64_t id) : id(id) {}
  ~KeyHandle() override { loadCrypto()->crypto_key_release(id); }
  const uint64_t id;
};

inline void wipe(std::vector<uint8_t> &bytes) {
  volatile uint8_t *data = bytes.data();
  for (size_t i = 0; i < bytes.size(); i++) data[i] = 0;
}

struct Arguments {
  std::vector<std::vector<uint8_t>> bytes;
  std::vector<uint64_t> handles;
  ~Arguments() {
    for (auto &each : bytes) wipe(each);
  }
};

inline std::vector<uint8_t> keyBytes(uint64_t handle) {
  size_t length = crypto().crypto_key_read(handle, nullptr, 0);
  if (length == SIZE_MAX) throw Failure{"OperationError"};
  std::vector<uint8_t> bytes(length);
  crypto().crypto_key_read(handle, bytes.data(), bytes.size());
  return bytes;
}

inline Arguments read(jsi::Runtime &rt, const jsi::Value &list) {
  Arguments out;
  if (!list.isObject() || !list.getObject(rt).isArray(rt)) return out;
  jsi::Array array = list.getObject(rt).getArray(rt);
  size_t size = array.size(rt);
  for (size_t i = 0; i < size; i++) {
    jsi::Value value = array.getValueAtIndex(rt, i);
    uint64_t handle = 0;
    std::vector<uint8_t> bytes;
    if (value.isString()) {
      std::string text = value.getString(rt).utf8(rt);
      bytes.assign(text.begin(), text.end());
    } else if (value.isNumber()) {
      std::string text = std::to_string(static_cast<long long>(value.getNumber()));
      bytes.assign(text.begin(), text.end());
    } else if (value.isObject()) {
      jsi::Object object = value.getObject(rt);
      if (object.isHostObject<KeyHandle>(rt)) {
        handle = object.getHostObject<KeyHandle>(rt)->id;
        bytes = keyBytes(handle);
      } else if (object.isArrayBuffer(rt)) {
        jsi::ArrayBuffer buffer = object.getArrayBuffer(rt);
        bytes.assign(buffer.data(rt), buffer.data(rt) + buffer.size(rt));
      } else {
        throw Failure{"OperationError"};
      }
    }
    out.bytes.push_back(std::move(bytes));
    out.handles.push_back(handle);
  }
  return out;
}

inline const std::vector<uint8_t> &at(const Arguments &args, size_t index) {
  if (index >= args.bytes.size()) throw Failure{"OperationError"};
  return args.bytes[index];
}

inline uint64_t handleAt(const Arguments &args, size_t index) {
  if (index >= args.handles.size() || args.handles[index] == 0) throw Failure{"OperationError"};
  return args.handles[index];
}

inline long long numberAt(const Arguments &args, size_t index) {
  const std::vector<uint8_t> &bytes = at(args, index);
  return std::stoll(std::string(bytes.begin(), bytes.end()));
}

inline void seedSealKey(const SubtlePlatform &platform) {
  static std::once_flag once;
  std::call_once(once, [&platform] {
    SubtleReply reply = platform("seal-key", {});
    if (reply.error.empty() && reply.results.size() == 1 && reply.results[0].size() == 32)
      crypto().crypto_set_seal_key(reply.results[0].data());
    for (auto &each : reply.results) wipe(each);
  });
}

inline std::vector<uint8_t> fixed(const uint8_t *data, size_t length) { return {data, data + length}; }

inline std::vector<std::vector<uint8_t>> generic(const std::string &op, const Arguments &args, const SubtlePlatform &platform,
                                                 uint64_t &unsealed) {
  if (op == "import") {
    if (args.handles.empty() || args.handles[0] != 0) throw Failure{"OperationError"};
    return {at(args, 0)};
  }
  if (op == "export") {
    uint64_t handle = handleAt(args, 0);
    if (!crypto().crypto_key_extractable(handle)) throw Failure{"InvalidAccessError:key is not extractable"};
    return {at(args, 0)};
  }
  if (op == "random") {
    uint64_t handle = crypto().crypto_key_random(static_cast<size_t>(numberAt(args, 0)), false);
    if (handle == 0) throw Failure{"OperationError"};
    std::vector<uint8_t> bytes = keyBytes(handle);
    crypto().crypto_key_release(handle);
    return {std::move(bytes)};
  }
  if (op == "slice") {
    long long bits = numberAt(args, 1);
    std::vector<uint8_t> out = at(args, 0);
    size_t length = static_cast<size_t>((bits + 7) / 8);
    if (bits < 0 || length > out.size()) throw Failure{"OperationError"};
    out.resize(length);
    if (bits % 8 != 0) out.back() &= static_cast<uint8_t>(0xff << (8 - bits % 8));
    return {std::move(out)};
  }
  if (op == "seal") {
    seedSealKey(platform);
    uint64_t handle = handleAt(args, 0);
    size_t length = crypto().crypto_seal(handle, nullptr, 0);
    if (length == SIZE_MAX) throw Failure{"DataCloneError"};
    std::vector<uint8_t> sealed(length);
    crypto().crypto_seal(handle, sealed.data(), sealed.size());
    return {std::move(sealed)};
  }
  if (op == "unseal") {
    seedSealKey(platform);
    const std::vector<uint8_t> &sealed = at(args, 0);
    unsealed = crypto().crypto_unseal(sealed.data(), sealed.size());
    if (unsealed == 0) throw Failure{"DataError"};
    return {};
  }
  uint8_t out[64];
  if (op == "ed25519-public") {
    if (!crypto().ed25519_public(handleAt(args, 0), out)) throw Failure{"OperationError"};
    return {fixed(out, 32)};
  }
  if (op == "ed25519-sign") {
    const std::vector<uint8_t> &data = at(args, 1);
    if (!crypto().ed25519_sign(handleAt(args, 0), data.data(), data.size(), out)) throw Failure{"OperationError"};
    return {fixed(out, 64)};
  }
  if (op == "ed25519-verify") {
    const std::vector<uint8_t> &key = at(args, 0);
    const std::vector<uint8_t> &data = at(args, 1);
    const std::vector<uint8_t> &signature = at(args, 2);
    bool isValid = key.size() == 32 && signature.size() == 64 &&
                   crypto().ed25519_verify(key.data(), data.data(), data.size(), signature.data());
    return {{static_cast<uint8_t>(isValid ? 1 : 0)}};
  }
  if (op == "x25519-public") {
    if (!crypto().x25519_public(handleAt(args, 0), out)) throw Failure{"OperationError"};
    return {fixed(out, 32)};
  }
  if (op == "x25519-derive") {
    const std::vector<uint8_t> &peer = at(args, 1);
    if (peer.size() != 32 || !crypto().x25519_derive(handleAt(args, 0), peer.data(), out)) throw Failure{"OperationError"};
    std::vector<uint8_t> shared = fixed(out, 32);
    std::fill(out, out + 32, 0);
    return {std::move(shared)};
  }
  if (op == "ml-kem-public" || op == "ml-dsa-public") {
    std::vector<uint8_t> result(2592);
    uint32_t level = static_cast<uint32_t>(numberAt(args, 0));
    size_t length = op == "ml-kem-public" ? crypto().ml_kem_public(level, handleAt(args, 1), result.data(), result.size())
                                          : crypto().ml_dsa_public(level, handleAt(args, 1), result.data(), result.size());
    if (length == SIZE_MAX) throw Failure{"OperationError"};
    result.resize(length);
    return {std::move(result)};
  }
  if (op == "ml-kem-encapsulate") {
    const std::vector<uint8_t> &key = at(args, 1);
    std::vector<uint8_t> ciphertext(1568);
    std::vector<uint8_t> shared(32);
    size_t length = crypto().ml_kem_encapsulate(static_cast<uint32_t>(numberAt(args, 0)), key.data(), key.size(),
                                          ciphertext.data(), ciphertext.size(), shared.data());
    if (length == SIZE_MAX) throw Failure{"OperationError"};
    ciphertext.resize(length);
    return {std::move(ciphertext), std::move(shared)};
  }
  if (op == "ml-kem-decapsulate") {
    const std::vector<uint8_t> &ciphertext = at(args, 2);
    std::vector<uint8_t> shared(32);
    if (!crypto().ml_kem_decapsulate(static_cast<uint32_t>(numberAt(args, 0)), handleAt(args, 1), ciphertext.data(),
                               ciphertext.size(), shared.data()))
      throw Failure{"OperationError"};
    return {std::move(shared)};
  }
  if (op == "ml-dsa-sign") {
    const std::vector<uint8_t> &data = at(args, 2);
    const std::vector<uint8_t> &context = at(args, 3);
    std::vector<uint8_t> signature(4627);
    size_t length = crypto().ml_dsa_sign(static_cast<uint32_t>(numberAt(args, 0)), handleAt(args, 1), data.data(), data.size(),
                                   context.data(), context.size(), signature.data(), signature.size());
    if (length == SIZE_MAX) throw Failure{"OperationError"};
    signature.resize(length);
    return {std::move(signature)};
  }
  if (op == "ml-dsa-verify") {
    const std::vector<uint8_t> &key = at(args, 1);
    const std::vector<uint8_t> &data = at(args, 2);
    const std::vector<uint8_t> &context = at(args, 3);
    const std::vector<uint8_t> &signature = at(args, 4);
    bool isValid = crypto().ml_dsa_verify(static_cast<uint32_t>(numberAt(args, 0)), key.data(), key.size(), data.data(),
                                    data.size(), context.data(), context.size(), signature.data(), signature.size());
    return {{static_cast<uint8_t>(isValid ? 1 : 0)}};
  }
  if (op == "chacha20-poly1305-encrypt" || op == "chacha20-poly1305-decrypt") {
    bool encrypt = op == "chacha20-poly1305-encrypt";
    const std::vector<uint8_t> &key = at(args, 0);
    const std::vector<uint8_t> &iv = at(args, 1);
    const std::vector<uint8_t> &aad = at(args, 2);
    const std::vector<uint8_t> &data = at(args, 3);
    if (!encrypt && data.size() < 16) throw Failure{"OperationError"};
    std::vector<uint8_t> result(encrypt ? data.size() + 16 : data.size() - 16);
    if (crypto().chacha20_poly1305(key.data(), key.size(), iv.data(), iv.size(), aad.data(), aad.size(), data.data(),
                             data.size(), encrypt, result.data(), result.size()) == SIZE_MAX)
      throw Failure{"OperationError"};
    return {std::move(result)};
  }
  if ((op == "aes-gcm-encrypt" || op == "aes-gcm-decrypt") && at(args, 1).size() != 12) {
    bool encrypt = op == "aes-gcm-encrypt";
    const std::vector<uint8_t> &key = at(args, 0);
    const std::vector<uint8_t> &iv = at(args, 1);
    const std::vector<uint8_t> &aad = at(args, 2);
    const std::vector<uint8_t> &data = at(args, 3);
    if (!encrypt && data.size() < 16) throw Failure{"OperationError"};
    std::vector<uint8_t> result(encrypt ? data.size() + 16 : data.size() - 16);
    if (crypto().aes_gcm(key.data(), key.size(), iv.data(), iv.size(), aad.data(), aad.size(), data.data(), data.size(), encrypt,
                   result.data(), result.size()) == SIZE_MAX)
      throw Failure{"OperationError"};
    return {std::move(result)};
  }
  SubtleReply reply = platform(op, args.bytes);
  if (!reply.error.empty()) {
    for (auto &each : reply.results) wipe(each);
    throw Failure{reply.error};
  }
  return std::move(reply.results);
}

inline jsi::Value buffer(jsi::Runtime &rt, const std::vector<uint8_t> &bytes) {
  jsi::Object object = rt.global()
                           .getPropertyAsFunction(rt, "ArrayBuffer")
                           .callAsConstructor(rt, static_cast<double>(bytes.size()))
                           .asObject(rt);
  jsi::ArrayBuffer array = object.getArrayBuffer(rt);
  if (!bytes.empty()) std::copy(bytes.begin(), bytes.end(), array.data(rt));
  return jsi::Value(rt, array);
}

inline jsi::Value handle(jsi::Runtime &rt, uint64_t id) {
  return jsi::Object::createFromHostObject(rt, std::make_shared<KeyHandle>(id));
}

inline jsi::Value call(jsi::Runtime &rt, const SubtlePlatform &platform, const jsi::Value *args, size_t count) {
  std::string op = count >= 1 && args[0].isString() ? args[0].getString(rt).utf8(rt) : "";
  std::vector<int> outputs;
  if (count >= 3 && args[2].isObject() && args[2].getObject(rt).isArray(rt)) {
    jsi::Array list = args[2].getObject(rt).getArray(rt);
    for (size_t i = 0; i < list.size(rt); i++) {
      jsi::Value value = list.getValueAtIndex(rt, i);
      outputs.push_back(value.isNumber() ? static_cast<int>(value.getNumber()) : 0);
    }
  }
  std::vector<std::vector<uint8_t>> results;
  uint64_t unsealed = 0;
  try {
    jsi::Value none;
    Arguments parsed = read(rt, count >= 2 ? args[1] : none);
    results = generic(op, parsed, platform, unsealed);
  } catch (const Failure &failure) {
    throw jsi::JSError(rt, "SubtleError:" + failure.error);
  } catch (const std::exception &) {
    throw jsi::JSError(rt, "SubtleError:OperationError");
  }
  if (unsealed != 0) {
    jsi::Array out(rt, 1);
    out.setValueAtIndex(rt, 0, handle(rt, unsealed));
    return out;
  }
  jsi::Array out(rt, results.size());
  for (size_t i = 0; i < results.size(); i++) {
    int mode = i < outputs.size() ? outputs[i] : 0;
    if (mode == 0) {
      out.setValueAtIndex(rt, i, buffer(rt, results[i]));
    } else {
      out.setValueAtIndex(rt, i, handle(rt, crypto().crypto_key_new(results[i].data(), results[i].size(), mode == 2)));
    }
    wipe(results[i]);
  }
  return out;
}

}

inline void installSubtle(facebook::jsi::Runtime &rt, facebook::jsi::Object &host, SubtlePlatform platform) {
  namespace jsi = facebook::jsi;
  host.setProperty(rt, "subtle",
                   jsi::Function::createFromHostFunction(
                       rt, jsi::PropNameID::forAscii(rt, "subtle"), 3,
                       [platform = std::move(platform)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args,
                                                        size_t count) { return subtle::call(rt, platform, args, count); }));
}

}
