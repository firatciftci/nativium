use std::rc::Rc;

use crate::generated::{Content, Item};
use crate::paint::{Direction, Gradient, Image, Shadow, Shape, Size, Stop};
use crate::shape::ClipShape;
use crate::style::{BorderStyle, ComputedStyle, Display, Position, VerticalAlign};
use crate::theme::apple;
use crate::tree::{Element, Pseudo};
use crate::values::{self, ColorValue, Len, Rgba};

pub const TRACK_LENGTH: f32 = 129.0;
const APPLE_TRACK: f32 = 4.0;
const APPLE_THUMB: [f32; 2] = [24.0, 16.0];
const APPLE_SWATCH_GAP: f32 = 2.0;
const PROGRESS_FRAME: f64 = 125.0;
const PROGRESS_FRAMES: u32 = 20;
const APPLE_PROGRESS_FRAME: f64 = 1000.0 / 60.0;
const APPLE_PROGRESS_FRAMES: u32 = 120;

const THUMB: f32 = 16.0;
const TRACK: f32 = 8.0;
const APPLE_BAR: f32 = 8.0;
const RADIUS: f32 = 40.0;
const ICON: f32 = 16.0;
const NO_REPEAT: u8 = 3;
const BORDER_BOX: u8 = 0;
const PADDING_BOX: u8 = 1;
const CONTENT_BOX: u8 = 2;
const ALT_IMAGE: f32 = 18.0;
const POINTER_EVENTS_NONE: u8 = 1;
pub const BROKEN_IMAGE: &str = include_str!("broken-image.url");

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fallback {
    Replaced { framed: bool },
    Inline { icon: bool },
}

pub fn fallback(element: &Element, style: &ComputedStyle) -> Option<Fallback> {
    if !element.broken || element.svg || element.tag != "img" {
        return None;
    }
    let alt = element.attr("alt");
    let sized = match (style.width, style.height) {
        (Some(_), Some(_)) => true,
        (Some(_), None) | (None, Some(_)) => style.aspect_ratio.is_some() && !style.aspect_auto,
        (None, None) => false,
    };
    if sized && alt_of(element).is_none() {
        let small = [style.width, style.height]
            .into_iter()
            .flatten()
            .any(|length| length.pct == 0.0 && length.px < ALT_IMAGE);
        return Some(Fallback::Replaced { framed: !small });
    }
    let nothing =
        alt == Some("") || (alt.is_none() && element.attr("src").is_none_or(str::is_empty));
    Some(Fallback::Inline { icon: !nothing })
}

fn broken_icon(style: &mut ComputedStyle, end: bool, origin: u8, clip: u8) {
    let paint = Rc::make_mut(&mut style.paint);
    paint.images = vec![Image::Url(Rc::from(BROKEN_IMAGE))];
    paint.sizes = vec![Size::Explicit(Some(Len::px(ICON)), Some(Len::px(ICON)))];
    paint.positions = vec![[if end { pct(1.0) } else { Len::ZERO }, Len::ZERO]];
    paint.repeats = vec![[NO_REPEAT; 2]];
    paint.origins = vec![origin];
    paint.clips = vec![clip];
}

fn icon_box(facts: &Facts<'_>) -> ComputedStyle {
    let mut icon = part(facts, Display::InlineBlock);
    icon.width = Some(Len::px(ICON));
    icon.height = Some(Len::px(ICON));
    icon.vertical_align = VerticalAlign::Top;
    broken_icon(&mut icon, false, BORDER_BOX, BORDER_BOX);
    icon
}

fn alt_box(facts: &Facts<'_>, text: &str) -> ComputedStyle {
    let mut alt = part(facts, Display::Inline);
    Rc::make_mut(&mut alt.generated).content =
        Content::Items(vec![Item::Text(Rc::from(text))], None);
    alt
}

fn replaced_frame(facts: &Facts<'_>) -> ComputedStyle {
    let host = facts.style;
    let mut frame = part(facts, Display::Block);
    frame.width = host.width;
    frame.height = host.height;
    frame.max_width = host.max_width;
    frame.max_height = host.max_height;
    frame.box_sizing = taffy::BoxSizing::BorderBox;
    frame.overflow_x = taffy::Overflow::Hidden;
    frame.overflow_y = taffy::Overflow::Hidden;
    frame.pointer_events = POINTER_EVENTS_NONE;
    frame.text_decoration_line = 0;
    outline(&mut frame, 1.0, Rgba::rgb8(192, 192, 192));
    frame.padding = [Len::px(1.0); 4];
    broken_icon(&mut frame, host.rtl, CONTENT_BOX, PADDING_BOX);
    frame
}

