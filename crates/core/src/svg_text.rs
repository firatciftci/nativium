use crate::style::{ComputedStyle, Display};
use crate::svg::{ALIGNMENTS, BaselineShift, Fallback, SvgPaint};
use crate::text::TextMeasurer;
use crate::tree::{Kind, NodeId, NodeVec, Tree};
use crate::values::{self, Rgba, Units};

#[derive(Debug, Clone, PartialEq)]
pub struct Run {
    pub owner: NodeId,
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub ascent: f32,
    pub descent: f32,
    pub local: Option<[f32; 6]>,
    pub paint: Option<[f32; 6]>,
    pub family: String,
    pub size: f32,
    pub weight: u16,
    pub italic: bool,
    pub letter_spacing: f32,
    pub features: String,
    pub fill: Option<Rgba>,
    pub stroke: Option<(Rgba, f32)>,
    pub frame: Frame,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    pub start: usize,
    pub transform: [f32; 6],
    pub cell: [f32; 2],
    pub advance: f32,
    pub angle: f32,
    pub sideways: f32,
    pub letter_spacing: f32,
}

pub fn is_upright(ch: char) -> bool {
    matches!(
        unicode_vo::char_orientation(ch),
        unicode_vo::Orientation::Upright | unicode_vo::Orientation::TransformedOrUpright
    )
}

pub fn addressable(
    tree: &Tree,
    styles: &NodeVec<Option<std::rc::Rc<ComputedStyle>>>,
    root: NodeId,
) -> (Vec<char>, Vec<(NodeId, usize, usize)>) {
    let mut collector = Collector {
        tree,
        styles,
        chars: Vec::new(),
        ranges: Vec::new(),
        space: false,
    };
    collector.walk(root, None);
    if collector.chars.last().is_some_and(|last| last.ch == ' ') {
        collector.chars.pop();
    }
    let count = collector.chars.len();
    (
        collector.chars.into_iter().map(|char| char.ch).collect(),
        collector
            .ranges
            .into_iter()
            .map(|(id, start, end)| (id, start.min(count), end.min(count)))
            .collect(),
    )
}

const IDENTITY: [f32; 6] = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

#[derive(Default, Clone)]
struct Char {
    ch: char,
    owner: NodeId,
    on_path: Option<NodeId>,
    x: Option<f32>,
    y: Option<f32>,
    dx: Option<f32>,
    dy: Option<f32>,
    rotate: Option<f32>,
}

struct Collector<'a> {
    tree: &'a Tree,
    styles: &'a NodeVec<Option<std::rc::Rc<ComputedStyle>>>,
    chars: Vec<Char>,
    ranges: Vec<(NodeId, usize, usize)>,
    space: bool,
}

impl Collector<'_> {
    fn walk(&mut self, id: NodeId, on_path: Option<NodeId>) {
        let start = self.chars.len();
        for child in self.tree.children(id) {
            match &self.tree.node(child).kind {
                Kind::Text(text) => {
                    for ch in text.chars() {
                        let ch = if ch.is_whitespace() { ' ' } else { ch };
                        if ch == ' ' && (self.space || self.chars.is_empty()) {
                            continue;
                        }
                        self.space = ch == ' ';
                        self.chars.push(Char {
                            ch,
                            owner: id,
                            on_path,
                            ..Char::default()
                        });
                    }
                }
                Kind::Element(element)
                    if matches!(element.tag.as_str(), "tspan" | "textPath" | "a")
                        && self
                            .styles
                            .get(child)
                            .and_then(Option::as_ref)
                            .is_some_and(|style| style.display != Display::None) =>
                {
                    let on_path = if element.tag == "textPath" {
                        Some(child)
                    } else {
                        on_path
                    };
                    self.walk(child, on_path);
                }
                _ => {}
            }
        }
        self.ranges.push((id, start, self.chars.len()));
    }
}

fn numbers(value: Option<&str>, units: &Units, reference: f32) -> Vec<f32> {
    value
        .unwrap_or_default()
        .split([',', ' ', '\t', '\n', '\r'])
        .filter(|part| !part.is_empty())
        .filter_map(|part| match values::number_or_length(part, units)? {
            Ok(number) => Some(number),
            Err(len) => Some(len.resolve(reference)),
        })
        .collect()
}

