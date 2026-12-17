use crate::Core;
use crate::style::{Collapse, Display, Position, TextTransform, WhiteSpace};
use crate::tree::{Kind, NodeId, is_pseudo};

const MAX_DEPTH: u32 = 3;

fn is_blank(text: &str) -> bool {
    text.bytes().all(|byte| byte.is_ascii_whitespace())
}

fn preserves_breaks(core: &Core, parent: NodeId) -> bool {
    core.style(parent)
        .is_some_and(|style| style.white_space.keeps_newlines())
}

pub fn is_replaced(tag: &str) -> bool {
    matches!(
        tag,
        "img"
            | "svg"
            | "video"
            | "audio"
            | "canvas"
            | "iframe"
            | "embed"
            | "object"
            | "input"
            | "select"
            | "textarea"
            | "button"
            | "meter"
            | "progress"
    )
}

fn is_layout_inline(core: &Core, id: NodeId) -> bool {
    core.tree().element(id).is_some_and(|element| {
        !is_replaced(&element.tag)
            && core.style(id).is_some_and(|style| {
                matches!(
                    style.display,
                    Display::Inline | Display::Ruby | Display::RubyText
                )
            })
    })
}

fn out_of_flow(core: &Core, id: NodeId) -> bool {
    let tree = core.tree();
    tree.is_first_letter(id)
        || crate::tree::is_pseudo(id)
            && tree
                .element(id)
                .is_some_and(|element| *element.tag == *crate::tree::Pseudo::Marker.tag())
            && tree
                .node(id)
                .parent
                .and_then(|parent| core.style(parent))
                .is_some_and(|style| !style.generated.list_style_inside)
        || core.style(id).is_some_and(|style| {
            matches!(style.position, Position::Absolute | Position::Fixed)
                || style.float != crate::style::Float::None
        })
}

pub fn has_layout(core: &Core, id: NodeId) -> bool {
    let tree = core.tree();
    match &tree.node(id).kind {
        Kind::Element(_) => core
            .style(id)
            .is_some_and(|style| !matches!(style.display, Display::None | Display::Contents)),
        Kind::Text(text) => tree.node(id).parent.is_some_and(|parent| {
            !text.is_empty()
                && if is_blank(text) {
                    blank_has_layout(core, parent, previous_in_flow(core, id))
                } else {
                    shows_text(core, parent)
                }
        }),
        _ => false,
    }
}

fn shows_text(core: &Core, parent: NodeId) -> bool {
    core.style(parent)
        .is_some_and(|style| style.display != Display::None)
}

fn blank_has_layout(core: &Core, parent: NodeId, previous: Option<NodeId>) -> bool {
    if !shows_text(core, parent) {
        return false;
    }
    let tree = core.tree();
    let parent_tag = tree
        .element(parent)
        .map_or("", |element| element.tag.as_str());
    let restricted = matches!(parent_tag, "table" | "thead" | "tbody" | "tfoot" | "tr")
        || core.style(parent).is_some_and(|style| {
            matches!(
                style.display,
                Display::Flex
                    | Display::InlineFlex
                    | Display::Grid
                    | Display::InlineGrid
                    | Display::WebkitBox
                    | Display::WebkitInlineBox
            )
        });
    if restricted {
        return previous.is_some_and(|previous| match &tree.node(previous).kind {
            Kind::Text(text) => preserves_breaks(core, parent) || !ends_blank(text),
            _ => false,
        });
    }
    if preserves_breaks(core, parent) {
        return true;
    }
    let Some(previous) = previous else {
        return is_layout_inline(core, parent);
    };
    match &tree.node(previous).kind {
        Kind::Text(text) => !ends_blank(text),
        Kind::Element(element) => element.tag != "br" && inline_level(core, previous),
        _ => false,
    }
}

fn inline_level(core: &Core, id: NodeId) -> bool {
    core.style(id).is_some_and(|style| {
        style.display.is_inline_level()
            || style.display.is_table_part()
                && core
                    .tree()
                    .node(id)
                    .parent
                    .and_then(|parent| core.style(parent))
                    .is_some_and(|parent| parent.display == Display::Inline)
    })
}

fn ends_blank(text: &str) -> bool {
    text.bytes()
        .last()
        .is_some_and(|byte| byte.is_ascii_whitespace())
}

