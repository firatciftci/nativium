#import "SNServiceWorker.h"
#import "SNWorkerPlatform.h"

#import <mach/mach.h>

#include <NativiumCore/nativium.h>
#include <NativiumCore/nativium_claims.hpp>
#include <NativiumCore/nativium_workers.hpp>

#include <atomic>
#include <memory>
#include <string>

using namespace facebook;

namespace {

constexpr char runtimePath[] = "/__nativium/worker-runtime.js";

struct Root {
  uint32_t id = 0;
  dispatch_queue_t queue = dispatch_queue_create("dev.nativium.service-ports", DISPATCH_QUEUE_SERIAL);
};

void wakeRoot(void *context) {
  auto *root = static_cast<Root *>(context);
  dispatch_async(root->queue, ^{
    SnDelivery delivery{};
    while (root->id != 0 && sn_ports_next(root->id, &delivery)) {
    }
  });
}

NSString *text(jsi::Runtime &rt, const jsi::Value &value) {
  std::string utf8 = value.asString(rt).utf8(rt);
  return [[NSString alloc] initWithBytes:utf8.data() length:utf8.size() encoding:NSUTF8StringEncoding] ?: @"";
}

jsi::Value jsText(jsi::Runtime &rt, NSString *_Nullable value) {
  if (value == nil) return jsi::Value::null();
  return jsi::String::createFromUtf8(rt, std::string(value.UTF8String));
}

jsi::Function hostFunction(jsi::Runtime &rt, const char *name, unsigned params, jsi::HostFunctionType body) {
  return jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), params, std::move(body));
}

struct Life {
  NSURLSession *session = [NSURLSession sessionWithConfiguration:NSURLSessionConfiguration.ephemeralSessionConfiguration
                                                        delegate:[SNManualRedirects new]
                                                   delegateQueue:nil];
  std::atomic<bool> isClosed = false;
  int nextReply = 1;

  ~Life() { [session invalidateAndCancel]; }
};

jsi::Object repliesOf(jsi::Runtime &rt) {
  return rt.global().getPropertyAsObject(rt, "__nativium").getPropertyAsObject(rt, "serviceReplies");
}

int keep(jsi::Runtime &rt, Life &life, const jsi::Value &value) {
  int id = life.nextReply++;
  repliesOf(rt).setProperty(rt, std::to_string(id).c_str(), value);
  return id;
}

void reply(nativium::WorkerPort &port, int id, NSString *_Nullable value) {
  port.post([id, value](jsi::Runtime &rt) {
    jsi::Object replies = repliesOf(rt);
    std::string name = std::to_string(id);
    jsi::Function done = replies.getPropertyAsFunction(rt, name.c_str());
    replies.deleteProperty(rt, name.c_str());
    done.call(rt, jsText(rt, value));
  });
}

