#include <android/native_window.h>
#include <android/native_window_jni.h>
#include <jni.h>

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <memory>
#include <mutex>
#include <vector>

#include <nativium.h>

namespace {

struct Surface {
  JavaVM* vm = nullptr;
  jobject listener = nullptr;
  jmethodID resized = nullptr;
  ANativeWindow* window = nullptr;
  std::mutex lock;
  std::vector<uint8_t> pixels;
  uint32_t width = 0;
  uint32_t height = 0;
  uint32_t rotation = 0;
  bool isShaped = false;
};

struct Handle {
  uint32_t track = 0;
  uint32_t sink = 0;
  Surface* surface = nullptr;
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

void convert(const SnVideoFrame& frame, uint8_t* bits) {
  uint32_t width = frame.width;
  for (uint32_t row = 0; row < frame.height; row += 1) {
    uint8_t* out = bits + static_cast<size_t>(row) * width * 4;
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

void present(Surface& surface) {
  if (surface.window == nullptr || surface.width == 0 || surface.height == 0) return;
  if (!surface.isShaped) {
    ANativeWindow_setBuffersGeometry(surface.window, static_cast<int32_t>(surface.width),
                                     static_cast<int32_t>(surface.height), WINDOW_FORMAT_RGBA_8888);
    ANativeWindow_setBuffersTransform(surface.window, transformOf(surface.rotation));
    surface.isShaped = true;
  }
  ANativeWindow_Buffer buffer;
  if (ANativeWindow_lock(surface.window, &buffer, nullptr) != 0) return;
  if (buffer.width == static_cast<int32_t>(surface.width) && buffer.height == static_cast<int32_t>(surface.height)) {
    auto* target = static_cast<uint8_t*>(buffer.bits);
    for (uint32_t row = 0; row < surface.height; row += 1)
      std::memcpy(target + static_cast<size_t>(row) * buffer.stride * 4,
                  surface.pixels.data() + static_cast<size_t>(row) * surface.width * 4,
                  static_cast<size_t>(surface.width) * 4);
  }
  ANativeWindow_unlockAndPost(surface.window);
}

void render(void* context, const SnVideoFrame* frame) {
  auto* surface = static_cast<Surface*>(context);
  if (frame == nullptr || frame->width == 0 || frame->height == 0 || frame->format == 3) return;
  bool isResized = false;
  {
    std::lock_guard<std::mutex> guard(surface->lock);
    if (frame->width != surface->width || frame->height != surface->height || frame->rotation != surface->rotation) {
      surface->width = frame->width;
      surface->height = frame->height;
      surface->rotation = frame->rotation;
      surface->isShaped = false;
      isResized = true;
    }
    surface->pixels.resize(static_cast<size_t>(frame->width) * frame->height * 4);
    convert(*frame, surface->pixels.data());
    present(*surface);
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

Handle* handleOf(jlong value) { return reinterpret_cast<Handle*>(static_cast<intptr_t>(value)); }

}  // namespace

extern "C" JNIEXPORT jlong JNICALL Java_dev_nativium_TrackBridge_attach(JNIEnv* env, jclass, jint track,
                                                                       jobject listener) {
  const SnMediaTracks* table = sn_media_tracks();
  if (table == nullptr || track <= 0) return 0;
  auto* surface = new Surface();
  env->GetJavaVM(&surface->vm);
  surface->listener = env->NewGlobalRef(listener);
  surface->resized = env->GetMethodID(env->GetObjectClass(listener), "resized", "(II)V");
  uint32_t sink = table->track_add_sink(static_cast<uint32_t>(track),
                                        SnTrackSink{surface, render, nullptr, nullptr, release});
  if (sink == 0) {
    release(surface);
    return 0;
  }
  auto* handle = new Handle{static_cast<uint32_t>(track), sink, surface};
  return static_cast<jlong>(reinterpret_cast<intptr_t>(handle));
}

extern "C" JNIEXPORT void JNICALL Java_dev_nativium_TrackBridge_setWindow(JNIEnv* env, jclass, jlong value,
                                                                         jobject window) {
  Handle* handle = handleOf(value);
  if (handle == nullptr) return;
  Surface& surface = *handle->surface;
  std::lock_guard<std::mutex> guard(surface.lock);
  if (surface.window != nullptr) ANativeWindow_release(surface.window);
  surface.window = window != nullptr ? ANativeWindow_fromSurface(env, window) : nullptr;
  surface.isShaped = false;
  if (!surface.pixels.empty()) present(surface);
}

extern "C" JNIEXPORT jint JNICALL Java_dev_nativium_TrackBridge_frame(JNIEnv* env, jclass, jlong value, jint id,
                                                                     jintArray size) {
  Handle* handle = handleOf(value);
  if (handle == nullptr) return 0;
  Surface& surface = *handle->surface;
  std::lock_guard<std::mutex> guard(surface.lock);
  if (surface.pixels.empty()) return 0;
  jint dimensions[2] = {static_cast<jint>(surface.width), static_cast<jint>(surface.height)};
  env->SetIntArrayRegion(size, 0, 2, dimensions);
  return static_cast<jint>(sn_canvas_put_image(static_cast<uint32_t>(id), surface.width, surface.height,
                                               surface.pixels.data(), static_cast<size_t>(surface.width) * 4));
}

extern "C" JNIEXPORT void JNICALL Java_dev_nativium_TrackBridge_pushAudio(JNIEnv* env, jclass, jint source,
                                                                          jshortArray samples, jint frames,
                                                                          jint channels, jint rate) {
  const SnMediaTracks* table = sn_media_tracks();
  if (table == nullptr || frames <= 0 || channels <= 0) return;
  jshort* data = env->GetShortArrayElements(samples, nullptr);
  if (data == nullptr) return;
  SnAudioFrame frame{reinterpret_cast<const int16_t*>(data), static_cast<uint32_t>(frames),
                     static_cast<uint32_t>(channels), static_cast<uint32_t>(rate), 0};
  table->source_push_audio(static_cast<uint32_t>(source), &frame);
  env->ReleaseShortArrayElements(samples, data, JNI_ABORT);
}

extern "C" JNIEXPORT void JNICALL Java_dev_nativium_TrackBridge_detach(JNIEnv*, jclass, jlong value) {
  Handle* handle = handleOf(value);
  const SnMediaTracks* table = sn_media_tracks();
  if (handle == nullptr) return;
  if (table != nullptr) table->track_remove_sink(handle->track, handle->sink);
  delete handle;
}
namespace {

struct CaptureOwner {
  JavaVM* vm = nullptr;
  jobject owner = nullptr;
};

void stopCapture(void* context) {
  auto* holder = static_cast<CaptureOwner*>(context);
  JNIEnv* env = nullptr;
  bool isAttached = false;
  if (holder->vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) {
    if (holder->vm->AttachCurrentThread(&env, nullptr) != JNI_OK) return;
    isAttached = true;
  }
  jclass type = env->GetObjectClass(holder->owner);
  jmethodID stop = env->GetMethodID(type, "stop", "()V");
  if (stop != nullptr) env->CallVoidMethod(holder->owner, stop);
  if (env->ExceptionCheck()) env->ExceptionClear();
  env->DeleteLocalRef(type);
  if (isAttached) holder->vm->DetachCurrentThread();
}

void releaseCapture(void* context) {
  auto* holder = static_cast<CaptureOwner*>(context);
  JNIEnv* env = nullptr;
  bool isAttached = false;
  if (holder->vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) {
    if (holder->vm->AttachCurrentThread(&env, nullptr) == JNI_OK) isAttached = true;
  }
  if (env != nullptr) env->DeleteGlobalRef(holder->owner);
  if (isAttached) holder->vm->DetachCurrentThread();
  delete holder;
}

}  // namespace

extern "C" JNIEXPORT jint JNICALL Java_dev_nativium_CaptureBridge_open(JNIEnv* env, jclass, jint kind, jobject owner,
                                                                      jint width, jint height, jdouble rate,
                                                                      jint sampleRate, jint channels) {
  const SnMediaTracks* table = sn_media_tracks();
  if (table == nullptr) return 0;
  auto* holder = new CaptureOwner();
  env->GetJavaVM(&holder->vm);
  holder->owner = env->NewGlobalRef(owner);
  uint32_t source = table->source_create(static_cast<uint32_t>(kind), SnTrackSource{holder, stopCapture, releaseCapture});
  if (source == 0) {
    releaseCapture(holder);
    return 0;
  }
  table->source_set_settings(source, SnTrackSettings{static_cast<uint32_t>(width), static_cast<uint32_t>(height), rate,
                                                     static_cast<uint32_t>(sampleRate), static_cast<uint32_t>(channels)});
  return static_cast<jint>(source);
}

extern "C" JNIEXPORT jint JNICALL Java_dev_nativium_CaptureBridge_track(JNIEnv*, jclass, jint source) {
  const SnMediaTracks* table = sn_media_tracks();
  return table == nullptr ? 0 : static_cast<jint>(table->track_create(static_cast<uint32_t>(source)));
}

extern "C" JNIEXPORT void JNICALL Java_dev_nativium_CaptureBridge_pushVideo(
    JNIEnv* env, jclass, jint source, jobject y, jobject u, jobject v, jint yStride, jint uvStride, jint uvPixelStride,
    jint width, jint height, jint targetWidth, jint targetHeight, jint rotation, jlong timestamp) {
  const SnMediaTracks* table = sn_media_tracks();
  auto* luma = static_cast<const uint8_t*>(env->GetDirectBufferAddress(y));
  auto* blue = static_cast<const uint8_t*>(env->GetDirectBufferAddress(u));
  auto* red = static_cast<const uint8_t*>(env->GetDirectBufferAddress(v));
  if (table == nullptr || luma == nullptr || blue == nullptr || red == nullptr || width <= 0 || height <= 0) return;
  int outWidth = targetWidth > 0 ? targetWidth : width;
  int outHeight = targetHeight > 0 ? targetHeight : height;
  bool isScaled = outWidth != width || outHeight != height;
  int cropWidth = width;
  int cropHeight = height;
  if (static_cast<int64_t>(width) * outHeight > static_cast<int64_t>(height) * outWidth)
    cropWidth = static_cast<int>(static_cast<int64_t>(height) * outWidth / outHeight);
  else
    cropHeight = static_cast<int>(static_cast<int64_t>(width) * outHeight / outWidth);
  int left = (width - cropWidth) / 2;
  int top = (height - cropHeight) / 2;
  int chromaWidth = (outWidth + 1) / 2;
  int chromaHeight = (outHeight + 1) / 2;
  thread_local std::vector<uint8_t> planes;
  size_t lumaSize = isScaled ? static_cast<size_t>(outWidth) * outHeight : 0;
  planes.resize(lumaSize + static_cast<size_t>(chromaWidth) * chromaHeight * 2);
  uint8_t* outLuma = planes.data();
  uint8_t* outBlue = planes.data() + lumaSize;
  uint8_t* outRed = outBlue + static_cast<size_t>(chromaWidth) * chromaHeight;
  if (isScaled) {
    for (int row = 0; row < outHeight; row++) {
      const uint8_t* from = luma + static_cast<size_t>(top + row * cropHeight / outHeight) * yStride + left;
      for (int column = 0; column < outWidth; column++)
        outLuma[row * outWidth + column] = from[column * cropWidth / outWidth];
    }
  }
  for (int row = 0; row < chromaHeight; row++) {
    int sourceRow = isScaled ? (top + row * 2 * cropHeight / outHeight) / 2 : row;
    const uint8_t* fromBlue = blue + static_cast<size_t>(sourceRow) * uvStride;
    const uint8_t* fromRed = red + static_cast<size_t>(sourceRow) * uvStride;
    for (int column = 0; column < chromaWidth; column++) {
      int sourceColumn = isScaled ? (left + column * 2 * cropWidth / outWidth) / 2 : column;
      outBlue[row * chromaWidth + column] = fromBlue[sourceColumn * uvPixelStride];
      outRed[row * chromaWidth + column] = fromRed[sourceColumn * uvPixelStride];
    }
  }
  SnVideoFrame frame{};
  frame.format = 0;
  frame.width = static_cast<uint32_t>(outWidth);
  frame.height = static_cast<uint32_t>(outHeight);
  frame.rotation = static_cast<uint32_t>(rotation);
  frame.timestamp_us = timestamp;
  frame.planes[0] = isScaled ? outLuma : luma;
  frame.planes[1] = outBlue;
  frame.planes[2] = outRed;
  frame.strides[0] = isScaled ? outWidth : yStride;
  frame.strides[1] = chromaWidth;
  frame.strides[2] = chromaWidth;
  table->source_push_video(static_cast<uint32_t>(source), &frame);
}

extern "C" JNIEXPORT void JNICALL Java_dev_nativium_CaptureBridge_settings(JNIEnv*, jclass, jint source, jint width,
                                                                          jint height, jdouble rate) {
  const SnMediaTracks* table = sn_media_tracks();
  if (table == nullptr) return;
  table->source_set_settings(static_cast<uint32_t>(source),
                             SnTrackSettings{static_cast<uint32_t>(width), static_cast<uint32_t>(height), rate, 0, 0});
}
