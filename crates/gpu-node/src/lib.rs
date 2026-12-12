pub mod gl;
pub mod webgpu;

use core::ffi::c_void;

use napi::bindgen_prelude::*;
use napi_derive::napi;
use sveltenative_gl::Platform;

pub(crate) fn bytes(
    buffer: Option<ArrayBuffer>,
    offset: f64,
    length: f64,
) -> Result<(*mut c_void, usize)> {
    let Some(buffer) = buffer else {
        return Ok((offset as usize as *mut c_void, 0));
    };
    let start = offset as usize;
    let len = length as usize;
    if offset < 0.0 || length < 0.0 || start.checked_add(len).is_none_or(|end| end > buffer.len()) {
        return Err(Error::new(
            Status::InvalidArg,
            "byte range outside the buffer",
        ));
    }
    Ok((unsafe { buffer.as_ptr().add(start) }.cast_mut().cast(), len))
}

pub(crate) fn strings(joined: String) -> Vec<u8> {
    joined.into_bytes()
}

pub(crate) fn view(
    buffer: Option<ArrayBuffer>,
    offset: f64,
    length: f64,
) -> Result<&'static mut [u8]> {
    let (pointer, len) = bytes(buffer, offset, length)?;
    if len == 0 {
        return Ok(&mut []);
    }
    Ok(unsafe { core::slice::from_raw_parts_mut(pointer.cast::<u8>(), len) })
}

#[napi]
pub fn init(egl: String, gles: String, platform: u32) -> bool {
    sveltenative_gl::init(&egl, &gles, Platform::from_u32(platform))
}

#[napi]
pub fn create(version: u32, flags: u32, width: i32, height: i32) -> u32 {
    sveltenative_gl::create(version, flags, width, height)
}

#[napi]
pub fn destroy(ctx: u32) {
    sveltenative_gl::destroy(ctx);
}

#[napi]
pub fn resize(ctx: u32, width: i32, height: i32, format: u32) -> u32 {
    sveltenative_gl::resize(ctx, width, height, format)
}

#[napi]
pub fn resolve(ctx: u32) -> u32 {
    sveltenative_gl::resolve(ctx)
}

#[napi]
pub fn present(ctx: u32) -> bool {
    sveltenative_gl::present(ctx)
}

#[napi]
pub fn clear_drawing_buffer(ctx: u32) {
    sveltenative_gl::clear_drawing_buffer(ctx);
}

#[napi]
pub fn read(ctx: u32, out: Option<ArrayBuffer>, offset: f64, length: f64) -> Result<bool> {
    Ok(sveltenative_gl::read(ctx, view(out, offset, length)?))
}

#[napi]
pub fn get_string(ctx: u32, name: u32, index: i32) -> Option<String> {
    sveltenative_gl::get_string(ctx, name, index)
}

#[napi]
pub fn shader_source(ctx: u32, shader: u32, source: String) {
    sveltenative_gl::shader_source(ctx, shader, source.as_bytes());
}

#[napi]
pub fn get_buffer_sub_data(
    ctx: u32,
    target: u32,
    src: f64,
    out: Option<ArrayBuffer>,
    offset: f64,
    length: f64,
) -> Result<bool> {
    Ok(sveltenative_gl::get_buffer_sub_data(
        ctx,
        target,
        src as isize,
        view(out, offset, length)?,
    ))
}

#[napi]
pub fn description() -> String {
    sveltenative_gl::description()
}
