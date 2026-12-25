#pragma once

#include <pthread.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace nativium::threads {

enum class Side : size_t { Ui, Js };

enum class Kind { Ask, Post, Event };

struct Call {
  std::function<void()> body = nullptr;
  Kind kind = Kind::Ask;
  bool parks = false;
  bool runsPage = true;
  std::shared_ptr<Call> raisedBy = nullptr;
  bool isDone = false;
};

inline pid_t here() {
#ifdef __APPLE__
  return static_cast<pid_t>(pthread_mach_thread_np(pthread_self()));
#else
  return gettid();
#endif
}

class Bridge {
 public:
  std::function<void(Side)> wake;
  std::function<void()> settle;

  void own(Side side, pid_t thread) { owners_[index(side)] = thread; }

  bool isOn(Side side) const { return owners_[index(side)] == here(); }

  void post(Side side, std::function<void()> body, Kind kind = Kind::Post, bool runsPage = true) {
    auto call = std::make_shared<Call>(Call{.body = std::move(body), .kind = kind, .runsPage = runsPage});
    {
      std::lock_guard guard(lock_);
      if (side == Side::Js && isOn(Side::Ui)) call->raisedBy = runs_;
      send(side, std::move(call));
    }
    signal(side);
  }

  bool withJs(std::function<void()> body, bool runsPage = true) {
    if (isOn(Side::Js)) {
      body();
      return true;
    }
    bool serves = isOn(Side::Ui);
    if (serves && isMeasuring_) return false;
    auto call = std::make_shared<Call>(Call{.body = std::move(body), .runsPage = runsPage});
    std::unique_lock guard(lock_);
    if (serves) call->raisedBy = runs_;
    wait(Side::Js, call, serves, guard);
    return true;
  }

  void withUi(std::function<void()> body) {
    if (isOn(Side::Ui)) return body();
    auto call = std::make_shared<Call>(Call{.body = std::move(body), .parks = true});
    std::unique_lock guard(lock_);
    waits_ = call;
    wait(Side::Ui, call, true, guard);
    waits_ = nullptr;
  }

  void measure(std::function<void()> body) {
    if (isOn(Side::Ui)) return body();
    auto call = std::make_shared<Call>(Call{.body = [this, body = std::move(body)] {
      bool wasMeasuring = std::exchange(isMeasuring_, true);
      body();
      isMeasuring_ = wasMeasuring;
    }});
    std::unique_lock guard(lock_);
    wait(Side::Ui, call, false, guard);
  }

  void drain(Side side) {
    isSignaled_[index(side)] = false;
    std::unique_lock guard(lock_);
    size_t due = inboxes_[index(side)].size();
    while (due-- > 0 && serve(side, guard)) {
    }
  }

 private:
  static constexpr size_t index(Side side) { return static_cast<size_t>(side); }

  void send(Side side, std::shared_ptr<Call> call) {
    inboxes_[index(side)].push_back(std::move(call));
    changed_.notify_all();
  }

  void signal(Side side) {
    if (!isSignaled_[index(side)].exchange(true)) wake(side);
  }

  void wait(Side side, const std::shared_ptr<Call>& call, bool serves, std::unique_lock<std::mutex>& guard) {
    send(side, call);
    guard.unlock();
    signal(side);
    guard.lock();
    Side here = side == Side::Js ? Side::Ui : Side::Js;
    while (!call->isDone)
      if (!serves || !serve(here, guard)) changed_.wait(guard);
  }

  std::shared_ptr<Call> take(Side side) {
    auto& inbox = inboxes_[index(side)];
    auto found = inbox.begin();
    if (side == Side::Js && waits_ != nullptr) {
      auto isInside = [this](const auto& call, Kind kind) { return call->kind == kind && call->raisedBy == waits_; };
      found = std::ranges::find_if(inbox, [&](const auto& call) { return !call->runsPage || isInside(call, Kind::Ask); });
      if (found != inbox.end() && (*found)->runsPage && std::any_of(inbox.begin(), found, [&](const auto& call) { return isInside(call, Kind::Post); }))
        found = std::find_if(inbox.begin(), found, [](const auto& call) { return call->kind == Kind::Post; });
    }
    if (found == inbox.end()) return nullptr;
    auto call = std::move(*found);
    inbox.erase(found);
    return call;
  }

