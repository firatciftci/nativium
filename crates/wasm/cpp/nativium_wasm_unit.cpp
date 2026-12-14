#include <hermes/hermes.h>
#include <jsi/jsi.h>

#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "nativium_wasm_abi.h"

namespace {

namespace jsi = facebook::jsi;

constexpr uint32_t STATUS_THROWN = 1;

class Borrowed final : public jsi::MutableBuffer {
 public:
  Borrowed(uint8_t *data, size_t size) : data_(data), size_(size) {}
  size_t size() const override { return size_; }
  uint8_t *data() override { return data_; }

 private:
  uint8_t *data_;
  size_t size_;
};

thread_local facebook::hermes::IHermesSharedMemory *threadWaiters = nullptr;

struct Context {
  SnWasmContext *wasm = nullptr;
  jsi::Runtime *runtime = nullptr;
  facebook::hermes::IHermesSharedMemory *waiters = nullptr;
  std::optional<jsi::Function> callback;

  ~Context() {
    if (threadWaiters == waiters)
      threadWaiters = nullptr;
    sn_wasm_free(wasm);
  }
};

uint32_t callImport(void *user, uint32_t import, uint32_t base) {
  auto *context = static_cast<Context *>(user);
  jsi::Runtime &rt = *context->runtime;
  try {
    jsi::Value status = context->callback->call(rt, static_cast<double>(import), static_cast<double>(base));
    return status.isNumber() ? static_cast<uint32_t>(status.getNumber()) : STATUS_THROWN;
  } catch (const jsi::JSIException &) {
    return STATUS_THROWN;
  }
}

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

uint32_t whole(const jsi::Value *args, size_t count, size_t index) {
  return static_cast<uint32_t>(real(args, count, index));
}

bool flag(const jsi::Value *args, size_t count, size_t index) {
  return index < count && args[index].isBool() && args[index].getBool();
}

std::string utf8(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isString()) return {};
  return args[index].getString(rt).utf8(rt);
}

std::pair<const uint8_t *, size_t> view(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isObject()) return {nullptr, 0};
  jsi::Object object = args[index].getObject(rt);
  jsi::Value buffer = object.getProperty(rt, "buffer");
  if (!buffer.isObject() || !buffer.getObject(rt).isArrayBuffer(rt)) return {nullptr, 0};
  jsi::ArrayBuffer bytes = buffer.getObject(rt).getArrayBuffer(rt);
  auto offset = static_cast<size_t>(object.getProperty(rt, "byteOffset").getNumber());
  auto length = static_cast<size_t>(object.getProperty(rt, "byteLength").getNumber());
  return {bytes.data(rt) + offset, length};
}

facebook::hermes::IHermesDetachableBuffers &detachables(jsi::Runtime &rt) {
  auto *detachable = jsi::castInterface<facebook::hermes::IHermesDetachableBuffers>(&rt);
  if (detachable == nullptr) throw jsi::JSError(rt, "WebAssembly memory needs Hermes's IHermesDetachableBuffers");
  return *detachable;
}

jsi::Value pinned(jsi::Runtime &rt, jsi::ArrayBuffer buffer) {
  detachables(rt).setDetachable(buffer, false);
  return jsi::Value(rt, buffer);
}

jsi::Value external(jsi::Runtime &rt, uint8_t *data, size_t size) {
  if (data == nullptr || size == 0) return pinned(rt, jsi::ArrayBuffer(rt, std::make_shared<Borrowed>(nullptr, 0)));
  return pinned(rt, jsi::ArrayBuffer(rt, std::make_shared<Borrowed>(data, size)));
}

jsi::Value text(jsi::Runtime &rt, SnWasmContext *wasm) {
  size_t length = 0;
  const uint8_t *data = sn_wasm_text(wasm, &length);
  return jsi::String::createFromUtf8(rt, data, length);
}

int32_t waitAtomics(uint8_t *address, uint64_t expected, bool is64, double timeout) {
  return threadWaiters == nullptr ? -1 : threadWaiters->waitAtomics(address, expected, is64, timeout);
}

int64_t notifyAtomics(uint8_t *address, uint32_t count) {
  return threadWaiters == nullptr ? -1 : threadWaiters->notifyAtomics(address, count);
}

