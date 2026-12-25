use crate::Core;
use crate::layout::Hoist;
use crate::select::ButtonArg;
use crate::snap::Align;
use crate::style::{ComputedStyle, Display};
use crate::tree::{HTML, NodeId, Pseudo, State, is_pseudo};

const RESERVE: f32 = 1.0 / 8.0;
pub(crate) const TARGETS: u32 = State::TARGET_BEFORE | State::TARGET_CURRENT | State::TARGET_AFTER;

#[derive(Default)]
pub struct ScrollMarkers {
    pub hoisted: usize,
    pub dirty: bool,
    pub pinned: Vec<NodeId>,
    pub focused: Option<NodeId>,
    pub target_groups: std::collections::BTreeSet<NodeId>,
    pub columns: rustc_hash::FxHashMap<NodeId, std::rc::Rc<crate::snap::Snap>>,
    pub column_targets: rustc_hash::FxHashMap<(NodeId, usize), NodeId>,
    anchors: Vec<(NodeId, NodeId, NodeId)>,
}

struct Port {
    id: NodeId,
    corner: [f32; 2],
    offset: [f32; 2],
    range: [f32; 4],
    client: [f32; 2],
    border: [f32; 2],
    padding: [f32; 4],
    vertical: bool,
}

pub fn button_of_tag(style: &ComputedStyle, tag: &str) -> Option<Pseudo> {
    let name = tag
        .strip_prefix("::scroll-button(")?
        .strip_suffix(')')?
        .trim()
        .to_ascii_lowercase();
    let arg = ButtonArg::ALL
        .into_iter()
        .skip(1)
        .find(|arg| arg.name() == name)?;
    Pseudo::BUTTONS
        .into_iter()
        .find(|&button| crate::pseudo::button_mask(button, style) & arg.bit() != 0)
}

impl Core {
    pub(crate) fn hoisted_changed(&mut self, attached: bool) {
        if attached {
            self.scroll_markers.hoisted += 1;
        }
        self.scroll_markers.dirty = true;
    }

    pub(crate) fn sync_hoist(&mut self) {
        let needed = std::mem::take(&mut self.scroll_markers.dirty)
            || self.scroll_markers.hoisted > 0 && self.layout.is_restructured();
        if !needed {
            return;
        }
        let mut hoist = Hoist::default();
        if self.scroll_markers.hoisted > 0 {
            self.collect_hoist(HTML, None, &mut hoist);
        }
        if hoist == self.layout.scroll {
            return;
        }
        let touched: Vec<NodeId> = self
            .layout
            .scroll
            .parent
            .values()
            .chain(hoist.parent.values())
            .copied()
            .collect();
        self.layout.scroll = hoist;
        self.layout.restructure();
        for id in touched {
            if self.tree.get(id).is_some() {
                self.layout.invalidate(&self.tree, id);
            }
        }
    }

    fn collect_hoist(&self, id: NodeId, group: Option<NodeId>, hoist: &mut Hoist) {
        for child in self.tree.children(id) {
            if is_pseudo(child) || self.tree.element(child).is_none() {
                continue;
            }
            let Some(style) = self.style(child) else {
                continue;
            };
            if style.display == Display::None {
                continue;
            }
            if let Some(group) = group
                && let Some(marker) = self.tree.pseudo(child, Pseudo::ScrollMarker)
            {
                hoist.markers.entry(group).or_default().push(marker);
                hoist.parent.insert(marker, group);
            }
            let own = self.tree.pseudo(child, Pseudo::ScrollMarkerGroup);
            let mut after: Vec<NodeId> = Pseudo::BUTTONS
                .into_iter()
                .filter_map(|button| self.tree.pseudo(child, button))
                .collect();
            if let Some(own) = own {
                if style.scroll_marker_group.is_some_and(|mode| mode.after) {
                    after.push(own);
                } else {
                    hoist.before.insert(child, own);
                    hoist.parent.insert(own, id);
                }
            }
            for &node in &after {
                hoist.parent.insert(node, id);
            }
            if !after.is_empty() {
                hoist.after.insert(child, after);
            }
            self.collect_hoist(child, own.or(group), hoist);
            if let Some(group) = own.or(group) {
                for marker in self.tree.pseudos(child, Pseudo::ColumnMarker) {
                    hoist.markers.entry(group).or_default().push(marker);
                    hoist.parent.insert(marker, group);
                }
            }
        }
    }
}

