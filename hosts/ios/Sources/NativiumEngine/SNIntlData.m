#import "SNIntlData.h"

#import "SNIntlICU.h"

#import <compression.h>

static NSTimeZone *utc(void) { return [NSTimeZone timeZoneForSecondsFromGMT:0]; }

static NSString *zoneOffsets(id identifier) {
  NSTimeZone *zone = [identifier isKindOfClass:NSString.class] ? [NSTimeZone timeZoneWithName:identifier] : nil;
  if (zone == nil) return @"";
  NSDate *date = [NSDate dateWithTimeIntervalSince1970:-5364662400];
  NSDate *last = [NSDate dateWithTimeIntervalSince1970:7258118400];
  NSMutableString *out = [NSMutableString stringWithFormat:@"[[null,%ld,%d]", (long)[zone secondsFromGMTForDate:date],
                                                           [zone isDaylightSavingTimeForDate:date] ? 1 : 0];
  while ((date = [zone nextDaylightSavingTimeTransitionAfterDate:date]) != nil && [date compare:last] == NSOrderedAscending)
    [out appendFormat:@",[%.0f,%ld,%d]", date.timeIntervalSince1970, (long)[zone secondsFromGMTForDate:date],
                      [zone isDaylightSavingTimeForDate:date] ? 1 : 0];
  [out appendString:@"]"];
  return out;
}

static NSDate *dateAt(NSNumber *milliseconds) {
  return [NSDate dateWithTimeIntervalSince1970:milliseconds.doubleValue / 1000.0];
}

static NSLocale *_Nullable localeFor(NSString *tag, NSString *_Nullable calendar) {
  static NSSet<NSString *> *languages;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSMutableSet<NSString *> *found = [NSMutableSet set];
    for (NSString *identifier in NSLocale.availableLocaleIdentifiers) {
      NSString *language = [NSLocale componentsFromLocaleIdentifier:identifier][NSLocaleLanguageCode];
      if (language != nil) [found addObject:language];
    }
    languages = found;
  });
  NSMutableDictionary<NSString *, NSString *> *components =
      [[NSLocale componentsFromLocaleIdentifier:[NSLocale canonicalLocaleIdentifierFromString:tag]] mutableCopy];
  NSString *language = components[NSLocaleLanguageCode];
  if (language == nil || ![languages containsObject:language]) return nil;
  if (calendar != nil) components[@"calendar"] = calendar;
  return [NSLocale localeWithLocaleIdentifier:[NSLocale localeIdentifierFromComponents:components]];
}

static NSCalendar *_Nullable calendarFor(NSLocale *locale) {
  NSCalendar *calendar = [[NSCalendar alloc] initWithCalendarIdentifier:locale.calendarIdentifier];
  calendar.locale = locale;
  calendar.timeZone = utc();
  return calendar;
}

static BOOL isCyclic(NSCalendar *calendar) {
  return [calendar.calendarIdentifier isEqualToString:NSCalendarIdentifierChinese] ||
         [calendar.calendarIdentifier isEqualToString:@"dangi"];
}

static NSArray<NSNumber *> *dateOf(NSCalendar *calendar, NSDate *date) {
  NSDateComponents *parts = [calendar components:NSCalendarUnitEra | NSCalendarUnitYear | NSCalendarUnitMonth | NSCalendarUnitDay |
                                                 NSCalendarUnitWeekday
                                        fromDate:date];
  NSInteger ordinal = parts.month - 1;
  NSInteger name = ordinal;
  if ([calendar.calendarIdentifier isEqualToString:NSCalendarIdentifierHebrew] && ordinal >= 5 &&
      [calendar rangeOfUnit:NSCalendarUnitMonth inUnit:NSCalendarUnitYear forDate:date].length < 13)
    name = ordinal + 1;
  NSInteger related = isCyclic(calendar) ? (parts.era - 1) * 60 + parts.year - 2637 : parts.year;
  return @[
    @(parts.era), @(parts.year), @(name), @(parts.day), @(parts.weekday - 1), @(parts.isLeapMonth ? 1 : 0), @(ordinal), @(related)
  ];
}

