#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

NS_SWIFT_UI_ACTOR
@interface SNPhotoPicker : NSObject

+ (nullable UIViewController *)pickerWithLimit:(NSInteger)limit
                                        images:(BOOL)images
                                        videos:(BOOL)videos
                                      delegate:(id)delegate NS_SWIFT_NAME(picker(limit:images:videos:delegate:));

@end

NS_ASSUME_NONNULL_END
