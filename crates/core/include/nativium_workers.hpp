#pragma once

#include <hermes/hermes.h>
#include <jsi/jsi.h>
#include <jsi/instrumentation.h>
#include <pthread.h>

#if __has_include(<NativiumCore/nativium.h>)
#include <NativiumCore/nativium.h>
#else
#include <nativium.h>
#endif

#include "nativium_subtle.hpp"
#include "nativium_units.hpp"

#include <fcntl.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cctype>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <utility>
#include <vector>

namespace nativium {

inline std::unique_ptr<facebook::hermes::HermesRuntime> makeRuntime(bool isWorker = false, bool isMemoryLimited = false) {
  auto gc = ::hermes::vm::GCConfig::Builder();
  if (isMemoryLimited) gc.withInitHeapSize(4 << 20).withAllocInYoung(false);
  auto runtime = facebook::hermes::makeHermesRuntime(::hermes::vm::RuntimeConfig::Builder()
                                                 .withGCConfig(gc.build())
                                                 .withMicrotaskQueue(true)
                                                 .withES6BlockScoping(true)
                                                 .withEnableTDZ(true)
                                                 .withEnableAsyncGenerators(true)
                                                 .withGlobalLexicalScope(true)
                                                 .withSettableGlobalPrototype(true)
                                                 .withEnableHermesInternalTestMethods(true)
                                                 .build());
  auto *memory = facebook::jsi::castInterface<facebook::hermes::IHermesSharedMemory>(runtime.get());
  if (memory != nullptr) memory->setAgentCanBlock(isWorker);
  return runtime;
}

class HealthWatch {
 public:
  static void start(const std::string &directory, void (*ping)(), bool isSampled) {
    static std::once_flag once;
    std::call_once(once, [&] {
      std::string marker = directory + "/oom";
      if (marker.size() < sizeof(oomMarker_)) std::memcpy(oomMarker_, marker.c_str(), marker.size() + 1);
      auto *root = facebook::jsi::castInterface<facebook::hermes::IHermesRootAPI>(facebook::hermes::makeHermesRootAPI());
      if (root != nullptr) root->setFatalHandler(fatal);
      auto *watch = new HealthWatch(directory + "/hang.json", ping, isSampled && root != nullptr);
      instance_ = watch;
      std::thread([watch] { watch->run(); }).detach();
    });
  }

  static void answer() {
    if (instance_ != nullptr) instance_->answered_ = true;
  }

 private:
  static constexpr auto TICK = std::chrono::milliseconds(500);
  static constexpr auto THRESHOLD = std::chrono::seconds(2);
  static constexpr auto SAMPLING = std::chrono::milliseconds(50);
  static constexpr double SAMPLING_HZ = 1000;

  inline static char oomMarker_[1024] = {};
  inline static HealthWatch *instance_ = nullptr;

  HealthWatch(std::string file, void (*ping)(), bool isSampled) : file_(std::move(file)), ping_(ping), isSampled_(isSampled) {}

  static void fatal(const std::string &message) {
    if (message.rfind("OOM", 0) == 0 && oomMarker_[0] != 0) {
      int descriptor = open(oomMarker_, O_WRONLY | O_CREAT | O_TRUNC, 0600);
      if (descriptor >= 0) {
        ssize_t written = write(descriptor, message.data(), message.size());
        (void)written;
        close(descriptor);
      }
    }
    abort();
  }

  void run() {
    pthread_setname_np(
#ifndef __APPLE__
        pthread_self(),
#endif
        "nativium.health");
    auto last = std::chrono::steady_clock::now();
    auto sent = last;
    bool isWaiting = false;
    bool isHung = false;
    for (;;) {
      std::this_thread::sleep_for(TICK);
      auto now = std::chrono::steady_clock::now();
      bool wasSuspended = now - last > TICK * 4;
      last = now;
      if (isWaiting && answered_.exchange(false)) {
        isWaiting = false;
        if (isHung) unlink(file_.c_str());
        isHung = false;
      }
      if (wasSuspended) isWaiting = false;
      if (!isWaiting) {
        isWaiting = true;
        sent = now;
        ping_();
      } else if (!isHung && now - sent >= THRESHOLD) {
        isHung = true;
        record(isSampled_ ? sample() : "");
      }
    }
  }

  void record(const std::string &trace) {
    std::string partial = file_ + ".partial";
    int descriptor = open(partial.c_str(), O_WRONLY | O_CREAT | O_TRUNC, 0600);
    if (descriptor < 0) return;
    ssize_t written = write(descriptor, trace.data(), trace.size());
    close(descriptor);
    if (written == static_cast<ssize_t>(trace.size())) rename(partial.c_str(), file_.c_str());
  }

  static std::string sample() {
    auto *root = facebook::jsi::castInterface<facebook::hermes::IHermesRootAPI>(facebook::hermes::makeHermesRootAPI());
    root->enableSamplingProfiler(SAMPLING_HZ);
    std::this_thread::sleep_for(SAMPLING);
    root->disableSamplingProfiler();
    std::ostringstream out;
    root->dumpSampledTraceToStream(out);
    return out.str();
  }

  std::string file_;
  void (*ping_)();
  bool isSampled_;
  std::atomic<bool> answered_{false};
};

enum class LogLevel { Log, Info, Debug, Warn, Error };

struct SyncRequest {
  std::string method;
  std::string url;
  std::vector<std::pair<std::string, std::string>> headers;
  std::optional<std::vector<uint8_t>> body;
  double timeout = 0;
  bool credentials = true;
};

struct SyncReply {
  std::string json;
  std::vector<uint8_t> body;
};

using SyncTransport = std::function<SyncReply(const SyncRequest &request)>;

struct NativeOutcome {
  enum class Kind : uint8_t { Void, Number, Bool, String, Bytes, Error };
  Kind kind = Kind::Void;
  double number = 0;
  std::string text;
  std::string message;
  std::vector<uint8_t> bytes;
};

namespace detail {
class Scratch;
}

class WorkerNative {
 public:
  virtual ~WorkerNative() = default;
  virtual facebook::jsi::Value bind(facebook::jsi::Runtime &rt, const facebook::jsi::Value *args) = 0;
  virtual facebook::jsi::Value call(facebook::jsi::Runtime &rt, const facebook::jsi::Value *args, size_t count) = 0;
  virtual void observe(facebook::jsi::Runtime &rt, uint32_t slot, bool active, double object) = 0;
  virtual double control(facebook::jsi::Runtime &rt, double target, int op) = 0;
  virtual void scratch(facebook::jsi::Runtime &rt, const std::shared_ptr<detail::Scratch> &scratch) = 0;
  virtual void release() {}
};

class WorkerPort;

struct WorkerPlatform {
  std::string name;
  std::function<std::shared_ptr<const facebook::jsi::Buffer>(const std::string &url, std::string &redirect)> fetch;
  bool isMemoryLimited = false;
  SyncTransport request;
  std::function<void(LogLevel level, const std::string &message)> log;
  std::function<bool(uint8_t *bytes, size_t length)> random;
  SubtlePlatform subtle;
  std::function<std::u16string(const std::string &kind, const std::string &tag, const std::string &request)> intlData;
  std::function<void(const std::function<void()> &body)> aroundThread;
  std::function<std::unique_ptr<WorkerNative>(std::shared_ptr<WorkerPort> port)> native;
  std::function<void(facebook::jsi::Runtime &rt, facebook::jsi::Object &host, std::shared_ptr<WorkerPort> port)> extend;
  std::vector<std::pair<std::string, std::string>> units;
};

namespace detail {

namespace jsi = facebook::jsi;

class Bytes final : public jsi::Buffer {
 public:
  explicit Bytes(std::vector<uint8_t> bytes) : bytes_(std::move(bytes)) {}
  size_t size() const override { return bytes_.size(); }
  const uint8_t *data() const override { return bytes_.data(); }

