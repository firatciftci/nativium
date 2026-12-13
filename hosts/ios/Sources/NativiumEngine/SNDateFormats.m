#import "SNDateFormats.h"

static NSString *languageOf(NSString *identifier) {
  NSString *normalized = [identifier stringByReplacingOccurrencesOfString:@"-" withString:@"_"];
  return [normalized componentsSeparatedByString:@"_"].firstObject ?: @"";
}

@implementation SNDateFormats

+ (NSLocale *)locale {
  NSString *language = NSLocale.preferredLanguages.firstObject ?: @"en-US";
  NSLocale *current = NSLocale.currentLocale;
  if ([languageOf(current.localeIdentifier) caseInsensitiveCompare:languageOf(language)] == NSOrderedSame) return current;
  return [NSLocale localeWithLocaleIdentifier:language];
}

+ (NSString *)json {
  NSLocale *locale = self.locale;
  NSCalendar *calendar = [[NSCalendar alloc] initWithCalendarIdentifier:NSCalendarIdentifierGregorian];
  calendar.locale = locale;
  NSDateFormatter * (^formatter)(NSDateFormatterStyle, NSDateFormatterStyle) =
      ^(NSDateFormatterStyle dateStyle, NSDateFormatterStyle timeStyle) {
        NSDateFormatter *formatter = [[NSDateFormatter alloc] init];
        formatter.locale = locale;
        formatter.dateStyle = dateStyle;
        formatter.timeStyle = timeStyle;
        formatter.timeZone = [NSTimeZone timeZoneWithAbbreviation:@"UTC"];
        formatter.calendar = calendar;
        return formatter;
      };
  NSDateFormatter *shortDate = formatter(NSDateFormatterShortStyle, NSDateFormatterNoStyle);
  NSDateFormatter *shortTime = formatter(NSDateFormatterNoStyle, NSDateFormatterShortStyle);
  NSNumberFormatter *numbers = [[NSNumberFormatter alloc] init];
  numbers.locale = locale;
  numbers.numberStyle = NSNumberFormatterDecimalStyle;
  numbers.usesGroupingSeparator = NO;
  NSString *nineToZero = [numbers stringFromNumber:@9876543210];
  BOOL isLocalized = nineToZero.length == 10;
  NSMutableArray<NSString *> *digits = [NSMutableArray arrayWithCapacity:10];
  for (NSUInteger i = 0; i < 10; i++)
    [digits addObject:isLocalized ? [nineToZero substringWithRange:NSMakeRange(9 - i, 1)] : [NSString stringWithFormat:@"%lu", (unsigned long)i]];
  NSString *canonical = [NSLocale canonicalLanguageIdentifierFromString:locale.localeIdentifier];
  NSDictionary *formats = @{
    @"date" : shortDate.dateFormat,
    @"time" : shortTime.dateFormat,
    @"timeWithSeconds" : formatter(NSDateFormatterNoStyle, NSDateFormatterMediumStyle).dateFormat,
    @"dateTime" : formatter(NSDateFormatterShortStyle, NSDateFormatterShortStyle).dateFormat,
    @"dateTimeWithSeconds" : formatter(NSDateFormatterShortStyle, NSDateFormatterMediumStyle).dateFormat,
    @"mediumDate" : formatter(NSDateFormatterMediumStyle, NSDateFormatterNoStyle).dateFormat,
    @"mediumDateTime" : formatter(NSDateFormatterMediumStyle, NSDateFormatterShortStyle).dateFormat,
    @"month" : [NSDateFormatter dateFormatFromTemplate:@"yyyyMMMM" options:0 locale:locale] ?: @"yyyy-MM",
    @"months" : shortDate.monthSymbols,
    @"shortMonths" : shortDate.shortMonthSymbols,
    @"standaloneMonths" : shortDate.standaloneMonthSymbols,
    @"shortStandaloneMonths" : shortDate.shortStandaloneMonthSymbols,
    @"periods" : @[ shortTime.AMSymbol, shortTime.PMSymbol ],
    @"digits" : digits,
    @"decimal" : isLocalized ? numbers.decimalSeparator : @".",
    @"isRtl" : @([NSLocale characterDirectionForLanguage:canonical] == NSLocaleLanguageDirectionRightToLeft),
  };
  NSData *data = [NSJSONSerialization dataWithJSONObject:formats options:0 error:nil];
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"";
}

@end
