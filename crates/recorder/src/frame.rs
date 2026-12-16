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

#[cfg(test)]
mod tests {
    use super::*;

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