fn alt_of(element: &Element) -> Option<&str> {
    element
        .attr("alt")
        .or_else(|| element.attr("title"))
        .filter(|text| !text.is_empty())
}

pub fn reset_fallback(element: &Element, style: &mut ComputedStyle) {
    if style.display == Display::Inline
        && matches!(fallback(element, style), Some(Fallback::Inline { .. }))
    {
        style.width = None;
        style.height = None;
        style.aspect_ratio = None;
        style.aspect_auto = false;
    }
}

fn broken_image(pseudo: Pseudo, facts: &Facts<'_>) -> Option<ComputedStyle> {
    match (fallback(facts.element, facts.style)?, pseudo) {
        (Fallback::Replaced { framed: true }, Pseudo::Before) => Some(replaced_frame(facts)),
        (Fallback::Inline { icon: true }, Pseudo::Before) => {
            let mut icon = icon_box(facts);
            if alt_of(facts.element).is_none() {
                icon.display = Display::Block;
            }
            Some(icon)
        }
        (Fallback::Inline { .. }, Pseudo::After) => {
            alt_of(facts.element).map(|text| alt_box(facts, text))
        }
        _ => None,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Widget {
    Range,
    Color,
    Image,
    Meter,
    Progress,
}

impl Widget {
    pub fn of(element: &Element) -> Option<Self> {
        if element.svg {
            return None;
        }
        match element.tag.as_str() {
            "img" => element.broken.then_some(Self::Image),
            "meter" => Some(Self::Meter),
            "progress" => Some(Self::Progress),
            "input" => match element.attr("type")?.to_ascii_lowercase().as_str() {
                "range" => Some(Self::Range),
                "color" => Some(Self::Color),
                "image" => Some(Self::Image),
                _ => None,
            },
            _ => None,
        }
    }

    pub fn reads(name: &str) -> bool {
        matches!(
            name,
            "value" | "min" | "max" | "step" | "low" | "high" | "optimum" | "alt" | "title" | "src"
        )
    }
}

pub struct Facts<'a> {
    pub element: &'a Element,
    pub style: &'a ComputedStyle,
    pub initial: &'a ComputedStyle,
    pub disabled: bool,
    pub frame: Option<u32>,
    pub apple: bool,
    pub reduced_motion: bool,
}

impl Facts<'_> {
    fn is_apple_gauge(&self) -> bool {
        self.apple && has_look(self.style, true)
    }
}

fn has_look(style: &ComputedStyle, apple: bool) -> bool {
    style.appearance && !(apple && style.author_box)
}

pub fn number(text: Option<&str>) -> Option<f64> {
    let text = text?;
    let body = text.strip_prefix('-').unwrap_or(text);
    let (mantissa, exponent) = match body.find(['e', 'E']) {
        Some(at) => (&body[..at], Some(&body[at + 1..])),
        None => (body, None),
    };
    let digits = |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
    let is_mantissa = match mantissa.split_once('.') {
        Some((whole, fraction)) => digits(fraction) && (whole.is_empty() || digits(whole)),
        None => digits(mantissa),
    };
    let is_exponent = exponent
        .is_none_or(|exponent| digits(exponent.strip_prefix(['+', '-']).unwrap_or(exponent)));
    if !is_mantissa || !is_exponent {
        return None;
    }
    text.parse::<f64>().ok().filter(|value| value.is_finite())
}

