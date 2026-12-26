use cssparser::ToCss;
use cssparser::{
    AtRuleParser, CowRcStr, DeclarationParser, Delimiter, ParseError, Parser, ParserState,
    QualifiedRuleParser, RuleBodyItemParser, RuleBodyParser, StyleSheetParser, Token,
    parse_important,
};
use selectors::parser::{Component, ParseRelative, Selector, SelectorList};

use crate::container::{self, ContainerQuery};
use crate::font::{self, FontFace};
use crate::motion::{self, Keyframes};
use crate::select::{Impl, Name, SelectorParser};

#[derive(Debug, Clone)]
pub struct Declaration {
    pub name: String,
    pub value: String,
    pub important: bool,
    pub longhands: std::cell::OnceCell<Option<Vec<(String, String)>>>,
}

#[derive(Debug, Clone)]
pub enum Key {
    Class(String),
    Tag(Vec<String>),
    Attribute(String),
    State(u32),
    None,
}

#[derive(Debug, Clone)]
pub struct Rule {
    pub selectors: Vec<Selector<Impl>>,
    pub keys: Vec<Key>,
    pub declarations: Vec<Declaration>,
    pub layer: Option<Vec<String>>,
    pub media: Vec<String>,
    pub containers: Vec<Vec<ContainerQuery>>,
    pub starting: bool,
    pub revalidate: bool,
    pub scopes: Vec<std::rc::Rc<Scope>>,
}

#[derive(Debug)]
pub struct Scope {
    pub start: Option<Vec<Selector<Impl>>>,
    pub end: Vec<Selector<Impl>>,
}

#[derive(Debug, Clone)]
pub struct Registration {
    pub syntax: String,
    pub inherits: bool,
    pub initial: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct Sheet {
    pub rules: Vec<Rule>,
    pub layers: Vec<Vec<String>>,
    pub properties: Vec<(String, Registration)>,
    pub font_faces: Vec<FontFace>,
    pub keyframes: Vec<Keyframes>,
    pub feature_values: Vec<FeatureValues>,
    pub palette_values: Vec<(String, Vec<String>, std::rc::Rc<crate::palette::Values>)>,
    pub pages: Vec<PageRule>,
    pub position_tries: Vec<(String, Vec<Declaration>)>,
    pub view_transitions: Vec<ViewTransitionRule>,
    pub owner: Option<crate::tree::NodeId>,
}

#[derive(Debug, Clone, Default)]
pub struct ViewTransitionRule {
    pub media: Vec<String>,
    pub navigation: bool,
    pub types: Vec<String>,
}

fn view_transition_types(value: &str) -> Option<Vec<String>> {
    let parts: Vec<&str> = value.split_whitespace().collect();
    if let [single] = parts.as_slice()
        && single.eq_ignore_ascii_case("none")
    {
        return Some(Vec::new());
    }
    let valid = !parts.is_empty()
        && parts.iter().all(|part| {
            let lower = part.to_ascii_lowercase();
            Parser::new(part)
                .parse_entirely(|input| {
                    input
                        .expect_ident()
                        .map(|_| ())
                        .map_err(ParseError::<()>::from)
                })
                .is_ok()
                && !lower.starts_with("-ua-")
                && !matches!(
                    lower.as_str(),
                    "none"
                        | "initial"
                        | "inherit"
                        | "unset"
                        | "revert"
                        | "revert-layer"
                        | "default"
                )
        });
    valid.then(|| parts.into_iter().map(str::to_owned).collect())
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PageSelector {
    pub name: Option<String>,
    pub first: bool,
    pub left: bool,
    pub right: bool,
}

impl PageSelector {
    pub fn specificity(&self) -> u32 {
        (u32::from(self.name.is_some()) << 16)
            + (u32::from(self.first) << 8)
            + u32::from(self.left)
            + u32::from(self.right)
    }
}

#[derive(Debug, Clone)]
pub struct PageRule {
    pub selectors: Vec<PageSelector>,
    pub media: Vec<String>,
    pub declarations: Vec<Declaration>,
    pub margins: Vec<(&'static str, Vec<Declaration>)>,
}

pub const MARGIN_BOXES: [&str; 16] = [
    "top-left-corner",
    "top-left",
    "top-center",
    "top-right",
    "top-right-corner",
    "right-top",
    "right-middle",
    "right-bottom",
    "bottom-right-corner",
    "bottom-right",
    "bottom-center",
    "bottom-left",
    "bottom-left-corner",
    "left-bottom",
    "left-middle",
    "left-top",
];

enum PageItem {
    Declaration(Declaration),
    Margin(&'static str, Vec<Declaration>),
}

struct PageBody;

impl<'i> DeclarationParser<'i> for PageBody {
    type Declaration = PageItem;
    type Error = ();

    fn parse_value(
        &mut self,
        name: CowRcStr<'i>,
        input: &mut Parser<'i>,
        start: &ParserState,
    ) -> Result<PageItem, Fail<'i>> {
        Declarations
            .parse_value(name, input, start)
            .map(PageItem::Declaration)
    }
}

impl<'i> AtRuleParser<'i> for PageBody {
    type Prelude = &'static str;
    type AtRule = PageItem;
    type Error = ();

    fn parse_prelude(
        &mut self,
        name: CowRcStr<'i>,
        input: &mut Parser<'i>,
    ) -> Result<&'static str, Fail<'i>> {
        input
            .expect_exhausted()
            .map_err(|_| ParseError::custom(()))?;
        MARGIN_BOXES
            .iter()
            .find(|known| name.eq_ignore_ascii_case(known))
            .copied()
            .ok_or_else(|| ParseError::custom(()))
    }

    fn parse_block(
        &mut self,
        prelude: &'static str,
        _start: &ParserState,
        input: &mut Parser<'i>,
    ) -> Result<PageItem, Fail<'i>> {
        Ok(PageItem::Margin(prelude, parse_declarations(input)))
    }
}

impl<'i> QualifiedRuleParser<'i> for PageBody {
    type Prelude = ();
    type QualifiedRule = PageItem;
    type Error = ();
}

impl<'i> RuleBodyItemParser<'i, PageItem, ()> for PageBody {
    fn parse_declarations(&self) -> bool {
        true
    }

    fn parse_qualified(&self) -> bool {
        false
    }
}

fn page_selector<'i>(input: &mut Parser<'i>) -> Result<PageSelector, Fail<'i>> {
    let mut selector = PageSelector {
        name: input
            .try_parse(|i| i.expect_ident().map(|name| name.to_string()))
            .ok(),
        ..PageSelector::default()
    };
    while input.try_parse(|i| i.expect_colon().map(|_| ())).is_ok() {
        let ident = input.expect_ident()?.to_ascii_lowercase();
        let slot = match ident.as_str() {
            "first" => &mut selector.first,
            "left" => &mut selector.left,
            "right" => &mut selector.right,
            _ => return Err(ParseError::custom(())),
        };
        *slot = true;
    }
    if selector.name.is_none() && selector.specificity() == 0 {
        return Err(ParseError::custom(()));
    }
    Ok(selector)
}

