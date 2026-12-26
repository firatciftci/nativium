use std::ops::Range;
use std::sync::{Arc, OnceLock};

use rustc_hash::{FxBuildHasher, FxHashMap};
use taffy::style::Overflow;

use crate::layout;
use crate::paint::{self, Projective};
use crate::pin::Pin;
use crate::stack::{self, PaintTree};
use crate::style::{self, ComputedStyle, Display};
use crate::tree::{HTML, NodeId};
use crate::vector::{Command, DisplayList, HitRule};
use crate::{Core, Role, contour, device, ffi, resizer};

const NONE: u32 = u32::MAX;

const INERT: u8 = 1;
const PRIMARY: u8 = 2;
const HIDDEN: u8 = 4;
const HOLDS_BLOCK: u8 = 8;
const TEXT: u8 = 16;
const OWNER: u8 = 32;
const MASKED: u8 = 64;

#[derive(Clone, Debug)]
struct List(Arc<DisplayList>);

impl PartialEq for List {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

type Levels = Vec<(usize, usize)>;
type Rules = FxHashMap<NodeId, (HitRule, u8)>;

#[derive(Clone, Debug, PartialEq)]
enum Drawn {
    Whole(List, Rules),
    Run(Option<(List, Rules)>, Vec<Range<usize>>, [f32; 2]),
    Group(Option<List>, Levels, bool),
    Foreign,
}

#[derive(Clone, Debug, PartialEq)]
struct Overflowing {
    inset: [f32; 4],
    radii: [f32; 8],
    contour: Option<([f32; 8], [f32; 4])>,
}

#[derive(Clone, Debug, Default, PartialEq)]
struct Rare {
    lines: Vec<[f32; 4]>,
    corners: Option<([f32; 8], [f32; 4])>,
    clip: Option<[f32; 4]>,
    overflow: Option<Overflowing>,
    shape: Option<(List, Levels)>,
    drawn: Option<Drawn>,
    borders: [f32; 4],
}

#[derive(Clone, Debug, PartialEq)]
struct Area {
    id: NodeId,
    size: [f32; 2],
    extent: Option<[f32; 4]>,
    local: Option<Arc<stack::Local>>,
}

#[derive(Clone, Debug, PartialEq)]
struct Part {
    hit: NodeId,
    home: u32,
    parent: u32,
    flags: u8,
    resizer: u8,
    touch: u8,
    rare: Option<Arc<Rare>>,
}

impl Part {
    fn has(&self, flag: u8) -> bool {
        self.flags & flag != 0
    }

    fn drawn(&self) -> Option<&Drawn> {
        self.rare.as_deref()?.drawn.as_ref()
    }

    fn has_rules(&self) -> bool {
        matches!(self.drawn(), Some(Drawn::Whole(..) | Drawn::Run(..)))
    }

