use rustc_hash::FxHashMap as HashMap;

use cssparser::{ParseError, Parser, Token};

use crate::style::ComputedStyle;
use crate::tree::{NodeId, Tree};
use crate::values::{self, Units};

pub const NORMAL: u8 = 0;
pub const INLINE_SIZE: u8 = 1;
pub const SIZE: u8 = 2;

pub const CONTAIN_SIZE: u8 = 1;
pub const CONTAIN_INLINE_SIZE: u8 = 2;
pub const CONTAIN_LAYOUT: u8 = 4;
pub const CONTAIN_STYLE: u8 = 8;
pub const CONTAIN_PAINT: u8 = 16;
pub const CONTAIN_GROUPS: u8 = CONTAIN_LAYOUT | CONTAIN_PAINT;
const STRICT: u8 = CONTAIN_SIZE | CONTAIN_LAYOUT | CONTAIN_STYLE | CONTAIN_PAINT;
const CONTENT: u8 = CONTAIN_LAYOUT | CONTAIN_STYLE | CONTAIN_PAINT;
const KEYWORDS: [(&str, u8); 5] = [
    ("size", CONTAIN_SIZE),
    ("inline-size", CONTAIN_INLINE_SIZE),
    ("layout", CONTAIN_LAYOUT),
    ("style", CONTAIN_STYLE),
    ("paint", CONTAIN_PAINT),
];

pub fn parse_contain(value: &str) -> Option<u8> {
    match value {
        "none" => return Some(0),
        "strict" => return Some(STRICT),
        "content" => return Some(CONTENT),
        _ => {}
    }
    let mut out = 0;
    for word in value.split_whitespace() {
        let &(_, bit) = KEYWORDS.iter().find(|(name, _)| *name == word)?;
        if out & bit != 0 {
            return None;
        }
        out |= bit;
    }
    (out != 0 && out & (CONTAIN_SIZE | CONTAIN_INLINE_SIZE) != CONTAIN_SIZE | CONTAIN_INLINE_SIZE)
        .then_some(out)
}

