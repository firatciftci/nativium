#import "SNAuthSession.h"

#import <dlfcn.h>
#import <objc/runtime.h>

@protocol SNSessionCallback <NSObject>
+ (id)callbackWithCustomScheme:(NSString *)scheme;
+ (id)callbackWithHTTPSHost:(NSString *)host path:(NSString *)path;
@end

@protocol SNWebSession <NSObject>
- (instancetype)initWithURL:(NSURL *)url callback:(id)callback completionHandler:(void (^)(NSURL *_Nullable, NSError *_Nullable))handler;
@property(nonatomic, weak, nullable) id presentationContextProvider;
@property(nonatomic) BOOL prefersEphemeralWebBrowserSession;
- (BOOL)start;
- (void)cancel;
@end

@interface SNAuthSession ()
@property(nonatomic, strong) id<SNWebSession> session;
@property(nonatomic, strong) UIWindow *window;
@end

@implementation SNAuthSession

+ (instancetype)sessionWithURL:(NSURL *)url
                        scheme:(NSString *)scheme
                          host:(NSString *)host
                          path:(NSString *)path
                        window:(UIWindow *)window
                    completion:(void (^)(NSURL *))completion {
  static Class callbackClass;
  static Class sessionClass;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    dlopen("/System/Library/Frameworks/AuthenticationServices.framework/AuthenticationServices", RTLD_NOW);
    callbackClass = NSClassFromString(@"ASWebAuthenticationSessionCallback");
    sessionClass = NSClassFromString(@"ASWebAuthenticationSession");
    Protocol *protocol = objc_getProtocol("ASWebAuthenticationPresentationContextProviding");
    if (protocol != NULL) class_addProtocol(self, protocol);
  });
  if (callbackClass == nil || sessionClass == nil) return nil;
  Class<SNSessionCallback> callbacks = callbackClass;
  id callback = scheme != nil ? [callbacks callbackWithCustomScheme:scheme]
                : host != nil ? [callbacks callbackWithHTTPSHost:host path:path ?: @"/"]
                              : nil;
  if (callback == nil) return nil;
  SNAuthSession *result = [[self alloc] init];
  result.window = window;
  result.session = [[sessionClass alloc] initWithURL:url
                                            callback:callback
                                   completionHandler:^(NSURL *caught, NSError *error) {
                                     completion(caught);
                                   }];
  result.session.presentationContextProvider = result;
  result.session.prefersEphemeralWebBrowserSession = NO;
  return result;
}

- (UIWindow *)presentationAnchorForWebAuthenticationSession:(id)session {
  return self.window;
}

- (BOOL)start {
  return [self.session start];
}

- (void)cancel {
  [self.session cancel];
}

@end
