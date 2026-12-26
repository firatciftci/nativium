pub mod name;
mod reading;
pub mod role;
pub mod search;
mod space;
pub mod wire;

use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};

use accesskit::{
    Action, Affine, AriaCurrent, CustomAction, HasPopup, Invalid, Live, Node, NodeId as AxId,
    Orientation, Rect, Role, Toggled,
};

use crate::Core;
use crate::parts::Region;
use crate::style::{ComputedStyle, Display, Profile};
use crate::tree::{Element, HTML, Kind, NodeId, NodeVec, Pseudo, State, Tree, is_pseudo};
use name::{NameSource, Names, has_text};

pub const POPUP: NodeId = 0x8000_0000;
const PRIMED: usize = 16;
const SELF: u8 = 1;
const SUBTREE: u8 = 2;

#[derive(Clone)]
enum Exposure {
    Included,
    Ignored(Vec<NodeId>),
    Excluded,
}

#[derive(Clone, Copy, Default)]
struct Ctx {
    sectioning: bool,
    sectioning_content: bool,
    list_parent: bool,
    presentational_parent: bool,
    table: bool,
    in_select: Option<bool>,
    leaf: bool,
    fieldset_disabled: bool,
    aria_disabled: bool,
    list_depth: u32,
    dpub_section: Option<Role>,
    list_section: Option<Role>,
    label_text: bool,
    layout_table: bool,
    grid: bool,
    grid_table: bool,
    clicked: bool,
    in_svg: bool,
    unrendered: Unrendered,
}

#[derive(Clone, Copy, Default, PartialEq)]
enum Unrendered {
    #[default]
    No,
    Resource,
    Symbol,
}

#[derive(Default)]
pub struct Accessibility {
    entries: NodeVec<Option<Exposure>>,
    dirty: NodeVec<u8>,
    pending: bool,
    built: bool,
    nodes: HashMap<NodeId, Node>,
    sides: HashMap<NodeId, Side>,
    changed: HashSet<NodeId>,
    removed: HashSet<NodeId>,
    related: HashMap<NodeId, Vec<NodeId>>,
    marked: Vec<NodeId>,
    relinked: bool,
    seen: HashSet<NodeId>,
    pub(crate) geometry: bool,
    pub(crate) placed: u32,
    pub(crate) moved: Vec<(NodeId, Move)>,
    parents: HashMap<NodeId, NodeId>,
    fresh: Vec<NodeId>,
    frames: HashMap<NodeId, Option<(Rect, bool)>>,
    exact: Option<Vec<crate::Exact>>,
    scrolled: HashSet<NodeId>,
    overflowing: HashSet<NodeId>,
    surfaces: HashSet<NodeId>,
    focus: NodeId,
    sent_focus: Option<NodeId>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Move {
    Own = 1,
    Shift = 2,
    Subtree = 4,
}

pub struct Diff {
    pub full: bool,
    pub focus: NodeId,
    pub nodes: Vec<NodeId>,
    pub removed: Vec<NodeId>,
}

#[derive(Clone, Copy)]
pub struct Range {
    pub min: f64,
    pub max: f64,
    pub now: f64,
    pub step: Option<f64>,
    pub has_now: bool,
}

fn number(element: &Element, name: &str) -> Option<f64> {
    element
        .aria(name)?
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|value| value.is_finite())
}

pub fn range_of(element: &Element, role: Role) -> Option<Range> {
    let native = matches!(element.tag.as_str(), "input" | "progress" | "meter");
    if !native
        || element
            .aria("role")
            .is_some_and(|_| role::explicit(element).is_some())
    {
        if !role::is_range(role) && !(role == Role::Splitter && element.attr("tabindex").is_some())
        {
            return None;
        }
        let min = number(element, "aria-valuemin");
        let max = number(element, "aria-valuemax");
        let now = number(element, "aria-valuenow");
        let defaults = matches!(
            role,
            Role::Slider | Role::ScrollBar | Role::ProgressIndicator | Role::Splitter
        );
        let min = min.or(defaults.then_some(0.0)).unwrap_or(0.0);
        let max = max.or(defaults.then_some(100.0)).unwrap_or(0.0);
        let midpoint = matches!(role, Role::Slider | Role::ScrollBar | Role::Splitter)
            .then(|| min + (max - min) / 2.0);
        return Some(Range {
            min,
            max,
            now: now.or(midpoint).unwrap_or(0.0),
            step: None,
            has_now: now.is_some() || midpoint.is_some(),
        });
    }
    match element.tag.as_str() {
        "progress" => {
            let max = number(element, "max")
                .filter(|max| *max > 0.0)
                .unwrap_or(1.0);
            let now = number(element, "value").map(|value| value.clamp(0.0, max));
            Some(Range {
                min: 0.0,
                max,
                now: now.unwrap_or(0.0),
                step: None,
                has_now: now.is_some(),
            })
        }
        "meter" => {
            let min = number(element, "min").unwrap_or(0.0);
            let max = number(element, "max").unwrap_or(1.0).max(min);
            let now = number(element, "value").unwrap_or(0.0).clamp(min, max);
            Some(Range {
                min,
                max,
                now,
                step: None,
                has_now: true,
            })
        }
        _ => match role::input_type(element).as_str() {
            "range" => {
                let min = number(element, "min").unwrap_or(0.0);
                let max = number(element, "max").unwrap_or(100.0).max(min);
                let step = if element
                    .attr("step")
                    .is_some_and(|step| step.trim().eq_ignore_ascii_case("any"))
                {
                    None
                } else {
                    Some(
                        number(element, "step")
                            .filter(|step| *step > 0.0)
                            .unwrap_or(1.0),
                    )
                };
                let mut now = number(element, "value")
                    .unwrap_or(if max < min {
                        min
                    } else {
                        min + (max - min) / 2.0
                    })
                    .clamp(min, max);
                if let Some(step) = step {
                    now = min + ((now - min) / step).round() * step;
                    if now > max {
                        now -= step;
                    }
                    now = now.max(min);
                }
                Some(Range {
                    min,
                    max,
                    now,
                    step,
                    has_now: true,
                })
            }
            "number" => {
                let now = number(element, "value");
                Some(Range {
                    min: number(element, "min").unwrap_or(0.0),
                    max: number(element, "max").unwrap_or(0.0),
                    now: now.unwrap_or(0.0),
                    step: number(element, "step").filter(|step| *step > 0.0),
                    has_now: now.is_some(),
                })
            }
            _ => None,
        },
    }
}

fn is_true(element: &Element, name: &str) -> bool {
    element
        .aria(name)
        .is_some_and(|value| value.trim().eq_ignore_ascii_case("true"))
}

fn tristate(element: &Element, name: &str) -> Option<Toggled> {
    let value = element.aria(name)?.trim().to_ascii_lowercase();
    match value.as_str() {
        "true" => Some(Toggled::True),
        "mixed" => Some(Toggled::Mixed),
        "false" => Some(Toggled::False),
        _ => None,
    }
}

fn tabindex(element: &Element) -> Option<i32> {
    let value = element.attr("tabindex")?.trim();
    let digits = value.strip_prefix(['+', '-']).unwrap_or(value);
    if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value
        .parse::<i64>()
        .ok()
        .map(|value| value.clamp(-1, i32::MAX.into()) as i32)
}

const GLOBAL_ARIA: [&str; 11] = [
    "aria-label",
    "aria-labelledby",
    "aria-describedby",
    "aria-description",
    "aria-live",
    "aria-atomic",
    "aria-busy",
    "aria-controls",
    "aria-owns",
    "aria-keyshortcuts",
    "aria-roledescription",
];

fn has_global_aria(element: &Element) -> bool {
    GLOBAL_ARIA.iter().any(|name| element.aria(name).is_some())
}

fn is_form_control(tag: &str) -> bool {
    matches!(
        tag,
        "button" | "input" | "select" | "textarea" | "option" | "optgroup" | "fieldset"
    )
}

pub const RELEVANT_ADDITIONS: u8 = 1;
pub const RELEVANT_REMOVALS: u8 = 2;
pub const RELEVANT_TEXT: u8 = 4;
pub const RELEVANT_ALL: u8 = 8;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Side {
    pub relevant: u8,
    pub source: NameSource,
    pub aria_role: bool,
    pub title_description: bool,
    pub inline: bool,
    pub stitch_break: bool,
    pub list_item: bool,
    pub editable: bool,
    pub default_action: bool,
    pub gauge: Option<Region>,
    pub block: NodeId,
}

fn breaks_stitching(element: &Element) -> bool {
    let tag = element.tag.as_str();
    matches!(tag, "td" | "th" | "label" | "ins" | "del")
        || matches!(tag, "a" | "area") && element.attr("href").is_some()
        || element
            .aria("role")
            .and_then(|roles| roles.split_ascii_whitespace().next())
            .is_some_and(|token| {
                matches!(
                    token.to_ascii_lowercase().as_str(),
                    "gridcell"
                        | "cell"
                        | "columnheader"
                        | "rowheader"
                        | "suggestion"
                        | "insertion"
                        | "deletion"
                )
            })
}

fn relevant(element: &Element) -> u8 {
    let mut bits = 0;
    for token in element
        .aria("aria-relevant")
        .unwrap_or_default()
        .split_ascii_whitespace()
    {
        bits |= match token.to_ascii_lowercase().as_str() {
            "additions" => RELEVANT_ADDITIONS,
            "removals" => RELEVANT_REMOVALS,
            "text" => RELEVANT_TEXT,
            "all" => RELEVANT_ALL,
            _ => 0,
        };
    }
    if bits == 0 {
        RELEVANT_ADDITIONS | RELEVANT_TEXT
    } else {
        bits
    }
}

fn natively_disabled(tree: &Tree, id: NodeId, element: &Element, ctx: &Ctx) -> bool {
    let tag = element.tag.as_str();
    if is_pseudo(id) && tag.starts_with("::scroll-button(") {
        return element.state.has(State::DISABLED);
    }
    if !is_form_control(tag) || matches!(tag, "fieldset" | "optgroup") {
        return false;
    }
    if element.attr("disabled").is_some() || ctx.fieldset_disabled && tag != "option" {
        return true;
    }
    tag == "option"
        && std::iter::successors(tree.node(id).parent, |&parent| tree.node(parent).parent)
            .take(2)
            .filter_map(|parent| tree.element(parent))
            .any(|parent| {
                matches!(parent.tag.as_str(), "optgroup" | "select")
                    && parent.attr("disabled").is_some()
            })
}

fn in_closed_details(tree: &Tree, id: NodeId) -> bool {
    tree.node(id)
        .parent
        .and_then(|parent| tree.element(parent))
        .is_some_and(|parent| parent.tag == "details" && parent.attr("open").is_none())
        && !is_first_summary(tree, id)
}

fn is_first_summary(tree: &Tree, id: NodeId) -> bool {
    let Some(parent) = tree.node(id).parent else {
        return false;
    };
    tree.element(parent)
        .is_some_and(|parent| parent.tag == "details")
        && tree.element_children(parent).find(|&child| {
            tree.element(child)
                .is_some_and(|child| child.tag == "summary")
        }) == Some(id)
}

const SVG_HIDDEN: [&str; 9] = [
    "title",
    "desc",
    "style",
    "script",
    "metadata",
    "linearGradient",
    "radialGradient",
    "filter",
    "stop",
];

const SVG_UNRENDERED: [&str; 6] = ["defs", "clipPath", "mask", "pattern", "marker", "symbol"];

