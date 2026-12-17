#import "SNServiceWorker.h"
#import "SNWorkerPlatform.h"

#import <mach/mach.h>

#include <NativiumCore/nativium.h>
#include <NativiumCore/nativium_workers.hpp>

#include <memory>
#include <string>

using namespace facebook;

namespace {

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

std::shared_ptr<jsi::Function> callback(jsi::Runtime &rt, const jsi::Value &value) {
  return std::make_shared<jsi::Function>(value.asObject(rt).asFunction(rt));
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
             id<SNServiceWorkerHost> owner, NSURLSession *session) {
  jsi::Object service(rt);
  service.setProperty(rt, "show", hostFunction(rt, "show", 2, [owner, port](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    auto done = callback(rt, args[1]);
    [owner serviceShow:text(rt, args[0])
                 reply:^(NSString *error) {
                   port->post([done, error](jsi::Runtime &rt) { done->call(rt, jsText(rt, error)); });
                 }];
    return jsi::Value::undefined();
  }));
  service.setProperty(rt, "shown", hostFunction(rt, "shown", 1, [owner, port](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    auto done = callback(rt, args[0]);
    [owner serviceShown:^(NSString *list) {
      port->post([done, list](jsi::Runtime &rt) { done->call(rt, jsText(rt, list)); });
    }];
    return jsi::Value::undefined();
  }));
  service.setProperty(rt, "close", hostFunction(rt, "close", 1, [owner](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    [owner serviceClose:text(rt, args[0])];
    return jsi::Value::undefined();
  }));
  service.setProperty(rt, "load", hostFunction(rt, "load", 1, [owner](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    return jsText(rt, [owner serviceLoad:text(rt, args[0])]);
  }));
  service.setProperty(rt, "save", hostFunction(rt, "save", 2, [owner](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    [owner serviceSave:text(rt, args[0]) value:args[1].isString() ? text(rt, args[1]) : nil];
    return jsi::Value::undefined();
  }));
  service.setProperty(rt, "finish", hostFunction(rt, "finish", 0, [owner](jsi::Runtime &, const jsi::Value &, const jsi::Value *, size_t) {
    [owner serviceFinished];
    return jsi::Value::undefined();
  }));
  service.setProperty(rt, "body", hostFunction(rt, "body", 2, [owner](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t) {
    NSData *data = [owner serviceBody:text(rt, args[0]) index:static_cast<NSInteger>(args[1].asNumber())];
    if (data == nil) return jsi::Value::null();
    return nativium::detail::arrayBuffer(rt, static_cast<const uint8_t *>(data.bytes), data.length);
  }));
  host.setProperty(rt, "serviceHost", service);
  host.setProperty(rt, "request", hostFunction(rt, "request", 3, [session, port](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) {
    request(rt, args, count, session, port);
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
  NSURLSession *_session;
}

- (instancetype)initWithOptions:(NSString *)options
                        baseURL:(NSString *)baseURL
                          files:(NSString *)files
                           host:(id<SNServiceWorkerHost>)host {
  if ((self = [super init])) {
    _session = [NSURLSession sessionWithConfiguration:NSURLSessionConfiguration.ephemeralSessionConfiguration];
    _root = new Root();
    _root->id = sn_ports_attach(&wakeRoot, _root, 0);
    uint32_t ports[2] = {0, 0};
    sn_ports_channel(_root->id, ports);
    auto platform = SNMakeWorkerPlatform(baseURL, files, nil);
    platform->native = nullptr;
    platform->isMemoryLimited = true;
    NSURLSession *session = _session;
    platform->extend = [host, session](jsi::Runtime &rt, jsi::Object &object, std::shared_ptr<nativium::WorkerPort> port) {
      install(rt, object, std::move(port), host, session);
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
  if (_worker != nullptr) _worker->terminate();
  _worker = nullptr;
  [_session invalidateAndCancel];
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
