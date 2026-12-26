use std::ops::Range;

use taffy::style::Overflow;

use crate::Core;
use crate::animation::transform::inverse;
use crate::bsp;
use crate::container;
use crate::layout::{Paint, RenderNode};
use crate::paint::{self, Matrix, Projective};
use crate::style::{ComputedStyle, Display, Position};
use crate::tree::{HTML, NodeId, Pseudo, is_pseudo};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Layer {
    pub order: i32,
    pub layered: bool,
    pub stacking: bool,
    pub clips: bool,
    pub preserves: bool,
    pub group: Option<NodeId>,
    pub lifted: bool,
}

#[derive(Debug, Default)]
pub struct Sparse<T>(Vec<(usize, T)>);

impl<T> Sparse<T> {
    fn push(&mut self, at: usize, value: Option<T>) {
        if let Some(value) = value {
            self.0.push((at, value));
        }
    }

    pub fn get(&self, at: usize) -> Option<&T> {
        let found = self.0.binary_search_by_key(&at, |entry| entry.0).ok()?;
        Some(&self.0[found].1)
    }
}

#[derive(Debug)]
pub struct PaintTree {
    pub start: usize,
    pub layers: Vec<Layer>,
    pub parents: Vec<Option<usize>>,
    pub offsets: Vec<[f32; 2]>,
    pub clips: Vec<Option<usize>>,
    pub chains: Vec<Option<usize>>,
    pub references: Vec<Option<usize>>,
    pub steps: Vec<[f32; 2]>,
    pub hidden: Vec<bool>,
    pub projections: Sparse<Projective>,
    pub planes: Sparse<Matrix>,
    pub locals: Sparse<Projective>,
    pub keys: Vec<usize>,
    pub depths: Vec<f32>,
    pub host_parents: Vec<Option<usize>>,
    pub host_offsets: Vec<[f32; 2]>,
    pub proxies: Vec<u8>,
    pub pieces: Vec<Vec<f32>>,
    pub children: Vec<Vec<usize>>,
    pub roots: Vec<usize>,
}

impl PaintTree {
    pub fn layer(&self, index: usize) -> Layer {
        self.layers[index - self.start]
    }

    pub fn parent(&self, index: usize) -> Option<usize> {
        self.parents[index - self.start]
    }

    pub fn offset(&self, index: usize) -> [f32; 2] {
        self.offsets[index - self.start]
    }

    pub fn clip(&self, index: usize) -> Option<usize> {
        self.clips[index - self.start]
    }

    pub fn chain(&self, index: usize) -> Option<usize> {
        self.chains[index - self.start]
    }

    pub fn reference(&self, index: usize) -> Option<usize> {
        self.references[index - self.start]
    }

    pub fn step(&self, index: usize) -> [f32; 2] {
        self.steps[index - self.start]
    }

    pub fn is_hidden(&self, index: usize) -> bool {
        self.hidden[index - self.start]
    }

    pub fn plane(&self, index: usize) -> Option<&Matrix> {
        self.planes.get(index - self.start)
    }

    pub fn local(&self, index: usize) -> Option<&Projective> {
        self.locals.get(index - self.start)
    }

    pub fn key(&self, index: usize) -> usize {
        self.keys[index - self.start]
    }

    pub fn pieces(&self, index: usize) -> &[f32] {
        &self.pieces[index - self.start]
    }

    pub fn children(&self, index: usize) -> &[usize] {
        &self.children[index - self.start]
    }

    pub fn ordinals(&self) -> Vec<u32> {
        let mut lists: Vec<Vec<usize>> = vec![Vec::new(); self.layers.len() + 1];
        for (at, parent) in self.host_parents.iter().enumerate() {
            let parent = if self.proxies[at] > 0 {
                self.parents[at]
            } else {
                *parent
            };
            let slot = parent.map_or(self.layers.len(), |parent| parent - self.start);
            lists[slot].push(at);
        }
        let mut out = vec![0; self.layers.len()];
        for list in &mut lists {
            list.sort_by(|&a, &b| self.rank(a, b));
            for (ordinal, &at) in list.iter().enumerate() {
                out[at] = ordinal as u32;
            }
        }
        out
    }

    fn rank(&self, a: usize, b: usize) -> std::cmp::Ordering {
        self.layers[a]
            .order
            .cmp(&self.layers[b].order)
            .then(self.layers[a].lifted.cmp(&self.layers[b].lifted))
            .then(self.keys[a].cmp(&self.keys[b]))
            .then(self.depths[a].total_cmp(&self.depths[b]))
            .then(a.cmp(&b))
    }

    pub fn painted(&self) -> Vec<usize> {
        let mut out = Vec::with_capacity(self.layers.len());
        let mut stack: Vec<usize> = self.roots.iter().rev().copied().collect();
        while let Some(index) = stack.pop() {
            out.push(index);
            stack.extend(self.children(index).iter().rev());
        }
        out
    }