impl Core {
    pub(crate) fn sync_scroll_states(&mut self) -> bool {
        let anchors = self.sync_target_groups();
        let markers = self.sync_marker_states();
        anchors || markers
    }

    fn sync_target_groups(&mut self) -> bool {
        if self.scroll_markers.target_groups.is_empty() && self.scroll_markers.anchors.is_empty() {
            return false;
        }
        let groups: Vec<NodeId> = self
            .scroll_markers
            .target_groups
            .iter()
            .copied()
            .filter(|&group| {
                self.style(group)
                    .is_some_and(|style| style.scroll_target_group)
            })
            .collect();
        self.scroll_markers.target_groups = groups.iter().copied().collect();
        let ids = if groups.is_empty() {
            rustc_hash::FxHashMap::default()
        } else {
            self.element_ids()
        };
        let mut anchors: Vec<(NodeId, NodeId, NodeId)> = Vec::new();
        for &group in &groups {
            let mut stack: Vec<NodeId> = self.tree.element_children(group).collect();
            stack.reverse();
            while let Some(id) = stack.pop() {
                let Some(element) = self.tree.element(id) else {
                    continue;
                };
                if self
                    .style(id)
                    .is_some_and(|style| style.scroll_target_group)
                {
                    continue;
                }
                if element.tag == "a"
                    && !element.svg
                    && let Some(fragment) =
                        element.attr("href").and_then(|href| href.strip_prefix('#'))
                    && let Some(&target) = ids.get(fragment)
                {
                    anchors.push((id, target, group));
                }
                let start = stack.len();
                stack.extend(self.tree.element_children(id));
                stack[start..].reverse();
            }
        }
        let mut restyled: Vec<NodeId> = Vec::new();
        let mut bits: rustc_hash::FxHashMap<NodeId, u32> = rustc_hash::FxHashMap::default();
        for &group in &groups {
            let members: Vec<(NodeId, NodeId)> = anchors
                .iter()
                .filter(|entry| entry.2 == group)
                .map(|&(anchor, target, _)| (anchor, target))
                .collect();
            let pinned = members
                .iter()
                .map(|entry| entry.0)
                .find(|anchor| self.scroll_markers.pinned.contains(anchor));
            let Some(selected) = pinned.or_else(|| self.choose_marker(&members)) else {
                continue;
            };
            let Some(at) = members.iter().position(|entry| entry.0 == selected) else {
                continue;
            };
            for (index, &(anchor, _)) in members.iter().enumerate() {
                bits.insert(
                    anchor,
                    match index.cmp(&at) {
                        std::cmp::Ordering::Less => State::TARGET_BEFORE,
                        std::cmp::Ordering::Equal => State::TARGET_CURRENT,
                        std::cmp::Ordering::Greater => State::TARGET_AFTER,
                    },
                );
            }
        }
        let previous = std::mem::replace(&mut self.scroll_markers.anchors, anchors);
        let touched: Vec<NodeId> = previous
            .iter()
            .map(|entry| entry.0)
            .chain(self.scroll_markers.anchors.iter().map(|entry| entry.0))
            .collect();
        for anchor in touched {
            let next = bits.get(&anchor).copied().unwrap_or(0);
            if self.set_bits(anchor, TARGETS, next) {
                restyled.push(anchor);
            }
        }
        let changed = !restyled.is_empty();
        for id in restyled {
            self.invalidate(id, crate::RESTYLE_SELF);
        }
        changed
    }

    fn element_ids(&self) -> rustc_hash::FxHashMap<String, NodeId> {
        let mut ids = rustc_hash::FxHashMap::default();
        let mut stack = vec![HTML];
        while let Some(id) = stack.pop() {
            let Some(element) = self.tree.element(id) else {
                continue;
            };
            if let Some(name) = element.attr("id")
                && !name.is_empty()
            {
                ids.entry(name.to_owned()).or_insert(id);
            }
            let start = stack.len();
            stack.extend(self.tree.element_children(id));
            stack[start..].reverse();
        }
        ids
    }

