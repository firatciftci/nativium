#import "SNEngine.h"
#import "SNWorkerPlatform.h"
#import "SNDateFormats.h"
#import "SNIntlData.h"
#import "SNImageCodec.h"
#import "SNTouches.h"

#import <QuartzCore/QuartzCore.h>
#import <Security/Security.h>
#import <mach/mach.h>
#import <objc/runtime.h>
#import <malloc/malloc.h>
#import <os/log.h>

#include <NativiumCore/nativium.h>
#include <NativiumCore/nativium_claims.hpp>
#include <NativiumCore/nativium_tracks.hpp>
#include <NativiumCore/nativium_units.hpp>
#include <NativiumCore/nativium_workers.hpp>
#include <hermes/hermes.h>
#ifdef NATIVIUM_CDP
#include <hermes/cdp/CDPAgent.h>
#include <hermes/cdp/CDPDebugAPI.h>
#endif
#include <jsi/jsi.h>

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <deque>
#include <functional>
#include <cmath>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

using namespace facebook;

static std::unique_ptr<nativium::WorkerNative> swiftWorkerNative(std::shared_ptr<nativium::WorkerPort> port);

@interface SNManualRedirects ()
@property(atomic, copy, nullable) NSString *target;
@end

@implementation SNManualRedirects

- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *_Nullable))completionHandler {
  self.target = request.URL.absoluteString;
  completionHandler(nil);
}

@end

namespace {

using Scratch = nativium::detail::Scratch;
using nativium::detail::callHost;

class DataBuffer final : public jsi::Buffer {
 public:
  explicit DataBuffer(NSData *data) : data_(data) {}
  size_t size() const override { return data_.length; }
  const uint8_t *data() const override { return static_cast<const uint8_t *>(data_.bytes); }

 private:
  NSData *data_;
};

struct Timer {
  std::shared_ptr<jsi::Function> callback;
  std::shared_ptr<std::vector<jsi::Value>> args;
  double interval;
  bool repeats;
};

os_log_t engineLog() {
  static os_log_t log = os_log_create("dev.nativium", "js");
  return log;
}

void report(os_log_type_t type, const std::string &message) {
  os_log_with_type(engineLog(), type, "%{public}s", message.c_str());
}

NSString *string(jsi::Runtime &rt, const jsi::Value &value) {
  std::string utf8 = value.asString(rt).utf8(rt);
  return [[NSString alloc] initWithBytes:utf8.data() length:utf8.size() encoding:NSUTF8StringEncoding] ?: @"";
}

jsi::String jsString(jsi::Runtime &rt, NSString *text) {
  const char *utf8 = text.UTF8String ?: "";
  return jsi::String::createFromUtf8(rt, reinterpret_cast<const uint8_t *>(utf8), strlen(utf8));
}

jsi::ArrayBuffer arrayBuffer(jsi::Runtime &rt, const void *bytes, size_t length) {
  jsi::Object object =
      rt.global().getPropertyAsFunction(rt, "ArrayBuffer").callAsConstructor(rt, static_cast<double>(length)).asObject(rt);
  jsi::ArrayBuffer buffer = object.getArrayBuffer(rt);
  if (length > 0) memcpy(buffer.data(rt), bytes, length);
  return buffer;
}

jsi::Array pairs(jsi::Runtime &rt, NSArray<NSArray<NSString *> *> *items) {
  jsi::Array out(rt, items.count);
  for (NSUInteger i = 0; i < items.count; i++) {
    jsi::Array pair(rt, 2);
    pair.setValueAtIndex(rt, 0, jsString(rt, items[i][0]));
    pair.setValueAtIndex(rt, 1, jsString(rt, items[i][1]));
    out.setValueAtIndex(rt, i, pair);
  }
  return out;
}

jsi::Array wordBreaks(jsi::Runtime &rt, NSString *text) {
  if (text.length == 0) return jsi::Array(rt, 0);
  CFStringRef source = (__bridge CFStringRef)text;
  CFRange whole = CFRangeMake(0, static_cast<CFIndex>(text.length));
  NSString *language = (__bridge_transfer NSString *)CFStringTokenizerCopyBestStringLanguage(source, whole);
  CFLocaleRef locale = CFLocaleCreate(kCFAllocatorDefault, (__bridge CFStringRef)(language ?: @""));
  CFStringTokenizerRef tokenizer =
      CFStringTokenizerCreate(kCFAllocatorDefault, source, whole, kCFStringTokenizerUnitWordBoundary, locale);
  std::vector<CFIndex> breaks{0};
  while (CFStringTokenizerAdvanceToNextToken(tokenizer) != kCFStringTokenizerTokenNone) {
    CFRange token = CFStringTokenizerGetCurrentTokenRange(tokenizer);
    if (token.location > breaks.back()) breaks.push_back(token.location);
    if (token.location + token.length > breaks.back()) breaks.push_back(token.location + token.length);
  }
  if (breaks.back() < whole.length) breaks.push_back(whole.length);
  CFRelease(tokenizer);
  if (locale != nullptr) CFRelease(locale);
  jsi::Array out(rt, breaks.size());
  for (size_t i = 0; i < breaks.size(); i++) out.setValueAtIndex(rt, i, static_cast<double>(breaks[i]));
  return out;
}

jsi::Object object(jsi::Runtime &rt, NSDictionary<NSString *, NSNumber *> *values) {
  jsi::Object out(rt);
  for (NSString *key in values) out.setProperty(rt, key.UTF8String, values[key].doubleValue);
  return out;
}

task_vm_info_data_t vmInfo() {
  task_vm_info_data_t info = {};
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if (task_info(mach_task_self(), TASK_VM_INFO, reinterpret_cast<task_info_t>(&info), &count) != KERN_SUCCESS) return {};
  return info;
}

double footprint() {
  return static_cast<double>(vmInfo().phys_footprint);
}

struct PortsWake {
  __weak SNEngine *engine;
};

NSString *_Nullable bundledFile(NSURL *url, NSURL *_Nullable base, NSString *files) {
  if (base == nil || files.length == 0) return nil;
  if (![url.scheme isEqual:base.scheme] || ![url.host isEqual:base.host]) return nil;
  if (!(url.port == base.port || [url.port isEqual:base.port])) return nil;
  NSString *root = files.stringByStandardizingPath;
  NSString *file = [root stringByAppendingPathComponent:url.path].stringByStandardizingPath;
  if (![file hasPrefix:[root stringByAppendingString:@"/"]]) return nil;
  NSString *bytecode = [@[ @"js", @"mjs" ] containsObject:file.pathExtension] ? [file.stringByDeletingPathExtension stringByAppendingPathExtension:@"hbc"] : nil;
  for (NSString *candidate in bytecode == nil ? @[ file ] : @[ bytecode, file ]) {
    BOOL isDirectory = NO;
    if ([NSFileManager.defaultManager fileExistsAtPath:candidate isDirectory:&isDirectory] && !isDirectory) return candidate;
  }
  return nil;
}

std::optional<std::vector<uint8_t>> bytesOf(NSData *_Nullable data) {
  if (data == nil) return std::nullopt;
  auto start = static_cast<const uint8_t *>(data.bytes);
  return std::vector<uint8_t>(start, start + data.length);
}

std::shared_ptr<const facebook::jsi::Buffer> bufferOf(NSData *_Nullable data) {
  return data == nil ? nullptr : std::make_shared<DataBuffer>(data);
}

std::shared_ptr<const facebook::jsi::Buffer> fetchScript(const std::string &address, std::string &redirect, NSURL *_Nullable base, NSString *files) {
  @autoreleasepool {
    if (address == "nativium-dev:engine") {
      NSString *engine = [NSBundle.mainBundle pathForResource:@"nativium-engine" ofType:@"hbc"];
      return engine == nil ? nullptr : bufferOf([NSData dataWithContentsOfFile:engine options:NSDataReadingMappedIfSafe error:nil]);
    }
    NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:address.c_str()] ?: @""];
    if (url == nil) return nullptr;
    if (NSString *file = bundledFile(url, base, files))
      return bufferOf([NSData dataWithContentsOfFile:file options:NSDataReadingMappedIfSafe error:nil]);
    if (url.isFileURL) return bufferOf([NSData dataWithContentsOfURL:url options:NSDataReadingMappedIfSafe error:nil]);
    if (![url.scheme isEqual:@"http"] && ![url.scheme isEqual:@"https"]) return nullptr;
    __block NSData *body = nil;
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    NSURLSessionDataTask *task = [NSURLSession.sharedSession
          dataTaskWithURL:url
        completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
          NSInteger status = [response isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)response).statusCode : 0;
          if (error == nil && status >= 200 && status < 300) body = data;
          dispatch_semaphore_signal(done);
        }];
    SNManualRedirects *redirects = [SNManualRedirects new];
    task.delegate = redirects;
    [task resume];
    dispatch_semaphore_wait(done, DISPATCH_TIME_FOREVER);
    if (redirects.target != nil) redirect = redirects.target.UTF8String;
    return bufferOf(body);
  }
}

nativium::SyncReply requestThrough(id<SNEngineDelegate> _Nullable delegate, const nativium::SyncRequest &request) {
  @autoreleasepool {
    if (delegate == nil) return {"{\"error\":\"The app is gone.\"}", {}};
    NSMutableArray<NSArray<NSString *> *> *headers = [NSMutableArray array];
    for (const auto &[name, value] : request.headers)
      [headers addObject:@[ [NSString stringWithUTF8String:name.c_str()] ?: @"", [NSString stringWithUTF8String:value.c_str()] ?: @"" ]];
    NSData *body = request.body ? [NSData dataWithBytes:request.body->data() length:request.body->size()] : nil;
    NSArray *reply = [delegate engineRequestSync:[NSString stringWithUTF8String:request.method.c_str()] ?: @"GET"
                                             url:[NSString stringWithUTF8String:request.url.c_str()] ?: @""
                                         headers:headers
                                            body:body
                                         timeout:request.timeout
                                     credentials:request.credentials];
    NSString *json = [reply.firstObject isKindOfClass:NSString.class] ? reply.firstObject : @"{\"error\":\"No reply\"}";
    NSData *data = reply.count > 1 && [reply[1] isKindOfClass:NSData.class] ? reply[1] : nil;
    return {json.UTF8String, bytesOf(data).value_or(std::vector<uint8_t>{})};
  }
}

extern "C" size_t sn_ios_subtle(const char *op, const uint8_t *input, size_t length, uint8_t **output);

nativium::SubtleReply subtleThroughSwift(const std::string &op, const std::vector<std::vector<uint8_t>> &args) {
  std::vector<uint8_t> input;
  auto word = [&input](size_t value) {
    for (int shift = 0; shift < 32; shift += 8) input.push_back(static_cast<uint8_t>(value >> shift));
  };
  word(args.size());
  for (const auto &arg : args) {
    word(arg.size());
    input.insert(input.end(), arg.begin(), arg.end());
  }
  uint8_t *output = nullptr;
  size_t size = sn_ios_subtle(op.c_str(), input.data(), input.size(), &output);
  nativium::subtle::wipe(input);
  nativium::SubtleReply reply;
  if (output == nullptr || size == 0) {
    reply.error = "OperationError";
  } else if (output[0] != 0) {
    reply.error.assign(reinterpret_cast<const char *>(output + 1), size - 1);
  } else {
    size_t index = 1;
    auto read = [&]() {
      size_t value = 0;
      for (int shift = 0; shift < 32 && index < size; shift += 8) value |= static_cast<size_t>(output[index++]) << shift;
      return value;
    };
    size_t count = read();
    for (size_t i = 0; i < count; i++) {
      size_t part = std::min(read(), size - index);
      reply.results.emplace_back(output + index, output + index + part);
      index += part;
    }
  }
  if (output != nullptr) {
    std::fill(output, output + size, 0);
    free(output);
  }
  return reply;
}

}

std::shared_ptr<nativium::WorkerPlatform> SNMakeWorkerPlatform(NSString *baseURL, NSString *files, id<SNEngineDelegate> _Nullable delegate) {
  auto platform = std::make_shared<nativium::WorkerPlatform>();
  platform->name = "ios";
  NSURL *base = baseURL.length == 0 ? nil : [NSURL URLWithString:baseURL];
  NSString *root = [files copy];
  platform->fetch = [base, root](const std::string &url, std::string &redirect) { return fetchScript(url, redirect, base, root); };
  __weak id<SNEngineDelegate> owner = delegate;
  platform->request = [owner](const nativium::SyncRequest &request) { return requestThrough(owner, request); };
  platform->log = [](nativium::LogLevel level, const std::string &message) {
    static const os_log_type_t types[] = {OS_LOG_TYPE_DEFAULT, OS_LOG_TYPE_INFO, OS_LOG_TYPE_DEBUG, OS_LOG_TYPE_ERROR,
                                          OS_LOG_TYPE_FAULT};
    report(types[static_cast<int>(level)], message);
  };
  platform->random = [](uint8_t *bytes, size_t length) {
    return SecRandomCopyBytes(kSecRandomDefault, length, bytes) == errSecSuccess;
  };
  platform->subtle = subtleThroughSwift;
  platform->native = swiftWorkerNative;
  platform->units = {{"webgpu", "@rpath/NativiumGPU.framework/NativiumGPU"},
                    {"wasm", "@rpath/NativiumWasm.framework/NativiumWasm"},
                    {"audio", "@rpath/NativiumAudio.framework/NativiumAudio"},
                    {"webrtc", "@rpath/NativiumWebRTC.framework/NativiumWebRTC"}};
  platform->intlData = [](const std::string &kind, const std::string &tag, const std::string &request) {
    @autoreleasepool {
      NSString *text = [SNIntlData dataForKind:[NSString stringWithUTF8String:kind.c_str()] ?: @""
                                        locale:[NSString stringWithUTF8String:tag.c_str()] ?: @""
                                       request:[NSString stringWithUTF8String:request.c_str()] ?: @""];
      std::u16string out(text.length, u'\0');
      [text getCharacters:reinterpret_cast<unichar *>(out.data()) range:NSMakeRange(0, text.length)];
      return out;
    }
  };
  return platform;
}

