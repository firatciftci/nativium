use taffy::style::{AlignContent, AlignItems, AlignmentSafety, FlexDirection, FlexWrap, Overflow};

use crate::style::{
    self, ComputedStyle, OverflowWrap, TextAlign, TextTransform, WordBreak, numeric,
};
use crate::values::{ColorValue, Len, serialize_number, split_top_level};

pub fn value(style: &ComputedStyle, name: &str) -> Option<String> {
    if name.starts_with("--") {
        return Some(style.vars.get(name).cloned().unwrap_or_default());
    }
    if let Some(content) = style.content_size(name) {
        return Some(content.keyword().to_owned());
    }
    let or = |len: Option<Len>, keyword: &str| len.map_or_else(|| keyword.to_owned(), Len::css);
    let keyword = |word: &str| Some(word.to_owned());
    match name {
        "width" => Some(or(style.width, "auto")),
        "height" => Some(or(style.height, "auto")),
        "min-width" => Some(or(style.min_width, "auto")),
        "min-height" => Some(or(style.min_height, "auto")),
        "max-width" => Some(or(style.max_width, "none")),
        "max-height" => Some(or(style.max_height, "none")),
        "flex-basis" => Some(or(style.flex_basis, "auto")),
        "row-gap" => Some(or(style.row_gap, "normal")),
        "column-gap" => Some(or(style.column_gap, "normal")),
        "flex-direction" => keyword(match style.flex_direction {
            FlexDirection::Row => "row",
            FlexDirection::RowReverse => "row-reverse",
            FlexDirection::Column => "column",
            FlexDirection::ColumnReverse => "column-reverse",
        }),
        "flex-wrap" if style.flex_wrap == FlexWrap::NoWrap => keyword("nowrap"),
        "flex-wrap" => Some(kebab(&format!("{:?}", style.flex_wrap))),
        "justify-content" => Some(spelled(
            content_alignment(style.justify_content),
            style.justify_content.safety,
            style.spelling[style::JUSTIFY_CONTENT],
        )),
        "align-content" => Some(spelled(
            content_alignment(style.align_content),
            style.align_content.safety,
            style.spelling[style::ALIGN_CONTENT],
        )),
        "align-items" => Some(spelled(
            item_alignment(Some(style.align_items)),
            style.align_items.safety,
            style.spelling[style::ALIGN_ITEMS],
        )),
        "justify-items" => Some(spelled(
            item_alignment(Some(style.justify_items)),
            style.justify_items.safety,
            style.spelling[style::JUSTIFY_ITEMS],
        )),
        "align-self" => Some(spelled(
            item_alignment(style.align_self),
            style
                .align_self
                .map_or(AlignmentSafety::Default, |a| a.safety),
            style.spelling[style::ALIGN_SELF],
        )),
        "justify-self" => Some(spelled(
            item_alignment(style.justify_self),
            style
                .justify_self
                .map_or(AlignmentSafety::Default, |a| a.safety),
            style.spelling[style::JUSTIFY_SELF],
        )),
        "overflow-x" => Some(overflow(style, 0)),
        "overflow-y" => Some(overflow(style, 1)),
        "aspect-ratio" => Some(style.aspect_ratio.map_or_else(
            || "auto".to_owned(),
            |[width, height]| {
                let ratio = format!("{} / {}", serialize_number(width), serialize_number(height));
                if style.aspect_auto {
                    format!("auto {ratio}")
                } else {
                    ratio
                }
            },
        )),
        "font-family" => Some(font_family(
            style.declared_family.as_ref().unwrap_or(&style.font_family),
        )),
        "text-align" => keyword(match style.text_align {
            TextAlign::Start => "start",
            TextAlign::End => "end",
            TextAlign::Left => "left",
            TextAlign::Right => "right",
            TextAlign::Center => "center",
            TextAlign::WebkitCenter => "-webkit-center",
            TextAlign::WebkitLeft => "-webkit-left",
            TextAlign::WebkitRight => "-webkit-right",
            TextAlign::Justify => "justify",
        }),
        "white-space" => Some(style.white_space.css()),
        "white-space-collapse" => keyword(style.white_space.collapse.name()),
        "text-wrap-mode" => keyword(if style.white_space.wrap {
            "wrap"
        } else {
            "nowrap"
        }),
        "text-wrap-style" => keyword(style.text_wrap_style.name()),
        "line-break" => keyword(style.line_break.name()),
        "text-wrap" => Some(match (style.white_space.wrap, style.text_wrap_style) {
            (true, wrap) => wrap.name().replace("auto", "wrap"),
            (false, crate::style::WrapStyle::Auto) => "nowrap".to_owned(),
            (false, wrap) => format!("nowrap {}", wrap.name()),
        }),
        "letter-spacing" if style.letter_spacing == 0.0 => keyword("normal"),
        "letter-spacing" => Some(format!("{}px", serialize_number(style.letter_spacing))),
        "text-transform" => keyword(match style.text_transform {
            TextTransform::None => "none",
            TextTransform::Uppercase => "uppercase",
            TextTransform::Lowercase => "lowercase",
            TextTransform::Capitalize => "capitalize",
        }),
        "overflow-wrap" => keyword(match style.overflow_wrap {
            OverflowWrap::Normal => "normal",
            OverflowWrap::BreakWord => "break-word",
            OverflowWrap::Anywhere => "anywhere",
        }),
        "word-break" => keyword(match style.word_break {
            WordBreak::Normal => "normal",
            WordBreak::BreakAll => "break-all",
            WordBreak::KeepAll => "keep-all",
            WordBreak::BreakWord => "break-word",
            WordBreak::AutoPhrase => "auto-phrase",
        }),
        "-webkit-line-clamp" => Some(
            style
                .line_clamp
                .map_or_else(|| "none".to_owned(), |lines| lines.to_string()),
        ),
        "-webkit-box-orient" => keyword(if style.box_orient_vertical {
            "vertical"
        } else {
            "horizontal"
        }),
        "font-variant-numeric" => {
            let set: Vec<&str> = numeric::KEYWORDS
                .iter()
                .filter(|(_, bit)| style.numeric & bit != 0)
                .map(|(word, _)| *word)
                .collect();
            Some(if set.is_empty() {
                "normal".to_owned()
            } else {
                set.join(" ")
            })
        }
        "font-feature-settings" => Some(font_features(&style.font_features)),
        "font-variation-settings" => Some(font_variations(&style.font_variations)),
        "font-stretch" => Some(format!("{}%", serialize_number(style.font_stretch))),
        "font-optical-sizing" => {
            Some(if style.optical_sizing { "auto" } else { "none" }.to_owned())
        }
        _ => None,
    }
}

