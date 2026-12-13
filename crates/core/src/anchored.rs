use crate::style::{ComputedStyle, Spelling};
use crate::values::{AnchorFn, AnchorSide, Len};
use std::rc::Rc;
use taffy::style::AlignItems;

pub const LONGHANDS: [&str; 7] = [
    "anchor-name",
    "anchor-scope",
    "position-anchor",
    "position-area",
    "position-try-fallbacks",
    "position-try-order",
    "position-visibility",
];

pub const ANCHORS_VALID: u8 = 1;
pub const ANCHORS_VISIBLE: u8 = 2;
pub const NO_OVERFLOW: u8 = 4;

#[derive(Debug, Clone, PartialEq, Default)]
pub enum Scope {
    #[default]
    None,
    All,
    Names(Vec<String>),
}

#[derive(Debug, Clone, PartialEq, Default)]
pub enum DefaultAnchor {
    #[default]
    Normal,
    None,
    Auto,
    Name(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub enum TryOrder {
    #[default]
    Normal,
    MostWidth,
    MostHeight,
    MostBlockSize,
    MostInlineSize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tactic {
    FlipBlock,
    FlipInline,
    FlipStart,
    FlipX,
    FlipY,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Fallback {
    Rule(Option<String>, Vec<Tactic>),
    Area(Area),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Region {
    All,
    Center,
    Top,
    Bottom,
    Left,
    Right,
    XStart,
    XEnd,
    YStart,
    YEnd,
    SelfXStart,
    SelfXEnd,
    SelfYStart,
    SelfYEnd,
    InlineStart,
    InlineEnd,
    BlockStart,
    BlockEnd,
    SelfInlineStart,
    SelfInlineEnd,
    SelfBlockStart,
    SelfBlockEnd,
    Start,
    End,
    SelfStart,
    SelfEnd,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Family {
    Ambiguous,
    X,
    Y,
    Inline,
    Block,
    SelfInline,
    SelfBlock,
    Logical,
    SelfLogical,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Area {
    pub keywords: Vec<String>,
    pub spans: [(Region, Region); 2],
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Anchoring {
    pub names: Vec<String>,
    pub scope: Scope,
    pub anchor: DefaultAnchor,
    pub area: Option<Area>,
    pub fallbacks: Vec<Fallback>,
    pub order: TryOrder,
    pub visibility: Option<u8>,
    pub tries: Vec<Option<Rc<Placement>>>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Placement {
    pub inset: [Option<Len>; 4],
    pub margin: [Option<Len>; 4],
    pub size: [Option<Len>; 2],
    pub min: [Option<Len>; 2],
    pub max: [Option<Len>; 2],
    pub align: [Option<AlignItems>; 2],
    pub center: [bool; 2],
    pub anchor: DefaultAnchor,
    pub area: Option<Area>,
}

pub fn is_longhand(name: &str) -> bool {
    LONGHANDS.contains(&name)
}

fn dashed(word: &str) -> Option<String> {
    (word.starts_with("--") && word.len() > 2).then(|| word.to_owned())
}

fn names(value: &str) -> Option<Vec<String>> {
    value
        .split(',')
        .map(|part| dashed(part.trim()))
        .collect::<Option<Vec<_>>>()
        .filter(|list| !list.is_empty())
}

fn region(keyword: &str) -> Option<((Region, Region), Family)> {
    use Region::*;
    let single = |region: Region, family: Family| Some(((region, region), family));
    let span = |start: Region, end: Region, family: Family| Some(((start, end), family));
    match keyword {
        "center" => single(Center, Family::Ambiguous),
        "span-all" => single(All, Family::Ambiguous),
        "left" => single(Left, Family::X),
        "right" => single(Right, Family::X),
        "span-left" => span(Left, Center, Family::X),
        "span-right" => span(Center, Right, Family::X),
        "x-start" => single(XStart, Family::X),
        "x-end" => single(XEnd, Family::X),
        "span-x-start" => span(XStart, Center, Family::X),
        "span-x-end" => span(Center, XEnd, Family::X),
        "self-x-start" => single(SelfXStart, Family::X),
        "self-x-end" => single(SelfXEnd, Family::X),
        "span-self-x-start" => span(SelfXStart, Center, Family::X),
        "span-self-x-end" => span(Center, SelfXEnd, Family::X),
        "top" => single(Top, Family::Y),
        "bottom" => single(Bottom, Family::Y),
        "span-top" => span(Top, Center, Family::Y),
        "span-bottom" => span(Center, Bottom, Family::Y),
        "y-start" => single(YStart, Family::Y),
        "y-end" => single(YEnd, Family::Y),
        "span-y-start" => span(YStart, Center, Family::Y),
        "span-y-end" => span(Center, YEnd, Family::Y),
        "self-y-start" => single(SelfYStart, Family::Y),
        "self-y-end" => single(SelfYEnd, Family::Y),
        "span-self-y-start" => span(SelfYStart, Center, Family::Y),
        "span-self-y-end" => span(Center, SelfYEnd, Family::Y),
        "inline-start" => single(InlineStart, Family::Inline),
        "inline-end" => single(InlineEnd, Family::Inline),
        "span-inline-start" => span(InlineStart, Center, Family::Inline),
        "span-inline-end" => span(Center, InlineEnd, Family::Inline),
        "block-start" => single(BlockStart, Family::Block),
        "block-end" => single(BlockEnd, Family::Block),
        "span-block-start" => span(BlockStart, Center, Family::Block),
        "span-block-end" => span(Center, BlockEnd, Family::Block),
        "self-inline-start" => single(SelfInlineStart, Family::SelfInline),
        "self-inline-end" => single(SelfInlineEnd, Family::SelfInline),
        "span-self-inline-start" => span(SelfInlineStart, Center, Family::SelfInline),
        "span-self-inline-end" => span(Center, SelfInlineEnd, Family::SelfInline),
        "self-block-start" => single(SelfBlockStart, Family::SelfBlock),
        "self-block-end" => single(SelfBlockEnd, Family::SelfBlock),
        "span-self-block-start" => span(SelfBlockStart, Center, Family::SelfBlock),
        "span-self-block-end" => span(Center, SelfBlockEnd, Family::SelfBlock),
        "start" => single(Start, Family::Logical),
        "end" => single(End, Family::Logical),
        "span-start" => span(Start, Center, Family::Logical),
        "span-end" => span(Center, End, Family::Logical),
        "self-start" => single(SelfStart, Family::SelfLogical),
        "self-end" => single(SelfEnd, Family::SelfLogical),
        "span-self-start" => span(SelfStart, Center, Family::SelfLogical),
        "span-self-end" => span(Center, SelfEnd, Family::SelfLogical),
        _ => None,
    }
}

fn is_first(family: Family) -> bool {
    matches!(family, Family::Y | Family::Block | Family::SelfBlock)
}

pub fn parse_area(value: &str) -> Option<Area> {
    let words: Vec<String> = value
        .split_ascii_whitespace()
        .map(str::to_ascii_lowercase)
        .collect();
    match words.as_slice() {
        [word] => {
            let (span, family) = region(word)?;
            let all = (Region::All, Region::All);
            let spans = match family {
                Family::Ambiguous | Family::Logical | Family::SelfLogical => [span, span],
                _ if is_first(family) => [span, all],
                _ => [all, span],
            };
            Some(Area {
                keywords: words,
                spans,
            })
        }
        [a, b] => {
            let (first, first_family) = region(a)?;
            let (second, second_family) = region(b)?;
            let compatible = match (first_family, second_family) {
                (Family::Ambiguous, Family::Ambiguous) => true,
                (Family::Ambiguous, other) | (other, Family::Ambiguous) => {
                    !matches!(other, Family::Logical | Family::SelfLogical)
                        || matches!(first_family, Family::Ambiguous)
                            && matches!(second_family, Family::Logical | Family::SelfLogical)
                        || matches!(second_family, Family::Ambiguous)
                            && matches!(first_family, Family::Logical | Family::SelfLogical)
                }
                (Family::X, Family::Y) | (Family::Y, Family::X) => true,
                (Family::Block, Family::Inline) | (Family::Inline, Family::Block) => true,
                (Family::SelfBlock, Family::SelfInline)
                | (Family::SelfInline, Family::SelfBlock) => true,
                (Family::Logical, Family::Logical) => true,
                (Family::SelfLogical, Family::SelfLogical) => true,
                _ => false,
            };
            if !compatible {
                return None;
            }
            let spans = if is_first(second_family)
                || matches!(
                    first_family,
                    Family::X | Family::Inline | Family::SelfInline
                ) {
                [second, first]
            } else {
                [first, second]
            };
            Some(Area {
                keywords: words,
                spans,
            })
        }
        _ => None,
    }
}

fn is_axis(family: Family) -> bool {
    !matches!(
        family,
        Family::Ambiguous | Family::Logical | Family::SelfLogical
    )
}

fn generic(word: &str) -> String {
    word.replacen("block-", "", 1).replacen("inline-", "", 1)
}

impl Area {
    pub fn css(&self) -> String {
        let [a, b] = match self.keywords.as_slice() {
            [a, b] => [a, b],
            words => return words.join(" "),
        };
        let family = |word: &str| region(word).map_or(Family::Ambiguous, |(_, family)| family);
        let (fa, fb) = (family(a), family(b));
        if a == "span-all" && is_axis(fb) {
            return b.clone();
        }
        if b == "span-all" && is_axis(fa) {
            return a.clone();
        }
        let logical = |family: Family| {
            matches!(
                family,
                Family::Block | Family::Inline | Family::SelfBlock | Family::SelfInline
            )
        };
        let pair = if logical(fa) || logical(fb) {
            let block_first = matches!(fa, Family::Block | Family::SelfBlock)
                || matches!(fb, Family::Inline | Family::SelfInline);
            let (block, inline) = if block_first { (a, b) } else { (b, a) };
            [generic(block), generic(inline)]
        } else if matches!(fa, Family::X | Family::Y) || matches!(fb, Family::X | Family::Y) {
            let x_first = fa == Family::X || fb == Family::Y;
            if x_first {
                [a.clone(), b.clone()]
            } else {
                [b.clone(), a.clone()]
            }
        } else {
            [a.clone(), b.clone()]
        };
        if pair[0] == pair[1] {
            pair[0].clone()
        } else {
            pair.join(" ")
        }
    }
}

fn tactic(word: &str) -> Option<Tactic> {
    Some(match word {
        "flip-block" => Tactic::FlipBlock,
        "flip-inline" => Tactic::FlipInline,
        "flip-start" => Tactic::FlipStart,
        "flip-x" => Tactic::FlipX,
        "flip-y" => Tactic::FlipY,
        _ => return None,
    })
}

fn tactic_css(tactic: Tactic) -> &'static str {
    match tactic {
        Tactic::FlipBlock => "flip-block",
        Tactic::FlipInline => "flip-inline",
        Tactic::FlipStart => "flip-start",
        Tactic::FlipX => "flip-x",
        Tactic::FlipY => "flip-y",
    }
}

fn fallback(part: &str) -> Option<Fallback> {
    let words: Vec<String> = part.split_ascii_whitespace().map(str::to_owned).collect();
    if words.is_empty() {
        return None;
    }
    let mut rule = None;
    let mut tactics = Vec::new();
    for (index, word) in words.iter().enumerate() {
        if let Some(name) = dashed(word) {
            if rule.is_some() || (index != 0 && index != words.len() - 1) {
                return None;
            }
            rule = Some(name);
        } else if let Some(tactic) = tactic(&word.to_ascii_lowercase()) {
            if tactics.contains(&tactic) {
                return None;
            }
            tactics.push(tactic);
        } else {
            return parse_area(part).map(Fallback::Area);
        }
    }
    Some(Fallback::Rule(rule, tactics))
}

fn try_order(value: &str) -> Option<TryOrder> {
    Some(match value {
        "normal" => TryOrder::Normal,
        "most-width" => TryOrder::MostWidth,
        "most-height" => TryOrder::MostHeight,
        "most-block-size" => TryOrder::MostBlockSize,
        "most-inline-size" => TryOrder::MostInlineSize,
        _ => return None,
    })
}

fn try_order_css(order: TryOrder) -> &'static str {
    match order {
        TryOrder::Normal => "normal",
        TryOrder::MostWidth => "most-width",
        TryOrder::MostHeight => "most-height",
        TryOrder::MostBlockSize => "most-block-size",
        TryOrder::MostInlineSize => "most-inline-size",
    }
}

pub fn expand_try(value: &str) -> Option<Vec<(String, String)>> {
    let trimmed = value.trim();
    let (order, rest) = match trimmed.split_once(char::is_whitespace) {
        Some((first, rest)) if try_order(&first.to_ascii_lowercase()).is_some() => {
            (first.to_ascii_lowercase(), rest.trim())
        }
        _ => ("normal".to_owned(), trimmed),
    };
    if rest.eq_ignore_ascii_case("none") {
        return Some(vec![
            ("position-try-order".to_owned(), order),
            ("position-try-fallbacks".to_owned(), "none".to_owned()),
        ]);
    }
    parse_fallbacks(rest)?;
    Some(vec![
        ("position-try-order".to_owned(), order),
        ("position-try-fallbacks".to_owned(), rest.to_owned()),
    ])
}

fn parse_fallbacks(value: &str) -> Option<Vec<Fallback>> {
    if value.trim().eq_ignore_ascii_case("none") {
        return Some(Vec::new());
    }
    value.split(',').map(|part| fallback(part.trim())).collect()
}

pub fn set(anchoring: &mut Anchoring, name: &str, value: &str) -> bool {
    let lower = value.trim().to_ascii_lowercase();
    match name {
        "anchor-name" => {
            anchoring.names = if lower == "none" {
                Vec::new()
            } else {
                let Some(list) = names(value) else {
                    return false;
                };
                list
            };
        }
        "anchor-scope" => {
            anchoring.scope = match lower.as_str() {
                "none" => Scope::None,
                "all" => Scope::All,
                _ => {
                    let Some(list) = names(value) else {
                        return false;
                    };
                    Scope::Names(list)
                }
            };
        }
        "position-anchor" => {
            anchoring.anchor = match lower.as_str() {
                "normal" => DefaultAnchor::Normal,
                "none" => DefaultAnchor::None,
                "auto" => DefaultAnchor::Auto,
                _ => {
                    let Some(name) = dashed(value.trim()) else {
                        return false;
                    };
                    DefaultAnchor::Name(name)
                }
            };
        }
        "position-area" => {
            anchoring.area = if lower == "none" {
                None
            } else {
                let Some(area) = parse_area(&lower) else {
                    return false;
                };
                Some(area)
            };
        }
        "position-try-fallbacks" => {
            let Some(list) = parse_fallbacks(value) else {
                return false;
            };
            anchoring.fallbacks = list;
        }
        "position-try-order" => {
            let Some(order) = try_order(&lower) else {
                return false;
            };
            anchoring.order = order;
        }
        "position-visibility" => {
            if lower == "always" {
                anchoring.visibility = Some(0);
                return true;
            }
            let mut flags = 0;
            for word in lower.split_ascii_whitespace() {
                let flag = match word {
                    "anchor-valid" => ANCHORS_VALID,
                    "anchors-visible" | "anchor-visible" => ANCHORS_VISIBLE,
                    "no-overflow" => NO_OVERFLOW,
                    _ => return false,
                };
                if flags & flag != 0 {
                    return false;
                }
                flags |= flag;
            }
            if flags == 0 {
                return false;
            }
            anchoring.visibility = Some(flags);
        }
        _ => return false,
    }
    true
}

pub fn copy(anchoring: &mut Anchoring, name: &str, from: &Anchoring) {
    match name {
        "anchor-name" => anchoring.names.clone_from(&from.names),
        "anchor-scope" => anchoring.scope = from.scope.clone(),
        "position-anchor" => anchoring.anchor = from.anchor.clone(),
        "position-area" => anchoring.area = from.area.clone(),
        "position-try-fallbacks" => anchoring.fallbacks.clone_from(&from.fallbacks),
        "position-try-order" => anchoring.order = from.order,
        "position-visibility" => anchoring.visibility = from.visibility,
        _ => {}
    }
}

pub fn try_css(anchoring: &Anchoring) -> String {
    let fallbacks = css_value(anchoring, "position-try-fallbacks").unwrap_or_default();
    match anchoring.order {
        TryOrder::Normal => fallbacks,
        order => format!("{} {fallbacks}", try_order_css(order)),
    }
}

pub fn css_value(anchoring: &Anchoring, name: &str) -> Option<String> {
    Some(match name {
        "anchor-name" if anchoring.names.is_empty() => "none".to_owned(),
        "anchor-name" => anchoring.names.join(", "),
        "anchor-scope" => match &anchoring.scope {
            Scope::None => "none".to_owned(),
            Scope::All => "all".to_owned(),
            Scope::Names(list) => list.join(", "),
        },
        "position-anchor" => match &anchoring.anchor {
            DefaultAnchor::Normal => "normal".to_owned(),
            DefaultAnchor::None => "none".to_owned(),
            DefaultAnchor::Auto => "auto".to_owned(),
            DefaultAnchor::Name(name) => name.clone(),
        },
        "position-area" => anchoring
            .area
            .as_ref()
            .map_or_else(|| "none".to_owned(), Area::css),
        "position-try-fallbacks" if anchoring.fallbacks.is_empty() => "none".to_owned(),
        "position-try-fallbacks" => anchoring
            .fallbacks
            .iter()
            .map(|fallback| match fallback {
                Fallback::Rule(rule, tactics) => rule
                    .iter()
                    .map(String::as_str)
                    .chain(tactics.iter().map(|tactic| tactic_css(*tactic)))
                    .collect::<Vec<_>>()
                    .join(" "),
                Fallback::Area(area) => area.css(),
            })
            .collect::<Vec<_>>()
            .join(", "),
        "position-try-order" => try_order_css(anchoring.order).to_owned(),
        "position-visibility" => match anchoring.visibility {
            None => "anchor-visible".to_owned(),
            Some(0) => "always".to_owned(),
            Some(flags) => [
                (ANCHORS_VALID, "anchor-valid"),
                (ANCHORS_VISIBLE, "anchor-visible"),
                (NO_OVERFLOW, "no-overflow"),
            ]
            .iter()
            .filter(|(flag, _)| flags & flag != 0)
            .map(|(_, word)| *word)
            .collect::<Vec<_>>()
            .join(" "),
        },
        _ => return None,
    })
}

impl Anchoring {
    pub fn visibility(&self) -> u8 {
        self.visibility.unwrap_or(ANCHORS_VISIBLE)
    }

    pub fn rule_names(&self) -> impl Iterator<Item = &str> {
        self.fallbacks.iter().filter_map(|fallback| match fallback {
            Fallback::Rule(Some(name), _) => Some(name.as_str()),
            _ => None,
        })
    }
}

pub fn is_anchor_center(style: &ComputedStyle, align: bool) -> bool {
    style.spelling[if align {
        crate::style::ALIGN_SELF
    } else {
        crate::style::JUSTIFY_SELF
    }] == Spelling::AnchorCenter
}

impl Placement {
    pub fn of(style: &ComputedStyle) -> Self {
        Self {
            inset: style.inset,
            margin: style.margin,
            size: [style.width, style.height],
            min: [style.min_width, style.min_height],
            max: [style.max_width, style.max_height],
            align: [style.justify_self, style.align_self],
            center: [
                is_anchor_center(style, false),
                is_anchor_center(style, true),
            ],
            anchor: style.anchoring.anchor.clone(),
            area: style.anchoring.area.clone(),
        }
    }

    pub fn uses_anchors(&self) -> bool {
        self.area.is_some()
            || self.center.iter().any(|&center| center)
            || self
                .inset
                .iter()
                .chain(&self.margin)
                .chain(&self.size)
                .chain(&self.min)
                .chain(&self.max)
                .flatten()
                .any(|len| len.has_anchor())
    }
}

pub fn uses_anchors(style: &ComputedStyle) -> bool {
    let anchoring = &style.anchoring;
    !anchoring.fallbacks.is_empty()
        || anchoring.visibility() & NO_OVERFLOW != 0
        || anchoring.area.is_some()
        || is_anchor_center(style, false)
        || is_anchor_center(style, true)
        || style
            .inset
            .iter()
            .chain(&style.margin)
            .chain(&[
                style.width,
                style.height,
                style.min_width,
                style.min_height,
                style.max_width,
                style.max_height,
            ])
            .flatten()
            .any(|len| len.has_anchor())
}

pub fn flip_side(side: AnchorSide, vertical: bool) -> AnchorSide {
    match side {
        AnchorSide::Top if vertical => AnchorSide::Bottom,
        AnchorSide::Bottom if vertical => AnchorSide::Top,
        AnchorSide::Left if !vertical => AnchorSide::Right,
        AnchorSide::Right if !vertical => AnchorSide::Left,
        AnchorSide::Start => AnchorSide::End,
        AnchorSide::End => AnchorSide::Start,
        AnchorSide::SelfStart => AnchorSide::SelfEnd,
        AnchorSide::SelfEnd => AnchorSide::SelfStart,
        AnchorSide::Percent(pct) => AnchorSide::Percent(100.0 - pct),
        other => other,
    }
}

pub fn transpose_side(side: AnchorSide) -> AnchorSide {
    match side {
        AnchorSide::Top => AnchorSide::Left,
        AnchorSide::Left => AnchorSide::Top,
        AnchorSide::Bottom => AnchorSide::Right,
        AnchorSide::Right => AnchorSide::Bottom,
        AnchorSide::Width => AnchorSide::Height,
        AnchorSide::Height => AnchorSide::Width,
        AnchorSide::Block => AnchorSide::Inline,
        AnchorSide::Inline => AnchorSide::Block,
        AnchorSide::SelfBlock => AnchorSide::SelfInline,
        AnchorSide::SelfInline => AnchorSide::SelfBlock,
        other => other,
    }
}

fn map_len(len: Option<Len>, f: &mut impl FnMut(&AnchorFn) -> AnchorFn) -> Option<Len> {
    len.map(|len| len.map_anchors(f))
}

fn swap_alignment(alignment: Option<AlignItems>) -> Option<AlignItems> {
    alignment.map(|alignment| {
        if alignment == AlignItems::START {
            AlignItems::END
        } else if alignment == AlignItems::END {
            AlignItems::START
        } else if alignment == AlignItems::SELF_START {
            AlignItems::SELF_END
        } else if alignment == AlignItems::SELF_END {
            AlignItems::SELF_START
        } else if alignment == AlignItems::FLEX_START {
            AlignItems::FLEX_END
        } else if alignment == AlignItems::FLEX_END {
            AlignItems::FLEX_START
        } else {
            alignment
        }
    })
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Physical {
    pub rows: (u8, u8),
    pub columns: (u8, u8),
}

pub struct Directions {
    pub rtl: bool,
    pub self_rtl: bool,
}

fn physical_region(region: Region, horizontal: bool, directions: &Directions) -> Option<u8> {
    use Region::*;
    let end = |flipped: bool| if flipped { 0 } else { 2 };
    let start = |flipped: bool| if flipped { 2 } else { 0 };
    Some(match region {
        Center => 1,
        All => return None,
        Top | Left => 0,
        Bottom | Right => 2,
        XStart | InlineStart | Start if horizontal => start(directions.rtl),
        XEnd | InlineEnd | End if horizontal => end(directions.rtl),
        SelfXStart | SelfInlineStart | SelfStart if horizontal => start(directions.self_rtl),
        SelfXEnd | SelfInlineEnd | SelfEnd if horizontal => end(directions.self_rtl),
        YStart | BlockStart | Start | SelfYStart | SelfBlockStart | SelfStart => 0,
        YEnd | BlockEnd | End | SelfYEnd | SelfBlockEnd | SelfEnd => 2,
        XStart | InlineStart | SelfXStart | SelfInlineStart => 0,
        XEnd | InlineEnd | SelfXEnd | SelfInlineEnd => 2,
    })
}

fn is_horizontal_region(region: Region) -> Option<bool> {
    use Region::*;
    match region {
        Top | Bottom | YStart | YEnd | SelfYStart | SelfYEnd | BlockStart | BlockEnd
        | SelfBlockStart | SelfBlockEnd => Some(false),
        Left | Right | XStart | XEnd | SelfXStart | SelfXEnd | InlineStart | InlineEnd
        | SelfInlineStart | SelfInlineEnd => Some(true),
        _ => None,
    }
}

impl Area {
    pub fn physical(&self, directions: &Directions) -> Physical {
        let axis = |(start, end): (Region, Region)| {
            if start == Region::All {
                None
            } else if start == Region::Center {
                is_horizontal_region(end)
            } else {
                is_horizontal_region(start)
            }
        };
        let [first, second] = &self.spans;
        let (first_horizontal, second_horizontal) = match (axis(*first), axis(*second)) {
            (Some(a), Some(b)) if a != b => (a, b),
            (Some(a), None) => (a, !a),
            (None, Some(b)) => (!b, b),
            _ => (false, true),
        };
        let span = |(start, end): (Region, Region), horizontal: bool| {
            if start == Region::All {
                return (0, 2);
            }
            let a = physical_region(start, horizontal, directions).unwrap_or(0);
            let b = physical_region(end, horizontal, directions).unwrap_or(2);
            (a.min(b), a.max(b))
        };
        let first_span = span(*first, first_horizontal);
        let second_span = span(*second, second_horizontal);
        if first_horizontal {
            Physical {
                rows: second_span,
                columns: first_span,
            }
        } else {
            Physical {
                rows: first_span,
                columns: second_span,
            }
        }
    }
}

fn is_repeated(word: &str) -> bool {
    matches!(
        region(word),
        Some((_, Family::Ambiguous | Family::Logical | Family::SelfLogical))
    )
}

fn swap_words(word: &str, a: &str, b: &str) -> String {
    if let Some(stem) = word.strip_suffix(a) {
        format!("{stem}{b}")
    } else if let Some(stem) = word.strip_suffix(b) {
        format!("{stem}{a}")
    } else {
        word.to_owned()
    }
}

fn flip_word(word: &str, vertical: bool, block: bool) -> String {
    let Some((_, family)) = region(word) else {
        return word.to_owned();
    };
    let applies = match family {
        Family::Y | Family::Block | Family::SelfBlock => vertical,
        Family::X | Family::Inline | Family::SelfInline => !vertical,
        Family::Logical | Family::SelfLogical => vertical == block,
        Family::Ambiguous => false,
    };
    if !applies {
        return word.to_owned();
    }
    match family {
        Family::Y => swap_words(&swap_words(word, "top", "bottom"), "y-start", "y-end"),
        Family::X => swap_words(&swap_words(word, "left", "right"), "x-start", "x-end"),
        _ => swap_words(word, "start", "end"),
    }
}

fn transpose_word(word: &str) -> String {
    let mut out = String::new();
    for (index, part) in word.split('-').enumerate() {
        if index > 0 {
            out.push('-');
        }
        out.push_str(match part {
            "top" => "left",
            "left" => "top",
            "bottom" => "right",
            "right" => "bottom",
            "x" => "y",
            "y" => "x",
            "inline" => "block",
            "block" => "inline",
            other => other,
        });
    }
    out
}

impl Area {
    fn transformed(&self, tactics: &[Tactic]) -> Option<Area> {
        let mut pair = match self.keywords.as_slice() {
            [word] if is_repeated(word) => [word.clone(), word.clone()],
            [word] => [word.clone(), "span-all".to_owned()],
            [a, b] => [a.clone(), b.clone()],
            _ => return None,
        };
        for tactic in tactics {
            let axis = |word: &str| match region(word) {
                Some((_, Family::Y | Family::Block | Family::SelfBlock)) => Some(true),
                Some((_, Family::X | Family::Inline | Family::SelfInline)) => Some(false),
                _ => None,
            };
            let blocks = match (axis(&pair[0]), axis(&pair[1])) {
                (Some(first), _) => [first, !first],
                (None, Some(second)) => [!second, second],
                (None, None) => [true, false],
            };
            pair = match tactic {
                Tactic::FlipBlock | Tactic::FlipY => {
                    [0, 1].map(|index| flip_word(&pair[index], true, blocks[index]))
                }
                Tactic::FlipInline | Tactic::FlipX => {
                    [0, 1].map(|index| flip_word(&pair[index], false, blocks[index]))
                }
                Tactic::FlipStart => [transpose_word(&pair[1]), transpose_word(&pair[0])],
            };
        }
        let text = if pair[0] == pair[1] {
            pair[0].clone()
        } else if pair[0] == "span-all" && !is_repeated(&pair[1]) {
            pair[1].clone()
        } else if pair[1] == "span-all" && !is_repeated(&pair[0]) {
            pair[0].clone()
        } else {
            pair.join(" ")
        };
        parse_area(&text)
    }
}

pub fn apply_tactics(placement: &Placement, tactics: &[Tactic]) -> Placement {
    let mut out = placement.clone();
    for tactic in tactics {
        match tactic {
            Tactic::FlipBlock | Tactic::FlipY => flip_axis(&mut out, true),
            Tactic::FlipInline | Tactic::FlipX => flip_axis(&mut out, false),
            Tactic::FlipStart => {
                let mut map = |anchor: &AnchorFn| AnchorFn {
                    side: transpose_side(anchor.side),
                    ..anchor.clone()
                };
                let [top, right, bottom, left] = out.inset;
                out.inset = [left, bottom, right, top].map(|len| map_len(len, &mut map));
                let [top, right, bottom, left] = out.margin;
                out.margin = [left, bottom, right, top].map(|len| map_len(len, &mut map));
                out.size = [out.size[1], out.size[0]].map(|len| map_len(len, &mut map));
                out.min = [out.min[1], out.min[0]].map(|len| map_len(len, &mut map));
                out.max = [out.max[1], out.max[0]].map(|len| map_len(len, &mut map));
                out.align = [out.align[1], out.align[0]];
                out.center = [out.center[1], out.center[0]];
            }
        }
    }
    out.area = placement
        .area
        .as_ref()
        .and_then(|area| area.transformed(tactics));
    out
}

fn flip_axis(placement: &mut Placement, vertical: bool) {
    let mut map = |anchor: &AnchorFn| AnchorFn {
        side: if anchor.side.is_size() {
            anchor.side
        } else {
            flip_side(anchor.side, vertical)
        },
        ..anchor.clone()
    };
    let (a, b) = if vertical { (0, 2) } else { (1, 3) };
    placement.inset.swap(a, b);
    placement.margin.swap(a, b);
    for index in [a, b] {
        placement.inset[index] = map_len(placement.inset[index], &mut map);
        placement.margin[index] = map_len(placement.margin[index], &mut map);
    }
    let axis = usize::from(vertical);
    placement.align[axis] = swap_alignment(placement.align[axis]);
}
