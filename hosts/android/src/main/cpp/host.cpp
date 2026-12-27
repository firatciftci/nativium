#include <android/asset_manager_jni.h>
#include <android/log.h>
#include <malloc.h>
#include <hermes/hermes.h>
#ifdef NATIVIUM_CDP
#include <hermes/cdp/CDPAgent.h>
#include <hermes/cdp/CDPDebugAPI.h>
#endif
#include <jni.h>
#include <jsi/jsi.h>
#include <nativium.h>
#include <nativium_claims.hpp>
#include <nativium_tracks.hpp>
#include <nativium_units.hpp>
#include <nativium_workers.hpp>
#include <android/looper.h>
#include <sys/eventfd.h>
#include <unistd.h>

#include <sys/random.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <chrono>
#include <cmath>
#include <cstring>
#include <functional>
#include <map>
#include <tuple>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "threads.hpp"

namespace jsi = facebook::jsi;
namespace threads = nativium::threads;

namespace {

constexpr const char* TAG = "Nativium";
constexpr int STRIDE = 110;
constexpr int SLOTS = 6;
constexpr uint32_t NONE = UINT32_MAX;
constexpr double LAST_WRITES_MS = 3000;
constexpr uint32_t TICK_EVENTS = 2;
constexpr uint32_t TICK_CHANGED = 4;

enum Flag : int32_t {
  VISIBLE = 1,
  CLIPS = 1 << 1,
  ITALIC = 1 << 2,
  DISABLED = 1 << 3,
  RTL = 1 << 4,
  CHECKED = 1 << 5,
  PRESSED = 1 << 6,
  READONLY = 1 << 7,
  APPEARANCE = 1 << 8,
  DARK = 1 << 9,
  STACKING = 1 << 10,
  INDETERMINATE = 1 << 11,
  CLIP_CONTENT = 1 << 12,
};

class Copied : public jsi::MutableBuffer {
 public:
  Copied(const uint8_t* data, size_t length) : bytes_(data, data + length) {}
  size_t size() const override { return bytes_.size(); }
  uint8_t* data() override { return bytes_.data(); }

 private:
  std::vector<uint8_t> bytes_;
};

class Random : public jsi::MutableBuffer {
 public:
  explicit Random(size_t length) : bytes_(length) {
    size_t filled = 0;
    while (filled < length) {
      ssize_t got = getrandom(bytes_.data() + filled, length - filled, 0);
      if (got < 0) {
        if (errno == EINTR) continue;
        abort();
      }
      filled += static_cast<size_t>(got);
    }
  }
  size_t size() const override { return bytes_.size(); }
  uint8_t* data() override { return bytes_.data(); }

 private:
  std::vector<uint8_t> bytes_;
};

class AssetBuffer : public jsi::Buffer {
 public:
  explicit AssetBuffer(AAsset* asset)
      : asset_(asset), data_(static_cast<const uint8_t*>(AAsset_getBuffer(asset))), size_(AAsset_getLength(asset)) {}
  ~AssetBuffer() override { AAsset_close(asset_); }
  AssetBuffer(const AssetBuffer&) = delete;
  AssetBuffer& operator=(const AssetBuffer&) = delete;
  size_t size() const override { return size_; }
  const uint8_t* data() const override { return data_; }

 private:
  AAsset* asset_;
  const uint8_t* data_;
  size_t size_;
};

class Bytes : public jsi::Buffer {
 public:
  explicit Bytes(std::vector<uint8_t> bytes) : bytes_(std::move(bytes)) {}
  size_t size() const override { return bytes_.size(); }
  const uint8_t* data() const override { return bytes_.data(); }

 private:
  std::vector<uint8_t> bytes_;
};

std::u16string utf16(const uint8_t* data, size_t length) {
  std::u16string out;
  out.reserve(length);
  size_t i = 0;
  while (i < length) {
    uint32_t c = data[i];
    int extra = c < 0x80 ? 0 : c < 0xE0 ? 1 : c < 0xF0 ? 2 : 3;
    if (extra > 0) c &= 0x3F >> extra;
    if (i + extra >= length) break;
    for (int k = 1; k <= extra; ++k) c = (c << 6) | (data[i + k] & 0x3F);
    i += extra + 1;
    if (c >= 0x10000) {
      c -= 0x10000;
      out.push_back(static_cast<char16_t>(0xD800 + (c >> 10)));
      out.push_back(static_cast<char16_t>(0xDC00 + (c & 0x3FF)));
    } else {
      out.push_back(static_cast<char16_t>(c));
    }
  }
  return out;
}

jstring javaString(JNIEnv* env, const uint8_t* data, size_t length) {
  std::u16string text = utf16(data, length);
  return env->NewString(reinterpret_cast<const jchar*>(text.data()), static_cast<jsize>(text.size()));
}

int32_t argb(SnColor color) {
  auto channel = [](float value) {
    return static_cast<uint32_t>(std::lround(std::fmin(std::fmax(value, 0.0f), 1.0f) * 255.0f));
  };
  return static_cast<int32_t>(channel(color.a) << 24 | channel(color.r) << 16 | channel(color.g) << 8 | channel(color.b));
}

int32_t bits(float value) {
  int32_t out;
  std::memcpy(&out, &value, sizeof out);
  return out;
}

const std::chrono::steady_clock::time_point& origin() {
  static const auto start = std::chrono::steady_clock::now();
  return start;
}

double now() {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - origin()).count();
}

double sinceOrigin(int64_t monotonicNanos) {
  auto start = std::chrono::duration_cast<std::chrono::nanoseconds>(origin().time_since_epoch()).count();
  return static_cast<double>(monotonicNanos - start) / 1e6;
}

std::string describe(jsi::Runtime& rt, const jsi::Value& value) {
  if (value.isString()) return value.getString(rt).utf8(rt);
  return rt.global().getPropertyAsFunction(rt, "String").call(rt, value).getString(rt).utf8(rt);
}

jstring javaString(JNIEnv* env, const std::u16string& text) {
  return env->NewString(reinterpret_cast<const jchar*>(text.data()), static_cast<jsize>(text.size()));
}

std::u16string nativeString(JNIEnv* env, jstring text) {
  const jchar* chars = env->GetStringChars(text, nullptr);
  std::u16string out(reinterpret_cast<const char16_t*>(chars), static_cast<size_t>(env->GetStringLength(text)));
  env->ReleaseStringChars(text, chars);
  return out;
}

struct Timer {
  jsi::Function callback;
  std::vector<jsi::Value> args;
  double interval;
};

struct Area {
  float left;
  float top;
  float right;
  float bottom;

  bool meets(const Area& other) const {
    return left <= other.right && other.left <= right && top <= other.bottom && other.top <= bottom;
  }

  Area shifted(float dx, float dy) const { return {left + dx, top + dy, right + dx, bottom + dy}; }

  Area within(const Area& other) const {
    return {std::fmax(left, other.left), std::fmax(top, other.top), std::fmin(right, other.right),
            std::fmin(bottom, other.bottom)};
  }
};

struct ReleaseData {
  void operator()(const SnNodeData* data) const { sn_node_data_release(data); }
};

struct ReleaseSnap {
  void operator()(const SnSnap* snap) const { sn_snap_release(snap); }
};

struct ReleasePin {
  void operator()(const SnPin* pin) const { sn_pin_release(pin); }
};

struct ReleaseHits {
  void operator()(SnHits* hits) const { sn_hits_free(hits); }
};

struct Node {
  SnNode data{};
  std::unique_ptr<const SnNodeData, ReleaseData> committed;
  std::string text;
  std::string family;
  std::string features;
  std::string placeholderFamily;
  std::string image;
  std::vector<uint32_t> children;
  Area bounds{};
  float reach = 0;
  float pinX = 0;
  float pinY = 0;
  bool dirty = true;
  bool realized = false;
  bool changed = true;
  bool lazy = false;
  bool requested = false;
};

std::string packageName() {
  FILE* file = std::fopen("/proc/self/cmdline", "r");
  if (file == nullptr) return "";
  std::array<char, 256> buffer{};
  size_t length = std::fread(buffer.data(), 1, buffer.size() - 1, file);
  std::fclose(file);
  std::string name(buffer.data(), strnlen(buffer.data(), length));
  return name.substr(0, name.find(':'));
}

std::string copy(SnStr value) {
  return value.len == 0 ? std::string() : std::string(reinterpret_cast<const char*>(value.ptr), value.len);
}

void encodePath(std::vector<float>& out, const SnSvgPath& path) {
  out.insert(out.end(), path.transform, path.transform + 6);
  out.push_back(path.rule);
  out.push_back(static_cast<float>(path.verb_count));
  for (size_t i = 0; i < path.verb_count; ++i) out.push_back(path.verbs[i]);
  out.push_back(static_cast<float>(path.point_count));
  out.insert(out.end(), path.points, path.points + path.point_count * 2);
}

void encodeColor(std::vector<float>& out, SnColor color) {
  out.insert(out.end(), {color.r, color.g, color.b, color.a});
}

void encodePaint(std::vector<float>& out, const SnSvgPaint& paint) {
  out.push_back(paint.kind);
  if (paint.kind == 1) encodeColor(out, paint.color);
  if (paint.kind == 4) {
    out.insert(out.end(), paint.transform, paint.transform + 6);
    out.insert(out.end(), {static_cast<float>(paint.pixel_width), static_cast<float>(paint.pixel_height)});
  }
  if (paint.kind < 2 || paint.kind == 4) return;
  out.insert(out.end(), {paint.start[0], paint.start[1], paint.end[0], paint.end[1], paint.radius, paint.start_radius});
  out.insert(out.end(), paint.transform, paint.transform + 6);
  out.push_back(paint.spread);
  out.push_back(static_cast<float>(paint.stop_count));
  for (size_t i = 0; i < paint.stop_count; ++i) {
    encodeColor(out, paint.stops[i].color);
    out.push_back(paint.stops[i].offset);
  }
}

void encodeShadow(std::vector<float>& out, const SnShadow& shadow) {
  out.insert(out.end(), {shadow.x, shadow.y, shadow.blur, shadow.spread});
  encodeColor(out, shadow.color);
  out.push_back(shadow.inset ? 1.0f : 0.0f);
}

void encodeFilters(std::vector<float>& out, const SnFilter* filters, size_t count) {
  out.push_back(static_cast<float>(count));
  for (size_t i = 0; i < count; ++i) {
    const SnFilter& filter = filters[i];
    out.push_back(filter.kind);
    out.push_back(filter.amount);
    encodeShadow(out, filter.shadow);
    out.insert(out.end(), filter.matrix, filter.matrix + 20);
  }
}

void encodeLayer(std::vector<float>& out, const SnLayer& layer) {
  out.push_back(layer.kind);
  out.insert(out.end(), layer.tile, layer.tile + 4);
  out.insert(out.end(), {static_cast<float>(layer.repeat[0]), static_cast<float>(layer.repeat[1]),
                         static_cast<float>(layer.clip)});
  out.insert(out.end(), {layer.start[0], layer.start[1], layer.end[0], layer.end[1], layer.center[0],
                         layer.center[1], layer.radius[0], layer.radius[1], layer.angle});
  out.push_back(static_cast<float>(layer.stop_count));
  for (size_t stop = 0; stop < layer.stop_count; ++stop) {
    encodeColor(out, layer.stops[stop].color);
    out.push_back(layer.stops[stop].offset);
  }
  out.insert(out.end(), layer.step, layer.step + 2);
  out.insert(out.end(), layer.origin, layer.origin + 4);
  out.insert(out.end(), layer.position, layer.position + 4);
  out.push_back(layer.size_mode);
  out.insert(out.end(), layer.size, layer.size + 2);
  out.push_back(layer.resolution);
  out.push_back(layer.blend);
  out.push_back(layer.pixelated ? 1.0f : 0.0f);
  out.push_back(layer.unoriented ? 1.0f : 0.0f);
  out.push_back(static_cast<float>(layer.url.len));
  for (size_t byte = 0; byte < layer.url.len; ++byte) out.push_back(layer.url.ptr[byte]);
}

std::vector<float> encodePaint(const SnPaint& paint) {
  std::vector<float> out{static_cast<float>(paint.shadow_count)};
  for (size_t i = 0; i < paint.shadow_count; ++i) encodeShadow(out, paint.shadows[i]);
  out.push_back(static_cast<float>(paint.layer_count));
  for (size_t i = 0; i < paint.layer_count; ++i) encodeLayer(out, paint.layers[i]);
  encodeFilters(out, paint.filters, paint.filter_count);
  encodeFilters(out, paint.backdrop, paint.backdrop_count);
  out.insert(out.end(), paint.area, paint.area + 4);
  out.push_back(static_cast<float>(paint.edge_count));
  for (size_t i = 0; i < paint.edge_count; ++i) {
    const SnEdge& edge = paint.edges[i];
    out.push_back(edge.kind);
    out.insert(out.end(), edge.rect, edge.rect + 4);
    out.push_back(edge.width);
    out.insert(out.end(), edge.intervals, edge.intervals + 2);
    encodeColor(out, edge.color);
  }
  out.push_back(static_cast<float>(paint.hole_count));
  for (size_t i = 0; i < paint.hole_count; ++i) out.insert(out.end(), paint.holes[i], paint.holes[i] + 4);
  out.push_back(static_cast<float>(paint.clip_count));
  for (size_t i = 0; i < paint.clip_count; ++i) out.insert(out.end(), paint.clips[i], paint.clips[i] + 4);
  const SnBorderImage& border = paint.border_image;
  encodeLayer(out, border.layer);
  out.insert(out.end(), border.area, border.area + 4);
  out.insert(out.end(), border.slice, border.slice + 4);
  for (uint8_t percent : border.percent) out.push_back(percent);
  out.push_back(border.fill ? 1.0f : 0.0f);
  out.insert(out.end(), border.widths, border.widths + 4);
  out.insert(out.end(), {static_cast<float>(border.repeat[0]), static_cast<float>(border.repeat[1]), border.scale});
  return out;
}

std::vector<float> encodeTextPaint(const SnTextPaint& paint) {
  std::vector<float> out{static_cast<float>(paint.line_count)};
  for (size_t i = 0; i < paint.line_count; ++i) {
    const SnTextLine& line = paint.lines[i];
    out.insert(out.end(), {static_cast<float>(line.kind), line.over_text ? 1.0f : 0.0f, static_cast<float>(line.skip),
                           line.round ? 1.0f : 0.0f});
    encodeColor(out, line.color);
    out.insert(out.end(), line.rect, line.rect + 4);
    out.insert(out.end(), line.dash, line.dash + 2);
    out.insert(out.end(), {line.phase, line.center, line.band[0], line.band[1], line.dilation, line.thickness});
  }
  out.push_back(static_cast<float>(paint.shadow_count));
  for (size_t i = 0; i < paint.shadow_count; ++i) encodeShadow(out, paint.shadows[i]);
  encodeColor(out, paint.mark_color);
  out.insert(out.end(), {paint.mark_size, paint.mark_y, static_cast<float>(paint.mark.len)});
  for (size_t byte = 0; byte < paint.mark.len; ++byte) out.push_back(paint.mark.ptr[byte]);
  out.push_back(static_cast<float>(paint.gap_count));
  for (size_t i = 0; i < paint.gap_count; ++i) out.insert(out.end(), {static_cast<float>(paint.gaps[i]), paint.gap_sizes[i]});
  out.push_back(paint.stroke_width);
  encodeColor(out, paint.stroke_color);
  out.push_back(static_cast<float>(paint.highlight_count));
  for (size_t i = 0; i < paint.highlight_count; ++i) {
    const SnTextSpan& span = paint.highlights[i];
    out.insert(out.end(), {static_cast<float>(span.kind), span.x, span.y, span.width, span.height});
    encodeColor(out, span.color);
  }
  return out;
}

bool identity(const SnNode& node) {
  const float* t = node.transform;
  const float* p = node.perspective;
  return t[0] == 1 && t[1] == 0 && t[2] == 0 && t[3] == 1 && t[4] == 0 && t[5] == 0 && p[0] == 0 && p[1] == 0 &&
         p[2] == 1;
}

std::string encodeFaces(const SnFontFace& face) {
  std::string out = copy(face.family);
  auto number = [&out](float value) {
    out += '\x01';
    out += std::to_string(value);
  };
  number(face.weight[0]);
  number(face.weight[1]);
  number(face.style);
  out += '\x01';
  for (size_t i = 0; i < face.range_count; ++i) {
    if (i > 0) out += ',';
    out += std::to_string(face.ranges[i * 2]) + "-" + std::to_string(face.ranges[i * 2 + 1]);
  }
  out += '\x01';
  for (size_t i = 0; i < face.source_count; ++i) {
    const SnFontSource& source = face.sources[i];
    if (i > 0) out += '\x02';
    out += copy(source.url) + '\x03' + copy(source.format) + '\x03' + (source.local ? "1" : "0");
  }
  number(face.stretch[0]);
  number(face.stretch[1]);
  return out;
}

std::vector<float> encodeSvg(const SnSvg& svg) {
  std::vector<float> out{static_cast<float>(svg.count)};
  for (size_t i = 0; i < svg.count; ++i) {
    const SnSvgCommand& command = svg.commands[i];
    out.push_back(command.kind);
    if (command.kind == 2) {
      out.push_back(command.opacity);
      out.push_back(static_cast<float>(command.clip_count));
      for (size_t clip = 0; clip < command.clip_count; ++clip) encodePath(out, command.clips[clip]);
    }
    if (command.kind == 4) {
      out.insert(out.end(), command.rect, command.rect + 4);
      out.push_back(static_cast<float>(command.pixel_width));
      out.push_back(static_cast<float>(command.pixel_height));
    }
    if (command.kind == 5) {
      out.insert(out.end(), command.rect, command.rect + 4);
      out.insert(out.end(), command.path.transform, command.path.transform + 6);
      out.push_back(command.align);
      out.push_back(static_cast<float>((command.slice ? 1 : 0) | (command.path.rule & 2)));
      std::u16string href = utf16(command.text, command.text_len);
      out.push_back(static_cast<float>(href.size()));
      for (char16_t unit : href) out.push_back(static_cast<float>(unit));
    }
    if (command.kind == 6) {
      out.insert(out.end(), command.rect, command.rect + 2);
      out.insert(out.end(), command.path.transform, command.path.transform + 6);
      out.insert(out.end(), {command.font.size, static_cast<float>(command.font.weight), command.font.italic ? 1.0f : 0.0f,
                             command.font.letter_spacing});
      encodePaint(out, command.paint);
      encodePaint(out, command.stroke_paint);
      out.push_back(command.width);
      for (std::u16string value : {utf16(command.font.family.ptr, command.font.family.len), utf16(command.text, command.text_len),
                                   utf16(command.font.features.ptr, command.font.features.len)}) {
        out.push_back(static_cast<float>(value.size()));
        for (char16_t unit : value) out.push_back(static_cast<float>(unit));
      }
    }
    if (command.kind > 1) continue;
    encodePath(out, command.path);
    encodePaint(out, command.paint);
    if (command.kind == 0) continue;
    out.insert(out.end(), {command.width, static_cast<float>(command.cap), static_cast<float>(command.join), command.miter});
    out.push_back(static_cast<float>(command.dash_count));
    out.insert(out.end(), command.dashes, command.dashes + command.dash_count);
    out.push_back(command.dash_offset);
  }
  return out;
}

class Chunk : public jsi::MutableBuffer {
 public:
  explicit Chunk(std::vector<uint8_t> bytes) : bytes_(std::move(bytes)) {}
  size_t size() const override { return bytes_.size(); }
  uint8_t* data() override { return bytes_.data(); }

 private:
  std::vector<uint8_t> bytes_;
};

jmethodID nativeObserve = nullptr;

class NativeLink {
 public:
  enum class Home { Page, Worker };

  std::function<void()> beforeUi;

  NativeLink(JNIEnv* e, jobject owner, jmethodID observe, Home home)
      : isWorker_(home == Home::Worker), owner_(e->NewGlobalRef(owner)), observe_(observe) {
    e->GetJavaVM(&vm_);
    jclass type = e->GetObjectClass(owner);
    bind_ = e->GetMethodID(type, "nativeBind", "(Ljava/lang/String;Ljava/lang/String;)I");
    moduleOf_ = e->GetMethodID(type, "nativeModuleOf", "(Ljava/lang/String;)Ldev/nativium/NativeModule;");
    signaturesOf_ = e->GetMethodID(type, "nativeSignaturesOf", "(Ljava/lang/String;)[Ljava/lang/String;");
    if (!isWorker_) runsAnywhere_ = e->GetMethodID(type, "nativeRunsAnywhere", "(Ljava/lang/String;)Z");
    scratch_ = e->GetMethodID(type, "nativeScratch", "(Ljava/nio/ByteBuffer;)V");
    errorName_ = e->GetMethodID(type, "nativeErrorName", "(Ljava/lang/Throwable;)Ljava/lang/String;");
    errorMessage_ = e->GetMethodID(type, "nativeErrorMessage", "(Ljava/lang/Throwable;)Ljava/lang/String;");
    control_ = e->GetMethodID(type, "nativeControl", "(DI)D");
    e->DeleteLocalRef(type);
  }
  NativeLink(const NativeLink&) = delete;
  NativeLink& operator=(const NativeLink&) = delete;

  void release(JNIEnv* e) {
    for (jobject module : modules_) e->DeleteGlobalRef(module);
    modules_.clear();
    slots_.clear();
    e->DeleteGlobalRef(owner_);
    owner_ = nullptr;
  }

  jobject owner() const { return owner_; }

  void check(jsi::Runtime& rt, JNIEnv* e) { raise(rt, failure(e)); }

  void scratch(jsi::Runtime& rt, uint8_t* data, size_t size) {
    scratchData_ = data;
    scratchSize_ = size;
    raise(rt, run(isWorker_, [&](JNIEnv* e) {
      jobject buffer = e->NewDirectByteBuffer(data, static_cast<jlong>(size));
      e->CallVoidMethod(owner_, scratch_, buffer);
      e->DeleteLocalRef(buffer);
      return failure(e);
    }));
  }

  void observe(jsi::Runtime& rt, size_t id, bool active, double object, bool isDirect = false) {
    if (id >= slots_.size()) return;
    const Slot slot = slots_[id];
    raise(rt, run(slot.runsAnywhere, [&](JNIEnv* e) {
      e->CallVoidMethod(slot.module, observe_, static_cast<jint>(slot.local), active ? JNI_TRUE : JNI_FALSE,
                        static_cast<jdouble>(object));
      return failure(e);
    }, isDirect));
  }

  double control(jsi::Runtime& rt, double target, int op) {
    double result = 0;
    raise(rt, run(isWorker_, [&](JNIEnv* e) {
      result = e->CallDoubleMethod(owner_, control_, static_cast<jdouble>(target), static_cast<jint>(op));
      return failure(e);
    }));
    return result;
  }

  jsi::Value bind(jsi::Runtime& rt, const jsi::Value* args) {
    std::u16string name = args[0].asString(rt).utf16(rt);
    std::u16string hash = args[1].asString(rt).utf16(rt);
    jint base = -1;
    size_t known = slots_.size();
    std::vector<Slot> slots;
    raise(rt, run(isWorker_, [&](JNIEnv* e) {
      jstring nameText = javaString(e, name);
      jstring hashText = javaString(e, hash);
      base = e->CallIntMethod(owner_, bind_, nameText, hashText);
      if (!e->ExceptionCheck() && base >= 0 && static_cast<size_t>(base) >= known) slots = load(e, nameText);
      e->DeleteLocalRef(hashText);
      e->DeleteLocalRef(nameText);
      return failure(e);
    }));
    if (base < 0)
      nativium::detail::moduleError(rt, jsi::String::createFromUtf16(rt, name.data(), name.size()).utf8(rt), base);
    if (!slots.empty()) {
      slots_.resize(static_cast<size_t>(base));
      slots_.insert(slots_.end(), slots.begin(), slots.end());
    }
    return jsi::Value(static_cast<double>(base));
  }

  jsi::Value call(jsi::Runtime& rt, const jsi::Value* args, size_t count, bool isDirect = false) {
    auto id = static_cast<size_t>(args[0].asNumber());
    if (id >= slots_.size() || slots_[id].method == nullptr)
      throw jsi::JSError(rt, nativium::detail::callHost(rt, "nativeError", jsi::String::createFromAscii(rt, "NotFoundError"),
                                        jsi::String::createFromUtf8(rt, "no native slot " + std::to_string(id))));
    const Slot slot = slots_[id];
    nativium::detail::HeldBuffers buffers(rt);
    std::array<Argument, 16> values;
    size_t size = std::min(slot.args.size(), values.size());
    const jsi::Value none;
    for (size_t i = 0; i < size; ++i) {
      const jsi::Value& arg = i + 1 < count ? args[i + 1] : none;
      Argument& value = values[i];
      switch (slot.args[i]) {
        case 'D':
          value.number = arg.isNumber() ? arg.getNumber() : 0;
          break;
        case 'I':
          value.number = arg.isNumber() ? arg.getNumber() : NAN;
          if (!(value.number >= INT32_MIN && value.number <= INT32_MAX) || value.number != std::trunc(value.number))
            throw jsi::JSError(rt, nativium::detail::callHost(rt, "nativeError", jsi::String::createFromAscii(rt, "DataError"),
                                              jsi::String::createFromUtf8(rt, "argument " + std::to_string(i) + " is not a 32-bit integer")));
          break;
        case 'Z':
          value.number = arg.isBool() && arg.getBool() ? 1 : 0;
          break;
        case 'S':
          if (arg.isString()) value.text = arg.getString(rt).utf16(rt);
          break;
        case 'B':
        case 'N':
          if (arg.isObject()) value.bytes = buffers.hold(arg.getObject(rt)).value_or(nativium::detail::HeldBuffers::Bytes{});
          break;
        default:
          break;
      }
    }
    Result result;
    raise(rt, run(slot.runsAnywhere, [&](JNIEnv* e) {
      result = invoke(e, slot, values, size);
      return failure(e);
    }, isDirect));
    switch (slot.result) {
      case 'D':
      case 'I':
        return jsi::Value(result.number);
      case 'Z':
        return jsi::Value(result.number != 0);
      case 'S':
        if (!result.text) return jsi::Value::undefined();
        return jsi::String::createFromUtf16(rt, result.text->data(), result.text->size());
      case 'B':
        if (result.written) return jsi::Value(static_cast<double>(*result.written));
        if (!result.bytes) return jsi::Value::undefined();
        return jsi::Value(rt, jsi::ArrayBuffer(rt, std::make_shared<Chunk>(std::move(*result.bytes))));
      default:
        return jsi::Value::undefined();
    }
  }

 private:
  struct Slot {
    jobject module = nullptr;
    jmethodID method = nullptr;
    std::string args;
    char result = 'V';
    int32_t local = 0;
    bool runsAnywhere = false;
  };

  struct Argument {
    double number = 0;
    std::u16string text;
    nativium::detail::HeldBuffers::Bytes bytes;
  };

  struct Result {
    double number = 0;
    std::optional<std::u16string> text;
    std::optional<size_t> written;
    std::optional<std::vector<uint8_t>> bytes;
  };

  struct Failure {
    std::u16string name;
    std::u16string message;
  };

  template <typename Body>
  std::optional<Failure> run(bool isAnywhere, Body&& body, bool isDirect = false) {
    if (isAnywhere) return body(env());
    if (beforeUi && !isDirect) beforeUi();
    return threads::withUi([&] { return body(env()); });
  }

  JNIEnv* env() const {
    JNIEnv* e = nullptr;
    vm_->GetEnv(reinterpret_cast<void**>(&e), JNI_VERSION_1_6);
    return e;
  }

  std::optional<Failure> failure(JNIEnv* e) {
    jthrowable error = e->ExceptionOccurred();
    if (error == nullptr) return std::nullopt;
    e->ExceptionClear();
    auto name = static_cast<jstring>(e->CallObjectMethod(owner_, errorName_, error));
    if (name == nullptr && !e->ExceptionCheck()) {
      e->DeleteLocalRef(error);
      return std::nullopt;
    }
    auto message = static_cast<jstring>(e->CallObjectMethod(owner_, errorMessage_, error));
    e->DeleteLocalRef(error);
    Failure found{name == nullptr ? u"OperationError" : nativeString(e, name),
                  message == nullptr ? std::u16string() : nativeString(e, message)};
    if (name != nullptr) e->DeleteLocalRef(name);
    if (message != nullptr) e->DeleteLocalRef(message);
    return found;
  }

  static void raise(jsi::Runtime& rt, const std::optional<Failure>& failure) {
    if (!failure) return;
    const auto& [name, message] = *failure;
    jsi::Value value = nativium::detail::callHost(rt, "nativeError", jsi::String::createFromUtf16(rt, name.data(), name.size()),
                                  jsi::String::createFromUtf16(rt, message.data(), message.size()));
    throw jsi::JSError(rt, std::move(value));
  }

  static std::pair<std::string, char> parseSignature(const std::string& signature) {
    std::string args;
    size_t i = 1;
    auto kind = [&](size_t& at) {
      char c = signature[at];
      if (c == 'L') {
        size_t end = signature.find(';', at) + 1;
        bool isBuffer = signature.compare(at, end - at, "Ljava/nio/ByteBuffer;") == 0;
        at = end;
        return isBuffer ? 'N' : 'S';
      }
      if (c == '[') {
        at += 2;
        return 'B';
      }
      at += 1;
      return c;
    };
    while (i < signature.size() && signature[i] != ')') args.push_back(kind(i));
    i += 1;
    char result = i < signature.size() ? kind(i) : 'V';
    return {args, result};
  }

