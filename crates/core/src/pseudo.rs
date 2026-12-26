use rustc_hash::FxHashMap as HashMap;
use std::rc::Rc;

use crate::generated::{self, Content, Item, ListStyle, Marker};
use crate::paint::Image;
use crate::select::{ButtonArg, Generated, PseudoElement, Virtual};
use crate::style::{ChangedVars, ComputedStyle, Display, Profile, TextAlign, WhiteSpace};
use crate::tree::{Element, Kind, LabeledInput, NodeId, Pseudo, State, is_pseudo};
use crate::values::Len;
use crate::{Core, container};

const NO_GENERATED: [&str; 12] = [
    "img", "input", "textarea", "select", "br", "iframe", "video", "audio", "canvas", "embed",
    "object", "wbr",
];

const MARKER_PROPERTIES: [&str; 15] = [
    "color",
    "font-size",
    "font-weight",
    "font-style",
    "font-family",
    "font-variant-numeric",
    "font-feature-settings",
    "letter-spacing",
    "word-spacing",
    "white-space-collapse",
    "text-wrap-mode",
    "text-transform",
    "unicode-bidi",
    "direction",
    "content",
];

fn marker_style(
    resolved: ComputedStyle,
    list_item: &ComputedStyle,
    initial: &ComputedStyle,
) -> ComputedStyle {
    let mut style = ComputedStyle::inheriting(list_item, initial);
    for name in MARKER_PROPERTIES {
        style.copy(name, &resolved);
    }
    style.vars = resolved.vars;
    style.var_refs = resolved.var_refs;
    style.explicit_inherit = resolved.explicit_inherit;
    let is_inside = list_item.generated.list_style_inside;
    Rc::make_mut(&mut style.generated).marker = Some(if is_inside {
        Marker::Inside
    } else {
        Marker::Outside
    });
    style
}

fn size_symbol(style: &mut ComputedStyle, symbol: &str, ascent: f32) {
    let is_inside = style.generated.marker == Some(Marker::Inside);
    style.display = if is_inside {
        Display::Inline
    } else {
        Display::InlineBlock
    };
    let mode = crate::layout::writing::Mode::of(style);
    let size = Some(Len::px(generated::symbol_size(
        symbol,
        style.font_size,
        ascent,
    )));
    if mode.vertical() {
        style.height = size;
    } else {
        style.width = size;
    }
    if is_inside {
        let scale = crate::device::scale();
        let (start, end) = if generated::is_disclosure(symbol) {
            (0.0, (0.4 * style.font_size * 64.0).floor() / 64.0 / scale)
        } else {
            (-1.0 / scale, style.font_size)
        };
        let (start_side, end_side) = if style.rtl { (1, 3) } else { (3, 1) };
        style.margin[mode.side(start_side)] = Some(Len::px(start));
        style.margin[mode.side(end_side)] = Some(Len::px(end));
    }
}

fn labeled(mut style: ComputedStyle, text: &str) -> ComputedStyle {
    style.display = Display::Inline;
    Rc::make_mut(&mut style.generated).content =
        Content::Items(vec![Item::Text(Rc::from(text))], None);
    style
}

pub(crate) fn button_mask(pseudo: Pseudo, style: &ComputedStyle) -> u16 {
    let logical = match pseudo {
        Pseudo::ScrollButtonBlockStart => (ButtonArg::BlockStart, 0),
        Pseudo::ScrollButtonInlineEnd => (ButtonArg::InlineEnd, 1),
        Pseudo::ScrollButtonBlockEnd => (ButtonArg::BlockEnd, 2),
        _ => (ButtonArg::InlineStart, 3),
    };
    let (arg, mut side) = logical;
    if style.rtl && side % 2 == 1 {
        side = 4 - side;
    }
    let physical = crate::layout::writing::Mode::of(style).side(side);
    ButtonArg::All.bit() | arg.bit() | ButtonArg::ALL[1 + physical].bit()
}

fn wants_box(style: &ComputedStyle) -> bool {
    style.display != Display::None && matches!(style.generated.content, Content::Items(..))
}

fn is_ordered(pseudo: Pseudo, style: &ComputedStyle) -> bool {
    match &style.generated.content {
        Content::Items(items, alt) => items
            .iter()
            .chain(alt.iter().flatten())
            .any(Item::is_ordered),
        _ => {
            pseudo == Pseudo::Marker
                && matches!(&style.generated.list_style_type, ListStyle::Named(name) if generated::format(1, name) != generated::format(2, name))
        }
    }
}

fn resolve_attributes(style: &mut ComputedStyle, element: &Element) {
    let Content::Items(items, alt) = &style.generated.content else {
        return;
    };
    let has_attr = |items: &[Item]| items.iter().any(|item| matches!(item, Item::Attr(_)));
    if !has_attr(items) && !alt.as_deref().is_some_and(has_attr) {
        return;
    }
    let resolve = |items: &[Item]| -> Vec<Item> {
        let mut out: Vec<Item> = Vec::new();
        for item in items {
            let item = match item {
                Item::Attr(name) => Item::Text(Rc::from(element.attr(name).unwrap_or(""))),
                other => other.clone(),
            };
            match (out.last_mut(), &item) {
                (Some(Item::Text(previous)), Item::Text(text)) => {
                    *previous = Rc::from(format!("{previous}{text}"));
                }
                _ => out.push(item),
            }
        }
        out
    };
    let content = Content::Items(resolve(items), alt.as_deref().map(resolve));
    Rc::make_mut(&mut style.generated).content = content;
}

fn integer(element: &Element, name: &str) -> Option<i32> {
    element.attr(name)?.trim().parse::<i32>().ok()
}

struct Instance {
    value: i32,
    owner: NodeId,
    reversed: bool,
    depth: usize,
}

#[derive(Default)]
struct Counters {
    scopes: HashMap<Rc<str>, Vec<Instance>>,
    quotes: usize,
    contained: Vec<(NodeId, usize)>,
}