#[derive(Debug, Clone, Default)]
pub struct FeatureValues {
    pub families: Vec<String>,
    pub values: Vec<(u8, String, Vec<u32>)>,
}

const FEATURE_BLOCKS: [(&str, u8); 6] = [
    ("stylistic", 0),
    ("swash", 2),
    ("ornaments", 3),
    ("annotation", 4),
    ("styleset", 5),
    ("character-variant", 6),
];

fn feature_families(input: &mut Parser) -> Result<Vec<String>, ParseError<()>> {
    input.parse_comma_separated(|item| {
        if let Ok(name) = item.try_parse(|i| i.expect_string().map(|s| s.to_string())) {
            return Ok(name.to_lowercase());
        }
        let mut words = vec![item.expect_ident()?.to_string()];
        while let Ok(word) = item.try_parse(|i| i.expect_ident().map(|s| s.to_string())) {
            words.push(word);
        }
        Ok(words.join(" ").to_lowercase())
    })
}

fn named_numbers(input: &mut Parser, kind: u8) -> Option<Vec<(String, Vec<u32>)>> {
    let mut out = Vec::new();
    while !input.is_exhausted() {
        let entry = input.parse_until_after(Delimiter::Semicolon, |item| {
            let name = item.expect_ident()?.to_string();
            item.expect_colon()?;
            let mut numbers = Vec::new();
            while !item.is_exhausted() {
                match *item.next()? {
                    Token::Number {
                        int_value: Some(value),
                        has_sign: false,
                        ..
                    } if value >= 0 => numbers.push(value as u32),
                    _ => return Err(ParseError::custom(())),
                }
            }
            Ok::<_, ParseError<()>>((name, numbers))
        });
        let (name, numbers) = entry.ok()?;
        let fits = match kind {
            5 => !numbers.is_empty(),
            6 => (1..=2).contains(&numbers.len()),
            _ => numbers.len() == 1,
        };
        if !fits {
            return None;
        }
        out.push((name, numbers));
    }
    Some(out)
}

fn feature_values(families: Vec<String>, input: &mut Parser) -> FeatureValues {
    let mut out = FeatureValues {
        families,
        values: Vec::new(),
    };
    while let Ok(token) = input.next() {
        let Token::AtKeyword(name) = token.clone() else {
            continue;
        };
        let kind = FEATURE_BLOCKS
            .iter()
            .find(|(known, _)| name.eq_ignore_ascii_case(known))
            .map(|(_, kind)| *kind);
        if input.expect_curly_bracket_block().is_err() {
            continue;
        }
        let Some(kind) = kind else {
            continue;
        };
        let declarations = input
            .parse_nested_block(|inner| Ok::<_, ParseError<()>>(named_numbers(inner, kind)))
            .ok()
            .flatten()
            .unwrap_or_default();
        for (name, numbers) in declarations {
            out.values.push((kind, name, numbers));
        }
    }
    out
}

pub type Supports<'a> = &'a dyn Fn(&str, &str) -> bool;

type Fail<'i> = ParseError<()>;

