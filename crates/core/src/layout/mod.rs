mod anchored;
mod autospace;
mod breaks;
mod columns;
mod exclusion;
mod fieldset;
mod han;
mod hyphenate;
mod inline;
mod limits;
mod phrase;
mod ruby;
mod table;
mod wrap;
pub mod writing;

use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};
use std::rc::Rc;

use taffy::prelude::length;
use taffy::style::{
    AvailableSpace, Dimension, Display as TaffyDisplay, LengthPercentage, LengthPercentageAuto,
    Position as TaffyPosition, Style,
};
use taffy::{
    BlockContext, Cache, CacheTree, CalcHandle, DetailedGridInfo, DetailedLayoutInfo,
    LayoutBlockContainer, LayoutContainingBlock, LayoutFlexboxContainer, LayoutGridContainer,
    LayoutInput, LayoutOutput, LayoutPartialTree, Point, Rect, RunMode, Size, TraversePartialTree,
    TraverseTree,
};

use crate::style::{ComputedStyle, ContentSize, Display, Position, TextAlign};
use crate::text::{Fonts, TextMeasurer};
use crate::tree::{HTML, Kind, NodeId, NodeVec, Pseudo, Tree, is_pseudo};
use crate::values::{Len, Rgba};
use inline::Inline;

pub const CUT_LEFT: u8 = 1;
pub const CUT_RIGHT: u8 = 2;
pub const CUT_TOP: u8 = 4;
pub const CUT_BOTTOM: u8 = 8;
pub const BLOCK_LINE: u8 = 16;

pub fn side_cut(cut: u8, side: usize) -> bool {
    cut & [CUT_TOP, CUT_RIGHT, CUT_BOTTOM, CUT_LEFT][side % 4] != 0
}

