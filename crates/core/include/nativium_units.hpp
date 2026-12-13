#pragma once

#include <dlfcn.h>
#include <jsi/jsi.h>

#include <cstdint>
#include <mutex>
#include <set>
#include <string>

namespace nativium {

inline std::mutex &unitMutex() {
  static std::mutex mutex;
  return mutex;
}

inline std::set<void *> &unitHandles() {
  static std::set<void *> handles;
  return handles;
}

inline void setUnitWindow(uint32_t canvas, void *window) {
  std::set<void *> handles;
  {
    std::lock_guard<std::mutex> lock(unitMutex());
    handles = unitHandles();
  }
  for (void *handle : handles) {
    auto set = reinterpret_cast<void (*)(uint32_t, void *)>(dlsym(handle, "sn_unit_set_window"));
    if (set != nullptr) set(canvas, window);
  }
}

inline void installUnit(facebook::jsi::Runtime &rt, facebook::jsi::Object &host, const char *name, std::string library) {
  namespace jsi = facebook::jsi;
  host.setProperty(
      rt, name,
      jsi::Function::createFromHostFunction(
          rt, jsi::PropNameID::forAscii(rt, name), 0,
          [library = std::move(library)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) {
            void *handle = dlopen(library.c_str(), RTLD_NOW | RTLD_LOCAL);
            if (handle == nullptr) return jsi::Value::null();
            auto install = reinterpret_cast<void (*)(void *, void *)>(dlsym(handle, "sn_unit_install"));
            if (install == nullptr) return jsi::Value::null();
            {
              std::lock_guard<std::mutex> lock(unitMutex());
              unitHandles().insert(handle);
            }
            jsi::Value result = jsi::Value::null();
            install(&rt, &result);
            return result;
          }));
}

}
