use std::rc::Rc;

use crate::style::ComputedStyle;
use crate::text::Orientation;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Mode {
    #[default]
    Horizontal,
    Rl,
    Lr,
    SidewaysLr,
}

impl Mode {
    pub fn of(style: &ComputedStyle) -> Self {
        Self::of_index(style.svg.writing_mode)
    }

    pub fn of_index(index: u8) -> Self {
        match index {
            1 | 3 => Self::Rl,
            2 => Self::Lr,
            4 => Self::SidewaysLr,
            _ => Self::Horizontal,
        }
    }

    pub fn vertical(self) -> bool {
        self != Self::Horizontal
    }

    pub fn side(self, logical: usize) -> usize {
        self.sides()[logical]
    }

    fn sides(self) -> [usize; 4] {
        match self {
            Self::Horizontal => [0, 1, 2, 3],
            Self::Rl => [1, 2, 3, 0],
            Self::Lr => [3, 2, 1, 0],
            Self::SidewaysLr => [3, 0, 1, 2],
        }
    }

    pub fn logical<T: Copy>(self, physical: [T; 4]) -> [T; 4] {
        self.sides().map(|side| physical[side])
    }

    pub fn physical<T: Copy>(self, logical: [T; 4]) -> [T; 4] {
        let mut out = logical;
        for (side, &at) in self.sides().iter().enumerate() {
            out[at] = logical[side];
        }
        out
    }

    pub fn place(self, [x, y, w, h]: [f32; 4], [width, height]: [f32; 2]) -> [f32; 4] {
        match self {
            Self::Horizontal => [x, y, w, h],
            Self::Rl => [width - y - h, x, h, w],
            Self::Lr => [y, x, h, w],
            Self::SidewaysLr => [y, height - x - w, h, w],
        }
    }

    pub fn cut(self, cut: u8) -> u8 {
        let bits = [
            super::CUT_TOP,
            super::CUT_RIGHT,
            super::CUT_BOTTOM,
            super::CUT_LEFT,
        ];
        let logical = bits.map(|bit| cut & bit != 0);
        let physical = self.physical(logical);
        let mut out = cut & super::BLOCK_LINE;
        for (side, set) in physical.into_iter().enumerate() {
            if set {
                out |= bits[side];
            }
        }
        out
    }
}

pub fn orientation(style: &ComputedStyle) -> Orientation {
    match (style.svg.writing_mode, style.svg.text_orientation) {
        (1 | 2, _) if style.svg.text_combine => Orientation::Combined,
        (1 | 2, 0) => Orientation::Mixed,
        (1 | 2, 1) => Orientation::Upright,
        _ => Orientation::Sideways,
    }
}

pub fn is_central(style: &ComputedStyle) -> bool {
    matches!(style.svg.writing_mode, 1 | 2) && style.svg.text_orientation != 2
}

pub fn logical(style: &ComputedStyle) -> Option<Rc<ComputedStyle>> {
    let mode = Mode::of(style);
    if !mode.vertical() {
        return None;
    }
    let mut out = style.clone();
    out.flow = crate::style::Flow::default();
    out.inset = mode.logical(style.inset);
    out.margin = mode.logical(style.margin);
    out.padding = mode.logical(style.padding);
    out.border_width = mode.logical(style.border_width);
    out.border_style = mode.logical(style.border_style);
    out.border_color = mode.logical(style.border_color);
    out.width = style.height;
    out.height = style.width;
    out.min_width = style.min_height;
    out.min_height = style.min_width;
    out.max_width = style.max_height;
    out.max_height = style.max_width;
    for pair in [[0, 1], [2, 3], [4, 5]] {
        out.content_size[pair[0]] = style.content_size[pair[1]];
        out.content_size[pair[1]] = style.content_size[pair[0]];
    }
    out.overflow_x = style.overflow_y;
    out.overflow_y = style.overflow_x;
    out.overflow_auto = [style.overflow_auto[1], style.overflow_auto[0]];
    out.aspect_ratio = style.aspect_ratio.map(|[width, height]| [height, width]);
    out.contain_intrinsic = [style.contain_intrinsic[1], style.contain_intrinsic[0]];
    Some(Rc::new(out))
}

fn sides<T: Copy>(rect: taffy::Rect<T>, from: Mode, to: Mode) -> taffy::Rect<T> {
    let physical = from.physical([rect.top, rect.right, rect.bottom, rect.left]);
    let [top, right, bottom, left] = to.logical(physical);
    taffy::Rect {
        top,
        right,
        bottom,
        left,
    }
}

pub fn reframe(style: &taffy::Style, from: Mode, to: Mode) -> taffy::Style {
    let mut out = style.clone();
    out.margin = sides(style.margin, from, to);
    out.padding = sides(style.padding, from, to);
    out.border = sides(style.border, from, to);
    out.inset = sides(style.inset, from, to);
    if from.vertical() != to.vertical() {
        out.size = style.size.transpose();
        out.min_size = style.min_size.transpose();
        out.max_size = style.max_size.transpose();
        out.overflow = style.overflow.transpose();
        out.aspect_ratio = style.aspect_ratio.map(|ratio| 1.0 / ratio);
    }
    out
}

pub fn physical_layout(layout: taffy::Layout, mode: Mode, parent: [f32; 2]) -> taffy::Layout {
    if !mode.vertical() {
        return layout;
    }
    let [x, y, width, height] = mode.place(
        [
            layout.location.x,
            layout.location.y,
            layout.size.width,
            layout.size.height,
        ],
        parent,
    );
    let rect = |rect: taffy::Rect<f32>| sides(rect, mode, Mode::Horizontal);
    taffy::Layout {
        location: taffy::Point { x, y },
        size: taffy::Size { width, height },
        scrollbar_size: layout.scrollbar_size.transpose(),
        border: rect(layout.border),
        padding: rect(layout.padding),
        margin: rect(layout.margin),
        scrollable_overflow_rect: layout.scrollable_overflow_rect.transpose(),
        ..layout
    }
}