fn color(paint: &SvgPaint, opacity: f32, current: Rgba) -> Option<Rgba> {
    let color = match paint {
        SvgPaint::None | SvgPaint::Url(_, None | Some(Fallback::None)) => return None,
        SvgPaint::Color(color) | SvgPaint::Url(_, Some(Fallback::Color(color))) => {
            color.resolve(current)
        }
    };
    Some(Rgba {
        a: color.a * opacity,
        ..color
    })
}

fn baseline_shift(kind: u8, ascent: f32, descent: f32, x_height: f32) -> f32 {
    let offset = match kind {
        2 | 8 => -descent,
        3 => x_height / 2.0,
        4 => (ascent - descent) / 2.0,
        5 => ascent / 2.0,
        6 => ascent * 0.8,
        7 => ascent,
        _ => 0.0,
    };
    (offset * 64.0).round() / 64.0
}

#[derive(Clone, Copy)]
enum Curve {
    Line([f32; 2], [f32; 2]),
    Quad([f32; 2], [f32; 2], [f32; 2]),
    Cubic([f32; 2], [f32; 2], [f32; 2], [f32; 2]),
}

impl Curve {
    fn point(self, t: f32) -> [f32; 2] {
        let u = 1.0 - t;
        match self {
            Self::Line(a, b) => [0, 1].map(|i| u * a[i] + t * b[i]),
            Self::Quad(a, b, c) => [0, 1].map(|i| u * u * a[i] + 2.0 * u * t * b[i] + t * t * c[i]),
            Self::Cubic(a, b, c, d) => [0, 1].map(|i| {
                u * u * u * a[i]
                    + 3.0 * u * u * t * b[i]
                    + 3.0 * u * t * t * c[i]
                    + t * t * t * d[i]
            }),
        }
    }

    fn tangent(self, t: f32) -> [f32; 2] {
        let u = 1.0 - t;
        match self {
            Self::Line(a, b) => [0, 1].map(|i| b[i] - a[i]),
            Self::Quad(a, b, c) => [0, 1].map(|i| u * (b[i] - a[i]) + t * (c[i] - b[i])),
            Self::Cubic(a, b, c, d) => [0, 1].map(|i| {
                u * u * (b[i] - a[i]) + 2.0 * u * t * (c[i] - b[i]) + t * t * (d[i] - c[i])
            }),
        }
    }
}