fn svg_text(tree: &Tree, id: NodeId) -> String {
    let mut ancestor = tree.node(id).parent;
    let root = loop {
        let Some(parent) = ancestor else {
            return String::new();
        };
        match tree.element(parent) {
            Some(element) if element.svg && element.tag == "text" => break parent,
            Some(element)
                if element.svg && matches!(element.tag.as_str(), "tspan" | "textPath" | "a") =>
            {
                ancestor = tree.node(parent).parent;
            }
            _ => return String::new(),
        }
    };
    let mut pieces: Vec<(NodeId, String)> = Vec::new();
    let mut space = true;
    collapse_svg_text(tree, root, &mut space, &mut pieces);
    if let Some((_, last)) = pieces.iter_mut().rev().find(|(_, text)| !text.is_empty())
        && last.ends_with(' ')
    {
        last.pop();
    }
    pieces
        .into_iter()
        .find(|(node, _)| *node == id)
        .map(|(_, text)| text)
        .unwrap_or_default()
}

fn collapse_svg_text(
    tree: &Tree,
    id: NodeId,
    space: &mut bool,
    pieces: &mut Vec<(NodeId, String)>,
) {
    for child in tree.children(id) {
        match &tree.node(child).kind {
            Kind::Text(text) => {
                let mut out = String::new();
                for ch in text.chars() {
                    let ch = if ch.is_whitespace() { ' ' } else { ch };
                    if ch == ' ' && *space {
                        continue;
                    }
                    *space = ch == ' ';
                    out.push(ch);
                }
                pieces.push((child, out));
            }
            Kind::Element(element)
                if element.svg && matches!(element.tag.as_str(), "tspan" | "textPath" | "a") =>
            {
                collapse_svg_text(tree, child, space, pieces);
            }
            _ => {}
        }
    }
}

fn svg_hidden(element: &Element) -> bool {
    element.svg && SVG_HIDDEN.contains(&element.tag.as_str())
}

fn svg_unrendered(element: &Element) -> bool {
    element.svg && SVG_UNRENDERED.contains(&element.tag.as_str())
}

fn svg_holds_text(tree: &Tree, id: NodeId) -> bool {
    tree.element_children(id).any(|child| {
        tree.element(child).is_some_and(|element| {
            !svg_hidden(element)
                && if element.tag == "text" {
                    has_text(Some(&name::text_content(tree, child)))
                } else {
                    svg_holds_text(tree, child)
                }
        })
    })
}

fn svg_link(element: &Element) -> bool {
    element.svg
        && element.tag == "a"
        && (element.attr("href").is_some() || element.attr("xlink:href").is_some())
}

fn svg_titled(tree: &Tree, id: NodeId, element: &Element) -> bool {
    has_text(element.aria("aria-label"))
        || tree.element_children(id).any(|child| {
            tree.element(child)
                .is_some_and(|child| child.tag == "title")
                && has_text(Some(&name::text_content(tree, child)))
        })
}

fn svg_implicit(tree: &Tree, id: NodeId, element: &Element) -> Option<Role> {
    if svg_link(element) {
        return Some(Role::Link);
    }
    if element.tag == "text" && has_text(Some(&name::text_content(tree, id))) {
        return Some(Role::GenericContainer);
    }
    let is_shape = matches!(
        element.tag.as_str(),
        "circle" | "ellipse" | "line" | "path" | "polygon" | "polyline" | "rect" | "use"
    );
    if is_shape && element.state.has(State::CLICK_LISTENER) {
        return Some(Role::GraphicsSymbol);
    }
    if !svg_titled(tree, id, element) {
        return None;
    }
    match element.tag.as_str() {
        "g" => Some(Role::Group),
        "image" => Some(Role::Image),
        _ if is_shape => Some(Role::GraphicsSymbol),
        _ => None,
    }
}

fn svg_exposes_children(tree: &Tree, id: NodeId) -> bool {
    tree.element_children(id).any(|child| {
        let Some(element) = tree.element(child) else {
            return false;
        };
        if svg_hidden(element) {
            return false;
        }
        if svg_unrendered(element) {
            return svg_holds_text(tree, child);
        }
        element.tag == "foreignObject" && tree.children(child).next().is_some()
            || matches!(role::explicit(element), Some(role::Explicit::Role(_)))
            || svg_implicit(tree, child, element).is_some()
            || svg_exposes_children(tree, child)
    })
}

fn natively_focusable(tree: &Tree, id: NodeId, element: &Element) -> bool {
    match element.tag.as_str() {
        "a" if element.svg => svg_link(element),
        "a" | "area" => element.attr("href").is_some() && !in_editable(tree, id),
        "button" | "select" | "textarea" | "iframe" => true,
        "input" => role::input_type(element) != "hidden",
        "summary" => is_first_summary(tree, id),
        tag if is_pseudo(id) && (is_marker_tag(tag) || tag.starts_with("::scroll-button(")) => true,
        _ => element
            .attr("contenteditable")
            .is_some_and(|value| !value.eq_ignore_ascii_case("false")),
    }
}

fn clicks(element: &Element, disabled: bool, ctx: &Ctx) -> bool {
    !(disabled || ctx.aria_disabled || is_true(element, "aria-disabled"))
        && (element.state.has(State::CLICK_LISTENER)
            || is_editable(element)
            || natively_clickable(element))
}

fn natively_clickable(element: &Element) -> bool {
    match element.tag.as_str() {
        "a" => element.attr("href").is_some() || element.state.has(State::CLICK_LISTENER),
        "area" => element.attr("href").is_some(),
        "button" | "summary" | "select" | "option" | "textarea" => true,
        "input" => !matches!(role::input_type(element).as_str(), "hidden" | "range"),
        _ => false,
    }
}

fn has_default_action(role: Role, element: &Element, disabled: bool, ctx: &Ctx) -> bool {
    let own = clicks(element, disabled, ctx);
    (own || ctx.clicked)
        && (own
            || role::is_text_field(role)
            || role::supports_checked(role)
            || matches!(
                role,
                Role::Button
                    | Role::DefaultButton
                    | Role::DisclosureTriangle
                    | Role::ListBoxOption
                    | Role::MenuItem
                    | Role::MenuItemRadio
                    | Role::MenuListOption
                    | Role::Link
                    | Role::ComboBox
            ))
}

fn in_editable(tree: &Tree, id: NodeId) -> bool {
    let mut current = Some(id);
    while let Some(node) = current {
        if let Some(value) = tree
            .element(node)
            .and_then(|element| element.attr("contenteditable"))
        {
            return !value.eq_ignore_ascii_case("false");
        }
        current = tree.node(node).parent;
    }
    false
}

fn is_editable(element: &Element) -> bool {
    element
        .attr("contenteditable")
        .is_some_and(|value| !value.eq_ignore_ascii_case("false"))
}

fn is_editable_root(tree: &Tree, id: NodeId) -> bool {
    tree.element(id).is_some_and(is_editable)
        && !tree
            .node(id)
            .parent
            .and_then(|parent| tree.element(parent))
            .is_some_and(is_editable)
}

fn redundant_label(names: &Names, label: NodeId) -> bool {
    let tree = names.tree;
    let Some(control) = names.control_of(label) else {
        return false;
    };
    let Some(input) = tree
        .element(control)
        .filter(|element| element.tag == "input")
    else {
        return false;
    };
    if !matches!(role::input_type(input).as_str(), "checkbox" | "radio")
        || names
            .core
            .style(control)
            .is_none_or(|style| !style.shown() || style.display == Display::None)
        || input
            .aria("aria-labelledby")
            .is_some_and(|value| has_text(Some(value)))
        || has_text(input.aria("aria-label"))
    {
        return false;
    }
    let mut elements = tree.element_children(label);
    match elements.next() {
        None => true,
        Some(first) => first == control && elements.next().is_none(),
    }
}

fn tree_depth(tree: &Tree, id: NodeId) -> usize {
    let mut depth = 1;
    let mut current = tree.node(id).parent;
    for _ in 0..4096 {
        let Some(node) = current else {
            break;
        };
        match tree.element(node).and_then(role::explicit) {
            Some(role::Explicit::Role(Role::Tree | Role::TreeGrid)) => break,
            Some(role::Explicit::Role(Role::Group)) => depth += 1,
            _ => {}
        }
        current = tree.node(node).parent;
    }
    depth
}

fn is_data_table(core: &Core, id: NodeId, element: &Element) -> bool {
    let tree = core.tree();
    if element.aria("role").is_some()
        || is_editable(element)
        || has_text(element.attr("summary"))
        || has_text(element.attr("rules"))
    {
        return true;
    }
    let tag_of = |id: NodeId| tree.element(id).map_or("", |element| element.tag.as_str());
    let mut rows = Vec::new();
    for child in tree.element_children(id) {
        match tag_of(child) {
            "thead" | "tfoot" | "caption" | "colgroup" | "col" => return true,
            "tbody" => rows.extend(
                tree.element_children(child)
                    .filter(|&row| tag_of(row) == "tr"),
            ),
            "tr" => rows.push(child),
            _ => {}
        }
    }
    if rows.len() >= 20 {
        return true;
    }
    let cells = |row: NodeId| {
        tree.element_children(row)
            .filter(move |&cell| matches!(tag_of(cell), "td" | "th"))
    };
    match rows.as_slice() {
        [] => return false,
        [row] if cells(*row).count() == 1 => return false,
        _ => {}
    }
    let table = core.style(id);
    let table_color = table.map(|style| style.background_color.resolve(style.color));
    let spaced = table.is_some_and(|style| style.border_spacing.iter().all(|&gap| gap > 0.0));
    let mut valid = 0;
    let mut bordered = 0;
    let mut colored = 0;
    let mut sides = [0; 4];
    let mut stripes = Vec::new();
    for (index, &row) in rows.iter().enumerate() {
        for cell in cells(row) {
            let element = tree.element(cell).expect("cell");
            if element.tag == "th"
                || ["headers", "abbr", "axis", "scope"]
                    .iter()
                    .any(|attr| has_text(element.attr(attr)))
            {
                return true;
            }
            let (Some(style), Some(frame)) = (core.style(cell), core.layout_frame(cell)) else {
                continue;
            };
            if frame.width < 1.0 || frame.height < 1.0 {
                continue;
            }
            valid += 1;
            let width: [f32; 4] = std::array::from_fn(|side| {
                if matches!(
                    style.border_style[side],
                    crate::style::BorderStyle::None | crate::style::BorderStyle::Hidden
                ) {
                    0.0
                } else {
                    style.border_width[side]
                }
            });
            if width[0] > 0.0 && width[2] > 0.0 || width[1] > 0.0 && width[3] > 0.0 {
                bordered += 1;
            }
            for (side, count) in sides.iter_mut().enumerate() {
                if width[side] > 0.0 {
                    *count += 1;
                }
            }
            let color = style.background_color.resolve(style.color);
            if spaced && Some(color) != table_color && color.a > 0.0 {
                colored += 1;
            }
            if bordered >= 10 || colored >= 10 {
                return true;
            }
            if index < 5 && index == stripes.len() {
                stripes.push(
                    core.style(row)
                        .map(|style| style.background_color.resolve(style.color)),
                );
            }
        }
    }
    if valid <= 1 {
        return false;
    }
    let needed = valid / 2;
    if bordered >= needed || sides.iter().any(|&count| count >= needed) || colored >= needed {
        return true;
    }
    stripes.len() > 2
        && stripes
            .iter()
            .enumerate()
            .skip(1)
            .all(|(index, &color)| (color == stripes[0]) == (index % 2 == 0))
}