namespace {

struct Call {
  std::function<void()> body;
  bool parks = false;
  bool resumesClaim = false;
  bool runsPage = true;
  std::shared_ptr<Call> raisedBy;
  uint64_t order = 0;
  bool done = false;
};

struct Bridge {
  std::mutex lock;
  std::condition_variable changed;
  std::deque<std::shared_ptr<Call>> toJs;
  std::deque<std::shared_ptr<Call>> toUi;
  std::shared_ptr<Call> waits;
  std::shared_ptr<Call> runs;
  bool isParked() const { return waits != nullptr && !waits->done; }
  bool isClaimed = false;
  uint64_t order = 0;
  uint64_t heldUpTo = 0;
  std::vector<std::shared_ptr<Call>> held;
  std::atomic<uint64_t> uiWaits{0};
};

Bridge &bridge() {
  static Bridge *shared = new Bridge();
  return *shared;
}

pthread_t javaScriptThread;
NSThread *javaScriptThreadObject;

CFRunLoopRef javaScriptLoop() {
  static CFRunLoopRef loop;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    dispatch_semaphore_t ready = dispatch_semaphore_create(0);
    NSThread *thread = [[NSThread alloc] initWithBlock:^{
      javaScriptThread = pthread_self();
      loop = (CFRunLoopRef)CFRetain(CFRunLoopGetCurrent());
      CFRunLoopSourceContext context = {};
      context.perform = [](void *) {};
      CFRunLoopSourceRef source = CFRunLoopSourceCreate(kCFAllocatorDefault, 0, &context);
      CFRunLoopAddSource(loop, source, kCFRunLoopCommonModes);
      dispatch_semaphore_signal(ready);
      for (;;) {
        @autoreleasepool {
          CFRunLoopRunInMode(kCFRunLoopDefaultMode, 1e10, false);
        }
      }
    }];
    thread.name = @"nativium.js";
    thread.stackSize = 8 << 20;
    thread.qualityOfService = NSQualityOfServiceUserInteractive;
    javaScriptThreadObject = thread;
    [thread start];
    dispatch_semaphore_wait(ready, DISPATCH_TIME_FOREVER);
  });
  return loop;
}

bool onJavaScriptThread() {
  javaScriptLoop();
  return pthread_equal(pthread_self(), javaScriptThread) != 0;
}

void postJs(dispatch_block_t block) {
  CFRunLoopRef loop = javaScriptLoop();
  CFRunLoopPerformBlock(loop, kCFRunLoopCommonModes, ^{
    @autoreleasepool {
      block();
    }
  });
  CFRunLoopWakeUp(loop);
}

void postJs(dispatch_block_t block, double milliseconds) {
  CFRunLoopTimerRef timer = CFRunLoopTimerCreateWithHandler(
      kCFAllocatorDefault, CFAbsoluteTimeGetCurrent() + milliseconds / 1000, 0, 0, 0, ^(CFRunLoopTimerRef) {
        @autoreleasepool {
          block();
        }
      });
  CFRunLoopAddTimer(javaScriptLoop(), timer, kCFRunLoopCommonModes);
  CFRelease(timer);
}

void finish(Bridge &bridge, const std::shared_ptr<Call> &call) {
  if (call->parks && call->order <= bridge.heldUpTo) {
    bridge.held.push_back(call);
    return;
  }
  if (call->resumesClaim) bridge.isClaimed = true;
  call->done = true;
  bridge.changed.notify_all();
}

std::shared_ptr<Call> take(Bridge &bridge, std::deque<std::shared_ptr<Call>> &inbox, bool isJs) {
  if (isJs && bridge.isClaimed) return nullptr;
  auto found = std::find_if(inbox.begin(), inbox.end(), [&](const auto &call) {
    return !isJs || bridge.waits == nullptr || !call->runsPage || call->raisedBy == bridge.waits;
  });
  if (found == inbox.end()) return nullptr;
  auto call = *found;
  inbox.erase(found);
  return call;
}

bool serve(Bridge &bridge, std::deque<std::shared_ptr<Call>> &inbox, std::unique_lock<std::mutex> &guard, bool isJs) {
  bool hasServed = false;
  while (auto next = take(bridge, inbox, isJs)) {
    auto waits = isJs ? std::exchange(bridge.waits, nullptr) : nullptr;
    auto runs = bridge.runs;
    if (next->parks) bridge.runs = next;
    guard.unlock();
    next->body();
    guard.lock();
    if (isJs) bridge.waits = waits;
    if (next->parks) bridge.runs = runs;
    finish(bridge, next);
    hasServed = true;
  }
  return hasServed;
}

void serve(bool ui) {
  Bridge &shared = bridge();
  std::unique_lock<std::mutex> guard(shared.lock);
  serve(shared, ui ? shared.toUi : shared.toJs, guard, !ui);
}

uint64_t callInside() {
  Bridge &shared = bridge();
  std::lock_guard<std::mutex> guard(shared.lock);
  return shared.runs == nullptr ? 0 : shared.runs->order;
}

void signalUi() {
  dispatch_async(dispatch_get_main_queue(), ^{
    serve(true);
  });
}

void signalJs() {
  postJs(^{
    serve(false);
  });
}

void enqueue(bool toUi, std::function<void()> body, bool runsPage = true) {
  Bridge &shared = bridge();
  {
    std::lock_guard<std::mutex> guard(shared.lock);
    (toUi ? shared.toUi : shared.toJs).push_back(std::make_shared<Call>(Call{.body = std::move(body), .runsPage = runsPage}));
    shared.changed.notify_all();
  }
  if (toUi) signalUi();
  else signalJs();
}

void rendezvous(bool toUi, bool serves, std::function<void()> body, bool runsPage = true) {
  Bridge &shared = bridge();
  auto call = std::make_shared<Call>(Call{.body = std::move(body), .parks = toUi && serves, .runsPage = runsPage});
  std::unique_lock<std::mutex> guard(shared.lock);
  if (call->parks) {
    call->order = ++shared.order;
    shared.waits = call;
  }
  if (!toUi && serves) {
    NSCAssert(!shared.isClaimed || !runsPage || shared.runs != nullptr, @"an event was raised while the UI thread used the core outside a call");
    call->raisedBy = shared.isClaimed ? shared.waits : shared.runs;
    call->resumesClaim = std::exchange(shared.isClaimed, false);
  }
  (toUi ? shared.toUi : shared.toJs).push_back(call);
  shared.changed.notify_all();
  guard.unlock();
  if (toUi) signalUi();
  else signalJs();
  guard.lock();
  auto &inbox = toUi ? shared.toJs : shared.toUi;
  while (!call->done)
    if (!serves || !serve(shared, inbox, guard, toUi)) shared.changed.wait(guard);
  if (call->parks) shared.waits = nullptr;
  NSCAssert(!toUi || !shared.isClaimed, @"JavaScript went on while the UI thread used the core");
}

bool isMeasuring = false;

enum class Claim { Inside, Parked, Waits };

template <typename Body>
bool claimCore(Claim claim, Body &&body) {
  if (![NSThread isMainThread]) return false;
  Bridge &shared = bridge();
  std::unique_lock<std::mutex> guard(shared.lock);
  if (claim == Claim::Inside && (shared.runs == nullptr || isMeasuring)) return false;
  while (!shared.isParked()) {
    if (claim == Claim::Parked) return false;
    if (!serve(shared, shared.toUi, guard, false)) shared.changed.wait(guard);
  }
  bool wasClaimed = std::exchange(shared.isClaimed, true);
  uint64_t heldUpTo = std::exchange(shared.heldUpTo, shared.order);
  guard.unlock();
  body();
  guard.lock();
  shared.isClaimed = wasClaimed;
  shared.heldUpTo = heldUpTo;
  for (const auto &call : std::exchange(shared.held, {})) finish(shared, call);
  shared.changed.notify_all();
  return true;
}

void onUi(bool serves, std::function<void()> body) {
  if ([NSThread isMainThread]) {
    body();
    return;
  }
  if (serves) {
    NSCAssert(onJavaScriptThread(), @"only JavaScript's thread waits for the UI thread this way");
    rendezvous(true, true, std::move(body));
    return;
  }
  rendezvous(true, false, [&] {
    isMeasuring = true;
    body();
    isMeasuring = false;
  });
}

bool withJs(std::function<void()> body, bool runsPage = true) {
  if (onJavaScriptThread()) {
    body();
    return true;
  }
  bool isMain = [NSThread isMainThread];
  if (isMain && isMeasuring) {
    report(OS_LOG_TYPE_ERROR, "the UI thread called into JavaScript while JavaScript waited for a native measurement");
    return false;
  }
  if (isMain && callInside() == 0) bridge().uiWaits++;
  rendezvous(false, isMain, std::move(body), runsPage);
  return true;
}

std::atomic<uint64_t> refusedFrames{0};
#if DEBUG
std::atomic<uint64_t> chainWaits{0};
std::atomic<bool> skipsPageCheck{false};
#else
constexpr bool skipsPageCheck = false;
#endif

bool outlivesPage(SEL selector) {
  std::string_view name = sel_getName(selector);
  for (std::string_view kept : {"engineStorage", "engineCookie", "engineSetCookie", "engineSend:"})
    if (name.starts_with(kept)) return true;
  return false;
}

}

namespace {

struct PostedEvent {
  uint32_t slot;
  uint32_t source;
  double object;
  NSString *_Nullable latest;
  NSData *_Nullable bytes;

  bool isFrom(uint32_t from, double of) const { return source == from && object == of; }
};

struct Input {
  uint64_t order = 0;
  uint64_t inside = 0;
  dispatch_block_t body = nil;
  std::optional<PostedEvent> event;
};

}

@interface SNEngine ()
@property(nonatomic, readonly) BOOL isOpen;
- (void)tick:(CADisplayLink *)link;
- (void)drainPorts;
- (void)drainUnits;
- (void)resumeAfterDialog;
- (void)post:(dispatch_block_t)block;
- (void)post:(dispatch_block_t)block after:(double)milliseconds;
@end

@interface SNMainDelegate : NSProxy
- (instancetype)initWithTarget:(id<SNEngineDelegate>)target page:(SNEngine *)page;
@end

@implementation SNMainDelegate {
  __weak id<SNEngineDelegate> _target;
  __weak SNEngine *_page;
}

- (instancetype)initWithTarget:(id<SNEngineDelegate>)target page:(SNEngine *)page {
  _target = target;
  _page = page;
  return self;
}

- (NSMethodSignature *)methodSignatureForSelector:(SEL)selector {
  struct objc_method_description method = protocol_getMethodDescription(@protocol(SNEngineDelegate), selector, YES, YES);
  return method.types == nullptr ? nil : [NSMethodSignature signatureWithObjCTypes:method.types];
}

- (BOOL)respondsToSelector:(SEL)selector {
  return protocol_getMethodDescription(@protocol(SNEngineDelegate), selector, YES, YES).name != nullptr;
}

- (void)forwardInvocation:(NSInvocation *)invocation {
  if (invocation.selector == @selector(engineRequestSync:url:headers:body:timeout:credentials:)) {
    [invocation invokeWithTarget:_target];
    return;
  }
  bool isObject = invocation.methodSignature.methodReturnType[0] == '@';
  bool isKept = outlivesPage(invocation.selector) || (invocation.selector == @selector(engineOpenURL:) && _page.isOpen);
  id kept = nil;
  onUi(true, [&] {
    [invocation invokeWithTarget:isKept || _page.isOpen ? _target : nil];
    if (!isObject) return;
    __unsafe_unretained id result = nil;
    [invocation getReturnValue:&result];
    kept = result;
  });
  if (kept != nil) CFAutorelease(CFBridgingRetain(kept));
}

@end

constexpr CFTimeInterval LastWritesSeconds = 3;
constexpr uint32_t TickEvents = 2;
constexpr uint32_t TickChanged = 4;

@interface SNFrameTarget : NSObject
@property(nonatomic, weak) SNEngine *engine;
@end

static void wakePorts(void *context) {
  __weak SNEngine *engine = static_cast<PortsWake *>(context)->engine;
  [engine post:^{
    [engine drainPorts];
  }];
}

@implementation SNFrameTarget
- (void)tick:(CADisplayLink *)link {
  [self.engine tick:link];
}
@end

@implementation SNFieldText

- (instancetype)initWithText:(NSString *)text selection:(NSRange)selection marked:(NSRange)marked {
  self = [super init];
  _text = [text copy];
  _selection = selection;
  _marked = marked;
  return self;
}

@end

