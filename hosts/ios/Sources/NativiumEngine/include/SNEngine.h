#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

struct SnCore;
struct SnCommit;

typedef struct SnCommit *_Nullable (NS_SWIFT_SENDABLE ^SNProduce)(struct SnCore *core);

typedef NS_ENUM(uint8_t, SNValueTag) {
  SNValueVoid,
  SNValueNumber,
  SNValueBool,
  SNValueString,
  SNValueBytes,
  SNValueError,
};

typedef struct {
  SNValueTag tag;
  double number;
  const void *_Nullable pointer;
  size_t length;
  const void *_Nullable message;
  size_t messageLength;
} SNValue;

typedef double (*SNNativeBind)(void *context, const char *name, const char *hash);
typedef SNValue (*SNNativeCall)(void *context, uint32_t slot, const SNValue *args, size_t count, const uint8_t *_Nullable scratch,
                                size_t scratchLength);
typedef void (*SNNativeObserve)(void *context, uint32_t slot, bool active, double object);
typedef double (*SNNativeControl)(void *context, double target, int op);

NS_SWIFT_SENDABLE
@interface SNWorkerLink : NSObject
- (instancetype)init NS_UNAVAILABLE;
- (void)settle:(double)call value:(SNValue)value NS_SWIFT_NAME(settle(_:value:));
- (void)stream:(double)stream state:(int)state value:(SNValue)value NS_SWIFT_NAME(stream(_:state:value:));
- (nullable NSData *)emit:(uint32_t)slot bytes:(const void *_Nullable)bytes length:(size_t)length
    NS_SWIFT_NAME(emit(_:bytes:length:));
@end

typedef struct {
  void *_Nullable (*_Nonnull open)(SNWorkerLink *link);
  void (*_Nonnull close)(void *context);
  void (*_Nonnull release)(void *context);
  SNNativeBind bind;
  SNNativeCall call;
  SNNativeObserve observe;
  SNNativeControl control;
} SNWorkerNatives;

FOUNDATION_EXPORT void SNSetWorkerNatives(SNWorkerNatives natives);
FOUNDATION_EXPORT void SNSetCanvasWindow(uint32_t canvas, void *_Nullable window);
FOUNDATION_EXPORT void SNWatchHealth(NSString *directory);

@class SNEngine;
@class SNFieldText;

NS_SWIFT_UI_ACTOR
@protocol SNRequests <NSObject>

- (void)engineRequest:(uint32_t)request
               method:(NSString *)method
                  url:(NSString *)url
              headers:(NSArray<NSArray<NSString *> *> *)headers
                 body:(nullable NSData *)body
          credentials:(BOOL)credentials
            keepalive:(nullable NSString *)keepalive NS_SWIFT_NAME(engineRequest(_:method:url:headers:body:credentials:keepalive:));
- (void)engineCancelRequest:(uint32_t)request;

@end

NS_SWIFT_UI_ACTOR
@protocol SNEngineDelegate <NSObject>

- (void)engineApply:(struct SnCommit *)commit from:(SNEngine *)page NS_SWIFT_NAME(engineApply(_:from:));
- (CGSize)engineMeasure:(uint32_t)node
                  width:(float)width
                 height:(float)height
                  known:(BOOL)known
               fontSize:(float)fontSize NS_SWIFT_NAME(engineMeasure(_:width:height:known:fontSize:));
- (NSData *)engineLayout;
- (NSString *)engineScreenshot;
- (void)engineSnapshot:(NSString *)request NS_SWIFT_NAME(engineSnapshot(_:));
- (void)engineBeginPrintScope:(uint32_t)scope title:(NSString *)title NS_SWIFT_NAME(engineBeginPrint(scope:title:));
- (void)engineEndPrint;
- (void)engineLoadLazyImages;
- (NSString *)engineReader;
- (void)engineTapAtX:(double)x y:(double)y surface:(uint32_t)surface NS_SWIFT_NAME(engineTap(x:y:surface:));
- (void)enginePress:(NSString *)keys held:(BOOL)held NS_SWIFT_NAME(enginePress(_:held:));
- (void)engineDragFromX:(double)x y:(double)y toX:(double)toX y:(double)toY duration:(double)duration
                surface:(uint32_t)surface NS_SWIFT_NAME(engineDrag(x:y:toX:toY:duration:surface:));
- (void)engineSetEnv:(NSDictionary<NSString *, NSNumber *> *)env;
- (void)engineSend:(NSString *)text;
- (BOOL)engineReload:(nullable NSString *)url;
- (void)engineLeave;
- (void)enginePrerender:(NSString *)url;
- (void)engineCancelPrerender:(NSString *)url;
- (NSString *)engineCookie:(NSString *)url;
- (NSString *)engineCookieList:(NSString *)url;
- (void)engineSetCookie:(NSString *)cookie url:(NSString *)url NS_SWIFT_NAME(engineSetCookie(_:url:));
- (void)engineOpenURL:(NSString *)url;
- (void)engineSetHistory:(int32_t)step action:(int32_t)action NS_SWIFT_NAME(engineSetHistory(step:action:));
- (nullable NSArray<NSString *> *)engineDialog:(NSInteger)kind
                                       message:(NSString *)message
                                         value:(NSString *)value
                                         title:(NSString *)title NS_SWIFT_NAME(engineDialog(_:message:value:title:));
