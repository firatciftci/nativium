use crate::SnVideoFrame;

const FORMAT_I420: u32 = 0;
const FORMAT_NV12: u32 = 1;
const FORMAT_BGRA: u32 = 2;
const FORMAT_BLACK: u32 = 4;

pub struct Settings {
    pub width: u32,
    pub height: u32,
    pub bitrate: u32,
    #[cfg_attr(
        not(any(target_vendor = "apple", target_os = "android")),
        allow(dead_code)
    )]
    pub profile: Option<u32>,
    #[cfg_attr(
        not(any(target_vendor = "apple", target_os = "android")),
        allow(dead_code)
    )]
    pub in_band: bool,
}

pub struct I420 {
    pub width: u32,
    pub height: u32,
    pub y: Vec<u8>,
    pub u: Vec<u8>,
    pub v: Vec<u8>,
}

impl I420 {
    pub fn black(width: u32, height: u32) -> Self {
        let (w, h) = (width as usize, height as usize);
        let chroma = w.div_ceil(2) * h.div_ceil(2);
        Self {
            width,
            height,
            y: vec![16; w * h],
            u: vec![128; chroma],
            v: vec![128; chroma],
        }
    }

    pub fn chroma_width(&self) -> usize {
        (self.width as usize).div_ceil(2)
    }

    pub fn chroma_height(&self) -> usize {
        (self.height as usize).div_ceil(2)
    }

    pub fn from_frame(frame: &SnVideoFrame) -> Option<Self> {
        Some(Self::copied(frame)?.turned(frame.rotation))
    }

    pub fn fitted(self, width: u32, height: u32) -> Self {
        if (self.width, self.height) == (width, height) {
            return self;
        }
        let (w, h) = (u64::from(self.width), u64::from(self.height));
        let (across, down) = (u64::from(width), u64::from(height));
        let (inner_w, inner_h) = if w * down > across * h {
            (across, (across * h / w).max(2) & !1)
        } else {
            ((down * w / h).max(2) & !1, down)
        };
        let left = ((across - inner_w) / 2) as usize & !1;
        let top = ((down - inner_h) / 2) as usize & !1;
        let (inner_w, inner_h) = (inner_w as usize, inner_h as usize);
        let from = (self.width as usize, self.height as usize);
        let chroma = (self.chroma_width(), self.chroma_height());
        let half = (inner_w.div_ceil(2), inner_h.div_ceil(2));
        let at = (left / 2, top / 2);
        let mut out = Self::black(width, height);
        let (stride, chroma_stride) = (width as usize, out.chroma_width());
        scaled(
            &self.y,
            from,
            &mut out.y,
            stride,
            (left, top),
            (inner_w, inner_h),
        );
        scaled(&self.u, chroma, &mut out.u, chroma_stride, at, half);
        scaled(&self.v, chroma, &mut out.v, chroma_stride, at, half);
        out
    }

    fn turned(self, rotation: u32) -> Self {
        if !matches!(rotation, 90 | 180 | 270) {
            return self;
        }
        let (w, h) = (self.width as usize, self.height as usize);
        let (cw, ch) = (self.chroma_width(), self.chroma_height());
        let (width, height) = if rotation == 180 {
            (self.width, self.height)
        } else {
            (self.height, self.width)
        };
        Self {
            width,
            height,
            y: turned(&self.y, w, h, rotation),
            u: turned(&self.u, cw, ch, rotation),
            v: turned(&self.v, cw, ch, rotation),
        }
    }