 private:
  std::vector<uint8_t> bytes_;
};

inline jsi::Function function(jsi::Runtime &rt, const char *name, unsigned params, jsi::HostFunctionType body) {
  return jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), params, std::move(body));
}

inline jsi::JSError arityError(jsi::Runtime &rt, const std::string &name, unsigned params, size_t count) {
  std::string message = "Failed to execute '" + name + "' on 'host': " + std::to_string(params) +
                        (params == 1 ? " argument" : " arguments") + " required, but only " + std::to_string(count) +
                        " present.";
  jsi::Value error = rt.global().getPropertyAsFunction(rt, "TypeError").callAsConstructor(rt, jsi::String::createFromUtf8(rt, message));
  return jsi::JSError(rt, std::move(error));
}

inline jsi::Function hostFunction(jsi::Runtime &rt, const char *name, unsigned params, jsi::HostFunctionType body) {
  return function(rt, name, params,
                  [label = std::string(name), params, body = std::move(body)](jsi::Runtime &rt, const jsi::Value &self,
                                                                               const jsi::Value *args, size_t count) {
                    if (count < params) throw arityError(rt, label, params, count);
                    return body(rt, self, args, count);
                  });
}

inline jsi::Value arrayBuffer(jsi::Runtime &rt, const uint8_t *bytes, size_t length) {
  jsi::Object object =
      rt.global().getPropertyAsFunction(rt, "ArrayBuffer").callAsConstructor(rt, static_cast<double>(length)).asObject(rt);
  jsi::ArrayBuffer buffer = object.getArrayBuffer(rt);
  if (length > 0) std::copy(bytes, bytes + length, buffer.data(rt));
  return jsi::Value(rt, buffer);
}

template <typename... Args>
jsi::Value callHost(jsi::Runtime &rt, const char *name, Args &&...args) {
  jsi::Value host = rt.global().getProperty(rt, "__nativium");
  if (!host.isObject()) return jsi::Value::undefined();
  jsi::Value paused = host.getObject(rt).getProperty(rt, "paused");
  jsi::Value found = (paused.isObject() ? paused : host).getObject(rt).getProperty(rt, name);
  if (!found.isObject() || !found.getObject(rt).isFunction(rt)) return jsi::Value::undefined();
  return found.getObject(rt).getFunction(rt).call(rt, std::forward<Args>(args)...);
}

class Scratch final : public jsi::MutableBuffer {
 public:
  explicit Scratch(size_t size) : bytes_(size) {}
  size_t size() const override { return bytes_.size(); }
  uint8_t *data() override { return bytes_.data(); }

 private:
  std::vector<uint8_t> bytes_;
};

class HeldBuffers final {
 public:
  struct Bytes {
    uint8_t *data = nullptr;
    size_t length = 0;
  };

  explicit HeldBuffers(jsi::Runtime &rt) : rt_(rt) {}
  HeldBuffers(const HeldBuffers &) = delete;
  HeldBuffers &operator=(const HeldBuffers &) = delete;
  ~HeldBuffers() {
    for (const auto &buffer : held_) detachables_->setDetachable(buffer, true);
  }

  std::optional<Bytes> hold(const jsi::Object &object) {
    if (object.isArrayBuffer(rt_)) {
      jsi::ArrayBuffer buffer = object.getArrayBuffer(rt_);
      size_t length = buffer.size(rt_);
      return hold(std::move(buffer), 0, length);
    }
    jsi::Value inner = object.getProperty(rt_, "buffer");
    if (!inner.isObject() || !inner.getObject(rt_).isArrayBuffer(rt_)) return std::nullopt;
    auto offset = static_cast<size_t>(object.getProperty(rt_, "byteOffset").asNumber());
    auto length = static_cast<size_t>(object.getProperty(rt_, "byteLength").asNumber());
    return hold(inner.getObject(rt_).getArrayBuffer(rt_), offset, length);
  }

 private:
  Bytes hold(jsi::ArrayBuffer buffer, size_t offset, size_t length) {
    if (length == 0) return {};
    if (offset > buffer.size(rt_) || length > buffer.size(rt_) - offset)
      throw jsi::JSError(rt_, "a buffer argument reaches past the end of its ArrayBuffer");
    uint8_t *data = buffer.data(rt_) + offset;
    if (detachables_ == nullptr) detachables_ = jsi::castInterface<facebook::hermes::IHermesDetachableBuffers>(&rt_);
    jsi::Value resizable = buffer.getProperty(rt_, "resizable");
    if (detachables_ == nullptr || !detachables_->isDetachable(buffer) || (resizable.isBool() && resizable.getBool()))
      return {copies_.emplace_back(data, data + length).data(), length};
    detachables_->setDetachable(buffer, false);
    held_.push_back(std::move(buffer));
    return {data, length};
  }

  jsi::Runtime &rt_;
  facebook::hermes::IHermesDetachableBuffers *detachables_ = nullptr;
  std::vector<jsi::ArrayBuffer> held_;
  std::deque<std::vector<uint8_t>> copies_;
};

inline jsi::Value outcomeValue(jsi::Runtime &rt, const NativeOutcome &outcome) {
  switch (outcome.kind) {
    case NativeOutcome::Kind::Number:
      return jsi::Value(outcome.number);
    case NativeOutcome::Kind::Bool:
      return jsi::Value(outcome.number != 0);
    case NativeOutcome::Kind::String:
    case NativeOutcome::Kind::Error:
      return jsi::String::createFromUtf8(rt, outcome.text);
    case NativeOutcome::Kind::Bytes:
      return arrayBuffer(rt, outcome.bytes.data(), outcome.bytes.size());
    default:
      return jsi::Value::undefined();
  }
}

[[noreturn]] inline void moduleError(jsi::Runtime &rt, const std::string &name, double code) {
  std::string message = code == -2 ? "the app was built from an older spec of the native module " + name + "; rebuild the app"
                                   : "this app links no native module named " + name;
  throw jsi::JSError(rt, callHost(rt, "nativeError", jsi::String::createFromAscii(rt, "NotSupportedError"),
                                  jsi::String::createFromUtf8(rt, message)));
}

inline uint32_t id(const jsi::Value &value) {
  return value.isNumber() ? static_cast<uint32_t>(value.getNumber()) : 0;
}

inline SnStr str(const std::string &text) { return {reinterpret_cast<const uint8_t *>(text.data()), text.size()}; }

inline int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

inline int base64Digit(uint8_t c) {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  if (c == '+') return 62;
  if (c == '/') return 63;
  return -1;
}

