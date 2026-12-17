use crate::values::Rgba;
use std::cell::Cell;
use std::sync::RwLock;

thread_local! {
    static IOS: Cell<bool> = const { Cell::new(false) };
    static MORE_CONTRAST: Cell<bool> = const { Cell::new(false) };
    static CATEGORY: Cell<usize> = const { Cell::new(LARGE) };
}

const LARGE: usize = 3;

const SCALES: [f32; 12] = [
    0.863_333, 0.91, 0.953_333, 1.0, 1.09, 1.183_333, 1.316_667, 1.546_667, 1.816_667, 2.183_333,
    2.546_667, 2.816_667,
];

static HOST_COLORS: RwLock<Vec<(&str, [u32; 4])>> = RwLock::new(Vec::new());

const COLORS: [(&str, [u32; 4]); 37] = [
    (
        "-apple-system-header-text",
        [0x000000ff, 0xffffffff, 0x000000ff, 0xffffffff],
    ),
    (
        "-apple-system-text-background",
        [0xffffffff, 0x000000ff, 0xffffffff, 0x000000ff],
    ),
    (
        "-apple-system-control-background",
        [0xffffffff, 0x000000ff, 0xffffffff, 0x000000ff],
    ),
    (
        "-apple-system-placeholder-text",
        [0x3c3c434c, 0xebebf54c, 0x3c3c43b2, 0xebebf58c],
    ),
    (
        "-apple-system-label",
        [0x000000ff, 0xffffffff, 0x000000ff, 0xffffffff],
    ),
    (
        "-apple-system-secondary-label",
        [0x3c3c4399, 0xebebf599, 0x3c3c43cc, 0xebebf5b2],
    ),
    (
        "-apple-system-tertiary-label",
        [0x3c3c434c, 0xebebf54c, 0x3c3c43b2, 0xebebf58c],
    ),
    (
        "-apple-system-quaternary-label",
        [0x3c3c432d, 0xebebf528, 0x3c3c438c, 0xebebf566],
    ),
    (
        "-apple-system-grid",
        [0x3c3c431f, 0x54545880, 0x3c3c431f, 0x54545880],
    ),
    (
        "-apple-system-separator",
        [0x3c3c431f, 0x54545880, 0x3c3c431f, 0x54545880],
    ),
    (
        "-apple-system-container-border",
        [0x3c3c431f, 0x54545880, 0x3c3c431f, 0x54545880],
    ),
    (
        "-apple-system-background",
        [0xffffffff, 0x000000ff, 0xffffffff, 0x000000ff],
    ),
    (
        "-apple-system-secondary-background",
        [0xf2f2f7ff, 0x1c1c1eff, 0xebebf0ff, 0x242426ff],
    ),
    (
        "-apple-system-tertiary-background",
        [0xffffffff, 0x2c2c2eff, 0xffffffff, 0x363638ff],
    ),
    (
        "-apple-system-grouped-background",
        [0xf2f2f7ff, 0x000000ff, 0xebebf0ff, 0x000000ff],
    ),
    (
        "-apple-system-secondary-grouped-background",
        [0xffffffff, 0x1c1c1eff, 0xffffffff, 0x242426ff],
    ),
    (
        "-apple-system-tertiary-grouped-background",
        [0xf2f2f7ff, 0x2c2c2eff, 0xebebf0ff, 0x363638ff],
    ),
    (
        "-apple-system-selected-content-background",
        [0xd1d1d6ff, 0x3a3a3cff, 0xbcbcc0ff, 0x444446ff],
    ),
    (
        "-apple-system-unemphasized-selected-content-background",
        [0xd1d1d6ff, 0x3a3a3cff, 0xbcbcc0ff, 0x444446ff],
    ),
    (
        "-apple-system-blue",
        [0x0088ffff, 0x0091ffff, 0x1e6ef4ff, 0x5cb8ffff],
    ),
    (
        "-apple-system-brown",
        [0xac7f5eff, 0xb78a66ff, 0x956d51ff, 0xdba679ff],
    ),
    (
        "-apple-system-gray",
        [0x8e8e93ff, 0x8e8e93ff, 0x6c6c70ff, 0xaeaeb2ff],
    ),
    (
        "-apple-system-green",
        [0x34c759ff, 0x30d158ff, 0x008932ff, 0x4ad968ff],
    ),
    (
        "-apple-system-orange",
        [0xff8d28ff, 0xff9230ff, 0xc55300ff, 0xffa056ff],
    ),
    (
        "-apple-system-pink",
        [0xff2d55ff, 0xff375fff, 0xe7124dff, 0xff8ac4ff],
    ),
    (
        "-apple-system-purple",
        [0xcb30e0ff, 0xdb34f2ff, 0xb02fc2ff, 0xea8dffff],
    ),
    (
        "-apple-system-red",
        [0xff383cff, 0xff4245ff, 0xe9152dff, 0xff6165ff],
    ),
    (
        "-apple-system-yellow",
        [0xffcc00ff, 0xffd600ff, 0xa16a00ff, 0xfedf43ff],
    ),
    (
        "-apple-system-app-highlight-background",
        [0x00000000, 0x00000000, 0x00000000, 0x00000000],
    ),
    (
        "-apple-system-indigo",
        [0x6155f5ff, 0x6d7cffff, 0x564adeff, 0xa7aaffff],
    ),
    (
        "-apple-system-teal",
        [0x00c3d0ff, 0x00d2e0ff, 0x008198ff, 0x3bddecff],
    ),
    (
        "-apple-system-opaque-fill",
        [0xe4e4e5ff, 0x2b2b2eff, 0xd9d9dbff, 0x343438ff],
    ),
    (
        "-apple-system-opaque-secondary-fill",
        [0xe9e9eaff, 0x262629ff, 0xdedee0ff, 0x303033ff],
    ),
    (
        "-apple-system-opaque-secondary-fill-disabled",
        [0xeeeeefff, 0x1d1d1fff, 0xe6e6e8ff, 0x242426ff],
    ),
    (
        "-apple-system-opaque-tertiary-fill",
        [0xeeeeefff, 0x1c1c1eff, 0xe3e3e5ff, 0x252529ff],
    ),
    (
        "-apple-system-opaque-separator",
        [0xe7e7e8ff, 0x2a2a2cff, 0xe7e7e8ff, 0x2a2a2cff],
    ),
    (
        "-apple-wireless-playback-target-active",
        [0x0088ffff, 0x0091ffff, 0x1e6ef4ff, 0x5cb8ffff],
    ),
];
const TEXT_STYLES: [(&str, &str, u16, [u8; 12]); 17] = [
    (
        "-apple-system-headline",
        "UICTFontTextStyleHeadline",
        590,
        [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53],
    ),
    (
        "-apple-system-body",
        "UICTFontTextStyleBody",
        400,
        [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53],
    ),
    (
        "-apple-system-subheadline",
        "UICTFontTextStyleSubhead",
        400,
        [12, 13, 14, 15, 17, 19, 21, 25, 30, 36, 42, 49],
    ),
    (
        "-apple-system-footnote",
        "UICTFontTextStyleFootnote",
        400,
        [12, 12, 12, 13, 15, 17, 19, 23, 27, 33, 38, 44],
    ),
    (
        "-apple-system-caption1",
        "UICTFontTextStyleCaption1",
        400,
        [11, 11, 11, 12, 14, 16, 18, 22, 26, 32, 37, 43],
    ),
    (
        "-apple-system-caption2",
        "UICTFontTextStyleCaption2",
        400,
        [11, 11, 11, 11, 13, 15, 17, 20, 24, 29, 34, 40],
    ),
    (
        "-apple-system-short-headline",
        "UICTFontTextStyleShortHeadline",
        590,
        [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53],
    ),
    (
        "-apple-system-short-body",
        "UICTFontTextStyleShortBody",
        400,
        [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53],
    ),
    (
        "-apple-system-short-subheadline",
        "UICTFontTextStyleShortSubhead",
        400,
        [12, 13, 14, 15, 17, 19, 21, 25, 30, 36, 42, 49],
    ),
    (
        "-apple-system-short-footnote",
        "UICTFontTextStyleShortFootnote",
        400,
        [12, 12, 12, 13, 15, 17, 19, 23, 27, 33, 38, 44],
    ),
    (
        "-apple-system-short-caption1",
        "UICTFontTextStyleShortCaption1",
        400,
        [11, 11, 11, 12, 14, 16, 18, 22, 26, 32, 37, 43],
    ),
    (
        "-apple-system-tall-body",
        "UICTFontTextStyleTallBody",
        400,
        [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53],
    ),
    (
        "-apple-system-title0",
        "UICTFontTextStyleTitle0",
        400,
        [31, 32, 33, 34, 36, 38, 40, 44, 48, 52, 56, 60],
    ),
    (
        "-apple-system-title1",
        "UICTFontTextStyleTitle1",
        400,
        [25, 26, 27, 28, 30, 32, 34, 38, 43, 48, 53, 58],
    ),
    (
        "-apple-system-title2",
        "UICTFontTextStyleTitle2",
        400,
        [19, 20, 21, 22, 24, 26, 28, 34, 39, 44, 50, 56],
    ),
    (
        "-apple-system-title3",
        "UICTFontTextStyleTitle3",
        400,
        [17, 18, 19, 20, 22, 24, 26, 31, 37, 43, 49, 55],
    ),
    (
        "-apple-system-title4",
        "UICTFontTextStyleTitle4",
        860,
        [38, 38, 38, 38, 38, 38, 38, 38, 38, 38, 38, 38],
    ),
];

