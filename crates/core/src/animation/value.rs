use std::rc::Rc;

use super::transform::{self as transforms, lerp_len};
use crate::paint::{self, Filter, Shadow, Size, Transform};
use crate::style::{self, ComputedStyle, LineHeight};
use crate::values::{self, ColorValue, Len, Rgba, Units};

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Number(f32),
    Length(Len),
    Color(Rgba),
    Transform(Vec<Transform>),
    Translate(Option<(Len, Len, f32)>),
    Scale(Option<[f32; 3]>),
    Rotate(Option<([f32; 3], f32)>),
    Shadows(Vec<Shadow>),
    Filters(Vec<Filter>),
    Positions(Vec<[Len; 2]>),
    Sizes(Vec<Size>),
    Origin([Len; 2], f32),
    Visible(bool),
    Keyword(String),
    Custom(String, Custom),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Custom {
    Discrete,
    Smooth,
    Integer,
}

impl Custom {
    pub fn of(syntax: Option<&str>) -> Self {
        let Some(syntax) = syntax.map(str::trim) else {
            return Self::Discrete;
        };
        if syntax.contains('|') {
            return Self::Discrete;
        }
        match syntax.trim_end_matches(['+', '#']) {
            "<integer>" => Self::Integer,
            "<length>"
            | "<number>"
            | "<percentage>"
            | "<length-percentage>"
            | "<color>"
            | "<angle>"
            | "<time>" => Self::Smooth,
            _ => Self::Discrete,
        }
    }
}

pub const ANIMATABLE: &[&str] = &[
    "opacity",
    "color",
    "background-color",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "outline-color",
    "text-decoration-color",
    "accent-color",
    "caret-color",
    "fill",
    "stroke",
    "stop-color",
    "fill-opacity",
    "stroke-opacity",
    "stop-opacity",
    "stroke-width",
    "stroke-dashoffset",
    "baseline-shift",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "x",
    "y",
    "d",
    "clip-path",
    "transform",
    "translate",
    "scale",
    "rotate",
    "transform-origin",
    "offset-path",
    "offset-distance",
    "offset-position",
    "offset-anchor",
    "offset-rotate",
    "box-shadow",
    "filter",
    "background-position",
    "background-size",
    "object-position",
    "width",
    "height",
    "min-width",
    "min-height",
    "max-width",
    "max-height",
    "top",
    "right",
    "bottom",
    "left",
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-right-radius",
    "border-bottom-left-radius",
    "outline-width",
    "outline-offset",
    "flex-grow",
    "flex-shrink",
    "flex-basis",
    "row-gap",
    "column-gap",
    "font-size",
    "font-weight",
    "line-height",
    "letter-spacing",
    "word-spacing",
    "text-indent",
    "visibility",
    "z-index",
    "display",
    "pointer-events",
    "overflow-x",
    "overflow-y",
    "position",
    "border-top-style",
    "border-right-style",
    "border-bottom-style",
    "border-left-style",
    "outline-style",
    "font-style",
    "text-align",
    "white-space-collapse",
    "text-wrap-mode",
    "text-wrap-style",
    "justify-content",
    "align-items",
    "flex-direction",
    "background-image",
    "content-visibility",
];

const NON_NEGATIVE: &[&str] = &[
    "width",
    "height",
    "min-width",
    "min-height",
    "max-width",
    "max-height",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-right-radius",
    "border-bottom-left-radius",
    "outline-width",
    "flex-grow",
    "flex-shrink",
    "flex-basis",
    "row-gap",
    "column-gap",
    "font-size",
    "line-height",
    "stroke-width",
];

pub fn inherited(name: &str) -> bool {
    matches!(
        name,
        "color"
            | "font-size"
            | "font-weight"
            | "font-style"
            | "line-height"
            | "letter-spacing"
            | "word-spacing"
            | "text-indent"
            | "text-align"
            | "white-space-collapse"
            | "text-wrap-mode"
            | "text-wrap-style"
            | "visibility"
            | "pointer-events"
            | "accent-color"
            | "caret-color"
            | "display"
    ) || crate::svg::INHERITED.contains(&name)
        || crate::typography::INHERITED.contains(&name)
        || crate::variant::LONGHANDS.contains(&name)
        || name.starts_with("--")
}

fn side(name: &str, prefix: &str, suffix: &str) -> Option<usize> {
    style::side_index(name.strip_prefix(prefix)?.strip_suffix(suffix)?)
}

fn optional(value: Option<Len>) -> Value {
    value.map_or_else(|| Value::Keyword("auto".to_owned()), Value::Length)
}

