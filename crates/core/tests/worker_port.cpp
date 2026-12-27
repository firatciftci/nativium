#include <nativium_workers.hpp>
#include <ctime>
#include <iostream>

using namespace nativium;
namespace jsi = facebook::jsi;
using Clock = std::chrono::steady_clock;

extern "C" {
uint32_t sn_ports_attach(SnWake, void *, uint32_t) { return 1; }
bool sn_ports_transfer(uint32_t, uint32_t, uint32_t) { return false; }
void sn_ports_detach(uint32_t) {}
bool sn_ports_next(uint32_t, SnDelivery *) { return false; }
}

struct Shared {
  std::shared_ptr<WorkerPort> port;
  std::function<void(uint32_t)> heard;
  std::atomic<bool> isReady{false};
  std::atomic<bool> isOver{false};
};

struct Native final : WorkerNative {
  std::shared_ptr<Shared> shared;
  explicit Native(std::shared_ptr<Shared> value) : shared(std::move(value)) {}
  jsi::Value bind(jsi::Runtime &rt, const jsi::Value *args) override {
    return jsi::Value(args[0].asString(rt).utf8(rt) == "first" ? 0 : 10);
  }
  jsi::Value call(jsi::Runtime &, const jsi::Value *args, size_t count) override {
    if (count > 1) shared->isReady = true;
    else shared->heard(static_cast<uint32_t>(args[0].asNumber()));
    return jsi::Value::undefined();
  }
  void observe(jsi::Runtime &, uint32_t, bool, double) override {}
  double control(jsi::Runtime &, double, int) override { return 0; }
  void scratch(jsi::Runtime &, const std::shared_ptr<detail::Scratch> &) override {}
};

struct Running {
  std::shared_ptr<Shared> shared = std::make_shared<Shared>();
  std::shared_ptr<Worker> worker;

  Running(const std::string &listener, std::function<void(uint32_t)> heard) {
    shared->heard = std::move(heard);
    auto platform = std::make_shared<WorkerPlatform>();
    std::string source = "const n = __nativium; n.nativeModule('first', ''); n.nativeModule('second', '');"
                         "n.nativeEmit = (slot) => { n.nativeCall(slot); " + listener + " }; n.nativeCall(0, 0);";
    platform->fetch = [source](const std::string &, std::string &) { return std::make_shared<jsi::StringBuffer>(source); };
    platform->native = [shared = shared](std::shared_ptr<WorkerPort> port) {
      shared->port = port;
      return std::make_unique<Native>(shared);
    };
    platform->aroundThread = [shared = shared](const std::function<void()> &body) {
      body();
      shared->isOver = true;
    };
    worker = Worker::start(platform, 1, 2, R"({"runtime":"x","port":3})");
    wait(shared->isReady);
  }

  void later(std::function<void()> body) {
    shared->port->post([body = std::move(body)](jsi::Runtime &) { body(); });
  }

  void run(std::function<void()> body) {
    auto isDone = std::make_shared<std::atomic<bool>>(false);
    later([body = std::move(body), isDone] {
      body();
      *isDone = true;
    });
    wait(*isDone);
  }

  static bool wait(const std::atomic<bool> &flag) {
    auto end = Clock::now() + std::chrono::seconds(20);
    while (!flag && Clock::now() < end) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    return flag;
  }

  void emit(uint32_t slot) { shared->port->emit(slot, 0, nullptr, 0); }

  void raise(std::vector<uint32_t> slots) {
    std::thread([&] {
      for (uint32_t slot : slots) emit(slot);
    }).join();
  }

  bool end() {
    worker->terminate();
    return wait(shared->isOver);
  }
};

static double cpu() {
  timespec time{};
  clock_gettime(CLOCK_THREAD_CPUTIME_ID, &time);
  return static_cast<double>(time.tv_sec) * 1e3 + static_cast<double>(time.tv_nsec) / 1e6;
}

static void order() {
  std::vector<uint32_t> heard;
  Running *current = nullptr;
  Running running("", [&](uint32_t slot) {
    heard.push_back(slot);
    if (slot != 1) return;
    current->emit(5);
    current->raise({6, 7});
  });
  current = &running;
  running.run([&] {
    running.raise({1, 11, 2, 3});
    running.emit(4);
  });
  running.run([] {});
  running.end();
  std::cout << "order";
  for (uint32_t slot : heard) std::cout << " " << slot;
  std::cout << "\n";
}

static void terminated() {
  std::atomic<bool> hasHeard{false};
  Running *current = nullptr;
  Running running("for (;;);", [&](uint32_t slot) {
    if (slot == 1) current->emit(5);
    hasHeard = true;
  });
  current = &running;
  running.later([&] {
    running.raise({1, 2, 3});
    running.emit(4);
  });
  Running::wait(hasHeard);
  std::cout << "terminated " << (running.end() ? "yes" : "no") << "\n" << std::flush;
  if (!running.shared->isOver) std::_Exit(0);
}

static void closed() {
  std::atomic<int> count{0};
  Running running("n.close();", [&](uint32_t) { count++; });
  running.later([&] {
    running.raise({1, 2, 3});
    running.emit(4);
  });
  Running::wait(running.shared->isOver);
  std::cout << "closed after " << count << "\n";
}

static void woken() {
  std::atomic<bool> isWaking{false};
  std::atomic<bool> isClosed{false};
  bool isLate = false;
  UnitQueue queue([&] {
    isWaking = true;
    auto end = Clock::now() + std::chrono::milliseconds(500);
    while (!isClosed && Clock::now() < end) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    isLate = isClosed;
  });
  std::thread poster([&] { queue.post([](void *, void *) {}, nullptr); });
  Running::wait(isWaking);
  queue.close();
  isClosed = true;
  poster.join();
  std::cout << "woken " << (isLate ? "after" : "before") << " the close\n";
}

static double backlog(uint32_t count) {
  Running running("", [](uint32_t) {});
  double start = 0;
  double end = 0;
  running.later([&] {
    running.raise(std::vector<uint32_t>(count, 1));
    start = cpu();
  });
  running.run([] {});
  running.run([&] { end = cpu(); });
  running.end();
  return end - start;
}

int main() {
  order();
  closed();
  woken();
  double few = backlog(5000);
  std::cout << "backlog " << backlog(50000) / few << "\n";
  terminated();
}