  std::vector<Slot> load(JNIEnv* e, jstring name) {
    std::vector<Slot> slots;
    jobject local = e->CallObjectMethod(owner_, moduleOf_, name);
    auto signatures = static_cast<jobjectArray>(e->CallObjectMethod(owner_, signaturesOf_, name));
    bool runsAnywhere = isWorker_ || e->CallBooleanMethod(owner_, runsAnywhere_, name) == JNI_TRUE;
    if (e->ExceptionCheck()) return slots;
    jobject module = e->NewGlobalRef(local);
    e->DeleteLocalRef(local);
    modules_.push_back(module);
    jclass type = e->GetObjectClass(module);
    jsize count = e->GetArrayLength(signatures);
    for (jsize index = 0; index < count && !e->ExceptionCheck(); ++index) {
      auto item = static_cast<jstring>(e->GetObjectArrayElement(signatures, index));
      const char* chars = e->GetStringUTFChars(item, nullptr);
      std::string signature(chars);
      e->ReleaseStringUTFChars(item, chars);
      e->DeleteLocalRef(item);
      Slot slot;
      slot.module = module;
      slot.local = index;
      slot.runsAnywhere = runsAnywhere;
      if (!signature.empty()) {
        std::string method = "__sn" + std::to_string(index);
        slot.method = e->GetMethodID(type, method.c_str(), signature.c_str());
        std::tie(slot.args, slot.result) = parseSignature(signature);
      }
      slots.push_back(slot);
    }
    e->DeleteLocalRef(type);
    e->DeleteLocalRef(signatures);
    return slots;
  }

  Result invoke(JNIEnv* e, const Slot& slot, const std::array<Argument, 16>& arguments, size_t size) {
    static uint8_t empty = 0;
    std::array<jvalue, 16> values{};
    std::array<jobject, 16> locals{};
    for (size_t i = 0; i < size; ++i) {
      const auto& [number, text, bytes] = arguments[i];
      switch (slot.args[i]) {
        case 'D':
          values[i].d = number;
          break;
        case 'I':
          values[i].i = static_cast<jint>(number);
          break;
        case 'Z':
          values[i].z = number != 0 ? JNI_TRUE : JNI_FALSE;
          break;
        case 'S':
          values[i].l = locals[i] = javaString(e, text);
          break;
        case 'N':
          values[i].l = locals[i] =
              e->NewDirectByteBuffer(bytes.length > 0 ? bytes.data : &empty, static_cast<jlong>(bytes.length));
          break;
        case 'B': {
          jbyteArray copy = e->NewByteArray(static_cast<jsize>(bytes.length));
          if (bytes.length > 0)
            e->SetByteArrayRegion(copy, 0, static_cast<jsize>(bytes.length), reinterpret_cast<const jbyte*>(bytes.data));
          values[i].l = locals[i] = copy;
          break;
        }
        default:
          break;
      }
    }
    Result result;
    jobject object = nullptr;
    switch (slot.result) {
      case 'D':
        result.number = e->CallDoubleMethodA(slot.module, slot.method, values.data());
        break;
      case 'I':
        result.number = e->CallIntMethodA(slot.module, slot.method, values.data());
        break;
      case 'Z':
        result.number = e->CallBooleanMethodA(slot.module, slot.method, values.data()) == JNI_TRUE ? 1 : 0;
        break;
      case 'S':
      case 'B':
        object = e->CallObjectMethodA(slot.module, slot.method, values.data());
        break;
      default:
        e->CallVoidMethodA(slot.module, slot.method, values.data());
    }
    for (jobject local : locals)
      if (local != nullptr) e->DeleteLocalRef(local);
    if (object == nullptr) return result;
    if (!e->ExceptionCheck()) {
      if (slot.result == 'S') {
        result.text = nativeString(e, static_cast<jstring>(object));
      } else {
        auto bytes = static_cast<jbyteArray>(object);
        auto length = static_cast<size_t>(e->GetArrayLength(bytes));
        bool fits = scratchData_ != nullptr && length <= scratchSize_;
        uint8_t* target = fits ? scratchData_ : result.bytes.emplace(length).data();
        e->GetByteArrayRegion(bytes, 0, static_cast<jsize>(length), reinterpret_cast<jbyte*>(target));
        if (fits) result.written = length;
      }
    }
    e->DeleteLocalRef(object);
    return result;
  }

  JavaVM* vm_ = nullptr;
  bool isWorker_;
  jobject owner_;
  jmethodID observe_;
  jmethodID bind_;
  jmethodID moduleOf_;
  jmethodID signaturesOf_;
  jmethodID runsAnywhere_ = nullptr;
  jmethodID scratch_;
  jmethodID errorName_;
  jmethodID errorMessage_;
  jmethodID control_;
  std::vector<Slot> slots_;
  std::vector<jobject> modules_;
  uint8_t* scratchData_ = nullptr;
  size_t scratchSize_ = 0;
};

class AndroidWorkerNative final : public nativium::WorkerNative {
 public:
  AndroidWorkerNative(JavaVM* vm, std::shared_ptr<nativium::WorkerPort> port)
      : vm_(vm), port_(new std::shared_ptr<nativium::WorkerPort>(std::move(port))) {}
  AndroidWorkerNative(const AndroidWorkerNative&) = delete;
  AndroidWorkerNative& operator=(const AndroidWorkerNative&) = delete;

  ~AndroidWorkerNative() override {
    if (link_ != nullptr) {
      JNIEnv* e = env();
      jclass type = e->GetObjectClass(link_->owner());
      jmethodID close = e->GetMethodID(type, "close", "()V");
      e->DeleteLocalRef(type);
      e->CallVoidMethod(link_->owner(), close);
      if (e->ExceptionCheck()) e->ExceptionClear();
      link_->release(e);
    }
    delete port_;
  }

  jlong handle() const { return reinterpret_cast<jlong>(port_); }

  void release() override {
    JNIEnv* e = env();
    if (link_ == nullptr || e == nullptr) return;
    jclass type = e->GetObjectClass(link_->owner());
    jmethodID release = e->GetMethodID(type, "release", "()V");
    e->DeleteLocalRef(type);
    e->CallVoidMethod(link_->owner(), release);
    if (e->ExceptionCheck()) e->ExceptionClear();
  }

  void open(JNIEnv* e, jobject natives) { link_ = std::make_unique<NativeLink>(e, natives, nativeObserve, NativeLink::Home::Worker); }

  jsi::Value bind(jsi::Runtime& rt, const jsi::Value* args) override { return link_->bind(rt, args); }

  jsi::Value call(jsi::Runtime& rt, const jsi::Value* args, size_t count) override {
    return link_->call(rt, args, count);
  }

  void observe(jsi::Runtime& rt, uint32_t slot, bool active, double object) override {
    link_->observe(rt, slot, active, object);
  }

  double control(jsi::Runtime& rt, double target, int op) override { return link_->control(rt, target, op); }

  void scratch(jsi::Runtime& rt, const std::shared_ptr<nativium::detail::Scratch>& scratch) override {
    link_->scratch(rt, scratch->data(), scratch->size());
  }

 private:
  JNIEnv* env() const {
    JNIEnv* e = nullptr;
    vm_->GetEnv(reinterpret_cast<void**>(&e), JNI_VERSION_1_6);
    return e;
  }

  JavaVM* vm_;
  std::shared_ptr<nativium::WorkerPort>* port_;
  std::unique_ptr<NativeLink> link_;
};

struct AppClasses {
  JavaVM* vm;
  jclass type;
  jmethodID within;
};

AppClasses appClasses;

void withAppClasses(const std::function<void()>& body) {
  JNIEnv* env = nullptr;
  appClasses.vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6);
  env->CallStaticVoidMethod(appClasses.type, appClasses.within, reinterpret_cast<jlong>(&body));
}

class BlockingFetch {
 public:
  BlockingFetch(JNIEnv* env, jobject owner) {
    env->GetJavaVM(&vm_);
    owner_ = env->NewGlobalRef(owner);
    jclass type = env->GetObjectClass(owner);
    method_ = env->GetMethodID(type, "workerScript", "(Ljava/lang/String;[Ljava/lang/String;)[B");
    request_ = env->GetMethodID(type, "requestSync", "(Ljava/lang/String;Ljava/lang/String;[Ljava/lang/String;[BDZ)[Ljava/lang/Object;");
    subtle_ = env->GetMethodID(type, "subtle", "(Ljava/lang/String;[[B)[[B");
    intlData_ = env->GetMethodID(type, "intlData", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
    workerNatives_ = env->GetMethodID(type, "workerNatives", "(J)Ldev/nativium/WorkerNatives;");
    env->DeleteLocalRef(type);
  }

  std::unique_ptr<nativium::WorkerNative> natives(std::shared_ptr<nativium::WorkerPort> port) const {
    JNIEnv* env = nullptr;
    vm_->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6);
    auto native = std::make_unique<AndroidWorkerNative>(vm_, std::move(port));
    jobject natives = env->CallObjectMethod(owner_, workerNatives_, native->handle());
    if (env->ExceptionCheck() || natives == nullptr) {
      env->ExceptionClear();
      return nullptr;
    }
    native->open(env, natives);
    env->DeleteLocalRef(natives);
    return native;
  }
  jobject owner() const { return owner_; }

  BlockingFetch(const BlockingFetch&) = delete;
  BlockingFetch& operator=(const BlockingFetch&) = delete;

  ~BlockingFetch() {
    JNIEnv* env = nullptr;
    bool attached = false;
    if (vm_->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) {
      if (vm_->AttachCurrentThread(&env, nullptr) != JNI_OK) return;
      attached = true;
    }
    env->DeleteGlobalRef(owner_);
    if (attached) vm_->DetachCurrentThread();
  }

  void attach() const {
    JNIEnv* env = nullptr;
    vm_->AttachCurrentThread(&env, nullptr);
  }

  void detach() const { vm_->DetachCurrentThread(); }

  std::optional<std::vector<uint8_t>> fetch(const std::string& url, std::string& redirect) const {
    JNIEnv* env = nullptr;
    if (vm_->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) return std::nullopt;
    jstring address = env->NewStringUTF(url.c_str());
    jclass textType = env->FindClass("java/lang/String");
    jobjectArray target = env->NewObjectArray(1, textType, nullptr);
    env->DeleteLocalRef(textType);
    auto bytes = static_cast<jbyteArray>(env->CallObjectMethod(owner_, method_, address, target));
    env->DeleteLocalRef(address);
    if (env->ExceptionCheck()) {
      env->ExceptionClear();
      env->DeleteLocalRef(target);
      return std::nullopt;
    }
    auto location = static_cast<jstring>(env->GetObjectArrayElement(target, 0));
    env->DeleteLocalRef(target);
    if (location != nullptr) {
      const char* text = env->GetStringUTFChars(location, nullptr);
      redirect = text;
      env->ReleaseStringUTFChars(location, text);
      env->DeleteLocalRef(location);
    }
    if (bytes == nullptr) return std::nullopt;
    std::vector<uint8_t> out(static_cast<size_t>(env->GetArrayLength(bytes)));
    env->GetByteArrayRegion(bytes, 0, static_cast<jsize>(out.size()), reinterpret_cast<jbyte*>(out.data()));
    env->DeleteLocalRef(bytes);
    return out;
  }

  nativium::SubtleReply subtle(const std::string& op, const std::vector<std::vector<uint8_t>>& args) const {
    nativium::SubtleReply reply;
    JNIEnv* env = nullptr;
    if (vm_->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) {
      reply.error = "OperationError";
      return reply;
    }
    jclass bytesType = env->FindClass("[B");
    jobjectArray input = env->NewObjectArray(static_cast<jsize>(args.size()), bytesType, nullptr);
    env->DeleteLocalRef(bytesType);
    for (size_t i = 0; i < args.size(); i++) {
      jbyteArray item = env->NewByteArray(static_cast<jsize>(args[i].size()));
      env->SetByteArrayRegion(item, 0, static_cast<jsize>(args[i].size()), reinterpret_cast<const jbyte*>(args[i].data()));
      env->SetObjectArrayElement(input, static_cast<jsize>(i), item);
      env->DeleteLocalRef(item);
    }
    jstring name = env->NewStringUTF(op.c_str());
    auto output = static_cast<jobjectArray>(env->CallObjectMethod(owner_, subtle_, name, input));
    env->DeleteLocalRef(name);
    env->DeleteLocalRef(input);
    if (env->ExceptionCheck() || output == nullptr) {
      env->ExceptionClear();
      reply.error = "OperationError";
      return reply;
    }
    std::vector<std::vector<uint8_t>> parts;
    jsize count = env->GetArrayLength(output);
    for (jsize i = 0; i < count; i++) {
      auto item = static_cast<jbyteArray>(env->GetObjectArrayElement(output, i));
      std::vector<uint8_t> bytes(static_cast<size_t>(env->GetArrayLength(item)));
      env->GetByteArrayRegion(item, 0, static_cast<jsize>(bytes.size()), reinterpret_cast<jbyte*>(bytes.data()));
      env->DeleteLocalRef(item);
      parts.push_back(std::move(bytes));
    }
    env->DeleteLocalRef(output);
    if (parts.empty() || parts[0].empty() || parts[0][0] != 0) {
      reply.error = parts.size() >= 2 ? std::string(parts[1].begin(), parts[1].end()) : "OperationError";
      return reply;
    }
    reply.results.assign(std::make_move_iterator(parts.begin() + 1), std::make_move_iterator(parts.end()));
    return reply;
  }

  std::u16string intlData(const std::string& kind, const std::string& tag, const std::string& request) const {
    JNIEnv* env = nullptr;
    if (vm_->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) return {};
    std::array<jstring, 3> args{};
    const std::array<const std::string*, 3> values{&kind, &tag, &request};
    for (size_t index = 0; index < args.size(); index++)
      args[index] = javaString(env, reinterpret_cast<const uint8_t*>(values[index]->data()), values[index]->size());
    auto text = static_cast<jstring>(env->CallObjectMethod(owner_, intlData_, args[0], args[1], args[2]));
    for (jstring arg : args) env->DeleteLocalRef(arg);
    if (env->ExceptionCheck()) {
      env->ExceptionClear();
      return {};
    }
    if (text == nullptr) return {};
    std::u16string out = nativeString(env, text);
    env->DeleteLocalRef(text);
    return out;
  }

  nativium::SyncReply request(const nativium::SyncRequest& request) const {
    JNIEnv* env = nullptr;
    if (vm_->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) return {R"({"error":"no JNI environment"})", {}};
    auto text = [env](const std::string& value) {
      return javaString(env, reinterpret_cast<const uint8_t*>(value.data()), value.size());
    };
    jstring method = text(request.method);
    jstring url = text(request.url);
    jclass stringType = env->FindClass("java/lang/String");
    jobjectArray headers = env->NewObjectArray(static_cast<jsize>(request.headers.size() * 2), stringType, nullptr);
    env->DeleteLocalRef(stringType);
    jsize index = 0;
    for (const auto& [name, value] : request.headers) {
      for (const std::string* part : {&name, &value}) {
        jstring item = text(*part);
        env->SetObjectArrayElement(headers, index++, item);
        env->DeleteLocalRef(item);
      }
    }
    jbyteArray body = nullptr;
    if (request.body) {
      body = env->NewByteArray(static_cast<jsize>(request.body->size()));
      env->SetByteArrayRegion(body, 0, static_cast<jsize>(request.body->size()), reinterpret_cast<const jbyte*>(request.body->data()));
    }
    auto reply = static_cast<jobjectArray>(
        env->CallObjectMethod(owner_, request_, method, url, headers, body, request.timeout, static_cast<jboolean>(request.credentials)));
    for (jobject ref : {static_cast<jobject>(method), static_cast<jobject>(url), static_cast<jobject>(headers), static_cast<jobject>(body)}) {
      if (ref != nullptr) env->DeleteLocalRef(ref);
    }
    if (env->ExceptionCheck() || reply == nullptr) {
      env->ExceptionClear();
      return {R"({"error":"the request failed"})", {}};
    }
    auto json = static_cast<jstring>(env->GetObjectArrayElement(reply, 0));
    auto bytes = static_cast<jbyteArray>(env->GetObjectArrayElement(reply, 1));
    nativium::SyncReply out;
    const char* chars = env->GetStringUTFChars(json, nullptr);
    out.json = chars;
    env->ReleaseStringUTFChars(json, chars);
    if (bytes != nullptr) {
      out.body.resize(static_cast<size_t>(env->GetArrayLength(bytes)));
      env->GetByteArrayRegion(bytes, 0, static_cast<jsize>(out.body.size()), reinterpret_cast<jbyte*>(out.body.data()));
      env->DeleteLocalRef(bytes);
    }
    env->DeleteLocalRef(json);
    env->DeleteLocalRef(reply);
    return out;
  }

 private:
  JavaVM* vm_ = nullptr;
  jobject owner_ = nullptr;
  jmethodID method_ = nullptr;
  jmethodID request_ = nullptr;
  jmethodID subtle_ = nullptr;
  jmethodID intlData_ = nullptr;
  jmethodID workerNatives_ = nullptr;
};

std::shared_ptr<const nativium::WorkerPlatform> workerPlatform(const std::shared_ptr<BlockingFetch>& scripts) {
  auto platform = std::make_shared<nativium::WorkerPlatform>();
  platform->name = "android";
  platform->units = {{"webgpu", "libnativium_gpu.so"},
                     {"wasm", "libnativium_wasm.so"},
                     {"audio", "libnativium_audio.so"},
                     {"webrtc", "libnativium_webrtc.so"}};
  platform->fetch = [scripts](const std::string& url, std::string& redirect) -> std::shared_ptr<const facebook::jsi::Buffer> {
    std::optional<std::vector<uint8_t>> bytes = scripts->fetch(url, redirect);
    return bytes ? std::make_shared<nativium::detail::Bytes>(std::move(*bytes)) : nullptr;
  };
  platform->request = [scripts](const nativium::SyncRequest& request) { return scripts->request(request); };
  platform->log = [](nativium::LogLevel level, const std::string& message) {
    static const int priorities[] = {ANDROID_LOG_INFO, ANDROID_LOG_INFO, ANDROID_LOG_DEBUG, ANDROID_LOG_WARN,
                                     ANDROID_LOG_ERROR};
    __android_log_print(priorities[static_cast<int>(level)], TAG, "%s", message.c_str());
  };
  platform->random = [](uint8_t* bytes, size_t length) {
    size_t filled = 0;
    while (filled < length) {
      ssize_t got = getrandom(bytes + filled, length - filled, 0);
      if (got < 0) {
        if (errno == EINTR) continue;
        return false;
      }
      filled += static_cast<size_t>(got);
    }
    return true;
  };
  platform->subtle = [scripts](const std::string& op, const std::vector<std::vector<uint8_t>>& args) { return scripts->subtle(op, args); };
  platform->intlData = [scripts](const std::string& kind, const std::string& tag, const std::string& request) {
    return scripts->intlData(kind, tag, request);
  };
  platform->aroundThread = [scripts](const std::function<void()>& body) {
    scripts->attach();
    withAppClasses(body);
    scripts->detach();
  };
  platform->native = [scripts](std::shared_ptr<nativium::WorkerPort> port) { return scripts->natives(std::move(port)); };
  return platform;
}

struct ReleaseCommit {
  void operator()(SnCommit* commit) const { sn_commit_free(commit); }
};

struct ReleaseRef {
  JavaVM* vm = nullptr;
  void operator()(jobject ref) const {
    JNIEnv* env = nullptr;
    vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6);
    env->DeleteGlobalRef(ref);
  }
};

struct Commit {
  uint64_t order = 0;
  std::unique_ptr<SnCommit, ReleaseCommit> frame;
  bool hasChanges = false;
  bool printing = false;
  std::unique_ptr<_jobject, ReleaseRef> fonts;
};

struct Renderer {
  JavaVM* vm = nullptr;
  std::unique_ptr<_jobject, ReleaseRef> owner;
  jmethodID render;
  jmethodID playTracks;
  jmethodID wantImages;
  jmethodID scrollTo;
  jmethodID showFonts;
  bool isOpen = true;
  uint64_t applied = 0;
  std::vector<Commit> waiting;
  bool isDrawing = false;
  bool again = false;
  std::unordered_map<uint32_t, std::pair<float, float>> scrolls;
#ifdef NATIVIUM_CDP
  std::function<void()> duringDraw;
#endif
  bool printing = false;
  bool hasSize = false;
  float viewportWidth = 0;
  float viewportHeight = 0;
  std::unordered_map<uint32_t, Node> model;
  std::vector<uint32_t> roots;
  std::unordered_set<uint32_t> shown;
  uint32_t transitionRoot = NONE;
  uint32_t focusedId = NONE;
  std::unordered_set<uint32_t> pinned;
  std::unordered_set<uint32_t> reorder;
  std::unordered_set<uint32_t> stale;
  std::vector<std::vector<uint8_t>> readerUpdates;
  std::unordered_map<uint32_t, std::unique_ptr<const SnSnap, ReleaseSnap>> snaps;
  std::unordered_map<uint32_t, std::unique_ptr<const SnPin, ReleasePin>> pins;
  std::unique_ptr<SnHits, ReleaseHits> hits;
  int32_t theme = 0;
  int32_t sentTheme = 0;
  int32_t viewportMode = 0;
  uint32_t body = NONE;
  std::vector<int32_t> frame;
  std::vector<const Node*> emitted;
  std::vector<int32_t> removed;
  std::vector<int32_t> loads;
  std::vector<int32_t> cancels;

