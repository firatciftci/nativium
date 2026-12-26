use color::{ColorSpaceTag, DynamicColor, Flags, HueDirection, Missing};
use cssparser::ToCss;
use cssparser::{ParseError, Parser, Token};
use cssparser_color::Color;

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Len {
    pub px: f32,
    pub pct: f32,
    pub expr: u32,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Calc {
    Leaf(Len),
    Sum(Vec<(Calc, f32)>),
    Min(Vec<Calc>),
    Max(Vec<Calc>),
    Clamp(Box<[Calc; 3]>),
    Anchor(Box<AnchorFn>),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AnchorSide {
    Top,
    Right,
    Bottom,
    Left,
    Start,
    End,
    SelfStart,
    SelfEnd,
    Inside,
    Outside,
    Center,
    Percent(f32),
    Width,
    Height,
    Block,
    Inline,
    SelfBlock,
    SelfInline,
    Size,
}

impl AnchorSide {
    pub fn is_size(self) -> bool {
        matches!(
            self,
            Self::Width
                | Self::Height
                | Self::Block
                | Self::Inline
                | Self::SelfBlock
                | Self::SelfInline
                | Self::Size
        )
    }

    fn keyword(name: &str, size: bool) -> Option<Self> {
        Some(match (name, size) {
            ("top", false) => Self::Top,
            ("right", false) => Self::Right,
            ("bottom", false) => Self::Bottom,
            ("left", false) => Self::Left,
            ("start", false) => Self::Start,
            ("end", false) => Self::End,
            ("self-start", false) => Self::SelfStart,
            ("self-end", false) => Self::SelfEnd,
            ("inside", false) => Self::Inside,
            ("outside", false) => Self::Outside,
            ("center", false) => Self::Center,
            ("width", true) => Self::Width,
            ("height", true) => Self::Height,
            ("block", true) => Self::Block,
            ("inline", true) => Self::Inline,
            ("self-block", true) => Self::SelfBlock,
            ("self-inline", true) => Self::SelfInline,
            _ => return None,
        })
    }

    fn css(self) -> String {
        match self {
            Self::Top => "top",
            Self::Right => "right",
            Self::Bottom => "bottom",
            Self::Left => "left",
            Self::Start => "start",
            Self::End => "end",
            Self::SelfStart => "self-start",
            Self::SelfEnd => "self-end",
            Self::Inside => "inside",
            Self::Outside => "outside",
            Self::Center => "center",
            Self::Percent(pct) => return format!("{}%", serialize_number(pct)),
            Self::Width => "width",
            Self::Height => "height",
            Self::Block => "block",
            Self::Inline => "inline",
            Self::SelfBlock => "self-block",
            Self::SelfInline => "self-inline",
            Self::Size => "",
        }
        .to_owned()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct AnchorFn {
    pub name: Option<String>,
    pub side: AnchorSide,
    pub fallback: Option<Calc>,
}

impl AnchorFn {
    fn css(&self) -> String {
        let function = if self.side.is_size() {
            "anchor-size"
        } else {
            "anchor"
        };
        let mut parts: Vec<String> = self.name.iter().cloned().collect();
        let side = self.side.css();
        if !side.is_empty() {
            parts.push(side);
        }
        let mut out = format!("{function}({}", parts.join(" "));
        if let Some(fallback) = &self.fallback {
            if !parts.is_empty() {
                out.push_str(", ");
            }
            out.push_str(&fallback.css(false));
        }
        out.push(')');
        out
    }

    pub fn map(&self, f: &mut impl FnMut(&Self) -> Self) -> Self {
        let mut mapped = f(self);
        mapped.fallback = self.fallback.as_ref().map(|calc| calc.map_anchors(f));
        mapped
    }
}

struct Arena {
    items: Vec<Calc>,
    index: std::collections::HashMap<String, u32>,
}

static ARENA: std::sync::LazyLock<std::sync::Mutex<Arena>> = std::sync::LazyLock::new(|| {
    std::sync::Mutex::new(Arena {
        items: Vec::new(),
        index: std::collections::HashMap::new(),
    })
});

fn arena() -> std::sync::MutexGuard<'static, Arena> {
    ARENA
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Calc {
    fn of(len: Len) -> Self {
        if len.expr == 0 {
            Self::Leaf(len)
        } else {
            arena().items[len.expr as usize - 1].clone()
        }
    }

    fn eval(&self, basis: f32, items: &[Calc]) -> f32 {
        match self {
            Self::Leaf(len) if len.expr != 0 => items[len.expr as usize - 1].eval(basis, items),
            Self::Leaf(len) => len.px + len.pct / 100.0 * basis,
            Self::Sum(terms) => terms
                .iter()
                .map(|(term, weight)| term.eval(basis, items) * weight)
                .sum(),
            Self::Min(args) => args
                .iter()
                .map(|arg| arg.eval(basis, items))
                .fold(f32::INFINITY, f32::min),
            Self::Max(args) => args
                .iter()
                .map(|arg| arg.eval(basis, items))
                .fold(f32::NEG_INFINITY, f32::max),
            Self::Clamp(args) => {
                let [low, value, high] = &**args;
                value
                    .eval(basis, items)
                    .min(high.eval(basis, items))
                    .max(low.eval(basis, items))
            }
            Self::Anchor(anchor) => anchor
                .fallback
                .as_ref()
                .map_or(0.0, |fallback| fallback.eval(basis, items)),
        }
    }

    fn eval_anchored(
        &self,
        basis: f32,
        items: &[Calc],
        resolve: &mut dyn FnMut(&AnchorFn) -> Option<f32>,
    ) -> Option<f32> {
        Some(match self {
            Self::Leaf(len) if len.expr != 0 => {
                items[len.expr as usize - 1].eval_anchored(basis, items, resolve)?
            }
            Self::Leaf(len) => len.px + len.pct / 100.0 * basis,
            Self::Sum(terms) => {
                let mut total = 0.0;
                for (term, weight) in terms {
                    total += term.eval_anchored(basis, items, resolve)? * weight;
                }
                total
            }
            Self::Min(args) | Self::Max(args) => {
                let mut out = if matches!(self, Self::Min(_)) {
                    f32::INFINITY
                } else {
                    f32::NEG_INFINITY
                };
                for arg in args {
                    let value = arg.eval_anchored(basis, items, resolve)?;
                    out = if matches!(self, Self::Min(_)) {
                        out.min(value)
                    } else {
                        out.max(value)
                    };
                }
                out
            }
            Self::Clamp(args) => {
                let [low, value, high] = &**args;
                let low = low.eval_anchored(basis, items, resolve)?;
                let high = high.eval_anchored(basis, items, resolve)?;
                value
                    .eval_anchored(basis, items, resolve)?
                    .min(high)
                    .max(low)
            }
            Self::Anchor(anchor) => match resolve(anchor) {
                Some(value) => value,
                None => anchor
                    .fallback
                    .as_ref()?
                    .eval_anchored(basis, items, resolve)?,
            },
        })
    }

    fn has_anchor(&self, items: &[Calc]) -> bool {
        match self {
            Self::Leaf(len) if len.expr != 0 => items[len.expr as usize - 1].has_anchor(items),
            Self::Leaf(_) => false,
            Self::Sum(terms) => terms.iter().any(|(term, _)| term.has_anchor(items)),
            Self::Min(args) | Self::Max(args) => args.iter().any(|arg| arg.has_anchor(items)),
            Self::Clamp(args) => args.iter().any(|arg| arg.has_anchor(items)),
            Self::Anchor(_) => true,
        }
    }

    fn anchors(&self, items: &[Calc], out: &mut Vec<AnchorFn>) {
        match self {
            Self::Leaf(len) if len.expr != 0 => items[len.expr as usize - 1].anchors(items, out),
            Self::Leaf(_) => {}
            Self::Sum(terms) => {
                for (term, _) in terms {
                    term.anchors(items, out);
                }
            }
            Self::Min(args) | Self::Max(args) => {
                for arg in args {
                    arg.anchors(items, out);
                }
            }
            Self::Clamp(args) => {
                for arg in args.iter() {
                    arg.anchors(items, out);
                }
            }
            Self::Anchor(anchor) => {
                out.push((**anchor).clone());
                if let Some(fallback) = &anchor.fallback {
                    fallback.anchors(items, out);
                }
            }
        }
    }

    fn expand(&self, items: &[Calc]) -> Self {
        match self {
            Self::Leaf(len) if len.expr != 0 => items[len.expr as usize - 1].expand(items),
            Self::Leaf(len) => Self::Leaf(*len),
            Self::Sum(terms) => Self::Sum(
                terms
                    .iter()
                    .map(|(term, weight)| (term.expand(items), *weight))
                    .collect(),
            ),
            Self::Min(args) => Self::Min(args.iter().map(|arg| arg.expand(items)).collect()),
            Self::Max(args) => Self::Max(args.iter().map(|arg| arg.expand(items)).collect()),
            Self::Clamp(args) => {
                Self::Clamp(Box::new([0, 1, 2].map(|index| args[index].expand(items))))
            }
            Self::Anchor(anchor) => Self::Anchor(Box::new(AnchorFn {
                fallback: anchor
                    .fallback
                    .as_ref()
                    .map(|fallback| fallback.expand(items)),
                ..(**anchor).clone()
            })),
        }
    }

    fn map_anchors(&self, f: &mut impl FnMut(&AnchorFn) -> AnchorFn) -> Self {
        match self {
            Self::Leaf(len) => Self::Leaf(*len),
            Self::Sum(terms) => Self::Sum(
                terms
                    .iter()
                    .map(|(term, weight)| (term.map_anchors(f), *weight))
                    .collect(),
            ),
            Self::Min(args) => Self::Min(args.iter().map(|arg| arg.map_anchors(f)).collect()),
            Self::Max(args) => Self::Max(args.iter().map(|arg| arg.map_anchors(f)).collect()),
            Self::Clamp(args) => {
                Self::Clamp(Box::new([0, 1, 2].map(|index| args[index].map_anchors(f))))
            }
            Self::Anchor(anchor) => Self::Anchor(Box::new(anchor.map(f))),
        }
    }

    fn css(&self, nested: bool) -> String {
        let list = |name: &str, args: &[Calc]| {
            let parts: Vec<String> = args.iter().map(|arg| arg.css(true)).collect();
            format!("{name}({})", parts.join(", "))
        };
        match self {
            Self::Leaf(len) if nested && len.px != 0.0 && len.pct != 0.0 => {
                let px = serialize_number(len.px.abs());
                let sign = if len.px < 0.0 { '-' } else { '+' };
                format!("{}% {sign} {px}px", serialize_number(len.pct))
            }
            Self::Leaf(len) => len.css(),
            Self::Min(args) => list("min", args),
            Self::Max(args) => list("max", args),
            Self::Clamp(args) => list("clamp", &**args),
            Self::Anchor(anchor) => anchor.css(),
            Self::Sum(terms) => {
                let mut out = String::new();
                for (index, (term, weight)) in terms.iter().enumerate() {
                    let text = term.css(true);
                    let magnitude = weight.abs();
                    let body = if magnitude == 1.0 {
                        text
                    } else {
                        format!("{} * {text}", serialize_number(magnitude))
                    };
                    if index == 0 {
                        if *weight < 0.0 {
                            out.push_str(&format!("-1 * {body}"));
                        } else {
                            out.push_str(&body);
                        }
                    } else {
                        out.push_str(if *weight < 0.0 { " - " } else { " + " });
                        out.push_str(&body);
                    }
                }
                if nested { out } else { format!("calc({out})") }
            }
        }
    }

    fn has_percent(&self) -> bool {
        match self {
            Self::Leaf(len) if len.expr != 0 => Self::of(*len).has_percent(),
            Self::Leaf(len) => len.pct != 0.0,
            Self::Sum(terms) => terms.iter().any(|(term, _)| term.has_percent()),
            Self::Min(args) | Self::Max(args) => args.iter().any(Self::has_percent),
            Self::Clamp(args) => args.iter().any(Self::has_percent),
            Self::Anchor(anchor) => anchor.fallback.as_ref().is_some_and(Self::has_percent),
        }
    }

    fn intern(self) -> Len {
        if let Self::Leaf(len) = self {
            return len;
        }
        let key = format!("{self:?}");
        let mut arena = arena();
        let expr = if let Some(&found) = arena.index.get(&key) {
            found
        } else {
            arena.items.push(self);
            let id = arena.items.len() as u32;
            arena.index.insert(key, id);
            id
        };
        Len {
            px: 0.0,
            pct: f32::MIN_POSITIVE,
            expr,
        }
    }
}

impl Len {
    pub const ZERO: Self = Self {
        px: 0.0,
        pct: 0.0,
        expr: 0,
    };

    pub fn px(px: f32) -> Self {
        Self {
            px,
            pct: 0.0,
            expr: 0,
        }
    }

    pub fn resolve(self, basis: f32) -> f32 {
        if self.expr == 0 {
            self.px + self.pct / 100.0 * basis
        } else {
            let arena = arena();
            arena.items[self.expr as usize - 1].eval(basis, &arena.items)
        }
    }

    pub fn is_absolute(self) -> bool {
        self.pct == 0.0 && self.expr == 0
    }

    pub fn has_anchor(self) -> bool {
        if self.expr == 0 {
            return false;
        }
        let arena = arena();
        arena.items[self.expr as usize - 1].has_anchor(&arena.items)
    }

    pub fn anchors(self) -> Vec<AnchorFn> {
        let mut out = Vec::new();
        if self.expr != 0 {
            let arena = arena();
            arena.items[self.expr as usize - 1].anchors(&arena.items, &mut out);
        }
        out
    }

    pub fn resolve_anchored(
        self,
        basis: f32,
        resolve: &mut dyn FnMut(&AnchorFn) -> Option<f32>,
    ) -> Option<f32> {
        if self.expr == 0 {
            return Some(self.resolve(basis));
        }
        let calc = {
            let arena = arena();
            arena.items[self.expr as usize - 1].expand(&arena.items)
        };
        calc.eval_anchored(basis, &[], resolve)
    }

    pub fn map_anchors(self, f: &mut impl FnMut(&AnchorFn) -> AnchorFn) -> Self {
        if !self.has_anchor() {
            return self;
        }
        let calc = {
            let arena = arena();
            arena.items[self.expr as usize - 1].expand(&arena.items)
        };
        calc.map_anchors(f).intern()
    }

    pub fn fixed(self) -> Option<f32> {
        if self.expr == 0 {
            return (self.pct == 0.0).then_some(self.px);
        }
        (!Calc::of(self).has_percent()).then(|| self.resolve(0.0))
    }

    pub fn calc(px: f32) -> Self {
        Calc::Sum(vec![(Calc::Leaf(Self::px(px)), 1.0)]).intern()
    }

    pub fn min_of(bound: Self, value: Self) -> Self {
        Calc::Min(vec![Calc::of(bound), Calc::of(value)]).intern()
    }

    pub fn max_of(bound: Self, value: Self) -> Self {
        Calc::Max(vec![Calc::of(bound), Calc::of(value)]).intern()
    }

    pub fn clamp_of(low: Self, value: Self, high: Self) -> Self {
        Calc::Clamp(Box::new([Calc::of(low), Calc::of(value), Calc::of(high)])).intern()
    }

    pub fn non_negative(self) -> Self {
        if self.expr == 0 && self.px >= 0.0 && self.pct >= 0.0 {
            self
        } else if self.expr == 0 && self.px <= 0.0 && self.pct <= 0.0 {
            Self::ZERO
        } else {
            Self::max_of(Self::ZERO, self)
        }
    }

    pub fn mix(self, a: f32, other: Self, b: f32) -> Self {
        if self.expr == 0 && other.expr == 0 {
            Self {
                px: self.px * a + other.px * b,
                pct: self.pct * a + other.pct * b,
                expr: 0,
            }
        } else {
            Calc::Sum(vec![(Calc::of(self), a), (Calc::of(other), b)]).intern()
        }
    }

    pub const ZERO_PERCENT: Self = Self {
        px: 0.0,
        pct: -0.0,
        expr: 0,
    };

    pub fn css(self) -> String {
        let px = |v: f32| format!("{}px", serialize_number(v));
        if self.expr != 0 {
            Calc::of(self).css(false)
        } else if self.px == 0.0 && self.pct == 0.0 && self.pct.is_sign_negative() {
            "0%".to_owned()
        } else if self.pct == 0.0 && !self.pct.is_sign_negative() {
            px(self.px)
        } else if self.px == 0.0 {
            format!("{}%", serialize_number(self.pct))
        } else if self.px < 0.0 {
            format!(
                "calc({}% - {})",
                serialize_number(self.pct + 0.0),
                px(-self.px)
            )
        } else {
            format!(
                "calc({}% + {})",
                serialize_number(self.pct + 0.0),
                px(self.px)
            )
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Units {
    pub zoom: f32,
    pub medium: f32,
    pub em: f32,
    pub rem: f32,
    pub vw: f32,
    pub vh: f32,
    pub cqw: f32,
    pub cqh: f32,
    pub lh: f32,
    pub rlh: f32,
    pub ex: f32,
    pub ch: f32,
}

impl Units {
    pub fn viewport(viewport: [f32; 2], font_size: f32) -> Self {
        Self {
            zoom: 1.0,
            medium: font_size,
            em: font_size,
            rem: font_size,
            vw: viewport[0],
            vh: viewport[1],
            cqw: viewport[0],
            cqh: viewport[1],
            lh: font_size,
            rlh: font_size,
            ex: font_size * 0.5,
            ch: font_size * 0.5,
        }
    }
}

#[derive(Debug, Clone, Copy)]
enum Term {
    Num(f32),
    Len(Len),
    Pow(Len, i32),
    Angle(f32),
}

const ANGLE: i32 = i32::MIN;

fn dims(term: Term) -> (Len, i32) {
    match term {
        Term::Num(value) => (Len::px(value), 0),
        Term::Len(len) => (len, 1),
        Term::Pow(len, power) => (len, power),
        Term::Angle(degrees) => (Len::px(degrees), ANGLE),
    }
}

fn pure(term: Term) -> Option<(f32, i32)> {
    let (len, power) = dims(term);
    len.is_absolute().then_some((len.px, power))
}

fn radians(term: Term) -> Result<f32, Fail> {
    match term {
        Term::Num(value) => Ok(value),
        Term::Angle(degrees) => Ok(degrees.to_radians()),
        Term::Len(_) | Term::Pow(..) => Err(fail()),
    }
}

fn plain(term: Term) -> Result<f32, Fail> {
    match term {
        Term::Num(value) => Ok(value),
        _ => Err(fail()),
    }
}

fn from_power(value: f32, power: i32) -> Term {
    from_dims(Len::px(value), power).unwrap_or(Term::Num(value))
}

fn from_dims(len: Len, power: i32) -> Option<Term> {
    match power {
        ANGLE => len.is_absolute().then_some(Term::Angle(len.px)),
        0 => len.is_absolute().then_some(Term::Num(len.px)),
        1 => Some(Term::Len(len)),
        _ => Some(Term::Pow(len, power)),
    }
}

fn extreme(name: &str, terms: Vec<Term>) -> Result<Term, Fail> {
    let is_min = name == "min";
    let pick = |a: f32, b: f32| if is_min { a.min(b) } else { a.max(b) };
    if let Some(powers) = terms
        .iter()
        .map(|term| pure(*term))
        .collect::<Option<Vec<_>>>()
    {
        let (first, power) = *powers.first().ok_or_else(fail)?;
        if powers.iter().any(|(_, other)| *other != power) {
            return Err(fail());
        }
        return Ok(from_power(
            powers.iter().map(|(value, _)| *value).fold(first, pick),
            power,
        ));
    }
    let lens = lengths(&terms)?;
    if lens.iter().all(|len| len.expr == 0 && len.px == 0.0) {
        let first = lens[0].pct;
        return Ok(Term::Len(Len {
            px: 0.0,
            pct: lens.iter().map(|len| len.pct).fold(first, pick),
            expr: 0,
        }));
    }
    let args = lens.into_iter().map(Calc::of).collect();
    Ok(Term::Len(
        if is_min {
            Calc::Min(args)
        } else {
            Calc::Max(args)
        }
        .intern(),
    ))
}

fn lengths(terms: &[Term]) -> Result<Vec<Len>, Fail> {
    terms
        .iter()
        .map(|term| match term {
            Term::Len(len) => Ok(*len),
            _ => Err(fail()),
        })
        .collect()
}

type Fail = ParseError<()>;

fn fail() -> Fail {
    ParseError::custom(())
}

fn unit_to_px(value: f32, unit: &str, units: &Units) -> Option<f32> {
    let zoomed = |px: f32| px * units.zoom;
    Some(match &*unit.to_ascii_lowercase() {
        "px" => zoomed(value),
        "rem" => value * units.rem,
        "em" => value * units.em,
        "lh" => value * units.lh,
        "rlh" => value * units.rlh,
        "ex" => value * units.ex,
        "ch" => value * units.ch,
        "vw" | "svw" | "lvw" | "dvw" => zoomed(value * units.vw / 100.0),
        "vh" | "svh" | "lvh" | "dvh" => zoomed(value * units.vh / 100.0),
        "vmin" => zoomed(value * units.vw.min(units.vh) / 100.0),
        "vmax" => zoomed(value * units.vw.max(units.vh) / 100.0),
        "cqw" | "cqi" => value * units.cqw / 100.0,
        "cqh" | "cqb" => value * units.cqh / 100.0,
        "cqmin" => value * units.cqw.min(units.cqh) / 100.0,
        "cqmax" => value * units.cqw.max(units.cqh) / 100.0,
        "pt" => zoomed(value * 4.0 / 3.0),
        "pc" => zoomed(value * 16.0),
        "in" => zoomed(value * 96.0),
        "cm" => zoomed(value * 96.0 / 2.54),
        "mm" => zoomed(value * 96.0 / 25.4),
        "q" => zoomed(value * 96.0 / 101.6),
        _ => return None,
    })
}

fn term(input: &mut Parser, units: &Units) -> Result<Term, Fail> {
    let token = input.next()?.clone();
    match token {
        Token::Number { value, .. } => Ok(Term::Num(value)),
        Token::Percentage { unit_value, .. } => Ok(Term::Len(Len {
            px: 0.0,
            pct: unit_value * 100.0,
            expr: 0,
        })),
        Token::Dimension { value, unit, .. } => unit_to_px(value, &unit, units)
            .map(|px| Term::Len(Len::px(px)))
            .or_else(|| degrees(value, &unit).map(Term::Angle))
            .ok_or_else(fail),
        Token::ParenthesisBlock => input.parse_nested_block(|inner| sum(inner, units)),
        Token::Function(name) => {
            let name = name.to_ascii_lowercase();
            input.parse_nested_block(|inner| function(&name, inner, units))
        }
        _ => Err(fail()),
    }
}

fn anchor_function(size: bool, input: &mut Parser, units: &Units) -> Result<Term, Fail> {
    let mut name = None;
    let mut side = None;
    loop {
        let state = input.state();
        match input.next() {
            Ok(Token::Ident(ident)) if ident.starts_with("--") && name.is_none() => {
                name = Some(ident.to_string());
            }
            Ok(Token::Ident(ident)) if side.is_none() => {
                side =
                    Some(AnchorSide::keyword(&ident.to_ascii_lowercase(), size).ok_or_else(fail)?);
            }
            Ok(Token::Percentage { unit_value, .. }) if !size && side.is_none() => {
                side = Some(AnchorSide::Percent(unit_value * 100.0));
            }
            Ok(Token::Function(function)) if !size && side.is_none() => {
                let function = function.to_ascii_lowercase();
                let term =
                    input.parse_nested_block(|inner| self::function(&function, inner, units))?;
                match term {
                    Term::Len(len) if len.px == 0.0 && len.expr == 0 => {
                        side = Some(AnchorSide::Percent(len.pct));
                    }
                    _ => return Err(fail()),
                }
            }
            _ => {
                input.reset(&state);
                break;
            }
        }
    }
    let side = match side {
        Some(side) => side,
        None if size => AnchorSide::Size,
        None => return Err(fail()),
    };
    let fallback = if input.is_exhausted() {
        None
    } else {
        if name.is_some() || side != AnchorSide::Size {
            input.expect_comma().map_err(|_| fail())?;
        }
        match sum(input, units)? {
            Term::Len(len) => Some(Calc::of(len)),
            Term::Num(0.0) => Some(Calc::Leaf(Len::ZERO)),
            _ => return Err(fail()),
        }
    };
    Ok(Term::Len(
        Calc::Anchor(Box::new(AnchorFn {
            name,
            side,
            fallback,
        }))
        .intern(),
    ))
}

fn function(name: &str, input: &mut Parser, units: &Units) -> Result<Term, Fail> {
    match name {
        "anchor" => anchor_function(false, input, units),
        "anchor-size" => anchor_function(true, input, units),
        "calc" => sum(input, units),
        "min" | "max" => extreme(name, input.parse_comma_separated(|arg| sum(arg, units))?),
        "clamp" => {
            let terms = input.parse_comma_separated(|arg| sum(arg, units))?;
            let [low, value, high] = terms.as_slice() else {
                return Err(fail());
            };
            if let (Some(low), Some(value), Some(high)) = (pure(*low), pure(*value), pure(*high)) {
                if low.1 != value.1 || value.1 != high.1 {
                    return Err(fail());
                }
                return Ok(from_power(value.0.min(high.0).max(low.0), value.1));
            }
            let lens = lengths(&terms)?;
            if lens.iter().all(|len| len.expr == 0 && len.px == 0.0) {
                return Ok(Term::Len(Len {
                    px: 0.0,
                    pct: lens[1].pct.min(lens[2].pct).max(lens[0].pct),
                    expr: 0,
                }));
            }
            Ok(Term::Len(
                Calc::Clamp(Box::new([
                    Calc::of(lens[0]),
                    Calc::of(lens[1]),
                    Calc::of(lens[2]),
                ]))
                .intern(),
            ))
        }
        "round" => {
            let strategy = input
                .try_parse(|inner| {
                    let ident = inner.expect_ident()?.to_ascii_lowercase();
                    inner.expect_comma()?;
                    Ok::<_, Fail>(ident)
                })
                .unwrap_or_else(|_| "nearest".to_owned());
            let value = sum(input, units)?;
            let interval = if input.try_parse(|inner| inner.expect_comma()).is_ok() {
                sum(input, units)?
            } else {
                Term::Num(1.0)
            };
            stepped(value, interval, |a, b| {
                let ratio = a / b;
                let steps = match strategy.as_str() {
                    "nearest" => (ratio + 0.5).floor(),
                    "up" => ratio.ceil(),
                    "down" => ratio.floor(),
                    "to-zero" => ratio.trunc(),
                    _ => return None,
                };
                Some(steps * b)
            })
        }
        "mod" | "rem" => {
            let value = sum(input, units)?;
            input.expect_comma()?;
            let interval = sum(input, units)?;
            let is_mod = name == "mod";
            stepped(value, interval, |a, b| {
                let steps = if is_mod {
                    (a / b).floor()
                } else {
                    (a / b).trunc()
                };
                Some(a - steps * b)
            })
        }
        "abs" => match sum(input, units)? {
            Term::Num(value) => Ok(Term::Num(value.abs())),
            Term::Angle(degrees) => Ok(Term::Angle(degrees.abs())),
            Term::Len(len) if len.pct == 0.0 => Ok(Term::Len(Len::px(len.px.abs()))),
            Term::Len(_) | Term::Pow(..) => Err(fail()),
        },
        "sign" => match sum(input, units)? {
            Term::Num(value) | Term::Angle(value) => Ok(Term::Num(sign(value))),
            Term::Len(len) if len.pct == 0.0 => Ok(Term::Num(sign(len.px))),
            Term::Len(_) | Term::Pow(..) => Err(fail()),
        },
        "sin" => Ok(Term::Num(radians(sum(input, units)?)?.sin())),
        "cos" => Ok(Term::Num(radians(sum(input, units)?)?.cos())),
        "tan" => Ok(Term::Num(tangent(radians(sum(input, units)?)?))),
        "asin" => Ok(Term::Angle(plain(sum(input, units)?)?.asin().to_degrees())),
        "acos" => Ok(Term::Angle(plain(sum(input, units)?)?.acos().to_degrees())),
        "atan" => Ok(Term::Angle(plain(sum(input, units)?)?.atan().to_degrees())),
        "atan2" => {
            let terms = input.parse_comma_separated(|arg| sum(arg, units))?;
            let [y, x] = terms.as_slice() else {
                return Err(fail());
            };
            let (Some((y, a)), Some((x, b))) = (pure(*y), pure(*x)) else {
                return Err(fail());
            };
            if a != b {
                return Err(fail());
            }
            Ok(Term::Angle(y.atan2(x).to_degrees()))
        }
        "pow" => {
            let terms = input.parse_comma_separated(|arg| sum(arg, units))?;
            let [base, exponent] = terms.as_slice() else {
                return Err(fail());
            };
            Ok(Term::Num(plain(*base)?.powf(plain(*exponent)?)))
        }
        "sqrt" => Ok(Term::Num(plain(sum(input, units)?)?.sqrt())),
        "exp" => Ok(Term::Num(plain(sum(input, units)?)?.exp())),
        "log" => {
            let terms = input.parse_comma_separated(|arg| sum(arg, units))?;
            let value = plain(*terms.first().ok_or_else(fail)?)?;
            match terms.as_slice() {
                [_] => Ok(Term::Num(value.ln())),
                [_, base] => Ok(Term::Num(value.ln() / plain(*base)?.ln())),
                _ => Err(fail()),
            }
        }
        "hypot" => {
            let terms = input.parse_comma_separated(|arg| sum(arg, units))?;
            let mut power = None;
            let mut total = 0.0f32;
            for term in terms {
                let (value, own) = pure(term).ok_or_else(fail)?;
                if power.is_some_and(|power| power != own) {
                    return Err(fail());
                }
                power = Some(own);
                total += value * value;
            }
            from_dims(Len::px(total.sqrt()), power.ok_or_else(fail)?).ok_or_else(fail)
        }
        _ => Err(fail()),
    }
}

fn tangent(radians: f32) -> f32 {
    let degrees = radians.to_degrees().rem_euclid(360.0);
    if (degrees - 90.0).abs() < 1e-4 {
        f32::INFINITY
    } else if (degrees - 270.0).abs() < 1e-4 {
        f32::NEG_INFINITY
    } else {
        radians.tan()
    }
}

fn sign(value: f32) -> f32 {
    if value == 0.0 { value } else { value.signum() }
}

fn stepped(
    value: Term,
    interval: Term,
    step: impl Fn(f32, f32) -> Option<f32>,
) -> Result<Term, Fail> {
    match (value, interval) {
        (Term::Num(a), Term::Num(b)) if b != 0.0 => step(a, b).map(Term::Num).ok_or_else(fail),
        (Term::Len(a), Term::Len(b)) if a.pct == 0.0 && b.pct == 0.0 && b.px != 0.0 => {
            step(a.px, b.px)
                .map(|px| Term::Len(Len::px(px)))
                .ok_or_else(fail)
        }
        (Term::Angle(a), Term::Angle(b)) if b != 0.0 => {
            step(a, b).map(Term::Angle).ok_or_else(fail)
        }
        _ => Err(fail()),
    }
}

fn scale(term: Term, factor: f32) -> Term {
    match term {
        Term::Num(value) => Term::Num(value * factor),
        Term::Angle(value) => Term::Angle(value * factor),
        Term::Pow(len, power) => Term::Pow(len.mix(factor, Len::ZERO, 0.0), power),
        Term::Len(len) => Term::Len(len.mix(factor, Len::ZERO, 0.0)),
    }
}

fn operand(input: &mut Parser, units: &Units) -> Result<Term, Fail> {
    let constant = input.try_parse(|inner| {
        let value = match &*inner.expect_ident()?.to_ascii_lowercase() {
            "pi" => std::f32::consts::PI,
            "e" => std::f32::consts::E,
            "infinity" => f32::INFINITY,
            "-infinity" => f32::NEG_INFINITY,
            "nan" => f32::NAN,
            _ => return Err(fail()),
        };
        Ok::<_, Fail>(Term::Num(value))
    });
    match constant {
        Ok(term) => Ok(term),
        Err(_) => term(input, units),
    }
}

fn product(input: &mut Parser, units: &Units) -> Result<Term, Fail> {
    let mut left = operand(input, units)?;
    loop {
        let state = input.state();
        let divide = match input.next() {
            Ok(Token::Delim('*')) => false,
            Ok(Token::Delim('/')) => true,
            _ => {
                input.reset(&state);
                return Ok(left);
            }
        };
        let right = operand(input, units)?;
        left = match (left, right, divide) {
            (_, Term::Num(b), true) => scale(left, 1.0 / b),
            (_, Term::Num(b), false) => scale(left, b),
            (Term::Num(a), _, false) => scale(right, a),
            (Term::Angle(a), Term::Angle(b), true) if b != 0.0 => Term::Num(a / b),
            (Term::Angle(_), _, _) | (_, Term::Angle(_), _) => return Err(fail()),
            _ => {
                let (a, a_power) = dims(left);
                let (b, b_power) = dims(right);
                let (len, factor, power) = if divide {
                    if !b.is_absolute() || b.px == 0.0 {
                        return Err(fail());
                    }
                    (a, 1.0 / b.px, a_power - b_power)
                } else if b.is_absolute() {
                    (a, b.px, a_power + b_power)
                } else if a.is_absolute() {
                    (b, a.px, a_power + b_power)
                } else {
                    return Err(fail());
                };
                from_dims(len.mix(factor, Len::ZERO, 0.0), power).ok_or_else(fail)?
            }
        };
    }
}

fn sum(input: &mut Parser, units: &Units) -> Result<Term, Fail> {
    let mut left = product(input, units)?;
    loop {
        let state = input.state();
        let sign = match input.next() {
            Ok(Token::Delim('+')) => 1.0,
            Ok(Token::Delim('-')) => -1.0,
            _ => {
                input.reset(&state);
                return Ok(left);
            }
        };
        let right = product(input, units)?;
        left = match (left, right) {
            (Term::Num(a), Term::Num(b)) => Term::Num(a + sign * b),
            (Term::Angle(a), Term::Angle(b)) => Term::Angle(a + sign * b),
            (Term::Pow(a, x), Term::Pow(b, y)) if x == y => Term::Pow(a.mix(1.0, b, sign), x),
            (Term::Len(a), Term::Len(b)) => Term::Len(a.mix(1.0, b, sign)),
            (Term::Len(a), Term::Num(b)) | (Term::Num(b), Term::Len(a)) if b == 0.0 => Term::Len(a),
            _ => return Err(fail()),
        };
    }
}

fn whole<T>(value: &str, parse: impl FnOnce(&mut Parser) -> Result<T, Fail>) -> Option<T> {
    Parser::new(value).parse_entirely(parse).ok()
}

const LAYOUT_MAX: f32 = 33_554_431.0;

fn finite(len: Len) -> Len {
    let limit = LAYOUT_MAX / crate::device::scale();
    let clamp = |value: f32| {
        if value.is_nan() {
            0.0
        } else {
            value.clamp(-limit, limit)
        }
    };
    Len {
        px: clamp(len.px),
        pct: clamp(len.pct),
        expr: len.expr,
    }
}

pub const ALLOW_ANCHOR: u8 = 1;
pub const ALLOW_ANCHOR_SIZE: u8 = 2;

pub fn length_with(value: &str, units: &Units, allowed: u8) -> Option<Len> {
    let len = length_any(value, units)?;
    if len.expr == 0 || !len.has_anchor() {
        return Some(len);
    }
    len.anchors()
        .iter()
        .all(|anchor| {
            allowed
                & if anchor.side.is_size() {
                    ALLOW_ANCHOR_SIZE
                } else {
                    ALLOW_ANCHOR
                }
                != 0
        })
        .then_some(len)
}

pub fn length(value: &str, units: &Units) -> Option<Len> {
    length_with(value, units, 0)
}

fn length_any(value: &str, units: &Units) -> Option<Len> {
    whole(value, |input| match term(input, units)? {
        Term::Len(len) => Ok(finite(len)),
        Term::Num(0.0) => Ok(Len::ZERO),
        Term::Num(_) | Term::Pow(..) | Term::Angle(_) => Err(fail()),
    })
}

pub fn degrees(value: f32, unit: &str) -> Option<f32> {
    Some(match &*unit.to_ascii_lowercase() {
        "deg" => value,
        "rad" => value.to_degrees(),
        "grad" => value * 0.9,
        "turn" => value * 360.0,
        _ => return None,
    })
}

pub fn angle_math(value: &str) -> Option<f32> {
    if !value.contains('(') {
        return None;
    }
    whole(value, |input| match term(input, &crate::style::NO_UNITS)? {
        Term::Angle(degrees) => Ok(degrees),
        Term::Num(0.0) => Ok(0.0),
        _ => Err(fail()),
    })
}

const MATH_FUNCTIONS: [&str; 21] = [
    "calc", "min", "max", "clamp", "round", "mod", "rem", "abs", "sign", "sin", "cos", "tan",
    "asin", "acos", "atan", "atan2", "pow", "sqrt", "hypot", "log", "exp",
];

fn folded_term(text: &str) -> Option<String> {
    Some(
        match whole(text, |input| term(input, &crate::style::NO_UNITS))? {
            Term::Num(value) if value.is_finite() => format!("{value}"),
            Term::Angle(degrees) if degrees.is_finite() => format!("{degrees}deg"),
            Term::Len(len) if len.expr == 0 && len.px == 0.0 && len.pct.is_finite() => {
                format!("{}%", len.pct)
            }
            Term::Len(len) if len.expr == 0 && len.pct == 0.0 && len.px.is_finite() => {
                format!("{}px", len.px)
            }
            _ => return None,
        },
    )
}

pub fn fold_math(value: &str) -> std::borrow::Cow<'_, str> {
    if !value.contains('(') {
        return std::borrow::Cow::Borrowed(value);
    }
    let bytes = value.as_bytes();
    let is_name = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_';
    let mut out = String::new();
    let mut last = 0;
    let mut index = 0;
    let mut quote = None;
    while index < bytes.len() {
        let byte = bytes[index];
        match quote {
            Some(open) if byte == open => quote = None,
            Some(_) => {}
            None if byte == b'"' || byte == b'\'' => quote = Some(byte),
            None if byte == b'(' => {
                let mut start = index;
                while start > 0 && is_name(bytes[start - 1]) {
                    start -= 1;
                }
                let name = value[start..index].to_ascii_lowercase();
                if MATH_FUNCTIONS.contains(&name.as_str()) {
                    let mut depth = 0;
                    let mut end = None;
                    for (offset, &inner) in bytes[index..].iter().enumerate() {
                        match inner {
                            b'(' => depth += 1,
                            b')' => {
                                depth -= 1;
                                if depth == 0 {
                                    end = Some(index + offset);
                                    break;
                                }
                            }
                            _ => {}
                        }
                    }
                    let Some(end) = end else {
                        break;
                    };
                    if let Some(folded) = folded_term(&value[start..=end]) {
                        out.push_str(&value[last..start]);
                        out.push_str(&folded);
                        last = end + 1;
                    }
                    index = end + 1;
                    continue;
                }
            }
            None => {}
        }
        index += 1;
    }
    if last == 0 {
        return std::borrow::Cow::Borrowed(value);
    }
    out.push_str(&value[last..]);
    std::borrow::Cow::Owned(out)
}

pub fn number(value: &str, units: &Units) -> Option<f32> {
    whole(value, |input| match term(input, units)? {
        Term::Num(number) => Ok(number),
        Term::Len(_) | Term::Pow(..) | Term::Angle(_) => Err(fail()),
    })
}

pub fn literal_integer(value: &str) -> Option<i32> {
    use std::num::IntErrorKind::{NegOverflow, PosOverflow};
    value.parse::<i32>().map_or_else(
        |error| match error.kind() {
            PosOverflow => Some(i32::MAX),
            NegOverflow => Some(i32::MIN),
            _ => None,
        },
        Some,
    )
}

pub fn integer(value: &str, units: &Units) -> Option<i32> {
    literal_integer(value).or_else(|| {
        number(value, units)
            .filter(|_| value.contains('('))
            .map(|n| n.round() as i32)
    })
}

pub fn number_or_length(value: &str, units: &Units) -> Option<Result<f32, Len>> {
    whole(value, |input| match term(input, units)? {
        Term::Num(number) => Ok(Ok(number)),
        Term::Len(len) => Ok(Err(len)),
        Term::Pow(..) | Term::Angle(_) => Err(fail()),
    })
}

pub fn top_level(value: &str) -> impl Iterator<Item = (usize, char)> + '_ {
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    value.char_indices().filter(move |&(_, ch)| {
        match (quote, ch) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'') => quote = Some(ch),
            (None, '(') => depth += 1,
            (None, ')') => depth -= 1,
            _ => return depth == 0,
        }
        false
    })
}

pub fn words(value: &str) -> Vec<&str> {
    let mut input = Parser::new(value);
    let mut parts = Vec::new();
    let (mut start, mut splits) = (None, false);
    loop {
        let from = input.position().byte_index();
        let Ok(token) = input.next_including_whitespace_and_comments() else {
            break;
        };
        let is_space = matches!(token, Token::WhiteSpace(_) | Token::Comment(_));
        let is_block = matches!(
            token,
            Token::Function(_)
                | Token::ParenthesisBlock
                | Token::SquareBracketBlock
                | Token::CurlyBracketBlock
        );
        let is_component = is_block
            || matches!(
                token,
                Token::Ident(_)
                    | Token::AtKeyword(_)
                    | Token::Hash(_)
                    | Token::IDHash(_)
                    | Token::QuotedString(_)
                    | Token::UnquotedUrl(_)
                    | Token::Number { .. }
                    | Token::Percentage { .. }
                    | Token::Dimension { .. }
                    | Token::Delim('/')
            );
        if is_block {
            let _ = input.parse_nested_block(|_| Ok::<_, ParseError<()>>(()));
        }
        if (is_space || (is_component && splits))
            && let Some(start) = start.take()
        {
            parts.push(&value[start..from]);
        }
        if !is_space {
            start.get_or_insert(from);
        }
        splits = is_component;
    }
    parts.extend(start.map(|start| &value[start..]));
    parts
}

pub fn split_top_level(value: &str, separator: char) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    for (index, ch) in top_level(value) {
        if ch == separator {
            if index > start {
                parts.push(&value[start..index]);
            }
            start = index + ch.len_utf8();
        }
    }
    if start < value.len() {
        parts.push(&value[start..]);
    }
    parts
        .into_iter()
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Modern {
    pub prefix: &'static str,
    pub channels: [f32; 3],
    pub missing: [bool; 3],
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rgba {
    pub r: f32,
    pub g: f32,
    pub b: f32,
    pub a: f32,
    pub modern: Option<Modern>,
}

pub fn unzoom(value: &str, zoom: f32) -> String {
    let translation = if value.starts_with("matrix(") {
        4..6
    } else if value.starts_with("matrix3d(") {
        12..15
    } else {
        0..0
    };
    let bytes = value.as_bytes();
    let mut out = String::with_capacity(value.len());
    let mut quote = None;
    let mut index = 0;
    let mut number = 0;
    let mut copied = 0;
    while index < bytes.len() {
        let byte = bytes[index];
        if let Some(open) = quote {
            if byte == b'\\' {
                index += 1;
            } else if byte == open {
                quote = None;
            }
            index += 1;
            continue;
        }
        if matches!(byte, b'"' | b'\'') {
            quote = Some(byte);
            index += 1;
            continue;
        }
        let starts = byte.is_ascii_digit()
            || matches!(byte, b'-' | b'+' | b'.')
                && bytes.get(index + 1).is_some_and(u8::is_ascii_digit);
        let boundary = index == 0
            || !(bytes[index - 1].is_ascii_alphanumeric()
                || matches!(bytes[index - 1], b'-' | b'_' | b'#' | b'.'));
        if !starts || !boundary {
            index += 1;
            continue;
        }
        let begin = index;
        index += 1;
        while index < bytes.len() {
            let at = bytes[index];
            let exponent = matches!(at, b'e' | b'E')
                && bytes.get(index + 1).is_some_and(|next| {
                    next.is_ascii_digit()
                        || matches!(next, b'-' | b'+')
                            && bytes.get(index + 2).is_some_and(u8::is_ascii_digit)
                });
            if exponent {
                index += 2;
            } else if at.is_ascii_digit() || at == b'.' {
                index += 1;
            } else {
                break;
            }
        }
        let text = &value[begin..index];
        let is_px = value[index..].starts_with("px")
            && bytes
                .get(index + 2)
                .is_none_or(|next| !next.is_ascii_alphanumeric());
        let divides = is_px || translation.contains(&number);
        number += 1;
        let Ok(parsed) = text.parse::<f32>() else {
            continue;
        };
        if divides || text.contains(['.', 'e', 'E']) {
            out.push_str(&value[copied..begin]);
            out.push_str(&serialize_number(if divides {
                parsed / zoom
            } else {
                parsed
            }));
            copied = index;
        }
    }
    out.push_str(&value[copied..]);
    out
}

thread_local! {
    static PRECISE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

pub fn precisely<T>(run: impl FnOnce() -> T) -> T {
    let was = PRECISE.replace(true);
    let out = run();
    PRECISE.set(was);
    out
}

pub fn serialize_number(value: f32) -> String {
    if value == 0.0 || !value.is_finite() {
        return "0".to_owned();
    }
    if PRECISE.get() {
        return value.to_string();
    }
    let magnitude = f64::from(value).abs().log10().floor() as i32;
    if magnitude >= 6 {
        let text = format!("{:.5e}", f64::from(value));
        let (mantissa, exponent) = text.split_once('e').unwrap_or((&text, "0"));
        let mantissa = mantissa.trim_end_matches('0').trim_end_matches('.');
        let exponent: i32 = exponent.parse().unwrap_or(0);
        return format!("{mantissa}e+{exponent:02}");
    }
    let decimals = (5 - magnitude).max(0) as usize;
    let text = format!("{:.*}", decimals, f64::from(value));
    let text = if text.contains('.') {
        text.trim_end_matches('0').trim_end_matches('.')
    } else {
        &text
    };
    if text == "-0" {
        "0".to_owned()
    } else {
        text.to_owned()
    }
}

impl Rgba {
    pub const TRANSPARENT: Self = Self {
        r: 0.0,
        g: 0.0,
        b: 0.0,
        a: 0.0,
        modern: None,
    };
    pub const BLACK: Self = Self {
        r: 0.0,
        g: 0.0,
        b: 0.0,
        a: 1.0,
        modern: None,
    };

    pub const WHITE: Self = Self {
        r: 1.0,
        g: 1.0,
        b: 1.0,
        a: 1.0,
        modern: None,
    };

    pub fn rgb8(r: u8, g: u8, b: u8) -> Self {
        Self {
            r: f32::from(r) / 255.0,
            g: f32::from(g) / 255.0,
            b: f32::from(b) / 255.0,
            a: 1.0,
            modern: None,
        }
    }

    pub fn to_css(self) -> String {
        let channel = |value: f32| (value.clamp(0.0, 1.0) * 255.0).round() as u8;
        let (r, g, b) = (channel(self.r), channel(self.g), channel(self.b));
        if let Some(modern) = self.modern {
            let [first, second, third] = std::array::from_fn(|index| {
                if modern.missing[index] {
                    "none".to_owned()
                } else {
                    serialize_number(modern.channels[index])
                }
            });
            let alpha = if self.a >= 1.0 {
                String::new()
            } else {
                format!(" / {}", serialize_number(self.a))
            };
            return format!("{}{first} {second} {third}{alpha})", modern.prefix);
        }
        if self.a >= 1.0 {
            format!("rgb({r}, {g}, {b})")
        } else {
            let byte = (self.a.clamp(0.0, 1.0) * 255.0).round();
            let short = (byte / 255.0 * 100.0).round() / 100.0;
            let alpha = if (short * 255.0).round() == byte {
                short
            } else {
                (byte / 255.0 * 1000.0).round() / 1000.0
            };
            format!("rgba({r}, {g}, {b}, {alpha})")
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ColorValue {
    Current,
    Rgba(Rgba),
}

impl ColorValue {
    pub fn resolve(self, current: Rgba) -> Rgba {
        match self {
            Self::Current => current,
            Self::Rgba(rgba) => rgba,
        }
    }
}

const SPACES: [(&str, &str, ColorSpaceTag); 16] = [
    ("srgb", "color(srgb ", ColorSpaceTag::Srgb),
    (
        "srgb-linear",
        "color(srgb-linear ",
        ColorSpaceTag::LinearSrgb,
    ),
    ("display-p3", "color(display-p3 ", ColorSpaceTag::DisplayP3),
    (
        "display-p3-linear",
        "color(display-p3-linear ",
        ColorSpaceTag::DisplayP3,
    ),
    ("a98-rgb", "color(a98-rgb ", ColorSpaceTag::A98Rgb),
    (
        "prophoto-rgb",
        "color(prophoto-rgb ",
        ColorSpaceTag::ProphotoRgb,
    ),
    ("rec2020", "color(rec2020 ", ColorSpaceTag::Rec2020),
    ("xyz-d50", "color(xyz-d50 ", ColorSpaceTag::XyzD50),
    ("xyz-d65", "color(xyz-d65 ", ColorSpaceTag::XyzD65),
    ("xyz", "color(xyz-d65 ", ColorSpaceTag::XyzD65),
    ("lab", "lab(", ColorSpaceTag::Lab),
    ("lch", "lch(", ColorSpaceTag::Lch),
    ("oklab", "oklab(", ColorSpaceTag::Oklab),
    ("oklch", "oklch(", ColorSpaceTag::Oklch),
    ("hsl", "color(srgb ", ColorSpaceTag::Hsl),
    ("hwb", "color(srgb ", ColorSpaceTag::Hwb),
];

type ColorSpace = (&'static str, &'static str, ColorSpaceTag);

fn space_named(name: &str) -> Option<ColorSpace> {
    SPACES.iter().find(|space| space.0 == name).copied()
}

pub fn is_interpolation_space(name: &str) -> bool {
    space_named(name).is_some()
}

pub fn is_polar_space(name: &str) -> bool {
    space_named(name).is_some_and(|space| {
        matches!(
            space.2,
            ColorSpaceTag::Hsl | ColorSpaceTag::Hwb | ColorSpaceTag::Lch | ColorSpaceTag::Oklch
        )
    })
}

fn is_linear_p3(space: ColorSpace) -> bool {
    space.0 == "display-p3-linear"
}

fn map_channels(color: DynamicColor, f: impl Fn([f32; 3]) -> [f32; 3]) -> DynamicColor {
    let [x, y, z, alpha] = color.components;
    let [x, y, z] = f([x, y, z]);
    DynamicColor {
        components: [x, y, z, alpha],
        ..color
    }
}

fn enter(color: DynamicColor, space: ColorSpace) -> DynamicColor {
    let converted = color.convert(space.2);
    if is_linear_p3(space) {
        map_channels(converted, |channels| {
            ColorSpaceTag::Srgb.to_linear_srgb(channels)
        })
    } else {
        converted
    }
}

fn leave(color: DynamicColor, space: ColorSpace) -> DynamicColor {
    if is_linear_p3(space) {
        map_channels(color, |channels| {
            ColorSpaceTag::Srgb.from_linear_srgb(channels)
        })
    } else {
        color
    }
}

fn components(cs: ColorSpaceTag, values: [Option<f32>; 4]) -> DynamicColor {
    let mut missing = Missing::default();
    for (index, value) in values.iter().enumerate() {
        if value.is_none() {
            missing.insert(index);
        }
    }
    DynamicColor {
        cs,
        flags: Flags::from_missing(missing),
        components: values.map(|value| value.unwrap_or(0.0)),
    }
}

fn parsed(color: &Color) -> Option<(ColorSpace, [Option<f32>; 4])> {
    let percent = |value: Option<f32>| value.map(|value| value * 100.0);
    let (space, [x, y, z], alpha) = match color {
        Color::CurrentColor => return None,
        Color::Rgba(c) => (
            space_named("srgb"),
            [c.red, c.green, c.blue].map(|value| Some(f32::from(value) / 255.0)),
            Some(c.alpha),
        ),
        Color::Hsl(c) => (
            space_named("hsl"),
            [c.hue, percent(c.saturation), percent(c.lightness)],
            c.alpha,
        ),
        Color::Hwb(c) => (
            space_named("hwb"),
            [c.hue, percent(c.whiteness), percent(c.blackness)],
            c.alpha,
        ),
        Color::Lab(c) => (space_named("lab"), [c.lightness, c.a, c.b], c.alpha),
        Color::Lch(c) => (space_named("lch"), [c.lightness, c.chroma, c.hue], c.alpha),
        Color::Oklab(c) => (space_named("oklab"), [c.lightness, c.a, c.b], c.alpha),
        Color::Oklch(c) => (
            space_named("oklch"),
            [c.lightness, c.chroma, c.hue],
            c.alpha,
        ),
        Color::ColorFunction(c) => (
            space_named(&c.color_space.to_css_string()),
            [c.c1, c.c2, c.c3],
            c.alpha,
        ),
    };
    Some((space?, [x, y, z, alpha]))
}

fn dynamic(color: &Color) -> Option<DynamicColor> {
    parsed(color).map(|(space, values)| leave(components(space.2, values), space))
}

impl Rgba {
    pub fn extended(self) -> [f32; 3] {
        let inside = [self.r, self.g, self.b].map(|channel| channel > 0.0 && channel < 1.0);
        if self.modern.is_none() || inside == [true; 3] {
            return [self.r, self.g, self.b];
        }
        let [r, g, b, _] = dynamic_of(self).convert(ColorSpaceTag::Srgb).components;
        [r, g, b]
    }
}

fn dynamic_of(color: Rgba) -> DynamicColor {
    let space = color
        .modern
        .and_then(|modern| SPACES.iter().find(|space| space.1 == modern.prefix));
    match (space, color.modern) {
        (Some(&space), Some(modern)) => {
            let [x, y, z] = std::array::from_fn(|index| {
                (!modern.missing[index]).then_some(modern.channels[index])
            });
            leave(components(space.2, [x, y, z, Some(color.a)]), space)
        }
        _ => components(
            ColorSpaceTag::Srgb,
            [color.r, color.g, color.b, color.a].map(Some),
        ),
    }
}

fn to_rgba(color: DynamicColor) -> Rgba {
    let [r, g, b, a] = color
        .convert(ColorSpaceTag::Srgb)
        .components
        .map(|value| value.clamp(0.0, 1.0));
    Rgba {
        r,
        g,
        b,
        a,
        modern: None,
    }
}

fn hue_direction(name: &str) -> Option<HueDirection> {
    Some(match name {
        "shorter" => HueDirection::Shorter,
        "longer" => HueDirection::Longer,
        "increasing" => HueDirection::Increasing,
        "decreasing" => HueDirection::Decreasing,
        _ => return None,
    })
}

pub fn is_srgb_space(name: &str) -> bool {
    name == "srgb"
}

fn mix(
    a: DynamicColor,
    b: DynamicColor,
    t: f32,
    space: ColorSpace,
    hue: Option<&str>,
) -> DynamicColor {
    let direction = hue.and_then(hue_direction).unwrap_or(HueDirection::Shorter);
    enter(a, space)
        .interpolate(enter(b, space), space.2, direction)
        .eval(t)
}

pub fn interpolate(a: Rgba, b: Rgba, t: f32, space: &str, hue: Option<&str>) -> Rgba {
    let space = space_named(space).unwrap_or(SPACES[1]);
    to_rgba(leave(
        mix(dynamic_of(a), dynamic_of(b), t, space, hue),
        space,
    ))
}

fn convert(color: Color) -> ColorValue {
    let Some((space, values)) = parsed(&color) else {
        return ColorValue::Current;
    };
    let legacy = matches!(color, Color::Rgba(_) | Color::Hsl(_) | Color::Hwb(_));
    let [x, y, z, _] = values.map(|value| value.unwrap_or(0.0));
    ColorValue::Rgba(Rgba {
        modern: (!legacy).then_some(Modern {
            prefix: space.1,
            channels: [x, y, z],
            missing: [
                values[0].is_none(),
                values[1].is_none(),
                values[2].is_none(),
            ],
        }),
        ..to_rgba(leave(components(space.2, values), space))
    })
}

type Channel = (&'static str, f32);

fn relative_space(input: &mut Parser, name: &str) -> Result<(ColorSpace, [Channel; 3]), Fail> {
    let (space, channels) = match name {
        "rgb" | "rgba" => ("srgb", [("r", 255.0), ("g", 255.0), ("b", 255.0)]),
        "hsl" | "hsla" => ("hsl", [("h", 0.0), ("s", 100.0), ("l", 100.0)]),
        "hwb" => ("hwb", [("h", 0.0), ("w", 100.0), ("b", 100.0)]),
        "lab" => ("lab", [("l", 100.0), ("a", 125.0), ("b", 125.0)]),
        "lch" => ("lch", [("l", 100.0), ("c", 150.0), ("h", 0.0)]),
        "oklab" => ("oklab", [("l", 1.0), ("a", 0.4), ("b", 0.4)]),
        "oklch" => ("oklch", [("l", 1.0), ("c", 0.4), ("h", 0.0)]),
        "color" => {
            let space = space_named(&input.expect_ident()?.to_ascii_lowercase())
                .filter(|space| space.1.starts_with("color(") && !is_polar_space(space.0))
                .ok_or_else(fail)?;
            let names = if space.0.starts_with("xyz") {
                ["x", "y", "z"]
            } else {
                ["r", "g", "b"]
            };
            return Ok((space, names.map(|name| (name, 1.0))));
        }
        _ => return Err(fail()),
    };
    Ok((space_named(space).ok_or_else(fail)?, channels))
}

fn with_channels(text: &str, channels: [(&str, Option<f32>); 4]) -> String {
    let is_word = |ch: char| ch.is_alphanumeric() || matches!(ch, '-' | '_' | '.' | '%' | '#');
    let mut out = String::with_capacity(text.len());
    let mut depth = 0;
    let mut rest = text;
    while let Some(first) = rest.chars().next() {
        let end = rest
            .find(|ch| is_word(ch) != is_word(first))
            .unwrap_or(rest.len());
        let (run, after) = rest.split_at(end);
        match channels
            .iter()
            .find(|(name, _)| run.eq_ignore_ascii_case(name))
        {
            Some((_, None)) if depth == 0 => out.push_str("none"),
            Some((_, value)) => out.push_str(&value.unwrap_or(0.0).to_string()),
            None => out.push_str(run),
        }
        depth += run.matches('(').count();
        depth -= run.matches(')').count();
        rest = after;
    }
    out
}

fn relative_component(input: &mut Parser, range: f32) -> Result<Option<f32>, Fail> {
    if input
        .try_parse(|inner| inner.expect_ident_matching("none"))
        .is_ok()
    {
        return Ok(None);
    }
    match term(input, &crate::style::NO_UNITS)? {
        Term::Num(value) => Ok(Some(value)),
        Term::Angle(degrees) if range == 0.0 => Ok(Some(degrees)),
        Term::Len(len) if range != 0.0 && len.px == 0.0 && len.expr == 0 => {
            Ok(Some(len.pct / 100.0 * range))
        }
        _ => Err(fail()),
    }
}

fn relative_color(input: &mut Parser, current: Rgba, dark: bool) -> Result<Rgba, Fail> {
    let name = input.expect_function()?.to_ascii_lowercase();
    input.parse_nested_block(|input| {
        input.expect_ident_matching("from")?;
        let origin = color_operand(input, current, dark)?;
        let (space, channels) = relative_space(input, &name)?;
        let unit = if name.starts_with("rgb") { 255.0 } else { 1.0 };
        let entered = enter(origin, space);
        let channel = |index: usize| {
            (!entered.flags.missing().contains(index)).then_some(entered.components[index])
        };
        let start = input.position();
        while input.next().is_ok() {}
        let text = with_channels(
            input.slice_from(start),
            [
                (channels[0].0, channel(0).map(|value| value * unit)),
                (channels[1].0, channel(1).map(|value| value * unit)),
                (channels[2].0, channel(2).map(|value| value * unit)),
                ("alpha", channel(3)),
            ],
        );
        let values = whole(&text, |input| {
            let mut values = [None; 4];
            for (value, (_, range)) in values.iter_mut().zip(channels) {
                *value = relative_component(input, range)?.map(|value| value / unit);
            }
            values[3] = if input.try_parse(|inner| inner.expect_delim('/')).is_ok() {
                relative_component(input, 1.0)?.map(|alpha| alpha.clamp(0.0, 1.0))
            } else {
                channel(3)
            };
            Ok(values)
        })
        .ok_or_else(fail)?;
        Ok(modern(
            components(space.2, values),
            space,
            [0, 1, 2].map(|index: usize| values[index].is_none()),
        ))
    })
}

fn color_operand(input: &mut Parser, current: Rgba, dark: bool) -> Result<DynamicColor, Fail> {
    if let Ok(color) = input.try_parse(Color::parse) {
        return Ok(dynamic(&color).unwrap_or_else(|| dynamic_of(current)));
    }
    color_term(input, current, dark).map(|color| dynamic_of(color.resolve(current)))
}

fn mix_part(
    input: &mut Parser,
    current: Rgba,
    dark: bool,
) -> Result<(DynamicColor, Option<f32>), Fail> {
    let mut percentage = input.try_parse(mix_percentage).ok();
    let color = color_operand(input, current, dark)?;
    if percentage.is_none() {
        percentage = input.try_parse(mix_percentage).ok();
    }
    Ok((color, percentage))
}

fn mix_percentage(input: &mut Parser) -> Result<f32, Fail> {
    if let Ok(fraction) = input.try_parse(Parser::expect_percentage) {
        return Ok(fraction);
    }
    match term(input, &crate::style::NO_UNITS)? {
        Term::Len(len) if len.px == 0.0 && len.expr == 0 => Ok(len.pct / 100.0),
        _ => Err(fail()),
    }
}

fn color_mix(input: &mut Parser, current: Rgba, dark: bool) -> Result<Rgba, Fail> {
    input.expect_ident_matching("in")?;
    let name = input.expect_ident()?.to_ascii_lowercase();
    let space = space_named(&name).ok_or_else(fail)?;
    let hue = input
        .try_parse(|i| {
            let method = i.expect_ident()?.to_ascii_lowercase();
            i.expect_ident_matching("hue")?;
            Ok::<_, Fail>(method)
        })
        .ok();
    input.expect_comma()?;
    let (first, p1) = mix_part(input, current, dark)?;
    input.expect_comma()?;
    let (second, p2) = mix_part(input, current, dark)?;
    let (p1, p2) = match (p1, p2) {
        (None, None) => (0.5, 0.5),
        (Some(a), None) => (a, 1.0 - a),
        (None, Some(b)) => (1.0 - b, b),
        (Some(a), Some(b)) => (a, b),
    };
    let total = p1 + p2;
    if total <= 0.0 {
        return Err(fail());
    }
    let mut mixed = mix(first, second, p2 / total, space, hue.as_deref());
    mixed.components[3] *= total.min(1.0);
    Ok(modern(mixed, space, [false; 3]))
}

fn modern(color: DynamicColor, space: ColorSpace, missing: [bool; 3]) -> Rgba {
    let srgb = leave(color, space).convert(ColorSpaceTag::Srgb);
    let polar = matches!(space.2, ColorSpaceTag::Hsl | ColorSpaceTag::Hwb);
    let [x, y, mut z, _] = if polar { srgb } else { color }.components;
    if matches!(space.2, ColorSpaceTag::Lch | ColorSpaceTag::Oklch) {
        z = z.rem_euclid(360.0);
    }
    Rgba {
        modern: Some(Modern {
            prefix: space.1,
            channels: [x, y, z],
            missing: missing.map(|missing| missing && !polar),
        }),
        ..to_rgba(srgb)
    }
}

fn linear(channel: f32) -> f32 {
    if channel <= 0.040_45 {
        channel / 12.92
    } else {
        ((channel + 0.055) / 1.055).powf(2.4)
    }
}

pub(crate) fn luminance(color: Rgba) -> f32 {
    0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b)
}

pub(crate) fn with_luminance(color: Rgba, target: f32) -> Rgba {
    let own = luminance(color);
    let [r, g, b] = if own > 0.0 {
        [color.r, color.g, color.b].map(|channel| linear(channel) * target / own)
    } else {
        [1.204_8, 0.948_3, 0.908_9].map(|channel| channel * target)
    };
    let gamma = |value: f32| {
        let value = value.clamp(0.0, 1.0);
        if value <= 0.003_130_8 {
            value * 12.92
        } else {
            1.055 * value.powf(1.0 / 2.4) - 0.055
        }
    };
    Rgba {
        r: gamma(r),
        g: gamma(g),
        b: gamma(b),
        a: color.a,
        modern: None,
    }
}

pub(crate) fn system_color(name: &str, dark: bool) -> Option<Rgba> {
    let name = name.to_ascii_lowercase();
    let name = match name.as_str() {
        "activecaption" | "appworkspace" | "background" | "inactivecaption" | "infobackground"
        | "menu" | "scrollbar" | "window" => "canvas",
        "captiontext" | "infotext" | "menutext" | "windowtext" => "canvastext",
        "buttonhighlight" | "buttonshadow" | "threedface" => "buttonface",
        "activeborder" | "inactiveborder" | "threeddarkshadow" | "threedhighlight"
        | "threedlightshadow" | "threedshadow" | "windowframe" => "buttonborder",
        "inactivecaptiontext" => "graytext",
        other => other,
    };
    if dark {
        let dark = match name {
            "canvas" => Some(Rgba::rgb8(18, 18, 18)),
            "field" => Some(Rgba::rgb8(59, 59, 59)),
            "canvastext" | "fieldtext" | "buttontext" | "buttonborder" => {
                Some(Rgba::rgb8(255, 255, 255))
            }
            "buttonface" => Some(Rgba::rgb8(107, 107, 107)),
            "linktext" => Some(Rgba::rgb8(158, 158, 255)),
            "visitedtext" => Some(Rgba::rgb8(208, 173, 240)),
            "selecteditem" => Some(Rgba::rgb8(153, 200, 255)),
            "selecteditemtext" => Some(Rgba::rgb8(59, 59, 59)),
            _ => None,
        };
        if dark.is_some() {
            return dark;
        }
    }
    Some(match name {
        "canvas" | "field" => Rgba::rgb8(255, 255, 255),
        "canvastext" | "fieldtext" | "buttontext" | "buttonborder" => Rgba::rgb8(0, 0, 0),
        "buttonface" => Rgba::rgb8(239, 239, 239),
        "graytext" => Rgba::rgb8(128, 128, 128),
        "linktext" => Rgba::rgb8(0, 0, 238),
        "visitedtext" => Rgba::rgb8(85, 26, 139),
        "activetext" => Rgba::rgb8(255, 0, 0),
        "highlight" => Rgba {
            a: 0.6,
            ..Rgba::rgb8(128, 188, 254)
        },
        "highlighttext" | "selecteditemtext" | "marktext" => Rgba::rgb8(0, 0, 0),
        "selecteditem" => Rgba {
            a: 0.4,
            ..Rgba::rgb8(51, 181, 229)
        },
        "accentcolor" => Rgba::rgb8(0, 117, 255),
        "accentcolortext" => Rgba::rgb8(255, 255, 255),
        "mark" => Rgba::rgb8(255, 255, 0),
        _ => return crate::apple::color(name, dark),
    })
}

pub fn color(value: &str, current: Rgba, dark: bool) -> Option<ColorValue> {
    let folded = fold_math(value.trim());
    let value = folded.as_ref();
    whole(value, |input| color_term(input, current, dark))
}

fn color_term(input: &mut Parser, current: Rgba, dark: bool) -> Result<ColorValue, Fail> {
    let state = input.state();
    match input.next()?.clone() {
        Token::Ident(name) => {
            if let Some(rgba) = system_color(&name, dark) {
                return Ok(ColorValue::Rgba(rgba));
            }
        }
        Token::Function(name) if name.eq_ignore_ascii_case("color-mix") => {
            return input
                .parse_nested_block(|inner| color_mix(inner, current, dark))
                .map(ColorValue::Rgba);
        }
        Token::Function(name) if name.eq_ignore_ascii_case("light-dark") => {
            return input.parse_nested_block(|inner| {
                let light = color_term(inner, current, dark)?;
                inner.expect_comma()?;
                let night = color_term(inner, current, dark)?;
                Ok(if dark { night } else { light })
            });
        }
        _ => {}
    }
    input.reset(&state);
    if let Ok(rgba) = input.try_parse(|inner| relative_color(inner, current, dark)) {
        return Ok(ColorValue::Rgba(rgba));
    }
    Color::parse(input).map(convert).map_err(|_| fail())
}

pub fn position(value: &str, units: &Units) -> Option<[Len; 2]> {
    let percent = |pct: f32| Len {
        px: 0.0,
        pct,
        expr: 0,
    };
    let component = |word: &str| -> Option<(Len, Option<bool>)> {
        match word {
            "left" => Some((percent(0.0), Some(true))),
            "right" => Some((percent(100.0), Some(true))),
            "top" => Some((percent(0.0), Some(false))),
            "bottom" => Some((percent(100.0), Some(false))),
            "center" => Some((percent(50.0), None)),
            _ => length(word, units).map(|len| (len, None)),
        }
    };
    match words(value).as_slice() {
        [only] => {
            let (len, horizontal) = component(only)?;
            Some(if horizontal == Some(false) {
                [percent(50.0), len]
            } else {
                [len, percent(50.0)]
            })
        }
        [first, second] => {
            let (a, a_axis) = component(first)?;
            let (b, b_axis) = component(second)?;
            match (a_axis, b_axis) {
                (Some(false), Some(false)) | (Some(true), Some(true)) => None,
                (Some(false), _) | (_, Some(true)) => Some([b, a]),
                _ => Some([a, b]),
            }
        }
        parts if parts.len() <= 4 => {
            let mut groups: Vec<(&str, Option<Len>)> = Vec::new();
            for word in parts {
                if matches!(*word, "left" | "right" | "top" | "bottom" | "center") {
                    groups.push((word, None));
                } else {
                    let last = groups.last_mut()?;
                    if last.1.is_some() || last.0 == "center" {
                        return None;
                    }
                    last.1 = Some(length(word, units)?);
                }
            }
            let edge = |(word, offset): (&str, Option<Len>)| -> (Len, Option<bool>) {
                let offset = offset.unwrap_or(percent(0.0));
                let far = Len {
                    px: -offset.px,
                    pct: 100.0 - offset.pct,
                    expr: 0,
                };
                match word {
                    "left" => (offset, Some(true)),
                    "right" => (far, Some(true)),
                    "top" => (offset, Some(false)),
                    "bottom" => (far, Some(false)),
                    _ => (percent(50.0), None),
                }
            };
            let [first, second] = groups[..] else {
                return None;
            };
            let ((a, a_axis), (b, b_axis)) = (edge(first), edge(second));
            match (a_axis, b_axis) {
                (Some(false), Some(false)) | (Some(true), Some(true)) => None,
                (Some(false), _) | (_, Some(true)) => Some([b, a]),
                _ => Some([a, b]),
            }
        }
        _ => None,
    }
}

pub fn to_oklab(color: Rgba) -> [f32; 3] {
    let [l, a, b, _] = dynamic_of(color).convert(ColorSpaceTag::Oklab).components;
    [l, a, b]
}

pub fn from_oklab(lab: [f32; 3], alpha: f32) -> Rgba {
    let [l, a, b] = lab;
    Rgba {
        modern: Some(Modern {
            prefix: "oklab(",
            channels: lab,
            missing: [false; 3],
        }),
        ..to_rgba(components(ColorSpaceTag::Oklab, [l, a, b, alpha].map(Some)))
    }
}