pub fn read(style: &ComputedStyle, name: &str) -> Option<Value> {
    if name.starts_with("--") {
        return style
            .vars
            .get(name)
            .map(|text| Value::Custom(text.clone(), Custom::Discrete));
    }
    let paint = &style.paint;
    let current = style.color;
    let color = |value: ColorValue| Value::Color(value.resolve(current));
    if let Some(i) = side(name, "margin-", "") {
        return Some(optional(style.margin[i]));
    }
    if let Some(i) = side(name, "padding-", "") {
        return Some(Value::Length(style.padding[i]));
    }
    if let Some(i) = side(name, "", "") {
        return Some(optional(style.inset[i]));
    }
    if let Some(i) = side(name, "border-", "-width") {
        return Some(Value::Length(Len::px(style.border_width[i])));
    }
    if let Some(i) = side(name, "border-", "-color") {
        return Some(color(style.border_color[i]));
    }
    if let Some(i) = style::corner_index(name) {
        return Some(Value::Positions(vec![style.border_radius[i]]));
    }
    Some(match name {
        "opacity" => Value::Number(style.opacity),
        "flex-grow" => Value::Number(style.flex_grow),
        "flex-shrink" => Value::Number(style.flex_shrink),
        "font-weight" => Value::Number(style.font_weight),
        "font-size" => Value::Length(Len::px(style.font_size)),
        "letter-spacing" => Value::Length(Len::px(style.letter_spacing)),
        "word-spacing" => Value::Length(Len::px(style.word_spacing)),
        "text-indent" => Value::Length(style.text_indent),
        "outline-width" => Value::Length(Len::px(paint.outline_width)),
        "outline-offset" => Value::Length(Len::px(paint.outline_offset)),
        "line-height" => match style.line_height {
            LineHeight::Number(n) => Value::Number(n),
            LineHeight::Px(px) => Value::Length(Len::px(px)),
            LineHeight::Normal => Value::Keyword("normal".to_owned()),
        },
        "width" => optional(style.width),
        "height" => optional(style.height),
        "min-width" => optional(style.min_width),
        "min-height" => optional(style.min_height),
        "max-width" => style
            .max_width
            .map_or_else(|| Value::Keyword("none".to_owned()), Value::Length),
        "max-height" => style
            .max_height
            .map_or_else(|| Value::Keyword("none".to_owned()), Value::Length),
        "flex-basis" => optional(style.flex_basis),
        "row-gap" => style
            .row_gap
            .map_or_else(|| Value::Keyword("normal".to_owned()), Value::Length),
        "column-gap" => style
            .column_gap
            .map_or_else(|| Value::Keyword("normal".to_owned()), Value::Length),
        "color" => Value::Color(current),
        "background-color" => color(style.background_color),
        "outline-color" => color(paint.outline_color),
        "text-decoration-color" => color(style.text_decoration_color),
        "transform" => Value::Transform(paint.transform.clone()),
        "translate" => Value::Translate(paint.translate),
        "scale" => Value::Scale(paint.scale),
        "rotate" => Value::Rotate(paint.rotate),
        "transform-origin" => Value::Origin(paint.origin.0, paint.origin.1),
        "offset-distance" => Value::Length(paint.offset_distance),
        "offset-position" => match paint.offset_position {
            crate::motion_path::OffsetPosition::At(at) => Value::Positions(vec![at]),
            _ => Value::Keyword(style.css_value(name)?),
        },
        "offset-anchor" => paint.offset_anchor.map_or_else(
            || Value::Keyword("auto".to_owned()),
            |at| Value::Positions(vec![at]),
        ),
        "box-shadow" => Value::Shadows(
            paint
                .shadows
                .iter()
                .map(|shadow| Shadow {
                    color: ColorValue::Rgba(shadow.color.resolve(current)),
                    ..*shadow
                })
                .collect(),
        ),
        "filter" => Value::Filters(paint.filters.clone()),
        "background-position" => Value::Positions(paint.positions.clone()),
        "background-size" => Value::Sizes(paint.sizes.clone()),
        "object-position" => Value::Positions(vec![style.object_position]),
        "visibility" if !style.collapse => Value::Visible(style.visible),
        "baseline-shift" => match style.svg.baseline_shift {
            crate::svg::BaselineShift::Len(len) => Value::Length(len),
            _ => Value::Keyword(style.css_value(name)?),
        },
        _ => Value::Keyword(style.css_value(name)?),
    })
}

fn clamp(name: &str, value: f32) -> f32 {
    if NON_NEGATIVE.contains(&name) {
        value.max(0.0)
    } else {
        value
    }
}

fn clamp_len(name: &str, len: Len) -> Len {
    if NON_NEGATIVE.contains(&name) && len.pct == 0.0 {
        Len::px(len.px.max(0.0))
    } else if NON_NEGATIVE.contains(&name) && len.px <= 0.0 && len.pct <= 0.0 {
        Len::ZERO
    } else {
        len
    }
}