impl Counters {
    fn innermost(&mut self, name: &Rc<str>, owner: NodeId) -> &mut Instance {
        let depth = self.contained.len();
        let stack = self.scopes.entry(name.clone()).or_default();
        if stack.last().is_none_or(|top| top.depth < depth) {
            stack.push(Instance {
                value: 0,
                owner,
                reversed: false,
                depth,
            });
        }
        stack.last_mut().expect("instance")
    }

    fn reset(&mut self, name: &Rc<str>, value: i32, owner: NodeId, reversed: bool) {
        let stack = self.scopes.entry(name.clone()).or_default();
        match stack.last_mut() {
            Some(top) if top.owner == owner => {
                top.value = value;
                top.reversed = reversed;
            }
            _ => stack.push(Instance {
                value,
                owner,
                reversed,
                depth: self.contained.len(),
            }),
        }
    }

    fn release(&mut self, owner: NodeId) {
        for stack in self.scopes.values_mut() {
            while stack.last().is_some_and(|top| top.owner == owner) {
                stack.pop();
            }
        }
        if let Some(&(boundary, quotes)) = self.contained.last()
            && boundary == owner
        {
            self.contained.pop();
            self.quotes = quotes;
        }
    }

    fn value(&self, name: &str) -> i32 {
        self.scopes
            .get(name)
            .and_then(|stack| stack.last())
            .map_or(0, |top| top.value)
    }

    fn values(&self, name: &str) -> Vec<i32> {
        self.scopes
            .get(name)
            .map(|stack| stack.iter().map(|instance| instance.value).collect())
            .unwrap_or_default()
    }
}

fn boxless_value(style: &ComputedStyle, pseudo: PseudoElement, name: &str) -> Option<String> {
    if let Some(target) = crate::style::alias(name) {
        return boxless_value(style, pseudo, target);
    }
    if let Some(physical) = crate::style::logical(name) {
        let mode = crate::layout::writing::Mode::of(style);
        return boxless_value(
            style,
            pseudo,
            &crate::style::orient(&physical, mode, style.rtl),
        );
    }
    if crate::computed::is_shorthand(name) {
        return crate::computed::shorthand(name, style, |longhand| {
            boxless_value(style, pseudo, longhand)
        });
    }
    let value = style.css_value(name).or_else(|| {
        crate::initial::value(name).map(|value| {
            if value == "currentcolor" {
                style.color.to_css()
            } else {
                value.to_owned()
            }
        })
    })?;
    let generated = matches!(pseudo, PseudoElement::Before | PseudoElement::After);
    Some(if generated && name == "content" && value == "normal" {
        "none".to_owned()
    } else {
        value
    })
}

impl Core {
    pub(crate) fn boxless_pseudo_value(
        &mut self,
        id: NodeId,
        pseudo: &str,
        name: &str,
    ) -> Option<String> {
        if pseudo.starts_with("::view-transition") {
            if let Some(style) = self.absent_transition_style(id, pseudo) {
                return boxless_value(&style, PseudoElement::Unrendered("view-transition"), name);
            }
            let parent = self.styles.get(id).and_then(Option::as_deref)?;
            let initial = ComputedStyle::initial(&self.env);
            let style = ComputedStyle::inheriting(parent, &initial);
            return boxless_value(&style, PseudoElement::Unrendered("view-transition"), name);
        }
        let pseudo = match pseudo {
            "::before" => PseudoElement::Before,
            "::after" => PseudoElement::After,
            "::marker" => PseudoElement::Marker,
            "::backdrop" => PseudoElement::Backdrop,
            "::first-letter" => PseudoElement::FirstLetter,
            "::first-line" => PseudoElement::FirstLine,
            _ => return None,
        };
        let initial = ComputedStyle::initial(&self.env);
        let parent = self.styles.get(id).and_then(Option::as_deref)?;
        let rem = self.styles[crate::tree::HTML]
            .as_deref()
            .map_or(self.env.medium(), |style| style.font_size);
        let lookup = container::Lookup {
            tree: &self.tree,
            styles: &self.styles,
            sizes: &self.containers,
            rem,
            rlh: self.rlh,
            viewport: [self.env.width, self.env.height],
            measurer: self.measurer.as_ref(),
        };
        let mut style = self
            .styler
            .compute_pseudo(&lookup, id, pseudo, parent, &initial, &self.env)
            .unwrap_or_else(|| ComputedStyle::inheriting(parent, &initial));
        if pseudo == PseudoElement::Marker {
            Rc::make_mut(&mut style.generated).marker =
                Some(if parent.generated.list_style_inside {
                    Marker::Inside
                } else {
                    Marker::Outside
                });
        }
        boxless_value(&style, pseudo, name)
    }

