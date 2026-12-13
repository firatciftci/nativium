#![allow(clippy::missing_safety_doc)]

use core::ffi::c_void;

use crate::ffi::{WGPUProc, WGPUStringView};

unsafe extern "C" {
    fn wgpuGetProcAddress(name: WGPUStringView) -> WGPUProc;
}

unsafe fn slice<'a>(data: *mut c_void, len: usize) -> &'a mut [u8] {
    if data.is_null() || len == 0 {
        &mut []
    } else {
        unsafe { core::slice::from_raw_parts_mut(data.cast(), len) }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_gpu_init() -> u8 {
    u8::from(unsafe { crate::init(Some(wgpuGetProcAddress)) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gpu_call(
    op: u32,
    args: *mut c_void,
    args_len: usize,
    out: *mut c_void,
    out_len: usize,
    data: *mut c_void,
    data_len: usize,
) -> f64 {
    unsafe {
        crate::call(
            op,
            slice(args, args_len),
            slice(out, out_len),
            slice(data, data_len),
        )
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gpu_poll(out: *mut c_void, out_len: usize) -> usize {
    crate::poll(unsafe { slice(out, out_len) })
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_gpu_release(id: u32) {
    crate::release(id);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_gpu_set_window(canvas: u32, window: *mut c_void) {
    unsafe { crate::set_window(canvas, window) };
}