pub fn write(
    style: &mut ComputedStyle,
    name: &str,
    value: &Value,
    parent: &ComputedStyle,
    units: &Units,
) {
    match value {
        Value::Keyword(text) => {
            style.set(name, text, parent, units);
        }
        Value::Custom(text, _) => {
            if style.vars.get(name) != Some(text) {
                Rc::make_mut(&mut style.vars).insert(name.to_owned(), text.clone());
            }
        }
        Value::Number(number) => {
            let number = clamp(name, *number);
            match name {
                "opacity" => style.opacity = number.clamp(0.0, 1.0),
                "flex-grow" => style.flex_grow = number,
                "flex-shrink" => style.flex_shrink = number,
                "font-weight" => style.font_weight = number.clamp(1.0, 1000.0),
                "line-height" => style.line_height = LineHeight::Number(number),
                _ => {
                    style.set(name, &values::serialize_number(number), parent, units);
                }
            }
        }
        Value::Length(len) => {
            let len = clamp_len(name, *len);
            if let Some(i) = side(name, "margin-", "") {
                style.margin[i] = Some(len);
            } else if let Some(i) = side(name, "padding-", "") {
                style.padding[i] = len;
            } else if let Some(i) = side(name, "", "") {
                style.inset[i] = Some(len);
            } else if let Some(i) = side(name, "border-", "-width") {
                style.border_width[i] = crate::device::line_width(len.px);
            } else if let Some(i) = style::corner_index(name) {
                style.border_radius[i] = [len, len];
            } else {
                match name {
                    "font-size" => style.font_size = len.px,
                    "letter-spacing" => style.letter_spacing = len.px,
                    "word-spacing" => style.word_spacing = len.px,
                    "text-indent" => style.text_indent = len,
                    "line-height" => style.line_height = LineHeight::Px(len.px),
                    "outline-width" => {
                        Rc::make_mut(&mut style.paint).outline_width =
                            crate::device::line_width(len.px);
                    }
                    "outline-offset" => {
                        Rc::make_mut(&mut style.paint).outline_offset =
                            crate::device::trunc(len.px);
                    }
                    "width" => style.width = Some(len),
                    "height" => style.height = Some(len),
                    "min-width" => style.min_width = Some(len),
                    "min-height" => style.min_height = Some(len),
                    "max-width" => style.max_width = Some(len),
                    "max-height" => style.max_height = Some(len),
                    "flex-basis" => style.flex_basis = Some(len),
                    "row-gap" => style.row_gap = Some(len),
                    "column-gap" => style.column_gap = Some(len),
                    "offset-distance" => Rc::make_mut(&mut style.paint).offset_distance = len,
                    _ => {
                        style.set(name, &len.css(), parent, units);
                    }
                }
            }
        }
        Value::Color(rgba) => {
            let color = ColorValue::Rgba(*rgba);
            if let Some(i) = side(name, "border-", "-color") {
                style.border_color[i] = color;
            } else {
                match name {
                    "color" => style.color = *rgba,
                    "background-color" => style.background_color = color,
                    "outline-color" => Rc::make_mut(&mut style.paint).outline_color = color,
                    "text-decoration-color" => style.text_decoration_color = color,
                    _ => {
                        style.set(name, &rgba.to_css(), parent, units);
                    }
                }
            }
        }
        Value::Visible(visible) => {
            style.visible = *visible;
            style.collapse = false;
        }
        Value::Positions(positions) if style::corner_index(name).is_some() => {
            if let (Some(i), Some(radius)) = (style::corner_index(name), positions.first()) {
                style.border_radius[i] = radius.map(|len| clamp_len(name, len));
            }
        }
        _ => {
            let paint = Rc::make_mut(&mut style.paint);
            match value {
                Value::Transform(list) => paint.transform.clone_from(list),
                Value::Translate(translate) => paint.translate = *translate,
                Value::Scale(scale) => paint.scale = *scale,
                Value::Rotate(rotate) => paint.rotate = *rotate,
                Value::Origin(origin, z) => paint.origin = (*origin, *z),
                Value::Shadows(shadows) => paint.shadows.clone_from(shadows),
                Value::Filters(filters) => paint.filters.clone_from(filters),
                Value::Sizes(sizes) => paint.sizes.clone_from(sizes),
                Value::Positions(positions) if name == "object-position" => {
                    if let Some(first) = positions.first() {
                        style.object_position = *first;
                    }
                }
                Value::Positions(positions) if name == "offset-position" => {
                    if let Some(first) = positions.first() {
                        paint.offset_position = crate::motion_path::OffsetPosition::At(*first);
                    }
                }
                Value::Positions(positions) if name == "offset-anchor" => {
                    paint.offset_anchor = positions.first().copied();
                }
                Value::Positions(positions) => paint.positions.clone_from(positions),
                _ => {}
            }
        }
    }
}

fn mix(a: f32, b: f32, p: f64) -> f32 {
    (f64::from(a) + (f64::from(b) - f64::from(a)) * p) as f32
}

