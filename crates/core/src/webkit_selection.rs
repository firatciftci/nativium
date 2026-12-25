use rustc_hash::FxHashMap as HashMap;

use taffy::Overflow;

use crate::layout::{Frame, Paint};
use crate::paint;
use crate::selection::{Cut, intersect};
use crate::style::{ComputedStyle, Display, Float, Position};
use crate::tree::{HTML, Kind, NodeId};
use crate::{Core, client_frame, op::NONE};

const ATOMIC: [&str; 6] = ["img", "canvas", "video", "svg", "iframe", "hr"];

struct Line {
    line_box: [f32; 2],
    top: f32,
    bottom: f32,
    leftmost: (f32, usize),
    rightmost: (f32, usize),
}

#[derive(Default)]
struct Block {
    lines: Vec<Line>,
    line_of: HashMap<usize, usize>,
    extent: [f32; 2],
}

#[derive(Clone, Default)]
struct Piece {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    extent: [i32; 2],
    rtl: bool,
    is_first: bool,
    is_last: bool,
    is_break: bool,
    starts: bool,
    ends: bool,
    is_separate: bool,
    line: usize,
}

impl Piece {
    fn meets(&self, other: &Self) -> bool {
        self.left < other.right
            && other.left < self.right
            && self.top < other.bottom
            && other.top < self.bottom
    }

    fn touches(&self, other: &Self) -> bool {
        self.meets(other)
            || self.right == other.left
            || self.left == other.right
            || self.bottom == other.top
            || self.top == other.bottom
    }

    fn unite(&mut self, other: &Self) {
        self.left = self.left.min(other.left);
        self.top = self.top.min(other.top);
        self.right = self.right.max(other.right);
        self.bottom = self.bottom.max(other.bottom);
    }
}