    pub(crate) fn cue_styles(
        &mut self,
        id: NodeId,
        runs: &[Vec<crate::select::CueNode>],
    ) -> Option<serde_json::Value> {
        self.update();
        let node = self.fragments(id).first()?;
        let [width, height] = self.client_size(node);
        let padding = node.padding;
        let size = (width - padding[1] - padding[3]).min(height - padding[0] - padding[2]) * 0.05;
        let initial = ComputedStyle::initial(&self.env);
        let video = self.styles.get(id).and_then(Option::as_deref)?;
        let rem = self.styles[crate::tree::HTML]
            .as_deref()
            .map_or(self.env.medium(), |style| style.font_size);
        let lookup = container::Lookup {
            tree: &self.tree,
            styles: &self.styles,
            sizes: &self.containers,
            rem,
            rlh: self.rlh,
            viewport: [self.env.width, self.env.height],
            measurer: self.measurer.as_ref(),
        };
        let mut base = ComputedStyle::inheriting(video, &initial);
        base.font_size = size;
        base.font_family = std::rc::Rc::from("sans-serif");
        let style_of = |pseudo: PseudoElement, parent: &ComputedStyle| {
            self.styler
                .compute_pseudo(&lookup, id, pseudo, parent, &initial, &self.env)
                .unwrap_or_else(|| ComputedStyle::inheriting(parent, &initial))
        };
        let root = style_of(PseudoElement::Cue(0), &base);
        let over = |top: [f32; 4], bottom: [f32; 4]| {
            let alpha = top[3] + bottom[3] * (1.0 - top[3]);
            if alpha <= 0.0 {
                return [0.0; 4];
            }
            let mix = |index: usize| {
                (top[index] * top[3] + bottom[index] * bottom[3] * (1.0 - top[3])) / alpha
            };
            [mix(0), mix(1), mix(2), alpha]
        };
        let rgba = |color: crate::values::Rgba, opacity: f32| {
            [color.r, color.g, color.b, color.a * opacity]
        };
        let outline = |style: &ComputedStyle, opacity: f32, shown: bool| {
            let paint = &style.paint;
            if !shown || paint.outline_style == 0 || paint.outline_width <= 0.0 {
                return serde_json::Value::Null;
            }
            serde_json::json!({
                "width": paint.outline_width,
                "offset": paint.outline_offset,
                "style": crate::paint::OUTLINE_STYLES[usize::from(paint.outline_style)],
                "color": rgba(paint.outline_color.resolve(style.color), opacity),
            })
        };
        let mut out = Vec::with_capacity(runs.len());
        for path in runs {
            let mut style = root.clone();
            let mut opacity = root.opacity;
            let mut lines = root.text_decoration_line;
            let mut shown = root.visible;
            let mut background = if root.visible {
                rgba(root.background_color.resolve(root.color), opacity)
            } else {
                [0.0; 4]
            };
            let mut outlines = vec![outline(&root, opacity, shown)];
            for node in path {
                style = crate::select::with_cue_node(node, || {
                    style_of(PseudoElement::Cue(crate::select::CUE_NODE), &style)
                });
                opacity *= style.opacity;
                lines |= style.text_decoration_line;
                shown = style.visible;
                outlines.push(outline(&style, opacity, shown));
                if shown {
                    background = over(
                        rgba(style.background_color.resolve(style.color), opacity),
                        background,
                    );
                }
            }
            out.push(serde_json::json!({
                "color": rgba(style.color, if shown { opacity } else { 0.0 }),
                "background": background,
                "size": style.font_size,
                "weight": style.font_weight,
                "italic": style.italic,
                "underline": lines & crate::style::Decoration::UNDERLINE != 0,
                "through": lines & crate::style::Decoration::LINE_THROUGH != 0,
                "family": style.font_family.as_ref(),
                "shadows": style
                    .text
                    .shadows
                    .iter()
                    .filter(|_| shown)
                    .map(|shadow| {
                        serde_json::json!({
                            "x": shadow.x,
                            "y": shadow.y,
                            "blur": shadow.blur,
                            "color": rgba(shadow.color.resolve(style.color), opacity),
                        })
                    })
                    .collect::<Vec<_>>(),
                "outlines": outlines,
            }));
        }
        Some(serde_json::Value::Array(out))
    }

    fn pseudo_style(
        &mut self,
        id: NodeId,
        pseudo: Pseudo,
        rem: f32,
        initial: &ComputedStyle,
    ) -> Option<ComputedStyle> {
        let style = self.styles[id].as_deref()?;
        if pseudo == Pseudo::Backdrop {
            return self.backdrop_style(id, style, rem, initial);
        }
        let is_marker = pseudo == Pseudo::Marker;
        if (is_marker && !style.generated.list_item)
            || matches!(style.display, Display::None | Display::Contents)
        {
            return None;
        }
        if pseudo.is_hoisted() {
            return self.scroll_pseudo_style(id, pseudo, rem, initial);
        }
        let element = self.tree.element(id)?;
        if let Some(widget) = crate::parts::Widget::of(element) {
            return self.widget_pseudo(id, widget, pseudo, initial);
        }
        if let Some(input) = element.labeled_input() {
            return self.input_pseudo(id, input, pseudo, initial, rem);
        }
        if crate::capability::is_capability(element) {
            return self.capability_pseudo(id, pseudo, initial, rem);
        }
        if element.is_menu_list() {
            if pseudo != Pseudo::Before {
                return None;
            }
            let label = self
                .tree
                .selected_options(id)
                .first()
                .map(|&option| self.tree.option_label(option))
                .unwrap_or_default();
            let mut inner = labeled(ComputedStyle::inheriting(style, initial), &label);
            inner.display = Display::Block;
            inner.min_width = Some(Len::px(0.0));
            inner.flex_grow = 1.0;
            if style.appearance && self.env.profile == Profile::Ios {
                let vertical = crate::layout::writing::Mode::of(style).vertical();
                let end = match (vertical, style.rtl) {
                    (false, false) => 1,
                    (false, true) => 3,
                    (true, false) => 2,
                    (true, true) => 0,
                };
                inner.padding[end] = Len::px((style.font_size + style.border(0)).trunc());
            } else if style.appearance {
                let [start, end] = if style.rtl { [1, 3] } else { [3, 1] };
                let internal = |px: f32| Len::px(crate::device::trunc(px));
                inner.padding[0] = internal(1.0);
                inner.padding[2] = internal(1.0);
                inner.padding[start] = internal(4.0);
                inner.padding[end] = internal(1.0 + self.measurer.menu_list_arrow());
            }
            return Some(inner);
        }
        if element.tag == "optgroup" && !element.svg && pseudo == Pseudo::Before {
            let mut label = labeled(
                ComputedStyle::inheriting(style, initial),
                element.attr("label").unwrap_or_default(),
            );
            label.display = Display::Block;
            label.padding = [Len::px(0.0), Len::px(2.0), Len::px(1.0), Len::px(2.0)];
            label.min_height = Some(Len::px(1.2 * style.font_size));
            return Some(label);
        }
        if element.svg || NO_GENERATED.contains(&element.tag.as_str()) {
            return None;
        }
        let is_listed = is_marker
            && (style.generated.list_style_type != ListStyle::None
                || style.generated.list_style_image.0 != Image::None);
        if !is_listed && !self.styler.may_generate(&self.tree, id, pseudo, None) {
            return None;
        }
        let lookup = container::Lookup {
            tree: &self.tree,
            styles: &self.styles,
            sizes: &self.containers,
            rem,
            rlh: self.rlh,
            viewport: [self.env.width, self.env.height],
            measurer: self.measurer.as_ref(),
        };
        let resolved = self.styler.compute_pseudo(
            &lookup,
            id,
            PseudoElement::of(pseudo),
            style,
            initial,
            &self.env,
        )?;
        let mut resolved = resolved;
        resolve_attributes(&mut resolved, element);
        if pseudo != Pseudo::Marker {
            return wants_box(&resolved).then_some(resolved);
        }
        let mut marker = marker_style(resolved, style, initial);
        if marker.generated.content == Content::Normal {
            let image = match &marker.generated.list_style_image.0 {
                Image::None => None,
                Image::Url(url) => self.image_usable(url),
                Image::Set(set) => self.image_usable(&set.url),
                Image::Gradient(_) => Some(()),
            }
            .map(|()| marker.generated.list_style_image.clone());
            if image.is_some() && marker.generated.marker == Some(Marker::Inside) {
                let mode = crate::layout::writing::Mode::of(&marker);
                let (start, end) = if marker.rtl { (1, 3) } else { (3, 1) };
                marker.margin[mode.side(start)] = Some(Len::px(0.0));
                marker.margin[mode.side(end)] = Some(Len::px(generated::IMAGE_GAP));
            }
            Rc::make_mut(&mut marker.generated).marker_image = image;
        }
        if let Some(symbol) = marker.generated.symbol().map(str::to_owned) {
            let ascent = self.layout.ascent(&marker, &*self.measurer);
            size_symbol(&mut marker, &symbol, ascent);
        }
        let shown = match &marker.generated.content {
            Content::Normal => {
                marker.generated.list_style_type != ListStyle::None
                    || marker.generated.marker_image.is_some()
            }
            Content::None => false,
            Content::Items(..) => true,
        };
        shown.then_some(marker)
    }