pub fn mix_color(a: Rgba, b: Rgba, p: f64) -> Rgba {
    let alpha = mix(a.a, b.a, p).clamp(0.0, 1.0);
    let legacy = a.modern.is_none() && b.modern.is_none();
    let (ca, cb) = if legacy {
        ([a.r, a.g, a.b], [b.r, b.g, b.b])
    } else {
        (values::to_oklab(a), values::to_oklab(b))
    };
    let channels: [f32; 3] = std::array::from_fn(|i| {
        let premultiplied = mix(ca[i] * a.a, cb[i] * b.a, p);
        if alpha > 0.0 {
            premultiplied / alpha
        } else {
            0.0
        }
    });
    if legacy {
        Rgba {
            r: channels[0].clamp(0.0, 1.0),
            g: channels[1].clamp(0.0, 1.0),
            b: channels[2].clamp(0.0, 1.0),
            a: alpha,
            modern: None,
        }
    } else {
        values::from_oklab([channels[0].max(0.0), channels[1], channels[2]], alpha)
    }
}

fn mix_shadow(a: &Shadow, b: &Shadow, p: f64) -> Option<Shadow> {
    if a.inset != b.inset {
        return None;
    }
    let color = |value: ColorValue| match value {
        ColorValue::Rgba(rgba) => rgba,
        ColorValue::Current => Rgba::TRANSPARENT,
    };
    Some(Shadow {
        x: mix(a.x, b.x, p),
        y: mix(a.y, b.y, p),
        blur: mix(a.blur, b.blur, p).max(0.0),
        spread: mix(a.spread, b.spread, p),
        color: ColorValue::Rgba(mix_color(color(a.color), color(b.color), p)),
        inset: a.inset,
    })
}

fn neutral_shadow(like: &Shadow) -> Shadow {
    Shadow {
        x: 0.0,
        y: 0.0,
        blur: 0.0,
        spread: 0.0,
        color: ColorValue::Rgba(Rgba::TRANSPARENT),
        inset: like.inset,
    }
}

fn mix_shadows(a: &[Shadow], b: &[Shadow], p: f64) -> Option<Vec<Shadow>> {
    (0..a.len().max(b.len()))
        .map(|i| {
            let (x, y) = match (a.get(i), b.get(i)) {
                (Some(x), Some(y)) => (*x, *y),
                (Some(x), None) => (*x, neutral_shadow(x)),
                (None, Some(y)) => (neutral_shadow(y), *y),
                (None, None) => return None,
            };
            mix_shadow(&x, &y, p)
        })
        .collect()
}

fn neutral_filter(like: &Filter) -> Filter {
    let amount = match paint::FILTERS.get(usize::from(like.kind)).copied() {
        Some("brightness" | "contrast" | "opacity" | "saturate") => 1.0,
        _ => 0.0,
    };
    Filter {
        kind: like.kind,
        amount,
        shadow: like.shadow.map(|shadow| neutral_shadow(&shadow)),
        url: like.url.clone(),
    }
}

fn mix_filters(a: &[Filter], b: &[Filter], p: f64) -> Option<Vec<Filter>> {
    if a.iter().chain(b).any(|filter| filter.url.is_some()) {
        return None;
    }
    (0..a.len().max(b.len()))
        .map(|i| {
            let (x, y) = match (a.get(i), b.get(i)) {
                (Some(x), Some(y)) if x.kind == y.kind => (x.clone(), y.clone()),
                (Some(x), None) => (x.clone(), neutral_filter(x)),
                (None, Some(y)) => (neutral_filter(y), y.clone()),
                _ => return None,
            };
            let shadow = match (x.shadow, y.shadow) {
                (Some(s), Some(t)) => Some(mix_shadow(&s, &t, p)?),
                _ => None,
            };
            Some(Filter {
                kind: x.kind,
                amount: mix(x.amount, y.amount, p).max(0.0),
                shadow,
                url: None,
            })
        })
        .collect()
}

fn axis_angle_quaternion(axis: [f32; 3], degrees: f32) -> [f64; 4] {
    let [x, y, z] = axis.map(f64::from);
    let length = (x * x + y * y + z * z).sqrt().max(1e-12);
    let half = f64::from(degrees).to_radians() / 2.0;
    let s = half.sin() / length;
    [x * s, y * s, z * s, half.cos()]
}