fn kebab(name: &str) -> String {
    let mut out = String::new();
    for (index, ch) in name.chars().enumerate() {
        if ch.is_ascii_uppercase() && index > 0 {
            out.push('-');
        }
        out.push(ch.to_ascii_lowercase());
    }
    out
}

fn with_safety(keyword: String, safety: AlignmentSafety) -> String {
    match safety {
        AlignmentSafety::Default => keyword,
        AlignmentSafety::Safe => format!("safe {keyword}"),
        AlignmentSafety::Unsafe => format!("unsafe {keyword}"),
    }
}

fn alignment_keyword(keyword: impl std::fmt::Debug) -> String {
    let keyword = kebab(&format!("{keyword:?}"));
    match keyword.as_str() {
        "flex-start" => "flow-start".to_owned(),
        "flex-end" => "flow-end".to_owned(),
        _ => keyword,
    }
}

fn spelled(plain: String, safety: AlignmentSafety, spelling: style::Spelling) -> String {
    match spelling.keyword() {
        Some(keyword) if matches!(spelling, style::Spelling::Left | style::Spelling::Right) => {
            with_safety(keyword.to_owned(), safety)
        }
        Some(keyword) => keyword.to_owned(),
        None => plain,
    }
}

fn content_alignment(alignment: AlignContent) -> String {
    with_safety(alignment_keyword(alignment.keyword), alignment.safety)
}

fn item_alignment(alignment: Option<AlignItems>) -> String {
    alignment.map_or_else(
        || "auto".to_owned(),
        |alignment| with_safety(alignment_keyword(alignment.keyword), alignment.safety),
    )
}

fn overflow(style: &ComputedStyle, axis: usize) -> String {
    let values = [style.overflow_x, style.overflow_y];
    let other = values[1 - axis];
    match values[axis] {
        Overflow::Visible if matches!(other, Overflow::Hidden | Overflow::Scroll) => "auto",
        Overflow::Visible => "visible",
        Overflow::Hidden => "hidden",
        Overflow::Clip => "clip",
        Overflow::Scroll if style.overflow_auto[axis] => "auto",
        Overflow::Scroll => "scroll",
    }
    .to_owned()
}

