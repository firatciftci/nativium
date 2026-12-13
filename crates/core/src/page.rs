use crate::css::{Declaration, PageRule, PageSelector};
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

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PageBox {
    pub size: [f32; 2],
    pub margins: [f32; 4],
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pages {
    pub first: PageBox,
    pub odd: PageBox,
    pub even: PageBox,
}

impl Pages {
    pub fn at(&self, index: usize) -> PageBox {
        match index {
            0 => self.first,
            _ if index % 2 == 1 => self.odd,
            _ => self.even,
        }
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

pub struct Context {
    pub index: usize,
    pub rtl: bool,
}

impl Context {
    fn matches(&self, selector: &PageSelector) -> bool {
        let right = self.index.is_multiple_of(2) != self.rtl;
        selector.name.is_none()
            && (!selector.first || self.index == 0)
            && !selector.blank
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
