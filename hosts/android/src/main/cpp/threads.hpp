#pragma once

#include <android/log.h>

#include <source_location>
#include <string>
#include <string_view>
#include <utility>

namespace nativium::threads {

enum class Half { Ui, Js };

#ifdef NATIVIUM_CDP
constexpr bool isChecked = true;

inline thread_local Half current = Half::Ui;
inline thread_local std::string* caught = nullptr;

class In {
 public:
  explicit In(Half half) : previous_(std::exchange(current, half)) {}
  ~In() { current = previous_; }
  In(const In&) = delete;
  In& operator=(const In&) = delete;

 private:
  Half previous_;
};

inline bool isJs() { return current == Half::Js; }

inline void fail(const std::string& message) {
  if (caught != nullptr) *caught += message + "\n";
  else __android_log_assert(nullptr, "Nativium", "%s", message.c_str());
}

template <typename Body>
std::string catching(Body&& body) {
  std::string found;
  std::string* previous = std::exchange(caught, &found);
  body();
  caught = previous;
  return found;
}

inline void requireJs(std::string_view what, const std::source_location& at) {
  if (current == Half::Js) return;
  std::string_view file = at.file_name();
  fail(std::string(at.function_name()) + " at " + std::string(file.substr(file.rfind('/') + 1)) + ":" +
       std::to_string(at.line()) + " used the " + std::string(what) + " from the UI thread's half");
}

inline void requireUi(const std::source_location& at = std::source_location::current()) {
  if (current == Half::Ui) return;
  fail(std::string(at.function_name()) + " used the committed tree from JavaScript's half");
}
#else
constexpr bool isChecked = false;

class In {
 public:
  explicit In(Half) {}
  ~In() {}
};

inline bool isJs() { return false; }
inline void fail(const std::string& message) { __android_log_write(ANDROID_LOG_ERROR, "Nativium", message.c_str()); }

template <typename Body>
std::string catching(Body&& body) {
  body();
  return {};
}

inline void requireJs(std::string_view, const std::source_location&) {}
inline void requireUi() {}
#endif

template <typename Body>
void toJs(Body&& body) {
  In half(Half::Js);
  body();
}

template <typename Body>
auto withJs(Body&& body) {
  In half(Half::Js);
  return body();
}

template <typename Body>
void toUi(Body&& body) {
  In half(Half::Ui);
  body();
}

template <typename Body>
auto withUi(Body&& body) {
  In half(Half::Ui);
  return body();
}

}
