#include <android/native_window.h>
#include <android/native_window_jni.h>
#include <jni.h>

#include <algorithm>
#include <cstdint>

namespace {

struct Matrix {
  int rv;
  int gu;
  int gv;
  int bu;
};

constexpr Matrix kBt601{409, 100, 208, 516};
constexpr Matrix kBt709{459, 55, 136, 541};
constexpr Matrix kBt2020{430, 48, 167, 548};

uint8_t clamp(int value) { return static_cast<uint8_t>(std::clamp(value >> 8, 0, 255)); }

}

extern "C" JNIEXPORT void JNICALL Java_dev_nativium_decoders_Decoders_drawFrame(
    JNIEnv* env, jobject, jobject surface, jobject yPlane, jobject uPlane, jobject vPlane, jint yStride,
    jint uvStride, jint width, jint height, jint colorspace) {
  auto* y = static_cast<const uint8_t*>(env->GetDirectBufferAddress(yPlane));
  auto* u = static_cast<const uint8_t*>(env->GetDirectBufferAddress(uPlane));
  auto* v = static_cast<const uint8_t*>(env->GetDirectBufferAddress(vPlane));
  if (y == nullptr || u == nullptr || v == nullptr || width <= 0 || height <= 0) return;
  ANativeWindow* window = ANativeWindow_fromSurface(env, surface);
  if (window == nullptr) return;
  const Matrix& matrix = colorspace == 2 ? kBt709 : colorspace == 3 ? kBt2020 : kBt601;
  ANativeWindow_Buffer buffer;
  if (ANativeWindow_setBuffersGeometry(window, width, height, WINDOW_FORMAT_RGBA_8888) == 0 &&
      ANativeWindow_lock(window, &buffer, nullptr) == 0) {
    const int rows = std::min(height, buffer.height);
    const int columns = std::min(width, buffer.width);
    for (int row = 0; row < rows; row++) {
      const uint8_t* yRow = y + row * yStride;
      const uint8_t* uRow = u + (row / 2) * uvStride;
      const uint8_t* vRow = v + (row / 2) * uvStride;
      auto* out = static_cast<uint8_t*>(buffer.bits) + static_cast<ptrdiff_t>(row) * buffer.stride * 4;
      for (int column = 0; column < columns; column++) {
        const int luma = 298 * (yRow[column] - 16) + 128;
        const int cb = uRow[column / 2] - 128;
        const int cr = vRow[column / 2] - 128;
        out[0] = clamp(luma + matrix.rv * cr);
        out[1] = clamp(luma - matrix.gu * cb - matrix.gv * cr);
        out[2] = clamp(luma + matrix.bu * cb);
        out[3] = 255;
        out += 4;
      }
    }
    ANativeWindow_unlockAndPost(window);
  }
  ANativeWindow_release(window);
}