fn rest_of_value(input: &mut Parser) -> Result<(String, bool), ParseError<()>> {
    let start = input.position();
    input.parse_until_before(Delimiter::Bang, |inner| {
        while inner.next_including_whitespace_and_comments().is_ok() {}
        Ok::<(), ParseError<()>>(())
    })?;
    let value = strip_comments(input.slice_from(start)).trim().to_owned();
    let important = input.try_parse(parse_important).is_ok();
    input.expect_exhausted()?;
    Ok((value, important))
}

fn strip_comments(text: &str) -> std::borrow::Cow<'_, str> {
    if !text.contains("/*") {
        return std::borrow::Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    let mut quote: Option<char> = None;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match quote {
            Some(q) => {
                out.push(c);
                if c == '\\' {
                    if let Some(escaped) = chars.next() {
                        out.push(escaped);
                    }
                } else if c == q {
                    quote = None;
                }
            }
            None if c == '"' || c == '\'' => {
                quote = Some(c);
                out.push(c);
            }
            None if c == '/' && chars.peek() == Some(&'*') => {
                chars.next();
                let mut previous = ' ';
                for inner in chars.by_ref() {
                    if previous == '*' && inner == '/' {
                        break;
                    }
                    previous = inner;
                }
            }
            None => out.push(c),
        }
    }
    std::borrow::Cow::Owned(out)
}

struct Declarations;

impl<'i> DeclarationParser<'i> for Declarations {
    type Declaration = Declaration;
    type Error = ();

    fn parse_value(
        &mut self,
        name: CowRcStr<'i>,
        input: &mut Parser<'i>,
        _start: &ParserState,
    ) -> Result<Declaration, Fail<'i>> {
        let (value, important) = rest_of_value(input)?;
        let name = if name.starts_with("--") {
            name.to_string()
        } else {
            name.to_ascii_lowercase()
        };
        Ok(Declaration {
            name,
            value,
            important,
            longhands: std::cell::OnceCell::new(),
        })
    }
}

impl<'i> AtRuleParser<'i> for Declarations {
    type Prelude = ();
    type AtRule = Declaration;
    type Error = ();
}

impl<'i> QualifiedRuleParser<'i> for Declarations {
    type Prelude = ();
    type QualifiedRule = Declaration;
    type Error = ();
}

impl<'i> RuleBodyItemParser<'i, Declaration, ()> for Declarations {
    fn parse_declarations(&self) -> bool {
        true
    }

    fn parse_qualified(&self) -> bool {
        false
    }
}

pub fn parse_declarations(input: &mut Parser) -> Vec<Declaration> {
    let mut parser = Declarations;
    RuleBodyParser::new(input, &mut parser)
        .filter_map(Result::ok)
        .collect()
}

pub fn parse_style_attribute(css: &str) -> Vec<Declaration> {
    parse_declarations(&mut Parser::new(css))
}

pub fn absolutize(css: &str, base: Option<&url::Url>) -> Option<String> {
    let mut edits = Vec::new();
    find_urls(&mut Parser::new(css), base.cloned(), false, &mut edits);
    if edits.is_empty() {
        return None;
    }
    let mut out = String::with_capacity(css.len());
    let mut at = 0;
    for (start, end, text) in edits {
        out.push_str(&css[at..start]);
        out.push_str(&text);
        at = end;
    }
    out.push_str(&css[at..]);
    Some(out)
}

fn find_urls(
    input: &mut Parser,
    mut base: Option<url::Url>,
    in_image_set: bool,
    edits: &mut Vec<(usize, usize, String)>,
) {
    loop {
        let start = input.position().byte_index();
        let Ok(token) = input.next_including_whitespace_and_comments().cloned() else {
            return;
        };
        let written = match token {
            Token::UnquotedUrl(url) => url.to_string(),
            Token::QuotedString(url) if in_image_set => url.to_string(),
            Token::Function(name) if name.eq_ignore_ascii_case("url") => {
                let written = input.parse_nested_block(|inner| {
                    let url = inner.expect_string()?.to_string();
                    inner.expect_exhausted()?;
                    Ok::<_, ParseError<()>>(url)
                });
                let Ok(written) = written else { continue };
                written
            }
            Token::AtKeyword(name) if &*name == "-sn-base" => {
                let own = input.try_parse(|input| {
                    let own = input.expect_string()?.to_string();
                    input.expect_semicolon()?;
                    Ok::<_, ParseError<()>>(own)
                });
                if let Ok(own) = own {
                    base = url::Url::parse(&own).ok();
                    edits.push((start, input.position().byte_index(), String::new()));
                }
                continue;
            }
            Token::Function(_)
            | Token::ParenthesisBlock
            | Token::SquareBracketBlock
            | Token::CurlyBracketBlock => {
                let is_image_set = matches!(&token, Token::Function(name)
                    if name.eq_ignore_ascii_case("image-set")
                        || name.eq_ignore_ascii_case("-webkit-image-set"));
                let _ = input.parse_nested_block(|inner| {
                    find_urls(inner, base.clone(), is_image_set, edits);
                    Ok::<_, ParseError<()>>(())
                });
                continue;
            }
            _ => continue,
        };
        if written.is_empty() || written.starts_with('#') {
            continue;
        }
        if let Some(resolved) = base.as_ref().and_then(|base| base.join(&written).ok()) {
            edits.push((
                start,
                input.position().byte_index(),
                format!("url(\"{resolved}\")"),
            ));
        }
    }
}

