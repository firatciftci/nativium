use std::ops::Range;

use taffy::style::AvailableSpace;
use taffy::{
    Baselines, LayoutContainingBlock, LayoutInput, LayoutOutput, Line, Point, Rect, RequestedAxis,
    RunMode, Size, SizingMode,
};

use super::{EdgePaint, Layout, Part, TablePaint};
use taffy::style::BoxSizing;

use crate::style::{BorderStyle, ComputedStyle, Display, VerticalAlign};
use crate::tree::NodeId;
use crate::values::{Len, Rgba};

fn lu(value: f32) -> f32 {
    crate::device::trunc_unit(value)
}

fn raw(value: f32) -> i64 {
    (value * crate::device::units()).round() as i64
}

fn unraw(value: i64) -> f32 {
    value as f32 / crate::device::units()
}

fn mul_div(value: f32, numerator: f32, denominator: f32) -> f32 {
    let denominator = raw(denominator);
    if denominator == 0 {
        return 0.0;
    }
    unraw(raw(value) * raw(numerator) / denominator)
}

fn split(value: f32, count: usize) -> f32 {
    if count == 0 {
        return 0.0;
    }
    unraw(raw(value) / count as i64)
}

fn fixed(len: Option<Len>) -> Option<f32> {
    len.filter(|len| len.pct == 0.0).map(|len| lu(len.px))
}

fn percent(len: Option<Len>) -> Option<f32> {
    len.filter(|len| len.px == 0.0 && len.pct != 0.0)
        .map(|len| len.pct)
}

#[derive(Clone, Copy, Default)]
struct Constraint {
    min: f32,
    max: f32,
    percent: Option<f32>,
    border_padding: f32,
    constrained: bool,
}

impl Constraint {
    fn encompass(&mut self, other: &Self) {
        if other.min > self.min {
            self.min = other.min;
        }
        self.max = if self.constrained == other.constrained {
            self.max.max(other.max)
        } else if self.constrained {
            self.max.max(other.min)
        } else {
            self.min.max(other.max)
        };
        self.constrained |= other.constrained;
        if other.percent > self.percent {
            self.percent = other.percent;
            self.border_padding = other.border_padding;
        }
    }
}

#[derive(Clone, Copy, Default)]
struct Column {
    min: Option<f32>,
    max: Option<f32>,
    percent: Option<f32>,
    border_padding: f32,
    constrained: bool,
    fixed_table: bool,
    mergeable: bool,
    collapsed: bool,
}

impl Column {
    fn is_fixed(&self) -> bool {
        self.constrained && self.percent.is_none() && self.max.is_some()
    }

    fn min(&self) -> f32 {
        self.min.unwrap_or(0.0)
    }

    fn max(&self) -> f32 {
        self.max.unwrap_or(0.0)
    }

    fn resolve(&self, basis: f32) -> f32 {
        self.min()
            .max(lu(self.percent.unwrap_or(0.0) * basis / 100.0) + self.border_padding)
    }

    fn encompass(&mut self, cell: Option<&Constraint>) {
        let Some(cell) = cell else { return };
        if self.constrained && self.fixed_table {
            return;
        }
        if !self.fixed_table {
            self.mergeable = false;
        }
        match self.min {
            Some(min) => {
                if min < cell.min {
                    self.min = Some(cell.min);
                }
                let other = if !self.constrained || cell.constrained {
                    cell.max
                } else {
                    cell.min
                };
                self.max = Some(self.max().max(other));
            }
            None => {
                self.min = Some(cell.min);
                self.max = Some(cell.max);
            }
        }
        if let (Some(min), Some(max)) = (self.min, self.max) {
            self.max = Some(max.max(min));
        }
        if cell.percent > self.percent {
            self.percent = cell.percent;
            self.border_padding = cell.border_padding;
        }
        self.constrained |= cell.constrained;
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Percent,
    Fixed,
    Auto,
}

fn kind(column: &Column) -> Kind {
    if column.percent.is_some() {
        Kind::Percent
    } else if column.constrained {
        Kind::Fixed
    } else {
        Kind::Auto
    }
}

fn distribute_auto(target: f32, columns: &[Column], treat_as_constrained: bool) -> Vec<f32> {
    let mut guess = [0.0f32; 4];
    let mut increase = [0.0f32; 4];
    let mut counts = [0usize; 3];
    let (mut total_percent, mut total_fixed, mut total_auto) = (0.0f32, 0.0f32, 0.0f32);
    for column in columns.iter().filter(|column| !column.mergeable) {
        let (min, max) = (column.min(), column.max());
        match kind(column) {
            Kind::Percent => {
                let size = column.resolve(target);
                guess[0] += min;
                guess[1] += size;
                guess[2] += size;
                guess[3] += size;
                increase[1] += size - min;
                counts[0] += 1;
                total_percent += column.percent.unwrap_or(0.0);
            }
            Kind::Fixed => {
                guess[0] += min;
                guess[1] += min;
                guess[2] += max;
                guess[3] += max;
                increase[2] += max - min;
                counts[1] += 1;
                total_fixed += max;
            }
            Kind::Auto => {
                guess[0] += min;
                guess[1] += min;
                guess[2] += min;
                guess[3] += max;
                increase[3] += max - min;
                counts[2] += 1;
                total_auto += max;
            }
        }
    }
    let target = target.max(guess[0]);
    let stage = (0..4).find(|&index| guess[index] >= target).unwrap_or(4);
    let mut out = vec![0.0; columns.len()];
    let active: Vec<usize> = (0..columns.len())
        .filter(|&index| !columns[index].mergeable)
        .collect();
    let grow = |class: Kind, deficit: f32, share: &dyn Fn(&Column) -> f32, out: &mut Vec<f32>| {
        let mut remaining = deficit;
        let mut last = None;
        for &index in &active {
            let column = &columns[index];
            if kind(column) != class {
                continue;
            }
            let delta = share(column);
            out[index] += delta;
            remaining -= delta;
            last = Some(index);
        }
        if let Some(last) = last {
            out[last] += remaining;
        }
    };
    match stage {
        0 => {
            for &index in &active {
                out[index] = columns[index].min();
            }
        }
        1 => {
            for &index in &active {
                out[index] = columns[index].min();
            }
            let deficit = target - guess[0];
            grow(
                Kind::Percent,
                deficit,
                &|column| {
                    if increase[1] > 0.0 {
                        mul_div(deficit, column.resolve(target) - column.min(), increase[1])
                    } else {
                        split(deficit, counts[0])
                    }
                },
                &mut out,
            );
        }
        2 => {
            for &index in &active {
                let column = &columns[index];
                out[index] = match kind(column) {
                    Kind::Percent => column.resolve(target),
                    _ => column.min(),
                };
            }
            let deficit = target - guess[1];
            grow(
                Kind::Fixed,
                deficit,
                &|column| {
                    if increase[2] > 0.0 {
                        mul_div(deficit, column.max() - column.min(), increase[2])
                    } else {
                        split(deficit, counts[1])
                    }
                },
                &mut out,
            );
        }
        3 => {
            let exact = target == guess[3];
            for &index in &active {
                let column = &columns[index];
                out[index] = match kind(column) {
                    Kind::Percent => column.resolve(target),
                    Kind::Fixed => column.max(),
                    Kind::Auto if exact => column.max(),
                    Kind::Auto => column.min(),
                };
            }
            if !exact {
                let deficit = target - guess[2];
                grow(
                    Kind::Auto,
                    deficit,
                    &|column| {
                        if increase[3] > 0.0 {
                            mul_div(deficit, column.max() - column.min(), increase[3])
                        } else {
                            split(deficit, counts[2])
                        }
                    },
                    &mut out,
                );
            }
        }
        _ => {
            let deficit = target - guess[3];
            if counts[2] > 0 || (counts[1] > 0 && treat_as_constrained) {
                let class = if counts[2] > 0 {
                    Kind::Auto
                } else {
                    Kind::Fixed
                };
                for &index in &active {
                    let column = &columns[index];
                    out[index] = match kind(column) {
                        Kind::Percent => column.resolve(target),
                        _ => column.max(),
                    };
                }
                let (total, count) = if class == Kind::Auto {
                    (total_auto, counts[2])
                } else {
                    (total_fixed, counts[1])
                };
                grow(
                    class,
                    deficit,
                    &|column| {
                        if total > 0.0 {
                            mul_div(deficit, column.max(), total)
                        } else {
                            split(deficit, count)
                        }
                    },
                    &mut out,
                );
            } else if counts[0] > 0 {
                let mut remaining = deficit;
                let mut last = 0;
                for &index in &active {
                    let column = &columns[index];
                    if kind(column) != Kind::Percent {
                        continue;
                    }
                    let delta = if total_percent != 0.0 {
                        lu(deficit * column.percent.unwrap_or(0.0) / total_percent)
                    } else {
                        split(deficit, counts[0])
                    };
                    out[index] = column.resolve(target) + delta;
                    remaining -= delta;
                    last = index;
                }
                if last != 0 {
                    out[last] += remaining;
                }
            }
        }
    }
    out
}

fn distribute_fixed(target: f32, columns: &[Column]) -> Vec<f32> {
    let treat_as_fixed = |column: &Column| column.is_fixed() && column.max() != 0.0;
    let zero = |column: &Column| column.constrained && column.max() == 0.0;
    let mut sizes = vec![0.0; columns.len()];
    let (mut percent_count, mut fixed_count, mut zero_count, mut auto_count) = (0, 0, 0, 0);
    let (mut total_percent, mut total_fixed) = (0.0f32, 0.0f32);
    for column in columns {
        if column.percent.is_some() {
            percent_count += 1;
            total_percent += column.resolve(target);
        } else if treat_as_fixed(column) {
            fixed_count += 1;
            total_fixed += column.max();
        } else if zero(column) {
            zero_count += 1;
        } else {
            auto_count += 1;
        }
    }
    let mut assigned = 0.0;
    let mut last = None;
    if fixed_count > 0 {
        let target_fixed = (target - total_percent).max(0.0);
        let scale_up = total_fixed < target_fixed && auto_count == 0;
        let scale_down = total_fixed > target;
        let scale = if scale_up || scale_down {
            target_fixed / total_fixed
        } else {
            1.0
        };
        for (index, column) in columns.iter().enumerate() {
            if column.percent.is_none() && treat_as_fixed(column) {
                sizes[index] = lu(scale * column.max());
                assigned += sizes[index];
                last = Some(index);
            }
        }
    }
    if assigned >= target {
        return sizes;
    }
    if percent_count > 0 {
        let remaining = target - assigned;
        let scale = if (total_percent < remaining && auto_count == 0) || total_percent > remaining {
            if total_percent != 0.0 {
                remaining / total_percent
            } else {
                1.0
            }
        } else {
            1.0
        };
        for (index, column) in columns.iter().enumerate() {
            if column.percent.is_some() {
                sizes[index] = lu(scale * column.resolve(target));
                assigned += sizes[index];
                last = Some(index);
            }
        }
    }
    let distributable = target - assigned;
    let all_zero = zero_count == columns.len();
    let divisor = if all_zero { zero_count } else { auto_count };
    for (index, column) in columns.iter().enumerate() {
        if column.percent.is_some() || treat_as_fixed(column) || (zero(column) && !all_zero) {
            continue;
        }
        sizes[index] = lu(distributable / divisor as f32);
        assigned += sizes[index];
        last = Some(index);
    }
    if let Some(last) = last {
        sizes[last] += target - assigned;
    }
    sizes
}

#[derive(Clone, Copy)]
struct Location {
    offset: f32,
    size: f32,
    collapsed: bool,
}

fn column_locations(
    columns: &[Column],
    sizes: &[f32],
    spacing: f32,
    shrink_collapsed: bool,
) -> Vec<Location> {
    let mut offset = spacing;
    let mut first = true;
    let mut out = Vec::with_capacity(columns.len());
    for (column, &size) in columns.iter().zip(sizes) {
        if column.mergeable && size == 0.0 || shrink_collapsed && column.collapsed {
            out.push(Location {
                offset,
                size: 0.0,
                collapsed: true,
            });
            continue;
        }
        if !first {
            offset += spacing;
        }
        first = false;
        out.push(Location {
            offset,
            size,
            collapsed: false,
        });
        offset += size;
    }
    out
}

struct Cell {
    b: usize,
    row: usize,
    column: usize,
    colspan: usize,
    rowspan: usize,
}

struct Row {
    b: usize,
    cells: Range<usize>,
    height: f32,
    baseline: f32,
    percent: Option<f32>,
    constrained: bool,
    spans: bool,
    collapsed: bool,
}

struct Section {
    b: usize,
    rows: Range<usize>,
    height: f32,
    percent: Option<f32>,
    constrained: bool,
    body: bool,
    redistribute: bool,
}

#[derive(Default)]
struct Grid {
    captions: Vec<usize>,
    columns: Vec<usize>,
    sections: Vec<Section>,
    rows: Vec<Row>,
    cells: Vec<Cell>,
}

#[derive(Clone, Copy)]
struct Edge {
    style: BorderStyle,
    width: f32,
    color: Rgba,
    filled: bool,
    blocked: bool,
    order: u32,
}

const EMPTY_EDGE: Edge = Edge {
    style: BorderStyle::None,
    width: 0.0,
    color: Rgba::TRANSPARENT,
    filled: false,
    blocked: false,
    order: 0,
};

fn rank(style: BorderStyle) -> u8 {
    match style {
        BorderStyle::None => 0,
        BorderStyle::Hidden => 1,
        BorderStyle::Inset => 2,
        BorderStyle::Groove => 3,
        BorderStyle::Outset => 4,
        BorderStyle::Ridge => 5,
        BorderStyle::Dotted => 6,
        BorderStyle::Dashed => 7,
        BorderStyle::Solid => 8,
        BorderStyle::Double => 9,
    }
}

fn collapsed(style: BorderStyle) -> BorderStyle {
    match style {
        BorderStyle::Outset => BorderStyle::Groove,
        BorderStyle::Inset => BorderStyle::Ridge,
        other => other,
    }
}

struct Edges {
    edges: Vec<Edge>,
    per_row: usize,
    order: u32,
}

impl Edges {
    fn new(rows: usize, columns: usize) -> Self {
        let per_row = 2 * (columns + 1);
        Self {
            edges: vec![EMPTY_EDGE; (rows + 1) * per_row],
            per_row,
            order: 0,
        }
    }

