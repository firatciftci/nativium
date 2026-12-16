use core::ffi::c_void;
use std::sync::OnceLock;

use napi::bindgen_prelude::*;
use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi_derive::napi;

use crate::view;

type Wake = unsafe extern "C" fn(*mut c_void);
type Deliver = ThreadsafeFunction<(), (), (), Status, false, true>;

struct Engine {
    _library: libloading::Library,
    call: unsafe extern "C" fn(
        u32,
        *const c_void,
        usize,
        *mut c_void,
        usize,
        *const c_void,
        usize,
    ) -> f64,
    poll: unsafe extern "C" fn(*mut c_void, usize) -> usize,
    release: unsafe extern "C" fn(u32),
}

static ENGINE: OnceLock<Option<Engine>> = OnceLock::new();
static DELIVER: OnceLock<Deliver> = OnceLock::new();

unsafe extern "C" fn wake(_: *mut c_void) {
    if let Some(deliver) = DELIVER.get() {
        deliver.call((), ThreadsafeFunctionCallMode::NonBlocking);
    }
}

fn open(path: &str, tracks: f64) -> Option<Engine> {
    let library = unsafe { libloading::Library::new(path) }.ok()?;
    unsafe {
        let init = *library
            .get::<unsafe extern "C" fn(Wake, *mut c_void) -> u8>(b"sn_webrtc_init\0")
            .ok()?;
        let call = *library.get(b"sn_webrtc_call\0").ok()?;
        let poll = *library.get(b"sn_webrtc_poll\0").ok()?;
        let release = *library.get(b"sn_webrtc_release\0").ok()?;
        if let Ok(set_tracks) =
            library.get::<unsafe extern "C" fn(*const c_void)>(b"sn_unit_set_tracks\0")
        {
            set_tracks(tracks as usize as *const c_void);
        }
        if init(wake, core::ptr::null_mut()) == 0 {
            return None;
        }
        Some(Engine {
            _library: library,
            call,
            poll,
            release,
        })
    }
}

fn engine() -> Option<&'static Engine> {
    ENGINE.get().and_then(Option::as_ref)
}

#[napi]
pub fn webrtc_load(path: String, deliver: Function<(), ()>, tracks: f64) -> Result<bool> {
    if DELIVER.get().is_none() {
        let tsfn = deliver
            .build_threadsafe_function::<()>()
            .callee_handled::<false>()
            .weak::<true>()
            .build_callback(|_| Ok(()))?;
        let _ = DELIVER.set(tsfn);
    }
    Ok(ENGINE.get_or_init(|| open(&path, tracks)).is_some())
}

#[napi]
pub fn webrtc_call(
    op: u32,
    args: ArrayBuffer,
    out: ArrayBuffer,
    data: Option<ArrayBuffer>,
    offset: f64,
    length: f64,
) -> Result<f64> {
    let Some(engine) = engine() else {
        return Ok(0.0);
    };
    let args_length = args.len() as f64;
    let args = view(Some(args), 0.0, args_length)?;
    let out_length = out.len() as f64;
    let out = view(Some(out), 0.0, out_length)?;
    let data = view(data, offset, length)?;
    Ok(unsafe {
        (engine.call)(
            op,
            args.as_ptr().cast(),
            args.len(),
            out.as_mut_ptr().cast(),
            out.len(),
            data.as_ptr().cast(),
            data.len(),
        )
    })
}

#[napi]
pub fn webrtc_poll(out: ArrayBuffer) -> Result<u32> {
    let Some(engine) = engine() else {
        return Ok(0);
    };
    let length = out.len() as f64;
    let out = view(Some(out), 0.0, length)?;
    Ok(unsafe { (engine.poll)(out.as_mut_ptr().cast(), out.len()) } as u32)
}

#[napi]
pub fn webrtc_release(id: u32) {
    if let Some(engine) = engine() {
        unsafe { (engine.release)(id) };
    }
}
