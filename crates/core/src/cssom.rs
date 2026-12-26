use cssparser::{ParseError, Parser, ToCss, Token, serialize_identifier, serialize_string};

use crate::css;
use crate::style::{ComputedStyle, Env, supports_declaration};
use crate::values::{self, ColorValue, Rgba};

#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub name: String,
    pub value: String,
    pub important: bool,
    pub source: String,
}

const WIDE: [&str; 5] = ["inherit", "initial", "unset", "revert", "revert-layer"];

#[derive(Debug, Clone, PartialEq)]
enum Node {
    Ident(String),
    Number(f32),
    Percent(f32),
    Dim(f32, String),
    Hash(String),
    Str(String),
    Url(String),
    Func(String, Vec<Node>),
    Block(char, Vec<Node>),
    Comma,
    Slash,
    Delim(char),
    Space,
    Raw(String),
}

fn nested(input: &mut Parser) -> Vec<Node> {
    input
        .parse_nested_block(|inner| Ok::<_, ParseError<()>>(nodes_of(inner)))
        .unwrap_or_default()
}

fn nodes_of(input: &mut Parser) -> Vec<Node> {
    let mut out = Vec::new();
    while let Ok(token) = input.next_including_whitespace() {
        let token = token.clone();
        out.push(match token {
            Token::Ident(name) => Node::Ident(name.to_string()),
            Token::Number { value, .. } => Node::Number(value),
            Token::Percentage { unit_value, .. } => Node::Percent(unit_value * 100.0),
            Token::Dimension { value, unit, .. } => Node::Dim(value, unit.to_ascii_lowercase()),
            Token::Hash(value) | Token::IDHash(value) => Node::Hash(value.to_string()),
            Token::QuotedString(value) => Node::Str(value.to_string()),
            Token::UnquotedUrl(value) => Node::Url(value.to_string()),
            Token::Comma => Node::Comma,
            Token::Delim('/') => Node::Slash,
            Token::Delim(c) => Node::Delim(c),
            Token::WhiteSpace(_) => Node::Space,
            Token::Function(name) => {
                let name = name.to_ascii_lowercase();
                let inner = nested(input);
                match (name.as_str(), clean(&inner).as_slice()) {
                    ("url", [Node::Str(url)]) => Node::Url(url.clone()),
                    _ => Node::Func(name, inner),
                }
            }
            Token::ParenthesisBlock => Node::Block('(', nested(input)),
            Token::SquareBracketBlock => Node::Block('[', nested(input)),
            Token::CurlyBracketBlock => Node::Block('{', nested(input)),
            other => Node::Raw(other.to_css_string()),
        });
    }
    out
}

fn parse(value: &str) -> Vec<Node> {
    nodes_of(&mut Parser::new(value))
}

fn clean(nodes: &[Node]) -> Vec<Node> {
    let mut out: Vec<Node> = Vec::with_capacity(nodes.len());
    for node in nodes {
        match node {
            Node::Space => {
                if !matches!(
                    out.last(),
                    None | Some(Node::Space | Node::Comma | Node::Slash)
                ) {
                    out.push(Node::Space);
                }
            }
            Node::Comma | Node::Slash => {
                if out.last() == Some(&Node::Space) {
                    out.pop();
                }
                out.push(node.clone());
            }
            _ => out.push(node.clone()),
        }
    }
    if out.last() == Some(&Node::Space) {
        out.pop();
    }
    out
}

fn words(nodes: &[Node]) -> Vec<Vec<Node>> {
    let mut groups = vec![Vec::new()];
    for node in clean(nodes) {
        match node {
            Node::Space => groups.push(Vec::new()),
            Node::Slash => {
                groups.push(vec![Node::Slash]);
                groups.push(Vec::new());
            }
            other => groups.last_mut().expect("group").push(other),
        }
    }
    groups.retain(|group| !group.is_empty());
    groups
}

fn split(nodes: &[Node], separator: &Node) -> Vec<Vec<Node>> {
    let mut groups = vec![Vec::new()];
    for node in clean(nodes) {
        if &node == separator {
            groups.push(Vec::new());
        } else {
            groups.last_mut().expect("group").push(node);
        }
    }
    groups.into_iter().map(|group| clean(&group)).collect()
}

pub fn number(value: f32) -> String {
    let value = f64::from(value);
    if value == 0.0 || !value.is_finite() {
        return "0".to_owned();
    }
    let scientific = format!("{value:.5e}");
    let (mantissa, exponent) = scientific.split_once('e').unwrap_or((&scientific, "0"));
    let exponent: i32 = exponent.parse().unwrap_or(0);
    let trim = |text: &str| -> String {
        if text.contains('.') {
            text.trim_end_matches('0').trim_end_matches('.').to_owned()
        } else {
            text.to_owned()
        }
    };
    if !(-4..6).contains(&exponent) {
        let sign = if exponent < 0 { '-' } else { '+' };
        return format!("{}e{sign}{:02}", trim(mantissa), exponent.abs());
    }
    let decimals = usize::try_from(5 - exponent).unwrap_or(0);
    let text = trim(&format!("{value:.decimals$}"));
    if text == "-0" { "0".to_owned() } else { text }
}

fn quoted(text: &str) -> String {
    let mut out = String::new();
    let _ = serialize_string(text, &mut out);
    out
}

fn identifier(text: &str) -> String {
    let mut out = String::new();
    let _ = serialize_identifier(text, &mut out);
    out
}

#[derive(Clone, Copy, Default)]
struct Style {
    keep_case: bool,
}

const COLOR_FUNCTIONS: [&str; 11] = [
    "rgb",
    "rgba",
    "hsl",
    "hsla",
    "hwb",
    "lab",
    "lch",
    "oklab",
    "oklch",
    "color",
    "device-cmyk",
];

const KEYWORDS: [&str; 9] = [
    "none",
    "auto",
    "normal",
    "span",
    "inherit",
    "initial",
    "unset",
    "revert",
    "revert-layer",
];

fn write(nodes: &[Node], style: Style) -> String {
    let mut out = String::new();
    for node in clean(nodes) {
        match node {
            Node::Comma => out.push_str(", "),
            Node::Slash => out.push_str(" / "),
            Node::Space => out.push(' '),
            other => out.push_str(&item(&other, style)),
        }
    }
    out
}

fn as_color(text: &str) -> Option<String> {
    match values::color(text, Rgba::BLACK, false)? {
        ColorValue::Rgba(rgba) => Some(rgba.to_css()),
        ColorValue::Current => None,
    }
}

fn item(node: &Node, style: Style) -> String {
    match node {
        Node::Ident(name) => {
            let lower = name.to_ascii_lowercase();
            if style.keep_case && !KEYWORDS.contains(&lower.as_str()) {
                identifier(name)
            } else {
                identifier(&lower)
            }
        }
        Node::Number(value) => number(*value),
        Node::Percent(value) => format!("{}%", number(*value)),
        Node::Dim(value, unit) => format!("{}{unit}", number(*value)),
        Node::Hash(hash) => as_color(&format!("#{hash}")).unwrap_or_else(|| format!("#{hash}")),
        Node::Str(text) => quoted(text),
        Node::Url(url) => format!("url({})", quoted(url)),
        Node::Func(name, inner) => function(name, inner, style),
        Node::Block(open, inner) => {
            let close = match open {
                '(' => ')',
                '[' => ']',
                _ => '}',
            };
            format!("{open}{}{close}", write(inner, style))
        }
        Node::Comma => ",".to_owned(),
        Node::Slash => "/".to_owned(),
        Node::Delim(c) => c.to_string(),
        Node::Space => " ".to_owned(),
        Node::Raw(text) => text.clone(),
    }
}

fn has_variable(nodes: &[Node]) -> bool {
    nodes.iter().any(|node| match node {
        Node::Func(name, inner) => name == "var" || name == "env" || has_variable(inner),
        Node::Block(_, inner) => has_variable(inner),
        _ => false,
    })
}

fn function(name: &str, inner: &[Node], style: Style) -> String {
    let plain = format!("{}({})", function_name(name), write(inner, style));
    if has_variable(inner) {
        return plain;
    }
    if COLOR_FUNCTIONS.contains(&name)
        && let Some(color) = as_color(&plain)
    {
        return color;
    }
    match name {
        "calc" | "min" | "max" | "clamp" => calc(name, inner)
            .or_else(|| math_tree(name, inner, style))
            .unwrap_or(plain),
        "color-mix" => color_mix(inner, style).unwrap_or(plain),
        "drop-shadow" => format!("drop-shadow({})", shadow(inner, style)),
        _ => transform_function(name, inner, style).unwrap_or(plain),
    }
}

fn function_name(name: &str) -> &str {
    match name {
        "translatex" => "translateX",
        "translatey" => "translateY",
        "translatez" => "translateZ",
        "scalex" => "scaleX",
        "scaley" => "scaleY",
        "scalez" => "scaleZ",
        "rotatex" => "rotateX",
        "rotatey" => "rotateY",
        "rotatez" => "rotateZ",
        "skewx" => "skewX",
        "skewy" => "skewY",
        other => other,
    }
}

fn transform_function(name: &str, inner: &[Node], style: Style) -> Option<String> {
    let unit = match name {
        "translate" | "translatex" | "translatey" | "translatez" | "translate3d"
        | "perspective" => "px",
        "rotate" | "rotatex" | "rotatey" | "rotatez" | "skew" | "skewx" | "skewy" => "deg",
        "rotate3d" => {
            let mut parts = split(inner, &Node::Comma);
            if let Some(last) = parts.last_mut() {
                zero_to(last, "deg");
            }
            return Some(format!(
                "{}({})",
                function_name(name),
                join(&parts, ", ", style)
            ));
        }
        _ => return None,
    };
    let mut parts = split(inner, &Node::Comma);
    for (index, part) in parts.iter_mut().enumerate() {
        if !(name == "translate3d" && index == 2 && unit == "px") || index == 2 {
            zero_to(part, unit);
        }
    }
    Some(format!(
        "{}({})",
        function_name(name),
        join(&parts, ", ", style)
    ))
}

fn zero_to(part: &mut [Node], unit: &str) {
    if let [node] = part
        && *node == Node::Number(0.0)
    {
        *node = Node::Dim(0.0, unit.to_owned());
    }
}

fn join(parts: &[Vec<Node>], separator: &str, style: Style) -> String {
    parts
        .iter()
        .map(|part| write(part, style))
        .collect::<Vec<_>>()
        .join(separator)
}

fn color_mix(inner: &[Node], style: Style) -> Option<String> {
    let mut parts = split(inner, &Node::Comma);
    if parts.len() != 3 {
        return None;
    }
    let percent = |part: &[Node]| {
        part.iter().find_map(|node| match node {
            Node::Percent(value) => Some(*value),
            _ => None,
        })
    };
    let first = percent(&parts[1]);
    let second = percent(&parts[2]);
    let fifty = |value: Option<f32>| value.is_none_or(|value| value == 50.0);
    if fifty(first) && fifty(second) && (first.is_some() || second.is_some()) {
        for part in &mut parts[1..] {
            part.retain(|node| !matches!(node, Node::Percent(_)));
            *part = clean(part);
        }
    }
    Some(format!("color-mix({})", join(&parts, ", ", style)))
}

type Sum = Vec<(String, f64)>;

const UNIT_ORDER: [&str; 24] = [
    "", "%", "em", "ex", "px", "cm", "mm", "in", "pt", "pc", "q", "vw", "vh", "vi", "vb", "vmin",
    "vmax", "rem", "ch", "ic", "lh", "rlh", "deg", "s",
];

fn canonical(unit: &str) -> (&str, f64) {
    match unit {
        "cm" => ("px", 96.0 / 2.54),
        "mm" => ("px", 96.0 / 25.4),
        "q" => ("px", 96.0 / 101.6),
        "in" => ("px", 96.0),
        "pt" => ("px", 96.0 / 72.0),
        "pc" => ("px", 16.0),
        "ms" => ("s", 0.001),
        "rad" => ("deg", 180.0 / std::f64::consts::PI),
        "grad" => ("deg", 0.9),
        "turn" => ("deg", 360.0),
        "khz" => ("hz", 1000.0),
        "dpi" => ("dppx", 1.0 / 96.0),
        "dpcm" => ("dppx", 2.54 / 96.0),
        "x" => ("dppx", 1.0),
        other => (other, 1.0),
    }
}

struct Math {
    changed: bool,
}

impl Math {
    fn add(&mut self, sum: &mut Sum, unit: &str, value: f64) {
        let (unit, factor) = canonical(unit);
        if factor != 1.0 {
            self.changed = true;
        }
        if let Some(entry) = sum.iter_mut().find(|entry| entry.0 == unit) {
            entry.1 += value * factor;
            self.changed = true;
        } else {
            sum.push((unit.to_owned(), value * factor));
        }
    }

    fn single(&mut self, unit: &str, value: f64) -> Sum {
        let mut sum = Sum::new();
        self.add(&mut sum, unit, value);
        sum
    }

