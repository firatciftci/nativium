use serde_json::{Value, json};

use crate::Core;
use crate::layout::{Frame, Paint};
use crate::paint;
use crate::style::{Display, Profile};
use crate::tree::{Kind, NodeId};
use crate::values::Rgba;

struct Run<'a> {
    index: usize,
    text: &'a str,
    source: &'a [u32],
    rtl: bool,
    word_spacing: f32,
    letter_spacing: f32,
    gaps: &'a [(u32, f32)],
    width: f32,
    style_of: NodeId,
}

pub(crate) struct Cut {
    pub frame: Frame,
    pub index: usize,
    pub from: usize,
    pub to: usize,
    pub sides: [f32; 2],
}

fn sides(from: f32, to: f32, run: f32, frame: f32) -> [f32; 2] {
    if from.min(to) <= 0.0 && from.max(to) >= run {
        [0.0, frame]
    } else {
        [
            crate::device::floor_unit(from.min(to)),
            crate::device::ceil_unit(f64::from(from.max(to))),
        ]
    }
}

impl Core {
    fn run(&self, index: usize) -> Option<Run<'_>> {
        let node = &self.render[index];
        match &node.paint {
            Paint::Text {
                text,
                source,
                rtl,
                word_spacing,
                letter_spacing,
                gaps,
                ..
            } if (!node.hidden || &**text == "\n") && !source.is_empty() => Some(Run {
                index,
                text,
                source,
                rtl: *rtl,
                word_spacing: *word_spacing,
                letter_spacing: *letter_spacing,
                gaps,
                width: node.frame.width,
                style_of: node.style_of,
            }),
            _ => None,
        }
    }

    fn runs_of(&self, node: NodeId) -> Vec<Run<'_>> {
        let Some(&start) = self.render_index.get(&node) else {
            return Vec::new();
        };
        (start..start + self.fragments(node).len())
            .filter_map(|index| self.run(index))
            .collect()
    }

    fn advance(&self, run: &Run, count: usize) -> f32 {
        if count == 0 {
            return 0.0;
        }
        let Some(style) = self.style(run.style_of) else {
            return 0.0;
        };
        let end = run
            .text
            .char_indices()
            .nth(count)
            .map_or(run.text.len(), |(at, _)| at);
        let prefix = &run.text[..end];
        let spaces = prefix
            .chars()
            .filter(|ch| matches!(ch, ' ' | '\u{a0}'))
            .count();
        let graphemes = unicode_segmentation::UnicodeSegmentation::graphemes(prefix, true).count();
        let width = self
            .measurer
            .carets(run.text, style, run.rtl)
            .and_then(|carets| carets.get(prefix.encode_utf16().count()).copied())
            .unwrap_or_else(|| self.measurer.measure(prefix, style).width);
        width
            + run.word_spacing * spaces as f32
            + run.letter_spacing * graphemes as f32
            + run
                .gaps
                .iter()
                .filter(|&&(at, _)| at as usize <= end)
                .map(|&(_, gap)| gap)
                .sum::<f32>()
    }

    fn edge(&self, run: &Run, count: usize) -> f32 {
        let advance = self.advance(run, count).min(run.width);
        if run.rtl {
            run.width - advance
        } else {
            advance
        }
    }

    fn part(&self, index: usize, [left, right]: [f32; 2]) -> Option<Frame> {
        let matrix = self.matrix(index, true)?;
        let height = self.render[index].frame.height;
        if paint::is_translation(&matrix) {
            let x = crate::device::client(matrix[6] + left);
            let y = crate::device::client(matrix[7]);
            return Some(Frame {
                x,
                y,
                width: crate::device::client(matrix[6] + right) - x,
                height: crate::device::client(matrix[7] + height) - y,
            });
        }
        let moved = paint::project(&matrix, &paint::shift(left, 0.0));
        let [x, y, width, height] = paint::extent(&moved, right - left, height);
        Some(Frame {
            x,
            y,
            width,
            height,
        })
    }

    fn sides_of(&self, run: &Run, from: usize, to: usize) -> [f32; 2] {
        let width = self.render[run.index].frame.width;
        if from == 0 && to + 1 == run.source.len() {
            return [0.0, width];
        }
        sides(self.edge(run, from), self.edge(run, to), run.width, width)
    }

    fn text_pieces(&mut self, node: NodeId, start: u32, end: u32) -> Vec<Cut> {
        self.update();
        self.split_pieces(node, start, end)
    }

    pub(crate) fn split_pieces(&self, node: NodeId, start: u32, end: u32) -> Vec<Cut> {
        let Some((letter, units)) = self.letter_split(node) else {
            return self.run_pieces(node, start, end);
        };
        if start == end {
            let pieces = if start < units {
                Vec::new()
            } else {
                self.run_pieces(node, start, end)
            };
            return if pieces.is_empty() {
                self.run_pieces(letter, start.min(units), end.min(units))
            } else {
                pieces
            };
        }
        let mut out = Vec::new();
        if start < units {
            out.extend(self.run_pieces(letter, start, end.min(units)));
        }
        if end > units {
            out.extend(self.run_pieces(node, start.max(units), end));
        }
        out
    }

    fn run_pieces(&self, node: NodeId, start: u32, end: u32) -> Vec<Cut> {
        let Some(&begin) = self.render_index.get(&node) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        let mut reaches = None;
        for index in begin..begin + self.fragments(node).len() {
            let Some(run) = self.run(index) else {
                if reaches.take() == Some(index)
                    && let Some(hyphen) = self.hyphen_frame(index)
                {
                    out.push(Cut {
                        frame: hyphen,
                        index,
                        from: 0,
                        to: 0,
                        sides: [0.0, self.render[index].frame.width],
                    });
                }
                continue;
            };
            let count = run.source.len() - 1;
            let first = run.source[0];
            let last = run.source[count];
            let overlaps = if start == end {
                first <= start && start <= last && out.is_empty()
            } else {
                start < last && end > first
            };
            if !overlaps {
                continue;
            }
            let from = run.source[..count].iter().filter(|&&at| at < start).count();
            let to = run.source[..count].iter().filter(|&&at| at < end).count();
            let sides = self.sides_of(&run, from, to);
            if let Some(frame) = self.part(index, sides) {
                out.push(Cut {
                    frame,
                    index,
                    from,
                    to,
                    sides,
                });
                reaches = (to == count && end > last).then_some(index + 1);
            }
        }
        out
    }

    fn set_highlights(&mut self, list: &Value) {
        let mut next = Vec::new();
        for entry in list.as_array().into_iter().flatten() {
            let Some(name) = entry.get(0).and_then(Value::as_str) else {
                continue;
            };
            let name = crate::select::intern_highlight(name);
            for part in entry.get(1).and_then(Value::as_array).into_iter().flatten() {
                if let Some([node, start, end]) = part.as_array().and_then(|part| triple(part)) {
                    next.push((name, node, start, end));
                }
            }
        }
        if next == self.highlights {
            return;
        }
        let touched: Vec<NodeId> = self
            .highlights
            .iter()
            .chain(&next)
            .map(|&(_, node, ..)| node)
            .collect();
        self.touch_texts(touched);
        self.highlights = next;
    }

    fn set_selection(&mut self, parsed: &Value) {
        let next: Vec<(NodeId, u32, u32, u8)> = parsed
            .get("parts")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|part| {
                let values = part.as_array()?;
                let [node, start, end] = triple(values.get(..3)?)?;
                let flags = values.get(3).and_then(Value::as_u64).unwrap_or(0);
                Some((node, start, end, flags as u8))
            })
            .collect();
        let colors = ["active", "inactive"].map(|state| {
            ["light", "dark"].map(|scheme| {
                let pair = parsed
                    .get(state)
                    .and_then(|colors| colors.get(scheme))
                    .and_then(Value::as_array);
                [0, 1].map(|index| {
                    pair.and_then(|pair| pair.get(index))
                        .and_then(Value::as_str)
                        .and_then(|css| crate::values::color(css, Rgba::TRANSPARENT, false))
                        .map(|value| value.resolve(Rgba::TRANSPARENT))
                })
            })
        });
        if next == self.selection && colors == self.selection_colors {
            return;
        }
        let touched: Vec<NodeId> = self
            .selection
            .iter()
            .chain(&next)
            .map(|&(node, ..)| node)
            .collect();
        self.touch_texts(touched);
        self.selection = next;
        self.selection_colors = colors;
    }

    fn touch_texts(&mut self, mut touched: Vec<NodeId>) {
        touched.sort_unstable();
        touched.dedup();
        for id in touched {
            if let Some((letter, _)) = self.letter_split(id) {
                self.changes.touched.push(letter);
            }
            self.changes.touched.push(id);
        }
    }

    fn originating_text(&self, id: NodeId) -> NodeId {
        self.tree
            .get(id)
            .and_then(|node| node.parent)
            .filter(|&pseudo| self.tree.is_first_letter(pseudo))
            .and_then(|pseudo| self.tree.node(pseudo).next)
            .unwrap_or(id)
    }

    pub(crate) fn highlight_spans(&self, position: usize) -> Vec<crate::decoration::HighlightSpan> {
        let mut out = Vec::new();
        if self.highlights.is_empty() && self.selection.is_empty() {
            return out;
        }
        let Some(run) = self.run(position) else {
            return out;
        };
        let node = &self.render[position];
        let Some(style) = self.style(node.style_of) else {
            return out;
        };
        let text = self.originating_text(node.node);
        let count = run.source.len() - 1;
        let (first, last) = (run.source[0], run.source[count]);
        let range = |start: u32, end: u32| {
            if start >= last || end <= first {
                return None;
            }
            let from = run.source[..count].iter().filter(|&&at| at < start).count();
            let to = run.source[..count].iter().filter(|&&at| at < end).count();
            (from < to).then_some((from, to))
        };
        let span = |kind: u8, (from, to): (usize, usize), [y, height]: [f32; 2], color: Rgba| {
            let (start, end) = (self.edge(&run, from), self.edge(&run, to));
            crate::decoration::HighlightSpan {
                kind,
                x: start.min(end),
                y,
                width: (end - start).abs(),
                height,
                color,
            }
        };
        let own = [0.0, node.frame.height];
        let line = match node.paint {
            Paint::Text { line, .. } => line,
            _ => own,
        };
        let mut colors: Vec<Option<Rgba>> = vec![None; count];
        if let Some(known) = style.custom_highlights.as_deref() {
            for &(name, id, start, end) in &self.highlights {
                let Some(found) = range(start, end).filter(|_| id == text) else {
                    continue;
                };
                let Some(&(_, [color, background])) =
                    known.iter().find(|(known, _)| *known == name)
                else {
                    continue;
                };
                if let Some(background) = background {
                    out.push(span(0, found, own, background));
                }
                if let Some(color) = color {
                    colors[found.0..found.1].fill(Some(color));
                }
            }
        }
        let declared = style
            .highlight
            .as_deref()
            .filter(|[color, background]| color.is_some() || background.is_some());
        let mut ends_line = None;
        let is_overlaid = self.env.profile == Profile::Ios;
        for &(id, start, end, flags) in &self.selection {
            if id != text || is_overlaid && flags & 1 == 0 {
                continue;
            }
            let continues = start <= last && (end > last || (end == last && flags & 2 != 0));
            let found = range(start, end);
            let breaks =
                continues && *ends_line.get_or_insert_with(|| self.ends_line(position, run.rtl));
            let Some(found) = found.or_else(|| breaks.then_some((count, count))) else {
                continue;
            };
            let inactive = usize::from(flags & 1 != 0);
            let [color, background] = declared
                .copied()
                .unwrap_or(self.selection_colors[inactive][usize::from(style.dark)]);
            if let Some(background) = background {
                let mut painted = span(0, found, line, background);
                if breaks {
                    let space = self.measurer.measure(" ", style).width;
                    if run.rtl {
                        painted.x -= space;
                    }
                    painted.width += space;
                }
                out.push(painted);
            }
            if let Some(color) = color {
                colors[found.0..found.1].fill(Some(color));
            }
        }
        let mut at = 0;
        while at < count {
            let Some(color) = colors[at] else {
                at += 1;
                continue;
            };
            let end = (at..count)
                .find(|&index| colors[index] != Some(color))
                .unwrap_or(count);
            out.push(span(1, (at, end), own, color));
            at = end;
        }
        out
    }

    fn ends_line(&self, position: usize, rtl: bool) -> bool {
        let node = &self.render[position];
        let Paint::Text { line, .. } = node.paint else {
            return false;
        };
        let mut root = node.node;
        while let Some(parent) = self.tree.get(root).and_then(|node| node.parent) {
            root = parent;
            if self
                .style(root)
                .is_none_or(|style| style.display != Display::Inline)
            {
                break;
            }
        }
        let Some(style) = self.style(root) else {
            return false;
        };
        if style.rtl != rtl || (style.ellipsis && style.overflow_x != taffy::Overflow::Visible) {
            return false;
        }
        let Some(corner) = self.absolute(position, false) else {
            return false;
        };
        let top = corner.y + line[0];
        let bottom = top + line[1];
        for index in position + 1..self.main_len.max(position + 1).min(self.render.len()) {
            let other = &self.render[index];
            if !self.is_inclusive_ancestor(root, other.node) {
                break;
            }
            if other.hidden || matches!(other.paint, Paint::Inline { .. }) {
                continue;
            }
            let Some(frame) = self.absolute(index, false) else {
                continue;
            };
            let at = match other.paint {
                Paint::Text { line, .. } => frame.y + line[0],
                _ if self
                    .style(other.node)
                    .is_some_and(|style| style.display.is_inline_level()) =>
                {
                    frame.y + frame.height / 2.0
                }
                _ => return true,
            };
            if at >= bottom - 0.5 {
                return true;
            }
            if at > top - 0.5 {
                return false;
            }
        }
        style.display != Display::InlineBlock
    }

    fn hyphen_frame(&self, index: usize) -> Option<Frame> {
        let node = &self.render[index];
        let Paint::Text { text, source, .. } = &node.paint else {
            return None;
        };
        let style = self.style(node.style_of)?;
        (source.is_empty() && !node.hidden && **text == *style.text.hyphen())
            .then(|| self.absolute(index, true))
            .flatten()
    }

    pub fn text_rects(&mut self, node: NodeId, start: u32, end: u32) -> Vec<Frame> {
        let mut pieces = self.text_pieces(node, start, end);
        if pieces.is_empty() && start < end {
            pieces = self.text_pieces(node, start, start);
        }
        if pieces.is_empty() && start < end {
            pieces = self.text_pieces(node, end, end);
        }
        if pieces.iter().any(|cut| cut.from < cut.to) {
            pieces.retain(|cut| cut.from < cut.to || self.hyphen_frame(cut.index).is_some());
        }
        pieces.into_iter().map(|cut| cut.frame).collect()
    }

    fn line_box(&self, frame: Frame, index: usize) -> Frame {
        let Paint::Text { line, .. } = self.render[index].paint else {
            return frame;
        };
        let Some(whole) = self
            .run(index)
            .and_then(|run| self.part(index, [0.0, run.width]))
        else {
            return frame;
        };
        Frame {
            y: whole.y + line[0],
            height: line[1],
            ..frame
        }
    }

    fn is_culled(&self, id: NodeId) -> bool {
        let Some(style) = self.style(id) else {
            return false;
        };
        let element = self.tree.element(id);
        style.display == crate::style::Display::Inline
            && element.is_some_and(|element| {
                !matches!(
                    &*element.tag,
                    "img"
                        | "input"
                        | "textarea"
                        | "button"
                        | "select"
                        | "video"
                        | "canvas"
                        | "iframe"
                        | "br"
                )
            })
            && (0..4).all(|side| {
                style.border(side) == 0.0
                    && style.padding[side].px == 0.0
                    && style.padding[side].pct == 0.0
                    && style.margin[side].is_none_or(|margin| margin.px == 0.0 && margin.pct == 0.0)
            })
            && style.background_color.resolve(style.color).a == 0.0
            && style
                .paint
                .images
                .iter()
                .all(|image| matches!(image, paint::Image::None))
            && (style.paint.outline_style == 0 || style.paint.outline_width == 0.0)
    }

    fn element_quads(&mut self, id: NodeId, out: &mut Vec<Frame>) {
        if !self.is_culled(id) {
            out.extend(self.absolute_fragments(id));
            return;
        }
        let children: Vec<NodeId> = self.tree.children(id).collect();
        for child in children {
            match self.tree.node(child).kind {
                Kind::Text(_) => {
                    let frames: Vec<Frame> = self
                        .runs_of(child)
                        .iter()
                        .filter(|run| !self.render[run.index].hidden)
                        .filter_map(|run| self.part(run.index, [0.0, run.width]))
                        .collect();
                    out.extend(frames);
                }
                Kind::Element(_) => self.element_quads(child, out),
                _ => {}
            }
        }
    }

    fn is_inside(&self, node: NodeId, ancestor: NodeId) -> bool {
        let mut current = Some(node);
        while let Some(id) = current {
            if id == ancestor {
                return true;
            }
            current = self.tree.get(id).and_then(|node| node.parent);
        }
        false
    }

    fn block_of(&self, node: NodeId) -> Option<NodeId> {
        let mut current = self.tree.get(node).and_then(|node| node.parent);
        while let Some(id) = current {
            if self.style(id).is_some_and(|style| {
                !matches!(
                    style.display,
                    crate::style::Display::Inline | crate::style::Display::Contents
                )
            }) {
                return Some(id);
            }
            current = self.tree.get(id).and_then(|node| node.parent);
        }
        None
    }

    fn boundary_in(&self, index: usize, local: f32) -> Option<usize> {
        let run = self.run(index)?;
        let count = run.source.len() - 1;
        let position = if run.rtl { run.width - local } else { local };
        let mut low = 0;
        let mut high = count;
        while low < high {
            let middle = (low + high) / 2;
            if self.advance(&run, middle + 1) <= position {
                low = middle + 1;
            } else {
                high = middle;
            }
        }
        if low < count {
            let before = self.advance(&run, low);
            let after = self.advance(&run, low + 1);
            if position - before > after - position {
                low += 1;
            }
        }
        Some(low)
    }

    pub fn caret_at(&mut self, x: f32, y: f32) -> Option<(NodeId, u32, u8)> {
        let (node, offset, affinity) = self.caret_in(x, y)?;
        let original = self
            .tree
            .node(node)
            .parent
            .filter(|&parent| self.tree.is_first_letter(parent))
            .and_then(|parent| self.tree.node(parent).next);
        Some((original.unwrap_or(node), offset, affinity))
    }

    fn caret_in(&mut self, x: f32, y: f32) -> Option<(NodeId, u32, u8)> {
        struct Candidate {
            index: usize,
            block: Option<NodeId>,
            frame: [f32; 4],
            local: f32,
        }
        let hit = self.hit_test(x, y)?;
        let mut candidates: Vec<Candidate> = Vec::new();
        for index in 0..self.main_len.min(self.render.len()) {
            if self.render[index].hidden {
                continue;
            }
            let Some(run) = self.run(index) else {
                continue;
            };
            let node = self.render[index].node;
            if !self.is_inside(node, hit) {
                continue;
            }
            let Some(matrix) = self.matrix(index, true) else {
                continue;
            };
            let frame = paint::extent(&matrix, run.width, self.render[index].frame.height);
            let local = paint::unproject(&matrix, x, y).map_or(0.0, |(lx, _)| lx);
            candidates.push(Candidate {
                index,
                block: self.block_of(node),
                frame,
                local,
            });
        }
        let line_of = |chosen: &Candidate| -> Vec<&Candidate> {
            candidates
                .iter()
                .filter(|other| other.block == chosen.block && other.frame[1] == chosen.frame[1])
                .collect()
        };
        let nearest = |line: &[&Candidate]| -> Option<usize> {
            line.iter()
                .min_by(|a, b| {
                    let gap = |c: &Candidate| {
                        if x < c.frame[0] {
                            c.frame[0] - x
                        } else if x >= c.frame[0] + c.frame[2] {
                            x - c.frame[0] - c.frame[2]
                        } else {
                            0.0
                        }
                    };
                    gap(a).total_cmp(&gap(b))
                })
                .map(|c| c.index)
        };
        let inside = candidates
            .iter()
            .filter(|c| y >= c.frame[1] && y < c.frame[1] + c.frame[3])
            .collect::<Vec<_>>();
        let settle = |index: usize| -> Option<(NodeId, u32, u8)> {
            let chosen = candidates.iter().find(|c| c.index == index)?;
            let run = self.run(index)?;
            let count = run.source.len() - 1;
            let k = self.boundary_in(index, chosen.local)?;
            let paragraph = chosen
                .block
                .and_then(|block| self.style(block))
                .is_some_and(|style| style.rtl);
            let at_left = (k == count) == run.rtl;
            if (k == 0 || k == count) && run.rtl != paragraph {
                let edge = if at_left {
                    chosen.frame[0]
                } else {
                    chosen.frame[0] + chosen.frame[2]
                };
                for other in &candidates {
                    let Some(neighbor) = self.run(other.index) else {
                        continue;
                    };
                    if other.index == index
                        || other.block != chosen.block
                        || other.frame[1] != chosen.frame[1]
                        || neighbor.rtl != paragraph
                    {
                        continue;
                    }
                    let touching = if at_left {
                        other.frame[0] + other.frame[2]
                    } else {
                        other.frame[0]
                    };
                    if (touching - edge).abs() < 0.5 {
                        let last = neighbor.source.len() - 1;
                        let k = if at_left != neighbor.rtl { last } else { 0 };
                        return Some((self.render[other.index].node, neighbor.source[k], 0));
                    }
                }
            }
            Some((self.render[index].node, run.source[k], 0))
        };
        if !inside.is_empty() {
            return settle(nearest(&inside)?);
        }
        let next_line = candidates
            .iter()
            .map(|c| c.frame[1])
            .filter(|&top| top > y)
            .fold(f32::INFINITY, f32::min);
        let mut empty: Option<(f32, NodeId)> = None;
        for index in 0..self.main_len.min(self.render.len()) {
            let render = &self.render[index];
            let node = render.node;
            if render.hidden
                || render.paint.class() != 0
                || node == crate::tree::HTML
                || self.tree.is_body(node)
                || !self.is_inside(node, hit)
                || self.style(node).is_none_or(|style| {
                    style.display.is_inline_level()
                        || style.display == crate::style::Display::Contents
                })
                || candidates
                    .iter()
                    .any(|c| self.is_inside(self.render[c.index].node, node))
            {
                continue;
            }
            let Some(matrix) = self.matrix(index, true) else {
                continue;
            };
            let [_, top, _, height] =
                paint::extent(&matrix, render.frame.width, render.frame.height);
            if y < top + height && top <= next_line && empty.is_none_or(|(best, _)| top <= best) {
                empty = Some((top, node));
            }
        }
        if let Some((_, block)) = empty {
            return Some((block, 0, 0));
        }
        let below = candidates
            .iter()
            .filter(|c| c.frame[1] > y)
            .min_by(|a, b| a.frame[1].total_cmp(&b.frame[1]));
        let above = candidates
            .iter()
            .filter(|c| c.frame[1] + c.frame[3] <= y)
            .max_by(|a, b| (a.frame[1] + a.frame[3]).total_cmp(&(b.frame[1] + b.frame[3])));
        let within = match (above, below) {
            (Some(above), Some(below)) if above.block == below.block => Some(
                if y - (above.frame[1] + above.frame[3]) <= below.frame[1] - y {
                    above
                } else {
                    below
                },
            ),
            _ => None,
        };
        if let Some(chosen) = within {
            let line = line_of(chosen);
            return settle(nearest(&line)?);
        }
        if let Some(below) = below {
            let start = line_of(below)
                .into_iter()
                .filter_map(|c| self.run(c.index).map(|run| (run.source[0], c.index)))
                .min()?;
            return Some((self.render[start.1].node, start.0, 0));
        }
        let is_page = hit == crate::tree::HTML || self.tree.is_body(hit);
        if candidates.is_empty() && !is_page {
            return Some((hit, 0, 0));
        }
        match above {
            Some(above) if !is_page => {
                let end = line_of(above)
                    .into_iter()
                    .filter_map(|c| {
                        self.run(c.index)
                            .map(|run| (run.source[run.source.len() - 1], c.index))
                    })
                    .max()?;
                Some((self.render[end.1].node, end.0, 0))
            }
            _ => Some((self.tree.body()?, 0, 2)),
        }
    }

    pub fn letter_at(&mut self, x: f32, y: f32) -> Option<(NodeId, u32)> {
        let hit = self.hit_test(x, y)?;
        for index in 0..self.main_len.min(self.render.len()) {
            if self.render[index].hidden || !self.is_inside(self.render[index].node, hit) {
                continue;
            }
            let Some(run) = self.run(index) else {
                continue;
            };
            let Some(matrix) = self.matrix(index, true) else {
                continue;
            };
            let Some((local_x, local_y)) = paint::unproject(&matrix, x, y) else {
                continue;
            };
            if local_y < 0.0
                || local_y >= self.render[index].frame.height
                || local_x < 0.0
                || local_x >= run.width
            {
                continue;
            }
            let position = if run.rtl {
                run.width - local_x
            } else {
                local_x
            };
            let count = run.source.len() - 1;
            let k = (0..count).find(|&k| self.advance(&run, k + 1) > position)?;
            return Some((self.render[index].node, run.source[k]));
        }
        None
    }

    pub(crate) fn clip_of(&mut self, node: NodeId) -> Option<Frame> {
        let mut clip: Option<Frame> = None;
        let mut current = self.tree.get(node).and_then(|node| node.parent);
        while let Some(id) = current {
            let clips = self.style(id).is_some_and(|style| {
                style.overflow_x != taffy::Overflow::Visible
                    || style.overflow_y != taffy::Overflow::Visible
            });
            if clips && let Some(frame) = self.absolute_frame(id) {
                clip = Some(match clip {
                    None => frame,
                    Some(inner) => intersect(inner, frame),
                });
            }
            current = self.tree.get(id).and_then(|node| node.parent);
        }
        clip
    }

    pub fn text_request(&mut self, request: &str) -> String {
        let text_of = |node: &Value, key: &str| {
            node.get(key)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned()
        };
        let parsed: Value = serde_json::from_str(request).unwrap_or_default();
        let number = |key: &str| parsed.get(key).and_then(Value::as_f64).unwrap_or(0.0);
        let result = match parsed.get("op").and_then(Value::as_str) {
            Some("rects") => {
                let parts = parts_of(&parsed);
                let is_clipped = parsed.get("clip").and_then(Value::as_bool) == Some(true);
                let mut out = Vec::with_capacity(parts.len());
                for part in parts {
                    let frames = match part[..] {
                        [id, start, end] => self.text_rects(id as NodeId, start as u32, end as u32),
                        [id] if parsed.get("boxes").and_then(Value::as_bool) == Some(true) => {
                            self.absolute_fragments(id as NodeId)
                        }
                        [id] => {
                            self.update();
                            let mut frames = Vec::new();
                            self.element_quads(id as NodeId, &mut frames);
                            frames
                        }
                        _ => Vec::new(),
                    };
                    let frames = match (is_clipped, part.first()) {
                        (true, Some(&id)) => match self.clip_of(id as NodeId) {
                            Some(clip) => frames
                                .into_iter()
                                .map(|frame| intersect(frame, clip))
                                .filter(|frame| frame.width > 0.0 && frame.height > 0.0)
                                .collect(),
                            None => frames,
                        },
                        _ => frames,
                    };
                    let flat: Vec<f32> = frames
                        .iter()
                        .flat_map(|frame| [frame.x, frame.y, frame.width, frame.height])
                        .collect();
                    out.push(json!(flat));
                }
                json!(out)
            }
            Some("rejected") => std::mem::take(&mut self.rejected)
                .into_iter()
                .map(|rejection| {
                    json!({
                        "code": rejection.code,
                        "args": rejection.args,
                        "at": rejection.at,
                        "reason": rejection.reason.to_string(),
                    })
                })
                .collect(),
            Some("reconciled") => json!(self.reconciled),
            Some("client") => {
                let id = number("id") as NodeId;
                let size = self.client_box(id);
                let zoom = self.effective_zoom(id);
                size.map_or(Value::Null, |size| json!(size.map(|side| side / zoom)))
            }
            Some("scrolls") => {
                let id = number("id") as NodeId;
                self.update();
                json!(id == crate::tree::HTML || self.is_scroll_container(id))
            }
            Some("offset") => {
                let id = number("id") as NodeId;
                let offset = self.offset(id);
                let zoom = self.effective_zoom(id);
                match offset {
                    Some(offset) => json!([
                        offset.parent.map_or(-1.0, f64::from),
                        (offset.border_box.x - offset.reference[0]) / zoom,
                        (offset.border_box.y - offset.reference[1]) / zoom,
                        offset.border_box.width / zoom,
                        offset.border_box.height / zoom
                    ]),
                    None => Value::Null,
                }
            }
            Some("cue") => {
                let runs: Vec<Vec<crate::select::CueNode>> = parsed
                    .get("runs")
                    .and_then(Value::as_array)
                    .map(|runs| {
                        runs.iter()
                            .map(|path| {
                                path.as_array()
                                    .map(|nodes| {
                                        nodes
                                            .iter()
                                            .map(|node| crate::select::CueNode {
                                                tag: text_of(node, "tag"),
                                                classes: node
                                                    .get("classes")
                                                    .and_then(Value::as_array)
                                                    .map(|classes| {
                                                        classes
                                                            .iter()
                                                            .filter_map(Value::as_str)
                                                            .map(str::to_owned)
                                                            .collect()
                                                    })
                                                    .unwrap_or_default(),
                                                voice: node
                                                    .get("voice")
                                                    .and_then(Value::as_str)
                                                    .map(str::to_owned),
                                                lang: text_of(node, "lang"),
                                            })
                                            .collect()
                                    })
                                    .unwrap_or_default()
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                self.cue_styles(number("id") as NodeId, &runs)
                    .unwrap_or(Value::Null)
            }
            Some("zoom") => {
                self.update();
                json!(self.effective_zoom(number("id") as NodeId))
            }
            Some("pieces") if self.env.profile == Profile::Ios => {
                let parts: Vec<[u32; 3]> = parts_of(&parsed)
                    .into_iter()
                    .filter_map(|part| match part[..] {
                        [id, start, end] => Some([id as u32, start as u32, end as u32]),
                        _ => None,
                    })
                    .collect();
                let is_active = parts.first().is_some_and(|&[id, ..]| {
                    self.selection
                        .iter()
                        .any(|&(node, .., flags)| node == id && flags & 1 == 0)
                });
                if !is_active {
                    return json!([]).to_string();
                }
                self.update();
                let before = self.selection_overlay.clone();
                let rects = self.refresh_selection();
                if self.selection_overlay != before {
                    self.changes.touched.push(parts[0][0]);
                }
                json!([rects])
            }
            Some("pieces") => {
                let mut out = Vec::new();
                for part in parts_of(&parsed) {
                    let [id, start, end] = part[..] else {
                        out.push(json!([]));
                        continue;
                    };
                    let clip = self.clip_of(id as NodeId);
                    let pieces: Vec<Value> = self
                        .text_pieces(id as NodeId, start as u32, end as u32)
                        .into_iter()
                        .filter_map(|Cut { frame, index, .. }| {
                            let frame = self.line_box(frame, index);
                            let frame = clip.map_or(frame, |clip| intersect(frame, clip));
                            (frame.width > 0.0 && frame.height > 0.0 && !self.render[index].hidden)
                                .then(|| json!([frame.x, frame.y, frame.width, frame.height]))
                        })
                        .collect();
                    out.push(json!(pieces));
                }
                json!(out)
            }
            Some("svgChars") => json!(self.svg_chars(number("node") as NodeId)),
            Some("svgGeneration") => json!(self.svg_generation()),
            Some("caret") => {
                let (x, y) = (number("x") as f32, number("y") as f32);
                self.caret_at(x, y)
                    .map_or(Value::Null, |(node, offset, placement)| {
                        let parent = self.tree.get(node).and_then(|node| node.parent);
                        json!([node, offset, parent, placement])
                    })
            }
            Some("letter") => {
                let (x, y) = (number("x") as f32, number("y") as f32);
                self.letter_at(x, y).map_or(Value::Null, |(node, offset)| {
                    let parent = self.tree.get(node).and_then(|node| node.parent);
                    json!([node, offset, parent])
                })
            }
            Some(op @ ("words" | "graphemes" | "sentences")) => {
                use unicode_segmentation::UnicodeSegmentation;
                let text = parsed
                    .get("text")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let segments: Vec<&str> = match op {
                    "words" => text.split_word_bounds().collect(),
                    "graphemes" => text.graphemes(true).collect(),
                    _ => text.split_sentence_bounds().collect(),
                };
                let mut out = vec![0usize];
                let mut at = 0usize;
                for segment in segments {
                    at += segment.chars().map(char::len_utf16).sum::<usize>();
                    out.push(at);
                }
                if text.is_empty() {
                    out.clear();
                }
                json!(out)
            }
            Some("rendered") => {
                self.update();
                let runs = self.runs_of(number("node") as NodeId);
                json!(
                    runs.iter()
                        .map(|run| json!([run.text, run.source]))
                        .collect::<Vec<Value>>()
                )
            }
            Some("declared") => self.declared(number("node") as NodeId),
            Some("highlights") => {
                self.set_highlights(parsed.get("list").unwrap_or(&Value::Null));
                Value::Null
            }
            Some("selection") => {
                self.set_selection(&parsed);
                Value::Null
            }
            Some("highlightSpans") => {
                self.update();
                let id = number("node") as NodeId;
                let begin = self.render_index.get(&id).copied().unwrap_or_default();
                let mut out = Vec::new();
                for position in begin..begin + self.fragments(id).len() {
                    let Some(corner) = self.absolute(position, true) else {
                        continue;
                    };
                    for span in self.highlight_spans(position) {
                        out.push(json!([
                            span.kind,
                            corner.x + span.x,
                            corner.y + span.y,
                            span.width,
                            span.height,
                            span.color.to_css()
                        ]));
                    }
                }
                json!(out)
            }
            Some("highlight") => {
                self.update();
                let id = number("node") as NodeId;
                let name = parsed.get("name").and_then(Value::as_str);
                self.style(id).map_or(Value::Null, |style| {
                    let [color, background] = match name {
                        Some(name) => {
                            let index = crate::select::intern_highlight(name);
                            style
                                .custom_highlights
                                .as_deref()
                                .and_then(|list| list.iter().find(|(known, _)| *known == index))
                                .map_or([None, None], |(_, colors)| *colors)
                        }
                        None => style.highlight.as_deref().copied().unwrap_or([None, None]),
                    };
                    json!([
                        color.unwrap_or(style.color).to_css(),
                        background
                            .unwrap_or(crate::values::Rgba::TRANSPARENT)
                            .to_css(),
                        color.is_some() || background.is_some(),
                        style.dark,
                    ])
                })
            }
            _ => Value::Null,
        };
        result.to_string()
    }
}

fn triple(part: &[Value]) -> Option<[u32; 3]> {
    let values: Vec<u32> = part
        .iter()
        .filter_map(Value::as_u64)
        .map(|value| value as u32)
        .collect();
    <[u32; 3]>::try_from(values).ok()
}

fn parts_of(parsed: &Value) -> Vec<Vec<f64>> {
    parsed
        .get("parts")
        .and_then(Value::as_array)
        .map(|parts| {
            parts
                .iter()
                .map(|part| {
                    part.as_array()
                        .map(|values| values.iter().filter_map(Value::as_f64).collect())
                        .unwrap_or_default()
                })
                .collect()
        })
        .unwrap_or_default()
}

pub(crate) fn intersect(a: Frame, b: Frame) -> Frame {
    let x = a.x.max(b.x);
    let y = a.y.max(b.y);
    let right = (a.x + a.width).min(b.x + b.width);
    let bottom = (a.y + a.height).min(b.y + b.height);
    Frame {
        x,
        y,
        width: (right - x).max(0.0),
        height: (bottom - y).max(0.0),
    }
}