fn mix_rotate(a: ([f32; 3], f32), b: ([f32; 3], f32), p: f64) -> ([f32; 3], f32) {
    let normalize = |axis: [f32; 3]| {
        let length = axis.iter().map(|v| v * v).sum::<f32>().sqrt();
        if length == 0.0 {
            [0.0, 0.0, 1.0]
        } else {
            axis.map(|v| v / length)
        }
    };
    let (axis_a, axis_b) = (normalize(a.0), normalize(b.0));
    if axis_a
        .iter()
        .zip(&axis_b)
        .all(|(x, y)| (x - y).abs() < 1e-6)
        || b.1 == 0.0
    {
        return (a.0, mix(a.1, b.1, p));
    }
    if a.1 == 0.0 {
        return (b.0, mix(a.1, b.1, p));
    }
    let (qa, qb) = (
        axis_angle_quaternion(axis_a, a.1),
        axis_angle_quaternion(axis_b, b.1),
    );
    let mut dot: f64 = qa.iter().zip(&qb).map(|(x, y)| x * y).sum();
    let qb = if dot < 0.0 {
        dot = -dot;
        qb.map(|v| -v)
    } else {
        qb
    };
    let dot = dot.min(1.0);
    let theta = dot.acos();
    let q: [f64; 4] = if theta.abs() < 1e-9 {
        qa
    } else {
        let w1 = ((1.0 - p) * theta).sin() / theta.sin();
        let w2 = (p * theta).sin() / theta.sin();
        std::array::from_fn(|i| qa[i] * w1 + qb[i] * w2)
    };
    let angle = 2.0 * q[3].clamp(-1.0, 1.0).acos();
    let s = (1.0 - q[3] * q[3]).sqrt();
    if s < 1e-9 {
        return ([0.0, 0.0, 1.0], 0.0);
    }
    (
        [(q[0] / s) as f32, (q[1] / s) as f32, (q[2] / s) as f32],
        angle.to_degrees() as f32,
    )
}

fn tokens(text: &str) -> (Vec<String>, Vec<f64>) {
    let bytes = text.as_bytes();
    let mut literals = vec![String::new()];
    let mut numbers = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let c = bytes[i];
        let previous = i.checked_sub(1).map(|j| bytes[j]);
        let starts_number = (c.is_ascii_digit()
            || (matches!(c, b'-' | b'+' | b'.')
                && bytes
                    .get(i + 1)
                    .is_some_and(|n| n.is_ascii_digit() || *n == b'.')))
            && !previous.is_some_and(|p| p.is_ascii_alphanumeric() || p == b'-' || p == b'#');
        if !starts_number {
            literals.last_mut().expect("literal").push(char::from(c));
            i += 1;
            continue;
        }
        let start = i;
        i += 1;
        while i < bytes.len()
            && (bytes[i].is_ascii_digit()
                || bytes[i] == b'.'
                || ((bytes[i] == b'e' || bytes[i] == b'E')
                    && bytes.get(i + 1).is_some_and(u8::is_ascii_digit)))
        {
            i += 1;
        }
        match text[start..i].parse() {
            Ok(number) => {
                numbers.push(number);
                literals.push(String::new());
            }
            Err(_) => literals
                .last_mut()
                .expect("literal")
                .push_str(&text[start..i]),
        }
    }
    (literals, numbers)
}

fn mix_text(a: &str, b: &str, p: f64) -> Option<String> {
    if let (Some(ColorValue::Rgba(x)), Some(ColorValue::Rgba(y))) = (
        values::color(a, Rgba::TRANSPARENT, false),
        values::color(b, Rgba::TRANSPARENT, false),
    ) {
        return Some(mix_color(x, y, p).to_css());
    }
    let (literals, from) = tokens(a);
    let (other, to) = tokens(b);
    if literals != other || from.is_empty() {
        return None;
    }
    let mut out = literals[0].clone();
    for (i, (x, y)) in from.iter().zip(&to).enumerate() {
        out.push_str(&values::serialize_number((x + (y - x) * p) as f32));
        out.push_str(&literals[i + 1]);
    }
    Some(out)
}

fn repeated<'a, T>(x: &'a [T], y: &'a [T]) -> Option<impl Iterator<Item = (&'a T, &'a T)>> {
    let gcd = |mut a: usize, mut b: usize| {
        while b != 0 {
            (a, b) = (b, a % b);
        }
        a
    };
    if x.is_empty() || y.is_empty() {
        return None;
    }
    let count = x.len() / gcd(x.len(), y.len()) * y.len();
    Some(x.iter().cycle().zip(y.iter().cycle()).take(count))
}

