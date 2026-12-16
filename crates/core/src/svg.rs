use std::rc::Rc;

use crate::values::{self, ColorValue, Len, Rgba, Units};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Fallback {
    None,
    Color(ColorValue),
}

#[derive(Debug, Clone, PartialEq)]
pub enum SvgPaint {
    None,
    Color(ColorValue),
    Url(Rc<str>, Option<Fallback>),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum BaselineShift {
    Sub,
    Super,
    Len(Len),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Svg {
    pub fill: SvgPaint,
    pub fill_opacity: f32,
    pub fill_rule: u8,
    pub stroke: SvgPaint,
    pub stroke_width: Len,
    pub stroke_opacity: f32,
    pub linecap: u8,
    pub linejoin: u8,
    pub miterlimit: f32,
    pub dasharray: Vec<Len>,
    pub dashoffset: Len,
    pub non_scaling_stroke: bool,
    pub stop_color: ColorValue,
    pub stop_opacity: f32,
    pub transform_box: u8,
    pub cx: Len,
    pub cy: Len,
    pub r: Len,
    pub rx: Option<Len>,
    pub ry: Option<Len>,
    pub x: Len,
    pub y: Len,
    pub d: Option<Rc<str>>,
    pub clip_path: Option<Rc<str>>,
    pub clip_shape: Option<Rc<crate::shape::ClipShape>>,
    pub clip_rule: u8,
    pub mask: Option<Rc<crate::mask::Mask>>,
    pub text_anchor: u8,
    pub baseline: u8,
    pub baseline_shift: BaselineShift,
    pub alignment: u8,
    pub writing_mode: u8,
    pub text_orientation: u8,
    pub text_combine: bool,
    pub markers: [Option<Rc<str>>; 3],
    pub paint_order: Option<[u8; 3]>,
    pub shape_rendering: u8,
    pub color_interpolation: u8,
    pub color_interpolation_filters: u8,
    pub color_rendering: u8,
    pub image_rendering: u8,
    pub image_orientation: u8,
    pub buffered_rendering: u8,
    pub flood_color: ColorValue,
    pub flood_opacity: f32,
    pub lighting_color: ColorValue,
    pub alpha_mask: bool,
}

pub const MARKERS: [&str; 3] = ["marker-start", "marker-mid", "marker-end"];
pub const PAINT_ORDER: [&str; 3] = ["fill", "stroke", "markers"];
pub const SHAPE_RENDERINGS: [&str; 4] =
    ["auto", "optimizeSpeed", "crispEdges", "geometricPrecision"];
pub const COLOR_INTERPOLATIONS: [&str; 3] = ["auto", "sRGB", "linearRGB"];
pub const COLOR_RENDERINGS: [&str; 3] = ["auto", "optimizeSpeed", "optimizeQuality"];
pub const IMAGE_RENDERINGS: [&str; 4] = [
    "auto",
    "-webkit-optimize-contrast",
    "pixelated",
    "crisp-edges",
];
pub const IMAGE_ORIENTATIONS: [&str; 2] = ["from-image", "none"];
pub const BUFFERED_RENDERINGS: [&str; 3] = ["auto", "dynamic", "static"];

fn marker(value: &str) -> Option<Option<Rc<str>>> {
    if value.eq_ignore_ascii_case("none") {
        return Some(None);
    }
    let inner = value.strip_prefix("url(")?.strip_suffix(')')?.trim();
    let inner = inner
        .strip_prefix('"')
        .and_then(|rest| rest.strip_suffix('"'))
        .or_else(|| {
            inner
                .strip_prefix('\'')
                .and_then(|rest| rest.strip_suffix('\''))
        })
        .unwrap_or(inner);
    Some(Some(Rc::from(inner)))
}

fn paint_order(value: &str) -> Option<Option<[u8; 3]>> {
    if value.eq_ignore_ascii_case("normal") {
        return Some(None);
    }
    let mut order: Vec<u8> = Vec::new();
    for word in value.split_ascii_whitespace() {
        let index = keyword(&PAINT_ORDER, word)?;
        if order.contains(&index) {
            return None;
        }
        order.push(index);
    }
    if order.is_empty() {
        return None;
    }
    order.extend(
        (0..3)
            .filter(|index| !order.contains(index))
            .collect::<Vec<u8>>(),
    );
    Some(Some([order[0], order[1], order[2]]))
}

fn paint_order_css(order: Option<[u8; 3]>) -> String {
    let Some([first, second, _]) = order else {
        return "normal".to_owned();
    };
    let implied = (0..3).find(|index| *index != first);
    let mut out = PAINT_ORDER[usize::from(first)].to_owned();
    if Some(second) != implied {
        out.push(' ');
        out.push_str(PAINT_ORDER[usize::from(second)]);
    }
    out
}

impl Default for Svg {
    fn default() -> Self {
        Self {
            fill: SvgPaint::Color(ColorValue::Rgba(Rgba::BLACK)),
            fill_opacity: 1.0,
            fill_rule: 0,
            stroke: SvgPaint::None,
            stroke_width: Len::px(1.0),
            stroke_opacity: 1.0,
            linecap: 0,
            linejoin: 0,
            miterlimit: 4.0,
            dasharray: Vec::new(),
            dashoffset: Len::ZERO,
            non_scaling_stroke: false,
            stop_color: ColorValue::Rgba(Rgba::BLACK),
            markers: [None, None, None],
            paint_order: None,
            shape_rendering: 0,
            color_interpolation: 1,
            color_interpolation_filters: 2,
            color_rendering: 0,
            image_rendering: 0,
            image_orientation: 0,
            buffered_rendering: 0,
            flood_color: ColorValue::Rgba(Rgba::BLACK),
            flood_opacity: 1.0,
            lighting_color: ColorValue::Rgba(Rgba::WHITE),
            alpha_mask: false,
            stop_opacity: 1.0,
            transform_box: 0,
            cx: Len::ZERO,
            cy: Len::ZERO,
            r: Len::ZERO,
            rx: None,
            ry: None,
            x: Len::ZERO,
            y: Len::ZERO,
            d: None,
            clip_path: None,
            clip_shape: None,
            clip_rule: 0,
            mask: None,
            text_anchor: 0,
            baseline: 0,
            baseline_shift: BaselineShift::Len(Len::ZERO),
            alignment: 0,
            writing_mode: 0,
            text_orientation: 0,
            text_combine: false,
        }
    }
}

impl Svg {
    pub fn inherited(parent: &Rc<Self>) -> Rc<Self> {
        let reset = Self {
            fill: parent.fill.clone(),
            fill_opacity: parent.fill_opacity,
            fill_rule: parent.fill_rule,
            stroke: parent.stroke.clone(),
            stroke_width: parent.stroke_width,
            stroke_opacity: parent.stroke_opacity,
            linecap: parent.linecap,
            linejoin: parent.linejoin,
            miterlimit: parent.miterlimit,
            dasharray: parent.dasharray.clone(),
            dashoffset: parent.dashoffset,
            clip_rule: parent.clip_rule,
            text_anchor: parent.text_anchor,
            baseline: parent.baseline,
            writing_mode: parent.writing_mode,
            text_orientation: parent.text_orientation,
            text_combine: parent.text_combine,
            markers: parent.markers.clone(),
            paint_order: parent.paint_order,
            shape_rendering: parent.shape_rendering,
            color_interpolation: parent.color_interpolation,
            color_interpolation_filters: parent.color_interpolation_filters,
            color_rendering: parent.color_rendering,
            image_rendering: parent.image_rendering,
            image_orientation: parent.image_orientation,
            ..Self::default()
        };
        if reset == **parent {
            parent.clone()
        } else {
            Rc::new(reset)
        }
    }
}

pub const FILL_RULES: [&str; 2] = ["nonzero", "evenodd"];
pub const LINECAPS: [&str; 3] = ["butt", "round", "square"];
pub const LINEJOINS: [&str; 3] = ["miter", "round", "bevel"];
pub const TRANSFORM_BOXES: [&str; 5] = [
    "view-box",
    "fill-box",
    "stroke-box",
    "content-box",
    "border-box",
];

pub const INHERITED: [&str; 30] = [
    "marker-start",
    "marker-mid",
    "marker-end",
    "paint-order",
    "shape-rendering",
    "color-interpolation",
    "color-interpolation-filters",
    "color-rendering",
    "image-rendering",
    "image-orientation",
    "fill",
    "fill-opacity",
    "fill-rule",
    "stroke",
    "stroke-width",
    "stroke-opacity",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-miterlimit",
    "stroke-dasharray",
    "stroke-dashoffset",
    "clip-rule",
    "text-anchor",
    "dominant-baseline",
    "writing-mode",
    "-webkit-writing-mode",
    "text-orientation",
    "-webkit-text-orientation",
    "text-combine-upright",
    "-webkit-text-combine",
];

pub const WRITING_MODES: [&str; 5] = [
    "horizontal-tb",
    "vertical-rl",
    "vertical-lr",
    "sideways-rl",
    "sideways-lr",
];
pub const TEXT_ORIENTATIONS: [&str; 3] = ["mixed", "upright", "sideways"];
pub const TEXT_ANCHORS: [&str; 3] = ["start", "middle", "end"];
pub const BASELINES: [&str; 12] = [
    "auto",
    "alphabetic",
    "ideographic",
    "middle",
    "central",
    "mathematical",
    "hanging",
    "text-before-edge",
    "text-after-edge",
    "use-script",
    "no-change",
    "reset-size",
];

pub const ALIGNMENTS: [(&str, u8); 12] = [
    ("auto", 0),
    ("baseline", 0),
    ("before-edge", 7),
    ("text-before-edge", 7),
    ("middle", 3),
    ("central", 4),
    ("after-edge", 8),
    ("text-after-edge", 8),
    ("ideographic", 2),
    ("alphabetic", 1),
    ("hanging", 6),
    ("mathematical", 5),
];

pub const GEOMETRY: [&str; 8] = ["cx", "cy", "r", "rx", "ry", "x", "y", "d"];

pub const PRESENTATION: [&str; 48] = [
    "mask-type",
    "marker-start",
    "marker-mid",
    "marker-end",
    "paint-order",
    "shape-rendering",
    "color-interpolation",
    "color-interpolation-filters",
    "color-rendering",
    "image-rendering",
    "buffered-rendering",
    "flood-color",
    "flood-opacity",
    "lighting-color",
    "fill",
    "fill-opacity",
    "fill-rule",
    "stroke",
    "stroke-width",
    "stroke-opacity",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-miterlimit",
    "stroke-dasharray",
    "stroke-dashoffset",
    "vector-effect",
    "stop-color",
    "stop-opacity",
    "opacity",
    "color",
    "display",
    "visibility",
    "pointer-events",
    "clip-path",
    "clip-rule",
    "mask",
    "filter",
    "text-anchor",
    "dominant-baseline",
    "baseline-shift",
    "alignment-baseline",
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "letter-spacing",
    "word-spacing",
    "writing-mode",
];

pub fn maps(tag: &str, name: &str) -> bool {
    match name {
        "cx" | "cy" => matches!(tag, "circle" | "ellipse"),
        "r" => tag == "circle",
        "rx" | "ry" => matches!(tag, "ellipse" | "rect"),
        "x" | "y" => matches!(
            tag,
            "rect" | "image" | "foreignObject" | "svg" | "use" | "symbol"
        ),
        "width" | "height" => matches!(tag, "rect" | "image" | "foreignObject" | "mask"),
        "d" => tag == "path",
        _ => PRESENTATION.contains(&name),
    }
}

pub fn is_longhand(name: &str) -> bool {
    INHERITED.contains(&name)
        || matches!(
            name,
            "marker-start"
                | "marker-mid"
                | "marker-end"
                | "paint-order"
                | "shape-rendering"
                | "color-interpolation"
                | "color-interpolation-filters"
                | "color-rendering"
                | "image-rendering"
                | "buffered-rendering"
                | "flood-color"
                | "flood-opacity"
                | "lighting-color"
                | "mask-type"
                | "vector-effect"
                | "stop-color"
                | "stop-opacity"
                | "transform-box"
                | "clip-path"
                | "baseline-shift"
                | "alignment-baseline"
        )
        || crate::mask::handles(name)
        || GEOMETRY.contains(&name)
}

fn keyword(list: &[&str], value: &str) -> Option<u8> {
    list.iter()
        .position(|word| word.eq_ignore_ascii_case(value))
        .and_then(|index| u8::try_from(index).ok())
}

fn fraction(value: &str, units: &Units) -> Option<f32> {
    let value = match values::number_or_length(value, units)? {
        Ok(number) => number,
        Err(len) if len.px == 0.0 => len.pct / 100.0,
        Err(_) => return None,
    };
    Some(value.clamp(0.0, 1.0))
}

fn length(value: &str, units: &Units) -> Option<Len> {
    match values::number_or_length(value, units)? {
        Ok(number) => Some(Len::px(number)),
        Err(len) => Some(len),
    }
}

fn auto_length(value: &str, units: &Units) -> Option<Option<Len>> {
    if value.eq_ignore_ascii_case("auto") {
        return Some(None);
    }
    length(value, units)
        .filter(|len| len.px >= 0.0 && len.pct >= 0.0)
        .map(Some)
}

fn function<'a>(value: &'a str, name: &str) -> Option<&'a str> {
    let open = value.find('(')?;
    value[..open]
        .trim()
        .eq_ignore_ascii_case(name)
        .then(|| value[open + 1..].strip_suffix(')'))
        .flatten()
        .map(|inner| inner.trim().trim_matches(['"', '\'']))
}