    fn scroll_pseudo_style(
        &self,
        id: NodeId,
        pseudo: Pseudo,
        rem: f32,
        initial: &ComputedStyle,
    ) -> Option<ComputedStyle> {
        let style = self.styles[id].as_deref()?;
        let element = self.tree.element(id)?;
        if element.svg || NO_GENERATED.contains(&element.tag.as_str()) {
            return None;
        }
        let kind = match pseudo {
            Pseudo::ScrollMarkerGroup => Generated::Group,
            Pseudo::ScrollMarker => Generated::Marker,
            _ => Generated::Button(button_mask(pseudo, style)),
        };
        let state = self
            .tree
            .pseudo(id, pseudo)
            .and_then(|node| self.tree.element(node))
            .map_or_else(State::default, |element| element.state);
        let virt = Virtual { kind, state };
        let is_group = pseudo == Pseudo::ScrollMarkerGroup;
        if is_group {
            if style.scroll_marker_group.is_none() || !self.is_scroll_container(id) {
                return None;
            }
        } else if !self.styler.may_generate(&self.tree, id, pseudo, Some(virt)) {
            return None;
        }
        let lookup = container::Lookup {
            tree: &self.tree,
            styles: &self.styles,
            sizes: &self.containers,
            rem,
            rlh: self.rlh,
            viewport: [self.env.width, self.env.height],
            measurer: self.measurer.as_ref(),
        };
        let mut resolved = self.styler.compute_virtual(
            &lookup,
            id,
            PseudoElement::of(pseudo),
            virt,
            style,
            initial,
            &self.env,
        )?;
        if is_group {
            return (resolved.display != Display::None).then_some(resolved);
        }
        resolve_attributes(&mut resolved, element);
        wants_box(&resolved).then_some(resolved)
    }

    fn backdrop_style(
        &self,
        id: NodeId,
        style: &ComputedStyle,
        rem: f32,
        initial: &ComputedStyle,
    ) -> Option<ComputedStyle> {
        let element = self.tree.element(id)?;
        if matches!(style.display, Display::None | Display::Contents)
            || !element.state.has(
                crate::tree::State::MODAL
                    | crate::tree::State::POPOVER_OPEN
                    | crate::tree::State::FULLSCREEN,
            )
        {
            return None;
        }
        let lookup = container::Lookup {
            tree: &self.tree,
            styles: &self.styles,
            sizes: &self.containers,
            rem,
            rlh: self.rlh,
            viewport: [self.env.width, self.env.height],
            measurer: self.measurer.as_ref(),
        };
        let resolved = self.styler.compute_pseudo(
            &lookup,
            id,
            PseudoElement::Backdrop,
            style,
            initial,
            &self.env,
        )?;
        (resolved.display != Display::None).then_some(resolved)
    }

    fn capability_pseudo(
        &self,
        id: NodeId,
        pseudo: Pseudo,
        initial: &ComputedStyle,
        rem: f32,
    ) -> Option<ComputedStyle> {
        let style = self.styles[id].as_deref()?;
        let element = self.tree.element(id)?;
        match pseudo {
            Pseudo::Before => {
                let lookup = container::Lookup {
                    tree: &self.tree,
                    styles: &self.styles,
                    sizes: &self.containers,
                    rem,
                    rlh: self.rlh,
                    viewport: [self.env.width, self.env.height],
                    measurer: self.measurer.as_ref(),
                };
                let resolved = self.styler.compute_pseudo(
                    &lookup,
                    id,
                    PseudoElement::PermissionIcon,
                    style,
                    initial,
                    &self.env,
                )?;
                let icon = crate::capability::icon(resolved, element);
                (icon.display != Display::None).then_some(icon)
            }
            Pseudo::After => Some(crate::capability::text(
                style,
                initial,
                crate::capability::label(element, &style.language),
            )),
            _ => None,
        }
    }

