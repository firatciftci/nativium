use crate::style::Profile;

pub type NodeId = u32;

pub const HTML: NodeId = 0;
pub const BODY: NodeId = 1;
pub const PSEUDO: NodeId = 0x4000_0000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Pseudo {
    Marker,
    Before,
    After,
    Backdrop,
    ScrollMarkerGroup,
    ScrollButtonBlockStart,
    ScrollButtonInlineStart,
    ScrollButtonInlineEnd,
    ScrollButtonBlockEnd,
    ScrollMarker,
    ColumnMarker,
}

impl Pseudo {
    pub const ALL: [Self; 11] = [
        Self::Marker,
        Self::Before,
        Self::After,
        Self::Backdrop,
        Self::ScrollMarkerGroup,
        Self::ScrollButtonBlockStart,
        Self::ScrollButtonInlineStart,
        Self::ScrollButtonInlineEnd,
        Self::ScrollButtonBlockEnd,
        Self::ScrollMarker,
        Self::ColumnMarker,
    ];

    pub const BUTTONS: [Self; 4] = [
        Self::ScrollButtonBlockStart,
        Self::ScrollButtonInlineStart,
        Self::ScrollButtonInlineEnd,
        Self::ScrollButtonBlockEnd,
    ];

    pub fn tag(self) -> &'static str {
        match self {
            Self::Marker => "::marker",
            Self::Before => "::before",
            Self::After => "::after",
            Self::Backdrop => "::backdrop",
            Self::ScrollMarkerGroup => "::scroll-marker-group",
            Self::ScrollButtonBlockStart => "::scroll-button(block-start)",
            Self::ScrollButtonInlineStart => "::scroll-button(inline-start)",
            Self::ScrollButtonInlineEnd => "::scroll-button(inline-end)",
            Self::ScrollButtonBlockEnd => "::scroll-button(block-end)",
            Self::ScrollMarker => "::scroll-marker",
            Self::ColumnMarker => "::column::scroll-marker",
        }
    }

    pub fn of_tag(tag: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|pseudo| pseudo.tag() == tag)
    }

    pub fn is_leading(self) -> bool {
        matches!(self, Self::Marker | Self::Before | Self::Backdrop)
    }

    pub fn is_hoisted(self) -> bool {
        matches!(
            self,
            Self::ScrollMarkerGroup
                | Self::ScrollButtonBlockStart
                | Self::ScrollButtonInlineStart
                | Self::ScrollButtonInlineEnd
                | Self::ScrollButtonBlockEnd
                | Self::ScrollMarker
                | Self::ColumnMarker
        )
    }

    pub fn is_button(self) -> bool {
        Self::BUTTONS.contains(&self)
    }
}

pub const FIRST_LETTER: &str = "::first-letter";
pub const FIRST_LINE: &str = "::first-line";
pub const GENERATED_IMAGE: &str = "::image";

pub fn shows_generated_image(element: &Element) -> bool {
    !element.svg && (!element.tag.starts_with("::") || element.tag == GENERATED_IMAGE)
}

pub fn is_pseudo(id: NodeId) -> bool {
    id & PSEUDO != 0
}

#[derive(Debug, Clone, Default)]
pub struct NodeVec<T> {
    real: Vec<T>,
    pseudo: Vec<T>,
}

impl<T: Clone> NodeVec<T> {
    pub fn new() -> Self {
        Self {
            real: Vec::new(),
            pseudo: Vec::new(),
        }
    }

    pub fn ensure(&mut self, tree: &Tree, fill: T) {
        if self.real.len() < tree.nodes.len() {
            self.real.resize(tree.nodes.len(), fill.clone());
        }
        if self.pseudo.len() < tree.pseudo.len() {
            self.pseudo.resize(tree.pseudo.len(), fill);
        }
    }

    pub fn get(&self, id: NodeId) -> Option<&T> {
        if is_pseudo(id) {
            self.pseudo.get((id & !PSEUDO) as usize)
        } else {
            self.real.get(id as usize)
        }
    }

    pub fn get_mut(&mut self, id: NodeId) -> Option<&mut T> {
        if is_pseudo(id) {
            self.pseudo.get_mut((id & !PSEUDO) as usize)
        } else {
            self.real.get_mut(id as usize)
        }
    }

    pub fn clear(&mut self) {
        self.real.clear();
        self.pseudo.clear();
    }
}

impl<T: Clone> std::ops::Index<NodeId> for NodeVec<T> {
    type Output = T;

    fn index(&self, id: NodeId) -> &T {
        self.get(id).expect("node out of range")
    }
}

