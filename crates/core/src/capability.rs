use std::rc::Rc;

use crate::generated::{Content, Item};
use crate::paint::{Image, Size};
use crate::style::{
    BorderStyle, ComputedStyle, ContentSize, Decoration, Display, LineHeight, WhiteSpace,
};
use crate::svg::SvgPaint;
use crate::tree::Element;
use crate::values::{Len, Rgba};

const MINIMUM_WEIGHT: f32 = 200.0;
const ITALIC_ANGLE: f32 = 14.0;
const WORD_SPACING: f32 = 0.5;
const LETTER_SPACING: [f32; 2] = [-0.05, 0.2];
const LENGTH: [f32; 2] = [1.0, 3.0];
const VERTICAL_PADDING: f32 = 1.0;
const HORIZONTAL_PADDING: f32 = 5.0;
const BORDER_WIDTH: f32 = 0.5;
const RADIUS: [f32; 2] = [25.0, 50.0];
const ICON: f32 = 1.5;
const ICON_MARGIN: f32 = 3.0;
const CONTRAST: f32 = 3.0;
const NO_REPEAT: u8 = 3;
const BORDER_BOX: u8 = 0;

const ALLOWED: [&str; 193] = [
    "-webkit-box-align",
    "-webkit-box-ordinal-group",
    "-webkit-font-smoothing",
    "-webkit-ruby-position",
    "-webkit-user-drag",
    "align-self",
    "anchor-name",
    "anchor-scope",
    "aspect-ratio",
    "background-color",
    "base-palette",
    "block-size",
    "border-block-end-color",
    "border-block-end-radius",
    "border-block-end-style",
    "border-block-end-width",
    "border-block-start-color",
    "border-block-start-radius",
    "border-block-start-style",
    "border-block-start-width",
    "border-bottom-color",
    "border-bottom-left-radius",
    "border-bottom-radius",
    "border-bottom-right-radius",
    "border-bottom-style",
    "border-bottom-width",
    "border-end-end-radius",
    "border-end-start-radius",
    "border-inline-end-color",
    "border-inline-end-radius",
    "border-inline-end-style",
    "border-inline-end-width",
    "border-inline-start-color",
    "border-inline-start-radius",
    "border-inline-start-style",
    "border-inline-start-width",
    "border-left-color",
    "border-left-radius",
    "border-left-style",
    "border-left-width",
    "border-radius",
    "border-right-color",
    "border-right-radius",
    "border-right-style",
    "border-right-width",
    "border-start-end-radius",
    "border-start-start-radius",
    "border-top-color",
    "border-top-left-radius",
    "border-top-radius",
    "border-top-right-radius",
    "border-top-style",
    "border-top-width",
    "bottom",
    "box-shadow",
    "box-sizing",
    "clear",
    "color",
    "color-scheme",
    "corner",
    "corner-block-end",
    "corner-block-end-shape",
    "corner-block-start",
    "corner-block-start-shape",
    "corner-bottom",
    "corner-bottom-left",
    "corner-bottom-right",
    "corner-bottom-shape",
    "corner-end-end",
    "corner-end-end-shape",
    "corner-end-start",
    "corner-end-start-shape",
    "corner-inline-end",
    "corner-inline-end-shape",
    "corner-inline-start",
    "corner-inline-start-shape",
    "corner-left",
    "corner-left-shape",
    "corner-right",
    "corner-right-shape",
    "corner-shape",
    "corner-start-end",
    "corner-start-end-shape",
    "corner-start-start",
    "corner-start-start-shape",
    "corner-top",
    "corner-top-left",
    "corner-top-right",
    "corner-top-shape",
    "counter-increment",
    "counter-reset",
    "counter-set",
    "cursor",
    "display",
    "flex-basis",
    "flex-direction",
    "flex-grow",
    "flex-line-count",
    "flex-shrink",
    "flex-wrap",
    "float",
    "font-feature-settings",
    "font-kerning",
    "font-optical-sizing",
    "font-size",
    "font-stretch",
    "font-style",
    "font-synthesis-small-caps",
    "font-synthesis-style",
    "font-synthesis-weight",
    "font-weight",
    "forced-color-adjust",
    "height",
    "inline-size",
    "inset-block-end",
    "inset-block-start",
    "inset-inline-end",
    "inset-inline-start",
    "isolation",
    "justify-self",
    "left",
    "letter-spacing",
    "margin",
    "margin-block-end",
    "margin-block-start",
    "margin-bottom",
    "margin-inline-end",
    "margin-inline-start",
    "margin-left",
    "margin-right",
    "margin-top",
    "max-block-size",
    "max-height",
    "max-inline-size",
    "max-width",
    "min-block-size",
    "min-height",
    "min-width",
    "order",
    "orphans",
    "outline-color",
    "outline-offset",
    "outline-style",
    "outline-width",
    "overflow-anchor",
    "overscroll-behavior-block",
    "overscroll-behavior-inline",
    "overscroll-behavior-x",
    "overscroll-behavior-y",
    "padding-bottom",
    "padding-left",
    "padding-right",
    "padding-top",
    "page",
    "position",
    "position-anchor",
    "position-area",
    "print-color-adjust",
    "reading-order",
    "right",
    "ruby-align",
    "ruby-position",
    "scroll-margin-block-end",
    "scroll-margin-block-start",
    "scroll-margin-bottom",
    "scroll-margin-inline-end",
    "scroll-margin-inline-start",
    "scroll-margin-left",
    "scroll-margin-right",
    "scroll-margin-top",
    "scroll-padding-block-end",
    "scroll-padding-block-start",
    "scroll-padding-bottom",
    "scroll-padding-inline-end",
    "scroll-padding-inline-start",
    "scroll-padding-left",
    "scroll-padding-right",
    "scroll-padding-top",
    "text-rendering",
    "text-spacing-trim",
    "text-transform",
    "top",
    "trigger-scope",
    "user-select",
    "vertical-align",
    "visibility",
    "width",
    "will-change",
    "word-spacing",
    "x",
    "y",
    "z-index",
    "zoom",
];

