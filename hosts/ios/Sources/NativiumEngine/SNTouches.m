#import "SNTouches.h"

#if SN_TOUCHES

#import <dlfcn.h>
#import <mach/mach_time.h>
#import <objc/message.h>

typedef struct __IOHIDEvent *IOHIDEventRef;
typedef IOHIDEventRef (*CreateHand)(CFAllocatorRef, uint64_t, uint32_t, uint32_t, uint32_t, uint32_t, uint32_t,
                                    double, double, double, double, double, Boolean, Boolean, uint32_t);
typedef IOHIDEventRef (*CreateFinger)(CFAllocatorRef, uint64_t, uint32_t, uint32_t, uint32_t, double, double, double,
                                      double, double, double, double, double, double, double, Boolean, Boolean,
                                      uint32_t);
typedef void (*Append)(IOHIDEventRef, IOHIDEventRef, uint32_t);
typedef void (*SetInteger)(IOHIDEventRef, uint32_t, long);

static const uint32_t handType = 3;
static const uint32_t rangeMask = 1 << 0;
static const uint32_t touchMask = 1 << 1;
static const uint32_t positionMask = 1 << 2;
static const uint32_t displayIntegrated = (11 << 16) | 25;

static UITouch *current;

static IOHIDEventRef hidEvent(UITouchPhase phase, CGPoint point) {
  static CreateHand createHand;
  static CreateFinger createFinger;
  static Append append;
  static SetInteger setInteger;
  if (createHand == NULL) {
    createHand = (CreateHand)dlsym(RTLD_DEFAULT, "IOHIDEventCreateDigitizerEvent");
    createFinger = (CreateFinger)dlsym(RTLD_DEFAULT, "IOHIDEventCreateDigitizerFingerEventWithQuality");
    append = (Append)dlsym(RTLD_DEFAULT, "IOHIDEventAppendEvent");
    setInteger = (SetInteger)dlsym(RTLD_DEFAULT, "IOHIDEventSetIntegerValue");
  }
  if (createHand == NULL || createFinger == NULL || append == NULL || setInteger == NULL) return NULL;
  uint64_t time = mach_absolute_time();
  IOHIDEventRef hand = createHand(kCFAllocatorDefault, time, handType, 0, 0, touchMask, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  setInteger(hand, displayIntegrated, 1);
  uint32_t mask = phase == UITouchPhaseMoved ? positionMask : (rangeMask | touchMask);
  Boolean touching = phase != UITouchPhaseEnded && phase != UITouchPhaseCancelled;
  IOHIDEventRef finger = createFinger(kCFAllocatorDefault, time, 1, 2, mask, point.x, point.y, 0, touching, 0, 5, 5,
                                      1, 1, 1, touching, touching, 0);
  setInteger(finger, displayIntegrated, 1);
  append(hand, finger, 0);
  CFRelease(finger);
  return hand;
}

static void call(id target, NSString *name, void (^body)(SEL)) {
  SEL selector = NSSelectorFromString(name);
  if ([target respondsToSelector:selector]) body(selector);
}

@implementation SNTouches

+ (BOOL)isAvailable {
  return dlsym(RTLD_DEFAULT, "IOHIDEventCreateDigitizerEvent") != NULL;
}

+ (void)send:(UITouchPhase)phase at:(CGPoint)point in:(UIWindow *)window {
  if (phase == UITouchPhaseBegan) {
    current = [[UITouch alloc] init];
    UIView *view = [window hitTest:point withEvent:nil];
    call(current, @"setWindow:", ^(SEL s) { ((void (*)(id, SEL, id))objc_msgSend)(current, s, window); });
    call(current, @"setView:", ^(SEL s) { ((void (*)(id, SEL, id))objc_msgSend)(current, s, view); });
    call(current, @"setGestureView:", ^(SEL s) { ((void (*)(id, SEL, id))objc_msgSend)(current, s, view); });
    call(current, @"setTapCount:", ^(SEL s) { ((void (*)(id, SEL, NSUInteger))objc_msgSend)(current, s, 1); });
    call(current, @"_setIsFirstTouchForView:", ^(SEL s) { ((void (*)(id, SEL, BOOL))objc_msgSend)(current, s, YES); });
    call(current, @"_setPathIndex:", ^(SEL s) { ((void (*)(id, SEL, NSInteger))objc_msgSend)(current, s, 1); });
    call(current, @"_setPathIdentity:", ^(SEL s) { ((void (*)(id, SEL, NSInteger))objc_msgSend)(current, s, 2); });
    call(current, @"setInitialTouchTimestamp:", ^(SEL s) {
      ((void (*)(id, SEL, NSTimeInterval))objc_msgSend)(current, s, NSProcessInfo.processInfo.systemUptime);
    });
  }
  UITouch *touch = current;
  if (touch == nil) return;
  BOOL reset = phase == UITouchPhaseBegan;
  call(touch, @"_setLocationInWindow:resetPrevious:", ^(SEL s) {
    ((void (*)(id, SEL, CGPoint, BOOL))objc_msgSend)(touch, s, point, reset);
  });
  call(touch, @"setPhase:", ^(SEL s) { ((void (*)(id, SEL, NSInteger))objc_msgSend)(touch, s, phase); });
  call(touch, @"setTimestamp:", ^(SEL s) {
    ((void (*)(id, SEL, NSTimeInterval))objc_msgSend)(touch, s, NSProcessInfo.processInfo.systemUptime);
  });
  IOHIDEventRef hid = hidEvent(phase, point);
  if (hid == NULL) return;
  if (phase == UITouchPhaseBegan) {
    call(touch, @"_setHidEvent:", ^(SEL s) { ((void (*)(id, SEL, IOHIDEventRef))objc_msgSend)(touch, s, hid); });
  }
  UIApplication *application = UIApplication.sharedApplication;
  SEL touchesEvent = NSSelectorFromString(@"_touchesEvent");
  if (![application respondsToSelector:touchesEvent]) {
    CFRelease(hid);
    return;
  }
  UIEvent *event = ((id (*)(id, SEL))objc_msgSend)(application, touchesEvent);
  call(event, @"_clearTouches", ^(SEL s) { ((void (*)(id, SEL))objc_msgSend)(event, s); });
  call(event, @"_setHIDEvent:", ^(SEL s) { ((void (*)(id, SEL, IOHIDEventRef))objc_msgSend)(event, s, hid); });
  call(event, @"_addTouch:forDelayedDelivery:", ^(SEL s) {
    ((void (*)(id, SEL, id, BOOL))objc_msgSend)(event, s, touch, NO);
  });
  [application sendEvent:event];
  CFRelease(hid);
  if (phase == UITouchPhaseEnded || phase == UITouchPhaseCancelled) current = nil;
}

@end

#else

@implementation SNTouches

+ (BOOL)isAvailable {
  return NO;
}

+ (void)send:(UITouchPhase)phase at:(CGPoint)point in:(UIWindow *)window {
}

@end

#endif