    fn input_pseudo(
        &self,
        id: NodeId,
        input: LabeledInput,
        pseudo: Pseudo,
        initial: &ComputedStyle,
        rem: f32,
    ) -> Option<ComputedStyle> {
        let style = self.styles[id].as_deref()?;
        let element = self.tree.element(id)?;
        match (input, pseudo) {
            (LabeledInput::File, Pseudo::Before) => {
                let lookup = container::Lookup {
                    tree: &self.tree,
                    styles: &self.styles,
                    sizes: &self.containers,
                    rem,
                    rlh: self.rlh,
                    viewport: [self.env.width, self.env.height],
                    measurer: self.measurer.as_ref(),
                };
                let mut button = self.styler.compute_pseudo(
                    &lookup,
                    id,
                    PseudoElement::FileSelectorButton(false),
                    style,
                    initial,
                    &self.env,
                )?;
                Rc::make_mut(&mut button.generated).content =
                    Content::Items(vec![Item::Text(Rc::from(element.file_button()))], None);
                (button.display != Display::None).then_some(button)
            }
            (LabeledInput::File, Pseudo::After) => Some(labeled(
                ComputedStyle::inheriting(style, initial),
                element.file_status(self.env.profile),
            )),
            (LabeledInput::Temporal, Pseudo::Before) => {
                let text = element.chooser_text();
                let mut value = labeled(
                    ComputedStyle::inheriting(style, initial),
                    if text.is_empty() { "\u{a0}" } else { text },
                );
                value.display = Display::Block;
                value.overflow_x = taffy::Overflow::Clip;
                value.overflow_y = taffy::Overflow::Clip;
                if self.env.profile == Profile::Ios {
                    value.text_align = TextAlign::Center;
                    value.width = Some(Len {
                        pct: 100.0,
                        ..Len::ZERO
                    });
                } else {
                    let [start, end] = if value.rtl { [1, 3] } else { [3, 1] };
                    value.margin = [Some(Len::px(1.0)); 4];
                    value.margin[start] = Some(Len::px(4.0));
                    value.margin[end] = Some(Len::px(24.0));
                    value.white_space = WhiteSpace::PRE;
                }
                Some(value)
            }
            (_, Pseudo::Before) => Some(labeled(
                ComputedStyle::inheriting(style, initial),
                element.button_label(),
            )),
            _ => None,
        }
    }

    pub(crate) fn generate(&mut self, id: NodeId, rem: f32, initial: &ComputedStyle) {
        for pseudo in Pseudo::ALL {
            self.generate_one(id, pseudo, rem, initial);
        }
    }

    pub(crate) fn sync_column_markers(&mut self) -> bool {
        if !self.styler.may_have(Pseudo::ColumnMarker) && !self.styler.has_columns() {
            return false;
        }
        let rem = self.styles[crate::tree::HTML]
            .as_deref()
            .map_or(self.env.medium(), |style| style.font_size);
        let initial = ComputedStyle::initial(&self.env);
        let markers = self.styler.may_have(Pseudo::ColumnMarker);
        let owners: Vec<NodeId> = self
            .subtree(crate::tree::HTML)
            .into_iter()
            .filter(|&id| {
                let boxes = self.layout.column_boxes(id).len();
                !is_pseudo(id)
                    && ((markers && self.tree.pseudos(id, Pseudo::ColumnMarker).len() != boxes)
                        || (boxes > 0) != self.scroll_markers.columns.contains_key(&id))
            })
            .collect();
        let mut changed = false;
        for id in owners {
            changed |= self.generate_columns(id, rem, &initial);
        }
        changed
    }

    fn generate_columns(&mut self, id: NodeId, rem: f32, initial: &ComputedStyle) -> bool {
        let existing = self.tree.pseudos(id, Pseudo::ColumnMarker);
        let column = self.styles[id]
            .as_deref()
            .filter(|style| {
                style.multicol.is_container()
                    && !matches!(style.display, Display::None | Display::Contents)
            })
            .map(|style| {
                self.column_style(id, style, rem, initial)
                    .unwrap_or_else(|| style.clone())
            });
        match &column {
            Some(column) => {
                self.scroll_markers
                    .columns
                    .insert(id, Rc::clone(&column.snap));
            }
            None => {
                self.scroll_markers.columns.remove(&id);
            }
        }
        let count = column
            .as_ref()
            .map_or(0, |_| self.layout.column_boxes(id).len());
        for index in 0..count.max(existing.len()) {
            let node = existing.get(index).copied();
            let wanted = column
                .as_ref()
                .filter(|_| index < count)
                .and_then(|column| {
                    let state = node
                        .and_then(|node| self.tree.element(node))
                        .map_or_else(State::default, |element| element.state);
                    self.column_marker_style(id, column, state, rem, initial)
                });
            match (node, wanted) {
                (None, None) => {}
                (Some(node), None) => self.drop_pseudo(id, Pseudo::ColumnMarker, node),
                (node, Some(style)) => {
                    self.place_pseudo(id, Pseudo::ColumnMarker, node, style, initial);
                }
            }
        }
        self.tree.pseudos(id, Pseudo::ColumnMarker).len() != existing.len()
    }

    fn virtual_lookup(&self, rem: f32) -> container::Lookup<'_> {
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

    fn column_style(
        &self,
        id: NodeId,
        style: &ComputedStyle,
        rem: f32,
        initial: &ComputedStyle,
    ) -> Option<ComputedStyle> {
        self.styler.compute_virtual(
            &self.virtual_lookup(rem),
            id,
            PseudoElement::Column,
            Virtual {
                kind: Generated::Column,
                state: State::default(),
            },
            style,
            initial,
            &self.env,
        )
    }

