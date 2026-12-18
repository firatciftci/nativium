#include <android/native_window_jni.h>
#include <jni.h>
#include <nativium.h>

#include <nativium_units.hpp>
#include <unordered_map>
#include <vector>

jobject snHostOwner(void* context);

namespace {

JavaVM* vm = nullptr;
jclass bridge = nullptr;
jmethodID pathMethod = nullptr;
jmethodID decodeMethod = nullptr;
jmethodID encodeMethod = nullptr;

JNIEnv* currentEnv() {
  JNIEnv* env = nullptr;
  if (vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) == JNI_OK) return env;
  vm->AttachCurrentThread(&env, nullptr);
  return env;
}

jbyteArray bytes(JNIEnv* env, SnStr text) {
  jbyteArray array = env->NewByteArray(static_cast<jsize>(text.len));
  if (text.len > 0) env->SetByteArrayRegion(array, 0, static_cast<jsize>(text.len), reinterpret_cast<const jbyte*>(text.ptr));
  return array;
}

SnMeasured textPath(void* context, SnStr text, const SnFont* font, bool, SnPathSink* sink) {
  JNIEnv* env = currentEnv();
  if (env == nullptr || font == nullptr) return {};
  jbyteArray content = bytes(env, text);
  jbyteArray family = bytes(env, font->family);
  jbyteArray features = bytes(env, font->features);
  jfloatArray metrics = env->NewFloatArray(5);
  auto commands = static_cast<jfloatArray>(env->CallStaticObjectMethod(
      bridge, pathMethod, snHostOwner(context), content, family, font->size, static_cast<jint>(font->weight),
      static_cast<jboolean>(font->italic), font->letter_spacing, features, metrics));
  float out[5] = {0, 0, 0, 0, 0};
  if (env->ExceptionCheck()) {
    env->ExceptionClear();
  } else {
    env->GetFloatArrayRegion(metrics, 0, 5, out);
  }
  if (commands != nullptr && sink != nullptr) {
    jsize length = env->GetArrayLength(commands);
    std::vector<float> values(static_cast<size_t>(length));
    env->GetFloatArrayRegion(commands, 0, length, values.data());
    size_t index = 0;
    while (index < values.size()) {
      int verb = static_cast<int>(values[index++]);
      const float* p = values.data() + index;
      size_t remaining = values.size() - index;
      if (verb == 0 && remaining >= 2) {
        sn_path_move(sink, p[0], p[1]);
        index += 2;
      } else if (verb == 1 && remaining >= 2) {
        sn_path_line(sink, p[0], p[1]);
        index += 2;
      } else if (verb == 2 && remaining >= 4) {
        sn_path_quad(sink, p[0], p[1], p[2], p[3]);
        index += 4;
      } else if (verb == 3 && remaining >= 6) {
        sn_path_cubic(sink, p[0], p[1], p[2], p[3], p[4], p[5]);
        index += 6;
      } else if (verb == 4) {
        sn_path_close(sink);
      } else {
        break;
      }
    }
  }
  env->DeleteLocalRef(content);
  env->DeleteLocalRef(family);
  env->DeleteLocalRef(features);
  env->DeleteLocalRef(metrics);
  if (commands != nullptr) env->DeleteLocalRef(commands);
  return {out[0], out[1], out[2], out[3], out[4], 0, 0, 0, 0, 0, 0};
}

bool decodeImage(void*, const uint8_t* data, size_t length, SnImageSink* sink) {
  JNIEnv* env = currentEnv();
  if (env == nullptr) return false;
  jbyteArray input = env->NewByteArray(static_cast<jsize>(length));
  env->SetByteArrayRegion(input, 0, static_cast<jsize>(length), reinterpret_cast<const jbyte*>(data));
  jintArray size = env->NewIntArray(2);
  jobject pixels = env->CallStaticObjectMethod(bridge, decodeMethod, input, size);
  bool isDecoded = false;
  if (env->ExceptionCheck()) {
    env->ExceptionClear();
  } else if (pixels != nullptr) {
    jint dimensions[2] = {0, 0};
    env->GetIntArrayRegion(size, 0, 2, dimensions);
    auto* address = static_cast<const uint8_t*>(env->GetDirectBufferAddress(pixels));
    jlong capacity = env->GetDirectBufferCapacity(pixels);
    if (address != nullptr && capacity > 0) {
      sn_image_sink_fill(sink, static_cast<uint32_t>(dimensions[0]), static_cast<uint32_t>(dimensions[1]), address,
                         static_cast<size_t>(capacity));
      isDecoded = true;
    }
  }
  env->DeleteLocalRef(input);
  env->DeleteLocalRef(size);
  if (pixels != nullptr) env->DeleteLocalRef(pixels);
  return isDecoded;
}

