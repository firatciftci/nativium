use unicode_segmentation::UnicodeSegmentation;

use crate::Core;
use crate::container;
use crate::select::PseudoElement;
use crate::style::{ComputedStyle, Display, Float, Position};
use crate::tree::{Element, FIRST_LETTER, Kind, NodeId};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) struct Letter {
    pub pseudo: NodeId,
    pub text: NodeId,
    pub units: u32,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Sink {
    Omitted,
    Drop,
    Raise,
    Lines(u32),
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct InitialLetter {
    pub size: f32,
    pub sink: Sink,
    pub ink: [f32; 4],
    pub face: f32,
}

impl InitialLetter {
    pub(crate) fn parse(value: &str, units: &crate::values::Units) -> Option<Option<Self>> {
        if value.eq_ignore_ascii_case("normal") {
            return Some(None);
        }
        let words = crate::values::split_top_level(value, ' ');
        let words: Vec<&str> = words.into_iter().filter(|word| !word.is_empty()).collect();
        let keyword = |word: &str| {
            if word.eq_ignore_ascii_case("drop") {
                Some(Sink::Drop)
            } else if word.eq_ignore_ascii_case("raise") {
                Some(Sink::Raise)
            } else {
                None
            }
        };
        let (size, sink) = match words.as_slice() {
            [size] => (*size, Sink::Omitted),
            [first, second] => {
                if let Some(sink) = keyword(first) {
                    (*second, sink)
                } else if let Some(sink) = keyword(second) {
                    (*first, sink)
                } else {
                    let lines = crate::values::integer(second, units)?;
                    if lines < 1 {
                        return None;
                    }
                    (*first, Sink::Lines(lines as u32))
                }
            }
            _ => return None,
        };
        let size = crate::values::number(size, units)?;
        (size >= 1.0).then_some(Some(Self {
            size,
            sink,
            ink: [0.0; 4],
            face: 0.0,
        }))
    }

    pub(crate) fn sink(self) -> f32 {
        match self.sink {
            Sink::Omitted | Sink::Drop => self.size.floor(),
            Sink::Raise => 1.0,
            Sink::Lines(lines) => lines as f32,
        }
    }
}

impl std::fmt::Display for InitialLetter {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str(&crate::values::serialize_number(self.size))?;
        match self.sink {
            Sink::Omitted => Ok(()),
            Sink::Drop => out.write_str(" drop"),
            Sink::Raise => out.write_str(" raise"),
            Sink::Lines(lines) => write!(out, " {lines}"),
        }
    }
}

fn is_punctuation(ch: char) -> bool {
    let code = u32::from(ch);
    PUNCTUATION
        .binary_search_by(|&(start, end)| {
            if end < code {
                std::cmp::Ordering::Less
            } else if start > code {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        })
        .is_ok()
}

fn is_space(ch: char) -> bool {
    matches!(
        ch,
        ' ' | '\t' | '\n' | '\r' | '\u{0C}' | '\u{A0}' | '\u{3000}'
    )
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Extent {
    None,
    Punctuation(u32),
    Letter(u32),
}

fn letter_length(text: &str) -> Extent {
    let skip = |rest: &str, keep: fn(char) -> bool| {
        rest.char_indices()
            .find(|&(_, ch)| !keep(ch))
            .map_or(rest.len(), |(at, _)| at)
    };
    let units = |rest: &str| text[..text.len() - rest.len()].encode_utf16().count() as u32;
    let mut rest = &text[skip(text, is_space)..];
    let punctuated = skip(rest, is_punctuation);
    rest = &rest[punctuated..];
    if punctuated > 0 {
        rest = &rest[skip(rest, is_space)..];
    }
    let Some(cluster) = rest.graphemes(true).next() else {
        return if punctuated > 0 {
            Extent::Punctuation(units(rest))
        } else {
            Extent::None
        };
    };
    rest = &rest[cluster.len()..];
    rest = &rest[skip(rest, is_punctuation)..];
    Extent::Letter(units(rest))
}

pub(crate) fn is_atomic(element: &Element) -> bool {
    element.svg && element.tag == "svg"
        || !element.svg
            && matches!(
                element.tag.as_str(),
                "img"
                    | "input"
                    | "textarea"
                    | "button"
                    | "select"
                    | "video"
                    | "canvas"
                    | "iframe"
                    | "audio"
                    | "object"
                    | "embed"
                    | "meter"
                    | "progress"
            )
}

pub(crate) fn is_container(style: &ComputedStyle) -> bool {
    matches!(
        style.display,
        Display::Block | Display::InlineBlock | Display::TableCell | Display::TableCaption
    )
}

impl Core {
    pub(crate) fn track_letter(&mut self, id: NodeId, rem: f32, initial: &ComputedStyle) {
        let wanted = self.styler.has_first_letter()
            && self.styles[id].as_deref().is_some_and(is_container)
            && self
                .tree
                .element(id)
                .is_some_and(|element| !element.svg && !is_atomic(element))
            && self.letter_style(id, id, rem, initial).is_some();
        if wanted {
            self.letter_blocks.insert(id);
        } else {
            self.letter_blocks.remove(&id);
        }
    }

    fn letter_style(
        &self,
        block: NodeId,
        parent: NodeId,
        rem: f32,
        initial: &ComputedStyle,
    ) -> Option<(ComputedStyle, ComputedStyle)> {
        let parent = self.styles[parent].as_deref()?;
        let lookup = container::Lookup {
            tree: &self.tree,
            styles: &self.styles,
            sizes: &self.containers,
            rem,
            rlh: self.rlh,
            viewport: [self.env.width, self.env.height],
            measurer: self.measurer.as_ref(),
        };
        let specified = self.styler.compute_pseudo(
            &lookup,
            block,
            PseudoElement::FirstLetter,
            parent,
            initial,
            &self.env,
        )?;
        let mut style = specified.clone();
        if style.initial_letter.is_some() {
            style.float = Float::Left;
            if self.styles[block]
                .as_deref()
                .is_some_and(|paragraph| paragraph.rtl)
            {
                style.float = Float::Right;
            }
        }
        style.display = if style.float == Float::None {
            Display::Inline
        } else {
            Display::Block
        };
        style.position = Position::Static;
        Some((specified, style))
    }

    fn size_initial_letter(&self, block: NodeId, text: &str, style: &mut ComputedStyle) {
        let Some(mut letter) = style.initial_letter else {
            return;
        };
        let Some(paragraph) = self.styles[block].as_deref() else {
            return;
        };
        let measurer = self.measurer.as_ref();
        let face = measurer.measure("", style);
        letter.face = face.ascent + face.descent;
        let metrics = measurer.measure("", paragraph);
        let line = paragraph.used_line_height(metrics.line_height);
        let desired = line * (letter.size - 1.0) + metrics.cap_height;
        let cap = face.cap_height;
        if cap > 0.0 {
            let mut probe = style.clone();
            probe.font_size = desired * style.font_size / cap;
            while probe.font_size > 1.0 {
                if measurer.measure("", &probe).cap_height <= desired + 1e-3 {
                    style.font_size = probe.font_size;
                    break;
                }
                probe.font_size -= 1.0;
            }
        }
        let font = measurer.measure(text, style);
        let bounds = crate::canvas::text::source()
            .run(&crate::canvas::text::TextRequest {
                text,
                font: &crate::canvas::text::FontSpec {
                    family: style.font_family.to_string(),
                    size: style.font_size,
                    weight: style.font_weight.round() as u16,
                    italic: style.italic,
                    ..crate::canvas::text::FontSpec::default()
                },
                letter_spacing: style.letter_spacing,
                word_spacing: 0.0,
                kerning: true,
                rtl: style.rtl,
            })
            .path
            .map(|path| path.bounds());
        letter.ink = bounds.map_or([0.0, -font.ascent, font.width, font.descent], |bounds| {
            [
                (bounds.left() * 64.0).floor() / 64.0,
                bounds.top().floor(),
                (bounds.right() * 64.0).ceil() / 64.0,
                (bounds.bottom() * 64.0).ceil() / 64.0,
            ]
        });
        style.initial_letter = Some(letter);
        style.line_height = crate::style::LineHeight::Px(letter.ink[3] - letter.ink[1]);
        style.vertical_align = crate::style::VerticalAlign::Baseline;
        style.text_indent = crate::values::Len::px(-letter.ink[0]);
        if style.width.is_none() {
            style.width = Some(crate::values::Len::px(letter.ink[2] - letter.ink[0]));
            style.box_sizing = taffy::BoxSizing::ContentBox;
        }
    }

    fn letter_text(&self, block: NodeId) -> Option<(NodeId, u32)> {
        let mut stack: Vec<NodeId> = self.tree.children(block).collect();
        stack.reverse();
        let mut leading = None;
        while let Some(id) = stack.pop() {
            match &self.tree.node(id).kind {
                Kind::Text(text) => match letter_length(text) {
                    Extent::None => {}
                    Extent::Punctuation(units) => {
                        leading.get_or_insert((id, units));
                    }
                    Extent::Letter(units) => return Some(leading.unwrap_or((id, units))),
                },
                Kind::Element(element) => {
                    if element.tag == FIRST_LETTER || element.tag == "::marker" {
                        continue;
                    }
                    let Some(style) = self.styles[id].as_deref() else {
                        continue;
                    };
                    if style.display == Display::None
                        || style.float != Float::None
                        || matches!(style.position, Position::Absolute | Position::Fixed)
                    {
                        continue;
                    }
                    let descends = match style.display {
                        Display::Contents | Display::Block => true,
                        Display::Inline => !is_atomic(element),
                        _ => false,
                    };
                    if !descends {
                        return None;
                    }
                    let start = stack.len();
                    stack.extend(self.tree.children(id));
                    stack[start..].reverse();
                }
                Kind::Comment | Kind::Fragment => {}
            }
        }
        None
    }

    pub(crate) fn sync_letters(&mut self, rem: f32, initial: &ComputedStyle) {
        if self.letter_blocks.is_empty() && self.letters.is_empty() {
            return;
        }
        let mut claims: Vec<(NodeId, NodeId, u32, usize)> = Vec::new();
        let mut blocks: Vec<NodeId> = self.letter_blocks.iter().copied().collect();
        blocks.sort_unstable();
        for &block in &blocks {
            if self.tree.get(block).is_none() {
                self.letter_blocks.remove(&block);
                continue;
            }
            if let Some((text, units)) = self.letter_text(block) {
                let depth =
                    std::iter::successors(Some(block), |&id| self.tree.node(id).parent).count();
                claims.push((block, text, units, depth));
            }
        }
        let mut wanted: Vec<(NodeId, NodeId, u32)> = Vec::new();
        for &(block, text, units, depth) in &claims {
            let deepest = claims
                .iter()
                .all(|&(other, at, _, level)| at != text || level < depth || other == block);
            if deepest {
                wanted.push((block, text, units));
            }
        }
        let mut stale: Vec<NodeId> = self
            .letters
            .keys()
            .copied()
            .filter(|block| !wanted.iter().any(|&(at, ..)| at == *block))
            .collect();
        stale.sort_unstable();
        for block in stale {
            self.drop_letter(block);
        }
        for (block, text, units) in wanted {
            let Some(parent) = self.tree.node(text).parent else {
                continue;
            };
            let Some((specified, mut style)) = self.letter_style(block, parent, rem, initial)
            else {
                self.drop_letter(block);
                continue;
            };
            let existing = self.letters.get(&block).copied();
            let kept = existing.filter(|letter| {
                letter.text == text
                    && self
                        .tree
                        .get(letter.pseudo)
                        .is_some_and(|node| node.parent == Some(parent) && node.next == Some(text))
            });
            let pseudo = match kept {
                Some(letter) => letter.pseudo,
                None => {
                    self.drop_letter(block);
                    let node = self
                        .tree
                        .create_pseudo(Kind::Element(Box::new(Element::new(FIRST_LETTER))));
                    self.tree.insert_flat(parent, node, Some(text));
                    self.layout.restructure();
                    node
                }
            };
            self.styles.ensure(&self.tree, None);
            self.restyle.ensure(&self.tree, 0);
            let Kind::Text(raw) = &self.tree.node(text).kind else {
                continue;
            };
            let mut taken = 0;
            let prefix: String = raw
                .chars()
                .take_while(|ch| {
                    taken += ch.len_utf16() as u32;
                    taken <= units
                })
                .collect();
            if style.initial_letter.is_some() {
                self.letter_specified.insert(pseudo, specified);
            } else {
                self.letter_specified.remove(&pseudo);
            }
            self.size_initial_letter(block, &prefix, &mut style);
            if self.styles[pseudo].as_deref() != Some(&style) {
                style.settle_flow();
                self.changes.styles.push(pseudo);
                self.styles[pseudo] = Some(std::rc::Rc::new(style));
                self.pseudo_changed(pseudo);
            }
            self.set_pseudo_texts(pseudo, vec![prefix]);
            if kept.is_none_or(|letter| letter.units != units) {
                self.layout.letters.insert(text, units);
                self.layout.invalidate(&self.tree, text);
            }
            self.letters.insert(
                block,
                Letter {
                    pseudo,
                    text,
                    units,
                },
            );
        }
    }

    fn drop_letter(&mut self, block: NodeId) {
        let Some(letter) = self.letters.remove(&block) else {
            return;
        };
        self.letter_specified.remove(&letter.pseudo);
        if self.tree.get(letter.pseudo).is_some() {
            self.pseudo_changed(letter.pseudo);
            self.a11y.detach(&self.tree, letter.pseudo);
            self.layout.forget(self.subtree(letter.pseudo));
            self.tree.destroy(letter.pseudo);
            self.layout.restructure();
        }
        if self.layout.letters.get(&letter.text) == Some(&letter.units) {
            self.layout.letters.remove(&letter.text);
            if self.tree.get(letter.text).is_some() {
                self.layout.invalidate(&self.tree, letter.text);
            }
        }
    }

    pub(crate) fn letter_of(&self, block: NodeId) -> Option<NodeId> {
        self.letters.get(&block).map(|letter| letter.pseudo)
    }

    pub(crate) fn letter_split(&self, text: NodeId) -> Option<(NodeId, u32)> {
        let units = *self.layout.letters.get(&text)?;
        let pseudo = self.tree.node(text).prev?;
        let child = self.tree.node(pseudo).first_child?;
        self.tree.is_first_letter(pseudo).then_some((child, units))
    }
}

const PUNCTUATION: &[(u32, u32)] = &[
    (0x21, 0x23),
    (0x25, 0x2A),
    (0x2C, 0x2F),
    (0x3A, 0x3B),
    (0x3F, 0x40),
    (0x5B, 0x5D),
    (0x5F, 0x5F),
    (0x7B, 0x7B),
    (0x7D, 0x7D),
    (0xA1, 0xA1),
    (0xA7, 0xA7),
    (0xAB, 0xAB),
    (0xB6, 0xB7),
    (0xBB, 0xBB),
    (0xBF, 0xBF),
    (0x37E, 0x37E),
    (0x387, 0x387),
    (0x55A, 0x55F),
    (0x589, 0x58A),
    (0x5BE, 0x5BE),
    (0x5C0, 0x5C0),
    (0x5C3, 0x5C3),
    (0x5C6, 0x5C6),
    (0x5F3, 0x5F4),
    (0x609, 0x60A),
    (0x60C, 0x60D),
    (0x61B, 0x61B),
    (0x61D, 0x61F),
    (0x66A, 0x66D),
    (0x6D4, 0x6D4),
    (0x700, 0x70D),
    (0x7F7, 0x7F9),
    (0x830, 0x83E),
    (0x85E, 0x85E),
    (0x964, 0x965),
    (0x970, 0x970),
    (0x9FD, 0x9FD),
    (0xA76, 0xA76),
    (0xAF0, 0xAF0),
    (0xC77, 0xC77),
    (0xC84, 0xC84),
    (0xDF4, 0xDF4),
    (0xE4F, 0xE4F),
    (0xE5A, 0xE5B),
    (0xF04, 0xF12),
    (0xF14, 0xF14),
    (0xF3A, 0xF3D),
    (0xF85, 0xF85),
    (0xFD0, 0xFD4),
    (0xFD9, 0xFDA),
    (0x104A, 0x104F),
    (0x10FB, 0x10FB),
    (0x1360, 0x1368),
    (0x1400, 0x1400),
    (0x166E, 0x166E),
    (0x169B, 0x169C),
    (0x16EB, 0x16ED),
    (0x1735, 0x1736),
    (0x17D4, 0x17D6),
    (0x17D8, 0x17DA),
    (0x1800, 0x180A),
    (0x1944, 0x1945),
    (0x1A1E, 0x1A1F),
    (0x1AA0, 0x1AA6),
    (0x1AA8, 0x1AAD),
    (0x1B4E, 0x1B4F),
    (0x1B5A, 0x1B60),
    (0x1B7D, 0x1B7F),
    (0x1BFC, 0x1BFF),
    (0x1C3B, 0x1C3F),
    (0x1C7E, 0x1C7F),
    (0x1CC0, 0x1CC7),
    (0x1CD3, 0x1CD3),
    (0x2010, 0x2027),
    (0x2030, 0x2043),
    (0x2045, 0x2051),
    (0x2053, 0x205E),
    (0x207D, 0x207E),
    (0x208D, 0x208E),
    (0x2308, 0x230B),
    (0x2329, 0x232A),
    (0x2768, 0x2775),
    (0x27C5, 0x27C6),
    (0x27E6, 0x27EF),
    (0x2983, 0x2998),
    (0x29D8, 0x29DB),
    (0x29FC, 0x29FD),
    (0x2CF9, 0x2CFC),
    (0x2CFE, 0x2CFF),
    (0x2D70, 0x2D70),
    (0x2E00, 0x2E2E),
    (0x2E30, 0x2E4F),
    (0x2E52, 0x2E5D),
    (0x3001, 0x3003),
    (0x3008, 0x3011),
    (0x3014, 0x301F),
    (0x3030, 0x3030),
    (0x303D, 0x303D),
    (0x30A0, 0x30A0),
    (0x30FB, 0x30FB),
    (0xA4FE, 0xA4FF),
    (0xA60D, 0xA60F),
    (0xA673, 0xA673),
    (0xA67E, 0xA67E),
    (0xA6F2, 0xA6F7),
    (0xA874, 0xA877),
    (0xA8CE, 0xA8CF),
    (0xA8F8, 0xA8FA),
    (0xA8FC, 0xA8FC),
    (0xA92E, 0xA92F),
    (0xA95F, 0xA95F),
    (0xA9C1, 0xA9CD),
    (0xA9DE, 0xA9DF),
    (0xAA5C, 0xAA5F),
    (0xAADE, 0xAADF),
    (0xAAF0, 0xAAF1),
    (0xABEB, 0xABEB),
    (0xFD3E, 0xFD3F),
    (0xFE10, 0xFE19),
    (0xFE30, 0xFE52),
    (0xFE54, 0xFE61),
    (0xFE63, 0xFE63),
    (0xFE68, 0xFE68),
    (0xFE6A, 0xFE6B),
    (0xFF01, 0xFF03),
    (0xFF05, 0xFF0A),
    (0xFF0C, 0xFF0F),
    (0xFF1A, 0xFF1B),
    (0xFF1F, 0xFF20),
    (0xFF3B, 0xFF3D),
    (0xFF3F, 0xFF3F),
    (0xFF5B, 0xFF5B),
    (0xFF5D, 0xFF5D),
    (0xFF5F, 0xFF65),
    (0x10100, 0x10102),
    (0x1039F, 0x1039F),
    (0x103D0, 0x103D0),
    (0x1056F, 0x1056F),
    (0x10857, 0x10857),
    (0x1091F, 0x1091F),
    (0x1093F, 0x1093F),
    (0x10A50, 0x10A58),
    (0x10A7F, 0x10A7F),
    (0x10AF0, 0x10AF6),
    (0x10B39, 0x10B3F),
    (0x10B99, 0x10B9C),
    (0x10D6E, 0x10D6E),
    (0x10EAD, 0x10EAD),
    (0x10ED0, 0x10ED0),
    (0x10F55, 0x10F59),
    (0x10F86, 0x10F89),
    (0x11047, 0x1104D),
    (0x110BB, 0x110BC),
    (0x110BE, 0x110C1),
    (0x11140, 0x11143),
    (0x11174, 0x11175),
    (0x111C5, 0x111C8),
    (0x111CD, 0x111CD),
    (0x111DB, 0x111DB),
    (0x111DD, 0x111DF),
    (0x11238, 0x1123D),
    (0x112A9, 0x112A9),
    (0x113D4, 0x113D5),
    (0x113D7, 0x113D8),
    (0x1144B, 0x1144F),
    (0x1145A, 0x1145B),
    (0x1145D, 0x1145D),
    (0x114C6, 0x114C6),
    (0x115C1, 0x115D7),
    (0x11641, 0x11643),
    (0x11660, 0x1166C),
    (0x116B9, 0x116B9),
    (0x1173C, 0x1173E),
    (0x1183B, 0x1183B),
    (0x11944, 0x11946),
    (0x119E2, 0x119E2),
    (0x11A3F, 0x11A46),
    (0x11A9A, 0x11A9C),
    (0x11A9E, 0x11AA2),
    (0x11B00, 0x11B09),
    (0x11BE1, 0x11BE1),
    (0x11C41, 0x11C45),
    (0x11C70, 0x11C71),
    (0x11EF7, 0x11EF8),
    (0x11F43, 0x11F4F),
    (0x11FFF, 0x11FFF),
    (0x12470, 0x12474),
    (0x12FF1, 0x12FF2),
    (0x16A6E, 0x16A6F),
    (0x16AF5, 0x16AF5),
    (0x16B37, 0x16B3B),
    (0x16B44, 0x16B44),
    (0x16D6D, 0x16D6F),
    (0x16E97, 0x16E9A),
    (0x16FE2, 0x16FE2),
    (0x1BC9F, 0x1BC9F),
    (0x1DA87, 0x1DA8B),
    (0x1E5FF, 0x1E5FF),
    (0x1E95E, 0x1E95F),
];
