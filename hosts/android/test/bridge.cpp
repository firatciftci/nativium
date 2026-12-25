#include "bridge.hpp"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <thread>

using namespace nativium::threads;
using Clock = std::chrono::steady_clock;
using std::chrono::milliseconds;

static Bridge bridge;

class Looper {
 public:
  void post(std::function<void()> body) {
    std::lock_guard guard(lock_);
    messages_.push_back(std::move(body));
    changed_.notify_all();
  }

  void run(const std::function<bool()>& isOver) {
    while (!isOver()) {
      std::function<void()> body;
      {
        std::unique_lock guard(lock_);
        if (messages_.empty()) {
          changed_.wait_for(guard, milliseconds(5));
          continue;
        }
        body = std::move(messages_.front());
        messages_.pop_front();
      }
      body();
    }
  }

 private:
  std::mutex lock_;
  std::condition_variable changed_;
  std::deque<std::function<void()>> messages_;
};

static std::array<Looper, 2> loopers;

static void fail(const char* message) {
  std::printf("failed: %s\n", message);
  std::fflush(stdout);
  std::_Exit(1);
}

static void expect(bool isRight, const char* message) {
  if (!isRight) fail(message);
}

static void sleep(int length) { std::this_thread::sleep_for(milliseconds(length)); }

static void js(std::function<void()> body) { bridge.post(Side::Js, std::move(body)); }

static void untilJs(const std::function<bool()>& isOver) { loopers[0].run(isOver); }

static void task(const std::function<void()>& body) {
  std::atomic<bool> isDone = false;
  js([&] {
    body();
    isDone = true;
  });
  untilJs([&] { return isDone.load(); });
}

static void settled() {
  task([] { bridge.withUi([] {}); });
}

static void order() {
  std::string seen;
  js([] { sleep(20); });
  for (char name : {'a', 'b', 'c'}) js([&seen, name] { seen += name; });
  bridge.withJs([&] { seen += 'd'; });
  expect(seen == "abcd", "an answer came before the events posted ahead of it");
  task([&] {
    bridge.post(Side::Ui, [&] { seen += '1'; });
    bridge.post(Side::Ui, [&] { seen += '2'; });
    bridge.withUi([&] { seen += '3'; });
  });
  expect(seen == "abcd123", "frames were drawn out of order");
}

static void waiting() {
  auto began = Clock::now();
  js([] { sleep(200); });
  js([] {});
  expect(Clock::now() - began < milliseconds(100), "posting waited for JavaScript");
  std::atomic<bool> hasDrawn = false;
  js([&] {
    bridge.post(Side::Ui, [&] { hasDrawn = true; });
    sleep(20);
    bridge.withUi([] {});
  });
  bridge.withJs([] {});
  expect(hasDrawn, "the UI thread drew nothing while it waited for JavaScript");
}

static void nested() {
  std::string seen;
  int depth = 0;
  task([&] {
    ++depth;
    bridge.withUi([&] {
      js([&] { seen += depth == 0 ? "" : "x"; });
      bridge.withJs([&] {
        seen += 'a';
        bridge.withUi([&] { bridge.withJs([&] { seen += 'b'; }); });
      });
    });
    seen += 'c';
    --depth;
  });
  expect(seen == "xabc", "an event raised inside a call ran after the answer that followed it");
}

static void interrupted() {
  std::atomic<bool> isInside = false;
  std::string seen;
  js([&] {
    sleep(20);
    bridge.withUi([&] {
      isInside = true;
      bridge.post(Side::Js, [&] { seen += '2'; }, Kind::Event);
      bridge.withJs([&] { seen += '1'; });
      isInside = false;
    });
    seen += '0';
  });
  js([&] { seen += '3'; });
  settled();
  expect(seen == "1032", "an earlier event interrupted the page's task");
  seen.clear();
  task([&] {
    bridge.withUi([&] { bridge.post(Side::Js, [&] { seen += '1'; }); });
    seen += '0';
  });
  settled();
  expect(seen == "01", "a posted event interrupted the page's task");
}

static void reading() {
  static std::atomic<bool> isPinged = false, isRead = false;
  task([] {
    bridge.withUi([] {
      std::thread([] {
        bridge.post(Side::Js, [] { isPinged = true; }, Kind::Post, false);
        bridge.withJs([] { isRead = true; }, false);
      }).detach();
      auto until = Clock::now() + milliseconds(1000);
      while (!(isPinged && isRead) && Clock::now() < until) sleep(1);
      expect(isPinged, "a call that runs no page code waited for the page's task");
      expect(isRead, "an accessibility read waited for the page's task");
    });
  });
}

