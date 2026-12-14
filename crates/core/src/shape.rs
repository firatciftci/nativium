use std::fmt::Write;
use std::rc::Rc;

use crate::values::{Len, Units, serialize_number, split_top_level};

pub const BOXES: [&str; 7] = [
    "border-box",
    "padding-box",
    "content-box",
    "margin-box",
    "fill-box",
    "stroke-box",
    "view-box",
];

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Radius {
    Len(Len),
    Closest,
    Farthest,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Shape {
    Inset {
        sides: [Len; 4],
        radii: [[Len; 2]; 4],
    },
    Circle {
        radius: Radius,
        at: Option<[Len; 2]>,
    },
    Ellipse {
        radii: [Radius; 2],
        at: Option<[Len; 2]>,
    },
    Polygon {
        evenodd: bool,
        points: Vec<[Len; 2]>,
    },
    Path {
        evenodd: bool,
        data: Rc<str>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct ClipShape {
    pub shape: Option<Shape>,
    pub reference: u8,
}

fn len(word: &str, units: &Units) -> Option<Len> {
    crate::values::length(word, units).map(|len| {
        if len == Len::ZERO && word.ends_with('%') {
            Len::ZERO_PERCENT
        } else {
            len
        }
    })
}

pub(crate) fn four<T: Copy>(values: &[T]) -> Option<[T; 4]> {
    Some(match *values {
        [a] => [a, a, a, a],
        [a, b] => [a, b, a, b],
        [a, b, c] => [a, b, c, b],
        [a, b, c, d] => [a, b, c, d],
        _ => return None,
    })
}

fn lengths(words: &[&str], units: &Units, nonnegative: bool) -> Option<Vec<Len>> {
    words
        .iter()
        .map(|word| len(word, units).filter(|len| !nonnegative || len.px >= 0.0 && len.pct >= 0.0))
        .collect()
}

fn corners(words: &[&str], units: &Units) -> Option<[[Len; 2]; 4]> {
    let slash = words.iter().position(|word| *word == "/");
    let (horizontal, vertical) = match slash {
        Some(at) => (&words[..at], &words[at + 1..]),
        None => (words, words),
    };
    let horizontal = four(&lengths(horizontal, units, true)?)?;
    let vertical = four(&lengths(vertical, units, true)?)?;
    Some(std::array::from_fn(|corner| {
        [horizontal[corner], vertical[corner]]
    }))
}

fn inset(words: &[&str], units: &Units) -> Option<Shape> {
    let round = words
        .iter()
        .position(|word| word.eq_ignore_ascii_case("round"));
    let (sides, radii) = match round {
        Some(at) => (&words[..at], Some(&words[at + 1..])),
        None => (words, None),
    };
    Some(Shape::Inset {
        sides: four(&lengths(sides, units, false)?)?,
        radii: match radii {
            Some(radii) => corners(radii, units)?,
            None => [[Len::ZERO; 2]; 4],
        },
    })
}

fn from_edges(words: &[&str], units: &Units, xywh: bool) -> Option<Shape> {
    let round = words
        .iter()
        .position(|word| word.eq_ignore_ascii_case("round"));
    let edges = &words[..round.unwrap_or(words.len())];
    let [a, b, c, d] = edges else {
        return None;
    };
    let rest = |len: Len| Len {
        px: -len.px,
        pct: 100.0 - len.pct,
        expr: 0,
    };
    let sides = if xywh {
        let [x, y] = [len(a, units)?, len(b, units)?];
        let [width, height] = [len(c, units)?, len(d, units)?];
        if width.px < 0.0 || width.pct < 0.0 || height.px < 0.0 || height.pct < 0.0 {
            return None;
        }
        let far = |start: Len, size: Len| {
            rest(Len {
                px: start.px + size.px,
                pct: start.pct + size.pct,
                expr: 0,
            })
        };
        [y, far(x, width), far(y, height), x]
    } else {
        let edge = |word: &str, end: bool| {
            if word.eq_ignore_ascii_case("auto") {
                Some(Len::ZERO_PERCENT)
            } else {
                len(word, units).map(|len| if end { rest(len) } else { len })
            }
        };
        [
            edge(a, false)?,
            edge(b, true)?,
            edge(c, true)?,
            edge(d, false)?,
        ]
    };
    Some(Shape::Inset {
        sides,
        radii: match round {
            Some(at) => corners(&words[at + 1..], units)?,
            None => [[Len::ZERO; 2]; 4],
        },
    })
}

fn radius(word: &str, units: &Units) -> Option<Radius> {
    match word.to_ascii_lowercase().as_str() {
        "closest-side" => Some(Radius::Closest),
        "farthest-side" => Some(Radius::Farthest),
        _ => len(word, units)
            .filter(|len| len.px >= 0.0 && len.pct >= 0.0)
            .map(Radius::Len),
    }
}

fn position(words: &[&str], units: &Units) -> Option<[Len; 2]> {
    if let [first, offset, second, other] = words {
        let edge = |word: &str, offset: &str| -> Option<(bool, Len)> {
            let len = len(offset, units)?;
            match word.to_ascii_lowercase().as_str() {
                "left" => Some((true, len)),
                "right" => Some((
                    true,
                    Len {
                        px: -len.px,
                        pct: 100.0 - len.pct,
                        expr: 0,
                    },
                )),
                "top" => Some((false, len)),
                "bottom" => Some((
                    false,
                    Len {
                        px: -len.px,
                        pct: 100.0 - len.pct,
                        expr: 0,
                    },
                )),
                _ => None,
            }
        };
        let (a_horizontal, a) = edge(first, offset)?;
        let (b_horizontal, b) = edge(second, other)?;
        return match (a_horizontal, b_horizontal) {
            (true, false) => Some([a, b]),
            (false, true) => Some([b, a]),
            _ => None,
        };
    }
    crate::values::position(&words.join(" ").to_ascii_lowercase(), units)
}

fn ellipse(words: &[&str], units: &Units, circle: bool) -> Option<Shape> {
    let at = words
        .iter()
        .position(|word| word.eq_ignore_ascii_case("at"));
    let (radii, center) = match at {
        Some(at) => (&words[..at], Some(position(&words[at + 1..], units)?)),
        None => (words, None),
    };
    if circle {
        let radius = match radii {
            [] => Radius::Closest,
            [one] => self::radius(one, units)?,
            _ => return None,
        };
        return Some(Shape::Circle { radius, at: center });
    }
    let radii = match radii {
        [] => [Radius::Closest; 2],
        [x, y] => [radius(x, units)?, radius(y, units)?],
        _ => return None,
    };
    Some(Shape::Ellipse { radii, at: center })
}

fn rule(items: &[&str]) -> (bool, usize) {
    match items.first().map(|item| item.trim().to_ascii_lowercase()) {
        Some(word) if word == "evenodd" => (true, 1),
        Some(word) if word == "nonzero" => (false, 1),
        _ => (false, 0),
    }
}

fn polygon(inner: &str, units: &Units) -> Option<Shape> {
    let items = split_top_level(inner, ',');
    let (evenodd, skip) = rule(&items);
    let points = items[skip..]
        .iter()
        .map(|item| {
            let words = split_top_level(item.trim(), ' ');
            let [x, y] = words.as_slice() else {
                return None;
            };
            Some([len(x, units)?, len(y, units)?])
        })
        .collect::<Option<Vec<_>>>()?;
    (!points.is_empty()).then_some(Shape::Polygon { evenodd, points })
}

fn path(inner: &str) -> Option<Shape> {
    let items = split_top_level(inner, ',');
    let (evenodd, skip) = rule(&items);
    let [data] = &items[skip..] else {
        return None;
    };
    let data = data.trim();
    let data = data
        .strip_prefix('"')
        .and_then(|rest| rest.strip_suffix('"'))
        .or_else(|| {
            data.strip_prefix('\'')
                .and_then(|rest| rest.strip_suffix('\''))
        })?;
    Some(Shape::Path {
        evenodd,
        data: Rc::from(crate::svg::path_data(data)?),
    })
}

fn shape(value: &str, units: &Units) -> Option<Shape> {
    let open = value.find('(')?;
    let inner = value[open + 1..].strip_suffix(')')?.trim();
    let words = split_top_level(inner, ' ');
    let words: Vec<&str> = words.into_iter().filter(|word| !word.is_empty()).collect();
    match value[..open].trim().to_ascii_lowercase().as_str() {
        "inset" => inset(&words, units),
        "rect" => from_edges(&words, units, false),
        "xywh" => from_edges(&words, units, true),
        "circle" => ellipse(&words, units, true),
        "ellipse" => ellipse(&words, units, false),
        "polygon" => polygon(inner, units),
        "path" => path(inner),
        _ => None,
    }
}

pub fn parse(value: &str, units: &Units) -> Option<ClipShape> {
    let mut out = ClipShape {
        shape: None,
        reference: 0,
    };
    let mut boxed = false;
    for word in split_top_level(value.trim(), ' ') {
        if word.is_empty() {
            continue;
        }
        if word.contains('(') {
            if out.shape.is_some() {
                return None;
            }
            out.shape = Some(shape(word, units)?);
        } else {
            let index = BOXES
                .iter()
                .position(|name| name.eq_ignore_ascii_case(word))?;
            if boxed {
                return None;
            }
            boxed = true;
            out.reference = u8::try_from(index).ok()?;
        }
    }
    (out.shape.is_some() || boxed).then_some(out)
}

fn shortened<T: PartialEq + Copy>(values: [T; 4]) -> Vec<T> {
    let [top, right, bottom, left] = values;
    if right != left {
        vec![top, right, bottom, left]
    } else if top != bottom {
        vec![top, right, bottom]
    } else if top != right {
        vec![top, right]
    } else {
        vec![top]
    }
}

fn joined(values: &[Len]) -> String {
    values
        .iter()
        .map(|len| len.css())
        .collect::<Vec<_>>()
        .join(" ")
}

fn radius_css(radius: Radius) -> String {
    match radius {
        Radius::Len(len) => len.css(),
        Radius::Closest => "closest-side".to_owned(),
        Radius::Farthest => "farthest-side".to_owned(),
    }
}

impl ClipShape {
    pub fn css(&self) -> String {
        let mut out = match &self.shape {
            None => return BOXES[usize::from(self.reference)].to_owned(),
            Some(shape) => shape.css(),
        };
        if self.reference != 0 {
            out.push(' ');
            out.push_str(BOXES[usize::from(self.reference)]);
        }
        out
    }
}

impl Shape {
    pub fn css(&self) -> String {
        let center = |at: &Option<[Len; 2]>| at.map(|[x, y]| format!("at {} {}", x.css(), y.css()));
        match self {
            Self::Inset { sides, radii } => {
                let mut out = format!("inset({}", joined(&shortened(*sides)));
                if radii.iter().flatten().any(|len| *len != Len::ZERO) {
                    let horizontal = shortened(radii.map(|corner| corner[0]));
                    let vertical = shortened(radii.map(|corner| corner[1]));
                    let _ = write!(out, " round {}", joined(&horizontal));
                    if horizontal != vertical {
                        let _ = write!(out, " / {}", joined(&vertical));
                    }
                }
                out.push(')');
                out
            }
            Self::Circle { radius, at } => {
                let parts: Vec<String> = (*radius != Radius::Closest)
                    .then(|| radius_css(*radius))
                    .into_iter()
                    .chain(center(at))
                    .collect();
                format!("circle({})", parts.join(" "))
            }
            Self::Ellipse { radii, at } => {
                let parts: Vec<String> = (*radii != [Radius::Closest; 2])
                    .then(|| format!("{} {}", radius_css(radii[0]), radius_css(radii[1])))
                    .into_iter()
                    .chain(center(at))
                    .collect();
                format!("ellipse({})", parts.join(" "))
            }
            Self::Polygon { evenodd, points } => {
                let points: Vec<String> = points
                    .iter()
                    .map(|[x, y]| format!("{} {}", x.css(), y.css()))
                    .collect();
                let rule = if *evenodd { "evenodd, " } else { "" };
                format!("polygon({rule}{})", points.join(", "))
            }
            Self::Path { evenodd, data } => {
                let rule = if *evenodd { "evenodd, " } else { "" };
                format!("path({rule}\"{data}\")")
            }
        }
    }

    pub fn element(&self, [x, y, width, height]: [f32; 4]) -> String {
        let number = |value: f32| serialize_number(value);
        let center = |at: &Option<[Len; 2]>| {
            let [cx, cy] = at.unwrap_or(
                [Len {
                    px: 0.0,
                    pct: 50.0,
                    expr: 0,
                }; 2],
            );
            [cx.resolve(width), cy.resolve(height)]
        };
        let side = |radius: Radius, near: f32, far: f32, diagonal: f32| match radius {
            Radius::Len(len) => len.resolve(diagonal),
            Radius::Closest => near.abs().min(far.abs()),
            Radius::Farthest => near.abs().max(far.abs()),
        };
        let rule = |evenodd: bool| if evenodd { "evenodd" } else { "nonzero" };
        match self {
            Self::Inset { sides, radii } => {
                let left = sides[3].resolve(width);
                let top = sides[0].resolve(height);
                let right = width - sides[1].resolve(width);
                let bottom = height - sides[2].resolve(height);
                let radii = radii.map(|[rx, ry]| [rx.resolve(width), ry.resolve(height)]);
                format!(
                    "<path d=\"{}\"/>",
                    rounded(
                        [
                            x + left,
                            y + top,
                            (right - left).max(0.0),
                            (bottom - top).max(0.0)
                        ],
                        radii
                    )
                )
            }
            Self::Circle { radius, at } => {
                let [cx, cy] = center(at);
                let diagonal = width.hypot(height) / std::f32::consts::SQRT_2;
                let r = match radius {
                    Radius::Len(len) => len.resolve(diagonal),
                    Radius::Closest => cx
                        .abs()
                        .min((width - cx).abs())
                        .min(cy.abs())
                        .min((height - cy).abs()),
                    Radius::Farthest => cx
                        .abs()
                        .max((width - cx).abs())
                        .max(cy.abs())
                        .max((height - cy).abs()),
                };
                format!(
                    "<circle cx=\"{}\" cy=\"{}\" r=\"{}\"/>",
                    number(x + cx),
                    number(y + cy),
                    number(r)
                )
            }
            Self::Ellipse { radii, at } => {
                let [cx, cy] = center(at);
                format!(
                    "<ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\"/>",
                    number(x + cx),
                    number(y + cy),
                    number(side(radii[0], cx, width - cx, width)),
                    number(side(radii[1], cy, height - cy, height))
                )
            }
            Self::Polygon { evenodd, points } => {
                let points: Vec<String> = points
                    .iter()
                    .map(|[px, py]| {
                        format!(
                            "{},{}",
                            number(x + px.resolve(width)),
                            number(y + py.resolve(height))
                        )
                    })
                    .collect();
                format!(
                    "<polygon points=\"{}\" clip-rule=\"{}\"/>",
                    points.join(" "),
                    rule(*evenodd)
                )
            }
            Self::Path { evenodd, data } => format!(
                "<path d=\"{data}\" transform=\"translate({} {})\" clip-rule=\"{}\"/>",
                number(x),
                number(y),
                rule(*evenodd)
            ),
        }
    }
}

pub fn rounded([x, y, width, height]: [f32; 4], radii: [[f32; 2]; 4]) -> String {
    let fit = |a: f32, b: f32, room: f32| if a + b > room { room / (a + b) } else { 1.0 };
    let scale = fit(radii[0][0], radii[1][0], width)
        .min(fit(radii[3][0], radii[2][0], width))
        .min(fit(radii[0][1], radii[3][1], height))
        .min(fit(radii[1][1], radii[2][1], height));
    let [[a, b], [c, d], [e, f], [g, h]] = radii.map(|corner| corner.map(|r| r * scale));
    let n = |value: f32| serialize_number(value);
    let (right, bottom) = (x + width, y + height);
    format!(
        "M{} {}H{}A{} {} 0 0 1 {} {}V{}A{} {} 0 0 1 {} {}H{}A{} {} 0 0 1 {} {}V{}A{} {} 0 0 1 {} {}Z",
        n(x + a),
        n(y),
        n(right - c),
        n(c),
        n(d),
        n(right),
        n(y + d),
        n(bottom - f),
        n(e),
        n(f),
        n(right - e),
        n(bottom),
        n(x + g),
        n(g),
        n(h),
        n(x),
        n(bottom - h),
        n(y + b),
        n(a),
        n(b),
        n(x + a),
        n(y)
    )
}
