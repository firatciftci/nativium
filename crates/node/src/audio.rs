use std::sync::Arc;

use napi::bindgen_prelude::{Float32Array, FnArgs, Function, Int16Array, Result, Uint8Array};
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi::{Error, Status};
use napi_derive::napi;
use nativium_audio::{Event, Events};

type Args = FnArgs<(u32, u32, f64, f64)>;

fn failed(message: String) -> Error {
    Error::new(Status::GenericFailure, message)
}

fn connect_tracks() {
    nativium_audio::set_tracks(
        nativium_core::tracks::sn_media_tracks().cast::<nativium_audio::SnMediaTracks>(),
    );
}

fn events(callback: Function<Args, ()>) -> Result<Events> {
    connect_tracks();
    let tsfn = callback
        .build_threadsafe_function::<Args>()
        .callee_handled::<false>()
        .weak::<true>()
        .build()?;
    Ok(Arc::new(move |event: Event| {
        tsfn.call(
            (event.target, event.kind, event.a, event.b).into(),
            ThreadsafeFunctionCallMode::NonBlocking,
        );
    }))
}

fn adopt(env: &napi::Env, id: u32) -> Result<u32> {
    nativium_audio::adopt(id, crate::owner(env)?);
    Ok(id)
}

#[napi]
pub fn audio_context(env: napi::Env, options: String, callback: Function<Args, ()>) -> Result<u32> {
    adopt(
        &env,
        nativium_audio::context(&options, events(callback)?).map_err(failed)?,
    )
}

#[napi]
pub fn audio_offline(
    env: napi::Env,
    channels: u32,
    length: u32,
    sample_rate: f64,
    callback: Function<Args, ()>,
) -> Result<u32> {
    adopt(
        &env,
        nativium_audio::offline(channels, length, sample_rate as f32, events(callback)?)
            .map_err(failed)?,
    )
}

#[napi]
pub fn audio_live() -> u32 {
    nativium_audio::live()
}

#[napi]
pub fn audio_create(context: u32, kind: String, options: String) -> Result<u32> {
    nativium_audio::create(context, &kind, &options).map_err(failed)
}

#[napi]
pub fn audio_call(id: u32, method: String, args: Vec<f64>) -> Result<f64> {
    nativium_audio::call(id, &method, &args).map_err(failed)
}

#[napi]
pub fn audio_write(id: u32, method: String, args: Vec<f64>, data: Float32Array) -> Result<()> {
    nativium_audio::write(id, &method, &args, &data).map_err(failed)
}

#[napi]
pub fn audio_read_floats(
    id: u32,
    method: String,
    args: Vec<f64>,
    mut out: Float32Array,
) -> Result<()> {
    nativium_audio::read_floats(id, &method, &args, unsafe { out.as_mut() }).map_err(failed)
}

#[napi]
pub fn audio_read_bytes(id: u32, method: String, mut out: Uint8Array) -> Result<()> {
    nativium_audio::read_bytes(id, &method, unsafe { out.as_mut() }).map_err(failed)
}

#[napi]
pub fn audio_decode(context: u32, request: u32, bytes: Uint8Array) -> Result<()> {
    nativium_audio::decode(context, request, bytes.to_vec()).map_err(failed)
}

#[napi(object)]
pub struct DecodedPcm {
    pub channels: u32,
    pub samples: Int16Array,
}

#[napi]
pub fn audio_decode_pcm(bytes: Uint8Array, sample_rate: f64) -> Option<DecodedPcm> {
    nativium_audio::decode_pcm(bytes.to_vec(), sample_rate as f32).map(|(channels, samples)| {
        DecodedPcm {
            channels,
            samples: samples.into(),
        }
    })
}

#[napi]
pub fn audio_release(id: u32) {
    nativium_audio::release(id);
}

#[napi]
pub fn audio_attach(id: u32, callback: Option<Function<Args, ()>>) -> Result<()> {
    let events = callback.map(events).transpose()?;
    nativium_audio::attach(id, events).map_err(failed)
}
