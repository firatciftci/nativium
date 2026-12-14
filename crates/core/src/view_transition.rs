use serde_json::{Value as Json, json};

use crate::select::{Generated, Part, PseudoElement, Virtual};
use crate::style::ComputedStyle;
use crate::tree::{Element, HTML, Kind, Natural, NodeId, State};
use crate::{Core, container, paint, values};
use rustc_hash::FxHashMap;
use std::rc::Rc;

const SHEET: u32 = u32::MAX - 1;
const IMAGE_SCHEME: &str = "nativium-snapshot:";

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

#[derive(Debug, Default)]
pub(crate) struct Transition {
    captures: Vec<Capture>,
    nodes: Vec<(NodeId, Part, usize)>,
    generation: u32,
    hidden: Vec<NodeId>,
    is_held: bool,
}

pub(crate) fn transition_rank(tree: &crate::tree::Tree, id: NodeId) -> Option<(String, usize)> {
    if !crate::tree::is_pseudo(id) {
        return None;
    }
    let element = tree.element(id)?;
    let part = Part::of_tag(&element.tag)?;
    if part == Part::Root {
        return Some((part.tag().to_owned(), 0));
    }
    let name = element.attr("name")?;
    let index = tree
        .transition
        .names
        .iter()
        .position(|(known, _)| known == name)?;
    let count = tree.transition.names.len();
    let rank = match part {
        Part::Root => 0,
        Part::Group => 1 + index,
        Part::ImagePair => 1 + count + 4 * index,
        Part::GroupChildren => 2 + count + 4 * index,
        Part::New => 3 + count + 4 * index,
        Part::Old => 4 + count + 4 * index,
    };
    Some((format!("{}({name})", part.tag()), rank))
}

fn escape(name: &str) -> String {
    let mut out = String::new();
    let _ = cssparser::serialize_identifier(name, &mut out);
    out
}