  JNIEnv* env() const {
    JNIEnv* env = nullptr;
    vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6);
    return env;
  }

  void apply(Commit commit) {
    threads::requireUi();
    waiting.push_back(std::move(commit));
    draw();
  }

  void draw() {
    threads::requireUi();
    if (isDrawing) {
      again = true;
      return;
    }
    isDrawing = true;
    do {
      again = false;
      std::vector<Commit> commits = std::exchange(waiting, {});
      if (commits.empty()) show();
      for (const Commit& commit : commits) accept(commit);
    } while (again);
    isDrawing = false;
  }

  void show() {
    if (!isOpen) return;
#ifdef NATIVIUM_CDP
    if (duringDraw) std::exchange(duringDraw, nullptr)();
#endif
    cull();
    deliver();
  }

  void accept(const Commit& commit) {
    if (!isOpen) return;
    if (commit.order <= applied) {
      threads::fail("a frame arrived after a newer one");
      return;
    }
    applied = commit.order;
    printing = commit.printing;
    const SnCommit* frame = commit.frame.get();
    theme = argb(sn_commit_theme_color(frame));
    body = sn_commit_body(frame);
    viewportMode = sn_commit_viewport_fit(frame) | sn_commit_keyboard_mode(frame) << 4;
    if (commit.fonts != nullptr) env()->CallVoidMethod(owner.get(), showFonts, commit.fonts.get());
    if (commit.hasChanges) pull(frame);
    show();
    sendTracks(frame);
    for (size_t i = 0; i < sn_commit_scroll_count(frame); ++i) {
      uint32_t id = 0;
      float offset[2] = {0, 0};
      sn_commit_scroll(frame, i, &id, offset);
      env()->CallVoidMethod(owner.get(), scrollTo, static_cast<jint>(id), offset[0], offset[1]);
    }
  }

  bool resize(float width, float height) {
    bool resized = hasSize && (width != viewportWidth || height != viewportHeight);
    hasSize = true;
    viewportWidth = width;
    viewportHeight = height;
    return resized;
  }

  void present(uint32_t id, bool isShown) {
    if (isShown) {
      shown.insert(id);
      return;
    }
    shown.erase(id);
    Node* node = find(id);
    if (node != nullptr && node->realized) unrealize(*node, true);
  }

  void scroll(uint32_t id, float x, float y) {
    if (x == 0 && y == 0) scrolls.erase(id);
    else scrolls[id] = {x, y};
    repin();
    draw();
  }

  void loadLazyImages() {
    for (auto& [id, node] : model) {
      if (node.lazy) ask(node);
    }
    draw();
  }

  std::vector<uint32_t> ids() const {
    std::vector<uint32_t> out;
    out.reserve(model.size());
    for (const auto& entry : model) out.push_back(entry.first);
    return out;
  }

  std::pair<float, float> scrollOf(uint32_t id) const {
    auto found = scrolls.find(id);
    return found == scrolls.end() ? std::pair<float, float>{0, 0} : found->second;
  }

  void sendTracks(const SnCommit* commit) {
    SnTracks list = sn_commit_tracks(commit);
    if (list.count == 0) return;
    std::vector<double> data;
    double base = std::chrono::duration<double, std::milli>(origin().time_since_epoch()).count();
    for (size_t i = 0; i < list.count; ++i) {
      const SnTrack& track = list.tracks[i];
      size_t stride = track.property == 0 ? 9 : 1;
      bool scrolled = track.scroller != NONE;
      auto [scrollX, scrollY] = scrollOf(track.scroller);
      data.insert(data.end(), {static_cast<double>(track.node), static_cast<double>(track.property),
                               static_cast<double>(track.count), scrolled ? track.begin : track.begin + base, track.period,
                               track.repeat, track.has_after ? 1.0 : 0.0, scrolled ? static_cast<double>(track.scroller) : -1.0,
                               track.vertical ? 1.0 : 0.0, std::fabs(track.vertical ? scrollY : scrollX)});
      if (track.count == 0) continue;
      data.insert(data.end(), track.before, track.before + stride);
      if (track.has_after) data.insert(data.end(), track.after, track.after + stride);
      data.insert(data.end(), track.times, track.times + track.count);
      data.insert(data.end(), track.values, track.values + track.count * stride);
    }
    JNIEnv* e = env();
    jdoubleArray array = e->NewDoubleArray(static_cast<jsize>(data.size()));
    e->SetDoubleArrayRegion(array, 0, static_cast<jsize>(data.size()), data.data());
    e->CallVoidMethod(owner.get(), playTracks, array);
    e->DeleteLocalRef(array);
  }

  Node* find(uint32_t id) {
    auto found = model.find(id);
    return found == model.end() ? nullptr : &found->second;
  }

  std::vector<uint32_t>* childrenOf(uint32_t parent) {
    if (parent == NONE) return &roots;
    Node* node = find(parent);
    return node == nullptr ? nullptr : &node->children;
  }

  void markDirty(uint32_t id) {
    while (id != NONE) {
      Node* node = find(id);
      if (node == nullptr || node->dirty) return;
      node->dirty = true;
      id = node->data.parent;
    }
  }

  void detachChild(uint32_t parent, uint32_t id) {
    auto* children = childrenOf(parent);
    if (children == nullptr) return;
    auto found = std::find(children->begin(), children->end(), id);
    if (found != children->end()) children->erase(found);
    markDirty(parent);
  }

  void unrealize(Node& node, bool top) {
    node.realized = false;
    if (top) removed.push_back(static_cast<int32_t>(node.data.id));
    for (uint32_t child : node.children) {
      Node* found = find(child);
      if (found != nullptr && found->realized) unrealize(*found, false);
    }
  }

  void forget(uint32_t id, const std::unordered_set<uint32_t>& gone) {
    Node* node = find(id);
    if (node == nullptr) return;
    if (node->realized) removed.push_back(static_cast<int32_t>(id));
    if (node->requested) cancels.push_back(static_cast<int32_t>(id));
    if (focusedId == id) focusedId = NONE;
    if (transitionRoot == id) transitionRoot = NONE;
    if (gone.count(node->data.parent) == 0) detachChild(node->data.parent, id);
    model.erase(id);
  }

  const SnNodeData* dataOf(uint32_t id) {
    threads::requireUi();
    Node* node = find(id);
    return node == nullptr ? nullptr : node->committed.get();
  }

  void take(const SnNode& source, const SnNodeData* data, std::vector<uint32_t>& images) {
    auto [entry, created] = model.try_emplace(source.id);
    Node& node = entry->second;
    node.committed.reset(data);
    uint32_t oldParent = node.data.parent;
    uint32_t oldIndex = node.data.index;
    int32_t oldOrder = node.data.paint_order;
    std::string image = copy(source.image);
    if (created || image != node.image) {
      if (node.requested) cancels.push_back(static_cast<int32_t>(source.id));
      node.requested = false;
      node.image = std::move(image);
      if (!node.image.empty() && node.image.rfind("nativium-snapshot:", 0) != 0) images.push_back(source.id);
    }
    if (source.parent == NONE && copy(source.tag) == "::view-transition") transitionRoot = source.id;
    node.data = source;
    node.data.tag = node.data.text = node.data.font.family = node.data.font.features = node.data.image =
        node.data.placeholder_font.family = node.data.placeholder_font.features = SnStr{nullptr, 0};
    node.text = copy(source.text);
    node.family = copy(source.font.family);
    node.features = copy(source.font.features);
    node.placeholderFamily = copy(source.placeholder_font.family);
    node.changed = true;
    if (source.focused) {
      focusedId = source.id;
    } else if (focusedId == source.id) {
      focusedId = NONE;
    }
    if (created || oldParent != source.parent) {
      if (!created) {
        detachChild(oldParent, source.id);
        if (node.realized) unrealize(node, true);
      }
      if (auto* children = childrenOf(source.parent)) children->push_back(source.id);
      reorder.insert(source.parent);
    } else if (oldIndex != source.index || oldOrder != source.paint_order) {
      reorder.insert(source.parent);
    }
    node.reach = std::fmax(0.0f, source.outline_style == 0 ? 0.0f : source.outline_width + source.outline_offset);
    if (source.outline_style == 1) node.reach = std::fmax(node.reach, source.outline_offset + 3);
    if (source.effects & 5) {
      SnPaint paint = sn_node_data_paint(data);
      for (size_t i = 0; i < paint.shadow_count; ++i) {
        const SnShadow& shadow = paint.shadows[i];
        if (shadow.inset) continue;
        node.reach = std::fmax(node.reach, std::fmax(std::fabs(shadow.x), std::fabs(shadow.y)) + shadow.blur + shadow.spread);
      }
      float spill = 0;
      for (size_t i = 0; i < paint.filter_count; ++i) {
        const SnFilter& filter = paint.filters[i];
        if (filter.kind == 0) spill += filter.amount * 3;
        if (filter.kind == 9) spill += std::fmax(std::fabs(filter.shadow.x), std::fabs(filter.shadow.y)) + filter.shadow.blur * 1.5f;
        if (filter.kind == 10) spill += filter.amount;
      }
      node.reach += spill;
    }
    node.dirty = false;
    markDirty(source.id);
  }

  std::array<jint, 3> hit(uint32_t surface, float x, float y, const std::vector<uint32_t>& played = {},
                          const std::vector<float>& transforms = {}) const {
    threads::requireUi();
    if (hits == nullptr) return {-1, -1, 0};
    std::vector<uint32_t> ids;
    std::vector<float> offsets;
    for (const auto& [id, offset] : scrolls) {
      ids.push_back(id);
      offsets.insert(offsets.end(), {offset.first, offset.second});
    }
    SnShown now{ids.data(), offsets.data(), ids.size(), played.data(), transforms.data(), played.size()};
    SnHit found = sn_hits_at(hits.get(), surface, x, y, now);
    return {static_cast<jint>(found.target), static_cast<jint>(found.resizer), found.touch_action};
  }

  void pull(const SnCommit* commit) {
    if (SnHits* next = sn_commit_hits(commit)) hits.reset(next);
    SnChanges changes = sn_commit_changes(commit);
    std::unordered_set<uint32_t> gone(changes.removed, changes.removed + changes.removed_count);
    for (uint32_t id : gone) forget(id, gone);
    std::vector<uint32_t> images;
    for (size_t i = 0; i < changes.count; ++i) take(changes.nodes[i], sn_commit_node_data(commit, i), images);
    SnIds captures = sn_commit_stale_captures(commit);
    stale.insert(captures.ptr, captures.ptr + captures.len);
    for (size_t i = 0; i < sn_commit_snap_count(commit); ++i) {
      uint32_t id = 0;
      const SnSnap* snap = sn_commit_snap(commit, i, &id);
      if (snap == nullptr) snaps.erase(id);
      else snaps[id].reset(snap);
    }
    for (size_t i = 0; i < sn_commit_pin_count(commit); ++i) {
      uint32_t id = 0;
      const SnPin* pin = sn_commit_pin(commit, i, &id);
      if (pin == nullptr) {
        pins.erase(id);
        repin(id, 0, 0);
      } else {
        pins[id].reset(pin);
      }
    }
    repin();
    SnBytes a11y = sn_commit_a11y(commit);
    if (sn_commit_a11y_full(commit)) readerUpdates.clear();
    if (a11y.len > 0) readerUpdates.emplace_back(a11y.ptr, a11y.ptr + a11y.len);
    for (uint32_t parent : reorder) {
      auto* children = childrenOf(parent);
      if (children == nullptr) continue;
      std::sort(children->begin(), children->end(),
                [this](uint32_t a, uint32_t b) {
                  const SnNode& left = model[a].data;
                  const SnNode& right = model[b].data;
                  return left.paint_order != right.paint_order ? left.paint_order < right.paint_order
                                                               : left.index < right.index;
                });
    }
    reorder.clear();
    static const std::string loading = "loading";
    for (uint32_t id : images) {
      Node& node = model[id];
      SnStr value = sn_node_data_attribute(node.committed.get(), {reinterpret_cast<const uint8_t*>(loading.data()), loading.size()});
      node.lazy = value.len == 4 && std::equal(value.ptr, value.ptr + 4, "lazy",
                                               [](uint8_t a, char b) { return std::tolower(a) == b; });
      if (!node.lazy) ask(node);
    }
    SnStr wanted = sn_commit_wanted_images(commit);
    if (wanted.len > 0) {
      JNIEnv* e = env();
      jstring text = javaString(e, wanted.ptr, wanted.len);
      e->CallVoidMethod(owner.get(), wantImages, text);
      e->DeleteLocalRef(text);
    }
  }

  void ask(Node& node) {
    if (node.requested || node.image.empty()) return;
    node.requested = true;
    loads.push_back(static_cast<int32_t>(node.data.id));
  }

  const Area& bounds(Node& node) {
    if (!node.dirty) return node.bounds;
    Area area{-node.reach, -node.reach, node.data.width + node.reach, node.data.height + node.reach};
    if (!node.data.clips && (node.data.scroll == 0 || node.data.id == 0)) {
      for (uint32_t id : node.children) {
        Node& child = model[id];
        const Area inner = placed(child);
        area.left = std::fmin(area.left, inner.left);
        area.top = std::fmin(area.top, inner.top);
        area.right = std::fmax(area.right, inner.right);
        area.bottom = std::fmax(area.bottom, inner.bottom);
      }
    }
    node.bounds = area;
    node.dirty = false;
    return node.bounds;
  }

  void repin(uint32_t id, float x, float y) {
    Node* node = find(id);
    if (node == nullptr || (node->pinX == x && node->pinY == y)) return;
    node->pinX = x;
    node->pinY = y;
    node->changed = true;
    markDirty(id);
  }

  void repin() {
    std::vector<float> offsets;
    for (const auto& [id, pin] : pins) {
      SnIds scrollers = sn_pin_scrollers(pin.get());
      offsets.clear();
      for (size_t i = 0; i < scrollers.len; ++i) {
        auto [x, y] = scrollOf(scrollers.ptr[i]);
        offsets.push_back(x);
        offsets.push_back(y);
      }
      float shift[2] = {0, 0};
      sn_pin_shift(pin.get(), offsets.data(), shift);
      repin(id, shift[0], shift[1]);
    }
  }

  Area placed(Node& child) {
    Area inner = bounds(child);
    const float* t = child.data.transform;
    const float* p = child.data.perspective;
    if (!identity(child.data)) {
      float xs[4] = {inner.left, inner.right, inner.left, inner.right};
      float ys[4] = {inner.top, inner.top, inner.bottom, inner.bottom};
      Area mapped{INFINITY, INFINITY, -INFINITY, -INFINITY};
      for (int i = 0; i < 4; ++i) {
        float w = p[0] * xs[i] + p[1] * ys[i] + p[2];
        if (w <= 1e-6f) {
          mapped = {-INFINITY, -INFINITY, INFINITY, INFINITY};
          break;
        }
        float x = (t[0] * xs[i] + t[2] * ys[i] + t[4]) / w;
        float y = (t[1] * xs[i] + t[3] * ys[i] + t[5]) / w;
        mapped = {std::fmin(mapped.left, x), std::fmin(mapped.top, y), std::fmax(mapped.right, x),
                  std::fmax(mapped.bottom, y)};
      }
      inner = mapped;
    }
    return inner.shifted(child.data.x + child.pinX, child.data.y + child.pinY);
  }

  static Area around(float x, float y, float width, float height, uint8_t axes, float overscan) {
    float dx = axes & 1 ? width * overscan : 0;
    float dy = axes & 2 ? height * overscan : 0;
    return {x - dx, y - dy, x + width + dx, y + height + dy};
  }

  void visit(Node& node, float originX, float originY, const Area& enter, const Area& keep) {
    if (!node.realized) {
      node.realized = true;
      emitted.push_back(&node);
    } else if (node.changed) {
      emitted.push_back(&node);
    }
    node.changed = false;
    if (node.lazy) ask(node);
    if (node.children.empty()) return;
    float x = originX + node.data.x + node.pinX;
    float y = originY + node.data.y + node.pinY;
    Area nextEnter = enter;
    Area nextKeep = keep;
    if (node.data.scroll != 0 && node.data.id != 0) {
      auto [scrollX, scrollY] = scrollOf(node.data.id);
      float left = node.data.border_width[3];
      float top = node.data.border_width[0];
      float width = node.data.width - left - node.data.border_width[1];
      float height = node.data.height - top - node.data.border_width[2];
      float dx = scrollX - x - left;
      float dy = scrollY - y - top;
      nextEnter = enter.shifted(dx, dy).within(around(scrollX, scrollY, width, height, node.data.scroll, 1.0f));
      nextKeep = keep.shifted(dx, dy).within(around(scrollX, scrollY, width, height, node.data.scroll, 1.5f));
      x = -left;
      y = -top;
    }
    if (!identity(node.data)) {
      nextEnter = nextKeep = {-INFINITY, -INFINITY, INFINITY, INFINITY};
    }
    for (uint32_t id : node.children) {
      Node& child = model[id];
      Area area = placed(child).shifted(x, y);
      bool wanted = child.data.scroll != 0 || pinned.count(id) > 0 || area.meets(child.realized ? nextKeep : nextEnter);
      if (wanted) {
        visit(child, x, y, nextEnter, nextKeep);
      } else if (child.realized) {
        unrealize(child, true);
      }
    }
  }

  void cull() {
    pinned.clear();
    for (uint32_t id = focusedId; id != NONE;) {
      Node* node = find(id);
      if (node == nullptr) break;
      pinned.insert(id);
      id = node->data.parent;
    }
    auto [scrollX, scrollY] = scrollOf(0);
    Node* html = find(0);
    uint8_t axes = static_cast<uint8_t>((html == nullptr ? 0 : html->data.scroll) | 2);
    Area enter = around(scrollX, scrollY, viewportWidth, viewportHeight, axes, 1.0f);
    Area keep = around(scrollX, scrollY, viewportWidth, viewportHeight, axes, 1.5f);
    const Area everywhere{-INFINITY, -INFINITY, INFINITY, INFINITY};
    for (uint32_t id : roots) {
      Node& root = model[id];
      if (id == 0) {
        visit(root, 0, 0, printing ? everywhere : enter, printing ? everywhere : keep);
      } else if (shown.count(id) > 0 || id == transitionRoot) {
        visit(root, 0, 0, everywhere, everywhere);
      } else if (root.realized) {
        unrealize(root, true);
      }
    }
  }

  void deliver() {
    if (emitted.empty() && removed.empty() && loads.empty() && cancels.empty() && theme == sentTheme) return;
    sentTheme = theme;
    JNIEnv* e = env();
    size_t count = emitted.size();
    frame.assign(count * STRIDE, 0);
    jclass stringClass = e->FindClass("java/lang/String");
    jobjectArray strings = e->NewObjectArray(static_cast<jsize>(count * SLOTS), stringClass, nullptr);
    std::string lastFamily;
    jstring family = nullptr;
    auto put = [&](size_t slot, const std::string& value) {
      if (value.empty()) return;
      jstring text = javaString(e, reinterpret_cast<const uint8_t*>(value.data()), value.size());
      e->SetObjectArrayElement(strings, static_cast<jsize>(slot), text);
      e->DeleteLocalRef(text);
    };
    for (size_t i = 0; i < count; ++i) {
      const Node& item = *emitted[i];
      const SnNode& node = item.data;
      int32_t* out = frame.data() + i * STRIDE;
      int32_t flags = (node.visible ? VISIBLE : 0) | (node.clips ? CLIPS : 0) | (node.font.italic ? ITALIC : 0) |
                      (node.disabled ? DISABLED : 0) | (node.rtl ? RTL : 0) | (node.checked ? CHECKED : 0) | (node.indeterminate ? INDETERMINATE : 0) |
                      (node.pressed ? PRESSED : 0) | (node.readonly ? READONLY : 0) |
                      (node.appearance ? APPEARANCE : 0) | (node.dark ? DARK : 0) | (node.stacking ? STACKING : 0) |
                      (node.clip_content ? CLIP_CONTENT : 0);
      out[0] = static_cast<int32_t>(node.id);
      out[1] = static_cast<int32_t>(node.parent);
      out[2] = bits(node.x + item.pinX);
      out[3] = bits(node.y + item.pinY);
      out[4] = bits(node.width);
      out[5] = bits(node.height);
      out[6] = flags;
      out[7] = bits(node.opacity);
      out[8] = argb(node.background);
      for (int side = 0; side < 4; ++side) {
        out[9 + side] = bits(node.border_width[side]);
        out[13 + side] = argb(node.border_color[side]);
        out[17 + side] = bits(node.border_radius[side * 2]);
        out[76 + side] = bits(node.border_radius[side * 2 + 1]);
        out[80 + side] = argb(node.border_inner_color[side]);
        out[27 + side] = bits(node.padding[side]);
        out[42 + side] = bits(node.image_rect[side]);
      }
      out[21] = argb(node.color);
      out[22] = bits(node.font.size);
      out[23] = node.font.weight;
      out[24] = bits(node.font.letter_spacing);
      out[25] = bits(node.font.line_height);
      out[26] = node.text_align;
      out[31] = node.control;
      out[32] = argb(node.accent);
      out[33] = argb(node.placeholder_color);
      out[34] = argb(node.caret_color);
      out[35] = node.scroll;
      out[36] = bits(node.content_width);
      out[37] = bits(node.content_height);
      out[41] = static_cast<int32_t>(node.index);
      out[87] = bits(node.scroll_origin[0]);
      out[88] = bits(node.scroll_origin[1]);
      auto scroll = scrollOf(node.id);
      out[46] = bits(scroll.first);
      out[47] = bits(scroll.second);
      out[48] = bits(node.baseline);
      out[49] = bits(node.word_spacing);
      out[50] = node.font.numeric;
      out[51] = static_cast<int32_t>(node.svg & 0xffffffffu);
      out[52] = static_cast<int32_t>(node.svg >> 32);
      out[53] = node.paint_order;
      for (int k = 0; k < 6; ++k) out[54 + k] = bits(node.transform[k]);
      out[60] = node.pointer_events ? 1 : 0;
      out[61] = bits(node.outline_width);
      out[62] = node.outline_style;
      out[63] = argb(node.outline_color);
      out[64] = bits(node.outline_offset);
      out[65] = node.overscroll[0] | node.overscroll[1] << 8;
      out[66] = node.effects;
      out[67] = static_cast<int32_t>(node.effects_key & 0xffffffffu);
      out[68] = static_cast<int32_t>(node.effects_key >> 32);
      out[69] = bits(node.placeholder_font.size);
      out[70] = node.placeholder_font.weight | (node.placeholder_font.italic ? 1 << 16 : 0);
      out[71] = bits(node.placeholder_font.letter_spacing);
      out[72] = node.border_style[0] | node.border_style[1] << 8 | node.border_style[2] << 16 | node.border_style[3] << 24;
      for (int k = 0; k < 3; ++k) out[73 + k] = bits(node.perspective[k]);
      out[84] = argb(node.outline_shades[0]);
      out[85] = argb(node.outline_shades[1]);
      out[86] = node.blend;
      out[91] = static_cast<int32_t>(node.layer_parent);
      out[92] = static_cast<int32_t>(node.chain);
      out[38] = node.proxies;
      out[39] = node.pieces == 0 ? 0 : static_cast<int32_t>(node.pieces ^ (node.pieces >> 32)) | 1;
      out[40] = node.clip == 0 ? 0 : static_cast<int32_t>(node.clip ^ (node.clip >> 32)) | 1;
      out[89] = node.mask == 0 ? 0 : static_cast<int32_t>(node.mask ^ (node.mask >> 32)) | 1;
      out[90] = node.resizer;
      out[93] = node.text_orientation | (node.pixelated ? 1 << 8 : 0) | (node.image_orientation << 9);
      for (int k = 0; k < 4; ++k) out[94 + k] = bits(node.clip_inset[k]);
      for (int k = 0; k < 8; ++k) out[98 + k] = bits(node.clip_radii[k]);
      for (int k = 0; k < 4; ++k) out[106 + k] = bits(node.corner_shape[k]);
      put(i * SLOTS, item.text);
      put(i * SLOTS + 3, item.image);
      if (node.id == transitionRoot) put(i * SLOTS + 2, "::view-transition");
      put(i * SLOTS + 4, item.features);
      if (node.control != 0) put(i * SLOTS + 5, item.placeholderFamily);
      if (item.text.empty() && node.control == 0) continue;
      if (family == nullptr || item.family != lastFamily) {
        if (family != nullptr) e->DeleteLocalRef(family);
        family = javaString(e, reinterpret_cast<const uint8_t*>(item.family.data()), item.family.size());
        lastFamily = item.family;
      }
      e->SetObjectArrayElement(strings, static_cast<jsize>(i * SLOTS + 1), family);
    }
    if (family != nullptr) e->DeleteLocalRef(family);
    jobjectArray sources = e->NewObjectArray(static_cast<jsize>(loads.size()), stringClass, nullptr);
    for (size_t i = 0; i < loads.size(); ++i) {
      const Node* node = find(static_cast<uint32_t>(loads[i]));
      if (node == nullptr) continue;
      jstring text = javaString(e, reinterpret_cast<const uint8_t*>(node->image.data()), node->image.size());
      e->SetObjectArrayElement(sources, static_cast<jsize>(i), text);
      e->DeleteLocalRef(text);
    }
    auto ints = [e](const std::vector<int32_t>& values) {
      jintArray out = e->NewIntArray(static_cast<jsize>(values.size()));
      e->SetIntArrayRegion(out, 0, static_cast<jsize>(values.size()), values.data());
      return out;
    };
    jintArray packed = ints(frame);
    jintArray gone = ints(removed);
    jintArray wanted = ints(loads);
    jintArray dropped = ints(cancels);
    emitted.clear();
    removed.clear();
    loads.clear();
    cancels.clear();
    e->CallVoidMethod(owner.get(), render, packed, static_cast<jint>(count), strings, gone, wanted, sources, dropped);
    if (e->ExceptionCheck()) {
      e->ExceptionDescribe();
      e->ExceptionClear();
    }
    for (jobject ref : {static_cast<jobject>(packed), static_cast<jobject>(gone), static_cast<jobject>(wanted),
                        static_cast<jobject>(dropped), static_cast<jobject>(strings), static_cast<jobject>(sources),
                        static_cast<jobject>(stringClass)}) {
      e->DeleteLocalRef(ref);
    }
  }
};

struct FieldText {
  std::u16string text;
  int start;
  int end;
  int markedStart;
  int markedEnd;
};

struct Host;

struct Page {
  std::shared_ptr<Renderer> renderer = std::make_shared<Renderer>();
  Host* host = nullptr;
  std::atomic<bool> isOpen = true;
  std::atomic<bool> isReady = false;
  threads::Events events;
  std::mutex policyLock;
  std::string loadPolicy;
  std::mutex scrollsLock;
  std::map<uint32_t, std::pair<float, float>> untaken;

  uint32_t checkLoad(const std::string& directive, const std::string& url) {
    std::string policy;
    {
      std::lock_guard<std::mutex> lock(policyLock);
      policy = loadPolicy;
    }
    return sn_csp_check(SnStr{reinterpret_cast<const uint8_t*>(policy.data()), policy.size()},
                        SnStr{reinterpret_cast<const uint8_t*>(directive.data()), directive.size()},
                        SnStr{reinterpret_cast<const uint8_t*>(url.data()), url.size()});
  }
};

struct Host {
  Page& page;
  JavaVM* vm;
  jobject owner;
  jfloatArray measured;
  jfloatArray viewSize;
  jmethodID measureView;
  jmethodID measure;
  jmethodID carets;
  jmethodID schedule;
  jmethodID cancel;
  jmethodID screenshot;
  jmethodID sweep;
  jmethodID tap;
  jmethodID press;
  jmethodID drag;
  jmethodID prefer;
  jmethodID send;
  jmethodID reload;
  jmethodID prerender;
  jmethodID cancelPrerender;
  jmethodID cookie;
  jmethodID cookieList;
  jmethodID setCookie;
  jmethodID openURL;
  jmethodID setHistory;
  jmethodID commitAutofill;
  jmethodID dialog;
  jmethodID wordBreaks;
  jmethodID focus;
  jmethodID blur;
  jmethodID scrollBy;
  jmethodID type;
  jmethodID keys;
  jmethodID field;
  jmethodID requestFrame;
  jmethodID wakeAt;
  double dueAt = NAN;
  jmethodID storageLoad;
  jmethodID storageSet;
  jmethodID storageSwap;
  jmethodID storageClear;
  jmethodID storageVersion;
  jmethodID request;
  jmethodID cancelRequest;
  jmethodID fontFaces;
  jmethodID takeFonts;
  jmethodID fieldAnswered;
  jmethodID loadFont;
  jmethodID tapHighlighted;
  jmethodID reader;
  jmethodID printPaper;
  jmethodID snapshot;
  jmethodID printPages;
  jmethodID dateFormats;
  jmethodID intlData;
  jmethodID freed;
  std::shared_ptr<Renderer> renderer = page.renderer;
  bool playsTracks = false;
  bool fontsMoved = false;
  bool printing = false;
  uint64_t committed = 0;
  std::unique_ptr<threads::Frames> outgoing;
  std::unique_ptr<NativeLink> link;
  std::shared_ptr<Chunk> scratch;
  uint32_t fontGeneration = 0;
  std::string name;
  std::string baseURL;
  std::string url;
  std::string languages;
  SnCore* ownedCore = nullptr;
  std::unique_ptr<facebook::hermes::HermesRuntime> ownedRuntime;
#ifdef NATIVIUM_CDP
  std::unique_ptr<facebook::hermes::cdp::CDPDebugAPI> cdp;
  std::map<int, std::unique_ptr<facebook::hermes::cdp::CDPAgent>> agents;
  jmethodID inspected = nullptr;
#endif
  ALooper* looper = nullptr;
  int portsFd = -1;
  int unitsFd = -1;
  bool dialogOpen = false;
  bool dialogPaused = false;
  bool dialogPorts = false;
  bool dialogUnits = false;
  std::vector<int32_t> dialogTimers;
  nativium::UnitQueue* units = nullptr;
  uint32_t ports = 0;
  std::shared_ptr<BlockingFetch> fetches;
  std::unique_ptr<nativium::Workers> workers;
  std::unordered_map<int32_t, std::shared_ptr<Timer>> timers;
  int32_t nextTimer = 1;
  std::map<int32_t, jsi::Function> frames;
  std::map<int32_t, jsi::Function> running;
  std::optional<jsi::Function> swept;
  std::optional<jsi::Function> shot;
  int32_t nextFrame = 1;
  bool frameRequested = false;
  int depth = 0;
  int taskDepth = 0;
  std::vector<std::optional<std::u16string>> leaving;
  uint32_t printScope = UINT32_MAX;
  std::string printTitle;
  float viewportWidth = 0;
  float viewportHeight = 0;
  float screenWidth = 0;
  float screenHeight = 0;
  bool hasEnv = false;
  bool syncing = false;
  bool again = false;
  bool pending = false;
  bool deferred = false;