fn scroll_container(style: Option<&ComputedStyle>) -> bool {
    use taffy::style::Overflow;
    style.is_some_and(|style| {
        !matches!(style.overflow_x, Overflow::Visible | Overflow::Clip)
            || !matches!(style.overflow_y, Overflow::Visible | Overflow::Clip)
    })
}

fn contains(tree: &Tree, ancestor: NodeId, id: NodeId) -> bool {
    let mut current = tree.node(id).parent;
    while let Some(node) = current {
        if node == ancestor {
            return true;
        }
        current = tree.node(node).parent;
    }
    false
}

fn overflows(core: &Core, id: NodeId) -> bool {
    core.render_node(id).is_some_and(|node| {
        let [width, height] = core.client_size(node);
        node.id == id && (node.content[0] > width + 0.5 || node.content[1] > height + 0.5)
    })
}

fn positioned(style: Option<&ComputedStyle>) -> bool {
    style.is_some_and(|style| style.position != crate::style::Position::Static)
}

fn inline_content(core: &Core, id: NodeId) -> bool {
    if !core.style(id).is_some_and(|style| {
        matches!(
            style.display,
            Display::Block
                | Display::InlineBlock
                | Display::WebkitBox
                | Display::WebkitInlineBox
                | Display::TableCell
                | Display::TableCaption
        ) && !style.multicol.is_container()
            && !style.skipped
    }) {
        return false;
    }
    inline_children(core, id) == Some(true)
}

fn stitch_block(core: &Core, id: NodeId) -> NodeId {
    let tree = core.tree();
    let mut current = tree.flat_parent(id);
    while let Some(parent) = current {
        match core.style(parent).map(|style| style.display) {
            Some(Display::Inline | Display::Contents) => current = tree.flat_parent(parent),
            _ if inline_children(core, parent) == Some(true) => return parent,
            _ => return 0,
        }
    }
    0
}

fn inline_children(core: &Core, id: NodeId) -> Option<bool> {
    let tree = core.tree();
    let mut found = false;
    for child in core.layout.scroll.ax_children(tree, id) {
        match &tree.node(child).kind {
            Kind::Text(text) => {
                found |= space::has_layout(core, child) || is_pseudo(child) && !text.is_empty();
            }
            Kind::Element(_) => {
                let Some(style) = core.style(child) else {
                    continue;
                };
                if style.display == Display::None || tree.is_out_of_context(child) {
                    continue;
                }
                if matches!(
                    style.position,
                    crate::style::Position::Absolute | crate::style::Position::Fixed
                ) || style.float != crate::style::Float::None
                {
                    found = true;
                    continue;
                }
                if style.display == Display::Contents {
                    found |= inline_children(core, child)?;
                    continue;
                }
                if !style.display.is_inline_level() {
                    return None;
                }
                found = true;
            }
            _ => {}
        }
    }
    Some(found)
}

fn css_table_part(core: &Core, id: NodeId) -> bool {
    let display = |id: NodeId| core.style(id).map(|style| style.display);
    let parent = |id: NodeId| core.tree().node(id).parent;
    let in_table = |id: NodeId| {
        parent(id).is_some_and(|up| {
            matches!(display(up), Some(Display::Table | Display::InlineTable))
                || matches!(
                    display(up),
                    Some(
                        Display::TableRowGroup
                            | Display::TableHeaderGroup
                            | Display::TableFooterGroup
                    )
                ) && parent(up).is_some_and(|table| {
                    matches!(display(table), Some(Display::Table | Display::InlineTable))
                })
        })
    };
    match display(id) {
        Some(Display::TableRow) => in_table(id),
        Some(Display::TableCell) => parent(id).is_some_and(|row| {
            display(row) == Some(Display::TableRow)
                && in_table(row)
                && !core.tree().element(row).is_some_and(|element| {
                    matches!(
                        role::explicit(element),
                        Some(role::Explicit::Presentational)
                    )
                })
        }),
        _ => false,
    }
}

fn shown(style: Option<&ComputedStyle>) -> bool {
    style.is_some_and(|style| style.display != Display::None && style.shown())
}

pub(crate) enum Generated {
    Plain,
    Alt(String),
    Hidden,
    Unnamed,
}

pub(crate) fn generated(core: &Core, tree: &Tree, id: NodeId) -> Generated {
    if !is_pseudo(id) {
        return Generated::Plain;
    }
    let Some(parent) = tree.node(id).parent else {
        return Generated::Plain;
    };
    let Some(style) = core.style(parent) else {
        return Generated::Plain;
    };
    let crate::generated::Content::Items(_, alt) = &style.generated.content else {
        return Generated::Plain;
    };
    let index = tree.children(parent).position(|child| child == id);
    if let Some(alt) = alt {
        if index != Some(0) {
            return Generated::Hidden;
        }
        let mut text = String::new();
        for item in alt {
            if let crate::generated::Item::Text(part) = item {
                text.push_str(part);
            }
        }
        return Generated::Alt(text);
    }
    let runs = crate::pseudo::runs(style);
    match index.and_then(|index| runs.get(index)) {
        Some(crate::pseudo::Run::Counter) => Generated::Unnamed,
        _ => Generated::Plain,
    }
}

fn editable_text(core: &Core, root: NodeId) -> String {
    let mut parts = Vec::new();
    inner_text(core, root, &mut parts);
    let mut out = String::new();
    let mut pending = 0;
    let mut marker = String::new();
    for (text, breaks) in parts {
        if text.is_empty() {
            pending = pending.max(breaks);
        } else if breaks == MARKER {
            marker.push_str(&text);
        } else {
            if !out.is_empty() {
                out.push_str(&"\n".repeat(pending));
            }
            pending = 0;
            out.push_str(&std::mem::take(&mut marker));
            out.push_str(&text);
        }
    }
    out
}

const MARKER: usize = usize::MAX;

fn inner_text(core: &Core, id: NodeId, out: &mut Vec<(String, usize)>) {
    let tree = core.tree();
    for child in tree.children(id) {
        match &tree.node(child).kind {
            Kind::Text(_) => out.push((rendered_text(core, child), 0)),
            Kind::Element(element) => {
                let Some(display) = core.style(child).map(|style| style.display) else {
                    continue;
                };
                if display == Display::None {
                    continue;
                }
                if element.tag == "br" {
                    out.push(("\n".to_owned(), 0));
                    continue;
                }
                if element.tag == "::marker" {
                    let mut marker = Vec::new();
                    inner_text(core, child, &mut marker);
                    let text: String = marker.into_iter().map(|(text, _)| text).collect();
                    out.push((text, MARKER));
                    continue;
                }
                let breaks = match display {
                    _ if element.tag == "p" => 2,
                    Display::Contents => 0,
                    _ if display.is_inline_level() => 0,
                    _ => 1,
                };
                out.push((String::new(), breaks));
                inner_text(core, child, out);
                out.push((String::new(), breaks));
            }
            _ => {}
        }
    }
}

pub fn rendered_text(core: &Core, id: NodeId) -> String {
    if space::is_blank_text(core, id) {
        if !space::blank_is_relevant(core, id) {
            return String::new();
        }
        if !space::preserves_spaces(core, id) {
            return " ".to_owned();
        }
    }
    space::collapsed_text(core, id)
}

struct Placement {
    bounds: Option<Rect>,
    transform: Option<Affine>,
    scroll: Option<[f64; 6]>,
}

fn frame_of(core: &Core, id: NodeId, exact: Option<&[crate::Exact]>) -> Option<(Rect, bool)> {
    if id == HTML {
        let env = core.env();
        return Some((
            Rect::new(0.0, 0.0, f64::from(env.width), f64::from(env.height)),
            true,
        ));
    }
    core.exact_frame(id, exact)
        .map(|([x0, y0, x1, y1], rigid)| (Rect::new(x0, y0, x1, y1), rigid))
        .or_else(|| {
            core.svg_child_frame(id).map(|frame| {
                let (x, y) = (f64::from(frame.x), f64::from(frame.y));
                let rect = Rect::new(
                    x,
                    y,
                    x + f64::from(frame.width),
                    y + f64::from(frame.height),
                );
                (rect, false)
            })
        })
}

fn scroll_of(core: &Core, id: NodeId) -> Option<[f64; 6]> {
    let node = core.render_node(id)?;
    if core.scroll_axes(node) == 0 {
        return None;
    }
    let (x, y) = core.scroll_offset(id);
    let [min_x, min_y, max_x, max_y] = core.scroll_range(node);
    Some([x, y, min_x, min_y, max_x, max_y].map(f64::from))
}

fn stored(node: &Node) -> Placement {
    Placement {
        bounds: node.bounds(),
        transform: node.transform().copied(),
        scroll: node.scroll_x().map(|x| {
            [
                x,
                node.scroll_y().unwrap_or(0.0),
                node.scroll_x_min().unwrap_or(0.0),
                node.scroll_y_min().unwrap_or(0.0),
                node.scroll_x_max().unwrap_or(0.0),
                node.scroll_y_max().unwrap_or(0.0),
            ]
        }),
    }
}

fn offset_of(placement: &Placement) -> [f64; 2] {
    let [x, y] = placement.transform.map_or([0.0, 0.0], |transform| {
        let coefficients = transform.as_coeffs();
        [coefficients[4], coefficients[5]]
    });
    let [sx, sy] = placement.scroll.map_or([0.0, 0.0], |[x, y, ..]| [x, y]);
    [x + sx, y + sy]
}

fn place(node: &mut Node, placement: &Placement) {
    match placement.bounds {
        Some(bounds) => node.set_bounds(bounds),
        None => node.clear_bounds(),
    }
    match placement.transform {
        Some(transform) => node.set_transform(transform),
        None => node.clear_transform(),
    }
    for action in [
        Action::ScrollUp,
        Action::ScrollDown,
        Action::ScrollLeft,
        Action::ScrollRight,
    ] {
        node.remove_action(action);
    }
    match placement.scroll {
        Some([x, y, min_x, min_y, max_x, max_y]) => {
            node.set_scroll_x(x);
            node.set_scroll_y(y);
            node.set_scroll_x_min(min_x);
            node.set_scroll_y_min(min_y);
            node.set_scroll_x_max(max_x);
            node.set_scroll_y_max(max_y);
            node.set_clips_children();
            for (action, possible) in [
                (Action::ScrollUp, y > min_y),
                (Action::ScrollDown, y < max_y),
                (Action::ScrollLeft, x > min_x),
                (Action::ScrollRight, x < max_x),
            ] {
                if possible {
                    node.add_action(action);
                }
            }
        }
        None => {
            node.clear_scroll_x();
            node.clear_scroll_y();
            node.clear_scroll_x_min();
            node.clear_scroll_y_min();
            node.clear_scroll_x_max();
            node.clear_scroll_y_max();
            node.clear_clips_children();
        }
    }
}

fn placed(node: &Node, placement: &Placement) -> bool {
    node.bounds() == placement.bounds
        && node.transform().copied() == placement.transform
        && match placement.scroll {
            Some([x, y, min_x, min_y, max_x, max_y]) => {
                node.scroll_x() == Some(x)
                    && node.scroll_y() == Some(y)
                    && node.scroll_x_min() == Some(min_x)
                    && node.scroll_y_min() == Some(min_y)
                    && node.scroll_x_max() == Some(max_x)
                    && node.scroll_y_max() == Some(max_y)
            }
            None => node.scroll_x().is_none(),
        }
}

