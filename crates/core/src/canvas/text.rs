use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use tiny_skia::{Path, PathBuilder};

use crate::values::{self, Units};

#[derive(Clone, Debug, PartialEq)]
pub struct FontSpec {
    pub family: String,
    pub size: f32,
    pub weight: u16,
    pub italic: bool,
    pub oblique: bool,
    pub caps: u8,
    pub caps_synthesis: bool,
    pub synthesis: u8,
    pub stretch: f32,
}

impl Default for FontSpec {
    fn default() -> Self {
        Self {
            family: "sans-serif".to_owned(),
            size: 10.0,
            weight: 400,
            italic: false,
            oblique: false,
            caps: 0,
            caps_synthesis: true,
            synthesis: 0,
            stretch: 100.0,
        }
    }
}

const GENERIC: [&str; 10] = [
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
];

fn split_families(value: &str) -> Option<Vec<String>> {
    let mut out = Vec::new();
    for raw in value.split(',') {
        let raw = raw.trim();
        if raw.is_empty() {
            return None;
        }
        let quoted = raw
            .strip_prefix('"')
            .and_then(|rest| rest.strip_suffix('"'))
            .or_else(|| {
                raw.strip_prefix('\'')
                    .and_then(|rest| rest.strip_suffix('\''))
            });
        match quoted {
            Some(name) => out.push(format!("\"{name}\"")),
            None => {
                if raw
                    .split_whitespace()
                    .any(|word| word.starts_with(|c: char| c.is_ascii_digit()))
                {
                    return None;
                }
                out.push(raw.split_whitespace().collect::<Vec<_>>().join(" "));
            }
        }
    }
    Some(out)
}

fn tokens(value: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = None;
    let mut quote = None;
    for (index, c) in value.char_indices() {
        match quote {
            Some(open) if c == open => quote = None,
            Some(_) => {}
            None if c == '"' || c == '\'' => {
                quote = Some(c);
                start.get_or_insert(index);
            }
            None if c.is_whitespace() => {
                if let Some(begin) = start.take() {
                    out.push(&value[begin..index]);
                }
            }
            None => {
                start.get_or_insert(index);
            }
        }
    }
    if let Some(begin) = start {
        out.push(&value[begin..]);
    }
    out
}

pub fn parse_font(value: &str, base: f32) -> Option<FontSpec> {
    let words = tokens(value.trim());
    let mut font = FontSpec::default();
    let mut index = 0;
    let mut seen = 0;
    while index < words.len() && seen < 4 {
        let word = words[index].to_ascii_lowercase();
        match word.as_str() {
            "normal" => {}
            "italic" => font.italic = true,
            "oblique" => font.oblique = true,
            "small-caps" => font.caps = 1,
            "bold" | "bolder" => font.weight = 700,
            "lighter" => font.weight = 100,
            _ if word
                .parse::<u16>()
                .is_ok_and(|weight| (1..=1000).contains(&weight)) =>
            {
                font.weight = word.parse().ok()?;
            }
            _ => {
                if let Some(stretch) = crate::font::STRETCHES
                    .iter()
                    .find(|(name, _)| *name == word)
                    .map(|(_, percent)| *percent)
                {
                    font.stretch = stretch;
                } else {
                    break;
                }
            }
        }
        index += 1;
        seen += 1;
    }
    let size_word = words.get(index)?.to_ascii_lowercase();
    let size_word = size_word
        .split_once('/')
        .map_or(size_word.as_str(), |(size, _)| size);
    let units = Units {
        zoom: 1.0,
        medium: 16.0,
        em: base,
        rem: 16.0,
        vw: 0.0,
        vh: 0.0,
        cqw: 0.0,
        cqh: 0.0,
        lh: base,
        rlh: 16.0,
        ex: base * 0.5,
        ch: base * 0.5,
    };
    font.size = match size_word {
        "xx-small" => 9.0,
        "x-small" => 10.0,
        "small" => 13.0,
        "medium" => 16.0,
        "large" => 18.0,
        "x-large" => 24.0,
        "xx-large" => 32.0,
        "xxx-large" => 48.0,
        "larger" => base * 1.2,
        "smaller" => base / 1.2,
        _ => {
            let len = values::length(size_word, &units)?;
            len.px + len.pct / 100.0 * base
        }
    };
    if font.size.is_nan() || font.size < 0.0 || !font.size.is_finite() {
        return None;
    }
    let mut rest = words[index + 1..].to_vec();
    if rest.first() == Some(&"/") {
        rest.drain(..2.min(rest.len()));
    } else if rest.first().is_some_and(|word| word.starts_with('/')) {
        rest.remove(0);
    }
    let families = split_families(&rest.join(" "))?;
    font.family = families.join(", ");
    Some(font)
}