@implementation SNEngine {
 @public
  SnCore *_core;
  id<SNEngineDelegate> _delegate;
  __weak id<SNEngineDelegate> _owner;
  id<SNRequests> _requests;
  SNProduce _produce;
  nativium::UnitQueue *_units;
  std::unique_ptr<facebook::hermes::HermesRuntime> _runtime;
#ifdef NATIVIUM_CDP
  std::unique_ptr<facebook::hermes::cdp::CDPDebugAPI> _cdp;
  std::map<int, std::unique_ptr<facebook::hermes::cdp::CDPAgent>> _agents;
  std::map<int, std::unordered_set<int>> _droppedReplies;
  std::mutex _agentsLock;
#endif
  std::unordered_map<uint32_t, Timer> _timers;
  uint32_t _nextTimer;
  std::vector<std::pair<uint32_t, jsi::Function>> _frames;
  std::unordered_set<uint32_t> _cancelledFrames;
  uint32_t _nextFrame;
  std::map<uint32_t, std::pair<double, double>> _pendingScroll;
  std::vector<uint32_t> _pendingScrollEnd;
  std::map<uint32_t, std::pair<float, float>> _scrolls;
  std::mutex _scrollsLock;
  std::mutex _inputsLock;
  std::deque<Input> _inputs;
  uint64_t _inputOrder;
  CADisplayLink *_link;
  uint64_t _dueGeneration;
  std::atomic<double> _frameLag;
  std::atomic<double> _vsync;
  std::atomic<bool> _framePending;
  std::atomic<bool> _woken;
  bool _ticking;
  std::atomic<bool> _isClosed;
  bool _leaves;
  uint64_t _committed;
  uint64_t _applied;
  int _depth;
  int _taskDepth;
  bool _batching;
  bool _applyPending;
  bool _settling;
  bool _dialogOpen;
  bool _dialogPaused;
  bool _dialogPorts;
  bool _dialogUnits;
  std::vector<uint32_t> _dialogTimers;
  double _viewport[2];
  double _screen[2];
  PortsWake *_portsWake;
  uint32_t _ports;
  std::unique_ptr<nativium::Workers> _workers;
  SNNativeCall _nativeCall;
  SNNativeObserve _nativeObserve;
  SNNativeControl _nativeControl;
  void *_nativeContext;
  SNNativeBind _nativeBind;
  std::shared_ptr<Scratch> _scratch;
  std::mutex _policyLock;
  std::string _loadPolicy;
}

@synthesize produce = _produce;

static bool measureView(void *context, uint32_t node, float knownWidth, float knownHeight, float availableWidth,
                        float availableHeight, float fontSize, float *out) {
  SNEngine *engine = (__bridge SNEngine *)context;
  CGSize size = CGSizeMake(-1, -1);
  onUi(false, [&] {
    id<SNEngineDelegate> owner = engine.isOpen ? engine->_owner : nil;
    if (owner != nil)
      size = [owner engineMeasure:node
                          width:knownWidth >= 0 ? knownWidth : availableWidth
                         height:knownHeight >= 0 ? knownHeight : availableHeight
                          known:knownWidth >= 0
                       fontSize:fontSize];
  });
  if (size.width < 0) return false;
  out[0] = static_cast<float>(size.width);
  out[1] = static_cast<float>(size.height);
  return true;
}

static void uncaught(jsi::Runtime &rt, const jsi::JSError &error) {
  try {
    jsi::Value reporter = rt.global().getProperty(rt, "reportError");
    if (reporter.isObject() && reporter.getObject(rt).isFunction(rt)) {
      reporter.getObject(rt).getFunction(rt).call(rt, error.value());
      return;
    }
  } catch (const std::exception &) {
  }
  report(OS_LOG_TYPE_ERROR, error.what());
}

[[noreturn]] static void throwNamed(jsi::Runtime &rt, NSError *error) {
  throw jsi::JSError(rt, callHost(rt, "nativeError", jsString(rt, error.domain), jsString(rt, error.localizedDescription)));
}

template <typename Body>
static bool attempt(jsi::Runtime &rt, Body &&body, bool &ok) {
  try {
    body();
    return true;
  } catch (const jsi::JSError &error) {
    uncaught(rt, error);
    ok = false;
    return true;
  } catch (const std::exception &error) {
    report(OS_LOG_TYPE_ERROR, error.what());
    ok = false;
    return false;
  }
}

static void deliver(SNEngine *engine, SnCommit *commit) {
  uint64_t order = ++engine->_committed;
  auto apply = [engine, commit, order] {
    id<SNEngineDelegate> owner = engine.isOpen || skipsPageCheck ? engine->_owner : nil;
    if (owner == nil) {
      refusedFrames++;
      sn_commit_free(commit);
      return;
    }
    if (order <= engine->_applied) {
      report(OS_LOG_TYPE_ERROR, "a frame arrived after a newer one");
      NSCAssert(NO, @"a frame arrived after a newer one");
    }
    engine->_applied = order;
    [owner engineApply:commit from:engine];
  };
  if ([NSThread isMainThread]) {
    serve(true);
    apply();
  } else {
    enqueue(true, apply);
  }
}

static void settle(SNEngine *engine) {
  if (engine->_settling) return;
  engine->_settling = true;
  while (engine->_applyPending) {
    engine->_applyPending = false;
    SNProduce produce = engine->_produce;
    SnCommit *commit = produce == nil || engine->_core == nullptr ? nullptr : produce(engine->_core);
    if (commit != nullptr) deliver(engine, commit);
  }
  engine->_settling = false;
  if (engine->_core != nullptr && sn_core_animating(engine->_core)) [engine wake];
}

static void applied(SNEngine *engine);

static void takeScrolls(SNEngine *engine) {
  if (engine->_core == nullptr) return;
  std::map<uint32_t, std::pair<float, float>> scrolls;
  {
    std::lock_guard<std::mutex> guard(engine->_scrollsLock);
    scrolls = std::move(engine->_scrolls);
    engine->_scrolls.clear();
  }
  if (scrolls.empty()) return;
  bool moved = false;
  for (const auto &[id, offset] : scrolls) moved |= sn_core_set_scroll(engine->_core, id, offset.first, offset.second);
  if (moved) applied(engine);
}

template <typename Body>
static bool enter(SNEngine *engine, Body &&body) {
  if (engine->_runtime == nullptr) return false;
  jsi::Runtime &rt = *engine->_runtime;
  bool ok = true;
  bool isTask = engine->_depth == 0 && engine->_taskDepth == 0;
  double start = isTask ? CACurrentMediaTime() * 1000 : 0;
  if (isTask && engine->_core != nullptr && !engine->_ticking) sn_core_observe(engine->_core, start);
  engine->_depth++;
  if (isTask) takeScrolls(engine);
  attempt(rt, [&] { body(rt); }, ok);
  if (engine->_depth > 1) {
    engine->_depth--;
    return ok;
  }
  bool isDrained = false;
  while (!isDrained && attempt(rt, [&] { isDrained = rt.drainMicrotasks(); }, ok)) {
  }
  engine->_depth--;
  if (engine->_taskDepth == 0 && !engine->_batching) settle(engine);
  if (isTask && engine->_core != nullptr) {
    sn_core_task(engine->_core, start, CACurrentMediaTime() * 1000, !engine->_frames.empty());
    if (sn_core_animating(engine->_core)) [engine wake];
  }
  if (std::exchange(engine->_leaves, false)) [engine->_delegate engineLeave];
  return ok;
}

static void applied(SNEngine *engine) {
  if (engine->_core == nullptr) return;
  engine->_applyPending = true;
  if ([NSThread isMainThread]) {
    [engine wake];
    return;
  }
  if (engine->_depth == 0 && engine->_taskDepth == 0 && !engine->_batching) settle(engine);
  if (sn_core_animating(engine->_core)) [engine wake];
}

static bool apply(SNEngine *engine, jsi::Runtime &rt, const jsi::Value &wordsValue, const jsi::Value &stringsValue) {
  jsi::Object words = wordsValue.asObject(rt);
  auto length = static_cast<size_t>(words.getProperty(rt, "length").asNumber());
  auto offset = static_cast<size_t>(words.getProperty(rt, "byteOffset").asNumber());
  jsi::ArrayBuffer buffer = words.getPropertyAsObject(rt, "buffer").getArrayBuffer(rt);
  auto data = reinterpret_cast<const uint32_t *>(buffer.data(rt) + offset);

  jsi::Array array = stringsValue.asObject(rt).asArray(rt);
  size_t count = array.size(rt);
  std::vector<std::string> strings;
  strings.reserve(count);
  for (size_t i = 0; i < count; i++) strings.push_back(array.getValueAtIndex(rt, i).asString(rt).utf8(rt));
  std::vector<SnStr> slices;
  slices.reserve(count);
  for (const auto &string : strings) slices.push_back({reinterpret_cast<const uint8_t *>(string.data()), string.size()});

  if (!sn_core_apply(engine->_core, data, length, slices.data(), slices.size())) return false;
  applied(engine);
  return true;
}

static jsi::Value animations(SNEngine *engine, jsi::Runtime &rt, const jsi::Value &request) {
  std::string text = request.asString(rt).utf8(rt);
  SnStr value = sn_core_animations(engine->_core, {reinterpret_cast<const uint8_t *>(text.data()), text.size()});
  jsi::String out = jsi::String::createFromUtf8(rt, value.ptr, value.len);
  applied(engine);
  return out;
}

static jsi::Value layout(SNEngine *engine, jsi::Runtime &rt) {
  NSData *data = [engine->_delegate engineLayout];
  auto values = static_cast<const double *>(data.bytes);
  size_t count = data.length / sizeof(double);
  jsi::Array out(rt, count);
  for (size_t i = 0; i < count; i++) out.setValueAtIndex(rt, i, values[i]);
  return out;
}

static jsi::Value rect(SNEngine *engine, jsi::Runtime &rt, const jsi::Value &id) {
  float values[4];
  if (!sn_core_rect(engine->_core, static_cast<uint32_t>(id.asNumber()), values)) return jsi::Value::null();
  jsi::Array out(rt, 4);
  for (size_t i = 0; i < 4; i++) out.setValueAtIndex(rt, i, static_cast<double>(values[i]));
  return out;
}

static jsi::Value scrollSize(SNEngine *engine, jsi::Runtime &rt, const jsi::Value &id) {
  float values[4];
  if (!sn_core_scroll_size(engine->_core, static_cast<uint32_t>(id.asNumber()), values)) return jsi::Value::null();
  jsi::Array out(rt, 4);
  for (size_t i = 0; i < 4; i++) out.setValueAtIndex(rt, i, static_cast<double>(values[i]));
  return out;
}

static jsi::Value svgQuery(SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args) {
  std::string text = args[2].isString() ? args[2].asString(rt).utf8(rt) : std::string();
  std::vector<float> values;
  if (args[3].isObject()) {
    jsi::Array list = args[3].getObject(rt).asArray(rt);
    size_t count = list.size(rt);
    for (size_t i = 0; i < count; i++) values.push_back(static_cast<float>(list.getValueAtIndex(rt, i).asNumber()));
  }
  SnFloats result = sn_core_svg_query(engine->_core, static_cast<uint32_t>(args[0].asNumber()),
                                      static_cast<uint32_t>(args[1].asNumber()),
                                      {reinterpret_cast<const uint8_t *>(text.data()), text.size()}, values.data(),
                                      values.size());
  if (result.ptr == nullptr) return jsi::Value::null();
  jsi::Array out(rt, result.len);
  for (size_t i = 0; i < result.len; i++) out.setValueAtIndex(rt, i, static_cast<double>(result.ptr[i]));
  return out;
}

static NSArray<NSArray<NSString *> *> *headerList(jsi::Runtime &rt, const jsi::Value &value) {
  NSMutableArray<NSArray<NSString *> *> *out = [NSMutableArray array];
  if (!value.isObject()) return out;
  jsi::Array items = value.getObject(rt).asArray(rt);
  size_t count = items.size(rt);
  for (size_t i = 0; i < count; i++) {
    jsi::Array pair = items.getValueAtIndex(rt, i).asObject(rt).asArray(rt);
    [out addObject:@[ string(rt, pair.getValueAtIndex(rt, 0)), string(rt, pair.getValueAtIndex(rt, 1)) ]];
  }
  return out;
}

static NSData *_Nullable bodyData(jsi::Runtime &rt, const jsi::Value &value) {
  if (!value.isObject()) return nil;
  jsi::Object object = value.getObject(rt);
  if (!object.isArrayBuffer(rt)) return nil;
  jsi::ArrayBuffer buffer = object.getArrayBuffer(rt);
  return [NSData dataWithBytes:buffer.data(rt) length:buffer.size(rt)];
}

static jsi::Value nativeResult(jsi::Runtime &rt, const SNValue &value, uint8_t *scratch, size_t scratchSize) {
  switch (value.tag) {
    case SNValueNumber:
      return jsi::Value(value.number);
    case SNValueBool:
      return jsi::Value(value.number != 0);
    case SNValueString:
      return jsi::String::createFromUtf8(rt, static_cast<const uint8_t *>(value.pointer), value.length);
    case SNValueBytes: {
      if (scratch != nullptr && value.length <= scratchSize) {
        if (value.length > 0) memcpy(scratch, value.pointer, value.length);
        return jsi::Value(static_cast<double>(value.length));
      }
      return arrayBuffer(rt, value.pointer, value.length);
    }
    case SNValueError: {
      jsi::Value name = jsi::String::createFromUtf8(rt, static_cast<const uint8_t *>(value.pointer), value.length);
      jsi::Value message =
          jsi::String::createFromUtf8(rt, static_cast<const uint8_t *>(value.message), value.messageLength);
      jsi::Value error = callHost(rt, "nativeError", name, message);
      throw jsi::JSError(rt, std::move(error));
    }
    default:
      return jsi::Value::undefined();
  }
}

struct OwnedValue {
  SNValueTag tag;
  double number;
  std::string bytes;
  std::string message;

  explicit OwnedValue(const SNValue &value) : tag(value.tag), number(value.number) {
    if (value.pointer != nullptr) bytes.assign(static_cast<const char *>(value.pointer), value.length);
    if (value.message != nullptr) message.assign(static_cast<const char *>(value.message), value.messageLength);
  }

  SNValue view() const {
    return SNValue{tag, number, bytes.data(), bytes.size(), message.data(), message.size()};
  }
};

