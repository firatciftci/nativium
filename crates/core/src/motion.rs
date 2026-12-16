use cssparser::{Delimiter, ParseError, Parser, Token};

use crate::css::{Declaration, parse_declarations};
use crate::timeline;
use crate::values::{self, serialize_number};

pub const NAMES: [&str; 22] = [
    "transition-property",
    "transition-duration",
    "transition-timing-function",
    "transition-delay",
    "transition-behavior",
    "animation-name",
    "animation-duration",
    "animation-timing-function",
    "animation-delay",
    "animation-iteration-count",
    "animation-direction",
    "animation-fill-mode",
    "animation-play-state",
    "animation-composition",
    "animation-timeline",
    "animation-range-start",
    "animation-range-end",
    "scroll-timeline-name",
    "scroll-timeline-axis",
    "view-timeline-name",
    "view-timeline-axis",
    "view-timeline-inset",
];

const INITIAL: [&str; 22] = [
    "all", "0s", "ease", "0s", "normal", "none", "auto", "ease", "0s", "1", "normal", "none",
    "running", "replace", "auto", "normal", "normal", "none", "block", "none", "block", "auto",
];

const DIRECTIONS: [&str; 4] = ["normal", "reverse", "alternate", "alternate-reverse"];
const FILL_MODES: [&str; 4] = ["none", "forwards", "backwards", "both"];
const PLAY_STATES: [&str; 2] = ["running", "paused"];
const BEHAVIORS: [&str; 2] = ["normal", "allow-discrete"];
const COMPOSITIONS: [&str; 3] = ["replace", "add", "accumulate"];
const EASINGS: [&str; 5] = ["ease", "linear", "ease-in", "ease-out", "ease-in-out"];

#[derive(Debug, Clone, PartialEq)]
pub struct Motion(pub [Vec<String>; 22]);

impl Motion {
    pub fn may_animate_independent(&self) -> bool {
        let column = |name: &str| &self.0[index(name).expect("motion name")];
        column("animation-name").iter().any(|name| name != "none")
            || (column("transition-duration")
                .iter()
                .any(|value| value != "0s")
                && column("transition-property")
                    .iter()
                    .any(|name| matches!(name.as_str(), "all" | "visibility" | "pointer-events")))
    }
}

impl Default for Motion {
    fn default() -> Self {
        Self(INITIAL.map(|value| vec![value.to_owned()]))
    }
}

#[derive(Debug, Clone)]
pub struct Keyframes {
    pub name: String,
    pub frames: Vec<(Vec<f32>, Vec<Declaration>)>,
}

pub fn index(name: &str) -> Option<usize> {
    NAMES.iter().position(|known| *known == name)
}

