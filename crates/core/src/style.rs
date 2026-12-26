use rustc_hash::FxHashMap as HashMap;
use std::cmp::Ordering;
use std::rc::Rc;

use cssparser::ToCss;
use cssparser::{ParseError, Parser, Token};
use selectors::context::{
    MatchingContext, MatchingForInvalidation, MatchingMode, NeedsSelectorFlags, QuirksMode,
    SelectorCaches,
};
use selectors::matching::matches_selector;
use taffy::style::{
    AlignContent, AlignItems, BoxSizing, FlexDirection, FlexWrap, JustifyContent, Overflow,
};

use crate::anchored;
use crate::computed;
use crate::container::{self, Lookup};
use crate::css::{self, Declaration, Key, Registration, Rule, Sheet};
use crate::generated::{self, Generated};
use crate::grid::{self, Grid};
use crate::motion::{self, Motion};
use crate::multicol::{self, Multicol};
use crate::paint::{self, Paint};
use crate::select::{El, PseudoElement};
use crate::snap::{self, Snap};
use crate::svg::{self, Svg};
use crate::theme::Native;
use crate::tree::{NodeId, Pseudo};
use crate::typography::{self, Typography};
use crate::values::{self, ColorValue, Len, Rgba, Units};
use crate::variant::{self, Variant};
use crate::vars::Vars;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Env {
    pub width: f32,
    pub height: f32,
    pub font_scale: f32,
    pub dark: bool,
    pub hover: bool,
    pub coarse_pointer: bool,
    pub any_hover: bool,
    pub any_fine_pointer: bool,
    pub reduced_motion: bool,
    pub more_contrast: bool,
    pub reduced_transparency: bool,
    pub inverted_colors: bool,
    pub high_dynamic_range: bool,
    pub safe_area: [f32; 4],
    pub scale: f32,
    pub profile: Profile,
    pub fit: crate::viewport::Fit,
    pub keyboard: [f32; 4],
    pub mode: Mode,
    pub print: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Mode {
    #[default]
    NoQuirks,
    LimitedQuirks,
    Quirks,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Profile {
    Android,
    Ios,
}

impl Profile {
    pub const fn name(self) -> &'static str {
        match self {
            Self::Android => "android",
            Self::Ios => "ios",
        }
    }
}

impl Default for Env {
    fn default() -> Self {
        Self {
            width: 390.0,
            height: 844.0,
            font_scale: 1.0,
            dark: false,
            hover: false,
            coarse_pointer: true,
            any_hover: false,
            any_fine_pointer: false,
            reduced_motion: false,
            more_contrast: false,
            reduced_transparency: false,
            inverted_colors: false,
            high_dynamic_range: false,
            safe_area: [0.0; 4],
            scale: 1.0,
            fit: crate::viewport::Fit::Auto,
            keyboard: [0.0; 4],
            mode: Mode::NoQuirks,
            print: false,
            profile: if cfg!(target_os = "ios") {
                Profile::Ios
            } else {
                Profile::Android
            },
        }
    }
}

impl Env {
    pub fn medium(&self) -> f32 {
        (16.0 * self.font_scale).round()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Display {
    None,
    Contents,
    Block,
    Inline,
    InlineBlock,
    Flex,
    InlineFlex,
    Grid,
    InlineGrid,
    WebkitBox,
    WebkitInlineBox,
    Table,
    InlineTable,
    TableRowGroup,
    TableHeaderGroup,
    TableFooterGroup,
    TableRow,
    TableCell,
    TableCaption,
    TableColumn,
    TableColumnGroup,
    Ruby,
    RubyText,
}

impl Display {
    pub fn is_inline_level(self) -> bool {
        matches!(
            self,
            Self::Inline
                | Self::InlineBlock
                | Self::InlineFlex
                | Self::InlineGrid
                | Self::InlineTable
                | Self::WebkitInlineBox
                | Self::Ruby
        )
    }

    pub fn is_table(self) -> bool {
        matches!(self, Self::Table | Self::InlineTable)
    }

    pub fn is_table_part(self) -> bool {
        matches!(
            self,
            Self::TableRowGroup
                | Self::TableHeaderGroup
                | Self::TableFooterGroup
                | Self::TableRow
                | Self::TableCell
                | Self::TableCaption
                | Self::TableColumn
                | Self::TableColumnGroup
        )
    }

    pub fn is_row_group(self) -> bool {
        matches!(
            self,
            Self::TableRowGroup | Self::TableHeaderGroup | Self::TableFooterGroup
        )
    }

    fn keyword(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Contents => "contents",
            Self::Block => "block",
            Self::Inline => "inline",
            Self::InlineBlock => "inline-block",
            Self::Flex => "flex",
            Self::InlineFlex => "inline-flex",
            Self::Grid => "grid",
            Self::InlineGrid => "inline-grid",
            Self::WebkitBox => "-webkit-box",
            Self::WebkitInlineBox => "-webkit-inline-box",
            Self::Table => "table",
            Self::InlineTable => "inline-table",
            Self::TableRowGroup => "table-row-group",
            Self::TableHeaderGroup => "table-header-group",
            Self::TableFooterGroup => "table-footer-group",
            Self::TableRow => "table-row",
            Self::TableCell => "table-cell",
            Self::TableCaption => "table-caption",
            Self::TableColumn => "table-column",
            Self::TableColumnGroup => "table-column-group",
            Self::Ruby => "ruby",
            Self::RubyText => "ruby-text",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Float {
    None,
    Left,
    Right,
    InlineStart,
    InlineEnd,
    Both,
}

impl Float {
    const NAMES: [&str; 6] = [
        "none",
        "left",
        "right",
        "inline-start",
        "inline-end",
        "both",
    ];
    const ALL: [Self; 6] = [
        Self::None,
        Self::Left,
        Self::Right,
        Self::InlineStart,
        Self::InlineEnd,
        Self::Both,
    ];

    pub fn name(self) -> &'static str {
        Self::NAMES[self as usize]
    }

    fn parse(value: &str, clear: bool) -> Option<Self> {
        let index = Self::NAMES.iter().position(|name| *name == value)?;
        (clear || index < 5).then_some(Self::ALL[index])
    }

    pub fn physical(self, rtl: bool) -> Self {
        match (self, rtl) {
            (Self::InlineStart, false) | (Self::InlineEnd, true) => Self::Left,
            (Self::InlineStart, true) | (Self::InlineEnd, false) => Self::Right,
            (other, _) => other,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum ShapeOutside {
    Shape(crate::shape::ClipShape, bool),
    Image(paint::Image),
}

impl ShapeOutside {
    fn parse(value: &str, units: &Units, dark: bool) -> Option<Option<Rc<Self>>> {
        if value == "none" {
            return Some(None);
        }
        if let Some(image) = paint::image(value, units, dark)
            && image != paint::Image::None
        {
            return Some(Some(Rc::new(Self::Image(image))));
        }
        let shape = crate::shape::parse(value, units)?;
        if shape.reference > 3 {
            return None;
        }
        let boxed = value.split_whitespace().any(|word| {
            crate::shape::BOXES
                .iter()
                .any(|name| name.eq_ignore_ascii_case(word))
        });
        Some(Some(Rc::new(Self::Shape(shape, boxed))))
    }

    fn css(&self, current: values::Rgba) -> String {
        match self {
            Self::Image(image) => paint::image_css(image, current),
            Self::Shape(shape, boxed) => {
                let mut out = shape
                    .shape
                    .as_ref()
                    .map(crate::shape::Shape::css)
                    .unwrap_or_default();
                if *boxed && (out.is_empty() || shape.reference != 3) {
                    if !out.is_empty() {
                        out.push(' ');
                    }
                    out.push_str(crate::shape::BOXES[usize::from(shape.reference)]);
                }
                out
            }
        }
    }

    pub fn reference(&self) -> u8 {
        match self {
            Self::Shape(shape, true) => shape.reference,
            Self::Shape(_, false) => 3,
            Self::Image(_) => 2,
        }
    }
}

macro_rules! keywords {
    ($name:ident { $($variant:ident = $text:literal),+ $(,)? }) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        pub enum $name {
            $($variant),+
        }

        impl $name {
            pub fn name(self) -> &'static str {
                match self {
                    $(Self::$variant => $text),+
                }
            }

            fn parse(value: &str) -> Option<Self> {
                match value {
                    $($text => Some(Self::$variant),)+
                    _ => None,
                }
            }
        }
    };
}

keywords!(ReadingFlow {
    Normal = "normal",
    FlexVisual = "flex-visual",
    FlexFlow = "flex-flow",
    GridRows = "grid-rows",
    GridColumns = "grid-columns",
    GridOrder = "grid-order",
    SourceOrder = "source-order",
});

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MarkerGroup {
    pub after: bool,
    pub tabs: bool,
}

impl MarkerGroup {
    fn parse(value: &str) -> Option<Option<Self>> {
        let lowered = value.to_ascii_lowercase();
        let mut words = lowered.split_ascii_whitespace();
        let after = match words.next()? {
            "none" => return words.next().is_none().then_some(None),
            "before" => false,
            "after" => true,
            _ => return None,
        };
        let tabs = match words.next() {
            None | Some("links") => false,
            Some("tabs") => true,
            Some(_) => return None,
        };
        words.next().is_none().then_some(Some(Self { after, tabs }))
    }

    fn to_css(self) -> String {
        format!(
            "{} {}",
            if self.after { "after" } else { "before" },
            if self.tabs { "tabs" } else { "links" }
        )
    }
}

keywords!(Collapse {
    Collapse = "collapse",
    Preserve = "preserve",
    PreserveBreaks = "preserve-breaks",
    BreakSpaces = "break-spaces",
});

keywords!(WrapStyle {
    Auto = "auto",
    Balance = "balance",
    Pretty = "pretty",
    Stable = "stable",
});

keywords!(LineBreak {
    Auto = "auto",
    Loose = "loose",
    Normal = "normal",
    Strict = "strict",
    Anywhere = "anywhere",
    AfterWhiteSpace = "after-white-space",
});

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Position {
    Static,
    Relative,
    Absolute,
    Fixed,
    Sticky,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BorderStyle {
    None,
    Hidden,
    Solid,
    Dashed,
    Dotted,
    Double,
    Groove,
    Ridge,
    Inset,
    Outset,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextAlign {
    Start,
    End,
    Left,
    Right,
    Center,
    WebkitCenter,
    WebkitLeft,
    WebkitRight,
    Justify,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum LineHeight {
    Normal,
    Number(f32),
    Px(f32),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WhiteSpace {
    pub collapse: Collapse,
    pub wrap: bool,
}

impl WhiteSpace {
    pub const NORMAL: Self = Self {
        collapse: Collapse::Collapse,
        wrap: true,
    };
    pub const PRE: Self = Self {
        collapse: Collapse::Preserve,
        wrap: false,
    };

    pub fn collapses(self) -> bool {
        matches!(self.collapse, Collapse::Collapse | Collapse::PreserveBreaks)
    }

    pub fn keeps_newlines(self) -> bool {
        self.collapse != Collapse::Collapse
    }

    pub fn css(self) -> String {
        match (self.collapse, self.wrap) {
            (Collapse::Collapse, true) => "normal".to_owned(),
            (Collapse::Collapse, false) => "nowrap".to_owned(),
            (Collapse::Preserve, true) => "pre-wrap".to_owned(),
            (Collapse::Preserve, false) => "pre".to_owned(),
            (Collapse::PreserveBreaks, true) => "pre-line".to_owned(),
            (Collapse::BreakSpaces, true) => "break-spaces".to_owned(),
            (collapse, false) => format!("{} nowrap", collapse.name()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UnicodeBidi {
    Normal,
    Embed,
    Isolate,
    BidiOverride,
    IsolateOverride,
    Plaintext,
}

impl UnicodeBidi {
    const KEYWORDS: [(&str, Self); 6] = [
        ("normal", Self::Normal),
        ("embed", Self::Embed),
        ("isolate", Self::Isolate),
        ("bidi-override", Self::BidiOverride),
        ("isolate-override", Self::IsolateOverride),
        ("plaintext", Self::Plaintext),
    ];
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum VerticalAlign {
    Baseline,
    Sub,
    Super,
    TextTop,
    TextBottom,
    Middle,
    Top,
    Bottom,
    Length(Len),
}

impl VerticalAlign {
    const KEYWORDS: [(&str, Self); 8] = [
        ("baseline", Self::Baseline),
        ("sub", Self::Sub),
        ("super", Self::Super),
        ("text-top", Self::TextTop),
        ("text-bottom", Self::TextBottom),
        ("middle", Self::Middle),
        ("top", Self::Top),
        ("bottom", Self::Bottom),
    ];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OverflowWrap {
    Normal,
    BreakWord,
    Anywhere,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WordBreak {
    Normal,
    BreakAll,
    KeepAll,
    BreakWord,
    AutoPhrase,
}

pub mod numeric {
    pub const LINING: u8 = 1;
    pub const OLDSTYLE: u8 = 2;
    pub const PROPORTIONAL: u8 = 4;
    pub const TABULAR: u8 = 8;
    pub const SLASHED_ZERO: u8 = 16;
    pub const DIAGONAL: u8 = 32;
    pub const STACKED: u8 = 64;
    pub const ORDINAL: u8 = 128;
    pub const KEYWORDS: [(&str, u8); 8] = [
        ("lining-nums", LINING),
        ("oldstyle-nums", OLDSTYLE),
        ("proportional-nums", PROPORTIONAL),
        ("tabular-nums", TABULAR),
        ("diagonal-fractions", DIAGONAL),
        ("stacked-fractions", STACKED),
        ("ordinal", ORDINAL),
        ("slashed-zero", SLASHED_ZERO),
    ];
    pub const GROUPS: [u8; 5] = [
        LINING | OLDSTYLE,
        PROPORTIONAL | TABULAR,
        DIAGONAL | STACKED,
        ORDINAL,
        SLASHED_ZERO,
    ];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextTransform {
    None,
    Uppercase,
    Lowercase,
    Capitalize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Placeholder {
    pub color: Rgba,
    pub font_size: f32,
    pub font_weight: f32,
    pub italic: bool,
    pub font_family: Rc<str>,
    pub letter_spacing: f32,
}

impl Placeholder {
    pub fn of(style: &ComputedStyle) -> Self {
        Self {
            color: Rgba {
                a: style.color.a * style.opacity,
                ..style.color
            },
            font_size: style.font_size,
            font_weight: style.font_weight,
            italic: style.italic,
            font_family: style.font_family.clone(),
            letter_spacing: style.letter_spacing,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct Flow(pub Option<Rc<ComputedStyle>>);

impl PartialEq for Flow {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

pub type CustomHighlight = (u32, [Option<Rgba>; 2]);

#[derive(Debug, Clone, PartialEq)]
pub struct ComputedStyle {
    pub placeholder: Option<Rc<Placeholder>>,
    pub highlight: Option<Rc<[Option<Rgba>; 2]>>,
    pub custom_highlights: Option<Rc<[CustomHighlight]>>,
    pub display: Display,
    pub position: Position,
    pub float: Float,
    pub clear: Float,
    pub flow_root: bool,
    pub inline_level: bool,
    pub ruby: bool,
    pub inset: [Option<Len>; 4],
    pub width: Option<Len>,
    pub height: Option<Len>,
    pub min_width: Option<Len>,
    pub min_height: Option<Len>,
    pub max_width: Option<Len>,
    pub max_height: Option<Len>,
    pub content_size: [Option<ContentSize>; 7],
    pub margin: [Option<Len>; 4],
    pub padding: [Len; 4],
    pub border_width: [f32; 4],
    pub border_style: [BorderStyle; 4],
    pub border_color: [ColorValue; 4],
    pub border_radius: [[Len; 2]; 4],
    pub box_sizing: BoxSizing,
    pub flex_direction: FlexDirection,
    pub flex_wrap: FlexWrap,
    pub flex_grow: f32,
    pub flex_shrink: f32,
    pub flex_basis: Option<Len>,
    pub flex_basis_percent: bool,
    pub justify_content: JustifyContent,
    pub align_items: AlignItems,
    pub align_self: Option<AlignItems>,
    pub align_content: AlignContent,
    pub justify_items: AlignItems,
    pub justify_self: Option<AlignItems>,
    pub spelling: [Spelling; 6],
    pub row_gap: Option<Len>,
    pub column_gap: Option<Len>,
    pub overflow_x: Overflow,
    pub overflow_y: Overflow,
    pub given_overflow: Option<[Overflow; 2]>,
    pub overflow_auto: [bool; 2],
    pub aspect_ratio: Option<[f32; 2]>,
    pub aspect_auto: bool,
    pub object_fit: ObjectFit,
    pub object_position: [Len; 2],
    pub z_index: Option<i32>,
    pub order: i32,
    pub reading_flow: ReadingFlow,
    pub reading_order: i32,
    pub scroll_marker_group: Option<MarkerGroup>,
    pub scroll_target_group: bool,
    pub shape_outside: Option<Rc<ShapeOutside>>,
    pub shape_margin: Len,
    pub clip: Option<[Option<f32>; 4]>,
    pub shape_image_threshold: f32,
    pub opacity: f32,
    pub zoom: f32,
    pub effective_zoom: f32,
    pub background_color: ColorValue,
    pub color: Rgba,
    pub font_keyword: Option<(u8, f32)>,
    pub font_size: f32,
    pub font_weight: f32,
    pub italic: bool,
    pub oblique: Option<Option<f32>>,
    pub font_family: Rc<str>,
    pub declared_family: Option<Rc<str>>,
    pub font_blocked: bool,
    pub line_height: LineHeight,
    pub text_align: TextAlign,
    pub border_collapse: bool,
    pub border_spacing: [f32; 2],
    pub table_fixed: bool,
    pub caption_bottom: bool,
    pub empty_cells_hide: bool,
    pub visible: bool,
    pub white_space: WhiteSpace,
    pub text_wrap_style: WrapStyle,
    pub line_break: LineBreak,
    pub letter_spacing: f32,
    pub text_transform: TextTransform,
    pub rtl: bool,
    pub unicode_bidi: UnicodeBidi,
    pub vertical_align: VerticalAlign,
    pub text_indent: Len,
    pub text_indent_hanging: bool,
    pub text_indent_each_line: bool,
    pub word_spacing: f32,
    pub overflow_wrap: OverflowWrap,
    pub word_break: WordBreak,
    pub ellipsis: bool,
    pub overlay: bool,
    pub baseline_source: u8,
    pub timeline_scope: Option<Rc<[Rc<str>]>>,
    pub ellipsis_text: Option<Rc<str>>,
    pub text_box_trim: [bool; 2],
    pub text_box_edge: Option<[u8; 2]>,
    pub overflow_anchor: bool,
    pub line_clamp: Option<u32>,
    pub box_orient_vertical: bool,
    pub box_flex: f32,
    pub box_ordinal_group: u32,
    pub box_pack: u8,
    pub box_align: u8,
    pub box_reverse: bool,
    pub numeric: u8,
    pub font_features: Rc<str>,
    pub font_variations: Rc<str>,
    pub font_stretch: f32,
    pub optical_sizing: bool,
    pub font_settings: Rc<str>,
    pub language: Rc<str>,
    pub variant: Variant,
    pub appearance: bool,
    pub appearance_keyword: u8,
    pub accent_color: Option<ColorValue>,
    pub caret_color: Option<ColorValue>,
    pub print_exact: bool,
    pub author_box: bool,
    pub quirky_margins: [bool; 2],
    pub color_scheme: u8,
    pub color_scheme_css: Option<Rc<str>>,
    pub dark: bool,
    pub text_decoration_line: u8,
    pub text_decoration_style: u8,
    pub text_decoration_color: ColorValue,
    pub text_decoration_thickness: Thickness,
    pub text_decoration_inset: Option<[Len; 2]>,
    pub decoration_font: FontBox,
    pub decoration: Decoration,
    pub container_type: u8,
    pub container_name: Rc<str>,
    pub view_transition_name: Rc<str>,
    pub view_transition_class: Rc<str>,
    pub view_transition_group: Rc<str>,
    pub view_transition_scope: bool,
    pub contain: u8,
    pub contain_intrinsic: [container::Intrinsic; 2],
    pub content_visibility: u8,
    pub skipped: bool,
    pub transition_scope: bool,
    pub unrendered: bool,
    pub locked: bool,
    pub grid: Rc<Grid>,
    pub paint: Rc<Paint>,
    pub motion: Rc<Motion>,
    pub svg: Rc<Svg>,
    pub text: Rc<Typography>,
    pub generated: Rc<Generated>,
    pub collapse: bool,
    pub pointer_events: u8,
    pub touch_action: u8,
    pub field_sizing_content: bool,
    pub initial_letter: Option<crate::letter::InitialLetter>,
    pub user_select: u8,
    pub user_modify: u8,
    pub user_drag: u8,
    pub snap: Rc<Snap>,
    pub multicol: Rc<Multicol>,
    pub anchoring: Rc<anchored::Anchoring>,
    pub vars: Rc<Vars>,
    pub explicit_inherit: bool,
    pub declares_independent: u8,
    pub var_refs: VarRefs,
    pub inert: Rc<Vec<(&'static str, String)>>,
    pub flow: Flow,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct VarRefs(u128);

impl PartialEq for VarRefs {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

impl VarRefs {
    fn add(&mut self, name: &str) {
        use std::hash::{Hash, Hasher};
        if name.is_empty() {
            return;
        }
        let mut hasher = rustc_hash::FxHasher::default();
        name.hash(&mut hasher);
        let hash = hasher.finish();
        self.0 |= (1 << (hash & 127)) | (1 << ((hash >> 7) & 127));
    }

    fn scan(&mut self, value: &str, registered: &HashMap<String, Registration>) {
        let mut rest = value;
        while let Some(at) = rest.find("var(") {
            rest = rest[at + 4..].trim_start();
            let end = rest
                .find(|c: char| c == ',' || c == ')' || c.is_whitespace())
                .unwrap_or(rest.len());
            if !registered.contains_key(&rest[..end]) {
                self.add(&rest[..end]);
            }
            rest = &rest[end..];
        }
    }

    fn meets(self, other: Self) -> bool {
        self.0 & other.0 != 0
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Independent {
    pointer_events: Option<u8>,
    visibility: Option<(bool, bool)>,
}

impl Independent {
    const POINTER_EVENTS: u8 = 1;
    const VISIBILITY: u8 = 2;

    pub fn between(previous: &ComputedStyle, style: &ComputedStyle) -> Option<Self> {
        let visibility = (style.visible, style.collapse);
        let change = Self {
            pointer_events: (previous.pointer_events != style.pointer_events)
                .then_some(style.pointer_events),
            visibility: ((previous.visible, previous.collapse) != visibility).then_some(visibility),
        };
        (change.pointer_events.is_some() || change.visibility.is_some()).then_some(change)
    }

    pub fn applied(self, style: &ComputedStyle) -> ComputedStyle {
        let mut style = style.clone();
        self.set(&mut style, 0);
        style
    }

    pub fn inherit(self, style: &mut ComputedStyle) -> bool {
        let declared = style.declares_independent;
        self.set(style, declared)
    }

    fn set(self, style: &mut ComputedStyle, declared: u8) -> bool {
        let mut changed = false;
        if let Some(value) = self.pointer_events
            && declared & Self::POINTER_EVENTS == 0
            && style.pointer_events != value
        {
            style.pointer_events = value;
            changed = true;
        }
        if let Some((visible, collapse)) = self.visibility
            && declared & Self::VISIBILITY == 0
            && (style.visible, style.collapse) != (visible, collapse)
        {
            style.visible = visible;
            style.collapse = collapse;
            changed = true;
        }
        changed
    }
}

pub enum VarsChange {
    Unchanged,
    Changed(Rc<ChangedVars>),
    Full,
}

pub struct ChangedVars {
    resets: bool,
    shares: bool,
    names: Rc<[String]>,
    refs: VarRefs,
    before: Rc<Vars>,
    after: Rc<Vars>,
}

impl VarsChange {
    pub fn between(
        previous: &ComputedStyle,
        style: &ComputedStyle,
        initial: &ComputedStyle,
        registered: &HashMap<String, Registration>,
    ) -> Self {
        if previous.display != style.display
            || previous.container_type != style.container_type
            || previous.container_name != style.container_name
        {
            return Self::Full;
        }
        let mut inherited = ComputedStyle::inheriting(previous, initial);
        inherited.vars = style.vars.clone();
        if inherited != ComputedStyle::inheriting(style, initial) {
            return Self::Full;
        }
        if Rc::ptr_eq(&previous.vars, &style.vars) {
            return Self::Unchanged;
        }
        let names = previous.vars.changed(&style.vars);
        let mut refs = VarRefs::default();
        let mut inheriting = Vec::new();
        let mut shares = true;
        for name in names {
            match registered.get(&name) {
                Some(registration) if !registration.inherits => shares = false,
                Some(_) => return Self::Full,
                None => {
                    refs.add(&name);
                    inheriting.push(name);
                }
            }
        }
        if inheriting.is_empty() {
            return Self::Unchanged;
        }
        let mut unchanged = previous.clone();
        unchanged.vars = style.vars.clone();
        Self::Changed(Rc::new(ChangedVars {
            resets: unchanged != *style,
            shares,
            names: Rc::from(inheriting),
            refs,
            before: previous.vars.clone(),
            after: style.vars.clone(),
        }))
    }
}

impl ChangedVars {
    pub fn reads(&self, refs: VarRefs) -> bool {
        self.refs.meets(refs)
    }

    pub fn resets(&self) -> bool {
        self.resets
    }

    pub fn mentioned<'a>(&self, mut texts: impl Iterator<Item = &'a str>) -> bool {
        texts.any(|text| self.names.iter().any(|name| text.contains(name.as_str())))
    }

    pub fn inherit(&self, style: &mut ComputedStyle) -> Option<Option<Rc<Self>>> {
        if (self.resets && style.explicit_inherit) || style.var_refs.meets(self.refs) {
            return None;
        }
        let vars = if self.shares && Rc::ptr_eq(&style.vars, &self.before) {
            self.after.clone()
        } else {
            let mut vars = (*style.vars).clone();
            for name in self.names.iter() {
                match self.after.get(name) {
                    Some(value) => vars.insert(name.clone(), value.clone()),
                    None => vars.remove(name),
                };
            }
            if self
                .names
                .iter()
                .all(|name| vars.get(name) == style.vars.get(name))
            {
                return Some(None);
            }
            Rc::new(vars)
        };
        let before = std::mem::replace(&mut style.vars, vars);
        Some(Some(Rc::new(Self {
            resets: false,
            shares: true,
            names: self.names.clone(),
            refs: self.refs,
            before,
            after: style.vars.clone(),
        })))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ObjectFit {
    Fill,
    Contain,
    Cover,
    None,
    ScaleDown,
}

impl ObjectFit {
    pub const KEYWORDS: [(&str, Self); 5] = [
        ("fill", Self::Fill),
        ("contain", Self::Contain),
        ("cover", Self::Cover),
        ("none", Self::None),
        ("scale-down", Self::ScaleDown),
    ];
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Thickness {
    Auto,
    FromFont,
    Len(Len),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FontBox {
    pub size: f32,
    pub ascent: f32,
    pub layout_ascent: f32,
    pub descent: f32,
    pub underline: Option<[f32; 2]>,
}

impl FontBox {
    pub const NONE: Self = Self {
        size: 0.0,
        ascent: 0.0,
        layout_ascent: 0.0,
        descent: 0.0,
        underline: None,
    };

    pub fn of(style: &ComputedStyle, measurer: &dyn crate::text::TextMeasurer) -> Self {
        let measured = measurer.measure("", style);
        let total = measured.float_ascent + measured.descent;
        Self {
            size: style.font_size,
            ascent: measured.float_ascent,
            layout_ascent: measured.ascent,
            descent: if total > 0.0 {
                style.font_size * measured.descent / total
            } else {
                0.0
            },
            underline: (measured.underline_thickness > 0.0)
                .then_some([measured.underline_position, measured.underline_thickness]),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Applied {
    pub lines: u8,
    pub style: u8,
    pub color: Rgba,
    pub thickness: f32,
    pub rounded: bool,
    pub offset: Option<f32>,
    pub position: u8,
    pub inset: Option<[f32; 2]>,
    pub font: FontBox,
}

impl Applied {
    pub const NONE: Self = Self {
        lines: 0,
        style: 0,
        color: Rgba::TRANSPARENT,
        thickness: 0.0,
        rounded: false,
        offset: None,
        position: 0,
        inset: Some([0.0; 2]),
        font: FontBox::NONE,
    };
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Decoration {
    pub lines: u8,
    pub applied: [Applied; Decoration::DEPTH],
}

impl Decoration {
    pub const DEPTH: usize = 3;
    pub const NONE: Self = Self {
        lines: 0,
        applied: [Applied::NONE; Self::DEPTH],
    };
    pub const UNDERLINE: u8 = 1;
    pub const OVERLINE: u8 = 2;
    pub const LINE_THROUGH: u8 = 4;
    pub const BLINK: u8 = 8;
    pub const SPELLING_ERROR: u8 = 16;
    pub const GRAMMAR_ERROR: u8 = 32;
    const LINES: [(u8, &'static str); 6] = [
        (Self::UNDERLINE, "underline"),
        (Self::OVERLINE, "overline"),
        (Self::LINE_THROUGH, "line-through"),
        (Self::BLINK, "blink"),
        (Self::SPELLING_ERROR, "spelling-error"),
        (Self::GRAMMAR_ERROR, "grammar-error"),
    ];
    const STYLES: [&'static str; 5] = ["solid", "double", "dotted", "dashed", "wavy"];
}

impl ComputedStyle {
    pub fn shown(&self) -> bool {
        self.visible && !self.unrendered
    }

    pub fn initial(env: &Env) -> Self {
        Self {
            display: Display::Inline,
            position: Position::Static,
            float: Float::None,
            clear: Float::None,
            flow_root: false,
            inline_level: false,
            ruby: false,
            inset: [None; 4],
            width: None,
            height: None,
            min_width: None,
            min_height: None,
            max_width: None,
            max_height: None,
            content_size: [None; 7],
            margin: [Some(Len::ZERO); 4],
            padding: [Len::ZERO; 4],
            border_width: [3.0; 4],
            border_style: [BorderStyle::None; 4],
            border_color: [ColorValue::Current; 4],
            border_radius: [[Len::ZERO; 2]; 4],
            box_sizing: BoxSizing::ContentBox,
            flex_direction: FlexDirection::Row,
            flex_wrap: FlexWrap::NoWrap,
            flex_grow: 0.0,
            flex_shrink: 1.0,
            flex_basis: None,
            flex_basis_percent: false,
            justify_content: JustifyContent::NORMAL,
            align_items: AlignItems::NORMAL,
            align_self: None,
            align_content: AlignContent::NORMAL,
            justify_items: AlignItems::NORMAL,
            justify_self: None,
            spelling: [Spelling::Plain; 6],
            row_gap: None,
            column_gap: None,
            overflow_x: Overflow::Visible,
            overflow_y: Overflow::Visible,
            given_overflow: None,
            overflow_auto: [false; 2],
            aspect_ratio: None,
            aspect_auto: false,
            object_fit: ObjectFit::Fill,
            object_position: [Len {
                px: 0.0,
                pct: 50.0,
                expr: 0,
            }; 2],
            placeholder: None,
            highlight: None,
            custom_highlights: None,
            z_index: None,
            order: 0,
            reading_flow: ReadingFlow::Normal,
            scroll_marker_group: None,
            scroll_target_group: false,
            reading_order: 0,
            shape_outside: None,
            shape_margin: Len::ZERO,
            clip: None,
            shape_image_threshold: 0.0,
            opacity: 1.0,
            zoom: 1.0,
            effective_zoom: 1.0,
            background_color: ColorValue::Rgba(Rgba::TRANSPARENT),
            color: Rgba::BLACK,
            font_size: env.medium(),
            font_keyword: Some((MEDIUM_KEYWORD, 1.0)),
            font_weight: 400.0,
            italic: false,
            oblique: None,
            font_family: Rc::from(""),
            declared_family: None,
            font_blocked: false,
            line_height: LineHeight::Normal,
            text_align: TextAlign::Start,
            border_collapse: false,
            border_spacing: [0.0; 2],
            table_fixed: false,
            caption_bottom: false,
            empty_cells_hide: false,
            visible: true,
            white_space: WhiteSpace::NORMAL,
            text_wrap_style: WrapStyle::Auto,
            line_break: LineBreak::Auto,
            letter_spacing: 0.0,
            text_transform: TextTransform::None,
            rtl: false,
            unicode_bidi: UnicodeBidi::Normal,
            vertical_align: VerticalAlign::Baseline,
            text_indent: Len::ZERO,
            text_indent_hanging: false,
            text_indent_each_line: false,
            word_spacing: 0.0,
            overflow_wrap: OverflowWrap::Normal,
            word_break: WordBreak::Normal,
            ellipsis: false,
            overlay: false,
            baseline_source: 0,
            timeline_scope: None,
            ellipsis_text: None,
            text_box_trim: [false; 2],
            text_box_edge: None,
            overflow_anchor: true,
            line_clamp: None,
            box_orient_vertical: false,
            box_flex: 0.0,
            box_ordinal_group: 1,
            box_pack: 0,
            box_align: 0,
            box_reverse: false,
            numeric: 0,
            font_features: Rc::from(""),
            font_variations: Rc::from(""),
            font_stretch: 100.0,
            optical_sizing: true,
            font_settings: Rc::from("chws=1"),
            language: Rc::from(""),
            variant: Variant::default(),
            appearance: false,
            appearance_keyword: 0,
            accent_color: None,
            caret_color: None,
            print_exact: false,
            explicit_inherit: false,
            declares_independent: 0,
            var_refs: VarRefs::default(),
            author_box: false,
            quirky_margins: [false; 2],
            color_scheme: 0,
            color_scheme_css: None,
            dark: false,
            text_decoration_line: 0,
            text_decoration_style: 0,
            text_decoration_color: ColorValue::Current,
            text_decoration_thickness: Thickness::Auto,
            text_decoration_inset: Some([Len::ZERO; 2]),
            decoration_font: FontBox::NONE,
            decoration: Decoration::NONE,
            container_type: container::NORMAL,
            container_name: Rc::from(""),
            view_transition_name: Rc::from(""),
            view_transition_class: Rc::from(""),
            view_transition_group: Rc::from("normal"),
            view_transition_scope: false,
            contain: 0,
            contain_intrinsic: [container::Intrinsic::default(); 2],
            content_visibility: container::VISIBLE,
            skipped: false,
            transition_scope: false,
            unrendered: false,
            locked: false,
            grid: Rc::new(Grid::default()),
            paint: Rc::new(Paint::default()),
            motion: Rc::new(Motion::default()),
            svg: Rc::new(Svg::default()),
            text: Rc::new(Typography::default()),
            generated: Rc::new(Generated::default()),
            collapse: false,
            pointer_events: 0,
            touch_action: TOUCH_AUTO,
            field_sizing_content: false,
            initial_letter: None,
            user_select: 0,
            user_modify: 0,
            user_drag: 0,
            snap: Rc::new(Snap::default()),
            anchoring: Rc::default(),
            multicol: Rc::new(Multicol::default()),
            vars: Rc::new(Vars::default()),
            inert: Rc::new(Vec::new()),
            flow: Flow(None),
        }
    }

    fn rezoom(&mut self, ratio: f32) {
        let zoom = self.effective_zoom;
        let medium = crate::device::line_width(3.0 * zoom);
        self.border_width = [medium; 4];
        Rc::make_mut(&mut self.paint).outline_width = medium;
        Rc::make_mut(&mut self.multicol).rule_width = medium;
        if ratio == 1.0 {
            return;
        }
        self.font_size *= ratio;
        if let LineHeight::Px(px) = &mut self.line_height {
            *px *= ratio;
        }
        self.letter_spacing *= ratio;
        self.word_spacing *= ratio;
        self.border_spacing = self.border_spacing.map(|side| side * ratio);
        self.text_indent.px *= ratio;
    }

    pub(crate) fn inheriting(parent: &Self, env: &Self) -> Self {
        let mut style = Self {
            color: parent.color,
            font_size: parent.font_size,
            effective_zoom: parent.effective_zoom,
            font_keyword: parent.font_keyword,
            font_weight: parent.font_weight,
            italic: parent.italic,
            oblique: parent.oblique,
            font_family: parent
                .declared_family
                .as_ref()
                .unwrap_or(&parent.font_family)
                .clone(),
            declared_family: None,
            font_blocked: false,
            line_height: parent.line_height,
            text_align: parent.text_align,
            border_collapse: parent.border_collapse,
            border_spacing: parent.border_spacing,
            table_fixed: false,
            caption_bottom: parent.caption_bottom,
            empty_cells_hide: parent.empty_cells_hide,
            visible: parent.visible,
            unrendered: parent.unrendered || parent.skipped,
            locked: parent.locked || parent.content_visibility == container::HIDDEN,
            collapse: parent.collapse,
            pointer_events: parent.pointer_events,
            user_select: parent.user_select,
            user_modify: parent.user_modify,
            highlight: parent.highlight.clone(),
            custom_highlights: parent.custom_highlights.clone(),
            white_space: parent.white_space,
            text_wrap_style: parent.text_wrap_style,
            line_break: parent.line_break,
            letter_spacing: parent.letter_spacing,
            text_transform: parent.text_transform,
            rtl: parent.rtl,
            text_indent: parent.text_indent,
            text_indent_hanging: parent.text_indent_hanging,
            text_indent_each_line: parent.text_indent_each_line,
            word_spacing: parent.word_spacing,
            overflow_wrap: parent.overflow_wrap,
            word_break: parent.word_break,
            numeric: parent.numeric,
            font_features: parent.font_features.clone(),
            font_variations: parent.font_variations.clone(),
            font_stretch: parent.font_stretch,
            optical_sizing: parent.optical_sizing,
            font_settings: parent.font_settings.clone(),
            language: parent.language.clone(),
            variant: parent.variant.clone(),
            accent_color: parent.accent_color,
            caret_color: parent.caret_color,
            print_exact: parent.print_exact,
            decoration: parent.used_decoration(),
            color_scheme: parent.color_scheme,
            color_scheme_css: parent.color_scheme_css.clone(),
            dark: parent.dark,
            vars: parent.vars.clone(),
            inert: parent.inert.clone(),
            svg: Svg::inherited(&parent.svg),
            text: parent.text.clone(),
            generated: Generated::inherit(&parent.generated),
            ..env.clone()
        };
        let legacy = parent.spelling[JUSTIFY_ITEMS];
        if matches!(
            legacy,
            Spelling::LegacyLeft | Spelling::LegacyRight | Spelling::LegacyCenter
        ) {
            style.justify_items = parent.justify_items;
            style.spelling[JUSTIFY_ITEMS] = legacy;
        }
        style
    }

    pub fn used_decoration(&self) -> Decoration {
        if self.text_decoration_line == 0 {
            return self.decoration;
        }
        let mut applied = self.decoration.applied;
        let used = applied.iter().filter(|item| item.lines != 0).count();
        let font = self.decoration_font;
        let thickness = match self.text_decoration_thickness {
            Thickness::Len(len) => len.resolve(font.size),
            Thickness::FromFont => font.underline.map_or(font.size / 10.0, |[_, thick]| thick),
            Thickness::Auto => font.size / 10.0,
        };
        let own = Applied {
            lines: self.text_decoration_line,
            style: self.text_decoration_style,
            color: self.text_decoration_color.resolve(self.color),
            thickness,
            rounded: matches!(self.text_decoration_thickness, Thickness::Len(_)),
            offset: self.text.underline_offset.map(|len| len.resolve(font.size)),
            position: self.text.underline_position,
            inset: self
                .text_decoration_inset
                .map(|inset| inset.map(|len| len.resolve(font.size))),
            font,
        };
        if used < Decoration::DEPTH {
            applied[used] = own;
        } else {
            applied.rotate_left(1);
            applied[Decoration::DEPTH - 1] = own;
        }
        Decoration {
            lines: applied.iter().fold(0, |lines, item| lines | item.lines),
            applied,
        }
    }

    pub fn border(&self, side: usize) -> f32 {
        match self.border_style[side] {
            BorderStyle::None | BorderStyle::Hidden => 0.0,
            _ => self.border_width[side],
        }
    }

    pub fn is_legacy_box(&self) -> bool {
        match self.display {
            Display::WebkitBox => !(self.box_orient_vertical && self.line_clamp.is_some()),
            Display::WebkitInlineBox => true,
            _ => false,
        }
    }

    pub fn clip_rect(&self) -> Option<[Option<f32>; 4]> {
        self.clip
            .filter(|_| matches!(self.position, Position::Absolute | Position::Fixed))
    }

    pub fn used_line_height(&self, normal: f32) -> f32 {
        match self.line_height {
            LineHeight::Normal => normal,
            LineHeight::Number(number) => number * self.font_size,
            LineHeight::Px(px) => px,
        }
    }
}

pub fn repaints_only(previous: &ComputedStyle, next: &ComputedStyle) -> bool {
    let opaque = |style: &ComputedStyle| style.background_color.resolve(style.color).a >= 1.0;
    if opaque(previous) != opaque(next) {
        return false;
    }
    let mut probe = previous.clone();
    probe.color = next.color;
    probe.background_color = next.background_color;
    probe.border_color = next.border_color;
    if probe.paint != next.paint {
        let paint = Rc::make_mut(&mut probe.paint);
        paint.shadows.clone_from(&next.paint.shadows);
        paint.images.clone_from(&next.paint.images);
        paint.sizes.clone_from(&next.paint.sizes);
        paint.positions.clone_from(&next.paint.positions);
        paint.position_counts = next.paint.position_counts;
        paint.repeats.clone_from(&next.paint.repeats);
        paint.blends.clone_from(&next.paint.blends);
        paint.outline_color = next.paint.outline_color;
    }
    probe == *next
}

pub fn line_unit(style: &ComputedStyle, measurer: &dyn crate::text::TextMeasurer) -> f32 {
    match style.line_height {
        LineHeight::Normal => measurer.measure("", style).line_height,
        _ => style.used_line_height(0.0),
    }
}

fn font_units(style: &ComputedStyle, measurer: &dyn crate::text::TextMeasurer) -> [f32; 2] {
    let mut plain = style.clone();
    plain.letter_spacing = 0.0;
    plain.word_spacing = 0.0;
    plain.font_settings = style
        .font_settings
        .split(',')
        .filter(|entry| !entry.contains('='))
        .collect::<Vec<_>>()
        .join(",")
        .into();
    let or_half = |size: f32| {
        if size > 0.0 {
            size
        } else {
            style.font_size * 0.5
        }
    };
    [
        or_half(measurer.measure("", &plain).x_height),
        or_half(measurer.measure("0", &plain).width),
    ]
}

fn uses_font_units(value: &str) -> bool {
    value.as_bytes().windows(3).any(|part| {
        (part[0].is_ascii_digit() || part[0] == b'.')
            && (part[1..].eq_ignore_ascii_case(b"ch") || part[1..].eq_ignore_ascii_case(b"ex"))
    })
}

const BOX_PACK: [&str; 4] = ["start", "end", "center", "justify"];
const BOX_ALIGN: [&str; 5] = ["stretch", "start", "end", "center", "baseline"];
pub const TOUCH_PAN_X: u8 = 3;
pub const TOUCH_PAN_Y: u8 = 12;
const TOUCH_PINCH: u8 = 16;
pub const TOUCH_MANIPULATION: u8 = TOUCH_PAN_X | TOUCH_PAN_Y | TOUCH_PINCH;
pub const TOUCH_AUTO: u8 = TOUCH_MANIPULATION | 32;
const TOUCH_KEYWORDS: [(&str, u8, u8); 7] = [
    ("pan-x", TOUCH_PAN_X, TOUCH_PAN_X),
    ("pan-left", 1, TOUCH_PAN_X),
    ("pan-right", 2, TOUCH_PAN_X),
    ("pan-y", TOUCH_PAN_Y, TOUCH_PAN_Y),
    ("pan-up", 4, TOUCH_PAN_Y),
    ("pan-down", 8, TOUCH_PAN_Y),
    ("pinch-zoom", TOUCH_PINCH, TOUCH_PINCH),
];

fn parse_touch_action(value: &str) -> Option<u8> {
    match value {
        "auto" => return Some(TOUCH_AUTO),
        "none" => return Some(0),
        "manipulation" => return Some(TOUCH_MANIPULATION),
        _ => {}
    }
    let mut action = 0;
    let mut groups = 0;
    for word in value.split_ascii_whitespace() {
        let (_, bits, group) = TOUCH_KEYWORDS.iter().find(|(name, ..)| *name == word)?;
        if groups & group != 0 {
            return None;
        }
        groups |= group;
        action |= bits;
    }
    (action != 0).then_some(action)
}

fn touch_action_css(action: u8) -> String {
    match action {
        TOUCH_AUTO => "auto".to_owned(),
        0 => "none".to_owned(),
        TOUCH_MANIPULATION => "manipulation".to_owned(),
        _ => {
            let mut words = Vec::new();
            for group in [TOUCH_PAN_X, TOUCH_PAN_Y, TOUCH_PINCH] {
                if let Some((name, ..)) = TOUCH_KEYWORDS
                    .iter()
                    .find(|(_, bits, of)| *of == group && action & group & bits == *bits)
                {
                    words.push(*name);
                }
            }
            words.join(" ")
        }
    }
}

pub const USER_SELECT: [&str; 4] = ["auto", "none", "text", "all"];
const USER_DRAG: [&str; 3] = ["auto", "none", "element"];
const BASELINE_SOURCES: [&str; 3] = ["auto", "first", "last"];
const APPEARANCES: [&str; 14] = [
    "none",
    "auto",
    "textfield",
    "textarea",
    "checkbox",
    "radio",
    "button",
    "menulist",
    "menulist-button",
    "searchfield",
    "listbox",
    "meter",
    "progress-bar",
    "base",
];
const USER_MODIFY: [&str; 3] = ["read-only", "read-write", "read-write-plaintext-only"];
pub const POINTER_EVENTS: [&str; 11] = [
    "auto",
    "none",
    "visiblepainted",
    "visiblefill",
    "visiblestroke",
    "visible",
    "painted",
    "fill",
    "stroke",
    "all",
    "bounding-box",
];

const INHERITED: &[&str] = &[
    "color",
    "user-select",
    "-webkit-user-modify",
    "-webkit-line-break",
    "font-size",
    "font-weight",
    "font-style",
    "font-family",
    "line-height",
    "text-align",
    "border-collapse",
    "border-spacing",
    "-webkit-border-horizontal-spacing",
    "-webkit-border-vertical-spacing",
    "caption-side",
    "empty-cells",
    "visibility",
    "pointer-events",
    "white-space-collapse",
    "text-wrap-mode",
    "text-wrap-style",
    "line-break",
    "letter-spacing",
    "text-transform",
    "direction",
    "text-indent",
    "word-spacing",
    "overflow-wrap",
    "word-break",
    "font-variant-numeric",
    "font-feature-settings",
    "font-variation-settings",
    "font-stretch",
    "font-optical-sizing",
    "accent-color",
    "caret-color",
    "print-color-adjust",
    "color-scheme",
    "cursor",
    "-webkit-tap-highlight-color",
    "-webkit-font-smoothing",
    "-moz-osx-font-smoothing",
    "text-rendering",
    "-webkit-text-size-adjust",
    "text-size-adjust",
];

const SIDES: [&str; 4] = ["top", "right", "bottom", "left"];

fn four<'a>(parts: &[&'a str]) -> Option<[&'a str; 4]> {
    Some(match *parts {
        [a] => [a, a, a, a],
        [a, b] => [a, b, a, b],
        [a, b, c] => [a, b, c, b],
        [a, b, c, d] => [a, b, c, d],
        _ => return None,
    })
}

fn registered_component(kind: &str, text: &str, units: &Units, current: Rgba) -> Option<String> {
    let text = text.trim();
    match kind {
        "<length>" => values::length(text, units)
            .filter(|len| len.pct == 0.0)
            .map(|len| format!("{}px", values::serialize_number(len.px))),
        "<length-percentage>" => values::length(text, units).map(|len| match (len.px, len.pct) {
            (px, 0.0) => format!("{}px", values::serialize_number(px)),
            (0.0, pct) => format!("{}%", values::serialize_number(pct)),
            (px, pct) => format!(
                "calc({}% + {}px)",
                values::serialize_number(pct),
                values::serialize_number(px)
            ),
        }),
        "<percentage>" => values::length(text, units)
            .filter(|len| len.px == 0.0 && text.ends_with('%'))
            .map(|len| format!("{}%", values::serialize_number(len.pct))),
        "<number>" => values::number(text, units).map(values::serialize_number),
        "<integer>" => values::integer(text, units).map(|value| value.to_string()),
        "<angle>" => {
            crate::paint::angle(text).map(|deg| format!("{}deg", values::serialize_number(deg)))
        }
        "<time>" => {
            let (number, scale) = match text.strip_suffix("ms") {
                Some(number) => (number, 0.001),
                None => (text.strip_suffix('s')?, 1.0),
            };
            let seconds: f32 = number.parse().ok()?;
            Some(format!("{}s", values::serialize_number(seconds * scale)))
        }
        "<color>" => {
            values::color(text, current, false).map(|color| color.resolve(current).to_css())
        }
        "<custom-ident>" => {
            (!text.is_empty() && !text.contains(char::is_whitespace)).then(|| text.to_owned())
        }
        ident if !ident.starts_with('<') => (text == ident).then(|| text.to_owned()),
        _ => Some(text.to_owned()),
    }
}

pub fn registered_value(syntax: &str, text: &str, units: &Units, current: Rgba) -> Option<String> {
    let syntax = syntax.trim();
    if syntax == "*" {
        return Some(text.to_owned());
    }
    for alternative in syntax.split('|').map(str::trim) {
        let parsed = if let Some(kind) = alternative.strip_suffix('+') {
            text.split_whitespace()
                .map(|part| registered_component(kind, part, units, current))
                .collect::<Option<Vec<String>>>()
                .map(|parts| parts.join(" "))
        } else if let Some(kind) = alternative.strip_suffix('#') {
            values::split_top_level(text, ',')
                .into_iter()
                .map(|part| registered_component(kind, part, units, current))
                .collect::<Option<Vec<String>>>()
                .map(|parts| parts.join(", "))
        } else {
            registered_component(alternative, text, units, current)
        };
        if parsed.is_some() {
            return parsed;
        }
    }
    None
}

fn is_flow_relative(name: &str) -> bool {
    name.contains("inline")
        || name.contains("block")
        || name.starts_with("border-start-")
        || name.starts_with("border-end-")
        || name.starts_with("corner-start-")
        || name.starts_with("corner-end-")
}

pub(crate) fn orient(name: &str, mode: crate::layout::writing::Mode, rtl: bool) -> String {
    if mode.vertical() {
        match name {
            "overflow-x" => return "overflow-y".to_owned(),
            "overflow-y" => return "overflow-x".to_owned(),
            "overscroll-behavior-x" => return "overscroll-behavior-y".to_owned(),
            "overscroll-behavior-y" => return "overscroll-behavior-x".to_owned(),
            _ => {}
        }
        if !name.starts_with("border-") {
            for (from, to) in [("width", "height"), ("height", "width")] {
                if let Some(prefix) = name.strip_suffix(from)
                    && (prefix.is_empty() || prefix.ends_with('-'))
                {
                    return format!("{prefix}{to}");
                }
            }
        }
    }
    let side = |word: &str| -> Option<&'static str> {
        let logical = match word {
            "top" => 0,
            "right" => 1 + 2 * usize::from(rtl),
            "bottom" => 2,
            "left" => 3 - 2 * usize::from(rtl),
            _ => return None,
        };
        Some(["top", "right", "bottom", "left"][mode.side(logical)])
    };
    let parts: Vec<&str> = name.split('-').collect();
    if let [
        kind @ ("border" | "corner"),
        first,
        second,
        last @ ("radius" | "shape"),
    ] = parts.as_slice()
        && let (Some(first), Some(second)) = (side(first), side(second))
    {
        let (vertical, horizontal) = if matches!(first, "top" | "bottom") {
            (first, second)
        } else {
            (second, first)
        };
        return format!("{kind}-{vertical}-{horizontal}-{last}");
    }
    parts
        .iter()
        .map(|part| side(part).unwrap_or(part))
        .collect::<Vec<&str>>()
        .join("-")
}

const FONT_KEYWORDS: [&str; 8] = [
    "xx-small",
    "x-small",
    "small",
    "medium",
    "large",
    "x-large",
    "xx-large",
    "xxx-large",
];
const MEDIUM_KEYWORD: u8 = 3;
const KEYWORD_SIZES: [f32; 8] = [9.0, 10.0, 13.0, 16.0, 18.0, 24.0, 32.0, 48.0];
const MONOSPACE_SIZES: [f32; 8] = [9.0, 10.0, 12.0, 13.0, 16.0, 20.0, 26.0, 39.0];

fn is_monospace(family: &str) -> bool {
    family.trim().eq_ignore_ascii_case("monospace")
}

fn keyword_font_size(index: u8, family: &str, medium: f32) -> f32 {
    let table = if is_monospace(family) {
        &MONOSPACE_SIZES
    } else {
        &KEYWORD_SIZES
    };
    table[usize::from(index).min(table.len() - 1)] / 16.0 * medium
}

fn parent_relative(value: &str) -> Option<f32> {
    if let Some(percent) = value.strip_suffix('%') {
        return percent
            .trim()
            .parse::<f32>()
            .ok()
            .map(|percent| percent / 100.0);
    }
    let number = value.strip_suffix("em")?;
    if number.ends_with('r') {
        return None;
    }
    number.trim().parse::<f32>().ok()
}

pub(crate) fn logical(name: &str) -> Option<String> {
    let map = |suffix: &str| match suffix {
        "block-start" => Some("top"),
        "block-end" => Some("bottom"),
        "inline-start" => Some("left"),
        "inline-end" => Some("right"),
        _ => None,
    };
    for prefix in [
        "margin",
        "padding",
        "inset",
        "scroll-margin",
        "scroll-padding",
    ] {
        if let Some(rest) = name.strip_prefix(prefix).and_then(|r| r.strip_prefix('-'))
            && let Some(side) = map(rest)
        {
            return Some(if prefix == "inset" {
                side.to_owned()
            } else {
                format!("{prefix}-{side}")
            });
        }
    }
    if let Some(rest) = name.strip_prefix("border-") {
        for kind in ["width", "style", "color"] {
            if let Some(edge) = rest.strip_suffix(&format!("-{kind}"))
                && let Some(side) = map(edge)
            {
                return Some(format!("border-{side}-{kind}"));
            }
        }
        if let Some(side) = map(rest) {
            return Some(format!("border-{side}"));
        }
    }
    Some(
        match name {
            "corner-start-start-shape" => "corner-top-left-shape",
            "corner-start-end-shape" => "corner-top-right-shape",
            "corner-end-start-shape" => "corner-bottom-left-shape",
            "corner-end-end-shape" => "corner-bottom-right-shape",
            "border-start-start-radius" => "border-top-left-radius",
            "border-start-end-radius" => "border-top-right-radius",
            "border-end-start-radius" => "border-bottom-left-radius",
            "border-end-end-radius" => "border-bottom-right-radius",
            "inline-size" => "width",
            "block-size" => "height",
            "min-inline-size" => "min-width",
            "min-block-size" => "min-height",
            "max-inline-size" => "max-width",
            "max-block-size" => "max-height",
            "contain-intrinsic-inline-size" => "contain-intrinsic-width",
            "contain-intrinsic-block-size" => "contain-intrinsic-height",
            "overflow-inline" => "overflow-x",
            "overflow-block" => "overflow-y",
            "overscroll-behavior-inline" => "overscroll-behavior-x",
            "overscroll-behavior-block" => "overscroll-behavior-y",
            _ => return None,
        }
        .to_owned(),
    )
}

pub(crate) fn is_ident(value: &str) -> bool {
    Parser::new(value)
        .parse_entirely(|input| {
            input
                .expect_ident()
                .map(|_| ())
                .map_err(Into::<ParseError<()>>::into)
        })
        .is_ok()
}

fn is_color(value: &str) -> bool {
    values::color(value, Rgba::BLACK, false).is_some()
}

fn is_border_style(value: &str) -> bool {
    border_style(value).is_some()
}

fn alignment_groups(parts: &[&str]) -> Vec<String> {
    let mut groups: Vec<String> = Vec::new();
    let mut pending = false;
    for part in parts {
        let previous = groups.last().map(String::as_str);
        let joins = pending
            || (*part == "baseline" && matches!(previous, Some("first" | "last")))
            || (previous == Some("legacy") && matches!(*part, "left" | "right" | "center"))
            || (*part == "legacy" && matches!(previous, Some("left" | "right" | "center")));
        match groups.last_mut() {
            Some(last) if joins => {
                last.push(' ');
                last.push_str(part);
            }
            _ => groups.push((*part).to_owned()),
        }
        pending = matches!(*part, "safe" | "unsafe");
    }
    groups
}

const ALIASES: &[(&str, &str)] = &[
    ("-webkit-align-content", "align-content"),
    ("-webkit-align-items", "align-items"),
    ("-webkit-align-self", "align-self"),
    ("-webkit-animation", "animation"),
    ("-webkit-animation-delay", "animation-delay"),
    ("-webkit-animation-direction", "animation-direction"),
    ("-webkit-animation-duration", "animation-duration"),
    ("-webkit-animation-fill-mode", "animation-fill-mode"),
    (
        "-webkit-animation-iteration-count",
        "animation-iteration-count",
    ),
    ("-webkit-animation-name", "animation-name"),
    ("-webkit-animation-play-state", "animation-play-state"),
    (
        "-webkit-animation-timing-function",
        "animation-timing-function",
    ),
    ("-webkit-appearance", "appearance"),
    ("-webkit-backface-visibility", "backface-visibility"),
    ("-webkit-background-clip", "background-clip"),
    ("-webkit-background-origin", "background-origin"),
    ("-webkit-background-size", "background-size"),
    ("-webkit-border-after", "border-block-end"),
    ("-webkit-border-after-color", "border-block-end-color"),
    ("-webkit-border-after-style", "border-block-end-style"),
    ("-webkit-border-after-width", "border-block-end-width"),
    ("-webkit-border-before", "border-block-start"),
    ("-webkit-border-before-color", "border-block-start-color"),
    ("-webkit-border-before-style", "border-block-start-style"),
    ("-webkit-border-before-width", "border-block-start-width"),
    (
        "-webkit-border-bottom-left-radius",
        "border-bottom-left-radius",
    ),
    (
        "-webkit-border-bottom-right-radius",
        "border-bottom-right-radius",
    ),
    ("-webkit-border-end", "border-inline-end"),
    ("-webkit-border-end-color", "border-inline-end-color"),
    ("-webkit-border-end-style", "border-inline-end-style"),
    ("-webkit-border-end-width", "border-inline-end-width"),
    ("-webkit-border-radius", "border-radius"),
    ("-webkit-border-start", "border-inline-start"),
    ("-webkit-border-start-color", "border-inline-start-color"),
    ("-webkit-border-start-style", "border-inline-start-style"),
    ("-webkit-border-start-width", "border-inline-start-width"),
    ("-webkit-border-top-left-radius", "border-top-left-radius"),
    ("-webkit-border-top-right-radius", "border-top-right-radius"),
    ("-webkit-box-shadow", "box-shadow"),
    ("-webkit-box-sizing", "box-sizing"),
    ("-webkit-clip-path", "clip-path"),
    ("-webkit-column-count", "column-count"),
    ("-webkit-column-gap", "column-gap"),
    ("-webkit-column-rule", "column-rule"),
    ("-webkit-column-rule-color", "column-rule-color"),
    ("-webkit-column-rule-style", "column-rule-style"),
    ("-webkit-column-rule-width", "column-rule-width"),
    ("-webkit-column-span", "column-span"),
    ("-webkit-column-width", "column-width"),
    ("-webkit-columns", "columns"),
    ("-webkit-filter", "filter"),
    ("-webkit-flex", "flex"),
    ("-webkit-flex-basis", "flex-basis"),
    ("-webkit-flex-direction", "flex-direction"),
    ("-webkit-flex-flow", "flex-flow"),
    ("-webkit-flex-grow", "flex-grow"),
    ("-webkit-flex-shrink", "flex-shrink"),
    ("-webkit-flex-wrap", "flex-wrap"),
    ("-webkit-font-feature-settings", "font-feature-settings"),
    ("-webkit-hyphenate-character", "hyphenate-character"),
    ("-webkit-justify-content", "justify-content"),
    ("-webkit-logical-height", "block-size"),
    ("-webkit-logical-width", "inline-size"),
    ("-webkit-margin-after", "margin-block-end"),
    ("-webkit-margin-before", "margin-block-start"),
    ("-webkit-margin-end", "margin-inline-end"),
    ("-webkit-margin-start", "margin-inline-start"),
    ("-webkit-mask", "mask"),
    ("-webkit-mask-clip", "mask-clip"),
    ("-webkit-mask-image", "mask-image"),
    ("-webkit-mask-origin", "mask-origin"),
    ("-webkit-mask-position", "mask-position"),
    ("-webkit-mask-repeat", "mask-repeat"),
    ("-webkit-mask-size", "mask-size"),
    ("-webkit-max-logical-height", "max-block-size"),
    ("-webkit-max-logical-width", "max-inline-size"),
    ("-webkit-min-logical-height", "min-block-size"),
    ("-webkit-min-logical-width", "min-inline-size"),
    ("-webkit-opacity", "opacity"),
    ("-webkit-order", "order"),
    ("-webkit-padding-after", "padding-block-end"),
    ("-webkit-padding-before", "padding-block-start"),
    ("-webkit-padding-end", "padding-inline-end"),
    ("-webkit-padding-start", "padding-inline-start"),
    ("-webkit-perspective", "perspective"),
    ("-webkit-perspective-origin", "perspective-origin"),
    ("-webkit-print-color-adjust", "print-color-adjust"),
    ("-webkit-shape-image-threshold", "shape-image-threshold"),
    ("-webkit-shape-margin", "shape-margin"),
    ("-webkit-shape-outside", "shape-outside"),
    ("-webkit-text-emphasis", "text-emphasis"),
    ("-webkit-text-emphasis-color", "text-emphasis-color"),
    ("-webkit-text-emphasis-position", "text-emphasis-position"),
    ("-webkit-text-emphasis-style", "text-emphasis-style"),
    ("-webkit-transform", "transform"),
    ("-webkit-transform-origin", "transform-origin"),
    ("-webkit-transform-style", "transform-style"),
    ("-webkit-transition", "transition"),
    ("-webkit-transition-delay", "transition-delay"),
    ("-webkit-transition-duration", "transition-duration"),
    ("-webkit-transition-property", "transition-property"),
    (
        "-webkit-transition-timing-function",
        "transition-timing-function",
    ),
    ("-webkit-user-select", "user-select"),
];

pub fn alias(name: &str) -> Option<&'static str> {
    ALIASES
        .binary_search_by(|(known, _)| (*known).cmp(name))
        .ok()
        .map(|index| ALIASES[index].1)
}

fn white_space(name: &str, value: &str, keyword: bool) -> Vec<(String, String)> {
    let second = if name == "white-space" {
        "white-space-collapse"
    } else {
        "text-wrap-style"
    };
    let longhands = |mode: &str, other: &str| {
        vec![
            ("text-wrap-mode".to_owned(), mode.to_owned()),
            (second.to_owned(), other.to_owned()),
        ]
    };
    if keyword {
        return longhands(value, value);
    }
    if name == "white-space" {
        let legacy = match value {
            "normal" => Some(("wrap", "collapse")),
            "nowrap" => Some(("nowrap", "collapse")),
            "pre" => Some(("nowrap", "preserve")),
            "pre-wrap" => Some(("wrap", "preserve")),
            "pre-line" => Some(("wrap", "preserve-breaks")),
            _ => None,
        };
        if let Some((mode, collapse)) = legacy {
            return longhands(mode, collapse);
        }
    }
    let (mut mode, mut other) = (None, None);
    for part in value.split_ascii_whitespace() {
        let is_other = if name == "white-space" {
            Collapse::parse(part).is_some()
        } else {
            WrapStyle::parse(part).is_some()
        };
        match part {
            "wrap" | "nowrap" if mode.is_none() => mode = Some(part),
            _ if is_other && other.is_none() => other = Some(part),
            _ => return Vec::new(),
        }
    }
    if mode.is_none() && other.is_none() {
        return Vec::new();
    }
    let initial = if name == "white-space" {
        "collapse"
    } else {
        "auto"
    };
    longhands(mode.unwrap_or("wrap"), other.unwrap_or(initial))
}

pub(crate) fn numeric_bits(value: &str) -> Option<u8> {
    if value.trim().eq_ignore_ascii_case("normal") {
        return Some(0);
    }
    let mut bits = 0;
    for part in value.split_ascii_whitespace() {
        let (_, bit) = numeric::KEYWORDS
            .iter()
            .find(|(keyword, _)| keyword.eq_ignore_ascii_case(part))?;
        let group = numeric::GROUPS.iter().find(|group| *group & bit != 0)?;
        if bits & group != 0 {
            return None;
        }
        bits |= bit;
    }
    Some(bits)
}

fn text_box_edge(value: &str) -> Option<Option<[u8; 2]>> {
    let parts: Vec<String> = value
        .split_whitespace()
        .map(str::to_ascii_lowercase)
        .collect();
    let over = |part: &str| ["text", "cap", "ex"].iter().position(|name| *name == part);
    let under = |part: &str| ["text", "alphabetic"].iter().position(|name| *name == part);
    match &parts[..] {
        [only] if only == "auto" => Some(None),
        [only] if only == "text" => Some(Some([0, 0])),
        [first, second] => Some(Some([over(first)? as u8, under(second)? as u8])),
        _ => None,
    }
}

pub(crate) fn serialize_text_box_edge(edge: Option<[u8; 2]>) -> String {
    match edge {
        None => "auto".to_owned(),
        Some([0, 0]) => "text".to_owned(),
        Some([over, under]) => format!(
            "{} {}",
            ["text", "cap", "ex"][usize::from(over)],
            ["text", "alphabetic"][usize::from(under)]
        ),
    }
}

pub(crate) fn expand(name: &str, value: &str) -> Vec<(String, String)> {
    if name.starts_with("-webkit-column-break-") {
        return multicol::legacy_break(name, value).into_iter().collect();
    }
    if let Some(target) = alias(name) {
        return expand(target, value);
    }
    if let Some(longhands) = variant::expand(name, value) {
        return longhands;
    }
    if matches!(name, "font-variant" | "font-synthesis") {
        return Vec::new();
    }
    let parts = values::words(value);
    let keyword = matches!(
        value,
        "inherit" | "initial" | "unset" | "revert" | "revert-layer"
    );
    let sides = |prefix: &str, suffix: &str| -> Vec<(String, String)> {
        let quad = if keyword {
            Some([value; 4])
        } else {
            four(&parts)
        };
        quad.map(|quad| {
            SIDES
                .iter()
                .zip(quad)
                .map(|(side, v)| {
                    let longhand = if prefix.is_empty() {
                        (*side).to_owned()
                    } else {
                        format!("{prefix}-{side}{suffix}")
                    };
                    (longhand, v.to_owned())
                })
                .collect()
        })
        .unwrap_or_default()
    };
    let pair = |a: &str, b: &str| -> Vec<(String, String)> {
        let (first, second) = match parts.as_slice() {
            _ if keyword => (value, value),
            [x] => (*x, *x),
            [x, y] => (*x, *y),
            _ => return Vec::new(),
        };
        vec![
            (a.to_owned(), first.to_owned()),
            (b.to_owned(), second.to_owned()),
        ]
    };
    if let Some(physical) = logical(name) {
        return expand(&physical, value);
    }
    if matches!(
        name,
        "grid-row" | "grid-column" | "grid-area" | "grid-template" | "grid"
    ) {
        return grid::expand(name, value, keyword).unwrap_or_default();
    }
    match name {
        "margin" => sides("margin", ""),
        "padding" => sides("padding", ""),
        "scroll-margin" => sides("scroll-margin", ""),
        "scroll-padding" => sides("scroll-padding", ""),
        "scroll-margin-block" => pair("scroll-margin-top", "scroll-margin-bottom"),
        "scroll-margin-inline" => pair("scroll-margin-left", "scroll-margin-right"),
        "scroll-padding-block" => pair("scroll-padding-top", "scroll-padding-bottom"),
        "scroll-padding-inline" => pair("scroll-padding-left", "scroll-padding-right"),
        "inset" => sides("", ""),
        "border-width" => sides("border", "-width"),
        "border-style" => sides("border", "-style"),
        "border-color" => sides("border", "-color"),
        "margin-block" => pair("margin-top", "margin-bottom"),
        "margin-inline" => pair("margin-left", "margin-right"),
        "padding-block" => pair("padding-top", "padding-bottom"),
        "padding-inline" => pair("padding-left", "padding-right"),
        "inset-block" => pair("top", "bottom"),
        "inset-inline" => pair("left", "right"),
        "border-block-width" => pair("border-top-width", "border-bottom-width"),
        "border-inline-width" => pair("border-left-width", "border-right-width"),
        "border-block-color" => pair("border-top-color", "border-bottom-color"),
        "border-inline-color" => pair("border-left-color", "border-right-color"),
        "border-block-style" => pair("border-top-style", "border-bottom-style"),
        "border-inline-style" => pair("border-left-style", "border-right-style"),
        "border-block" => [expand("border-top", value), expand("border-bottom", value)].concat(),
        "border-inline" => [expand("border-left", value), expand("border-right", value)].concat(),
        "gap" | "grid-gap" => pair("row-gap", "column-gap"),
        "grid-row-gap" => vec![("row-gap".to_owned(), value.to_owned())],
        "grid-column-gap" => vec![("column-gap".to_owned(), value.to_owned())],
        "overflow" => pair("overflow-x", "overflow-y"),
        "page-break-before" | "page-break-after" | "page-break-inside" => {
            let lower = value.to_ascii_lowercase();
            let mapped = match lower.as_str() {
                _ if keyword => lower.as_str(),
                "auto" | "avoid" => lower.as_str(),
                "always" if name != "page-break-inside" => "page",
                "left" | "right" if name != "page-break-inside" => lower.as_str(),
                _ => return Vec::new(),
            };
            vec![(name.replacen("page-", "", 1), mapped.to_owned())]
        }
        "white-space" | "text-wrap" => white_space(name, value, keyword),
        "list-style" if keyword => generated::INHERITED[1..]
            .iter()
            .map(|longhand| ((*longhand).to_owned(), value.to_owned()))
            .collect(),
        "list-style" => generated::expand(value).unwrap_or_default(),
        "text-decoration" => {
            if keyword {
                return ["line", "style", "color", "thickness"]
                    .iter()
                    .map(|part| (format!("text-decoration-{part}"), value.to_owned()))
                    .collect();
            }
            let mut lines = Vec::new();
            let mut style = "solid";
            let mut color = "currentcolor".to_owned();
            let mut thickness = "auto";
            for part in &parts {
                match *part {
                    "none" => {}
                    _ if Decoration::LINES.iter().any(|(_, name)| name == part) => {
                        lines.push(*part);
                    }
                    _ if Decoration::STYLES.contains(part) => style = part,
                    "auto" | "from-font" => thickness = part,
                    _ if values::length(part, &NO_UNITS).is_some() => thickness = part,
                    _ => color = (*part).to_owned(),
                }
            }
            let line = if lines.is_empty() {
                "none".to_owned()
            } else {
                lines.join(" ")
            };
            vec![
                ("text-decoration-line".to_owned(), line),
                ("text-decoration-style".to_owned(), style.to_owned()),
                ("text-decoration-color".to_owned(), color),
                ("text-decoration-thickness".to_owned(), thickness.to_owned()),
            ]
        }
        "text-box" => {
            if keyword {
                return ["trim", "edge"]
                    .iter()
                    .map(|part| (format!("text-box-{part}"), value.to_owned()))
                    .collect();
            }
            let lower: Vec<String> = parts.iter().map(|part| part.to_ascii_lowercase()).collect();
            if lower.len() == 1 && lower[0] == "normal" {
                return vec![
                    ("text-box-trim".to_owned(), "none".to_owned()),
                    ("text-box-edge".to_owned(), "auto".to_owned()),
                ];
            }
            let trims = ["none", "trim-start", "trim-end", "trim-both"];
            let mut trim = None;
            let mut edge: Vec<&str> = Vec::new();
            for (index, part) in lower.iter().enumerate() {
                if trims.contains(&part.as_str()) {
                    if trim.is_some() || (!edge.is_empty() && index != lower.len() - 1) {
                        return Vec::new();
                    }
                    trim = Some(part.as_str());
                } else {
                    edge.push(part.as_str());
                }
            }
            let edge = if edge.is_empty() {
                "auto".to_owned()
            } else {
                edge.join(" ")
            };
            if text_box_edge(&edge).is_none() {
                return Vec::new();
            }
            vec![
                (
                    "text-box-trim".to_owned(),
                    trim.unwrap_or("trim-both").to_owned(),
                ),
                ("text-box-edge".to_owned(), edge),
            ]
        }
        "-webkit-text-stroke" => {
            if keyword {
                return ["width", "color"]
                    .iter()
                    .map(|part| (format!("-webkit-text-stroke-{part}"), value.to_owned()))
                    .collect();
            }
            if parts.len() > 2 {
                return Vec::new();
            }
            let mut width = None;
            let mut color = None;
            for part in &parts {
                let is_width = matches!(
                    part.to_ascii_lowercase().as_str(),
                    "thin" | "medium" | "thick"
                ) || values::length(part, &NO_UNITS).is_some();
                if is_width && width.is_none() {
                    width = Some(*part);
                } else if !is_width && color.is_none() {
                    color = Some(*part);
                } else {
                    return Vec::new();
                }
            }
            vec![
                (
                    "-webkit-text-stroke-width".to_owned(),
                    width.unwrap_or("0px").to_owned(),
                ),
                (
                    "-webkit-text-stroke-color".to_owned(),
                    color.unwrap_or("currentcolor").to_owned(),
                ),
            ]
        }
        "text-emphasis" => {
            if keyword {
                return ["style", "color"]
                    .iter()
                    .map(|part| (format!("text-emphasis-{part}"), value.to_owned()))
                    .collect();
            }
            let mut style = Vec::new();
            let mut color = "currentcolor".to_owned();
            for part in &parts {
                if part.starts_with(['"', '\'']) || typography::is_emphasis_word(part) {
                    style.push(*part);
                } else {
                    color = (*part).to_owned();
                }
            }
            vec![
                (
                    "text-emphasis-style".to_owned(),
                    if style.is_empty() {
                        "none".to_owned()
                    } else {
                        style.join(" ")
                    },
                ),
                ("text-emphasis-color".to_owned(), color),
            ]
        }
        "size" => pair("width", "height"),
        "contain-intrinsic-size" => {
            let names = ["contain-intrinsic-width", "contain-intrinsic-height"];
            let values = if keyword {
                vec![value.to_owned(), value.to_owned()]
            } else {
                match container::split_intrinsic(value) {
                    Some(list) if list.len() == 1 => vec![list[0].clone(), list[0].clone()],
                    Some(list) => list,
                    None => return Vec::new(),
                }
            };
            names
                .iter()
                .zip(values)
                .map(|(name, value)| ((*name).to_owned(), value))
                .collect()
        }
        "container" => {
            let (name, kind) = match value.split_once('/') {
                _ if keyword => (value, value),
                Some((name, kind)) => (name.trim(), kind.trim()),
                None => (value, "normal"),
            };
            vec![
                ("container-name".to_owned(), name.to_owned()),
                ("container-type".to_owned(), kind.to_owned()),
            ]
        }
        "place-items" | "place-content" | "place-self" => {
            let suffix = &name["place-".len()..];
            let groups = alignment_groups(&parts);
            let (first, second) = match groups.as_slice() {
                _ if keyword => (value.to_owned(), value.to_owned()),
                [x] => (x.clone(), x.clone()),
                [x, y] => (x.clone(), y.clone()),
                _ => return Vec::new(),
            };
            vec![
                (format!("align-{suffix}"), first),
                (format!("justify-{suffix}"), second),
            ]
        }
        "corner-shape" => {
            let quad = if keyword {
                Some([value; 4])
            } else {
                four(&parts)
            };
            quad.map(|quad| {
                crate::paint::CORNER_SHAPES
                    .iter()
                    .zip(quad)
                    .map(|(corner, v)| ((*corner).to_owned(), v.to_owned()))
                    .collect()
            })
            .unwrap_or_default()
        }
        "corner-top-shape" | "corner-block-start-shape" => {
            pair("corner-top-left-shape", "corner-top-right-shape")
        }
        "corner-right-shape" | "corner-inline-end-shape" => {
            pair("corner-top-right-shape", "corner-bottom-right-shape")
        }
        "corner-bottom-shape" | "corner-block-end-shape" => {
            pair("corner-bottom-left-shape", "corner-bottom-right-shape")
        }
        "corner-left-shape" | "corner-inline-start-shape" => {
            pair("corner-top-left-shape", "corner-bottom-left-shape")
        }
        "border-radius" => {
            let corners = [
                "border-top-left-radius",
                "border-top-right-radius",
                "border-bottom-right-radius",
                "border-bottom-left-radius",
            ];
            if keyword {
                return corners
                    .map(|corner| (corner.to_owned(), value.to_owned()))
                    .to_vec();
            }
            let mut halves = value.splitn(2, '/');
            let horizontal = halves.next().unwrap_or(value);
            let vertical = halves.next();
            fn quad(text: &str) -> Option<[&str; 4]> {
                four(&values::words(text))
            }
            let Some(across) = quad(horizontal) else {
                return Vec::new();
            };
            let down = match vertical.map(quad) {
                None => across,
                Some(Some(down)) => down,
                Some(None) => return Vec::new(),
            };
            corners
                .into_iter()
                .zip(across.into_iter().zip(down))
                .map(|(corner, (x, y))| {
                    let value = if x == y {
                        x.to_owned()
                    } else {
                        format!("{x} {y}")
                    };
                    (corner.to_owned(), value)
                })
                .collect()
        }
        "border" => {
            let sides: Vec<(String, String)> = SIDES
                .iter()
                .flat_map(|side| expand(&format!("border-{side}"), value))
                .collect();
            if sides.is_empty() {
                return sides;
            }
            sides
                .into_iter()
                .chain(paint::reset_border_image(value, keyword))
                .collect()
        }
        "border-image" | "-webkit-border-image" => {
            paint::expand_border_image(value, keyword, name.starts_with('-'))
        }
        "border-top" | "border-right" | "border-bottom" | "border-left" => {
            let (mut width, mut style, mut color) = ("medium", "none", "currentcolor");
            if keyword {
                (width, style, color) = (value, value, value);
            } else {
                for part in &parts {
                    if is_border_style(part) {
                        style = part;
                    } else if is_color(part) {
                        color = part;
                    } else {
                        width = part;
                    }
                }
            }
            vec![
                (format!("{name}-width"), width.to_owned()),
                (format!("{name}-style"), style.to_owned()),
                (format!("{name}-color"), color.to_owned()),
            ]
        }
        "flex" => {
            let (grow, shrink, basis) = match parts.as_slice() {
                _ if keyword => (value, value, value),
                ["none"] => ("0", "0", "auto"),
                ["auto"] => ("1", "1", "auto"),
                [one] if values::number(one, &NO_UNITS).is_some() => (*one, "1", "0%"),
                [one] => ("1", "1", *one),
                [a, b] if values::number(b, &NO_UNITS).is_some() => (*a, *b, "0%"),
                [a, b] => (*a, "1", *b),
                [a, b, c] => (*a, *b, *c),
                _ => return Vec::new(),
            };
            vec![
                ("flex-grow".to_owned(), grow.to_owned()),
                ("flex-shrink".to_owned(), shrink.to_owned()),
                ("flex-basis".to_owned(), basis.to_owned()),
            ]
        }
        "flex-flow" => {
            let mut out = Vec::new();
            for part in &parts {
                let longhand = if part.contains("wrap") {
                    "flex-wrap"
                } else {
                    "flex-direction"
                };
                out.push((longhand.to_owned(), (*part).to_owned()));
            }
            out
        }
        "background" => paint::expand_background(value, keyword),
        "mask" => crate::mask::expand(value, keyword),
        "transition" | "animation" | "animation-range" | "scroll-timeline" | "view-timeline" => {
            motion::expand(name, value, keyword).unwrap_or_default()
        }
        "column-rule" => {
            let (mut width, mut style, mut color) = ("medium", "none", "currentcolor");
            if keyword {
                (width, style, color) = (value, value, value);
            } else {
                for part in &parts {
                    if is_border_style(part) {
                        style = part;
                    } else if is_color(part) {
                        color = part;
                    } else {
                        width = part;
                    }
                }
            }
            vec![
                ("column-rule-width".to_owned(), width.to_owned()),
                ("column-rule-style".to_owned(), style.to_owned()),
                ("column-rule-color".to_owned(), color.to_owned()),
            ]
        }
        "position-try" if keyword => vec![
            ("position-try-order".to_owned(), value.to_owned()),
            ("position-try-fallbacks".to_owned(), value.to_owned()),
        ],
        "position-try" => anchored::expand_try(value).unwrap_or_default(),
        "columns" => multicol::expand(value, keyword),
        "marker" => crate::svg::MARKERS
            .iter()
            .map(|name| ((*name).to_owned(), value.to_owned()))
            .collect(),
        "offset" => crate::motion_path::expand(value, &Units::viewport([0.0; 2], 16.0), keyword)
            .unwrap_or_default(),
        "outline" => {
            let (mut width, mut style, mut color) = ("medium", "none", "currentcolor");
            if keyword {
                (width, style, color) = (value, value, value);
            } else {
                for part in &parts {
                    if paint::OUTLINE_STYLES.contains(part) {
                        style = part;
                    } else if is_color(part) {
                        color = part;
                    } else {
                        width = part;
                    }
                }
            }
            vec![
                ("outline-width".to_owned(), width.to_owned()),
                ("outline-style".to_owned(), style.to_owned()),
                ("outline-color".to_owned(), color.to_owned()),
            ]
        }
        "overscroll-behavior" => {
            let (x, y) = match parts.as_slice() {
                [one] => (*one, *one),
                [x, y] => (*x, *y),
                _ => return Vec::new(),
            };
            vec![
                ("overscroll-behavior-x".to_owned(), x.to_owned()),
                ("overscroll-behavior-y".to_owned(), y.to_owned()),
            ]
        }
        "font" => {
            const RESET: [(&str, &str); 14] = [
                ("font-variation-settings", "normal"),
                ("font-optical-sizing", "auto"),
                ("font-feature-settings", "normal"),
                ("font-kerning", "auto"),
                ("font-variant-ligatures", "normal"),
                ("font-variant-numeric", "normal"),
                ("font-variant-east-asian", "normal"),
                ("font-variant-position", "normal"),
                ("font-variant-alternates", "normal"),
                ("font-variant-emoji", "normal"),
                ("font-size-adjust", "none"),
                ("font-language-override", "normal"),
                ("font-variant-caps", "normal"),
                ("font-family", ""),
            ];
            if keyword {
                return [
                    "font-size",
                    "font-weight",
                    "font-style",
                    "line-height",
                    "font-stretch",
                ]
                .into_iter()
                .chain(RESET.iter().map(|(name, _)| *name))
                .map(|k| (k.to_owned(), value.to_owned()))
                .collect();
            }
            let text_style = match parts[..] {
                [single] => crate::apple::text_style(single),
                _ => None,
            };
            let mut out = vec![
                ("font-style".to_owned(), "normal".to_owned()),
                (
                    "font-weight".to_owned(),
                    text_style.map_or("normal".to_owned(), |(_, weight)| weight.to_string()),
                ),
                ("line-height".to_owned(), "normal".to_owned()),
                ("font-stretch".to_owned(), "normal".to_owned()),
            ];
            out.extend(
                RESET[..13]
                    .iter()
                    .map(|(name, value)| ((*name).to_owned(), (*value).to_owned())),
            );
            if let Some((family, _)) = text_style {
                out.push(("font-size".to_owned(), value.trim().to_ascii_lowercase()));
                out.push(("font-family".to_owned(), family.to_owned()));
                return out;
            }
            let system = match parts[..] {
                [single] => system_font_size(single),
                _ => None,
            };
            if let Some(size) = system {
                out.push(("font-size".to_owned(), size.to_owned()));
                out.push(("font-family".to_owned(), "Arial".to_owned()));
                return out;
            }
            let caps = out.len() - 1;
            let mut tokens: Vec<String> = Vec::with_capacity(parts.len());
            for part in &parts {
                match tokens.last_mut() {
                    Some(last) if part.starts_with('/') || last.ends_with('/') => {
                        last.push_str(part);
                    }
                    _ => tokens.push((*part).to_owned()),
                }
            }
            let mut index = 0;
            while index < tokens.len() {
                let part = tokens[index].as_str();
                match part {
                    "italic" => out[0].1 = part.to_owned(),
                    "oblique" => {
                        out[0].1 = match tokens.get(index + 1) {
                            Some(angle) if paint::angle(angle).is_some() => {
                                index += 1;
                                format!("oblique {angle}")
                            }
                            _ => part.to_owned(),
                        };
                    }
                    "bold" | "bolder" | "lighter" => out[1].1 = part.to_owned(),
                    _ if part
                        .parse::<f32>()
                        .is_ok_and(|weight| (1.0..=1000.0).contains(&weight)) =>
                    {
                        out[1].1 = part.to_owned();
                    }
                    _ if crate::font::STRETCHES.iter().any(|(name, _)| *name == part) => {
                        out[3].1 = part.to_owned();
                    }
                    "small-caps" => out[caps].1 = part.to_owned(),
                    "normal" => {}
                    _ => break,
                }
                index += 1;
            }
            let family = tokens.get(index + 1..).unwrap_or_default().join(" ");
            let Some(size) = tokens.get(index).filter(|_| is_family_list(&family)) else {
                return Vec::new();
            };
            let (size, line) = match values::split_top_level(size, '/')[..] {
                [size] => (size, None),
                [size, line] if !line.is_empty() => (size, Some(line)),
                _ => return Vec::new(),
            };
            if crate::apple::text_style(size).is_some() {
                return Vec::new();
            }
            out.push(("font-size".to_owned(), size.to_owned()));
            if let Some(line) = line {
                out[2].1 = line.to_owned();
            }
            out.push(("font-family".to_owned(), family));
            out
        }
        "font-size" if crate::apple::text_style(value.trim()).is_some() => Vec::new(),
        "border-spacing" => {
            let pair = match parts.as_slice() {
                _ if keyword => Some([value, value]),
                [both] => Some([*both, *both]),
                [horizontal, vertical] => Some([*horizontal, *vertical]),
                _ => None,
            };
            pair.map(|[horizontal, vertical]| {
                vec![
                    (
                        "-webkit-border-horizontal-spacing".to_owned(),
                        horizontal.to_owned(),
                    ),
                    (
                        "-webkit-border-vertical-spacing".to_owned(),
                        vertical.to_owned(),
                    ),
                ]
            })
            .unwrap_or_default()
        }
        _ => vec![(name.to_owned(), value.to_owned())],
    }
}

pub(crate) const NO_UNITS: Units = Units {
    zoom: 1.0,
    medium: 16.0,
    em: 16.0,
    rem: 16.0,
    vw: 0.0,
    vh: 0.0,
    cqw: 0.0,
    cqh: 0.0,
    lh: 16.0,
    rlh: 16.0,
    ex: 8.0,
    ch: 8.0,
};

fn system_font_size(keyword: &str) -> Option<&'static str> {
    match keyword.to_ascii_lowercase().as_str() {
        "caption" | "icon" | "menu" | "message-box" | "small-caption" | "status-bar" => {
            Some("medium")
        }
        "-webkit-control" | "-webkit-small-control" | "-webkit-mini-control" => Some("13.333333px"),
        _ => None,
    }
}

pub(crate) fn border_style(value: &str) -> Option<BorderStyle> {
    Some(match value {
        "none" => BorderStyle::None,
        "hidden" => BorderStyle::Hidden,
        "solid" => BorderStyle::Solid,
        "dashed" => BorderStyle::Dashed,
        "dotted" => BorderStyle::Dotted,
        "double" => BorderStyle::Double,
        "groove" => BorderStyle::Groove,
        "ridge" => BorderStyle::Ridge,
        "inset" => BorderStyle::Inset,
        "outset" => BorderStyle::Outset,
        _ => return None,
    })
}

pub(crate) fn side_index(side: &str) -> Option<usize> {
    SIDES.iter().position(|s| *s == side)
}

pub(crate) fn corner_index(name: &str) -> Option<usize> {
    [
        "border-top-left-radius",
        "border-top-right-radius",
        "border-bottom-right-radius",
        "border-bottom-left-radius",
    ]
    .iter()
    .position(|corner| *corner == name)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContentSize {
    MinContent,
    MaxContent,
    FitContent,
}

pub const SIZES: [&str; 7] = [
    "width",
    "height",
    "min-width",
    "min-height",
    "max-width",
    "max-height",
    "flex-basis",
];

impl ContentSize {
    pub fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "min-content" | "-webkit-min-content" => Self::MinContent,
            "max-content" | "-webkit-max-content" => Self::MaxContent,
            "fit-content" | "-webkit-fit-content" => Self::FitContent,
            _ => return None,
        })
    }

    pub fn keyword(self) -> &'static str {
        match self {
            Self::MinContent => "min-content",
            Self::MaxContent => "max-content",
            Self::FitContent => "fit-content",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Spelling {
    #[default]
    Plain,
    Left,
    Right,
    LastBaseline,
    Baseline,
    Legacy,
    LegacyLeft,
    LegacyRight,
    LegacyCenter,
    AnchorCenter,
}

impl Spelling {
    pub fn keyword(self) -> Option<&'static str> {
        Some(match self {
            Self::Plain => return None,
            Self::Left => "left",
            Self::Right => "right",
            Self::LastBaseline => "last baseline",
            Self::Baseline => "baseline",
            Self::Legacy => "legacy",
            Self::LegacyLeft => "legacy left",
            Self::LegacyRight => "legacy right",
            Self::LegacyCenter => "legacy center",
            Self::AnchorCenter => "anchor-center",
        })
    }

    pub fn flips(self, rtl: bool) -> bool {
        rtl && matches!(
            self,
            Self::Left | Self::Right | Self::LegacyLeft | Self::LegacyRight
        )
    }
}

pub const JUSTIFY_CONTENT: usize = 0;
pub const ALIGN_CONTENT: usize = 1;
pub const ALIGN_ITEMS: usize = 2;
pub const JUSTIFY_ITEMS: usize = 3;
pub const ALIGN_SELF: usize = 4;
pub const JUSTIFY_SELF: usize = 5;

pub const ALIGNMENTS: [&str; 6] = [
    "justify-content",
    "align-content",
    "align-items",
    "justify-items",
    "align-self",
    "justify-self",
];

fn safety(value: &str) -> (taffy::style::AlignmentSafety, &str) {
    use taffy::style::AlignmentSafety;
    match value.split_once(' ') {
        Some(("safe", rest)) => (AlignmentSafety::Safe, rest.trim()),
        Some(("unsafe", rest)) => (AlignmentSafety::Unsafe, rest.trim()),
        _ => (AlignmentSafety::Default, value),
    }
}

const CURSORS: &[&str] = &[
    "auto",
    "default",
    "none",
    "context-menu",
    "help",
    "pointer",
    "progress",
    "wait",
    "cell",
    "crosshair",
    "text",
    "vertical-text",
    "alias",
    "copy",
    "move",
    "no-drop",
    "not-allowed",
    "grab",
    "grabbing",
    "e-resize",
    "n-resize",
    "ne-resize",
    "nw-resize",
    "s-resize",
    "se-resize",
    "sw-resize",
    "w-resize",
    "ew-resize",
    "ns-resize",
    "nesw-resize",
    "nwse-resize",
    "col-resize",
    "row-resize",
    "all-scroll",
    "zoom-in",
    "zoom-out",
    "-webkit-grab",
    "-webkit-grabbing",
    "-webkit-zoom-in",
    "-webkit-zoom-out",
];

fn skip_block(input: &mut Parser) -> Result<(), ParseError<()>> {
    input.parse_nested_block(|inner| {
        while inner.next().is_ok() {}
        Ok(())
    })
}

fn cursor_image(input: &mut Parser) -> Result<(), ParseError<()>> {
    match input.next()?.clone() {
        Token::UnquotedUrl(_) => {}
        Token::Function(name)
            if ["url", "image-set", "-webkit-image-set"]
                .iter()
                .any(|known| name.eq_ignore_ascii_case(known)) =>
        {
            skip_block(input)?;
        }
        _ => return Err(ParseError::unexpected_token()),
    }
    if input.is_exhausted() {
        return Ok(());
    }
    for _ in 0..2 {
        match input.next()?.clone() {
            Token::Number { .. } => {}
            Token::Function(name) if name.eq_ignore_ascii_case("calc") => skip_block(input)?,
            _ => return Err(ParseError::unexpected_token()),
        }
    }
    Ok(())
}

fn is_cursor(value: &str) -> bool {
    let parts = values::split_top_level(value, ',');
    let Some((last, images)) = parts.split_last() else {
        return false;
    };
    CURSORS.contains(&last.trim().to_ascii_lowercase().as_str())
        && images
            .iter()
            .all(|part| Parser::new(part).parse_entirely(cursor_image).is_ok())
}

fn is_family_list(value: &str) -> bool {
    Parser::new(value)
        .parse_comma_separated(|family| {
            if family
                .try_parse(|input| input.expect_string().map(|_| ()))
                .is_ok()
            {
                return Ok(());
            }
            family.expect_ident()?;
            while !family.is_exhausted() {
                family.expect_ident()?;
            }
            Ok::<(), ParseError<()>>(())
        })
        .is_ok()
}

fn is_positional(keyword: &str) -> bool {
    matches!(
        keyword,
        "center"
            | "start"
            | "end"
            | "self-start"
            | "self-end"
            | "flex-start"
            | "flex-end"
            | "left"
            | "right"
    )
}

fn content_alignment(value: &str, justify: bool) -> Option<(AlignContent, Spelling)> {
    let (safety, keyword) = safety(value);
    if safety != taffy::style::AlignmentSafety::Default && !is_positional(keyword) {
        return None;
    }
    let mut spelling = Spelling::Plain;
    let alignment = match keyword {
        "normal" => AlignContent::NORMAL,
        "start" => AlignContent::START,
        "end" => AlignContent::END,
        "left" if justify => {
            spelling = Spelling::Left;
            AlignContent::START
        }
        "right" if justify => {
            spelling = Spelling::Right;
            AlignContent::END
        }
        "flex-start" => AlignContent::FLEX_START,
        "flex-end" => AlignContent::FLEX_END,
        "center" => AlignContent::CENTER,
        "space-between" => AlignContent::SPACE_BETWEEN,
        "space-around" => AlignContent::SPACE_AROUND,
        "space-evenly" => AlignContent::SPACE_EVENLY,
        "stretch" => AlignContent::STRETCH,
        "baseline" | "first baseline" if !justify => {
            return Some((
                AlignContent::START.with_safety(taffy::style::AlignmentSafety::Safe),
                Spelling::Baseline,
            ));
        }
        _ => return None,
    };
    Some((alignment.with_safety(safety), spelling))
}

fn item_alignment(value: &str, justify: bool) -> Option<(Option<AlignItems>, Spelling)> {
    if justify {
        let legacy = match value {
            "legacy" => Some((AlignItems::NORMAL, Spelling::Legacy)),
            "legacy left" | "left legacy" => Some((AlignItems::START, Spelling::LegacyLeft)),
            "legacy right" | "right legacy" => Some((AlignItems::END, Spelling::LegacyRight)),
            "legacy center" | "center legacy" => Some((AlignItems::CENTER, Spelling::LegacyCenter)),
            _ => None,
        };
        if let Some((alignment, spelling)) = legacy {
            return Some((Some(alignment), spelling));
        }
    }
    let (safety, keyword) = safety(value);
    if safety != taffy::style::AlignmentSafety::Default && !is_positional(keyword) {
        return None;
    }
    let mut spelling = Spelling::Plain;
    let alignment = match keyword {
        "auto" => return Some((None, Spelling::Plain)),
        "normal" => AlignItems::NORMAL,
        "stretch" => AlignItems::STRETCH,
        "start" => AlignItems::START,
        "end" => AlignItems::END,
        "left" if justify => {
            spelling = Spelling::Left;
            AlignItems::START
        }
        "right" if justify => {
            spelling = Spelling::Right;
            AlignItems::END
        }
        "self-start" => AlignItems::SELF_START,
        "self-end" => AlignItems::SELF_END,
        "flex-start" => AlignItems::FLEX_START,
        "flex-end" => AlignItems::FLEX_END,
        "center" => AlignItems::CENTER,
        "anchor-center" => {
            spelling = Spelling::AnchorCenter;
            AlignItems::CENTER
        }
        "baseline" | "first baseline" => AlignItems::BASELINE,
        "last baseline" => {
            spelling = Spelling::LastBaseline;
            AlignItems::BASELINE
        }
        _ => return None,
    };
    Some((Some(alignment.with_safety(safety)), spelling))
}

fn overflow(value: &str) -> Option<Overflow> {
    Some(match value {
        "visible" => Overflow::Visible,
        "hidden" => Overflow::Hidden,
        "clip" => Overflow::Clip,
        "scroll" | "auto" => Overflow::Scroll,
        _ => return None,
    })
}

impl ComputedStyle {
    pub(crate) fn settle_font(&mut self) {
        let mut axes: Vec<(&str, String)> = Vec::new();
        if self.font_stretch != 100.0 {
            axes.push(("wdth", values::serialize_number(self.font_stretch)));
        }
        if !self.optical_sizing {
            axes.push(("opsz", "none".to_owned()));
        }
        for axis in self
            .font_variations
            .split(',')
            .filter(|axis| !axis.is_empty())
        {
            if let Some((tag, value)) = axis.split_once('=') {
                axes.retain(|(other, _)| *other != tag);
                axes.push((tag, value.to_owned()));
            }
        }
        let mut settings = Vec::new();
        self.variant
            .features(self.letter_spacing != 0.0, &mut settings);
        settings.extend(
            self.font_features
                .split(',')
                .filter(|feature| !feature.is_empty())
                .map(str::to_owned),
        );
        if self.text.keyword("text-spacing-trim") != "space-all"
            && !settings.iter().any(|entry| {
                entry.split_once('=').is_some_and(|(tag, value)| {
                    tag == "chws" || (matches!(tag, "halt" | "palt") && value != "0")
                })
            })
        {
            settings.push("chws=1".to_owned());
        }
        if let Some(tag) = self.variant.position() {
            settings.push(format!("{tag}=1"));
        }
        if let Some(presentation) = self.variant.presentation() {
            settings.push(format!("%{presentation}"));
        }
        settings.extend(self.variant.caps_directive());
        settings.extend(self.variant.adjust_directive());
        settings.extend(self.variant.synthesis_directive());
        if !self.variant.family_features.is_empty() {
            settings.push(self.variant.family_features.to_string());
        }
        if let Some(language) = self.variant.shaping_language() {
            settings.push(format!("&{language}"));
        }
        settings.extend(
            axes.into_iter()
                .map(|(tag, value)| format!("{tag}:{value}")),
        );
        if !self.language.is_empty() {
            settings.push(format!("#{}", self.language));
        }
        let settings = settings.join(",");
        if *self.font_settings != *settings {
            self.font_settings = Rc::from(settings);
        }
    }

    pub(crate) fn copy(&mut self, name: &str, from: &Self) {
        if grid::is_longhand(name) {
            grid::copy(Rc::make_mut(&mut self.grid), name, &from.grid);
            return;
        }
        if let Some(rest) = name.strip_prefix("margin-")
            && let Some(i) = side_index(rest)
        {
            self.margin[i] = from.margin[i];
            return;
        }
        if let Some(rest) = name.strip_prefix("padding-")
            && let Some(i) = side_index(rest)
        {
            self.padding[i] = from.padding[i];
            return;
        }
        if let Some(i) = side_index(name) {
            self.inset[i] = from.inset[i];
            return;
        }
        if let Some(i) = corner_index(name) {
            self.border_radius[i] = from.border_radius[i];
            return;
        }
        if let Some(rest) = name.strip_prefix("border-")
            && !rest.starts_with("image")
        {
            for (i, side) in SIDES.iter().enumerate() {
                if rest == format!("{side}-width") {
                    self.border_width[i] = from.border_width[i];
                } else if rest == format!("{side}-style") {
                    self.border_style[i] = from.border_style[i];
                } else if rest == format!("{side}-color") {
                    self.border_color[i] = from.border_color[i];
                }
            }
            return;
        }
        match name {
            "display" => {
                self.display = from.display;
                self.flow_root = from.flow_root;
                self.ruby = from.ruby;
                if self.generated.list_item != from.generated.list_item {
                    Rc::make_mut(&mut self.generated).list_item = from.generated.list_item;
                }
            }
            "position" => self.position = from.position,
            "float" => self.float = from.float,
            "clear" => self.clear = from.clear,
            "width" | "height" | "min-width" | "min-height" | "max-width" | "max-height" => {
                match name {
                    "width" => self.width = from.width,
                    "height" => self.height = from.height,
                    "min-width" => self.min_width = from.min_width,
                    "min-height" => self.min_height = from.min_height,
                    "max-width" => self.max_width = from.max_width,
                    _ => self.max_height = from.max_height,
                }
                self.copy_content_size(name, from);
            }
            "box-sizing" => self.box_sizing = from.box_sizing,
            "flex-direction" => self.flex_direction = from.flex_direction,
            "flex-wrap" => self.flex_wrap = from.flex_wrap,
            "flex-grow" => self.flex_grow = from.flex_grow,
            "flex-shrink" => self.flex_shrink = from.flex_shrink,
            "flex-basis" => {
                self.flex_basis = from.flex_basis;
                self.flex_basis_percent = from.flex_basis_percent;
                self.copy_content_size(name, from);
            }
            "justify-content" | "align-items" | "align-self" | "align-content"
            | "justify-items" | "justify-self" => {
                match name {
                    "justify-content" => self.justify_content = from.justify_content,
                    "align-items" => self.align_items = from.align_items,
                    "align-self" => self.align_self = from.align_self,
                    "align-content" => self.align_content = from.align_content,
                    "justify-items" => self.justify_items = from.justify_items,
                    _ => self.justify_self = from.justify_self,
                }
                if let Some(slot) = ALIGNMENTS.iter().position(|known| *known == name) {
                    self.spelling[slot] = from.spelling[slot];
                }
            }
            "row-gap" => self.row_gap = from.row_gap,
            "column-gap" => self.column_gap = from.column_gap,
            "overflow-x" => {
                self.overflow_x = from.computed_overflow()[0];
                self.overflow_auto[0] = from.overflow_auto[0];
            }
            "overflow-y" => {
                self.overflow_y = from.computed_overflow()[1];
                self.overflow_auto[1] = from.overflow_auto[1];
            }
            "aspect-ratio" => {
                self.aspect_ratio = from.aspect_ratio;
                self.aspect_auto = from.aspect_auto;
            }
            "object-fit" => self.object_fit = from.object_fit,
            "touch-action" => self.touch_action = from.touch_action,
            "field-sizing" => self.field_sizing_content = from.field_sizing_content,
            "initial-letter" => self.initial_letter = from.initial_letter,
            "user-select" => self.user_select = from.user_select,
            "-webkit-user-modify" => self.user_modify = from.user_modify,
            "-webkit-user-drag" => self.user_drag = from.user_drag,
            "-webkit-line-break" => self.line_break = from.line_break,
            "object-position" => self.object_position = from.object_position,
            "z-index" => self.z_index = from.z_index,
            "order" => self.order = from.order,
            "reading-flow" => self.reading_flow = from.reading_flow,
            "scroll-marker-group" => self.scroll_marker_group = from.scroll_marker_group,
            "scroll-target-group" => self.scroll_target_group = from.scroll_target_group,
            "reading-order" => self.reading_order = from.reading_order,
            "shape-outside" => self.shape_outside.clone_from(&from.shape_outside),
            "shape-margin" => self.shape_margin = from.shape_margin,
            "clip" => self.clip = from.clip,
            "shape-image-threshold" => self.shape_image_threshold = from.shape_image_threshold,
            "opacity" => self.opacity = from.opacity,
            "zoom" => self.zoom = from.zoom,
            "background-color" => self.background_color = from.background_color,
            "color" => self.color = from.color,
            "font-size" => {
                self.font_size = from.font_size;
                self.font_keyword = from.font_keyword;
            }
            "font-weight" => self.font_weight = from.font_weight,
            "font-style" => {
                self.italic = from.italic;
                self.oblique = from.oblique;
            }
            "font-family" => self.font_family = from.font_family.clone(),
            "line-height" => self.line_height = from.line_height,
            "text-align" => self.text_align = from.text_align,
            "border-collapse" => self.border_collapse = from.border_collapse,
            "border-spacing" => self.border_spacing = from.border_spacing,
            "-webkit-border-horizontal-spacing" => {
                self.border_spacing[0] = from.border_spacing[0];
            }
            "-webkit-border-vertical-spacing" => self.border_spacing[1] = from.border_spacing[1],
            "overlay" => self.overlay = from.overlay,
            "baseline-source" => self.baseline_source = from.baseline_source,
            "timeline-scope" => self.timeline_scope.clone_from(&from.timeline_scope),
            "table-layout" => self.table_fixed = from.table_fixed,
            "caption-side" => self.caption_bottom = from.caption_bottom,
            "empty-cells" => self.empty_cells_hide = from.empty_cells_hide,
            "visibility" => {
                self.visible = from.visible;
                self.collapse = from.collapse;
            }
            "pointer-events" => self.pointer_events = from.pointer_events,
            "white-space-collapse" => self.white_space.collapse = from.white_space.collapse,
            "text-wrap-mode" => self.white_space.wrap = from.white_space.wrap,
            "text-wrap-style" => self.text_wrap_style = from.text_wrap_style,
            "line-break" => self.line_break = from.line_break,
            "letter-spacing" => {
                self.letter_spacing = from.letter_spacing;
                self.settle_font();
            }
            "text-transform" => self.text_transform = from.text_transform,
            "direction" => self.rtl = from.rtl,
            "unicode-bidi" => self.unicode_bidi = from.unicode_bidi,
            "vertical-align" => self.vertical_align = from.vertical_align,
            "text-indent" => {
                self.text_indent = from.text_indent;
                self.text_indent_hanging = from.text_indent_hanging;
                self.text_indent_each_line = from.text_indent_each_line;
            }
            "word-spacing" => self.word_spacing = from.word_spacing,
            "overflow-wrap" => self.overflow_wrap = from.overflow_wrap,
            "word-break" => self.word_break = from.word_break,
            "text-overflow" => {
                self.ellipsis = from.ellipsis;
                self.ellipsis_text.clone_from(&from.ellipsis_text);
            }
            "text-box-trim" => self.text_box_trim = from.text_box_trim,
            "text-box-edge" => self.text_box_edge = from.text_box_edge,
            "overflow-anchor" => self.overflow_anchor = from.overflow_anchor,
            "-webkit-line-clamp" => self.line_clamp = from.line_clamp,
            "-webkit-box-orient" => self.box_orient_vertical = from.box_orient_vertical,
            "-webkit-box-flex" => self.box_flex = from.box_flex,
            "-webkit-box-ordinal-group" => self.box_ordinal_group = from.box_ordinal_group,
            "-webkit-box-pack" => self.box_pack = from.box_pack,
            "-webkit-box-align" => self.box_align = from.box_align,
            "-webkit-box-direction" => self.box_reverse = from.box_reverse,
            "font-variant-numeric" => self.numeric = from.numeric,
            "font-feature-settings" => {
                self.font_features = from.font_features.clone();
                self.settle_font();
            }
            "font-variation-settings" => {
                self.font_variations = from.font_variations.clone();
                self.settle_font();
            }
            "font-stretch" => {
                self.font_stretch = from.font_stretch;
                self.settle_font();
            }
            "font-optical-sizing" => {
                self.optical_sizing = from.optical_sizing;
                self.settle_font();
            }
            "appearance" => {
                self.appearance = from.appearance;
                self.appearance_keyword = from.appearance_keyword;
            }
            "accent-color" => self.accent_color = from.accent_color,
            "caret-color" => self.caret_color = from.caret_color,
            "print-color-adjust" => self.print_exact = from.print_exact,
            "color-scheme" => {
                self.color_scheme = from.color_scheme;
                self.color_scheme_css.clone_from(&from.color_scheme_css);
                self.dark = from.dark;
            }
            "text-decoration-line" => self.text_decoration_line = from.text_decoration_line,
            "text-decoration-style" => self.text_decoration_style = from.text_decoration_style,
            "text-decoration-color" => self.text_decoration_color = from.text_decoration_color,
            "text-decoration-thickness" => {
                self.text_decoration_thickness = from.text_decoration_thickness;
            }
            "text-decoration-inset" => self.text_decoration_inset = from.text_decoration_inset,
            "container-type" => self.container_type = from.container_type,
            "container-name" => self.container_name = from.container_name.clone(),
            "view-transition-name" => {
                self.view_transition_name = from.view_transition_name.clone();
            }
            "view-transition-class" => {
                self.view_transition_class = from.view_transition_class.clone();
            }
            "view-transition-group" => {
                self.view_transition_group = from.view_transition_group.clone();
            }
            "view-transition-scope" => self.view_transition_scope = from.view_transition_scope,
            "contain" => self.contain = from.contain,
            "contain-intrinsic-width" => self.contain_intrinsic[0] = from.contain_intrinsic[0],
            "contain-intrinsic-height" => self.contain_intrinsic[1] = from.contain_intrinsic[1],
            "content-visibility" => self.content_visibility = from.content_visibility,
            _ if is_stored_as_text(name) => {
                let value = from.inert_value(inert_key(name)).map(str::to_owned);
                self.store_inert(inert_key(name), value);
            }
            _ if snap::is_longhand(name) => {
                snap::copy(Rc::make_mut(&mut self.snap), name, &from.snap)
            }
            _ if anchored::is_longhand(name) => {
                anchored::copy(Rc::make_mut(&mut self.anchoring), name, &from.anchoring);
            }
            _ if multicol::is_longhand(name) => {
                multicol::copy(Rc::make_mut(&mut self.multicol), name, &from.multicol);
            }
            _ if motion::index(name).is_some() => {
                motion::copy(Rc::make_mut(&mut self.motion), name, &from.motion);
            }
            _ if paint::is_longhand(name) => {
                paint::copy(Rc::make_mut(&mut self.paint), name, &from.paint)
            }
            _ if svg::is_longhand(name) => svg::copy(Rc::make_mut(&mut self.svg), name, &from.svg),
            _ if typography::is_longhand(name) => {
                typography::copy(Rc::make_mut(&mut self.text), name, &from.text);
                if name == "text-spacing-trim" {
                    self.settle_font();
                }
            }
            _ if variant::is_longhand(name) => {
                variant::copy(&mut self.variant, name, &from.variant);
                self.settle_font();
            }
            _ if generated::is_longhand(name) => {
                generated::copy(Rc::make_mut(&mut self.generated), name, &from.generated);
            }
            _ => {}
        }
    }

    pub(crate) fn set(&mut self, name: &str, value: &str, parent: &Self, units: &Units) -> bool {
        let len = |v: &str| values::length(v, units);
        let anchored = |v: &str, allowed: u8| {
            if v == "auto" {
                Some(None)
            } else {
                values::length_with(v, units, allowed).map(Some)
            }
        };
        if grid::is_longhand(name) {
            return grid::set(Rc::make_mut(&mut self.grid), name, value, units);
        }
        if is_stored_as_text(name) {
            return self.set_inert(name, value);
        }
        if snap::is_longhand(name) {
            return snap::set(Rc::make_mut(&mut self.snap), name, value, units);
        }
        if multicol::is_longhand(name) {
            return multicol::set(
                Rc::make_mut(&mut self.multicol),
                name,
                value,
                units,
                self.dark,
            );
        }
        if motion::index(name).is_some() {
            return motion::set(Rc::make_mut(&mut self.motion), name, value);
        }
        if paint::is_longhand(name) {
            return paint::set(Rc::make_mut(&mut self.paint), name, value, units, self.dark);
        }
        if generated::is_longhand(name) {
            return generated::set(
                Rc::make_mut(&mut self.generated),
                name,
                value,
                units,
                self.dark,
            );
        }
        if svg::is_longhand(name) {
            return svg::set(Rc::make_mut(&mut self.svg), name, value, units, self.dark);
        }
        if name == "math-depth" {
            return typography::math_depth(value, &parent.text, units)
                .map(|depth| Rc::make_mut(&mut self.text).math_depth = depth)
                .is_some();
        }
        if typography::is_longhand(name) {
            let set = typography::set(Rc::make_mut(&mut self.text), name, value, units, self.dark);
            if set && name == "text-spacing-trim" {
                self.settle_font();
            }
            return set;
        }
        if variant::is_longhand(name) {
            if !variant::set(&mut self.variant, name, value) {
                return false;
            }
            self.settle_font();
            return true;
        }
        if let Some(rest) = name.strip_prefix("margin-")
            && let Some(i) = side_index(rest)
        {
            return anchored(value, values::ALLOW_ANCHOR_SIZE)
                .map(|v| self.margin[i] = v)
                .is_some();
        }
        if let Some(rest) = name.strip_prefix("padding-")
            && let Some(i) = side_index(rest)
        {
            return len(value)
                .map(|v| self.padding[i] = v.non_negative())
                .is_some();
        }
        if let Some(i) = side_index(name) {
            return anchored(value, values::ALLOW_ANCHOR | values::ALLOW_ANCHOR_SIZE)
                .map(|v| self.inset[i] = v)
                .is_some();
        }
        if anchored::is_longhand(name) {
            return anchored::set(Rc::make_mut(&mut self.anchoring), name, value);
        }
        if let Some(i) = corner_index(name) {
            let parts = values::words(value);
            let radius = match parts[..] {
                [both] => len(both)
                    .filter(|l| l.px >= 0.0 && l.pct >= 0.0)
                    .map(|l| [l, l]),
                [x, y] => len(x)
                    .zip(len(y))
                    .filter(|(x, y)| x.px >= 0.0 && x.pct >= 0.0 && y.px >= 0.0 && y.pct >= 0.0)
                    .map(|(x, y)| [x, y]),
                _ => None,
            };
            return radius.map(|v| self.border_radius[i] = v).is_some();
        }
        if let Some(rest) = name.strip_prefix("border-") {
            for (i, side) in SIDES.iter().enumerate() {
                let Some(kind) = rest.strip_prefix(side).and_then(|k| k.strip_prefix('-')) else {
                    continue;
                };
                return match kind {
                    "width" => match value {
                        "thin" => Some(1.0),
                        "medium" => Some(3.0),
                        "thick" => Some(5.0),
                        _ => len(value).filter(|l| l.pct == 0.0).map(|l| l.px.max(0.0)),
                    }
                    .map(|v| self.border_width[i] = crate::device::line_width(v))
                    .is_some(),
                    "style" => border_style(value)
                        .map(|v| self.border_style[i] = v)
                        .is_some(),
                    "color" => values::color(value, self.color, self.dark)
                        .map(|v| self.border_color[i] = v)
                        .is_some(),
                    _ => false,
                };
            }
        }

        match name {
            "display" => {
                let Some(canonical) = canonical_display(&values::words(value)) else {
                    return false;
                };
                let parts: Vec<&str> = canonical.split(' ').collect();
                let display = match parts.as_slice() {
                    ["none"] => Display::None,
                    ["contents"] => Display::Contents,
                    ["block" | "flow-root" | "list-item"] | ["flow-root", "list-item"] => {
                        Display::Block
                    }
                    ["inline"] => Display::Inline,
                    ["inline-block"] => Display::InlineBlock,
                    ["table"] => Display::Table,
                    ["inline-table"] => Display::InlineTable,
                    ["table-row-group"] => Display::TableRowGroup,
                    ["table-header-group"] => Display::TableHeaderGroup,
                    ["table-footer-group"] => Display::TableFooterGroup,
                    ["table-row"] => Display::TableRow,
                    ["table-cell"] => Display::TableCell,
                    ["table-caption"] => Display::TableCaption,
                    ["table-column"] => Display::TableColumn,
                    ["table-column-group"] => Display::TableColumnGroup,
                    ["flex"] => Display::Flex,
                    ["inline-flex"] => Display::InlineFlex,
                    ["grid"] => Display::Grid,
                    ["inline-grid"] => Display::InlineGrid,
                    ["-webkit-box"] => Display::WebkitBox,
                    ["-webkit-inline-box"] => Display::WebkitInlineBox,
                    ["ruby"] | ["inline", "ruby"] => Display::Ruby,
                    ["block", "ruby"] => Display::Block,
                    ["ruby-text"] => Display::RubyText,
                    _ => return false,
                };
                self.flow_root = parts[0] == "flow-root";
                self.ruby = matches!(parts.as_slice(), ["block", "ruby"]);
                let list_item = parts.last() == Some(&"list-item");
                if self.generated.list_item != list_item {
                    Rc::make_mut(&mut self.generated).list_item = list_item;
                }
                self.display = display;
                true
            }
            "float" | "clear" => match Float::parse(value, name == "clear") {
                Some(side) => {
                    if name == "float" {
                        self.float = side;
                    } else {
                        self.clear = side;
                    }
                    true
                }
                None => false,
            },
            "position" => {
                self.position = match value {
                    "static" => Position::Static,
                    "relative" => Position::Relative,
                    "absolute" => Position::Absolute,
                    "fixed" => Position::Fixed,
                    "sticky" => Position::Sticky,
                    _ => return false,
                };
                true
            }
            "width" | "height" | "min-width" | "min-height" => {
                let content = ContentSize::parse(value);
                let parsed = match value {
                    "auto" => Some(None),
                    _ if content.is_some() => Some(None),
                    _ => values::length_with(value, units, values::ALLOW_ANCHOR_SIZE).map(Some),
                };
                let Some(parsed) = parsed else { return false };
                self.set_content_size(name, content);
                match name {
                    "width" => self.width = parsed,
                    "height" => self.height = parsed,
                    "min-width" => self.min_width = parsed,
                    _ => self.min_height = parsed,
                }
                true
            }
            "max-width" | "max-height" => {
                let content = ContentSize::parse(value);
                let parsed = match value {
                    "none" => Some(None),
                    _ if content.is_some() => Some(None),
                    _ => values::length_with(value, units, values::ALLOW_ANCHOR_SIZE).map(Some),
                };
                let Some(parsed) = parsed else { return false };
                self.set_content_size(name, content);
                if name == "max-width" {
                    self.max_width = parsed;
                } else {
                    self.max_height = parsed;
                }
                true
            }
            "box-sizing" => {
                self.box_sizing = match value {
                    "border-box" => BoxSizing::BorderBox,
                    "content-box" => BoxSizing::ContentBox,
                    _ => return false,
                };
                true
            }
            "flex-direction" => {
                self.flex_direction = match value {
                    "row" => FlexDirection::Row,
                    "row-reverse" => FlexDirection::RowReverse,
                    "column" => FlexDirection::Column,
                    "column-reverse" => FlexDirection::ColumnReverse,
                    _ => return false,
                };
                true
            }
            "flex-wrap" => {
                self.flex_wrap = match value {
                    "nowrap" => FlexWrap::NoWrap,
                    "wrap" => FlexWrap::Wrap,
                    "wrap-reverse" => FlexWrap::WrapReverse,
                    _ => return false,
                };
                true
            }
            "flex-grow" => values::number(value, units)
                .map(|v| self.flex_grow = v)
                .is_some(),
            "flex-shrink" => values::number(value, units)
                .map(|v| self.flex_shrink = v)
                .is_some(),
            "flex-basis" => match value {
                "auto" | "content" => {
                    self.flex_basis = None;
                    self.set_content_size(name, None);
                    true
                }
                _ if ContentSize::parse(value).is_some() => {
                    self.flex_basis = None;
                    self.set_content_size(name, ContentSize::parse(value));
                    true
                }
                _ => len(value)
                    .map(|v| {
                        self.flex_basis_percent = value.ends_with('%');
                        self.flex_basis = Some(if v == Len::ZERO && value.ends_with('%') {
                            Len::ZERO_PERCENT
                        } else {
                            v
                        });
                    })
                    .is_some(),
            },
            "justify-content" | "align-content" => {
                let justify = name == "justify-content";
                let Some((alignment, spelling)) = content_alignment(value, justify) else {
                    return false;
                };
                if justify {
                    self.justify_content = alignment;
                    self.spelling[JUSTIFY_CONTENT] = spelling;
                } else {
                    self.align_content = alignment;
                    self.spelling[ALIGN_CONTENT] = spelling;
                }
                true
            }
            "align-items" | "justify-items" | "align-self" | "justify-self" => {
                let justify = name.starts_with("justify");
                let Some((alignment, spelling)) = item_alignment(value, justify) else {
                    return false;
                };
                if spelling == Spelling::AnchorCenter && name.ends_with("-items") {
                    return false;
                }
                match name {
                    "align-items" if alignment.is_some() || value == "normal" => {
                        self.align_items = alignment.unwrap_or(AlignItems::NORMAL);
                    }
                    "justify-items" if alignment.is_some() || value == "normal" => {
                        self.justify_items = alignment.unwrap_or(AlignItems::NORMAL);
                    }
                    "align-self" => self.align_self = alignment,
                    "justify-self" => self.justify_self = alignment,
                    _ => return false,
                }
                if let Some(slot) = ALIGNMENTS.iter().position(|known| *known == name) {
                    self.spelling[slot] = spelling;
                }
                true
            }
            "row-gap" | "column-gap" => {
                let parsed = if value == "normal" {
                    Some(None)
                } else {
                    len(value).map(Some)
                };
                let Some(parsed) = parsed else { return false };
                if name == "row-gap" {
                    self.row_gap = parsed;
                } else {
                    self.column_gap = parsed;
                }
                true
            }
            "overflow-x" | "overflow-y" => {
                let Some(parsed) = overflow(value) else {
                    return false;
                };
                let axis = usize::from(name == "overflow-y");
                if axis == 0 {
                    self.overflow_x = parsed;
                } else {
                    self.overflow_y = parsed;
                }
                self.overflow_auto[axis] = value == "auto";
                true
            }
            "aspect-ratio" => {
                if value == "auto" {
                    self.aspect_ratio = None;
                    self.aspect_auto = false;
                    return true;
                }
                let (auto, value) = match value
                    .strip_prefix("auto ")
                    .or_else(|| value.strip_suffix(" auto"))
                {
                    Some(rest) => (true, rest.trim()),
                    None => (false, value),
                };
                self.aspect_auto = auto;
                let ratio = value.split_once('/').map_or_else(
                    || Some([values::number(value, units)?, 1.0]),
                    |(a, b)| {
                        Some([
                            values::number(a.trim(), units)?,
                            values::number(b.trim(), units)?,
                        ])
                    },
                );
                ratio.map(|r| self.aspect_ratio = Some(r)).is_some()
            }
            "order" => values::integer(value, units)
                .map(|v| self.order = v)
                .is_some(),
            "reading-order" => values::integer(value, units)
                .map(|v| self.reading_order = v)
                .is_some(),
            "reading-flow" => ReadingFlow::parse(value)
                .map(|v| self.reading_flow = v)
                .is_some(),
            "scroll-marker-group" => MarkerGroup::parse(value)
                .map(|v| self.scroll_marker_group = v)
                .is_some(),
            "scroll-target-group" => match value {
                "none" => {
                    self.scroll_target_group = false;
                    true
                }
                "auto" => {
                    self.scroll_target_group = true;
                    true
                }
                _ => false,
            },
            "shape-outside" => ShapeOutside::parse(value, units, self.dark)
                .map(|v| self.shape_outside = v)
                .is_some(),
            "clip" => parse_clip(value, units)
                .map(|clip| self.clip = clip)
                .is_some(),
            "shape-margin" => values::length(value, units)
                .filter(|len| len.px >= 0.0 && len.pct >= 0.0)
                .map(|v| self.shape_margin = v)
                .is_some(),
            "shape-image-threshold" => values::number_or_length(value, units)
                .and_then(|v| match v {
                    Ok(number) => Some(number),
                    Err(len) if len.px == 0.0 && value.trim_end().ends_with('%') => {
                        Some(len.pct / 100.0)
                    }
                    Err(_) => None,
                })
                .map(|v| self.shape_image_threshold = v.clamp(0.0, 1.0))
                .is_some(),
            "z-index" => match value {
                "auto" => {
                    self.z_index = None;
                    true
                }
                _ => values::integer(value, units)
                    .map(|v| self.z_index = Some(v))
                    .is_some(),
            },
            "zoom" => match value {
                "normal" => Some(1.0),
                _ => values::number_or_length(value, units).and_then(|v| match v {
                    Ok(number) => Some(number),
                    Err(len) if len.px == 0.0 && len.expr == 0 => Some(len.pct / 100.0),
                    Err(_) => None,
                }),
            }
            .filter(|zoom| *zoom >= 0.0)
            .map(|zoom| self.zoom = if zoom == 0.0 { 1.0 } else { zoom })
            .is_some(),
            "opacity" => values::number_or_length(value, units)
                .map(|v| {
                    self.opacity = match v {
                        Ok(number) => number,
                        Err(len) => len.pct / 100.0,
                    }
                    .clamp(0.0, 1.0);
                })
                .is_some(),
            "background-color" => values::color(value, self.color, self.dark)
                .map(|v| self.background_color = v)
                .is_some(),
            "appearance" => {
                let Some(index) = APPEARANCES.iter().position(|word| *word == value) else {
                    return false;
                };
                self.appearance = index != 0 && value != "base";
                self.appearance_keyword = index as u8;
                true
            }
            "print-color-adjust" => {
                self.print_exact = match value {
                    "economy" => false,
                    "exact" => true,
                    _ => return false,
                };
                true
            }
            "accent-color" | "caret-color" => {
                let color = if value == "auto" {
                    None
                } else {
                    match values::color(value, self.color, self.dark) {
                        Some(color) => Some(color),
                        None => return false,
                    }
                };
                if name == "accent-color" {
                    self.accent_color = color;
                } else {
                    self.caret_color = color;
                }
                true
            }
            "color" => values::color(value, parent.color, self.dark)
                .map(|v| self.color = v.resolve(parent.color))
                .is_some(),
            "font-size" => {
                let parent_size = parent.font_size * self.effective_zoom / parent.effective_zoom;
                let keyword = FONT_KEYWORDS.iter().position(|&keyword| keyword == value);
                let size = keyword
                    .map(|index| KEYWORD_SIZES[index] / 16.0 * units.medium)
                    .or(match value {
                        "smaller" => Some(parent_size / 1.2),
                        "larger" => Some(parent_size * 1.2),
                        "math" => Some(
                            parent_size
                                * typography::math_scale(
                                    parent.text.math_depth,
                                    self.text.math_depth,
                                ),
                        ),
                        _ => None,
                    })
                    .or_else(|| crate::apple::text_style_size(value).map(|size| size * units.zoom))
                    .or_else(|| {
                        let font_units = Units {
                            em: parent_size,
                            ..*units
                        };
                        values::length(value, &font_units).map(|l| l.resolve(parent_size))
                    });
                let Some(size) = size else {
                    return false;
                };
                self.font_size = size.max(0.0);
                self.font_keyword = match keyword {
                    Some(index) => u8::try_from(index).ok().map(|index| (index, 1.0)),
                    None => {
                        let factor = match value {
                            "smaller" => Some(1.0 / 1.2),
                            "larger" => Some(1.2),
                            "math" => Some(typography::math_scale(
                                parent.text.math_depth,
                                self.text.math_depth,
                            )),
                            _ => parent_relative(value),
                        };
                        factor.and_then(|factor| {
                            parent
                                .font_keyword
                                .map(|(index, scale)| (index, scale * factor))
                        })
                    }
                };
                true
            }
            "font-weight" => {
                let weight = match value {
                    "normal" => Some(400.0),
                    "bold" => Some(700.0),
                    "bolder" => Some(match parent.font_weight {
                        weight if weight < 350.0 => 400.0,
                        weight if weight < 550.0 => 700.0,
                        _ => 900.0,
                    }),
                    "lighter" => Some(match parent.font_weight {
                        weight if weight < 550.0 => 100.0,
                        weight if weight < 750.0 => 400.0,
                        _ => 700.0,
                    }),
                    _ => values::number(value, units).map(|n| n.clamp(1.0, 1000.0)),
                };
                weight.map(|v| self.font_weight = v).is_some()
            }
            "font-style" => {
                let words = values::words(value);
                (self.italic, self.oblique) = match words.as_slice() {
                    ["normal"] => (false, None),
                    ["italic"] => (true, None),
                    ["oblique"] => (true, Some(None)),
                    ["oblique", angle] => match paint::angle(angle) {
                        Some(degrees) if (-90.0..=90.0).contains(&degrees) => {
                            (true, Some(Some(degrees)))
                        }
                        _ => return false,
                    },
                    _ => return false,
                };
                true
            }
            "font-family" if is_family_list(value) => {
                self.font_family = Rc::from(value);
                true
            }
            "line-height" => {
                let parsed = match value {
                    "normal" => Some(LineHeight::Normal),
                    _ => values::number_or_length(value, units).map(|v| match v {
                        Ok(number) => LineHeight::Number(number),
                        Err(len) => LineHeight::Px(len.resolve(self.font_size)),
                    }),
                };
                parsed.map(|v| self.line_height = v).is_some()
            }
            "object-fit" => ObjectFit::KEYWORDS
                .iter()
                .find(|(keyword, _)| *keyword == value)
                .map(|(_, fit)| self.object_fit = *fit)
                .is_some(),
            "object-position" => values::position(value, units)
                .map(|position| self.object_position = position)
                .is_some(),
            "border-collapse" => match value {
                "separate" | "collapse" => {
                    self.border_collapse = value == "collapse";
                    true
                }
                _ => false,
            },
            "table-layout" => match value {
                "auto" | "fixed" => {
                    self.table_fixed = value == "fixed";
                    true
                }
                _ => false,
            },
            "caption-side" => match value {
                "top" | "bottom" => {
                    self.caption_bottom = value == "bottom";
                    true
                }
                _ => false,
            },
            "empty-cells" => match value {
                "show" | "hide" => {
                    self.empty_cells_hide = value == "hide";
                    true
                }
                _ => false,
            },
            "border-spacing" => {
                let parts: Vec<Option<f32>> = values::words(value)
                    .into_iter()
                    .map(|part| {
                        len(part)
                            .filter(|l| l.pct == 0.0 && l.px >= 0.0)
                            .map(|l| l.px)
                    })
                    .collect();
                match parts.as_slice() {
                    [Some(both)] => self.border_spacing = [*both, *both],
                    [Some(horizontal), Some(vertical)] => {
                        self.border_spacing = [*horizontal, *vertical];
                    }
                    _ => return false,
                }
                true
            }
            "timeline-scope" => {
                if value == "none" {
                    self.timeline_scope = None;
                    return true;
                }
                let names: Option<Vec<Rc<str>>> = values::split_top_level(value, ',')
                    .into_iter()
                    .map(|name| {
                        let name = name.trim();
                        (name.starts_with("--") && is_ident(name)).then(|| Rc::from(name))
                    })
                    .collect();
                let Some(names) = names else { return false };
                self.timeline_scope = Some(Rc::from(names));
                true
            }
            "baseline-source" => BASELINE_SOURCES
                .iter()
                .position(|word| *word == value)
                .map(|index| self.baseline_source = index as u8)
                .is_some(),
            "overlay" => match value {
                "none" | "auto" => {
                    self.overlay = value == "auto";
                    true
                }
                _ => false,
            },
            "-webkit-border-horizontal-spacing" | "-webkit-border-vertical-spacing" => len(value)
                .filter(|l| l.pct == 0.0 && l.px >= 0.0)
                .map(|l| self.border_spacing[usize::from(name.contains("vertical"))] = l.px)
                .is_some(),
            "text-align" => {
                self.text_align = match value {
                    "start" => TextAlign::Start,
                    "end" => TextAlign::End,
                    "left" => TextAlign::Left,
                    "right" => TextAlign::Right,
                    "center" | "-internal-center" => TextAlign::Center,
                    "-webkit-center" => TextAlign::WebkitCenter,
                    "-webkit-left" => TextAlign::WebkitLeft,
                    "-webkit-right" => TextAlign::WebkitRight,
                    "justify" => TextAlign::Justify,
                    _ => return false,
                };
                true
            }
            "visibility" => {
                (self.visible, self.collapse) = match value {
                    "visible" => (true, false),
                    "hidden" => (false, false),
                    "collapse" => (false, true),
                    _ => return false,
                };
                true
            }
            "pointer-events" => {
                let Some(index) = POINTER_EVENTS
                    .iter()
                    .position(|keyword| keyword.eq_ignore_ascii_case(value))
                else {
                    return false;
                };
                self.pointer_events = index as u8;
                true
            }
            "-webkit-user-drag" => {
                let Some(index) = USER_DRAG
                    .iter()
                    .position(|known| known.eq_ignore_ascii_case(value))
                else {
                    return false;
                };
                self.user_drag = index as u8;
                true
            }
            "-webkit-user-modify" => {
                let Some(index) = USER_MODIFY
                    .iter()
                    .position(|known| known.eq_ignore_ascii_case(value))
                else {
                    return false;
                };
                self.user_modify = index as u8;
                true
            }
            "user-select" => {
                let Some(index) = USER_SELECT
                    .iter()
                    .position(|known| known.eq_ignore_ascii_case(value))
                else {
                    return false;
                };
                self.user_select = index as u8;
                true
            }
            "touch-action" => {
                let Some(action) = parse_touch_action(value) else {
                    return false;
                };
                self.touch_action = action;
                true
            }
            "initial-letter" => {
                let Some(letter) = crate::letter::InitialLetter::parse(value, units) else {
                    return false;
                };
                self.initial_letter = letter;
                true
            }
            "field-sizing" => {
                self.field_sizing_content = match value {
                    "content" => true,
                    "fixed" => false,
                    _ => return false,
                };
                true
            }
            "white-space-collapse" => {
                let Some(collapse) = Collapse::parse(value) else {
                    return false;
                };
                self.white_space.collapse = collapse;
                true
            }
            "text-wrap-mode" => {
                self.white_space.wrap = match value {
                    "wrap" => true,
                    "nowrap" => false,
                    _ => return false,
                };
                true
            }
            "text-wrap-style" => {
                let Some(style) = WrapStyle::parse(value) else {
                    return false;
                };
                self.text_wrap_style = style;
                true
            }
            "line-break" | "-webkit-line-break" => {
                let excluded = if name == "line-break" {
                    LineBreak::AfterWhiteSpace
                } else {
                    LineBreak::Anywhere
                };
                let Some(line_break) = LineBreak::parse(value).filter(|&parsed| parsed != excluded)
                else {
                    return false;
                };
                self.line_break = line_break;
                true
            }
            "letter-spacing" => {
                let spacing = match value {
                    "normal" => Some(0.0),
                    _ => len(value).map(|l| l.resolve(self.font_size)),
                };
                let Some(spacing) = spacing else {
                    return false;
                };
                self.letter_spacing = spacing;
                self.settle_font();
                true
            }
            "direction" => {
                self.rtl = match value {
                    "ltr" => false,
                    "rtl" => true,
                    _ => return false,
                };
                true
            }
            "unicode-bidi" => UnicodeBidi::KEYWORDS
                .iter()
                .find(|(keyword, _)| *keyword == value)
                .map(|(_, bidi)| self.unicode_bidi = *bidi)
                .is_some(),
            "vertical-align" => VerticalAlign::KEYWORDS
                .iter()
                .find(|(keyword, _)| *keyword == value)
                .map(|(_, align)| *align)
                .or_else(|| {
                    len(value).map(|l| {
                        VerticalAlign::Length(Len {
                            px: l.px,
                            pct: l.pct,
                            expr: 0,
                        })
                    })
                })
                .map(|align| self.vertical_align = align)
                .is_some(),
            "text-indent" => {
                let mut rest = value.trim();
                let mut flags = [false; 2];
                'strip: loop {
                    for (index, keyword) in ["hanging", "each-line"].into_iter().enumerate() {
                        if flags[index] {
                            continue;
                        }
                        let tail = rest.len().checked_sub(keyword.len()).filter(|&at| {
                            rest.is_char_boundary(at)
                                && rest[at..].eq_ignore_ascii_case(keyword)
                                && (at == 0 || rest[..at].ends_with(char::is_whitespace))
                        });
                        let head = rest.get(..keyword.len()).filter(|head| {
                            head.eq_ignore_ascii_case(keyword)
                                && rest[keyword.len()..].starts_with(char::is_whitespace)
                        });
                        if let Some(at) = tail {
                            rest = rest[..at].trim_end();
                        } else if head.is_some() {
                            rest = rest[keyword.len()..].trim_start();
                        } else {
                            continue;
                        }
                        flags[index] = true;
                        continue 'strip;
                    }
                    break;
                }
                let Some(length) = len(rest) else {
                    return false;
                };
                self.text_indent = length;
                [self.text_indent_hanging, self.text_indent_each_line] = flags;
                true
            }
            "word-spacing" => match value {
                "normal" => {
                    self.word_spacing = 0.0;
                    true
                }
                _ => len(value)
                    .filter(|l| l.pct == 0.0)
                    .map(|l| self.word_spacing = l.px)
                    .is_some(),
            },
            "overflow-wrap" | "word-wrap" => {
                self.overflow_wrap = match value {
                    "normal" => OverflowWrap::Normal,
                    "break-word" => OverflowWrap::BreakWord,
                    "anywhere" => OverflowWrap::Anywhere,
                    _ => return false,
                };
                true
            }
            "word-break" => {
                self.word_break = match value {
                    "normal" => WordBreak::Normal,
                    "break-all" => WordBreak::BreakAll,
                    "keep-all" => WordBreak::KeepAll,
                    "break-word" => WordBreak::BreakWord,
                    "auto-phrase" => WordBreak::AutoPhrase,
                    _ => return false,
                };
                true
            }
            "text-box-trim" => {
                self.text_box_trim = match value {
                    "none" => [false, false],
                    "trim-start" => [true, false],
                    "trim-end" => [false, true],
                    "trim-both" => [true, true],
                    _ => return false,
                };
                true
            }
            "overflow-anchor" => {
                self.overflow_anchor = match value {
                    "auto" => true,
                    "none" => false,
                    _ => return false,
                };
                true
            }
            "text-box-edge" => {
                let Some(edge) = text_box_edge(value) else {
                    return false;
                };
                self.text_box_edge = edge;
                true
            }
            "text-overflow" => {
                (self.ellipsis, self.ellipsis_text) = match value {
                    "clip" => (false, None),
                    "ellipsis" => (true, None),
                    _ => match css_string(value) {
                        Some(text) => (true, Some(text)),
                        None => return false,
                    },
                };
                true
            }
            "-webkit-line-clamp" => match value {
                "none" => {
                    self.line_clamp = None;
                    true
                }
                _ => values::integer(value, units)
                    .and_then(|lines| u32::try_from(lines).ok())
                    .filter(|lines| *lines > 0)
                    .map(|lines| self.line_clamp = Some(lines))
                    .is_some(),
            },
            "-webkit-box-orient" => {
                self.box_orient_vertical = match value {
                    "vertical" | "block-axis" => true,
                    "horizontal" | "inline-axis" => false,
                    _ => return false,
                };
                true
            }
            "-webkit-box-flex" => values::number(value, units)
                .map(|flex| self.box_flex = flex)
                .is_some(),
            "-webkit-box-ordinal-group" => values::integer(value, units)
                .and_then(|group| u32::try_from(group).ok())
                .filter(|group| *group > 0)
                .map(|group| self.box_ordinal_group = group)
                .is_some(),
            "-webkit-box-pack" => crate::paint::keyword(&BOX_PACK, value)
                .map(|pack| self.box_pack = pack)
                .is_some(),
            "-webkit-box-align" => crate::paint::keyword(&BOX_ALIGN, value)
                .map(|align| self.box_align = align)
                .is_some(),
            "-webkit-box-direction" => match value {
                "normal" => {
                    self.box_reverse = false;
                    true
                }
                "reverse" => {
                    self.box_reverse = true;
                    true
                }
                _ => false,
            },
            "font-variant-numeric" => numeric_bits(value)
                .map(|bits| self.numeric = bits)
                .is_some(),
            "font-feature-settings" => {
                if value == "normal" {
                    self.font_features = Rc::from("");
                    return true;
                }
                let mut features = Vec::new();
                for feature in values::split_top_level(value, ',') {
                    let feature = feature.trim();
                    let Some(quote) = feature.chars().next().filter(|&ch| ch == '"' || ch == '\'')
                    else {
                        return false;
                    };
                    let Some((tag, rest)) = feature[1..].split_once(quote) else {
                        return false;
                    };
                    let setting = match rest.trim() {
                        "" | "on" => Some(1),
                        "off" => Some(0),
                        number => number.parse::<u32>().ok(),
                    };
                    let (true, Some(setting)) = (tag.len() == 4 && tag.is_ascii(), setting) else {
                        return false;
                    };
                    features.push(format!("{tag}={setting}"));
                }
                self.font_features = Rc::from(features.join(","));
                self.settle_font();
                true
            }
            "font-variation-settings" => {
                let mut axes = Vec::new();
                if value != "normal" {
                    for axis in values::split_top_level(value, ',') {
                        let axis = axis.trim();
                        let Some(quote) = axis.chars().next().filter(|&ch| ch == '"' || ch == '\'')
                        else {
                            return false;
                        };
                        let Some((tag, rest)) = axis[1..].split_once(quote) else {
                            return false;
                        };
                        let number = values::number(rest.trim(), units);
                        let (true, Some(number)) = (
                            tag.len() == 4 && tag.bytes().all(|b| (0x20..=0x7e).contains(&b)),
                            number,
                        ) else {
                            return false;
                        };
                        axes.push(format!("{tag}={}", values::serialize_number(number)));
                    }
                }
                self.font_variations = Rc::from(axes.join(","));
                self.settle_font();
                true
            }
            "font-stretch" => {
                let Some(stretch) = crate::font::stretch(value).filter(|s| *s >= 0.0) else {
                    return false;
                };
                self.font_stretch = stretch;
                self.settle_font();
                true
            }
            "font-optical-sizing" => {
                self.optical_sizing = match value {
                    "auto" => true,
                    "none" => false,
                    _ => return false,
                };
                self.settle_font();
                true
            }
            "color-scheme" => {
                let Some((scheme, css)) = color_scheme(value) else {
                    return false;
                };
                self.color_scheme = scheme;
                self.color_scheme_css = css;
                self.dark = scheme == 2;
                true
            }
            "text-decoration-line" => {
                let words: Vec<&str> = value.split_whitespace().collect();
                if words == ["none"] {
                    self.text_decoration_line = 0;
                    return true;
                }
                let mut lines = 0;
                for word in &words {
                    let Some(&(bit, _)) = Decoration::LINES.iter().find(|(_, name)| name == word)
                    else {
                        return false;
                    };
                    let error = bit >= Decoration::SPELLING_ERROR;
                    if lines & bit != 0 || (error && words.len() > 1) {
                        return false;
                    }
                    lines |= bit;
                }
                self.text_decoration_line = lines;
                true
            }
            "text-decoration-thickness" => {
                self.text_decoration_thickness = match value {
                    "auto" => Thickness::Auto,
                    "from-font" => Thickness::FromFont,
                    _ => match values::length(value, units) {
                        Some(len) => Thickness::Len(len),
                        None => return false,
                    },
                };
                true
            }
            "text-decoration-inset" => {
                if value == "auto" {
                    self.text_decoration_inset = None;
                    return true;
                }
                let parts: Option<Vec<Len>> = value
                    .split_whitespace()
                    .map(|part| values::length(part, units).filter(|len| len.pct == 0.0))
                    .collect();
                match parts.as_deref() {
                    Some([both]) => self.text_decoration_inset = Some([*both; 2]),
                    Some([start, end]) => self.text_decoration_inset = Some([*start, *end]),
                    _ => return false,
                }
                true
            }
            "text-decoration-style" => Decoration::STYLES
                .iter()
                .position(|style| *style == value)
                .and_then(|index| u8::try_from(index).ok())
                .map(|index| self.text_decoration_style = index)
                .is_some(),
            "text-decoration-color" => values::color(value, self.color, self.dark)
                .map(|color| self.text_decoration_color = color)
                .is_some(),
            "contain" => container::parse_contain(value)
                .map(|bits| self.contain = bits)
                .is_some(),
            "contain-intrinsic-width" | "contain-intrinsic-height" => {
                let axis = usize::from(name == "contain-intrinsic-height");
                container::Intrinsic::parse(value, units)
                    .map(|value| self.contain_intrinsic[axis] = value)
                    .is_some()
            }
            "content-visibility" => {
                self.content_visibility = match value {
                    "visible" => container::VISIBLE,
                    "auto" => container::AUTO,
                    "hidden" => container::HIDDEN,
                    _ => return false,
                };
                true
            }
            "container-type" => {
                self.container_type = match value {
                    "normal" => container::NORMAL,
                    "inline-size" => container::INLINE_SIZE,
                    "size" => container::SIZE,
                    _ => return false,
                };
                true
            }
            "view-transition-name" => {
                if value.eq_ignore_ascii_case("none") {
                    self.view_transition_name = Rc::from("");
                    return true;
                }
                if !is_ident(value) || value.eq_ignore_ascii_case("auto") {
                    return false;
                }
                if value.eq_ignore_ascii_case("match-element") {
                    self.view_transition_name = Rc::from("match-element");
                    return true;
                }
                self.view_transition_name = Rc::from(value);
                true
            }
            "view-transition-group" => {
                if !is_ident(value) {
                    return false;
                }
                let lower = value.to_ascii_lowercase();
                self.view_transition_group =
                    if matches!(lower.as_str(), "normal" | "contain" | "nearest") {
                        Rc::from(lower.as_str())
                    } else {
                        Rc::from(value)
                    };
                true
            }
            "view-transition-scope" => {
                self.view_transition_scope = match value.to_ascii_lowercase().as_str() {
                    "none" => false,
                    "all" => true,
                    _ => return false,
                };
                true
            }
            "view-transition-class" => {
                if value.eq_ignore_ascii_case("none") {
                    self.view_transition_class = Rc::from("");
                    return true;
                }
                let names: Vec<&str> = value.split_whitespace().collect();
                if names.is_empty()
                    || !names
                        .iter()
                        .all(|name| is_ident(name) && !name.eq_ignore_ascii_case("none"))
                {
                    return false;
                }
                self.view_transition_class = Rc::from(names.join(" ").as_str());
                true
            }
            "container-name" => {
                let names: Vec<&str> = value.split_whitespace().collect();
                if value == "none" {
                    self.container_name = Rc::from("");
                    return true;
                }
                let valid = !names.is_empty()
                    && names.iter().all(|name| {
                        is_ident(name)
                            && !matches!(
                                name.to_ascii_lowercase().as_str(),
                                "none"
                                    | "and"
                                    | "not"
                                    | "or"
                                    | "initial"
                                    | "inherit"
                                    | "unset"
                                    | "default"
                            )
                    });
                if valid {
                    self.container_name = Rc::from(names.join(" "));
                }
                valid
            }
            "text-transform" => {
                self.text_transform = match value {
                    "none" => TextTransform::None,
                    "uppercase" => TextTransform::Uppercase,
                    "lowercase" => TextTransform::Lowercase,
                    "capitalize" => TextTransform::Capitalize,
                    _ => return false,
                };
                true
            }
            _ => false,
        }
    }

    pub fn css_value(&self, name: &str) -> Option<String> {
        if let Some(value) = grid::css_value(&self.grid, name) {
            return Some(value);
        }
        let px = |v: f32| format!("{}px", trim_float(v));
        let len = Len::css;
        let auto = |l: Option<Len>| l.map_or_else(|| "auto".to_owned(), len);
        if let Some(rest) = name.strip_prefix("margin-") {
            return side_index(rest).map(|i| auto(self.margin[i]));
        }
        if let Some(rest) = name.strip_prefix("padding-") {
            return side_index(rest).map(|i| len(self.padding[i]));
        }
        if let Some(i) = side_index(name) {
            return Some(auto(self.inset[i]));
        }
        if let Some(i) = corner_index(name) {
            let [x, y] = self.border_radius[i];
            return Some(if x == y {
                len(x)
            } else {
                format!("{} {}", len(x), len(y))
            });
        }
        if let Some(rest) = name.strip_prefix("border-") {
            for (i, side) in SIDES.iter().enumerate() {
                let Some(kind) = rest.strip_prefix(side).and_then(|k| k.strip_prefix('-')) else {
                    continue;
                };
                return match kind {
                    "width" => Some(px(self.border(i))),
                    "style" => Some(format!("{:?}", self.border_style[i]).to_ascii_lowercase()),
                    "color" => Some(self.border_color[i].resolve(self.color).to_css()),
                    _ => None,
                };
            }
        }
        Some(match name {
            "display" if self.display == Display::WebkitBox && !self.is_legacy_box() => {
                "flow-root".to_owned()
            }
            "display"
                if self.flow_root && self.generated.list_item && self.display == Display::Block =>
            {
                "flow-root list-item".to_owned()
            }
            "display" if self.flow_root && self.display == Display::Block => "flow-root".to_owned(),
            "display" if self.ruby && self.display == Display::Block => "block ruby".to_owned(),
            "display" if self.generated.list_item && self.display == Display::Block => {
                "list-item".to_owned()
            }
            "display" if self.generated.marker == Some(generated::Marker::Outside) => {
                "inline-block".to_owned()
            }
            "display" if self.generated.marker == Some(generated::Marker::Inside) => {
                "inline".to_owned()
            }
            "display" => self.display.keyword().to_owned(),
            "border-collapse" => if self.border_collapse {
                "collapse"
            } else {
                "separate"
            }
            .to_owned(),
            "border-spacing" => {
                let [horizontal, vertical] = self.border_spacing;
                if horizontal == vertical {
                    px(horizontal)
                } else {
                    format!("{} {}", px(horizontal), px(vertical))
                }
            }
            "overlay" => if self.overlay { "auto" } else { "none" }.to_owned(),
            "baseline-source" => BASELINE_SOURCES[usize::from(self.baseline_source)].to_owned(),
            "timeline-scope" => self
                .timeline_scope
                .as_deref()
                .map_or_else(|| "none".to_owned(), |names| names.join(", ")),
            "-webkit-border-horizontal-spacing" => px(self.border_spacing[0]),
            "-webkit-border-vertical-spacing" => px(self.border_spacing[1]),
            "table-layout" => if self.table_fixed { "fixed" } else { "auto" }.to_owned(),
            "caption-side" => if self.caption_bottom { "bottom" } else { "top" }.to_owned(),
            "empty-cells" => if self.empty_cells_hide {
                "hide"
            } else {
                "show"
            }
            .to_owned(),
            "position" => format!("{:?}", self.position).to_ascii_lowercase(),
            "float" => self.float.name().to_owned(),
            "clear" => self.clear.name().to_owned(),
            "color" => self.color.to_css(),
            "background-color" => self.background_color.resolve(self.color).to_css(),
            "font-size" => px(self.font_size),
            "font-weight" => self.font_weight.to_string(),
            "font-style" => match self.oblique {
                Some(Some(degrees)) => format!("oblique {}deg", trim_float(degrees)),
                Some(None) => "oblique".to_owned(),
                None if self.italic => "italic".to_owned(),
                None => "normal".to_owned(),
            },
            "line-height" => match self.line_height {
                LineHeight::Normal => "normal".to_owned(),
                LineHeight::Number(n) => px(n * self.font_size),
                LineHeight::Px(v) => px(v),
            },
            "opacity" => trim_float(self.opacity),
            "zoom" => trim_float(self.zoom),
            "flex-grow" => trim_float(self.flex_grow),
            "-webkit-box-flex" => trim_float(self.box_flex),
            "-webkit-box-ordinal-group" => self.box_ordinal_group.to_string(),
            "-webkit-box-pack" => BOX_PACK[usize::from(self.box_pack)].to_owned(),
            "-webkit-box-align" => BOX_ALIGN[usize::from(self.box_align)].to_owned(),
            "-webkit-box-direction" => if self.box_reverse {
                "reverse"
            } else {
                "normal"
            }
            .to_owned(),
            "flex-shrink" => trim_float(self.flex_shrink),
            "box-sizing" => match self.box_sizing {
                BoxSizing::BorderBox => "border-box",
                BoxSizing::ContentBox => "content-box",
            }
            .to_owned(),
            "visibility" => match (self.visible, self.collapse) {
                (true, _) => "visible",
                (false, false) => "hidden",
                (false, true) => "collapse",
            }
            .to_owned(),
            "pointer-events" => POINTER_EVENTS[usize::from(self.pointer_events)].to_owned(),
            "touch-action" => touch_action_css(self.touch_action),
            "initial-letter" => self
                .initial_letter
                .map_or_else(|| "normal".to_owned(), |letter| letter.to_string()),
            "field-sizing" => if self.field_sizing_content {
                "content"
            } else {
                "fixed"
            }
            .to_owned(),
            "user-select" => USER_SELECT[usize::from(self.user_select)].to_owned(),
            "-webkit-user-modify" => USER_MODIFY[usize::from(self.user_modify)].to_owned(),
            "-webkit-user-drag" => USER_DRAG[usize::from(self.user_drag)].to_owned(),
            "-webkit-line-break" => self.line_break.name().to_owned(),
            "object-fit" => ObjectFit::KEYWORDS
                .iter()
                .find(|(_, fit)| *fit == self.object_fit)
                .map(|(keyword, _)| (*keyword).to_owned())?,
            "object-position" => format!(
                "{} {}",
                len(self.object_position[0]),
                len(self.object_position[1])
            ),
            "appearance" => APPEARANCES[usize::from(self.appearance_keyword)].to_owned(),
            "accent-color" => self
                .accent_color
                .map_or_else(|| "auto".to_owned(), |c| c.resolve(self.color).to_css()),
            "print-color-adjust" => if self.print_exact { "exact" } else { "economy" }.to_owned(),
            "caret-color" => self
                .caret_color
                .unwrap_or(ColorValue::Current)
                .resolve(self.color)
                .to_css(),
            "text-decoration-thickness" => match self.text_decoration_thickness {
                Thickness::Auto => "auto".to_owned(),
                Thickness::FromFont => "from-font".to_owned(),
                Thickness::Len(len) => len.css(),
            },
            "text-decoration-inset" => match self.text_decoration_inset {
                None => "auto".to_owned(),
                Some([start, end]) if start == end => start.css(),
                Some([start, end]) => format!("{} {}", start.css(), end.css()),
            },
            "text-decoration-line" => {
                let set: Vec<&str> = Decoration::LINES
                    .iter()
                    .filter(|(bit, _)| self.text_decoration_line & bit != 0)
                    .map(|(_, name)| *name)
                    .collect();
                if set.is_empty() {
                    "none".to_owned()
                } else {
                    set.join(" ")
                }
            }
            "color-scheme" => self
                .color_scheme_css
                .as_deref()
                .unwrap_or("normal")
                .to_owned(),
            "text-decoration-style" => {
                Decoration::STYLES[usize::from(self.text_decoration_style)].to_owned()
            }
            "text-decoration-color" => self.text_decoration_color.resolve(self.color).to_css(),
            "direction" => if self.rtl { "rtl" } else { "ltr" }.to_owned(),
            "unicode-bidi" => UnicodeBidi::KEYWORDS
                .iter()
                .find(|(_, bidi)| *bidi == self.unicode_bidi)
                .map(|(keyword, _)| (*keyword).to_owned())?,
            "vertical-align" => match self.vertical_align {
                VerticalAlign::Length(l) => len(l),
                align => VerticalAlign::KEYWORDS
                    .iter()
                    .find(|(_, candidate)| *candidate == align)
                    .map(|(keyword, _)| (*keyword).to_owned())?,
            },
            "text-indent" => {
                let mut value = len(self.text_indent);
                if self.text_indent_hanging {
                    value.push_str(" hanging");
                }
                if self.text_indent_each_line {
                    value.push_str(" each-line");
                }
                value
            }
            "word-spacing" => px(self.word_spacing),
            "text-overflow" => match (&self.ellipsis_text, self.ellipsis) {
                (Some(text), _) => generated::quoted(text),
                (None, true) => "ellipsis".to_owned(),
                (None, false) => "clip".to_owned(),
            },
            "text-box-trim" => match self.text_box_trim {
                [false, false] => "none",
                [true, false] => "trim-start",
                [false, true] => "trim-end",
                [true, true] => "trim-both",
            }
            .to_owned(),
            "text-box-edge" => serialize_text_box_edge(self.text_box_edge),
            "overflow-anchor" => if self.overflow_anchor { "auto" } else { "none" }.to_owned(),
            "contain" => container::serialize_contain(self.contain),
            "contain-intrinsic-width" => self.contain_intrinsic[0].serialize(),
            "contain-intrinsic-height" => self.contain_intrinsic[1].serialize(),
            "content-visibility" => {
                ["visible", "auto", "hidden"][usize::from(self.content_visibility)].to_owned()
            }
            "container-type" => match self.container_type {
                container::INLINE_SIZE => "inline-size",
                container::SIZE => "size",
                _ => "normal",
            }
            .to_owned(),
            "view-transition-name" if self.view_transition_name.is_empty() => "none".to_owned(),
            "view-transition-name" => self.view_transition_name.to_string(),
            "view-transition-class" if self.view_transition_class.is_empty() => "none".to_owned(),
            "view-transition-class" => self.view_transition_class.to_string(),
            "view-transition-group" => self.view_transition_group.to_string(),
            "view-transition-scope" if self.view_transition_scope => "all".to_owned(),
            "view-transition-scope" => "none".to_owned(),
            "container-name" => {
                if self.container_name.is_empty() {
                    "none".to_owned()
                } else {
                    self.container_name.to_string()
                }
            }
            "z-index" => self
                .z_index
                .map_or_else(|| "auto".to_owned(), |z| z.to_string()),
            "order" => self.order.to_string(),
            "reading-order" => self.reading_order.to_string(),
            "reading-flow" => self.reading_flow.name().to_owned(),
            "scroll-marker-group" => self
                .scroll_marker_group
                .map_or_else(|| "none".to_owned(), MarkerGroup::to_css),
            "scroll-target-group" => if self.scroll_target_group {
                "auto"
            } else {
                "none"
            }
            .to_owned(),
            "shape-outside" => self
                .shape_outside
                .as_ref()
                .map_or_else(|| "none".to_owned(), |shape| shape.css(self.color)),
            "shape-margin" => self.shape_margin.css(),
            "clip" => self.clip.map_or_else(
                || "auto".to_owned(),
                |edges| {
                    let parts: Vec<String> = edges
                        .iter()
                        .map(|edge| {
                            edge.map_or_else(
                                || "auto".to_owned(),
                                |px| format!("{}px", values::serialize_number(px)),
                            )
                        })
                        .collect();
                    format!("rect({})", parts.join(", "))
                },
            ),
            "shape-image-threshold" => trim_float(self.shape_image_threshold),
            _ if is_stored_as_text(name) => self.inert_css(name)?,
            _ if motion::index(name).is_some() => motion::css_value(&self.motion, name)?,
            _ if snap::is_longhand(name) => snap::css_value(&self.snap, name)?,
            _ if anchored::is_longhand(name) => anchored::css_value(&self.anchoring, name)?,
            _ if multicol::is_longhand(name) => {
                multicol::css_value(&self.multicol, name, self.color)?
            }
            _ if svg::is_longhand(name) => svg::css_value(&self.svg, name, self.color)?,
            _ if typography::is_longhand(name) => {
                typography::css_value(&self.text, name, self.color)?
            }
            _ if variant::is_longhand(name) => variant::css_value(&self.variant, name, None)?,
            _ if generated::is_longhand(name) => {
                generated::css_value(&self.generated, name, self.color)?
            }
            _ => {
                return paint::css_value(&self.paint, name, self.color)
                    .or_else(|| computed::value(self, name));
            }
        })
    }

    fn set_content_size(&mut self, name: &str, content: Option<ContentSize>) {
        if let Some(slot) = SIZES.iter().position(|known| *known == name) {
            self.content_size[slot] = content;
        }
    }

    fn copy_content_size(&mut self, name: &str, from: &Self) {
        if let Some(slot) = SIZES.iter().position(|known| *known == name) {
            self.content_size[slot] = from.content_size[slot];
        }
    }

    pub fn content_size(&self, name: &str) -> Option<ContentSize> {
        SIZES
            .iter()
            .position(|known| *known == name)
            .and_then(|slot| self.content_size[slot])
    }

    pub(crate) fn inert_value(&self, name: &str) -> Option<&str> {
        self.inert
            .iter()
            .find(|(known, _)| *known == name)
            .map(|(_, value)| value.as_str())
    }

    pub(crate) fn store_inert(&mut self, name: &str, value: Option<String>) {
        let Some(key) = NO_EFFECT
            .iter()
            .chain(HOST_DRAWN)
            .find(|known| **known == name)
        else {
            return;
        };
        let inert = Rc::make_mut(&mut self.inert);
        inert.retain(|(known, _)| known != key);
        if let Some(value) = value {
            inert.push((key, value));
        }
    }

    fn set_inert(&mut self, name: &str, value: &str) -> bool {
        let lower = value.to_ascii_lowercase();
        let normalized = match name {
            "-webkit-tap-highlight-color" => match values::color(value, self.color, self.dark) {
                Some(color) => color.resolve(self.color).to_css(),
                None => return false,
            },
            "text-size-adjust" | "-webkit-text-size-adjust" => match lower.as_str() {
                "auto" => lower,
                "none" => "100%".to_owned(),
                _ => match values::length(value, &NO_UNITS) {
                    Some(len) if len.px == 0.0 && len.pct >= 0.0 => {
                        format!("{}%", values::serialize_number(len.pct))
                    }
                    _ => return false,
                },
            },
            "cursor" if !is_cursor(value) => return false,
            "cursor" => values::split_top_level(value, ',')
                .into_iter()
                .map(|part| {
                    let part = part.trim();
                    if part.starts_with("url(") {
                        part.to_owned()
                    } else {
                        part.to_ascii_lowercase()
                    }
                })
                .collect::<Vec<String>>()
                .join(", "),
            _ if is_ident(value) => lower,
            _ => return false,
        };
        self.store_inert(inert_key(name), Some(normalized));
        true
    }

    pub(crate) fn inert_css(&self, name: &str) -> Option<String> {
        let name = inert_key(name);
        if name == "-moz-osx-font-smoothing" {
            return None;
        }
        Some(self.inert_value(name).map_or_else(
            || match name {
                "-webkit-tap-highlight-color" if crate::apple::is_ios() => {
                    "rgba(0, 0, 0, 0.4)".to_owned()
                }
                "-webkit-tap-highlight-color" => "rgba(51, 181, 229, 0.4)".to_owned(),
                _ => "auto".to_owned(),
            },
            str::to_owned,
        ))
    }

    pub fn settle_flow(&mut self) {
        self.flow = Flow(crate::layout::writing::logical(self));
    }

    pub fn computed_overflow(&self) -> [Overflow; 2] {
        self.given_overflow
            .unwrap_or([self.overflow_x, self.overflow_y])
    }

    pub fn give_overflow(&mut self, is_given: bool) {
        let computed = self.computed_overflow();
        self.given_overflow = is_given.then_some(computed);
        [self.overflow_x, self.overflow_y] = if is_given {
            [Overflow::Visible; 2]
        } else {
            computed
        };
    }

    pub fn ratio(&self) -> Option<f32> {
        self.aspect_ratio.map(|[width, height]| width / height)
    }
}

fn inert_key(name: &str) -> &str {
    if name == "-webkit-text-size-adjust" {
        "text-size-adjust"
    } else {
        name
    }
}

fn parse_clip(value: &str, units: &Units) -> Option<Option<[Option<f32>; 4]>> {
    if value.eq_ignore_ascii_case("auto") {
        return Some(None);
    }
    let inner = value
        .get(..5)
        .filter(|head| head.eq_ignore_ascii_case("rect("))
        .and_then(|_| value[5..].strip_suffix(')'))?;
    let parts: Vec<&str> = if inner.contains(',') {
        inner.split(',').map(str::trim).collect()
    } else {
        inner.split_whitespace().collect()
    };
    let [top, right, bottom, left] = parts.as_slice() else {
        return None;
    };
    let edge = |part: &str| -> Option<Option<f32>> {
        if part.eq_ignore_ascii_case("auto") {
            return Some(None);
        }
        values::length(part, units)
            .filter(|len| len.pct == 0.0 && len.expr == 0)
            .map(|len| Some(len.px))
    };
    Some(Some([edge(top)?, edge(right)?, edge(bottom)?, edge(left)?]))
}

fn trim_float(value: f32) -> String {
    values::serialize_number(value)
}

const FIRST_LETTER: &[&str] = &[
    "-webkit-border-horizontal-spacing",
    "-webkit-border-image",
    "-webkit-border-vertical-spacing",
    "-webkit-font-smoothing",
    "background-attachment",
    "background-blend-mode",
    "background-clip",
    "background-color",
    "background-image",
    "background-origin",
    "background-position-x",
    "background-position-y",
    "background-repeat",
    "background-size",
    "border-block-end-color",
    "border-block-end-style",
    "border-block-end-width",
    "border-block-start-color",
    "border-block-start-style",
    "border-block-start-width",
    "border-bottom-color",
    "border-bottom-left-radius",
    "border-bottom-right-radius",
    "border-bottom-style",
    "border-bottom-width",
    "border-end-end-radius",
    "border-end-start-radius",
    "border-image-outset",
    "border-image-repeat",
    "border-image-slice",
    "border-image-source",
    "border-image-width",
    "border-inline-end-color",
    "border-inline-end-style",
    "border-inline-end-width",
    "border-inline-start-color",
    "border-inline-start-style",
    "border-inline-start-width",
    "border-left-color",
    "border-left-style",
    "border-left-width",
    "border-right-color",
    "border-right-style",
    "border-right-width",
    "border-start-end-radius",
    "border-start-start-radius",
    "border-top-color",
    "border-top-left-radius",
    "border-top-right-radius",
    "border-top-style",
    "border-top-width",
    "box-shadow",
    "color",
    "corner-bottom-left-shape",
    "corner-bottom-right-shape",
    "corner-end-end-shape",
    "corner-end-start-shape",
    "corner-start-end-shape",
    "corner-start-start-shape",
    "corner-top-left-shape",
    "corner-top-right-shape",
    "float",
    "font-family",
    "font-feature-settings",
    "font-kerning",
    "font-optical-sizing",
    "font-palette",
    "font-size",
    "font-size-adjust",
    "font-stretch",
    "font-style",
    "font-synthesis-small-caps",
    "font-synthesis-style",
    "font-synthesis-weight",
    "font-variant-alternates",
    "font-variant-caps",
    "font-variant-east-asian",
    "font-variant-emoji",
    "font-variant-ligatures",
    "font-variant-numeric",
    "font-variant-position",
    "font-variation-settings",
    "font-weight",
    "initial-letter",
    "letter-spacing",
    "line-height",
    "margin-block-end",
    "margin-block-start",
    "margin-bottom",
    "margin-inline-end",
    "margin-inline-start",
    "margin-left",
    "margin-right",
    "margin-top",
    "opacity",
    "padding-bottom",
    "padding-left",
    "padding-right",
    "padding-top",
    "text-decoration-color",
    "text-decoration-inset",
    "text-decoration-line",
    "text-decoration-skip-ink",
    "text-decoration-skip-spaces",
    "text-decoration-style",
    "text-decoration-thickness",
    "text-justify",
    "text-shadow",
    "text-transform",
    "text-underline-offset",
    "text-underline-position",
    "vertical-align",
    "visibility",
    "word-spacing",
];

const FIRST_LINE: &[&str] = &[
    "background-attachment",
    "background-blend-mode",
    "background-clip",
    "background-color",
    "background-image",
    "background-origin",
    "background-position-x",
    "background-position-y",
    "background-repeat",
    "background-size",
    "box-shadow",
    "color",
    "font-family",
    "font-feature-settings",
    "font-kerning",
    "font-optical-sizing",
    "font-palette",
    "font-size",
    "font-size-adjust",
    "font-stretch",
    "font-style",
    "font-synthesis-small-caps",
    "font-synthesis-style",
    "font-synthesis-weight",
    "font-variant-alternates",
    "font-variant-caps",
    "font-variant-east-asian",
    "font-variant-emoji",
    "font-variant-ligatures",
    "font-variant-numeric",
    "font-variant-position",
    "font-variation-settings",
    "font-weight",
    "letter-spacing",
    "line-height",
    "opacity",
    "ruby-position",
    "text-autospace",
    "text-decoration-color",
    "text-decoration-inset",
    "text-decoration-line",
    "text-decoration-skip-ink",
    "text-decoration-style",
    "text-decoration-thickness",
    "text-justify",
    "text-shadow",
    "text-transform",
    "text-underline-offset",
    "text-underline-position",
    "vertical-align",
    "visibility",
    "word-spacing",
    "-webkit-font-smoothing",
];

const HOST_DRAWN: &[&str] = &["-webkit-tap-highlight-color"];

fn is_stored_as_text(name: &str) -> bool {
    NO_EFFECT.contains(&name) || HOST_DRAWN.contains(&name)
}

const NO_EFFECT: &[&str] = &[
    "cursor",
    "-webkit-font-smoothing",
    "-moz-osx-font-smoothing",
    "text-rendering",
    "-webkit-text-size-adjust",
    "text-size-adjust",
];

pub fn uses_query_units(value: &str) -> bool {
    value.match_indices("cq").any(|(at, _)| {
        value[..at].ends_with(|c: char| c.is_ascii_digit() || c == '.')
            && ["w", "h", "i", "b", "min", "max"]
                .iter()
                .any(|unit| value[at + 2..].starts_with(unit))
    })
}

pub fn supports_declaration(name: &str, value: &str) -> bool {
    let env = Env::default();
    let initial = ComputedStyle::initial(&env);
    let mut scratch = initial.clone();
    let units = Units::viewport([390.0, 844.0], 16.0);
    if name.starts_with("--") {
        return true;
    }
    let value = substitute_env(value, &env);
    let longhands = expand(name, &value);
    let is_keyword = |v: &str| {
        matches!(
            v,
            "inherit" | "initial" | "unset" | "revert" | "revert-layer"
        )
    };
    !longhands.is_empty()
        && longhands.iter().all(|(longhand, v)| {
            if is_keyword(v) {
                longhand == "all" || initial.css_value(longhand).is_some()
            } else {
                in_range(longhand, v) && scratch.set(longhand, v, &initial, &units)
            }
        })
}

fn is_non_negative(name: &str) -> bool {
    name.starts_with("padding")
        || name.ends_with("-radius")
        || (name.ends_with("width") && !name.starts_with("border-image"))
        || name.ends_with("height")
        || name.ends_with("-size") && name != "font-size-adjust"
        || matches!(
            name,
            "line-height"
                | "flex-grow"
                | "flex-shrink"
                | "flex-basis"
                | "row-gap"
                | "column-gap"
                | "perspective"
                | "column-count"
                | "r"
                | "rx"
                | "ry"
                | "tab-size"
        )
}

fn in_range(name: &str, value: &str) -> bool {
    if name == "font-weight"
        && let Ok(weight) = value.trim().parse::<f32>()
    {
        return (1.0..=1000.0).contains(&weight);
    }
    !is_non_negative(name)
        || values::words(value).iter().all(|part| {
            part.trim().strip_prefix('-').is_none_or(|rest| {
                let end = rest
                    .find(|ch: char| !ch.is_ascii_digit() && ch != '.')
                    .unwrap_or(rest.len());
                rest[..end].parse::<f32>().is_ok_and(|size| size == 0.0) || rest[..end].is_empty()
            })
        })
}

pub(crate) fn valid_longhands(name: &str, value: &str) -> Vec<(String, String)> {
    let longhands = expand(name, value);
    if longhands.iter().all(|(name, value)| in_range(name, value)) {
        longhands
    } else {
        Vec::new()
    }
}

pub(crate) fn substitute(value: &str, vars: &Vars, depth: u32) -> Option<String> {
    if !value.contains("var(") {
        return Some(value.to_owned());
    }
    if depth > 32 {
        return None;
    }
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(start) = rest.find("var(") {
        out.push_str(&rest[..start]);
        let inner_start = start + 4;
        let mut depth_parens = 1;
        let mut end = None;
        for (offset, ch) in rest[inner_start..].char_indices() {
            match ch {
                '(' => depth_parens += 1,
                ')' => {
                    depth_parens -= 1;
                    if depth_parens == 0 {
                        end = Some(inner_start + offset);
                        break;
                    }
                }
                _ => {}
            }
        }
        let end = end?;
        let inner = &rest[inner_start..end];
        let (name, fallback) = match inner.split_once(',') {
            Some((name, fallback)) => (name.trim(), Some(fallback.trim())),
            None => (inner.trim(), None),
        };
        if name.is_empty() {
            return None;
        }
        let resolved = match vars.get(name) {
            Some(v) => Some(v.clone()),
            None => fallback.map(str::to_owned),
        }?;
        out.push_str(&substitute(&resolved, vars, depth + 1)?);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    Some(out)
}

fn substitute_env(value: &str, env: &Env) -> String {
    if !value.contains("env(") {
        return value.to_owned();
    }
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(start) = rest.find("env(") {
        out.push_str(&rest[..start]);
        let inner_start = start + 4;
        let mut depth = 1;
        let mut end = rest.len();
        for (offset, ch) in rest[inner_start..].char_indices() {
            match ch {
                '(' => depth += 1,
                ')' => {
                    depth -= 1;
                    if depth == 0 {
                        end = inner_start + offset;
                        break;
                    }
                }
                _ => {}
            }
        }
        let inner = &rest[inner_start..end.min(rest.len())];
        let (name, fallback) = match inner.find(',') {
            Some(comma) => (inner[..comma].trim(), Some(inner[comma + 1..].trim())),
            None => (inner.trim(), None),
        };
        let px = |value: f32| format!("{}px", values::serialize_number(value));
        let safe = |side: usize| {
            px(if env.fit == crate::viewport::Fit::Cover {
                env.safe_area[side]
            } else {
                0.0
            })
        };
        let [x, y, width, height] = env.keyboard;
        let value = match name {
            "safe-area-inset-top" | "safe-area-max-inset-top" => Some(safe(0)),
            "safe-area-inset-right" | "safe-area-max-inset-right" => Some(safe(1)),
            "safe-area-inset-bottom" | "safe-area-max-inset-bottom" => Some(safe(2)),
            "safe-area-inset-left" | "safe-area-max-inset-left" => Some(safe(3)),
            "keyboard-inset-top" => Some(px(y)),
            "keyboard-inset-right" => Some(px(x + width)),
            "keyboard-inset-bottom" => Some(px(y + height)),
            "keyboard-inset-left" => Some(px(x)),
            "keyboard-inset-width" => Some(px(width)),
            "keyboard-inset-height" => Some(px(height)),
            "preferred-text-scale" => Some(values::serialize_number(env.font_scale)),
            _ => None,
        };
        match (value, fallback) {
            (Some(value), _) => out.push_str(&value),
            (None, Some(fallback)) => out.push_str(&substitute_env(fallback, env)),
            (None, None) => out.push_str("unset"),
        }
        rest = rest.get(end + 1..).unwrap_or("");
    }
    out.push_str(rest);
    out
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum MediaValue {
    Length(f32),
    Ratio(f32),
    Number(f32),
    Resolution(f32),
    Ident(&'static str),
}

fn media_value(input: &mut Parser, env: &Env, ratio: bool) -> Option<MediaValue> {
    let token = input.next().ok()?.clone();
    match token {
        Token::Ident(ident) => Some(MediaValue::Ident(
            match ident.to_ascii_lowercase().as_str() {
                "portrait" => "portrait",
                "landscape" => "landscape",
                "dark" => "dark",
                "light" => "light",
                "reduce" => "reduce",
                "no-preference" => "no-preference",
                "enabled" => "enabled",
                "initial-only" => "initial-only",
                "none" => "none",
                "inverted" => "inverted",
                "active" => "active",
                "hover" => "hover",
                "coarse" => "coarse",
                "fine" => "fine",
                "srgb" => "srgb",
                "p3" => "p3",
                "rec2020" => "rec2020",
                "standard" => "standard",
                "high" => "high",
                "more" => "more",
                "less" => "less",
                "custom" => "custom",
                "progressive" => "progressive",
                "interlace" => "interlace",
                "fast" => "fast",
                "slow" => "slow",
                "scroll" => "scroll",
                "paged" => "paged",
                "optional-paged" => "optional-paged",
                "browser" => "browser",
                "minimal-ui" => "minimal-ui",
                "standalone" => "standalone",
                "fullscreen" => "fullscreen",
                "window-controls-overlay" => "window-controls-overlay",
                "picture-in-picture" => "picture-in-picture",
                "android" => "android",
                "ios" => "ios",
                _ => "",
            },
        )),
        Token::Number { value, .. } if ratio => {
            let state = input.state();
            if input.try_parse(|i| i.expect_delim('/')).is_ok() {
                if let Ok(Token::Number { value: below, .. }) = input.next().cloned() {
                    return (value >= 0.0 && below >= 0.0).then(|| {
                        MediaValue::Ratio(if below == 0.0 {
                            f32::INFINITY
                        } else {
                            value / below
                        })
                    });
                }
                return None;
            }
            input.reset(&state);
            (value >= 0.0).then_some(MediaValue::Ratio(value))
        }
        Token::Number { value, .. } => Some(MediaValue::Number(value)),
        Token::Dimension {
            value, ref unit, ..
        } => match unit.to_ascii_lowercase().as_str() {
            "dppx" | "x" => Some(MediaValue::Resolution(value)),
            "dpi" => Some(MediaValue::Resolution(value / 96.0)),
            "dpcm" => Some(MediaValue::Resolution(value * 2.54 / 96.0)),
            _ => {
                let units = Units::viewport([env.width, env.height], env.medium());
                values::length(&format!("{value}{unit}"), &units).map(|l| MediaValue::Length(l.px))
            }
        },
        _ => None,
    }
}

fn media_feature(
    input: &mut Parser,
    env: &Env,
    agent: bool,
) -> Result<Option<bool>, ParseError<()>> {
    let state = input.state();
    if let Ok(name) = input.try_parse(|i| i.expect_ident().map(|n| n.to_ascii_lowercase())) {
        if !agent && name.starts_with("-internal-") {
            return Err(input.new_error_for_next_token());
        }
        let (bound, base) = if let Some(base) = name.strip_prefix("-webkit-min-") {
            (Some(">="), format!("-webkit-{base}"))
        } else if let Some(base) = name.strip_prefix("-webkit-max-") {
            (Some("<="), format!("-webkit-{base}"))
        } else if let Some(base) = name.strip_prefix("min-") {
            (Some(">="), base.to_owned())
        } else if let Some(base) = name.strip_prefix("max-") {
            (Some("<="), base.to_owned())
        } else {
            (None, name.clone())
        };
        let Some((actual, ranged)) = media_feature_value(&base, env) else {
            while input.next().is_ok() {}
            return Ok(None);
        };
        if bound.is_some() && !ranged {
            while input.next().is_ok() {}
            return Ok(None);
        }
        let ratio = matches!(actual, MediaValue::Ratio(_));
        if input.is_exhausted() {
            return Ok(if bound.is_some() {
                None
            } else {
                Some(media_truthy(actual))
            });
        }
        if input.try_parse(Parser::expect_colon).is_ok() {
            let value = media_value(input, env, ratio);
            if !input.is_exhausted() {
                return Ok(None);
            }
            return Ok(
                value.and_then(|value| media_compare(actual, bound.unwrap_or("="), value, &base))
            );
        }
        if bound.is_some() || !ranged {
            return Ok(None);
        }
        let op = media_op(input)?;
        let value = media_value(input, env, ratio);
        return Ok(value.and_then(|value| media_compare(actual, op, value, &base)));
    }
    input.reset(&state);
    let probe = input.state();
    let _ = input.next();
    let op = media_op(input)?;
    let name = input.expect_ident()?.to_ascii_lowercase();
    let after = input.state();
    let Some((actual, true)) = media_feature_value(&name, env) else {
        while input.next().is_ok() {}
        return Ok(None);
    };
    input.reset(&probe);
    let ratio = matches!(actual, MediaValue::Ratio(_));
    let low = media_value(input, env, ratio);
    input.reset(&after);
    let flipped = match op {
        "<" => ">",
        "<=" => ">=",
        ">" => "<",
        ">=" => "<=",
        _ => "=",
    };
    let mut result = low.and_then(|low| media_compare(actual, flipped, low, &name));
    if let Ok(second) = input.try_parse(media_op) {
        let high = media_value(input, env, ratio);
        let other = high.and_then(|high| media_compare(actual, second, high, &name));
        result = match (result, other) {
            (Some(a), Some(b)) => Some(a && b),
            _ => None,
        };
    }
    Ok(result)
}

fn media_feature_value(name: &str, env: &Env) -> Option<(MediaValue, bool)> {
    let pointer = if env.coarse_pointer { "coarse" } else { "fine" };
    let mut ratio = env.width / env.height;
    if !ratio.is_finite() {
        ratio = f32::INFINITY;
    }
    Some(match name {
        "width" | "device-width" => (MediaValue::Length(env.width), true),
        "height" | "device-height" => (MediaValue::Length(env.height), true),
        "aspect-ratio" | "device-aspect-ratio" => (MediaValue::Ratio(ratio), true),
        "resolution" => (MediaValue::Resolution(env.scale), true),
        "-webkit-device-pixel-ratio" => (MediaValue::Number(env.scale), true),
        "color" => (MediaValue::Number(8.0), true),
        "color-index" | "monochrome" => (MediaValue::Number(0.0), true),
        "grid" => (MediaValue::Number(0.0), false),
        "-webkit-transform-3d" => (MediaValue::Number(1.0), false),
        "horizontal-viewport-segments" | "vertical-viewport-segments" => {
            (MediaValue::Number(1.0), true)
        }
        "orientation" => (
            MediaValue::Ident(if env.height >= env.width {
                "portrait"
            } else {
                "landscape"
            }),
            false,
        ),
        "prefers-color-scheme" => (
            MediaValue::Ident(if env.dark { "dark" } else { "light" }),
            false,
        ),
        "prefers-reduced-motion" => (
            MediaValue::Ident(if env.reduced_motion {
                "reduce"
            } else {
                "no-preference"
            }),
            false,
        ),
        "prefers-contrast" => (
            MediaValue::Ident(if env.more_contrast {
                "more"
            } else {
                "no-preference"
            }),
            false,
        ),
        "prefers-reduced-transparency" => (
            MediaValue::Ident(if env.reduced_transparency {
                "reduce"
            } else {
                "no-preference"
            }),
            false,
        ),
        "scripting" => (MediaValue::Ident("enabled"), false),
        "forced-colors" => (MediaValue::Ident("none"), false),
        "hover" => (
            MediaValue::Ident(if env.hover { "hover" } else { "none" }),
            false,
        ),
        "any-hover" => (
            MediaValue::Ident(if env.hover || env.any_hover {
                "hover"
            } else {
                "none"
            }),
            false,
        ),
        "pointer" => (MediaValue::Ident(pointer), false),
        "any-pointer" => (
            MediaValue::Ident(if env.coarse_pointer && env.any_fine_pointer {
                "coarse fine"
            } else {
                pointer
            }),
            false,
        ),
        "color-gamut" => (
            MediaValue::Ident(if env.profile == Profile::Ios {
                "p3"
            } else {
                "srgb"
            }),
            false,
        ),
        "dynamic-range" => (
            MediaValue::Ident(if env.high_dynamic_range {
                "high"
            } else {
                "standard"
            }),
            false,
        ),
        "inverted-colors" if env.profile == Profile::Ios => (
            MediaValue::Ident(if env.inverted_colors {
                "inverted"
            } else {
                "none"
            }),
            false,
        ),
        "update" => (
            MediaValue::Ident(if env.print { "none" } else { "fast" }),
            false,
        ),
        "overflow-block" | "overflow-inline" => (MediaValue::Ident("scroll"), false),
        "display-mode" => (MediaValue::Ident("standalone"), false),
        "scan" => (MediaValue::Ident(""), false),
        "-internal-profile" | "-nativium-platform" => {
            (MediaValue::Ident(env.profile.name()), false)
        }
        _ => return None,
    })
}

fn media_truthy(value: MediaValue) -> bool {
    match value {
        MediaValue::Ident(ident) => !matches!(ident, "" | "none" | "no-preference"),
        MediaValue::Length(number)
        | MediaValue::Ratio(number)
        | MediaValue::Number(number)
        | MediaValue::Resolution(number) => number != 0.0,
    }
}

fn media_compare(actual: MediaValue, op: &str, value: MediaValue, name: &str) -> Option<bool> {
    let (a, b) = match (actual, value) {
        (MediaValue::Ident(a), MediaValue::Ident(b)) => {
            let ranks: &[&str] = match name {
                "color-gamut" => &["srgb", "p3", "rec2020"],
                "dynamic-range" => &["standard", "high"],
                _ => &[],
            };
            let rank = |ident: &str| ranks.iter().position(|g| *g == ident);
            if let (Some(a), Some(b)) = (rank(a), rank(b)) {
                return Some(op == "=" && b <= a);
            }
            return (!b.is_empty())
                .then_some(op == "=" && !a.is_empty() && a.split(' ').any(|a| a == b));
        }
        (MediaValue::Length(a), MediaValue::Length(b))
        | (MediaValue::Ratio(a), MediaValue::Ratio(b))
        | (MediaValue::Resolution(a), MediaValue::Resolution(b))
        | (MediaValue::Number(a), MediaValue::Number(b)) => (a, b),
        (MediaValue::Length(a), MediaValue::Number(b)) if b == 0.0 => (a, b),
        _ => return None,
    };
    if matches!(name, "grid" | "-webkit-transform-3d") && b != 0.0 && b != 1.0 {
        return None;
    }
    let tolerance = match actual {
        MediaValue::Length(_) => 0.01,
        MediaValue::Ratio(_) => 0.000_001,
        _ => 0.001,
    };
    let close = a == b || (a - b).abs() < tolerance;
    Some(match op {
        "<" => a < b && !close,
        "<=" => a <= b || close,
        ">" => a > b && !close,
        ">=" => a >= b || close,
        _ => close,
    })
}

fn media_op(input: &mut Parser) -> Result<&'static str, ParseError<()>> {
    let first = match input.next()? {
        Token::Delim('<') => "<",
        Token::Delim('>') => ">",
        Token::Delim('=') => return Ok("="),
        _ => return Err(ParseError::custom(())),
    };
    let state = input.state();
    if let Ok(Token::Delim('=')) = input.next_including_whitespace() {
        return Ok(if first == "<" { "<=" } else { ">=" });
    }
    input.reset(&state);
    Ok(first)
}

fn media_condition(
    input: &mut Parser,
    env: &Env,
    agent: bool,
) -> Result<Option<bool>, ParseError<()>> {
    if input.try_parse(|i| i.expect_ident_matching("not")).is_ok() {
        return media_in_parens(input, env, agent).map(|v| v.map(|v| !v));
    }
    let mut result = media_in_parens(input, env, agent)?;
    let mut joiner: Option<String> = None;
    while let Ok(op) = input.try_parse(|i| i.expect_ident().map(|n| n.to_ascii_lowercase())) {
        if joiner.as_ref().is_some_and(|joiner| *joiner != op) {
            return Err(ParseError::custom(()));
        }
        let next = media_in_parens(input, env, agent)?;
        result = match (op.as_str(), result, next) {
            ("and", Some(false), _) | ("and", _, Some(false)) => Some(false),
            ("and", Some(true), Some(true)) => Some(true),
            ("or", Some(true), _) | ("or", _, Some(true)) => Some(true),
            ("or", Some(false), Some(false)) => Some(false),
            ("and" | "or", _, _) => None,
            _ => return Err(ParseError::custom(())),
        };
        joiner = Some(op);
    }
    Ok(result)
}

fn media_in_parens(
    input: &mut Parser,
    env: &Env,
    agent: bool,
) -> Result<Option<bool>, ParseError<()>> {
    input.expect_parenthesis_block()?;
    input.parse_nested_block(|inner| {
        if let Ok(result) = inner.try_parse(|i| {
            media_condition(i, env, agent)
                .and_then(|r| i.expect_exhausted().map(|()| r).map_err(Into::into))
        }) {
            return Ok(result);
        }
        if let Ok(result) = inner.try_parse(|i| {
            media_feature(i, env, agent)
                .and_then(|r| i.expect_exhausted().map(|()| r).map_err(Into::into))
        }) {
            return Ok(result);
        }
        while inner.next().is_ok() {}
        Ok(None)
    })
}

fn media_query(input: &mut Parser, env: &Env, agent: bool) -> Result<bool, ParseError<()>> {
    if let Ok(result) = input.try_parse(|i| {
        media_condition(i, env, agent)
            .and_then(|r| i.expect_exhausted().map(|()| r).map_err(Into::into))
    }) {
        return Ok(result == Some(true));
    }
    let negate = input.try_parse(|i| i.expect_ident_matching("not")).is_ok();
    let _ = input.try_parse(|i| i.expect_ident_matching("only"));
    let media_type = input.expect_ident()?.to_ascii_lowercase();
    let mut result = Some(match media_type.as_str() {
        "all" => true,
        "print" => env.print,
        "screen" => !env.print,
        _ => false,
    });
    let both = |a: Option<bool>, b: Option<bool>| match (a, b) {
        (Some(false), _) | (_, Some(false)) => Some(false),
        (Some(true), Some(true)) => Some(true),
        _ => None,
    };
    let and_not = input.try_parse(|i| {
        i.expect_ident_matching("and")?;
        i.expect_ident_matching("not")
    });
    if and_not.is_ok() {
        let excluded = media_in_parens(input, env, agent)?;
        result = both(result, excluded.map(|excluded| !excluded));
    } else {
        while input.try_parse(|i| i.expect_ident_matching("and")).is_ok() {
            result = both(result, media_in_parens(input, env, agent)?);
        }
    }
    Ok(result.is_some_and(|result| result != negate))
}

pub fn uses_viewport(value: &str) -> bool {
    let bytes = value.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        if !bytes[index].is_ascii_digit() {
            index += 1;
            continue;
        }
        while index < bytes.len() && (bytes[index].is_ascii_digit() || bytes[index] == b'.') {
            index += 1;
        }
        let start = index;
        while index < bytes.len() && bytes[index].is_ascii_alphabetic() {
            index += 1;
        }
        let unit = value[start..index].to_ascii_lowercase();
        let unit = unit.trim_start_matches(['s', 'l', 'd']);
        if matches!(unit, "vw" | "vh" | "vi" | "vb" | "vmin" | "vmax") {
            return true;
        }
    }
    false
}

const BARE_BUTTON: [(Profile, &str, &str, &str); 5] = [
    (
        Profile::Ios,
        "padding-top",
        "round(to-zero, 1em, 1px)",
        "6px",
    ),
    (
        Profile::Ios,
        "padding-right",
        "round(to-zero, 1em, 1px)",
        "6px",
    ),
    (
        Profile::Ios,
        "padding-bottom",
        "round(to-zero, 1em, 1px)",
        "6px",
    ),
    (
        Profile::Ios,
        "padding-left",
        "round(to-zero, 1em, 1px)",
        "6px",
    ),
    (
        Profile::Ios,
        "color",
        "-apple-system-label",
        "-apple-system-blue",
    ),
];

const BARE_FIELD: [(Profile, &str, &str, &str); 4] = [
    (
        Profile::Ios,
        "padding-top",
        "round(to-zero, 0.25em, 1px)",
        "0.2em",
    ),
    (
        Profile::Ios,
        "padding-right",
        "round(to-zero, 0.5em, 1px)",
        "0.5em",
    ),
    (
        Profile::Ios,
        "padding-bottom",
        "round(to-zero, 0.25em, 1px)",
        "0.3em",
    ),
    (
        Profile::Ios,
        "padding-left",
        "round(to-zero, 0.5em, 1px)",
        "0.5em",
    ),
];

const BARE_AREA: [(Profile, &str, &str, &str); 4] = [
    (
        Profile::Ios,
        "padding-top",
        "round(to-zero, 0.25em, 1px)",
        "2px",
    ),
    BARE_FIELD[1],
    (
        Profile::Ios,
        "padding-bottom",
        "round(to-zero, 0.25em, 1px)",
        "2px",
    ),
    BARE_FIELD[3],
];

const BARE_SELECT: [(Profile, &str, &str, &str); 3] = [
    (
        Profile::Ios,
        "padding-right",
        "round(to-zero, 0.5em, 1px)",
        "0.4em",
    ),
    (
        Profile::Ios,
        "padding-left",
        "round(to-zero, 0.5em, 1px)",
        "0.4em",
    ),
    BARE_BUTTON[4],
];

const BARE_CHOOSER: [(Profile, &str, &str, &str); 8] = [
    (Profile::Android, "overflow-x", "visible", "clip"),
    (Profile::Android, "overflow-y", "visible", "clip"),
    (Profile::Ios, "padding-top", "0", "0.2em"),
    (Profile::Ios, "padding-bottom", "0", "0.2em"),
    (
        Profile::Ios,
        "padding-left",
        "round(to-zero, 0.5em, 1px)",
        "0.5em",
    ),
    (
        Profile::Ios,
        "padding-right",
        "round(to-zero, 0.5em, 1px)",
        "0.5em",
    ),
    (
        Profile::Ios,
        "min-height",
        "max(15px, round(to-zero, calc(20em / 11), 1px))",
        "auto",
    ),
    (
        Profile::Ios,
        "color",
        "light-dark(black, white)",
        "light-dark(rgb(0, 136, 255), rgb(0, 145, 255))",
    ),
];

fn bare_control(
    declared: &mut [(String, String)],
    authored: &[String],
    table: &[(Profile, &str, &str, &str)],
    profile: Profile,
) {
    for (name, value) in declared.iter_mut() {
        if let Some((.., bare)) = table
            .iter()
            .find(|(p, n, native, _)| *p == profile && n == name && native == value)
            && !authored.contains(name)
        {
            *value = (*bare).to_owned();
        }
    }
}

fn drop_shadows(style: &mut ComputedStyle) {
    if !style.paint.shadows.is_empty() {
        Rc::make_mut(&mut style.paint).shadows.clear();
    }
}

fn size_native_button(style: &mut ComputedStyle, vertical: bool) {
    let (inline, block, least) = if vertical {
        (style.height, style.width, &mut style.min_width)
    } else {
        (style.width, style.height, &mut style.min_height)
    };
    if inline.is_some() && block.is_some() {
        return;
    }
    let own = least
        .filter(|own| own.is_absolute())
        .map_or(0.0, |own| own.px);
    *least = Some(Len::px(own.max(style.font_size * 20.0 / 11.0)));
}

const PILL: f32 = 9999.0;

fn size_native_select(style: &mut ComputedStyle, vertical: bool, own_radius: bool) {
    let zoom = style.effective_zoom;
    let block = if vertical { style.width } else { style.height };
    let least = if block.is_some() {
        15.0
    } else {
        (style.font_size / zoom * 20.0 / 11.0).trunc().max(15.0)
    };
    let least = Some(Len::px(least * zoom));
    if vertical {
        style.min_width = least;
    } else {
        style.min_height = least;
    }
    style.line_height = LineHeight::Normal;
    if own_radius
        || style
            .paint
            .images
            .iter()
            .any(|image| *image != crate::paint::Image::None)
    {
        return;
    }
    let radius = block
        .filter(|block| block.is_absolute() && block.px >= 45.0 * zoom)
        .map_or(PILL, |block| block.px * 0.175);
    style.border_radius = [[Len::px(radius); 2]; 4];
}

fn keep_size(style: &mut ComputedStyle) {
    for (size, least) in [
        (style.width, &mut style.min_width),
        (style.height, &mut style.min_height),
    ] {
        if let Some(size) = size.filter(|size| size.is_absolute()) {
            let own = least
                .filter(|own| own.is_absolute())
                .map_or(0.0, |own| own.px);
            *least = Some(Len::px(own.max(size.px)));
        }
    }
}

fn size_native_switch(style: &mut ComputedStyle, vertical: bool) {
    if style.width.is_some() && style.height.is_some() {
        return;
    }
    let height = 31.0 * style.effective_zoom;
    let inline = (height * 64.0 / 28.0 * 64.0).floor() / 64.0;
    let (inline, block) = (Len::px(inline), Len::px(height));
    let (width, height) = if vertical {
        (block, inline)
    } else {
        (inline, block)
    };
    style.width = Some(width);
    style.height = Some(height);
}

pub fn media_matches(query: &str, env: &Env) -> bool {
    media_list_matches(query, env, false)
}

fn media_list_matches(query: &str, env: &Env, agent: bool) -> bool {
    Parser::new(query)
        .parse_comma_separated(|q| {
            let result = q.try_parse(|q| {
                media_query(q, env, agent)
                    .and_then(|r| q.expect_exhausted().map(|()| r).map_err(Into::into))
            });
            while q.next().is_ok() {}
            Ok::<bool, ParseError<()>>(result.unwrap_or(false))
        })
        .map(|results| results.into_iter().any(|r| r))
        .unwrap_or(false)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Origin {
    Agent,
    Author,
}

struct Entry {
    id: u32,
    origin: Origin,
    sheet: Rc<Sheet>,
    ranks: Vec<Vec<u32>>,
    scope: Option<NodeId>,
}

const SHADOW_HOST: u8 = 1;
const SHADOW_SLOTTED: u8 = 2;
const SHADOW_PART: u8 = 4;

fn shadow_flags(selector: &selectors::parser::Selector<crate::select::Impl>) -> u8 {
    use selectors::parser::Component;
    let mut flags = 0;
    for component in selector.iter_raw_match_order() {
        match component {
            Component::Host(_) => flags |= SHADOW_HOST,
            Component::Slotted(_) => flags |= SHADOW_SLOTTED,
            Component::Part(_) => flags |= SHADOW_PART,
            Component::Is(list) | Component::Where(list) | Component::Negation(list) => {
                for inner in list.slice() {
                    flags |= shadow_flags(inner);
                }
            }
            _ => {}
        }
    }
    flags
}

#[derive(Clone, Copy)]
enum Rules {
    Document,
    Agent,
    Scoped(NodeId, u8),
    Parts,
}

#[derive(Clone, Copy)]
struct Pass {
    rules: Rules,
    host: Option<NodeId>,
    featureless: bool,
    depth: u32,
}

#[derive(Default)]
struct Layers {
    index: HashMap<Vec<String>, u32>,
    count: HashMap<Vec<String>, u32>,
}

impl Layers {
    fn register(&mut self, path: &[String]) {
        for depth in 1..=path.len() {
            let prefix = path[..depth].to_vec();
            if !self.index.contains_key(&prefix) {
                let parent = path[..depth - 1].to_vec();
                let next = self.count.entry(parent).or_insert(0);
                self.index.insert(prefix, *next);
                *next += 1;
            }
        }
    }

    fn rank(&mut self, layer: Option<&Vec<String>>) -> Vec<u32> {
        let Some(path) = layer else {
            return vec![u32::MAX];
        };
        self.register(path);
        let mut rank: Vec<u32> = (1..=path.len())
            .map(|depth| self.index[&path[..depth]])
            .collect();
        rank.push(u32::MAX);
        rank
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum Reach {
    #[default]
    None,
    Adjacent,
    All,
}

#[derive(Clone, Copy, Default)]
pub struct Dependencies {
    pub siblings: Reach,
    pub following: Reach,
    pub preceding: Reach,
    pub sibling_descendants: bool,
    pub relative: bool,
    pub ancestor_states: bool,
    pub focus_within: bool,
    pub default_buttons: bool,
    pub containers: bool,
    pub query_units: bool,
    pub snaps: bool,
}

fn declares_snap(declaration: &Declaration) -> bool {
    declaration.name == "scroll-snap-type"
}

pub fn declares_snap_inline(css: &str) -> bool {
    css.contains("scroll-snap-type")
}

fn box_parent_display(lookup: &Lookup, id: NodeId, parent: &ComputedStyle) -> Display {
    if parent.display != Display::Contents {
        return parent.display;
    }
    let mut current = lookup.tree.node(id).parent;
    while let Some(ancestor) = current {
        match lookup.styles.get(ancestor).and_then(Option::as_deref) {
            Some(style) if style.display == Display::Contents => {
                current = lookup.tree.node(ancestor).parent;
            }
            Some(style) => return style.display,
            None => break,
        }
    }
    parent.display
}

#[derive(PartialEq)]
struct Shared {
    declarations: Vec<(usize, u32)>,
    is_root: bool,
    kind: u8,
    language: Option<Box<str>>,
    env: Env,
    rem: f32,
    rlh: f32,
    query: [f32; 2],
}

impl Shared {
    fn hash(&self) -> u64 {
        use std::hash::{Hash, Hasher};
        let mut hasher = rustc_hash::FxHasher::default();
        self.declarations.hash(&mut hasher);
        self.is_root.hash(&mut hasher);
        hasher.finish()
    }
}

type Computed = Rc<(ComputedStyle, Vec<String>)>;

struct SharedEntry {
    key: Shared,
    parent: Option<NodeId>,
    result: Computed,
}

struct Sibling {
    element: NodeId,
    env: Env,
    rem: f32,
    rlh: f32,
    revalidation: std::cell::OnceCell<Vec<Option<u32>>>,
    result: Computed,
}

const SIBLING_CANDIDATES: usize = 4;

const UNSHARED_TAGS: &[&str] = &[
    "input", "textarea", "select", "option", "optgroup", "button", "fieldset", "legend", "output",
    "progress", "meter", "details", "summary", "dialog", "bdi", "slot", "img", "video", "audio",
    "iframe", "object", "embed", "canvas",
];

impl css::Declaration {
    fn longhands(&self) -> Option<&Vec<(String, String)>> {
        self.longhands
            .get_or_init(|| {
                (!self.value.contains("var(") && !self.value.contains("env("))
                    .then(|| valid_longhands(&self.name, self.value.trim()))
            })
            .as_ref()
    }
}

fn admits(key: &Key, element: &crate::tree::Element) -> bool {
    match key {
        Key::Class(class) => element.classes.contains(class),
        Key::Tag(names) => names.contains(&element.tag),
        Key::Attribute(name) => element
            .attrs
            .iter()
            .any(|(attribute, _)| attribute.eq_ignore_ascii_case(name)),
        Key::State(flag) => element.state.has(*flag),
        Key::None => true,
    }
}

fn element_kind(tree: &crate::tree::Tree, id: NodeId) -> u8 {
    let Some(element) = tree.element(id) else {
        return 0;
    };
    let direction = match crate::auto_direction(tree, id) {
        None => 0,
        Some(false) => 1,
        Some(true) => 2,
    };
    direction
        | u8::from(crate::capability::is_capability(element)) << 2
        | Native::of(element).map_or(0, |native| native as u8) << 3
}

fn shareable(tree: &crate::tree::Tree, id: NodeId, element: &crate::tree::Element) -> bool {
    element.id.is_none()
        && element.style_attr.is_empty()
        && element.shadow.is_none()
        && element.natural.is_none()
        && !element.broken
        && tree.node(id).slot.is_none()
        && !UNSHARED_TAGS.contains(&element.tag.as_str())
        && element
            .attr("dir")
            .is_none_or(|dir| !dir.trim().eq_ignore_ascii_case("auto"))
}

fn same_element(a: &crate::tree::Element, b: &crate::tree::Element) -> bool {
    a.tag == b.tag
        && a.namespace == b.namespace
        && a.svg == b.svg
        && a.state.0 == b.state.0
        && a.classes == b.classes
        && a.attrs == b.attrs
        && a.states == b.states
        && a.label == b.label
}

type FontUnitsKey = (Rc<str>, u32, u16, bool, u8, Rc<str>);

pub struct Styler {
    measured: std::cell::OnceCell<(Dependencies, crate::invalidation::Map)>,
    shared: std::cell::RefCell<HashMap<u64, Vec<SharedEntry>>>,
    siblings: std::cell::RefCell<HashMap<NodeId, Vec<Sibling>>>,
    revalidate: Vec<bool>,
    content: Vec<u16>,
    any_content: u16,
    revalidating: bool,
    entries: Vec<Entry>,
    layers: Layers,
    registered: HashMap<String, Registration>,
    active: Vec<(usize, usize)>,
    by_class: HashMap<String, Vec<usize>>,
    by_tag: HashMap<String, Vec<usize>>,
    by_attribute: HashMap<String, Vec<usize>>,
    by_state: Vec<(u32, usize)>,
    unkeyed: Vec<usize>,
    unkeyed_pseudo: Vec<usize>,
    content_rules: [Vec<(usize, usize)>; 11],
    parsed: HashMap<String, Rc<Sheet>>,
    scoped: HashMap<NodeId, Vec<(usize, u8)>>,
    parts: Vec<usize>,
    starting: bool,
    highlights: bool,
    custom_highlights: Vec<u32>,
    first_letter: bool,
    first_line: bool,
    first_line_only: std::cell::Cell<bool>,
    first_letter_only: std::cell::Cell<bool>,
    backdrop_only: std::cell::Cell<bool>,
    font_units: std::cell::Cell<bool>,
    font_unit_sizes: std::cell::RefCell<HashMap<FontUnitsKey, [f32; 2]>>,
    columns: bool,
    highlight_refs: VarRefs,
    font_generation: u32,
    feature_values: variant::FeatureValues,
    palettes: crate::palette::Rules,
    position_tries: PositionTries,
    scope_envs: HashMap<NodeId, Env>,
    page_scheme: u8,
}

type PositionTries = HashMap<(Option<NodeId>, String), Rc<Vec<(String, String)>>>;

const TRY_PROPERTIES: [&str; 32] = [
    "top",
    "right",
    "bottom",
    "left",
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "width",
    "height",
    "min-width",
    "min-height",
    "max-width",
    "max-height",
    "align-self",
    "justify-self",
    "position-anchor",
    "position-area",
    "inset-block-start",
    "inset-block-end",
    "inset-inline-start",
    "inset-inline-end",
    "margin-block-start",
    "margin-block-end",
    "margin-inline-start",
    "margin-inline-end",
    "inline-size",
    "block-size",
    "min-inline-size",
    "min-block-size",
    "max-inline-size",
    "max-block-size",
];

impl Styler {
    fn position_try(
        &self,
        tree: &crate::tree::Tree,
        id: NodeId,
        name: &str,
    ) -> Option<&Rc<Vec<(String, String)>>> {
        let mut scope = tree.scope_of(id);
        loop {
            if let Some(found) = self.position_tries.get(&(scope, name.to_string())) {
                return Some(found);
            }
            scope = tree.host_of(scope?).and_then(|host| tree.scope_of(host));
        }
    }
}

fn register_position_tries(into: &mut PositionTries, sheet: &Sheet, scope: Option<NodeId>) {
    for (name, declarations) in &sheet.position_tries {
        let kept = declarations
            .iter()
            .filter(|declaration| !declaration.important)
            .map(|declaration| {
                let name = alias(&declaration.name).unwrap_or(&declaration.name);
                (name.to_string(), declaration.value.clone())
            })
            .collect();
        into.insert((scope, name.clone()), Rc::new(kept));
    }
}

fn register_feature_values(
    into: &mut variant::FeatureValues,
    palettes: &mut crate::palette::Rules,
    sheet: &Sheet,
) {
    for (name, families, values) in &sheet.palette_values {
        for family in families {
            palettes.insert((name.clone(), family.clone()), values.clone());
        }
    }
    for rule in &sheet.feature_values {
        for family in &rule.families {
            let defined = into.entry(family.clone()).or_default();
            for (kind, name, numbers) in &rule.values {
                defined.insert((*kind, name.clone()), numbers.clone());
            }
        }
    }
}

const UA: &str = include_str!("ua.css");

struct Matched<'a> {
    declaration: &'a Declaration,
    origin: Origin,
    context: u32,
    rank: &'a [u32],
    specificity: u32,
    proximity: u32,
    order: (usize, usize, usize),
}

fn compare(a: &Matched, b: &Matched) -> Ordering {
    let important = a.declaration.important.cmp(&b.declaration.important);
    if important != Ordering::Equal {
        return important;
    }
    let flip = |ordering: Ordering| {
        if a.declaration.important {
            ordering.reverse()
        } else {
            ordering
        }
    };
    flip(a.origin.cmp(&b.origin))
        .then_with(|| flip(b.context.cmp(&a.context)))
        .then_with(|| flip(a.rank.cmp(b.rank)))
        .then(a.specificity.cmp(&b.specificity))
        .then(b.proximity.cmp(&a.proximity))
        .then(a.order.cmp(&b.order))
}

type Context<'a> = MatchingContext<'a, crate::select::Impl>;

fn scoped(
    tree: &crate::tree::Tree,
    id: NodeId,
    scopes: &[Rc<css::Scope>],
    owner: Option<NodeId>,
    context: &mut Context,
    matches: &mut dyn FnMut(&mut Context) -> bool,
) -> Option<u32> {
    if scopes.is_empty() {
        return matches(context).then_some(u32::MAX);
    }
    let mut ids = vec![id];
    let mut current = El::new(tree, id);
    while let Some(parent) = selectors::Element::parent_element(&current) {
        ids.push(parent.id);
        current = parent;
    }
    let chain = Chain { tree, ids, owner };
    proximity(&chain, scopes, chain.ids.len() - 1, None, context, matches)
}

struct Chain<'a> {
    tree: &'a crate::tree::Tree,
    ids: Vec<NodeId>,
    owner: Option<NodeId>,
}

fn proximity(
    chain: &Chain,
    scopes: &[Rc<css::Scope>],
    last: usize,
    outer: Option<selectors::OpaqueElement>,
    context: &mut Context,
    matches: &mut dyn FnMut(&mut Context) -> bool,
) -> Option<u32> {
    let (scope, inner) = scopes.split_first()?;
    let mut best: Option<u32> = None;
    let tree = chain.tree;
    for (index, &root) in chain.ids[..=last].iter().enumerate() {
        let candidate = El::new(tree, root);
        let is_root = match &scope.start {
            Some(start) => context.nest_for_scope_condition(outer, |context| {
                start
                    .iter()
                    .any(|selector| matches_selector(selector, 0, None, candidate, context))
            }),
            None => root == chain.owner.unwrap_or(chain.ids[chain.ids.len() - 1]),
        };
        if !is_root {
            continue;
        }
        let opaque = selectors::Element::opaque(&candidate);
        let is_limited = chain.ids[..=index].iter().any(|&below| {
            let below = El::new(tree, below);
            context.nest_for_scope_condition(Some(opaque), |context| {
                scope
                    .end
                    .iter()
                    .any(|selector| matches_selector(selector, 0, None, below, context))
            })
        });
        if is_limited {
            continue;
        }
        if inner.is_empty() {
            if context.nest_for_scope(Some(opaque), |context| matches(context)) {
                return Some(index as u32);
            }
        } else if let Some(found) = proximity(chain, inner, index, Some(opaque), context, matches) {
            best = Some(best.map_or(found, |best| best.min(found)));
        }
    }
    best
}

fn page_matched<'a>(cascaded: &[(u32, u32, usize, &'a Declaration)]) -> Vec<Matched<'a>> {
    cascaded
        .iter()
        .enumerate()
        .map(
            |(index, &(origin, specificity, sequence, declaration))| Matched {
                declaration,
                origin: if origin == 0 {
                    Origin::Agent
                } else {
                    Origin::Author
                },
                context: 0,
                rank: &HINT_RANK,
                specificity,
                proximity: u32::MAX,
                order: (sequence, index, 0),
            },
        )
        .collect()
}

static INLINE_RANK: [u32; 1] = [u32::MAX];
static HINT_RANK: [u32; 0] = [];

const DIMENSION_HINTS: &[&str] = &["img", "video", "canvas", "iframe", "embed", "object"];

fn dimension_value(value: &str) -> Option<String> {
    let value = value.trim_start();
    let digits = value
        .find(|c: char| !(c.is_ascii_digit() || c == '.'))
        .unwrap_or(value.len());
    let number: f32 = value[..digits].trim_end_matches('.').parse().ok()?;
    if value[digits..].starts_with('%') {
        Some(format!("{number}%"))
    } else {
        Some(format!("{number}px"))
    }
}

fn list_type(value: &str) -> Option<&'static str> {
    Some(match value.trim() {
        "1" => "decimal",
        "a" => "lower-alpha",
        "A" => "upper-alpha",
        "i" => "lower-roman",
        "I" => "upper-roman",
        other => match other.to_ascii_lowercase().as_str() {
            "disc" => "disc",
            "circle" => "circle",
            "square" => "square",
            "none" => "none",
            _ => return None,
        },
    })
}

fn list_hints(element: &crate::tree::Element, css: &mut String) {
    if matches!(element.tag.as_str(), "ol" | "ul" | "li")
        && let Some(kind) = element.attr("type").and_then(list_type)
    {
        css.push_str(&format!("list-style-type: {kind};"));
    }
}

fn pixels(value: &str) -> Option<u32> {
    let digits: String = value
        .trim_start()
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().ok()
}

fn table_hints(
    tree: &crate::tree::Tree,
    id: NodeId,
    element: &crate::tree::Element,
    css: &mut String,
) {
    let tag = element.tag.as_str();
    if !matches!(
        tag,
        "table" | "thead" | "tbody" | "tfoot" | "tr" | "td" | "th" | "col" | "colgroup"
    ) {
        return;
    }
    let names: &[&str] = match tag {
        "table" => &["width", "height"],
        "td" | "th" => &["width", "height"],
        "tr" => &["height"],
        "col" | "colgroup" => &["width"],
        _ => &[],
    };
    for &name in names {
        if let Some(value) = element.attr(name).and_then(dimension_value) {
            css.push_str(&format!("{name}: {value};"));
        }
    }
    if let Some(color) = element
        .attr("bgcolor")
        .filter(|_| !matches!(tag, "col" | "colgroup"))
    {
        css.push_str(&format!("background-color: {};", color.trim()));
    }
    if let Some(align) = element.attr("valign").and_then(hint_value) {
        css.push_str(&format!("vertical-align: {align};"));
    }
    if tag != "table"
        && let Some(align) = element.attr("align").and_then(hint_value)
    {
        let align = match align.to_ascii_lowercase().as_str() {
            "middle" | "center" => "-webkit-center",
            "absmiddle" => "center",
            "left" => "-webkit-left",
            "right" => "-webkit-right",
            _ => align,
        };
        css.push_str(&format!("text-align: {align};"));
    }
    if tag == "table" {
        if let Some(align) = element.attr("align").and_then(hint_value) {
            if align.eq_ignore_ascii_case("center") {
                css.push_str("margin-inline-start: auto; margin-inline-end: auto;");
            } else {
                css.push_str(&format!("float: {align};"));
            }
        }
        if let Some(spacing) = element.attr("cellspacing").and_then(pixels) {
            css.push_str(&format!("border-spacing: {spacing}px;"));
        }
        if let Some(border) = element
            .attr("border")
            .map(|value| pixels(value).unwrap_or(1))
        {
            css.push_str(&format!("border-width: {border}px;"));
            if border > 0 {
                css.push_str("border-style: outset;");
            }
        }
        return;
    }
    if !matches!(tag, "td" | "th") {
        return;
    }
    if element.attr("nowrap").is_some() {
        css.push_str("white-space: nowrap;");
    }
    let mut current = tree.node(id).parent;
    let mut table = None;
    for _ in 0..3 {
        let Some(parent) = current else { break };
        if let Some(found) = tree.element(parent).filter(|parent| parent.tag == "table") {
            table = Some(found);
            break;
        }
        current = tree.node(parent).parent;
    }
    let Some(table) = table else { return };
    if let Some(padding) = table.attr("cellpadding").and_then(pixels) {
        css.push_str(&format!("padding: {padding}px;"));
    }
    if table
        .attr("border")
        .is_some_and(|value| pixels(value).unwrap_or(1) > 0)
    {
        css.push_str("border-width: 1px; border-style: inset; border-color: inherit;");
    }
}

fn hint_value(value: &str) -> Option<&str> {
    let value = value.trim();
    (!value.is_empty() && !value.contains([';', '{', '}', '!'])).then_some(value)
}

fn body_hints(element: &crate::tree::Element, css: &mut String) {
    if element.tag != "body" {
        return;
    }
    let margin = |names: [&str; 2]| {
        names
            .iter()
            .rev()
            .find_map(|name| element.attr(name).and_then(pixels))
    };
    if let Some(width) = margin(["leftmargin", "marginwidth"]) {
        css.push_str(&format!("margin-right: {width}px; margin-left: {width}px;"));
    }
    if let Some(height) = margin(["topmargin", "marginheight"]) {
        css.push_str(&format!(
            "margin-bottom: {height}px; margin-top: {height}px;"
        ));
    }
}

fn textarea_hints(element: &crate::tree::Element, css: &mut String) {
    if element.tag != "textarea" {
        return;
    }
    match element.attr("wrap") {
        Some(wrap) if wrap.eq_ignore_ascii_case("off") => css.push_str(
            "white-space-collapse: preserve; text-wrap-mode: nowrap; overflow-wrap: normal;",
        ),
        Some(_) => css.push_str(
            "white-space-collapse: preserve; text-wrap-mode: wrap; overflow-wrap: break-word;",
        ),
        None => {}
    }
}

fn legacy_color(value: &str) -> Option<String> {
    if value.is_empty() {
        return None;
    }
    let value = value.trim_matches(|c: char| c.is_ascii_whitespace());
    if value.eq_ignore_ascii_case("transparent") {
        return None;
    }
    if matches!(value.len(), 4 | 7)
        && value.starts_with('#')
        && value[1..].chars().all(|c| c.is_ascii_hexdigit())
    {
        return Some(value.to_ascii_lowercase());
    }
    if !value.is_empty()
        && value.chars().all(|c| c.is_ascii_alphabetic())
        && !value.eq_ignore_ascii_case("currentcolor")
        && values::color(value, Rgba::rgb8(0, 0, 0), false).is_some()
    {
        return Some(value.to_ascii_lowercase());
    }
    let mut digits: Vec<char> = value
        .chars()
        .flat_map(|c| {
            if u32::from(c) > 0xFFFF {
                vec!['0', '0']
            } else {
                vec![c]
            }
        })
        .take(128)
        .collect();
    if digits.first() == Some(&'#') {
        digits.remove(0);
    }
    for digit in &mut digits {
        if !digit.is_ascii_hexdigit() {
            *digit = '0';
        }
    }
    while digits.is_empty() || !digits.len().is_multiple_of(3) {
        digits.push('0');
    }
    let size = digits.len() / 3;
    let parts: Vec<&[char]> = digits.chunks(size).collect();
    let mut start = size.saturating_sub(8);
    let mut length = size.min(8);
    while length > 2 && parts.iter().all(|part| part[start] == '0') {
        start += 1;
        length -= 1;
    }
    let length = length.min(2);
    let channel = |part: &[char]| {
        let text: String = part[start..start + length].iter().collect();
        u8::from_str_radix(&text, 16).unwrap_or(0)
    };
    Some(format!(
        "#{:02x}{:02x}{:02x}",
        channel(parts[0]),
        channel(parts[1]),
        channel(parts[2])
    ))
}

fn legacy_font_size(value: &str) -> Option<&'static str> {
    let value = value.trim_start_matches(|c: char| c.is_ascii_whitespace());
    let (sign, rest) = match value.chars().next()? {
        '+' => (1, &value[1..]),
        '-' => (-1, &value[1..]),
        _ => (0, value),
    };
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return None;
    }
    let number = digits.parse::<i64>().unwrap_or(i64::MAX);
    let size = match sign {
        1 => 3_i64.saturating_add(number),
        -1 => 3_i64.saturating_sub(number),
        _ => number,
    };
    Some(match size.clamp(1, 7) {
        1 => "x-small",
        2 => "small",
        3 => "medium",
        4 => "large",
        5 => "x-large",
        6 => "xx-large",
        _ => "xxx-large",
    })
}

fn font_hints(element: &crate::tree::Element, css: &mut String) {
    if element.tag != "font" {
        return;
    }
    if let Some(color) = element.attr("color").and_then(legacy_color) {
        css.push_str(&format!("color: {color};"));
    }
    if let Some(face) = element
        .attr("face")
        .filter(|face| !face.trim().is_empty() && !face.contains([';', '{', '}']))
    {
        css.push_str(&format!("font-family: {face};"));
    }
    if let Some(size) = element.attr("size").and_then(legacy_font_size) {
        css.push_str(&format!("font-size: {size};"));
    }
}

fn hints_of(tree: &crate::tree::Tree, id: NodeId) -> Vec<Declaration> {
    let Some(element) = tree.element(id) else {
        return Vec::new();
    };
    let mut css = String::new();
    let nested = tree
        .node(id)
        .parent
        .and_then(|parent| tree.element(parent))
        .is_some_and(|parent| parent.svg);
    if DIMENSION_HINTS.contains(&element.tag.as_str())
        || (element.svg && element.tag == "svg" && !nested)
    {
        for name in ["width", "height"] {
            if let Some(value) = element.attr(name).and_then(dimension_value) {
                css.push_str(&format!("{name}: {value};"));
            }
        }
    }
    if matches!(element.tag.as_str(), "img" | "video" | "canvas") && !element.svg {
        let number = |name: &str| {
            element
                .attr(name)
                .and_then(|value| value.trim().parse::<f32>().ok())
                .filter(|value| *value >= 0.0 && value.is_finite())
        };
        if let (Some(width), Some(height)) = (number("width"), number("height")) {
            css.push_str(&format!(
                "aspect-ratio: auto {} / {};",
                values::serialize_number(width),
                values::serialize_number(height)
            ));
        }
    }
    if !element.svg {
        list_hints(element, &mut css);
        font_hints(element, &mut css);
        table_hints(tree, id, element, &mut css);
        body_hints(element, &mut css);
        textarea_hints(element, &mut css);
        return css::parse_style_attribute(&css);
    }
    let in_foreign_object = tree
        .node(id)
        .parent
        .and_then(|parent| tree.element(parent))
        .is_some_and(|parent| parent.tag == "foreignObject");
    if element.tag != "svg" || nested && !in_foreign_object {
        css.push_str("transform-origin: 0 0;");
    }
    let mut hints = css::parse_style_attribute(&css);
    for (name, value) in &element.attrs {
        let value = value.trim();
        let name = match (element.tag.as_str(), name.as_str()) {
            ("linearGradient" | "radialGradient", "gradientTransform")
            | ("pattern", "patternTransform") => "transform",
            _ => name.as_str(),
        };
        let value = if name == "transform" {
            svg::transform_attribute(value)
        } else if !svg::maps(&element.tag, name) {
            None
        } else if name == "d" {
            Some(format!("path(\"{value}\")"))
        } else if matches!(
            name,
            "width" | "height" | "font-size" | "letter-spacing" | "word-spacing"
        ) && value.parse::<f32>().is_ok()
        {
            Some(format!("{value}px"))
        } else {
            Some(value.to_owned())
        };
        let Some(value) = value.filter(|value| !value.contains([';', '{', '}', '!'])) else {
            continue;
        };
        hints.extend(
            css::parse_style_attribute(&format!("{name}: {value}"))
                .into_iter()
                .filter(|declaration| declaration.name == name),
        );
    }
    hints
}

impl Default for Styler {
    fn default() -> Self {
        Self::new()
    }
}

const QUIRKY_START: [&str; 17] = [
    "p",
    "blockquote",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "ul",
    "menu",
    "dir",
    "ol",
    "dl",
    "pre",
    "listing",
    "xmp",
    "plaintext",
];
const QUIRKY_END: [&str; 5] = ["p", "pre", "listing", "xmp", "plaintext"];
const QUIRKY_COLORS: [&str; 6] = [
    "background-color",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "color",
];
const QUIRKY_LENGTHS: [&str; 34] = [
    "background-position-x",
    "background-position-y",
    "border-spacing",
    "-webkit-border-horizontal-spacing",
    "-webkit-border-vertical-spacing",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "bottom",
    "clip",
    "font-size",
    "height",
    "left",
    "letter-spacing",
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "max-height",
    "max-width",
    "min-height",
    "min-width",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "right",
    "text-indent",
    "top",
    "vertical-align",
    "width",
    "word-spacing",
    "background-position",
];

pub(crate) fn quirky_value(name: &str, value: String) -> String {
    let name = match name {
        "margin" => "margin-top",
        "padding" => "padding-top",
        "border-width" => "border-top-width",
        "border-color" => "border-top-color",
        other => other,
    };
    let is_color = QUIRKY_COLORS.contains(&name);
    if !is_color && !QUIRKY_LENGTHS.contains(&name) || value.contains('(') {
        return value;
    }
    let parts: Vec<String> = value
        .split_whitespace()
        .map(|part| {
            if is_color {
                quirky_color(part)
            } else if part != "0" && part.parse::<f32>().is_ok() {
                format!("{part}px")
            } else {
                part.to_owned()
            }
        })
        .collect();
    parts.join(" ")
}

fn quirky_color(part: &str) -> String {
    let digits = part.bytes().take_while(u8::is_ascii_digit).count();
    let hex = if digits == 0 {
        part.to_owned()
    } else {
        let (number, unit) = part.split_at(digits);
        let mut rest = unit.bytes();
        let is_exponent = matches!(rest.next(), Some(b'e' | b'E'))
            && match rest.next() {
                Some(b'+' | b'-') => rest.next().is_some_and(|byte| byte.is_ascii_digit()),
                Some(byte) => byte.is_ascii_digit(),
                None => false,
            };
        match number.parse::<u32>() {
            Ok(value) if value < 1_000_000 && !unit.starts_with('.') && !is_exponent => {
                format!("{:0>6}", format!("{value}{unit}"))
            }
            _ => return part.to_owned(),
        }
    };
    if matches!(hex.len(), 3 | 6) && hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        format!("#{hex}")
    } else {
        part.to_owned()
    }
}

fn matching_context(
    is_pseudo: bool,
    quirks: bool,
    caches: &mut SelectorCaches,
) -> MatchingContext<'_, crate::select::Impl> {
    MatchingContext::new(
        if is_pseudo {
            MatchingMode::ForStatelessPseudoElement
        } else {
            MatchingMode::Normal
        },
        None,
        caches,
        if quirks {
            QuirksMode::Quirks
        } else {
            QuirksMode::NoQuirks
        },
        NeedsSelectorFlags::Yes,
        MatchingForInvalidation::No,
    )
}

impl Styler {
    pub fn new() -> Self {
        let mut styler = Self {
            measured: std::cell::OnceCell::new(),
            shared: std::cell::RefCell::default(),
            siblings: std::cell::RefCell::default(),
            revalidate: Vec::new(),
            content: Vec::new(),
            any_content: 0,
            revalidating: false,
            entries: Vec::new(),
            layers: Layers::default(),
            registered: HashMap::default(),
            feature_values: variant::FeatureValues::default(),
            palettes: crate::palette::Rules::default(),
            position_tries: HashMap::default(),
            scope_envs: HashMap::default(),
            active: Vec::new(),
            by_class: HashMap::default(),
            by_tag: HashMap::default(),
            by_attribute: HashMap::default(),
            by_state: Vec::new(),
            unkeyed: Vec::new(),
            unkeyed_pseudo: Vec::new(),
            content_rules: Default::default(),
            parsed: HashMap::default(),
            scoped: HashMap::default(),
            parts: Vec::new(),
            starting: false,
            highlights: false,
            custom_highlights: Vec::new(),
            first_letter: false,
            first_line: false,
            first_line_only: std::cell::Cell::new(false),
            first_letter_only: std::cell::Cell::new(false),
            backdrop_only: std::cell::Cell::new(false),
            font_units: std::cell::Cell::new(false),
            font_unit_sizes: Default::default(),
            columns: false,
            highlight_refs: VarRefs::default(),
            font_generation: 0,
            page_scheme: 0,
        };
        styler.insert(u32::MAX, UA, Origin::Agent, None);
        styler
    }

    fn insert(&mut self, id: u32, css: &str, origin: Origin, scope: Option<NodeId>) {
        let sheet = match self.parsed.get(css) {
            Some(sheet) => sheet.clone(),
            None => {
                let sheet = Rc::new(css::parse_sheet(css, &supports_declaration));
                self.parsed.insert(css.to_owned(), sheet.clone());
                sheet
            }
        };
        for layer in &sheet.layers {
            self.layers.register(layer);
        }
        for (name, registration) in &sheet.properties {
            self.registered.insert(name.clone(), registration.clone());
        }
        if scope.is_none() {
            register_feature_values(&mut self.feature_values, &mut self.palettes, &sheet);
        }
        register_position_tries(&mut self.position_tries, &sheet, scope);
        let ranks = sheet
            .rules
            .iter()
            .map(|rule| self.layers.rank(rule.layer.as_ref()))
            .collect();
        self.entries.push(Entry {
            id,
            origin,
            sheet,
            ranks,
            scope,
        });
    }

    pub fn add_sheet(&mut self, id: u32, css: &str) {
        self.add_scoped_sheet(id, css, None);
    }

    pub fn add_scoped_sheet(&mut self, id: u32, css: &str, scope: Option<NodeId>) {
        self.remove_entry(id);
        self.insert(id, css, Origin::Author, scope);
        if self
            .entries
            .last()
            .is_some_and(|entry| entry.scope.is_none() && !entry.sheet.font_faces.is_empty())
        {
            self.font_generation += 1;
        }
        self.measured.take();
    }

    pub fn set_agent_sheet(&mut self, id: u32, css: Option<&str>) {
        self.entries.retain(|entry| entry.id != id);
        match css {
            Some(css) => self.insert(id, css, Origin::Agent, None),
            None => {
                self.parsed.retain(|_, sheet| Rc::strong_count(sheet) > 1);
                self.rank_entries();
            }
        }
        self.measured.take();
    }

    pub fn remove_sheet(&mut self, id: u32) {
        self.remove_entry(id);
        self.measured.take();
    }

    pub fn author_sheets(&self) -> Vec<u32> {
        self.entries
            .iter()
            .filter(|entry| entry.origin == Origin::Author)
            .map(|entry| entry.id)
            .collect()
    }

    fn remove_entry(&mut self, id: u32) {
        let before = self.entries.len();
        let had_fonts = self.entries.iter().any(|entry| {
            entry.id == id
                && entry.origin == Origin::Author
                && entry.scope.is_none()
                && !entry.sheet.font_faces.is_empty()
        });
        self.entries
            .retain(|entry| entry.id != id || entry.origin == Origin::Agent);
        if had_fonts && self.entries.len() != before {
            self.font_generation += 1;
        }
        if self.entries.len() != before {
            self.parsed.retain(|_, sheet| Rc::strong_count(sheet) > 1);
            self.rank_entries();
        }
    }

    pub fn view_transition_rule(&self, env: &Env) -> Option<&crate::css::ViewTransitionRule> {
        self.entries
            .iter()
            .filter(|entry| entry.scope.is_none() && matches!(entry.origin, Origin::Author))
            .flat_map(|entry| &entry.sheet.view_transitions)
            .rfind(|rule| rule.media.iter().all(|query| media_matches(query, env)))
    }

    fn rank_entries(&mut self) {
        self.layers = Layers::default();
        self.registered.clear();
        self.feature_values.clear();
        self.palettes.clear();
        self.position_tries.clear();
        for entry in &mut self.entries {
            if entry.scope.is_none() {
                register_feature_values(&mut self.feature_values, &mut self.palettes, &entry.sheet);
            }
            register_position_tries(&mut self.position_tries, &entry.sheet, entry.scope);
            for layer in &entry.sheet.layers {
                self.layers.register(layer);
            }
            for (name, registration) in &entry.sheet.properties {
                self.registered.insert(name.clone(), registration.clone());
            }
            entry.ranks = entry
                .sheet
                .rules
                .iter()
                .map(|rule| self.layers.rank(rule.layer.as_ref()))
                .collect();
        }
    }

    pub fn font_faces(&self) -> impl Iterator<Item = &crate::font::FontFace> {
        self.entries
            .iter()
            .filter(|entry| entry.scope.is_none())
            .flat_map(|entry| entry.sheet.font_faces.iter())
    }

    pub fn font_generation(&self) -> u32 {
        self.font_generation
    }

    pub fn keyframes(&self, name: &str) -> Option<&crate::motion::Keyframes> {
        self.entries
            .iter()
            .rev()
            .flat_map(|entry| entry.sheet.keyframes.iter().rev())
            .find(|keyframes| keyframes.name == name)
    }

    fn measured(&self) -> &(Dependencies, crate::invalidation::Map) {
        self.measured.get_or_init(|| self.measure())
    }

    fn measure(&self) -> (Dependencies, crate::invalidation::Map) {
        let mut dependencies = Dependencies::default();
        let mut invalidation = crate::invalidation::Map::default();
        for entry in &self.entries {
            dependencies.snaps |= entry
                .sheet
                .keyframes
                .iter()
                .flat_map(|keyframes| keyframes.frames.iter())
                .any(|(_, declarations)| declarations.iter().any(declares_snap));
            for rule in &entry.sheet.rules {
                for selector in &rule.selectors {
                    invalidation.add(selector);
                }
                let query_units = rule
                    .declarations
                    .iter()
                    .any(|declaration| uses_query_units(&declaration.value));
                dependencies.query_units |= query_units;
                dependencies.snaps |= rule.declarations.iter().any(declares_snap);
                dependencies.containers |= query_units || !rule.containers.is_empty();
                for selector in &rule.selectors {
                    let text = selector.to_css_string();
                    let found = |markers: &[&str]| -> Option<bool> {
                        let mut descendants = None;
                        for marker in markers {
                            for (at, _) in text.match_indices(marker) {
                                let rest = text[at + marker.len()..].trim_start();
                                let is_nested = rest.contains([' ', '>']);
                                descendants = Some(descendants.unwrap_or(false) || is_nested);
                            }
                        }
                        descendants
                    };
                    let mut reach = |field: fn(&mut Dependencies) -> &mut Reach,
                                     markers: &[&str],
                                     extent: Reach| {
                        if let Some(nested) = found(markers) {
                            let slot = field(&mut dependencies);
                            *slot = (*slot).max(extent);
                            dependencies.sibling_descendants |= nested;
                        }
                    };
                    reach(|d| &mut d.siblings, &[" + "], Reach::Adjacent);
                    reach(|d| &mut d.siblings, &[" ~ "], Reach::All);
                    reach(
                        |d| &mut d.following,
                        &[
                            ":first-child",
                            ":first-of-type",
                            ":only-child",
                            ":only-of-type",
                        ],
                        Reach::Adjacent,
                    );
                    reach(
                        |d| &mut d.following,
                        &[":nth-child(", ":nth-of-type("],
                        Reach::All,
                    );
                    reach(
                        |d| &mut d.preceding,
                        &[
                            ":last-child",
                            ":last-of-type",
                            ":only-child",
                            ":only-of-type",
                        ],
                        Reach::Adjacent,
                    );
                    reach(
                        |d| &mut d.preceding,
                        &[":nth-last-child(", ":nth-last-of-type("],
                        Reach::All,
                    );
                    dependencies.relative |= text.contains(":has(");
                    dependencies.focus_within |= text.contains(":focus-within");
                    dependencies.default_buttons |= text.contains(":default");
                    dependencies.ancestor_states |= [
                        ":active",
                        ":focus-within",
                        ":hover",
                        ":modal",
                        ":popover-open",
                        ":defined",
                        ":state(",
                    ]
                    .iter()
                    .any(|state| {
                        text.match_indices(state)
                            .any(|(at, _)| text[at + state.len()..].contains([' ', '>', '+', '~']))
                    });
                }
            }
        }
        (dependencies, invalidation)
    }

    pub(crate) fn uses_font_units(&self) -> bool {
        self.font_units.get()
    }

    pub(crate) fn font_units(
        &self,
        style: &ComputedStyle,
        measurer: &dyn crate::text::TextMeasurer,
    ) -> [f32; 2] {
        self.font_units.set(true);
        let key = (
            style.font_family.clone(),
            style.font_size.to_bits(),
            style.font_weight.round() as u16,
            style.italic,
            style.numeric,
            style.font_settings.clone(),
        );
        let known = self.font_unit_sizes.borrow().get(&key).copied();
        known.unwrap_or_else(|| {
            let sizes = font_units(style, measurer);
            self.font_unit_sizes.borrow_mut().insert(key, sizes);
            sizes
        })
    }

    pub(crate) fn forget_font_units(&mut self) {
        self.font_unit_sizes.get_mut().clear();
    }

    pub fn dependencies(&self) -> Dependencies {
        self.measured().0
    }

    pub fn invalidation(&self) -> &crate::invalidation::Map {
        &self.measured().1
    }

    pub fn page_box(
        &self,
        env: &Env,
        context: &crate::page::Context,
        paper: crate::page::Paper,
        em: f32,
        scope: Option<NodeId>,
    ) -> crate::page::PageBox {
        crate::page::resolve(self.page_rules(env, scope), context, paper, em)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn margin_boxes(
        &self,
        lookup: &Lookup,
        env: &Env,
        context: &crate::page::Context,
        scope: Option<NodeId>,
        root: &ComputedStyle,
        initial: &ComputedStyle,
    ) -> Vec<(&'static str, ComputedStyle)> {
        let (page, boxes) = crate::page::margin_declarations(self.page_rules(env, scope), context);
        if boxes.is_empty() {
            return Vec::new();
        }
        let resolve = |matched: Vec<Matched>, parent: &ComputedStyle| {
            self.resolve(
                lookup,
                crate::tree::HTML,
                Some(Display::Block),
                matched,
                parent,
                initial,
                env,
                &HashMap::default(),
            )
            .0
        };
        let page_style = resolve(page_matched(&page), root);
        boxes
            .into_iter()
            .map(|(name, cascaded)| {
                let defaults = crate::page::margin_defaults(name)
                    .into_iter()
                    .zip(["text-align", "vertical-align"])
                    .map(|(value, property)| Declaration {
                        name: property.to_owned(),
                        value: value.to_owned(),
                        important: false,
                        longhands: std::cell::OnceCell::new(),
                    })
                    .collect::<Vec<_>>();
                let mut matched = page_matched(&cascaded);
                for declaration in &defaults {
                    matched.push(Matched {
                        declaration,
                        origin: Origin::Agent,
                        context: 0,
                        rank: &HINT_RANK,
                        specificity: 0,
                        proximity: u32::MAX,
                        order: (0, 0, 0),
                    });
                }
                (name, resolve(matched, &page_style))
            })
            .collect()
    }

    pub fn page_rules<'a>(
        &'a self,
        env: &'a Env,
        scope: Option<NodeId>,
    ) -> impl Iterator<Item = (&'a crate::css::PageRule, u32)> {
        self.entries
            .iter()
            .filter(move |entry| {
                entry.scope == scope || entry.scope.is_none() && entry.origin == Origin::Agent
            })
            .flat_map(move |entry| {
                let agent = entry.origin == Origin::Agent;
                entry
                    .sheet
                    .pages
                    .iter()
                    .filter(move |rule| {
                        rule.media
                            .iter()
                            .all(|query| media_list_matches(query, env, agent))
                    })
                    .map(move |rule| (rule, u32::from(!agent)))
            })
    }

    pub fn viewport_sensitive(&self, old: &Env, new: &Env) -> bool {
        for entry in &self.entries {
            for rule in &entry.sheet.rules {
                let agent = entry.origin == Origin::Agent;
                let matches = rule
                    .media
                    .iter()
                    .all(|query| media_list_matches(query, new, agent));
                if matches
                    != rule
                        .media
                        .iter()
                        .all(|query| media_list_matches(query, old, agent))
                    || matches
                        && rule
                            .declarations
                            .iter()
                            .any(|declaration| uses_viewport(&declaration.value))
                {
                    return true;
                }
            }
            if entry.sheet.keyframes.iter().any(|keyframes| {
                keyframes.frames.iter().any(|(_, declarations)| {
                    declarations.iter().any(|declaration| {
                        uses_viewport(&declaration.value) || uses_query_units(&declaration.value)
                    })
                })
            }) {
                return true;
            }
        }
        false
    }

    pub fn set_scope_envs(&mut self, envs: HashMap<NodeId, Env>) {
        self.scope_envs = envs;
    }

    pub fn prepare(&mut self, env: &Env) {
        self.active.clear();
        self.revalidate.clear();
        self.content.clear();
        self.any_content = 0;
        self.revalidating = false;
        self.by_class.clear();
        self.by_tag.clear();
        self.by_attribute.clear();
        self.by_state.clear();
        self.unkeyed.clear();
        self.unkeyed_pseudo.clear();
        self.content_rules = Default::default();
        self.scoped.clear();
        self.parts.clear();
        self.starting = false;
        self.highlights = false;
        self.custom_highlights.clear();
        self.first_letter = false;
        self.first_line = false;
        self.columns = false;
        self.highlight_refs = VarRefs::default();
        for (e, entry) in self.entries.iter().enumerate() {
            let env = entry
                .scope
                .and_then(|scope| self.scope_envs.get(&scope))
                .unwrap_or(env);
            for (r, rule) in entry.sheet.rules.iter().enumerate() {
                let agent = entry.origin == Origin::Agent;
                if !rule
                    .media
                    .iter()
                    .all(|query| media_list_matches(query, env, agent))
                {
                    continue;
                }
                self.starting |= rule.starting;
                let mut is_highlight = false;
                for selector in &rule.selectors {
                    match selector.pseudo_element().copied() {
                        Some(PseudoElement::Selection) => {
                            self.highlights = true;
                            is_highlight = true;
                        }
                        Some(PseudoElement::Highlight(name)) => {
                            if !self.custom_highlights.contains(&name) {
                                self.custom_highlights.push(name);
                            }
                            is_highlight = true;
                        }
                        _ => {}
                    }
                }
                if is_highlight {
                    for declaration in &rule.declarations {
                        if declaration.name.starts_with("--") {
                            self.highlight_refs.add(&declaration.name);
                        }
                        self.highlight_refs
                            .scan(&declaration.value, &HashMap::default());
                    }
                }
                self.first_letter |= rule.selectors.iter().any(|selector| {
                    selector.pseudo_element().copied() == Some(PseudoElement::FirstLetter)
                });
                self.first_line |= rule.selectors.iter().any(|selector| {
                    selector.pseudo_element().copied() == Some(PseudoElement::FirstLine)
                });
                self.columns |= rule.selectors.iter().any(|selector| {
                    selector.pseudo_element().copied() == Some(PseudoElement::Column)
                });
                let index = self.active.len();
                self.active.push((e, r));
                self.revalidate.push(rule.revalidate);
                let mut content = 0;
                if rule
                    .declarations
                    .iter()
                    .any(|declaration| declaration.name == "content")
                {
                    for pseudo in Pseudo::ALL {
                        let wanted = Some(crate::select::PseudoElement::of(pseudo).family());
                        if rule.selectors.iter().any(|selector| {
                            selector.pseudo_element().map(|pseudo| pseudo.family()) == wanted
                        }) {
                            content |= 1 << pseudo as u16;
                        }
                    }
                }
                self.content.push(content);
                self.any_content |= content;
                self.revalidating |= rule.revalidate;
                let mut flags = 0;
                for selector in &rule.selectors {
                    flags |= shadow_flags(selector);
                }
                if let Some(scope) = entry.scope {
                    self.scoped.entry(scope).or_default().push((index, flags));
                    continue;
                }
                if flags & SHADOW_PART != 0 {
                    self.parts.push(index);
                }
                if rule.keys.iter().all(|key| !matches!(key, Key::None)) {
                    let mut buckets: Vec<(u8, &str)> = Vec::new();
                    let mut states = 0;
                    for key in &rule.keys {
                        match key {
                            Key::Class(class) => buckets.push((0, class)),
                            Key::Tag(names) => {
                                buckets.extend(names.iter().map(|name| (1, name.as_str())));
                            }
                            Key::Attribute(name) => buckets.push((2, name)),
                            Key::State(flag) => states |= flag,
                            Key::None => {}
                        }
                    }
                    buckets.sort_unstable();
                    buckets.dedup();
                    for (kind, name) in buckets {
                        let bucket = match kind {
                            0 => &mut self.by_class,
                            1 => &mut self.by_tag,
                            _ => &mut self.by_attribute,
                        };
                        bucket.entry(name.to_owned()).or_default().push(index);
                    }
                    if states != 0 {
                        self.by_state.push((states, index));
                    }
                } else {
                    let selectors = || rule.selectors.iter();
                    if selectors().any(|selector| selector.pseudo_element().is_none()) {
                        self.unkeyed.push(index);
                    }
                    if selectors().any(|selector| selector.pseudo_element().is_some()) {
                        self.unkeyed_pseudo.push(index);
                    }
                }
                for pseudo in Pseudo::ALL {
                    if content & 1 << pseudo as u16 != 0 {
                        self.content_rules[pseudo as usize].push((e, r));
                    }
                }
            }
        }
    }

    pub fn has_columns(&self) -> bool {
        self.columns
    }

    pub fn may_have(&self, pseudo: Pseudo) -> bool {
        !self.content_rules[pseudo as usize].is_empty()
    }

    pub fn may_generate(
        &self,
        tree: &crate::tree::Tree,
        id: NodeId,
        pseudo: Pseudo,
        virt: Option<crate::select::Virtual>,
    ) -> bool {
        let bit = 1 << pseudo as u16;
        if self.any_content & bit == 0 {
            return false;
        }
        let element = match virt {
            Some(virt) => El::generated(tree, id, virt),
            None => El::new(tree, id),
        };
        let wanted = crate::select::PseudoElement::of(pseudo);
        let is_wanted = |candidate: &crate::select::PseudoElement| *candidate == wanted;
        let is_candidate = |selector: &selectors::parser::Selector<crate::select::Impl>| {
            let found = selector.pseudo_element().copied();
            match virt {
                Some(_) => found.map(crate::select::PseudoElement::family) == Some(wanted.family()),
                None => found == Some(wanted),
            }
        };
        let mut caches = SelectorCaches::default();
        let mut context = matching_context(
            virt.is_none(),
            tree.mode_of(id) == Mode::Quirks,
            &mut caches,
        );
        if virt.is_none() {
            context.pseudo_element_matching_fn = Some(&is_wanted);
        }
        if !tree.has_shadows() {
            return self.content_rules[pseudo as usize].iter().any(|&(e, r)| {
                let rule = self.rule(e, r);
                rule.selectors.iter().any(|selector| {
                    is_candidate(selector)
                        && scoped(
                            tree,
                            id,
                            &rule.scopes,
                            self.entries[e].sheet.owner,
                            &mut context,
                            &mut |context| matches_selector(selector, 0, None, element, context),
                        )
                        .is_some()
                })
            });
        }
        let data = tree.element(id);
        self.passes(tree, id).any(|pass| {
            let host = pass.host.map(|host| El::new(tree, host));
            self.each_candidate(pass.rules, data, true, &mut |index| {
                let (e, r) = self.active[index];
                let rule = self.rule(e, r);
                self.content[index] & bit != 0
                    && rule.selectors.iter().any(|selector| {
                        is_candidate(selector)
                            && context.with_shadow_host(host, |context| {
                                context.with_featureless(pass.featureless, |context| {
                                    scoped(
                                        tree,
                                        id,
                                        &rule.scopes,
                                        self.entries[e].sheet.owner,
                                        context,
                                        &mut |context| {
                                            matches_selector(selector, 0, None, element, context)
                                        },
                                    )
                                    .is_some()
                                })
                            })
                    })
            })
        })
    }

    fn rule(&self, e: usize, r: usize) -> &Rule {
        &self.entries[e].sheet.rules[r]
    }

    pub fn compute(
        &self,
        lookup: &Lookup,
        id: NodeId,
        parent: &ComputedStyle,
        initial: &ComputedStyle,
        env: &Env,
        pseudo: Option<&PseudoElement>,
    ) -> (ComputedStyle, Vec<String>) {
        self.compute_with(
            lookup,
            id,
            parent,
            initial,
            env,
            pseudo,
            false,
            true,
            &HashMap::default(),
        )
        .expect("computed")
    }

    pub fn compute_unshared(
        &self,
        lookup: &Lookup,
        id: NodeId,
        parent: &ComputedStyle,
        initial: &ComputedStyle,
        env: &Env,
    ) -> ComputedStyle {
        self.compute_with(
            lookup,
            id,
            parent,
            initial,
            env,
            None,
            false,
            false,
            &HashMap::default(),
        )
        .expect("computed")
        .0
    }

    pub fn compute_animated(
        &self,
        lookup: &Lookup,
        id: NodeId,
        parent: &ComputedStyle,
        initial: &ComputedStyle,
        env: &Env,
        overrides: &HashMap<String, String>,
    ) -> ComputedStyle {
        self.compute_with(
            lookup, id, parent, initial, env, None, false, true, overrides,
        )
        .expect("computed")
        .0
    }

    pub fn registered(&self) -> &HashMap<String, Registration> {
        &self.registered
    }

    pub fn compute_starting(
        &self,
        lookup: &Lookup,
        id: NodeId,
        parent: &ComputedStyle,
        initial: &ComputedStyle,
        env: &Env,
    ) -> Option<ComputedStyle> {
        if !self.starting {
            return None;
        }
        self.compute_with(
            lookup,
            id,
            parent,
            initial,
            env,
            None,
            true,
            true,
            &HashMap::default(),
        )
        .map(|(style, _)| style)
    }

    #[allow(clippy::too_many_arguments)]
    fn compute_with(
        &self,
        lookup: &Lookup,
        id: NodeId,
        parent: &ComputedStyle,
        initial: &ComputedStyle,
        env: &Env,
        pseudo: Option<&PseudoElement>,
        starting: bool,
        shared: bool,
        overrides: &HashMap<String, String>,
    ) -> Option<(ComputedStyle, Vec<String>)> {
        let tree = lookup.tree;
        let hints = if pseudo.is_none() {
            hints_of(tree, id)
        } else {
            Vec::new()
        };
        let sibling_parent = tree.node(id).parent.filter(|_| {
            shared
                && pseudo.is_none()
                && !starting
                && overrides.is_empty()
                && hints.is_empty()
                && parent.display != Display::Contents
                && id != crate::tree::HTML
                && tree
                    .element(id)
                    .is_some_and(|element| shareable(tree, id, element))
        });
        if let Some(sibling_parent) = sibling_parent
            && let Some(result) = self.shared_sibling(lookup, id, sibling_parent, env)
        {
            return Some(result);
        }
        let mut matched: Vec<Matched> = Vec::new();
        let started = tree.element(id).is_some()
            && self.collect(lookup, id, pseudo.copied(), None, starting, &mut matched);
        if starting && !started {
            return None;
        }
        let context = tree.scope_depth(tree.scope_of(id));
        for (d, declaration) in hints.iter().enumerate() {
            matched.push(Matched {
                declaration,
                origin: Origin::Author,
                context,
                rank: &HINT_RANK,
                specificity: 0,
                proximity: u32::MAX,
                order: (0, 0, d),
            });
        }
        let inline = tree
            .element(id)
            .filter(|el| pseudo.is_none() && !el.style_attr.is_empty())
            .map(|el| css::parse_style_attribute(&el.style_attr))
            .unwrap_or_default();
        for (d, declaration) in inline.iter().enumerate() {
            matched.push(Matched {
                declaration,
                origin: Origin::Author,
                context,
                rank: &INLINE_RANK,
                specificity: u32::MAX,
                proximity: u32::MAX,
                order: (usize::MAX, 0, d),
            });
        }
        matched.retain(|m| m.origin == Origin::Agent || m.declaration.name != "overlay");
        if pseudo.is_some()
            || starting
            || !overrides.is_empty()
            || !hints.is_empty()
            || !inline.is_empty()
            || parent.display == Display::Contents
        {
            return Some(self.resolve(
                lookup,
                id,
                pseudo.map(|_| parent.display),
                matched,
                parent,
                initial,
                env,
                overrides,
            ));
        }
        matched.sort_by(compare);
        let key = Shared {
            declarations: matched
                .iter()
                .map(|m| (std::ptr::from_ref(m.declaration) as usize, m.context))
                .collect(),
            is_root: id == crate::tree::HTML,
            kind: element_kind(tree, id),
            language: tree
                .element(id)
                .and_then(|element| element.attr("lang"))
                .map(Box::from),
            env: *env,
            rem: lookup.rem,
            rlh: lookup.rlh,
            query: if self.dependencies().containers {
                lookup.query_units(id)
            } else {
                [env.width, env.height]
            },
        };
        let parent_id = tree.node(id).parent.filter(|_| !key.is_root);
        let is_parent = |candidate: Option<NodeId>| {
            let style = match candidate {
                Some(candidate) => lookup.styles.get(candidate).and_then(Option::as_deref),
                None => Some(initial),
            };
            style.is_some_and(|style| std::ptr::eq(style, parent) || style == parent)
        };
        let mut shared = self.shared.borrow_mut();
        let entries = shared.entry(key.hash()).or_default();
        let result = match entries
            .iter()
            .find(|entry| entry.key == key && is_parent(entry.parent))
        {
            Some(entry) => entry.result.clone(),
            None => {
                let result = Rc::new(
                    self.resolve(lookup, id, None, matched, parent, initial, env, overrides),
                );
                entries.push(SharedEntry {
                    key,
                    parent: parent_id,
                    result: result.clone(),
                });
                result
            }
        };
        drop(shared);
        if let Some(sibling_parent) = sibling_parent {
            self.remember_sibling(lookup, id, sibling_parent, env, result.clone());
        }
        Some(Rc::unwrap_or_clone(result))
    }

    pub fn set_page_scheme<'a>(&mut self, contents: impl IntoIterator<Item = &'a str>) -> bool {
        let scheme = contents
            .into_iter()
            .find_map(color_scheme)
            .map_or(0, |(scheme, _)| scheme);
        std::mem::replace(&mut self.page_scheme, scheme) != scheme
    }

    pub fn begin_restyle(&self) {
        self.shared.borrow_mut().clear();
        self.siblings.borrow_mut().clear();
    }

    fn revalidation(&self, lookup: &Lookup, id: NodeId) -> Vec<Option<u32>> {
        let mut results = Vec::new();
        if !self.revalidating {
            return results;
        }
        let tree = lookup.tree;
        let element = El::new(tree, id);
        let mut caches = SelectorCaches::default();
        let quirks = tree.mode_of(id) == Mode::Quirks;
        let mut context = matching_context(false, quirks, &mut caches);
        let data = tree.element(id);
        for pass in self.passes(tree, id) {
            let host = pass.host.map(|host| El::new(tree, host));
            self.each_candidate(pass.rules, data, false, &mut |index| {
                if !self.revalidate[index] {
                    return false;
                }
                let (e, r) = self.active[index];
                let rule = self.rule(e, r);
                for selector in &rule.selectors {
                    if selector.pseudo_element().is_some() {
                        continue;
                    }
                    results.push(context.with_shadow_host(host, |context| {
                        context.with_featureless(pass.featureless, |context| {
                            scoped(
                                tree,
                                id,
                                &rule.scopes,
                                self.entries[e].sheet.owner,
                                context,
                                &mut |context| {
                                    matches_selector(selector, 0, None, element, context)
                                },
                            )
                        })
                    }));
                }
                false
            });
        }
        results
    }

    fn shared_sibling(
        &self,
        lookup: &Lookup,
        id: NodeId,
        parent: NodeId,
        env: &Env,
    ) -> Option<(ComputedStyle, Vec<String>)> {
        let tree = lookup.tree;
        let element = tree.element(id)?;
        let siblings = self.siblings.borrow();
        let candidates = siblings.get(&parent)?;
        let mut revalidation = None;
        for sibling in candidates {
            if sibling.env != *env
                || sibling.rem != lookup.rem
                || sibling.rlh != lookup.rlh
                || !tree
                    .element(sibling.element)
                    .is_some_and(|other| same_element(element, other))
            {
                continue;
            }
            let own = revalidation.get_or_insert_with(|| self.revalidation(lookup, id));
            if own
                == sibling
                    .revalidation
                    .get_or_init(|| self.revalidation(lookup, sibling.element))
            {
                return Some((*sibling.result).clone());
            }
        }
        None
    }

    fn remember_sibling(
        &self,
        lookup: &Lookup,
        id: NodeId,
        parent: NodeId,
        env: &Env,
        result: Computed,
    ) {
        let mut siblings = self.siblings.borrow_mut();
        let candidates = siblings.entry(parent).or_default();
        if candidates.len() >= SIBLING_CANDIDATES {
            candidates.remove(0);
        }
        candidates.push(Sibling {
            element: id,
            env: *env,
            rem: lookup.rem,
            rlh: lookup.rlh,
            revalidation: std::cell::OnceCell::new(),
            result,
        });
    }

    pub fn has_first_letter(&self) -> bool {
        self.first_letter
    }

    pub fn has_first_line(&self) -> bool {
        self.first_line
    }

    pub fn has_highlights(&self) -> bool {
        self.highlights
    }

    pub fn custom_highlight_names(&self) -> &[u32] {
        &self.custom_highlights
    }

    pub fn highlight_refs(&self) -> VarRefs {
        self.highlight_refs
    }

    pub fn highlight(
        &self,
        lookup: &Lookup,
        id: NodeId,
        style: &ComputedStyle,
        initial: &ComputedStyle,
        env: &Env,
        pseudo: PseudoElement,
    ) -> Option<[Option<Rgba>; 2]> {
        let mut matched: Vec<Matched> = Vec::new();
        self.collect(lookup, id, Some(pseudo), None, false, &mut matched);
        if matched.is_empty() {
            return None;
        }
        let declares = |names: &[&str]| {
            matched
                .iter()
                .any(|m| names.contains(&m.declaration.name.as_str()))
        };
        let color = declares(&["color"]);
        let background = declares(&["background-color", "background"]);
        let (resolved, _) = self.resolve(
            lookup,
            id,
            Some(style.display),
            matched,
            style,
            initial,
            env,
            &HashMap::default(),
        );
        Some([
            color.then_some(resolved.color),
            background.then(|| resolved.background_color.resolve(resolved.color)),
        ])
    }

    pub fn declared(&self, lookup: &Lookup, id: NodeId) -> Vec<(bool, &Declaration)> {
        let mut matched: Vec<Matched> = Vec::new();
        self.collect(lookup, id, None, None, false, &mut matched);
        matched.sort_by(|a, b| {
            a.origin
                .cmp(&b.origin)
                .then_with(|| b.context.cmp(&a.context))
                .then_with(|| a.rank.cmp(b.rank))
                .then(a.specificity.cmp(&b.specificity))
                .then(b.proximity.cmp(&a.proximity))
                .then(a.order.cmp(&b.order))
        });
        matched
            .into_iter()
            .map(|m| (m.origin == Origin::Agent, m.declaration))
            .collect()
    }

    pub fn compute_pseudo(
        &self,
        lookup: &Lookup,
        id: NodeId,
        pseudo: PseudoElement,
        parent: &ComputedStyle,
        initial: &ComputedStyle,
        env: &Env,
    ) -> Option<ComputedStyle> {
        let mut matched: Vec<Matched> = Vec::new();
        self.collect(lookup, id, Some(pseudo), None, false, &mut matched);
        if matched.is_empty() && !matches!(pseudo, PseudoElement::Marker | PseudoElement::Backdrop)
        {
            return None;
        }
        self.first_line_only.set(pseudo == PseudoElement::FirstLine);
        self.first_letter_only
            .set(pseudo == PseudoElement::FirstLetter);
        self.backdrop_only.set(pseudo == PseudoElement::Backdrop);
        let (style, _) = self.resolve(
            lookup,
            id,
            Some(parent.display),
            matched,
            parent,
            initial,
            env,
            &HashMap::default(),
        );
        self.first_line_only.set(false);
        self.first_letter_only.set(false);
        self.backdrop_only.set(false);
        Some(style)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn compute_virtual(
        &self,
        lookup: &Lookup,
        id: NodeId,
        pseudo: PseudoElement,
        virt: crate::select::Virtual,
        parent: &ComputedStyle,
        initial: &ComputedStyle,
        env: &Env,
    ) -> Option<ComputedStyle> {
        self.compute_virtual_with(
            lookup,
            id,
            pseudo,
            virt,
            parent,
            initial,
            env,
            &HashMap::default(),
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn compute_virtual_with(
        &self,
        lookup: &Lookup,
        id: NodeId,
        pseudo: PseudoElement,
        virt: crate::select::Virtual,
        parent: &ComputedStyle,
        initial: &ComputedStyle,
        env: &Env,
        overrides: &HashMap<String, String>,
    ) -> Option<ComputedStyle> {
        let mut matched: Vec<Matched> = Vec::new();
        self.collect(lookup, id, Some(pseudo), Some(virt), false, &mut matched);
        if matched.is_empty() {
            return None;
        }
        let container = match virt.kind {
            crate::select::Generated::Group => Display::Flex,
            crate::select::Generated::Button(_) => {
                let outer = lookup
                    .tree
                    .node(id)
                    .parent
                    .and_then(|outer| lookup.styles.get(outer).and_then(Option::as_deref));
                outer.map_or(Display::Block, |outer| {
                    box_parent_display(lookup, id, outer)
                })
            }
            _ => parent.display,
        };
        let (style, _) = self.resolve(
            lookup,
            id,
            Some(container),
            matched,
            parent,
            initial,
            env,
            overrides,
        );
        Some(style)
    }

    fn passes(&self, tree: &crate::tree::Tree, id: NodeId) -> impl Iterator<Item = Pass> {
        let scope = tree.scope_of(id);
        let depth = tree.scope_depth(scope);
        let host = scope
            .filter(|&root| !tree.is_frame_root(root))
            .and_then(|root| tree.host_of(root));
        let base = match scope {
            None => Pass {
                rules: Rules::Document,
                host: None,
                featureless: false,
                depth,
            },
            Some(_) => Pass {
                rules: Rules::Agent,
                host,
                featureless: false,
                depth,
            },
        };
        let mut passes = Vec::new();
        if !tree.has_shadows() {
            return std::iter::once(base).chain(passes);
        }
        if let Some(root) = scope {
            passes.push(Pass {
                rules: Rules::Scoped(root, 0),
                host,
                featureless: false,
                depth,
            });
        }
        if let Some(root) = tree
            .element(id)
            .and_then(|element| element.shadow)
            .filter(|&root| !tree.is_frame_root(root))
        {
            passes.push(Pass {
                rules: Rules::Scoped(root, SHADOW_HOST),
                host: Some(id),
                featureless: true,
                depth: depth + 1,
            });
        }
        let mut slot = tree.node(id).slot;
        while let Some(current) = slot {
            if let Some(root) = tree.containing_root(current) {
                passes.push(Pass {
                    rules: Rules::Scoped(root, SHADOW_SLOTTED),
                    host: tree.host_of(root),
                    featureless: false,
                    depth: tree.scope_depth(Some(root)),
                });
            }
            slot = tree.node(current).slot;
        }
        let mut inner = scope;
        while let Some(root) = inner.filter(|&root| !tree.is_frame_root(root)) {
            let Some(owner) = tree.host_of(root) else {
                break;
            };
            let outer = tree.containing_root(owner);
            passes.push(Pass {
                rules: match outer {
                    Some(outer) => Rules::Scoped(outer, SHADOW_PART),
                    None => Rules::Parts,
                },
                host: outer.and_then(|outer| tree.host_of(outer)),
                featureless: false,
                depth: tree.scope_depth(outer),
            });
            inner = outer;
        }
        std::iter::once(base).chain(passes)
    }

    fn each_candidate(
        &self,
        rules: Rules,
        element: Option<&crate::tree::Element>,
        pseudo: bool,
        f: &mut impl FnMut(usize) -> bool,
    ) -> bool {
        match rules {
            Rules::Scoped(root, flag) => self.scoped.get(&root).is_some_and(|list| {
                list.iter()
                    .filter(|(_, flags)| flag == 0 || flags & flag != 0)
                    .any(|&(index, _)| f(index))
            }),
            Rules::Parts => self.parts.iter().any(|&index| f(index)),
            Rules::Document | Rules::Agent => {
                let mut keyed: Vec<usize> = Vec::new();
                if let Some(element) = element {
                    if let Some(indices) = self.by_tag.get(element.tag.as_str()) {
                        keyed.extend_from_slice(indices);
                    }
                    for class in &element.classes {
                        if let Some(indices) = self.by_class.get(class) {
                            keyed.extend_from_slice(indices);
                        }
                    }
                    if !self.by_attribute.is_empty() {
                        for (name, _) in &element.attrs {
                            let indices = if name.bytes().any(|byte| byte.is_ascii_uppercase()) {
                                self.by_attribute.get(&name.to_ascii_lowercase())
                            } else {
                                self.by_attribute.get(name)
                            };
                            if let Some(indices) = indices {
                                keyed.extend_from_slice(indices);
                            }
                        }
                    }
                    for &(flag, index) in &self.by_state {
                        if element.state.has(flag) {
                            keyed.push(index);
                        }
                    }
                }
                keyed.sort_unstable();
                keyed.dedup();
                let unkeyed = if pseudo {
                    &self.unkeyed_pseudo
                } else {
                    &self.unkeyed
                };
                let agent = matches!(rules, Rules::Agent);
                unkeyed.iter().chain(&keyed).any(|&index| {
                    (!agent || self.entries[self.active[index].0].origin == Origin::Agent)
                        && f(index)
                })
            }
        }
    }

    fn collect<'s>(
        &'s self,
        lookup: &Lookup,
        id: NodeId,
        wanted: Option<PseudoElement>,
        virt: Option<crate::select::Virtual>,
        starting: bool,
        matched: &mut Vec<Matched<'s>>,
    ) -> bool {
        let mut started = false;
        let tree = lookup.tree;
        let element = match virt {
            Some(virt) => El::generated(tree, id, virt),
            None => El::new(tree, id),
        };
        let family = wanted.map(PseudoElement::family);
        let is_wanted = |candidate: &PseudoElement| crate::select::wants(wanted, Some(*candidate));
        let mut caches = SelectorCaches::default();
        let quirks = lookup.tree.mode_of(id) == Mode::Quirks;
        let mut context = matching_context(wanted.is_some() && virt.is_none(), quirks, &mut caches);
        if wanted.is_some() && virt.is_none() {
            context.pseudo_element_matching_fn = Some(&is_wanted);
        }
        let data = tree.element(id);
        for pass in self.passes(tree, id) {
            let keyed = !pass.featureless && matches!(pass.rules, Rules::Document | Rules::Agent);
            let host = pass.host.map(|host| El::new(tree, host));
            self.each_candidate(pass.rules, data, wanted.is_some(), &mut |index| {
                let (e, r) = self.active[index];
                let rule = self.rule(e, r);
                if rule.starting && !starting {
                    return false;
                }
                let mut best: Option<u32> = None;
                let mut nearest = u32::MAX;
                for (selector, key) in rule.selectors.iter().zip(&rule.keys) {
                    let pseudo = selector.pseudo_element().copied();
                    let is_other = match virt {
                        Some(_) => pseudo.map(PseudoElement::family) != family,
                        None => !crate::select::wants(wanted, pseudo),
                    };
                    if keyed && data.is_some_and(|data| !admits(key, data)) || is_other {
                        continue;
                    }
                    let found = context.with_shadow_host(host, |context| {
                        context.with_featureless(pass.featureless, |context| {
                            scoped(
                                tree,
                                id,
                                &rule.scopes,
                                self.entries[e].sheet.owner,
                                context,
                                &mut |context| {
                                    matches_selector(selector, 0, None, element, context)
                                },
                            )
                        })
                    });
                    if let Some(proximity) = found {
                        best = best.max(Some(selector.specificity()));
                        nearest = nearest.min(proximity);
                    }
                }
                if let Some(specificity) = best
                    && rule
                        .containers
                        .iter()
                        .all(|queries| lookup.matches(id, queries))
                {
                    started |= rule.starting;
                    let entry = &self.entries[e];
                    for (d, declaration) in rule.declarations.iter().enumerate() {
                        matched.push(Matched {
                            declaration,
                            origin: entry.origin,
                            context: pass.depth,
                            rank: &entry.ranks[r],
                            specificity,
                            proximity: nearest,
                            order: (e, r, d),
                        });
                    }
                }
                false
            });
        }
        started
    }

    fn custom_properties(
        &self,
        matched: &[Matched],
        parent: &ComputedStyle,
        animated: &HashMap<String, String>,
    ) -> Rc<Vars> {
        let mut overrides: Vec<(&str, Option<String>)> = Vec::new();
        for (name, registration) in &self.registered {
            let current = parent.vars.get(name);
            if !registration.inherits {
                if current != registration.initial.as_ref() {
                    overrides.push((name, registration.initial.clone()));
                }
            } else if current.is_none()
                && let Some(initial) = &registration.initial
            {
                overrides.push((name, Some(initial.clone())));
            }
        }
        for m in matched
            .iter()
            .filter(|m| m.declaration.name.starts_with("--"))
        {
            let name = m.declaration.name.as_str();
            let value = match m.declaration.value.as_str() {
                "inherit" => parent.vars.get(name).cloned(),
                "initial" | "unset" => self.registered.get(name).and_then(|r| r.initial.clone()),
                value => Some(value.to_owned()),
            };
            overrides.push((name, value));
        }
        for (name, value) in animated {
            overrides.push((name, Some(value.clone())));
        }
        let is_unchanged = overrides.iter().all(|(name, value)| {
            value.as_ref().is_none_or(|value| !value.contains("var("))
                && parent.vars.get(name) == value.as_ref()
        });
        if is_unchanged {
            return parent.vars.clone();
        }
        let mut raw = (*parent.vars).clone();
        for (name, value) in &overrides {
            raw.set((*name).to_owned(), value.clone());
        }
        let substituted: Vec<(&str, Option<String>)> = overrides
            .iter()
            .filter(|(_, value)| value.as_ref().is_some_and(|value| value.contains("var(")))
            .map(|(name, _)| {
                (
                    *name,
                    raw.get(name).and_then(|value| substitute(value, &raw, 0)),
                )
            })
            .collect();
        for (name, value) in substituted {
            raw.set(name.to_owned(), value);
        }
        raw.settle();
        Rc::new(raw)
    }

    #[allow(clippy::too_many_arguments)]
    fn resolve(
        &self,
        lookup: &Lookup,
        id: NodeId,
        pseudo: Option<Display>,
        mut matched: Vec<Matched>,
        parent: &ComputedStyle,
        initial: &ComputedStyle,
        env: &Env,
        overrides: &HashMap<String, String>,
    ) -> (ComputedStyle, Vec<String>) {
        let is_pseudo = pseudo.is_some();
        let rem = lookup.rem;
        let is_root = id == crate::tree::HTML && !is_pseudo;
        let is_capability = !is_pseudo
            && lookup
                .tree
                .element(id)
                .is_some_and(crate::capability::is_capability);
        if is_capability {
            matched
                .retain(|m| !m.declaration.name.starts_with("--") && m.declaration.name != "all");
        }
        matched.sort_by(compare);
        let mut var_refs = VarRefs::default();
        for m in &matched {
            if m.declaration.name.starts_with("--")
                && !self.registered.contains_key(&m.declaration.name)
            {
                var_refs.add(&m.declaration.name);
            }
            var_refs.scan(&m.declaration.value, &self.registered);
        }

        let vars = self.custom_properties(&matched, parent, overrides);

        let mut rtl = (!is_pseudo)
            .then(|| crate::auto_direction(lookup.tree, id))
            .flatten()
            .unwrap_or(parent.rtl);
        for m in matched.iter().filter(|m| m.declaration.name == "direction") {
            let value = substitute(&m.declaration.value, &vars, 0).unwrap_or_default();
            match value.trim() {
                "rtl" => rtl = true,
                "ltr" | "initial" => rtl = false,
                "inherit" | "unset" | "revert" | "revert-layer" => rtl = parent.rtl,
                _ => {}
            }
        }
        let mut writing = parent.svg.writing_mode;
        for m in matched.iter().filter(|m| {
            matches!(
                m.declaration.name.as_str(),
                "writing-mode" | "-webkit-writing-mode"
            )
        }) {
            let value = substitute(&m.declaration.value, &vars, 0).unwrap_or_default();
            match value.trim() {
                "initial" => writing = 0,
                "inherit" | "unset" | "revert" | "revert-layer" => {
                    writing = parent.svg.writing_mode;
                }
                value => {
                    if let Some(mode) = crate::svg::writing_mode(&m.declaration.name, value) {
                        writing = mode;
                    }
                }
            }
        }
        let mode = crate::layout::writing::Mode::of_index(writing);
        let mut declared: Vec<(String, String)> = Vec::new();
        let mut earlier: Vec<(String, String)> = Vec::new();
        let mut important: Vec<String> = Vec::new();
        let native = lookup.tree.element(id).and_then(|element| {
            if is_pseudo {
                (element.labeled_input() == Some(crate::tree::LabeledInput::File))
                    .then_some(Native::Button)
            } else {
                Native::of(element)
            }
        });
        let mut authored: Vec<String> = Vec::new();
        let mut all: Option<String> = None;
        let quirks = env.mode == Mode::Quirks && !is_pseudo;
        let mut agent_margins = [false; 2];
        for m in matched
            .iter()
            .filter(|m| !m.declaration.name.starts_with("--"))
        {
            let substituted = || {
                substitute(&m.declaration.value, &vars, 0)
                    .map_or_else(|| "unset".to_owned(), |value| substitute_env(&value, env))
            };
            if m.declaration.name == "all" {
                declared.retain(|(name, _)| matches!(name.as_str(), "direction" | "unicode-bidi"));
                earlier.retain(|(name, _)| matches!(name.as_str(), "direction" | "unicode-bidi"));
                important.retain(|name| matches!(name.as_str(), "direction" | "unicode-bidi"));
                all = Some(substituted().trim().to_owned());
                continue;
            }
            let name = alias(&m.declaration.name).unwrap_or(&m.declaration.name);
            let relative = is_flow_relative(name);
            let longhands = match m.declaration.longhands() {
                Some(longhands) => std::borrow::Cow::Borrowed(longhands.as_slice()),
                None => {
                    let longhands = valid_longhands(name, substituted().trim());
                    std::borrow::Cow::Owned(if longhands.is_empty() {
                        expand(name, "unset")
                    } else {
                        longhands
                    })
                }
            };
            for (longhand, v) in longhands.iter().cloned() {
                if is_capability && !crate::capability::allows(&longhand) {
                    continue;
                }
                if self.first_line_only.get() && !FIRST_LINE.contains(&longhand.as_str()) {
                    continue;
                }
                if self.first_letter_only.get()
                    && !longhand.starts_with("--")
                    && !FIRST_LETTER.contains(&longhand.as_str())
                {
                    continue;
                }
                let longhand = if relative {
                    orient(&longhand, mode, rtl)
                } else {
                    longhand
                };
                if m.declaration.important && !important.contains(&longhand) {
                    important.push(longhand.clone());
                }
                if native.is_some() && m.origin != Origin::Agent {
                    authored.push(longhand.clone());
                }
                let v = if quirks && m.origin != Origin::Agent {
                    quirky_value(&longhand, v)
                } else {
                    v
                };
                match longhand.as_str() {
                    "margin-top" => agent_margins[0] = m.origin == Origin::Agent,
                    "margin-bottom" => agent_margins[1] = m.origin == Origin::Agent,
                    _ => {}
                }
                if let Some(slot) = declared.iter_mut().find(|(k, _)| *k == longhand) {
                    if m.declaration.value.contains("var(") {
                        earlier.retain(|(name, _)| *name != longhand);
                    } else {
                        earlier.push((longhand.clone(), std::mem::replace(&mut slot.1, v)));
                        continue;
                    }
                    slot.1 = v;
                } else {
                    declared.push((longhand, v));
                }
            }
        }

        let author_box = matched.iter().any(|m| {
            let name = alias(&m.declaration.name).unwrap_or(&m.declaration.name);
            m.origin == Origin::Author
                && (name.starts_with("background")
                    && !matches!(name, "background-repeat" | "background-blend-mode")
                    || name.starts_with("border")
                        && !matches!(name, "border-collapse" | "border-spacing"))
        });
        let has_look = !declared
            .iter()
            .any(|(name, value)| name == "appearance" && value == "none");
        match native {
            Some(Native::Temporal) if !has_look => {
                bare_control(&mut declared, &authored, &BARE_CHOOSER, env.profile);
            }
            Some(Native::Button | Native::Submit) if !has_look || author_box => {
                bare_control(&mut declared, &authored, &BARE_BUTTON, env.profile);
            }
            Some(Native::Field | Native::Search) if !has_look || author_box => {
                bare_control(&mut declared, &authored, &BARE_FIELD, env.profile);
            }
            Some(Native::Area) if !has_look || author_box => {
                bare_control(&mut declared, &authored, &BARE_AREA, env.profile);
            }
            Some(Native::Select) if !has_look => {
                bare_control(&mut declared, &authored, &BARE_SELECT, env.profile);
            }
            _ => {}
        }
        let mut style = match all.as_deref() {
            Some("initial") => ComputedStyle::inheriting(initial, initial),
            Some("inherit") => ComputedStyle::inheriting(parent, parent),
            _ => ComputedStyle::inheriting(parent, initial),
        };
        style.vars = vars;
        style.var_refs = var_refs;
        let tag = lookup
            .tree
            .element(id)
            .filter(|_| quirks)
            .map(|element| element.tag.as_ref());
        if tag == Some("table")
            && let Some(body) = std::iter::successors(lookup.tree.node(id).parent, |&node| {
                lookup.tree.node(node).parent
            })
            .find(|&node| {
                lookup
                    .tree
                    .element(node)
                    .is_some_and(|element| &*element.tag == "body")
            })
            .and_then(|body| lookup.styles.get(body)?.as_deref())
        {
            style.color = body.color;
        }
        if let Some(tag) = tag {
            style.quirky_margins = [
                agent_margins[0] && QUIRKY_START.contains(&tag),
                agent_margins[1] && QUIRKY_END.contains(&tag),
            ];
        }
        let language = (!is_pseudo)
            .then(|| {
                lookup
                    .tree
                    .element(id)
                    .and_then(|element| element.attr("lang"))
            })
            .flatten()
            .map_or_else(|| parent.language.clone(), Rc::from);
        if style.language != language {
            style.language = language;
            style.settle_font();
        }
        style.declares_independent = if all.is_some() {
            Independent::POINTER_EVENTS | Independent::VISIBILITY
        } else {
            let mut bits = 0;
            for (name, value) in &declared {
                if matches!(
                    value.as_str(),
                    "inherit" | "unset" | "revert" | "revert-layer"
                ) {
                    continue;
                }
                match name.as_str() {
                    "pointer-events" => bits |= Independent::POINTER_EVENTS,
                    "visibility" => bits |= Independent::VISIBILITY,
                    _ => {}
                }
            }
            bits
        };
        style.explicit_inherit = declared.iter().any(|(name, value)| {
            value == "inherit"
                && !INHERITED.contains(&name.as_str())
                && !svg::INHERITED.contains(&name.as_str())
                && !typography::INHERITED.contains(&name.as_str())
                && !variant::LONGHANDS.contains(&name.as_str())
                && !generated::INHERITED.contains(&name.as_str())
        });
        style.author_box = author_box;
        let [cqw, cqh] = if self.dependencies().containers
            || lookup
                .tree
                .element(id)
                .is_some_and(|element| uses_query_units(&element.style_attr))
        {
            lookup.query_units(id)
        } else {
            [env.width, env.height]
        };
        let uses_lines = declared.iter().any(|(_, value)| {
            value
                .as_bytes()
                .windows(2)
                .any(|pair| pair.eq_ignore_ascii_case(b"lh"))
        });
        let uses_font = declared.iter().any(|(_, value)| uses_font_units(value));
        if uses_lines {
            self.font_units.set(true);
        }
        let [ex, ch] = if uses_font {
            self.font_units(parent, lookup.measurer)
        } else {
            [parent.font_size * 0.5; 2]
        };
        let mut units = Units {
            zoom: 1.0,
            medium: env.medium(),
            em: parent.font_size,
            rem,
            vw: env.width,
            vh: env.height,
            cqw,
            cqh,
            lh: if uses_lines {
                line_unit(parent, lookup.measurer)
            } else {
                parent.font_size
            },
            rlh: lookup.rlh,
            ex,
            ch,
        };
        let apply = |style: &mut ComputedStyle, name: &str, value: &str, units: &Units| {
            let fallbacks = earlier
                .iter()
                .rev()
                .filter(|(earlier, _)| earlier == name)
                .map(|(_, value)| value.as_str());
            for value in std::iter::once(value).chain(fallbacks) {
                match value {
                    "inherit" => style.copy(name, parent),
                    "initial" => style.copy(name, initial),
                    "unset" | "revert" | "revert-layer" => {
                        if INHERITED.contains(&name)
                            || svg::INHERITED.contains(&name)
                            || typography::INHERITED.contains(&name)
                            || variant::LONGHANDS.contains(&name)
                            || generated::INHERITED.contains(&name)
                        {
                            style.copy(name, parent);
                        } else {
                            style.copy(name, initial);
                        }
                    }
                    _ => {
                        if !style.set(name, value, parent, units) {
                            continue;
                        }
                    }
                }
                return;
            }
        };
        if let Some((_, value)) = declared.iter().find(|(k, _)| k == "zoom") {
            apply(&mut style, "zoom", value, &units);
        }
        style.effective_zoom = parent.effective_zoom * style.zoom;
        let ratio = style.effective_zoom / parent.effective_zoom;
        let root_zoom = if is_root {
            1.0
        } else {
            lookup
                .styles
                .get(crate::tree::HTML)
                .and_then(Option::as_ref)
                .map_or(1.0, |root| root.effective_zoom)
        };
        if style.effective_zoom != 1.0 || ratio != 1.0 || root_zoom != 1.0 {
            style.rezoom(ratio);
            units.zoom = style.effective_zoom;
            units.medium *= style.effective_zoom;
            units.em *= ratio;
            units.lh *= ratio;
            units.ex *= ratio;
            units.ch *= ratio;
            units.rem *= style.effective_zoom / root_zoom;
            units.rlh *= style.effective_zoom / root_zoom;
        }
        let declares_scheme = declared.iter().find(|(k, _)| k == "color-scheme");
        if let Some((_, value)) = declares_scheme {
            apply(&mut style, "color-scheme", value, &units);
        }
        if declares_scheme.is_some() || is_root {
            let scheme = if style.color_scheme == 0 {
                self.page_scheme
            } else {
                style.color_scheme
            };
            style.dark = scheme & 2 != 0 && (env.dark || scheme & 1 == 0);
        }
        if is_root && style.dark {
            style.color = values::system_color("canvastext", true).unwrap_or(style.color);
        }
        if let Some((_, value)) = declared.iter().find(|(k, _)| k == "math-depth") {
            apply(&mut style, "math-depth", value, &units);
        }
        if let Some((_, value)) = declared.iter().find(|(k, _)| k == "font-family") {
            apply(&mut style, "font-family", value, &units);
        }
        if let Some((_, value)) = declared.iter().find(|(k, _)| k == "font-size") {
            apply(&mut style, "font-size", value, &units);
        }
        if let Some((index, scale)) = style.font_keyword {
            style.font_size = keyword_font_size(index, &style.font_family, units.medium) * scale;
        }
        units.em = style.font_size;
        if is_root {
            units.rem = style.font_size;
        }
        for (name, value) in &declared {
            if name.starts_with("font-") && !matches!(name.as_str(), "font-size" | "font-family") {
                apply(&mut style, name, value, &units);
            }
        }
        [units.ex, units.ch] = if uses_font {
            self.font_units(&style, lookup.measurer)
        } else {
            [style.font_size * 0.5; 2]
        };
        if let Some((_, value)) = declared.iter().find(|(k, _)| k == "line-height") {
            apply(&mut style, "line-height", value, &units);
        }
        if uses_lines {
            units.lh = line_unit(&style, lookup.measurer);
            if is_root {
                units.rlh = units.lh;
            }
        }
        if let Some((_, value)) = declared.iter().find(|(k, _)| k == "color") {
            apply(&mut style, "color", value, &units);
        }
        for (name, value) in &declared {
            if !name.starts_with("font-")
                && !matches!(
                    name.as_str(),
                    "line-height" | "color" | "color-scheme" | "math-depth" | "zoom"
                )
            {
                if svg::is_longhand(name) {
                    apply(&mut style, name, value, &Units { zoom: 1.0, ..units });
                } else {
                    apply(&mut style, name, value, &units);
                }
            }
        }
        style.rtl = rtl;
        if env.profile == Profile::Ios && style.appearance {
            match native {
                Some(Native::Button | Native::Submit) if !author_box => {
                    drop_shadows(&mut style);
                    size_native_button(&mut style, mode.vertical());
                    if native == Some(Native::Submit)
                        && !authored.iter().any(|name| name == "color")
                    {
                        let color = crate::theme::submit_text(&style, lookup.tree.is_disabled(id));
                        Rc::make_mut(&mut style.text).fill_color = ColorValue::Rgba(color);
                    }
                }
                Some(Native::Switch) => {
                    drop_shadows(&mut style);
                    size_native_switch(&mut style, mode.vertical());
                }
                Some(
                    Native::Field | Native::Area | Native::Search | Native::Range | Native::Color,
                ) if !author_box => drop_shadows(&mut style),
                Some(Native::Select) => {
                    let own = authored.iter().any(|name| name.ends_with("-radius"));
                    drop_shadows(&mut style);
                    size_native_select(&mut style, mode.vertical(), own);
                }
                Some(Native::Toggle) => {
                    drop_shadows(&mut style);
                    keep_size(&mut style);
                }
                _ => {}
            }
        }
        if style
            .anchoring
            .fallbacks
            .iter()
            .any(|fallback| matches!(fallback, anchored::Fallback::Rule(Some(_), _)))
        {
            let tries = style
                .anchoring
                .fallbacks
                .iter()
                .map(|fallback| {
                    let anchored::Fallback::Rule(Some(name), _) = fallback else {
                        return None;
                    };
                    let declarations = self.position_try(lookup.tree, id, name)?;
                    let mut tried = style.clone();
                    for (name, value) in declarations.iter() {
                        let Some(value) = substitute(value, &style.vars, 0) else {
                            continue;
                        };
                        let relative = is_flow_relative(name);
                        for (longhand, value) in expand(name, &value) {
                            if !TRY_PROPERTIES.contains(&longhand.as_str()) {
                                continue;
                            }
                            let longhand = if relative {
                                orient(&longhand, mode, rtl)
                            } else {
                                longhand
                            };
                            apply(&mut tried, &longhand, &value, &units);
                        }
                    }
                    Some(Rc::new(anchored::Placement::of(&tried)))
                })
                .collect();
            Rc::make_mut(&mut style.anchoring).tries = tries;
        }
        let family_features = style.variant.family_directives(
            &style.font_family,
            &self.feature_values,
            &self.palettes,
        );
        if *style.variant.family_features != *family_features {
            style.variant.family_features = Rc::from(family_features);
            style.settle_font();
        }
        if !self.registered.is_empty() && !Rc::ptr_eq(&style.vars, &parent.vars) {
            let mut canonical: Vec<(String, Option<String>)> = Vec::new();
            for name in style.vars.changed(&parent.vars) {
                let Some(registration) = self.registered.get(&name) else {
                    continue;
                };
                let Some(text) = style.vars.get(&name) else {
                    continue;
                };
                if !uses_font && uses_font_units(text) {
                    [units.ex, units.ch] = self.font_units(&style, lookup.measurer);
                }
                let value = registered_value(&registration.syntax, text, &units, style.color)
                    .or_else(|| registration.initial.clone());
                if value.as_ref() != Some(text) {
                    canonical.push((name, value));
                }
            }
            if !canonical.is_empty() {
                let vars = Rc::make_mut(&mut style.vars);
                for (name, value) in canonical {
                    match value {
                        Some(value) => vars.insert(name, value),
                        None => vars.remove(&name),
                    };
                }
            }
        }
        if style.vars == parent.vars {
            style.vars = parent.vars.clone();
        }
        if !is_pseudo
            && lookup
                .tree
                .element(id)
                .is_some_and(|element| element.tag == "textarea")
        {
            for axis in 0..2 {
                let overflow = if axis == 0 {
                    &mut style.overflow_x
                } else {
                    &mut style.overflow_y
                };
                if *overflow == Overflow::Visible {
                    *overflow = Overflow::Scroll;
                    style.overflow_auto[axis] = true;
                }
            }
        }
        if self.backdrop_only.get()
            && matches!(style.position, Position::Static | Position::Relative)
        {
            style.position = Position::Absolute;
        }
        let is_out_of_flow = matches!(style.position, Position::Absolute | Position::Fixed);
        if is_out_of_flow {
            style.float = Float::None;
        }
        let container = pseudo.unwrap_or_else(|| box_parent_display(lookup, id, parent));
        let blockifies = is_root
            || matches!(
                container,
                Display::Flex | Display::InlineFlex | Display::Grid | Display::InlineGrid
            )
            || is_out_of_flow
            || style.float != Float::None;
        style.inline_level = style.display.is_inline_level();
        if blockifies {
            style.display = match style.display {
                Display::Inline | Display::InlineBlock | Display::RubyText => Display::Block,
                Display::Ruby => {
                    style.ruby = true;
                    Display::Block
                }
                Display::InlineTable => Display::Table,
                display if display.is_table_part() => Display::Block,
                Display::InlineFlex => Display::Flex,
                Display::InlineGrid => Display::Grid,
                Display::WebkitInlineBox => Display::WebkitBox,
                other => other,
            };
        } else if style.display == Display::Inline
            && style.svg.writing_mode != parent.svg.writing_mode
        {
            style.display = Display::InlineBlock;
        }
        if is_out_of_flow
            || matches!(
                style.display,
                Display::InlineBlock
                    | Display::InlineFlex
                    | Display::InlineGrid
                    | Display::InlineTable
                    | Display::WebkitInlineBox
            )
        {
            style.decoration = initial.decoration;
        }
        if style.text_decoration_line != 0 {
            style.decoration_font = FontBox::of(&style, lookup.measurer);
        }
        (style, important)
    }
}

pub fn canonical_display<S: AsRef<str>>(words: &[S]) -> Option<String> {
    let words: Vec<String> = words
        .iter()
        .map(|word| word.as_ref().to_ascii_lowercase())
        .collect();
    if let [only] = words.as_slice() {
        return Some(if only == "flow" { "block" } else { only }.to_owned());
    }
    if words.len() > 3 {
        return None;
    }
    let (mut outside, mut inside, mut list_item) = (None, None, false);
    for word in &words {
        match word.as_str() {
            "block" | "inline" | "run-in" if outside.is_none() => outside = Some(word.as_str()),
            "flow" | "flow-root" | "table" | "flex" | "grid" | "ruby" | "math"
                if inside.is_none() =>
            {
                inside = Some(word.as_str());
            }
            "list-item" if !list_item => list_item = true,
            _ => return None,
        }
    }
    let outside = outside.unwrap_or(if inside == Some("ruby") {
        "inline"
    } else {
        "block"
    });
    let inside = inside.unwrap_or("flow");
    if list_item {
        let root = match inside {
            "flow" => "",
            "flow-root" => "flow-root ",
            _ => return None,
        };
        let inline = if outside == "block" {
            String::new()
        } else {
            format!("{outside} ")
        };
        return Some(format!("{inline}{root}list-item"));
    }
    Some(
        match (outside, inside) {
            ("block", "flow") => "block",
            ("inline", "flow") => "inline",
            ("block", "flow-root") => "flow-root",
            ("inline", "flow-root") => "inline-block",
            ("block", "flex") => "flex",
            ("inline", "flex") => "inline-flex",
            ("block", "grid") => "grid",
            ("inline", "grid") => "inline-grid",
            ("block", "table") => "table",
            ("inline", "table") => "inline-table",
            ("inline", "ruby") => "ruby",
            ("block", "math") => "block math",
            ("inline", "math") => "math",
            _ => return Some(format!("{outside} {inside}")),
        }
        .to_owned(),
    )
}

fn color_scheme(value: &str) -> Option<(u8, Option<Rc<str>>)> {
    let words: Vec<&str> = value.split_whitespace().collect();
    if let [only] = words.as_slice()
        && only.eq_ignore_ascii_case("normal")
    {
        return Some((0, None));
    }
    let only = words
        .iter()
        .filter(|word| word.eq_ignore_ascii_case("only"))
        .count();
    let names: Vec<&str> = words
        .iter()
        .copied()
        .filter(|word| !word.eq_ignore_ascii_case("only"))
        .collect();
    let edge = words
        .first()
        .zip(words.last())
        .is_some_and(|(first, last)| {
            first.eq_ignore_ascii_case("only") || last.eq_ignore_ascii_case("only")
        });
    if names.is_empty() || only > 1 || (only == 1 && !edge) {
        return None;
    }
    let mut scheme = 0;
    let mut out: Vec<String> = Vec::new();
    for name in names {
        let lower = name.to_ascii_lowercase();
        match lower.as_str() {
            "light" => scheme |= 1,
            "dark" => scheme |= 2,
            "normal" | "initial" | "inherit" | "unset" | "revert" | "revert-layer" | "default" => {
                return None;
            }
            _ if !is_ident(name) => return None,
            _ => {
                out.push(name.to_owned());
                continue;
            }
        }
        out.push(lower);
    }
    if only == 1 {
        out.push("only".to_owned());
    }
    Some((scheme, Some(Rc::from(out.join(" ")))))
}

fn css_string(value: &str) -> Option<Rc<str>> {
    let mut parser = cssparser::Parser::new(value);
    let text: Rc<str> = Rc::from(parser.expect_string().ok()?.as_ref());
    parser.expect_exhausted().ok()?;
    Some(text)
}