pub fn interpolate(name: &str, a: &Value, b: &Value, p: f64) -> Option<Value> {
    Some(match (a, b) {
        (Value::Number(x), Value::Number(y)) => Value::Number(mix(*x, *y, p)),
        (Value::Length(x), Value::Length(y)) => Value::Length(lerp_len(*x, *y, p)),
        (Value::Color(x), Value::Color(y)) => Value::Color(mix_color(*x, *y, p)),
        (Value::Transform(x), Value::Transform(y)) => {
            Value::Transform(transforms::interpolate(x, y, p))
        }
        (Value::Translate(x), Value::Translate(y)) => {
            let zero = (Len::ZERO, Len::ZERO, 0.0);
            let (x, y) = (x.unwrap_or(zero), y.unwrap_or(zero));
            Value::Translate(Some((
                lerp_len(x.0, y.0, p),
                lerp_len(x.1, y.1, p),
                mix(x.2, y.2, p),
            )))
        }
        (Value::Scale(x), Value::Scale(y)) => {
            let (x, y) = (x.unwrap_or([1.0; 3]), y.unwrap_or([1.0; 3]));
            Value::Scale(Some(std::array::from_fn(|i| mix(x[i], y[i], p))))
        }
        (Value::Rotate(x), Value::Rotate(y)) => {
            let zero = ([0.0, 0.0, 1.0], 0.0);
            Value::Rotate(Some(mix_rotate(x.unwrap_or(zero), y.unwrap_or(zero), p)))
        }
        (Value::Origin(x, xz), Value::Origin(y, yz)) => Value::Origin(
            [lerp_len(x[0], y[0], p), lerp_len(x[1], y[1], p)],
            mix(*xz, *yz, p),
        ),
        (Value::Shadows(x), Value::Shadows(y)) => Value::Shadows(mix_shadows(x, y, p)?),
        (Value::Filters(x), Value::Filters(y)) => Value::Filters(mix_filters(x, y, p)?),
        (Value::Positions(x), Value::Positions(y)) => Value::Positions(
            repeated(x, y)?
                .map(|(m, n)| [lerp_len(m[0], n[0], p), lerp_len(m[1], n[1], p)])
                .collect(),
        ),
        (Value::Sizes(x), Value::Sizes(y)) => Value::Sizes(
            repeated(x, y)?
                .map(|pair| match pair {
                    (Size::Explicit(Some(a), Some(b)), Size::Explicit(Some(c), Some(d))) => Some(
                        Size::Explicit(Some(lerp_len(*a, *c, p)), Some(lerp_len(*b, *d, p))),
                    ),
                    _ => None,
                })
                .collect::<Option<Vec<Size>>>()?,
        ),
        (Value::Visible(x), Value::Visible(y)) => Value::Visible(if p <= 0.0 {
            *x
        } else if p >= 1.0 {
            *y
        } else {
            *x || *y
        }),
        (Value::Custom(x, a), Value::Custom(y, b)) => {
            let kind = if *a == Custom::Discrete { *b } else { *a };
            match kind {
                Custom::Discrete => return None,
                _ if x == y => Value::Custom(x.clone(), kind),
                Custom::Smooth => Value::Custom(
                    mix_text(x, y, p).or_else(|| {
                        let units = Units::viewport([0.0; 2], 16.0);
                        let mixed =
                            lerp_len(values::length(x, &units)?, values::length(y, &units)?, p);
                        style::registered_value(
                            "<length-percentage>",
                            &mixed.css(),
                            &units,
                            Rgba::TRANSPARENT,
                        )
                    })?,
                    kind,
                ),
                Custom::Integer => {
                    let (from, to): (f64, f64) = (x.trim().parse().ok()?, y.trim().parse().ok()?);
                    Value::Custom(format!("{}", (from + (to - from) * p).round() as i64), kind)
                }
            }
        }
        (Value::Keyword(x), Value::Keyword(y))
            if !matches!(name, "display" | "background-image") && x != y =>
        {
            Value::Keyword(mix_text(x, y, p)?)
        }
        _ => return None,
    })
}

pub fn discrete(name: &str, a: &Value, b: &Value, p: f64) -> Value {
    let hidden = |value: &Value| {
        matches!(
            (name, value),
            ("display", Value::Keyword(text)) if text == "none"
        ) || matches!(
            (name, value),
            ("content-visibility", Value::Keyword(text)) if text == "hidden"
        )
    };
    let first = match (hidden(a), hidden(b)) {
        (true, false) => p <= 0.0,
        (false, true) => p < 1.0,
        _ => p < 0.5,
    };
    if first { a.clone() } else { b.clone() }
}

fn add_color(a: &Rgba, b: &Rgba) -> Rgba {
    Rgba {
        r: a.r + b.r,
        g: a.g + b.g,
        b: a.b + b.b,
        a: (a.a + b.a).min(1.0),
        modern: None,
    }
}

fn add_len(a: Len, b: Len) -> Len {
    a.mix(1.0, b, 1.0)
}

fn accumulate_shadow(a: &Shadow, b: &Shadow) -> Option<Shadow> {
    if a.inset != b.inset {
        return None;
    }
    let color = match (a.color, b.color) {
        (ColorValue::Rgba(x), ColorValue::Rgba(y)) => ColorValue::Rgba(add_color(&x, &y)),
        _ => b.color,
    };
    Some(Shadow {
        x: a.x + b.x,
        y: a.y + b.y,
        blur: a.blur + b.blur,
        spread: a.spread + b.spread,
        color,
        inset: a.inset,
    })
}

