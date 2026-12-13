#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef NSString *_Nullable (^SNIntlFacts)(NSString *kind, NSString *identifier, NSDictionary<NSString *, id> *request);

@interface SNIntlData : NSObject

@property(class, nonatomic, copy, nullable) SNIntlFacts facts;
@property(class, nonatomic, copy, nullable) NSString *gapPack;

+ (NSString *)dataForKind:(NSString *)kind locale:(NSString *)tag request:(NSString *)request;

@end

NS_ASSUME_NONNULL_END
