use std::rc::Rc;

use taffy::util::{MaybeMath, MaybeResolve};
use taffy::{
    AvailableSpace, AxisStaticEdge, AxisStaticPosition, Baselines, BlockContext,
    BlockFormattingContext, CollapsibleMarginSet, FloatInsets, LayoutInput, LayoutOutput,
    OofCandidate, OofCandidates, OofPositioningArea, Point, RequestedAxis, RunMode,
    ScrollableOverflow, Size, SizingMode,
};
use unicode_bidi::{BidiClass, BidiInfo, Level, bidi_class};
use unicode_segmentation::UnicodeSegmentation;

use super::breaks::{Breaks, Rules};
use super::{
    BLOCK_LINE, CUT_LEFT, CUT_RIGHT, Content, Control, Layout, Paint, Part, ceil64, floor64, snap,
};
use crate::style::{
    Collapse, ComputedStyle, ContentSize, Display, LineBreak, LineHeight, OverflowWrap, Position,
    TextAlign, TextTransform, UnicodeBidi, VerticalAlign, WhiteSpace, WordBreak, WrapStyle,
};
use crate::tree::{Kind, NodeId};
use crate::values::Len;

const NONE: u16 = u16::MAX;
const APPLE_TOGGLE_DROP: f32 = 2.0;
const SPACE: u8 = 1;
const COLLAPSIBLE: u8 = 2;
const HANGS: u8 = 4;
const WORD: u8 = 8;
const EMERGENCY: u8 = 16;
const ANYWHERE: u8 = 32;
const TAB: u8 = 64;
const HYPHENATED: u8 = 128;
const SOFT: u8 = 1;
const HARD: u8 = 2;
const HYPHEN: u8 = 4;
const AUTO: u8 = 8;
const PHRASE: u8 = 16;
const EPSILON: f32 = 1e-3;

fn collapses_margins(style: &taffy::Style) -> bool {
    style.display == taffy::Display::Block
        && !style.overflow.x.is_scroll_container()
        && !style.overflow.y.is_scroll_container()
        && !style.position.is_out_of_flow()
        && !style.contain.establishes_independent_formatting_context()
        && style.align_content.keyword == taffy::AlignContentKeyword::Normal
}