jsi::Object create(jsi::Runtime &rt, jsi::Function callback, bool canBlock) {
  sn_wasm_set_waiters(waitAtomics, notifyAtomics);
  auto context = std::make_shared<Context>();
  context->runtime = &rt;
  context->waiters = jsi::castInterface<facebook::hermes::IHermesSharedMemory>(&rt);
  threadWaiters = context->waiters;
  context->callback = std::move(callback);
  context->wasm = sn_wasm_new(callImport, context.get(), canBlock);
  jsi::Object host(rt);
  define(rt, host, "scratch", 0, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *, size_t) -> jsi::Value {
    size_t slots = 0;
    uint64_t *data = sn_wasm_scratch(wasm, &slots);
    return external(rt, reinterpret_cast<uint8_t *>(data), slots * sizeof(uint64_t));
  });
  define(rt, host, "text", 0, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *, size_t) { return text(rt, wasm); });
  define(rt, host, "validate", 1, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    auto [data, size] = view(rt, args, count, 0);
    return jsi::Value(sn_wasm_validate(wasm, data, size));
  });
  define(rt, host, "compile", 1, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    auto [data, size] = view(rt, args, count, 0);
    return jsi::Value(static_cast<double>(sn_wasm_compile(wasm, data, size)));
  });
  define(rt, host, "compileStart", 1, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    auto [data, size] = view(rt, args, count, 0);
    return jsi::Value(sn_wasm_compile_start(wasm, data, size));
  });
  define(rt, host, "compilePoll", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_compile_poll(wasm, count > 0 && args[0].isNumber() ? args[0].getNumber() : 0));
  });
  define(rt, host, "arrayLength", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_array_length(wasm, whole(args, count, 0)));
  });
  define(rt, host, "arrayCopy", 5, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_array_copy(wasm, whole(args, count, 0), whole(args, count, 1), whole(args, count, 2), whole(args, count, 3), flag(args, count, 4)));
  });
  define(rt, host, "describe", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_describe(wasm, whole(args, count, 0)));
  });
  define(rt, host, "instantiate", 2, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_instantiate(wasm, whole(args, count, 0), whole(args, count, 1)));
  });
  define(rt, host, "funcType", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_func_type(wasm, whole(args, count, 0)));
  });
  define(rt, host, "invoke", 2, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(sn_wasm_invoke(wasm, whole(args, count, 0), whole(args, count, 1))));
  });
  define(rt, host, "invokeSuspendable", 2, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(sn_wasm_invoke_suspendable(wasm, whole(args, count, 0), whole(args, count, 1))));
  });
  define(rt, host, "resume", 4, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(
        sn_wasm_resume(wasm, whole(args, count, 0), whole(args, count, 1), whole(args, count, 2), whole(args, count, 3))));
  });
  define(rt, host, "release", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    sn_wasm_release(wasm, whole(args, count, 0));
    return jsi::Value::undefined();
  });
  define(rt, host, "released", 0, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *, size_t) {
    std::vector<uint32_t> ids(256);
    size_t found = sn_wasm_released(wasm, ids.data(), ids.size());
    jsi::Array list(rt, found);
    for (size_t index = 0; index < found; index++) list.setValueAtIndex(rt, index, static_cast<double>(ids[index]));
    return list;
  });
  define(rt, host, "memoryNew", 4, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(sn_wasm_memory_new(wasm, real(args, count, 0), real(args, count, 1),
                                                             flag(args, count, 2), flag(args, count, 3))));
  });
  define(rt, host, "memoryBuffer", 1, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    uint32_t memory = whole(args, count, 0);
    size_t length = 0;
    uint8_t *data = sn_wasm_memory_data(wasm, memory, &length);
    void *owner = sn_wasm_memory_owner(wasm, memory);
    if (owner == nullptr) return external(rt, data, length);
    auto *shared = jsi::castInterface<facebook::hermes::IHermesSharedMemory>(&rt);
    if (shared == nullptr) {
      sn_wasm_owner_free(owner);
      throw jsi::JSError(rt, "shared memory needs Hermes's IHermesSharedMemory");
    }
    return jsi::Value(rt, shared->createSharedArrayBuffer(data, length, [owner] { sn_wasm_owner_free(owner); }));
  });
  define(rt, host, "memoryResizable", 1, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    uint32_t memory = whole(args, count, 0);
    SnWasmRegion region{};
    if (!sn_wasm_memory_region(wasm, memory, &region)) return jsi::Value::null();
    auto *resizable = jsi::castInterface<facebook::hermes::IHermesResizableBuffers>(&rt);
    if (resizable == nullptr) {
      sn_wasm_region_free(region.owner);
      throw jsi::JSError(rt, "resizable buffers need Hermes's IHermesResizableBuffers");
    }
    const void *owner = region.owner;
    std::shared_ptr<std::atomic<uint32_t>> length(
        reinterpret_cast<std::atomic<uint32_t> *>(const_cast<uint32_t *>(region.length)),
        [owner](std::atomic<uint32_t> *) { sn_wasm_region_free(owner); });
    void *shared = sn_wasm_memory_owner(wasm, memory);
    if (shared != nullptr)
      return jsi::Value(
          rt, resizable->createGrowableSharedArrayBuffer(
                  region.data, region.maximum, std::move(length),
                  [shared](size_t size) { return sn_wasm_shared_resize(shared, static_cast<double>(size)); },
                  [shared] { sn_wasm_owner_free(shared); }));
    return pinned(rt, resizable->createResizableArrayBuffer(
                          region.data, region.maximum, std::move(length),
                          [wasm, memory](size_t size) {
                            return sn_wasm_memory_resize(wasm, memory, static_cast<double>(size));
                          },
                          [] {}));
  });
  define(rt, host, "detach", 1, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    if (count > 0 && args[0].isObject() && args[0].getObject(rt).isArrayBuffer(rt))
      detachables(rt).detach(args[0].getObject(rt).getArrayBuffer(rt));
    return jsi::Value(true);
  });
  define(rt, host, "isDetachable", 1, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    if (count == 0 || !args[0].isObject() || !args[0].getObject(rt).isArrayBuffer(rt)) return jsi::Value(true);
    return jsi::Value(detachables(rt).isDetachable(args[0].getObject(rt).getArrayBuffer(rt)));
  });
  define(rt, host, "customSections", 2, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    std::string name = utf8(rt, args, count, 1);
    return jsi::Value(
        sn_wasm_custom_sections(wasm, whole(args, count, 0), reinterpret_cast<const uint8_t *>(name.data()), name.size()));
  });
  define(rt, host, "share", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_share(wasm, whole(args, count, 0)));
  });
  define(rt, host, "adopt", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(sn_wasm_adopt(wasm, real(args, count, 0))));
  });
  define(rt, host, "memoryGrow", 2, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_memory_grow(wasm, whole(args, count, 0), real(args, count, 1)));
  });
  define(rt, host, "memoryType", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_memory_type(wasm, whole(args, count, 0)));
  });
  define(rt, host, "jsTag", 0, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *, size_t) {
    return jsi::Value(static_cast<double>(sn_wasm_js_tag(wasm)));
  });
  define(rt, host, "tagNew", 1, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    std::string params = utf8(rt, args, count, 0);
    return jsi::Value(static_cast<double>(
        sn_wasm_tag_new(wasm, reinterpret_cast<const uint8_t *>(params.data()), params.size())));
  });
  define(rt, host, "tagType", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_tag_type(wasm, whole(args, count, 0)));
  });
  define(rt, host, "exceptionNew", 2, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(sn_wasm_exception_new(wasm, whole(args, count, 0), whole(args, count, 1))));
  });
  define(rt, host, "exceptionTag", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(sn_wasm_exception_tag(wasm, whole(args, count, 0))));
  });
  define(rt, host, "exceptionGet", 3, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(
        sn_wasm_exception_get(wasm, whole(args, count, 0), whole(args, count, 1), whole(args, count, 2))));
  });
  define(rt, host, "globalNew", 3, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    std::string type = utf8(rt, args, count, 0);
    return jsi::Value(static_cast<double>(sn_wasm_global_new(wasm, reinterpret_cast<const uint8_t *>(type.data()),
                                                             type.size(), flag(args, count, 1),
                                                             whole(args, count, 2))));
  });
  define(rt, host, "globalType", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_global_type(wasm, whole(args, count, 0)));
  });
  define(rt, host, "globalGet", 2, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(sn_wasm_global_get(wasm, whole(args, count, 0), whole(args, count, 1))));
  });
  define(rt, host, "globalSet", 2, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(sn_wasm_global_set(wasm, whole(args, count, 0), whole(args, count, 1))));
  });
  define(rt, host, "tableNew", 5, [context, wasm = context->wasm](jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    std::string element = utf8(rt, args, count, 0);
    return jsi::Value(static_cast<double>(
        sn_wasm_table_new(wasm, reinterpret_cast<const uint8_t *>(element.data()), element.size(),
                          real(args, count, 1), real(args, count, 2), flag(args, count, 3), whole(args, count, 4))));
  });
  define(rt, host, "tableType", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_table_type(wasm, whole(args, count, 0)));
  });
  define(rt, host, "tableSize", 1, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_table_size(wasm, whole(args, count, 0)));
  });
  define(rt, host, "tableGet", 3, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(
        sn_wasm_table_get(wasm, whole(args, count, 0), real(args, count, 1), whole(args, count, 2))));
  });
  define(rt, host, "tableSet", 3, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(
        sn_wasm_table_set(wasm, whole(args, count, 0), real(args, count, 1), whole(args, count, 2))));
  });
  define(rt, host, "tableGrow", 3, [context, wasm = context->wasm](jsi::Runtime &, const jsi::Value *args, size_t count) {
    return jsi::Value(sn_wasm_table_grow(wasm, whole(args, count, 0), real(args, count, 1), whole(args, count, 2)));
  });
  return host;
}

}

extern "C" __attribute__((visibility("default"))) void sn_unit_install(void *runtime, void *result) {
  auto &rt = *static_cast<jsi::Runtime *>(runtime);
  jsi::Object factory(rt);
  define(rt, factory, "create", 1, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {
    if (count < 1 || !args[0].isObject() || !args[0].getObject(rt).isFunction(rt))
      throw jsi::JSError(rt, "expected an import callback");
    return create(rt, args[0].getObject(rt).getFunction(rt), count < 2 || args[1].getBool());
  });
  *static_cast<jsi::Value *>(result) = std::move(factory);
}

extern "C" __attribute__((visibility("default"))) void sn_unit_set_cache_directory(const char *directory) {
  sn_wasm_set_cache_directory((std::string(directory) + "/wasm").c_str());
}