fn previous_in_flow(core: &Core, id: NodeId) -> Option<NodeId> {
    let tree = core.tree();
    let mut blanks = Vec::new();
    let mut previous = None;
    let mut current = tree.node(id).prev;
    while let Some(sibling) = current {
        if let Some(&group) = core
            .layout
            .scroll
            .after
            .get(&sibling)
            .and_then(|after| after.last())
            && has_layout(core, group)
        {
            previous = Some(group);
            break;
        }
        match &tree.node(sibling).kind {
            Kind::Element(_) if has_layout(core, sibling) && !out_of_flow(core, sibling) => {
                previous = Some(sibling);
                break;
            }
            Kind::Text(text) if is_blank(text) && !text.is_empty() => blanks.push(sibling),
            Kind::Text(text) if !text.is_empty() => {
                previous = Some(sibling);
                break;
            }
            _ => {}
        }
        current = tree.node(sibling).prev;
    }
    let Some(parent) = tree.node(id).parent else {
        return previous;
    };
    for &blank in blanks.iter().rev() {
        if blank_has_layout(core, parent, previous) {
            previous = Some(blank);
        }
    }
    previous
}

fn absolute_previous(core: &Core, id: NodeId) -> Option<NodeId> {
    let tree = core.tree();
    let mut current = id;
    loop {
        let node = tree.node(current);
        if let Some(prev) = node.prev {
            return Some(
                core.layout
                    .scroll
                    .after
                    .get(&prev)
                    .and_then(|after| after.last().copied())
                    .unwrap_or(prev),
            );
        }
        current = node.parent?;
    }
}

fn absolute_next(core: &Core, id: NodeId) -> Option<NodeId> {
    let tree = core.tree();
    let mut current = id;
    loop {
        let node = tree.node(current);
        if let Some(next) = node.next {
            return Some(next);
        }
        current = node.parent?;
    }
}

fn layout_child(core: &Core, id: NodeId, is_after: bool) -> Option<NodeId> {
    let tree = core.tree();
    let node = tree.node(id);
    let mut current = if is_after {
        node.first_child
    } else {
        node.last_child
    };
    while let Some(child) = current {
        if has_layout(core, child) {
            return Some(child);
        }
        let child_node = tree.node(child);
        current = if is_after {
            child_node.next
        } else {
            child_node.prev
        };
    }
    None
}

fn is_cell_role(value: Option<&str>) -> bool {
    value.is_some_and(|value| {
        value.split_ascii_whitespace().next().is_some_and(|token| {
            matches!(token, "cell" | "gridcell" | "columnheader" | "rowheader")
        })
    })
}

fn can_ignore_next_to(core: &Core, id: NodeId, is_after: bool, depth: u32) -> bool {
    if !has_layout(core, id) {
        return true;
    }
    if depth > MAX_DEPTH {
        return false;
    }
    let tree = core.tree();
    match &tree.node(id).kind {
        Kind::Text(text) => {
            let trimmed = if !is_after {
                text.chars().last()
            } else if white_space(core, id).collapses() {
                first_char(core, id)
            } else {
                text.chars().next()
            };
            is_blank(text) || trimmed.is_some_and(|char| char.is_ascii_whitespace())
        }
        Kind::Element(element) => {
            if element.tag == "br" {
                return !is_after || element.aria("role").is_none();
            }
            if element.tag == "img"
                || element.tag == "input"
                    && element
                        .attr("type")
                        .is_some_and(|kind| kind.eq_ignore_ascii_case("image"))
            {
                return false;
            }
            if !is_layout_inline(core, id) {
                return true;
            }
            if is_cell_role(element.aria("role")) {
                return true;
            }
            match layout_child(core, id, is_after) {
                Some(child) => can_ignore_next_to(core, child, is_after, depth + 1),
                None => {
                    let adjacent = if is_after {
                        absolute_next(core, id)
                    } else {
                        absolute_previous(core, id)
                    };
                    adjacent.is_some_and(|adjacent| {
                        can_ignore_next_to(core, adjacent, is_after, depth + 1)
                    })
                }
            }
        }
        _ => true,
    }
}

fn enclosing_box(core: &Core, id: NodeId) -> Option<NodeId> {
    let tree = core.tree();
    let mut current = tree.node(id).parent;
    while let Some(ancestor) = current {
        if !is_layout_inline(core, ancestor)
            && core
                .style(ancestor)
                .is_some_and(|style| style.display != Display::Contents)
        {
            return Some(ancestor);
        }
        current = tree.node(ancestor).parent;
    }
    None
}

pub fn blank_is_relevant(core: &Core, id: NodeId) -> bool {
    if !has_layout(core, id) {
        return false;
    }
    let tree = core.tree();
    if tree
        .node(id)
        .parent
        .is_some_and(|parent| preserves_breaks(core, parent))
    {
        return true;
    }
    let (Some(previous), Some(next)) = (absolute_previous(core, id), absolute_next(core, id))
    else {
        return false;
    };
    if can_ignore_next_to(core, previous, false, 0) || can_ignore_next_to(core, next, true, 0) {
        return false;
    }
    let own = enclosing_box(core, id);
    for neighbor in [previous, next] {
        if matches!(tree.node(neighbor).kind, Kind::Text(_)) && enclosing_box(core, neighbor) != own
        {
            return false;
        }
    }
    true
}