    fn clips(&self, size: [f32; 2], probe: [f32; 4]) -> bool {
        let Some(rare) = &self.rare else {
            return false;
        };
        rare.clip.is_some_and(|rect| !overlaps(probe, rect))
            || rare
                .overflow
                .as_ref()
                .is_some_and(|overflow| !match overflow.contour {
                    None => within_rounded(probe, size, overflow.inset, overflow.radii),
                    Some((outer, shape)) => contour::intersects(
                        [0.0, 0.0, size[0], size[1]],
                        outer,
                        shape,
                        overflow.inset,
                        probe,
                    ),
                })
    }
}

#[derive(Debug)]
pub struct Scene {
    tree: Arc<PaintTree>,
    areas: Arc<Vec<Area>>,
    parts: Arc<Vec<OnceLock<Part>>>,
    is_whole: bool,
    pins: Vec<(usize, Pin)>,
    ranges: Vec<(NodeId, Range<usize>)>,
    modal: Option<NodeId>,
    viewport: [f32; 2],
    scale: f32,
}

const _: () = {
    const fn crosses_threads<T: Send + Sync>() {}
    crosses_threads::<Scene>();
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Hit {
    pub target: NodeId,
    pub touch: u8,
    pub(crate) index: u32,
}

pub struct Placed {
    scene: Arc<Scene>,
    root: NodeId,
    start: usize,
    placements: Vec<Projective>,
    reach: Vec<Option<[f32; 4]>>,
}

impl Scene {
    pub fn difference(&self, other: &Self) -> Option<String> {
        if !self.is_around(other) {
            return Some("the page around the boxes".to_owned());
        }
        let boxes = |scene: &Self| {
            let areas = scene.areas.iter().cloned();
            areas.zip(scene.parts.iter().cloned()).collect::<Vec<_>>()
        };
        let (left, right) = (boxes(self), boxes(other));
        let at = left
            .iter()
            .zip(&right)
            .position(|(left, right)| left != right)?;
        Some(format!("{:?} instead of {:?}", left[at], right[at]))
    }

    fn is_around(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.tree, &other.tree)
            && self.pins == other.pins
            && self.ranges == other.ranges
            && self.modal == other.modal
            && self.viewport == other.viewport
            && self.scale == other.scale
    }

    pub fn place(
        self: &Arc<Self>,
        root: NodeId,
        offset: impl Fn(NodeId) -> [f32; 2],
        played: impl Fn(NodeId) -> Option<Projective>,
    ) -> Option<Placed> {
        let range = self
            .ranges
            .iter()
            .find(|(id, _)| *id == root)
            .map(|(_, range)| range.clone())?;
        let start = range.start;
        let mut pins = self.pins.iter().peekable();
        let mut placements = Vec::with_capacity(range.len());
        for index in range.clone() {
            let area = &self.areas[index];
            let reference = self.tree.reference(index);
            let [sx, sy] = match reference {
                Some(parent) if self.areas[parent].id == HTML => [0.0, 0.0],
                Some(parent) => offset(self.areas[parent].id),
                None if area.id == HTML => offset(HTML),
                None => [0.0, 0.0],
            };
            let [ox, oy] = self.tree.step(index);
            while pins.next_if(|(at, _)| *at < index).is_some() {}
            let [px, py] = pins
                .next_if(|(at, _)| *at == index)
                .map_or([0.0, 0.0], |(_, pin)| {
                    pin.at(|at| offset(pin.scrollers[at]))
                });
            let at = [ox - sx + px, oy - sy + py];
            let step = if let Some(transform) = played(area.id) {
                paint::project(&paint::shift(at[0], at[1]), &transform)
            } else if let Some(local) = self.tree.local(index) {
                *local
            } else {
                area.local
                    .as_ref()
                    .map_or_else(|| paint::shift(at[0], at[1]), |local| local.at(at))
            };
            let placement = match reference {
                Some(parent) => paint::project(&placements[parent - start], &step),
                None => step,
            };
            placements.push(placement);
        }
        let mut reach: Vec<Option<[f32; 4]>> = vec![None; range.len()];
        for index in range.rev() {
            let placement = &placements[index - start];
            let Some([left, top, right, bottom]) = self.areas[index].extent else {
                continue;
            };
            if !paint::is_affine(placement) || self.tree.plane(index).is_some() {
                continue;
            }
            let affine = paint::affine_part(placement);
            let mut area = [
                f32::INFINITY,
                f32::INFINITY,
                f32::NEG_INFINITY,
                f32::NEG_INFINITY,
            ];
            for (cx, cy) in [(left, top), (right, top), (left, bottom), (right, bottom)] {
                let (px, py) = paint::apply(&affine, cx, cy);
                area = joined(area, [px, py, px, py]);
            }
            let mut is_bounded = true;
            for &child in self.tree.children(index) {
                let Some(inner) = reach[child - start] else {
                    is_bounded = false;
                    break;
                };
                area = joined(area, inner);
            }
            reach[index - start] = is_bounded.then_some(area);
        }
        Some(Placed {
            scene: Arc::clone(self),
            root,
            start,
            placements,
            reach,
        })
    }
}

fn joined(a: [f32; 4], b: [f32; 4]) -> [f32; 4] {
    [
        a[0].min(b[0]),
        a[1].min(b[1]),
        a[2].max(b[2]),
        a[3].max(b[3]),
    ]
}

impl Placed {
    pub fn root(&self) -> NodeId {
        self.root
    }

    pub fn walk<'a>(&'a self, core: Option<&'a Core>) -> Walk<'a> {
        Walk { placed: self, core }
    }
}

pub struct Walk<'a> {
    placed: &'a Placed,
    core: Option<&'a Core>,
}

