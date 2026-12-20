#pragma once

#include <jsi/jsi.h>

#include <chrono>
#include <memory>
#include <utility>

#include "nativium.h"
#include "nativium_units.hpp"

namespace nativium {

struct TrackObserver {
  UnitQueue *queue;
  std::shared_ptr<facebook::jsi::Function> callback;
};

struct TrackEvent {
  std::shared_ptr<facebook::jsi::Function> callback;
  uint32_t event;
};

inline void installTracks(facebook::jsi::Runtime &rt, facebook::jsi::Object &host, UnitQueue *queue) {
  namespace jsi = facebook::jsi;
  const SnMediaTracks *table = sn_media_tracks();
  jsi::Object tracks(rt);
  auto method = [&](const char *name, unsigned count, jsi::HostFunctionType body) {
    tracks.setProperty(rt, name,
                       jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), count, std::move(body)));
  };
  auto id = [](const jsi::Value *args, size_t count, size_t at) {
    return count > at && args[at].isNumber() ? static_cast<uint32_t>(args[at].asNumber()) : 0u;
  };
  method("clone", 1, [table, id](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(table->track_clone(id(args, count, 0))));
  });
  method("captureCanvas", 1, [table](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    double rate = count > 0 && args[0].isNumber() ? args[0].asNumber() : 0;
    uint32_t source = sn_canvas_capture(rate);
    jsi::Array result(rt, 2);
    result.setValueAtIndex(rt, 0, static_cast<double>(source));
    result.setValueAtIndex(rt, 1, static_cast<double>(table->track_create(source)));
    return result;
  });
  method("audioSource", 2, [table, id](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    uint32_t source = table->source_create(0, SnTrackSource{});
    table->source_set_settings(source, SnTrackSettings{0, 0, 0, id(args, count, 0), id(args, count, 1)});
    jsi::Array result(rt, 2);
    result.setValueAtIndex(rt, 0, static_cast<double>(source));
    result.setValueAtIndex(rt, 1, static_cast<double>(table->track_create(source)));
    return result;
  });
  method("pushCanvas", 2, [id](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    auto now = std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch());
    return jsi::Value(sn_canvas_capture_push(id(args, count, 0), id(args, count, 1), now.count()));
  });
  method("fakeCapture", 6, [](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    auto number = [&](size_t at) { return count > at && args[at].isNumber() ? args[at].asNumber() : 0.0; };
    return jsi::Value(static_cast<double>(
        sn_fake_capture(static_cast<uint32_t>(number(0)), static_cast<uint32_t>(number(1)),
                        static_cast<uint32_t>(number(2)), number(3), static_cast<uint32_t>(number(4)),
                        static_cast<uint32_t>(number(5)))));
  });
  method("fakeReconfigure", 4, [](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    auto number = [&](size_t at) { return count > at && args[at].isNumber() ? args[at].asNumber() : 0.0; };
    return jsi::Value(sn_fake_reconfigure(static_cast<uint32_t>(number(0)), static_cast<uint32_t>(number(1)),
                                          static_cast<uint32_t>(number(2)), number(3)));
  });
  method("stop", 1, [table, id](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    table->track_stop(id(args, count, 0));
    return jsi::Value::undefined();
  });
  method("release", 1, [table, id](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    table->track_release(id(args, count, 0));
    return jsi::Value::undefined();
  });
  method("live", 0, [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) {
    return jsi::Value(static_cast<double>(sn_tracks_live()));
  });
  method("adopt", 1, [owner = std::make_shared<RuntimeOwner>(&sn_tracks_release_owner), id](jsi::Runtime &, const jsi::Value &, const jsi::Value *args,
                                                                  size_t count) {
    sn_track_adopt(id(args, count, 0), owner->id);
    return jsi::Value::undefined();
  });
  method("setEnabled", 2, [table, id](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    table->track_set_enabled(id(args, count, 0), count > 1 && args[1].getBool());
    return jsi::Value::undefined();
  });
  method("state", 1, [table, id](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(table->track_state(id(args, count, 0))));
  });
  method("kind", 1, [table, id](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    return jsi::Value(static_cast<double>(table->track_kind(id(args, count, 0))));
  });
  method("settings", 1, [table, id](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    SnTrackSettings settings = table->track_settings(id(args, count, 0));
    jsi::Object result(rt);
    result.setProperty(rt, "width", static_cast<double>(settings.width));
    result.setProperty(rt, "height", static_cast<double>(settings.height));
    result.setProperty(rt, "frameRate", settings.frame_rate);
    result.setProperty(rt, "sampleRate", static_cast<double>(settings.sample_rate));
    result.setProperty(rt, "channelCount", static_cast<double>(settings.channel_count));
    return result;
  });
  method("observe", 2, [table, id, queue](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (count < 2 || queue == nullptr) return jsi::Value(0);
    auto *observer = new TrackObserver{queue, std::make_shared<jsi::Function>(args[1].asObject(rt).asFunction(rt))};
    SnTrackSink sink{};
    sink.context = observer;
    sink.event = [](void *context, uint32_t event) {
      auto *observer = static_cast<TrackObserver *>(context);
      observer->queue->post(
          [](void *runtime, void *data) {
            if (runtime == nullptr) return;
            std::unique_ptr<TrackEvent> event(static_cast<TrackEvent *>(data));
            auto &rt = *static_cast<jsi::Runtime *>(runtime);
            event->callback->call(rt, static_cast<double>(event->event));
          },
          new TrackEvent{observer->callback, event});
    };
    sink.release = [](void *context) {
      auto *observer = static_cast<TrackObserver *>(context);
      observer->queue->post(
          [](void *runtime, void *data) {
            if (runtime != nullptr) delete static_cast<TrackObserver *>(data);
          },
          observer);
    };
    return jsi::Value(static_cast<double>(table->track_add_sink(id(args, count, 0), sink)));
  });
  method("unobserve", 2, [table, id](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
    table->track_remove_sink(id(args, count, 0), id(args, count, 1));
    return jsi::Value::undefined();
  });
  host.setProperty(rt, "tracks", tracks);
}

}
