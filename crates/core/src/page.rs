use std::rc::Rc;

use crate::css::{Declaration, PageRule, PageSelector};
use crate::generated::{Content, Item};
use crate::style::{ComputedStyle, TextAlign, VerticalAlign};
use crate::text::TextMeasurer;
use crate::values::{self, Units};

const MM: f32 = 96.0 / 25.4;
const INCH: f32 = 96.0;

const SIZES: [(&str, f32, f32); 10] = [
    ("a5", 148.0 * MM, 210.0 * MM),
    ("a4", 210.0 * MM, 297.0 * MM),
    ("a3", 297.0 * MM, 420.0 * MM),
    ("b5", 176.0 * MM, 250.0 * MM),
    ("b4", 250.0 * MM, 353.0 * MM),
    ("jis-b5", 182.0 * MM, 257.0 * MM),
    ("jis-b4", 257.0 * MM, 364.0 * MM),
    ("letter", 8.5 * INCH, 11.0 * INCH),
    ("legal", 8.5 * INCH, 14.0 * INCH),
    ("ledger", 11.0 * INCH, 17.0 * INCH),
];

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Paper {
    pub size: [f32; 2],
    pub margins: [f32; 4],
}

impl Paper {
    pub const DEFAULT_MARGIN: f32 = 10.0 * MM;
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct PageBox {
    pub size: [f32; 2],
    pub margins: [f32; 4],
}

#[derive(Debug, Clone, PartialEq)]
pub struct Pages {
    pub named: Vec<(Option<Rc<str>>, [PageBox; 3])>,
}

impl Pages {
    pub fn at(&self, index: usize, name: Option<&str>) -> PageBox {
        let slot = match index {
            0 => 0,
            _ if index % 2 == 1 => 1,
            _ => 2,
        };
        let boxes = self
            .named
            .iter()
            .find(|(known, _)| known.as_deref() == name)
            .or_else(|| self.named.first())
            .map_or([PageBox::default(); 3], |(_, boxes)| *boxes);
        boxes[slot]
    }
}

impl PageBox {
    pub fn content(&self) -> [f32; 2] {
        [
            (self.size[0] - self.margins[1] - self.margins[3]).max(1.0),
            (self.size[1] - self.margins[0] - self.margins[2]).max(1.0),
        ]
    }
}

pub struct Context<'a> {
    pub index: usize,
    pub rtl: bool,
    pub name: Option<&'a str>,
}

impl Context<'_> {
    fn matches(&self, selector: &PageSelector) -> bool {
        let right = self.index.is_multiple_of(2) != self.rtl;
        selector
            .name
            .as_deref()
            .is_none_or(|name| Some(name) == self.name)
            && (!selector.first || self.index == 0)
            && (!selector.left || !right)
            && (!selector.right || right)
    }
}

fn size(value: &str, paper: [f32; 2], em: f32) -> Option<[f32; 2]> {
    let words: Vec<String> = value
        .split_ascii_whitespace()
        .map(str::to_ascii_lowercase)
        .collect();
    let orient = |size: [f32; 2], landscape: Option<bool>| match landscape {
        Some(landscape) if (size[0] > size[1]) != landscape => [size[1], size[0]],
        _ => size,
    };
    let orientation = |word: &str| match word {
        "portrait" => Some(false),
        "landscape" => Some(true),
        _ => None,
    };
    let named = |word: &str| {
        SIZES
            .iter()
            .find(|(name, _, _)| *name == word)
            .map(|&(_, width, height)| [width, height])
    };
    let units = Units::viewport([0.0, 0.0], em);
    let length = |word: &str| {
        values::length(word, &units)
            .filter(|len| len.pct == 0.0 && len.expr == 0 && len.px > 0.0)
            .map(|len| len.px)
    };
    match words.as_slice() {
        [word] if word == "auto" => Some(paper),
        [word] => orientation(word)
            .map(|landscape| orient(paper, Some(landscape)))
            .or_else(|| named(word))
            .or_else(|| length(word).map(|side| [side, side])),
        [a, b] => {
            if let (Some(width), Some(height)) = (length(a), length(b)) {
                return Some([width, height]);
            }
            let (name, turn) = match (named(a), named(b)) {
                (Some(size), None) => (size, orientation(b)?),
                (None, Some(size)) => (size, orientation(a)?),
                _ => return None,
            };
            Some(orient(name, Some(turn)))
        }
        _ => None,
    }
}

