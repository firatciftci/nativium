use std::collections::BTreeSet;

use crate::Core;
use crate::font::{self, FontFace};
use crate::values;

const GENERIC: [&str; 12] = [
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "math",
    "emoji",
    "fangsong",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
];

fn distance(desired: f32, low: f32, high: f32, is_wider: bool) -> f32 {
    if desired >= low && desired <= high {
        return 0.0;
    }
    let below = desired - high;
    let above = low - desired;
    match (is_wider, above > 0.0, below > 0.0) {
        (true, true, _) => above,
        (true, false, _) => 1000.0 + below,
        (false, _, true) => below,
        (false, _, false) => 1000.0 + above,
    }
}

fn weight_distance(desired: f32, [low, high]: [f32; 2]) -> f32 {
    if !(400.0..=500.0).contains(&desired) {
        return distance(desired, low, high, desired > 500.0);
    }
    if desired >= low && desired <= high {
        return 0.0;
    }
    let below = desired - high;
    let above = low - desired;
    if above > 0.0 && low <= 500.0 {
        above
    } else if below > 0.0 {
        500.0 + below
    } else {
        1000.0 + above
    }
}

fn rank(face: &FontFace, weight: u16, italic: bool) -> [f32; 3] {
    let order: [u8; 3] = if italic {
        [font::ITALIC, font::OBLIQUE, font::NORMAL]
    } else {
        [font::NORMAL, font::OBLIQUE, font::ITALIC]
    };
    let style = order
        .iter()
        .position(|&style| style == face.style)
        .unwrap_or(3);
    [
        distance(100.0, face.stretch[0], face.stretch[1], false),
        style as f32,
        weight_distance(f32::from(weight), face.weight),
    ]
}

fn covers(face: &FontFace, points: &BTreeSet<u32>) -> bool {
    face.ranges.is_empty()
        || face
            .ranges
            .iter()
            .any(|&[start, end]| points.range(start..=end).next().is_some())
}

impl Core {
    pub fn take_wanted_fonts(&mut self) -> Vec<u32> {
        let generation = self.layout.fonts().generation();
        if generation == self.fonts_scanned {
            return Vec::new();
        }
        self.fonts_scanned = generation;
        let faces: Vec<(usize, &FontFace, u8)> = self
            .styler
            .font_faces()
            .enumerate()
            .map(|(index, face)| (index, face, self.font_status(face)))
            .collect();
        if faces.iter().all(|&(_, _, status)| status != 0) {
            return Vec::new();
        }
        let mut wanted = BTreeSet::new();
        for ((families, weight, italic), mut texts) in self.layout.fonts().uses() {
            let mut points: Option<BTreeSet<u32>> = None;
            for family in values::split_top_level(families, ',') {
                let name = font::unquoted(family);
                if GENERIC.contains(&name.as_str()) {
                    continue;
                }
                let candidates: Vec<&(usize, &FontFace, u8)> = faces
                    .iter()
                    .filter(|(_, face, _)| font::unquoted(&face.family) == name)
                    .collect();
                let Some(best) = candidates
                    .iter()
                    .map(|(_, face, _)| rank(face, *weight, *italic))
                    .min_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal))
                else {
                    continue;
                };
                let points = points.get_or_insert_with(|| {
                    let mut points = BTreeSet::new();
                    for text in texts.by_ref() {
                        points.extend(text.chars().map(u32::from));
                    }
                    points
                });
                let chosen: Vec<&&(usize, &FontFace, u8)> = candidates
                    .iter()
                    .filter(|(_, face, _)| rank(face, *weight, *italic) == best)
                    .filter(|(_, face, _)| covers(face, points))
                    .collect();
                for &&&(index, _, status) in &chosen {
                    if status == 0 {
                        wanted.insert(index as u32);
                    }
                }
                if chosen.iter().any(|(_, _, status)| *status != 3) {
                    break;
                }
            }
        }
        wanted.into_iter().collect()
    }
}