  bool serve(Side side, std::unique_lock<std::mutex>& guard) {
    auto call = take(side);
    if (call == nullptr) return false;
    auto waits = side == Side::Js ? std::exchange(waits_, nullptr) : nullptr;
    auto runs = runs_;
    if (call->parks) runs_ = call;
    guard.unlock();
    call->body();
    if (settle) settle();
    if (call->kind != Kind::Ask) call->body = nullptr;
    guard.lock();
    if (side == Side::Js) waits_ = waits;
    if (call->parks) runs_ = runs;
    call->isDone = true;
    changed_.notify_all();
    return true;
  }

  std::array<std::atomic<pid_t>, 2> owners_{};
  std::array<std::atomic<bool>, 2> isSignaled_{};
  std::mutex lock_;
  std::condition_variable changed_;
  std::array<std::deque<std::shared_ptr<Call>>, 2> inboxes_;
  std::shared_ptr<Call> waits_;
  std::shared_ptr<Call> runs_;
  bool isMeasuring_ = false;
};

class Frames {
 public:
  Frames(std::function<void(std::function<void()>)> toUi, std::function<void()> resume)
      : toUi_(std::move(toUi)), resume_(std::move(resume)) {}

  bool isHeld() const { return isHeld_; }

  bool hold() {
    State sent = State::Sent;
    isHeld_ = state_->compare_exchange_strong(sent, State::Wanted) || sent == State::Wanted;
    return isHeld_;
  }

  void commit(std::function<void()> apply) {
    isHeld_ = false;
    *state_ = State::Sent;
    toUi_([state = state_, resume = resume_, apply = std::move(apply)] {
      if (state->exchange(State::Applied) == State::Wanted) resume();
      apply();
    });
    for (auto& body : std::exchange(behind_, {})) toUi_(std::move(body));
  }

  void post(std::function<void()> body) {
    if (isHeld_) behind_.push_back(std::move(body));
    else toUi_(std::move(body));
  }

 private:
  enum class State { Applied, Sent, Wanted };

  std::function<void(std::function<void()>)> toUi_;
  std::function<void()> resume_;
  std::shared_ptr<std::atomic<State>> state_ = std::make_shared<std::atomic<State>>(State::Applied);
  std::vector<std::function<void()>> behind_;
  bool isHeld_ = false;
};

struct Event {
  uint32_t source = 0;
  double object = 0;
  uint32_t slot = 0;
  std::optional<std::u16string> latest = std::nullopt;
  std::optional<std::vector<uint8_t>> bytes = std::nullopt;
  uint64_t order = 0;

  bool isFrom(uint32_t from, double of) const { return source == from && object == of; }
};

class Events {
 public:
  std::optional<uint64_t> push(Event event) {
    std::lock_guard guard(lock_);
    if (event.latest && replace(event)) return std::nullopt;
    event.order = ++order_;
    waiting_.push_back(std::move(event));
    return order_;
  }

  std::optional<Event> next(uint64_t order) {
    return take([order](const Event& event) { return event.order <= order; });
  }

  std::optional<Event> nextFrom(uint32_t source, double object) {
    return take([=](const Event& event) { return event.isFrom(source, object); });
  }

 private:
  bool replace(Event& event) {
    for (auto queued = waiting_.rbegin(); queued != waiting_.rend(); ++queued) {
      if (!queued->isFrom(event.source, event.object)) continue;
      if (!queued->latest) return false;
      if (queued->slot != event.slot || queued->latest != event.latest) continue;
      queued->bytes = std::move(event.bytes);
      return true;
    }
    return false;
  }

  template <typename Match>
  std::optional<Event> take(Match&& match) {
    std::lock_guard guard(lock_);
    auto found = std::ranges::find_if(waiting_, match);
    if (found == waiting_.end()) return std::nullopt;
    Event event = std::move(*found);
    waiting_.erase(found);
    return event;
  }

  std::mutex lock_;
  std::deque<Event> waiting_;
  uint64_t order_ = 0;
};

}
