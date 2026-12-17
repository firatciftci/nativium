use crate::Core;
use crate::layout::Frame;
use crate::style::Profile;
use crate::tree::{Kind, NodeId, State};
use crate::values::Rgba;

const BLINK_RADIUS: f32 = 3.0;
const WEBKIT_INFLATE: f32 = 2.0;
const WEBKIT_PAINT_THRESHOLD: f32 = 0.3;

#[derive(Debug, Clone, PartialEq)]
pub struct TapHighlight {
    pub color: Rgba,
    pub rects: Vec<Frame>,
    pub radii: [f32; 8],
    pub stroke: f32,
}

impl Core {
    pub fn tap_highlight(&mut self, target: NodeId) -> Option<TapHighlight> {
        self.update();
        self.tree.get(target)?;
        match self.env().profile {
            Profile::Android => self.blink_tap_highlight(target),
            Profile::Ios => self.webkit_tap_highlight(target),
        }
    }

    fn blink_tap_highlight(&self, target: NodeId) -> Option<TapHighlight> {
        let mut node = target;
        while self.fragments(node).is_empty() {
            node = self.tree.flat_parent(node)?;
        }
        if self.is_editable_node(node) {
            return None;
        }
        let mut best = self.hand_cursor_ancestor(Some(node))?;
        while let Some(outer) = self.hand_cursor_ancestor(self.tree.flat_parent(best)) {
            best = outer;
        }
        self.tree.element(best)?;
        let color = self.tap_color(best)?;
        let scale = self.env().scale.max(1.0);
        let mut outline = self.placed_fragments(best);
        if !self.is_inline_box(best) {
            self.descendant_outlines(best, &mut outline);
        }
        let rects: Vec<Frame> = outline
            .into_iter()
            .map(|frame| snap(frame, scale))
            .collect();
        if rects.is_empty() {
            return None;
        }
        let rounded = rects.len() == 1 && !self.has_nested_inline_items(best);
        Some(TapHighlight {
            color,
            rects,
            radii: [if rounded { BLINK_RADIUS / scale } else { 0.0 }; 8],
            stroke: 0.0,
        })
    }

    fn webkit_tap_highlight(&self, target: NodeId) -> Option<TapHighlight> {
        let mut current = Some(target);
        let node = loop {
            let id = current?;
            if self.responds_to_clicks(id) {
                break id;
            }
            current = self.tree.flat_parent(id);
        };
        let element = self.tree.element(node)?;
        if element.state.has(State::FOCUS) {
            return None;
        }
        let color = self.tap_color(node)?;
        let quads = self.placed_fragments(node);
        if quads.is_empty() {
            return None;
        }
        let built_in = !element.svg
            && matches!(
                &*element.tag,
                "a" | "label"
                    | "summary"
                    | "button"
                    | "input"
                    | "select"
                    | "textarea"
                    | "fieldset"
                    | "output"
                    | "object"
            )
            || self.is_link(node);
        let env = self.env();
        let (width, height) = (env.width, env.height);
        let mut area = 0.0;
        let small = quads.iter().all(|quad| {
            area += quad.width * quad.height;
            quad.width <= width * WEBKIT_PAINT_THRESHOLD
                && quad.height <= height * WEBKIT_PAINT_THRESHOLD
        }) && area < width * height * WEBKIT_PAINT_THRESHOLD;
        if !built_in && !small {
            return None;
        }
        let mut radii = [0.0; 8];
        if !self.is_inline_box(node)
            && let (Some(style), Some(first)) = (self.style(node), quads.first())
        {
            radii = crate::ffi::corner_radii(style, first.width, first.height, |_| false);
        }
        Some(TapHighlight {
            color,
            rects: quads
                .into_iter()
                .map(|quad| Frame {
                    x: quad.x - WEBKIT_INFLATE,
                    y: quad.y - WEBKIT_INFLATE,
                    width: quad.width + 2.0 * WEBKIT_INFLATE,
                    height: quad.height + 2.0 * WEBKIT_INFLATE,
                })
                .collect(),
            radii: radii.map(|radius| radius + WEBKIT_INFLATE),
            stroke: 1.0,
        })
    }