    pub fn is_3d(&self) -> bool {
        self.layers.iter().any(|layer| layer.preserves)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Space {
    Layout,
    Paint,
    Hit,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Local {
    Fixed(Projective),
    Placed {
        matrix: Matrix,
        delta: [f32; 2],
        perspective: Option<Box<Matrix>>,
    },
}

impl Local {
    pub fn at(&self, offset: [f32; 2]) -> Projective {
        match self {
            Local::Fixed(projective) => *projective,
            Local::Placed {
                matrix,
                delta,
                perspective,
            } => placed(
                matrix,
                [offset[0] + delta[0], offset[1] + delta[1]],
                perspective.as_deref(),
            ),
        }
    }
}

fn subpixel_keeps(matrix: &Matrix) -> [bool; 2] {
    let scales = [1, 2, 3, 4, 6, 7, 8, 9, 11]
        .iter()
        .all(|&at| matrix[at] == 0.0)
        && matrix[15] == 1.0;
    if scales {
        [matrix[0] == 1.0, matrix[5] == 1.0]
    } else {
        [false, false]
    }
}

pub fn placed(
    local: &paint::Matrix,
    offset: [f32; 2],
    perspective: Option<&paint::Matrix>,
) -> Projective {
    let full = paint::multiply(
        &paint::translation(f64::from(offset[0]), f64::from(offset[1]), 0.0),
        local,
    );
    paint::flatten(&perspective.map_or(full, |perspective| paint::multiply(perspective, &full)))
}

pub fn creates_stacking(name: &str) -> bool {
    matches!(
        name,
        "transform"
            | "translate"
            | "scale"
            | "rotate"
            | "opacity"
            | "filter"
            | "backdrop-filter"
            | "mix-blend-mode"
            | "perspective"
            | "isolation"
            | "clip-path"
            | "mask"
            | "mask-image"
            | "transform-style"
    )
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Slot {
    pub parent: Option<NodeId>,
    pub offset: [f32; 2],
    pub layer: Layer,
    pub hidden: bool,
    pub projection: Option<Projective>,
    pub target: Option<NodeId>,
    pub chain: Option<NodeId>,
    pub proxies: u8,
}

impl PaintTree {
    pub fn slot(&self, core: &Core, index: usize) -> Slot {
        let at = index - self.start;
        let layer = self.layers[at];
        let id = |index: usize| core.rendered()[index].id;
        let proxies = self.proxies[at];
        Slot {
            parent: self.host_parents[at].map(id),
            offset: self.host_offsets[at],
            layer,
            hidden: self.hidden[at],
            projection: self.projections.get(at).copied().filter(|_| layer.layered),
            target: self.parents[at].filter(|_| proxies > 0).map(id),
            chain: self.chains[at].map(id),
            proxies,
        }
    }
}

enum Flow {
    Inline,
    Block,
    Other,
}

const TOP_LAYER: i32 = 1 << 16;
const SQUEEZED: i32 = 0x6000_0000;

fn z_order(z: Option<i32>, layered: bool) -> i32 {
    match z {
        Some(z) if z < 0 => z,
        Some(z) if z > 0 => (z - TOP_LAYER).max(z.min(SQUEEZED)) + 1,
        _ if layered => 1,
        _ => 0,
    }
}

fn establishes_absolute(style: &ComputedStyle) -> bool {
    style.position != Position::Static
        || container::used_contain(style, false)
            & (container::CONTAIN_LAYOUT | container::CONTAIN_PAINT)
            != 0
}

fn depth_of(matrix: &Matrix, size: [f32; 2]) -> f32 {
    let (x, y) = (f64::from(size[0]) / 2.0, f64::from(size[1]) / 2.0);
    let z = matrix[2] * x + matrix[6] * y + matrix[14];
    let w = matrix[3] * x + matrix[7] * y + matrix[15];
    if w <= 1e-9 {
        f32::NEG_INFINITY
    } else {
        (z / w) as f32
    }
}

fn faces_away(matrix: &Matrix) -> bool {
    inverse(matrix).is_some_and(|inverse| inverse[10] < 0.0)
}

impl Core {
    pub fn layer(&self, node: &RenderNode) -> Layer {
        if let Some(member) = self.member(node.id)
            && !matches!(member.role, crate::Role::Foreign { .. })
        {
            return Layer {
                stacking: matches!(member.role, crate::Role::Group { .. }),
                ..Layer::default()
            };
        }
        let primary =
            node.id == node.node && node.node == node.style_of && node.paint == Paint::Box;
        let Some(style) = primary.then(|| self.style(node.node)).flatten() else {
            return self.inline_layer(node, primary);
        };
        let positioned = style.position != Position::Static;
        let item = node
            .parent
            .and_then(|parent| self.style(parent))
            .is_some_and(|parent| {
                parent.is_legacy_box()
                    || matches!(
                        parent.display,
                        Display::Flex | Display::InlineFlex | Display::Grid | Display::InlineGrid
                    )
            });
        let z = style.z_index.filter(|_| positioned || item);
        let paint = &style.paint;
        let promised = paint.animated
            || (&*paint.will_change != "auto"
                && paint.will_change.split(", ").any(creates_stacking));
        let clips = node.id != HTML
            && !self.tree().is_body(node.id)
            && (container::clips(style)
                || style.overflow_y != Overflow::Visible
                || style.clip_rect().is_some());
        let captured = self.transition_hides(node.id);
        let grouped = clips
            || captured
            || style.opacity < 1.0
            || !paint.filters.is_empty()
            || !paint.backdrop.is_empty()
            || paint.blend != 0
            || paint.isolate;
        let preserves = paint.preserve_3d
            && !grouped
            && !matches!(style.display, Display::Inline | Display::None);
        let stacking = node.id == HTML
            || captured
            || z.is_some()
            || self
                .tree()
                .element(node.id)
                .is_some_and(|element| element.svg && element.tag == "foreignObject")
            || matches!(style.position, Position::Fixed | Position::Sticky)
            || style.opacity < 1.0
            || paint.has_transform()
            || !paint.filters.is_empty()
            || !paint.backdrop.is_empty()
            || paint.blend != 0
            || paint.isolate
            || style.svg.clip_path.is_some()
            || style.svg.clip_shape.is_some()
            || style.svg.mask.as_ref().is_some_and(|mask| mask.is_active())
            || paint.perspective.is_some()
            || preserves
            || container::used_contain(style, false)
                & (container::CONTAIN_LAYOUT | container::CONTAIN_PAINT)
                != 0
            || promised;
        let layered = positioned || stacking;
        Layer {
            order: z_order(z, layered),
            layered,
            stacking,
            clips,
            preserves,
            group: None,
            lifted: false,
        }
    }

    fn inline_layer(&self, node: &RenderNode, primary: bool) -> Layer {
        let Some(owner) = node.parent else {
            return Layer::default();
        };
        let tree = self.tree();
        let mut current = if primary || node.paint == Paint::Box {
            tree.get(node.node).and_then(|item| item.parent)
        } else {
            Some(tree.unproxied(node.style_of))
        };
        while let Some(id) = current.filter(|&id| id != owner) {
            if let Some(style) = self.style(id)
                && style.display == Display::Inline
                && style.position != Position::Static
            {
                return Layer {
                    order: z_order(style.z_index, true),
                    layered: true,
                    group: Some(id),
                    ..Layer::default()
                };
            }
            current = tree.get(id).and_then(|item| item.parent);
        }
        Layer::default()
    }

    fn top_layer_order(&self, node: &RenderNode) -> Option<i32> {
        if node.id != node.node || node.paint != Paint::Box {
            return None;
        }
        let tree = self.tree();
        if self.is_transition_root(node.node) {
            return Some(i32::MAX);
        }
        let is_backdrop = is_pseudo(node.node)
            && tree
                .element(node.node)
                .is_some_and(|element| Pseudo::of_tag(&element.tag) == Some(Pseudo::Backdrop));
        if is_pseudo(node.node) && !is_backdrop {
            return None;
        }
        let rank = self.top_layer_rank(tree.originating(node.node))?;
        let above = 2 * (self.top_layer_len() - 1 - rank) + usize::from(is_backdrop);
        Some(i32::MAX - 1 - i32::try_from(above).unwrap_or(i32::MAX - 1))
    }

    pub fn paint_order(&self, node: &RenderNode) -> i32 {
        self.layer(node).order
    }

    pub fn is_stacking_context(&self, node: &RenderNode) -> bool {
        self.layer(node).stacking
    }

    fn flow_kind(&self, node: &RenderNode) -> Flow {
        match node.paint {
            Paint::Inline { cut } if cut & crate::layout::BLOCK_LINE != 0 => Flow::Other,
            Paint::Text { .. } | Paint::Inline { .. } => Flow::Inline,
            Paint::Box
                if node.id == node.node
                    && (self
                        .style(node.node)
                        .is_some_and(|style| style.float != crate::style::Float::None)
                        || self.is_flex_item(node.node)) =>
            {
                Flow::Inline
            }
            Paint::Box if node.id == node.node => {
                match self.style(node.node).map(|style| style.display) {
                    Some(
                        Display::Inline
                        | Display::InlineBlock
                        | Display::InlineFlex
                        | Display::InlineGrid
                        | Display::InlineTable
                        | Display::WebkitInlineBox,
                    ) => Flow::Inline,
                    Some(Display::TableColumn | Display::TableColumnGroup | Display::None)
                    | None => Flow::Other,
                    Some(display)
                        if display.is_table_part()
                            && self
                                .tree()
                                .get(node.node)
                                .and_then(|item| item.parent)
                                .and_then(|parent| self.style(parent))
                                .is_some_and(|parent| parent.display == Display::Inline) =>
                    {
                        Flow::Inline
                    }
                    Some(_) => Flow::Block,
                }
            }
            _ => Flow::Other,
        }
    }

    fn is_flex_item(&self, id: NodeId) -> bool {
        if self
            .style(id)
            .is_none_or(|style| matches!(style.position, Position::Absolute | Position::Fixed))
        {
            return false;
        }
        let mut parent = self.tree().get(id).and_then(|item| item.parent);
        while let Some(at) = parent {
            match self.style(at) {
                Some(style) if style.display == Display::Contents => {
                    parent = self.tree().get(at).and_then(|item| item.parent);
                }
                Some(style) => {
                    return style.is_legacy_box()
                        || matches!(
                            style.display,
                            Display::Flex
                                | Display::InlineFlex
                                | Display::Grid
                                | Display::InlineGrid
                        );
                }
                None => return false,
            }
        }
        false
    }

    fn is_ancestor(&self, ancestor: usize, mut index: usize) -> bool {
        while let Some(parent) = self.parent_index(index) {
            if parent == ancestor {
                return true;
            }
            if parent < ancestor {
                return false;
            }
            index = parent;
        }
        false
    }

    fn position_of(&self, node: &RenderNode) -> Position {
        if node.id == node.node && node.paint == Paint::Box {
            self.style(node.node)
                .map_or(Position::Static, |style| style.position)
        } else {
            Position::Static
        }
    }

    fn participates(&self, index: usize, layers: &[Layer], start: usize) -> Option<usize> {
        let parent = self.parent_index(index).filter(|&parent| parent >= start)?;
        let node = &self.render[index];
        (layers[parent - start].preserves && node.id == node.node && node.paint == Paint::Box)
            .then_some(parent)
    }

    pub fn paint_tree(&self, range: Range<usize>) -> PaintTree {
        self.trees_built.set(self.trees_built.get() + 1);
        let start = range.start;
        let length = range.len();
        let mut layers: Vec<Layer> = Vec::with_capacity(length);
        let mut parents = Vec::with_capacity(length);
        let mut offsets = Vec::with_capacity(length);
        let mut clips = Vec::with_capacity(length);
        let mut chains: Vec<Option<usize>> = Vec::with_capacity(length);
        let mut references = Vec::with_capacity(length);
        let mut steps = Vec::with_capacity(length);
        let mut hidden = Vec::with_capacity(length);
        let mut stacking_of: Vec<Option<usize>> = Vec::with_capacity(length);
        let mut reaches: Vec<[f32; 2]> = Vec::with_capacity(length);
        let mut contents: Vec<Option<usize>> = Vec::with_capacity(length);
        let mut absolutes: Vec<Option<usize>> = Vec::with_capacity(length);
        let mut fixeds: Vec<Option<usize>> = Vec::with_capacity(length);
        let mut roots3: Vec<Option<usize>> = Vec::with_capacity(length);
        let mut flow_roots: Vec<Option<usize>> = Vec::with_capacity(length);
        let mut flow_reaches: Vec<[f32; 2]> = Vec::with_capacity(length);
        let mut lifting: Vec<Option<usize>> = Vec::with_capacity(length);
        let mut inlines: Vec<Vec<(usize, f32)>> = vec![Vec::new(); length];
        let mut matrices: Vec<Option<Matrix>> = Vec::with_capacity(length);
        let mut projections = Sparse::default();
        let mut planes = Sparse::default();
        let mut spaces: Vec<Option<Matrix>> = Vec::with_capacity(length);
        let mut locals = Sparse::default();
        let mut anchors: Vec<[f32; 2]> = Vec::with_capacity(length);
        let mut depths: Vec<f32> = Vec::with_capacity(length);
        let mut proxies: Vec<u8> = Vec::with_capacity(length);
        for index in range {
            let node = &self.render[index];
            let mut layer = self.layer(node);
            let frame = [node.frame.x, node.frame.y];
            let parent = self.parent_index(index).filter(|&parent| parent >= start);
            let local = |at: usize| at - start;
            if let Some(order) = self.top_layer_order(node) {
                layer.order = order;
                layer.layered = true;
                layer.stacking = true;
            }
            if self.is_scoped_transition_root(node.id) {
                layer.layered = true;
                layer.stacking = true;
            }
            let stacking = parent.and_then(|parent| {
                if layers[local(parent)].stacking {
                    Some(parent)
                } else {
                    stacking_of[local(parent)]
                }
            });
            let reach = match parent {
                Some(parent) if Some(parent) != stacking => {
                    let base = reaches[local(parent)];
                    [base[0] + frame[0], base[1] + frame[1]]
                }
                _ => frame,
            };
            let mut chain = parent.and_then(|parent| match self.position_of(node) {
                Position::Absolute => absolutes[local(parent)],
                Position::Fixed => fixeds[local(parent)],
                _ => contents[local(parent)],
            });
            let content = if layer.stacking {
                None
            } else if layer.clips {
                Some(index)
            } else {
                chain
            };
            let absolute = if layer.stacking {
                None
            } else if node.id == node.node
                && node.paint == Paint::Box
                && self.style(node.node).is_some_and(establishes_absolute)
            {
                content
            } else {
                parent.and_then(|parent| absolutes[local(parent)])
            };
            let fixed = if layer.stacking {
                None
            } else if node.id == node.node
                && node.paint == Paint::Box
                && self
                    .style(node.node)
                    .is_some_and(|style| style.clip_rect().is_some())
            {
                Some(index)
            } else {
                parent.and_then(|parent| fixeds[local(parent)])
            };
            let participant = self.participates(index, &layers, start);
            let root3 = participant.map(|parent| roots3[local(parent)].unwrap_or(parent));
            let step3 = participant.map(|_| self.outer_3d(index, true));
            let matrix = participant.zip(step3).map(|(parent, step)| {
                paint::multiply(&matrices[local(parent)].unwrap_or(paint::IDENTITY), &step)
            });
            let full = participant.zip(step3).map(|(parent, step)| {
                let above =
                    *spaces[local(parent)].get_or_insert_with(|| self.outer_3d(parent, true));
                paint::multiply(&above, &step)
            });
            let space_step = participant.zip(full).and_then(|(parent, full)| {
                self.local_transform(node)?;
                let back = paint::invert_projective(&paint::flatten(&spaces[local(parent)]?))?;
                Some(paint::project(&back, &paint::flatten(&full)))
            });
            let mut is_hidden = false;
            if let Some(style) = self.style(node.style_of).filter(|style| {
                style.paint.backface_hidden && node.id == node.node && node.paint == Paint::Box
            }) {
                let facing = match full {
                    Some(full) => full,
                    None => {
                        let mut own = self.local_transform(node).unwrap_or(paint::IDENTITY);
                        if let Some(perspective) = self.perspective_of(index) {
                            own = paint::multiply(&perspective, &own);
                        }
                        own
                    }
                };
                is_hidden = style.visible && faces_away(&facing);
            }
            let (mut paint_parent, mut offset, clip, mut reference, mut step) = match parent {
                None => (None, frame, None, None, frame),
                Some(parent) if !layer.layered => (Some(parent), frame, None, Some(parent), frame),
                Some(parent) => {
                    if let Some(root) = root3.filter(|_| participant.is_some()) {
                        let mut offset = frame;
                        let mut current = parent;
                        while current != root {
                            let above = &self.render[current].frame;
                            offset = [offset[0] + above.x, offset[1] + above.y];
                            current = self.parent_index(current).unwrap_or(root);
                        }
                        let base: [f32; 2] = offsets[local(root)];
                        (
                            parents[local(root)],
                            [base[0] + offset[0], base[1] + offset[1]],
                            clips[local(root)],
                            Some(parent),
                            frame,
                        )
                    } else {
                        let in_chain = |clipper: usize| {
                            let mut cursor = chain;
                            while let Some(at) = cursor {
                                if at == clipper {
                                    return true;
                                }
                                cursor = chains[local(at)];
                            }
                            false
                        };
                        let mut target = parent;
                        loop {
                            let above = layers[local(target)];
                            if above.stacking || above.clips && layer.order == 1 && in_chain(target)
                            {
                                break;
                            }
                            match self.parent_index(target).filter(|&up| up >= start) {
                                Some(up) => target = up,
                                None => break,
                            }
                        }
                        let relative = |to: usize| {
                            if Some(to) == stacking {
                                reach
                            } else {
                                let base = reaches[local(to)];
                                [reach[0] - base[0], reach[1] - base[1]]
                            }
                        };
                        match chain.filter(|&clipper| clipper != target && target != parent) {
                            Some(clipper) => (
                                Some(target),
                                relative(target),
                                Some(clipper),
                                Some(clipper),
                                relative(clipper),
                            ),
                            None if target == parent => {
                                (Some(parent), frame, None, Some(parent), frame)
                            }
                            None => {
                                let offset = relative(target);
                                (Some(target), offset, None, Some(target), offset)
                            }
                        }
                    }
                }
            };
            let member = self.member(node.id).is_some();
            if member && let Some(parent) = parent {
                layer.order = 0;
                (paint_parent, offset, reference, step) =
                    (Some(parent), frame, Some(parent), frame);
            }
            let mut clip = clip.filter(|_| !member);
            if let Some(scope) = parent.filter(|_| self.is_scoped_transition_root(node.id)) {
                let base = offsets[local(scope)];
                paint_parent = parents[local(scope)];
                offset = [base[0] + frame[0], base[1] + frame[1]];
                clip = clips[local(scope)];
                chain = chains[local(scope)];
                reference = Some(scope);
                step = frame;
            }
            let depth = match matrix {
                Some(matrix) if layer.layered => {
                    depth_of(&matrix, [node.frame.width, node.frame.height])
                }
                _ => 0.0,
            };
            if let Some(root) = root3.filter(|_| layer.layered) {
                layer.order = layers[local(root)].order;
                layer.group = Some(self.render[root].id);
                chain = chains[local(root)].filter(|_| clips[local(root)].is_some());
            }
            let flow_root = parent.map(|parent| {
                let above = layers[local(parent)];
                if above.layered || above.stacking || above.clips {
                    parent
                } else {
                    flow_roots[local(parent)].unwrap_or(parent)
                }
            });
            let flow_reach = match (parent, flow_root) {
                (Some(parent), Some(root)) if parent != root => {
                    let base = flow_reaches[local(parent)];
                    [base[0] + frame[0], base[1] + frame[1]]
                }
                _ => frame,
            };
            let mut lifts = parent.and_then(|parent| {
                let above = layers[local(parent)];
                let target = lifting[local(parent)]?;
                (flow_roots[local(parent)].or(Some(parent)) == flow_root
                    || above.clips && !above.layered && !above.stacking)
                    .then_some(target)
            });
            if let Some(root) = flow_root.filter(|_| !layer.layered && !member && parent.is_some())
            {
                let top = flow_reach[1];
                let bottom = top + node.frame.height;
                let rect = [flow_reach[0], top, flow_reach[0] + node.frame.width, bottom];
                match self.flow_kind(node) {
                    Flow::Inline if lifts == Some(root) => {
                        layer.lifted = true;
                        paint_parent = Some(root);
                        offset = flow_reach;
                        reference = Some(root);
                        step = flow_reach;
                    }
                    Flow::Inline if let Some((target, clipper)) = lifts.zip(chain) => {
                        let relative = |to: usize| {
                            if Some(to) == stacking {
                                reach
                            } else {
                                let base = reaches[local(to)];
                                [reach[0] - base[0], reach[1] - base[1]]
                            }
                        };
                        layer.lifted = true;
                        paint_parent = Some(target);
                        offset = relative(target);
                        clip = Some(clipper);
                        reference = Some(clipper);
                        step = relative(clipper);
                    }
                    Flow::Inline => {
                        let list = &mut inlines[local(root)];
                        let reach = list.last().map_or(bottom, |&(_, below)| below.max(bottom));
                        list.push((index, reach));
                    }
                    Flow::Block if rect[2] > rect[0] && rect[3] > rect[1] => {
                        let mut lifted: Vec<usize> = Vec::new();
                        for &(earlier, reach) in inlines[local(root)].iter().rev() {
                            if reach <= rect[1] {
                                break;
                            }
                            let at = local(earlier);
                            let [x, y] = flow_reaches[at];
                            let other = &self.render[earlier].frame;
                            if layers[at].order == 0
                                && !layers[at].lifted
                                && x < rect[2]
                                && x + other.width > rect[0]
                                && y < rect[3]
                                && y + other.height > rect[1]
                                && !self.is_ancestor(earlier, index)
                            {
                                lifted.push(earlier);
                            }
                        }
                        if !lifted.is_empty() {
                            lifts = Some(root);
                        }
                        for earlier in lifted {
                            let at = local(earlier);
                            if layers[at].order != 0 || layers[at].lifted {
                                continue;
                            }
                            layers[at].lifted = true;
                            parents[at] = Some(root);
                            offsets[at] = flow_reaches[at];
                            references[at] = Some(root);
                            steps[at] = flow_reaches[at];
                        }
                    }
                    _ => {}
                }
            }
            layers.push(layer);
            parents.push(paint_parent);
            offsets.push(offset);
            clips.push(clip);
            chains.push(chain);
            references.push(reference);
            steps.push(step);
            hidden.push(is_hidden);
            stacking_of.push(stacking);
            reaches.push(reach);
            contents.push(content);
            absolutes.push(absolute);
            fixeds.push(fixed);
            roots3.push(root3);
            planes.push(local(index), matrix.filter(|_| layer.layered));
            spaces.push(full);
            locals.push(local(index), space_step);
            matrices.push(matrix);
            let mut proxied = 0u8;
            let mut cursor = clip;
            while let Some(at) = cursor
                && paint_parent.is_none_or(|target| self.is_ancestor(target, at))
            {
                proxied = proxied.saturating_add(1);
                cursor = chains[local(at)];
            }
            proxies.push(proxied);
            let anchor = match (clip, root3.filter(|_| layer.layered)) {
                (Some(_), Some(root)) => anchors[local(root)],
                (Some(_), None) if proxied > 0 => [offset[0] - step[0], offset[1] - step[1]],
                _ => [0.0, 0.0],
            };
            anchors.push(anchor);
            projections.push(
                local(index),
                full.zip(root3).map(|(full, root)| {
                    let base = offsets[local(root)];
                    let lift = anchors[local(root)];
                    let base = [base[0] - lift[0], base[1] - lift[1]];
                    let origin = &self.render[root].frame;
                    paint::project(
                        &paint::shift(base[0] - origin.x, base[1] - origin.y),
                        &paint::flatten(&full),
                    )
                }),
            );
            depths.push(depth);
            flow_roots.push(flow_root);
            flow_reaches.push(flow_reach);
            lifting.push(lifts);
        }
        let mut keys: Vec<usize> = Vec::with_capacity(length);
        for (at, layer) in layers.iter().enumerate() {
            keys.push(
                layer
                    .group
                    .and_then(|group| self.render_position(group))
                    .unwrap_or(start + at),
            );
        }
        let mut contexts: Vec<(usize, Vec<usize>)> = Vec::new();
        for (at, root) in roots3.iter().enumerate() {
            let Some(root) = root.filter(|_| layers[at].layered && !hidden[at]) else {
                continue;
            };
            match contexts.iter_mut().find(|(owner, _)| *owner == root) {
                Some((_, members)) => members.push(start + at),
                None => contexts.push((root, vec![root, start + at])),
            }
        }
        let mut pieces: Vec<Vec<f32>> = vec![Vec::new(); length];
        for (root, mut members) in contexts {
            members.sort_by(|&a, &b| {
                depths[a - start]
                    .total_cmp(&depths[b - start])
                    .then(a.cmp(&b))
            });
            let planes: Vec<bsp::Plane> = members
                .iter()
                .map(|&index| {
                    let frame = &self.render[index].frame;
                    bsp::Plane {
                        matrix: spaces[index - start].unwrap_or_else(|| self.outer_3d(index, true)),
                        size: [frame.width, frame.height],
                        opaque: self.opaque(index),
                    }
                })
                .collect();
            let Some(sorted) = bsp::sort(&planes, self.render[root].id) else {
                continue;
            };
            for ((&index, first), list) in members.iter().zip(sorted.first).zip(sorted.pieces) {
                depths[index - start] = first as f32;
                pieces[index - start] = list;
            }
        }
        let mut children: Vec<Vec<usize>> = vec![Vec::new(); length];
        let mut roots = Vec::new();
        for (at, parent) in parents.iter().enumerate() {
            match parent {
                Some(parent) => children[parent - start].push(start + at),
                None => roots.push(start + at),
            }
        }
        let mut host_parents = Vec::with_capacity(length);
        let mut host_offsets = Vec::with_capacity(length);
        for at in 0..length {
            let anchor = anchors[at];
            host_parents.push(if self.is_transition_root(self.render[start + at].id) {
                None
            } else if proxies[at] > 0 {
                clips[at]
            } else {
                parents[at]
            });
            host_offsets.push([offsets[at][0] - anchor[0], offsets[at][1] - anchor[1]]);
        }
        let mut tree = PaintTree {
            start,
            layers,
            parents,
            offsets,
            clips,
            chains,
            references,
            steps,
            hidden,
            projections,
            planes,
            locals,
            keys,
            depths,
            host_parents,
            host_offsets,
            proxies,
            pieces,
            children,
            roots,
        };
        let mut children = std::mem::take(&mut tree.children);
        for list in &mut children {
            list.sort_by(|&a, &b| tree.rank(a - start, b - start));
        }
        tree.children = children;
        tree
    }

    pub fn render_subtree(&self, position: usize) -> Range<usize> {
        let owner = self.render[position].node;
        let mut end = position + 1;
        while end < self.render.len()
            && (self.render[end].node == owner
                || self
                    .parent_index(end)
                    .is_some_and(|parent| parent >= position))
        {
            end += 1;
        }
        position..end
    }

    pub(crate) fn perspective_of(&self, index: usize) -> Option<Matrix> {
        let parent = self.parent_index(index)?;
        let node = &self.render[parent];
        let style = self.style(node.style_of)?;
        paint::perspective_matrix(&style.paint, [node.frame.width, node.frame.height])
    }

    fn preserves_at(&self, index: usize) -> bool {
        self.layer(&self.render[index]).preserves
    }

    fn opaque(&self, index: usize) -> bool {
        let node = &self.render[index];
        node.id == node.node
            && node.paint == Paint::Box
            && self.style(node.style_of).is_some_and(|style| {
                style.opacity >= 1.0 && style.background_color.resolve(style.color).a >= 1.0
            })
    }

    fn outer_3d(&self, index: usize, snapped: bool) -> Matrix {
        let node = &self.render[index];
        let transform = self.local_transform(node);
        let [dx, dy] = match transform {
            Some(transform) if snapped => self.subpixel_snap(index, &transform),
            _ => [0.0, 0.0],
        };
        let mut outer = paint::translation(
            f64::from(node.frame.x + dx),
            f64::from(node.frame.y + dy),
            0.0,
        );
        if let Some(transform) = transform {
            outer = paint::multiply(&outer, &transform);
        }
        match self.perspective_of(index) {
            Some(perspective) => paint::multiply(&perspective, &outer),
            None => outer,
        }
    }

    fn matrix_3d(&self, index: usize, snapped: bool) -> Option<Matrix> {
        let node = &self.render[index];
        let parent = self.parent_index(index).filter(|&parent| {
            node.id == node.node && node.paint == Paint::Box && self.preserves_at(parent)
        })?;
        let step = self.outer_3d(index, snapped);
        Some(match self.matrix_3d(parent, snapped) {
            Some(base) => paint::multiply(&base, &step),
            None => paint::multiply(&self.outer_3d(parent, snapped), &step),
        })
    }

    pub(crate) fn local(&self, index: usize, offset: [f32; 2], space: Space) -> Projective {
        self.local_in(index, space).map_or_else(
            || paint::shift(offset[0], offset[1]),
            |local| local.at(offset),
        )
    }

    pub(crate) fn local_in(&self, index: usize, space: Space) -> Option<Local> {
        let matrix = self.local_transform(&self.render[index])?;
        let snapped = space != Space::Layout;
        if let Some(own) = self.matrix_3d(index, snapped)
            && let Some(parent) = self.parent_index(index)
            && let Some(back) = paint::invert_projective(&paint::flatten(
                &self
                    .matrix_3d(parent, snapped)
                    .unwrap_or_else(|| self.outer_3d(parent, snapped)),
            ))
        {
            return Some(Local::Fixed(paint::project(&back, &paint::flatten(&own))));
        }
        let delta = if snapped {
            self.subpixel_snap(index, &matrix)
        } else {
            [0.0, 0.0]
        };
        let perspective = self.perspective_of(index).map(|perspective| {
            match self.parent_index(index).filter(|_| space == Space::Hit) {
                Some(parent) => {
                    let [x, y] = self.subpixel_residual(parent).map(f64::from);
                    paint::multiply(
                        &paint::multiply(&paint::translation(x, y, 0.0), &perspective),
                        &paint::translation(-x, -y, 0.0),
                    )
                }
                None => perspective,
            }
        });
        Some(Local::Placed {
            matrix,
            delta,
            perspective: perspective.map(Box::new),
        })
    }

    fn subpixel_snap(&self, index: usize, local: &Matrix) -> [f32; 2] {
        let keeps = subpixel_keeps(local);
        if keeps == [true, true] {
            return [0.0, 0.0];
        }
        let origin = self.paint_offset(index);
        [0, 1].map(|axis| {
            if keeps[axis] {
                0.0
            } else {
                crate::device::round(origin[axis]) - origin[axis]
            }
        })
    }

    fn subpixel_residual(&self, index: usize) -> [f32; 2] {
        let keeps = self
            .local_transform(&self.render[index])
            .map_or([true, true], |local| subpixel_keeps(&local));
        let origin = self.paint_offset(index);
        [0, 1].map(|axis| {
            if keeps[axis] {
                origin[axis] - crate::device::round(origin[axis])
            } else {
                0.0
            }
        })
    }

    fn paint_offset(&self, index: usize) -> [f32; 2] {
        let mut origin = [0.0, 0.0];
        let mut open = [true, true];
        let mut current = index;
        loop {
            let frame = &self.render[current].frame;
            for (axis, value) in [frame.x, frame.y].into_iter().enumerate() {
                if open[axis] {
                    origin[axis] += value;
                }
            }
            let Some(parent) = self.parent_index(current) else {
                break;
            };
            if let Some(transform) = self.local_transform(&self.render[parent]) {
                let parent_keeps = subpixel_keeps(&transform);
                open = [open[0] && parent_keeps[0], open[1] && parent_keeps[1]];
            }
            if open == [false, false] {
                break;
            }
            current = parent;
        }
        origin
    }

    pub fn host_transform(&self, index: usize, slot: &Slot) -> Projective {
        let node = &self.render[index];
        if let Some(projection) = slot.projection {
            let [x, y] = slot.offset;
            return paint::project(&paint::shift(-x, -y), &projection);
        }
        if self.local_transform(node).is_none() {
            return paint::IDENTITY_PROJECTIVE;
        }
        let frame = [node.frame.x, node.frame.y];
        paint::project(
            &paint::shift(-frame[0], -frame[1]),
            &self.local(index, frame, Space::Paint),
        )
    }

    pub fn paint_layers(&mut self) -> Vec<(NodeId, u32)> {
        self.update();
        let mut out = Vec::new();
        let mut counter = 0;
        let mut ends = vec![self.main_len];
        for (_, nodes) in &self.surface_nodes {
            ends.push(ends[ends.len() - 1] + nodes.len());
        }
        for (at, &end) in ends.iter().enumerate() {
            let range = if at == 0 { 0 } else { ends[at - 1] }..end;
            let tree = self.paint_tree(range.clone());
            let mut layer_of: Vec<u32> = vec![0; range.len()];
            for index in tree.painted() {
                let layer = tree.layer(index);
                let element = self.tree().element(self.render[index].node);
                let replaced = element.is_some_and(|element| !element.svg && element.tag == "img");
                let svg_root = element.is_some_and(|element| element.svg && element.tag == "svg");
                let starts = (tree.parent(index).is_none()
                    || layer.layered
                    || layer.stacking
                    || svg_root
                    || layer.clips && !replaced)
                    && !self.is_svg_part(self.render[index].id);
                layer_of[index - range.start] = if starts {
                    counter += 1;
                    counter
                } else {
                    tree.host_parents[index - range.start]
                        .map_or(counter, |parent| layer_of[parent - range.start])
                };
                let node = &self.render[index];
                if node.id == node.node && !matches!(node.paint, Paint::Text { .. }) {
                    out.push((node.node, layer_of[index - range.start]));
                }
                if node.id == node.style_of
                    && self
                        .tree()
                        .element(node.id)
                        .is_some_and(|element| element.svg && element.tag == "svg")
                {
                    self.svg_layers(node.id, layer_of[index - range.start], &mut out);
                }
            }
        }
        out
    }

    fn svg_layers(&self, id: NodeId, layer: u32, out: &mut Vec<(NodeId, u32)>) {
        for child in self.tree().element_children(id) {
            if self.tree().element(child).is_none_or(|element| {
                !element.svg
                    || matches!(
                        element.tag.as_str(),
                        "foreignObject"
                            | "stop"
                            | "title"
                            | "desc"
                            | "metadata"
                            | "style"
                            | "script"
                    )
            }) {
                continue;
            }
            if self.render_position(child).is_none() {
                out.push((child, layer));
            }
            self.svg_layers(child, layer, out);
        }
    }
}