enum Prelude {
    Media(String),
    Container(Vec<ContainerQuery>),
    Supports(bool),
    Layer(Vec<Vec<String>>),
    Property(String),
    FontFace,
    FontFeatureValues(Vec<String>),
    FontPaletteValues(String),
    PositionTry(String),
    Keyframes(String),
    Namespace(Option<String>, String),
    Page(Vec<PageSelector>),
    StartingStyle,
    ViewTransition,
    Scope(Option<String>, Option<String>),
    Owner(crate::tree::NodeId),
    Skip,
}

struct SheetParser<'s> {
    sheet: &'s mut Sheet,
    supports: Supports<'s>,
    layer: Vec<String>,
    media: Vec<String>,
    containers: Vec<Vec<ContainerQuery>>,
    anonymous: u32,
    starting: bool,
    selectors: SelectorParser,
    parents: Vec<String>,
    scopes: Vec<std::rc::Rc<Scope>>,
}

impl SheetParser<'_> {
    fn register_layer(&mut self, path: Vec<String>) {
        for depth in 1..=path.len() {
            let prefix = &path[..depth];
            if !self.sheet.layers.iter().any(|known| known == prefix) {
                self.sheet.layers.push(prefix.to_vec());
            }
        }
    }

    fn nested(&mut self, input: &mut Parser) {
        let Some(parent) = self.parents.last().cloned() else {
            let mut items = StyleSheetParser::new(input, self);
            while items.next().is_some() {}
            return;
        };
        let index = self.sheet.rules.len();
        let declarations = self.body(input);
        if declarations.is_empty() {
            return;
        }
        if let Some(selectors) = self.parse_selectors(&parent) {
            let rule = self.rule(selectors, declarations);
            self.sheet.rules.insert(index, rule);
        }
    }

    fn body(&mut self, input: &mut Parser) -> Vec<Declaration> {
        let mut body = Body { sheet: self };
        RuleBodyParser::new(input, &mut body)
            .filter_map(|item| match item {
                Ok(BodyItem::Declaration(declaration)) => Some(declaration),
                _ => None,
            })
            .collect()
    }

    fn parse_selectors(&self, text: &str) -> Option<Vec<Selector<Impl>>> {
        SelectorList::parse(&self.selectors, &mut Parser::new(text), ParseRelative::No)
            .ok()
            .map(|list| list.slice().to_vec())
    }

    fn rule(&self, selectors: Vec<Selector<Impl>>, declarations: Vec<Declaration>) -> Rule {
        let keys = selectors.iter().map(key_of).collect();
        let revalidate = !self.scopes.is_empty() || selectors.iter().any(depends_on_neighbors);
        Rule {
            selectors,
            keys,
            declarations,
            layer: (!self.layer.is_empty()).then(|| self.layer.clone()),
            media: self.media.clone(),
            containers: self.containers.clone(),
            starting: self.starting,
            revalidate,
            scopes: self.scopes.clone(),
        }
    }
}

enum BodyItem {
    Declaration(Declaration),
    Rule,
}

struct Body<'a, 's> {
    sheet: &'a mut SheetParser<'s>,
}

impl<'i> DeclarationParser<'i> for Body<'_, '_> {
    type Declaration = BodyItem;
    type Error = ();

    fn parse_value(
        &mut self,
        name: CowRcStr<'i>,
        input: &mut Parser<'i>,
        start: &ParserState,
    ) -> Result<BodyItem, Fail<'i>> {
        Declarations
            .parse_value(name, input, start)
            .map(BodyItem::Declaration)
    }
}

impl<'i> AtRuleParser<'i> for Body<'_, '_> {
    type Prelude = Prelude;
    type AtRule = BodyItem;
    type Error = ();

    fn parse_prelude(
        &mut self,
        name: CowRcStr<'i>,
        input: &mut Parser<'i>,
    ) -> Result<Prelude, Fail<'i>> {
        AtRuleParser::parse_prelude(self.sheet, name, input)
    }

    fn rule_without_block(
        &mut self,
        prelude: Prelude,
        start: &ParserState,
    ) -> Result<BodyItem, ()> {
        AtRuleParser::rule_without_block(self.sheet, prelude, start).map(|()| BodyItem::Rule)
    }

    fn parse_block(
        &mut self,
        prelude: Prelude,
        start: &ParserState,
        input: &mut Parser<'i>,
    ) -> Result<BodyItem, Fail<'i>> {
        AtRuleParser::parse_block(self.sheet, prelude, start, input).map(|()| BodyItem::Rule)
    }
}

impl<'i> QualifiedRuleParser<'i> for Body<'_, '_> {
    type Prelude = (Vec<Selector<Impl>>, String);
    type QualifiedRule = BodyItem;
    type Error = ();