impl Accessibility {
    pub fn mark(&mut self, tree: &Tree, id: NodeId, subtree: bool) {
        if tree.get(id).is_none() {
            return;
        }
        self.dirty.ensure(tree, 0);
        self.pending = true;
        self.marked.push(id);
        self.dirty[id] |= if subtree { SUBTREE | SELF } else { SELF };
        let mut current = tree.node(id).parent;
        while let Some(parent) = current {
            let flags = &mut self.dirty[parent];
            if *flags & SELF != 0 {
                break;
            }
            *flags |= SELF;
            current = tree.node(parent).parent;
        }
    }

    pub fn siblings_changed(&mut self, tree: &Tree, parent: NodeId) {
        if tree.get(parent).is_none() || tree.element_children(parent).nth(2).is_some() {
            return;
        }
        let children: Vec<NodeId> = tree.element_children(parent).collect();
        for child in children {
            self.mark(tree, child, false);
        }
    }

    pub fn relink(&mut self) {
        self.relinked = true;
    }

    pub fn inserted(&mut self, tree: &Tree, id: NodeId) {
        if !self.relinked {
            self.relinked = links(tree, id);
        }
    }

    fn mark_related(&mut self, tree: &Tree) {
        let marked = std::mem::take(&mut self.marked);
        if self.related.is_empty() || marked.is_empty() && !self.relinked {
            return;
        }
        let related: Vec<NodeId> = if std::mem::take(&mut self.relinked) {
            self.related.keys().copied().collect()
        } else {
            let mut affected = HashSet::default();
            for id in marked {
                let mut current = Some(id);
                while let Some(node) = current
                    && tree.get(node).is_some()
                    && affected.insert(node)
                {
                    current = tree.node(node).parent;
                }
            }
            self.related
                .iter()
                .filter(|(_, targets)| targets.iter().any(|target| affected.contains(target)))
                .map(|(&id, _)| id)
                .collect()
        };
        for id in related {
            if tree.get(id).is_some() {
                self.mark(tree, id, false);
            } else {
                self.related.remove(&id);
            }
        }
        self.marked.clear();
    }

    pub(crate) fn move_limit(&self) -> Option<usize> {
        (self.built && !self.geometry).then_some(self.nodes.len())
    }

    pub(crate) fn overflow_changed(&self, core: &Core, id: NodeId) -> bool {
        self.built
            && id != HTML
            && scroll_container(core.style(id))
            && self.overflowing.contains(&id) != overflows(core, id)
    }

    pub fn scrolled(&mut self, id: NodeId) {
        self.scrolled.insert(id);
    }

    pub fn invalidate(&mut self) {
        self.built = false;
    }

    pub fn detach(&mut self, tree: &Tree, id: NodeId) {
        self.purge(tree, id, true);
    }

    fn purge(&mut self, tree: &Tree, id: NodeId, inclusive: bool) {
        let mut stack: Vec<NodeId> = if inclusive {
            vec![id]
        } else {
            tree.children(id).collect()
        };
        while let Some(current) = stack.pop() {
            if let Some(entry) = self.entries.get_mut(current) {
                *entry = None;
            }
            if inclusive {
                self.related.remove(&current);
                self.relinked |= tree
                    .element(current)
                    .is_some_and(|element| element.id.is_some() || element.tag == "label");
            }
            self.drop_node(current);
            stack.extend(tree.children(current));
        }
    }

    fn drop_node(&mut self, id: NodeId) {
        self.overflowing.remove(&id);
        self.sides.remove(&id);
        for key in [id, id | POPUP] {
            self.parents.remove(&key);
            if self.nodes.remove(&key).is_some() {
                self.removed.insert(key);
            }
        }
    }

    fn put(&mut self, id: NodeId, node: Node) {
        self.placed += 1;
        self.seen.insert(id);
        self.fresh.push(id);
        if self.nodes.get(&id) != Some(&node) {
            self.nodes.insert(id, node);
            self.changed.insert(id);
        }
    }

    pub fn node(&self, id: NodeId) -> Option<&Node> {
        self.nodes.get(&id)
    }

    pub fn side(&self, id: NodeId) -> Side {
        self.sides.get(&id).copied().unwrap_or_default()
    }

    fn set_side(&mut self, id: NodeId, side: Side) {
        let previous = if side == Side::default() {
            self.sides.remove(&id)
        } else {
            self.sides.insert(id, side)
        };
        if previous.unwrap_or_default() != side {
            self.changed.insert(id);
        }
    }

    pub fn len(&self) -> usize {
        self.nodes.len()
    }

    pub fn is_empty(&self) -> bool {
        self.nodes.is_empty()
    }

    pub fn focus(&self) -> NodeId {
        self.focus
    }

    pub fn is_surface(&self, id: NodeId) -> bool {
        self.surfaces.contains(&id)
    }

    pub fn order(&self) -> Vec<NodeId> {
        let mut out = Vec::with_capacity(self.nodes.len());
        let mut stack = vec![HTML];
        while let Some(id) = stack.pop() {
            let Some(node) = self.nodes.get(&id) else {
                continue;
            };
            out.push(id);
            stack.extend(node.children().iter().rev().map(|child| child.0 as NodeId));
        }
        out
    }

    pub fn take_changes(&mut self) -> Diff {
        let full = self.sent_focus.is_none();
        let mut nodes: Vec<NodeId> = self
            .changed
            .drain()
            .filter(|id| self.nodes.contains_key(id))
            .collect();
        nodes.sort_unstable();
        let mut removed: Vec<NodeId> = self
            .removed
            .drain()
            .filter(|id| !self.nodes.contains_key(id))
            .collect();
        removed.sort_unstable();
        self.sent_focus = Some(self.focus);
        Diff {
            full,
            focus: self.focus,
            nodes,
            removed,
        }
    }

    pub fn refresh(&mut self, core: &Core) {
        let tree = core.tree();
        let full = !self.built;
        self.frames.clear();
        self.exact = None;
        if full {
            self.entries.clear();
            self.seen.clear();
            self.related.clear();
            self.parents.clear();
        }
        let surfaces: HashSet<NodeId> = core.surface_roots().into_iter().collect();
        let moved: Vec<NodeId> = surfaces
            .symmetric_difference(&self.surfaces)
            .copied()
            .collect();
        self.surfaces = surfaces;
        for &id in &moved {
            self.mark(tree, id, false);
        }
        if full || self.pending {
            self.dirty.ensure(tree, 0);
            if full {
                self.marked.clear();
                self.relinked = false;
            } else {
                self.mark_related(tree);
            }
            self.entries.ensure(tree, None);
            let names = Names::new(core);
            let mut out = Vec::new();
            self.visit(&names, HTML, &Ctx::default(), full, &mut out);
            self.pending = false;
        }
        if full {
            let stale: Vec<NodeId> = self
                .nodes
                .keys()
                .copied()
                .filter(|id| !self.seen.contains(id))
                .collect();
            for id in stale {
                self.drop_node(id);
            }
            self.built = true;
        }
        for &id in &moved {
            if self.nodes.contains_key(&id) {
                self.changed.insert(id);
            }
        }
        self.seen.clear();
        let fresh = std::mem::take(&mut self.fresh);
        let mut relinked = Vec::new();
        for &id in &fresh {
            let Some(node) = self.nodes.get(&id) else {
                continue;
            };
            for child in node.children() {
                let child = child.0 as NodeId;
                if self.parents.insert(child, id) != Some(id) {
                    relinked.push(child);
                }
            }
        }
        if full || self.geometry || !moved.is_empty() {
            self.geometry = false;
            self.scrolled.clear();
            self.moved.clear();
            self.exact = Some(core.exact_offsets());
            self.place_all(core);
        } else {
            if (fresh.len() + self.moved.len() + self.scrolled.len()) * PRIMED > self.nodes.len() {
                self.exact = Some(core.exact_offsets());
            }
            for id in fresh.into_iter().rev() {
                if self.replace(core, id) == Some(true) {
                    self.cascade(core, id);
                }
            }
            for id in relinked {
                self.replace(core, id);
                if self.frame(core, id).is_none() {
                    self.cascade(core, id);
                }
            }
            for id in std::mem::take(&mut self.scrolled) {
                self.replace(core, id);
            }
            self.settle(core);
        }
        let focus = core
            .focused
            .last()
            .copied()
            .filter(|id| self.nodes.contains_key(id))
            .unwrap_or(HTML);
        self.focus = focus;
    }

    fn settle(&mut self, core: &Core) {
        let tree = core.tree();
        let mut stack = std::mem::take(&mut self.moved);
        if !stack.is_empty() {
            let away = core.layout.away_from_parent();
            stack.extend(away.map(|id| (id, Move::Shift)));
        }
        let mut visited: HashMap<NodeId, u8> = HashMap::default();
        while let Some((id, kind)) = stack.pop() {
            if tree.get(id).is_none() {
                continue;
            }
            let seen = visited.entry(id).or_default();
            if *seen & (kind as u8 | Move::Subtree as u8) != 0 {
                continue;
            }
            *seen |= kind as u8;
            let found = self.replace(core, id);
            match kind {
                Move::Own => {
                    if found == Some(true) {
                        self.cascade(core, id);
                    }
                }
                Move::Shift => match self.frame(core, id).filter(|_| found.is_some()) {
                    None => stack.extend(tree.children(id).map(|child| (child, Move::Shift))),
                    Some((_, false)) => {
                        stack.extend(tree.children(id).map(|child| (child, Move::Subtree)));
                    }
                    Some(_) => {}
                },
                Move::Subtree => {
                    stack.extend(tree.children(id).map(|child| (child, Move::Subtree)));
                }
            }
        }
    }

    fn cascade(&mut self, core: &Core, id: NodeId) {
        let mut stack: Vec<NodeId> = self.children_of(id);
        while let Some(child) = stack.pop() {
            self.replace(core, child);
            if self
                .nodes
                .get(&child)
                .is_some_and(|node| node.bounds().is_none())
            {
                stack.extend(self.children_of(child));
            }
        }
    }

    fn children_of(&self, id: NodeId) -> Vec<NodeId> {
        self.nodes.get(&id).map_or_else(Vec::new, |node| {
            node.children()
                .iter()
                .map(|child| child.0 as NodeId)
                .collect()
        })
    }

    fn frame(&mut self, core: &Core, id: NodeId) -> Option<(Rect, bool)> {
        *self
            .frames
            .entry(id)
            .or_insert_with(|| frame_of(core, id, self.exact.as_deref()))
    }

    fn origin(&mut self, core: &Core, id: NodeId) -> [f64; 2] {
        if id & POPUP != 0 {
            return self.origin(core, id & !POPUP);
        }
        match self.frame(core, id) {
            Some((frame, _)) => [frame.x0, frame.y0],
            None => self.base(core, id),
        }
    }

    fn base(&mut self, core: &Core, id: NodeId) -> [f64; 2] {
        if id == HTML || self.surfaces.contains(&id) {
            return [0.0, 0.0];
        }
        match self.parents.get(&id).copied() {
            Some(parent) => self.origin(core, parent),
            None => [0.0, 0.0],
        }
    }

    fn carry(&self, id: NodeId, node: &mut Node) {
        if let Some(old) = self.nodes.get(&id) {
            place(node, &stored(old));
        }
    }

