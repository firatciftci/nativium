#include <jsi/jsi.h>
#ifdef __ANDROID__
#include <jni.h>
#endif

#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <string>
#include <utility>

#include "nativium_recorder_abi.h"
#include "nativium_units.hpp"

namespace {

namespace jsi = facebook::jsi;

using Body = std::function<jsi::Value(jsi::Runtime &rt, const jsi::Value *args, size_t count)>;

nativium::UnitPost post = nullptr;
void *postContext = nullptr;

struct Listener {
  jsi::Function callback;
};

struct Pending {
  Listener *listener;
  uint32_t kind;
  double value;
};

void deliver(void *runtime, void *data) {
  auto *pending = static_cast<Pending *>(data);
  if (runtime != nullptr) {
    auto &rt = *static_cast<jsi::Runtime *>(runtime);
    pending->listener->callback.call(rt, static_cast<double>(pending->kind), pending->value);
  }
  delete pending;
}

void forget(void *runtime, void *data) {
  if (runtime != nullptr) delete static_cast<Listener *>(data);
}

void onEvent(void *context, uint32_t kind, double value) {
  if (post == nullptr) return;
  post(postContext, &deliver, new Pending{static_cast<Listener *>(context), kind, value});
}

void onRelease(void *context) {
  if (post != nullptr) post(postContext, &forget, context);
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

uint32_t whole(const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isNumber()) return 0;
  return static_cast<uint32_t>(args[index].getNumber());
}

std::string utf8(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isString()) return {};
  return args[index].getString(rt).utf8(rt);
}

jsi::Value owned(jsi::Runtime &rt, char *text) {
  std::string copy(text == nullptr ? "" : text);
  sn_recorder_free_error(text);
  return jsi::String::createFromUtf8(rt, copy);
}

void unary(jsi::Runtime &rt, jsi::Object &host, const char *name, void (*call)(uint32_t)) {
  define(rt, host, name, 1, [call](jsi::Runtime &, const jsi::Value *args, size_t count) -> jsi::Value {
    call(whole(args, count, 0));
    return jsi::Value::undefined();
  });
}

#ifdef __ANDROID__
const int H264_PROFILES[][2] = {{1, 66}, {2, 77}, {4, 88}, {8, 100}};

std::string androidCapabilities(JNIEnv *env) {
  std::string profiles;
  bool hasH264 = false;
  bool hasAac = false;
  jclass listClass = env->FindClass("android/media/MediaCodecList");
  if (listClass == nullptr) {
    env->ExceptionClear();
    return {};
  }
  jmethodID make = env->GetMethodID(listClass, "<init>", "(I)V");
  jobject list = env->NewObject(listClass, make, 0);
  jmethodID infosMethod = env->GetMethodID(listClass, "getCodecInfos", "()[Landroid/media/MediaCodecInfo;");
  auto infos = static_cast<jobjectArray>(env->CallObjectMethod(list, infosMethod));
  jclass infoClass = env->FindClass("android/media/MediaCodecInfo");
  jmethodID isEncoder = env->GetMethodID(infoClass, "isEncoder", "()Z");
  jmethodID types = env->GetMethodID(infoClass, "getSupportedTypes", "()[Ljava/lang/String;");
  jmethodID capabilitiesFor = env->GetMethodID(infoClass, "getCapabilitiesForType",
                                               "(Ljava/lang/String;)Landroid/media/MediaCodecInfo$CodecCapabilities;");
  jclass capabilitiesClass = env->FindClass("android/media/MediaCodecInfo$CodecCapabilities");
  jfieldID levelsField =
      env->GetFieldID(capabilitiesClass, "profileLevels", "[Landroid/media/MediaCodecInfo$CodecProfileLevel;");
  jclass levelClass = env->FindClass("android/media/MediaCodecInfo$CodecProfileLevel");
  jfieldID profileField = env->GetFieldID(levelClass, "profile", "I");
  int seen = 0;
  jsize total = infos == nullptr ? 0 : env->GetArrayLength(infos);
  for (jsize index = 0; index < total; index++) {
    jobject info = env->GetObjectArrayElement(infos, index);
    if (env->CallBooleanMethod(info, isEncoder)) {
      auto names = static_cast<jobjectArray>(env->CallObjectMethod(info, types));
      jsize typeCount = env->GetArrayLength(names);
      for (jsize item = 0; item < typeCount; item++) {
        auto name = static_cast<jstring>(env->GetObjectArrayElement(names, item));
        const char *chars = env->GetStringUTFChars(name, nullptr);
        std::string type(chars);
        env->ReleaseStringUTFChars(name, chars);
        if (type == "audio/mp4a-latm") hasAac = true;
        if (type == "video/avc") {
          hasH264 = true;
          jobject capabilities = env->CallObjectMethod(info, capabilitiesFor, name);
          auto levels = static_cast<jobjectArray>(env->GetObjectField(capabilities, levelsField));
          jsize levelCount = levels == nullptr ? 0 : env->GetArrayLength(levels);
          for (jsize level = 0; level < levelCount; level++) {
            jobject entry = env->GetObjectArrayElement(levels, level);
            int profile = env->GetIntField(entry, profileField);
            for (int known = 0; known < 4; known++)
              if (profile == H264_PROFILES[known][0]) seen |= 1 << known;
            env->DeleteLocalRef(entry);
          }
          env->DeleteLocalRef(levels);
          env->DeleteLocalRef(capabilities);
        }
        env->DeleteLocalRef(name);
      }
      env->DeleteLocalRef(names);
    }
    env->DeleteLocalRef(info);
  }
  if (env->ExceptionCheck()) env->ExceptionClear();
  for (int known = 0; known < 4; known++) {
    if ((seen & (1 << known)) == 0) continue;
    if (!profiles.empty()) profiles += ",";
    profiles += std::to_string(H264_PROFILES[known][1]);
  }
  char *built = sn_recorder_capabilities();
  std::string base(built == nullptr ? "" : built);
  sn_recorder_free_error(built);
  return std::string("{\"h264\":[") + profiles + "],\"av1\":" + (base.find("\"av1\":true") != std::string::npos ? "true" : "false") +
         ",\"aac\":" + (hasAac ? "true" : "false") + ",\"accelerated\":[" + (hasH264 ? "\"h264\"" : "") + "]}";
}