    fn merge(&mut self, index: usize, style: &ComputedStyle, side: usize) {
        let source = style.border_style[side];
        if source == BorderStyle::None {
            return;
        }
        let width = style.border_width[side];
        let order = self.order;
        let edge = &mut self.edges[index];
        let wins = if edge.blocked {
            false
        } else if !edge.filled || source == BorderStyle::Hidden {
            true
        } else {
            let existing = collapsed(edge.style);
            if existing == BorderStyle::Hidden || width < edge.width {
                false
            } else {
                width > edge.width || rank(source) > rank(existing)
            }
        };
        if wins {
            *edge = Edge {
                style: source,
                width,
                color: style.border_color[side].resolve(style.color),
                filled: true,
                blocked: false,
                order,
            };
        }
    }

    fn rect(&mut self, area: [usize; 4], style: &ComputedStyle, rtl: bool, cell: bool) {
        self.order += 1;
        let [row, column, rowspan, colspan] = area;
        let (start, end) = if rtl { (1, 3) } else { (3, 1) };
        for c in column..column + colspan {
            self.merge(row * self.per_row + 2 * c + 1, style, 0);
            self.merge((row + rowspan) * self.per_row + 2 * c + 1, style, 2);
        }
        for r in row..row + rowspan {
            self.merge(r * self.per_row + 2 * column, style, start);
            self.merge(r * self.per_row + 2 * (column + colspan), style, end);
        }
        if cell {
            for r in row..row + rowspan {
                for c in column + 1..column + colspan {
                    let edge = &mut self.edges[r * self.per_row + 2 * c];
                    edge.blocked |= !edge.filled;
                }
            }
            for r in row + 1..row + rowspan {
                for c in column..column + colspan {
                    let edge = &mut self.edges[r * self.per_row + 2 * c + 1];
                    edge.blocked |= !edge.filled;
                }
            }
        }
    }

    fn widest(&self, indices: impl Iterator<Item = usize>) -> (f32, Rgba) {
        let mut best = (0.0, EMPTY_EDGE.color);
        for index in indices {
            let edge = &self.edges[index];
            if edge.filled
                && !matches!(edge.style, BorderStyle::None | BorderStyle::Hidden)
                && edge.width > best.0
            {
                best = (edge.width, edge.color);
            }
        }
        best
    }

    fn sides(&self, area: [usize; 4], rtl: bool) -> ([f32; 4], [Rgba; 4]) {
        let [row, column, rowspan, colspan] = area;
        let per_row = self.per_row;
        let top = self.widest((column..column + colspan).map(|c| row * per_row + 2 * c + 1));
        let bottom =
            self.widest((column..column + colspan).map(|c| (row + rowspan) * per_row + 2 * c + 1));
        let start = self.widest((row..row + rowspan).map(|r| r * per_row + 2 * column));
        let end = self.widest((row..row + rowspan).map(|r| r * per_row + 2 * (column + colspan)));
        let (left, right) = if rtl { (end, start) } else { (start, end) };
        let half = |width: f32| unraw(raw(width) / 2);
        (
            [half(top.0), half(right.0), half(bottom.0), half(left.0)],
            [top.1, right.1, bottom.1, left.1],
        )
    }
}

#[derive(Clone, Copy)]
struct Joint {
    inline: f32,
    block: f32,
    inline_compare: i8,
    block_compare: i8,
    winner: i8,
}

fn compare_for_paint(lhs: Option<&Edge>, rhs: Option<&Edge>) -> i8 {
    match (lhs, rhs) {
        (None, None) => 0,
        (None, Some(_)) => -1,
        (Some(_), None) => 1,
        (Some(lhs), Some(rhs)) => {
            if lhs.width != rhs.width {
                if lhs.width > rhs.width { 1 } else { -1 }
            } else if lhs.style == rhs.style {
                match lhs.order.cmp(&rhs.order) {
                    std::cmp::Ordering::Less => 1,
                    std::cmp::Ordering::Greater => -1,
                    std::cmp::Ordering::Equal => 0,
                }
            } else if rank(lhs.style) > rank(rhs.style) {
                1
            } else {
                -1
            }
        }
    }
}

fn half(width: f32) -> f32 {
    unraw(raw(width) / 2)
}

impl Edges {
    fn painted(&self, index: i64) -> Option<&Edge> {
        let edge = self.edges.get(usize::try_from(index).ok()?)?;
        (edge.filled
            && edge.width > 0.0
            && !matches!(edge.style, BorderStyle::None | BorderStyle::Hidden))
        .then_some(edge)
    }

    fn joint(&self, before: i64, after: i64, over: i64, under: i64) -> Joint {
        let (before, after) = (self.painted(before), self.painted(after));
        let (over, under) = (self.painted(over), self.painted(under));
        let inline_compare = compare_for_paint(before, after);
        let inline_winner = if inline_compare == 1 { before } else { after };
        let block_compare = compare_for_paint(over, under);
        let block_winner = if block_compare == 1 { over } else { under };
        Joint {
            inline: block_winner.map_or(0.0, |edge| edge.width),
            block: inline_winner.map_or(0.0, |edge| edge.width),
            inline_compare,
            block_compare,
            winner: compare_for_paint(inline_winner, block_winner),
        }
    }