    pub(crate) fn pin_target(&mut self, target: NodeId) {
        let mut groups: Vec<NodeId> = Vec::new();
        let mut pins: Vec<NodeId> = Vec::new();
        for &(anchor, to, group) in &self.scroll_markers.anchors {
            if to == target && !groups.contains(&group) {
                groups.push(group);
                pins.push(anchor);
            }
        }
        if pins.is_empty() {
            return;
        }
        let siblings: Vec<NodeId> = self
            .scroll_markers
            .anchors
            .iter()
            .filter(|entry| groups.contains(&entry.2))
            .map(|entry| entry.0)
            .collect();
        self.scroll_markers
            .pinned
            .retain(|pinned| !siblings.contains(pinned));
        self.scroll_markers.pinned.extend(pins);
        self.dirty = true;
    }

    fn sync_marker_states(&mut self) -> bool {
        if self.scroll_markers.hoisted == 0 || self.layout.scroll.is_empty() {
            return false;
        }
        let mut owners: Vec<NodeId> = self
            .layout
            .scroll
            .parent
            .keys()
            .map(|&node| self.tree.originating(node))
            .collect();
        owners.sort_unstable();
        owners.dedup();
        let mut restyled: Vec<NodeId> = Vec::new();
        for owner in owners {
            let Some(style) = self.style(owner) else {
                continue;
            };
            let edges = self.scrollport(owner).map(|port| {
                let [min_x, min_y, max_x, max_y] = port.range;
                let [x, y] = port.offset;
                [y > min_y, x < max_x, y < max_y, x > min_x]
            });
            let masks: Vec<(NodeId, u16)> = Pseudo::BUTTONS
                .into_iter()
                .filter_map(|button| {
                    let node = self.tree.pseudo(owner, button)?;
                    Some((node, crate::pseudo::button_mask(button, style)))
                })
                .collect();
            for (node, mask) in masks {
                let side = (0..4).find(|&side| mask & ButtonArg::ALL[1 + side].bit() != 0);
                let enabled = edges.zip(side).is_some_and(|(edges, side)| edges[side]);
                let bits = if enabled { 0 } else { State::DISABLED };
                if self.set_bits(node, State::DISABLED, bits) {
                    self.changes.attributes.push(node);
                    restyled.push(owner);
                }
            }
        }
        let groups: Vec<(Vec<NodeId>, Vec<NodeId>)> = self
            .layout
            .scroll
            .markers
            .values()
            .map(|markers| (markers.clone(), self.tree_ordered(markers)))
            .collect();
        for (shown, markers) in groups {
            let pinned = markers
                .iter()
                .copied()
                .find(|marker| self.scroll_markers.pinned.contains(marker));
            let pairs: Vec<(NodeId, NodeId)> = shown
                .iter()
                .map(|&marker| (marker, self.tree.originating(marker)))
                .collect();
            let Some(selected) = pinned.or_else(|| self.choose_marker(&pairs)) else {
                continue;
            };
            let Some(at) = markers.iter().position(|&marker| marker == selected) else {
                continue;
            };
            for (index, &marker) in markers.iter().enumerate() {
                let bits = match index.cmp(&at) {
                    std::cmp::Ordering::Less => State::TARGET_BEFORE,
                    std::cmp::Ordering::Equal => State::TARGET_CURRENT,
                    std::cmp::Ordering::Greater => State::TARGET_AFTER,
                };
                if self.set_bits(marker, TARGETS, bits) {
                    restyled.push(self.tree.originating(marker));
                }
            }
        }
        let changed = !restyled.is_empty();
        for id in restyled {
            self.invalidate(id, crate::RESTYLE_SELF);
        }
        changed
    }