const GENERIC_FAMILIES: [&str; 14] = [
    "serif",
    "sans-serif",
    "cursive",
    "fantasy",
    "monospace",
    "system-ui",
    "math",
    "emoji",
    "fangsong",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
    "-webkit-body",
];

const RESERVED_FAMILIES: [&str; 6] = [
    "inherit",
    "initial",
    "unset",
    "revert",
    "revert-layer",
    "default",
];

fn is_identifier(word: &str) -> bool {
    let starts = |ch: char| ch.is_ascii_alphabetic() || ch == '_' || !ch.is_ascii();
    let continues = |ch: char| starts(ch) || ch.is_ascii_digit() || ch == '-';
    let rest = word.strip_prefix('-').unwrap_or(word);
    let mut chars = rest.chars();
    match chars.next() {
        Some(first) if starts(first) || (first == '-' && word.starts_with('-')) => {
            chars.all(continues)
        }
        _ => false,
    }
}

fn quote(text: &str) -> String {
    let mut out = String::from("\"");
    for ch in text.chars() {
        match ch {
            '"' | '\\' => {
                out.push('\\');
                out.push(ch);
            }
            '\u{0}'..='\u{1f}' | '\u{7f}' => out.push_str(&format!("\\{:x} ", u32::from(ch))),
            _ => out.push(ch),
        }
    }
    out.push('"');
    out
}

fn unquote(text: &str) -> Option<String> {
    let mut chars = text.chars();
    let delimiter = chars.next().filter(|ch| *ch == '"' || *ch == '\'')?;
    let mut out = String::new();
    while let Some(ch) = chars.next() {
        match ch {
            '\\' => out.extend(chars.next()),
            _ if ch == delimiter => return Some(out),
            _ => out.push(ch),
        }
    }
    Some(out)
}

fn family(item: &str) -> Option<String> {
    if let Some(name) = unquote(item) {
        let lower = name.to_ascii_lowercase();
        let reserved = GENERIC_FAMILIES.contains(&lower.as_str())
            || RESERVED_FAMILIES.contains(&lower.as_str());
        return Some(if is_identifier(&name) && !reserved {
            name
        } else {
            quote(&name)
        });
    }
    let words: Vec<&str> = item.split_whitespace().collect();
    match words.as_slice() {
        [] => None,
        [word] if GENERIC_FAMILIES.contains(&word.to_ascii_lowercase().as_str()) => {
            Some(word.to_ascii_lowercase())
        }
        [word] => Some((*word).to_owned()),
        _ => Some(quote(&words.join(" "))),
    }
}

fn font_family(value: &str) -> String {
    let families: Vec<String> = split_top_level(value, ',')
        .into_iter()
        .filter_map(|item| family(item.trim()))
        .collect();
    if families.is_empty() {
        "Times".to_owned()
    } else {
        families.join(", ")
    }
}

fn font_variations(stored: &str) -> String {
    let mut axes: Vec<(&str, &str)> = Vec::new();
    for axis in stored.split(',').filter(|axis| !axis.is_empty()) {
        if let Some((tag, value)) = axis.split_once('=') {
            axes.retain(|(other, _)| *other != tag);
            axes.push((tag, value));
        }
    }
    if axes.is_empty() {
        return "normal".to_owned();
    }
    axes.sort_by_key(|(tag, _)| *tag);
    axes.iter()
        .map(|(tag, value)| format!("\"{tag}\" {value}"))
        .collect::<Vec<_>>()
        .join(", ")
}

fn font_features(stored: &str) -> String {
    let mut features: Vec<(&str, &str)> = Vec::new();
    for feature in stored.split(',').filter(|feature| !feature.is_empty()) {
        let Some((tag, setting)) = feature.split_once('=') else {
            continue;
        };
        features.retain(|(other, _)| *other != tag);
        features.push((tag, setting));
    }
    if features.is_empty() {
        return "normal".to_owned();
    }
    features.sort_by_key(|(tag, _)| *tag);
    features
        .iter()
        .map(|(tag, setting)| {
            if *setting == "1" {
                quote(tag)
            } else {
                format!("{} {setting}", quote(tag))
            }
        })
        .collect::<Vec<String>>()
        .join(", ")
}

const SIDES: [&str; 4] = ["top", "right", "bottom", "left"];

enum Shape {
    Sides,
    Pair,
    All,
    Same,
}