    fn paints(&self, xs: &[f32], ys: &[f32], table_width: f32, rtl: bool) -> Vec<EdgePaint> {
        let per = self.per_row as i64;
        let columns = xs.len().saturating_sub(1);
        let rows = ys.len().saturating_sub(1);
        let mut out = Vec::new();
        for index in 0..self.edges.len() {
            let at = index as i64;
            let Some(edge) = self.painted(at) else {
                continue;
            };
            let row = index / self.per_row;
            let column = index % self.per_row / 2;
            let inline = index % self.per_row % 2 == 1;
            let [mut x, mut y, mut w, mut h];
            if inline {
                if column >= columns || row > rows {
                    continue;
                }
                let start = self.joint(at - 2, at, at - (per + 1), at - 1);
                let end = self.joint(at, at + 2, at - (per - 1), at + 1);
                x = xs[column];
                w = xs[column + 1] - xs[column];
                y = ys[row] - half(edge.width);
                h = edge.width;
                if start.winner != -1 && start.inline_compare != 1 {
                    x -= half(start.inline);
                    w += half(start.inline);
                } else {
                    x += half(start.inline);
                    w -= half(start.inline);
                }
                if end.winner != -1 && end.inline_compare != -1 {
                    w += half(end.inline);
                } else {
                    w -= half(end.inline);
                }
            } else {
                if row >= rows || column > columns {
                    continue;
                }
                let start = self.joint(at - 1, at + 1, at - per, at);
                let end = self.joint(at + per - 1, at + per + 1, at, at + per);
                x = xs[column] - half(edge.width);
                w = edge.width;
                y = ys[row];
                h = ys[row + 1] - ys[row];
                if start.winner != 1 && start.block_compare != 1 {
                    y -= half(start.block);
                    h += half(start.block);
                } else {
                    y += half(start.block);
                    h -= half(start.block);
                }
                if end.winner != 1 && end.block_compare != -1 {
                    h += half(end.block);
                } else {
                    h -= half(end.block);
                }
            }
            if rtl {
                x = table_width - x - w;
            }
            let (x0, x1, y0, y1) = (x.round(), (x + w).round(), y.round(), (y + h).round());
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            side_paints(&mut out, [x0, y0, x1, y1], inline, edge);
        }
        out
    }
}

pub(super) fn rule_paints(
    out: &mut Vec<EdgePaint>,
    rect: [f32; 4],
    style: BorderStyle,
    color: Rgba,
) {
    let edge = Edge {
        style,
        width: rect[2] - rect[0],
        color,
        ..EMPTY_EDGE
    };
    side_paints(out, rect, false, &edge);
}

fn side_paints(out: &mut Vec<EdgePaint>, [x0, y0, x1, y1]: [f32; 4], inline: bool, edge: &Edge) {
    let fill = |out: &mut Vec<EdgePaint>, a0: f32, a1: f32, color: Rgba| {
        if a1 > a0 {
            out.push(EdgePaint {
                kind: 0,
                rect: if inline {
                    [x0, a0, x1 - x0, a1 - a0]
                } else {
                    [a0, y0, a1 - a0, y1 - y0]
                },
                width: 0.0,
                intervals: [0.0; 2],
                color,
            });
        }
    };
    let (a0, a1) = if inline { (y0, y1) } else { (x0, x1) };
    let thickness = a1 - a0;
    let color = edge.color;
    match collapsed(edge.style) {
        BorderStyle::Double if crate::device::pixels(thickness) >= 3.0 => {
            let scale = crate::device::scale();
            let third = ((thickness * scale + 1.0) / 3.0).floor() / scale;
            fill(out, a0, a0 + third, color);
            fill(out, a1 - third, a1, color);
        }
        style @ (BorderStyle::Groove | BorderStyle::Ridge) => {
            let [dark, light] = crate::paint::bevel(color);
            let (first, second) = if style == BorderStyle::Groove {
                (dark, light)
            } else {
                (light, dark)
            };
            let scale = crate::device::scale();
            let middle = a0 + (thickness * scale / 2.0).ceil() / scale;
            fill(out, a0, middle, first);
            fill(out, middle, a1, second);
        }
        style @ (BorderStyle::Dotted | BorderStyle::Dashed) => {
            let dotted = style == BorderStyle::Dotted;
            let scale = crate::device::scale();
            let Some((line, dash)) =
                crate::paint::border_line(dotted, [x0, y0, x1, y1], inline, scale)
                    .and_then(|line| line.dash.map(|dash| (line, dash)))
            else {
                fill(out, a0, a1, color);
                return;
            };
            for rect in line.dots {
                out.push(EdgePaint {
                    kind: 0,
                    rect,
                    width: 0.0,
                    intervals: [0.0; 2],
                    color,
                });
            }
            out.push(EdgePaint {
                kind: if dash.round { 2 } else { 1 },
                rect: [line.from[0], line.from[1], line.to[0], line.to[1]],
                width: line.width,
                intervals: dash.intervals,
                color,
            });
        }
        _ => fill(out, a0, a1, color),
    }
}

fn bounds(paint: &EdgePaint) -> [f32; 4] {
    if paint.kind == 0 {
        return paint.rect;
    }
    let [x0, y0, x1, y1] = paint.rect;
    let reach = paint.width / 2.0;
    [
        x0.min(x1) - reach,
        y0.min(y1) - reach,
        (x1 - x0).abs() + 2.0 * reach,
        (y1 - y0).abs() + 2.0 * reach,
    ]
}

fn overlaps(a: [f32; 4], b: [f32; 4]) -> bool {
    a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
}

fn moved(paint: &EdgePaint, dx: f32, dy: f32) -> EdgePaint {
    let [a, b, c, d] = paint.rect;
    EdgePaint {
        rect: if paint.kind == 0 {
            [a - dx, b - dy, c, d]
        } else {
            [a - dx, b - dy, c - dx, d - dy]
        },
        ..*paint
    }
}

struct TableLines<'a> {
    edges: Option<&'a Edges>,
    locations: &'a [Location],
    rows: &'a [f32],
    start: f32,
    width: f32,
    rtl: bool,
    area: Option<[f32; 4]>,
}

fn span_attribute(value: Option<&str>, min: i64, max: i64, fallback: usize) -> usize {
    let Some(value) = value else { return fallback };
    let trimmed = value.trim_start();
    let digits: String = trimmed.chars().take_while(char::is_ascii_digit).collect();
    match digits.parse::<i64>() {
        Ok(parsed) => parsed.clamp(min, max) as usize,
        Err(_) => fallback,
    }
}

enum Align {
    Start,
    Center,
    End,
    Baseline,
}

fn align(style: Option<&ComputedStyle>) -> Align {
    match style.map_or(VerticalAlign::Baseline, |style| style.vertical_align) {
        VerticalAlign::Top => Align::Start,
        VerticalAlign::Middle => Align::Center,
        VerticalAlign::Bottom => Align::End,
        _ => Align::Baseline,
    }
}

struct Measured {
    height: f32,
    baseline: Option<f32>,
}

fn input(
    run_mode: RunMode,
    known: Size<Option<f32>>,
    parent: Size<Option<f32>>,
    available: Size<AvailableSpace>,
) -> LayoutInput {
    LayoutInput {
        run_mode,
        sizing_mode: SizingMode::InherentSize,
        axis: RequestedAxis::Both,
        known_dimensions: known,
        known_dimensions_are_definite: Size {
            width: true,
            height: true,
        },
        parent_size: parent,
        available_space: available,
        vertical_margins_are_collapsible: Line::FALSE,
    }
}

fn layout_of(
    location: Point<f32>,
    size: Size<f32>,
    border: [f32; 4],
    padding: [f32; 4],
) -> taffy::Layout {
    let rect = |values: [f32; 4]| Rect {
        top: values[0],
        right: values[1],
        bottom: values[2],
        left: values[3],
    };
    taffy::Layout {
        order: 0,
        location,
        size,
        scrollable_overflow_rect: taffy::ScrollableOverflow::ZERO,
        scrollbar_size: Size::ZERO,
        border: rect(border),
        padding: rect(padding),
        margin: rect([0.0; 4]),
    }
}