static jsi::Value callThrough(jsi::Runtime &rt, SNNativeCall call, void *context, const std::shared_ptr<Scratch> &scratch,
                              const jsi::Value *args, size_t count, SNEngine *page = nil) {
  constexpr size_t limit = 16;
  if (count == 0 || count > limit + 1) throw jsi::JSError(rt, "nativeCall takes a slot and at most 16 arguments");
  SNValue values[limit];
  std::vector<std::string> strings;
  nativium::detail::HeldBuffers buffers(rt);
  size_t size = count - 1;
  for (size_t i = 0; i < size; i++) {
    const jsi::Value &arg = args[i + 1];
    SNValue &value = values[i];
    value = SNValue{};
    if (arg.isNumber()) {
      value.tag = SNValueNumber;
      value.number = arg.getNumber();
    } else if (arg.isBool()) {
      value.tag = SNValueBool;
      value.number = arg.getBool() ? 1 : 0;
    } else if (arg.isString()) {
      if (strings.empty()) strings.reserve(size);
      const std::string &text = strings.emplace_back(arg.getString(rt).utf8(rt));
      value.tag = SNValueString;
      value.pointer = text.data();
      value.length = text.size();
    } else if (arg.isObject()) {
      if (auto bytes = buffers.hold(arg.getObject(rt))) {
        value.tag = SNValueBytes;
        value.pointer = bytes->data;
        value.length = bytes->length;
      }
    }
  }
  auto slot = static_cast<uint32_t>(args[0].asNumber());
  std::shared_ptr<Scratch> arguments = scratch;
  uint8_t *data = arguments == nullptr ? nullptr : arguments->data();
  size_t length = arguments == nullptr ? 0 : arguments->size();
  auto finish = [&](const SNValue &value) {
    return nativeResult(rt, value, scratch == nullptr ? nullptr : scratch->data(), scratch == nullptr ? 0 : scratch->size());
  };
  if (page == nil) return finish(call(context, slot, values, size, data, length));
  std::optional<OwnedValue> owned;
  onUi(true, [&] { owned.emplace(call(context, slot, values, size, data, length)); });
  return finish(owned->view());
}

static jsi::Value nativeCall(SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t count) {
  if (engine->_nativeCall == nullptr) throw jsi::JSError(rt, "this app links no native modules");
  return callThrough(rt, engine->_nativeCall, engine->_nativeContext, engine->_scratch, args, count, engine);
}

static jsi::Value computed(SNEngine *engine, jsi::Runtime &rt, const jsi::Value &id, const jsi::Value &property) {
  std::string name = property.asString(rt).utf8(rt);
  SnStr value = sn_core_computed(engine->_core, static_cast<uint32_t>(id.asNumber()),
                                 {reinterpret_cast<const uint8_t *>(name.data()), name.size()});
  if (value.ptr == nullptr || value.len == 0) return jsi::Value::null();
  return jsi::String::createFromUtf8(rt, value.ptr, value.len);
}

static jsi::Value query(SNEngine *engine, jsi::Runtime &rt, const jsi::Value &scope, const jsi::Value &selector) {
  std::string text = selector.asString(rt).utf8(rt);
  SnIds ids = sn_core_query(engine->_core, static_cast<uint32_t>(scope.asNumber()),
                            {reinterpret_cast<const uint8_t *>(text.data()), text.size()});
  if (!ids.valid) return jsi::Value::null();
  jsi::Array out(rt, ids.len);
  for (size_t i = 0; i < ids.len; i++) out.setValueAtIndex(rt, i, static_cast<double>(ids.ptr[i]));
  return out;
}

static jsi::Value matches(SNEngine *engine, jsi::Runtime &rt, const jsi::Value &id, const jsi::Value &selector,
                          const jsi::Value &scope) {
  std::string text = selector.asString(rt).utf8(rt);
  int32_t result = sn_core_matches(engine->_core, static_cast<uint32_t>(id.asNumber()),
                                   {reinterpret_cast<const uint8_t *>(text.data()), text.size()},
                                   static_cast<uint32_t>(scope.asNumber()));
  if (result < 0) return jsi::Value::null();
  return jsi::Value(result == 1);
}

static jsi::Value randomBytes(jsi::Runtime &rt, const jsi::Value &lengthValue) {
  auto length = static_cast<size_t>(std::max(0.0, lengthValue.asNumber()));
  jsi::Object object =
      rt.global().getPropertyAsFunction(rt, "ArrayBuffer").callAsConstructor(rt, static_cast<double>(length)).asObject(rt);
  jsi::ArrayBuffer buffer = object.getArrayBuffer(rt);
  if (length > 0 && SecRandomCopyBytes(kSecRandomDefault, length, buffer.data(rt)) != errSecSuccess)
    throw jsi::JSError(rt, "SecRandomCopyBytes failed");
  return jsi::Value(std::move(buffer));
}

static std::string describe(jsi::Runtime &rt, const jsi::Value *args, size_t count) {
  std::string out;
  for (size_t i = 0; i < count; i++) {
    if (i > 0) out += ' ';
    out += args[i].toString(rt).utf8(rt);
  }
  return out;
}

- (instancetype)initWithCore:(SnCore *)core
                        name:(NSString *)name
                     baseURL:(NSString *)baseURL
                         url:(NSString *)url
                       files:(NSString *)files
                    requests:(id<SNRequests>)requests
                    delegate:(id<SNEngineDelegate>)delegate {
  if ((self = [super init])) {
    _core = core;
    _owner = delegate;
    _requests = requests;
    _delegate = (id<SNEngineDelegate>)[[SNMainDelegate alloc] initWithTarget:delegate page:self];
    sn_core_set_view_measure(core, (__bridge void *)self, measureView);
    SNInstallImageCodec();
    _portsWake = new PortsWake{self};
    _ports = sn_ports_attach(&wakePorts, _portsWake, 0);
    _workers = std::make_unique<nativium::Workers>(SNMakeWorkerPlatform(baseURL, files, delegate), _ports, core);
    __weak SNEngine *weak = self;
    _units = new nativium::UnitQueue([weak] {
      [weak post:^{
        [weak drainUnits];
      }];
    });
    postJs(^{
      _runtime = nativium::makeRuntime();
      _runtime->registerForProfiling();
#ifdef NATIVIUM_CDP
      {
        std::lock_guard<std::mutex> guard(_agentsLock);
        _cdp = facebook::hermes::cdp::CDPDebugAPI::create(*_runtime);
      }
#endif
      [self installGlobals:name baseURL:baseURL url:url];
    });
  }
  return self;
}

+ (NSThread *)javaScriptThread {
  javaScriptLoop();
  return javaScriptThreadObject;
}

- (BOOL)isOpen {
  return !_isClosed;
}

- (void)close:(dispatch_block_t)stopped finished:(dispatch_block_t)finished {
  _isClosed = true;
  [_link invalidate];
  _link = nil;
  postJs(^{
    dispatch_async(dispatch_get_main_queue(), stopped);
    bool isWriting = true;
    CFTimeInterval end = CACurrentMediaTime() + LastWritesSeconds;
    while (isWriting && CACurrentMediaTime() < end) {
      isWriting = false;
      enter(self, [&](jsi::Runtime &rt) {
        jsi::Value value = callHost(rt, "finishWrites");
        isWriting = value.isBool() && value.getBool();
      });
    }
    _workers->terminateAll();
    sn_ports_detach(_ports);
    _units->close();
    _frames.clear();
    _timers.clear();
#ifdef NATIVIUM_CDP
    {
      std::lock_guard<std::mutex> guard(_agentsLock);
      _agents.clear();
      _cdp.reset();
    }
#endif
    if (_runtime != nullptr) _runtime->unregisterForProfiling();
    _runtime.reset();
    _workers.reset();
    if (_core != nullptr) sn_core_free(_core);
    _core = nullptr;
    dispatch_async(dispatch_get_main_queue(), finished);
  });
}

- (void)dealloc {
  delete _portsWake;
}

- (void)drainPorts {
  if (_dialogPaused) {
    _dialogPorts = true;
    return;
  }
  for (int round = 0; round < 64; round++) {
    bool more = true;
    enter(self, [&](jsi::Runtime &rt) { more = _workers->deliver(rt); });
    if (!more) return;
  }
  __weak SNEngine *weak = self;
  [self post:^{
    [weak drainPorts];
  }];
}

- (void)drainUnits {
  if (_dialogPaused) {
    _dialogUnits = true;
    return;
  }
  _units->drain([self](auto &&body) { enter(self, body); });
}