const LABELS: [(&str, &str, &str); 80] = include!("capability-labels.in");

pub(crate) const LOCATION: &str = "M480-480q33 0 56.5-23.5T560-560q0-33-23.5-56.5T480-640q-33 0-56.5 23.5T400-560q0 33 23.5 56.5T480-480Zm0 294q122-112 181-203.5T720-552q0-109-69.5-178.5T480-800q-101 0-170.5 69.5T240-552q0 71 59 162.5T480-186Zm0 106Q319-217 239.5-334.5T160-552q0-150 96.5-239T480-880q127 0 223.5 89T800-552q0 100-79.5 217.5T480-80Zm0-480Z";
const PRECISE: &str = "M440-42v-80q-125-14-214.5-103.5T122-440H42v-80h80q14-125 103.5-214.5T440-838v-80h80v80q125 14 214.5 103.5T838-520h80v80h-80q-14 125-103.5 214.5T520-122v80h-80Zm40-158q116 0 198-82t82-198q0-116-82-198t-198-82q-116 0-198 82t-82 198q0 116 82 198t198 82Zm0-120q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47Z";

pub fn is_capability(element: &Element) -> bool {
    !element.svg && element.tag == "geolocation"
}

pub fn allows(longhand: &str) -> bool {
    ALLOWED.binary_search(&longhand).is_ok()
}

fn is_precise(element: &Element) -> bool {
    element
        .attr("accuracymode")
        .is_some_and(|mode| mode.eq_ignore_ascii_case("precise"))
}

pub fn label(element: &Element, language: &str) -> &'static str {
    let precise = is_precise(element);
    let language = language.to_ascii_lowercase();
    let primary = language.split('-').next().unwrap_or_default();
    let found = [language.as_str(), primary]
        .into_iter()
        .find_map(|tag| LABELS.iter().find(|(known, _, _)| *known == tag));
    match (found, precise) {
        (Some((_, _, text)), true) => text,
        (Some((_, text, _)), false) => text,
        (None, true) => "Use precise location",
        (None, false) => "Use location",
    }
}