impl Walk<'_> {
    pub fn hit(&self, x: f32, y: f32) -> Option<Hit> {
        device::with_scale(self.placed.scene.scale, || self.search_all(x, y, &mut None))
    }

    pub fn hit_page(&self, x: f32, y: f32) -> Option<Hit> {
        let within = |at: f32, extent: f32| at.round() >= 0.0 && at.round() < extent.floor();
        let [width, height] = self.placed.scene.viewport;
        if !(within(x, width) && within(y, height)) {
            return None;
        }
        self.hit(x, y).or_else(|| {
            Some(Hit {
                target: HTML,
                touch: self.part(0)?.touch,
                index: 0,
            })
        })
    }

    pub fn hit_all(&self, x: f32, y: f32) -> Vec<NodeId> {
        let mut sink = Some(Vec::new());
        device::with_scale(self.placed.scene.scale, || self.search_all(x, y, &mut sink));
        sink.unwrap_or_default()
    }

    pub(crate) fn resizer(&self, hit: Hit, x: f32, y: f32) -> Option<NodeId> {
        let mut index = self.part(hit.index as usize)?.home;
        while index != NONE {
            let at = index as usize;
            let part = self.part(at)?;
            if part.has(OWNER) {
                let area = &self.placed.scene.areas[at];
                let placement = self.placed.placements.get(at - self.placed.start)?;
                let borders = part.rare.as_ref().map_or([0.0; 4], |rare| rare.borders);
                let (lx, ly) = paint::unproject(placement, x.floor(), y.floor())?;
                return (part.resizer != 0
                    && resizer::touches(part.resizer, area.size, borders, [lx, ly]))
                .then_some(area.id);
            }
            index = part.parent;
        }
        None
    }

    fn part(&self, index: usize) -> Option<&Part> {
        let slot = self.placed.scene.parts.get(index)?;
        Some(match self.core {
            Some(core) => {
                slot.get_or_init(|| core.hit_part(index, &mut FxHashMap::default(), false))
            }
            None => slot.get()?,
        })
    }

    fn search_all(&self, x: f32, y: f32, sink: &mut Option<Vec<NodeId>>) -> Option<Hit> {
        let (x, y) = (device::layout_unit(x), device::layout_unit(y));
        let start = self.placed.start;
        let end = start + self.placed.placements.len();
        self.placed
            .scene
            .tree
            .roots
            .iter()
            .rev()
            .filter(|&&root| (start..end).contains(&root))
            .find_map(|&root| self.visit(root, x, y, sink))
    }

    fn placement(&self, index: usize) -> &Projective {
        &self.placed.placements[index - self.placed.start]
    }

    fn visit(&self, index: usize, x: f32, y: f32, sink: &mut Option<Vec<NodeId>>) -> Option<Hit> {
        let tree = &*self.placed.scene.tree;
        let side = device::scale().recip();
        let reach = self.placed.reach[index - self.placed.start];
        if reach.is_some_and(|[left, top, right, bottom]| {
            x + side < left - 1.0 || x > right + 1.0 || y + side < top - 1.0 || y > bottom + 1.0
        }) {
            return None;
        }
        let part = self.part(index)?;
        let size = self.placed.scene.areas[index].size;
        if tree.is_hidden(index) || part.has(INERT) {
            return None;
        }
        let mut clipper = tree.clip(index);
        while let Some(at) = clipper {
            let probe = clip_probe(self.placement(at), tree.layer(at).stacking, x, y);
            if self
                .part(at)?
                .clips(self.placed.scene.areas[at].size, probe)
            {
                return None;
            }
            clipper = tree.chain(at);
        }
        let placement = self.placement(index);
        let (lx, ly) = paint::unproject(placement, x, y).unwrap_or((f32::NAN, f32::NAN));
        let probe = probe(placement, x, y);
        let whole = [0.0, 0.0, size[0], size[1]];
        let rare = part.rare.as_deref();
        if rare
            .and_then(|rare| rare.shape.as_ref())
            .is_some_and(|(list, levels)| !list.0.within_box(levels, lx, ly))
            || part.has(MASKED) && !overlaps(probe, whole)
        {
            return None;
        }
        let bounds = if part.has(TEXT) {
            text_bounds(placement, size)
        } else {
            whole
        };
        let inside = overlaps(probe, bounds)
            && rare
                .and_then(|rare| rare.corners)
                .is_none_or(|(radii, shape)| {
                    if contour::is_round(shape) {
                        within_rounded(probe, size, [0.0; 4], radii)
                    } else {
                        overlaps(probe, whole)
                            && contour::intersects(whole, radii, shape, [0.0; 4], probe)
                    }
                });
        let clipped = part.has(PRIMARY)
            && part.clips(
                size,
                clip_probe(placement, tree.layer(index).stacking, x, y),
            )
            || matches!(part.drawn(), Some(Drawn::Group(list, levels, is_foreign))
            if !list.as_ref().is_some_and(|list| {
                if *is_foreign {
                    list.0.within_box(levels, lx, ly)
                } else {
                    list.0.within(levels, lx, ly)
                }
            }));
        let inside = inside
            || !clipped
                && rare.is_some_and(|rare| rare.lines.iter().any(|&line| overlaps(probe, line)));
        if let Some(Drawn::Run(list, pieces, [dx, dy])) = part.drawn() {
            let (list, rules) = list.as_ref().filter(|_| inside && !part.has(HIDDEN))?;
            let commands = pieces
                .iter()
                .flat_map(|piece| &list.0.commands[piece.clone()]);
            return self
                .drawn_at(list, rules, commands, lx + dx, ly + dy)
                .and_then(|hit| report(sink, hit));
        }
        let children = if clipped { &[] } else { tree.children(index) };
        let split = children.partition_point(|&child| tree.layer(child).order < 0);
        let (below, above) = children.split_at(split);
        if let Some(hit) = self.search(above, x, y, sink) {
            return Some(hit);
        }
        let stacking = tree.layer(index).stacking;
        if stacking && let Some(hit) = self.search(below, x, y, sink) {
            return Some(hit);
        }
        if !clipped
            && !part.has(HIDDEN)
            && let Some(Drawn::Whole(list, rules)) = part.drawn()
            && let Some(shape) = self.drawn_at(list, rules, &list.0.commands, lx, ly)
            && let Some(hit) = report(sink, shape)
        {
            return Some(hit);
        }
        if inside
            && (!part.has(HIDDEN) || part.has(HOLDS_BLOCK))
            && part.hit != NONE
            && let Some(hit) = report(
                sink,
                Hit {
                    target: part.hit,
                    touch: part.touch,
                    index: index as u32,
                },
            )
        {
            return Some(hit);
        }
        if stacking {
            None
        } else {
            self.search(below, x, y, sink)
        }
    }

    fn search(
        &self,
        list: &[usize],
        x: f32,
        y: f32,
        sink: &mut Option<Vec<NodeId>>,
    ) -> Option<Hit> {
        let tree = &*self.placed.scene.tree;
        let mut end = list.len();
        while end > 0 {
            let key = tree.key(list[end - 1]);
            let begin = list[..end]
                .iter()
                .rposition(|&child| tree.key(child) != key)
                .map_or(0, |at| at + 1);
            let run = &list[begin..end];
            end = begin;
            if run.len() == 1 || run.iter().all(|&child| tree.plane(child).is_none()) {
                if let Some(hit) = run
                    .iter()
                    .rev()
                    .find_map(|&child| self.visit(child, x, y, sink))
                {
                    return Some(hit);
                }
                continue;
            }
            let depth = |child: usize| {
                tree.plane(child).map_or(0.0, |plane| {
                    let (lx, ly) =
                        paint::unproject(self.placement(child), x, y).unwrap_or((0.0, 0.0));
                    let (lx, ly) = (f64::from(lx), f64::from(ly));
                    let z = plane[2] * lx + plane[6] * ly + plane[14];
                    let w = plane[3] * lx + plane[7] * ly + plane[15];
                    if w > 1e-9 { z / w } else { f64::NEG_INFINITY }
                })
            };
            if sink.is_some() {
                let mut order: Vec<(f64, usize)> = run
                    .iter()
                    .rev()
                    .map(|&child| (depth(child), child))
                    .collect();
                order.sort_by(|left, right| right.0.total_cmp(&left.0));
                for (_, child) in order {
                    self.visit(child, x, y, sink);
                }
                continue;
            }
            let mut best: Option<(f64, Hit)> = None;
            for &child in run.iter().rev() {
                let Some(hit) = self.visit(child, x, y, sink) else {
                    continue;
                };
                let depth = depth(child);
                if best.is_none_or(|(top, _)| depth > top) {
                    best = Some((depth, hit));
                }
            }
            if let Some((_, hit)) = best {
                return Some(hit);
            }
        }
        None
    }

    fn drawn_at<'a>(
        &self,
        list: &List,
        rules: &Rules,
        commands: impl IntoIterator<Item = &'a Command>,
        x: f32,
        y: f32,
    ) -> Option<Hit> {
        let target = list.0.hit(commands, x, y, |shape| match self.core {
            Some(core) => core.hit_rule(shape),
            None => rules.get(&shape).map(|&(rule, _)| rule),
        })?;
        Some(Hit {
            target,
            touch: match self.core {
                Some(core) => core.touch_of(target, &mut FxHashMap::default()),
                None => rules.get(&target)?.1,
            },
            index: NONE,
        })
    }
}