fn overlaps(a: [i32; 2], b: [i32; 2]) -> bool {
    if a[1] <= a[0] || b[1] <= b[0] {
        return false;
    }
    let shared = a[1].min(b[1]) - a[0].max(b[0]);
    shared >= 0 && shared as f32 >= 0.75 * (a[1] - a[0]).min(b[1] - b[0]) as f32
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Overlay {
    pub container: NodeId,
    pub scrollers: [NodeId; 2],
    pub rects: Vec<[f32; 4]>,
}

impl Default for Overlay {
    fn default() -> Self {
        Self {
            container: HTML,
            scrollers: [NONE; 2],
            rects: Vec::new(),
        }
    }
}

struct Space {
    id: NodeId,
    within: Option<usize>,
    origin: [f32; 2],
    shift: [f32; 2],
}

impl Core {
    pub(crate) fn refresh_selection(&mut self) -> Vec<[f32; 4]> {
        let parts: Vec<[u32; 3]> = self
            .selection
            .iter()
            .filter(|&&(id, .., flags)| flags & 1 == 0 && self.tree.get(id).is_some())
            .map(|&(id, start, end, _)| [id, start, end])
            .collect();
        let (mut overlay, mut rects) = self.webkit_selection(&parts);
        let ends = [parts.first(), parts.last()];
        if ends
            .into_iter()
            .flatten()
            .all(|&[id, ..]| self.is_unseen(id))
        {
            overlay.rects.clear();
            rects.clear();
        }
        self.selection_overlay = overlay;
        rects
    }

    fn webkit_selection(&self, parts: &[[u32; 3]]) -> (Overlay, Vec<[f32; 4]>) {
        let (Some(&[first, ..]), Some(&[last, ..])) = (parts.first(), parts.last()) else {
            return Default::default();
        };
        let space = self.selection_space(first, last);
        let mut blocks = HashMap::default();
        let mut pieces = Vec::new();
        let mut layer = None;
        for (at, &[id, start, end]) in parts.iter().enumerate() {
            if at > 0 {
                for leaf in self.leaves_between(parts[at - 1][0], id) {
                    let found = self.leaf_pieces(leaf, &space, &mut blocks);
                    self.gather(&mut pieces, found, &mut layer, leaf);
                }
            }
            let found = self.selected_pieces(
                id,
                [start, end],
                [at == 0, at + 1 == parts.len()],
                &space,
                &mut blocks,
            );
            self.gather(&mut pieces, found, &mut layer, id);
        }
        let [left, top] = space.origin;
        let rects: Vec<[f32; 4]> = merge(pieces)
            .into_iter()
            .map(|piece| {
                [
                    piece.left as f32 - left,
                    piece.top as f32 - top,
                    (piece.right - piece.left) as f32,
                    (piece.bottom - piece.top) as f32,
                ]
            })
            .collect();
        let client = match space.within.map(|index| self.matrix(index, true)) {
            None => rects.clone(),
            Some(None) => Vec::new(),
            Some(Some(matrix)) => rects
                .iter()
                .map(|&[x, y, width, height]| {
                    paint::extent(&paint::project(&matrix, &paint::shift(x, y)), width, height)
                })
                .collect(),
        };
        let overlay = Overlay {
            container: space.id,
            scrollers: [first, last].map(|id| self.scroller_below(space.id, id)),
            rects: rects
                .into_iter()
                .map(|[x, y, width, height]| {
                    [x + space.shift[0], y + space.shift[1], width, height]
                })
                .collect(),
        };
        (overlay, client)
    }

    fn selection_space(&self, first: NodeId, last: NodeId) -> Space {
        for id in self.ancestors(first) {
            let Some(style) = self.style(id) else {
                continue;
            };
            let is_scroller = is_scroller(style);
            let is_layer = is_scroller
                || matches!(style.position, Position::Fixed | Position::Sticky)
                || self.is_composited(id);
            if id == HTML || !is_layer || !self.is_inclusive_ancestor(id, last) {
                continue;
            }
            let Some(&index) = self.render_index.get(&id) else {
                continue;
            };
            let (x, y) = self.scroll_offset(id);
            let origin = self
                .matrix(index, true)
                .filter(|matrix| is_scroller && paint::is_translation(matrix))
                .map_or([0.0; 2], |matrix| [matrix[6], matrix[7]]);
            return Space {
                id,
                within: Some(index),
                origin,
                shift: [x, y],
            };
        }
        let (x, y) = self.scroll_offset(HTML);
        Space {
            id: HTML,
            within: None,
            origin: [x, y],
            shift: [x, y],
        }
    }

    fn scroller_below(&self, container: NodeId, id: NodeId) -> NodeId {
        self.ancestors(id)
            .take_while(|&id| id != container)
            .find(|&id| self.style(id).is_some_and(is_scroller))
            .unwrap_or(NONE)
    }

    fn is_unseen(&mut self, text: NodeId) -> bool {
        let is_transparent = self
            .ancestors(text)
            .any(|id| self.style(id).is_some_and(|style| style.opacity <= 0.0));
        let Some(clip) = self.clip_of(text) else {
            return is_transparent;
        };
        is_transparent
            || self.split_pieces(text, 0, u32::MAX).iter().all(|cut| {
                let seen = intersect(cut.frame, clip);
                seen.width <= 0.0 || seen.height <= 0.0
            })
    }

    fn frame_within(&self, index: usize, [left, right]: [f32; 2], space: &Space) -> Option<Frame> {
        let mut matrix = self.step(index, true);
        let mut current = index;
        while let Some(parent) = self.render[current].parent {
            current = *self.render_index.get(&parent)?;
            if Some(current) == space.within {
                break;
            }
            matrix = paint::project(&self.step(current, true), &matrix);
        }
        let [x, y, width, height] = paint::extent(
            &paint::project(&matrix, &paint::shift(left, 0.0)),
            right - left,
            self.render[index].frame.height,
        );
        Some(client_frame(Frame {
            x,
            y,
            width,
            height,
        }))
    }

    fn whole_within(&self, index: usize, space: &Space) -> Option<Frame> {
        self.frame_within(index, [0.0, self.render[index].frame.width], space)
    }

    fn gather(
        &self,
        pieces: &mut Vec<Piece>,
        mut found: Vec<Piece>,
        layer: &mut Option<Option<NodeId>>,
        id: NodeId,
    ) {
        let Some(first) = found.first_mut() else {
            return;
        };
        let own = self.positioned_ancestor(id);
        first.is_separate = layer.is_some_and(|last| last != own);
        *layer = Some(own);
        pieces.append(&mut found);
    }

    fn positioned_ancestor(&self, id: NodeId) -> Option<NodeId> {
        std::iter::successors(Some(id), |&id| {
            self.tree.get(id).and_then(|node| node.parent)
        })
        .find(|&id| {
            self.style(id)
                .is_some_and(|style| matches!(style.position, Position::Absolute | Position::Fixed))
        })
    }

    fn leaves_between(&self, from: NodeId, to: NodeId) -> Vec<NodeId> {
        let mut out = Vec::new();
        let mut current = from;
        loop {
            let next = self
                .tree
                .get(current)
                .and_then(|node| node.first_child)
                .or_else(|| {
                    std::iter::successors(Some(current), |&id| {
                        self.tree.get(id).and_then(|node| node.parent)
                    })
                    .find_map(|id| self.tree.get(id).and_then(|node| node.next))
                });
            let Some(next) = next else {
                return Vec::new();
            };
            if next == to {
                return out;
            }
            current = next;
            let is_leaf = self.tree.get(next).is_some_and(|node| {
                matches!(&node.kind, Kind::Element(element)
                    if element.tag == "br" || ATOMIC.contains(&&*element.tag))
            });
            if is_leaf && self.style(next).is_some_and(|style| style.user_select != 1) {
                out.push(next);
            }
        }
    }

    fn selected_pieces(
        &self,
        id: NodeId,
        [start, end]: [u32; 2],
        [is_first, is_last]: [bool; 2],
        space: &Space,
        blocks: &mut HashMap<NodeId, Block>,
    ) -> Vec<Piece> {
        self.split_pieces(id, start, end)
            .into_iter()
            .filter_map(|Cut { index, sides, .. }| {
                let node = &self.render[index];
                let Paint::Text {
                    text, source, rtl, ..
                } = &node.paint
                else {
                    return None;
                };
                let frame = self.frame_within(index, sides, space)?;
                let sides = [frame.x, frame.x + frame.width];
                let mut piece = self.piece_at(index, sides, space, blocks)?;
                piece.rtl = *rtl;
                piece.is_break = &**text == "\n";
                piece.starts = is_first
                    && source.first().is_some_and(|&at| at <= start)
                    && source.last().is_some_and(|&at| at >= start);
                piece.ends = is_last
                    && source.first().is_some_and(|&at| at <= end)
                    && source.last().is_some_and(|&at| at >= end);
                Some(piece)
            })
            .collect()
    }

    fn leaf_pieces(
        &self,
        id: NodeId,
        space: &Space,
        blocks: &mut HashMap<NodeId, Block>,
    ) -> Vec<Piece> {
        let Some(&index) = self.render_index.get(&id) else {
            return Vec::new();
        };
        let Some(frame) = self.whole_within(index, space) else {
            return Vec::new();
        };
        if self
            .tree
            .element(id)
            .is_some_and(|element| element.tag == "br")
        {
            return self
                .piece_at(index, [frame.x, frame.x], space, blocks)
                .map(|piece| Piece {
                    is_break: true,
                    ..piece
                })
                .into_iter()
                .collect();
        }
        vec![whole(
            [
                frame.x,
                frame.y,
                frame.x + frame.width,
                frame.y + frame.height,
            ],
            space,
        )]
    }

    fn piece_at(
        &self,
        index: usize,
        [left, right]: [f32; 2],
        space: &Space,
        blocks: &mut HashMap<NodeId, Block>,
    ) -> Option<Piece> {
        let root = self.formatting_root(self.render[index].node)?;
        let block = blocks
            .entry(root)
            .or_insert_with(|| self.lines_of(root, space));
        let line = &block.lines[*block.line_of.get(&index)?];
        let extent = whole([block.extent[0], 0.0, block.extent[1], 0.0], space);
        Some(Piece {
            extent: [extent.left, extent.right],
            is_first: line.leftmost.1 == index,
            is_last: line.rightmost.1 == index,
            ..whole([left, line.top, right, line.bottom], space)
        })
    }

    fn formatting_root(&self, id: NodeId) -> Option<NodeId> {
        std::iter::successors(self.tree.get(id)?.parent, |&id| {
            self.tree.get(id).and_then(|node| node.parent)
        })
        .find(|&id| {
            self.style(id).is_none_or(|style| {
                !matches!(style.display, Display::Inline | Display::Contents)
                    || style.float != Float::None
                    || matches!(style.position, Position::Absolute | Position::Fixed)
            })
        })
    }

    fn root_frame(&self, index: usize, space: &Space) -> Option<Frame> {
        if Some(index) == space.within {
            let frame = &self.render[index].frame;
            return Some(Frame {
                x: 0.0,
                y: 0.0,
                width: frame.width,
                height: frame.height,
            });
        }
        self.whole_within(index, space)
    }

    fn lines_of(&self, root: NodeId, space: &Space) -> Block {
        let mut block = Block::default();
        let Some(&start) = self.render_index.get(&root) else {
            return block;
        };
        if let (Some(frame), Some(style)) = (self.root_frame(start, space), self.style(root)) {
            let padding = self.render[start].padding;
            let scrolled = self.scroll_offset(root).0;
            block.extent = [
                frame.x + style.border(3) + padding[3] - scrolled,
                frame.x + frame.width - style.border(1) - padding[1] - scrolled,
            ];
        }
        let mut texts: Vec<[f32; 2]> = Vec::new();
        let mut leaves: Vec<(usize, Frame, Option<usize>)> = Vec::new();
        for index in start + 1..self.render.len() {
            let node = &self.render[index];
            if !self.is_inclusive_ancestor(root, node.node) {
                break;
            }
            if self.formatting_root(node.node) != Some(root) {
                continue;
            }
            let line = match node.paint {
                Paint::Text { line, .. } => Some(line),
                _ => None,
            };
            let is_text = line.is_some();
            let is_leaf = is_text
                || self.tree.element(node.node).is_some_and(|element| {
                    element.tag == "br"
                        || matches!(node.paint, Paint::Box)
                            && self.style(node.node).is_some_and(|style| {
                                style.float == Float::None
                                    && !matches!(
                                        style.position,
                                        Position::Absolute | Position::Fixed
                                    )
                                    && (style.display.is_inline_level()
                                        || ATOMIC.contains(&&*element.tag))
                            })
                });
            if !is_leaf {
                continue;
            }
            let Some(frame) = self.whole_within(index, space) else {
                continue;
            };
            if let Some([above, height]) = line {
                texts.push([frame.y + above, frame.y + above + height]);
            }
            leaves.push((index, frame, is_text.then(|| texts.len() - 1)));
        }
        let mut passed = 0;
        for (index, frame, text) in leaves {
            let middle = frame.y + frame.height / 2.0;
            let line_box = match text {
                Some(at) => {
                    passed = at + 1;
                    texts[at]
                }
                None => [passed.checked_sub(1), Some(passed)]
                    .into_iter()
                    .flatten()
                    .filter_map(|at| texts.get(at))
                    .copied()
                    .find(|line_box| line_box[0] <= middle && middle <= line_box[1])
                    .unwrap_or([frame.y, frame.y + frame.height]),
            };
            let is_same = block.lines.last().is_some_and(|line| {
                (line.line_box[0] - line_box[0]).abs() < 0.5
                    && (line.line_box[1] - line_box[1]).abs() < 0.5
            });
            if !is_same {
                block.lines.push(Line {
                    line_box,
                    top: frame.y,
                    bottom: frame.y + frame.height,
                    leftmost: (frame.x, index),
                    rightmost: (frame.x + frame.width, index),
                });
            }
            block.line_of.insert(index, block.lines.len() - 1);
            let Some(line) = block.lines.last_mut() else {
                continue;
            };
            line.top = line.top.min(frame.y);
            line.bottom = line.bottom.max(frame.y + frame.height);
            if frame.x < line.leftmost.0 {
                line.leftmost = (frame.x, index);
            }
            if frame.x + frame.width >= line.rightmost.0 {
                line.rightmost = (frame.x + frame.width, index);
            }
        }
        for at in (1..block.lines.len()).rev() {
            let (before, bottom) = (block.lines[at - 1].line_box[1], block.lines[at - 1].bottom);
            let line = &mut block.lines[at];
            if before >= line.line_box[0] - 0.5 && line.line_box[1] > before {
                line.top = bottom;
            }
        }
        block
    }
}

fn is_scroller(style: &ComputedStyle) -> bool {
    [style.overflow_x, style.overflow_y].contains(&Overflow::Scroll)
}

fn whole([left, top, right, bottom]: [f32; 4], space: &Space) -> Piece {
    let [dx, dy] = space.origin;
    Piece {
        left: (left + dx).floor() as i32,
        top: (top + dy).floor() as i32,
        right: (right + dx).ceil() as i32,
        bottom: (bottom + dy).ceil() as i32,
        ..Piece::default()
    }
}

fn merge(mut pieces: Vec<Piece>) -> Vec<Piece> {
    let mut last_line = 0;
    let mut line = [i32::MAX, i32::MIN];
    let mut above;
    let mut below = i32::MIN;
    let mut open = 0;
    for at in 0..pieces.len() {
        let own = [pieces[at].top, pieces[at].bottom];
        if overlaps(own, line) {
            line = [below.max(line[0].min(own[0])), line[1].max(own[1])];
            continue;
        }
        settle(&mut pieces[open..at], last_line, line);
        open = at;
        above = line[0];
        if !pieces[at].is_separate && own[1] >= above {
            below = line[1];
            line = [below, own[1]];
        } else {
            below = i32::MIN;
            line = own;
        }
        last_line += 1;
    }
    settle(&mut pieces[open..], last_line, line);
    pieces.sort_by_key(|piece| (piece.line, piece.left));
    for at in 1..pieces.len() {
        let next = pieces[at].clone();
        let before = &mut pieces[at - 1];
        let stops = if before.rtl {
            before.starts
        } else {
            before.ends
        };
        if next.line == before.line && !stops {
            before.right = before.right.max(next.left);
        }
    }
    for piece in &mut pieces {
        if !piece.is_break && piece.line >= last_line {
            continue;
        }
        if piece.rtl && piece.is_first {
            piece.left = piece.extent[0];
        } else if !piece.rtl && piece.is_last {
            piece.right = piece.extent[1];
        }
    }
    let mut out: Vec<Piece> = Vec::new();
    let mut inner: Option<Piece> = None;
    for piece in pieces {
        if piece.line > 1 && piece.line < last_line {
            match &mut inner {
                Some(union) if !piece.is_separate && union.touches(&piece) => union.unite(&piece),
                _ => out.extend(inner.replace(piece)),
            }
            continue;
        }
        out.extend(inner.take());
        match out.last_mut() {
            Some(before) if before.line == piece.line && before.meets(&piece) => {
                before.unite(&piece);
            }
            _ => out.push(piece),
        }
    }
    out.extend(inner);
    out.retain(|piece| piece.right > piece.left && piece.bottom > piece.top);
    out
}

fn settle(pieces: &mut [Piece], line: usize, [top, bottom]: [i32; 2]) {
    for piece in pieces {
        piece.line = line;
        piece.top = top;
        piece.bottom = bottom;
    }
}
