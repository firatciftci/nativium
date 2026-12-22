use serde_json::{Value as Json, json};

use crate::select::{Generated, Part, PseudoElement, Virtual};
use crate::style::ComputedStyle;
use crate::tree::{Element, HTML, Kind, Natural, NodeId, State};
use crate::{Core, container, paint, values};
use rustc_hash::FxHashMap;
use std::rc::Rc;

const SHEET: u32 = u32::MAX - 1;
const IMAGE_SCHEME: &str = "nativium-snapshot:";
const GENERATED: &str = "-ua-auto-";

const STATIC: &str = "\
@keyframes -ua-view-transition-fade-in { from { opacity: 0; } }
@keyframes -ua-view-transition-fade-out { to { opacity: 0; } }
@keyframes -ua-mix-blend-mode-plus-lighter { from { mix-blend-mode: plus-lighter } to { mix-blend-mode: plus-lighter } }
::view-transition { position: absolute; inset: 0; }
::view-transition-group(*) { position: absolute; top: 0; left: 0; animation-duration: 0.25s; animation-fill-mode: both; }
::view-transition-image-pair(*) { position: absolute; inset: 0; }
::view-transition-old(*), ::view-transition-new(*) { position: absolute; display: block; inset-block-start: 0; inline-size: 100%; block-size: auto; }
::view-transition-group-children(*) { position: absolute; inset: 0; border-style: solid; border-color: transparent; }
::view-transition-image-pair(*), ::view-transition-old(*), ::view-transition-new(*), ::view-transition-group-children(*) { animation-duration: inherit; animation-fill-mode: inherit; animation-delay: inherit; animation-timing-function: inherit; animation-iteration-count: inherit; animation-direction: inherit; animation-play-state: inherit; }
";

const CAPTURED: [&str; 5] = [
    "backdrop-filter",
    "color-scheme",
    "mix-blend-mode",
    "text-orientation",
    "writing-mode",
];

type PseudoNode = (NodeId, Part, usize);

