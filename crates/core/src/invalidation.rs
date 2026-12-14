use rustc_hash::{FxHashMap, FxHashSet};
use selectors::parser::{Combinator, Component, Selector};

use crate::select::Impl;
use crate::style::Reach;

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub struct Scope {
    pub children: bool,
    pub descendants: bool,
    pub siblings: Reach,
    pub preceding: bool,
    pub sibling_descendants: bool,
}

impl Scope {
    const EVERYTHING: Scope = Scope {
        children: true,
        descendants: true,
        siblings: Reach::All,
        preceding: true,
        sibling_descendants: true,
    };

    pub fn merge(&mut self, other: Scope) {
        self.children |= other.children;
        self.descendants |= other.descendants;
        self.siblings = self.siblings.max(other.siblings);
        self.preceding |= other.preceding;
        self.sibling_descendants |= other.sibling_descendants;
    }

    fn of(path: &[Combinator]) -> Scope {
        let mut path = path
            .iter()
            .copied()
            .filter(|combinator| !combinator.is_pseudo_element());
        let Some(first) = path.next() else {
            return Scope::default();
        };
        let rest: Vec<Combinator> = path.collect();
        if !first.is_sibling() {
            return Scope {
                children: first == Combinator::Child && rest.is_empty(),
                descendants: first != Combinator::Child || !rest.is_empty(),
                ..Scope::default()
            };
        }
        let is_adjacent =
            first == Combinator::NextSibling && rest.first().is_none_or(|next| !next.is_sibling());
        Scope {
            siblings: if is_adjacent {
                Reach::Adjacent
            } else {
                Reach::All
            },
            sibling_descendants: rest.iter().any(|combinator| !combinator.is_sibling()),
            ..Scope::default()
        }
    }
}

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub enum Feature {
    Class(String),
    Id(String),
    Attribute(String),
    Tag(String),
}

#[derive(Clone, Default, Debug)]
pub struct Features {
    classes: FxHashSet<String>,
    ids: FxHashSet<String>,
    attributes: FxHashSet<String>,
    tags: FxHashSet<String>,
}

impl Features {
    fn insert(&mut self, feature: &Feature) {
        match feature {
            Feature::Class(name) => self.classes.insert(name.clone()),
            Feature::Id(name) => self.ids.insert(name.clone()),
            Feature::Attribute(name) => self.attributes.insert(name.to_ascii_lowercase()),
            Feature::Tag(name) => self.tags.insert(name.to_ascii_lowercase()),
        };
    }

    fn extend(&mut self, other: &Features) {
        self.classes.extend(other.classes.iter().cloned());
        self.ids.extend(other.ids.iter().cloned());
        self.attributes.extend(other.attributes.iter().cloned());
        self.tags.extend(other.tags.iter().cloned());
    }

    pub fn matches(&self, element: &crate::tree::Element) -> bool {
        element
            .classes
            .iter()
            .any(|class| self.classes.contains(class.as_str()))
            || element
                .id
                .as_deref()
                .is_some_and(|id| self.ids.contains(id))
            || (!self.attributes.is_empty()
                && element
                    .attrs
                    .iter()
                    .any(|(key, _)| self.attributes.contains(&key.to_ascii_lowercase())))
            || (!self.tags.is_empty()
                && (self.tags.contains(element.tag.as_str())
                    || self.tags.contains(&element.tag.to_ascii_lowercase())))
    }
}

#[derive(Clone, Default, Debug)]
pub struct Targets {
    pub whole: bool,
    pub own: Features,
    pub children: Features,
    pub subtree: Features,
}

impl Targets {
    pub fn merge(&mut self, other: &Targets) {
        self.whole |= other.whole;
        if self.whole {
            return;
        }
        self.own.extend(&other.own);
        self.children.extend(&other.children);
        self.subtree.extend(&other.subtree);
    }

