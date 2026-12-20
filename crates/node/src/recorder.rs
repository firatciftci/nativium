use std::sync::Arc;

use napi::bindgen_prelude::{Buffer, FnArgs, Function, Result};
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi::{Error, Status};
use napi_derive::napi;

type Args = FnArgs<(u32, f64)>;

#[napi]
pub fn recorder_create(
    env: napi::Env,
    config: String,
    callback: Function<Args, ()>,
) -> Result<u32> {
    nativium_recorder::set_tracks(
        nativium_core::tracks::sn_media_tracks().cast::<nativium_recorder::SnMediaTracks>(),
    );
    let tsfn = callback
        .build_threadsafe_function::<Args>()
        .callee_handled::<false>()
        .weak::<true>()
        .build()?;
    let id = nativium_recorder::create(
        &config,
        Arc::new(move |kind, value| {
            tsfn.call(
                (kind, value).into(),
                ThreadsafeFunctionCallMode::NonBlocking,
            );
        }),
    )
    .map_err(|message| Error::new(Status::GenericFailure, message))?;
    nativium_recorder::adopt(id, crate::owner(&env)?);
    Ok(id)
}

#[napi]
pub fn recorder_live() -> u32 {
    nativium_recorder::live()
}

#[napi]
pub fn recorder_pause(id: u32) {
    nativium_recorder::pause(id);
}

#[napi]
pub fn recorder_resume(id: u32) {
    nativium_recorder::resume(id);
}

#[napi]
pub fn recorder_flush(id: u32) {
    nativium_recorder::flush(id);
}

#[napi]
pub fn recorder_stop(id: u32) {
    nativium_recorder::stop(id);
}

#[napi]
pub fn recorder_take(id: u32) -> Buffer {
    nativium_recorder::take(id).into()
}

#[napi]
pub fn recorder_level(id: u32) -> u32 {
    nativium_recorder::level(id)
}

#[napi]
pub fn recorder_error(id: u32) -> String {
    nativium_recorder::error(id)
}

#[napi]
pub fn recorder_release(id: u32) {
    nativium_recorder::release(id);
}

#[napi]
pub fn recorder_capabilities() -> String {
    nativium_recorder::capabilities()
}
