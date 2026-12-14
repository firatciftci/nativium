use std::rc::Rc;

use crate::style::BorderStyle;
use crate::values::{self, ColorValue, Rgba, Units, serialize_number};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Break {
    #[default]
    Auto,
    Avoid,
    AvoidColumn,
    AvoidPage,
    Column,
    Page,
    Left,
    Right,
    Recto,
    Verso,
}

const BREAKS: [(&str, Break); 10] = [
    ("auto", Break::Auto),
    ("avoid", Break::Avoid),
    ("avoid-column", Break::AvoidColumn),
    ("avoid-page", Break::AvoidPage),
    ("column", Break::Column),
    ("page", Break::Page),
    ("left", Break::Left),
    ("right", Break::Right),
    ("recto", Break::Recto),
    ("verso", Break::Verso),
];

impl Break {
    pub fn forces(self, pages: bool) -> bool {
        if pages {
            matches!(
                self,
                Self::Page | Self::Left | Self::Right | Self::Recto | Self::Verso
            )
        } else {
            self == Self::Column
        }
    }

    pub fn avoids(self, pages: bool) -> bool {
        matches!(self, Self::Avoid)
            || self
                == if pages {
                    Self::AvoidPage
                } else {
                    Self::AvoidColumn
                }
    }

    fn keyword(self) -> &'static str {
        BREAKS
            .iter()
            .find(|(_, value)| *value == self)
            .map_or("auto", |(name, _)| name)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Wrap {
    #[default]
    Auto,
    Nowrap,
    Wrap,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Multicol {
    pub count: Option<u32>,
    pub width: Option<f32>,
    pub height: Option<f32>,
    pub fill_auto: bool,
    pub wrap: Wrap,
    pub span_all: bool,
    pub rule_width: f32,
    pub rule_style: BorderStyle,
    pub rule_color: ColorValue,
    pub break_before: Break,
    pub break_after: Break,
    pub break_inside: Break,
    pub clone: bool,
    pub page: Option<Rc<str>>,
}

impl Default for Multicol {
    fn default() -> Self {
        Self {
            count: None,
            width: None,
            height: None,
            fill_auto: false,
            wrap: Wrap::Auto,
            span_all: false,
            rule_width: 3.0,
            rule_style: BorderStyle::None,
            rule_color: ColorValue::Current,
            break_before: Break::Auto,
            break_after: Break::Auto,
            break_inside: Break::Auto,
            clone: false,
            page: None,
        }
    }
}

impl Multicol {
    pub fn is_container(&self) -> bool {
        self.count.is_some() || self.width.is_some()
    }

    pub fn wraps(&self) -> bool {
        match self.wrap {
            Wrap::Auto => self.height.is_some(),
            Wrap::Nowrap => false,
            Wrap::Wrap => true,
        }
    }

    pub fn used_rule_width(&self) -> f32 {
        if matches!(self.rule_style, BorderStyle::None | BorderStyle::Hidden) {
            0.0
        } else {
            self.rule_width
        }
    }
}

pub const LONGHANDS: [&str; 15] = [
    "column-count",
    "column-width",
    "column-height",
    "column-fill",
    "column-wrap",
    "column-span",
    "column-rule-width",
    "column-rule-style",
    "column-rule-color",
    "break-before",
    "break-after",
    "break-inside",
    "box-decoration-break",
    "-webkit-box-decoration-break",
    "page",
];

pub fn is_longhand(name: &str) -> bool {
    LONGHANDS.contains(&name)
}

fn keyword<T: Copy>(table: &[(&str, T)], word: &str) -> Option<T> {
    table
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(word))
        .map(|(_, value)| *value)
}

fn length(value: &str, units: &Units) -> Option<Option<f32>> {
    if value.eq_ignore_ascii_case("auto") {
        return Some(None);
    }
    values::length(value, units)
        .filter(|len| len.pct == 0.0 && len.expr == 0 && len.px >= 0.0)
        .map(|len| Some(len.px))
}

pub fn rule_width(value: &str, units: &Units) -> Option<f32> {
    let px = match value.to_ascii_lowercase().as_str() {
        "thin" => 1.0,
        "medium" => 3.0,
        "thick" => 5.0,
        _ => {
            values::length(value, units)
                .filter(|len| len.pct == 0.0 && len.expr == 0 && len.px >= 0.0)?
                .px
        }
    };
    Some(crate::device::line_width(px))
}

pub fn set(multicol: &mut Multicol, name: &str, value: &str, units: &Units, dark: bool) -> bool {
    match name {
        "column-count" => {
            if value.eq_ignore_ascii_case("auto") {
                multicol.count = None;
                return true;
            }
            match values::integer(value, units) {
                Some(count) if count >= 1 => {
                    multicol.count = Some(count as u32);
                    true
                }
                _ => false,
            }
        }
        "column-width" => length(value, units)
            .map(|width| multicol.width = width)
            .is_some(),
        "column-height" => length(value, units)
            .map(|height| multicol.height = height)
            .is_some(),
        "column-fill" => match value.to_ascii_lowercase().as_str() {
            "auto" => {
                multicol.fill_auto = true;
                true
            }
            "balance" => {
                multicol.fill_auto = false;
                true
            }
            _ => false,
        },
        "column-wrap" => keyword(
            &[
                ("auto", Wrap::Auto),
                ("nowrap", Wrap::Nowrap),
                ("wrap", Wrap::Wrap),
            ],
            value,
        )
        .map(|wrap| multicol.wrap = wrap)
        .is_some(),
        "column-span" => match value.to_ascii_lowercase().as_str() {
            "none" => {
                multicol.span_all = false;
                true
            }
            "all" => {
                multicol.span_all = true;
                true
            }
            _ => false,
        },
        "column-rule-width" => rule_width(value, units)
            .map(|width| multicol.rule_width = width)
            .is_some(),
        "column-rule-style" => crate::style::border_style(&value.to_ascii_lowercase())
            .map(|style| multicol.rule_style = style)
            .is_some(),
        "column-rule-color" => values::color(value, Rgba::TRANSPARENT, dark)
            .map(|color| multicol.rule_color = color)
            .is_some(),
        "break-before" | "break-after" => {
            let Some(value) = keyword(&BREAKS, value) else {
                return false;
            };
            if name == "break-before" {
                multicol.break_before = value;
            } else {
                multicol.break_after = value;
            }
            true
        }
        "break-inside" => {
            let Some(value) = keyword(&BREAKS[..4], value) else {
                return false;
            };
            multicol.break_inside = value;
            true
        }
        "page" => {
            if value.eq_ignore_ascii_case("auto") {
                multicol.page = None;
            } else if crate::style::is_ident(value) && !value.eq_ignore_ascii_case("default") {
                multicol.page = Some(Rc::from(value));
            } else {
                return false;
            }
            true
        }
        "box-decoration-break" | "-webkit-box-decoration-break" => {
            match value.to_ascii_lowercase().as_str() {
                "slice" => multicol.clone = false,
                "clone" => multicol.clone = true,
                _ => return false,
            }
            true
        }
        _ => false,
    }
}

pub fn copy(multicol: &mut Multicol, name: &str, from: &Multicol) {
    match name {
        "column-count" => multicol.count = from.count,
        "column-width" => multicol.width = from.width,
        "column-height" => multicol.height = from.height,
        "column-fill" => multicol.fill_auto = from.fill_auto,
        "column-wrap" => multicol.wrap = from.wrap,
        "column-span" => multicol.span_all = from.span_all,
        "column-rule-width" => multicol.rule_width = from.rule_width,
        "column-rule-style" => multicol.rule_style = from.rule_style,
        "column-rule-color" => multicol.rule_color = from.rule_color,
        "break-before" => multicol.break_before = from.break_before,
        "break-after" => multicol.break_after = from.break_after,
        "break-inside" => multicol.break_inside = from.break_inside,
        "box-decoration-break" | "-webkit-box-decoration-break" => multicol.clone = from.clone,
        "page" => multicol.page.clone_from(&from.page),
        _ => {}
    }
}

pub fn css_value(multicol: &Multicol, name: &str, color: Rgba) -> Option<String> {
    let length = |value: Option<f32>| {
        value.map_or_else(
            || "auto".to_owned(),
            |px| format!("{}px", serialize_number(px)),
        )
    };
    Some(match name {
        "column-count" => multicol
            .count
            .map_or_else(|| "auto".to_owned(), |count| count.to_string()),
        "column-width" => length(multicol.width),
        "column-height" => length(multicol.height),
        "column-fill" => if multicol.fill_auto {
            "auto"
        } else {
            "balance"
        }
        .to_owned(),
        "column-wrap" => match multicol.wrap {
            Wrap::Auto => "auto",
            Wrap::Nowrap => "nowrap",
            Wrap::Wrap => "wrap",
        }
        .to_owned(),
        "column-span" => if multicol.span_all { "all" } else { "none" }.to_owned(),
        "column-rule-width" => format!("{}px", serialize_number(multicol.rule_width)),
        "column-rule-style" => format!("{:?}", multicol.rule_style).to_ascii_lowercase(),
        "column-rule-color" => multicol.rule_color.resolve(color).to_css(),
        "break-before" => multicol.break_before.keyword().to_owned(),
        "break-after" => multicol.break_after.keyword().to_owned(),
        "break-inside" => multicol.break_inside.keyword().to_owned(),
        "box-decoration-break" | "-webkit-box-decoration-break" => {
            if multicol.clone { "clone" } else { "slice" }.to_owned()
        }
        "page" => multicol.page.as_deref().unwrap_or("auto").to_owned(),
        _ => return None,
    })
}

pub fn legacy_break(name: &str, value: &str) -> Option<(String, String)> {
    let longhand = name.strip_prefix("-webkit-column-")?;
    let value = match (longhand, value.to_ascii_lowercase().as_str()) {
        (_, wide @ ("initial" | "inherit" | "unset" | "revert" | "revert-layer")) => {
            wide.to_owned()
        }
        (_, "auto") => "auto".to_owned(),
        (_, "avoid") => "avoid".to_owned(),
        ("break-before" | "break-after", "always") => "column".to_owned(),
        _ => return None,
    };
    Some((longhand.to_owned(), value))
}

pub fn legacy_value(value: &str) -> &'static str {
    match value {
        "column" => "always",
        "avoid" | "avoid-column" => "avoid",
        "page" | "left" | "right" | "recto" | "verso" | "avoid-page" => "",
        _ => "auto",
    }
}