impl<T: Clone> std::ops::IndexMut<NodeId> for NodeVec<T> {
    fn index_mut(&mut self, id: NodeId) -> &mut T {
        self.get_mut(id).expect("node out of range")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct State(pub u32);

impl State {
    pub const HOVER: u32 = 1;
    pub const ACTIVE: u32 = 2;
    pub const FOCUS: u32 = 4;
    pub const FOCUS_VISIBLE: u32 = 8;
    pub const VALID: u32 = 16;
    pub const INVALID: u32 = 32;
    pub const USER_VALIDITY: u32 = 64;
    pub const IN_RANGE: u32 = 128;
    pub const OUT_OF_RANGE: u32 = 256;
    pub const CONTEXT_MENU: u32 = 512;
    pub const UNDEFINED: u32 = 1024;
    pub const MODAL: u32 = 2048;
    pub const POPOVER_OPEN: u32 = 4096;
    pub const INDETERMINATE: u32 = 8192;
    pub const REPORTED_INVALID: u32 = 16384;
    pub const SELECTED: u32 = 32768;
    pub const EXPANDED: u32 = 65536;
    pub const DOCUMENT_ROOT: u32 = 131072;
    pub const GRANTED: u32 = 262144;
    pub const QUIRKS: u32 = 524288;
    pub const LIMITED_QUIRKS: u32 = 1048576;
    pub const FULLSCREEN: u32 = 2097152;
    pub const TARGET_CURRENT: u32 = 4194304;
    pub const TARGET_BEFORE: u32 = 8388608;
    pub const TARGET_AFTER: u32 = 16777216;
    pub const DISABLED: u32 = 33554432;
    pub const TARGET: u32 = 67108864;
    pub const CLICK_LISTENER: u32 = 134217728;
    pub const AUTOFILL: u32 = 268435456;
    pub const FORM_ASSOCIATED: u32 = 536870912;

    pub fn has(self, flag: u32) -> bool {
        self.0 & flag != 0
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Natural {
    pub size: (f32, f32),
    pub intrinsic: Option<crate::svg_image::Intrinsic>,
    pub orientation: u8,
}

#[derive(Debug, Clone)]
pub struct Element {
    pub tag: String,
    pub id: Option<String>,
    pub classes: Vec<String>,
    pub attrs: Vec<(String, String)>,
    pub style_attr: String,
    pub state: State,
    pub natural: Option<Box<Natural>>,
    pub broken: bool,
    pub label: Option<Box<str>>,
    pub svg: bool,
    pub namespace: Namespace,
    pub shadow: Option<NodeId>,
    pub assigned: Vec<NodeId>,
    pub states: Vec<String>,
    pub aria_defaults: Option<Box<Vec<(String, String)>>>,
    pub aria_elements: Option<Box<AriaElements>>,
}

#[derive(Debug, Clone, Default)]
pub struct AriaElements {
    pub explicit: Vec<(String, Vec<NodeId>)>,
    pub defaults: Vec<(String, Vec<NodeId>)>,
}

pub const NO_FILE: &str = "No file chosen";
pub const APPLE_NO_FILE: &str = "no file selected";
pub const APPLE_NO_FILES: &str = "no files selected";

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum LabeledInput {
    Submit,
    Reset,
    Button,
    File,
    Temporal,
}

pub const CHOOSER_SAMPLE: char = '\u{1e}';
pub const CHOOSER_DIGIT: char = '\u{1f}';

pub const HTML_NAMESPACE: &str = "http://www.w3.org/1999/xhtml";
pub const SVG_NAMESPACE: &str = "http://www.w3.org/2000/svg";
pub const MATHML_NAMESPACE: &str = "http://www.w3.org/1998/Math/MathML";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Namespace {
    Html,
    Svg,
    MathMl,
    Other(u32),
}

impl Element {
    pub fn new(tag: &str) -> Self {
        Self::in_namespace(&tag.to_ascii_lowercase(), Namespace::Html)
    }

    pub fn in_namespace(tag: &str, namespace: Namespace) -> Self {
        Self {
            svg: namespace == Namespace::Svg,
            namespace,
            tag: tag.to_owned(),
            id: None,
            classes: Vec::new(),
            attrs: Vec::new(),
            style_attr: String::new(),
            state: State::default(),
            natural: None,
            broken: false,
            label: None,
            shadow: None,
            assigned: Vec::new(),
            states: Vec::new(),
            aria_defaults: None,
            aria_elements: None,
        }
    }

    pub fn natural_size(&self, style: &crate::style::ComputedStyle) -> Option<(f32, f32)> {
        self.natural.as_ref().map(|natural| {
            let (width, height) = if self.unoriented(style) >= 5 {
                (natural.size.1, natural.size.0)
            } else {
                natural.size
            };
            (width * style.effective_zoom, height * style.effective_zoom)
        })
    }

    pub fn unoriented(&self, style: &crate::style::ComputedStyle) -> u8 {
        match &self.natural {
            Some(natural) if style.svg.image_orientation == 1 && natural.orientation > 1 => {
                natural.orientation
            }
            _ => 0,
        }
    }

    pub fn intrinsic(&self) -> Option<crate::svg_image::Intrinsic> {
        self.natural.as_ref().and_then(|natural| natural.intrinsic)
    }

    pub fn display_size(&self) -> u32 {
        let size = self
            .attr("size")
            .and_then(|size| {
                size.trim_matches(|c: char| c.is_ascii_whitespace())
                    .parse::<u32>()
                    .ok()
            })
            .filter(|&size| size > 0);
        size.unwrap_or(if self.attr("multiple").is_some() {
            4
        } else {
            1
        })
    }

    pub fn is_checkable(&self) -> bool {
        self.tag == "input"
            && !self.svg
            && self.attr("type").is_some_and(|kind| {
                kind.eq_ignore_ascii_case("checkbox") || kind.eq_ignore_ascii_case("radio")
            })
    }

    pub fn can_be_disabled(&self) -> bool {
        self.state.has(State::FORM_ASSOCIATED)
            || matches!(
                &*self.tag,
                "button" | "input" | "select" | "textarea" | "fieldset" | "optgroup" | "option"
            )
    }

    pub fn is_menu_list(&self) -> bool {
        self.tag == "select"
            && !self.svg
            && self.attr("multiple").is_none()
            && self.display_size() <= 1
    }

    pub fn labeled_input(&self) -> Option<LabeledInput> {
        if self.tag != "input" || self.svg {
            return None;
        }
        match self.attr("type")?.to_ascii_lowercase().as_str() {
            "submit" => Some(LabeledInput::Submit),
            "reset" => Some(LabeledInput::Reset),
            "button" => Some(LabeledInput::Button),
            "file" => Some(LabeledInput::File),
            "date" | "datetime-local" | "month" | "time" | "week" => Some(LabeledInput::Temporal),
            _ => None,
        }
    }

    pub fn is_switch(&self) -> bool {
        self.tag == "input"
            && !self.svg
            && self.attr("switch").is_some()
            && self
                .attr("type")
                .is_some_and(|kind| kind.eq_ignore_ascii_case("checkbox"))
    }

    pub fn chooser_text(&self) -> &str {
        let label = self.label.as_deref().unwrap_or_default();
        label.split(CHOOSER_SAMPLE).next().unwrap_or_default()
    }

    pub fn no_file(&self, profile: Profile) -> &'static str {
        match profile {
            Profile::Ios if self.attr("multiple").is_some() => APPLE_NO_FILES,
            Profile::Ios => APPLE_NO_FILE,
            Profile::Android => NO_FILE,
        }
    }

    pub fn file_status(&self, profile: Profile) -> &str {
        self.label
            .as_deref()
            .unwrap_or_else(|| self.no_file(profile))
    }

    pub fn file_button(&self) -> &'static str {
        if self.attr("multiple").is_some() {
            "Choose Files"
        } else {
            "Choose File"
        }
    }

    pub fn button_label(&self) -> &str {
        match (self.attr("value"), self.labeled_input()) {
            (Some(value), _) => value,
            (None, Some(LabeledInput::Submit)) => "Submit",
            (None, Some(LabeledInput::Reset)) => "Reset",
            _ => "",
        }
    }

    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }

    pub fn aria(&self, name: &str) -> Option<&str> {
        self.attr(name).or_else(|| {
            self.aria_defaults
                .iter()
                .flat_map(|defaults| defaults.iter())
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.as_str())
        })
    }

