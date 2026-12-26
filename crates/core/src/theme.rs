use crate::Core;
use crate::style::ComputedStyle;
use crate::tree::{Element, LabeledInput, NodeId, Pseudo, State, Tree, is_pseudo};
use crate::values::Rgba;

const RADIUS: f32 = 2.5;
const SMALL: f32 = 5.0;
const DISABLED_ALPHA: f32 = 77.0 / 255.0;
const DISABLED_FILL_ALPHA: f32 = 153.0 / 255.0;
const LIGHTEN_ALPHA: f32 = 51.0 / 255.0;
const TINT_LUMINANCE: f32 = 0.5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Native {
    Temporal = 1,
    Button,
    Submit,
    Switch,
    Field,
    Area,
    Search,
    Select,
    Toggle,
    Range,
    Color,
}

impl Native {
    pub fn of(element: &Element) -> Option<Self> {
        if element.svg {
            return None;
        }
        if element.tag == "button" {
            let is_submit = element.attr("type").is_some_and(|kind| {
                !["button", "reset"]
                    .iter()
                    .any(|other| kind.eq_ignore_ascii_case(other))
            });
            return Some(if is_submit {
                Self::Submit
            } else {
                Self::Button
            });
        }
        match element.labeled_input() {
            Some(LabeledInput::Temporal) => return Some(Self::Temporal),
            Some(LabeledInput::Submit) => return Some(Self::Submit),
            Some(LabeledInput::Button | LabeledInput::Reset) => return Some(Self::Button),
            Some(LabeledInput::File) => return None,
            None if element.is_switch() => return Some(Self::Switch),
            None => {}
        }
        match element.tag.as_str() {
            "textarea" => Some(Self::Area),
            "select" => element.is_menu_list().then_some(Self::Select),
            "input" => match element
                .attr("type")
                .unwrap_or("text")
                .to_ascii_lowercase()
                .as_str()
            {
                "checkbox" | "radio" => Some(Self::Toggle),
                "color" => Some(Self::Color),
                "hidden" | "image" => None,
                "range" => Some(Self::Range),
                "search" => Some(Self::Search),
                _ => Some(Self::Field),
            },
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Part {
    Bare,
    Button,
    Field,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Disabled,
    Hovered,
    Normal,
    Pressed,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look {
    pub part: Part,
    pub fill: Rgba,
    pub border: Option<Rgba>,
    pub ring: f32,
    pub radius: f32,
}

fn is_scroll_button(tree: &Tree, id: NodeId) -> bool {
    is_pseudo(id)
        && tree
            .element(id)
            .and_then(|element| Pseudo::of_tag(&element.tag))
            .is_some_and(Pseudo::is_button)
}

pub fn part(tree: &Tree, id: NodeId) -> Option<Part> {
    if is_scroll_button(tree, id) {
        return Some(Part::Button);
    }
    if is_pseudo(id) {
        let host = tree.originating(id);
        let is_file = tree
            .element(host)
            .is_some_and(|element| element.labeled_input() == Some(LabeledInput::File));
        return (is_file && tree.pseudo(host, Pseudo::Before) == Some(id)).then_some(Part::Button);
    }
    let element = tree.element(id)?;
    if element.svg {
        return None;
    }
    match element.tag.as_str() {
        "button" => Some(Part::Button),
        "textarea" => Some(Part::Field),
        "select" if element.is_menu_list() => Some(Part::Field),
        "input" => match element
            .attr("type")
            .unwrap_or("text")
            .to_ascii_lowercase()
            .as_str()
        {
            "submit" | "reset" | "button" | "color" => Some(Part::Button),
            "range" => Some(Part::Bare),
            "checkbox" | "radio" | "hidden" | "image" | "file" => None,
            _ => Some(Part::Field),
        },
        _ => None,
    }
}

pub fn is_styled(part: Part, style: &ComputedStyle) -> bool {
    style.author_box || part == Part::Field && !style.paint.shadows.is_empty()
}

fn gray(value: u8, alpha: f32) -> Rgba {
    Rgba {
        a: alpha,
        ..Rgba::rgb8(value, value, value)
    }
}

fn over(top: Rgba, bottom: Rgba) -> Rgba {
    let a = top.a + bottom.a * (1.0 - top.a);
    if a <= 0.0 {
        return Rgba::TRANSPARENT;
    }
    let mix = |front: f32, back: f32| (front * top.a + back * bottom.a * (1.0 - top.a)) / a;
    Rgba {
        r: mix(top.r, bottom.r),
        g: mix(top.g, bottom.g),
        b: mix(top.b, bottom.b),
        a,
        modern: None,
    }
}

fn lighten(dark: bool) -> Rgba {
    if dark {
        gray(0x3b, LIGHTEN_ALPHA)
    } else {
        gray(0xa9, LIGHTEN_ALPHA)
    }
}

fn button(phase: Phase, dark: bool) -> (Rgba, Rgba) {
    match (phase, dark) {
        (Phase::Disabled, false) => (
            over(gray(0xef, DISABLED_ALPHA), lighten(false)),
            gray(0x76, DISABLED_ALPHA),
        ),
        (Phase::Disabled, true) => (gray(0x36, 1.0), gray(0x36, 1.0)),
        (Phase::Hovered, false) => (gray(0xe5, 1.0), gray(0x4f, 1.0)),
        (Phase::Hovered, true) => (gray(0x7b, 1.0), gray(0x7b, 1.0)),
        (Phase::Normal, false) => (gray(0xef, 1.0), gray(0x76, 1.0)),
        (Phase::Normal, true) => (gray(0x6b, 1.0), gray(0x6b, 1.0)),
        (Phase::Pressed, false) => (gray(0xf5, 1.0), gray(0x8d, 1.0)),
        (Phase::Pressed, true) => (gray(0x61, 1.0), gray(0x61, 1.0)),
    }
}

fn field(phase: Phase, dark: bool) -> (Rgba, Rgba) {
    let background = match (phase, dark) {
        (Phase::Disabled, false) => over(gray(0xff, DISABLED_FILL_ALPHA), lighten(false)),
        (Phase::Disabled, true) => over(gray(0x3b, DISABLED_FILL_ALPHA), lighten(true)),
        (_, false) => gray(0xff, 1.0),
        (_, true) => gray(0x3b, 1.0),
    };
    let border = match (phase, dark) {
        (Phase::Disabled, false) => gray(0x76, DISABLED_ALPHA),
        (Phase::Disabled, true) => gray(0x62, 1.0),
        (Phase::Hovered, false) => gray(0x4f, 1.0),
        (Phase::Hovered, true) => gray(0xac, 1.0),
        (Phase::Normal, false) => gray(0x76, 1.0),
        (Phase::Normal, true) => gray(0x85, 1.0),
        (Phase::Pressed, false) => gray(0x8d, 1.0),
        (Phase::Pressed, true) => gray(0x6e, 1.0),
    };
    (background, border)
}

pub(crate) fn apple(name: &str, dark: bool) -> Rgba {
    crate::values::system_color(name, dark).unwrap_or(Rgba::TRANSPARENT)
}

pub(crate) fn tint(style: &ComputedStyle) -> Rgba {
    let Some(color) = style.accent_color else {
        return apple("-apple-system-blue", style.dark);
    };
    let color = color.resolve(style.color);
    if (crate::values::luminance(color) > TINT_LUMINANCE) == style.dark {
        color
    } else {
        crate::values::with_luminance(color, TINT_LUMINANCE)
    }
}

fn faded(color: Rgba, alpha: f32) -> Rgba {
    Rgba {
        a: color.a * alpha,
        ..color
    }
}

pub(crate) fn submit_text(style: &ComputedStyle, disabled: bool) -> Rgba {
    let is_light = style
        .accent_color
        .is_some_and(|color| crate::values::luminance(color.resolve(style.color)) > TINT_LUMINANCE);
    let (value, alpha) = if style.dark && is_light {
        (0, 0.3)
    } else {
        (255, 0.6)
    };
    gray(value, if disabled { alpha } else { 1.0 })
}

fn apple_button(native: Native, phase: Phase, style: &ComputedStyle, [w, h]: [f32; 2]) -> Look {
    let fill = if native == Native::Submit {
        tint(style)
    } else {
        apple("-apple-system-opaque-secondary-fill", style.dark)
    };
    let mode = crate::layout::writing::Mode::of(style);
    let is_large = (if mode.vertical() { w } else { h }) >= 45.0 * style.effective_zoom;
    let is_square = w < h * 1.5 && h < w * 1.5;
    Look {
        part: Part::Button,
        fill: faded(
            fill,
            match phase {
                Phase::Disabled => 0.4,
                Phase::Pressed => 0.75,
                Phase::Hovered | Phase::Normal => 1.0,
            },
        ),
        border: Some(apple("-apple-system-background", style.dark)),
        ring: style.effective_zoom,
        radius: w.min(h) * if is_large || is_square { 0.175 } else { 0.5 },
    }
}

fn apple_field(phase: Phase, style: &ComputedStyle) -> Look {
    let alpha = if phase == Phase::Disabled { 0.5 } else { 1.0 };
    let color = |name| faded(apple(name, style.dark), alpha);
    Look {
        part: Part::Field,
        fill: color("-apple-system-background"),
        border: Some(color("-apple-system-container-border")),
        ring: 0.5 * style.effective_zoom,
        radius: 5.0 * style.effective_zoom,
    }
}

fn apple_search(phase: Phase, style: &ComputedStyle, [w, h]: [f32; 2]) -> Look {
    let alpha = if phase == Phase::Disabled { 0.5 } else { 1.0 };
    let (length, breadth) = if crate::layout::writing::Mode::of(style).vertical() {
        (h, w)
    } else {
        (w, h)
    };
    let end = breadth / 2.0;
    let is_capsule = length >= end * 3.0 && (SEARCH_ICON + 0.55) * style.font_size >= end;
    Look {
        part: Part::Field,
        fill: faded(style.background_color.resolve(style.color), alpha),
        border: Some(faded(apple("-apple-system-background", style.dark), alpha)),
        ring: style.effective_zoom,
        radius: if is_capsule { end } else { w.min(h) * 0.15 },
    }
}

pub(crate) const SEARCH_ICON: f32 = 1.36;

impl Core {
    pub(crate) fn apple_native(&self, id: NodeId, style: &ComputedStyle) -> Option<Native> {
        if self.env.profile != crate::style::Profile::Ios || !style.appearance {
            return None;
        }
        self.tree.element(id).and_then(Native::of)
    }

    pub(crate) fn theme_changed(&mut self, id: NodeId) {
        let file = self.tree.pseudo(id, Pseudo::Before);
        for node in std::iter::once(id).chain(file) {
            if part(&self.tree, node).is_some() {
                self.changes.attributes.push(node);
            }
        }
    }

    pub fn theme(&self, id: NodeId, style: &ComputedStyle, size: [f32; 2]) -> Option<Look> {
        let native = self.apple_native(id, style);
        let is_radio = self
            .tree
            .element(id)
            .and_then(|element| element.attr("type"))
            .is_some_and(|kind| kind.eq_ignore_ascii_case("radio"));
        let part = match native {
            Some(Native::Range | Native::Switch | Native::Toggle) => Part::Bare,
            Some(Native::Color) => return None,
            _ => part(&self.tree, id)?,
        };
        if !style.appearance || part != Part::Bare && is_styled(part, style) {
            return None;
        }
        let own = is_scroll_button(&self.tree, id);
        let host = if own { id } else { self.tree.originating(id) };
        let state = self.tree.element(host)?.state;
        let is_disabled = if own {
            state.has(State::DISABLED)
        } else {
            self.tree.is_disabled(host)
        };
        let phase = if is_disabled {
            Phase::Disabled
        } else if state.has(State::ACTIVE) {
            Phase::Pressed
        } else if state.has(State::HOVER) {
            Phase::Hovered
        } else {
            Phase::Normal
        };
        let native = if self.env.profile == crate::style::Profile::Ios && !own && host != id {
            Some(Native::Button)
        } else {
            native
        };
        let ring = crate::device::line_width(1.0);
        let look = match part {
            Part::Bare => Look {
                part,
                fill: Rgba::TRANSPARENT,
                border: None,
                ring,
                radius: match native {
                    Some(Native::Toggle) if is_radio => size[0].min(size[1]) / 2.0,
                    Some(Native::Toggle) => size[0].min(size[1]) * 5.5 / 16.0,
                    _ => 0.0,
                },
            },
            Part::Field if native == Some(Native::Temporal) => Look {
                part,
                fill: style.background_color.resolve(style.color),
                border: Some(style.border_color[0].resolve(style.color)),
                ring,
                radius: size[0].min(size[1]) / 2.0,
            },
            Part::Field if native == Some(Native::Search) => apple_search(phase, style, size),
            Part::Field if native == Some(Native::Select) => {
                apple_button(Native::Select, phase, style, size)
            }
            Part::Field if native.is_some() => apple_field(phase, style),
            Part::Button if let Some(native) = native => apple_button(native, phase, style, size),
            Part::Button if size[0] < SMALL || size[1] < SMALL => Look {
                part,
                fill: button(phase, style.dark).0,
                border: None,
                ring,
                radius: 0.0,
            },
            Part::Button => {
                let (fill, border) = button(phase, style.dark);
                Look {
                    part,
                    fill,
                    border: Some(border),
                    ring,
                    radius: RADIUS,
                }
            }
            Part::Field => {
                let (background, border) = field(phase, style.dark);
                let has_background = style.background_color.resolve(style.color).a > 0.0;
                Look {
                    part,
                    fill: if has_background {
                        background
                    } else {
                        Rgba::TRANSPARENT
                    },
                    border: Some(border),
                    ring,
                    radius: RADIUS,
                }
            }
        };
        Some(look)
    }
}
