use rustc_hash::FxHashMap as HashMap;
use std::rc::Rc;
use unicode_segmentation::UnicodeSegmentation;

use crate::style::ComputedStyle;

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Measured {
    pub width: f32,
    pub ascent: f32,
    pub descent: f32,
    pub line_height: f32,
    pub x_height: f32,
    pub avg_char_width: f32,
    pub max_char_width: f32,
    pub vertical: f32,
    pub float_ascent: f32,
    pub underline_position: f32,
    pub underline_thickness: f32,
    pub cap_height: f32,
    pub used: [f32; 2],
    pub typo: [f32; 2],
}

pub trait TextMeasurer {
    fn measure(&self, text: &str, style: &ComputedStyle) -> Measured;

    fn carets(&self, _text: &str, _style: &ComputedStyle, _rtl: bool) -> Option<Vec<f32>> {
        None
    }

    fn menu_list_arrow(&self) -> f32 {
        15.0
    }
}

#[derive(Hash, PartialEq, Eq)]
struct FontKey {
    family: Rc<str>,
    size: u32,
    weight: u16,
    italic: bool,
    letter_spacing: u32,
    numeric: u8,
    features: Rc<str>,
    orientation: Orientation,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Orientation {
    Sideways,
    Mixed,
    Upright,
    Combined,
}

const WIDTH_CAPACITY: usize = 200_000;

type Width = (f32, [f32; 2]);

#[derive(Default)]
pub struct Fonts {
    ids: HashMap<FontKey, u32>,
    metrics: Vec<Measured>,
    orientations: Vec<Orientation>,
    widths: Vec<HashMap<Box<str>, Width>>,
    entries: usize,
    halts: HashMap<(u32, char), f32>,
    contextual: HashMap<u32, bool>,
    faces: Vec<(Rc<str>, u16, bool)>,
    generation: u64,
    pub hits: u32,
    pub misses: u32,
}

static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn next_generation() -> u64 {
    GENERATION.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

impl Fonts {
    pub fn id(&mut self, style: &ComputedStyle, measurer: &dyn TextMeasurer) -> u32 {
        self.oriented(style, measurer, Orientation::Sideways)
    }

    pub fn oriented(
        &mut self,
        style: &ComputedStyle,
        measurer: &dyn TextMeasurer,
        orientation: Orientation,
    ) -> u32 {
        let key = FontKey {
            family: style.font_family.clone(),
            size: style.font_size.to_bits(),
            weight: style.font_weight.round() as u16,
            italic: style.italic,
            letter_spacing: style.letter_spacing.to_bits(),
            numeric: style.numeric,
            features: style.font_settings.clone(),
            orientation,
        };
        if let Some(&id) = self.ids.get(&key) {
            return id;
        }
        let measured = measurer.measure("", style);
        let id = self.metrics.len() as u32;
        self.faces
            .push((key.family.clone(), key.weight, key.italic));
        self.generation = next_generation();
        self.metrics.push(measured);
        self.orientations.push(orientation);
        self.widths.push(HashMap::default());
        self.ids.insert(key, id);
        id
    }

    pub fn orientation(&self, id: u32) -> Orientation {
        self.orientations
            .get(id as usize)
            .copied()
            .unwrap_or(Orientation::Sideways)
    }

    pub fn metrics(&self, id: u32) -> Measured {
        self.metrics[id as usize]
    }

    pub fn width(
        &mut self,
        id: u32,
        text: &str,
        style: &ComputedStyle,
        measurer: &dyn TextMeasurer,
    ) -> f32 {
        self.entry(id, text, style, measurer).0
    }

    pub fn used(
        &mut self,
        id: u32,
        text: &str,
        style: &ComputedStyle,
        measurer: &dyn TextMeasurer,
    ) -> [f32; 2] {
        self.entry(id, text, style, measurer).1
    }

    fn entry(
        &mut self,
        id: u32,
        text: &str,
        style: &ComputedStyle,
        measurer: &dyn TextMeasurer,
    ) -> Width {
        if let Some(&entry) = self.widths[id as usize].get(text) {
            self.hits += 1;
            return entry;
        }
        self.misses += 1;
        if self.entries >= WIDTH_CAPACITY {
            for widths in &mut self.widths {
                widths.clear();
            }
            self.entries = 0;
        }
        let metrics = self.metrics[id as usize];
        let upright = |text: &str| {
            let measured = measurer.measure(text, &vertical(style));
            let count = text
                .graphemes(true)
                .filter(|grapheme| !grapheme.chars().all(is_invisible))
                .count() as f32;
            let advance = if measured.vertical > 0.0 {
                measured.vertical
            } else {
                count * (metrics.ascent + metrics.descent)
            };
            advance + count * style.letter_spacing
        };
        let entry = match self.orientations[id as usize] {
            Orientation::Sideways => {
                let measured = measurer.measure(text, style);
                (measured.width, measured.used)
            }
            orientation => (
                match orientation {
                    Orientation::Combined if text.is_empty() => 0.0,
                    Orientation::Combined => style.font_size,
                    Orientation::Upright => upright(text),
                    _ => upright_runs(text)
                        .into_iter()
                        .map(|(range, up)| {
                            if up {
                                upright(&text[range])
                            } else {
                                measurer.measure(&text[range], style).width
                            }
                        })
                        .sum(),
                },
                [0.0, 0.0],
            ),
        };
        self.widths[id as usize].insert(text.into(), entry);
        self.entries += 1;
        self.generation = next_generation();
        entry
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn uses(
        &self,
    ) -> impl Iterator<Item = (&(Rc<str>, u16, bool), impl Iterator<Item = &str>)> {
        self.faces
            .iter()
            .zip(&self.widths)
            .map(|(face, widths)| (face, widths.keys().map(AsRef::as_ref)))
    }
}

impl Fonts {
    pub fn halt(
        &mut self,
        id: u32,
        ch: char,
        style: &ComputedStyle,
        measurer: &dyn TextMeasurer,
    ) -> f32 {
        if let Some(&delta) = self.halts.get(&(id, ch)) {
            return delta;
        }
        let mut buffer = [0; 4];
        let text = ch.encode_utf8(&mut buffer);
        let mut halted = style.clone();
        halted.font_settings = Rc::from(format!("{},halt=1", style.font_settings));
        let full = self.width(id, text, style, measurer);
        let half = measurer.measure(text, &halted).width;
        let delta = if full - half > 0.01 && full >= style.font_size * 0.9 {
            full - half
        } else {
            0.0
        };
        self.halts.insert((id, ch), delta);
        delta
    }

    pub fn contextual(
        &mut self,
        id: u32,
        style: &ComputedStyle,
        measurer: &dyn TextMeasurer,
    ) -> bool {
        if let Some(&known) = self.contextual.get(&id) {
            return known;
        }
        let pair = self.width(id, "\u{300D}\u{300C}", style, measurer);
        let apart = self.width(id, "\u{300D}", style, measurer)
            + self.width(id, "\u{300C}", style, measurer);
        let known = pair < apart - 0.01;
        self.contextual.insert(id, known);
        known
    }
}

pub struct Ahem;

pub fn upright_runs(text: &str) -> Vec<(std::ops::Range<usize>, bool)> {
    let mut runs: Vec<(std::ops::Range<usize>, bool)> = Vec::new();
    for (at, grapheme) in text.grapheme_indices(true) {
        let up = grapheme
            .chars()
            .next()
            .is_some_and(crate::svg_text::is_upright);
        match runs.last_mut() {
            Some((range, last)) if *last == up => range.end = at + grapheme.len(),
            _ => runs.push((at..at + grapheme.len(), up)),
        }
    }
    runs
}

fn vertical(style: &ComputedStyle) -> ComputedStyle {
    let mut out = style.clone();
    out.flow = crate::style::Flow::default();
    if !style
        .font_settings
        .split(',')
        .any(|feature| feature == "vert=1")
    {
        out.font_settings = if style.font_settings.is_empty() {
            Rc::from("vert=1")
        } else {
            Rc::from(format!("{},vert=1", style.font_settings))
        };
    }
    out
}

pub fn is_invisible(ch: char) -> bool {
    matches!(ch, '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{2060}'..='\u{2064}' | '\u{feff}')
}

impl Ahem {
    pub fn advance(size: f32, letter_spacing: f32) -> f64 {
        let scale = f64::from(crate::device::scale());
        f64::from((size * crate::device::scale() * 100.0).trunc()) / 100.0 / scale
            + f64::from(letter_spacing)
    }

    pub fn ascent_descent(size: f32) -> (f32, f32) {
        let scale = crate::device::scale();
        (
            (size * 0.8 * scale - 0.5).ceil() / scale,
            crate::device::round(size * 0.2),
        )
    }
}

impl TextMeasurer for Ahem {
    fn measure(&self, text: &str, style: &ComputedStyle) -> Measured {
        let size = crate::variant::adjusted_size(
            style.font_size,
            &style.font_settings,
            &crate::variant::AHEM_ASPECTS,
        );
        let (ascent, descent) = Self::ascent_descent(size);
        let mut width = 0.0;
        for (part, synthetic) in
            crate::variant::synthesize(text, style.variant.caps, style.variant.synthesizes(4), 0)
        {
            let count = part.chars().filter(|&ch| !is_invisible(ch)).count() as f64;
            let size = if synthetic {
                crate::variant::small_caps_size(size)
            } else {
                size
            };
            width += count * Self::advance(size, style.letter_spacing);
        }
        Measured {
            width: width as f32,
            ascent,
            descent,
            line_height: ascent + descent,
            x_height: size * 0.8,
            avg_char_width: {
                let average = Self::advance(size, 0.0) as f32;
                average.max(crate::device::round(average))
            },
            max_char_width: ascent,
            vertical: 0.0,
            float_ascent: size * 0.8,
            underline_position: size * 0.1,
            underline_thickness: size * 0.05,
            cap_height: size * 0.8,
            used: [0.0, 0.0],
            typo: [0.0, 0.0],
        }
    }

    fn menu_list_arrow(&self) -> f32 {
        11.0
    }
}
