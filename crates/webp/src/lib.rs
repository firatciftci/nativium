pub fn encode(rgba: &[u8], width: u32, height: u32, quality: f32) -> Option<Vec<u8>> {
    let width = i32::try_from(width).ok()?;
    let height = i32::try_from(height).ok()?;
    if rgba.len() != usize::try_from(width).ok()? * usize::try_from(height).ok()? * 4 {
        return None;
    }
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

fn demultiply(premultiplied: &[u8]) -> Vec<u8> {
    let mut rgba = Vec::with_capacity(premultiplied.len());
    for [red, green, blue, alpha] in premultiplied.as_chunks::<4>().0.iter().copied() {
        let opacity = u32::from(alpha);
        let channel = |value: u8| match opacity {
            0 => 0,
            255 => value,
            _ => ((u32::from(value) * 255 + opacity / 2) / opacity).min(255) as u8,
        };
        rgba.extend_from_slice(&[channel(red), channel(green), channel(blue), alpha]);
    }
    rgba
}

#[unsafe(no_mangle)]
unsafe extern "C" fn sn_webp_encode(
    pixels: *const u8,
    width: u32,
    height: u32,
    quality: f32,
    length: *mut usize,
) -> *mut u8 {
    if pixels.is_null() || length.is_null() {
        return std::ptr::null_mut();
    }
    let count = (width as usize) * (height as usize) * 4;
    let premultiplied = unsafe { std::slice::from_raw_parts(pixels, count) };
    let Some(encoded) = encode(&demultiply(premultiplied), width, height, quality) else {
        return std::ptr::null_mut();
    };
    let boxed = encoded.into_boxed_slice();
    unsafe { *length = boxed.len() };
    Box::into_raw(boxed).cast()
}

#[unsafe(no_mangle)]
unsafe extern "C" fn sn_webp_free(bytes: *mut u8, length: usize) {
    if !bytes.is_null() {
        drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(bytes, length)) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_premultiplied_pixels_as_webp() {
        let pixels = [128, 0, 0, 128, 0, 255, 0, 255, 0, 0, 0, 0, 0, 0, 255, 255];
        let mut length = 0;
        let bytes = unsafe { sn_webp_encode(pixels.as_ptr(), 2, 2, 1.0, &mut length) };
        assert!(!bytes.is_null());
        let encoded = unsafe { std::slice::from_raw_parts(bytes, length) };
        assert_eq!(&encoded[..4], b"RIFF");
        assert_eq!(&encoded[8..12], b"WEBP");
        unsafe { sn_webp_free(bytes, length) };
        assert_eq!(demultiply(&pixels[..4]), vec![255, 0, 0, 128]);
    }
}