fn accumulate_transform(a: &Transform, b: &Transform) -> Option<Transform> {
    Some(match (a, b) {
        (Transform::Translate(x, y, z), Transform::Translate(u, v, w)) => {
            Transform::Translate(add_len(*x, *u), add_len(*y, *v), z + w)
        }
        (Transform::Scale(x, y, z), Transform::Scale(u, v, w)) => {
            Transform::Scale(x + u - 1.0, y + v - 1.0, z + w - 1.0)
        }
        (Transform::Rotate(axis, x), Transform::Rotate(other, y)) if axis == other => {
            Transform::Rotate(*axis, x + y)
        }
        (Transform::Skew(x, y), Transform::Skew(u, v)) => Transform::Skew(x + u, y + v),
        _ => return None,
    })
}

pub fn composite(underlying: &Value, value: &Value, accumulate: bool) -> Value {
    let joined = |a: &[Transform], b: &[Transform]| a.iter().chain(b).cloned().collect();
    match (underlying, value) {
        (Value::Number(x), Value::Number(y)) => Value::Number(x + y),
        (Value::Length(x), Value::Length(y)) => Value::Length(add_len(*x, *y)),
        (Value::Color(x), Value::Color(y)) => Value::Color(add_color(x, y)),
        (Value::Transform(x), Value::Transform(y)) => Value::Transform(
            accumulate
                .then(|| {
                    (x.len() == y.len())
                        .then(|| {
                            x.iter()
                                .zip(y)
                                .map(|(a, b)| accumulate_transform(a, b))
                                .collect::<Option<Vec<Transform>>>()
                        })
                        .flatten()
                })
                .flatten()
                .unwrap_or_else(|| joined(x, y)),
        ),
        (Value::Translate(x), Value::Translate(y)) => {
            let zero = (Len::ZERO, Len::ZERO, 0.0);
            let (a, b) = (x.unwrap_or(zero), y.unwrap_or(zero));
            Value::Translate(Some((add_len(a.0, b.0), add_len(a.1, b.1), a.2 + b.2)))
        }
        (Value::Scale(x), Value::Scale(y)) => {
            let (a, b) = (x.unwrap_or([1.0; 3]), y.unwrap_or([1.0; 3]));
            Value::Scale(Some(std::array::from_fn(|i| a[i] * b[i])))
        }
        (Value::Rotate(Some((axis, x))), Value::Rotate(Some((other, y)))) if axis == other => {
            Value::Rotate(Some((*axis, x + y)))
        }
        (Value::Rotate(None), Value::Rotate(_)) => value.clone(),
        (Value::Shadows(x), Value::Shadows(y)) => Value::Shadows(
            accumulate
                .then(|| {
                    (x.len() == y.len())
                        .then(|| {
                            x.iter()
                                .zip(y)
                                .map(|(a, b)| accumulate_shadow(a, b))
                                .collect::<Option<Vec<Shadow>>>()
                        })
                        .flatten()
                })
                .flatten()
                .unwrap_or_else(|| x.iter().chain(y).cloned().collect()),
        ),
        (Value::Filters(x), Value::Filters(y)) => Value::Filters(
            accumulate
                .then(|| {
                    (x.len() == y.len())
                        .then(|| {
                            x.iter()
                                .zip(y)
                                .map(|(a, b)| {
                                    (a.kind == b.kind && a.url.is_none()).then(|| Filter {
                                        kind: a.kind,
                                        url: None,
                                        amount: a.amount + b.amount - neutral_filter(a).amount,
                                        shadow: match (a.shadow, b.shadow) {
                                            (Some(s), Some(t)) => accumulate_shadow(&s, &t),
                                            _ => b.shadow,
                                        },
                                    })
                                })
                                .collect::<Option<Vec<Filter>>>()
                        })
                        .flatten()
                })
                .flatten()
                .unwrap_or_else(|| x.iter().chain(y).cloned().collect()),
        ),
        _ => value.clone(),
    }
}

pub fn blend(name: &str, a: &Value, b: &Value, p: f64) -> Value {
    interpolate(name, a, b, p).unwrap_or_else(|| discrete(name, a, b, p))
}