- (nullable SNFieldText *)engineFocus:(uint32_t)target;
- (void)engineBlur:(uint32_t)target;
- (void)engineScrollBy:(uint32_t)target dx:(double)dx dy:(double)dy NS_SWIFT_NAME(engineScrollBy(_:dx:dy:));
- (void)engineType:(uint32_t)target text:(NSString *)text marked:(NSArray<NSString *> *)marked
    NS_SWIFT_NAME(engineType(_:text:marked:));
- (void)engineKeys:(NSArray<NSString *> *)steps
               gap:(double)milliseconds
           planted:(NSString *)planted NS_SWIFT_NAME(engineKeys(_:gap:planted:));
- (nullable NSString *)engineField;
- (id)engineStorageLoad:(NSInteger)scope NS_SWIFT_NAME(engineStorageLoad(_:));
- (void)engineStorageSet:(NSString *)key value:(nullable NSString *)value scope:(NSInteger)scope NS_SWIFT_NAME(engineStorageSet(_:value:scope:));
- (id)engineStorageSwap:(NSString *)key from:(nullable NSString *)from to:(nullable NSString *)to scope:(NSInteger)scope NS_SWIFT_NAME(engineStorageSwap(_:from:to:scope:));
- (void)engineStorageClear:(NSInteger)scope NS_SWIFT_NAME(engineStorageClear(_:));
- (double)engineStorageVersion:(NSInteger)scope NS_SWIFT_NAME(engineStorageVersion(_:));
- (NSArray *)engineRequestSync:(NSString *)method
                           url:(NSString *)url
                       headers:(NSArray<NSArray<NSString *> *> *)headers
                          body:(nullable NSData *)body
                       timeout:(double)timeout
                   credentials:(BOOL)credentials NS_SWIFT_NONISOLATED NS_SWIFT_NAME(engineRequestSync(_:url:headers:body:timeout:credentials:));
- (void)engineLoadFont:(uint32_t)index;
- (NSDictionary<NSString *, NSNumber *> *)engineStats;
- (void)engineSweep:(uint32_t)target
                 dy:(double)dy
           duration:(double)milliseconds
         completion:(void (^)(NSDictionary<NSString *, NSNumber *> *))completion
    NS_SWIFT_NAME(engineSweep(_:dy:duration:completion:));

@end

NS_SWIFT_SENDABLE
@interface SNFieldText : NSObject

- (instancetype)initWithText:(NSString *)text selection:(NSRange)selection marked:(NSRange)marked NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;

@property(nonatomic, readonly) NSString *text;
@property(nonatomic, readonly) NSRange selection;
@property(nonatomic, readonly) NSRange marked;

@end

typedef void (^SNFieldAnswer)(SNFieldText *_Nullable field);

NS_SWIFT_UI_ACTOR
@interface SNEngine : NSObject

- (instancetype)initWithCore:(struct SnCore *)core
                        name:(NSString *)name
                     baseURL:(NSString *)baseURL
                         url:(NSString *)url
                       files:(NSString *)files
                    requests:(id<SNRequests>)requests
                    delegate:(id<SNEngineDelegate>)delegate NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;

@property(class, nonatomic, readonly) NSThread *javaScriptThread;

- (void)evaluate:(NSData *)script sourceURL:(NSString *)sourceURL completion:(void (^)(BOOL))completion;
- (void)close:(dispatch_block_t)stopped finished:(dispatch_block_t)finished NS_SWIFT_NAME(close(stopped:finished:));
- (void)dispatch:(uint32_t)target type:(NSString *)type x:(double)x y:(double)y NS_SWIFT_NAME(dispatch(_:type:x:y:));
@property(nonatomic, copy, nullable) SNProduce produce;
- (void)render;
- (void)later:(void (NS_SWIFT_SENDABLE ^)(struct SnCore *core))block NS_SWIFT_NAME(later(_:));
- (void)now:(void (NS_SWIFT_SENDABLE ^)(struct SnCore *core))block NS_SWIFT_NAME(now(_:));
- (void)borrow:(void (NS_NOESCAPE ^)(struct SnCore *core))block NS_SWIFT_NAME(borrow(_:));
- (void)setNativeBind:(SNNativeBind)bind
                 call:(SNNativeCall)call
              observe:(SNNativeObserve)observe
              control:(SNNativeControl)control
              context:(void *)context NS_SWIFT_NAME(setNative(bind:call:observe:control:context:));
- (void)streamNative:(double)stream state:(int)state value:(SNValue)value NS_SWIFT_NAME(streamNative(_:state:value:));
- (nullable NSData *)invokeNative:(double)callback bytes:(const void *_Nullable)bytes length:(size_t)length
    NS_SWIFT_NAME(invokeNative(_:bytes:length:));
