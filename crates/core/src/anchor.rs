use crate::Core;
use crate::device;
use crate::layout::Frame;
use crate::style::{ComputedStyle, Display, Position};
use crate::tree::{HTML, Kind, NodeId};
use taffy::style::Overflow;

#[derive(Clone, Copy)]
pub struct Anchor {
    node: NodeId,
    offset: f32,
}

pub struct Pending {
    scroller: NodeId,
    suppressed: bool,
}

#[derive(Clone, Copy, PartialEq)]
enum Walk {
    Skip,
    Constrain,
    Continue,
    Return,
}

pub fn disables(previous: &ComputedStyle, next: &ComputedStyle) -> bool {
    previous.position != next.position
        || previous.inset != next.inset
        || previous.width != next.width
        || previous.height != next.height
        || previous.min_width != next.min_width
        || previous.min_height != next.min_height
        || previous.max_width != next.max_width
        || previous.max_height != next.max_height
        || previous.margin != next.margin
        || previous.padding != next.padding
        || previous.paint.transform != next.paint.transform
        || previous.paint.translate != next.paint.translate
        || previous.paint.scale != next.paint.scale
        || previous.paint.rotate != next.paint.rotate
}

fn out_of_flow(position: Position) -> bool {
    matches!(position, Position::Absolute | Position::Fixed)
}

pub fn moves_out_of_flow(previous: &ComputedStyle, next: &ComputedStyle) -> bool {
    out_of_flow(previous.position) != out_of_flow(next.position)
}

impl Core {
    pub(crate) fn note_anchors(&mut self) -> Vec<Pending> {
        let scrollers: Vec<NodeId> = self.scroll.keys().copied().collect();
        let mut pending = Vec::new();
        for scroller in scrollers {
            let (_, y) = self.scroll_offset(scroller);
            let anchors = self
                .style(scroller)
                .is_some_and(|style| style.overflow_anchor);
            if y == 0.0 || !anchors || self.fragments(scroller).is_empty() {
                self.anchors.remove(&scroller);
                continue;
            }
            let held = self
                .anchors
                .get(&scroller)
                .is_some_and(|anchor| !self.fragments(anchor.node).is_empty());
            if !held {
                self.anchors.remove(&scroller);
                if let Some(node) = self.find_anchor(scroller)
                    && let Some(offset) = self.anchor_offset(node, scroller)
                {
                    self.anchors.insert(scroller, Anchor { node, offset });
                }
            }
            let Some(anchor) = self.anchors.get(&scroller).copied() else {
                continue;
            };
            let suppressed = std::iter::successors(Some(anchor.node), |&id| {
                (id != scroller)
                    .then(|| self.tree.node(id).parent)
                    .flatten()
            })
            .any(|id| self.anchor_disabled.contains(&id));
            pending.push(Pending {
                scroller,
                suppressed,
            });
        }
        pending
    }

    pub(crate) fn adjust_anchors(&mut self, pending: Vec<Pending>) {
        self.anchor_disabled.clear();
        for Pending {
            scroller,
            suppressed,
        } in pending
        {
            let Some(anchor) = self.anchors.get(&scroller).copied() else {
                continue;
            };
            let Some(offset) = self.anchor_offset(anchor.node, scroller) else {
                self.anchors.remove(&scroller);
                continue;
            };
            let scale = device::scale();
            let delta = ((device::snap(offset) - device::snap(anchor.offset)) * scale).round();
            if delta == 0.0 {
                continue;
            }
            if suppressed {
                self.anchors.remove(&scroller);
                continue;
            }
            let Some(node) = self.fragments(scroller).first().cloned() else {
                continue;
            };
            let [_, min_y, _, max_y] = self.scroll_range(&node);
            let (x, y) = self.scroll_offset(scroller);
            let next = (((y * scale).round() + delta) / scale).clamp(min_y, max_y.max(min_y));
            if next == y {
                continue;
            }
            self.placed.get_mut().clear();
            self.timing.anchored(scroller, next - y);
            if self.animation.has_timelines() || !self.pins.is_empty() {
                self.dirty = true;
            }
            self.scrolls = self.scrolls.wrapping_add(1);
            if x == 0.0 && next == 0.0 {
                self.scroll.remove(&scroller);
            } else {
                self.scroll.insert(scroller, (x, next));
            }
            self.anchored.retain(|&(id, _, _)| id != scroller);
            self.anchored.push((scroller, x, next));
        }
    }