fn longhands(name: &str) -> Option<(Shape, Vec<String>)> {
    let sides = |prefix: &str, suffix: &str| {
        SIDES
            .iter()
            .map(|side| format!("{prefix}{side}{suffix}"))
            .collect()
    };
    let list = |names: &[&str]| names.iter().map(|name| (*name).to_owned()).collect();
    Some(match name {
        "margin" => (Shape::Sides, sides("margin-", "")),
        "padding" => (Shape::Sides, sides("padding-", "")),
        "scroll-margin" => (Shape::Sides, sides("scroll-margin-", "")),
        "scroll-padding" => (Shape::Sides, sides("scroll-padding-", "")),
        "inset" => (Shape::Sides, sides("", "")),
        "border-width" => (Shape::Sides, sides("border-", "-width")),
        "border-style" => (Shape::Sides, sides("border-", "-style")),
        "border-color" => (Shape::Sides, sides("border-", "-color")),
        "border-radius" => (
            Shape::Sides,
            list(&[
                "border-top-left-radius",
                "border-top-right-radius",
                "border-bottom-right-radius",
                "border-bottom-left-radius",
            ]),
        ),
        "corner-shape" => (
            Shape::Sides,
            list(&[
                "corner-top-left-shape",
                "corner-top-right-shape",
                "corner-bottom-right-shape",
                "corner-bottom-left-shape",
            ]),
        ),
        "corner-top-shape" => (
            Shape::Pair,
            list(&["corner-top-left-shape", "corner-top-right-shape"]),
        ),
        "corner-block-start-shape" => (
            Shape::Pair,
            list(&["corner-start-start-shape", "corner-start-end-shape"]),
        ),
        "corner-right-shape" => (
            Shape::Pair,
            list(&["corner-top-right-shape", "corner-bottom-right-shape"]),
        ),
        "corner-inline-end-shape" => (
            Shape::Pair,
            list(&["corner-start-end-shape", "corner-end-end-shape"]),
        ),
        "corner-bottom-shape" => (
            Shape::Pair,
            list(&["corner-bottom-left-shape", "corner-bottom-right-shape"]),
        ),
        "corner-block-end-shape" => (
            Shape::Pair,
            list(&["corner-end-start-shape", "corner-end-end-shape"]),
        ),
        "corner-left-shape" => (
            Shape::Pair,
            list(&["corner-top-left-shape", "corner-bottom-left-shape"]),
        ),
        "corner-inline-start-shape" => (
            Shape::Pair,
            list(&["corner-start-start-shape", "corner-end-start-shape"]),
        ),
        "gap" => (Shape::Pair, list(&["row-gap", "column-gap"])),
        "contain-intrinsic-size" => (
            Shape::Pair,
            list(&["contain-intrinsic-width", "contain-intrinsic-height"]),
        ),
        "overflow" => (Shape::Pair, list(&["overflow-x", "overflow-y"])),
        "overscroll-behavior" => (
            Shape::Pair,
            list(&["overscroll-behavior-x", "overscroll-behavior-y"]),
        ),
        "place-items" => (Shape::Pair, list(&["align-items", "justify-items"])),
        "place-content" => (Shape::Pair, list(&["align-content", "justify-content"])),
        "place-self" => (Shape::Pair, list(&["align-self", "justify-self"])),
        "flex" => (
            Shape::All,
            list(&["flex-grow", "flex-shrink", "flex-basis"]),
        ),
        "flex-flow" => (Shape::All, list(&["flex-direction", "flex-wrap"])),
        "outline" => (
            Shape::All,
            list(&["outline-width", "outline-style", "outline-color"]),
        ),
        "border-top" | "border-right" | "border-bottom" | "border-left" => (
            Shape::All,
            ["width", "style", "color"]
                .iter()
                .map(|part| format!("{name}-{part}"))
                .collect(),
        ),
        "border" => (Shape::Same, sides("border-", "")),
        "border-block" => (
            Shape::Same,
            list(&["border-block-start", "border-block-end"]),
        ),
        "border-inline" => (
            Shape::Same,
            list(&["border-inline-start", "border-inline-end"]),
        ),
        _ => {
            let (prefix, suffix) = name.split_once("-block").or(name.split_once("-inline"))?;
            if !matches!(
                prefix,
                "margin" | "padding" | "inset" | "border" | "scroll-margin" | "scroll-padding"
            ) {
                return None;
            }
            let axis = if name.contains("-block") {
                "block"
            } else {
                "inline"
            };
            if prefix == "border" && !matches!(suffix, "-width" | "-style" | "-color") {
                return None;
            }
            if prefix != "border" && !suffix.is_empty() {
                return None;
            }
            (
                Shape::Pair,
                ["start", "end"]
                    .iter()
                    .map(|edge| format!("{prefix}-{axis}-{edge}{suffix}"))
                    .collect(),
            )
        }
    })
}

