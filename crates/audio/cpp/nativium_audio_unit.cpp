#include <jsi/jsi.h>
#ifdef __ANDROID__
#include <jni.h>
#endif

#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

#include "nativium_audio_abi.h"
#include "nativium_units.hpp"

namespace {

namespace jsi = facebook::jsi;

using Body = std::function<jsi::Value(jsi::Runtime &rt, const jsi::Value *args, size_t count)>;

struct Poster {
  nativium::UnitPost post = nullptr;
  void *context = nullptr;
};

std::mutex postersLock;
std::map<void *, Poster> posters;

Poster posterOf(jsi::Runtime &rt) {
  std::lock_guard<std::mutex> lock(postersLock);
  auto found = posters.find(&rt);
  return found == posters.end() ? Poster{} : found->second;
}

struct Listener {
  jsi::Function callback;
  Poster poster;
};

struct Pending {
  Listener *listener;
  uint32_t target;
  uint32_t kind;
  double a;
  double b;
};

void deliver(void *runtime, void *data) {
  auto *pending = static_cast<Pending *>(data);
  if (runtime != nullptr) {
    auto &rt = *static_cast<jsi::Runtime *>(runtime);
    pending->listener->callback.call(rt, static_cast<double>(pending->target), static_cast<double>(pending->kind),
                                     pending->a, pending->b);
  }
  delete pending;
}

void forget(void *runtime, void *data) {
  if (runtime != nullptr) delete static_cast<Listener *>(data);
}

void onEvent(void *context, uint32_t target, uint32_t kind, double a, double b) {
  auto *listener = static_cast<Listener *>(context);
  if (listener->poster.post == nullptr) return;
  listener->poster.post(listener->poster.context, &deliver, new Pending{listener, target, kind, a, b});
}

void onRelease(void *context) {
  auto *listener = static_cast<Listener *>(context);
  if (listener->poster.post != nullptr) listener->poster.post(listener->poster.context, &forget, context);
}

SnAudioSink sink(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isObject() || !args[index].getObject(rt).isFunction(rt))
    throw jsi::JSError(rt, "expected an audio event callback");
  auto *listener = new Listener{args[index].getObject(rt).getFunction(rt), posterOf(rt)};
  return SnAudioSink{listener, &onEvent, &onRelease};
}

void define(jsi::Runtime &rt, jsi::Object &target, const char *name, unsigned int length, Body body) {
  target.setProperty(
      rt, name,
      jsi::Function::createFromHostFunction(
          rt, jsi::PropNameID::forAscii(rt, name), length,
          [body = std::move(body)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
            return body(rt, args, count);
          }));
}

double real(const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isNumber()) return 0;
  return args[index].getNumber();
}

uint32_t whole(const jsi::Value *args, size_t count, size_t index) { return static_cast<uint32_t>(real(args, count, index)); }

std::string utf8(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isString()) return {};
  return args[index].getString(rt).utf8(rt);
}

std::vector<double> numbers(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  std::vector<double> values;
  if (index >= count || !args[index].isObject()) return values;
  jsi::Array array = args[index].getObject(rt).getArray(rt);
  size_t length = array.size(rt);
  values.reserve(length);
  for (size_t item = 0; item < length; item++) {
    jsi::Value value = array.getValueAtIndex(rt, item);
    values.push_back(value.isNumber() ? value.getNumber() : 0);
  }
  return values;
}

std::pair<uint8_t *, size_t> view(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isObject()) return {nullptr, 0};
  jsi::Object object = args[index].getObject(rt);
  jsi::Value buffer = object.getProperty(rt, "buffer");
  if (!buffer.isObject() || !buffer.getObject(rt).isArrayBuffer(rt)) return {nullptr, 0};
  jsi::ArrayBuffer bytes = buffer.getObject(rt).getArrayBuffer(rt);
  auto offset = static_cast<size_t>(object.getProperty(rt, "byteOffset").getNumber());
  auto length = static_cast<size_t>(object.getProperty(rt, "byteLength").getNumber());
  return {bytes.data(rt) + offset, length};
}

void check(jsi::Runtime &rt, char *error) {
  if (error == nullptr) return;
  std::string message(error);
  sn_audio_free_error(error);
  throw jsi::JSError(rt, message);
}

}

#ifdef __ANDROID__
extern "C" void sn_audio_set_android_context(void *vm, void *context);

extern "C" __attribute__((visibility("default"))) void sn_unit_set_java_vm(void *pointer) {
  static bool isSet = false;
  if (isSet) return;
  auto *vm = static_cast<JavaVM *>(pointer);
  JNIEnv *env = nullptr;
  if (vm->GetEnv(reinterpret_cast<void **>(&env), JNI_VERSION_1_6) != JNI_OK) return;
  jclass thread = env->FindClass("android/app/ActivityThread");
  if (thread == nullptr) {
    env->ExceptionClear();
    return;
  }
  jmethodID current = env->GetStaticMethodID(thread, "currentApplication", "()Landroid/app/Application;");
  jobject application = current == nullptr ? nullptr : env->CallStaticObjectMethod(thread, current);
  if (env->ExceptionCheck()) env->ExceptionClear();
  env->DeleteLocalRef(thread);
  if (application == nullptr) return;
  sn_audio_set_android_context(vm, env->NewGlobalRef(application));
  env->DeleteLocalRef(application);
  isSet = true;
}
#endif

