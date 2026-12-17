const DEFAULT_PREFIX: usize = 2;
const DEFAULT_SUFFIX: usize = 2;
const DEFAULT_WORD: usize = 5;

#[cfg_attr(
    not(any(target_vendor = "apple", target_os = "android")),
    allow(dead_code)
)]
struct Limits {
    word: usize,
    prefix: usize,
    suffix: usize,
}

impl Limits {
    fn new([word, before, after]: [u8; 3]) -> Self {
        let (prefix, suffix) = if before != 0 {
            (
                usize::from(before),
                if after != 0 {
                    usize::from(after)
                } else {
                    usize::from(before)
                },
            )
        } else {
            (
                DEFAULT_PREFIX,
                if after != 0 {
                    usize::from(after)
                } else {
                    DEFAULT_SUFFIX
                },
            )
        };
        let word = if word != 0 {
            usize::from(word)
        } else {
            DEFAULT_WORD
        };
        Self {
            word: word.max(prefix + suffix),
            prefix,
            suffix,
        }
    }
}

#[cfg_attr(
    not(any(target_vendor = "apple", target_os = "android")),
    allow(dead_code)
)]
fn should_hyphenate(word: &[u16], limits: &Limits, locale: &str) -> bool {
    if word.len() < limits.word {
        return false;
    }
    let capitalized = char::decode_utf16(word.iter().copied())
        .next()
        .and_then(Result::ok)
        .is_some_and(char::is_uppercase);
    !capitalized
        || !locale
            .get(..2)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("en"))
}

pub(super) fn locations(word: &str, locale: Option<&str>, limits: [u8; 3]) -> Vec<usize> {
    let Some(locale) = locale.filter(|locale| !locale.is_empty()) else {
        return Vec::new();
    };
    let units: Vec<u16> = word.encode_utf16().collect();
    let limits = Limits::new(limits);
    let found = platform::locations(&units, locale, &limits);
    let mut bytes = Vec::with_capacity(found.len());
    let mut unit = 0;
    let mut byte = 0;
    let mut chars = word.chars();
    for location in found.into_iter().rev() {
        while unit < location {
            let Some(ch) = chars.next() else {
                break;
            };
            unit += ch.len_utf16();
            byte += ch.len_utf8();
        }
        if unit == location {
            bytes.push(byte);
        }
    }
    bytes
}

#[cfg(target_vendor = "apple")]
mod platform {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::ffi::c_void;

    use super::{Limits, should_hyphenate};

    type CFIndex = isize;
    const NOT_FOUND: CFIndex = -1;

    #[repr(C)]
    struct CFRange {
        location: CFIndex,
        length: CFIndex,
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFStringCreateWithCharacters(
            allocator: *const c_void,
            characters: *const u16,
            length: CFIndex,
        ) -> *const c_void;
        fn CFLocaleCreate(allocator: *const c_void, identifier: *const c_void) -> *const c_void;
        fn CFStringIsHyphenationAvailableForLocale(locale: *const c_void) -> u8;
        fn CFStringGetHyphenationLocationBeforeIndex(
            string: *const c_void,
            location: CFIndex,
            limit: CFRange,
            options: usize,
            locale: *const c_void,
            character: *mut u32,
        ) -> CFIndex;
        fn CFRelease(object: *const c_void);
    }

    thread_local! {
        static LOCALES: RefCell<HashMap<String, usize>> = RefCell::new(HashMap::new());
    }

    fn locale_for(identifier: &str) -> Option<*const c_void> {
        LOCALES.with_borrow_mut(|locales| {
            let locale = *locales.entry(identifier.to_owned()).or_insert_with(|| {
                let units: Vec<u16> = identifier.encode_utf16().collect();
                unsafe {
                    let name = CFStringCreateWithCharacters(
                        std::ptr::null(),
                        units.as_ptr(),
                        units.len() as CFIndex,
                    );
                    if name.is_null() {
                        return 0;
                    }
                    let locale = CFLocaleCreate(std::ptr::null(), name);
                    CFRelease(name);
                    if locale.is_null() {
                        return 0;
                    }
                    if CFStringIsHyphenationAvailableForLocale(locale) == 0 {
                        CFRelease(locale);
                        return 0;
                    }
                    locale as usize
                }
            });
            (locale != 0).then_some(locale as *const c_void)
        })
    }

    pub(super) fn locations(word: &[u16], identifier: &str, limits: &Limits) -> Vec<usize> {
        if !should_hyphenate(word, limits, identifier) {
            return Vec::new();
        }
        let Some(locale) = locale_for(identifier) else {
            return Vec::new();
        };
        let length = word.len() as CFIndex;
        let string =
            unsafe { CFStringCreateWithCharacters(std::ptr::null(), word.as_ptr(), length) };
        if string.is_null() {
            return Vec::new();
        }
        let mut found = Vec::new();
        let mut before = word.len() - limits.suffix + 1;
        loop {
            let result = unsafe {
                CFStringGetHyphenationLocationBeforeIndex(
                    string,
                    before as CFIndex,
                    CFRange {
                        location: 0,
                        length,
                    },
                    0,
                    locale,
                    std::ptr::null_mut(),
                )
            };
            if result == NOT_FOUND || result < limits.prefix as CFIndex {
                break;
            }
            found.push(result as usize);
            before = result as usize;
        }
        unsafe { CFRelease(string) };
        found
    }
}