pub fn serialize_contain(bits: u8) -> String {
    match bits {
        0 => "none".to_owned(),
        STRICT => "strict".to_owned(),
        CONTENT => "content".to_owned(),
        _ => KEYWORDS
            .iter()
            .filter(|(_, bit)| bits & bit != 0)
            .map(|(name, _)| *name)
            .collect::<Vec<_>>()
            .join(" "),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Intrinsic {
    pub auto: bool,
    pub length: Option<f32>,
}

impl Intrinsic {
    pub fn parse(value: &str, units: &Units) -> Option<Self> {
        let (auto, rest) = match value.strip_prefix("auto ") {
            Some(rest) => (true, rest.trim()),
            None => (false, value),
        };
        if rest == "none" {
            return Some(Self { auto, length: None });
        }
        let len = values::length(rest, units).filter(|len| len.pct == 0.0 && len.px >= 0.0)?;
        Some(Self {
            auto,
            length: Some(len.px),
        })
    }

    pub fn serialize(self) -> String {
        let length = self.length.map_or_else(
            || "none".to_owned(),
            |px| format!("{}px", values::serialize_number(px)),
        );
        if self.auto {
            format!("auto {length}")
        } else {
            length
        }
    }
}

pub fn split_intrinsic(value: &str) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    let mut pending = false;
    for word in value.split_whitespace() {
        if pending {
            let last = out.last_mut()?;
            last.push(' ');
            last.push_str(word);
            pending = false;
        } else {
            pending = word == "auto";
            out.push(word.to_owned());
        }
    }
    (!pending && (1..=2).contains(&out.len())).then_some(out)
}

pub const UNCLIPPED: f32 = 1.0e6;

pub fn clips(style: &ComputedStyle) -> bool {
    style.overflow_x != taffy::Overflow::Visible || used_contain(style, false) & CONTAIN_PAINT != 0
}

pub fn clip_axes(style: &ComputedStyle) -> [bool; 2] {
    use taffy::Overflow::{Hidden, Scroll, Visible};
    if used_contain(style, false) & CONTAIN_PAINT != 0 {
        return [true, true];
    }
    let values = [style.overflow_x, style.overflow_y];
    let scroller = values.iter().any(|value| matches!(value, Hidden | Scroll));
    values.map(|value| scroller || value != Visible)
}

pub const VISIBLE: u8 = 0;
pub const AUTO: u8 = 1;
pub const HIDDEN: u8 = 2;

pub fn used_contain(style: &ComputedStyle, replaced: bool) -> u8 {
    use crate::style::Display;
    let mut bits = style.contain;
    if style.content_visibility != VISIBLE {
        bits |= CONTAIN_LAYOUT | CONTAIN_PAINT | CONTAIN_STYLE;
    }
    if style.skipped {
        bits |= CONTAIN_SIZE;
    }
    if style.transition_scope {
        bits |= CONTAIN_LAYOUT;
    }
    match style.container_type {
        SIZE => bits |= CONTAIN_SIZE | CONTAIN_STYLE,
        INLINE_SIZE => bits |= CONTAIN_INLINE_SIZE | CONTAIN_STYLE,
        _ => {}
    }
    if bits == 0 {
        return 0;
    }
    let sized = CONTAIN_SIZE | CONTAIN_INLINE_SIZE;
    match style.display {
        Display::Inline if replaced => bits,
        Display::None | Display::Contents | Display::Inline => bits & CONTAIN_STYLE,
        Display::TableRow
        | Display::TableRowGroup
        | Display::TableHeaderGroup
        | Display::TableFooterGroup
        | Display::TableColumn
        | Display::TableColumnGroup => bits & CONTAIN_STYLE,
        Display::TableCell => bits & !sized,
        Display::Table | Display::InlineTable => bits & !sized,
        _ => bits,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Feature {
    Width,
    Height,
    AspectRatio,
    Orientation,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Op {
    Lt,
    Le,
    Eq,
    Ge,
    Gt,
}

impl Op {
    fn flip(self) -> Self {
        match self {
            Self::Lt => Self::Gt,
            Self::Le => Self::Ge,
            Self::Eq => Self::Eq,
            Self::Ge => Self::Le,
            Self::Gt => Self::Lt,
        }
    }

    fn test(self, actual: f32, expected: f32) -> bool {
        match self {
            Self::Lt => actual < expected,
            Self::Le => actual <= expected,
            Self::Eq => (actual - expected).abs() < 1e-3,
            Self::Ge => actual >= expected,
            Self::Gt => actual > expected,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum Value {
    Length(f32, String),
    Number(f32),
    Portrait(bool),
}

#[derive(Debug, Clone, PartialEq)]
enum Query {
    Not(Box<Query>),
    And(Vec<Query>),
    Or(Vec<Query>),
    Test(Feature, Vec<(Op, Value)>),
    Unknown,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ContainerQuery {
    name: Option<String>,
    query: Option<Query>,
}

type Fail = ParseError<()>;

fn feature(name: &str) -> Option<(Feature, Option<Op>)> {
    let (bound, base) = match name.split_once('-') {
        Some(("min", rest)) => (Some(Op::Ge), rest),
        Some(("max", rest)) => (Some(Op::Le), rest),
        _ => (None, name),
    };
    let feature = match base {
        "width" | "inline-size" => Feature::Width,
        "height" | "block-size" => Feature::Height,
        "aspect-ratio" => Feature::AspectRatio,
        "orientation" if bound.is_none() => Feature::Orientation,
        _ => return None,
    };
    Some((feature, bound))
}

fn value(input: &mut Parser) -> Result<Value, Fail> {
    let token = input.next()?.clone();
    let parsed = match token {
        Token::Dimension { value, unit, .. } => Value::Length(value, unit.to_ascii_lowercase()),
        Token::Number { value, .. } => {
            let state = input.state();
            if let Ok(Token::Delim('/')) = input.next() {
                let denominator = input.expect_number()?;
                Value::Number(value / denominator)
            } else {
                input.reset(&state);
                Value::Number(value)
            }
        }
        Token::Ident(ident) if ident.eq_ignore_ascii_case("portrait") => Value::Portrait(true),
        Token::Ident(ident) if ident.eq_ignore_ascii_case("landscape") => Value::Portrait(false),
        Token::Function(name) if name.eq_ignore_ascii_case("calc") => {
            let start = input.position();
            input.parse_nested_block(|inner| {
                while inner.next().is_ok() {}
                Ok::<(), Fail>(())
            })?;
            let text = input.slice_from(start);
            Value::Length(0.0, format!("calc({}", text.trim_start_matches("calc(")))
        }
        _ => return Err(ParseError::custom(())),
    };
    Ok(parsed)
}

fn op(input: &mut Parser) -> Result<Op, Fail> {
    let first = match input.next()? {
        Token::Delim('<') => Op::Lt,
        Token::Delim('>') => Op::Gt,
        Token::Delim('=') => return Ok(Op::Eq),
        _ => return Err(ParseError::custom(())),
    };
    let state = input.state();
    if let Ok(Token::Delim('=')) = input.next_including_whitespace() {
        return Ok(if first == Op::Lt { Op::Le } else { Op::Ge });
    }
    input.reset(&state);
    Ok(first)
}

fn size_feature(input: &mut Parser) -> Result<Query, Fail> {
    if let Ok(name) = input.try_parse(|i| i.expect_ident().map(|n| n.to_ascii_lowercase())) {
        let (feature, bound) = feature(&name).ok_or_else(|| ParseError::custom(()))?;
        if input.is_exhausted() && bound.is_none() {
            return Ok(Query::Test(feature, Vec::new()));
        }
        if input.try_parse(Parser::expect_colon).is_ok() {
            let value = value(input)?;
            return Ok(Query::Test(feature, vec![(bound.unwrap_or(Op::Eq), value)]));
        }
        if bound.is_some() {
            return Err(ParseError::custom(()));
        }
        let op = op(input)?;
        let value = value(input)?;
        return Ok(Query::Test(feature, vec![(op, value)]));
    }
    let first = value(input)?;
    let first_op = op(input)?;
    let name = input.expect_ident()?.to_ascii_lowercase();
    let (feature, None) = feature(&name).ok_or_else(|| ParseError::custom(()))? else {
        return Err(ParseError::custom(()));
    };
    let mut tests = vec![(first_op.flip(), first)];
    if let Ok(second_op) = input.try_parse(op) {
        tests.push((second_op, value(input)?));
    }
    Ok(Query::Test(feature, tests))
}

fn in_parens(input: &mut Parser) -> Result<Query, Fail> {
    match input.next()?.clone() {
        Token::ParenthesisBlock => input.parse_nested_block(|inner| {
            if let Ok(test) = inner.try_parse(|i| {
                let test = size_feature(i)?;
                i.expect_exhausted()?;
                Ok::<Query, Fail>(test)
            }) {
                return Ok(test);
            }
            if let Ok(query) = inner.try_parse(|i| {
                let query = condition(i)?;
                i.expect_exhausted()?;
                Ok::<Query, Fail>(query)
            }) {
                return Ok(query);
            }
            while inner.next().is_ok() {}
            Ok(Query::Unknown)
        }),
        Token::Function(_) => {
            input.parse_nested_block(|inner| {
                while inner.next().is_ok() {}
                Ok::<(), Fail>(())
            })?;
            Ok(Query::Unknown)
        }
        _ => Err(ParseError::custom(())),
    }
}

fn condition(input: &mut Parser) -> Result<Query, Fail> {
    if input.try_parse(|i| i.expect_ident_matching("not")).is_ok() {
        return Ok(Query::Not(Box::new(in_parens(input)?)));
    }
    let first = in_parens(input)?;
    let mut joiner: Option<String> = None;
    let mut parts = vec![first];
    while let Ok(word) = input.try_parse(|i| i.expect_ident().map(|w| w.to_ascii_lowercase())) {
        if !matches!(word.as_str(), "and" | "or") || joiner.as_ref().is_some_and(|j| *j != word) {
            return Err(ParseError::custom(()));
        }
        joiner = Some(word);
        parts.push(in_parens(input)?);
    }
    Ok(match joiner.as_deref() {
        None => parts.pop().unwrap_or(Query::Unknown),
        Some("and") => Query::And(parts),
        _ => Query::Or(parts),
    })
}

fn container_query(input: &mut Parser) -> Result<ContainerQuery, Fail> {
    let name = input
        .try_parse(|i| {
            let name = i.expect_ident()?.to_string();
            if matches!(
                name.to_ascii_lowercase().as_str(),
                "not" | "and" | "or" | "none"
            ) {
                return Err(ParseError::custom(()));
            }
            Ok::<String, Fail>(name)
        })
        .ok();
    let query = if input.is_exhausted() {
        None
    } else {
        Some(condition(input)?)
    };
    if name.is_none() && query.is_none() {
        return Err(ParseError::custom(()));
    }
    Ok(ContainerQuery { name, query })
}

pub fn parse(input: &mut Parser) -> Result<Vec<ContainerQuery>, Fail> {
    input.parse_comma_separated(container_query)
}

#[derive(Clone, Copy, Default)]
struct Axes {
    inline: bool,
    block: bool,
}

impl Query {
    fn axes(&self, axes: &mut Axes) {
        match self {
            Self::Not(query) => query.axes(axes),
            Self::And(parts) | Self::Or(parts) => {
                for part in parts {
                    part.axes(axes);
                }
            }
            Self::Test(Feature::Width, _) => axes.inline = true,
            Self::Test(Feature::Height, _) => axes.block = true,
            Self::Test(_, _) => {
                axes.inline = true;
                axes.block = true;
            }
            Self::Unknown => {}
        }
    }

    fn evaluate(&self, size: [f32; 2], units: &Units) -> Option<bool> {
        match self {
            Self::Not(query) => query.evaluate(size, units).map(|result| !result),
            Self::And(parts) => {
                let mut result = Some(true);
                for part in parts {
                    match part.evaluate(size, units) {
                        Some(false) => return Some(false),
                        None => result = None,
                        Some(true) => {}
                    }
                }
                result
            }
            Self::Or(parts) => {
                let mut result = Some(false);
                for part in parts {
                    match part.evaluate(size, units) {
                        Some(true) => return Some(true),
                        None => result = None,
                        Some(false) => {}
                    }
                }
                result
            }
            Self::Test(feature, tests) => {
                let [width, height] = size;
                let actual = match feature {
                    Feature::Width => width,
                    Feature::Height => height,
                    Feature::AspectRatio => width / height,
                    Feature::Orientation => {
                        let portrait = height >= width;
                        return Some(tests.iter().all(|(_, value)| match value {
                            Value::Portrait(expected) => *expected == portrait,
                            _ => false,
                        }));
                    }
                };
                if tests.is_empty() {
                    return Some(actual != 0.0);
                }
                let mut result = true;
                for (op, value) in tests {
                    let expected = match (feature, value) {
                        (Feature::AspectRatio, Value::Number(number)) => *number,
                        (Feature::Width | Feature::Height, Value::Length(number, unit)) => {
                            let text = if unit.starts_with("calc(") {
                                unit.clone()
                            } else {
                                format!("{number}{unit}")
                            };
                            values::length(&text, units)?.px
                        }
                        (Feature::Width | Feature::Height, Value::Number(number))
                            if *number == 0.0 =>
                        {
                            0.0
                        }
                        _ => return None,
                    };
                    result &= op.test(actual, expected);
                }
                Some(result)
            }
            Self::Unknown => None,
        }
    }
}

pub struct Lookup<'a> {
    pub tree: &'a Tree,
    pub styles: &'a crate::tree::NodeVec<Option<std::rc::Rc<ComputedStyle>>>,
    pub sizes: &'a HashMap<NodeId, [f32; 2]>,
    pub rem: f32,
    pub rlh: f32,
    pub viewport: [f32; 2],
    pub measurer: &'a dyn crate::text::TextMeasurer,
}

impl Lookup<'_> {
    fn ancestors(&self, id: NodeId) -> impl Iterator<Item = (NodeId, &ComputedStyle)> + '_ {
        std::iter::successors(self.tree.node(id).parent, |&id| self.tree.node(id).parent)
            .filter_map(|id| Some((id, self.styles.get(id)?.as_deref()?)))
    }

    pub fn matches(&self, id: NodeId, queries: &[ContainerQuery]) -> bool {
        queries.iter().any(|query| self.matches_one(id, query))
    }

    fn matches_one(&self, id: NodeId, query: &ContainerQuery) -> bool {
        let mut axes = Axes::default();
        if let Some(condition) = &query.query {
            condition.axes(&mut axes);
        }
        let found = self.ancestors(id).find(|(_, style)| {
            let kind = style.container_type;
            let supports = match kind {
                SIZE => true,
                INLINE_SIZE => !axes.block,
                _ => false,
            };
            supports
                && query.name.as_deref().is_none_or(|name| {
                    style
                        .container_name
                        .split_whitespace()
                        .any(|own| own == name)
                })
        });
        let Some((container, style)) = found else {
            return false;
        };
        let Some(condition) = &query.query else {
            return true;
        };
        let Some(&size) = self.sizes.get(&container) else {
            return false;
        };
        let units = Units {
            em: style.font_size,
            rem: self.rem,
            ..Units::viewport(self.viewport, style.font_size)
        };
        condition.evaluate(size, &units).unwrap_or(false)
    }

    pub fn query_units(&self, id: NodeId) -> [f32; 2] {
        let mut out = [None, None];
        for (container, style) in self.ancestors(id) {
            let Some(size) = self.sizes.get(&container) else {
                continue;
            };
            if out[0].is_none() && style.container_type != NORMAL {
                out[0] = Some(size[0]);
            }
            if out[1].is_none() && style.container_type == SIZE {
                out[1] = Some(size[1]);
            }
            if out[0].is_some() && out[1].is_some() {
                break;
            }
        }
        [
            out[0].unwrap_or(self.viewport[0]),
            out[1].unwrap_or(self.viewport[1]),
        ]
    }
}