    fn column_marker_style(
        &self,
        id: NodeId,
        column: &ComputedStyle,
        state: State,
        rem: f32,
        initial: &ComputedStyle,
    ) -> Option<ComputedStyle> {
        let virt = Virtual {
            kind: Generated::ColumnMarker,
            state,
        };
        if !self
            .styler
            .may_generate(&self.tree, id, Pseudo::ColumnMarker, Some(virt))
        {
            return None;
        }
        let mut resolved = self.styler.compute_virtual(
            &self.virtual_lookup(rem),
            id,
            PseudoElement::ScrollMarker,
            virt,
            column,
            initial,
            &self.env,
        )?;
        resolve_attributes(&mut resolved, self.tree.element(id)?);
        wants_box(&resolved).then_some(resolved)
    }

    pub(crate) fn inherit_generated(
        &mut self,
        id: NodeId,
        change: &ChangedVars,
        rem: f32,
        initial: &ComputedStyle,
    ) {
        for pseudo in Pseudo::ALL {
            if pseudo != Pseudo::ColumnMarker
                && let Some(node) = self.tree.pseudo(id, pseudo)
                && let Some(style) = self.styles[node].as_mut().map(Rc::make_mut)
                && change.inherit(style).is_some()
            {
                continue;
            }
            self.generate_one(id, pseudo, rem, initial);
        }
    }

    fn generate_one(&mut self, id: NodeId, pseudo: Pseudo, rem: f32, initial: &ComputedStyle) {
        if pseudo == Pseudo::ColumnMarker {
            if self.styler.may_have(pseudo) || self.tree.pseudo(id, pseudo).is_some() {
                self.generate_columns(id, rem, initial);
            }
            return;
        }
        let wanted = self.pseudo_style(id, pseudo, rem, initial);
        let existing = self.tree.pseudo(id, pseudo);
        match (existing, wanted) {
            (None, None) => {}
            (Some(node), None) => self.drop_pseudo(id, pseudo, node),
            (existing, Some(style)) => self.place_pseudo(id, pseudo, existing, style, initial),
        }
    }

    fn drop_pseudo(&mut self, id: NodeId, pseudo: Pseudo, node: NodeId) {
        if pseudo.is_hoisted() {
            self.hoisted_changed(false);
        }
        self.a11y.detach(&self.tree, node);
        self.layout.forget(self.subtree(node));
        self.tree.destroy(node);
        self.layout.restructure();
        self.pseudo_changed(id);
    }

    fn place_pseudo(
        &mut self,
        id: NodeId,
        pseudo: Pseudo,
        existing: Option<NodeId>,
        mut style: ComputedStyle,
        initial: &ComputedStyle,
    ) {
        style.settle_flow();
        let node = existing.unwrap_or_else(|| self.attach_pseudo(id, pseudo));
        self.place_image_child(id, node, &style, initial);
        self.styles.ensure(&self.tree, None);
        self.restyle.ensure(&self.tree, 0);
        let initial = if pseudo == Pseudo::ScrollMarkerGroup
            || pseudo.is_button() && !matches!(style.generated.content, Content::Items(..))
        {
            Vec::new()
        } else {
            texts(&style, &mut Counters::default())
        };
        if is_ordered(pseudo, &style) {
            self.ordered.insert(id);
            self.numbering = true;
        }
        let is_changed = self.styles[node].as_deref() != Some(&style);
        if is_changed {
            self.changes.styles.push(node);
            if self.styles[node]
                .as_deref()
                .is_none_or(|previous| crate::layout::affects_layout(previous, &style))
            {
                self.pseudo_changed(node);
            }
            self.styles[node] = Some(Rc::new(style));
        }
        let count = self
            .tree
            .children(node)
            .filter(|&child| self.tree.is_text_slot(child))
            .count();
        if existing.is_none() || !self.is_ordered_node(node) || count != initial.len() {
            self.set_pseudo_texts(node, initial);
        }
    }

    fn is_ordered_node(&self, node: NodeId) -> bool {
        let pseudo = self
            .tree
            .element(node)
            .and_then(|element| Pseudo::of_tag(&element.tag));
        match (pseudo, self.styles[node].as_deref()) {
            (Some(pseudo), Some(style)) => is_ordered(pseudo, style),
            _ => false,
        }
    }

    fn attach_pseudo(&mut self, id: NodeId, pseudo: Pseudo) -> NodeId {
        let node = self
            .tree
            .create_pseudo(Kind::Element(Box::new(Element::new(pseudo.tag()))));
        let anchor = match pseudo {
            Pseudo::Marker => self.tree.node(id).first_child,
            Pseudo::Before => match self.tree.pseudo(id, Pseudo::Marker) {
                Some(marker) => self.tree.node(marker).next,
                None => self.tree.node(id).first_child,
            },
            Pseudo::Backdrop => self.tree.node(id).first_child,
            _ => None,
        };
        self.tree.insert_flat(id, node, anchor);
        self.layout.restructure();
        if pseudo.is_hoisted() {
            self.hoisted_changed(true);
        }
        self.pseudo_changed(node);
        self.pseudo_changed(id);
        node
    }