void request(jsi::Runtime &rt, const jsi::Value *args, size_t count, NSURLSession *session,
             std::shared_ptr<nativium::WorkerPort> port) {
  double id = args[0].asNumber();
  NSURL *url = [NSURL URLWithString:text(rt, args[2])];
  auto fail = [port, id](NSString *message) {
    port->post([id, message](jsi::Runtime &rt) {
      nativium::detail::callHost(rt, "completed", id, jsText(rt, message));
    });
  };
  if (url == nil) return fail(@"Failed to fetch");
  NSMutableURLRequest *outgoing = [NSMutableURLRequest requestWithURL:url];
  outgoing.HTTPMethod = text(rt, args[1]);
  if (count >= 4 && args[3].isObject()) {
    jsi::Array headers = args[3].getObject(rt).asArray(rt);
    for (size_t index = 0; index < headers.size(rt); index++) {
      jsi::Array pair = headers.getValueAtIndex(rt, index).asObject(rt).asArray(rt);
      [outgoing addValue:text(rt, pair.getValueAtIndex(rt, 1)) forHTTPHeaderField:text(rt, pair.getValueAtIndex(rt, 0))];
    }
  }
  if (count >= 5 && args[4].isObject() && args[4].getObject(rt).isArrayBuffer(rt)) {
    jsi::ArrayBuffer body = args[4].getObject(rt).getArrayBuffer(rt);
    outgoing.HTTPBody = [NSData dataWithBytes:body.data(rt) length:body.size(rt)];
  }
  outgoing.HTTPShouldHandleCookies = count >= 6 && args[5].isBool() && args[5].getBool();
  NSURLSessionDataTask *task = [session
      dataTaskWithRequest:outgoing
        completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
          if (error != nil || ![response isKindOfClass:NSHTTPURLResponse.class]) return fail(@"Failed to fetch");
          NSHTTPURLResponse *http = (NSHTTPURLResponse *)response;
          NSDictionary *fields = http.allHeaderFields;
          NSString *address = http.URL.absoluteString ?: @"";
          NSData *bytes = data ?: [NSData data];
          port->post([id, http, fields, address, bytes](jsi::Runtime &rt) {
            jsi::Array headers(rt, fields.count);
            size_t index = 0;
            for (NSString *name in fields) {
              jsi::Array pair(rt, 2);
              pair.setValueAtIndex(rt, 0, jsText(rt, name.lowercaseString));
              pair.setValueAtIndex(rt, 1, jsText(rt, [fields[name] description]));
              headers.setValueAtIndex(rt, index++, pair);
            }
            NSInteger status = http.statusCode;
            nativium::detail::callHost(rt, "responded", id, static_cast<double>(status), jsText(rt, status == 200 ? @"OK" : @""),
                                       jsText(rt, address), headers);
            nativium::detail::callHost(rt, "received", id,
                                       nativium::detail::arrayBuffer(rt, static_cast<const uint8_t *>(bytes.bytes), bytes.length));
            nativium::detail::callHost(rt, "completed", id, jsi::Value::null());
          });
        }];
  [task resume];
}

void install(jsi::Runtime &rt, jsi::Object &host, std::shared_ptr<nativium::WorkerPort> port,
             id<SNServiceWorkerHost> owner, std::shared_ptr<Life> life) {
  jsi::Object service(rt);
  service.setProperty(rt, "show", hostFunction(rt, "show", 2, [owner, port, life](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    if (life->isClosed) return jsi::Value::undefined();
    int id = keep(rt, *life, args[1]);
    [owner serviceShow:text(rt, args[0])
                 reply:^(NSString *error) {
                   reply(*port, id, error);
                 }];
    return jsi::Value::undefined();
  }));
  service.setProperty(rt, "shown", hostFunction(rt, "shown", 1, [owner, port, life](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    int id = keep(rt, *life, args[0]);
    [owner serviceShown:^(NSString *list) {
      reply(*port, id, list);
    }];
    return jsi::Value::undefined();
  }));
  service.setProperty(rt, "close", hostFunction(rt, "close", 1, [owner, life](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    if (life->isClosed) return jsi::Value::undefined();
    [owner serviceClose:text(rt, args[0])];
    return jsi::Value::undefined();
  }));
  service.setProperty(rt, "load", hostFunction(rt, "load", 1, [owner](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    return jsText(rt, [owner serviceLoad:text(rt, args[0])]);
  }));
  service.setProperty(rt, "save", hostFunction(rt, "save", 2, [owner, life](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    if (life->isClosed) return jsi::Value::undefined();
    [owner serviceSave:text(rt, args[0]) value:args[1].isString() ? text(rt, args[1]) : nil];
    return jsi::Value::undefined();
  }));
  service.setProperty(rt, "swap", hostFunction(rt, "swap", 3, [owner, life](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    NSNumber *swapped = nil;
    if (!life->isClosed)
      swapped = [owner serviceSwap:text(rt, args[0])
                              from:args[1].isString() ? text(rt, args[1]) : nil
                                to:args[2].isString() ? text(rt, args[2]) : nil];
    if (swapped == nil) throw jsi::JSError(rt, "the stored value can't be changed");
    return jsi::Value(static_cast<bool>(swapped.boolValue));
  }));
  service.setProperty(rt, "finish", hostFunction(rt, "finish", 1, [owner](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t) {
    [owner serviceFinished:args[0].getBool()];
    return jsi::Value::undefined();
  }));
  service.setProperty(rt, "body", hostFunction(rt, "body", 2, [owner](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    NSData *data = [owner serviceBody:text(rt, args[0]) index:static_cast<NSInteger>(args[1].asNumber())];
    if (data == nil) return jsi::Value::null();
    return nativium::detail::arrayBuffer(rt, static_cast<const uint8_t *>(data.bytes), data.length);
  }));
  nativium::installClaims(rt, host);
  host.setProperty(rt, "serviceHost", service);
  host.setProperty(rt, "serviceReplies", jsi::Object(rt));
  host.setProperty(rt, "request", hostFunction(rt, "request", 3, [life, port](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    if (!life->isClosed) request(rt, args, count, life->session, port);
    return jsi::Value::undefined();
  }));
  host.setProperty(rt, "cancelRequest", hostFunction(rt, "cancelRequest", 1, [](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) {
    return jsi::Value::undefined();
  }));
}

}