fn luminance(color: Rgba) -> f32 {
    let linear = |channel: f32| {
        if channel <= 0.040_45 {
            channel / 12.92
        } else {
            ((channel + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b)
}

pub fn contrast(a: Rgba, b: Rgba) -> f32 {
    let [light, dark] = {
        let (x, y) = (luminance(a), luminance(b));
        [x.max(y), x.min(y)]
    };
    (light + 0.05) / (dark + 0.05)
}

fn background(style: &ComputedStyle) -> Rgba {
    style.background_color.resolve(style.color)
}

pub fn is_border_distinct(style: &ComputedStyle) -> bool {
    let colors = style.border_color.map(|color| color.resolve(style.color));
    let back = background(style);
    (0..4).all(|side| {
        !matches!(
            style.border_style[side],
            BorderStyle::None | BorderStyle::Hidden
        ) && style.border_width[side] > 0.0
    }) && colors.iter().all(|color| color.a >= 1.0)
        && colors
            .iter()
            .all(|&color| contrast(color, back) >= CONTRAST)
}

pub fn serialize_width(style: &ComputedStyle, is_min: bool) -> Option<String> {
    let calc = |inner: String| format!("calc-size(fit-content, {inner})");
    if is_min {
        return Some(calc(style.min_width.map_or_else(
            || "1 * size".to_owned(),
            |min| format!("clamp(1 * size, {}, 3 * size)", min.css()),
        )));
    }
    if is_border_distinct(style) {
        return Some(style.max_width.map_or_else(|| "none".to_owned(), Len::css));
    }
    Some(calc(style.max_width.map_or_else(
        || "3 * size".to_owned(),
        |max| format!("min(3 * size, {})", max.css()),
    )))
}

pub fn width_bounds(style: &ComputedStyle, fit: f32, basis: f32) -> [f32; 2] {
    let high = fit * LENGTH[1];
    let low = style
        .min_width
        .map_or(fit, |min| min.resolve(basis).clamp(fit, high.max(fit)));
    let max = if is_border_distinct(style) {
        style.max_width.map(|max| max.resolve(basis))
    } else {
        Some(
            style
                .max_width
                .map_or(high, |max| max.resolve(basis).min(high)),
        )
    };
    [low, max.unwrap_or(f32::INFINITY)]
}

fn bounded(value: Option<Len>, low: Option<f32>, high: Option<f32>) -> Len {
    let Some(value) = value else {
        return Len::px(low.or(high).unwrap_or_default());
    };
    if let Some(px) = value.fixed() {
        let capped = high.map_or(px, |high| px.min(high));
        return Len::calc(low.map_or(capped, |low| capped.max(low)));
    }
    match (low, high) {
        (Some(low), Some(high)) => Len::clamp_of(Len::px(low), value, Len::px(high)),
        (Some(low), None) => Len::max_of(Len::px(low), value),
        (None, high) => Len::min_of(Len::px(high.unwrap_or_default()), value),
    }
}

fn is_auto(style: &ComputedStyle, name: &str, value: Option<Len>) -> bool {
    value.is_none() && style.content_size(name).is_none()
}

fn is_set(len: Len) -> bool {
    len.expr != 0 || len.px != 0.0 || len.pct != 0.0
}

fn clear_content_size(style: &mut ComputedStyle, name: &str) {
    if let Some(slot) = crate::style::SIZES.iter().position(|known| *known == name) {
        style.content_size[slot] = None;
    }
}

fn radius(corner: [Len; 2]) -> [Len; 2] {
    [
        bound_radius(corner[0], RADIUS[0]),
        bound_radius(corner[1], RADIUS[1]),
    ]
}

fn bound_radius(value: Len, percent: f32) -> Len {
    let bound = Len {
        px: 0.0,
        pct: percent,
        expr: 0,
    };
    if value.expr == 0 && value.px == 0.0 {
        return Len {
            pct: value.pct.min(percent),
            ..Len::ZERO
        };
    }
    Len::min_of(bound, value)
}

pub fn adjust(style: &mut ComputedStyle, initial: &ComputedStyle) {
    let size = style.font_size;
    let paint = Rc::make_mut(&mut style.paint);
    paint.outline_offset = paint.outline_offset.max(0.0).trunc();
    if paint.shadows.iter().any(|shadow| shadow.inset) {
        paint.shadows.clear();
    }
    if style.font_weight <= MINIMUM_WEIGHT {
        style.font_weight = MINIMUM_WEIGHT;
    }
    if let Some(Some(angle)) = style.oblique
        && angle != ITALIC_ANGLE
    {
        style.oblique = None;
        style.italic = false;
    }
    if style.word_spacing > WORD_SPACING * size {
        style.word_spacing = WORD_SPACING * size;
    } else if style.word_spacing < 0.0 {
        style.word_spacing = 0.0;
    }
    style.letter_spacing = style
        .letter_spacing
        .clamp(LETTER_SPACING[0] * size, LETTER_SPACING[1] * size);
    let min_height = (!is_auto(style, "min-height", style.min_height))
        .then_some(style.min_height)
        .flatten();
    style.min_height = Some(bounded(
        min_height,
        Some(size * LENGTH[0]),
        Some(size * LENGTH[1]),
    ));
    clear_content_size(style, "min-height");
    let max_height = (!is_auto(style, "max-height", style.max_height))
        .then_some(style.max_height)
        .flatten();
    style.max_height = Some(bounded(max_height, None, Some(size * LENGTH[1])));
    clear_content_size(style, "max-height");
    for name in ["min-width", "max-width"] {
        if style.content_size(name).is_some() {
            clear_content_size(style, name);
            if name == "min-width" {
                style.min_width = None;
            } else {
                style.max_width = None;
            }
        }
    }
    if is_border_distinct(style) {
        style.padding[1] = style.padding[3];
    } else if is_auto(style, "width", style.width) && is_set(style.padding[3]) {
        style.padding[3] = bounded(
            Some(style.padding[3]),
            None,
            Some(size * HORIZONTAL_PADDING),
        );
        style.padding[1] = style.padding[3];
        style.width = None;
        style.content_size[0] = Some(ContentSize::FitContent);
    } else {
        style.padding[1] = Len::ZERO;
        style.padding[3] = Len::ZERO;
    }
    if is_auto(style, "height", style.height) && is_set(style.padding[0]) {
        style.padding[0] = bounded(Some(style.padding[0]), None, Some(size * VERTICAL_PADDING));
        style.padding[2] = style.padding[0];
        style.content_size[1] = Some(ContentSize::FitContent);
    } else {
        style.padding[0] = Len::ZERO;
        style.padding[2] = Len::ZERO;
    }
    for width in &mut style.border_width {
        *width = width.min(size * BORDER_WIDTH);
    }
    let [first, ..] = style.border_radius;
    if style.border_radius.iter().any(|corner| *corner != first) || first[0] != first[1] {
        style.border_radius = style.border_radius.map(radius);
    }
    style.decoration = Decoration::NONE;
    if style.inert_value("cursor") != Some("not-allowed") {
        style.store_inert("cursor", Some("pointer".to_owned()));
    }
    for name in [
        "-webkit-text-stroke-width",
        "-webkit-text-fill-color",
        "-webkit-text-stroke-color",
        "writing-mode",
        "text-orientation",
        "text-combine-upright",
    ] {
        style.copy(name, initial);
    }
    style.settle_font();
}

pub fn icon(mut style: ComputedStyle, element: &Element) -> ComputedStyle {
    let size = style.font_size;
    let high = Some(size * ICON);
    let height = (!is_auto(&style, "height", style.height))
        .then_some(style.height)
        .flatten();
    style.height = Some(bounded(height, Some(0.0), high));
    style.width = style.height;
    let min_height = (!is_auto(&style, "min-height", style.min_height))
        .then_some(style.min_height)
        .flatten();
    style.min_height = Some(bounded(min_height, Some(0.0), high));
    style.min_width = style.min_height;
    for name in ["width", "height", "min-width", "min-height"] {
        clear_content_size(&mut style, name);
    }
    let [start, end] = if style.rtl { [1, 3] } else { [3, 1] };
    style.margin[start] = Some(Len::px(0.0));
    style.margin[end] = Some(bounded(
        style.margin[end],
        Some(0.0),
        Some(size * ICON_MARGIN),
    ));
    if style.display != Display::None {
        style.display = Display::Block;
    }
    let fill = match &style.svg.fill {
        SvgPaint::Color(color) => Some(color.resolve(style.color)),
        _ => None,
    };
    let path = if is_precise(element) {
        PRECISE
    } else {
        LOCATION
    };
    Rc::make_mut(&mut style.generated).content = Content::Items(Vec::new(), None);
    let paint = Rc::make_mut(&mut style.paint);
    let fill = fill.map_or_else(|| "none".to_owned(), |color| color.to_css());
    paint.images = vec![Image::Url(Rc::from(icon_url(
        path,
        &fill,
        style.svg.fill_rule,
    )))];
    paint.sizes = vec![Size::Explicit(
        Some(Len {
            pct: 100.0,
            ..Len::ZERO
        }),
        Some(Len {
            pct: 100.0,
            ..Len::ZERO
        }),
    )];
    paint.positions = vec![[Len::ZERO, Len::ZERO]];
    paint.repeats = vec![[NO_REPEAT; 2]];
    paint.origins = vec![BORDER_BOX];
    paint.clips = vec![BORDER_BOX];
    style
}

pub fn is_icon(href: &str) -> bool {
    let Some((_, rest)) = href.split_once("fill='") else {
        return false;
    };
    let Some((fill, rest)) = rest.split_once('\'') else {
        return false;
    };
    let fill = fill
        .replace("%20", " ")
        .replace("%23", "#")
        .replace("%3C", "<")
        .replace("%3E", ">")
        .replace("%25", "%");
    let rule = u8::from(rest.starts_with("%20fill-rule='evenodd'"));
    [PRECISE, LOCATION]
        .iter()
        .any(|path| icon_url(path, &fill, rule) == href)
}

pub(crate) fn icon_url(path: &str, fill: &str, rule: u8) -> String {
    let rule = if rule == 1 { "evenodd" } else { "nonzero" };
    let svg = format!(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 -960 960 960'><path fill='{fill}' fill-rule='{rule}' d='{path}'/></svg>"
    );
    let mut url = String::from("data:image/svg+xml,");
    for character in svg.chars() {
        match character {
            '<' => url.push_str("%3C"),
            '>' => url.push_str("%3E"),
            '#' => url.push_str("%23"),
            '%' => url.push_str("%25"),
            ' ' => url.push_str("%20"),
            _ => url.push(character),
        }
    }
    url
}

pub fn text(host: &ComputedStyle, initial: &ComputedStyle, text: &str) -> ComputedStyle {
    let mut style = ComputedStyle::inheriting(host, initial);
    for name in [
        "text-shadow",
        "text-emphasis-style",
        "text-emphasis-color",
        "text-emphasis-position",
        "-webkit-text-security",
        "hyphenate-character",
    ] {
        style.copy(name, initial);
    }
    style.display = Display::Flex;
    style.align_items = taffy::AlignItems::CENTER;
    style.font_family = Rc::from("sans-serif");
    style.declared_family = None;
    style.line_height = LineHeight::Normal;
    style.white_space = WhiteSpace {
        wrap: false,
        ..style.white_space
    };
    style.min_height = host.min_height;
    style.max_height = host.max_height;
    style.user_select = initial.user_select.max(1);
    Rc::make_mut(&mut style.generated).content =
        Content::Items(vec![Item::Text(Rc::from(text))], None);
    style.settle_font();
    style
}