#[derive(Debug, Clone)]
struct Snapshot {
    size: [f32; 2],
    snapped: [f32; 2],
    matrix: paint::Projective,
    border: [f32; 2],
    captured: Vec<(&'static str, String)>,
    children: Vec<(&'static str, String)>,
}

const CAPTURED_ON_CHILDREN: [&str; 8] = [
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-right-radius",
    "border-bottom-left-radius",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
];

struct Named {
    id: NodeId,
    name: String,
    classes: Vec<String>,
    parent: Option<String>,
}

fn containing(
    states: &FxHashMap<String, (String, Option<String>)>,
    name: &str,
    group: &str,
) -> Option<String> {
    let (nearest, contain) = states.get(name)?;
    match group {
        "normal" | "contain" => contain.clone(),
        _ if group == "nearest" || group == nearest => Some(nearest.clone()),
        _ => containing(states, nearest, group),
    }
}

fn is_axis_aligned(matrix: &paint::Projective) -> bool {
    matrix[1] == 0.0 && matrix[3] == 0.0 && matrix[2] == 0.0 && matrix[5] == 0.0
}

fn placed(snapshot: &Snapshot) -> paint::Projective {
    paint::project(
        &snapshot.matrix,
        &paint::shift(snapshot.border[0], snapshot.border[1]),
    )
}

fn relative_css(size: [f32; 2], matrix: &paint::Projective, parent: &paint::Projective) -> String {
    let inverse = paint::invert_projective(parent).unwrap_or(paint::IDENTITY_PROJECTIVE);
    let local = paint::project(&inverse, matrix);
    let center = paint::shift(size[0] / 2.0, size[1] / 2.0);
    let back = paint::shift(-size[0] / 2.0, -size[1] / 2.0);
    let relative = paint::project(&back, &paint::project(&local, &center));
    let mut full = paint::IDENTITY;
    for (slot, value) in [0, 1, 3, 4, 5, 7, 12, 13, 15].into_iter().zip(relative) {
        full[slot] = f64::from(value);
    }
    paint::matrix_css(&full)
}

#[derive(Debug, Clone)]
struct Capture {
    name: String,
    classes: Vec<String>,
    parent: Option<String>,
    old: Option<Snapshot>,
    new: Option<(NodeId, Snapshot)>,
}

#[derive(Debug)]
pub(crate) struct Transition {
    scope: NodeId,
    captures: Vec<Capture>,
    nodes: Vec<PseudoNode>,
    generation: u32,
    hidden: Vec<NodeId>,
    is_held: bool,
    clips: bool,
    token: String,
}

#[derive(Debug, Default)]
pub(crate) struct Transitions {
    list: Vec<Transition>,
    generation: u32,
}

fn scope_of(tree: &crate::tree::Tree, id: NodeId) -> Option<NodeId> {
    let mut cursor = tree.node(id).parent;
    while let Some(parent) = cursor {
        if !crate::tree::is_pseudo(parent) {
            return Some(parent);
        }
        cursor = tree.node(parent).parent;
    }
    None
}

pub(crate) fn transition_rank(
    tree: &crate::tree::Tree,
    id: NodeId,
) -> Option<(String, usize, NodeId)> {
    if !crate::tree::is_pseudo(id) {
        return None;
    }
    let element = tree.element(id)?;
    let part = Part::of_tag(&element.tag)?;
    let scope = scope_of(tree, id)?;
    if part == Part::Root {
        return Some((part.tag().to_owned(), 0, scope));
    }
    let name = element.attr("name")?;
    let names = &tree.transition_of(scope)?.names;
    let index = names.iter().position(|(known, _)| known == name)?;
    let count = names.len();
    let rank = match part {
        Part::Root => 0,
        Part::Group => 1 + index,
        Part::ImagePair => 1 + count + 4 * index,
        Part::GroupChildren => 2 + count + 4 * index,
        Part::New => 3 + count + 4 * index,
        Part::Old => 4 + count + 4 * index,
    };
    Some((format!("{}({})", part.tag(), shown(name)), rank, scope))
}

fn random_token() -> String {
    use std::hash::{BuildHasher, Hasher};
    let state = std::collections::hash_map::RandomState::new();
    let half = |salt: u64| {
        let mut hasher = state.build_hasher();
        hasher.write_u64(salt);
        hasher.finish()
    };
    format!("{:016X}{:016X}", half(1), half(2))
}

fn shown(name: &str) -> &str {
    if name.starts_with(GENERATED) {
        "match-element"
    } else {
        name
    }
}

fn escape(name: &str) -> String {
    let mut out = String::new();
    let _ = cssparser::serialize_identifier(name, &mut out);
    out
}

fn keyframes_suffix(scope: NodeId) -> String {
    if scope == HTML {
        String::new()
    } else {
        format!("\\:{scope}")
    }
}

fn parse_tag(tag: &str) -> Option<(Part, &str)> {
    let (tag, name) = match tag.split_once('(') {
        Some((tag, rest)) => (tag, rest.strip_suffix(')')?),
        None => (tag, ""),
    };
    Some((Part::of_tag(tag)?, name))
}

impl Core {
    pub(crate) fn transition_request(&mut self, op: &str, request: &Json) -> Json {
        let scope = match request.get("scope") {
            None => HTML,
            Some(scope) => match scope
                .as_u64()
                .and_then(|scope| NodeId::try_from(scope).ok())
                .filter(|&scope| self.tree.element(scope).is_some())
            {
                Some(scope) => scope,
                None => return Json::Null,
            },
        };
        match op {
            "transitionBegin" => {
                let types = request
                    .get("types")
                    .and_then(Json::as_array)
                    .map(|types| {
                        types
                            .iter()
                            .filter_map(Json::as_str)
                            .map(str::to_owned)
                            .collect()
                    })
                    .unwrap_or_default();
                self.end_transition(scope);
                self.tree.transitions.push(crate::tree::Transition {
                    scope,
                    types,
                    names: Vec::new(),
                });
                self.transitions.list.push(Transition {
                    scope,
                    captures: Vec::new(),
                    nodes: Vec::new(),
                    generation: 0,
                    hidden: Vec::new(),
                    is_held: false,
                    clips: false,
                    token: random_token(),
                });
                self.full_restyle = true;
                self.dirty = true;
                Json::Null
            }
            "transitionCapture" => self.capture_old(scope),
            "transitionExport" => self.export_transition(scope),
            "transitionImport" => {
                self.import_transition(scope, request);
                Json::Null
            }
            "transitionStart" => self.start_transition(scope),
            "transitionBusy" => json!(self.transition_busy(scope)),
            "transitionNavigation" => match self.styler.view_transition_rule(&self.env) {
                Some(rule) if rule.navigation => json!({ "types": rule.types }),
                _ => Json::Null,
            },
            "transitionEnd" => {
                self.end_transition(scope);
                Json::Null
            }
            _ => Json::Null,
        }
    }

    fn export_transition(&self, scope: NodeId) -> Json {
        let Some(transition) = self.transition(scope) else {
            return Json::Null;
        };
        json!({
            "image": format!("{IMAGE_SCHEME}{}/", transition.generation),
            "generation": transition.generation,
            "captures": transition
                .captures
                .iter()
                .filter_map(|capture| {
                    let old = capture.old.as_ref()?;
                    Some(json!({
                        "name": capture.name,
                        "classes": capture.classes,
                        "parent": capture.parent,
                        "size": old.size,
                        "snapped": old.snapped,
                        "matrix": old.matrix,
                        "border": old.border,
                        "captured": old.captured,
                        "children": old.children,
                    }))
                })
                .collect::<Vec<_>>(),
        })
    }

    fn import_transition(&mut self, scope: NodeId, request: &Json) {
        let floats = |value: &Json| -> Vec<f32> {
            value
                .as_array()
                .map(|list| {
                    list.iter()
                        .map(|item| item.as_f64().unwrap_or(0.0) as f32)
                        .collect()
                })
                .unwrap_or_default()
        };
        let strings = |value: &Json| -> Vec<(&'static str, String)> {
            value
                .as_array()
                .map(|list| {
                    list.iter()
                        .filter_map(|pair| {
                            let name = pair.get(0)?.as_str()?;
                            let known = CAPTURED
                                .iter()
                                .chain(CAPTURED_ON_CHILDREN.iter())
                                .find(|&&known| known == name)?;
                            Some((*known, pair.get(1)?.as_str()?.to_owned()))
                        })
                        .collect()
                })
                .unwrap_or_default()
        };
        let pair = |value: &Json| -> [f32; 2] {
            let list = floats(value);
            [
                list.first().copied().unwrap_or(0.0),
                list.get(1).copied().unwrap_or(0.0),
            ]
        };
        let captures: Vec<Capture> = request
            .get("captures")
            .and_then(Json::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(|item| {
                        let mut matrix = paint::IDENTITY_PROJECTIVE;
                        for (slot, value) in matrix.iter_mut().zip(floats(&item["matrix"])) {
                            *slot = value;
                        }
                        Some(Capture {
                            name: item.get("name")?.as_str()?.to_owned(),
                            classes: item
                                .get("classes")
                                .and_then(Json::as_array)
                                .map(|classes| {
                                    classes
                                        .iter()
                                        .filter_map(Json::as_str)
                                        .map(str::to_owned)
                                        .collect()
                                })
                                .unwrap_or_default(),
                            parent: item.get("parent").and_then(Json::as_str).map(str::to_owned),
                            old: Some(Snapshot {
                                size: pair(&item["size"]),
                                snapped: pair(&item["snapped"]),
                                matrix,
                                border: pair(&item["border"]),
                                captured: strings(&item["captured"]),
                                children: strings(&item["children"]),
                            }),
                            new: None,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        let generation = request
            .get("generation")
            .and_then(Json::as_u64)
            .and_then(|generation| u32::try_from(generation).ok())
            .unwrap_or_default();
        self.transitions.generation = self.transitions.generation.max(generation);
        if let Some(transition) = self.transition_mut(scope) {
            transition.generation = generation;
            transition.is_held = true;
            transition.captures = captures;
        }
    }

    fn transition(&self, scope: NodeId) -> Option<&Transition> {
        self.transitions
            .list
            .iter()
            .find(|transition| transition.scope == scope)
    }

    fn transition_mut(&mut self, scope: NodeId) -> Option<&mut Transition> {
        self.transitions
            .list
            .iter_mut()
            .find(|transition| transition.scope == scope)
    }

    fn named(&mut self, scope: NodeId) -> Result<Vec<Named>, String> {
        self.update();
        let token = self
            .transition(scope)
            .map(|transition| transition.token.clone())
            .unwrap_or_default();
        let mut found: Vec<(Named, Rc<str>)> = Vec::new();
        let mut states: FxHashMap<String, (String, Option<String>)> = FxHashMap::default();
        let mut stack: Vec<(NodeId, Option<String>, Option<String>)> = vec![(scope, None, None)];
        while let Some((id, nearest, contain)) = stack.pop() {
            let Some(style) = self.styles.get(id).and_then(Option::as_deref) else {
                continue;
            };
            if style.display == crate::style::Display::None
                || crate::tree::is_pseudo(id)
                || style.view_transition_scope && id != scope
                || id != scope && self.tree.is_document_root(id)
            {
                continue;
            }
            let name = match &*style.view_transition_name {
                "match-element" => format!("{GENERATED}{token}-{id}"),
                name => name.to_owned(),
            };
            let current = (!name.is_empty() && self.render_index.contains_key(&id)).then_some(name);
            if let Some(name) = &current {
                if found.iter().any(|(known, _)| known.name == *name) {
                    return Err(name.clone());
                }
                if let Some(nearest) = &nearest {
                    states.insert(name.clone(), (nearest.clone(), contain.clone()));
                }
                let classes = style
                    .view_transition_class
                    .split_whitespace()
                    .map(str::to_owned)
                    .collect();
                found.push((
                    Named {
                        id,
                        name: name.clone(),
                        classes,
                        parent: None,
                    },
                    style.view_transition_group.clone(),
                ));
            }
            let child_contain = match &current {
                Some(name) if &*style.view_transition_group != "normal" => Some(name.clone()),
                _ => contain,
            };
            let child_nearest = current.or(nearest);
            let children: Vec<NodeId> = self.tree.element_children(id).collect();
            for child in children.into_iter().rev() {
                stack.push((child, child_nearest.clone(), child_contain.clone()));
            }
        }
        Ok(found
            .into_iter()
            .map(|(mut named, group)| {
                named.parent = containing(&states, &named.name, &group);
                named
            })
            .collect())
    }

    fn scope_origin(&mut self, scope: NodeId) -> Option<paint::Projective> {
        if scope == HTML {
            return None;
        }
        let index = *self.render_index.get(&scope)?;
        let mut matrix = self.matrix(index, true)?;
        if is_axis_aligned(&matrix) {
            for axis in 0..2 {
                matrix[6 + axis] = crate::device::snap(matrix[6 + axis]);
            }
        }
        let style = self.styles[scope].as_deref()?;
        let border = paint::shift(style.border(3), style.border(0));
        paint::invert_projective(&paint::project(&matrix, &border))
    }

    fn scope_clips(&self, scope: NodeId) -> bool {
        scope != HTML
            && self.styles[scope].as_deref().is_some_and(|style| {
                style.overflow_x != taffy::style::Overflow::Visible
                    || style.overflow_y != taffy::style::Overflow::Visible
            })
    }

    fn css_px(&mut self, id: NodeId, name: &str) -> f32 {
        self.computed_value(id, name)
            .and_then(|value| value.trim_end_matches("px").parse::<f32>().ok())
            .unwrap_or(0.0)
    }

    fn snapshot(&mut self, scope: NodeId, id: NodeId) -> Snapshot {
        let captured = CAPTURED
            .iter()
            .map(|&name| (name, self.computed_value(id, name).unwrap_or_default()))
            .collect();
        let children = CAPTURED_ON_CHILDREN
            .iter()
            .map(|&name| (name, self.computed_value(id, name).unwrap_or_default()))
            .collect();
        let border = [
            self.css_px(id, "border-left-width"),
            self.css_px(id, "border-top-width"),
        ];
        if id == HTML {
            return Snapshot {
                size: [self.env.width, self.env.height],
                snapped: [1.0, 1.0],
                matrix: paint::IDENTITY_PROJECTIVE,
                border,
                captured,
                children,
            };
        }
        let index = self.render_index[&id];
        let frame = self.render[index].frame;
        let size = [frame.width, frame.height];
        let mut matrix = self
            .matrix(index, true)
            .unwrap_or(paint::IDENTITY_PROJECTIVE);
        let mut snapped = [1.0, 1.0];
        if is_axis_aligned(&matrix) {
            for axis in 0..2 {
                let origin = matrix[6 + axis];
                let extent = size[axis] * matrix[4 * axis];
                if extent > 0.0 {
                    snapped[axis] = (crate::device::snap(origin + extent)
                        - crate::device::snap(origin))
                        / extent;
                }
                matrix[6 + axis] = crate::device::snap(origin);
            }
        }
        if let Some(origin) = self.scope_origin(scope) {
            matrix = paint::project(&origin, &matrix);
        }
        Snapshot {
            size,
            snapped,
            matrix,
            border,
            captured,
            children,
        }
    }

    fn shots(
        &self,
        scope: NodeId,
        entries: &[(usize, NodeId)],
        ids: &[NodeId],
        side: &str,
    ) -> Json {
        let Some(transition) = self.transition(scope) else {
            return Json::Null;
        };
        let generation = transition.generation;
        Json::Array(
            entries
                .iter()
                .map(|&(index, id)| {
                    json!({
                        "id": id,
                        "image": format!("{IMAGE_SCHEME}{generation}/{index}/{side}"),
                        "exclude": self.nested(id, ids),
                        "viewport": id == HTML,
                        "opacity": self.styles[id].as_deref().map_or(1.0, |style| style.opacity),
                    })
                })
                .collect(),
        )
    }

    fn capture_old(&mut self, scope: NodeId) -> Json {
        if self.transition(scope).is_none() {
            return Json::Null;
        }
        let named = match self.named(scope) {
            Ok(named) => named,
            Err(name) => return json!({ "error": name }),
        };
        let captures: Vec<Capture> = named
            .iter()
            .map(|named| Capture {
                name: named.name.clone(),
                classes: named.classes.clone(),
                parent: named.parent.clone(),
                old: Some(self.snapshot(scope, named.id)),
                new: None,
            })
            .collect();
        self.transitions.generation += 1;
        let generation = self.transitions.generation;
        let clips = self.scope_clips(scope);
        if let Some(transition) = self.transition_mut(scope) {
            transition.clips = clips;
            transition.generation = generation;
            transition.is_held = true;
            transition.captures = captures;
        }
        let ids: Vec<NodeId> = named.iter().map(|named| named.id).collect();
        let entries: Vec<(usize, NodeId)> = ids.iter().copied().enumerate().collect();
        self.shots(scope, &entries, &ids, "old")
    }

    fn nested(&self, id: NodeId, ids: &[NodeId]) -> Vec<NodeId> {
        ids.iter()
            .copied()
            .filter(|&other| {
                let mut cursor = self.tree.node(other).parent;
                while let Some(parent) = cursor {
                    if parent == id {
                        return true;
                    }
                    cursor = self.tree.node(parent).parent;
                }
                false
            })
            .collect()
    }

    fn start_transition(&mut self, scope: NodeId) -> Json {
        let Some(transition) = self.transition_mut(scope) else {
            return Json::Null;
        };
        transition.is_held = false;
        let named = match self.named(scope) {
            Ok(named) => named,
            Err(name) => return json!({ "error": name }),
        };
        let snapshots: Vec<Snapshot> = named
            .iter()
            .map(|named| self.snapshot(scope, named.id))
            .collect();
        let clips = self.scope_clips(scope);
        let Some(transition) = self.transition_mut(scope) else {
            return Json::Null;
        };
        transition.clips = clips;
        for (
            Named {
                id,
                name,
                classes,
                parent,
            },
            snapshot,
        ) in named.iter().zip(snapshots)
        {
            match transition
                .captures
                .iter_mut()
                .find(|capture| capture.name == *name)
            {
                Some(capture) => {
                    capture.classes.clone_from(classes);
                    capture.parent.clone_from(parent);
                    capture.new = Some((*id, snapshot));
                }
                None => transition.captures.push(Capture {
                    name: name.clone(),
                    classes: classes.clone(),
                    parent: parent.clone(),
                    old: None,
                    new: Some((*id, snapshot)),
                }),
            }
        }
        transition.hidden = named.iter().map(|named| named.id).collect();
        let names = transition
            .captures
            .iter()
            .map(|capture| (capture.name.clone(), capture.classes.clone()))
            .collect();
        let entries: Vec<(usize, NodeId)> = transition
            .captures
            .iter()
            .enumerate()
            .filter_map(|(index, capture)| Some((index, capture.new.as_ref()?.0)))
            .collect();
        if let Some(tree) = self
            .tree
            .transitions
            .iter_mut()
            .find(|transition| transition.scope == scope)
        {
            tree.names = names;
        }
        self.build_pseudos(scope);
        self.refresh_transition_sheet();
        self.full_restyle = true;
        self.dirty = true;
        let ids: Vec<NodeId> = named.iter().map(|named| named.id).collect();
        self.shots(scope, &entries, &ids, "new")
    }

    fn refresh_transition_sheet(&mut self) {
        let sheets: Vec<String> = self
            .transitions
            .list
            .iter()
            .filter(|transition| !transition.captures.is_empty())
            .map(transition_sheet)
            .collect();
        if sheets.is_empty() {
            self.styler.set_agent_sheet(SHEET, None);
        } else {
            self.styler
                .set_agent_sheet(SHEET, Some(&format!("{STATIC}{}", sheets.concat())));
        }
    }

    fn create_part(
        &mut self,
        parent: NodeId,
        part: Part,
        name: &str,
        image: Option<(String, &Snapshot)>,
    ) -> NodeId {
        let mut element = Element::new(part.tag());
        if part != Part::Root {
            element.set_attr("name", name);
        }
        if let Some((src, snapshot)) = image {
            element.set_attr("src", &src);
            element.set_attr(
                "snapped",
                &format!("{} {}", snapshot.snapped[0], snapshot.snapped[1]),
            );
            element.natural = Some(Box::new(Natural {
                size: (snapshot.size[0], snapshot.size[1]),
                intrinsic: None,
                orientation: 0,
            }));
        }
        let node = self.tree.create_pseudo(Kind::Element(Box::new(element)));
        self.tree.insert_flat(parent, node, None);
        node
    }

    fn build_pseudos(&mut self, scope: NodeId) {
        self.drop_pseudos(scope);
        let Some(transition) = self.transition(scope) else {
            return;
        };
        let captures = transition.captures.clone();
        let generation = transition.generation;
        let root = self.create_part(scope, Part::Root, "", None);
        let mut nodes = vec![(root, Part::Root, 0)];
        self.build_groups(root, None, &captures, generation, &mut nodes);
        if let Some(transition) = self.transition_mut(scope) {
            transition.nodes = nodes;
        }
        self.styles.ensure(&self.tree, None);
        self.restyle.ensure(&self.tree, 0);
        self.layout.restructure();
        self.pseudo_changed(root);
    }

    fn build_groups(
        &mut self,
        parent: NodeId,
        container: Option<&str>,
        captures: &[Capture],
        generation: u32,
        nodes: &mut Vec<(NodeId, Part, usize)>,
    ) {
        for (index, capture) in captures.iter().enumerate() {
            if capture.parent.as_deref() != container {
                continue;
            }
            let name = capture.name.as_str();
            let group = self.create_part(parent, Part::Group, name, None);
            let pair = self.create_part(group, Part::ImagePair, name, None);
            nodes.push((group, Part::Group, index));
            nodes.push((pair, Part::ImagePair, index));
            if let Some(old) = &capture.old {
                let image = format!("{IMAGE_SCHEME}{generation}/{index}/old");
                let node = self.create_part(pair, Part::Old, name, Some((image, old)));
                nodes.push((node, Part::Old, index));
            }
            if let Some((_, new)) = &capture.new {
                let image = format!("{IMAGE_SCHEME}{generation}/{index}/new");
                let node = self.create_part(pair, Part::New, name, Some((image, new)));
                nodes.push((node, Part::New, index));
            }
            if captures
                .iter()
                .any(|other| other.parent.as_deref() == Some(name))
            {
                let children = self.create_part(group, Part::GroupChildren, name, None);
                nodes.push((children, Part::GroupChildren, index));
                self.build_groups(children, Some(name), captures, generation, nodes);
            }
        }
    }

    fn drop_pseudos(&mut self, scope: NodeId) {
        let Some(transition) = self.transition_mut(scope) else {
            return;
        };
        let doomed: Vec<NodeId> = transition.nodes.drain(..).map(|(node, ..)| node).collect();
        let Some(&root) = doomed.first() else {
            return;
        };
        self.animation.detach(&doomed);
        for node in &doomed {
            self.animation.forget(*node);
        }
        self.a11y.detach(&self.tree, root);
        self.layout.forget(self.subtree(root));
        self.tree.destroy(root);
        self.layout.restructure();
        self.pseudo_changed(scope);
    }

    pub(crate) fn transition_hides(&self, id: NodeId) -> bool {
        self.transitions
            .list
            .iter()
            .any(|transition| transition.hidden.contains(&id))
    }

    pub(crate) fn is_transition_image(element: &Element) -> bool {
        matches!(
            element.tag.as_str(),
            "::view-transition-old" | "::view-transition-new"
        )
    }

    fn transition_busy(&self, scope: NodeId) -> bool {
        let Some(transition) = self.transition(scope) else {
            return false;
        };
        let now = self.animation.now;
        self.animation.animations().iter().any(|animation| {
            animation
                .target
                .is_some_and(|target| transition.nodes.iter().any(|(node, ..)| *node == target))
                && matches!(
                    animation.play_state(now),
                    crate::animation::PlayState::Running | crate::animation::PlayState::Paused
                )
        }) || self.animation.has_events()
    }

    pub fn rendering_held(&self) -> bool {
        self.transitions
            .list
            .iter()
            .any(|transition| transition.is_held)
    }

    fn end_transition(&mut self, scope: NodeId) {
        let was_active = self.tree.transition_of(scope).is_some();
        self.drop_pseudos(scope);
        self.transitions
            .list
            .retain(|transition| transition.scope != scope);
        self.tree
            .transitions
            .retain(|transition| transition.scope != scope);
        self.refresh_transition_sheet();
        if was_active {
            self.full_restyle = true;
            self.dirty = true;
        }
    }

    pub fn stale_captures(&self, changed: &[NodeId], removed: bool) -> Vec<NodeId> {
        let mut stale: Vec<NodeId> = Vec::new();
        for transition in self.transitions.list.iter().filter(|t| !t.is_held) {
            let live: Vec<NodeId> = transition
                .captures
                .iter()
                .filter_map(|capture| Some(capture.new.as_ref()?.0))
                .collect();
            if removed {
                for id in live {
                    if !stale.contains(&id) {
                        stale.push(id);
                    }
                }
                continue;
            }
            for &id in changed {
                if transition.nodes.iter().any(|&(node, ..)| node == id) {
                    continue;
                }
                let mut cursor = Some(id);
                while let Some(node) = cursor {
                    if transition.hidden.contains(&node) {
                        if live.contains(&node) && !stale.contains(&node) {
                            stale.push(node);
                        }
                        break;
                    }
                    cursor = self.tree.get(node).and_then(|node| node.parent);
                }
            }
        }
        stale
    }

    pub(crate) fn transition_pseudo(&self, scope: NodeId, tag: &str) -> Option<NodeId> {
        let (part, name) = parse_tag(tag)?;
        let transition = self.transition(scope)?;
        transition.nodes.iter().find_map(|&(node, found, index)| {
            (found == part
                && (part == Part::Root
                    || transition
                        .captures
                        .get(index)
                        .is_some_and(|capture| capture.name == name)))
            .then_some(node)
        })
    }

    pub(crate) fn transition_label(&self, id: NodeId) -> Option<String> {
        self.transitions.list.iter().find_map(|transition| {
            let &(_, part, index) = transition.nodes.iter().find(|(node, ..)| *node == id)?;
            Some(if part == Part::Root {
                part.tag().to_owned()
            } else {
                format!(
                    "{}({})",
                    part.tag(),
                    shown(&transition.captures.get(index)?.name)
                )
            })
        })
    }

    pub(crate) fn absent_transition_style(
        &mut self,
        scope: NodeId,
        tag: &str,
    ) -> Option<ComputedStyle> {
        let (part, name) = parse_tag(tag)?;
        let index = {
            let transition = self
                .tree
                .transitions
                .iter_mut()
                .find(|transition| transition.scope == scope)?;
            transition.names.push((name.to_owned(), Vec::new()));
            transition.names.len() - 1
        };
        let parent = self.styles.get(scope).and_then(Option::as_deref).cloned();
        let style = parent.and_then(|parent| self.transition_style(scope, part, index, &parent));
        if let Some(transition) = self
            .tree
            .transitions
            .iter_mut()
            .find(|transition| transition.scope == scope)
        {
            transition.names.pop();
        }
        style
    }

    fn transition_style(
        &self,
        scope: NodeId,
        part: Part,
        index: usize,
        parent: &ComputedStyle,
    ) -> Option<ComputedStyle> {
        let html = self.styles[HTML].as_deref()?;
        let initial = ComputedStyle::initial(&self.env);
        let env = self.env;
        let lookup = container::Lookup {
            tree: &self.tree,
            styles: &self.styles,
            sizes: &self.containers,
            rem: html.font_size,
            rlh: self.rlh,
            viewport: [env.width, env.height],
            measurer: self.measurer.as_ref(),
        };
        let virt = Virtual {
            kind: Generated::Transition(part, u16::try_from(index).unwrap_or(u16::MAX)),
            state: State::default(),
        };
        let pseudo = PseudoElement::Transition(part, crate::select::ANY_TRANSITION);
        self.styler
            .compute_virtual(&lookup, scope, pseudo, virt, parent, &initial, &env)
    }

    pub(crate) fn sync_transition(&mut self) {
        let Some(html) = self.styles[HTML].clone() else {
            return;
        };
        let initial = ComputedStyle::initial(&self.env);
        let rem = html.font_size;
        let env = self.env;
        let mut changed: Vec<(NodeId, bool)> = Vec::new();
        let listed: Vec<(NodeId, Vec<PseudoNode>)> = self
            .transitions
            .list
            .iter()
            .map(|transition| (transition.scope, transition.nodes.clone()))
            .collect();
        for (scope, nodes) in listed {
            let Some(scoped) = self.styles[scope].clone() else {
                continue;
            };
            let suffix = keyframes_suffix(scope).replace('\\', "");
            for (node, part, index) in nodes {
                let parent = self
                    .tree
                    .node(node)
                    .parent
                    .filter(|&parent| parent != scope)
                    .and_then(|parent| self.styles[parent].clone())
                    .unwrap_or_else(|| scoped.clone());
                let virt = Virtual {
                    kind: Generated::Transition(part, u16::try_from(index).unwrap_or(u16::MAX)),
                    state: State::default(),
                };
                let pseudo = PseudoElement::Transition(part, crate::select::ANY_TRANSITION);
                let lookup = container::Lookup {
                    tree: &self.tree,
                    styles: &self.styles,
                    sizes: &self.containers,
                    rem,
                    rlh: self.rlh,
                    viewport: [env.width, env.height],
                    measurer: self.measurer.as_ref(),
                };
                let styler = &self.styler;
                let base = styler
                    .compute_virtual(&lookup, scope, pseudo, virt, &parent, &initial, &env)
                    .unwrap_or_else(|| ComputedStyle::inheriting(&parent, &initial));
                let units = |base: &ComputedStyle| {
                    let [ex, ch] = styler.font_units(base, self.measurer.as_ref());
                    values::Units {
                        zoom: base.effective_zoom,
                        medium: env.medium() * base.effective_zoom,
                        em: base.font_size,
                        rem,
                        vw: env.width,
                        vh: env.height,
                        cqw: env.width,
                        cqh: env.height,
                        lh: crate::style::line_unit(base, self.measurer.as_ref()),
                        rlh: self.rlh,
                        ex,
                        ch,
                    }
                };
                let keyframes = |name: &str| {
                    styler
                        .keyframes(&format!("{name}{suffix}"))
                        .or_else(|| styler.keyframes(name))
                        .cloned()
                };
                let recompute = |overrides: &rustc_hash::FxHashMap<String, String>| {
                    styler
                        .compute_virtual_with(
                            &lookup, scope, pseudo, virt, &parent, &initial, &env, overrides,
                        )
                        .unwrap_or_else(|| ComputedStyle::inheriting(&parent, &initial))
                };
                let previous = self.styles[node].as_deref();
                let mut style = self.animation.style(
                    node,
                    base,
                    Vec::new(),
                    previous,
                    &parent,
                    &units,
                    false,
                    &keyframes,
                    &recompute,
                );
                style.settle_flow();
                if self.styles[node].as_deref() != Some(&style) {
                    let affects = self.styles[node]
                        .as_deref()
                        .is_none_or(|previous| crate::layout::affects_layout(previous, &style));
                    self.styles[node] = Some(Rc::new(style));
                    changed.push((node, affects));
                }
            }
        }
        for (node, affects) in changed {
            self.changes.styles.push(node);
            if affects {
                self.pseudo_changed(node);
            }
        }
    }

    pub(crate) fn has_view_transitions(&self) -> bool {
        !self.transitions.list.is_empty()
    }

    pub(crate) fn is_transition_root(&self, id: NodeId) -> bool {
        self.transition(HTML)
            .and_then(|transition| transition.nodes.first())
            .is_some_and(|&(node, part, _)| node == id && part == Part::Root)
    }

    pub(crate) fn is_scoped_transition_root(&self, id: NodeId) -> bool {
        self.transitions.list.iter().any(|transition| {
            transition.scope != HTML
                && transition
                    .nodes
                    .first()
                    .is_some_and(|&(node, ..)| node == id)
        })
    }

    pub(crate) fn is_transition_scope(&self, id: NodeId) -> bool {
        id != HTML && self.tree.transition_of(id).is_some()
    }
}

fn transition_sheet(transition: &Transition) -> String {
    let mut out = String::new();
    let scope = format!(":-sn-node({})", transition.scope);
    let suffix = keyframes_suffix(transition.scope);
    let captures = &transition.captures;
    for capture in captures {
        let name = escape(&capture.name);
        let parent = capture
            .parent
            .as_ref()
            .and_then(|parent| captures.iter().find(|other| other.name == *parent));
        let new_parent = parent
            .and_then(|parent| parent.new.as_ref())
            .map_or(paint::IDENTITY_PROJECTIVE, |(_, snapshot)| placed(snapshot));
        let old_parent = parent
            .and_then(|parent| parent.old.as_ref())
            .map_or(paint::IDENTITY_PROJECTIVE, placed);
        let (current, matrix) = match (&capture.new, &capture.old) {
            (Some((_, new)), _) => (new, new.matrix),
            (None, Some(old)) => {
                let remapped = parent.and_then(|parent| {
                    let (_, parent_new) = parent.new.as_ref()?;
                    let inverse = paint::invert_projective(&parent.old.as_ref()?.matrix)?;
                    Some(paint::project(
                        &parent_new.matrix,
                        &paint::project(&inverse, &old.matrix),
                    ))
                });
                (old, remapped.unwrap_or(old.matrix))
            }
            (None, None) => continue,
        };
        out.push_str(&format!(
            "{scope}::view-transition-group({name}) {{ width: {:.3}px; height: {:.3}px; transform: {};",
            current.size[0],
            current.size[1],
            relative_css(current.size, &matrix, &new_parent)
        ));
        for (property, value) in &current.captured {
            out.push_str(&format!(" {property}: {value};"));
        }
        out.push_str(&format!(
            " }}\n{scope}::view-transition-group-children({name}) {{"
        ));
        for (property, value) in &current.children {
            out.push_str(&format!(" {property}: {value};"));
        }
        if transition.clips {
            out.push_str(" overflow: clip;");
        }
        out.push_str(" }\n");
        if let Some(old) = &capture.old {
            out.push_str(&format!(
                "@keyframes -ua-view-transition-group-children-anim-{name}{suffix} {{ from {{"
            ));
            for (property, value) in &old.children {
                out.push_str(&format!(" {property}: {value};"));
            }
            out.push_str(&format!(
                " }} }}\n{scope}::view-transition-group-children({name}) {{ animation-name: -ua-view-transition-group-children-anim-{name}; animation-timing-function: ease; animation-delay: 0s; animation-iteration-count: 1; animation-direction: normal; }}\n"
            ));
        }
        match (&capture.old, &capture.new) {
            (Some(_), None) => out.push_str(&format!(
                "{scope}::view-transition-old({name}) {{ animation-name: -ua-view-transition-fade-out }}\n"
            )),
            (None, Some(_)) => out.push_str(&format!(
                "{scope}::view-transition-new({name}) {{ animation-name: -ua-view-transition-fade-in }}\n"
            )),
            (Some(old), Some(_)) => {
                out.push_str(&format!(
                    "{scope}::view-transition-old({name}) {{ animation-name: -ua-view-transition-fade-out, -ua-mix-blend-mode-plus-lighter }}\n\
                     {scope}::view-transition-new({name}) {{ animation-name: -ua-view-transition-fade-in, -ua-mix-blend-mode-plus-lighter }}\n\
                     {scope}::view-transition-image-pair({name}) {{ isolation: isolate; }}\n\
                     @keyframes -ua-view-transition-group-anim-{name}{suffix} {{ from {{ transform: {}; width: {:.3}px; height: {:.3}px;",
                    relative_css(old.size, &old.matrix, &old_parent),
                    old.size[0],
                    old.size[1]
                ));
                for (property, value) in &old.captured {
                    if *property == "backdrop-filter" {
                        out.push_str(&format!(" {property}: {value};"));
                    }
                }
                out.push_str(&format!(
                    " }} }}\n{scope}::view-transition-group({name}) {{ animation-name: -ua-view-transition-group-anim-{name}; animation-timing-function: ease; animation-delay: 0s; animation-iteration-count: 1; animation-direction: normal; }}\n"
                ));
            }
            (None, None) => {}
        }
    }
    out
}