    fn place_image_child(
        &mut self,
        id: NodeId,
        node: NodeId,
        style: &ComputedStyle,
        initial: &ComputedStyle,
    ) {
        let existing = self.tree.children(node).find(|&child| {
            self.tree
                .element(child)
                .is_some_and(|element| element.tag == crate::tree::GENERATED_IMAGE)
        });
        let (image, listed) = match (&style.generated.marker_image, style.generated.image()) {
            (Some(image), _) => (Some(image.0.clone()), true),
            (None, Some(url)) => (Some(Image::Url(url.clone())), false),
            (None, None) => (None, false),
        };
        let url = match &image {
            Some(Image::Url(url)) => Some(url.clone()),
            Some(Image::Set(set)) => Some(set.url.clone()),
            _ => None,
        };
        let loaded = url.as_ref().and_then(|url| {
            if self.pending_images.contains(url) {
                self.image_users.entry(url.clone()).or_default().insert(id);
            }
            let readable = self.is_readable(url);
            self.image(url).map(|picture| {
                (
                    picture.natural(),
                    if readable { picture.orientation() } else { 1 },
                )
            })
        });
        let wanted = image.filter(|_| listed || loaded.is_some());
        let Some(image) = wanted else {
            if let Some(child) = existing {
                self.a11y.detach(&self.tree, child);
                self.layout.forget([child]);
                self.tree.destroy(child);
                self.layout.restructure();
                self.pseudo_changed(node);
            }
            return;
        };
        let child = existing.unwrap_or_else(|| {
            let child = self.tree.create_pseudo(Kind::Element(Box::new(Element::new(
                crate::tree::GENERATED_IMAGE,
            ))));
            self.tree.insert_flat(node, child, None);
            self.layout.restructure();
            self.pseudo_changed(node);
            child
        });
        let mut boxed = ComputedStyle::inheriting(style, initial);
        if loaded.is_some() {
            boxed.display = Display::Inline;
            Rc::make_mut(&mut boxed.generated).content =
                Content::Items(vec![Item::Image(url)], None);
        } else {
            let side = (self.layout.ascent(style, &*self.measurer).round() / 2.0).max(0.0);
            boxed.display = Display::InlineBlock;
            boxed.width = Some(Len::px(side));
            boxed.height = Some(Len::px(side));
            if matches!(image, Image::Gradient(_)) {
                Rc::make_mut(&mut boxed.paint).images = vec![image];
            }
        }
        let natural = loaded.map(|([width, height], orientation)| ((width, height), orientation));
        if let Some(element) = self.tree.element_mut(child)
            && element
                .natural
                .as_ref()
                .map(|natural| (natural.size, natural.orientation))
                != natural
        {
            element.natural = natural.map(|(size, orientation)| {
                Box::new(crate::tree::Natural {
                    size,
                    intrinsic: None,
                    orientation,
                })
            });
            self.layout.invalidate(&self.tree, child);
        }
        self.styles.ensure(&self.tree, None);
        self.restyle.ensure(&self.tree, 0);
        if self.styles[child].as_deref() != Some(&boxed) {
            self.changes.styles.push(child);
            self.styles[child] = Some(Rc::new(boxed));
            self.pseudo_changed(child);
        }
    }

    fn image_usable(&mut self, url: &Rc<str>) -> Option<()> {
        (self.image(url).is_some() || self.pending_images.contains(url)).then_some(())
    }

    pub(crate) fn pseudo_changed(&mut self, id: NodeId) {
        self.layout.invalidate(&self.tree, id);
        let originating = self.tree.originating(id);
        if originating != id {
            self.layout.invalidate(&self.tree, originating);
        }
        self.a11y.mark(&self.tree, id, true);
    }

    pub(crate) fn set_pseudo_texts(&mut self, node: NodeId, texts: Vec<String>) {
        let mut children: Vec<NodeId> = self
            .tree
            .children(node)
            .filter(|&child| self.tree.is_text_slot(child))
            .collect();
        let mut is_changed = false;
        while children.len() > texts.len() {
            let child = children.pop().expect("child");
            self.a11y.detach(&self.tree, child);
            self.layout.forget([child]);
            self.tree.destroy(child);
            is_changed = true;
        }
        while children.len() < texts.len() {
            let child = self.tree.create_pseudo(Kind::Text(String::new()));
            self.tree.insert_flat(node, child, None);
            children.push(child);
            is_changed = true;
        }
        for (child, text) in children.into_iter().zip(texts) {
            let Some(entry) = self.tree.get_mut(child) else {
                continue;
            };
            if matches!(&entry.kind, Kind::Text(current) if *current == text) {
                continue;
            }
            entry.kind = Kind::Text(text);
            is_changed = true;
        }
        if is_changed {
            self.pseudo_changed(node);
        }
    }

    pub(crate) fn number(&mut self) {
        if !std::mem::take(&mut self.numbering) {
            return;
        }
        self.ordered.retain(|&id| self.tree.is_attached(id));
        if self.ordered.is_empty() {
            return;
        }
        let mut counters = Counters::default();
        let mut found: Vec<(NodeId, Vec<String>)> = Vec::new();
        self.count(crate::tree::HTML, &mut counters, &mut found);
        for (node, texts) in found {
            self.set_pseudo_texts(node, texts);
        }
    }

    fn count(
        &self,
        parent: NodeId,
        counters: &mut Counters,
        found: &mut Vec<(NodeId, Vec<String>)>,
    ) {
        let mut stack: Vec<(NodeId, bool)> = vec![(parent, false)];
        let mut guard = 0usize;
        while let Some((id, is_exit)) = stack.pop() {
            guard += 1;
            if guard > 1 << 26 {
                break;
            }
            if is_exit {
                counters.release(id);
                continue;
            }
            let Some(style) = self.styles.get(id).and_then(Option::as_deref) else {
                continue;
            };
            if style.display == Display::None {
                continue;
            }
            if self.tree.element(id).is_none() {
                continue;
            }
            let owner = self.tree.node(id).parent.unwrap_or(id);
            let scoped = if crate::container::used_contain(style, false)
                & crate::container::CONTAIN_STYLE
                != 0
            {
                counters.contained.push((id, counters.quotes));
                id
            } else {
                owner
            };
            self.apply_counters(id, style, [owner, scoped], counters);
            if is_pseudo(id) && self.is_ordered_node(id) {
                found.push((id, texts(style, counters)));
            }
            stack.push((id, true));
            let children: Vec<NodeId> = self.tree.children(id).collect();
            for &child in children.iter().rev() {
                if self.tree.element(child).is_some() {
                    stack.push((child, false));
                }
            }
        }
    }

