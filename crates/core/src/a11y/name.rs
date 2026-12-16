use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};
use std::cell::OnceCell;

use crate::Core;
use crate::style::Display;
use crate::tree::{Element, Kind, NodeId, Tree, is_pseudo};

use super::role;

const BUDGET: usize = 20_000;

type Scoped = (Option<NodeId>, String);

pub struct Index {
    ids: HashMap<Scoped, NodeId>,
    labels: HashMap<Scoped, Vec<NodeId>>,
}

pub struct Names<'a> {
    pub core: &'a Core,
    pub tree: &'a Tree,
    index: OnceCell<Index>,
}

#[derive(Clone, Copy)]
struct Mode {
    root: NodeId,
    reference: bool,
    hidden_ok: bool,
    contents: bool,
}

struct Walk {
    visited: HashSet<NodeId>,
    budget: usize,
}

pub const KEPT_SPACE: char = '\u{1}';

pub fn normalize(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for word in text.split_ascii_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    if !out.contains(KEPT_SPACE) {
        return out;
    }
    let mut kept = String::with_capacity(out.len());
    for char in out.chars() {
        let char = if char == KEPT_SPACE { ' ' } else { char };
        if !(char == ' ' && kept.ends_with(' ')) {
            kept.push(char);
        }
    }
    if kept.trim_ascii().is_empty() {
        String::new()
    } else {
        kept
    }
}

pub fn has_text(value: Option<&str>) -> bool {
    value.is_some_and(|value| !value.trim_ascii().is_empty())
}

pub fn idrefs(value: &str) -> impl Iterator<Item = &str> {
    value.split_ascii_whitespace()
}

impl<'a> Names<'a> {
    pub fn new(core: &'a Core) -> Self {
        Self {
            core,
            tree: core.tree(),
            index: OnceCell::new(),
        }
    }

    pub fn index(&self) -> &Index {
        self.index.get_or_init(|| {
            let mut index = Index {
                ids: HashMap::default(),
                labels: HashMap::default(),
            };
            let mut stack = vec![(crate::tree::HTML, None)];
            while let Some((id, scope)) = stack.pop() {
                let element = self.tree.element(id);
                if let Some(element) = element {
                    if let Some(key) = &element.id {
                        index.ids.entry((scope, key.clone())).or_insert(id);
                    }
                    if element.tag == "label"
                        && let Some(target) = element.attr("for")
                    {
                        index
                            .labels
                            .entry((scope, target.to_owned()))
                            .or_default()
                            .push(id);
                    }
                }
                let start = stack.len();
                stack.extend(self.tree.dom_children(id).map(|child| (child, scope)));
                stack[start..].reverse();
                if let Some(root) = element.and_then(|element| element.shadow) {
                    stack.push((root, Some(root)));
                }
            }
            index
        })
    }

    fn scoped(&self, from: NodeId, key: &str) -> Scoped {
        (self.tree.scope_of(from), key.to_owned())
    }

    pub fn by_id(&self, from: NodeId, key: &str) -> Option<NodeId> {
        self.index().ids.get(&self.scoped(from, key)).copied()
    }

    pub fn refs(&self, id: NodeId, element: &Element, attr: &str) -> Vec<NodeId> {
        let explicit = element.attr(attr).is_some();
        if let Some(targets) = element.aria_elements(attr, !explicit) {
            return targets
                .iter()
                .copied()
                .filter(|&target| self.is_reachable(id, target, explicit))
                .collect();
        }
        element
            .aria(attr)
            .map(|value| {
                idrefs(value)
                    .filter_map(|key| self.by_id(id, key))
                    .collect()
            })
            .unwrap_or_default()
    }

    fn is_reachable(&self, from: NodeId, target: NodeId, scoped: bool) -> bool {
        if self.tree.get(target).is_none() || !self.tree.is_attached(target) {
            return false;
        }
        if !scoped {
            return true;
        }
        let root = self.tree.scope_of(target);
        let mut scope = self.tree.scope_of(from);
        loop {
            if scope == root {
                return true;
            }
            let Some(host) = scope.and_then(|scope| self.tree.host_of(scope)) else {
                return false;
            };
            scope = self.tree.scope_of(host);
        }
    }