inline std::optional<std::vector<uint8_t>> dataBytes(const std::string &url) {
  if (url.rfind("data:", 0) != 0) return std::nullopt;
  size_t comma = url.find(',');
  if (comma == std::string::npos) return std::nullopt;
  std::string meta = url.substr(5, comma - 5);
  meta.erase(std::remove(meta.begin(), meta.end(), ' '), meta.end());
  std::transform(meta.begin(), meta.end(), meta.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  size_t end = url.find('#', comma);
  std::vector<uint8_t> decoded;
  for (size_t index = comma + 1; index < std::min(end, url.size()); ++index) {
    char c = url[index];
    if (c == '%' && index + 2 < url.size() && hexDigit(url[index + 1]) >= 0 && hexDigit(url[index + 2]) >= 0) {
      decoded.push_back(static_cast<uint8_t>(hexDigit(url[index + 1]) * 16 + hexDigit(url[index + 2])));
      index += 2;
    } else {
      decoded.push_back(static_cast<uint8_t>(c));
    }
  }
  if (meta.size() < 7 || meta.compare(meta.size() - 7, 7, ";base64") != 0) return decoded;
  std::vector<uint8_t> bytes;
  uint32_t bits = 0;
  int count = 0;
  for (uint8_t c : decoded) {
    if (c == '=' || c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f') continue;
    int digit = base64Digit(c);
    if (digit < 0) return std::nullopt;
    bits = (bits << 6) | static_cast<uint32_t>(digit);
    count += 6;
    if (count >= 8) {
      count -= 8;
      bytes.push_back(static_cast<uint8_t>((bits >> count) & 0xff));
    }
  }
  return bytes;
}

inline std::optional<std::vector<uint8_t>> blobBytes(const std::string &url) {
  SnBlob blob{};
  if (url.rfind("blob:", 0) != 0 || !sn_blobs_read(str(url), &blob)) return std::nullopt;
  return std::vector<uint8_t>(blob.data.ptr, blob.data.ptr + blob.data.len);
}

}

inline facebook::jsi::Function requestSync(facebook::jsi::Runtime &rt, SyncTransport transport) {
  namespace jsi = facebook::jsi;
  return detail::hostFunction(rt, "requestSync", 6, [transport = std::move(transport)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 3) throw jsi::JSError(rt, "requestSync takes a method, a URL, and headers");
    SyncRequest request;
    request.method = args[0].asString(rt).utf8(rt);
    request.url = args[1].asString(rt).utf8(rt);
    jsi::Array headers = args[2].asObject(rt).asArray(rt);
    for (size_t i = 0, size = headers.size(rt); i < size; i++) {
      jsi::Array pair = headers.getValueAtIndex(rt, i).asObject(rt).asArray(rt);
      request.headers.emplace_back(pair.getValueAtIndex(rt, 0).asString(rt).utf8(rt), pair.getValueAtIndex(rt, 1).asString(rt).utf8(rt));
    }
    if (count >= 4 && args[3].isObject() && args[3].getObject(rt).isArrayBuffer(rt)) {
      jsi::ArrayBuffer buffer = args[3].getObject(rt).getArrayBuffer(rt);
      request.body = std::vector<uint8_t>(buffer.data(rt), buffer.data(rt) + buffer.size(rt));
    }
    request.timeout = count >= 5 && args[4].isNumber() ? args[4].getNumber() : 0;
    request.credentials = count < 6 || !args[5].isBool() || args[5].getBool();
    SyncReply reply = transport(request);
    jsi::Array out(rt, 2);
    out.setValueAtIndex(rt, 0, jsi::String::createFromUtf8(rt, reply.json));
    out.setValueAtIndex(rt, 1, detail::arrayBuffer(rt, reply.body.data(), reply.body.size()));
    return out;
  });
}

class WorkerPort {
 public:
  using Task = std::function<void(facebook::jsi::Runtime &)>;

  void settle(double call, NativeOutcome outcome) {
    post([call, outcome = std::move(outcome)](facebook::jsi::Runtime &rt) {
      namespace jsi = facebook::jsi;
      if (outcome.kind == NativeOutcome::Kind::Error)
        detail::callHost(rt, "nativeSettle", call, false, jsi::String::createFromUtf8(rt, outcome.text),
                         jsi::String::createFromUtf8(rt, outcome.message));
      else
        detail::callHost(rt, "nativeSettle", call, true, detail::outcomeValue(rt, outcome));
    });
  }

  void stream(double id, int state, NativeOutcome outcome) {
    post([id, state, outcome = std::move(outcome)](facebook::jsi::Runtime &rt) {
      namespace jsi = facebook::jsi;
      if (outcome.kind == NativeOutcome::Kind::Error)
        detail::callHost(rt, "nativeStream", id, 2, jsi::String::createFromUtf8(rt, outcome.text),
                         jsi::String::createFromUtf8(rt, outcome.message));
      else
        detail::callHost(rt, "nativeStream", id, state, detail::outcomeValue(rt, outcome));
    });
  }

  void post(Task task) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (post_) post_(std::move(task));
  }

  std::optional<std::vector<uint8_t>> emit(uint32_t slot, double object, const uint8_t *bytes, size_t length) {
    if (std::this_thread::get_id() == thread_ && runtime_ != nullptr) {
      if (!runRaised(*runtime_, sourceOf(slot, object))) return std::nullopt;
      return emitHere(*runtime_, slot, object, bytes, length);
    }
    auto event = std::make_shared<Raised>(Raised{slot, object, std::nullopt, 0});
    if (bytes != nullptr) event->data.emplace(bytes, bytes + length);
    std::lock_guard<std::mutex> lock(mutex_);
    if (!post_) return std::nullopt;
    Source source = sourceOf(slot, object);
    event->number = ++lastRaised_;
    raised_[source].push_back(event);
    post_([this, source, event](facebook::jsi::Runtime &rt) {
      if (take(source, event->number) != nullptr) emitRaised(rt, *event);
    });
    return std::nullopt;
  }

 private:
  friend class Worker;

  struct Raised {
    uint32_t slot;
    double object;
    std::optional<std::vector<uint8_t>> data;
    uint64_t number;
  };
  using Source = std::pair<uint32_t, double>;

  Source sourceOf(uint32_t slot, double object) const {
    auto next = bases_.upper_bound(slot);
    return {next == bases_.begin() ? 0 : *std::prev(next), object};
  }

  std::shared_ptr<Raised> take(const Source &source, uint64_t last) {
    std::lock_guard<std::mutex> lock(mutex_);
    auto found = raised_.find(source);
    if (found == raised_.end() || found->second.front()->number > last) return nullptr;
    std::shared_ptr<Raised> event = std::move(found->second.front());
    found->second.pop_front();
    if (found->second.empty()) raised_.erase(found);
    return event;
  }

  bool runRaised(facebook::jsi::Runtime &rt, const Source &source) {
    uint64_t last;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (raised_.count(source) == 0) return true;
      last = lastRaised_;
    }
    while (!isStopping_()) {
      auto event = take(source, last);
      if (event == nullptr) return true;
      emitRaised(rt, *event);
    }
    return false;
  }

  void emitRaised(facebook::jsi::Runtime &rt, const Raised &event) {
    emitHere(rt, event.slot, event.object, event.data ? event.data->data() : nullptr, event.data ? event.data->size() : 0);
  }

  std::optional<std::vector<uint8_t>> emitHere(facebook::jsi::Runtime &rt, uint32_t slot, double object,
                                               const uint8_t *bytes, size_t length) {
    namespace jsi = facebook::jsi;
    try {
      jsi::Value data = bytes == nullptr ? jsi::Value::null() : detail::arrayBuffer(rt, bytes, length);
      jsi::Value result = detail::callHost(rt, "nativeEmit", static_cast<double>(slot), std::move(data), object);
      if (!result.isNumber() || scratch_ == nullptr) return std::nullopt;
      size_t size = std::min(static_cast<size_t>(result.getNumber()), scratch_->size());
      return std::vector<uint8_t>(scratch_->data(), scratch_->data() + size);
    } catch (const jsi::JSError &error) {
      if (isStopping_()) return std::nullopt;
      try {
        detail::callHost(rt, "uncaught", jsi::Value(rt, error.value()));
      } catch (const jsi::JSIException &) {
        isStopping_();
      }
    } catch (const jsi::JSIException &) {
      isStopping_();
    }
    return std::nullopt;
  }

  void detach() {
    std::lock_guard<std::mutex> lock(mutex_);
    post_ = nullptr;
    raised_.clear();
  }

  std::mutex mutex_;
  std::function<void(Task)> post_;
  std::function<bool()> isStopping_;
  std::map<Source, std::deque<std::shared_ptr<Raised>>> raised_;
  uint64_t lastRaised_ = 0;
  std::set<uint32_t> bases_;
  std::thread::id thread_;
  facebook::jsi::Runtime *runtime_ = nullptr;
  std::shared_ptr<detail::Scratch> scratch_;
};

class Worker;