impl<'a> Layout<'a> {
    fn part_style(&self, b: usize) -> Option<&'a ComputedStyle> {
        self.state.boxes[b]
            .element
            .and_then(|element| self.style(element))
    }

    fn spans(&self, b: usize) -> (usize, usize) {
        let Some(element) = self.state.boxes[b]
            .element
            .and_then(|element| self.tree.element(element))
            .filter(|element| matches!(element.tag.as_str(), "td" | "th"))
        else {
            return (1, 1);
        };
        let colspan = span_attribute(element.attr("colspan"), 1, 1000, 1);
        let rowspan = match span_attribute(element.attr("rowspan"), 0, 65534, 1) {
            0 => 65534,
            other => other,
        };
        (colspan, rowspan)
    }

    fn grid(&self, b: usize) -> Grid {
        let mut grid = Grid::default();
        let mut header = None;
        let mut footer = None;
        let mut bodies = Vec::new();
        for &child in &self.state.boxes[b].children {
            match self.state.boxes[child].part {
                Part::Caption => grid.captions.push(child),
                Part::Column | Part::Group => grid.columns.push(child),
                Part::Section(Display::TableHeaderGroup) if header.is_none() => {
                    header = Some(child);
                }
                Part::Section(Display::TableFooterGroup) if footer.is_none() => {
                    footer = Some(child);
                }
                Part::Section(_) => bodies.push(child),
                _ => {}
            }
        }
        let order = header
            .map(|section| (section, false))
            .into_iter()
            .chain(bodies.iter().map(|&section| (section, true)))
            .chain(footer.map(|section| (section, false)));
        for (section, body) in order {
            let first_row = grid.rows.len();
            let row_boxes = self.state.boxes[section].children.clone();
            let section_collapsed = self.part_style(section).is_some_and(|style| style.collapse);
            let count = row_boxes.len();
            let mut spanning: Vec<(usize, usize, usize)> = Vec::new();
            for (index, &row) in row_boxes.iter().enumerate() {
                let first_cell = grid.cells.len();
                let mut current = 0;
                for &cell in &self.state.boxes[row].children {
                    for &(start, span, _) in &spanning {
                        if start <= current && start + span > current {
                            current = start + span;
                        }
                    }
                    let (colspan, rowspan) = self.spans(cell);
                    let rowspan = rowspan.min(count - index);
                    if rowspan > 1 {
                        spanning.push((current, colspan, rowspan));
                    }
                    grid.cells.push(Cell {
                        b: cell,
                        row: grid.rows.len(),
                        column: current,
                        colspan,
                        rowspan,
                    });
                    current += colspan;
                }
                for entry in &mut spanning {
                    entry.2 -= 1;
                }
                spanning.retain(|entry| entry.2 > 0);
                spanning.sort_by_key(|entry| entry.0);
                grid.rows.push(Row {
                    b: row,
                    cells: first_cell..grid.cells.len(),
                    height: 0.0,
                    baseline: 0.0,
                    percent: None,
                    constrained: false,
                    spans: false,
                    collapsed: section_collapsed
                        || self.part_style(row).is_some_and(|style| style.collapse),
                });
            }
            grid.sections.push(Section {
                b: section,
                rows: first_row..grid.rows.len(),
                height: 0.0,
                percent: None,
                constrained: false,
                body,
                redistribute: false,
            });
        }
        grid
    }

    fn column_elements(
        &self,
        grid: &Grid,
        fixed_layout: bool,
    ) -> (Vec<Column>, Vec<(usize, usize, usize)>) {
        let create = |style: Option<&ComputedStyle>, default: Option<f32>| {
            let width = style.and_then(|style| fixed(style.width));
            let min = style.and_then(|style| fixed(style.min_width));
            let mut inline = width.or(default);
            if let (Some(min), Some(value)) = (min, inline) {
                inline = Some(value.max(min));
            }
            let mut pct = style.and_then(|style| percent(style.width));
            if let (Some(value), Some(cap)) =
                (pct, style.and_then(|style| percent(style.max_width)))
            {
                pct = Some(value.min(cap));
            }
            let pct = pct.filter(|value| *value != 0.0);
            Column {
                min: Some(min.unwrap_or(0.0)),
                max: inline,
                percent: pct,
                border_padding: 0.0,
                constrained: inline.is_some(),
                fixed_table: fixed_layout,
                mergeable: !fixed_layout
                    && inline.unwrap_or(0.0) == 0.0
                    && pct.unwrap_or(0.0) == 0.0,
                collapsed: style.is_some_and(|style| style.collapse),
            }
        };
        let span_of = |b: usize| {
            let value = self.state.boxes[b]
                .element
                .and_then(|element| self.tree.element(element))
                .and_then(|element| element.attr("span"));
            span_attribute(value, 1, 1000, 1)
        };
        let mut columns = Vec::new();
        let mut boxes = Vec::new();
        for &b in &grid.columns {
            let style = self.part_style(b);
            if self.state.boxes[b].part == Part::Column {
                let span = span_of(b);
                boxes.push((b, columns.len(), span));
                let column = create(style, None);
                columns.extend(std::iter::repeat_n(column, span));
                continue;
            }
            let group = create(style, None);
            let start = columns.len();
            let children = &self.state.boxes[b].children;
            if children.is_empty() {
                columns.extend(std::iter::repeat_n(group, span_of(b)));
            } else {
                for &col in children {
                    let span = span_of(col);
                    boxes.push((col, columns.len(), span));
                    let default = if fixed_layout { None } else { group.max };
                    let column = create(self.part_style(col), default);
                    columns.extend(std::iter::repeat_n(column, span));
                }
            }
            boxes.push((b, start, columns.len() - start));
        }
        (columns, boxes)
    }

    fn intrinsic_width(&mut self, b: usize, available: AvailableSpace) -> f32 {
        let output = self.compute(
            b,
            LayoutInput {
                axis: RequestedAxis::Horizontal,
                ..input(
                    RunMode::ComputeSize,
                    Size::NONE,
                    Size::NONE,
                    Size {
                        width: available,
                        height: AvailableSpace::MaxContent,
                    },
                )
            },
            None,
        );
        lu(output.size.width)
    }

    fn edges_of(&self, b: usize, basis: f32) -> ([f32; 4], [f32; 4]) {
        let Some(element) = self.state.boxes[b].element else {
            return ([0.0; 4], [0.0; 4]);
        };
        let Some(style) = self.style(element) else {
            return ([0.0; 4], [0.0; 4]);
        };
        let border = self.state.borders.get(&element).map_or_else(
            || std::array::from_fn(|side| style.border(side)),
            |used| used.0,
        );
        let padding = std::array::from_fn(|side| lu(style.padding[side].resolve(basis)));
        (border, padding)
    }

    fn border_padding(&self, b: usize, basis: f32) -> [f32; 4] {
        let (border, padding) = self.edges_of(b, basis);
        std::array::from_fn(|side| border[side] + padding[side])
    }

    fn cell_constraint(&mut self, cell: usize, fixed_layout: bool) -> Constraint {
        let bp = self.border_padding(cell, 0.0);
        let inline_bp = bp[1] + bp[3];
        let style = self.part_style(cell);
        let content_box = style.is_none_or(|style| style.box_sizing == BoxSizing::ContentBox);
        let adjust = |px: f32| {
            if content_box {
                px + inline_bp
            } else {
                px.max(inline_bp)
            }
        };
        let css_inline = style.and_then(|style| fixed(style.width)).map(adjust);
        let css_min = style.and_then(|style| fixed(style.min_width)).map(adjust);
        let mut css_max = style.and_then(|style| fixed(style.max_width)).map(adjust);
        if let (Some(max), Some(min)) = (css_max, css_min) {
            css_max = Some(max.max(min));
        }
        let mut css_percent = style.and_then(|style| percent(style.width));
        if let (Some(value), Some(cap)) = (
            css_percent,
            style.and_then(|style| percent(style.max_width)),
        ) {
            css_percent = Some(value.min(cap));
        }
        let mut resolved_min = if fixed_layout {
            0.0
        } else {
            self.intrinsic_width(cell, AvailableSpace::MinContent)
                .max(css_min.unwrap_or(0.0))
        };
        let mut content_max = match css_inline {
            Some(inline) => inline,
            None => self.intrinsic_width(cell, AvailableSpace::MaxContent),
        };
        if let Some(max) = css_max {
            content_max = content_max.min(max);
            resolved_min = resolved_min.min(max);
        }
        Constraint {
            min: resolved_min,
            max: resolved_min.max(content_max),
            percent: css_percent,
            border_padding: if fixed_layout && css_percent.is_some() && content_box {
                inline_bp
            } else {
                0.0
            },
            constrained: css_inline.is_some(),
        }
    }

    fn columns(
        &mut self,
        grid: &Grid,
        fixed_layout: bool,
        spacing: f32,
    ) -> (Vec<Column>, Vec<(usize, usize, usize)>) {
        let mut cells: Vec<Option<Constraint>> = Vec::new();
        let mut colspans = Vec::new();
        let first = grid
            .sections
            .iter()
            .find(|section| !section.rows.is_empty())
            .map(|section| section.rows.start);
        for cell in &grid.cells {
            if fixed_layout && Some(cell.row) != first {
                let limit = cell.column + cell.colspan;
                if limit > cells.len() {
                    cells.resize(limit, None);
                }
                continue;
            }
            let limit = if fixed_layout {
                cell.column + cell.colspan
            } else {
                cell.column + 1
            };
            if limit > cells.len() {
                cells.resize(limit, None);
            }
            let constraint = self.cell_constraint(cell.b, fixed_layout);
            if cell.colspan == 1 {
                match &mut cells[cell.column] {
                    Some(existing) => existing.encompass(&constraint),
                    slot => *slot = Some(constraint),
                }
            } else {
                colspans.push((constraint, cell.column, cell.colspan));
            }
        }
        let (mut columns, boxes) = self.column_elements(grid, fixed_layout);
        if columns.len() < cells.len() {
            columns.resize(
                cells.len(),
                Column {
                    fixed_table: fixed_layout,
                    mergeable: !fixed_layout,
                    ..Column::default()
                },
            );
        } else if columns.len() > cells.len() {
            let mut last = columns.len();
            while last > cells.len() && columns[last - 1].mergeable {
                last -= 1;
            }
            columns.truncate(last);
        }
        for &(_, start, span) in &colspans {
            if start < columns.len() {
                let end = (start + span).min(columns.len());
                let range = &mut columns[start..end];
                let at = range
                    .iter()
                    .position(|column| !column.collapsed)
                    .unwrap_or(0);
                range[at].mergeable = false;
            }
        }
        for (column, cell) in columns.iter_mut().zip(&cells) {
            column.encompass(cell.as_ref());
        }
        colspans.sort_by_key(|&(_, start, span)| (span, start));
        for (constraint, start, span) in &colspans {
            if fixed_layout {
                distribute_colspan_fixed(&mut columns, constraint, *start, *span, spacing);
            } else {
                distribute_colspan_auto(&mut columns, constraint, *start, *span, spacing);
            }
        }
        let mut total = 0.0;
        for column in &mut columns {
            if let Some(value) = column.percent {
                let value = if !fixed_layout && value + total > 100.0 {
                    100.0 - total
                } else {
                    value
                };
                column.percent = Some(value);
                total += value;
            }
            column.min = Some(column.min());
            column.max = Some(column.max());
        }
        if fixed_layout && total > 100.0 {
            for column in &mut columns {
                if let Some(value) = column.percent {
                    column.percent = Some(value * 100.0 / total);
                }
            }
        }
        (columns, boxes)
    }

    fn measure_cell(&mut self, cell: usize, width: f32, basis: f32) -> Measured {
        let output = self.compute(
            cell,
            input(
                RunMode::PerformLayout,
                Size {
                    width: Some(width),
                    height: None,
                },
                Size {
                    width: Some(basis),
                    height: None,
                },
                Size {
                    width: AvailableSpace::Definite(width),
                    height: AvailableSpace::MaxContent,
                },
            ),
            None,
        );
        let height = lu(output.size.height);
        let filled = self.has_flow_content(cell);
        let baseline = filled.then(|| {
            let bp = self.border_padding(cell, basis);
            self.first_baseline(cell).unwrap_or(height - bp[2])
        });
        Measured { height, baseline }
    }

    fn has_flow_content(&self, b: usize) -> bool {
        let node = &self.state.boxes[b];
        node.children.iter().any(|&child| {
            !matches!(
                self.state.boxes[child].style.position,
                taffy::style::Position::Absolute | taffy::style::Position::Fixed
            )
        }) || node
            .inline
            .as_ref()
            .is_some_and(|inline| !inline.fragments.is_empty())
    }

    fn content_extent(&self, b: usize) -> Option<f32> {
        let node = &self.state.boxes[b];
        if node.content != super::Content::Flow {
            return None;
        }
        let bottom = node
            .children
            .iter()
            .map(|&child| &self.state.boxes[child])
            .filter(|child| {
                !matches!(
                    child.style.position,
                    taffy::style::Position::Absolute | taffy::style::Position::Fixed
                )
            })
            .map(|child| {
                child.layout.location.y + child.layout.size.height + child.layout.margin.bottom
            })
            .fold(None, |most: Option<f32>, value| {
                Some(most.map_or(value, |most| most.max(value)))
            })?;
        Some(bottom)
    }

    fn distribute_rows(
        &self,
        rows: &mut [Row],
        range: Range<usize>,
        desired: f32,
        rowspan: bool,
        spacing: f32,
        basis: Option<f32>,
    ) {
        let count = range.len();
        if count == 0 {
            return;
        }
        let deficit = |row: &Row| match (row.percent, basis) {
            (Some(pct), Some(basis)) => (lu(pct * basis / 100.0) - row.height).max(0.0),
            _ => 0.0,
        };
        let mut total = 0.0;
        let mut origins = Vec::new();
        let mut percents = Vec::new();
        let mut percent_deficit = 0.0;
        let mut empty = Vec::new();
        let mut unconstrained_empty = Vec::new();
        let mut nonempty = Vec::new();
        let mut constrained_nonempty = 0;
        let mut unconstrained_nonempty = Vec::new();
        let mut unconstrained_size = 0.0;
        for index in range.clone() {
            let row = &rows[index];
            total += row.height;
            if rowspan && index != range.start && row.spans {
                origins.push(index);
            }
            let mut is_empty = row.height == 0.0;
            if row.percent.is_some_and(|pct| pct != 0.0) && basis.is_some() && deficit(row) != 0.0 {
                percents.push(index);
                percent_deficit += deficit(row);
                is_empty = false;
            }
            let constrained = row.constrained && (row.percent.is_none() || basis.is_some());
            if is_empty {
                empty.push(index);
                if !constrained {
                    unconstrained_empty.push(index);
                }
            } else {
                nonempty.push(index);
                if constrained {
                    constrained_nonempty += 1;
                } else {
                    unconstrained_nonempty.push(index);
                    unconstrained_size += row.height;
                }
            }
        }
        let mut distributable = desired - spacing * (count - 1) as f32 - total;
        if distributable <= 0.0 {
            return;
        }
        if !percents.is_empty() {
            let available = percent_deficit.min(distributable);
            let mut remaining = available;
            for &index in &percents {
                let delta = mul_div(available, deficit(&rows[index]), percent_deficit);
                rows[index].height += delta;
                total += delta;
                distributable -= delta;
                remaining -= delta;
            }
            if let Some(&last) = percents.last() {
                rows[last].height += remaining;
                total += remaining;
            }
            distributable -= remaining;
            if distributable <= 0.0 {
                return;
            }
        }
        let spread = |rows: &mut [Row], targets: &[usize], share: &dyn Fn(&Row) -> f32| {
            let mut remaining = distributable;
            for &index in targets {
                let delta = share(&rows[index]);
                rows[index].height += delta;
                remaining -= delta;
            }
            if let Some(&last) = targets.last() {
                rows[last].height = (rows[last].height + remaining).max(0.0);
            }
        };
        if rowspan && !origins.is_empty() {
            let each = split(distributable, origins.len());
            spread(rows, &origins, &|_| each);
            return;
        }
        if !unconstrained_nonempty.is_empty() {
            spread(rows, &unconstrained_nonempty, &|row| {
                mul_div(distributable, row.height, unconstrained_size)
            });
            return;
        }
        if !empty.is_empty() {
            let only_empty = empty.len() == count;
            if rowspan {
                if only_empty {
                    if let Some(&last) = empty.last() {
                        rows[last].height += distributable;
                    }
                    return;
                }
            } else if only_empty || empty.len() + constrained_nonempty == count {
                let grow = if unconstrained_empty.is_empty() {
                    &empty
                } else {
                    &unconstrained_empty
                };
                let each = split(distributable, grow.len());
                spread(rows, grow, &|_| each);
                return;
            }
        }
        if !nonempty.is_empty() {
            spread(rows, &nonempty, &|row| {
                mul_div(distributable, row.height, total)
            });
        }
    }

    fn distribute_sections(&self, grid: &mut Grid, spacing: f32, table: f32) {
        if grid.sections.is_empty() {
            return;
        }
        let available = (table - (grid.sections.len() + 1) as f32 * spacing).max(0.0);
        let percent_size = |section: &Section| {
            section
                .height
                .max(lu(section.percent.unwrap_or(0.0) * available / 100.0))
        };
        let mut min_guess: f32 = grid.sections.iter().map(|section| section.height).sum();
        let percent_guess: f32 = grid
            .sections
            .iter()
            .map(|section| {
                if section.percent.is_some() {
                    percent_size(section)
                } else {
                    section.height
                }
            })
            .sum();
        if available <= min_guess {
            return;
        }
        let percents: Vec<usize> = (0..grid.sections.len())
            .filter(|&index| grid.sections[index].percent.is_some())
            .collect();
        if !percents.is_empty() && percent_guess > min_guess {
            let distributable = percent_guess.min(available) - min_guess;
            let difference = percent_guess - min_guess;
            let mut remaining = distributable;
            for &index in &percents {
                let section = &grid.sections[index];
                let delta = mul_div(
                    distributable,
                    percent_size(section) - section.height,
                    difference,
                );
                let section = &mut grid.sections[index];
                section.height += delta;
                section.redistribute = true;
                remaining -= delta;
                min_guess += delta;
            }
            if let Some(&last) = percents.last() {
                grid.sections[last].height += remaining;
                min_guess += remaining;
            }
        }
        let classes = |body_only: bool| {
            let pick = |class: u8| -> Vec<usize> {
                (0..grid.sections.len())
                    .filter(|&index| {
                        let section = &grid.sections[index];
                        let kind = if section.percent.is_some() {
                            2
                        } else if section.constrained {
                            1
                        } else {
                            0
                        };
                        kind == class && (!body_only || section.body)
                    })
                    .collect()
            };
            [pick(0), pick(1), pick(2)]
        };
        let has_body = grid.sections.iter().any(|section| section.body);
        let grow = classes(has_body)
            .into_iter()
            .find(|class| !class.is_empty())
            .unwrap_or_default();
        let distributable = available - min_guess;
        if distributable > 0.0 && !grow.is_empty() {
            let size: f32 = grow.iter().map(|&index| grid.sections[index].height).sum();
            let mut remaining = distributable;
            for &index in &grow {
                let section = &mut grid.sections[index];
                let delta = if size > 0.0 {
                    mul_div(distributable, section.height, size)
                } else {
                    split(distributable, grow.len())
                };
                section.height += delta;
                section.redistribute = true;
                remaining -= delta;
            }
            if let Some(&last) = grow.last() {
                grid.sections[last].height += remaining;
            }
        }
        for index in 0..grid.sections.len() {
            let section = &grid.sections[index];
            if section.redistribute {
                let (range, height) = (section.rows.clone(), section.height);
                self.distribute_rows(&mut grid.rows, range, height, false, spacing, Some(height));
            }
        }
    }

    fn collapse(
        &mut self,
        grid: &Grid,
        count: usize,
        table: Option<NodeId>,
        rtl: bool,
    ) -> ([f32; 4], Edges) {
        let rows = grid.rows.len();
        let mut edges = Edges::new(rows, count);
        let clamp = |cell: &Cell| {
            let colspan = cell.colspan.min(count.saturating_sub(cell.column)).max(1);
            [cell.row, cell.column, cell.rowspan, colspan]
        };
        for cell in &grid.cells {
            if cell.column >= count {
                continue;
            }
            if let Some(style) = self.part_style(cell.b) {
                edges.rect(clamp(cell), style, rtl, true);
            }
        }
        for (index, row) in grid.rows.iter().enumerate() {
            if let Some(style) = self.part_style(row.b) {
                edges.rect([index, 0, 1, count], style, rtl, false);
            }
        }
        for section in &grid.sections {
            if let Some(style) = self.part_style(section.b) {
                edges.rect(
                    [section.rows.start, 0, section.rows.len(), count],
                    style,
                    rtl,
                    false,
                );
            }
        }
        let (_, boxes) = self.column_elements(grid, false);
        for pass in [Part::Column, Part::Group] {
            for &(b, start, span) in &boxes {
                if self.state.boxes[b].part != pass || start >= count {
                    continue;
                }
                if let Some(style) = self.part_style(b) {
                    edges.rect([0, start, rows, span.min(count - start)], style, rtl, false);
                }
            }
        }
        if let Some(style) = table.and_then(|table| self.style(table)) {
            edges.rect([0, 0, rows, count], style, rtl, false);
        }
        for cell in &grid.cells {
            if cell.column >= count {
                continue;
            }
            let (widths, colors) = edges.sides(clamp(cell), rtl);
            self.set_used_border(cell.b, widths, colors);
        }
        let (widths, colors) = edges.sides([0, 0, rows, count], rtl);
        if let Some(table) = table {
            self.state.borders.insert(table, (widths, colors));
        }
        (widths, edges)
    }

    fn set_used_border(&mut self, b: usize, widths: [f32; 4], colors: [Rgba; 4]) {
        let node = &mut self.state.boxes[b];
        let border = Rect {
            top: taffy::LengthPercentage::length(widths[0]),
            right: taffy::LengthPercentage::length(widths[1]),
            bottom: taffy::LengthPercentage::length(widths[2]),
            left: taffy::LengthPercentage::length(widths[3]),
        };
        if node.style.border != border {
            node.style.border = border;
            node.cache.clear();
        }
        if let Some(element) = node.element {
            self.state.borders.insert(element, (widths, colors));
        }
    }

    fn restore_borders(&mut self, grid: &Grid, table: Option<NodeId>) {
        for cell in &grid.cells {
            let Some(element) = self.state.boxes[cell.b].element else {
                continue;
            };
            if self.state.borders.remove(&element).is_some()
                && let Some(style) = self.style(element)
            {
                let style = super::box_style(style);
                let node = &mut self.state.boxes[cell.b];
                node.style.border = style.border;
                node.cache.clear();
            }
        }
        if let Some(table) = table {
            self.state.borders.remove(&table);
        }
    }

    fn paint_table(&mut self, grid: &Grid, table: Option<NodeId>, lines: TableLines<'_>) {
        for cell in &grid.cells {
            if let Some(element) = self.state.boxes[cell.b].element {
                self.state.tables.remove(&element);
            }
        }
        let Some(table) = table else {
            return;
        };
        self.state.tables.remove(&table);
        let mut paint = TablePaint {
            area: lines.area,
            ..TablePaint::default()
        };
        if let Some(edges) = lines.edges
            && let Some(last) = lines.locations.last()
        {
            let columns = edges.per_row / 2 - 1;
            let xs: Vec<f32> = (0..=columns)
                .map(|column| {
                    lines.start
                        + lines
                            .locations
                            .get(column)
                            .map_or(last.offset + last.size, |location| location.offset)
                })
                .collect();
            let ys = lines.rows;
            let paints = edges.paints(&xs, ys, lines.width, lines.rtl);
            for cell in &grid.cells {
                let Some(element) = self.state.boxes[cell.b].element else {
                    continue;
                };
                let end = (cell.column + cell.colspan).min(columns);
                let bottom = (cell.row + cell.rowspan).min(ys.len().saturating_sub(1));
                if cell.column >= end || cell.row >= bottom {
                    continue;
                }
                let mut rect = [
                    xs[cell.column],
                    ys[cell.row],
                    xs[end] - xs[cell.column],
                    ys[bottom] - ys[cell.row],
                ];
                if lines.rtl {
                    rect[0] = lines.width - rect[0] - rect[2];
                }
                paint.holes.push(rect);
                let own: Vec<EdgePaint> = paints
                    .iter()
                    .filter(|edge| overlaps(bounds(edge), rect))
                    .map(|edge| moved(edge, rect[0], rect[1]))
                    .collect();
                if !own.is_empty() {
                    self.state.tables.insert(
                        element,
                        TablePaint {
                            edges: own,
                            ..TablePaint::default()
                        },
                    );
                }
            }
            paint.edges = paints;
        }
        if paint.area.is_some() || !paint.edges.is_empty() {
            self.state.tables.insert(table, paint);
        }
    }

    fn paint_parts(&mut self, grid: &Grid, column_boxes: &[(usize, usize, usize)]) {
        let location = |b: usize| {
            let at = self.state.boxes[b].layout.location;
            [at.x, at.y]
        };
        let mut cells = Vec::with_capacity(grid.cells.len());
        let mut parts: Vec<(usize, [f32; 2], Vec<usize>)> = Vec::new();
        for section in &grid.sections {
            let origin = location(section.b);
            let mut in_section = Vec::new();
            for row in &grid.rows[section.rows.clone()] {
                let [rx, ry] = location(row.b);
                let mut in_row = Vec::new();
                for index in row.cells.clone() {
                    let cell = &grid.cells[index];
                    if self.state.boxes[cell.b]
                        .element
                        .is_some_and(|element| self.state.collapsed.contains(&element))
                    {
                        continue;
                    }
                    let layout = self.state.boxes[cell.b].layout;
                    cells.push((
                        index,
                        [
                            origin[0] + rx + layout.location.x,
                            origin[1] + ry + layout.location.y,
                            layout.size.width,
                            layout.size.height,
                        ],
                    ));
                    in_row.push(cells.len() - 1);
                }
                in_section.extend_from_slice(&in_row);
                parts.push((row.b, [origin[0] + rx, origin[1] + ry], in_row));
            }
            parts.push((section.b, origin, in_section));
        }
        for &(b, start, span) in column_boxes {
            let group = column_boxes.iter().find(|&&(group, _, _)| {
                self.state.boxes[group].part == Part::Group
                    && self.state.boxes[group].children.contains(&b)
            });
            let mut origin = location(b);
            if let Some(&(group, _, _)) = group {
                let [gx, gy] = location(group);
                origin = [origin[0] + gx, origin[1] + gy];
            }
            let within = (0..cells.len())
                .filter(|&at| {
                    let cell = &grid.cells[cells[at].0];
                    cell.column < start + span && cell.column + cell.colspan > start
                })
                .collect();
            parts.push((b, origin, within));
        }
        for (b, [ox, oy], within) in parts {
            let Some(element) = self.state.boxes[b].element else {
                continue;
            };
            self.state.tables.remove(&element);
            if !self.part_style(b).is_some_and(|style| {
                style.background_color.resolve(style.color).a > 0.0
                    || style.paint.has_background_image()
            }) {
                continue;
            }
            let clips = within
                .iter()
                .map(|&at| {
                    let [x, y, width, height] = cells[at].1;
                    [x - ox, y - oy, width, height]
                })
                .collect();
            self.state.tables.insert(
                element,
                TablePaint {
                    clips,
                    ..TablePaint::default()
                },
            );
        }
    }

    fn part_offset(&self, b: usize, basis: f32) -> (f32, f32) {
        self.state.boxes[b].element.map_or((0.0, 0.0), |element| {
            self.relative_offset(element, basis, None)
        })
    }

    fn claim(
        &mut self,
        b: usize,
        candidates: &mut taffy::OofCandidates,
        size: Size<f32>,
        direction: taffy::Direction,
    ) {
        let node = taffy::NodeId::from(b);
        self.clear_hoisted_children(node);
        let claims = taffy::CoreStyle::is_containing_block(&self.state.boxes[b].style);
        if candidates.is_empty() || !claims.absolute && !claims.fixed {
            return;
        }
        let result = taffy::compute_oof_layout_for_area(
            self,
            node,
            candidates.as_slice(),
            taffy::OofPositioningArea {
                size,
                offset: Point::ZERO,
            },
            direction,
            claims,
        );
        self.add_hoisted_children(node, &result.hoisted);
        *candidates = result.unclaimed;
    }

    pub(super) fn move_content(&mut self, b: usize, shift: f32) {
        if shift == 0.0 {
            return;
        }
        if let Some(inline) = self.state.boxes[b].inline.as_mut() {
            for fragment in &mut inline.fragments {
                fragment.y += shift;
            }
        }
        for index in 0..self.state.boxes[b].children.len() {
            let child = self.state.boxes[b].children[index];
            let position = self.state.boxes[child].style.position;
            if !matches!(
                position,
                taffy::style::Position::Absolute | taffy::style::Position::Fixed
            ) {
                self.state.boxes[child].layout.location.y += shift;
            }
        }
        if let Some(first) = self.state.boxes[b].first.as_mut() {
            *first += shift;
        }
    }

    pub(super) fn compute_table(&mut self, b: usize, inputs: LayoutInput) -> LayoutOutput {
        let element = self.state.boxes[b].element;
        let owner = self.state.boxes[b].style_of;
        let style = element.and_then(|element| self.style(element));
        let inherited = self.style(owner);
        let rtl = inherited.is_some_and(|style| style.rtl);
        let collapse = inherited.is_some_and(|style| style.border_collapse);
        let [spacing_x, spacing_y] = if collapse {
            [0.0; 2]
        } else {
            inherited.map_or([0.0; 2], |style| style.border_spacing)
        };
        let fixed_layout = style.is_some_and(|style| style.table_fixed && style.width.is_some());
        let parent_width = inputs.parent_size.width;
        let grid = self.grid(b);
        let mut collapsed_edges = None;
        let (border, padding) = if collapse {
            let cells = grid
                .cells
                .iter()
                .map(|cell| cell.column + if fixed_layout { cell.colspan } else { 1 })
                .max()
                .unwrap_or(0);
            let mut elements = self.column_elements(&grid, fixed_layout).0;
            while elements.last().is_some_and(|column| column.mergeable) {
                elements.pop();
            }
            let (widths, edges) = self.collapse(&grid, cells.max(elements.len()), element, rtl);
            collapsed_edges = Some(edges);
            (widths, [0.0; 4])
        } else {
            self.restore_borders(&grid, element);
            let border = style.map_or([0.0; 4], |style| {
                std::array::from_fn(|side| style.border(side))
            });
            let padding = style.map_or([0.0; 4], |style| {
                std::array::from_fn(|side| {
                    lu(style.padding[side].resolve(parent_width.unwrap_or(0.0)))
                })
            });
            (border, padding)
        };
        let bp: [f32; 4] = std::array::from_fn(|side| border[side] + padding[side]);
        let (columns, column_boxes) = self.columns(&grid, fixed_layout, spacing_x);
        let count = columns.len();
        let bp_inline = bp[1] + bp[3];
        let active = columns.iter().filter(|column| !column.mergeable).count();
        let undistributable = bp_inline
            + if active == 0 {
                2.0
            } else {
                (active + 1) as f32
            } * spacing_x;
        let (grid_min, grid_max) = {
            let mut min = 0.0f32;
            let mut max = 0.0f32;
            let mut estimate = 0.0f32;
            let mut nonpercent = 0.0f32;
            let mut percent_sum = 0.0f32;
            for column in &columns {
                min += if fixed_layout && column.is_fixed() {
                    column.max()
                } else {
                    column.min()
                };
                match column.percent {
                    Some(pct) if pct > 0.0 => {
                        if column.max() > 0.0 {
                            estimate = estimate
                                .max(lu(100.0 / pct * (column.max() - column.border_padding)));
                        }
                    }
                    _ => nonpercent += column.max(),
                }
                max += column.max();
                percent_sum += column.percent.unwrap_or(0.0);
            }
            let percent_sum = percent_sum.min(100.0);
            if percent_sum > 0.0 {
                let from_percent = if nonpercent == 0.0 {
                    0.0
                } else if percent_sum == 100.0 {
                    1_000_000.0
                } else {
                    lu(100.0 / (100.0 - percent_sum) * nonpercent)
                };
                max = max.max(from_percent).max(estimate);
            }
            (min + undistributable, max.max(min) + undistributable)
        };
        let mut caption_min = 0.0f32;
        for &caption in &grid.captions {
            let margin = self.part_style(caption).map_or(0.0, |style| {
                style.margin[1].map_or(0.0, |m| m.px) + style.margin[3].map_or(0.0, |m| m.px)
            });
            caption_min =
                caption_min.max(self.intrinsic_width(caption, AvailableSpace::MinContent) + margin);
        }
        let stretched = inputs.known_dimensions.width;
        let used = match stretched {
            Some(width) => width,
            None => {
                let resolve = |len: Option<Len>| {
                    len.and_then(|len| {
                        if len.pct != 0.0 {
                            parent_width.map(|basis| len.resolve(basis))
                        } else {
                            Some(len.px)
                        }
                    })
                    .map(|value| {
                        if style.is_some_and(|style| style.box_sizing == BoxSizing::ContentBox) {
                            lu(value) + bp_inline
                        } else {
                            lu(value)
                        }
                    })
                };
                let css = resolve(style.and_then(|style| style.width));
                let mut used = match (css, inputs.available_space.width) {
                    (Some(width), _) => width,
                    (None, AvailableSpace::MinContent) => grid_min,
                    (None, AvailableSpace::MaxContent) => grid_max,
                    (None, AvailableSpace::Definite(available)) => {
                        available.min(grid_max).max(grid_min)
                    }
                };
                if let Some(max) = resolve(style.and_then(|style| style.max_width)) {
                    used = used.min(max);
                }
                if let Some(min) = resolve(style.and_then(|style| style.min_width)) {
                    used = used.max(min);
                }
                used.max(grid_min).max(caption_min)
            }
        };
        let assignable = (used - undistributable).max(0.0);
        let sizes = if fixed_layout {
            distribute_fixed(assignable, &columns)
        } else {
            distribute_auto(assignable, &columns, true)
        };
        let locations = column_locations(&columns, &sizes, spacing_x, false);
        let shrinks = columns.iter().any(|column| column.collapsed);
        let placed_locations = if shrinks {
            column_locations(&columns, &sizes, spacing_x, true)
        } else {
            locations.clone()
        };
        let grid_width = |locations: &[Location]| {
            locations
                .last()
                .map(|last| last.offset + last.size + bp_inline + spacing_x)
        };
        let width = match grid_width(&locations) {
            Some(width) => width,
            None if stretched.is_some()
                || style
                    .is_some_and(|style| style.width.is_some() || style.min_width.is_some()) =>
            {
                assignable + undistributable
            }
            None if caption_min > 0.0 => caption_min.max(bp_inline),
            None if collapse => 0.0,
            None => assignable + bp_inline,
        }
        .max(caption_min);
        let sized = stretched.is_some() || style.is_some_and(|style| style.width.is_some());
        let pre_collapse_width = width;
        let width = match grid_width(&placed_locations) {
            Some(collapsed) if shrinks && !sized => collapsed.max(caption_min),
            _ => width,
        };
        if inputs.run_mode == RunMode::ComputeSize && inputs.axis == RequestedAxis::Horizontal {
            return LayoutOutput::from_outer_size(Size { width, height: 0.0 });
        }
        let grid_inline = pre_collapse_width - bp_inline;
        let span = |cell: &Cell| {
            let start = cell.column.min(count.saturating_sub(1));
            let end = (cell.column + cell.colspan - 1).min(count.saturating_sub(1));
            (start, end)
        };
        let span_width = |locations: &[Location], cell: &Cell| {
            let (start, end) = span(cell);
            match (locations.get(start), locations.get(end)) {
                (Some(first), Some(last)) => last.offset + last.size - first.offset,
                _ => 0.0,
            }
        };
        let mut grid = grid;
        let mut measured = Vec::with_capacity(grid.cells.len());
        for section_index in 0..grid.sections.len() {
            let range = grid.sections[section_index].rows.clone();
            let mut rowspans = Vec::new();
            let mut total_percent = 0.0f32;
            let mut section_height = 0.0;
            for row_index in range.clone() {
                let mut max_cell = 0.0f32;
                let mut row_percent: Option<f32> = None;
                let mut constrained = false;
                let mut spans = false;
                let mut ascent: Option<f32> = None;
                let mut descent: Option<f32> = None;
                let mut fallback: Option<f32> = None;
                for cell_index in grid.rows[row_index].cells.clone() {
                    let cell = &grid.cells[cell_index];
                    let (cell_box, rowspan) = (cell.b, cell.rowspan);
                    let measure =
                        self.measure_cell(cell_box, span_width(&locations, cell), grid_inline);
                    let cell_style = self.part_style(cell_box);
                    let spec = cell_style.and_then(|style| style.height);
                    let bp = self.border_padding(cell_box, grid_inline);
                    if let Some(baseline) = measure.baseline
                        && matches!(align(cell_style), Align::Baseline)
                    {
                        ascent = Some(ascent.map_or(baseline, |value| value.max(baseline)));
                        descent = Some(if rowspan > 1 {
                            descent.unwrap_or(0.0)
                        } else {
                            descent.map_or(measure.height - baseline, |value| {
                                value.max(measure.height - baseline)
                            })
                        });
                    }
                    if ascent.is_none() {
                        fallback = Some(fallback.map_or(bp[2], |value| value.min(bp[2])));
                    }
                    let css_percent = percent(spec);
                    let css_block = fixed(spec).map(|px| {
                        let block_bp = bp[0] + bp[2];
                        if cell_style.is_some_and(|style| style.box_sizing == BoxSizing::BorderBox)
                        {
                            px.max(block_bp)
                        } else {
                            px + block_bp
                        }
                    });
                    if rowspan <= 1 {
                        if css_block.is_some() || css_percent.is_some() {
                            constrained = true;
                        }
                        if let Some(pct) = css_percent {
                            row_percent = Some(row_percent.unwrap_or(0.0).max(pct));
                        }
                        max_cell = max_cell.max(measure.height).max(css_block.unwrap_or(0.0));
                    } else {
                        spans = true;
                        rowspans.push((
                            row_index,
                            rowspan,
                            measure.height.max(css_block.unwrap_or(0.0)),
                        ));
                    }
                    measured.push((cell_index, measure));
                }
                let row_style = self.part_style(grid.rows[row_index].b);
                let row_height = row_style.and_then(|style| style.height);
                if let Some(pct) = percent(row_height) {
                    constrained = true;
                    row_percent = Some(row_percent.unwrap_or(0.0).max(pct));
                } else if let Some(px) = fixed(row_height) {
                    constrained = true;
                    max_cell = max_cell.max(px);
                }
                let height = match ascent {
                    Some(ascent) => max_cell.max(ascent + descent.unwrap_or(0.0)),
                    None => max_cell,
                };
                let baseline = match (ascent, fallback) {
                    (Some(ascent), _) => ascent,
                    (None, Some(fallback)) => (height - fallback).max(0.0),
                    _ => 0.0,
                };
                let percent = row_percent.map(|pct| {
                    let value = (100.0 - total_percent).min(pct);
                    total_percent += value;
                    value
                });
                let row = &mut grid.rows[row_index];
                row.height = height;
                row.baseline = baseline;
                row.percent = percent;
                row.constrained = constrained;
                row.spans = spans;
                section_height += height;
            }
            rowspans.sort_by(|a, b| {
                let (a_end, b_end) = (a.0 + a.1, b.0 + b.1);
                if a.0 == b.0 && a.1 == b.1 {
                    b.2.total_cmp(&a.2)
                } else if a.0 >= b.0 && a_end <= b_end {
                    std::cmp::Ordering::Less
                } else if b.0 >= a.0 && b_end <= a_end {
                    std::cmp::Ordering::Greater
                } else {
                    a.0.cmp(&b.0)
                }
            });
            for &(start, span, height) in &rowspans {
                self.distribute_rows(
                    &mut grid.rows,
                    start..start + span,
                    height,
                    true,
                    spacing_y,
                    None,
                );
            }
            section_height += spacing_y * range.len().saturating_sub(1) as f32;
            let section_style = self.part_style(grid.sections[section_index].b);
            let section_css = section_style.and_then(|style| style.height);
            if let Some(px) = fixed(section_css)
                && px > section_height
            {
                self.distribute_rows(
                    &mut grid.rows,
                    range.clone(),
                    px,
                    false,
                    spacing_y,
                    Some(px),
                );
                section_height = px;
            }
            let section = &mut grid.sections[section_index];
            section.height = section_height;
            section.percent = percent(section_css);
            section.constrained = section_css.is_some();
        }
        let total: f32 = grid.sections.iter().map(|section| section.height).sum();
        let mut minimal = 0.0f32;
        let css_height = match inputs.known_dimensions.height {
            Some(height) => Some(height),
            None => style
                .and_then(|style| style.height)
                .and_then(|len| {
                    if len.pct != 0.0 {
                        inputs.parent_size.height.map(|basis| len.resolve(basis))
                    } else {
                        Some(len.px)
                    }
                })
                .map(|value| {
                    if style.is_some_and(|style| style.box_sizing == BoxSizing::ContentBox) {
                        lu(value) + bp[0] + bp[2]
                    } else {
                        lu(value)
                    }
                }),
        };
        if let Some(height) = css_height {
            minimal = height;
            let distributable = (height - bp[0] - bp[2]).max(0.0);
            if distributable > total {
                self.distribute_sections(&mut grid, spacing_y, distributable);
            }
        }
        let row_count = grid.rows.len();
        for row in &mut grid.rows {
            if !row.collapsed {
                continue;
            }
            if minimal != 0.0 {
                minimal -= row.height;
                if row_count > 1 {
                    minimal -= spacing_y;
                }
            }
            row.height = 0.0;
        }
        for section in &mut grid.sections {
            let rows = &grid.rows[section.rows.clone()];
            if !rows.is_empty() {
                let shown = rows.iter().filter(|row| !row.collapsed).count();
                section.height = rows.iter().map(|row| row.height).sum::<f32>()
                    + spacing_y * shown.saturating_sub(1) as f32;
            }
        }
        let perform = inputs.run_mode == RunMode::PerformLayout;
        let mut y = 0.0;
        let mut candidates = taffy::OofCandidates::new();
        let caption_bottom = inherited.is_some_and(|style| style.caption_bottom);
        let place_captions = |layout: &mut Self, y: &mut f32, bottom: bool| {
            for &caption in &grid.captions {
                let caption_style = layout.part_style(caption);
                let side = caption_style.map_or(caption_bottom, |style| style.caption_bottom);
                if side != bottom {
                    continue;
                }
                let margin: [f32; 4] = caption_style.map_or([0.0; 4], |style| {
                    std::array::from_fn(|index| {
                        style.margin[index].map_or(0.0, |m| lu(m.resolve(width)))
                    })
                });
                let available = (width - margin[1] - margin[3]).max(0.0);
                let known = caption_style
                    .and_then(|style| style.width)
                    .is_none()
                    .then_some(available);
                let output = layout.compute(
                    caption,
                    input(
                        if perform {
                            RunMode::PerformLayout
                        } else {
                            RunMode::ComputeSize
                        },
                        Size {
                            width: known,
                            height: None,
                        },
                        Size {
                            width: Some(width),
                            height: None,
                        },
                        Size {
                            width: AvailableSpace::Definite(available),
                            height: AvailableSpace::MaxContent,
                        },
                    ),
                    None,
                );
                *y += margin[0];
                if perform {
                    let edges = caption_style
                        .map_or(([0.0; 4], [0.0; 4]), |style| super::edges(style, width));
                    let mut placed = layout_of(
                        Point {
                            x: margin[3],
                            y: *y,
                        },
                        output.size,
                        edges.1,
                        edges.0,
                    );
                    placed.margin = Rect {
                        top: margin[0],
                        right: margin[1],
                        bottom: margin[2],
                        left: margin[3],
                    };
                    placed.scrollable_overflow_rect = output.scrollable_overflow_rect;
                    layout.state.boxes[caption].layout = placed;
                }
                *y += output.size.height + margin[2];
            }
        };
        place_captions(self, &mut y, false);
        let grid_start = y;
        y += bp[0];
        let section_width = (width - bp_inline - 2.0 * spacing_x).max(0.0);
        let mut after_last = 0.0;
        let mut section_offsets = Vec::with_capacity(grid.sections.len());
        for section in &grid.sections {
            let before = y;
            y += spacing_y;
            if section.rows.is_empty() {
                y = before;
            }
            section_offsets.push(y);
            y += section.height;
            after_last = spacing_y;
        }
        let end = y + after_last + bp[2];
        let grid_height = (end - grid_start).max(minimal);
        y = grid_start + grid_height;
        place_captions(self, &mut y, true);
        let height = y;
        if perform {
            let restricted = style.is_some_and(|style| style.height.is_some());
            let direction = if rtl {
                taffy::Direction::Rtl
            } else {
                taffy::Direction::Ltr
            };
            let mut row_lines = Vec::with_capacity(grid.rows.len() + 1);
            for (index, section) in grid.sections.iter().enumerate() {
                let section_y = section_offsets[index];
                let section_x = bp[3] + spacing_x;
                let (section_dx, section_dy) = self.part_offset(section.b, width);
                self.state.boxes[section.b].layout = layout_of(
                    Point {
                        x: section_x + section_dx,
                        y: section_y + section_dy,
                    },
                    Size {
                        width: section_width,
                        height: section.height,
                    },
                    [0.0; 4],
                    [0.0; 4],
                );
                let mut row_y = 0.0;
                let mut leading = true;
                for row_index in section.rows.clone() {
                    let row = &grid.rows[row_index];
                    if !leading && !row.collapsed {
                        row_y += spacing_y;
                    }
                    leading &= row.collapsed;
                    row_lines.push(section_y + row_y);
                    let (row_b, row_height) = (row.b, row.height);
                    let (row_dx, row_dy) = self.part_offset(row_b, section_width);
                    self.state.boxes[row_b].layout = layout_of(
                        Point {
                            x: row_dx,
                            y: row_y + row_dy,
                        },
                        Size {
                            width: section_width,
                            height: row_height,
                        },
                        [0.0; 4],
                        [0.0; 4],
                    );
                    row_y += row_height;
                }
                let mut section_candidates = taffy::OofCandidates::new();
                for row_index in section.rows.clone() {
                    let mut row_candidates = taffy::OofCandidates::new();
                    for cell_index in grid.rows[row_index].cells.clone() {
                        let cell = &grid.cells[cell_index];
                        let cell_width = span_width(&placed_locations, cell);
                        let mut cell_height = 0.0;
                        if !grid.rows[row_index].collapsed {
                            for (offset, spanned) in
                                (row_index..row_index + cell.rowspan).enumerate()
                            {
                                if grid.rows[spanned].collapsed {
                                    continue;
                                }
                                if offset > 0 {
                                    cell_height += spacing_y;
                                }
                                cell_height += grid.rows[spanned].height;
                            }
                        }
                        let (start, end) = span(cell);
                        let mut x = placed_locations
                            .get(start)
                            .map_or(0.0, |location| location.offset)
                            - spacing_x;
                        if rtl {
                            x = section_width - x - cell_width;
                        }
                        let hidden = placed_locations.get(start..=end).is_some_and(|spanned| {
                            spanned.iter().all(|location| location.collapsed)
                        });
                        let cell_box = cell.b;
                        let measure = measured
                            .iter()
                            .find(|(index, _)| *index == cell_index)
                            .map(|(_, measure)| (measure.height, measure.baseline));
                        let (intrinsic, baseline) = measure.unwrap_or((cell_height, None));
                        let cell_style = self.part_style(cell_box);
                        let definite = cell_style
                            .is_some_and(|style| fixed(style.height).is_some())
                            || cell_height > intrinsic && restricted;
                        self.state.boxes[cell_box].cache.clear();
                        let mut output = self.compute(
                            cell_box,
                            LayoutInput {
                                known_dimensions_are_definite: Size {
                                    width: true,
                                    height: definite,
                                },
                                ..input(
                                    RunMode::PerformLayout,
                                    Size {
                                        width: Some(cell_width),
                                        height: Some(cell_height),
                                    },
                                    Size {
                                        width: Some(grid_inline),
                                        height: None,
                                    },
                                    Size {
                                        width: AvailableSpace::Definite(cell_width),
                                        height: AvailableSpace::Definite(cell_height),
                                    },
                                )
                            },
                            None,
                        );
                        let (cell_border, cell_padding) = self.edges_of(cell_box, grid_inline);
                        let intrinsic = if definite {
                            self.content_extent(cell_box).map_or(intrinsic, |bottom| {
                                lu(bottom + cell_border[2] + cell_padding[2])
                            })
                        } else {
                            intrinsic
                        };
                        let free = cell_height - intrinsic;
                        let shift = match align(self.part_style(cell_box)) {
                            Align::Start => 0.0,
                            Align::Center => split(free.max(0.0), 2),
                            Align::End => free.max(0.0),
                            Align::Baseline => baseline
                                .map_or(0.0, |baseline| grid.rows[row_index].baseline - baseline),
                        };
                        self.move_content(cell_box, shift);
                        let cell_style = self.part_style(cell_box);
                        let block = fixed(cell_style.and_then(|style| style.height)).map(|px| {
                            let edges =
                                cell_border[0] + cell_padding[0] + cell_border[2] + cell_padding[2];
                            if cell_style
                                .is_some_and(|style| style.box_sizing == BoxSizing::BorderBox)
                            {
                                px.max(edges)
                            } else {
                                px + edges
                            }
                        });
                        let row_block = fixed(
                            self.part_style(grid.rows[row_index].b)
                                .and_then(|style| style.height),
                        );
                        self.state.boxes[cell_box].cell =
                            [shift, block.unwrap_or(0.0).max(row_block.unwrap_or(0.0))];
                        let (cell_dx, cell_dy) = self.part_offset(cell_box, section_width);
                        let mut placed = layout_of(
                            Point {
                                x: x + cell_dx,
                                y: cell_dy,
                            },
                            Size {
                                width: cell_width,
                                height: cell_height,
                            },
                            cell_border,
                            cell_padding,
                        );
                        placed.scrollable_overflow_rect = output.scrollable_overflow_rect;
                        placed.order = cell_index as u32;
                        self.state.boxes[cell_box].layout = placed;
                        if let Some(element) = self.state.boxes[cell_box].element {
                            if hidden {
                                self.state.collapsed.insert(element);
                            } else if !self.state.collapsed.is_empty() {
                                self.state.collapsed.remove(&element);
                            }
                        }
                        self.state.boxes[cell_box].hidden = hidden
                            || !collapse
                                && cell_style.is_some_and(|style| style.empty_cells_hide)
                                && !self.has_flow_content(cell_box);
                        let mut bubbled = output.oof_candidates.take();
                        bubbled.translate(Point {
                            x: x + cell_dx,
                            y: cell_dy + shift,
                        });
                        row_candidates.append(&mut bubbled);
                    }
                    let row_b = grid.rows[row_index].b;
                    let row_layout = self.state.boxes[row_b].layout;
                    self.claim(row_b, &mut row_candidates, row_layout.size, direction);
                    row_candidates.translate(row_layout.location);
                    section_candidates.append(&mut row_candidates);
                }
                let section_layout = self.state.boxes[section.b].layout;
                self.claim(
                    section.b,
                    &mut section_candidates,
                    section_layout.size,
                    direction,
                );
                section_candidates.translate(section_layout.location);
                candidates.append(&mut section_candidates);
            }
            if let Some(last) = grid.rows.last() {
                row_lines.push(row_lines.last().copied().unwrap_or(0.0) + last.height);
            }
            self.paint_table(
                &grid,
                element,
                TableLines {
                    edges: collapsed_edges.as_ref(),
                    locations: &placed_locations,
                    rows: &row_lines,
                    start: if rtl { bp[1] } else { bp[3] },
                    width,
                    rtl,
                    area: (!grid.captions.is_empty()).then_some([
                        0.0,
                        grid_start,
                        width,
                        grid_height,
                    ]),
                },
            );
            let top = section_offsets
                .first()
                .copied()
                .unwrap_or(grid_start + bp[0]);
            let bottom = grid
                .sections
                .last()
                .zip(section_offsets.last())
                .map_or(top, |(section, offset)| offset + section.height);
            let mut spans = Vec::with_capacity(column_boxes.len());
            for &(b, start, span) in &column_boxes {
                let last = (start + span)
                    .saturating_sub(1)
                    .min(count.saturating_sub(1));
                let (offset, size) = match (placed_locations.get(start), placed_locations.get(last))
                {
                    (Some(first), Some(last)) => {
                        (first.offset, last.offset + last.size - first.offset)
                    }
                    _ => (0.0, 0.0),
                };
                let x = if rtl {
                    width - bp[1] - offset - size
                } else {
                    bp[3] + offset
                };
                spans.push((b, x, size));
            }
            for &(b, x, size) in &spans {
                let group = spans.iter().find(|&&(group, _, _)| {
                    self.state.boxes[group].part == Part::Group
                        && self.state.boxes[group].children.contains(&b)
                });
                let (origin_x, origin_y) =
                    group.map_or((0.0, 0.0), |&(_, group_x, _)| (group_x, top));
                self.state.boxes[b].layout = layout_of(
                    Point {
                        x: x - origin_x,
                        y: top - origin_y,
                    },
                    Size {
                        width: size,
                        height: (bottom - top).max(0.0),
                    },
                    [0.0; 4],
                    [0.0; 4],
                );
            }
            self.paint_parts(&grid, &column_boxes);
        }
        let first_baseline = grid
            .sections
            .iter()
            .zip(&section_offsets)
            .find(|(section, _)| !section.rows.is_empty())
            .map(|(section, offset)| offset + grid.rows[section.rows.start].baseline);
        let mut output = LayoutOutput::from_sizes_and_baselines(
            Size { width, height },
            taffy::ScrollableOverflow::new(
                Rect {
                    left: 0.0,
                    right: width,
                    top: 0.0,
                    bottom: height,
                },
                Point { x: false, y: false },
            ),
            Baselines {
                first: first_baseline,
                last: first_baseline,
            },
        );
        if perform {
            output.oof_candidates = candidates;
            output.oof_positioning_area = Some(taffy::OofPositioningArea {
                size: Size {
                    width: (width - border[1] - border[3]).max(0.0),
                    height: (grid_height - border[0] - border[2]).max(0.0),
                },
                offset: Point {
                    x: border[3],
                    y: grid_start + border[0],
                },
            });
        }
        output
    }
}

