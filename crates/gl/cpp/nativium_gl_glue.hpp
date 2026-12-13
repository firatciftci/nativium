#pragma once

#include <jsi/jsi.h>

#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <string>
#include <type_traits>
#include <utility>

namespace nativium::gl {

namespace jsi = facebook::jsi;

using Body = std::function<jsi::Value(jsi::Runtime &rt, const jsi::Value *args, size_t count)>;

inline void define(jsi::Runtime &rt, jsi::Object &target, const char *name, unsigned int length, Body body) {
  target.setProperty(
      rt, name,
      jsi::Function::createFromHostFunction(
          rt, jsi::PropNameID::forAscii(rt, name), length,
          [body = std::move(body)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
            return body(rt, args, count);
          }));
}

inline double real(const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isNumber()) return 0;
  return args[index].getNumber();
}

template <typename T>
T number(jsi::Runtime &, const jsi::Value *args, size_t count, size_t index) {
  double value = real(args, count, index);
  if constexpr (std::is_floating_point_v<T>) return static_cast<T>(value);
  else if constexpr (std::is_signed_v<T>) return static_cast<T>(static_cast<int64_t>(value));
  else if (value >= static_cast<double>(std::numeric_limits<T>::max())) return std::numeric_limits<T>::max();
  else return static_cast<T>(value < 0 ? 0 : value);
}

inline uint8_t flag(jsi::Runtime &, const jsi::Value *args, size_t count, size_t index) {
  return index < count && args[index].isBool() && args[index].getBool() ? 1 : 0;
}

struct Bytes {
  void *data = nullptr;
  size_t size = 0;
};

inline Bytes bytes(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  double offset = real(args, count, index + 1);
  double length = real(args, count, index + 2);
  if (index >= count || !args[index].isObject())
    return {reinterpret_cast<void *>(static_cast<uintptr_t>(offset < 0 ? 0 : offset)), 0};
  jsi::Object object = args[index].getObject(rt);
  if (!object.isArrayBuffer(rt)) throw jsi::JSError(rt, "expected an ArrayBuffer");
  jsi::ArrayBuffer buffer = object.getArrayBuffer(rt);
  size_t size = buffer.size(rt);
  if (offset < 0 || length < 0 || offset + length > static_cast<double>(size))
    throw jsi::JSError(rt, "byte range outside the buffer");
  return {buffer.data(rt) + static_cast<size_t>(offset), static_cast<size_t>(length)};
}

inline std::string text(jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t index) {
  if (index >= count || !args[index].isString()) return {};
  return args[index].getString(rt).utf8(rt);
}

void installGenerated(jsi::Runtime &rt, jsi::Object &target);

}