class Workers {
 public:
  Workers(std::shared_ptr<const WorkerPlatform> platform, uint32_t runtime, SnCore *core = nullptr)
      : platform_(std::move(platform)), runtime_(runtime), core_(core) {}
  Workers(const Workers &) = delete;
  Workers &operator=(const Workers &) = delete;
  ~Workers() { terminateAll(); }

  uint32_t runtime() const { return runtime_; }

  void install(facebook::jsi::Runtime &rt, facebook::jsi::Object &host);
  bool deliver(facebook::jsi::Runtime &rt);
  void purge();
  void terminateAll();

 private:
  std::shared_ptr<const WorkerPlatform> platform_;
  uint32_t runtime_;
  SnCore *core_;
  std::unordered_map<uint32_t, std::shared_ptr<Worker>> workers_;
  uint32_t next_ = 0;
};

class Worker {
 public:
  static std::shared_ptr<Worker> start(std::shared_ptr<const WorkerPlatform> platform, uint32_t parent, uint32_t port,
                                       std::string options) {
    std::shared_ptr<Worker> worker(new Worker(std::move(platform), std::move(options)));
    worker->runtime_ = sn_ports_attach(&Worker::wake, worker.get(), parent);
    sn_ports_transfer(parent, port, worker->runtime_);
    auto *keep = new std::shared_ptr<Worker>(worker);
    pthread_attr_t attributes;
    pthread_attr_init(&attributes);
    pthread_attr_setstacksize(&attributes, 8 << 20);
    pthread_attr_setdetachstate(&attributes, PTHREAD_CREATE_DETACHED);
    pthread_t thread;
    if (pthread_create(&thread, &attributes, &Worker::main, keep) != 0) {
      delete keep;
      sn_ports_detach(worker->runtime_);
    }
    pthread_attr_destroy(&attributes);
    return worker;
  }

