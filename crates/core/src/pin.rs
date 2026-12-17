use crate::tree::NodeId;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct StickyAxis {
    pub position: f32,
    pub length: f32,
    pub block_start: f32,
    pub block_end: f32,
    pub port: f32,
    pub pad_start: f32,
    pub pad_end: f32,
    pub size: f32,
    pub start: Option<f32>,
    pub end: Option<f32>,
}

impl StickyAxis {
    fn at(&self, scrolled: f32) -> f32 {
        let port = self.port + scrolled;
        let port_start = port + self.pad_start;
        let port_end = port + self.size - self.pad_end;
        let mut delta = 0.0f32;
        if let Some(inset) = self.start {
            let limit = port_start + inset;
            if self.position < limit {
                delta = (limit - self.position)
                    .min(self.block_end - (self.position + self.length))
                    .max(0.0);
            }
        }
        if delta == 0.0
            && let Some(inset) = self.end
        {
            let limit = port_end - inset;
            if self.position + self.length > limit {
                delta = (limit - (self.position + self.length))
                    .max(self.block_start - self.position)
                    .min(0.0);
            }
        }
        delta
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Pin {
    pub scrollers: Vec<NodeId>,
    pub(crate) fixed: usize,
    pub(crate) sticky: Option<[StickyAxis; 2]>,
    pub(crate) follows: Option<([bool; 2], [f32; 2])>,
}

impl Pin {
    pub fn at(&self, offset: impl Fn(usize) -> [f32; 2]) -> [f32; 2] {
        let mut out = [0.0, 0.0];
        for index in 0..self.fixed {
            let [x, y] = offset(index);
            out = [out[0] + x, out[1] + y];
        }
        let mut next = self.fixed;
        if let Some(axes) = &self.sticky {
            let scrolled = offset(next);
            out = [axes[0].at(scrolled[0]), axes[1].at(scrolled[1])];
            next += 1;
        }
        if let Some((follows, base)) = self.follows {
            let mut shift = [0.0, 0.0];
            for index in next..self.scrollers.len() {
                let [x, y] = offset(index);
                shift = [shift[0] + x, shift[1] + y];
            }
            for axis in 0..2 {
                if follows[axis] {
                    out[axis] -= shift[axis] - base[axis];
                }
            }
        }
        out
    }
}
