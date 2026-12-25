#pragma once

#include <android/log.h>

#include <memory>
#include <source_location>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>

#include "bridge.hpp"

namespace nativium::threads {

#ifdef NATIVIUM_JS_THREAD
constexpr bool hasThread = true;
#else
constexpr bool hasThread = false;
#endif

inline Bridge& bridge() {
  static Bridge* shared = [] {
    auto* made = new Bridge();
    made->own(Side::Ui, getpid());
    return made;
  }();
  return *shared;
}

#ifdef NATIVIUM_CDP
constexpr bool isChecked = true;

inline thread_local Side current = Side::Ui;
inline thread_local std::string* caught = nullptr;

class In {
 public:
  explicit In(Side side) : previous_(std::exchange(current, side)) {}
  ~In() { current = previous_; }
  In(const In&) = delete;
  In& operator=(const In&) = delete;

 private:
  Side previous_;
};

inline bool isIn(Side side) {
  if constexpr (hasThread) return bridge().isOn(side);
  else return current == side;
}

struct Refused {};

inline void fail(const std::string& message) {
  if (caught == nullptr) __android_log_assert(nullptr, "Nativium", "%s", message.c_str());
  *caught += message + "\n";
  throw Refused();
}

template <typename... Bodies>
std::string catching(Bodies&&... bodies) {
  std::string found;
  std::string* previous = std::exchange(caught, &found);
  auto attempt = [](auto& body) {
    try {
      body();
    } catch (const Refused&) {
    }
  };
  (attempt(bodies), ...);
  caught = previous;
  return found;
}

inline void requireJs(std::string_view what, const std::source_location& at) {
  if (isIn(Side::Js)) return;
  std::string_view file = at.file_name();
  fail(std::string(at.function_name()) + " at " + std::string(file.substr(file.rfind('/') + 1)) + ":" +
       std::to_string(at.line()) + " used the " + std::string(what) + " from the UI thread's half");
}

inline void requireUi(const std::source_location& at = std::source_location::current()) {
  if (isIn(Side::Ui)) return;
  fail(std::string(at.function_name()) + " used the committed tree from JavaScript's half");
}
#else
constexpr bool isChecked = false;

class In {
 public:
  explicit In(Side) {}
  ~In() {}
};

inline bool isIn(Side side) { return side == Side::Ui; }
inline void fail(const std::string& message) { __android_log_write(ANDROID_LOG_ERROR, "Nativium", message.c_str()); }

struct Refused {};

template <typename... Bodies>
std::string catching(Bodies&&... bodies) {
  (bodies(), ...);
  return {};
}

inline void requireJs(std::string_view, const std::source_location&) {}
inline void requireUi() {}
#endif

template <typename Body>
std::function<void()> shared(Body&& body) {
  return [held = std::make_shared<std::decay_t<Body>>(std::forward<Body>(body))] { (*held)(); };
}

template <typename Body, typename Cross>
auto answered(Body& body, Cross&& cross) {
  using Answer = std::invoke_result_t<Body&>;
  if constexpr (std::is_void_v<Answer>) {
    cross([&] { body(); });
  } else {
    Answer answer{};
    cross([&] { answer = body(); });
    return answer;
  }
}

template <typename Body>
void post(Side side, Body&& body, Kind kind = Kind::Post, bool runsPage = true) {
  if (hasThread && !bridge().isOn(side)) return bridge().post(side, shared(std::forward<Body>(body)), kind, runsPage);
  In half(side);
  body();
}

template <typename Body>
void toJs(Body&& body) {
  post(Side::Js, std::forward<Body>(body));
}

template <typename Body>
void toUi(Body&& body) {
  post(Side::Ui, std::forward<Body>(body));
}

template <typename Body>
auto withJs(Body&& body, bool runsPage = true) {
  return answered(body, [&](std::function<void()> run) {
    if constexpr (hasThread) {
      if (!bridge().withJs(std::move(run), runsPage))
        __android_log_write(ANDROID_LOG_ERROR, "Nativium", "the UI thread called into JavaScript while JavaScript waited for a native measurement");
    } else {
      In half(Side::Js);
      run();
    }
  });
}

template <typename Body>
auto withUi(Body&& body) {
  return answered(body, [&](std::function<void()> run) {
    if constexpr (hasThread) {
      bridge().withUi(std::move(run));
    } else {
      In half(Side::Ui);
      run();
    }
  });
}

template <typename Body>
auto measureUi(Body&& body) {
  if constexpr (!hasThread) return withUi(std::forward<Body>(body));
  else return answered(body, [&](std::function<void()> run) { bridge().measure(std::move(run)); });
}

}