- (void)installGlobals:(NSString *)name baseURL:(NSString *)baseURL url:(NSString *)url {
  jsi::Runtime &rt = *_runtime;
  jsi::Object global = rt.global();
  __weak SNEngine *weak = self;
  auto function = [&rt](const char *name, unsigned params, jsi::HostFunctionType body) {
    return jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), params, std::move(body));
  };
  static const std::unordered_set<std::string> rendered = {
      "layout", "stats", "sweep", "reader", "screenshot", "tap", "press", "drag", "nativeModule", "nativeObserve",
      "nativeControl", "native", "setEnv", "focus", "blur", "scrollTo", "scrollBy", "type", "reload", "beginPrint"};
  auto method = [&](jsi::Object &target, const char *name, unsigned params,
                    std::function<jsi::Value(SNEngine *, jsi::Runtime &, const jsi::Value *, size_t)> body) {
    bool renders = rendered.contains(name);
    target.setProperty(rt, name, nativium::detail::hostFunction(rt, name, params, [weak, body, renders](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      SNEngine *engine = weak;
      if (engine == nil) return jsi::Value::undefined();
      if (renders) settle(engine);
      return body(engine, rt, args, count);
    }));
  };
  auto target = [](jsi::Runtime &rt, const jsi::Value &value) { return static_cast<uint32_t>(value.asNumber()); };

  jsi::Object host(rt);
  host.setProperty(rt, "platform", jsi::String::createFromAscii(rt, "ios"));
  host.setProperty(rt, "name", jsString(rt, name));
  host.setProperty(rt, "app", jsString(rt, NSBundle.mainBundle.bundleIdentifier ?: @""));
  host.setProperty(rt, "baseURL", jsString(rt, baseURL));
  host.setProperty(rt, "url", jsString(rt, url));
  NSArray<NSString *> *preferred = NSLocale.preferredLanguages;
  jsi::Array languages(rt, preferred.count);
  for (NSUInteger i = 0; i < preferred.count; i++) languages.setValueAtIndex(rt, i, jsString(rt, preferred[i]));
  host.setProperty(rt, "languages", languages);
  host.setProperty(rt, "hardwareConcurrency", static_cast<double>(NSProcessInfo.processInfo.activeProcessorCount));
  host.setProperty(rt, "physicalMemory", static_cast<double>(NSProcessInfo.processInfo.physicalMemory / (1024 * 1024)));
  host.setProperty(rt, "dateFormats", function("dateFormats", 0, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) {
    return jsi::Value(jsString(rt, SNDateFormats.json));
  }));
  host.setProperty(rt, "intlData", nativium::detail::hostFunction(rt, "intlData", 3, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    return jsi::Value(jsString(rt, [SNIntlData dataForKind:string(rt, args[0]) locale:string(rt, args[1]) request:string(rt, args[2])]));
  }));
  method(host, "apply", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return jsi::Value(apply(engine, rt, args[0], args[1]));
  });
  method(host, "layout", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
    return layout(engine, rt);
  });
  method(host, "rect", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return rect(engine, rt, args[0]);
  });
  method(host, "scrollSize", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return scrollSize(engine, rt, args[0]);
  });
  method(host, "svgQuery", 4, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return svgQuery(engine, rt, args);
  });
  method(host, "hitTest", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    uint32_t id = sn_core_hit_test(engine->_core, static_cast<float>(args[0].asNumber()), static_cast<float>(args[1].asNumber()));
    return id == UINT32_MAX ? jsi::Value::null() : jsi::Value(static_cast<double>(id));
  });
  method(host, "viewport", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
    jsi::Array out(rt, 2);
    out.setValueAtIndex(rt, 0, engine->_viewport[0]);
    out.setValueAtIndex(rt, 1, engine->_viewport[1]);
    return out;
  });
  method(host, "screen", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
    jsi::Array out(rt, 2);
    out.setValueAtIndex(rt, 0, engine->_screen[0] > 0 ? engine->_screen[0] : engine->_viewport[0]);
    out.setValueAtIndex(rt, 1, engine->_screen[1] > 0 ? engine->_screen[1] : engine->_viewport[1]);
    return out;
  });
  method(host, "request", 7, [target](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    uint32_t request = target(rt, args[0]);
    NSString *verb = string(rt, args[1]);
    NSString *url = string(rt, args[2]);
    NSArray<NSArray<NSString *> *> *headers = headerList(rt, args[3]);
    NSData *body = count >= 5 ? bodyData(rt, args[4]) : nil;
    bool hasCredentials = !args[5].isBool() || args[5].getBool();
    NSString *keepalive = count >= 7 && args[6].isString() ? string(rt, args[6]) : nil;
    onUi(true, [&] {
      [engine->_requests engineRequest:request
                                method:verb
                                   url:url
                               headers:headers
                                  body:body
                           credentials:hasCredentials
                             keepalive:keepalive];
    });
    return jsi::Value::undefined();
  });
  __weak id<SNEngineDelegate> delegate = _delegate;
  host.setProperty(rt, "requestSync", nativium::requestSync(rt, [delegate](const nativium::SyncRequest &request) {
    return requestThrough(delegate, request);
  }));
  method(host, "cancelRequest", 1, [target](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    uint32_t request = target(rt, args[0]);
    onUi(true, [&] { [engine->_requests engineCancelRequest:request]; });
    return jsi::Value::undefined();
  });
  method(host, "stats", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
    NSMutableDictionary<NSString *, NSNumber *> *values = [[engine->_delegate engineStats] mutableCopy];
    task_vm_info_data_t info = vmInfo();
    values[@"memoryBytes"] = @(static_cast<double>(info.phys_footprint));
    values[@"memoryPeakBytes"] = @(static_cast<double>(info.ledger_phys_footprint_peak));
    SnStats stats = sn_core_stats(engine->_core);
    values[@"restyled"] = @(stats.restyled);
    values[@"built"] = @(stats.built);
    values[@"laidOut"] = @(stats.laid_out);
    values[@"measured"] = @(stats.measured);
    values[@"reused"] = @(stats.reused);
    values[@"placed"] = @(stats.placed);
    values[@"full"] = @(stats.full);
    values[@"accessible"] = @(stats.accessible);
    values[@"sent"] = @(stats.sent);
    values[@"uiWaits"] = @(static_cast<double>(bridge().uiWaits.load()));
#if DEBUG
    values[@"chainWaits"] = @(static_cast<double>(chainWaits.load()));
#endif
    values[@"refused"] = @(static_cast<double>(refusedFrames.load()));
    return jsi::Value(object(rt, values));
  });
  method(host, "sweep", 4, [target](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    auto done = std::make_shared<jsi::Function>(args[3].asObject(rt).asFunction(rt));
    __weak SNEngine *weak = engine;
    [engine->_delegate engineSweep:target(rt, args[0])
                                dy:args[1].asNumber()
                          duration:args[2].asNumber()
                        completion:^(NSDictionary<NSString *, NSNumber *> *result) {
                          SNEngine *strong = weak;
                          if (strong == nil) return;
                          NSMutableDictionary<NSString *, NSNumber *> *values = [result mutableCopy];
                          values[@"memoryBytes"] = @(footprint());
                          if (strong->_link != nil) {
                            values[@"animationFrameRateMaximum"] = @(strong->_link.preferredFrameRateRange.maximum);
                          }
                          [strong toJs:^{
                            enter(strong, [&](jsi::Runtime &rt) { done->call(rt, object(rt, values)); });
                          }];
                        }];
    return jsi::Value::undefined();
  });
  method(host, "animations", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return animations(engine, rt, args[0]);
  });
  method(host, "text", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    std::string text = args[0].asString(rt).utf8(rt);
    SnStr value = sn_core_text(engine->_core, {reinterpret_cast<const uint8_t *>(text.data()), text.size()});
    return jsi::Value(jsi::String::createFromUtf8(rt, value.ptr, value.len));
  });
  method(host, "fonts", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
    SnStr value = sn_core_fonts(engine->_core);
    return jsi::Value(jsi::String::createFromUtf8(rt, value.ptr, value.len));
  });
  method(host, "loadFont", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate engineLoadFont:static_cast<uint32_t>(args[0].asNumber())];
    return jsi::Value::undefined();
  });
  method(host, "computed", 2,[](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return computed(engine, rt, args[0], args[1]);
  });
  method(host, "matches", 3, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return matches(engine, rt, args[0], args[1], args[2]);
  });
  method(host, "query", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return query(engine, rt, args[0], args[1]);
  });
  method(host, "mediaMatches", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    std::string text = args[0].asString(rt).utf8(rt);
    return jsi::Value(sn_core_media_matches(engine->_core, {reinterpret_cast<const uint8_t *>(text.data()), text.size()}, static_cast<uint32_t>(args[1].asNumber())));
  });
  method(host, "snapshot", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    std::string text = args[0].asString(rt).utf8(rt);
    [engine->_delegate engineSnapshot:[[NSString alloc] initWithBytes:text.data() length:text.size() encoding:NSUTF8StringEncoding]];
    return jsi::Value::undefined();
  });
  method(host, "beginPrint", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate engineBeginPrintScope:static_cast<uint32_t>(args[0].asNumber()) title:string(rt, args[1])];
    return jsi::Value::undefined();
  });
  method(host, "endPrint", 0, [](SNEngine *engine, jsi::Runtime &, const jsi::Value *, size_t) {
    [engine->_delegate engineEndPrint];
    return jsi::Value::undefined();
  });
  method(host, "loadLazyImages", 0, [](SNEngine *engine, jsi::Runtime &, const jsi::Value *, size_t) {
    [engine->_delegate engineLoadLazyImages];
    return jsi::Value::undefined();
  });
  method(host, "a11y", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
    SnBytes bytes = sn_core_a11y_tree(engine->_core);
    return jsi::Value(rt, arrayBuffer(rt, bytes.ptr, bytes.len));
  });
  method(host, "a11yRoles", 0, [](SNEngine *, jsi::Runtime &rt, const jsi::Value *, size_t) {
    jsi::Array out(rt, 256);
    for (int code = 0; code < 256; ++code) {
      SnStr name = sn_core_a11y_role_name(static_cast<uint8_t>(code));
      out.setValueAtIndex(rt, code, jsi::String::createFromUtf8(rt, name.ptr, name.len));
    }
    return out;
  });
  method(host, "focusOrder", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
    SnIds ids = sn_core_a11y_focus_order(engine->_core);
    jsi::Array out(rt, ids.len);
    for (size_t index = 0; index < ids.len; ++index) out.setValueAtIndex(rt, index, static_cast<double>(ids.ptr[index]));
    return out;
  });
  method(host, "reader", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
    return jsi::Value(jsString(rt, [engine->_delegate engineReader]));
  });
  method(host, "screenshot", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
    return jsi::Value(jsString(rt, [engine->_delegate engineScreenshot]));
  });
  method(host, "tap", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    uint32_t surface = count >= 3 && args[2].isNumber() ? static_cast<uint32_t>(args[2].getNumber()) : UINT32_MAX;
    [engine->_delegate engineTapAtX:args[0].asNumber() y:args[1].asNumber() surface:surface];
    return jsi::Value::undefined();
  });
  method(host, "press", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate enginePress:string(rt, args[0]) held:args[1].getBool()];
    return jsi::Value::undefined();
  });
  method(host, "drag", 5, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    uint32_t surface = count >= 6 && args[5].isNumber() ? static_cast<uint32_t>(args[5].getNumber()) : UINT32_MAX;
    [engine->_delegate engineDragFromX:args[0].asNumber()
                                     y:args[1].asNumber()
                                   toX:args[2].asNumber()
                                     y:args[3].asNumber()
                              duration:args[4].asNumber()
                               surface:surface];
    return jsi::Value([SNTouches isAvailable] && surface == UINT32_MAX);
  });
  SNEngine *__unsafe_unretained unretained = self;
  host.setProperty(rt, "nativeCall",
                   function("nativeCall", 1, [unretained](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args,
                                                           size_t count) {
                     settle(unretained);
                     return nativeCall(unretained, rt, args, count);
                   }));
  host.setProperty(rt, "nativeCallDirect",
                   function("nativeCallDirect", 1, [unretained](jsi::Runtime &rt, const jsi::Value &,
                                                                 const jsi::Value *args, size_t count) {
                     return nativeCall(unretained, rt, args, count);
                   }));
  method(host, "nativeScratch", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    engine->_scratch = std::make_shared<Scratch>(static_cast<size_t>(args[0].asNumber()));
    return jsi::Value(rt, jsi::ArrayBuffer(rt, engine->_scratch));
  });
  method(host, "nativeModule", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    std::string name = args[0].asString(rt).utf8(rt);
    std::string hash = args[1].asString(rt).utf8(rt);
    double base = -1;
    if (engine->_nativeBind != nullptr)
      onUi(true, [&] { base = engine->_nativeBind(engine->_nativeContext, name.c_str(), hash.c_str()); });
    if (base < 0) nativium::detail::moduleError(rt, name, base);
    return jsi::Value(base);
  });
  for (const char *name : {"nativeObserve", "nativeObserveDirect"})
    method(host, name, 3, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
      if (engine->_nativeObserve == nullptr) return jsi::Value::undefined();
      auto slot = static_cast<uint32_t>(args[0].asNumber());
      bool active = args[1].getBool();
      double object = args[2].asNumber();
      onUi(true, [&] { engine->_nativeObserve(engine->_nativeContext, slot, active, object); });
      return jsi::Value::undefined();
    });
  method(host, "nativeControl", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    if (engine->_nativeControl == nullptr) return jsi::Value(0);
    double target = args[0].asNumber();
    int op = static_cast<int>(args[1].asNumber());
    double out = 0;
    onUi(true, [&] { out = engine->_nativeControl(engine->_nativeContext, target, op); });
    return jsi::Value(out);
  });
  method(host, "nativeMemory", 2, [](SNEngine *, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    args[0].asObject(rt).setExternalMemoryPressure(rt, static_cast<size_t>(args[1].asNumber()));
    return jsi::Value::undefined();
  });
  method(host, "setEnv", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    jsi::Object env = args[0].asObject(rt);
    NSMutableDictionary<NSString *, NSNumber *> *values = [NSMutableDictionary dictionary];
    for (const char *key : {"dark", "fontScale", "width", "height", "reducedMotion"}) {
      jsi::Value value = env.getProperty(rt, key);
      if (value.isBool()) values[@(key)] = @(value.getBool());
      else if (value.isNumber()) values[@(key)] = @(value.getNumber());
    }
    [engine->_delegate engineSetEnv:values];
    return jsi::Value::undefined();
  });
  method(host, "send", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate engineSend:string(rt, args[0])];
    return jsi::Value::undefined();
  });
  method(host, "reload", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    if ([engine->_delegate engineReload:count >= 1 && args[0].isString() ? string(rt, args[0]) : nil]) engine->_leaves = true;
    return jsi::Value::undefined();
  });
  method(host, "prerender", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate enginePrerender:string(rt, args[0])];
    return jsi::Value::undefined();
  });
  method(host, "cancelPrerender", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate engineCancelPrerender:string(rt, args[0])];
    return jsi::Value::undefined();
  });
  method(host, "cookie", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return jsi::Value(jsString(rt, [engine->_delegate engineCookie:string(rt, args[0])]));
  });
  method(host, "cookieList", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return jsi::Value(jsString(rt, [engine->_delegate engineCookieList:string(rt, args[0])]));
  });
  method(host, "setCookie", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate engineSetCookie:string(rt, args[1]) url:string(rt, args[0])];
    return jsi::Value::undefined();
  });
  method(host, "setLoadPolicy", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    std::string policy = args[0].asString(rt).utf8(rt);
    std::lock_guard<std::mutex> lock(engine->_policyLock);
    engine->_loadPolicy = std::move(policy);
    return jsi::Value::undefined();
  });
  method(host, "dialog", 4, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    if (engine->_dialogOpen) return jsi::Value::null();
    engine->_dialogOpen = true;
    engine->_dialogPaused = true;
    callHost(rt, "dialogPause");
    auto kind = static_cast<NSInteger>(args[0].asNumber());
    NSString *message = string(rt, args[1]);
    NSString *value = string(rt, args[2]);
    NSString *title = string(rt, args[3]);
    NSArray<NSString *> *reply = [engine->_delegate engineDialog:kind message:message value:value title:title];
    while (reply == nil && engine.isOpen) {
      std::this_thread::sleep_for(std::chrono::milliseconds(16));
      reply = [engine->_delegate engineDialog:kind message:message value:value title:title];
    }
    NSString *answer = reply.firstObject;
    engine->_dialogOpen = false;
    __weak SNEngine *weak = engine;
    [engine post:^{
      [weak resumeAfterDialog];
    }];
    return answer == nil ? jsi::Value::null() : jsi::Value(jsString(rt, answer));
  });
  method(host, "openURL", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate engineOpenURL:string(rt, args[0])];
    return jsi::Value::undefined();
  });
  method(host, "isInPageCall", 0, [](SNEngine *engine, jsi::Runtime &, const jsi::Value *, size_t) {
    return jsi::Value(engine->_depth > 1);
  });
  method(host, "setHistory", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate engineSetHistory:static_cast<int32_t>(args[0].asNumber())
                                 action:static_cast<int32_t>(args[1].asNumber())];
    return jsi::Value::undefined();
  });
  method(host, "wordBreaks", 1, [](SNEngine *, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return wordBreaks(rt, string(rt, args[0]));
  });
  method(host, "focus", 1, [target](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    uint32_t id = target(rt, args[0]);
    SNFieldText *field = [engine->_delegate engineFocus:id];
    if (field == nil) return jsi::Value::undefined();
    return jsi::Value(rt, jsi::Array::createWithElements(rt, static_cast<double>(field.selection.location),
                                                         static_cast<double>(NSMaxRange(field.selection)),
                                                         static_cast<double>(field.text.length)));
  });
  method(host, "blur", 1, [target](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate engineBlur:target(rt, args[0])];
    return jsi::Value::undefined();
  });
  method(host, "scrollTo", 3, [target](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    uint32_t id = target(rt, args[0]);
    {
      std::lock_guard<std::mutex> guard(engine->_scrollsLock);
      engine->_scrolls.erase(id);
    }
    sn_core_request_scroll(engine->_core, id, static_cast<float>(args[1].asNumber()), static_cast<float>(args[2].asNumber()));
    applied(engine);
    return jsi::Value::undefined();
  });
  method(host, "scrollBy", 3, [target](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    [engine->_delegate engineScrollBy:target(rt, args[0]) dx:args[1].asNumber() dy:args[2].asNumber()];
    return jsi::Value::undefined();
  });
  method(host, "type", 2, [target](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    NSMutableArray<NSString *> *marked = [NSMutableArray array];
    if (count >= 3 && args[2].isObject() && args[2].getObject(rt).isArray(rt)) {
      jsi::Array steps = args[2].getObject(rt).getArray(rt);
      for (size_t index = 0; index < steps.size(rt); index++)
        [marked addObject:string(rt, steps.getValueAtIndex(rt, index))];
    }
    [engine->_delegate engineType:target(rt, args[0]) text:string(rt, args[1]) marked:marked];
    [engine drainInputsUpTo:[engine lastInput]];
    return jsi::Value::undefined();
  });
  method(host, "randomBytes", 1, [](SNEngine *, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    return randomBytes(rt, args[0]);
  });