static NSDate *(^samplesIn(NSCalendar *calendar, NSNumber *start))(NSNumber *) {
  if ([calendar.calendarIdentifier isEqualToString:NSCalendarIdentifierGregorian]) return ^(NSNumber *time) { return dateAt(time); };
  NSCalendar *gregorian = [[NSCalendar alloc] initWithCalendarIdentifier:NSCalendarIdentifierGregorian];
  gregorian.timeZone = utc();
  NSCalendarUnit units = NSCalendarUnitYear | NSCalendarUnitMonth | NSCalendarUnitDay | NSCalendarUnitHour | NSCalendarUnitMinute |
                         NSCalendarUnitSecond;
  NSInteger baseYear = [gregorian component:NSCalendarUnitYear fromDate:dateAt(start)];
  NSDateComponents *base = [calendar components:NSCalendarUnitEra | NSCalendarUnitYear fromDate:dateAt(start)];
  return ^(NSNumber *time) {
    NSDateComponents *parts = [gregorian components:units fromDate:dateAt(time)];
    parts.era = base.era;
    parts.year = base.year + parts.year - baseYear;
    return [calendar dateFromComponents:parts] ?: dateAt(time);
  };
}

static NSDateFormatter *formatterFor(NSLocale *locale, NSCalendar *calendar, NSString *pattern) {
  NSDateFormatter *formatter = [[NSDateFormatter alloc] init];
  formatter.locale = locale;
  formatter.calendar = calendar;
  formatter.timeZone = utc();
  formatter.dateFormat = pattern;
  return formatter;
}

static NSString *patternFor(NSLocale *locale, NSString *skeleton) {
  return [NSDateFormatter dateFormatFromTemplate:skeleton options:0 locale:locale] ?: @"";
}