pub fn corner_cut(cut: u8, corner: usize) -> bool {
    side_cut(cut, if corner < 2 { 0 } else { 2 })
        || side_cut(cut, if corner == 0 || corner == 3 { 3 } else { 1 })
}
pub const SYNTHETIC: NodeId = 0x8000_0000;

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Frame {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

impl Frame {
    pub fn bounding(self, other: Self) -> Self {
        let empty = |frame: Self| frame.width <= 0.0 || frame.height <= 0.0;
        if empty(self) {
            other
        } else if empty(other) {
            self
        } else {
            self.union(other)
        }
    }

    pub fn union(self, other: Self) -> Self {
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        Self {
            x,
            y,
            width: (self.x + self.width).max(other.x + other.width) - x,
            height: (self.y + self.height).max(other.y + other.height) - y,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Paint {
    Box,
    Inline {
        cut: u8,
    },
    Text {
        text: Rc<str>,
        source: Rc<[u32]>,
        baseline: f32,
        rtl: bool,
        word_spacing: f32,
        letter_spacing: f32,
        gaps: Rc<[(u32, f32)]>,
        opacity: f32,
        line: [f32; 2],
        scale: f32,
        orientation: u8,
    },
}

impl Paint {
    pub fn class(&self) -> u8 {
        match self {
            Self::Box | Self::Inline { .. } => 0,
            Self::Text { .. } => 1,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct RenderNode {
    pub id: NodeId,
    pub node: NodeId,
    pub parent: Option<NodeId>,
    pub frame: Frame,
    pub style_of: NodeId,
    pub margin: [f32; 4],
    pub padding: [f32; 4],
    pub content: [f32; 2],
    pub origin: [f32; 2],
    pub paint: Paint,
    pub hidden: bool,
    pub veiled: bool,
}

impl RenderNode {
    pub fn text(&self) -> Option<&str> {
        match &self.paint {
            Paint::Text { text, .. } => Some(text),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Control {
    TextField,
    TextArea,
    Checkbox,
    Radio,
}

impl Control {
    pub fn of(tree: &Tree, id: NodeId) -> Option<Self> {
        let element = tree.element(id)?;
        match element.tag.as_str() {
            "textarea" => Some(Self::TextArea),
            "input" => match element
                .attr("type")
                .unwrap_or("text")
                .to_ascii_lowercase()
                .as_str()
            {
                "checkbox" => Some(Self::Checkbox),
                "radio" => Some(Self::Radio),
                "hidden" | "button" | "submit" | "reset" | "image" | "file" | "color" | "range"
                | "date" | "datetime-local" | "month" | "week" | "time" => None,
                _ => Some(Self::TextField),
            },
            _ => None,
        }
    }

    pub fn code(self) -> u8 {
        match self {
            Self::TextField => 1,
            Self::TextArea => 2,
            Self::Checkbox => 3,
            Self::Radio => 4,
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
struct Sizing {
    id: NodeId,
    control: Control,
    columns: f32,
    rows: f32,
}

const OVERLAY_SCROLLBAR: f32 = 4.0;
const APPLE_CARET: f32 = 2.0;

fn number_digits(text: &str) -> Option<(usize, usize)> {
    let first = text.chars().next()?;
    if !(first == '-' || first == '.' || first.is_ascii_digit()) || text.ends_with('.') {
        return None;
    }
    if !text.parse::<f64>().is_ok_and(f64::is_finite) {
        return None;
    }
    let (negative, body) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let (mantissa, exponent) = match body.find(['e', 'E']) {
        Some(at) => (&body[..at], body[at + 1..].parse::<i64>().ok()?),
        None => (body, 0),
    };
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    if !(whole.chars().chain(fraction.chars())).all(|c| c.is_ascii_digit())
        || whole.len() + fraction.len() == 0
    {
        return None;
    }
    let digits = format!("{whole}{fraction}");
    let digits = digits.trim_start_matches('0');
    if digits.is_empty() {
        return Some((1, 0));
    }
    let sign = usize::from(negative);
    let exponent = exponent - fraction.len() as i64;
    let count = digits.len() as i64;
    Some(if exponent >= 0 {
        (sign + digits.len(), 0)
    } else if exponent + count > 0 {
        (sign + (exponent + count) as usize, (-exponent) as usize)
    } else {
        (sign + 1, (-exponent) as usize)
    })
}

fn number_columns(element: &crate::tree::Element) -> Option<f32> {
    let step = element.attr("step").unwrap_or("");
    if step.eq_ignore_ascii_case("any") {
        return None;
    }
    let minimum = number_digits(element.attr("min")?)?;
    let maximum = number_digits(element.attr("max")?)?;
    let step = number_digits(step).unwrap_or((1, 0));
    let before = minimum.0.max(maximum.0).max(step.0);
    let after = minimum.1.max(maximum.1).max(step.1);
    Some((before + after + usize::from(after > 0)) as f32)
}

const INVALID_AVERAGE_WIDTH: [&str; 34] = [
    "American Typewriter",
    "Arial Hebrew",
    "Chalkboard",
    "Cochin",
    "Corsiva Hebrew",
    "Courier",
    "Euphemia UCAS",
    "Geneva",
    "Gill Sans",
    "Hei",
    "Helvetica",
    "Hoefler Text",
    "InaiMathi",
    "Kai",
    "Lucida Grande",
    "Marker Felt",
    "Monaco",
    "Mshtakan",
    "New Peninim MT",
    "Osaka",
    "Raanana",
    "STHeiti",
    "Symbol",
    "Times",
    "Apple Braille",
    "Apple LiGothic",
    "Apple LiSung",
    "Apple Symbols",
    "AppleGothic",
    "AppleMyungjo",
    "#GungSeo",
    "#HeadLineA",
    "#PCMyungjo",
    "#PilGi",
];

pub(crate) fn snap(px: f32) -> f32 {
    crate::device::trunc_unit(px)
}

pub(crate) fn used(len: Len, basis: f32) -> f32 {
    if len.expr == 0 && len.px == 0.0 && len.pct != 0.0 {
        taffy::util::percent(basis, len.pct / 100.0)
    } else {
        snap(len.resolve(basis))
    }
}

fn ceil64(value: f64) -> f32 {
    crate::device::ceil_unit(value)
}

fn floor64(value: f32) -> f32 {
    crate::device::floor_unit(value)
}

fn is_mixed(len: Len) -> bool {
    len.expr != 0 || (len.pct != 0.0 && len.px != 0.0)
}

const EXPRESSION: u32 = 0x7fc0_5ca1;

pub(crate) fn calc_handle(len: Len) -> CalcHandle {
    if len.expr != 0 {
        return CalcHandle::from_bits((u64::from(EXPRESSION) << 32) | (u64::from(len.expr) << 3));
    }
    let pct = u64::from(len.pct.to_bits()) << 32;
    let px = u64::from(snap(len.px).to_bits() & !7);
    CalcHandle::from_bits(pct | px)
}

fn map_bounds(matrix: &crate::paint::Matrix, region: Rect<f32>) -> Option<Rect<f32>> {
    let mut mapped = Rect {
        left: f32::INFINITY,
        right: f32::NEG_INFINITY,
        top: f32::INFINITY,
        bottom: f32::NEG_INFINITY,
    };
    for (x, y) in [
        (region.left, region.top),
        (region.right, region.top),
        (region.left, region.bottom),
        (region.right, region.bottom),
    ] {
        let (x, y) = (f64::from(x), f64::from(y));
        let w = matrix[3] * x + matrix[7] * y + matrix[15];
        if w <= 0.0 {
            return None;
        }
        let px = ((matrix[0] * x + matrix[4] * y + matrix[12]) / w) as f32;
        let py = ((matrix[1] * x + matrix[5] * y + matrix[13]) / w) as f32;
        mapped.left = mapped.left.min(px);
        mapped.right = mapped.right.max(px);
        mapped.top = mapped.top.min(py);
        mapped.bottom = mapped.bottom.max(py);
    }
    Some(mapped)
}

fn union(a: Rect<f32>, b: Rect<f32>) -> Rect<f32> {
    Rect {
        left: a.left.min(b.left),
        right: a.right.max(b.right),
        top: a.top.min(b.top),
        bottom: a.bottom.max(b.bottom),
    }
}

pub(crate) fn resolve_calc(handle: CalcHandle, basis: f32) -> f32 {
    let bits = handle.to_bits();
    if (bits >> 32) as u32 == EXPRESSION {
        return snap(
            Len {
                px: 0.0,
                pct: f32::MIN_POSITIVE,
                expr: ((bits as u32) >> 3),
            }
            .resolve(basis),
        );
    }
    let pct = f32::from_bits((bits >> 32) as u32);
    let px = f32::from_bits(bits as u32);
    snap(px + pct / 100.0 * basis)
}

fn lpa(value: Option<Len>) -> LengthPercentageAuto {
    match value {
        None => LengthPercentageAuto::auto(),
        Some(len) if len.expr != 0 && len.fixed().is_some() => {
            LengthPercentageAuto::length(snap(len.fixed().unwrap_or_default()))
        }
        Some(len) if is_mixed(len) => LengthPercentageAuto::calc(calc_handle(len)),
        Some(len) if len.pct != 0.0 => LengthPercentageAuto::percent(len.pct / 100.0),
        Some(len) => LengthPercentageAuto::length(snap(len.px)),
    }
}

pub(crate) fn lp(len: Len) -> LengthPercentage {
    if len.expr != 0
        && let Some(px) = len.fixed()
    {
        LengthPercentage::length(snap(px))
    } else if is_mixed(len) {
        LengthPercentage::calc(calc_handle(len))
    } else if len.pct != 0.0 {
        LengthPercentage::percent(len.pct / 100.0)
    } else {
        LengthPercentage::length(snap(len.px))
    }
}

fn sized(style: &ComputedStyle, name: &str, value: Option<Len>) -> Dimension {
    match style.content_size(name) {
        Some(ContentSize::MinContent) => Dimension::min_content(),
        Some(ContentSize::MaxContent) => Dimension::max_content(),
        Some(ContentSize::FitContent) => Dimension::fit_content(),
        None => dimension(value),
    }
}

fn dimension(value: Option<Len>) -> Dimension {
    match value {
        None => Dimension::auto(),
        Some(len) if len.expr != 0 && len.fixed().is_some() => {
            Dimension::length(snap(len.fixed().unwrap_or_default()))
        }
        Some(len) if is_mixed(len) => Dimension::calc(calc_handle(len)),
        Some(len) if len.pct != 0.0 => Dimension::percent(len.pct / 100.0),
        Some(len) => Dimension::length(snap(len.px)),
    }
}

fn taffy_style(style: &ComputedStyle) -> Style {
    let mut out = box_style(style);
    crate::grid::apply(&style.grid, &mut out);
    out
}

fn box_style(style: &ComputedStyle) -> Style {
    let mut out = flow_style(style);
    match style.display {
        Display::Table | Display::InlineTable => out.item_is_table = true,
        Display::TableCell => {
            let auto: Style = Style::default();
            out.size = auto.size;
            out.min_size = auto.min_size;
            out.max_size = auto.max_size;
            out.margin = auto.margin;
        }
        _ if style.is_legacy_box() => {
            out.flex_direction = match (style.box_orient_vertical, style.box_reverse) {
                (false, false) => taffy::FlexDirection::Row,
                (false, true) => taffy::FlexDirection::RowReverse,
                (true, false) => taffy::FlexDirection::Column,
                (true, true) => taffy::FlexDirection::ColumnReverse,
            };
            out.flex_wrap = taffy::FlexWrap::NoWrap;
            out.justify_content = match style.box_pack {
                1 => taffy::JustifyContent::FLEX_END,
                2 => taffy::JustifyContent::CENTER,
                3 => taffy::JustifyContent::SPACE_BETWEEN,
                _ => taffy::JustifyContent::FLEX_START,
            };
            out.align_items = match style.box_align {
                1 => taffy::AlignItems::FLEX_START,
                2 => taffy::AlignItems::FLEX_END,
                3 => taffy::AlignItems::CENTER,
                4 => taffy::AlignItems::BASELINE,
                _ => taffy::AlignItems::STRETCH,
            };
        }
        _ => {}
    }
    out
}

fn legacy_item(flex: f32, out: &mut Style) {
    let flex = flex.max(0.0);
    out.flex_grow = flex;
    out.flex_shrink = flex;
    out.align_self = None;
    for min in [&mut out.min_size.width, &mut out.min_size.height] {
        if min.is_auto() {
            *min = LengthPercentageAuto::length(0.0);
        }
    }
}

fn flow_style(style: &ComputedStyle) -> Style {
    let contained = crate::container::used_contain(style, false);
    let side = |values: [Option<Len>; 4]| Rect {
        top: lpa(values[0]),
        right: lpa(values[1]),
        bottom: lpa(values[2]),
        left: lpa(values[3]),
    };
    Style {
        display: match style.display {
            Display::None => TaffyDisplay::None,
            Display::Flex | Display::InlineFlex => TaffyDisplay::Flex,
            _ if style.is_legacy_box() => TaffyDisplay::Flex,
            Display::Grid | Display::InlineGrid => TaffyDisplay::Grid,
            Display::InlineBlock
            | Display::WebkitBox
            | Display::Table
            | Display::InlineTable
            | Display::TableCell
            | Display::TableCaption => TaffyDisplay::FlowRoot,
            Display::Block if style.flow_root => TaffyDisplay::FlowRoot,
            _ if style.overflow_x != taffy::Overflow::Visible
                || style.overflow_y != taffy::Overflow::Visible
                || style.multicol.is_container()
                || style.container_type != crate::container::NORMAL
                || contained
                    & (crate::container::CONTAIN_LAYOUT | crate::container::CONTAIN_PAINT)
                    != 0 =>
            {
                TaffyDisplay::FlowRoot
            }
            _ => TaffyDisplay::Block,
        },
        direction: if style.rtl {
            taffy::Direction::Rtl
        } else {
            taffy::Direction::Ltr
        },
        position: match style.position {
            Position::Static => TaffyPosition::Static,
            Position::Relative => TaffyPosition::Relative,
            Position::Absolute => TaffyPosition::Absolute,
            Position::Fixed => TaffyPosition::Fixed,
            Position::Sticky => TaffyPosition::Sticky,
        },
        inset: side(style.inset),
        size: Size {
            width: sized(style, "width", style.width),
            height: sized(style, "height", style.height),
        },
        min_size: Size {
            width: lpa(style.min_width),
            height: lpa(style.min_height),
        },
        max_size: Size {
            width: lpa(style.max_width),
            height: lpa(style.max_height),
        },
        aspect_ratio: style.ratio().filter(|_| !has_definite_size(style)),
        aspect_ratio_content_box: style.aspect_auto,
        margin: side(style.margin),
        padding: Rect {
            top: lp(style.padding[0]),
            right: lp(style.padding[1]),
            bottom: lp(style.padding[2]),
            left: lp(style.padding[3]),
        },
        border: Rect {
            top: length(style.border(0)),
            right: length(style.border(1)),
            bottom: length(style.border(2)),
            left: length(style.border(3)),
        },
        box_sizing: style.box_sizing,
        overflow: Point {
            x: style.overflow_x,
            y: style.overflow_y,
        },
        scrollbar_width: 0.0,
        flex_direction: style.flex_direction,
        flex_wrap: style.flex_wrap,
        flex_grow: style.flex_grow,
        flex_shrink: style.flex_shrink,
        flex_basis: match style.flex_basis {
            Some(basis) if style.flex_basis_percent && basis == Len::ZERO => {
                Dimension::percent(0.0)
            }
            basis => sized(style, "flex-basis", basis),
        },
        justify_content: if style.spelling[crate::style::JUSTIFY_CONTENT].flips(style.rtl) {
            flip_content(style.justify_content)
        } else {
            style.justify_content
        },
        align_items: style.align_items,
        align_self: style.align_self,
        align_content: style.align_content,
        justify_items: if style.spelling[crate::style::JUSTIFY_ITEMS].flips(style.rtl) {
            flip_items(style.justify_items)
        } else {
            style.justify_items
        },
        justify_self: style.justify_self.map(|alignment| {
            if style.spelling[crate::style::JUSTIFY_SELF].flips(style.rtl) {
                flip_items(alignment)
            } else {
                alignment
            }
        }),
        gap: Size {
            width: lp(style.column_gap.unwrap_or(Len::ZERO)),
            height: lp(style.row_gap.unwrap_or(Len::ZERO)),
        },
        contain: [
            (
                crate::container::CONTAIN_LAYOUT,
                taffy::style::Contain::LAYOUT,
            ),
            (
                crate::container::CONTAIN_PAINT,
                taffy::style::Contain::PAINT,
            ),
        ]
        .into_iter()
        .filter(|(bit, _)| contained & bit != 0)
        .fold(taffy::style::Contain::NONE, |all, (_, kind)| {
            all.union(kind)
        }),
        ..Style::default()
    }
}

fn flip_content(alignment: taffy::AlignContent) -> taffy::AlignContent {
    let keyword = if alignment.keyword == taffy::AlignContent::START.keyword {
        taffy::AlignContent::END
    } else {
        taffy::AlignContent::START
    };
    keyword.with_safety(alignment.safety)
}

fn flip_items(alignment: taffy::AlignItems) -> taffy::AlignItems {
    let keyword = if alignment.keyword == taffy::AlignItems::START.keyword {
        taffy::AlignItems::END
    } else {
        taffy::AlignItems::START
    };
    keyword.with_safety(alignment.safety)
}

fn has_definite_size(style: &ComputedStyle) -> bool {
    style.width.is_some() && style.height.is_some_and(|height| height.pct == 0.0)
}

fn edges(style: &ComputedStyle, basis: f32) -> ([f32; 4], [f32; 4]) {
    (
        std::array::from_fn(|side| used(style.padding[side], basis)),
        std::array::from_fn(|side| style.border(side)),
    )
}

#[derive(Clone, Copy, PartialEq)]
enum Content {
    Flow,
    Inline,
    Table,
    Image(Option<f32>),
    Vector(Option<f32>),
    Control(Sizing),
}

#[derive(Clone, Copy, PartialEq)]
enum Part {
    Other,
    Table,
    Caption,
    Section(Display),
    Row,
    Cell,
    Column,
    Group,
    Ruby,
}

impl Part {
    fn of(display: Display) -> Self {
        match display {
            Display::Table | Display::InlineTable => Self::Table,
            Display::TableCaption => Self::Caption,
            Display::TableRowGroup | Display::TableHeaderGroup | Display::TableFooterGroup => {
                Self::Section(display)
            }
            Display::TableRow => Self::Row,
            Display::TableCell => Self::Cell,
            Display::TableColumn => Self::Column,
            Display::TableColumnGroup => Self::Group,
            _ => Self::Other,
        }
    }
}

#[derive(Clone, Copy, Default, PartialEq)]
struct Surroundings {
    mode: writing::Mode,
    rtl: bool,
    legacy: bool,
}

struct BoxNode {
    part: Part,
    element: Option<NodeId>,
    style_of: NodeId,
    style: Rc<Style>,
    children: Vec<usize>,
    content: Content,
    inline: Option<Box<Inline>>,
    natural: Option<(f32, f32)>,
    cache: Cache,
    layout: taffy::Layout,
    baseline: Option<f32>,
    hoisted: Vec<usize>,
    detailed: DetailedLayoutInfo,
    claim: u32,
    holds: bool,
    first: Option<f32>,
    up: usize,
    shown: Option<taffy::Layout>,
    emitted: u32,
    inline_nodes: Vec<NodeId>,
    epoch: u32,
    slot: usize,
    queued: u32,
    hidden: bool,
    floats: bool,
    measured: Size<f32>,
    lend: f32,
    columns: Option<Box<columns::Columns>>,
    item: Option<Box<Style>>,
    laid_in: usize,
    cross: bool,
    disturbed: bool,
    outer: Surroundings,
    rare: Option<Box<Rare>>,
}

struct Rare {
    marker: Option<usize>,
    adopted: Vec<usize>,
    claimed: Vec<usize>,
    own_overflow: Option<taffy::ScrollableOverflow>,
    cell: [f32; 2],
    grown: Vec<[f32; 2]>,
    ruby: [f32; 4],
}

const RARE: Rare = Rare {
    marker: None,
    adopted: Vec::new(),
    claimed: Vec::new(),
    own_overflow: None,
    cell: [0.0; 2],
    grown: Vec::new(),
    ruby: [0.0; 4],
};

static NO_RARE: Rare = RARE;

impl BoxNode {
    fn rare(&self) -> &Rare {
        self.rare.as_deref().unwrap_or(&NO_RARE)
    }

    fn rare_mut(&mut self) -> &mut Rare {
        self.rare.get_or_insert_with(|| Box::new(RARE))
    }

    fn take_adopted(&mut self) -> Vec<usize> {
        self.rare
            .as_mut()
            .map(|rare| std::mem::take(&mut rare.adopted))
            .unwrap_or_default()
    }

    fn set_adopted(&mut self, adopted: Vec<usize>) {
        if !adopted.is_empty() || self.rare.is_some() {
            self.rare_mut().adopted = adopted;
        }
    }

    fn stale(&self) -> bool {
        match self.shown {
            Some(shown) if self.element.is_none() => shown.location != self.layout.location,
            shown => shown != Some(self.layout),
        }
    }

    fn new(element: Option<NodeId>, style_of: NodeId, style: Rc<Style>) -> Self {
        Self {
            part: Part::Other,
            element,
            style_of,
            style,
            children: Vec::new(),
            content: Content::Flow,
            inline: None,
            natural: None,
            cache: Cache::new(),
            layout: taffy::Layout::new(),
            baseline: None,
            hoisted: Vec::new(),
            detailed: DetailedLayoutInfo::None,
            claim: 0,
            holds: false,
            first: None,
            up: usize::MAX,
            shown: None,
            emitted: 0,
            inline_nodes: Vec::new(),
            epoch: 0,
            slot: usize::MAX,
            queued: 0,
            hidden: false,
            floats: false,
            measured: Size::ZERO,
            lend: 0.0,
            columns: None,
            item: None,
            laid_in: usize::MAX,
            cross: false,
            disturbed: false,
            outer: Surroundings::default(),
            rare: None,
        }
    }
}

const RECENT_STYLES: usize = 16;
const DIRTY: u8 = 1;
const DIRTY_DESCENDANTS: u8 = 2;
const VACANT: u32 = u32::MAX;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Stats {
    pub restyled: u32,
    pub built: u32,
    pub laid_out: u32,
    pub measured: u32,
    pub reused: u32,
    pub placed: u32,
    pub full: u32,
    pub accessible: u32,
    pub painted: u32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EdgeShape {
    pub kind: u8,
    pub rect: [f32; 4],
    pub width: f32,
    pub intervals: [f32; 2],
    pub color: Rgba,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EdgePaint {
    pub rect: [f32; 4],
    pub inline: bool,
    pub style: crate::style::BorderStyle,
    pub color: Rgba,
}

impl EdgePaint {
    pub fn shapes(&self, [dx, dy]: [f32; 2], out: &mut Vec<EdgeShape>) {
        let snap = crate::device::snap;
        let [x0, y0, x1, y1] = self.rect;
        let rect = [snap(x0 + dx), snap(y0 + dy), snap(x1 + dx), snap(y1 + dy)];
        if rect[2] > rect[0] && rect[3] > rect[1] {
            table::side_paints(out, rect, self.inline, self.style, self.color);
        }
    }
}

pub fn snap_rect([x, y, width, height]: [f32; 4], [dx, dy]: [f32; 2]) -> [f32; 4] {
    let snap = crate::device::snap;
    let [left, top] = [snap(x + dx), snap(y + dy)];
    [
        left,
        top,
        snap(x + dx + width) - left,
        snap(y + dy + height) - top,
    ]
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct TablePaint {
    pub area: Option<[f32; 4]>,
    pub edges: Vec<EdgePaint>,
    pub holes: Vec<[f32; 4]>,
    pub clips: Vec<[f32; 4]>,
}

impl TablePaint {
    pub fn hash_into(&self, hasher: &mut impl std::hash::Hasher) {
        use std::hash::Hash;
        self.area.map(|area| area.map(f32::to_bits)).hash(hasher);
        self.edges.len().hash(hasher);
        for edge in &self.edges {
            edge.rect.map(f32::to_bits).hash(hasher);
            edge.inline.hash(hasher);
            std::mem::discriminant(&edge.style).hash(hasher);
            let Rgba { r, g, b, a, .. } = edge.color;
            [r, g, b, a].map(f32::to_bits).hash(hasher);
        }
        for rects in [&self.holes, &self.clips] {
            rects.len().hash(hasher);
            for rect in rects {
                rect.map(f32::to_bits).hash(hasher);
            }
        }
    }

    fn slice(&self, dy: f32, height: f32) -> Self {
        let moved = |[x, y, width, h]: [f32; 4]| [x, y + dy, width, h];
        Self {
            area: self.area.and_then(|[x, y, width, h]| {
                let top = (y + dy).max(0.0);
                let bottom = (y + dy + h).min(height);
                (bottom > top).then_some([x, top, width, bottom - top])
            }),
            edges: self
                .edges
                .iter()
                .filter_map(|edge| {
                    let [x0, y0, x1, y1] = edge.rect;
                    let (top, bottom) = ((y0 + dy).max(0.0), (y1 + dy).min(height));
                    (bottom > top).then_some(EdgePaint {
                        rect: [x0, top, x1, bottom],
                        ..*edge
                    })
                })
                .collect(),
            holes: self.holes.iter().copied().map(moved).collect(),
            clips: self.clips.iter().copied().map(moved).collect(),
        }
    }
}

type ShapePicture = (Option<Rc<crate::mask::Picture>>, Vec<NodeId>);

#[derive(Default)]
pub struct LayoutState {
    pub stats: Stats,
    boxes: Vec<BoxNode>,
    default_style: Rc<Style>,
    recent_styles: Vec<Rc<Style>>,
    vacant: Vec<usize>,
    of: NodeVec<u32>,
    root: Option<usize>,
    flags: NodeVec<u8>,
    marked: Vec<NodeId>,
    fonts: Fonts,
    synthetic: HashMap<NodeId, HashMap<(NodeId, u32), NodeId>>,
    next_synthetic: u32,
    pass: u32,
    borders: HashMap<NodeId, ([f32; 4], [Rgba; 4])>,
    tables: HashMap<NodeId, TablePaint>,
    collapsed: HashSet<NodeId>,
    pub surfaces: HashSet<NodeId>,
    pub top_layer: Vec<NodeId>,
    shown_layer: Vec<NodeId>,
    anchor_index: anchored::Index,
    oof_area: Option<(usize, Size<f32>)>,
    pub scrolled: HashMap<NodeId, (f32, f32)>,
    anchored: HashMap<NodeId, anchored::Anchored>,
    implicit_anchors: HashMap<NodeId, NodeId>,
    last_try: HashMap<NodeId, Option<usize>>,
    viewports: HashMap<NodeId, (usize, SurfaceSpec)>,
    performed: Vec<usize>,
    hoisted: Vec<usize>,
    dead: Vec<NodeId>,
    orphans: Vec<usize>,
    rehoisted: Vec<usize>,
    origins: Vec<(u32, Option<(f32, f32)>)>,
    chain: Vec<usize>,
    epoch: u32,
    restructured: bool,
    shape_pictures: HashMap<Rc<str>, ShapePicture>,
    shape_rows: HashMap<String, Rc<Vec<Option<[i32; 2]>>>>,
    fragmented: bool,
    vertical: bool,
    icb: [f32; 2],
    cuts: HashMap<NodeId, u8>,
    initial_letters: HashMap<u64, (f32, bool)>,
    fragment_lines: HashMap<NodeId, Vec<[f32; 4]>>,
    fragment_tables: HashMap<NodeId, TablePaint>,
    pub remembered: HashMap<NodeId, [f32; 2]>,
    pub letters: HashMap<NodeId, u32>,
    pub first_lines: HashMap<NodeId, NodeId>,
    pub first_line_boxes: HashMap<NodeId, NodeId>,
    pub scroll: Hoist,
    pub pages: Option<crate::page::Pages>,
    pub page_scope: Option<NodeId>,
    pub page_box: Option<usize>,
    pub page_count: usize,
    pub page_names: Vec<Option<Rc<str>>>,
    page_runs: Vec<HashMap<usize, columns::Snapshot>>,
    page_hoist: Option<Box<columns::Columns>>,
    line_stop: Option<(NodeId, u32, u32)>,
    paging: bool,
}

#[derive(Default, PartialEq)]
pub struct Hoist {
    pub before: HashMap<NodeId, NodeId>,
    pub after: HashMap<NodeId, Vec<NodeId>>,
    pub markers: HashMap<NodeId, Vec<NodeId>>,
    pub parent: HashMap<NodeId, NodeId>,
}

impl Hoist {
    pub fn is_empty(&self) -> bool {
        self.parent.is_empty()
    }

    pub fn ax_children(&self, tree: &Tree, id: NodeId) -> Vec<NodeId> {
        if self.is_empty() {
            return tree.children(id).collect();
        }
        let mut out = Vec::new();
        for child in tree.children(id) {
            if is_hoisted(tree, child) {
                continue;
            }
            out.extend(self.before.get(&child));
            let after = self.after.get(&child).map_or(&[][..], Vec::as_slice);
            let (buttons, group) = match after.last() {
                Some(&last) if !is_button(tree, last) => (&after[..after.len() - 1], Some(last)),
                _ => (after, None),
            };
            out.extend(buttons);
            out.push(child);
            out.extend(group);
        }
        out.extend(self.markers.get(&id).into_iter().flatten());
        out
    }
}

fn is_button(tree: &Tree, id: NodeId) -> bool {
    tree.element(id)
        .and_then(|element| Pseudo::of_tag(&element.tag))
        .is_some_and(Pseudo::is_button)
}

struct Withheld {
    menu: bool,
    summary: Option<Option<NodeId>>,
}

impl Withheld {
    fn of(tree: &Tree, parent: NodeId) -> Self {
        let element = tree.element(parent);
        Self {
            menu: element.is_some_and(|element| {
                element.is_menu_list() || crate::capability::is_capability(element)
            }),
            summary: element
                .filter(|element| element.tag == "details" && element.attr("open").is_none())
                .map(|_| {
                    tree.element_children(parent).find(|&child| {
                        tree.element(child)
                            .is_some_and(|element| element.tag == "summary")
                    })
                }),
        }
    }

    fn holds(&self, child: NodeId) -> bool {
        !is_pseudo(child)
            && (self.menu || self.summary.is_some_and(|summary| summary != Some(child)))
    }
}

fn is_shown(tree: &Tree, styles: &NodeVec<Option<Rc<ComputedStyle>>>, id: NodeId) -> bool {
    let style = |id: NodeId| styles.get(id).and_then(Option::as_deref);
    if style(id).is_none_or(|style| style.display == Display::None) {
        return false;
    }
    let mut node = id;
    while let Some(parent) = tree.flat_parent(node) {
        if style(parent).is_none_or(|style| style.display == Display::None || style.skipped)
            || Withheld::of(tree, parent).holds(node)
            || tree.is_out_of_context(node)
        {
            return false;
        }
        node = parent;
    }
    node == HTML
}

pub fn is_hoisted(tree: &Tree, id: NodeId) -> bool {
    is_pseudo(id)
        && tree
            .element(id)
            .and_then(|element| Pseudo::of_tag(&element.tag))
            .is_some_and(Pseudo::is_hoisted)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SurfaceSpec {
    pub id: NodeId,
    pub width: f32,
    pub fit: bool,
}

#[derive(Default)]
pub struct Laid {
    pub main: Option<Vec<RenderNode>>,
    pub surfaces: Vec<(NodeId, Vec<RenderNode>)>,
    pub moved: Vec<NodeId>,
    pub shifted: Vec<NodeId>,
    pub resized: Vec<NodeId>,
    pub touched: Vec<NodeId>,
    pub inserted: Vec<NodeId>,
    pub removed: Vec<NodeId>,
    pub reparented: Vec<NodeId>,
    pub spliced: Option<usize>,
}

impl LayoutState {
    fn columns_of(&self, b: usize, run: u32) -> Option<&columns::Columns> {
        if run == columns::HOIST && self.page_box == Some(b) {
            return self.page_hoist.as_deref();
        }
        match self.page_runs.get(run as usize) {
            Some(snapshots) => snapshots
                .get(&b)
                .and_then(|snapshot| snapshot.columns.as_deref()),
            None => self.boxes[b].columns.as_deref(),
        }
    }

    pub fn end_pages(&mut self) {
        self.pages = None;
        self.page_scope = None;
        self.page_box = None;
        self.page_count = 0;
        self.page_names.clear();
        self.page_runs.clear();
        self.page_hoist = None;
        self.line_stop = None;
    }

    pub fn page_name(&self, index: usize) -> Option<&str> {
        self.page_names.get(index).and_then(|name| name.as_deref())
    }

    pub fn page_repeats(&self) -> Vec<NodeId> {
        let Some(root) = self.page_box.filter(|_| self.pages.is_some()) else {
            return Vec::new();
        };
        self.boxes[root]
            .hoisted
            .iter()
            .map(|&b| &self.boxes[b])
            .filter(|node| node.style.position == TaffyPosition::Fixed)
            .filter_map(|node| node.element)
            .collect()
    }

    pub fn cut(&self, id: NodeId) -> u8 {
        if self.cuts.is_empty() {
            return 0;
        }
        self.cuts.get(&id).copied().unwrap_or(0)
    }

    pub fn flow_frame(&self, element: NodeId) -> Option<[f32; 4]> {
        if !self.fragmented {
            return None;
        }
        let mut b = self.box_of(element)?;
        let shown = self.boxes[b].shown?;
        let mut frame = [
            shown.location.x,
            shown.location.y,
            shown.size.width,
            shown.size.height,
        ];
        while let Some(up) = self.boxes.get(self.boxes[b].up) {
            let Some(shown) = up.shown else { break };
            frame[0] += shown.location.x;
            frame[1] += shown.location.y;
            b = self.boxes[b].up;
        }
        Some(frame)
    }

    pub fn line_boxes(&self, element: NodeId) -> &[[f32; 4]] {
        if let Some(lines) = self.fragment_lines.get(&element) {
            return lines;
        }
        self.box_of(element)
            .and_then(|b| self.boxes[b].inline.as_deref())
            .map_or(&[], |inline| &inline.lines)
    }

    pub fn synthetic(&mut self) -> NodeId {
        self.next_synthetic = (self.next_synthetic + 1) & !SYNTHETIC;
        SYNTHETIC | self.next_synthetic
    }

    pub(crate) fn ascent(&mut self, style: &ComputedStyle, measurer: &dyn TextMeasurer) -> f32 {
        let font = self.fonts.id(style, measurer);
        self.fonts.metrics(font).ascent
    }

    pub fn take_stats(&mut self) -> Stats {
        let mut stats = std::mem::take(&mut self.stats);
        stats.reused += std::mem::take(&mut self.fonts.hits);
        stats.measured += std::mem::take(&mut self.fonts.misses);
        stats
    }

    pub fn shape_image(
        &mut self,
        url: &str,
        picture: Option<Rc<crate::mask::Picture>>,
    ) -> Vec<NodeId> {
        let Some(entry) = self.shape_pictures.get_mut(url) else {
            return Vec::new();
        };
        entry.0 = picture;
        self.shape_rows.clear();
        entry.1.clone()
    }

    pub fn wanted_shape_images(&self) -> Vec<Rc<str>> {
        self.shape_pictures
            .iter()
            .filter(|(_, (picture, _))| picture.is_none())
            .map(|(url, _)| url.clone())
            .collect()
    }

    pub fn fonts(&self) -> &Fonts {
        &self.fonts
    }

    pub fn needs_layout(&self) -> bool {
        self.root.is_none() || !self.marked.is_empty()
    }

    pub fn reset(&mut self, keep_fonts: bool) {
        let fonts = if keep_fonts {
            std::mem::take(&mut self.fonts)
        } else {
            Fonts::default()
        };
        let surfaces = std::mem::take(&mut self.surfaces);
        let remembered = std::mem::take(&mut self.remembered);
        let letters = std::mem::take(&mut self.letters);
        let first_lines = std::mem::take(&mut self.first_lines);
        let first_line_boxes = std::mem::take(&mut self.first_line_boxes);
        let scroll = std::mem::take(&mut self.scroll);
        let scrolled = std::mem::take(&mut self.scrolled);
        let top_layer = std::mem::take(&mut self.top_layer);
        let implicit_anchors = std::mem::take(&mut self.implicit_anchors);
        *self = Self {
            stats: self.stats,
            fonts,
            surfaces,
            remembered,
            letters,
            first_lines,
            first_line_boxes,
            scroll,
            scrolled,
            top_layer,
            implicit_anchors,
            restructured: true,
            ..Self::default()
        };
    }

    fn box_of(&self, id: NodeId) -> Option<usize> {
        self.of
            .get(id)
            .copied()
            .filter(|&index| index != VACANT)
            .map(|index| index as usize)
    }

    fn is_shown(&self, id: NodeId) -> bool {
        self.box_of(id).is_some_and(|b| {
            let node = &self.boxes[b];
            node.epoch == self.epoch && node.emitted > 0
        })
    }

    pub fn settle_top_layer(&mut self, tree: &Tree, styles: &NodeVec<Option<Rc<ComputedStyle>>>) {
        let shown: Vec<NodeId> = self
            .top_layer
            .iter()
            .copied()
            .filter(|&open| is_shown(tree, styles, open))
            .collect();
        if shown != self.shown_layer {
            self.shown_layer = shown;
            self.invalidate(tree, HTML);
        }
    }

    pub fn is_withheld(&self, id: NodeId) -> bool {
        self.top_layer.contains(&id) && !self.shown_layer.contains(&id)
    }

    pub fn is_lifted(&self, tree: &Tree, id: NodeId) -> bool {
        !self.top_layer.is_empty()
            && (self.top_layer.contains(&id)
                || is_pseudo(id)
                    && tree
                        .element(id)
                        .is_some_and(|element| element.tag == Pseudo::Backdrop.tag()))
    }

    pub fn away_from_parent(&self) -> impl Iterator<Item = NodeId> + '_ {
        let hoisted = self.scroll.parent.keys();
        self.top_layer.iter().chain(hoisted).copied()
    }

    pub fn ordered_children(&self, tree: &Tree, id: NodeId) -> Vec<NodeId> {
        if self.scroll.is_empty() {
            return tree.children(id).collect();
        }
        let mut out = Vec::new();
        for child in tree.children(id) {
            if is_hoisted(tree, child) {
                continue;
            }
            out.extend(self.scroll.before.get(&child));
            out.push(child);
            out.extend(self.scroll.after.get(&child).into_iter().flatten());
        }
        out.extend(self.scroll.markers.get(&id).into_iter().flatten());
        out
    }

    pub fn layout_parent(&self, tree: &Tree, id: NodeId) -> Option<NodeId> {
        if !self.scroll.is_empty()
            && let Some(&parent) = self.scroll.parent.get(&id)
        {
            return Some(parent);
        }
        tree.get(id).and_then(|node| node.parent)
    }

    pub fn invalidate(&mut self, tree: &Tree, id: NodeId) {
        if self.root.is_none() {
            return;
        }
        let lifted = self.box_of(id).is_none() && self.is_lifted(tree, id);
        let mut current = Some(if lifted { HTML } else { id });
        while let Some(node) = current {
            if self.box_of(node).is_some() || self.surfaces.contains(&node) {
                break;
            }
            current = self.layout_parent(tree, node);
        }
        let Some(root) = current else { return };
        let mut bits = DIRTY;
        let mut current = Some(root);
        while let Some(node) = current {
            self.flags.ensure(tree, 0);
            if self.flags[node] == 0 {
                self.marked.push(node);
            }
            self.flags[node] |= bits;
            bits = DIRTY_DESCENDANTS;
            if self.surfaces.contains(&node) {
                break;
            }
            current = self.layout_parent(tree, node);
        }
    }

    fn flags(&self, id: NodeId) -> u8 {
        self.flags.get(id).copied().unwrap_or(0)
    }

    pub fn table_paint(&self, id: NodeId) -> Option<&TablePaint> {
        if self.tables.is_empty() {
            return None;
        }
        self.fragment_tables
            .get(&id)
            .or_else(|| self.tables.get(&id))
    }

    pub fn has_collapsed(&self) -> bool {
        !self.collapsed.is_empty()
    }

    pub fn is_collapsed(&self, id: NodeId) -> bool {
        self.collapsed.contains(&id)
    }

    pub fn used_border(&self, id: NodeId) -> Option<&([f32; 4], [Rgba; 4])> {
        if self.borders.is_empty() {
            return None;
        }
        self.borders.get(&id)
    }

    pub fn detailed(&self, id: NodeId) -> Option<&DetailedLayoutInfo> {
        Some(&self.boxes[self.box_of(id)?].detailed)
    }

    pub fn column_boxes(&self, id: NodeId) -> &[[f32; 4]] {
        self.box_of(id)
            .and_then(|b| self.boxes[b].columns.as_deref())
            .map_or(&[], |columns| &columns.boxes)
    }

    pub fn grown(&self, id: NodeId) -> &[[f32; 2]] {
        self.box_of(id).map_or(&[], |b| &self.boxes[b].rare().grown)
    }

    fn alloc(&mut self, element: Option<NodeId>, style_of: NodeId) -> usize {
        let node = BoxNode::new(element, style_of, Rc::clone(&self.default_style));
        match self.vacant.pop() {
            Some(index) => {
                self.boxes[index] = node;
                index
            }
            None => {
                self.boxes.push(node);
                self.boxes.len() - 1
            }
        }
    }

    pub fn forget(&mut self, nodes: impl IntoIterator<Item = NodeId>) {
        let start = self.dead.len();
        self.dead.extend(nodes);
        self.forget_anchoring(start);
    }

    pub fn restructure(&mut self) {
        self.restructured = true;
    }

    pub fn is_restructured(&self) -> bool {
        self.restructured
    }

    fn vacate(&mut self, index: usize) {
        let blank = BoxNode::new(None, HTML, Rc::clone(&self.default_style));
        let node = std::mem::replace(&mut self.boxes[index], blank);
        if node.emitted > 0 && node.epoch == self.epoch {
            self.dead.extend(node.element);
            self.dead.extend(node.inline_nodes);
        }
        self.vacant.push(index);
    }
}

pub fn affects_layout(a: &ComputedStyle, b: &ComputedStyle) -> bool {
    a.display != b.display
        || a.generated.list_item != b.generated.list_item
        || a.generated.list_style_inside != b.generated.list_style_inside
        || a.position != b.position
        || a.inline_level != b.inline_level
        || a.font_size != b.font_size
        || a.font_weight != b.font_weight
        || a.language != b.language
        || a.italic != b.italic
        || a.font_family != b.font_family
        || a.line_height != b.line_height
        || a.letter_spacing != b.letter_spacing
        || a.white_space != b.white_space
        || a.text_wrap_style != b.text_wrap_style
        || a.line_break != b.line_break
        || a.text.affects_layout(&b.text)
        || a.text_transform != b.text_transform
        || a.text_align != b.text_align
        || a.appearance != b.appearance
        || a.rtl != b.rtl
        || a.border_collapse != b.border_collapse
        || a.border_spacing != b.border_spacing
        || a.table_fixed != b.table_fixed
        || a.caption_bottom != b.caption_bottom
        || a.unicode_bidi != b.unicode_bidi
        || a.vertical_align != b.vertical_align
        || a.text_indent != b.text_indent
        || a.text_indent_hanging != b.text_indent_hanging
        || a.text_indent_each_line != b.text_indent_each_line
        || a.word_spacing != b.word_spacing
        || a.overflow_wrap != b.overflow_wrap
        || a.word_break != b.word_break
        || a.ellipsis != b.ellipsis
        || a.ellipsis_text != b.ellipsis_text
        || a.baseline_source != b.baseline_source
        || a.line_clamp != b.line_clamp
        || a.box_flex != b.box_flex
        || a.box_orient_vertical != b.box_orient_vertical
        || a.numeric != b.numeric
        || a.font_features != b.font_features
        || (a.display == Display::Inline && a.opacity != b.opacity)
        || a.container_type != b.container_type
        || a.contain != b.contain
        || a.contain_intrinsic != b.contain_intrinsic
        || a.content_visibility != b.content_visibility
        || a.skipped != b.skipped
        || a.shape_outside != b.shape_outside
        || a.shape_margin != b.shape_margin
        || a.shape_image_threshold != b.shape_image_threshold
        || a.multicol != b.multicol
        || a.anchoring != b.anchoring
        || taffy_style(a) != taffy_style(b)
        || holds_fixed(a) != holds_fixed(b)
        || a.svg.writing_mode != b.svg.writing_mode
        || a.svg.text_orientation != b.svg.text_orientation
        || a.svg.text_combine != b.svg.text_combine
}

pub fn holds_fixed(style: &ComputedStyle) -> bool {
    !matches!(
        style.display,
        Display::Inline | Display::Contents | Display::None
    ) && style.paint.holds_fixed()
}

pub fn changes_box(a: &ComputedStyle, b: &ComputedStyle) -> bool {
    a.display != b.display
        || a.position != b.position
        || a.multicol.is_container() != b.multicol.is_container()
        || a.skipped != b.skipped
        || a.svg.writing_mode != b.svg.writing_mode
        || a.order != b.order
        || a.box_ordinal_group != b.box_ordinal_group
}

pub struct Layout<'a> {
    tree: &'a Tree,
    styles: &'a NodeVec<Option<Rc<ComputedStyle>>>,
    state: &'a mut LayoutState,
    measurer: &'a dyn TextMeasurer,
    views: Option<&'a crate::ViewMeasure>,
    profile: crate::style::Profile,
    dropped: Vec<NodeId>,
    fit: inline::LineFit,
    first_line: bool,
    trims: Vec<(usize, [bool; 2])>,
    subgrid: Option<(usize, taffy::SubgridContext)>,
}

fn is_out_of_flow(style: &ComputedStyle) -> bool {
    matches!(style.position, Position::Absolute | Position::Fixed)
}

impl<'a> Layout<'a> {
    pub fn new(
        tree: &'a Tree,
        styles: &'a NodeVec<Option<Rc<ComputedStyle>>>,
        state: &'a mut LayoutState,
        measurer: &'a dyn TextMeasurer,
        views: Option<&'a crate::ViewMeasure>,
        profile: crate::style::Profile,
    ) -> Self {
        Self {
            tree,
            styles,
            state,
            measurer,
            views,
            profile,
            dropped: Vec::new(),
            fit: inline::LineFit::NONE,
            first_line: false,
            trims: Vec::new(),
            subgrid: None,
        }
    }

    fn style(&self, id: NodeId) -> Option<&'a ComputedStyle> {
        self.physical(id)
            .map(|style| style.flow.0.as_deref().unwrap_or(style))
    }

    fn physical(&self, id: NodeId) -> Option<&'a ComputedStyle> {
        let id = if self.first_line {
            self.state.first_lines.get(&id).copied().unwrap_or(id)
        } else {
            id
        };
        self.styles.get(id).and_then(Option::as_deref)
    }

    fn item_style(&self, b: usize) -> &Style {
        let node = &self.state.boxes[b];
        node.item.as_deref().unwrap_or(&node.style)
    }

    fn outer_edges(&self, id: NodeId, basis: f32) -> ([f32; 4], [f32; 4], [f32; 4]) {
        let Some(style) = self.physical(id) else {
            return ([0.0; 4], [0.0; 4], [0.0; 4]);
        };
        let mode = self.outer_mode(id);
        let (padding, border) = edges(style, basis);
        (
            mode.logical(std::array::from_fn(|side| {
                style.margin[side].map_or(0.0, |margin| used(margin, basis))
            })),
            mode.logical(padding),
            mode.logical(border),
        )
    }

    fn outer_mode(&self, id: NodeId) -> writing::Mode {
        let mut parent = self.tree.node(id).parent;
        while let Some(node) = parent {
            match self.physical(node) {
                Some(style) if style.display == Display::Contents => {}
                Some(style) => return writing::Mode::of(style),
                None => break,
            }
            parent = self.tree.node(node).parent;
        }
        writing::Mode::Horizontal
    }

    fn surroundings(&self, id: NodeId) -> Surroundings {
        let parent = self
            .tree
            .node(id)
            .parent
            .and_then(|parent| self.style(parent));
        Surroundings {
            mode: self.outer_mode(id),
            rtl: parent.is_some_and(|parent| parent.rtl),
            legacy: parent.is_some_and(ComputedStyle::is_legacy_box),
        }
    }

    fn mode(&self, id: NodeId) -> writing::Mode {
        self.physical(id)
            .map_or(writing::Mode::Horizontal, writing::Mode::of)
    }

    fn text_box_trim(&self, b: usize) -> [bool; 2] {
        let node = &self.state.boxes[b];
        let own = node
            .element
            .and_then(|id| self.style(id))
            .map_or([false; 2], |style| style.text_box_trim);
        let Some(&(up, inherited)) = self.trims.last() else {
            return own;
        };
        if inherited == [false; 2] {
            return own;
        }
        let mut in_flow = self.state.boxes[up]
            .children
            .iter()
            .copied()
            .filter(|&child| {
                let style = &self.state.boxes[child].style;
                style.float == taffy::Float::None
                    && !matches!(
                        style.position,
                        TaffyPosition::Absolute | TaffyPosition::Fixed
                    )
            });
        let first = in_flow.next();
        let last = in_flow.next_back().or(first);
        let edges = self.style(node.style_of).map_or([0.0; 2], |style| {
            [
                style.border(0) + style.padding[0].px,
                style.border(2) + style.padding[2].px,
            ]
        });
        [
            own[0] || inherited[0] && first == Some(b) && edges[0] == 0.0,
            own[1] || inherited[1] && last == Some(b) && edges[1] == 0.0,
        ]
    }

    fn clear(&mut self, b: usize) {
        let node = &mut self.state.boxes[b];
        node.cache.clear();
        if let Some(inline) = &mut node.inline {
            inline.memo = None;
            inline.arranged = None;
        }
    }

    fn visit(&mut self, id: NodeId) -> Option<usize> {
        let flags = self.state.flags(id);
        if flags & DIRTY == 0
            && let Some(b) = self.state.box_of(id)
            && self.state.boxes[b].outer == self.surroundings(id)
        {
            self.state.boxes[b].claim = self.state.pass;
            if flags & DIRTY_DESCENDANTS != 0 {
                self.refresh(b);
                self.clear(b);
                self.state.boxes[b].floats = self.holds_floats(b);
            }
            return Some(b);
        }
        let b = self.build(id)?;
        self.state.boxes[b].claim = self.state.pass;
        Some(b)
    }

    fn refresh(&mut self, b: usize) -> bool {
        let mut changed = false;
        for index in 0..self.state.boxes[b].children.len() {
            let child = self.state.boxes[b].children[index];
            match self.state.boxes[child].element {
                Some(element) => {
                    if self.state.flags(element) != 0 {
                        self.visit(element);
                        changed = true;
                    }
                }
                None => {
                    if self.refresh(child) {
                        self.clear(child);
                        self.state.boxes[child].floats = self.holds_floats(child);
                        changed = true;
                    }
                }
            }
        }
        changed
    }

    fn release(&mut self, b: usize) {
        if let Some(marker) = self.state.boxes[b]
            .rare
            .as_mut()
            .and_then(|rare| rare.marker.take())
            && let Some(element) = self.state.boxes[marker].element
        {
            self.dropped.push(element);
        }
        for child in std::mem::take(&mut self.state.boxes[b].children) {
            match self.state.boxes[child].element {
                Some(element) => self.dropped.push(element),
                None => {
                    self.release(child);
                    self.state.vacate(child);
                }
            }
        }
    }

    fn free(&mut self, id: NodeId) {
        let Some(b) = self.state.box_of(id) else {
            return;
        };
        if self.state.boxes[b].claim == self.state.pass {
            return;
        }
        self.release(b);
        self.state.vacate(b);
        self.state.of[id] = VACANT;
        self.forget_paint(id);
    }

    fn forget_paint(&mut self, id: NodeId) {
        if !self.state.borders.is_empty() {
            self.state.borders.remove(&id);
        }
        if !self.state.tables.is_empty() {
            self.state.tables.remove(&id);
        }
        if !self.state.collapsed.is_empty() {
            self.state.collapsed.remove(&id);
        }
    }

    fn sizing(&self, id: NodeId) -> Option<Sizing> {
        let control = Control::of(self.tree, id)?;
        let element = self.tree.element(id)?;
        let number = |name: &str, fallback: f32| {
            element
                .attr(name)
                .and_then(|value| value.trim().parse::<f32>().ok())
                .filter(|value| *value > 0.0)
                .unwrap_or(fallback)
        };
        let is_number = control == Control::TextField
            && element
                .attr("type")
                .is_some_and(|kind| kind.eq_ignore_ascii_case("number"));
        let (columns, rows) = match control {
            Control::TextField if is_number => (number_columns(element).unwrap_or(20.0), 1.0),
            Control::TextField => (number("size", 20.0), 1.0),
            Control::TextArea => (number("cols", 20.0), number("rows", 2.0)),
            Control::Checkbox | Control::Radio => (0.0, 0.0),
        };
        Some(Sizing {
            id,
            control,
            columns,
            rows,
        })
    }

    fn build(&mut self, id: NodeId) -> Option<usize> {
        self.state.stats.built += 1;
        let style = self.style(id)?;
        if style.display == Display::None {
            return None;
        }
        let b = match self.state.box_of(id) {
            Some(b) => {
                self.release(b);
                let blank = BoxNode::new(Some(id), id, Rc::clone(&self.state.default_style));
                let old = &mut self.state.boxes[b];
                let adopted = old.take_adopted();
                *old = BoxNode {
                    up: old.up,
                    slot: old.slot,
                    shown: old.shown,
                    emitted: old.emitted,
                    inline_nodes: std::mem::take(&mut old.inline_nodes),
                    epoch: old.epoch,
                    queued: old.queued,
                    ..blank
                };
                old.set_adopted(adopted);
                self.forget_paint(id);
                b
            }
            None => {
                let b = self.state.alloc(Some(id), id);
                self.state.of[id] = b as u32;
                b
            }
        };
        let element = self.tree.element(id);
        let surroundings = self.surroundings(id);
        let mut node_style = taffy_style(style);
        if surroundings.legacy {
            legacy_item(style.box_flex, &mut node_style);
        }
        if style.float != crate::style::Float::None || style.clear != crate::style::Float::None {
            let rtl = surroundings.rtl;
            node_style.float = match style.float.physical(rtl) {
                crate::style::Float::Left => taffy::Float::Left,
                crate::style::Float::Right => taffy::Float::Right,
                _ => taffy::Float::None,
            };
            node_style.clear = match style.clear.physical(rtl) {
                crate::style::Float::Left => taffy::Clear::Left,
                crate::style::Float::Right => taffy::Clear::Right,
                crate::style::Float::Both => taffy::Clear::Both,
                _ => taffy::Clear::None,
            };
        }
        if let Some(input) = element.and_then(crate::tree::Element::labeled_input) {
            self.size_labeled(id, input, style, &mut node_style);
        }
        if let Some(widget) = element.and_then(crate::parts::Widget::of) {
            crate::parts::size(widget, &mut node_style);
        }
        if element.is_some_and(|element| self.fits_content(id, element, style)) {
            node_style.size.width = Dimension::fit_content();
        }
        if element.is_some_and(crate::capability::is_capability) {
            node_style.display = TaffyDisplay::Flex;
            node_style.flex_direction = taffy::FlexDirection::Row;
            node_style.flex_wrap = taffy::FlexWrap::NoWrap;
            node_style.justify_content = taffy::JustifyContent::CENTER;
            node_style.align_items = taffy::AlignItems::CENTER;
        }
        let fallback = element.and_then(|element| crate::parts::fallback(element, style));
        if fallback.is_some() {
            node_style.display = TaffyDisplay::FlowRoot;
        }
        if let Some(element) = element.filter(|element| element.tag == "select" && !element.svg) {
            self.size_select(id, element.is_menu_list(), style, &mut node_style);
        } else if is_pseudo(id)
            && let Some(select) = self.tree.node(id).parent.filter(|&select| {
                self.tree
                    .element(select)
                    .is_some_and(crate::tree::Element::is_menu_list)
            })
            && !self
                .style(select)
                .is_some_and(|select| select.field_sizing_content)
        {
            self.size_menu_label(select, style, &mut node_style);
        }
        if (id == HTML || self.tree.is_document_root(id))
            && node_style.display == TaffyDisplay::Block
        {
            node_style.display = TaffyDisplay::FlowRoot;
        }
        let mut children = Vec::new();
        let mut inline = None;
        let mut natural = None;
        let part = Part::of(style.display);
        let content = if !matches!(part, Part::Other | Part::Cell | Part::Caption) {
            let mut entries = Vec::new();
            self.flatten(id, &mut entries);
            children = match part {
                Part::Table => self.table_boxes(id, entries),
                Part::Section(_) => self.rows_of(id, entries),
                Part::Row => self.cells_of(id, entries),
                Part::Group => {
                    let columns: Vec<NodeId> = entries
                        .into_iter()
                        .filter(|&node| {
                            self.style(node)
                                .is_some_and(|style| style.display == Display::TableColumn)
                        })
                        .collect();
                    columns
                        .into_iter()
                        .filter_map(|node| self.visit(node))
                        .collect()
                }
                _ => Vec::new(),
            };
            if part == Part::Table {
                Content::Table
            } else {
                Content::Flow
            }
        } else if let Some(sizing) = self.sizing(id) {
            node_style.item_is_compressible_replaced = true;
            Content::Control(sizing)
        } else if let Some(element) = element.filter(|element| {
            fallback.is_none()
                && !element.svg
                && matches!(element.tag.as_str(), "img" | "canvas" | "video" | "audio")
                || element.natural.is_some()
                    && (crate::parts::Widget::of(element) == Some(crate::parts::Widget::Image)
                        || crate::Core::is_transition_image(element))
                || crate::tree::shows_generated_image(element) && style.generated.image().is_some()
        }) {
            let intrinsic = element.intrinsic().or_else(|| {
                replaced_natural(element, style)
                    .filter(|&(width, height)| width > 0.0 && height > 0.0)
                    .map(|(width, height)| crate::svg_image::Intrinsic::sized(width, height))
            });
            let vertical = self.mode(id).vertical();
            let ratio = intrinsic
                .and_then(|intrinsic| intrinsic.ratio)
                .map(|ratio| if vertical { 1.0 / ratio } else { ratio });
            node_style.item_is_replaced = true;
            if (style.aspect_ratio.is_none() || style.aspect_auto) && !has_definite_size(style) {
                node_style.aspect_ratio_content_box = true;
                node_style.aspect_ratio = ratio.or_else(|| {
                    style
                        .ratio()
                        .filter(|ratio| ratio.is_finite() && *ratio > 0.0)
                });
            }
            match intrinsic {
                Some(intrinsic) if intrinsic.is_ratio_only() => {
                    if style.width.is_none() && style.height.is_none() {
                        node_style.size.width = Dimension::percent(1.0);
                    }
                    Content::Vector(ratio)
                }
                _ => {
                    natural = Some(intrinsic.map_or((0.0, 0.0), |intrinsic| {
                        let [width, height] = intrinsic.concrete([None, None], [300.0, 150.0]);
                        if vertical {
                            (height, width)
                        } else {
                            (width, height)
                        }
                    }));
                    Content::Image(ratio)
                }
            }
        } else if element.is_some_and(|element| !element.svg && element.tag == "iframe") {
            node_style.item_is_replaced = true;
            if let Some(root) = self.tree.element_children(id).next()
                && let Some(inner) = self.visit(root)
            {
                let viewport = self.state.alloc(None, id);
                let node = &mut self.state.boxes[viewport];
                node.style = Rc::new(Style {
                    display: TaffyDisplay::Block,
                    ..Style::default()
                });
                node.children = vec![inner];
                children.push(viewport);
            }
            Content::Vector(None)
        } else if let Some(element) = element.filter(|element| element.svg && element.tag == "svg")
        {
            let ratio = element
                .attr("viewBox")
                .and_then(crate::svg::view_box)
                .map(|[_, _, width, height]| width / height);
            node_style.item_is_replaced = true;
            if style.aspect_ratio.is_none() && !has_definite_size(style) {
                node_style.aspect_ratio = ratio;
            }
            if ratio.is_some() && style.width.is_none() && style.height.is_none() {
                node_style.size.width = Dimension::percent(1.0);
            }
            let mut objects = Vec::new();
            self.foreign_objects(id, &mut objects);
            children.extend(objects.into_iter().filter_map(|object| self.visit(object)));
            Content::Vector(ratio)
        } else {
            inline = self.contents(id, style, &mut children);
            if inline.is_some() {
                Content::Inline
            } else {
                if children.is_empty() {
                    natural = element
                        .filter(|element| element.attr(crate::NATIVE_VIEW).is_some())
                        .and_then(|element| element.natural_size(style));
                }
                Content::Flow
            }
        };
        let marker = self
            .outside_marker(id)
            .and_then(|marker| self.build_marker(marker));
        let own = self.mode(id);
        let outer = surroundings.mode;
        if own != outer && node_style.display == TaffyDisplay::Block {
            node_style.display = TaffyDisplay::FlowRoot;
        }
        self.state.vertical |= own.vertical();
        let node = &mut self.state.boxes[b];
        node.item = (own != outer).then(|| {
            let mut item = writing::reframe(&node_style, own, outer);
            item.item_is_table |= own.vertical() != outer.vertical();
            Box::new(item)
        });
        node.cross = own.vertical() != outer.vertical();
        node.part = part;
        node.outer = surroundings;
        node.style = match self
            .state
            .recent_styles
            .iter()
            .find(|shared| ***shared == node_style)
        {
            Some(shared) => Rc::clone(shared),
            None => {
                let shared = Rc::new(node_style);
                if self.state.recent_styles.len() == RECENT_STYLES {
                    self.state.recent_styles.remove(0);
                }
                self.state.recent_styles.push(Rc::clone(&shared));
                shared
            }
        };
        node.holds = holds_fixed(style);
        node.children = children;
        node.content = content;
        node.inline = inline;
        node.natural = natural;
        if marker.is_some() || node.rare.is_some() {
            node.rare_mut().marker = marker;
        }
        self.state.boxes[b].floats = self.holds_floats(b);
        Some(b)
    }

    fn holds_floats(&self, b: usize) -> bool {
        let node = &self.state.boxes[b];
        node.inline
            .as_ref()
            .is_some_and(|inline| !inline.floats.is_empty())
            || node.children.iter().any(|&child| {
                let child = &self.state.boxes[child];
                child.style.float != taffy::Float::None
                    || child.floats && child.style.display == TaffyDisplay::Block
            })
    }

    fn foreign_objects(&self, id: NodeId, out: &mut Vec<NodeId>) {
        for child in self.tree.element_children(id) {
            let Some(element) = self.tree.element(child).filter(|element| element.svg) else {
                continue;
            };
            if self
                .style(child)
                .is_none_or(|style| style.display == Display::None)
            {
                continue;
            }
            match element.tag.as_str() {
                "foreignObject" => out.push(child),
                "g" | "a" | "svg" | "switch" => self.foreign_objects(child, out),
                _ => {}
            }
        }
    }

    fn is_paged(&self, b: usize) -> bool {
        self.state.pages.is_some()
            && match self.state.page_scope {
                None => self.state.root == Some(b),
                Some(frame) => {
                    self.state.boxes[b].element.is_none() && self.state.boxes[b].style_of == frame
                }
            }
    }

    fn lay_out_frame(&mut self, b: usize, viewport: usize, size: Size<f32>) {
        let Some(style) = self.state.boxes[b].element.and_then(|id| self.style(id)) else {
            return;
        };
        let left = style.border(3) + style.padding[3].resolve(size.width);
        let top = style.border(0) + style.padding[0].resolve(size.width);
        let known = Size {
            width: (size.width - left - style.border(1) - style.padding[1].resolve(size.width))
                .max(0.0),
            height: (size.height - top - style.border(2) - style.padding[2].resolve(size.width))
                .max(0.0),
        };
        Rc::make_mut(&mut self.state.boxes[viewport].style).size = Size {
            width: length(known.width),
            height: length(known.height),
        };
        self.state.boxes[viewport].cache.clear();
        if let Some(&root) = self.state.boxes[viewport].children.first()
            && let Some(html) = self.state.boxes[root].element
            && self.tree.mode_of(html) == crate::style::Mode::Quirks
        {
            self.apply_quirks(root, known);
        }
        self.state.boxes[viewport].hoisted.clear();
        let [width, height] = match &self.state.pages {
            Some(pages) if self.is_paged(viewport) => pages.at(0, None).content(),
            _ => [known.width, known.height],
        };
        taffy::compute_root_layout(
            self,
            taffy::NodeId::from(viewport),
            Size {
                width: AvailableSpace::Definite(width),
                height: AvailableSpace::Definite(height),
            },
        );
        self.include_root_hoisted(viewport);
        let node = &mut self.state.boxes[viewport];
        node.layout.location = Point { x: left, y: top };
        node.layout.size = known;
    }

    fn apply_quirks(&mut self, root: usize, viewport: Size<f32>) {
        let mut stack = vec![root];
        let mut order = Vec::new();
        let mut parents = rustc_hash::FxHashMap::default();
        while let Some(b) = stack.pop() {
            order.push(b);
            for &child in self.state.boxes[b].children.iter().rev() {
                parents.insert(child, b);
                stack.push(child);
            }
        }
        let mut changed = Vec::new();
        for &b in &order {
            let Some(style) = self.element_style(b) else {
                continue;
            };
            if style.quirky_margins == [false; 2] {
                continue;
            }
            let top = if style.quirky_margins[0] && self.adjoins_quirky(b, false, &parents) {
                LengthPercentageAuto::length(0.0)
            } else {
                lpa(style.margin[0])
            };
            let bottom = if style.quirky_margins[1] && self.adjoins_quirky(b, true, &parents) {
                LengthPercentageAuto::length(0.0)
            } else {
                lpa(style.margin[2])
            };
            let margin = &mut Rc::make_mut(&mut self.state.boxes[b].style).margin;
            if margin.top != top || margin.bottom != bottom {
                margin.top = top;
                margin.bottom = bottom;
                changed.push(b);
            }
        }
        let html_height =
            self.fill_quirk(root, viewport.height, viewport.width, false, &mut changed);
        let body = self.state.boxes[root]
            .children
            .iter()
            .copied()
            .find(|&child| {
                self.state.boxes[child]
                    .element
                    .and_then(|id| self.tree.element(id))
                    .is_some_and(|element| &*element.tag == "body")
            });
        let body_height = match (body, html_height) {
            (Some(body), Some(height)) => {
                self.fill_quirk(body, height, viewport.width, true, &mut changed)
            }
            _ => None,
        };
        for &b in &order {
            let Some(style) = self.element_style(b) else {
                continue;
            };
            let Some(len) = style.height.filter(|len| len.pct != 0.0 && len.expr == 0) else {
                continue;
            };
            let Some(basis) = self.quirky_basis(
                b,
                &parents,
                [root, body.unwrap_or(root)],
                viewport.height,
                html_height,
                body_height,
            ) else {
                continue;
            };
            let height = Dimension::length(snap(len.px + len.pct / 100.0 * basis));
            if self.state.boxes[b].style.size.height != height {
                Rc::make_mut(&mut self.state.boxes[b].style).size.height = height;
                changed.push(b);
            }
        }
        for b in changed {
            let mut at = b;
            loop {
                self.state.boxes[at].cache.clear();
                match parents.get(&at) {
                    Some(&parent) => at = parent,
                    None => break,
                }
            }
        }
    }

    fn element_style(&self, b: usize) -> Option<&'a ComputedStyle> {
        self.state.boxes[b].element.and_then(|id| self.style(id))
    }

    fn adjoins_quirky(
        &self,
        b: usize,
        end: bool,
        parents: &rustc_hash::FxHashMap<usize, usize>,
    ) -> bool {
        let mut child = b;
        loop {
            let Some(&parent) = parents.get(&child) else {
                return false;
            };
            let siblings = &self.state.boxes[parent].children;
            let outer = if end {
                siblings
                    .iter()
                    .rev()
                    .find(|&&sibling| self.in_flow(sibling))
            } else {
                siblings.iter().find(|&&sibling| self.in_flow(sibling))
            };
            if outer != Some(&child) {
                return false;
            }
            let Some(style) = self.element_style(parent) else {
                return false;
            };
            let tag = self.state.boxes[parent]
                .element
                .and_then(|id| self.tree.element(id))
                .map(|element| &*element.tag);
            if matches!(tag, Some("td" | "th")) || !end && tag == Some("body") {
                return true;
            }
            let edge = if end { 2 } else { 0 };
            if style.display != Display::Block
                || style.flow_root
                || style.float != crate::style::Float::None
                || is_out_of_flow(style)
                || style.overflow_y != taffy::Overflow::Visible
                || style.border(edge) != 0.0
                || style.padding[edge].px != 0.0
                || style.padding[edge].pct != 0.0
            {
                return false;
            }
            child = parent;
        }
    }

    fn in_flow(&self, b: usize) -> bool {
        self.element_style(b)
            .is_none_or(|style| !is_out_of_flow(style) && style.float == crate::style::Float::None)
    }

    fn fill_quirk(
        &mut self,
        b: usize,
        available: f32,
        basis: f32,
        collapses: bool,
        changed: &mut Vec<usize>,
    ) -> Option<f32> {
        let style = self.element_style(b)?;
        let edges = style.border(0)
            + style.border(2)
            + used(style.padding[0], basis)
            + used(style.padding[2], basis);
        if let Some(height) = style.height {
            return (height.pct == 0.0 && height.expr == 0).then(|| {
                if style.box_sizing == taffy::BoxSizing::BorderBox {
                    height.px - edges
                } else {
                    height.px
                }
            });
        }
        if style.float != crate::style::Float::None || is_out_of_flow(style) {
            return None;
        }
        let margin = |side: usize, end: bool| {
            let own = style.margin[side].map_or(0.0, |len| used(len, basis));
            if !collapses || style.border(side) != 0.0 || style.padding[side].resolve(basis) != 0.0
            {
                return own;
            }
            own.max(self.collapsed_margin(b, end, basis))
        };
        let outer = available - margin(0, false) - margin(2, true);
        let content = (outer - edges).max(0.0);
        let min = LengthPercentageAuto::length(snap(
            if style.box_sizing == taffy::BoxSizing::BorderBox {
                outer.max(edges)
            } else {
                content
            },
        ));
        if self.state.boxes[b].style.min_size.height != min {
            Rc::make_mut(&mut self.state.boxes[b].style).min_size.height = min;
            changed.push(b);
        }
        Some(content)
    }

    fn collapsed_margin(&self, b: usize, end: bool, basis: f32) -> f32 {
        use taffy::util::ResolveOrZero;
        let mut most = 0.0f32;
        let mut at = b;
        loop {
            let children = &self.state.boxes[at].children;
            let child = if end {
                children.iter().rev().find(|&&child| self.in_flow(child))
            } else {
                children.iter().find(|&&child| self.in_flow(child))
            };
            let Some(&child) = child else {
                return most;
            };
            let Some(style) = self.element_style(child) else {
                return most;
            };
            let side = if end { 2 } else { 0 };
            let margin = match self.state.boxes[child].style.margin.top {
                _ if end => self.state.boxes[child].style.margin.bottom,
                top => top,
            };
            let resolved = if margin.is_auto() {
                0.0
            } else {
                margin.resolve_or_zero(Some(basis), resolve_calc)
            };
            most = most.max(resolved);
            if style.display != Display::Block
                || style.flow_root
                || style.overflow_y != taffy::Overflow::Visible
                || style.border(side) != 0.0
                || style.padding[side].resolve(basis) != 0.0
                || style.height.is_some()
            {
                return most;
            }
            at = child;
        }
    }

    fn quirky_basis(
        &self,
        b: usize,
        parents: &rustc_hash::FxHashMap<usize, usize>,
        [root, body]: [usize; 2],
        viewport: f32,
        html: Option<f32>,
        filled: Option<f32>,
    ) -> Option<f32> {
        let parent = *parents.get(&b)?;
        if self
            .element_style(parent)
            .is_none_or(|style| style.height.is_some())
        {
            return None;
        }
        let mut at = parent;
        loop {
            if at == body && body != root {
                return filled;
            }
            if at == root {
                return html;
            }
            let style = self.element_style(at)?;
            if let Some(height) = style.height {
                return (height.pct == 0.0 && height.expr == 0).then_some(height.px);
            }
            if style.display != Display::Block || is_out_of_flow(style) {
                return None;
            }
            let Some(&up) = parents.get(&at) else {
                return Some(viewport);
            };
            at = up;
        }
    }

    fn lay_out_foreign(&mut self, b: usize, size: Size<f32>) {
        let Some(element) = self.state.boxes[b].element else {
            return;
        };
        if let [viewport] = self.state.boxes[b].children[..]
            && self.state.boxes[viewport].element.is_none()
        {
            self.lay_out_frame(b, viewport, size);
            return;
        }
        let Some(style) = self.style(element) else {
            return;
        };
        let reference = self
            .tree
            .element(element)
            .and_then(|element| element.attr("viewBox"))
            .and_then(crate::svg::view_box)
            .map_or_else(
                || {
                    let horizontal = style.border(1)
                        + style.border(3)
                        + style.padding[1].resolve(size.width)
                        + style.padding[3].resolve(size.width);
                    let vertical = style.border(0)
                        + style.border(2)
                        + style.padding[0].resolve(size.width)
                        + style.padding[2].resolve(size.width);
                    [size.width - horizontal, size.height - vertical].map(|side| side.max(0.0))
                },
                |[_, _, width, height]| [width, height],
            );
        for index in 0..self.state.boxes[b].children.len() {
            let child = self.state.boxes[b].children[index];
            let Some(object) = self.state.boxes[child]
                .element
                .and_then(|id| self.style(id))
            else {
                continue;
            };
            let side =
                |len: Option<Len>, basis: f32| len.map_or(0.0, |len| used(len, basis).max(0.0));
            let known = Size {
                width: side(object.width, reference[0]),
                height: side(object.height, reference[1]),
            };
            let output = self.compute(
                child,
                LayoutInput {
                    run_mode: RunMode::PerformLayout,
                    sizing_mode: taffy::SizingMode::InherentSize,
                    axis: taffy::RequestedAxis::Both,
                    known_dimensions: Size {
                        width: Some(known.width),
                        height: Some(known.height),
                    },
                    known_dimensions_are_definite: Size {
                        width: true,
                        height: true,
                    },
                    parent_size: Size {
                        width: Some(reference[0]),
                        height: Some(reference[1]),
                    },
                    available_space: Size {
                        width: AvailableSpace::Definite(known.width),
                        height: AvailableSpace::Definite(known.height),
                    },
                    vertical_margins_are_collapsible: taffy::Line::FALSE,
                },
                None,
            );
            let node = &mut self.state.boxes[child];
            node.layout.location = Point::ZERO;
            node.layout.size = known;
            node.layout.scrollable_overflow_rect = output.scrollable_overflow_rect;
        }
    }

    fn outside_marker(&self, id: NodeId) -> Option<NodeId> {
        let style = self.style(id)?;
        if style.generated.list_style_inside {
            return None;
        }
        self.tree
            .pseudo(id, Pseudo::Marker)
            .filter(|&marker| self.style(marker).is_some())
    }

    fn build_marker(&mut self, marker: NodeId) -> Option<usize> {
        let b = match self.state.box_of(marker) {
            Some(b) => {
                self.release(b);
                b
            }
            None => {
                let b = self.state.alloc(Some(marker), marker);
                self.state.of[marker] = b as u32;
                b
            }
        };
        let nodes: Vec<NodeId> = self.tree.children(marker).collect();
        let mut owned = Vec::new();
        let inline = self.build_inline(marker, &nodes, &mut owned);
        let width = self
            .style(marker)
            .and_then(|style| style.width.as_ref())
            .map(|width| width.resolve(0.0));
        let node = &mut self.state.boxes[b];
        node.element = Some(marker);
        node.style_of = marker;
        node.style = Rc::new(Style {
            display: TaffyDisplay::Block,
            size: Size {
                width: width.map_or(Dimension::auto(), length),
                height: Dimension::auto(),
            },
            ..Style::default()
        });
        node.children = owned;
        node.content = Content::Inline;
        node.inline = Some(inline);
        node.natural = None;
        node.cache.clear();
        node.hoisted.clear();
        node.claim = self.state.pass;
        Some(b)
    }

    fn first_baseline(&self, b: usize) -> Option<f32> {
        let node = &self.state.boxes[b];
        if node.content == Content::Inline {
            return node.first;
        }
        if node.content != Content::Flow
            || !matches!(
                node.style.display,
                TaffyDisplay::Block | TaffyDisplay::FlowRoot
            )
        {
            return None;
        }
        node.children.iter().find_map(|&child| {
            let style = &self.state.boxes[child].style;
            if matches!(
                style.position,
                TaffyPosition::Absolute | TaffyPosition::Fixed
            ) || style.float != taffy::Float::None
            {
                return None;
            }
            let top = self.state.boxes[child].layout.location.y;
            self.first_baseline(child).map(|baseline| top + baseline)
        })
    }

    fn shift_content(&mut self, b: usize, shift: f32, output: &mut LayoutOutput) {
        if let Some(inline) = self.state.boxes[b].inline.as_mut() {
            inline.shift(shift);
        }
        for index in 0..self.state.boxes[b].children.len() {
            let child = self.state.boxes[b].children[index];
            let position = self.state.boxes[child].style.position;
            if !matches!(position, TaffyPosition::Absolute | TaffyPosition::Fixed) {
                self.state.boxes[child].layout.location.y += shift;
            }
        }
        let is_auto = self.state.boxes[b]
            .element
            .and_then(|element| self.style(element))
            .is_some_and(|style| style.height.is_none());
        if is_auto {
            output.size.height += shift;
        }
        output.baselines.first = output.baselines.first.map(|baseline| baseline + shift);
        output.baselines.last = output.baselines.last.map(|baseline| baseline + shift);
        self.state.boxes[b].first = output.baselines.first;
    }

    fn place_marker(
        &mut self,
        b: usize,
        marker: usize,
        outer: Size<f32>,
        basis: f32,
    ) -> (f32, f32) {
        let inputs = LayoutInput {
            known_dimensions: Size::NONE,
            known_dimensions_are_definite: Size {
                width: true,
                height: true,
            },
            parent_size: Size::NONE,
            available_space: Size {
                width: AvailableSpace::MaxContent,
                height: AvailableSpace::MaxContent,
            },
            run_mode: RunMode::PerformLayout,
            sizing_mode: taffy::SizingMode::InherentSize,
            axis: taffy::RequestedAxis::Both,
            vertical_margins_are_collapsible: taffy::Line::FALSE,
        };
        let output = self.compute(marker, inputs, None);
        let size = output.size;
        let marker_baseline = self.state.boxes[marker].first.unwrap_or(size.height);
        let Some(element) = self.state.boxes[marker].element else {
            return (0.0, 0.0);
        };
        let Some(style) = self.style(element) else {
            return (0.0, 0.0);
        };
        let start = match style.generated.symbol() {
            Some(symbol) => {
                let font = self.state.fonts.id(style, self.measurer);
                let ascent = self.state.fonts.metrics(font).ascent;
                -crate::generated::symbol_offset(symbol, style.font_size, ascent)
                    - 8.0 / crate::device::scale()
            }
            None if style.generated.marker_image.is_some() => {
                -size.width - crate::generated::IMAGE_GAP
            }
            None => -size.width,
        };
        let (padding, border) = self.state.boxes[b]
            .element
            .and_then(|element| self.style(element))
            .map_or(([0.0; 4], [0.0; 4]), |style| edges(style, basis));
        let content_top = border[0] + padding[0];
        let x = if style.rtl {
            outer.width - border[1] - padding[1] - start - size.width
        } else {
            border[3] + padding[3] + start
        };
        let bottom = border[2] + padding[2];
        let first = self.first_baseline(b);
        let (y, floor) = match first {
            Some(baseline) => (baseline - marker_baseline, 0.0),
            None if self.has_block_children(b) => (0.0, size.height),
            None => {
                let (above, below) = self.strut(b);
                let top = above.max(marker_baseline);
                let line = top + below.max(size.height - marker_baseline);
                if let Some(inline) = self.state.boxes[b].inline.as_mut() {
                    inline.shift(top);
                }
                (
                    content_top + top - marker_baseline,
                    content_top + line + bottom,
                )
            }
        };
        let shift = if first.is_some() {
            content_top - y
        } else {
            0.0
        };
        let floor = self.state.boxes[b]
            .element
            .and_then(|element| self.style(element))
            .and_then(|style| {
                let max = style.max_height.filter(|max| max.pct == 0.0)?.px;
                Some(if style.box_sizing == taffy::BoxSizing::BorderBox {
                    max
                } else {
                    max + content_top + bottom
                })
            })
            .map_or(floor, |max| floor.min(max));
        let node = &mut self.state.boxes[marker];
        node.layout.location = Point { x, y };
        node.layout.size = size;
        let hoisted = &mut self.state.boxes[b].hoisted;
        if !hoisted.contains(&marker) {
            hoisted.push(marker);
        }
        (shift, floor)
    }

    fn has_block_children(&self, b: usize) -> bool {
        let node = &self.state.boxes[b];
        node.content == Content::Flow
            && node.children.iter().any(|&child| {
                let style = &self.state.boxes[child].style;
                !matches!(
                    style.position,
                    TaffyPosition::Absolute | TaffyPosition::Fixed
                ) && style.float == taffy::Float::None
            })
    }

    fn strut(&mut self, b: usize) -> (f32, f32) {
        let Some(style) = self.state.boxes[b]
            .element
            .and_then(|element| self.style(element))
        else {
            return (0.0, 0.0);
        };
        let font = self.state.fonts.id(style, self.measurer);
        let metrics = self.state.fonts.metrics(font);
        let line_height = inline::line_height(style, metrics.line_height);
        let above = metrics.ascent
            + crate::device::floor((line_height - metrics.ascent - metrics.descent) / 2.0);
        (above, line_height - above)
    }

    fn rendered(&self, id: NodeId) -> Vec<NodeId> {
        let outside = self.outside_marker(id);
        let withheld = Withheld::of(self.tree, id);
        let scroll = &self.state.scroll;
        let mut out = Vec::new();
        for child in self.tree.children(id) {
            if Some(child) == outside
                || withheld.holds(child)
                || self.state.is_lifted(self.tree, child)
                || self.tree.is_out_of_context(child)
                || is_hoisted(self.tree, child)
            {
                continue;
            }
            if scroll.is_empty() {
                out.push(child);
                continue;
            }
            out.extend(scroll.before.get(&child));
            out.push(child);
            out.extend(scroll.after.get(&child).into_iter().flatten());
        }
        if let Some(markers) = scroll.markers.get(&id) {
            out.extend(markers);
        }
        if id == HTML {
            for &open in &self.state.shown_layer {
                out.extend(self.tree.pseudo(open, Pseudo::Backdrop));
                out.push(open);
            }
        }
        out
    }

    fn flatten(&self, id: NodeId, out: &mut Vec<NodeId>) {
        for child in self.rendered(id) {
            match &self.tree.node(child).kind {
                Kind::Text(_) => out.push(child),
                Kind::Element(_) if self.state.surfaces.contains(&child) => {}
                Kind::Element(_) => match self.style(child).map(|style| style.display) {
                    None | Some(Display::None) => {}
                    Some(Display::Contents) => self.flatten(child, out),
                    Some(_) => out.push(child),
                },
                Kind::Comment | Kind::Fragment => {}
            }
        }
    }

    fn is_inline_level(&self, node: NodeId) -> bool {
        match &self.tree.node(node).kind {
            Kind::Text(_) => true,
            Kind::Element(element) => self.style(node).is_some_and(|style| {
                !is_out_of_flow(style) && (style.display.is_inline_level() || element.tag == "br")
            }),
            Kind::Comment | Kind::Fragment => false,
        }
    }

    fn collapsible_blank(&self, run: &[NodeId]) -> bool {
        run.iter().all(|&node| match &self.tree.node(node).kind {
            Kind::Text(text) => {
                text.chars().all(char::is_whitespace)
                    && self
                        .tree
                        .node(node)
                        .parent
                        .and_then(|parent| self.style(parent))
                        .is_some_and(|style| style.white_space.collapses())
            }
            _ => false,
        })
    }

    fn anonymous(
        &mut self,
        style_of: NodeId,
        run: &mut Vec<NodeId>,
        children: &mut Vec<usize>,
        flex_item: bool,
    ) {
        if run.is_empty() {
            return;
        }
        let blank = if flex_item {
            run.iter().all(|&node| match &self.tree.node(node).kind {
                Kind::Text(text) => text.chars().all(char::is_whitespace),
                _ => false,
            })
        } else {
            self.collapsible_blank(run)
        };
        if blank {
            run.clear();
            return;
        }
        if !flex_item && !self.has_inline(run) {
            for node in std::mem::take(run) {
                if self.is_floating(node)
                    && let Some(child) = self.visit(node)
                {
                    children.push(child);
                }
            }
            return;
        }
        let mut owned = Vec::new();
        let inline = self.build_inline(style_of, run, &mut owned);
        run.clear();
        let b = self.state.alloc(None, style_of);
        let rtl = self.style(style_of).is_some_and(|style| style.rtl);
        let node = &mut self.state.boxes[b];
        node.style = Rc::new(Style {
            display: TaffyDisplay::Block,
            direction: if rtl {
                taffy::Direction::Rtl
            } else {
                taffy::Direction::Ltr
            },
            ..Style::default()
        });
        node.children = owned;
        node.content = Content::Inline;
        node.inline = Some(inline);
        self.state.boxes[b].floats = self.holds_floats(b);
        children.push(b);
    }

    fn contents(
        &mut self,
        id: NodeId,
        style: &ComputedStyle,
        children: &mut Vec<usize>,
    ) -> Option<Box<Inline>> {
        let mut entries = Vec::new();
        self.flatten(id, &mut entries);
        let flex = matches!(
            style.display,
            Display::Flex | Display::InlineFlex | Display::Grid | Display::InlineGrid
        );
        if flex {
            let start = children.len();
            self.blocks(id, entries, children, true);
            children[start..].sort_by_key(|&child| {
                self.state.boxes[child]
                    .element
                    .and_then(|element| self.style(element))
                    .map_or(0, |style| style.order)
            });
            return None;
        }
        if style.is_legacy_box() {
            let start = children.len();
            self.blocks(id, entries, children, false);
            for &child in &children[start..] {
                let node = &mut self.state.boxes[child];
                if node.element.is_none() {
                    legacy_item(0.0, Rc::make_mut(&mut node.style));
                }
            }
            children[start..].sort_by_key(|&child| {
                self.state.boxes[child]
                    .element
                    .and_then(|element| self.style(element))
                    .map_or(1, |style| style.box_ordinal_group)
            });
            return None;
        }
        if entries.is_empty() {
            return None;
        }
        if !self.is_mixed(&entries)
            && !(style.multicol.is_container()
                && matches!(style.display, Display::Block | Display::InlineBlock))
        {
            let nodes = self.rendered(id);
            return Some(self.build_inline(id, &nodes, children));
        }
        self.blocks(id, entries, children, false);
        None
    }

    fn is_mixed(&self, entries: &[NodeId]) -> bool {
        entries.iter().any(|&node| {
            !self.is_inline_level(node)
                && self.style(node).is_some_and(|style| {
                    !is_out_of_flow(style) && style.float == crate::style::Float::None
                })
        }) || (entries.iter().any(|&node| self.is_floating(node)) && !self.has_inline(entries))
    }

    fn is_floating(&self, node: NodeId) -> bool {
        matches!(self.tree.node(node).kind, Kind::Element(_))
            && self.style(node).is_some_and(|style| {
                style.display != Display::None
                    && (is_out_of_flow(style) || style.float != crate::style::Float::None)
            })
    }

    fn has_inline(&self, run: &[NodeId]) -> bool {
        run.iter().any(|&node| {
            (self.is_inline_level(node) && !self.collapsible_blank(&[node]))
                || self.is_aligned_static(node)
        })
    }

    fn is_aligned_static(&self, node: NodeId) -> bool {
        self.style(node)
            .is_some_and(|style| is_out_of_flow(style) && style.inline_level)
            && self
                .tree
                .node(node)
                .parent
                .and_then(|parent| self.style(parent))
                .is_some_and(|style| {
                    !matches!(style.text_align, TextAlign::Start | TextAlign::Justify)
                })
    }

    fn is_part(&self, node: NodeId) -> bool {
        self.style(node)
            .is_some_and(|style| style.display.is_table_part() && !is_out_of_flow(style))
    }

    fn is_blank(&self, node: NodeId) -> bool {
        self.collapsible_blank(&[node])
    }

    fn blocks(&mut self, id: NodeId, entries: Vec<NodeId>, children: &mut Vec<usize>, flex: bool) {
        let mut run = Vec::new();
        let mut parts = Vec::new();
        for node in entries {
            if self.is_part(node) {
                self.anonymous(id, &mut run, children, flex);
                parts.push(node);
                continue;
            }
            if !parts.is_empty() && self.is_blank(node) {
                continue;
            }
            self.wrap_table(id, &mut parts, children);
            let joins = if flex {
                matches!(self.tree.node(node).kind, Kind::Text(_))
            } else {
                self.is_inline_level(node) || self.is_floating(node)
            };
            if joins {
                run.push(node);
                continue;
            }
            self.anonymous(id, &mut run, children, flex);
            if let Some(child) = self.visit(node) {
                children.push(child);
            }
        }
        self.anonymous(id, &mut run, children, flex);
        self.wrap_table(id, &mut parts, children);
    }

    fn anonymous_part(&mut self, owner: NodeId, part: Part, children: Vec<usize>) -> usize {
        let b = self.state.alloc(None, owner);
        let rtl = self.style(owner).is_some_and(|style| style.rtl);
        let node = &mut self.state.boxes[b];
        node.style = Rc::new(Style {
            display: if matches!(part, Part::Table | Part::Cell) {
                TaffyDisplay::FlowRoot
            } else {
                TaffyDisplay::Block
            },
            item_is_table: part == Part::Table,
            direction: if rtl {
                taffy::Direction::Rtl
            } else {
                taffy::Direction::Ltr
            },
            ..Style::default()
        });
        node.part = part;
        node.children = children;
        node.content = if part == Part::Table {
            Content::Table
        } else {
            Content::Flow
        };
        b
    }

    fn wrap_table(&mut self, owner: NodeId, parts: &mut Vec<NodeId>, children: &mut Vec<usize>) {
        if parts.is_empty() {
            return;
        }
        let boxes = self.table_boxes(owner, std::mem::take(parts));
        children.push(self.anonymous_part(owner, Part::Table, boxes));
    }

    fn table_boxes(&mut self, table: NodeId, entries: Vec<NodeId>) -> Vec<usize> {
        let mut out = Vec::new();
        let mut run = Vec::new();
        for node in entries {
            let direct = self.style(node).is_some_and(|style| {
                matches!(
                    Part::of(style.display),
                    Part::Caption | Part::Column | Part::Group | Part::Section(_)
                )
            });
            if direct {
                self.anonymous_section(table, &mut run, &mut out);
                if let Some(child) = self.visit(node) {
                    out.push(child);
                }
            } else if !(run.is_empty() && self.is_blank(node)) {
                run.push(node);
            }
        }
        self.anonymous_section(table, &mut run, &mut out);
        out
    }

    fn anonymous_section(&mut self, owner: NodeId, run: &mut Vec<NodeId>, out: &mut Vec<usize>) {
        if run.is_empty() {
            return;
        }
        let rows = self.rows_of(owner, std::mem::take(run));
        if !rows.is_empty() {
            out.push(self.anonymous_part(owner, Part::Section(Display::TableRowGroup), rows));
        }
    }

    fn rows_of(&mut self, owner: NodeId, entries: Vec<NodeId>) -> Vec<usize> {
        let mut out = Vec::new();
        let mut run = Vec::new();
        for node in entries {
            if self
                .style(node)
                .is_some_and(|style| style.display == Display::TableRow)
            {
                self.anonymous_row(owner, &mut run, &mut out);
                if let Some(child) = self.visit(node) {
                    out.push(child);
                }
            } else if !(run.is_empty() && self.is_blank(node)) {
                run.push(node);
            }
        }
        self.anonymous_row(owner, &mut run, &mut out);
        out
    }

    fn anonymous_row(&mut self, owner: NodeId, run: &mut Vec<NodeId>, out: &mut Vec<usize>) {
        if run.is_empty() {
            return;
        }
        let cells = self.cells_of(owner, std::mem::take(run));
        if !cells.is_empty() {
            out.push(self.anonymous_part(owner, Part::Row, cells));
        }
    }

    fn cells_of(&mut self, owner: NodeId, entries: Vec<NodeId>) -> Vec<usize> {
        let mut out = Vec::new();
        let mut run = Vec::new();
        for node in entries {
            if self
                .style(node)
                .is_some_and(|style| style.display == Display::TableCell)
            {
                self.anonymous_cell(owner, &mut run, &mut out);
                if let Some(child) = self.visit(node) {
                    out.push(child);
                }
            } else if !(run.is_empty() && self.is_blank(node)) {
                run.push(node);
            }
        }
        self.anonymous_cell(owner, &mut run, &mut out);
        out
    }

    fn anonymous_cell(&mut self, owner: NodeId, run: &mut Vec<NodeId>, out: &mut Vec<usize>) {
        if run.is_empty() {
            return;
        }
        let nodes = std::mem::take(run);
        if self.collapsible_blank(&nodes) {
            return;
        }
        let mut owned = Vec::new();
        let inline = if self.is_mixed(&nodes) {
            self.blocks(owner, nodes, &mut owned, false);
            None
        } else {
            Some(self.build_inline(owner, &nodes, &mut owned))
        };
        let b = self.anonymous_part(owner, Part::Cell, owned);
        let node = &mut self.state.boxes[b];
        if inline.is_some() {
            node.content = Content::Inline;
            node.inline = inline;
        }
        out.push(b);
    }

    fn relative_offset(&self, node: NodeId, basis: f32, height: Option<f32>) -> (f32, f32) {
        let Some(style) = self
            .style(node)
            .filter(|style| style.position == Position::Relative)
        else {
            return (0.0, 0.0);
        };
        let x = match (style.inset[3], style.inset[1]) {
            (Some(left), _) => left.resolve(basis),
            (None, Some(right)) => -right.resolve(basis),
            (None, None) => 0.0,
        };
        let y = inline::vertical_offset([style.inset[0], style.inset[2]], height);
        (snap(x), snap(y))
    }

    fn place_child(
        &mut self,
        child: usize,
        x: f32,
        y: f32,
        atomic: &inline::Atomic,
        basis: f32,
        order: u32,
    ) {
        let (padding, border) =
            self.state.boxes[child]
                .element
                .map_or(([0.0; 4], [0.0; 4]), |element| {
                    let (_, padding, border) = self.outer_edges(element, basis);
                    (padding, border)
                });
        let rect = |values: [f32; 4]| Rect {
            top: values[0],
            right: values[1],
            bottom: values[2],
            left: values[3],
        };
        let node = &mut self.state.boxes[child];
        node.layout = taffy::Layout {
            order,
            location: Point { x, y },
            size: atomic.size(),
            scrollable_overflow_rect: node.layout.scrollable_overflow_rect,
            scrollbar_size: Size::ZERO,
            border: rect(border),
            padding: rect(padding),
            margin: rect(atomic.margins()),
        };
    }

    fn compute_replaced(&mut self, b: usize, inputs: LayoutInput) -> LayoutOutput {
        let style = Rc::clone(&self.state.boxes[b].style);
        let content = self.state.boxes[b].content;
        let natural = self.state.boxes[b].natural.unwrap_or((0.0, 0.0));
        let element_style = self.state.boxes[b]
            .element
            .and_then(|element| self.style(element));
        let mut inputs = inputs;
        let known = inputs.known_dimensions;
        let preferred = match content {
            Content::Image(ratio)
                if known.width.is_none()
                    && known.height.is_none()
                    && natural.0 > 0.0
                    && natural.1 > 0.0 =>
            {
                Some((natural, ratio))
            }
            Content::Vector(Some(ratio))
                if self.state.boxes[b]
                    .element
                    .and_then(|element| self.tree.element(element))
                    .is_some_and(|element| !element.svg) =>
            {
                known
                    .width
                    .or(inputs.parent_size.width)
                    .map(|width| ((width, width / ratio), Some(ratio)))
            }
            _ => None,
        };
        if let Some((natural, ratio)) = preferred
            && let Some(element_style) = element_style
            && element_style.width.is_none()
            && element_style.height.is_none()
        {
            let resolve = |value: Option<Len>, basis: Option<f32>| {
                value.and_then(|len| {
                    if len.pct == 0.0 {
                        Some(len.px)
                    } else {
                        basis.map(|basis| len.resolve(basis))
                    }
                })
            };
            let parent = inputs.parent_size;
            let min = (
                resolve(element_style.min_width, parent.width).unwrap_or(0.0),
                resolve(element_style.min_height, parent.height).unwrap_or(0.0),
            );
            let max = (
                resolve(element_style.max_width, parent.width).map(|max| max.max(min.0)),
                resolve(element_style.max_height, parent.height).map(|max| max.max(min.1)),
            );
            let (width, height) = if ratio.is_some() {
                constrain(natural, min, max)
            } else {
                (
                    natural.0.clamp(min.0, max.0.unwrap_or(f32::INFINITY)),
                    natural.1.clamp(min.1, max.1.unwrap_or(f32::INFINITY)),
                )
            };
            if (width, height) != natural || matches!(content, Content::Vector(_)) {
                inputs.known_dimensions = Size {
                    width: Some(width),
                    height: Some(height),
                };
            }
        }
        let mut output =
            taffy::compute_leaf_layout(inputs, &*style, resolve_calc, |known, available| {
                match (content, element_style) {
                    (Content::Control(sizing), Some(element_style)) => {
                        let size = self.intrinsic_control(sizing, element_style, known.width);
                        let is_compressed = available.width == AvailableSpace::MinContent
                            && [element_style.width, element_style.max_width]
                                .into_iter()
                                .flatten()
                                .any(|len| len.pct != 0.0);
                        Size {
                            width: known.width.unwrap_or(if is_compressed {
                                0.0
                            } else {
                                size.width
                            }),
                            height: known.height.unwrap_or(size.height),
                        }
                    }
                    (Content::Vector(ratio), _) => vector(ratio, known, available.width),
                    (Content::Image(ratio), _) => replaced(natural, ratio, known),
                    _ => replaced(natural, None, known),
                }
            });
        output.scrollable_overflow_rect = taffy::ScrollableOverflow::ZERO;
        self.state.boxes[b].style = style;
        if matches!(content, Content::Vector(_))
            && inputs.run_mode == RunMode::PerformLayout
            && !self.state.boxes[b].children.is_empty()
        {
            self.lay_out_foreign(b, output.size);
        }
        output
    }

    fn fits_content(
        &self,
        id: NodeId,
        element: &crate::tree::Element,
        style: &ComputedStyle,
    ) -> bool {
        let is_control = !element.svg
            && match element.tag.as_str() {
                "button" | "select" => true,
                "input" => Control::of(self.tree, id).is_none(),
                _ => false,
            };
        if !is_control
            || style.width.is_some()
            || style.content_size[0].is_some()
            || style.display.is_inline_level()
            || is_out_of_flow(style)
            || style.float != crate::style::Float::None
        {
            return false;
        }
        let mut parent = self.tree.node(id).parent;
        while let Some(at) = parent {
            match self.style(at).map(|style| style.display) {
                Some(Display::Contents) => parent = self.tree.node(at).parent,
                Some(display) => {
                    return !matches!(
                        display,
                        Display::Flex | Display::InlineFlex | Display::Grid | Display::InlineGrid
                    );
                }
                None => return true,
            }
        }
        true
    }

    fn track_width(&self, b: usize, inputs: LayoutInput) -> LayoutInput {
        if inputs.known_dimensions.width.is_some() {
            return inputs;
        }
        let Some(id) = self.state.boxes[b].element else {
            return inputs;
        };
        let is_range = self.tree.element(id).and_then(crate::parts::Widget::of)
            == Some(crate::parts::Widget::Range);
        let Some(style) = self
            .style(id)
            .filter(|style| is_range && style.width.is_none() && style.content_size[0].is_none())
        else {
            return inputs;
        };
        let (padding, border) = edges(style, inputs.parent_size.width.unwrap_or(0.0));
        LayoutInput {
            known_dimensions: Size {
                width: Some(
                    if self.profile == crate::style::Profile::Ios {
                        crate::parts::TRACK_LENGTH * style.effective_zoom
                    } else {
                        crate::parts::TRACK_LENGTH
                    } + padding[1]
                        + padding[3]
                        + border[1]
                        + border[3],
                ),
                ..inputs.known_dimensions
            },
            ..inputs
        }
    }

    fn size_select(
        &mut self,
        id: NodeId,
        menu: bool,
        style: &ComputedStyle,
        node: &mut taffy::Style,
    ) {
        let edges = |style: &ComputedStyle, a: usize, b: usize| {
            if style.box_sizing == taffy::BoxSizing::BorderBox {
                style.padding[a].px + style.padding[b].px + style.border(a) + style.border(b)
            } else {
                0.0
            }
        };
        if menu {
            node.display = TaffyDisplay::Flex;
            if style.min_height.is_none() {
                let font = self.state.fonts.id(style, self.measurer);
                let line = style.used_line_height(self.state.fonts.metrics(font).line_height);
                let inner = if style.appearance {
                    2.0 * crate::device::trunc(1.0)
                } else {
                    0.0
                };
                node.min_size.height =
                    LengthPercentageAuto::length(line + inner + edges(style, 0, 2));
            }
            return;
        }
        if style.height.is_some() {
            return;
        }
        let Some(element) = self.tree.element(id) else {
            return;
        };
        let rows = element.display_size() as f32;
        let mut item: f32 = 0.0;
        let mut items: Vec<NodeId> = Vec::new();
        for child in self.tree.element_children(id) {
            match self.tree.element(child).map(|element| element.tag.as_str()) {
                Some("option") => items.push(child),
                Some("optgroup") => {
                    items.push(child);
                    items.extend(self.tree.element_children(child).filter(|&option| {
                        self.tree
                            .element(option)
                            .is_some_and(|element| element.tag == "option")
                    }));
                }
                _ => {}
            }
        }
        for child in items {
            let target = if self
                .tree
                .element(child)
                .is_some_and(|element| element.tag == "optgroup")
            {
                self.tree.pseudo(child, Pseudo::Before)
            } else {
                Some(child)
            };
            let Some(option) = target.and_then(|target| self.style(target)) else {
                continue;
            };
            if option.display == Display::None {
                continue;
            }
            let font = self.state.fonts.id(option, self.measurer);
            let line = option.used_line_height(self.state.fonts.metrics(font).line_height);
            let floor = option
                .min_height
                .map_or(0.0, |min| crate::device::layout_unit(min.px));
            let around =
                option.padding[0].px + option.padding[2].px + option.border(0) + option.border(2);
            item = item.max(if option.box_sizing == taffy::BoxSizing::BorderBox {
                (line + around).max(floor)
            } else {
                line.max(floor) + around
            });
        }
        if item == 0.0 {
            let font = self.state.fonts.id(style, self.measurer);
            item = style.used_line_height(self.state.fonts.metrics(font).line_height) + 1.0;
        }
        node.size.height = Dimension::length(item * rows + edges(style, 0, 2));
    }

    fn size_menu_label(&mut self, select: NodeId, style: &ComputedStyle, node: &mut taffy::Style) {
        let font = self.state.fonts.id(style, self.measurer);
        let mut widest: f32 = 0.0;
        for option in self.tree.options(select) {
            let mut label = self.tree.option_label(option);
            if self.tree.node(option).parent != Some(select) {
                label.insert_str(0, "    ");
            }
            widest = widest.max(self.state.fonts.width(font, &label, style, self.measurer));
        }
        let width = if self.profile == crate::style::Profile::Ios {
            widest.ceil()
        } else {
            crate::device::ceil(widest)
        };
        node.size.width = Dimension::length(width.max(0.0));
    }

    fn size_labeled(
        &mut self,
        id: NodeId,
        input: crate::tree::LabeledInput,
        style: &ComputedStyle,
        node: &mut taffy::Style,
    ) {
        let inset = |style: &ComputedStyle, a: usize, b: usize| {
            style.padding[a].px + style.padding[b].px + style.border(a) + style.border(b)
        };
        if input == crate::tree::LabeledInput::Temporal {
            if self.profile == crate::style::Profile::Ios && style.appearance {
                self.size_chooser(id, style, node);
            }
            return;
        }
        let is_border_box = style.box_sizing == taffy::BoxSizing::BorderBox;
        let font = self.state.fonts.id(style, self.measurer);
        if input != crate::tree::LabeledInput::File {
            if style.min_height.is_none() {
                let line = style.used_line_height(self.state.fonts.metrics(font).line_height);
                let edges = if is_border_box {
                    inset(style, 0, 2)
                } else {
                    0.0
                };
                node.min_size.height = LengthPercentageAuto::length(line + edges);
            }
            return;
        }
        let Some(element) = self.tree.element(id).filter(|_| style.width.is_none()) else {
            return;
        };
        let zero = self.state.fonts.width(font, "0", style, self.measurer);
        let mut content =
            self.state
                .fonts
                .width(font, element.no_file(self.profile), style, self.measurer);
        if let Some(button) = self.tree.pseudo(id, crate::tree::Pseudo::Before)
            && let Some(button_style) = self.style(button)
        {
            let button_font = self.state.fonts.id(button_style, self.measurer);
            let end = if button_style.rtl { 3 } else { 1 };
            content += self.state.fonts.width(
                button_font,
                element.file_button(),
                button_style,
                self.measurer,
            ) + inset(button_style, 1, 3)
                + button_style.margin[end].map_or(0.0, |margin| margin.px);
        }
        let width = if self.profile == crate::style::Profile::Ios {
            (38.0 * zero).max(content).ceil()
        } else {
            crate::device::ceil((34.0 * zero).max(content))
        };
        let edges = if is_border_box {
            inset(style, 1, 3)
        } else {
            0.0
        };
        node.size.width = Dimension::length(width + edges);
    }

    fn size_chooser(&mut self, id: NodeId, style: &ComputedStyle, node: &mut taffy::Style) {
        if style
            .width
            .is_some_and(|width| width.is_absolute() && width.px > 0.0)
        {
            return;
        }
        let Some(element) = self.tree.element(id) else {
            return;
        };
        let font = self.state.fonts.id(style, self.measurer);
        let mut parts = element
            .label
            .as_deref()
            .unwrap_or_default()
            .split(crate::tree::CHOOSER_SAMPLE)
            .skip(1);
        let mut widest = ("0", 0.0f32);
        for digit in parts
            .next()
            .unwrap_or_default()
            .split(crate::tree::CHOOSER_DIGIT)
        {
            let width = self.state.fonts.width(font, digit, style, self.measurer);
            if width > widest.1 {
                widest = (digit, width);
            }
        }
        let mut estimate: f32 = 0.0;
        for sample in parts {
            let text = sample.replace(|c: char| c.is_ascii_digit(), widest.0);
            estimate = estimate.max(self.state.fonts.width(font, &text, style, self.measurer));
        }
        if estimate > 0.0 {
            node.min_size.width = LengthPercentageAuto::length(estimate.ceil());
        }
    }

    fn field_text(&self, sizing: Sizing) -> String {
        let Some(element) = self.tree.element(sizing.id) else {
            return String::new();
        };
        let value = match (element.attr("value"), sizing.control) {
            (Some(value), _) => value.to_owned(),
            (None, Control::TextArea) => self.tree.child_text(sizing.id),
            (None, _) => String::new(),
        };
        if value.is_empty() {
            element.attr("placeholder").unwrap_or_default().to_owned()
        } else {
            value
        }
    }

    fn field_lines(
        &mut self,
        font: u32,
        text: &str,
        style: &ComputedStyle,
        limit: Option<f32>,
    ) -> (f32, f32) {
        let mut widest: f32 = 0.0;
        let mut lines = 0.0;
        for paragraph in text.split('\n') {
            let Some(limit) = limit else {
                widest = widest.max(
                    self.state
                        .fonts
                        .width(font, paragraph, style, self.measurer),
                );
                lines += 1.0;
                continue;
            };
            let mut line = String::new();
            for word in paragraph.split_inclusive(' ') {
                let mut rest = word.to_owned();
                while !rest.is_empty() {
                    let trial = format!("{line}{rest}");
                    let width = self.state.fonts.width(
                        font,
                        trial.trim_end_matches(' '),
                        style,
                        self.measurer,
                    );
                    if width <= limit + 0.01 {
                        line = trial;
                        break;
                    }
                    if !line.is_empty() {
                        lines += 1.0;
                        line.clear();
                        continue;
                    }
                    let mut end = rest.chars().next().map_or(0, char::len_utf8);
                    for (at, letter) in rest.char_indices().skip(1) {
                        let next = at + letter.len_utf8();
                        if self
                            .state
                            .fonts
                            .width(font, &rest[..next], style, self.measurer)
                            > limit + 0.01
                        {
                            break;
                        }
                        end = next;
                    }
                    lines += 1.0;
                    rest = rest[end..].to_owned();
                }
            }
            lines += 1.0;
        }
        (widest, lines)
    }

    fn intrinsic_control(
        &mut self,
        sizing: Sizing,
        style: &ComputedStyle,
        known_width: Option<f32>,
    ) -> Size<f32> {
        match sizing.control {
            Control::Checkbox | Control::Radio => {
                let side = if style.appearance { 13.0 } else { 0.0 };
                let inner = |a: usize, b: usize| {
                    (side
                        - style.padding[a].px
                        - style.padding[b].px
                        - style.border(a)
                        - style.border(b))
                    .max(0.0)
                };
                Size {
                    width: inner(1, 3),
                    height: inner(0, 2),
                }
            }
            Control::TextField | Control::TextArea => {
                let font = self.state.fonts.id(style, self.measurer);
                let metrics = self.state.fonts.metrics(font);
                let zero = ceil64(f64::from(self.state.fonts.width(
                    font,
                    "0",
                    style,
                    self.measurer,
                )));
                let is_area = sizing.control == Control::TextArea;
                let family = style
                    .font_family
                    .split(',')
                    .next()
                    .unwrap_or_default()
                    .trim()
                    .trim_matches(['"', '\'']);
                let average = metrics.avg_char_width;
                let (average, extra) = if average > 0.0
                    && average <= zero * 1.7
                    && !INVALID_AVERAGE_WIDTH.contains(&family)
                {
                    let extra = if is_area {
                        0.0
                    } else {
                        (metrics.max_char_width - average).max(0.0)
                    };
                    (average, extra)
                } else {
                    (zero, 0.0)
                };
                let is_apple = self.profile == crate::style::Profile::Ios;
                let gutter = |overflow: taffy::Overflow, auto: bool| {
                    if is_area && !is_apple && overflow == taffy::Overflow::Scroll && auto {
                        OVERLAY_SCROLLBAR
                    } else {
                        0.0
                    }
                };
                let element = self.tree.element(sizing.id);
                let is_edited = is_apple
                    && !style.rtl
                    && !self.tree.is_disabled(sizing.id)
                    && element.is_some_and(|element| element.attr("readonly").is_none());
                let caret = if is_edited { APPLE_CARET } else { 0.0 };
                let icon = if is_apple
                    && style.appearance
                    && !style.author_box
                    && element.and_then(crate::theme::Native::of)
                        == Some(crate::theme::Native::Search)
                {
                    crate::theme::SEARCH_ICON * style.font_size
                } else {
                    0.0
                };
                let line = style.used_line_height(metrics.line_height);
                let (columns, rows) = if style.field_sizing_content {
                    let text = self.field_text(sizing);
                    let limit = known_width.filter(|_| is_area);
                    let (widest, lines) = self.field_lines(font, &text, style, limit);
                    (
                        Some(ceil64(f64::from(widest)).max(1.0) + caret + icon),
                        if is_area { lines } else { 1.0 },
                    )
                } else {
                    (None, sizing.rows)
                };
                let whole = crate::device::trunc(line);
                let normal = !is_area
                    && (style.font_size >= whole
                        || style
                            .height
                            .is_some_and(|height| height.pct != 0.0 || height.px > whole));
                Size {
                    width: columns.unwrap_or_else(|| match (is_apple, is_area) {
                        (true, true) => (sizing.columns * average).ceil(),
                        (true, false) => ceil64(f64::from(sizing.columns * average)) + caret,
                        _ => crate::device::ceil(sizing.columns * average + extra),
                    }) + gutter(style.overflow_y, true),
                    height: rows * if normal { metrics.line_height } else { line }
                        + gutter(style.overflow_x, !style.overflow_auto[0]),
                }
            }
        }
    }

    fn align_legacy(&mut self, b: usize, inputs: &LayoutInput, width: f32) {
        let node = &self.state.boxes[b];
        let Some(style) = self.style(node.style_of) else {
            return;
        };
        let rtl = style.rtl;
        let factor = match style.text_align {
            TextAlign::WebkitCenter if rtl => -0.5,
            TextAlign::WebkitCenter => 0.5,
            TextAlign::WebkitRight if !rtl => 1.0,
            TextAlign::WebkitLeft if rtl => -1.0,
            _ => return,
        };
        let (padding, border) = edges(style, inputs.parent_size.width.unwrap_or(0.0));
        let inner = width - padding[1] - padding[3] - border[1] - border[3];
        for index in 0..self.state.boxes[b].children.len() {
            let child = self.state.boxes[b].children[index];
            let node = &self.state.boxes[child];
            if matches!(
                node.style.position,
                TaffyPosition::Absolute | TaffyPosition::Fixed
            ) {
                continue;
            }
            let Some(child_style) = node.element.and_then(|id| self.style(id)) else {
                continue;
            };
            let (Some(left), Some(right)) = (child_style.margin[3], child_style.margin[1]) else {
                continue;
            };
            let free = inner - node.layout.size.width - left.resolve(inner) - right.resolve(inner);
            if free > 0.0 {
                self.state.boxes[child].layout.location.x += free * factor;
            }
        }
    }

    fn last_baseline(&self, b: usize) -> Option<f32> {
        let node = &self.state.boxes[b];
        node.children.iter().rev().find_map(|&child| {
            let child = &self.state.boxes[child];
            if child.style.position == TaffyPosition::Absolute
                || child.style.position == TaffyPosition::Fixed
            {
                return None;
            }
            child
                .baseline
                .map(|baseline| child.layout.location.y + baseline)
        })
    }

    fn contain(&self, b: usize, inputs: LayoutInput) -> LayoutInput {
        use crate::container::{CONTAIN_INLINE_SIZE, CONTAIN_SIZE};
        let node = &self.state.boxes[b];
        let replaced = matches!(
            node.content,
            Content::Image(_) | Content::Vector(_) | Content::Control(_)
        );
        let Some(style) = node
            .element
            .filter(|&id| id == node.style_of)
            .and_then(|id| self.style(id))
        else {
            return inputs;
        };
        let contained = crate::container::used_contain(style, replaced);
        let known = inputs.known_dimensions;
        let height = contained & CONTAIN_SIZE != 0;
        if contained & (CONTAIN_SIZE | CONTAIN_INLINE_SIZE) == 0
            || known.width.is_some() && (!height || known.height.is_some())
        {
            return inputs;
        }
        let remembered = node
            .element
            .filter(|_| style.skipped)
            .and_then(|id| self.state.remembered.get(&id));
        let [width, tall] = [0, 1].map(|axis| {
            let value = style.contain_intrinsic[axis];
            match remembered {
                Some(size) if value.auto => size[axis],
                _ => value.length.unwrap_or(0.0),
            }
        });
        let empty = taffy::compute_leaf_layout(
            LayoutInput {
                run_mode: RunMode::ComputeSize,
                ..inputs
            },
            &*node.style,
            resolve_calc,
            |_, _| Size {
                width,
                height: tall,
            },
        )
        .size;
        LayoutInput {
            known_dimensions: Size {
                width: known.width.or(Some(empty.width)),
                height: known.height.or(height.then_some(empty.height)),
            },
            ..inputs
        }
    }

    fn algorithm(
        &mut self,
        b: usize,
        inputs: LayoutInput,
        block: Option<&mut BlockContext<'_>>,
    ) -> LayoutOutput {
        self.resolve_child_limits(b, &inputs);
        let inputs = self.track_width(b, inputs);
        let inputs = self.shrink_to_fit(b, inputs);
        let inputs = self.resolve_own_height_limits(b, inputs);
        self.algorithm_inner(b, inputs, block)
    }

    fn algorithm_inner(
        &mut self,
        b: usize,
        inputs: LayoutInput,
        block: Option<&mut BlockContext<'_>>,
    ) -> LayoutOutput {
        let trim = self.text_box_trim(b);
        let passes = matches!(self.state.boxes[b].content, Content::Flow | Content::Inline)
            && !matches!(
                self.state.boxes[b].style.display,
                TaffyDisplay::Flex | TaffyDisplay::Grid
            );
        self.trims.push((b, if passes { trim } else { [false; 2] }));
        let output = self.algorithm_content(b, inputs, block);
        self.trims.pop();
        output
    }

    fn algorithm_content(
        &mut self,
        b: usize,
        inputs: LayoutInput,
        block: Option<&mut BlockContext<'_>>,
    ) -> LayoutOutput {
        let node = taffy::NodeId::from(b);
        let display = self.state.boxes[b].style.display;
        let inputs = self.contain(b, inputs);
        match self.state.boxes[b].content {
            Content::Inline => self.compute_inline(b, inputs, block),
            Content::Table => self.compute_table(b, inputs),
            Content::Image(_) | Content::Vector(_) | Content::Control(_) => {
                self.compute_replaced(b, inputs)
            }
            Content::Flow if self.state.boxes[b].children.is_empty() => {
                let natural = self.state.boxes[b].natural.unwrap_or((0.0, 0.0));
                let view = self.views.zip(self.state.boxes[b].element.filter(|&id| {
                    self.tree
                        .element(id)
                        .is_some_and(|element| element.attr(crate::NATIVE_VIEW).is_some())
                }));
                let font_size = view
                    .and_then(|(_, id)| self.style(id))
                    .map_or(16.0, |style| style.font_size);
                taffy::compute_leaf_layout(
                    inputs,
                    &*self.state.boxes[b].style,
                    resolve_calc,
                    |known, available| {
                        let measured = view.and_then(|(measure, id)| {
                            if let (Some(width), Some(height)) = (known.width, known.height) {
                                return Some([width, height]);
                            }
                            let space = |space: AvailableSpace| match space {
                                AvailableSpace::Definite(value) => value,
                                AvailableSpace::MinContent => 0.0,
                                AvailableSpace::MaxContent => f32::INFINITY,
                            };
                            measure(
                                id,
                                [known.width, known.height],
                                [space(available.width), space(available.height)],
                                font_size,
                            )
                        });
                        let [width, height] = measured.unwrap_or([natural.0, natural.1]);
                        Size {
                            width: known.width.unwrap_or(width),
                            height: known.height.unwrap_or(height),
                        }
                    },
                )
            }
            Content::Flow if self.state.boxes[b].part == Part::Ruby => self.compute_ruby(b, inputs),
            Content::Flow if let Some(legend) = self.rendered_legend(b) => {
                self.compute_fieldset(b, legend, inputs)
            }
            Content::Flow if self.is_paged(b) => self.compute_pages(b, inputs),
            Content::Flow if self.is_multicol(b) => self.compute_multicol(b, inputs),
            Content::Flow => match display {
                TaffyDisplay::Flex => taffy::compute_flexbox_layout(self, node, inputs),
                TaffyDisplay::Grid => {
                    let context = self
                        .subgrid
                        .as_ref()
                        .filter(|(at, _)| *at == b)
                        .map(|(_, context)| context.clone());
                    taffy::compute_grid_layout_with_subgrid_context(
                        self,
                        node,
                        inputs,
                        context.as_ref(),
                    )
                }
                TaffyDisplay::FlowRoot => taffy::compute_block_layout(self, node, inputs, None),
                _ => taffy::compute_block_layout(self, node, inputs, block),
            },
        }
    }

    fn compute(
        &mut self,
        b: usize,
        inputs: LayoutInput,
        block: Option<&mut BlockContext<'_>>,
    ) -> LayoutOutput {
        let node = taffy::NodeId::from(b);
        if inputs.run_mode == RunMode::PerformHiddenLayout {
            return taffy::compute_hidden_layout(self, node);
        }
        if self.state.boxes[b].cross {
            let inputs = self.orthogonal(b, inputs.transpose());
            return self.compute_own(b, inputs, None).transpose();
        }
        self.compute_own(b, inputs, block)
    }

    fn orthogonal(&mut self, b: usize, mut inputs: LayoutInput) -> LayoutInput {
        use taffy::util::{MaybeResolve, ResolveOrZero};
        if inputs.known_dimensions.width.is_some() {
            return inputs;
        }
        let node = &self.state.boxes[b];
        let vertical = self.mode(node.style_of).vertical();
        let fallback = self.state.icb[usize::from(vertical)];
        let basis = inputs.parent_size.width.unwrap_or(fallback);
        let style = &node.style;
        let margin = [style.margin.left, style.margin.right]
            .map(|side| side.resolve_or_zero(Some(basis), resolve_calc));
        let available = (basis - margin[0] - margin[1]).max(0.0);
        inputs.available_space.width = AvailableSpace::Definite(available);
        let fits = style.size.width.is_auto()
            && self
                .tree
                .node(node.style_of)
                .parent
                .and_then(|parent| self.physical(parent))
                .is_none_or(|parent| {
                    !matches!(
                        parent.display,
                        Display::Flex | Display::InlineFlex | Display::Grid | Display::InlineGrid
                    )
                });
        if fits {
            let min = style
                .min_size
                .width
                .maybe_resolve(Some(basis), resolve_calc);
            let max = style
                .max_size
                .width
                .maybe_resolve(Some(basis), resolve_calc);
            let [least, most] =
                [AvailableSpace::MinContent, AvailableSpace::MaxContent].map(|space| {
                    self.compute_own(
                        b,
                        LayoutInput {
                            run_mode: RunMode::ComputeSize,
                            axis: taffy::RequestedAxis::Horizontal,
                            available_space: Size {
                                width: space,
                                ..inputs.available_space
                            },
                            ..inputs
                        },
                        None,
                    )
                    .size
                    .width
                });
            let mut width = most.min(least.max(available));
            if let Some(max) = max {
                width = width.min(max);
            }
            if let Some(min) = min {
                width = width.max(min);
            }
            inputs.known_dimensions.width = Some(width);
        }
        inputs
    }

    fn compute_own(
        &mut self,
        b: usize,
        inputs: LayoutInput,
        block: Option<&mut BlockContext<'_>>,
    ) -> LayoutOutput {
        let node = taffy::NodeId::from(b);
        let beside_floats = block
            .as_ref()
            .is_some_and(|block| block.has_floats() || self.state.boxes[b].floats);
        if beside_floats {
            self.state.boxes[b].cache.clear();
        }
        let output = taffy::compute_cached_layout(self, node, inputs, |tree, node, inputs| {
            let b = usize::from(node);
            tree.state.stats.laid_out += 1;
            let marker = tree.state.boxes[b].rare().marker.filter(|_| {
                inputs.run_mode == RunMode::ComputeSize
                    && inputs.axis != taffy::RequestedAxis::Horizontal
            });
            let run = if marker.is_some() {
                LayoutInput {
                    run_mode: RunMode::PerformLayout,
                    ..inputs
                }
            } else {
                inputs
            };
            let performed = tree.state.performed.len();
            let mut output = tree.algorithm(b, run, block);
            tree.state.boxes[b].disturbed = inputs.run_mode == RunMode::ComputeSize
                && (marker.is_some()
                    || tree.state.boxes[b].disturbed
                    || tree.state.performed.len() > performed);
            if let Some(marker) = marker {
                let basis = inputs.parent_size.width.unwrap_or(0.0);
                tree.state.performed.push(b);
                tree.state.boxes[b].first = output.baselines.first;
                let (shift, floor) = tree.place_marker(b, marker, output.size, basis);
                if tree.state.boxes[b].style.size.height.is_auto() {
                    output.size.height = (output.size.height + shift.max(0.0)).max(floor);
                }
                if floor > 0.0 {
                    output.margins_can_collapse_through = false;
                }
            }
            if inputs.run_mode != RunMode::PerformLayout {
                return output;
            }
            if tree.state.boxes[b].content == Content::Flow
                && tree.state.boxes[b].part != Part::Ruby
                && matches!(
                    tree.state.boxes[b].style.display,
                    TaffyDisplay::Block | TaffyDisplay::FlowRoot
                )
            {
                output.baselines.last = tree.last_baseline(b);
                tree.align_legacy(b, &inputs, output.size.width);
            }
            if tree.state.boxes[b].style.contain.suppresses_baseline() {
                output.baselines.first = None;
                output.baselines.last = None;
            }
            taffy::compute_oof_layout(tree, node, &mut output);
            let own = tree.extend_overflow(b, inputs, &mut output);
            let boxed = &mut tree.state.boxes[b];
            if own.is_some() || boxed.rare.is_some() {
                boxed.rare_mut().own_overflow = own;
            }
            let claimed = boxed
                .rare
                .as_mut()
                .map(|rare| std::mem::take(&mut rare.claimed))
                .unwrap_or_default();
            if !claimed.is_empty() {
                let claimed: Vec<taffy::NodeId> =
                    claimed.into_iter().map(taffy::NodeId::from).collect();
                tree.add_hoisted_children(node, &claimed);
            }
            tree.state.boxes[b].first = output.baselines.first;
            if let Some(marker) = tree.state.boxes[b].rare().marker {
                let basis = inputs.parent_size.width.unwrap_or(0.0);
                let (shift, floor) = tree.place_marker(b, marker, output.size, basis);
                if shift > 0.0 {
                    tree.shift_content(b, shift, &mut output);
                    tree.place_marker(b, marker, output.size, basis);
                }
                if floor > output.size.height && tree.state.boxes[b].style.size.height.is_auto() {
                    output.size.height = floor;
                }
                if floor > 0.0 {
                    output.margins_can_collapse_through = false;
                }
            } else if tree.state.boxes[b].inline.is_some() {
                let top = tree.state.boxes[b]
                    .element
                    .and_then(|element| tree.style(element))
                    .map_or(0.0, |style| {
                        let (padding, border) =
                            edges(style, inputs.parent_size.width.unwrap_or(0.0));
                        padding[0] + border[0]
                    });
                if let Some(inline) = tree.state.boxes[b].inline.as_mut() {
                    inline.collapse_empty(top);
                }
            }
            tree.adopt(b);
            tree.state.performed.push(b);
            output
        });
        if beside_floats {
            self.state.boxes[b].cache.clear();
        }
        if self.state.boxes[b].style.float != taffy::Float::None {
            self.state.boxes[b].measured = output.size;
        }
        if inputs.run_mode == RunMode::PerformLayout {
            let node = &mut self.state.boxes[b];
            node.baseline = match node.style.display {
                TaffyDisplay::Flex | TaffyDisplay::Grid => {
                    output.baselines.last.or(output.baselines.first)
                }
                _ => output.baselines.last,
            };
        }
        output
    }

    fn extend_overflow(
        &self,
        b: usize,
        inputs: LayoutInput,
        output: &mut LayoutOutput,
    ) -> Option<taffy::ScrollableOverflow> {
        let node = &self.state.boxes[b];
        let style = node.element.and_then(|id| self.style(id))?;
        let basis = inputs.parent_size.width.unwrap_or(0.0);
        let border: [f32; 4] = std::array::from_fn(|side| style.border(side));
        let padding: [f32; 4] = std::array::from_fn(|side| used(style.padding[side], basis));
        let overflow = node.style.overflow;
        let is_scroll = overflow.x.is_scroll_container() || overflow.y.is_scroll_container();
        let reversed = output.scrollable_overflow_rect.is_reversed();
        let mut rect = output.scrollable_overflow_rect.rect();
        if is_scroll
            && node.content == Content::Flow
            && node.columns.is_none()
            && matches!(
                node.style.display,
                TaffyDisplay::Block | TaffyDisplay::FlowRoot
            )
        {
            for &child in &node.children {
                let layout = self.state.boxes[child].layout;
                if matches!(
                    self.state.boxes[child].style.position,
                    TaffyPosition::Absolute | TaffyPosition::Fixed
                ) {
                    continue;
                }
                let x = layout.location.x - border[3];
                let y = layout.location.y - border[0];
                if x + layout.size.width <= 0.0 || y + layout.size.height <= 0.0 {
                    continue;
                }
                if !reversed.x {
                    rect.right = rect
                        .right
                        .max(x + layout.size.width + (padding[1] + layout.margin.right).max(0.0));
                }
                if !reversed.y {
                    rect.bottom = rect.bottom.max(
                        y + layout.size.height + (padding[2] + self.end_margin(child)).max(0.0),
                    );
                }
            }
        }
        let own = taffy::ScrollableOverflow::new(rect, reversed);
        if !is_scroll && style.display != Display::Inline && style.paint.has_transform() {
            let [width, height] = [output.size.width, output.size.height];
            let mut region = Rect {
                left: 0.0,
                right: width,
                top: 0.0,
                bottom: height,
            };
            if overflow.x == taffy::Overflow::Visible {
                region.left = region.left.min(rect.left + border[3]);
                region.right = region.right.max(rect.right + border[3]);
            }
            if overflow.y == taffy::Overflow::Visible {
                region.top = region.top.min(rect.top + border[0]);
                region.bottom = region.bottom.max(rect.bottom + border[0]);
            }
            let motion = style.paint.offset_path.as_ref().and_then(|path| {
                let url = match path {
                    crate::motion_path::OffsetPath::Url(target, _) => node
                        .element
                        .and_then(|id| crate::motion_path::url_verbs(self.tree, id, target)),
                    _ => None,
                };
                crate::motion_path::matrix(
                    &style.paint,
                    &crate::motion_path::Context {
                        element: [0.0, 0.0],
                        size: [width, height],
                        container: [0.0, 0.0],
                        border: [0.0; 4],
                        padding: [0.0; 4],
                        radii: [[0.0; 2]; 4],
                        url: url.unwrap_or_default(),
                    },
                )
            });
            let matrix = crate::paint::full_matrix(&style.paint, [width, height], motion.as_ref());
            let Some(mapped) = map_bounds(&matrix, region) else {
                output.scrollable_overflow_rect = own;
                return None;
            };
            let mapped = Rect {
                left: mapped.left - border[3],
                right: mapped.right - border[3],
                top: mapped.top - border[0],
                bottom: mapped.bottom - border[0],
            };
            rect = union(rect, mapped);
            output.scrollable_overflow_rect = taffy::ScrollableOverflow::new(rect, reversed);
            return Some(own);
        }
        output.scrollable_overflow_rect = own;
        None
    }

    fn end_margin(&self, b: usize) -> f32 {
        let node = &self.state.boxes[b];
        let own = node.layout.margin.bottom;
        let collapses = node.content == Content::Flow
            && node.style.display == TaffyDisplay::Block
            && node.style.overflow.x == taffy::Overflow::Visible
            && node.style.overflow.y == taffy::Overflow::Visible
            && node.layout.padding.bottom == 0.0
            && node.layout.border.bottom == 0.0;
        if !collapses {
            return own;
        }
        let last = node.children.iter().rev().copied().find(|&child| {
            !matches!(
                self.state.boxes[child].style.position,
                TaffyPosition::Absolute | TaffyPosition::Fixed
            )
        });
        match last {
            Some(last)
                if {
                    let layout = self.state.boxes[last].layout;
                    (layout.location.y + layout.size.height - node.layout.size.height).abs() < 0.01
                } =>
            {
                own.max(self.end_margin(last))
            }
            _ => own,
        }
    }

    fn include_root_hoisted(&mut self, root: usize) {
        let layout = self.state.boxes[root].layout;
        let reversed = layout.scrollable_overflow_rect.is_reversed();
        let mut rect = layout.scrollable_overflow_rect.rect();
        for &child in &self.state.boxes[root].hoisted {
            let node = &self.state.boxes[child];
            if node.style.position != TaffyPosition::Absolute {
                continue;
            }
            let used = node.layout;
            let own = used.scrollable_overflow_rect.rect();
            let visible = |axis: taffy::Overflow| {
                axis == taffy::Overflow::Visible
                    && !node.style.contain.contains_scrollable_overflow()
            };
            let mut extent = Rect {
                left: 0.0,
                right: used.size.width,
                top: 0.0,
                bottom: used.size.height,
            };
            if visible(node.style.overflow.x) {
                extent.left = extent.left.min(own.left + used.border.left);
                extent.right = extent.right.max(own.right + used.border.left);
            }
            if visible(node.style.overflow.y) {
                extent.top = extent.top.min(own.top + used.border.top);
                extent.bottom = extent.bottom.max(own.bottom + used.border.top);
            }
            if extent.right <= extent.left || extent.bottom <= extent.top {
                continue;
            }
            rect = union(
                rect,
                Rect {
                    left: used.location.x + extent.left,
                    right: used.location.x + extent.right,
                    top: used.location.y + extent.top,
                    bottom: used.location.y + extent.bottom,
                },
            );
        }
        self.state.boxes[root].layout.scrollable_overflow_rect =
            taffy::ScrollableOverflow::new(rect, reversed);
    }

    pub fn run(
        mut self,
        width: f32,
        height: f32,
        surfaces: &[SurfaceSpec],
        previous: Option<(&mut Vec<RenderNode>, &HashMap<NodeId, usize>)>,
    ) -> Laid {
        self.state.pass = self.state.pass.wrapping_add(1).max(1);
        self.state.icb = [width, height];
        self.state.of.ensure(self.tree, VACANT);
        let is_main = self.state.root.is_none() || self.state.flags(HTML) != 0;
        let html = if is_main { self.visit(HTML) } else { None };
        let mut dirty = Vec::new();
        for spec in surfaces {
            let previous = self.state.viewports.get(&spec.id).map(|(_, spec)| *spec);
            if previous != Some(*spec) || self.state.flags(spec.id) != 0 {
                let b = self.visit(spec.id).unwrap_or(usize::MAX);
                dirty.push((*spec, b));
            } else if let Some(b) = self.state.box_of(spec.id) {
                self.state.boxes[b].claim = self.state.pass;
            }
        }
        let stale: Vec<NodeId> = self
            .state
            .viewports
            .keys()
            .copied()
            .filter(|id| !surfaces.iter().any(|spec| spec.id == *id))
            .collect();
        for id in stale {
            if let Some((viewport, _)) = self.state.viewports.remove(&id) {
                self.release(viewport);
                self.state.vacate(viewport);
            }
            self.state.synthetic.remove(&id);
        }
        while let Some(id) = self.dropped.pop() {
            self.free(id);
        }
        for id in std::mem::take(&mut self.state.marked) {
            if let Some(flags) = self.state.flags.get_mut(id) {
                *flags = 0;
            }
        }
        let mut laid = Laid::default();
        if is_main {
            let Some(html) = html else {
                self.state.reset(true);
                return Laid {
                    main: Some(Vec::new()),
                    ..Laid::default()
                };
            };
            let root = match self.state.root {
                Some(root) => root,
                None => {
                    let root = self.state.alloc(None, HTML);
                    self.state.root = Some(root);
                    root
                }
            };
            let node = &mut self.state.boxes[root];
            node.style = Rc::new(Style {
                display: TaffyDisplay::Block,
                size: Size {
                    width: length(width),
                    height: length(height),
                },
                ..Style::default()
            });
            node.children = vec![html];
            node.cache.clear();
            taffy::compute_root_layout(
                &mut self,
                taffy::NodeId::from(root),
                Size {
                    width: AvailableSpace::Definite(width),
                    height: AvailableSpace::Definite(height),
                },
            );
            self.include_root_hoisted(root);
            self.adopt(root);
            self.prune_anchored();
            let restructured = std::mem::take(&mut self.state.restructured);
            let patched = match previous {
                Some((render, index))
                    if !restructured
                        && !render.is_empty()
                        && !self.state.fragmented
                        && !self.state.vertical =>
                {
                    self.patch(root, HTML, [width, height], render, index, &mut laid)
                }
                _ => false,
            };
            if !patched {
                laid = Laid::default();
                self.state.dead.clear();
                self.state.orphans.clear();
                self.state.rehoisted.clear();
                self.state.stats.full += 1;
                laid.main = Some(self.emit(root, HTML, [width, height]));
            }
        }
        self.state.performed.clear();
        for (spec, b) in dirty {
            let viewport = match self.state.viewports.get(&spec.id) {
                Some(&(viewport, _)) => viewport,
                None => self.state.alloc(None, spec.id),
            };
            self.state.viewports.insert(spec.id, (viewport, spec));
            if b == usize::MAX {
                self.state.boxes[viewport].children.clear();
                laid.surfaces.push((spec.id, Vec::new()));
                continue;
            }
            let node = &mut self.state.boxes[viewport];
            node.style = Rc::new(Style {
                display: TaffyDisplay::Flex,
                flex_direction: taffy::FlexDirection::Column,
                align_items: if spec.fit {
                    taffy::AlignItems::FLEX_START
                } else {
                    taffy::AlignItems::STRETCH
                },
                size: Size {
                    width: length(spec.width),
                    height: Dimension::auto(),
                },
                ..Style::default()
            });
            node.children = vec![b];
            node.cache.clear();
            taffy::compute_root_layout(
                &mut self,
                taffy::NodeId::from(viewport),
                Size {
                    width: AvailableSpace::Definite(spec.width),
                    height: AvailableSpace::MaxContent,
                },
            );
            let size = self.state.boxes[viewport].layout.size;
            let nodes = self.emit(viewport, spec.id, [size.width, size.height]);
            laid.surfaces.push((spec.id, nodes));
        }
        self.state.performed.clear();
        self.state.restructured = false;
        laid
    }

    fn adopt(&mut self, b: usize) {
        let mut stack = vec![b];
        while let Some(parent) = stack.pop() {
            for index in 0..self.state.boxes[parent].children.len() {
                let child = self.state.boxes[parent].children[index];
                let node = &mut self.state.boxes[child];
                if matches!(
                    node.style.position,
                    TaffyPosition::Absolute | TaffyPosition::Fixed
                ) {
                    if node.up == parent {
                        node.up = usize::MAX;
                        self.state.orphans.push(child);
                    }
                    continue;
                }
                node.slot = index;
                if node.up != parent {
                    node.up = parent;
                    node.shown = None;
                }
                if matches!(node.part, Part::Section(_) | Part::Row | Part::Group) {
                    stack.push(child);
                }
            }
            self.state.rehoisted.push(parent);
        }
    }

    fn placed(&self, b: usize, out: &mut Vec<usize>) {
        let node = &self.state.boxes[b];
        for &child in &node.children {
            let child_node = &self.state.boxes[child];
            if matches!(
                child_node.style.position,
                TaffyPosition::Absolute | TaffyPosition::Fixed
            ) {
                continue;
            }
            out.push(child);
            if matches!(child_node.part, Part::Section(_) | Part::Row | Part::Group) {
                self.placed(child, out);
            }
        }
        out.extend(&node.hoisted);
    }

    fn origin_of(&mut self, b: usize, root: usize) -> Option<(f32, f32)> {
        let pass = self.state.pass;
        let count = self.state.boxes.len();
        if self.state.origins.len() < count {
            self.state.origins.resize(count, (0, None));
        }
        let mut chain = std::mem::take(&mut self.state.chain);
        chain.clear();
        let mut current = b;
        let base = loop {
            let (stamp, origin) = self.state.origins[current];
            if stamp == pass {
                break origin;
            }
            chain.push(current);
            if current == root {
                break Some((0.0, 0.0));
            }
            let node = &self.state.boxes[current];
            let up = node.up;
            if up == usize::MAX || chain.len() > count {
                break None;
            }
            let parent = &self.state.boxes[up];
            let positioned = matches!(
                node.style.position,
                TaffyPosition::Absolute | TaffyPosition::Fixed
            );
            let linked = parent.hoisted.contains(&current)
                || !positioned && parent.children.get(node.slot) == Some(&current);
            if !linked {
                break None;
            }
            current = up;
        };
        let mut origin = base;
        for &link in chain.iter().rev() {
            origin = origin.map(|(x, y)| {
                let location = self.state.boxes[link].layout.location;
                (x + location.x, y + location.y)
            });
            self.state.origins[link] = (pass, origin);
        }
        self.state.chain = chain;
        self.state.origins[b].1
    }

    fn patch(
        &mut self,
        root: usize,
        top: NodeId,
        size: [f32; 2],
        render: &mut Vec<RenderNode>,
        index: &HashMap<NodeId, usize>,
        laid: &mut Laid,
    ) -> bool {
        let pass = self.state.pass;
        let viewport_content = self.viewport_content(root, size);
        let mut work: Vec<usize> = Vec::new();
        let queue = |state: &mut LayoutState, b: usize, work: &mut Vec<usize>| {
            if state.boxes[b].queued != pass {
                state.boxes[b].queued = pass;
                work.push(b);
            }
        };
        let epoch = self.state.epoch;
        let mut dead = std::mem::take(&mut self.state.dead);
        let mut orphans = std::mem::take(&mut self.state.orphans);
        let mut rehoisted = std::mem::take(&mut self.state.rehoisted);
        rehoisted.sort_unstable();
        rehoisted.dedup();
        let mut arrived = Vec::new();
        for &parent in &rehoisted {
            let old = self.state.boxes[parent].take_adopted();
            let current = self.state.boxes[parent].hoisted.clone();
            for &child in &old {
                if self.state.boxes[child].up == parent && !current.contains(&child) {
                    self.state.boxes[child].up = usize::MAX;
                    orphans.push(child);
                }
            }
            for &child in &current {
                let node = &mut self.state.boxes[child];
                if node.up != parent {
                    node.up = parent;
                    node.shown = None;
                    arrived.push(child);
                }
            }
            self.state.boxes[parent].set_adopted(current);
        }
        let mut children = Vec::new();
        for b in orphans {
            if self.state.boxes[b].up != usize::MAX {
                continue;
            }
            let mut stack = vec![b];
            while let Some(current) = stack.pop() {
                let node = &mut self.state.boxes[current];
                if node.epoch == epoch && node.emitted > 0 {
                    dead.extend(node.element);
                    dead.extend_from_slice(&node.inline_nodes);
                }
                node.epoch = 0;
                node.shown = None;
                let adopted = node.take_adopted();
                children.clear();
                self.placed(current, &mut children);
                stack.extend_from_slice(&children);
                stack.extend(
                    adopted
                        .into_iter()
                        .filter(|&child| self.state.boxes[child].up == current),
                );
            }
        }
        for &child in &arrived {
            queue(self.state, child, &mut work);
            if !self.state.hoisted.contains(&child) {
                self.state.hoisted.push(child);
            }
        }
        let performed = std::mem::take(&mut self.state.performed);
        for &p in &performed {
            let node = &self.state.boxes[p];
            if p == root
                || node.stale()
                || node.epoch != epoch
                || match &node.inline {
                    Some(inline) => inline.changed,
                    None => !node.inline_nodes.is_empty(),
                }
            {
                queue(self.state, p, &mut work);
            }
            children.clear();
            self.placed(p, &mut children);
            for &child in &children {
                let node = &self.state.boxes[child];
                if node.stale() || node.epoch != epoch {
                    queue(self.state, child, &mut work);
                }
            }
            let host = self.state.boxes[p].up;
            if self.state.boxes[p].element.is_none()
                && let Some(host_box) = self.state.boxes.get(host)
                && let Some(element) = host_box.element
                && let Some(content) = self.frame_content(host, host_box.layout)
                && index
                    .get(&element)
                    .and_then(|&at| render.get(at))
                    .is_some_and(|node| node.content != content)
            {
                queue(self.state, host, &mut work);
            }
        }
        if top == HTML
            && let Some(html) = self.state.box_of(HTML)
            && let Some(&at) = index.get(&HTML)
        {
            let used = self.state.boxes[html].layout.size;
            let content = [
                viewport_content[0].max(used.width),
                viewport_content[1].max(used.height),
            ];
            if render.get(at).is_some_and(|node| {
                node.content != content || node.origin[0] != viewport_content[2]
            }) {
                queue(self.state, html, &mut work);
            }
        }
        let mut next = 0;
        while next < work.len() {
            let b = work[next];
            next += 1;
            let node = &self.state.boxes[b];
            if node.epoch != epoch || node.element.is_none() && node.stale() {
                children.clear();
                self.placed(b, &mut children);
                for &child in &children {
                    queue(self.state, child, &mut work);
                }
            }
        }
        if work.is_empty() && dead.is_empty() {
            return true;
        }
        if !work.is_empty() {
            let boxes = &self.state.boxes;
            self.state.hoisted.retain(|&b| boxes[b].up != usize::MAX);
            for index in 0..self.state.hoisted.len() {
                let b = self.state.hoisted[index];
                queue(self.state, b, &mut work);
            }
        }
        let run = |node: NodeId| -> Option<(usize, usize)> {
            let start = *index.get(&node).filter(|&&start| start < render.len())?;
            let length = render[start..]
                .iter()
                .take_while(|entry| entry.node == node)
                .count();
            Some((start, length))
        };
        let mut fresh: Vec<(NodeId, usize, RenderNode)> = Vec::with_capacity(work.len());
        let mut spans: Vec<(NodeId, usize, usize)> = Vec::with_capacity(work.len());
        let mut groups: HashMap<NodeId, usize> =
            HashMap::with_capacity_and_hasher(work.len(), Default::default());
        let mut stale = dead;
        for &b in &work {
            let Some((x, y)) = self.origin_of(b, root) else {
                return false;
            };
            let node = &self.state.boxes[b];
            if node.emitted > 0 && node.epoch == epoch {
                stale.extend(node.element);
                stale.extend_from_slice(&node.inline_nodes);
            }
            let from = fresh.len();
            if let Some(element) = node.element {
                fresh.push((
                    element,
                    b,
                    self.box_node(b, node.layout, element, x, y, viewport_content),
                ));
            }
            if let Some(inline) = &node.inline {
                for fragment in &inline.fragments {
                    if Some(fragment.node) != node.element && self.state.is_shown(fragment.node) {
                        return false;
                    }
                    fresh.push((
                        fragment.node,
                        b,
                        fragment_node(
                            fragment,
                            x,
                            y,
                            node.hidden,
                            (writing::Mode::Horizontal, [0.0; 2]),
                        ),
                    ));
                }
                fresh[from..].sort_by_key(|&(node, _, _)| node);
            }
            for (at, &(node, _, _)) in fresh.iter().enumerate().skip(from) {
                match spans.last_mut() {
                    Some(span) if span.0 == node && at > from => span.2 += 1,
                    _ => {
                        if groups.insert(node, spans.len()).is_some() {
                            return false;
                        }
                        spans.push((node, at, 1));
                    }
                }
            }
        }
        for &(node, start, length) in &spans {
            if self.state.boxes[fresh[start].1].element == Some(node)
                && run(node).is_some_and(|(_, old)| old != length)
            {
                return false;
            }
        }
        let removing: HashSet<NodeId> = stale
            .into_iter()
            .filter(|node| !groups.contains_key(node) && run(*node).is_some())
            .collect();
        if groups.contains_key(&top) && run(top).is_none()
            || removing.contains(&top)
            || removing.iter().any(|&node| self.state.is_shown(node))
        {
            return false;
        }
        let present = |node: NodeId| {
            groups.contains_key(&node) || !removing.contains(&node) && run(node).is_some()
        };
        let boxed = |node: NodeId| match groups.get(&node) {
            Some(&span) => {
                let (_, start, length) = spans[span];
                fresh[start..start + length]
                    .iter()
                    .any(|(_, _, entry)| entry.paint == Paint::Box)
            }
            None => {
                !removing.contains(&node)
                    && run(node).is_some_and(|(start, length)| {
                        render[start..start + length]
                            .iter()
                            .any(|entry| entry.paint == Paint::Box)
                    })
            }
        };
        let mut anchors: HashMap<usize, NodeId> = HashMap::default();
        let mut followers: HashMap<NodeId, NodeId> = HashMap::default();
        let mut parents: Vec<(Option<NodeId>, f32, f32)> = Vec::with_capacity(spans.len());
        for &(node, _, _) in &spans {
            let parent = if node == top {
                None
            } else {
                let mut current = self.paint_parent(node, top);
                loop {
                    let Some(parent) = current else {
                        break None;
                    };
                    if boxed(parent) {
                        break Some(parent);
                    }
                    if parent == top {
                        break None;
                    }
                    current = self.state.layout_parent(self.tree, parent);
                }
            };
            let (ox, oy) = match parent {
                Some(parent) => {
                    let Some(origin) = self
                        .state
                        .box_of(parent)
                        .and_then(|b| self.origin_of(b, root))
                    else {
                        return false;
                    };
                    origin
                }
                None => (0.0, 0.0),
            };
            parents.push((parent, ox, oy));
            if run(node).is_none() {
                let mut current = node;
                let previous = loop {
                    if current == top {
                        return false;
                    }
                    let candidate = match self.tree.node(current).prev {
                        Some(mut sibling) => {
                            while let Some(last) = self.tree.node(sibling).last_child {
                                sibling = last;
                            }
                            sibling
                        }
                        None => match self.tree.node(current).parent {
                            Some(parent) => parent,
                            None => return false,
                        },
                    };
                    if present(candidate) {
                        break candidate;
                    }
                    current = candidate;
                };
                let slot = match run(previous) {
                    Some((start, length)) => anchors.insert(start + length, node).map(|_| ()),
                    None => followers.insert(previous, node).map(|_| ()),
                };
                if slot.is_some() {
                    return false;
                }
            }
        }
        let mut entries = fresh.into_iter().map(|(_, _, entry)| entry);
        let mut placed: Vec<(NodeId, Option<NodeId>, Vec<RenderNode>)> = Vec::new();
        let mut updates: Vec<(usize, RenderNode)> = Vec::new();
        for (&(node, _, length), &(parent, ox, oy)) in spans.iter().zip(&parents) {
            let list = entries.by_ref().take(length).map(|mut entry| {
                if node != top {
                    entry.parent = parent;
                    if parent.is_some() {
                        entry.frame.x -= ox;
                        entry.frame.y -= oy;
                    }
                }
                entry
            });
            match run(node) {
                Some((start, old)) if old == length => {
                    for (offset, mut entry) in list.enumerate() {
                        let old = &render[start + offset];
                        entry.id = old.id;
                        if old.parent != entry.parent {
                            laid.reparented.extend(old.parent);
                            laid.reparented.extend(entry.parent);
                        }
                        if *old != entry {
                            updates.push((start + offset, entry));
                        }
                    }
                }
                _ => placed.push((node, parent, list.collect())),
            }
        }
        let synthetic = self.state.synthetic.entry(top).or_default();
        let mut next_synthetic = self.state.next_synthetic;
        let mut inserted: HashMap<NodeId, Vec<RenderNode>> = HashMap::default();
        let mut ops: Vec<(usize, usize, Vec<RenderNode>)> = Vec::new();
        for (node, parent, mut list) in placed {
            match run(node) {
                Some((start, length)) => {
                    for (offset, fresh) in list.iter_mut().enumerate() {
                        match render.get(start + offset).filter(|_| offset < length) {
                            Some(old) => {
                                fresh.id = old.id;
                                if *old != *fresh {
                                    laid.moved.push(fresh.id);
                                }
                            }
                            None => {
                                fresh.id =
                                    allocate(synthetic, &mut next_synthetic, node, offset as u32);
                                laid.inserted.push(fresh.id);
                            }
                        }
                    }
                    for (offset, old) in render[start..start + length].iter().enumerate() {
                        if offset >= list.len() {
                            synthetic.remove(&(node, offset as u32));
                            laid.removed.push(old.id);
                        }
                    }
                    laid.shifted.push(node);
                    laid.resized.push(node);
                    laid.reparented.extend(parent);
                    ops.push((start, length, list));
                }
                None => {
                    for (offset, fresh) in list.iter_mut().enumerate() {
                        fresh.id = if offset == 0 {
                            node
                        } else {
                            allocate(synthetic, &mut next_synthetic, node, offset as u32)
                        };
                        laid.inserted.push(fresh.id);
                    }
                    laid.reparented.extend(parent);
                    laid.shifted.push(node);
                    laid.resized.push(node);
                    inserted.insert(node, list);
                }
            }
        }
        for &node in &removing {
            let (start, length) = run(node).expect("run");
            for (offset, old) in render[start..start + length].iter().enumerate() {
                if offset > 0 {
                    synthetic.remove(&(node, offset as u32));
                }
                laid.removed.push(old.id);
                laid.reparented.extend(old.parent);
            }
            laid.shifted.push(node);
            ops.push((start, length, Vec::new()));
        }
        self.state.next_synthetic = next_synthetic;
        let mut chained = 0;
        for (&at, &first) in &anchors {
            let mut entries = Vec::new();
            let mut current = Some(first);
            while let Some(node) = current {
                let Some(list) = inserted.remove(&node) else {
                    return false;
                };
                chained += 1;
                entries.extend(list);
                current = followers.get(&node).copied();
            }
            ops.push((at, 0, entries));
        }
        if !inserted.is_empty() || chained < anchors.len() {
            return false;
        }
        self.state.stats.placed += (updates.len() + laid.inserted.len()) as u32;
        for (at, fresh) in updates {
            laid.moved.push(fresh.id);
            let old = &render[at];
            let shifts = (old.frame.x, old.frame.y) != (fresh.frame.x, fresh.frame.y);
            if shifts {
                laid.shifted.push(fresh.node);
            }
            if !shifts
                || matches!(fresh.paint, Paint::Inline { .. })
                || (old.frame.width, old.frame.height, old.content)
                    != (fresh.frame.width, fresh.frame.height, fresh.content)
            {
                laid.resized.push(fresh.node);
            }
            render[at] = fresh;
        }
        if !ops.is_empty() {
            ops.sort_by_key(|&(at, length, _)| (at, length));
            let mut merged: Vec<(usize, usize, Vec<RenderNode>)> = Vec::with_capacity(ops.len());
            for (at, length, entries) in ops {
                match merged.last_mut() {
                    Some(last) if last.0 == at && last.1 == 0 => {
                        last.1 = length;
                        last.2.extend(entries);
                    }
                    _ => merged.push((at, length, entries)),
                }
            }
            laid.spliced = merged.first().map(|op| op.0);
            if merged.len() <= 8 {
                for (at, length, entries) in merged.into_iter().rev() {
                    render.splice(at..at + length, entries);
                }
            } else {
                let old = std::mem::take(render);
                let mut rest = old.into_iter();
                let mut at = 0;
                for (start, length, entries) in merged {
                    render.extend(rest.by_ref().take(start - at));
                    render.extend(entries);
                    rest.by_ref().take(length).for_each(drop);
                    at = start + length;
                }
                render.extend(rest);
            }
        }
        for &b in &work {
            let node = &mut self.state.boxes[b];
            if let Some(inline) = node.inline.as_mut() {
                inline.changed = false;
            }
            node.shown = Some(node.layout);
            node.epoch = epoch;
            node.emitted = u32::from(node.element.is_some())
                + node
                    .inline
                    .as_ref()
                    .map_or(0, |inline| inline.fragments.len() as u32);
            node.inline_nodes = inline_nodes(node.inline.as_deref());
            if let Some(element) = node.element
                && (self.state.borders.contains_key(&element)
                    || self.state.tables.contains_key(&element))
            {
                laid.touched.push(element);
            }
        }
        true
    }

    fn frame_content(&self, b: usize, used: taffy::Layout) -> Option<[f32; 2]> {
        let [inner] = self.state.boxes[b].children[..] else {
            return None;
        };
        let element = self.tree.element(self.state.boxes[b].element?)?;
        if self.state.boxes[inner].element.is_some() || element.svg || element.tag != "iframe" {
            return None;
        }
        let inner = self.state.boxes[inner].layout;
        Some([
            used.size.width - used.border.left - used.border.right + inner.scroll_width(),
            used.size.height - used.border.top - used.border.bottom + inner.scroll_height(),
        ])
    }

    fn box_node(
        &self,
        b: usize,
        used: taffy::Layout,
        element: NodeId,
        x: f32,
        y: f32,
        viewport: [f32; 3],
    ) -> RenderNode {
        let mut used = used;
        if let Some(own) = self.state.boxes[b].rare().own_overflow {
            used.scrollable_overflow_rect = own;
        }
        let sides = |rect: Rect<f32>| [rect.top, rect.right, rect.bottom, rect.left];
        let (w, h) = (used.size.width, used.size.height);
        let reversed = used.scrollable_overflow_rect.is_reversed();
        let origin = if element == HTML {
            [viewport[2], 0.0]
        } else {
            [
                if reversed.x { used.scroll_width() } else { 0.0 },
                if reversed.y {
                    used.scroll_height()
                } else {
                    0.0
                },
            ]
        };
        let content = if element == HTML {
            [viewport[0].max(w), viewport[1].max(h)]
        } else if let Some(content) = self.frame_content(b, used) {
            content
        } else {
            let client = |size: f32, a: f32, b: f32, bar: f32| (size - a - b - bar).max(0.0);
            [
                used.scroll_width()
                    + client(
                        w,
                        used.border.left,
                        used.border.right,
                        used.scrollbar_size.width,
                    ),
                used.scroll_height()
                    + client(
                        h,
                        used.border.top,
                        used.border.bottom,
                        used.scrollbar_size.height,
                    ),
            ]
        };
        RenderNode {
            id: element,
            node: element,
            parent: None,
            frame: Frame {
                x,
                y,
                width: w,
                height: h,
            },
            style_of: element,
            margin: sides(used.margin),
            padding: sides(used.padding),
            content,
            origin,
            paint: Paint::Box,
            hidden: self.state.boxes[b].hidden,
            veiled: false,
        }
    }

    fn viewport_content(&self, root: usize, [width, height]: [f32; 2]) -> [f32; 3] {
        let viewport = self.state.boxes[root].layout;
        let start = (-viewport.scrollable_overflow_rect.left()).max(0.0);
        let (reach, origin) = if self.style(HTML).is_some_and(|style| style.rtl) {
            (start, start)
        } else {
            (viewport.scroll_width(), 0.0)
        };
        [width + reach, height + viewport.scroll_height(), origin]
    }

    fn paint_parent(&self, node: NodeId, top: NodeId) -> Option<NodeId> {
        if top == HTML && self.state.is_lifted(self.tree, node) {
            Some(HTML)
        } else {
            self.state.layout_parent(self.tree, node)
        }
    }

    fn emit(&mut self, root: usize, top: NodeId, [width, height]: [f32; 2]) -> Vec<RenderNode> {
        let viewport_content = self.viewport_content(root, [width, height]);
        let mut out = Vec::new();
        let mut tags: Vec<(u64, u8, Vec<[f32; 4]>)> = Vec::new();
        let mut sliced: Vec<(NodeId, u32, f32, f32)> = Vec::new();
        let is_main = top == HTML;
        if is_main {
            self.state.hoisted.clear();
            self.state.cuts.clear();
            self.state.fragment_lines.clear();
            self.state.fragment_tables.clear();
        }
        if is_main {
            self.state.epoch = self.state.epoch.wrapping_add(1).max(1);
        }
        let epoch = if is_main { self.state.epoch } else { 0 };
        let mut stack: Vec<(usize, f32, f32, Option<columns::Frag>, Frame2)> =
            vec![(root, 0.0, 0.0, None, (writing::Mode::Horizontal, [0.0; 2]))];
        while let Some((b, px, py, frag, (mode, size))) = stack.pop() {
            let before = out.len();
            let run = frag.map_or(columns::LIVE, |frag| frag.run);
            let snapshot = self
                .state
                .page_runs
                .get(run as usize)
                .and_then(|snapshots| snapshots.get(&b));
            let node = &self.state.boxes[b];
            let inner = if b == root {
                writing::Mode::Horizontal
            } else {
                self.mode(node.style_of)
            };
            let used = writing::physical_layout(
                snapshot.map_or(node.layout, |snapshot| snapshot.layout),
                mode,
                size,
            );
            let own = (inner, [used.size.width, used.size.height]);
            let (x, y) = (px + used.location.x, py + used.location.y);
            let mut shift = (0.0, 0.0);
            let mut pin = None;
            let lane = frag.and_then(|frag| {
                self.state
                    .columns_of(frag.container, frag.run)
                    .is_some_and(|columns| columns.has_lane(b))
                    .then_some(b)
                    .or(frag.lane)
            });
            match frag.as_ref() {
                Some(frag) => {
                    let columns = self.state.columns_of(frag.container, frag.run);
                    let content = columns::Frag { lane, ..*frag };
                    let clone = node
                        .element
                        .and_then(|element| self.style(element))
                        .is_some_and(|style| style.multicol.clone);
                    let pieces = columns.map_or_else(Vec::new, |columns| {
                        let fill = !matches!(node.part, Part::Section(_) | Part::Row);
                        frag.pieces(columns, x, y, used.size.height, clone, fill)
                    });
                    if let Some(element) = node.element {
                        let base = self.box_node(b, used, element, x, y, viewport_content);
                        let lines = match snapshot {
                            Some(snapshot) => &snapshot.lines[..],
                            None => node
                                .inline
                                .as_deref()
                                .map_or(&[][..], |inline| &inline.lines[..]),
                        };
                        let flow = y - frag.origin.1;
                        let spans = if lane == frag.lane {
                            pieces.clone()
                        } else {
                            columns.map_or_else(Vec::new, |columns| {
                                content.pieces(columns, x, y, used.size.height, clone, true)
                            })
                        };
                        let is_table = self.state.tables.contains_key(&element);
                        for (index, (piece, span)) in pieces.iter().zip(&spans).enumerate() {
                            if is_table {
                                sliced.push((
                                    element,
                                    index as u32,
                                    flow - span.from + span.y - piece.y,
                                    piece.height,
                                ));
                            }
                            let mut fragment = base.clone();
                            fragment.frame.x = piece.x;
                            fragment.frame.y = piece.y;
                            fragment.frame.height = piece.height;
                            out.push(fragment);
                            let last = index + 1 == pieces.len() && !piece.open;
                            let own = lines
                                .iter()
                                .filter(|line| {
                                    let top = flow + line[1];
                                    top >= span.span[0] - 0.01
                                        && (last || top < span.span[1] - 0.01)
                                })
                                .map(|&[lx, ly, lw, lh]| {
                                    [lx, flow + ly - span.from + span.y - piece.y, lw, lh]
                                })
                                .collect();
                            tags.push((frag.tag(piece.segment), piece.cut, own));
                        }
                    }
                    if let Some(first) = pieces.first() {
                        shift = (first.x - x, first.y - y);
                        if frag.pin.is_some() || self.is_monolithic(b) {
                            pin = Some(first.segment);
                        }
                    }
                    let fragments = match snapshot {
                        Some(snapshot) => &snapshot.fragments[..],
                        None => node
                            .inline
                            .as_deref()
                            .map_or(&[][..], |inline| &inline.fragments[..]),
                    };
                    {
                        for fragment in fragments {
                            let mut placed = fragment_node(fragment, x, y, node.hidden, own);
                            let piece = columns.and_then(|columns| {
                                content
                                    .with_pin(pin)
                                    .pieces(
                                        columns,
                                        placed.frame.x,
                                        placed.frame.y,
                                        0.0,
                                        false,
                                        true,
                                    )
                                    .into_iter()
                                    .next()
                            });
                            if let Some(piece) = piece {
                                placed.frame.x = piece.x;
                                placed.frame.y = piece.y;
                                if self
                                    .tree
                                    .element(fragment.node)
                                    .is_some_and(|element| element.tag == "br")
                                    && let Some(first) = pieces.first()
                                    && let Some(own) =
                                        pieces.iter().find(|own| own.segment == piece.segment)
                                {
                                    placed.frame.x += first.x - own.x;
                                    placed.frame.y += first.y - own.y;
                                }
                                tags.push((frag.tag(piece.segment), 0, Vec::new()));
                            } else if columns.is_some() {
                                continue;
                            } else {
                                tags.push((columns::UNTAGGED, 0, Vec::new()));
                            }
                            out.push(placed);
                        }
                    }
                }
                None => {
                    if let Some(element) = node.element {
                        out.push(self.box_node(b, used, element, x, y, viewport_content));
                        tags.push((columns::UNTAGGED, 0, Vec::new()));
                    }
                    if let Some(inline) = &node.inline {
                        for fragment in &inline.fragments {
                            out.push(fragment_node(fragment, x, y, node.hidden, own));
                            tags.push((columns::UNTAGGED, 0, Vec::new()));
                        }
                    }
                }
            }
            let emitted = (out.len() - before) as u32;
            if run == columns::LIVE {
                let node = &mut self.state.boxes[b];
                node.shown = Some(used);
                node.emitted = emitted;
                node.epoch = epoch;
                node.inline_nodes = inline_nodes(node.inline.as_deref());
            }
            let node = &self.state.boxes[b];
            let own_columns = self.state.columns_of(b, run);
            let inner = |child: usize| match own_columns {
                Some(columns) => Some(columns::Frag {
                    container: b,
                    origin: (x, y),
                    item: columns.item_of(child),
                    pin: None,
                    shift,
                    lane: None,
                    run,
                }),
                None => frag.map(|frag| columns::Frag {
                    lane,
                    ..frag.with_pin(pin)
                }),
            };
            let from = stack.len();
            let paged = self.state.pages.is_some() && self.state.page_box == Some(b);
            let runs = if paged { self.state.page_runs.len() } else { 0 };
            for run in (0..=runs).rev() {
                for &child in node.children.iter().rev() {
                    let position = self.state.boxes[child].style.position;
                    if position != TaffyPosition::Absolute && position != TaffyPosition::Fixed {
                        let placed = if run == runs {
                            inner(child)
                        } else {
                            self.state
                                .columns_of(b, run as u32)
                                .map(|columns| columns::Frag {
                                    container: b,
                                    origin: (x, y),
                                    item: columns.item_of(child),
                                    pin: None,
                                    shift,
                                    lane: None,
                                    run: run as u32,
                                })
                        };
                        stack.push((child, x, y, placed, own));
                    }
                }
            }
            let hoisted_from = stack.len();
            for &child in node.hoisted.iter().rev() {
                let placed = if node.columns.is_some() && !paged {
                    frag.map(|frag| frag.with_pin(pin))
                } else if paged && runs > 0 {
                    Some(columns::Frag {
                        container: b,
                        origin: (x, y),
                        item: 0,
                        pin: None,
                        shift,
                        lane: None,
                        run: columns::HOIST,
                    })
                } else {
                    inner(child)
                };
                stack.push((child, x, y, placed, own));
            }
            if is_main {
                let node = &mut self.state.boxes[b];
                if !node.hoisted.is_empty() || !node.rare().adopted.is_empty() {
                    let hoisted = node.hoisted.clone();
                    node.set_adopted(hoisted);
                }
            }
            for (index, &(child, _, _, _, _)) in stack.iter().enumerate().skip(from) {
                self.state.boxes[child].up = b;
                if is_main && index >= hoisted_from {
                    self.state.hoisted.push(child);
                }
            }
        }
        self.state.stats.placed += out.len() as u32;
        let fragmented = tags.iter().any(|(tag, _, _)| *tag != columns::UNTAGGED);
        if is_main {
            self.state.fragmented = fragmented;
        }
        let mut origin: NodeVec<Option<(f32, f32)>> = NodeVec::new();
        origin.ensure(self.tree, None);
        let mut tagged: HashMap<(NodeId, u64), (f32, f32, u32)> = HashMap::default();
        let mut ordinals: HashMap<NodeId, u32> = HashMap::default();
        for (node, &(tag, _, _)) in out.iter().zip(&tags) {
            if node.paint == Paint::Box {
                if tag == columns::UNTAGGED {
                    origin[node.node] = Some((node.frame.x, node.frame.y));
                } else {
                    let ordinal = ordinals.entry(node.node).or_insert(0);
                    tagged.insert((node.node, tag), (node.frame.x, node.frame.y, *ordinal));
                    *ordinal += 1;
                    origin[node.node].get_or_insert((node.frame.x, node.frame.y));
                }
            }
        }
        let mut parents: Vec<u32> = vec![0; if fragmented { out.len() } else { 0 }];
        for (index, node) in out.iter_mut().enumerate() {
            if node.node == top {
                continue;
            }
            let tag = tags[index].0;
            let mut current = self.paint_parent(node.node, top);
            while let Some(parent) = current {
                let found = tagged
                    .get(&(parent, tag))
                    .copied()
                    .or_else(|| origin[parent].map(|(x, y)| (x, y, 0)));
                if let Some((x, y, ordinal)) = found {
                    node.parent = Some(parent);
                    node.frame.x -= x;
                    node.frame.y -= y;
                    if fragmented {
                        parents[index] = ordinal;
                    }
                    break;
                }
                if parent == top {
                    break;
                }
                current = self.state.layout_parent(self.tree, parent);
            }
        }
        let mut order: NodeVec<u32> = NodeVec::new();
        order.ensure(self.tree, u32::MAX);
        let mut next = 0u32;
        let mut stack = vec![top];
        while let Some(id) = stack.pop() {
            order[id] = next;
            next += 1;
            let start = stack.len();
            stack.extend(self.state.ordered_children(self.tree, id));
            stack[start..].reverse();
        }
        for (&root, &line) in &self.state.first_line_boxes {
            if self.tree.get(line).is_some() {
                order[line] = order[root];
            }
        }
        let mut marks: Vec<(u8, Vec<[f32; 4]>)> = Vec::new();
        if fragmented {
            let mut sorted: Vec<(RenderNode, u32, u8, Vec<[f32; 4]>)> = out
                .into_iter()
                .zip(parents)
                .zip(tags)
                .map(|((node, parent), (tag, cut, lines))| {
                    let lines = if tag == columns::UNTAGGED {
                        Vec::new()
                    } else {
                        lines
                    };
                    (node, parent, cut, lines)
                })
                .collect();
            sorted.sort_by_key(|(node, _, _, _)| order[node.node]);
            out = Vec::with_capacity(sorted.len());
            parents = Vec::with_capacity(sorted.len());
            for (node, parent, cut, lines) in sorted {
                out.push(node);
                parents.push(parent);
                marks.push((cut, lines));
            }
        } else {
            out.sort_by_key(|node| order[node.node]);
        }
        let previous = self.state.synthetic.remove(&top).unwrap_or_default();
        let mut synthetic = HashMap::default();
        let mut index = 0;
        while index < out.len() {
            let node = out[index].node;
            let mut ordinal = 1;
            let mut next = index + 1;
            while next < out.len() && out[next].node == node {
                let id = match previous.get(&(node, ordinal)) {
                    Some(&id) => id,
                    None => {
                        self.state.next_synthetic = (self.state.next_synthetic + 1) & !SYNTHETIC;
                        SYNTHETIC | self.state.next_synthetic
                    }
                };
                synthetic.insert((node, ordinal), id);
                out[next].id = id;
                ordinal += 1;
                next += 1;
            }
            index = next;
        }
        if fragmented {
            for (index, node) in out.iter_mut().enumerate() {
                if let Some(parent) = node.parent
                    && parents[index] > 0
                    && let Some(&id) = synthetic.get(&(parent, parents[index]))
                {
                    node.parent = Some(id);
                }
                let (cut, lines) = std::mem::take(&mut marks[index]);
                if cut != 0 {
                    self.state.cuts.insert(node.id, cut);
                }
                if node.paint == Paint::Box && (cut != 0 || !lines.is_empty()) {
                    self.state.fragment_lines.insert(node.id, lines);
                }
            }
        }
        for (element, ordinal, dy, height) in sliced {
            let id = if ordinal == 0 {
                Some(element)
            } else {
                synthetic.get(&(element, ordinal)).copied()
            };
            if let Some(id) = id
                && let Some(table) = self.state.tables.get(&element)
            {
                let slice = table.slice(dy, height);
                self.state.fragment_tables.insert(id, slice);
            }
        }
        self.state.synthetic.insert(top, synthetic);
        out
    }
}

fn allocate(
    synthetic: &mut HashMap<(NodeId, u32), NodeId>,
    next: &mut u32,
    node: NodeId,
    ordinal: u32,
) -> NodeId {
    *next = (*next + 1) & !SYNTHETIC;
    let id = SYNTHETIC | *next;
    synthetic.insert((node, ordinal), id);
    id
}

fn inline_nodes(inline: Option<&Inline>) -> Vec<NodeId> {
    let mut out: Vec<NodeId> = Vec::new();
    if let Some(inline) = inline {
        for fragment in &inline.fragments {
            if out.last() != Some(&fragment.node) {
                out.push(fragment.node);
            }
        }
        out.sort_unstable();
        out.dedup();
    }
    out
}

type Frame2 = (writing::Mode, [f32; 2]);

fn fragment_node(
    fragment: &inline::Fragment,
    x: f32,
    y: f32,
    hidden: bool,
    (mode, size): Frame2,
) -> RenderNode {
    let [fx, fy, width, height] = mode.place(
        [fragment.x, fragment.y, fragment.width, fragment.height],
        size,
    );
    let mut paint = fragment.paint.clone();
    match &mut paint {
        Paint::Inline { cut } => *cut = mode.cut(*cut),
        Paint::Text { orientation, .. } if mode.vertical() && *orientation == 0 => {
            *orientation = if mode == writing::Mode::SidewaysLr {
                2
            } else {
                1
            };
        }
        _ => {}
    }
    RenderNode {
        id: fragment.node,
        node: fragment.node,
        parent: None,
        frame: Frame {
            x: x + fx,
            y: y + fy,
            width,
            height,
        },
        style_of: fragment.style_of,
        margin: mode.physical(fragment.margin),
        padding: mode.physical(fragment.padding),
        content: [width, height],
        origin: [0.0, 0.0],
        paint,
        hidden: hidden || fragment.hidden,
        veiled: false,
    }
}

fn replaced(natural: (f32, f32), ratio: Option<f32>, known: Size<Option<f32>>) -> Size<f32> {
    let (natural_width, natural_height) = natural;
    let (width, height) = match (known.width, known.height) {
        (Some(width), Some(height)) => (width, height),
        (Some(width), None) => (
            width,
            ratio.map_or(natural_height, |ratio| layout_floor(width / ratio)),
        ),
        (None, Some(height)) => (
            ratio.map_or(natural_width, |ratio| layout_floor(height * ratio)),
            height,
        ),
        (None, None) => (natural_width, natural_height),
    };
    Size { width, height }
}

fn layout_floor(value: f32) -> f32 {
    (value * 64.0 + 1e-3).floor() / 64.0
}

fn replaced_natural(element: &crate::tree::Element, style: &ComputedStyle) -> Option<(f32, f32)> {
    let attribute = |name: &str, fallback: f32| {
        element
            .attr(name)
            .and_then(|value| {
                let digits: String = value
                    .trim_start()
                    .chars()
                    .take_while(char::is_ascii_digit)
                    .collect();
                digits.parse::<u32>().ok()
            })
            .map_or(fallback, |value| value as f32)
    };
    let loaded = element
        .natural_size(style)
        .filter(|&(width, height)| width > 0.0 && height > 0.0);
    match element.tag.as_str() {
        "canvas" => Some((attribute("width", 300.0), attribute("height", 150.0))),
        "video" => loaded.or(Some((300.0, 150.0))),
        "audio" => Some((300.0, 54.0)),
        _ => element.natural_size(style),
    }
}

fn vector(ratio: Option<f32>, known: Size<Option<f32>>, available: AvailableSpace) -> Size<f32> {
    let (width, height) = match (known.width, known.height, ratio) {
        (Some(width), Some(height), _) => (width, height),
        (Some(width), None, Some(ratio)) => (width, width / ratio),
        (Some(width), None, None) => (width, 150.0),
        (None, Some(height), Some(ratio)) => (height * ratio, height),
        (None, Some(height), None) => (300.0, height),
        (None, None, Some(ratio)) => {
            let fill = match available {
                AvailableSpace::Definite(width) => width,
                _ => 0.0,
            };
            (fill, fill / ratio)
        }
        (None, None, None) => (300.0, 150.0),
    };
    Size { width, height }
}

fn constrain(natural: (f32, f32), min: (f32, f32), max: (Option<f32>, Option<f32>)) -> (f32, f32) {
    let (w, h) = natural;
    let (min_w, min_h) = min;
    let (max_w, max_h) = (
        max.0.unwrap_or(f32::INFINITY),
        max.1.unwrap_or(f32::INFINITY),
    );
    let (wide, narrow, tall, short) = (w > max_w, w < min_w, h > max_h, h < min_h);
    match (wide, narrow, tall, short) {
        (true, _, true, _) if max_w / w <= max_h / h => (max_w, min_h.max(max_w * h / w)),
        (true, _, true, _) => (min_w.max(max_h * w / h), max_h),
        (_, true, _, true) if min_w / w <= min_h / h => (max_w.min(min_h * w / h), min_h),
        (_, true, _, true) => (min_w, max_h.min(min_w * h / w)),
        (_, true, true, _) => (min_w, max_h),
        (true, _, _, true) => (max_w, min_h),
        (true, _, _, _) => (max_w, min_h.max(max_w * h / w)),
        (_, true, _, _) => (min_w, max_h.min(min_w * h / w)),
        (_, _, true, _) => (min_w.max(max_h * w / h), max_h),
        (_, _, _, true) => (max_w.min(min_h * w / h), min_h),
        _ => (w, h),
    }
}

fn to_node(index: &usize) -> taffy::NodeId {
    taffy::NodeId::from(*index)
}

impl TraversePartialTree for Layout<'_> {
    type ChildIter<'b>
        = std::iter::Map<std::slice::Iter<'b, usize>, fn(&usize) -> taffy::NodeId>
    where
        Self: 'b;

    fn child_ids(&self, parent: taffy::NodeId) -> Self::ChildIter<'_> {
        self.state.boxes[usize::from(parent)]
            .children
            .iter()
            .map(to_node as fn(&usize) -> taffy::NodeId)
    }

    fn child_count(&self, parent: taffy::NodeId) -> usize {
        self.state.boxes[usize::from(parent)].children.len()
    }

    fn get_child_id(&self, parent: taffy::NodeId, index: usize) -> taffy::NodeId {
        taffy::NodeId::from(self.state.boxes[usize::from(parent)].children[index])
    }
}

impl TraverseTree for Layout<'_> {}

pub struct Container<'a>(&'a Style, bool);

impl taffy::CoreStyle for Container<'_> {
    type CustomIdent = String;

    fn box_generation_mode(&self) -> taffy::BoxGenerationMode {
        self.0.box_generation_mode()
    }
    fn is_block(&self) -> bool {
        self.0.is_block()
    }
    fn is_compressible_replaced(&self) -> bool {
        self.0.is_compressible_replaced()
    }
    fn is_replaced(&self) -> bool {
        self.0.is_replaced()
    }
    fn box_sizing(&self) -> taffy::BoxSizing {
        self.0.box_sizing()
    }
    fn direction(&self) -> taffy::Direction {
        self.0.direction()
    }
    fn overflow(&self) -> Point<taffy::Overflow> {
        self.0.overflow()
    }
    fn scrollbar_width(&self) -> f32 {
        self.0.scrollbar_width()
    }
    fn position(&self) -> TaffyPosition {
        self.0.position()
    }
    fn inset(&self) -> Rect<taffy::LengthPercentageAuto> {
        self.0.inset()
    }
    fn is_containing_block(&self) -> taffy::ContainingBlockClaims {
        let contained = self.0.contain.establishes_independent_formatting_context() || self.1;
        taffy::ContainingBlockClaims {
            absolute: contained || self.0.position.is_positioned(),
            fixed: contained,
        }
    }
    fn size(&self) -> Size<taffy::Dimension> {
        self.0.size()
    }
    fn min_size(&self) -> Size<taffy::LengthPercentageAuto> {
        self.0.min_size()
    }
    fn max_size(&self) -> Size<taffy::LengthPercentageAuto> {
        self.0.max_size()
    }
    fn aspect_ratio(&self) -> Option<f32> {
        self.0.aspect_ratio()
    }
    fn margin(&self) -> Rect<taffy::LengthPercentageAuto> {
        self.0.margin()
    }
    fn padding(&self) -> Rect<taffy::LengthPercentage> {
        self.0.padding()
    }
    fn border(&self) -> Rect<taffy::LengthPercentage> {
        self.0.border()
    }
    fn contain(&self) -> taffy::style::Contain {
        self.0.contain
    }
}

impl LayoutPartialTree for Layout<'_> {
    type CoreContainerStyle<'b>
        = Container<'b>
    where
        Self: 'b;
    type CustomIdent = String;

    fn get_core_container_style(&self, node: taffy::NodeId) -> Self::CoreContainerStyle<'_> {
        let node = &self.state.boxes[usize::from(node)];
        Container(&node.style, node.holds)
    }

    fn set_unrounded_layout(&mut self, node: taffy::NodeId, layout: &taffy::Layout) {
        self.state.boxes[usize::from(node)].layout = *layout;
    }

    fn compute_child_layout(&mut self, node: taffy::NodeId, inputs: LayoutInput) -> LayoutOutput {
        self.compute(usize::from(node), inputs, None)
    }

    fn resolve_calc_value(&self, val: CalcHandle, basis: f32) -> f32 {
        resolve_calc(val, basis)
    }
}

impl CacheTree for Layout<'_> {
    fn cache_get(&self, node: taffy::NodeId, input: &LayoutInput) -> Option<LayoutOutput> {
        if self.is_subgrid_layout(usize::from(node)) {
            return None;
        }
        let node = &self.state.boxes[usize::from(node)];
        if node.disturbed && input.run_mode == RunMode::PerformLayout {
            return None;
        }
        node.cache.get(input)
    }

    fn cache_store(&mut self, node: taffy::NodeId, input: &LayoutInput, output: LayoutOutput) {
        if self.is_subgrid_layout(usize::from(node)) {
            return;
        }
        self.state.boxes[usize::from(node)]
            .cache
            .store(input, output);
    }

    fn cache_clear(&mut self, node: taffy::NodeId) {
        self.clear(usize::from(node));
    }
}

impl LayoutContainingBlock for Layout<'_> {
    type OofItemStyle<'b>
        = &'b Style
    where
        Self: 'b;

    fn get_oof_item_style(&self, node: taffy::NodeId) -> Self::OofItemStyle<'_> {
        self.item_style(usize::from(node))
    }

    fn layout_oof_child(
        &mut self,
        containing_block: taffy::NodeId,
        candidate: taffy::tree::OofCandidate,
        area_size: Size<f32>,
        area_offset: Point<f32>,
        direction: taffy::Direction,
        container_overflow: Point<taffy::style::Overflow>,
        grid_owner: Option<taffy::NodeId>,
    ) -> taffy::compute::OofBoxLayout {
        self.layout_oof(
            usize::from(containing_block),
            candidate,
            area_size,
            area_offset,
            direction,
            container_overflow,
            grid_owner,
        )
    }

    fn clear_hoisted_children(&mut self, node: taffy::NodeId) {
        let b = usize::from(node);
        if !self.state.boxes[b].hoisted.is_empty() {
            self.state.rehoisted.push(b);
        }
        self.state.boxes[b].hoisted.clear();
    }

    fn add_hoisted_children(&mut self, node: taffy::NodeId, hoisted: &[taffy::NodeId]) {
        let b = usize::from(node);
        if !hoisted.is_empty() {
            self.state.rehoisted.push(b);
        }
        self.state.boxes[b]
            .hoisted
            .extend(hoisted.iter().map(|&id| usize::from(id)));
    }

    fn get_detailed_layout_info(&self, node: taffy::NodeId) -> &DetailedLayoutInfo {
        &self.state.boxes[usize::from(node)].detailed
    }
}

impl LayoutBlockContainer for Layout<'_> {
    type BlockContainerStyle<'b>
        = &'b Style
    where
        Self: 'b;
    type BlockItemStyle<'b>
        = &'b Style
    where
        Self: 'b;

    fn get_block_container_style(&self, node: taffy::NodeId) -> Self::BlockContainerStyle<'_> {
        &self.state.boxes[usize::from(node)].style
    }

    fn get_block_child_style(&self, child: taffy::NodeId) -> Self::BlockItemStyle<'_> {
        self.item_style(usize::from(child))
    }

    fn compute_block_child_layout(
        &mut self,
        node: taffy::NodeId,
        inputs: LayoutInput,
        block: Option<&mut BlockContext<'_>>,
    ) -> LayoutOutput {
        self.compute(usize::from(node), inputs, block)
    }
}