pub fn is_shorthand(name: &str) -> bool {
    longhands(name).is_some()
        || matches!(
            name,
            "text-decoration"
                | "column-rule"
                | "columns"
                | "offset"
                | "marker"
                | "-webkit-column-break-before"
                | "-webkit-column-break-after"
                | "-webkit-column-break-inside"
                | "page-break-before"
                | "page-break-after"
                | "page-break-inside"
                | "text-emphasis"
                | "-webkit-text-stroke"
                | "text-box"
                | "font"
                | "position-try"
                | "font-variant"
                | "font-synthesis"
                | "container"
                | "transition"
                | "animation"
                | "animation-range"
                | "scroll-timeline"
                | "view-timeline"
                | "background"
                | "mask"
                | "grid"
                | "grid-template"
                | "grid-area"
                | "grid-row"
                | "grid-column"
                | "list-style"
                | "word-wrap"
        )
}

fn is_line_ident(value: &str) -> bool {
    !value.contains(' ') && value != "auto" && value.parse::<i32>().is_err()
}

fn grid_lines(values: &[String]) -> String {
    let half = values.len() / 2;
    let mut count = values.len();
    while count > 1 {
        let index = count - 1;
        let (value, partner) = (&values[index], &values[index.saturating_sub(half)]);
        let omitted = if is_line_ident(partner) {
            value == partner
        } else {
            value == "auto"
        };
        if !omitted {
            break;
        }
        count -= 1;
    }
    values[..count].join(" / ")
}