fn report(sink: &mut Option<Vec<NodeId>>, hit: Hit) -> Option<Hit> {
    match sink {
        Some(list) => {
            if !list.contains(&hit.target) {
                list.push(hit.target);
            }
            None
        }
        None => Some(hit),
    }
}

fn probe(placement: &Projective, x: f32, y: f32) -> [f32; 4] {
    let side = device::scale().recip();
    let mut bounds = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
    for (cx, cy) in [(x, y), (x + side, y), (x, y + side), (x + side, y + side)] {
        let Some((lx, ly)) = paint::unproject(placement, cx, cy) else {
            return [f32::NAN; 4];
        };
        bounds = joined(bounds, [lx, ly, lx, ly]);
    }
    [
        device::floor_unit(bounds[0]),
        device::floor_unit(bounds[1]),
        -device::floor_unit(-bounds[2]),
        -device::floor_unit(-bounds[3]),
    ]
}

fn clip_probe(placement: &Projective, stacking: bool, x: f32, y: f32) -> [f32; 4] {
    let mut probe = probe(placement, x, y);
    if stacking && paint::is_affine(placement) {
        let shift = [6, 7].map(|at| device::round(placement[at]) - placement[at]);
        for (at, value) in probe.iter_mut().enumerate() {
            *value -= shift[at % 2];
        }
    }
    probe
}