pub fn parse(
    scratch: &mut ComputedStyle,
    name: &str,
    text: &str,
    parent: &ComputedStyle,
    units: &Units,
) -> Option<Value> {
    let text = text.trim();
    match text {
        "inherit" => return read(parent, name),
        "initial" | "unset" | "revert" | "revert-layer" => return None,
        _ => {}
    }
    if !scratch.set(name, text, parent, units) {
        return None;
    }
    read(scratch, name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rgba(r: f32, g: f32, b: f32, a: f32) -> Rgba {
        Rgba {
            r,
            g,
            b,
            a,
            modern: None,
        }
    }

    #[test]
    fn numbers_lengths_and_calc_mixes_interpolate() {
        let half = interpolate("opacity", &Value::Number(0.0), &Value::Number(1.0), 0.25);
        assert_eq!(half, Some(Value::Number(0.25)));
        let mixed = interpolate(
            "width",
            &Value::Length(Len::px(100.0)),
            &Value::Length(Len {
                px: 0.0,
                pct: 50.0,
                expr: 0,
            }),
            0.5,
        );
        assert_eq!(
            mixed,
            Some(Value::Length(Len {
                px: 50.0,
                pct: 25.0,
                expr: 0
            }))
        );
        let auto = Value::Keyword("auto".to_owned());
        assert_eq!(
            interpolate("width", &auto, &Value::Length(Len::px(4.0)), 0.5),
            None
        );
        assert_eq!(
            discrete("width", &auto, &Value::Length(Len::px(4.0)), 0.49),
            auto
        );
    }

    #[test]
    fn legacy_colors_mix_premultiplied_in_srgb() {
        let mixed = mix_color(rgba(1.0, 0.0, 0.0, 1.0), rgba(0.0, 0.0, 1.0, 0.0), 0.5);
        assert_eq!(mixed.to_css(), "rgba(255, 0, 0, 0.5)");
        let gray = mix_color(rgba(0.0, 0.0, 0.0, 1.0), rgba(1.0, 1.0, 1.0, 1.0), 0.5);
        assert_eq!(gray.to_css(), "rgb(128, 128, 128)");
        assert!(gray.modern.is_none());
    }

    #[test]
    fn modern_colors_mix_in_oklab() {
        let Some(ColorValue::Rgba(from)) =
            values::color("oklch(0.5 0.1 30)", Rgba::TRANSPARENT, false)
        else {
            panic!("color parses");
        };
        let mixed = mix_color(from, rgba(1.0, 1.0, 1.0, 1.0), 0.5);
        assert_eq!(mixed.modern.map(|modern| modern.prefix), Some("oklab("));
        assert!((mixed.modern.unwrap().channels[0] - 0.75).abs() < 1e-3);
    }

    #[test]
    fn visibility_and_display_follow_discrete_rules() {
        let (hidden, shown) = (Value::Visible(false), Value::Visible(true));
        assert_eq!(blend("visibility", &hidden, &shown, 0.0), hidden);
        assert_eq!(blend("visibility", &hidden, &shown, 0.1), shown);
        assert_eq!(blend("visibility", &shown, &hidden, 0.9), shown);
        assert_eq!(blend("visibility", &shown, &hidden, 1.0), hidden);
        let (none, block) = (
            Value::Keyword("none".to_owned()),
            Value::Keyword("block".to_owned()),
        );
        assert_eq!(blend("display", &block, &none, 0.99), block);
        assert_eq!(blend("display", &block, &none, 1.0), none);
        assert_eq!(blend("display", &none, &block, 0.01), block);
        let (flex, grid) = (
            Value::Keyword("flex".to_owned()),
            Value::Keyword("grid".to_owned()),
        );
        assert_eq!(blend("display", &flex, &grid, 0.4), flex);
    }

    #[test]
    fn shadow_and_filter_lists_pad_with_neutral_values() {
        let shadow = Shadow {
            x: 10.0,
            y: 4.0,
            blur: 8.0,
            spread: 0.0,
            color: ColorValue::Rgba(rgba(0.0, 0.0, 0.0, 1.0)),
            inset: false,
        };
        let Some(Value::Shadows(mixed)) = interpolate(
            "box-shadow",
            &Value::Shadows(vec![]),
            &Value::Shadows(vec![shadow]),
            0.5,
        ) else {
            panic!("shadows interpolate");
        };
        assert_eq!((mixed[0].x, mixed[0].blur), (5.0, 4.0));
        let blur = Filter {
            kind: 0,
            amount: 10.0,
            shadow: None,
            url: None,
        };
        let Some(Value::Filters(filters)) = interpolate(
            "filter",
            &Value::Filters(vec![]),
            &Value::Filters(vec![blur]),
            0.5,
        ) else {
            panic!("filters interpolate");
        };
        assert_eq!(filters[0].amount, 5.0);
    }

    #[test]
    fn unknown_values_interpolate_number_by_number() {
        assert_eq!(
            mix_text("2px 4px", "4px 8px", 0.5).as_deref(),
            Some("3px 6px")
        );
        assert_eq!(
            mix_text("red", "blue", 0.5).as_deref(),
            Some("rgb(128, 0, 128)")
        );
        assert_eq!(mix_text("solid", "dashed", 0.5), None);
    }

    #[test]
    fn individual_rotations_slerp_between_axes() {
        let (axis, angle) = mix_rotate(([1.0, 0.0, 0.0], 90.0), ([0.0, 1.0, 0.0], 90.0), 0.5);
        assert!((angle - 70.528_78).abs() < 1e-3);
        assert!((axis[0] - axis[1]).abs() < 1e-5);
        let same = mix_rotate(([0.0, 0.0, 1.0], 0.0), ([0.0, 0.0, 1.0], 360.0), 0.25);
        assert_eq!(same, ([0.0, 0.0, 1.0], 90.0));
    }
}
