use crate::Core;
use crate::container;
use crate::letter::{is_atomic, is_container};
use crate::select::PseudoElement;
use crate::style::{ComputedStyle, Display, Float, Position};
use crate::tree::Pseudo;
use crate::tree::{Element, FIRST_LETTER, FIRST_LINE, Kind, NodeId};

impl Core {
    pub(crate) fn track_line(&mut self, id: NodeId, rem: f32, initial: &ComputedStyle) {
        if !self.styler.has_first_line() && self.line_blocks.is_empty() {
            return;
        }
        self.lines_stale = true;
        let wanted = self.styler.has_first_line()
            && self.styles[id].as_deref().is_some_and(is_container)
            && self
                .tree
                .element(id)
                .is_some_and(|element| !element.svg && !is_atomic(element));
        match wanted.then(|| self.line_style(id, rem, initial)).flatten() {
            Some(style) => {
                self.line_blocks.insert(id, style);
            }
            None => {
                self.line_blocks.remove(&id);
            }
        }
    }

    fn lookup(&self, rem: f32) -> container::Lookup<'_> {
        container::Lookup {
            tree: &self.tree,
            styles: &self.styles,
            sizes: &self.containers,
            rem,
            rlh: self.rlh,
            viewport: [self.env.width, self.env.height],
            measurer: self.measurer.as_ref(),
        }
    }

    fn line_style(
        &self,
        block: NodeId,
        rem: f32,
        initial: &ComputedStyle,
    ) -> Option<ComputedStyle> {
        let parent = self.styles[block].as_deref()?;
        self.styler.compute_pseudo(
            &self.lookup(rem),
            block,
            PseudoElement::FirstLine,
            parent,
            initial,
            &self.env,
        )
    }

    fn first_block_child(&self, block: NodeId) -> Option<NodeId> {
        let collapses = self.styles[block]
            .as_deref()
            .is_some_and(|style| style.white_space.collapses());
        let first = self
            .tree
            .children(block)
            .find(|&child| match &self.tree.node(child).kind {
                Kind::Text(text) => !(collapses && text.chars().all(char::is_whitespace)),
                Kind::Element(_) => self.styles[child].as_deref().is_some_and(|style| {
                    style.display != Display::None
                        && style.float == Float::None
                        && !matches!(style.position, Position::Absolute | Position::Fixed)
                }),
                Kind::Comment | Kind::Fragment => false,
            })?;
        let element = self.tree.element(first)?;
        let style = self.styles[first].as_deref()?;
        (style.display == Display::Block && !element.svg && !is_atomic(element)).then_some(first)
    }

    fn line_inlines(
        &self,
        parent: NodeId,
        inherited: &ComputedStyle,
        rem: f32,
        initial: &ComputedStyle,
        out: &mut Vec<(NodeId, ComputedStyle)>,
    ) {
        for child in self.tree.children(parent) {
            let (Some(element), Some(own)) =
                (self.tree.element(child), self.styles[child].as_deref())
            else {
                continue;
            };
            let inline = match own.display {
                Display::Inline => !is_atomic(element) && element.tag != FIRST_LETTER,
                Display::Contents => true,
                _ => false,
            };
            if !inline
                || own.float != Float::None
                || matches!(own.position, Position::Absolute | Position::Fixed)
            {
                continue;
            }
            let lookup = self.lookup(rem);
            let computed = match Pseudo::of_tag(&element.tag) {
                Some(pseudo) => self.styler.compute_pseudo(
                    &lookup,
                    parent,
                    PseudoElement::of(pseudo),
                    inherited,
                    initial,
                    &self.env,
                ),
                None if element.tag.starts_with("::") => None,
                None => Some(
                    self.styler
                        .compute_unshared(&lookup, child, inherited, initial, &self.env),
                ),
            };
            let Some(mut style) = computed else {
                continue;
            };
            style.display = own.display;
            style.float = own.float;
            style.position = own.position;
            style.settle_flow();
            self.line_inlines(child, &style, rem, initial, out);
            out.push((child, style));
        }
    }

    pub(crate) fn sync_lines(&mut self, rem: f32, initial: &ComputedStyle) {
        if !std::mem::take(&mut self.lines_stale) {
            return;
        }
        let mut blocks: Vec<NodeId> = self.line_blocks.keys().copied().collect();
        blocks.sort_unstable();
        let mut wanted: Vec<(NodeId, ComputedStyle)> = Vec::new();
        let mut boxes: Vec<(NodeId, ComputedStyle)> = Vec::new();
        for block in blocks {
            if self.tree.get(block).is_none() {
                self.line_blocks.remove(&block);
                continue;
            }
            let pseudo = self.line_blocks[&block].clone();
            let painted = pseudo.background_color.resolve(pseudo.color).a > 0.0
                || pseudo.paint.has_background_image();
            let mut root = block;
            while let Some(own) = self.styles[root].as_deref() {
                let mut style = ComputedStyle::inheriting(&pseudo, own);
                style.text_decoration_line = 0;
                style.settle_flow();
                self.line_inlines(root, &style, rem, initial, &mut wanted);
                wanted.push((root, style));
                if painted {
                    boxes.push((root, pseudo.clone()));
                }
                match self.first_block_child(root) {
                    Some(child) if !self.line_blocks.contains_key(&child) => root = child,
                    _ => break,
                }
            }
        }
        let mut touched: Vec<NodeId> = Vec::new();
        let styles = std::mem::take(&mut self.layout.first_lines);
        self.layout.first_lines = self.place_proxies(styles, wanted, &mut touched);
        let painted = std::mem::take(&mut self.layout.first_line_boxes);
        self.layout.first_line_boxes = self.place_proxies(painted, boxes, &mut touched);
        for element in touched {
            if self.tree.get(element).is_some() {
                self.layout.invalidate(&self.tree, element);
            }
        }
    }

    fn place_proxies(
        &mut self,
        mut previous: rustc_hash::FxHashMap<NodeId, NodeId>,
        wanted: Vec<(NodeId, ComputedStyle)>,
        touched: &mut Vec<NodeId>,
    ) -> rustc_hash::FxHashMap<NodeId, NodeId> {
        let mut placed = rustc_hash::FxHashMap::default();
        for (element, style) in wanted {
            let proxy = previous.remove(&element).unwrap_or_else(|| {
                touched.push(element);
                self.tree
                    .create_pseudo(Kind::Element(Box::new(Element::new(FIRST_LINE))))
            });
            self.styles.ensure(&self.tree, None);
            self.restyle.ensure(&self.tree, 0);
            if self.styles[proxy].as_deref() != Some(&style) {
                touched.push(element);
                self.styles[proxy] = Some(std::rc::Rc::new(style));
            }
            self.tree.set_owner(proxy, Some(element));
            placed.insert(element, proxy);
        }
        for (element, proxy) in previous {
            touched.push(element);
            self.tree.set_owner(proxy, None);
            self.tree.destroy(proxy);
        }
        placed
    }
}