pub fn is_empty_text(core: &Core, id: NodeId) -> bool {
    matches!(&core.tree().node(id).kind, Kind::Text(text) if text.is_empty())
}

pub fn preserves_spaces(core: &Core, id: NodeId) -> bool {
    !white_space(core, id).collapses()
}

pub fn is_blank_text(core: &Core, id: NodeId) -> bool {
    matches!(&core.tree().node(id).kind, Kind::Text(text) if is_blank(text))
}

fn collapse(text: &str, mode: WhiteSpace) -> String {
    match mode.collapse {
        Collapse::Preserve | Collapse::BreakSpaces => text.to_owned(),
        Collapse::PreserveBreaks => {
            let mut out = String::new();
            for (index, line) in text.split('\n').enumerate() {
                if index > 0 {
                    out.push('\n');
                }
                let mut previous_space = false;
                for char in line
                    .trim_matches(|char| char == ' ' || char == '\t')
                    .chars()
                {
                    let space = char == ' ' || char == '\t';
                    if !(space && previous_space) {
                        out.push(if space { ' ' } else { char });
                    }
                    previous_space = space;
                }
            }
            out
        }
        Collapse::Collapse => {
            let mut out = String::new();
            let mut previous_space = false;
            for char in text.chars() {
                let space = char.is_ascii_whitespace();
                if !(space && previous_space) {
                    out.push(if space { ' ' } else { char });
                }
                previous_space = space;
            }
            out
        }
    }
}

fn transform(text: &str, transform: TextTransform, mut word_start: bool) -> String {
    let mut out = String::with_capacity(text.len());
    for char in text.chars() {
        match transform {
            TextTransform::None => out.push(char),
            TextTransform::Uppercase => out.extend(char.to_uppercase()),
            TextTransform::Lowercase => out.extend(char.to_lowercase()),
            TextTransform::Capitalize if word_start && char.is_alphanumeric() => {
                out.extend(char.to_uppercase());
            }
            TextTransform::Capitalize => out.push(char),
        }
        word_start = char.is_whitespace();
    }
    out
}

fn white_space(core: &Core, id: NodeId) -> WhiteSpace {
    core.tree()
        .node(id)
        .parent
        .and_then(|parent| core.style(parent))
        .map_or(WhiteSpace::NORMAL, |style| style.white_space)
}

fn last_char(core: &Core, id: NodeId) -> Option<char> {
    let Kind::Text(text) = &core.tree().node(id).kind else {
        return None;
    };
    collapse(text, white_space(core, id)).chars().last()
}

fn first_char(core: &Core, id: NodeId) -> Option<char> {
    let Kind::Text(text) = &core.tree().node(id).kind else {
        return None;
    };
    collapse(text, white_space(core, id))
        .chars()
        .find(|&char| char != ' ')
}

fn transparent(core: &Core, id: NodeId) -> bool {
    is_layout_inline(core, id)
        || core
            .style(id)
            .is_some_and(|style| style.display == Display::Contents)
}

fn sibling(core: &Core, id: NodeId, forward: bool) -> Option<NodeId> {
    let tree = core.tree();
    if core.layout.scroll.is_empty() {
        let node = tree.node(id);
        return if forward { node.next } else { node.prev };
    }
    let parent = core.layout.layout_parent(tree, id)?;
    let siblings = core.layout.ordered_children(tree, parent);
    let at = siblings.iter().position(|&sibling| sibling == id)?;
    if forward {
        siblings.get(at + 1).copied()
    } else {
        at.checked_sub(1)
            .and_then(|before| siblings.get(before).copied())
    }
}

fn step(core: &Core, mut id: NodeId, forward: bool) -> Option<NodeId> {
    let tree = core.tree();
    loop {
        if let Some(sibling) = sibling(core, id, forward) {
            return Some(sibling);
        }
        let parent = core.layout.layout_parent(tree, id)?;
        if !transparent(core, parent) {
            return None;
        }
        id = parent;
    }
}

enum Neighbor {
    Char(char),
    Atomic,
    Break,
}

fn neighbor(core: &Core, id: NodeId, forward: bool) -> Option<Neighbor> {
    adjacent(core, id, forward).map(|(neighbor, _)| neighbor)
}