    pub(crate) fn scroll_pseudo_at(&mut self, x: f32, y: f32) -> serde_json::Value {
        self.update();
        if self.scroll_markers.hoisted == 0 || !self.in_viewport(x, y) {
            return serde_json::Value::Null;
        }
        let hit = self
            .placed_scene(HTML)
            .and_then(|placed| placed.walk(Some(self)).hit(x, y))
            .and_then(|hit| self.render.get(hit.index as usize));
        let Some(hit) = hit else {
            return serde_json::Value::Null;
        };
        let found = std::iter::successors(Some(hit.style_of), |&id| self.tree.get(id)?.parent)
            .take_while(|&id| is_pseudo(id))
            .find_map(|id| {
                let pseudo = Pseudo::of_tag(&self.tree.element(id)?.tag)?;
                pseudo.is_hoisted().then_some((id, pseudo))
            });
        let Some((node, _)) = found else {
            return serde_json::Value::Null;
        };
        self.describe_scroll_pseudo(node)
    }

    pub(crate) fn describe_scroll_pseudo(&self, node: NodeId) -> serde_json::Value {
        let Some(pseudo) = self
            .tree
            .get(node)
            .and_then(|_| self.tree.element(node))
            .and_then(|element| Pseudo::of_tag(&element.tag))
        else {
            return serde_json::Value::Null;
        };
        let owner = self.tree.originating(node);
        if pseudo.is_button() {
            let Some(style) = self.style(owner) else {
                return serde_json::Value::Null;
            };
            let mask = crate::pseudo::button_mask(pseudo, style);
            let side = (0..4).find(|&side| mask & ButtonArg::ALL[1 + side].bit() != 0);
            let disabled = self
                .tree
                .element(node)
                .is_some_and(|element| element.state.has(State::DISABLED));
            return serde_json::json!({
                "kind": "button",
                "owner": owner,
                "node": node,
                "side": side,
                "disabled": disabled,
            });
        }
        if !matches!(pseudo, Pseudo::ScrollMarker | Pseudo::ColumnMarker) {
            return serde_json::Value::Null;
        }
        let Some(group) = self.layout.scroll.parent.get(&node).copied() else {
            return serde_json::Value::Null;
        };
        let scroller = self.tree.originating(group);
        let tabs = self
            .style(scroller)
            .and_then(|style| style.scroll_marker_group)
            .is_some_and(|mode| mode.tabs);
        let markers = self
            .layout
            .scroll
            .markers
            .get(&group)
            .cloned()
            .unwrap_or_default();
        let selected = markers.iter().copied().find(|&marker| {
            self.tree
                .element(marker)
                .is_some_and(|element| element.state.has(State::TARGET_CURRENT))
        });
        let column = self.column_target(node).and_then(|(_, rect)| {
            let frame = self.frame_now(owner)?;
            let snap = self.scroll_markers.columns.get(&owner)?;
            let offset = self
                .scrollport(owner)
                .map_or([0.0, 0.0], |port| port.offset);
            let name = |align: Align| match align {
                Align::None => "none",
                Align::Start => "start",
                Align::End => "end",
                Align::Center => "center",
            };
            Some(serde_json::json!({
                "rect": [
                    frame.x + rect[0] - offset[0],
                    frame.y + rect[1] - offset[1],
                    rect[2],
                    rect[3],
                ],
                "margin": snap.margin,
                "align": [name(snap.align[0]), name(snap.align[1])],
            }))
        });
        serde_json::json!({
            "kind": "marker",
            "owner": owner,
            "node": node,
            "scroller": scroller,
            "tabs": tabs,
            "markers": markers,
            "selected": selected,
            "column": column,
        })
    }

    pub(crate) fn focus_scroll_pseudo(&mut self, node: Option<NodeId>, bits: u32) {
        const FOCUS: u32 = State::FOCUS | State::FOCUS_VISIBLE;
        let previous = std::mem::replace(&mut self.scroll_markers.focused, node);
        for (id, bits) in [(previous, 0), (node, bits)] {
            if let Some(id) = id
                && self.tree.get(id).is_some()
                && self.set_bits(id, FOCUS, bits)
            {
                let owner = self.tree.originating(id);
                self.invalidate(owner, crate::RESTYLE_SELF);
                self.dirty = true;
            }
        }
    }

    pub(crate) fn pin_marker(&mut self, marker: NodeId) {
        let Some(group) = self.layout.scroll.parent.get(&marker).copied() else {
            return;
        };
        let siblings = self
            .layout
            .scroll
            .markers
            .get(&group)
            .cloned()
            .unwrap_or_default();
        self.scroll_markers
            .pinned
            .retain(|pinned| !siblings.contains(pinned));
        self.scroll_markers.pinned.push(marker);
        self.dirty = true;
    }