    fn parse_prelude(&mut self, input: &mut Parser<'i>) -> Result<Self::Prelude, Fail<'i>> {
        QualifiedRuleParser::parse_prelude(self.sheet, input)
    }

    fn parse_block(
        &mut self,
        prelude: Self::Prelude,
        start: &ParserState,
        input: &mut Parser<'i>,
    ) -> Result<BodyItem, Fail<'i>> {
        QualifiedRuleParser::parse_block(self.sheet, prelude, start, input).map(|()| BodyItem::Rule)
    }
}

impl<'i> RuleBodyItemParser<'i, BodyItem, ()> for Body<'_, '_> {
    fn parse_declarations(&self) -> bool {
        true
    }

    fn parse_qualified(&self) -> bool {
        true
    }
}

fn is_list(selectors: &str) -> String {
    if selectors.contains(',') {
        format!(":is({selectors})")
    } else {
        selectors.to_owned()
    }
}

fn scoped_text(text: &str) -> String {
    let mut parser = Parser::new(text);
    let parts: Vec<String> = parser
        .parse_comma_separated(|part| {
            let from = part.position();
            let explicit = refers_to_scope(part);
            let text = part.slice_from(from).trim();
            Ok::<String, ParseError<()>>(if explicit {
                text.to_owned()
            } else {
                format!(":where(:scope) {text}")
            })
        })
        .unwrap_or_default();
    substitute_parent(&parts.join(", "), ":where(:scope)")
}

fn refers_to_scope(input: &mut Parser) -> bool {
    let mut found = false;
    let mut after_colon = false;
    while let Ok(token) = input.next_including_whitespace_and_comments().cloned() {
        found |= match &token {
            Token::Delim('&') => true,
            Token::Ident(name) => after_colon && name.eq_ignore_ascii_case("scope"),
            _ => false,
        };
        after_colon = matches!(token, Token::Colon);
        if matches!(
            token,
            Token::Function(_) | Token::ParenthesisBlock | Token::SquareBracketBlock
        ) {
            found |= input
                .parse_nested_block(|inner| Ok::<bool, ParseError<()>>(refers_to_scope(inner)))
                .unwrap_or(false);
        }
    }
    found
}

fn substitute_parent(text: &str, parent: &str) -> String {
    let mut out = String::new();
    let mut parser = Parser::new(text);
    copy_substituted(&mut parser, parent, &mut out);
    out
}

fn copy_substituted(input: &mut Parser, parent: &str, out: &mut String) {
    loop {
        let start = input.position();
        let Ok(token) = input.next_including_whitespace_and_comments().cloned() else {
            return;
        };
        match token {
            Token::Delim('&') => out.push_str(parent),
            Token::Function(_) | Token::ParenthesisBlock | Token::SquareBracketBlock => {
                let open = input.slice_from(start).to_owned();
                out.push_str(&open);
                let _ = input.parse_nested_block(|inner| {
                    copy_substituted(inner, parent, out);
                    Ok::<(), ParseError<()>>(())
                });
                out.push(if matches!(token, Token::SquareBracketBlock) {
                    ']'
                } else {
                    ')'
                });
            }
            _ => out.push_str(input.slice_from(start)),
        }
    }
}

fn layer_name(input: &mut Parser) -> Result<Vec<String>, ParseError<()>> {
    let mut path = vec![input.expect_ident()?.to_string()];
    loop {
        let state = input.state();
        match input.next_including_whitespace() {
            Ok(Token::Delim('.')) => path.push(input.expect_ident()?.to_string()),
            _ => {
                input.reset(&state);
                return Ok(path);
            }
        }
    }
}

fn supports_in_parens(input: &mut Parser, supports: Supports) -> bool {
    match input.next().cloned() {
        Ok(Token::ParenthesisBlock) => input
            .parse_nested_block(|inner| {
                let state = inner.state();
                let declaration = inner.try_parse(|i| {
                    let name = i.expect_ident()?.to_string();
                    i.expect_colon()?;
                    let (value, _) = rest_of_value(i)?;
                    Ok::<_, ParseError<()>>((name, value))
                });
                Ok::<bool, ParseError<()>>(match declaration {
                    Ok((name, value)) => supports(&name.to_ascii_lowercase(), &value),
                    Err(_) => {
                        inner.reset(&state);
                        supports_condition(inner, supports)
                    }
                })
            })
            .unwrap_or(false),
        Ok(Token::Function(name)) if name.eq_ignore_ascii_case("selector") => input
            .parse_nested_block(|inner| {
                Ok::<bool, ParseError<()>>(
                    SelectorList::parse(&SelectorParser::default(), inner, ParseRelative::No)
                        .is_ok(),
                )
            })
            .unwrap_or(false),
        Ok(Token::Function(_)) => {
            let _ = input.parse_nested_block(|inner| {
                while inner.next().is_ok() {}
                Ok::<(), ParseError<()>>(())
            });
            false
        }
        _ => false,
    }
}