static void measuring() {
  bool hasRun = false;
  task([&] {
    bridge.measure([&] { expect(!bridge.withJs([&] { hasRun = true; }), "a native measurement called into JavaScript"); });
  });
  expect(!hasRun, "a native measurement ran page code");
  expect(bridge.withJs([&] { hasRun = true; }) && hasRun, "JavaScript stayed out of reach after a measurement");
}

static void fair() {
  std::atomic<bool> isOver = false, isDue = false, isAsked = false;
  std::function<void()> frame = [&] {
    if (isOver) return;
    isAsked = false;
    bridge.post(Side::Ui, [&] {
      js(frame);
      isAsked = true;
    });
    while (!isAsked && !isOver) sleep(1);
  };
  js(frame);
  sleep(20);
  loopers[1].post([&] { isDue = !isOver; });
  std::thread([&] {
    for (int waited = 0; waited < 3000 && !isDue; ++waited) sleep(1);
    isOver = true;
  }).detach();
  untilJs([&] { return isOver.load(); });
  settled();
  settled();
  expect(isDue, "a message waited until the bridge was idle");
}

struct Script {
  int made = 0;
  int sent = 0;
  std::atomic<int> drawn = 0;
  std::atomic<int> waiting = 0;
  std::atomic<int> most = 0;
  std::atomic<int> apply = 0;
  int called = 0;
  std::atomic<int> arrived = 0;
  Frames frames{[](std::function<void()> body) { bridge.post(Side::Ui, std::move(body)); }, [this] { js([this] { if (frames.isHeld()) flush(); }); }};

  void flush(bool isNeeded = false) {
    if (sent == made || (!isNeeded && frames.hold())) return;
    most = std::max(most.load(), ++waiting);
    frames.commit([this, shown = sent = made] {
      --waiting;
      sleep(apply);
      expect(shown > drawn, "frames were drawn out of order");
      drawn = shown;
    });
  }

  void change() {
    ++made;
    flush();
  }

  void call() {
    frames.post([this, wanted = made, place = called++] {
      expect(drawn >= wanted, "a call passed the frame it was made after");
      expect(arrived++ == place, "a call was lost, sent twice, or out of order");
    });
  }

  void ask() {
    if (frames.isHeld()) flush(true);
    bridge.withUi([this, wanted = made] { expect(drawn == wanted, "an answer came from an older frame"); });
  }

  void finish() {
    for (int turn = 0; turn < 3; ++turn) settled();
    expect(drawn == made, "the last change was never drawn");
    expect(arrived == called, "a call was lost, sent twice, or out of order");
  }
};

static void held() {
  static Script script;
  script.apply = 1500;
  std::atomic<bool> isOver = false;
  std::atomic<int> served = 0;
  std::function<void()> change = [&] {
    if (isOver) return;
    script.change();
    script.call();
    sleep(1);
    loopers[1].post(change);
  };
  loopers[1].post(change);
  std::thread([&] {
    sleep(100);
    loopers[1].post([&] { ++served; });
    js([&] { ++served; });
    bridge.post(Side::Js, [&] { ++served; }, Kind::Post, false);
    std::thread([&] { bridge.withJs([&] { ++served; }, false); }).detach();
    sleep(500);
    expect(served == 4, "a timer, a message, a ping, or a read waited for the UI thread");
    script.apply = 5;
    sleep(1500);
    isOver = true;
  }).detach();
  untilJs([&] { return isOver.load(); });
  script.finish();
  expect(script.most <= 2, "JavaScript piled up frames");
  expect(script.made > 20, "the page hardly ran");
  task([&] {
    for (int step = 0; step < 23; ++step) {
      script.change();
      script.call();
      if (step % 5 == 4) script.ask();
    }
  });
  script.finish();
  task([&] {
    bridge.post(Side::Ui, [] { sleep(50); });
    script.change();
    script.change();
    script.ask();
    script.call();
  });
  script.finish();
}

static void prompt() {
  std::atomic<bool> isOver = false;
  std::function<void()> talk = [&] {
    if (isOver) return;
    bridge.post(Side::Ui, [] { sleep(5); });
    sleep(2);
    loopers[1].post(talk);
  };
  loopers[1].post(talk);
  sleep(20);
  auto began = Clock::now();
  std::thread([&] {
    sleep(3000);
    isOver = true;
  }).detach();
  bridge.withJs([] {});
  bool isPrompt = Clock::now() - began < milliseconds(1500);
  untilJs([&] { return isOver.load(); });
  settled();
  settled();
  expect(isPrompt, "the UI thread had its answer and went on serving JavaScript");
}