pub fn range_fraction(element: &Element) -> f64 {
    let min = number(element.attr("min")).unwrap_or(0.0);
    let max = number(element.attr("max")).unwrap_or(100.0).max(min);
    let step = element.attr("step");
    let step = if step.is_some_and(|step| step.eq_ignore_ascii_case("any")) {
        None
    } else {
        Some(number(step).filter(|step| *step > 0.0).unwrap_or(1.0))
    };
    let value = number(element.attr("value"))
        .unwrap_or(min + (max - min) / 2.0)
        .clamp(min, max);
    let value = match step {
        Some(step) => {
            let rounded = min + ((value - min) / step).round() * step;
            if rounded > max {
                rounded - step
            } else {
                rounded
            }
        }
        None => value,
    };
    if max > min {
        ((value - min) / (max - min)).clamp(0.0, 1.0)
    } else {
        0.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Region {
    Optimum,
    Suboptimum,
    EvenLessGood,
}

pub fn meter(element: &Element) -> (f64, Region) {
    let read = |name: &str, fallback: f64| number(element.attr(name)).unwrap_or(fallback);
    let min = read("min", 0.0);
    let max = read("max", 1.0).max(min);
    let low = read("low", min).clamp(min, max);
    let high = read("high", max).clamp(low, max);
    let value = read("value", 0.0).clamp(min, max);
    let optimum = read("optimum", (min + max) / 2.0).clamp(min, max);
    let region = if optimum < low {
        if value <= low {
            Region::Optimum
        } else if value <= high {
            Region::Suboptimum
        } else {
            Region::EvenLessGood
        }
    } else if high < optimum {
        if high <= value {
            Region::Optimum
        } else if low <= value {
            Region::Suboptimum
        } else {
            Region::EvenLessGood
        }
    } else if low <= value && value <= high {
        Region::Optimum
    } else {
        Region::Suboptimum
    };
    let ratio = if max > min {
        (value - min) / (max - min)
    } else {
        0.0
    };
    (ratio, region)
}

pub fn progress_position(element: &Element) -> Option<f64> {
    element.attr("value")?;
    let max = number(element.attr("max"))
        .filter(|max| *max > 0.0)
        .unwrap_or(1.0);
    let value = number(element.attr("value")).unwrap_or(0.0).clamp(0.0, max);
    Some(value / max)
}

fn spins(element: &Element, style: &ComputedStyle, apple: bool) -> bool {
    Widget::of(element) == Some(Widget::Progress)
        && has_look(style, apple)
        && element.attr("value").is_none()
}

pub fn alt_text(element: &Element) -> Option<&str> {
    if element.natural.is_some() {
        return None;
    }
    let text = element
        .attr("alt")
        .or_else(|| element.attr("title"))
        .or_else(|| element.attr("value"))
        .unwrap_or("Submit");
    (!text.is_empty()).then_some(text)
}

fn hex(value: u32) -> Rgba {
    Rgba::rgb8((value >> 16) as u8, (value >> 8) as u8, value as u8)
}

fn gray(value: u8, alpha: f32) -> Rgba {
    Rgba {
        a: alpha,
        ..Rgba::rgb8(value, value, value)
    }
}

fn scheme(dark: bool, light: Rgba, night: Rgba) -> Rgba {
    if dark { night } else { light }
}

struct Theme {
    fill: Rgba,
    border: Rgba,
    slider: Rgba,
    accent: Rgba,
}

impl Theme {
    fn of(style: &ComputedStyle, disabled: bool) -> Self {
        let dark = style.dark;
        let accent = style.accent_color.map(|color| color.resolve(style.color));
        if disabled {
            return Self {
                fill: scheme(dark, gray(239, 0.3), hex(0x36_36_36)),
                border: scheme(dark, gray(118, 0.3), hex(0x62_62_62)),
                slider: scheme(dark, hex(0xcb_cb_cb), hex(0x75_75_75)),
                accent: scheme(dark, gray(118, 0.3), hex(0x75_75_75)),
            };
        }
        let fallback = scheme(dark, hex(0x00_75_ff), hex(0x99_c8_ff));
        Self {
            fill: scheme(dark, hex(0xef_ef_ef), hex(0x3b_3b_3b)),
            border: scheme(dark, gray(118, 0.5), hex(0x85_85_85)),
            slider: accent.unwrap_or(fallback),
            accent: accent.unwrap_or(fallback),
        }
    }
}

fn stops(colors: &[(u32, Option<f32>)]) -> Image {
    Image::Gradient(Rc::new(Gradient {
        shape: Shape::Linear(Direction::Side(None, Some(true))),
        repeating: false,
        space: None,
        stops: colors
            .iter()
            .map(|&(color, at)| Stop {
                color: Some(ColorValue::Rgba(hex(color))),
                position: at.map(|pct| Len {
                    px: 0.0,
                    pct,
                    expr: 0,
                }),
            })
            .collect(),
    }))
}

fn solid(color: Rgba) -> Image {
    let stop = Stop {
        color: Some(ColorValue::Rgba(color)),
        position: None,
    };
    Image::Gradient(Rc::new(Gradient {
        shape: Shape::Linear(Direction::Side(None, Some(true))),
        repeating: false,
        space: None,
        stops: vec![stop, stop],
    }))
}

struct Layer {
    image: Image,
    width: Len,
    end: bool,
    origin: u8,
    clip: u8,
}

fn layers(style: &mut ComputedStyle, list: Vec<Layer>) {
    let paint = Rc::make_mut(&mut style.paint);
    let full = Len {
        px: 0.0,
        pct: 100.0,
        expr: 0,
    };
    paint.images = list.iter().map(|layer| layer.image.clone()).collect();
    paint.sizes = list
        .iter()
        .map(|layer| Size::Explicit(Some(layer.width), Some(full)))
        .collect();
    paint.positions = list
        .iter()
        .map(|layer| [if layer.end { full } else { Len::ZERO }, Len::ZERO])
        .collect();
    paint.repeats = vec![[NO_REPEAT; 2]; list.len()];
    paint.origins = list.iter().map(|layer| layer.origin).collect();
    paint.clips = list.iter().map(|layer| layer.clip).collect();
}

fn part(facts: &Facts<'_>, display: Display) -> ComputedStyle {
    let mut style = ComputedStyle::inheriting(facts.style, facts.initial);
    style.display = display;
    Rc::make_mut(&mut style.generated).content = Content::Items(Vec::new(), None);
    style
}

fn outline(style: &mut ComputedStyle, width: f32, color: Rgba) {
    style.border_width = [width; 4];
    style.border_style = [BorderStyle::Solid; 4];
    style.border_color = [ColorValue::Rgba(color); 4];
}

fn round(style: &mut ComputedStyle, radius: f32) {
    style.border_radius = [[Len::px(radius); 2]; 4];
}

fn pct(value: f64) -> Len {
    Len {
        px: 0.0,
        pct: (value * 100.0) as f32,
        expr: 0,
    }
}

fn centered_bar(style: &mut ComputedStyle) {
    style.position = Position::Relative;
    style.inset[0] = Some(Len {
        px: 0.0,
        pct: 25.0,
        expr: 0,
    });
    style.height = Some(Len {
        px: 0.0,
        pct: 50.0,
        expr: 0,
    });
    style.box_sizing = taffy::BoxSizing::BorderBox;
}

pub fn style(widget: Widget, pseudo: Pseudo, facts: &Facts<'_>) -> Option<ComputedStyle> {
    match (widget, pseudo) {
        (Widget::Meter, Pseudo::Before | Pseudo::After) if facts.is_apple_gauge() => {
            apple_meter(facts, pseudo == Pseudo::After)
        }
        (Widget::Progress, Pseudo::Before) if facts.is_apple_gauge() => {
            Some(apple_progress_track(facts))
        }
        (Widget::Progress, Pseudo::After) if facts.is_apple_gauge() => apple_progress_fill(facts),
        (Widget::Range, Pseudo::Before) if facts.apple => Some(apple_range_track(facts)),
        (Widget::Range, Pseudo::After) if facts.apple => Some(apple_range_thumb(facts)),
        (Widget::Color, Pseudo::Before) if facts.apple => Some(apple_swatch(facts)),
        (Widget::Range, Pseudo::Before) => Some(range_track(facts)),
        (Widget::Range, Pseudo::After) => Some(range_thumb(facts)),
        (Widget::Color, Pseudo::Before) => Some(swatch(facts)),
        (Widget::Image, _) if facts.element.tag == "img" => broken_image(pseudo, facts),
        (Widget::Image, Pseudo::Before) => alt_text(facts.element).map(|_| icon_box(facts)),
        (Widget::Image, Pseudo::After) => alt_text(facts.element).map(|text| alt_box(facts, text)),
        (Widget::Meter, Pseudo::Before) => Some(meter_bar(facts)),
        (Widget::Progress, Pseudo::Before) => Some(progress_bar(facts)),
        (Widget::Progress, Pseudo::After) => facts.frame.map(|frame| progress_pill(facts, frame)),
        _ => None,
    }
}

fn edges(style: &ComputedStyle, side: usize) -> f32 {
    style.padding[side].px + style.border(side)
}

fn range_track(facts: &Facts<'_>) -> ComputedStyle {
    let input = facts.style;
    let mut track = part(facts, Display::Block);
    let (start, end) = (edges(input, 3), edges(input, 1));
    track.height = Some(Len::px(TRACK));
    track.box_sizing = taffy::BoxSizing::BorderBox;
    track.margin = [
        Some(Len::px((THUMB - TRACK) / 2.0)),
        Some(Len::px(1.0 - end)),
        Some(Len::ZERO),
        Some(Len::px(1.0 - start)),
    ];
    if !input.appearance {
        return track;
    }
    let theme = Theme::of(input, facts.disabled);
    let fraction = range_fraction(facts.element) as f32;
    let extra = THUMB - 2.0 + start + end;
    let reach = TRACK / 2.0 - 1.0;
    let width = Len {
        pct: fraction * 100.0,
        px: if input.rtl {
            (1.0 - fraction) * extra - reach - start
        } else {
            start + reach - fraction * extra
        },
        expr: 0,
    };
    outline(&mut track, 1.0, theme.border);
    round(&mut track, RADIUS);
    track.background_color = ColorValue::Rgba(theme.fill);
    layers(
        &mut track,
        vec![Layer {
            image: solid(theme.slider),
            width,
            end: input.rtl,
            origin: BORDER_BOX,
            clip: BORDER_BOX,
        }],
    );
    track
}

fn range_thumb(facts: &Facts<'_>) -> ComputedStyle {
    let input = facts.style;
    let theme = Theme::of(input, facts.disabled);
    let mut thumb = part(facts, Display::Block);
    let fraction = range_fraction(facts.element) as f32;
    let offset = if input.rtl { 1.0 - fraction } else { fraction };
    let side = THUMB - 1.0;
    thumb.width = Some(Len::px(side));
    thumb.height = Some(Len::px(side));
    thumb.align_self = Some(taffy::AlignItems::START);
    thumb.margin = [
        Some(Len::px(0.5 - (THUMB + TRACK) / 2.0)),
        Some(Len::ZERO),
        Some(Len::px(0.5)),
        Some(Len {
            pct: offset * 100.0,
            px: 0.5 - offset * THUMB,
            expr: 0,
        }),
    ];
    round(&mut thumb, RADIUS);
    thumb.background_color = ColorValue::Rgba(theme.slider);
    thumb
}

fn apple_range_track(facts: &Facts<'_>) -> ComputedStyle {
    let input = facts.style;
    let zoom = input.effective_zoom;
    let mut track = part(facts, Display::Block);
    let height = (APPLE_TRACK + 2.0) * zoom;
    track.height = Some(Len::px(height));
    track.box_sizing = taffy::BoxSizing::BorderBox;
    track.margin = [
        Some(Len::px((APPLE_THUMB[1] * zoom - height) / 2.0)),
        Some(Len::px(-edges(input, 1))),
        Some(Len::ZERO),
        Some(Len::px(-edges(input, 3))),
    ];
    if !input.appearance {
        return track;
    }
    let shown = |color: Rgba| Rgba {
        a: color.a * if facts.disabled { 0.4 } else { 1.0 },
        ..color
    };
    outline(
        &mut track,
        zoom,
        shown(apple("-apple-system-background", input.dark)),
    );
    round(&mut track, height / 2.0);
    track.background_color =
        ColorValue::Rgba(shown(apple("-apple-system-opaque-fill", input.dark)));
    layers(
        &mut track,
        vec![Layer {
            image: solid(shown(crate::theme::tint(input))),
            width: pct(range_fraction(facts.element)),
            end: input.rtl,
            origin: PADDING_BOX,
            clip: PADDING_BOX,
        }],
    );
    track
}

fn apple_range_thumb(facts: &Facts<'_>) -> ComputedStyle {
    let input = facts.style;
    let zoom = input.effective_zoom;
    let [width, height] = APPLE_THUMB.map(|side| side * zoom);
    let mut thumb = part(facts, Display::Block);
    let fraction = range_fraction(facts.element) as f32;
    let offset = if input.rtl { 1.0 - fraction } else { fraction };
    thumb.width = Some(Len::px(width));
    thumb.height = Some(Len::px(height));
    thumb.align_self = Some(taffy::AlignItems::START);
    thumb.margin = [
        Some(Len::px(-(height + (APPLE_TRACK + 2.0) * zoom) / 2.0)),
        Some(Len::ZERO),
        Some(Len::ZERO),
        Some(px_pct(-offset * width, offset * 100.0)),
    ];
    round(&mut thumb, height / 2.0);
    thumb.background_color = ColorValue::Rgba(Rgba::rgb8(255, 255, 255));
    Rc::make_mut(&mut thumb.paint).shadows = vec![Shadow {
        x: 0.0,
        y: 0.0,
        blur: 2.0 * zoom,
        spread: 0.0,
        color: ColorValue::Rgba(gray(0, 0.24)),
        inset: false,
    }];
    thumb
}

fn picked_color(element: &Element) -> Rgba {
    element
        .attr("value")
        .and_then(|value| values::color(value.trim(), Rgba::rgb8(0, 0, 0), false))
        .map_or(Rgba::rgb8(0, 0, 0), |color| match color {
            ColorValue::Rgba(rgba) => Rgba { a: 1.0, ..rgba },
            ColorValue::Current => Rgba::rgb8(0, 0, 0),
        })
}

fn apple_swatch(facts: &Facts<'_>) -> ComputedStyle {
    let mut swatch = part(facts, Display::Block);
    swatch.flex_grow = 1.0;
    swatch.flex_basis = Some(Len::ZERO);
    swatch.min_width = Some(Len::ZERO);
    swatch.margin = [Some(Len::px(APPLE_SWATCH_GAP * facts.style.effective_zoom)); 4];
    swatch.border_radius = facts.style.border_radius;
    swatch.background_color = ColorValue::Rgba(picked_color(facts.element));
    swatch
}

fn swatch(facts: &Facts<'_>) -> ComputedStyle {
    let mut swatch = part(facts, Display::Block);
    let color = picked_color(facts.element);
    swatch.flex_grow = 1.0;
    swatch.flex_basis = Some(Len::ZERO);
    swatch.min_width = Some(Len::ZERO);
    swatch.margin = [
        Some(Len::px(4.0)),
        Some(Len::px(2.0)),
        Some(Len::px(4.0)),
        Some(Len::px(2.0)),
    ];
    outline(&mut swatch, 1.0, hex(0x77_77_77));
    swatch.background_color = ColorValue::Rgba(color);
    swatch
}

fn px_pct(px: f32, pct: f32) -> Len {
    Len { px, pct, expr: 0 }
}

fn apple_meter(facts: &Facts<'_>, is_value: bool) -> Option<ComputedStyle> {
    let host = facts.style;
    let (ratio, region) = meter(facts.element);
    let mut pill = part(facts, Display::Block);
    pill.position = Position::Relative;
    pill.margin[1] = Some(Len::px(1.0));
    pill.margin[3] = Some(Len::px(1.0));
    pill.height = Some(px_pct(-2.0, 100.0));
    round(&mut pill, 9999.0);
    if !is_value {
        pill.inset[0] = Some(Len::px(1.0));
        pill.background_color = ColorValue::Rgba(apple("-apple-system-opaque-fill", host.dark));
        return Some(pill);
    }
    let missing = 1.0 - ratio as f32;
    let shift = if host.rtl { missing } else { -missing };
    let color = match region {
        Region::Optimum => "-apple-system-green",
        Region::Suboptimum => "-apple-system-yellow",
        Region::EvenLessGood => "-apple-system-red",
    };
    pill.inset[0] = Some(px_pct(3.0, -100.0));
    pill.inset[3] = Some(px_pct(-2.0 * shift, 100.0 * shift));
    pill.background_color = ColorValue::Rgba(apple(color, host.dark));
    let side = |by: f32| px_pct(0.0, 100.0 * by);
    Rc::make_mut(&mut pill.svg).clip_shape = Some(Rc::new(ClipShape {
        shape: Some(crate::shape::Shape::Inset {
            sides: [Len::ZERO, side(shift), Len::ZERO, side(-shift)],
            radii: pill.border_radius,
        }),
        reference: 0,
    }));
    (ratio > 0.0).then_some(pill)
}

fn apple_progress_track(facts: &Facts<'_>) -> ComputedStyle {
    let dark = facts.style.dark;
    let mut track = part(facts, Display::Block);
    track.position = Position::Relative;
    track.inset[0] = Some(px_pct(-APPLE_BAR / 2.0 - 1.0, 50.0));
    track.height = Some(Len::px(APPLE_BAR));
    outline(&mut track, 1.0, apple("-apple-system-background", dark));
    round(&mut track, APPLE_BAR / 2.0 + 1.0);
    track.background_color = ColorValue::Rgba(apple("-apple-system-opaque-fill", dark));
    track
}

fn apple_progress_fill(facts: &Facts<'_>) -> Option<ComputedStyle> {
    let host = facts.style;
    let color = crate::theme::tint(host);
    let (start, size, alpha) = match (facts.frame, progress_position(facts.element)) {
        (Some(frame), _) => {
            let half = APPLE_PROGRESS_FRAMES / 2;
            let step = frame.min(APPLE_PROGRESS_FRAMES - frame) as f32 / half as f32;
            if facts.reduced_motion {
                (0.0, 1.0, 0.3 + 0.3 * step)
            } else {
                (0.75 * step, 0.25, 1.0)
            }
        }
        (None, Some(position)) if position > 0.0 => (0.0, position as f32, 1.0),
        _ => return None,
    };
    let mut fill = part(facts, Display::Block);
    fill.position = Position::Relative;
    fill.inset[0] = Some(px_pct(-APPLE_BAR * 1.5 - 2.0, 50.0));
    fill.height = Some(Len::px(APPLE_BAR));
    fill.width = Some(px_pct(-2.0 * size, 100.0 * size));
    let side = if host.rtl { 1 } else { 3 };
    fill.margin[side] = Some(px_pct(1.0 - 2.0 * start, 100.0 * start));
    fill.margin[4 - side] = Some(Len::ZERO);
    round(&mut fill, APPLE_BAR / 2.0);
    fill.background_color = ColorValue::Rgba(Rgba {
        a: color.a * alpha,
        ..color
    });
    Some(fill)
}

fn meter_bar(facts: &Facts<'_>) -> ComputedStyle {
    let host = facts.style;
    let mut bar = part(facts, Display::Block);
    centered_bar(&mut bar);
    let (ratio, region) = meter(facts.element);
    let dark = host.dark;
    if has_look(host, facts.apple) {
        let value = match region {
            Region::Optimum => scheme(dark, hex(0x10_7c_10), hex(0x74_b3_74)),
            Region::Suboptimum => scheme(dark, hex(0xff_b9_00), hex(0xf2_c8_12)),
            Region::EvenLessGood => scheme(dark, hex(0xd8_3b_01), hex(0xe9_8f_6d)),
        };
        outline(&mut bar, 1.0, scheme(dark, gray(118, 0.3), hex(0x85_85_85)));
        round(&mut bar, 20.0);
        bar.background_color = ColorValue::Rgba(scheme(dark, hex(0xef_ef_ef), hex(0x3b_3b_3b)));
        layers(
            &mut bar,
            vec![
                Layer {
                    image: solid(value),
                    width: pct(ratio),
                    end: host.rtl,
                    origin: PADDING_BOX,
                    clip: PADDING_BOX,
                },
                Layer {
                    image: Image::None,
                    width: Len::ZERO,
                    end: false,
                    origin: PADDING_BOX,
                    clip: BORDER_BOX,
                },
            ],
        );
        return bar;
    }
    let value = match region {
        Region::Optimum => [0xaa_dd_77, 0xcc_ee_aa, 0x77_aa_33],
        Region::Suboptimum => [0xff_ee_77, 0xff_ff_cc, 0xdd_bb_33],
        Region::EvenLessGood => [0xff_77_77, 0xff_cc_cc, 0xdd_44_44],
    };
    let ramp = |[edge, light, middle]: [u32; 3]| {
        stops(&[
            (edge, None),
            (light, Some(20.0)),
            (middle, Some(45.0)),
            (middle, Some(55.0)),
            (edge, None),
        ])
    };
    layers(
        &mut bar,
        vec![
            Layer {
                image: ramp(value),
                width: pct(ratio),
                end: host.rtl,
                origin: PADDING_BOX,
                clip: BORDER_BOX,
            },
            Layer {
                image: ramp([0xdd_dd_dd, 0xee_ee_ee, 0xcc_cc_cc]),
                width: pct(1.0),
                end: false,
                origin: PADDING_BOX,
                clip: BORDER_BOX,
            },
        ],
    );
    bar
}

fn progress_bar(facts: &Facts<'_>) -> ComputedStyle {
    let host = facts.style;
    let mut bar = part(facts, Display::Block);
    let position = progress_position(facts.element);
    if !has_look(host, facts.apple) {
        bar.height = Some(pct(1.0));
        bar.box_sizing = taffy::BoxSizing::BorderBox;
        bar.background_color = ColorValue::Rgba(Rgba::rgb8(128, 128, 128));
        if let Some(position) = position {
            layers(
                &mut bar,
                vec![Layer {
                    image: solid(Rgba::rgb8(0, 128, 0)),
                    width: pct(position),
                    end: host.rtl,
                    origin: PADDING_BOX,
                    clip: BORDER_BOX,
                }],
            );
        }
        return bar;
    }
    let theme = Theme::of(host, false);
    centered_bar(&mut bar);
    outline(&mut bar, 1.0, theme.border);
    round(&mut bar, RADIUS);
    bar.background_color = ColorValue::Rgba(theme.fill);
    if let Some(position) = position.filter(|position| *position > 0.0) {
        layers(
            &mut bar,
            vec![Layer {
                image: solid(theme.accent),
                width: pct(position),
                end: host.rtl,
                origin: BORDER_BOX,
                clip: BORDER_BOX,
            }],
        );
    }
    bar
}

fn pill_offset(frame: u32) -> f32 {
    let frame = frame % PROGRESS_FRAMES;
    let half = PROGRESS_FRAMES / 2;
    let step = if frame < half {
        frame
    } else {
        PROGRESS_FRAMES - frame
    };
    step as f32 / half as f32
}

fn progress_pill(facts: &Facts<'_>, frame: u32) -> ComputedStyle {
    let host = facts.style;
    let theme = Theme::of(host, false);
    let mut pill = part(facts, Display::Block);
    pill.position = Position::Relative;
    pill.inset[0] = Some(Len {
        px: 0.0,
        pct: -25.0,
        expr: 0,
    });
    pill.width = Some(Len {
        px: 0.0,
        pct: 100.0 / 5.0,
        expr: 0,
    });
    pill.height = Some(Len {
        px: 0.0,
        pct: 50.0,
        expr: 0,
    });
    let start = if host.rtl { 1 } else { 3 };
    pill.margin[start] = Some(Len {
        px: 0.0,
        pct: pill_offset(frame) * 80.0,
        expr: 0,
    });
    pill.margin[4 - start] = Some(Len::ZERO);
    round(&mut pill, RADIUS);
    pill.background_color = ColorValue::Rgba(theme.accent);
    pill
}

impl crate::Core {
    pub(crate) fn widget_pseudo(
        &mut self,
        id: crate::tree::NodeId,
        widget: Widget,
        pseudo: Pseudo,
        initial: &ComputedStyle,
    ) -> Option<ComputedStyle> {
        let apple = self.env.profile == crate::style::Profile::Ios;
        let frame = if widget == Widget::Progress && pseudo == Pseudo::After {
            let element = self.tree.element(id)?;
            let style = self.styles[id].as_deref()?;
            if spins(element, style, apple) {
                let now = self.animation.time();
                let entry = self.spinners.entry(id).or_insert((now, 0));
                entry.1 = frame_at(now - entry.0, apple);
                Some(entry.1)
            } else {
                self.spinners.remove(&id);
                None
            }
        } else {
            None
        };
        let facts = Facts {
            element: self.tree.element(id)?,
            style: self.styles[id].as_deref()?,
            initial,
            disabled: self.tree.is_disabled(id),
            frame,
            apple,
            reduced_motion: self.env.reduced_motion,
        };
        style(widget, pseudo, &facts)
    }

    pub(crate) fn spin(&mut self) -> bool {
        if self.spinners.is_empty() {
            return false;
        }
        let now = self.animation.time();
        let apple = self.env.profile == crate::style::Profile::Ios;
        let tree = &self.tree;
        let styles = &self.styles;
        let mut stepped = Vec::new();
        self.spinners.retain(|&id, &mut (start, frame)| {
            let is_spinning = tree.is_attached(id)
                && tree.element(id).is_some_and(|element| {
                    styles
                        .get(id)
                        .and_then(Option::as_ref)
                        .is_some_and(|style| {
                            style.display != Display::None && spins(element, style, apple)
                        })
                });
            if is_spinning && frame_at(now - start, apple) != frame {
                stepped.push(id);
            }
            is_spinning
        });
        for &id in &stepped {
            self.invalidate(id, crate::RESTYLE_SELF);
            self.dirty = true;
        }
        !stepped.is_empty()
    }
}

fn frame_at(elapsed: f64, apple: bool) -> u32 {
    let (frame, frames) = if apple {
        (APPLE_PROGRESS_FRAME, APPLE_PROGRESS_FRAMES)
    } else {
        (PROGRESS_FRAME, PROGRESS_FRAMES)
    };
    ((elapsed.max(0.0) / frame).floor() as u64 % u64::from(frames)) as u32
}

pub fn size(widget: Widget, node: &mut taffy::Style) {
    match widget {
        Widget::Range => {
            node.display = taffy::Display::Flex;
            node.flex_direction = taffy::FlexDirection::Column;
            node.justify_content = taffy::JustifyContent::CENTER;
            node.align_items = taffy::AlignItems::STRETCH;
            node.direction = taffy::Direction::Ltr;
        }
        Widget::Color => {
            node.display = taffy::Display::Flex;
            node.flex_direction = taffy::FlexDirection::Row;
            node.align_items = taffy::AlignItems::STRETCH;
        }
        Widget::Image | Widget::Meter | Widget::Progress => {}
    }
}

pub fn baseline(
    widget: Widget,
    height: f32,
    inner_top: f32,
    inner_bottom: f32,
    apple: bool,
) -> Option<f32> {
    let content = height - inner_top - inner_bottom;
    match widget {
        Widget::Range => Some(height),
        Widget::Color => Some(inner_top + content - if apple { APPLE_SWATCH_GAP } else { 4.0 }),
        Widget::Image | Widget::Meter | Widget::Progress => None,
    }
}
