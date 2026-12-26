use crate::tree::NodeId;
use crate::values::{self, Len, Units, words};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Axis {
    Block,
    Inline,
    X,
    Y,
}

impl Axis {
    pub fn parse(word: &str) -> Option<Self> {
        Some(match word {
            "block" => Self::Block,
            "inline" => Self::Inline,
            "x" => Self::X,
            "y" => Self::Y,
            _ => return None,
        })
    }

    fn css(self) -> &'static str {
        match self {
            Self::Block => "block",
            Self::Inline => "inline",
            Self::X => "x",
            Self::Y => "y",
        }
    }

    pub fn vertical(self) -> bool {
        matches!(self, Self::Block | Self::Y)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scroller {
    Nearest,
    Root,
    Own,
    Node(NodeId),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Source {
    Auto,
    None,
    Scroll(Scroller, Axis),
    View(Axis, [Option<Len>; 2]),
    ViewOf(NodeId, Axis, [Option<Len>; 2]),
    Named(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Range {
    Cover,
    Contain,
    Entry,
    Exit,
    EntryCrossing,
    ExitCrossing,
}

impl Range {
    fn parse(word: &str) -> Option<Self> {
        Some(match word {
            "cover" => Self::Cover,
            "contain" => Self::Contain,
            "entry" => Self::Entry,
            "exit" => Self::Exit,
            "entry-crossing" => Self::EntryCrossing,
            "exit-crossing" => Self::ExitCrossing,
            _ => return None,
        })
    }

    fn css(self) -> &'static str {
        match self {
            Self::Cover => "cover",
            Self::Contain => "contain",
            Self::Entry => "entry",
            Self::Exit => "exit",
            Self::EntryCrossing => "entry-crossing",
            Self::ExitCrossing => "exit-crossing",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Edge {
    pub range: Option<Range>,
    pub offset: Option<Len>,
}

impl Edge {
    const NORMAL: Self = Self {
        range: None,
        offset: None,
    };
}

fn units() -> Units {
    Units::viewport([0.0; 2], 16.0)
}

fn length(word: &str) -> Option<Len> {
    values::length(word, &units())
}

fn inset_pair(parts: &[&str]) -> Option<[Option<Len>; 2]> {
    let one = |word: &str| -> Option<Option<Len>> {
        if word == "auto" {
            Some(None)
        } else {
            length(word).map(Some)
        }
    };
    match parts {
        [] => Some([None, None]),
        [a] => {
            let a = one(a)?;
            Some([a, a])
        }
        [a, b] => Some([one(a)?, one(b)?]),
        _ => None,
    }
}

fn inset_css(inset: [Option<Len>; 2]) -> String {
    let one = |len: Option<Len>| len.map_or_else(|| "auto".to_owned(), Len::css);
    if inset[0] == inset[1] {
        one(inset[0])
    } else {
        format!("{} {}", one(inset[0]), one(inset[1]))
    }
}

pub fn parse_source(text: &str) -> Option<Source> {
    let text = text.trim();
    match text {
        "auto" => return Some(Source::Auto),
        "none" => return Some(Source::None),
        _ if text.starts_with("--") && !text.contains(char::is_whitespace) => {
            return Some(Source::Named(text.to_owned()));
        }
        _ => {}
    }
    let open = text.find('(')?;
    let inner = text.strip_suffix(')')?[open + 1..].trim();
    let parts = words(inner);
    match &text[..open] {
        "scroll" => {
            let (mut scroller, mut axis) = (None, None);
            for part in parts {
                let found = match part {
                    "nearest" => scroller.replace(Scroller::Nearest).is_none(),
                    "root" => scroller.replace(Scroller::Root).is_none(),
                    "self" => scroller.replace(Scroller::Own).is_none(),
                    word => axis.replace(Axis::parse(word)?).is_none(),
                };
                if !found {
                    return None;
                }
            }
            Some(Source::Scroll(
                scroller.unwrap_or(Scroller::Nearest),
                axis.unwrap_or(Axis::Block),
            ))
        }
        "view" => {
            let (axis, rest) = match parts.split_first() {
                Some((first, rest)) if Axis::parse(first).is_some() => (Axis::parse(first), rest),
                _ => match parts.split_last() {
                    Some((last, rest)) if Axis::parse(last).is_some() => (Axis::parse(last), rest),
                    _ => (None, &parts[..]),
                },
            };
            Some(Source::View(axis.unwrap_or(Axis::Block), inset_pair(rest)?))
        }
        _ => None,
    }
}

pub fn source_css(source: &Source) -> String {
    match source {
        Source::Auto => "auto".to_owned(),
        Source::None => "none".to_owned(),
        Source::Named(name) => name.clone(),
        Source::Scroll(scroller, axis) => {
            let mut parts: Vec<&str> = Vec::new();
            match scroller {
                Scroller::Nearest | Scroller::Node(_) => {}
                Scroller::Root => parts.push("root"),
                Scroller::Own => parts.push("self"),
            }
            if *axis != Axis::Block {
                parts.push(axis.css());
            }
            format!("scroll({})", parts.join(" "))
        }
        Source::View(axis, inset) | Source::ViewOf(_, axis, inset) => {
            let mut parts: Vec<String> = Vec::new();
            if *axis != Axis::Block {
                parts.push(axis.css().to_owned());
            }
            if *inset != [None, None] {
                parts.push(inset_css(*inset));
            }
            format!("view({})", parts.join(" "))
        }
    }
}

fn parse_edge_words(parts: &[&str]) -> Option<(Edge, usize)> {
    match parts {
        ["normal", ..] => Some((Edge::NORMAL, 1)),
        [first, rest @ ..] => match Range::parse(first) {
            Some(range) => match rest.first().and_then(|word| length(word)) {
                Some(offset) => Some((
                    Edge {
                        range: Some(range),
                        offset: Some(offset),
                    },
                    2,
                )),
                None => Some((
                    Edge {
                        range: Some(range),
                        offset: None,
                    },
                    1,
                )),
            },
            None => Some((
                Edge {
                    range: None,
                    offset: Some(length(first)?),
                },
                1,
            )),
        },
        [] => None,
    }
}

pub fn parse_edge(text: &str) -> Option<Edge> {
    let parts = words(text);
    let (edge, used) = parse_edge_words(&parts)?;
    (used == parts.len()).then_some(edge)
}

fn default_offset(end: bool) -> Len {
    if end {
        Len {
            px: 0.0,
            pct: 100.0,
            expr: 0,
        }
    } else {
        Len::ZERO_PERCENT
    }
}

pub fn edge_css(edge: Edge, end: bool) -> String {
    match (edge.range, edge.offset) {
        (None, None) => "normal".to_owned(),
        (None, Some(offset)) => offset.css(),
        (Some(range), None) => range.css().to_owned(),
        (Some(range), Some(offset)) => {
            let fallback = default_offset(end);
            if offset.px == fallback.px && offset.pct == fallback.pct {
                range.css().to_owned()
            } else {
                format!("{} {}", range.css(), offset.css())
            }
        }
    }
}

pub fn expand_range(item: &str) -> Option<(String, String)> {
    let parts = words(item);
    let (start, used) = parse_edge_words(&parts)?;
    let rest = &parts[used..];
    let end = if rest.is_empty() {
        match start.range {
            Some(range) => Edge {
                range: Some(range),
                offset: None,
            },
            None => Edge::NORMAL,
        }
    } else {
        let (end, more) = parse_edge_words(rest)?;
        if more != rest.len() {
            return None;
        }
        end
    };
    Some((edge_css(start, false), edge_css(end, true)))
}

pub fn normalize_inset(item: &str) -> Option<String> {
    inset_pair(&words(item)).map(inset_css)
}

pub fn normalize_name(item: &str) -> Option<String> {
    (item == "none" || (item.starts_with("--") && item.len() > 2)).then(|| item.to_owned())
}

pub fn normalize_axis(item: &str) -> Option<String> {
    Axis::parse(item).map(|axis| axis.css().to_owned())
}

pub fn parse_axis(item: &str) -> Axis {
    Axis::parse(item.trim()).unwrap_or(Axis::Block)
}

pub fn parse_inset(item: &str) -> [Option<Len>; 2] {
    inset_pair(&words(item)).unwrap_or([None, None])
}

pub fn read_inset(item: &str) -> Option<[Option<Len>; 2]> {
    inset_pair(&words(item))
}

pub struct Port {
    pub offset: f32,
    pub max: f32,
    pub size: f32,
}

pub struct Subject {
    pub start: f32,
    pub size: f32,
}

fn resolve(len: Option<Len>, basis: f32) -> f32 {
    len.map_or(0.0, |len| len.resolve(basis))
}

fn view_range(range: Range, subject: &Subject, port: &Port, inset: [Option<Len>; 2]) -> [f32; 2] {
    let before = resolve(inset[0], port.size);
    let after = port.size - resolve(inset[1], port.size);
    let (top, bottom) = (subject.start, subject.start + subject.size);
    let cover = [top - after, bottom - before];
    let a = bottom - after;
    let b = top - before;
    let contain = [a.min(b), a.max(b)];
    match range {
        Range::Cover => cover,
        Range::Contain => contain,
        Range::Entry => [cover[0], contain[0]],
        Range::Exit => [contain[1], cover[1]],
        Range::EntryCrossing => [top - after, bottom - after],
        Range::ExitCrossing => [top - before, bottom - before],
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Progress {
    pub time: f64,
    pub start: f64,
    pub span: f64,
}

impl Progress {
    pub fn local(self) -> f64 {
        (self.time - self.start) / self.span * 100.0
    }
}

pub fn full_range(port: &Port, view: Option<(&Subject, [Option<Len>; 2])>) -> Option<[f32; 2]> {
    match view {
        Some((subject, inset)) => Some(view_range(Range::Cover, subject, port, inset)),
        None if port.max > 0.0 => Some([0.0, port.max]),
        None => None,
    }
}

pub fn progress(
    port: &Port,
    view: Option<(&Subject, [Option<Len>; 2])>,
    start: Edge,
    end: Edge,
) -> Option<Progress> {
    let full = full_range(port, view)?;
    let place = |edge: Edge, end: bool| -> f32 {
        let span = match (edge.range, view) {
            (Some(range), Some((subject, inset))) => view_range(range, subject, port, inset),
            (None, _) if edge.offset.is_none() => return full[usize::from(end)],
            _ => full,
        };
        let offset = edge.offset.unwrap_or_else(|| default_offset(end));
        span[0] + offset.resolve(span[1] - span[0])
    };
    let (from, to) = (place(start, false), place(end, true));
    let length = f64::from(full[1] - full[0]);
    if to <= from || length <= 0.0 {
        return None;
    }
    let percent = |value: f32| f64::from(value - full[0]) / length * 100.0;
    Some(Progress {
        time: percent(port.offset),
        start: percent(from),
        span: f64::from(to - from) / length * 100.0,
    })
}