fn text_bounds(placement: &Projective, [width, height]: [f32; 2]) -> [f32; 4] {
    if placement[..6] != [1.0, 0.0, 0.0, 0.0, 1.0, 0.0] || placement[8] != 1.0 {
        return [0.0, 0.0, width, height];
    }
    let [x, y] = [placement[6], placement[7]];
    [
        (device::round(x) - x).max(0.0),
        (device::round(y) - y).max(0.0),
        (device::round(x + width) - x).min(width),
        device::round(y + height) - y,
    ]
}

fn overlaps(probe: [f32; 4], rect: [f32; 4]) -> bool {
    let unit = |value: f32| (value * device::units()).round();
    let [x0, y0, x1, y1] = probe.map(unit);
    let [left, top, right, bottom] = rect.map(unit);
    left < right && top < bottom && x0 < right && x1 > left && y0 < bottom && y1 > top
}

fn within_rounded(probe: [f32; 4], size: [f32; 2], edges: [f32; 4], radii: [f32; 8]) -> bool {
    let (left, top) = (edges[3], edges[0]);
    let (right, bottom) = (size[0] - edges[1], size[1] - edges[2]);
    if !overlaps(probe, [left, top, right, bottom]) {
        return false;
    }
    let corners = [
        (left, top, radii[0], radii[1], 1.0, 1.0),
        (right, top, radii[2], radii[3], -1.0, 1.0),
        (right, bottom, radii[4], radii[5], -1.0, -1.0),
        (left, bottom, radii[6], radii[7], 1.0, -1.0),
    ];
    corners.iter().all(|&(cx, cy, rx, ry, sx, sy)| {
        if rx <= 0.0 || ry <= 0.0 {
            return true;
        }
        let (ox, oy) = (cx + sx * rx, cy + sy * ry);
        let lx = ox.clamp(probe[0], probe[2]);
        let ly = oy.clamp(probe[1], probe[3]);
        let (dx, dy) = ((lx - ox) * sx, (ly - oy) * sy);
        if dx >= 0.0 || dy >= 0.0 {
            return true;
        }
        (dx / rx).powi(2) + (dy / ry).powi(2) <= 1.0
    })
}