@implementation SNServiceWorker {
  Root *_root;
  std::shared_ptr<nativium::Worker> _worker;
  std::weak_ptr<Life> _life;
}

- (instancetype)initWithOptions:(NSString *)options
                        baseURL:(NSString *)baseURL
                          files:(NSString *)files
                           host:(id<SNServiceWorkerHost>)host {
  if ((self = [super init])) {
    _root = new Root();
    _root->id = sn_ports_attach(&wakeRoot, _root, 0);
    uint32_t ports[2] = {0, 0};
    sn_ports_channel(_root->id, ports);
    auto platform = SNMakeWorkerPlatform(baseURL, files, nil);
    platform->native = nullptr;
    platform->isMemoryLimited = true;
    BOOL isDevApp = baseURL.length == 0;
    platform->fetch = [load = platform->fetch, host, isDevApp, files = [files copy]](const std::string &url, std::string &redirect) {
      auto script = isDevApp || [NSFileManager.defaultManager fileExistsAtPath:files] ? load(url, redirect) : nullptr;
      if (script == nullptr && url.ends_with(runtimePath)) [host serviceFinished:NO];
      return script;
    };
    auto life = std::make_shared<Life>();
    _life = life;
    platform->extend = [host, life](jsi::Runtime &rt, jsi::Object &object, std::shared_ptr<nativium::WorkerPort> port) {
      install(rt, object, std::move(port), host, life);
    };
    std::string settings = options.UTF8String;
    std::string marker = "\"port\":0";
    size_t found = settings.find(marker);
    if (found != std::string::npos) settings.replace(found, marker.size(), "\"port\":" + std::to_string(ports[1]));
    _worker = nativium::Worker::start(platform, _root->id, ports[1], settings);
  }
  return self;
}

- (void)terminate {
  if (auto life = _life.lock()) life->isClosed = true;
  if (_worker != nullptr) _worker->terminate();
  _worker = nullptr;
  if (_root == nullptr) return;
  sn_ports_detach(_root->id);
  Root *root = _root;
  _root = nullptr;
  dispatch_async(root->queue, ^{
    root->id = 0;
    delete root;
  });
}

- (void)dealloc {
  [self terminate];
}

+ (double)footprint {
  task_vm_info_data_t info;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if (task_info(mach_task_self(), TASK_VM_INFO, reinterpret_cast<task_info_t>(&info), &count) != KERN_SUCCESS) return 0;
  return static_cast<double>(info.phys_footprint);
}

+ (double)peakFootprint {
  task_vm_info_data_t info;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if (task_info(mach_task_self(), TASK_VM_INFO, reinterpret_cast<task_info_t>(&info), &count) != KERN_SUCCESS) return 0;
  return static_cast<double>(info.ledger_phys_footprint_peak);
}

@end
