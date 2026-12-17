#import "SNIntlICU.h"

#import <unicode/utypes.h>

enum { LOCALE_CAPACITY = 512 };

typedef struct UCollator UCollator;
typedef struct UEnumeration UEnumeration;

typedef enum {
  UCOL_ALTERNATE_HANDLING = 1,
  UCOL_CASE_FIRST = 2,
  UCOL_CASE_LEVEL = 3,
  UCOL_NORMALIZATION_MODE = 4,
  UCOL_STRENGTH = 5,
  UCOL_NUMERIC_COLLATION = 7,
} UColAttribute;

typedef enum {
  UCOL_PRIMARY = 0,
  UCOL_SECONDARY = 1,
  UCOL_TERTIARY = 2,
  UCOL_OFF = 16,
  UCOL_ON = 17,
  UCOL_SHIFTED = 20,
  UCOL_NON_IGNORABLE = 21,
  UCOL_LOWER_FIRST = 24,
  UCOL_UPPER_FIRST = 25,
} UColAttributeValue;

int32_t ucol_countAvailable(void);
const char *ucol_getAvailable(int32_t index);
UCollator *ucol_open(const char *locale, UErrorCode *status);
void ucol_close(UCollator *collator);
void ucol_setAttribute(UCollator *collator, UColAttribute attribute, UColAttributeValue value, UErrorCode *status);
UColAttributeValue ucol_getAttribute(const UCollator *collator, UColAttribute attribute, UErrorCode *status);
int32_t ucol_getSortKey(const UCollator *collator, const UChar *source, int32_t length, uint8_t *result, int32_t capacity);
UEnumeration *ucol_getKeywordValuesForLocale(const char *key, const char *locale, UBool commonlyUsed, UErrorCode *status);
const char *uenum_next(UEnumeration *enumeration, int32_t *length, UErrorCode *status);
void uenum_close(UEnumeration *enumeration);
int32_t uloc_countAvailable(void);
const char *uloc_getAvailable(int32_t index);
int32_t uloc_toLanguageTag(const char *locale, char *tag, int32_t capacity, UBool strict, UErrorCode *status);
int32_t uloc_forLanguageTag(const char *tag, char *locale, int32_t capacity, int32_t *parsed, UErrorCode *status);
const char *uloc_toUnicodeLocaleType(const char *keyword, const char *value);
const char *uloc_toLegacyType(const char *keyword, const char *value);

typedef struct UPluralRules UPluralRules;
typedef struct UNumberFormatter UNumberFormatter;
typedef struct UFormattedNumber UFormattedNumber;

typedef enum {
  UPLURAL_TYPE_CARDINAL = 0,
  UPLURAL_TYPE_ORDINAL = 1,
} UPluralType;

UPluralRules *uplrules_openForType(const char *locale, UPluralType type, UErrorCode *status);
UEnumeration *uplrules_getKeywords(const UPluralRules *rules, UErrorCode *status);
int32_t uplrules_selectFormatted(const UPluralRules *rules, const UFormattedNumber *number, UChar *keyword, int32_t capacity, UErrorCode *status);
UNumberFormatter *unumf_openForSkeletonAndLocale(const UChar *skeleton, int32_t length, const char *locale, UErrorCode *status);
UFormattedNumber *unumf_openResult(UErrorCode *status);
void unumf_formatDecimal(const UNumberFormatter *formatter, const char *value, int32_t length, UFormattedNumber *result, UErrorCode *status);

static NSMutableArray<NSValue *> *collators;
static NSMutableDictionary<NSString *, NSValue *> *pluralRules;
static NSMutableDictionary<NSString *, NSValue *> *pluralFormatters;
static UFormattedNumber *pluralNumber;
static NSMutableDictionary<NSString *, NSString *> *opened;