pub(crate) fn is_ios() -> bool {
    IOS.get()
}

pub(crate) fn set_env(env: &crate::style::Env) {
    IOS.set(env.profile == crate::style::Profile::Ios);
    MORE_CONTRAST.set(env.more_contrast);
    let distance = |index: usize| (SCALES[index] - env.font_scale).abs();
    let category = (0..SCALES.len())
        .min_by(|a, b| distance(*a).total_cmp(&distance(*b)))
        .unwrap_or(LARGE);
    CATEGORY.set(category);
}

pub(crate) fn color(name: &str, dark: bool) -> Option<Rgba> {
    if !IOS.get() {
        return None;
    }
    let (keyword, values) = COLORS
        .iter()
        .find(|(keyword, _)| keyword.eq_ignore_ascii_case(name))?;
    let values = HOST_COLORS
        .read()
        .ok()
        .and_then(|host| {
            host.iter()
                .find(|(name, _)| name == keyword)
                .map(|(_, values)| *values)
        })
        .unwrap_or(*values);
    let value = values[usize::from(dark) + 2 * usize::from(MORE_CONTRAST.get())];
    let [r, g, b, a] = value.to_be_bytes();
    Some(Rgba {
        a: f32::from(a) / 255.0,
        ..Rgba::rgb8(r, g, b)
    })
}

pub(crate) fn set_host_color(name: &str, values: [u32; 4]) -> bool {
    let Some((keyword, _)) = COLORS.iter().find(|(keyword, _)| *keyword == name) else {
        return false;
    };
    let Ok(mut host) = HOST_COLORS.write() else {
        return false;
    };
    host.retain(|(name, _)| name != keyword);
    host.push((keyword, values));
    true
}

pub(crate) fn text_style(name: &str) -> Option<(&'static str, u16)> {
    if !IOS.get() {
        return None;
    }
    TEXT_STYLES
        .iter()
        .find(|(keyword, ..)| keyword.eq_ignore_ascii_case(name))
        .map(|(_, family, weight, _)| (*family, *weight))
}

pub(crate) fn text_style_size(name: &str) -> Option<f32> {
    if !IOS.get() {
        return None;
    }
    TEXT_STYLES
        .iter()
        .find(|(keyword, ..)| keyword.eq_ignore_ascii_case(name))
        .map(|(.., sizes)| f32::from(sizes[CATEGORY.get()]))
}
