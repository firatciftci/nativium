#import <UIKit/UIKit.h>
#import "SNAuthSession.h"
#import "SNPhotoPicker.h"

NS_ASSUME_NONNULL_BEGIN

NS_SWIFT_UI_ACTOR
@interface SNTouches : NSObject

@property(class, readonly) BOOL isAvailable;

+ (void)send:(UITouchPhase)phase at:(CGPoint)point in:(UIWindow *)window NS_SWIFT_NAME(send(_:at:in:));

@end

NS_ASSUME_NONNULL_END
