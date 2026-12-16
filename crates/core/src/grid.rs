use std::rc::Rc;

use cssparser::{ParseError, Parser, Token};
use taffy::style::{
    GridAutoFlow, GridPlacement, GridTemplate, GridTemplateArea, GridTemplateAreas,
    GridTemplateComponent, GridTemplateRepetition, MaxTrackSizingFunction, MinTrackSizingFunction,
    RepetitionCount, Style, TrackSizingFunction,
};
use taffy::{DetailedGridTracksInfo, Line};

use crate::layout::lp;
use crate::values::{self, Len, Units};

type Fail = ParseError<()>;

fn fail() -> Fail {
    ParseError::custom(())
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Breadth {
    Length(Len),
    Fr(f32),
    Auto,
    MinContent,
    MaxContent,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Track {
    Single(Breadth),
    MinMax(Breadth, Breadth),
    FitContent(Len),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Count {
    Number(u16),
    AutoFill,
    AutoFit,
}

type Names = Vec<Rc<str>>;

#[derive(Debug, Clone, PartialEq)]
pub enum Component {
    Track(Track),
    Repeat(Count, Vec<Names>, Vec<Track>),
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Template {
    pub names: Vec<Names>,
    pub components: Vec<Component>,
    pub subgrid: bool,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub enum Placement {
    #[default]
    Auto,
    Line(i16, Option<Rc<str>>),
    Span(u16, Option<Rc<str>>),
    Name(Rc<str>),
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Grid {
    pub columns: Template,
    pub rows: Template,
    pub areas: Vec<Vec<Option<Rc<str>>>>,
    pub auto_columns: Vec<Track>,
    pub auto_rows: Vec<Track>,
    pub column_flow: bool,
    pub dense: bool,
    pub row: [Placement; 2],
    pub column: [Placement; 2],
}

fn consume(input: &mut Parser) -> Result<(), Fail> {
    input.parse_nested_block(|inner| {
        while inner.next().is_ok() {}
        Ok::<(), Fail>(())
    })
}

fn breadth(input: &mut Parser, units: &Units) -> Result<Breadth, Fail> {
    let start = input.position();
    let token = input.next()?.clone();
    match token {
        Token::Ident(ident) => match &*ident.to_ascii_lowercase() {
            "auto" => Ok(Breadth::Auto),
            "min-content" => Ok(Breadth::MinContent),
            "max-content" => Ok(Breadth::MaxContent),
            _ => Err(fail()),
        },
        Token::Dimension { value, unit, .. } if unit.eq_ignore_ascii_case("fr") => {
            if value >= 0.0 {
                Ok(Breadth::Fr(value))
            } else {
                Err(fail())
            }
        }
        Token::Function(_) => {
            consume(input)?;
            values::length(input.slice_from(start), units)
                .map(Breadth::Length)
                .ok_or_else(fail)
        }
        Token::Dimension { .. } | Token::Percentage { .. } | Token::Number { .. } => {
            values::length(input.slice_from(start), units)
                .filter(|len| len.px >= 0.0 && len.pct >= 0.0)
                .map(Breadth::Length)
                .ok_or_else(fail)
        }
        _ => Err(fail()),
    }
}

fn track(input: &mut Parser, units: &Units) -> Result<Track, Fail> {
    let state = input.state();
    if let Ok(Token::Function(name)) = input.next() {
        let name = name.to_ascii_lowercase();
        match name.as_str() {
            "minmax" => {
                return input.parse_nested_block(|inner| {
                    let min = breadth(inner, units)?;
                    inner.expect_comma()?;
                    let max = breadth(inner, units)?;
                    if matches!(min, Breadth::Fr(_)) {
                        return Err(fail());
                    }
                    Ok(Track::MinMax(min, max))
                });
            }
            "fit-content" => {
                return input.parse_nested_block(|inner| {
                    let start = inner.position();
                    while inner.next().is_ok() {}
                    values::length(inner.slice_from(start), units)
                        .map(Track::FitContent)
                        .ok_or_else(fail)
                });
            }
            _ => {}
        }
    }
    input.reset(&state);
    breadth(input, units).map(Track::Single)
}

fn line_names(input: &mut Parser) -> Names {
    input
        .try_parse(|i| {
            i.expect_square_bracket_block()?;
            i.parse_nested_block(|inner| {
                let mut names = Vec::new();
                while !inner.is_exhausted() {
                    names.push(Rc::from(&**inner.expect_ident()?));
                }
                Ok::<Names, Fail>(names)
            })
        })
        .unwrap_or_default()
}

fn repeat(input: &mut Parser, units: &Units) -> Result<Component, Fail> {
    let count = match input.next()?.clone() {
        Token::Number {
            int_value: Some(count),
            ..
        } if count > 0 => Count::Number(u16::try_from(count).unwrap_or(u16::MAX)),
        Token::Ident(ident) if ident.eq_ignore_ascii_case("auto-fill") => Count::AutoFill,
        Token::Ident(ident) if ident.eq_ignore_ascii_case("auto-fit") => Count::AutoFit,
        _ => return Err(fail()),
    };
    input.expect_comma()?;
    let mut names = vec![line_names(input)];
    let mut tracks = Vec::new();
    while !input.is_exhausted() {
        tracks.push(track(input, units)?);
        names.push(line_names(input));
    }
    if tracks.is_empty() {
        return Err(fail());
    }
    Ok(Component::Repeat(count, names, tracks))
}

fn template(input: &mut Parser, units: &Units) -> Result<Template, Fail> {
    if input.try_parse(|i| i.expect_ident_matching("none")).is_ok() {
        return Ok(Template::default());
    }
    if input
        .try_parse(|i| i.expect_ident_matching("subgrid"))
        .is_ok()
    {
        let mut out = Template {
            subgrid: true,
            ..Template::default()
        };
        while !input.is_exhausted() {
            input.expect_square_bracket_block()?;
            out.names.push(input.parse_nested_block(|inner| {
                let mut names = Vec::new();
                while !inner.is_exhausted() {
                    names.push(Rc::from(&**inner.expect_ident()?));
                }
                Ok::<Names, Fail>(names)
            })?);
        }
        return Ok(out);
    }
    let mut out = Template::default();
    out.names.push(line_names(input));
    while !input.is_exhausted() {
        let state = input.state();
        let component = match input.next()? {
            Token::Function(name) if name.eq_ignore_ascii_case("repeat") => {
                input.parse_nested_block(|inner| repeat(inner, units))?
            }
            _ => {
                input.reset(&state);
                Component::Track(track(input, units)?)
            }
        };
        out.components.push(component);
        out.names.push(line_names(input));
    }
    if out.components.is_empty() {
        return Err(fail());
    }
    Ok(out)
}

fn whole<T>(value: &str, parse: impl FnOnce(&mut Parser) -> Result<T, Fail>) -> Option<T> {
    Parser::new(value).parse_entirely(parse).ok()
}

fn tracks(value: &str, units: &Units) -> Option<Vec<Track>> {
    whole(value, |input| {
        let mut out = Vec::new();
        while !input.is_exhausted() {
            out.push(track(input, units)?);
        }
        if out.is_empty() { Err(fail()) } else { Ok(out) }
    })
}

fn areas(value: &str) -> Option<Vec<Vec<Option<Rc<str>>>>> {
    if value == "none" {
        return Some(Vec::new());
    }
    let rows = whole(value, |input| {
        let mut rows = Vec::new();
        while !input.is_exhausted() {
            rows.push(input.expect_string()?.to_string());
        }
        Ok(rows)
    })?;
    let mut grid: Vec<Vec<Option<Rc<str>>>> = Vec::new();
    for row in rows {
        let mut cells = Vec::new();
        let mut current = String::new();
        let flush = |current: &mut String, cells: &mut Vec<Option<Rc<str>>>| {
            if current.is_empty() {
                return;
            }
            if current.starts_with('.') {
                cells.push(None);
            } else {
                cells.push(Some(Rc::from(current.as_str())));
            }
            current.clear();
        };
        for ch in row.chars() {
            if ch.is_whitespace() {
                flush(&mut current, &mut cells);
            } else if !current.is_empty() && (ch == '.') != current.starts_with('.') {
                flush(&mut current, &mut cells);
                current.push(ch);
            } else {
                current.push(ch);
            }
        }
        flush(&mut current, &mut cells);
        if cells.is_empty() || grid.first().is_some_and(|first| first.len() != cells.len()) {
            return None;
        }
        grid.push(cells);
    }
    let width = grid.first().map_or(0, Vec::len);
    let mut seen: Vec<&str> = Vec::new();
    for (r, row) in grid.iter().enumerate() {
        for (c, cell) in row.iter().enumerate() {
            let Some(name) = cell else { continue };
            if seen.contains(&&**name) {
                continue;
            }
            seen.push(name);
            let [_, bottom, _, right] = area_bounds(&grid, name);
            for (rr, other_row) in grid.iter().enumerate() {
                for (cc, other) in other_row.iter().enumerate() {
                    let inside = (r..bottom).contains(&rr) && (c..right).contains(&cc);
                    if inside != (other.as_deref() == Some(&**name)) {
                        return None;
                    }
                }
            }
        }
    }
    (width > 0).then_some(grid)
}

fn area_bounds(grid: &[Vec<Option<Rc<str>>>], name: &str) -> [usize; 4] {
    let mut bounds = [usize::MAX, 0, usize::MAX, 0];
    for (r, row) in grid.iter().enumerate() {
        for (c, cell) in row.iter().enumerate() {
            if cell.as_deref() == Some(name) {
                bounds = [
                    bounds[0].min(r),
                    bounds[1].max(r + 1),
                    bounds[2].min(c),
                    bounds[3].max(c + 1),
                ];
            }
        }
    }
    bounds
}

fn placement(value: &str) -> Option<Placement> {
    if value == "auto" {
        return Some(Placement::Auto);
    }
    if value.contains('(') {
        let mut plain = Vec::new();
        for part in crate::values::split_top_level(value, ' ') {
            if part.contains('(') {
                let number = crate::values::number(part, &crate::style::NO_UNITS)?;
                plain.push(format!("{}", number.round() as i32));
            } else {
                plain.push(part.to_owned());
            }
        }
        return placement(&plain.join(" "));
    }
    whole(value, |input| {
        let mut span = false;
        let mut number: Option<i32> = None;
        let mut name: Option<Rc<str>> = None;
        while !input.is_exhausted() {
            match input.next()?.clone() {
                Token::Ident(ident) if ident.eq_ignore_ascii_case("span") && !span => span = true,
                Token::Ident(ident) if name.is_none() && !ident.eq_ignore_ascii_case("auto") => {
                    name = Some(Rc::from(&*ident));
                }
                Token::Number {
                    int_value: Some(value),
                    ..
                } if number.is_none() && value != 0 => number = Some(value),
                _ => return Err(fail()),
            }
        }
        let clamp = |value: i32| value.clamp(-10_000, 10_000) as i16;
        Ok(match (span, number, name) {
            (true, Some(count), name) if count > 0 => {
                Placement::Span(u16::try_from(count).unwrap_or(u16::MAX), name)
            }
            (true, None, Some(name)) => Placement::Span(1, Some(name)),
            (false, Some(line), name) => Placement::Line(clamp(line), name),
            (false, None, Some(name)) => Placement::Name(name),
            _ => return Err(fail()),
        })
    })
}

pub fn set(grid: &mut Grid, name: &str, value: &str, units: &Units) -> bool {
    match name {
        "grid-template-columns" | "grid-template-rows" => {
            let Some(parsed) = whole(value, |input| template(input, units)) else {
                return false;
            };
            if name == "grid-template-columns" {
                grid.columns = parsed;
            } else {
                grid.rows = parsed;
            }
            true
        }
        "grid-template-areas" => areas(value).map(|areas| grid.areas = areas).is_some(),
        "grid-auto-columns" => tracks(value, units)
            .map(|tracks| grid.auto_columns = tracks)
            .is_some(),
        "grid-auto-rows" => tracks(value, units)
            .map(|tracks| grid.auto_rows = tracks)
            .is_some(),
        "grid-auto-flow" => {
            let mut column = None;
            let mut dense = false;
            for part in value.split_whitespace() {
                match part {
                    "row" | "column" if column.is_none() => column = Some(part == "column"),
                    "dense" if !dense => dense = true,
                    _ => return false,
                }
            }
            if column.is_none() && !dense {
                return false;
            }
            grid.column_flow = column.unwrap_or(false);
            grid.dense = dense;
            true
        }
        "grid-row-start" | "grid-row-end" | "grid-column-start" | "grid-column-end" => {
            let Some(parsed) = placement(value) else {
                return false;
            };
            let index = usize::from(name.ends_with("-end"));
            if name.starts_with("grid-row") {
                grid.row[index] = parsed;
            } else {
                grid.column[index] = parsed;
            }
            true
        }
        _ => false,
    }
}

pub fn copy(grid: &mut Grid, name: &str, from: &Grid) {
    match name {
        "grid-template-columns" => grid.columns = from.columns.clone(),
        "grid-template-rows" => grid.rows = from.rows.clone(),
        "grid-template-areas" => grid.areas = from.areas.clone(),
        "grid-auto-columns" => grid.auto_columns = from.auto_columns.clone(),
        "grid-auto-rows" => grid.auto_rows = from.auto_rows.clone(),
        "grid-auto-flow" => {
            grid.column_flow = from.column_flow;
            grid.dense = from.dense;
        }
        "grid-row-start" => grid.row[0] = from.row[0].clone(),
        "grid-row-end" => grid.row[1] = from.row[1].clone(),
        "grid-column-start" => grid.column[0] = from.column[0].clone(),
        "grid-column-end" => grid.column[1] = from.column[1].clone(),
        _ => {}
    }
}

pub fn is_longhand(name: &str) -> bool {
    matches!(
        name,
        "grid-template-columns"
            | "grid-template-rows"
            | "grid-template-areas"
            | "grid-auto-columns"
            | "grid-auto-rows"
            | "grid-auto-flow"
            | "grid-row-start"
            | "grid-row-end"
            | "grid-column-start"
            | "grid-column-end"
    )
}

fn is_custom_ident(value: &str) -> bool {
    whole(value, |input| {
        input.expect_ident().map(|_| ()).map_err(Into::into)
    })
    .is_some()
        && value != "auto"
        && value != "span"
}

fn line_pair(value: &str, keyword: bool) -> (String, String) {
    if keyword {
        return (value.to_owned(), value.to_owned());
    }
    match value.split_once('/') {
        Some((start, end)) => (start.trim().to_owned(), end.trim().to_owned()),
        None if is_custom_ident(value) => (value.to_owned(), value.to_owned()),
        None => (value.to_owned(), "auto".to_owned()),
    }
}

fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
    list.iter()
        .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
        .collect()
}

fn template_shorthand(value: &str, keyword: bool) -> Option<Vec<(String, String)>> {
    if keyword || value == "none" {
        return Some(pairs(&[
            ("grid-template-rows", value),
            ("grid-template-columns", value),
            ("grid-template-areas", value),
        ]));
    }
    let (rows, columns) = match values::split_top_level(value, '/').as_slice() {
        [rows, columns] => (*rows, *columns),
        _ => return None,
    };
    if !rows.contains(['"', '\'']) {
        return Some(pairs(&[
            ("grid-template-rows", rows),
            ("grid-template-columns", columns),
            ("grid-template-areas", "none"),
        ]));
    }
    let mut strings = Vec::new();
    let mut rows_out: Vec<String> = Vec::new();
    let mut names: Vec<String> = Vec::new();
    let flush = |names: &mut Vec<String>, out: &mut Vec<String>| {
        if !names.is_empty() {
            out.push(format!("[{}]", names.join(" ")));
            names.clear();
        }
    };
    let mut parser = Parser::new(rows);
    let mut sized = true;
    while !parser.is_exhausted() {
        let start = parser.position();
        let token = parser.next().ok()?.clone();
        match token {
            Token::QuotedString(text) => {
                if !sized {
                    rows_out.push("auto".to_owned());
                }
                flush(&mut names, &mut rows_out);
                strings.push(format!("\"{text}\""));
                sized = false;
            }
            Token::SquareBracketBlock => {
                if !sized {
                    rows_out.push("auto".to_owned());
                    sized = true;
                }
                let found = parser
                    .parse_nested_block(|inner| {
                        let mut found = Vec::new();
                        while !inner.is_exhausted() {
                            found.push(inner.expect_ident()?.to_string());
                        }
                        Ok::<Vec<String>, Fail>(found)
                    })
                    .ok()?;
                names.extend(found);
            }
            _ if !sized => {
                if let Token::Function(_) = token {
                    consume(&mut parser).ok()?;
                }
                rows_out.push(parser.slice_from(start).trim().to_owned());
                sized = true;
            }
            _ => return None,
        }
    }
    if !sized {
        rows_out.push("auto".to_owned());
    }
    flush(&mut names, &mut rows_out);
    Some(vec![
        ("grid-template-rows".to_owned(), rows_out.join(" ")),
        ("grid-template-columns".to_owned(), columns.to_owned()),
        ("grid-template-areas".to_owned(), strings.join(" ")),
    ])
}

pub fn expand(name: &str, value: &str, keyword: bool) -> Option<Vec<(String, String)>> {
    Some(match name {
        "grid-row" | "grid-column" => {
            let (start, end) = line_pair(value, keyword);
            vec![
                (format!("{name}-start"), start),
                (format!("{name}-end"), end),
            ]
        }
        "grid-area" => {
            let parts: Vec<String> = if keyword {
                vec![value.to_owned(); 4]
            } else {
                let given: Vec<&str> = values::split_top_level(value, '/');
                let mut parts: Vec<String> = given.iter().map(|part| (*part).to_owned()).collect();
                while parts.len() < 4 {
                    let source = if parts.len() == 3 { 1 } else { 0 };
                    let fill = if is_custom_ident(&parts[source]) {
                        parts[source].clone()
                    } else {
                        "auto".to_owned()
                    };
                    parts.push(fill);
                }
                parts
            };
            vec![
                ("grid-row-start".to_owned(), parts[0].clone()),
                ("grid-column-start".to_owned(), parts[1].clone()),
                ("grid-row-end".to_owned(), parts[2].clone()),
                ("grid-column-end".to_owned(), parts[3].clone()),
            ]
        }
        "grid-template" => template_shorthand(value, keyword)?,
        "grid" => {
            let reset = |out: &mut Vec<(String, String)>| {
                out.extend(pairs(&[
                    ("grid-auto-flow", "row"),
                    ("grid-auto-rows", "auto"),
                    ("grid-auto-columns", "auto"),
                ]));
            };
            if keyword {
                return Some(pairs(&[
                    ("grid-template-rows", value),
                    ("grid-template-columns", value),
                    ("grid-template-areas", value),
                    ("grid-auto-flow", value),
                    ("grid-auto-rows", value),
                    ("grid-auto-columns", value),
                ]));
            }
            let halves = values::split_top_level(value, '/');
            let flow = |half: &str| {
                let words: Vec<&str> = values::split_top_level(half, ' ');
                words.contains(&"auto-flow").then(|| {
                    let dense = words.contains(&"dense");
                    let rest: Vec<&str> = words
                        .into_iter()
                        .filter(|word| !matches!(*word, "auto-flow" | "dense"))
                        .collect();
                    (
                        dense,
                        if rest.is_empty() {
                            "auto".to_owned()
                        } else {
                            rest.join(" ")
                        },
                    )
                })
            };
            match halves.as_slice() {
                [rows, columns] if flow(rows).is_some() => {
                    let (dense, auto) = flow(rows)?;
                    let mut out = pairs(&[
                        ("grid-template-rows", "none"),
                        ("grid-template-columns", columns),
                        ("grid-template-areas", "none"),
                        ("grid-auto-flow", if dense { "row dense" } else { "row" }),
                        ("grid-auto-columns", "auto"),
                    ]);
                    out.push(("grid-auto-rows".to_owned(), auto));
                    out
                }
                [rows, columns] if flow(columns).is_some() => {
                    let (dense, auto) = flow(columns)?;
                    let mut out = pairs(&[
                        ("grid-template-rows", rows),
                        ("grid-template-columns", "none"),
                        ("grid-template-areas", "none"),
                        (
                            "grid-auto-flow",
                            if dense { "column dense" } else { "column" },
                        ),
                        ("grid-auto-rows", "auto"),
                    ]);
                    out.push(("grid-auto-columns".to_owned(), auto));
                    out
                }
                _ => {
                    let mut out = template_shorthand(value, false)?;
                    reset(&mut out);
                    out
                }
            }
        }
        _ => return None,
    })
}

fn breadth_css(breadth: Breadth) -> String {
    match breadth {
        Breadth::Length(len) => len.css(),
        Breadth::Fr(fr) => format!("{}fr", values::serialize_number(fr)),
        Breadth::Auto => "auto".to_owned(),
        Breadth::MinContent => "min-content".to_owned(),
        Breadth::MaxContent => "max-content".to_owned(),
    }
}

fn track_css(track: Track) -> String {
    match track {
        Track::Single(breadth) => breadth_css(breadth),
        Track::MinMax(min, max) => format!("minmax({}, {})", breadth_css(min), breadth_css(max)),
        Track::FitContent(len) => format!("fit-content({})", len.css()),
    }
}

fn names_css(names: &[Rc<str>]) -> Option<String> {
    (!names.is_empty()).then(|| format!("[{}]", names.join(" ")))
}

fn interleave(names: &[Names], items: Vec<String>) -> String {
    let mut parts = Vec::new();
    for (index, item) in items.into_iter().enumerate() {
        parts.extend(names.get(index).and_then(|names| names_css(names)));
        parts.push(item);
    }
    parts.extend(names.last().and_then(|names| names_css(names)));
    parts.join(" ")
}

fn subgrid_css(template: &Template) -> String {
    let mut out = "subgrid".to_owned();
    for names in &template.names {
        out.push_str(&format!(" [{}]", names.join(" ")));
    }
    out
}

fn template_css(template: &Template) -> String {
    if template.subgrid {
        return subgrid_css(template);
    }
    if template.components.is_empty() {
        return "none".to_owned();
    }
    let items = template
        .components
        .iter()
        .map(|component| match component {
            Component::Track(track) => track_css(*track),
            Component::Repeat(count, names, tracks) => {
                let count = match count {
                    Count::Number(count) => count.to_string(),
                    Count::AutoFill => "auto-fill".to_owned(),
                    Count::AutoFit => "auto-fit".to_owned(),
                };
                let inner = interleave(names, tracks.iter().copied().map(track_css).collect());
                format!("repeat({count}, {inner})")
            }
        })
        .collect();
    interleave(&template.names, items)
}

pub fn merged_template_css(template: &Template) -> String {
    if template.subgrid {
        return subgrid_css(template);
    }
    if template.components.is_empty() {
        return "none".to_owned();
    }
    let mut lines: Vec<Names> = vec![Vec::new()];
    let add = |lines: &mut Vec<Names>, line: usize, names: Option<&Names>| {
        if lines.len() <= line {
            lines.resize(line + 1, Vec::new());
        }
        lines[line].extend(names.into_iter().flatten().cloned());
    };
    let mut line = 0;
    let mut starts = Vec::new();
    add(&mut lines, 0, template.names.first());
    for (index, component) in template.components.iter().enumerate() {
        starts.push(line);
        match component {
            Component::Track(_) => line += 1,
            Component::Repeat(count, names, tracks) => {
                let times = match count {
                    Count::Number(count) => usize::from(*count),
                    Count::AutoFill | Count::AutoFit => 1,
                };
                for _ in 0..times {
                    for slot in 0..tracks.len() {
                        add(&mut lines, line, names.get(slot));
                        line += 1;
                    }
                    add(&mut lines, line, names.get(tracks.len()));
                }
            }
        }
        add(&mut lines, line, template.names.get(index + 1));
    }
    let at = |line: usize| lines.get(line).and_then(|names| names_css(names));
    let mut parts: Vec<String> = Vec::new();
    for (component, start) in template.components.iter().zip(&starts) {
        parts.extend(at(*start));
        parts.push(match component {
            Component::Track(track) => track_css(*track),
            Component::Repeat(count, _, tracks) => {
                let count = match count {
                    Count::Number(count) => count.to_string(),
                    Count::AutoFill => "auto-fill".to_owned(),
                    Count::AutoFit => "auto-fit".to_owned(),
                };
                let mut inner: Vec<String> = Vec::new();
                for (slot, track) in tracks.iter().enumerate() {
                    inner.extend(at(start + slot));
                    inner.push(track_css(*track));
                }
                inner.extend(at(start + tracks.len()));
                format!("repeat({count}, {})", inner.join(" "))
            }
        });
    }
    parts.extend(at(line));
    parts.join(" ")
}

fn placement_css(placement: &Placement) -> String {
    match placement {
        Placement::Auto => "auto".to_owned(),
        Placement::Line(line, None) => line.to_string(),
        Placement::Line(line, Some(name)) => format!("{line} {name}"),
        Placement::Span(count, None) => format!("span {count}"),
        Placement::Span(1, Some(name)) => format!("span {name}"),
        Placement::Span(count, Some(name)) => format!("span {count} {name}"),
        Placement::Name(name) => name.to_string(),
    }
}

pub fn css_value(grid: &Grid, name: &str) -> Option<String> {
    Some(match name {
        "grid-template-columns" => template_css(&grid.columns),
        "grid-template-rows" => template_css(&grid.rows),
        "grid-template-areas" => {
            if grid.areas.is_empty() {
                "none".to_owned()
            } else {
                grid.areas
                    .iter()
                    .map(|row| {
                        let cells: Vec<&str> = row
                            .iter()
                            .map(|cell| cell.as_deref().unwrap_or("."))
                            .collect();
                        format!("\"{}\"", cells.join(" "))
                    })
                    .collect::<Vec<String>>()
                    .join(" ")
            }
        }
        "grid-auto-columns" | "grid-auto-rows" => {
            let tracks = if name == "grid-auto-columns" {
                &grid.auto_columns
            } else {
                &grid.auto_rows
            };
            if tracks.is_empty() {
                "auto".to_owned()
            } else {
                tracks
                    .iter()
                    .copied()
                    .map(track_css)
                    .collect::<Vec<String>>()
                    .join(" ")
            }
        }
        "grid-auto-flow" => match (grid.column_flow, grid.dense) {
            (false, false) => "row",
            (true, false) => "column",
            (false, true) => "dense",
            (true, true) => "column dense",
        }
        .to_owned(),
        "grid-row-start" => placement_css(&grid.row[0]),
        "grid-row-end" => placement_css(&grid.row[1]),
        "grid-column-start" => placement_css(&grid.column[0]),
        "grid-column-end" => placement_css(&grid.column[1]),
        _ => return None,
    })
}

fn snap(px: f32) -> f32 {
    crate::device::trunc_unit(px)
}

pub fn used_tracks(info: &DetailedGridTracksInfo, grown: &[[f32; 2]]) -> String {
    if info.is_subgrid {
        let lines: Vec<Vec<String>> = (0..=info.positions.len())
            .map(|line| {
                info.names_for_line(line)
                    .iter()
                    .map(ToString::to_string)
                    .collect()
            })
            .collect();
        let mut out = "subgrid".to_owned();
        for names in lines {
            out.push_str(&format!(" [{}]", names.join(" ")));
        }
        return out;
    }
    if info.positions.is_empty() {
        return "none".to_owned();
    }
    let names: Vec<Vec<String>> = info
        .iter_line_names()
        .map(|names| names.iter().map(ToString::to_string).collect())
        .collect();
    let mut parts = Vec::new();
    let named = |index: usize| {
        names
            .get(index)
            .filter(|names| !names.is_empty())
            .map(|names| format!("[{}]", names.join(" ")))
    };
    for (index, position) in info.positions.iter().enumerate() {
        parts.extend(named(index));
        let growth: f32 = grown
            .iter()
            .filter(|&&[at, _]| position.start < at && at < position.end)
            .map(|&[_, growth]| growth)
            .sum();
        let size = snap(position.end) - snap(position.start) + growth;
        parts.push(format!("{}px", values::serialize_number(size)));
    }
    parts.extend(named(info.positions.len()));
    parts.join(" ")
}

fn min_sizing(breadth: Breadth) -> MinTrackSizingFunction {
    match breadth {
        Breadth::Length(len) if len.expr != 0 || (len.pct != 0.0 && len.px != 0.0) => {
            MinTrackSizingFunction::calc(crate::layout::calc_handle(len))
        }
        Breadth::Length(len) if len.pct != 0.0 => MinTrackSizingFunction::percent(len.pct / 100.0),
        Breadth::Length(len) => MinTrackSizingFunction::length(snap(len.px)),
        Breadth::MinContent => MinTrackSizingFunction::min_content(),
        Breadth::MaxContent => MinTrackSizingFunction::max_content(),
        Breadth::Fr(_) | Breadth::Auto => MinTrackSizingFunction::auto(),
    }
}

fn max_sizing(breadth: Breadth) -> MaxTrackSizingFunction {
    match breadth {
        Breadth::Length(len) if len.expr != 0 || (len.pct != 0.0 && len.px != 0.0) => {
            MaxTrackSizingFunction::calc(crate::layout::calc_handle(len))
        }
        Breadth::Length(len) if len.pct != 0.0 => MaxTrackSizingFunction::percent(len.pct / 100.0),
        Breadth::Length(len) => MaxTrackSizingFunction::length(snap(len.px)),
        Breadth::MinContent => MaxTrackSizingFunction::min_content(),
        Breadth::MaxContent => MaxTrackSizingFunction::max_content(),
        Breadth::Fr(fr) => MaxTrackSizingFunction::fr(fr),
        Breadth::Auto => MaxTrackSizingFunction::auto(),
    }
}

fn sizing(track: Track) -> TrackSizingFunction {
    match track {
        Track::Single(breadth) => TrackSizingFunction {
            min: min_sizing(breadth),
            max: max_sizing(breadth),
        },
        Track::MinMax(min, max) => TrackSizingFunction {
            min: min_sizing(min),
            max: max_sizing(max),
        },
        Track::FitContent(len) => taffy::style_helpers::fit_content(lp(len)),
    }
}

fn owned(names: &[Rc<str>]) -> Vec<String> {
    names.iter().map(ToString::to_string).collect()
}

fn components(template: &Template) -> (GridTemplate<String>, Vec<Vec<String>>) {
    if template.subgrid {
        return (
            GridTemplate::Subgrid(template.names.iter().map(|names| owned(names)).collect()),
            Vec::new(),
        );
    }
    let tracks: Vec<GridTemplateComponent<String>> = template
        .components
        .iter()
        .map(|component| match component {
            Component::Track(track) => GridTemplateComponent::Single(sizing(*track)),
            Component::Repeat(count, names, tracks) => {
                GridTemplateComponent::Repeat(GridTemplateRepetition {
                    count: match count {
                        Count::Number(count) => RepetitionCount::Count(*count),
                        Count::AutoFill => RepetitionCount::AutoFill,
                        Count::AutoFit => RepetitionCount::AutoFit,
                    },
                    tracks: tracks.iter().copied().map(sizing).collect(),
                    line_names: if names.iter().all(Vec::is_empty) {
                        Vec::new()
                    } else {
                        names.iter().map(|names| owned(names)).collect()
                    },
                })
            }
        })
        .collect();
    let names = if template.names.iter().all(Vec::is_empty) {
        Vec::new()
    } else {
        template.names.iter().map(|names| owned(names)).collect()
    };
    (GridTemplate::Tracks(tracks), names)
}

fn taffy_placement(placement: &Placement) -> GridPlacement<String> {
    match placement {
        Placement::Auto => GridPlacement::Auto,
        Placement::Line(line, None) => GridPlacement::Line((*line).into()),
        Placement::Line(line, Some(name)) => GridPlacement::NamedLine(name.to_string(), *line),
        Placement::Span(count, None) => GridPlacement::Span(*count),
        Placement::Span(count, Some(name)) => GridPlacement::NamedSpan(name.to_string(), *count),
        Placement::Name(name) => GridPlacement::NamedLine(name.to_string(), 0),
    }
}

pub fn apply(grid: &Grid, style: &mut Style) {
    (
        style.grid_template_columns,
        style.grid_template_column_names,
    ) = components(&grid.columns);
    (style.grid_template_rows, style.grid_template_row_names) = components(&grid.rows);
    style.grid_auto_columns = grid.auto_columns.iter().copied().map(sizing).collect();
    style.grid_auto_rows = grid.auto_rows.iter().copied().map(sizing).collect();
    style.grid_auto_flow = match (grid.column_flow, grid.dense) {
        (false, false) => GridAutoFlow::Row,
        (true, false) => GridAutoFlow::Column,
        (false, true) => GridAutoFlow::RowDense,
        (true, true) => GridAutoFlow::ColumnDense,
    };
    style.grid_row = Line {
        start: taffy_placement(&grid.row[0]),
        end: taffy_placement(&grid.row[1]),
    };
    style.grid_column = Line {
        start: taffy_placement(&grid.column[0]),
        end: taffy_placement(&grid.column[1]),
    };
    if !grid.areas.is_empty() {
        let mut seen: Vec<&str> = Vec::new();
        let mut list = Vec::new();
        for cell in grid.areas.iter().flatten().flatten() {
            if seen.contains(&&**cell) {
                continue;
            }
            seen.push(cell);
            let [top, bottom, left, right] = area_bounds(&grid.areas, cell);
            let line = |index: usize| u16::try_from(index + 1).unwrap_or(u16::MAX);
            list.push(GridTemplateArea {
                name: cell.to_string(),
                row_start: line(top),
                row_end: line(bottom),
                column_start: line(left),
                column_end: line(right),
            });
        }
        style.grid_template_areas = Some(GridTemplateAreas {
            areas: list,
            row_count: u16::try_from(grid.areas.len()).unwrap_or(u16::MAX),
            column_count: u16::try_from(grid.areas[0].len()).unwrap_or(u16::MAX),
        });
    }
}