    pub fn is_hidden(&self, id: NodeId) -> bool {
        let Some(element) = self.tree.element(id) else {
            return false;
        };
        if element.aria("aria-hidden") == Some("true") {
            return true;
        }
        self.core
            .style(id)
            .is_none_or(|style| style.display == Display::None || !style.shown())
    }

    pub fn is_hidden_deep(&self, id: NodeId) -> bool {
        if self.is_hidden(id) {
            return true;
        }
        let mut current = self.tree.get(id).and_then(|node| node.parent);
        while let Some(node) = current {
            let hidden = self
                .tree
                .element(node)
                .is_some_and(|element| element.aria("aria-hidden") == Some("true"))
                || self
                    .core
                    .style(node)
                    .is_none_or(|style| style.display == Display::None);
            if hidden {
                return true;
            }
            current = self.tree.get(node).and_then(|node| node.parent);
        }
        false
    }

    pub fn labels_of(&self, id: NodeId) -> Vec<NodeId> {
        let mut out = Vec::new();
        if let Some(key) = self
            .tree
            .element(id)
            .and_then(|element| element.id.as_deref())
            && let Some(labels) = self.index().labels.get(&self.scoped(id, key))
            && self.by_id(id, key) == Some(id)
        {
            out.extend(labels);
        }
        let mut current = self.tree.get(id).and_then(|node| node.parent);
        while let Some(ancestor) = current {
            if let Some(element) = self.tree.element(ancestor)
                && element.tag == "label"
            {
                if element.attr("for").is_none() && self.labeled_control(ancestor) == Some(id) {
                    out.push(ancestor);
                }
                break;
            }
            current = self.tree.get(ancestor).and_then(|node| node.parent);
        }
        out
    }

    pub fn control_of(&self, label: NodeId) -> Option<NodeId> {
        match self.tree.element(label)?.attr("for") {
            Some(key) => self
                .by_id(label, key)
                .filter(|&id| self.tree.element(id).is_some_and(is_labelable)),
            None => self.labeled_control(label),
        }
    }

    fn labeled_control(&self, label: NodeId) -> Option<NodeId> {
        let mut stack: Vec<NodeId> = self.tree.children(label).collect();
        stack.reverse();
        while let Some(id) = stack.pop() {
            if let Some(element) = self.tree.element(id) {
                if is_labelable(element) {
                    return Some(id);
                }
                let start = stack.len();
                stack.extend(self.tree.children(id));
                stack[start..].reverse();
            }
        }
        None
    }

    pub fn name(&self, id: NodeId, role: accesskit::Role, contents: bool) -> (String, NameSource) {
        let mut walk = Walk {
            visited: HashSet::default(),
            budget: BUDGET,
        };
        let mode = Mode {
            root: id,
            reference: false,
            hidden_ok: false,
            contents,
        };
        let mut source = NameSource::None;
        let text = normalize(&self.alternative(&mut walk, id, mode, Some(role), &mut source));
        if text.is_empty()
            && let Some(direction) = self.scroll_button_direction(id)
        {
            return (format!("Scroll {direction}"), NameSource::Value);
        }
        (text, source)
    }