    pub fn aria_elements(&self, name: &str, defaults: bool) -> Option<&[NodeId]> {
        let elements = self.aria_elements.as_deref()?;
        let lists = if defaults {
            &elements.defaults
        } else {
            &elements.explicit
        };
        lists
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, targets)| targets.as_slice())
    }

    pub fn set_attr(&mut self, name: &str, value: &str) {
        match name {
            "class" => {
                self.classes = value.split_ascii_whitespace().map(str::to_owned).collect();
            }
            "id" => self.id = Some(value.to_owned()),
            "style" => self.style_attr = value.to_owned(),
            _ => {}
        }
        if let Some(entry) = self.attrs.iter_mut().find(|(key, _)| key == name) {
            entry.1 = value.to_owned();
        } else {
            self.attrs.push((name.to_owned(), value.to_owned()));
        }
    }

    pub fn remove_attr(&mut self, name: &str) {
        match name {
            "class" => self.classes.clear(),
            "id" => self.id = None,
            "style" => self.style_attr.clear(),
            _ => {}
        }
        self.attrs.retain(|(key, _)| key != name);
    }
}

#[derive(Debug, Clone)]
pub enum Kind {
    Element(Box<Element>),
    Text(String),
    Comment,
    Fragment,
}

#[derive(Debug, Clone)]
pub struct Node {
    pub kind: Kind,
    pub parent: Option<NodeId>,
    pub first_child: Option<NodeId>,
    pub last_child: Option<NodeId>,
    pub prev: Option<NodeId>,
    pub next: Option<NodeId>,
    pub dom: Links,
    pub slot: Option<NodeId>,
    pub host: Option<NodeId>,
    pub anchors: std::cell::Cell<u8>,
    pub positional: std::cell::Cell<u8>,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Links {
    pub parent: Option<NodeId>,
    pub first: Option<NodeId>,
    pub last: Option<NodeId>,
    pub prev: Option<NodeId>,
    pub next: Option<NodeId>,
}

pub const ANCHORS_HAS: u8 = 1;
pub const ANCHORS_HAS_NON_SUBJECT: u8 = 2;

pub const POSITIONAL_ALL: u8 = 1;
pub const POSITIONAL_LATER: u8 = 2;
pub const POSITIONAL_EDGE: u8 = 4;

impl Node {
    fn new(kind: Kind) -> Self {
        Self {
            kind,
            parent: None,
            first_child: None,
            last_child: None,
            prev: None,
            next: None,
            dom: Links::default(),
            slot: None,
            host: None,
            anchors: std::cell::Cell::new(0),
            positional: std::cell::Cell::new(0),
        }
    }

