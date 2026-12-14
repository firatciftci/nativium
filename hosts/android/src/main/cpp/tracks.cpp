#include <android/native_window.h>
#include <android/native_window_jni.h>
#include <jni.h>

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <mutex>

#include <nativium.h>

namespace {

struct Surface {
  JavaVM* vm = nullptr;
  jobject listener = nullptr;
  jmethodID resized = nullptr;
  ANativeWindow* window = nullptr;
  std::mutex lock;
  uint32_t width = 0;
  uint32_t height = 0;
  uint32_t rotation = 0;
};

JNIEnv* attached(JavaVM* vm) {
  JNIEnv* env = nullptr;
  if (vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) == JNI_OK) return env;
  if (vm->AttachCurrentThreadAsDaemon(&env, nullptr) != JNI_OK) return nullptr;
  return env;
}

uint8_t clamp(int value) { return static_cast<uint8_t>(std::clamp(value, 0, 255)); }

void pixel(uint8_t* out, int y, int u, int v) {
  int c = (y - 16) * 298;
  int d = u - 128;
  int e = v - 128;
  out[0] = clamp((c + 409 * e + 128) >> 8);
  out[1] = clamp((c - 100 * d - 208 * e + 128) >> 8);
  out[2] = clamp((c + 516 * d + 128) >> 8);
  out[3] = 255;
}

void draw(const SnVideoFrame& frame, uint8_t* bits, int32_t stride) {
  uint32_t width = frame.width;
  uint32_t height = frame.height;
  for (uint32_t row = 0; row < height; row += 1) {
    uint8_t* out = bits + static_cast<size_t>(row) * stride * 4;
    if (frame.format == 2 && frame.planes[0] != nullptr) {
      const uint8_t* in = frame.planes[0] + static_cast<size_t>(row) * frame.strides[0];
      for (uint32_t column = 0; column < width; column += 1) {
        out[column * 4] = in[column * 4 + 2];
        out[column * 4 + 1] = in[column * 4 + 1];
        out[column * 4 + 2] = in[column * 4];
        out[column * 4 + 3] = 255;
      }
      continue;
    }
    bool isPlanar = (frame.format == 0 || frame.format == 1) && frame.planes[0] != nullptr &&
                    frame.planes[1] != nullptr && (frame.format == 1 || frame.planes[2] != nullptr);
    if (!isPlanar) {
      for (uint32_t column = 0; column < width; column += 1) pixel(out + column * 4, 16, 128, 128);
      continue;
    }
    const uint8_t* luma = frame.planes[0] + static_cast<size_t>(row) * frame.strides[0];
    const uint8_t* first = frame.planes[1] + static_cast<size_t>(row / 2) * frame.strides[1];
    const uint8_t* second =
        frame.format == 0 ? frame.planes[2] + static_cast<size_t>(row / 2) * frame.strides[2] : nullptr;
    for (uint32_t column = 0; column < width; column += 1) {
      uint32_t half = column / 2;
      int u = frame.format == 0 ? first[half] : first[half * 2];
      int v = frame.format == 0 ? second[half] : first[half * 2 + 1];
      pixel(out + column * 4, luma[column], u, v);
    }
  }
}

int32_t transformOf(uint32_t rotation) {
  switch (rotation) {
    case 90:
      return ANATIVEWINDOW_TRANSFORM_ROTATE_90;
    case 180:
      return ANATIVEWINDOW_TRANSFORM_ROTATE_180;
    case 270:
      return ANATIVEWINDOW_TRANSFORM_ROTATE_270;
    default:
      return ANATIVEWINDOW_TRANSFORM_IDENTITY;
  }
}

void render(void* context, const SnVideoFrame* frame) {
  auto* surface = static_cast<Surface*>(context);
  if (frame == nullptr || frame->width == 0 || frame->height == 0 || frame->format == 3) return;
  bool isResized = false;
  {
    std::lock_guard<std::mutex> guard(surface->lock);
    if (surface->window == nullptr) return;
    if (frame->width != surface->width || frame->height != surface->height || frame->rotation != surface->rotation) {
      surface->width = frame->width;
      surface->height = frame->height;
      surface->rotation = frame->rotation;
      ANativeWindow_setBuffersGeometry(surface->window, static_cast<int32_t>(frame->width),
                                       static_cast<int32_t>(frame->height), WINDOW_FORMAT_RGBA_8888);
      ANativeWindow_setBuffersTransform(surface->window, transformOf(frame->rotation));
      isResized = true;
    }
    ANativeWindow_Buffer buffer;
    if (ANativeWindow_lock(surface->window, &buffer, nullptr) != 0) return;
    if (buffer.width == static_cast<int32_t>(frame->width) && buffer.height == static_cast<int32_t>(frame->height))
      draw(*frame, static_cast<uint8_t*>(buffer.bits), buffer.stride);
    ANativeWindow_unlockAndPost(surface->window);
  }
  if (!isResized) return;
  JNIEnv* env = attached(surface->vm);
  if (env == nullptr) return;
  bool isTurned = frame->rotation == 90 || frame->rotation == 270;
  env->CallVoidMethod(surface->listener, surface->resized, static_cast<jint>(isTurned ? frame->height : frame->width),
                      static_cast<jint>(isTurned ? frame->width : frame->height));
  if (env->ExceptionCheck()) env->ExceptionClear();
}

void release(void* context) {
  auto* surface = static_cast<Surface*>(context);
  if (surface->window != nullptr) ANativeWindow_release(surface->window);
  if (JNIEnv* env = attached(surface->vm)) env->DeleteGlobalRef(surface->listener);
  delete surface;
}

}  // namespace

extern "C" JNIEXPORT jlong JNICALL Java_dev_nativium_TrackBridge_attach(JNIEnv* env, jclass, jint track,
                                                                       jobject window, jobject listener) {
  const SnMediaTracks* table = sn_media_tracks();
  if (table == nullptr || track <= 0 || window == nullptr) return 0;
  auto* surface = new Surface();
  env->GetJavaVM(&surface->vm);
  surface->listener = env->NewGlobalRef(listener);
  surface->resized = env->GetMethodID(env->GetObjectClass(listener), "resized", "(II)V");
  surface->window = ANativeWindow_fromSurface(env, window);
  uint32_t sink = table->track_add_sink(static_cast<uint32_t>(track),
                                        SnTrackSink{surface, render, nullptr, nullptr, release});
  if (sink == 0) return 0;
  return static_cast<jlong>((static_cast<uint64_t>(static_cast<uint32_t>(track)) << 32) | sink);
}

extern "C" JNIEXPORT void JNICALL Java_dev_nativium_TrackBridge_detach(JNIEnv*, jclass, jlong handle) {
  const SnMediaTracks* table = sn_media_tracks();
  if (table == nullptr || handle == 0) return;
  auto key = static_cast<uint64_t>(handle);
  table->track_remove_sink(static_cast<uint32_t>(key >> 32), static_cast<uint32_t>(key & 0xffffffffu));
}
