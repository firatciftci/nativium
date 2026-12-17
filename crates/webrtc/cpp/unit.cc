#include <jsi/jsi.h>

#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <unordered_map>
#include <utility>

#include "nativium_units.hpp"
#include "nativium_webrtc_abi.h"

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

struct Waker {
  nativium::UnitPost post = nullptr;
  void *context = nullptr;
  uint32_t channel = 0;
};

struct State {
  Waker *waker = nullptr;
  std::optional<jsi::Function> deliver;

  ~State() {
    if (deliver.has_value()) new jsi::Function(std::move(*deliver));
    if (waker == nullptr || waker->channel == 0) return;
    sn_webrtc_detach(waker->channel);
    std::lock_guard<std::mutex> lock(statesMutex());
    states().erase(waker->channel);
  }

  static std::mutex &statesMutex() {
    static std::mutex mutex;
    return mutex;
  }

  static std::unordered_map<uint32_t, State *> &states() {
    static auto *map = new std::unordered_map<uint32_t, State *>();
    return *map;
  }
};

thread_local nativium::UnitPost pendingPost = nullptr;
thread_local void *pendingContext = nullptr;

void run(void *runtime, void *data) {
  if (runtime == nullptr) return;
  auto *waker = static_cast<Waker *>(data);
  State *state = nullptr;
  {
    std::lock_guard<std::mutex> lock(State::statesMutex());
    auto found = State::states().find(waker->channel);
    if (found != State::states().end()) state = found->second;
  }
  if (state != nullptr && state->deliver.has_value()) state->deliver->call(*static_cast<jsi::Runtime *>(runtime));
}

void wake(void *data) {
  auto *waker = static_cast<Waker *>(data);
  if (waker->post != nullptr) waker->post(waker->context, &run, waker);
}

}

extern "C" __attribute__((visibility("default"))) void sn_unit_set_post(void *, nativium::UnitPost hook, void *context) {
  pendingPost = hook;
  pendingContext = context;
}

extern "C" __attribute__((visibility("default"))) void sn_unit_install(void *runtime, void *result) {
  jsi::Runtime &rt = *static_cast<jsi::Runtime *>(runtime);
  auto state = std::make_shared<State>();
  state->waker = new Waker{pendingPost, pendingContext, 0};
  jsi::Object bindings(rt);
  define(rt, bindings, "webrtcLoad", 1, [state](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    if (state->waker->channel != 0) return static_cast<double>(state->waker->channel);
    if (count < 1 || !args[0].isObject() || !args[0].getObject(rt).isFunction(rt)) return 0;
    state->deliver = args[0].getObject(rt).getFunction(rt);
    uint32_t channel = sn_webrtc_init(&wake, state->waker);
    if (channel == 0) return 0;
    state->waker->channel = channel;
    std::lock_guard<std::mutex> lock(State::statesMutex());
    State::states()[channel] = state.get();
    return static_cast<double>(channel);
  });
  define(rt, bindings, "webrtcCall", 6, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    Bytes input = whole(rt, args, count, 1);
    Bytes out = whole(rt, args, count, 2);
    Bytes data = range(rt, args, count, 3);
    return sn_webrtc_call(static_cast<uint32_t>(real(args, count, 0)), input.data, input.size, out.data, out.size,
                          data.data, data.size);
  });
  define(rt, bindings, "webrtcPoll", 1, [state](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    Bytes out = whole(rt, args, count, 0);
    return static_cast<double>(sn_webrtc_poll(state->waker->channel, out.data, out.size));
  });
  define(rt, bindings, "webrtcRelease", 1, [](jsi::Runtime &, const jsi::Value *args, size_t count) -> jsi::Value {
    sn_webrtc_release(static_cast<uint32_t>(real(args, count, 0)));
    return jsi::Value::undefined();
  });
  *static_cast<jsi::Value *>(result) = std::move(bindings);
}