#[cfg(target_os = "android")]
mod platform {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::rc::Rc;

    use super::{Limits, should_hyphenate};

    const MIN_PREFIX: usize = 2;
    const MIN_SUFFIX: usize = 3;
    const MAX_SIZE: usize = 64;

    const FALLBACKS: [(&str, &str, &str); 30] = [
        ("en-as", "en-us", ""),
        ("en-gu", "en-us", ""),
        ("en-mh", "en-us", ""),
        ("en-mp", "en-us", ""),
        ("en-pr", "en-us", ""),
        ("en-um", "en-us", ""),
        ("en-vi", "en-us", ""),
        ("en", "en-gb", "en-us"),
        ("de", "de-1996", ""),
        ("de-li-1901", "de-ch-1901", ""),
        ("no", "nb", ""),
        ("mn", "mn-cyrl", ""),
        ("am", "und-ethi", ""),
        ("byn", "und-ethi", ""),
        ("gez", "und-ethi", ""),
        ("ti", "und-ethi", ""),
        ("wal", "und-ethi", ""),
        ("und-beng", "bn", ""),
        ("und-deva", "hi", ""),
        ("und-gujr", "gu", ""),
        ("und-guru", "pa", ""),
        ("und-knda", "kn", ""),
        ("und-mlym", "ml", ""),
        ("und-orya", "or", ""),
        ("und-taml", "ta", ""),
        ("und-telu", "te", ""),
        ("de-1901", "de-1901", ""),
        ("de-1996", "de-1996", ""),
        ("de-ch-1901", "de-ch-1901", ""),
        ("en-gb", "en-gb", ""),
    ];

    thread_local! {
        static DICTIONARIES: RefCell<HashMap<String, Option<Rc<[u8]>>>> = RefCell::new(HashMap::new());
    }

    fn map_locale(locale: &str) -> String {
        let locale = locale.to_ascii_lowercase();
        let mut mapped = locale.as_str();
        loop {
            if let Some((_, fallback, exact)) =
                FALLBACKS.iter().find(|(known, ..)| *known == mapped)
            {
                return if !exact.is_empty() && mapped == locale {
                    (*exact).to_owned()
                } else {
                    (*fallback).to_owned()
                };
            }
            match mapped.rfind('-') {
                Some(index) if index > 0 => mapped = &mapped[..index],
                _ => return mapped.to_owned(),
            }
        }
    }

    fn dictionary(locale: &str) -> Option<Rc<[u8]>> {
        let mapped = map_locale(locale);
        DICTIONARIES.with_borrow_mut(|dictionaries| {
            dictionaries
                .entry(mapped.clone())
                .or_insert_with(|| {
                    std::fs::read(format!("/system/usr/hyphen-data/hyph-{mapped}.hyb"))
                        .ok()
                        .map(Rc::from)
                })
                .clone()
        })
    }

