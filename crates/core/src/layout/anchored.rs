use super::{Layout, LayoutState, is_out_of_flow};
use crate::anchored::{
    self, ANCHORS_VALID, DefaultAnchor, Directions, Fallback, NO_OVERFLOW, Placement, Scope,
    TryOrder,
};
use crate::style::ComputedStyle;
use crate::tree::{HTML, NodeId};
use crate::values::{AnchorFn, AnchorSide, Len};
use std::collections::HashMap;
use taffy::compute::{OofBoxLayout, layout_oof_box};
use taffy::style::{AlignItems, AlignmentSafety, Dimension, LengthPercentageAuto, Overflow};
use taffy::tree::{AxisStaticEdge, AxisStaticPosition, OofCandidate};
use taffy::{Direction, Point, Size};

#[derive(Default)]
pub struct Index {
    pass: u32,
    names: HashMap<String, Vec<NodeId>>,
    order: HashMap<NodeId, u32>,
    parents: HashMap<usize, usize>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Anchored {
    pub inset: [f32; 4],
    pub min: [Option<f32>; 2],
    pub max: [Option<f32>; 2],
    pub hidden: bool,
    pub anchor: Option<NodeId>,
    pub option: Option<usize>,
    pub placement: Option<Placement>,
    pub follows: [bool; 2],
    pub container: Option<NodeId>,
    pub shift: [f32; 2],
    pub bounds: [[f32; 4]; 2],
    pub fits: bool,
    pub checks: bool,
}

#[derive(Clone, Copy)]
enum Mode {
    Inset(usize),
    Size(bool),
}

struct Choice {
    index: Option<usize>,
    placement: Placement,
}

struct Attempt {
    layout: OofBoxLayout,
    fits: bool,
    imcb: [f32; 2],
    record: Anchored,
}

fn round_unit(value: f32) -> f32 {
    (value * 64.0).round() / 64.0
}

fn auto_or(value: Option<f32>) -> LengthPercentageAuto {
    value.map_or_else(LengthPercentageAuto::auto, LengthPercentageAuto::length)
}

impl LayoutState {
    pub fn anchored(&self, id: NodeId) -> Option<&Anchored> {
        self.anchored.get(&id)
    }

    pub(super) fn forget_anchoring(&mut self, start: usize) {
        if self.anchored.is_empty() && self.last_try.is_empty() && self.implicit_anchors.is_empty()
        {
            return;
        }
        for index in start..self.dead.len() {
            let id = self.dead[index];
            self.anchored.remove(&id);
            self.last_try.remove(&id);
            self.implicit_anchors.remove(&id);
        }
        let dead = &self.dead[start..];
        self.implicit_anchors
            .retain(|_, anchor| !dead.contains(anchor));
        self.anchor_index.pass = u32::MAX;
    }

    pub fn anchored_all(&self) -> impl Iterator<Item = (NodeId, &Anchored)> + '_ {
        self.anchored.iter().map(|(&id, anchored)| (id, anchored))
    }

    pub fn set_implicit_anchor(&mut self, element: NodeId, anchor: Option<NodeId>) -> bool {
        let changed = match anchor {
            Some(anchor) => self.implicit_anchors.insert(element, anchor) != Some(anchor),
            None => self.implicit_anchors.remove(&element).is_some(),
        };
        if changed {
            self.anchor_index.pass = u32::MAX;
        }
        changed
    }
}