  JNIEnv* env() const {
    JNIEnv* env = nullptr;
    vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6);
    return env;
  }

  SnCore* core(const std::source_location& at = std::source_location::current()) const {
    threads::requireJs("core", at);
    return ownedCore;
  }

  facebook::hermes::HermesRuntime* runtime(const std::source_location& at = std::source_location::current()) const {
    threads::requireJs("runtime", at);
    return ownedRuntime.get();
  }

  template <typename T>
    requires std::is_arithmetic_v<T>
  static T java(JNIEnv*, T value) {
    return value;
  }

  static jstring java(JNIEnv* e, const std::u16string& value) { return javaString(e, value); }

  static jstring java(JNIEnv* e, const std::optional<std::u16string>& value) {
    return value ? javaString(e, *value) : nullptr;
  }

  static jfloatArray java(JNIEnv* e, const std::vector<float>& values) {
    jfloatArray out = e->NewFloatArray(static_cast<jsize>(values.size()));
    e->SetFloatArrayRegion(out, 0, static_cast<jsize>(values.size()), values.data());
    return out;
  }

  static jintArray java(JNIEnv* e, const std::vector<jint>& values) {
    jintArray out = e->NewIntArray(static_cast<jsize>(values.size()));
    e->SetIntArrayRegion(out, 0, static_cast<jsize>(values.size()), values.data());
    return out;
  }

  static jobjectArray java(JNIEnv* e, const std::vector<std::u16string>& values) {
    jclass type = e->FindClass("java/lang/String");
    jobjectArray out = e->NewObjectArray(static_cast<jsize>(values.size()), type, nullptr);
    e->DeleteLocalRef(type);
    for (size_t i = 0; i < values.size(); ++i) {
      jstring text = javaString(e, values[i]);
      e->SetObjectArrayElement(out, static_cast<jsize>(i), text);
      e->DeleteLocalRef(text);
    }
    return out;
  }

  void post(jmethodID method, auto... args) {
    outgoing->post([page = renderer, method, args = std::make_tuple(std::move(args)...)] {
      if (!page->isOpen) return;
      JNIEnv* e = page->env();
      e->PushLocalFrame(8);
      std::apply([&](const auto&... each) { e->CallVoidMethod(page->owner.get(), method, java(e, each)...); }, args);
      if (e->ExceptionCheck()) {
        e->ExceptionDescribe();
        e->ExceptionClear();
      }
      e->PopLocalFrame(nullptr);
    });
  }

  static std::vector<std::u16string> texts(jsi::Runtime& rt, const jsi::Array& list) {
    std::vector<std::u16string> out;
    size_t count = list.size(rt);
    out.reserve(count);
    for (size_t i = 0; i < count; ++i) out.push_back(list.getValueAtIndex(rt, i).asString(rt).utf16(rt));
    return out;
  }

  bool apply(jsi::Runtime& rt, const jsi::Object& words, const jsi::Array& list) {
    size_t length = static_cast<size_t>(words.getProperty(rt, "length").asNumber());
    size_t offset = static_cast<size_t>(words.getProperty(rt, "byteOffset").asNumber());
    jsi::ArrayBuffer buffer = words.getProperty(rt, "buffer").asObject(rt).getArrayBuffer(rt);
    auto* data = reinterpret_cast<const uint32_t*>(buffer.data(rt) + offset);
    size_t count = list.size(rt);
    std::vector<std::string> strings;
    strings.reserve(count);
    for (size_t i = 0; i < count; ++i) strings.push_back(list.getValueAtIndex(rt, i).asString(rt).utf8(rt));
    std::vector<SnStr> slices;
    slices.reserve(count);
    for (const auto& text : strings) slices.push_back({reinterpret_cast<const uint8_t*>(text.data()), text.size()});
    if (!sn_core_apply(core(), data, length, slices.data(), slices.size())) return false;
    sync(true);
    wake();
    return true;
  }

  void wake() {
    if (frameRequested) return;
    if (!sn_core_animating(core())) {
      wakeWhenDue();
      return;
    }
    askFrame();
  }

  void askFrame() {
    if (frameRequested) return;
    frameRequested = true;
    post(requestFrame);
  }

  void takeScrolls() {
    std::map<uint32_t, std::pair<float, float>> taken;
    {
      std::lock_guard<std::mutex> lock(page.scrollsLock);
      taken.swap(page.untaken);
    }
    if (taken.empty()) return;
    bool moved = false;
    for (const auto& [id, offset] : taken) moved |= sn_core_set_scroll(core(), id, offset.first, offset.second);
    if (moved) sync(true);
  }

  void wakeWhenDue() {
    double due = sn_core_next_due(core());
    if (!std::isfinite(due) || due == dueAt) return;
    dueAt = due;
    post(wakeAt, static_cast<jlong>(std::ceil(std::max(0.0, due + 1 - now()))));
  }

  void syncFonts() {
    SnFontFaces faces = sn_core_font_faces(core());
    if (faces.generation == fontGeneration) return;
    fontGeneration = faces.generation;
    JNIEnv* e = env();
    jclass stringClass = e->FindClass("java/lang/String");
    jobjectArray list = e->NewObjectArray(static_cast<jsize>(faces.count), stringClass, nullptr);
    for (size_t i = 0; i < faces.count; ++i) {
      std::string encoded = encodeFaces(faces.faces[i]);
      jstring text = javaString(e, reinterpret_cast<const uint8_t*>(encoded.data()), encoded.size());
      e->SetObjectArrayElement(list, static_cast<jsize>(i), text);
      e->DeleteLocalRef(text);
    }
    e->CallVoidMethod(owner, fontFaces, list);
    if (e->ExceptionCheck()) {
      e->ExceptionDescribe();
      e->ExceptionClear();
    }
    e->DeleteLocalRef(list);
    e->DeleteLocalRef(stringClass);
    fontsMoved = true;
    sn_core_invalidate_fonts(core());
  }

  void sync(bool changes) {
    pending = pending || changes;
    if (depth > 0 || taskDepth > 0) {
      deferred = true;
      return;
    }
    flush();
  }

  void settle() {
    if (!deferred) return;
    deferred = false;
    flush();
  }

  void release() {
    if (outgoing->isHeld()) flush(true);
  }

  template <typename Body>
  auto withUi(Body&& body) {
    release();
    return threads::withUi(std::forward<Body>(body));
  }

  void flush(bool isNeeded = false) {
    if (syncing) {
      again = true;
      return;
    }
    syncing = true;
    do {
      again = false;
      if (pending) syncFonts();
      bool hasChanges = pending;
      if ((hasChanges || playsTracks) && (isNeeded || !outgoing->hold())) {
        std::unique_ptr<SnCommit, ReleaseCommit> frame(sn_core_commit(core(), hasChanges, playsTracks));
        pending = false;
        outgoing->commit(threads::shared([page = renderer, commit = Commit{++committed, std::move(frame), hasChanges, printing, movedFonts()}]() mutable {
          page->apply(std::move(commit));
        }));
      }
    } while (again || (pending && !outgoing->isHeld()));
    syncing = false;
    wake();
  }

  std::unique_ptr<_jobject, ReleaseRef> movedFonts() {
    std::unique_ptr<_jobject, ReleaseRef> out(nullptr, ReleaseRef{vm});
    if (!std::exchange(fontsMoved, false)) return out;
    JNIEnv* e = env();
    jobject taken = e->CallObjectMethod(owner, takeFonts);
    if (taken == nullptr) return out;
    out.reset(e->NewGlobalRef(taken));
    e->DeleteLocalRef(taken);
    return out;
  }

  void uncaught(const jsi::JSError& error) {
    try {
      auto reporter = runtime()->global().getProperty(*runtime(), "reportError");
      if (reporter.isObject() && reporter.getObject(*runtime()).isFunction(*runtime())) {
        reporter.getObject(*runtime()).getFunction(*runtime()).call(*runtime(), error.value());
        return;
      }
    } catch (const jsi::JSIException&) {
    }
    __android_log_print(ANDROID_LOG_ERROR, TAG, "%s\n%s", error.getMessage().c_str(), error.getStack().c_str());
  }

  template <typename Body>
  bool attempt(Body&& body) {
    try {
      body();
      return true;
    } catch (const jsi::JSError& error) {
      uncaught(error);
      return true;
    } catch (const jsi::JSIException& error) {
      __android_log_print(ANDROID_LOG_ERROR, TAG, "%s", error.what());
      return false;
    }
  }

  template <typename Body>
  void enter(Body&& body) {
    bool isTask = depth == 0 && taskDepth == 0;
    double start = isTask ? now() : 0;
    if (isTask && !frameRequested) sn_core_observe(core(), start);
    ++depth;
    if (isTask) takeScrolls();
    attempt(body);
    if (depth > 1) {
      --depth;
      return;
    }
    bool isDrained = false;
    while (!isDrained && attempt([&] { isDrained = runtime()->drainMicrotasks(); })) {
    }
    --depth;
    if (taskDepth == 0) settle();
    if (isTask && core() != nullptr) {
      sn_core_task(core(), start, now(), !frames.empty());
      wake();
    }
    if (taskDepth == 0) leave();
  }

  void leave() {
    for (auto& next : std::exchange(leaving, {})) post(reload, std::move(next));
  }

  void check(jsi::Runtime& rt, JNIEnv* e) {
    if (hasThrown(e)) throw jsi::JSError(rt, "the Android host threw");
  }

  static bool hasThrown(JNIEnv* e) {
    if (!e->ExceptionCheck()) return false;
    e->ExceptionDescribe();
    e->ExceptionClear();
    return true;
  }

  std::optional<std::u16string> ask(jsi::Runtime& rt, jmethodID method, auto... args) {
    release();
    return askAtOnce(rt, method, std::move(args)...);
  }

  std::optional<std::u16string> askAtOnce(jsi::Runtime& rt, jmethodID method, auto... args) {
    bool failed = false;
    std::optional<std::u16string> answer = threads::withUi([&]() -> std::optional<std::u16string> {
      JNIEnv* e = env();
      e->PushLocalFrame(8);
      auto text = static_cast<jstring>(e->CallObjectMethod(owner, method, java(e, args)...));
      failed = hasThrown(e);
      std::optional<std::u16string> out;
      if (!failed && text != nullptr) out = nativeString(e, text);
      e->PopLocalFrame(nullptr);
      return out;
    });
    if (failed) throw jsi::JSError(rt, "the Android host threw");
    return answer;
  }

  static jsi::Value stringOr(jsi::Runtime& rt, const std::optional<std::u16string>& text, jsi::Value other) {
    return text ? jsi::Value(rt, jsi::String::createFromUtf16(rt, text->data(), text->size())) : std::move(other);
  }

  jsi::Value layout(jsi::Runtime& rt) {
    std::vector<double> values;
    std::vector<uint32_t> ids = withUi([this] { return renderer->ids(); });
    values.reserve(ids.size() * 5);
    float rect[4];
    for (uint32_t id : ids) {
      if (!sn_core_rect(core(), id, rect)) continue;
      values.insert(values.end(), {static_cast<double>(id), rect[0], rect[1], rect[2], rect[3]});
    }
    jsi::Array out(rt, values.size());
    for (size_t i = 0; i < values.size(); ++i) out.setValueAtIndex(rt, i, values[i]);
    return out;
  }

  jsi::Value rect(jsi::Runtime& rt, uint32_t id) {
    float values[4];
    if (!sn_core_rect(core(), id, values)) return jsi::Value::null();
    jsi::Array out(rt, 4);
    for (size_t i = 0; i < 4; ++i) out.setValueAtIndex(rt, i, static_cast<double>(values[i]));
    return out;
  }

  jsi::Value scrollSize(jsi::Runtime& rt, uint32_t id) {
    float values[4];
    if (!sn_core_scroll_size(core(), id, values)) return jsi::Value::null();
    jsi::Array out(rt, 4);
    for (size_t i = 0; i < 4; ++i) out.setValueAtIndex(rt, i, static_cast<double>(values[i]));
    return out;
  }

  jsi::Value svgQuery(jsi::Runtime& rt, const jsi::Value* args) {
    std::string text = args[2].isString() ? args[2].asString(rt).utf8(rt) : std::string();
    std::vector<float> values;
    if (args[3].isObject()) {
      jsi::Array list = args[3].getObject(rt).asArray(rt);
      size_t count = list.size(rt);
      for (size_t i = 0; i < count; ++i) values.push_back(static_cast<float>(list.getValueAtIndex(rt, i).asNumber()));
    }
    SnFloats result = sn_core_svg_query(core(), static_cast<uint32_t>(args[0].asNumber()), static_cast<uint32_t>(args[1].asNumber()),
                                        {reinterpret_cast<const uint8_t*>(text.data()), text.size()}, values.data(), values.size());
    if (result.ptr == nullptr) return jsi::Value::null();
    jsi::Array out(rt, result.len);
    for (size_t i = 0; i < result.len; ++i) out.setValueAtIndex(rt, i, static_cast<double>(result.ptr[i]));
    return out;
  }

  void setEnv(const SnEnv& next) {
    hasEnv = true;
    viewportWidth = next.width;
    viewportHeight = next.height;
    sn_core_set_env(core(), next);
    sync(true);
  }

  void setSystemSheet(std::string_view css) {
    sn_core_set_system_sheet(core(), SnStr{reinterpret_cast<const uint8_t*>(css.data()), css.size()});
    if (hasEnv) sync(true);
  }

  void call(jsi::Runtime& rt, jmethodID method, auto... args) {
    JNIEnv* e = env();
    e->CallVoidMethod(owner, method, args...);
    check(rt, e);
  }

  int32_t addTimer(jsi::Runtime& rt, const jsi::Value* args, size_t count, bool repeats) {
    if (count == 0 || !args[0].isObject() || !args[0].asObject(rt).isFunction(rt)) return 0;
    int32_t id = nextTimer++;
    double delay = std::fmax(count > 1 && args[1].isNumber() ? args[1].asNumber() : 0, 0);
    if (repeats) delay = std::fmax(delay, 1);
    std::vector<jsi::Value> rest;
    for (size_t i = 2; i < count; ++i) rest.emplace_back(rt, args[i]);
    timers.emplace(id, std::make_shared<Timer>(Timer{args[0].asObject(rt).asFunction(rt), std::move(rest), repeats ? delay : -1}));
    env()->CallVoidMethod(owner, schedule, id, static_cast<jlong>(delay));
    return id;
  }

  void clearTimer(const jsi::Value* args, size_t count) {
    if (count == 0 || !args[0].isNumber()) return;
    auto id = static_cast<int32_t>(args[0].asNumber());
    if (timers.erase(id) > 0) env()->CallVoidMethod(owner, cancel, id);
  }

  jsi::Value computed(jsi::Runtime& rt, uint32_t id, const std::string& property) {
    SnStr value = sn_core_computed(core(), id, {reinterpret_cast<const uint8_t*>(property.data()), property.size()});
    if (value.len == 0) return jsi::Value::null();
    return jsi::String::createFromUtf8(rt, value.ptr, value.len);
  }

  jsi::Value query(jsi::Runtime& rt, uint32_t scope, const std::string& selector) {
    SnIds ids = sn_core_query(core(), scope, {reinterpret_cast<const uint8_t*>(selector.data()), selector.size()});
    if (!ids.valid) return jsi::Value::null();
    jsi::Array out(rt, ids.len);
    for (size_t i = 0; i < ids.len; i++) out.setValueAtIndex(rt, i, static_cast<double>(ids.ptr[i]));
    return out;
  }

  jsi::Value matches(uint32_t id, const std::string& selector, uint32_t scope) {
    int32_t result = sn_core_matches(core(), id, {reinterpret_cast<const uint8_t*>(selector.data()), selector.size()}, scope);
    if (result < 0) return jsi::Value::null();
    return jsi::Value(result == 1);
  }

  void startRequest(jsi::Runtime& rt, const jsi::Value* args, size_t count) {
    JNIEnv* e = env();
    auto id = static_cast<jint>(args[0].asNumber());
    jstring method = javaString(e, args[1].asString(rt).utf16(rt));
    jstring url = javaString(e, args[2].asString(rt).utf16(rt));
    jclass stringClass = e->FindClass("java/lang/String");
    std::vector<std::u16string> pairs;
    if (count > 3 && args[3].isObject()) {
      jsi::Array list = args[3].asObject(rt).asArray(rt);
      for (size_t i = 0, size = list.size(rt); i < size; ++i) {
        jsi::Array pair = list.getValueAtIndex(rt, i).asObject(rt).asArray(rt);
        pairs.push_back(pair.getValueAtIndex(rt, 0).toString(rt).utf16(rt));
        pairs.push_back(pair.getValueAtIndex(rt, 1).toString(rt).utf16(rt));
      }
    }
    jobjectArray headers = e->NewObjectArray(static_cast<jsize>(pairs.size()), stringClass, nullptr);
    for (size_t i = 0; i < pairs.size(); ++i) {
      jstring text = javaString(e, pairs[i]);
      e->SetObjectArrayElement(headers, static_cast<jsize>(i), text);
      e->DeleteLocalRef(text);
    }
    jbyteArray body = nullptr;
    if (count > 4 && args[4].isObject()) {
      jsi::Object object = args[4].asObject(rt);
      const uint8_t* start = nullptr;
      size_t length = 0;
      if (object.isArrayBuffer(rt)) {
        jsi::ArrayBuffer buffer = object.getArrayBuffer(rt);
        start = buffer.data(rt);
        length = buffer.size(rt);
      } else if (object.hasProperty(rt, "buffer")) {
        jsi::ArrayBuffer buffer = object.getProperty(rt, "buffer").asObject(rt).getArrayBuffer(rt);
        start = buffer.data(rt) + static_cast<size_t>(object.getProperty(rt, "byteOffset").asNumber());
        length = static_cast<size_t>(object.getProperty(rt, "byteLength").asNumber());
      }
      if (start != nullptr) {
        body = e->NewByteArray(static_cast<jsize>(length));
        e->SetByteArrayRegion(body, 0, static_cast<jsize>(length), reinterpret_cast<const jbyte*>(start));
      }
    }
    jboolean credentials = count < 6 || !args[5].isBool() || args[5].getBool();
    jstring keepalive = count > 6 && args[6].isString() ? javaString(e, args[6].asString(rt).utf16(rt)) : nullptr;
    e->CallVoidMethod(owner, request, id, method, url, headers, body, credentials, keepalive);
    for (jobject ref : {static_cast<jobject>(method), static_cast<jobject>(url), static_cast<jobject>(headers),
                        static_cast<jobject>(body), static_cast<jobject>(stringClass), static_cast<jobject>(keepalive)}) {
      if (ref != nullptr) e->DeleteLocalRef(ref);
    }
    check(rt, e);
  }

  void open();

  void close();

  void install() {
    jsi::Runtime& rt = *runtime();
    jsi::Object global = rt.global();
    static const std::unordered_set<std::string> rendered = {
        "layout", "stats", "sweep", "reader", "screenshot", "tap", "press", "drag", "nativeCall", "nativeModule",
        "nativeObserve", "nativeControl", "setEnv", "focus", "blur", "scrollTo", "scrollBy", "type", "reload",
        "beginPrint"};
    auto settled = [this](const char* name, jsi::HostFunctionType body) -> jsi::HostFunctionType {
      if (!rendered.contains(name)) return body;
      return [this, body = std::move(body)](jsi::Runtime& rt, const jsi::Value& self, const jsi::Value* args, size_t count) {
        settle();
        return body(rt, self, args, count);
      };
    };
    auto function = [&rt, &settled](const char* name, unsigned params, jsi::HostFunctionType body) {
      return jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), params, settled(name, std::move(body)));
    };
    auto hostFunction = [&rt, &settled](const char* name, unsigned params, jsi::HostFunctionType body) {
      return nativium::detail::hostFunction(rt, name, params, settled(name, std::move(body)));
    };

    jsi::Object bridge(rt);
    bridge.setProperty(rt, "apply", hostFunction("apply", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      return jsi::Value(count < 2 || apply(rt, args[0].asObject(rt), args[1].asObject(rt).asArray(rt)));
    }));
    bridge.setProperty(rt, "platform", jsi::String::createFromAscii(rt, "android"));
    bridge.setProperty(rt, "name", jsi::String::createFromUtf8(rt, name));
    bridge.setProperty(rt, "app", jsi::String::createFromUtf8(rt, packageName()));
    bridge.setProperty(rt, "layout", hostFunction("layout", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      return layout(rt);
    }));
    bridge.setProperty(rt, "rect", hostFunction("rect", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      if (!args[0].isNumber()) return jsi::Value::null();
      return rect(rt, static_cast<uint32_t>(args[0].asNumber()));
    }));
    bridge.setProperty(rt, "scrollSize", hostFunction("scrollSize", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      if (!args[0].isNumber()) return jsi::Value::null();
      return scrollSize(rt, static_cast<uint32_t>(args[0].asNumber()));
    }));
    bridge.setProperty(rt, "svgQuery", hostFunction("svgQuery", 4, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      if (count < 4 || !args[0].isNumber() || !args[1].isNumber()) return jsi::Value::null();
      return svgQuery(rt, args);
    }));
    bridge.setProperty(rt, "hitTest", hostFunction("hitTest", 2, [this](jsi::Runtime&, const jsi::Value&, const jsi::Value* args, size_t count) {
      if (!args[0].isNumber() || !args[1].isNumber()) return jsi::Value::null();
      uint32_t id = sn_core_hit_test(core(), static_cast<float>(args[0].asNumber()), static_cast<float>(args[1].asNumber()));
      return id == UINT32_MAX ? jsi::Value::null() : jsi::Value(static_cast<double>(id));
    }));
    bridge.setProperty(rt, "stats", hostFunction("stats", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      SnStats stats = sn_core_stats(core());
      jsi::Object out(rt);
      if (FILE* status = std::fopen("/proc/self/status", "r")) {
        char line[256];
        while (std::fgets(line, sizeof line, status) != nullptr) {
          long kilobytes = 0;
          if (std::sscanf(line, "VmRSS: %ld kB", &kilobytes) == 1) out.setProperty(rt, "memoryBytes", kilobytes * 1024.0);
          if (std::sscanf(line, "VmHWM: %ld kB", &kilobytes) == 1) out.setProperty(rt, "memoryPeakBytes", kilobytes * 1024.0);
        }
        std::fclose(status);
      }
      out.setProperty(rt, "restyled", static_cast<double>(stats.restyled));
      out.setProperty(rt, "built", static_cast<double>(stats.built));
      out.setProperty(rt, "laidOut", static_cast<double>(stats.laid_out));
      out.setProperty(rt, "measured", static_cast<double>(stats.measured));
      out.setProperty(rt, "reused", static_cast<double>(stats.reused));
      out.setProperty(rt, "placed", static_cast<double>(stats.placed));
      out.setProperty(rt, "full", static_cast<double>(stats.full));
      out.setProperty(rt, "accessible", static_cast<double>(stats.accessible));
      out.setProperty(rt, "sent", static_cast<double>(stats.sent));
      return jsi::Value(rt, out);
    }));
    bridge.setProperty(rt, "viewport", hostFunction("viewport", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      jsi::Array out(rt, 2);
      out.setValueAtIndex(rt, 0, static_cast<double>(viewportWidth));
      out.setValueAtIndex(rt, 1, static_cast<double>(viewportHeight));
      return jsi::Value(rt, out);
    }));
    bridge.setProperty(rt, "screen", hostFunction("screen", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      jsi::Array out(rt, 2);
      out.setValueAtIndex(rt, 0, static_cast<double>(screenWidth > 0 ? screenWidth : viewportWidth));
      out.setValueAtIndex(rt, 1, static_cast<double>(screenHeight > 0 ? screenHeight : viewportHeight));
      return jsi::Value(rt, out);
    }));
    bridge.setProperty(rt, "baseURL", jsi::String::createFromUtf8(rt, baseURL));
    std::vector<std::string> tags;
    for (size_t start = 0; start <= languages.size();) {
      size_t end = languages.find(',', start);
      if (end == std::string::npos) end = languages.size();
      if (end > start) tags.push_back(languages.substr(start, end - start));
      start = end + 1;
    }
    jsi::Array languageList(rt, tags.size());
    for (size_t i = 0; i < tags.size(); ++i) languageList.setValueAtIndex(rt, i, jsi::String::createFromUtf8(rt, tags[i]));
    bridge.setProperty(rt, "languages", languageList);
    bridge.setProperty(rt, "hardwareConcurrency", static_cast<double>(sysconf(_SC_NPROCESSORS_ONLN)));
    bridge.setProperty(rt, "physicalMemory", static_cast<double>(sysconf(_SC_PHYS_PAGES)) * static_cast<double>(sysconf(_SC_PAGE_SIZE)) / (1024.0 * 1024.0));
    bridge.setProperty(rt, "request", hostFunction("request", 7, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      startRequest(rt, args, count);
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "requestSync", nativium::requestSync(rt, [fetches = fetches](const nativium::SyncRequest& request) {
      return fetches->request(request);
    }));
    bridge.setProperty(rt, "cancelRequest", hostFunction("cancelRequest", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      if (args[0].isNumber()) call(rt, cancelRequest, static_cast<jint>(args[0].asNumber()));
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "fonts", hostFunction("fonts", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      SnStr value = sn_core_fonts(core());
      return jsi::Value(rt, jsi::String::createFromUtf8(rt, value.ptr, value.len));
    }));
    bridge.setProperty(rt, "loadFont", hostFunction("loadFont", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      syncFonts();
      if (args[0].isNumber()) call(rt, loadFont, static_cast<jint>(args[0].asNumber()));
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "animations", hostFunction("animations", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      std::string text = args[0].asString(rt).utf8(rt);
      SnStr value = sn_core_animations(core(), {reinterpret_cast<const uint8_t*>(text.data()), text.size()});
      jsi::String out = jsi::String::createFromUtf8(rt, value.ptr, value.len);
      sync(true);
      wake();
      return jsi::Value(rt, out);
    }));
    bridge.setProperty(rt, "text", hostFunction("text", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      std::string text = args[0].asString(rt).utf8(rt);
      SnStr value = sn_core_text(core(), {reinterpret_cast<const uint8_t*>(text.data()), text.size()});
      return jsi::Value(rt, jsi::String::createFromUtf8(rt, value.ptr, value.len));
    }));
    bridge.setProperty(rt, "computed", hostFunction("computed", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      return computed(rt, static_cast<uint32_t>(args[0].asNumber()), args[1].asString(rt).utf8(rt));
    }));
    bridge.setProperty(rt, "matches", hostFunction("matches", 3, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      return matches(static_cast<uint32_t>(args[0].asNumber()), args[1].asString(rt).utf8(rt), static_cast<uint32_t>(args[2].asNumber()));
    }));
    bridge.setProperty(rt, "query", hostFunction("query", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      return query(rt, static_cast<uint32_t>(args[0].asNumber()), args[1].asString(rt).utf8(rt));
    }));
    bridge.setProperty(rt, "mediaMatches", hostFunction("mediaMatches", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      std::string text = args[0].asString(rt).utf8(rt);
      return jsi::Value(sn_core_media_matches(core(), {reinterpret_cast<const uint8_t*>(text.data()), text.size()}, static_cast<uint32_t>(args[1].asNumber())));
    }));
    bridge.setProperty(rt, "screenshot", hostFunction("screenshot", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      auto executor = jsi::Function::createFromHostFunction(
          rt, jsi::PropNameID::forAscii(rt, "capture"), 1,
          [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
            shot = args[0].asObject(rt).asFunction(rt);
            post(screenshot);
            return jsi::Value::undefined();
          });
      return rt.global().getPropertyAsFunction(rt, "Promise").callAsConstructor(rt, executor);
    }));
    bridge.setProperty(rt, "sweep", hostFunction("sweep", 4, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      swept = args[3].asObject(rt).asFunction(rt);
      post(sweep, static_cast<jint>(args[0].asNumber()), static_cast<jfloat>(args[1].asNumber()),
           static_cast<jdouble>(args[2].asNumber()));
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "tap", hostFunction("tap", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      jint surface = count > 2 && args[2].isNumber() ? static_cast<jint>(args[2].asNumber()) : -1;
      post(tap, static_cast<jfloat>(args[0].asNumber()), static_cast<jfloat>(args[1].asNumber()), surface);
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "press", hostFunction("press", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      post(press, args[0].asString(rt).utf16(rt), static_cast<jboolean>(args[1].getBool()));
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "drag", hostFunction("drag", 5, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      jint surface = count > 5 && args[5].isNumber() ? static_cast<jint>(args[5].asNumber()) : -1;
      post(drag, static_cast<jfloat>(args[0].asNumber()), static_cast<jfloat>(args[1].asNumber()),
           static_cast<jfloat>(args[2].asNumber()), static_cast<jfloat>(args[3].asNumber()),
           static_cast<jdouble>(args[4].asNumber()), surface);
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "a11y", hostFunction("a11y", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      SnBytes bytes = sn_core_a11y_tree(core());
      return jsi::Value(rt, jsi::ArrayBuffer(rt, std::make_shared<Copied>(bytes.ptr, bytes.len)));
    }));
    bridge.setProperty(rt, "a11yRoles", hostFunction("a11yRoles", 0, [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      jsi::Array out(rt, 256);
      for (int code = 0; code < 256; ++code) {
        SnStr name = sn_core_a11y_role_name(static_cast<uint8_t>(code));
        out.setValueAtIndex(rt, code, jsi::String::createFromUtf8(rt, name.ptr, name.len));
      }
      return jsi::Value(rt, out);
    }));
    bridge.setProperty(rt, "focusOrder", hostFunction("focusOrder", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      SnIds ids = sn_core_a11y_focus_order(core());
      jsi::Array out(rt, ids.len);
      for (size_t index = 0; index < ids.len; ++index) out.setValueAtIndex(rt, index, static_cast<double>(ids.ptr[index]));
      return jsi::Value(rt, out);
    }));
    bridge.setProperty(rt, "snapshot", hostFunction("snapshot", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      post(snapshot, args[0].asString(rt).utf16(rt));
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "beginPrint", hostFunction("beginPrint", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      printScope = static_cast<uint32_t>(args[0].asNumber());
      printTitle = args[1].asString(rt).utf8(rt);
      JNIEnv* e = env();
      auto paper = static_cast<jfloatArray>(e->CallObjectMethod(owner, printPaper));
      check(rt, e);
      float size[2] = {816, 1056};
      if (paper != nullptr) {
        e->GetFloatArrayRegion(paper, 0, 2, size);
        e->DeleteLocalRef(paper);
      }
      const float margin = 96 / 2.54f;
      const float margins[4] = {margin, margin, margin, margin};
      sn_core_begin_print(core(), size[0], size[1], margins, printScope);
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "loadLazyImages", hostFunction("loadLazyImages", 0, [this](jsi::Runtime&, const jsi::Value&, const jsi::Value*, size_t) {
      outgoing->post([page = renderer] { page->loadLazyImages(); });
      flush();
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "endPrint", hostFunction("endPrint", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      printing = true;
      pending = true;
      flush(true);
      SnFloats geometry = sn_core_page_geometry(core());
      std::vector<float> pages(geometry.ptr, geometry.ptr + geometry.len);
      SnIds ids = sn_core_page_repeats(core());
      std::vector<jint> repeats(ids.ptr, ids.ptr + ids.len);
      SnPrintRoot root = sn_core_print_root(core());
      std::vector<float> scoped;
      if (root.node != UINT32_MAX) scoped = {static_cast<float>(root.node), root.x, root.y};
      SnPageMargins placed = sn_core_page_margins(core());
      std::vector<float> margins;
      std::vector<std::u16string> strings;
      for (size_t index = 0; index < placed.len; index++) {
        const SnPageMargin& margin = placed.ptr[index];
        margins.insert(margins.end(), {static_cast<float>(margin.page), margin.x, margin.baseline, margin.font.size,
                                       static_cast<float>(margin.font.weight), margin.font.italic ? 1.0f : 0.0f,
                                       margin.font.letter_spacing, static_cast<float>(margin.font.numeric),
                                       margin.color.r, margin.color.g, margin.color.b, margin.color.a});
        for (const SnStr& part : {margin.text, margin.font.family, margin.font.features}) strings.push_back(utf16(part.ptr, part.len));
      }
      std::u16string title = utf16(reinterpret_cast<const uint8_t*>(printTitle.data()), printTitle.size());
      bool hasFailed = withUi([&] {
        JNIEnv* e = env();
        e->PushLocalFrame(8);
        e->CallVoidMethod(owner, printPages, java(e, pages), java(e, repeats), java(e, scoped), java(e, title), java(e, margins), java(e, strings));
        bool failed = hasThrown(e);
        e->PopLocalFrame(nullptr);
        return failed;
      });
      printing = false;
      sn_core_end_print(core());
      pending = true;
      flush();
      if (hasFailed) throw jsi::JSError(rt, "the Android host threw");
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "reader", hostFunction("reader", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      return stringOr(rt, ask(rt, reader), jsi::String::createFromAscii(rt, ""));
    }));
    bridge.setProperty(rt, "dateFormats", hostFunction("dateFormats", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      JNIEnv* e = env();
      auto text = static_cast<jstring>(e->CallObjectMethod(owner, dateFormats));
      check(rt, e);
      std::u16string out = text == nullptr ? std::u16string() : nativeString(e, text);
      if (text != nullptr) e->DeleteLocalRef(text);
      return jsi::Value(rt, jsi::String::createFromUtf16(rt, out.data(), out.size()));
    }));
    bridge.setProperty(rt, "intlData", hostFunction("intlData", 3, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      JNIEnv* e = env();
      jstring kind = javaString(e, args[0].asString(rt).utf16(rt));
      jstring tag = javaString(e, args[1].asString(rt).utf16(rt));
      jstring request = javaString(e, args[2].asString(rt).utf16(rt));
      auto text = static_cast<jstring>(e->CallObjectMethod(owner, intlData, kind, tag, request));
      e->DeleteLocalRef(kind);
      e->DeleteLocalRef(tag);
      e->DeleteLocalRef(request);
      check(rt, e);
      std::u16string out = text == nullptr ? std::u16string() : nativeString(e, text);
      if (text != nullptr) e->DeleteLocalRef(text);
      return jsi::Value(rt, jsi::String::createFromUtf16(rt, out.data(), out.size()));
    }));
    bridge.setProperty(rt, "nativeCall", hostFunction("nativeCall", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      return link->call(rt, args, count);
    }));
    bridge.setProperty(rt, "nativeCallDirect", hostFunction("nativeCallDirect", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      return link->call(rt, args, count, true);
    }));
    bridge.setProperty(rt, "nativeModule", hostFunction("nativeModule", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      return link->bind(rt, args);
    }));
    bridge.setProperty(rt, "nativeScratch", hostFunction("nativeScratch", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      scratch = std::make_shared<Chunk>(std::vector<uint8_t>(static_cast<size_t>(args[0].asNumber())));
      link->scratch(rt, scratch->data(), scratch->size());
      return jsi::Value(rt, jsi::ArrayBuffer(rt, scratch));
    }));
    for (bool isDirect : {false, true})
      bridge.setProperty(rt, isDirect ? "nativeObserveDirect" : "nativeObserve", hostFunction("nativeObserve", 3, [this, isDirect](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
        link->observe(rt, static_cast<size_t>(args[0].asNumber()), args[1].getBool(), args[2].asNumber(), isDirect);
        return jsi::Value::undefined();
      }));
    bridge.setProperty(rt, "nativeControl", hostFunction("nativeControl", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      return jsi::Value(link->control(rt, args[0].asNumber(), static_cast<int>(args[1].asNumber())));
    }));
    bridge.setProperty(rt, "nativeMemory", hostFunction("nativeMemory", 2, [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      args[0].asObject(rt).setExternalMemoryPressure(rt, static_cast<size_t>(args[1].asNumber()));
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "setEnv", hostFunction("setEnv", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      if (!args[0].isObject()) return jsi::Value::undefined();
      jsi::Object options = args[0].asObject(rt);
      jsi::Value dark = options.getProperty(rt, "dark");
      jsi::Value fontScale = options.getProperty(rt, "fontScale");
      jsi::Value reducedMotion = options.getProperty(rt, "reducedMotion");
      post(prefer, static_cast<jint>(dark.isBool() ? dark.getBool() : -1),
           static_cast<jfloat>(fontScale.isNumber() ? fontScale.asNumber() : NAN),
           static_cast<jint>(reducedMotion.isBool() ? reducedMotion.getBool() : -1));
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "send", hostFunction("send", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      JNIEnv* e = env();
      jstring text = javaString(e, args[0].asString(rt).utf16(rt));
      e->CallVoidMethod(owner, send, text);
      e->DeleteLocalRef(text);
      check(rt, e);
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "url", jsi::String::createFromUtf8(rt, url));
    bridge.setProperty(rt, "reload", hostFunction("reload", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      std::optional<std::u16string> next;
      if (count > 0 && args[0].isString()) next = args[0].getString(rt).utf16(rt);
      leaving.push_back(std::move(next));
      return jsi::Value::undefined();
    }));
    for (auto [name, target] : {std::pair{"prerender", prerender}, std::pair{"cancelPrerender", cancelPrerender}})
      bridge.setProperty(rt, name, hostFunction(name, 1, [this, target](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
        JNIEnv* e = env();
        jstring url = javaString(e, args[0].asString(rt).utf16(rt));
        call(rt, target, url);
        e->DeleteLocalRef(url);
        return jsi::Value::undefined();
      }));
    bridge.setProperty(rt, "cookie", hostFunction("cookie", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      JNIEnv* e = env();
      jstring target = javaString(e, args[0].asString(rt).utf16(rt));
      auto text = static_cast<jstring>(e->CallObjectMethod(owner, cookie, target));
      e->DeleteLocalRef(target);
      check(rt, e);
      std::u16string out = nativeString(e, text);
      e->DeleteLocalRef(text);
      return jsi::Value(rt, jsi::String::createFromUtf16(rt, out.data(), out.size()));
    }));
    bridge.setProperty(rt, "cookieList", hostFunction("cookieList", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      JNIEnv* e = env();
      jstring target = javaString(e, args[0].asString(rt).utf16(rt));
      auto text = static_cast<jstring>(e->CallObjectMethod(owner, cookieList, target));
      e->DeleteLocalRef(target);
      check(rt, e);
      std::u16string out = nativeString(e, text);
      e->DeleteLocalRef(text);
      return jsi::Value(rt, jsi::String::createFromUtf16(rt, out.data(), out.size()));
    }));
    bridge.setProperty(rt, "setCookie", hostFunction("setCookie", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      JNIEnv* e = env();
      jstring target = javaString(e, args[0].asString(rt).utf16(rt));
      jstring line = javaString(e, args[1].asString(rt).utf16(rt));
      call(rt, setCookie, target, line);
      e->DeleteLocalRef(target);
      e->DeleteLocalRef(line);
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "setLoadPolicy", hostFunction("setLoadPolicy", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      std::string policy = args[0].asString(rt).utf8(rt);
      std::lock_guard<std::mutex> lock(page.policyLock);
      page.loadPolicy = std::move(policy);
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "dialog", hostFunction("dialog", 4, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      if (dialogOpen) return jsi::Value::null();
      dialogOpen = true;
      dialogPaused = true;
      callBridge("dialogPause");
      auto text = [&](size_t at) { return args[at].asString(rt).utf16(rt); };
      std::optional<std::u16string> answer;
      try {
        answer = askAtOnce(rt, dialog, static_cast<jint>(args[0].asNumber()), text(1), text(2), text(3));
      } catch (...) {
        dialogOpen = false;
        throw;
      }
      dialogOpen = false;
      return stringOr(rt, answer, jsi::Value::null());
    }));
    bridge.setProperty(rt, "isInPageCall", hostFunction("isInPageCall", 0, [this](jsi::Runtime&, const jsi::Value&, const jsi::Value*, size_t) {
      return jsi::Value(depth > 1);
    }));
    bridge.setProperty(rt, "setHistory", hostFunction("setHistory", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      post(setHistory, static_cast<jint>(args[0].asNumber()), static_cast<jint>(args[1].asNumber()));
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "commitAutofill", hostFunction("commitAutofill", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      post(commitAutofill);
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "openURL", hostFunction("openURL", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      post(openURL, args[0].asString(rt).utf16(rt));
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "wordBreaks", hostFunction("wordBreaks", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      JNIEnv* e = env();
      jstring text = javaString(e, args[0].asString(rt).utf16(rt));
      auto breaks = static_cast<jintArray>(e->CallObjectMethod(owner, wordBreaks, text));
      e->DeleteLocalRef(text);
      check(rt, e);
      jsize length = e->GetArrayLength(breaks);
      std::vector<jint> values(static_cast<size_t>(length));
      e->GetIntArrayRegion(breaks, 0, length, values.data());
      e->DeleteLocalRef(breaks);
      jsi::Array out(rt, values.size());
      for (size_t i = 0; i < values.size(); i++) out.setValueAtIndex(rt, i, static_cast<double>(values[i]));
      return jsi::Value(rt, out);
    }));
    auto byId = [this, &function](const char* name, jmethodID* method) {
      return function(name, 1, [this, method](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
        if (count > 0 && args[0].isNumber()) post(*method, static_cast<jint>(args[0].asNumber()));
        return jsi::Value::undefined();
      });
    };
    bridge.setProperty(rt, "focus", byId("focus", &focus));
    bridge.setProperty(rt, "blur", byId("blur", &blur));
    auto byOffset = [this, &function](const char* name, jmethodID* method) {
      return function(name, 3, [this, method](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
        if (count < 3) return jsi::Value::undefined();
        post(*method, static_cast<jint>(args[0].asNumber()), static_cast<jfloat>(args[1].asNumber()),
             static_cast<jfloat>(args[2].asNumber()));
        return jsi::Value::undefined();
      });
    };
    bridge.setProperty(rt, "scrollTo", function("scrollTo", 3, [this](jsi::Runtime&, const jsi::Value&, const jsi::Value* args, size_t count) {
      if (count < 3) return jsi::Value::undefined();
      auto id = static_cast<uint32_t>(args[0].asNumber());
      {
        std::lock_guard<std::mutex> lock(page.scrollsLock);
        page.untaken.erase(id);
      }
      sn_core_request_scroll(core(), id, static_cast<float>(args[1].asNumber()), static_cast<float>(args[2].asNumber()));
      sync(true);
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "scrollBy", byOffset("scrollBy", &scrollBy));
    bridge.setProperty(rt, "type", hostFunction("type", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      std::vector<std::u16string> marked;
      if (count >= 3 && args[2].isObject() && args[2].getObject(rt).isArray(rt)) marked = texts(rt, args[2].getObject(rt).getArray(rt));
      post(type, static_cast<jint>(args[0].asNumber()), args[1].asString(rt).utf16(rt), std::move(marked));
      return jsi::Value::undefined();
    }));
#ifdef NATIVIUM_CDP
    bridge.setProperty(rt, "keys", hostFunction("keys", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      post(keys, texts(rt, args[0].asObject(rt).asArray(rt)), static_cast<jlong>(args[1].asNumber()));
      return jsi::Value::undefined();
    }));
    bridge.setProperty(rt, "field", hostFunction("field", 0, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      return stringOr(rt, ask(rt, field), jsi::Value::null());
    }));
#endif
    bridge.setProperty(rt, "randomBytes", hostFunction("randomBytes", 1, [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      double length = args[0].isNumber() ? args[0].asNumber() : 0;
      if (!(length >= 0 && length <= 65536)) throw jsi::JSError(rt, "randomBytes takes a length from 0 to 65536");
      return jsi::Value(rt, jsi::ArrayBuffer(rt, std::make_shared<Random>(static_cast<size_t>(length))));
    }));

    const char* stores[] = {"storage", "cache"};
    for (jint scope = 0; scope < 2; scope++) {
      jsi::Object store(rt);
      store.setProperty(rt, "load", hostFunction("load", 0, [this, scope](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
        JNIEnv* e = env();
        auto text = static_cast<jstring>(e->CallObjectMethod(owner, storageLoad, scope));
        link->check(rt, e);
        std::u16string out = nativeString(e, text);
        e->DeleteLocalRef(text);
        return jsi::Value(rt, jsi::String::createFromUtf16(rt, out.data(), out.size()));
      }));
      store.setProperty(rt, "set", hostFunction("set", 1, [this, scope](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
        JNIEnv* e = env();
        jstring key = javaString(e, args[0].asString(rt).utf16(rt));
        jstring value = count > 1 && args[1].isString() ? javaString(e, args[1].getString(rt).utf16(rt)) : nullptr;
        call(rt, storageSet, key, value, scope);
        e->DeleteLocalRef(key);
        if (value != nullptr) e->DeleteLocalRef(value);
        return jsi::Value::undefined();
      }));
      store.setProperty(rt, "swap", hostFunction("swap", 3, [this, scope](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
        if (count < 3) throw jsi::JSError(rt, "swap takes a key and two values");
        JNIEnv* e = env();
        auto value = [&](const jsi::Value& item) { return item.isString() ? javaString(e, item.getString(rt).utf16(rt)) : nullptr; };
        jstring key = javaString(e, args[0].asString(rt).utf16(rt));
        jstring from = value(args[1]);
        jstring to = value(args[2]);
        jboolean swapped = e->CallBooleanMethod(owner, storageSwap, key, from, to, scope);
        e->DeleteLocalRef(key);
        if (from != nullptr) e->DeleteLocalRef(from);
        if (to != nullptr) e->DeleteLocalRef(to);
        link->check(rt, e);
        return jsi::Value(swapped == JNI_TRUE);
      }));
      store.setProperty(rt, "clear", hostFunction("clear", 0, [this, scope](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
        call(rt, storageClear, scope);
        return jsi::Value::undefined();
      }));
      store.setProperty(rt, "version", hostFunction("version", 0, [this, scope](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
        JNIEnv* e = env();
        jdouble version = e->CallDoubleMethod(owner, storageVersion, scope);
        check(rt, e);
        return jsi::Value(version);
      }));
      bridge.setProperty(rt, stores[scope], store);
    }
    nativium::installClaims(rt, bridge);
    workers->install(rt, bridge);
    nativium::installUnit(rt, bridge, "gl", "libnativium_gl.so", units);
    nativium::installUnit(rt, bridge, "webgpu", "libnativium_gpu.so", units);
    nativium::installTracks(rt, bridge, units);
    nativium::installUnit(rt, bridge, "webrtc", "libnativium_webrtc.so", units, sn_media_tracks());
    nativium::installUnit(rt, bridge, "wasm", "libnativium_wasm.so", units);
    nativium::installUnit(rt, bridge, "audio", "libnativium_audio.so", units, sn_media_tracks());
    nativium::installUnit(rt, bridge, "recorder", "libnativium_recorder.so", units, sn_media_tracks());
    global.setProperty(rt, "__nativium", bridge);

    jsi::Object console(rt);
    auto logger = [&](const char* name, int priority) {
      console.setProperty(rt, name, function(name, 0, [priority](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
        std::string line;
        for (size_t i = 0; i < count; ++i) {
          if (i > 0) line += ' ';
          line += describe(rt, args[i]);
        }
        __android_log_write(priority, TAG, line.c_str());
        return jsi::Value::undefined();
      }));
    };
    logger("log", ANDROID_LOG_INFO);
    logger("info", ANDROID_LOG_INFO);
    logger("debug", ANDROID_LOG_DEBUG);
    logger("warn", ANDROID_LOG_WARN);
    logger("error", ANDROID_LOG_ERROR);
    global.setProperty(rt, "console", console);

    jsi::Object performance(rt);
    performance.setProperty(rt, "now", function("now", 0, [](jsi::Runtime&, const jsi::Value&, const jsi::Value*, size_t) {
      return jsi::Value(now());
    }));
    global.setProperty(rt, "performance", performance);

    global.setProperty(rt, "setTimeout", function("setTimeout", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      return jsi::Value(addTimer(rt, args, count, false));
    }));
    global.setProperty(rt, "setInterval", function("setInterval", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      return jsi::Value(addTimer(rt, args, count, true));
    }));
    auto clear = [this](jsi::Runtime&, const jsi::Value&, const jsi::Value* args, size_t count) {
      clearTimer(args, count);
      return jsi::Value::undefined();
    };
    global.setProperty(rt, "clearTimeout", function("clearTimeout", 1, clear));
    global.setProperty(rt, "clearInterval", function("clearInterval", 1, clear));

    global.setProperty(rt, "requestAnimationFrame", function("requestAnimationFrame", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      if (count == 0 || !args[0].isObject() || !args[0].asObject(rt).isFunction(rt)) return jsi::Value(0);
      int32_t id = nextFrame++;
      frames.emplace(id, args[0].asObject(rt).asFunction(rt));
      if (!frameRequested) {
        frameRequested = true;
        post(requestFrame);
      }
      return jsi::Value(id);
    }));
    global.setProperty(rt, "cancelAnimationFrame", function("cancelAnimationFrame", 1, [this](jsi::Runtime&, const jsi::Value&, const jsi::Value* args, size_t count) {
      if (count > 0 && args[0].isNumber()) {
        auto id = static_cast<int32_t>(args[0].asNumber());
        frames.erase(id);
        running.erase(id);
      }
      return jsi::Value::undefined();
    }));

    if (global.getProperty(rt, "queueMicrotask").isUndefined()) {
      global.setProperty(rt, "queueMicrotask", function("queueMicrotask", 1, [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
        if (count > 0) rt.queueMicrotask(args[0].asObject(rt).asFunction(rt));
        return jsi::Value::undefined();
      }));
    }
  }

  void fire(int32_t id) {
    if (dialogPaused) {
      dialogTimers.push_back(id);
      return;
    }
    auto found = timers.find(id);
    if (found == timers.end()) return;
    std::shared_ptr<Timer> timer = found->second;
    if (timer->interval < 0) timers.erase(found);
    enter([&] { timer->callback.call(*runtime(), static_cast<const jsi::Value*>(timer->args.data()), timer->args.size()); });
    auto still = timers.find(id);
    if (timer->interval >= 0 && still != timers.end() && still->second == timer) {
      env()->CallVoidMethod(owner, schedule, id, static_cast<jlong>(timer->interval));
    }
  }

  void animate(int64_t nanos) {
    if (dialogPaused) {
      takeScrolls();
      frameRequested = false;
      uint32_t flags = sn_core_tick(core(), sinceOrigin(nanos));
      if (flags & TICK_EVENTS) enter([&] { callBridge("animationEvents"); });
      if (flags & TICK_CHANGED) sync(true);
      wake();
      return;
    }
    double started = now();
    ++taskDepth;
    animateFrame(nanos);
    --taskDepth;
    if (sn_core_frame(core(), started, now()) & TICK_EVENTS) enter([&] { callBridge("animationEvents"); });
    settle();
    wake();
    leave();
  }

  void animateFrame(int64_t nanos) {
    takeScrolls();
    frameRequested = false;
    dueAt = NAN;
    running.swap(frames);
    bool hadFrames = !running.empty();
    double timestamp = sinceOrigin(nanos);
    uint32_t flags = sn_core_tick(core(), timestamp);
    if (flags & TICK_EVENTS) enter([&] { callBridge("animationEvents"); });
    if (flags & TICK_CHANGED) sync(true);
    int32_t last = 0;
    for (;;) {
      auto next = running.upper_bound(last);
      if (next == running.end()) break;
      last = next->first;
      jsi::Function callback = std::move(next->second);
      running.erase(next);
      enter([&] { callback.call(*runtime(), timestamp); });
    }
    if (hadFrames) enter([&] { callBridge("frameEnd"); });
    wake();
  }

  template <typename... Args>
  jsi::Value callBridge(const char* method, Args&&... args) {
    return nativium::detail::callHost(*runtime(), method, std::forward<Args>(args)...);
  }

  bool dispatch(uint32_t id, const std::string& type, float x, float y) {
    bool result = false;
    enter([&] {
      jsi::Value point[] = {std::isnan(x) ? jsi::Value::undefined() : jsi::Value(static_cast<double>(x)),
                            std::isnan(y) ? jsi::Value::undefined() : jsi::Value(static_cast<double>(y))};
      jsi::Value value = callBridge("dispatch", static_cast<double>(id), jsi::String::createFromUtf8(*runtime(), type),
                                    std::move(point[0]), std::move(point[1]));
      result = value.isBool() && value.getBool();
    });
    return result;
  }

  void deliverNative(bool isStream, double target, int state, int kind, double number, const std::u16string& text,
                     const std::u16string& message, std::optional<std::vector<uint8_t>> bytes) {
    enter([&] {
      jsi::Runtime& rt = *runtime();
      const char* entry = isStream ? "nativeStream" : "nativeSettle";
      if (state == 2) {
        jsi::Value name = jsi::String::createFromUtf16(rt, text.data(), text.size());
        jsi::Value detail = jsi::String::createFromUtf16(rt, message.data(), message.size());
        if (isStream) callBridge(entry, target, 2, std::move(name), std::move(detail));
        else callBridge(entry, target, false, std::move(name), std::move(detail));
        return;
      }
      jsi::Value value = jsi::Value::undefined();
      if (kind == 1) value = jsi::Value(number);
      if (kind == 2) value = jsi::Value(number != 0);
      if (kind == 3) value = jsi::String::createFromUtf16(rt, text.data(), text.size());
      if (kind == 4 && bytes) value = jsi::Value(rt, jsi::ArrayBuffer(rt, std::make_shared<Chunk>(std::move(*bytes))));
      if (isStream) callBridge(entry, target, state, std::move(value));
      else callBridge(entry, target, true, std::move(value));
    });
  }

  std::optional<std::vector<uint8_t>> invokeNative(double id, std::optional<std::vector<uint8_t>> data) {
    std::optional<std::vector<uint8_t>> out;
    enter([&] {
      jsi::Runtime& rt = *runtime();
      jsi::Value buffer = data ? jsi::Value(rt, jsi::ArrayBuffer(rt, std::make_shared<Chunk>(std::move(*data))))
                               : jsi::Value::null();
      jsi::Value result = callBridge("nativeInvoke", id, std::move(buffer));
      if (result.isNumber() && scratch != nullptr) {
        size_t length = std::min(static_cast<size_t>(result.getNumber()), scratch->size());
        out.emplace(scratch->data(), scratch->data() + length);
      }
    });
    return out;
  }

  void releaseNative(double id) {
    enter([&] { callBridge("nativeRelease", id); });
  }

  std::optional<std::vector<uint8_t>> emitNative(int32_t id, std::optional<std::vector<uint8_t>> data, double object) {
    std::optional<std::vector<uint8_t>> out;
    enter([&] {
      jsi::Runtime& rt = *runtime();
      jsi::Value buffer = data ? jsi::Value(rt, jsi::ArrayBuffer(rt, std::make_shared<Chunk>(std::move(*data))))
                               : jsi::Value::null();
      jsi::Value result = callBridge("nativeEmit", static_cast<double>(id), std::move(buffer), object);
      if (result.isNumber() && scratch != nullptr) {
        size_t length = std::min(static_cast<size_t>(result.getNumber()), scratch->size());
        out.emplace(scratch->data(), scratch->data() + length);
      }
    });
    return out;
  }

  void deliver(threads::Event event) { emitNative(static_cast<int32_t>(event.slot), std::move(event.bytes), event.object); }

  void receive(const std::u16string& text) {
    enter([&] { callBridge("receive", jsi::String::createFromUtf16(*runtime(), text.data(), text.size())); });
  }

  static jsi::Object fieldObject(jsi::Runtime& rt, const FieldText& field) {
    jsi::Object out(rt);
    out.setProperty(rt, "text", jsi::String::createFromUtf16(rt, field.text.data(), field.text.size()));
    out.setProperty(rt, "start", field.start);
    out.setProperty(rt, "end", field.end);
    if (field.markedStart < 0) out.setProperty(rt, "marked", jsi::Value::null());
    else out.setProperty(rt, "marked", jsi::Array::createWithElements(rt, field.markedStart, field.markedEnd));
    return out;
  }

  template <typename Body>
  void takeInput(jint token, uint32_t id, Body&& body) {
    enter(body);
    std::optional<std::u16string> text;
    jint start = -1;
    jint end = -1;
    enter([&] {
      jsi::Runtime& rt = *runtime();
      jsi::Value shown = callBridge("shownField", static_cast<double>(id));
      if (!shown.isObject()) return;
      jsi::Array parts = shown.getObject(rt).getArray(rt);
      text = parts.getValueAtIndex(rt, 0).asString(rt).utf16(rt);
      start = static_cast<jint>(parts.getValueAtIndex(rt, 1).asNumber());
      end = static_cast<jint>(parts.getValueAtIndex(rt, 2).asNumber());
    });
    post(fieldAnswered, token, std::move(text), start, end);
  }

  bool action(uint32_t id, const std::string& name, const std::u16string& value) {
    bool result = false;
    enter([&] {
      jsi::Value out = callBridge("action", static_cast<double>(id), jsi::String::createFromUtf8(*runtime(), name),
                                  jsi::String::createFromUtf16(*runtime(), value.data(), value.size()));
      result = out.isBool() && out.getBool();
    });
    return result;
  }

  bool hardwareKey(const std::u16string& code, const std::u16string& key, bool down, int modifiers, bool repeat) {
    bool result = false;
    enter([&] {
      jsi::Value out = callBridge("hardwareKey", jsi::String::createFromUtf16(*runtime(), code.data(), code.size()),
                                  jsi::String::createFromUtf16(*runtime(), key.data(), key.size()), down, modifiers, repeat);
      result = out.isBool() && out.getBool();
    });
    return result;
  }

  bool key(uint32_t id, const std::string& name) {
    bool result = true;
    enter([&] {
      jsi::Value value = callBridge("key", static_cast<double>(id), jsi::String::createFromUtf8(*runtime(), name));
      if (value.isBool()) result = value.getBool();
    });
    return result;
  }

  void resumeAfterDialog() {
    if (!dialogPaused || dialogOpen) return;
    dialogPaused = false;
    bool more = true;
    while (more) {
      more = false;
      enter([&] {
        jsi::Value result = callBridge("dialogResume");
        more = result.isBool() && result.getBool();
      });
    }
    auto deferred = std::move(dialogTimers);
    dialogTimers.clear();
    for (int32_t id : deferred) fire(id);
    if (std::exchange(dialogPorts, false)) eventfd_write(portsFd, 1);
    if (std::exchange(dialogUnits, false)) eventfd_write(unitsFd, 1);
    if (!frames.empty() && !frameRequested) {
      frameRequested = true;
      post(requestFrame);
    }
  }

  void finishShot(const std::string& png) {
    if (!shot) return;
    jsi::Function done = std::move(*shot);
    shot.reset();
    enter([&] { done.call(*runtime(), jsi::String::createFromAscii(*runtime(), png)); });
  }

  void finishSweep(const std::string& result) {
    if (!swept) return;
    jsi::Function done = std::move(*swept);
    swept.reset();
    enter([&] {
      jsi::Function parse = runtime()->global().getPropertyAsObject(*runtime(), "JSON").getPropertyAsFunction(*runtime(), "parse");
      done.call(*runtime(), parse.call(*runtime(), jsi::String::createFromUtf8(*runtime(), result)));
    });
  }

  void focused(int32_t id) {
    enter([&] { callBridge("focused", static_cast<double>(id)); });
  }

  bool back(bool animated) {
    bool result = false;
    enter([&] {
      jsi::Value value = callBridge("back", animated);
      result = value.isBool() && value.getBool();
    });
    return result;
  }

  void reportLoad(const std::string& directive, const std::string& url) {
    enter([&] {
      callBridge("allowsLoad", jsi::String::createFromUtf8(*runtime(), directive),
                 jsi::String::createFromUtf8(*runtime(), url));
    });
  }

  void keyboard(float inset) {
    enter([&] { callBridge("keyboard", static_cast<double>(inset)); });
  }

  void visibility(bool hidden) {
    enter([&] { callBridge("visibility", hidden); });
  }

  void markPrerendering() {
    jsi::Runtime& rt = *runtime();
    rt.global().getPropertyAsObject(rt, "__nativium").setProperty(rt, "prerendering", true);
  }

  void activate() {
    enter([&] { callBridge("activate"); });
  }

  void scrolled(uint32_t id, float x, float y) {
    enter([&] { callBridge("scrolled", static_cast<double>(id), static_cast<double>(x), static_cast<double>(y)); });
  }

  void scrollEnded(uint32_t id) {
    enter([&] { callBridge("scrollEnded", static_cast<double>(id)); });
  }

  void loaded(uint32_t id, int32_t width, int32_t height, float intrinsicWidth, float intrinsicHeight, float ratio,
              int32_t orientation) {
    enter([&] {
      callBridge("loaded", static_cast<double>(id), static_cast<double>(width), static_cast<double>(height),
                 static_cast<double>(intrinsicWidth), static_cast<double>(intrinsicHeight), static_cast<double>(ratio),
                 static_cast<double>(orientation));
    });
  }

  void failed(uint32_t id) {
    enter([&] { callBridge("failed", static_cast<double>(id)); });
  }

  void responded(int32_t id, int32_t status, const std::u16string& statusText, const std::u16string& url,
                 const std::vector<std::u16string>& headers) {
    enter([&] {
      jsi::Runtime& rt = *runtime();
      jsi::Array list(rt, headers.size() / 2);
      for (size_t i = 0; i + 1 < headers.size(); i += 2) {
        jsi::Array pair(rt, 2);
        pair.setValueAtIndex(rt, 0, jsi::String::createFromUtf16(rt, headers[i].data(), headers[i].size()));
        pair.setValueAtIndex(rt, 1, jsi::String::createFromUtf16(rt, headers[i + 1].data(), headers[i + 1].size()));
        list.setValueAtIndex(rt, i / 2, pair);
      }
      callBridge("responded", static_cast<double>(id), static_cast<double>(status),
                 jsi::String::createFromUtf16(rt, statusText.data(), statusText.size()),
                 jsi::String::createFromUtf16(rt, url.data(), url.size()), list);
    });
  }

  void received(int32_t id, std::vector<uint8_t> bytes) {
    enter([&] {
      jsi::Runtime& rt = *runtime();
      callBridge("received", static_cast<double>(id), jsi::ArrayBuffer(rt, std::make_shared<Chunk>(std::move(bytes))));
    });
  }

  void completed(int32_t id, std::optional<std::u16string> error) {
    enter([&] {
      jsi::Runtime& rt = *runtime();
      if (error) {
        callBridge("completed", static_cast<double>(id), jsi::String::createFromUtf16(rt, error->data(), error->size()));
      } else {
        callBridge("completed", static_cast<double>(id), jsi::Value::null());
      }
    });
  }

  void evaluate(std::shared_ptr<const jsi::Buffer> code, const std::string& url) {
    enter([&] { runtime()->evaluateJavaScript(std::move(code), url); });
  }
};

