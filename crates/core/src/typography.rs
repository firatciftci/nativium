use std::rc::Rc;

use crate::paint::{self, Shadow};
use crate::values::{self, ColorValue, Len, Rgba, Units, serialize_number};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TabSize {
    Spaces(f32),
    Px(f32),
}

const KEYWORDS: [(&str, &[&str]); 13] = [
    (
        "forced-color-adjust",
        &["auto", "none", "preserve-parent-color"],
    ),
    ("text-decoration-skip-ink", &["auto", "none", "all"]),
    ("hyphens", &["manual", "none", "auto"]),
    (
        "text-align-last",
        &["auto", "start", "end", "left", "right", "center", "justify"],
    ),
    (
        "text-justify",
        &["auto", "none", "inter-word", "inter-character"],
    ),
    ("text-autospace", &["no-autospace", "normal"]),
    (
        "text-spacing-trim",
        &["normal", "space-all", "space-first", "trim-start"],
    ),
    ("math-style", &["normal", "compact"]),
    ("ruby-position", &["over", "under"]),
    ("ruby-overhang", &["auto", "spaces"]),
    (
        "ruby-align",
        &["space-around", "start", "center", "space-between"],
    ),
    ("math-shift", &["normal", "compact"]),
    (
        "-webkit-text-security",
        &["none", "disc", "circle", "square"],
    ),
];