impl Core {
    pub(crate) fn hit_scene(&self, previous: Option<(&Arc<Scene>, &[usize])>) -> Arc<Scene> {
        if let Some(scene) = self.hits.borrow().as_ref().filter(|scene| scene.is_whole) {
            return Arc::clone(scene);
        }
        let scene = previous
            .and_then(|(scene, positions)| self.patched(scene, positions))
            .unwrap_or_else(|| self.whole_hits());
        self.hits.replace(Some(Arc::clone(&scene)));
        scene
    }

    pub fn whole_hits(&self) -> Arc<Scene> {
        let mut touches = FxHashMap::with_capacity_and_hasher(self.render.len(), FxBuildHasher);
        let parts = (0..self.render.len())
            .map(|index| OnceLock::from(self.hit_part(index, &mut touches, true)))
            .collect();
        Arc::new(self.scene(self.hit_areas(), Arc::new(parts), true))
    }

    pub(crate) fn placed_scene(&self, root: NodeId) -> Option<std::rc::Rc<Placed>> {
        if let Some(placed) = self.placed.borrow().iter().find(|it| it.root() == root) {
            return Some(std::rc::Rc::clone(placed));
        }
        let scene = Arc::clone(self.hits.borrow_mut().get_or_insert_with(|| {
            let parts = std::iter::repeat_with(OnceLock::new)
                .take(self.render.len())
                .collect();
            Arc::new(self.scene(self.hit_areas(), Arc::new(parts), false))
        }));
        let placed = std::rc::Rc::new(scene.place(
            root,
            |id| {
                let (x, y) = self.scroll_offset(id);
                [x, y]
            },
            |_| None,
        )?);
        self.placed.borrow_mut().push(std::rc::Rc::clone(&placed));
        Some(placed)
    }

    fn hit_areas(&self) -> Arc<Vec<Area>> {
        Arc::new(
            (0..self.render.len())
                .map(|index| self.hit_area(index))
                .collect(),
        )
    }

    fn hit_area(&self, index: usize) -> Area {
        let node = &self.render[index];
        let size = [node.frame.width, node.frame.height];
        let is_drawn = self.members.contains_key(&node.id) || self.drawings.contains_key(&node.id);
        Area {
            id: node.id,
            size,
            extent: (!is_drawn).then(|| {
                self.hit_lines(node)
                    .fold([0.0, 0.0, size[0], size[1]], joined)
            }),
            local: self.local_in(index, stack::Space::Hit).map(Arc::new),
        }
    }

    fn scene(
        &self,
        areas: Arc<Vec<Area>>,
        parts: Arc<Vec<OnceLock<Part>>>,
        is_whole: bool,
    ) -> Scene {
        let mut pins: Vec<(usize, Pin)> = self
            .pins
            .keys()
            .filter_map(|id| {
                let index = *self.render_index.get(id)?;
                Some((index, self.pin_of(index, true)?))
            })
            .collect();
        pins.sort_unstable_by_key(|(index, _)| *index);
        let mut ranges = vec![(HTML, 0..self.main_len)];
        for (id, nodes) in &self.surface_nodes {
            let start = ranges[ranges.len() - 1].1.end;
            ranges.push((*id, start..start + nodes.len()));
        }
        Scene {
            tree: self.shared_paint_tree(0..self.render.len()),
            areas,
            parts,
            is_whole,
            pins,
            ranges,
            modal: self.top_modal(),
            viewport: [self.env.width, self.env.height],
            scale: device::scale(),
        }
    }

