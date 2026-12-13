#include <jsi/jsi.h>

#include <cstdint>
#include <functional>
#include <utility>

#include "nativium_gpu_abi.h"

namespace {

namespace jsi = facebook::jsi;

using Body = std::function<jsi::Value(jsi::Runtime &rt, const jsi::Value *args, size_t count)>;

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

struct Bytes {
  void *data = nullptr;
  size_t size = 0;
};

Bytes whole(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isObject()) return {};
  jsi::Object object = args[index].getObject(rt);
  if (!object.isArrayBuffer(rt)) throw jsi::JSError(rt, "expected an ArrayBuffer");
  jsi::ArrayBuffer buffer = object.getArrayBuffer(rt);
  return {buffer.data(rt), buffer.size(rt)};
}

Bytes range(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  Bytes buffer = whole(rt, args, count, index);
  double offset = real(args, count, index + 1);
  double length = real(args, count, index + 2);
  if (buffer.data == nullptr) return {};
  if (offset < 0 || length < 0 || offset + length > static_cast<double>(buffer.size))
    throw jsi::JSError(rt, "byte range outside the buffer");
  return {static_cast<uint8_t *>(buffer.data) + static_cast<size_t>(offset), static_cast<size_t>(length)};
}

}

#if defined(__APPLE__)
struct WGPUDeviceImpl;

namespace dawn::native::metal {
void WaitForCommandsToBeScheduled(WGPUDeviceImpl *device);
}

extern "C" void sn_gpu_wait_scheduled(WGPUDeviceImpl *device) {
  dawn::native::metal::WaitForCommandsToBeScheduled(device);
}
#endif

extern "C" __attribute__((visibility("default"))) void sn_unit_set_window(uint32_t canvas, void *window) {
  sn_gpu_set_window(canvas, window);
}

extern "C" __attribute__((visibility("default"))) void sn_unit_install(void *runtime, void *result) {
  auto &rt = *static_cast<jsi::Runtime *>(runtime);
  if (sn_gpu_init() == 0) return;
  jsi::Object bindings(rt);
  define(rt, bindings, "webgpuCall", 6, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    Bytes input = whole(rt, args, count, 1);
    Bytes out = whole(rt, args, count, 2);
    Bytes data = range(rt, args, count, 3);
    return sn_gpu_call(static_cast<uint32_t>(real(args, count, 0)), input.data, input.size, out.data, out.size,
                       data.data, data.size);
  });
  define(rt, bindings, "webgpuPoll", 1, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    Bytes out = whole(rt, args, count, 0);
    return static_cast<double>(sn_gpu_poll(out.data, out.size));
  });
  define(rt, bindings, "webgpuRelease", 1, [](jsi::Runtime &, const jsi::Value *args, size_t count) -> jsi::Value {
    sn_gpu_release(static_cast<uint32_t>(real(args, count, 0)));
    return jsi::Value::undefined();
  });
  *static_cast<jsi::Value *>(result) = std::move(bindings);
}
