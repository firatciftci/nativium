use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::view;

fn whole(buffer: ArrayBuffer) -> Result<&'static mut [u8]> {
    let length = buffer.len() as f64;
    view(Some(buffer), 0.0, length)
}

#[napi]
pub fn webgpu_load(path: String) -> bool {
    sveltenative_gpu::load(&path)
}

#[napi]
pub fn webgpu_call(
    op: u32,
    args: ArrayBuffer,
    out: ArrayBuffer,
    data: Option<ArrayBuffer>,
    offset: f64,
    length: f64,
) -> Result<f64> {
    Ok(sveltenative_gpu::call(
        op,
        whole(args)?,
        whole(out)?,
        view(data, offset, length)?,
    ))
}

#[napi]
pub fn webgpu_poll(out: ArrayBuffer) -> Result<u32> {
    Ok(sveltenative_gpu::poll(whole(out)?) as u32)
}

#[napi]
pub fn webgpu_release(id: u32) {
    sveltenative_gpu::release(id);
}
