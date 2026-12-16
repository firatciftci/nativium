use tiny_skia::{IntSize, Pixmap, PremultipliedColorU8};

use crate::paint::{self, Filter};

pub fn premultiply(rgba: &[u8], width: u32, height: u32) -> Option<Pixmap> {
    let mut data = Vec::with_capacity(rgba.len());
    for pixel in rgba.as_chunks::<4>().0 {
        let alpha = u16::from(pixel[3]);
        let scale = |channel: u8| ((u16::from(channel) * alpha + 127) / 255) as u8;
        data.extend_from_slice(&[scale(pixel[0]), scale(pixel[1]), scale(pixel[2]), pixel[3]]);
    }
    Pixmap::from_vec(data, IntSize::from_wh(width, height)?)
}

pub fn exif_orientation(data: &[u8]) -> u8 {
    if !data.starts_with(&[0xFF, 0xD8]) {
        return 1;
    }
    let mut at = 2;
    while let Some(&[0xFF, marker, high, low]) = data.get(at..at + 4) {
        if matches!(marker, 0xD9 | 0xDA) {
            break;
        }
        let end = at + 2 + usize::from(u16::from_be_bytes([high, low]));
        if marker == 0xE1
            && let Some(tiff) = data
                .get(at + 4..end)
                .and_then(|segment| segment.strip_prefix(b"Exif\0\0"))
        {
            return tiff_orientation(tiff).unwrap_or(1);
        }
        at = end;
    }
    1
}

fn tiff_orientation(tiff: &[u8]) -> Option<u8> {
    let little = tiff.get(..2)? == b"II";
    let half = |at: usize| {
        let bytes = [*tiff.get(at)?, *tiff.get(at + 1)?];
        Some(if little {
            u16::from_le_bytes(bytes)
        } else {
            u16::from_be_bytes(bytes)
        })
    };
    let word = |at: usize| Some((u32::from(half(at)?), u32::from(half(at + 2)?)));
    let directory = word(4).map(|(first, second)| {
        if little {
            first | second << 16
        } else {
            first << 16 | second
        }
    })? as usize;
    for index in 0..usize::from(half(directory)?) {
        let entry = directory + 2 + index * 12;
        if half(entry)? == 0x0112 {
            let value = half(entry + 8)?;
            return u8::try_from(value)
                .ok()
                .filter(|value| (1..=8).contains(value));
        }
    }
    None
}

pub fn orient(pixmap: Pixmap, orientation: u8) -> Option<Pixmap> {
    if !(2..=8).contains(&orientation) {
        return Some(pixmap);
    }
    let [width, height] = [pixmap.width(), pixmap.height()];
    let turns = orientation >= 5;
    let [out_width, out_height] = if turns {
        [height, width]
    } else {
        [width, height]
    };
    let source = pixmap.pixels();
    let mut out = Pixmap::new(out_width, out_height)?;
    let pixels = out.pixels_mut();
    for y in 0..out_height {
        for x in 0..out_width {
            let [from_x, from_y] = match orientation {
                2 => [width - 1 - x, y],
                3 => [width - 1 - x, height - 1 - y],
                4 => [x, height - 1 - y],
                5 => [y, x],
                6 => [y, height - 1 - x],
                7 => [width - 1 - y, height - 1 - x],
                _ => [width - 1 - y, x],
            };
            pixels[(y * out_width + x) as usize] = source[(from_y * width + from_x) as usize];
        }
    }
    Some(out)
}

pub fn unpremultiply(pixel: PremultipliedColorU8) -> [u8; 4] {
    let alpha = pixel.alpha();
    if alpha == 0 {
        return [0; 4];
    }
    let scale = |channel: u8| {
        ((u32::from(channel) * 255 + u32::from(alpha) / 2) / u32::from(alpha)).min(255) as u8
    };
    [
        scale(pixel.red()),
        scale(pixel.green()),
        scale(pixel.blue()),
        alpha,
    ]
}

#[cfg(feature = "codecs")]
fn decode_jpeg(data: &[u8]) -> Option<Pixmap> {
    use zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions};
    let options = DecoderOptions::default().jpeg_set_out_colorspace(ColorSpace::RGBA);
    let mut decoder = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(data), options);
    let pixels = decoder.decode().ok()?;
    let info = decoder.info()?;
    orient(
        Pixmap::from_vec(
            pixels,
            IntSize::from_wh(u32::from(info.width), u32::from(info.height))?,
        )?,
        exif_orientation(data),
    )
}