    pub(crate) fn clamp_scrolls(&mut self) {
        let offsets: Vec<(NodeId, (f32, f32))> = self
            .scroll
            .iter()
            .map(|(&id, &offset)| (id, offset))
            .collect();
        for (scroller, (x, y)) in offsets {
            let Some(node) = self.fragments(scroller).first().cloned() else {
                continue;
            };
            let [min_x, min_y, max_x, max_y] = self.scroll_range(&node);
            let next_x = x.clamp(min_x, max_x.max(min_x));
            let next_y = y.clamp(min_y, max_y.max(min_y));
            if (next_x, next_y) == (x, y) {
                continue;
            }
            self.set_scroll(scroller, next_x, next_y);
            self.anchored.retain(|&(id, _, _)| id != scroller);
            self.anchored.push((scroller, next_x, next_y));
        }
    }

    pub(crate) fn take_anchored(&mut self) -> Vec<(NodeId, f32, f32)> {
        self.update();
        std::mem::take(&mut self.anchored)
    }

    fn find_anchor(&self, scroller: NodeId) -> Option<NodeId> {
        let visible = self.anchor_viewport(scroller)?;
        let mut found = None;
        if let Some(&focused) = self.focused.last()
            && self.is_editable_anchor(focused)
            && self.priority_viable(focused, scroller)
            && self.examine(focused, scroller, visible) != Walk::Skip
        {
            found = Some(focused);
            self.walk(focused, scroller, visible, &mut found);
            return found;
        }
        self.walk(scroller, scroller, visible, &mut found);
        found
    }

    fn is_editable_anchor(&self, id: NodeId) -> bool {
        self.tree.element(id).is_some_and(|element| {
            matches!(element.tag.as_str(), "input" | "textarea")
                || element
                    .attr("contenteditable")
                    .is_some_and(|value| !value.eq_ignore_ascii_case("false"))
        })
    }

    fn priority_viable(&self, id: NodeId, scroller: NodeId) -> bool {
        let mut current = Some(id);
        while let Some(node) = current {
            if node == scroller {
                return true;
            }
            let Some(style) = self.style(node) else {
                return false;
            };
            if !style.overflow_anchor || !self.moves_with(node, style, scroller) {
                return false;
            }
            current = self.tree.node(node).parent;
        }
        false
    }

    fn walk(
        &self,
        id: NodeId,
        scroller: NodeId,
        visible: Frame,
        found: &mut Option<NodeId>,
    ) -> Walk {
        let status = self.examine(id, scroller, visible);
        if matches!(status, Walk::Constrain | Walk::Return) {
            *found = Some(id);
        }
        if matches!(status, Walk::Return | Walk::Skip) {
            return status;
        }
        for child in self.tree.children(id) {
            let child_status = self.walk(child, scroller, visible, found);
            if matches!(child_status, Walk::Return | Walk::Constrain) {
                return child_status;
            }
        }
        status
    }

    fn examine(&self, id: NodeId, scroller: NodeId, visible: Frame) -> Walk {
        if id == scroller {
            return Walk::Continue;
        }
        let Some(node) = self.tree.get(id) else {
            return Walk::Skip;
        };
        let is_text = matches!(node.kind, Kind::Text(_));
        if !is_text && self.tree.element(id).is_none() {
            return Walk::Skip;
        }
        let Some(style) = self.style(if is_text {
            node.parent.unwrap_or(id)
        } else {
            id
        }) else {
            return Walk::Skip;
        };
        if !is_text {
            if style.display == Display::None {
                return Walk::Skip;
            }
            if !style.overflow_anchor {
                return Walk::Skip;
            }
            if style.display == Display::Contents {
                return Walk::Continue;
            }
            if self
                .tree
                .element(id)
                .is_some_and(|element| element.svg && element.tag != "svg")
            {
                return Walk::Skip;
            }
            if style.display == Display::Inline && !self.is_atomic(id) {
                return Walk::Continue;
            }
            if !self.moves_with(id, style, scroller) {
                return Walk::Skip;
            }
        }
        let Some(rect) = self.anchor_bounds(id, is_text, style) else {
            return Walk::Skip;
        };
        let occupies = rect.width > 0.0 && rect.height > 0.0;
        let intersects = rect.x < visible.x + visible.width
            && visible.x < rect.x + rect.width
            && rect.y < visible.y + visible.height
            && visible.y < rect.y + rect.height;
        if !occupies || !intersects {
            return Walk::Skip;
        }
        let contains = rect.x >= visible.x
            && rect.y >= visible.y
            && rect.x + rect.width <= visible.x + visible.width
            && rect.y + rect.height <= visible.y + visible.height;
        if contains {
            Walk::Return
        } else {
            Walk::Constrain
        }
    }