fn margin(value: &str, basis: f32, fallback: f32, em: f32) -> Option<f32> {
    let value = value.trim();
    if value.eq_ignore_ascii_case("auto") {
        return Some(fallback);
    }
    let len = values::length(value, &Units::viewport([0.0, 0.0], em))?;
    Some(len.px + len.pct * basis / 100.0)
}

fn expand(declaration: &Declaration) -> Vec<(&'static str, String)> {
    const SIDES: [&str; 4] = ["margin-top", "margin-right", "margin-bottom", "margin-left"];
    match declaration.name.as_str() {
        "margin" => {
            let parts: Vec<&str> = declaration.value.split_ascii_whitespace().collect();
            let order: [usize; 4] = match parts.len() {
                1 => [0, 0, 0, 0],
                2 => [0, 1, 0, 1],
                3 => [0, 1, 2, 1],
                4 => [0, 1, 2, 3],
                _ => return Vec::new(),
            };
            SIDES
                .iter()
                .zip(order)
                .map(|(side, index)| (*side, parts[index].to_owned()))
                .collect()
        }
        "margin-block" | "margin-inline" => {
            let parts: Vec<&str> = declaration.value.split_ascii_whitespace().collect();
            let (first, second) = match parts.as_slice() {
                [one] => (*one, *one),
                [one, two] => (*one, *two),
                _ => return Vec::new(),
            };
            let sides = if declaration.name == "margin-block" {
                [SIDES[0], SIDES[2]]
            } else {
                [SIDES[3], SIDES[1]]
            };
            vec![(sides[0], first.to_owned()), (sides[1], second.to_owned())]
        }
        "margin-block-start" => vec![(SIDES[0], declaration.value.clone())],
        "margin-block-end" => vec![(SIDES[2], declaration.value.clone())],
        "margin-inline-start" => vec![(SIDES[3], declaration.value.clone())],
        "margin-inline-end" => vec![(SIDES[1], declaration.value.clone())],
        "size" => vec![("size", declaration.value.clone())],
        name => SIDES
            .iter()
            .find(|side| **side == name)
            .map(|side| vec![(*side, declaration.value.clone())])
            .unwrap_or_default(),
    }
}

type Rank = (bool, u32, u32, usize);

pub type Cascaded<'a> = Vec<(u32, u32, usize, &'a Declaration)>;

pub fn margin_declarations<'a>(
    rules: impl Iterator<Item = (&'a PageRule, u32)>,
    context: &Context,
) -> (Cascaded<'a>, Vec<(&'static str, Cascaded<'a>)>) {
    let mut page = Vec::new();
    let mut boxes: Vec<(&'static str, Cascaded<'a>)> = Vec::new();
    for (sequence, (rule, origin)) in rules.enumerate() {
        let specificity = if rule.selectors.is_empty() {
            Some(0)
        } else {
            rule.selectors
                .iter()
                .filter(|selector| context.matches(selector))
                .map(PageSelector::specificity)
                .max()
        };
        let Some(specificity) = specificity else {
            continue;
        };
        for declaration in &rule.declarations {
            page.push((origin, specificity, sequence, declaration));
        }
        for (name, declarations) in &rule.margins {
            let index = match boxes.iter().position(|(known, _)| known == name) {
                Some(index) => index,
                None => {
                    boxes.push((name, Vec::new()));
                    boxes.len() - 1
                }
            };
            for declaration in declarations {
                boxes[index]
                    .1
                    .push((origin, specificity, sequence, declaration));
            }
        }
    }
    (page, boxes)
}

pub fn margin_defaults(name: &str) -> [&'static str; 2] {
    let align = match name {
        "top-left-corner" | "bottom-left-corner" | "top-right" | "bottom-right" => "right",
        "top-right-corner" | "bottom-right-corner" | "top-left" | "bottom-left" => "left",
        _ => "center",
    };
    let vertical = match name {
        "left-top" | "right-top" => "top",
        "left-bottom" | "right-bottom" => "bottom",
        _ => "middle",
    };
    [align, vertical]
}