static NSString *skeletonOf(NSString *pattern) {
  NSMutableString *skeleton = [NSMutableString string];
  BOOL quoted = NO;
  for (NSUInteger index = 0; index < pattern.length; index++) {
    unichar character = [pattern characterAtIndex:index];
    if (character == '\'') quoted = !quoted;
    else if (!quoted && ((character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z')))
      [skeleton appendFormat:@"%C", character];
  }
  return skeleton;
}

static NSString *stylePattern(NSLocale *locale, NSCalendar *calendar, NSDateFormatterStyle date, NSDateFormatterStyle time) {
  NSDateFormatter *formatter = [[NSDateFormatter alloc] init];
  formatter.locale = locale;
  formatter.calendar = calendar;
  formatter.dateStyle = date;
  formatter.timeStyle = time;
  return formatter.dateFormat ?: @"";
}

static NSString *glued(NSString *combined, NSString *date, NSString *time, NSString *fallback) {
  NSRange dateRange = [combined rangeOfString:date];
  NSRange timeRange = [combined rangeOfString:time];
  if (dateRange.location == NSNotFound || timeRange.location == NSNotFound || date.length == 0 || time.length == 0)
    return fallback;
  NSMutableString *out = [combined mutableCopy];
  if (dateRange.location > timeRange.location) {
    [out replaceCharactersInRange:dateRange withString:@"{1}"];
    [out replaceCharactersInRange:timeRange withString:@"{0}"];
  } else {
    [out replaceCharactersInRange:timeRange withString:@"{0}"];
    [out replaceCharactersInRange:[out rangeOfString:date] withString:@"{1}"];
  }
  return out;
}

static NSArray<NSString *> *digitsFor(NSLocale *locale) {
  NSNumberFormatter *numbers = [[NSNumberFormatter alloc] init];
  numbers.locale = locale;
  numbers.usesGroupingSeparator = NO;
  NSMutableArray<NSString *> *digits = [NSMutableArray array];
  for (NSInteger value = 0; value < 10; value++) [digits addObject:[numbers stringFromNumber:@(value)] ?: @"0"];
  return digits;
}

static NSString *numberingSystemFor(NSString *zero) {
  NSDictionary<NSNumber *, NSString *> *systems = @{
    @0x30 : @"latn", @0x660 : @"arab", @0x6F0 : @"arabext", @0x966 : @"deva", @0x9E6 : @"beng",
    @0xA66 : @"guru", @0xAE6 : @"gujr", @0xB66 : @"orya", @0xBE6 : @"tamldec", @0xC66 : @"telu",
    @0xCE6 : @"knda", @0xD66 : @"mlym", @0xE50 : @"thai", @0xED0 : @"laoo", @0xF20 : @"tibt",
    @0x1040 : @"mymr", @0x17E0 : @"khmr", @0x1810 : @"mong", @0xFF10 : @"fullwide",
  };
  return zero.length == 0 ? @"latn" : systems[@([zero characterAtIndex:0])] ?: @"latn";
}

static NSString *hourCycleOf(NSString *pattern, NSString *fallback) {
  BOOL quoted = NO;
  for (NSUInteger index = 0; index < pattern.length; index++) {
    unichar character = [pattern characterAtIndex:index];
    if (character == '\'') quoted = !quoted;
    if (quoted) continue;
    if (character == 'H') return @"h23";
    if (character == 'h') return @"h12";
    if (character == 'K') return @"h11";
    if (character == 'k') return @"h24";
  }
  return fallback;
}

static NSString *offsetPattern(NSString *text, NSArray<NSString *> *digits, NSString *hours, NSString *minutes) {
  NSString *pattern = text;
  NSString *(^localized)(NSString *) = ^(NSString *value) {
    NSMutableString *out = [NSMutableString string];
    for (NSUInteger index = 0; index < value.length; index++) [out appendString:digits[[value characterAtIndex:index] - '0']];
    return (NSString *)out;
  };
  pattern = [pattern stringByReplacingOccurrencesOfString:localized(hours) withString:@"HH"];
  pattern = [pattern stringByReplacingOccurrencesOfString:localized(minutes) withString:@"mm"];
  return pattern;
}

static NSDictionary *dateFacts(NSLocale *locale, NSString *tag, NSDictionary *request) {
  NSCalendar *calendar = calendarFor(locale);
  NSDateFormatter *symbols = formatterFor(locale, calendar, @"");
  NSArray<NSString *> *digits = digitsFor(locale);
  NSDate *(^sample)(NSNumber *) = samplesIn(calendar, request[@"start"]);
  NSDate *start = sample(request[@"start"]);
  NSDictionary<NSString *, NSNumber *> *ends = request[@"ends"];
  NSString *(^format)(NSString *, NSDate *) = ^(NSString *pattern, NSDate *date) {
    return [formatterFor(locale, calendar, pattern) stringFromDate:date] ?: @"";
  };

  NSMutableDictionary *periods[3] = {[NSMutableDictionary dictionary], [NSMutableDictionary dictionary],
                                      [NSMutableDictionary dictionary]};
  NSArray<NSNumber *> *counts = @[ @5, @1, @4 ];
  NSDate *day = [calendar startOfDayForDate:start];
  for (NSDictionary *period in request[@"periods"]) {
    NSString *name = period[@"name"];
    NSString *letter = [name isEqualToString:@"am"] || [name isEqualToString:@"pm"] ? @"a"
                       : [name isEqualToString:@"noon"] || [name isEqualToString:@"midnight"] ? @"b"
                                                                                                : @"B";
    NSDate *at = [day dateByAddingTimeInterval:[period[@"at"] doubleValue] / 1000.0];
    for (NSUInteger width = 0; width < 3; width++) {
      NSString *pattern = [@"" stringByPaddingToLength:counts[width].unsignedIntegerValue withString:letter startingAtIndex:0];
      periods[width][name] = format(pattern, at);
    }
  }

  NSArray *(^eras)(NSString *) = ^(NSString *pattern) {
    NSMutableArray<NSString *> *names = [NSMutableArray array];
    for (NSUInteger index = 0; index < symbols.eraSymbols.count; index++) {
      NSString *name = nil;
      for (NSInteger month = 12; month >= 1 && name == nil; month--) {
        NSDateComponents *parts = [[NSDateComponents alloc] init];
        parts.era = (NSInteger)index;
        parts.year = 1;
        parts.month = month;
        parts.day = 1;
        NSDate *date = [calendar dateFromComponents:parts];
        if (date != nil && [calendar component:NSCalendarUnitEra fromDate:date] == (NSInteger)index) name = format(pattern, date);
      }
      [names addObject:name ?: symbols.eraSymbols[index]];
    }
    return names;
  };
  NSMutableDictionary<NSString *, NSArray<NSNumber *> *> *dates = [NSMutableDictionary dictionary];
  if (![calendar.calendarIdentifier isEqualToString:NSCalendarIdentifierGregorian])
    for (NSNumber *time in [@[ request[@"start"] ] arrayByAddingObjectsFromArray:ends.allValues])
      dates[time.stringValue] = dateOf(calendar, sample(time));

  NSDictionary<NSString *, NSNumber *> *styles = @{
    @"full" : @(NSDateFormatterFullStyle),
    @"long" : @(NSDateFormatterLongStyle),
    @"medium" : @(NSDateFormatterMediumStyle),
    @"short" : @(NSDateFormatterShortStyle),
  };
  NSDictionary<NSString *, NSString *> *dateSkeletons = @{
    @"full" : @"yMMMMEEEEd",
    @"long" : @"yMMMMd",
    @"medium" : @"yMMMd",
    @"short" : @"yMd",
  };
  NSMutableDictionary *dateStyles = [NSMutableDictionary dictionary];
  NSMutableDictionary *timeStyles = [NSMutableDictionary dictionary];
  NSMutableDictionary *glue = [NSMutableDictionary dictionary];
  NSMutableDictionary *atTime = [NSMutableDictionary dictionary];
  NSString *shortTime = patternFor(locale, @"jmm");
  for (NSString *name in styles) {
    NSDateFormatterStyle style = (NSDateFormatterStyle)styles[name].unsignedIntegerValue;
    NSString *date = stylePattern(locale, calendar, style, NSDateFormatterNoStyle);
    NSString *time = stylePattern(locale, calendar, NSDateFormatterNoStyle, style);
    dateStyles[name] = date;
    timeStyles[name] = time;
    atTime[name] = glued(stylePattern(locale, calendar, style, style), date, time, @"{1} {0}");
    NSString *skeleton = dateSkeletons[name];
    glue[name] = glued(patternFor(locale, [skeleton stringByAppendingString:@"jmm"]), patternFor(locale, skeleton),
                       shortTime, atTime[name]);
  }

  NSMutableDictionary *formats = [NSMutableDictionary dictionary];
  for (NSString *skeleton in request[@"skeletons"]) formats[skeleton] = patternFor(locale, skeleton);

  NSDateIntervalFormatter *interval = [[NSDateIntervalFormatter alloc] init];
  interval.locale = locale;
  interval.calendar = calendar;
  interval.timeZone = utc();
  NSMutableDictionary *samples = [NSMutableDictionary dictionary];
  NSDictionary<NSString *, NSArray<NSString *> *> *intervals = request[@"intervals"];
  NSNumber *afternoon = ends[@"B"];
  BOOL isMeridiem = afternoon != nil && [format(@"B", start) isEqualToString:format(@"a", start)] &&
                    [format(@"B", sample(afternoon)) isEqualToString:format(@"a", sample(afternoon))];
  for (NSString *skeleton in intervals) {
    NSString *template = skeletonOf(formats[skeleton] ?: patternFor(locale, skeleton));
    interval.dateTemplate = isMeridiem ? [template stringByReplacingOccurrencesOfString:@"B" withString:@"a"] : template;
    NSMutableDictionary *fields = [NSMutableDictionary dictionary];
    for (NSString *field in intervals[skeleton]) {
      NSNumber *end = ends[field];
      if (end != nil) fields[field] = [interval stringFromDate:start toDate:sample(end)] ?: @"";
    }
    samples[skeleton] = fields;
    if (formats[skeleton] == nil) formats[skeleton] = patternFor(locale, skeleton);
  }

  interval.dateTemplate = @"Hms";
  NSDate *later = [start dateByAddingTimeInterval:12];
  NSString *seconds = patternFor(locale, @"Hms");
  NSString *range = [interval stringFromDate:start toDate:later] ?: @"";
  NSString *from = format(seconds, start);
  NSString *to = format(seconds, later);
  NSString *fallback = @"{0} – {1}";
  NSRange fromRange = [range rangeOfString:from];
  NSRange toRange = [range rangeOfString:to options:NSBackwardsSearch];
  if (fromRange.location != NSNotFound && toRange.location != NSNotFound && fromRange.location < toRange.location) {
    NSMutableString *out = [range mutableCopy];
    [out replaceCharactersInRange:toRange withString:@"{1}"];
    [out replaceCharactersInRange:fromRange withString:@"{0}"];
    fallback = out;
  }

  NSString *gmt = @"GMT{0}";
  NSString *hourFormat = @"+HH:mm;-HH:mm";
  NSDateFormatter *zoned = formatterFor(locale, calendar, @"ZZZZ");
  zoned.timeZone = utc();
  NSString *zero = [zoned stringFromDate:start] ?: @"GMT";
  zoned.timeZone = [NSTimeZone timeZoneForSecondsFromGMT:3 * 3600 + 7 * 60];
  NSString *ahead = [zoned stringFromDate:start] ?: @"";
  zoned.timeZone = [NSTimeZone timeZoneForSecondsFromGMT:-(5 * 3600 + 48 * 60)];
  NSString *behind = [zoned stringFromDate:start] ?: @"";
  if ([ahead hasPrefix:zero] && [behind hasPrefix:zero]) {
    gmt = [zero stringByAppendingString:@"{0}"];
    hourFormat = [NSString stringWithFormat:@"%@;%@", offsetPattern([ahead substringFromIndex:zero.length], digits, @"03", @"07"),
                                            offsetPattern([behind substringFromIndex:zero.length], digits, @"05", @"48")];
  }

  NSMutableDictionary *extra = [NSMutableDictionary dictionary];
  if (![calendar.calendarIdentifier isEqualToString:NSCalendarIdentifierGregorian]) {
    NSMutableSet<NSString *> *tokens = [NSMutableSet set];
    NSRegularExpression *days = [NSRegularExpression regularExpressionWithPattern:@"'[^']*'|d+" options:0 error:nil];
    NSArray<NSString *> *patterns = [formats.allValues arrayByAddingObjectsFromArray:dateStyles.allValues];
    for (NSString *pattern in patterns)
      for (NSTextCheckingResult *match in [days matchesInString:pattern options:0 range:NSMakeRange(0, pattern.length)]) {
        NSString *token = [pattern substringWithRange:match.range];
        if (![token hasPrefix:@"'"]) [tokens addObject:token];
      }
    NSRange month = [calendar rangeOfUnit:NSCalendarUnitDay inUnit:NSCalendarUnitMonth forDate:start];
    NSDate *first = [calendar dateByAddingUnit:NSCalendarUnitDay value:1 - [calendar component:NSCalendarUnitDay fromDate:start]
                                         toDate:start
                                        options:0]
                          ?: start;
    NSMutableDictionary *names = [NSMutableDictionary dictionary];
    for (NSString *token in tokens) {
      NSMutableArray<NSString *> *values = [NSMutableArray array];
      for (NSUInteger day = 0; day < month.length; day++)
        [values addObject:format(token, [calendar dateByAddingUnit:NSCalendarUnitDay value:(NSInteger)day toDate:first options:0])];
      names[token] = values;
    }
    extra[@"days"] = names;
  }
  if ([calendar.calendarIdentifier isEqualToString:NSCalendarIdentifierHebrew]) {
    NSDate *adar = dateAt(@1710460800000);
    extra[@"adarII"] = @{
      @"format" : @[ format(@"MMMMM", adar), format(@"MMM", adar), format(@"MMMM", adar) ],
      @"standalone" : @[ format(@"LLLLL", adar), format(@"LLL", adar), format(@"LLLL", adar) ],
    };
  }
  if (isCyclic(calendar)) {
    NSInteger era = [calendar component:NSCalendarUnitEra fromDate:start];
    NSMutableArray<NSString *> *yearNames = [NSMutableArray array];
    for (NSInteger year = 1; year <= 60; year++) {
      NSDateComponents *parts = [[NSDateComponents alloc] init];
      parts.era = era;
      parts.year = year;
      parts.month = 6;
      parts.day = 1;
      NSDate *date = [calendar dateFromComponents:parts];
      [yearNames addObject:date == nil ? @"" : format(@"U", date)];
    }
    extra[@"yearNames"] = yearNames;
    NSDate *cursor = start;
    for (NSInteger step = 0; step < 60 && extra[@"leap"] == nil && cursor != nil; step++) {
      NSDateComponents *parts = [calendar components:NSCalendarUnitMonth fromDate:cursor];
      if (parts.isLeapMonth)
        extra[@"leap"] = @{
          @"month" : @(parts.month - 1),
          @"format" : @[ format(@"MMMMM", cursor), format(@"MMM", cursor), format(@"MMMM", cursor) ],
          @"standalone" : @[ format(@"LLLLL", cursor), format(@"LLL", cursor), format(@"LLLL", cursor) ],
          @"numeric" : format(@"M", cursor),
        };
      cursor = [calendar dateByAddingUnit:NSCalendarUnitMonth value:1 toDate:cursor options:0];
    }
  }

  NSMutableDictionary *facts = [extra mutableCopy];
  [facts addEntriesFromDictionary:@{
    @"calendar" : [NSLocale localeWithLocaleIdentifier:[NSLocale canonicalLocaleIdentifierFromString:tag]].calendarIdentifier,
    @"dates" : dates,
    @"nu" : numberingSystemFor(digits.firstObject ?: @"0"),
    @"digits" : digits,
    @"hourCycle" : hourCycleOf(patternFor(locale, @"j"), @"h23"),
    @"hourCycle12" : hourCycleOf(patternFor(locale, @"hm"), @"h12"),
    @"hourCycle24" : hourCycleOf(patternFor(locale, @"Hm"), @"h23"),
    @"am" : symbols.AMSymbol ?: @"AM",
    @"pm" : symbols.PMSymbol ?: @"PM",
    @"periods" : @[ periods[0], periods[1], periods[2] ],
    @"months" : @[ symbols.veryShortMonthSymbols, symbols.shortMonthSymbols, symbols.monthSymbols ],
    @"standaloneMonths" :
        @[ symbols.veryShortStandaloneMonthSymbols, symbols.shortStandaloneMonthSymbols, symbols.standaloneMonthSymbols ],
    @"weekdays" : @[ symbols.veryShortWeekdaySymbols, symbols.shortWeekdaySymbols, symbols.weekdaySymbols ],
    @"standaloneWeekdays" : @[
      symbols.veryShortStandaloneWeekdaySymbols, symbols.shortStandaloneWeekdaySymbols, symbols.standaloneWeekdaySymbols
    ],
    @"eras" : @[ eras(@"GGGGG"), eras(@"G"), eras(@"GGGG") ],
    @"dateStyles" : dateStyles,
    @"timeStyles" : timeStyles,
    @"glue" : glue,
    @"atTime" : atTime,
    @"formats" : formats,
    @"intervalSamples" : samples,
    @"fallback" : fallback,
    @"gmt" : gmt,
    @"gmtZero" : zero,
    @"hourFormat" : hourFormat,
  }];
  return facts;
}

static NSDictionary *_Nullable zoneFacts(NSLocale *locale, NSDictionary *request) {
  NSString *name = request[@"zone"] ?: @"";
  NSSet<NSString *> *universal = [NSSet setWithArray:@[ @"UTC", @"UCT", @"Etc/UCT", @"Etc/Universal", @"Etc/Zulu", @"Universal", @"Zulu" ]];
  NSTimeZone *zone = [NSTimeZone timeZoneWithName:[universal containsObject:name] ? @"Etc/UTC" : name];
  if (zone == nil) return nil;
  NSCalendar *calendar = calendarFor(locale);
  NSDate *winter = [NSDate dateWithTimeIntervalSince1970:1768478400];
  NSDate *summer = [NSDate dateWithTimeIntervalSince1970:1784116800];
  NSDate *standard = [zone isDaylightSavingTimeForDate:winter] ? summer : winter;
  NSDate *daylight = [zone isDaylightSavingTimeForDate:winter] ? winter : summer;
  if (![zone isDaylightSavingTimeForDate:daylight]) daylight = standard;
  NSString *(^format)(NSString *, NSDate *) = ^(NSString *pattern, NSDate *date) {
    NSDateFormatter *formatter = formatterFor(locale, calendar, pattern);
    formatter.timeZone = zone;
    return [formatter stringFromDate:date] ?: @"";
  };
  NSMutableDictionary *names = [@{@"long" : @[ format(@"zzzz", standard), format(@"zzzz", daylight) ]} mutableCopy];
  NSString *shortGMT = format(@"O", standard);
  NSString *longGMT = format(@"OOOO", standard);
  NSString *longGeneric = format(@"vvvv", standard);
  NSString *shortGeneric = format(@"v", standard);
  NSString *shortStandard = format(@"z", standard);
  if (![longGeneric isEqualToString:longGMT]) names[@"longGeneric"] = longGeneric;
  if (![shortGeneric isEqualToString:shortGMT]) names[@"shortGeneric"] = shortGeneric;
  if (![shortStandard isEqualToString:shortGMT]) names[@"short"] = @[ shortStandard, format(@"z", daylight) ];
  return names;
}

static NSURL *cacheFile(NSString *kind, NSString *tag, NSString *request) {
  NSURL *caches = [NSFileManager.defaultManager URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject;
  NSDate *installed = [NSFileManager.defaultManager attributesOfItemAtPath:NSBundle.mainBundle.executablePath error:nil].fileModificationDate;
  NSOperatingSystemVersion system = NSProcessInfo.processInfo.operatingSystemVersion;
  NSString *version = [NSString stringWithFormat:@"%ld.%ld.%ld-%.0f", (long)system.majorVersion, (long)system.minorVersion,
                                                 (long)system.patchVersion, installed.timeIntervalSince1970];
  NSURL *directory = [[caches URLByAppendingPathComponent:@"nativium-intl"] URLByAppendingPathComponent:version];
  uint64_t hash = 5381;
  for (NSUInteger index = 0; index < request.length; index++) hash = hash * 33 + [request characterAtIndex:index];
  NSString *name = [NSString stringWithFormat:@"%@-%@-%016llx.json", kind, tag, hash];
  return [directory URLByAppendingPathComponent:name];
}

static SNIntlFacts hostedFacts;
static NSString *gapPath;
static NSData *gapData;
static NSDictionary<NSString *, NSArray<NSNumber *> *> *gapIndex;

static NSString *gapTable(NSString *tag) {
  if (gapData == nil && gapPath != nil) {
    NSData *data = [NSData dataWithContentsOfFile:gapPath options:NSDataReadingMappedIfSafe error:nil];
    uint32_t size = 0;
    if (data.length >= sizeof size) [data getBytes:&size length:sizeof size];
    NSDictionary *index =
      data.length >= sizeof size + size
        ? [NSJSONSerialization JSONObjectWithData:[data subdataWithRange:NSMakeRange(sizeof size, size)] options:0 error:nil]
        : nil;
    if ([index isKindOfClass:NSDictionary.class]) {
      gapData = [data subdataWithRange:NSMakeRange(sizeof size + size, data.length - sizeof size - size)];
      gapIndex = index;
    }
  }
  NSArray<NSNumber *> *entry = gapIndex[tag];
  if (entry.count != 3) return @"";
  NSUInteger offset = entry[0].unsignedIntegerValue, length = entry[1].unsignedIntegerValue, size = entry[2].unsignedIntegerValue;
  if (offset + length > gapData.length) return @"";
  NSMutableData *out = [NSMutableData dataWithLength:size];
  size_t decoded = compression_decode_buffer(out.mutableBytes, size, (const uint8_t *)gapData.bytes + offset, length, NULL, COMPRESSION_ZLIB);
  if (decoded != size) return @"";
  return [[NSString alloc] initWithData:out encoding:NSUTF8StringEncoding] ?: @"";
}

@implementation SNIntlData

+ (NSString *)gapPack {
  return gapPath;
}

+ (void)setGapPack:(NSString *)path {
  @synchronized(self) {
    if (path == gapPath || [path isEqualToString:gapPath]) return;
    gapPath = [path copy];
    gapData = nil;
    gapIndex = nil;
  }
}

+ (SNIntlFacts)facts {
  return hostedFacts;
}

+ (void)setFacts:(SNIntlFacts)facts {
  @synchronized(self) {
    hostedFacts = [facts copy];
  }
}

+ (NSString *)dataForKind:(NSString *)kind locale:(NSString *)tag request:(NSString *)request {
  @synchronized(self) {
    if ([kind isEqualToString:@"gap"]) return gapTable(tag);
    NSString *icu = SNIntlICUData(kind, tag, request);
    if (icu != nil) return icu;
    NSSet<NSString *> *hosted = [NSSet setWithArray:@[ @"ListFormat", @"RelativeTimeFormat", @"NumberFormat", @"currency", @"unit", @"DisplayNames" ]];
    BOOL isCached = [@[ @"DateTimeFormat", @"ListFormat", @"RelativeTimeFormat", @"NumberFormat" ] containsObject:kind];
    NSURL *file = cacheFile(kind, tag, request);
    if (isCached) {
      NSString *cached = [NSString stringWithContentsOfURL:file encoding:NSUTF8StringEncoding error:nil];
      if (cached != nil) return cached;
    }
    NSDictionary *parsed = [NSJSONSerialization JSONObjectWithData:[request dataUsingEncoding:NSUTF8StringEncoding] options:0
                                                             error:nil];
    if (![parsed isKindOfClass:NSDictionary.class]) parsed = @{};
    NSString *calendarName = [parsed[@"calendar"] isKindOfClass:NSString.class] ? parsed[@"calendar"] : @"gregorian";
    if ([kind isEqualToString:@"zoneOffsets"]) return zoneOffsets(parsed[@"zone"]);
    if ([kind isEqualToString:@"calendarDate"]) {
      static NSMutableDictionary<NSString *, NSCalendar *> *calendars;
      if (calendars == nil) calendars = [NSMutableDictionary dictionary];
      NSCalendar *calendar = calendars[calendarName];
      if (calendar == nil) {
        calendar = [[NSCalendar alloc] initWithCalendarIdentifier:calendarName];
        if (calendar == nil) return @"";
        calendar.timeZone = utc();
        calendars[calendarName] = calendar;
      }
      return [NSString stringWithFormat:@"[%@]", [dateOf(calendar, dateAt(parsed[@"time"])) componentsJoinedByString:@","]];
    }
    NSData *data = nil;
    if ([hosted containsObject:kind]) {
      NSLocale *locale = localeFor(tag, nil);
      NSString *text = locale == nil || hostedFacts == nil ? nil : hostedFacts(kind, locale.localeIdentifier, parsed);
      data = [text dataUsingEncoding:NSUTF8StringEncoding];
    } else {
      NSLocale *locale = localeFor(tag, calendarName);
      if (locale == nil || ![locale.calendarIdentifier isEqualToString:calendarName] || calendarFor(locale) == nil) return @"";
      NSDictionary *facts = nil;
      if ([kind isEqualToString:@"DateTimeFormat"]) facts = dateFacts(locale, tag, parsed);
      else if ([kind isEqualToString:@"zone"]) facts = zoneFacts(locale, parsed);
      if (facts != nil) data = [NSJSONSerialization dataWithJSONObject:facts options:0 error:nil];
    }
    if (data == nil) return @"";
    if (isCached) {
      NSFileManager *files = NSFileManager.defaultManager;
      NSURL *directory = file.URLByDeletingLastPathComponent;
      if (![files fileExistsAtPath:directory.path]) [files removeItemAtURL:directory.URLByDeletingLastPathComponent error:nil];
      [files createDirectoryAtURL:directory withIntermediateDirectories:YES attributes:nil error:nil];
      [data writeToURL:file atomically:YES];
    }
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"";
  }
}

@end
