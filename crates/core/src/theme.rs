use crate::Core;
use crate::style::ComputedStyle;
use crate::tree::{LabeledInput, NodeId, Pseudo, State, Tree, is_pseudo};
use crate::values::Rgba;

const RADIUS: f32 = 2.5;
const SMALL: f32 = 5.0;
const DISABLED_ALPHA: f32 = 77.0 / 255.0;
const DISABLED_FILL_ALPHA: f32 = 153.0 / 255.0;
const LIGHTEN_ALPHA: f32 = 51.0 / 255.0;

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

impl Core {
    pub(crate) fn theme_changed(&mut self, id: NodeId) {
        let file = self.tree.pseudo(id, Pseudo::Before);
        for node in std::iter::once(id).chain(file) {
            if part(&self.tree, node).is_some() {
                self.changes.attributes.push(node);
            }
        }
    }

    pub fn theme(&self, id: NodeId, style: &ComputedStyle, size: [f32; 2]) -> Option<Look> {
        let part = part(&self.tree, id)?;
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
        let is_chooser = self.env.profile == crate::style::Profile::Ios
            && self.tree.element(host)?.labeled_input() == Some(LabeledInput::Temporal);
        let look = match part {
            Part::Bare => Look {
                part,
                fill: Rgba::TRANSPARENT,
                border: None,
                radius: 0.0,
            },
            Part::Field if is_chooser => Look {
                part,
                fill: style.background_color.resolve(style.color),
                border: Some(style.border_color[0].resolve(style.color)),
                radius: size[0].min(size[1]) / 2.0,
            },
            Part::Button if size[0] < SMALL || size[1] < SMALL => Look {
                part,
                fill: button(phase, style.dark).0,
                border: None,
                radius: 0.0,
            },
            Part::Button => {
                let (fill, border) = button(phase, style.dark);
                Look {
                    part,
                    fill,
                    border: Some(border),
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
                    radius: RADIUS,
                }
            }
        };
        Some(look)
    }
}