extern "C" __attribute__((visibility("default"))) void sn_unit_set_java_vm(void *pointer) {
  static bool isSet = false;
  if (isSet) return;
  auto *vm = static_cast<JavaVM *>(pointer);
  JNIEnv *env = nullptr;
  if (vm->GetEnv(reinterpret_cast<void **>(&env), JNI_VERSION_1_6) != JNI_OK) return;
  env->PushLocalFrame(64);
  std::string capabilities = androidCapabilities(env);
  env->PopLocalFrame(nullptr);
  if (!capabilities.empty()) sn_recorder_set_platform(capabilities.c_str());
  isSet = true;
}
#endif

}

extern "C" __attribute__((visibility("default"))) void sn_unit_set_post(void *, nativium::UnitPost hook, void *context) {
  post = hook;
  postContext = context;
}

extern "C" __attribute__((visibility("default"))) void sn_unit_set_tracks(const void *tracks) {
  sn_recorder_set_tracks(tracks);
}

extern "C" __attribute__((visibility("default"))) void sn_unit_install(void *runtime, void *result) {
  jsi::Runtime &rt = *static_cast<jsi::Runtime *>(runtime);
  jsi::Object host(rt);
  auto owner = std::make_shared<nativium::RuntimeOwner>(&sn_recorder_release_owner);
  define(rt, host, "create", 2, [owner](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    std::string config = utf8(rt, args, count, 0);
    if (count < 2 || !args[1].isObject() || !args[1].getObject(rt).isFunction(rt))
      throw jsi::JSError(rt, "expected a recorder event callback");
    auto *listener = new Listener{args[1].getObject(rt).getFunction(rt)};
    char *error = nullptr;
    uint32_t id = sn_recorder_create(config.c_str(), SnRecorderSink{listener, &onEvent, &onRelease}, &error);
    if (error != nullptr) {
      std::string message(error);
      sn_recorder_free_error(error);
      throw jsi::JSError(rt, message);
    }
    sn_recorder_adopt(id, owner->id);
    return static_cast<double>(id);
  });
  unary(rt, host, "pause", &sn_recorder_pause);
  unary(rt, host, "resume", &sn_recorder_resume);
  unary(rt, host, "flush", &sn_recorder_flush);
  unary(rt, host, "stop", &sn_recorder_stop);
  unary(rt, host, "release", &sn_recorder_release);
  define(rt, host, "live", 0, [](jsi::Runtime &, const jsi::Value *, size_t) -> jsi::Value {
    return static_cast<double>(sn_recorder_live());
  });
  define(rt, host, "take", 1, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    size_t length = 0;
    uint8_t *bytes = sn_recorder_take(whole(args, count, 0), &length);
    jsi::Function make = rt.global().getPropertyAsFunction(rt, "Uint8Array");
    jsi::Object array = make.callAsConstructor(rt, static_cast<double>(length)).getObject(rt);
    if (length > 0) {
      jsi::ArrayBuffer buffer = array.getProperty(rt, "buffer").getObject(rt).getArrayBuffer(rt);
      std::memcpy(buffer.data(rt), bytes, length);
    }
    sn_recorder_free_bytes(bytes, length);
    return array;
  });
  define(rt, host, "level", 1, [](jsi::Runtime &, const jsi::Value *args, size_t count) -> jsi::Value {
    return static_cast<double>(sn_recorder_level(whole(args, count, 0)));
  });
  define(rt, host, "error", 1, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    return owned(rt, sn_recorder_error(whole(args, count, 0)));
  });
  define(rt, host, "capabilities", 0, [](jsi::Runtime &rt, const jsi::Value *, size_t) -> jsi::Value {
    return owned(rt, sn_recorder_capabilities());
  });
  *static_cast<jsi::Value *>(result) = std::move(host);
}