static NSString *availableLocales(int32_t (*countAvailable)(void), const char *(*getAvailable)(int32_t)) {
  NSMutableArray<NSString *> *tags = [NSMutableArray array];
  int32_t count = countAvailable();
  for (int32_t index = 0; index < count; index++) {
    char tag[LOCALE_CAPACITY];
    UErrorCode status = U_ZERO_ERROR;
    uloc_toLanguageTag(getAvailable(index), tag, sizeof tag, false, &status);
    if (U_SUCCESS(status)) [tags addObject:@(tag)];
  }
  NSData *data = [NSJSONSerialization dataWithJSONObject:tags options:0 error:nil];
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

static NSArray<NSString *> *collationTypes(const char *locale) {
  NSMutableArray<NSString *> *types = [NSMutableArray array];
  UErrorCode status = U_ZERO_ERROR;
  UEnumeration *values = ucol_getKeywordValuesForLocale("collation", locale, false, &status);
  if (U_FAILURE(status)) return types;
  for (;;) {
    const char *value = uenum_next(values, NULL, &status);
    if (value == NULL || U_FAILURE(status)) break;
    const char *type = uloc_toUnicodeLocaleType("collation", value);
    [types addObject:@(type ?: value)];
  }
  uenum_close(values);
  return types;
}

static NSString *_Nullable option(NSDictionary *options, NSString *name) {
  id value = options[name];
  return [value isKindOfClass:NSString.class] ? value : nil;
}

static NSString *_Nullable openCollator(NSString *tag, NSString *request) {
  NSDictionary *options = [NSJSONSerialization JSONObjectWithData:[request dataUsingEncoding:NSUTF8StringEncoding] options:0
                                                            error:nil];
  if (![options isKindOfClass:NSDictionary.class]) return nil;
  char base[LOCALE_CAPACITY];
  UErrorCode status = U_ZERO_ERROR;
  uloc_forLanguageTag(tag.UTF8String, base, sizeof base, NULL, &status);
  if (U_FAILURE(status)) return nil;
  NSMutableSet<NSString *> *supported = [NSMutableSet setWithArray:collationTypes(base)];
  [supported minusSet:[NSSet setWithArray:@[ @"standard", @"search" ]]];
  NSString *fromTag = option(options, @"co");
  if (![supported containsObject:fromTag]) fromTag = nil;
  NSString *fromOption = option(options, @"collation");
  if (![supported containsObject:fromOption]) fromOption = nil;
  NSString *collation = fromOption ?: fromTag;
  BOOL isSearch = [option(options, @"usage") isEqualToString:@"search"];
  NSString *type = isSearch ? @"search" : collation;
  NSString *locale = @(base);
  if (type != nil) {
    const char *legacy = uloc_toLegacyType("collation", type.UTF8String);
    locale = [NSString stringWithFormat:@"%s@collation=%s", base, legacy ?: type.UTF8String];
  }
  UCollator *collator = ucol_open(locale.UTF8String, &status);
  if (U_FAILURE(status)) return nil;
  NSString *sensitivity = option(options, @"sensitivity");
  UColAttributeValue strength = UCOL_TERTIARY;
  if ([sensitivity isEqualToString:@"base"] || [sensitivity isEqualToString:@"case"]) strength = UCOL_PRIMARY;
  else if ([sensitivity isEqualToString:@"accent"]) strength = UCOL_SECONDARY;
  ucol_setAttribute(collator, UCOL_STRENGTH, strength, &status);
  ucol_setAttribute(collator, UCOL_CASE_LEVEL, [sensitivity isEqualToString:@"case"] ? UCOL_ON : UCOL_OFF, &status);
  NSString *caseFirst = option(options, @"caseFirst");
  UColAttributeValue order = UCOL_OFF;
  if ([caseFirst isEqualToString:@"upper"]) order = UCOL_UPPER_FIRST;
  else if ([caseFirst isEqualToString:@"lower"]) order = UCOL_LOWER_FIRST;
  ucol_setAttribute(collator, UCOL_CASE_FIRST, order, &status);
  id ignorePunctuation = options[@"ignorePunctuation"];
  if ([ignorePunctuation isKindOfClass:NSNumber.class])
    ucol_setAttribute(collator, UCOL_ALTERNATE_HANDLING, [ignorePunctuation boolValue] ? UCOL_SHIFTED : UCOL_NON_IGNORABLE, &status);
  ucol_setAttribute(collator, UCOL_NUMERIC_COLLATION, [options[@"numeric"] boolValue] ? UCOL_ON : UCOL_OFF, &status);
  ucol_setAttribute(collator, UCOL_NORMALIZATION_MODE, UCOL_ON, &status);
  BOOL isShifted = ucol_getAttribute(collator, UCOL_ALTERNATE_HANDLING, &status) == UCOL_SHIFTED;
  if (U_FAILURE(status)) {
    ucol_close(collator);
    return nil;
  }
  [collators addObject:[NSValue valueWithPointer:collator]];
  BOOL isTagged = !isSearch && fromTag != nil && (fromOption == nil || [fromOption isEqualToString:fromTag]);
  NSDictionary *answer = @{
    @"id" : @(collators.count - 1),
    @"collation" : isSearch ? @"default" : (collation ?: @"default"),
    @"tagged" : isTagged ? (NSString *)fromTag : @"",
    @"caseFirst" : caseFirst ?: @"false",
    @"ignorePunctuation" : @(isShifted),
  };
  NSData *data = [NSJSONSerialization dataWithJSONObject:answer options:0 error:nil];
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

static NSString *sortKey(const UCollator *collator, NSString *text) {
  NSUInteger length = text.length;
  unichar *characters = malloc(MAX(length, 1) * sizeof(unichar));
  [text getCharacters:characters range:NSMakeRange(0, length)];
  uint8_t buffer[256];
  uint8_t *key = buffer;
  int32_t size = ucol_getSortKey(collator, characters, (int32_t)length, key, sizeof buffer);
  if (size > (int32_t)sizeof buffer) {
    key = malloc(size);
    size = ucol_getSortKey(collator, characters, (int32_t)length, key, size);
  }
  free(characters);
  unichar *out = malloc(MAX(size, 1) * sizeof(unichar));
  NSUInteger count = 0;
  for (int32_t index = 0; index < size; index++)
    if (key[index] != 0) out[count++] = key[index];
  if (key != buffer) free(key);
  return [[NSString alloc] initWithCharactersNoCopy:out length:count freeWhenDone:YES];
}

static void *_Nullable cached(NSMutableDictionary<NSString *, NSValue *> *cache, NSString *key, void *_Nullable (^open)(void)) {
  NSValue *value = cache[key];
  if (value == nil) {
    value = [NSValue valueWithPointer:open()];
    cache[key] = value;
  }
  return value.pointerValue;
}

static UPluralRules *_Nullable pluralRulesFor(NSString *tag, BOOL isOrdinal) {
  NSString *key = [NSString stringWithFormat:@"%@ %d", tag, isOrdinal];
  return cached(pluralRules, key, ^void *(void) {
    char locale[LOCALE_CAPACITY];
    UErrorCode status = U_ZERO_ERROR;
    uloc_forLanguageTag(tag.UTF8String, locale, sizeof locale, NULL, &status);
    UPluralRules *rules = uplrules_openForType(locale, isOrdinal ? UPLURAL_TYPE_ORDINAL : UPLURAL_TYPE_CARDINAL, &status);
    return U_SUCCESS(status) ? rules : NULL;
  });
}

static NSString *pluralKeywords(NSString *tag, NSString *type) {
  UPluralRules *rules = pluralRulesFor(tag, [type isEqualToString:@"o"]);
  if (rules == NULL) return @"";
  NSMutableArray<NSString *> *keywords = [NSMutableArray array];
  UErrorCode status = U_ZERO_ERROR;
  UEnumeration *values = uplrules_getKeywords(rules, &status);
  for (;;) {
    const char *value = U_SUCCESS(status) ? uenum_next(values, NULL, &status) : NULL;
    if (value == NULL) break;
    [keywords addObject:@(value)];
  }
  if (values != NULL) uenum_close(values);
  NSData *data = [NSJSONSerialization dataWithJSONObject:keywords options:0 error:nil];
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

static NSString *pluralCategory(NSString *tag, NSString *request) {
  NSArray<NSString *> *parts = [request componentsSeparatedByString:@" "];
  if (parts.count != 3) return @"";
  UPluralRules *rules = pluralRulesFor(tag, [parts[0] isEqualToString:@"o"]);
  NSString *value = parts[2];
  NSRange point = [value rangeOfString:@"."];
  NSUInteger digits = point.location == NSNotFound ? 0 : value.length - NSMaxRange(point);
  NSString *skeleton = [parts[1] integerValue] > 0 ? @"compact-short"
                       : digits == 0               ? @"precision-integer"
                                                   : [@"." stringByPaddingToLength:digits + 1 withString:@"0" startingAtIndex:0];
  UNumberFormatter *formatter = cached(pluralFormatters, [NSString stringWithFormat:@"%@ %@", tag, skeleton], ^void *(void) {
    char locale[LOCALE_CAPACITY];
    UErrorCode status = U_ZERO_ERROR;
    uloc_forLanguageTag(tag.UTF8String, locale, sizeof locale, NULL, &status);
    unichar wide[32];
    [skeleton getCharacters:wide range:NSMakeRange(0, MIN(skeleton.length, 32))];
    UNumberFormatter *opened = unumf_openForSkeletonAndLocale(wide, (int32_t)MIN(skeleton.length, 32), locale, &status);
    return U_SUCCESS(status) ? opened : NULL;
  });
  if (rules == NULL || formatter == NULL) return @"";
  UErrorCode status = U_ZERO_ERROR;
  if (pluralNumber == NULL) pluralNumber = unumf_openResult(&status);
  const char *decimal = value.UTF8String;
  unumf_formatDecimal(formatter, decimal, (int32_t)strlen(decimal), pluralNumber, &status);
  UChar keyword[16];
  int32_t length = uplrules_selectFormatted(rules, pluralNumber, keyword, 16, &status);
  if (U_FAILURE(status)) return @"";
  return [NSString stringWithCharacters:keyword length:(NSUInteger)length];
}

NSString *_Nullable SNIntlICUData(NSString *kind, NSString *tag, NSString *request) {
  if (collators == nil) {
    collators = [NSMutableArray array];
    opened = [NSMutableDictionary dictionary];
    pluralRules = [NSMutableDictionary dictionary];
    pluralFormatters = [NSMutableDictionary dictionary];
  }
  if ([kind isEqualToString:@"pluralKeywords"]) return pluralKeywords(tag, request);
  if ([kind isEqualToString:@"plural"]) return pluralCategory(tag, request);
  if ([kind isEqualToString:@"collatorLocales"]) return availableLocales(ucol_countAvailable, ucol_getAvailable);
  if ([kind isEqualToString:@"locales"]) return availableLocales(uloc_countAvailable, uloc_getAvailable);
  if ([kind isEqualToString:@"collator"]) {
    NSString *key = [NSString stringWithFormat:@"%@ %@", tag, request];
    NSString *answer = opened[key];
    if (answer == nil) {
      answer = openCollator(tag, request) ?: @"";
      opened[key] = answer;
    }
    return answer;
  }
  if ([kind isEqualToString:@"collationKey"]) {
    NSInteger index = tag.integerValue;
    if (index < 0 || index >= (NSInteger)collators.count || tag.length == 0) return @"";
    return sortKey(collators[index].pointerValue, request);
  }
  return nil;
}