pub fn serialize_font(font: &FontSpec) -> String {
    let mut out = Vec::new();
    if font.italic || font.oblique {
        out.push("italic".to_owned());
    }
    match font.weight {
        400 => {}
        700 => out.push("bold".to_owned()),
        weight => out.push(weight.to_string()),
    }
    if font.caps == 1 {
        out.push("small-caps".to_owned());
    }
    out.push(format!("{}px", values::serialize_number(font.size)));
    out.push(font.family.clone());
    out.join(" ")
}

pub fn host_family(font: &FontSpec) -> String {
    font.family
        .split(", ")
        .map(|name| name.trim_matches('"'))
        .map(|name| {
            if GENERIC.contains(&name) || !name.contains(' ') {
                name.to_owned()
            } else {
                format!("\"{name}\"")
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

pub struct TextRequest<'a> {
    pub text: &'a str,
    pub font: &'a FontSpec,
    pub letter_spacing: f32,
    pub word_spacing: f32,
    pub kerning: bool,
    pub rtl: bool,
}

pub struct GlyphRun {
    pub advance: f32,
    pub path: Option<Path>,
    pub ascent: f32,
    pub descent: f32,
}

pub trait GlyphSource: Send + Sync {
    fn run(&self, request: &TextRequest) -> GlyphRun;
}

pub struct AhemGlyphs;

impl GlyphSource for AhemGlyphs {
    fn run(&self, request: &TextRequest) -> GlyphRun {
        let size = request.font.size;
        let mut builder = PathBuilder::new();
        let mut x = 0.0;
        let parts = crate::variant::synthesize(
            request.text,
            request.font.caps,
            request.font.caps_synthesis,
            0,
        );
        let skew =
            if (request.font.italic || request.font.oblique) && request.font.synthesis & 2 == 0 {
                0.25
            } else {
                0.0
            };
        let bold = request.font.weight >= 600 && request.font.synthesis & 1 == 0;
        for (part, synthetic) in &parts {
            let size = if *synthetic {
                crate::variant::small_caps_size(size)
            } else {
                size
            };
            let outset = if bold { embolden(size) / 2.0 } else { 0.0 };
            let side = outset * (1.0f32 + skew * skew).sqrt();
            for c in part.chars().filter(|&c| !crate::text::is_invisible(c)) {
                if c != ' ' && c != '\u{a0}' && !c.is_control() {
                    let (top, bottom) = (-size * 0.8 - outset, size * 0.2 + outset);
                    let (left, right) = (x - side, x + size + side);
                    builder.move_to(left - skew * top, top);
                    builder.line_to(right - skew * top, top);
                    builder.line_to(right - skew * bottom, bottom);
                    builder.line_to(left - skew * bottom, bottom);
                    builder.close();
                }
                x += size + request.letter_spacing;
                if c == ' ' {
                    x += request.word_spacing;
                }
            }
        }
        GlyphRun {
            advance: x,
            path: builder.finish(),
            ascent: size * 0.8,
            descent: size * 0.2,
        }
    }
}

fn embolden(size: f32) -> f32 {
    let scale = crate::device::scale();
    let device = size * scale;
    let ratio = if device <= 9.0 {
        1.0 / 24.0
    } else if device >= 36.0 {
        1.0 / 32.0
    } else {
        1.0 / 24.0 + (device - 9.0) / 27.0 * (1.0 / 32.0 - 1.0 / 24.0)
    };
    device * ratio / scale
}

static SOURCE: RwLock<Option<Arc<dyn GlyphSource>>> = RwLock::new(None);

thread_local! {
    static CONTEXT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

pub fn set_context(context: usize) {
    CONTEXT.with(|slot| slot.set(context));
}

pub fn context() -> usize {
    CONTEXT.with(std::cell::Cell::get)
}
static FONTS: AtomicU64 = AtomicU64::new(0);

pub fn fonts_changed() {
    FONTS.fetch_add(1, Ordering::Relaxed);
}

pub fn font_generation() -> u64 {
    FONTS.load(Ordering::Relaxed)
}

pub fn set_source(source: Arc<dyn GlyphSource>) {
    if let Ok(mut slot) = SOURCE.write() {
        *slot = Some(source);
    }
}

pub fn source() -> Arc<dyn GlyphSource> {
    SOURCE
        .read()
        .ok()
        .and_then(|slot| slot.clone())
        .unwrap_or_else(|| Arc::new(AhemGlyphs))
}

pub fn baseline_offset(baseline: u8, ascent: f32, descent: f32) -> f32 {
    match baseline {
        1 => ascent,
        2 => ascent * 0.8,
        3 => (ascent - descent) / 2.0,
        4 | 5 => -descent,
        _ => 0.0,
    }
}

pub fn align_offset(align: u8, rtl: bool, width: f32) -> f32 {
    match (align, rtl) {
        (4, _) => width / 2.0,
        (3, _) | (0, true) | (1, false) => width,
        _ => 0.0,
    }
}