    fn patched(&self, previous: &Arc<Scene>, positions: &[usize]) -> Option<Arc<Scene>> {
        if previous.areas.len() != self.render.len()
            || !previous
                .areas
                .iter()
                .zip(&self.render)
                .all(|(area, node)| area.id == node.id)
            || previous.modal != self.top_modal()
            || previous.scale != device::scale()
        {
            return None;
        }
        let mut touches = FxHashMap::default();
        let mut areas = Arc::clone(&previous.areas);
        let mut parts = Arc::clone(&previous.parts);
        let mut changed = vec![false; self.render.len()];
        for &index in positions {
            let mut at = Some(index);
            while let Some(index) = at.filter(|&index| !changed[index]) {
                changed[index] = true;
                at = self.parent_index(index);
            }
        }
        for (index, is_changed) in changed.into_iter().enumerate() {
            if !is_changed && !previous.parts[index].get().is_some_and(Part::has_rules) {
                continue;
            }
            let area = self.hit_area(index);
            if area != areas[index] {
                Arc::make_mut(&mut areas)[index] = area;
            }
            let part = self.hit_part(index, &mut touches, true);
            let before = parts[index].get()?;
            if part.touch != before.touch {
                return None;
            }
            if part != *before {
                Arc::make_mut(&mut parts)[index] = OnceLock::from(part);
            }
        }
        let scene = self.scene(areas, parts, true);
        let is_same = Arc::ptr_eq(&scene.areas, &previous.areas)
            && Arc::ptr_eq(&scene.parts, &previous.parts)
            && scene.is_around(previous);
        Some(if is_same {
            Arc::clone(previous)
        } else {
            Arc::new(scene)
        })
    }

    fn hit_part(&self, index: usize, touches: &mut FxHashMap<NodeId, u8>, is_whole: bool) -> Part {
        let node = &self.render[index];
        let style = self.style(node.style_of);
        let is_primary = node.id == node.style_of;
        let size = [node.frame.width, node.frame.height];
        let member = self.members.get(&node.id);
        let drawing = self.drawings.get(&node.id);
        let cut = match node.paint {
            layout::Paint::Box => self.layout.cut(node.id),
            _ => 0,
        };
        let styled = self.tree.unproxied(node.style_of);
        let slotted = node.node != node.style_of
            && self
                .tree
                .get(node.node)
                .is_some_and(|text| text.slot.is_some());
        let target = self.tree.originating(if slotted {
            self.tree.dom_parent(node.node).unwrap_or(styled)
        } else {
            styled
        });
        let takes = style.is_some_and(|style| {
            style.visible
                && style.pointer_events != 1
                && !(node.node == node.style_of
                    && matches!(
                        style.display,
                        Display::TableRowGroup
                            | Display::TableHeaderGroup
                            | Display::TableFooterGroup
                            | Display::TableRow
                            | Display::TableColumn
                            | Display::TableColumnGroup
                    ))
        }) && !matches!(member, Some(member) if matches!(member.role, Role::Group { .. }))
            && !self.is_blocked(styled);
        let mut flags = 0;
        for (flag, is_set) in [
            (
                INERT,
                node.id == node.node
                    && self
                        .tree
                        .element(node.node)
                        .is_some_and(|element| element.attr("inert").is_some()),
            ),
            (
                PRIMARY,
                is_primary && node.id != HTML && !self.tree.is_body(node.id),
            ),
            (HIDDEN, node.hidden),
            (
                HOLDS_BLOCK,
                matches!(node.paint, layout::Paint::Inline { cut } if cut & layout::BLOCK_LINE != 0),
            ),
            (TEXT, matches!(node.paint, layout::Paint::Text { .. })),
            (
                OWNER,
                is_primary && (node.id == HTML || style.is_some_and(owns_resizer)),
            ),
            (MASKED, is_primary && self.html_masks.contains_key(&node.id)),
        ] {
            if is_set {
                flags |= flag;
            }
        }
        let resizer = if is_primary { self.resizer(node.id) } else { 0 };
        let corners = style
            .filter(|_| is_primary || cut != 0)
            .map(|style| {
                let radii = ffi::corner_radii(style, size[0], size[1], |corner| {
                    layout::corner_cut(cut, corner)
                });
                (radii, style.paint.corner_shape)
            })
            .filter(|(radii, shape)| {
                radii.iter().any(|&radius| radius > 0.0) || !contour::is_round(*shape)
            });
        let rare = Rare {
            lines: if is_primary || cut != 0 {
                self.hit_lines(node)
                    .filter(|&[left, top, right, bottom]| {
                        corners.is_some()
                            || left < 0.0
                            || top < 0.0
                            || right > size[0]
                            || bottom > size[1]
                    })
                    .collect()
            } else {
                Vec::new()
            },
            corners,
            clip: style
                .and_then(ComputedStyle::clip_rect)
                .map(|[top, right, bottom, left]| {
                    [
                        left.unwrap_or(0.0),
                        top.unwrap_or(0.0),
                        right.unwrap_or(size[0]),
                        bottom.unwrap_or(size[1]),
                    ]
                }),
            overflow: style.and_then(|style| {
                let (inset, radii) = self.overflow_clip(node, style)?;
                let shape = style.paint.corner_shape;
                let is_plain =
                    contour::is_round(shape) || radii.iter().all(|&radius| radius <= 0.0);
                Some(Overflowing {
                    inset,
                    radii,
                    contour: (!is_plain)
                        .then(|| (ffi::corner_radii(style, size[0], size[1], |_| false), shape)),
                })
            }),
            shape: self
                .html_clips
                .get(&node.id)
                .filter(|_| is_primary)
                .map(|html| (List(Arc::clone(&html.clip.list)), html.clip.levels.clone())),
            drawn: match member.map(|member| (member, &member.role)) {
                Some((member, Role::Run { pieces, .. })) => Some(Drawn::Run(
                    self.shared_list(member.svg)
                        .map(|list| self.ruled(list, touches, is_whole)),
                    pieces.clone(),
                    [member.frame.x, member.frame.y],
                )),
                Some((member, Role::Group { clips, .. })) => Some(Drawn::Group(
                    self.shared_list(member.svg)
                        .map(|list| List(Arc::clone(list))),
                    clips.clone(),
                    member.node != node.id
                        && self
                            .tree
                            .element(member.node)
                            .is_some_and(|element| element.tag == "foreignObject"),
                )),
                Some((_, Role::Foreign { .. })) => Some(Drawn::Foreign),
                None => drawing
                    .filter(|drawing| drawing.members.is_empty())
                    .and_then(|_| self.shared_list(node.id))
                    .map(|list| {
                        let (list, rules) = self.ruled(list, touches, is_whole);
                        Drawn::Whole(list, rules)
                    }),
            },
            borders: style.filter(|_| resizer != 0).map_or([0.0; 4], |style| {
                [0, 1, 2, 3].map(|side| style.border(side))
            }),
        };
        Part {
            hit: if takes { target } else { NONE },
            home: self.place_in_render(target),
            parent: node
                .parent
                .map_or(NONE, |parent| self.place_in_render(parent)),
            flags,
            resizer,
            touch: self.touch_of(target, touches),
            rare: (rare != Rare::default()).then(|| Arc::new(rare)),
        }
    }