    fn is_atomic(&self, id: NodeId) -> bool {
        self.tree.element(id).is_some_and(|element| {
            matches!(
                element.tag.as_str(),
                "img"
                    | "video"
                    | "canvas"
                    | "iframe"
                    | "embed"
                    | "object"
                    | "input"
                    | "select"
                    | "textarea"
                    | "button"
                    | "meter"
                    | "progress"
                    | "svg"
            )
        })
    }

    fn moves_with(&self, id: NodeId, style: &ComputedStyle, scroller: NodeId) -> bool {
        match style.position {
            Position::Fixed | Position::Sticky => false,
            Position::Absolute => {
                let mut current = self.tree.node(id).parent;
                while let Some(node) = current {
                    let positioned = self.style(node).is_some_and(|style| {
                        style.position != Position::Static || style.paint.has_transform()
                    });
                    if node == scroller {
                        return node == HTML || positioned;
                    }
                    if positioned {
                        return true;
                    }
                    current = self.tree.node(node).parent;
                }
                false
            }
            _ => true,
        }
    }

    fn anchor_bounds(&self, id: NodeId, is_text: bool, style: &ComputedStyle) -> Option<Frame> {
        let start = *self.render_index.get(&id)?;
        let count = self.fragments(id).len();
        let mut bounds: Option<[f32; 4]> = None;
        for index in start..start + count {
            let Some(frame) = self.absolute(index, true) else {
                continue;
            };
            let mut bottom = frame.y + frame.height;
            if !is_text
                && style.overflow_x == Overflow::Visible
                && style.overflow_y == Overflow::Visible
            {
                bottom = bottom.max(frame.y + self.render[index].content[1]);
            }
            let next = [frame.x, frame.y, frame.x + frame.width, bottom];
            bounds = Some(match bounds {
                None => next,
                Some(old) => [
                    old[0].min(next[0]),
                    old[1].min(next[1]),
                    old[2].max(next[2]),
                    old[3].max(next[3]),
                ],
            });
        }
        bounds.map(|[left, top, right, bottom]| Frame {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
        })
    }

    fn anchor_viewport(&self, scroller: NodeId) -> Option<Frame> {
        let style = self.style(scroller)?;
        let node = self.fragments(scroller).first()?;
        let [width, height] = self.client_size(node);
        let origin = if scroller == HTML {
            [0.0, 0.0]
        } else {
            let index = *self.render_index.get(&scroller)?;
            let frame = self.absolute(index, true)?;
            [frame.x + style.border(3), frame.y + style.border(0)]
        };
        let padding = style.snap.padding;
        let inset = |side: usize, basis: f32| padding[side].map_or(0.0, |len| len.resolve(basis));
        let (top, right, bottom, left) = (
            inset(0, height),
            inset(1, width),
            inset(2, height),
            inset(3, width),
        );
        Some(Frame {
            x: origin[0] + left,
            y: origin[1] + top,
            width: (width - left - right).max(0.0),
            height: (height - top - bottom).max(0.0),
        })
    }

    fn anchor_offset(&self, node: NodeId, scroller: NodeId) -> Option<f32> {
        let is_text = matches!(self.tree.get(node)?.kind, Kind::Text(_));
        let style = self.style(if is_text {
            self.tree.node(node).parent?
        } else {
            node
        })?;
        let bounds = self.anchor_bounds(node, is_text, style)?;
        let visible = self.anchor_viewport(scroller)?;
        Some(bounds.y - visible.y)
    }
}