impl Layout<'_> {
    fn ensure_index(&mut self) {
        if self.state.anchor_index.pass == self.state.pass {
            return;
        }
        let mut index = Index {
            pass: self.state.pass,
            ..Index::default()
        };
        let mut stack = vec![HTML];
        let mut count = 0;
        while let Some(id) = stack.pop() {
            index.order.insert(id, count);
            count += 1;
            if let Some(style) = self.style(id) {
                for name in &style.anchoring.names {
                    index.names.entry(name.clone()).or_default().push(id);
                }
            }
            let children: Vec<NodeId> = self.tree.children(id).collect();
            stack.extend(children.into_iter().rev());
            for pseudo in crate::tree::Pseudo::ALL {
                if let Some(child) = self.tree.pseudo(id, pseudo) {
                    index.order.entry(child).or_insert(count);
                    if let Some(style) = self.style(child) {
                        for name in &style.anchoring.names {
                            index.names.entry(name.clone()).or_default().push(child);
                        }
                    }
                }
            }
        }
        let mut stack: Vec<usize> = self.state.root.into_iter().collect();
        while let Some(parent) = stack.pop() {
            for &child in &self.state.boxes[parent].children {
                index.parents.insert(child, parent);
                stack.push(child);
            }
        }
        self.state.anchor_index = index;
    }

    fn order_key(&self, id: NodeId) -> (usize, u32) {
        let mut current = Some(id);
        while let Some(node) = current {
            if let Some(layer) = self.state.top_layer.iter().position(|&open| open == node) {
                return (
                    layer + 1,
                    self.state.anchor_index.order.get(&id).copied().unwrap_or(0),
                );
            }
            current = self.tree.flat_parent(node);
        }
        (
            0,
            self.state.anchor_index.order.get(&id).copied().unwrap_or(0),
        )
    }

    fn scrollable_area(
        &self,
        b: usize,
        cb: usize,
        offset: Point<f32>,
        size: Size<f32>,
    ) -> Size<f32> {
        let container = &self.state.boxes[cb];
        let scrolls = container.element.is_none()
            || container.style.overflow.x.is_scroll_container()
            || container.style.overflow.y.is_scroll_container();
        if !scrolls || self.state.boxes[b].style.position == taffy::style::Position::Fixed {
            return size;
        }
        let mut end = [f32::NEG_INFINITY; 2];
        for &child in &container.children {
            let node = &self.state.boxes[child];
            if self.is_oof_box(child) {
                continue;
            }
            let layout = &node.layout;
            end[0] = end[0].max(layout.location.x + layout.size.width + layout.margin.right);
            end[1] = end[1].max(layout.location.y + layout.size.height + layout.margin.bottom);
        }
        let padding = container.layout.padding;
        Size {
            width: size.width.max(end[0] + padding.right - offset.x),
            height: size.height.max(end[1] + padding.bottom - offset.y),
        }
    }

    fn scroll_shift(&self, b: usize, cb: usize, anchor: NodeId) -> [f32; 2] {
        let container = self.state.boxes[cb].element;
        let fixed = self.state.boxes[b].style.position == taffy::style::Position::Fixed;
        let mut shift = [0.0, 0.0];
        let mut current = self.tree.flat_parent(anchor);
        while let Some(ancestor) = current {
            if Some(ancestor) == container || ancestor == HTML && !fixed {
                break;
            }
            if let Some(&(x, y)) = self.state.scrolled.get(&ancestor) {
                shift = [shift[0] + x, shift[1] + y];
            }
            current = self.tree.flat_parent(ancestor);
        }
        shift
    }

    pub(super) fn prune_anchored(&mut self) {
        if self.state.anchored.is_empty() {
            return;
        }
        let keep: Vec<NodeId> = self
            .state
            .anchored
            .keys()
            .copied()
            .filter(|&id| {
                self.style(id)
                    .is_some_and(|style| is_out_of_flow(style) && anchored::uses_anchors(style))
            })
            .collect();
        if keep.len() != self.state.anchored.len() {
            self.state.anchored.retain(|id, _| keep.contains(id));
        }
    }

    fn is_oof_box(&self, b: usize) -> bool {
        matches!(
            self.state.boxes[b].style.position,
            taffy::style::Position::Absolute | taffy::style::Position::Fixed
        )
    }

    fn transformed(&self, b: usize, rect: [f32; 4]) -> [f32; 4] {
        let Some(style) = self.state.boxes[b]
            .element
            .and_then(|element| self.style(element))
        else {
            return rect;
        };
        if !style.paint.has_transform() {
            return rect;
        }
        let size = self.state.boxes[b].layout.size;
        let motion = self.anchor_motion(b, style);
        let matrix =
            crate::paint::full_matrix(&style.paint, [size.width, size.height], motion.as_ref());
        let [a, b2, c, d, e, f] = crate::paint::affine(&matrix);
        let corners = [
            (rect[0], rect[1]),
            (rect[0] + rect[2], rect[1]),
            (rect[0], rect[1] + rect[3]),
            (rect[0] + rect[2], rect[1] + rect[3]),
        ];
        let mut bounds = [
            f32::INFINITY,
            f32::INFINITY,
            f32::NEG_INFINITY,
            f32::NEG_INFINITY,
        ];
        for (x, y) in corners {
            let px = a * x + c * y + e;
            let py = b2 * x + d * y + f;
            bounds[0] = bounds[0].min(px);
            bounds[1] = bounds[1].min(py);
            bounds[2] = bounds[2].max(px);
            bounds[3] = bounds[3].max(py);
        }
        let floor = |value: f32| (value * 64.0).floor() / 64.0;
        let ceil = |value: f32| (value * 64.0).ceil() / 64.0;
        let [left, top] = [floor(bounds[0]), floor(bounds[1])];
        [left, top, ceil(bounds[2]) - left, ceil(bounds[3]) - top]
    }

    fn anchor_motion(&self, b: usize, style: &ComputedStyle) -> Option<crate::paint::Matrix> {
        let path = style.paint.offset_path.as_ref()?;
        let node = &self.state.boxes[b];
        let parent = if self.is_oof_box(b) {
            node.laid_in
        } else {
            *self.state.anchor_index.parents.get(&b)?
        };
        let outer = self.state.boxes.get(parent)?;
        let outer_style = outer.element.and_then(|element| self.style(element))?;
        let border: [f32; 4] = std::array::from_fn(|side| outer_style.border(side));
        let (width, height, padding) = match self.state.oof_area {
            Some((cb, area)) if cb == parent => (
                area.width + border[1] + border[3],
                area.height + border[0] + border[2],
                std::array::from_fn(|side| super::used(outer_style.padding[side], area.width)),
            ),
            _ => {
                let padding = outer.layout.padding;
                (
                    outer.layout.size.width,
                    outer.layout.size.height,
                    [padding.top, padding.right, padding.bottom, padding.left],
                )
            }
        };
        let radii = crate::ffi::corner_radii(outer_style, width, height, |_| false);
        let url = match path {
            crate::motion_path::OffsetPath::Url(target, _) => node
                .element
                .and_then(|id| crate::motion_path::url_verbs(self.tree, id, target)),
            _ => None,
        };
        crate::motion_path::matrix(
            &style.paint,
            &crate::motion_path::Context {
                element: [node.layout.location.x, node.layout.location.y],
                size: [node.layout.size.width, node.layout.size.height],
                container: [width, height],
                border,
                padding,
                radii: std::array::from_fn(|at| [radii[at * 2], radii[at * 2 + 1]]),
                url: url.unwrap_or_default(),
            },
        )
    }

    fn anchor_rect(&self, cb: usize, positioned: usize, anchor: NodeId) -> Option<[f32; 4]> {
        let mut b = self.state.box_of(anchor)?;
        let element = self.state.boxes[positioned].element?;
        let size = self.state.boxes[b].layout.size;
        let mut rect = [0.0, 0.0, size.width, size.height];
        loop {
            if b == positioned {
                return None;
            }
            rect = self.transformed(b, rect);
            let node = &self.state.boxes[b];
            rect[0] += node.layout.location.x;
            rect[1] += node.layout.location.y;
            let oof = self.is_oof_box(b);
            let parent = if oof {
                node.laid_in
            } else {
                *self.state.anchor_index.parents.get(&b)?
            };
            if parent >= self.state.boxes.len() {
                return None;
            }
            if parent == cb {
                if oof && b != positioned {
                    let other = node.element?;
                    if self.order_key(other) >= self.order_key(element) {
                        return None;
                    }
                }
                return Some(rect);
            }
            b = parent;
        }
    }

    fn in_scope(&self, anchor: NodeId, name: &str, positioned: NodeId) -> bool {
        let mut current = Some(anchor);
        while let Some(node) = current {
            if let Some(style) = self.style(node) {
                let scoped = match &style.anchoring.scope {
                    Scope::None => false,
                    Scope::All => true,
                    Scope::Names(names) => names.iter().any(|known| known == name),
                };
                if scoped {
                    let mut up = Some(positioned);
                    while let Some(ancestor) = up {
                        if ancestor == node {
                            return true;
                        }
                        up = self.tree.flat_parent(ancestor);
                    }
                    return false;
                }
            }
            current = self.tree.flat_parent(node);
        }
        true
    }

    fn find_anchor(&self, cb: usize, b: usize, name: &str) -> Option<(NodeId, [f32; 4])> {
        let element = self.state.boxes[b].element?;
        let list = self.state.anchor_index.names.get(name)?;
        list.iter().rev().find_map(|&candidate| {
            if !self.in_scope(candidate, name, element) {
                return None;
            }
            self.anchor_rect(cb, b, candidate)
                .map(|rect| (candidate, rect))
        })
    }

    fn default_anchor(
        &self,
        cb: usize,
        b: usize,
        placement: &Placement,
    ) -> Option<(NodeId, [f32; 4])> {
        let element = self.state.boxes[b].element?;
        match &placement.anchor {
            DefaultAnchor::None => None,
            DefaultAnchor::Name(name) => self.find_anchor(cb, b, name),
            DefaultAnchor::Auto | DefaultAnchor::Normal => {
                if matches!(placement.anchor, DefaultAnchor::Normal) && placement.area.is_none() {
                    return None;
                }
                let anchor = *self.state.implicit_anchors.get(&element)?;
                self.anchor_rect(cb, b, anchor).map(|rect| (anchor, rect))
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn layout_oof(
        &mut self,
        cb: usize,
        candidate: OofCandidate,
        area_size: Size<f32>,
        area_offset: Point<f32>,
        direction: Direction,
        overflow: Point<Overflow>,
        grid_owner: Option<taffy::NodeId>,
    ) -> OofBoxLayout {
        let b = usize::from(candidate.node);
        self.state.boxes[b].laid_in = cb;
        self.state.oof_area = Some((cb, area_size));
        let mut candidate = candidate;
        if self.state.boxes[b]
            .element
            .is_some_and(|element| self.state.top_layer.contains(&element))
        {
            candidate.static_position.y = AxisStaticPosition::from_edge(0.0, AxisStaticEdge::Start);
        }
        let style = self.state.boxes[b]
            .element
            .and_then(|element| self.style(element));
        let Some(style) = style.filter(|style| anchored::uses_anchors(style)) else {
            if let Some(element) = self.state.boxes[b].element {
                self.state.anchored.remove(&element);
            }
            return layout_oof_box(
                self,
                candidate,
                area_size,
                area_offset,
                direction,
                overflow,
                grid_owner,
                |_, _| {},
            );
        };
        self.ensure_index();
        let element = self.state.boxes[b].element.unwrap_or(HTML);
        let directions = Directions {
            rtl: direction.is_rtl(),
            self_rtl: style.rtl,
        };
        let base = Placement::of(style);
        let mut options = vec![Choice {
            index: None,
            placement: base.clone(),
        }];
        for (index, fallback) in style.anchoring.fallbacks.iter().enumerate() {
            let placement = match fallback {
                Fallback::Rule(rule, tactics) => {
                    let placement = match rule {
                        Some(_) => match style.anchoring.tries.get(index).cloned().flatten() {
                            Some(placement) => (*placement).clone(),
                            None => continue,
                        },
                        None => base.clone(),
                    };
                    anchored::apply_tactics(&placement, tactics)
                }
                Fallback::Area(area) => Placement {
                    area: Some(area.clone()),
                    ..base.clone()
                },
            };
            options.push(Choice {
                index: Some(index),
                placement,
            });
        }
        let original = self.state.boxes[b].item.take();
        let checks = options.len() > 1 || style.anchoring.visibility() & NO_OVERFLOW != 0;
        let last = self.state.last_try.get(&element).copied();
        let mut chosen: Option<(usize, [f32; 2])> = None;
        let mut fitting: Vec<(usize, [f32; 2])> = Vec::new();
        let mut current: Option<(usize, Attempt)> = None;
        if checks {
            let order = |options: &[Choice]| -> Vec<usize> {
                let mut list: Vec<usize> = (0..options.len()).collect();
                if let Some(last) = last
                    && let Some(position) = list.iter().position(|&i| options[i].index == last)
                {
                    let item = list.remove(position);
                    list.insert(0, item);
                }
                list
            };
            for (step, i) in order(&options).into_iter().enumerate() {
                let attempt = self.attempt(
                    cb,
                    b,
                    candidate,
                    &options[i].placement,
                    &directions,
                    area_size,
                    area_offset,
                    direction,
                    overflow,
                    &original,
                );
                let fits = attempt.fits;
                let imcb = attempt.imcb;
                current = Some((i, attempt));
                if fits {
                    if step == 0 && last.is_some() && options[i].index == last.flatten() {
                        chosen = Some((i, imcb));
                        break;
                    }
                    fitting.push((i, imcb));
                    if style.anchoring.order == TryOrder::Normal {
                        break;
                    }
                }
            }
            if chosen.is_none() {
                fitting.sort_by_key(|&(i, _)| i);
                chosen = match style.anchoring.order {
                    TryOrder::Normal => fitting.first().copied(),
                    order => {
                        let horizontal =
                            matches!(order, TryOrder::MostWidth | TryOrder::MostInlineSize);
                        let axis = usize::from(!horizontal);
                        let mut best: Option<(usize, [f32; 2])> = None;
                        for &(i, imcb) in &fitting {
                            if best.is_none_or(|(_, top)| imcb[axis] > top[axis]) {
                                best = Some((i, imcb));
                            }
                        }
                        best
                    }
                };
            }
        }
        let pick = chosen.map_or(0, |(i, _)| i);
        let attempt = match current {
            Some((i, attempt)) if i == pick => attempt,
            _ => self.attempt(
                cb,
                b,
                candidate,
                &options[pick].placement,
                &directions,
                area_size,
                area_offset,
                direction,
                overflow,
                &original,
            ),
        };
        self.state.boxes[b].item = original;
        let mut record = attempt.record;
        record.option = options[pick].index;
        record.checks = checks;
        record.placement = record.option.map(|_| options[pick].placement.clone());
        if checks && chosen.is_none() && style.anchoring.visibility() & NO_OVERFLOW != 0 {
            record.hidden = true;
        }
        if chosen.is_some() {
            self.state.last_try.insert(element, options[pick].index);
        }
        self.state.anchored.insert(element, record);
        attempt.layout
    }

    #[allow(clippy::too_many_arguments)]
    fn attempt(
        &mut self,
        cb: usize,
        b: usize,
        candidate: OofCandidate,
        placement: &Placement,
        directions: &Directions,
        area_size: Size<f32>,
        area_offset: Point<f32>,
        direction: Direction,
        overflow: Point<Overflow>,
        original: &Option<Box<taffy::Style>>,
    ) -> Attempt {
        let style = self.state.boxes[b]
            .element
            .and_then(|element| self.style(element));
        let mut shift = [0.0, 0.0];
        let default = self.default_anchor(cb, b, placement).map(|(anchor, rect)| {
            shift = self.scroll_shift(b, cb, anchor);
            (
                anchor,
                [rect[0] - shift[0], rect[1] - shift[1], rect[2], rect[3]],
            )
        });
        let area_size = match default {
            Some(_) => self.scrollable_area(b, cb, area_offset, area_size),
            None => area_size,
        };
        let origin = [area_offset.x, area_offset.y];
        let total = [area_size.width, area_size.height];
        let mut offset = origin;
        let mut size = total;
        let mut alignment = placement.align;
        let mut zero_auto = [false, false];
        let mut centered = [false, false];
        let mut defaulted = [false, false];
        let rtl = direction.is_rtl();
        let area = placement
            .area
            .as_ref()
            .map(|area| area.physical(directions));
        if let (Some(area), Some((_, rect))) = (area, default) {
            for (axis, span) in [(0, area.columns), (1, area.rows)] {
                let start = rect[axis] - offset[axis];
                let end = start + rect[axis + 2];
                let begin = match span.0 {
                    0 => start.min(0.0),
                    1 => start,
                    _ => end,
                };
                let finish = match span.1 {
                    2 => total[axis] - (total[axis] - end).min(0.0),
                    1 => end,
                    _ => start,
                };
                offset[axis] += begin;
                size[axis] = (finish - begin).max(0.0);
                zero_auto[axis] = true;
                if alignment[axis].is_none_or(|align| align == AlignItems::NORMAL) {
                    defaulted[axis] = true;
                    let flip = axis == 0 && rtl;
                    alignment[axis] = Some(match span {
                        (0, 2) => {
                            centered[axis] = true;
                            AlignItems::CENTER
                        }
                        (1, 1) => AlignItems::CENTER,
                        (0, _) if !flip => AlignItems::END,
                        (0, _) => AlignItems::START,
                        _ if flip => AlignItems::END,
                        _ => AlignItems::START,
                    });
                }
            }
        }
        for axis in 0..2 {
            if placement.center[axis] {
                alignment[axis] = Some(AlignItems::CENTER);
                if default.is_some() {
                    centered[axis] = true;
                    zero_auto[axis] = true;
                }
            }
        }
        let invalid = std::cell::Cell::new(placement.area.is_some() && default.is_none());
        let resolve = |len: Option<Len>, mode: Mode, basis: f32| -> Option<f32> {
            len?.resolve_anchored(basis, &mut |anchor| {
                let value = self.evaluate(
                    cb, b, placement, default, anchor, mode, offset, size, direction,
                );
                if value.is_none() {
                    invalid.set(true);
                }
                value
            })
        };
        let given: [Option<f32>; 4] = std::array::from_fn(|side| {
            let axis = usize::from(side % 2 == 0);
            resolve(placement.inset[side], Mode::Inset(side), size[axis]).map(round_unit)
        });
        let inset: [Option<f32>; 4] = std::array::from_fn(|side| {
            given[side].or_else(|| zero_auto[usize::from(side % 2 == 0)].then_some(0.0))
        });
        for axis in 0..2 {
            let [mut start_side, mut end_side] = if axis == 0 { [3, 1] } else { [0, 2] };
            if axis == 0 && rtl {
                std::mem::swap(&mut start_side, &mut end_side);
            }
            if !defaulted[axis] {
                continue;
            }
            let forced = match (given[start_side], given[end_side]) {
                (Some(_), None) => AlignItems::START,
                (None, Some(_)) => AlignItems::END,
                _ => continue,
            };
            centered[axis] = false;
            alignment[axis] = Some(forced.with_safety(AlignmentSafety::Unsafe));
        }
        let mut place_inset: [Option<f32>; 4] = std::array::from_fn(|side| {
            let axis = usize::from(side % 2 == 0);
            let edge = if side == 1 || side == 2 {
                origin[axis] + total[axis] - offset[axis] - size[axis]
            } else {
                offset[axis] - origin[axis]
            };
            inset[side].map(|value| value + edge)
        });
        for axis in 0..2 {
            let Some((_, rect)) = default.filter(|_| centered[axis]) else {
                continue;
            };
            let [start_side, end_side] = if axis == 0 { [3, 1] } else { [0, 2] };
            let low = place_inset[start_side].unwrap_or(0.0);
            let high = total[axis] - place_inset[end_side].unwrap_or(0.0);
            let center = rect[axis] + round_unit(rect[axis + 2] / 2.0) - origin[axis];
            let half = (center - low).min(high - center).max(0.0);
            place_inset[start_side] = Some(center - half);
            place_inset[end_side] = Some(total[axis] - center - half);
        }
        let margin: [Option<f32>; 4] = std::array::from_fn(|side| {
            resolve(placement.margin[side], Mode::Inset(side), size[0])
                .or_else(|| zero_auto[usize::from(side % 2 == 0)].then_some(0.0))
        });
        let sizes: [Option<f32>; 2] = std::array::from_fn(|axis| {
            resolve(placement.size[axis], Mode::Size(axis == 1), size[axis])
        });
        let min: [Option<f32>; 2] = std::array::from_fn(|axis| {
            resolve(placement.min[axis], Mode::Size(axis == 1), size[axis])
        });
        let max: [Option<f32>; 2] = std::array::from_fn(|axis| {
            resolve(placement.max[axis], Mode::Size(axis == 1), size[axis])
        });
        let base_style = original
            .as_deref()
            .cloned()
            .unwrap_or_else(|| (*self.state.boxes[b].style).clone());
        let mut item = base_style;
        item.inset = taffy::Rect {
            top: auto_or(place_inset[0]),
            right: auto_or(place_inset[1]),
            bottom: auto_or(place_inset[2]),
            left: auto_or(place_inset[3]),
        };
        item.margin = taffy::Rect {
            top: auto_or(margin[0]),
            right: auto_or(margin[1]),
            bottom: auto_or(margin[2]),
            left: auto_or(margin[3]),
        };
        let base = style.map(Placement::of);
        for axis in 0..2 {
            let celled = zero_auto[axis];
            let changed = |value: Option<Len>, base: Option<Option<Len>>| {
                value.is_some_and(|len| {
                    len.has_anchor() || (celled && (len.pct != 0.0 || len.expr != 0))
                }) || base != Some(value)
            };
            if changed(
                placement.size[axis],
                base.as_ref().map(|base| base.size[axis]),
            ) {
                let value = sizes[axis].map_or_else(Dimension::auto, Dimension::length);
                if axis == 0 {
                    item.size.width = value;
                } else {
                    item.size.height = value;
                }
            }
            if changed(
                placement.min[axis],
                base.as_ref().map(|base| base.min[axis]),
            ) {
                let value = auto_or(min[axis]);
                if axis == 0 {
                    item.min_size.width = value;
                } else {
                    item.min_size.height = value;
                }
            }
            if changed(
                placement.max[axis],
                base.as_ref().map(|base| base.max[axis]),
            ) {
                let value = auto_or(max[axis]);
                if axis == 0 {
                    item.max_size.width = value;
                } else {
                    item.max_size.height = value;
                }
            }
        }
        item.justify_self = alignment[0];
        item.align_self = alignment[1];
        self.state.boxes[b].item = Some(Box::new(item));
        let layout = layout_oof_box(
            self,
            candidate,
            area_size,
            area_offset,
            direction,
            overflow,
            None,
            |_, _| {},
        );
        let follows: [bool; 2] = std::array::from_fn(|axis| {
            let sides = if axis == 0 { [1, 3] } else { [0, 2] };
            default.is_some()
                && (area.is_some()
                    || centered[axis]
                    || sides.iter().any(|&side| {
                        placement.inset[side].is_some_and(|len| {
                            len.anchors().iter().any(|anchor| match &anchor.name {
                                None => true,
                                Some(name) => matches!(
                                    &placement.anchor,
                                    DefaultAnchor::Name(own) if own == name
                                ),
                            })
                        })
                    }))
        });
        let mut imcb = [0.0; 2];
        let mut bounds = [[0.0; 4]; 2];
        let mut fits = true;
        for axis in 0..2 {
            let [start_side, end_side] = if axis == 0 { [3, 1] } else { [0, 2] };
            let (start, end) = match (inset[start_side], inset[end_side]) {
                (None, None) => {
                    let area = if axis == 0 {
                        candidate.static_position.x.area
                    } else {
                        candidate.static_position.y.area
                    };
                    (origin[axis] + area.start - offset[axis], 0.0)
                }
                (start, end) => (start.unwrap_or(0.0), end.unwrap_or(0.0)),
            };
            let low = offset[axis] + start;
            let high = offset[axis] + size[axis] - end;
            imcb[axis] = high - low;
            let (location, extent, margins) = if axis == 0 {
                (
                    layout.layout.location.x,
                    layout.layout.size.width,
                    (layout.layout.margin.left, layout.layout.margin.right),
                )
            } else {
                (
                    layout.layout.location.y,
                    layout.layout.size.height,
                    (layout.layout.margin.top, layout.layout.margin.bottom),
                )
            };
            let margin_start = location - margins.0;
            let margin_end = location + extent + margins.1;
            bounds[axis] = [low, high, margin_start, margin_end];
            if margin_start < low - 0.01 || margin_end > high + 0.01 {
                fits = false;
            }
        }
        let used = |side: usize| -> f32 {
            if let Some(value) = inset[side] {
                return value;
            }
            let l = &layout.layout;
            match side {
                0 => l.location.y - l.margin.top - offset[1],
                1 => offset[0] + size[0] - (l.location.x + l.size.width + l.margin.right),
                2 => offset[1] + size[1] - (l.location.y + l.size.height + l.margin.bottom),
                _ => l.location.x - l.margin.left - offset[0],
            }
        };
        let record = Anchored {
            inset: std::array::from_fn(used),
            min: std::array::from_fn(|axis| {
                min[axis].filter(|_| placement.min[axis].is_some_and(Len::has_anchor))
            }),
            max: std::array::from_fn(|axis| {
                max[axis].filter(|_| placement.max[axis].is_some_and(Len::has_anchor))
            }),
            hidden: invalid.get()
                && style.is_some_and(|style| style.anchoring.visibility() & ANCHORS_VALID != 0),
            anchor: default.map(|(anchor, _)| anchor),
            option: None,
            placement: None,
            follows,
            shift,
            bounds,
            fits,
            checks: false,
            container: self.state.boxes[cb].element,
        };
        Attempt {
            layout,
            fits,
            imcb,
            record,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn evaluate(
        &self,
        cb: usize,
        b: usize,
        placement: &Placement,
        default: Option<(NodeId, [f32; 4])>,
        anchor: &AnchorFn,
        mode: Mode,
        offset: [f32; 2],
        size: [f32; 2],
        direction: Direction,
    ) -> Option<f32> {
        let rect = match &anchor.name {
            Some(name) => {
                let (found, rect) = self.find_anchor(cb, b, name)?;
                match default {
                    Some((anchor, adjusted)) if anchor == found => adjusted,
                    _ => rect,
                }
            }
            None => default?.1,
        };
        let _ = placement;
        let self_rtl = self.state.boxes[b]
            .element
            .and_then(|element| self.style(element))
            .is_some_and(|style: &ComputedStyle| style.rtl);
        if anchor.side.is_size() {
            let vertical = match mode {
                Mode::Inset(side) => side % 2 == 0,
                Mode::Size(vertical) => vertical,
            };
            return Some(match anchor.side {
                AnchorSide::Width | AnchorSide::Inline | AnchorSide::SelfInline => rect[2],
                AnchorSide::Height | AnchorSide::Block | AnchorSide::SelfBlock => rect[3],
                _ if vertical => rect[3],
                _ => rect[2],
            });
        }
        let Mode::Inset(side) = mode else {
            return None;
        };
        let vertical = side % 2 == 0;
        let far = side == 1 || side == 2;
        let axis = usize::from(vertical);
        let start = rect[axis] - offset[axis];
        let extent = rect[axis + 2];
        let flipped = !vertical && direction.is_rtl();
        let self_flipped = !vertical && self_rtl;
        let physical = match anchor.side {
            AnchorSide::Start => Some(flipped),
            AnchorSide::End => Some(!flipped),
            AnchorSide::SelfStart => Some(self_flipped),
            AnchorSide::SelfEnd => Some(!self_flipped),
            AnchorSide::Inside => Some(far),
            AnchorSide::Outside => Some(!far),
            _ => None,
        };
        let value = match (anchor.side, physical) {
            (_, Some(at_end)) => {
                if at_end {
                    start + extent
                } else {
                    start
                }
            }
            (AnchorSide::Center, _) => start + round_unit(extent * 0.5),
            (AnchorSide::Left, _) if !vertical => start,
            (AnchorSide::Right, _) if !vertical => start + extent,
            (AnchorSide::Top, _) if vertical => start,
            (AnchorSide::Bottom, _) if vertical => start + extent,
            (AnchorSide::Percent(pct), _) => {
                let pct = if flipped { 100.0 - pct } else { pct };
                start + round_unit(extent * pct / 100.0)
            }
            _ => return None,
        };
        Some(if far { size[axis] - value } else { value })
    }
}
