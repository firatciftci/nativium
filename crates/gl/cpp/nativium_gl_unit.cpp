#include "nativium_gl_abi.h"
#include "nativium_gl_glue.hpp"

namespace nativium::gl {

namespace {

#if defined(__APPLE__)
constexpr const char *EGL = "@rpath/libEGL.framework/libEGL";
constexpr const char *GLES = "@rpath/libGLESv2.framework/libGLESv2";
constexpr uint32_t PLATFORM = 1;
#else
constexpr const char *EGL = "libEGL_angle.so";
constexpr const char *GLES = "libGLESv2_angle.so";
constexpr uint32_t PLATFORM = 3;
#endif

jsi::Value string(jsi::Runtime &rt, const uint8_t *data, size_t length) {
  if (data == nullptr) return jsi::Value::null();
  return jsi::String::createFromUtf8(rt, data, length);
}

void installContext(jsi::Runtime &rt, jsi::Object &target) {
  define(rt, target, "create", 4, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    return static_cast<double>(sn_gl_create(number<uint32_t>(rt, args, count, 0), number<uint32_t>(rt, args, count, 1),
                                            number<int32_t>(rt, args, count, 2), number<int32_t>(rt, args, count, 3)));
  });
  define(rt, target, "destroy", 1, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    sn_gl_destroy(number<uint32_t>(rt, args, count, 0));
    return jsi::Value::undefined();
  });
  define(rt, target, "resize", 4, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    return static_cast<double>(sn_gl_resize(number<uint32_t>(rt, args, count, 0), number<int32_t>(rt, args, count, 1),
                                            number<int32_t>(rt, args, count, 2), number<uint32_t>(rt, args, count, 3)));
  });
  define(rt, target, "resolve", 1, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    return static_cast<double>(sn_gl_resolve(number<uint32_t>(rt, args, count, 0)));
  });
  define(rt, target, "present", 2, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    return sn_gl_present(number<uint32_t>(rt, args, count, 0), number<uint32_t>(rt, args, count, 1)) != 0;
  });
  define(rt, target, "clearDrawingBuffer", 1, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    sn_gl_clear_drawing_buffer(number<uint32_t>(rt, args, count, 0));
    return jsi::Value::undefined();
  });
  define(rt, target, "read", 4, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    auto out = bytes(rt, args, count, 1);
    return sn_gl_read(number<uint32_t>(rt, args, count, 0), out.data, out.size) != 0;
  });
  define(rt, target, "getString", 3, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    size_t length = 0;
    const uint8_t *data = sn_gl_get_string(number<uint32_t>(rt, args, count, 0), number<uint32_t>(rt, args, count, 1),
                                           number<int32_t>(rt, args, count, 2), &length);
    return string(rt, data, length);
  });
  define(rt, target, "shaderSource", 3, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    std::string source = text(rt, args, count, 2);
    sn_gl_shader_source(number<uint32_t>(rt, args, count, 0), number<uint32_t>(rt, args, count, 1), source.data(),
                        source.size());
    return jsi::Value::undefined();
  });
  define(rt, target, "getBufferSubData", 6, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    auto out = bytes(rt, args, count, 3);
    return sn_gl_get_buffer_sub_data(number<uint32_t>(rt, args, count, 0), number<uint32_t>(rt, args, count, 1),
                                      number<intptr_t>(rt, args, count, 2), out.data, out.size) != 0;
  });
}

}

}

extern "C" __attribute__((visibility("default"))) void sn_unit_set_window(uint32_t canvas, void *window) {
  sn_gl_set_window(canvas, window);
}

extern "C" __attribute__((visibility("default"))) void sn_unit_install(void *runtime, void *result) {
  using namespace nativium::gl;
  auto &rt = *static_cast<jsi::Runtime *>(runtime);
  if (sn_gl_init(EGL, GLES, PLATFORM) == 0) return;
  jsi::Object bindings(rt);
  installGenerated(rt, bindings);
  installContext(rt, bindings);
  *static_cast<jsi::Value *>(result) = std::move(bindings);
}