    fn copied(frame: &SnVideoFrame) -> Option<Self> {
        let (width, height) = (frame.width, frame.height);
        if width < 2 || height < 2 {
            return None;
        }
        let even = |value: u32| value & !1;
        let (width, height) = (even(width), even(height));
        if frame.format == FORMAT_BLACK || frame.planes[0].is_null() {
            return Some(Self::black(width, height));
        }
        let (w, h) = (width as usize, height as usize);
        let (cw, ch) = (w / 2, h / 2);
        let plane = |index: usize, rows: usize| unsafe {
            std::slice::from_raw_parts(
                frame.planes[index],
                frame.strides[index].unsigned_abs() as usize * rows,
            )
        };
        let stride = |index: usize| frame.strides[index].unsigned_abs() as usize;
        let mut image = Self {
            width,
            height,
            y: vec![0; w * h],
            u: vec![0; cw * ch],
            v: vec![0; cw * ch],
        };
        match frame.format {
            FORMAT_I420 => {
                if frame.planes[1].is_null() || frame.planes[2].is_null() {
                    return None;
                }
                let full_ch = (frame.height as usize).div_ceil(2);
                let (y, u, v) = (
                    plane(0, frame.height as usize),
                    plane(1, full_ch),
                    plane(2, full_ch),
                );
                for row in 0..h {
                    image.y[row * w..row * w + w]
                        .copy_from_slice(&y[row * stride(0)..row * stride(0) + w]);
                }
                for row in 0..ch {
                    image.u[row * cw..row * cw + cw]
                        .copy_from_slice(&u[row * stride(1)..row * stride(1) + cw]);
                    image.v[row * cw..row * cw + cw]
                        .copy_from_slice(&v[row * stride(2)..row * stride(2) + cw]);
                }
            }
            FORMAT_NV12 => {
                if frame.planes[1].is_null() {
                    return None;
                }
                let full_ch = (frame.height as usize).div_ceil(2);
                let (y, uv) = (plane(0, frame.height as usize), plane(1, full_ch));
                for row in 0..h {
                    image.y[row * w..row * w + w]
                        .copy_from_slice(&y[row * stride(0)..row * stride(0) + w]);
                }
                for row in 0..ch {
                    let line = &uv[row * stride(1)..];
                    for column in 0..cw {
                        image.u[row * cw + column] = line[column * 2];
                        image.v[row * cw + column] = line[column * 2 + 1];
                    }
                }
            }
            FORMAT_BGRA => {
                let pixels = plane(0, frame.height as usize);
                let at = |x: usize, y: usize| {
                    let offset = y * stride(0) + x * 4;
                    (
                        i32::from(pixels[offset + 2]),
                        i32::from(pixels[offset + 1]),
                        i32::from(pixels[offset]),
                    )
                };
                for row in 0..h {
                    for column in 0..w {
                        let (r, g, b) = at(column, row);
                        image.y[row * w + column] =
                            (((66 * r + 129 * g + 25 * b + 128) >> 8) + 16) as u8;
                    }
                }
                for row in 0..ch {
                    for column in 0..cw {
                        let mut sum = (0, 0, 0);
                        for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                            let (r, g, b) = at(column * 2 + dx, row * 2 + dy);
                            sum = (sum.0 + r, sum.1 + g, sum.2 + b);
                        }
                        let (r, g, b) = ((sum.0 + 2) / 4, (sum.1 + 2) / 4, (sum.2 + 2) / 4);
                        image.u[row * cw + column] =
                            (((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128) as u8;
                        image.v[row * cw + column] =
                            (((112 * r - 94 * g - 18 * b + 128) >> 8) + 128) as u8;
                    }
                }
            }
            _ => return Some(Self::black(width, height)),
        }
        Some(image)
    }
}

fn steps(from: usize, to: usize) -> Vec<(usize, usize, u32)> {
    (0..to)
        .map(|index| {
            let at = (((2 * index + 1) * from * 128) / to).saturating_sub(128);
            let first = (at >> 8).min(from - 1);
            (first, (first + 1).min(from - 1), (at & 255) as u32)
        })
        .collect()
}

fn scaled(
    plane: &[u8],
    (w, h): (usize, usize),
    out: &mut [u8],
    stride: usize,
    (left, top): (usize, usize),
    (across, down): (usize, usize),
) {
    let columns = steps(w, across);
    for (index, (upper, lower, below)) in steps(h, down).into_iter().enumerate() {
        let (upper, lower) = (&plane[upper * w..][..w], &plane[lower * w..][..w]);
        let start = (top + index) * stride + left;
        for (pixel, &(first, second, right)) in out[start..start + across].iter_mut().zip(&columns)
        {
            let mix =
                |row: &[u8]| u32::from(row[first]) * (256 - right) + u32::from(row[second]) * right;
            *pixel = ((mix(upper) * (256 - below) + mix(lower) * below + 32_768) >> 16) as u8;
        }
    }
}

const TILE: usize = 32;

fn turned(plane: &[u8], w: usize, h: usize, rotation: u32) -> Vec<u8> {
    let (across, down) = if rotation == 180 { (w, h) } else { (h, w) };
    let mut out = vec![0; plane.len()];
    for top in (0..down).step_by(TILE) {
        for left in (0..across).step_by(TILE) {
            for y in top..down.min(top + TILE) {
                for x in left..across.min(left + TILE) {
                    let (column, row) = match rotation {
                        90 => (y, h - 1 - x),
                        180 => (w - 1 - x, h - 1 - y),
                        _ => (w - 1 - y, x),
                    };
                    out[y * across + x] = plane[row * w + column];
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_a_turned_camera_upright() {
        let y: Vec<u8> = (0..8).collect();
        let (u, v) = ([100u8, 101], [200u8, 201]);
        let at = |rotation| {
            let frame = SnVideoFrame {
                format: FORMAT_I420,
                width: 4,
                height: 2,
                rotation,
                timestamp_us: 0,
                planes: [y.as_ptr(), u.as_ptr(), v.as_ptr()],
                strides: [4, 2, 2],
                handle: std::ptr::null_mut(),
            };
            let image = I420::from_frame(&frame).expect("converts");
            (image.width, image.height, image.y, image.u, image.v)
        };
        let (u, v) = (vec![100, 101], vec![200, 201]);
        let (ru, rv) = (vec![101, 100], vec![201, 200]);
        assert_eq!(at(0), (4, 2, y.clone(), u.clone(), v.clone()));
        assert_eq!(at(90), (2, 4, vec![4, 0, 5, 1, 6, 2, 7, 3], u, v));
        assert_eq!(
            at(180),
            (4, 2, vec![7, 6, 5, 4, 3, 2, 1, 0], ru.clone(), rv.clone())
        );
        assert_eq!(at(270), (2, 4, vec![3, 7, 2, 6, 1, 5, 0, 4], ru, rv));
    }

    #[test]
    fn fits_a_frame_whose_size_changed_between_black_bars() {
        let mut tall = I420::black(4, 8);
        tall.y.fill(200);
        tall.u.fill(90);
        tall.v.fill(160);
        let image = tall.fitted(8, 4);
        assert_eq!((image.width, image.height), (8, 4));
        assert_eq!(image.y, [16, 16, 200, 200, 16, 16, 16, 16].repeat(4));
        assert_eq!(image.u, [128, 90, 128, 128].repeat(2));
        assert_eq!(image.v, [128, 160, 128, 128].repeat(2));
        let mut ramp = I420::black(4, 2);
        ramp.y = vec![0, 80, 160, 240, 0, 80, 160, 240];
        let image = ramp.fitted(2, 6);
        assert_eq!(image.y, [16, 16, 16, 16, 40, 200, 40, 200, 16, 16, 16, 16]);
    }

    #[test]
    fn converts_white_bgra_to_studio_range() {
        let pixels = [255u8; 4 * 4 * 2];
        let frame = SnVideoFrame {
            format: FORMAT_BGRA,
            width: 4,
            height: 2,
            rotation: 0,
            timestamp_us: 0,
            planes: [pixels.as_ptr(), std::ptr::null(), std::ptr::null()],
            strides: [16, 0, 0],
            handle: std::ptr::null_mut(),
        };
        let image = I420::from_frame(&frame).expect("converts");
        assert_eq!(image.y, vec![235; 8]);
        assert_eq!(image.u, vec![128; 2]);
        assert_eq!(image.v, vec![128; 2]);
    }
}
