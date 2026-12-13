use std::rc::Rc;

use taffy::style::{AvailableSpace, BoxSizing, Display as TaffyDisplay, Position as TaffyPosition};
use taffy::{
    LayoutInput, LayoutOutput, MaybeResolve, OofCandidates, OofPositioningArea, Point,
    RequestedAxis, RunMode, Size, SizingMode,
};

use super::{Content, EdgePaint, Layout, Part, TablePaint, edges, resolve_calc};
use crate::multicol::{Break, Multicol};
use crate::style::{BorderStyle, ComputedStyle};
use crate::values::Rgba;

const EPSILON: f32 = 0.01;

pub(super) const UNTAGGED: u64 = u64::MAX;

#[derive(Clone, Copy)]
pub(super) struct Frag {
    pub container: usize,
    pub origin: (f32, f32),
    pub item: usize,
    pub pin: Option<usize>,
    pub shift: (f32, f32),
    pub lane: Option<usize>,
}

#[derive(Clone)]
pub(super) struct Piece {
    pub segment: usize,
    pub x: f32,
    pub y: f32,
    pub height: f32,
    pub from: f32,
    pub span: [f32; 2],
    pub cut: u8,
}

impl Frag {
    pub fn tag(&self, segment: usize) -> u64 {
        ((self.container as u64) << 32) | segment as u64
    }

    pub fn with_pin(self, pin: Option<usize>) -> Self {
        Self {
            pin: pin.or(self.pin),
            ..self
        }
    }