impl LayoutFlexboxContainer for Layout<'_> {
    type FlexboxContainerStyle<'b>
        = &'b Style
    where
        Self: 'b;
    type FlexboxItemStyle<'b>
        = &'b Style
    where
        Self: 'b;

    fn get_flexbox_container_style(&self, node: taffy::NodeId) -> Self::FlexboxContainerStyle<'_> {
        &self.state.boxes[usize::from(node)].style
    }

    fn get_flexbox_child_style(&self, child: taffy::NodeId) -> Self::FlexboxItemStyle<'_> {
        self.item_style(usize::from(child))
    }
}

impl Layout<'_> {
    fn is_subgrid_layout(&self, b: usize) -> bool {
        self.subgrid.as_ref().is_some_and(|(at, _)| *at == b)
    }
}

impl LayoutGridContainer for Layout<'_> {
    type GridContainerStyle<'b>
        = &'b Style
    where
        Self: 'b;
    type GridItemStyle<'b>
        = &'b Style
    where
        Self: 'b;

    fn get_grid_container_style(&self, node: taffy::NodeId) -> Self::GridContainerStyle<'_> {
        &self.state.boxes[usize::from(node)].style
    }

    fn get_grid_child_style(&self, child: taffy::NodeId) -> Self::GridItemStyle<'_> {
        self.item_style(usize::from(child))
    }

    fn compute_grid_child_layout(
        &mut self,
        node: taffy::NodeId,
        inputs: LayoutInput,
        subgrid: Option<&taffy::SubgridContext>,
    ) -> LayoutOutput {
        let b = usize::from(node);
        let Some(subgrid) = subgrid else {
            return self.compute(b, inputs, None);
        };
        let outer = self.subgrid.replace((b, subgrid.clone()));
        let output = self.compute(b, inputs, None);
        self.subgrid = outer;
        self.state.boxes[b].cache.mark_uncached_result();
        output
    }

    fn set_detailed_grid_info(&mut self, node: taffy::NodeId, info: DetailedGridInfo) {
        let node = &mut self.state.boxes[usize::from(node)];
        node.detailed = DetailedLayoutInfo::Grid(Box::new(info));
        if let Some(rare) = node.rare.as_mut() {
            rare.grown.clear();
        }
    }
}