static std::string drained(Events& events, uint64_t upTo) {
  std::string out;
  while (auto event = events.next(upTo)) {
    out += std::to_string(event->slot);
    for (uint8_t byte : event->bytes.value_or(std::vector<uint8_t>())) out += static_cast<char>(byte);
  }
  return out;
}

static void latest() {
  Events events;
  auto sample = [](uint32_t slot, const char16_t* key, uint8_t value) {
    return Event{.source = 1, .slot = slot, .latest = key == nullptr ? std::nullopt : std::optional<std::u16string>(key), .bytes = std::vector<uint8_t>{value}};
  };
  expect(events.push(sample(1, u"x", 'a')).has_value(), "the first event was dropped");
  events.push(sample(1, u"y", 'b'));
  events.push(Event{.source = 2, .slot = 9});
  expect(!events.push(sample(1, u"x", 'c')).has_value(), "a newer value was queued beside the one it replaces");
  events.push(sample(2, nullptr, 'd'));
  auto last = events.push(sample(1, u"x", 'e'));
  expect(last.has_value(), "a value moved ahead of another event of its module");
  auto own = events.nextFrom(2, 0);
  expect(own && own->slot == 9, "a module's own events weren't found");
  std::string seen = drained(events, *last);
  expect(seen == "1c1b2d1e", "queued values were lost or out of order");
}

static void stress(int seconds) {
  static Script script;
  static std::mt19937 jsRandom(2);
  static std::atomic<long> committed = 0, asked = 0, posted = 0, ran = 0;
  static int depth = 0;
  static bool isTask = false;
  static std::array<int, 64> core{};
  static auto page = [](auto&& body) {
    ++depth;
    for (int& cell : core) cell += 1;
    body();
    --depth;
  };
  static std::mt19937 uiRandom(1);
  static std::function<void(int)> ask = [](int level) {
    ++asked;
    bool hasRun = false;
    bridge.withJs([&] {
      hasRun = true;
      page([level] {
        if (level < 3) bridge.withUi([level] { if (uiRandom() % 2) ask(level + 1); });
      });
    });
    expect(hasRun, "the UI thread went on without its answer");
  };
  static std::atomic<bool> isOver = false;
  static std::function<void()> loop = [] {
    expect(!isTask, "a task ran inside another");
    isTask = true;
    page([] {
      bridge.withUi([] { ask(1); });
      bridge.measure([] { expect(!bridge.withJs([] {}), "a native measurement called into JavaScript"); });
      ++committed;
      script.change();
      script.call();
      if (jsRandom() % 3 == 0) script.ask();
    });
    isTask = false;
    if (!isOver) loopers[1].post(loop);
  };
  loopers[1].post(loop);
  auto until = Clock::now() + std::chrono::seconds(seconds);
  while (Clock::now() < until) {
    int kind = static_cast<int>(uiRandom() % 4);
    if (kind == 0) ask(0);
    else if (kind == 1) {
      ++posted;
      bridge.post(Side::Js, [] {
        expect(!isTask, "a posted event interrupted the page's task");
        page([] {});
        ++ran;
      }, Kind::Event);
    }
    int turns = 0;
    untilJs([&] { return turns++ > 2; });
  }
  isOver = true;
  script.finish();
  expect(posted == ran, "a posted event was lost");
  std::printf("stress: %ld frames, %ld answers, %ld events\n", committed.load(), asked.load(), ran.load());
}

int main(int, char** argv) {
  bridge.own(Side::Ui, here());
  bridge.wake = [](Side side) { loopers[static_cast<size_t>(side)].post([side] { bridge.drain(side); }); };
  std::atomic<bool> isReady = false;
  std::thread([&] {
    bridge.own(Side::Js, here());
    isReady = true;
    loopers[1].run([] { return false; });
  }).detach();
  while (!isReady) sleep(1);
  static std::atomic<int> step = 0;
  std::thread([] {
    for (int last = -1; last != step;) {
      last = step;
      std::this_thread::sleep_for(std::chrono::seconds(15));
    }
    fail("the two threads wait for each other");
  }).detach();
  for (auto body : {order, waiting, nested, interrupted, reading, measuring, fair, held, prompt, latest}) {
    body();
    ++step;
  }
  stress(std::atoi(argv[1]));
  std::printf("passed\n");
  std::fflush(stdout);
  std::_Exit(0);
}