  void terminate() {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      stopping_ = true;
      terminated_ = true;
      if (active_ != nullptr) active_->asyncTriggerTimeout();
    }
    wakeup_.notify_all();
    sn_ports_detach(runtime_);
    std::lock_guard<std::mutex> lock(nativeLock_);
    if (native_ != nullptr) native_->release();
  }

  void purge() {
    post([this](facebook::jsi::Runtime &rt) {
      rt.instrumentation().collectGarbage("memory pressure");
      if (children_ != nullptr) children_->purge();
    });
  }

 private:
  using Clock = std::chrono::steady_clock;

  struct Timer {
    std::shared_ptr<facebook::jsi::Function> callback;
    std::shared_ptr<std::vector<facebook::jsi::Value>> args;
    double interval;
    bool repeats;
    Clock::time_point due;
  };

  Worker(std::shared_ptr<const WorkerPlatform> platform, std::string options)
      : platform_(std::move(platform)), options_(std::move(options)) {}

  static void wake(void *context) {
    auto *worker = static_cast<Worker *>(context);
    {
      std::lock_guard<std::mutex> lock(worker->mutex_);
      worker->woken_ = true;
    }
    worker->wakeup_.notify_all();
  }

  static void *main(void *argument) {
    std::unique_ptr<std::shared_ptr<Worker>> keep(static_cast<std::shared_ptr<Worker> *>(argument));
    auto run = [&worker = **keep] { worker.run(); };
    if ((*keep)->platform_->aroundThread) (*keep)->platform_->aroundThread(run);
    else run();
    return nullptr;
  }

  bool isStopping() {
    std::lock_guard<std::mutex> lock(mutex_);
    return stopping_;
  }

  bool isStoppingInside() {
    std::lock_guard<std::mutex> lock(mutex_);
    if (terminated_ && active_ != nullptr) active_->asyncTriggerTimeout();
    return stopping_;
  }

  void log(LogLevel level, const std::string &message) const {
    if (platform_->log) platform_->log(level, message);
  }

  void run() {
    {
      auto runtime = makeRuntime(true, platform_->isMemoryLimited);
      {
        std::lock_guard<std::mutex> lock(mutex_);
        if (!stopping_) active_ = runtime.get();
      }
      units_ = new UnitQueue([this] {
        post([this](facebook::jsi::Runtime &rt) {
          units_->drain([&](auto &&body) { call(rt, [&] { body(rt); }); });
        });
      });
      {
        Workers children(platform_, runtime_);
        children_ = &children;
        if (active_ != nullptr) loop(*runtime, children);
        children_ = nullptr;
        units_->close();
        children.terminateAll();
        timers_.clear();
        std::unique_ptr<WorkerNative> native;
        {
          std::lock_guard<std::mutex> lock(nativeLock_);
          native = std::move(native_);
        }
        native.reset();
        if (port_ != nullptr) port_->detach();
        std::lock_guard<std::mutex> lock(mutex_);
        tasks_.clear();
      }
      std::lock_guard<std::mutex> lock(mutex_);
      active_ = nullptr;
    }
    if (closed_) sn_ports_detach(runtime_);
  }

  template <typename Body>
  void call(facebook::jsi::Runtime &rt, Body &&body) {
    try {
      body();
    } catch (const facebook::jsi::JSError &error) {
      uncaught(rt, error.value());
    } catch (const facebook::jsi::JSIException &error) {
      if (!isStopping()) log(LogLevel::Error, error.what());
    }
    while (!isStopping()) {
      try {
        if (rt.drainMicrotasks()) return;
      } catch (const facebook::jsi::JSError &error) {
        uncaught(rt, error.value());
      } catch (const facebook::jsi::JSIException &error) {
        if (!isStopping()) log(LogLevel::Error, error.what());
        return;
      }
    }
  }

  void uncaught(facebook::jsi::Runtime &rt, const facebook::jsi::Value &error) {
    if (isStopping()) return;
    try {
      detail::callHost(rt, "uncaught", facebook::jsi::Value(rt, error));
    } catch (const facebook::jsi::JSIException &nested) {
      log(LogLevel::Error, nested.what());
    }
  }

  std::shared_ptr<const facebook::jsi::Buffer> fetchScript(const std::string &url, std::string &redirect) {
    bool isBlob = url.rfind("blob:", 0) == 0;
    if (isBlob || url.rfind("data:", 0) == 0) {
      std::optional<std::vector<uint8_t>> bytes = isBlob ? detail::blobBytes(url) : detail::dataBytes(url);
      return bytes ? std::make_shared<detail::Bytes>(std::move(*bytes)) : nullptr;
    }
    return platform_->fetch ? platform_->fetch(url, redirect) : nullptr;
  }

  bool load(facebook::jsi::Runtime &rt, const std::string &url, std::string &redirect) {
    std::shared_ptr<const facebook::jsi::Buffer> buffer = fetchScript(url, redirect);
    if (buffer == nullptr) return false;
    rt.evaluateJavaScript(buffer, url);
    return true;
  }

  void install(facebook::jsi::Runtime &rt, Workers &children) {
    namespace jsi = facebook::jsi;
    jsi::Object global = rt.global();
    jsi::Object host(rt);
    host.setProperty(rt, "platform", jsi::String::createFromUtf8(rt, platform_->name));
    host.setProperty(rt, "worker", jsi::String::createFromUtf8(rt, options_));
    children.install(rt, host);
    host.setProperty(rt, "load", detail::hostFunction(rt, "load", 1, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count < 1) return jsi::Value(false);
      std::string redirect;
      bool isLoaded = load(rt, args[0].asString(rt).utf8(rt), redirect);
      if (isLoaded || redirect.empty()) return jsi::Value(isLoaded);
      return jsi::Value(jsi::String::createFromUtf8(rt, redirect));
    }));
    host.setProperty(rt, "read", detail::hostFunction(rt, "read", 1, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count < 1) return jsi::Value::null();
      std::string redirect;
      std::shared_ptr<const jsi::Buffer> bytes = fetchScript(args[0].asString(rt).utf8(rt), redirect);
      auto *root = jsi::castInterface<facebook::hermes::IHermesRootAPI>(facebook::hermes::makeHermesRootAPI());
      if (bytes == nullptr || (root != nullptr && root->isHermesBytecode(bytes->data(), bytes->size()))) return jsi::Value::null();
      return jsi::Value(jsi::String::createFromUtf8(rt, bytes->data(), bytes->size()));
    }));
    if (platform_->request) host.setProperty(rt, "requestSync", requestSync(rt, platform_->request));
    if (platform_->intlData) {
      host.setProperty(rt, "intlData", detail::hostFunction(rt, "intlData", 3, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
        std::u16string text =
            platform_->intlData(args[0].asString(rt).utf8(rt), args[1].asString(rt).utf8(rt), args[2].asString(rt).utf8(rt));
        return jsi::Value(rt, jsi::String::createFromUtf16(rt, text.data(), text.size()));
      }));
    }
    host.setProperty(rt, "close", detail::hostFunction(rt, "close", 0, [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) {
      {
        std::lock_guard<std::mutex> lock(mutex_);
        stopping_ = true;
        closed_ = true;
      }
      wakeup_.notify_all();
      return jsi::Value::undefined();
    }));
    host.setProperty(rt, "randomBytes", detail::hostFunction(rt, "randomBytes", 1, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      double requested = count >= 1 && args[0].isNumber() ? args[0].getNumber() : 0;
      if (!(requested >= 0 && requested <= 65536)) throw jsi::JSError(rt, "randomBytes takes a length from 0 to 65536");
      std::vector<uint8_t> bytes(static_cast<size_t>(requested));
      if (!bytes.empty() && !(platform_->random && platform_->random(bytes.data(), bytes.size())))
        throw jsi::JSError(rt, "randomBytes failed");
      return detail::arrayBuffer(rt, bytes.data(), bytes.size());
    }));
    installNative(rt, host);
    for (const auto &[name, library] : platform_->units) installUnit(rt, host, name.c_str(), library, units_);
    if (platform_->extend) platform_->extend(rt, host, port_);
    global.setProperty(rt, "__nativium", host);

    auto timer = [this](bool repeats) {
      return [this, repeats](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
        if (count < 1 || !args[0].isObject() || !args[0].getObject(rt).isFunction(rt)) return jsi::Value::undefined();
        double delay = count >= 2 && args[1].isNumber() ? std::max(0.0, args[1].getNumber()) : 0;
        uint32_t timerId = ++nextTimer_;
        auto rest = std::make_shared<std::vector<jsi::Value>>();
        for (size_t i = 2; i < count; ++i) rest->emplace_back(rt, args[i]);
        timers_.emplace(timerId, Timer{std::make_shared<jsi::Function>(args[0].getObject(rt).getFunction(rt)), rest, delay,
                                       repeats, Clock::now() + std::chrono::microseconds(static_cast<int64_t>(delay * 1000))});
        return jsi::Value(static_cast<double>(timerId));
      };
    };
    auto clear = [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count >= 1) timers_.erase(detail::id(args[0]));
      return jsi::Value::undefined();
    };
    global.setProperty(rt, "setTimeout", detail::function(rt, "setTimeout", 1, timer(false)));
    global.setProperty(rt, "setInterval", detail::function(rt, "setInterval", 1, timer(true)));
    global.setProperty(rt, "clearTimeout", detail::function(rt, "clearTimeout", 1, clear));
    global.setProperty(rt, "clearInterval", detail::function(rt, "clearInterval", 1, clear));

    if (!global.hasProperty(rt, "queueMicrotask")) {
      global.setProperty(rt, "queueMicrotask", detail::function(rt, "queueMicrotask", 1, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
        if (count >= 1) rt.queueMicrotask(args[0].asObject(rt).asFunction(rt));
        return jsi::Value::undefined();
      }));
    }

    jsi::Object performance(rt);
    Clock::time_point origin = Clock::now();
    performance.setProperty(rt, "now", detail::function(rt, "now", 0, [origin](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) {
      return jsi::Value(std::chrono::duration<double, std::milli>(Clock::now() - origin).count());
    }));
    global.setProperty(rt, "performance", performance);

    jsi::Object console(rt);
    const std::pair<const char *, LogLevel> levels[] = {
        {"log", LogLevel::Log}, {"info", LogLevel::Info}, {"debug", LogLevel::Debug},
        {"warn", LogLevel::Warn}, {"error", LogLevel::Error},
    };
    for (const auto &[name, level] : levels) {
      LogLevel chosen = level;
      console.setProperty(rt, name, detail::function(rt, name, 0, [this, chosen](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
        std::string message;
        for (size_t index = 0; index < count; ++index) {
          if (index > 0) message += ' ';
          message += args[index].toString(rt).utf8(rt);
        }
        log(chosen, message);
        return jsi::Value::undefined();
      }));
    }
    global.setProperty(rt, "console", console);
  }

  void post(WorkerPort::Task task) {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (stopping_) return;
      tasks_.push_back(std::move(task));
      woken_ = true;
    }
    wakeup_.notify_all();
  }

  void runTasks(facebook::jsi::Runtime &rt) {
    std::deque<WorkerPort::Task> ready;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      ready.swap(tasks_);
    }
    for (auto &task : ready) {
      if (isStopping()) return;
      call(rt, [&] { task(rt); });
    }
  }

  void installNative(facebook::jsi::Runtime &rt, facebook::jsi::Object &host) {
    namespace jsi = facebook::jsi;
    port_ = std::make_shared<WorkerPort>();
    port_->thread_ = std::this_thread::get_id();
    port_->runtime_ = &rt;
    port_->post_ = [this](WorkerPort::Task task) { post(std::move(task)); };
    port_->isStopping_ = [this] { return isStoppingInside(); };
    if (platform_->native) {
      auto native = platform_->native(port_);
      std::lock_guard<std::mutex> lock(nativeLock_);
      native_ = std::move(native);
    }
    if (native_ == nullptr) return;
    host.setProperty(rt, "nativeModule", detail::hostFunction(rt, "nativeModule", 2, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
      jsi::Value base = native_->bind(rt, args);
      if (base.isNumber()) {
        std::lock_guard<std::mutex> lock(port_->mutex_);
        port_->bases_.insert(static_cast<uint32_t>(base.getNumber()));
      }
      return base;
    }));
    host.setProperty(rt, "nativeCall", detail::function(rt, "nativeCall", 1, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count == 0) throw jsi::JSError(rt, "nativeCall takes a slot");
      return native_->call(rt, args, count);
    }));
    host.setProperty(rt, "nativeScratch", detail::hostFunction(rt, "nativeScratch", 1, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
      port_->scratch_ = std::make_shared<detail::Scratch>(static_cast<size_t>(args[0].asNumber()));
      native_->scratch(rt, port_->scratch_);
      return jsi::Value(rt, jsi::ArrayBuffer(rt, port_->scratch_));
    }));
    host.setProperty(rt, "nativeObserve", detail::hostFunction(rt, "nativeObserve", 3, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
      native_->observe(rt, static_cast<uint32_t>(args[0].asNumber()), args[1].getBool(), args[2].asNumber());
      return jsi::Value::undefined();
    }));
    host.setProperty(rt, "nativeControl", detail::hostFunction(rt, "nativeControl", 2, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
      return jsi::Value(native_->control(rt, args[0].asNumber(), static_cast<int>(args[1].asNumber())));
    }));
  }

  std::optional<Clock::time_point> nextDue() const {
    std::optional<Clock::time_point> due;
    for (const auto &[timerId, timer] : timers_)
      if (!due || timer.due < *due) due = timer.due;
    return due;
  }

  void fireTimers(facebook::jsi::Runtime &rt) {
    Clock::time_point now = Clock::now();
    std::vector<std::pair<Clock::time_point, uint32_t>> ready;
    for (const auto &[timerId, timer] : timers_)
      if (timer.due <= now) ready.emplace_back(timer.due, timerId);
    std::sort(ready.begin(), ready.end());
    for (const auto &[due, timerId] : ready) {
      if (isStopping()) return;
      auto found = timers_.find(timerId);
      if (found == timers_.end()) continue;
      std::shared_ptr<facebook::jsi::Function> callback = found->second.callback;
      std::shared_ptr<std::vector<facebook::jsi::Value>> args = found->second.args;
      if (found->second.repeats)
        found->second.due = Clock::now() + std::chrono::microseconds(
                                               static_cast<int64_t>(std::max(found->second.interval, 4.0) * 1000));
      else
        timers_.erase(found);
      call(rt, [&] { callback->call(rt, static_cast<const facebook::jsi::Value *>(args->data()), args->size()); });
    }
  }

  void loop(facebook::jsi::Runtime &rt, Workers &children) {
    std::string runtimeURL;
    call(rt, [&] {
      install(rt, children);
      facebook::jsi::Value parsed = rt.global()
                                        .getPropertyAsObject(rt, "JSON")
                                        .getPropertyAsFunction(rt, "parse")
                                        .call(rt, facebook::jsi::String::createFromUtf8(rt, options_));
      facebook::jsi::Object settings = parsed.asObject(rt);
      runtimeURL = settings.getProperty(rt, "runtime").asString(rt).utf8(rt);
      std::string redirect;
      if (load(rt, runtimeURL, redirect)) return;
      log(LogLevel::Error, "the worker runtime did not load from " + runtimeURL);
      static constexpr char failed[] = "2";
      sn_ports_post(runtime_, detail::id(settings.getProperty(rt, "port")),
                    {reinterpret_cast<const uint8_t *>(failed), sizeof(failed) - 1}, SnBytes{nullptr, 0}, nullptr, 0);
    });
    while (true) {
      bool woken = false;
      {
        std::unique_lock<std::mutex> lock(mutex_);
        auto ready = [this] { return stopping_ || woken_; };
        if (auto due = nextDue()) wakeup_.wait_until(lock, *due, ready);
        else wakeup_.wait(lock, ready);
        if (stopping_) return;
        woken = woken_;
        woken_ = false;
      }
      while (woken && !isStopping()) {
        bool more = true;
        call(rt, [&] { more = children.deliver(rt); });
        if (!more) break;
      }
      if (woken) runTasks(rt);
      fireTimers(rt);
    }
  }

  std::shared_ptr<const WorkerPlatform> platform_;
  std::string options_;
  uint32_t runtime_ = 0;
  std::mutex mutex_;
  std::condition_variable wakeup_;
  bool woken_ = false;
  bool stopping_ = false;
  bool closed_ = false;
  bool terminated_ = false;
  facebook::hermes::HermesRuntime *active_ = nullptr;
  std::map<uint32_t, Timer> timers_;
  uint32_t nextTimer_ = 0;
  std::deque<WorkerPort::Task> tasks_;
  Workers *children_ = nullptr;
  UnitQueue *units_ = nullptr;
  std::shared_ptr<WorkerPort> port_;
  std::mutex nativeLock_;
  std::unique_ptr<WorkerNative> native_;
};