SnMeasured measureText(void* context, SnStr text, const SnFont* font) {
  auto* host = static_cast<Host*>(context);
  JNIEnv* e = host->env();
  jstring content = javaString(e, text.ptr, text.len);
  jstring family = javaString(e, font->family.ptr, font->family.len);
  jstring features = javaString(e, font->features.ptr, font->features.len);
  e->CallVoidMethod(host->owner, host->measure, content, family, font->size, static_cast<jint>(font->weight),
                    static_cast<jboolean>(font->italic), font->letter_spacing, static_cast<jint>(font->numeric),
                    features, host->measured);
  e->DeleteLocalRef(content);
  e->DeleteLocalRef(family);
  e->DeleteLocalRef(features);
  float out[16] = {};
  e->GetFloatArrayRegion(host->measured, 0, 16, out);
  return {out[0], out[1], out[2], out[3], out[4],  out[5],  out[6],
          out[11], out[7], out[8], out[9], out[10], {out[12], out[13]}, {out[14], out[15]}};
}

bool measureNativeView(void* context, uint32_t node, float knownWidth, float knownHeight, float availableWidth,
                       float availableHeight, float fontSize, float* out) {
  auto* host = static_cast<Host*>(context);
  return threads::measureUi([&] {
    JNIEnv* e = host->env();
    bool found = e->CallBooleanMethod(host->owner, host->measureView, static_cast<jint>(node), knownWidth, knownHeight,
                                      availableWidth, availableHeight, fontSize, host->viewSize);
    if (found) e->GetFloatArrayRegion(host->viewSize, 0, 2, out);
    return found;
  });
}

void caretsText(void* context, SnStr text, const SnFont* font, bool rtl, float* out, size_t count) {
  auto* host = static_cast<Host*>(context);
  JNIEnv* e = host->env();
  jstring content = javaString(e, text.ptr, text.len);
  jstring family = javaString(e, font->family.ptr, font->family.len);
  jstring features = javaString(e, font->features.ptr, font->features.len);
  jfloatArray result = e->NewFloatArray(static_cast<jsize>(count));
  e->CallVoidMethod(host->owner, host->carets, content, family, font->size, static_cast<jint>(font->weight),
                    static_cast<jboolean>(font->italic), font->letter_spacing, static_cast<jint>(font->numeric),
                    features, static_cast<jboolean>(rtl), result);
  e->GetFloatArrayRegion(result, 0, static_cast<jsize>(count), out);
  e->DeleteLocalRef(result);
  e->DeleteLocalRef(content);
  e->DeleteLocalRef(family);
  e->DeleteLocalRef(features);
}

std::string utf8(JNIEnv* env, jstring text) {
  const char* chars = env->GetStringUTFChars(text, nullptr);
  std::string result = chars;
  env->ReleaseStringUTFChars(text, chars);
  return result;
}

void wakePorts(void* context) {
  eventfd_write(static_cast<Host*>(context)->portsFd, 1);
}

void drainUnits(Host* host) {
  threads::In half(threads::Side::Js);
  if (host->dialogPaused) {
    host->dialogUnits = true;
    return;
  }
  host->units->drain([host](auto&& body) { host->enter([&] { body(*host->runtime()); }); });
}

void drainPorts(Host* host) {
  threads::In half(threads::Side::Js);
  if (host->dialogPaused) {
    host->dialogPorts = true;
    return;
  }
  for (int round = 0; round < 64; ++round) {
    bool more = true;
    host->enter([&] { more = host->workers->deliver(*host->runtime()); });
    if (!more) return;
  }
  eventfd_write(host->portsFd, 1);
}

std::unordered_map<int, Host*>& watched() {
  static auto* hosts = new std::unordered_map<int, Host*>();
  return *hosts;
}

int drainWatched(int fd, int, void*) {
  auto found = watched().find(fd);
  if (found == watched().end()) return 1;
  Host* host = found->second;
  eventfd_t value = 0;
  eventfd_read(fd, &value);
  withAppClasses([&] {
    if (fd == host->unitsFd) drainUnits(host);
    else drainPorts(host);
  });
  return 1;
}

int watch(Host* host) {
  int fd = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
  watched()[fd] = host;
  ALooper_addFd(host->looper, fd, ALOOPER_POLL_CALLBACK, ALOOPER_EVENT_INPUT, drainWatched, nullptr);
  return fd;
}