    pub fn pieces(
        &self,
        columns: &Columns,
        x: f32,
        y: f32,
        height: f32,
        clone: bool,
        fill: bool,
    ) -> Vec<Piece> {
        let flow = y - self.origin.1;
        let base = self.origin.1 + self.shift.1;
        if columns.segments.is_empty() {
            return vec![Piece {
                segment: 0,
                x: x + self.shift.0,
                y: y + self.shift.1,
                height,
                from: flow,
                span: [flow, flow + height],
                cut: 0,
            }];
        }
        let start = |segment: usize| columns.start(segment, self.lane);
        let content = |segment: usize, at: f32| {
            let found = columns.segments[segment];
            found.top + found.lead + (at - start(segment))
        };
        let x_of = |segment: usize| x + columns.segments[segment].dx + self.shift.0;
        if let Some(pin) = self.pin {
            return vec![Piece {
                segment: pin,
                x: x_of(pin),
                y: base + content(pin, flow),
                height,
                from: flow,
                span: [flow, flow + height],
                cut: 0,
            }];
        }
        let range = columns.segments_of(self.item, self.lane, flow, flow + height);
        let (first, last) = (*range.start(), *range.end());
        let outer = |at: f32, edge: fn(&(f32, f32, f32, f32)) -> f32| -> f32 {
            columns
                .clones
                .iter()
                .filter(|clone| clone.0 < flow - EPSILON && clone.0 < at && at < clone.1)
                .map(edge)
                .sum()
        };
        range
            .map(|segment| {
                let found = columns.segments[segment];
                let next = if segment + 1 < columns.segments.len() {
                    start(segment + 1)
                } else {
                    f32::INFINITY
                };
                let top = if segment == first {
                    content(segment, flow)
                } else {
                    found.top + outer(start(segment) + EPSILON, |clone| clone.2)
                };
                let bottom = if segment == last {
                    content(segment, flow + height)
                } else if fill {
                    found.top + found.height - outer(next - EPSILON, |clone| clone.3)
                } else {
                    (found.top + found.height).min(content(segment, next))
                };
                let cut = if clone {
                    0
                } else {
                    (if segment > first { super::CUT_TOP } else { 0 })
                        | if segment < last { super::CUT_BOTTOM } else { 0 }
                };
                Piece {
                    segment,
                    x: x_of(segment),
                    y: base + top,
                    height: (bottom - top).max(0.0),
                    from: start(segment) + top - found.top - found.lead,
                    span: [
                        if segment == first {
                            flow
                        } else {
                            start(segment)
                        },
                        if segment == last { flow + height } else { next },
                    ],
                    cut,
                }
            })
            .collect()
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Segment {
    pub start: f32,
    pub top: f32,
    pub height: f32,
    pub dx: f32,
    pub lead: f32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Columns {
    pub segments: Vec<Segment>,
    pub items: Vec<(Vec<usize>, usize, usize)>,
    pub clones: Vec<(f32, f32, f32, f32)>,
    pub lanes: Vec<(usize, usize, f32)>,
    pub boxes: Vec<[f32; 4]>,
}

impl Columns {
    pub fn item_of(&self, child: usize) -> usize {
        self.items
            .iter()
            .position(|(children, _, _)| children.contains(&child))
            .unwrap_or(0)
    }

    pub fn has_lane(&self, b: usize) -> bool {
        self.lanes.iter().any(|&(lane, _, _)| lane == b)
    }

    pub fn start(&self, segment: usize, lane: Option<usize>) -> f32 {
        lane.and_then(|lane| {
            self.lanes
                .iter()
                .find(|&&(owner, at, _)| owner == lane && at == segment)
        })
        .map_or(self.segments[segment].start, |&(_, _, start)| start)
    }

    pub fn segment_at(&self, item: usize, lane: Option<usize>, y: f32) -> usize {
        let Some(&(_, from, to)) = self.items.get(item) else {
            return 0;
        };
        let mut found = from;
        for index in from..to {
            if self.start(index, lane) <= y + EPSILON {
                found = index;
            }
        }
        found.min(self.segments.len().saturating_sub(1))
    }

    pub fn segments_of(
        &self,
        item: usize,
        lane: Option<usize>,
        top: f32,
        bottom: f32,
    ) -> std::ops::RangeInclusive<usize> {
        let first = self.segment_at(item, lane, top);
        let last = self.segment_at(item, lane, (bottom - 2.0 * EPSILON).max(top));
        first..=last.max(first)
    }
}

#[derive(Clone, Copy)]
struct Point_ {
    pos: f32,
    end: f32,
    forced: bool,
    avoid: bool,
    orphan: f32,
    lead: f32,
    tail: f32,
}

impl Point_ {
    fn avoided(&self, start: f32) -> bool {
        self.avoid || self.orphan < start - EPSILON
    }
}

#[derive(Default)]
struct Flow {
    used: Option<Rc<str>>,
    names: Vec<(f32, Option<Rc<str>>)>,
    points: Vec<Point_>,
    clones: Vec<(f32, f32, f32, f32)>,
    slices: Vec<(f32, f32, bool)>,
    rows: Vec<Row>,
    tallest: f32,
    end: f32,
    total: f32,
}

struct Row {
    owner: usize,
    origin: f32,
    top: f32,
    bottom: f32,
    lanes: Vec<Lane>,
}

struct Lane {
    b: usize,
    top: f32,
    bottom: f32,
    flow: Flow,
}

impl Lane {
    fn slice_at(&self, start: f32, target: f32, avoided: bool) -> bool {
        self.flow.slices.iter().any(|&(from, to, avoid)| {
            from.max(start) < target - EPSILON && to > target + EPSILON && (avoided || !avoid)
        })
    }

    fn cut(&self, start: f32, room: f32, strict: bool) -> Option<f32> {
        let limit = start + room + EPSILON;
        if self.bottom <= limit {
            return None;
        }
        let target = start + room;
        if self.slice_at(start, target, !strict) {
            return Some(target);
        }
        let fitting = |point: &&Point_| point.pos > start + EPSILON && point.end <= limit;
        let good = self
            .flow
            .points
            .iter()
            .rfind(|point| fitting(point) && (!point.avoided(start) || point.forced));
        let any = self.flow.points.iter().rfind(fitting);
        let chosen = if strict { good } else { good.or(any) };
        Some(chosen.map_or(start.max(self.top), |point| point.pos))
    }

    fn need(&self, start: f32, room: f32) -> f32 {
        let limit = start + room + EPSILON;
        self.flow
            .points
            .iter()
            .find(|point| point.pos > start + EPSILON && point.end > limit)
            .map_or(self.bottom, |point| point.end)
            - start
            - room
    }
}

impl Flow {
    fn edges(&self, at: f32) -> (f32, f32) {
        let mut edges = (0.0, 0.0);
        for &(top, bottom, lead, tail) in &self.clones {
            if top + EPSILON < at && at < bottom - EPSILON {
                edges.0 += lead;
                edges.1 += tail;
            }
        }
        edges
    }
}

struct Fill {
    columns: Vec<[f32; 2]>,
    leads: Vec<f32>,
    lanes: Vec<(usize, usize, f32)>,
    shortage: f32,
    overflowed: bool,
}

fn fill(flow: &Flow, height: f32, strict: bool) -> Fill {
    fill_pages(flow, &|_, _| height, strict)
}

fn fill_pages(flow: &Flow, height: &dyn Fn(usize, f32) -> f32, strict: bool) -> Fill {
    let mut columns = Vec::new();
    let mut leads = Vec::new();
    let mut lanes: Vec<(usize, usize, f32)> = Vec::new();
    let mut shortage = f32::INFINITY;
    let mut overflowed = false;
    let mut start = 0.0f32;
    let mut lead = 0.0f32;
    let mut short = |need: f32| {
        if need > EPSILON {
            shortage = shortage.min(need);
        }
    };
    loop {
        leads.push(lead);
        let room = height(leads.len() - 1, start) - lead;
        let limit = start + room + EPSILON;
        let pending = flow
            .points
            .iter()
            .any(|point| point.forced && point.pos > start + EPSILON);
        if flow.end <= limit && !pending || columns.len() > 1000 {
            columns.push([start, flow.end]);
            break;
        }
        let target = start + room - flow.edges(start + room).1;
        let slice = |avoided: bool| {
            flow.slices
                .iter()
                .find(|&&(from, to, avoid)| {
                    from.max(start) < target - EPSILON
                        && to > target + EPSILON
                        && (avoided || !avoid)
                })
                .filter(|&&(from, _, _)| {
                    !flow.points.iter().any(|point| {
                        point.forced && point.pos > start + EPSILON && point.pos <= from
                    })
                })
                .is_some()
        };
        let lane_start = |lane: &Lane| {
            lanes
                .iter()
                .rev()
                .find(|&&(owner, column, _)| owner == lane.b && column == columns.len())
                .map_or(start, |&(_, _, at)| at)
        };
        if let Some(row) = flow.rows.iter().find(|row| {
            row.top < target - EPSILON
                && row.bottom > target + EPSILON
                && !flow.points.iter().any(|point| {
                    point.forced && point.pos > start + EPSILON && point.pos <= row.top + EPSILON
                })
        }) {
            let cuts: Vec<(&Lane, f32, Option<f32>)> = row
                .lanes
                .iter()
                .map(|lane| {
                    let from = lane_start(lane);
                    (lane, from, lane.cut(from, room, strict))
                })
                .collect();
            let progressed = cuts
                .iter()
                .any(|&(lane, from, cut)| cut.is_none_or(|cut| cut > from.max(lane.top) + EPSILON));
            if progressed || row.top <= start + EPSILON {
                let mut remaining = 0.0f32;
                for &(lane, from, cut) in &cuts {
                    if let Some(cut) = cut {
                        remaining = remaining.max(lane.bottom - cut);
                        short(lane.need(from, room));
                    }
                }
                overflowed |= !progressed;
                let next = (row.bottom - remaining).max(start + EPSILON);
                columns.push([start, target]);
                for &(lane, _, cut) in &cuts {
                    if let Some(cut) = cut {
                        lanes.push((lane.b, columns.len(), cut));
                    }
                }
                start = next;
                lead = 0.0;
                continue;
            }
        }
        if target < flow.end && slice(false) {
            columns.push([start, target]);
            start = target;
            lead = flow.edges(target).0;
            continue;
        }
        let after: Vec<&Point_> = flow
            .points
            .iter()
            .filter(|point| point.pos > start + EPSILON)
            .collect();
        let forced = after
            .iter()
            .find(|point| point.forced)
            .filter(|point| point.end <= limit);
        let good = after
            .iter()
            .take_while(|point| point.end <= limit)
            .filter(|point| {
                point.end + point.tail <= limit && (!point.avoided(start) || point.forced)
            })
            .last();
        let any = after
            .iter()
            .take_while(|point| point.end <= limit)
            .filter(|point| point.end + point.tail <= limit)
            .last();
        let chosen = match forced {
            Some(point) => Some(**point),
            None if strict => good.map(|point| **point),
            None => good.or(any).map(|point| **point),
        };
        let chosen = match chosen {
            Some(point) => {
                if !point.forced {
                    let next = after
                        .iter()
                        .find(|next| {
                            next.end + next.tail > limit && (!strict || !next.avoided(start))
                        })
                        .map_or(flow.end, |next| next.end + next.tail);
                    short(next - start - room);
                }
                point
            }
            None if !strict && target < flow.end && slice(true) => {
                columns.push([start, target]);
                start = target;
                lead = flow.edges(target).0;
                continue;
            }
            None => {
                let next = after
                    .iter()
                    .find(|point| !strict || !point.avoided(start) || point.forced);
                let need = next.map_or(flow.end, |point| point.end + point.tail);
                short(need - start - room);
                overflowed = true;
                match next {
                    Some(point) => **point,
                    None => {
                        columns.push([start, flow.end]);
                        break;
                    }
                }
            }
        };
        columns.push([start, chosen.end]);
        start = chosen.pos;
        lead = chosen.lead;
    }
    Fill {
        columns,
        leads,
        lanes,
        shortage,
        overflowed,
    }
}

fn balance(flow: &Flow, count: usize, max: Option<f32>) -> (f32, Fill) {
    let mut height =
        crate::device::ceil_unit(f64::from(flow.total) / count as f64).max(flow.tallest);
    if let Some(max) = max {
        height = height.min(max);
    }
    for _ in 0..200 {
        let attempt = fill(flow, height, true);
        if attempt.columns.len() <= count && !attempt.overflowed {
            return (height, attempt);
        }
        let mut step = attempt.shortage;
        if attempt.columns.len() > count {
            let extra: f32 = attempt.columns[count..]
                .iter()
                .map(|column| column[1] - column[0])
                .sum();
            step = step.min(extra.max(crate::device::units().recip()));
        }
        if !step.is_finite() {
            break;
        }
        let next = height + step;
        if let Some(max) = max
            && next > max
        {
            return (max, fill(flow, max, false));
        }
        height = next;
    }
    (height, fill(flow, height, false))
}

pub(super) fn used_columns(
    content: f32,
    width: Option<f32>,
    count: Option<u32>,
    gap: f32,
) -> (usize, f32) {
    let fit = |width: f32| ((content + gap) / (width + gap)).floor().max(1.0) as usize;
    let count = match (width, count) {
        (None, Some(count)) => count as usize,
        (Some(width), None) => fit(width),
        (Some(width), Some(count)) => (count as usize).min(fit(width)),
        (None, None) => 1,
    };
    let column = ((content + gap) / count as f32 - gap).max(0.0);
    (count, crate::device::floor_unit(column))
}

fn stronger(a: Break, b: Break, pages: bool) -> Break {
    let rank = |value: Break| {
        if value.forces(pages) {
            2
        } else {
            u8::from(value.avoids(pages))
        }
    };
    if rank(b) > rank(a) { b } else { a }
}

impl Layout<'_> {
    pub(super) fn is_multicol(&self, b: usize) -> bool {
        let node = &self.state.boxes[b];
        node.content == Content::Flow
            && !node.children.is_empty()
            && matches!(
                node.style.display,
                TaffyDisplay::Block | TaffyDisplay::FlowRoot
            )
            && node
                .element
                .filter(|&id| id == node.style_of)
                .and_then(|id| self.style(id))
                .is_some_and(|style| style.multicol.is_container())
    }

    fn box_style(&self, b: usize) -> Option<&ComputedStyle> {
        let node = &self.state.boxes[b];
        node.element
            .or(Some(node.style_of))
            .and_then(|id| self.style(id))
    }

    pub(super) fn is_monolithic(&self, b: usize) -> bool {
        let node = &self.state.boxes[b];
        if !matches!(
            node.content,
            Content::Flow | Content::Inline | Content::Table
        ) || !matches!(
            node.style.display,
            TaffyDisplay::Block | TaffyDisplay::FlowRoot | TaffyDisplay::Flex | TaffyDisplay::Grid
        ) || node.style.overflow.x.is_scroll_container()
            || node.style.overflow.y.is_scroll_container()
            || node.style.float != taffy::Float::None
            || node.columns.is_some()
        {
            return true;
        }
        node.element
            .filter(|&id| id == node.style_of)
            .and_then(|id| self.style(id))
            .is_some_and(|style| {
                crate::container::used_contain(style, false) & crate::container::CONTAIN_SIZE != 0
            })
    }

    fn gather(&self, b: usize, top: f32, avoid: bool, flow: &mut Flow) {
        let node = &self.state.boxes[b];
        let parallel = node.part == Part::Row
            || matches!(node.style.display, TaffyDisplay::Flex | TaffyDisplay::Grid);
        let mut rows: Vec<Vec<usize>> = Vec::new();
        let mut placed: Vec<usize> = Vec::new();
        for &child in &node.children {
            let node = &self.state.boxes[child];
            if matches!(
                node.style.position,
                TaffyPosition::Absolute | TaffyPosition::Fixed
            ) {
                continue;
            }
            if node.style.float != taffy::Float::None {
                flow.tallest = flow.tallest.max(node.layout.size.height);
                continue;
            }
            if parallel {
                placed.push(child);
            } else {
                rows.push(vec![child]);
            }
        }
        placed.sort_by(|&a, &b| {
            let [a, b] = [a, b].map(|child| self.state.boxes[child].layout.location.y);
            a.total_cmp(&b)
        });
        let mut bottom = f32::NEG_INFINITY;
        for child in placed {
            let layout = self.state.boxes[child].layout;
            match rows.last_mut() {
                Some(row) if layout.location.y < bottom - EPSILON => row.push(child),
                _ => rows.push(vec![child]),
            }
            bottom = bottom.max(layout.location.y + layout.size.height);
        }
        let breaks = |child: usize| {
            self.box_style(child).map_or_else(
                || (Break::Auto, Break::Auto),
                |style| (style.multicol.break_before, style.multicol.break_after),
            )
        };
        let pages = self.state.paging;
        let mut previous: Option<(f32, Break, Option<Rc<str>>)> = None;
        for row in rows {
            let (start_page, end_page) = match (row.first(), row.last()) {
                (Some(&first), Some(&last)) if pages => (
                    self.edge_page(first, flow.used.clone(), false),
                    self.edge_page(last, flow.used.clone(), true),
                ),
                _ => (None, None),
            };
            let first = &self.state.boxes[row[0]].layout;
            let mut row_top = top + first.location.y;
            let mut margin = first.margin.top;
            let mut row_bottom = f32::NEG_INFINITY;
            let mut before = Break::Auto;
            let mut after = Break::Auto;
            for &child in &row {
                let layout = self.state.boxes[child].layout;
                if top + layout.location.y < row_top {
                    row_top = top + layout.location.y;
                    margin = layout.margin.top;
                }
                row_bottom = row_bottom.max(top + layout.location.y + layout.size.height);
                let (child_before, child_after) = breaks(child);
                before = stronger(before, child_before, pages);
                after = stronger(after, child_after, pages);
            }
            match previous {
                Some((end, previous_after, previous_page)) => {
                    let renamed = previous_page != start_page;
                    let forced = previous_after.forces(pages) || before.forces(pages) || renamed;
                    let pos = if forced {
                        end.max(row_top - margin)
                    } else {
                        row_top
                    };
                    if renamed {
                        flow.names.push((pos, start_page));
                    }
                    flow.points.push(Point_ {
                        pos,
                        end,
                        forced,
                        avoid: avoid || previous_after.avoids(pages) || before.avoids(pages),
                        orphan: f32::INFINITY,
                        lead: 0.0,
                        tail: 0.0,
                    });
                }
                None if before.forces(pages) => {
                    let pos = top.max(row_top - margin);
                    flow.points.push(Point_ {
                        pos,
                        end: pos,
                        forced: true,
                        avoid: false,
                        orphan: f32::INFINITY,
                        lead: 0.0,
                        tail: 0.0,
                    });
                }
                None => {}
            }
            if let [child] = row[..] {
                self.gather_child(child, top, avoid, flow);
            } else {
                self.gather_parallel(b, &row, top, avoid, flow);
            }
            previous = Some((row_bottom, after, end_page));
        }
    }

    fn gather_parallel(&self, owner: usize, row: &[usize], top: f32, avoid: bool, flow: &mut Flow) {
        let lanes: Vec<Lane> = row
            .iter()
            .map(|&child| {
                let layout = self.state.boxes[child].layout;
                let mut lane = Flow {
                    used: flow.used.clone(),
                    ..Flow::default()
                };
                self.gather_child(child, top, avoid, &mut lane);
                lane.points.sort_by(|a, b| a.pos.total_cmp(&b.pos));
                flow.tallest = flow.tallest.max(lane.tallest);
                flow.clones.extend(&lane.clones);
                let start = top + layout.location.y;
                let node = &self.state.boxes[child];
                let content =
                    self.content_end(child) + layout.padding.bottom + layout.border.bottom;
                let mut height = layout.size.height;
                if node.part == Part::Cell {
                    height = height.min(content.max(node.cell[1]));
                } else if node.style.size.height.is_auto() && !self.is_monolithic(child) {
                    height = height.min(content);
                }
                Lane {
                    b: child,
                    top: start,
                    bottom: start + height,
                    flow: lane,
                }
            })
            .collect();
        flow.rows.push(Row {
            owner,
            origin: top,
            top: lanes
                .iter()
                .map(|lane| lane.top)
                .fold(f32::INFINITY, f32::min),
            bottom: lanes
                .iter()
                .map(|lane| lane.bottom)
                .fold(f32::NEG_INFINITY, f32::max),
            lanes,
        });
    }

    fn grow_tracks(&mut self, flow: &Flow, spans: &[[f32; 2]]) {
        for row in &flow.rows {
            self.state.boxes[row.owner].grown.clear();
        }
        for row in &flow.rows {
            if self.state.boxes[row.owner].style.display != TaffyDisplay::Grid {
                continue;
            }
            for pair in spans.windows(2) {
                let end = pair[0][1];
                if row.top < end - EPSILON && end < row.bottom - EPSILON && end > pair[1][0] {
                    self.state.boxes[row.owner]
                        .grown
                        .push([end - row.origin, end - pair[1][0]]);
                }
            }
        }
    }

    fn unalign_broken_cells(&mut self, flow: &Flow, spans: &[[f32; 2]]) -> bool {
        let ends = &spans[..spans.len().saturating_sub(1)];
        let mut moved = false;
        for row in &flow.rows {
            if !ends
                .iter()
                .any(|span| row.top < span[1] - EPSILON && span[1] < row.bottom - EPSILON)
            {
                continue;
            }
            for lane in &row.lanes {
                let node = &mut self.state.boxes[lane.b];
                let shift = node.cell[0];
                if node.part == Part::Cell && shift != 0.0 {
                    node.cell[0] = 0.0;
                    self.move_content(lane.b, -shift);
                    moved = true;
                }
            }
        }
        moved
    }

    fn content_end(&self, b: usize) -> f32 {
        let node = &self.state.boxes[b];
        match &node.inline {
            Some(inline) => inline.lines.last().map(|line| line[1] + line[3]),
            None => node
                .children
                .iter()
                .map(|&child| &self.state.boxes[child])
                .filter(|child| {
                    child.style.float == taffy::Float::None
                        && !matches!(
                            child.style.position,
                            TaffyPosition::Absolute | TaffyPosition::Fixed
                        )
                })
                .map(|child| child.layout.location.y + child.layout.size.height)
                .reduce(f32::max),
        }
        .unwrap_or(node.layout.padding.top + node.layout.border.top)
    }

    fn gather_child(&self, child: usize, top: f32, avoid: bool, flow: &mut Flow) {
        let node = &self.state.boxes[child];
        let layout = node.layout;
        let child_top = top + layout.location.y;
        let bottom = child_top + layout.size.height;
        let style = self.box_style(child);
        let inside =
            style.is_some_and(|style| style.multicol.break_inside.avoids(self.state.paging));
        let monolithic = self.is_monolithic(child);
        if monolithic {
            flow.tallest = flow.tallest.max(layout.size.height);
        } else if let Some(inline) = &node.inline {
            let lines = &inline.lines;
            let (orphans, widows) =
                style.map_or((2, 2), |style| (style.text.orphans, style.text.widows));
            for (index, line) in lines.iter().enumerate() {
                flow.tallest = flow.tallest.max(line[3]);
                if index == 0 {
                    continue;
                }
                let previous = lines[index - 1];
                let after_count = (lines.len() - index) as u32;
                flow.points.push(Point_ {
                    pos: child_top + line[1],
                    end: child_top + previous[1] + previous[3],
                    forced: false,
                    avoid: avoid || inside || after_count < widows,
                    orphan: index
                        .checked_sub(orphans as usize)
                        .map_or(f32::NEG_INFINITY, |line| child_top + lines[line][1]),
                    lead: 0.0,
                    tail: 0.0,
                });
            }
        } else if self.state.paging {
            let parent = flow.used.clone();
            flow.used = self.page_name(child, parent.clone());
            self.gather(child, child_top, avoid || inside, flow);
            flow.used = parent;
        } else {
            self.gather(child, child_top, avoid || inside, flow);
        }
        if monolithic {
            return;
        }
        if style.is_some_and(|style| style.multicol.clone) {
            flow.clones.push((
                child_top,
                bottom,
                layout.border.top + layout.padding.top,
                layout.border.bottom + layout.padding.bottom,
            ));
        }
        let content_end = self.content_end(child);
        let content_bottom = layout.size.height - layout.padding.bottom - layout.border.bottom;
        if content_bottom > content_end + EPSILON {
            flow.slices.push((
                child_top + content_end,
                child_top + content_bottom,
                avoid || inside,
            ));
        }
    }

    fn intrinsic_multicol(
        &mut self,
        b: usize,
        inputs: &LayoutInput,
        inline_edges: f32,
        multicol: &Multicol,
        gap: f32,
    ) -> f32 {
        let node = taffy::NodeId::from(b);
        let styled = self.state.boxes[b]
            .style
            .size
            .width
            .maybe_resolve(inputs.parent_size.width, resolve_calc);
        let measure = |this: &mut Self, available: AvailableSpace| {
            taffy::compute_block_layout(
                this,
                node,
                LayoutInput {
                    run_mode: RunMode::ComputeSize,
                    axis: RequestedAxis::Horizontal,
                    known_dimensions: Size::NONE,
                    available_space: Size {
                        width: available,
                        height: AvailableSpace::MaxContent,
                    },
                    ..*inputs
                },
                None,
            )
            .size
            .width
        };
        if styled.is_some() {
            return measure(self, inputs.available_space.width);
        }
        let low = (measure(self, AvailableSpace::MinContent) - inline_edges).max(0.0);
        let high = (measure(self, AvailableSpace::MaxContent) - inline_edges).max(0.0);
        let (low, high) = match multicol.width {
            Some(width) => (low.min(width), low.max(width)),
            None => (low, high),
        };
        let count = multicol.count.unwrap_or(1) as f32;
        let spread = |size: f32| size * count + (count - 1.0) * gap;
        let (low, high) = (spread(low), spread(high));
        let content = match inputs.available_space.width {
            AvailableSpace::MinContent => low,
            AvailableSpace::MaxContent => high,
            AvailableSpace::Definite(space) => (space - inline_edges).min(high).max(low),
        };
        content + inline_edges
    }

    fn lay_out_flow(
        &mut self,
        b: usize,
        children: Vec<usize>,
        width: f32,
        inputs: &LayoutInput,
    ) -> OofCandidates {
        self.state.boxes[b].children = children;
        taffy::compute_block_layout(
            self,
            taffy::NodeId::from(b),
            LayoutInput {
                run_mode: RunMode::PerformLayout,
                sizing_mode: SizingMode::InherentSize,
                axis: RequestedAxis::Both,
                known_dimensions: Size {
                    width: Some(width),
                    height: None,
                },
                available_space: Size {
                    width: AvailableSpace::Definite(width),
                    height: AvailableSpace::MaxContent,
                },
                vertical_margins_are_collapsible: taffy::Line::FALSE,
                ..*inputs
            },
            None,
        )
        .oof_candidates
    }

    fn page_name(&self, b: usize, inherited: Option<Rc<str>>) -> Option<Rc<str>> {
        self.box_style(b)
            .and_then(|style| style.multicol.page.clone())
            .or(inherited)
    }

    fn edge_page(&self, b: usize, inherited: Option<Rc<str>>, last: bool) -> Option<Rc<str>> {
        let used = self.page_name(b, inherited);
        let node = &self.state.boxes[b];
        if node.inline.is_some() || self.state.page_box != Some(b) && self.is_monolithic(b) {
            return used;
        }
        let in_flow = |child: &&usize| {
            let style = &self.state.boxes[**child].style;
            !matches!(
                style.position,
                TaffyPosition::Absolute | TaffyPosition::Fixed
            ) && style.float == taffy::Float::None
        };
        let child = if last {
            node.children.iter().rfind(in_flow)
        } else {
            node.children.iter().find(in_flow)
        };
        match child {
            Some(&child) => self.edge_page(child, used, last),
            None => used,
        }
    }

    fn flow(&self, b: usize, members: &[usize], content_top: f32) -> Flow {
        let mut flow = Flow {
            used: if self.state.paging {
                self.page_name(b, None)
            } else {
                None
            },
            ..Flow::default()
        };
        self.gather(b, -content_top, false, &mut flow);
        flow.points.sort_by(|a, b| a.pos.total_cmp(&b.pos));
        for point in &mut flow.points {
            for &(top, bottom, lead, tail) in &flow.clones {
                if point.end > top + EPSILON && point.pos < bottom - EPSILON {
                    point.lead += lead;
                    point.tail += tail;
                }
            }
        }
        for &member in members {
            let layout = self.state.boxes[member].layout;
            if matches!(
                self.state.boxes[member].style.position,
                TaffyPosition::Absolute | TaffyPosition::Fixed
            ) {
                continue;
            }
            let bottom = layout.location.y - content_top + layout.size.height;
            flow.end = flow.end.max(bottom);
            flow.total = flow.total.max(bottom + layout.margin.bottom);
        }
        flow
    }

    pub(super) fn compute_pages(&mut self, b: usize, inputs: LayoutInput) -> LayoutOutput {
        let Some(pages) = self.state.pages.clone() else {
            return taffy::compute_block_layout(self, taffy::NodeId::from(b), inputs, None);
        };
        self.state.page_box = Some(b);
        let first = self.edge_page(b, None, false);
        let [width, height] = pages.at(0, first.as_deref()).content();
        self.state.fragmented = true;
        let children = self.state.boxes[b].children.clone();
        let found = self.lay_out_flow(b, children.clone(), width, &inputs);
        let mut columns = Columns::default();
        let (filled, mut names) = loop {
            self.state.paging = true;
            let mut flow = self.flow(b, &children, 0.0);
            self.state.paging = false;
            flow.names.sort_by(|a, b| a.0.total_cmp(&b.0));
            let name_at = |start: f32| {
                flow.names
                    .iter()
                    .rfind(|(pos, _)| *pos <= start + EPSILON)
                    .map_or_else(|| first.clone(), |(_, name)| name.clone())
            };
            let filled = fill_pages(
                &flow,
                &|index, start| pages.at(index, name_at(start).as_deref()).content()[1],
                false,
            );
            if self.unalign_broken_cells(&flow, &filled.columns) {
                continue;
            }
            self.grow_tracks(&flow, &filled.columns);
            let names: Vec<Option<Rc<str>>> =
                filled.columns.iter().map(|span| name_at(span[0])).collect();
            columns.clones = flow.clones;
            break (filled, names);
        };
        columns.lanes = filled.lanes;
        let spans = if filled.columns.is_empty() {
            vec![[0.0, height]]
        } else {
            filled.columns
        };
        let mut top = 0.0;
        if names.is_empty() {
            names.push(first.clone());
        }
        for (index, span) in spans.iter().enumerate() {
            let page = pages.at(index, names.get(index).and_then(|name| name.as_deref()));
            let [_, height] = page.content();
            columns.segments.push(Segment {
                start: span[0],
                top: top + page.margins[0],
                height,
                dx: page.margins[3],
                lead: filled.leads.get(index).copied().unwrap_or(0.0),
            });
            columns
                .boxes
                .push([page.margins[3], top + page.margins[0], width, height]);
            top += page.size[1];
        }
        let count = columns.segments.len();
        columns.items.push((children.clone(), 0, count));
        self.state.boxes[b].children = children;
        self.state.page_count = count;
        self.state.page_names = names;
        self.state.boxes[b].columns = Some(Box::new(columns));
        let mut output = LayoutOutput::from_outer_size(Size {
            width: pages.at(0, first.as_deref()).size[0],
            height: top,
        });
        output.oof_candidates = found;
        output.oof_positioning_area = Some(OofPositioningArea {
            size: Size { width, height },
            offset: Point { x: 0.0, y: 0.0 },
        });
        output
    }

    pub(super) fn compute_multicol(&mut self, b: usize, inputs: LayoutInput) -> LayoutOutput {
        let node = taffy::NodeId::from(b);
        let Some(style) = self.state.boxes[b].element.and_then(|id| self.style(id)) else {
            return taffy::compute_block_layout(self, node, inputs, None);
        };
        let multicol = style.multicol.clone();
        let basis = inputs.parent_size.width.unwrap_or(0.0);
        let (padding, border) = edges(style, basis);
        let inline_edges = padding[1] + padding[3] + border[1] + border[3];
        let content_top = padding[0] + border[0];
        let block_edges = content_top + padding[2] + border[2];
        let gap_of = |content: f32| {
            style
                .column_gap
                .map_or(style.font_size, |gap| gap.resolve(content))
                .max(0.0)
        };
        let width = match inputs.known_dimensions.width {
            Some(width) => width,
            None => self.intrinsic_multicol(b, &inputs, inline_edges, &multicol, gap_of(0.0)),
        };
        if inputs.run_mode == RunMode::ComputeSize && inputs.axis == RequestedAxis::Horizontal {
            return LayoutOutput::from_outer_size(Size { width, height: 0.0 });
        }
        self.state.fragmented = true;
        let content = (width - inline_edges).max(0.0);
        let gap = gap_of(content);
        let (count, column) = used_columns(content, multicol.width, multicol.count, gap);
        let rtl = style.rtl;
        let taffy_style = &self.state.boxes[b].style;
        let content_box = taffy_style.box_sizing == BoxSizing::ContentBox;
        let to_content = |value: f32| {
            if content_box {
                value
            } else {
                (value - block_edges).max(0.0)
            }
        };
        let definite = inputs
            .known_dimensions
            .height
            .map(|height| (height - block_edges).max(0.0))
            .or_else(|| {
                taffy_style
                    .size
                    .height
                    .maybe_resolve(inputs.parent_size.height, resolve_calc)
                    .map(to_content)
            });
        let ceiling = definite.or_else(|| {
            taffy_style
                .max_size
                .height
                .maybe_resolve(inputs.parent_size.height, resolve_calc)
                .map(to_content)
        });
        let children = self.state.boxes[b].children.clone();
        let is_spanner = |this: &Self, child: usize| {
            let node = &this.state.boxes[child];
            !matches!(
                node.style.position,
                TaffyPosition::Absolute | TaffyPosition::Fixed
            ) && node.style.float == taffy::Float::None
                && node
                    .element
                    .and_then(|id| this.style(id))
                    .is_some_and(|style| style.multicol.span_all)
        };
        let mut items: Vec<(Vec<usize>, bool)> = Vec::new();
        for &child in &children {
            if is_spanner(self, child) {
                items.push((vec![child], true));
            } else {
                match items.last_mut() {
                    Some((run, false)) => run.push(child),
                    _ => items.push((vec![child], false)),
                }
            }
        }
        let mut columns = Columns::default();
        let mut candidates = OofCandidates::new();
        let mut rules = Vec::new();
        let mut cursor = content_top;
        let last_run = items.iter().rposition(|(_, spanner)| !spanner);
        for (index, (members, spanner)) in items.iter().enumerate() {
            let from = columns.segments.len();
            let found = if *spanner {
                let found = self.lay_out_flow(b, members.clone(), width, &inputs);
                let margin = self.state.boxes[members[0]].layout.margin;
                let height = self.state.boxes[members[0]].layout.size.height;
                columns.segments.push(Segment {
                    start: content_top,
                    top: cursor,
                    height: margin.top + height + margin.bottom,
                    dx: 0.0,
                    lead: 0.0,
                });
                cursor += margin.top + height + margin.bottom;
                found
            } else {
                let found = self.lay_out_flow(b, members.clone(), column + inline_edges, &inputs);
                let (height, filled) = loop {
                    let flow = self.flow(b, members, content_top);
                    columns
                        .clones
                        .extend(flow.clones.iter().map(|&(top, bottom, lead, tail)| {
                            (top + content_top, bottom + content_top, lead, tail)
                        }));
                    let remaining =
                        ceiling.map(|ceiling| (ceiling - (cursor - content_top)).max(0.0));
                    let (height, filled) = match multicol.height {
                        Some(height) => (height, fill(&flow, height, false)),
                        None if multicol.fill_auto
                            && Some(index) == last_run
                            && definite.is_some() =>
                        {
                            let height = remaining.unwrap_or(0.0);
                            (height, fill(&flow, height, false))
                        }
                        None => balance(&flow, count, remaining),
                    };
                    if self.unalign_broken_cells(&flow, &filled.columns) {
                        continue;
                    }
                    self.grow_tracks(&flow, &filled.columns);
                    break (height, filled);
                };
                columns.lanes.extend(
                    filled
                        .lanes
                        .iter()
                        .map(|&(lane, column, start)| (lane, from + column, start + content_top)),
                );
                let spans = filled.columns;
                let wraps = multicol.wraps() && multicol.height.is_some();
                let row_gap = style
                    .row_gap
                    .map_or(style.font_size, |gap| gap.resolve(0.0))
                    .max(0.0);
                let mut rows = 1;
                for (column_index, span) in spans.iter().enumerate() {
                    let (row, slot) = if wraps {
                        (column_index / count, column_index % count)
                    } else {
                        (0, column_index)
                    };
                    rows = rows.max(row + 1);
                    let offset =
                        crate::device::round_unit(slot as f32 * (content + gap) / count as f32);
                    let dx = if rtl {
                        content - column - offset
                    } else {
                        offset
                    };
                    let top = cursor + row as f32 * (height + row_gap);
                    columns.segments.push(Segment {
                        start: span[0] + content_top,
                        top,
                        height,
                        dx,
                        lead: filled.leads.get(column_index).copied().unwrap_or(0.0),
                    });
                    columns
                        .boxes
                        .push([padding[3] + border[3] + dx, top, column, height]);
                }
                self.rules(
                    &multicol,
                    style.color,
                    &columns.segments[from..],
                    [padding[3] + border[3], column, gap],
                    &mut rules,
                );
                cursor += rows as f32 * height + (rows - 1) as f32 * row_gap;
                found
            };
            for mut candidate in found.iter().copied() {
                let y = candidate.static_position.y.area.start;
                if let Some(segment) = columns.segments[from..]
                    .iter()
                    .rev()
                    .find(|segment| segment.start <= y + EPSILON)
                    .or_else(|| columns.segments.get(from))
                {
                    let [x, y] = [
                        &mut candidate.static_position.x.area,
                        &mut candidate.static_position.y.area,
                    ];
                    let dy = segment.top + segment.lead - segment.start;
                    (x.start, x.end) = (x.start + segment.dx, x.end + segment.dx);
                    (y.start, y.end) = (y.start + dy, y.end + dy);
                }
                candidates.push(candidate);
            }
            columns
                .items
                .push((members.clone(), from, columns.segments.len()));
        }
        self.state.boxes[b].children = children;
        let mut height = cursor - content_top;
        if let Some(definite) = definite {
            height = definite;
        }
        let used = taffy::compute_block_layout(
            self,
            node,
            LayoutInput {
                run_mode: RunMode::ComputeSize,
                axis: RequestedAxis::Vertical,
                known_dimensions: Size {
                    width: Some(width),
                    height: Some(height + block_edges),
                },
                ..inputs
            },
            None,
        );
        let outer = Size {
            width,
            height: inputs.known_dimensions.height.unwrap_or(used.size.height),
        };
        let mut right = 0.0f32;
        let mut left = 0.0f32;
        let mut bottom = 0.0f32;
        for segment in &columns.segments {
            left = left.min(segment.dx);
            right = right.max(segment.dx + column);
            bottom = bottom.max(segment.top + segment.height - border[0]);
        }
        let mut output = LayoutOutput::from_outer_size(outer);
        output.oof_candidates = candidates;
        output.oof_positioning_area = Some(OofPositioningArea {
            size: Size {
                width: outer.width - border[1] - border[3],
                height: outer.height - border[0] - border[2],
            },
            offset: Point {
                x: border[3],
                y: border[0],
            },
        });
        output.scrollable_overflow_rect = taffy::ScrollableOverflow::new(
            taffy::Rect {
                left: (left + padding[3]).min(0.0),
                right: (right + padding[3] + padding[1]).max(0.0),
                top: 0.0,
                bottom: (bottom + padding[2]).max(0.0),
            },
            Point { x: rtl, y: false },
        );
        if let Some(element) = self.state.boxes[b].element {
            if rules.is_empty() {
                self.state.tables.remove(&element);
            } else {
                self.state.tables.insert(
                    element,
                    TablePaint {
                        edges: rules,
                        ..TablePaint::default()
                    },
                );
            }
        }
        self.state.boxes[b].columns = Some(Box::new(columns));
        output
    }

    fn rules(
        &self,
        multicol: &Multicol,
        color: Rgba,
        segments: &[Segment],
        [origin, column, gap]: [f32; 3],
        out: &mut Vec<EdgePaint>,
    ) {
        let width = multicol.used_rule_width();
        if width <= 0.0 || matches!(multicol.rule_style, BorderStyle::None | BorderStyle::Hidden) {
            return;
        }
        let color = multicol.rule_color.resolve(color);
        for pair in segments.windows(2) {
            let [a, b] = [pair[0], pair[1]];
            if (a.top - b.top).abs() > EPSILON {
                continue;
            }
            let left = origin + a.dx.min(b.dx) + column;
            let x = left + (gap - width) / 2.0;
            let snap = crate::device::snap;
            let rect = [
                snap(x),
                snap(a.top),
                snap(x) + width,
                snap(a.top + a.height),
            ];
            out.push(EdgePaint {
                rect,
                inline: false,
                style: multicol.rule_style,
                color,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(count: usize, orphans: usize, widows: usize) -> Flow {
        let mut flow = Flow {
            tallest: 10.0,
            end: count as f32 * 10.0,
            total: count as f32 * 10.0,
            ..Flow::default()
        };
        for index in 1..count {
            flow.points.push(Point_ {
                pos: index as f32 * 10.0,
                end: index as f32 * 10.0,
                forced: false,
                avoid: count - index < widows,
                orphan: index
                    .checked_sub(orphans)
                    .map_or(f32::NEG_INFINITY, |line| line as f32 * 10.0),
                lead: 0.0,
                tail: 0.0,
            });
        }
        flow
    }

    #[test]
    fn balances_lines_evenly() {
        let (height, Fill { columns, .. }) = balance(&lines(10, 1, 1), 3, None);
        assert_eq!(height, 40.0);
        assert_eq!(columns, vec![[0.0, 40.0], [40.0, 80.0], [80.0, 100.0]]);
    }

    #[test]
    fn honors_orphans_and_widows() {
        let (height, Fill { columns, .. }) = balance(&lines(5, 2, 2), 2, None);
        assert_eq!(height, 30.0);
        assert_eq!(columns, vec![[0.0, 30.0], [30.0, 50.0]]);
    }

    #[test]
    fn stops_at_the_available_height() {
        let (height, Fill { columns, .. }) = balance(&lines(10, 1, 1), 2, Some(30.0));
        assert_eq!(height, 30.0);
        assert_eq!(columns.len(), 4);
    }

    #[test]
    fn slices_empty_block_space() {
        let flow = Flow {
            slices: vec![(0.0, 96.0, false)],
            end: 96.0,
            total: 96.0,
            ..Flow::default()
        };
        let (height, Fill { columns, .. }) = balance(&flow, 3, None);
        assert_eq!(height, 32.0);
        assert_eq!(columns, vec![[0.0, 32.0], [32.0, 64.0], [64.0, 96.0]]);
    }

    #[test]
    fn counts_columns_from_width_and_count() {
        assert_eq!(used_columns(300.0, Some(90.0), None, 16.0), (2, 142.0));
        assert_eq!(used_columns(320.0, None, Some(3), 10.0).0, 3);
        assert_eq!(used_columns(300.0, Some(90.0), Some(5), 16.0).0, 2);
    }
}