    pub(crate) fn pin_within(&mut self, scroller: NodeId, target: NodeId) {
        let Some(markers) = self
            .layout
            .scroll
            .markers
            .iter()
            .find(|&(&group, _)| self.tree.originating(group) == scroller)
            .map(|(_, markers)| markers.clone())
        else {
            return;
        };
        let owners: Vec<NodeId> = markers
            .iter()
            .map(|&marker| self.tree.originating(marker))
            .collect();
        let mut found = None;
        let mut stack = vec![scroller];
        while let Some(id) = stack.pop() {
            if let Some(at) = owners.iter().position(|&owner| owner == id) {
                found = markers.get(at).copied();
            }
            if id == target {
                if let Some(marker) = found {
                    self.pin_marker(marker);
                }
                return;
            }
            let start = stack.len();
            stack.extend(self.tree.element_children(id));
            stack[start..].reverse();
        }
    }

    fn set_bits(&mut self, node: NodeId, mask: u32, bits: u32) -> bool {
        let Some(element) = self.tree.element_mut(node) else {
            return false;
        };
        let next = State((element.state.0 & !mask) | bits);
        if next == element.state {
            return false;
        }
        element.state = next;
        true
    }

    fn scrollport(&self, scroller: NodeId) -> Option<Port> {
        let style = self.style(scroller)?;
        let node = self.fragments(scroller).first()?;
        let client = self.client_size(node);
        let corner = if scroller == HTML {
            [0.0, 0.0]
        } else {
            let frame = self.frame_now(scroller)?;
            [frame.x, frame.y]
        };
        let border = if scroller == HTML {
            [0.0, 0.0]
        } else {
            [style.border(3), style.border(0)]
        };
        let inset = |side: usize, basis: f32| {
            style.snap.padding[side].map_or(0.0, |len| len.resolve(basis))
        };
        let (x, y) = self.scroll_offset(scroller);
        Some(Port {
            id: scroller,
            corner,
            offset: [x, y],
            range: self.scroll_range(node),
            client,
            border,
            padding: [
                inset(0, client[1]),
                inset(1, client[0]),
                inset(2, client[1]),
                inset(3, client[0]),
            ],
            vertical: crate::layout::writing::Mode::of(style).vertical(),
        })
    }

    fn nearest_scroller(&self, node: NodeId) -> Option<NodeId> {
        std::iter::successors(self.layout.layout_parent(&self.tree, node), |&id| {
            self.layout.layout_parent(&self.tree, id)
        })
        .find(|&id| !self.fragments(id).is_empty() && self.is_scroll_container(id))
    }

    fn tree_ordered(&self, markers: &[NodeId]) -> Vec<NodeId> {
        let (mut columns, mut ordered): (Vec<NodeId>, Vec<NodeId>) = markers
            .iter()
            .partition(|&&marker| self.column_target(marker).is_some());
        columns.sort_by_cached_key(|&column| {
            let owner = self.tree.originating(column);
            let index = self
                .tree
                .pseudos(owner, Pseudo::ColumnMarker)
                .iter()
                .position(|&node| node == column);
            (owner, index)
        });
        for column in columns {
            let owner = self.tree.originating(column);
            let at = ordered
                .iter()
                .position(|&marker| {
                    let target = self.tree.originating(marker);
                    target != owner && self.is_inclusive_ancestor(owner, target)
                })
                .unwrap_or(ordered.len());
            ordered.insert(at, column);
        }
        ordered
    }

    pub(crate) fn column_target(&self, marker: NodeId) -> Option<(NodeId, [f32; 4])> {
        let is_column = self
            .tree
            .element(marker)
            .is_some_and(|element| Pseudo::of_tag(&element.tag) == Some(Pseudo::ColumnMarker));
        if !is_column {
            return None;
        }
        let owner = self.tree.originating(marker);
        let index = self
            .tree
            .pseudos(owner, Pseudo::ColumnMarker)
            .iter()
            .position(|&node| node == marker)?;
        Some((owner, *self.layout.column_boxes(owner).get(index)?))
    }