fn distribute_colspan_auto(
    columns: &mut [Column],
    cell: &Constraint,
    start: usize,
    span: usize,
    spacing: f32,
) {
    if columns.is_empty() || start >= columns.len() {
        return;
    }
    let end = (start + span).min(columns.len());
    let range = &mut columns[start..end];
    let active = range.iter().filter(|column| !column.mergeable).count();
    let inner = active.saturating_sub(1) as f32 * spacing;
    let cell_min = (cell.min - inner).max(0.0);
    let cell_max = (cell.max - inner).max(0.0);
    if let Some(cell_percent) = cell.percent {
        let mut columns_percent = 0.0;
        let (mut all, mut percent_count, mut nonpercent, mut nonpercent_max) = (0, 0, 0, 0.0);
        for column in range.iter_mut() {
            column.max = Some(column.max());
            column.min = Some(column.min());
            if column.mergeable {
                continue;
            }
            all += 1;
            match column.percent {
                Some(value) => {
                    percent_count += 1;
                    columns_percent += value;
                }
                None => {
                    nonpercent += 1;
                    nonpercent_max += column.max();
                }
            }
        }
        let surplus = cell_percent - columns_percent;
        if surplus > 0.0 && all > percent_count {
            for column in range.iter_mut() {
                if column.percent.is_some() || column.mergeable {
                    continue;
                }
                column.percent = Some(if nonpercent_max != 0.0 {
                    surplus * column.max() / nonpercent_max
                } else {
                    surplus / nonpercent as f32
                });
            }
        }
    }
    for column in range.iter_mut() {
        column.min = Some(column.min());
        column.max = Some(column.max());
    }
    let sizes = distribute_auto(cell_min, range, true);
    for (column, size) in range.iter_mut().zip(&sizes) {
        column.min = Some(column.min().max(*size));
    }
    let sizes = distribute_auto(cell_max, range, cell.constrained);
    for (column, size) in range.iter_mut().zip(&sizes) {
        column.max = Some(column.min().max(column.max()).max(*size));
    }
}

