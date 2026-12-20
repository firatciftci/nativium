use std::ffi::{CStr, CString, c_char, c_void};
use std::sync::Arc;

use crate::{Event, Events};

#[repr(C)]
pub struct SnAudioSink {
    context: *mut c_void,
    event: Option<unsafe extern "C" fn(*mut c_void, u32, u32, f64, f64)>,
    release: Option<unsafe extern "C" fn(*mut c_void)>,
}

struct Sink(SnAudioSink);

unsafe impl Send for Sink {}
unsafe impl Sync for Sink {}

impl Sink {
    fn post(&self, event: Event) {
        if let Some(post) = self.0.event {
            unsafe { post(self.0.context, event.target, event.kind, event.a, event.b) };
        }
    }
}

impl Drop for Sink {
    fn drop(&mut self) {
        if let Some(release) = self.0.release {
            unsafe { release(self.0.context) };
        }
    }
}

fn events(sink: SnAudioSink) -> Events {
    let sink = Sink(sink);
    Arc::new(move |event: Event| sink.post(event))
}

unsafe fn string<'a>(value: *const c_char) -> &'a str {
    if value.is_null() {
        return "";
    }
    unsafe { CStr::from_ptr(value) }.to_str().unwrap_or("")
}

unsafe fn slice<'a, T>(data: *const T, length: usize) -> &'a [T] {
    if data.is_null() || length == 0 {
        return &[];
    }
    unsafe { std::slice::from_raw_parts(data, length) }
}

unsafe fn slice_mut<'a, T>(data: *mut T, length: usize) -> &'a mut [T] {
    if data.is_null() || length == 0 {
        return &mut [];
    }
    unsafe { std::slice::from_raw_parts_mut(data, length) }
}

unsafe fn report<T: Default>(result: Result<T, String>, error: *mut *mut c_char) -> T {
    match result {
        Ok(value) => value,
        Err(message) => {
            if !error.is_null() {
                let message = CString::new(message.replace('\0', " ")).unwrap_or_default();
                unsafe { *error = message.into_raw() };
            }
            T::default()
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_free_error(error: *mut c_char) {
    if !error.is_null() {
        drop(unsafe { CString::from_raw(error) });
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_context(
    options: *const c_char,
    sink: SnAudioSink,
    error: *mut *mut c_char,
) -> u32 {
    unsafe { report(crate::context(string(options), events(sink)), error) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_offline(
    channels: u32,
    length: u32,
    sample_rate: f32,
    sink: SnAudioSink,
    error: *mut *mut c_char,
) -> u32 {
    unsafe {
        report(
            crate::offline(channels, length, sample_rate, events(sink)),
            error,
        )
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_create(
    context: u32,
    kind: *const c_char,
    options: *const c_char,
    error: *mut *mut c_char,
) -> u32 {
    unsafe { report(crate::create(context, string(kind), string(options)), error) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_call(
    id: u32,
    method: *const c_char,
    args: *const f64,
    count: usize,
    error: *mut *mut c_char,
) -> f64 {
    unsafe { report(crate::call(id, string(method), slice(args, count)), error) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_write(
    id: u32,
    method: *const c_char,
    args: *const f64,
    count: usize,
    data: *const f32,
    length: usize,
    error: *mut *mut c_char,
) {
    unsafe {
        report(
            crate::write(id, string(method), slice(args, count), slice(data, length)),
            error,
        )
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_read_floats(
    id: u32,
    method: *const c_char,
    args: *const f64,
    count: usize,
    out: *mut f32,
    length: usize,
    error: *mut *mut c_char,
) {
    unsafe {
        report(
            crate::read_floats(
                id,
                string(method),
                slice(args, count),
                slice_mut(out, length),
            ),
            error,
        )
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_read_bytes(
    id: u32,
    method: *const c_char,
    out: *mut u8,
    length: usize,
    error: *mut *mut c_char,
) {
    unsafe {
        report(
            crate::read_bytes(id, string(method), slice_mut(out, length)),
            error,
        )
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_decode(
    context: u32,
    request: u32,
    bytes: *const u8,
    length: usize,
    error: *mut *mut c_char,
) {
    unsafe {
        report(
            crate::decode(context, request, slice(bytes, length).to_vec()),
            error,
        )
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_audio_set_tracks(tracks: *const c_void) {
    crate::set_tracks(tracks.cast());
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_attach(id: u32, sink: SnAudioSink, error: *mut *mut c_char) {
    let sink = sink.event.is_some().then(|| events(sink));
    unsafe { report(crate::attach(id, sink), error) }
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_audio_release(id: u32) {
    crate::release(id);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_audio_adopt(id: u32, owner: u32) {
    crate::adopt(id, owner);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_audio_release_owner(owner: u32) {
    crate::release_owner(owner);
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_audio_live() -> u32 {
    crate::live()
}

#[cfg(target_os = "android")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sn_audio_set_android_context(vm: *mut c_void, context: *mut c_void) {
    unsafe { ndk_context::initialize_android_context(vm, context) };
}