fn adjacent(core: &Core, id: NodeId, forward: bool) -> Option<(Neighbor, NodeId)> {
    let tree = core.tree();
    let mut candidate = step(core, id, forward)?;
    for _ in 0..4096 {
        match &tree.node(candidate).kind {
            Kind::Text(text) if !text.is_empty() && has_layout(core, candidate) => {
                let char = if forward {
                    first_char(core, candidate)
                } else {
                    last_char(core, candidate)
                };
                if let Some(char) = char {
                    return Some((Neighbor::Char(char), candidate));
                }
            }
            Kind::Element(element) if !out_of_flow(core, candidate) => {
                if transparent(core, candidate) {
                    let node = tree.node(candidate);
                    if let Some(child) = if forward {
                        node.first_child
                    } else {
                        node.last_child
                    } {
                        candidate = child;
                        continue;
                    }
                } else if has_layout(core, candidate) {
                    if element.tag == "br" {
                        return Some((Neighbor::Break, candidate));
                    }
                    return inline_level(core, candidate).then_some((Neighbor::Atomic, candidate));
                }
            }
            _ => {}
        }
        candidate = step(core, candidate, forward)?;
    }
    None
}

pub fn collapsed_text(core: &Core, id: NodeId) -> String {
    let tree = core.tree();
    let Kind::Text(text) = &tree.node(id).kind else {
        return String::new();
    };
    let mode = white_space(core, id);
    let mut out = collapse(text, mode);
    if mode.collapses() {
        let [starts_line, ends_line] = wrapped_edges(core, id);
        if out.starts_with(' ')
            && (starts_line
                || !matches!(
                    neighbor(core, id, false),
                    Some(Neighbor::Atomic | Neighbor::Char('\x21'..))
                ))
        {
            out.remove(0);
        }
        if out.ends_with(' ')
            && (ends_line
                || !matches!(
                    neighbor(core, id, true),
                    Some(Neighbor::Char(_) | Neighbor::Atomic)
                ))
        {
            out.pop();
        }
        if let Some((_, units)) = core.letter_split(id).filter(|&(child, _)| {
            tree.node(child)
                .parent
                .and_then(|pseudo| core.style(pseudo))
                .is_some_and(|letter| letter.float != crate::style::Float::None)
        }) {
            let mut taken = 0;
            let letters = text
                .chars()
                .take_while(|ch| {
                    taken += ch.len_utf16() as u32;
                    taken <= units
                })
                .filter(|ch| !ch.is_whitespace())
                .count();
            let after = out
                .char_indices()
                .filter(|&(_, ch)| !ch.is_whitespace())
                .nth(letters.saturating_sub(1))
                .map(|(at, ch)| at + ch.len_utf8());
            if let Some(at) = after.filter(|&at| out[at..].starts_with(' ')) {
                out.remove(at);
            }
        }
    }
    let Some(style) = tree.node(id).parent.and_then(|parent| core.style(parent)) else {
        return out;
    };
    let word_start = !matches!(
        neighbor(core, id, false),
        Some(Neighbor::Char('\x21'..) | Neighbor::Atomic)
    );
    if let Some(mask) = style.text.security_mask() {
        if out.is_empty() {
            return out;
        }
        let shown = if style.text_transform == TextTransform::None {
            text.to_owned()
        } else {
            transform(text, style.text_transform, word_start)
        };
        return shown.chars().map(|_| mask).collect();
    }
    if style.text_transform != TextTransform::None {
        out = transform(&out, style.text_transform, word_start);
    }
    let Some(letter) = core
        .letter_split(id)
        .and_then(|(child, units)| Some((core.style(tree.node(child).parent?)?, units)))
        .filter(|(letter, _)| {
            !matches!(letter.text_transform, TextTransform::None)
                && letter.text_transform != style.text_transform
        })
    else {
        return out;
    };
    let (letter, units) = letter;
    let mut taken = 0;
    let mut count = text
        .chars()
        .take_while(|ch| {
            taken += ch.len_utf16() as u32;
            taken <= units
        })
        .filter(|ch| !ch.is_whitespace())
        .count();
    let split = out
        .char_indices()
        .find(|&(_, ch)| {
            if ch.is_whitespace() {
                return false;
            }
            if count == 0 {
                return true;
            }
            count -= 1;
            false
        })
        .map_or(out.len(), |(at, _)| at);
    transform(&out[..split], letter.text_transform, word_start) + &out[split..]
}

pub fn wrapped_edges(core: &Core, id: NodeId) -> [bool; 2] {
    if !is_pseudo(id) {
        return [false, false];
    }
    [
        adjacent(core, id, false).is_some_and(|(_, previous)| on_new_line(core, previous, id)),
        adjacent(core, id, true).is_some_and(|(_, next)| on_new_line(core, id, next)),
    ]
}

fn on_new_line(core: &Core, before: NodeId, after: NodeId) -> bool {
    let (Some((_, last)), Some((first, _))) = (core.edge_frames(before), core.edge_frames(after))
    else {
        return false;
    };
    first.y + first.height / 2.0 > last.y + last.height
}