    fn replace(&mut self, core: &Core, id: NodeId) -> Option<bool> {
        if id & POPUP != 0 || !self.nodes.contains_key(&id) {
            return None;
        }
        let base = self.base(core, id);
        self.place_at(core, id, base).0
    }

    fn place_at(&mut self, core: &Core, id: NodeId, base: [f64; 2]) -> (Option<bool>, [f64; 2]) {
        if id & POPUP != 0 {
            return (None, base);
        }
        let base = if id == HTML || self.surfaces.contains(&id) {
            [0.0, 0.0]
        } else {
            base
        };
        let frame = match self.frames.get(&id) {
            Some(&frame) => frame,
            None => frame_of(core, id, self.exact.as_deref()),
        }
        .map(|(frame, _)| frame);
        let origin = frame.map_or(base, |frame| [frame.x0, frame.y0]);
        let Some(node) = self.nodes.get_mut(&id) else {
            return (None, origin);
        };
        self.placed += 1;
        let scroll = scroll_of(core, id);
        let [sx, sy] = scroll.map_or([0.0, 0.0], |[x, y, ..]| [x, y]);
        let [dx, dy] = [origin[0] - base[0] - sx, origin[1] - base[1] - sy];
        let placement = Placement {
            bounds: frame.map(|rect| {
                Rect::new(
                    rect.x0 - origin[0] + sx,
                    rect.y0 - origin[1] + sy,
                    rect.x1 - origin[0] + sx,
                    rect.y1 - origin[1] + sy,
                )
            }),
            transform: (dx != 0.0 || dy != 0.0).then(|| Affine::translate((dx, dy))),
            scroll,
        };
        if placed(node, &placement) {
            return (Some(false), origin);
        }
        let shifted = offset_of(&stored(node)) != offset_of(&placement);
        place(node, &placement);
        self.changed.insert(id);
        (Some(shifted), origin)
    }

    fn place_all(&mut self, core: &Core) {
        let mut stack = vec![(HTML, [0.0, 0.0])];
        while let Some((id, base)) = stack.pop() {
            let (_, origin) = self.place_at(core, id, base);
            if let Some(node) = self.nodes.get(&id) {
                stack.extend(
                    node.children()
                        .iter()
                        .rev()
                        .map(|child| (child.0 as NodeId, origin)),
                );
            }
        }
    }

    fn visit(&mut self, names: &Names, id: NodeId, ctx: &Ctx, forced: bool, out: &mut Vec<NodeId>) {
        let flags = self.dirty.get_mut(id).map_or(0, std::mem::take);
        let forced = forced || flags & SUBTREE != 0;
        if !forced
            && flags == 0
            && !space::is_blank_text(names.core, id)
            && let Some(Some(exposure)) = self.entries.get(id)
        {
            match exposure {
                Exposure::Included => out.push(id),
                Exposure::Ignored(list) => out.extend(list),
                Exposure::Excluded => {}
            }
            return;
        }
        let exposure = match &names.tree.node(id).kind {
            Kind::Text(_) => self.visit_text(names, id, ctx),
            Kind::Element(_) if id == HTML => self.visit_root(names, forced),
            Kind::Element(_) => self.visit_element(names, id, ctx, forced),
            _ => Exposure::Excluded,
        };
        match &exposure {
            Exposure::Included => out.push(id),
            Exposure::Ignored(list) => out.extend(list),
            Exposure::Excluded => {}
        }
        self.entries.ensure(names.tree, None);
        self.entries[id] = Some(exposure);
    }

    fn visit_children(
        &mut self,
        names: &Names,
        id: NodeId,
        ctx: &Ctx,
        legend_ctx: Option<&Ctx>,
        forced: bool,
    ) -> Vec<NodeId> {
        let mut out = Vec::new();
        let internal = names.tree.element(id).is_some_and(|element| {
            !element.svg && matches!(element.tag.as_str(), "select" | "optgroup")
        });
        if is_pseudo(id)
            && names
                .tree
                .element(id)
                .is_some_and(|element| is_marker_tag(&element.tag))
        {
            return out;
        }
        let mut children: Vec<NodeId> = names
            .core
            .layout
            .scroll
            .ax_children(names.tree, id)
            .into_iter()
            .filter(|&child| !internal || !is_pseudo(child))
            .filter(|&child| !names.tree.is_first_letter(child))
            .collect();
        if names
            .core
            .style(id)
            .is_some_and(|style| style.display.is_table())
        {
            let display = |child: NodeId| names.core.style(child).map(|style| style.display);
            if let Some(index) = children
                .iter()
                .position(|&child| display(child) == Some(Display::TableHeaderGroup))
            {
                let header = children.remove(index);
                let at = children
                    .iter()
                    .position(|&child| {
                        display(child).is_some_and(|display| display != Display::TableCaption)
                    })
                    .unwrap_or(children.len());
                children.insert(at, header);
            }
            if let Some(index) = children
                .iter()
                .position(|&child| display(child) == Some(Display::TableFooterGroup))
            {
                let footer = children.remove(index);
                children.push(footer);
            }
        }
        reading::reordered(names.core, id, &mut children);
        let mut legend_seen = false;
        for child in children {
            let mut child_ctx = ctx;
            if let Some(legend_ctx) = legend_ctx
                && !legend_seen
                && names
                    .tree
                    .element(child)
                    .is_some_and(|element| element.tag == "legend")
            {
                legend_seen = true;
                child_ctx = legend_ctx;
            }
            self.visit(names, child, child_ctx, forced, &mut out);
        }
        out
    }

    fn visit_root(&mut self, names: &Names, forced: bool) -> Exposure {
        let clicked = names
            .tree
            .element(HTML)
            .is_some_and(|element| element.state.has(State::CLICK_LISTENER));
        let ctx = Ctx {
            clicked,
            ..Ctx::default()
        };
        let children = self.visit_children(names, HTML, &ctx, None, forced);
        let mut node = Node::new(Role::RootWebArea);
        if !names.core.title().is_empty() {
            node.set_label(names.core.title());
        }
        node.set_children(
            children
                .iter()
                .map(|&id| AxId(id.into()))
                .collect::<Vec<_>>(),
        );
        node.add_action(Action::Focus);
        self.carry(HTML, &mut node);
        self.put(HTML, node);
        Exposure::Included
    }

    fn visit_text(&mut self, names: &Names, id: NodeId, ctx: &Ctx) -> Exposure {
        let parent = names.tree.node(id).parent;
        let visible = parent.is_some_and(|parent| {
            names
                .core
                .style(parent)
                .is_some_and(|style| style.shown() && !style.skipped)
        });
        let text = if ctx.leaf
            || ctx.label_text
            || !visible
            || in_closed_details(names.tree, id)
            || names.core.is_blocked(id)
        {
            String::new()
        } else {
            match generated(names.core, names.tree, id) {
                Generated::Hidden => String::new(),
                Generated::Alt(text) => text,
                Generated::Plain
                    if is_pseudo(id)
                        && space::is_blank_text(names.core, id)
                        && !space::is_empty_text(names.core, id) =>
                {
                    "  ".to_owned()
                }
                Generated::Plain | Generated::Unnamed if ctx.in_svg => svg_text(names.tree, id),
                Generated::Plain | Generated::Unnamed => rendered_text(names.core, id),
            }
        };
        if text.is_empty() {
            self.drop_node(id);
            return Exposure::Excluded;
        }
        let mut node = Node::new(Role::Label);
        node.set_value(text);
        self.carry(id, &mut node);
        self.set_side(
            id,
            Side {
                block: stitch_block(names.core, id),
                ..Side::default()
            },
        );
        self.put(id, node);
        Exposure::Included
    }

    fn exclude(&mut self, names: &Names, id: NodeId) -> Exposure {
        self.purge(names.tree, id, false);
        self.drop_node(id);
        Exposure::Excluded
    }