fn reference(value: &str) -> Option<Option<Rc<str>>> {
    if value.eq_ignore_ascii_case("none") {
        return Some(None);
    }
    function(value, "url")
        .filter(|url| !url.is_empty())
        .map(|url| Some(Rc::from(url)))
}

fn path_value(value: &str) -> Option<Option<Rc<str>>> {
    if value.eq_ignore_ascii_case("none") {
        return Some(None);
    }
    path_data(function(value, "path")?).map(|data| Some(Rc::from(data)))
}

pub fn path_data(data: &str) -> Option<String> {
    use svgtypes::PathSegment as S;
    let number = |value: f64| values::serialize_number(value as f32);
    let mut out: Vec<String> = Vec::new();
    let (mut cx, mut cy, mut sx, mut sy) = (0.0, 0.0, 0.0, 0.0);
    for segment in svgtypes::PathParser::from(data) {
        let Ok(segment) = segment else { break };
        let at = |abs: bool, x: f64, y: f64| if abs { (x, y) } else { (cx + x, cy + y) };
        let (text, end) = match segment {
            S::MoveTo { abs, x, y } => {
                let (x, y) = at(abs, x, y);
                (sx, sy) = (x, y);
                (format!("M {} {}", number(x), number(y)), (x, y))
            }
            S::LineTo { abs, x, y } => {
                let (x, y) = at(abs, x, y);
                (format!("L {} {}", number(x), number(y)), (x, y))
            }
            S::HorizontalLineTo { abs, x } => {
                let x = if abs { x } else { cx + x };
                (format!("H {}", number(x)), (x, cy))
            }
            S::VerticalLineTo { abs, y } => {
                let y = if abs { y } else { cy + y };
                (format!("V {}", number(y)), (cx, y))
            }
            S::CurveTo {
                abs,
                x1,
                y1,
                x2,
                y2,
                x,
                y,
            } => {
                let ((x1, y1), (x2, y2), (x, y)) =
                    (at(abs, x1, y1), at(abs, x2, y2), at(abs, x, y));
                (
                    format!(
                        "C {} {} {} {} {} {}",
                        number(x1),
                        number(y1),
                        number(x2),
                        number(y2),
                        number(x),
                        number(y)
                    ),
                    (x, y),
                )
            }
            S::SmoothCurveTo { abs, x2, y2, x, y } => {
                let ((x2, y2), (x, y)) = (at(abs, x2, y2), at(abs, x, y));
                (
                    format!(
                        "S {} {} {} {}",
                        number(x2),
                        number(y2),
                        number(x),
                        number(y)
                    ),
                    (x, y),
                )
            }
            S::Quadratic { abs, x1, y1, x, y } => {
                let ((x1, y1), (x, y)) = (at(abs, x1, y1), at(abs, x, y));
                (
                    format!(
                        "Q {} {} {} {}",
                        number(x1),
                        number(y1),
                        number(x),
                        number(y)
                    ),
                    (x, y),
                )
            }
            S::SmoothQuadratic { abs, x, y } => {
                let (x, y) = at(abs, x, y);
                (format!("T {} {}", number(x), number(y)), (x, y))
            }
            S::EllipticalArc {
                abs,
                rx,
                ry,
                x_axis_rotation,
                large_arc,
                sweep,
                x,
                y,
            } => {
                let (x, y) = at(abs, x, y);
                (
                    format!(
                        "A {} {} {} {} {} {} {}",
                        number(rx),
                        number(ry),
                        number(x_axis_rotation),
                        u8::from(large_arc),
                        u8::from(sweep),
                        number(x),
                        number(y)
                    ),
                    (x, y),
                )
            }
            S::ClosePath { .. } => ("Z".to_owned(), (sx, sy)),
        };
        out.push(text);
        (cx, cy) = end;
    }
    (!out.is_empty()).then(|| out.join(" "))
}