    fn value(&mut self, nodes: &[Node], at: &mut usize) -> Option<Sum> {
        let node = nodes.get(*at)?;
        *at += 1;
        match node {
            Node::Number(value) => Some(self.single("", f64::from(*value))),
            Node::Percent(value) => Some(self.single("%", f64::from(*value))),
            Node::Dim(value, unit) => Some(self.single(unit, f64::from(*value))),
            Node::Ident(name) => {
                self.changed = true;
                let value = match name.to_ascii_lowercase().as_str() {
                    "pi" => std::f64::consts::PI,
                    "e" => std::f64::consts::E,
                    _ => return None,
                };
                Some(self.single("", value))
            }
            Node::Block('(', inner) => {
                self.changed = true;
                self.sum(&strip(inner))
            }
            Node::Func(name, inner) if name == "calc" => {
                self.changed = true;
                self.sum(&strip(inner))
            }
            Node::Func(name, inner) if name == "min" || name == "max" => {
                let mut best: Option<Sum> = None;
                for part in split(inner, &Node::Comma) {
                    let sum = self.sum(&strip(&part))?;
                    let [(unit, value)] = sum.as_slice() else {
                        return None;
                    };
                    if let Some(current) = &best {
                        let [(other, existing)] = current.as_slice() else {
                            return None;
                        };
                        if other != unit {
                            return None;
                        }
                        let better = if name == "min" {
                            value < existing
                        } else {
                            value > existing
                        };
                        if better {
                            best = Some(sum.clone());
                        }
                    } else {
                        best = Some(sum.clone());
                    }
                }
                self.changed = true;
                best
            }
            _ => None,
        }
    }

    fn product(&mut self, nodes: &[Node], at: &mut usize) -> Option<Sum> {
        let mut left = self.value(nodes, at)?;
        while let Some(node) = nodes.get(*at) {
            let divide = match node {
                Node::Delim('*') => false,
                Node::Slash => true,
                _ => break,
            };
            *at += 1;
            self.changed = true;
            let right = self.value(nodes, at)?;
            left = if divide {
                let divisor = scalar(&right)?;
                if divisor == 0.0 {
                    return None;
                }
                left.into_iter()
                    .map(|(unit, value)| (unit, value / divisor))
                    .collect()
            } else if let Some(factor) = scalar(&left) {
                right
                    .into_iter()
                    .map(|(unit, value)| (unit, value * factor))
                    .collect()
            } else {
                let factor = scalar(&right)?;
                left.into_iter()
                    .map(|(unit, value)| (unit, value * factor))
                    .collect()
            };
        }
        Some(left)
    }

    fn sum(&mut self, nodes: &[Node]) -> Option<Sum> {
        let mut at = 0;
        let mut total = self.product(nodes, &mut at)?;
        while let Some(node) = nodes.get(at) {
            let sign = match node {
                Node::Delim('+') => 1.0,
                Node::Delim('-') => -1.0,
                _ => return None,
            };
            at += 1;
            for (unit, value) in self.product(nodes, &mut at)? {
                if sign < 0.0 && value < 0.0 {
                    self.changed = true;
                }
                self.add(&mut total, &unit, sign * value);
            }
        }
        Some(total)
    }
}

fn strip(nodes: &[Node]) -> Vec<Node> {
    clean(nodes)
        .into_iter()
        .filter(|node| *node != Node::Space)
        .collect()
}

fn scalar(sum: &Sum) -> Option<f64> {
    match sum.as_slice() {
        [(unit, value)] if unit.is_empty() => Some(*value),
        _ => None,
    }
}

enum Expr {
    Leaf(Node),
    Op(char, Box<Expr>, Box<Expr>),
    Call(String, Vec<Expr>),
}

fn expr_value(nodes: &[Node], at: &mut usize) -> Option<Expr> {
    let node = nodes.get(*at)?.clone();
    *at += 1;
    match node {
        Node::Block('(', inner) => expr_sum(&strip(&inner)),
        Node::Func(name, inner) if name == "calc" => expr_sum(&strip(&inner)),
        Node::Func(name, inner) if matches!(name.as_str(), "min" | "max" | "clamp") => {
            let args = split(&inner, &Node::Comma)
                .iter()
                .map(|arg| expr_sum(&strip(arg)))
                .collect::<Option<Vec<_>>>()?;
            Some(Expr::Call(name, args))
        }
        Node::Number(_) | Node::Percent(_) | Node::Dim(..) | Node::Func(..) | Node::Ident(_) => {
            Some(Expr::Leaf(node))
        }
        _ => None,
    }
}

fn scaled(node: &Node, factor: f32) -> Option<Node> {
    match node {
        Node::Number(value) => Some(Node::Number(value * factor)),
        Node::Percent(value) => Some(Node::Percent(value * factor)),
        Node::Dim(value, unit) => Some(Node::Dim(value * factor, unit.clone())),
        _ => None,
    }
}

fn combine(op: char, left: Expr, right: Expr) -> Expr {
    match (op, &left, &right) {
        ('*', Expr::Leaf(a), Expr::Leaf(Node::Number(b))) => {
            if let Some(node) = scaled(a, *b) {
                return Expr::Leaf(node);
            }
        }
        ('*', Expr::Leaf(Node::Number(a)), Expr::Leaf(b)) => {
            if let Some(node) = scaled(b, *a) {
                return Expr::Leaf(node);
            }
        }
        ('/', Expr::Leaf(a), Expr::Leaf(Node::Number(b))) if *b != 0.0 => {
            if let Some(node) = scaled(a, 1.0 / b) {
                return Expr::Leaf(node);
            }
        }
        ('*', _, Expr::Leaf(Node::Number(_))) => {
            return Expr::Op(op, Box::new(right), Box::new(left));
        }
        _ => {}
    }
    Expr::Op(op, Box::new(left), Box::new(right))
}

fn expr_product(nodes: &[Node], at: &mut usize) -> Option<Expr> {
    let mut left = expr_value(nodes, at)?;
    while let Some(node) = nodes.get(*at) {
        let op = match node {
            Node::Delim('*') => '*',
            Node::Slash => '/',
            _ => break,
        };
        *at += 1;
        left = combine(op, left, expr_value(nodes, at)?);
    }
    Some(left)
}

fn expr_sum(nodes: &[Node]) -> Option<Expr> {
    let mut at = 0;
    let mut left = expr_product(nodes, &mut at)?;
    while let Some(node) = nodes.get(at) {
        let op = match node {
            Node::Delim('+') => '+',
            Node::Delim('-') => '-',
            _ => return None,
        };
        at += 1;
        left = Expr::Op(op, Box::new(left), Box::new(expr_product(nodes, &mut at)?));
    }
    Some(left)
}

fn expr_text(expr: &Expr, style: Style) -> String {
    match expr {
        Expr::Leaf(node) => item(node, style),
        Expr::Call(name, args) => {
            let parts: Vec<String> = args.iter().map(|arg| expr_text(arg, style)).collect();
            format!("{name}({})", parts.join(", "))
        }
        Expr::Op(op, left, right) => {
            let is_sum = |e: &Expr| matches!(e, Expr::Op('+' | '-', ..));
            let left_text = expr_text(left, style);
            let left_text =
                if matches!(**left, Expr::Op(..)) && !(is_sum(left) && matches!(op, '+' | '-')) {
                    format!("({left_text})")
                } else {
                    left_text
                };
            let right_text = expr_text(right, style);
            let right_text = if matches!(**right, Expr::Op(..)) {
                format!("({right_text})")
            } else {
                right_text
            };
            format!("{left_text} {op} {right_text}")
        }
    }
}

fn math_tree(name: &str, inner: &[Node], style: Style) -> Option<String> {
    let tree = expr_value(&[Node::Func(name.to_owned(), inner.to_vec())], &mut 0)?;
    Some(match tree {
        Expr::Call(..) => expr_text(&tree, style),
        _ => format!("calc({})", expr_text(&tree, style)),
    })
}

fn calc(name: &str, inner: &[Node]) -> Option<String> {
    let mut math = Math {
        changed: name != "calc",
    };
    let mut terms = if name == "calc" {
        math.sum(&strip(inner))?
    } else {
        math.value(&[Node::Func(name.to_owned(), inner.to_vec())], &mut 0)?
    };
    if math.changed || terms.iter().any(|(unit, _)| unit == "%") {
        let rank = |unit: &str| {
            UNIT_ORDER
                .iter()
                .position(|known| *known == unit)
                .unwrap_or(UNIT_ORDER.len())
        };
        terms.sort_by_key(|(unit, _)| rank(unit));
    }
    let mut out = String::from("calc(");
    for (index, (unit, value)) in terms.iter().enumerate() {
        let value = *value as f32;
        if index == 0 {
            out.push_str(&format!("{}{unit}", number(value)));
        } else if value < 0.0 {
            out.push_str(&format!(" - {}{unit}", number(-value)));
        } else {
            out.push_str(&format!(" + {}{unit}", number(value)));
        }
    }
    out.push(')');
    Some(out)
}

fn is_length_like(node: &Node) -> bool {
    matches!(node, Node::Number(_) | Node::Dim(..))
        || matches!(node, Node::Func(name, _) if name == "calc")
}

fn shadow(nodes: &[Node], style: Style) -> String {
    let mut color = Vec::new();
    let mut lengths = Vec::new();
    let mut inset = false;
    for word in words(nodes) {
        match word.as_slice() {
            [Node::Ident(name)] if name.eq_ignore_ascii_case("inset") => inset = true,
            [node] if is_length_like(node) => {
                let node = match node {
                    Node::Number(value) if *value == 0.0 => Node::Dim(0.0, "px".to_owned()),
                    other => other.clone(),
                };
                lengths.push(item(&node, style));
            }
            _ => color.push(write(&word, style)),
        }
    }
    let mut parts = color;
    parts.extend(lengths);
    if inset {
        parts.push("inset".to_owned());
    }
    parts.join(" ")
}

fn shadows(nodes: &[Node], style: Style) -> String {
    split(nodes, &Node::Comma)
        .iter()
        .map(|part| match part.as_slice() {
            [Node::Ident(name)] if name.eq_ignore_ascii_case("none") => "none".to_owned(),
            _ => shadow(part, style),
        })
        .collect::<Vec<_>>()
        .join(", ")
}

const GENERIC_FAMILIES: [&str; 14] = [
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
    "math",
    "emoji",
    "fangsong",
    "-webkit-body",
];

fn is_identifier(text: &str) -> bool {
    let nodes = parse(text);
    matches!(nodes.as_slice(), [Node::Ident(name)] if name == text)
}