fn supports_condition(input: &mut Parser, supports: Supports) -> bool {
    if input.try_parse(|i| i.expect_ident_matching("not")).is_ok() {
        return !supports_in_parens(input, supports);
    }
    let mut result = supports_in_parens(input, supports);
    while let Ok(op) = input.try_parse(|i| i.expect_ident().map(|ident| ident.to_ascii_lowercase()))
    {
        let next = supports_in_parens(input, supports);
        result = if op == "and" {
            result && next
        } else {
            result || next
        };
    }
    result
}

impl<'i> AtRuleParser<'i> for SheetParser<'_> {
    type Prelude = Prelude;
    type AtRule = ();
    type Error = ();

    fn parse_prelude(
        &mut self,
        name: CowRcStr<'i>,
        input: &mut Parser<'i>,
    ) -> Result<Prelude, Fail<'i>> {
        let start = input.position();
        Ok(match &*name.to_ascii_lowercase() {
            "media" => {
                while input.next().is_ok() {}
                Prelude::Media(input.slice_from(start).trim().to_owned())
            }
            "container" => match input.try_parse(container::parse) {
                Ok(queries) => Prelude::Container(queries),
                Err(_) => {
                    while input.next().is_ok() {}
                    Prelude::Skip
                }
            },
            "supports" => {
                Prelude::Supports(supports_condition(input, self.supports) && input.is_exhausted())
            }
            "layer" => {
                let names = if input.is_exhausted() {
                    Vec::new()
                } else {
                    input.parse_comma_separated(layer_name)?
                };
                Prelude::Layer(names)
            }
            "property" => Prelude::Property(input.expect_ident()?.to_string()),
            "font-face" => Prelude::FontFace,
            "font-feature-values" => Prelude::FontFeatureValues(feature_families(input)?),
            "font-palette-values" => {
                let name = input.expect_ident()?.to_string();
                if !name.starts_with("--") {
                    return Err(ParseError::custom(()));
                }
                Prelude::FontPaletteValues(name)
            }
            "position-try" => {
                let name = input.expect_ident()?.to_string();
                if !name.starts_with("--") {
                    return Err(ParseError::custom(()));
                }
                Prelude::PositionTry(name)
            }
            "starting-style" => Prelude::StartingStyle,
            "-sn-owner" => Prelude::Owner(
                crate::tree::NodeId::try_from(input.expect_integer()?)
                    .map_err(|_| ParseError::custom(()))?,
            ),
            "scope" => {
                let start = input
                    .try_parse(|i| {
                        i.expect_parenthesis_block()?;
                        i.parse_nested_block(|inner| {
                            let from = inner.position();
                            while inner.next().is_ok() {}
                            Ok::<String, ParseError<()>>(inner.slice_from(from).trim().to_owned())
                        })
                    })
                    .ok();
                let end = if input.try_parse(|i| i.expect_ident_matching("to")).is_ok() {
                    input.expect_parenthesis_block()?;
                    Some(input.parse_nested_block(|inner| {
                        let from = inner.position();
                        while inner.next().is_ok() {}
                        Ok::<String, ParseError<()>>(inner.slice_from(from).trim().to_owned())
                    })?)
                } else {
                    None
                };
                input.expect_exhausted()?;
                Prelude::Scope(start, end)
            }
            "view-transition" if input.is_exhausted() => Prelude::ViewTransition,
            "page" => Prelude::Page(if input.is_exhausted() {
                Vec::new()
            } else {
                input.parse_comma_separated(|i| {
                    let selector = page_selector(i)?;
                    if i.is_exhausted() {
                        Ok(selector)
                    } else {
                        Err(ParseError::custom(()))
                    }
                })?
            }),
            "namespace" => {
                let prefix = input
                    .try_parse(|i| i.expect_ident().map(|p| p.to_string()))
                    .ok();
                let url = match input.next()?.clone() {
                    Token::QuotedString(url) | Token::UnquotedUrl(url) => url.to_string(),
                    Token::Function(name) if name.eq_ignore_ascii_case("url") => input
                        .parse_nested_block(|inner| {
                            Ok::<String, ParseError<()>>(inner.expect_string()?.to_string())
                        })?,
                    _ => return Err(ParseError::custom(())),
                };
                Prelude::Namespace(prefix, url)
            }
            "keyframes" | "-webkit-keyframes" => {
                let token = input.next()?.clone();
                match token {
                    Token::Ident(name) | Token::QuotedString(name) => {
                        Prelude::Keyframes(name.to_string())
                    }
                    _ => return Err(ParseError::custom(())),
                }
            }
            _ => {
                while input.next().is_ok() {}
                Prelude::Skip
            }
        })
    }

    fn rule_without_block(&mut self, prelude: Prelude, _start: &ParserState) -> Result<(), ()> {
        if let Prelude::Namespace(prefix, url) = prelude {
            match prefix {
                Some(prefix) => self.selectors.prefixes.push((prefix, Name(url))),
                None => self.selectors.default = Some(Name(url)),
            }
            return Ok(());
        }
        if let Prelude::Owner(owner) = prelude {
            self.sheet.owner = Some(owner);
            return Ok(());
        }
        if let Prelude::Layer(names) = prelude {
            for name in names {
                let mut path = self.layer.clone();
                path.extend(name);
                self.register_layer(path);
            }
        }
        Ok(())
    }

    fn parse_block(
        &mut self,
        prelude: Prelude,
        _start: &ParserState,
        input: &mut Parser<'i>,
    ) -> Result<(), Fail<'i>> {
        match prelude {
            Prelude::Media(query) => {
                self.media.push(query);
                self.nested(input);
                self.media.pop();
            }
            Prelude::Container(queries) => {
                self.containers.push(queries);
                self.nested(input);
                self.containers.pop();
            }
            Prelude::Supports(true) => self.nested(input),
            Prelude::Scope(start, end) => {
                let start = match (start, self.parents.last()) {
                    (Some(text), Some(parent)) => {
                        Some(self.parse_selectors(&substitute_parent(&text, &is_list(parent))))
                    }
                    (Some(text), None) => Some(self.parse_selectors(&text)),
                    (None, Some(parent)) => Some(self.parse_selectors(parent)),
                    (None, None) => None,
                };
                let end = match end {
                    Some(text) => self.parse_selectors(&scoped_text(&text)),
                    None => Some(Vec::new()),
                };
                let (Some(start), Some(end)) =
                    (start.map_or(Some(None), |start| start.map(Some)), end)
                else {
                    return Err(ParseError::custom(()));
                };
                self.scopes.push(std::rc::Rc::new(Scope { start, end }));
                let parents = std::mem::take(&mut self.parents);
                self.nested(input);
                self.parents = parents;
                self.scopes.pop();
            }
            Prelude::StartingStyle => {
                let saved = self.starting;
                self.starting = true;
                self.nested(input);
                self.starting = saved;
            }
            Prelude::Layer(names) => {
                let saved = self.layer.clone();
                match names.as_slice() {
                    [] => {
                        self.anonymous += 1;
                        self.layer.push(format!("\u{0}anonymous{}", self.anonymous));
                    }
                    [name] => self.layer.extend(name.iter().cloned()),
                    _ => return Err(ParseError::custom(())),
                }
                self.register_layer(self.layer.clone());
                self.nested(input);
                self.layer = saved;
            }
            Prelude::Property(name) => {
                let mut registration = Registration {
                    syntax: "*".to_owned(),
                    inherits: true,
                    initial: None,
                };
                for declaration in parse_declarations(input) {
                    match declaration.name.as_str() {
                        "syntax" => {
                            registration.syntax = declaration
                                .value
                                .trim()
                                .trim_matches(|c| c == '"' || c == '\'')
                                .to_owned();
                        }
                        "inherits" => registration.inherits = declaration.value.trim() == "true",
                        "initial-value" => registration.initial = Some(declaration.value),
                        _ => {}
                    }
                }
                self.sheet.properties.push((name, registration));
            }
            Prelude::FontFace => {
                if let Some(face) = font::parse(&parse_declarations(input)) {
                    self.sheet.font_faces.push(face);
                }
            }
            Prelude::FontPaletteValues(name) => {
                let declarations = parse_declarations(input);
                let families = declarations
                    .iter()
                    .rev()
                    .find(|declaration| declaration.name == "font-family")
                    .and_then(|declaration| {
                        let mut parser = Parser::new(&declaration.value);
                        let families = feature_families(&mut parser).ok()?;
                        parser.expect_exhausted().ok()?;
                        Some(families)
                    })
                    .unwrap_or_default();
                let values = std::rc::Rc::new(crate::palette::values(&declarations));
                self.sheet.palette_values.push((name, families, values));
            }
            Prelude::PositionTry(name) => {
                let declarations = parse_declarations(input);
                self.sheet.position_tries.push((name, declarations));
            }
            Prelude::ViewTransition => {
                let mut rule = ViewTransitionRule {
                    media: self.media.clone(),
                    ..ViewTransitionRule::default()
                };
                for declaration in parse_declarations(input) {
                    let value = declaration.value.trim();
                    match declaration.name.as_str() {
                        _ if declaration.important => {}
                        "navigation" if value.eq_ignore_ascii_case("auto") => {
                            rule.navigation = true
                        }
                        "navigation" if value.eq_ignore_ascii_case("none") => {
                            rule.navigation = false
                        }
                        "types" => {
                            if let Some(types) = view_transition_types(value) {
                                rule.types = types;
                            }
                        }
                        _ => {}
                    }
                }
                self.sheet.view_transitions.push(rule);
            }
            Prelude::FontFeatureValues(families) => {
                let values = feature_values(families, input);
                self.sheet.feature_values.push(values);
            }
            Prelude::Keyframes(name) => {
                let keyframes = motion::parse_keyframes(name, input);
                self.sheet.keyframes.push(keyframes);
            }
            Prelude::Page(selectors) => {
                let mut declarations = Vec::new();
                let mut margins = Vec::new();
                for item in RuleBodyParser::new(input, &mut PageBody).filter_map(Result::ok) {
                    match item {
                        PageItem::Declaration(declaration) => declarations.push(declaration),
                        PageItem::Margin(name, block) => margins.push((name, block)),
                    }
                }
                self.sheet.pages.push(PageRule {
                    selectors,
                    media: self.media.clone(),
                    declarations,
                    margins,
                });
            }
            Prelude::Supports(false)
            | Prelude::Skip
            | Prelude::Namespace(..)
            | Prelude::Owner(_) => {}
        }
        Ok(())
    }
}