bool encodeImage(void*, const uint8_t* rgba, uint32_t width, uint32_t height, uint8_t kind, float quality,
                 SnImageSink* sink) {
  JNIEnv* env = currentEnv();
  if (env == nullptr) return false;
  auto length = static_cast<jsize>(static_cast<size_t>(width) * height * 4);
  jbyteArray input = env->NewByteArray(length);
  if (input == nullptr) {
    env->ExceptionClear();
    return false;
  }
  env->SetByteArrayRegion(input, 0, length, reinterpret_cast<const jbyte*>(rgba));
  auto output = static_cast<jbyteArray>(env->CallStaticObjectMethod(
      bridge, encodeMethod, input, static_cast<jint>(width), static_cast<jint>(height), static_cast<jint>(kind), quality));
  bool isEncoded = false;
  if (env->ExceptionCheck()) {
    env->ExceptionClear();
  } else if (output != nullptr) {
    jsize size = env->GetArrayLength(output);
    jbyte* bytes = env->GetByteArrayElements(output, nullptr);
    sn_image_sink_fill(sink, width, height, reinterpret_cast<const uint8_t*>(bytes), static_cast<size_t>(size));
    env->ReleaseByteArrayElements(output, bytes, JNI_ABORT);
    isEncoded = true;
  }
  env->DeleteLocalRef(input);
  if (output != nullptr) env->DeleteLocalRef(output);
  return isEncoded;
}

}  // namespace

extern "C" {

JNIEXPORT void JNICALL Java_dev_nativium_CanvasBridge_install(JNIEnv* env, jclass type) {
  if (bridge != nullptr) return;
  env->GetJavaVM(&vm);
  bridge = static_cast<jclass>(env->NewGlobalRef(type));
  pathMethod = env->GetStaticMethodID(bridge, "path", "(Ljava/lang/Object;[B[BFIZF[B[F)[F");
  decodeMethod = env->GetStaticMethodID(bridge, "decode", "([B[I)Ljava/nio/ByteBuffer;");
  encodeMethod = env->GetStaticMethodID(bridge, "encode", "([BIIIF)[B");
  sn_canvas_set_text(textPath);
  sn_canvas_set_codec({nullptr, decodeImage, encodeImage});
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_CanvasBridge_info(JNIEnv* env, jclass, jint id, jlongArray out) {
  SnCanvasInfo info{};
  if (!sn_canvas_info(static_cast<uint32_t>(id), &info)) return JNI_FALSE;
  jlong values[3] = {static_cast<jlong>(info.width), static_cast<jlong>(info.height), static_cast<jlong>(info.version)};
  env->SetLongArrayRegion(out, 0, 3, values);
  return JNI_TRUE;
}

JNIEXPORT jlong JNICALL Java_dev_nativium_CanvasBridge_read(JNIEnv* env, jclass, jint id, jobject target) {
  auto* address = static_cast<uint8_t*>(env->GetDirectBufferAddress(target));
  jlong capacity = env->GetDirectBufferCapacity(target);
  if (address == nullptr || capacity <= 0) return 0;
  return static_cast<jlong>(sn_canvas_read(static_cast<uint32_t>(id), address, static_cast<size_t>(capacity)));
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_SvgImages_size(JNIEnv* env, jclass, jbyteArray data, jfloatArray out) {
  jsize length = env->GetArrayLength(data);
  jbyte* bytes = env->GetByteArrayElements(data, nullptr);
  SnImageSize size{};
  bool found = sn_svg_size(reinterpret_cast<const uint8_t*>(bytes), static_cast<size_t>(length), &size);
  env->ReleaseByteArrayElements(data, bytes, JNI_ABORT);
  if (!found) return JNI_FALSE;
  float values[5] = {size.natural_width, size.natural_height, size.width, size.height, size.ratio};
  env->SetFloatArrayRegion(out, 0, 5, values);
  return JNI_TRUE;
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_SvgImages_render(JNIEnv* env, jclass, jbyteArray data, jfloat width,
                                                                 jfloat height, jint pixelWidth, jint pixelHeight,
                                                                 jobject target) {
  auto* address = static_cast<uint8_t*>(env->GetDirectBufferAddress(target));
  jlong capacity = env->GetDirectBufferCapacity(target);
  if (address == nullptr || pixelWidth <= 0 || pixelHeight <= 0 ||
      capacity < static_cast<jlong>(pixelWidth) * pixelHeight * 4)
    return JNI_FALSE;
  jsize length = env->GetArrayLength(data);
  jbyte* bytes = env->GetByteArrayElements(data, nullptr);
  bool drawn = sn_svg_render(reinterpret_cast<const uint8_t*>(bytes), static_cast<size_t>(length), width, height,
                             static_cast<uint32_t>(pixelWidth), static_cast<uint32_t>(pixelHeight), address);
  env->ReleaseByteArrayElements(data, bytes, JNI_ABORT);
  return drawn ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jint JNICALL Java_dev_nativium_CanvasBridge_putImage(JNIEnv* env, jclass, jint id, jint width, jint height,
                                                                   jobject pixels) {
  auto* address = static_cast<const uint8_t*>(env->GetDirectBufferAddress(pixels));
  if (address == nullptr || width <= 0 || height <= 0) return 0;
  return static_cast<jint>(sn_canvas_put_image(static_cast<uint32_t>(id), static_cast<uint32_t>(width),
                                               static_cast<uint32_t>(height), address, static_cast<size_t>(width) * 4));
}
}

extern "C" JNIEXPORT void JNICALL Java_dev_nativium_CanvasBridge_setWindow(JNIEnv* env, jclass, jint id, jobject surface) {
  static std::unordered_map<jint, ANativeWindow*> windows;
  ANativeWindow* window = surface != nullptr ? ANativeWindow_fromSurface(env, surface) : nullptr;
  nativium::setUnitWindow(static_cast<uint32_t>(id), window);
  auto found = windows.find(id);
  if (found != windows.end()) {
    ANativeWindow_release(found->second);
    windows.erase(found);
  }
  if (window != nullptr) windows[id] = window;
}