pub fn expand(value: &str, keyword: bool) -> Vec<(String, String)> {
    let names = [
        "column-width",
        "column-count",
        "column-height",
        "column-wrap",
    ];
    let longhands = |values: [&str; 4]| {
        names
            .iter()
            .zip(values)
            .map(|(name, value)| ((*name).to_owned(), value.to_owned()))
            .collect()
    };
    if keyword {
        return longhands([value; 4]);
    }
    let units = &crate::style::NO_UNITS;
    let (main, height) = match value.split_once('/') {
        Some((main, height)) => (main, Some(height.trim())),
        None => (value, None),
    };
    let parts: Vec<&str> = values::split_top_level(main.trim(), ' ');
    if parts.is_empty()
        || parts.len() > 2
        || height.is_some_and(|height| height.is_empty() || height.contains(' '))
    {
        return Vec::new();
    }
    let (mut width, mut count) = (None, None);
    for part in &parts {
        if part.eq_ignore_ascii_case("auto") {
            continue;
        }
        if values::integer(part, units).is_some() && count.is_none() {
            count = Some(*part);
        } else if values::length(part, units).is_some() && width.is_none() {
            width = Some(*part);
        } else {
            return Vec::new();
        }
    }
    longhands([
        width.unwrap_or("auto"),
        count.unwrap_or("auto"),
        height.unwrap_or("auto"),
        "auto",
    ])
}