fn track_tokens(list: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut depth = 0;
    let mut quoted = false;
    let mut current = String::new();
    for ch in list.chars() {
        match ch {
            '"' => quoted = !quoted,
            '[' | '(' if !quoted => depth += 1,
            ']' | ')' if !quoted => depth -= 1,
            ' ' if depth == 0 && !quoted => {
                if !current.is_empty() {
                    out.push(std::mem::take(&mut current));
                }
                continue;
            }
            _ => {}
        }
        current.push(ch);
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

fn grid_template(style: &ComputedStyle, resolved_rows: &str, resolved_columns: &str) -> String {
    let specified = |template: &crate::grid::Template, resolved: &str| {
        if template.components.is_empty() && !template.subgrid {
            resolved.to_owned()
        } else {
            crate::grid::merged_template_css(template)
        }
    };
    let rows = specified(&style.grid.rows, resolved_rows);
    let columns = specified(&style.grid.columns, resolved_columns);
    let areas = crate::grid::css_value(&style.grid, "grid-template-areas").unwrap_or_default();
    if areas == "none" {
        return if rows == "none" && columns == "none" {
            "none".to_owned()
        } else {
            format!("{rows} / {columns}")
        };
    }
    let mut strings = track_tokens(&areas).into_iter();
    let mut parts: Vec<String> = Vec::new();
    let tokens = if rows == "none" {
        Vec::new()
    } else {
        track_tokens(&rows)
    };
    for token in tokens {
        if !token.starts_with('[') {
            parts.extend(strings.next());
            if token == "auto" {
                continue;
            }
        }
        parts.push(token);
    }
    parts.extend(strings);
    let rows = parts.join(" ");
    if columns == "none" {
        rows
    } else {
        format!("{rows} / {columns}")
    }
}

pub fn shorthand(
    name: &str,
    style: &ComputedStyle,
    mut get: impl FnMut(&str) -> Option<String>,
) -> Option<String> {
    if name == "position-try" {
        return Some(crate::anchored::try_css(&style.anchoring));
    }
    let mut read =
        |names: &[&str]| -> Option<Vec<String>> { names.iter().map(|name| get(name)).collect() };
    if let Some((shape, names)) = longhands(name) {
        let names: Vec<&str> = names.iter().map(String::as_str).collect();
        let values = read(&names)?;
        let sides = |values: &[String]| -> Option<String> {
            let [top, right, bottom, left] = values else {
                return None;
            };
            let count = if right != left {
                4
            } else if top != bottom {
                3
            } else if top != right {
                2
            } else {
                1
            };
            Some(values[..count].join(" "))
        };
        if name == "border-radius" {
            let axes: Vec<(String, String)> = values
                .iter()
                .map(|value| match value.split_once(' ') {
                    Some((x, y)) => (x.to_owned(), y.to_owned()),
                    None => (value.clone(), value.clone()),
                })
                .collect();
            let across: Vec<String> = axes.iter().map(|(x, _)| x.clone()).collect();
            let down: Vec<String> = axes.iter().map(|(_, y)| y.clone()).collect();
            let (across, down) = (sides(&across)?, sides(&down)?);
            return Some(if across == down {
                across
            } else {
                format!("{across} / {down}")
            });
        }
        return Some(match shape {
            Shape::Sides => sides(&values)?,
            Shape::Pair if values[0] == values[1] => values[0].clone(),
            Shape::Pair | Shape::All => values.join(" "),
            Shape::Same if values.iter().all(|value| *value == values[0]) => values[0].clone(),
            Shape::Same => String::new(),
        });
    }
    match name {
        "word-wrap" => get("overflow-wrap"),
        "column-rule" => {
            let values = read(&[
                "column-rule-width",
                "column-rule-style",
                "column-rule-color",
            ])?;
            Some(if values[1] == "none" {
                format!("{} {}", values[0], values[2])
            } else {
                values.join(" ")
            })
        }
        "marker" => {
            let values = read(&crate::svg::MARKERS)?;
            Some(if values.iter().all(|value| *value == values[0]) {
                values[0].clone()
            } else {
                String::new()
            })
        }
        "offset" => Some(crate::motion_path::shorthand_css(&read(
            &crate::motion_path::NAMES,
        )?)),
        "columns" => {
            let values = read(&["column-width", "column-count", "column-height"])?;
            let main: Vec<&str> = values[..2]
                .iter()
                .map(String::as_str)
                .filter(|value| *value != "auto")
                .collect();
            let main = if main.is_empty() {
                "auto".to_owned()
            } else {
                main.join(" ")
            };
            Some(if values[2] == "auto" {
                main
            } else {
                format!("{main} / {}", values[2])
            })
        }
        "-webkit-column-break-before"
        | "-webkit-column-break-after"
        | "-webkit-column-break-inside" => {
            let longhand = name.strip_prefix("-webkit-column-")?;
            Some(crate::multicol::legacy_value(&get(longhand)?).to_owned())
        }
        "page-break-before" | "page-break-after" | "page-break-inside" => Some(
            match get(name.strip_prefix("page-")?)?.as_str() {
                "page" => "always",
                "left" => "left",
                "right" => "right",
                "avoid" | "avoid-page" => "avoid",
                "auto" => "auto",
                _ => "",
            }
            .to_owned(),
        ),
        "grid-row" | "grid-column" => {
            let names = [format!("{name}-start"), format!("{name}-end")];
            Some(grid_lines(&read(&[&names[0], &names[1]])?))
        }
        "grid-area" => Some(grid_lines(&read(&[
            "grid-row-start",
            "grid-column-start",
            "grid-row-end",
            "grid-column-end",
        ])?)),
        "grid-template" => {
            let values = read(&["grid-template-rows", "grid-template-columns"])?;
            Some(grid_template(style, &values[0], &values[1]))
        }
        "grid" => Some(
            read(&[
                "grid-template-rows",
                "grid-template-columns",
                "grid-template-areas",
                "grid-auto-flow",
                "grid-auto-rows",
                "grid-auto-columns",
            ])?
            .join(" / "),
        ),
        "list-style" => {
            Some(read(&["list-style-position", "list-style-image", "list-style-type"])?.join(" "))
        }
        "text-emphasis" => Some(read(&["text-emphasis-style", "text-emphasis-color"])?.join(" ")),
        "-webkit-text-stroke" => {
            Some(read(&["-webkit-text-stroke-width", "-webkit-text-stroke-color"])?.join(" "))
        }
        "text-box" => {
            let values = read(&["text-box-trim", "text-box-edge"])?;
            Some(match (values[0].as_str(), values[1].as_str()) {
                ("none", "auto") => "normal".to_owned(),
                (trim, "auto") => trim.to_owned(),
                ("trim-both", edge) => edge.to_owned(),
                (trim, edge) => format!("{trim} {edge}"),
            })
        }
        "text-decoration" => {
            let values = read(&[
                "text-decoration-line",
                "text-decoration-style",
                "text-decoration-color",
                "text-decoration-thickness",
            ])?;
            let mut parts = Vec::new();
            if values[0] != "none" {
                parts.push(values[0].clone());
            }
            if values[3] != "auto" {
                parts.push(values[3].clone());
            }
            if values[1] != "solid" {
                parts.push(values[1].clone());
            }
            if style.text_decoration_color != ColorValue::Current {
                parts.push(values[2].clone());
            }
            Some(if parts.is_empty() {
                "none".to_owned()
            } else {
                parts.join(" ")
            })
        }
        "font-variant" | "font-synthesis" => {
            let lookup = std::cell::RefCell::new(&mut get);
            crate::variant::shorthand(name, &|longhand| (lookup.borrow_mut())(longhand))?
        }
        "font" => {
            let values = read(&[
                "font-style",
                "font-variant-numeric",
                "font-weight",
                "font-size",
                "line-height",
                "font-family",
                "font-feature-settings",
                "font-variation-settings",
                "font-optical-sizing",
                "font-stretch",
                "font-variant-caps",
            ])?;
            let initial = read(&[
                "font-kerning",
                "font-variant-ligatures",
                "font-variant-east-asian",
                "font-variant-position",
                "font-variant-alternates",
                "font-variant-emoji",
                "font-size-adjust",
                "font-language-override",
            ])?;
            if values[1] != "normal"
                || values[6] != "normal"
                || values[7] != "normal"
                || values[8] != "auto"
                || !matches!(values[10].as_str(), "normal" | "small-caps")
                || initial
                    .iter()
                    .zip([
                        "auto", "normal", "normal", "normal", "normal", "normal", "none", "normal",
                    ])
                    .any(|(value, default)| value != default)
            {
                return Some(String::new());
            }
            let stretch = crate::font::stretch(&values[9]);
            let Some(&(stretch, _)) = crate::font::STRETCHES
                .iter()
                .find(|(_, percent)| Some(*percent) == stretch)
            else {
                return Some(String::new());
            };
            let mut parts = Vec::new();
            if values[0] != "normal" {
                parts.push(values[0].clone());
            }
            if values[10] != "normal" {
                parts.push(values[10].clone());
            }
            if values[2] != "400" {
                parts.push(values[2].clone());
            }
            if stretch != "normal" {
                parts.push(stretch.to_owned());
            }
            parts.push(values[3].clone());
            if values[4] != "normal" {
                parts.push(format!("/ {}", values[4]));
            }
            parts.push(values[5].clone());
            Some(parts.join(" "))
        }
        "container" => {
            let values = read(&["container-name", "container-type"])?;
            Some(if values[1] == "normal" {
                values[0].clone()
            } else {
                format!("{} / {}", values[0], values[1])
            })
        }
        "transition" => {
            let lists = layers(read(&[
                "transition-property",
                "transition-duration",
                "transition-timing-function",
                "transition-delay",
                "transition-behavior",
            ])?);
            Some(joined(
                &lists,
                |[property, duration, easing, delay, behavior]| {
                    let mut parts = Vec::new();
                    if property != "all" {
                        parts.push(property);
                    }
                    if duration != "0s" || delay != "0s" {
                        parts.push(duration);
                    }
                    if easing != "ease" {
                        parts.push(easing);
                    }
                    if delay != "0s" {
                        parts.push(delay);
                    }
                    if behavior != "normal" {
                        parts.push(behavior);
                    }
                    if parts.is_empty() {
                        "all".to_owned()
                    } else {
                        parts.join(" ")
                    }
                },
            ))
        }
        "animation-range" => {
            let lists = layers(read(&["animation-range-start", "animation-range-end"])?);
            Some(joined(&lists, |[start, end]| {
                let implied = start
                    .split_whitespace()
                    .next()
                    .filter(|word| {
                        !word.ends_with('%') && !word.ends_with("px") && *word != "normal"
                    })
                    .unwrap_or("normal")
                    .to_owned();
                if end == implied {
                    start
                } else {
                    format!("{start} {end}")
                }
            }))
        }
        "scroll-timeline" => {
            let lists = layers(read(&["scroll-timeline-name", "scroll-timeline-axis"])?);
            Some(joined(&lists, |[name, axis]| {
                if axis == "block" {
                    name
                } else {
                    format!("{name} {axis}")
                }
            }))
        }
        "view-timeline" => {
            let lists = layers(read(&[
                "view-timeline-name",
                "view-timeline-axis",
                "view-timeline-inset",
            ])?);
            Some(joined(&lists, |[name, axis, inset]| {
                let mut parts = vec![name];
                if axis != "block" {
                    parts.push(axis);
                }
                if inset != "auto" {
                    parts.push(inset);
                }
                parts.join(" ")
            }))
        }
        "animation" => {
            let extra = read(&[
                "animation-timeline",
                "animation-range-start",
                "animation-range-end",
            ])?;
            if extra[0].split(',').any(|item| item.trim() != "auto")
                || extra[1..]
                    .iter()
                    .any(|list| list.split(',').any(|item| item.trim() != "normal"))
            {
                return Some(String::new());
            }
            let lists = layers(read(&[
                "animation-name",
                "animation-duration",
                "animation-timing-function",
                "animation-delay",
                "animation-iteration-count",
                "animation-direction",
                "animation-fill-mode",
                "animation-play-state",
            ])?);
            Some(joined(
                &lists,
                |[name, duration, easing, delay, count, direction, fill, state]| {
                    let mut parts = Vec::new();
                    if duration != "0s" || delay != "0s" {
                        parts.push(duration);
                    }
                    for (value, initial) in [
                        (easing, "ease"),
                        (delay, "0s"),
                        (count, "1"),
                        (direction, "normal"),
                        (fill, "none"),
                        (state, "running"),
                    ] {
                        if value != initial {
                            parts.push(value);
                        }
                    }
                    if name != "none" {
                        parts.push(name);
                    }
                    if parts.is_empty() {
                        "none".to_owned()
                    } else {
                        parts.join(" ")
                    }
                },
            ))
        }
        "background" => {
            let values = read(&[
                "background-color",
                "background-image",
                "background-repeat",
                "background-position",
                "background-size",
                "background-origin",
                "background-clip",
                "background-attachment",
                "background-blend-mode",
            ])?;
            let color = values[0].clone();
            let count = values[1..]
                .iter()
                .map(|value| split_top_level(value, ',').len())
                .max()
                .unwrap_or(0);
            let lists = layers_of(values[1..8].to_vec(), count);
            let last = lists.len().saturating_sub(1);
            let mut index = 0;
            Some(joined(
                &lists,
                |[image, repeat, position, size, origin, clip, attachment]| {
                    let layer = format!(
                        "{image} {repeat} {attachment} {position} / {size} {origin} {clip}"
                    );
                    index += 1;
                    if index - 1 == last {
                        format!("{color} {layer}")
                    } else {
                        layer
                    }
                },
            ))
        }
        "mask" => {
            let values = read(&[
                "mask-image",
                "mask-position",
                "mask-size",
                "mask-repeat",
                "mask-origin",
                "mask-clip",
                "mask-composite",
                "mask-mode",
            ])?;
            Some(joined(
                &layers(values),
                |[image, position, size, repeat, origin, clip, composite, mode]| {
                    let mut parts = vec![image];
                    if position != "0% 0%" || size != "auto" {
                        parts.push(position);
                    }
                    if size != "auto" {
                        parts.extend(["/".to_owned(), size]);
                    }
                    if repeat != "repeat" {
                        parts.push(repeat);
                    }
                    if origin == clip {
                        if origin != "border-box" {
                            parts.push(origin);
                        }
                    } else if origin == "border-box" && clip == "no-clip" {
                        parts.push(clip);
                    } else {
                        parts.extend([origin, clip]);
                    }
                    if composite != "add" {
                        parts.push(composite);
                    }
                    if mode != "match-source" {
                        parts.push(mode);
                    }
                    parts.join(" ")
                },
            ))
        }
        _ => None,
    }
}

fn layers<const N: usize>(values: Vec<String>) -> Vec<[String; N]> {
    let count = values
        .first()
        .map_or(0, |value| split_top_level(value, ',').len());
    layers_of(values, count)
}

fn layers_of<const N: usize>(values: Vec<String>, count: usize) -> Vec<[String; N]> {
    let lists: Vec<Vec<String>> = values
        .iter()
        .map(|value| {
            split_top_level(value, ',')
                .into_iter()
                .map(|item| item.trim().to_owned())
                .collect()
        })
        .collect();
    (0..count)
        .map(|index| {
            std::array::from_fn(|slot| {
                let list = &lists[slot];
                list.get(index % list.len().max(1))
                    .cloned()
                    .unwrap_or_default()
            })
        })
        .collect()
}

fn joined<const N: usize>(
    layers: &[[String; N]],
    mut item: impl FnMut([String; N]) -> String,
) -> String {
    layers
        .iter()
        .map(|layer| item(layer.clone()))
        .collect::<Vec<String>>()
        .join(", ")
}