void unwatch(Host* host, int fd) {
  watched().erase(fd);
  ALooper_removeFd(host->looper, fd);
  ::close(fd);
}

void Host::open() {
  ownedCore = sn_core_new(this, measureText, caretsText);
  sn_core_set_view_measure(core(), this, measureNativeView);
  sn_core_want_hits(core());
  looper = ALooper_forThread();
  ALooper_acquire(looper);
  portsFd = watch(this);
  ports = sn_ports_attach(wakePorts, this, 0);
  unitsFd = watch(this);
  units = new nativium::UnitQueue([fd = unitsFd] { eventfd_write(fd, 1); });
  workers = std::make_unique<nativium::Workers>(workerPlatform(fetches), ports, core());
  ownedRuntime = nativium::makeRuntime();
  runtime()->registerForProfiling();
#ifdef NATIVIUM_CDP
  cdp = facebook::hermes::cdp::CDPDebugAPI::create(*runtime());
#endif
  install();
}

void Host::close() {
  JNIEnv* e = env();
  bool isWriting = true;
  const double end = now() + LAST_WRITES_MS;
  while (isWriting && now() < end) {
    isWriting = false;
    enter([&] {
      jsi::Value value = callBridge("finishWrites");
      isWriting = value.isBool() && value.getBool();
    });
  }
  workers->terminateAll();
  sn_ports_detach(ports);
  units->close();
  unwatch(this, unitsFd);
  unwatch(this, portsFd);
  ALooper_release(looper);
  timers.clear();
  frames.clear();
  running.clear();
  swept.reset();
  shot.reset();
#ifdef NATIVIUM_CDP
  agents.clear();
  cdp.reset();
#endif
  runtime()->unregisterForProfiling();
  ownedRuntime.reset();
  workers.reset();
  link->release(e);
  sn_core_free(ownedCore);
  e->DeleteGlobalRef(measured);
  e->DeleteGlobalRef(viewSize);
  threads::withUi([this] { env()->CallVoidMethod(owner, freed); });
}

struct Pages {
  std::mutex lock;
  std::unordered_map<jlong, std::shared_ptr<Page>> open;
  jlong last = 0;
};

Pages& pages() {
  static Pages* shared = new Pages();
  return *shared;
}

std::shared_ptr<Page> pageOf(jlong handle) {
  static const auto* gone = [] {
    auto* page = new std::shared_ptr<Page>(std::make_shared<Page>());
    (*page)->isOpen = false;
    (*page)->isReady = true;
    return page;
  }();
  std::lock_guard guard(pages().lock);
  auto found = pages().open.find(handle);
  return found == pages().open.end() ? *gone : found->second;
}

std::shared_ptr<Renderer> drawn(jlong handle) { return pageOf(handle)->renderer; }

Host* hostOf(jlong handle) { return pageOf(handle)->host; }

template <typename Body>
auto inPage(jlong handle, Body&& body) {
  std::shared_ptr<Page> page = pageOf(handle);
  if (!page->isOpen) page = nullptr;
  return [page, body = std::forward<Body>(body)]() mutable -> std::invoke_result_t<std::decay_t<Body>&, Host*> {
    if (page != nullptr && page->host != nullptr) return body(page->host);
    return std::invoke_result_t<std::decay_t<Body>&, Host*>();
  };
}

template <typename Body>
void toJs(jlong handle, Body&& body) {
  threads::toJs(inPage(handle, std::forward<Body>(body)));
}

template <typename Body>
auto withJs(jlong handle, Body&& body, bool runsPage = true) {
  return threads::withJs(inPage(handle, std::forward<Body>(body)), runsPage);
}

void setScroll(jlong handle, uint32_t id, float x, float y) {
  std::shared_ptr<Page> page = pageOf(handle);
  {
    std::lock_guard<std::mutex> lock(page->scrollsLock);
    page->untaken[id] = {x, y};
  }
  page->renderer->scroll(id, x, y);
  toJs(handle, [](Host* host) { host->askFrame(); });
}

}  // namespace

jobject snHostOwner(void* context) { return context == nullptr ? nullptr : static_cast<Host*>(context)->owner; }

#ifdef NATIVIUM_CDP
void runInspectorTask(void* runtime, void* data) {
  std::unique_ptr<facebook::hermes::debugger::RuntimeTask> task(static_cast<facebook::hermes::debugger::RuntimeTask*>(data));
  if (runtime != nullptr) (*task)(*static_cast<facebook::hermes::HermesRuntime*>(static_cast<jsi::Runtime*>(runtime)));
}

void sendInspected(Host* host, int session, const std::string& message) {
  JNIEnv* env = nullptr;
  bool attached = false;
  if (host->vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) {
    if (host->vm->AttachCurrentThread(&env, nullptr) != JNI_OK) return;
    attached = true;
  }
  jbyteArray bytes = env->NewByteArray(static_cast<jsize>(message.size()));
  env->SetByteArrayRegion(bytes, 0, static_cast<jsize>(message.size()), reinterpret_cast<const jbyte*>(message.data()));
  env->CallVoidMethod(host->owner, host->inspected, session, bytes);
  env->DeleteLocalRef(bytes);
  if (attached) host->vm->DetachCurrentThread();
}

facebook::hermes::cdp::CDPAgent& inspectorAgent(Host* host, int session) {
  auto found = host->agents.find(session);
  if (found != host->agents.end()) return *found->second;
  auto agent = facebook::hermes::cdp::CDPAgent::create(
      1,
      *host->cdp,
      [host](facebook::hermes::debugger::RuntimeTask task) {
        host->units->post(runInspectorTask, new facebook::hermes::debugger::RuntimeTask(std::move(task)));
      },
      [host, session](const std::string& message) { sendInspected(host, session, message); });
  auto& result = *agent;
  host->agents[session] = std::move(agent);
  return result;
}
#endif

static int healthFd = -1;

static int answerHealth(int fd, int, void*) {
  eventfd_t value;
  eventfd_read(fd, &value);
  nativium::HealthWatch::answer();
  return 1;
}

static void pingJavaScriptThread() {
  if constexpr (threads::hasThread) threads::bridge().post(threads::Side::Js, nativium::HealthWatch::answer, threads::Kind::Post, false);
  else eventfd_write(healthFd, 1);
}

