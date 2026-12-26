use crate::layout::Control;
use crate::tree::{BODY, Kind, Namespace, State};
use crate::{Core, NodeId, arity, css, op, scroll_markers};
use rustc_hash::{FxHashMap, FxHashSet};

pub(crate) const OWNED_STATES: u32 = State::ACTIVE | State::TARGET | scroll_markers::TARGETS;

#[derive(Default)]
pub(crate) struct Reconcile {
    nodes: FxHashSet<NodeId>,
    attrs: FxHashMap<NodeId, Vec<u32>>,
    sheets: usize,
    pub(crate) changes: usize,
}

fn ops(words: &[u32]) -> impl Iterator<Item = (u32, &[u32])> {
    let mut at = 0;
    std::iter::from_fn(move || {
        let code = *words.get(at)?;
        let args = words.get(at + 1..at + 1 + arity(code)?)?;
        at += 1 + args.len();
        Some((code, args))
    })
}

impl Core {
    pub(crate) fn start_reconcile(&mut self, words: &[u32]) -> Reconcile {
        let (mut parents, mut hosts) = (FxHashMap::default(), FxHashMap::default());
        for (code, args) in ops(words) {
            match code {
                op::INSERT => _ = parents.insert(args[1], args[0]),
                op::ATTACH_SHADOW | op::ATTACH_FRAME => _ = hosts.insert(args[0], args[1]),
                _ => {}
            }
        }
        let mut state = Reconcile::default();
        for id in 0..self.tree.capacity() as NodeId {
            let parent = self.tree.get(id).and_then(|node| node.dom.parent);
            if parent.is_some() && parent != parents.get(&id).copied() {
                self.remove(id);
                state.changes += 1;
            }
        }
        for id in 0..self.tree.capacity() as NodeId {
            let shadow = self.tree.element(id).and_then(|element| element.shadow);
            if shadow.is_some() && shadow != hosts.get(&id).copied() {
                self.tree.attach_frame(id, None);
                state.changes += 1;
            }
        }
        state
    }