    fn visit_element(&mut self, names: &Names, id: NodeId, ctx: &Ctx, forced: bool) -> Exposure {
        let tree = names.tree;
        let core = names.core;
        let element = tree.element(id).expect("element");
        let tag = element.tag.as_str();
        let style = core.style(id);
        let replaced = !is_pseudo(id)
            && crate::tree::shows_generated_image(element)
            && style.is_some_and(|style| style.generated.image().is_some());
        let option_like = ctx.in_select.is_some() && matches!(tag, "option" | "optgroup");
        let blocked = core.is_blocked(id);
        if ctx.leaf
            || blocked && !core.holds_modal(id)
            || tag == "::backdrop"
            || !option_like && style.is_none_or(|style| style.display == Display::None)
            || tag == "rt"
                && tree
                    .node(id)
                    .parent
                    .and_then(|parent| core.style(parent))
                    .is_some_and(|parent| parent.display == Display::Ruby || parent.ruby)
            || element
                .aria("aria-hidden")
                .is_some_and(|value| value.trim().eq_ignore_ascii_case("true"))
            || element.attr("inert").is_some()
            || element.svg && tag != "svg" && (!ctx.in_svg || svg_hidden(element))
            || tree.is_out_of_context(id)
            || tag == "input" && role::input_type(element) == "hidden"
            || in_closed_details(tree, id)
            || tag == "::marker"
                && tree
                    .element(tree.originating(id))
                    .is_some_and(|element| element.tag == "summary")
        {
            return self.exclude(names, id);
        }
        let disabled = natively_disabled(tree, id, element, ctx);
        let visible = option_like || shown(style);
        let option = element.tag == "option" && ctx.in_select.is_some();
        let enabled = if option {
            element.attr("disabled").is_none()
                && tree
                    .node(id)
                    .parent
                    .and_then(|parent| tree.element(parent))
                    .is_none_or(|parent| {
                        parent.tag != "optgroup" || parent.attr("disabled").is_none()
                    })
        } else {
            !disabled
        };
        let focusable = !blocked && enabled && visible && self.focusable(names, id, element, ctx);
        let scroller = core
            .render_node(id)
            .is_some_and(|node| node.id == id && core.scroll_axes(node) != 0)
            && id != crate::tree::BODY;
        let scope = role::Scope {
            sectioning: ctx.sectioning,
            in_select: ctx.in_select,
            list_parent: ctx.list_parent,
            table: ctx.table,
        };
        let overflowing = scroll_container(style) && overflows(core, id);
        if overflowing {
            self.overflowing.insert(id);
        } else {
            self.overflowing.remove(&id);
        }
        let conflict = focusable || has_global_aria(element);
        let implicit = if ctx.presentational_parent && matches!(tag, "td" | "th") {
            Some(Role::GenericContainer)
        } else if ctx.presentational_parent
            && matches!(tag, "li" | "thead" | "tbody" | "tfoot" | "tr")
            || tag == "img" && element.attr("alt") == Some("") && !conflict
            || tag == "body" && !element.state.has(State::CLICK_LISTENER)
        {
            None
        } else if element.svg && ctx.unrendered != Unrendered::No {
            (ctx.unrendered == Unrendered::Resource
                && tag == "text"
                && has_text(Some(&name::text_content(tree, id))))
            .then_some(Role::GenericContainer)
        } else if element.svg && tag != "svg" {
            svg_implicit(tree, id, element)
        } else if is_pseudo(id) && (tag.starts_with("::scroll-marker") || is_marker_tag(tag)) {
            let is_marker = is_marker_tag(tag);
            let group = if is_marker {
                core.layout.scroll.parent.get(&id).copied()
            } else {
                Some(id)
            };
            let tabs = group
                .and_then(|group| core.style(tree.originating(group)))
                .and_then(|style| style.scroll_marker_group)
                .is_some_and(|mode| mode.tabs);
            Some(match (is_marker, tabs) {
                (true, true) => Role::Tab,
                (true, false) => Role::Link,
                (false, true) => Role::TabList,
                (false, false) => Role::Navigation,
            })
        } else if replaced {
            Some(Role::Image)
        } else if tag == "ruby" && style.is_some_and(|style| style.display == Display::Ruby) {
            Some(Role::Ruby)
        } else {
            role::implicit(element, &scope)
        };
        let mut role = match role::explicit(element) {
            Some(role::Explicit::Role(role)) => Some(role),
            Some(role::Explicit::Presentational) if tag == "iframe" => {
                Some(Role::IframePresentational)
            }
            Some(role::Explicit::Presentational) if conflict => implicit,
            Some(role::Explicit::Presentational) => None,
            None => implicit,
        };
        let explicit = matches!(role::explicit(element), Some(role::Explicit::Role(_)));
        if !explicit {
            role = match role {
                Some(Role::Table) if tag == "table" && !is_data_table(core, id, element) => {
                    Some(Role::LayoutTable)
                }
                Some(Role::GenericContainer)
                    if core.style(id).is_some_and(|style| style.display.is_table()) =>
                {
                    Some(Role::LayoutTable)
                }
                Some(Role::GenericContainer)
                    if tag != "li"
                        && !is_pseudo(id)
                        && core
                            .style(id)
                            .is_some_and(|style| style.generated.list_item) =>
                {
                    Some(Role::ListItem)
                }
                Some(Role::GenericContainer) if ctx.layout_table && css_table_part(core, id) => {
                    match core.style(id).map(|style| style.display) {
                        Some(Display::TableRow) => Some(Role::LayoutTableRow),
                        _ => Some(Role::LayoutTableCell),
                    }
                }
                Some(Role::Row) if ctx.layout_table => Some(Role::LayoutTableRow),
                Some(Role::Cell | Role::ColumnHeader | Role::RowHeader) if ctx.layout_table => {
                    Some(Role::LayoutTableCell)
                }
                Some(Role::GenericContainer)
                    if element.aria("role").is_none()
                        && ["popover", "autofocus", "draggable"]
                            .iter()
                            .any(|attr| element.attr(attr).is_some()) =>
                {
                    Some(Role::Group)
                }
                role => role,
            };
        }
        if role == Some(Role::ComboBox) && explicit && implicit.is_some_and(role::is_text_field) {
            role = Some(Role::EditableComboBox);
        }
        if role == Some(Role::Cell) && ctx.grid_table {
            role = Some(Role::GridCell);
        }
        if role == Some(Role::ListItem) {
            role = match ctx.list_section {
                Some(Role::DocBibliography) => Some(Role::DocBiblioEntry),
                Some(Role::DocEndnotes) => Some(Role::DocEndnote),
                _ => role,
            };
        }
        let exposes = tag == "svg" && svg_exposes_children(tree, id);
        if exposes && !explicit && role == Some(Role::Image) {
            role = Some(Role::SvgRoot);
        }
        let offset = role.and(role::vertical_offset(element));
        let embedded = element.attr(crate::NATIVE_VIEW).is_some();
        if embedded {
            role = Some(Role::EmbeddedObject);
        }
        let presentational = role.is_none();
        let surface = self.surfaces.contains(&id);
        if surface && role.is_none() {
            role = Some(Role::GenericContainer);
        }
        let mut named = None;
        if !explicit && matches!(tag, "section" | "aside") {
            let candidate = if tag == "section" {
                Role::Region
            } else {
                Role::Complementary
            };
            let (name, source) = names.name(id, candidate, true);
            if !name.is_empty() {
                role = Some(candidate);
                named = Some((name, source));
            } else if tag == "aside" && ctx.sectioning_content {
                role = Some(Role::GenericContainer);
            }
        }
        if blocked {
            role = None;
        }
        let listened = element.state.has(State::CLICK_LISTENER);
        let included = visible
            && (tag != "body" || listened)
            && role.is_some_and(|role| {
                surface
                    || embedded
                    || offset.is_some()
                    || element.svg && (tag != "svg" || role == Role::SvgRoot)
                    || role::is_table_like(role) && tag != "tbody"
                    || focusable
                    || explicit
                    || listened
                    || role::is_link(role)
                    || role::is_always_included(role)
                        && !(tag == "svg" && tree.element_children(id).next().is_none())
                    || role::is_control(role)
                    || matches!(
                        tag,
                        "header"
                            | "footer"
                            | "optgroup"
                            | "legend"
                            | "hgroup"
                            | "br"
                            | "fieldset"
                            | "output"
                            | "thead"
                            | "tfoot"
                    )
                    || element
                        .attr("contenteditable")
                        .is_some_and(|value| !value.eq_ignore_ascii_case("false"))
                    || element
                        .attrs
                        .iter()
                        .chain(
                            element
                                .aria_defaults
                                .iter()
                                .flat_map(|defaults| defaults.iter()),
                        )
                        .any(|(name, _)| name.starts_with("aria-"))
                    || has_text(element.attr("title"))
                    || element.id.is_some() && tag != "optgroup" && tree.scope_of(id).is_none()
                    || tag == "a" && element.attr("name").is_some()
                    || tag == "label" && !redundant_label(names, id)
                    || tag != "svg"
                        && tree
                            .node(id)
                            .parent
                            .is_some_and(|parent| tree.element_children(parent).nth(1).is_some())
                        && style.is_some_and(|style| {
                            matches!(
                                style.display,
                                Display::InlineBlock
                                    | Display::InlineFlex
                                    | Display::InlineGrid
                                    | Display::WebkitInlineBox
                            ) || style.display == Display::Inline
                                && space::is_replaced(tag)
                                && tag != "canvas"
                        })
                    || !matches!(tag, "span" | "label")
                        && (overflowing
                            && (scroller || !space::is_replaced(tag))
                            && tree.children(id).any(|child| match tree.node(child).kind {
                                Kind::Text(_) => space::has_layout(core, child),
                                _ => true,
                            })
                            || positioned(style)
                            || inline_content(core, id))
            });
        let mut child_ctx = Ctx {
            sectioning: ctx.sectioning
                || matches!(tag, "article" | "aside" | "main" | "nav" | "section"),
            sectioning_content: ctx.sectioning_content
                || matches!(tag, "article" | "aside" | "nav" | "section"),
            list_parent: matches!(tag, "ul" | "ol" | "menu") || tag == "slot" && ctx.list_parent,
            presentational_parent: presentational && matches!(tag, "ul" | "ol" | "menu" | "table")
                || ctx.presentational_parent
                    && matches!(tag, "thead" | "tbody" | "tfoot" | "tr" | "slot"),
            table: ctx.table || tag == "table",
            layout_table: if tag == "table" || role == Some(Role::LayoutTable) {
                role == Some(Role::LayoutTable)
            } else {
                ctx.layout_table
            },
            in_select: match tag {
                "select" => Some(role::is_multiline_select(element)),
                "optgroup" => ctx.in_select,
                _ => None,
            },
            leaf: ctx.leaf
                || matches!(
                    tag,
                    "img" | "hr" | "progress" | "meter" | "option" | "input" | "textarea" | "map"
                )
                || tag == "::marker"
                    && !tree.children(id).any(|child| {
                        tree.element(child)
                            .is_some_and(|child| child.tag == crate::tree::GENERATED_IMAGE)
                    })
                || tag == "svg" && !exposes
                || replaced,
            in_svg: (ctx.in_svg || tag == "svg") && !(element.svg && tag == "foreignObject"),
            unrendered: match tag {
                _ if !element.svg || ctx.unrendered == Unrendered::Symbol => ctx.unrendered,
                "symbol" => Unrendered::Symbol,
                _ if svg_unrendered(element) => Unrendered::Resource,
                _ => ctx.unrendered,
            },
            fieldset_disabled: ctx.fieldset_disabled,
            aria_disabled: ctx.aria_disabled || is_true(element, "aria-disabled"),
            list_depth: ctx.list_depth + u32::from(role == Some(Role::List)),
            dpub_section: match role {
                Some(section @ (Role::DocBibliography | Role::DocEndnotes)) => Some(section),
                Some(Role::List) => None,
                _ => ctx.dpub_section,
            },
            list_section: if role == Some(Role::List) {
                ctx.dpub_section
            } else {
                None
            },
            label_text: !included && (tag == "label" || ctx.label_text),
            grid: match role {
                _ if !included => ctx.grid,
                Some(Role::Grid | Role::TreeGrid) => true,
                Some(Role::GenericContainer | Role::Group | Role::RowGroup) => ctx.grid,
                _ => false,
            },
            grid_table: match role {
                _ if !included => ctx.grid_table,
                Some(Role::Grid | Role::TreeGrid) => true,
                Some(Role::Table | Role::LayoutTable) => false,
                _ => ctx.grid_table,
            },
            clicked: ctx.clicked || clicks(element, disabled, ctx),
        };
        let legend_ctx = (tag == "fieldset" && element.attr("disabled").is_some()).then(|| {
            let legend = child_ctx;
            child_ctx.fieldset_disabled = true;
            legend
        });
        if !included {
            self.drop_node(id);
            let children = self.visit_children(names, id, &child_ctx, legend_ctx.as_ref(), forced);
            return Exposure::Ignored(children);
        }
        let role = role.expect("included role");
        let children = if role == Role::ComboBox && tag == "select" {
            let mut options = Vec::new();
            for option in self.visit_children(names, id, &child_ctx, None, forced) {
                if matches!(
                    &names.tree.node(option).kind,
                    crate::tree::Kind::Text(text) if text.trim_ascii().is_empty()
                ) {
                    self.drop_node(option);
                } else {
                    options.push(AxId(option.into()));
                }
            }
            let mut popup = Node::new(Role::MenuListPopup);
            popup.set_children(options);
            self.put(id | POPUP, popup);
            vec![id | POPUP]
        } else {
            if self.nodes.remove(&(id | POPUP)).is_some() {
                self.removed.insert(id | POPUP);
            }
            self.visit_children(names, id, &child_ctx, legend_ctx.as_ref(), forced)
        };
        let mut node = self.build(
            names, id, element, role, ctx, disabled, focusable, named, &children,
        );
        if let Some(offset) = offset {
            node.set_vertical_offset(offset);
        }
        self.put(id, node);
        Exposure::Included
    }

