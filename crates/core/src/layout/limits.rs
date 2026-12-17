use taffy::style::{AvailableSpace, BoxSizing, Dimension, Display, LengthPercentageAuto};
use taffy::{LayoutInput, RequestedAxis, RunMode, Size, SizingMode};

use super::{Layout, edges};
use crate::style::ContentSize;

const MIN_WIDTH: usize = 2;
const MIN_HEIGHT: usize = 3;
const MAX_WIDTH: usize = 4;
const MAX_HEIGHT: usize = 5;

impl Layout<'_> {
    fn limits(&self, b: usize) -> Option<[Option<ContentSize>; 4]> {
        let node = &self.state.boxes[b];
        let style = node
            .element
            .filter(|&id| id == node.style_of)
            .and_then(|id| self.style(id))?;
        if self
            .tree
            .element(node.style_of)
            .is_some_and(crate::capability::is_capability)
        {
            return Some([
                Some(ContentSize::FitContent),
                Some(ContentSize::FitContent),
                None,
                None,
            ]);
        }
        let limits = [
            style.content_size[MIN_WIDTH],
            style.content_size[MAX_WIDTH],
            style.content_size[MIN_HEIGHT],
            style.content_size[MAX_HEIGHT],
        ];
        limits.iter().any(Option::is_some).then_some(limits)
    }

    fn measure_width(&mut self, b: usize, parent: Option<f32>, available: AvailableSpace) -> f32 {
        self.compute(
            b,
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
                    width: parent,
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
    }

    pub(super) fn resolve_child_limits(&mut self, b: usize, inputs: &LayoutInput) {
        let count = self.state.boxes[b].children.len();
        let mut inner = None;
        for index in 0..count {
            let child = self.state.boxes[b].children[index];
            let Some(limits) = self.limits(child) else {
                continue;
            };
            if limits[0].is_none() && limits[1].is_none() {
                continue;
            }
            let inner = *inner.get_or_insert_with(|| self.inner_width(b, inputs));
            let parent = match inner {
                AvailableSpace::Definite(width) => Some(width),
                _ => None,
            };
            let Some(style) = self.state.boxes[child]
                .element
                .and_then(|id| self.style(id))
            else {
                continue;
            };
            let basis = parent.unwrap_or(0.0);
            let (padding, border) = edges(style, basis);
            let margins: f32 = [1, 3]
                .iter()
                .map(|&side| style.margin[side].map_or(0.0, |margin| margin.resolve(basis)))
                .sum();
            let adjust = if self.state.boxes[child].style.box_sizing == BoxSizing::ContentBox {
                padding[1] + padding[3] + border[1] + border[3]
            } else {
                0.0
            };
            let width = self.state.boxes[child].style.size.width;
            {
                let own = std::rc::Rc::make_mut(&mut self.state.boxes[child].style);
                own.size.width = taffy::style::Dimension::auto();
                if limits[0].is_some() {
                    own.min_size.width = LengthPercentageAuto::auto();
                }
                if limits[1].is_some() {
                    own.max_size.width = LengthPercentageAuto::auto();
                }
            }
            let min = self.measure_width(child, parent, AvailableSpace::MinContent);
            let max = self.measure_width(child, parent, AvailableSpace::MaxContent);
            let resolve = |size: ContentSize| match size {
                ContentSize::MinContent => min,
                ContentSize::MaxContent => max,
                ContentSize::FitContent => match inner {
                    AvailableSpace::Definite(width) => max.min(min.max(width - margins)),
                    AvailableSpace::MinContent => min,
                    AvailableSpace::MaxContent => max,
                },
            };
            let capability = self.state.boxes[child]
                .element
                .and_then(|id| self.tree.element(id))
                .is_some_and(crate::capability::is_capability)
                .then(|| {
                    let fit = (resolve(ContentSize::FitContent) - adjust).max(0.0);
                    crate::capability::width_bounds(style, fit, basis)
                });
            let own = std::rc::Rc::make_mut(&mut self.state.boxes[child].style);
            own.size.width = width;
            if let Some([low, high]) = capability {
                own.min_size.width = LengthPercentageAuto::length(low);
                own.max_size.width = if high.is_finite() {
                    LengthPercentageAuto::length(high)
                } else {
                    LengthPercentageAuto::auto()
                };
                if style.content_size[0] == Some(ContentSize::FitContent) {
                    let fit = (resolve(ContentSize::FitContent) - adjust).max(0.0);
                    own.size.width = Dimension::length(fit.max(low).min(high.max(low)));
                }
                continue;
            }
            if let Some(size) = limits[0] {
                own.min_size.width =
                    LengthPercentageAuto::length((resolve(size) - adjust).max(0.0));
            }
            if let Some(size) = limits[1] {
                own.max_size.width =
                    LengthPercentageAuto::length((resolve(size) - adjust).max(0.0));
            }
        }
    }

    fn inner_width(&self, b: usize, inputs: &LayoutInput) -> AvailableSpace {
        let node = &self.state.boxes[b];
        let Some(style) = node.element.and_then(|id| self.style(id)) else {
            return inputs.available_space.width;
        };
        let (padding, border) = edges(style, inputs.parent_size.width.unwrap_or(0.0));
        let inset = padding[1] + padding[3] + border[1] + border[3];
        match inputs.known_dimensions.width {
            Some(width) => AvailableSpace::Definite((width - inset).max(0.0)),
            None => match inputs.available_space.width {
                AvailableSpace::Definite(width) => {
                    AvailableSpace::Definite((width - inset).max(0.0))
                }
                other => other,
            },
        }
    }

    pub(super) fn shrink_to_fit(&mut self, b: usize, inputs: LayoutInput) -> LayoutInput {
        let node = &self.state.boxes[b];
        let AvailableSpace::Definite(available) = inputs.available_space.width else {
            return inputs;
        };
        let width = node.style.size.width;
        if inputs.known_dimensions.width.is_some()
            || node.children.is_empty()
            || !matches!(node.style.display, Display::Flex | Display::Grid)
            || !(width.is_auto() || width == Dimension::fit_content())
        {
            return inputs;
        }
        let parent = inputs.parent_size.width;
        let min = self.measure_width(b, parent, AvailableSpace::MinContent);
        let max = self.measure_width(b, parent, AvailableSpace::MaxContent);
        LayoutInput {
            known_dimensions: Size {
                width: Some(max.min(min.max(available))),
                ..inputs.known_dimensions
            },
            ..inputs
        }
    }

    pub(super) fn resolve_own_height_limits(
        &mut self,
        b: usize,
        inputs: LayoutInput,
    ) -> LayoutInput {
        let Some(limits) = self.limits(b) else {
            return inputs;
        };
        if (limits[2].is_none() && limits[3].is_none())
            || inputs.axis == RequestedAxis::Horizontal
            || inputs.run_mode == RunMode::PerformHiddenLayout
        {
            return inputs;
        }
        let saved = {
            let own = std::rc::Rc::make_mut(&mut self.state.boxes[b].style);
            let saved = (own.size.height, own.min_size.height, own.max_size.height);
            own.size.height = taffy::style::Dimension::auto();
            own.min_size.height = LengthPercentageAuto::auto();
            own.max_size.height = LengthPercentageAuto::auto();
            saved
        };
        let content = self
            .algorithm_inner(
                b,
                LayoutInput {
                    run_mode: RunMode::ComputeSize,
                    axis: RequestedAxis::Vertical,
                    known_dimensions: Size {
                        width: inputs.known_dimensions.width,
                        height: None,
                    },
                    ..inputs
                },
                None,
            )
            .size
            .height;
        let own = std::rc::Rc::make_mut(&mut self.state.boxes[b].style);
        own.size.height = saved.0;
        own.min_size.height = saved.1;
        own.max_size.height = saved.2;
        let adjust = if own.box_sizing == BoxSizing::ContentBox {
            let Some(style) = self.state.boxes[b].element.and_then(|id| self.style(id)) else {
                return inputs;
            };
            let (padding, border) = edges(style, inputs.parent_size.width.unwrap_or(0.0));
            padding[0] + padding[2] + border[0] + border[2]
        } else {
            0.0
        };
        let own = std::rc::Rc::make_mut(&mut self.state.boxes[b].style);
        if limits[2].is_some() {
            own.min_size.height = LengthPercentageAuto::length((content - adjust).max(0.0));
        }
        if limits[3].is_some() {
            own.max_size.height = LengthPercentageAuto::length((content - adjust).max(0.0));
        }
        let mut known = inputs.known_dimensions;
        if let Some(height) = known.height {
            let mut height = height;
            if limits[3].is_some() {
                height = height.min(content);
            }
            if limits[2].is_some() {
                height = height.max(content);
            }
            known.height = Some(height);
        }
        LayoutInput {
            known_dimensions: known,
            ..inputs
        }
    }
}