#[cfg(feature = "codecs")]
fn decode_webp(data: &[u8]) -> Option<Pixmap> {
    let mut decoder = image_webp::WebPDecoder::new(std::io::Cursor::new(data)).ok()?;
    let (width, height) = decoder.dimensions();
    let mut buffer = vec![0; decoder.output_buffer_size()?];
    decoder.read_image(&mut buffer).ok()?;
    if decoder.has_alpha() {
        return premultiply(&buffer, width, height);
    }
    let mut rgba = Vec::with_capacity(buffer.len() / 3 * 4);
    for pixel in buffer.as_chunks::<3>().0 {
        rgba.extend_from_slice(&[pixel[0], pixel[1], pixel[2], 255]);
    }
    Pixmap::from_vec(rgba, IntSize::from_wh(width, height)?)
}

#[cfg(feature = "codecs")]
fn decode_gif(data: &[u8]) -> Option<Pixmap> {
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    let mut decoder = options.read_info(data).ok()?;
    let (width, height) = (u32::from(decoder.width()), u32::from(decoder.height()));
    let frame = decoder.read_next_frame().ok()??;
    let mut rgba = vec![0_u8; (width * height * 4) as usize];
    let (left, top) = (u32::from(frame.left), u32::from(frame.top));
    for row in 0..u32::from(frame.height) {
        for column in 0..u32::from(frame.width) {
            let (x, y) = (left + column, top + row);
            if x >= width || y >= height {
                continue;
            }
            let from = ((row * u32::from(frame.width) + column) * 4) as usize;
            let to = ((y * width + x) * 4) as usize;
            rgba[to..to + 4].copy_from_slice(frame.buffer.get(from..from + 4)?);
        }
    }
    premultiply(&rgba, width, height)
}

fn decode_svg(data: &[u8]) -> Option<Pixmap> {
    let natural = crate::svg_image::intrinsic(data)?.natural();
    crate::svg_image::render(data, natural, natural.map(|length| length as u32))
}

pub fn is_svg(data: &[u8]) -> bool {
    std::str::from_utf8(&data[..data.len().min(1024)])
        .is_ok_and(|head| head.trim_start().starts_with('<') && head.contains("<svg"))
        || data.windows(4).take(1024).any(|window| window == b"<svg")
}

fn is_raster(data: &[u8]) -> bool {
    data.starts_with(b"\x89PNG")
        || data.starts_with(&[0xFF, 0xD8])
        || data.starts_with(b"GIF8")
        || (data.len() > 12 && &data[..4] == b"RIFF" && &data[8..12] == b"WEBP")
}

pub fn decode(data: &[u8]) -> Option<Pixmap> {
    if !is_raster(data) && is_svg(data) {
        return decode_svg(data);
    }
    decode_raster(data)
}

#[cfg(feature = "codecs")]
fn decode_raster(data: &[u8]) -> Option<Pixmap> {
    if data.starts_with(b"\x89PNG") {
        Pixmap::decode_png(data).ok()
    } else if data.starts_with(&[0xFF, 0xD8]) {
        decode_jpeg(data)
    } else if data.starts_with(b"GIF8") {
        decode_gif(data)
    } else if data.len() > 12 && &data[..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        decode_webp(data)
    } else {
        None
    }
}

#[cfg(not(feature = "codecs"))]
fn decode_raster(data: &[u8]) -> Option<Pixmap> {
    let (width, height, pixels) = super::codec::decode(data)?;
    Pixmap::from_vec(pixels, IntSize::from_wh(width, height)?)
}

pub fn encode(pixmap: &Pixmap, kind: u8, quality: f32) -> Option<Vec<u8>> {
    #[cfg(not(target_os = "android"))]
    if kind == 2 {
        return encode_webp(pixmap, quality);
    }
    encode_raster(pixmap, kind, quality)
}

#[cfg(not(target_os = "android"))]
fn encode_webp(pixmap: &Pixmap, quality: f32) -> Option<Vec<u8>> {
    let mut rgba = Vec::with_capacity(pixmap.data().len());
    for pixel in pixmap.pixels() {
        let color = pixel.demultiply();
        rgba.extend_from_slice(&[color.red(), color.green(), color.blue(), color.alpha()]);
    }
    let width = i32::try_from(pixmap.width()).ok()?;
    let height = i32::try_from(pixmap.height()).ok()?;
    let mut output: *mut u8 = std::ptr::null_mut();
    let size = unsafe {
        if quality == 1.0 {
            libwebp_sys::WebPEncodeLosslessRGBA(
                rgba.as_ptr(),
                width,
                height,
                width * 4,
                &mut output,
            )
        } else {
            let factor = if (0.0..=1.0).contains(&quality) {
                quality * 100.0
            } else {
                80.0
            };
            libwebp_sys::WebPEncodeRGBA(
                rgba.as_ptr(),
                width,
                height,
                width * 4,
                factor,
                &mut output,
            )
        }
    };
    if output.is_null() {
        return None;
    }
    let bytes = (size > 0).then(|| unsafe { std::slice::from_raw_parts(output, size) }.to_vec());
    unsafe { libwebp_sys::WebPFree(output.cast()) };
    bytes
}