fn distribute_colspan_fixed(
    columns: &mut [Column],
    cell: &Constraint,
    start: usize,
    span: usize,
    spacing: f32,
) {
    let end = (start + span).min(columns.len());
    if start >= end {
        return;
    }
    let range = &mut columns[start..end];
    let active = range.iter().filter(|column| !column.mergeable).count();
    if active == 0 {
        return;
    }
    let inner = (active - 1) as f32 * spacing;
    let cell_min = if cell.constrained {
        (cell.min - inner).max(0.0)
    } else {
        0.0
    };
    let cell_max = (cell.max - inner).max(0.0);
    let (mut error_min, mut error_max) = (cell_min, cell_max);
    let new_min = lu(cell_min / active as f32);
    let new_max = lu(cell_max / active as f32);
    let new_percent = cell.percent.map(|value| value / active as f32);
    let mut last = None;
    for (index, column) in range.iter_mut().enumerate() {
        if column.mergeable {
            continue;
        }
        last = Some(index);
        error_min -= new_min;
        error_max -= new_max;
        if column.min.is_none() {
            column.constrained |= cell.constrained;
            column.min = Some(new_min);
        }
        if column.max.is_none() {
            column.constrained |= cell.constrained;
            column.max = Some(new_max);
        }
        if column.percent.is_none() && !column.constrained && new_percent.is_some() {
            column.percent = new_percent;
        }
    }
    if let Some(last) = last {
        let column = &mut range[last];
        column.min = Some(column.min() + error_min);
        column.max = Some(column.max() + error_max);
    }
}