#[derive(Debug, Clone)]
pub struct Margin {
    pub page: usize,
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub baseline: f32,
    pub style: ComputedStyle,
}

fn content_text(style: &ComputedStyle, page: usize, total: usize) -> Option<String> {
    let Content::Items(items, _) = &style.generated.content else {
        return None;
    };
    let counter = |name: &str| match name {
        "page" => page as i32 + 1,
        "pages" => total as i32,
        _ => 0,
    };
    let mut text = String::new();
    for item in items {
        match item {
            Item::Text(part) => text.push_str(part),
            Item::Counter(name, kind) | Item::Counters(name, _, kind) => {
                text.push_str(&crate::generated::format(counter(name), kind));
            }
            _ => {}
        }
    }
    Some(text)
}

fn distribute(available: f32, sizes: [f32; 2]) -> [f32; 2] {
    let sum = sizes[0] + sizes[1];
    if sum <= 0.0 {
        return [available / 2.0; 2];
    }
    [available * sizes[0] / sum, available * sizes[1] / sum]
}

fn spans(start: f32, available: f32, sizes: [Option<f32>; 3]) -> [[f32; 2]; 3] {
    let [a, b, c] = sizes;
    match b {
        Some(b) => {
            let side = 2.0 * a.unwrap_or(0.0).max(c.unwrap_or(0.0));
            let [middle, sides] = distribute(available, [b, side]);
            let half = sides / 2.0;
            [
                [start, half],
                [start + half, middle],
                [start + available - half, half],
            ]
        }
        None => {
            let [first, last] = distribute(available, [a.unwrap_or(0.0), c.unwrap_or(0.0)]);
            [
                [start, first],
                [start, 0.0],
                [start + available - last, last],
            ]
        }
    }
}