fn is_name(word: &str) -> bool {
    !word.is_empty()
        && !word.starts_with(|c: char| c.is_ascii_digit())
        && word
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn time(word: &str) -> Option<f32> {
    let lower = word.to_ascii_lowercase();
    let (number, scale) = match lower.strip_suffix("ms") {
        Some(number) => (number, 1000.0),
        None => (lower.strip_suffix('s')?, 1.0),
    };
    number.parse::<f32>().ok().map(|value| value / scale)
}

fn time_css(seconds: f32) -> String {
    format!("{}s", serialize_number(seconds))
}

fn numbers(inner: &str) -> Option<Vec<f32>> {
    values::split_top_level(inner, ',')
        .into_iter()
        .map(|part| part.trim().parse::<f32>().ok())
        .collect()
}

fn linear(inner: &str) -> Option<String> {
    let mut points: Vec<(f32, Vec<Option<f32>>)> = Vec::new();
    for item in values::split_top_level(inner, ',') {
        let parts: Vec<&str> = item.split_whitespace().collect();
        let (value, rest) = parts.split_first()?;
        let stops: Option<Vec<f32>> = rest
            .iter()
            .map(|part| part.strip_suffix('%')?.parse::<f32>().ok())
            .collect();
        let stops = stops?;
        if stops.len() > 2 {
            return None;
        }
        let value: f32 = value.parse().ok()?;
        if stops.is_empty() {
            points.push((value, vec![None]));
        } else {
            points.push((value, stops.into_iter().map(Some).collect()));
        }
    }
    let mut flat: Vec<(f32, Option<f32>)> = points
        .into_iter()
        .flat_map(|(value, stops)| stops.into_iter().map(move |stop| (value, stop)))
        .collect();
    if flat.len() < 2 {
        return None;
    }
    let last = flat.len() - 1;
    flat[0].1 = flat[0].1.or(Some(0.0));
    flat[last].1 = flat[last].1.or(Some(100.0));
    let mut highest = f32::NEG_INFINITY;
    for (_, stop) in &mut flat {
        if let Some(stop) = stop {
            highest = highest.max(*stop);
            *stop = highest;
        }
    }
    let mut at = 0;
    while at < flat.len() {
        if flat[at].1.is_some() {
            at += 1;
            continue;
        }
        let before = flat[at - 1].1.unwrap_or(0.0);
        let end = (at..flat.len())
            .find(|&next| flat[next].1.is_some())
            .unwrap_or(last);
        let after = flat[end].1.unwrap_or(100.0);
        let steps = (end - at + 1) as f32;
        for (step, slot) in flat[at..end].iter_mut().enumerate() {
            slot.1 = Some(before + (after - before) * (step + 1) as f32 / steps);
        }
        at = end;
    }
    let parts: Vec<String> = flat
        .iter()
        .map(|(value, stop)| {
            format!(
                "{} {}%",
                serialize_number(*value),
                serialize_number(stop.unwrap_or(0.0))
            )
        })
        .collect();
    Some(format!("linear({})", parts.join(", ")))
}

pub fn easing(word: &str) -> Option<String> {
    let lower = word.to_ascii_lowercase();
    if EASINGS.contains(&lower.as_str()) {
        return Some(lower);
    }
    match lower.as_str() {
        "step-start" => return Some("steps(1, start)".to_owned()),
        "step-end" => return Some("steps(1)".to_owned()),
        _ => {}
    }
    let open = lower.find('(')?;
    let inner = lower[open + 1..].strip_suffix(')')?.trim();
    match &lower[..open] {
        "cubic-bezier" => {
            let values = numbers(inner)?;
            let [x1, _, x2, _] = values[..] else {
                return None;
            };
            if !(0.0..=1.0).contains(&x1) || !(0.0..=1.0).contains(&x2) {
                return None;
            }
            let parts: Vec<String> = values.into_iter().map(serialize_number).collect();
            Some(format!("cubic-bezier({})", parts.join(", ")))
        }
        "steps" => {
            let parts: Vec<&str> = values::split_top_level(inner, ',')
                .into_iter()
                .map(str::trim)
                .collect();
            let count: u32 = parts.first()?.parse().ok()?;
            let position = parts.get(1).copied().unwrap_or("end");
            let minimum = if position == "jump-none" { 2 } else { 1 };
            if count < minimum || parts.len() > 2 {
                return None;
            }
            match position {
                "end" | "jump-end" => Some(format!("steps({count})")),
                "start" | "jump-start" | "jump-none" | "jump-both" => {
                    Some(format!("steps({count}, {position})"))
                }
                _ => None,
            }
        }
        "linear" => linear(inner),
        _ => None,
    }
}

fn normalize(kind: usize, item: &str) -> Option<String> {
    let keyword = |list: &[&str]| list.contains(&item).then(|| item.to_owned());
    match kind {
        0 => is_name(item).then(|| item.to_ascii_lowercase()),
        6 if item.eq_ignore_ascii_case("auto") => Some("auto".to_owned()),
        1 | 6 => time(item).filter(|t| *t >= 0.0).map(time_css),
        3 | 8 => time(item).map(time_css),
        2 | 7 => easing(item),
        4 => keyword(&BEHAVIORS),
        5 => {
            if is_name(item) {
                Some(item.to_owned())
            } else {
                let inner = item
                    .strip_prefix('"')
                    .and_then(|rest| rest.strip_suffix('"'))?;
                Some(format!("\"{inner}\""))
            }
        }
        9 => {
            if item == "infinite" {
                Some(item.to_owned())
            } else {
                let count: f32 = item.parse().ok()?;
                (count >= 0.0).then(|| serialize_number(count))
            }
        }
        10 => keyword(&DIRECTIONS),
        11 => keyword(&FILL_MODES),
        12 => keyword(&PLAY_STATES),
        13 => keyword(&COMPOSITIONS),
        14 => timeline::parse_source(item).map(|source| timeline::source_css(&source)),
        15 => timeline::parse_edge(item).map(|edge| timeline::edge_css(edge, false)),
        16 => timeline::parse_edge(item).map(|edge| timeline::edge_css(edge, true)),
        17 | 19 => timeline::normalize_name(item),
        18 | 20 => timeline::normalize_axis(item),
        21 => timeline::normalize_inset(item),
        _ => None,
    }
}

fn items(value: &str) -> Vec<&str> {
    values::split_top_level(value, ',')
        .into_iter()
        .map(str::trim)
        .collect()
}

pub fn set(motion: &mut Motion, name: &str, value: &str) -> bool {
    let Some(kind) = index(name) else {
        return false;
    };
    let list = items(value);
    if kind == 0 && list.len() > 1 && list.contains(&"none") {
        return false;
    }
    let parsed: Option<Vec<String>> = list.iter().map(|item| normalize(kind, item)).collect();
    match parsed {
        Some(parsed) if !parsed.is_empty() => {
            motion.0[kind] = parsed;
            true
        }
        _ => false,
    }
}

pub fn copy(motion: &mut Motion, name: &str, from: &Motion) {
    if let Some(kind) = index(name) {
        motion.0[kind] = from.0[kind].clone();
    }
}

pub fn css_value(motion: &Motion, name: &str) -> Option<String> {
    let kind = index(name)?;
    if kind == 6 && motion.0[14] == ["auto"] {
        return Some(
            motion.0[6]
                .iter()
                .map(|value| if value == "auto" { "0s" } else { value })
                .collect::<Vec<&str>>()
                .join(", "),
        );
    }
    Some(motion.0[kind].join(", "))
}

fn shorthand_item(first: usize, item: &str) -> Option<Vec<String>> {
    let count = if first == 0 { 5 } else { 9 };
    let mut slots: Vec<Option<String>> = vec![None; count];
    for word in values::split_top_level(item, ' ') {
        let is_timeline = first != 0
            && (word.starts_with("scroll(")
                || word.starts_with("view(")
                || (word.starts_with("--") && slots[0].is_some()));
        let (slot, value) = if is_timeline {
            (8, normalize(14, word)?)
        } else if first != 0 && word.eq_ignore_ascii_case("auto") && slots[1].is_none() {
            (1, "auto".to_owned())
        } else if let Some(seconds) = time(word) {
            (if slots[1].is_none() { 1 } else { 3 }, time_css(seconds))
        } else if let Some(curve) = easing(word) {
            (2, curve)
        } else if first == 0 && BEHAVIORS.contains(&word) {
            (4, word.to_owned())
        } else if first == 0 {
            (0, normalize(0, word)?)
        } else if word == "infinite" || word.parse::<f32>().is_ok() {
            (4, normalize(9, word)?)
        } else if DIRECTIONS.contains(&word) && slots[5].is_none() {
            (5, word.to_owned())
        } else if FILL_MODES.contains(&word) && slots[6].is_none() {
            (6, word.to_owned())
        } else if PLAY_STATES.contains(&word) && slots[7].is_none() {
            (7, word.to_owned())
        } else {
            (0, normalize(5, word)?)
        };
        if slots[slot].replace(value).is_some() {
            return None;
        }
    }
    Some(
        slots
            .into_iter()
            .enumerate()
            .map(|(slot, value)| {
                value.unwrap_or_else(|| {
                    if first + slot == 13 {
                        INITIAL[14].to_owned()
                    } else {
                        INITIAL[first + slot].to_owned()
                    }
                })
            })
            .collect(),
    )
}

fn pairs(
    names: [&str; 2],
    value: &str,
    keyword: bool,
    split: impl Fn(&str) -> Option<(String, String)>,
) -> Vec<(String, String)> {
    if keyword {
        return names
            .iter()
            .map(|name| ((*name).to_owned(), value.to_owned()))
            .collect();
    }
    let mut columns = [Vec::new(), Vec::new()];
    for item in items(value) {
        let Some((a, b)) = split(item) else {
            return Vec::new();
        };
        columns[0].push(a);
        columns[1].push(b);
    }
    names
        .iter()
        .zip(columns)
        .map(|(name, column)| ((*name).to_owned(), column.join(", ")))
        .collect()
}

fn named_axis(item: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = item.split_whitespace().collect();
    match parts.as_slice() {
        [name] => Some((timeline::normalize_name(name)?, "block".to_owned())),
        [name, axis] => Some((
            timeline::normalize_name(name)?,
            timeline::normalize_axis(axis)?,
        )),
        _ => None,
    }
}

pub fn expand(name: &str, value: &str, keyword: bool) -> Option<Vec<(String, String)>> {
    match name {
        "animation-range" => {
            return Some(pairs(
                ["animation-range-start", "animation-range-end"],
                value,
                keyword,
                timeline::expand_range,
            ));
        }
        "scroll-timeline" => {
            return Some(pairs(
                ["scroll-timeline-name", "scroll-timeline-axis"],
                value,
                keyword,
                named_axis,
            ));
        }
        "view-timeline" => {
            if keyword {
                return Some(
                    [
                        "view-timeline-name",
                        "view-timeline-axis",
                        "view-timeline-inset",
                    ]
                    .iter()
                    .map(|name| ((*name).to_owned(), value.to_owned()))
                    .collect(),
                );
            }
            let mut columns = [Vec::new(), Vec::new(), Vec::new()];
            for item in items(value) {
                let parts: Vec<&str> = item.split_whitespace().collect();
                let Some((head, rest)) = parts.split_first() else {
                    return Some(Vec::new());
                };
                let (axis, inset) = match rest.split_first() {
                    Some((axis, inset)) if timeline::normalize_axis(axis).is_some() => {
                        (timeline::normalize_axis(axis), inset.join(" "))
                    }
                    _ => (Some("block".to_owned()), rest.join(" ")),
                };
                let inset = if inset.is_empty() {
                    Some("auto".to_owned())
                } else {
                    timeline::normalize_inset(&inset)
                };
                let (Some(name), Some(axis), Some(inset)) =
                    (timeline::normalize_name(head), axis, inset)
                else {
                    return Some(Vec::new());
                };
                columns[0].push(name);
                columns[1].push(axis);
                columns[2].push(inset);
            }
            return Some(
                [
                    "view-timeline-name",
                    "view-timeline-axis",
                    "view-timeline-inset",
                ]
                .iter()
                .zip(columns)
                .map(|(name, column)| ((*name).to_owned(), column.join(", ")))
                .collect(),
            );
        }
        _ => {}
    }
    let (first, count) = match name {
        "transition" => (0, 5),
        "animation" => (5, 9),
        _ => return None,
    };
    let mut names: Vec<&str> = NAMES[first..first + count].to_vec();
    if first == 5 {
        names[8] = "animation-timeline";
    }
    if keyword {
        return Some(
            names
                .iter()
                .map(|name| ((*name).to_owned(), value.to_owned()))
                .collect(),
        );
    }
    let mut columns: Vec<Vec<String>> = vec![Vec::new(); count];
    for item in items(value) {
        let Some(slots) = shorthand_item(first, item) else {
            return Some(Vec::new());
        };
        for (column, slot) in columns.iter_mut().zip(slots) {
            column.push(slot);
        }
    }
    let mut out: Vec<(String, String)> = names
        .iter()
        .zip(columns)
        .map(|(name, column)| ((*name).to_owned(), column.join(", ")))
        .collect();
    if first == 5 {
        for (name, initial) in [
            ("animation-range-start", "normal"),
            ("animation-range-end", "normal"),
        ] {
            out.push((name.to_owned(), initial.to_owned()));
        }
    }
    Some(out)
}

fn offset(selector: &str) -> Option<f32> {
    match selector.trim().to_ascii_lowercase().as_str() {
        "from" => Some(0.0),
        "to" => Some(1.0),
        other => other
            .strip_suffix('%')?
            .parse::<f32>()
            .ok()
            .filter(|pct| (0.0..=100.0).contains(pct))
            .map(|pct| pct / 100.0),
    }
}

pub fn parse_keyframes(name: String, input: &mut Parser) -> Keyframes {
    let mut frames = Vec::new();
    while !input.is_exhausted() {
        let start = input.position();
        let selectors = input
            .parse_until_before(Delimiter::CurlyBracketBlock, |inner| {
                while inner.next().is_ok() {}
                Ok::<(), ParseError<()>>(())
            })
            .map(|()| input.slice_from(start).to_owned());
        let block = match input.next() {
            Ok(Token::CurlyBracketBlock) => {
                input.parse_nested_block(|inner| Ok::<_, ParseError<()>>(parse_declarations(inner)))
            }
            _ => break,
        };
        let offsets: Option<Vec<f32>> = selectors.ok().and_then(|text| {
            values::split_top_level(&text, ',')
                .into_iter()
                .map(offset)
                .collect()
        });
        if let (Some(offsets), Ok(declarations)) = (offsets, block) {
            frames.push((offsets, declarations));
        }
    }
    Keyframes { name, frames }
}