    fn scroll_button_direction(&self, id: NodeId) -> Option<&'static str> {
        if !is_pseudo(id) {
            return None;
        }
        let pseudo = crate::tree::Pseudo::of_tag(&self.tree.element(id)?.tag)?;
        if !pseudo.is_button() {
            return None;
        }
        let style = self.core.style(self.tree.originating(id))?;
        let mask = crate::pseudo::button_mask(pseudo, style);
        let side =
            (0..4).find(|&side| mask & crate::select::ButtonArg::ALL[1 + side].bit() != 0)?;
        Some(["up", "right", "down", "left"][side])
    }

    pub fn content_text(&self, id: NodeId) -> String {
        let mut walk = Walk {
            visited: HashSet::from_iter([id]),
            budget: BUDGET,
        };
        let mode = Mode {
            root: id,
            reference: false,
            hidden_ok: false,
            contents: true,
        };
        normalize(&self.content(&mut walk, id, mode))
    }

    pub fn reference_text(&self, ids: &[NodeId]) -> String {
        let mut walk = Walk {
            visited: HashSet::default(),
            budget: BUDGET,
        };
        let mut parts = Vec::new();
        for &target in ids {
            let mode = Mode {
                root: target,
                reference: true,
                hidden_ok: self.is_hidden_deep(target),
                contents: true,
            };
            walk.visited.clear();
            let mut source = NameSource::None;
            parts.push(self.alternative(&mut walk, target, mode, None, &mut source));
        }
        normalize(&parts.join(" "))
    }

    fn alternative(
        &self,
        walk: &mut Walk,
        id: NodeId,
        mode: Mode,
        root_role: Option<accesskit::Role>,
        source: &mut NameSource,
    ) -> String {
        if walk.budget == 0 || !walk.visited.insert(id) {
            return String::new();
        }
        walk.budget -= 1;
        let node = self.tree.node(id);
        let element = match &node.kind {
            Kind::Text(text) => return self.text_of(id, text, mode.hidden_ok),
            Kind::Element(element) => element,
            _ => return String::new(),
        };
        let is_root = id == mode.root;
        if !mode.hidden_ok && self.is_hidden(id) {
            return String::new();
        }
        if !mode.reference {
            let targets = self.refs(id, element, "aria-labelledby");
            if !targets.is_empty() {
                let text = self.reference_text(&targets);
                if !text.is_empty() {
                    *source = NameSource::Related;
                    return text;
                }
            }
        }
        let role = root_role.or_else(|| quick_role(element));
        if (!is_root || mode.reference)
            && let Some(value) = self.embedded_value(id, element, role)
        {
            return value;
        }
        if let Some(label) = element
            .aria("aria-label")
            .filter(|label| has_text(Some(label)))
        {
            *source = NameSource::Attribute;
            return label.to_owned();
        }
        let presentational = if is_root {
            role.is_none()
        } else {
            matches!(
                role::explicit(element),
                Some(role::Explicit::Presentational)
            )
        };
        if !presentational
            && let Some(text) = self.native(walk, id, element, mode, source)
            && !text.trim_ascii().is_empty()
        {
            return text;
        }
        let from_content = if is_root && !mode.reference {
            mode.contents && role.is_some_and(role::allows_name_from_content)
        } else {
            is_root
                || mode.reference
                || role.is_none_or(|role| role::contributes_content(role, &element.tag))
        };
        if from_content {
            let text = self.content(walk, id, mode);
            if !text.trim_ascii().is_empty() {
                *source = NameSource::Contents;
                return text;
            }
        }
        if let Some(title) = element.attr("title").filter(|title| {
            is_root && has_text(Some(title)) && !role.is_some_and(role::prohibits_name)
        }) {
            *source = NameSource::Title;
            return title.to_owned();
        }
        if is_root
            && !mode.reference
            && matches!(element.tag.as_str(), "input" | "textarea")
            && let Some(placeholder) = element
                .attr("placeholder")
                .or_else(|| element.aria("aria-placeholder"))
                .filter(|text| has_text(Some(text)))
        {
            *source = NameSource::Placeholder;
            return placeholder.to_owned();
        }
        String::new()
    }

    fn text_of(&self, id: NodeId, text: &str, hidden_ok: bool) -> String {
        let parent = self.tree.get(id).and_then(|node| node.parent);
        let hidden = !hidden_ok
            && parent
                .and_then(|parent| self.core.style(parent))
                .is_some_and(|style| !style.shown());
        if hidden {
            return String::new();
        }
        match super::generated(self.core, self.tree, id) {
            super::Generated::Plain
                if is_pseudo(id) && !text.is_empty() && text.trim_ascii().is_empty() =>
            {
                KEPT_SPACE.to_string()
            }
            super::Generated::Plain => {
                let [starts_line, ends_line] = super::space::wrapped_edges(self.core, id);
                let text = if starts_line {
                    text.trim_ascii_start()
                } else {
                    text
                };
                if ends_line {
                    text.trim_ascii_end()
                } else {
                    text
                }
                .to_owned()
            }
            super::Generated::Alt(text) => text,
            super::Generated::Hidden | super::Generated::Unnamed => String::new(),
        }
    }

    fn content(&self, walk: &mut Walk, id: NodeId, mode: Mode) -> String {
        let mut out = String::new();
        for child in self.tree.children(id) {
            if child == mode.root && !mode.reference
                || self
                    .tree
                    .element(child)
                    .is_some_and(|element| element.tag == "::marker")
                || self.tree.is_first_letter(child)
            {
                continue;
            }
            let text = self.alternative(walk, child, mode, None, &mut NameSource::None);
            let block = self.tree.element(child).is_some_and(|element| {
                element.tag == "br"
                    || self.core.style(child).is_some_and(|style| {
                        matches!(
                            style.generated.content,
                            crate::generated::Content::Items(_, Some(_))
                        )
                    })
                    || self.core.style(child).is_some_and(|style| {
                        !matches!(
                            style.display,
                            Display::Inline | Display::Contents | Display::None
                        )
                    })
            });
            if block {
                out.push(' ');
                out.push_str(&text);
                out.push(' ');
            } else {
                out.push_str(&text);
            }
        }
        out
    }

    fn embedded_value(
        &self,
        id: NodeId,
        element: &Element,
        role: Option<accesskit::Role>,
    ) -> Option<String> {
        use accesskit::Role;
        let role = role?;
        if role::is_text_field(role) {
            return Some(text_value(self.tree, id, element)).filter(|value| !value.is_empty());
        }
        match role {
            Role::ComboBox | Role::ListBox if element.tag == "select" => Some(
                self.tree
                    .selected_options(id)
                    .iter()
                    .map(|&option| option_text(self.tree, option))
                    .collect::<Vec<_>>()
                    .join(" "),
            ),
            Role::ComboBox | Role::ListBox => None,
            Role::Slider | Role::SpinButton | Role::ScrollBar | Role::ProgressIndicator => element
                .aria("aria-valuetext")
                .map(str::to_owned)
                .or_else(|| element.aria("aria-valuenow").map(str::to_owned))
                .or_else(|| {
                    (element.tag == "input").then(|| {
                        super::range_of(element, role).map_or_else(String::new, |range| {
                            crate::values::serialize_number(range.now as f32)
                        })
                    })
                }),
            _ => None,
        }
    }

    fn native(
        &self,
        walk: &mut Walk,
        id: NodeId,
        element: &Element,
        mode: Mode,
        source: &mut NameSource,
    ) -> Option<String> {
        let tag = element.tag.as_str();
        let kind = (tag == "input").then(|| role::input_type(element));
        match kind.as_deref() {
            Some("button" | "submit" | "reset") => {
                let labels = self.label_text(walk, id, mode);
                if !labels.is_empty() {
                    *source = NameSource::Related;
                    return Some(labels);
                }
                *source = NameSource::Value;
                return Some(match element.attr("value") {
                    Some(value) => value.to_owned(),
                    None if kind.as_deref() == Some("submit") => "Submit".to_owned(),
                    None if kind.as_deref() == Some("reset") => "Reset".to_owned(),
                    None => String::new(),
                });
            }
            Some("file") => {
                let labels = self.label_text(walk, id, mode);
                if !labels.is_empty() {
                    *source = NameSource::Related;
                    return Some(labels);
                }
                *source = NameSource::Value;
                return Some(element.file_button().to_owned());
            }
            Some("image") => {
                *source = NameSource::Attribute;
                if let Some(text) = element
                    .attr("alt")
                    .or_else(|| element.attr("value"))
                    .filter(|text| !text.is_empty())
                {
                    return Some(text.to_owned());
                }
                if let Some(title) = element.attr("title").filter(|title| has_text(Some(title))) {
                    *source = NameSource::Title;
                    return Some(title.to_owned());
                }
                return Some("Submit".to_owned());
            }
            _ => {}
        }
        if is_labelable(element) {
            let labels = self.label_text(walk, id, mode);
            if !labels.trim_ascii().is_empty() {
                *source = NameSource::Related;
                return Some(labels);
            }
            return None;
        }
        match tag {
            "img" | "area" => {
                *source = NameSource::Attribute;
                element.attr("alt").map(str::to_owned)
            }
            "fieldset" => self.first_child_text(walk, id, "legend", mode, source),
            "table" => {
                let caption = self.first_child_text(walk, id, "caption", mode, source);
                if caption.is_some() {
                    *source = NameSource::Caption;
                }
                caption
            }
            _ if element.svg => self.first_child_text(
                walk,
                id,
                "title",
                Mode {
                    hidden_ok: true,
                    ..mode
                },
                source,
            ),
            "option" | "optgroup" => element
                .attr("label")
                .filter(|label| has_text(Some(label)))
                .map(str::to_owned),
            _ => None,
        }
    }

    fn label_text(&self, walk: &mut Walk, id: NodeId, mode: Mode) -> String {
        let mut parts = Vec::new();
        for label in self.labels_of(id) {
            if walk.visited.contains(&label) {
                continue;
            }
            let text = self.alternative(walk, label, mode, None, &mut NameSource::None);
            if !text.trim_ascii().is_empty() {
                parts.push(text);
            }
        }
        parts.join(" ")
    }

    fn first_child_text(
        &self,
        walk: &mut Walk,
        id: NodeId,
        tag: &str,
        mode: Mode,
        source: &mut NameSource,
    ) -> Option<String> {
        let child = self
            .tree
            .element_children(id)
            .find(|&child| self.tree.element(child).is_some_and(|e| e.tag == tag))?;
        *source = NameSource::Related;
        Some(self.alternative(walk, child, mode, None, &mut NameSource::None))
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[repr(u8)]
pub enum NameSource {
    #[default]
    None,
    Related,
    Attribute,
    Value,
    Contents,
    Title,
    Placeholder,
    Caption,
}

pub fn is_labelable(element: &Element) -> bool {
    match element.tag.as_str() {
        "input" => role::input_type(element) != "hidden",
        "button" | "meter" | "output" | "progress" | "select" | "textarea" => true,
        _ => false,
    }
}

pub fn quick_role(element: &Element) -> Option<accesskit::Role> {
    if let Some(role::Explicit::Role(role)) = role::explicit(element) {
        return Some(role);
    }
    let scope = role::Scope {
        sectioning: false,
        in_select: None,
        list_parent: true,
        table: true,
    };
    role::implicit(element, &scope)
}

pub fn text_value(tree: &Tree, id: NodeId, element: &Element) -> String {
    let value = match element.attr("value") {
        Some(value) => value.to_owned(),
        None if element.tag == "textarea" => tree.child_text(id),
        None => String::new(),
    };
    if element.tag == "input" && role::input_type(element) == "password" {
        "•".repeat(value.chars().count())
    } else {
        value
    }
}

pub fn text_content(tree: &Tree, id: NodeId) -> String {
    let mut out = String::new();
    let mut stack: Vec<NodeId> = tree.children(id).collect();
    stack.reverse();
    while let Some(node) = stack.pop() {
        match &tree.node(node).kind {
            Kind::Text(text) => out.push_str(text),
            Kind::Element(_) if !tree.is_first_letter(node) => {
                let start = stack.len();
                stack.extend(tree.children(node));
                stack[start..].reverse();
            }
            _ => {}
        }
    }
    out
}

pub fn option_text(tree: &Tree, option: NodeId) -> String {
    if let Some(label) = tree
        .element(option)
        .and_then(|element| element.attr("label"))
        .filter(|label| has_text(Some(label)))
    {
        return normalize(label);
    }
    let mut out = String::new();
    let mut stack = vec![option];
    while let Some(id) = stack.pop() {
        match &tree.node(id).kind {
            Kind::Text(text) => out.push_str(text),
            Kind::Element(_) if !tree.is_first_letter(id) => {
                let start = stack.len();
                stack.extend(tree.children(id));
                stack[start..].reverse();
            }
            _ => {}
        }
    }
    normalize(&out)
}