    fn description(names: &Names, id: NodeId, element: &Element, source: NameSource) -> String {
        let described = names.refs(id, element, "aria-describedby");
        if !described.is_empty() {
            let text = names.reference_text(&described);
            if !text.is_empty() {
                return text;
            }
        }
        if let Some(text) = element
            .aria("aria-description")
            .filter(|text| has_text(Some(text)))
        {
            return name::normalize(text);
        }
        let tree = names.tree;
        if element.svg
            && let Some(text) = tree
                .element_children(id)
                .filter(|&child| tree.element(child).is_some_and(|child| child.tag == "desc"))
                .map(|child| name::normalize(&name::text_content(tree, child)))
                .find(|text| !text.is_empty())
        {
            return text;
        }
        if element.tag == "ruby"
            && let Some(annotation) = tree
                .element_children(id)
                .find(|&child| tree.element(child).is_some_and(|child| child.tag == "rt"))
        {
            let text = name::normalize(&name::text_content(tree, annotation));
            if !text.is_empty() {
                return text;
            }
        }
        let tag = element.tag.as_str();
        if tag == "input"
            && source != NameSource::Value
            && matches!(
                role::input_type(element).as_str(),
                "submit" | "reset" | "button"
            )
            && let Some(value) = element.attr("value").filter(|value| has_text(Some(value)))
        {
            return name::normalize(value);
        }
        if tag == "table"
            && source != NameSource::Caption
            && let Some(caption) = tree.element_children(id).find(|&child| {
                tree.element(child)
                    .is_some_and(|child| child.tag == "caption")
            })
        {
            let text = names.content_text(caption);
            if !text.is_empty() {
                return text;
            }
        }
        if tag == "summary" && source != NameSource::Contents {
            let text = names.content_text(id);
            if !text.is_empty() {
                return text;
            }
        }
        if source != NameSource::Title
            && let Some(title) = element.attr("title").filter(|title| has_text(Some(title)))
            && name::normalize(title) != name::normalize(&name::text_content(names.tree, id))
        {
            return name::normalize(title);
        }
        String::new()
    }

    fn focusable(&self, names: &Names, id: NodeId, element: &Element, ctx: &Ctx) -> bool {
        if element.tag == "iframe" {
            return false;
        }
        if tabindex(element).is_some() || natively_focusable(names.tree, id, element) {
            return true;
        }
        element.tag == "option" && ctx.in_select.is_some() || element.tag == "dialog"
    }

    #[allow(clippy::too_many_arguments)]
    fn build(
        &mut self,
        names: &Names,
        id: NodeId,
        element: &Element,
        role: Role,
        ctx: &Ctx,
        disabled: bool,
        focusable: bool,
        named: Option<(String, NameSource)>,
        children: &[NodeId],
    ) -> Node {
        let tree = names.tree;
        let tag = element.tag.as_str();
        let mut node = Node::new(role);
        node.set_children(
            children
                .iter()
                .map(|&id| AxId(id.into()))
                .collect::<Vec<_>>(),
        );
        let (name, source) = named.unwrap_or_else(|| {
            if tag == "::marker" {
                let mut text = String::new();
                let is_custom = names.core.style(id).is_some_and(|style| {
                    matches!(
                        style.generated.content,
                        crate::generated::Content::Items(..)
                    )
                });
                let is_inside = names.core.style(id).is_some_and(|style| {
                    style.generated.marker == Some(crate::generated::Marker::Inside)
                });
                for child in tree.children(id).filter(|_| !is_custom) {
                    if let Kind::Text(part) = &tree.node(child).kind {
                        text.push_str(part);
                    }
                }
                let ends_block = tree.node(id).parent.is_some_and(|parent| {
                    tree.children(parent)
                        .skip_while(|&child| child != id)
                        .skip(1)
                        .all(|child| {
                            names.core.render_node(child).is_none()
                                && names.core.fragments(child).is_empty()
                        })
                });
                if is_inside && ends_block {
                    text.truncate(text.trim_end().len());
                }
                if !is_custom
                    && names
                        .core
                        .style(id)
                        .is_some_and(|style| style.generated.marker_image.is_some())
                {
                    text = "  ".to_owned();
                }
                (text, NameSource::Contents)
            } else {
                names.name(id, role, role != Role::Row || ctx.grid)
            }
        });
        if role == Role::LineBreak {
            node.set_label("\n");
        } else if !name.is_empty() {
            node.set_label(name);
        }
        let mut targets = Vec::new();
        for attr in [
            "aria-labelledby",
            "aria-describedby",
            "aria-controls",
            "aria-actions",
        ] {
            targets.extend(names.refs(id, element, attr));
        }
        if name::is_labelable(element) {
            targets.extend(names.labels_of(id));
        }
        if targets.is_empty() {
            self.related.remove(&id);
        } else {
            self.related.insert(id, targets);
        }
        let description = Self::description(names, id, element, source);
        let title_description = !description.is_empty()
            && source != NameSource::Title
            && element
                .attr("title")
                .is_some_and(|title| name::normalize(title) == description);
        if !description.is_empty() {
            node.set_description(description);
        }
        if let Some(text) = element
            .aria("aria-roledescription")
            .filter(|text| role != Role::GenericContainer && !text.is_empty())
        {
            node.set_role_description(text);
        }
        let input = (tag == "input").then(|| role::input_type(element));
        if is_editable_root(tree, id) {
            node.set_value(editable_text(names.core, id));
        } else if role::is_text_field(role) {
            node.set_value(name::text_value(tree, id, element));
        } else if role == Role::ComboBox && tag == "select" {
            let selected = tree.selected_options(id);
            node.set_value(
                selected
                    .first()
                    .map(|&option| name::option_text(tree, option))
                    .unwrap_or_default(),
            );
        } else if role == Role::ComboBox {
            node.set_value(name::normalize(&name::text_content(tree, id)));
        } else if input.as_deref() == Some("file") {
            node.set_value(element.file_status(Profile::Android));
        } else if input.as_deref() == Some("color") {
            let value = element.attr("value").unwrap_or_default();
            let is_color = value.len() == 7
                && value.starts_with('#')
                && value[1..].bytes().all(|byte| byte.is_ascii_hexdigit());
            node.set_value(if is_color {
                value.to_ascii_lowercase()
            } else {
                "#000000".to_owned()
            });
        } else if matches!(
            input.as_deref(),
            Some("date" | "datetime-local" | "month" | "week" | "time")
        ) {
            node.set_value(element.attr("value").unwrap_or_default());
        }
        if let Some(text) = element
            .aria("aria-valuetext")
            .filter(|_| role::is_range(role))
        {
            node.set_value(text);
        }
        if let Some(placeholder) = element
            .attr("placeholder")
            .or_else(|| element.aria("aria-placeholder"))
            .filter(|text| has_text(Some(text)) && source != NameSource::Placeholder)
        {
            node.set_placeholder(placeholder);
        }
        if let Some(url) = match (role, tag) {
            (role, _) if role::is_link(role) => element.attr("href"),
            (Role::Image | Role::DocCover, "img") => element.attr("src"),
            _ => None,
        } {
            match names.core.base_url().and_then(|base| base.join(url).ok()) {
                Some(resolved) => node.set_url(String::from(resolved)),
                None => node.set_url(url),
            }
        }
        if let Some(range) = range_of(element, role) {
            if range.has_now {
                node.set_numeric_value(range.now);
            }
            node.set_min_numeric_value(range.min);
            node.set_max_numeric_value(range.max);
            if let Some(step) = range.step {
                node.set_numeric_value_step(step);
            }
        }
        let native_check = matches!(input.as_deref(), Some("checkbox" | "radio"));
        if native_check {
            node.set_toggled(
                if input.as_deref() == Some("checkbox") && element.state.has(State::INDETERMINATE) {
                    Toggled::Mixed
                } else {
                    Toggled::from(element.attr("checked").is_some())
                },
            );
        } else if role::supports_checked(role) {
            let state = tristate(element, "aria-checked").unwrap_or(Toggled::False);
            let mixed_ok = matches!(role, Role::CheckBox | Role::MenuItemCheckBox);
            node.set_toggled(if state == Toggled::Mixed && !mixed_ok {
                Toggled::False
            } else {
                state
            });
        } else if role == Role::Button
            && let Some(state) = tristate(element, "aria-pressed")
        {
            node.set_toggled(state);
        }
        if tag == "option" && ctx.in_select.is_some() {
            if !disabled {
                node.set_selected(tree.is_selected(id));
            }
        } else if role::supports_selected(role) {
            match element.aria("aria-selected") {
                None if is_pseudo(id) && role == Role::Tab => {
                    node.set_selected(element.state.has(State::TARGET_CURRENT));
                }
                Some(value) => node.set_selected(value.trim().eq_ignore_ascii_case("true")),
                None if matches!(role, Role::TreeItem | Role::ListBoxOption | Role::Tab) => {
                    node.set_selected(false);
                }
                None => {}
            }
        }
        if let Some(value) = element.aria("aria-expanded") {
            match value.trim().to_ascii_lowercase().as_str() {
                "true" => node.set_expanded(true),
                "false" => node.set_expanded(false),
                _ => {}
            }
        } else if role == Role::ComboBox && tag == "select" {
            node.set_expanded(element.state.has(crate::tree::State::EXPANDED));
        } else if role == Role::DisclosureTriangle && tag == "summary" {
            let open = tree
                .node(id)
                .parent
                .and_then(|parent| tree.element(parent))
                .is_some_and(|details| details.attr("open").is_some());
            node.set_expanded(open);
        }
        let is_disabled = disabled || ctx.aria_disabled || is_true(element, "aria-disabled");
        if is_disabled {
            node.set_disabled();
        }
        let text_like = role::is_text_field(role);
        if (text_like || role == Role::Slider)
            && element.attr("readonly").is_some()
            && tag != "button"
            || is_true(element, "aria-readonly")
        {
            node.set_read_only();
        }
        if (text_like || role == Role::SpinButton) && element.attr("required").is_some()
            || is_true(element, "aria-required")
        {
            node.set_required();
        }
        if let Some(value) = element.aria("aria-invalid") {
            match value.trim().to_ascii_lowercase().as_str() {
                "" | "false" => {}
                "grammar" => node.set_invalid(Invalid::Grammar),
                "spelling" => node.set_invalid(Invalid::Spelling),
                _ => node.set_invalid(Invalid::True),
            }
        } else if element.state.has(State::REPORTED_INVALID) {
            node.set_invalid(Invalid::True);
        }
        if is_true(element, "aria-busy") {
            node.set_busy();
        }
        if let Some(value) = element.aria("aria-current") {
            let current = match value.trim().to_ascii_lowercase().as_str() {
                "" | "false" => None,
                "page" => Some(AriaCurrent::Page),
                "step" => Some(AriaCurrent::Step),
                "location" => Some(AriaCurrent::Location),
                "date" => Some(AriaCurrent::Date),
                "time" => Some(AriaCurrent::Time),
                _ => Some(AriaCurrent::True),
            };
            if let Some(current) = current {
                node.set_aria_current(current);
            }
        }
        let level = match role {
            Role::Heading => element
                .aria("aria-level")
                .and_then(|value| value.trim().parse::<usize>().ok())
                .filter(|level| *level > 0)
                .or_else(|| tag.strip_prefix('h').and_then(|digit| digit.parse().ok()))
                .or(Some(2)),
            Role::TreeItem => element
                .aria("aria-level")
                .and_then(|value| value.trim().parse::<usize>().ok())
                .filter(|level| *level > 0)
                .or_else(|| Some(tree_depth(tree, id))),
            Role::ListItem => element
                .aria("aria-level")
                .and_then(|value| value.trim().parse::<usize>().ok())
                .or(Some(ctx.list_depth.max(1) as usize)),
            _ => element
                .aria("aria-level")
                .and_then(|value| value.trim().parse::<usize>().ok())
                .filter(|level| *level > 0),
        };
        if let Some(level) = level {
            node.set_level(level);
        }
        if matches!(
            role,
            Role::Cell | Role::GridCell | Role::ColumnHeader | Role::RowHeader
        ) {
            let html = matches!(tag, "td" | "th");
            let span = |attr: &str, aria: &str, max: usize| {
                let value = if html {
                    element.attr(attr)
                } else {
                    element.aria(aria)
                };
                value
                    .and_then(|value| value.trim().parse::<usize>().ok())
                    .filter(|span| *span > 0)
                    .map(|span| span.min(max))
            };
            if let Some(rows) = span("rowspan", "aria-rowspan", 65534) {
                node.set_row_span(rows);
            }
            if let Some(columns) = span("colspan", "aria-colspan", 1000) {
                node.set_column_span(columns);
            }
        }
        for (attr, set) in [
            (
                "aria-posinset",
                Node::set_position_in_set as fn(&mut Node, usize),
            ),
            ("aria-setsize", Node::set_size_of_set),
        ] {
            if let Some(value) = element
                .aria(attr)
                .and_then(|value| value.trim().parse::<usize>().ok())
            {
                set(&mut node, value);
            }
        }
        let popup = match element
            .aria("aria-haspopup")
            .map(|value| value.trim().to_ascii_lowercase())
        {
            Some(value) => match value.as_str() {
                "true" | "menu" => Some(HasPopup::Menu),
                "listbox" => Some(HasPopup::Listbox),
                "tree" => Some(HasPopup::Tree),
                "grid" => Some(HasPopup::Grid),
                "dialog" => Some(HasPopup::Dialog),
                _ => None,
            },
            None if role == Role::ComboBox && tag == "select" => Some(HasPopup::Menu),
            None if matches!(role, Role::ComboBox | Role::EditableComboBox) && tag != "select" => {
                Some(HasPopup::Listbox)
            }
            None => None,
        };
        if let Some(popup) = popup {
            node.set_has_popup(popup);
        }
        let controls: Vec<AxId> = names
            .refs(id, element, "aria-controls")
            .into_iter()
            .map(|id| AxId(id.into()))
            .collect();
        if !controls.is_empty() {
            node.set_controls(controls);
        }
        let (implicit_live, implicit_atomic) = match role {
            Role::Status => (Some(Live::Polite), true),
            Role::Alert => (Some(Live::Assertive), true),
            Role::Log => (Some(Live::Polite), false),
            _ => (None, false),
        };
        let live = match element
            .aria("aria-live")
            .map(|value| value.trim().to_ascii_lowercase())
        {
            Some(value) if value == "polite" => Some(Live::Polite),
            Some(value) if value == "assertive" => Some(Live::Assertive),
            _ => implicit_live,
        };
        if let Some(live) = live {
            node.set_live(live);
        }
        self.set_side(
            id,
            Side {
                relevant: if live.is_some() { relevant(element) } else { 0 },
                source,
                aria_role: matches!(role::explicit(element), Some(role::Explicit::Role(_))),
                title_description,
                inline: names
                    .core
                    .style(id)
                    .is_some_and(|style| style.display == Display::Inline),
                stitch_break: breaks_stitching(element),
                list_item: names
                    .core
                    .style(id)
                    .is_some_and(|style| style.generated.list_item),
                editable: is_editable_root(tree, id),
                default_action: has_default_action(role, element, disabled, ctx),
                gauge: (tag == "meter"
                    && ["low", "high", "optimum"]
                        .iter()
                        .any(|name| element.attr(name).is_some()))
                .then(|| crate::parts::meter(element).1),
                block: 0,
            },
        );
        let atomic = element
            .aria("aria-atomic")
            .map_or(implicit_atomic, |value| {
                value.trim().eq_ignore_ascii_case("true")
            });
        if atomic {
            node.set_live_atomic();
        }
        if matches!(role, Role::Dialog | Role::AlertDialog)
            && (is_true(element, "aria-modal") || element.state.has(crate::tree::State::MODAL))
        {
            node.set_modal();
        }
        if tag == "select" && element.attr("multiple").is_some()
            || is_true(element, "aria-multiselectable")
        {
            node.set_multiselectable();
        }
        if let Some(orientation) = match element.aria("aria-orientation").map(str::trim) {
            Some("vertical") => Some(Orientation::Vertical),
            Some("horizontal") => Some(Orientation::Horizontal),
            _ if role == Role::Slider || role == Role::ScrollBar || role == Role::Splitter => {
                Some(Orientation::Horizontal)
            }
            _ => None,
        } {
            node.set_orientation(orientation);
        }
        if focusable {
            node.add_action(Action::Focus);
        }
        if !is_disabled {
            let clickable =
                matches!(
                    role,
                    Role::Button
                        | Role::DefaultButton
                        | Role::Link
                        | Role::DocBackLink
                        | Role::DocBiblioRef
                        | Role::DocGlossRef
                        | Role::DocNoteRef
                        | Role::CheckBox
                        | Role::RadioButton
                        | Role::Switch
                        | Role::ListBoxOption
                        | Role::MenuListOption
                        | Role::MenuItem
                        | Role::MenuItemCheckBox
                        | Role::MenuItemRadio
                        | Role::Tab
                        | Role::TreeItem
                        | Role::DisclosureTriangle
                        | Role::ComboBox
                        | Role::ColorWell
                        | Role::DateInput
                        | Role::DateTimeInput
                        | Role::MonthInput
                        | Role::WeekInput
                        | Role::TimeInput
                ) || focusable && !text_like && !matches!(role, Role::Dialog | Role::AlertDialog);
            if clickable {
                node.add_action(Action::Click);
            }
            let read_only = node.is_read_only();
            if (text_like || role == Role::Slider) && !read_only {
                node.add_action(Action::SetValue);
            }
            if matches!(role, Role::Slider | Role::SpinButton | Role::ScrollBar) && !read_only {
                node.add_action(Action::Increment);
                node.add_action(Action::Decrement);
            }
            match node.is_expanded() {
                Some(true) => node.add_action(Action::Collapse),
                Some(false) => node.add_action(Action::Expand),
                None => {}
            }
            if element.state.has(State::CONTEXT_MENU) {
                node.add_action(Action::ShowContextMenu);
            }
            for target in names.refs(id, element, "aria-actions") {
                let Some(action) = tree.element(target) else {
                    continue;
                };
                if is_true(action, "aria-disabled")
                    || is_form_control(&action.tag) && action.attr("disabled").is_some()
                {
                    continue;
                }
                let description = names.reference_text(&[target]);
                if description.is_empty() {
                    continue;
                }
                node.push_custom_action(CustomAction {
                    id: target as i32,
                    description,
                });
                node.add_action(Action::CustomAction);
            }
        }
        self.carry(id, &mut node);
        node
    }