fn paint(value: &str, dark: bool) -> Option<SvgPaint> {
    if value.eq_ignore_ascii_case("none") {
        return Some(SvgPaint::None);
    }
    if value.len() > 4 && value[..4].eq_ignore_ascii_case("url(") {
        let close = value.find(')')?;
        let url = value[4..close].trim().trim_matches(['"', '\'']);
        let rest = value[close + 1..].trim();
        let fallback = match rest {
            "" => None,
            _ if rest.eq_ignore_ascii_case("none") => Some(Fallback::None),
            _ => Some(Fallback::Color(values::color(rest, Rgba::BLACK, dark)?)),
        };
        return Some(SvgPaint::Url(Rc::from(url), fallback));
    }
    values::color(value, Rgba::BLACK, dark).map(SvgPaint::Color)
}

fn dashes(value: &str, units: &Units) -> Option<Vec<Len>> {
    if value.eq_ignore_ascii_case("none") {
        return Some(Vec::new());
    }
    value
        .split([',', ' ', '\t', '\n'])
        .filter(|part| !part.is_empty())
        .map(|part| length(part, units).filter(|len| len.px >= 0.0 && len.pct >= 0.0))
        .collect()
}

pub fn set(svg: &mut Svg, name: &str, value: &str, units: &Units, dark: bool) -> bool {
    match name {
        "fill" => paint(value, dark).map(|paint| svg.fill = paint).is_some(),
        "stroke" => paint(value, dark).map(|paint| svg.stroke = paint).is_some(),
        "fill-opacity" => fraction(value, units)
            .map(|v| svg.fill_opacity = v)
            .is_some(),
        "stroke-opacity" => fraction(value, units)
            .map(|v| svg.stroke_opacity = v)
            .is_some(),
        "stop-opacity" => fraction(value, units)
            .map(|v| svg.stop_opacity = v)
            .is_some(),
        "fill-rule" => keyword(&FILL_RULES, value)
            .map(|v| svg.fill_rule = v)
            .is_some(),
        "stroke-linecap" => keyword(&LINECAPS, value).map(|v| svg.linecap = v).is_some(),
        "stroke-linejoin" => keyword(&LINEJOINS, value)
            .map(|v| svg.linejoin = v)
            .is_some(),
        "stroke-width" => length(value, units)
            .filter(|len| len.px >= 0.0 && len.pct >= 0.0)
            .map(|v| svg.stroke_width = v)
            .is_some(),
        "stroke-dashoffset" => length(value, units).map(|v| svg.dashoffset = v).is_some(),
        "stroke-miterlimit" => values::number(value, units)
            .filter(|v| *v >= 1.0)
            .map(|v| svg.miterlimit = v)
            .is_some(),
        "stroke-dasharray" => dashes(value, units).map(|v| svg.dasharray = v).is_some(),
        "vector-effect" => keyword(&["none", "non-scaling-stroke"], value)
            .map(|v| svg.non_scaling_stroke = v == 1)
            .is_some(),
        "stop-color" => values::color(value, Rgba::BLACK, dark)
            .map(|v| svg.stop_color = v)
            .is_some(),
        "marker-start" | "marker-mid" | "marker-end" => marker(value)
            .map(|v| svg.markers[MARKERS.iter().position(|known| *known == name).unwrap_or(0)] = v)
            .is_some(),
        "paint-order" => paint_order(value).map(|v| svg.paint_order = v).is_some(),
        "shape-rendering" => keyword(&SHAPE_RENDERINGS, value)
            .map(|v| svg.shape_rendering = v)
            .is_some(),
        "color-interpolation" => keyword(&COLOR_INTERPOLATIONS, value)
            .map(|v| svg.color_interpolation = v)
            .is_some(),
        "color-interpolation-filters" => keyword(&COLOR_INTERPOLATIONS, value)
            .map(|v| svg.color_interpolation_filters = v)
            .is_some(),
        "image-rendering" => keyword(&IMAGE_RENDERINGS, value)
            .map(|v| svg.image_rendering = v)
            .is_some(),
        "image-orientation" => keyword(&IMAGE_ORIENTATIONS, value)
            .map(|v| svg.image_orientation = v)
            .is_some(),
        "color-rendering" => keyword(&COLOR_RENDERINGS, value)
            .map(|v| svg.color_rendering = v)
            .is_some(),
        "buffered-rendering" => keyword(&BUFFERED_RENDERINGS, value)
            .map(|v| svg.buffered_rendering = v)
            .is_some(),
        "flood-color" => values::color(value, Rgba::BLACK, dark)
            .map(|v| svg.flood_color = v)
            .is_some(),
        "flood-opacity" => fraction(value, units)
            .map(|v| svg.flood_opacity = v)
            .is_some(),
        "lighting-color" => values::color(value, Rgba::WHITE, dark)
            .map(|v| svg.lighting_color = v)
            .is_some(),
        "mask-type" => keyword(&["luminance", "alpha"], value)
            .map(|v| svg.alpha_mask = v == 1)
            .is_some(),
        "transform-box" => keyword(&TRANSFORM_BOXES, value)
            .map(|v| svg.transform_box = v)
            .is_some(),
        "cx" => length(value, units).map(|v| svg.cx = v).is_some(),
        "cy" => length(value, units).map(|v| svg.cy = v).is_some(),
        "x" => length(value, units).map(|v| svg.x = v).is_some(),
        "y" => length(value, units).map(|v| svg.y = v).is_some(),
        "r" => length(value, units)
            .filter(|len| len.px >= 0.0 && len.pct >= 0.0)
            .map(|v| svg.r = v)
            .is_some(),
        "rx" => auto_length(value, units).map(|v| svg.rx = v).is_some(),
        "ry" => auto_length(value, units).map(|v| svg.ry = v).is_some(),
        "d" => path_value(value).map(|v| svg.d = v).is_some(),
        "clip-path" => {
            if let Some(url) = reference(value) {
                svg.clip_path = url;
                svg.clip_shape = None;
                true
            } else if let Some(shape) = crate::shape::parse(value, units) {
                svg.clip_path = None;
                svg.clip_shape = Some(Rc::new(shape));
                true
            } else {
                false
            }
        }
        _ if crate::mask::handles(name) => {
            with_mask(svg, |mask| crate::mask::set(mask, name, value, units, dark))
        }
        "clip-rule" => keyword(&FILL_RULES, value)
            .map(|v| svg.clip_rule = v)
            .is_some(),
        "text-anchor" => keyword(&TEXT_ANCHORS, value)
            .map(|v| svg.text_anchor = v)
            .is_some(),
        "dominant-baseline" => keyword(&BASELINES, value)
            .map(|v| svg.baseline = v)
            .is_some(),
        "baseline-shift" => match value.to_ascii_lowercase().as_str() {
            "sub" => Some(BaselineShift::Sub),
            "super" => Some(BaselineShift::Super),
            "baseline" => Some(BaselineShift::Len(Len::ZERO)),
            _ => length(value, units).map(BaselineShift::Len),
        }
        .map(|v| svg.baseline_shift = v)
        .is_some(),
        "alignment-baseline" => ALIGNMENTS
            .iter()
            .position(|(word, _)| word.eq_ignore_ascii_case(value))
            .map(|v| svg.alignment = v as u8)
            .is_some(),
        "writing-mode" | "-webkit-writing-mode" => writing_mode(name, value)
            .map(|v| svg.writing_mode = v)
            .is_some(),
        "text-orientation" | "-webkit-text-orientation" => {
            let webkit = name.starts_with('-');
            let found = match value.to_ascii_lowercase().as_str() {
                "mixed" if !webkit => Some(0),
                "vertical-right" if webkit => Some(0),
                "upright" => Some(1),
                "sideways" | "sideways-right" => Some(2),
                _ => None,
            };
            found.map(|v| svg.text_orientation = v).is_some()
        }
        "text-combine-upright" | "-webkit-text-combine" => {
            let on = if name.starts_with('-') {
                "horizontal"
            } else {
                "all"
            };
            let value = value.to_ascii_lowercase();
            (value == "none" || value == on)
                .then(|| svg.text_combine = value == on)
                .is_some()
        }
        _ => false,
    }
}

