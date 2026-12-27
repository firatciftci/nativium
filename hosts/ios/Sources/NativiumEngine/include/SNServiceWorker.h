#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

NS_SWIFT_SENDABLE
@protocol SNServiceWorkerHost <NSObject>
- (void)serviceShow:(NSString *)request reply:(void (^NS_SWIFT_SENDABLE)(NSString *_Nullable error))reply;
- (void)serviceShown:(void (^NS_SWIFT_SENDABLE)(NSString *list))reply;
- (void)serviceClose:(NSString *)keys;
- (nullable NSString *)serviceLoad:(NSString *)key;
- (void)serviceSave:(NSString *)key value:(nullable NSString *)value;
- (nullable NSNumber *)serviceSwap:(NSString *)key from:(nullable NSString *)from to:(nullable NSString *)to;
- (void)serviceFinished:(BOOL)isDone;
- (nullable NSData *)serviceBody:(NSString *)key index:(NSInteger)index;
@end

NS_SWIFT_SENDABLE
@interface SNServiceWorker : NSObject
- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithOptions:(NSString *)options
                        baseURL:(NSString *)baseURL
                          files:(NSString *)files
                           host:(id<SNServiceWorkerHost>)host;
- (void)terminate;
+ (double)footprint;
+ (double)peakFootprint;
@end

NS_ASSUME_NONNULL_END