    pub fn focus_order(core: &Core) -> Vec<NodeId> {
        let tree = core.tree();
        let mut found: Vec<(i32, NodeId)> = Vec::new();
        let mut scrollers: Vec<(usize, NodeId)> = Vec::new();
        let mut stack: Vec<(NodeId, bool)> = vec![(HTML, false)];
        while let Some((id, fieldset_disabled)) = stack.pop() {
            let Some(element) = tree.element(id) else {
                continue;
            };
            if element.attr("inert").is_some()
                || core
                    .style(id)
                    .is_none_or(|style| style.display == Display::None)
                || svg_hidden(element)
                || svg_unrendered(element)
            {
                continue;
            }
            let blocked = core.is_blocked(id);
            if blocked && !core.holds_modal(id) {
                continue;
            }
            let tag = element.tag.as_str();
            let disabled =
                is_form_control(tag) && (element.attr("disabled").is_some() || fieldset_disabled);
            let visible = core
                .style(id)
                .is_some_and(|style| style.visible && !style.locked);
            if visible && !disabled && !blocked {
                found.extend(core.carousel_stops(id).into_iter().map(|stop| (0, stop)));
                let index = tabindex(element);
                let tabbable = match index {
                    Some(index) => index >= 0,
                    None => {
                        natively_focusable(tree, id, element)
                            || tag == "details"
                                && !tree.element_children(id).any(|child| {
                                    tree.element(child)
                                        .is_some_and(|child| child.tag == "summary")
                                })
                    }
                };
                if tabbable {
                    found.push((index.unwrap_or(0), id));
                } else if index.is_none()
                    && id != HTML
                    && id != crate::tree::BODY
                    && core.render_node(id).is_some_and(|node| {
                        let axes = core.scroll_axes(node);
                        node.id == id
                            && (axes & 1 != 0 && node.content[0] > node.frame.width + 0.5
                                || axes & 2 != 0 && node.content[1] > node.frame.height + 0.5)
                    })
                {
                    scrollers.push((found.len(), id));
                }
            }
            if matches!(tag, "select" | "textarea" | "input") {
                continue;
            }
            let inner =
                fieldset_disabled || tag == "fieldset" && element.attr("disabled").is_some();
            let mut legend_seen = false;
            let start = stack.len();
            let mut children: Vec<NodeId> = tree.element_children(id).collect();
            reading::reordered(core, id, &mut children);
            for child in children {
                let mut child_disabled = inner;
                if tag == "fieldset"
                    && !legend_seen
                    && tree
                        .element(child)
                        .is_some_and(|child| child.tag == "legend")
                {
                    legend_seen = true;
                    child_disabled = fieldset_disabled;
                }
                stack.push((child, child_disabled));
            }
            stack[start..].reverse();
        }
        for &(position, scroller) in scrollers.iter().rev() {
            let has_focusable = found[position..]
                .iter()
                .any(|&(_, id)| contains(tree, scroller, id));
            if !has_focusable {
                found.insert(position, (0, scroller));
            }
        }
        let mut groups: HashMap<(Option<NodeId>, String), NodeId> = HashMap::default();
        let mut checked: HashSet<(Option<NodeId>, String)> = HashSet::default();
        for &(_, id) in &found {
            if let Some(key) = radio_key(tree, id)
                && tree
                    .element(id)
                    .is_some_and(|element| element.attr("checked").is_some())
            {
                checked.insert(key.clone());
                groups.insert(key, id);
            }
        }
        for &(_, id) in &found {
            if let Some(key) = radio_key(tree, id)
                && !checked.contains(&key)
            {
                groups.entry(key).or_insert(id);
            }
        }
        found
            .retain(|&(_, id)| radio_key(tree, id).is_none_or(|key| groups.get(&key) == Some(&id)));
        let mut positive: Vec<(i32, NodeId)> = found
            .iter()
            .copied()
            .filter(|(index, _)| *index > 0)
            .collect();
        positive.sort_by_key(|(index, _)| *index);
        positive
            .into_iter()
            .chain(found.into_iter().filter(|(index, _)| *index == 0))
            .map(|(_, id)| id)
            .collect()
    }
}

fn radio_key(tree: &Tree, id: NodeId) -> Option<(Option<NodeId>, String)> {
    let element = tree.element(id)?;
    if element.tag != "input" || role::input_type(element) != "radio" {
        return None;
    }
    let name = element.attr("name").filter(|name| !name.is_empty())?;
    let mut form = None;
    let mut current = tree.node(id).parent;
    while let Some(ancestor) = current {
        if tree
            .element(ancestor)
            .is_some_and(|element| element.tag == "form")
        {
            form = Some(ancestor);
            break;
        }
        current = tree.node(ancestor).parent;
    }
    Some((form, name.to_owned()))
}

fn links(tree: &Tree, id: NodeId) -> bool {
    let mut stack = vec![id];
    while let Some(current) = stack.pop() {
        if tree
            .element(current)
            .is_some_and(|element| element.id.is_some() || element.tag == "label")
        {
            return true;
        }
        stack.extend(tree.children(current));
    }
    false
}

fn is_marker_tag(tag: &str) -> bool {
    tag == Pseudo::ScrollMarker.tag() || tag == Pseudo::ColumnMarker.tag()
}