impl<'i> QualifiedRuleParser<'i> for SheetParser<'_> {
    type Prelude = (Vec<Selector<Impl>>, String);
    type QualifiedRule = ();
    type Error = ();

    fn parse_prelude(&mut self, input: &mut Parser<'i>) -> Result<Self::Prelude, Fail<'i>> {
        let start = input.position();
        if self.parents.is_empty() && !self.scopes.is_empty() {
            while input.next().is_ok() {}
            let text = scoped_text(input.slice_from(start));
            let selectors = self
                .parse_selectors(&text)
                .ok_or_else(|| ParseError::custom(()))?;
            return Ok((selectors, text));
        }
        let Some(parent) = self.parents.last() else {
            let list = SelectorList::parse(&self.selectors, input, ParseRelative::No)
                .map_err(|_| ParseError::custom(()))?;
            return Ok((
                list.slice().to_vec(),
                input.slice_from(start).trim().to_owned(),
            ));
        };
        let relative = SelectorList::parse(&self.selectors, input, ParseRelative::ForNesting)
            .map_err(|_| ParseError::custom(()))?;
        let text = substitute_parent(&relative.to_css_string(), &is_list(parent));
        let selectors = self
            .parse_selectors(&text)
            .ok_or_else(|| ParseError::custom(()))?;
        Ok((selectors, text))
    }

    fn parse_block(
        &mut self,
        (selectors, text): Self::Prelude,
        _start: &ParserState,
        input: &mut Parser<'i>,
    ) -> Result<(), Fail<'i>> {
        let index = self.sheet.rules.len();
        self.parents.push(text);
        let declarations = self.body(input);
        self.parents.pop();
        if !declarations.is_empty() {
            let rule = self.rule(selectors, declarations);
            self.sheet.rules.insert(index, rule);
        }
        Ok(())
    }
}