pub fn writing_mode(name: &str, value: &str) -> Option<u8> {
    if name.starts_with('-') {
        return keyword(&WRITING_MODES[..3], value);
    }
    keyword(&WRITING_MODES, value).or_else(|| {
        let legacy = ["lr", "lr-tb", "rl", "rl-tb", "tb", "tb-rl"];
        keyword(&legacy, value).map(|index| u8::from(index >= 4))
    })
}

fn with_mask(svg: &mut Svg, change: impl FnOnce(&mut crate::mask::Mask) -> bool) -> bool {
    let mut mask = svg.mask.as_deref().cloned().unwrap_or_default();
    if !change(&mut mask) {
        return false;
    }
    svg.mask = (mask != crate::mask::Mask::default()).then(|| Rc::new(mask));
    true
}

pub fn copy(svg: &mut Svg, name: &str, from: &Svg) {
    match name {
        "fill" => svg.fill = from.fill.clone(),
        "stroke" => svg.stroke = from.stroke.clone(),
        "fill-opacity" => svg.fill_opacity = from.fill_opacity,
        "stroke-opacity" => svg.stroke_opacity = from.stroke_opacity,
        "stop-opacity" => svg.stop_opacity = from.stop_opacity,
        "fill-rule" => svg.fill_rule = from.fill_rule,
        "stroke-linecap" => svg.linecap = from.linecap,
        "stroke-linejoin" => svg.linejoin = from.linejoin,
        "stroke-width" => svg.stroke_width = from.stroke_width,
        "stroke-dashoffset" => svg.dashoffset = from.dashoffset,
        "stroke-miterlimit" => svg.miterlimit = from.miterlimit,
        "stroke-dasharray" => svg.dasharray = from.dasharray.clone(),
        "vector-effect" => svg.non_scaling_stroke = from.non_scaling_stroke,
        "stop-color" => svg.stop_color = from.stop_color,
        "marker-start" => svg.markers[0].clone_from(&from.markers[0]),
        "marker-mid" => svg.markers[1].clone_from(&from.markers[1]),
        "marker-end" => svg.markers[2].clone_from(&from.markers[2]),
        "paint-order" => svg.paint_order = from.paint_order,
        "shape-rendering" => svg.shape_rendering = from.shape_rendering,
        "color-interpolation" => svg.color_interpolation = from.color_interpolation,
        "color-interpolation-filters" => {
            svg.color_interpolation_filters = from.color_interpolation_filters;
        }
        "color-rendering" => svg.color_rendering = from.color_rendering,
        "image-rendering" => svg.image_rendering = from.image_rendering,
        "image-orientation" => svg.image_orientation = from.image_orientation,
        "buffered-rendering" => svg.buffered_rendering = from.buffered_rendering,
        "flood-color" => svg.flood_color = from.flood_color,
        "flood-opacity" => svg.flood_opacity = from.flood_opacity,
        "lighting-color" => svg.lighting_color = from.lighting_color,
        "mask-type" => svg.alpha_mask = from.alpha_mask,
        "transform-box" => svg.transform_box = from.transform_box,
        "cx" => svg.cx = from.cx,
        "cy" => svg.cy = from.cy,
        "r" => svg.r = from.r,
        "rx" => svg.rx = from.rx,
        "ry" => svg.ry = from.ry,
        "x" => svg.x = from.x,
        "y" => svg.y = from.y,
        "d" => svg.d.clone_from(&from.d),
        "clip-path" => {
            svg.clip_path.clone_from(&from.clip_path);
            svg.clip_shape.clone_from(&from.clip_shape);
        }
        _ if crate::mask::handles(name) => {
            with_mask(svg, |mask| {
                crate::mask::copy(
                    mask,
                    name,
                    from.mask.as_deref().unwrap_or(&Default::default()),
                );
                true
            });
        }
        "clip-rule" => svg.clip_rule = from.clip_rule,
        "text-anchor" => svg.text_anchor = from.text_anchor,
        "dominant-baseline" => svg.baseline = from.baseline,
        "baseline-shift" => svg.baseline_shift = from.baseline_shift,
        "alignment-baseline" => svg.alignment = from.alignment,
        "writing-mode" | "-webkit-writing-mode" => svg.writing_mode = from.writing_mode,
        "text-orientation" | "-webkit-text-orientation" => {
            svg.text_orientation = from.text_orientation;
        }
        "text-combine-upright" | "-webkit-text-combine" => svg.text_combine = from.text_combine,
        _ => {}
    }
}