#[cfg(feature = "codecs")]
fn encode_raster(pixmap: &Pixmap, kind: u8, quality: f32) -> Option<Vec<u8>> {
    if kind == 1 {
        let mut rgb = Vec::with_capacity((pixmap.width() * pixmap.height() * 3) as usize);
        for pixel in pixmap.pixels() {
            rgb.extend_from_slice(&[pixel.red(), pixel.green(), pixel.blue()]);
        }
        let mut out = Vec::new();
        let quality = if (0.0..=1.0).contains(&quality) {
            quality
        } else {
            0.92
        };
        let encoder =
            jpeg_encoder::Encoder::new(&mut out, (quality * 100.0).round().clamp(1.0, 100.0) as u8);
        encoder
            .encode(
                &rgb,
                u16::try_from(pixmap.width()).ok()?,
                u16::try_from(pixmap.height()).ok()?,
                jpeg_encoder::ColorType::Rgb,
            )
            .ok()?;
        return Some(out);
    }
    pixmap.encode_png().ok()
}

#[cfg(not(feature = "codecs"))]
fn encode_raster(pixmap: &Pixmap, kind: u8, quality: f32) -> Option<Vec<u8>> {
    super::codec::encode(
        pixmap.data(),
        pixmap.width(),
        pixmap.height(),
        kind,
        quality,
    )
}

fn box_sizes(sigma: f32) -> [usize; 3] {
    let ideal = (12.0 * sigma * sigma / 3.0 + 1.0).sqrt();
    let mut lower = ideal.floor() as usize;
    if lower.is_multiple_of(2) {
        lower = lower.saturating_sub(1);
    }
    let upper = lower + 2;
    let lower_f = lower as f32;
    let count = ((12.0 * sigma * sigma - 3.0 * lower_f * lower_f - 12.0 * lower_f - 9.0)
        / (-4.0 * lower_f - 4.0))
        .round() as usize;
    std::array::from_fn(|pass| if pass < count { lower } else { upper })
}

fn box_pass(
    source: &[u8],
    target: &mut [u8],
    width: usize,
    height: usize,
    radius: usize,
    horizontal: bool,
) {
    let (lines, length) = if horizontal {
        (height, width)
    } else {
        (width, height)
    };
    let index = |line: usize, position: usize| {
        if horizontal {
            (line * width + position) * 4
        } else {
            (position * width + line) * 4
        }
    };
    let span = (radius * 2 + 1) as u32;
    for line in 0..lines {
        let mut sums = [0_u32; 4];
        for position in 0..=radius.min(length.saturating_sub(1)) {
            let at = index(line, position);
            for channel in 0..4 {
                sums[channel] += u32::from(source[at + channel]);
            }
        }
        for position in 0..length {
            let at = index(line, position);
            for channel in 0..4 {
                target[at + channel] = ((sums[channel] + span / 2) / span) as u8;
            }
            let entering = position + radius + 1;
            if entering < length {
                let from = index(line, entering);
                for channel in 0..4 {
                    sums[channel] += u32::from(source[from + channel]);
                }
            }
            if position >= radius {
                let from = index(line, position - radius);
                for channel in 0..4 {
                    sums[channel] -= u32::from(source[from + channel]);
                }
            }
        }
    }
}

pub fn blur(pixmap: &mut Pixmap, sigma: f32) {
    if sigma.is_nan() || sigma <= 0.0 {
        return;
    }
    let (width, height) = (pixmap.width() as usize, pixmap.height() as usize);
    let mut scratch = vec![0_u8; width * height * 4];
    for size in box_sizes(sigma) {
        let radius = (size.saturating_sub(1)) / 2;
        if radius == 0 {
            continue;
        }
        box_pass(pixmap.data(), &mut scratch, width, height, radius, true);
        box_pass(&scratch, pixmap.data_mut(), width, height, radius, false);
    }
}

pub fn tint(pixmap: &Pixmap, color: [f32; 4]) -> Option<Pixmap> {
    let mut out = Pixmap::new(pixmap.width(), pixmap.height())?;
    for (target, source) in out.pixels_mut().iter_mut().zip(pixmap.pixels()) {
        let alpha = f32::from(source.alpha()) / 255.0 * color[3];
        let channel = |value: f32| (value * alpha * 255.0).round().clamp(0.0, 255.0) as u8;
        let a = (alpha * 255.0).round().clamp(0.0, 255.0) as u8;
        *target = PremultipliedColorU8::from_rgba(
            channel(color[0]).min(a),
            channel(color[1]).min(a),
            channel(color[2]).min(a),
            a,
        )
        .unwrap_or(PremultipliedColorU8::TRANSPARENT);
    }
    Some(out)
}