namespace detail {

class Codec final : public facebook::jsi::HostObject {
 public:
  Codec(uint32_t format, bool decompress) : handle(sn_codec_new(format, decompress)) {}
  ~Codec() override { sn_codec_free(handle); }
  SnCodec *const handle;
};

inline void installCodec(facebook::jsi::Runtime &rt, facebook::jsi::Object &host) {
  namespace jsi = facebook::jsi;
  host.setProperty(rt, "codec", hostFunction(rt, "codec", 2, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    uint32_t format = count >= 1 && args[0].isNumber() ? static_cast<uint32_t>(args[0].getNumber()) : 0;
    bool decompress = count >= 2 && args[1].isBool() && args[1].getBool();
    return jsi::Value(rt, jsi::Object::createFromHostObject(rt, std::make_shared<Codec>(format, decompress)));
  }));
  host.setProperty(rt, "codecPush", hostFunction(rt, "codecPush", 3, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 3) throw jsi::JSError(rt, "TypeError");
    std::shared_ptr<Codec> codec = args[0].asObject(rt).getHostObject<Codec>(rt);
    jsi::Object view = args[1].asObject(rt);
    jsi::ArrayBuffer buffer = view.getProperty(rt, "buffer").asObject(rt).getArrayBuffer(rt);
    size_t offset = static_cast<size_t>(view.getProperty(rt, "byteOffset").asNumber());
    size_t length = static_cast<size_t>(view.getProperty(rt, "byteLength").asNumber());
    size_t produced = sn_codec_push(codec->handle, buffer.data(rt) + offset, length, args[2].getBool());
    if (produced == SIZE_MAX) {
      SnStr error = sn_codec_error(codec->handle);
      throw jsi::JSError(rt, std::string(reinterpret_cast<const char *>(error.ptr), error.len));
    }
    jsi::ArrayBuffer out = rt.global()
                               .getPropertyAsFunction(rt, "ArrayBuffer")
                               .callAsConstructor(rt, static_cast<double>(produced))
                               .asObject(rt)
                               .getArrayBuffer(rt);
    if (produced > 0) std::copy(sn_codec_output(codec->handle), sn_codec_output(codec->handle) + produced, out.data(rt));
    return jsi::Value(rt, out);
  }));
}

}

namespace detail {

struct SharedBlocks {
  std::mutex mutex;
  std::unordered_map<uint64_t, std::shared_ptr<void>> blocks;
  uint64_t next = 0;
};

inline SharedBlocks &sharedBlocks() {
  static SharedBlocks *blocks = new SharedBlocks();
  return *blocks;
}

inline facebook::jsi::Value evaluateSource(facebook::jsi::Runtime &rt, const facebook::jsi::Value &code, const facebook::jsi::Value &url, const facebook::jsi::Value &map) {
  namespace jsi = facebook::jsi;
  auto source = std::make_shared<jsi::StringBuffer>(code.asString(rt).utf8(rt));
  try {
    auto *hermes = jsi::castInterface<facebook::hermes::IHermes>(&rt);
    if (hermes != nullptr && map.isString())
      return hermes->evaluateJavaScriptWithSourceMap(source, std::make_shared<jsi::StringBuffer>(map.getString(rt).utf8(rt)), url.asString(rt).utf8(rt));
    return rt.evaluateJavaScript(source, url.asString(rt).utf8(rt));
  } catch (const jsi::JSINativeException &error) {
    std::string message = error.what();
    static constexpr std::string_view prefix = "Compiling JS failed: ";
    if (message.rfind(prefix, 0) == 0) message.erase(0, prefix.size());
    message = message.substr(0, message.find('\n'));
    jsi::Value syntax = rt.global().getPropertyAsFunction(rt, "SyntaxError").callAsConstructor(rt, jsi::String::createFromUtf8(rt, message));
    throw jsi::JSError(rt, std::move(syntax));
  }
}

}