    fn descendant_outlines(&self, id: NodeId, out: &mut Vec<Frame>) {
        let clips = self.style(id).is_some_and(|style| {
            style.overflow_x != taffy::style::Overflow::Visible
                || style.overflow_y != taffy::style::Overflow::Visible
        });
        if clips {
            return;
        }
        for child in self.tree.children(id) {
            if self.tree.element(child).is_none() {
                continue;
            }
            out.extend(self.placed_fragments(child));
            if !self.is_inline_box(child) {
                self.descendant_outlines(child, out);
            }
        }
    }

    fn tap_color(&self, id: NodeId) -> Option<Rgba> {
        let style = self.style(id)?;
        let css = style.inert_css("-webkit-tap-highlight-color")?;
        let color = crate::values::color(&css, style.color, false)?.resolve(style.color);
        (color.a > 0.0).then_some(color)
    }

    fn hand_cursor_ancestor(&self, mut current: Option<NodeId>) -> Option<NodeId> {
        while let Some(id) = current {
            if let Some(style) = self.style(id).filter(|_| !self.fragments(id).is_empty()) {
                let cursor = style.inert_css("cursor").unwrap_or_default();
                let keyword = cursor.rsplit(',').next().unwrap_or_default().trim();
                if keyword == "pointer" {
                    return Some(id);
                }
                if keyword != "auto" {
                    return None;
                }
                if self.is_link(id) && !self.is_editable_node(id) {
                    return Some(id);
                }
            }
            current = self.tree.flat_parent(id);
        }
        None
    }

    fn responds_to_clicks(&self, id: NodeId) -> bool {
        let Some(element) = self.tree.element(id) else {
            return false;
        };
        if element.state.has(State::CLICK_LISTENER) || self.is_editable_node(id) || self.is_link(id)
        {
            return true;
        }
        if element.svg || self.tree.is_disabled(id) {
            return false;
        }
        match &*element.tag {
            "button" | "select" | "textarea" | "summary" | "iframe" | "label" => true,
            "input" => !element
                .attr("type")
                .is_some_and(|kind| kind.eq_ignore_ascii_case("hidden")),
            _ => element.attr("tabindex").is_some(),
        }
    }

    fn is_link(&self, id: NodeId) -> bool {
        self.tree.element(id).is_some_and(|element| {
            matches!(&*element.tag, "a" | "area") && element.attr("href").is_some()
                || element.svg
                    && element.tag == "a"
                    && (element.attr("href").is_some() || element.attr("xlink:href").is_some())
                || !element.svg
                    && element.tag == "input"
                    && element
                        .attr("type")
                        .is_some_and(|kind| kind.eq_ignore_ascii_case("image"))
        })
    }

    fn is_editable_node(&self, id: NodeId) -> bool {
        let mut current = Some(id);
        while let Some(node) = current {
            if let Some(element) = self.tree.element(node) {
                if node == id && !element.svg {
                    let field = match &*element.tag {
                        "textarea" => true,
                        "input" => !element.attr("type").is_some_and(|kind| {
                            matches!(
                                kind.to_ascii_lowercase().as_str(),
                                "checkbox"
                                    | "radio"
                                    | "button"
                                    | "submit"
                                    | "reset"
                                    | "image"
                                    | "file"
                                    | "hidden"
                                    | "range"
                                    | "color"
                            )
                        }),
                        _ => false,
                    };
                    if field {
                        return element.attr("readonly").is_none() && !self.tree.is_disabled(node);
                    }
                }
                if let Some(value) = element.attr("contenteditable") {
                    if value.is_empty()
                        || value.eq_ignore_ascii_case("true")
                        || value.eq_ignore_ascii_case("plaintext-only")
                    {
                        return true;
                    }
                    if value.eq_ignore_ascii_case("false") {
                        return false;
                    }
                }
            }
            current = self.tree.composed_parent(node);
        }
        false
    }

    fn has_nested_inline_items(&self, id: NodeId) -> bool {
        self.is_inline_box(id)
            && self
                .tree
                .children(id)
                .filter(|&child| {
                    !matches!(self.tree.node(child).kind, Kind::Text(ref text) if text.is_empty())
                })
                .count()
                > 1
    }
}

fn snap(frame: Frame, scale: f32) -> Frame {
    let round = |value: f32| (value * scale).round() / scale;
    let (x, y) = (round(frame.x), round(frame.y));
    Frame {
        x,
        y,
        width: round(frame.x + frame.width) - x,
        height: round(frame.y + frame.height) - y,
    }
}