    fn choose_marker(&self, markers: &[(NodeId, NodeId)]) -> Option<NodeId> {
        let entries: Vec<(NodeId, NodeId, Option<NodeId>)> = markers
            .iter()
            .filter_map(|&(marker, target)| {
                if let Some((owner, _)) = self.column_target(marker) {
                    let nearest = if self.is_scroll_container(owner) {
                        Some(owner)
                    } else {
                        self.nearest_scroller(owner)
                    };
                    return Some((marker, marker, nearest));
                }
                self.fragments(target).first()?;
                Some((marker, target, self.nearest_scroller(target)))
            })
            .collect();
        let first = entries.first()?;
        let mut common = first.2?;
        for entry in &entries {
            let scroller = entry.2?;
            while !self.contains_box(common, scroller) {
                common = self.layout.layout_parent(&self.tree, common)?;
            }
        }
        let mut scroller = std::iter::successors(Some(common), |&id| {
            self.layout.layout_parent(&self.tree, id)
        })
        .find(|&id| self.is_scroll_container(id))?;
        loop {
            let mut targets: Vec<(NodeId, NodeId)> = Vec::new();
            for &(marker, target, nearest) in &entries {
                if nearest == Some(scroller) {
                    targets.push((marker, target));
                }
                if let Some(nearest) = nearest
                    && self.nearest_scroller(nearest) == Some(scroller)
                {
                    targets.push((nearest, nearest));
                }
            }
            if targets.is_empty() {
                return None;
            }
            let active = self.choose_in(scroller, &targets)?;
            if markers.iter().any(|entry| entry.0 == active) {
                return Some(active);
            }
            scroller = active;
        }
    }

    fn contains_box(&self, ancestor: NodeId, node: NodeId) -> bool {
        std::iter::successors(Some(node), |&id| self.layout.layout_parent(&self.tree, id))
            .any(|id| id == ancestor)
    }

    fn choose_in(&self, scroller: NodeId, targets: &[(NodeId, NodeId)]) -> Option<NodeId> {
        let port = self.scrollport(scroller)?;
        let primary = usize::from(!port.vertical);
        let candidates: Vec<(NodeId, NodeId)> = targets.to_vec();
        let chosen = self.choose_axis(&port, primary, &candidates);
        if chosen.len() == 1 {
            return chosen.first().copied();
        }
        let secondary: Vec<(NodeId, NodeId)> = if chosen.is_empty() {
            candidates
        } else {
            candidates
                .into_iter()
                .filter(|(node, _)| chosen.contains(node))
                .collect()
        };
        self.choose_axis(&port, 1 - primary, &secondary)
            .last()
            .copied()
    }

    fn choose_axis(
        &self,
        port: &Port,
        axis: usize,
        candidates: &[(NodeId, NodeId)],
    ) -> Vec<NodeId> {
        let min = port.range[axis];
        let max = port.range[axis + 2];
        if min == max {
            return candidates.iter().map(|&(node, _)| node).collect();
        }
        let reserved = port.client[axis] * RESERVE;
        let mut positioned: Vec<(NodeId, f32)> = candidates
            .iter()
            .filter_map(|&(node, target)| Some((node, self.target_position(port, axis, target)?)))
            .collect();
        if positioned.is_empty() {
            return Vec::new();
        }
        let lowest = positioned
            .iter()
            .map(|entry| entry.1)
            .fold(f32::INFINITY, f32::min);
        let highest = positioned
            .iter()
            .map(|entry| entry.1)
            .fold(f32::NEG_INFINITY, f32::max);
        for entry in &mut positioned {
            let position = entry.1;
            if position < min + reserved {
                entry.1 = (position - lowest) / (min + reserved - lowest) * reserved + min;
            } else if position > max - reserved {
                let start = max - reserved;
                entry.1 = (position - start) / (highest - start) * reserved + start;
            }
        }
        let ascending = max > 0.0;
        positioned.sort_by(|a, b| {
            let order = a.1.total_cmp(&b.1);
            if ascending { order } else { order.reverse() }
        });
        let window = port.client[axis] / 2.0;
        let intended = port.offset[axis].abs();
        let mut before: Vec<NodeId> = Vec::new();
        let mut after: Vec<NodeId> = Vec::new();
        let mut best_before: Option<f32> = None;
        let mut best_after: Option<f32> = None;
        for (node, position) in positioned {
            let position = position.abs();
            let Some(best) = best_before else {
                best_before = Some(position);
                before.push(node);
                continue;
            };
            if position <= intended {
                if position > best {
                    best_before = Some(position);
                    before = vec![node];
                } else if position == best {
                    before.push(node);
                }
            } else if position < intended + window {
                if best_after.is_none_or(|best| position < best) {
                    best_after = Some(position);
                    after = vec![node];
                } else if best_after == Some(position) {
                    after.push(node);
                }
            }
        }
        if let (Some(before_at), Some(after_at)) = (best_before, best_after)
            && after_at - intended < intended - before_at
        {
            return after;
        }
        before
    }