    fn add(&mut self, anchor: &Anchor) {
        let (set, features) = match anchor {
            Anchor::Whole => {
                self.whole = true;
                return;
            }
            Anchor::Features(Kind::Own, features) => (&mut self.own, features),
            Anchor::Features(Kind::Children, features) => (&mut self.children, features),
            Anchor::Features(Kind::Subtree, features) => (&mut self.subtree, features),
        };
        for feature in features {
            set.insert(feature);
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Own,
    Children,
    Subtree,
}

#[derive(Clone)]
enum Anchor {
    Whole,
    Features(Kind, Vec<Feature>),
}

#[derive(Clone, Copy)]
struct Context<'a> {
    is_nth: bool,
    here: &'a Anchor,
    kind: Kind,
    fallback: &'a Anchor,
}

#[derive(Default)]
struct Entry {
    scope: Scope,
    targets: Targets,
}

#[derive(Default)]
pub struct Map {
    classes: FxHashMap<String, Entry>,
    ids: FxHashMap<String, Entry>,
    attributes: FxHashMap<String, Entry>,
    pseudos: FxHashMap<String, Entry>,
}

#[derive(Clone, Copy)]
enum Key {
    Class,
    Id,
    Attribute,
    Pseudo,
}

struct Compounds {
    features: Vec<Vec<Feature>>,
    is_child: bool,
}

fn pseudo_name(pseudo: &crate::select::PseudoClass) -> Option<&'static str> {
    use crate::select::PseudoClass;
    match pseudo {
        PseudoClass::Hover => Some("hover"),
        PseudoClass::Active => Some("active"),
        PseudoClass::Focus => Some("focus"),
        PseudoClass::FocusVisible => Some("focus-visible"),
        PseudoClass::FocusWithin => Some("focus-within"),
        _ => None,
    }
}

fn compounds(selector: &Selector<Impl>) -> Option<Compounds> {
    let mut list = vec![Vec::new()];
    let mut first = None;
    for component in selector.iter_raw_match_order() {
        let feature = match component {
            Component::Combinator(combinator) if combinator.is_pseudo_element() => continue,
            Component::Combinator(Combinator::SlotAssignment | Combinator::Part)
            | Component::Host(_)
            | Component::Slotted(_)
            | Component::NonTSPseudoClass(crate::select::PseudoClass::HostContext(_)) => {
                return None;
            }
            Component::Combinator(combinator) => {
                first.get_or_insert(*combinator);
                list.push(Vec::new());
                continue;
            }
            Component::Class(name) => Feature::Class(name.0.to_string()),
            Component::ID(name) => Feature::Id(name.0.to_string()),
            Component::LocalName(name) => Feature::Tag(name.lower_name.0.to_string()),
            Component::AttributeInNoNamespaceExists { local_name, .. }
            | Component::AttributeInNoNamespace { local_name, .. } => {
                Feature::Attribute(local_name.0.to_string())
            }
            Component::AttributeOther(attribute) => {
                Feature::Attribute(attribute.local_name.0.to_string())
            }
            _ => continue,
        };
        if let Some(last) = list.last_mut() {
            last.push(feature);
        }
    }
    Some(Compounds {
        features: list,
        is_child: first == Some(Combinator::Child),
    })
}

impl Map {
    pub fn add(&mut self, selector: &Selector<Impl>) {
        let context = Context {
            is_nth: false,
            here: &Anchor::Whole,
            kind: Kind::Own,
            fallback: &Anchor::Whole,
        };
        self.walk(selector, &[], context);
    }