fn slack() -> f32 {
    1.0 / crate::device::units() + EPSILON
}
const NO_KEY: u64 = u64::MAX;
const NO_SOURCE: u32 = u32::MAX;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum ItemKind {
    Text,
    Open,
    Close,
    Atomic,
    Break,
    Oof,
    Float,
    Control,
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Item {
    kind: ItemKind,
    node: NodeId,
    style_of: NodeId,
    owner: u16,
    aux: u32,
    start: u32,
    end: u32,
}

pub(super) struct InlineBox {
    element: NodeId,
    parent: u16,
    font: u32,
    ascent: f32,
    descent: f32,
    glyph: f32,
    leading: f32,
    marks: [f32; 2],
    line_height: f32,
    x_height: f32,
    font_size: f32,
    rtl: bool,
    margin: [Len; 2],
    inner: [Len; 2],
    padding: [Len; 4],
    border: [f32; 4],
    align: VerticalAlign,
    opacity: f32,
    shift: Len,
    rise: [Option<Len>; 2],
    clone: bool,
}

type Exclusion = (bool, [f32; 4], Option<super::exclusion::Outline>);

impl InlineBox {
    fn edge(&self, side: usize, basis: f32) -> f32 {
        snap(self.margin[side].resolve(basis)) + snap(self.inner[side].resolve(basis))
    }

    fn start_edge(&self, basis: f32) -> f32 {
        self.edge(usize::from(self.rtl), basis)
    }

    fn end_edge(&self, basis: f32) -> f32 {
        self.edge(usize::from(!self.rtl), basis)
    }

    fn above(&self) -> f32 {
        self.ascent + self.leading
    }

    fn below(&self) -> f32 {
        self.line_height - self.above()
    }
}

#[derive(Clone, Copy, Debug)]
struct Piece {
    item: u32,
    start: u32,
    end: u32,
    flags: u8,
    level: u8,
    brk: u8,
}

#[derive(Clone)]
pub(super) struct Fragment {
    pub node: NodeId,
    pub style_of: NodeId,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub paint: Paint,
    pub hidden: bool,
    pub margin: [f32; 4],
    pub padding: [f32; 4],
}

pub(super) struct Inline {
    pub(super) text: String,
    source: Vec<u32>,
    items: Vec<Item>,
    boxes: Vec<InlineBox>,
    pieces: Vec<Piece>,
    widths: Vec<f32>,
    spacing: Vec<f32>,
    gaps: Vec<(u32, f32)>,
    leads: Vec<(u32, f32, bool)>,
    ends: Vec<(u32, f32)>,
    pub atomics: Vec<usize>,
    pub oofs: Vec<usize>,
    pub floats: Vec<usize>,
    rtl: bool,
    plaintext: bool,
    pub memo: Option<(u32, f32, f32)>,
    pub arranged: Option<Cached>,
    pub fragments: Vec<Fragment>,
    pub lines: Vec<[f32; 4]>,
    pub starts: Vec<u32>,
    pub changed: bool,
    pub height: Option<f32>,
    pub lead: f32,
    pub trim: [bool; 2],
    pub collapses: [bool; 2],
    pub first: Option<Box<Inline>>,
    pub ruby: Option<Ruby>,
    pub inset: f32,
}

pub(super) fn vertical_offset(rise: [Option<Len>; 2], basis: Option<f32>) -> f32 {
    let usable = |len: Option<Len>| {
        len.filter(|len| len.pct == 0.0 || basis.is_some())
            .map(|len| len.resolve(basis.unwrap_or(0.0)))
    };
    match (usable(rise[0]), usable(rise[1])) {
        (Some(top), _) => top,
        (None, Some(bottom)) => -bottom,
        (None, None) => 0.0,
    }
}

fn extend_blocks(fragments: &mut [Fragment], boxes: &[(NodeId, f32)]) -> bool {
    let start = fragments.len().saturating_sub(boxes.len());
    let last = &mut fragments[start..];
    let joins = last.len() == boxes.len()
        && last.iter().zip(boxes).all(|(fragment, &(element, _))| {
            fragment.node == element
                && matches!(fragment.paint, Paint::Inline { cut } if cut & BLOCK_LINE != 0)
        });
    if joins {
        for (fragment, &(_, bottom)) in last.iter_mut().zip(boxes) {
            fragment.height = bottom - fragment.y;
        }
    }
    joins
}

impl Inline {
    fn lead(&self, start: Cut) -> f32 {
        let piece = start.piece as usize;
        let paragraph = (piece == 0
            || self
                .pieces
                .get(piece - 1)
                .is_some_and(|before| before.brk == HARD))
            && self
                .pieces
                .get(piece)
                .is_none_or(|at| at.start == start.byte);
        self.leads
            .iter()
            .find(|lead| lead.0 == start.byte && (lead.2 || !paragraph))
            .map_or(0.0, |lead| lead.1)
    }

    fn cloned_edges(&self, piece: usize, basis: f32) -> f32 {
        let Some(at) = self.pieces.get(piece) else {
            return 0.0;
        };
        let item = self.items[at.item as usize];
        let mut b = item.owner;
        if item.kind == ItemKind::Open && b != NONE {
            b = self.boxes[usize::from(b)].parent;
        }
        let mut total = 0.0;
        while b != 0 && b != NONE {
            let inline_box = &self.boxes[usize::from(b)];
            if inline_box.clone {
                total += inline_box.start_edge(basis);
            }
            b = inline_box.parent;
        }
        total
    }

    fn squeeze(&self, piece: usize) -> f32 {
        let end = self.pieces[piece].end;
        self.ends
            .iter()
            .find(|end_at| end_at.0 == end)
            .map_or(0.0, |end_at| end_at.1)
    }

    fn rise(&self, mut b: usize) -> f32 {
        let mut out = 0.0;
        while b != 0 {
            let inline_box = &self.boxes[b];
            out += snap(vertical_offset(inline_box.rise, self.height));
            b = usize::from(inline_box.parent);
        }
        out
    }

    pub(super) fn settle_height(&mut self, height: Option<f32>) {
        if self.height == height {
            return;
        }
        self.height = height;
        if self
            .boxes
            .iter()
            .flat_map(|inline_box| inline_box.rise)
            .any(|len| len.is_some_and(|len| len.pct != 0.0))
        {
            self.arranged = None;
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Cached {
    need: f32,
    limit: f32,
    height: f32,
    first: Option<f32>,
    last: Option<f32>,
    left: f32,
    right: f32,
    origin: Option<(f32, f32)>,
    end: f32,
}

struct Fit {
    need: f32,
    limit: f32,
    exact: bool,
    retried: bool,
}

#[derive(Clone, Copy, Default)]
pub(super) struct Atomic {
    width: f32,
    height: f32,
    baseline: f32,
    margin: [f32; 4],
    size: Size<f32>,
    annotation: [f32; 2],
    overhang: [f32; 2],
    block: Option<Block>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Ruby {
    Base,
    Text,
}

#[derive(Clone, Copy)]
struct Run {
    committed: f32,
    key: u64,
    acc: f64,
}

impl Run {
    fn new() -> Self {
        Self {
            committed: 0.0,
            key: NO_KEY,
            acc: 0.0,
        }
    }

    fn text(&mut self, key: u64, width: f32) {
        if key != self.key {
            self.flush();
            self.key = key;
        }
        self.acc += f64::from(width);
    }

    fn fixed(&mut self, width: f32) {
        self.flush();
        self.committed += width;
    }

    fn flush(&mut self) {
        if self.key != NO_KEY {
            self.committed += ceil64(self.acc);
            self.key = NO_KEY;
            self.acc = 0.0;
        }
    }

    fn total(&self) -> f32 {
        if self.key == NO_KEY {
            self.committed
        } else {
            self.committed + ceil64(self.acc)
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) struct Cut {
    piece: u32,
    byte: u32,
}

#[derive(Clone, Copy, Debug)]
pub(super) struct LineSpan {
    start: Cut,
    end: Cut,
    hard: bool,
    hyphen: bool,
    width: f32,
    squeeze: bool,
}

#[derive(Clone, Copy)]
struct Unit {
    item: u32,
    start: u32,
    end: u32,
    level: u8,
    width: f32,
    acc: f64,
    spaces: u32,
    graphemes: u32,
    x: f32,
    hang: bool,
    hyphen: f32,
    pull: f32,
}

pub(super) struct Arranged {
    pub height: f32,
    pub first: Option<f32>,
    pub last: Option<f32>,
    pub left: f32,
    pub right: f32,
    pub end: f32,
    pub oof: OofCandidates,
    pub struts: Struts,
}

#[derive(Clone, Copy)]
pub(super) struct Block {
    top: CollapsibleMarginSet,
    bottom: CollapsibleMarginSet,
    free: f32,
    through: bool,
}

#[derive(Clone, Copy)]
pub(super) struct Struts {
    first: CollapsibleMarginSet,
    pending: CollapsibleMarginSet,
    leading: bool,
    collapses: [bool; 2],
}

impl Struts {
    fn new(collapses: [bool; 2]) -> Self {
        Self {
            first: CollapsibleMarginSet::ZERO,
            pending: CollapsibleMarginSet::ZERO,
            leading: true,
            collapses,
        }
    }

    fn before(&self, block: Option<Block>) -> f32 {
        if self.leading && self.collapses[0] {
            return 0.0;
        }
        block
            .map_or(self.pending, |block| {
                self.pending.collapse_with_set(block.top)
            })
            .resolve()
    }

    fn commit(&mut self, block: Option<Block>, content: bool) -> bool {
        let top = block.map_or(self.pending, |block| {
            self.pending.collapse_with_set(block.top)
        });
        if let Some(block) = block.filter(|block| block.through) {
            self.pending = top.collapse_with_set(block.bottom);
            return false;
        }
        if content {
            if self.leading {
                self.first = top;
                self.leading = false;
            }
            self.pending = block.map_or(CollapsibleMarginSet::ZERO, |block| block.bottom);
        }
        content
    }

    fn after(&self) -> f32 {
        if self.collapses[1] || (self.leading && self.collapses[0]) {
            0.0
        } else {
            self.pending.resolve()
        }
    }

    fn top(&self) -> CollapsibleMarginSet {
        match (self.collapses[0], self.leading) {
            (false, _) => CollapsibleMarginSet::ZERO,
            (true, true) => self.pending,
            (true, false) => self.first,
        }
    }

    fn bottom(&self) -> CollapsibleMarginSet {
        if self.collapses[1] {
            self.pending
        } else {
            CollapsibleMarginSet::ZERO
        }
    }
}

struct Builder {
    text: String,
    source: Vec<u32>,
    items: Vec<Item>,
    boxes: Vec<InlineBox>,
    atomics: Vec<usize>,
    oofs: Vec<usize>,
    floats: Vec<usize>,
    pending: bool,
    word_start: bool,
    reuse: Option<[std::vec::IntoIter<usize>; 3]>,
}

impl Builder {
    fn push(
        &mut self,
        kind: ItemKind,
        node: NodeId,
        style_of: NodeId,
        owner: u16,
        aux: u32,
        text: &str,
    ) {
        let start = self.text.len() as u32;
        self.text.push_str(text);
        self.source.resize(self.text.len(), NO_SOURCE);
        self.items.push(Item {
            kind,
            node,
            style_of,
            owner,
            aux,
            start,
            end: self.text.len() as u32,
        });
    }
}

fn wraps(style: &ComputedStyle) -> bool {
    style.white_space.wrap
}

fn is_space(ch: char) -> bool {
    ch == ' ' || ch == '\t'
}

fn transform(out: &mut String, ch: char, transform: TextTransform, word_start: &mut bool) {
    match transform {
        TextTransform::None => out.push(ch),
        TextTransform::Uppercase => out.extend(ch.to_uppercase()),
        TextTransform::Lowercase => out.extend(ch.to_lowercase()),
        TextTransform::Capitalize => {
            if *word_start && ch.is_alphanumeric() {
                out.extend(ch.to_uppercase());
            } else {
                out.push(ch);
            }
        }
    }
    *word_start = ch.is_whitespace();
}

fn controls(style: &ComputedStyle) -> (&'static str, &'static str) {
    let (isolate, embed, override_) = if style.rtl {
        ("\u{2067}", "\u{202B}", "\u{202E}")
    } else {
        ("\u{2066}", "\u{202A}", "\u{202D}")
    };
    match style.unicode_bidi {
        UnicodeBidi::Normal => ("", ""),
        UnicodeBidi::Embed => (embed, "\u{202C}"),
        UnicodeBidi::Isolate => (isolate, "\u{2069}"),
        UnicodeBidi::BidiOverride => (override_, "\u{202C}"),
        UnicodeBidi::IsolateOverride if style.rtl => ("\u{2067}\u{202E}", "\u{202C}\u{2069}"),
        UnicodeBidi::IsolateOverride => ("\u{2066}\u{202D}", "\u{202C}\u{2069}"),
        UnicodeBidi::Plaintext => ("\u{2068}", "\u{2069}"),
    }
}

fn reorder(levels: &[u8]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..levels.len()).collect();
    let Some(&max) = levels.iter().max() else {
        return order;
    };
    let lowest_odd = levels.iter().copied().filter(|level| level % 2 == 1).min();
    let Some(lowest_odd) = lowest_odd else {
        return order;
    };
    let mut level = max;
    while level >= lowest_odd {
        let mut index = 0;
        while index < order.len() {
            if levels[order[index]] >= level {
                let start = index;
                while index < order.len() && levels[order[index]] >= level {
                    index += 1;
                }
                order[start..index].reverse();
            } else {
                index += 1;
            }
        }
        if level == 0 {
            break;
        }
        level -= 1;
    }
    order
}

impl Inline {
    pub(super) fn collapse_empty(&mut self, top: f32) {
        if !self.lines.is_empty() {
            return;
        }
        for fragment in &mut self.fragments {
            fragment.y = top;
            fragment.height = 0.0;
        }
        self.changed = true;
    }

    pub(super) fn keep_spaces(&mut self) {
        for piece in &mut self.pieces {
            if piece.flags & SPACE != 0 {
                piece.flags &= !(COLLAPSIBLE | HANGS);
            }
        }
        if let Some(first) = self.first.as_mut() {
            first.keep_spaces();
        }
    }

    pub(super) fn shift(&mut self, dy: f32) {
        for fragment in &mut self.fragments {
            fragment.y += dy;
        }
        self.changed |= dy != 0.0;
        if let Some(Cached {
            origin: Some((_, y)),
            ..
        }) = &mut self.arranged
        {
            *y += dy;
        }
    }

    fn piece_kind(&self, k: usize) -> ItemKind {
        self.items[self.pieces[k].item as usize].kind
    }

    fn is_trailing(&self, k: usize) -> bool {
        let piece = self.pieces[k];
        if piece.flags & SPACE != 0 {
            return piece.flags & HANGS != 0;
        }
        matches!(
            self.piece_kind(k),
            ItemKind::Close | ItemKind::Oof | ItemKind::Float | ItemKind::Control | ItemKind::Open
        )
    }

    fn is_atomic_tag(tag: &str) -> bool {
        matches!(
            tag,
            "img"
                | "input"
                | "textarea"
                | "button"
                | "select"
                | "video"
                | "canvas"
                | "iframe"
                | crate::tree::GENERATED_IMAGE
        )
    }
}

impl Layout<'_> {
    fn inline_box(
        &mut self,
        element: NodeId,
        parent: Option<&InlineBox>,
        parent_index: u16,
    ) -> InlineBox {
        let style = self.style(element).expect("styled");
        let font = self.state.fonts.id(style, self.measurer);
        let metrics = self.state.fonts.metrics(font);
        let line_height = line_height(style, metrics.line_height);
        let leading = crate::device::floor((line_height - metrics.ascent - metrics.descent) / 2.0);
        let mut marks = [0.0; 2];
        if style.text.emphasis.mark().is_some() {
            let mut small = style.clone();
            let scale = crate::device::scale();
            small.font_size = (style.font_size * scale * 0.5).round() / scale;
            let mark = self.state.fonts.id(&small, self.measurer);
            let mark = self.state.fonts.metrics(mark);
            marks[usize::from(style.text.emphasis_under)] = mark.ascent + mark.descent;
        }
        let side = |index: usize| {
            (
                style.margin[index].unwrap_or(Len::ZERO),
                Len {
                    px: style.padding[index].px + style.border(index),
                    pct: style.padding[index].pct,
                    expr: 0,
                },
            )
        };
        let (left_margin, left_inner) = side(3);
        let (right_margin, right_inner) = side(1);
        let relative = style.position == Position::Relative && parent.is_some();
        let (shift, rise) = if relative {
            let x = match (style.inset[3], style.inset[1]) {
                (Some(left), _) => left,
                (None, Some(right)) => Len {
                    px: -right.px,
                    pct: -right.pct,
                    expr: 0,
                },
                (None, None) => Len::ZERO,
            };
            (x, [style.inset[0], style.inset[2]])
        } else {
            (Len::ZERO, [None, None])
        };
        let (opacity, shift) = match parent {
            Some(parent) => (
                parent.opacity * style.opacity,
                Len {
                    px: parent.shift.px + shift.px,
                    pct: parent.shift.pct + shift.pct,
                    expr: 0,
                },
            ),
            None => (1.0, shift),
        };
        let is_root = parent.is_none();
        let (ascent, descent) = if super::writing::is_central(style) {
            let height = metrics.ascent + metrics.descent;
            let descent = crate::device::floor(height / 2.0);
            (height - descent, descent)
        } else {
            (metrics.ascent, metrics.descent)
        };
        let (ascent, descent, glyph, leading, line_height) =
            match style.initial_letter.filter(|_| is_root) {
                Some(letter) => (
                    -letter.ink[1],
                    letter.ink[3],
                    -letter.ink[1],
                    0.0,
                    letter.ink[3] - letter.ink[1],
                ),
                None => (ascent, descent, metrics.ascent, leading, line_height),
            };
        InlineBox {
            element,
            parent: parent_index,
            font,
            ascent,
            descent,
            glyph,
            leading,
            marks,
            line_height,
            x_height: metrics.x_height,
            font_size: style.font_size,
            rtl: style.rtl,
            margin: if is_root {
                [Len::ZERO; 2]
            } else {
                [left_margin, right_margin]
            },
            inner: if is_root {
                [Len::ZERO; 2]
            } else {
                [left_inner, right_inner]
            },
            padding: style.padding,
            border: [
                style.border(0),
                style.border(1),
                style.border(2),
                style.border(3),
            ],
            align: if is_root {
                VerticalAlign::Baseline
            } else {
                style.vertical_align
            },
            opacity,
            shift,
            rise,
            clone: !is_root && style.multicol.clone,
        }
    }

    pub(super) fn build_inline(
        &mut self,
        style_of: NodeId,
        nodes: &[NodeId],
        children: &mut Vec<usize>,
    ) -> Box<Inline> {
        let mut inline = self.assemble(style_of, nodes, children, None);
        if self.starts_first_line(style_of, nodes) {
            let reuse = [
                inline.atomics.clone().into_iter(),
                inline.floats.clone().into_iter(),
                inline.oofs.clone().into_iter(),
            ];
            self.first_line = true;
            let twin = self.assemble(style_of, nodes, &mut Vec::new(), Some(reuse));
            self.first_line = false;
            inline.first = Some(twin);
        }
        inline
    }

    fn starts_first_line(&self, root: NodeId, nodes: &[NodeId]) -> bool {
        if !self.state.first_lines.contains_key(&root) {
            return false;
        }
        let first = self
            .tree
            .children(root)
            .find(|&child| match &self.tree.node(child).kind {
                Kind::Text(_) => !self.is_blank(child),
                Kind::Element(_) => self.style(child).is_some_and(|style| {
                    style.display != Display::None
                        && style.float == crate::style::Float::None
                        && !matches!(style.position, Position::Absolute | Position::Fixed)
                }),
                Kind::Comment | Kind::Fragment => false,
            });
        first.is_some_and(|first| nodes.contains(&first))
    }

    fn assemble(
        &mut self,
        style_of: NodeId,
        nodes: &[NodeId],
        children: &mut Vec<usize>,
        reuse: Option<[std::vec::IntoIter<usize>; 3]>,
    ) -> Box<Inline> {
        let root_style = self.style(style_of).expect("styled");
        let root = self.inline_box(style_of, None, NONE);
        let mut builder = Builder {
            text: String::new(),
            source: Vec::new(),
            items: Vec::new(),
            boxes: vec![root],
            atomics: Vec::new(),
            oofs: Vec::new(),
            floats: Vec::new(),
            pending: false,
            word_start: true,
            reuse,
        };
        let plaintext = root_style.unicode_bidi == UnicodeBidi::Plaintext;
        if matches!(
            root_style.unicode_bidi,
            UnicodeBidi::BidiOverride | UnicodeBidi::IsolateOverride
        ) {
            let control = if root_style.rtl {
                "\u{202E}"
            } else {
                "\u{202D}"
            };
            builder.push(ItemKind::Control, style_of, style_of, 0, 0, control);
        }
        if root_style.ruby && root_style.display == Display::Block {
            self.ruby_columns(&mut builder, style_of, nodes.to_vec(), 0, children);
        } else {
            for &node in nodes {
                self.inline_node(&mut builder, node, 0, children);
            }
        }
        let base = (!plaintext).then(|| {
            if root_style.rtl {
                Level::rtl()
            } else {
                Level::ltr()
            }
        });
        let mut inline = Inline {
            text: builder.text,
            source: builder.source,
            items: builder.items,
            boxes: builder.boxes,
            pieces: Vec::new(),
            widths: Vec::new(),
            spacing: Vec::new(),
            gaps: Vec::new(),
            leads: Vec::new(),
            ends: Vec::new(),
            atomics: builder.atomics,
            oofs: builder.oofs,
            floats: builder.floats,
            rtl: root_style.rtl,
            plaintext,
            memo: None,
            arranged: None,
            changed: true,
            fragments: Vec::new(),
            lines: Vec::new(),
            starts: Vec::new(),
            height: None,
            lead: 0.0,
            trim: [false; 2],
            collapses: [false; 2],
            first: None,
            ruby: None,
            inset: 0.0,
        };
        self.segment(&mut inline, base);
        inline.text.shrink_to_fit();
        inline.source.shrink_to_fit();
        inline.items.shrink_to_fit();
        inline.boxes.shrink_to_fit();
        inline.pieces.shrink_to_fit();
        inline.leads.shrink_to_fit();
        inline.ends.shrink_to_fit();
        inline.atomics.shrink_to_fit();
        Box::new(inline)
    }

    fn inline_node(
        &mut self,
        builder: &mut Builder,
        node: NodeId,
        owner: u16,
        children: &mut Vec<usize>,
    ) {
        match &self.tree.node(node).kind {
            Kind::Text(raw) => {
                let Some(parent) = self.tree.node(node).parent else {
                    return;
                };
                let Some(style) = self.style(parent) else {
                    return;
                };
                self.inline_text(builder, node, parent, owner, raw, style);
            }
            Kind::Element(element) => {
                let Some(style) = self.style(node) else {
                    return;
                };
                if style.display == Display::None || self.state.surfaces.contains(&node) {
                    return;
                }
                let style_of = builder.boxes[usize::from(owner)].element;
                if matches!(style.position, Position::Absolute | Position::Fixed) {
                    let Some(child) = self.reused(builder, 2, node) else {
                        return;
                    };
                    children.push(child);
                    let aux = builder.oofs.len() as u32;
                    builder.oofs.push(child);
                    builder.push(ItemKind::Oof, node, style_of, owner, aux, "");
                    return;
                }
                if style.float != crate::style::Float::None {
                    let Some(child) = self.reused(builder, 1, node) else {
                        return;
                    };
                    children.push(child);
                    let aux = builder.floats.len() as u32;
                    builder.floats.push(child);
                    builder.push(ItemKind::Float, node, style_of, owner, aux, "");
                    return;
                }
                if element.tag == "br" {
                    builder.push(ItemKind::Break, node, style_of, owner, 0, "\n");
                    builder.pending = true;
                    builder.word_start = true;
                    return;
                }
                let atomic = Inline::is_atomic_tag(&element.tag)
                    || (element.svg && element.tag == "svg")
                    || crate::tree::shows_generated_image(element)
                        && style.generated.image().is_some()
                    || Control::of(self.tree, node).is_some();
                match style.display {
                    Display::Contents => {
                        let nodes = self.rendered(node);
                        for child in nodes {
                            self.inline_node(builder, child, owner, children);
                        }
                    }
                    Display::Ruby if !atomic => {
                        let index = builder.boxes.len() as u16;
                        let inline_box =
                            self.inline_box(node, Some(&builder.boxes[usize::from(owner)]), owner);
                        builder.boxes.push(inline_box);
                        let (open, close) = controls(style);
                        builder.push(ItemKind::Open, node, node, index, u32::from(index), open);
                        let nodes = self.rendered(node);
                        self.ruby_columns(builder, node, nodes, index, children);
                        builder.push(ItemKind::Close, node, node, index, u32::from(index), close);
                    }
                    Display::Inline if !atomic => {
                        let index = builder.boxes.len() as u16;
                        let inline_box =
                            self.inline_box(node, Some(&builder.boxes[usize::from(owner)]), owner);
                        builder.boxes.push(inline_box);
                        let (open, close) = controls(style);
                        builder.push(ItemKind::Open, node, node, index, u32::from(index), open);
                        let nodes = self.rendered(node);
                        let mut parts = Vec::new();
                        for child in nodes {
                            if self.is_part(child) {
                                parts.push(child);
                                continue;
                            }
                            if !parts.is_empty() && self.is_blank(child) {
                                continue;
                            }
                            self.inline_table(builder, node, &mut parts, index, children);
                            self.inline_node(builder, child, index, children);
                        }
                        self.inline_table(builder, node, &mut parts, index, children);
                        builder.push(ItemKind::Close, node, node, index, u32::from(index), close);
                    }
                    _ => {
                        let Some(child) = self.reused(builder, 0, node) else {
                            return;
                        };
                        children.push(child);
                        let aux = builder.atomics.len() as u32;
                        builder.atomics.push(child);
                        builder.push(ItemKind::Atomic, node, style_of, owner, aux, "\u{FFFC}");
                        builder.pending = false;
                        builder.word_start = true;
                    }
                }
            }
            Kind::Comment | Kind::Fragment => {}
        }
    }

    fn reused(&mut self, builder: &mut Builder, list: usize, node: NodeId) -> Option<usize> {
        match &mut builder.reuse {
            Some(reuse) => reuse[list].next(),
            None => self.visit(node),
        }
    }

    fn ruby_columns(
        &mut self,
        builder: &mut Builder,
        ruby: NodeId,
        nodes: Vec<NodeId>,
        owner: u16,
        children: &mut Vec<usize>,
    ) {
        let mut base = Vec::new();
        for child in nodes {
            let annotation = matches!(self.tree.node(child).kind, Kind::Element(_))
                && self
                    .style(child)
                    .is_some_and(|style| style.display == Display::RubyText);
            if !annotation {
                base.push(child);
                continue;
            }
            let column = match &mut builder.reuse {
                Some(reuse) => {
                    base.clear();
                    let Some(column) = reuse[0].next() else {
                        continue;
                    };
                    column
                }
                None => self.ruby_column(ruby, &std::mem::take(&mut base), child),
            };
            children.push(column);
            let style_of = builder.boxes[usize::from(owner)].element;
            let aux = builder.atomics.len() as u32;
            builder.atomics.push(column);
            builder.push(ItemKind::Atomic, child, style_of, owner, aux, "\u{FFFC}");
            builder.pending = false;
            builder.word_start = true;
        }
        for child in base {
            self.inline_node(builder, child, owner, children);
        }
    }

    fn inline_table(
        &mut self,
        builder: &mut Builder,
        parent: NodeId,
        parts: &mut Vec<NodeId>,
        owner: u16,
        children: &mut Vec<usize>,
    ) {
        let Some(&first) = parts.first() else {
            return;
        };
        let child = match &mut builder.reuse {
            Some(reuse) => {
                parts.clear();
                let Some(child) = reuse[0].next() else {
                    return;
                };
                child
            }
            None => {
                let boxes = self.table_boxes(parent, std::mem::take(parts));
                self.anonymous_part(parent, Part::Table, boxes)
            }
        };
        children.push(child);
        let style_of = builder.boxes[usize::from(owner)].element;
        let aux = builder.atomics.len() as u32;
        builder.atomics.push(child);
        builder.push(ItemKind::Atomic, first, style_of, owner, aux, "\u{FFFC}");
        builder.pending = false;
        builder.word_start = true;
    }

    fn inline_text(
        &mut self,
        builder: &mut Builder,
        node: NodeId,
        parent: NodeId,
        owner: u16,
        raw: &str,
        style: &ComputedStyle,
    ) {
        let from = self.state.letters.get(&node).copied().unwrap_or(0);
        let mode = style.white_space;
        let collapses = mode.collapses();
        let keeps_newlines = mode.keeps_newlines();
        let font = self.state.fonts.id(style, self.measurer);
        let font = match super::writing::orientation(style) {
            crate::text::Orientation::Sideways => font,
            orientation => self.state.fonts.oriented(style, self.measurer, orientation),
        };
        let mut buffer = String::new();
        let mut offsets: Vec<u32> = Vec::new();
        let flush = |builder: &mut Builder, buffer: &mut String, offsets: &mut Vec<u32>| {
            if !buffer.is_empty() {
                let start = builder.text.len();
                builder.push(ItemKind::Text, node, parent, owner, font, buffer);
                builder.source[start..].copy_from_slice(offsets);
                buffer.clear();
                offsets.clear();
            }
        };
        let mut at = 0u32;
        if let Some(mask) = style.text.security_mask() {
            let mut transformed = String::new();
            for ch in raw.chars() {
                let offset = at;
                at += ch.len_utf16() as u32;
                if offset < from {
                    continue;
                }
                transformed.clear();
                transform(
                    &mut transformed,
                    ch,
                    style.text_transform,
                    &mut builder.word_start,
                );
                for _ in transformed.chars() {
                    buffer.push(mask);
                }
                offsets.resize(buffer.len(), offset);
            }
            builder.pending = false;
            flush(builder, &mut buffer, &mut offsets);
            return;
        }
        for ch in raw.chars() {
            let offset = at;
            at += ch.len_utf16() as u32;
            if offset < from {
                continue;
            }
            match ch {
                '\r' => {}
                '\n' if keeps_newlines => {
                    if mode.collapse == Collapse::PreserveBreaks
                        && builder.pending
                        && buffer.ends_with(' ')
                    {
                        buffer.pop();
                        offsets.pop();
                    }
                    flush(builder, &mut buffer, &mut offsets);
                    let start = builder.text.len();
                    builder.push(ItemKind::Break, node, parent, owner, 0, "\n");
                    builder.source[start] = offset;
                    builder.pending = collapses;
                    builder.word_start = true;
                }
                ' ' | '\t' | '\n' | '\x0c' if collapses => {
                    if !builder.pending {
                        buffer.push(' ');
                        offsets.push(offset);
                        builder.pending = true;
                    }
                    builder.word_start = true;
                }
                _ => {
                    transform(
                        &mut buffer,
                        ch,
                        style.text_transform,
                        &mut builder.word_start,
                    );
                    offsets.resize(buffer.len(), offset);
                    builder.pending = false;
                }
            }
        }
        flush(builder, &mut buffer, &mut offsets);
    }

    fn segment(&mut self, inline: &mut Inline, base: Option<Level>) {
        let text = &inline.text;
        let length = text.len();
        let needs_bidi = base.is_none_or(|level| level.is_rtl())
            || text.chars().any(|ch| {
                matches!(
                    bidi_class(ch),
                    BidiClass::R
                        | BidiClass::AL
                        | BidiClass::AN
                        | BidiClass::RLE
                        | BidiClass::RLO
                        | BidiClass::RLI
                        | BidiClass::FSI
                )
            });
        let mut levels: Vec<u8> = Vec::new();
        if needs_bidi && length > 0 {
            let info = BidiInfo::new(text, base);
            levels = info.levels.iter().map(Level::number).collect();
            if let Some(paragraph) = info.paragraphs.first()
                && inline.plaintext
            {
                inline.rtl = paragraph.level.is_rtl();
            }
        }
        let level_at = |byte: usize| levels.get(byte).copied().unwrap_or(0);
        let mut item_at = vec![u32::MAX; length];
        for (index, item) in inline.items.iter().enumerate() {
            for slot in &mut item_at[item.start as usize..item.end as usize] {
                *slot = index as u32;
            }
        }
        let mut breaks: Vec<(usize, u8)> = Vec::new();
        let rules: Vec<Rules> = inline
            .items
            .iter()
            .map(|item| {
                let line_break = self
                    .style(item.style_of)
                    .map_or(LineBreak::Auto, |style| style.line_break);
                Rules::new(line_break, self.tree.language(item.style_of))
            })
            .collect();
        let columns: Vec<(usize, char)> = inline
            .items
            .iter()
            .filter(|item| item.kind == ItemKind::Atomic)
            .filter_map(|item| {
                let column = &self.state.boxes[*inline.atomics.get(item.aux as usize)?];
                if column.part != super::Part::Ruby {
                    return None;
                }
                let base = self.state.boxes[*column.children.first()?]
                    .inline
                    .as_ref()?;
                let wide = !base.text.is_empty() && base.text.chars().all(ideographic);
                Some((
                    item.start as usize,
                    if wide { '\u{4e00}' } else { '\u{2c30}' },
                ))
            })
            .collect();
        let substituted;
        let text = if columns.is_empty() {
            text
        } else {
            let mut owned = text.to_owned();
            for (at, ch) in columns {
                owned.replace_range(at..at + 3, ch.encode_utf8(&mut [0; 4]));
            }
            substituted = owned;
            substituted.as_str()
        };
        let finder = Breaks::new(text, rules.iter().copied());
        for position in finder.hard() {
            if position < length {
                breaks.push((position, HARD));
            }
        }
        for (position, _) in text.char_indices().skip(1) {
            let before = item_at[text.floor_char_boundary(position - 1)];
            let item = inline.items[before as usize];
            let Some(style) = self.style(item.style_of) else {
                continue;
            };
            let hyphens = style.text.keyword("hyphens");
            if !wraps(style)
                || !finder.soft(text, position, rules[before as usize], hyphens != "none")
            {
                continue;
            }
            if style.word_break == WordBreak::KeepAll {
                let previous = text[..position].chars().next_back();
                let next = text[position..].chars().next();
                if previous.is_some_and(char::is_alphanumeric)
                    && next.is_some_and(char::is_alphanumeric)
                {
                    continue;
                }
            }
            let shy = text[..position].ends_with(super::breaks::SOFT_HYPHEN);
            breaks.push((position, if shy { HYPHEN } else { SOFT }));
        }
        for item in &inline.items {
            if item.kind != ItemKind::Text {
                continue;
            }
            let Some(style) = self.style(item.style_of) else {
                continue;
            };
            let anywhere = style.line_break == LineBreak::Anywhere;
            if !(anywhere || style.word_break == WordBreak::BreakAll) || !wraps(style) {
                continue;
            }
            let slice = &text[item.start as usize..item.end as usize];
            let mut previous: Option<&str> = None;
            for (offset, grapheme) in slice.grapheme_indices(true) {
                if let Some(previous) = previous
                    && (anywhere || !previous.chars().all(is_space))
                    && !grapheme.chars().all(is_space)
                {
                    breaks.push((item.start as usize + offset, SOFT));
                }
                previous = Some(grapheme);
            }
        }
        breaks.sort_unstable();
        let mut hyphens = Vec::new();
        for item in &inline.items {
            if item.kind != ItemKind::Text {
                continue;
            }
            let Some(style) = self.style(item.style_of) else {
                continue;
            };
            if style.text.keyword("hyphens") != "auto" || !wraps(style) {
                continue;
            }
            let language = self.tree.language(item.style_of);
            let (start, end) = (item.start as usize, item.end as usize);
            let inside = breaks
                .iter()
                .map(|&(position, _)| position)
                .filter(|&position| position > start && position < end);
            let mut from = start;
            for to in inside.chain(std::iter::once(end)) {
                let word = text[from..to].trim_end_matches([' ', '\n', '\t']);
                for location in
                    super::hyphenate::locations(word, language, style.text.hyphenate_limits)
                {
                    hyphens.push((from + location, AUTO));
                }
                from = to;
            }
        }
        breaks.extend(hyphens);
        let autospaced = |this: &Self, item: u32| {
            let item = inline.items[item as usize];
            item.kind == ItemKind::Text
                && this
                    .style(item.style_of)
                    .is_some_and(|style| style.text.keyword("text-autospace") == "normal")
        };
        let mut gaps = Vec::new();
        if (0..inline.items.len() as u32).any(|item| autospaced(self, item)) {
            let chinese = self
                .tree
                .language(inline.boxes[0].element)
                .and_then(|language| language.split(['-', '_']).next())
                .is_some_and(|primary| primary.eq_ignore_ascii_case("zh"));
            for offset in super::autospace::offsets(text, chinese) {
                let before = item_at[text.floor_char_boundary(offset - 1)];
                let after = item_at[offset];
                if before == u32::MAX || !autospaced(self, before) || !autospaced(self, after) {
                    continue;
                }
                let size = self
                    .style(inline.items[before as usize].style_of)
                    .map_or(0.0, |style| style.font_size);
                gaps.push((offset, size / 8.0));
                breaks.push((offset, 0));
            }
        }
        let trim_of = |this: &Self, item: u32| {
            let item = inline.items[item as usize];
            (item.kind == ItemKind::Text)
                .then(|| this.style(item.style_of))
                .flatten()
                .filter(|style| !super::han::exclusive(&style.font_settings))
                .map(|style| style.text.keyword("text-spacing-trim"))
                .filter(|&trim| trim != "space-all")
        };
        let mut leads = Vec::new();
        let mut ends = Vec::new();
        if text
            .chars()
            .any(|ch| super::han::kind(ch) != super::han::Kind::Other)
            && (0..inline.items.len() as u32).any(|item| trim_of(self, item).is_some())
        {
            breaks.sort_unstable();
            let split = |offset: usize| breaks.binary_search_by_key(&offset, |&(at, _)| at).is_ok();
            let mut last: Option<(char, u32)> = None;
            let mut kerned_at = Vec::new();
            for (offset, ch) in text.char_indices() {
                let item = item_at[offset];
                let trim = (item != u32::MAX).then(|| trim_of(self, item)).flatten();
                if let (Some(_), Some((previous, owner))) = (trim, last)
                    && (owner != item || split(offset) || !self.contextual(inline, item))
                {
                    let (kind, before) = (super::han::kind(ch), super::han::kind(previous));
                    let kerned = if owner == item && self.contextual(inline, item) {
                        Some((offset, self.pair(inline, item, previous, ch)))
                    } else if super::han::kerns_last(kind, before) {
                        Some((offset, self.halt(inline, owner, previous)))
                    } else if super::han::kerns(kind, before) {
                        Some((offset, self.halt(inline, item, ch)))
                    } else {
                        None
                    };
                    if let Some((offset, delta)) = kerned.filter(|&(_, delta)| delta > 0.0) {
                        gaps.push((offset, -delta));
                        kerned_at.push((offset, 0));
                    }
                }
                if let Some(trim) = trim {
                    if super::han::opens(ch) && trim != "normal" {
                        let delta = self.halt(inline, item, ch);
                        if delta > 0.0 {
                            leads.push((offset as u32, delta, trim == "trim-start"));
                        }
                    }
                    if super::han::closes(ch) {
                        let delta = self.halt(inline, item, ch);
                        if delta > 0.0 {
                            ends.push(((offset + ch.len_utf8()) as u32, delta));
                        }
                    }
                }
                last = trim.map(|_| (ch, item));
            }
            breaks.extend(kerned_at);
        }
        breaks.sort_unstable();
        breaks.dedup_by(|next, kept| {
            if next.0 == kept.0 {
                kept.1 = kept.1.max(next.1);
                true
            } else {
                false
            }
        });
        self.phrase(inline, text, &item_at, &mut breaks);
        let combined = |item: &Item| {
            item.kind == ItemKind::Text
                && self.state.fonts.orientation(item.aux) == crate::text::Orientation::Combined
        };
        breaks.retain(|&(at, _)| {
            item_at
                .get(at)
                .filter(|&&index| index != u32::MAX)
                .is_none_or(|&index| {
                    let item = &inline.items[index as usize];
                    at == item.start as usize || !combined(item)
                })
        });
        let mut pieces = Vec::new();
        let mut cursor = 0;
        for (index, item) in inline.items.iter().enumerate() {
            let (start, end) = (item.start as usize, item.end as usize);
            if item.kind != ItemKind::Text || start == end || combined(item) {
                pieces.push(Piece {
                    item: index as u32,
                    start: item.start,
                    end: item.end,
                    flags: if combined(item) { WORD } else { 0 },
                    level: if start < end { level_at(start) } else { 0 },
                    brk: 0,
                });
                continue;
            }
            let style = self.style(item.style_of).expect("styled");
            let collapsible = style.white_space.collapses();
            let hangs = collapsible
                || style.white_space
                    == WhiteSpace {
                        collapse: Collapse::Preserve,
                        wrap: true,
                    };
            let anywhere = style.overflow_wrap == OverflowWrap::Anywhere
                || style.word_break == WordBreak::BreakWord;
            let emergency = anywhere || style.overflow_wrap == OverflowWrap::BreakWord;
            let flags_of = |space: bool, tab: bool| {
                if space {
                    (if tab { TAB } else { 0 })
                        | SPACE
                        | if collapsible { COLLAPSIBLE } else { 0 }
                        | if hangs { HANGS } else { 0 }
                } else {
                    WORD | if emergency { EMERGENCY } else { 0 }
                        | if anywhere { ANYWHERE } else { 0 }
                }
            };
            while cursor < breaks.len() && breaks[cursor].0 <= start {
                cursor += 1;
            }
            let mut piece_start = start;
            let mut chars = text[start..end].char_indices().peekable();
            let first = chars.next().map_or(' ', |(_, ch)| ch);
            let mut space = is_space(first);
            let mut tab = first == '\t';
            let mut level = level_at(start);
            for (offset, ch) in chars {
                let position = start + offset;
                let mut split = false;
                while cursor < breaks.len() && breaks[cursor].0 < position {
                    cursor += 1;
                }
                if cursor < breaks.len() && breaks[cursor].0 == position {
                    split = true;
                }
                let next_space = is_space(ch);
                let next_tab = ch == '\t';
                let next_level = level_at(position);
                if next_space != space || next_level != level || tab || next_tab {
                    split = true;
                }
                if split {
                    pieces.push(Piece {
                        item: index as u32,
                        start: piece_start as u32,
                        end: position as u32,
                        flags: flags_of(space, tab),
                        level,
                        brk: 0,
                    });
                    piece_start = position;
                }
                space = next_space;
                tab = next_tab;
                level = next_level;
            }
            pieces.push(Piece {
                item: index as u32,
                start: piece_start as u32,
                end: end as u32,
                flags: flags_of(space, tab),
                level,
                brk: 0,
            });
        }
        let mut target = 0;
        for &(position, kind) in &breaks {
            while target < pieces.len() {
                let piece = pieces[target];
                let item = inline.items[piece.item as usize];
                if piece.start as usize >= position
                    && (piece.end > piece.start || item.kind == ItemKind::Open)
                {
                    break;
                }
                target += 1;
            }
            if target > 0 && target <= pieces.len() {
                let previous = &mut pieces[target - 1];
                if kind == HYPHEN {
                    previous.flags |= HYPHENATED;
                    previous.brk = previous.brk.max(SOFT);
                } else {
                    previous.brk = previous.brk.max(kind);
                }
            }
        }
        let count = pieces.len();
        for index in 0..count {
            if pieces[index].end > pieces[index].start {
                continue;
            }
            let kind = inline.items[pieces[index].item as usize].kind;
            let next = (index + 1..count).find(|&k| pieces[k].end > pieces[k].start);
            let previous = (0..index).rev().find(|&k| pieces[k].end > pieces[k].start);
            let base_level = u8::from(inline.rtl);
            pieces[index].level = match (kind, next, previous) {
                (ItemKind::Open, Some(next), _) => pieces[next].level,
                (ItemKind::Open, None, Some(previous)) => pieces[previous].level,
                (_, _, Some(previous)) => pieces[previous].level,
                (_, Some(next), None) => pieces[next].level,
                _ => base_level,
            };
        }
        inline.widths = vec![f32::NAN; pieces.len()];
        inline.spacing = vec![0.0; pieces.len()];
        inline.gaps = gaps
            .iter()
            .map(|&(offset, gap)| (offset as u32, gap))
            .collect();
        inline.leads = leads;
        inline.ends = ends;
        for (offset, gap) in gaps {
            if let Some(k) = pieces.iter().rposition(|piece| {
                piece.end as usize == offset
                    && piece.end > piece.start
                    && inline.items[piece.item as usize].kind == ItemKind::Text
            }) {
                inline.spacing[k] += gap;
            }
        }
        for index in 0..count {
            let item = inline.items[pieces[index].item as usize];
            if item.kind == ItemKind::Atomic
                && self.is_block_child(inline.atomics[item.aux as usize])
            {
                pieces[index].brk = HARD;
                if index > 0 {
                    pieces[index - 1].brk = HARD;
                }
            }
        }
        inline.pieces = pieces;
    }

    fn is_block_child(&self, child: usize) -> bool {
        let node = &self.state.boxes[child];
        node.element
            .filter(|_| node.part != Part::Ruby)
            .and_then(|element| self.style(element))
            .is_some_and(|style| {
                !style.display.is_inline_level() && style.float == crate::style::Float::None
            })
    }
}

fn source_of(
    text: &str,
    source: &[u32],
    item: Item,
    start: u32,
    end: u32,
    length: u32,
) -> Rc<[u32]> {
    let mut out: Vec<u32> = text[start as usize..end as usize]
        .char_indices()
        .map(|(at, _)| source[start as usize + at])
        .collect();
    out.push(if end < item.end {
        source[end as usize]
    } else {
        length
    });
    out.into()
}

pub(super) fn line_height(style: &ComputedStyle, normal: f32) -> f32 {
    match style.line_height {
        LineHeight::Number(number) if !crate::device::whole_lines() => {
            let scale = crate::device::scale();
            let font = (style.font_size * scale * 64.0).round() / 64.0;
            let percent = (f64::from(number) * 100.0) as f32;
            (font * percent / 100.0 * 64.0).trunc() / 64.0 / scale
        }
        _ => floor64(style.used_line_height(normal)),
    }
}

#[derive(Clone, Copy)]
struct Indent {
    px: f32,
    hanging: bool,
    each_line: bool,
}

impl Indent {
    const NONE: Self = Self {
        px: 0.0,
        hanging: false,
        each_line: false,
    };

    fn of(style: &ComputedStyle, px: f32) -> Self {
        Self {
            px,
            hanging: style.text_indent_hanging,
            each_line: style.text_indent_each_line,
        }
    }

    fn at(self, first: bool, after_hard: bool) -> f32 {
        if (first || (self.each_line && after_hard)) != self.hanging {
            self.px
        } else {
            0.0
        }
    }
}

fn line_align(style: &ComputedStyle, last: bool) -> TextAlign {
    let align =
        if style.text.keyword("text-justify") == "none" && style.text_align == TextAlign::Justify {
            TextAlign::Start
        } else {
            style.text_align
        };
    if !last {
        return align;
    }
    match style.text.keyword("text-align-last") {
        "start" => TextAlign::Start,
        "end" => TextAlign::End,
        "left" => TextAlign::Left,
        "right" => TextAlign::Right,
        "center" => TextAlign::Center,
        "justify" if style.text.keyword("text-justify") != "none" => TextAlign::Justify,
        "justify" => TextAlign::Start,
        _ if align == TextAlign::Justify => TextAlign::Start,
        _ => align,
    }
}

fn map_cut(from: &Inline, to: &Inline, cut: Cut) -> Cut {
    if from.text == to.text && from.pieces.len() == to.pieces.len() {
        return cut;
    }
    let Some(piece) = from.pieces.get(cut.piece as usize) else {
        return Cut {
            piece: to.pieces.len() as u32,
            byte: to.text.len() as u32,
        };
    };
    let item = to.items[piece.item as usize];
    let source = from
        .source
        .get(cut.byte as usize)
        .copied()
        .unwrap_or(NO_SOURCE);
    let byte = (item.start..item.end)
        .find(|&at| {
            let at_source = to.source[at as usize];
            at_source != NO_SOURCE && at_source >= source
        })
        .unwrap_or(if source == NO_SOURCE {
            item.start
        } else {
            item.end
        });
    let index = to
        .pieces
        .iter()
        .position(|piece| piece.start <= byte && byte < piece.end)
        .unwrap_or(to.pieces.len());
    Cut {
        piece: index as u32,
        byte,
    }
}

fn ideographic(ch: char) -> bool {
    matches!(
        u32::from(ch),
        0x2E80..=0x2FFF
            | 0x3000..=0x303F
            | 0x3040..=0x30FF
            | 0x3100..=0x312F
            | 0x31A0..=0x31FF
            | 0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0xFF00..=0xFFEF
            | 0x20000..=0x3FFFF
    )
}

fn key(piece: Piece) -> u64 {
    (u64::from(piece.item) << 8) | u64::from(piece.level)
}

fn spaces(text: &str) -> u32 {
    text.chars()
        .filter(|ch| matches!(ch, ' ' | '\u{a0}'))
        .count() as u32
}

fn round64(value: f32) -> f32 {
    crate::device::round_unit(value)
}

fn shift(
    align: VerticalAlign,
    parent: &InlineBox,
    above: f32,
    below: f32,
    line_height: f32,
) -> f32 {
    match align {
        VerticalAlign::Baseline | VerticalAlign::Top | VerticalAlign::Bottom => 0.0,
        VerticalAlign::Sub => floor64(parent.font_size / 5.0 + 1.0 / crate::device::scale()),
        VerticalAlign::Super => -floor64(parent.font_size / 3.0 + 1.0 / crate::device::scale()),
        VerticalAlign::TextTop => above - parent.ascent,
        VerticalAlign::TextBottom => parent.descent - below,
        VerticalAlign::Middle => snap((above - below) / 2.0) - round64(parent.x_height / 2.0),
        VerticalAlign::Length(length) => -snap(length.resolve(line_height)),
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(super) struct LineFit {
    font: f32,
    paint: f32,
    total: f32,
}

impl LineFit {
    pub(super) const NONE: Self = Self {
        font: 1.0,
        paint: 1.0,
        total: 1.0,
    };

    fn scaled(scale: f32) -> Self {
        Self {
            font: 1.0,
            paint: scale,
            total: scale,
        }
    }
}

fn restrict_paint(scale: f32, grow: bool, limit: Option<f32>) -> f32 {
    match limit {
        None => scale,
        Some(limit) if grow => scale.min(limit.max(1.0)),
        Some(limit) => scale.max(limit.min(1.0)),
    }
}

struct Placed {
    flexible: f32,
    total: f32,
    text: f32,
    spaced: bool,
    height: f32,
    space: f32,
    baseline: f32,
    left: f32,
    right: f32,
    content: bool,
    flipped: bool,
}

impl Placed {
    fn block_baseline(&self) -> f32 {
        if self.flipped {
            self.height - self.baseline
        } else {
            self.baseline
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Truncate {
    No,
    Overflow,
    Always,
}

impl Layout<'_> {
    fn phrase(&self, inline: &Inline, text: &str, item_at: &[u32], breaks: &mut Vec<(usize, u8)>) {
        let phrased = |at: usize| {
            let item = item_at[at];
            item != u32::MAX && {
                let item = inline.items[item as usize];
                self.style(item.style_of).is_some_and(|style| {
                    style.word_break == WordBreak::AutoPhrase
                        && wraps(style)
                        && self
                            .tree
                            .language(item.style_of)
                            .and_then(|language| language.split(['-', '_']).next())
                            .is_some_and(|primary| primary.eq_ignore_ascii_case("ja"))
                })
            }
        };
        let mut ranges: Vec<(usize, usize)> = Vec::new();
        for (at, ch) in text.char_indices() {
            if !super::phrase::is_phrase_char(ch) || !phrased(at) {
                continue;
            }
            let end = at + ch.len_utf8();
            match ranges.last_mut() {
                Some(range) if range.1 == at => range.1 = end,
                _ => ranges.push((at, end)),
            }
        }
        if ranges.is_empty() {
            return;
        }
        let inside = |at: usize| ranges.iter().any(|&(start, end)| start <= at && at < end);
        let substituted: String = text
            .char_indices()
            .map(|(at, ch)| match (inside(at), ch.len_utf8()) {
                (true, 4) => '\u{10428}',
                (true, _) => '\u{2c30}',
                (false, _) => ch,
            })
            .collect();
        let allowed: Vec<usize> = unicode_linebreak::linebreaks(&substituted)
            .filter(|&(_, opportunity)| opportunity == unicode_linebreak::BreakOpportunity::Allowed)
            .map(|(at, _)| at)
            .collect();
        let mut chosen = Vec::new();
        for &(start, end) in &ranges {
            if text[..start]
                .chars()
                .next_back()
                .is_some_and(super::phrase::opens_after)
            {
                chosen.push(start);
            }
            chosen.extend(
                super::phrase::boundaries(&text[start..end])
                    .into_iter()
                    .map(|at| start + at),
            );
            if text[end..]
                .chars()
                .next()
                .is_some_and(super::phrase::closes_before)
            {
                chosen.push(end);
            }
        }
        for (at, _) in text.char_indices().skip(1) {
            let before = text[..at].chars().next_back().map_or(0, char::len_utf8);
            if !inside(at) && !inside(at - before) {
                continue;
            }
            let soft = allowed.binary_search(&at).is_ok() || chosen.contains(&at);
            match breaks.binary_search_by_key(&at, |&(position, _)| position) {
                Ok(index) if breaks[index].1 == SOFT && !soft => breaks[index].1 = PHRASE,
                Ok(index) if breaks[index].1 == 0 && soft => breaks[index].1 = SOFT,
                Ok(_) => {}
                Err(index) if soft => breaks.insert(index, (at, SOFT)),
                Err(_) => {}
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn unphrase(
        &mut self,
        inline: &mut Inline,
        atomics: &[Atomic],
        basis: f32,
        available: f32,
        first: usize,
        byte: u32,
        last: usize,
        mut trial: Run,
    ) -> Option<(Cut, f32)> {
        let mut chosen = None;
        for k in first..last {
            let piece = inline.pieces[k];
            let from = if k == first { byte } else { piece.start };
            let width = self.slice_width(inline, k, from, piece.end, atomics, basis);
            if inline.items[piece.item as usize].kind == ItemKind::Text {
                trial.text(key(piece), width);
            } else {
                trial.fixed(width);
            }
            if piece.brk != PHRASE {
                continue;
            }
            let ended = trial.total() - inline.spacing[k];
            if chosen.is_none() || ended <= available + slack() {
                chosen = Some((k + 1, ended));
            }
            if ended > available + slack() {
                break;
            }
        }
        let (next, width) = chosen?;
        Some((
            Cut {
                piece: next as u32,
                byte: inline.pieces[next].start,
            },
            width,
        ))
    }

    fn halt(&mut self, inline: &Inline, item: u32, ch: char) -> f32 {
        let item = inline.items[item as usize];
        let style = self.style(item.style_of).expect("styled");
        self.state.fonts.halt(item.aux, ch, style, self.measurer)
    }

    fn pair(&mut self, inline: &Inline, item: u32, first: char, second: char) -> f32 {
        let item = inline.items[item as usize];
        let style = self.style(item.style_of).expect("styled");
        let fonts = &mut self.state.fonts;
        let mut buffer = [0; 8];
        let mut join = |text: &[char]| {
            let mut length = 0;
            for ch in text {
                length += ch.encode_utf8(&mut buffer[length..]).len();
            }
            fonts.width(
                item.aux,
                std::str::from_utf8(&buffer[..length]).unwrap_or_default(),
                style,
                self.measurer,
            )
        };
        let together = join(&[first, second]);
        let apart = join(&[first]) + join(&[second]);
        (apart - together).max(0.0)
    }

    fn contextual(&mut self, inline: &Inline, item: u32) -> bool {
        let item = inline.items[item as usize];
        let style = self.style(item.style_of).expect("styled");
        self.state.fonts.contextual(item.aux, style, self.measurer)
    }

    fn fit_widths(&mut self, inline: &Inline, unit: &Unit, font: f32, spaced: bool) -> (f32, f32) {
        let item = inline.items[unit.item as usize];
        let style = self.style(item.style_of).expect("styled");
        let slice = &inline.text[unit.start as usize..unit.end as usize];
        let spaces = spaces(slice) as f32;
        let mut scaled = style.clone();
        scaled.font_size *= font;
        let with = if font == 1.0 {
            ceil64(unit.acc)
        } else {
            let id = self.state.fonts.id(&scaled, self.measurer);
            let width = self.state.fonts.width(id, slice, &scaled, self.measurer);
            ceil64(f64::from(width) + f64::from(scaled.word_spacing * spaces))
        };
        if !spaced {
            return (with, with);
        }
        scaled.letter_spacing = 0.0;
        scaled.word_spacing = 0.0;
        let id = self.state.fonts.id(&scaled, self.measurer);
        let without = self.state.fonts.width(id, slice, &scaled, self.measurer);
        (with, ceil64(f64::from(without)))
    }

    fn text_width(&mut self, inline: &Inline, item: u32, start: u32, end: u32) -> f32 {
        let item = inline.items[item as usize];
        let style = self.style(item.style_of).expect("styled");
        if let Some(width) = symbol_advance(style) {
            return width * (end - start) as f32 / (item.end - item.start).max(1) as f32;
        }
        let slice = &inline.text[start as usize..end as usize];
        let mut width = self
            .state
            .fonts
            .width(item.aux, slice, style, self.measurer);
        if style.word_spacing != 0.0 {
            width += style.word_spacing * spaces(slice) as f32;
        }
        width
    }

    fn used_fonts(&mut self, inline: &Inline, item: u32, start: u32, end: u32) -> [f32; 2] {
        let item = inline.items[item as usize];
        let Some(style) = self
            .style(item.style_of)
            .filter(|style| matches!(style.line_height, LineHeight::Normal))
        else {
            return [0.0, 0.0];
        };
        let slice = &inline.text[start as usize..end as usize];
        let fit = self.fit;
        if fit.font == 1.0 {
            let used = self.state.fonts.used(item.aux, slice, style, self.measurer);
            return if fit.total == 1.0 {
                used
            } else {
                used.map(|value| crate::device::scale_unit(value, fit.total))
            };
        }
        let mut scaled = style.clone();
        scaled.font_size *= fit.font;
        let font = self.state.fonts.id(&scaled, self.measurer);
        let used = self.state.fonts.used(font, slice, &scaled, self.measurer);
        if fit.paint == 1.0 {
            used
        } else {
            used.map(|value| crate::device::scale_unit(value, fit.paint))
        }
    }

    fn hyphen_at(&mut self, inline: &Inline, k: usize) -> Option<f32> {
        let piece = inline.pieces.get(k)?;
        if (piece.flags & HYPHENATED == 0 || piece.brk != SOFT) && piece.brk != AUTO {
            return None;
        }
        Some(self.hyphen_width(inline, piece.item))
    }

    fn hyphen_width(&mut self, inline: &Inline, item: u32) -> f32 {
        let item = inline.items[item as usize];
        let Some(style) = self.style(item.style_of) else {
            return 0.0;
        };
        let width = self
            .state
            .fonts
            .width(item.aux, style.text.hyphen(), style, self.measurer);
        ceil64(f64::from(width))
    }

    #[allow(clippy::too_many_arguments)]
    fn hyphenate(
        &mut self,
        inline: &mut Inline,
        atomics: &[Atomic],
        basis: f32,
        available: f32,
        first: usize,
        byte: u32,
        last: usize,
        mut trial: Run,
        content: bool,
    ) -> Option<(Cut, f32)> {
        let mut word = None;
        for k in first..=last {
            let piece = inline.pieces[k];
            let from = if k == first { byte } else { piece.start };
            if piece.flags & WORD != 0 {
                word = Some((k, from));
                break;
            }
            if inline.items[piece.item as usize].kind != ItemKind::Open {
                return None;
            }
            trial.fixed(self.slice_width(inline, k, from, piece.end, atomics, basis));
        }
        let (start_piece, from) = word?;
        let item_index = inline.pieces[start_piece].item;
        let item = inline.items[item_index as usize];
        let style = self.style(item.style_of)?;
        if style.text.keyword("hyphens") != "auto" {
            return None;
        }
        let limits = style.text.hyphenate_limits;
        let mut end_piece = start_piece;
        while end_piece < last
            && inline.pieces[end_piece + 1].item == item_index
            && inline.pieces[end_piece + 1].flags & WORD != 0
        {
            end_piece += 1;
        }
        let to = inline.pieces[end_piece].end as usize;
        let breakable = |ch: char| matches!(ch, ' ' | '\n' | '\t');
        if content
            && inline.text[to..].chars().all(breakable)
            && !inline.text[..from as usize].chars().all(breakable)
        {
            return None;
        }
        let language = self.tree.language(item.style_of);
        let locations =
            super::hyphenate::locations(&inline.text[from as usize..to], language, limits);
        let hyphen = self.hyphen_width(inline, item_index);
        let run_key = key(inline.pieces[start_piece]);
        let mut chosen = None;
        for &location in locations.iter().rev() {
            let mut line = trial;
            line.text(
                run_key,
                self.text_width(inline, item_index, from, from + location as u32),
            );
            let width = line.total() + hyphen;
            if width <= available + slack() {
                chosen = Some((location, width));
                break;
            }
            if !content && location == locations[0] {
                chosen = Some((location, width));
            }
        }
        let (location, width) = chosen?;
        let at = from + location as u32;
        let piece = (start_piece..=end_piece)
            .find(|&k| inline.pieces[k].end > at)
            .unwrap_or(end_piece);
        Some((
            Cut {
                piece: piece as u32,
                byte: at,
            },
            width,
        ))
    }

    fn tab_width(&mut self, inline: &Inline, item: u32, position: f32) -> f32 {
        let item = inline.items[item as usize];
        let style = self.style(item.style_of).expect("styled");
        let (size, letter, word) = (
            style.text.tab_size,
            style.letter_spacing,
            style.word_spacing,
        );
        let space = self.state.fonts.width(item.aux, " ", style, self.measurer);
        crate::typography::tab_width(size, space + word, space - letter, letter, position)
    }

    fn ceiled_end(
        &mut self,
        inline: &mut Inline,
        cut: Cut,
        before: Run,
        last: usize,
        available: f32,
    ) -> Option<(f64, f64, f64, f64)> {
        let piece = inline.pieces[last];
        if inline.items[piece.item as usize].kind != ItemKind::Text {
            return None;
        }
        let from = if last == cut.piece as usize {
            cut.byte
        } else {
            piece.start
        };
        let tail_start = from
            + inline.text[from as usize..piece.end as usize]
                .char_indices()
                .last()?
                .0 as u32;
        let units = f64::from(crate::device::units());
        let continues = before.key == key(piece);
        let (committed, acc) = if continues {
            (f64::from(before.committed), before.acc)
        } else {
            (f64::from(before.total()), 0.0)
        };
        let start = inline.pieces[cut.piece as usize];
        let mut origin = 0.0;
        if continues && start.item == piece.item {
            for k in 0..cut.piece as usize {
                if inline.pieces[k].item == piece.item {
                    origin += f64::from(self.slice_width(
                        inline,
                        k,
                        inline.pieces[k].start,
                        inline.pieces[k].end,
                        &[],
                        0.0,
                    ));
                }
            }
            if cut.byte > start.start {
                origin += f64::from(self.text_width(inline, piece.item, start.start, cut.byte));
            }
        }
        let prefix = f64::from(self.text_width(inline, piece.item, from, tail_start));
        let tail = f64::from(self.text_width(inline, piece.item, tail_start, piece.end)) * units;
        let ceil = |value: f64| (value - 1e-4).ceil();
        let raw = (origin + acc + prefix) * units;
        let base = committed * units - ceil(origin * units);
        Some((
            f64::from(available) * units + 1.0,
            base + ceil(raw),
            tail,
            base + ceil(raw + tail),
        ))
    }

    fn slice_width(
        &mut self,
        inline: &mut Inline,
        k: usize,
        from: u32,
        to: u32,
        atomics: &[Atomic],
        basis: f32,
    ) -> f32 {
        let piece = inline.pieces[k];
        let item = inline.items[piece.item as usize];
        match item.kind {
            ItemKind::Text if from == piece.start && to == piece.end => {
                if inline.widths[k].is_nan() {
                    inline.widths[k] =
                        self.text_width(inline, piece.item, from, to) + inline.spacing[k];
                }
                inline.widths[k]
            }
            ItemKind::Text => {
                self.text_width(inline, piece.item, from, to)
                    + if to == piece.end {
                        inline.spacing[k]
                    } else {
                        0.0
                    }
            }
            ItemKind::Atomic => atomics
                .get(item.aux as usize)
                .map_or(0.0, |atomic| atomic.width),
            ItemKind::Open => inline.boxes[item.aux as usize].start_edge(basis),
            ItemKind::Close => inline.boxes[item.aux as usize].end_edge(basis),
            ItemKind::Break | ItemKind::Oof | ItemKind::Float | ItemKind::Control => 0.0,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn emergency(
        &mut self,
        inline: &mut Inline,
        atomics: &[Atomic],
        basis: f32,
        available: f32,
        intrinsic: bool,
        start: usize,
        byte: u32,
        last: usize,
        mut run: Run,
        mut lead: bool,
    ) -> Option<(Cut, f32)> {
        let mut content = false;
        for k in start..=last {
            let piece = inline.pieces[k];
            let from = if k == start { byte } else { piece.start };
            if lead && piece.flags & COLLAPSIBLE != 0 {
                continue;
            }
            let kind = inline.items[piece.item as usize].kind;
            let width = self.slice_width(inline, k, from, piece.end, atomics, basis);
            if kind == ItemKind::Text && piece.flags & WORD != 0 {
                let mut trial = run;
                trial.text(key(piece), width);
                if trial.total() > available + slack() {
                    let allowed =
                        piece.flags & ANYWHERE != 0 || (piece.flags & EMERGENCY != 0 && !intrinsic);
                    if !allowed {
                        return None;
                    }
                    let slice = &inline.text[from as usize..piece.end as usize];
                    let bounds: Vec<u32> = slice
                        .grapheme_indices(true)
                        .skip(1)
                        .map(|(offset, _)| from + offset as u32)
                        .collect();
                    let (mut low, mut high) = (0usize, bounds.len());
                    while low < high {
                        let middle = (low + high).div_ceil(2);
                        let candidate =
                            self.text_width(inline, piece.item, from, bounds[middle - 1]);
                        let mut fit = run;
                        fit.text(key(piece), candidate);
                        if fit.total() <= available + slack() {
                            low = middle;
                        } else {
                            high = middle - 1;
                        }
                    }
                    let taken = if low == 0 && !content { 1 } else { low };
                    if taken == 0 {
                        return Some((
                            Cut {
                                piece: k as u32,
                                byte: from,
                            },
                            run.total(),
                        ));
                    }
                    let &end = bounds.get(taken - 1)?;
                    let width = self.text_width(inline, piece.item, from, end);
                    run.text(key(piece), width);
                    return Some((
                        Cut {
                            piece: k as u32,
                            byte: end,
                        },
                        run.total(),
                    ));
                }
                run = trial;
                content = true;
                lead = false;
                continue;
            }
            match kind {
                ItemKind::Text => {
                    run.text(key(piece), width);
                    if piece.flags & HANGS == 0 {
                        content = true;
                        lead = false;
                    }
                }
                ItemKind::Atomic | ItemKind::Break => {
                    run.fixed(width);
                    content = true;
                    lead = false;
                }
                _ => run.fixed(width),
            }
        }
        None
    }

    fn trim_open(&self, inline: &Inline, start: Cut, end: Cut) -> Cut {
        let mut k = end.piece as usize;
        let mut found = None;
        while k > start.piece as usize + 1 {
            let j = k - 1;
            if !inline.is_trailing(j) {
                break;
            }
            if inline.piece_kind(j) == ItemKind::Open {
                found = Some(j);
            }
            k = j;
        }
        found.map_or(end, |j| Cut {
            piece: j as u32,
            byte: inline.pieces[j].start,
        })
    }

    fn break_lines(
        &mut self,
        inline: &mut Inline,
        atomics: &[Atomic],
        available: f32,
        indent: Indent,
        intrinsic: bool,
        basis: f32,
    ) -> (Vec<LineSpan>, Fit) {
        let count = inline.pieces.len();
        let mut lines = Vec::new();
        let mut fit = Fit::new();
        let mut cut = Cut {
            piece: 0,
            byte: inline.pieces.first().map_or(0, |piece| piece.start),
        };
        let forced = if intrinsic {
            None
        } else {
            self.line_stop(inline)
        };
        let mut twin = inline.first.take();
        while (cut.piece as usize) < count {
            let first = lines.is_empty();
            let after_hard = lines.last().is_some_and(|line: &LineSpan| line.hard);
            let indent = if intrinsic && !first && !after_hard {
                0.0
            } else {
                indent.at(first, after_hard)
            };
            if first && let Some(twin) = twin.as_deref_mut() {
                self.swap_first(inline, twin);
                let (line, _) = self.break_line(
                    inline,
                    atomics,
                    cut,
                    available,
                    indent,
                    intrinsic,
                    basis,
                    &mut fit,
                    &[],
                    None,
                );
                self.swap_first(inline, twin);
                cut = map_cut(twin, inline, line.end);
                lines.push(line);
                continue;
            }
            let (line, _) = self.break_line(
                inline,
                atomics,
                cut,
                available,
                indent,
                intrinsic,
                basis,
                &mut fit,
                &[],
                forced.filter(|&piece| piece > cut.piece as usize),
            );
            cut = line.end;
            lines.push(line);
        }
        inline.first = twin;
        (lines, fit)
    }

    fn swap_first(&mut self, inline: &mut Inline, twin: &mut Inline) {
        std::mem::swap(inline, twin);
        self.first_line = !self.first_line;
    }

    fn first_line_box(&self, inline: &mut Inline, placed: &Placed, origin: (f32, f32), top: f32) {
        let root = &inline.boxes[0];
        let Some(&node) = self.state.first_line_boxes.get(&root.element) else {
            return;
        };
        let fragment = Fragment {
            node,
            style_of: node,
            x: origin.0 + placed.left,
            y: origin.1 + top + placed.baseline - root.ascent,
            width: placed.right - placed.left,
            height: root.ascent + root.descent,
            paint: Paint::Inline { cut: 0 },
            hidden: false,
            margin: [0.0; 4],
            padding: [0.0; 4],
        };
        inline.fragments.insert(0, fragment);
    }

    fn adopt_first(
        inline: &mut Inline,
        twin: &mut Inline,
        lines: &rustc_hash::FxHashMap<NodeId, NodeId>,
    ) {
        let start = inline.fragments.len();
        inline.fragments.append(&mut twin.fragments);
        for fragment in &mut inline.fragments[start..] {
            if matches!(fragment.paint, Paint::Text { .. }) {
                fragment.style_of = lines
                    .get(&fragment.style_of)
                    .copied()
                    .unwrap_or(fragment.style_of);
            }
        }
    }

    fn rewrap(
        &mut self,
        inline: &mut Inline,
        atomics: &[Atomic],
        lines: &mut Vec<LineSpan>,
        width: f32,
        indent: Indent,
        style: &ComputedStyle,
    ) {
        let balanced = match style.text_wrap_style {
            WrapStyle::Balance => true,
            WrapStyle::Pretty => false,
            WrapStyle::Auto | WrapStyle::Stable => return,
        };
        if !style.white_space.wrap
            || style.white_space.collapse == Collapse::BreakSpaces
            || lines.len() < 2
            || lines.iter().any(|line| line.width > width + EPSILON)
        {
            return;
        }
        let params = super::wrap::Params {
            available: width,
            font_size: style.font_size,
            justified: style.text_align == TextAlign::Justify,
            balanced,
        };
        let paragraph = |lines: &[LineSpan], start: usize| {
            lines[start..]
                .iter()
                .position(|line| line.hard)
                .map_or(lines.len(), |index| start + index + 1)
        };
        if balanced {
            let end = paragraph(lines, 0);
            if end > super::wrap::MAX_BALANCED_LINES
                || !self.rescore(inline, atomics, lines, 0..end, indent, &params)
            {
                self.bisect(inline, atomics, lines, width, indent);
            }
            return;
        }
        let mut start = 0;
        while start < lines.len() {
            let end = paragraph(lines, start);
            let first = start.max(end.saturating_sub(super::wrap::MAX_PRETTY_LINES));
            let last = lines[end - 1];
            let breakable = (last.start.piece..last.end.piece).any(|piece| {
                inline.pieces[piece as usize].brk == SOFT && piece + 1 < last.end.piece
            });
            let hyphenated = end - first >= 3 && lines[end - 2].hyphen && lines[end - 3].hyphen;
            if end - first >= 2 && (last.width < width / 3.0 && !breakable || hyphenated) {
                self.rescore(inline, atomics, lines, first..end, indent, &params);
            }
            start = end;
        }
    }

    fn rescore(
        &mut self,
        inline: &mut Inline,
        atomics: &[Atomic],
        lines: &mut [LineSpan],
        range: std::ops::Range<usize>,
        indent: Indent,
        params: &super::wrap::Params,
    ) -> bool {
        let start = lines[range.start].start;
        let end = lines[range.end - 1].end.piece;
        if inline
            .pieces
            .get(start.piece as usize)
            .is_some_and(|piece| piece.start != start.byte)
        {
            return false;
        }
        let mut candidates = vec![start.piece];
        let mut hyphenated = vec![false];
        for piece in start.piece..end {
            let brk = inline.pieces[piece as usize].brk;
            if matches!(brk, SOFT | AUTO) && piece + 1 < end {
                candidates.push(piece + 1);
                hyphenated
                    .push(brk == AUTO || inline.pieces[piece as usize].flags & HYPHENATED != 0);
            }
        }
        candidates.push(end);
        hyphenated.push(false);
        let lead = indent.at(
            range.start == 0,
            range.start > 0 && lines[range.start - 1].hard,
        );
        let rest = indent.at(false, false);
        let mut measure = |this: &mut Self, from: usize, to: usize| {
            let piece = candidates[from];
            let cut = Cut {
                piece,
                byte: inline
                    .pieces
                    .get(piece as usize)
                    .map_or(0, |piece| piece.start),
            };
            this.break_line(
                inline,
                atomics,
                cut,
                f32::INFINITY,
                if from == 0 { lead } else { rest },
                false,
                params.available,
                &mut Fit::new(),
                &[],
                Some(candidates[to] as usize),
            )
            .0
        };
        let Some(breaks) = super::wrap::optimal(
            candidates.len(),
            range.len(),
            params,
            &hyphenated,
            |from, to| measure(self, from, to).width,
        ) else {
            return false;
        };
        let mut from = 0;
        for (line, to) in lines[range].iter_mut().zip(breaks) {
            *line = measure(self, from, to);
            from = to;
        }
        true
    }

    fn bisect(
        &mut self,
        inline: &mut Inline,
        atomics: &[Atomic],
        lines: &mut Vec<LineSpan>,
        width: f32,
        indent: Indent,
    ) {
        let count = lines.len();
        if count > super::wrap::MAX_BALANCED_LINES {
            return;
        }
        let unit = 64.0 * crate::device::scale();
        let sum: i64 = lines
            .iter()
            .map(|line| (line.width * unit).round() as i64)
            .sum();
        let average = sum / count as i64;
        let mut lower = (average as f32 * 0.8).round() as i64;
        let mut upper = (width * unit).round() as i64;
        let epsilon = unit.ceil() as i64;
        while lower + epsilon < upper {
            let middle = (upper + lower) / 2;
            let available = middle as f32 / unit;
            let (trial, trial_fit) =
                self.break_lines(inline, atomics, available, indent, false, width);
            if trial_fit.retried
                || trial.len() > count
                || trial.iter().any(|line| line.width > available + slack())
            {
                lower = middle;
            } else {
                upper = middle;
            }
        }
        *lines = self
            .break_lines(inline, atomics, upper as f32 / unit, indent, false, width)
            .0;
    }

    #[allow(clippy::too_many_arguments)]
    fn break_line(
        &mut self,
        inline: &mut Inline,
        atomics: &[Atomic],
        cut: Cut,
        available: f32,
        indent: f32,
        intrinsic: bool,
        basis: f32,
        fit: &mut Fit,
        pending: &[bool],
        stop: Option<usize>,
    ) -> (LineSpan, Option<(usize, f32)>) {
        let count = inline.pieces.len();
        let indent = indent - inline.lead(cut) + inline.cloned_edges(cut.piece as usize, basis);
        let mut squeezed = false;
        let mut run = Run::new();
        if indent != 0.0 {
            run.fixed(indent);
        }
        let mut content = false;
        let mut leading = true;
        let mut index = cut.piece as usize;
        let mut byte = cut.byte;
        let mut width = run.total();
        let mut previous: Option<(usize, f32, bool)> = None;
        let mut good: Option<(usize, f32, bool)> = None;
        let (end, hard, line_width, hyphen) = loop {
            if stop == Some(index) {
                let hyphen = index.checked_sub(1).and_then(|k| self.hyphen_at(inline, k));
                break (
                    Cut {
                        piece: index as u32,
                        byte,
                    },
                    false,
                    width + hyphen.unwrap_or(0.0),
                    hyphen.is_some(),
                );
            }
            let segment_start = index;
            let mut last = index;
            while last + 1 < count
                && (matches!(inline.pieces[last].brk, 0 | PHRASE)
                    || (stop.is_none() && inline.pieces[last].brk == AUTO))
            {
                last += 1;
            }
            let mut next = run;
            let mut hanging: Option<Run> = None;
            let mut segment_content = false;
            let mut lead = leading;
            let mut before_last = next;
            for k in segment_start..=last {
                if k == last {
                    before_last = next;
                }
                let piece = inline.pieces[k];
                let item = inline.items[piece.item as usize];
                if item.kind == ItemKind::Float && pending.get(item.aux as usize) == Some(&true) {
                    let line = LineSpan {
                        start: cut,
                        end: Cut {
                            piece: k as u32,
                            byte: piece.start,
                        },
                        hard: false,
                        hyphen: false,
                        width,
                        squeeze: false,
                    };
                    return (
                        line,
                        Some((item.aux as usize, hanging.unwrap_or(next).total())),
                    );
                }
                let from = if k == segment_start {
                    byte
                } else {
                    piece.start
                };
                if lead && piece.flags & COLLAPSIBLE != 0 {
                    continue;
                }
                let kind = inline.items[piece.item as usize].kind;
                let piece_width = if piece.flags & TAB == 0 {
                    self.slice_width(inline, k, from, piece.end, atomics, basis)
                } else {
                    self.tab_width(inline, piece.item, next.total())
                };
                match kind {
                    ItemKind::Text if piece.flags & SPACE != 0 => {
                        if piece.flags & HANGS != 0 {
                            if hanging.is_none() {
                                hanging = Some(next);
                            }
                        } else {
                            hanging = None;
                            segment_content = true;
                            lead = false;
                        }
                        next.text(key(piece), piece_width);
                    }
                    ItemKind::Text => {
                        hanging = None;
                        next.text(key(piece), piece_width);
                        segment_content = true;
                        lead = false;
                    }
                    ItemKind::Atomic | ItemKind::Break => {
                        hanging = None;
                        next.fixed(piece_width);
                        segment_content = true;
                        lead = false;
                    }
                    _ => {
                        next.fixed(piece_width);
                        if let Some(hanging) = &mut hanging {
                            hanging.fixed(piece_width);
                        }
                        if piece_width > 0.0 {
                            segment_content = true;
                        }
                    }
                }
            }
            let segment_width = hanging.unwrap_or(next).total();
            let trailing = if intrinsic { 0.0 } else { inline.spacing[last] };
            let squeeze = if intrinsic { 0.0 } else { inline.squeeze(last) };
            let mut overflows = segment_width - trailing > available + slack();
            let ceiled = if !intrinsic && segment_content && (squeeze > 0.0 || trailing < 0.0) {
                self.ceiled_end(inline, cut, before_last, last, available)
            } else {
                None
            };
            let squeezes = overflows
                && ceiled.is_some_and(|(room, position, tail, end)| {
                    squeeze > 0.0
                        && end > room
                        && position + tail - f64::from(squeeze * crate::device::units())
                            <= room + 1e-4
                })
                && segment_content;
            if !overflows
                && trailing < 0.0
                && ceiled.is_some_and(|(room, position, tail, _)| position + tail > room + 1e-4)
            {
                overflows = true;
            }
            if segment_content && overflows && !squeezes {
                if let Some((split, split_width)) = self.hyphenate(
                    inline,
                    atomics,
                    basis,
                    available,
                    segment_start,
                    byte,
                    last,
                    run,
                    content,
                ) {
                    fit.exact = false;
                    fit.need = fit.need.max(split_width);
                    break (split, false, split_width, true);
                }
                if content {
                    fit.limit = fit.limit.min(segment_width);
                    let (at, end_width, hyphen) =
                        good.or(previous).unwrap_or((segment_start, width, false));
                    let end = Cut {
                        piece: at as u32,
                        byte: inline.pieces[at].start,
                    };
                    break (self.trim_open(inline, cut, end), false, end_width, hyphen);
                }
                fit.exact = false;
                if !intrinsic
                    && let Some((split, split_width)) = self.unphrase(
                        inline,
                        atomics,
                        basis,
                        available,
                        segment_start,
                        byte,
                        last,
                        run,
                    )
                {
                    fit.retried = true;
                    break (split, false, split_width, false);
                }
                if let Some((split, split_width)) = self.emergency(
                    inline,
                    atomics,
                    basis,
                    available,
                    intrinsic,
                    segment_start,
                    byte,
                    last,
                    run,
                    leading,
                ) {
                    break (split, false, split_width, false);
                }
            }
            let hyphen = self.hyphen_at(inline, last);
            let ended = segment_width - trailing + hyphen.unwrap_or(0.0)
                - if squeezes { squeeze } else { 0.0 };
            if segment_content {
                fit.need = fit.need.max(ended);
            }
            run = next;
            content |= segment_content;
            leading = lead;
            width = segment_width;
            index = last + 1;
            previous = Some((index, ended, hyphen.is_some()));
            if content && ended <= available + slack() {
                good = previous;
            }
            if squeezes {
                squeezed = true;
                let byte = inline.pieces.get(index).map_or(0, |piece| piece.start);
                break (
                    Cut {
                        piece: index as u32,
                        byte,
                    },
                    inline.pieces[last].brk == HARD,
                    ended,
                    false,
                );
            }
            if inline.pieces[last].brk == HARD {
                let byte = inline.pieces.get(index).map_or(0, |piece| piece.start);
                break (
                    Cut {
                        piece: index as u32,
                        byte,
                    },
                    true,
                    width,
                    false,
                );
            }
            if index >= count {
                break (
                    Cut {
                        piece: count as u32,
                        byte: 0,
                    },
                    false,
                    width,
                    false,
                );
            }
            byte = inline.pieces[index].start;
        };
        (
            LineSpan {
                start: cut,
                end,
                hard,
                hyphen,
                width: line_width,
                squeeze: squeezed,
            },
            None,
        )
    }

    fn is_flipped(&self, inline: &Inline) -> bool {
        self.style(inline.boxes[0].element)
            .is_some_and(|style| super::writing::Mode::of(style) == super::writing::Mode::Lr)
    }

    fn atomics(
        &mut self,
        inline: &Inline,
        available: AvailableSpace,
        basis: Option<f32>,
        perform: bool,
    ) -> Vec<Atomic> {
        let mut out = Vec::with_capacity(inline.atomics.len());
        for &child in &inline.atomics {
            out.push(self.atomic(child, available, basis, perform));
        }
        out
    }

    fn atomic(
        &mut self,
        child: usize,
        available: AvailableSpace,
        basis: Option<f32>,
        perform: bool,
    ) -> Atomic {
        let anonymous = self.state.boxes[child].element.is_none();
        let element = self.state.boxes[child]
            .element
            .unwrap_or(self.state.boxes[child].style_of);
        let Some(style) = self.style(element) else {
            return Atomic::default();
        };
        let width = basis.unwrap_or(0.0);
        let mut margin: [f32; 4] = if anonymous {
            [0.0; 4]
        } else {
            self.outer_edges(element, width).0.map(snap)
        };
        let horizontal = margin[1] + margin[3];
        let block = self.is_block_child(child);
        let stretches = {
            let style = &self.state.boxes[child].style;
            block && style.size.width.is_auto() && !style.item_is_replaced && !style.item_is_table
        };
        let collapses = block
            && matches!(
                self.state.boxes[child].content,
                Content::Flow | Content::Inline
            )
            && collapses_margins(&self.state.boxes[child].style);
        let available_width = match available {
            AvailableSpace::Definite(space) => {
                AvailableSpace::Definite((space - horizontal).max(0.0))
            }
            other => other,
        };
        let known_width = match (stretches, available) {
            (true, AvailableSpace::Definite(space)) => Some((space - horizontal).max(0.0)),
            _ => None,
        };
        let mut formatting = BlockFormattingContext::new();
        let mut root = formatting.root_block_context();
        let mut context = (collapses && !self.state.boxes[child].floats)
            .then(|| root.sub_context(0.0, FloatInsets::ZERO));
        let output = self.compute(
            child,
            LayoutInput {
                run_mode: if perform {
                    RunMode::PerformLayout
                } else {
                    RunMode::ComputeSize
                },
                sizing_mode: SizingMode::InherentSize,
                axis: if perform {
                    RequestedAxis::Both
                } else {
                    RequestedAxis::Horizontal
                },
                known_dimensions: Size {
                    width: known_width,
                    height: None,
                },
                known_dimensions_are_definite: Size {
                    width: true,
                    height: true,
                },
                parent_size: Size {
                    width: basis,
                    height: None,
                },
                available_space: Size {
                    width: available_width,
                    height: AvailableSpace::MaxContent,
                },
                vertical_margins_are_collapsible: taffy::Line {
                    start: collapses,
                    end: collapses,
                },
            },
            context.as_mut(),
        );
        let size = output.size;
        let mut free = match available {
            AvailableSpace::Definite(space) if block => space - size.width - horizontal,
            _ => 0.0,
        };
        if free > 0.0
            && let Some(style) = self.physical(element)
        {
            let auto = self
                .outer_mode(element)
                .logical(style.margin.map(|margin| margin.is_none()));
            let share = match (auto[1], auto[3]) {
                (true, true) => snap(free / 2.0),
                (true, false) | (false, true) => free,
                _ => 0.0,
            };
            for side in [1, 3] {
                if auto[side] {
                    margin[side] = share;
                    free -= share;
                }
            }
        }
        let outer = margin;
        let margin = if block {
            [0.0, margin[1], 0.0, margin[3]]
        } else {
            margin
        };
        let bottom = margin[0] + size.height + margin[2];
        let baseline = if perform {
            self.atomic_baseline(child, element, style, &output, margin, width)
        } else {
            bottom
        };
        if perform {
            let node = &mut self.state.boxes[child];
            node.layout.size = size;
            node.layout.scrollable_overflow_rect = output.scrollable_overflow_rect;
        }
        let ruby = if perform && self.state.boxes[child].part == super::Part::Ruby {
            self.state.boxes[child].rare().ruby
        } else {
            [0.0; 4]
        };
        Atomic {
            width: match available {
                AvailableSpace::Definite(space) if block => space,
                _ => size.width + horizontal,
            },
            height: bottom,
            baseline,
            margin: outer,
            size,
            annotation: [ruby[0], ruby[1]],
            overhang: [ruby[2], ruby[3]],
            block: block.then(|| {
                let [mut top, mut bottom] =
                    [outer[0], outer[2]].map(CollapsibleMarginSet::from_margin);
                if collapses {
                    top = top.collapse_with_set(output.top_margin);
                    bottom = bottom.collapse_with_set(output.bottom_margin);
                }
                Block {
                    top,
                    bottom,
                    free,
                    through: collapses && output.margins_can_collapse_through,
                }
            }),
        }
    }

    fn atomic_baseline(
        &mut self,
        child: usize,
        element: NodeId,
        style: &ComputedStyle,
        output: &LayoutOutput,
        margin: [f32; 4],
        basis: f32,
    ) -> f32 {
        let size = output.size;
        let top = margin[0];
        let under = top + size.height + margin[2];
        let cross = self.state.boxes[child].cross;
        if cross && super::writing::Mode::of(style).vertical() {
            return under;
        }
        let bottom = if cross || super::writing::is_central(style) {
            under / 2.0
        } else {
            under
        };
        let is_apple = self.profile == crate::style::Profile::Ios;
        let mut centered = |floored: bool| {
            let font = self.state.fonts.id(style, self.measurer);
            let metrics = self.state.fonts.metrics(font);
            let line_height = line_height(style, metrics.line_height);
            let leading =
                crate::device::floor((line_height - metrics.ascent - metrics.descent) / 2.0);
            let inner_top = style.border(0) + snap(style.padding[0].resolve(basis));
            let inner_bottom = style.border(2) + snap(style.padding[2].resolve(basis));
            let content = size.height - inner_top - inner_bottom;
            let start = if floored {
                style.border(0) + crate::device::floor(style.padding[0].resolve(basis))
            } else {
                inner_top
            };
            let ascent = if is_apple && !floored {
                metrics.float_ascent
            } else {
                metrics.ascent
            };
            top + start + snap((content - line_height) / 2.0) + ascent + leading
        };
        match self.state.boxes[child].content {
            Content::Image(_) | Content::Vector(_) => bottom,
            Content::Control(sizing) => match sizing.control {
                Control::Checkbox | Control::Radio if !is_apple => top + size.height,
                Control::Checkbox | Control::Radio if style.appearance => {
                    top + size.height - APPLE_TOGGLE_DROP
                }
                Control::Checkbox | Control::Radio => bottom,
                Control::TextArea => bottom,
                Control::TextField => centered(false),
            },
            _ if let Some(widget) = self
                .tree
                .element(element)
                .and_then(crate::parts::Widget::of)
                && let Some(baseline) = crate::parts::baseline(
                    widget,
                    size.height,
                    style.border(0) + snap(style.padding[0].resolve(basis)),
                    style.border(2) + snap(style.padding[2].resolve(basis)),
                    is_apple,
                ) =>
            {
                top + baseline
            }
            _ if self
                .tree
                .element(element)
                .is_some_and(crate::tree::Element::is_menu_list) =>
            {
                centered(false)
            }
            _ if self.tree.element(element).is_some_and(|element| {
                matches!(
                    crate::parts::fallback(element, style),
                    Some(crate::parts::Fallback::Replaced { .. })
                )
            }) =>
            {
                top + size.height - style.border(2) - snap(style.padding[2].resolve(basis))
            }
            _ => {
                let flex_like = matches!(
                    style.display,
                    Display::Flex | Display::InlineFlex | Display::Grid | Display::InlineGrid
                ) || style.is_legacy_box()
                    || self.tree.is_button(element);
                let scrolls = [style.overflow_x, style.overflow_y]
                    .into_iter()
                    .any(|overflow| {
                        !matches!(overflow, taffy::Overflow::Visible | taffy::Overflow::Clip)
                    });
                let baseline = match style.baseline_source {
                    1 => output.baselines.first,
                    2 => output.baselines.last.or(output.baselines.first),
                    _ if flex_like => output.baselines.first,
                    _ if scrolls => None,
                    _ => output.baselines.last,
                };
                match baseline {
                    Some(baseline)
                        if super::writing::Mode::of(style) == super::writing::Mode::Lr =>
                    {
                        under - top - baseline
                    }
                    Some(baseline) => top + baseline,
                    None if flex_like
                        && self
                            .tree
                            .element(element)
                            .is_some_and(|element| element.labeled_input().is_some()) =>
                    {
                        centered(true)
                    }
                    None => bottom,
                }
            }
        }
    }

    fn intrinsic(&mut self, inline: &mut Inline, basis: Option<f32>) -> (f32, f32) {
        let memo_key = basis.map_or(u32::MAX, f32::to_bits);
        if let Some((key, min, max)) = inline.memo
            && key == memo_key
        {
            return (min, max);
        }
        let root = inline.boxes[0].element;
        let indent = self.style(root).map_or(Indent::NONE, |style| {
            Indent::of(style, snap(style.text_indent.px))
        });
        let minimum = self.atomics(inline, AvailableSpace::MinContent, None, false);
        let min = self
            .break_lines(inline, &minimum, 0.0, indent, true, 0.0)
            .0
            .iter()
            .fold(0.0f32, |widest, line| widest.max(line.width));
        let maximum = self.atomics(inline, AvailableSpace::MaxContent, None, false);
        let mut lines = self
            .break_lines(inline, &maximum, f32::INFINITY, indent, true, 0.0)
            .0;
        let mut min = min;
        for k in 0..inline.pieces.len() {
            let item = inline.items[inline.pieces[k].item as usize];
            if item.kind != ItemKind::Float {
                continue;
            }
            let child = inline.floats[item.aux as usize];
            min = min.max(
                self.atomic(child, AvailableSpace::MinContent, None, false)
                    .width,
            );
            let width = self
                .atomic(child, AvailableSpace::MaxContent, None, false)
                .width;
            let at = lines
                .iter()
                .position(|line| line.end.piece as usize > k)
                .unwrap_or(lines.len().saturating_sub(1));
            if let Some(line) = lines.get_mut(at) {
                line.width += width;
            }
        }
        let max = lines
            .iter()
            .fold(0.0f32, |widest, line| widest.max(line.width))
            .max(min);
        inline.memo = Some((memo_key, min, max));
        (min, max)
    }
}

impl Inline {
    pub fn line_start(&self, index: usize) -> Option<(NodeId, u32, u32)> {
        let piece = *self.starts.get(index)?;
        let byte = self.pieces.get(piece as usize)?.start;
        Some((self.boxes.first()?.element, piece, byte))
    }
}

impl Layout<'_> {
    fn block_at(inline: &Inline, atomics: &[Atomic], start: Cut) -> Option<Block> {
        let piece = inline.pieces.get(start.piece as usize)?;
        let item = inline.items[piece.item as usize];
        if item.kind != ItemKind::Atomic {
            return None;
        }
        atomics.get(item.aux as usize)?.block
    }

    fn line_stop(&self, inline: &Inline) -> Option<usize> {
        let (node, piece, byte) = self.state.line_stop?;
        (inline
            .boxes
            .first()
            .is_some_and(|root| root.element == node)
            && inline
                .pieces
                .get(piece as usize)
                .is_some_and(|found| found.start == byte))
        .then_some(piece as usize)
    }

    pub(super) fn arrange(
        &mut self,
        inline: &mut Inline,
        width: f32,
        emit: bool,
        origin: (f32, f32),
    ) -> Arranged {
        let root = inline.boxes[0].element;
        let style = self.style(root).expect("styled");
        let stop = self.line_stop(inline);
        if let Some(cached) = inline.arranged
            && stop.is_none()
            && width >= cached.need - EPSILON
            && width < cached.limit - EPSILON
            && (!emit || cached.origin.is_some())
        {
            if emit
                && let Some((x, y)) = cached.origin
                && (x, y) != origin
            {
                for fragment in &mut inline.fragments {
                    fragment.x += origin.0 - x;
                    fragment.y += origin.1 - y;
                }
                for line in &mut inline.lines {
                    line[0] += origin.0 - x;
                    line[1] += origin.1 - y;
                }
                inline.changed = true;
                inline.arranged = Some(Cached {
                    origin: Some(origin),
                    ..cached
                });
            }
            return Arranged {
                height: cached.height,
                first: cached.first,
                last: cached.last,
                left: cached.left,
                right: cached.right,
                end: cached.end,
                oof: OofCandidates::new(),
                struts: Struts::new(inline.collapses),
            };
        }
        let atomics = self.atomics(inline, AvailableSpace::Definite(width), Some(width), true);
        let indent = Indent::of(style, snap(style.text_indent.resolve(width)));
        let (mut lines, fit) = self.break_lines(inline, &atomics, width, indent, false, width);
        if !fit.retried && stop.is_none() && inline.first.is_none() {
            self.rewrap(inline, &atomics, &mut lines, width, indent, style);
        }
        let clamp = (style.display == Display::WebkitBox && style.box_orient_vertical)
            .then_some(style.line_clamp)
            .flatten()
            .map(|lines| lines as usize);
        let clips = style.overflow_x != taffy::Overflow::Visible;
        let reusable = fit.exact
            && stop.is_none()
            && inline.first.is_none()
            && matches!(style.text_wrap_style, WrapStyle::Auto | WrapStyle::Stable)
            && clamp.is_none()
            && !(style.ellipsis && clips)
            && !inline.rtl
            && matches!(style.text_align, TextAlign::Start | TextAlign::Left)
            && matches!(
                style.text.keyword("text-align-last"),
                "auto" | "start" | "left"
            )
            && style.text_indent.pct == 0.0
            && inline.atomics.is_empty()
            && inline.oofs.is_empty()
            && inline.boxes.iter().all(|inline_box| {
                inline_box
                    .margin
                    .iter()
                    .chain(&inline_box.inner)
                    .chain(&inline_box.padding)
                    .all(|len| len.pct == 0.0)
            });
        if emit {
            inline.fragments.clear();
            inline.lines.clear();
            inline.starts.clear();
            inline.changed = true;
        }
        let mut arranged = Arranged {
            height: 0.0,
            first: None,
            last: None,
            left: 0.0,
            right: 0.0,
            end: 0.0,
            oof: OofCandidates::new(),
            struts: Struts::new(inline.collapses),
        };
        let count = lines.len();
        let fits = match style.text.text_fit {
            Some(fit) if inline.floats.is_empty() && inline.first.is_none() => {
                self.fit_scales(inline, &lines, fit, width, indent, &atomics)
            }
            _ => Vec::new(),
        };
        let reusable = reusable && fits.is_empty();
        let mut top = 0.0;
        let marked = inline
            .boxes
            .iter()
            .any(|inline_box| inline_box.marks != [0.0; 2])
            || atomics.iter().any(|atomic| atomic.annotation != [0.0; 2]);
        let mut space = style.padding[0].resolve(width) + inline.lead.max(0.0);
        let edges = self.trim_edges(inline, style);
        let mut trim_start = inline.trim[0];
        let mut trimmed_end = 0.0;
        let mut twin = inline.first.take();
        if let Some(twin) = twin.as_deref_mut() {
            twin.fragments.clear();
        }
        for (index, line) in lines.iter().enumerate() {
            let first = match twin.as_deref_mut() {
                Some(twin) if index == 0 => {
                    self.swap_first(inline, twin);
                    Some(twin)
                }
                _ => None,
            };
            let hidden = clamp.is_some_and(|clamp| index >= clamp);
            let truncate = if !emit || hidden {
                Truncate::No
            } else if clamp.is_some_and(|clamp| index + 1 == clamp && index + 1 < count) {
                Truncate::Always
            } else if style.ellipsis && clips {
                Truncate::Overflow
            } else {
                Truncate::No
            };
            let line_indent = indent.at(index == 0, index > 0 && lines[index - 1].hard);
            let fit = fits.get(index).copied().unwrap_or(LineFit::NONE);
            let saved = (fit != LineFit::NONE).then(|| self.scale_boxes(inline, fit));
            self.fit = fit;
            let edge = |value: f32| {
                if fit.total == 1.0 {
                    value
                } else {
                    crate::device::scale_unit(value, fit.total)
                }
            };
            let block = Self::block_at(inline, &atomics, line.start);
            let mut line_top = top + arranged.struts.before(block);
            if trim_start && !hidden {
                let probe = self.place_line(
                    inline,
                    line,
                    index + 1 == count,
                    width,
                    [0.0, width],
                    line_indent,
                    &atomics,
                    line_top,
                    false,
                    hidden,
                    Truncate::No,
                    origin,
                    None,
                    &mut OofCandidates::new(),
                );
                if probe.content {
                    line_top += edge(edges[0]) - probe.baseline;
                    trim_start = false;
                }
            }
            let placed = self.place_line(
                inline,
                line,
                index + 1 == count,
                width,
                [0.0, width],
                line_indent,
                &atomics,
                line_top,
                emit,
                hidden,
                truncate,
                origin,
                (marked || index + 1 == count).then_some(space),
                &mut arranged.oof,
            );
            if let Some(twin) = first {
                if emit && placed.content && !hidden {
                    self.first_line_box(inline, &placed, origin, line_top);
                }
                self.swap_first(inline, twin);
                Self::adopt_first(inline, twin, &self.state.first_lines);
            }
            self.fit = LineFit::NONE;
            if let Some(saved) = saved {
                for (inline_box, metrics) in inline.boxes.iter_mut().zip(saved) {
                    [
                        inline_box.ascent,
                        inline_box.descent,
                        inline_box.leading,
                        inline_box.line_height,
                        inline_box.x_height,
                        inline_box.font_size,
                    ] = metrics.0;
                    inline_box.marks = metrics.1;
                }
            }
            if placed.content && (marked || index + 1 == count) {
                space = placed.space;
                arranged.end = space;
            }
            if placed.content && !hidden {
                if arranged.first.is_none() {
                    arranged.first = Some(line_top + placed.block_baseline());
                }
                arranged.last = Some(line_top + placed.block_baseline());
            }
            arranged.left = arranged.left.min(placed.left);
            arranged.right = arranged.right.max(placed.right);
            if emit && placed.content && !hidden {
                inline.lines.push([
                    origin.0 + placed.left,
                    origin.1 + line_top,
                    placed.right - placed.left,
                    placed.height,
                ]);
                inline.starts.push(line.start.piece);
            }
            if arranged.struts.commit(block, placed.content) {
                top = line_top + placed.height;
            }
            if !hidden {
                arranged.height = top;
            }
            if inline.trim[1] && index + 1 == count && placed.content && !hidden {
                trimmed_end = placed.height - placed.baseline - edge(edges[1]);
            }
        }
        inline.first = twin;
        arranged.height = (arranged.height + arranged.struts.after()).max(0.0) - trimmed_end;
        if marked && space < 0.0 {
            arranged.height -= (-space).min(style.padding[2].resolve(width));
        }
        inline.arranged = reusable.then_some(Cached {
            need: fit.need,
            limit: fit.limit,
            height: arranged.height,
            first: arranged.first,
            last: arranged.last,
            left: arranged.left,
            right: arranged.right,
            origin: emit.then_some(origin),
            end: arranged.end,
        });
        arranged
    }

    fn scale_boxes(&mut self, inline: &mut Inline, fit: LineFit) -> Vec<([f32; 6], [f32; 2])> {
        let mut saved = Vec::with_capacity(inline.boxes.len());
        for index in 0..inline.boxes.len() {
            let style = self.style(inline.boxes[index].element);
            let fixed = style.is_some_and(|style| matches!(style.line_height, LineHeight::Px(_)));
            let normal = style.is_some_and(|style| matches!(style.line_height, LineHeight::Normal));
            let scaled_font = style.filter(|_| fit.font != 1.0).map(|style| {
                let mut scaled = style.clone();
                scaled.font_size *= fit.font;
                let font = self.state.fonts.id(&scaled, self.measurer);
                let metrics = self.state.fonts.metrics(font);
                let normal = matches!(style.line_height, LineHeight::Normal);
                (metrics, line_height(&scaled, metrics.line_height), normal)
            });
            let inline_box = &mut inline.boxes[index];
            saved.push((
                [
                    inline_box.ascent,
                    inline_box.descent,
                    inline_box.leading,
                    inline_box.line_height,
                    inline_box.x_height,
                    inline_box.font_size,
                ],
                inline_box.marks,
            ));
            let scaled = |value: f32| crate::device::scale_unit(value, fit.total);
            let painted = |value: f32| {
                if fit.paint == 1.0 {
                    value
                } else {
                    crate::device::scale_unit(value, fit.paint)
                }
            };
            inline_box.marks = inline_box.marks.map(scaled);
            inline_box.font_size *= fit.font * fit.paint;
            match scaled_font {
                Some((metrics, font_line_height, _)) if index > 0 => {
                    inline_box.ascent = painted(metrics.ascent);
                    inline_box.descent = painted(metrics.descent);
                    inline_box.line_height = if fixed {
                        font_line_height
                    } else {
                        painted(font_line_height)
                    };
                    inline_box.leading = crate::device::floor(
                        (inline_box.line_height - inline_box.ascent - inline_box.descent) / 2.0,
                    );
                    inline_box.x_height = metrics.x_height * fit.paint;
                }
                _ => {
                    let used = (normal && scaled_font.is_none() && fit.total != 1.0).then(|| {
                        let above = inline_box.ascent
                            + crate::device::floor(
                                (inline_box.line_height - inline_box.ascent - inline_box.descent)
                                    / 2.0,
                            );
                        [scaled(above), scaled(inline_box.line_height - above)]
                    });
                    inline_box.ascent = scaled(inline_box.ascent);
                    inline_box.descent = scaled(inline_box.descent);
                    if !fixed {
                        inline_box.line_height = scaled(inline_box.line_height);
                    }
                    inline_box.leading = crate::device::floor(
                        (inline_box.line_height - inline_box.ascent - inline_box.descent) / 2.0,
                    );
                    inline_box.x_height *= fit.total;
                    if let Some([used_above, used_below]) = used {
                        let above = inline_box.above().max(used_above);
                        let below = inline_box.below().max(used_below);
                        inline_box.leading = above - inline_box.ascent;
                        inline_box.line_height = above + below;
                    }
                    if let Some((metrics, _, true)) = scaled_font {
                        let leading = crate::device::floor(
                            (metrics.line_height - metrics.ascent - metrics.descent) / 2.0,
                        );
                        let used_above = painted(metrics.ascent + leading);
                        let used_below = painted(metrics.line_height - metrics.ascent - leading);
                        let above = inline_box.above().max(used_above);
                        let below = inline_box.below().max(used_below);
                        inline_box.leading = above - inline_box.ascent;
                        inline_box.line_height = above + below;
                    }
                }
            }
        }
        saved
    }

    #[allow(clippy::too_many_arguments)]
    fn measure_fit(
        &mut self,
        inline: &mut Inline,
        lines: &[LineSpan],
        index: usize,
        fit: LineFit,
        width: f32,
        indent: Indent,
        atomics: &[Atomic],
    ) -> Placed {
        let line_indent = indent.at(index == 0, index > 0 && lines[index - 1].hard);
        let mut oof = OofCandidates::new();
        self.fit = fit;
        let placed = self.place_line(
            inline,
            &lines[index],
            index + 1 == lines.len(),
            width,
            [0.0, width],
            line_indent,
            atomics,
            0.0,
            false,
            false,
            Truncate::No,
            (0.0, 0.0),
            None,
            &mut oof,
        );
        self.fit = LineFit::NONE;
        placed
    }

    #[allow(clippy::too_many_arguments)]
    fn fit_scales(
        &mut self,
        inline: &mut Inline,
        lines: &[LineSpan],
        fit: crate::typography::TextFit,
        width: f32,
        indent: Indent,
        atomics: &[Atomic],
    ) -> Vec<LineFit> {
        let count = lines.len();
        let mut measured = Vec::with_capacity(count);
        for index in 0..count {
            let line_indent = indent.at(index == 0, index > 0 && lines[index - 1].hard);
            let placed =
                self.measure_fit(inline, lines, index, LineFit::NONE, width, indent, atomics);
            measured.push((
                placed.flexible,
                placed.total,
                line_indent,
                lines[index].hard || index + 1 == count,
                placed.spaced,
            ));
        }
        let epsilon = 2.0;
        let scale_of = |flexible: f32, total: f32| {
            let remaining = width - total;
            (flexible > 0.0 && remaining.abs() >= epsilon && remaining + flexible > 0.0)
                .then(|| (remaining + flexible) / flexible)
        };
        match fit.target {
            crate::typography::FitTarget::Consistent => {
                let overflows = measured
                    .iter()
                    .any(|&(_, total, _, _, _)| width - total <= -epsilon);
                if overflows == fit.grow {
                    return Vec::new();
                }
                let mut minimum: Option<(f32, usize)> = None;
                for (index, &(flexible, total, _, _, _)) in measured.iter().enumerate() {
                    if let Some(scale) = scale_of(flexible, total)
                        && minimum.is_none_or(|(least, _)| scale < least)
                    {
                        minimum = Some((scale, index));
                    }
                }
                let Some((scale, at)) = minimum else {
                    return Vec::new();
                };
                let additional = if measured[at].4 {
                    let font = LineFit {
                        font: scale,
                        paint: 1.0,
                        total: 1.0,
                    };
                    let placed = self.measure_fit(inline, lines, at, font, width, indent, atomics);
                    let remaining = width - placed.total;
                    if remaining.abs() >= epsilon && placed.text > 0.0 {
                        (placed.text + remaining) / placed.text
                    } else {
                        1.0
                    }
                } else {
                    1.0
                };
                let scale = fit.restrict(scale);
                measured
                    .iter()
                    .map(|&(_, _, _, _, spaced)| {
                        if !spaced {
                            return LineFit::scaled(scale);
                        }
                        if additional == 1.0 {
                            return LineFit {
                                font: scale,
                                paint: 1.0,
                                total: scale,
                            };
                        }
                        let paint = restrict_paint(
                            additional,
                            scale > 1.0,
                            fit.limit.map(|limit| limit / scale),
                        );
                        LineFit {
                            font: scale,
                            paint,
                            total: paint,
                        }
                    })
                    .collect()
            }
            target => {
                let mut fits = Vec::with_capacity(count);
                for (index, &(flexible, total, indent_at, last, spaced)) in
                    measured.iter().enumerate()
                {
                    let diff = width - total - indent_at;
                    if diff.abs() < epsilon
                        || (diff > 0.0) != fit.grow
                        || flexible <= 0.0
                        || (last && target == crate::typography::FitTarget::PerLine)
                    {
                        fits.push(LineFit::NONE);
                        continue;
                    }
                    let scale = fit.restrict((width - (total - flexible)) / flexible);
                    if !spaced {
                        fits.push(LineFit::scaled(scale));
                        continue;
                    }
                    let font = LineFit {
                        font: scale,
                        paint: 1.0,
                        total: 1.0,
                    };
                    let placed =
                        self.measure_fit(inline, lines, index, font, width, indent, atomics);
                    let paint = if (width - placed.total - indent_at).abs() >= epsilon
                        && placed.flexible > 0.0
                    {
                        restrict_paint(
                            (width - (placed.total - placed.flexible)) / placed.flexible,
                            scale > 1.0,
                            fit.limit.map(|limit| limit / scale),
                        )
                    } else {
                        1.0
                    };
                    fits.push(LineFit {
                        font: scale,
                        paint,
                        total: scale * paint,
                    });
                }
                fits
            }
        }
    }

    fn trim_edges(&self, inline: &Inline, style: &ComputedStyle) -> [f32; 2] {
        let metrics = self.state.fonts.metrics(inline.boxes[0].font);
        let [over, under] = style.text_box_edge.unwrap_or([0, 0]);
        [
            match over {
                1 => round64(metrics.cap_height),
                2 => round64(metrics.x_height),
                _ => metrics.ascent,
            },
            if under == 1 { 0.0 } else { metrics.descent },
        ]
    }

    fn cleared_letters(
        &self,
        clear: crate::style::Float,
        origin: (f32, f32),
        space: &BlockContext<'_>,
    ) -> f32 {
        if clear == crate::style::Float::None || self.state.initial_letters.is_empty() {
            return f32::NEG_INFINITY;
        }
        let zero = BlockFormattingContext::new()
            .root_block_context()
            .float_mark();
        space
            .floats_placed_since(zero)
            .filter_map(|(id, position)| {
                let &(height, left) = self.state.initial_letters.get(&id)?;
                let side = if left {
                    crate::style::Float::Left
                } else {
                    crate::style::Float::Right
                };
                (clear == crate::style::Float::Both || clear == side)
                    .then_some(position.y + height - origin.1)
            })
            .fold(f32::NEG_INFINITY, f32::max)
    }

    fn arrange_around(
        &mut self,
        inline: &mut Inline,
        width: f32,
        emit: bool,
        origin: (f32, f32),
        space: &mut BlockContext<'_>,
    ) -> Arranged {
        let root = inline.boxes[0].element;
        let style = self.style(root).expect("styled");
        let atomics = self.atomics(inline, AvailableSpace::Definite(width), Some(width), true);
        let indent = Indent::of(style, snap(style.text_indent.resolve(width)));
        let mut after_hard = false;
        if emit {
            inline.fragments.clear();
            inline.lines.clear();
            inline.starts.clear();
            inline.changed = true;
        }
        inline.arranged = None;
        let stop = self.line_stop(inline);
        let mut arranged = Arranged {
            height: 0.0,
            first: None,
            last: None,
            left: 0.0,
            right: 0.0,
            end: 0.0,
            oof: OofCandidates::new(),
            struts: Struts::new(inline.collapses),
        };
        let count = inline.pieces.len();
        let mut pending = vec![true; inline.floats.len()];
        let mut deferred = Vec::new();
        let mut fit = Fit::new();
        let mut scratch = OofCandidates::new();
        let zero = BlockFormattingContext::new()
            .root_block_context()
            .float_mark();
        let mut shapes: (usize, Vec<Exclusion>) = (usize::MAX, Vec::new());
        let guess = inline.boxes[0].line_height;
        let edges = self.trim_edges(inline, style);
        let mut index = 0;
        let mut cut = Cut {
            piece: 0,
            byte: inline.pieces.first().map_or(0, |piece| piece.start),
        };
        let mut top = 0.0f32;
        let marked = inline
            .boxes
            .iter()
            .any(|inline_box| inline_box.marks != [0.0; 2])
            || atomics.iter().any(|atomic| atomic.annotation != [0.0; 2]);
        let mut annotation = style.padding[0].resolve(width) + inline.lead.max(0.0);
        let mut twin = inline.first.take();
        if let Some(twin) = twin.as_deref_mut() {
            twin.fragments.clear();
        }
        if inline.trim[0] && count > 0 {
            if let Some(twin) = twin.as_deref_mut() {
                self.swap_first(inline, twin);
            }
            let lead = indent.at(true, false);
            let skipped = vec![false; inline.floats.len()];
            let (line, _) = self.break_line(
                inline,
                &atomics,
                cut,
                width,
                lead,
                false,
                width,
                &mut Fit::new(),
                &skipped,
                None,
            );
            let probe = self.place_line(
                inline,
                &line,
                line.end.piece as usize >= count,
                width,
                [0.0, width],
                lead,
                &atomics,
                0.0,
                false,
                false,
                Truncate::No,
                origin,
                None,
                &mut OofCandidates::new(),
            );
            if let Some(twin) = twin.as_deref_mut() {
                self.swap_first(inline, twin);
            }
            if probe.content {
                top = edges[0] - probe.baseline;
            }
        }
        loop {
            for float in deferred.drain(..) {
                self.place_float(inline, float, top, width, emit, origin, space);
            }
            if cut.piece as usize >= count {
                break;
            }
            let first = match twin.as_deref_mut() {
                Some(twin) if index == 0 => {
                    self.swap_first(inline, twin);
                    Some(twin)
                }
                _ => None,
            };
            let lead = indent.at(index == 0, after_hard);
            let block = Self::block_at(inline, &atomics, cut);
            let start = top + arranged.struts.before(block);
            let mut min_y = if index == 0 {
                start.max(self.cleared_letters(style.clear.physical(inline.rtl), origin, space))
            } else {
                start
            };
            let mut after = None;
            let mut need = guess;
            let mut tries = 0;
            let mut mid = false;
            let mut shaped_start = false;
            let (line, slot, last) = loop {
                let mut shaped = false;
                let found =
                    space.find_content_slot(min_y + origin.1, need, taffy::Clear::None, after);
                let below = match (after, found.segment_id) {
                    (Some(_), None) => space
                        .cleared_threshold(taffy::Clear::Both)
                        .map_or(found.y, |bottom| bottom.max(found.y))
                        .max(self.cleared_letters(crate::style::Float::Both, (0.0, 0.0), space)),
                    _ => found.y,
                };
                let [mut x, y, mut room] =
                    [found.x - origin.0, below - origin.1, found.width.max(0.0)];
                if found.segment_id.is_some() {
                    let count = space.floats_placed_since(zero).count();
                    if shapes.0 != count {
                        shapes = (count, self.exclusions(space, zero, width));
                    }
                    if shapes.1.iter().any(|exclusion| exclusion.2.is_some()) {
                        let band = [below, below + if mid && !shaped_start { 0.0 } else { need }];
                        let (mut left, mut right) = (origin.0, origin.0 + width);
                        for (is_left, rect, outline) in &shapes.1 {
                            if rect[1] >= band[1] || rect[1] + rect[3] <= band[0] {
                                continue;
                            }
                            shaped |= outline.is_some();
                            let edge = match outline {
                                Some(outline) => outline
                                    .extent(band[0], band[1])
                                    .map(|[low, high]| if *is_left { high } else { low }),
                                None => Some(if *is_left { rect[0] + rect[2] } else { rect[0] }),
                            };
                            match edge {
                                Some(edge) if *is_left => left = left.max(edge),
                                Some(edge) => right = right.min(edge),
                                None => {}
                            }
                        }
                        x = left - origin.0;
                        room = (right - left).max(0.0);
                    }
                }
                if !mid {
                    shaped_start = shaped;
                }
                let forced = stop.filter(|&piece| piece > cut.piece as usize);
                let (line, stop) = self.break_line(
                    inline, &atomics, cut, room, lead, false, width, &mut fit, &pending, forced,
                );
                if let Some((float, before)) = stop {
                    pending[float] = false;
                    let size = self
                        .atomic(
                            inline.floats[float],
                            AvailableSpace::Definite(width),
                            Some(width),
                            false,
                        )
                        .width;
                    if before <= EPSILON || before + size <= room + EPSILON {
                        let adjust = self.place_float(inline, float, y, width, emit, origin, space);
                        min_y = min_y.max(y + adjust);
                        after = None;
                        mid |= before > EPSILON;
                    } else {
                        deferred.push(float);
                    }
                    continue;
                }
                if line.width > room + EPSILON && shaped {
                    min_y = y + 1.0 / crate::device::scale();
                    continue;
                }
                if line.width > room + EPSILON && found.segment_id.is_some() {
                    after = found.segment_id;
                    min_y = y;
                    continue;
                }
                let last = line.end.piece as usize >= count;
                let placed = self.place_line(
                    inline,
                    &line,
                    last,
                    width,
                    [x, room],
                    lead,
                    &atomics,
                    y,
                    false,
                    false,
                    Truncate::No,
                    origin,
                    (marked || last).then_some(annotation),
                    &mut scratch,
                );
                if placed.height > need + EPSILON && tries < 4 {
                    tries += 1;
                    need = placed.height;
                    continue;
                }
                break (line, [x, y, room], last);
            };
            let placed = self.place_line(
                inline,
                &line,
                last,
                width,
                [slot[0], slot[2]],
                lead,
                &atomics,
                slot[1],
                emit,
                false,
                Truncate::No,
                origin,
                (marked || last).then_some(annotation),
                &mut arranged.oof,
            );
            let end = match first {
                Some(twin) => {
                    if emit && placed.content {
                        self.first_line_box(inline, &placed, origin, slot[1]);
                    }
                    self.swap_first(inline, twin);
                    Self::adopt_first(inline, twin, &self.state.first_lines);
                    map_cut(twin, inline, line.end)
                }
                None => line.end,
            };
            if placed.content && (marked || last) {
                annotation = placed.space;
                arranged.end = annotation;
            }
            if placed.content {
                if arranged.first.is_none() {
                    arranged.first = Some(slot[1] + placed.block_baseline());
                }
                arranged.last = Some(slot[1] + placed.block_baseline());
            }
            arranged.left = arranged.left.min(placed.left);
            arranged.right = arranged.right.max(placed.right);
            if emit && placed.content {
                inline.lines.push([
                    origin.0 + placed.left,
                    origin.1 + slot[1],
                    placed.right - placed.left,
                    placed.height,
                ]);
                inline.starts.push(cut.piece);
            }
            if arranged.struts.commit(block, placed.content) {
                top = slot[1] + placed.height;
            }
            arranged.height = top;
            if inline.trim[1] && last && placed.content {
                arranged.height -= placed.height - placed.baseline - edges[1];
            }
            cut = end;
            after_hard = line.hard;
            index += 1;
        }
        inline.first = twin;
        arranged.height = (arranged.height + arranged.struts.after()).max(0.0);
        if marked && annotation < 0.0 {
            arranged.height -= (-annotation).min(style.padding[2].resolve(width));
        }
        arranged
    }

    fn exclusions(
        &mut self,
        space: &BlockContext<'_>,
        zero: taffy::FloatMark,
        basis: f32,
    ) -> Vec<Exclusion> {
        let mut out = Vec::new();
        for (id, position) in space.floats_placed_since(zero) {
            let b = id as usize;
            let Some(node) = self.state.boxes.get(b) else {
                continue;
            };
            let Some(element) = node.element else {
                continue;
            };
            let Some(style) = self.style(element) else {
                continue;
            };
            let rtl = self
                .tree
                .node(element)
                .parent
                .and_then(|parent| self.style(parent))
                .map_or(style.rtl, |parent| parent.rtl);
            let is_left = style.float.physical(rtl) != crate::style::Float::Right;
            let size = node.measured;
            let (margin, padding, border) = self.outer_edges(element, basis);
            let margin = margin.map(snap);
            let outer = [
                position.x,
                position.y,
                size.width + margin[1] + margin[3],
                size.height + margin[0] + margin[2],
            ];
            let shrink = |rect: [f32; 4], by: [f32; 4]| {
                [
                    rect[0] + by[3],
                    rect[1] + by[0],
                    (rect[2] - by[1] - by[3]).max(0.0),
                    (rect[3] - by[0] - by[2]).max(0.0),
                ]
            };
            let border_box = shrink(outer, margin);
            let padding_box = shrink(border_box, border);
            let boxes = super::exclusion::Boxes {
                margin: outer,
                border: border_box,
                padding: padding_box,
                content: shrink(padding_box, padding),
            };
            let rows = match style.shape_outside.as_deref() {
                Some(crate::style::ShapeOutside::Image(image)) => {
                    self.shape_rows(element, image, style, boxes.content)
                }
                _ => None,
            };
            out.push((
                is_left,
                outer,
                super::exclusion::Outline::of(style, &boxes, rows),
            ));
        }
        out
    }

    fn shape_rows(
        &mut self,
        element: NodeId,
        image: &crate::paint::Image,
        style: &ComputedStyle,
        content: [f32; 4],
    ) -> Option<super::exclusion::Raster> {
        let picture = match image {
            crate::paint::Image::Url(url) => {
                let entry = self
                    .state
                    .shape_pictures
                    .entry(url.clone())
                    .or_insert_with(|| {
                        let decoded = url
                            .get(..5)
                            .filter(|scheme| scheme.eq_ignore_ascii_case("data:"))
                            .and_then(|_| crate::canvas::image::data_url(url))
                            .and_then(|data| crate::mask::Picture::decode(&data))
                            .map(Rc::new);
                        (decoded, Vec::new())
                    });
                if !entry.1.contains(&element) {
                    entry.1.push(element);
                }
                Some(entry.0.clone()?)
            }
            _ => None,
        };
        let scale = crate::device::scale();
        let size = picture
            .as_ref()
            .map_or([content[2], content[3]], |picture| picture.natural())
            .map(|side| (side * scale).max(0.0));
        if size[0].round() < 1.0 || size[1].round() < 1.0 {
            return None;
        }
        let key = format!(
            "{}|{}|{}|{}",
            crate::paint::image_css(image, style.color),
            size[0],
            size[1],
            style.shape_image_threshold
        );
        let rows = match self.state.shape_rows.get(&key) {
            Some(rows) => rows.clone(),
            None => {
                let source = match &picture {
                    Some(picture) => super::exclusion::Source::Picture(picture),
                    None => super::exclusion::Source::Image(image),
                };
                let rows = Rc::new(super::exclusion::rows(
                    source,
                    size,
                    style.shape_image_threshold,
                    style.color,
                )?);
                self.state.shape_rows.insert(key, rows.clone());
                rows
            }
        };
        Some(super::exclusion::Raster {
            origin: [content[0], content[1]],
            scale,
            rows,
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn place_float(
        &mut self,
        inline: &Inline,
        float: usize,
        top: f32,
        width: f32,
        emit: bool,
        origin: (f32, f32),
        space: &mut BlockContext<'_>,
    ) -> f32 {
        let child = inline.floats[float];
        let atomic = self.atomic(child, AvailableSpace::Definite(width), Some(width), emit);
        let element = self.state.boxes[child]
            .element
            .unwrap_or(self.state.boxes[child].style_of);
        let Some(style) = self.style(element) else {
            return 0.0;
        };
        let mut height = atomic.height;
        let mut offset = atomic.margin[0];
        let mut adjust = 0.0;
        let mut start = top + origin.1;
        if let Some(letter) = style.initial_letter {
            let zero = BlockFormattingContext::new()
                .root_block_context()
                .float_mark();
            let cleared = space
                .floats_placed_since(zero)
                .filter(|&(id, _)| id != child as u64)
                .filter_map(|(id, position)| {
                    Some(position.y + self.state.initial_letters.get(&id)?.0)
                })
                .fold(start, f32::max);
            adjust = cleared - start;
            start = cleared;
            let fixed = |value: f32| (value * 64.0).trunc() / 64.0;
            let root = &inline.boxes[0];
            let line = root.line_height;
            let sink = letter.sink();
            let baseline = style.border(0) + snap(style.padding[0].resolve(width)) - letter.ink[1];
            let border = atomic.height - atomic.margin[0] - atomic.margin[2];
            offset = fixed(line * letter.size) - baseline - root.below() + atomic.margin[0];
            let below = if letter.size < sink {
                (line * sink - offset).max(border)
            } else {
                adjust += fixed(line * (letter.size - sink));
                border
            };
            height = (offset + below + atomic.margin[2]).max(0.0);
        }
        let rtl = inline.rtl;
        let direction = match style.float.physical(rtl) {
            crate::style::Float::Right => taffy::FloatDirection::Right,
            _ => taffy::FloatDirection::Left,
        };
        let clear = match style.clear.physical(rtl) {
            crate::style::Float::Left => taffy::Clear::Left,
            crate::style::Float::Right => taffy::Clear::Right,
            crate::style::Float::Both => taffy::Clear::Both,
            _ => taffy::Clear::None,
        };
        let bottoms = space.clear_bottoms();
        let position = space.place_floated_box(
            child as u64,
            Size {
                width: atomic.width,
                height,
            },
            start,
            direction,
            clear,
            false,
        );
        if style.initial_letter.is_some() {
            space.set_clear_bottoms(bottoms);
            self.state.initial_letters.insert(
                child as u64,
                (height, direction == taffy::FloatDirection::Left),
            );
        }
        if emit {
            let relative = self.relative_offset(element, width, inline.height);
            let x = position.x + atomic.margin[3] + relative.0;
            let y = position.y + offset + relative.1;
            self.place_child(child, x, y, &atomic, width, float as u32);
        }
        adjust
    }

    fn overhang(&mut self, inline: &Inline, units: &mut [Unit], atomics: &[Atomic]) {
        let neighbor = |units: &[Unit], mut range: Box<dyn Iterator<Item = usize>>| {
            range
                .find(|&position| {
                    !matches!(
                        inline.items[units[position].item as usize].kind,
                        ItemKind::Open | ItemKind::Close
                    )
                })
                .filter(|&position| {
                    inline.items[units[position].item as usize].kind == ItemKind::Text
                        && units[position].end > units[position].start
                })
        };
        for position in 0..units.len() {
            let item = inline.items[units[position].item as usize];
            if item.kind != ItemKind::Atomic {
                continue;
            }
            let Some(atomic) = atomics.get(item.aux as usize) else {
                continue;
            };
            if atomic.overhang == [0.0; 2] {
                continue;
            }
            let size = self
                .style(item.style_of)
                .map_or(0.0, |style| style.font_size);
            let fit: Vec<bool> = units
                .iter()
                .map(|unit| {
                    self.style(inline.items[unit.item as usize].style_of)
                        .is_some_and(|style| style.font_size <= size)
                })
                .collect();
            let fits = |position: usize| fit[position];
            let spaces = self
                .style(item.style_of)
                .is_some_and(|style| style.text.keyword("ruby-overhang") == "spaces");
            let (start, end) = if spaces {
                let space = |ch: char| matches!(ch, ' ' | '\u{a0}' | '\u{3000}');
                let mut room = |backward: bool| {
                    let mut width = 0.0;
                    let mut positions: Box<dyn Iterator<Item = usize>> = if backward {
                        Box::new((0..position).rev())
                    } else {
                        Box::new(position + 1..units.len())
                    };
                    for at in positions.by_ref() {
                        let unit = units[at];
                        let kind = inline.items[unit.item as usize].kind;
                        if matches!(kind, ItemKind::Open | ItemKind::Close) {
                            continue;
                        }
                        if kind != ItemKind::Text || unit.end <= unit.start || !fits(at) {
                            break;
                        }
                        let text = &inline.text[unit.start as usize..unit.end as usize];
                        let kept = if backward {
                            text.trim_end_matches(space).len()
                        } else {
                            text.len() - text.trim_start_matches(space).len()
                        } as u32;
                        let (from, to) = if backward {
                            (unit.start + kept, unit.end)
                        } else {
                            (unit.start, unit.start + kept)
                        };
                        if from == unit.start && to == unit.end {
                            width += unit.width;
                            continue;
                        }
                        if from < to {
                            width += self.text_width(inline, unit.item, from, to);
                        }
                        break;
                    }
                    width
                };
                (
                    atomic.overhang[0].min(room(true)),
                    atomic.overhang[1].min(room(false)),
                )
            } else {
                (
                    neighbor(units, Box::new((0..position).rev()))
                        .filter(|&previous| fits(previous))
                        .map_or(0.0, |previous| {
                            atomic.overhang[0].min(units[previous].width / 2.0)
                        }),
                    neighbor(units, Box::new(position + 1..units.len()))
                        .filter(|&next| fits(next))
                        .map_or(0.0, |next| atomic.overhang[1].min(units[next].width / 2.0)),
                )
            };
            units[position].width -= start + end;
            units[position].pull = start;
        }
    }

    fn ruby_spread(
        &self,
        inline: &Inline,
        units: &mut [Unit],
        space: f32,
        kind: Ruby,
        gaps: &mut Vec<(usize, u32, f32)>,
    ) -> f32 {
        let texts: Vec<usize> = (0..units.len())
            .filter(|&position| {
                !units[position].hang
                    && units[position].end > units[position].start
                    && inline.items[units[position].item as usize].kind == ItemKind::Text
            })
            .collect();
        let (Some(&first), Some(&last)) = (texts.first(), texts.last()) else {
            return 0.0;
        };
        let mut spots: Vec<(usize, u32)> = Vec::new();
        let mut after = true;
        for &position in &texts {
            let (start, end) = (units[position].start, units[position].end);
            for (offset, ch) in inline.text[start as usize..end as usize].char_indices() {
                let at = start + offset as u32;
                let next = at + ch.len_utf8() as u32;
                if matches!(ch, ' ' | '\u{a0}') {
                    spots.push((position, next));
                    after = true;
                } else if ideographic(ch) {
                    if !after {
                        spots.push((position, at));
                    }
                    spots.push((position, next));
                    after = true;
                } else {
                    after = false;
                }
            }
        }
        if after {
            spots.pop();
        }
        let root = self.style(inline.boxes[0].element);
        let align = root.map_or("space-around", |style| style.text.keyword("ruby-align"));
        let size = root.map_or(0.0, |style| style.font_size);
        let count = spots.len() as f32;
        let around = if spots.is_empty() {
            space / 2.0
        } else {
            let mut inset = space / (count + 1.0);
            if kind == Ruby::Text {
                inset = inset.min(2.0 * size);
            }
            inset / 2.0
        };
        let (lead, trail, share) = match align {
            "center" => (space / 2.0, space / 2.0, 0.0),
            "start" if inline.rtl => (space, 0.0, 0.0),
            "start" => (0.0, space, 0.0),
            "space-between" if !spots.is_empty() => (0.0, 0.0, space / count),
            _ if spots.is_empty() => (around, around, 0.0),
            _ => (around, around, (space - 2.0 * around) / count),
        };
        let mut add = |units: &mut [Unit], position: usize, at: u32, gap: f32| {
            if gap > 0.0 {
                units[position].width += gap;
                gaps.push((position, at, gap));
            }
        };
        add(units, first, units[first].start, lead);
        for (position, at) in spots {
            add(units, position, at, share);
        }
        add(units, last, units[last].end, trail);
        around
    }

    #[allow(clippy::too_many_arguments)]
    fn place_line(
        &mut self,
        inline: &mut Inline,
        line: &LineSpan,
        last: bool,
        width: f32,
        slot: [f32; 2],
        indent: f32,
        atomics: &[Atomic],
        top: f32,
        emit: bool,
        hidden: bool,
        truncate: Truncate,
        origin: (f32, f32),
        annotation: Option<f32>,
        oof: &mut OofCandidates,
    ) -> Placed {
        let count = inline.pieces.len();
        let start = line.start.piece as usize;
        let end_piece = line.end.piece as usize;
        let stop = if end_piece < count && line.end.byte > inline.pieces[end_piece].start {
            end_piece + 1
        } else {
            end_piece
        };
        let mut tail = stop;
        while tail > start && inline.is_trailing(tail - 1) {
            tail -= 1;
        }
        let indent = indent - inline.lead(line.start);
        let squeeze = stop
            .checked_sub(1)
            .filter(|_| line.squeeze)
            .map(|k| (inline.pieces[k].end, inline.squeeze(k)));
        let mut units: Vec<Unit> = Vec::new();
        let mut leading = true;
        let mut run = Run::new();
        if indent != 0.0 {
            run.fixed(indent);
        }
        let mut after_tab = false;
        let mut after_lead = false;
        let mut trimmed = None;
        let mut used: Vec<[f32; 2]> = Vec::new();
        for k in start..stop {
            let piece = inline.pieces[k];
            let from = if k == start {
                line.start.byte
            } else {
                piece.start
            };
            let to = if k == end_piece {
                line.end.byte
            } else {
                piece.end
            };
            if from >= to && piece.end > piece.start {
                continue;
            }
            let kind = inline.items[piece.item as usize].kind;
            let hang = k >= tail && piece.flags & SPACE != 0 && piece.flags & HANGS != 0;
            if piece.flags & SPACE != 0 {
                if (leading || hang) && piece.flags & COLLAPSIBLE != 0 {
                    continue;
                }
                leading = false;
            }
            if matches!(kind, ItemKind::Atomic | ItemKind::Break) || piece.flags & WORD != 0 {
                leading = false;
            }
            if kind == ItemKind::Text {
                let is_tab = piece.flags & TAB != 0;
                let width = if is_tab {
                    self.tab_width(inline, piece.item, run.total())
                } else if k + 1 == stop && to == piece.end && (stop < count || squeeze.is_some()) {
                    let mut slice = self.slice_width(inline, k, from, to, atomics, width);
                    if stop < count {
                        trimmed = Some(to);
                        slice -= inline.spacing[k];
                    }
                    slice - squeeze.map_or(0.0, |(_, amount)| amount)
                } else {
                    self.slice_width(inline, k, from, to, atomics, width)
                };
                run.text(key(piece), width);
                let extents = self.used_fonts(inline, piece.item, from, to);
                if extents != [0.0, 0.0] {
                    used.resize(inline.boxes.len(), [f32::NEG_INFINITY, f32::NEG_INFINITY]);
                    let owner = &mut used[usize::from(inline.items[piece.item as usize].owner)];
                    owner[0] = owner[0].max(extents[0]);
                    owner[1] = owner[1].max(extents[1]);
                }
                let count = spaces(&inline.text[from as usize..to as usize]);
                let graphemes = inline.text[from as usize..to as usize]
                    .graphemes(true)
                    .count() as u32;
                let lead = piece.flags & SPACE != 0
                    && self
                        .style(inline.items[piece.item as usize].style_of)
                        .is_some_and(|style| {
                            style.white_space.wrap && !style.white_space.collapses()
                        })
                    && inline.text[..from as usize]
                        .trim_end_matches(' ')
                        .chars()
                        .next_back()
                        .is_none_or(|ch| ch == '\n');
                let separate = is_tab || after_tab || (after_lead && !lead);
                after_tab = is_tab;
                after_lead = lead;
                if let Some(unit) = units.last_mut()
                    && !separate
                    && unit.item == piece.item
                    && unit.level == piece.level
                    && unit.end == from
                    && unit.hang == hang
                {
                    unit.acc += f64::from(width);
                    unit.end = to;
                    unit.spaces += count;
                    unit.graphemes += graphemes;
                    continue;
                }
                units.push(Unit {
                    item: piece.item,
                    start: from,
                    end: to,
                    level: piece.level,
                    width: 0.0,
                    acc: f64::from(width),
                    spaces: count,
                    graphemes,
                    x: 0.0,
                    hang,
                    hyphen: 0.0,
                    pull: 0.0,
                });
            } else {
                after_tab = false;
                after_lead = false;
                run.fixed(self.slice_width(inline, k, from, to, atomics, width));
                let item = inline.items[piece.item as usize];
                let width = if kind == ItemKind::Atomic {
                    atomics
                        .get(item.aux as usize)
                        .map_or(0.0, |atomic| atomic.width)
                } else {
                    0.0
                };
                units.push(Unit {
                    item: piece.item,
                    start: from,
                    end: to,
                    level: piece.level,
                    width,
                    acc: 0.0,
                    spaces: 0,
                    graphemes: 0,
                    x: 0.0,
                    hang: false,
                    hyphen: 0.0,
                    pull: 0.0,
                });
            }
        }
        let fit = self.fit;
        let mut spaced = false;
        let mut flexible = 0.0;
        let mut text = 0.0;
        for unit in &mut units {
            let item = inline.items[unit.item as usize];
            if item.kind != ItemKind::Text {
                continue;
            }
            let unit_spaced = self
                .style(item.style_of)
                .is_some_and(|style| style.letter_spacing != 0.0 || style.word_spacing != 0.0);
            spaced |= unit_spaced;
            let (with, without) = if fit.font != 1.0 || unit_spaced {
                self.fit_widths(inline, unit, fit.font, unit_spaced)
            } else {
                let width = ceil64(unit.acc);
                (width, width)
            };
            unit.width = with;
            if !unit.hang {
                flexible += without;
            }
            if fit.paint != 1.0 {
                unit.width = crate::device::scale_unit(unit.width, fit.paint);
            }
            if !unit.hang {
                text += unit.width;
            }
        }
        if line.hyphen
            && let Some(position) = units.iter().rposition(|unit| {
                inline.items[unit.item as usize].kind == ItemKind::Text && unit.end > unit.start
            })
        {
            let hyphen = self.hyphen_width(inline, units[position].item);
            units[position].hyphen = hyphen;
            units[position].width += hyphen;
        }
        self.overhang(inline, &mut units, atomics);
        let boxes = inline.boxes.len();
        let mut open_on = vec![false; boxes];
        let mut close_on = vec![false; boxes];
        let mut content = false;
        let mut texts = vec![false; boxes];
        for unit in &units {
            let item = inline.items[unit.item as usize];
            let mut b = item.owner;
            while b != 0 && b != NONE {
                let inline_box = &inline.boxes[usize::from(b)];
                if inline_box.clone {
                    open_on[usize::from(b)] = true;
                    close_on[usize::from(b)] = true;
                }
                b = inline_box.parent;
            }
            match item.kind {
                ItemKind::Open => open_on[item.aux as usize] = true,
                ItemKind::Close => close_on[item.aux as usize] = true,
                ItemKind::Text if unit.end > unit.start => {
                    content = true;
                    texts[usize::from(item.owner).min(boxes - 1)] = true;
                }
                ItemKind::Break => {
                    content = true;
                    texts[usize::from(item.owner).min(boxes - 1)] = true;
                }
                ItemKind::Atomic => content = true,
                ItemKind::Text | ItemKind::Oof | ItemKind::Float | ItemKind::Control => {}
            }
        }
        let block = Self::block_at(inline, atomics, line.start).is_some();
        let quirky = self.tree.mode_of(inline.boxes[0].element) != crate::style::Mode::NoQuirks;
        let hanging: f32 = units
            .iter()
            .filter(|unit| unit.hang)
            .map(|unit| unit.width)
            .sum();
        let mut total: f32 = units.iter().map(|unit| unit.width).sum::<f32>() - hanging;
        total += indent;
        for b in 1..boxes {
            let inline_box = &inline.boxes[b];
            if open_on[b] {
                let edge = inline_box.start_edge(width);
                total += edge;
                content |= edge > 0.0;
            }
            if close_on[b] {
                let edge = inline_box.end_edge(width);
                total += edge;
                content |= edge > 0.0;
            }
        }
        let measured_total = total - indent;
        let root_style = self.style(inline.boxes[0].element).expect("styled");
        let rtl = inline.rtl;
        let align = line_align(root_style, last || line.hard);
        let mut expansion = 0.0;
        let mut spread = 0.0;
        let mut ruby_gaps = Vec::new();
        if let Some(kind) = inline.ruby {
            let inset = if total < slot[1] {
                let inset =
                    self.ruby_spread(inline, &mut units, slot[1] - total, kind, &mut ruby_gaps);
                total = slot[1];
                inset
            } else {
                0.0
            };
            if emit {
                inline.inset = inset;
            }
        }
        if align == TextAlign::Justify && total < slot[1] {
            let character = root_style.text.keyword("text-justify") == "inter-character";
            let justified: Vec<usize> = (0..units.len())
                .filter(|&position| {
                    !units[position].hang
                        && inline.items[units[position].item as usize].kind == ItemKind::Text
                })
                .collect();
            let opportunities: u32 = if character {
                justified
                    .iter()
                    .map(|&position| units[position].graphemes)
                    .sum::<u32>()
                    .saturating_sub(1)
            } else {
                justified
                    .iter()
                    .map(|&position| units[position].spaces)
                    .sum()
            };
            if opportunities > 0 {
                let share = (slot[1] - total) / opportunities as f32;
                let last_unit = justified.last().copied();
                for &position in &justified {
                    let unit = &mut units[position];
                    let count = if character {
                        unit.graphemes - u32::from(Some(position) == last_unit)
                    } else {
                        unit.spaces
                    };
                    if count > 0 {
                        unit.width =
                            ceil64(unit.acc + f64::from(share) * f64::from(count)) + unit.hyphen;
                    }
                }
                if character {
                    spread = share;
                } else {
                    expansion = share;
                }
            }
        }
        let paragraph = u8::from(rtl);
        let mut levels: Vec<u8> = units.iter().map(|unit| unit.level).collect();
        for position in (0..units.len()).rev() {
            let kind = inline.items[units[position].item as usize].kind;
            if units[position].hang {
                levels[position] = paragraph;
                continue;
            }
            match kind {
                ItemKind::Text | ItemKind::Atomic => break,
                ItemKind::Open | ItemKind::Close => {}
                ItemKind::Break | ItemKind::Oof | ItemKind::Float | ItemKind::Control => {
                    levels[position] = paragraph;
                }
            }
        }
        let order = if levels.iter().all(|&level| level == 0) {
            (0..units.len()).collect()
        } else {
            reorder(&levels)
        };
        let mut left = vec![f32::INFINITY; boxes];
        let mut right = vec![f32::NEG_INFINITY; boxes];
        let mut left_cut = vec![true; boxes];
        let mut right_cut = vec![true; boxes];
        let mut present = vec![false; boxes];
        present[0] = true;
        let mut x = if rtl { 0.0 } else { indent };
        let mut stack: Vec<u16> = Vec::new();
        let mut path: Vec<u16> = Vec::new();
        let close =
            |b: usize, x: &mut f32, right: &mut [f32], right_cut: &mut [bool], inline: &Inline| {
                let inline_box = &inline.boxes[b];
                let applies = if inline_box.rtl {
                    open_on[b]
                } else {
                    close_on[b]
                };
                if applies && right_cut[b] {
                    *x += snap(inline_box.inner[1].resolve(width));
                    right[b] = right[b].max(*x);
                    *x += snap(inline_box.margin[1].resolve(width));
                    right_cut[b] = false;
                } else {
                    right[b] = right[b].max(*x);
                }
            };
        for &position in &order {
            let item = inline.items[units[position].item as usize];
            path.clear();
            let mut owner = item.owner;
            while owner != 0 && owner != NONE {
                path.push(owner);
                owner = inline.boxes[usize::from(owner)].parent;
            }
            path.reverse();
            let common = stack.iter().zip(&path).take_while(|(a, b)| a == b).count();
            while stack.len() > common {
                let b = usize::from(stack.pop().unwrap_or(0));
                close(b, &mut x, &mut right, &mut right_cut, inline);
            }
            for &b in &path[common..] {
                stack.push(b);
                let b = usize::from(b);
                present[b] = true;
                let inline_box = &inline.boxes[b];
                let applies = if inline_box.rtl {
                    close_on[b]
                } else {
                    open_on[b]
                };
                if applies && left_cut[b] {
                    x += snap(inline_box.margin[0].resolve(width));
                    left[b] = left[b].min(x);
                    x += snap(inline_box.inner[0].resolve(width));
                    left_cut[b] = false;
                } else {
                    left[b] = left[b].min(x);
                }
            }
            units[position].x = x;
            x += units[position].width;
        }
        while let Some(b) = stack.pop() {
            close(usize::from(b), &mut x, &mut right, &mut right_cut, inline);
        }
        let hang_left: f32 = order
            .iter()
            .map(|&position| units[position])
            .take_while(|unit| unit.hang || unit.width == 0.0)
            .filter(|unit| unit.hang)
            .map(|unit| unit.width)
            .sum();
        let visual = x - hanging + if rtl { indent } else { 0.0 };
        let free = slot[1] - visual;
        let align_right = match align {
            TextAlign::Left | TextAlign::WebkitLeft => Some(false),
            TextAlign::Right | TextAlign::WebkitRight => Some(true),
            TextAlign::Center | TextAlign::WebkitCenter => None,
            TextAlign::Start | TextAlign::Justify => Some(rtl),
            TextAlign::End => Some(!rtl),
        };
        let mut offset = match align_right {
            Some(false) => 0.0,
            Some(true) => free,
            None => snap(free / 2.0),
        };
        if free < 0.0 {
            offset = if rtl { free } else { 0.0 };
        }
        offset -= hang_left;
        let mut shifts = vec![0.0f32; boxes];
        let mut groups = vec![0u16; boxes];
        for b in 1..boxes {
            if !present[b] {
                continue;
            }
            let inline_box = &inline.boxes[b];
            let parent = usize::from(inline_box.parent);
            if matches!(inline_box.align, VerticalAlign::Top | VerticalAlign::Bottom) {
                groups[b] = b as u16;
                shifts[b] = 0.0;
            } else {
                groups[b] = groups[parent];
                shifts[b] = shifts[parent]
                    + shift(
                        inline_box.align,
                        &inline.boxes[parent],
                        inline_box.above(),
                        inline_box.below(),
                        inline_box.line_height,
                    );
            }
        }
        let mut atomic_shift: Vec<(u16, f32)> = vec![(0, 0.0); units.len()];
        for (position, unit) in units.iter().enumerate() {
            let item = inline.items[unit.item as usize];
            if item.kind != ItemKind::Atomic {
                continue;
            }
            let Some(atomic) = atomics.get(item.aux as usize) else {
                continue;
            };
            let owner = usize::from(item.owner);
            let align = self
                .style(item.node)
                .map_or(VerticalAlign::Baseline, |style| style.vertical_align);
            atomic_shift[position] = if atomic.block.is_some() {
                (0, 0.0)
            } else if matches!(align, VerticalAlign::Top | VerticalAlign::Bottom) {
                (u16::MAX - 1 - position as u16, 0.0)
            } else {
                (
                    groups[owner],
                    shifts[owner]
                        + shift(
                            align,
                            &inline.boxes[owner],
                            atomic.baseline,
                            atomic.height - atomic.baseline,
                            atomic.height,
                        ),
                )
            };
        }
        let mut bounds: Vec<(f32, f32)> = vec![(f32::INFINITY, f32::NEG_INFINITY); boxes];
        let mut atomic_bounds: Vec<(f32, f32)> = Vec::new();
        let include = |bounds: &mut (f32, f32), low: f32, high: f32| {
            bounds.0 = bounds.0.min(low);
            bounds.1 = bounds.1.max(high);
        };
        if content {
            for b in 0..boxes {
                let inline_box = &inline.boxes[b];
                if present[b]
                    && !block
                    && (!quirky
                        || texts[b]
                        || inline_box.inner[0].resolve(width) > 0.0
                        || inline_box.inner[1].resolve(width) > 0.0)
                {
                    let group = usize::from(groups[b]);
                    let [above, below] = used
                        .get(b)
                        .copied()
                        .unwrap_or([f32::NEG_INFINITY, f32::NEG_INFINITY]);
                    include(
                        &mut bounds[group],
                        shifts[b] - inline_box.above().max(above),
                        shifts[b] + inline_box.below().max(below),
                    );
                }
            }
            for (position, unit) in units.iter().enumerate() {
                let item = inline.items[unit.item as usize];
                if item.kind != ItemKind::Atomic {
                    continue;
                }
                let Some(atomic) = atomics.get(item.aux as usize) else {
                    continue;
                };
                let (group, offset) = atomic_shift[position];
                let low = offset - atomic.baseline;
                let high = low + atomic.height;
                if usize::from(group) < boxes {
                    include(&mut bounds[usize::from(group)], low, high);
                } else {
                    atomic_bounds.push((low, high));
                    let _ = position;
                }
            }
        }
        let (mut line_top, mut line_bottom) = if content && bounds[0].0.is_finite() {
            bounds[0]
        } else {
            (0.0, 0.0)
        };
        if content {
            for b in 1..boxes {
                if groups[b] as usize == b && bounds[b].0.is_finite() {
                    let height = bounds[b].1 - bounds[b].0;
                    if inline.boxes[b].align == VerticalAlign::Top {
                        line_bottom = line_bottom.max(line_top + height);
                    } else {
                        line_top = line_top.min(line_bottom - height);
                    }
                }
            }
            for (position, unit) in units.iter().enumerate() {
                let item = inline.items[unit.item as usize];
                if item.kind != ItemKind::Atomic || usize::from(atomic_shift[position].0) < boxes {
                    continue;
                }
                let Some(atomic) = atomics.get(item.aux as usize) else {
                    continue;
                };
                let top_aligned = self
                    .style(item.node)
                    .is_some_and(|style| style.vertical_align == VerticalAlign::Top);
                if top_aligned {
                    line_bottom = line_bottom.max(line_top + atomic.height);
                } else {
                    line_top = line_top.min(line_bottom - atomic.height);
                }
            }
        }
        let mut space = 0.0;
        if content && let Some(previous) = annotation {
            let (mut over, mut under) = (f32::INFINITY, f32::NEG_INFINITY);
            let mut marked = [false; 2];
            for b in 0..boxes {
                if present[b] && groups[b] == 0 {
                    let inline_box = &inline.boxes[b];
                    over = over.min(shifts[b] - inline_box.ascent - inline_box.marks[0]);
                    under = under.max(shifts[b] + inline_box.descent + inline_box.marks[1]);
                    marked[0] |= inline_box.marks[0] > 0.0;
                    marked[1] |= inline_box.marks[1] > 0.0;
                }
            }
            for (position, unit) in units.iter().enumerate() {
                let item = inline.items[unit.item as usize];
                if item.kind != ItemKind::Atomic || atomic_shift[position].0 != 0 {
                    continue;
                }
                let Some(atomic) = atomics.get(item.aux as usize) else {
                    continue;
                };
                let top = atomic_shift[position].1 - atomic.baseline;
                if atomic.annotation[0] > 0.0 {
                    over = over.min(top - atomic.annotation[0]);
                    marked[0] = true;
                }
                if atomic.annotation[1] > 0.0 {
                    under = under.max(top + atomic.height + atomic.annotation[1]);
                    marked[1] = true;
                }
            }
            if !marked[0] {
                over = over.max(line_top);
            }
            if !marked[1] {
                under = under.min(line_bottom);
            }
            if over.is_finite() {
                let overflow = (line_top - over).max(0.0);
                let room = (over - line_top).max(0.0);
                let mut lift = overflow;
                if previous < 0.0 && room > 0.0 {
                    lift = -room.min(-previous);
                }
                if overflow > 0.0 && previous > 0.0 {
                    lift = (overflow - previous).max(0.0);
                }
                line_top -= lift;
                let overflow = (under - line_bottom).max(0.0);
                line_bottom += overflow;
                space = if overflow > 0.0 {
                    -overflow
                } else {
                    (line_bottom - under).max(0.0)
                };
            }
        }
        let height = line_bottom - line_top;
        let baseline = -line_top;
        let group_base = |group: usize| -> f32 {
            if group == 0 {
                baseline
            } else if inline.boxes[group].align == VerticalAlign::Top {
                -bounds[group].0
            } else {
                height - bounds[group].1
            }
        };
        let base_of = |b: usize| group_base(usize::from(groups[b])) + shifts[b];
        let right_edge = offset + hang_left + visual;
        let flipped = self.is_flipped(inline);
        let line_top = origin.1 + top;
        let flip = |y: f32, size: f32, rise: f32| {
            if flipped {
                2.0 * line_top + height - y - size + 2.0 * rise
            } else {
                y
            }
        };
        if emit {
            let (ox, oy) = (origin.0 + slot[0], origin.1);
            let mut kept: Vec<Option<(u32, f32)>> = units
                .iter()
                .map(|unit| Some((unit.end, unit.width)))
                .collect();
            let mut ellipsis = None;
            if truncate != Truncate::No
                && (truncate == Truncate::Always
                    || right_edge > slot[1] + EPSILON
                    || offset < -EPSILON)
            {
                let font = inline.boxes[0].font;
                let text = match (&root_style.ellipsis_text, truncate) {
                    (Some(text), Truncate::Overflow) => text.clone(),
                    _ => Rc::from("\u{2026}"),
                };
                let measured = self
                    .state
                    .fonts
                    .width(font, &text, root_style, self.measurer);
                let marker = ceil64(f64::from(measured));
                let mut edge: Option<f32> = None;
                let visual_order: Vec<usize> = if rtl {
                    order.iter().rev().copied().collect()
                } else {
                    order.clone()
                };
                let limit = if rtl { marker } else { slot[1] - marker };
                let mut overflowed = false;
                for &position in &visual_order {
                    let unit = units[position];
                    let kind = inline.items[unit.item as usize].kind;
                    if !matches!(kind, ItemKind::Text | ItemKind::Atomic) {
                        continue;
                    }
                    let unit_left = offset + unit.x;
                    let unit_right = unit_left + unit.width;
                    let fits = if rtl {
                        unit_left >= limit - EPSILON
                    } else {
                        unit_right <= limit + EPSILON
                    };
                    if fits && !overflowed {
                        edge = Some(if rtl { unit_left } else { unit_right });
                        continue;
                    }
                    if overflowed || kind == ItemKind::Atomic {
                        kept[position] = None;
                        overflowed = true;
                        continue;
                    }
                    overflowed = true;
                    let room = if rtl {
                        unit_right - limit
                    } else {
                        limit - unit_left
                    };
                    let slice = &inline.text[unit.start as usize..unit.end as usize];
                    let mut taken = None;
                    for (offset_in, grapheme) in slice.grapheme_indices(true) {
                        let end = unit.start + (offset_in + grapheme.len()) as u32;
                        let candidate = ceil64(f64::from(
                            self.text_width(inline, unit.item, unit.start, end),
                        ));
                        if candidate > room + EPSILON && (taken.is_some() || edge.is_some()) {
                            break;
                        }
                        taken = Some((end, candidate));
                        if candidate > room + EPSILON {
                            break;
                        }
                    }
                    match taken {
                        Some((end, kept_width)) => {
                            kept[position] = Some((end, kept_width));
                            edge = Some(if rtl {
                                unit_right - kept_width
                            } else {
                                unit_left + kept_width
                            });
                        }
                        None => kept[position] = None,
                    }
                }
                let at = edge.unwrap_or(if rtl { slot[1] } else { offset.max(0.0) });
                ellipsis = Some((if rtl { at - marker } else { at }, marker, text));
            }
            let root_box = &inline.boxes[0];
            for &position in &order {
                let unit = &units[position];
                let item = inline.items[unit.item as usize];
                let owner = usize::from(item.owner);
                let owner_box = &inline.boxes[owner];
                let dx = snap(owner_box.shift.resolve(width));
                let dy = inline.rise(owner);
                match item.kind {
                    ItemKind::Text => {
                        let unit_rtl = unit.level % 2 == 1;
                        let style = self.style(item.style_of).expect("styled");
                        let orientation = self.state.fonts.orientation(item.aux);
                        let upright = match orientation {
                            crate::text::Orientation::Upright => 3,
                            crate::text::Orientation::Mixed => 4,
                            crate::text::Orientation::Combined => 5,
                            crate::text::Orientation::Sideways => 0,
                        };
                        let combine =
                            (orientation == crate::text::Orientation::Combined).then(|| {
                                let plain = self.state.fonts.id(style, self.measurer);
                                let natural = self.state.fonts.width(
                                    plain,
                                    &inline.text[item.start as usize..item.end as usize],
                                    style,
                                    self.measurer,
                                );
                                let em = style.font_size;
                                let size = if natural > em * 1.1 + EPSILON {
                                    em * 1.1
                                } else {
                                    natural
                                };
                                ((owner_box.ascent + owner_box.descent - size) / 2.0, size)
                            });
                        let y = oy + top + base_of(owner) - owner_box.ascent + dy;
                        let y = flip(y, owner_box.ascent + owner_box.descent, dy);
                        let length = match &self.tree.node(item.node).kind {
                            Kind::Text(raw) => raw.encode_utf16().count() as u32,
                            _ => 0,
                        };
                        let mut push = |end: u32, unit_width: f32, x: f32, hidden: bool| {
                            let inside = |at: u32| {
                                at > unit.start && (at < end || (at == end && end == unit.end))
                            };
                            let mut gaps: Vec<(u32, f32)> = inline
                                .gaps
                                .iter()
                                .filter(|&&(at, _)| inside(at) && Some(at) != trimmed)
                                .map(|&(at, gap)| (at - unit.start, gap))
                                .chain(
                                    squeeze
                                        .filter(|&(at, _)| inside(at) && at == end)
                                        .map(|(at, amount)| (at - unit.start, -amount)),
                                )
                                .chain(
                                    ruby_gaps
                                        .iter()
                                        .filter(|&&(owner, at, _)| {
                                            owner == position && at >= unit.start && at <= end
                                        })
                                        .map(|&(_, at, gap)| (at - unit.start, gap)),
                                )
                                .collect();
                            gaps.sort_by_key(|&(at, _)| at);
                            let gaps: Rc<[(u32, f32)]> = gaps.into();
                            let source = source_of(
                                &inline.text,
                                &inline.source,
                                item,
                                unit.start,
                                end,
                                length,
                            );
                            inline.fragments.push(Fragment {
                                node: item.node,
                                style_of: item.style_of,
                                x: ox + x + dx,
                                y: y + combine.map_or(0.0, |(offset, _)| offset),
                                width: unit_width,
                                height: combine.map_or(
                                    style
                                        .initial_letter
                                        .map_or(owner_box.ascent + owner_box.descent, |letter| {
                                            letter.face
                                        }),
                                    |(_, size)| size,
                                ),
                                paint: Paint::Text {
                                    text: Rc::from(&inline.text[unit.start as usize..end as usize]),
                                    source,
                                    baseline: owner_box.glyph,
                                    rtl: unit_rtl,
                                    word_spacing: style.word_spacing * fit.paint + expansion,
                                    letter_spacing: spread
                                        + style.letter_spacing * (fit.paint - 1.0),
                                    gaps,
                                    opacity: if style.font_blocked
                                        || (style.generated.marker.is_some()
                                            && style.generated.symbol().is_some())
                                    {
                                        0.0
                                    } else {
                                        owner_box.opacity
                                    },
                                    line: [
                                        owner_box.ascent
                                            - base_of(owner)
                                            - combine.map_or(0.0, |(offset, _)| offset),
                                        height,
                                    ],
                                    scale: fit.font * fit.paint,
                                    orientation: upright,
                                },
                                hidden,
                                margin: [0.0; 4],
                                padding: [0.0; 4],
                            });
                        };
                        let whole = Some((unit.end, unit.width));
                        let text_width = unit.width - unit.hyphen;
                        let lead = if unit_rtl { unit.hyphen } else { 0.0 };
                        if kept[position] != whole {
                            push(unit.end, text_width, offset + unit.x + lead, true);
                        }
                        let Some((end, unit_width)) = kept[position] else {
                            continue;
                        };
                        if end <= unit.start {
                            continue;
                        }
                        if kept[position] == whole {
                            push(end, text_width, offset + unit.x + lead, hidden);
                        } else {
                            let shift = if unit_rtl {
                                unit.width - unit_width
                            } else {
                                0.0
                            };
                            push(end, unit_width, offset + unit.x + shift, hidden);
                            continue;
                        }
                        if unit.hyphen > 0.0 {
                            let x = if unit_rtl {
                                unit.x
                            } else {
                                unit.x + text_width
                            };
                            inline.fragments.push(Fragment {
                                node: item.node,
                                style_of: item.style_of,
                                x: ox + offset + x + dx,
                                y,
                                width: unit.hyphen,
                                height: owner_box.ascent + owner_box.descent,
                                paint: Paint::Text {
                                    text: Rc::from(style.text.hyphen()),
                                    source: Rc::from([]),
                                    baseline: owner_box.glyph,
                                    rtl: unit_rtl,
                                    word_spacing: 0.0,
                                    letter_spacing: 0.0,
                                    gaps: Rc::from([]),
                                    opacity: owner_box.opacity,
                                    line: [owner_box.ascent - base_of(owner), height],
                                    scale: fit.font * fit.paint,
                                    orientation: upright,
                                },
                                hidden,
                                margin: [0.0; 4],
                                padding: [0.0; 4],
                            });
                        }
                    }
                    ItemKind::Break if self.tree.element(item.node).is_some() => {
                        inline.fragments.push(Fragment {
                            node: item.node,
                            style_of: item.node,
                            x: ox + offset + unit.x + dx,
                            y: flip(
                                oy + top + base_of(owner) - owner_box.ascent + dy,
                                owner_box.ascent + owner_box.descent,
                                dy,
                            ),
                            width: 0.0,
                            height: owner_box.ascent + owner_box.descent,
                            paint: Paint::Inline { cut: 0 },
                            hidden,
                            margin: [0.0; 4],
                            padding: [0.0; 4],
                        });
                    }
                    ItemKind::Break => {
                        let at = inline.source[item.start as usize];
                        inline.fragments.push(Fragment {
                            node: item.node,
                            style_of: item.style_of,
                            x: ox + offset + unit.x + dx,
                            y: flip(
                                oy + top + base_of(owner) - owner_box.ascent + dy,
                                owner_box.ascent + owner_box.descent,
                                dy,
                            ),
                            width: 0.0,
                            height: owner_box.ascent + owner_box.descent,
                            paint: Paint::Text {
                                text: Rc::from("\n"),
                                source: Rc::from([at, at + 1]),
                                baseline: owner_box.glyph,
                                rtl: false,
                                word_spacing: 0.0,
                                letter_spacing: 0.0,
                                gaps: Rc::from([]),
                                opacity: 0.0,
                                line: [owner_box.ascent - base_of(owner), height],
                                scale: fit.font * fit.paint,
                                orientation: 0,
                            },
                            hidden: true,
                            margin: [0.0; 4],
                            padding: [0.0; 4],
                        });
                    }
                    ItemKind::Atomic => {
                        let Some(atomic) = atomics.get(item.aux as usize) else {
                            continue;
                        };
                        let child = inline.atomics[item.aux as usize];
                        let (group, offset_y) = atomic_shift[position];
                        let group_baseline = if usize::from(group) < boxes {
                            group_base(usize::from(group))
                        } else if self
                            .style(item.node)
                            .is_some_and(|style| style.vertical_align == VerticalAlign::Top)
                        {
                            atomic.baseline
                        } else {
                            height - atomic.height + atomic.baseline
                        };
                        let relative = self.relative_offset(item.node, width, inline.height);
                        let x = ox
                            + offset
                            + unit.x
                            + atomic.block.filter(|_| rtl).map_or(0.0, |block| block.free)
                            - unit.pull
                            + atomic.margin[3]
                            + dx
                            + relative.0;
                        let y = flip(
                            oy + top + group_baseline + offset_y - atomic.baseline + dy,
                            atomic.height,
                            dy,
                        ) + atomic.block.map_or(atomic.margin[0], |_| 0.0)
                            + relative.1;
                        self.place_child(child, x, y, atomic, width, position as u32);
                    }
                    ItemKind::Oof => {
                        let child = inline.oofs[item.aux as usize];
                        let style = self.style(item.node).expect("styled");
                        let (x, y) = if style.inline_level {
                            (ox + offset + unit.x, oy + top)
                        } else {
                            let follows = content
                                && units[..position].iter().any(|unit| {
                                    !matches!(
                                        inline.items[unit.item as usize].kind,
                                        ItemKind::Oof | ItemKind::Float
                                    )
                                });
                            (
                                origin.0 + if rtl { width } else { 0.0 },
                                oy + top + if follows { height } else { 0.0 },
                            )
                        };
                        let position_style = match style.position {
                            Position::Fixed => taffy::Position::Fixed,
                            _ => taffy::Position::Absolute,
                        };
                        oof.push(OofCandidate {
                            node: taffy::NodeId::from(child),
                            order: item.aux,
                            position: position_style,
                            static_position: Point {
                                x: AxisStaticPosition::from_edge(
                                    x,
                                    if rtl {
                                        AxisStaticEdge::End
                                    } else {
                                        AxisStaticEdge::Start
                                    },
                                ),
                                y: AxisStaticPosition::from_edge(y, AxisStaticEdge::Start),
                            },
                        });
                    }
                    ItemKind::Open | ItemKind::Close | ItemKind::Float | ItemKind::Control => {}
                }
            }
            let joins = block && {
                let bottoms: Vec<(NodeId, f32)> = (1..boxes)
                    .filter(|&b| present[b])
                    .map(|b| (inline.boxes[b].element, oy + top + height + inline.rise(b)))
                    .collect();
                extend_blocks(&mut inline.fragments, &bottoms)
            };
            for b in 1..boxes {
                if !present[b] || joins {
                    continue;
                }
                let inline_box = &inline.boxes[b];
                let resolve = |len: Len| snap(len.resolve(width));
                let above = resolve(inline_box.padding[0]) + inline_box.border[0];
                let below = resolve(inline_box.padding[2]) + inline_box.border[2];
                let dx = snap(inline_box.shift.resolve(width));
                let cut = (if left_cut[b] { CUT_LEFT } else { 0 })
                    | (if right_cut[b] { CUT_RIGHT } else { 0 })
                    | (if block && !hidden { BLOCK_LINE } else { 0 });
                let is_empty = !content && atomics.iter().any(|atomic| atomic.block.is_some());
                let left_x = if left[b].is_finite() { left[b] } else { 0.0 };
                let right_x = if right[b].is_finite() {
                    right[b]
                } else {
                    left_x
                };
                inline.fragments.push(Fragment {
                    node: inline_box.element,
                    style_of: inline_box.element,
                    x: ox + offset + left_x + dx,
                    y: if block || is_empty {
                        oy + top + inline.rise(b)
                    } else {
                        flip(
                            oy + top + base_of(b) - inline_box.ascent + inline.rise(b),
                            inline_box.ascent + inline_box.descent,
                            inline.rise(b),
                        ) - above
                    },
                    width: (right_x - left_x).max(0.0),
                    height: if block || is_empty {
                        height
                    } else {
                        inline_box.ascent + inline_box.descent + above + below
                    },
                    paint: Paint::Inline { cut },
                    hidden: hidden || block,
                    margin: [
                        0.0,
                        resolve(inline_box.margin[1]),
                        0.0,
                        resolve(inline_box.margin[0]),
                    ],
                    padding: inline_box.padding.map(resolve),
                });
            }
            if let Some((x, marker, text)) = ellipsis {
                inline.fragments.push(Fragment {
                    node: root_box.element,
                    style_of: root_box.element,
                    x: ox + x,
                    y: flip(
                        oy + top + baseline - root_box.ascent,
                        root_box.ascent + root_box.descent,
                        0.0,
                    ),
                    width: marker,
                    height: root_box.ascent + root_box.descent,
                    paint: Paint::Text {
                        text,
                        source: Rc::from([]),
                        baseline: root_box.glyph,
                        rtl,
                        word_spacing: 0.0,
                        letter_spacing: 0.0,
                        gaps: Rc::from([]),
                        opacity: 1.0,
                        line: [root_box.ascent - baseline, height],
                        scale: fit.font * fit.paint,
                        orientation: 0,
                    },
                    hidden,
                    margin: [0.0; 4],
                    padding: [0.0; 4],
                });
            }
        }
        Placed {
            flexible,
            total: measured_total,
            text,
            spaced,
            height,
            space,
            baseline,
            left: offset + hang_left + slot[0],
            right: right_edge + slot[0],
            content,
            flipped,
        }
    }

    pub(super) fn compute_inline(
        &mut self,
        b: usize,
        inputs: LayoutInput,
        block: Option<&mut BlockContext<'_>>,
    ) -> LayoutOutput {
        let floats = self.state.boxes[b]
            .inline
            .as_ref()
            .is_some_and(|inline| !inline.floats.is_empty());
        match block {
            Some(block) if floats || block.has_floats() => {
                self.lay_out_inline(b, inputs, Some(block))
            }
            None if floats => {
                let mut root = BlockFormattingContext::new();
                let mut context = root.root_block_context();
                self.lay_out_inline(b, inputs, Some(&mut context))
            }
            _ => self.lay_out_inline(b, inputs, None),
        }
    }

    fn lay_out_inline(
        &mut self,
        b: usize,
        inputs: LayoutInput,
        mut space: Option<&mut BlockContext<'_>>,
    ) -> LayoutOutput {
        let Some(mut inline) = self.state.boxes[b].inline.take() else {
            return LayoutOutput::HIDDEN;
        };
        let basis = inputs.parent_size.width.unwrap_or(0.0);
        let lead = self.annotation_lead(b, basis);
        if lead != inline.lead {
            inline.lead = lead;
            inline.arranged = None;
        }
        let trim = match self.trims.last() {
            Some(&(top, trim)) if top == b => trim,
            _ => [false; 2],
        };
        if trim != inline.trim {
            inline.trim = trim;
            inline.arranged = None;
        }
        let style = std::rc::Rc::clone(&self.state.boxes[b].style);
        let element = self.state.boxes[b].element;
        let (padding, mut border) = match element.and_then(|element| self.style(element)) {
            Some(style) => super::edges(style, basis),
            None => ([0.0; 4], [0.0; 4]),
        };
        if let Some((used, _)) = element
            .filter(|_| !self.state.borders.is_empty())
            .and_then(|element| self.state.borders.get(&element))
        {
            border = *used;
        }
        let inset: [f32; 4] = std::array::from_fn(|side| padding[side] + border[side]);
        let horizontal = inset[1] + inset[3];
        let origin = (inset[3], inset[0]);
        let perform = inputs.run_mode == RunMode::PerformLayout;
        inline.settle_height(
            inputs
                .known_dimensions
                .height
                .map(|height| (height - inset[0] - inset[2]).max(0.0)),
        );
        inline.collapses = if collapses_margins(&style) {
            [
                inputs.vertical_margins_are_collapsible.start && inset[0] == 0.0,
                inputs.vertical_margins_are_collapsible.end
                    && inset[2] == 0.0
                    && inputs.known_dimensions.height.is_none()
                    && style
                        .size
                        .height
                        .maybe_resolve(inputs.parent_size.height, super::resolve_calc)
                        .is_none(),
            ]
        } else {
            [false; 2]
        };
        let mut struts = Struts::new(inline.collapses);
        if let Some(space) = space.as_deref_mut() {
            space.apply_content_box_inset(FloatInsets::new(inset[3], inset[1]));
        }
        let keyword = element
            .filter(|_| inputs.sizing_mode == SizingMode::InherentSize)
            .and_then(|element| self.style(element))
            .and_then(|style| style.content_size("width"));
        let bounds = [style.min_size.width, style.max_size.width].map(|bound| {
            (inputs.sizing_mode == SizingMode::InherentSize)
                .then(|| bound.maybe_resolve(inputs.parent_size.width, super::resolve_calc))
                .flatten()
                .map(|bound| match style.box_sizing {
                    taffy::BoxSizing::BorderBox => (bound - horizontal).max(0.0),
                    taffy::BoxSizing::ContentBox => bound,
                })
        });
        let mut performed: Option<(f32, Arranged)> = None;
        let mut output =
            taffy::compute_leaf_layout(inputs, &*style, super::resolve_calc, |known, available| {
                let width = match (known.width, available.width, keyword) {
                    (Some(width), _, _) => (width - horizontal).max(0.0),
                    (None, available, Some(keyword)) => {
                        let (min, max) = self.intrinsic(&mut inline, inputs.parent_size.width);
                        match (keyword, available) {
                            (ContentSize::MinContent, _)
                            | (ContentSize::FitContent, AvailableSpace::MinContent) => min,
                            (ContentSize::FitContent, AvailableSpace::Definite(width)) => {
                                (width - horizontal).min(max).max(min)
                            }
                            _ => max,
                        }
                    }
                    (None, AvailableSpace::Definite(width), None)
                        if perform && inputs.known_dimensions.width.is_some() =>
                    {
                        width.max(0.0)
                    }
                    (None, AvailableSpace::Definite(width), None) => {
                        let (min, max) = self.intrinsic(&mut inline, inputs.parent_size.width);
                        width.min(max).max(min)
                    }
                    (None, AvailableSpace::MinContent, None) => {
                        self.intrinsic(&mut inline, inputs.parent_size.width).0
                    }
                    (None, AvailableSpace::MaxContent, None) => {
                        self.intrinsic(&mut inline, inputs.parent_size.width).1
                    }
                };
                let width = if known.width.is_none() {
                    width.maybe_clamp(bounds[0], bounds[1])
                } else {
                    width
                };
                if !perform && (inputs.axis == RequestedAxis::Horizontal || known.height.is_some())
                {
                    return Size { width, height: 0.0 };
                }
                let (arranged, height) = match space.as_deref_mut() {
                    Some(space) => {
                        let root = space.is_bfc_root();
                        if root {
                            space.set_width(width + horizontal);
                        }
                        let arranged =
                            self.arrange_around(&mut inline, width, perform, origin, space);
                        let height = if root {
                            arranged
                                .height
                                .max(space.floated_content_height_contribution() - inset[0])
                        } else {
                            arranged.height
                        };
                        (arranged, height)
                    }
                    None => {
                        let arranged = self.arrange(&mut inline, width, perform, origin);
                        let height = arranged.height;
                        (arranged, height)
                    }
                };
                struts = arranged.struts;
                if perform {
                    performed = Some((width, arranged));
                }
                Size { width, height }
            });
        if perform {
            let content_width = (output.size.width - horizontal).max(0.0);
            let floating = space.is_some();
            let mut arranged = match (performed, space) {
                (Some((_, arranged)), Some(_)) => arranged,
                (_, Some(space)) => {
                    if space.is_bfc_root() {
                        space.set_width(output.size.width);
                    }
                    self.arrange_around(&mut inline, content_width, true, origin, space)
                }
                (Some((width, arranged)), None) if (width - content_width).abs() < EPSILON => {
                    arranged
                }
                _ => self.arrange(&mut inline, content_width, true, origin),
            };
            struts = arranged.struts;
            let centers = !floating
                && self.state.boxes[b]
                    .element
                    .is_some_and(|element| self.tree.is_button(element));
            let free = output.size.height - inset[0] - inset[2] - arranged.height;
            if centers && free > EPSILON {
                let shift = snap(free / 2.0);
                arranged = self.arrange(
                    &mut inline,
                    content_width,
                    true,
                    (origin.0, origin.1 + shift),
                );
                arranged.first = arranged.first.map(|y| y + shift);
                arranged.last = arranged.last.map(|y| y + shift);
            }
            output.baselines = Baselines {
                first: arranged.first.map(|y| y + inset[0]),
                last: arranged.last.map(|y| y + inset[0]),
            };
            let scrolls =
                style.overflow.x.is_scroll_container() || style.overflow.y.is_scroll_container();
            let reversed = scrolls && style.direction == taffy::Direction::Rtl;
            output.scrollable_overflow_rect = ScrollableOverflow::new(
                taffy::Rect {
                    left: if reversed {
                        arranged.left.min(0.0)
                    } else {
                        0.0
                    },
                    right: padding[3] + arranged.right + if scrolls { padding[1] } else { 0.0 },
                    top: 0.0,
                    bottom: padding[0] + arranged.height + if scrolls { padding[2] } else { 0.0 },
                },
                Point {
                    x: reversed,
                    y: false,
                },
            );
            self.state.boxes[b].lend = if arranged.end > 0.0 && border[2] == 0.0 {
                output.size.height - border[2] - inset[0] - arranged.height + arranged.end
            } else {
                0.0
            };
            output.oof_candidates = arranged.oof;
            output.oof_positioning_area = Some(OofPositioningArea {
                size: Size {
                    width: output.size.width - border[1] - border[3],
                    height: output.size.height - border[0] - border[2],
                },
                offset: Point {
                    x: border[3],
                    y: border[0],
                },
            });
        }
        let is_held_open = style
            .min_size
            .height
            .maybe_resolve(inputs.parent_size.height, super::resolve_calc)
            .is_some_and(|height| height > 0.0 && height >= output.size.height);
        output.top_margin = struts.top();
        if !is_held_open {
            output.bottom_margin = struts.bottom();
        }
        output.margins_can_collapse_through &=
            struts.leading || struts.bottom() == CollapsibleMarginSet::ZERO;
        self.state.boxes[b].style = style;
        if perform {
            let candidates = std::mem::take(&mut output.oof_candidates);
            output.oof_candidates = self.claim_in_inline(b, &inline, candidates);
        }
        self.state.boxes[b].inline = Some(inline);
        output
    }

    fn flows(&self, b: usize) -> bool {
        let style = &self.state.boxes[b].style;
        style.display == taffy::Display::Block
            && style.float == taffy::Float::None
            && style.position != taffy::Position::Absolute
    }

    fn parent_box(&self, b: usize) -> Option<usize> {
        let mut current = self.tree.node(self.state.boxes[b].element?).parent;
        let parent = loop {
            let id = current?;
            if let Some(parent) = self.state.box_of(id) {
                break parent;
            }
            current = self.tree.node(id).parent;
        };
        let holds = |candidate: usize| self.state.boxes[candidate].children.contains(&b);
        let parent = if holds(parent) {
            parent
        } else {
            self.state.boxes[parent]
                .children
                .iter()
                .copied()
                .find(|&child| holds(child))?
        };
        matches!(
            self.state.boxes[parent].style.display,
            taffy::Display::Block | taffy::Display::FlowRoot
        )
        .then_some(parent)
    }

    fn box_edges(&self, b: usize, basis: f32) -> ([f32; 4], [f32; 4], [f32; 4]) {
        match self.state.boxes[b].element {
            Some(element) => self.outer_edges(element, basis),
            None => ([0.0; 4], [0.0; 4], [0.0; 4]),
        }
    }

    fn annotation_lead(&self, b: usize, basis: f32) -> f32 {
        let (margin, _, border) = self.box_edges(b, basis);
        if border[0] != 0.0 || !self.flows(b) {
            return 0.0;
        }
        let (mut positive, mut negative) = (margin[0].max(0.0), margin[0].min(0.0));
        let mut lend = 0.0;
        let mut node = b;
        while let Some(parent) = self.parent_box(node) {
            let children = &self.state.boxes[parent].children;
            let slot = children
                .iter()
                .position(|&child| child == node)
                .unwrap_or(0);
            if let Some(&previous) = children[..slot]
                .iter()
                .rev()
                .find(|&&child| self.flows(child))
            {
                let bottom = self.box_edges(previous, basis).0[2];
                positive = positive.max(bottom);
                negative = negative.min(bottom);
                if node == b {
                    lend = self.lend(previous, basis);
                }
                break;
            }
            let (margin, padding, border) = self.box_edges(parent, basis);
            if padding[0] != 0.0 || border[0] != 0.0 || !self.flows(parent) {
                break;
            }
            positive = positive.max(margin[0]);
            negative = negative.min(margin[0]);
            node = parent;
        }
        positive + negative + lend
    }

    fn lend(&self, b: usize, basis: f32) -> f32 {
        let node = &self.state.boxes[b];
        if matches!(node.content, Content::Inline) {
            return node.lend;
        }
        let Some(&last) = node.children.iter().rev().find(|&&child| self.flows(child)) else {
            return 0.0;
        };
        let inner = self.lend(last, basis);
        let (_, padding, border) = self.box_edges(b, basis);
        if inner > 0.0 && border[2] == 0.0 {
            inner + padding[2]
        } else {
            0.0
        }
    }

    fn claim_in_inline(
        &mut self,
        b: usize,
        inline: &Inline,
        candidates: OofCandidates,
    ) -> OofCandidates {
        let positioned = |inline_box: &InlineBox| {
            self.style(inline_box.element)
                .is_some_and(|style| style.position != Position::Static)
        };
        if candidates.is_empty() || !inline.boxes.iter().skip(1).any(positioned) {
            return candidates;
        }
        let mut groups: Vec<(usize, OofCandidates)> = Vec::new();
        let mut rest = OofCandidates::new();
        for &candidate in candidates.as_slice() {
            let owner = inline
                .items
                .iter()
                .find(|item| item.kind == ItemKind::Oof && item.aux == candidate.order)
                .map_or(0, |item| usize::from(item.owner));
            let mut current = owner;
            while current != 0 && !positioned(&inline.boxes[current]) {
                current = usize::from(inline.boxes[current].parent);
            }
            if current == 0 || candidate.position != taffy::Position::Absolute {
                rest.push(candidate);
                continue;
            }
            match groups.iter_mut().find(|(owner, _)| *owner == current) {
                Some((_, group)) => group.push(candidate),
                None => {
                    let mut group = OofCandidates::new();
                    group.push(candidate);
                    groups.push((current, group));
                }
            }
        }
        let mut claimed = Vec::new();
        for (owner, group) in groups {
            let inline_box = &inline.boxes[owner];
            let mut pieces = inline.fragments.iter().filter(|fragment| {
                fragment.node == inline_box.element
                    && matches!(fragment.paint, Paint::Inline { .. })
            });
            let Some(first) = pieces.next() else {
                for &candidate in group.as_slice() {
                    rest.push(candidate);
                }
                continue;
            };
            let last = pieces.next_back().unwrap_or(first);
            let inner = |fragment: &Fragment| {
                let cut = match fragment.paint {
                    Paint::Inline { cut } => cut,
                    _ => 0,
                };
                let left = if cut & CUT_LEFT == 0 {
                    inline_box.border[3]
                } else {
                    0.0
                };
                let right = if cut & CUT_RIGHT == 0 {
                    inline_box.border[1]
                } else {
                    0.0
                };
                [
                    fragment.x + left,
                    fragment.y + inline_box.border[0],
                    fragment.x + fragment.width - right,
                    fragment.y + fragment.height - inline_box.border[2],
                ]
            };
            let (start, end) = (inner(first), inner(last));
            let (left, right) = if inline_box.rtl {
                (end[0], start[2])
            } else {
                (start[0], end[2])
            };
            let area = OofPositioningArea {
                size: Size {
                    width: (right - left).max(0.0),
                    height: (end[3] - start[1]).max(0.0),
                },
                offset: Point {
                    x: left,
                    y: start[1],
                },
            };
            let direction = if inline_box.rtl {
                taffy::Direction::Rtl
            } else {
                taffy::Direction::Ltr
            };
            let mut result = taffy::compute_oof_layout_for_area(
                self,
                taffy::NodeId::from(b),
                group.as_slice(),
                area,
                direction,
                taffy::ContainingBlockClaims {
                    absolute: true,
                    fixed: false,
                },
            );
            claimed.extend(result.hoisted.iter().map(|&node| usize::from(node)));
            rest.append(&mut result.unclaimed);
        }
        if !claimed.is_empty() || self.state.boxes[b].rare.is_some() {
            self.state.boxes[b].rare_mut().claimed = claimed;
        }
        rest
    }
}

impl Fit {
    fn new() -> Self {
        Self {
            need: 0.0,
            limit: f32::INFINITY,
            exact: true,
            retried: false,
        }
    }
}

impl Atomic {
    pub(super) fn size(&self) -> Size<f32> {
        self.size
    }

    pub(super) fn margins(&self) -> [f32; 4] {
        self.margin
    }
}

fn symbol_advance(style: &ComputedStyle) -> Option<f32> {
    if style.display != Display::Inline || style.generated.marker.is_none() {
        return None;
    }
    style.generated.symbol()?;
    style.width.map(|width| width.resolve(0.0))
}