- (void)releaseNative:(double)callback NS_SWIFT_NAME(releaseNative(_:));
- (void)settleNative:(double)call value:(SNValue)value NS_SWIFT_NAME(settleNative(_:value:));
- (nullable NSData *)emitNative:(uint32_t)slot
                         object:(double)object
                         source:(uint32_t)source
                          bytes:(const void *_Nullable)bytes
                         length:(size_t)length NS_SWIFT_NAME(emitNative(_:object:source:bytes:length:));
- (void)postNative:(uint32_t)slot
            object:(double)object
            source:(uint32_t)source
            latest:(nullable NSString *)latest
             bytes:(const void *_Nullable)bytes
            length:(size_t)length NS_SWIFT_NAME(postNative(_:object:source:latest:bytes:length:));
- (void)afterPosted:(void (NS_SWIFT_UI_ACTOR ^)(void))block;
- (void)edit:(uint32_t)target
        from:(SNFieldText *)base
          to:(SNFieldText *)next
     focused:(BOOL)focused
      answer:(SNFieldAnswer)answer NS_SWIFT_NAME(edit(_:from:to:focused:answer:));
- (void)selected:(uint32_t)target
          anchor:(NSInteger)anchor
           focus:(NSInteger)focus
          length:(NSInteger)length
          answer:(SNFieldAnswer)answer NS_SWIFT_NAME(selected(_:anchor:focus:length:answer:));
- (void)returned:(uint32_t)target answer:(SNFieldAnswer)answer NS_SWIFT_NAME(returned(_:answer:));
- (void)history:(uint32_t)target
           kind:(NSString *)kind
           from:(SNFieldText *)base
             to:(SNFieldText *)next
         answer:(SNFieldAnswer)answer NS_SWIFT_NAME(history(_:kind:from:to:answer:));
- (BOOL)key:(uint32_t)target key:(NSString *)key NS_SWIFT_NAME(key(_:key:));
- (BOOL)action:(uint32_t)target name:(NSString *)name value:(NSString *)value NS_SWIFT_NAME(action(_:name:value:));
- (BOOL)hardwareKey:(NSString *)code key:(NSString *)key down:(BOOL)down modifiers:(int32_t)modifiers repeat:(BOOL)repeat
    NS_SWIFT_NAME(hardwareKey(_:key:down:modifiers:repeat:));
- (void)postKey:(NSString *)code key:(NSString *)key down:(BOOL)down modifiers:(int32_t)modifiers
    NS_SWIFT_NAME(postKey(_:key:down:modifiers:));
- (void)resize:(uint32_t)target x:(float)x y:(float)y;
- (void)focused:(int32_t)target;
- (BOOL)back:(BOOL)animated;
- (void)postBack;
- (BOOL)allowsLoad:(NSString *)directive url:(NSString *)url NS_SWIFT_NAME(allowsLoad(_:url:));
- (void)visibility:(BOOL)hidden done:(void (NS_SWIFT_SENDABLE ^)(void))done NS_SWIFT_NAME(visibility(_:done:));
- (void)markPrerendering;
- (void)activate;
- (void)keyboard:(double)inset;
@property(nonatomic, readonly) double frameLag;
- (void)setScroll:(uint32_t)target x:(double)x y:(double)y NS_SWIFT_NAME(setScroll(_:x:y:));
- (void)scrolled:(uint32_t)target x:(double)x y:(double)y NS_SWIFT_NAME(scrolled(_:x:y:));
- (void)scrolledNow:(uint32_t)target x:(double)x y:(double)y NS_SWIFT_NAME(scrolledNow(_:x:y:));
- (void)scrollEnded:(uint32_t)target NS_SWIFT_NAME(scrollEnded(_:));
- (void)receive:(NSString *)text;
- (void)purge;
- (BOOL)inspect:(NSString *)text NS_SWIFT_NONISOLATED;
- (void)wake;
- (void)setViewportWidth:(double)width height:(double)height NS_SWIFT_NAME(setViewport(width:height:));
- (void)setScreenWidth:(double)width height:(double)height NS_SWIFT_NAME(setScreen(width:height:));
- (void)environmentChanged:(BOOL)isResized;
- (void)fontsChanged;
- (void)images:(NSArray<NSNumber *> *)results;
- (void)responded:(uint32_t)request
           status:(NSInteger)status
       statusText:(NSString *)statusText
              url:(NSString *)url
          headers:(NSArray<NSArray<NSString *> *> *)headers
    NS_SWIFT_NAME(responded(_:status:statusText:url:headers:));
- (void)received:(uint32_t)request data:(NSData *)data NS_SWIFT_NAME(received(_:data:));
- (void)completed:(uint32_t)request error:(nullable NSString *)error NS_SWIFT_NAME(completed(_:error:));

@end

NS_ASSUME_NONNULL_END