fn split(curve: Curve, from: f32, to: f32, depth: u8, ends: &mut Vec<f32>) {
    let far =
        |point: [f32; 2], x: f32, y: f32| (point[0] - x).abs().max((point[1] - y).abs()) > 0.5;
    let lerp =
        |a: [f32; 2], b: [f32; 2], t: f32| [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    let half = |a: [f32; 2], b: [f32; 2]| lerp(a, b, 0.5);
    let curvy = match curve {
        Curve::Line(..) => false,
        Curve::Quad(a, b, c) => far(
            [b[0] / 2.0, b[1] / 2.0],
            (a[0] + c[0]) / 4.0,
            (a[1] + c[1]) / 4.0,
        ),
        Curve::Cubic(a, b, c, d) => {
            let [x1, y1] = lerp(a, d, 1.0 / 3.0);
            let [x2, y2] = lerp(a, d, 2.0 / 3.0);
            far(b, x1, y1) || far(c, x2, y2)
        }
    };
    if depth > 20 || !curvy {
        ends.push(to);
        return;
    }
    let middle = (from + to) / 2.0;
    let (left, right) = match curve {
        Curve::Line(..) => (curve, curve),
        Curve::Quad(a, b, c) => {
            let (ab, bc) = (half(a, b), half(b, c));
            let m = half(ab, bc);
            (Curve::Quad(a, ab, m), Curve::Quad(m, bc, c))
        }
        Curve::Cubic(a, b, c, d) => {
            let (ab, bc, cd) = (half(a, b), half(b, c), half(c, d));
            let (abc, bcd) = (half(ab, bc), half(bc, cd));
            let m = half(abc, bcd);
            (Curve::Cubic(a, ab, abc, m), Curve::Cubic(m, bcd, cd, d))
        }
    };
    split(left, from, middle, depth + 1, ends);
    split(right, middle, to, depth + 1, ends);
}

struct Polyline {
    points: Vec<[f32; 2]>,
    lengths: Vec<f32>,
    marks: Vec<Option<(usize, f32)>>,
    curves: Vec<Curve>,
}

impl Polyline {
    fn new(data: &str) -> Self {
        let mut line = Self {
            points: Vec::new(),
            lengths: Vec::new(),
            marks: Vec::new(),
            curves: Vec::new(),
        };
        let mut breaks = Vec::new();
        let mut current = [0.0f32; 2];
        let add = |line: &mut Self, curve: Curve| {
            line.curves.push(curve);
            let index = line.curves.len() - 1;
            let mut ends = Vec::new();
            split(curve, 0.0, 1.0, 0, &mut ends);
            for t in ends {
                line.points.push(curve.point(t));
                line.marks.push(Some((index, t)));
            }
        };
        for segment in svgtypes::SimplifyingPathParser::from(data) {
            let Ok(segment) = segment else { break };
            let point = |x: f64, y: f64| [x as f32, y as f32];
            current = match segment {
                svgtypes::SimplePathSegment::MoveTo { x, y } => {
                    breaks.push(line.points.len());
                    line.points.push(point(x, y));
                    line.marks.push(None);
                    point(x, y)
                }
                svgtypes::SimplePathSegment::LineTo { x, y } => {
                    add(&mut line, Curve::Line(current, point(x, y)));
                    point(x, y)
                }
                svgtypes::SimplePathSegment::Quadratic { x1, y1, x, y } => {
                    add(&mut line, Curve::Quad(current, point(x1, y1), point(x, y)));
                    point(x, y)
                }
                svgtypes::SimplePathSegment::CurveTo {
                    x1,
                    y1,
                    x2,
                    y2,
                    x,
                    y,
                } => {
                    let curve = Curve::Cubic(current, point(x1, y1), point(x2, y2), point(x, y));
                    add(&mut line, curve);
                    point(x, y)
                }
                svgtypes::SimplePathSegment::ClosePath => {
                    let start = breaks.last().and_then(|&at| line.points.get(at)).copied();
                    if let Some(start) = start {
                        add(&mut line, Curve::Line(current, start));
                    }
                    start.unwrap_or(current)
                }
            };
        }
        line.lengths.push(0.0);
        for (index, pair) in line.points.windows(2).enumerate() {
            let step = if breaks.contains(&(index + 1)) {
                0.0
            } else {
                (pair[1][0] - pair[0][0]).hypot(pair[1][1] - pair[0][1])
            };
            line.lengths.push(line.lengths[index] + step);
        }
        line
    }

    fn total(&self) -> f32 {
        self.lengths.last().copied().unwrap_or(0.0)
    }

    fn at(&self, distance: f32) -> Option<([f32; 2], f32)> {
        if distance < 0.0 || distance > self.total() || self.points.len() < 2 {
            return None;
        }
        let index = self
            .lengths
            .partition_point(|&length| length < distance)
            .clamp(1, self.points.len() - 1);
        let (a, b) = (self.points[index - 1], self.points[index]);
        let span = self.lengths[index] - self.lengths[index - 1];
        let fraction = if span > 0.0 {
            (distance - self.lengths[index - 1]) / span
        } else {
            0.0
        };
        let chord = (b[1] - a[1]).atan2(b[0] - a[0]).to_degrees();
        let Some((curve, end)) = self.marks[index] else {
            return Some((
                [
                    a[0] + (b[0] - a[0]) * fraction,
                    a[1] + (b[1] - a[1]) * fraction,
                ],
                chord,
            ));
        };
        let begin = match self.marks[index - 1] {
            Some((previous, t)) if previous == curve => t,
            _ => 0.0,
        };
        let t = begin + (end - begin) * fraction;
        let curve = self.curves[curve];
        let [dx, dy] = curve.tangent(t);
        let angle = if dx == 0.0 && dy == 0.0 {
            chord
        } else {
            dy.atan2(dx).to_degrees()
        };
        Some((curve.point(t), angle))
    }
}

struct TextLength {
    start: usize,
    end: usize,
    length: f32,
    glyphs: bool,
}

#[derive(Clone, Copy, PartialEq)]
enum Turn {
    None,
    Upright,
    Right,
    Left,
}

fn turn(ch: char, mode: u8, orientation: u8) -> Turn {
    match (mode, orientation) {
        (0, _) => Turn::None,
        (4, _) => Turn::Left,
        (3, _) | (_, 2) => Turn::Right,
        (_, 1) => Turn::Upright,
        _ if is_upright(ch) => Turn::Upright,
        _ => Turn::Right,
    }
}

#[derive(Clone, Copy)]
struct Flow {
    axis: usize,
    sign: f32,
}

impl Flow {
    fn of(self, pos: [f32; 2]) -> f32 {
        self.sign * pos[self.axis]
    }

    fn add(self, pos: &mut [f32; 2], delta: f32) {
        pos[self.axis] += self.sign * delta;
    }
}

struct Placed {
    run: Run,
    start: usize,
    count: usize,
    first: Char,
    turn: Turn,
    css: [f32; 2],
    pos: [f32; 2],
    measured: f32,
    glyph: f32,
    extra: f32,
    scale: f32,
    stretch: [f32; 2],
    baseline: f32,
    drop: f32,
    central: bool,
    resolved: bool,
    anchored: bool,
    chunk: bool,
    path_start: bool,
    hidden: bool,
}

impl Placed {
    fn width(&self) -> f32 {
        self.measured + (self.count as f32 - 1.0) * self.extra
    }

    fn advance(&self) -> f32 {
        self.width() * self.scale
    }
}

fn stretch(placed: &mut [Placed], flow: Flow, length: &TextLength, starts: &mut Vec<usize>) {
    let range = length.start..length.end;
    let (mut a, mut b) = (f32::INFINITY, f32::NEG_INFINITY);
    let mut last = None;
    for (index, item) in placed.iter().enumerate() {
        if range.contains(&item.start) {
            a = a.min(flow.of(item.pos));
            b = b.max(flow.of(item.pos) + item.advance());
            last = Some(index);
        }
    }
    let Some(last) = last else {
        return;
    };
    let delta = length.length - (b - a);
    let members = placed.iter_mut().filter(|item| range.contains(&item.start));
    let shift = if length.glyphs {
        if a >= b {
            return;
        }
        let factor = length.length / (b - a);
        for item in members {
            let moved = (flow.of(item.pos) - a) * (factor - 1.0);
            flow.add(&mut item.stretch, moved);
            flow.add(&mut item.pos, moved);
            if item.resolved {
                item.extra += (factor - 1.0) * (item.measured / item.count as f32 + item.extra);
            } else {
                item.scale *= factor;
            }
            item.resolved = true;
        }
        delta
    } else {
        let members: Vec<&mut Placed> = members.collect();
        let loose: usize = members
            .iter()
            .filter(|item| !item.resolved)
            .map(|item| item.count)
            .sum();
        let nested = starts.iter().filter(|start| range.contains(start)).count();
        let n = (loose + nested) as f32 - 1.0;
        let step = if n == 0.0 { 0.0 } else { delta / n };
        let mut shift = 0.0;
        for item in members {
            flow.add(&mut item.pos, shift);
            flow.add(&mut item.stretch, shift);
            if !item.resolved {
                item.extra += step / item.scale;
                shift += step * item.count as f32;
            } else if starts.contains(&item.start) {
                shift += step;
            }
            item.resolved = true;
        }
        shift
    };
    for item in placed[last + 1..]
        .iter_mut()
        .take_while(|item| !item.anchored)
    {
        flow.add(&mut item.pos, shift);
    }
    starts.retain(|start| !range.contains(start));
    starts.push(length.start);
}

fn turned(item: &Placed) -> (Option<[f32; 6]>, Option<[f32; 6]>) {
    let [x, y] = item.pos;
    let scale = item.scale;
    let rotate = item.first.rotate.filter(|&rotate| rotate != 0.0);
    let (base, center) = match item.turn {
        Turn::None => {
            let y = y + item.baseline;
            (
                (scale != 1.0).then_some([scale, 0.0, 0.0, 1.0, x - scale * x, 0.0]),
                [x, y],
            )
        }
        Turn::Upright => (
            (scale != 1.0).then_some([1.0, 0.0, 0.0, scale, 0.0, y - scale * y]),
            [x, y],
        ),
        Turn::Right | Turn::Left => {
            let right = item.turn == Turn::Right;
            let sign = if right { 1.0 } else { -1.0 };
            let line = x - sign * item.baseline;
            let base = crate::vector::concat(
                &[0.0, sign, -sign, 0.0, line, y],
                &[scale, 0.0, 0.0, 1.0, 0.0, 0.0],
            );
            (Some(base), [line, y])
        }
    };
    let Some(rotate) = rotate else {
        return (base, None);
    };
    let [x, y] = match item.turn {
        Turn::None => center,
        _ => {
            let (ascent, descent) = (item.run.ascent, item.run.descent);
            let drop = if item.central {
                (ascent + descent) / 2.0
            } else {
                descent
            };
            let top = if item.turn == Turn::Left {
                y - item.advance()
            } else {
                y
            };
            [x - drop, top + ascent]
        }
    };
    let (sin, cos) = rotate.to_radians().sin_cos();
    let turn = [
        cos,
        sin,
        -sin,
        cos,
        x - cos * x + sin * y,
        y - sin * x - cos * y,
    ];
    let Some(base) = base else {
        return (Some(turn), None);
    };
    let paint = (item.turn == Turn::None).then(|| crate::vector::concat(&base, &turn));
    (Some(crate::vector::concat(&turn, &base)), paint)
}

pub fn layout(
    tree: &Tree,
    styles: &NodeVec<Option<std::rc::Rc<ComputedStyle>>>,
    id: NodeId,
    viewport: [f32; 2],
    measurer: &dyn TextMeasurer,
) -> Vec<Run> {
    let style_of = |id: NodeId| styles.get(id).and_then(Option::as_deref);
    let mode = style_of(id).map_or(0, |style| style.svg.writing_mode);
    let flow = match mode {
        0 => Flow { axis: 0, sign: 1.0 },
        4 => Flow {
            axis: 1,
            sign: -1.0,
        },
        _ => Flow { axis: 1, sign: 1.0 },
    };
    let mut collector = Collector {
        tree,
        styles,
        chars: Vec::new(),
        ranges: Vec::new(),
        space: false,
    };
    collector.walk(id, None);
    let Collector {
        mut chars,
        mut ranges,
        ..
    } = collector;
    if chars.last().is_some_and(|last| last.ch == ' ') {
        chars.pop();
    }
    let quarter = match mode {
        0 => 0.0,
        4 => -90.0,
        _ => 90.0,
    };
    let mut lengths: Vec<TextLength> = Vec::new();
    for &(element, start, end) in &ranges {
        let end = end.min(chars.len());
        let (Some(node), Some(style)) = (tree.element(element), style_of(element)) else {
            continue;
        };
        if start >= end || !matches!(node.tag.as_str(), "text" | "tspan" | "textPath") {
            continue;
        }
        let units = Units::viewport(viewport, style.font_size);
        let length = numbers(node.attr("textLength"), &units, viewport[0])
            .first()
            .copied()
            .unwrap_or(0.0);
        if length > 0.0 && length.is_finite() {
            lengths.push(TextLength {
                start,
                end,
                length,
                glyphs: node.attr("lengthAdjust") == Some("spacingAndGlyphs"),
            });
        }
    }
    ranges.reverse();
    for (element, start, end) in ranges {
        let (Some(node), Some(style)) = (tree.element(element), style_of(element)) else {
            continue;
        };
        let end = end.min(chars.len());
        if start >= end {
            continue;
        }
        let units = Units::viewport(viewport, style.font_size);
        let list = |name: &str, reference: f32| numbers(node.attr(name), &units, reference);
        let assign = |chars: &mut [Char], values: Vec<f32>, set: fn(&mut Char, f32)| {
            for (char, value) in chars.iter_mut().zip(values) {
                set(char, value);
            }
        };
        if node.tag != "textPath" {
            assign(&mut chars[start..end], list("x", viewport[0]), |c, v| {
                c.x = Some(v)
            });
            assign(&mut chars[start..end], list("y", viewport[1]), |c, v| {
                c.y = Some(v)
            });
        }
        assign(&mut chars[start..end], list("dx", viewport[0]), |c, v| {
            c.dx = Some(v)
        });
        assign(&mut chars[start..end], list("dy", viewport[1]), |c, v| {
            c.dy = Some(v)
        });
        let rotate = list("rotate", 0.0);
        if let Some(&last) = rotate.last() {
            for (index, char) in chars[start..end].iter_mut().enumerate() {
                char.rotate = Some(rotate.get(index).copied().unwrap_or(last));
            }
        }
    }
    struct Pending {
        owner: NodeId,
        start: usize,
        text: String,
        first: Char,
        turn: Turn,
    }
    let nested: Vec<usize> = lengths
        .iter()
        .enumerate()
        .filter(|(index, inner)| {
            lengths[index + 1..]
                .iter()
                .any(|outer| outer.start <= inner.start && inner.end <= outer.end)
        })
        .map(|(_, inner)| inner.start + 1)
        .collect();
    let mut pending: Vec<Pending> = Vec::new();
    for (index, char) in chars.into_iter().enumerate() {
        let orientation = style_of(char.owner).map_or(0, |style| style.svg.text_orientation);
        let turn = turn(char.ch, mode, orientation);
        let separate = nested.contains(&index)
            || lengths
                .iter()
                .any(|length| !length.glyphs && (length.start..length.end).contains(&index))
            || turn == Turn::Upright
            || char.x.is_some()
            || char.y.is_some()
            || char.dx.is_some_and(|dx| dx != 0.0)
            || char.dy.is_some_and(|dy| dy != 0.0)
            || char.rotate.is_some_and(|rotate| rotate != 0.0)
            || char.on_path.is_some();
        match pending.last_mut() {
            Some(last)
                if !separate
                    && last.owner == char.owner
                    && last.turn == turn
                    && last.first.on_path.is_none()
                    && last.first.rotate.is_none_or(|rotate| rotate == 0.0) =>
            {
                last.text.push(char.ch);
            }
            _ => pending.push(Pending {
                owner: char.owner,
                start: index,
                text: char.ch.to_string(),
                first: char,
                turn,
            }),
        }
    }
    let dominant = |mut at: NodeId| loop {
        match style_of(at).map_or(0, |style| style.svg.baseline) {
            10 | 11 => match tree.node(at).parent {
                Some(parent) => at = parent,
                None => break 0,
            },
            9 => break 0,
            kind => break kind,
        }
    };
    let line = dominant(id);
    let mut upright: Vec<(NodeId, ComputedStyle)> = Vec::new();
    let mut placed: Vec<Placed> = Vec::new();
    let mut cursor = 0.0f32;
    for piece in pending {
        let Some(style) = style_of(piece.owner) else {
            continue;
        };
        let style = if piece.turn == Turn::Upright {
            let at = upright
                .iter()
                .position(|(owner, _)| *owner == piece.owner)
                .unwrap_or_else(|| {
                    let mut vertical = style.clone();
                    vertical.font_settings = if style.font_settings.is_empty() {
                        "vert=1".into()
                    } else {
                        format!("{},vert=1", style.font_settings).into()
                    };
                    upright.push((piece.owner, vertical));
                    upright.len() - 1
                });
            &upright[at].1
        } else {
            style
        };
        let measured = measurer.measure(&piece.text, style);
        let metrics = crate::text::Measured {
            width: measured.width,
            vertical: measured.vertical,
            ..measurer.measure("", style)
        };
        let svg = &style.svg;
        let previous = placed.last().map(|item| item.first.on_path);
        let path_start = piece.first.on_path.is_some()
            && previous.is_none_or(|path| path != piece.first.on_path);
        let anchored =
            previous.is_none() || piece.first.x.is_some() || piece.first.y.is_some() || path_start;
        let chunk = anchored || previous.flatten().is_some() && piece.first.on_path.is_none();
        let sideways = mode >= 3 || svg.text_orientation == 2;
        let natural = if piece.turn != Turn::None && !sideways {
            4
        } else {
            0
        };
        let own = dominant(piece.owner);
        let kind = if own == 0 { natural } else { own };
        let offset =
            |kind: u8| baseline_shift(kind, metrics.ascent, metrics.descent, metrics.x_height);
        let aligned = match (own, line) {
            (0, 0) => natural,
            (0, line) => line,
            _ => kind,
        };
        let align = match ALIGNMENTS[usize::from(svg.alignment)].1 {
            0 => 0.0,
            target => offset(target) - offset(kind),
        };
        let mut rise = 0.0;
        let mut at = Some(piece.owner);
        while let Some(node) = at {
            if let Some(style) = style_of(node) {
                rise += match style.svg.baseline_shift {
                    BaselineShift::Len(len) => len.resolve(style.font_size),
                    shift => {
                        let font = measurer.measure("", style);
                        let half = (font.ascent + font.descent) / 2.0;
                        if shift == BaselineShift::Sub {
                            -half
                        } else {
                            half
                        }
                    }
                };
            }
            at = (node != id).then(|| tree.node(node).parent).flatten();
        }
        let (measured, glyph) = if piece.turn == Turn::Upright {
            let vertical = if metrics.vertical > 0.0 {
                metrics.vertical
            } else {
                metrics.ascent + metrics.descent
            };
            (
                vertical + style.letter_spacing,
                metrics.width - style.letter_spacing,
            )
        } else {
            (metrics.width, metrics.width)
        };
        let css = match mode {
            0 => [cursor, 0.0],
            4 => [0.0, -cursor],
            _ => [0.0, cursor],
        };
        placed.push(Placed {
            run: Run {
                owner: piece.owner,
                text: piece.text,
                x: 0.0,
                y: 0.0,
                width: glyph,
                ascent: metrics.ascent,
                descent: metrics.descent,
                local: None,
                paint: None,
                family: style.font_family.to_string(),
                size: style.font_size,
                weight: style.font_weight.round() as u16,
                italic: style.italic,
                letter_spacing: style.letter_spacing,
                features: style.font_settings.to_string(),
                fill: color(&svg.fill, svg.fill_opacity, style.color),
                stroke: color(&svg.stroke, svg.stroke_opacity, style.color)
                    .map(|color| (color, svg.stroke_width.resolve(viewport[0]))),
                frame: Frame {
                    start: piece.start,
                    transform: IDENTITY,
                    cell: [0.0; 2],
                    advance: 0.0,
                    angle: piece.first.rotate.unwrap_or(0.0),
                    sideways: quarter,
                    letter_spacing: style.letter_spacing,
                },
            },
            start: piece.start,
            count: 0,
            first: piece.first,
            turn: piece.turn,
            css,
            pos: [0.0; 2],
            measured,
            glyph,
            extra: 0.0,
            scale: 1.0,
            stretch: [0.0; 2],
            baseline: offset(kind),
            drop: offset(aligned) - offset(kind) + align - rise,
            central: kind == 4,
            resolved: false,
            anchored,
            chunk,
            path_start,
            hidden: false,
        });
        cursor += measured;
    }
    let mut shift = [0.0f32; 2];
    for item in &mut placed {
        item.count = item.run.text.chars().count();
        let first = &item.first;
        if first.x.is_some() {
            shift[0] = 0.0;
        }
        if first.y.is_some() {
            shift[1] = 0.0;
        }
        if item.path_start {
            shift = [0.0; 2];
        }
        shift[0] += first.dx.unwrap_or(0.0);
        shift[1] += first.dy.unwrap_or(0.0);
        item.pos = [item.css[0] + shift[0], item.css[1] + shift[1]];
    }
    let mut starts = Vec::new();
    for length in &lengths {
        stretch(&mut placed, flow, length, &mut starts);
    }
    let mut shift = [0.0f32; 2];
    for item in &mut placed {
        for (axis, value) in [item.first.x, item.first.y].into_iter().enumerate() {
            if let Some(value) = value {
                shift[axis] = value - item.css[axis] - item.stretch[axis];
            }
        }
        if item.path_start {
            shift[1 - flow.axis] = 0.0;
        }
        item.pos[0] += shift[0];
        item.pos[1] += shift[1];
        match (flow.axis, mode) {
            (0, _) => item.pos[1] += item.drop,
            (_, 4) => item.pos[0] += item.drop,
            _ => item.pos[0] -= item.drop,
        }
        item.run.width = if item.turn == Turn::Upright {
            item.glyph
        } else {
            item.width()
        };
        item.run.letter_spacing += item.extra;
    }
    let mut start = 0;
    while start < placed.len() {
        let end = placed[start + 1..]
            .iter()
            .position(|item| item.chunk)
            .map_or(placed.len(), |at| start + 1 + at);
        if placed[start].first.on_path.is_none() {
            let (mut a, mut b) = (f32::INFINITY, f32::NEG_INFINITY);
            for item in &placed[start..end] {
                a = a.min(flow.of(item.pos));
                b = b.max(flow.of(item.pos) + item.advance());
            }
            let anchor = style_of(placed[start].run.owner).map_or(0, |style| style.svg.text_anchor);
            let shift = flow.of(placed[start].pos)
                - match anchor {
                    1 => (a + b) / 2.0,
                    2 => b,
                    _ => a,
                };
            for item in &mut placed[start..end] {
                flow.add(&mut item.pos, shift);
            }
        }
        start = end;
    }
    let mut paths: Vec<NodeId> = placed
        .iter()
        .filter_map(|item| item.first.on_path)
        .collect();
    paths.dedup();
    for path in paths {
        let Some(node) = tree.element(path) else {
            continue;
        };
        let units = Units::viewport(
            viewport,
            style_of(path).map_or(16.0, |style| style.font_size),
        );
        let data = node
            .attr("href")
            .or_else(|| node.attr("xlink:href"))
            .map(|href| href.trim().trim_start_matches('#'))
            .and_then(|name| crate::vector::first_by_id(tree, path, name))
            .filter(|&target| tree.element(target).is_some_and(|element| element.svg))
            .and_then(|target| style_of(target)?.svg.d.clone());
        let line = data.map(|data| Polyline::new(&data));
        let members = placed
            .iter_mut()
            .filter(|item| item.first.on_path == Some(path));
        let Some(line) = line else {
            for item in members {
                item.hidden = true;
            }
            continue;
        };
        let members: Vec<&mut Placed> = members.collect();
        let origin = members.first().map_or(0.0, |item| flow.of(item.pos));
        let total = members
            .last()
            .map_or(0.0, |item| flow.of(item.pos) + item.advance())
            - origin;
        let offset = numbers(node.attr("startOffset"), &units, line.total())
            .first()
            .copied()
            .unwrap_or(0.0)
            - match style_of(path).map_or(0, |style| style.svg.text_anchor) {
                1 => total / 2.0,
                2 => total,
                _ => 0.0,
            };
        for item in members {
            let middle = offset + flow.of(item.pos) - origin + item.advance() / 2.0;
            let Some(([px, py], angle)) = line.at(middle) else {
                item.hidden = true;
                continue;
            };
            let upright = item.turn == Turn::Upright;
            let (sin, cos) = (angle - if upright { 90.0 } else { 0.0 })
                .to_radians()
                .sin_cos();
            let turn = [cos, sin, -sin, cos, px, py];
            let cross = item.pos[1 - flow.axis];
            item.run.frame.angle = angle - quarter;
            if upright {
                item.run.local = Some(crate::vector::concat(
                    &turn,
                    &[1.0, 0.0, 0.0, item.scale, 0.0, 0.0],
                ));
                item.pos = [cross, -item.measured / 2.0];
            } else {
                item.run.local = Some(crate::vector::concat(
                    &turn,
                    &[item.scale, 0.0, 0.0, 1.0, 0.0, 0.0],
                ));
                item.run.x = -item.run.width / 2.0;
                item.run.y = item.baseline + if flow.axis == 1 { -cross } else { cross };
            }
        }
    }
    placed
        .into_iter()
        .filter(|item| !item.hidden)
        .map(|mut item| {
            let [x, y] = item.pos;
            if item.first.on_path.is_none() {
                (item.run.local, item.run.paint) = turned(&item);
            }
            let geometry = item.run.local.unwrap_or(IDENTITY);
            match (item.first.on_path, item.turn) {
                (None, Turn::None) => {
                    item.run.x = x;
                    item.run.y = y + item.baseline;
                }
                (_, Turn::Upright) => {
                    let (ascent, descent) = (item.run.ascent, item.run.descent);
                    let center = x - item.baseline + (ascent - descent) / 2.0;
                    item.run.x = center - item.glyph / 2.0;
                    item.run.y = y + ascent;
                    item.run.descent = item.measured - ascent;
                    item.run.letter_spacing = 0.0;
                    item.run.frame.transform =
                        crate::vector::concat(&geometry, &[0.0, 1.0, -1.0, 0.0, x, y]);
                    item.run.frame.cell =
                        [x - center - item.glyph / 2.0, x - center + item.glyph / 2.0];
                    item.run.frame.advance = item.measured;
                    return item.run;
                }
                _ => {}
            }
            item.run.frame.transform = crate::vector::concat(
                &geometry,
                &[1.0, 0.0, 0.0, 1.0, item.run.x, item.run.y - item.baseline],
            );
            item.run.frame.cell = [
                item.baseline - item.run.ascent,
                item.baseline + item.run.descent,
            ];
            item.run.frame.advance = item.width();
            item.run
        })
        .collect()
}
