use std::rc::Rc;

use crate::layout::RenderNode;
use crate::offset;
use crate::paint::{self, Matrix, Paint, position, position_css, words};
use crate::shape::{self, BOXES, ClipShape, Shape};
use crate::style::{ComputedStyle, Display, Position};
use crate::svg_path::{self, P, Verb};
use crate::tree::NodeId;
use crate::values::{self, Len, Units, serialize_number};

const SIZES: [&str; 5] = [
    "closest-side",
    "closest-corner",
    "farthest-side",
    "farthest-corner",
    "sides",
];
const MARGIN_BOX: u8 = 3;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ray {
    pub angle: f32,
    pub size: u8,
    pub contain: bool,
    pub at: Option<[Len; 2]>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum OffsetPath {
    Ray(Ray, u8),
    Url(Rc<str>, u8),
    Shape(ClipShape),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum OffsetPosition {
    Normal,
    Auto,
    At([Len; 2]),
}

pub struct Context {
    pub element: P,
    pub size: P,
    pub container: P,
    pub border: [f32; 4],
    pub padding: [f32; 4],
    pub radii: [[f32; 2]; 4],
    pub url: Vec<Verb>,
}

pub const NAMES: [&str; 5] = [
    "offset-path",
    "offset-distance",
    "offset-position",
    "offset-anchor",
    "offset-rotate",
];

fn ray(inner: &str, units: &Units) -> Option<Ray> {
    let parts = words(inner);
    let mut out = Ray {
        angle: f32::NAN,
        size: u8::MAX,
        contain: false,
        at: None,
    };
    let mut index = 0;
    while let Some(&word) = parts.get(index) {
        index += 1;
        if word.eq_ignore_ascii_case("at") {
            if out.at.is_some() || index >= parts.len() {
                return None;
            }
            let rest = &parts[index..];
            let end = (1..=rest.len().min(4))
                .rev()
                .find(|&count| position(&rest[..count].join(" "), units).is_some())?;
            out.at = position(&rest[..end].join(" "), units);
            index += end;
        } else if word.eq_ignore_ascii_case("contain") && !out.contain {
            out.contain = true;
        } else if let Some(size) = SIZES
            .iter()
            .position(|name| name.eq_ignore_ascii_case(word))
        {
            if out.size != u8::MAX {
                return None;
            }
            out.size = u8::try_from(size).ok()?;
        } else if out.angle.is_nan() {
            out.angle = paint::angle(word)?;
        } else {
            return None;
        }
    }
    if out.angle.is_nan() {
        return None;
    }
    if out.size == u8::MAX {
        out.size = 0;
    }
    Some(out)
}

fn coord_box(word: &str) -> Option<u8> {
    let index = BOXES
        .iter()
        .position(|name| name.eq_ignore_ascii_case(word))?;
    let index = u8::try_from(index).ok()?;
    (index != MARGIN_BOX).then_some(index)
}

pub fn parse_path(value: &str, units: &Units) -> Option<Option<OffsetPath>> {
    let value = value.trim();
    if value.eq_ignore_ascii_case("none") {
        return Some(None);
    }
    let parts = words(value);
    let (function, boxes): (Vec<&str>, Vec<&str>) =
        parts.iter().partition(|word| word.contains('('));
    let reference = match boxes.as_slice() {
        [] => 0,
        [word] => coord_box(word)?,
        _ => return None,
    };
    let Some(&function) = function.first() else {
        let mut clip = shape::parse(value, units)?;
        clip.reference = reference;
        return Some(Some(OffsetPath::Shape(clip)));
    };
    let open = function.find('(')?;
    let name = function[..open].to_ascii_lowercase();
    let inner = function[open + 1..].strip_suffix(')')?.trim();
    match name.as_str() {
        "ray" => Some(Some(OffsetPath::Ray(ray(inner, units)?, reference))),
        "url" => {
            let target = inner
                .strip_prefix('"')
                .and_then(|rest| rest.strip_suffix('"'))
                .or_else(|| {
                    inner
                        .strip_prefix('\'')
                        .and_then(|rest| rest.strip_suffix('\''))
                })
                .unwrap_or(inner);
            Some(Some(OffsetPath::Url(Rc::from(target), reference)))
        }
        _ => {
            let clip = shape::parse(function, units)?;
            if let Some(Shape::Path { evenodd: true, .. }) = clip.shape {
                return None;
            }
            Some(Some(OffsetPath::Shape(ClipShape {
                shape: clip.shape,
                reference,
            })))
        }
    }
}

fn with_box(text: String, reference: u8) -> String {
    if reference == 0 {
        text
    } else {
        format!("{text} {}", BOXES[usize::from(reference)])
    }
}

pub fn path_css(path: Option<&OffsetPath>) -> String {
    match path {
        None => "none".to_owned(),
        Some(OffsetPath::Ray(ray, reference)) => {
            let mut out = format!("ray({}deg", serialize_number(ray.angle));
            if ray.size != 0 {
                out.push(' ');
                out.push_str(SIZES[usize::from(ray.size)]);
            }
            if ray.contain {
                out.push_str(" contain");
            }
            if let Some(at) = ray.at {
                out.push_str(" at ");
                out.push_str(&position_css(at));
            }
            out.push(')');
            with_box(out, *reference)
        }
        Some(OffsetPath::Url(target, reference)) => {
            with_box(format!("url(\"{target}\")"), *reference)
        }
        Some(OffsetPath::Shape(clip)) => clip.css(),
    }
}

pub fn parse_position(value: &str, units: &Units, auto_only: bool) -> Option<OffsetPosition> {
    match value.trim().to_ascii_lowercase().as_str() {
        "auto" => Some(OffsetPosition::Auto),
        "normal" if !auto_only => Some(OffsetPosition::Normal),
        _ => position(value, units).map(OffsetPosition::At),
    }
}

pub fn position_value_css(value: OffsetPosition) -> String {
    match value {
        OffsetPosition::Normal => "normal".to_owned(),
        OffsetPosition::Auto => "auto".to_owned(),
        OffsetPosition::At(at) => position_css(at),
    }
}

pub fn parse_rotate(value: &str) -> Option<(bool, f32)> {
    let mut keyword: Option<f32> = None;
    let mut angle: Option<f32> = None;
    for word in words(value) {
        match word.to_ascii_lowercase().as_str() {
            "auto" if keyword.is_none() => keyword = Some(0.0),
            "reverse" if keyword.is_none() => keyword = Some(180.0),
            _ if angle.is_none() => angle = Some(paint::angle(word)?),
            _ => return None,
        }
    }
    match (keyword, angle) {
        (None, None) => None,
        (Some(turn), angle) => Some((true, turn + angle.unwrap_or(0.0))),
        (None, Some(angle)) => Some((false, angle)),
    }
}

pub fn rotate_css((auto, degrees): (bool, f32)) -> String {
    let angle = format!("{}deg", serialize_number(degrees));
    if auto { format!("auto {angle}") } else { angle }
}

fn is_position_part(word: &str, units: &Units) -> bool {
    paint::is_position_word(word, units)
}

pub fn expand(value: &str, units: &Units, keyword: bool) -> Option<Vec<(String, String)>> {
    let pair = |name: &str, text: &str| (name.to_owned(), text.to_owned());
    if keyword {
        return Some(NAMES.iter().map(|name| pair(name, value)).collect());
    }
    let (main, anchor) = match values::split_top_level(value, '/').as_slice() {
        [main] => (main.trim(), "auto"),
        [main, anchor] => (main.trim(), anchor.trim()),
        _ => return None,
    };
    parse_position(anchor, units, true)?;
    let parts = words(main);
    let mut index = 0;
    let mut offset_position = "normal".to_owned();
    if let Some(&first) = parts.first() {
        if first.eq_ignore_ascii_case("auto") || first.eq_ignore_ascii_case("normal") {
            offset_position = first.to_owned();
            index = 1;
        } else {
            let count = parts
                .iter()
                .take(4)
                .take_while(|word| is_position_part(word, units))
                .count();
            if let Some(end) = (1..=count)
                .rev()
                .find(|&end| position(&parts[..end].join(" "), units).is_some())
            {
                offset_position = parts[..end].join(" ");
                index = end;
            }
        }
    }
    let mut path = "none".to_owned();
    let mut distance = "0px".to_owned();
    let mut rotate: Vec<&str> = Vec::new();
    let rest = &parts[index..];
    let mut used = 0;
    let shape_end = rest
        .iter()
        .take(2)
        .take_while(|word| {
            word.contains('(') || coord_box(word).is_some() || word.eq_ignore_ascii_case("none")
        })
        .count();
    if shape_end > 0 {
        let text = rest[..shape_end].join(" ");
        parse_path(&text, units)?;
        path = text;
        used = shape_end;
    }
    let mut has_distance = false;
    for word in &rest[used..] {
        if path == "none" && used == 0 {
            return None;
        }
        let lower = word.to_ascii_lowercase();
        if lower == "auto" || lower == "reverse" || paint::angle(word).is_some() {
            rotate.push(word);
        } else if !has_distance && values::length(word, units).is_some() {
            distance = (*word).to_owned();
            has_distance = true;
        } else {
            return None;
        }
    }
    let rotate = if rotate.is_empty() {
        "auto".to_owned()
    } else {
        let text = rotate.join(" ");
        parse_rotate(&text)?;
        text
    };
    Some(vec![
        pair("offset-position", &offset_position),
        pair("offset-path", &path),
        pair("offset-distance", &distance),
        pair("offset-rotate", &rotate),
        pair("offset-anchor", anchor),
    ])
}

pub fn shorthand_css(values: &[String]) -> String {
    let [path, distance, position, anchor, rotate] = values else {
        return String::new();
    };
    let mut out = String::new();
    if position != "normal" {
        out.push_str(position);
        out.push(' ');
    }
    out.push_str(&format!("{path} {distance} {rotate}"));
    if anchor != "auto" {
        out.push_str(&format!(" / {anchor}"));
    }
    out
}

fn reference_box(context: &Context, reference: u8) -> [f32; 4] {
    let [width, height] = context.container;
    let [top, right, bottom, left] = context.border;
    let [pt, pr, pb, pl] = context.padding;
    match reference {
        1 => [left, top, width - left - right, height - top - bottom],
        2 | 4 => [
            left + pl,
            top + pt,
            width - left - right - pl - pr,
            height - top - bottom - pt - pb,
        ],
        _ => [0.0, 0.0, width, height],
    }
    .map(|value| value.max(0.0))
}

fn rounded([x, y, width, height]: [f32; 4], radii: [[f32; 2]; 4]) -> Vec<Verb> {
    const WEIGHT: f32 = std::f32::consts::FRAC_1_SQRT_2;
    let fit = |a: f32, b: f32, room: f32| if a + b > room { room / (a + b) } else { 1.0 };
    let scale = fit(radii[0][0], radii[1][0], width)
        .min(fit(radii[3][0], radii[2][0], width))
        .min(fit(radii[0][1], radii[3][1], height))
        .min(fit(radii[1][1], radii[2][1], height));
    let [tl, tr, br, bl] = radii.map(|corner| corner.map(|r| r * scale));
    let (right, bottom) = (x + width, y + height);
    if radii.iter().flatten().all(|radius| *radius <= 0.0) {
        return vec![
            Verb::Move([x, y]),
            Verb::Line([right, y]),
            Verb::Line([right, bottom]),
            Verb::Line([x, bottom]),
            Verb::Close,
        ];
    }
    vec![
        Verb::Move([x + tl[0], y]),
        Verb::Line([right - tr[0], y]),
        Verb::Conic([right, y], [right, y + tr[1]], WEIGHT),
        Verb::Line([right, bottom - br[1]]),
        Verb::Conic([right, bottom], [right - br[0], bottom], WEIGHT),
        Verb::Line([x + bl[0], bottom]),
        Verb::Conic([x, bottom], [x, bottom - bl[1]], WEIGHT),
        Verb::Line([x, y + tl[1]]),
        Verb::Conic([x, y], [x + tl[0], y], WEIGHT),
        Verb::Close,
    ]
}

fn oval(cx: f32, cy: f32, rx: f32, ry: f32) -> Vec<Verb> {
    svg_path::build(&format!("#ellipse {cx} {cy} {rx} {ry}"))
}

fn shape_verbs(shape: &Shape, [x, y, width, height]: [f32; 4]) -> Vec<Verb> {
    let center = |at: &Option<[Len; 2]>| {
        let half = Len {
            px: 0.0,
            pct: 50.0,
            expr: 0,
        };
        let [cx, cy] = at.unwrap_or([half; 2]);
        [cx.resolve(width), cy.resolve(height)]
    };
    let side = |radius: shape::Radius, near: f32, far: f32, basis: f32| match radius {
        shape::Radius::Len(len) => len.resolve(basis),
        shape::Radius::Closest => near.abs().min(far.abs()),
        shape::Radius::Farthest => near.abs().max(far.abs()),
    };
    match shape {
        Shape::Inset { sides, radii } => {
            let left = sides[3].resolve(width);
            let top = sides[0].resolve(height);
            let right = width - sides[1].resolve(width);
            let bottom = height - sides[2].resolve(height);
            rounded(
                [
                    x + left,
                    y + top,
                    (right - left).max(0.0),
                    (bottom - top).max(0.0),
                ],
                radii.map(|[rx, ry]| [rx.resolve(width), ry.resolve(height)]),
            )
        }
        Shape::Circle { radius, at } => {
            let [cx, cy] = center(at);
            let diagonal = width.hypot(height) / std::f32::consts::SQRT_2;
            let r = match radius {
                shape::Radius::Len(len) => len.resolve(diagonal),
                shape::Radius::Closest => cx
                    .abs()
                    .min((width - cx).abs())
                    .min(cy.abs())
                    .min((height - cy).abs()),
                shape::Radius::Farthest => cx
                    .abs()
                    .max((width - cx).abs())
                    .max(cy.abs())
                    .max((height - cy).abs()),
            };
            oval(x + cx, y + cy, r, r)
        }
        Shape::Ellipse { radii, at } => {
            let [cx, cy] = center(at);
            oval(
                x + cx,
                y + cy,
                side(radii[0], cx, width - cx, width),
                side(radii[1], cy, height - cy, height),
            )
        }
        Shape::Polygon { points, .. } => {
            let mut verbs: Vec<Verb> = points
                .iter()
                .enumerate()
                .map(|(index, [px, py])| {
                    let point = [x + px.resolve(width), y + py.resolve(height)];
                    if index == 0 {
                        Verb::Move(point)
                    } else {
                        Verb::Line(point)
                    }
                })
                .collect();
            verbs.push(Verb::Close);
            verbs
        }
        Shape::Path { data, .. } => svg_path::build(data),
    }
}

fn ray_length(ray: &Ray, start: P, [x, y, width, height]: [f32; 4], direction: P) -> f32 {
    let sides = [
        start[0] - x,
        x + width - start[0],
        start[1] - y,
        y + height - start[1],
    ];
    let corners = [
        [x, y],
        [x + width, y],
        [x, y + height],
        [x + width, y + height],
    ]
    .map(|corner| (corner[0] - start[0]).hypot(corner[1] - start[1]));
    let fold = |values: &[f32], pick: fn(f32, f32) -> f32| {
        values[1..].iter().fold(values[0], |a, b| pick(a, *b))
    };
    let side_values = sides.map(f32::abs);
    match ray.size {
        0 => fold(&side_values, f32::min),
        1 => fold(&corners, f32::min),
        2 => fold(&side_values, f32::max),
        3 => fold(&corners, f32::max),
        _ => {
            if sides.iter().any(|side| *side < 0.0) {
                return 0.0;
            }
            let along = |room_low: f32, room_high: f32, step: f32| {
                if step > 0.0 {
                    room_high / step
                } else if step < 0.0 {
                    room_low / -step
                } else {
                    f32::INFINITY
                }
            };
            along(sides[0], sides[1], direction[0]).min(along(sides[2], sides[3], direction[1]))
        }
    }
}

fn path_point(verbs: &[Verb], distance: Len) -> Option<(P, f32)> {
    let length = svg_path::length(verbs);
    let mut at = distance.resolve(length);
    if matches!(verbs.last(), Some(Verb::Close)) && length > 0.0 {
        at %= length;
        if at < 0.0 {
            at += length;
        }
    } else {
        at = at.clamp(0.0, length);
    }
    let (point, tangent) = svg_path::pos_tan(verbs, at)?;
    Some((point, tangent[1].atan2(tangent[0]).to_degrees()))
}

pub fn matrix(paint: &Paint, context: &Context) -> Option<Matrix> {
    let path = paint.offset_path.as_ref()?;
    let size = context.size;
    let element = context.element;
    let (point, tangent) = match path {
        OffsetPath::Ray(ray, reference) => {
            let frame = reference_box(context, *reference);
            let origin = match (ray.at, paint.offset_position) {
                (Some(at), _) | (None, OffsetPosition::At(at)) => [
                    frame[0] + at[0].resolve(frame[2]),
                    frame[1] + at[1].resolve(frame[3]),
                ],
                (None, OffsetPosition::Auto) => element,
                (None, OffsetPosition::Normal) => {
                    [frame[0] + frame[2] / 2.0, frame[1] + frame[3] / 2.0]
                }
            };
            let radians = ray.angle.to_radians();
            let direction = [radians.sin(), -radians.cos()];
            let mut length = ray_length(ray, origin, frame, direction);
            if ray.contain {
                length = (length - size[0].max(size[1]) / 2.0).max(0.0);
            }
            let distance = paint.offset_distance.resolve(length);
            (
                [
                    origin[0] + direction[0] * distance - element[0],
                    origin[1] + direction[1] * distance - element[1],
                ],
                ray.angle - 90.0,
            )
        }
        OffsetPath::Url(_, _) => path_point(&context.url, paint.offset_distance)?,
        OffsetPath::Shape(clip) => match &clip.shape {
            Some(Shape::Path { data, .. }) => {
                path_point(&svg_path::build(data), paint.offset_distance)?
            }
            shape => {
                let frame = reference_box(context, clip.reference);
                let verbs = match shape {
                    Some(shape) => shape_verbs(shape, frame),
                    None => rounded(frame, context.radii),
                };
                let ([x, y], tangent) = path_point(&verbs, paint.offset_distance)?;
                ([x - element[0], y - element[1]], tangent)
            }
        },
    };
    let ([ox, oy], _) = paint.origin;
    let origin = [ox.resolve(size[0]), oy.resolve(size[1])];
    let anchor = paint.offset_anchor.map_or(origin, |[ax, ay]| {
        [ax.resolve(size[0]), ay.resolve(size[1])]
    });
    let (auto, degrees) = paint.offset_rotate;
    let angle = if auto { tangent + degrees } else { degrees };
    let to_f64 = |value: f32| f64::from(value);
    Some(paint::multiply(
        &paint::multiply(
            &paint::translation(
                to_f64(point[0] - origin[0]),
                to_f64(point[1] - origin[1]),
                0.0,
            ),
            &paint::rotation([0.0, 0.0, 1.0], angle),
        ),
        &paint::translation(
            to_f64(origin[0] - anchor[0]),
            to_f64(origin[1] - anchor[1]),
            0.0,
        ),
    ))
}

impl crate::Core {
    fn motion_container(&self, id: NodeId, style: &ComputedStyle) -> Option<NodeId> {
        let mut current = self.parent_element(id);
        while let Some(ancestor) = current {
            current = self.parent_element(ancestor);
            let Some(outer) = self.style(ancestor) else {
                continue;
            };
            if !self.render_index.contains_key(&ancestor) {
                continue;
            }
            let found = match style.position {
                Position::Fixed => offset::contains_fixed(outer),
                Position::Absolute => offset::contains_absolute(outer),
                _ => !matches!(outer.display, Display::Inline | Display::Contents),
            };
            if found {
                return Some(ancestor);
            }
        }
        None
    }

    pub(crate) fn motion(&self, node: &RenderNode, style: &ComputedStyle) -> Option<Matrix> {
        style.paint.offset_path.as_ref()?;
        let index = *self.render_index.get(&node.id)?;
        let [x, y] = self.fragment_origin(index);
        let mut context = Context {
            element: [x, y],
            size: [node.frame.width, node.frame.height],
            container: [self.env.width, self.env.height],
            border: [0.0; 4],
            padding: [0.0; 4],
            radii: [[0.0; 2]; 4],
            url: Vec::new(),
        };
        if let Some(container) = self.motion_container(node.id, style) {
            let at = *self.render_index.get(&container)?;
            let outer = &self.render[at];
            let [cx, cy] = self.fragment_origin(at);
            let [width, height] = [outer.frame.width, outer.frame.height];
            let outer_style = self.style(container)?;
            let radii = crate::ffi::corner_radii(outer_style, width, height, |_| false);
            context.element = [x - cx, y - cy];
            context.container = [width, height];
            context.border = std::array::from_fn(|side| outer_style.border(side));
            context.padding = outer.padding;
            context.radii = std::array::from_fn(|at| [radii[at * 2], radii[at * 2 + 1]]);
        }
        if let Some(OffsetPath::Url(target, _)) = &style.paint.offset_path {
            context.url = self.url_verbs(node.id, target).unwrap_or_default();
        }
        matrix(&style.paint, &context)
    }

    fn url_verbs(&self, from: NodeId, target: &str) -> Option<Vec<Verb>> {
        let id = crate::vector::first_by_id(&self.tree, from, target.strip_prefix('#')?)?;
        let element = self.tree.element(id)?;
        let number = |name: &str| -> f32 {
            element
                .attr(name)
                .and_then(|value| value.trim().trim_end_matches("px").parse().ok())
                .unwrap_or(0.0)
        };
        let points = || {
            let numbers: Vec<f32> = element
                .attr("points")
                .unwrap_or_default()
                .split(|c: char| c == ',' || c.is_whitespace())
                .filter_map(|word| word.parse().ok())
                .collect();
            numbers
                .as_chunks::<2>()
                .0
                .iter()
                .enumerate()
                .map(|(index, [x, y])| format!("{}{x} {y}", if index == 0 { "M" } else { "L" }))
                .collect::<String>()
        };
        let text = match element.tag.as_str() {
            "path" => element.attr("d")?.to_owned(),
            "line" => format!(
                "M{} {}L{} {}",
                number("x1"),
                number("y1"),
                number("x2"),
                number("y2")
            ),
            "polyline" => points(),
            "polygon" => points() + "Z",
            "circle" => format!(
                "#ellipse {} {} {} {}",
                number("cx"),
                number("cy"),
                number("r"),
                number("r")
            ),
            "ellipse" => format!(
                "#ellipse {} {} {} {}",
                number("cx"),
                number("cy"),
                number("rx"),
                number("ry")
            ),
            "rect" => format!(
                "#rect {} {} {} {} {} {}",
                number("x"),
                number("y"),
                number("width"),
                number("height"),
                element.attr("rx").map_or(-1.0, |_| number("rx")),
                element.attr("ry").map_or(-1.0, |_| number("ry"))
            ),
            _ => return None,
        };
        Some(svg_path::build(&text))
    }
}