extern "C" __attribute__((visibility("default"))) void sn_unit_set_tracks(const void *tracks) {
  sn_audio_set_tracks(tracks);
}

extern "C" __attribute__((visibility("default"))) void sn_unit_set_post(void *runtime, nativium::UnitPost hook, void *context) {
  std::lock_guard<std::mutex> lock(postersLock);
  posters[runtime] = Poster{hook, context};
}

extern "C" __attribute__((visibility("default"))) void sn_unit_install(void *runtime, void *result) {
  jsi::Runtime &rt = *static_cast<jsi::Runtime *>(runtime);
  jsi::Object host(rt);
  auto owner = std::make_shared<nativium::RuntimeOwner>(&sn_audio_release_owner);
  define(rt, host, "context", 2, [owner](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    std::string options = utf8(rt, args, count, 0);
    char *error = nullptr;
    uint32_t id = sn_audio_context(options.c_str(), sink(rt, args, count, 1), &error);
    check(rt, error);
    sn_audio_adopt(id, owner->id);
    return static_cast<double>(id);
  });
  define(rt, host, "offline", 4, [owner](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    char *error = nullptr;
    uint32_t id = sn_audio_offline(whole(args, count, 0), whole(args, count, 1),
                                   static_cast<float>(real(args, count, 2)), sink(rt, args, count, 3), &error);
    check(rt, error);
    sn_audio_adopt(id, owner->id);
    return static_cast<double>(id);
  });
  define(rt, host, "create", 3, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    std::string kind = utf8(rt, args, count, 1);
    std::string options = utf8(rt, args, count, 2);
    char *error = nullptr;
    uint32_t id = sn_audio_create(whole(args, count, 0), kind.c_str(), options.c_str(), &error);
    check(rt, error);
    return static_cast<double>(id);
  });
  define(rt, host, "call", 3, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    std::string method = utf8(rt, args, count, 1);
    std::vector<double> values = numbers(rt, args, count, 2);
    char *error = nullptr;
    double value = sn_audio_call(whole(args, count, 0), method.c_str(), values.data(), values.size(), &error);
    check(rt, error);
    return value;
  });
  define(rt, host, "write", 4, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    std::string method = utf8(rt, args, count, 1);
    std::vector<double> values = numbers(rt, args, count, 2);
    auto [data, length] = view(rt, args, count, 3);
    char *error = nullptr;
    sn_audio_write(whole(args, count, 0), method.c_str(), values.data(), values.size(),
                   reinterpret_cast<const float *>(data), length / sizeof(float), &error);
    check(rt, error);
    return jsi::Value::undefined();
  });
  define(rt, host, "readFloats", 4, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    std::string method = utf8(rt, args, count, 1);
    std::vector<double> values = numbers(rt, args, count, 2);
    auto [data, length] = view(rt, args, count, 3);
    char *error = nullptr;
    sn_audio_read_floats(whole(args, count, 0), method.c_str(), values.data(), values.size(),
                         reinterpret_cast<float *>(data), length / sizeof(float), &error);
    check(rt, error);
    return jsi::Value::undefined();
  });
  define(rt, host, "readBytes", 3, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    std::string method = utf8(rt, args, count, 1);
    auto [data, length] = view(rt, args, count, 2);
    char *error = nullptr;
    sn_audio_read_bytes(whole(args, count, 0), method.c_str(), data, length, &error);
    check(rt, error);
    return jsi::Value::undefined();
  });
  define(rt, host, "decode", 3, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    auto [data, length] = view(rt, args, count, 2);
    char *error = nullptr;
    sn_audio_decode(whole(args, count, 0), whole(args, count, 1), data, length, &error);
    check(rt, error);
    return jsi::Value::undefined();
  });
  define(rt, host, "attach", 2, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    char *error = nullptr;
    SnAudioSink none{nullptr, nullptr, nullptr};
    sn_audio_attach(whole(args, count, 0), count > 1 && args[1].isObject() ? sink(rt, args, count, 1) : none, &error);
    check(rt, error);
    return jsi::Value::undefined();
  });
  define(rt, host, "release", 1, [](jsi::Runtime &, const jsi::Value *args, size_t count) -> jsi::Value {
    sn_audio_release(whole(args, count, 0));
    return jsi::Value::undefined();
  });
  define(rt, host, "live", 0, [](jsi::Runtime &, const jsi::Value *, size_t) -> jsi::Value {
    return static_cast<double>(sn_audio_live());
  });
  *static_cast<jsi::Value *>(result) = std::move(host);
}