pub const FROM_FONT: u8 = 1;
pub const UNDER: u8 = 2;
pub const LEFT: u8 = 4;
pub const RIGHT: u8 = 8;
const SHAPES: [&str; 5] = ["dot", "circle", "double-circle", "triangle", "sesame"];
const MARKS: [[char; 2]; 5] = [
    ['\u{2022}', '\u{25E6}'],
    ['\u{25CF}', '\u{25CB}'],
    ['\u{25C9}', '\u{25CE}'],
    ['\u{25B2}', '\u{25B3}'],
    ['\u{FE45}', '\u{FE46}'],
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FitTarget {
    Consistent,
    PerLine,
    PerLineAll,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextFit {
    pub grow: bool,
    pub target: FitTarget,
    pub limit: Option<f32>,
}

impl TextFit {
    pub fn restrict(&self, scale: f32) -> f32 {
        match self.limit {
            None => scale,
            Some(limit) if self.grow => scale.min(limit.max(1.0)),
            Some(limit) => scale.max(limit.min(1.0)),
        }
    }
}

fn text_fit(value: &str, units: &Units) -> Option<Option<TextFit>> {
    let words: Vec<&str> = values::split_top_level(value.trim(), ' ')
        .into_iter()
        .filter(|word| !word.is_empty())
        .collect();
    let lower: Vec<String> = words.iter().map(|word| word.to_ascii_lowercase()).collect();
    let grow = match lower.first().map(String::as_str)? {
        "grow" => Some(true),
        "shrink" => Some(false),
        "none" => None,
        _ => return None,
    };
    let mut at = 1;
    let target = match lower.get(1).map(String::as_str) {
        Some("consistent") => FitTarget::Consistent,
        Some("per-line") => FitTarget::PerLine,
        Some("per-line-all") => FitTarget::PerLineAll,
        _ => {
            at = 0;
            FitTarget::Consistent
        }
    };
    at += 1;
    let limit = match words.get(at) {
        None => None,
        Some(word) => {
            let is_percent = word.ends_with('%') || lower[at].starts_with("calc(");
            let len = values::length(word, units).filter(|len| is_percent && len.px == 0.0)?;
            if len.pct < 0.0 {
                return None;
            }
            at += 1;
            Some(len.pct / 100.0)
        }
    };
    (at == words.len()).then_some(grow.map(|grow| TextFit {
        grow,
        target,
        limit,
    }))
}

#[derive(Clone, Debug, PartialEq)]
pub enum Emphasis {
    None,
    Mark {
        open: Option<bool>,
        shape: Option<u8>,
    },
    Text(Rc<str>),
}

impl Emphasis {
    pub fn mark(&self) -> Option<String> {
        match self {
            Self::None => None,
            Self::Mark { open, shape } => Some(
                MARKS[usize::from(shape.unwrap_or(0))][usize::from(open.unwrap_or(false))]
                    .to_string(),
            ),
            Self::Text(text) => Some(text.to_string()),
        }
    }
}

fn keyword_slot(name: &str) -> Option<usize> {
    let name = if name == "-webkit-ruby-position" {
        "ruby-position"
    } else {
        name
    };
    KEYWORDS.iter().position(|(known, _)| *known == name)
}

#[derive(Clone, Debug, PartialEq)]
pub struct Typography {
    pub tab_size: TabSize,
    keywords: [u8; KEYWORDS.len()],
    pub underline_offset: Option<Len>,
    pub underline_position: u8,
    pub shadows: Vec<Shadow>,
    pub emphasis: Emphasis,
    pub emphasis_color: ColorValue,
    pub emphasis_under: bool,
    pub emphasis_left: bool,
    pub hyphenate_character: Option<Rc<str>>,
    pub hyphenate_limits: [u8; 3],
    pub math_depth: i32,
    pub text_fit: Option<TextFit>,
    pub fill_color: ColorValue,
    pub stroke_color: ColorValue,
    pub stroke_width: f32,
    pub orphans: u32,
    pub widows: u32,
}

impl Default for Typography {
    fn default() -> Self {
        Self {
            tab_size: TabSize::Spaces(8.0),
            keywords: [0; KEYWORDS.len()],
            underline_offset: None,
            underline_position: 0,
            shadows: Vec::new(),
            emphasis: Emphasis::None,
            emphasis_color: ColorValue::Current,
            emphasis_under: false,
            emphasis_left: false,
            hyphenate_character: None,
            hyphenate_limits: [0; 3],
            math_depth: 0,
            text_fit: None,
            fill_color: ColorValue::Current,
            stroke_color: ColorValue::Current,
            stroke_width: 0.0,
            orphans: 2,
            widows: 2,
        }
    }
}

pub const INHERITED: [&str; 30] = [
    "tab-size",
    "forced-color-adjust",
    "text-decoration-skip-ink",
    "text-underline-offset",
    "text-underline-position",
    "text-shadow",
    "text-emphasis-style",
    "text-emphasis-color",
    "text-emphasis-position",
    "hyphens",
    "hyphenate-character",
    "hyphenate-limit-chars",
    "text-align-last",
    "text-justify",
    "text-autospace",
    "text-spacing-trim",
    "math-style",
    "math-shift",
    "math-depth",
    "ruby-position",
    "-webkit-ruby-position",
    "ruby-align",
    "ruby-overhang",
    "text-fit",
    "-webkit-text-fill-color",
    "-webkit-text-stroke-color",
    "-webkit-text-stroke-width",
    "-webkit-text-security",
    "orphans",
    "widows",
];

pub fn is_longhand(name: &str) -> bool {
    INHERITED.contains(&name)
}

impl Typography {
    pub fn keyword(&self, name: &str) -> &'static str {
        keyword_slot(name).map_or("", |slot| {
            KEYWORDS[slot].1[usize::from(self.keywords[slot])]
        })
    }

    pub fn security_mask(&self) -> Option<char> {
        match self.keyword("-webkit-text-security") {
            "disc" => Some('\u{2022}'),
            "circle" => Some('\u{25E6}'),
            "square" => Some('\u{25A0}'),
            _ => None,
        }
    }

    pub fn hyphen(&self) -> &str {
        self.hyphenate_character.as_deref().unwrap_or("\u{2010}")
    }

    pub fn affects_layout(&self, other: &Self) -> bool {
        self.tab_size != other.tab_size
            || self.keywords[2..] != other.keywords[2..]
            || self.hyphenate_character != other.hyphenate_character
            || self.hyphenate_limits != other.hyphenate_limits
            || self.text_fit != other.text_fit
            || self.orphans != other.orphans
            || self.widows != other.widows
    }
}

pub fn set(text: &mut Typography, name: &str, value: &str, units: &Units, dark: bool) -> bool {
    let value = match name {
        "text-justify" if value.eq_ignore_ascii_case("distribute") => "inter-character",
        "-webkit-ruby-position" if value.eq_ignore_ascii_case("before") => "over",
        "-webkit-ruby-position" if value.eq_ignore_ascii_case("after") => "under",
        "-webkit-ruby-position" => return false,
        "ruby-overhang" if value.eq_ignore_ascii_case("none") => "spaces",
        _ => value,
    };
    if let Some(slot) = keyword_slot(name) {
        let Some(index) = KEYWORDS[slot]
            .1
            .iter()
            .position(|keyword| keyword.eq_ignore_ascii_case(value))
        else {
            return false;
        };
        text.keywords[slot] = index as u8;
        return true;
    }
    match name {
        "text-fit" => text_fit(value, units)
            .map(|fit| text.text_fit = fit)
            .is_some(),
        "tab-size" => {
            let size = match values::number_or_length(value, units) {
                Some(Ok(spaces)) if spaces >= 0.0 => TabSize::Spaces(spaces),
                Some(Err(len)) if len.pct == 0.0 && len.expr == 0 && len.px >= 0.0 => {
                    TabSize::Px(len.px)
                }
                _ => return false,
            };
            text.tab_size = size;
            true
        }
        "text-underline-offset" => {
            if value.eq_ignore_ascii_case("auto") {
                text.underline_offset = None;
                return true;
            }
            values::length(value, units)
                .map(|len| text.underline_offset = Some(len))
                .is_some()
        }
        "text-underline-position" => underline_position(value)
            .map(|bits| text.underline_position = bits)
            .is_some(),
        "text-shadow" => {
            if value.eq_ignore_ascii_case("none") {
                text.shadows.clear();
                return true;
            }
            paint::list(value, |item| paint::shadow(item, units, dark, true))
                .map(|shadows| text.shadows = shadows)
                .is_some()
        }
        "text-emphasis-style" => emphasis(value).map(|style| text.emphasis = style).is_some(),
        "hyphenate-character" => {
            if value.eq_ignore_ascii_case("auto") {
                text.hyphenate_character = None;
                return true;
            }
            string(value)
                .map(|hyphen| text.hyphenate_character = Some(hyphen.into()))
                .is_some()
        }
        "hyphenate-limit-chars" => hyphenate_limits(value)
            .map(|limits| text.hyphenate_limits = limits)
            .is_some(),
        "text-emphasis-color" => values::color(value, Rgba::TRANSPARENT, dark)
            .map(|color| text.emphasis_color = color)
            .is_some(),
        "-webkit-text-fill-color" => values::color(value, Rgba::TRANSPARENT, dark)
            .map(|color| text.fill_color = color)
            .is_some(),
        "-webkit-text-stroke-color" => values::color(value, Rgba::TRANSPARENT, dark)
            .map(|color| text.stroke_color = color)
            .is_some(),
        "orphans" | "widows" => match values::integer(value, units) {
            Some(count) if count >= 1 => {
                if name == "orphans" {
                    text.orphans = count as u32;
                } else {
                    text.widows = count as u32;
                }
                true
            }
            _ => false,
        },
        "-webkit-text-stroke-width" => stroke_width(value, units)
            .map(|width| text.stroke_width = width)
            .is_some(),
        "text-emphasis-position" => {
            let (mut side, mut edge) = (None, None);
            for word in value.split_whitespace() {
                match word.to_ascii_lowercase().as_str() {
                    "over" if side.is_none() => side = Some(false),
                    "under" if side.is_none() => side = Some(true),
                    "left" if edge.is_none() => edge = Some(true),
                    "right" if edge.is_none() => edge = Some(false),
                    _ => return false,
                }
            }
            let Some(under) = side else {
                return false;
            };
            text.emphasis_under = under;
            text.emphasis_left = edge.unwrap_or(false);
            true
        }
        _ => false,
    }
}

pub fn math_depth(value: &str, parent: &Typography, units: &Units) -> Option<i32> {
    let value = value.trim();
    if value.eq_ignore_ascii_case("auto-add") {
        return Some(parent.math_depth + i32::from(parent.keyword("math-style") == "compact"));
    }
    let lower = value.to_ascii_lowercase();
    if let Some(inner) = lower
        .strip_prefix("add(")
        .and_then(|rest| rest.strip_suffix(')'))
    {
        return values::integer(inner.trim(), units)
            .map(|step| parent.math_depth.saturating_add(step));
    }
    values::integer(value, units)
}

pub fn math_scale(parent_depth: i32, depth: i32) -> f32 {
    let (low, high) = (parent_depth.min(depth), parent_depth.max(depth));
    let factor = 0.71_f32.powi(high - low);
    if depth < parent_depth {
        1.0 / factor
    } else {
        factor
    }
}

pub fn is_emphasis_word(word: &str) -> bool {
    let word = word.to_ascii_lowercase();
    matches!(word.as_str(), "none" | "filled" | "open") || SHAPES.contains(&word.as_str())
}

fn underline_position(value: &str) -> Option<u8> {
    let mut bits = 0;
    for word in value.split_whitespace() {
        let bit = match word.to_ascii_lowercase().as_str() {
            "auto" if value.split_whitespace().count() == 1 => return Some(0),
            "from-font" if value.split_whitespace().count() == 1 => return Some(FROM_FONT),
            "under" => UNDER,
            "left" if bits & RIGHT == 0 => LEFT,
            "right" if bits & LEFT == 0 => RIGHT,
            _ => return None,
        };
        if bits & bit != 0 {
            return None;
        }
        bits |= bit;
    }
    (bits != 0).then_some(bits)
}

fn string(value: &str) -> Option<String> {
    cssparser::Parser::new(value)
        .parse_entirely(|input| {
            input
                .expect_string()
                .map(|text| text.as_ref().to_owned())
                .map_err(cssparser::ParseError::<()>::from)
        })
        .ok()
}

fn hyphenate_limits(value: &str) -> Option<[u8; 3]> {
    let mut limits = [0; 3];
    let words: Vec<&str> = value.split_whitespace().collect();
    if words.is_empty() || words.len() > 3 {
        return None;
    }
    for (slot, word) in limits.iter_mut().zip(&words) {
        if word.eq_ignore_ascii_case("auto") {
            continue;
        }
        let number: u8 = word.parse().ok()?;
        if number == 0 {
            return None;
        }
        *slot = number;
    }
    Some(limits)
}

fn emphasis(value: &str) -> Option<Emphasis> {
    if value.eq_ignore_ascii_case("none") {
        return Some(Emphasis::None);
    }
    if value.starts_with(['"', '\'']) {
        return Some(Emphasis::Text(string(value)?.into()));
    }
    let (mut open, mut shape) = (None, None);
    for word in value.split_whitespace() {
        let word = word.to_ascii_lowercase();
        match word.as_str() {
            "filled" if open.is_none() => open = Some(false),
            "open" if open.is_none() => open = Some(true),
            _ if shape.is_none() && SHAPES.contains(&word.as_str()) => {
                shape = SHAPES
                    .iter()
                    .position(|known| *known == word)
                    .map(|at| at as u8);
            }
            _ => return None,
        }
    }
    (open.is_some() || shape.is_some()).then_some(Emphasis::Mark { open, shape })
}

fn stroke_width(value: &str, units: &Units) -> Option<f32> {
    match value.to_ascii_lowercase().as_str() {
        "thin" => Some(units.em * crate::device::scale() / 48.0),
        "medium" => Some(units.em * crate::device::scale() * 3.0 / 48.0),
        "thick" => Some(units.em * crate::device::scale() * 5.0 / 48.0),
        _ => values::length(value, units)
            .filter(|len| len.pct == 0.0 && len.expr == 0 && len.px >= 0.0)
            .map(|len| len.px),
    }
}

pub fn copy(text: &mut Typography, name: &str, from: &Typography) {
    if let Some(slot) = keyword_slot(name) {
        text.keywords[slot] = from.keywords[slot];
    } else {
        match name {
            "tab-size" => text.tab_size = from.tab_size,
            "text-underline-offset" => text.underline_offset = from.underline_offset,
            "text-underline-position" => text.underline_position = from.underline_position,
            "text-shadow" => text.shadows.clone_from(&from.shadows),
            "text-emphasis-style" => text.emphasis = from.emphasis.clone(),
            "text-emphasis-color" => text.emphasis_color = from.emphasis_color,
            "text-emphasis-position" => {
                text.emphasis_under = from.emphasis_under;
                text.emphasis_left = from.emphasis_left;
            }
            "hyphenate-character" => text
                .hyphenate_character
                .clone_from(&from.hyphenate_character),
            "hyphenate-limit-chars" => text.hyphenate_limits = from.hyphenate_limits,
            "math-depth" => text.math_depth = from.math_depth,
            "orphans" => text.orphans = from.orphans,
            "widows" => text.widows = from.widows,
            "text-fit" => text.text_fit = from.text_fit,
            "-webkit-text-fill-color" => text.fill_color = from.fill_color,
            "-webkit-text-stroke-color" => text.stroke_color = from.stroke_color,
            "-webkit-text-stroke-width" => {
                text.stroke_width = from.stroke_width;
            }
            _ => {}
        }
    }
}

pub fn css_value(text: &Typography, name: &str, current: Rgba) -> Option<String> {
    if name == "-webkit-ruby-position" {
        let under = text.keyword(name) == "under";
        return Some(if under { "after" } else { "before" }.to_owned());
    }
    if keyword_slot(name).is_some() {
        return Some(text.keyword(name).to_owned());
    }
    Some(match name {
        "tab-size" => match text.tab_size {
            TabSize::Spaces(spaces) => serialize_number(spaces),
            TabSize::Px(px) => format!("{}px", serialize_number(px)),
        },
        "text-underline-offset" => text.underline_offset.map_or("auto".to_owned(), Len::css),
        "text-underline-position" => {
            let bits = text.underline_position;
            if bits == 0 {
                "auto".to_owned()
            } else if bits == FROM_FONT {
                "from-font".to_owned()
            } else {
                [(UNDER, "under"), (LEFT, "left"), (RIGHT, "right")]
                    .iter()
                    .filter(|(bit, _)| bits & bit != 0)
                    .map(|(_, word)| *word)
                    .collect::<Vec<&str>>()
                    .join(" ")
            }
        }
        "math-depth" => text.math_depth.to_string(),
        "orphans" => text.orphans.to_string(),
        "widows" => text.widows.to_string(),
        "text-fit" => text.text_fit.map_or("none".to_owned(), |fit| {
            let mut value = if fit.grow { "grow" } else { "shrink" }.to_owned();
            match fit.target {
                FitTarget::Consistent => {}
                FitTarget::PerLine => value.push_str(" per-line"),
                FitTarget::PerLineAll => value.push_str(" per-line-all"),
            }
            if let Some(limit) = fit.limit {
                value.push_str(&format!(" {}%", serialize_number(limit * 100.0)));
            }
            value
        }),
        "text-shadow" if text.shadows.is_empty() => "none".to_owned(),
        "text-shadow" => text
            .shadows
            .iter()
            .map(|shadow| paint::shadow_css(shadow, current, true))
            .collect::<Vec<String>>()
            .join(", "),
        "text-emphasis-style" => match &text.emphasis {
            Emphasis::None => "none".to_owned(),
            Emphasis::Text(mark) => crate::generated::quoted(mark),
            Emphasis::Mark { open, shape } => {
                let shape = SHAPES[usize::from(shape.unwrap_or(0))];
                if *open == Some(true) {
                    format!("open {shape}")
                } else {
                    shape.to_owned()
                }
            }
        },
        "text-emphasis-color" => text.emphasis_color.resolve(current).to_css(),
        "-webkit-text-fill-color" => text.fill_color.resolve(current).to_css(),
        "-webkit-text-stroke-color" => text.stroke_color.resolve(current).to_css(),
        "-webkit-text-stroke-width" => format!("{}px", serialize_number(text.stroke_width)),
        "hyphenate-character" => text
            .hyphenate_character
            .as_deref()
            .map_or("auto".to_owned(), crate::generated::quoted),
        "hyphenate-limit-chars" => {
            let kept = text
                .hyphenate_limits
                .iter()
                .rposition(|&limit| limit != 0)
                .map_or(1, |last| last + 1);
            text.hyphenate_limits[..kept]
                .iter()
                .map(|&limit| {
                    if limit == 0 {
                        "auto".to_owned()
                    } else {
                        limit.to_string()
                    }
                })
                .collect::<Vec<String>>()
                .join(" ")
        }
        "text-emphasis-position" => {
            let side = if text.emphasis_under { "under" } else { "over" };
            if text.emphasis_left {
                format!("{side} left")
            } else {
                side.to_owned()
            }
        }
        _ => return None,
    })
}

pub fn tab_width(
    size: TabSize,
    advance: f32,
    glyph: f32,
    letter_spacing: f32,
    position: f32,
) -> f32 {
    let interval = match size {
        TabSize::Spaces(spaces) => spaces * advance,
        TabSize::Px(px) => px,
    };
    if interval <= 0.0 {
        return letter_spacing;
    }
    let distance = interval - position.rem_euclid(interval);
    if distance < glyph / 2.0 {
        distance + interval
    } else {
        distance
    }
}