fn font_family(nodes: &[Node]) -> String {
    split(nodes, &Node::Comma)
        .iter()
        .map(|family| match family.as_slice() {
            [Node::Str(name)] => {
                let lower = name.to_ascii_lowercase();
                if is_identifier(name)
                    && !GENERIC_FAMILIES.contains(&lower.as_str())
                    && !WIDE.contains(&lower.as_str())
                    && lower != "default"
                {
                    identifier(name)
                } else {
                    quoted(name)
                }
            }
            [Node::Ident(name)] => {
                let lower = name.to_ascii_lowercase();
                if GENERIC_FAMILIES.contains(&lower.as_str()) {
                    lower
                } else {
                    identifier(name)
                }
            }
            words => {
                let name = words
                    .iter()
                    .filter_map(|node| match node {
                        Node::Ident(name) => Some(name.as_str()),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
                    .join(" ");
                quoted(&name)
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn display(nodes: &[Node]) -> Option<String> {
    let names: Vec<String> = words(nodes)
        .iter()
        .map(|word| match word.as_slice() {
            [Node::Ident(name)] => Some(name.to_ascii_lowercase()),
            _ => None,
        })
        .collect::<Option<_>>()?;
    crate::style::canonical_display(&names)
}

const HORIZONTAL: [&str; 2] = ["left", "right"];
const VERTICAL: [&str; 2] = ["top", "bottom"];

fn keyword(word: &[Node]) -> Option<String> {
    match word {
        [Node::Ident(name)] => Some(name.to_ascii_lowercase()),
        _ => None,
    }
}

fn origin(nodes: &[Node], style: Style) -> String {
    let parts = words(nodes);
    let texts: Vec<String> = parts
        .iter()
        .map(|part| write(&zeroed(part), style))
        .collect();
    let keywords: Vec<Option<String>> = parts.iter().map(|part| keyword(part)).collect();
    match (texts.as_slice(), keywords.as_slice()) {
        ([only], [kind]) => {
            if kind.as_deref().is_some_and(|kind| VERTICAL.contains(&kind)) {
                format!("center {only}")
            } else {
                format!("{only} center")
            }
        }
        ([a, b, rest @ ..], [ka, kb, ..]) => {
            let swap = ka.as_deref().is_some_and(|kind| VERTICAL.contains(&kind))
                || kb.as_deref().is_some_and(|kind| HORIZONTAL.contains(&kind));
            let mut out = if swap {
                vec![b.clone(), a.clone()]
            } else {
                vec![a.clone(), b.clone()]
            };
            out.extend(rest.iter().cloned());
            out.join(" ")
        }
        _ => texts.join(" "),
    }
}

fn zeroed(part: &[Node]) -> Vec<Node> {
    match part {
        [Node::Number(value)] if *value == 0.0 => vec![Node::Dim(0.0, "px".to_owned())],
        other => other.to_vec(),
    }
}

const ALPHA: [&str; 6] = [
    "opacity",
    "fill-opacity",
    "stroke-opacity",
    "flood-opacity",
    "stop-opacity",
    "shape-image-threshold",
];

const CASED: [&str; 27] = [
    "animation-name",
    "grid-area",
    "grid-row",
    "grid-column",
    "grid-row-start",
    "grid-row-end",
    "grid-column-start",
    "grid-column-end",
    "counter-reset",
    "counter-increment",
    "counter-set",
    "container-name",
    "view-transition-name",
    "view-transition-class",
    "view-transition-group",
    "anchor-name",
    "anchor-scope",
    "position-anchor",
    "scroll-timeline-name",
    "view-timeline-name",
    "timeline-scope",
    "will-change",
    "font-feature-settings",
    "font-palette",
    "position-try-fallbacks",
    "grid-template-areas",
    "page",
];

fn generic(name: &str, nodes: &[Node], style: Style) -> String {
    let mut nodes = clean(nodes);
    for index in 0..nodes.len() {
        if matches!(nodes[index], Node::Number(value) if value == 0.0) {
            let mut probe = nodes.clone();
            probe[index] = Node::Number(1.0);
            if !supports_declaration(name, &write(&probe, style)) {
                nodes[index] = Node::Dim(0.0, "px".to_owned());
            }
        }
    }
    write(&nodes, style)
}

pub fn longhand_value(name: &str, value: &str) -> Option<String> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    if name.starts_with("--") {
        return Some(value.to_owned());
    }
    let lower = value.to_ascii_lowercase();
    if WIDE.contains(&lower.as_str()) {
        return Some(lower);
    }
    let nodes = parse(value);
    if has_variable(&nodes) {
        return Some(value.to_owned());
    }
    let style = Style {
        keep_case: CASED.contains(&name) || name == "font-family" || name == "transition-property",
    };
    let mut normalized = write(&nodes, style);
    if name == "display"
        && let Some(canonical) = display(&nodes)
    {
        normalized = canonical;
    }
    let unwrapped = normalized
        .strip_prefix("calc(")
        .and_then(|rest| rest.strip_suffix(')'))
        .filter(|inner| !inner.contains(' '));
    if is_property(name)
        && !supports_declaration(name, &normalized)
        && !supports_declaration(name, value)
        && !unwrapped.is_some_and(|inner| supports_declaration(name, inner))
    {
        return None;
    }
    Some(match name {
        "font-family" => font_family(&nodes),
        "box-shadow" | "text-shadow" => shadows(&nodes, style),
        "display" => normalized,
        "transform-origin" | "perspective-origin" | "object-position" => origin(&nodes, style),
        "offset-anchor" | "offset-position" if !matches!(lower.as_str(), "auto" | "normal") => {
            origin(&nodes, style)
        }
        "offset-path" => offset_path(&nodes, style),
        "offset-rotate" => {
            let mut parts: Vec<String> = words(&nodes)
                .iter()
                .map(|part| write(part, style))
                .collect();
            if parts.len() == 2 && matches!(parts[1].as_str(), "auto" | "reverse") {
                parts.swap(0, 1);
            }
            parts.join(" ")
        }
        "aspect-ratio" => {
            let parts = words(&nodes);
            match parts.last().map(Vec::as_slice) {
                Some([Node::Number(_)]) if !clean(&nodes).contains(&Node::Slash) => {
                    format!("{normalized} / 1")
                }
                _ => normalized,
            }
        }
        "background-repeat" | "mask-repeat" => repeat(&nodes),
        "z-index" | "order" => crate::values::literal_integer(value).map_or_else(
            || generic(name, &nodes, style),
            |integer| integer.to_string(),
        ),
        "-webkit-border-image" if !is_wide(&normalized) => {
            crate::paint::webkit_border_image_css(&normalized)?
        }
        "transition-property" => transition_property(&nodes),
        _ if ALPHA.contains(&name) => match clean(&nodes).as_slice() {
            [Node::Percent(value)] => number(value / 100.0),
            _ => normalized,
        },
        _ => generic(name, &nodes, style),
    })
}

fn offset_path(nodes: &[Node], style: Style) -> String {
    let parts = words(nodes);
    let shaped = parts.len() > 1;
    parts
        .iter()
        .filter(|part| {
            !(shaped
                && matches!(part.as_slice(), [Node::Ident(name)] if name.eq_ignore_ascii_case("border-box")))
        })
        .map(|part| match part.as_slice() {
            [Node::Func(name, args)] if name.eq_ignore_ascii_case("ray") => {
                let kept: Vec<Node> = words(args)
                    .into_iter()
                    .filter(|word| {
                        !matches!(word.as_slice(), [Node::Ident(size)] if size.eq_ignore_ascii_case("closest-side"))
                    })
                    .flat_map(|word| std::iter::once(Node::Space).chain(word))
                    .skip(1)
                    .collect();
                write(&[Node::Func(name.clone(), kept)], style)
            }
            [Node::Func(name, args)] if name.eq_ignore_ascii_case("path") => {
                let args: Vec<Node> = args
                    .iter()
                    .map(|arg| match arg {
                        Node::Str(data) => Node::Str(
                            crate::svg::path_data(data).unwrap_or_else(|| data.clone()),
                        ),
                        other => other.clone(),
                    })
                    .collect();
                write(&[Node::Func(name.clone(), args)], style)
            }
            _ => write(part, style),
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn transition_property(nodes: &[Node]) -> String {
    split(nodes, &Node::Comma)
        .iter()
        .map(|part| match part.as_slice() {
            [Node::Ident(name)] => {
                let lower = name.to_ascii_lowercase();
                if lower == "all" || lower == "none" || is_property(&lower) {
                    lower
                } else {
                    identifier(name)
                }
            }
            other => write(other, Style::default()),
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn is_property(name: &str) -> bool {
    thread_local! {
        static INITIAL: ComputedStyle = ComputedStyle::initial(&Env::default());
    }
    INITIAL.with(|initial| initial.css_value(name).is_some())
}

fn repeat(nodes: &[Node]) -> String {
    split(nodes, &Node::Comma)
        .iter()
        .map(|layer| {
            let parts: Vec<String> = words(layer)
                .iter()
                .map(|word| write(word, Style::default()))
                .collect();
            match parts.as_slice() {
                [x, y] if x == y => x.clone(),
                [x, y] if x == "repeat" && y == "no-repeat" => "repeat-x".to_owned(),
                [x, y] if x == "no-repeat" && y == "repeat" => "repeat-y".to_owned(),
                _ => parts.join(" "),
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Box,
    Pair,
    Parts,
    Border,
    Radius,
    Flex,
    Transition,
    Animation,
    Background,
    Position,
    Font,
    Grid,
    WhiteSpace,
    PageBreak,
    Variant,
    BorderImage,
    Offset,
    Same,
}

struct Shorthand {
    name: &'static str,
    kind: Kind,
    longhands: &'static [&'static str],
    defaults: &'static [&'static str],
    order: &'static [usize],
}

const BORDER_LONGHANDS: &[&str] = &[
    "border-top-color",
    "border-top-style",
    "border-top-width",
    "border-right-color",
    "border-right-style",
    "border-right-width",
    "border-bottom-color",
    "border-bottom-style",
    "border-bottom-width",
    "border-left-color",
    "border-left-style",
    "border-left-width",
    "border-image-source",
    "border-image-slice",
    "border-image-width",
    "border-image-outset",
    "border-image-repeat",
];

const FONT_LONGHANDS: &[&str] = &[
    "font-style",
    "font-variant-ligatures",
    "font-variant-caps",
    "font-variant-numeric",
    "font-variant-east-asian",
    "font-variant-alternates",
    "font-variant-position",
    "font-variant-emoji",
    "font-weight",
    "font-stretch",
    "font-size",
    "line-height",
    "font-family",
    "font-optical-sizing",
    "font-size-adjust",
    "font-kerning",
    "font-feature-settings",
    "font-variation-settings",
    "font-language-override",
];

const FONT_DEFAULTS: &[&str] = &[
    "normal", "normal", "normal", "normal", "normal", "normal", "normal", "normal", "normal",
    "normal", "medium", "normal", "", "auto", "none", "auto", "normal", "normal", "normal",
];

const ANIMATION_LONGHANDS: &[&str] = &[
    "animation-duration",
    "animation-timing-function",
    "animation-delay",
    "animation-iteration-count",
    "animation-direction",
    "animation-fill-mode",
    "animation-play-state",
    "animation-name",
    "animation-timeline",
    "animation-range-start",
    "animation-range-end",
];

const BACKGROUND_LONGHANDS: &[&str] = &[
    "background-image",
    "background-position-x",
    "background-position-y",
    "background-size",
    "background-repeat",
    "background-attachment",
    "background-origin",
    "background-clip",
    "background-color",
];

const BACKGROUND_DEFAULTS: &[&str] = &[
    "none",
    "0%",
    "0%",
    "auto",
    "repeat",
    "scroll",
    "padding-box",
    "border-box",
    "transparent",
];

macro_rules! sh {
    ($name:literal, $kind:ident, [$($l:literal),*], [$($d:literal),*], [$($o:literal),*]) => {
        Shorthand { name: $name, kind: Kind::$kind, longhands: &[$($l),*], defaults: &[$($d),*], order: &[$($o),*] }
    };
}

static SHORTHANDS: &[Shorthand] = &[
    sh!(
        "marker",
        Same,
        ["marker-start", "marker-mid", "marker-end"],
        [],
        [0, 1, 2]
    ),
    sh!(
        "offset",
        Offset,
        [
            "offset-position",
            "offset-path",
            "offset-distance",
            "offset-rotate",
            "offset-anchor"
        ],
        ["normal", "none", "0px", "auto", "auto"],
        [0, 1, 2, 3, 4]
    ),
    Shorthand {
        name: "border",
        kind: Kind::Border,
        longhands: BORDER_LONGHANDS,
        defaults: &[
            "currentcolor",
            "none",
            "medium",
            "currentcolor",
            "none",
            "medium",
            "currentcolor",
            "none",
            "medium",
            "currentcolor",
            "none",
            "medium",
            "none",
            "100%",
            "1",
            "0",
            "stretch",
        ],
        order: &[2, 5, 8, 11, 1, 4, 7, 10, 0, 3, 6, 9, 12, 13, 14, 15, 16],
    },
    sh!(
        "border-width",
        Box,
        [
            "border-top-width",
            "border-right-width",
            "border-bottom-width",
            "border-left-width"
        ],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "border-style",
        Box,
        [
            "border-top-style",
            "border-right-style",
            "border-bottom-style",
            "border-left-style"
        ],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "border-color",
        Box,
        [
            "border-top-color",
            "border-right-color",
            "border-bottom-color",
            "border-left-color"
        ],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "border-top",
        Parts,
        ["border-top-width", "border-top-style", "border-top-color"],
        ["medium", "none", "currentcolor"],
        [0, 1, 2]
    ),
    sh!(
        "border-right",
        Parts,
        [
            "border-right-width",
            "border-right-style",
            "border-right-color"
        ],
        ["medium", "none", "currentcolor"],
        [0, 1, 2]
    ),
    sh!(
        "border-bottom",
        Parts,
        [
            "border-bottom-width",
            "border-bottom-style",
            "border-bottom-color"
        ],
        ["medium", "none", "currentcolor"],
        [0, 1, 2]
    ),
    sh!(
        "border-left",
        Parts,
        [
            "border-left-width",
            "border-left-style",
            "border-left-color"
        ],
        ["medium", "none", "currentcolor"],
        [0, 1, 2]
    ),
    sh!(
        "border-image",
        BorderImage,
        [
            "border-image-source",
            "border-image-slice",
            "border-image-width",
            "border-image-outset",
            "border-image-repeat"
        ],
        ["none", "100%", "1", "0", "stretch"],
        [0, 1, 2, 3, 4]
    ),
    sh!(
        "border-block",
        Border,
        [
            "border-block-start-color",
            "border-block-start-style",
            "border-block-start-width",
            "border-block-end-color",
            "border-block-end-style",
            "border-block-end-width"
        ],
        [
            "currentcolor",
            "none",
            "medium",
            "currentcolor",
            "none",
            "medium"
        ],
        [2, 5, 1, 4, 0, 3]
    ),
    sh!(
        "border-inline",
        Border,
        [
            "border-inline-start-color",
            "border-inline-start-style",
            "border-inline-start-width",
            "border-inline-end-color",
            "border-inline-end-style",
            "border-inline-end-width"
        ],
        [
            "currentcolor",
            "none",
            "medium",
            "currentcolor",
            "none",
            "medium"
        ],
        [2, 5, 1, 4, 0, 3]
    ),
    sh!(
        "border-block-start",
        Parts,
        [
            "border-block-start-width",
            "border-block-start-style",
            "border-block-start-color"
        ],
        ["initial", "initial", "initial"],
        [0, 1, 2]
    ),
    sh!(
        "border-block-end",
        Parts,
        [
            "border-block-end-width",
            "border-block-end-style",
            "border-block-end-color"
        ],
        ["initial", "initial", "initial"],
        [0, 1, 2]
    ),
    sh!(
        "border-inline-start",
        Parts,
        [
            "border-inline-start-width",
            "border-inline-start-style",
            "border-inline-start-color"
        ],
        ["initial", "initial", "initial"],
        [0, 1, 2]
    ),
    sh!(
        "border-inline-end",
        Parts,
        [
            "border-inline-end-width",
            "border-inline-end-style",
            "border-inline-end-color"
        ],
        ["initial", "initial", "initial"],
        [0, 1, 2]
    ),
    sh!(
        "border-block-width",
        Pair,
        ["border-block-start-width", "border-block-end-width"],
        [],
        [0, 1]
    ),
    sh!(
        "border-block-style",
        Pair,
        ["border-block-start-style", "border-block-end-style"],
        [],
        [0, 1]
    ),
    sh!(
        "border-block-color",
        Pair,
        ["border-block-start-color", "border-block-end-color"],
        [],
        [0, 1]
    ),
    sh!(
        "border-inline-width",
        Pair,
        ["border-inline-start-width", "border-inline-end-width"],
        [],
        [0, 1]
    ),
    sh!(
        "border-inline-style",
        Pair,
        ["border-inline-start-style", "border-inline-end-style"],
        [],
        [0, 1]
    ),
    sh!(
        "border-inline-color",
        Pair,
        ["border-inline-start-color", "border-inline-end-color"],
        [],
        [0, 1]
    ),
    sh!(
        "border-radius",
        Radius,
        [
            "border-top-left-radius",
            "border-top-right-radius",
            "border-bottom-right-radius",
            "border-bottom-left-radius"
        ],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "corner-shape",
        Box,
        [
            "corner-top-left-shape",
            "corner-top-right-shape",
            "corner-bottom-right-shape",
            "corner-bottom-left-shape"
        ],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "corner-top-shape",
        Pair,
        ["corner-top-left-shape", "corner-top-right-shape"],
        [],
        [0, 1]
    ),
    sh!(
        "corner-right-shape",
        Pair,
        ["corner-top-right-shape", "corner-bottom-right-shape"],
        [],
        [0, 1]
    ),
    sh!(
        "corner-bottom-shape",
        Pair,
        ["corner-bottom-left-shape", "corner-bottom-right-shape"],
        [],
        [0, 1]
    ),
    sh!(
        "corner-left-shape",
        Pair,
        ["corner-top-left-shape", "corner-bottom-left-shape"],
        [],
        [0, 1]
    ),
    sh!(
        "margin",
        Box,
        ["margin-top", "margin-right", "margin-bottom", "margin-left"],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "padding",
        Box,
        [
            "padding-top",
            "padding-right",
            "padding-bottom",
            "padding-left"
        ],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "inset",
        Box,
        ["top", "right", "bottom", "left"],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "scroll-margin",
        Box,
        [
            "scroll-margin-top",
            "scroll-margin-right",
            "scroll-margin-bottom",
            "scroll-margin-left"
        ],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "scroll-padding",
        Box,
        [
            "scroll-padding-top",
            "scroll-padding-right",
            "scroll-padding-bottom",
            "scroll-padding-left"
        ],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "margin-block",
        Pair,
        ["margin-block-start", "margin-block-end"],
        [],
        [0, 1]
    ),
    sh!(
        "margin-inline",
        Pair,
        ["margin-inline-start", "margin-inline-end"],
        [],
        [0, 1]
    ),
    sh!(
        "padding-block",
        Pair,
        ["padding-block-start", "padding-block-end"],
        [],
        [0, 1]
    ),
    sh!(
        "padding-inline",
        Pair,
        ["padding-inline-start", "padding-inline-end"],
        [],
        [0, 1]
    ),
    sh!(
        "inset-block",
        Pair,
        ["inset-block-start", "inset-block-end"],
        [],
        [0, 1]
    ),
    sh!(
        "inset-inline",
        Pair,
        ["inset-inline-start", "inset-inline-end"],
        [],
        [0, 1]
    ),
    sh!(
        "scroll-margin-block",
        Pair,
        ["scroll-margin-block-start", "scroll-margin-block-end"],
        [],
        [0, 1]
    ),
    sh!(
        "scroll-margin-inline",
        Pair,
        ["scroll-margin-inline-start", "scroll-margin-inline-end"],
        [],
        [0, 1]
    ),
    sh!(
        "scroll-padding-block",
        Pair,
        ["scroll-padding-block-start", "scroll-padding-block-end"],
        [],
        [0, 1]
    ),
    sh!(
        "scroll-padding-inline",
        Pair,
        ["scroll-padding-inline-start", "scroll-padding-inline-end"],
        [],
        [0, 1]
    ),
    sh!("gap", Pair, ["row-gap", "column-gap"], [], [0, 1]),
    sh!("grid-gap", Pair, ["row-gap", "column-gap"], [], [0, 1]),
    sh!("overflow", Pair, ["overflow-x", "overflow-y"], [], [0, 1]),
    sh!("page-break-after", PageBreak, ["break-after"], [], [0]),
    sh!("page-break-before", PageBreak, ["break-before"], [], [0]),
    sh!("page-break-inside", PageBreak, ["break-inside"], [], [0]),
    sh!(
        "overscroll-behavior",
        Pair,
        ["overscroll-behavior-x", "overscroll-behavior-y"],
        [],
        [0, 1]
    ),
    sh!(
        "place-content",
        Pair,
        ["align-content", "justify-content"],
        [],
        [0, 1]
    ),
    sh!(
        "place-items",
        Pair,
        ["align-items", "justify-items"],
        [],
        [0, 1]
    ),
    sh!(
        "place-self",
        Pair,
        ["align-self", "justify-self"],
        [],
        [0, 1]
    ),
    sh!(
        "contain-intrinsic-size",
        Pair,
        ["contain-intrinsic-width", "contain-intrinsic-height"],
        [],
        [0, 1]
    ),
    sh!(
        "outline",
        Parts,
        ["outline-width", "outline-style", "outline-color"],
        ["initial", "initial", "initial"],
        [0, 1, 2]
    ),
    sh!(
        "column-rule",
        Parts,
        [
            "column-rule-width",
            "column-rule-style",
            "column-rule-color"
        ],
        ["medium", "none", "currentcolor"],
        [0, 1, 2]
    ),
    sh!(
        "list-style",
        Parts,
        ["list-style-position", "list-style-image", "list-style-type"],
        ["initial", "initial", "initial"],
        [0, 1, 2]
    ),
    sh!(
        "text-decoration",
        Parts,
        [
            "text-decoration-line",
            "text-decoration-thickness",
            "text-decoration-style",
            "text-decoration-color"
        ],
        ["initial", "initial", "initial", "initial"],
        [0, 1, 2, 3]
    ),
    sh!(
        "text-box",
        Parts,
        ["text-box-trim", "text-box-edge"],
        ["trim-both", "auto"],
        [0, 1]
    ),
    sh!(
        "-webkit-text-stroke",
        Parts,
        ["-webkit-text-stroke-width", "-webkit-text-stroke-color"],
        ["initial", "initial"],
        [0, 1]
    ),
    sh!(
        "text-emphasis",
        Parts,
        ["text-emphasis-style", "text-emphasis-color"],
        ["initial", "initial"],
        [0, 1]
    ),
    sh!(
        "text-wrap",
        Parts,
        ["text-wrap-mode", "text-wrap-style"],
        ["initial", "initial"],
        [0, 1]
    ),
    sh!(
        "flex-flow",
        Parts,
        ["flex-direction", "flex-wrap"],
        ["row", "nowrap"],
        [0, 1]
    ),
    sh!(
        "columns",
        Parts,
        [
            "column-width",
            "column-count",
            "column-height",
            "column-wrap"
        ],
        ["auto", "auto", "auto", "auto"],
        [0, 1, 2, 3]
    ),
    sh!(
        "container",
        Parts,
        ["container-name", "container-type"],
        ["none", "normal"],
        [0, 1]
    ),
    sh!(
        "flex",
        Flex,
        ["flex-grow", "flex-shrink", "flex-basis"],
        [],
        [0, 1, 2]
    ),
    sh!(
        "transition",
        Transition,
        [
            "transition-property",
            "transition-duration",
            "transition-timing-function",
            "transition-delay",
            "transition-behavior"
        ],
        ["all", "0s", "ease", "0s", "normal"],
        [4, 1, 2, 3, 0]
    ),
    Shorthand {
        name: "animation",
        kind: Kind::Animation,
        longhands: ANIMATION_LONGHANDS,
        defaults: &[
            "auto", "ease", "0s", "1", "normal", "none", "running", "none", "auto", "normal",
            "normal",
        ],
        order: &[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    },
    Shorthand {
        name: "background",
        kind: Kind::Background,
        longhands: BACKGROUND_LONGHANDS,
        defaults: BACKGROUND_DEFAULTS,
        order: &[0, 1, 2, 3, 4, 5, 6, 7, 8],
    },
    sh!(
        "background-position",
        Position,
        ["background-position-x", "background-position-y"],
        [],
        [0, 1]
    ),
    Shorthand {
        name: "font",
        kind: Kind::Font,
        longhands: FONT_LONGHANDS,
        defaults: FONT_DEFAULTS,
        order: &[
            0, 2, 1, 3, 4, 5, 14, 18, 15, 13, 16, 17, 6, 7, 8, 9, 10, 11, 12,
        ],
    },
    sh!(
        "grid-area",
        Grid,
        [
            "grid-row-start",
            "grid-column-start",
            "grid-row-end",
            "grid-column-end"
        ],
        [],
        [0, 1, 2, 3]
    ),
    sh!(
        "grid-row",
        Grid,
        ["grid-row-start", "grid-row-end"],
        [],
        [0, 1]
    ),
    sh!(
        "grid-column",
        Grid,
        ["grid-column-start", "grid-column-end"],
        [],
        [0, 1]
    ),
    sh!(
        "white-space",
        WhiteSpace,
        ["white-space-collapse", "text-wrap-mode"],
        [],
        [0, 1]
    ),
    sh!(
        "font-variant",
        Variant,
        [
            "font-variant-ligatures",
            "font-variant-caps",
            "font-variant-alternates",
            "font-variant-numeric",
            "font-variant-east-asian",
            "font-variant-position",
            "font-variant-emoji"
        ],
        [],
        [0, 1, 2, 3, 4, 5, 6]
    ),
    sh!(
        "font-synthesis",
        Variant,
        [
            "font-synthesis-weight",
            "font-synthesis-style",
            "font-synthesis-small-caps"
        ],
        [],
        [0, 1, 2]
    ),
];

fn shorthand(name: &str) -> Option<&'static Shorthand> {
    SHORTHANDS.iter().find(|shorthand| shorthand.name == name)
}

fn is_wide(value: &str) -> bool {
    WIDE.contains(&value)
}

fn box_values(parts: &[String]) -> Option<[String; 4]> {
    Some(match parts {
        [a] => [a.clone(), a.clone(), a.clone(), a.clone()],
        [a, b] => [a.clone(), b.clone(), a.clone(), b.clone()],
        [a, b, c] => [a.clone(), b.clone(), c.clone(), b.clone()],
        [a, b, c, d] => [a.clone(), b.clone(), c.clone(), d.clone()],
        _ => return None,
    })
}

fn collapse(values: &[&str]) -> String {
    match values {
        [t, r, b, l] if l == r && b == t && r == t => (*t).to_owned(),
        [t, r, b, l] if l == r && b == t => format!("{t} {r}"),
        [t, r, b, l] if l == r => format!("{t} {r} {b}"),
        _ => values.join(" "),
    }
}

fn texts(nodes: &[Node]) -> Vec<String> {
    words(nodes)
        .iter()
        .map(|word| write(word, Style { keep_case: true }))
        .collect()
}

fn assign_parts(shorthand: &Shorthand, parts: &[String]) -> Option<Vec<Option<String>>> {
    let mut slots: Vec<Option<String>> = vec![None; shorthand.longhands.len()];
    let mut at = 0;
    if shorthand.name == "list-style"
        && let [only] = parts
        && only.eq_ignore_ascii_case("none")
    {
        slots[2] = Some("none".to_owned());
        return Some(slots);
    }
    if shorthand.name == "text-box"
        && let [only] = parts
        && only.eq_ignore_ascii_case("normal")
    {
        return Some(vec![Some("none".to_owned()), Some("auto".to_owned())]);
    }
    while at < parts.len() {
        let mut matched = false;
        for end in (at + 1..=parts.len()).rev() {
            let candidate = parts[at..end].join(" ");
            for (index, longhand) in shorthand.longhands.iter().enumerate() {
                if slots[index].is_some() {
                    continue;
                }
                if let Some(value) = longhand_value(longhand, &candidate)
                    && !is_wide(&value)
                {
                    slots[index] = Some(value);
                    at = end;
                    matched = true;
                    break;
                }
            }
            if matched {
                break;
            }
        }
        if !matched {
            return None;
        }
    }
    Some(slots)
}

fn expand(shorthand: &Shorthand, value: &str) -> Option<Vec<(String, String)>> {
    let lower = value.trim().to_ascii_lowercase();
    if is_wide(&lower) {
        return Some(
            shorthand
                .longhands
                .iter()
                .map(|longhand| ((*longhand).to_owned(), lower.clone()))
                .collect(),
        );
    }
    let nodes = parse(value);
    if has_variable(&nodes) {
        return None;
    }
    let values: Vec<String> = match shorthand.kind {
        Kind::Box => {
            let parts = texts(&nodes);
            let quad = box_values(&parts)?;
            shorthand
                .longhands
                .iter()
                .zip(quad)
                .map(|(longhand, part)| longhand_value(longhand, &part).filter(|v| !is_wide(v)))
                .collect::<Option<_>>()?
        }
        Kind::Same => {
            let value = longhand_value(shorthand.longhands[0], value).filter(|v| !is_wide(v))?;
            vec![value; shorthand.longhands.len()]
        }
        Kind::Pair => {
            let parts = texts(&nodes);
            let (a, b) = match parts.as_slice() {
                [a] => (a.clone(), a.clone()),
                [a, b] => (a.clone(), b.clone()),
                _ => return None,
            };
            vec![
                longhand_value(shorthand.longhands[0], &a).filter(|v| !is_wide(v))?,
                longhand_value(shorthand.longhands[1], &b).filter(|v| !is_wide(v))?,
            ]
        }
        Kind::Parts => {
            let parts = texts(&nodes);
            let slots = assign_parts(shorthand, &parts)?;
            slots
                .into_iter()
                .zip(shorthand.defaults)
                .map(|(slot, default)| slot.unwrap_or_else(|| (*default).to_owned()))
                .collect()
        }
        Kind::Border => {
            let side = shorthand
                .longhands
                .iter()
                .position(|longhand| longhand.ends_with("-color"))
                .unwrap_or(0);
            let width = shorthand.longhands[side + 2];
            let style = shorthand.longhands[side + 1];
            let color = shorthand.longhands[side];
            let parts = texts(&nodes);
            let mut slots: [Option<String>; 3] = [None, None, None];
            let names = [width, style, color];
            let mut at = 0;
            while at < parts.len() {
                let mut matched = false;
                for (index, longhand) in names.iter().enumerate() {
                    if slots[index].is_some() {
                        continue;
                    }
                    if let Some(value) = longhand_value(longhand, &parts[at])
                        && !is_wide(&value)
                    {
                        slots[index] = Some(value);
                        matched = true;
                        break;
                    }
                }
                if !matched {
                    return None;
                }
                at += 1;
            }
            let [w, s, c] = slots;
            let w = w.unwrap_or_else(|| "medium".to_owned());
            let s = s.unwrap_or_else(|| "none".to_owned());
            let c = c.unwrap_or_else(|| "currentcolor".to_owned());
            shorthand
                .longhands
                .iter()
                .zip(shorthand.defaults)
                .map(|(longhand, default)| {
                    if longhand.ends_with("-width") && !longhand.starts_with("border-image") {
                        w.clone()
                    } else if longhand.ends_with("-style") {
                        s.clone()
                    } else if longhand.ends_with("-color") {
                        c.clone()
                    } else {
                        (*default).to_owned()
                    }
                })
                .collect()
        }
        Kind::Offset => {
            let parts = crate::motion_path::expand(
                value,
                &crate::values::Units::viewport([0.0; 2], 16.0),
                false,
            )?;
            shorthand
                .longhands
                .iter()
                .map(|longhand| {
                    let (_, part) = parts.iter().find(|(name, _)| name == longhand)?;
                    longhand_value(longhand, part)
                })
                .collect::<Option<_>>()?
        }
        Kind::BorderImage => crate::paint::border_image_parts(value)?
            .into_iter()
            .zip(shorthand.longhands.iter().zip(shorthand.defaults))
            .map(|(part, (longhand, default))| match part {
                Some(part) => longhand_value(longhand, &part),
                None => Some((*default).to_owned()),
            })
            .collect::<Option<_>>()?,
        Kind::Radius => radius(&nodes)?,
        Kind::Flex => flex(&nodes)?,
        Kind::Transition => transition(shorthand, &nodes)?,
        Kind::Animation => animation(shorthand, &nodes)?,
        Kind::Background => background(&nodes)?,
        Kind::Position => {
            let layers = split(&nodes, &Node::Comma);
            let mut xs = Vec::new();
            let mut ys = Vec::new();
            for layer in layers {
                let (x, y) = position(&words(&layer))?;
                xs.push(x);
                ys.push(y);
            }
            vec![xs.join(", "), ys.join(", ")]
        }
        Kind::Font => font(&nodes)?,
        Kind::Grid => grid(shorthand, &nodes)?,
        Kind::Variant => crate::variant::expand(shorthand.name, value)?
            .into_iter()
            .map(|(longhand, value)| longhand_value(&longhand, &value))
            .collect::<Option<_>>()?,
        Kind::PageBreak => vec![match lower.as_str() {
            "auto" | "avoid" => lower.clone(),
            "always" if shorthand.name != "page-break-inside" => "page".to_owned(),
            "left" | "right" if shorthand.name != "page-break-inside" => lower.clone(),
            _ => return None,
        }],
        Kind::WhiteSpace => {
            let pair = match lower.as_str() {
                "normal" => ("collapse", "wrap"),
                "pre" => ("preserve", "nowrap"),
                "nowrap" => ("collapse", "nowrap"),
                "pre-wrap" => ("preserve", "wrap"),
                "pre-line" => ("preserve-breaks", "wrap"),
                "break-spaces" => ("break-spaces", "wrap"),
                _ => return None,
            };
            vec![pair.0.to_owned(), pair.1.to_owned()]
        }
    };
    Some(
        shorthand
            .order
            .iter()
            .map(|index| {
                (
                    shorthand.longhands[*index].to_owned(),
                    values[*index].clone(),
                )
            })
            .collect(),
    )
}

fn radius(nodes: &[Node]) -> Option<Vec<String>> {
    let halves = split(nodes, &Node::Slash);
    let corner =
        |text: &str| longhand_value("border-top-left-radius", text).filter(|v| !is_wide(v));
    let horizontal: Vec<String> = texts(halves.first()?)
        .iter()
        .map(|part| corner(part))
        .collect::<Option<_>>()?;
    let horizontal = box_values(&horizontal)?;
    let vertical = match halves.as_slice() {
        [_] => horizontal.clone(),
        [_, second] => {
            let parts: Vec<String> = texts(second)
                .iter()
                .map(|part| corner(part))
                .collect::<Option<_>>()?;
            box_values(&parts)?
        }
        _ => return None,
    };
    Some(
        horizontal
            .iter()
            .zip(&vertical)
            .map(|(h, v)| {
                if h == v {
                    h.clone()
                } else {
                    format!("{h} {v}")
                }
            })
            .collect(),
    )
}

fn flex(nodes: &[Node]) -> Option<Vec<String>> {
    let parts = words(nodes);
    if let [only] = parts.as_slice() {
        match keyword(only).as_deref() {
            Some("none") => return Some(vec!["0".into(), "0".into(), "auto".into()]),
            Some("auto") => return Some(vec!["1".into(), "1".into(), "auto".into()]),
            _ => {}
        }
    }
    let mut grow: Option<String> = None;
    let mut shrink: Option<String> = None;
    let mut basis: Option<String> = None;
    for part in &parts {
        match part.as_slice() {
            [Node::Number(value)] if *value >= 0.0 && grow.is_none() && basis.is_none() => {
                grow = Some(number(*value));
            }
            [Node::Number(value)]
                if *value >= 0.0 && grow.is_some() && shrink.is_none() && basis.is_none() =>
            {
                shrink = Some(number(*value));
            }
            [Node::Number(value)] if *value == 0.0 && basis.is_none() => basis = Some("0px".into()),
            _ if basis.is_none() => {
                basis = Some(
                    longhand_value("flex-basis", &write(part, Style::default()))
                        .filter(|value| !is_wide(value))?,
                );
            }
            _ => return None,
        }
    }
    if grow.is_none() && basis.is_none() {
        return None;
    }
    Some(vec![
        grow.unwrap_or_else(|| "1".into()),
        shrink.unwrap_or_else(|| "1".into()),
        basis.unwrap_or_else(|| "0%".into()),
    ])
}

const TIMING: [&str; 7] = [
    "ease",
    "ease-in",
    "ease-out",
    "ease-in-out",
    "linear",
    "step-start",
    "step-end",
];

fn is_time(word: &[Node]) -> bool {
    matches!(word, [Node::Dim(_, unit)] if unit == "s" || unit == "ms")
        || matches!(word, [Node::Func(name, _)] if name == "calc")
}

fn is_timing(word: &[Node]) -> bool {
    match word {
        [Node::Ident(name)] => TIMING.contains(&name.to_ascii_lowercase().as_str()),
        [Node::Func(name, _)] => matches!(name.as_str(), "cubic-bezier" | "steps" | "linear"),
        _ => false,
    }
}

fn lists(columns: Vec<Vec<String>>) -> Vec<String> {
    columns
        .into_iter()
        .map(|column| column.join(", "))
        .collect()
}

fn transition(shorthand: &Shorthand, nodes: &[Node]) -> Option<Vec<String>> {
    let items = split(nodes, &Node::Comma);
    let mut columns: Vec<Vec<String>> = vec![Vec::new(); 5];
    for single in &items {
        let mut slots: [Option<String>; 5] = Default::default();
        for word in words(single) {
            let text = write(&word, Style::default());
            let index = if is_time(&word) {
                if slots[1].is_none() { 1 } else { 3 }
            } else if is_timing(&word) {
                2
            } else if matches!(keyword(&word).as_deref(), Some("normal" | "allow-discrete")) {
                4
            } else {
                0
            };
            if slots[index].is_some() {
                return None;
            }
            let value =
                longhand_value(shorthand.longhands[index], &text).filter(|v| !is_wide(v))?;
            if index == 0 && value == "none" && items.len() > 1 {
                return None;
            }
            slots[index] = Some(value);
        }
        for (index, slot) in slots.into_iter().enumerate() {
            columns[index].push(slot.unwrap_or_else(|| shorthand.defaults[index].to_owned()));
        }
    }
    Some(lists(columns))
}

fn animation(shorthand: &Shorthand, nodes: &[Node]) -> Option<Vec<String>> {
    let items = split(nodes, &Node::Comma);
    let mut columns: Vec<Vec<String>> = vec![Vec::new(); 8];
    for single in &items {
        let mut slots: [Option<String>; 8] = Default::default();
        for word in words(single) {
            let text = write(&word, Style { keep_case: true });
            let name = keyword(&word);
            let candidates: Vec<usize> = if is_time(&word) {
                vec![0, 2]
            } else if is_timing(&word) {
                vec![1]
            } else if matches!(word.as_slice(), [Node::Number(_)])
                || name.as_deref() == Some("infinite")
            {
                vec![3]
            } else {
                match name.as_deref() {
                    Some("normal" | "reverse" | "alternate" | "alternate-reverse") => vec![4, 7],
                    Some("none" | "forwards" | "backwards" | "both") => vec![5, 7],
                    Some("running" | "paused") => vec![6, 7],
                    _ => vec![7],
                }
            };
            let index = candidates
                .into_iter()
                .find(|index| slots[*index].is_none())?;
            let value =
                longhand_value(shorthand.longhands[index], &text).filter(|v| !is_wide(v))?;
            slots[index] = Some(value);
        }
        for (index, slot) in slots.into_iter().enumerate() {
            columns[index].push(slot.unwrap_or_else(|| shorthand.defaults[index].to_owned()));
        }
    }
    let mut out = lists(columns);
    out.extend(["auto".to_owned(), "normal".to_owned(), "normal".to_owned()]);
    Some(out)
}

fn position(parts: &[Vec<Node>]) -> Option<(String, String)> {
    let text = |part: &[Node]| write(&zeroed(part), Style::default());
    let kind = |part: &[Node]| keyword(part);
    let axis = |name: &str| {
        if HORIZONTAL.contains(&name) {
            Some('x')
        } else if VERTICAL.contains(&name) {
            Some('y')
        } else {
            None
        }
    };
    match parts {
        [one] => {
            let name = kind(one);
            if name.as_deref().and_then(axis) == Some('y') {
                Some(("center".into(), text(one)))
            } else {
                Some((text(one), "center".into()))
            }
        }
        [a, b] => {
            let ka = kind(a).as_deref().and_then(axis);
            let kb = kind(b).as_deref().and_then(axis);
            if ka == Some('y') || kb == Some('x') {
                Some((text(b), text(a)))
            } else {
                Some((text(a), text(b)))
            }
        }
        _ => {
            let mut groups: Vec<(Option<char>, Vec<String>)> = Vec::new();
            for part in parts {
                match kind(part) {
                    Some(name) => groups.push((axis(&name), vec![name])),
                    None => groups.last_mut()?.1.push(text(part)),
                }
            }
            let [(first_axis, first), (second_axis, second)] = groups.as_slice() else {
                return None;
            };
            let (x, y) = if *first_axis == Some('y') || *second_axis == Some('x') {
                (second, first)
            } else {
                (first, second)
            };
            Some((x.join(" "), y.join(" ")))
        }
    }
}

const BOXES: [&str; 4] = ["border-box", "padding-box", "content-box", "text"];
const REPEATS: [&str; 6] = [
    "repeat-x",
    "repeat-y",
    "repeat",
    "no-repeat",
    "space",
    "round",
];
const POSITIONS: [&str; 5] = ["left", "right", "top", "bottom", "center"];

fn background(nodes: &[Node]) -> Option<Vec<String>> {
    let layers = split(nodes, &Node::Comma);
    let mut columns: Vec<Vec<String>> = vec![Vec::new(); 8];
    let mut color = "transparent".to_owned();
    for (layer_index, layer) in layers.iter().enumerate() {
        let is_last = layer_index + 1 == layers.len();
        let parts = words(layer);
        let mut image: Option<String> = None;
        let mut place: Option<(String, String)> = None;
        let mut size: Option<String> = None;
        let mut repeats: Vec<String> = Vec::new();
        let mut attachment: Option<String> = None;
        let mut boxes: Vec<String> = Vec::new();
        let mut layer_color: Option<String> = None;
        let mut at = 0;
        while at < parts.len() {
            let part = &parts[at];
            let name = keyword(part);
            let is_position = |part: &[Node]| {
                keyword(part).is_some_and(|name| POSITIONS.contains(&name.as_str()))
                    || matches!(part, [Node::Dim(..) | Node::Percent(_)])
                    || matches!(part, [Node::Number(value)] if *value == 0.0)
                    || matches!(part, [Node::Func(name, _)] if name == "calc")
            };
            if is_position(part) && place.is_none() {
                let mut end = at;
                while end < parts.len() && end - at < 4 && is_position(&parts[end]) {
                    end += 1;
                }
                place = Some(position(&parts[at..end])?);
                at = end;
                if at < parts.len() && parts[at] == [Node::Slash] {
                    let mut finish = at + 1;
                    while finish < parts.len() && finish - at <= 2 {
                        let candidate = &parts[finish];
                        let size_like = matches!(
                            candidate.as_slice(),
                            [Node::Dim(..) | Node::Percent(_) | Node::Number(_)]
                        ) || matches!(
                            keyword(candidate).as_deref(),
                            Some("auto" | "cover" | "contain")
                        );
                        if !size_like {
                            break;
                        }
                        finish += 1;
                    }
                    let text = parts[at + 1..finish]
                        .iter()
                        .map(|part| write(part, Style::default()))
                        .collect::<Vec<_>>()
                        .join(" ");
                    size = Some(longhand_value("background-size", &text).filter(|v| !is_wide(v))?);
                    at = finish;
                }
                continue;
            }
            if let [Node::Slash] = part.as_slice() {
                return None;
            }
            let text = write(part, Style::default());
            if name.as_deref().is_some_and(|name| REPEATS.contains(&name)) && repeats.len() < 2 {
                repeats.push(text);
            } else if matches!(name.as_deref(), Some("scroll" | "fixed" | "local"))
                && attachment.is_none()
            {
                attachment = Some(text);
            } else if name.as_deref().is_some_and(|name| BOXES.contains(&name)) && boxes.len() < 2 {
                boxes.push(text);
            } else if image.is_none()
                && longhand_value("background-image", &text).is_some_and(|v| !is_wide(&v))
            {
                image = longhand_value("background-image", &text);
            } else if is_last && layer_color.is_none() {
                layer_color =
                    Some(longhand_value("background-color", &text).filter(|v| !is_wide(v))?);
            } else {
                return None;
            }
            at += 1;
        }
        let (x, y) = place.unwrap_or_else(|| ("0%".into(), "0%".into()));
        let (origin, clip) = match boxes.as_slice() {
            [] => ("padding-box".to_owned(), "border-box".to_owned()),
            [one] => (one.clone(), one.clone()),
            [a, b, ..] => (a.clone(), b.clone()),
        };
        let repeat = if repeats.is_empty() {
            "repeat".to_owned()
        } else {
            self::repeat(&parse(&repeats.join(" ")))
        };
        let values = [
            image.unwrap_or_else(|| "none".into()),
            x,
            y,
            size.unwrap_or_else(|| "auto".into()),
            repeat,
            attachment.unwrap_or_else(|| "scroll".into()),
            origin,
            clip,
        ];
        for (column, value) in columns.iter_mut().zip(values) {
            column.push(value);
        }
        if let Some(found) = layer_color {
            color = found;
        }
    }
    let mut out = lists(columns);
    out.push(color);
    Some(out)
}

fn font(nodes: &[Node]) -> Option<Vec<String>> {
    let parts = words(nodes);
    let mut values: Vec<String> = FONT_DEFAULTS
        .iter()
        .map(|value| (*value).to_owned())
        .collect();
    let mut at = 0;
    let mut seen = [false; 4];
    while at < parts.len() && at < 4 {
        let part = &parts[at];
        let text = write(part, Style::default());
        let name = keyword(part);
        let slot = if name.as_deref() == Some("normal") {
            Some(4)
        } else if matches!(name.as_deref(), Some("italic" | "oblique")) {
            Some(0)
        } else if name.as_deref() == Some("small-caps") {
            Some(1)
        } else if matches!(name.as_deref(), Some("bold" | "bolder" | "lighter"))
            || matches!(part.as_slice(), [Node::Number(_)])
        {
            Some(2)
        } else if name.is_some()
            && longhand_value("font-stretch", &text).is_some_and(|v| !v.ends_with('%'))
        {
            Some(3)
        } else {
            None
        };
        let Some(slot) = slot else { break };
        if slot < 4 {
            if seen[slot] {
                return None;
            }
            seen[slot] = true;
            let (index, longhand) = match slot {
                0 => (0, "font-style"),
                1 => (2, "font-variant-caps"),
                2 => (8, "font-weight"),
                _ => (9, "font-stretch"),
            };
            values[index] = longhand_value(longhand, &text).filter(|v| !is_wide(v))?;
        }
        at += 1;
    }
    let size = parts.get(at)?;
    values[10] =
        longhand_value("font-size", &write(size, Style::default())).filter(|v| !is_wide(v))?;
    at += 1;
    if parts.get(at).map(Vec::as_slice) == Some(&[Node::Slash]) {
        let height = parts.get(at + 1)?;
        values[11] = longhand_value("line-height", &write(height, Style::default()))
            .filter(|v| !is_wide(v))?;
        at += 2;
    }
    let rest: Vec<Node> = parts[at..]
        .iter()
        .enumerate()
        .flat_map(|(index, part)| {
            let mut part = part.clone();
            if index > 0 {
                part.insert(0, Node::Space);
            }
            part
        })
        .collect();
    if rest.is_empty() {
        return None;
    }
    values[12] = longhand_value("font-family", &write(&rest, Style { keep_case: true }))
        .filter(|v| !is_wide(v))?;
    Some(values)
}

fn is_custom_ident(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    is_identifier(value) && lower != "auto" && lower != "span"
}

fn grid(shorthand: &Shorthand, nodes: &[Node]) -> Option<Vec<String>> {
    let parts = split(nodes, &Node::Slash);
    if parts.len() > shorthand.longhands.len() || parts.iter().any(Vec::is_empty) {
        return None;
    }
    let mut values: Vec<Option<String>> = vec![None; shorthand.longhands.len()];
    for (index, part) in parts.iter().enumerate() {
        values[index] = Some(
            longhand_value(
                shorthand.longhands[index],
                &write(part, Style { keep_case: true }),
            )
            .filter(|v| !is_wide(v))?,
        );
    }
    let fallback = |source: &Option<String>| match source {
        Some(value) if is_custom_ident(value) => value.clone(),
        _ => "auto".to_owned(),
    };
    let mut out = Vec::with_capacity(values.len());
    for (index, slot) in values.iter().enumerate() {
        let value = match slot {
            Some(value) => value.clone(),
            None => {
                let source = if index == 3 { 1 } else { 0 };
                fallback(&Some(out.get(source).cloned().unwrap_or_default()))
            }
        };
        out.push(value);
    }
    Some(out)
}

fn serialize_shorthand(shorthand: &Shorthand, values: &[&str]) -> Option<String> {
    if let Some(first) = values.first()
        && is_wide(first)
        && values.iter().all(|value| value == first)
    {
        return Some((*first).to_owned());
    }
    let implicit = |index: usize| shorthand.defaults.get(index) == Some(&"initial");
    if values.iter().enumerate().any(|(index, value)| {
        value.is_empty() || (is_wide(value) && !(*value == "initial" && implicit(index)))
    }) {
        return None;
    }
    match shorthand.kind {
        Kind::Same => values
            .iter()
            .all(|value| *value == values[0])
            .then(|| values[0].to_owned()),
        Kind::Box => Some(collapse(values)),
        Kind::Pair => {
            if shorthand.name == "contain-intrinsic-size" || values[0] == values[1] {
                Some(if values[0] == values[1] {
                    values[0].to_owned()
                } else {
                    values.join(" ")
                })
            } else {
                Some(values.join(" "))
            }
        }
        Kind::Parts if shorthand.name == "text-box" => Some(match (values[0], values[1]) {
            ("none", "auto") => "normal".to_owned(),
            (trim, "auto") => trim.to_owned(),
            ("trim-both", edge) => edge.to_owned(),
            (trim, edge) => format!("{trim} {edge}"),
        }),
        Kind::Parts => {
            let parts: Vec<&str> = values
                .iter()
                .zip(shorthand.defaults)
                .filter(|(value, default)| *value != *default && **value != "initial")
                .map(|(value, _)| *value)
                .collect();
            if parts.is_empty() {
                return None;
            }
            Some(parts.join(" "))
        }
        Kind::BorderImage
            if values
                .iter()
                .zip(shorthand.defaults)
                .all(|(value, default)| *value == *default) =>
        {
            Some(values[0].to_owned())
        }
        Kind::Offset => {
            let [position, path, distance, rotate, anchor] = values else {
                return None;
            };
            let mut parts: Vec<&str> = Vec::new();
            if *position != "normal" {
                parts.push(position);
            }
            if *path != "none" {
                parts.push(path);
            }
            if *distance != "0px" {
                parts.push(distance);
            }
            if !matches!(*rotate, "auto" | "auto 0deg") {
                parts.push(rotate);
            }
            if parts.is_empty() {
                parts.push("normal");
            }
            if *anchor != "auto" {
                parts.extend(["/", anchor]);
            }
            Some(parts.join(" "))
        }
        Kind::BorderImage => Some(format!(
            "{} {} / {} / {} {}",
            values[0], values[1], values[2], values[3], values[4]
        )),
        Kind::Border => {
            let pick = |suffix: &str| -> Option<&str> {
                let mut found: Option<&str> = None;
                for (longhand, value) in shorthand.longhands.iter().zip(values) {
                    if longhand.ends_with(suffix) && !longhand.starts_with("border-image") {
                        if found.is_some_and(|existing| existing != *value) {
                            return None;
                        }
                        found = Some(value);
                    }
                }
                found
            };
            let image_default = shorthand
                .longhands
                .iter()
                .zip(values)
                .zip(shorthand.defaults)
                .filter(|((longhand, _), _)| longhand.starts_with("border-image"))
                .all(|((_, value), default)| value == default || *value == "initial");
            if !image_default {
                return None;
            }
            let (w, s, c) = (pick("-width")?, pick("-style")?, pick("-color")?);
            let parts: Vec<&str> = [(w, "medium"), (s, "none"), (c, "currentcolor")]
                .iter()
                .filter(|(value, default)| value != default)
                .map(|(value, _)| *value)
                .collect();
            if parts.is_empty() {
                return None;
            }
            Some(parts.join(" "))
        }
        Kind::Radius => {
            let pairs: Vec<(&str, &str)> = values
                .iter()
                .map(|value| value.split_once(' ').unwrap_or((value, value)))
                .collect();
            let h: Vec<&str> = pairs.iter().map(|pair| pair.0).collect();
            let v: Vec<&str> = pairs.iter().map(|pair| pair.1).collect();
            if h == v {
                Some(collapse(&h))
            } else {
                Some(format!("{} / {}", collapse(&h), collapse(&v)))
            }
        }
        Kind::Flex => Some(values.join(" ")),
        Kind::Transition => {
            let columns: Vec<Vec<&str>> = values
                .iter()
                .map(|value| value.split(", ").collect())
                .collect();
            let count = columns[0].len();
            if columns.iter().any(|column| column.len() != count) {
                return None;
            }
            let mut items = Vec::with_capacity(count);
            let rows: Vec<[&str; 5]> = (0..count)
                .map(|index| std::array::from_fn(|column| columns[column][index]))
                .collect();
            for [property, duration, timing, delay, behavior] in rows {
                let mut parts = Vec::new();
                let has_delay = delay != "0s";
                if duration != "0s" || has_delay {
                    parts.push(duration);
                }
                if timing != "ease" {
                    parts.push(timing);
                }
                if has_delay {
                    parts.push(delay);
                }
                if behavior != "normal" {
                    parts.push(behavior);
                }
                if property != "all" || parts.is_empty() {
                    parts.insert(0, property);
                }
                items.push(parts.join(" "));
            }
            Some(items.join(", "))
        }
        Kind::Animation => {
            if values[8] != "auto" || values[9] != "normal" || values[10] != "normal" {
                return None;
            }
            let columns: Vec<Vec<&str>> = values[..8]
                .iter()
                .map(|value| value.split(", ").collect())
                .collect();
            let count = columns[0].len();
            if columns.iter().any(|column| column.len() != count) {
                return None;
            }
            Some(
                (0..count)
                    .map(|index| {
                        columns
                            .iter()
                            .map(|column| column[index])
                            .collect::<Vec<_>>()
                            .join(" ")
                    })
                    .collect::<Vec<_>>()
                    .join(", "),
            )
        }
        Kind::Background => {
            let columns: Vec<Vec<&str>> = values[..8]
                .iter()
                .map(|value| value.split(", ").collect())
                .collect();
            let count = columns[0].len();
            if columns.iter().any(|column| column.len() != count) {
                return None;
            }
            let mut layers = Vec::with_capacity(count);
            let rows: Vec<[&str; 8]> = (0..count)
                .map(|index| std::array::from_fn(|column| columns[column][index]))
                .collect();
            for (index, [image, x, y, size, repeat, attachment, origin, clip]) in
                rows.into_iter().enumerate()
            {
                let mut parts: Vec<String> = Vec::new();
                if image != "none" {
                    parts.push(image.to_owned());
                }
                if x != "0%" || y != "0%" || size != "auto" {
                    parts.push(format!("{x} {y}"));
                }
                if size != "auto" {
                    parts.push(format!("/ {size}"));
                }
                if repeat != "repeat" {
                    parts.push(repeat.to_owned());
                }
                if attachment != "scroll" {
                    parts.push(attachment.to_owned());
                }
                if origin != "padding-box" || clip != "border-box" {
                    parts.push(origin.to_owned());
                    if clip != origin {
                        parts.push(clip.to_owned());
                    }
                }
                if index + 1 == count && values[8] != "transparent" {
                    parts.push(values[8].to_owned());
                }
                layers.push(if parts.is_empty() {
                    "none".to_owned()
                } else {
                    parts.join(" ")
                });
            }
            Some(layers.join(", "))
        }
        Kind::Position => {
            let xs: Vec<&str> = values[0].split(", ").collect();
            let ys: Vec<&str> = values[1].split(", ").collect();
            if xs.len() != ys.len() {
                return None;
            }
            Some(
                xs.iter()
                    .zip(&ys)
                    .map(|(x, y)| format!("{x} {y}"))
                    .collect::<Vec<_>>()
                    .join(", "),
            )
        }
        Kind::Font => {
            for (index, (value, default)) in values.iter().zip(FONT_DEFAULTS).enumerate() {
                let expressible = matches!(index, 0 | 2 | 8 | 9 | 10 | 11 | 12);
                if !expressible && value != default {
                    return None;
                }
            }
            if values[2] != "normal" && values[2] != "small-caps" {
                return None;
            }
            let mut parts: Vec<String> = Vec::new();
            for index in [0, 2, 8, 9] {
                if values[index] != "normal" {
                    parts.push(values[index].to_owned());
                }
            }
            if values[11] == "normal" {
                parts.push(values[10].to_owned());
            } else {
                parts.push(format!("{} / {}", values[10], values[11]));
            }
            parts.push(values[12].to_owned());
            Some(parts.join(" "))
        }
        Kind::Grid => {
            let mut parts: Vec<&str> = values.to_vec();
            let omit = |value: &str, source: &str| {
                if is_custom_ident(source) {
                    value == source
                } else {
                    value == "auto"
                }
            };
            if parts.len() == 4 {
                if omit(parts[3], parts[1]) {
                    parts.pop();
                    if omit(parts[2], parts[0]) {
                        parts.pop();
                        if omit(parts[1], parts[0]) {
                            parts.pop();
                        }
                    }
                }
            } else if omit(parts[1], parts[0]) {
                parts.pop();
            }
            Some(parts.join(" / "))
        }
        Kind::Variant => {
            let read = |longhand: &str| {
                shorthand
                    .longhands
                    .iter()
                    .position(|name| *name == longhand)
                    .map(|index| values[index].to_owned())
            };
            crate::variant::shorthand(shorthand.name, &read)?.filter(|text| !text.is_empty())
        }
        Kind::PageBreak => match values[0] {
            "page" if shorthand.name != "page-break-inside" => Some("always".to_owned()),
            "left" | "right" if shorthand.name != "page-break-inside" => Some(values[0].to_owned()),
            "auto" | "avoid" => Some(values[0].to_owned()),
            _ => None,
        },
        Kind::WhiteSpace => Some(
            match (values[0], values[1]) {
                ("collapse", "wrap") => "normal",
                ("preserve", "nowrap") => "pre",
                ("collapse", "nowrap") => "nowrap",
                ("preserve", "wrap") => "pre-wrap",
                ("preserve-breaks", "wrap") => "pre-line",
                ("break-spaces", "wrap") => "break-spaces",
                _ => return None,
            }
            .to_owned(),
        ),
    }
}

fn shorthand_value(items: &[Item], shorthand: &Shorthand) -> Option<(String, bool)> {
    let mut values = Vec::with_capacity(shorthand.longhands.len());
    let mut important = None;
    for longhand in shorthand.longhands {
        let found = items.iter().find(|item| item.name == *longhand)?;
        if important.is_some_and(|flag| flag != found.important) {
            return None;
        }
        important = Some(found.important);
        values.push(found.value.as_str());
    }
    Some((
        serialize_shorthand(shorthand, &values)?,
        important.unwrap_or(false),
    ))
}

fn candidates(longhand: &str) -> impl Iterator<Item = &'static Shorthand> + '_ {
    SHORTHANDS.iter().filter(move |shorthand| {
        shorthand.longhands.contains(&longhand)
            && shorthand.name != "grid-gap"
            && !matches!(shorthand.kind, Kind::PageBreak)
    })
}

pub fn normalize_name(name: &str) -> String {
    if name.starts_with("--") {
        name.to_owned()
    } else {
        name.to_ascii_lowercase()
    }
}

pub fn parse_block(text: &str, quirks: bool) -> Vec<Item> {
    let mut items = Vec::new();
    for mut declaration in css::parse_style_attribute(text) {
        let name = normalize_name(&declaration.name);
        if quirks {
            declaration.value = crate::style::quirky_value(&name, declaration.value);
        }
        let guarded = items
            .iter()
            .any(|item: &Item| item.important && item.name == name)
            && !declaration.important;
        if !guarded {
            set(&mut items, &name, &declaration.value, declaration.important);
        }
    }
    items
}

fn resolve_alias(name: &str) -> &str {
    match name {
        "-webkit-flex" => "flex",
        "-webkit-flex-flow" => "flex-flow",
        "-webkit-border-radius" => "border-radius",
        "-webkit-transition" => "transition",
        "-webkit-animation" => "animation",
        "-webkit-column-rule" => "column-rule",
        "-webkit-columns" => "columns",
        "-webkit-text-emphasis" => "text-emphasis",
        "grid-gap" => "gap",
        "grid-row-gap" => "row-gap",
        "grid-column-gap" => "column-gap",
        "word-wrap" => "overflow-wrap",
        other => other,
    }
}

pub fn set(items: &mut Vec<Item>, name: &str, value: &str, important: bool) -> bool {
    set_with(items, name, value, important, false)
}

fn value_source(value: &str, raw: &str) -> String {
    if raw.is_empty() {
        value.to_owned()
    } else {
        raw.to_owned()
    }
}

fn set_with(
    items: &mut Vec<Item>,
    name: &str,
    value: &str,
    important: bool,
    verbatim: bool,
) -> bool {
    let raw = value.trim();
    let name = normalize_name(name);
    let name = resolve_alias(&name);
    let entries: Vec<(String, String)> = if verbatim && shorthand(name).is_none() {
        vec![(name.to_owned(), value.trim().to_owned())]
    } else if name.starts_with("--") {
        if name.len() <= 2 {
            return false;
        }
        vec![(name.to_owned(), value.trim().to_owned())]
    } else if let Some(shorthand) = shorthand(name) {
        match expand(shorthand, value) {
            Some(entries) => entries,
            None => {
                let trimmed = value.trim();
                let pending = has_variable(&parse(trimmed));
                if trimmed.is_empty() || !(pending || supports_declaration(name, trimmed)) {
                    return false;
                }
                vec![(name.to_owned(), trimmed.to_owned())]
            }
        }
    } else {
        match longhand_value(name, value) {
            Some(value) => vec![(name.to_owned(), value)],
            None => return false,
        }
    };
    let single = entries.len() == 1;
    for (name, value) in entries {
        let source = if single {
            value_source(value.as_str(), raw)
        } else {
            value.clone()
        };
        if let Some(existing) = items.iter_mut().find(|item| item.name == name) {
            existing.value = value;
            existing.important = important;
            existing.source = source;
        } else {
            items.push(Item {
                name,
                value,
                important,
                source,
            });
        }
    }
    true
}

pub fn remove(items: &mut Vec<Item>, name: &str) -> String {
    let name = normalize_name(name);
    let name = resolve_alias(&name);
    let value = value_of(items, name);
    match shorthand(name) {
        Some(shorthand) => items
            .retain(|item| !shorthand.longhands.contains(&item.name.as_str()) && item.name != name),
        None => items.retain(|item| item.name != name),
    }
    value
}

pub fn value_of(items: &[Item], name: &str) -> String {
    let name = normalize_name(name);
    let name = resolve_alias(&name);
    if let Some(item) = items.iter().find(|item| item.name == name) {
        return item.value.clone();
    }
    shorthand(name)
        .and_then(|shorthand| shorthand_value(items, shorthand))
        .map(|(value, _)| value)
        .unwrap_or_default()
}

pub fn priority_of(items: &[Item], name: &str) -> bool {
    let name = normalize_name(name);
    let name = resolve_alias(&name);
    if let Some(item) = items.iter().find(|item| item.name == name) {
        return item.important;
    }
    shorthand(name).is_some_and(|shorthand| {
        shorthand.longhands.iter().all(|longhand| {
            items
                .iter()
                .any(|item| item.name == *longhand && item.important)
        })
    })
}

fn items_json(items: &[Item]) -> serde_json::Value {
    serde_json::Value::Array(
        items
            .iter()
            .map(|item| serde_json::json!([item.name, item.value, item.important, item.source]))
            .collect(),
    )
}

fn state(items: &[Item]) -> serde_json::Value {
    serde_json::json!({ "text": serialize(items), "items": items_json(items) })
}

fn unicode_range(part: &str) -> Option<String> {
    let rest = part
        .strip_prefix("U+")
        .or_else(|| part.strip_prefix("u+"))?;
    let hex = |text: &str| {
        u32::from_str_radix(text, 16)
            .ok()
            .filter(|_| !text.is_empty() && text.len() <= 6)
    };
    let (low, high) = if let Some((low, high)) = rest.split_once('-') {
        (hex(low)?, hex(high)?)
    } else if rest.contains('?') {
        let digits = rest.trim_end_matches('?');
        if digits.contains('?') || rest.len() > 6 {
            return None;
        }
        let pad = rest.len() - digits.len();
        let base = if digits.is_empty() { 0 } else { hex(digits)? };
        (base << (4 * pad), ((base + 1) << (4 * pad)) - 1)
    } else {
        let value = hex(rest)?;
        (value, value)
    };
    if low > high || high > 0x10_ffff {
        return None;
    }
    Some(if low == high {
        format!("U+{low:X}")
    } else {
        format!("U+{low:X}-{high:X}")
    })
}

fn family_name(nodes: &[Node]) -> Option<String> {
    match strip(nodes).as_slice() {
        [Node::Str(name)] => Some(quoted(name)),
        words if !words.is_empty() => {
            let mut parts = Vec::new();
            for word in words {
                let Node::Ident(name) = word else {
                    return None;
                };
                parts.push(name.clone());
            }
            Some(if parts.len() == 1 {
                identifier(&parts[0])
            } else {
                quoted(&parts.join(" "))
            })
        }
        _ => None,
    }
}

fn font_source(nodes: &[Node]) -> Option<String> {
    let parts = strip(nodes);
    let (first, rest) = parts.split_first()?;
    let mut out = match first {
        Node::Url(url) => format!("url({})", quoted(url)),
        Node::Func(name, inner) if name == "url" => match strip(inner).as_slice() {
            [Node::Str(url)] => format!("url({})", quoted(url)),
            _ => return None,
        },
        Node::Func(name, inner) if name == "local" && rest.is_empty() => {
            return Some(format!("local({})", family_name(inner)?));
        }
        _ => return None,
    };
    for node in rest {
        let Node::Func(name, inner) = node else {
            return None;
        };
        let args: Vec<String> = split(inner, &Node::Comma)
            .iter()
            .map(|arg| match strip(arg).as_slice() {
                [Node::Str(text) | Node::Ident(text)] if name == "format" => {
                    Some(quoted(&text.to_ascii_lowercase()))
                }
                [Node::Ident(text)] => Some(text.to_ascii_lowercase()),
                _ => None,
            })
            .collect::<Option<_>>()?;
        if name != "format" && name != "tech" {
            return None;
        }
        out.push_str(&format!(" {name}({})", args.join(", ")));
    }
    Some(out)
}

const FONT_FACE_DESCRIPTORS: [&str; 14] = [
    "ascent-override",
    "descent-override",
    "font-display",
    "font-family",
    "font-feature-settings",
    "font-stretch",
    "font-style",
    "font-variant",
    "font-variation-settings",
    "font-weight",
    "line-gap-override",
    "size-adjust",
    "src",
    "unicode-range",
];

fn font_face_descriptor(name: &str) -> Option<&str> {
    let name = if name == "font-width" {
        "font-stretch"
    } else {
        name
    };
    FONT_FACE_DESCRIPTORS.contains(&name).then_some(name)
}

fn descriptor(name: &str, value: &str) -> Option<String> {
    let value = value.trim();
    let nodes = parse(value);
    if value.is_empty() || has_variable(&nodes) {
        return None;
    }
    match name {
        "src" => split(&nodes, &Node::Comma)
            .iter()
            .map(|part| font_source(part))
            .collect::<Option<Vec<_>>>()
            .map(|parts| parts.join(", ")),
        "font-family" => family_name(&nodes),
        "unicode-range" => value
            .split(',')
            .map(|part| unicode_range(part.trim()))
            .collect::<Option<Vec<_>>>()
            .map(|parts| parts.join(", ")),
        "font-weight" => {
            let words = strip(&nodes);
            let valid = (1..=2).contains(&words.len())
                && words.iter().all(|word| match word {
                    Node::Number(weight) => (1.0..=1000.0).contains(weight),
                    Node::Ident(keyword) => {
                        words.len() == 1
                            && matches!(keyword.to_ascii_lowercase().as_str(), "normal" | "bold")
                    }
                    _ => false,
                });
            valid.then(|| {
                words
                    .iter()
                    .map(|word| item(word, Style { keep_case: false }))
                    .collect::<Vec<_>>()
                    .join(" ")
            })
        }
        _ => Some(write(&nodes, Style { keep_case: false }).trim().to_owned()),
    }
}

pub fn request(op: &serde_json::Value) -> Option<serde_json::Value> {
    if op.get("op").and_then(serde_json::Value::as_str) != Some("cssom") {
        return None;
    }
    let text = |key: &str| {
        op.get(key)
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
    };
    let quirks = op.get("quirks").and_then(serde_json::Value::as_bool) == Some(true);
    let mut items = match op.get("items").and_then(serde_json::Value::as_array) {
        Some(list) => list
            .iter()
            .filter_map(|entry| {
                let value = entry.get(1)?.as_str()?.to_owned();
                Some(Item {
                    name: entry.get(0)?.as_str()?.to_owned(),
                    source: entry
                        .get(3)
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or(&value)
                        .to_owned(),
                    value,
                    important: entry.get(2)?.as_bool()?,
                })
            })
            .collect(),
        None => parse_block(text("text"), quirks),
    };
    Some(match text("action") {
        "descriptor" => {
            let name = if op.get("parsing").and_then(serde_json::Value::as_bool) == Some(true) {
                font_face_descriptor(text("name"))
            } else {
                Some(text("name"))
            };
            serde_json::json!({
                "name": name,
                "value": name.and_then(|name| descriptor(name, text("value"))),
            })
        }
        "set" => {
            let important = op.get("important").and_then(serde_json::Value::as_bool) == Some(true);
            let verbatim = op.get("verbatim").and_then(serde_json::Value::as_bool) == Some(true);
            let value = if quirks {
                crate::style::quirky_value(text("name"), text("value").to_owned())
            } else {
                text("value").to_owned()
            };
            let changed = set_with(&mut items, text("name"), &value, important, verbatim);
            let mut out = state(&items);
            out["changed"] = serde_json::json!(changed);
            out
        }
        "remove" => {
            let value = remove(&mut items, text("name"));
            let mut out = state(&items);
            out["value"] = serde_json::json!(value);
            out
        }
        "value" => serde_json::json!({
            "value": value_of(&items, text("name")),
            "important": priority_of(&items, text("name")),
        }),
        _ => state(&items),
    })
}

pub fn serialize(items: &[Item]) -> String {
    let mut done = vec![false; items.len()];
    let mut out: Vec<String> = Vec::new();
    for (index, item) in items.iter().enumerate() {
        if done[index] {
            continue;
        }
        let mut emitted = false;
        if !item.name.starts_with("--") {
            for shorthand in candidates(&item.name) {
                if let Some((value, important)) = shorthand_value(items, shorthand) {
                    let suffix = if important { " !important" } else { "" };
                    out.push(format!("{}: {value}{suffix};", shorthand.name));
                    for (position, other) in items.iter().enumerate() {
                        if shorthand.longhands.contains(&other.name.as_str()) {
                            done[position] = true;
                        }
                    }
                    emitted = true;
                    break;
                }
            }
        }
        if !emitted {
            let suffix = if item.important { " !important" } else { "" };
            out.push(format!("{}: {}{suffix};", item.name, item.value));
            done[index] = true;
        }
    }
    out.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_use_six_significant_digits() {
        assert_eq!(number(1_234_567.9), "1.23457e+06");
        assert_eq!(number(0.0001), "0.0001");
        assert_eq!(number(0.000_01), "1e-05");
        assert_eq!(number(1.5), "1.5");
        assert_eq!(number(100.0), "100");
        assert_eq!(number(33.333_332), "33.3333");
    }

    #[test]
    fn values_serialize_as_in_chromium() {
        assert_eq!(
            longhand_value("color", "#FFF").as_deref(),
            Some("rgb(255, 255, 255)")
        );
        assert_eq!(longhand_value("color", "undefined"), None);
        assert_eq!(longhand_value("width", "0").as_deref(), Some("0px"));
        assert_eq!(
            longhand_value("width", "calc(100% - 2*10px)").as_deref(),
            Some("calc(100% - 20px)")
        );
    }

    #[test]
    fn shorthands_expand_and_serialize() {
        let cases = [
            ("grid-area", "a", "a"),
            ("grid-area", "1 / 2", "1 / 2"),
            ("grid-row", "span 2", "span 2"),
            ("flex", "1", "1 1 0%"),
            ("border", "red 2px dashed", "2px dashed red"),
            (
                "transition",
                "all 300ms ease-in-out 1s",
                "300ms ease-in-out 1s",
            ),
            (
                "animation",
                "spin 1s linear infinite",
                "1s linear 0s infinite normal none running spin",
            ),
            (
                "background",
                "url(a.png) center / cover no-repeat red",
                "url(\"a.png\") center center / cover no-repeat red",
            ),
            ("font", "bold 12px/1.5 Arial", "bold 12px / 1.5 Arial"),
            (
                "border-radius",
                "1px 2px 3px 4px / 5px",
                "1px 2px 3px 4px / 5px",
            ),
            ("list-style", "none", "none"),
            ("white-space", "nowrap", "nowrap"),
            ("margin", "1px 2px 1px 2px", "1px 2px"),
        ];
        for (name, value, expected) in cases {
            let mut items = Vec::new();
            assert!(set(&mut items, name, value, false), "{name}: {value}");
            assert_eq!(value_of(&items, name), expected, "{name}: {value}");
        }
    }

    #[test]
    fn font_face_descriptors_serialize_as_in_chromium() {
        assert_eq!(
            descriptor("src", "url(/a.woff2)").as_deref(),
            Some("url(\"/a.woff2\")")
        );
        assert_eq!(
            descriptor("src", "url(a.woff2) format('woff2'), local(Foo Bar)").as_deref(),
            Some("url(\"a.woff2\") format(\"woff2\"), local(\"Foo Bar\")")
        );
        assert_eq!(
            descriptor("font-family", "Probe   Sans").as_deref(),
            Some("\"Probe Sans\"")
        );
        assert_eq!(
            descriptor("unicode-range", "U+0000-00FF, u+0131").as_deref(),
            Some("U+0-FF, U+131")
        );
        assert_eq!(
            descriptor("unicode-range", "U+4??").as_deref(),
            Some("U+400-4FF")
        );
        assert_eq!(
            descriptor("font-weight", "300 700").as_deref(),
            Some("300 700")
        );
        assert_eq!(descriptor("font-weight", "1001"), None);
        assert_eq!(descriptor("src", "bogus"), None);
        assert_eq!(font_face_descriptor("font-width"), Some("font-stretch"));
        assert_eq!(font_face_descriptor("font-size"), None);
        assert_eq!(font_face_descriptor("font-language-override"), None);
    }

    #[test]
    fn offset_serializes_like_chromium() {
        let cases = [
            (
                "path('M0 0 L10 10')",
                "path(\"M 0 0 L 10 10\")",
                ["normal", "path(\"M 0 0 L 10 10\")", "0px", "auto", "auto"],
            ),
            (
                "10px 20px path('M0 0') 30% auto 20deg / left top",
                "10px 20px path(\"M 0 0\") 30% auto 20deg / left top",
                [
                    "10px 20px",
                    "path(\"M 0 0\")",
                    "30%",
                    "auto 20deg",
                    "left top",
                ],
            ),
            ("auto none", "auto", ["auto", "none", "0px", "auto", "auto"]),
            (
                "none 0px auto",
                "normal",
                ["normal", "none", "0px", "auto", "auto"],
            ),
            (
                "url(#a) 50% reverse",
                "url(\"#a\") 50% reverse",
                ["normal", "url(\"#a\")", "50%", "reverse", "auto"],
            ),
            (
                "circle(10px) border-box 10px",
                "circle(10px) 10px",
                ["normal", "circle(10px)", "10px", "auto", "auto"],
            ),
            (
                "ray(30deg closest-side contain) 40% / 10px 20px",
                "ray(30deg contain) 40% / 10px 20px",
                ["normal", "ray(30deg contain)", "40%", "auto", "10px 20px"],
            ),
            (
                "none / center",
                "normal / center center",
                ["normal", "none", "0px", "auto", "center center"],
            ),
            (
                "20vw 30vh ray(10deg)",
                "20vw 30vh ray(10deg)",
                ["20vw 30vh", "ray(10deg)", "0px", "auto", "auto"],
            ),
            (
                "path('M0 0') 0px 0deg auto",
                "path(\"M 0 0\")",
                ["normal", "path(\"M 0 0\")", "0px", "auto 0deg", "auto"],
            ),
        ];
        let names = [
            "offset-position",
            "offset-path",
            "offset-distance",
            "offset-rotate",
            "offset-anchor",
        ];
        for (value, expected, longhands) in cases {
            let mut items = Vec::new();
            assert!(set(&mut items, "offset", value, false), "{value}");
            assert_eq!(value_of(&items, "offset"), expected, "{value}");
            for (name, longhand) in names.iter().zip(longhands) {
                assert_eq!(value_of(&items, name), longhand, "{value}: {name}");
            }
        }
        let mut items = Vec::new();
        assert!(!set(&mut items, "offset", "bogus", false));
        assert!(set(&mut items, "offset-path", "path('M0 0')", false));
        assert!(set(&mut items, "offset-distance", "10%", false));
        assert_eq!(value_of(&items, "offset"), "");
        for (name, value) in [
            ("offset-rotate", "auto"),
            ("offset-anchor", "auto"),
            ("offset-position", "normal"),
        ] {
            assert!(set(&mut items, name, value, false));
        }
        assert_eq!(value_of(&items, "offset"), "path(\"M 0 0\") 10%");
        assert!(set(&mut items, "offset-rotate", "reverse 10deg", false));
        assert_eq!(
            value_of(&items, "offset"),
            "path(\"M 0 0\") 10% reverse 10deg"
        );
    }

    #[test]
    fn blocks_collapse_into_shorthands() {
        let items = parse_block("margin: 1px; margin-left: 2px", false);
        assert_eq!(serialize(&items), "margin: 1px 1px 1px 2px;");
    }
}
