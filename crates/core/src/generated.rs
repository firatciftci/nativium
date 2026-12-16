use std::rc::Rc;

use cssparser::{ParseError, Parser, Token};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Item {
    Text(Rc<str>),
    Attr(Rc<str>),
    Counter(Rc<str>, Rc<str>),
    Counters(Rc<str>, Rc<str>, Rc<str>),
    OpenQuote,
    CloseQuote,
    NoOpenQuote,
    NoCloseQuote,
    Image(Option<Rc<str>>),
}

impl Item {
    pub fn is_ordered(&self) -> bool {
        !matches!(self, Self::Text(_) | Self::Attr(_) | Self::Image(_))
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub enum Content {
    #[default]
    Normal,
    None,
    Items(Vec<Item>, Option<Vec<Item>>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ListStyle {
    None,
    Named(Rc<str>),
    Text(Rc<str>),
}

pub const IMAGE_GAP: f32 = 7.0;

#[derive(Clone, Debug, PartialEq)]
pub struct ListImage(pub crate::paint::Image);

impl Eq for ListImage {}

impl Default for ListImage {
    fn default() -> Self {
        Self(crate::paint::Image::None)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Counter {
    pub name: Rc<str>,
    pub value: i32,
}

pub type Quotes = Vec<(Rc<str>, Rc<str>)>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Marker {
    Inside,
    Outside,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Generated {
    pub content: Content,
    pub quotes: Option<Quotes>,
    pub counter_reset: Vec<Counter>,
    pub counter_increment: Vec<Counter>,
    pub counter_set: Vec<Counter>,
    pub list_style_type: ListStyle,
    pub list_style_inside: bool,
    pub list_style_image: ListImage,
    pub marker_image: Option<ListImage>,
    pub list_item: bool,
    pub marker: Option<Marker>,
}

impl Default for Generated {
    fn default() -> Self {
        Self {
            content: Content::Normal,
            quotes: None,
            counter_reset: Vec::new(),
            counter_increment: Vec::new(),
            counter_set: Vec::new(),
            list_style_type: ListStyle::Named(Rc::from("disc")),
            list_style_inside: false,
            list_style_image: ListImage::default(),
            marker_image: None,
            list_item: false,
            marker: None,
        }
    }
}

impl Generated {
    pub fn image(&self) -> Option<&Rc<str>> {
        match &self.content {
            Content::Items(items, _) => match items.as_slice() {
                [Item::Image(Some(url))] => Some(url),
                _ => None,
            },
            _ => None,
        }
    }

    pub fn inherit(parent: &Rc<Self>) -> Rc<Self> {
        let is_shared = parent.content == Content::Normal
            && !parent.has_counters()
            && !parent.list_item
            && parent.marker.is_none();
        if is_shared {
            Rc::clone(parent)
        } else {
            Rc::new(Self::inherited(parent))
        }
    }

    pub fn inherited(parent: &Self) -> Self {
        Self {
            quotes: parent.quotes.clone(),
            list_style_type: parent.list_style_type.clone(),
            list_style_inside: parent.list_style_inside,
            list_style_image: parent.list_style_image.clone(),
            ..Self::default()
        }
    }

    pub fn has_counters(&self) -> bool {
        !self.counter_reset.is_empty()
            || !self.counter_increment.is_empty()
            || !self.counter_set.is_empty()
    }
}

pub const INHERITED: [&str; 4] = [
    "quotes",
    "list-style-type",
    "list-style-position",
    "list-style-image",
];

pub fn is_longhand(name: &str) -> bool {
    INHERITED.contains(&name)
        || matches!(
            name,
            "content" | "counter-reset" | "counter-increment" | "counter-set"
        )
}

pub fn expand(value: &str) -> Option<Vec<(String, String)>> {
    let mut kind = None;
    let mut position = None;
    let mut image = None;
    let mut nones = 0;
    for part in crate::values::split_top_level(value, ' ') {
        let lower = part.to_ascii_lowercase();
        match lower.as_str() {
            "none" => nones += 1,
            "inside" | "outside" if position.is_none() => position = Some(lower),
            _ if is_image(&lower) && image.is_none() => image = Some(part.to_owned()),
            _ if kind.is_none() => kind = Some(part.to_owned()),
            _ => return None,
        }
    }
    let mut fill = |slot: &mut Option<String>| {
        if slot.is_none() && nones > 0 {
            nones -= 1;
            *slot = Some("none".to_owned());
        }
    };
    fill(&mut kind);
    fill(&mut image);
    if nones > 0 {
        return None;
    }
    Some(vec![
        (
            "list-style-type".to_owned(),
            kind.unwrap_or_else(|| "disc".to_owned()),
        ),
        (
            "list-style-position".to_owned(),
            position.unwrap_or_else(|| "outside".to_owned()),
        ),
        (
            "list-style-image".to_owned(),
            image.unwrap_or_else(|| "none".to_owned()),
        ),
    ])
}

fn is_image(value: &str) -> bool {
    value.ends_with(')')
        && [
            "url(",
            "image-set(",
            "-webkit-image-set(",
            "cross-fade(",
            "-webkit-cross-fade(",
        ]
        .iter()
        .any(|prefix| value.starts_with(prefix))
        || value.contains("gradient(")
}

type Fail = ParseError<()>;

fn ident(input: &mut Parser) -> Result<Rc<str>, Fail> {
    Ok(Rc::from(input.expect_ident()?.as_ref()))
}

fn style_arg(input: &mut Parser) -> Result<Rc<str>, Fail> {
    if input.try_parse(Parser::expect_comma).is_ok() {
        let name = ident(input)?;
        if name.eq_ignore_ascii_case("none") {
            return Ok(Rc::from("none"));
        }
        Ok(Rc::from(name.to_ascii_lowercase()))
    } else {
        Ok(Rc::from("decimal"))
    }
}

fn item(input: &mut Parser) -> Result<Item, Fail> {
    let token = input.next()?.clone();
    match token {
        Token::QuotedString(text) => Ok(Item::Text(Rc::from(text.as_ref()))),
        Token::UnquotedUrl(url) => Ok(Item::Image(Some(Rc::from(url.as_ref())))),
        Token::Ident(name) => match name.to_ascii_lowercase().as_str() {
            "open-quote" => Ok(Item::OpenQuote),
            "close-quote" => Ok(Item::CloseQuote),
            "no-open-quote" => Ok(Item::NoOpenQuote),
            "no-close-quote" => Ok(Item::NoCloseQuote),
            _ => Err(input.new_error_for_next_token()),
        },
        Token::Function(name) => {
            let lower = name.to_ascii_lowercase();
            input.parse_nested_block(|inner| match lower.as_str() {
                "attr" => {
                    let name = ident(inner)?;
                    inner.expect_exhausted()?;
                    Ok(Item::Attr(Rc::from(name.to_ascii_lowercase())))
                }
                "counter" => {
                    let name = ident(inner)?;
                    let style = style_arg(inner)?;
                    inner.expect_exhausted()?;
                    Ok(Item::Counter(name, style))
                }
                "counters" => {
                    let name = ident(inner)?;
                    inner.expect_comma()?;
                    let separator = Rc::from(inner.expect_string()?.as_ref());
                    let style = style_arg(inner)?;
                    inner.expect_exhausted()?;
                    Ok(Item::Counters(name, separator, style))
                }
                "url" => {
                    let url = inner.expect_string()?.clone();
                    while inner.next().is_ok() {}
                    Ok(Item::Image(Some(Rc::from(url.as_ref()))))
                }
                "image-set" | "linear-gradient" | "radial-gradient" => {
                    while inner.next().is_ok() {}
                    Ok(Item::Image(None))
                }
                _ => Err(inner.new_error_for_next_token()),
            })
        }
        _ => Err(input.new_error_for_next_token()),
    }
}

fn items(input: &mut Parser) -> Result<Vec<Item>, Fail> {
    let mut out = vec![item(input)?];
    while !input.is_exhausted() {
        if input.try_parse(|input| input.expect_delim('/')).is_ok() {
            break;
        }
        out.push(item(input)?);
    }
    Ok(out)
}

pub fn parse_content(value: &str) -> Option<Content> {
    let mut input = Parser::new(value);
    if let Ok(keyword) = input.try_parse(|input| {
        let name = input.expect_ident_cloned()?;
        input.expect_exhausted()?;
        Ok::<_, Fail>(name)
    }) {
        return match keyword.to_ascii_lowercase().as_str() {
            "normal" => Some(Content::Normal),
            "none" => Some(Content::None),
            _ => parse_items(value),
        };
    }
    parse_items(value)
}

fn parse_items(value: &str) -> Option<Content> {
    let mut input = Parser::new(value);
    let main = items(&mut input).ok()?;
    let alt = if input.is_exhausted() {
        None
    } else {
        let mut alt = Vec::new();
        while !input.is_exhausted() {
            match item(&mut input).ok()? {
                item @ (Item::Text(_) | Item::Attr(_) | Item::Counter(..) | Item::Counters(..)) => {
                    alt.push(item);
                }
                _ => return None,
            }
        }
        Some(alt)
    };
    Some(Content::Items(main, alt))
}

fn parse_quotes(value: &str) -> Option<Option<Quotes>> {
    let mut input = Parser::new(value);
    if let Ok(keyword) = input.try_parse(|input| {
        let name = input.expect_ident_cloned()?;
        input.expect_exhausted()?;
        Ok::<_, Fail>(name)
    }) {
        return match keyword.to_ascii_lowercase().as_str() {
            "auto" | "match-parent" => Some(None),
            "none" => Some(Some(Vec::new())),
            _ => None,
        };
    }
    let mut pairs = Vec::new();
    while !input.is_exhausted() {
        let open = input.expect_string().ok()?.as_ref().to_owned();
        let close = input.expect_string().ok()?.as_ref().to_owned();
        pairs.push((Rc::from(open), Rc::from(close)));
    }
    (!pairs.is_empty()).then_some(Some(pairs))
}

fn parse_counters(value: &str, default: i32) -> Option<Vec<Counter>> {
    let mut input = Parser::new(value);
    if input
        .try_parse(|input| {
            input.expect_ident_matching("none")?;
            input.expect_exhausted()
        })
        .is_ok()
    {
        return Some(Vec::new());
    }
    let mut out = Vec::new();
    while !input.is_exhausted() {
        let name = ident(&mut input).ok()?;
        if matches!(
            &*name.to_ascii_lowercase(),
            "none" | "initial" | "inherit" | "unset"
        ) {
            return None;
        }
        let value = input.try_parse(Parser::expect_integer).unwrap_or(default);
        out.push(Counter { name, value });
    }
    Some(out)
}

fn parse_list_style_type(value: &str) -> Option<ListStyle> {
    let mut input = Parser::new(value);
    let token = input.next().ok()?.clone();
    input.expect_exhausted().ok()?;
    match token {
        Token::QuotedString(text) => Some(ListStyle::Text(Rc::from(text.as_ref()))),
        Token::Ident(name) if name.eq_ignore_ascii_case("none") => Some(ListStyle::None),
        Token::Ident(name) => Some(ListStyle::Named(Rc::from(name.to_ascii_lowercase()))),
        _ => None,
    }
}

pub fn set(
    generated: &mut Generated,
    name: &str,
    value: &str,
    units: &crate::values::Units,
    dark: bool,
) -> bool {
    match name {
        "content" => parse_content(value).map(|content| generated.content = content),
        "quotes" => parse_quotes(value).map(|quotes| generated.quotes = quotes),
        "counter-reset" => {
            parse_counters(value, 0).map(|counters| generated.counter_reset = counters)
        }
        "counter-increment" => {
            parse_counters(value, 1).map(|counters| generated.counter_increment = counters)
        }
        "counter-set" => parse_counters(value, 0).map(|counters| generated.counter_set = counters),
        "list-style-type" => {
            parse_list_style_type(value).map(|kind| generated.list_style_type = kind)
        }
        "list-style-position" => match value.to_ascii_lowercase().as_str() {
            "inside" => Some(true),
            "outside" => Some(false),
            _ => None,
        }
        .map(|is_inside| generated.list_style_inside = is_inside),
        "list-style-image" => crate::paint::image(value, units, dark)
            .map(|image| generated.list_style_image = ListImage(image)),
        _ => None,
    }
    .is_some()
}

pub fn copy(generated: &mut Generated, name: &str, from: &Generated) {
    match name {
        "content" => generated.content = from.content.clone(),
        "quotes" => generated.quotes = from.quotes.clone(),
        "counter-reset" => generated.counter_reset = from.counter_reset.clone(),
        "counter-increment" => generated.counter_increment = from.counter_increment.clone(),
        "counter-set" => generated.counter_set = from.counter_set.clone(),
        "list-style-type" => generated.list_style_type = from.list_style_type.clone(),
        "list-style-position" => generated.list_style_inside = from.list_style_inside,
        "list-style-image" => generated.list_style_image = from.list_style_image.clone(),
        _ => {}
    }
}

pub fn quoted(text: &str) -> String {
    let mut out = String::from("\"");
    for ch in text.chars() {
        match ch {
            '"' | '\\' => {
                out.push('\\');
                out.push(ch);
            }
            '\n' => out.push_str("\\a "),
            _ => out.push(ch),
        }
    }
    out.push('"');
    out
}

fn item_css(item: &Item) -> String {
    match item {
        Item::Text(text) => quoted(text),
        Item::Attr(name) => format!("attr({name})"),
        Item::Counter(name, style) if &**style == "decimal" => format!("counter({name})"),
        Item::Counter(name, style) => format!("counter({name}, {style})"),
        Item::Counters(name, separator, style) if &**style == "decimal" => {
            format!("counters({name}, {})", quoted(separator))
        }
        Item::Counters(name, separator, style) => {
            format!("counters({name}, {}, {style})", quoted(separator))
        }
        Item::OpenQuote => "open-quote".to_owned(),
        Item::CloseQuote => "close-quote".to_owned(),
        Item::NoOpenQuote => "no-open-quote".to_owned(),
        Item::NoCloseQuote => "no-close-quote".to_owned(),
        Item::Image(Some(url)) => format!("url({})", quoted(url)),
        Item::Image(None) => "url()".to_owned(),
    }
}

fn counters_css(counters: &[Counter]) -> String {
    if counters.is_empty() {
        return "none".to_owned();
    }
    let parts: Vec<String> = counters
        .iter()
        .map(|counter| format!("{} {}", counter.name, counter.value))
        .collect();
    parts.join(" ")
}

pub fn css_value(
    generated: &Generated,
    name: &str,
    current: crate::values::Rgba,
) -> Option<String> {
    Some(match name {
        "content" => match &generated.content {
            Content::Normal => "normal".to_owned(),
            Content::None => "none".to_owned(),
            Content::Items(items, alt) => {
                let main: Vec<String> = items.iter().map(item_css).collect();
                let mut out = main.join(" ");
                if let Some(alt) = alt {
                    let alt: Vec<String> = alt.iter().map(item_css).collect();
                    out.push_str(" / ");
                    out.push_str(&alt.join(" "));
                }
                out
            }
        },
        "quotes" => match &generated.quotes {
            None => "auto".to_owned(),
            Some(pairs) if pairs.is_empty() => "none".to_owned(),
            Some(pairs) => {
                let parts: Vec<String> = pairs
                    .iter()
                    .map(|(open, close)| format!("{} {}", quoted(open), quoted(close)))
                    .collect();
                parts.join(" ")
            }
        },
        "counter-reset" => counters_css(&generated.counter_reset),
        "counter-increment" => counters_css(&generated.counter_increment),
        "counter-set" => counters_css(&generated.counter_set),
        "list-style-type" => match &generated.list_style_type {
            ListStyle::None => "none".to_owned(),
            ListStyle::Named(name) => name.to_string(),
            ListStyle::Text(text) => quoted(text),
        },
        "list-style-position" => if generated.list_style_inside {
            "inside"
        } else {
            "outside"
        }
        .to_owned(),
        "list-style-image" => crate::paint::image_css(&generated.list_style_image.0, current),
        _ => return None,
    })
}

const GREEK: [char; 24] = [
    'α', 'β', 'γ', 'δ', 'ε', 'ζ', 'η', 'θ', 'ι', 'κ', 'λ', 'μ', 'ν', 'ξ', 'ο', 'π', 'ρ', 'σ', 'τ',
    'υ', 'φ', 'χ', 'ψ', 'ω',
];

fn alphabetic(value: i32, symbols: &[char]) -> Option<String> {
    if value < 1 {
        return None;
    }
    let base = symbols.len() as i64;
    let mut value = i64::from(value);
    let mut out = Vec::new();
    while value > 0 {
        value -= 1;
        out.push(symbols[(value % base) as usize]);
        value /= base;
    }
    Some(out.iter().rev().collect())
}

fn roman(value: i32, upper: bool) -> Option<String> {
    if !(1..=3999).contains(&value) {
        return None;
    }
    const TABLE: [(i32, &str); 13] = [
        (1000, "m"),
        (900, "cm"),
        (500, "d"),
        (400, "cd"),
        (100, "c"),
        (90, "xc"),
        (50, "l"),
        (40, "xl"),
        (10, "x"),
        (9, "ix"),
        (5, "v"),
        (4, "iv"),
        (1, "i"),
    ];
    let mut value = value;
    let mut out = String::new();
    for (amount, letters) in TABLE {
        while value >= amount {
            out.push_str(letters);
            value -= amount;
        }
    }
    Some(if upper { out.to_ascii_uppercase() } else { out })
}

fn decimal(value: i32, width: usize) -> String {
    let digits = format!("{:0width$}", value.unsigned_abs(), width = width);
    if value < 0 {
        format!("-{digits}")
    } else {
        digits
    }
}

fn symbol(style: &str) -> Option<&'static str> {
    Some(match style {
        "disc" => "\u{2022}",
        "circle" => "\u{25E6}",
        "square" => "\u{25A0}",
        "disclosure-open" => "\u{25BE}",
        "disclosure-closed" => "\u{25B8}",
        _ => return None,
    })
}

pub fn is_symbol(style: &str) -> bool {
    symbol(style).is_some()
}

pub fn is_disclosure(style: &str) -> bool {
    style.starts_with("disclosure-")
}

pub fn snap(value: f32) -> f32 {
    crate::device::floor_unit(value)
}

pub fn symbol_size(style: &str, font_size: f32, ascent: f32) -> f32 {
    if is_disclosure(style) {
        snap(font_size * 0.66)
    } else {
        let scale = crate::device::scale();
        let third = ((ascent * scale).round() * 2.0 / 3.0).floor();
        (((third + 1.0) / 2.0).floor() + 2.0) / scale
    }
}

pub fn symbol_offset(style: &str, font_size: f32, ascent: f32) -> f32 {
    if is_disclosure(style) {
        snap(font_size * 0.66)
    } else {
        let scale = crate::device::scale();
        ((ascent * scale).round() * 2.0 / 3.0).floor() / scale
    }
}

impl Generated {
    pub fn symbol(&self) -> Option<&str> {
        match (&self.content, &self.list_style_type) {
            (Content::Normal, ListStyle::Named(name))
                if is_symbol(name) && self.marker_image.is_none() =>
            {
                Some(name)
            }
            _ => None,
        }
    }
}

pub fn format(value: i32, style: &str) -> String {
    if style == "none" {
        return String::new();
    }
    if let Some(symbol) = symbol(style) {
        return symbol.to_owned();
    }
    let latin: Vec<char> = ('a'..='z').collect();
    match style {
        "decimal-leading-zero" => Some(decimal(value, 2)),
        "lower-alpha" | "lower-latin" => alphabetic(value, &latin),
        "upper-alpha" | "upper-latin" => alphabetic(value, &latin).map(|text| text.to_uppercase()),
        "lower-greek" => alphabetic(value, &GREEK),
        "lower-roman" => roman(value, false),
        "upper-roman" => roman(value, true),
        _ => None,
    }
    .unwrap_or_else(|| decimal(value, 1))
}

pub fn marker_text(kind: &ListStyle, value: i32) -> String {
    match kind {
        ListStyle::None => String::new(),
        ListStyle::Text(text) => text.to_string(),
        ListStyle::Named(name) if symbol(name).is_some() => format!("{} ", format(value, name)),
        ListStyle::Named(name) => format!("{}. ", format(value, name)),
    }
}

pub const AUTO_QUOTES: [(&str, &str); 2] = [("\u{201C}", "\u{201D}"), ("\u{2018}", "\u{2019}")];