    pub fn element(&self) -> Option<&Element> {
        match &self.kind {
            Kind::Element(element) => Some(element),
            _ => None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Tree {
    nodes: Vec<Option<Node>>,
    pseudo: Vec<Option<Node>>,
    vacant: Vec<NodeId>,
    retired: Vec<NodeId>,
    reflow: Vec<NodeId>,
    shadows: u32,
    frames: Vec<NodeId>,
    namespaces: Vec<String>,
    pub transitions: Vec<Transition>,
}

#[derive(Debug, Clone)]
pub struct Transition {
    pub scope: NodeId,
    pub types: Vec<String>,
    pub names: Vec<(String, Vec<String>)>,
}

impl Default for Tree {
    fn default() -> Self {
        Self::new()
    }
}

impl Tree {
    pub fn new() -> Self {
        let mut tree = Self {
            nodes: Vec::new(),
            pseudo: Vec::new(),
            vacant: Vec::new(),
            retired: Vec::new(),
            reflow: Vec::new(),
            shadows: 0,
            frames: Vec::new(),
            namespaces: Vec::new(),
            transitions: Vec::new(),
        };
        tree.create(HTML, Kind::Element(Box::new(Element::new("html"))));
        tree.create(BODY, Kind::Element(Box::new(Element::new("body"))));
        tree.insert(HTML, BODY, None);
        tree
    }

    pub fn create(&mut self, id: NodeId, kind: Kind) {
        let index = id as usize;
        if self.nodes.len() <= index {
            self.nodes.resize(index + 1, None);
        }
        if self.get(id).is_some() {
            self.detach(id);
        }
        self.nodes[index] = Some(Node::new(kind));
    }

    pub fn get(&self, id: NodeId) -> Option<&Node> {
        if is_pseudo(id) {
            return self
                .pseudo
                .get((id & !PSEUDO) as usize)
                .and_then(Option::as_ref);
        }
        self.nodes.get(id as usize).and_then(Option::as_ref)
    }

    pub fn get_mut(&mut self, id: NodeId) -> Option<&mut Node> {
        if is_pseudo(id) {
            return self
                .pseudo
                .get_mut((id & !PSEUDO) as usize)
                .and_then(Option::as_mut);
        }
        self.nodes.get_mut(id as usize).and_then(Option::as_mut)
    }

    fn slot(&mut self, id: NodeId) -> &mut Option<Node> {
        if is_pseudo(id) {
            &mut self.pseudo[(id & !PSEUDO) as usize]
        } else {
            &mut self.nodes[id as usize]
        }
    }

    pub fn recycle(&mut self) {
        self.vacant.append(&mut self.retired);
    }

    pub fn create_pseudo(&mut self, kind: Kind) -> NodeId {
        let id = self.vacant.pop().unwrap_or_else(|| {
            self.pseudo.push(None);
            PSEUDO | (self.pseudo.len() - 1) as NodeId
        });
        *self.slot(id) = Some(Node::new(kind));
        id
    }

    pub fn is_button(&self, id: NodeId) -> bool {
        let Some(element) = self.element(id) else {
            return false;
        };
        match element.tag.as_str() {
            "button" => true,
            "input" => matches!(
                element.labeled_input(),
                Some(LabeledInput::Submit | LabeledInput::Reset | LabeledInput::Button)
            ),
            "::before" => self
                .node(id)
                .parent
                .and_then(|parent| self.element(parent))
                .is_some_and(|parent| parent.labeled_input() == Some(LabeledInput::File)),
            _ => false,
        }
    }

    pub fn pseudo(&self, id: NodeId, pseudo: Pseudo) -> Option<NodeId> {
        let node = self.get(id)?;
        let is_kind = |child: NodeId| {
            self.element(child)
                .is_some_and(|element| *element.tag == *pseudo.tag())
        };
        if pseudo.is_leading() {
            let second = node.first_child.and_then(|first| self.node(first).next);
            return [
                node.first_child,
                second,
                second.and_then(|second| self.node(second).next),
            ]
            .into_iter()
            .flatten()
            .find(|&child| is_pseudo(child) && is_kind(child));
        }
        std::iter::successors(node.last_child, |&child| self.node(child).prev)
            .take_while(|&child| self.is_trailing(child))
            .find(|&child| is_kind(child))
    }

    pub fn pseudos(&self, id: NodeId, pseudo: Pseudo) -> Vec<NodeId> {
        let Some(node) = self.get(id) else {
            return Vec::new();
        };
        let mut found: Vec<NodeId> =
            std::iter::successors(node.last_child, |&child| self.node(child).prev)
                .take_while(|&child| self.is_trailing(child))
                .filter(|&child| {
                    self.element(child)
                        .is_some_and(|element| *element.tag == *pseudo.tag())
                })
                .collect();
        found.reverse();
        found
    }

    fn is_trailing(&self, child: NodeId) -> bool {
        is_pseudo(child)
            && self
                .element(child)
                .and_then(|element| Pseudo::of_tag(&element.tag))
                .is_some_and(|pseudo| !pseudo.is_leading())
    }

    pub fn trailing(&self, id: NodeId) -> Option<NodeId> {
        std::iter::successors(self.get(id)?.last_child, |&child| self.node(child).prev)
            .take_while(|&child| self.is_trailing(child))
            .last()
    }

    pub fn is_text_slot(&self, id: NodeId) -> bool {
        !is_pseudo(id)
            || self
                .element(id)
                .is_none_or(|element| element.tag != FIRST_LETTER && element.tag != GENERATED_IMAGE)
    }

    pub fn is_first_letter(&self, id: NodeId) -> bool {
        is_pseudo(id)
            && self
                .element(id)
                .is_some_and(|element| element.tag == FIRST_LETTER)
    }

    pub fn originating(&self, id: NodeId) -> NodeId {
        let mut current = id;
        while is_pseudo(current) {
            match self.get(current).and_then(|node| node.parent) {
                Some(parent) => current = parent,
                None => break,
            }
        }
        current
    }

    pub fn node(&self, id: NodeId) -> &Node {
        self.get(id).expect("unknown node")
    }

    fn node_mut(&mut self, id: NodeId) -> &mut Node {
        self.get_mut(id).expect("unknown node")
    }

    pub fn element(&self, id: NodeId) -> Option<&Element> {
        self.get(id).and_then(Node::element)
    }

    pub fn is_disabled(&self, id: NodeId) -> bool {
        let Some(element) = self.element(id) else {
            return false;
        };
        let parent = self.node(id).parent.and_then(|parent| self.element(parent));
        element.can_be_disabled()
            && (element.attr("disabled").is_some()
                || match &*element.tag {
                    "option" => parent.is_some_and(|parent| {
                        parent.tag == "optgroup" && parent.attr("disabled").is_some()
                    }),
                    "optgroup" => false,
                    _ => self.in_disabled_fieldset(id),
                })
    }

    pub fn options(&self, select: NodeId) -> Vec<NodeId> {
        let mut out = Vec::new();
        let mut stack: Vec<NodeId> = self.element_children(select).collect();
        stack.reverse();
        while let Some(id) = stack.pop() {
            let Some(element) = self.element(id) else {
                continue;
            };
            match element.tag.as_str() {
                "option" => out.push(id),
                "select" | "datalist" => {}
                _ => {
                    let start = stack.len();
                    stack.extend(self.element_children(id));
                    stack[start..].reverse();
                }
            }
        }
        out
    }

    pub fn selected_options(&self, select: NodeId) -> Vec<NodeId> {
        self.options(select)
            .into_iter()
            .filter(|&option| self.is_selected(option))
            .collect()
    }

    pub fn is_selected(&self, option: NodeId) -> bool {
        self.element(option)
            .is_some_and(|element| element.state.has(State::SELECTED))
    }

    pub fn option_label(&self, option: NodeId) -> String {
        if let Some(label) = self
            .element(option)
            .and_then(|element| element.attr("label"))
            .filter(|label| !label.is_empty())
        {
            return label.to_owned();
        }
        let mut text = String::new();
        let mut stack: Vec<NodeId> = self.children(option).collect();
        stack.reverse();
        while let Some(id) = stack.pop() {
            match &self.node(id).kind {
                Kind::Text(value) => text.push_str(value),
                Kind::Element(element) if element.tag != "script" && !element.svg => {
                    let start = stack.len();
                    stack.extend(self.children(id).filter(|&child| !is_pseudo(child)));
                    stack[start..].reverse();
                }
                _ => {}
            }
        }
        text.split(|c: char| c.is_ascii_whitespace())
            .filter(|word| !word.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn in_disabled_fieldset(&self, id: NodeId) -> bool {
        let mut child = id;
        while let Some(parent) = self.node(child).parent {
            if self.element(parent).is_some_and(|element| {
                element.tag == "fieldset" && element.attr("disabled").is_some()
            }) && self.element_children(parent).find(|&legend| {
                self.element(legend)
                    .is_some_and(|element| element.tag == "legend")
            }) != Some(child)
            {
                return true;
            }
            child = parent;
        }
        false
    }

    pub fn element_mut(&mut self, id: NodeId) -> Option<&mut Element> {
        match self.get_mut(id).map(|node| &mut node.kind) {
            Some(Kind::Element(element)) => Some(element),
            _ => None,
        }
    }

    fn unlink_flat(&mut self, id: NodeId) {
        let (parent, prev, next) = {
            let node = self.node(id);
            (node.parent, node.prev, node.next)
        };
        let Some(parent) = parent else { return };
        match prev {
            Some(prev) => self.node_mut(prev).next = next,
            None => self.node_mut(parent).first_child = next,
        }
        match next {
            Some(next) => self.node_mut(next).prev = prev,
            None => self.node_mut(parent).last_child = prev,
        }
        let node = self.node_mut(id);
        node.parent = None;
        node.prev = None;
        node.next = None;
    }

    fn unassign(&mut self, id: NodeId) {
        let Some(slot) = self.node_mut(id).slot.take() else {
            return;
        };
        if let Some(element) = self.element_mut(slot) {
            element.assigned.retain(|&node| node != id);
            self.reflow.push(slot);
        }
    }

    pub fn detach(&mut self, id: NodeId) {
        self.unassign(id);
        let Links {
            parent, prev, next, ..
        } = self.node(id).dom;
        if let Some(parent) = parent {
            match prev {
                Some(prev) => self.node_mut(prev).dom.next = next,
                None => self.node_mut(parent).dom.first = next,
            }
            match next {
                Some(next) => self.node_mut(next).dom.prev = prev,
                None => self.node_mut(parent).dom.last = prev,
            }
            let links = &mut self.node_mut(id).dom;
            links.parent = None;
            links.prev = None;
            links.next = None;
        }
        self.unlink_flat(id);
    }

    pub fn insert(&mut self, parent: NodeId, child: NodeId, anchor: Option<NodeId>) {
        if self.is_fragment(child) {
            while let Some(first) = self.node(child).dom.first {
                self.insert(parent, first, anchor);
            }
            return;
        }
        self.detach(child);
        let prev = match anchor {
            Some(anchor) => self.node(anchor).dom.prev,
            None => self.node(parent).dom.last,
        };
        assert!(
            prev != Some(child) && anchor != Some(child),
            "node {child} cannot be inserted next to itself"
        );
        {
            let links = &mut self.node_mut(child).dom;
            links.parent = Some(parent);
            links.prev = prev;
            links.next = anchor;
        }
        match prev {
            Some(prev) => self.node_mut(prev).dom.next = Some(child),
            None => self.node_mut(parent).dom.first = Some(child),
        }
        match anchor {
            Some(anchor) => self.node_mut(anchor).dom.prev = Some(child),
            None => self.node_mut(parent).dom.last = Some(child),
        }
        if let Some(target) = self.flat_target(parent) {
            let anchor = anchor.or_else(|| self.trailing(target));
            self.link_flat(target, child, anchor);
        }
    }

    pub fn insert_flat(&mut self, parent: NodeId, child: NodeId, anchor: Option<NodeId>) {
        let anchor = match anchor {
            None if !is_pseudo(child) => self.trailing(parent),
            anchor => anchor,
        };
        self.link_flat(parent, child, anchor);
    }

    fn link_flat(&mut self, parent: NodeId, child: NodeId, anchor: Option<NodeId>) {
        self.unlink_flat(child);
        let prev = match anchor {
            Some(anchor) => self.node(anchor).prev,
            None => self.node(parent).last_child,
        };
        {
            let node = self.node_mut(child);
            node.parent = Some(parent);
            node.prev = prev;
            node.next = anchor;
        }
        match prev {
            Some(prev) => self.node_mut(prev).next = Some(child),
            None => self.node_mut(parent).first_child = Some(child),
        }
        match anchor {
            Some(anchor) => self.node_mut(anchor).prev = Some(child),
            None => self.node_mut(parent).last_child = Some(child),
        }
    }

    pub fn is_fragment(&self, id: NodeId) -> bool {
        let node = self.node(id);
        matches!(node.kind, Kind::Fragment) && node.host.is_none()
    }

    pub fn is_shadow_root(&self, id: NodeId) -> bool {
        self.get(id).is_some_and(|node| node.host.is_some())
    }

    pub fn flat_target(&self, parent: NodeId) -> Option<NodeId> {
        let node = self.node(parent);
        if node.host.is_some() {
            return node.host;
        }
        match &node.kind {
            Kind::Element(element) if element.shadow.is_some() || !element.assigned.is_empty() => {
                None
            }
            _ => Some(parent),
        }
    }

    pub fn attach_shadow(&mut self, host: NodeId, root: NodeId) {
        self.create(root, Kind::Fragment);
        self.node_mut(root).host = Some(host);
        self.shadows += 1;
        if let Some(element) = self.element_mut(host) {
            element.shadow = Some(root);
        }
        self.reflow.push(host);
    }

    pub fn attach_frame(&mut self, host: NodeId, root: Option<NodeId>) {
        let previous = self.element(host).and_then(|element| element.shadow);
        if previous == root {
            return;
        }
        if let Some(previous) = previous.filter(|previous| self.frames.contains(previous)) {
            self.frames.retain(|&frame| frame != previous);
            self.node_mut(previous).host = None;
            self.shadows -= 1;
        }
        if let Some(root) = root {
            if self.get(root).is_none() {
                self.create(root, Kind::Fragment);
            }
            self.node_mut(root).host = Some(host);
            self.frames.push(root);
            self.shadows += 1;
        }
        if let Some(element) = self.element_mut(host) {
            element.shadow = root;
        }
        self.reflow.push(host);
    }

    pub fn is_document_root(&self, id: NodeId) -> bool {
        self.element(id)
            .is_some_and(|element| element.state.has(State::DOCUMENT_ROOT))
    }

    pub fn document_mode(&self, root: NodeId) -> crate::style::Mode {
        mode_of_state(
            self.document_element(root)
                .and_then(|html| self.element(html))
                .map(|element| element.state),
        )
    }

    pub fn document_element(&self, root: NodeId) -> Option<NodeId> {
        self.element_children(root)
            .chain(
                self.node(root)
                    .host
                    .into_iter()
                    .flat_map(|host| self.element_children(host)),
            )
            .find(|&child| {
                self.element(child)
                    .is_some_and(|element| element.state.has(State::DOCUMENT_ROOT))
            })
    }

    pub fn mode_of(&self, id: NodeId) -> crate::style::Mode {
        if self.frames.is_empty() {
            return crate::style::Mode::NoQuirks;
        }
        if self.is_frame_root(id) {
            return self.document_mode(id);
        }
        let state = std::iter::successors(Some(id), |&node| self.node(node).parent)
            .take_while(|&node| node != HTML)
            .filter_map(|node| self.element(node))
            .map(|element| element.state)
            .find(|state| state.has(State::DOCUMENT_ROOT));
        mode_of_state(state)
    }

    pub fn has_frames(&self) -> bool {
        !self.frames.is_empty()
    }

    pub fn is_frame_root(&self, id: NodeId) -> bool {
        self.frames.contains(&id)
    }

    pub fn assign(&mut self, slot: NodeId, nodes: Vec<NodeId>) {
        let previous = self
            .element_mut(slot)
            .map(|element| std::mem::take(&mut element.assigned))
            .unwrap_or_default();
        for node in previous {
            if let Some(node) = self.get_mut(node) {
                node.slot = None;
            }
        }
        for &node in &nodes {
            self.unassign(node);
            self.node_mut(node).slot = Some(slot);
        }
        if let Some(element) = self.element_mut(slot) {
            element.assigned = nodes;
        }
        self.reflow.push(slot);
    }

    pub fn take_reflow(&mut self) -> Vec<NodeId> {
        let mut pending = std::mem::take(&mut self.reflow);
        pending.sort_unstable();
        pending.dedup();
        pending.retain(|&id| self.get(id).is_some());
        pending
    }

    pub fn reflat(&mut self, id: NodeId) -> Vec<NodeId> {
        let current: Vec<NodeId> = self.children(id).collect();
        let (mut before, mut after) = (Vec::new(), Vec::new());
        for &child in &current {
            if !is_pseudo(child) {
                continue;
            }
            if self.is_trailing(child) {
                after.push(child);
            } else {
                before.push(child);
            }
        }
        let content: Vec<NodeId> = match self.element(id) {
            Some(element) if element.shadow.is_some() => {
                self.dom_children(element.shadow.unwrap_or(id)).collect()
            }
            Some(element) if !element.assigned.is_empty() => element.assigned.clone(),
            _ => self.dom_children(id).collect(),
        };
        for child in current {
            self.unlink_flat(child);
        }
        let mut touched = Vec::new();
        for child in before.into_iter().chain(content).chain(after) {
            if let Some(old) = self.node(child).parent {
                touched.push(old);
            }
            self.link_flat(id, child, None);
        }
        touched
    }

    pub fn dom_parent(&self, id: NodeId) -> Option<NodeId> {
        self.node(id).dom.parent
    }

    pub fn dom_children(&self, id: NodeId) -> DomChildren<'_> {
        DomChildren {
            tree: self,
            next: self.node(id).dom.first,
        }
    }

    pub fn dom_element_children(&self, id: NodeId) -> impl Iterator<Item = NodeId> + '_ {
        self.dom_children(id)
            .filter(|&child| self.element(child).is_some())
    }

    pub fn containing_root(&self, id: NodeId) -> Option<NodeId> {
        let mut current = id;
        while let Some(parent) = self.node(current).dom.parent {
            current = parent;
        }
        self.is_shadow_root(current).then_some(current)
    }

    pub fn has_shadows(&self) -> bool {
        self.shadows > 0
    }

    pub fn scope_of(&self, id: NodeId) -> Option<NodeId> {
        if self.shadows == 0 {
            return None;
        }
        self.containing_root(id)
    }

    pub fn scope_depth(&self, scope: Option<NodeId>) -> u32 {
        let mut depth = 0;
        let mut current = scope;
        while let Some(root) = current {
            depth += 1;
            current = self
                .host_of(root)
                .and_then(|host| self.containing_root(host));
        }
        depth
    }

    pub fn host_of(&self, root: NodeId) -> Option<NodeId> {
        self.get(root).and_then(|node| node.host)
    }

    pub fn flat_parent(&self, id: NodeId) -> Option<NodeId> {
        self.get(id).and_then(|node| node.parent)
    }

    pub fn composed_parent(&self, id: NodeId) -> Option<NodeId> {
        let node = self.node(id);
        node.dom.parent.or(node.host)
    }

    pub fn is_composed_ancestor(&self, ancestor: NodeId, id: NodeId) -> bool {
        std::iter::successors(self.get(id).map(|_| id), |&id| self.composed_parent(id))
            .any(|id| id == ancestor)
    }

    pub fn is_flat_ancestor(&self, ancestor: NodeId, id: NodeId) -> bool {
        std::iter::successors(Some(id), |&id| self.node(id).parent).any(|id| id == ancestor)
    }

    pub fn slotted_through(&self, moved: NodeId, id: NodeId) -> Option<NodeId> {
        std::iter::successors(Some(id), |&id| self.node(id).parent).find(|&id| {
            self.node(id)
                .slot
                .is_some_and(|slot| self.is_composed_ancestor(moved, slot))
        })
    }

    pub fn leave_slot(&mut self, id: NodeId) {
        self.unassign(id);
        self.unlink_flat(id);
    }

    pub fn language(&self, id: NodeId) -> Option<&str> {
        let mut current = Some(id);
        while let Some(id) = current {
            if let Some(language) = self.element(id).and_then(|element| element.attr("lang")) {
                return Some(language);
            }
            current = self.composed_parent(id);
        }
        None
    }

    pub fn namespace(&mut self, uri: &str) -> Namespace {
        match uri {
            HTML_NAMESPACE => Namespace::Html,
            SVG_NAMESPACE => Namespace::Svg,
            MATHML_NAMESPACE => Namespace::MathMl,
            other => {
                let index = match self.namespaces.iter().position(|known| known == other) {
                    Some(index) => index,
                    None => {
                        self.namespaces.push(other.to_owned());
                        self.namespaces.len() - 1
                    }
                };
                Namespace::Other(index as u32)
            }
        }
    }

    pub fn namespace_uri(&self, namespace: Namespace) -> &str {
        match namespace {
            Namespace::Html => HTML_NAMESPACE,
            Namespace::Svg => SVG_NAMESPACE,
            Namespace::MathMl => MATHML_NAMESPACE,
            Namespace::Other(index) => &self.namespaces[index as usize],
        }
    }

    pub fn is_out_of_context(&self, id: NodeId) -> bool {
        let Some(element) = self.element(id) else {
            return false;
        };
        let svg_parent = self
            .node(id)
            .parent
            .and_then(|parent| self.element(parent))
            .is_some_and(|parent| parent.svg && parent.tag != "foreignObject");
        if element.svg {
            element.tag != "svg" && !svg_parent
        } else {
            svg_parent
        }
    }

    pub fn svg_root(&self, id: NodeId) -> Option<NodeId> {
        let mut root = None;
        let mut current = Some(id);
        while let Some(node) = current {
            if !self.element(node).is_some_and(|element| element.svg) {
                break;
            }
            root = Some(node);
            current = self.node(node).parent;
        }
        root.filter(|&root| {
            self.element(root)
                .is_some_and(|element| element.tag == "svg")
        })
    }

    pub fn children(&self, id: NodeId) -> Children<'_> {
        Children {
            tree: self,
            next: self.node(id).first_child,
        }
    }

    pub fn child_text(&self, id: NodeId) -> String {
        let mut out = String::new();
        for child in self.children(id) {
            if let Kind::Text(text) = &self.node(child).kind {
                out.push_str(text);
            }
        }
        out
    }

    pub fn transition_of(&self, scope: NodeId) -> Option<&Transition> {
        self.transitions
            .iter()
            .find(|transition| transition.scope == scope)
    }

    pub fn element_children(&self, id: NodeId) -> impl Iterator<Item = NodeId> + '_ {
        self.children(id)
            .filter(|&child| !is_pseudo(child) && self.element(child).is_some())
    }

    pub fn body(&self) -> Option<NodeId> {
        self.body_of(HTML)
    }

    pub fn body_of(&self, html: NodeId) -> Option<NodeId> {
        self.element_children(html).find(|&child| {
            self.element(child).is_some_and(|element| {
                element.namespace == Namespace::Html && element.tag == "body"
            })
        })
    }

    pub fn is_body(&self, id: NodeId) -> bool {
        self.get(id).is_some_and(|node| node.parent == Some(HTML)) && self.body() == Some(id)
    }

    pub fn capacity(&self) -> usize {
        self.nodes.len()
    }

    pub fn destroy(&mut self, id: NodeId) {
        if self.get(id).is_none() {
            return;
        }
        self.detach(id);
        let mut stack = vec![id];
        while let Some(current) = stack.pop() {
            if self.get(current).is_none() {
                continue;
            }
            stack.extend(self.dom_children(current));
            stack.extend(self.children(current).filter(|&child| is_pseudo(child)));
            self.unassign(current);
            self.unlink_flat(current);
            if let Some(element) = self.element(current) {
                stack.extend(element.shadow);
                let assigned = element.assigned.clone();
                for node in assigned {
                    if let Some(node) = self.get_mut(node) {
                        node.slot = None;
                    }
                }
            }
            let flat: Vec<NodeId> = self.children(current).collect();
            for child in flat {
                self.unlink_flat(child);
            }
            *self.slot(current) = None;
            if is_pseudo(current) {
                self.retired.push(current);
            }
        }
    }

    pub fn unproxied(&self, id: NodeId) -> NodeId {
        match self.get(id) {
            Some(node)
                if is_pseudo(id)
                    && matches!(&node.kind, Kind::Element(element) if element.tag == FIRST_LINE) =>
            {
                node.parent.unwrap_or(id)
            }
            _ => id,
        }
    }

    pub fn set_owner(&mut self, id: NodeId, owner: Option<NodeId>) {
        if let Some(node) = self.get_mut(id) {
            node.parent = owner;
        }
    }

    pub fn is_attached(&self, id: NodeId) -> bool {
        let mut current = Some(id);
        while let Some(node) = current {
            if node == HTML {
                return true;
            }
            current = self.get(node).and_then(|n| n.parent);
        }
        false
    }
}

pub struct DomChildren<'a> {
    tree: &'a Tree,
    next: Option<NodeId>,
}

impl Iterator for DomChildren<'_> {
    type Item = NodeId;

    fn next(&mut self) -> Option<NodeId> {
        let current = self.next?;
        self.next = self.tree.node(current).dom.next;
        Some(current)
    }
}

pub struct Children<'a> {
    tree: &'a Tree,
    next: Option<NodeId>,
}

impl Iterator for Children<'_> {
    type Item = NodeId;

    fn next(&mut self) -> Option<NodeId> {
        let current = self.next?;
        self.next = self.tree.node(current).next;
        Some(current)
    }
}

fn mode_of_state(state: Option<State>) -> crate::style::Mode {
    match state {
        Some(state) if state.has(State::QUIRKS) => crate::style::Mode::Quirks,
        Some(state) if state.has(State::LIMITED_QUIRKS) => crate::style::Mode::LimitedQuirks,
        _ => crate::style::Mode::NoQuirks,
    }
}
