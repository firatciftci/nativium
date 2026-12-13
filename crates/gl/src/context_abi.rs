use core::ffi::{CStr, c_char, c_void};
use std::cell::RefCell;

use crate::Platform;

thread_local! {
    static TEXT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

unsafe fn text<'a>(pointer: *const c_char) -> &'a str {
    if pointer.is_null() {
        return "";
    }
    unsafe { CStr::from_ptr(pointer) }.to_str().unwrap_or("")
}

unsafe fn slice<'a>(data: *mut c_void, len: usize) -> &'a mut [u8] {
    if data.is_null() || len == 0 {
        return &mut [];
    }
    unsafe { core::slice::from_raw_parts_mut(data.cast::<u8>(), len) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_init(egl: *const c_char, gles: *const c_char, platform: u32) -> u8 {
    u8::from(crate::init(
        unsafe { text(egl) },
        unsafe { text(gles) },
        Platform::from_u32(platform),
    ))
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_gl_create(version: u32, flags: u32, width: i32, height: i32) -> u32 {
    crate::create(version, flags, width, height)
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_gl_destroy(ctx: u32) {
    crate::destroy(ctx);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_gl_resize(ctx: u32, width: i32, height: i32, format: u32) -> u32 {
    crate::resize(ctx, width, height, format)
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_gl_resolve(ctx: u32) -> u32 {
    crate::resolve(ctx)
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_gl_present(ctx: u32, canvas: u32) -> u8 {
    u8::from(crate::present(ctx, canvas))
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_gl_clear_drawing_buffer(ctx: u32) {
    crate::clear_drawing_buffer(ctx);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_set_window(canvas: u32, window: *mut c_void) {
    unsafe { crate::set_window(canvas, window) };
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_read(ctx: u32, out: *mut c_void, len: usize) -> u8 {
    u8::from(crate::read(ctx, unsafe { slice(out, len) }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_string(
    ctx: u32,
    name: u32,
    index: i32,
    len: *mut usize,
) -> *const u8 {
    let found = crate::get_string(ctx, name, index);
    TEXT.with_borrow_mut(|buffer| {
        buffer.clear();
        let present = found.is_some();
        buffer.extend_from_slice(found.unwrap_or_default().as_bytes());
        if !len.is_null() {
            unsafe { *len = buffer.len() };
        }
        if present {
            buffer.as_ptr()
        } else {
            core::ptr::null()
        }
    })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_shader_source(
    ctx: u32,
    shader: u32,
    source: *const c_char,
    len: usize,
) {
    let bytes = if source.is_null() {
        &[][..]
    } else {
        unsafe { core::slice::from_raw_parts(source.cast::<u8>(), len) }
    };
    crate::shader_source(ctx, shader, bytes);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gl_get_buffer_sub_data(
    ctx: u32,
    target: u32,
    offset: isize,
    out: *mut c_void,
    len: usize,
) -> u8 {
    u8::from(crate::get_buffer_sub_data(ctx, target, offset, unsafe {
        slice(out, len)
    }))
}
