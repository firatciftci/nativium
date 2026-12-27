#pragma once

#include <jsi/jsi.h>

#include <map>
#include <memory>
#include <mutex>
#include <string>

namespace nativium {

class Claims {
 public:
  static Claims &shared() {
    static auto *claims = new Claims();
    return *claims;
  }

  bool claim(const std::string &name, const void *owner) {
    std::lock_guard<std::mutex> lock(mutex_);
    return owners_.emplace(name, owner).second;
  }

  bool isClaimed(const std::string &name) {
    std::lock_guard<std::mutex> lock(mutex_);
    return owners_.contains(name);
  }

  void release(const std::string &name, const void *owner) {
    std::lock_guard<std::mutex> lock(mutex_);
    auto found = owners_.find(name);
    if (found != owners_.end() && found->second == owner) owners_.erase(found);
  }

  void releaseAll(const void *owner) {
    std::lock_guard<std::mutex> lock(mutex_);
    std::erase_if(owners_, [owner](const auto &claimed) { return claimed.second == owner; });
  }

 private:
  std::mutex mutex_;
  std::map<std::string, const void *> owners_;
};

class ClaimOwner {
 public:
  ClaimOwner() = default;
  ClaimOwner(const ClaimOwner &) = delete;
  ClaimOwner &operator=(const ClaimOwner &) = delete;
  ~ClaimOwner() { Claims::shared().releaseAll(this); }
};

inline void installClaims(facebook::jsi::Runtime &rt, facebook::jsi::Object &host) {
  namespace jsi = facebook::jsi;
  auto owner = std::make_shared<ClaimOwner>();
  auto method = [&](const char *name, auto body) {
    host.setProperty(rt, name,
                     jsi::Function::createFromHostFunction(
                         rt, jsi::PropNameID::forAscii(rt, name), 1,
                         [owner, body](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
                           if (count == 0) throw jsi::JSError(rt, "a claim has a name");
                           return body(args[0].asString(rt).utf8(rt), owner.get());
                         }));
  };
  method("claim", [](const std::string &name, const void *owner) { return jsi::Value(Claims::shared().claim(name, owner)); });
  method("isClaimed", [](const std::string &name, const void *) { return jsi::Value(Claims::shared().isClaimed(name)); });
  method("release", [](const std::string &name, const void *owner) {
    Claims::shared().release(name, owner);
    return jsi::Value::undefined();
  });
}

}