    pub(crate) fn is_current(
        &mut self,
        state: &mut Reconcile,
        code: u32,
        args: &[u32],
        strings: &[String],
    ) -> bool {
        let created = match code {
            op::CREATE_ELEMENT
            | op::CREATE_ELEMENT_NS
            | op::CREATE_TEXT
            | op::CREATE_COMMENT
            | op::CREATE_FRAGMENT => Some(args[0]),
            op::ATTACH_SHADOW | op::ATTACH_FRAME => Some(args[1]),
            _ => None,
        };
        if let Some(id) = created {
            state.nodes.insert(id);
        }
        let text = |index: u32| strings.get(index as usize).map(String::as_str);
        let node = self.tree.get(args[0]);
        let element = node.and_then(|node| node.element());
        let is_current = match code {
            op::CREATE_ELEMENT => {
                state.attrs.entry(args[0]).or_default();
                element.is_some_and(|element| {
                    element.namespace == Namespace::Html
                        && text(args[1]).is_some_and(|tag| element.tag.eq_ignore_ascii_case(tag))
                })
            }
            op::CREATE_ELEMENT_NS => {
                state.attrs.entry(args[0]).or_default();
                element.is_some_and(|element| {
                    Some(element.tag.as_str()) == text(args[1])
                        && Some(self.tree.namespace_uri(element.namespace)) == text(args[2])
                })
            }
            op::CREATE_TEXT => match node.map(|node| &node.kind) {
                Some(Kind::Text(known)) if Some(known.as_str()) == text(args[1]) => true,
                Some(Kind::Text(_)) => {
                    state.changes += 1;
                    return self.apply_op(op::SET_TEXT, args, strings).is_ok();
                }
                _ => false,
            },
            op::CREATE_COMMENT => node.is_some_and(|node| matches!(node.kind, Kind::Comment)),
            op::CREATE_FRAGMENT => node.is_some_and(|node| matches!(node.kind, Kind::Fragment)),
            op::INSERT => {
                let next = (args[2] != op::NONE).then_some(args[2]);
                self.tree.get(args[1]).is_some_and(|child| {
                    child.dom.parent == Some(args[0]) && child.dom.next == next
                })
            }
            op::SET_ATTR => {
                state.attrs.entry(args[0]).or_default().push(args[1]);
                let (Some(name), Some(value)) = (text(args[1]), text(args[2])) else {
                    return false;
                };
                let resolved = self
                    .base_url
                    .as_ref()
                    .filter(|_| name == "style")
                    .and_then(|base| css::absolutize(value, Some(base)));
                element.and_then(|element| element.attr(name))
                    == Some(resolved.as_deref().unwrap_or(value))
            }
            op::SET_STATE => {
                element.is_some_and(|element| (element.state.0 ^ args[1]) & !OWNED_STATES == 0)
            }
            op::SET_NATURAL_SIZE => element.is_some_and(|element| {
                let is_broken = args[1] == u32::MAX && args[2] == u32::MAX;
                let size = (!is_broken && (args[1] > 0 || args[2] > 0))
                    .then_some((args[1] as f32, args[2] as f32));
                element.broken == is_broken
                    && element.natural.as_ref().map(|natural| natural.size) == size
                    && element.natural.as_ref().is_none_or(|natural| {
                        natural.intrinsic.is_none() && natural.orientation == 0
                    })
            }),
            op::SET_LABEL => element.is_some_and(|element| {
                Some(element.label.as_deref().unwrap_or_default()) == text(args[1])
            }),
            op::ATTACH_SHADOW => element.is_some_and(|element| element.shadow == Some(args[1])),
            op::ATTACH_FRAME => element
                .is_some_and(|element| element.shadow == (args[1] != op::NONE).then_some(args[1])),
            op::SET_BASE_URL => {
                text(args[0]).and_then(|base| url::Url::parse(base).ok()) == self.base_url
            }
            op::ADD_SHEET | op::ADD_SCOPED_SHEET => {
                let known = self.styler.author_sheets();
                let is_current = known.get(state.sheets) == Some(&args[0]);
                if !is_current {
                    self.drop_sheets(&known[state.sheets.min(known.len())..]);
                }
                state.sheets += 1;
                is_current
            }
            op::SET_TITLE => text(args[0]) == Some(self.title.as_str()),
            op::ASSIGN_SLOT => {
                self.slots.entry(args[0]).or_default();
                if args[1] != op::NONE {
                    self.slots.entry(args[0]).or_default().push(args[1]);
                }
                return true;
            }
            _ => return false,
        };
        state.changes += usize::from(!is_current);
        is_current
    }

    pub(crate) fn finish_reconcile(&mut self, state: &mut Reconcile, strings: &[String]) {
        let unreached: Vec<NodeId> = (BODY + 1..self.tree.capacity() as NodeId)
            .filter(|id| self.tree.get(*id).is_some() && !state.nodes.contains(id))
            .collect();
        for id in unreached {
            self.destroy(id);
        }
        for &id in state.attrs.keys() {
            if matches!(
                self.control(id),
                Some(Control::TextField | Control::TextArea)
            ) {
                self.changes.attributes.push(id);
            }
        }
        for (&id, names) in &state.attrs {
            let stale: Vec<String> = self
                .tree
                .element(id)
                .into_iter()
                .flat_map(|element| &element.attrs)
                .map(|(name, _)| name)
                .filter(|name| {
                    !names
                        .iter()
                        .any(|&index| strings.get(index as usize) == Some(name))
                })
                .cloned()
                .collect();
            state.changes += stale.len();
            for name in stale {
                self.remove_attribute(id, &name);
            }
        }
        let known = self.styler.author_sheets();
        let extra = &known[state.sheets.min(known.len())..];
        state.changes += extra.len();
        self.drop_sheets(extra);
        let tree = &self.tree;
        self.slots.retain(|&slot, nodes| {
            tree.element(slot)
                .is_some_and(|element| element.assigned != *nodes)
        });
        state.changes += self.slots.len();
    }

    fn drop_sheets(&mut self, ids: &[u32]) {
        for &id in ids {
            self.styler.remove_sheet(id);
        }
        if !ids.is_empty() {
            self.full_restyle = true;
            self.a11y.invalidate();
        }
    }
}