    fn target_rect(
        &self,
        port: &Port,
        target: NodeId,
    ) -> Option<([f32; 4], &crate::snap::Snap, bool)> {
        if let Some((owner, column)) = self.column_target(target) {
            let frame = self.frame_now(owner)?;
            let snap = self.scroll_markers.columns.get(&owner)?;
            let shift = if owner == port.id {
                port.offset
            } else {
                [0.0, 0.0]
            };
            let rect = [
                frame.x + column[0] - shift[0],
                frame.y + column[1] - shift[1],
                column[2],
                column[3],
            ];
            return Some((rect, snap, self.style(owner)?.rtl));
        }
        let frame = self.frame_now(target)?;
        let style = self.style(target)?;
        Some((
            [frame.x, frame.y, frame.width, frame.height],
            &style.snap,
            style.rtl,
        ))
    }

    fn target_position(&self, port: &Port, axis: usize, target: NodeId) -> Option<f32> {
        let (rect, snap, flip) = self.target_rect(port, target)?;
        let [top, right, bottom, left] = snap.margin;
        let (start, size, margin_start, margin_end, pad_start, pad_end) = if axis == 0 {
            (
                rect[0],
                rect[2],
                left,
                right,
                port.padding[3],
                port.padding[1],
            )
        } else {
            (
                rect[1],
                rect[3],
                top,
                bottom,
                port.padding[0],
                port.padding[2],
            )
        };
        let align = snap.physical_align(flip)[axis];
        let content = start - port.corner[axis] - port.border[axis] + port.offset[axis];
        let low = content - margin_start;
        let high = content + size + margin_end;
        let view = port.client[axis] - pad_start - pad_end;
        let position = match align {
            Align::End => high - pad_start - view,
            Align::Center => (low + high) / 2.0 - pad_start - view / 2.0,
            Align::Start | Align::None => low - pad_start,
        };
        Some(position.clamp(port.range[axis], port.range[axis + 2]))
    }
}

impl Core {
    pub(crate) fn carousel_stops(&self, scroller: NodeId) -> Vec<NodeId> {
        let hoist = &self.layout.scroll;
        let tree = self.tree();
        let after = hoist.after.get(&scroller).map_or(&[][..], Vec::as_slice);
        let is_button = |id: NodeId| {
            tree.element(id)
                .and_then(|element| Pseudo::of_tag(&element.tag))
                .is_some_and(Pseudo::is_button)
        };
        let group = hoist
            .before
            .get(&scroller)
            .copied()
            .or_else(|| after.last().copied().filter(|&last| !is_button(last)));
        let mut stops = Vec::new();
        if let Some(group) = group {
            let markers = hoist.markers.get(&group).map_or(&[][..], Vec::as_slice);
            let tabs = self
                .style(scroller)
                .and_then(|style| style.scroll_marker_group)
                .is_some_and(|mode| mode.tabs);
            if tabs {
                let selected = markers.iter().copied().find(|&marker| {
                    tree.element(marker)
                        .is_some_and(|element| element.state.has(State::TARGET_CURRENT))
                });
                stops.extend(selected.or_else(|| markers.first().copied()));
            } else {
                stops.extend_from_slice(markers);
            }
        }
        stops.extend(after.iter().copied().filter(|&id| {
            is_button(id)
                && tree
                    .element(id)
                    .is_some_and(|element| !element.state.has(State::DISABLED))
        }));
        stops
    }
}