    fn place_in_render(&self, id: NodeId) -> u32 {
        self.render_index
            .get(&id)
            .map_or(NONE, |&index| index as u32)
    }

    fn ruled(
        &self,
        list: &Arc<DisplayList>,
        touches: &mut FxHashMap<NodeId, u8>,
        is_whole: bool,
    ) -> (List, Rules) {
        let mut rules = Rules::default();
        for command in list.commands.iter().filter(|_| is_whole) {
            if let Command::Shape { node, .. }
            | Command::Picture { node, .. }
            | Command::Text { node, .. } = command
                && *node != NONE
                && !rules.contains_key(node)
                && let Some(rule) = self.hit_rule(*node)
            {
                rules.insert(*node, (rule, self.touch_of(*node, touches)));
            }
        }
        (List(Arc::clone(list)), rules)
    }

    pub(crate) fn touch_of(&self, id: NodeId, touches: &mut FxHashMap<NodeId, u8>) -> u8 {
        let mut chain = Vec::new();
        let mut current = Some(id);
        let mut action = style::TOUCH_AUTO;
        while let Some(node) = current {
            if let Some(&known) = touches.get(&node) {
                action = known;
                break;
            }
            let style = self.style(node);
            chain.push((
                node,
                style.map_or(style::TOUCH_AUTO, |style| style.touch_action),
            ));
            if node != HTML
                && !self.tree.is_body(node)
                && style.is_some_and(|style| {
                    style.overflow_x == Overflow::Scroll || style.overflow_y == Overflow::Scroll
                })
            {
                break;
            }
            current = self.tree.get(node).and_then(|node| node.parent);
        }
        for (node, own) in chain.into_iter().rev() {
            action &= own;
            touches.insert(node, action);
        }
        action
    }
}

fn owns_resizer(style: &ComputedStyle) -> bool {
    style.position != style::Position::Static
        || style.overflow_x != Overflow::Visible
        || style.overflow_y != Overflow::Visible
        || style.paint.has_transform()
        || style.opacity < 1.0
}