pub fn supports_text(text: &str, supports: Supports) -> bool {
    let mut parser = Parser::new(text);
    supports_condition(&mut parser, supports) && parser.is_exhausted()
}

pub fn parse_sheet(css: &str, supports: Supports) -> Sheet {
    let mut sheet = Sheet::default();
    let css = crate::select::rewrite_host_context(css);
    let mut parser = Parser::new(&css);
    let mut sheet_parser = SheetParser {
        sheet: &mut sheet,
        supports,
        layer: Vec::new(),
        media: Vec::new(),
        containers: Vec::new(),
        anonymous: 0,
        starting: false,
        selectors: SelectorParser::default(),
        parents: Vec::new(),
        scopes: Vec::new(),
    };
    sheet_parser.nested(&mut parser);
    sheet
}

fn depends_on_neighbors(selector: &Selector<Impl>) -> bool {
    let text = selector.to_css_string();
    [
        " + ",
        " ~ ",
        ":first-child",
        ":last-child",
        ":only-child",
        ":nth-",
        "-of-type",
        ":empty",
        ":has(",
        ":focus-within",
    ]
    .iter()
    .any(|marker| text.contains(marker))
}

fn key_of(selector: &Selector<Impl>) -> Key {
    let mut tag = None;
    let mut tags = None;
    let mut attribute = None;
    let mut state = 0;
    let is_virtual = selector
        .pseudo_element()
        .is_some_and(|pseudo| pseudo.is_virtual());
    for component in selector.iter() {
        match component {
            Component::Class(class) => return Key::Class(class.0.clone()),
            Component::LocalName(local) => {
                tag = Some(vec![local.name.0.clone(), local.lower_name.0.clone()]);
            }
            Component::Is(list) | Component::Where(list) if tags.is_none() => {
                tags = local_names(list);
            }
            Component::AttributeInNoNamespaceExists {
                local_name_lower, ..
            } if attribute.is_none() => attribute = Some(local_name_lower.0.clone()),
            Component::AttributeInNoNamespace { local_name, .. } if attribute.is_none() => {
                attribute = Some(local_name.0.clone());
            }
            Component::NonTSPseudoClass(class) if state == 0 && !is_virtual => {
                state = class.state();
            }
            _ => {}
        }
    }
    if let Some(tag) = tag.or(tags) {
        Key::Tag(tag)
    } else if let Some(attribute) = attribute {
        Key::Attribute(attribute)
    } else if state != 0 {
        Key::State(state)
    } else {
        Key::None
    }
}

fn local_names(list: &SelectorList<Impl>) -> Option<Vec<String>> {
    let mut names = Vec::new();
    for selector in list.slice() {
        let mut components = selector.iter_raw_match_order();
        let (Some(Component::LocalName(local)), None) = (components.next(), components.next())
        else {
            return None;
        };
        names.push(local.name.0.clone());
        if local.lower_name.0 != local.name.0 {
            names.push(local.lower_name.0.clone());
        }
    }
    Some(names)
}
