use core::ffi::{c_char, c_void};
use std::ffi::{CStr, CString};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;

use crate::SnMediaTracks;

#[repr(C)]
pub struct SnRecorderSink {
    pub context: *mut c_void,
    pub event: Option<extern "C" fn(*mut c_void, u32, f64)>,
    pub release: Option<extern "C" fn(*mut c_void)>,
}

struct Sink(SnRecorderSink);

unsafe impl Send for Sink {}
unsafe impl Sync for Sink {}

impl Drop for Sink {
    fn drop(&mut self) {
        if let Some(release) = self.0.release {
            release(self.0.context);
        }
    }
}

fn report(error: *mut *mut c_char, message: String) {
    if !error.is_null() {
        let text = CString::new(message).unwrap_or_default();
        unsafe { *error = text.into_raw() };
    }
}

fn guarded<T: Default>(error: *mut *mut c_char, body: impl FnOnce() -> Result<T, String>) -> T {
    match catch_unwind(AssertUnwindSafe(body)) {
        Ok(Ok(value)) => value,
        Ok(Err(message)) => {
            report(error, message);
            T::default()
        }
        Err(_) => {
            report(error, "the recorder panicked".into());
            T::default()
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_set_tracks(table: *const SnMediaTracks) {
    crate::set_tracks(table);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_recorder_free_error(error: *mut c_char) {
    if !error.is_null() {
        drop(unsafe { CString::from_raw(error) });
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_recorder_create(
    config: *const c_char,
    sink: SnRecorderSink,
    error: *mut *mut c_char,
) -> u32 {
    let sink = Arc::new(Sink(sink));
    guarded(error, || {
        let config = unsafe { CStr::from_ptr(config) }
            .to_string_lossy()
            .into_owned();
        crate::create(
            &config,
            Arc::new(move |kind, value| {
                if let Some(event) = sink.0.event {
                    event(sink.0.context, kind, value);
                }
            }),
        )
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_pause(id: u32) {
    crate::pause(id);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_resume(id: u32) {
    crate::resume(id);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_flush(id: u32) {
    crate::flush(id);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_stop(id: u32) {
    crate::stop(id);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_recorder_take(id: u32, length: *mut usize) -> *mut u8 {
    let bytes = crate::take(id).into_boxed_slice();
    unsafe { *length = bytes.len() };
    if bytes.is_empty() {
        return std::ptr::null_mut();
    }
    Box::into_raw(bytes).cast()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_recorder_free_bytes(bytes: *mut u8, length: usize) {
    if !bytes.is_null() {
        drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(bytes, length)) });
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_level(id: u32) -> u32 {
    crate::level(id)
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_error(id: u32) -> *mut c_char {
    CString::new(crate::error(id))
        .unwrap_or_default()
        .into_raw()
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_release(id: u32) {
    crate::release(id);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_adopt(id: u32, owner: u32) {
    crate::adopt(id, owner);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_release_owner(owner: u32) {
    crate::release_owner(owner);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_live() -> u32 {
    crate::live()
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_recorder_capabilities() -> *mut c_char {
    CString::new(crate::capabilities())
        .unwrap_or_default()
        .into_raw()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_recorder_set_platform(capabilities: *const c_char) {
    if capabilities.is_null() {
        return;
    }
    crate::set_platform(&unsafe { std::ffi::CStr::from_ptr(capabilities) }.to_string_lossy());
}