impl Core {
    pub(crate) fn transition_request(&mut self, op: &str, request: &Json) -> Json {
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
                self.end_transition();
                self.tree.transition.is_active = true;
                self.tree.transition.types = types;
                self.full_restyle = true;
                self.dirty = true;
                Json::Null
            }
            "transitionCapture" => self.capture_old(),
            "transitionStart" => self.start_transition(),
            "transitionBusy" => json!(self.transition_busy()),
            "navigationTransition" => match self.styler.view_transition_rule(&self.env) {
                Some(rule) if rule.navigation => json!({ "types": rule.types }),
                _ => Json::Null,
            },
            "transitionEnd" => {
                self.end_transition();
                Json::Null
            }
            _ => Json::Null,
        }
    }

    fn named(&mut self) -> Result<Vec<Named>, String> {
        self.update();
        let mut found: Vec<(Named, Rc<str>)> = Vec::new();
        let mut states: FxHashMap<String, (String, Option<String>)> = FxHashMap::default();
        let mut stack: Vec<(NodeId, Option<String>, Option<String>)> = vec![(HTML, None, None)];
        while let Some((id, nearest, contain)) = stack.pop() {
            let Some(style) = self.styles.get(id).and_then(Option::as_ref) else {
                continue;
            };
            if style.display == crate::style::Display::None
                || crate::tree::is_pseudo(id)
                || style.view_transition_scope && id != HTML
            {
                continue;
            }
            let name = style.view_transition_name.to_string();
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

    fn snapshot(&mut self, id: NodeId) -> Snapshot {
        let captured = CAPTURED
            .iter()
            .map(|&name| (name, self.computed_value(id, name).unwrap_or_default()))
            .collect();
        let children = CAPTURED_ON_CHILDREN
            .iter()
            .map(|&name| (name, self.computed_value(id, name).unwrap_or_default()))
            .collect();
        let mut width = |side: &str| {
            self.computed_value(id, side)
                .and_then(|value| value.trim_end_matches("px").parse::<f32>().ok())
                .unwrap_or(0.0)
        };
        let border = [width("border-left-width"), width("border-top-width")];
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
        if matrix[1] == 0.0 && matrix[3] == 0.0 && matrix[2] == 0.0 && matrix[5] == 0.0 {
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
        Snapshot {
            size,
            snapped,
            matrix,
            border,
            captured,
            children,
        }
    }

    fn capture_old(&mut self) -> Json {
        let named = match self.named() {
            Ok(named) => named,
            Err(name) => return json!({ "error": name }),
        };
        self.transition.generation += 1;
        self.transition.is_held = true;
        let generation = self.transition.generation;
        self.transition.captures = named
            .iter()
            .map(|named| Capture {
                name: named.name.clone(),
                classes: named.classes.clone(),
                parent: named.parent.clone(),
                old: Some(self.snapshot(named.id)),
                new: None,
            })
            .collect();
        let ids: Vec<NodeId> = named.iter().map(|named| named.id).collect();
        Json::Array(
            named
                .iter()
                .enumerate()
                .map(|(index, Named { id, .. })| {
                    json!({
                        "id": id,
                        "image": format!("{IMAGE_SCHEME}{generation}/{index}/old"),
                        "exclude": self.nested(*id, &ids),
                        "viewport": *id == HTML,
                        "opacity": self.styles[*id].as_ref().map_or(1.0, |style| style.opacity),
                    })
                })
                .collect(),
        )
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

    fn start_transition(&mut self) -> Json {
        self.transition.is_held = false;
        let named = match self.named() {
            Ok(named) => named,
            Err(name) => return json!({ "error": name }),
        };
        for Named {
            id,
            name,
            classes,
            parent,
        } in &named
        {
            let snapshot = self.snapshot(*id);
            match self
                .transition
                .captures
                .iter_mut()
                .find(|capture| capture.name == *name)
            {
                Some(capture) => {
                    capture.classes.clone_from(classes);
                    capture.parent.clone_from(parent);
                    capture.new = Some((*id, snapshot));
                }
                None => self.transition.captures.push(Capture {
                    name: name.clone(),
                    classes: classes.clone(),
                    parent: parent.clone(),
                    old: None,
                    new: Some((*id, snapshot)),
                }),
            }
        }
        self.tree.transition.names = self
            .transition
            .captures
            .iter()
            .map(|capture| (capture.name.clone(), capture.classes.clone()))
            .collect();
        self.build_pseudos();
        self.styler
            .set_agent_sheet(SHEET, Some(&self.transition_sheet()));
        self.transition.hidden = named.iter().map(|named| named.id).collect();
        self.full_restyle = true;
        self.dirty = true;
        let generation = self.transition.generation;
        let ids: Vec<NodeId> = named.iter().map(|named| named.id).collect();
        Json::Array(
            self.transition
                .captures
                .iter()
                .enumerate()
                .filter_map(|(index, capture)| {
                    let (id, _) = capture.new.as_ref()?;
                    Some(json!({
                        "id": id,
                        "image": format!("{IMAGE_SCHEME}{generation}/{index}/new"),
                        "exclude": self.nested(*id, &ids),
                        "viewport": *id == HTML,
                        "opacity": self.styles[*id].as_ref().map_or(1.0, |style| style.opacity),
                    }))
                })
                .collect(),
        )
    }

    fn transition_sheet(&self) -> String {
        let mut out = String::from(STATIC);
        let captures = &self.transition.captures;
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
                "::view-transition-group({name}) {{ width: {:.3}px; height: {:.3}px; transform: {};",
                current.size[0],
                current.size[1],
                relative_css(current.size, &matrix, &new_parent)
            ));
            for (property, value) in &current.captured {
                out.push_str(&format!(" {property}: {value};"));
            }
            out.push_str(&format!(" }}\n::view-transition-group-children({name}) {{"));
            for (property, value) in &current.children {
                out.push_str(&format!(" {property}: {value};"));
            }
            out.push_str(" }\n");
            if let Some(old) = &capture.old {
                out.push_str(&format!(
                    "@keyframes -ua-view-transition-group-children-anim-{name} {{ from {{"
                ));
                for (property, value) in &old.children {
                    out.push_str(&format!(" {property}: {value};"));
                }
                out.push_str(&format!(
                    " }} }}\n::view-transition-group-children({name}) {{ animation-name: -ua-view-transition-group-children-anim-{name}; animation-timing-function: ease; animation-delay: 0s; animation-iteration-count: 1; animation-direction: normal; }}\n"
                ));
            }
            match (&capture.old, &capture.new) {
                (Some(_), None) => out.push_str(&format!(
                    "::view-transition-old({name}) {{ animation-name: -ua-view-transition-fade-out }}\n"
                )),
                (None, Some(_)) => out.push_str(&format!(
                    "::view-transition-new({name}) {{ animation-name: -ua-view-transition-fade-in }}\n"
                )),
                (Some(old), Some(_)) => {
                    out.push_str(&format!(
                        "::view-transition-old({name}) {{ animation-name: -ua-view-transition-fade-out, -ua-mix-blend-mode-plus-lighter }}\n\
                         ::view-transition-new({name}) {{ animation-name: -ua-view-transition-fade-in, -ua-mix-blend-mode-plus-lighter }}\n\
                         ::view-transition-image-pair({name}) {{ isolation: isolate; }}\n\
                         @keyframes -ua-view-transition-group-anim-{name} {{ from {{ transform: {}; width: {:.3}px; height: {:.3}px;",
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
                        " }} }}\n::view-transition-group({name}) {{ animation-name: -ua-view-transition-group-anim-{name}; animation-timing-function: ease; animation-delay: 0s; animation-iteration-count: 1; animation-direction: normal; }}\n"
                    ));
                }
                (None, None) => {}
            }
        }
        out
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
            }));
        }
        let node = self.tree.create_pseudo(Kind::Element(element));
        self.tree.insert_flat(parent, node, None);
        node
    }

    fn build_pseudos(&mut self) {
        self.drop_pseudos();
        let root = self.create_part(HTML, Part::Root, "", None);
        let mut nodes = vec![(root, Part::Root, 0)];
        let captures = self.transition.captures.clone();
        self.build_groups(root, None, &captures, &mut nodes);
        self.transition.nodes = nodes;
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
        nodes: &mut Vec<(NodeId, Part, usize)>,
    ) {
        let generation = self.transition.generation;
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
                self.build_groups(children, Some(name), captures, nodes);
            }
        }
    }

    fn drop_pseudos(&mut self) {
        let Some(&(root, ..)) = self.transition.nodes.first() else {
            return;
        };
        let doomed: Vec<NodeId> = self
            .transition
            .nodes
            .iter()
            .map(|(node, ..)| *node)
            .collect();
        self.animation.detach(&doomed);
        for node in &doomed {
            self.animation.forget(*node);
        }
        self.a11y.detach(&self.tree, root);
        self.layout.forget(self.subtree(root));
        self.tree.destroy(root);
        self.layout.restructure();
        self.pseudo_changed(HTML);
        self.transition.nodes.clear();
    }

    pub(crate) fn transition_hides(&self, id: NodeId) -> bool {
        self.transition.hidden.contains(&id)
    }

    pub(crate) fn is_transition_image(element: &Element) -> bool {
        matches!(
            element.tag.as_str(),
            "::view-transition-old" | "::view-transition-new"
        )
    }

    fn transition_busy(&self) -> bool {
        let now = self.animation.now;
        self.animation.animations().iter().any(|animation| {
            animation.target.is_some_and(|target| {
                self.transition
                    .nodes
                    .iter()
                    .any(|(node, ..)| *node == target)
            }) && matches!(
                animation.play_state(now),
                crate::animation::PlayState::Running | crate::animation::PlayState::Paused
            )
        }) || self.animation.has_events()
    }

    pub fn rendering_held(&self) -> bool {
        self.transition.is_held
    }

    pub(crate) fn end_transition(&mut self) {
        let was_active = self.tree.transition.is_active || !self.transition.nodes.is_empty();
        self.drop_pseudos();
        self.transition.captures.clear();
        self.transition.hidden.clear();
        self.transition.is_held = false;
        self.tree.transition = crate::tree::Transition::default();
        self.styler.set_agent_sheet(SHEET, None);
        if was_active {
            self.full_restyle = true;
            self.dirty = true;
        }
    }

    pub(crate) fn transition_pseudo(&self, tag: &str) -> Option<NodeId> {
        let (tag, name) = match tag.split_once('(') {
            Some((tag, rest)) => (tag, rest.strip_suffix(')')?),
            None => (tag, ""),
        };
        let part = Part::of_tag(tag)?;
        self.transition
            .nodes
            .iter()
            .find_map(|&(node, found, index)| {
                (found == part
                    && (part == Part::Root
                        || self
                            .transition
                            .captures
                            .get(index)
                            .is_some_and(|capture| capture.name == name)))
                .then_some(node)
            })
    }

    pub(crate) fn transition_label(&self, id: NodeId) -> Option<String> {
        let &(_, part, index) = self
            .transition
            .nodes
            .iter()
            .find(|(node, ..)| *node == id)?;
        Some(if part == Part::Root {
            part.tag().to_owned()
        } else {
            format!(
                "{}({})",
                part.tag(),
                self.transition.captures.get(index)?.name
            )
        })
    }

    pub(crate) fn sync_transition(&mut self) {
        if self.transition.nodes.is_empty() {
            return;
        }
        let Some(html) = self.styles[HTML].clone() else {
            return;
        };
        let initial = ComputedStyle::initial(&self.env);
        let rem = html.font_size;
        let env = self.env;
        let mut changed: Vec<(NodeId, bool)> = Vec::new();
        for &(node, part, index) in &self.transition.nodes.clone() {
            let parent = self
                .tree
                .node(node)
                .parent
                .filter(|&parent| parent != HTML)
                .and_then(|parent| self.styles[parent].clone())
                .unwrap_or_else(|| html.clone());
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
                .compute_virtual(&lookup, HTML, pseudo, virt, &parent, &initial, &env)
                .unwrap_or_else(|| ComputedStyle::inheriting(&parent, &initial));
            let units = values::Units {
                medium: env.medium(),
                em: base.font_size,
                rem,
                vw: env.width,
                vh: env.height,
                cqw: env.width,
                cqh: env.height,
                lh: crate::style::line_unit(&base, self.measurer.as_ref()),
                rlh: self.rlh,
            };
            let keyframes = |name: &str| styler.keyframes(name).cloned();
            let recompute = |overrides: &rustc_hash::FxHashMap<String, String>| {
                styler
                    .compute_virtual_with(
                        &lookup, HTML, pseudo, virt, &parent, &initial, &env, overrides,
                    )
                    .unwrap_or_else(|| ComputedStyle::inheriting(&parent, &initial))
            };
            let previous = self.styles[node].as_ref();
            let mut style = self.animation.style(
                node,
                base,
                Vec::new(),
                previous,
                &parent,
                units,
                false,
                &keyframes,
                &recompute,
            );
            style.settle_flow();
            if self.styles[node].as_ref() != Some(&style) {
                let affects = self.styles[node]
                    .as_ref()
                    .is_none_or(|previous| crate::layout::affects_layout(previous, &style));
                self.styles[node] = Some(style);
                changed.push((node, affects));
            }
        }
        for (node, affects) in changed {
            self.changes.styles.push(node);
            if affects {
                self.pseudo_changed(node);
            }
        }
    }

    pub(crate) fn is_transition_root(&self, id: NodeId) -> bool {
        self.transition
            .nodes
            .first()
            .is_some_and(|&(node, part, _)| node == id && part == Part::Root)
    }
}