    fn apply_counters(
        &self,
        id: NodeId,
        style: &ComputedStyle,
        [owner, scoped]: [NodeId; 2],
        counters: &mut Counters,
    ) {
        let generated = &style.generated;
        let element = self.tree.element(id).filter(|_| !is_pseudo(id));
        let names =
            |list: &[generated::Counter]| list.iter().any(|counter| &*counter.name == "list-item");
        if let Some(element) = element
            && matches!(element.tag.as_str(), "ol" | "ul" | "menu")
            && !element.svg
            && !names(&generated.counter_reset)
        {
            let name: Rc<str> = Rc::from("list-item");
            let is_reversed = element.tag == "ol" && element.attr("reversed").is_some();
            let start = integer(element, "start").filter(|_| element.tag == "ol");
            let value = match (is_reversed, start) {
                (true, Some(start)) => start.saturating_add(1),
                (true, None) => self.reversed_start(id, &name),
                (false, Some(start)) => start.saturating_sub(1),
                (false, None) => 0,
            };
            counters.reset(&name, value, owner, is_reversed);
        }
        for counter in &generated.counter_reset {
            counters.reset(&counter.name, counter.value, owner, false);
        }
        let explicit_list_item = generated
            .counter_increment
            .iter()
            .any(|counter| &*counter.name == "list-item");
        if generated.list_item && !is_pseudo(id) && !explicit_list_item {
            let name: Rc<str> = Rc::from("list-item");
            let instance = counters.innermost(&name, scoped);
            let step = if instance.reversed { -1 } else { 1 };
            instance.value = instance.value.saturating_add(step);
        }
        for counter in &generated.counter_increment {
            let instance = counters.innermost(&counter.name, scoped);
            instance.value = instance.value.saturating_add(counter.value);
        }
        if let Some(value) = element
            .filter(|element| element.tag == "li" && generated.list_item)
            .and_then(|element| integer(element, "value"))
            .filter(|_| !names(&generated.counter_set))
        {
            counters.innermost(&Rc::from("list-item"), scoped).value = value;
        }
        for counter in &generated.counter_set {
            counters.innermost(&counter.name, scoped).value = counter.value;
        }
    }

    fn reversed_start(&self, id: NodeId, name: &str) -> i32 {
        let mut count = 0i32;
        let mut stack: Vec<NodeId> = self.tree.element_children(id).collect();
        while let Some(child) = stack.pop() {
            let Some(style) = self.styles.get(child).and_then(Option::as_deref) else {
                continue;
            };
            if style.display == Display::None {
                continue;
            }
            let generated = &style.generated;
            if generated
                .counter_reset
                .iter()
                .any(|counter| &*counter.name == name)
                || (name == "list-item"
                    && self.tree.element(child).is_some_and(|element| {
                        matches!(element.tag.as_str(), "ol" | "ul" | "menu")
                    }))
            {
                continue;
            }
            if name == "list-item" && generated.list_item {
                count += 1;
            }
            stack.extend(self.tree.element_children(child));
        }
        count + 1
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Run {
    Text,
    Counter,
    Quote,
}

fn run_of(item: &Item) -> Option<Run> {
    match item {
        Item::Text(_) | Item::Attr(_) => Some(Run::Text),
        Item::Counter(..) | Item::Counters(..) => Some(Run::Counter),
        Item::OpenQuote | Item::CloseQuote => Some(Run::Quote),
        Item::NoOpenQuote | Item::NoCloseQuote | Item::Image(_) => None,
    }
}

pub(crate) fn runs(style: &ComputedStyle) -> Vec<Run> {
    let Content::Items(items, _) = &style.generated.content else {
        return vec![Run::Text];
    };
    let mut out = Vec::new();
    for run in items.iter().filter_map(run_of) {
        if run != Run::Text || out.last() != Some(&Run::Text) {
            out.push(run);
        }
    }
    out
}

fn texts(style: &ComputedStyle, counters: &mut Counters) -> Vec<String> {
    let generated = &style.generated;
    let Content::Items(items, _) = &generated.content else {
        if generated.marker_image.is_some() {
            return Vec::new();
        }
        let text = match &generated.list_style_type {
            ListStyle::Text(text) => text.to_string(),
            kind => generated::marker_text(kind, counters.value("list-item")),
        };
        return vec![text];
    };
    let quotes = generated.quotes.clone();
    let pair = |depth: usize| -> (Rc<str>, Rc<str>) {
        match &quotes {
            Some(pairs) => pairs
                .get(depth.min(pairs.len().saturating_sub(1)))
                .cloned()
                .unwrap_or_else(|| (Rc::from(""), Rc::from(""))),
            None => {
                let (open, close) =
                    generated::AUTO_QUOTES[depth.min(generated::AUTO_QUOTES.len() - 1)];
                (Rc::from(open), Rc::from(close))
            }
        }
    };
    let mut out: Vec<String> = Vec::new();
    let mut previous = None;
    for item in items {
        let run = run_of(item);
        if run.is_some() && (run != Some(Run::Text) || previous != Some(Run::Text)) {
            out.push(String::new());
        }
        if run.is_some() {
            previous = run;
        }
        let Some(current) = out.last_mut() else {
            match item {
                Item::NoOpenQuote => counters.quotes += 1,
                Item::NoCloseQuote => counters.quotes = counters.quotes.saturating_sub(1),
                _ => {}
            }
            continue;
        };
        match item {
            Item::Text(text) => current.push_str(text),
            Item::Attr(_) | Item::Image(_) => {}
            Item::Counter(name, kind) => {
                current.push_str(&generated::format(counters.value(name), kind));
            }
            Item::Counters(name, separator, kind) => {
                let values = counters.values(name);
                let values = if values.is_empty() { vec![0] } else { values };
                let parts: Vec<String> = values
                    .iter()
                    .map(|&value| generated::format(value, kind))
                    .collect();
                current.push_str(&parts.join(separator));
            }
            Item::OpenQuote => {
                current.push_str(&pair(counters.quotes).0);
                counters.quotes += 1;
            }
            Item::CloseQuote => {
                if counters.quotes > 0 {
                    counters.quotes -= 1;
                    current.push_str(&pair(counters.quotes).1);
                }
            }
            Item::NoOpenQuote => counters.quotes += 1,
            Item::NoCloseQuote => counters.quotes = counters.quotes.saturating_sub(1),
        }
    }
    out
}