pub fn shift(pixmap: &Pixmap, dx: f32, dy: f32) -> Option<Pixmap> {
    let mut out = Pixmap::new(pixmap.width(), pixmap.height())?;
    out.draw_pixmap(
        0,
        0,
        pixmap.as_ref(),
        &tiny_skia::PixmapPaint {
            quality: tiny_skia::FilterQuality::Bilinear,
            ..Default::default()
        },
        tiny_skia::Transform::from_translate(dx, dy),
        None,
    );
    Some(out)
}

fn apply_matrix(pixmap: &mut Pixmap, matrix: &paint::ColorMatrix) {
    for pixel in pixmap.pixels_mut() {
        let [r, g, b, a] = unpremultiply(*pixel).map(|value| f32::from(value) / 255.0);
        let row = |index: usize| {
            (matrix[index * 5] * r
                + matrix[index * 5 + 1] * g
                + matrix[index * 5 + 2] * b
                + matrix[index * 5 + 3] * a
                + matrix[index * 5 + 4])
                .clamp(0.0, 1.0)
        };
        let alpha = row(3);
        let to = |value: f32| (value * alpha * 255.0).round() as u8;
        let a8 = (alpha * 255.0).round() as u8;
        *pixel = PremultipliedColorU8::from_rgba(
            to(row(0)).min(a8),
            to(row(1)).min(a8),
            to(row(2)).min(a8),
            a8,
        )
        .unwrap_or(PremultipliedColorU8::TRANSPARENT);
    }
}

pub fn parse_filters(value: &str) -> Option<Vec<Filter>> {
    paint::parse_filters(value)
}

pub fn apply_filters(pixmap: &mut Pixmap, filters: &[Filter]) {
    for filter in filters {
        match paint::FILTERS[usize::from(filter.kind)] {
            "blur" => blur(pixmap, filter.amount),
            "opacity" => {
                let amount = filter.amount.clamp(0.0, 1.0);
                for pixel in pixmap.pixels_mut() {
                    let scale = |value: u8| (f32::from(value) * amount).round() as u8;
                    *pixel = PremultipliedColorU8::from_rgba(
                        scale(pixel.red()),
                        scale(pixel.green()),
                        scale(pixel.blue()),
                        scale(pixel.alpha()),
                    )
                    .unwrap_or(PremultipliedColorU8::TRANSPARENT);
                }
            }
            "drop-shadow" => {
                let Some(shadow) = filter.shadow else {
                    continue;
                };
                let color = shadow.color.resolve(crate::values::Rgba::rgb8(0, 0, 0));
                let Some(mut tinted) = tint(pixmap, [color.r, color.g, color.b, color.a]) else {
                    continue;
                };
                blur(&mut tinted, shadow.blur / 2.0);
                let Some(mut moved) = shift(&tinted, shadow.x, shadow.y) else {
                    continue;
                };
                moved.draw_pixmap(
                    0,
                    0,
                    pixmap.as_ref(),
                    &tiny_skia::PixmapPaint::default(),
                    tiny_skia::Transform::identity(),
                    None,
                );
                *pixmap = moved;
            }
            _ => {
                if let Some(matrix) = paint::filter_matrix(filter) {
                    apply_matrix(pixmap, &matrix);
                }
            }
        }
    }
}

pub fn data_url(url: &str) -> Option<Vec<u8>> {
    let (head, body) = url
        .get(..5)
        .filter(|scheme| scheme.eq_ignore_ascii_case("data:"))
        .and_then(|_| url[5..].split_once(','))?;
    let mut bytes = Vec::with_capacity(body.len());
    let raw = body.as_bytes();
    let mut at = 0;
    while at < raw.len() {
        let hex = |byte: u8| char::from(byte).to_digit(16);
        if raw[at] == b'%'
            && let (Some(high), Some(low)) = (
                raw.get(at + 1).and_then(|&b| hex(b)),
                raw.get(at + 2).and_then(|&b| hex(b)),
            )
        {
            bytes.push((high * 16 + low) as u8);
            at += 3;
        } else {
            bytes.push(raw[at]);
            at += 1;
        }
    }
    if !head.to_ascii_lowercase().ends_with(";base64") {
        return Some(bytes);
    }
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    let (mut buffer, mut bits) = (0u32, 0);
    for byte in bytes {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b' ' | b'\n' | b'\r' | b'\t' => continue,
            _ => return None,
        };
        buffer = ((buffer << 6) | u32::from(value)) & 0xFFFF;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
        }
    }
    Some(out)
}