pub fn paint_css(paint: &SvgPaint, current: Rgba) -> String {
    match paint {
        SvgPaint::None => "none".to_owned(),
        SvgPaint::Color(color) => color.resolve(current).to_css(),
        SvgPaint::Url(url, fallback) => {
            let url = format!("url(\"{url}\")");
            match fallback {
                None => url,
                Some(Fallback::None) => format!("{url} none"),
                Some(Fallback::Color(color)) => {
                    format!("{url} {}", color.resolve(current).to_css())
                }
            }
        }
    }
}

pub fn css_value(svg: &Svg, name: &str, current: Rgba) -> Option<String> {
    let number = values::serialize_number;
    Some(match name {
        "fill" => paint_css(&svg.fill, current),
        "stroke" => paint_css(&svg.stroke, current),
        "fill-opacity" => number(svg.fill_opacity),
        "stroke-opacity" => number(svg.stroke_opacity),
        "stop-opacity" => number(svg.stop_opacity),
        "fill-rule" => FILL_RULES[usize::from(svg.fill_rule)].to_owned(),
        "stroke-linecap" => LINECAPS[usize::from(svg.linecap)].to_owned(),
        "stroke-linejoin" => LINEJOINS[usize::from(svg.linejoin)].to_owned(),
        "stroke-width" => svg.stroke_width.css(),
        "stroke-dashoffset" => svg.dashoffset.css(),
        "stroke-miterlimit" => number(svg.miterlimit),
        "stroke-dasharray" if svg.dasharray.is_empty() => "none".to_owned(),
        "stroke-dasharray" => svg
            .dasharray
            .iter()
            .map(|len| len.css())
            .collect::<Vec<String>>()
            .join(", "),
        "vector-effect" => if svg.non_scaling_stroke {
            "non-scaling-stroke"
        } else {
            "none"
        }
        .to_owned(),
        "stop-color" => svg.stop_color.resolve(current).to_css(),
        "marker-start" | "marker-mid" | "marker-end" => {
            match &svg.markers[MARKERS.iter().position(|known| *known == name).unwrap_or(0)] {
                Some(url) => format!("url(\"{url}\")"),
                None => "none".to_owned(),
            }
        }
        "paint-order" => paint_order_css(svg.paint_order),
        "shape-rendering" => {
            SHAPE_RENDERINGS[usize::from(svg.shape_rendering)].to_ascii_lowercase()
        }
        "color-interpolation" => {
            COLOR_INTERPOLATIONS[usize::from(svg.color_interpolation)].to_ascii_lowercase()
        }
        "color-interpolation-filters" => {
            COLOR_INTERPOLATIONS[usize::from(svg.color_interpolation_filters)].to_ascii_lowercase()
        }
        "image-rendering" => IMAGE_RENDERINGS[usize::from(svg.image_rendering)].to_owned(),
        "image-orientation" => IMAGE_ORIENTATIONS[usize::from(svg.image_orientation)].to_owned(),
        "color-rendering" => {
            COLOR_RENDERINGS[usize::from(svg.color_rendering)].to_ascii_lowercase()
        }
        "buffered-rendering" => BUFFERED_RENDERINGS[usize::from(svg.buffered_rendering)].to_owned(),
        "flood-color" => svg.flood_color.resolve(current).to_css(),
        "flood-opacity" => number(svg.flood_opacity),
        "lighting-color" => svg.lighting_color.resolve(current).to_css(),
        "mask-type" => if svg.alpha_mask { "alpha" } else { "luminance" }.to_owned(),
        "transform-box" => TRANSFORM_BOXES[usize::from(svg.transform_box)].to_owned(),
        "cx" => svg.cx.css(),
        "cy" => svg.cy.css(),
        "r" => svg.r.css(),
        "x" => svg.x.css(),
        "y" => svg.y.css(),
        "rx" => svg.rx.map_or_else(|| "auto".to_owned(), |len| len.css()),
        "ry" => svg.ry.map_or_else(|| "auto".to_owned(), |len| len.css()),
        "d" => svg
            .d
            .as_ref()
            .map_or_else(|| "none".to_owned(), |data| format!("path(\"{data}\")")),
        "clip-path" => match (&svg.clip_path, &svg.clip_shape) {
            (Some(url), _) => format!("url(\"{url}\")"),
            (None, Some(shape)) => shape.css(),
            (None, None) => "none".to_owned(),
        },
        _ if crate::mask::handles(name) => crate::mask::css_value(
            svg.mask.as_deref().unwrap_or(&crate::mask::Mask::default()),
            name,
            current,
        )?,
        "clip-rule" => FILL_RULES[usize::from(svg.clip_rule)].to_owned(),
        "text-anchor" => TEXT_ANCHORS[usize::from(svg.text_anchor)].to_owned(),
        "dominant-baseline" => BASELINES[usize::from(svg.baseline)].to_owned(),
        "baseline-shift" => match svg.baseline_shift {
            BaselineShift::Sub => "sub".to_owned(),
            BaselineShift::Super => "super".to_owned(),
            BaselineShift::Len(len) => len.css(),
        },
        "alignment-baseline" => ALIGNMENTS[usize::from(svg.alignment)].0.to_owned(),
        "writing-mode" | "-webkit-writing-mode" => {
            WRITING_MODES[usize::from(svg.writing_mode)].to_owned()
        }
        "text-orientation" => TEXT_ORIENTATIONS[usize::from(svg.text_orientation)].to_owned(),
        "-webkit-text-orientation" => {
            ["vertical-right", "upright", "sideways"][usize::from(svg.text_orientation)].to_owned()
        }
        "text-combine-upright" => if svg.text_combine { "all" } else { "none" }.to_owned(),
        "-webkit-text-combine" => if svg.text_combine {
            "horizontal"
        } else {
            "none"
        }
        .to_owned(),
        _ => return None,
    })
}

pub fn transform_attribute(value: &str) -> Option<String> {
    let transform: svgtypes::Transform = value.parse().ok()?;
    let parts = [
        transform.a,
        transform.b,
        transform.c,
        transform.d,
        transform.e,
        transform.f,
    ];
    if parts.iter().any(|part| !part.is_finite()) {
        return None;
    }
    Some(format!(
        "matrix({})",
        parts.map(|part| part.to_string()).join(", ")
    ))
}

pub fn view_box(value: &str) -> Option<[f32; 4]> {
    let parts: Vec<f32> = value
        .split([',', ' ', '\t', '\n'])
        .filter(|part| !part.is_empty())
        .map(str::parse)
        .collect::<Result<_, _>>()
        .ok()?;
    let [x, y, width, height] = parts[..] else {
        return None;
    };
    (width > 0.0 && height > 0.0).then_some([x, y, width, height])
}