pub fn place_margins(
    boxes: Vec<(&'static str, ComputedStyle)>,
    page: usize,
    total: usize,
    size: [f32; 2],
    margins: [f32; 4],
    measurer: &dyn TextMeasurer,
) -> Vec<Margin> {
    let [width, height] = size;
    let [mt, mr, mb, ml] = margins;
    let mut placed: Vec<(&'static str, String, ComputedStyle, f32, f32, f32, f32)> = Vec::new();
    for (name, style) in boxes {
        let Some(text) = content_text(&style, page, total) else {
            continue;
        };
        let measured = measurer.measure(&text, &style);
        let line = style.used_line_height(measured.line_height);
        let baseline = (line - measured.ascent - measured.descent) / 2.0 + measured.ascent;
        let empty = text.is_empty();
        placed.push((
            name,
            text,
            style,
            if empty { 0.0 } else { measured.width },
            line,
            if empty { 0.0 } else { line },
            baseline,
        ));
    }
    let size_of = |name: &str, vertical: bool| {
        placed
            .iter()
            .find(|entry| entry.0 == name)
            .map(|entry| if vertical { entry.5 } else { entry.3 })
    };
    let row = |prefix: &str, vertical: bool| {
        let names = if vertical {
            ["top", "middle", "bottom"]
        } else {
            ["left", "center", "right"]
        };
        let sizes = names.map(|part| size_of(&format!("{prefix}-{part}"), vertical));
        if vertical {
            spans(mt, height - mt - mb, sizes)
        } else {
            spans(ml, width - ml - mr, sizes)
        }
    };
    let top = row("top", false);
    let bottom = row("bottom", false);
    let left = row("left", true);
    let right = row("right", true);
    let mut out = Vec::new();
    for (name, text, style, text_width, line, _, baseline) in placed {
        let rect = match name {
            "top-left-corner" => [0.0, 0.0, ml, mt],
            "top-right-corner" => [width - mr, 0.0, mr, mt],
            "bottom-left-corner" => [0.0, height - mb, ml, mb],
            "bottom-right-corner" => [width - mr, height - mb, mr, mb],
            "top-left" => [top[0][0], 0.0, top[0][1], mt],
            "top-center" => [top[1][0], 0.0, top[1][1], mt],
            "top-right" => [top[2][0], 0.0, top[2][1], mt],
            "bottom-left" => [bottom[0][0], height - mb, bottom[0][1], mb],
            "bottom-center" => [bottom[1][0], height - mb, bottom[1][1], mb],
            "bottom-right" => [bottom[2][0], height - mb, bottom[2][1], mb],
            "left-top" => [0.0, left[0][0], ml, left[0][1]],
            "left-middle" => [0.0, left[1][0], ml, left[1][1]],
            "left-bottom" => [0.0, left[2][0], ml, left[2][1]],
            "right-top" => [width - mr, right[0][0], mr, right[0][1]],
            "right-middle" => [width - mr, right[1][0], mr, right[1][1]],
            _ => [width - mr, right[2][0], mr, right[2][1]],
        };
        if text.is_empty() {
            continue;
        }
        let [bx, by, bw, bh] = rect;
        let x = match style.text_align {
            TextAlign::Right | TextAlign::WebkitRight => bx + bw - text_width,
            TextAlign::End if !style.rtl => bx + bw - text_width,
            TextAlign::Start if style.rtl => bx + bw - text_width,
            TextAlign::Center | TextAlign::WebkitCenter => bx + (bw - text_width) / 2.0,
            _ => bx,
        };
        let y = match style.vertical_align {
            VerticalAlign::Middle => by + (bh - line) / 2.0,
            VerticalAlign::Bottom => by + bh - line,
            _ => by,
        };
        out.push(Margin {
            page,
            text,
            x,
            y,
            width: text_width,
            height: line,
            baseline: y + baseline,
            style,
        });
    }
    out
}

pub fn resolve<'a>(
    rules: impl Iterator<Item = (&'a PageRule, u32)>,
    context: &Context,
    paper: Paper,
    em: f32,
) -> PageBox {
    let mut winners: Vec<(&'static str, String, Rank)> = Vec::new();
    for (sequence, (rule, origin)) in rules.enumerate() {
        let specificity = if rule.selectors.is_empty() {
            Some(0)
        } else {
            rule.selectors
                .iter()
                .filter(|selector| context.matches(selector))
                .map(PageSelector::specificity)
                .max()
        };
        let Some(specificity) = specificity else {
            continue;
        };
        for declaration in &rule.declarations {
            let important = declaration.important;
            let rank = (
                important,
                if important { u32::MAX - origin } else { origin },
                specificity,
                sequence,
            );
            for (name, value) in expand(declaration) {
                match winners.iter_mut().find(|(known, _, _)| *known == name) {
                    Some(entry) if entry.2 <= rank => *entry = (name, value, rank),
                    Some(_) => {}
                    None => winners.push((name, value, rank)),
                }
            }
        }
    }
    let get = |name: &str| {
        winners
            .iter()
            .find(|(known, _, _)| *known == name)
            .map(|(_, value, _)| value.as_str())
    };
    let size = get("size")
        .and_then(|value| size(value, paper.size, em))
        .map_or(paper.size, |size| {
            size.map(|side| (side * 0.75).round() / 0.75)
        });
    let sides = ["margin-top", "margin-right", "margin-bottom", "margin-left"];
    let mut margins = paper.margins;
    for (index, side) in sides.iter().enumerate() {
        let basis = if index % 2 == 0 { size[1] } else { size[0] };
        if let Some(value) =
            get(side).and_then(|value| margin(value, basis, paper.margins[index], em))
        {
            margins[index] = value;
        }
    }
    PageBox { size, margins }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn named_sizes_turn_with_orientation() {
        let paper = [100.0, 200.0];
        assert_eq!(
            size("a4 landscape", paper, 16.0),
            Some([297.0 * MM, 210.0 * MM])
        );
        assert_eq!(size("landscape", paper, 16.0), Some([200.0, 100.0]));
        assert_eq!(size("300px 400px", paper, 16.0), Some([300.0, 400.0]));
        assert_eq!(size("5in", paper, 16.0), Some([480.0, 480.0]));
        assert_eq!(size("10em", paper, 20.0), Some([200.0, 200.0]));
        assert_eq!(size("auto", paper, 16.0), Some(paper));
        assert_eq!(size("bogus", paper, 16.0), None);
    }
}