inline void Workers::install(facebook::jsi::Runtime &rt, facebook::jsi::Object &host) {
  namespace jsi = facebook::jsi;
  detail::installCodec(rt, host);
  if (platform_->subtle) installSubtle(rt, host, platform_->subtle);
  host.setProperty(rt, "load", detail::hostFunction(rt, "load", 1, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 1 || !platform_->fetch) return jsi::Value(false);
    std::string url = args[0].asString(rt).utf8(rt);
    std::string redirect;
    std::shared_ptr<const jsi::Buffer> buffer = platform_->fetch(url, redirect);
    if (buffer == nullptr) return jsi::Value(false);
    auto *realms = jsi::castInterface<facebook::hermes::IHermesRealms>(&rt);
    if (realms != nullptr && count >= 2 && args[1].isObject() && !jsi::Object::strictEquals(rt, args[1].getObject(rt), rt.global()))
      realms->runInRealm(args[1].getObject(rt), [&] { rt.evaluateJavaScript(buffer, url); });
    else
      rt.evaluateJavaScript(buffer, url);
    return jsi::Value(true);
  }));
  host.setProperty(rt, "evaluate", detail::hostFunction(rt, "evaluate", 2, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 2) return jsi::Value::undefined();
    jsi::Value none;
    return detail::evaluateSource(rt, args[0], args[1], count >= 3 ? args[2] : none);
  }));
  host.setProperty(rt, "createRealm", detail::hostFunction(rt, "createRealm", 0, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) {
    auto *realms = jsi::castInterface<facebook::hermes::IHermesRealms>(&rt);
    if (realms == nullptr) return jsi::Value::null();
    return jsi::Value(rt, realms->createRealm());
  }));
  host.setProperty(rt, "evaluateInRealm", detail::hostFunction(rt, "evaluateInRealm", 3, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    auto *realms = jsi::castInterface<facebook::hermes::IHermesRealms>(&rt);
    if (realms == nullptr || count < 3 || !args[0].isObject()) return jsi::Value::undefined();
    jsi::Value result;
    jsi::Value none;
    realms->runInRealm(args[0].getObject(rt), [&] { result = detail::evaluateSource(rt, args[1], args[2], count >= 4 ? args[3] : none); });
    return result;
  }));
  host.setProperty(rt, "setPromiseJobCallbacks", detail::hostFunction(rt, "setPromiseJobCallbacks", 3, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    auto *jobs = jsi::castInterface<facebook::hermes::IHermesPromiseJobs>(&rt);
    if (jobs == nullptr || count < 3) return jsi::Value(false);
    jobs->setPromiseJobCallbacks(args[0], args[1], args[2]);
    return jsi::Value(true);
  }));
  host.setProperty(rt, "setCodeGenerationCallback", detail::hostFunction(rt, "setCodeGenerationCallback", 1, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    auto *generation = jsi::castInterface<facebook::hermes::IHermesCodeGeneration>(&rt);
    if (generation == nullptr) return jsi::Value(false);
    if (count >= 1) generation->setCodeGenerationCallback(args[0]);
    else generation->setCodeGenerationCallback(jsi::Value::undefined());
    return jsi::Value(true);
  }));
  host.setProperty(rt, "setIsHTMLDDA", detail::hostFunction(rt, "setIsHTMLDDA", 1, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    auto *dda = jsi::castInterface<facebook::hermes::IHermesHTMLDDA>(&rt);
    if (dda != nullptr && count >= 1 && args[0].isObject()) dda->setIsHTMLDDA(args[0].getObject(rt));
    return jsi::Value::undefined();
  }));
  host.setProperty(rt, "setOpaque", detail::hostFunction(rt, "setOpaque", 1, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    auto *objects = jsi::castInterface<facebook::hermes::IHermesOpaqueObjects>(&rt);
    if (objects != nullptr && count >= 1 && args[0].isObject()) objects->setOpaque(args[0].getObject(rt));
    return jsi::Value::undefined();
  }));
  if (auto *indices = jsi::castInterface<facebook::hermes::IHermesGlobalIndices>(&rt)) {
    host.setProperty(rt, "setGlobalIndexHandler", detail::hostFunction(rt, "setGlobalIndexHandler", 2, [indices](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count < 2 || !args[0].isObject() || !args[1].isObject() || !args[1].getObject(rt).isFunction(rt)) throw jsi::JSError(rt, "setGlobalIndexHandler needs a global object and a function");
      indices->setGlobalIndexHandler(args[0].getObject(rt), args[1].getObject(rt).getFunction(rt));
      return jsi::Value::undefined();
    }));
    host.setProperty(rt, "setGlobalIndex", detail::hostFunction(rt, "setGlobalIndex", 3, [indices](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count < 2 || !args[0].isObject() || !args[1].isNumber()) throw jsi::JSError(rt, "setGlobalIndex needs a global object and an index");
      auto global = args[0].getObject(rt);
      auto index = static_cast<uint32_t>(args[1].getNumber());
      if (count >= 3) indices->setGlobalIndex(global, index, args[2]);
      else indices->setGlobalIndex(global, index, jsi::Value::undefined());
      return jsi::Value::undefined();
    }));
  }
  if (auto *imports = jsi::castInterface<facebook::hermes::IHermesDynamicImport>(&rt)) {
    host.setProperty(rt, "setDynamicImportCallback", detail::hostFunction(rt, "setDynamicImportCallback", 1, [imports](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      imports->setDynamicImportCallback(count >= 1 ? jsi::Value(rt, args[0]) : jsi::Value::undefined());
      return jsi::Value::undefined();
    }));
  }
  if (auto *errors = jsi::castInterface<facebook::hermes::IHermesSyntaxErrors>(&rt)) {
    host.setProperty(rt, "setSyntaxErrorCallback", detail::hostFunction(rt, "setSyntaxErrorCallback", 1, [errors](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      errors->setSyntaxErrorCallback(count >= 1 ? jsi::Value(rt, args[0]) : jsi::Value::undefined());
      return jsi::Value::undefined();
    }));
  }
  if (auto *windows = jsi::castInterface<facebook::hermes::IHermesWindowProxy>(&rt)) {
    host.setProperty(rt, "createWindowProxy", detail::hostFunction(rt, "createWindowProxy", 1, [windows](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count < 1 || !args[0].isObject()) throw jsi::JSError(rt, "createWindowProxy needs a global object");
      return jsi::Value(windows->createWindowProxy(args[0].getObject(rt)));
    }));
    host.setProperty(rt, "setWindowProxyTarget", detail::hostFunction(rt, "setWindowProxyTarget", 2, [windows](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count < 2 || !args[0].isObject() || !args[1].isObject()) throw jsi::JSError(rt, "setWindowProxyTarget needs a WindowProxy and a global object");
      windows->setWindowProxyTarget(args[0].getObject(rt), args[1].getObject(rt));
      return jsi::Value::undefined();
    }));
  }
  if (auto *buffers = jsi::castInterface<facebook::hermes::IHermesDetachableBuffers>(&rt)) {
    host.setProperty(rt, "isDetachable", detail::hostFunction(rt, "isDetachable", 1, [buffers](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count < 1 || !args[0].isObject()) return jsi::Value(true);
      jsi::Object object = args[0].getObject(rt);
      return jsi::Value(!object.isArrayBuffer(rt) || buffers->isDetachable(object.getArrayBuffer(rt)));
    }));
  }
  if (auto *memory = jsi::castInterface<facebook::hermes::IHermesSharedMemory>(&rt)) {
    memory->setAtomicsWake([runtime = runtime_] { sn_ports_wake(runtime); });
    host.setProperty(rt, "shareBuffer", detail::hostFunction(rt, "shareBuffer", 1, [memory](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count < 1 || !args[0].isObject()) return jsi::Value::null();
      std::shared_ptr<void> block = memory->getSharedArrayBufferBlock(args[0].getObject(rt));
      if (block == nullptr) return jsi::Value::null();
      detail::SharedBlocks &shared = detail::sharedBlocks();
      std::lock_guard<std::mutex> lock(shared.mutex);
      uint64_t id = ++shared.next;
      shared.blocks.emplace(id, std::move(block));
      return jsi::Value(static_cast<double>(id));
    }));
    host.setProperty(rt, "sharedBuffer", detail::hostFunction(rt, "sharedBuffer", 1, [memory](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count < 1 || !args[0].isNumber()) return jsi::Value::null();
      std::shared_ptr<void> block;
      {
        detail::SharedBlocks &shared = detail::sharedBlocks();
        std::lock_guard<std::mutex> lock(shared.mutex);
        auto found = shared.blocks.find(static_cast<uint64_t>(args[0].getNumber()));
        if (found == shared.blocks.end()) return jsi::Value::null();
        block = std::move(found->second);
        shared.blocks.erase(found);
      }
      return jsi::Value(rt, memory->createSharedArrayBuffer(block));
    }));
  }
  host.setProperty(rt, "canvas", detail::hostFunction(rt, "canvas", 3, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 3 || !args[0].isObject() || !args[2].isObject()) return jsi::Value::null();
    jsi::ArrayBuffer commands = args[0].getObject(rt).getArrayBuffer(rt);
    size_t length = std::min(static_cast<size_t>(args[1].asNumber()), commands.size(rt) / sizeof(double));
    jsi::Array list = args[2].getObject(rt).asArray(rt);
    size_t total = list.size(rt);
    std::vector<std::string> strings;
    strings.reserve(total);
    for (size_t index = 0; index < total; ++index) strings.push_back(list.getValueAtIndex(rt, index).asString(rt).utf8(rt));
    std::vector<SnStr> views;
    views.reserve(total);
    for (const std::string &text : strings) views.push_back({reinterpret_cast<const uint8_t *>(text.data()), text.size()});
    SnBytes data{nullptr, 0};
    if (count >= 4 && args[3].isObject()) {
      jsi::Object object = args[3].getObject(rt);
      if (object.isArrayBuffer(rt)) {
        jsi::ArrayBuffer buffer = object.getArrayBuffer(rt);
        data = {buffer.data(rt), buffer.size(rt)};
      }
    }
    SnBytes result = sn_canvas_run(core_, reinterpret_cast<const double *>(commands.data(rt)), length, views.data(), views.size(), data);
    if (result.len == 0) return jsi::Value::null();
    return detail::arrayBuffer(rt, result.ptr, result.len);
  }));
  host.setProperty(rt, "hardwareConcurrency", static_cast<double>(std::max(1u, std::thread::hardware_concurrency())));
  host.setProperty(rt, "blobRegister", detail::hostFunction(rt, "blobRegister", 3, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 3 || !args[2].isObject() || !args[2].getObject(rt).isArrayBuffer(rt)) return jsi::Value(false);
    std::string url = args[0].asString(rt).utf8(rt);
    std::string kind = args[1].asString(rt).utf8(rt);
    jsi::ArrayBuffer buffer = args[2].getObject(rt).getArrayBuffer(rt);
    return jsi::Value(sn_blobs_register(runtime_, detail::str(url), detail::str(kind), {buffer.data(rt), buffer.size(rt)}));
  }));
  host.setProperty(rt, "blobRevoke", detail::hostFunction(rt, "blobRevoke", 1, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count >= 1) sn_blobs_revoke(detail::str(args[0].asString(rt).utf8(rt)));
    return jsi::Value::undefined();
  }));
  host.setProperty(rt, "blobRead", detail::hostFunction(rt, "blobRead", 1, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 1) return jsi::Value::null();
    SnBlob blob{};
    if (!sn_blobs_read(detail::str(args[0].asString(rt).utf8(rt)), &blob)) return jsi::Value::null();
    jsi::Array out(rt, 2);
    out.setValueAtIndex(rt, 0, jsi::String::createFromUtf8(rt, blob.kind.ptr, blob.kind.len));
    out.setValueAtIndex(rt, 1, detail::arrayBuffer(rt, blob.data.ptr, blob.data.len));
    return jsi::Value(rt, out);
  }));
  host.setProperty(rt, "portChannel", detail::hostFunction(rt, "portChannel", 0, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) {
    uint32_t ports[2] = {0, 0};
    sn_ports_channel(runtime_, ports);
    jsi::Array out(rt, 2);
    out.setValueAtIndex(rt, 0, static_cast<double>(ports[0]));
    out.setValueAtIndex(rt, 1, static_cast<double>(ports[1]));
    return out;
  }));
  host.setProperty(rt, "portPost", detail::hostFunction(rt, "portPost", 4, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 2) return jsi::Value(false);
    std::string json = args[1].asString(rt).utf8(rt);
    SnBytes data{nullptr, 0};
    if (count >= 3 && args[2].isObject()) {
      jsi::Object object = args[2].getObject(rt);
      if (object.isArrayBuffer(rt)) {
        jsi::ArrayBuffer buffer = object.getArrayBuffer(rt);
        data = {buffer.data(rt), buffer.size(rt)};
      }
    }
    std::vector<uint32_t> transferred;
    if (count >= 4 && args[3].isObject()) {
      jsi::Array items = args[3].getObject(rt).asArray(rt);
      size_t length = items.size(rt);
      transferred.reserve(length);
      for (size_t index = 0; index < length; ++index) transferred.push_back(detail::id(items.getValueAtIndex(rt, index)));
    }
    return jsi::Value(sn_ports_post(runtime_, detail::id(args[0]),
                                    {reinterpret_cast<const uint8_t *>(json.data()), json.size()}, data,
                                    transferred.data(), transferred.size()));
  }));
  host.setProperty(rt, "portStart", detail::hostFunction(rt, "portStart", 1, [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count >= 1) sn_ports_start(runtime_, detail::id(args[0]));
    return jsi::Value::undefined();
  }));
  host.setProperty(rt, "portClose", detail::hostFunction(rt, "portClose", 1, [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count >= 1) sn_ports_close(runtime_, detail::id(args[0]));
    return jsi::Value::undefined();
  }));
  host.setProperty(rt, "portJoin", detail::hostFunction(rt, "portJoin", 1, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 1) return jsi::Value(0);
    std::string name = args[0].asString(rt).utf8(rt);
    return jsi::Value(static_cast<double>(
        sn_ports_join(runtime_, {reinterpret_cast<const uint8_t *>(name.data()), name.size()})));
  }));
  host.setProperty(rt, "workerStart", detail::hostFunction(rt, "workerStart", 2, [this](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 2) return jsi::Value(0);
    uint32_t workerId = ++next_;
    workers_[workerId] = Worker::start(platform_, runtime_, detail::id(args[0]), args[1].asString(rt).utf8(rt));
    return jsi::Value(static_cast<double>(workerId));
  }));
  host.setProperty(rt, "workerTerminate", detail::hostFunction(rt, "workerTerminate", 1, [this](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 1) return jsi::Value::undefined();
    auto found = workers_.find(detail::id(args[0]));
    if (found == workers_.end()) return jsi::Value::undefined();
    found->second->terminate();
    workers_.erase(found);
    return jsi::Value::undefined();
  }));
}

inline bool Workers::deliver(facebook::jsi::Runtime &rt) {
  namespace jsi = facebook::jsi;
  auto *memory = jsi::castInterface<facebook::hermes::IHermesSharedMemory>(&rt);
  bool resolved = memory != nullptr && memory->resolveAtomicsWaiters();
  SnDelivery delivery{};
  if (!sn_ports_next(runtime_, &delivery)) return resolved;
  jsi::Value data = delivery.data.len == 0 ? jsi::Value::null() : detail::arrayBuffer(rt, delivery.data.ptr, delivery.data.len);
  jsi::Array ports(rt, delivery.count);
  for (size_t index = 0; index < delivery.count; ++index)
    ports.setValueAtIndex(rt, index, static_cast<double>(delivery.ports[index]));
  detail::callHost(rt, "portMessage", static_cast<double>(delivery.port),
                   jsi::String::createFromUtf8(rt, delivery.json.ptr, delivery.json.len), std::move(data),
                   std::move(ports));
  return true;
}

inline void Workers::purge() {
  for (auto &[workerId, worker] : workers_) worker->purge();
}

inline void Workers::terminateAll() {
  for (auto &[workerId, worker] : workers_) worker->terminate();
  workers_.clear();
}

}
