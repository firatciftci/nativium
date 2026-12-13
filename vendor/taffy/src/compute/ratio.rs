use crate::geometry::Size;
use crate::util::MaybeMath;
use crate::util::sys::{f32_max, f32_min};
use crate::{BoxSizing, CoreStyle};

#[derive(Debug, Clone, Copy)]
pub(crate) struct BoxSizes {
    pub(crate) size: Size<Option<f32>>,
    pub(crate) min_size: Size<Option<f32>>,
    pub(crate) max_size: Size<Option<f32>>,
    pub(crate) ratio_height: Option<f32>,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Ratio {
    ratio: f32,
    inset: Size<f32>,
}

impl Ratio {
    pub(crate) fn of(style: &impl CoreStyle, padding_border_sum: Size<f32>) -> Option<Self> {
        let ratio = style.aspect_ratio().filter(|ratio| ratio.is_finite() && *ratio > 0.0)?;
        let inset = if style.box_sizing() == BoxSizing::ContentBox || style.aspect_ratio_content_box() {
            padding_border_sum
        } else {
            Size::ZERO
        };
        Some(Self { ratio, inset })
    }

    pub(crate) fn height(self, width: f32) -> f32 {
        f32_max(width - self.inset.width, 0.0) / self.ratio + self.inset.height
    }

    pub(crate) fn width(self, height: f32) -> f32 {
        f32_max(height - self.inset.height, 0.0) * self.ratio + self.inset.width
    }

    fn resolve(
        self,
        given: Size<Option<f32>>,
        min: Size<Option<f32>>,
        max: Size<Option<f32>>,
        derived_height_is_minimum: bool,
    ) -> BoxSizes {
        let (mut min_out, mut max_out) = (min, max);
        if given.width.is_none() {
            if let Some(min_height) = min.height {
                min_out.width = Some(f32_max(min.width.unwrap_or(0.0), self.width(min_height)));
            }
            if let Some(max_height) = max.height {
                let transferred = self.width(max_height);
                max_out.width = Some(max.width.map_or(transferred, |max_width| f32_min(max_width, transferred)));
            }
        }
        if given.height.is_none() {
            if let Some(min_width) = min.width {
                min_out.height = Some(f32_max(min.height.unwrap_or(0.0), self.height(min_width)));
            }
            if !derived_height_is_minimum {
                if let Some(max_width) = max.width {
                    let transferred = self.height(max_width);
                    max_out.height =
                        Some(max.height.map_or(transferred, |max_height| f32_min(max_height, transferred)));
                }
            }
        }

        let mut size = given;
        let mut ratio_height = None;
        match (given.width, given.height) {
            (Some(width), None) => {
                let derived_height = self.height(width.maybe_clamp(min_out.width, max_out.width));
                ratio_height = Some(derived_height.maybe_clamp(min_out.height, max_out.height));
                if derived_height_is_minimum {
                    let minimum = derived_height.maybe_min(max_out.height);
                    min_out.height = Some(f32_max(min_out.height.unwrap_or(0.0), minimum));
                } else {
                    size.height = Some(derived_height.maybe_clamp(min_out.height, max_out.height));
                }
            }
            (None, Some(height)) => {
                let derived_width = self.width(height.maybe_clamp(min_out.height, max_out.height));
                size.width = Some(derived_width.maybe_clamp(min_out.width, max_out.width));
            }
            _ => {}
        }

        BoxSizes { size, min_size: min_out, max_size: max_out, ratio_height }
    }
}

pub(crate) fn derived_height_is_minimum(style: &impl CoreStyle) -> bool {
    let overflow = style.overflow();
    !style.is_compressible_replaced()
        && style.min_size().height.is_auto()
        && !overflow.x.is_scroll_container()
        && !overflow.y.is_scroll_container()
}

pub(crate) fn sizes_through_ratio(
    style: &impl CoreStyle,
    padding_border_sum: Size<f32>,
    size: Size<Option<f32>>,
    min: Size<Option<f32>>,
    max: Size<Option<f32>>,
) -> BoxSizes {
    match Ratio::of(style, padding_border_sum) {
        Some(ratio) => ratio.resolve(size, min, max, derived_height_is_minimum(style)),
        None => BoxSizes { size, min_size: min, max_size: max, ratio_height: None },
    }
}