#ifdef NATIVIUM_CDP
  method(host, "keys", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t count) {
    NSMutableArray<NSString *> *steps = [NSMutableArray array];
    jsi::Array listed = args[0].asObject(rt).asArray(rt);
    for (size_t index = 0; index < listed.size(rt); index++) [steps addObject:string(rt, listed.getValueAtIndex(rt, index))];
    NSString *planted = count >= 3 && args[2].isString() ? string(rt, args[2]) : @"";
#if DEBUG
    skipsPageCheck = [planted isEqualToString:@"page"];
#endif
    [engine->_delegate engineKeys:steps gap:args[1].asNumber() planted:planted];
    return jsi::Value::undefined();
  });
  method(host, "field", 0, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
    NSString *field = [engine->_delegate engineField];
    return field == nil ? jsi::Value::null() : jsi::Value(jsString(rt, field));
  });
  method(host, "bounce", 2, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    double depth = args[0].asNumber();
    jsi::Function next = args[1].asObject(rt).asFunction(rt);
    if (depth < 0) {
      auto *interrupt = new jsi::Function(std::move(next));
      dispatch_async(dispatch_get_main_queue(), ^{
        withJs([engine, interrupt] {
          if (engine->_runtime == nullptr) return;
          interrupt->call(*engine->_runtime);
          delete interrupt;
        });
      });
      return jsi::Value::undefined();
    }
    jsi::Value out;
    std::exception_ptr failure;
    onUi(true, [&] {
      uint64_t waits = bridge().uiWaits;
      withJs([&] {
        try {
          out = next.call(rt, depth);
        } catch (...) {
          failure = std::current_exception();
        }
      });
      chainWaits += bridge().uiWaits - waits;
      [engine render];
    });
    if (failure) std::rethrow_exception(failure);
    return out;
  });
#endif

  const char *stores[] = {"storage", "cache"};
  for (NSInteger scope = 0; scope < 2; scope++) {
    jsi::Object store(rt);
    method(store, "load", 0, [scope](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *, size_t) {
      id items = [engine->_delegate engineStorageLoad:scope];
      if (items == nil) throw jsi::JSError(rt, "the page's storage is closed");
      if ([items isKindOfClass:NSError.class]) throwNamed(rt, items);
      return jsi::Value(jsString(rt, items));
    });
    method(store, "set", 1, [scope](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t count) {
      NSString *value = count >= 2 && args[1].isString() ? string(rt, args[1]) : nil;
      [engine->_delegate engineStorageSet:string(rt, args[0]) value:value scope:scope];
      return jsi::Value::undefined();
    });
    method(store, "swap", 3, [scope](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t count) {
      if (count < 3) throw jsi::JSError(rt, "swap takes a key and two values");
      NSString *from = args[1].isString() ? string(rt, args[1]) : nil;
      NSString *to = args[2].isString() ? string(rt, args[2]) : nil;
      id swapped = [engine->_delegate engineStorageSwap:string(rt, args[0]) from:from to:to scope:scope];
      if (swapped == nil) throw jsi::JSError(rt, "the page's storage is closed");
      if ([swapped isKindOfClass:NSError.class]) throwNamed(rt, swapped);
      return jsi::Value(static_cast<bool>([swapped boolValue]));
    });
    method(store, "clear", 0, [scope](SNEngine *engine, jsi::Runtime &, const jsi::Value *, size_t) {
      [engine->_delegate engineStorageClear:scope];
      return jsi::Value::undefined();
    });
    method(store, "version", 0, [scope](SNEngine *engine, jsi::Runtime &, const jsi::Value *, size_t) {
      return jsi::Value([engine->_delegate engineStorageVersion:scope]);
    });
    host.setProperty(rt, stores[scope], store);
  }
  nativium::installClaims(rt, host);
  _workers->install(rt, host);
  nativium::installUnit(rt, host, "gl", "@rpath/NativiumGL.framework/NativiumGL", _units);
  nativium::installUnit(rt, host, "webgpu", "@rpath/NativiumGPU.framework/NativiumGPU", _units);
  nativium::installTracks(rt, host, _units);
  nativium::installUnit(rt, host, "webrtc", "@rpath/NativiumWebRTC.framework/NativiumWebRTC", _units, sn_media_tracks());
  if (nativium::unitCacheDirectory().empty()) {
    NSString *caches = NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES).firstObject;
    nativium::unitCacheDirectory() = [caches stringByAppendingPathComponent:@"nativium-units"].UTF8String;
  }
  nativium::installUnit(rt, host, "wasm", "@rpath/NativiumWasm.framework/NativiumWasm", _units);
  nativium::installUnit(rt, host, "audio", "@rpath/NativiumAudio.framework/NativiumAudio", _units, sn_media_tracks());
  nativium::installUnit(rt, host, "recorder", "@rpath/NativiumRecorder.framework/NativiumRecorder", _units, sn_media_tracks());
  global.setProperty(rt, "__nativium", host);

  if (!global.hasProperty(rt, "queueMicrotask")) {
    global.setProperty(rt, "queueMicrotask", function("queueMicrotask", 1, [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      if (count >= 1) rt.queueMicrotask(args[0].asObject(rt).asFunction(rt));
      return jsi::Value::undefined();
    }));
  }

  auto timer = [](bool repeats) {
    return [repeats](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t count) {
      uint32_t id = ++engine->_nextTimer;
      double delay = count >= 2 && args[1].isNumber() ? std::max(0.0, args[1].getNumber()) : 0;
      auto rest = std::make_shared<std::vector<jsi::Value>>();
      for (size_t i = 2; i < count; ++i) rest->emplace_back(rt, args[i]);
      engine->_timers.emplace(id, Timer{std::make_shared<jsi::Function>(args[0].asObject(rt).asFunction(rt)), rest, delay, repeats});
      [engine schedule:id after:delay];
      return jsi::Value(static_cast<double>(id));
    };
  };
  auto clear = [](SNEngine *engine, jsi::Runtime &, const jsi::Value *args, size_t) {
    if (args[0].isNumber()) engine->_timers.erase(static_cast<uint32_t>(args[0].getNumber()));
    return jsi::Value::undefined();
  };
  method(global, "setTimeout", 1, timer(false));
  method(global, "setInterval", 1, timer(true));
  method(global, "clearTimeout", 1, clear);
  method(global, "clearInterval", 1, clear);

  method(global, "requestAnimationFrame", 1, [](SNEngine *engine, jsi::Runtime &rt, const jsi::Value *args, size_t) {
    uint32_t id = ++engine->_nextFrame;
    engine->_frames.emplace_back(id, args[0].asObject(rt).asFunction(rt));
    [engine wake];
    return jsi::Value(static_cast<double>(id));
  });
  method(global, "cancelAnimationFrame", 1, [](SNEngine *engine, jsi::Runtime &, const jsi::Value *args, size_t) {
    if (!args[0].isNumber()) return jsi::Value::undefined();
    auto id = static_cast<uint32_t>(args[0].getNumber());
    std::erase_if(engine->_frames, [id](const auto &frame) { return frame.first == id; });
    engine->_cancelledFrames.insert(id);
    return jsi::Value::undefined();
  });

  if (!global.hasProperty(rt, "performance")) {
    jsi::Object performance(rt);
    performance.setProperty(rt, "now", function("now", 0, [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) {
      return jsi::Value(CACurrentMediaTime() * 1000);
    }));
    global.setProperty(rt, "performance", performance);
  }

  jsi::Object console(rt);
  const std::pair<const char *, os_log_type_t> levels[] = {
      {"log", OS_LOG_TYPE_DEFAULT}, {"info", OS_LOG_TYPE_INFO}, {"debug", OS_LOG_TYPE_DEBUG},
      {"warn", OS_LOG_TYPE_ERROR}, {"error", OS_LOG_TYPE_FAULT},
  };
  for (const auto &[name, type] : levels) {
    os_log_type_t level = type;
    console.setProperty(rt, name, function(name, 0, [level](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
      report(level, describe(rt, args, count));
      return jsi::Value::undefined();
    }));
  }
  global.setProperty(rt, "console", console);
}

- (void)schedule:(uint32_t)id after:(double)milliseconds {
  __weak SNEngine *weak = self;
  [self post:^{
    [weak fire:id];
  } after:milliseconds];
}

- (void)post:(dispatch_block_t)block {
  postJs(block);
}

- (void)post:(dispatch_block_t)block after:(double)milliseconds {
  postJs(block, milliseconds);
}

- (void)toJs:(dispatch_block_t)block {
  if (onJavaScriptThread()) block();
  else postJs(block);
}

- (void)withJs:(std::function<void()>)body {
  uint64_t inside = callInside(), last = [self lastInput];
  withJs([&] {
    if (inside == 0) [self drainInputsUpTo:last];
    else [self drainInputsRaisedBy:inside];
    body();
  });
}

- (void)queueInput:(dispatch_block_t)input {
  [self queue:{.inside = callInside(), .body = [input copy]}];
}

- (void)queue:(Input)input {
  uint64_t order;
  {
    std::lock_guard<std::mutex> guard(_inputsLock);
    if (input.event && [self replaceQueued:*input.event]) return;
    order = input.order = ++_inputOrder;
    _inputs.push_back(std::move(input));
  }
  postJs(^{ [self drainInputsUpTo:order]; });
}

- (uint64_t)lastInput {
  std::lock_guard<std::mutex> guard(_inputsLock);
  return _inputOrder;
}

- (BOOL)replaceQueued:(const PostedEvent &)event {
  if (event.latest == nil) return NO;
  for (auto input = _inputs.rbegin(); input != _inputs.rend(); input++) {
    if (!input->event || !input->event->isFrom(event.source, event.object)) continue;
    if (input->event->latest == nil) return NO;
    if (input->event->slot != event.slot || ![input->event->latest isEqual:event.latest]) continue;
    input->event->bytes = event.bytes;
    return YES;
  }
  return NO;
}

- (void)runInputs:(std::function<std::deque<Input>::iterator(std::deque<Input> &)>)next {
  for (;;) {
    Input input;
    {
      std::lock_guard<std::mutex> guard(_inputsLock);
      auto found = next(_inputs);
      if (found == _inputs.end()) return;
      input = std::move(*found);
      _inputs.erase(found);
    }
    if (input.event)
      [self deliver:input.event->slot object:input.event->object bytes:input.event->bytes.bytes length:input.event->bytes.length];
    else
      input.body();
  }
}

- (void)drainInputsUpTo:(uint64_t)order {
  [self runInputs:[order](auto &inputs) {
    return !inputs.empty() && inputs.front().order <= order ? inputs.begin() : inputs.end();
  }];
}

- (void)drainInputsRaisedBy:(uint64_t)call {
  [self runInputs:[call](auto &inputs) {
    if (std::ranges::none_of(inputs, [call](const Input &input) { return input.inside == call; })) return inputs.end();
    return std::ranges::find_if(inputs, [](const Input &input) { return !input.event; });
  }];
}

- (void)drainEventsFrom:(uint32_t)source object:(double)object upTo:(uint64_t)order {
  [self runInputs:[source, object, order](auto &inputs) {
    return std::ranges::find_if(inputs, [&](const Input &input) {
      return input.order <= order && input.event && input.event->isFrom(source, object);
    });
  }];
}

- (void)fire:(uint32_t)id {
  if (_dialogPaused) {
    _dialogTimers.push_back(id);
    return;
  }
  auto found = _timers.find(id);
  if (found == _timers.end()) return;
  Timer timer = found->second;
  if (!timer.repeats) _timers.erase(found);
  enter(self, [&](jsi::Runtime &rt) { timer.callback->call(rt, static_cast<const jsi::Value *>(timer.args->data()), timer.args->size()); });
  if (timer.repeats && _timers.contains(id)) [self schedule:id after:std::max(timer.interval, 4.0)];
}

- (void)resumeAfterDialog {
  if (!_dialogPaused || _dialogOpen) return;
  _dialogPaused = false;
  bool more = true;
  while (more) {
    more = false;
    enter(self, [&](jsi::Runtime &rt) {
      jsi::Value result = callHost(rt, "dialogResume");
      more = result.isBool() && result.getBool();
    });
  }
  auto timers = std::move(_dialogTimers);
  _dialogTimers.clear();
  for (uint32_t id : timers) [self fire:id];
  if (std::exchange(_dialogPorts, false)) [self drainPorts];
  if (std::exchange(_dialogUnits, false)) [self drainUnits];
  if (!_frames.empty() || !_pendingScroll.empty() || !_pendingScrollEnd.empty()) [self wake];
}

- (void)wake {
  if (![NSThread isMainThread]) {
    if (_ticking) return;
    _ticking = true;
    __weak SNEngine *weak = self;
    enqueue(true, [weak] { [weak wake]; });
    return;
  }
  _woken = true;
  if (_isClosed) return;
  if (_link == nil) {
    SNFrameTarget *target = [SNFrameTarget new];
    target.engine = self;
    _link = [CADisplayLink displayLinkWithTarget:target selector:@selector(tick:)];
    _link.preferredFrameRateRange = CAFrameRateRangeMake(60, 60, 60);
    [_link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
  }
  _link.paused = NO;
}

- (void)pause {
  _ticking = false;
  __weak SNEngine *weak = self;
  enqueue(true, [weak] {
    SNEngine *engine = weak;
    if (engine != nil && !engine->_woken) engine->_link.paused = YES;
  });
}

- (void)tick:(CADisplayLink *)link {
  _vsync = link.timestamp * 1000;
  _frameLag = link.targetTimestamp - link.timestamp;
  _woken = false;
  if (_framePending.exchange(true)) return;
  [self post:^{
    _framePending = false;
    [self beginFrame];
  }];
}

- (void)beginFrame {
  if (_core == nullptr || _isClosed) return;
  double started = CACurrentMediaTime() * 1000;
  _taskDepth++;
  [self frame:_vsync];
  _taskDepth--;
  if (sn_core_frame(_core, started, CACurrentMediaTime() * 1000) & TickEvents) {
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "animationEvents"); });
  }
  if (sn_core_animating(_core)) [self wake];
  settle(self);
}

