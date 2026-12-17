#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

NS_SWIFT_UI_ACTOR
@interface SNAuthSession : NSObject

+ (nullable instancetype)sessionWithURL:(NSURL *)url
                                 scheme:(nullable NSString *)scheme
                                   host:(nullable NSString *)host
                                   path:(nullable NSString *)path
                                 window:(UIWindow *)window
                             completion:(void (^)(NSURL *_Nullable))completion
    NS_SWIFT_NAME(session(url:scheme:host:path:window:completion:));

- (BOOL)start;
- (void)cancel;

@end

NS_ASSUME_NONNULL_END
