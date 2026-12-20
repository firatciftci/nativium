#pragma once

#include <dlfcn.h>
#include <jsi/jsi.h>

#include <atomic>
#include <cstdint>
#include <deque>
#include <functional>
#include <mutex>
#include <set>
#include <string>
#include <tuple>
#include <utility>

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

class RuntimeOwner {
 public:
  explicit RuntimeOwner(void (*release)(uint32_t)) : id(next()), release_(release) {}
  RuntimeOwner(const RuntimeOwner &) = delete;
  RuntimeOwner &operator=(const RuntimeOwner &) = delete;
  ~RuntimeOwner() { release_(id); }

  const uint32_t id;

 private:
  static uint32_t next() {
    static std::atomic<uint32_t> counter{0};
    return ++counter;
  }

  void (*release_)(uint32_t);
};

using UnitTask = void (*)(void *runtime, void *data);
using UnitPost = void (*)(void *context, UnitTask task, void *data);

class UnitQueue {
 public:
  explicit UnitQueue(std::function<void()> wake) : wake_(std::move(wake)) {}

  void post(UnitTask task, void *data) {
    bool isFirst = false;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (!closed_) {
        isFirst = tasks_.empty();
        tasks_.emplace_back(task, data);
        task = nullptr;
      }
    }
    if (task != nullptr) task(nullptr, data);
    else if (isFirst) wake_();
  }

  bool next(UnitTask &task, void *&data) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (closed_ || tasks_.empty()) return false;
    std::tie(task, data) = tasks_.front();
    tasks_.pop_front();
    return true;
  }

  template <typename Enter>
  void drain(Enter &&enter) {
    UnitTask task = nullptr;
    void *data = nullptr;
    while (next(task, data)) enter([task, data](facebook::jsi::Runtime &rt) { task(&rt, data); });
  }

  void close() {
    std::deque<std::pair<UnitTask, void *>> dropped;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      closed_ = true;
      dropped.swap(tasks_);
    }
    for (auto &[task, data] : dropped) task(nullptr, data);
  }

  static void forward(void *context, UnitTask task, void *data) { static_cast<UnitQueue *>(context)->post(task, data); }

 private:
  std::function<void()> wake_;
  std::mutex mutex_;
  std::deque<std::pair<UnitTask, void *>> tasks_;
  bool closed_ = false;
};

inline std::string &unitCacheDirectory() {
  static std::string directory;
  return directory;
}

inline void *&unitJavaVM() {
  static void *vm = nullptr;
  return vm;
}

inline void installUnit(facebook::jsi::Runtime &rt, facebook::jsi::Object &host, const char *name, std::string library,
                        UnitQueue *queue = nullptr, const void *tracks = nullptr) {
  namespace jsi = facebook::jsi;
  host.setProperty(
      rt, name,
      jsi::Function::createFromHostFunction(
          rt, jsi::PropNameID::forAscii(rt, name), 0,
          [library = std::move(library), queue, tracks](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) {
            void *handle = dlopen(library.c_str(), RTLD_NOW | RTLD_LOCAL);
            if (handle == nullptr) return jsi::Value::null();
            auto install = reinterpret_cast<void (*)(void *, void *)>(dlsym(handle, "sn_unit_install"));
            if (install == nullptr) return jsi::Value::null();
            {
              std::lock_guard<std::mutex> lock(unitMutex());
              unitHandles().insert(handle);
            }
            auto setPost = reinterpret_cast<void (*)(void *, UnitPost, void *)>(dlsym(handle, "sn_unit_set_post"));
            if (setPost != nullptr && queue != nullptr) setPost(&rt, &UnitQueue::forward, queue);
            auto setTracks = reinterpret_cast<void (*)(const void *)>(dlsym(handle, "sn_unit_set_tracks"));
            if (setTracks != nullptr && tracks != nullptr) setTracks(tracks);
            auto setCache = reinterpret_cast<void (*)(const char *)>(dlsym(handle, "sn_unit_set_cache_directory"));
            if (setCache != nullptr && !unitCacheDirectory().empty()) setCache(unitCacheDirectory().c_str());
            auto setJavaVM = reinterpret_cast<void (*)(void *)>(dlsym(handle, "sn_unit_set_java_vm"));
            if (setJavaVM != nullptr && unitJavaVM() != nullptr) setJavaVM(unitJavaVM());
            jsi::Value result = jsi::Value::null();
            install(&rt, &result);
            return result;
          }));
}

}
