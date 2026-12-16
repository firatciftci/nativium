use crate::Core;
use crate::container;
use crate::layout::{self, Frame};
use crate::style::{ComputedStyle, Position};
use crate::tree::{BODY, HTML, NodeId};

pub struct Offset {
    pub parent: Option<NodeId>,
    pub border_box: Frame,
    pub reference: [f32; 2],
}

pub(crate) fn contains_fixed(style: &ComputedStyle) -> bool {
    layout::holds_fixed(style)
        || container::used_contain(style, false)
            & (container::CONTAIN_LAYOUT | container::CONTAIN_PAINT)
            != 0
}

pub(crate) fn contains_absolute(style: &ComputedStyle) -> bool {
    style.position != Position::Static || contains_fixed(style)
}

impl Core {
    pub(crate) fn fragment_origin(&self, mut index: usize) -> [f32; 2] {
        let mut origin = [0.0, 0.0];
        loop {
            let node = &self.render[index];
            origin[0] += node.frame.x;
            origin[1] += node.frame.y;
            match node
                .parent
                .and_then(|parent| self.render_index.get(&parent))
            {
                Some(&parent) if parent < index => index = parent,
                _ => return origin,
            }
        }
    }

    pub(crate) fn parent_element(&self, id: NodeId) -> Option<NodeId> {
        let mut current = self.tree.get(id)?.parent;
        while let Some(parent) = current {
            if self.tree.element(parent).is_some() {
                return Some(parent);
            }
            current = self.tree.get(parent)?.parent;
        }
        None
    }

    fn is_root(&self, id: NodeId) -> bool {
        id == HTML || self.tree.is_document_root(id)
    }

    fn is_body(&self, id: NodeId) -> bool {
        id == BODY
            || self
                .tree
                .element(id)
                .is_some_and(|element| element.tag == "body")
                && self
                    .tree
                    .get(id)
                    .and_then(|node| node.parent)
                    .is_some_and(|parent| self.is_root(parent))
    }

    fn origin_of(&self, id: NodeId) -> Option<[f32; 2]> {
        self.render_index
            .get(&id)
            .map(|&index| self.fragment_origin(index))
    }

    fn document_origin(&self, id: NodeId) -> [f32; 2] {
        let mut current = Some(id);
        while let Some(at) = current {
            if self.is_root(at) {
                return self.origin_of(at).unwrap_or([0.0, 0.0]);
            }
            current = self.tree.get(at).and_then(|node| node.parent);
        }
        [0.0, 0.0]
    }

    fn offset_parent(&self, id: NodeId, style: &ComputedStyle) -> Option<NodeId> {
        if self.is_root(id) || self.is_body(id) {
            return None;
        }
        let fixed = style.position == Position::Fixed;
        let positioned = style.position != Position::Static;
        let mut current = self.parent_element(id);
        while let Some(ancestor) = current {
            current = self.parent_element(ancestor);
            let Some(outer) = self.style(ancestor) else {
                continue;
            };
            if self.fragments(ancestor).is_empty() {
                continue;
            }
            if fixed {
                if contains_fixed(outer) {
                    return Some(ancestor);
                }
                continue;
            }
            let tag = self
                .tree
                .element(ancestor)
                .map_or("", |element| element.tag.as_str());
            if contains_absolute(outer)
                || self.is_body(ancestor)
                || (!positioned && matches!(tag, "table" | "td" | "th"))
                || outer.effective_zoom != style.effective_zoom
            {
                return Some(ancestor);
            }
        }
        None
    }

    pub fn offset(&mut self, id: NodeId) -> Option<Offset> {
        self.update();
        let style = self.style(id)?.clone();
        let start = *self.render_index.get(&id)?;
        let count = self.fragments(id).len();
        if count == 0 {
            return None;
        }
        let [x, y] = self.fragment_origin(start);
        let mut border_box = Frame {
            x,
            y,
            width: self.render[start].frame.width,
            height: self.render[start].frame.height,
        };
        for index in start + 1..start + count {
            let [x, y] = self.fragment_origin(index);
            let frame = &self.render[index].frame;
            border_box = Frame::bounding(
                border_box,
                Frame {
                    x,
                    y,
                    width: frame.width,
                    height: frame.height,
                },
            );
        }
        border_box.x = x;
        border_box.y = y;
        let parent = self.offset_parent(id, &style);
        let reference = match parent {
            _ if self.is_root(id) || self.is_body(id) => [x, y],
            Some(parent) if self.is_body(parent) => {
                if self
                    .style(parent)
                    .is_some_and(|body| body.position == Position::Static)
                {
                    self.document_origin(parent)
                } else {
                    self.origin_of(parent).unwrap_or([0.0, 0.0])
                }
            }
            Some(parent) => match (self.origin_of(parent), self.style(parent)) {
                (Some([x, y]), Some(outer)) => [x + outer.border(3), y + outer.border(0)],
                _ => [0.0, 0.0],
            },
            None => self.document_origin(id),
        };
        Some(Offset {
            parent,
            border_box,
            reference,
        })
    }
}