    fn word32(data: &[u8], offset: usize) -> Option<u32> {
        data.get(offset..offset + 4)
            .map(|bytes| u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
    }

    fn codes(data: &[u8], word: &[u16]) -> Option<Vec<u16>> {
        let alphabet = word32(data, 8)? as usize;
        let mut codes = vec![0u16; word.len() + 2];
        match word32(data, alphabet)? {
            0 => {
                let min = word32(data, alphabet + 4)?;
                let max = word32(data, alphabet + 8)?;
                for (slot, &unit) in codes[1..].iter_mut().zip(word) {
                    let unit = u32::from(unit);
                    if unit < min || unit >= max {
                        return None;
                    }
                    let code = *data.get(alphabet + 12 + (unit - min) as usize)?;
                    if code == 0 {
                        return None;
                    }
                    *slot = u16::from(code);
                }
            }
            1 => {
                let count = word32(data, alphabet + 4)? as usize;
                let entry = |index: usize| word32(data, alphabet + 8 + index * 4);
                for (slot, &unit) in codes[1..].iter_mut().zip(word) {
                    let key = u32::from(unit) << 11;
                    let (mut low, mut high) = (0, count);
                    while low < high {
                        let middle = (low + high) / 2;
                        if entry(middle)? < key {
                            low = middle + 1;
                        } else {
                            high = middle;
                        }
                    }
                    let found = entry(low).filter(|_| low < count)?;
                    if found >> 11 != u32::from(unit) {
                        return None;
                    }
                    *slot = (found & 0x7ff) as u16;
                }
            }
            _ => return None,
        }
        Some(codes)
    }

    fn hyphenate(data: &[u8], word: &[u16]) -> Vec<u8> {
        let mut result = vec![0u8; word.len()];
        if word.len() >= MIN_PREFIX + MIN_SUFFIX
            && word.len() + 2 <= MAX_SIZE
            && let Some(codes) = codes(data, word)
            && from_codes(data, &codes, &mut result).is_some()
        {
            return result;
        }
        for (slot, pair) in result.iter_mut().skip(1).zip(word.windows(2)) {
            *slot = u8::from(pair[0] == 0xad);
        }
        result
    }

    fn from_codes(data: &[u8], codes: &[u16], result: &mut [u8]) -> Option<()> {
        let trie = word32(data, 12)? as usize;
        let pattern = word32(data, 16)? as usize;
        let char_mask = word32(data, trie + 4)?;
        let link_shift = word32(data, trie + 8)?;
        let link_mask = word32(data, trie + 12)?;
        let pattern_shift = word32(data, trie + 16)?;
        let pattern_offset = word32(data, pattern + 8)? as usize;
        let trie_entry = |index: usize| word32(data, trie + 24 + index * 4);
        let pattern_entry = |index: usize| word32(data, pattern + 16 + index * 4);
        let len = codes.len();
        let max_offset = len - MIN_SUFFIX - 1;
        for i in 0..len - 1 {
            let mut node = 0usize;
            for (j, &code) in codes.iter().enumerate().skip(i) {
                let entry = trie_entry(node + usize::from(code))?;
                if entry & char_mask != u32::from(code) {
                    break;
                }
                node = ((entry & link_mask) >> link_shift) as usize;
                let index = trie_entry(node)? >> pattern_shift;
                if index == 0 {
                    continue;
                }
                let entry = pattern_entry(index as usize)?;
                let pattern_len = (entry >> 26) as usize;
                let shift = ((entry >> 20) & 0x3f) as usize;
                let buffer = pattern + pattern_offset + (entry & 0xfffff) as usize;
                let offset = (j + 1) as isize - (pattern_len + shift) as isize;
                let start = (MIN_PREFIX as isize - offset).max(0) as usize;
                let end = (pattern_len as isize).min(max_offset as isize - offset);
                for k in start..end.max(0) as usize {
                    let at = (offset + k as isize) as usize;
                    result[at] = result[at].max(*data.get(buffer + k)?);
                }
            }
        }
        for slot in result.iter_mut().take(max_offset).skip(MIN_PREFIX) {
            *slot &= 1;
        }
        Some(())
    }

    fn skip_leading(ch: char) -> bool {
        use unicode_linebreak::{BreakClass, break_property};
        ch.is_whitespace()
            || matches!(
                break_property(ch as u32),
                BreakClass::OpenPunctuation | BreakClass::Quotation
            )
    }

    fn skip_trailing(ch: char) -> bool {
        ch.is_whitespace()
            || ch.is_control()
            || matches!(
                ch,
                '!'..='#'
                    | '%'..='*'
                    | ','..='/'
                    | ':'
                    | ';'
                    | '?'
                    | '@'
                    | '['..=']'
                    | '_'
                    | '{'
                    | '}'
                    | '\u{a1}'
                    | '\u{a7}'
                    | '\u{ab}'
                    | '\u{b6}'
                    | '\u{b7}'
                    | '\u{bb}'
                    | '\u{bf}'
                    | '\u{2010}'..='\u{2027}'
                    | '\u{2030}'..='\u{2043}'
                    | '\u{2045}'..='\u{2051}'
                    | '\u{2053}'..='\u{205e}'
                    | '\u{3001}'..='\u{3003}'
                    | '\u{3008}'..='\u{3011}'
                    | '\u{3014}'..='\u{301f}'
            )
    }

    pub(super) fn locations(word: &[u16], locale: &str, limits: &Limits) -> Vec<usize> {
        let Some(data) = dictionary(locale) else {
            return Vec::new();
        };
        let chars: Vec<char> = char::decode_utf16(word.iter().copied())
            .map(|ch| ch.unwrap_or('\u{fffd}'))
            .collect();
        let leading = chars.iter().take_while(|&&ch| skip_leading(ch)).count();
        let trailing = chars[leading..]
            .iter()
            .rev()
            .take_while(|&&ch| skip_trailing(ch))
            .count();
        let lead_units: usize = chars[..leading].iter().map(|ch| ch.len_utf16()).sum();
        let trail_units: usize = chars[chars.len() - trailing..]
            .iter()
            .map(|ch| ch.len_utf16())
            .sum();
        let core = &word[lead_units..word.len() - trail_units];
        if !should_hyphenate(core, limits, locale) {
            return Vec::new();
        }
        let result = hyphenate(&data, core);
        (limits.prefix..=core.len() - limits.suffix)
            .rev()
            .filter(|&index| result.get(index).is_some_and(|&value| value != 0))
            .map(|index| index + lead_units)
            .collect()
    }
}

#[cfg(not(any(target_vendor = "apple", target_os = "android")))]
mod platform {
    use super::Limits;

    pub(super) fn locations(_: &[u16], _: &str, _: &Limits) -> Vec<usize> {
        Vec::new()
    }
}
