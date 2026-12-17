use std::rc::Rc;

use crate::motion_path::{self, OffsetPath, OffsetPosition};
use crate::values::{self, ColorValue, Len, Rgba, Units};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Shadow {
    pub x: f32,
    pub y: f32,
    pub blur: f32,
    pub spread: f32,
    pub color: ColorValue,
    pub inset: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Filter {
    pub kind: u8,
    pub amount: f32,
    pub shadow: Option<Shadow>,
    pub url: Option<std::sync::Arc<str>>,
}

pub const FILTER_URL: u8 = 10;

pub const FILTERS: [&str; 11] = [
    "blur",
    "brightness",
    "contrast",
    "grayscale",
    "hue-rotate",
    "invert",
    "opacity",
    "saturate",
    "sepia",
    "drop-shadow",
    "url",
];

#[derive(Debug, Clone, PartialEq)]
pub enum Transform {
    Translate(Len, Len, f32),
    Scale(f32, f32, f32),
    Rotate([f32; 3], f32),
    Skew(f32, f32),
    Perspective(Option<f32>),
    Matrix([f64; 16]),
    Blend(Rc<crate::animation::transform::Blend>),
}

impl Transform {
    pub fn matrix(&self, size: [f32; 2]) -> Matrix {
        match *self {
            Self::Blend(ref blend) => blend.matrix(size),
            Self::Translate(x, y, z) => translation(
                f64::from(x.resolve(size[0])),
                f64::from(y.resolve(size[1])),
                f64::from(z),
            ),
            Self::Scale(x, y, z) => scaling(f64::from(x), f64::from(y), f64::from(z)),
            Self::Rotate(axis, degrees) => rotation(axis, degrees),
            Self::Skew(x, y) => skewing(x, y),
            Self::Perspective(None) => IDENTITY,
            Self::Perspective(Some(distance)) => {
                let mut out = IDENTITY;
                out[11] = -1.0 / f64::from(distance.max(1.0));
                out
            }
            Self::Matrix(matrix) => matrix,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Direction {
    Angle(f32),
    Side(Option<bool>, Option<bool>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Extent {
    ClosestSide,
    FarthestSide,
    ClosestCorner,
    FarthestCorner,
}

const EXTENTS: [(&str, Extent); 4] = [
    ("closest-side", Extent::ClosestSide),
    ("farthest-side", Extent::FarthestSide),
    ("closest-corner", Extent::ClosestCorner),
    ("farthest-corner", Extent::FarthestCorner),
];

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Shape {
    Linear(Direction),
    Radial {
        circle: bool,
        explicit_shape: bool,
        extent: Extent,
        radii: Option<(Len, Option<Len>)>,
        at: Option<[Len; 2]>,
    },
    Conic {
        from: f32,
        at: Option<[Len; 2]>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stop {
    pub color: Option<ColorValue>,
    pub position: Option<Len>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Gradient {
    pub shape: Shape,
    pub repeating: bool,
    pub space: Option<(String, Option<String>)>,
    pub stops: Vec<Stop>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Image {
    None,
    Url(Rc<str>),
    Set(Rc<ImageSet>),
    Gradient(Rc<Gradient>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct ImageSet {
    pub url: Rc<str>,
    pub resolution: f32,
    pub css: String,
}

impl Image {
    pub fn url(&self) -> Option<&Rc<str>> {
        match self {
            Self::Url(url) => Some(url),
            Self::Set(set) => Some(&set.url),
            _ => None,
        }
    }
}

const IMAGE_TYPES: [&str; 8] = [
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/gif",
    "image/webp",
    "image/avif",
    "image/svg+xml",
    "image/bmp",
];

fn image_set(inner: &str) -> Option<Image> {
    let mut options = Vec::new();
    let mut css = Vec::new();
    for option in crate::values::split_top_level(inner, ',') {
        let parts = words(option.trim());
        let (first, rest) = parts.split_first()?;
        let url = match function(first) {
            Some((name, inner)) if name == "url" => inner.trim_matches(|c| c == '"' || c == '\''),
            None if first.len() >= 2 && (first.starts_with('"') || first.starts_with('\'')) => {
                &first[1..first.len() - 1]
            }
            _ => return None,
        };
        let mut resolution = None;
        let mut mime = None;
        for part in rest {
            if let Some((name, inner)) = function(part) {
                if name != "type" || mime.is_some() {
                    return None;
                }
                mime = Some(
                    inner
                        .trim_matches(|c| c == '"' || c == '\'')
                        .to_ascii_lowercase(),
                );
                continue;
            }
            if resolution.is_some() {
                return None;
            }
            let lower = part.to_ascii_lowercase();
            let (number, factor) = [
                ("dppx", 1.0),
                ("dpcm", 2.54 / 96.0),
                ("dpi", 1.0 / 96.0),
                ("x", 1.0),
            ]
            .into_iter()
            .find_map(|(unit, factor)| lower.strip_suffix(unit).map(|number| (number, factor)))?;
            let value = number.parse::<f32>().ok()? * factor;
            if value <= 0.0 {
                return None;
            }
            resolution = Some(value);
        }
        let resolution = resolution.unwrap_or(1.0);
        let mut text = format!(
            "url(\"{url}\") {}x",
            crate::values::serialize_number(resolution)
        );
        if let Some(mime) = &mime {
            text.push_str(&format!(" type(\"{mime}\")"));
        }
        css.push(text);
        if mime
            .as_deref()
            .is_none_or(|mime| IMAGE_TYPES.contains(&mime))
        {
            options.push((Rc::<str>::from(url), resolution));
        }
    }
    options.sort_by(|a, b| a.1.total_cmp(&b.1));
    let scale = crate::device::scale();
    let (url, resolution) = options
        .iter()
        .find(|(_, resolution)| *resolution >= scale)
        .or(options.last())
        .cloned()
        .unwrap_or((Rc::from(""), 1.0));
    Some(Image::Set(Rc::new(ImageSet {
        url,
        resolution,
        css: format!("image-set({})", css.join(", ")),
    })))
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Size {
    Cover,
    Contain,
    Explicit(Option<Len>, Option<Len>),
}

pub const REPEATS: [&str; 4] = ["repeat", "space", "round", "no-repeat"];
pub const BOXES: [&str; 4] = ["border-box", "padding-box", "content-box", "text"];
pub const ATTACHMENTS: [&str; 3] = ["scroll", "fixed", "local"];
pub const FIXED: u8 = 1;
pub const LOCAL: u8 = 2;
pub const OUTLINE_STYLES: [&str; 10] = [
    "none", "auto", "solid", "dashed", "dotted", "double", "groove", "ridge", "inset", "outset",
];
const OVERSCROLL: [&str; 3] = ["auto", "contain", "none"];
const SCROLLBAR_GUTTER: [&str; 3] = ["auto", "stable", "stable both-edges"];
const SCROLLBAR_WIDTH: [&str; 3] = ["auto", "thin", "none"];
const SCROLL_BEHAVIOR: [&str; 2] = ["auto", "smooth"];
pub const BORDER_REPEATS: [&str; 4] = ["stretch", "repeat", "round", "space"];
const RESIZE: [&str; 6] = ["none", "both", "horizontal", "vertical", "block", "inline"];
pub const BLEND_MODES: [&str; 18] = [
    "normal",
    "multiply",
    "screen",
    "overlay",
    "darken",
    "lighten",
    "color-dodge",
    "color-burn",
    "hard-light",
    "soft-light",
    "difference",
    "exclusion",
    "hue",
    "saturation",
    "color",
    "luminosity",
    "plus-lighter",
    "plus-darker",
];

#[derive(Debug, Clone, PartialEq)]
pub struct Paint {
    pub shadows: Vec<Shadow>,
    pub images: Vec<Image>,
    pub sizes: Vec<Size>,
    pub positions: Vec<[Len; 2]>,
    pub position_counts: [usize; 2],
    pub repeats: Vec<[u8; 2]>,
    pub clips: Vec<u8>,
    pub origins: Vec<u8>,
    pub attachments: Vec<u8>,
    pub blends: Vec<u8>,
    pub transform: Vec<Transform>,
    pub translate: Option<(Len, Len, f32)>,
    pub scale: Option<[f32; 3]>,
    pub rotate: Option<([f32; 3], f32)>,
    pub origin: ([Len; 2], f32),
    pub perspective: Option<f32>,
    pub perspective_origin: [Len; 2],
    pub outline_width: f32,
    pub outline_style: u8,
    pub outline_color: ColorValue,
    pub outline_offset: f32,
    pub clip_margin: (u8, f32),
    pub filters: Vec<Filter>,
    pub backdrop: Vec<Filter>,
    pub blend: u8,
    pub will_change: Rc<str>,
    pub overscroll: [u8; 2],
    pub resize: u8,
    pub scrollbar_gutter: u8,
    pub scrollbar_width: u8,
    pub smooth_scroll: bool,
    pub border_image: BorderImage,
    pub isolate: bool,
    pub animated: bool,
    pub preserve_3d: bool,
    pub backface_hidden: bool,
    pub offset_path: Option<OffsetPath>,
    pub offset_distance: Len,
    pub offset_position: OffsetPosition,
    pub offset_anchor: Option<[Len; 2]>,
    pub offset_rotate: (bool, f32),
    pub corner_shape: [f32; 4],
}

impl Default for Paint {
    fn default() -> Self {
        let center = Len {
            px: 0.0,
            pct: 50.0,
            expr: 0,
        };
        Self {
            shadows: Vec::new(),
            images: vec![Image::None],
            sizes: vec![Size::Explicit(None, None)],
            positions: vec![[Len::ZERO_PERCENT; 2]],
            position_counts: [1, 1],
            repeats: vec![[0, 0]],
            clips: vec![0],
            origins: vec![1],
            attachments: vec![0],
            blends: vec![0],
            transform: Vec::new(),
            translate: None,
            scale: None,
            rotate: None,
            origin: ([center, center], 0.0),
            perspective: None,
            perspective_origin: [center, center],
            outline_width: 3.0,
            outline_style: 0,
            outline_color: ColorValue::Current,
            outline_offset: 0.0,
            clip_margin: (0, 0.0),
            filters: Vec::new(),
            backdrop: Vec::new(),
            blend: 0,
            will_change: Rc::from("auto"),
            overscroll: [0, 0],
            resize: 0,
            scrollbar_gutter: 0,
            scrollbar_width: 0,
            smooth_scroll: false,
            border_image: BorderImage::default(),
            isolate: false,
            animated: false,
            preserve_3d: false,
            backface_hidden: false,
            offset_path: None,
            offset_distance: Len::ZERO,
            offset_position: OffsetPosition::Normal,
            offset_anchor: None,
            offset_rotate: (true, 0.0),
            corner_shape: [1.0; 4],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum BorderExtent {
    Number(f32),
    Length(Len),
    Auto,
}

impl BorderExtent {
    fn css(self) -> String {
        match self {
            Self::Number(number) => values::serialize_number(number),
            Self::Length(len) => len.css(),
            Self::Auto => "auto".to_owned(),
        }
    }

    pub fn resolve(self, border: f32, basis: f32) -> Option<f32> {
        match self {
            Self::Number(number) => Some(number * border),
            Self::Length(len) => Some(len.resolve(basis)),
            Self::Auto => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct BorderImage {
    pub source: Image,
    pub slice: [(f32, bool); 4],
    pub fill: bool,
    pub width: [BorderExtent; 4],
    pub outset: [BorderExtent; 4],
    pub repeat: [u8; 2],
}

impl Default for BorderImage {
    fn default() -> Self {
        Self {
            source: Image::None,
            slice: [(100.0, true); 4],
            fill: false,
            width: [BorderExtent::Number(1.0); 4],
            outset: [BorderExtent::Number(0.0); 4],
            repeat: [0, 0],
        }
    }
}

fn border_slice(value: &str, units: &Units) -> Option<([(f32, bool); 4], bool)> {
    let mut parts = words(value);
    let fill = if parts.first() == Some(&"fill") {
        parts.remove(0);
        true
    } else if parts.last() == Some(&"fill") {
        parts.pop();
        true
    } else {
        false
    };
    let each = |word: &&str| match word.strip_suffix('%') {
        Some(pct) => values::number(pct, units)
            .filter(|pct| *pct >= 0.0)
            .map(|pct| (pct, true)),
        None => values::number(word, units)
            .filter(|number| *number >= 0.0)
            .map(|number| (number.round(), false)),
    };
    let parsed: Vec<(f32, bool)> = parts.iter().map(each).collect::<Option<_>>()?;
    Some((crate::shape::four(&parsed)?, fill))
}

fn border_extents(value: &str, units: &Units, outset: bool) -> Option<[BorderExtent; 4]> {
    let each = |word: &&str| match values::number_or_length(word, units)? {
        Ok(number) => (number >= 0.0).then_some(BorderExtent::Number(number)),
        Err(len) if outset && len.pct != 0.0 => None,
        Err(len) => (len.px >= 0.0 && len.pct >= 0.0).then_some(BorderExtent::Length(len)),
    };
    let parsed: Vec<BorderExtent> = words(value)
        .iter()
        .map(|word| {
            if !outset && *word == "auto" {
                Some(BorderExtent::Auto)
            } else {
                each(word)
            }
        })
        .collect::<Option<_>>()?;
    crate::shape::four(&parsed)
}

fn sides_css<T: PartialEq>(sides: &[T; 4], each: impl Fn(&T) -> String) -> String {
    let count = if sides[1] != sides[3] {
        4
    } else if sides[0] != sides[2] {
        3
    } else if sides[0] != sides[1] {
        2
    } else {
        1
    };
    sides[..count]
        .iter()
        .map(each)
        .collect::<Vec<String>>()
        .join(" ")
}

fn border_slice_css(image: &BorderImage) -> String {
    let slices = sides_css(&image.slice, |(value, pct)| {
        let number = values::serialize_number(*value);
        if *pct { format!("{number}%") } else { number }
    });
    if image.fill {
        format!("{slices} fill")
    } else {
        slices
    }
}

fn border_repeat_css(repeat: [u8; 2]) -> String {
    let name = |index: u8| BORDER_REPEATS[usize::from(index.min(3))];
    if repeat[0] == repeat[1] {
        name(repeat[0]).to_owned()
    } else {
        format!("{} {}", name(repeat[0]), name(repeat[1]))
    }
}

pub fn border_image_css(image: &BorderImage, current: Rgba) -> String {
    if image.source == Image::None {
        return "none".to_owned();
    }
    format!(
        "{} {} / {} / {} {}",
        image_css(&image.source, current),
        border_slice_css(image),
        sides_css(&image.width, |extent| extent.css()),
        sides_css(&image.outset, |extent| extent.css()),
        border_repeat_css(image.repeat)
    )
}

const BORDER_IMAGE_LONGHANDS: [(&str, &str); 5] = [
    ("border-image-source", "none"),
    ("border-image-slice", "100%"),
    ("border-image-width", "1"),
    ("border-image-outset", "0"),
    ("border-image-repeat", "stretch"),
];

pub fn reset_border_image(value: &str, keyword: bool) -> Vec<(String, String)> {
    BORDER_IMAGE_LONGHANDS
        .iter()
        .map(|(name, initial)| {
            let value = if keyword { value } else { initial };
            ((*name).to_owned(), value.to_owned())
        })
        .collect()
}

pub fn expand_border_image(value: &str, keyword: bool, webkit: bool) -> Vec<(String, String)> {
    if keyword {
        return reset_border_image(value, true);
    }
    let Some(mut parts) = border_image_parts(value) else {
        return Vec::new();
    };
    if webkit && let Some(slice) = &mut parts[1] {
        *slice = fill_slice(slice);
    }
    BORDER_IMAGE_LONGHANDS
        .iter()
        .zip(parts)
        .map(|((name, initial), part)| {
            (
                (*name).to_owned(),
                part.unwrap_or_else(|| (*initial).to_owned()),
            )
        })
        .collect()
}

fn fill_slice(slice: &str) -> String {
    let numbers: Vec<&str> = words(slice)
        .into_iter()
        .filter(|word| *word != "fill")
        .collect();
    format!("{} fill", numbers.join(" "))
}

pub fn webkit_border_image_css(value: &str) -> Option<String> {
    let [source, slice, width, outset, repeat] = border_image_parts(value)?;
    let mut out: Vec<String> = Vec::new();
    out.extend(source);
    out.extend(slice.as_deref().map(fill_slice));
    for part in [width, outset].into_iter().flatten() {
        out.push(format!("/ {part}"));
    }
    out.extend(repeat);
    Some(out.join(" "))
}

pub fn border_image_parts(value: &str) -> Option<[Option<String>; 5]> {
    let units = &crate::style::NO_UNITS;
    let mut spaced = String::new();
    let mut last = 0;
    for (index, ch) in values::top_level(value) {
        if ch == '/' {
            spaced.push_str(&value[last..index]);
            spaced.push_str(" / ");
            last = index + 1;
        }
    }
    spaced.push_str(&value[last..]);
    let tokens = words(&spaced);
    let is_slice = |word: &str| {
        word == "fill" || values::number(word.strip_suffix('%').unwrap_or(word), units).is_some()
    };
    let mut parts: [Option<String>; 5] = Default::default();
    let mut at = 0;
    while at < tokens.len() {
        let token = tokens[at];
        if parts[0].is_none() && image(token, units, false).is_some() {
            parts[0] = Some(token.to_owned());
            at += 1;
        } else if parts[4].is_none() && BORDER_REPEATS.contains(&token) {
            let mut end = at + 1;
            if tokens
                .get(end)
                .is_some_and(|next| BORDER_REPEATS.contains(next))
            {
                end += 1;
            }
            parts[4] = Some(tokens[at..end].join(" "));
            at = end;
        } else if parts[1].is_none() && is_slice(token) {
            let mut end = at;
            while end < tokens.len() && is_slice(tokens[end]) {
                end += 1;
            }
            let slice = tokens[at..end].join(" ");
            border_slice(&slice, units)?;
            parts[1] = Some(if tokens[at..end].contains(&"fill") {
                fill_slice(&slice)
            } else {
                slice
            });
            at = end;
            for slot in [2, 3] {
                if tokens.get(at) != Some(&"/") {
                    break;
                }
                at += 1;
                let mut end = at;
                while end < tokens.len()
                    && tokens[end] != "/"
                    && border_extents(tokens[end], units, slot == 3).is_some()
                {
                    end += 1;
                }
                if end > at {
                    border_extents(&tokens[at..end].join(" "), units, slot == 3)?;
                    parts[slot] = Some(tokens[at..end].join(" "));
                } else if slot == 3 || tokens.get(end) != Some(&"/") {
                    return None;
                }
                at = end;
            }
        } else {
            return None;
        }
    }
    if let Some(repeat) = &parts[4] {
        border_repeats(repeat)?;
    }
    parts.iter().any(Option::is_some).then_some(parts)
}

fn border_repeats(value: &str) -> Option<[u8; 2]> {
    match words(value).as_slice() {
        [one] => keyword(&BORDER_REPEATS, one).map(|index| [index, index]),
        [x, y] => Some([keyword(&BORDER_REPEATS, x)?, keyword(&BORDER_REPEATS, y)?]),
        _ => None,
    }
}

impl Paint {
    pub fn holds_fixed(&self) -> bool {
        self.has_transform()
            || self.perspective.is_some()
            || self.preserve_3d
            || !self.filters.is_empty()
            || !self.backdrop.is_empty()
            || &*self.will_change != "auto"
                && self.will_change.split(", ").any(|name| {
                    matches!(
                        name,
                        "transform"
                            | "translate"
                            | "scale"
                            | "rotate"
                            | "perspective"
                            | "transform-style"
                            | "filter"
                            | "backdrop-filter"
                            | "offset-path"
                    )
                })
    }

    pub fn has_transform(&self) -> bool {
        !self.transform.is_empty()
            || self.translate.is_some()
            || self.scale.is_some()
            || self.rotate.is_some()
            || self.offset_path.is_some()
    }

    pub fn places_like(&self, other: &Self) -> bool {
        self.transform == other.transform
            && self.translate == other.translate
            && self.scale == other.scale
            && self.rotate == other.rotate
            && self.origin == other.origin
            && self.perspective == other.perspective
            && self.perspective_origin == other.perspective_origin
    }

    pub fn has_background_image(&self) -> bool {
        self.images.iter().any(|image| *image != Image::None)
    }
}

pub(crate) fn words(value: &str) -> Vec<&str> {
    values::split_top_level(value, ' ')
}

pub const CLIP_BOXES: [&str; 3] = ["padding-box", "content-box", "border-box"];

fn clip_margin(value: &str, units: &Units) -> Option<(u8, f32)> {
    let (mut reference, mut margin) = (None, None);
    for part in value.split_ascii_whitespace() {
        if let Some(found) = keyword(&CLIP_BOXES, part) {
            if reference.replace(found).is_some() {
                return None;
            }
        } else if part.contains('(') || margin.replace(px(part, units)?).is_some() {
            return None;
        }
    }
    if reference.is_none() && margin.is_none() {
        return None;
    }
    Some((reference.unwrap_or(0), margin.unwrap_or(0.0)))
}

fn px(value: &str, units: &Units) -> Option<f32> {
    values::length(value, units)
        .filter(|len| len.pct == 0.0)
        .map(|len| len.px)
}

pub fn angle(value: &str) -> Option<f32> {
    if value == "0" {
        return Some(0.0);
    }
    if value.contains('(') {
        return values::angle_math(value);
    }
    let split = value.find(|c: char| c.is_ascii_alphabetic())?;
    let number: f32 = value[..split].parse().ok()?;
    values::degrees(number, &value[split..])
}

fn fraction(value: &str, units: &Units) -> Option<f32> {
    match values::number_or_length(value, units)? {
        Ok(number) => Some(number),
        Err(len) if len.px == 0.0 => Some(len.pct / 100.0),
        Err(_) => None,
    }
}

fn color(value: &str, dark: bool) -> Option<ColorValue> {
    values::color(value, Rgba::BLACK, dark)
}

pub(crate) fn shadow(value: &str, units: &Units, dark: bool, filter: bool) -> Option<Shadow> {
    let mut lengths = Vec::new();
    let mut color_value = None;
    let mut inset = false;
    for part in words(value) {
        if part.eq_ignore_ascii_case("inset") && !inset && !filter {
            inset = true;
        } else if let Some(length) = px(part, units) {
            lengths.push(length);
        } else if color_value.is_none() {
            color_value = Some(color(part, dark)?);
        } else {
            return None;
        }
    }
    let max = if filter { 3 } else { 4 };
    if !(2..=max).contains(&lengths.len()) || lengths.get(2).is_some_and(|blur| *blur < 0.0) {
        return None;
    }
    Some(Shadow {
        x: lengths[0],
        y: lengths[1],
        blur: lengths.get(2).copied().unwrap_or(0.0),
        spread: lengths.get(3).copied().unwrap_or(0.0),
        color: color_value.unwrap_or(ColorValue::Current),
        inset,
    })
}

fn function(value: &str) -> Option<(String, &str)> {
    let open = value.find('(')?;
    let inner = value[open + 1..].strip_suffix(')')?;
    Some((value[..open].trim().to_ascii_lowercase(), inner.trim()))
}

fn functions(value: &str) -> Option<Vec<(String, &str)>> {
    words(value).into_iter().map(function).collect()
}

pub fn parse_filters(value: &str) -> Option<Vec<Filter>> {
    let value = value.trim();
    if value.eq_ignore_ascii_case("none") {
        return Some(Vec::new());
    }
    functions(value)?
        .into_iter()
        .map(|(name, args)| filter(&name, args, &crate::style::NO_UNITS, false))
        .collect()
}

fn filter(name: &str, args: &str, units: &Units, dark: bool) -> Option<Filter> {
    let kind = u8::try_from(FILTERS.iter().position(|known| *known == name)?).ok()?;
    let (amount, shadow) = match name {
        "blur" if args.is_empty() => (0.0, None),
        "blur" => (px(args, units).filter(|blur| *blur >= 0.0)?, None),
        "hue-rotate" if args.is_empty() => (0.0, None),
        "hue-rotate" => (angle(args)?, None),
        "drop-shadow" => (0.0, Some(shadow(args, units, dark, true)?)),
        _ if args.is_empty() => (1.0, None),
        _ => (fraction(args, units).filter(|amount| *amount >= 0.0)?, None),
    };
    Some(Filter {
        kind,
        amount,
        shadow,
        url: None,
    })
}

pub fn tile(
    origin: [f32; 4],
    position: [Len; 2],
    size: [Option<f32>; 2],
    fit: Option<bool>,
    repeat: [u8; 2],
    intrinsic: Option<crate::svg_image::Intrinsic>,
) -> ([f32; 4], [f32; 2]) {
    let area = [origin[2], origin[3]];
    let mut extent = match (fit, intrinsic) {
        (Some(cover), Some(intrinsic)) => intrinsic.fit(area, cover),
        (Some(_), None) => area,
        (None, Some(intrinsic)) => intrinsic.concrete(size, area),
        (None, None) => [size[0].unwrap_or(area[0]), size[1].unwrap_or(area[1])],
    };
    let auto = [
        fit.is_none() && size[0].is_none(),
        fit.is_none() && size[1].is_none(),
    ];
    for axis in 0..2 {
        let other = 1 - axis;
        if repeat[axis] != 2 || area[axis] <= 0.0 || extent[axis] <= 0.0 {
            continue;
        }
        let count = (area[axis] / extent[axis]).round().max(1.0);
        let rounded = area[axis] / count;
        if auto[other] && repeat[other] != 2 {
            extent[other] *= rounded / extent[axis];
        }
        extent[axis] = rounded;
    }
    let mut rect = [0.0; 4];
    let mut step = [0.0; 2];
    for axis in 0..2 {
        let length = extent[axis];
        rect[axis + 2] = length;
        rect[axis] = origin[axis] + position[axis].resolve(area[axis] - length);
        if length <= 0.0 {
            continue;
        }
        match repeat[axis] {
            1 => {
                let count = (area[axis] / length).floor();
                if count > 1.0 {
                    let gap =
                        crate::device::round_unit((area[axis] - count * length) / (count - 1.0));
                    rect[axis] = origin[axis];
                    step[axis] = length + gap;
                }
            }
            3 => {}
            _ => step[axis] = length,
        }
    }
    (rect, step)
}

fn shade(color: Rgba, lighter: bool) -> Rgba {
    let channels = [color.r, color.g, color.b].map(|c| c.clamp(0.0, 1.0));
    let value = channels.into_iter().fold(0.0, f32::max);
    let gray = |level: f32| Rgba {
        r: level / 255.0,
        g: level / 255.0,
        b: level / 255.0,
        a: color.a,
        modern: None,
    };
    if lighter && value == 0.0 {
        return gray(84.0);
    }
    if !lighter && channels == [1.0; 3] {
        return gray(171.0);
    }
    let scale = if lighter {
        (value + 0.33).min(1.0) / value
    } else {
        ((value - 0.33) / value).max(0.0)
    };
    let [r, g, b] = channels.map(|c| ((c * scale).min(1.0) * 255.999_98).floor() / 255.0);
    Rgba {
        r,
        g,
        b,
        a: color.a,
        modern: None,
    }
}

pub fn bevel(color: Rgba) -> [Rgba; 2] {
    let level = |c: f32| (c.clamp(0.0, 1.0) * 255.0).round();
    let distance: f32 = [color.r, color.g, color.b]
        .into_iter()
        .map(|c| level(c).powi(2))
        .sum();
    if distance < 3.0 * 32.0_f32.powi(2) {
        let base = shade(color, true);
        [base, shade(base, true)]
    } else {
        [shade(color, false), shade(color, true)]
    }
}

pub type Matrix = [f64; 16];

pub const IDENTITY: Matrix = [
    1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
];

pub fn multiply(a: &Matrix, b: &Matrix) -> Matrix {
    let mut out = [0.0; 16];
    for column in 0..4 {
        for row in 0..4 {
            out[column * 4 + row] = (0..4).map(|k| a[k * 4 + row] * b[column * 4 + k]).sum();
        }
    }
    out
}

pub fn translation(x: f64, y: f64, z: f64) -> Matrix {
    let mut out = IDENTITY;
    out[12] = x;
    out[13] = y;
    out[14] = z;
    out
}

pub fn scaling(x: f64, y: f64, z: f64) -> Matrix {
    let mut out = IDENTITY;
    out[0] = x;
    out[5] = y;
    out[10] = z;
    out
}

pub fn rotation(axis: [f32; 3], degrees: f32) -> Matrix {
    let [x, y, z] = axis.map(f64::from);
    let length = (x * x + y * y + z * z).sqrt();
    if length == 0.0 {
        return IDENTITY;
    }
    let (x, y, z) = (x / length, y / length, z / length);
    let angle = f64::from(degrees).to_radians();
    let (s, c) = angle.sin_cos();
    let t = 1.0 - c;
    [
        t * x * x + c,
        t * x * y + s * z,
        t * x * z - s * y,
        0.0,
        t * x * y - s * z,
        t * y * y + c,
        t * y * z + s * x,
        0.0,
        t * x * z + s * y,
        t * y * z - s * x,
        t * z * z + c,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
    ]
}

fn skewing(ax: f32, ay: f32) -> Matrix {
    let mut out = IDENTITY;
    out[4] = f64::from(ax).to_radians().tan();
    out[1] = f64::from(ay).to_radians().tan();
    out
}

fn transform_function(name: &str, args: &str, units: &Units) -> Option<Transform> {
    let list: Vec<&str> = values::split_top_level(args, ',');
    let numbers = || -> Option<Vec<f64>> {
        list.iter()
            .map(|arg| values::number(arg, units).map(f64::from))
            .collect()
    };
    let factor = |arg: &str| fraction(arg, units);
    let len = |arg: &str| values::length(arg, units);
    Some(match (name, list.as_slice()) {
        ("matrix", _) => {
            let [a, b, c, d, e, f] = numbers()?[..] else {
                return None;
            };
            Transform::Matrix([
                a, b, 0.0, 0.0, c, d, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, e, f, 0.0, 1.0,
            ])
        }
        ("matrix3d", _) => Transform::Matrix(numbers()?.try_into().ok()?),
        ("translate" | "translatex", [x]) => Transform::Translate(len(x)?, Len::ZERO, 0.0),
        ("translate", [x, y]) => Transform::Translate(len(x)?, len(y)?, 0.0),
        ("translatey", [y]) => Transform::Translate(Len::ZERO, len(y)?, 0.0),
        ("translatez", [z]) => Transform::Translate(Len::ZERO, Len::ZERO, px(z, units)?),
        ("translate3d", [x, y, z]) => Transform::Translate(len(x)?, len(y)?, px(z, units)?),
        ("scale", [x]) => {
            let x = factor(x)?;
            Transform::Scale(x, x, 1.0)
        }
        ("scale", [x, y]) => Transform::Scale(factor(x)?, factor(y)?, 1.0),
        ("scalex", [x]) => Transform::Scale(factor(x)?, 1.0, 1.0),
        ("scaley", [y]) => Transform::Scale(1.0, factor(y)?, 1.0),
        ("scalez", [z]) => Transform::Scale(1.0, 1.0, factor(z)?),
        ("scale3d", [x, y, z]) => Transform::Scale(factor(x)?, factor(y)?, factor(z)?),
        ("rotate" | "rotatez", [a]) => Transform::Rotate([0.0, 0.0, 1.0], angle(a)?),
        ("rotatex", [a]) => Transform::Rotate([1.0, 0.0, 0.0], angle(a)?),
        ("rotatey", [a]) => Transform::Rotate([0.0, 1.0, 0.0], angle(a)?),
        ("rotate3d", [x, y, z, a]) => Transform::Rotate(
            [
                values::number(x, units)?,
                values::number(y, units)?,
                values::number(z, units)?,
            ],
            angle(a)?,
        ),
        ("skew" | "skewx", [x]) => Transform::Skew(angle(x)?, 0.0),
        ("skew", [x, y]) => Transform::Skew(angle(x)?, angle(y)?),
        ("skewy", [y]) => Transform::Skew(0.0, angle(y)?),
        ("perspective", ["none"]) => Transform::Perspective(None),
        ("perspective", [d]) => Transform::Perspective(Some(px(d, units).filter(|d| *d >= 0.0)?)),
        _ => return None,
    })
}

fn transform_origin(value: &str, units: &Units) -> Option<([Len; 2], f32)> {
    let parts = words(value);
    let (xy, z) = match parts.as_slice() {
        [a, b, z] => (format!("{a} {b}"), px(z, units)?),
        _ => (value.to_owned(), 0.0),
    };
    Some((position(&xy, units)?, z))
}

fn edge(word: &str) -> Option<(Option<bool>, Len)> {
    let percent = |pct: f32| Len {
        px: 0.0,
        pct,
        expr: 0,
    };
    Some(match word {
        "left" => (Some(true), Len::ZERO_PERCENT),
        "right" => (Some(true), percent(100.0)),
        "top" => (Some(false), Len::ZERO_PERCENT),
        "bottom" => (Some(false), percent(100.0)),
        "center" => (None, percent(50.0)),
        _ => return None,
    })
}

fn offset(word: &str, units: &Units) -> Option<Len> {
    let len = values::length(word, units)?;
    Some(if len == Len::ZERO && word.ends_with('%') {
        Len::ZERO_PERCENT
    } else {
        len
    })
}

pub(crate) fn position(value: &str, units: &Units) -> Option<[Len; 2]> {
    let center = Len {
        px: 0.0,
        pct: 50.0,
        expr: 0,
    };
    let parts = words(value);
    let component = |word: &str| edge(word).or_else(|| offset(word, units).map(|len| (None, len)));
    match parts.as_slice() {
        [only] => {
            let (axis, len) = component(only)?;
            return Some(if axis == Some(false) {
                [center, len]
            } else {
                [len, center]
            });
        }
        [first, second] => {
            let (a_axis, a) = component(first)?;
            let (b_axis, b) = component(second)?;
            return match (a_axis, b_axis) {
                (Some(x), Some(y)) if x == y => None,
                (Some(false), _) | (_, Some(true)) => Some([b, a]),
                _ => Some([a, b]),
            };
        }
        _ => {}
    }
    let mut out: [Option<Len>; 2] = [None, None];
    let mut index = 0;
    while index < parts.len() {
        let (axis, base) = edge(parts[index])?;
        let shift = parts.get(index + 1).and_then(|next| offset(next, units));
        let slot = axis.map_or(usize::from(out[0].is_some()), |horizontal| {
            usize::from(!horizontal)
        });
        let len = match shift {
            Some(shift) if axis.is_some() => {
                index += 1;
                if base.pct == 100.0 {
                    Len {
                        px: -shift.px,
                        pct: 100.0 - shift.pct,
                        expr: 0,
                    }
                } else {
                    shift
                }
            }
            _ => base,
        };
        if out[slot].replace(len).is_some() {
            return None;
        }
        index += 1;
    }
    Some([out[0]?, out[1]?])
}

type Interpolation = (String, Option<String>);

fn split_in<'a>(parts: &[&'a str]) -> Option<(Vec<&'a str>, Option<Interpolation>)> {
    let Some(at) = parts
        .iter()
        .position(|part| part.eq_ignore_ascii_case("in"))
    else {
        return Some((parts.to_vec(), None));
    };
    let space = parts.get(at + 1)?.to_ascii_lowercase();
    let hue = parts
        .get(at + 3)
        .filter(|word| word.eq_ignore_ascii_case("hue"))
        .map(|_| parts[at + 2].to_ascii_lowercase());
    let end = at + if hue.is_some() { 4 } else { 2 };
    let config = parts[..at].iter().chain(&parts[end..]).copied().collect();
    Some((config, Some((space, hue))))
}

fn stops(args: &[&str], conic: bool, units: &Units, dark: bool) -> Option<Vec<Stop>> {
    let mut out = Vec::new();
    for arg in args {
        let parts = words(arg);
        let mut color_value = None;
        let mut positions = Vec::new();
        for part in parts {
            let position = if conic {
                angle(part).map(Len::px).or_else(|| {
                    values::length(part, units).filter(|len| len.px == 0.0 || part == "0")
                })
            } else {
                values::length(part, units).map(|len| {
                    if len == Len::ZERO && part.ends_with('%') {
                        Len::ZERO_PERCENT
                    } else {
                        len
                    }
                })
            };
            match position {
                Some(position) => positions.push(position),
                None if color_value.is_none() => color_value = Some(color(part, dark)?),
                None => return None,
            }
        }
        match (color_value, positions.as_slice()) {
            (None, [hint]) => out.push(Stop {
                color: None,
                position: Some(*hint),
            }),
            (Some(color), []) => out.push(Stop {
                color: Some(color),
                position: None,
            }),
            (Some(color), [one]) => out.push(Stop {
                color: Some(color),
                position: Some(*one),
            }),
            (Some(color), [one, two]) => {
                for position in [*one, *two] {
                    out.push(Stop {
                        color: Some(color),
                        position: Some(position),
                    });
                }
            }
            _ => return None,
        }
    }
    let valid = out.len() >= 2
        && out.first().is_some_and(|stop| stop.color.is_some())
        && out.last().is_some_and(|stop| stop.color.is_some())
        && out
            .windows(2)
            .all(|pair| pair[0].color.is_some() || pair[1].color.is_some());
    valid.then_some(out)
}

fn gradient(value: &str, units: &Units, dark: bool) -> Option<Gradient> {
    let folded = values::fold_math(value);
    let (name, inner) = function(&folded)?;
    let (repeating, kind) = match name.strip_prefix("repeating-") {
        Some(kind) => (true, kind.to_owned()),
        None => (false, name),
    };
    let args = values::split_top_level(inner, ',');
    let first = words(args.first()?);
    let is_stop = first.iter().any(|part| color(part, dark).is_some());
    let (config, stop_args) = if is_stop {
        (Vec::new(), &args[..])
    } else {
        (first, &args[1..])
    };
    let (config, space) = split_in(&config)?;
    let config = config.as_slice();
    let shape = match kind.as_str() {
        "linear-gradient" => Shape::Linear(match config {
            [] => Direction::Side(None, Some(true)),
            [one] => Direction::Angle(angle(one)?),
            ["to", sides @ ..] if !sides.is_empty() && sides.len() <= 2 => {
                let mut horizontal = None;
                let mut vertical = None;
                for side in sides {
                    match *side {
                        "left" | "right" if horizontal.is_none() => {
                            horizontal = Some(*side == "right");
                        }
                        "top" | "bottom" if vertical.is_none() => {
                            vertical = Some(*side == "bottom");
                        }
                        _ => return None,
                    }
                }
                Direction::Side(horizontal, vertical)
            }
            _ => return None,
        }),
        "radial-gradient" => {
            let (before, at) = match config.iter().position(|part| *part == "at") {
                Some(index) => (
                    &config[..index],
                    Some(position(&config[index + 1..].join(" "), units)?),
                ),
                None => (config, None),
            };
            let mut circle = None;
            let mut extent = None;
            let mut radii = Vec::new();
            for part in before {
                match *part {
                    "circle" | "ellipse" if circle.is_none() => circle = Some(*part == "circle"),
                    _ => {
                        if let Some((_, found)) = EXTENTS.iter().find(|(name, _)| name == part) {
                            if extent.replace(*found).is_some() {
                                return None;
                            }
                        } else {
                            radii.push(values::length(part, units)?);
                        }
                    }
                }
            }
            let radii = match (radii.as_slice(), circle, extent) {
                ([], _, _) => None,
                ([r], Some(true) | None, None) if r.pct == 0.0 => Some((*r, None)),
                ([rx, ry], Some(false) | None, None) => Some((*rx, Some(*ry))),
                _ => return None,
            };
            Shape::Radial {
                circle: circle.unwrap_or(matches!(radii, Some((_, None)))),
                explicit_shape: circle.is_some(),
                extent: extent.unwrap_or(Extent::FarthestCorner),
                radii,
                at,
            }
        }
        "conic-gradient" => {
            let mut from = 0.0;
            let mut at = None;
            let mut index = 0;
            while index < config.len() {
                match config[index] {
                    "from" => {
                        from = angle(config.get(index + 1)?)?;
                        index += 2;
                    }
                    "at" => {
                        let end = config[index + 1..]
                            .iter()
                            .position(|part| *part == "from")
                            .map_or(config.len(), |offset| index + 1 + offset);
                        at = Some(position(&config[index + 1..end].join(" "), units)?);
                        index = end;
                    }
                    _ => return None,
                }
            }
            Shape::Conic { from, at }
        }
        _ => return None,
    };
    let conic = matches!(shape, Shape::Conic { .. });
    Some(Gradient {
        shape,
        repeating,
        space,
        stops: stops(stop_args, conic, units, dark)?,
    })
}

pub(crate) fn image(value: &str, units: &Units, dark: bool) -> Option<Image> {
    if value == "none" {
        return Some(Image::None);
    }
    if let Some((name, inner)) = function(value)
        && name == "url"
    {
        let url = inner.trim_matches(|c| c == '"' || c == '\'');
        return Some(Image::Url(Rc::from(url)));
    }
    if let Some((name, inner)) = function(value)
        && (name == "image-set" || name == "-webkit-image-set")
    {
        return image_set(inner);
    }
    gradient(value, units, dark).map(|gradient| Image::Gradient(Rc::new(gradient)))
}

pub(crate) fn size(value: &str, units: &Units) -> Option<Size> {
    let auto = |word: &str| {
        if word == "auto" {
            Some(None)
        } else {
            values::length(word, units)
                .filter(|len| len.px >= 0.0 && len.pct >= 0.0)
                .map(Some)
        }
    };
    match words(value).as_slice() {
        ["cover"] => Some(Size::Cover),
        ["contain"] => Some(Size::Contain),
        [w] => Some(Size::Explicit(auto(w)?, None)),
        [w, h] => Some(Size::Explicit(auto(w)?, auto(h)?)),
        _ => None,
    }
}

pub(crate) fn repeat(value: &str) -> Option<[u8; 2]> {
    let index = |word: &str| {
        REPEATS
            .iter()
            .position(|known| *known == word)
            .and_then(|index| u8::try_from(index).ok())
    };
    match words(value).as_slice() {
        ["repeat-x"] => Some([0, 3]),
        ["repeat-y"] => Some([3, 0]),
        [one] => index(one).map(|i| [i, i]),
        [x, y] => Some([index(x)?, index(y)?]),
        _ => None,
    }
}

pub(crate) const CORNER_SHAPES: [&str; 4] = [
    "corner-top-left-shape",
    "corner-top-right-shape",
    "corner-bottom-right-shape",
    "corner-bottom-left-shape",
];

pub(crate) fn corner_shape(value: &str, units: &Units) -> Option<f32> {
    let value = value.trim().to_ascii_lowercase();
    Some(match value.as_str() {
        "round" => 1.0,
        "squircle" => 2.0,
        "square" => f32::INFINITY,
        "bevel" => 0.0,
        "scoop" => -1.0,
        "notch" => f32::NEG_INFINITY,
        _ => {
            let inner = value
                .strip_prefix("superellipse(")?
                .strip_suffix(')')?
                .trim();
            match inner {
                "infinity" => f32::INFINITY,
                "-infinity" => f32::NEG_INFINITY,
                _ => values::number(inner, units).filter(|number| !number.is_nan())?,
            }
        }
    })
}

pub(crate) fn corner_shape_css(shape: f32) -> String {
    if shape == f32::INFINITY {
        "superellipse(infinity)".to_owned()
    } else if shape == f32::NEG_INFINITY {
        "superellipse(-infinity)".to_owned()
    } else {
        format!("superellipse({})", values::serialize_number(shape))
    }
}

pub(crate) fn keyword(list: &[&str], value: &str) -> Option<u8> {
    list.iter()
        .position(|known| *known == value)
        .and_then(|index| u8::try_from(index).ok())
}

pub(crate) fn list<T>(value: &str, parse: impl Fn(&str) -> Option<T>) -> Option<Vec<T>> {
    values::split_top_level(value, ',')
        .into_iter()
        .map(parse)
        .collect()
}

pub fn is_longhand(name: &str) -> bool {
    matches!(
        name,
        "box-shadow"
            | "background-image"
            | "background-size"
            | "background-position"
            | "background-position-x"
            | "background-position-y"
            | "background-repeat"
            | "background-clip"
            | "background-blend-mode"
            | "background-origin"
            | "background-attachment"
            | "transform"
            | "translate"
            | "scale"
            | "rotate"
            | "transform-origin"
            | "perspective"
            | "perspective-origin"
            | "outline-width"
            | "outline-style"
            | "outline-color"
            | "outline-offset"
            | "overflow-clip-margin"
            | "filter"
            | "backdrop-filter"
            | "mix-blend-mode"
            | "will-change"
            | "overscroll-behavior-x"
            | "overscroll-behavior-y"
            | "resize"
            | "scrollbar-gutter"
            | "scrollbar-width"
            | "scroll-behavior"
            | "corner-top-left-shape"
            | "corner-top-right-shape"
            | "corner-bottom-right-shape"
            | "corner-bottom-left-shape"
            | "border-image-source"
            | "border-image-slice"
            | "border-image-width"
            | "border-image-outset"
            | "border-image-repeat"
            | "isolation"
            | "transform-style"
            | "backface-visibility"
            | "offset-path"
            | "offset-distance"
            | "offset-position"
            | "offset-anchor"
            | "offset-rotate"
    )
}

pub fn set(paint: &mut Paint, name: &str, value: &str, units: &Units, dark: bool) -> bool {
    match name {
        "box-shadow" => {
            if value == "none" {
                paint.shadows.clear();
                return true;
            }
            list(value, |item| shadow(item, units, dark, false))
                .map(|shadows| paint.shadows = shadows)
                .is_some()
        }
        "background-image" => list(value, |item| image(item, units, dark))
            .map(|images| paint.images = images)
            .is_some(),
        "background-size" => list(value, |item| size(item, units))
            .map(|sizes| paint.sizes = sizes)
            .is_some(),
        "background-position" => list(value, |item| position(item, units))
            .map(|positions| {
                paint.position_counts = [positions.len(); 2];
                paint.positions = positions;
            })
            .is_some(),
        "background-position-x" | "background-position-y" => {
            let axis = usize::from(name.ends_with('y'));
            axis_list(value, units, axis == 0)
                .map(|values| {
                    set_axis(
                        &mut paint.positions,
                        &mut paint.position_counts,
                        axis,
                        &values,
                    )
                })
                .is_some()
        }
        "background-repeat" => list(value, repeat)
            .map(|repeats| paint.repeats = repeats)
            .is_some(),
        "background-clip" => list(value, |item| keyword(&BOXES, item))
            .map(|clips| paint.clips = clips)
            .is_some(),
        "background-blend-mode" => list(value, |item| keyword(&BLEND_MODES[..16], item))
            .map(|blends| paint.blends = blends)
            .is_some(),
        "background-origin" => list(value, |item| keyword(&BOXES[..3], item))
            .map(|origins| paint.origins = origins)
            .is_some(),
        "background-attachment" => list(value, |item| {
            keyword(&ATTACHMENTS, &item.to_ascii_lowercase())
        })
        .map(|attachments| paint.attachments = attachments)
        .is_some(),
        "transform" => {
            if value == "none" {
                paint.transform.clear();
                return true;
            }
            functions(value)
                .and_then(|list| {
                    list.into_iter()
                        .map(|(name, args)| transform_function(&name, args, units))
                        .collect::<Option<Vec<Transform>>>()
                })
                .map(|transform| paint.transform = transform)
                .is_some()
        }
        "translate" => {
            let parsed = match words(value).as_slice() {
                ["none"] => Some(None),
                [x] => values::length(x, units).map(|x| Some((x, Len::ZERO, 0.0))),
                [x, y] => values::length(x, units)
                    .zip(values::length(y, units))
                    .map(|(x, y)| Some((x, y, 0.0))),
                [x, y, z] => values::length(x, units)
                    .zip(values::length(y, units))
                    .zip(px(z, units))
                    .map(|((x, y), z)| Some((x, y, z))),
                _ => None,
            };
            parsed.map(|parsed| paint.translate = parsed).is_some()
        }
        "scale" => {
            let factor = |word: &str| fraction(word, units);
            let parsed = match words(value).as_slice() {
                ["none"] => Some(None),
                [x] => factor(x).map(|x| Some([x, x, 1.0])),
                [x, y] => factor(x).zip(factor(y)).map(|(x, y)| Some([x, y, 1.0])),
                [x, y, z] => factor(x)
                    .zip(factor(y))
                    .zip(factor(z))
                    .map(|((x, y), z)| Some([x, y, z])),
                _ => None,
            };
            parsed.map(|parsed| paint.scale = parsed).is_some()
        }
        "rotate" => {
            let number = |word: &str| values::number(word, units);
            let parsed = match words(value).as_slice() {
                ["none"] => Some(None),
                [a] => angle(a).map(|a| Some(([0.0, 0.0, 1.0], a))),
                [axis, a] | [a, axis] if angle(a).is_some() => {
                    let axis = match *axis {
                        "x" => [1.0, 0.0, 0.0],
                        "y" => [0.0, 1.0, 0.0],
                        "z" => [0.0, 0.0, 1.0],
                        _ => return false,
                    };
                    angle(a).map(|a| Some((axis, a)))
                }
                [x, y, z, a] => number(x)
                    .zip(number(y))
                    .zip(number(z))
                    .zip(angle(a))
                    .map(|(((x, y), z), a)| Some(([x, y, z], a))),
                _ => None,
            };
            parsed.map(|parsed| paint.rotate = parsed).is_some()
        }
        "transform-origin" => transform_origin(value, units)
            .map(|origin| paint.origin = origin)
            .is_some(),
        "perspective" => match value {
            "none" => Some(None),
            _ => px(value, units).filter(|d| *d >= 0.0).map(Some),
        }
        .map(|perspective| paint.perspective = perspective)
        .is_some(),
        "perspective-origin" => position(value, units)
            .map(|origin| paint.perspective_origin = origin)
            .is_some(),
        "outline-width" => match value {
            "thin" => Some(1.0),
            "medium" => Some(3.0),
            "thick" => Some(5.0),
            _ => px(value, units).filter(|width| *width >= 0.0),
        }
        .map(|width| paint.outline_width = crate::device::line_width(width))
        .is_some(),
        "outline-style" => keyword(&OUTLINE_STYLES, value)
            .map(|style| paint.outline_style = style)
            .is_some(),
        "outline-color" => color(value, dark)
            .map(|color| paint.outline_color = color)
            .is_some(),
        "outline-offset" => px(value, units)
            .map(|offset| paint.outline_offset = crate::device::trunc(offset))
            .is_some(),
        "overflow-clip-margin" => clip_margin(value, units)
            .map(|margin| paint.clip_margin = margin)
            .is_some(),
        "filter" | "backdrop-filter" => {
            let parsed = if value == "none" {
                Some(Vec::new())
            } else {
                functions(value).and_then(|list| {
                    list.into_iter()
                        .map(|(function, args)| match function.as_str() {
                            "url" if name == "filter" => {
                                let url = args.trim_matches(|c| c == '"' || c == '\'');
                                Some(Filter {
                                    kind: FILTER_URL,
                                    amount: 0.0,
                                    shadow: None,
                                    url: Some(std::sync::Arc::from(url)),
                                })
                            }
                            "url" => None,
                            _ => filter(&function, args, units, dark),
                        })
                        .collect::<Option<Vec<Filter>>>()
                })
            };
            let Some(filters) = parsed else {
                return false;
            };
            if name == "filter" {
                paint.filters = filters;
            } else {
                paint.backdrop = filters;
            }
            true
        }
        "mix-blend-mode" => keyword(&BLEND_MODES, value)
            .map(|blend| paint.blend = blend)
            .is_some(),
        "will-change" => {
            let items: Vec<&str> = values::split_top_level(value, ',')
                .into_iter()
                .map(str::trim)
                .collect();
            let valid = !items.is_empty()
                && items.iter().all(|item| {
                    item.chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
                });
            if valid {
                paint.will_change = Rc::from(items.join(", "));
            }
            valid
        }
        "overscroll-behavior-x" | "overscroll-behavior-y" => keyword(&OVERSCROLL, value)
            .map(|behavior| paint.overscroll[usize::from(name.ends_with('y'))] = behavior)
            .is_some(),
        "resize" => keyword(&RESIZE, if value == "auto" { "both" } else { value })
            .map(|resize| paint.resize = resize)
            .is_some(),
        "border-image-source" => image(value, units, dark)
            .map(|source| paint.border_image.source = source)
            .is_some(),
        "border-image-slice" => border_slice(value, units)
            .map(|(slice, fill)| {
                paint.border_image.slice = slice;
                paint.border_image.fill = fill;
            })
            .is_some(),
        "border-image-width" => border_extents(value, units, false)
            .map(|width| paint.border_image.width = width)
            .is_some(),
        "border-image-outset" => border_extents(value, units, true)
            .map(|outset| paint.border_image.outset = outset)
            .is_some(),
        "border-image-repeat" => border_repeats(value)
            .map(|repeat| paint.border_image.repeat = repeat)
            .is_some(),
        "scroll-behavior" => keyword(&SCROLL_BEHAVIOR, &value.to_ascii_lowercase())
            .map(|behavior| paint.smooth_scroll = behavior == 1)
            .is_some(),
        "scrollbar-width" => keyword(&SCROLLBAR_WIDTH, &value.to_ascii_lowercase())
            .map(|width| paint.scrollbar_width = width)
            .is_some(),
        "corner-top-left-shape"
        | "corner-top-right-shape"
        | "corner-bottom-right-shape"
        | "corner-bottom-left-shape" => corner_shape(value, units)
            .map(|shape| {
                paint.corner_shape[CORNER_SHAPES.iter().position(|n| *n == name).unwrap_or(0)] =
                    shape
            })
            .is_some(),
        "scrollbar-gutter" => {
            let words: Vec<String> = value
                .split_whitespace()
                .map(str::to_ascii_lowercase)
                .collect();
            let gutter = match words
                .iter()
                .map(String::as_str)
                .collect::<Vec<_>>()
                .as_slice()
            {
                ["auto"] => Some(0),
                ["stable"] => Some(1),
                ["stable", "both-edges"] | ["both-edges", "stable"] => Some(2),
                _ => None,
            };
            gutter
                .map(|gutter| paint.scrollbar_gutter = gutter)
                .is_some()
        }
        "isolation" => {
            paint.isolate = match value {
                "auto" => false,
                "isolate" => true,
                _ => return false,
            };
            true
        }
        "transform-style" => {
            paint.preserve_3d = match value {
                "flat" => false,
                "preserve-3d" => true,
                _ => return false,
            };
            true
        }
        "backface-visibility" => {
            paint.backface_hidden = match value {
                "visible" => false,
                "hidden" => true,
                _ => return false,
            };
            true
        }
        "offset-path" => motion_path::parse_path(value, units)
            .map(|path| paint.offset_path = path)
            .is_some(),
        "offset-distance" => values::length(value, units)
            .map(|len| paint.offset_distance = len)
            .is_some(),
        "offset-position" => motion_path::parse_position(value, units, false)
            .map(|at| paint.offset_position = at)
            .is_some(),
        "offset-anchor" => match motion_path::parse_position(value, units, true) {
            Some(OffsetPosition::At(at)) => {
                paint.offset_anchor = Some(at);
                true
            }
            Some(_) => {
                paint.offset_anchor = None;
                true
            }
            None => false,
        },
        "offset-rotate" => motion_path::parse_rotate(value)
            .map(|rotate| paint.offset_rotate = rotate)
            .is_some(),
        _ => false,
    }
}

pub fn copy(paint: &mut Paint, name: &str, from: &Paint) {
    match name {
        "box-shadow" => paint.shadows = from.shadows.clone(),
        "background-image" => paint.images = from.images.clone(),
        "background-size" => paint.sizes = from.sizes.clone(),
        "background-position" => {
            paint.positions = from.positions.clone();
            paint.position_counts = from.position_counts;
        }
        "background-position-x" | "background-position-y" => {
            let axis = usize::from(name.ends_with('y'));
            let values = own_axis(&from.positions, from.position_counts, axis);
            set_axis(
                &mut paint.positions,
                &mut paint.position_counts,
                axis,
                &values,
            );
        }
        "background-repeat" => paint.repeats = from.repeats.clone(),
        "background-clip" => paint.clips = from.clips.clone(),
        "background-blend-mode" => paint.blends = from.blends.clone(),
        "background-origin" => paint.origins = from.origins.clone(),
        "background-attachment" => paint.attachments = from.attachments.clone(),
        "transform" => paint.transform = from.transform.clone(),
        "translate" => paint.translate = from.translate,
        "scale" => paint.scale = from.scale,
        "rotate" => paint.rotate = from.rotate,
        "offset-path" => paint.offset_path = from.offset_path.clone(),
        "offset-distance" => paint.offset_distance = from.offset_distance,
        "offset-position" => paint.offset_position = from.offset_position,
        "offset-anchor" => paint.offset_anchor = from.offset_anchor,
        "offset-rotate" => paint.offset_rotate = from.offset_rotate,
        "transform-origin" => paint.origin = from.origin,
        "perspective" => paint.perspective = from.perspective,
        "perspective-origin" => paint.perspective_origin = from.perspective_origin,
        "outline-width" => paint.outline_width = from.outline_width,
        "outline-style" => paint.outline_style = from.outline_style,
        "outline-color" => paint.outline_color = from.outline_color,
        "outline-offset" => paint.outline_offset = from.outline_offset,
        "overflow-clip-margin" => paint.clip_margin = from.clip_margin,
        "filter" => paint.filters = from.filters.clone(),
        "backdrop-filter" => paint.backdrop = from.backdrop.clone(),
        "mix-blend-mode" => paint.blend = from.blend,
        "will-change" => paint.will_change = from.will_change.clone(),
        "overscroll-behavior-x" => paint.overscroll[0] = from.overscroll[0],
        "overscroll-behavior-y" => paint.overscroll[1] = from.overscroll[1],
        "resize" => paint.resize = from.resize,
        "scrollbar-gutter" => paint.scrollbar_gutter = from.scrollbar_gutter,
        "scrollbar-width" => paint.scrollbar_width = from.scrollbar_width,
        "corner-top-left-shape"
        | "corner-top-right-shape"
        | "corner-bottom-right-shape"
        | "corner-bottom-left-shape" => {
            let corner = CORNER_SHAPES.iter().position(|n| *n == name).unwrap_or(0);
            paint.corner_shape[corner] = from.corner_shape[corner];
        }
        "scroll-behavior" => paint.smooth_scroll = from.smooth_scroll,
        "border-image-source" => paint.border_image.source = from.border_image.source.clone(),
        "border-image-slice" => {
            paint.border_image.slice = from.border_image.slice;
            paint.border_image.fill = from.border_image.fill;
        }
        "border-image-width" => paint.border_image.width = from.border_image.width,
        "border-image-outset" => paint.border_image.outset = from.border_image.outset,
        "border-image-repeat" => paint.border_image.repeat = from.border_image.repeat,
        "isolation" => paint.isolate = from.isolate,
        "transform-style" => paint.preserve_3d = from.preserve_3d,
        "backface-visibility" => paint.backface_hidden = from.backface_hidden,
        _ => {}
    }
}

fn is_box(word: &str) -> bool {
    BOXES[..3].contains(&word)
}

pub(crate) fn is_position_word(word: &str, units: &Units) -> bool {
    matches!(word, "left" | "right" | "top" | "bottom" | "center")
        || values::length(word, units).is_some()
}

pub fn expand_background(value: &str, keyword: bool) -> Vec<(String, String)> {
    let units = &crate::style::NO_UNITS;
    let dark = false;
    const NAMES: [&str; 8] = [
        "background-image",
        "background-position",
        "background-size",
        "background-repeat",
        "background-origin",
        "background-clip",
        "background-attachment",
        "background-color",
    ];
    if keyword {
        return NAMES
            .iter()
            .map(|name| ((*name).to_owned(), value.to_owned()))
            .collect();
    }
    let layers = values::split_top_level(value, ',');
    let mut columns: [Vec<String>; 7] = Default::default();
    let mut color_value = "transparent".to_owned();
    for (index, layer) in layers.iter().enumerate() {
        let mut image_value = "none".to_owned();
        let mut position_words: Vec<&str> = Vec::new();
        let mut size_words: Vec<&str> = Vec::new();
        let mut repeat_words: Vec<&str> = Vec::new();
        let mut boxes: Vec<&str> = Vec::new();
        let mut clip_text: Option<&str> = None;
        let mut attachment: Option<&str> = None;
        let mut after_slash = false;
        for part in words(layer) {
            let slash_at = values::top_level(part).find(|&(_, ch)| ch == '/');
            let (part, slash) = match slash_at.map(|(at, _)| (&part[..at], &part[at + 1..])) {
                Some((before, after)) => {
                    if !before.trim().is_empty() {
                        position_words.push(before.trim());
                    }
                    after_slash = true;
                    (after.trim(), true)
                }
                None => (part, false),
            };
            if part.is_empty() {
                continue;
            }
            if after_slash && (slash || size_words.len() < 2) && (size(part, units).is_some()) {
                size_words.push(part);
                continue;
            }
            after_slash = false;
            if repeat(part).is_some() {
                repeat_words.push(part);
            } else if is_box(part) || (part == "text" && clip_text.is_none()) {
                if part == "text" {
                    clip_text = Some(part);
                } else {
                    boxes.push(part);
                }
            } else if ATTACHMENTS.contains(&part) && attachment.is_none() {
                attachment = Some(part);
            } else if is_position_word(part, units) {
                position_words.push(part);
            } else if part == "none" || image(part, units, dark).is_some() {
                image_value = part.to_owned();
            } else if index + 1 == layers.len() && color(part, dark).is_some() {
                color_value = part.to_owned();
            } else {
                return Vec::new();
            }
        }
        let or = |words: &[&str], fallback: &str| {
            if words.is_empty() {
                fallback.to_owned()
            } else {
                words.join(" ")
            }
        };
        columns[0].push(image_value);
        columns[1].push(or(&position_words, "0% 0%"));
        columns[2].push(or(&size_words, "auto"));
        columns[3].push(or(&repeat_words, "repeat"));
        columns[4].push(boxes.first().copied().unwrap_or("padding-box").to_owned());
        columns[5].push(
            clip_text
                .or(boxes.get(1).copied())
                .or(boxes.first().copied())
                .unwrap_or("border-box")
                .to_owned(),
        );
        columns[6].push(attachment.unwrap_or("scroll").to_owned());
    }
    let mut out: Vec<(String, String)> = NAMES[..7]
        .iter()
        .zip(columns)
        .map(|(name, column)| ((*name).to_owned(), column.join(", ")))
        .collect();
    out.push(("background-color".to_owned(), color_value));
    out
}

fn number(value: f64) -> String {
    if value.abs() < 1e-6 {
        return "0".to_owned();
    }
    values::serialize_number(value as f32)
}

pub fn shadow_css(shadow: &Shadow, current: Rgba, filter: bool) -> String {
    let mut parts = vec![
        shadow.color.resolve(current).to_css(),
        format!("{}px", values::serialize_number(shadow.x)),
        format!("{}px", values::serialize_number(shadow.y)),
        format!("{}px", values::serialize_number(shadow.blur)),
    ];
    if !filter {
        parts.push(format!("{}px", values::serialize_number(shadow.spread)));
    }
    if shadow.inset {
        parts.push("inset".to_owned());
    }
    parts.join(" ")
}

pub(crate) fn axis_list(value: &str, units: &Units, horizontal: bool) -> Option<Vec<Len>> {
    list(value, |item| match words(item).as_slice() {
        [only] => match edge(only) {
            Some((axis, len)) => axis.is_none_or(|axis| axis == horizontal).then_some(len),
            None => offset(only, units),
        },
        [keyword, shift] => {
            let (axis, base) = edge(keyword)?;
            let shift = offset(shift, units)?;
            (axis == Some(horizontal)).then_some(if base.pct == 100.0 {
                Len {
                    px: -shift.px,
                    pct: 100.0 - shift.pct,
                    expr: 0,
                }
            } else {
                shift
            })
        }
        _ => None,
    })
}

pub(crate) fn own_axis(positions: &[[Len; 2]], counts: [usize; 2], axis: usize) -> Vec<Len> {
    positions
        .iter()
        .take(counts[axis].max(1))
        .map(|at| at[axis])
        .collect()
}

pub(crate) fn set_axis(
    positions: &mut Vec<[Len; 2]>,
    counts: &mut [usize; 2],
    axis: usize,
    values: &[Len],
) {
    let other = own_axis(positions, *counts, 1 - axis);
    if values.is_empty() || other.is_empty() {
        return;
    }
    *positions = (0..values.len().max(other.len()))
        .map(|at| {
            let mut pair = [values[at % values.len()]; 2];
            pair[1 - axis] = other[at % other.len()];
            pair
        })
        .collect();
    counts[axis] = values.len();
    counts[1 - axis] = other.len();
}

pub(crate) fn position_css(at: [Len; 2]) -> String {
    format!("{} {}", Len::css(at[0]), Len::css(at[1]))
}

fn is_center(at: [Len; 2]) -> bool {
    at.iter().all(|len| len.px == 0.0 && len.pct == 50.0)
}

pub(crate) fn image_css(image: &Image, current: Rgba) -> String {
    match image {
        Image::None => "none".to_owned(),
        Image::Url(url) => format!("url(\"{url}\")"),
        Image::Set(set) => set.css.clone(),
        Image::Gradient(gradient) => gradient_css(gradient, current),
    }
}

fn gradient_css(gradient: &Gradient, current: Rgba) -> String {
    let mut head: Vec<String> = Vec::new();
    let conic = matches!(gradient.shape, Shape::Conic { .. });
    let name = match gradient.shape {
        Shape::Linear(direction) => {
            match direction {
                Direction::Angle(angle) if angle != 180.0 => {
                    head.push(format!("{}deg", values::serialize_number(angle)));
                }
                Direction::Side(horizontal, vertical)
                    if (horizontal, vertical) != (None, Some(true)) =>
                {
                    let mut sides = vec!["to"];
                    sides.extend(horizontal.map(|right| if right { "right" } else { "left" }));
                    sides.extend(vertical.map(|bottom| if bottom { "bottom" } else { "top" }));
                    head.push(sides.join(" "));
                }
                _ => {}
            }
            "linear-gradient"
        }
        Shape::Radial {
            circle,
            explicit_shape,
            extent,
            radii,
            at,
        } => {
            let mut shape = Vec::new();
            match radii {
                Some((rx, None)) => shape.push(rx.css()),
                Some((rx, Some(ry))) => shape.push(format!("{} {}", rx.css(), ry.css())),
                None => {
                    if circle && explicit_shape {
                        shape.push("circle".to_owned());
                    }
                    if extent != Extent::FarthestCorner {
                        let name = EXTENTS
                            .iter()
                            .find(|(_, known)| *known == extent)
                            .map_or("", |(name, _)| name);
                        shape.push(name.to_owned());
                    }
                }
            }
            if let Some(at) = at.filter(|at| !is_center(*at)) {
                shape.push(format!("at {}", position_css(at)));
            }
            if !shape.is_empty() {
                head.push(shape.join(" "));
            }
            "radial-gradient"
        }
        Shape::Conic { from, at } => {
            let mut shape = Vec::new();
            if from != 0.0 {
                shape.push(format!("from {}deg", values::serialize_number(from)));
            }
            if let Some(at) = at.filter(|at| !is_center(*at)) {
                shape.push(format!("at {}", position_css(at)));
            }
            if !shape.is_empty() {
                head.push(shape.join(" "));
            }
            "conic-gradient"
        }
    };
    if let Some((space, hue)) = &gradient.space {
        let legacy = gradient.stops.iter().all(|stop| {
            stop.color
                .is_none_or(|color| color.resolve(current).modern.is_none())
        });
        let default = if legacy { "srgb" } else { "oklab" };
        if space != default || hue.is_some() {
            let method = match hue {
                Some(hue) => format!("in {space} {hue} hue"),
                None => format!("in {space}"),
            };
            match head.last_mut() {
                Some(last) => {
                    last.push(' ');
                    last.push_str(&method);
                }
                None => head.push(method),
            }
        }
    }
    let position_css = |len: Len| {
        if conic && len.pct == 0.0 {
            format!("{}deg", values::serialize_number(len.px))
        } else {
            len.css()
        }
    };
    for stop in &gradient.stops {
        let mut parts = Vec::new();
        parts.extend(stop.color.map(|color| color.resolve(current).to_css()));
        parts.extend(stop.position.map(position_css));
        head.push(parts.join(" "));
    }
    let prefix = if gradient.repeating { "repeating-" } else { "" };
    format!("{prefix}{name}({})", head.join(", "))
}

pub(crate) fn size_css(size: Size) -> String {
    match size {
        Size::Cover => "cover".to_owned(),
        Size::Contain => "contain".to_owned(),
        Size::Explicit(None, None) => "auto".to_owned(),
        Size::Explicit(w, h) => {
            let part = |len: Option<Len>| len.map_or_else(|| "auto".to_owned(), Len::css);
            format!("{} {}", part(w), part(h))
        }
    }
}

pub(crate) fn repeat_css(repeat: [u8; 2]) -> String {
    let name = |index: u8| REPEATS[usize::from(index.min(3))];
    match repeat {
        [0, 3] => "repeat-x".to_owned(),
        [3, 0] => "repeat-y".to_owned(),
        [x, y] if x == y => name(x).to_owned(),
        [x, y] => format!("{} {}", name(x), name(y)),
    }
}

pub(crate) fn joined<T>(items: &[T], each: impl Fn(&T) -> String) -> String {
    items.iter().map(each).collect::<Vec<String>>().join(", ")
}

pub fn matrix_css(matrix: &Matrix) -> String {
    let affine = [2, 3, 6, 7, 8, 9, 11, 14].iter().all(|&i| matrix[i] == 0.0)
        && matrix[10] == 1.0
        && matrix[15] == 1.0;
    if affine {
        let values = [0, 1, 4, 5, 12, 13].map(|i| number(matrix[i]));
        format!("matrix({})", values.join(", "))
    } else {
        format!("matrix3d({})", matrix.map(number).join(", "))
    }
}

pub fn transform_matrix(paint: &Paint, size: [f32; 2]) -> Matrix {
    let mut out = IDENTITY;
    for transform in &paint.transform {
        out = multiply(&out, &transform.matrix(size));
    }
    out
}

pub fn full_matrix(paint: &Paint, size: [f32; 2], motion: Option<&Matrix>) -> Matrix {
    let ([ox, oy], oz) = paint.origin;
    let (ox, oy, oz) = (
        f64::from(ox.resolve(size[0])),
        f64::from(oy.resolve(size[1])),
        f64::from(oz),
    );
    let mut out = translation(ox, oy, oz);
    if let Some((x, y, z)) = paint.translate {
        out = multiply(
            &out,
            &translation(
                f64::from(x.resolve(size[0])),
                f64::from(y.resolve(size[1])),
                f64::from(z),
            ),
        );
    }
    if let Some((axis, degrees)) = paint.rotate {
        out = multiply(&out, &rotation(axis, degrees));
    }
    if let Some([x, y, z]) = paint.scale {
        out = multiply(&out, &scaling(f64::from(x), f64::from(y), f64::from(z)));
    }
    if let Some(motion) = motion {
        out = multiply(&out, motion);
    }
    out = multiply(&out, &transform_matrix(paint, size));
    multiply(&out, &translation(-ox, -oy, -oz))
}

pub fn affine(matrix: &Matrix) -> [f32; 6] {
    [0, 1, 4, 5, 12, 13].map(|i| matrix[i] as f32)
}

pub fn transform_css(paint: &Paint, size: [f32; 2]) -> String {
    if paint.transform.is_empty() {
        return "none".to_owned();
    }
    matrix_css(&transform_matrix(paint, size))
}

pub fn origin_css(paint: &Paint, size: [f32; 2]) -> String {
    let ([x, y], z) = paint.origin;
    let px = |value: f32| format!("{}px", values::serialize_number(value));
    let mut parts = vec![px(x.resolve(size[0])), px(y.resolve(size[1]))];
    if z != 0.0 {
        parts.push(px(z));
    }
    parts.join(" ")
}

pub fn perspective_origin_css(paint: &Paint, size: [f32; 2]) -> String {
    let [x, y] = paint.perspective_origin;
    let px = |value: f32| {
        format!(
            "{}px",
            values::serialize_number(crate::device::trunc_unit(value))
        )
    };
    format!("{} {}", px(x.resolve(size[0])), px(y.resolve(size[1])))
}

pub fn perspective_matrix(paint: &Paint, size: [f32; 2]) -> Option<Matrix> {
    let distance = paint.perspective?;
    let [x, y] = paint.perspective_origin;
    let (x, y) = (f64::from(x.resolve(size[0])), f64::from(y.resolve(size[1])));
    let mut out = IDENTITY;
    out[11] = -1.0 / f64::from(distance.max(1.0));
    Some(multiply(
        &multiply(&translation(x, y, 0.0), &out),
        &translation(-x, -y, 0.0),
    ))
}

pub fn css_value(paint: &Paint, name: &str, current: Rgba) -> Option<String> {
    let is_zero = |len: Len| len.px == 0.0 && len.pct == 0.0;
    Some(match name {
        "box-shadow" if paint.shadows.is_empty() => "none".to_owned(),
        "box-shadow" => joined(&paint.shadows, |shadow| shadow_css(shadow, current, false)),
        "background-image" => joined(&paint.images, |image| image_css(image, current)),
        "background-size" => joined(&paint.sizes, |size| size_css(*size)),
        "background-position" => joined(&paint.positions, |at| position_css(*at)),
        "background-position-x" | "background-position-y" => {
            let axis = usize::from(name.ends_with('y'));
            joined(
                &own_axis(&paint.positions, paint.position_counts, axis),
                |len| Len::css(*len),
            )
        }
        "background-repeat" => joined(&paint.repeats, |repeat| repeat_css(*repeat)),
        "background-clip" => joined(&paint.clips, |clip| BOXES[usize::from(*clip)].to_owned()),
        "background-blend-mode" => joined(&paint.blends, |blend| {
            BLEND_MODES[usize::from(*blend)].to_owned()
        }),
        "background-origin" => joined(&paint.origins, |origin| {
            BOXES[usize::from(*origin)].to_owned()
        }),
        "background-attachment" => joined(&paint.attachments, |attachment| {
            ATTACHMENTS[usize::from(*attachment)].to_owned()
        }),
        "transform" => transform_css(paint, [0.0, 0.0]),
        "transform-origin" => {
            let ([x, y], z) = paint.origin;
            let mut parts = vec![Len::css(x), Len::css(y)];
            if z != 0.0 {
                parts.push(format!("{}px", values::serialize_number(z)));
            }
            parts.join(" ")
        }
        "translate" => match paint.translate {
            None => "none".to_owned(),
            Some((x, y, z)) if is_zero(y) && z == 0.0 => x.css(),
            Some((x, y, 0.0)) => format!("{} {}", x.css(), y.css()),
            Some((x, y, z)) => format!("{} {} {}px", x.css(), y.css(), values::serialize_number(z)),
        },
        "scale" => match paint.scale {
            None => "none".to_owned(),
            Some([x, y, z]) if z == 1.0 && x == y => values::serialize_number(x),
            Some([x, y, 1.0]) => format!(
                "{} {}",
                values::serialize_number(x),
                values::serialize_number(y)
            ),
            Some(scale) => scale.map(values::serialize_number).join(" "),
        },
        "offset-path" => motion_path::path_css(paint.offset_path.as_ref()),
        "offset-distance" => paint.offset_distance.css(),
        "offset-position" => motion_path::position_value_css(paint.offset_position),
        "offset-anchor" => paint
            .offset_anchor
            .map_or_else(|| "auto".to_owned(), position_css),
        "offset-rotate" => motion_path::rotate_css(paint.offset_rotate),
        "rotate" => match paint.rotate {
            None => "none".to_owned(),
            Some((axis, degrees)) => {
                let angle = format!("{}deg", values::serialize_number(degrees));
                let [x, y, z] = axis;
                match (x != 0.0, y != 0.0, z != 0.0) {
                    (false, false, _) => angle,
                    (true, false, false) => format!("x {angle}"),
                    (false, true, false) => format!("y {angle}"),
                    _ => format!("{} {angle}", axis.map(values::serialize_number).join(" ")),
                }
            }
        },
        "outline-width" => format!(
            "{}px",
            values::serialize_number(crate::device::line_width(paint.outline_width))
        ),
        "outline-style" => OUTLINE_STYLES[usize::from(paint.outline_style)].to_owned(),
        "outline-color" => paint.outline_color.resolve(current).to_css(),
        "outline-offset" => format!("{}px", values::serialize_number(paint.outline_offset)),
        "overflow-clip-margin" => {
            let (reference, margin) = paint.clip_margin;
            let length = format!("{}px", values::serialize_number(margin));
            match reference {
                0 => length,
                _ if margin == 0.0 => CLIP_BOXES[usize::from(reference)].to_owned(),
                _ => format!("{} {length}", CLIP_BOXES[usize::from(reference)]),
            }
        }
        "mix-blend-mode" => BLEND_MODES[usize::from(paint.blend)].to_owned(),
        "filter" | "backdrop-filter" => {
            let list = if name == "filter" {
                &paint.filters
            } else {
                &paint.backdrop
            };
            if list.is_empty() {
                return Some("none".to_owned());
            }
            list.iter()
                .map(|filter| {
                    let name = FILTERS[usize::from(filter.kind)];
                    if let Some(url) = &filter.url {
                        return format!("url(\"{url}\")");
                    }
                    let amount = match (name, filter.shadow) {
                        (_, Some(shadow)) => shadow_css(&shadow, current, true),
                        ("blur", _) => format!("{}px", values::serialize_number(filter.amount)),
                        ("hue-rotate", _) => {
                            format!("{}deg", values::serialize_number(filter.amount))
                        }
                        _ => values::serialize_number(filter.amount),
                    };
                    format!("{name}({amount})")
                })
                .collect::<Vec<String>>()
                .join(" ")
        }
        "perspective" => match paint.perspective {
            None => "none".to_owned(),
            Some(distance) => format!("{}px", values::serialize_number(distance)),
        },
        "perspective-origin" => format!(
            "{} {}",
            Len::css(paint.perspective_origin[0]),
            Len::css(paint.perspective_origin[1])
        ),
        "will-change" => paint.will_change.to_string(),
        "overscroll-behavior-x" => OVERSCROLL[usize::from(paint.overscroll[0])].to_owned(),
        "overscroll-behavior-y" => OVERSCROLL[usize::from(paint.overscroll[1])].to_owned(),
        "resize" => RESIZE[usize::from(paint.resize)].to_owned(),
        "scrollbar-gutter" => SCROLLBAR_GUTTER[usize::from(paint.scrollbar_gutter)].to_owned(),
        "scrollbar-width" => SCROLLBAR_WIDTH[usize::from(paint.scrollbar_width)].to_owned(),
        "corner-top-left-shape"
        | "corner-top-right-shape"
        | "corner-bottom-right-shape"
        | "corner-bottom-left-shape" => corner_shape_css(
            paint.corner_shape[CORNER_SHAPES.iter().position(|n| *n == name).unwrap_or(0)],
        ),
        "scroll-behavior" => SCROLL_BEHAVIOR[usize::from(paint.smooth_scroll)].to_owned(),
        "border-image-source" => image_css(&paint.border_image.source, current),
        "border-image-slice" => border_slice_css(&paint.border_image),
        "border-image-width" => sides_css(&paint.border_image.width, |extent| extent.css()),
        "border-image-outset" => sides_css(&paint.border_image.outset, |extent| extent.css()),
        "border-image-repeat" => border_repeat_css(paint.border_image.repeat),
        "border-image" | "-webkit-border-image" => border_image_css(&paint.border_image, current),
        "isolation" => if paint.isolate { "isolate" } else { "auto" }.to_owned(),
        "transform-style" => if paint.preserve_3d {
            "preserve-3d"
        } else {
            "flat"
        }
        .to_owned(),
        "backface-visibility" => if paint.backface_hidden {
            "hidden"
        } else {
            "visible"
        }
        .to_owned(),
        _ => return None,
    })
}

pub type Affine = [f32; 6];

pub const IDENTITY_AFFINE: Affine = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

pub fn compose(m: &Affine, n: &Affine) -> Affine {
    [
        m[0] * n[0] + m[2] * n[1],
        m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3],
        m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4],
        m[1] * n[4] + m[3] * n[5] + m[5],
    ]
}

pub fn apply(m: &Affine, x: f32, y: f32) -> (f32, f32) {
    (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
}

pub fn invert(m: &Affine) -> Option<Affine> {
    let det = m[0] * m[3] - m[1] * m[2];
    if det.abs() < 1e-12 {
        return None;
    }
    let [a, b, c, d, _, _] = m.map(|v| v / det);
    Some([d, -b, -c, a, c * m[5] - d * m[4], b * m[4] - a * m[5]])
}

pub type Projective = [f32; 9];

pub const IDENTITY_PROJECTIVE: Projective = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

pub fn flatten(m: &Matrix) -> Projective {
    [0, 1, 3, 4, 5, 7, 12, 13, 15].map(|i| m[i] as f32)
}

pub fn shift(x: f32, y: f32) -> Projective {
    [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, x, y, 1.0]
}

pub fn is_affine(m: &Projective) -> bool {
    m[2] == 0.0 && m[5] == 0.0 && m[8] == 1.0
}

pub fn is_translation(m: &Projective) -> bool {
    m[..6] == [1.0, 0.0, 0.0, 0.0, 1.0, 0.0] && m[8] == 1.0
}

pub fn affine_part(m: &Projective) -> Affine {
    [m[0], m[1], m[3], m[4], m[6], m[7]]
}

pub fn project(m: &Projective, n: &Projective) -> Projective {
    let mut out = [0.0; 9];
    for column in 0..3 {
        for row in 0..3 {
            out[column * 3 + row] = (0..3).map(|k| m[k * 3 + row] * n[column * 3 + k]).sum();
        }
    }
    out
}

pub fn map(m: &Projective, x: f32, y: f32) -> Option<(f32, f32)> {
    let w = m[2] * x + m[5] * y + m[8];
    if w <= 1e-6 {
        return None;
    }
    Some((
        (m[0] * x + m[3] * y + m[6]) / w,
        (m[1] * x + m[4] * y + m[7]) / w,
    ))
}

pub(crate) fn invert_exact(m: &Projective) -> Option<[f64; 9]> {
    let [a, b, c, d, e, f, g, h, i] = m.map(f64::from);
    let cofactors = [
        e * i - f * h,
        c * h - b * i,
        b * f - c * e,
        f * g - d * i,
        a * i - c * g,
        c * d - a * f,
        d * h - e * g,
        b * g - a * h,
        a * e - b * d,
    ];
    let det = a * cofactors[0] + d * cofactors[1] + g * cofactors[2];
    (det.abs() >= 1e-12).then(|| cofactors.map(|value| value / det))
}

pub fn invert_projective(m: &Projective) -> Option<Projective> {
    invert_exact(m).map(|inverse| inverse.map(|value| value as f32))
}

pub fn unproject(m: &Projective, x: f32, y: f32) -> Option<(f32, f32)> {
    if let [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, tx, ty, 1.0] = *m {
        return Some((x - tx, y - ty));
    }
    let inverse = invert_exact(m)?;
    let (x, y) = (f64::from(x), f64::from(y));
    let [u, v, w] = [0, 1, 2].map(|row| inverse[row] * x + inverse[3 + row] * y + inverse[6 + row]);
    if w.abs() < 1e-12 {
        return None;
    }
    let (lx, ly) = ((u / w) as f32, (v / w) as f32);
    (m[2] * lx + m[5] * ly + m[8] > 1e-6).then_some((lx, ly))
}

pub fn extent(m: &Projective, width: f32, height: f32) -> [f32; 4] {
    if is_affine(m) {
        return bounds(&affine_part(m), width, height);
    }
    let corners = [(0.0, 0.0), (width, 0.0), (0.0, height), (width, height)];
    let mut out = [
        f32::INFINITY,
        f32::INFINITY,
        f32::NEG_INFINITY,
        f32::NEG_INFINITY,
    ];
    for (x, y) in corners {
        let Some((px, py)) = map(m, x, y) else {
            return [
                f32::MIN / 4.0,
                f32::MIN / 4.0,
                f32::MAX / 2.0,
                f32::MAX / 2.0,
            ];
        };
        out = [
            out[0].min(px),
            out[1].min(py),
            out[2].max(px),
            out[3].max(py),
        ];
    }
    [out[0], out[1], out[2] - out[0], out[3] - out[1]]
}

pub fn bounds(m: &Affine, width: f32, height: f32) -> [f32; 4] {
    let corners =
        [(0.0, 0.0), (width, 0.0), (0.0, height), (width, height)].map(|(x, y)| apply(m, x, y));
    let xs = corners.map(|(x, _)| x);
    let ys = corners.map(|(_, y)| y);
    let min = |values: [f32; 4]| values.into_iter().fold(f32::INFINITY, f32::min);
    let max = |values: [f32; 4]| values.into_iter().fold(f32::NEG_INFINITY, f32::max);
    let (left, top) = (min(xs), min(ys));
    [left, top, max(xs) - left, max(ys) - top]
}

pub struct Geometry {
    pub start: [f32; 2],
    pub end: [f32; 2],
    pub center: [f32; 2],
    pub radius: [f32; 2],
    pub angle: f32,
    pub length: f32,
}

pub struct Placed {
    pub kind: u8,
    pub start: [f32; 2],
    pub end: [f32; 2],
    pub center: [f32; 2],
    pub radius: [f32; 2],
    pub angle: f32,
    pub stops: Vec<(Rgba, f32)>,
}

pub fn place_gradient(gradient: &Gradient, [width, height]: [f32; 2], current: Rgba) -> Placed {
    let geometry = geometry(gradient, width, height);
    let kind = match gradient.shape {
        Shape::Linear(_) => 2,
        Shape::Radial { .. } => 3,
        Shape::Conic { .. } => 4,
    };
    let resolved = resolve_stops(gradient, geometry.length, current);
    let mut radius = geometry.radius;
    let [cx, cy] = geometry.center;
    let [rx, ry] = radius;
    let extent = if kind == 3 && rx > 0.0 && ry > 0.0 {
        [(0.0, 0.0), (width, 0.0), (0.0, height), (width, height)]
            .into_iter()
            .map(|(x, y)| ((x - cx) / rx).hypot((y - cy) / ry))
            .fold(0.0, f32::max)
            .max(1e-3)
    } else {
        1.0
    };
    let spread = if kind == 3 && (rx <= 0.0 || ry <= 0.0) {
        let last = resolved
            .last()
            .map_or(Rgba::TRANSPARENT, |(color, _)| *color);
        radius = [1.0, 1.0];
        vec![(last, 0.0), (last, 1.0)]
    } else {
        spread_stops(gradient, resolved, extent)
    };
    Placed {
        kind,
        start: geometry.start,
        end: geometry.end,
        center: geometry.center,
        radius: radius.map(|r| r * extent),
        angle: geometry.angle,
        stops: spread
            .into_iter()
            .map(|(color, offset)| (color, offset / extent))
            .collect(),
    }
}

pub fn geometry(gradient: &Gradient, width: f32, height: f32) -> Geometry {
    let middle = Len {
        px: 0.0,
        pct: 50.0,
        expr: 0,
    };
    let center_of = |at: Option<[Len; 2]>| {
        let [x, y] = at.unwrap_or([middle, middle]);
        [x.resolve(width), y.resolve(height)]
    };
    match gradient.shape {
        Shape::Linear(direction) => {
            let degrees = match direction {
                Direction::Angle(angle) => angle,
                Direction::Side(Some(right), Some(bottom)) => {
                    let sx = if right { 1.0 } else { -1.0 };
                    let sy = if bottom { 1.0 } else { -1.0 };
                    (sx * height).atan2(-sy * width).to_degrees()
                }
                Direction::Side(Some(right), None) => {
                    if right {
                        90.0
                    } else {
                        270.0
                    }
                }
                Direction::Side(None, Some(false)) => 0.0,
                Direction::Side(None, _) => 180.0,
            };
            let exact = |value: f64| {
                if value.abs() < 1e-9 {
                    0.0
                } else {
                    value as f32
                }
            };
            let (sin, cos) = f64::from(degrees).to_radians().sin_cos();
            let (sin, cos) = (exact(sin), exact(cos));
            let length = (width * sin).abs() + (height * cos).abs();
            let (dx, dy) = (sin * length / 2.0, -cos * length / 2.0);
            let (cx, cy) = (width / 2.0, height / 2.0);
            Geometry {
                start: [cx - dx, cy - dy],
                end: [cx + dx, cy + dy],
                center: [cx, cy],
                radius: [0.0, 0.0],
                angle: degrees,
                length,
            }
        }
        Shape::Radial {
            circle,
            extent,
            radii,
            at,
            ..
        } => {
            let center = center_of(at);
            let [cx, cy] = center;
            let (near_x, far_x) = (
                cx.abs().min((width - cx).abs()),
                cx.abs().max((width - cx).abs()),
            );
            let (near_y, far_y) = (
                cy.abs().min((height - cy).abs()),
                cy.abs().max((height - cy).abs()),
            );
            let pick = |x: f32, y: f32, corner: bool| match (circle, corner) {
                (true, true) => [x.hypot(y); 2],
                (true, false) => [x.min(y); 2],
                (false, true) => [x * std::f32::consts::SQRT_2, y * std::f32::consts::SQRT_2],
                (false, false) => [x, y],
            };
            let radius = match radii {
                Some((r, None)) => [r.resolve(width); 2],
                Some((rx, Some(ry))) => [rx.resolve(width), ry.resolve(height)],
                None => match extent {
                    Extent::ClosestSide => pick(near_x, near_y, false),
                    Extent::FarthestSide if circle => [far_x.max(far_y); 2],
                    Extent::FarthestSide => [far_x, far_y],
                    Extent::ClosestCorner => pick(near_x, near_y, true),
                    Extent::FarthestCorner => pick(far_x, far_y, true),
                },
            };
            Geometry {
                start: center,
                end: center,
                center,
                radius,
                angle: 0.0,
                length: radius[0],
            }
        }
        Shape::Conic { from, at } => {
            let center = center_of(at);
            Geometry {
                start: center,
                end: center,
                center,
                radius: [0.0, 0.0],
                angle: from,
                length: 360.0,
            }
        }
    }
}

pub fn resolve_stops(gradient: &Gradient, length: f32, current: Rgba) -> Vec<(Rgba, f32)> {
    let count = gradient.stops.len();
    let mut offsets: Vec<Option<f32>> = gradient
        .stops
        .iter()
        .map(|stop| {
            stop.position.map(|position| {
                if length > 0.0 {
                    position.resolve(length) / length
                } else {
                    0.0
                }
            })
        })
        .collect();
    if offsets[0].is_none() {
        offsets[0] = Some(0.0);
    }
    if offsets[count - 1].is_none() {
        offsets[count - 1] = Some(1.0);
    }
    let mut highest = f32::NEG_INFINITY;
    for offset in offsets.iter_mut().flatten() {
        highest = highest.max(*offset);
        *offset = highest;
    }
    let mut index = 0;
    while index < count {
        if offsets[index].is_some() {
            index += 1;
            continue;
        }
        let before = offsets[index - 1].unwrap_or(0.0);
        let end = (index..count)
            .find(|&at| offsets[at].is_some())
            .unwrap_or(count - 1);
        let after = offsets[end].unwrap_or(1.0);
        let steps = (end - index + 1) as f32;
        for (step, slot) in offsets[index..end].iter_mut().enumerate() {
            *slot = Some(before + (after - before) * (step + 1) as f32 / steps);
        }
        index = end;
    }
    let colors: Vec<Option<Rgba>> = gradient
        .stops
        .iter()
        .map(|stop| stop.color.map(|color| color.resolve(current)))
        .collect();
    let (space, hue) = match &gradient.space {
        Some((space, hue)) => (space.as_str(), hue.as_deref()),
        None => ("srgb", None),
    };
    let stop = |at: usize| {
        (
            colors[at].unwrap_or(Rgba::TRANSPARENT),
            offsets[at].unwrap_or(0.0),
        )
    };
    let mut out = Vec::with_capacity(count);
    for at in 0..count {
        if colors[at].is_some() {
            out.push(stop(at));
        } else {
            let hint = offsets[at].unwrap_or(0.0);
            out.extend(hint_stops(stop(at - 1), stop(at + 1), hint, space, hue));
        }
    }
    out
}

fn hint_stops(
    (from, start): (Rgba, f32),
    (to, end): (Rgba, f32),
    hint: f32,
    space: &str,
    hue: Option<&str>,
) -> Vec<(Rgba, f32)> {
    let nearly = |a: f32, b: f32| (a - b).abs() <= f32::EPSILON;
    let (before, after) = (hint - start, end - hint);
    if nearly(before, after) {
        return Vec::new();
    }
    if nearly(before, 0.0) {
        return vec![(to, hint)];
    }
    if nearly(after, 0.0) {
        return vec![(from, hint)];
    }
    let offsets: [f32; 9] = std::array::from_fn(|index| {
        let index = index as f32;
        if before > after {
            if index < 7.0 {
                start + before * (7.0 + index) / 13.0
            } else {
                hint + after * (index - 6.0) / 3.0
            }
        } else if index < 2.0 {
            start + before * (index + 1.0) / 3.0
        } else {
            hint + after * (index - 2.0) / 13.0
        }
    });
    let total = end - start;
    let exponent = 0.5_f32.ln() / (before / total).ln();
    offsets
        .into_iter()
        .filter_map(|offset| {
            let weight = ((offset - start) / total).powf(exponent);
            weight
                .is_finite()
                .then(|| (values::interpolate(from, to, weight, space, hue), offset))
        })
        .collect()
}

pub type ColorMatrix = [f32; 20];

pub const IDENTITY_COLORS: ColorMatrix = [
    1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0,
    0.0,
];

fn rgb_matrix(rows: [[f32; 3]; 3], offset: f32) -> ColorMatrix {
    let mut matrix = IDENTITY_COLORS;
    for (row, values) in rows.iter().enumerate() {
        matrix[row * 5..row * 5 + 3].copy_from_slice(values);
        matrix[row * 5 + 4] = offset;
    }
    matrix
}

pub fn filter_matrix(filter: &Filter) -> Option<ColorMatrix> {
    let amount = filter.amount;
    let inverse = 1.0 - amount.min(1.0);
    Some(match FILTERS[usize::from(filter.kind)] {
        "brightness" => rgb_matrix(
            [[amount, 0.0, 0.0], [0.0, amount, 0.0], [0.0, 0.0, amount]],
            0.0,
        ),
        "contrast" => rgb_matrix(
            [[amount, 0.0, 0.0], [0.0, amount, 0.0], [0.0, 0.0, amount]],
            0.5 - 0.5 * amount,
        ),
        "invert" => {
            let slope = 1.0 - 2.0 * amount.min(1.0);
            rgb_matrix(
                [[slope, 0.0, 0.0], [0.0, slope, 0.0], [0.0, 0.0, slope]],
                amount.min(1.0),
            )
        }
        "grayscale" => rgb_matrix(
            [
                [
                    0.2126 + 0.7874 * inverse,
                    0.7152 - 0.7152 * inverse,
                    0.0722 - 0.0722 * inverse,
                ],
                [
                    0.2126 - 0.2126 * inverse,
                    0.7152 + 0.2848 * inverse,
                    0.0722 - 0.0722 * inverse,
                ],
                [
                    0.2126 - 0.2126 * inverse,
                    0.7152 - 0.7152 * inverse,
                    0.0722 + 0.9278 * inverse,
                ],
            ],
            0.0,
        ),
        "sepia" => rgb_matrix(
            [
                [
                    0.393 + 0.607 * inverse,
                    0.769 - 0.769 * inverse,
                    0.189 - 0.189 * inverse,
                ],
                [
                    0.349 - 0.349 * inverse,
                    0.686 + 0.314 * inverse,
                    0.168 - 0.168 * inverse,
                ],
                [
                    0.272 - 0.272 * inverse,
                    0.534 - 0.534 * inverse,
                    0.131 + 0.869 * inverse,
                ],
            ],
            0.0,
        ),
        "saturate" => rgb_matrix(
            [
                [
                    0.213 + 0.787 * amount,
                    0.715 - 0.715 * amount,
                    0.072 - 0.072 * amount,
                ],
                [
                    0.213 - 0.213 * amount,
                    0.715 + 0.285 * amount,
                    0.072 - 0.072 * amount,
                ],
                [
                    0.213 - 0.213 * amount,
                    0.715 - 0.715 * amount,
                    0.072 + 0.928 * amount,
                ],
            ],
            0.0,
        ),
        "hue-rotate" => {
            let (sin, cos) = amount.to_radians().sin_cos();
            rgb_matrix(
                [
                    [
                        0.213 + cos * 0.787 - sin * 0.213,
                        0.715 - cos * 0.715 - sin * 0.715,
                        0.072 - cos * 0.072 + sin * 0.928,
                    ],
                    [
                        0.213 - cos * 0.213 + sin * 0.143,
                        0.715 + cos * 0.285 + sin * 0.140,
                        0.072 - cos * 0.072 - sin * 0.283,
                    ],
                    [
                        0.213 - cos * 0.213 - sin * 0.787,
                        0.715 - cos * 0.715 + sin * 0.715,
                        0.072 + cos * 0.928 + sin * 0.072,
                    ],
                ],
                0.0,
            )
        }
        _ => return None,
    })
}

const SAMPLES: usize = 8;
const MAX_STOPS: usize = 4096;

fn lerp(a: Rgba, b: Rgba, t: f32) -> Rgba {
    Rgba {
        r: a.r + (b.r - a.r) * t,
        g: a.g + (b.g - a.g) * t,
        b: a.b + (b.b - a.b) * t,
        a: a.a + (b.a - a.a) * t,
        modern: None,
    }
}

fn color_at(stops: &[(Rgba, f32)], at: f32) -> Rgba {
    let after = stops.iter().position(|&(_, offset)| offset > at);
    match after {
        None => stops[stops.len() - 1].0,
        Some(0) => stops[0].0,
        Some(index) => {
            let (a, from) = stops[index - 1];
            let (b, to) = stops[index];
            lerp(
                a,
                b,
                if to > from {
                    (at - from) / (to - from)
                } else {
                    1.0
                },
            )
        }
    }
}

pub fn spread_stops(gradient: &Gradient, stops: Vec<(Rgba, f32)>, extent: f32) -> Vec<(Rgba, f32)> {
    let Some(&(last, end)) = stops.last() else {
        return stops;
    };
    let (space, hue) = match &gradient.space {
        Some((space, hue)) => (space.as_str(), hue.as_deref()),
        None if stops.iter().any(|(color, _)| color.modern.is_some()) => ("oklab", None),
        None => ("srgb", None),
    };
    let first = stops[0].1;
    let period = end - first;
    let stops = if !gradient.repeating {
        stops
    } else if period <= 1e-6 {
        vec![(last, 0.0), (last, extent)]
    } else {
        let low = ((0.0 - first) / period).floor() as i64;
        let high = ((extent - first) / period).ceil() as i64;
        let limit = (MAX_STOPS / stops.len()).max(1) as i64;
        (low..high.min(low + limit))
            .flat_map(|repeat| {
                let shift = repeat as f32 * period;
                stops
                    .iter()
                    .map(move |&(color, offset)| (color, offset + shift))
            })
            .collect()
    };
    let srgb = values::is_srgb_space(space);
    let mut sampled = Vec::with_capacity(stops.len());
    for pair in stops.windows(2) {
        let ((a, from), (b, to)) = (pair[0], pair[1]);
        sampled.push((a, from));
        let differs = (a.r, a.g, a.b, a.a) != (b.r, b.g, b.b, b.a);
        if to > from && differs && (!srgb || a.a != b.a) {
            for step in 1..=SAMPLES {
                let t = step as f32 / (SAMPLES + 1) as f32;
                sampled.push((
                    values::interpolate(a, b, t, space, hue),
                    from + (to - from) * t,
                ));
            }
        }
    }
    sampled.extend(stops.last().copied());
    let mut out: Vec<(Rgba, f32)> = sampled
        .iter()
        .copied()
        .filter(|&(_, offset)| (0.0..=extent).contains(&offset))
        .collect();
    if out.first().is_none_or(|&(_, offset)| offset > 0.0) && sampled[0].1 < 0.0 {
        out.insert(0, (color_at(&sampled, 0.0), 0.0));
    }
    if out.last().is_none_or(|&(_, offset)| offset < extent)
        && sampled[sampled.len() - 1].1 > extent
    {
        out.push((color_at(&sampled, extent), extent));
    }
    if out.is_empty() {
        let color = color_at(&sampled, 0.0);
        out = vec![(color, 0.0), (color, extent)];
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Dash {
    pub intervals: [f32; 2],
    pub round: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BorderLine {
    pub from: [f32; 2],
    pub to: [f32; 2],
    pub width: f32,
    pub dash: Option<Dash>,
    pub dots: Vec<[f32; 4]>,
}

fn best_dash_gap(length: f32, dash: f32, gap: f32, closed: bool) -> f32 {
    let available = if closed { length } else { length + gap };
    let fewer = (available / (dash + gap)).floor();
    let more = fewer + 1.0;
    let gaps = |dashes: f32| if closed { dashes } else { dashes - 1.0 };
    let fewer_gap = (length - fewer * dash) / gaps(fewer);
    let more_gap = (length - more * dash) / gaps(more);
    if more_gap <= 0.0 || (fewer_gap - gap).abs() < (more_gap - gap).abs() {
        fewer_gap
    } else {
        more_gap
    }
}

fn device_dash(dotted: bool, thickness: f32, length: f32, closed: bool) -> Option<Dash> {
    if !dotted || thickness <= 3.0 {
        let (dash, gap) = match (dotted, thickness >= 3.0) {
            (true, _) => (thickness, thickness),
            (false, true) => (thickness * 2.0, thickness),
            (false, false) => (thickness * 3.0, thickness * 2.0),
        };
        if length <= dash * 2.0 {
            return None;
        }
        let pair = 2.0 * dash + gap + if closed { gap } else { 0.0 };
        if length <= pair {
            let scale = length / pair;
            return Some(Dash {
                intervals: [dash * scale, gap * scale],
                round: false,
            });
        }
        let gap = if dotted {
            gap
        } else {
            best_dash_gap(length, dash, gap, closed)
        };
        return Some(Dash {
            intervals: [dash, gap],
            round: false,
        });
    }
    if length < thickness * 2.0 {
        return Some(Dash {
            intervals: [0.0, thickness * 2.0],
            round: true,
        });
    }
    let gap = best_dash_gap(length, thickness, thickness, closed);
    Some(Dash {
        intervals: [0.0, gap + thickness - 1.0e-2],
        round: true,
    })
}

pub fn border_line(
    dotted: bool,
    rect: [f32; 4],
    horizontal: bool,
    scale: f32,
) -> Option<BorderLine> {
    let [x0, y0, x1, y1] = rect.map(|value| (value * scale).round());
    let (thickness, length, cross, mut start, mut end) = if horizontal {
        (y1 - y0, x1 - x0, y0, x0, x1)
    } else {
        (x1 - x0, y1 - y0, x0, y0, y1)
    };
    if thickness <= 0.0 || length <= 0.0 {
        return None;
    }
    let half = (thickness / 2.0).floor();
    let middle = cross + half;
    let dash = device_dash(dotted, thickness, length, false);
    let mut dots = Vec::new();
    if dotted && thickness <= 3.0 {
        let (width, length) = (thickness as i32, length as i32);
        let (by4, by6) = (length % 4, length % 6);
        let (mut first, mut growth, mut offset, mut last, mut end_growth) =
            (false, 0.0, 0.0, false, 0.0);
        if (width == 1 && length % 2 == 0) || (width == 3 && by6 == 0) {
            (first, growth, offset) = (true, 1.0, 1.0);
        }
        if (width == 2 && matches!(by4, 0 | 1)) || (width == 3 && matches!(by6, 1 | 2)) {
            (first, offset) = (true, -1.0);
        }
        if (width == 2 && by4 == 0) || (width == 3 && by6 == 1) {
            last = true;
        }
        if (width == 2 && by4 == 3) || (width == 3 && matches!(by6, 4 | 5)) {
            (first, offset) = (true, 1.0);
        }
        if width == 3 && by6 == 5 {
            last = true;
        } else if width == 3 && by6 == 0 {
            (last, end_growth) = (true, 1.0);
        }
        let dot = |from: f32, to: f32| {
            if horizontal {
                [from, middle - half, to - from, thickness]
            } else {
                [middle - half, from, thickness, to - from]
            }
        };
        if first {
            dots.push(dot(start, start + thickness + growth));
            start += 2.0 * thickness + offset;
        }
        if last {
            dots.push(dot(end - thickness - end_growth, end));
            end -= thickness + end_growth + 1.0;
        }
    } else if dotted {
        start += thickness / 2.0;
        end -= thickness / 2.0;
    }
    let line = middle + if thickness % 2.0 == 1.0 { 0.5 } else { 0.0 };
    let point = |along: f32| {
        if horizontal {
            [along / scale, line / scale]
        } else {
            [line / scale, along / scale]
        }
    };
    Some(BorderLine {
        from: point(start),
        to: point(end),
        width: thickness / scale,
        dash: dash.map(|dash| Dash {
            intervals: dash.intervals.map(|value| value / scale),
            ..dash
        }),
        dots: dots
            .into_iter()
            .map(|dot| dot.map(|value| value / scale))
            .collect(),
    })
}

pub fn dashed_side_clips(side: usize, widths: [f32; 4], styles: [u8; 4], colors: [u32; 4]) -> bool {
    let alpha = |edge: usize| colors[edge] >> 24;
    let visible = |edge: usize| widths[edge] > 0.0 && alpha(edge) > 0;
    let order = |edge: usize| {
        let style = match styles[edge] {
            1..=3 => 0,
            4 => 1,
            _ => 2,
        };
        (alpha(edge), style, [0, 2, 1, 3][edge])
    };
    [(side + 1) % 4, (side + 3) % 4]
        .into_iter()
        .any(|adjacent| {
            if widths[adjacent] <= 0.0 {
                return false;
            }
            let completed = !visible(adjacent) || order(adjacent) < order(side);
            if !completed && !matches!(styles[adjacent], 1..=3) {
                return false;
            }
            colors[adjacent] != colors[side] || styles[adjacent] != styles[side]
        })
}

#[derive(Debug, Clone, Copy)]
enum Piece {
    Line([f32; 2], [f32; 2]),
    Conic([f32; 2], [f32; 2], [f32; 2]),
    Cubic([f32; 2], [f32; 2], [f32; 2], [f32; 2]),
}

impl Piece {
    fn at(&self, t: f32) -> [f32; 2] {
        match *self {
            Piece::Line(a, b) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
            Piece::Conic(a, b, c) => {
                let w = std::f32::consts::FRAC_1_SQRT_2;
                let (s, u) = (1.0 - t, t);
                let (wa, wb, wc) = (s * s, 2.0 * w * s * u, u * u);
                let denominator = wa + wb + wc;
                [
                    (wa * a[0] + wb * b[0] + wc * c[0]) / denominator,
                    (wa * a[1] + wb * b[1] + wc * c[1]) / denominator,
                ]
            }
            Piece::Cubic(a, b, c, d) => {
                let s = 1.0 - t;
                let (wa, wb, wc, wd) = (s * s * s, 3.0 * s * s * t, 3.0 * s * t * t, t * t * t);
                [
                    wa * a[0] + wb * b[0] + wc * c[0] + wd * d[0],
                    wa * a[1] + wb * b[1] + wc * c[1] + wd * d[1],
                ]
            }
        }
    }
}

struct Measured {
    pieces: Vec<Piece>,
    spans: Vec<(usize, f32, f32, f32, f32)>,
    length: f32,
}

impl Measured {
    fn new(pieces: Vec<Piece>) -> Self {
        fn split(
            piece: &Piece,
            index: usize,
            (t0, p0): (f32, [f32; 2]),
            (t1, p1): (f32, [f32; 2]),
            spans: &mut Vec<(usize, f32, f32, f32, f32)>,
            length: &mut f32,
        ) {
            let half = (t0 + t1) / 2.0;
            let middle = piece.at(half);
            let off = (middle[0] - (p0[0] + p1[0]) / 2.0)
                .abs()
                .max((middle[1] - (p0[1] + p1[1]) / 2.0).abs());
            if t1 - t0 > 1.0 / 1024.0 && off > 0.5 {
                split(piece, index, (t0, p0), (half, middle), spans, length);
                split(piece, index, (half, middle), (t1, p1), spans, length);
                return;
            }
            let distance = (p1[0] - p0[0]).hypot(p1[1] - p0[1]);
            if distance > 0.0 {
                spans.push((index, t0, t1, *length, *length + distance));
                *length += distance;
            }
        }
        let (mut spans, mut length) = (Vec::new(), 0.0);
        for (index, piece) in pieces.iter().enumerate() {
            match *piece {
                Piece::Line(a, b) => {
                    split(piece, index, (0.0, a), (1.0, b), &mut spans, &mut length)
                }
                Piece::Conic(a, _, c) | Piece::Cubic(a, _, _, c) => {
                    split(piece, index, (0.0, a), (1.0, c), &mut spans, &mut length);
                }
            }
        }
        Self {
            pieces,
            spans,
            length,
        }
    }

    fn at(&self, distance: f32) -> [f32; 2] {
        let span = self
            .spans
            .iter()
            .find(|span| distance <= span.4)
            .or(self.spans.last());
        let Some(&(index, t0, t1, from, to)) = span else {
            return [0.0, 0.0];
        };
        let t = t0 + (t1 - t0) * ((distance - from) / (to - from)).clamp(0.0, 1.0);
        self.pieces[index].at(t)
    }
}

pub struct RoundedDashes {
    pub round: bool,
    pub pieces: Vec<Vec<[f32; 2]>>,
}

pub fn rounded_dashes(
    dotted: bool,
    thickness: f32,
    rect: [f32; 4],
    radii: [f32; 8],
    scale: f32,
) -> Option<RoundedDashes> {
    let [x, y, width, height] = rect.map(|value| value * scale);
    let [tlx, tly, trx, try_, brx, bry, blx, bly] = radii.map(|value| value * scale);
    let (right, bottom) = (x + width, y + height);
    dashes_along(
        dotted,
        thickness,
        scale,
        vec![
            Piece::Line([x + tlx, y], [right - trx, y]),
            Piece::Conic([right - trx, y], [right, y], [right, y + try_]),
            Piece::Line([right, y + try_], [right, bottom - bry]),
            Piece::Conic(
                [right, bottom - bry],
                [right, bottom],
                [right - brx, bottom],
            ),
            Piece::Line([right - brx, bottom], [x + blx, bottom]),
            Piece::Conic([x + blx, bottom], [x, bottom], [x, bottom - bly]),
            Piece::Line([x, bottom - bly], [x, y + tly]),
            Piece::Conic([x, y + tly], [x, y], [x + tlx, y]),
        ],
    )
}

pub fn contoured_dashes(
    dotted: bool,
    thickness: f32,
    rect: [f32; 4],
    radii: [f32; 8],
    shapes: [f32; 4],
    insets: [f32; 4],
    scale: f32,
) -> Option<RoundedDashes> {
    let device = |point: [f32; 2]| point.map(|value| value * scale);
    let mut pieces = Vec::new();
    let (mut start, mut at) = ([0.0; 2], [0.0; 2]);
    for segment in crate::contour::path_from(rect, radii, shapes, insets, 0) {
        match segment {
            crate::contour::Segment::Move(point) => {
                start = device(point);
                at = start;
            }
            crate::contour::Segment::Line(point) => {
                pieces.push(Piece::Line(at, device(point)));
                at = device(point);
            }
            crate::contour::Segment::Cubic(b, c, d) => {
                pieces.push(Piece::Cubic(at, device(b), device(c), device(d)));
                at = device(d);
            }
            crate::contour::Segment::Close => {
                pieces.push(Piece::Line(at, start));
                at = start;
            }
        }
    }
    let reversed = pieces
        .into_iter()
        .rev()
        .map(|piece| match piece {
            Piece::Line(a, b) => Piece::Line(b, a),
            Piece::Conic(a, b, c) => Piece::Conic(c, b, a),
            Piece::Cubic(a, b, c, d) => Piece::Cubic(d, c, b, a),
        })
        .collect();
    dashes_along(dotted, thickness, scale, reversed)
}

fn dashes_along(
    dotted: bool,
    thickness: f32,
    scale: f32,
    pieces: Vec<Piece>,
) -> Option<RoundedDashes> {
    let measured = Measured::new(pieces);
    let length = measured.length;
    let dash = device_dash(dotted, (thickness * scale).round(), length.trunc(), true)?;
    let [on, off] = dash.intervals;
    let period = on + off;
    let mut pieces = Vec::new();
    let mut distance = 0.0_f64;
    while distance < f64::from(length) && period > 0.0 {
        let start = distance as f32;
        let end = (start + on).min(length);
        let steps = ((end - start) / 0.5).ceil().max(1.0) as usize;
        let piece: Vec<[f32; 2]> = if on == 0.0 {
            vec![measured.at(start)]
        } else {
            (0..=steps)
                .map(|step| measured.at(start + (end - start) * step as f32 / steps as f32))
                .collect()
        };
        pieces.push(
            piece
                .into_iter()
                .map(|point| point.map(|value| value / scale))
                .collect(),
        );
        distance += f64::from(on) + f64::from(off);
    }
    Some(RoundedDashes {
        round: dash.round,
        pieces,
    })
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct NinePiece {
    pub source: [f32; 4],
    pub dest: [f32; 4],
    pub tile: [f32; 2],
    pub start: [f32; 2],
    pub step: [f32; 2],
}

fn border_axis(rule: u8, start: f32, length: f32, tile: f32) -> Option<[f32; 3]> {
    if tile <= 0.0 || !tile.is_finite() {
        return None;
    }
    match rule {
        1 => {
            let centered = start + (length - tile) / 2.0;
            let first = centered - ((centered - start) / tile).ceil() * tile;
            Some([tile, first, tile])
        }
        2 => {
            let count = (length / tile).round().max(1.0);
            let tile = length / count;
            Some([tile, start, tile])
        }
        3 => {
            let count = (length / tile).floor();
            if count < 1.0 {
                return None;
            }
            let gap = (length - count * tile) / (count + 1.0);
            Some([tile, start + gap, tile + gap])
        }
        _ => Some([length, start, length]),
    }
}

pub fn snap_edge_widths(widths: [f32; 4], area: [f32; 4]) -> [f32; 4] {
    let mut fit = 1.0f32;
    for (sum, room) in [
        (widths[0] + widths[2], area[3]),
        (widths[1] + widths[3], area[2]),
    ] {
        if sum > 0.0 {
            fit = fit.min(room / sum);
        }
    }
    let mut out = widths.map(|width| width * fit);
    for (start, end, extent) in [(0, 2, area[3]), (3, 1, area[2])] {
        if (out[start] + out[end] - extent).abs() < 1e-3 {
            out[start] = out[start].round();
            out[end] = extent - out[start];
        } else {
            out[start] = out[start].floor();
            out[end] = out[end].floor();
        }
    }
    out
}

pub fn border_image_pieces(
    size: [f32; 2],
    slice: [f32; 4],
    fill: bool,
    widths: [f32; 4],
    area: [f32; 4],
    repeat: [u8; 2],
) -> Vec<NinePiece> {
    let [iw, ih] = size;
    let [x, y, w, h] = area;
    let [t, r, b, l] = [
        slice[0].min(ih),
        slice[1].min(iw),
        slice[2].min(ih),
        slice[3].min(iw),
    ];
    let mut fit = 1.0f32;
    for (sum, room) in [(widths[0] + widths[2], h), (widths[1] + widths[3], w)] {
        if sum > 0.0 {
            fit = fit.min(room / sum);
        }
    }
    let [wt, wr, wb, wl] = widths.map(|width| width * fit);
    let (source_w, source_h) = (iw - l - r, ih - t - b);
    let (middle_w, middle_h) = (w - wl - wr, h - wt - wb);
    let ratio = |dest: f32, source: f32| {
        let scale = dest / source;
        (scale.is_finite() && scale > 0.0).then_some(scale)
    };
    let mut pieces = Vec::new();
    let mut push =
        |source: [f32; 4], dest: [f32; 4], across: Option<[f32; 3]>, down: Option<[f32; 3]>| {
            if source[2] <= 0.0 || source[3] <= 0.0 || dest[2] <= 0.0 || dest[3] <= 0.0 {
                return;
            }
            let (Some([tile_w, start_x, step_x]), Some([tile_h, start_y, step_y])) = (across, down)
            else {
                return;
            };
            pieces.push(NinePiece {
                source,
                dest,
                tile: [tile_w, tile_h],
                start: [start_x, start_y],
                step: [step_x, step_y],
            });
        };
    let stretched = |start: f32, length: f32| Some([length, start, length]);
    for (source, dest) in [
        ([0.0, 0.0, l, t], [x, y, wl, wt]),
        ([iw - r, 0.0, r, t], [x + w - wr, y, wr, wt]),
        ([iw - r, ih - b, r, b], [x + w - wr, y + h - wb, wr, wb]),
        ([0.0, ih - b, l, b], [x, y + h - wb, wl, wb]),
    ] {
        push(
            source,
            dest,
            stretched(dest[0], dest[2]),
            stretched(dest[1], dest[3]),
        );
    }
    for (source, dest) in [
        ([l, 0.0, source_w, t], [x + wl, y, middle_w, wt]),
        ([l, ih - b, source_w, b], [x + wl, y + h - wb, middle_w, wb]),
    ] {
        let tile = ratio(dest[3], source[3]).map_or(0.0, |scale| source[2] * scale);
        push(
            source,
            dest,
            border_axis(repeat[0], dest[0], dest[2], tile),
            stretched(dest[1], dest[3]),
        );
    }
    for (source, dest) in [
        ([0.0, t, l, source_h], [x, y + wt, wl, middle_h]),
        ([iw - r, t, r, source_h], [x + w - wr, y + wt, wr, middle_h]),
    ] {
        let tile = ratio(dest[2], source[2]).map_or(0.0, |scale| source[3] * scale);
        push(
            source,
            dest,
            stretched(dest[0], dest[2]),
            border_axis(repeat[1], dest[1], dest[3], tile),
        );
    }
    if fill {
        let across = ratio(wt, t).or(ratio(wb, b)).unwrap_or(1.0);
        let down = ratio(wl, l).or(ratio(wr, r)).unwrap_or(1.0);
        let dest = [x + wl, y + wt, middle_w, middle_h];
        push(
            [l, t, source_w, source_h],
            dest,
            border_axis(repeat[0], dest[0], dest[2], source_w * across),
            border_axis(repeat[1], dest[1], dest[3], source_h * down),
        );
    }
    pieces
}
