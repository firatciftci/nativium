use taffy::style::{AvailableSpace, BoxSizing, Dimension, LengthPercentage};
use taffy::{
    LayoutInput, LayoutOutput, LayoutPartialTree, Point, Rect, RequestedAxis, RunMode, Size,
    SizingMode,
};

use super::{Layout, TablePaint, edges};
use crate::style::{Position, TextAlign};

enum Align {
    Start,
    Center,
    End,
}

impl Layout<'_> {
    pub(super) fn rendered_legend(&self, b: usize) -> Option<usize> {
        let node = &self.state.boxes[b];
        let element = node.element.filter(|&id| id == node.style_of)?;
        if self.tree.element(element)?.tag != "fieldset"
            || !matches!(
                node.style.display,
                taffy::Display::Block | taffy::Display::FlowRoot
            )
        {
            return None;
        }
        node.children.iter().copied().find(|&child| {
            let child = &self.state.boxes[child];
            child
                .element
                .filter(|&id| id == child.style_of)
                .filter(|&id| self.tree.element(id).is_some_and(|e| e.tag == "legend"))
                .and_then(|id| self.style(id))
                .is_some_and(|style| {
                    !matches!(style.position, Position::Absolute | Position::Fixed)
                })
        })
    }

    fn legend_width(&mut self, legend: usize, inner: f32, available: AvailableSpace) -> f32 {
        let measure = |this: &mut Self, available: AvailableSpace| {
            this.compute(
                legend,
                LayoutInput {
                    run_mode: RunMode::ComputeSize,
                    sizing_mode: SizingMode::InherentSize,
                    axis: RequestedAxis::Horizontal,
                    known_dimensions: Size::NONE,
                    known_dimensions_are_definite: Size {
                        width: true,
                        height: true,
                    },
                    parent_size: Size {
                        width: Some(inner),
                        height: None,
                    },
                    available_space: Size {
                        width: available,
                        height: AvailableSpace::MaxContent,
                    },
                    vertical_margins_are_collapsible: taffy::Line::FALSE,
                },
                None,
            )
            .size
            .width
        };
        match available {
            AvailableSpace::Definite(space) => {
                let min = measure(self, AvailableSpace::MinContent);
                let max = measure(self, AvailableSpace::MaxContent);
                max.min(min.max(space))
            }
            other => measure(self, other),
        }
    }

    pub(super) fn compute_fieldset(
        &mut self,
        b: usize,
        legend: usize,
        inputs: LayoutInput,
    ) -> LayoutOutput {
        let node = taffy::NodeId::from(b);
        let Some(element) = self.state.boxes[b].element else {
            return taffy::compute_block_layout(self, node, inputs, None);
        };
        let Some(style) = self.style(element) else {
            return taffy::compute_block_layout(self, node, inputs, None);
        };
        let Some(legend_style) = self.state.boxes[legend]
            .element
            .and_then(|id| self.style(id))
        else {
            return taffy::compute_block_layout(self, node, inputs, None);
        };
        let basis = inputs.parent_size.width.unwrap_or(0.0);
        let (padding, border) = edges(style, basis);
        let inline_edges = padding[1] + padding[3] + border[1] + border[3];
        let rtl = style.rtl;
        let margins = |inner: f32| -> [f32; 4] {
            std::array::from_fn(|side| {
                legend_style.margin[side].map_or(0.0, |margin| margin.resolve(inner))
            })
        };
        let position = self.state.boxes[b]
            .children
            .iter()
            .position(|&child| child == legend)
            .unwrap_or(0);
        let auto_width = self.state.boxes[b].style.size.width.is_auto();

        let width = match inputs.known_dimensions.width {
            Some(width) => width,
            None => {
                self.state.boxes[b].children.remove(position);
                let content = taffy::compute_block_layout(
                    self,
                    node,
                    LayoutInput {
                        run_mode: RunMode::ComputeSize,
                        axis: RequestedAxis::Horizontal,
                        ..inputs
                    },
                    None,
                );
                self.state.boxes[b].children.insert(position, legend);
                if !auto_width {
                    content.size.width
                } else {
                    let inner = inputs
                        .parent_size
                        .width
                        .map_or(0.0, |width| (width - inline_edges).max(0.0));
                    let margin = margins(inner);
                    let available = match inputs.available_space.width {
                        AvailableSpace::Definite(space) => AvailableSpace::Definite(
                            (space - inline_edges - margin[1] - margin[3]).max(0.0),
                        ),
                        other => other,
                    };
                    let contribution =
                        self.legend_width(legend, inner, available) + margin[1] + margin[3];
                    content.size.width.max(contribution + inline_edges)
                }
            }
        };
        if inputs.run_mode == RunMode::ComputeSize && inputs.axis == RequestedAxis::Horizontal {
            return LayoutOutput::from_outer_size(Size { width, height: 0.0 });
        }

        let inner = (width - inline_edges).max(0.0);
        let margin = margins(inner);
        let legend_auto = self.state.boxes[legend].style.size.width.is_auto();
        let space = (inner - margin[1] - margin[3]).max(0.0);
        let fitted = if legend_auto {
            Some(self.legend_width(legend, inner, AvailableSpace::Definite(space)))
        } else {
            None
        };
        let perform = inputs.run_mode == RunMode::PerformLayout;
        let laid = self.compute(
            legend,
            LayoutInput {
                run_mode: if perform {
                    RunMode::PerformLayout
                } else {
                    RunMode::ComputeSize
                },
                sizing_mode: SizingMode::InherentSize,
                axis: RequestedAxis::Both,
                known_dimensions: Size {
                    width: fitted,
                    height: None,
                },
                known_dimensions_are_definite: Size {
                    width: true,
                    height: true,
                },
                parent_size: Size {
                    width: Some(inner),
                    height: None,
                },
                available_space: Size {
                    width: AvailableSpace::Definite(space),
                    height: AvailableSpace::MaxContent,
                },
                vertical_margins_are_collapsible: taffy::Line::FALSE,
            },
            None,
        );
        let legend_size = laid.size;
        let top = border[0];
        let y = if top > legend_size.height {
            (top - legend_size.height) / 2.0
        } else {
            0.0
        };
        let extra = (y + legend_size.height + margin[2] - top).max(0.0);

        let (start_margin, end_margin) = if rtl {
            (margin[1], margin[3])
        } else {
            (margin[3], margin[1])
        };
        let (start_auto, end_auto) = if rtl {
            (
                legend_style.margin[1].is_none(),
                legend_style.margin[3].is_none(),
            )
        } else {
            (
                legend_style.margin[3].is_none(),
                legend_style.margin[1].is_none(),
            )
        };
        let align = match (start_auto, end_auto) {
            (true, true) => Align::Center,
            (true, false) => Align::End,
            (false, true) => Align::Start,
            (false, false) => match legend_style.text_align {
                TextAlign::Left if rtl => Align::End,
                TextAlign::Right if !rtl => Align::End,
                TextAlign::Center => Align::Center,
                _ => Align::Start,
            },
        };
        let mut offset = start_margin;
        let free = inner - legend_size.width;
        if free > 0.0 {
            match align {
                Align::Center => offset += free / 2.0,
                Align::End => offset += free - end_margin,
                Align::Start => {}
            }
        }
        let x = if rtl {
            width - border[1] - padding[1] - offset - legend_size.width
        } else {
            border[3] + padding[3] + offset
        };

        let saved_padding = self.state.boxes[b].style.padding.top;
        let saved_height = self.state.boxes[b].style.size.height;
        let shrink = inputs.known_dimensions.height.is_none()
            && self.state.boxes[b].style.box_sizing == BoxSizing::ContentBox;
        {
            let own = std::rc::Rc::make_mut(&mut self.state.boxes[b].style);
            own.padding.top = LengthPercentage::length(padding[0] + extra);
            if shrink && let Some(height) = saved_height.into_option() {
                own.size.height = Dimension::length((height - extra).max(0.0));
            }
        }
        self.state.boxes[b].children.remove(position);
        let mut output = taffy::compute_block_layout(
            self,
            node,
            LayoutInput {
                known_dimensions: Size {
                    width: Some(width),
                    height: inputs.known_dimensions.height,
                },
                ..inputs
            },
            None,
        );
        self.state.boxes[b].children.insert(position, legend);
        {
            let own = std::rc::Rc::make_mut(&mut self.state.boxes[b].style);
            own.padding.top = saved_padding;
            own.size.height = saved_height;
        }
        if !perform {
            return output;
        }

        let (legend_padding, legend_border) = edges(legend_style, inner);
        let side = |values: [f32; 4]| Rect {
            top: values[0],
            right: values[1],
            bottom: values[2],
            left: values[3],
        };
        let mut placed = self.state.boxes[legend].layout;
        placed.location = Point { x, y };
        placed.size = legend_size;
        placed.margin = side(margin);
        placed.padding = side(legend_padding);
        placed.border = side(legend_border);
        self.set_unrounded_layout(taffy::NodeId::from(legend), &placed);

        let outset = ((legend_size.height - top) / 2.0).max(0.0);
        self.state.tables.insert(
            element,
            TablePaint {
                area: Some([0.0, outset, width, output.size.height - outset]),
                holes: vec![[x, 0.0, legend_size.width, legend_size.height.max(top)]],
                ..TablePaint::default()
            },
        );
        output.size.width = width;
        output
    }
}