    fn walk(&mut self, selector: &Selector<Impl>, outer: &[Combinator], context: Context) {
        let compounds = compounds(selector);
        let kind = |index: usize| -> Kind {
            match index {
                0 => context.kind,
                1 if context.kind == Kind::Own
                    && compounds
                        .as_ref()
                        .is_some_and(|compounds| compounds.is_child) =>
                {
                    Kind::Children
                }
                _ => Kind::Subtree,
            }
        };
        let element = |index: usize| -> Option<Anchor> {
            let Some(compounds) = &compounds else {
                return Some(Anchor::Whole);
            };
            match compounds.features.get(index) {
                Some(features) if !features.is_empty() => {
                    Some(Anchor::Features(kind(index), features.clone()))
                }
                _ if index == 0 => Some(context.fallback.clone()),
                _ => None,
            }
        };
        let nearest = |index: usize| -> Anchor {
            if index == 0 {
                return context.here.clone();
            }
            (0..index)
                .find_map(element)
                .unwrap_or_else(|| context.fallback.clone())
        };
        let mut path = outer.to_vec();
        let mut index = 0;
        let mut anchor = nearest(0);
        for component in selector.iter_raw_match_order() {
            let note = |map: &mut Map, key: Key, name: &str, path: &[Combinator]| {
                map.note(key, name, path, context.is_nth, &anchor);
            };
            match component {
                Component::Combinator(combinator) => {
                    path.insert(0, *combinator);
                    if !combinator.is_pseudo_element() {
                        index += 1;
                        anchor = nearest(index);
                    }
                }
                Component::Class(name) => note(self, Key::Class, &name.0, &path),
                Component::ID(name) => note(self, Key::Id, &name.0, &path),
                Component::AttributeInNoNamespaceExists {
                    local_name,
                    local_name_lower,
                } => {
                    note(self, Key::Attribute, &local_name.0, &path);
                    note(self, Key::Attribute, &local_name_lower.0, &path);
                }
                Component::AttributeInNoNamespace { local_name, .. } => {
                    note(self, Key::Attribute, &local_name.0, &path);
                }
                Component::AttributeOther(attribute) => {
                    note(self, Key::Attribute, &attribute.local_name.0, &path);
                    note(self, Key::Attribute, &attribute.local_name_lower.0, &path);
                }
                Component::Negation(list) | Component::Is(list) | Component::Where(list) => {
                    let fallback = element(index).unwrap_or_else(|| anchor.clone());
                    let inner = Context {
                        here: &anchor,
                        kind: kind(index),
                        fallback: &fallback,
                        ..context
                    };
                    for selector in list.slice() {
                        self.walk(selector, &path, inner);
                    }
                }
                Component::NthOf(data) => {
                    let inner = Context {
                        is_nth: true,
                        ..context
                    };
                    for selector in data.selectors() {
                        self.walk(selector, &path, inner);
                    }
                }
                Component::Host(Some(inner)) | Component::Slotted(inner) => {
                    let whole = Context {
                        here: &Anchor::Whole,
                        fallback: &Anchor::Whole,
                        ..context
                    };
                    self.walk(inner, &path, whole);
                }
                Component::NonTSPseudoClass(crate::select::PseudoClass::HostContext(list)) => {
                    let mut outer = vec![Combinator::Descendant];
                    outer.extend_from_slice(&path);
                    let whole = Context {
                        here: &Anchor::Whole,
                        fallback: &Anchor::Whole,
                        ..context
                    };
                    for inner in list.slice() {
                        self.walk(inner, &outer, whole);
                    }
                }
                Component::NonTSPseudoClass(pseudo) => {
                    if let Some(name) = pseudo_name(pseudo) {
                        note(self, Key::Pseudo, name, &path);
                    }
                }
                _ => {}
            }
        }
    }

    fn note(&mut self, key: Key, name: &str, path: &[Combinator], is_nth: bool, anchor: &Anchor) {
        let map = match key {
            Key::Class => &mut self.classes,
            Key::Id => &mut self.ids,
            Key::Attribute => &mut self.attributes,
            Key::Pseudo => &mut self.pseudos,
        };
        let scope = if is_nth {
            Scope::EVERYTHING
        } else {
            Scope::of(path)
        };
        let entry = map.entry(name.to_owned()).or_default();
        entry.scope.merge(scope);
        if is_nth {
            entry.targets.whole = true;
        } else if scope.descendants && !entry.targets.whole {
            entry.targets.add(anchor);
        }
    }

    pub fn class(&self, name: &str) -> Option<(Scope, &Targets)> {
        self.classes
            .get(name)
            .map(|entry| (entry.scope, &entry.targets))
    }

    pub fn id(&self, name: &str) -> Option<(Scope, &Targets)> {
        self.ids
            .get(name)
            .map(|entry| (entry.scope, &entry.targets))
    }

    pub fn attribute(&self, name: &str) -> Option<(Scope, &Targets)> {
        self.attributes
            .get(name)
            .map(|entry| (entry.scope, &entry.targets))
    }

    pub fn pseudo(&self, name: &str) -> Option<(Scope, &Targets)> {
        self.pseudos
            .get(name)
            .map(|entry| (entry.scope, &entry.targets))
    }
}