- (void)frame:(double)now {
  if (_dialogPaused) {
    [self advance:now];
    return;
  }
  auto scrolls = std::move(_pendingScroll);
  _pendingScroll.clear();
  auto ends = std::move(_pendingScrollEnd);
  _pendingScrollEnd.clear();
  auto frames = std::move(_frames);
  _frames.clear();
  _cancelledFrames.clear();
  [self advance:now];
  for (const auto &[id, offset] : scrolls) {
    enter(self, [&](jsi::Runtime &rt) {
      callHost(rt, "scrolled", static_cast<double>(id), offset.first, offset.second);
    });
  }
  for (uint32_t id : ends) {
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "scrollEnded", static_cast<double>(id)); });
  }
  for (auto &[id, callback] : frames) {
    if (_cancelledFrames.contains(id)) continue;
    enter(self, [&](jsi::Runtime &rt) { callback.call(rt, now); });
  }
  if (!frames.empty()) enter(self, [&](jsi::Runtime &rt) { callHost(rt, "frameEnd"); });
  if (_frames.empty() && _pendingScroll.empty() && _pendingScrollEnd.empty() && !sn_core_animating(_core)) {
    [self pause];
    [self wakeWhenDue];
  }
}

- (void)wakeWhenDue {
  double due = sn_core_next_due(_core);
  if (!std::isfinite(due)) return;
  uint64_t generation = ++_dueGeneration;
  double delay = std::max(0.0, due + 1 - CACurrentMediaTime() * 1000);
  __weak SNEngine *weak = self;
  [self post:^{
    SNEngine *strong = weak;
    if (strong != nil && strong->_dueGeneration == generation) [strong wake];
  } after:delay];
}

- (void)advance:(double)now {
  takeScrolls(self);
  uint32_t flags = sn_core_tick(_core, now);
  if (flags & TickEvents) {
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "animationEvents"); });
  }
  if (flags & TickChanged) applied(self);
}

- (double)frameLag {
  return _frameLag;
}

- (void)evaluate:(NSData *)script sourceURL:(NSString *)sourceURL completion:(void (^)(BOOL))completion {
  [self post:^{
    bool ok = enter(self, [&](jsi::Runtime &rt) {
      rt.evaluateJavaScript(std::make_shared<DataBuffer>(script), sourceURL.UTF8String);
    });
    enqueue(true, [completion, ok] { completion(ok); });
  }];
}

- (void)setNativeBind:(SNNativeBind)bind
                 call:(SNNativeCall)call
              observe:(SNNativeObserve)observe
              control:(SNNativeControl)control
              context:(void *)context {
  _nativeBind = bind;
  _nativeCall = call;
  _nativeObserve = observe;
  _nativeControl = control;
  _nativeContext = context;
}

static jsi::Value deliveredValue(jsi::Runtime &rt, const SNValue &value) {
  return value.tag == SNValueBytes ? jsi::Value(rt, arrayBuffer(rt, value.pointer, value.length))
                                   : nativeResult(rt, value, nullptr, 0);
}

static jsi::Value errorName(jsi::Runtime &rt, const SNValue &value) {
  return jsi::String::createFromUtf8(rt, static_cast<const uint8_t *>(value.pointer), value.length);
}

static jsi::Value errorMessage(jsi::Runtime &rt, const SNValue &value) {
  return jsi::String::createFromUtf8(rt, static_cast<const uint8_t *>(value.message), value.messageLength);
}

- (void)settleNative:(double)call value:(SNValue)value {
  auto owned = std::make_shared<OwnedValue>(value);
  [self toJs:^{
    SNValue value = owned->view();
    enter(self, [&](jsi::Runtime &rt) {
      if (value.tag == SNValueError)
        callHost(rt, "nativeSettle", call, false, errorName(rt, value), errorMessage(rt, value));
      else
        callHost(rt, "nativeSettle", call, true, deliveredValue(rt, value));
    });
  }];
}

- (void)streamNative:(double)stream state:(int)state value:(SNValue)value {
  auto owned = std::make_shared<OwnedValue>(value);
  [self toJs:^{
    SNValue value = owned->view();
    enter(self, [&](jsi::Runtime &rt) {
      if (value.tag == SNValueError)
        callHost(rt, "nativeStream", stream, 2, errorName(rt, value), errorMessage(rt, value));
      else
        callHost(rt, "nativeStream", stream, state, deliveredValue(rt, value));
    });
  }];
}

- (nullable NSData *)invokeNative:(double)callback bytes:(const void *)bytes length:(size_t)length {
  NSData * out{};
  [self withJs:[&] {
    out = [&]() -> NSData * {
      NSData *out = nil;
      enter(self, [&](jsi::Runtime &rt) {
        jsi::Value data = bytes == nullptr ? jsi::Value::null() : jsi::Value(rt, arrayBuffer(rt, bytes, length));
        jsi::Value result = callHost(rt, "nativeInvoke", callback, std::move(data));
        if (result.isNumber() && _scratch != nullptr) {
          auto size = std::min(static_cast<size_t>(result.getNumber()), _scratch->size());
          out = [NSData dataWithBytes:_scratch->data() length:size];
        }
      });
      return out;
    }();
  }];
  return out;
}

- (void)releaseNative:(double)callback {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "nativeRelease", callback); });
  }];
}

- (nullable NSData *)deliver:(uint32_t)slot object:(double)object bytes:(const void *)bytes length:(size_t)length {
  NSData *out = nil;
  enter(self, [&](jsi::Runtime &rt) {
    jsi::Value data = bytes == nullptr ? jsi::Value::null() : jsi::Value(rt, arrayBuffer(rt, bytes, length));
    jsi::Value result = callHost(rt, "nativeEmit", static_cast<double>(slot), std::move(data), object);
    if (result.isNumber() && _scratch != nullptr) {
      auto size = std::min(static_cast<size_t>(result.getNumber()), _scratch->size());
      out = [NSData dataWithBytes:_scratch->data() length:size];
    }
  });
  return out;
}

- (nullable NSData *)emitNative:(uint32_t)slot
                         object:(double)object
                         source:(uint32_t)source
                          bytes:(const void *)bytes
                         length:(size_t)length {
  NSData *out{};
  uint64_t last = [self lastInput];
  [self withJs:[&] {
    [self drainEventsFrom:source object:object upTo:last];
    out = [self deliver:slot object:object bytes:bytes length:length];
  }];
  return out;
}

- (void)postNative:(uint32_t)slot
            object:(double)object
            source:(uint32_t)source
            latest:(nullable NSString *)latest
             bytes:(const void *)bytes
            length:(size_t)length {
  if (callInside() != 0 && !isMeasuring) {
    [self emitNative:slot object:object source:source bytes:bytes length:length];
    return;
  }
  NSData *data = bytes == nullptr ? nil : [NSData dataWithBytes:bytes length:length];
  [self queue:{.event = PostedEvent{.slot = slot, .source = source, .object = object, .latest = [latest copy], .bytes = data}}];
}

- (void)afterPosted:(dispatch_block_t)block {
  [self toJs:^{ enqueue(true, block); }];
}

- (void)dispatch:(uint32_t)target type:(NSString *)type x:(double)x y:(double)y {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) {
      callHost(rt, "dispatch", static_cast<double>(target), jsString(rt, type), x, y);
    });
  }];
}

- (void)queueInput:(uint32_t)target answer:(SNFieldAnswer)answer body:(std::function<void(jsi::Runtime &)>)body {
  [self queueInput:^{
    enter(self, body);
    SNFieldText *field = nil;
    enter(self, [&](jsi::Runtime &rt) {
      jsi::Value shown = callHost(rt, "shownField", static_cast<double>(target));
      if (!shown.isObject()) return;
      jsi::Array parts = shown.getObject(rt).getArray(rt);
      double start = parts.getValueAtIndex(rt, 1).asNumber();
      NSRange selection = start < 0 ? NSMakeRange(NSNotFound, 0)
                                    : NSMakeRange(static_cast<NSUInteger>(start),
                                                  static_cast<NSUInteger>(parts.getValueAtIndex(rt, 2).asNumber() - start));
      field = [[SNFieldText alloc] initWithText:string(rt, parts.getValueAtIndex(rt, 0))
                                      selection:selection
                                         marked:NSMakeRange(NSNotFound, 0)];
    });
    enqueue(true, [answer, field] { answer(field); });
  }];
}

static jsi::Object fieldObject(jsi::Runtime &rt, SNFieldText *field) {
  jsi::Object out(rt);
  out.setProperty(rt, "text", jsString(rt, field.text));
  out.setProperty(rt, "start", static_cast<double>(field.selection.location));
  out.setProperty(rt, "end", static_cast<double>(NSMaxRange(field.selection)));
  if (field.marked.location == NSNotFound) {
    out.setProperty(rt, "marked", jsi::Value::null());
  } else {
    out.setProperty(rt, "marked", jsi::Array::createWithElements(rt, static_cast<double>(field.marked.location),
                                                                 static_cast<double>(NSMaxRange(field.marked))));
  }
  return out;
}

- (void)edit:(uint32_t)target
        from:(SNFieldText *)base
          to:(SNFieldText *)next
     focused:(BOOL)focused
      answer:(SNFieldAnswer)answer {
  [self queueInput:target
            answer:answer
              body:[=](jsi::Runtime &rt) {
                callHost(rt, "edit", static_cast<double>(target), fieldObject(rt, base), fieldObject(rt, next),
                         static_cast<bool>(focused));
              }];
}

- (void)selected:(uint32_t)target
          anchor:(NSInteger)anchor
           focus:(NSInteger)focus
          length:(NSInteger)length
          answer:(SNFieldAnswer)answer {
  [self queueInput:target
            answer:answer
              body:[=](jsi::Runtime &rt) {
                callHost(rt, "selected", static_cast<double>(target), static_cast<double>(anchor),
                         static_cast<double>(focus), static_cast<double>(length));
              }];
}

- (void)returned:(uint32_t)target answer:(SNFieldAnswer)answer {
  [self queueInput:target
            answer:answer
              body:[=](jsi::Runtime &rt) {
                callHost(rt, "key", static_cast<double>(target), jsi::String::createFromAscii(rt, "Enter"));
              }];
}

- (void)history:(uint32_t)target
           kind:(NSString *)kind
           from:(SNFieldText *)base
             to:(SNFieldText *)next
         answer:(SNFieldAnswer)answer {
  [self queueInput:target
            answer:answer
              body:[=](jsi::Runtime &rt) {
                callHost(rt, "history", static_cast<double>(target), jsString(rt, kind), fieldObject(rt, base),
                         fieldObject(rt, next));
              }];
}

- (BOOL)key:(uint32_t)target key:(NSString *)key {
  BOOL out{};
  [self withJs:[&] {
    out = [&]() -> BOOL {
      bool proceed = true;
      enter(self, [&](jsi::Runtime &rt) {
        jsi::Value result = callHost(rt, "key", static_cast<double>(target), jsString(rt, key));
        if (result.isBool()) proceed = result.getBool();
      });
      return proceed;
    }();
  }];
  return out;
}

- (BOOL)action:(uint32_t)target name:(NSString *)name value:(NSString *)value {
  BOOL out{};
  [self withJs:[&] {
    out = [&]() -> BOOL {
      bool done = false;
      enter(self, [&](jsi::Runtime &rt) {
        jsi::Value result = callHost(rt, "action", static_cast<double>(target), jsString(rt, name), jsString(rt, value));
        done = result.isBool() && result.getBool();
      });
      return done;
    }();
  }];
  return out;
}

- (BOOL)hardwareKey:(NSString *)code key:(NSString *)key down:(BOOL)down modifiers:(int32_t)modifiers repeat:(BOOL)repeat {
  BOOL out{};
  [self withJs:[&] { out = [self deliverKey:code key:key down:down modifiers:modifiers repeat:repeat]; }];
  return out;
}

- (BOOL)deliverKey:(NSString *)code key:(NSString *)key down:(BOOL)down modifiers:(int32_t)modifiers repeat:(BOOL)repeat {
  bool done = false;
  enter(self, [&](jsi::Runtime &rt) {
    jsi::Value result = callHost(rt, "hardwareKey", jsString(rt, code), jsString(rt, key), static_cast<bool>(down),
                                 static_cast<double>(modifiers), static_cast<bool>(repeat));
    done = result.isBool() && result.getBool();
  });
  return done;
}

- (void)postKey:(NSString *)code key:(NSString *)key down:(BOOL)down modifiers:(int32_t)modifiers {
  [self queueInput:^{ [self deliverKey:code key:key down:down modifiers:modifiers repeat:NO]; }];
}

- (void)resize:(uint32_t)target x:(float)x y:(float)y {
  [self queueInput:^{
    float size[2] = {0, 0};
    if (_core == nullptr) return;
    takeScrolls(self);
    if (!sn_core_resize_move(_core, x, y, size)) return;
    NSString *(^side)(float) = ^(float value) { return isnan(value) ? @"" : [NSString stringWithFormat:@"%d", static_cast<int>(value)]; };
    NSString *value = [NSString stringWithFormat:@"%@ %@", side(size[0]), side(size[1])];
    enter(self, [&](jsi::Runtime &rt) {
      callHost(rt, "action", static_cast<double>(target), jsString(rt, @"resize"), jsString(rt, value));
    });
  }];
}

- (void)focused:(int32_t)target {
  [self queueInput:^{
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "focused", static_cast<double>(target)); });
  }];
}

- (BOOL)back:(BOOL)animated {
  BOOL out{};
  [self withJs:[&] {
    out = [&]() -> BOOL {
      bool handled = false;
      enter(self, [&](jsi::Runtime &rt) {
        jsi::Value result = callHost(rt, "back", static_cast<bool>(animated));
        handled = result.isBool() && result.getBool();
      });
      return handled;
    }();
  }];
  return out;
}