extern "C" {

JNIEXPORT void JNICALL Java_dev_nativium_CrashMonitor_watchHealth(JNIEnv* env, jclass, jstring directory) {
  if (!threads::hasThread && healthFd < 0) {
    healthFd = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
    ALooper_addFd(ALooper_forThread(), healthFd, ALOOPER_POLL_CALLBACK, ALOOPER_EVENT_INPUT, answerHealth, nullptr);
  }
#ifdef NATIVIUM_CDP
  bool isSampled = false;
#else
  bool isSampled = true;
#endif
  const char* path = env->GetStringUTFChars(directory, nullptr);
  nativium::HealthWatch::start(path, pingJavaScriptThread, isSampled);
  env->ReleaseStringUTFChars(directory, path);
}

JNIEXPORT jlong JNICALL Java_dev_nativium_NativeHost_nativeCreate(JNIEnv* env, jobject owner, jfloatArray measured,
                                                                      jstring name, jstring baseURL, jstring url,
                                                                      jstring languages) {
  auto page = std::make_shared<Page>();
  auto* host = new Host{*page};
  env->GetJavaVM(&host->vm);
  nativium::unitJavaVM() = host->vm;
  const char* chars = env->GetStringUTFChars(name, nullptr);
  host->name = chars;
  env->ReleaseStringUTFChars(name, chars);
  chars = env->GetStringUTFChars(baseURL, nullptr);
  host->baseURL = chars;
  env->ReleaseStringUTFChars(baseURL, chars);
  chars = env->GetStringUTFChars(url, nullptr);
  host->url = chars;
  env->ReleaseStringUTFChars(url, chars);
  chars = env->GetStringUTFChars(languages, nullptr);
  host->languages = chars;
  env->ReleaseStringUTFChars(languages, chars);
  host->owner = env->NewGlobalRef(owner);
  host->renderer->vm = host->vm;
  host->renderer->owner = std::unique_ptr<_jobject, ReleaseRef>(host->owner, ReleaseRef{host->vm});
  host->measured = static_cast<jfloatArray>(env->NewGlobalRef(measured));
  jfloatArray viewSize = env->NewFloatArray(2);
  host->viewSize = static_cast<jfloatArray>(env->NewGlobalRef(viewSize));
  env->DeleteLocalRef(viewSize);
  jclass type = env->GetObjectClass(owner);
  host->measure = env->GetMethodID(type, "measure", "(Ljava/lang/String;Ljava/lang/String;FIZFILjava/lang/String;[F)V");
  host->carets = env->GetMethodID(type, "carets", "(Ljava/lang/String;Ljava/lang/String;FIZFILjava/lang/String;Z[F)V");
  host->renderer->render = env->GetMethodID(type, "render", "([II[Ljava/lang/String;[I[I[Ljava/lang/String;[I)V");
  host->request = env->GetMethodID(type, "request", "(ILjava/lang/String;Ljava/lang/String;[Ljava/lang/String;[BZLjava/lang/String;)V");
  host->cancelRequest = env->GetMethodID(type, "cancelRequest", "(I)V");
  host->schedule = env->GetMethodID(type, "scheduleTimer", "(IJ)V");
  host->cancel = env->GetMethodID(type, "cancelTimer", "(I)V");
  host->screenshot = env->GetMethodID(type, "screenshot", "()V");
  host->sweep = env->GetMethodID(type, "sweep", "(IFD)V");
  host->tap = env->GetMethodID(type, "tap", "(FFI)V");
  host->press = env->GetMethodID(type, "press", "(Ljava/lang/String;Z)V");
  host->drag = env->GetMethodID(type, "drag", "(FFFFDI)V");
  host->prefer = env->GetMethodID(type, "prefer", "(IFI)V");
  host->send = env->GetMethodID(type, "send", "(Ljava/lang/String;)V");
  host->reload = env->GetMethodID(type, "reload", "(Ljava/lang/String;)V");
  host->prerender = env->GetMethodID(type, "prerender", "(Ljava/lang/String;)V");
  host->cancelPrerender = env->GetMethodID(type, "cancelPrerender", "(Ljava/lang/String;)V");
  host->cookie = env->GetMethodID(type, "cookie", "(Ljava/lang/String;)Ljava/lang/String;");
  host->cookieList = env->GetMethodID(type, "cookieList", "(Ljava/lang/String;)Ljava/lang/String;");
  host->setCookie = env->GetMethodID(type, "setCookie", "(Ljava/lang/String;Ljava/lang/String;)V");
  host->openURL = env->GetMethodID(type, "openURL", "(Ljava/lang/String;)V");
  host->setHistory = env->GetMethodID(type, "setHistory", "(II)V");
  host->commitAutofill = env->GetMethodID(type, "commitAutofill", "()V");
  host->dialog = env->GetMethodID(type, "dialog", "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
  host->renderer->wantImages = env->GetMethodID(type, "wantImages", "(Ljava/lang/String;)V");
  host->wordBreaks = env->GetMethodID(type, "wordBreaks", "(Ljava/lang/String;)[I");
  host->focus = env->GetMethodID(type, "focus", "(I)V");
  host->blur = env->GetMethodID(type, "blur", "(I)V");
  host->renderer->scrollTo = env->GetMethodID(type, "scrollTo", "(IFF)V");
  host->renderer->showFonts = env->GetMethodID(type, "showFonts", "(Ljava/util/Map;)V");
  host->scrollBy = env->GetMethodID(type, "scrollBy", "(IFF)V");
  host->type = env->GetMethodID(type, "type", "(ILjava/lang/String;[Ljava/lang/String;)V");
  host->keys = env->GetMethodID(type, "keys", "([Ljava/lang/String;J)V");
  host->field = env->GetMethodID(type, "field", "()Ljava/lang/String;");
  host->requestFrame = env->GetMethodID(type, "requestFrame", "()V");
  host->renderer->playTracks = env->GetMethodID(type, "playTracks", "([D)V");
  host->wakeAt = env->GetMethodID(type, "wakeAt", "(J)V");
  host->storageLoad = env->GetMethodID(type, "storageLoad", "(I)Ljava/lang/String;");
  host->storageSet = env->GetMethodID(type, "storageSet", "(Ljava/lang/String;Ljava/lang/String;I)V");
  host->storageSwap = env->GetMethodID(type, "storageSwap", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;I)Z");
  host->storageClear = env->GetMethodID(type, "storageClear", "(I)V");
  host->storageVersion = env->GetMethodID(type, "storageVersion", "(I)D");
  host->fontFaces = env->GetMethodID(type, "fontFaces", "([Ljava/lang/String;)V");
  host->fieldAnswered = env->GetMethodID(type, "fieldAnswered", "(ILjava/lang/String;II)V");
  host->takeFonts = env->GetMethodID(type, "takeFonts", "()Ljava/util/Map;");
  host->loadFont = env->GetMethodID(type, "loadFont", "(I)V");
  host->tapHighlighted = env->GetMethodID(type, "tapHighlighted", "(I[F)V");
  host->reader = env->GetMethodID(type, "reader", "()Ljava/lang/String;");
  host->freed = env->GetMethodID(type, "freed", "()V");
  host->printPaper = env->GetMethodID(type, "printPaper", "()[F");
  host->measureView = env->GetMethodID(type, "measureView", "(IFFFFF[F)Z");
  host->snapshot = env->GetMethodID(type, "snapshot", "(Ljava/lang/String;)V");
  host->printPages = env->GetMethodID(type, "printPages", "([F[I[FLjava/lang/String;[F[Ljava/lang/String;)V");
  host->dateFormats = env->GetMethodID(type, "dateFormats", "()Ljava/lang/String;");
  host->intlData = env->GetMethodID(type, "intlData",
                                    "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
  env->DeleteLocalRef(type);
  jclass moduleType = env->FindClass("dev/nativium/NativeModule");
  nativeObserve = env->GetMethodID(moduleType, "nativeObserve", "(IZD)V");
  env->DeleteLocalRef(moduleType);
  host->link = std::make_unique<NativeLink>(env, owner, nativeObserve, NativeLink::Home::Page);
  host->link->beforeUi = [host] { host->release(); };
  host->outgoing = std::make_unique<threads::Frames>(
      [](std::function<void()> body) { threads::toUi(std::move(body)); },
      [page = std::weak_ptr(page)] {
        threads::toJs([page = page.lock()] {
          if (page != nullptr && page->isOpen && page->host->outgoing->isHeld()) page->host->sync(false);
        });
      });
  host->fetches = std::make_shared<BlockingFetch>(env, owner);
#ifdef NATIVIUM_CDP
  host->inspected = env->GetMethodID(env->GetObjectClass(owner), "inspected", "(I[B)V");
#endif
  jlong handle = 0;
  {
    std::lock_guard guard(pages().lock);
    handle = ++pages().last;
    pages().open[handle] = page;
  }
  threads::toJs([page, host] {
    host->open();
    page->host = host;
    page->isReady = true;
    page->isReady.notify_all();
  });
  return handle;
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_NativeHost_nativeSetEnv(JNIEnv*, jobject, jlong handle, jfloat width,
                                                                      jfloat height, jfloat fontScale, jboolean dark,
                                                                      jboolean reducedMotion, jboolean highContrast,
                                                                      jboolean highDynamicRange, jboolean hover,
                                                                      jboolean coarse, jboolean anyHover,
                                                                      jboolean anyFine, jfloat top, jfloat right,
                                                                      jfloat bottom, jfloat left, jfloat scale) {
  bool isResized = drawn(handle)->resize(width, height);
  SnEnv next{width, height, fontScale, static_cast<bool>(dark), static_cast<bool>(hover),
                                    static_cast<bool>(coarse), static_cast<bool>(anyHover), static_cast<bool>(anyFine),
                                    static_cast<bool>(reducedMotion), static_cast<bool>(highContrast),
                                    static_cast<bool>(highContrast), false, static_cast<bool>(highDynamicRange),
                                    {top, right, bottom, left}, scale};
  toJs(handle, [next](Host* host) { host->setEnv(next); });
  return isResized;
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeEnvironmentChanged(JNIEnv*, jobject, jlong handle,
                                                                                  jboolean isResized) {
  toJs(handle, [isResized = static_cast<bool>(isResized)](Host* host) {
    host->enter([&] { host->callBridge("environmentChanged", isResized); });
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeSetScreen(JNIEnv*, jobject, jlong handle, jfloat width,
                                                                         jfloat height) {
  toJs(handle, [=](Host* host) {
    host->screenWidth = width;
    host->screenHeight = height;
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeSetSystemSheet(JNIEnv* env, jobject, jlong handle, jstring css) {
  toJs(handle, [sheet = utf8(env, css)](Host* host) { host->setSystemSheet(sheet); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeSetCacheDirectory(JNIEnv* env, jobject, jstring path) {
  const char* chars = env->GetStringUTFChars(path, nullptr);
  nativium::unitCacheDirectory() = chars;
  env->ReleaseStringUTFChars(path, chars);
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeRun(JNIEnv* env, jobject, jlong handle, jobject assets,
                                                                  jstring path, jstring sourceURL) {
  const char* name = env->GetStringUTFChars(path, nullptr);
  AAsset* asset = AAssetManager_open(AAssetManager_fromJava(env, assets), name, AASSET_MODE_BUFFER);
  std::string file = name;
  env->ReleaseStringUTFChars(path, name);
  const char* chars = env->GetStringUTFChars(sourceURL, nullptr);
  std::string url = chars;
  env->ReleaseStringUTFChars(sourceURL, chars);
  if (asset == nullptr) {
    __android_log_print(ANDROID_LOG_ERROR, TAG, "missing asset %s", file.c_str());
    return;
  }
  auto evaluate = [handle, url](std::shared_ptr<const jsi::Buffer> code) {
    toJs(handle, [url, code = std::move(code)](Host* host) { host->evaluate(code, url); });
  };
  auto buffer = std::make_shared<AssetBuffer>(asset);
  if (buffer->data() != nullptr && reinterpret_cast<uintptr_t>(buffer->data()) % alignof(uint64_t) == 0) return evaluate(std::move(buffer));
  const uint8_t* start = buffer->data();
  if (start == nullptr) {
    __android_log_print(ANDROID_LOG_ERROR, TAG, "unreadable asset %s", file.c_str());
    return;
  }
  evaluate(std::make_shared<Bytes>(std::vector<uint8_t>(start, start + buffer->size())));
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeEvaluate(JNIEnv* env, jobject, jlong handle,
                                                                       jbyteArray source, jstring url) {
  const char* chars = env->GetStringUTFChars(url, nullptr);
  std::string name = chars;
  env->ReleaseStringUTFChars(url, chars);
  std::string code(static_cast<size_t>(env->GetArrayLength(source)), '\0');
  env->GetByteArrayRegion(source, 0, static_cast<jsize>(code.size()), reinterpret_cast<jbyte*>(code.data()));
  toJs(handle, [source = std::make_shared<jsi::StringBuffer>(std::move(code)), name](Host* host) { host->evaluate(source, name); });
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_Halves_isChecked(JNIEnv*, jobject) { return threads::isChecked; }

JNIEXPORT jboolean JNICALL Java_dev_nativium_Halves_hasThread(JNIEnv*, jobject) { return threads::hasThread; }

JNIEXPORT jboolean JNICALL Java_dev_nativium_Halves_isUi(JNIEnv*, jobject) { return threads::isIn(threads::Side::Ui); }

JNIEXPORT jboolean JNICALL Java_dev_nativium_Halves_isJs(JNIEnv*, jobject) { return threads::isIn(threads::Side::Js); }

JNIEXPORT void JNICALL Java_dev_nativium_Halves_refuse(JNIEnv* env, jobject, jstring message) {
  try {
    threads::fail(utf8(env, message));
  } catch (const threads::Refused&) {
    env->ThrowNew(env->FindClass("java/lang/IllegalStateException"), "refused");
  }
}

JNIEXPORT void JNICALL Java_dev_nativium_Halves_own(JNIEnv* env, jobject halves) {
  static int wakeFd = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
  static JavaVM* vm = nullptr;
  env->GetJavaVM(&vm);
  static jobject owner = env->NewGlobalRef(halves);
  jclass type = env->GetObjectClass(halves);
  static jmethodID wakeUi = env->GetMethodID(type, "wakeUi", "()V");
  static jmethodID crash = env->GetMethodID(type, "crash", "(Ljava/lang/Throwable;)V");
  env->DeleteLocalRef(type);
  static auto current = [] {
    JNIEnv* e = nullptr;
    vm->GetEnv(reinterpret_cast<void**>(&e), JNI_VERSION_1_6);
    return e;
  };
  threads::Bridge& bridge = threads::bridge();
  bridge.own(threads::Side::Js, gettid());
  bridge.wake = [](threads::Side side) {
    if (side == threads::Side::Js) eventfd_write(wakeFd, 1);
    else current()->CallVoidMethod(owner, wakeUi);
  };
  bridge.settle = [] {
    JNIEnv* e = current();
    jthrowable error = e->ExceptionOccurred();
    if (error == nullptr) return;
    e->ExceptionClear();
    e->CallVoidMethod(owner, crash, error);
    e->DeleteLocalRef(error);
  };
  ALooper_addFd(ALooper_forThread(), wakeFd, ALOOPER_POLL_CALLBACK, ALOOPER_EVENT_INPUT,
                [](int fd, int, void*) {
                  eventfd_t value;
                  eventfd_read(fd, &value);
                  withAppClasses([] { threads::bridge().drain(threads::Side::Js); });
                  return 1;
                },
                nullptr);
}

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  JNIEnv* env = nullptr;
  vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6);
  jclass type = env->FindClass("dev/nativium/NativeHost");
  appClasses = {vm, static_cast<jclass>(env->NewGlobalRef(type)), env->GetStaticMethodID(type, "nativeWithin", "(J)V")};
  env->DeleteLocalRef(type);
  return JNI_VERSION_1_6;
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeWithin(JNIEnv*, jclass, jlong body) {
  (*reinterpret_cast<const std::function<void()>*>(body))();
}

JNIEXPORT void JNICALL Java_dev_nativium_Halves_drainUi(JNIEnv*, jobject) { threads::bridge().drain(threads::Side::Ui); }

JNIEXPORT jstring JNICALL Java_dev_nativium_NativeHost_nativeBreakHalves(JNIEnv* env, jobject, jlong handle) {
  Host* host = hostOf(handle);
  std::string found = threads::catching([&] { host->core(); }, [&] { host->runtime(); });
  found += threads::withJs([&] {
    return threads::catching([&] { host->renderer->dataOf(0); }, [&] { host->renderer->hit(NONE, 0, 0); },
                             [&] {
                               host->env()->CallVoidMethod(host->owner, host->requestFrame);
                               host->env()->ExceptionClear();
                             });
  });
  return javaString(env, reinterpret_cast<const uint8_t*>(found.data()), found.size());
}

JNIEXPORT jfloat JNICALL Java_dev_nativium_NativeHost_nativeScrollDuringDraw(JNIEnv*, jobject, jlong handle) {
#ifdef NATIVIUM_CDP
  auto scroll = [=] {
    constexpr uint32_t id = NONE - 1;
    std::shared_ptr<Page> page = pageOf(handle);
    page->renderer->duringDraw = [=] { setScroll(handle, id, 0, 900); };
    setScroll(handle, id, 0, 100);
    page->renderer->scroll(id, 0, 0);
    std::lock_guard<std::mutex> lock(page->scrollsLock);
    auto found = page->untaken.extract(id);
    return found.empty() ? -1.0f : found.mapped().second;
  };
  return threads::withJs([&] { return threads::withUi(scroll); });
#else
  return -1;
#endif
}

static std::function<void()> runnable(JNIEnv* env, jobject body) {
  jclass type = env->FindClass("java/lang/Runnable");
  static jmethodID run = env->GetMethodID(type, "run", "()V");
  env->DeleteLocalRef(type);
  JavaVM* vm = nullptr;
  env->GetJavaVM(&vm);
  std::unique_ptr<_jobject, ReleaseRef> kept(env->NewGlobalRef(body), ReleaseRef{vm});
  return threads::shared([vm, kept = std::move(kept)] {
    JNIEnv* e = nullptr;
    vm->GetEnv(reinterpret_cast<void**>(&e), JNI_VERSION_1_6);
    e->CallVoidMethod(kept.get(), run);
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_Halves_runAsJavaScript(JNIEnv* env, jobject, jobject body) {
  threads::toJs(runnable(env, body));
}

JNIEXPORT void JNICALL Java_dev_nativium_Halves_runAfterEvents(JNIEnv* env, jobject, jobject body) {
  threads::bridge().post(threads::Side::Js, runnable(env, body), threads::Kind::Event);
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_NativeHost_nativeIsInspectable(JNIEnv*, jobject) {
#ifdef NATIVIUM_CDP
  return JNI_TRUE;
#else
  return JNI_FALSE;
#endif
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeAwaitReady(JNIEnv*, jobject, jlong handle) {
  pageOf(handle)->isReady.wait(false);
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeInspect(JNIEnv* env, jobject, jlong handle, jint session,
                                                                      jbyteArray message) {
#ifdef NATIVIUM_CDP
  std::string text(static_cast<size_t>(env->GetArrayLength(message)), '\0');
  env->GetByteArrayRegion(message, 0, static_cast<jsize>(text.size()), reinterpret_cast<jbyte*>(text.data()));
  std::shared_ptr<Page> page = pageOf(handle);
  threads::In half(threads::Side::Js);
  inspectorAgent(page->host, session).handleCommand(text);
#endif
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeCloseInspector(JNIEnv*, jobject, jlong handle, jint session) {
#ifdef NATIVIUM_CDP
  std::shared_ptr<Page> page = pageOf(handle);
  threads::In half(threads::Side::Js);
  page->host->agents.erase(session);
#endif
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeReceive(JNIEnv* env, jobject, jlong handle, jstring text) {
  toJs(handle, [message = nativeString(env, text)](Host* host) { host->receive(message); });
}

JNIEXPORT jstring JNICALL Java_dev_nativium_NativeHost_nativeAttribute(JNIEnv* env, jobject, jlong handle, jint id,
                                                                           jstring name) {
  const char* chars = env->GetStringUTFChars(name, nullptr);
  SnStr value = sn_node_data_attribute(drawn(handle)->dataOf(static_cast<uint32_t>(id)),
                                       {reinterpret_cast<const uint8_t*>(chars), std::strlen(chars)});
  env->ReleaseStringUTFChars(name, chars);
  if (value.ptr == nullptr) return nullptr;
  return javaString(env, value.ptr, value.len);
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeEdit(
    JNIEnv* env, jobject, jlong handle, jint token, jint id, jstring baseText, jint baseStart, jint baseEnd,
    jint baseMarkedStart, jint baseMarkedEnd, jstring text, jint start, jint end, jint markedStart, jint markedEnd,
    jboolean isFocused) {
  toJs(handle, [token, id, isFocused,
                 base = FieldText{nativeString(env, baseText), baseStart, baseEnd, baseMarkedStart, baseMarkedEnd},
                 next = FieldText{nativeString(env, text), start, end, markedStart, markedEnd}](Host* host) {
    host->takeInput(token, static_cast<uint32_t>(id), [&] {
      jsi::Runtime& rt = *host->runtime();
      host->callBridge("edit", static_cast<double>(id), Host::fieldObject(rt, base), Host::fieldObject(rt, next),
                       isFocused == JNI_TRUE);
    });
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeSelected(JNIEnv*, jobject, jlong handle, jint token, jint id,
                                                                     jint anchor, jint focus, jint length) {
  toJs(handle, [=](Host* host) {
    host->takeInput(token, static_cast<uint32_t>(id), [&] { host->callBridge("selected", id, anchor, focus, length); });
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeReturned(JNIEnv*, jobject, jlong handle, jint token, jint id) {
  toJs(handle, [=](Host* host) {
    host->takeInput(token, static_cast<uint32_t>(id), [&] {
      host->callBridge("key", id, jsi::String::createFromAscii(*host->runtime(), "Enter"));
    });
  });
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_NativeHost_nativeKey(JNIEnv* env, jobject, jlong handle, jint id,
                                                                      jstring key) {
  const char* chars = env->GetStringUTFChars(key, nullptr);
  std::string name = chars;
  env->ReleaseStringUTFChars(key, chars);
  return withJs(handle, [&](Host* host) { return host->key(static_cast<uint32_t>(id), name); });
}

JNIEXPORT jobjectArray JNICALL Java_dev_nativium_NativeHost_nativeA11y(JNIEnv* env, jobject, jlong handle) {
  std::vector<std::vector<uint8_t>> updates = std::exchange(drawn(handle)->readerUpdates, {});
  jobjectArray out = env->NewObjectArray(static_cast<jsize>(updates.size()), env->FindClass("[B"), nullptr);
  for (size_t i = 0; i < updates.size(); ++i) {
    const std::vector<uint8_t>& bytes = updates[i];
    jbyteArray update = env->NewByteArray(static_cast<jsize>(bytes.size()));
    env->SetByteArrayRegion(update, 0, static_cast<jsize>(bytes.size()), reinterpret_cast<const jbyte*>(bytes.data()));
    env->SetObjectArrayElement(out, static_cast<jsize>(i), update);
    env->DeleteLocalRef(update);
  }
  return out;
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeSetReader(JNIEnv*, jobject, jlong handle, jboolean on) {
  drawn(handle)->readerUpdates.clear();
  toJs(handle, [on](Host* host) {
    sn_core_set_reader(host->core(), on);
    if (!on) return;
    host->pending = true;
    host->flush();
  });
}

JNIEXPORT jint JNICALL Java_dev_nativium_NativeHost_nativeA11yFind(JNIEnv* env, jobject, jlong handle, jint start,
                                                                   jstring key, jboolean forwards) {
  const char* chars = env->GetStringUTFChars(key, nullptr);
  std::string name = chars;
  env->ReleaseStringUTFChars(key, chars);
  SnStr text{reinterpret_cast<const uint8_t*>(name.data()), name.size()};
  return withJs(
      handle, [&](Host* host) { return static_cast<jint>(sn_core_a11y_find(host->core(), static_cast<uint32_t>(start), text, forwards)); }, false);
}

JNIEXPORT jstring JNICALL Java_dev_nativium_NativeHost_nativeA11yFindKeys(JNIEnv* env, jobject) {
  SnStr keys = sn_core_a11y_find_keys();
  return javaString(env, keys.ptr, keys.len);
}

JNIEXPORT jstring JNICALL Java_dev_nativium_NativeHost_nativeRoleName(JNIEnv* env, jobject, jint code) {
  SnStr name = sn_core_a11y_role_name(static_cast<uint8_t>(code));
  return javaString(env, name.ptr, name.len);
}

JNIEXPORT jstring JNICALL Java_dev_nativium_NativeHost_nativeBrokenImage(JNIEnv* env, jobject) {
  SnStr url = sn_broken_image();
  return javaString(env, url.ptr, url.len);
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_NativeHost_nativeAction(JNIEnv* env, jobject, jlong handle, jint id,
                                                                         jstring name, jstring value) {
  return withJs(handle, [id, name = utf8(env, name), value = nativeString(env, value)](Host* host) {
    return host->action(static_cast<uint32_t>(id), name, value);
  });
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_NativeHost_nativeHardwareKey(JNIEnv* env, jobject, jlong handle, jstring code,
                                                                              jstring key, jboolean down, jint modifiers,
                                                                              jboolean repeat) {
  return withJs(handle, [=, code = nativeString(env, code), key = nativeString(env, key)](Host* host) {
    return host->hardwareKey(code, key, down, modifiers, repeat);
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeShot(JNIEnv* env, jobject, jlong handle, jstring png) {
  toJs(handle, [image = utf8(env, png)](Host* host) { host->finishShot(image); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeSwept(JNIEnv* env, jobject, jlong handle, jstring result) {
  toJs(handle, [text = utf8(env, result)](Host* host) { host->finishSweep(text); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeFocused(JNIEnv*, jobject, jlong handle, jint id) {
  toJs(handle, [=](Host* host) { host->focused(id); });
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_NativeHost_nativeBack(JNIEnv*, jobject, jlong handle, jboolean animated) {
  return withJs(handle, [=](Host* host) { return host->back(animated); });
}

JNIEXPORT jint JNICALL Java_dev_nativium_NativeHost_nativeCheckLoad(JNIEnv* env, jobject, jlong handle,
                                                                      jstring directive, jstring url) {
  return static_cast<jint>(pageOf(handle)->checkLoad(utf8(env, directive), utf8(env, url)));
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeReportLoad(JNIEnv* env, jobject, jlong handle,
                                                                       jstring directive, jstring url) {
  toJs(handle, [kind = utf8(env, directive), address = utf8(env, url)](Host* host) { host->reportLoad(kind, address); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeKeyboard(JNIEnv*, jobject, jlong handle, jfloat inset) {
  toJs(handle, [=](Host* host) { host->keyboard(inset); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeVisibility(JNIEnv*, jobject, jlong handle,
                                                                         jboolean hidden) {
  toJs(handle, [=](Host* host) { host->visibility(hidden); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeMarkPrerendering(JNIEnv*, jobject, jlong handle) {
  toJs(handle, [](Host* host) { host->markPrerendering(); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeActivate(JNIEnv*, jobject, jlong handle) {
  toJs(handle, [](Host* host) { host->activate(); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeScroll(JNIEnv*, jobject, jlong handle, jint id, jfloat x,
                                                                        jfloat y) {
  setScroll(handle, static_cast<uint32_t>(id), x, y);
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeScrolled(JNIEnv*, jobject, jlong handle, jint id, jfloat x,
                                                                       jfloat y) {
  toJs(handle, [=](Host* host) { host->scrolled(static_cast<uint32_t>(id), x, y); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeScrollEnded(JNIEnv*, jobject, jlong handle, jint id) {
  toJs(handle, [=](Host* host) { host->scrollEnded(static_cast<uint32_t>(id)); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeFrame(JNIEnv*, jobject, jlong handle, jlong nanos) {
  toJs(handle, [=](Host* host) { host->animate(nanos); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeSync(JNIEnv*, jobject, jlong handle) {
  toJs(handle, [](Host* host) { host->sync(true); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativePurge(JNIEnv*, jobject, jlong handle) {
  toJs(handle, [](Host* host) {
    host->enter([&] { host->runtime()->instrumentation().collectGarbage("memory pressure"); });
    host->workers->purge();
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeReturnFreed(JNIEnv*, jobject) {
  if (mallopt(M_PURGE, 0) == 0) {
    mallopt(M_DECAY_TIME, 0);
    mallopt(M_DECAY_TIME, 1);
  }
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeLoaded(JNIEnv*, jobject, jlong handle, jint id, jint width,
                                                                     jint height, jfloat intrinsicWidth,
                                                                     jfloat intrinsicHeight, jfloat ratio,
                                                                     jint orientation) {
  toJs(handle, [=](Host* host) {
    host->loaded(static_cast<uint32_t>(id), width, height, intrinsicWidth, intrinsicHeight, ratio, orientation);
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeFailed(JNIEnv*, jobject, jlong handle, jint id) {
  toJs(handle, [=](Host* host) { host->failed(static_cast<uint32_t>(id)); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeResponded(JNIEnv* env, jobject, jlong handle, jint id,
                                                                        jint status, jstring statusText, jstring url,
                                                                        jobjectArray headers) {
  std::vector<std::u16string> pairs;
  jsize size = env->GetArrayLength(headers);
  pairs.reserve(static_cast<size_t>(size));
  for (jsize i = 0; i < size; ++i) {
    auto item = static_cast<jstring>(env->GetObjectArrayElement(headers, i));
    pairs.push_back(nativeString(env, item));
    env->DeleteLocalRef(item);
  }
  toJs(handle, [id, status, reason = nativeString(env, statusText), address = nativeString(env, url), pairs = std::move(pairs)](Host* host) {
    host->responded(id, status, reason, address, pairs);
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeReceived(JNIEnv* env, jobject, jlong handle, jint id,
                                                                       jbyteArray chunk) {
  std::vector<uint8_t> bytes(static_cast<size_t>(env->GetArrayLength(chunk)));
  env->GetByteArrayRegion(chunk, 0, static_cast<jsize>(bytes.size()), reinterpret_cast<jbyte*>(bytes.data()));
  toJs(handle, [id, bytes = std::move(bytes)](Host* host) mutable { host->received(id, std::move(bytes)); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeCompleted(JNIEnv* env, jobject, jlong handle, jint id,
                                                                        jstring error) {
  std::optional<std::u16string> message;
  if (error != nullptr) message = nativeString(env, error);
  toJs(handle, [id, message = std::move(message)](Host* host) mutable { host->completed(id, std::move(message)); });
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_NativeHost_nativeSvg(JNIEnv* env, jobject, jlong handle, jint id) {
  std::vector<float> values = encodeSvg(sn_node_data_svg(drawn(handle)->dataOf(static_cast<uint32_t>(id))));
  jfloatArray out = env->NewFloatArray(static_cast<jsize>(values.size()));
  env->SetFloatArrayRegion(out, 0, static_cast<jsize>(values.size()), values.data());
  return out;
}

JNIEXPORT jbyteArray JNICALL Java_dev_nativium_NativeHost_nativeSvgPixels(JNIEnv* env, jobject, jlong handle,
                                                                              jint id) {
  SnSvg svg = sn_node_data_svg(drawn(handle)->dataOf(static_cast<uint32_t>(id)));
  std::vector<std::pair<const uint8_t*, size_t>> parts;
  for (size_t i = 0; i < svg.count; ++i) {
    const SnSvgCommand& command = svg.commands[i];
    if (command.kind == 4) parts.emplace_back(command.pixels, static_cast<size_t>(command.pixel_width) * command.pixel_height * 4);
    std::vector<const SnSvgPaint*> paints;
    if (command.kind <= 1 || command.kind == 6) paints.push_back(&command.paint);
    if (command.kind == 6) paints.push_back(&command.stroke_paint);
    for (const SnSvgPaint* paint : paints)
      if (paint->kind == 4) parts.emplace_back(paint->pixels, static_cast<size_t>(paint->pixel_width) * paint->pixel_height * 4);
  }
  size_t total = 0;
  for (const auto& [pixels, size] : parts) total += size;
  jbyteArray out = env->NewByteArray(static_cast<jsize>(total));
  size_t at = 0;
  for (const auto& [pixels, size] : parts) {
    env->SetByteArrayRegion(out, static_cast<jsize>(at), static_cast<jsize>(size), reinterpret_cast<const jbyte*>(pixels));
    at += size;
  }
  return out;
}

JNIEXPORT jint JNICALL Java_dev_nativium_NativeHost_nativeThemeColor(JNIEnv*, jobject, jlong handle) {
  return drawn(handle)->theme;
}

JNIEXPORT jint JNICALL Java_dev_nativium_NativeHost_nativeBody(JNIEnv*, jobject, jlong handle) {
  return static_cast<jint>(drawn(handle)->body);
}

JNIEXPORT jint JNICALL Java_dev_nativium_NativeHost_nativeViewportMode(JNIEnv*, jobject, jlong handle) {
  return drawn(handle)->viewportMode;
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_NativeHost_nativePieces(JNIEnv* env, jobject, jlong handle, jint id) {
  SnFloats pieces = sn_node_data_pieces(drawn(handle)->dataOf(static_cast<uint32_t>(id)));
  jfloatArray out = env->NewFloatArray(static_cast<jsize>(pieces.len));
  if (pieces.len > 0) env->SetFloatArrayRegion(out, 0, static_cast<jsize>(pieces.len), pieces.ptr);
  return out;
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativePlayTracks(JNIEnv*, jobject, jlong handle) {
  toJs(handle, [](Host* host) { host->playsTracks = true; });
}

JNIEXPORT jintArray JNICALL Java_dev_nativium_NativeHost_nativeStaleCaptures(JNIEnv* env, jobject, jlong handle) {
  std::unordered_set<uint32_t> stale = std::exchange(drawn(handle)->stale, {});
  std::vector<jint> ids(stale.begin(), stale.end());
  jintArray out = env->NewIntArray(static_cast<jsize>(ids.size()));
  if (!ids.empty()) env->SetIntArrayRegion(out, 0, static_cast<jsize>(ids.size()), ids.data());
  return out;
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_NativeHost_nativeClip(JNIEnv* env, jobject, jlong handle, jint id) {
  SnClip clip = sn_node_data_clip(drawn(handle)->dataOf(static_cast<uint32_t>(id)));
  std::vector<float> values{static_cast<float>(clip.level_count)};
  size_t at = 0;
  for (size_t level = 0; level < clip.level_count; ++level) {
    values.push_back(static_cast<float>(clip.levels[level]));
    for (size_t i = 0; i < clip.levels[level] && at < clip.count; ++i) encodePath(values, clip.paths[at++]);
  }
  jfloatArray out = env->NewFloatArray(static_cast<jsize>(values.size()));
  env->SetFloatArrayRegion(out, 0, static_cast<jsize>(values.size()), values.data());
  return out;
}

JNIEXPORT jbyteArray JNICALL Java_dev_nativium_NativeHost_nativeMask(JNIEnv* env, jobject, jlong handle, jint id) {
  SnMask mask = sn_node_data_mask(drawn(handle)->dataOf(static_cast<uint32_t>(id)));
  size_t pixels = static_cast<size_t>(mask.width) * mask.height;
  float header[6] = {static_cast<float>(mask.width), static_cast<float>(mask.height), mask.rect[0], mask.rect[1], mask.rect[2], mask.rect[3]};
  jbyteArray out = env->NewByteArray(static_cast<jsize>(sizeof(header) + pixels));
  env->SetByteArrayRegion(out, 0, sizeof(header), reinterpret_cast<const jbyte*>(header));
  if (pixels > 0) env->SetByteArrayRegion(out, sizeof(header), static_cast<jsize>(pixels), reinterpret_cast<const jbyte*>(mask.alpha));
  return out;
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_NativeHost_nativeSvgFilter(JNIEnv* env, jobject, jlong handle, jint id,
                                                                         jint index, jfloat x, jfloat y, jfloat width,
                                                                         jfloat height, jint pixelWidth, jint pixelHeight,
                                                                         jbyteArray pixels) {
  size_t size = static_cast<size_t>(pixelWidth) * static_cast<size_t>(pixelHeight) * 4;
  if (pixelWidth <= 0 || pixelHeight <= 0 || static_cast<size_t>(env->GetArrayLength(pixels)) != size) return JNI_FALSE;
  jbyte* bytes = env->GetByteArrayElements(pixels, nullptr);
  bool done = sn_node_data_svg_filter(drawn(handle)->dataOf(static_cast<uint32_t>(id)), static_cast<uint32_t>(index), x, y,
                                      width, height, static_cast<uint32_t>(pixelWidth),
                                      static_cast<uint32_t>(pixelHeight), reinterpret_cast<uint8_t*>(bytes));
  env->ReleaseByteArrayElements(pixels, bytes, done ? 0 : JNI_ABORT);
  return done ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_NativeHost_nativeSvgImage(JNIEnv* env, jobject, jlong handle, jint id,
                                                                            jfloat width, jfloat height) {
  SnSvgImage* image =
      withJs(handle, [=](Host* host) { return sn_core_svg_image(host->core(), static_cast<uint32_t>(id), width, height); }, false);
  std::vector<float> values = encodeSvg(sn_svg_image_svg(image));
  sn_svg_image_free(image);
  jfloatArray out = env->NewFloatArray(static_cast<jsize>(values.size()));
  env->SetFloatArrayRegion(out, 0, static_cast<jsize>(values.size()), values.data());
  return out;
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_NativeHost_nativePaint(JNIEnv* env, jobject, jlong handle, jint id) {
  std::vector<float> values = encodePaint(sn_node_data_paint(drawn(handle)->dataOf(static_cast<uint32_t>(id))));
  jfloatArray out = env->NewFloatArray(static_cast<jsize>(values.size()));
  env->SetFloatArrayRegion(out, 0, static_cast<jsize>(values.size()), values.data());
  return out;
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_NativeHost_nativeTextPaint(JNIEnv* env, jobject, jlong handle,
                                                                                jint id) {
  std::vector<float> values = encodeTextPaint(sn_node_data_text_paint(drawn(handle)->dataOf(static_cast<uint32_t>(id))));
  jfloatArray out = env->NewFloatArray(static_cast<jsize>(values.size()));
  env->SetFloatArrayRegion(out, 0, static_cast<jsize>(values.size()), values.data());
  return out;
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_NativeHost_nativeLayerTile(JNIEnv* env, jobject, jfloatArray raw,
                                                                                jfloat width, jfloat height,
                                                                                jfloat ratio) {
  float values[14];
  env->GetFloatArrayRegion(raw, 0, 14, values);
  SnLayer layer{};
  std::copy(values, values + 4, layer.origin);
  std::copy(values + 4, values + 8, layer.position);
  layer.size_mode = static_cast<uint8_t>(values[8]);
  layer.size[0] = values[9];
  layer.size[1] = values[10];
  layer.repeat[0] = static_cast<uint8_t>(values[11]);
  layer.repeat[1] = static_cast<uint8_t>(values[12]);
  layer.resolution = values[13];
  float tile[6];
  sn_layer_tile(&layer, width, height, ratio, tile);
  jfloatArray out = env->NewFloatArray(6);
  env->SetFloatArrayRegion(out, 0, 6, tile);
  return out;
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_NativeHost_nativeBorderImagePieces(JNIEnv* env, jobject, jfloatArray raw,
                                                                                       jfloat width, jfloat height) {
  float values[20];
  env->GetFloatArrayRegion(raw, 0, 20, values);
  SnBorderImage border{};
  std::copy(values, values + 4, border.area);
  std::copy(values + 4, values + 8, border.slice);
  for (int side = 0; side < 4; ++side) border.percent[side] = static_cast<uint8_t>(values[8 + side]);
  border.fill = values[12] != 0.0f;
  std::copy(values + 13, values + 17, border.widths);
  border.repeat[0] = static_cast<uint8_t>(values[17]);
  border.repeat[1] = static_cast<uint8_t>(values[18]);
  border.scale = values[19];
  float pieces[9 * 14];
  size_t count = sn_border_image_pieces(&border, width, height, pieces);
  jfloatArray out = env->NewFloatArray(static_cast<jsize>(count * 14));
  env->SetFloatArrayRegion(out, 0, static_cast<jsize>(count * 14), pieces);
  return out;
}

JNIEXPORT jbyteArray JNICALL Java_dev_nativium_NativeHost_nativeScriptFont(JNIEnv* env, jobject, jstring url) {
  const char* chars = env->GetStringUTFChars(url, nullptr);
  SnStr key{reinterpret_cast<const uint8_t*>(chars), std::strlen(chars)};
  size_t size = sn_font_data(key, nullptr, 0);
  jbyteArray out = nullptr;
  if (size > 0) {
    std::vector<uint8_t> bytes(size);
    if (sn_font_data(key, bytes.data(), size) == size) {
      out = env->NewByteArray(static_cast<jsize>(size));
      env->SetByteArrayRegion(out, 0, static_cast<jsize>(size), reinterpret_cast<const jbyte*>(bytes.data()));
    }
  }
  env->ReleaseStringUTFChars(url, chars);
  return out;
}

JNIEXPORT jstring JNICALL Java_dev_nativium_NativeHost_nativeLocalFont(JNIEnv* env, jobject, jstring name) {
  const char* chars = env->GetStringUTFChars(name, nullptr);
  SnStr key{reinterpret_cast<const uint8_t*>(chars), std::strlen(chars)};
  uint32_t face = 0;
  size_t size = sn_local_font(key, nullptr, 0, &face);
  jstring out = nullptr;
  if (size > 0) {
    std::string path(size, '\0');
    if (sn_local_font(key, reinterpret_cast<uint8_t*>(path.data()), size, &face) == size) {
      std::string encoded = std::to_string(face) + ":" + path;
      out = env->NewStringUTF(encoded.c_str());
    }
  }
  env->ReleaseStringUTFChars(name, chars);
  return out;
}

JNIEXPORT jbyteArray JNICALL Java_dev_nativium_NativeHost_nativeDecodeFont(JNIEnv* env, jobject, jlong handle,
                                                                               jbyteArray data) {
  jsize length = env->GetArrayLength(data);
  std::vector<uint8_t> bytes(static_cast<size_t>(length));
  env->GetByteArrayRegion(data, 0, length, reinterpret_cast<jbyte*>(bytes.data()));
  SnStr decoded = sn_decode_font(bytes.data(), bytes.size());
  jbyteArray out = env->NewByteArray(static_cast<jsize>(decoded.len));
  if (decoded.len > 0) {
    env->SetByteArrayRegion(out, 0, static_cast<jsize>(decoded.len), reinterpret_cast<const jbyte*>(decoded.ptr));
  }
  return out;
}

JNIEXPORT jintArray JNICALL Java_dev_nativium_NativeHost_nativeFontCoverage(JNIEnv* env, jobject, jlong handle,
                                                                               jbyteArray data) {
  jsize length = env->GetArrayLength(data);
  std::vector<uint8_t> bytes(static_cast<size_t>(length));
  env->GetByteArrayRegion(data, 0, length, reinterpret_cast<jbyte*>(bytes.data()));
  Host* host = hostOf(handle);
  if (host == nullptr) return nullptr;
  SnIds ranges = sn_core_font_coverage(host->core(), bytes.data(), bytes.size());
  if (!ranges.valid) return nullptr;
  jintArray out = env->NewIntArray(static_cast<jsize>(ranges.len));
  if (ranges.len > 0) {
    env->SetIntArrayRegion(out, 0, static_cast<jsize>(ranges.len), reinterpret_cast<const jint*>(ranges.ptr));
  }
  return out;
}

JNIEXPORT jintArray JNICALL Java_dev_nativium_NativeHost_nativeFontPalette(JNIEnv* env, jobject, jstring program,
                                                                              jbyteArray table) {
  const char* chars = env->GetStringUTFChars(program, nullptr);
  std::string text(chars);
  env->ReleaseStringUTFChars(program, chars);
  jsize length = env->GetArrayLength(table);
  std::vector<uint8_t> bytes(static_cast<size_t>(length));
  env->GetByteArrayRegion(table, 0, length, reinterpret_cast<jbyte*>(bytes.data()));
  std::vector<uint32_t> colors(65536);
  size_t count = sn_font_palette(SnStr{reinterpret_cast<const uint8_t*>(text.data()), text.size()}, bytes.data(),
                                 bytes.size(), colors.data(), colors.size());
  if (count == 0) return nullptr;
  jintArray out = env->NewIntArray(static_cast<jsize>(count));
  env->SetIntArrayRegion(out, 0, static_cast<jsize>(count), reinterpret_cast<const jint*>(colors.data()));
  return out;
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeFontsMoved(JNIEnv*, jobject, jlong handle, jboolean invalidates) {
  Host* host = hostOf(handle);
  if (host == nullptr) return;
  host->fontsMoved = true;
  host->pending = true;
  if (invalidates) sn_core_invalidate_fonts(host->core());
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeFontsLoaded(JNIEnv*, jobject, jlong handle) {
  Host* host = hostOf(handle);
  if (host == nullptr) return;
  host->sync(true);
  host->enter([&] { host->callBridge("fontsChanged"); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeFontStatus(JNIEnv*, jobject, jlong handle, jint index,
                                                                         jint status) {
  if (Host* host = hostOf(handle)) sn_core_set_font_status(host->core(), static_cast<uint32_t>(index), static_cast<uint8_t>(status));
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeBackground(JNIEnv* env, jobject, jlong handle, jint id,
                                                                        jstring url, jfloat width, jfloat height) {
  toJs(handle, [id, width, height, source = utf8(env, url)](Host* host) {
    sn_core_background(host->core(), static_cast<uint32_t>(id),
                       {reinterpret_cast<const uint8_t*>(source.data()), source.size()}, width, height, now());
    host->wake();
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeSetImage(JNIEnv* env, jobject, jlong handle, jstring url,
                                                                      jint width, jint height, jbyteArray pixels) {
  std::vector<uint8_t> bytes;
  if (pixels != nullptr) {
    bytes.resize(static_cast<size_t>(env->GetArrayLength(pixels)));
    env->GetByteArrayRegion(pixels, 0, static_cast<jsize>(bytes.size()), reinterpret_cast<jbyte*>(bytes.data()));
  }
  toJs(handle, [width, height, source = utf8(env, url), bytes = std::move(bytes)](Host* host) {
    bool valid = !bytes.empty() && bytes.size() == static_cast<size_t>(width) * static_cast<size_t>(height) * 4;
    sn_core_set_image(host->core(), {reinterpret_cast<const uint8_t*>(source.data()), source.size()},
                      static_cast<uint32_t>(width), static_cast<uint32_t>(height), valid ? bytes.data() : nullptr);
    host->sync(true);
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeSetImageData(JNIEnv* env, jobject, jlong handle,
                                                                          jstring url, jbyteArray data) {
  std::vector<uint8_t> bytes(static_cast<size_t>(env->GetArrayLength(data)));
  env->GetByteArrayRegion(data, 0, static_cast<jsize>(bytes.size()), reinterpret_cast<jbyte*>(bytes.data()));
  toJs(handle, [source = utf8(env, url), bytes = std::move(bytes)](Host* host) {
    sn_core_set_image_data(host->core(), {reinterpret_cast<const uint8_t*>(source.data()), source.size()}, bytes.data(),
                           bytes.size());
    host->sync(true);
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeFontsChanged(JNIEnv*, jobject, jlong handle) {
  toJs(handle, [](Host* host) { host->enter([&] { host->callBridge("fontsChanged"); }); });
}

JNIEXPORT jintArray JNICALL Java_dev_nativium_NativeHost_nativeHit(JNIEnv* env, jobject, jlong handle, jint surface,
                                                                     jfloat x, jfloat y, jintArray playedIds,
                                                                     jfloatArray playedValues) {
  std::vector<uint32_t> played(static_cast<size_t>(env->GetArrayLength(playedIds)));
  env->GetIntArrayRegion(playedIds, 0, static_cast<jsize>(played.size()), reinterpret_cast<jint*>(played.data()));
  std::vector<float> transforms(static_cast<size_t>(env->GetArrayLength(playedValues)));
  env->GetFloatArrayRegion(playedValues, 0, static_cast<jsize>(transforms.size()), transforms.data());
  std::array<jint, 3> found = drawn(handle)->hit(static_cast<uint32_t>(surface), x, y, played, transforms);
  jintArray out = env->NewIntArray(3);
  env->SetIntArrayRegion(out, 0, 3, found.data());
  return out;
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeResizeBegin(JNIEnv*, jobject, jlong handle, jint id,
                                                                         jfloat x, jfloat y) {
  toJs(handle, [=](Host* host) {
    host->takeScrolls();
    sn_core_resize_from(host->core(), static_cast<uint32_t>(id), x, y);
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeResizeMove(JNIEnv*, jobject, jlong handle, jint id, jfloat x,
                                                                        jfloat y) {
  toJs(handle, [=](Host* host) {
    std::array<float, 2> size{};
    if (!sn_core_resize_move(host->core(), x, y, size.data())) return;
    auto side = [](float value) { return std::isnan(value) ? std::string() : std::to_string(static_cast<int>(value)); };
    std::string text = side(size[0]) + " " + side(size[1]);
    host->action(static_cast<uint32_t>(id), "resize", std::u16string(text.begin(), text.end()));
    host->sync(true);
  });
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_NativeHost_nativeSnap(JNIEnv* env, jobject, jlong handle, jint id,
                                                                         jfloat x, jfloat y, jfloat dx, jfloat dy) {
  const auto& snaps = drawn(handle)->snaps;
  auto found = snaps.find(static_cast<uint32_t>(id));
  float out[2] = {0, 0};
  std::array<uint32_t, 2> areas{};
  if (found == snaps.end() || !sn_snap_land(found->second.get(), x, y, dx, dy, areas.data(), out)) return nullptr;
  toJs(handle, [id, areas](Host* host) { sn_core_snapped(host->core(), static_cast<uint32_t>(id), areas.data()); });
  jfloatArray result = env->NewFloatArray(2);
  env->SetFloatArrayRegion(result, 0, 2, out);
  return result;
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeSurface(JNIEnv* env, jobject, jlong handle, jint id,
                                                                      jfloat width, jfloatArray insets) {
  std::optional<std::array<float, 4>> values;
  if (insets != nullptr) env->GetFloatArrayRegion(insets, 0, 4, values.emplace().data());
  drawn(handle)->present(static_cast<uint32_t>(id), width >= 0);
  toJs(handle, [=](Host* host) {
    sn_core_set_surface(host->core(), static_cast<uint32_t>(id), width, values ? values->data() : nullptr);
    host->sync(true);
  });
}

static std::optional<std::vector<uint8_t>> byteVector(JNIEnv* env, jbyteArray data) {
  std::optional<std::vector<uint8_t>> bytes;
  if (data != nullptr) {
    bytes.emplace(static_cast<size_t>(env->GetArrayLength(data)));
    env->GetByteArrayRegion(data, 0, static_cast<jsize>(bytes->size()), reinterpret_cast<jbyte*>(bytes->data()));
  }
  return bytes;
}

static jbyteArray javaBytes(JNIEnv* env, const std::optional<std::vector<uint8_t>>& bytes) {
  if (!bytes) return nullptr;
  jbyteArray out = env->NewByteArray(static_cast<jsize>(bytes->size()));
  env->SetByteArrayRegion(out, 0, static_cast<jsize>(bytes->size()), reinterpret_cast<const jbyte*>(bytes->data()));
  return out;
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeDeliverSpec(JNIEnv* env, jobject, jlong handle,
                                                                          jboolean isStream, jdouble target, jint state,
                                                                          jint kind, jdouble number, jstring text,
                                                                          jstring message, jbyteArray data) {
  toJs(handle, [isStream, target, state, kind, number, name = text == nullptr ? std::u16string() : nativeString(env, text),
                 detail = message == nullptr ? std::u16string() : nativeString(env, message), bytes = byteVector(env, data)](Host* host) mutable {
    host->deliverNative(isStream == JNI_TRUE, target, state, kind, number, name, detail, std::move(bytes));
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_WorkerNatives_nativeDeliver(JNIEnv* env, jobject, jlong link, jboolean isStream,
                                                                         jdouble target, jint state, jint kind,
                                                                         jdouble number, jbyteArray text,
                                                                         jbyteArray message, jbyteArray data) {
  using Kind = nativium::NativeOutcome::Kind;
  auto utf8 = [env](jbyteArray bytes) {
    std::optional<std::vector<uint8_t>> found = byteVector(env, bytes);
    return found ? std::string(found->begin(), found->end()) : std::string();
  };
  nativium::NativeOutcome outcome;
  outcome.number = number;
  if (state == 2) {
    outcome.kind = Kind::Error;
    outcome.text = utf8(text);
    outcome.message = utf8(message);
  } else {
    static const Kind kinds[] = {Kind::Void, Kind::Number, Kind::Bool, Kind::String, Kind::Bytes};
    outcome.kind = kind >= 0 && kind <= 4 ? kinds[kind] : Kind::Void;
    outcome.text = utf8(text);
    outcome.bytes = byteVector(env, data).value_or(std::vector<uint8_t>());
  }
  auto& port = *reinterpret_cast<std::shared_ptr<nativium::WorkerPort>*>(link);
  if (isStream == JNI_TRUE) port->stream(target, state, std::move(outcome));
  else port->settle(target, std::move(outcome));
}

JNIEXPORT jbyteArray JNICALL Java_dev_nativium_WorkerNatives_nativeEmit(JNIEnv* env, jobject, jlong link, jint id,
                                                                            jbyteArray data) {
  std::optional<std::vector<uint8_t>> bytes = byteVector(env, data);
  auto& port = *reinterpret_cast<std::shared_ptr<nativium::WorkerPort>*>(link);
  return javaBytes(env, port->emit(static_cast<uint32_t>(id), 0, bytes ? bytes->data() : nullptr, bytes ? bytes->size() : 0));
}

JNIEXPORT jbyteArray JNICALL Java_dev_nativium_NativeHost_nativeInvokeSpec(JNIEnv* env, jobject, jlong handle,
                                                                               jdouble id, jbyteArray data) {
  return javaBytes(env, withJs(handle, [id, bytes = byteVector(env, data)](Host* host) mutable {
    return host->invokeNative(id, std::move(bytes));
  }));
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeReleaseSpec(JNIEnv*, jobject, jlong handle, jdouble id) {
  toJs(handle, [=](Host* host) { host->releaseNative(id); });
}

JNIEXPORT jbyteArray JNICALL Java_dev_nativium_NativeHost_nativeEmitSpec(JNIEnv* env, jobject, jlong handle, jint id,
                                                                             jint source, jbyteArray data, jdouble object) {
  return javaBytes(env, withJs(handle, [id, source, bytes = byteVector(env, data), object](Host* host) mutable {
    while (auto event = host->page.events.nextFrom(static_cast<uint32_t>(source), object)) host->deliver(std::move(*event));
    return host->emitNative(id, std::move(bytes), object);
  }));
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativePostSpec(JNIEnv* env, jobject, jlong handle, jint id,
                                                                       jint source, jbyteArray data, jdouble object,
                                                                       jstring latest) {
  std::shared_ptr<Page> page = pageOf(handle);
  if (!page->isOpen) return;
  threads::Event event{.source = static_cast<uint32_t>(source), .object = object, .slot = static_cast<uint32_t>(id), .bytes = byteVector(env, data)};
  if (latest != nullptr) event.latest = nativeString(env, latest);
  if constexpr (!threads::hasThread) return toJs(handle, [event = std::move(event)](Host* host) mutable { host->deliver(std::move(event)); });
  std::optional<uint64_t> order = page->events.push(std::move(event));
  if (!order) return;
  threads::bridge().post(threads::Side::Js, threads::shared(inPage(handle, [order = *order](Host* host) {
    while (auto next = host->page.events.next(order)) host->deliver(std::move(*next));
  })), threads::Kind::Event);
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeTapHighlight(JNIEnv*, jobject, jlong handle, jint id,
                                                                          jint press) {
  toJs(handle, [=](Host* host) {
    std::vector<float> values;
    SnTapHighlight highlight = sn_core_tap_highlight(host->core(), static_cast<uint32_t>(id));
    if (highlight.rect_count > 0) {
      values.insert(values.end(), highlight.color, highlight.color + 4);
      values.push_back(highlight.stroke);
      values.insert(values.end(), highlight.radii, highlight.radii + 8);
      values.insert(values.end(), highlight.rects, highlight.rects + highlight.rect_count * 4);
    }
    host->post(host->tapHighlighted, press, std::move(values));
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativePress(JNIEnv*, jobject, jlong handle, jint id) {
  toJs(handle, [=](Host* host) { sn_core_press(host->core(), static_cast<uint32_t>(id)); });
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_NativeHost_nativeDispatch(JNIEnv* env, jobject, jlong handle, jint id,
                                                                           jstring type, jfloat x, jfloat y, jboolean waits) {
  auto send = [id, x, y, name = utf8(env, type)](Host* host) { return host->dispatch(static_cast<uint32_t>(id), name, x, y); };
  if (waits) return withJs(handle, send);
  toJs(handle, send);
  return JNI_FALSE;
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeFireTimer(JNIEnv*, jobject, jlong handle, jint id) {
  toJs(handle, [=](Host* host) { host->fire(id); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeResumeDialog(JNIEnv*, jobject, jlong handle) {
  toJs(handle, [](Host* host) { host->resumeAfterDialog(); });
}

JNIEXPORT void JNICALL Java_dev_nativium_NativeHost_nativeClose(JNIEnv*, jobject, jlong handle) {
  std::shared_ptr<Page> page = pageOf(handle);
  page->renderer->isOpen = false;
  page->isOpen = false;
  threads::toJs([page] {
    if (page->host != nullptr) page->host->workers->terminateAll();
  });
}

static void destroy(std::shared_ptr<Page> page) {
  auto free = [page] {
    if (page->host->depth > 0 || page->host->taskDepth > 0) return destroy(page);
    Host* host = std::exchange(page->host, nullptr);
    host->close();
    delete host;
  };
  if constexpr (threads::hasThread) threads::bridge().post(threads::Side::Js, free);
  else threads::toJs(free);
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_NativeHost_nativeDestroy(JNIEnv* env, jobject, jlong handle) {
  std::shared_ptr<Page> page = pageOf(handle);
  if (!threads::hasThread && (page->host->depth > 0 || page->host->taskDepth > 0)) return JNI_FALSE;
  {
    std::lock_guard guard(pages().lock);
    pages().open.erase(handle);
  }
  destroy(std::move(page));
  return JNI_TRUE;
}

JNIEXPORT jstring JNICALL Java_dev_nativium_KeepaliveKt_keepaliveNext(JNIEnv* env, jclass, jstring state, jint status,
                                                                      jstring headers) {
  const char* stateText = env->GetStringUTFChars(state, nullptr);
  const char* headerText = env->GetStringUTFChars(headers, nullptr);
  SnStr next = sn_keepalive_next(SnStr{reinterpret_cast<const uint8_t*>(stateText), std::strlen(stateText)}, static_cast<uint16_t>(status),
                                 SnStr{reinterpret_cast<const uint8_t*>(headerText), std::strlen(headerText)});
  std::string text(reinterpret_cast<const char*>(next.ptr), next.len);
  env->ReleaseStringUTFChars(state, stateText);
  env->ReleaseStringUTFChars(headers, headerText);
  return text.empty() ? nullptr : env->NewStringUTF(text.c_str());
}

JNIEXPORT jbyteArray JNICALL Java_dev_nativium_BundleUpdatesKt_updatesRun(JNIEnv* env, jclass, jbyteArray request) {
  std::vector<uint8_t> bytes(env->GetArrayLength(request));
  env->GetByteArrayRegion(request, 0, static_cast<jsize>(bytes.size()), reinterpret_cast<jbyte*>(bytes.data()));
  SnStr answer = sn_updates_run(SnStr{bytes.data(), bytes.size()});
  jbyteArray result = env->NewByteArray(static_cast<jsize>(answer.len));
  env->SetByteArrayRegion(result, 0, static_cast<jsize>(answer.len), reinterpret_cast<const jbyte*>(answer.ptr));
  return result;
}

JNIEXPORT jobjectArray JNICALL Java_dev_nativium_BlobsKt_blobRead(JNIEnv* env, jclass, jstring url) {
  const char* chars = env->GetStringUTFChars(url, nullptr);
  std::string address(chars);
  env->ReleaseStringUTFChars(url, chars);
  SnBlob blob{};
  if (!sn_blobs_read({reinterpret_cast<const uint8_t*>(address.data()), address.size()}, &blob)) return nullptr;
  std::string kind = blob.kind.len == 0 ? std::string() : std::string(reinterpret_cast<const char*>(blob.kind.ptr), blob.kind.len);
  jbyteArray data = env->NewByteArray(static_cast<jsize>(blob.data.len));
  env->SetByteArrayRegion(data, 0, static_cast<jsize>(blob.data.len), reinterpret_cast<const jbyte*>(blob.data.ptr));
  jclass object = env->FindClass("java/lang/Object");
  jobjectArray out = env->NewObjectArray(2, object, nullptr);
  jstring type = env->NewStringUTF(kind.c_str());
  env->SetObjectArrayElement(out, 0, type);
  env->SetObjectArrayElement(out, 1, data);
  env->DeleteLocalRef(type);
  env->DeleteLocalRef(data);
  env->DeleteLocalRef(object);
  return out;
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_PaintKt_contour(JNIEnv* env, jclass, jfloatArray rect,
                                                                  jfloatArray radii, jfloatArray shapes,
                                                                  jfloatArray insets) {
  float frame[4];
  float corners[8];
  float curves[4];
  float edges[4];
  env->GetFloatArrayRegion(rect, 0, 4, frame);
  env->GetFloatArrayRegion(radii, 0, 8, corners);
  env->GetFloatArrayRegion(shapes, 0, 4, curves);
  env->GetFloatArrayRegion(insets, 0, 4, edges);
  SnContour contour = sn_contour(frame, corners, curves, edges);
  std::vector<float> data;
  data.reserve(1 + contour.verb_count + contour.point_count * 2);
  data.push_back(static_cast<float>(contour.verb_count));
  for (size_t index = 0; index < contour.verb_count; ++index) data.push_back(contour.verbs[index]);
  data.insert(data.end(), contour.points, contour.points + contour.point_count * 2);
  jfloatArray out = env->NewFloatArray(static_cast<jsize>(data.size()));
  env->SetFloatArrayRegion(out, 0, static_cast<jsize>(data.size()), data.data());
  return out;
}

static jfloatArray dashesArray(JNIEnv* env, SnRoundedDashes dashes) {
  if (dashes.kind == 0) return env->NewFloatArray(0);
  jfloatArray out = env->NewFloatArray(static_cast<jsize>(dashes.len + 1));
  float kind = dashes.kind;
  env->SetFloatArrayRegion(out, 0, 1, &kind);
  env->SetFloatArrayRegion(out, 1, static_cast<jsize>(dashes.len), dashes.data);
  return out;
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_PaintKt_roundedDashes(JNIEnv* env, jclass, jboolean dotted,
                                                                          jfloat thickness, jfloatArray rect,
                                                                          jfloatArray radii) {
  float frame[4];
  float corners[8];
  env->GetFloatArrayRegion(rect, 0, 4, frame);
  env->GetFloatArrayRegion(radii, 0, 8, corners);
  return dashesArray(env, sn_rounded_dashes(dotted, thickness, frame, corners, 1));
}

JNIEXPORT jfloatArray JNICALL Java_dev_nativium_PaintKt_contouredDashes(JNIEnv* env, jclass, jboolean dotted,
                                                                            jfloat thickness, jfloatArray rect,
                                                                            jfloatArray radii, jfloatArray shapes,
                                                                            jfloatArray insets) {
  float frame[4];
  float corners[8];
  float curvatures[4];
  float inner[4];
  env->GetFloatArrayRegion(rect, 0, 4, frame);
  env->GetFloatArrayRegion(radii, 0, 8, corners);
  env->GetFloatArrayRegion(shapes, 0, 4, curvatures);
  env->GetFloatArrayRegion(insets, 0, 4, inner);
  return dashesArray(env, sn_contoured_dashes(dotted, thickness, frame, corners, curvatures, inner, 1));
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_PaintKt_borderLine(JNIEnv* env, jclass, jboolean dotted, jfloatArray rect,
                                                                    jboolean horizontal, jfloatArray out) {
  float sides[4];
  env->GetFloatArrayRegion(rect, 0, 4, sides);
  SnBorderLine line{};
  if (!sn_border_line(dotted, sides, horizontal, 1, &line)) return JNI_FALSE;
  float values[17] = {line.from[0], line.from[1], line.to[0], line.to[1], line.width, line.intervals[0],
                      line.intervals[1], static_cast<float>(line.kind), static_cast<float>(line.dot_count)};
  for (int dot = 0; dot < 2; dot++)
    for (int index = 0; index < 4; index++) values[9 + dot * 4 + index] = line.dots[dot][index];
  env->SetFloatArrayRegion(out, 0, 17, values);
  return JNI_TRUE;
}

JNIEXPORT jboolean JNICALL Java_dev_nativium_PaintKt_dashedSideClips(JNIEnv* env, jclass, jint side, jfloatArray widths,
                                                                         jintArray styles, jintArray colors) {
  float edges[4];
  jint codes[4];
  jint argb[4];
  env->GetFloatArrayRegion(widths, 0, 4, edges);
  env->GetIntArrayRegion(styles, 0, 4, codes);
  env->GetIntArrayRegion(colors, 0, 4, argb);
  uint8_t bytes[4];
  uint32_t packed[4];
  for (int index = 0; index < 4; index++) {
    bytes[index] = static_cast<uint8_t>(codes[index]);
    packed[index] = static_cast<uint32_t>(argb[index]);
  }
  return sn_dashed_side_clips(static_cast<uint8_t>(side), edges, bytes, packed) ? JNI_TRUE : JNI_FALSE;
}
}

extern "C" JNIEXPORT jboolean JNICALL Java_dev_nativium_Vertical_upright(JNIEnv*, jclass, jint ch) {
  return sn_char_upright(static_cast<uint32_t>(ch)) ? JNI_TRUE : JNI_FALSE;
}

namespace {

class ServiceRuntime : public std::enable_shared_from_this<ServiceRuntime> {
 public:
  ServiceRuntime(JNIEnv* env, jobject owner)
      : scripts_(std::make_shared<BlockingFetch>(env, owner)), owner_(scripts_->owner()) {
    env->GetJavaVM(&vm_);
    jclass type = env->GetObjectClass(owner);
    show_ = env->GetMethodID(type, "serviceShow", "(Ljava/lang/String;I)V");
    shown_ = env->GetMethodID(type, "serviceShown", "(I)V");
    close_ = env->GetMethodID(type, "serviceClose", "(Ljava/lang/String;)V");
    load_ = env->GetMethodID(type, "serviceLoad", "(Ljava/lang/String;)Ljava/lang/String;");
    save_ = env->GetMethodID(type, "serviceSave", "(Ljava/lang/String;Ljava/lang/String;)V");
    swap_ = env->GetMethodID(type, "serviceSwap", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Z");
    finished_ = env->GetMethodID(type, "serviceFinished", "()V");
    body_ = env->GetMethodID(type, "serviceBody", "(Ljava/lang/String;I)[B");
    request_ = env->GetMethodID(type, "request", "(ILjava/lang/String;Ljava/lang/String;[Ljava/lang/String;[BZ)V");
    cancel_ = env->GetMethodID(type, "cancelRequest", "(I)V");
    env->DeleteLocalRef(type);
  }

  ServiceRuntime(const ServiceRuntime&) = delete;
  ServiceRuntime& operator=(const ServiceRuntime&) = delete;

  void start(std::string options) {
    auto self = shared_from_this();
    root_ = sn_ports_attach(&ServiceRuntime::wake, this, 0);
    uint32_t ports[2] = {0, 0};
    sn_ports_channel(root_, ports);
    std::thread([self] { self->drain(); }).detach();
    auto base = workerPlatform(scripts_);
    auto platform = std::make_shared<nativium::WorkerPlatform>(*base);
    platform->native = nullptr;
    platform->extend = [self](jsi::Runtime& rt, jsi::Object& host, std::shared_ptr<nativium::WorkerPort> port) {
      {
        std::lock_guard<std::mutex> lock(self->mutex_);
        self->port_ = port;
      }
      self->install(rt, host);
    };
    std::string marker = "\"port\":0";
    size_t found = options.find(marker);
    if (found != std::string::npos) options.replace(found, marker.size(), "\"port\":" + std::to_string(ports[1]));
    worker_ = nativium::Worker::start(platform, root_, ports[1], options);
  }

  void terminate() {
    worker_->terminate();
    worker_ = nullptr;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      isStopping_ = true;
    }
    signal_.notify_all();
  }

  void post(nativium::WorkerPort::Task task) {
    std::shared_ptr<nativium::WorkerPort> port;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      port = port_;
    }
    if (port != nullptr) port->post(std::move(task));
  }

  void reply(int id, std::optional<std::string> text) {
    post([id, text = std::move(text)](jsi::Runtime& rt) {
      jsi::Object replies = repliesOf(rt);
      std::string name = std::to_string(id);
      jsi::Function done = replies.getPropertyAsFunction(rt, name.c_str());
      replies.deleteProperty(rt, name.c_str());
      done.call(rt, text ? jsi::Value(rt, jsi::String::createFromUtf8(rt, *text)) : jsi::Value::null());
    });
  }

 private:
  static void wake(void* context) {
    auto* self = static_cast<ServiceRuntime*>(context);
    {
      std::lock_guard<std::mutex> lock(self->mutex_);
      self->isWoken_ = true;
    }
    self->signal_.notify_all();
  }

  void drain() {
    SnDelivery delivery{};
    while (true) {
      {
        std::unique_lock<std::mutex> lock(mutex_);
        signal_.wait(lock, [this] { return isWoken_ || isStopping_; });
        if (isStopping_) break;
        isWoken_ = false;
      }
      while (sn_ports_next(root_, &delivery)) {
      }
    }
    sn_ports_detach(root_);
  }

  JNIEnv* env() const {
    JNIEnv* env = nullptr;
    vm_->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6);
    return env;
  }

  static std::string utf8(jsi::Runtime& rt, const jsi::Value& value) { return value.toString(rt).utf8(rt); }

  jstring text(JNIEnv* env, const std::string& value) const {
    return javaString(env, reinterpret_cast<const uint8_t*>(value.data()), value.size());
  }

  static jsi::Object repliesOf(jsi::Runtime& rt) {
    return rt.global().getPropertyAsObject(rt, "__nativium").getPropertyAsObject(rt, "serviceReplies");
  }

  int keep(jsi::Runtime& rt, const jsi::Value& value) {
    int id = nextReply_++;
    repliesOf(rt).setProperty(rt, std::to_string(id).c_str(), value);
    return id;
  }

  void callVoid(jmethodID method, std::optional<std::string> argument, std::optional<int> id) {
    JNIEnv* e = env();
    jstring value = argument ? text(e, *argument) : nullptr;
    if (argument && id) e->CallVoidMethod(owner_, method, value, static_cast<jint>(*id));
    else if (argument) e->CallVoidMethod(owner_, method, value);
    else if (id) e->CallVoidMethod(owner_, method, static_cast<jint>(*id));
    else e->CallVoidMethod(owner_, method);
    if (value != nullptr) e->DeleteLocalRef(value);
    if (e->ExceptionCheck()) e->ExceptionClear();
  }

  void install(jsi::Runtime& rt, jsi::Object& host) {
    auto function = [&rt](const char* name, unsigned params, jsi::HostFunctionType body) {
      return jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), params, std::move(body));
    };
    jsi::Object service(rt);
    service.setProperty(rt, "show", function("show", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      callVoid(show_, utf8(rt, args[0]), keep(rt, args[1]));
      return jsi::Value::undefined();
    }));
    service.setProperty(rt, "shown", function("shown", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      callVoid(shown_, std::nullopt, keep(rt, args[0]));
      return jsi::Value::undefined();
    }));
    service.setProperty(rt, "close", function("close", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      callVoid(close_, utf8(rt, args[0]), std::nullopt);
      return jsi::Value::undefined();
    }));
    service.setProperty(rt, "load", function("load", 1, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      JNIEnv* e = env();
      jstring key = text(e, utf8(rt, args[0]));
      auto value = static_cast<jstring>(e->CallObjectMethod(owner_, load_, key));
      e->DeleteLocalRef(key);
      if (e->ExceptionCheck()) e->ExceptionClear();
      if (value == nullptr) return jsi::Value::null();
      std::u16string out = nativeString(e, value);
      e->DeleteLocalRef(value);
      return jsi::Value(rt, jsi::String::createFromUtf16(rt, out.data(), out.size()));
    }));
    service.setProperty(rt, "save", function("save", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      JNIEnv* e = env();
      jstring key = text(e, utf8(rt, args[0]));
      jstring value = args[1].isString() ? text(e, utf8(rt, args[1])) : nullptr;
      e->CallVoidMethod(owner_, save_, key, value);
      e->DeleteLocalRef(key);
      if (value != nullptr) e->DeleteLocalRef(value);
      if (e->ExceptionCheck()) e->ExceptionClear();
      return jsi::Value::undefined();
    }));
    service.setProperty(rt, "swap", function("swap", 3, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      JNIEnv* e = env();
      jstring key = text(e, utf8(rt, args[0]));
      jstring from = args[1].isString() ? text(e, utf8(rt, args[1])) : nullptr;
      jstring to = args[2].isString() ? text(e, utf8(rt, args[2])) : nullptr;
      jboolean swapped = e->CallBooleanMethod(owner_, swap_, key, from, to);
      e->DeleteLocalRef(key);
      if (from != nullptr) e->DeleteLocalRef(from);
      if (to != nullptr) e->DeleteLocalRef(to);
      if (e->ExceptionCheck()) {
        e->ExceptionClear();
        throw jsi::JSError(rt, "the stored value can't be changed");
      }
      return jsi::Value(swapped == JNI_TRUE);
    }));
    service.setProperty(rt, "finish", function("finish", 0, [this](jsi::Runtime&, const jsi::Value&, const jsi::Value*, size_t) {
      callVoid(finished_, std::nullopt, std::nullopt);
      return jsi::Value::undefined();
    }));
    service.setProperty(rt, "body", function("body", 2, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t) {
      JNIEnv* e = env();
      jstring key = text(e, utf8(rt, args[0]));
      auto bytes = static_cast<jbyteArray>(e->CallObjectMethod(owner_, body_, key, static_cast<jint>(args[1].asNumber())));
      e->DeleteLocalRef(key);
      if (e->ExceptionCheck()) e->ExceptionClear();
      if (bytes == nullptr) return jsi::Value::null();
      std::vector<uint8_t> copy(static_cast<size_t>(e->GetArrayLength(bytes)));
      e->GetByteArrayRegion(bytes, 0, static_cast<jsize>(copy.size()), reinterpret_cast<jbyte*>(copy.data()));
      e->DeleteLocalRef(bytes);
      return nativium::detail::arrayBuffer(rt, copy.data(), copy.size());
    }));
    nativium::installClaims(rt, host);
    host.setProperty(rt, "serviceHost", service);
    host.setProperty(rt, "serviceReplies", jsi::Object(rt));
    host.setProperty(rt, "request", function("request", 6, [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
      startRequest(rt, args, count);
      return jsi::Value::undefined();
    }));
    host.setProperty(rt, "cancelRequest", function("cancelRequest", 1, [this](jsi::Runtime&, const jsi::Value&, const jsi::Value* args, size_t) {
      if (!args[0].isNumber()) return jsi::Value::undefined();
      JNIEnv* e = env();
      e->CallVoidMethod(owner_, cancel_, static_cast<jint>(args[0].asNumber()));
      if (e->ExceptionCheck()) e->ExceptionClear();
      return jsi::Value::undefined();
    }));
  }

  void startRequest(jsi::Runtime& rt, const jsi::Value* args, size_t count) {
    JNIEnv* e = env();
    auto id = static_cast<jint>(args[0].asNumber());
    jstring method = javaString(e, args[1].asString(rt).utf16(rt));
    jstring url = javaString(e, args[2].asString(rt).utf16(rt));
    std::vector<std::u16string> pairs;
    if (count > 3 && args[3].isObject()) {
      jsi::Array list = args[3].asObject(rt).asArray(rt);
      for (size_t i = 0, size = list.size(rt); i < size; ++i) {
        jsi::Array pair = list.getValueAtIndex(rt, i).asObject(rt).asArray(rt);
        pairs.push_back(pair.getValueAtIndex(rt, 0).toString(rt).utf16(rt));
        pairs.push_back(pair.getValueAtIndex(rt, 1).toString(rt).utf16(rt));
      }
    }
    jclass stringClass = e->FindClass("java/lang/String");
    jobjectArray headers = e->NewObjectArray(static_cast<jsize>(pairs.size()), stringClass, nullptr);
    e->DeleteLocalRef(stringClass);
    for (size_t i = 0; i < pairs.size(); ++i) {
      jstring item = javaString(e, pairs[i]);
      e->SetObjectArrayElement(headers, static_cast<jsize>(i), item);
      e->DeleteLocalRef(item);
    }
    jbyteArray body = nullptr;
    if (count > 4 && args[4].isObject() && args[4].asObject(rt).isArrayBuffer(rt)) {
      jsi::ArrayBuffer buffer = args[4].asObject(rt).getArrayBuffer(rt);
      body = e->NewByteArray(static_cast<jsize>(buffer.size(rt)));
      e->SetByteArrayRegion(body, 0, static_cast<jsize>(buffer.size(rt)), reinterpret_cast<const jbyte*>(buffer.data(rt)));
    }
    bool credentials = count > 5 && args[5].isBool() && args[5].getBool();
    e->CallVoidMethod(owner_, request_, id, method, url, headers, body, static_cast<jboolean>(credentials));
    if (e->ExceptionCheck()) e->ExceptionClear();
    for (jobject ref : {static_cast<jobject>(method), static_cast<jobject>(url), static_cast<jobject>(headers), static_cast<jobject>(body)}) {
      if (ref != nullptr) e->DeleteLocalRef(ref);
    }
  }

  JavaVM* vm_ = nullptr;
  std::shared_ptr<BlockingFetch> scripts_;
  jobject owner_ = nullptr;
  jmethodID show_ = nullptr;
  jmethodID shown_ = nullptr;
  jmethodID close_ = nullptr;
  jmethodID load_ = nullptr;
  jmethodID save_ = nullptr;
  jmethodID swap_ = nullptr;
  jmethodID finished_ = nullptr;
  jmethodID body_ = nullptr;
  jmethodID request_ = nullptr;
  jmethodID cancel_ = nullptr;
  uint32_t root_ = 0;
  std::mutex mutex_;
  std::condition_variable signal_;
  bool isWoken_ = false;
  bool isStopping_ = false;
  std::shared_ptr<nativium::Worker> worker_;
  std::shared_ptr<nativium::WorkerPort> port_;
  int nextReply_ = 1;
};

std::shared_ptr<ServiceRuntime>& serviceOf(jlong handle) { return *reinterpret_cast<std::shared_ptr<ServiceRuntime>*>(handle); }

std::optional<std::string> utf8Of(JNIEnv* env, jstring value) {
  if (value == nullptr) return std::nullopt;
  const char* chars = env->GetStringUTFChars(value, nullptr);
  std::string out(chars);
  env->ReleaseStringUTFChars(value, chars);
  return out;
}

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL Java_dev_nativium_ServiceRuntime_nativeStart(JNIEnv* env, jobject self, jstring options) {
  auto runtime = std::make_shared<ServiceRuntime>(env, self);
  runtime->start(utf8Of(env, options).value_or(""));
  return reinterpret_cast<jlong>(new std::shared_ptr<ServiceRuntime>(std::move(runtime)));
}

JNIEXPORT void JNICALL Java_dev_nativium_ServiceRuntime_nativeTerminate(JNIEnv*, jobject, jlong handle) {
  serviceOf(handle)->terminate();
  delete &serviceOf(handle);
}

JNIEXPORT void JNICALL Java_dev_nativium_ServiceRuntime_nativeReply(JNIEnv* env, jobject, jlong handle, jint id, jstring text) {
  serviceOf(handle)->reply(id, utf8Of(env, text));
}

JNIEXPORT void JNICALL Java_dev_nativium_ServiceRuntime_nativeResponded(JNIEnv* env, jobject, jlong handle, jint id, jint status,
                                                                       jstring statusText, jstring url, jobjectArray headers) {
  std::vector<std::string> pairs;
  jsize size = env->GetArrayLength(headers);
  for (jsize i = 0; i < size; ++i) {
    auto item = static_cast<jstring>(env->GetObjectArrayElement(headers, i));
    pairs.push_back(utf8Of(env, item).value_or(""));
    env->DeleteLocalRef(item);
  }
  std::string message = utf8Of(env, statusText).value_or("");
  std::string address = utf8Of(env, url).value_or("");
  serviceOf(handle)->post([id, status, message, address, pairs](jsi::Runtime& rt) {
    jsi::Array list(rt, pairs.size() / 2);
    for (size_t i = 0; i + 1 < pairs.size(); i += 2) {
      jsi::Array pair(rt, 2);
      pair.setValueAtIndex(rt, 0, jsi::String::createFromUtf8(rt, pairs[i]));
      pair.setValueAtIndex(rt, 1, jsi::String::createFromUtf8(rt, pairs[i + 1]));
      list.setValueAtIndex(rt, i / 2, pair);
    }
    nativium::detail::callHost(rt, "responded", static_cast<double>(id), static_cast<double>(status),
                               jsi::String::createFromUtf8(rt, message), jsi::String::createFromUtf8(rt, address), list);
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_ServiceRuntime_nativeReceived(JNIEnv* env, jobject, jlong handle, jint id, jbyteArray chunk) {
  std::vector<uint8_t> bytes(static_cast<size_t>(env->GetArrayLength(chunk)));
  env->GetByteArrayRegion(chunk, 0, static_cast<jsize>(bytes.size()), reinterpret_cast<jbyte*>(bytes.data()));
  serviceOf(handle)->post([id, bytes = std::move(bytes)](jsi::Runtime& rt) {
    nativium::detail::callHost(rt, "received", static_cast<double>(id), nativium::detail::arrayBuffer(rt, bytes.data(), bytes.size()));
  });
}

JNIEXPORT void JNICALL Java_dev_nativium_ServiceRuntime_nativeCompleted(JNIEnv* env, jobject, jlong handle, jint id, jstring error) {
  std::optional<std::string> message = utf8Of(env, error);
  serviceOf(handle)->post([id, message](jsi::Runtime& rt) {
    nativium::detail::callHost(rt, "completed", static_cast<double>(id),
                               message ? jsi::Value(rt, jsi::String::createFromUtf8(rt, *message)) : jsi::Value::null());
  });
}

}
