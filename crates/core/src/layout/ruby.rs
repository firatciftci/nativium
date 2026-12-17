use taffy::style::{AvailableSpace, Display as TaffyDisplay};
use taffy::{
    Baselines, LayoutInput, LayoutOutput, LayoutPartialTree, Point, RequestedAxis, RunMode,
    ScrollableOverflow, Size, SizingMode, Style,
};

use super::inline::{Ruby, line_height};
use super::{Content, Layout, Part};
use crate::style::ComputedStyle;
use crate::tree::NodeId;

impl Layout<'_> {
    fn em_trim(&self, child: usize, style: &ComputedStyle, ascent: f32, descent: f32) -> [f32; 2] {
        let text: String = self.state.boxes[child]
            .inline
            .as_ref()
            .map(|inline| inline.text.chars().filter(|&ch| ch != '\u{FFFC}').collect())
            .unwrap_or_default();
        let typo = self.measurer.measure(&text, style).typo;
        let typo = if typo[0] > 0.0 {
            typo
        } else if ascent + descent > 0.0 {
            let normal = ascent * style.font_size / (ascent + descent);
            [normal, style.font_size - normal]
        } else {
            return [0.0; 2];
        };
        [
            crate::device::floor((ascent - typo[0]).max(0.0)),
            crate::device::floor((descent - typo[1]).max(0.0)),
        ]
    }

    pub(super) fn ruby_column(&mut self, ruby: NodeId, base: &[NodeId], text: NodeId) -> usize {
        let mut owned = Vec::new();
        let mut inline = self.build_inline(ruby, base, &mut owned);
        inline.ruby = Some(Ruby::Base);
        inline.keep_spaces();
        let base_box = self.state.alloc(None, ruby);
        let node = &mut self.state.boxes[base_box];
        node.style = std::rc::Rc::new(Style {
            display: TaffyDisplay::Block,
            ..Style::default()
        });
        node.children = owned;
        node.content = Content::Inline;
        node.floats = !inline.floats.is_empty();
        node.inline = Some(inline);
        let mut children = vec![base_box];
        if let Some(annotation) = self.visit(text) {
            if let Some(inline) = self.state.boxes[annotation].inline.as_mut() {
                inline.ruby = Some(Ruby::Text);
            }
            children.push(annotation);
        }
        let column = self.state.alloc(None, ruby);
        let node = &mut self.state.boxes[column];
        node.style = std::rc::Rc::new(Style {
            display: TaffyDisplay::Block,
            ..Style::default()
        });
        node.part = Part::Ruby;
        node.children = children;
        column
    }

    pub(super) fn compute_ruby(&mut self, b: usize, inputs: LayoutInput) -> LayoutOutput {
        let children = self.state.boxes[b].children.clone();
        let ruby = self.state.boxes[b].style_of;
        let perform = inputs.run_mode == RunMode::PerformLayout;
        let input = |run_mode, axis, width: Option<f32>| LayoutInput {
            run_mode,
            sizing_mode: SizingMode::InherentSize,
            axis,
            known_dimensions: Size {
                width,
                height: None,
            },
            known_dimensions_are_definite: Size {
                width: true,
                height: true,
            },
            parent_size: Size {
                width,
                height: None,
            },
            available_space: Size {
                width: width.map_or(AvailableSpace::MaxContent, AvailableSpace::Definite),
                height: AvailableSpace::MaxContent,
            },
            vertical_margins_are_collapsible: taffy::Line::FALSE,
        };
        let mut widths = [0.0f32; 2];
        for (slot, &child) in children.iter().take(2).enumerate() {
            widths[slot] = self
                .compute(
                    child,
                    input(RunMode::ComputeSize, RequestedAxis::Horizontal, None),
                    None,
                )
                .size
                .width;
        }
        let width = widths[0].max(widths[1]);
        let mode = if perform {
            RunMode::PerformLayout
        } else {
            RunMode::ComputeSize
        };
        let mut outputs = Vec::with_capacity(2);
        for &child in children.iter().take(2) {
            outputs.push(self.compute(child, input(mode, RequestedAxis::Both, Some(width)), None));
        }
        let Some(style) = self.style(ruby) else {
            return LayoutOutput::HIDDEN;
        };
        let font = self.state.fonts.id(style, self.measurer);
        let metrics = self.state.fonts.metrics(font);
        let (height, baseline) = match outputs[0].baselines.first {
            Some(baseline) if outputs[0].size.height > 0.0 => (outputs[0].size.height, baseline),
            _ => {
                let height = line_height(style, metrics.line_height);
                let leading =
                    crate::device::floor((height - metrics.ascent - metrics.descent) / 2.0);
                (height, leading + metrics.ascent)
            }
        };
        let under = style.text.keyword("ruby-position") == "under";
        let between = style.text.keyword("ruby-align") == "space-between";
        let text_height = outputs.get(1).map_or(0.0, |output| output.size.height);
        let trim = self.em_trim(children[0], style, metrics.ascent, metrics.descent);
        let annotation = children.get(1).and_then(|&text| {
            let style = self.style(self.state.boxes[text].element?)?;
            let font = self.state.fonts.id(style, self.measurer);
            let metrics = self.state.fonts.metrics(font);
            let cut = self.em_trim(text, style, metrics.ascent, metrics.descent);
            Some((metrics.ascent, metrics.descent, cut))
        });
        let (over, below) = match (annotation, outputs.get(1)) {
            (Some((ascent, descent, cut)), Some(output)) => {
                let base = output.baselines.first.unwrap_or(ascent);
                (base - ascent + cut[0], base + descent - cut[1])
            }
            _ => (0.0, text_height),
        };
        let y = if under {
            baseline + metrics.descent - trim[1] - over
        } else {
            baseline - metrics.ascent + trim[0] - below
        };
        if perform {
            for (&child, output) in children.iter().zip(&outputs) {
                let mut placed = self.state.boxes[child].layout;
                placed.location = Point {
                    x: 0.0,
                    y: if child == children[0] { 0.0 } else { y },
                };
                placed.size = output.size;
                self.set_unrounded_layout(taffy::NodeId::from(child), &placed);
            }
            let half = children
                .get(1)
                .and_then(|&text| self.state.boxes[text].element)
                .and_then(|text| self.style(text))
                .map_or(0.0, |text| {
                    let scale = crate::device::scale();
                    ((text.font_size * scale).round() / 2.0).floor() / scale
                });
            let inset = self.state.boxes[children[0]]
                .inline
                .as_ref()
                .map_or(0.0, |inline| inline.inset);
            let space = widths[1] - widths[0];
            let start = style.text.keyword("ruby-align") == "start";
            let spaces = style.text.keyword("ruby-overhang") == "spaces";
            let overhang = match () {
                () if space <= 0.0 || half == 0.0 || between => [0.0; 2],
                () if start && spaces => [0.0, space.min(inset * 2.0)],
                () if start => [0.0, space.min(half)],
                () if spaces => [inset, inset],
                () => [inset.min(half); 2],
            };
            self.state.boxes[b].rare_mut().ruby = [
                (-(y + over)).max(0.0),
                (y + below - height).max(0.0),
                overhang[0],
                overhang[1],
            ];
        }
        LayoutOutput::from_sizes_and_baselines(
            Size { width, height },
            ScrollableOverflow::ZERO,
            Baselines {
                first: Some(baseline),
                last: Some(baseline),
            },
        )
    }
}