- (void)postBack {
  [self queueInput:^{ enter(self, [&](jsi::Runtime &rt) { callHost(rt, "back", false); }); }];
}

- (BOOL)allowsLoad:(NSString *)directive url:(NSString *)url {
  std::string policy;
  {
    std::lock_guard<std::mutex> lock(_policyLock);
    policy = _loadPolicy;
  }
  std::string name = directive.UTF8String;
  std::string href = url.UTF8String;
  uint32_t flags = sn_csp_check(SnStr{reinterpret_cast<const uint8_t *>(policy.data()), policy.size()},
                                SnStr{reinterpret_cast<const uint8_t *>(name.data()), name.size()},
                                SnStr{reinterpret_cast<const uint8_t *>(href.data()), href.size()});
  if ((flags & 2) != 0) {
    __weak SNEngine *weak = self;
    [self post:^{
      SNEngine *engine = weak;
      if (engine == nil || engine->_runtime == nullptr) return;
      enter(engine, [&](jsi::Runtime &rt) { callHost(rt, "allowsLoad", jsString(rt, directive), jsString(rt, url)); });
    }];
  }
  return (flags & 1) == 0;
}

- (void)keyboard:(double)inset {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "keyboard", inset); });
  }];
}

- (void)visibility:(BOOL)hidden done:(dispatch_block_t)done {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "visibility", static_cast<bool>(hidden)); });
    done();
  }];
}

- (void)markPrerendering {
  [self toJs:^{
    jsi::Runtime &rt = *_runtime;
    rt.global().getPropertyAsObject(rt, "__nativium").setProperty(rt, "prerendering", true);
  }];
}

- (void)activate {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "activate"); });
  }];
}

- (void)setScroll:(uint32_t)target x:(double)x y:(double)y {
  {
    std::lock_guard<std::mutex> guard(_scrollsLock);
    _scrolls[target] = {static_cast<float>(x), static_cast<float>(y)};
  }
  [self wake];
}

- (void)render {
  void (^body)(void) = ^{
    if (_core == nullptr) return;
    _applyPending = true;
    settle(self);
  };
  if (!claimCore(Claim::Inside, body)) [self toJs:body];
}

- (void)later:(void (^)(struct SnCore *))block {
  void (^body)(void) = ^{
    if (_core == nullptr) return;
    block(_core);
    if (sn_core_animating(_core)) [self wake];
  };
  if (!claimCore(Claim::Parked, body)) [self toJs:body];
}

- (void)now:(void (^)(struct SnCore *))block {
  auto body = [&] {
    if (_core == nullptr) return;
    takeScrolls(self);
    block(_core);
  };
  if (!claimCore(Claim::Parked, body)) withJs(body, false);
}

- (void)borrow:(void (NS_NOESCAPE ^)(struct SnCore *))block {
  claimCore(Claim::Waits, [&] {
    if (_core != nullptr) block(_core);
  });
}

- (void)scrolled:(uint32_t)target x:(double)x y:(double)y {
  [self toJs:^{
    _pendingScroll[target] = {x, y};
    [self wake];
  }];
}

- (void)scrollEnded:(uint32_t)target {
  [self toJs:^{
    _pendingScrollEnd.push_back(target);
    [self wake];
  }];
}

- (void)scrolledNow:(uint32_t)target x:(double)x y:(double)y {
  [self toJs:^{
    _pendingScroll.erase(target);
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "scrolled", static_cast<double>(target), x, y); });
  }];
}

- (void)receive:(NSString *)text {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "receive", jsString(rt, text)); });
  }];
}

- (void)purge {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) { rt.instrumentation().collectGarbage("memory pressure"); });
    _workers->purge();
    malloc_zone_pressure_relief(nullptr, 0);
  }];
}

#ifndef NATIVIUM_CDP
- (BOOL)inspect:(NSString *)text {
  return NO;
}
#else
static bool isAgentMethod(NSString *method, NSDictionary *params) {
  for (NSString *domain in @[ @"Debugger.", @"Profiler.", @"HeapProfiler." ])
    if ([method hasPrefix:domain]) return true;
  id objectId = params[@"objectId"];
  return [objectId isKindOfClass:[NSString class]] && ![objectId hasPrefix:@"js:"];
}

- (void)sendInspect:(int)session message:(const std::string &)message {
  NSString *text = [NSString stringWithUTF8String:message.c_str()];
  NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
  NSDictionary *reply = data == nil ? nil : [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  id replyId = [reply isKindOfClass:[NSDictionary class]] ? reply[@"id"] : nil;
  if ([replyId isKindOfClass:[NSNumber class]]) {
    std::lock_guard<std::mutex> guard(_agentsLock);
    if (_droppedReplies[session].erase([replyId intValue]) > 0) return;
  }
  if ([reply isKindOfClass:[NSDictionary class]] && [reply[@"method"] isEqual:@"Runtime.executionContextCreated"]) return;
  NSDictionary *envelope = @{@"channel" : @"inspect", @"session" : @(session), @"message" : text};
  NSData *json = [NSJSONSerialization dataWithJSONObject:envelope options:0 error:nil];
  if (json != nil) [_delegate engineSend:[[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding]];
}

- (facebook::hermes::cdp::CDPAgent *)agent:(int)session {
  std::lock_guard<std::mutex> guard(_agentsLock);
  auto found = _agents.find(session);
  if (found != _agents.end()) return found->second.get();
  if (_cdp == nullptr) return nullptr;
  __weak SNEngine *weak = self;
  auto agent = facebook::hermes::cdp::CDPAgent::create(
      1,
      *_cdp,
      [weak](facebook::hermes::debugger::RuntimeTask task) {
        [weak post:^{
          SNEngine *engine = weak;
          if (engine == nil || engine->_runtime == nullptr) return;
          enter(engine, [&](jsi::Runtime &) { task(*engine->_runtime); });
        }];
      },
      [weak, session](const std::string &message) {
        std::string copy = message;
        dispatch_block_t send = ^{
          [weak sendInspect:session message:copy];
        };
        if ([NSThread isMainThread]) send();
        else dispatch_async(dispatch_get_main_queue(), send);
      });
  auto *pointer = agent.get();
  _agents[session] = std::move(agent);
  return pointer;
}

- (BOOL)inspect:(NSString *)text {
  if (![text containsString:@"\"channel\":\"inspect\""]) return NO;
  NSDictionary *envelope = [NSJSONSerialization JSONObjectWithData:[text dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
  if (![envelope isKindOfClass:[NSDictionary class]]) return NO;
  int session = [envelope[@"session"] intValue];
  NSString *message = envelope[@"message"];
  if (![message isKindOfClass:[NSString class]]) {
    std::lock_guard<std::mutex> guard(_agentsLock);
    _agents.erase(session);
    _droppedReplies.erase(session);
    return NO;
  }
  NSDictionary *command = [NSJSONSerialization JSONObjectWithData:[message dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
  if (![command isKindOfClass:[NSDictionary class]]) return NO;
  NSString *method = command[@"method"];
  NSDictionary *params = [command[@"params"] isKindOfClass:[NSDictionary class]] ? command[@"params"] : @{};
  if (![method isKindOfClass:[NSString class]]) return NO;
  bool isEnable = [method isEqualToString:@"Runtime.enable"];
  if (!isEnable && !isAgentMethod(method, params)) return NO;
  if (isEnable) {
    std::lock_guard<std::mutex> guard(_agentsLock);
    _droppedReplies[session].insert([command[@"id"] intValue]);
  }
  if (auto *agent = [self agent:session]) agent->handleCommand(message.UTF8String);
  return !isEnable;
}
#endif

- (void)setViewportWidth:(double)width height:(double)height {
  [self toJs:^{
    _viewport[0] = width;
    _viewport[1] = height;
  }];
}

- (void)setScreenWidth:(double)width height:(double)height {
  _screen[0] = width;
  _screen[1] = height;
}

- (void)environmentChanged:(BOOL)isResized {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "environmentChanged", static_cast<bool>(isResized)); });
  }];
}

- (void)fontsChanged {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) { callHost(rt, "fontsChanged"); });
  }];
}

- (void)images:(NSArray<NSNumber *> *)results {
  [self toJs:^{
    _batching = true;
    enter(self, [&](jsi::Runtime &rt) {
      for (NSUInteger i = 0; i + 6 < results.count; i += 7) {
        double id = results[i].doubleValue;
        double width = results[i + 1].doubleValue;
        double height = results[i + 2].doubleValue;
        if (width < 0) callHost(rt, "failed", id);
        else
          callHost(rt, "loaded", id, width, height, results[i + 3].doubleValue, results[i + 4].doubleValue,
                   results[i + 5].doubleValue, results[i + 6].doubleValue);
      }
    });
    _batching = false;
    settle(self);
  }];
}

- (void)responded:(uint32_t)request
           status:(NSInteger)status
       statusText:(NSString *)statusText
              url:(NSString *)url
          headers:(NSArray<NSArray<NSString *> *> *)headers {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) {
      callHost(rt, "responded", static_cast<double>(request), static_cast<double>(status), jsString(rt, statusText),
               jsString(rt, url), pairs(rt, headers));
    });
  }];
}

- (void)received:(uint32_t)request data:(NSData *)data {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) {
      callHost(rt, "received", static_cast<double>(request), arrayBuffer(rt, data.bytes, data.length));
    });
  }];
}

- (void)completed:(uint32_t)request error:(NSString *)error {
  [self toJs:^{
    enter(self, [&](jsi::Runtime &rt) {
      callHost(rt, "completed", static_cast<double>(request),
               error == nil ? jsi::Value::null() : jsi::Value(jsString(rt, error)));
    });
  }];
}

@end

static SNWorkerNatives workerNatives{};

extern "C" void SNSetWorkerNatives(SNWorkerNatives natives) { workerNatives = natives; }

extern "C" void SNSetCanvasWindow(uint32_t canvas, void *window) { nativium::setUnitWindow(canvas, window); }

static void pingJavaScriptThread() {
  enqueue(false, [] { nativium::HealthWatch::answer(); }, false);
}

extern "C" void SNWatchHealth(NSString *directory) {
#ifdef NATIVIUM_CDP
  bool isSampled = false;
#else
  bool isSampled = true;
#endif
  nativium::HealthWatch::start(directory.fileSystemRepresentation, pingJavaScriptThread, isSampled);
}

static nativium::NativeOutcome outcomeOf(const SNValue &value) {
  using Kind = nativium::NativeOutcome::Kind;
  nativium::NativeOutcome out;
  out.number = value.number;
  const auto *bytes = static_cast<const uint8_t *>(value.pointer);
  switch (value.tag) {
    case SNValueNumber:
      out.kind = Kind::Number;
      break;
    case SNValueBool:
      out.kind = Kind::Bool;
      break;
    case SNValueString:
      out.kind = Kind::String;
      out.text.assign(reinterpret_cast<const char *>(bytes), value.length);
      break;
    case SNValueBytes:
      out.kind = Kind::Bytes;
      if (value.length > 0) out.bytes.assign(bytes, bytes + value.length);
      break;
    case SNValueError:
      out.kind = Kind::Error;
      out.text.assign(reinterpret_cast<const char *>(bytes), value.length);
      out.message.assign(static_cast<const char *>(value.message), value.messageLength);
      break;
    default:
      break;
  }
  return out;
}

@implementation SNWorkerLink {
  std::shared_ptr<nativium::WorkerPort> _port;
}

- (instancetype)initWithPort:(std::shared_ptr<nativium::WorkerPort>)port {
  if ((self = [super init])) _port = std::move(port);
  return self;
}

- (void)settle:(double)call value:(SNValue)value {
  _port->settle(call, outcomeOf(value));
}

- (void)stream:(double)stream state:(int)state value:(SNValue)value {
  _port->stream(stream, state, outcomeOf(value));
}

- (nullable NSData *)emit:(uint32_t)slot bytes:(const void *)bytes length:(size_t)length {
  auto out = _port->emit(slot, 0, static_cast<const uint8_t *>(bytes), length);
  return out ? [NSData dataWithBytes:out->data() length:out->size()] : nil;
}

@end

class SwiftWorkerNative final : public nativium::WorkerNative {
 public:
  SwiftWorkerNative(SNWorkerNatives natives, void *context) : natives_(natives), context_(context) {}
  ~SwiftWorkerNative() override { natives_.close(context_); }

  jsi::Value bind(jsi::Runtime &rt, const jsi::Value *args) override {
    std::string name = args[0].asString(rt).utf8(rt);
    double base = natives_.bind(context_, name.c_str(), args[1].asString(rt).utf8(rt).c_str());
    if (base < 0) nativium::detail::moduleError(rt, name, base);
    return jsi::Value(base);
  }

  jsi::Value call(jsi::Runtime &rt, const jsi::Value *args, size_t count) override {
    return callThrough(rt, natives_.call, context_, scratch_, args, count);
  }

  void observe(jsi::Runtime &, uint32_t slot, bool active, double object) override {
    natives_.observe(context_, slot, active, object);
  }

  double control(jsi::Runtime &, double target, int op) override { return natives_.control(context_, target, op); }

  void release() override { natives_.release(context_); }

  void scratch(jsi::Runtime &, const std::shared_ptr<Scratch> &scratch) override { scratch_ = scratch; }

 private:
  SNWorkerNatives natives_;
  void *context_;
  std::shared_ptr<Scratch> scratch_;
};

static std::unique_ptr<nativium::WorkerNative> swiftWorkerNative(std::shared_ptr<nativium::WorkerPort> port) {
  if (workerNatives.open == nullptr) return nullptr;
  @autoreleasepool {
    SNWorkerLink *link = [[SNWorkerLink alloc] initWithPort:std::move(port)];
    void *context = workerNatives.open(link);
    if (context == nullptr) return nullptr;
    return std::make_unique<SwiftWorkerNative>(workerNatives, context);
  }
}
