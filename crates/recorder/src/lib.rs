#![cfg_attr(
    not(any(
        has_vpx,
        has_opus,
        has_aom,
        target_vendor = "apple",
        target_os = "android"
    )),
    allow(dead_code)
)]

mod audio;
mod ffi;
mod frame;
mod mp4;
mod tracks;
mod webm;

#[cfg(target_os = "android")]
mod android;
#[cfg(has_aom)]
mod aom;
#[cfg(target_vendor = "apple")]
mod apple;
#[cfg(has_opus)]
mod opus;
#[cfg(has_vpx)]
mod vpx;

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::thread::JoinHandle;
use std::time::Instant;

use serde::Deserialize;

pub use frame::I420;
pub use tracks::{SnAudioFrame, SnMediaTracks, SnTrackSink, SnVideoFrame};

pub const OPUS_PRE_SKIP: u16 = 312;
pub const OPUS_PRE_SKIP_NS: u64 = 6_500_000;

pub const DATA: u32 = 1;
pub const STARTED: u32 = 2;
pub const ERROR: u32 = 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VideoCodec {
    Vp8,
    Vp9,
    H264,
    Av1,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AudioCodec {
    Opus,
    Pcm,
    Aac,
}

#[derive(Clone, Debug)]
pub struct VideoFormat {
    pub codec: VideoCodec,
    pub width: u32,
    pub height: u32,
    pub private: Vec<u8>,
    pub in_band: bool,
}

#[derive(Clone, Debug)]
pub struct AudioFormat {
    pub codec: AudioCodec,
    pub sample_rate: u32,
    pub channels: u32,
    pub input_rate: u32,
    pub bitrate: u32,
    pub private: Vec<u8>,
}

#[derive(Clone, Debug)]
pub struct Packet {
    pub data: Vec<u8>,
    pub timestamp_us: i64,
    pub key: bool,
}

pub trait VideoEncoder: Send {
    fn encode(&mut self, frame: &I420, timestamp_us: i64, key: bool)
    -> Result<Vec<Packet>, String>;
    fn flush(&mut self) -> Result<Vec<Packet>, String>;
    fn format(&self) -> VideoFormat;
}

pub trait AudioEncoder: Send {
    fn frame_size(&self) -> usize;
    fn encode(&mut self, samples: &[f32], timestamp_us: i64) -> Result<Vec<Packet>, String>;
    fn flush(&mut self) -> Result<Vec<Packet>, String>;
    fn format(&self) -> AudioFormat;
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Container {
    Webm,
    Matroska,
    Mp4,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoConfig {
    pub track: u32,
    pub codec: VideoCodec,
    pub bitrate: u32,
    #[serde(default)]
    pub key_count: Option<u64>,
    #[serde(default)]
    pub key_duration_ms: Option<f64>,
    #[serde(default)]
    pub in_band: bool,
    #[serde(default)]
    pub profile: Option<u32>,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioConfig {
    pub track: u32,
    pub codec: AudioCodec,
    pub bitrate: u32,
    #[serde(default)]
    pub constant: bool,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub container: Container,
    pub video: Option<VideoConfig>,
    pub audio: Option<AudioConfig>,
    #[serde(default)]
    pub slice_ms: Option<f64>,
}

pub type Events = Arc<dyn Fn(u32, f64) + Send + Sync>;

enum Muxer {
    Webm(webm::Webm),
    Mp4(mp4::Mp4),
}

impl Muxer {
    fn video(&mut self, format: &VideoFormat, packet: Packet) {
        match self {
            Muxer::Webm(webm) => webm.video(format, packet),
            Muxer::Mp4(mp4) => mp4.video(format, packet),
        }
    }

    fn audio(&mut self, format: &AudioFormat, packet: Packet) {
        match self {
            Muxer::Webm(webm) => webm.audio(format, packet),
            Muxer::Mp4(mp4) => mp4.audio(format, packet),
        }
    }

    fn take(&mut self) -> Vec<u8> {
        match self {
            Muxer::Webm(webm) => webm.take(),
            Muxer::Mp4(mp4) => mp4.take(),
        }
    }

    fn is_started(&self) -> bool {
        match self {
            Muxer::Webm(webm) => webm.is_started(),
            Muxer::Mp4(mp4) => mp4.is_started(),
        }
    }

    fn disable_seeking(&mut self) {
        match self {
            Muxer::Webm(webm) => webm.disable_seeking(),
            Muxer::Mp4(mp4) => mp4.disable_seeking(),
        }
    }

    fn finish(&mut self, end_us: i64) {
        match self {
            Muxer::Webm(webm) => webm.finish(end_us),
            Muxer::Mp4(mp4) => mp4.finish(end_us),
        }
    }
}

enum Input {
    Video(I420, i64),
    Audio(Vec<i16>, u32, u32, i64),
    Flush(Sender<()>),
    Stop(i64, Sender<()>),
}

struct Shared {
    bytes: Mutex<Vec<u8>>,
    error: Mutex<Option<String>>,
    level: AtomicU32,
    events: Events,
}

struct Clock {
    origin: Instant,
    paused: AtomicBool,
    pause: Mutex<(Option<Instant>, u64)>,
    pending_video: AtomicUsize,
}

impl Clock {
    fn now_us(&self) -> Option<i64> {
        if self.paused.load(Ordering::Acquire) {
            return None;
        }
        let skipped = lock(&self.pause).1;
        Some(self.origin.elapsed().as_micros() as i64 - skipped as i64)
    }
}

struct SinkState {
    clock: Arc<Clock>,
    sender: Mutex<Sender<Input>>,
}

struct Recorder {
    clock: Arc<Clock>,
    shared: Arc<Shared>,
    sender: Sender<Input>,
    thread: Option<JoinHandle<()>>,
    sinks: Vec<(u32, u32)>,
    table: &'static SnMediaTracks,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn recorders() -> MutexGuard<'static, HashMap<u32, Recorder>> {
    static RECORDERS: OnceLock<Mutex<HashMap<u32, Recorder>>> = OnceLock::new();
    lock(RECORDERS.get_or_init(|| Mutex::new(HashMap::new())))
}

static NEXT: AtomicU32 = AtomicU32::new(1);
static TABLE: OnceLock<usize> = OnceLock::new();

static PLATFORM: OnceLock<String> = OnceLock::new();

pub fn set_platform(capabilities: &str) {
    let _ = PLATFORM.set(capabilities.to_owned());
}

pub fn capabilities() -> String {
    if let Some(platform) = PLATFORM.get() {
        return platform.clone();
    }
    let h264: &[u32] = if cfg!(target_os = "macos") {
        &[66, 77, 88, 100]
    } else if cfg!(target_os = "ios") {
        &[66, 77, 100]
    } else {
        &[]
    };
    let accelerated: &[&str] = if cfg!(target_os = "ios") {
        &["h264"]
    } else {
        &[]
    };
    serde_json::json!({
        "h264": h264,
        "av1": cfg!(has_aom),
        "aac": cfg!(target_vendor = "apple"),
        "accelerated": accelerated,
    })
    .to_string()
}

pub fn set_tracks(table: *const SnMediaTracks) {
    if !table.is_null() {
        let _ = TABLE.set(table as usize);
    }
}

fn table() -> Result<&'static SnMediaTracks, String> {
    let pointer = TABLE.get().ok_or("media tracks are unavailable")?;
    Ok(unsafe { &*(*pointer as *const SnMediaTracks) })
}

const MAX_PENDING_VIDEO: usize = 4;
const MAX_QUEUED_US: i64 = 1_000_000;

extern "C" fn on_video(context: *mut core::ffi::c_void, frame: *const SnVideoFrame) {
    let state = unsafe { &*(context as *const SinkState) };
    let Some(timestamp) = state.clock.now_us() else {
        return;
    };
    if state.clock.pending_video.load(Ordering::Acquire) >= MAX_PENDING_VIDEO {
        return;
    }
    let Some(image) = I420::from_frame(unsafe { &*frame }) else {
        return;
    };
    state.clock.pending_video.fetch_add(1, Ordering::AcqRel);
    let _ = lock(&state.sender).send(Input::Video(image, timestamp));
}

extern "C" fn on_audio(context: *mut core::ffi::c_void, frame: *const SnAudioFrame) {
    let state = unsafe { &*(context as *const SinkState) };
    let Some(timestamp) = state.clock.now_us() else {
        return;
    };
    let frame = unsafe { &*frame };
    if frame.samples.is_null() || frame.frames == 0 || frame.channels == 0 {
        return;
    }
    let count = (frame.frames * frame.channels) as usize;
    let samples = unsafe { std::slice::from_raw_parts(frame.samples, count) }.to_vec();
    let _ = lock(&state.sender).send(Input::Audio(
        samples,
        frame.channels,
        frame.sample_rate,
        timestamp,
    ));
}

extern "C" fn on_release(context: *mut core::ffi::c_void) {
    drop(unsafe { Box::from_raw(context as *mut SinkState) });
}

fn video_encoder(
    config: &VideoConfig,
    width: u32,
    height: u32,
) -> Result<Box<dyn VideoEncoder>, String> {
    let settings = frame::Settings {
        width,
        height,
        bitrate: config.bitrate,
        profile: config.profile,
        in_band: config.in_band,
    };
    match config.codec {
        #[cfg(target_os = "android")]
        VideoCodec::Vp8 | VideoCodec::H264 => android::video(config.codec, &settings),
        #[cfg(all(has_vpx, not(target_os = "android")))]
        VideoCodec::Vp8 => vpx::Vpx::new(VideoCodec::Vp8, &settings)
            .map(|encoder| Box::new(encoder) as Box<dyn VideoEncoder>),
        #[cfg(has_vpx)]
        VideoCodec::Vp9 => vpx::Vpx::new(VideoCodec::Vp9, &settings)
            .map(|encoder| Box::new(encoder) as Box<dyn VideoEncoder>),
        #[cfg(target_vendor = "apple")]
        VideoCodec::H264 => {
            apple::H264::new(&settings).map(|encoder| Box::new(encoder) as Box<dyn VideoEncoder>)
        }
        #[cfg(has_aom)]
        VideoCodec::Av1 => {
            aom::Aom::new(&settings).map(|encoder| Box::new(encoder) as Box<dyn VideoEncoder>)
        }
        #[allow(unreachable_patterns)]
        _ => {
            let _ = settings;
            Err("EncoderUnsupportedCodec".into())
        }
    }
}

fn audio_encoder(
    config: &AudioConfig,
    rate: u32,
    channels: u32,
) -> Result<Box<dyn AudioEncoder>, String> {
    let channels = channels.clamp(1, 2);
    let settings = audio::Settings {
        rate,
        channels,
        bitrate: config.bitrate,
        constant: config.constant,
    };
    match config.codec {
        AudioCodec::Pcm => Ok(Box::new(audio::Pcm::new(&settings))),
        #[cfg(target_os = "ios")]
        AudioCodec::Opus => apple::Audio::new(AudioCodec::Opus, &settings)
            .map(|encoder| Box::new(encoder) as Box<dyn AudioEncoder>),
        #[cfg(all(has_opus, not(target_os = "ios")))]
        AudioCodec::Opus => {
            opus::Opus::new(&settings).map(|encoder| Box::new(encoder) as Box<dyn AudioEncoder>)
        }
        #[cfg(target_vendor = "apple")]
        AudioCodec::Aac => apple::Audio::new(AudioCodec::Aac, &settings)
            .map(|encoder| Box::new(encoder) as Box<dyn AudioEncoder>),
        #[cfg(target_os = "android")]
        AudioCodec::Aac => android::audio(AudioCodec::Aac, &settings),
        #[allow(unreachable_patterns)]
        _ => Err("EncoderUnsupportedCodec".into()),
    }
}

fn shifted(mut packet: Packet, shift: i64) -> Packet {
    packet.timestamp_us = (packet.timestamp_us - shift).max(0);
    packet
}

fn is_stale<F>(queue: &VecDeque<(F, Packet)>) -> bool {
    match (queue.front(), queue.back()) {
        (Some((_, first)), Some((_, last))) => {
            last.timestamp_us - first.timestamp_us > MAX_QUEUED_US
        }
        _ => false,
    }
}

struct Worker {
    config: Config,
    shared: Arc<Shared>,
    clock: Arc<Clock>,
    muxer: Muxer,
    video: Option<(Box<dyn VideoEncoder>, u32, u32)>,
    audio: Option<(Box<dyn AudioEncoder>, u32, u32)>,
    resampler: audio::Buffer,
    frames: u64,
    last_key_frame: u64,
    last_key_us: i64,
    first_us: Option<i64>,
    held: Vec<(VideoFormat, Packet)>,
    shift_us: Option<i64>,
    queued_video: VecDeque<(VideoFormat, Packet)>,
    queued_audio: VecDeque<(AudioFormat, Packet)>,
    failed: bool,
    announced: bool,
}

impl Worker {
    fn fail(&mut self, message: String) {
        if self.failed {
            return;
        }
        self.failed = true;
        *lock(&self.shared.error) = Some(message);
        (self.shared.events)(ERROR, 0.0);
    }

    fn origin(&mut self, timestamp: i64) -> i64 {
        *self.first_us.get_or_insert(timestamp)
    }

    fn video(&mut self, image: I420, timestamp: i64) {
        let Some(config) = self.config.video else {
            return;
        };
        let origin = self.origin(timestamp);
        let size = (image.width, image.height);
        if self
            .video
            .as_ref()
            .is_none_or(|(_, width, height)| (*width, *height) != size)
        {
            match video_encoder(&config, size.0, size.1) {
                Ok(encoder) => self.video = Some((encoder, size.0, size.1)),
                Err(message) => return self.fail(message),
            }
            self.last_key_frame = self.frames;
        }
        self.frames += 1;
        let relative = timestamp - origin;
        let key = self.frames == 1
            || match (config.key_count, config.key_duration_ms) {
                (Some(count), _) => self.frames > self.last_key_frame + count,
                (None, Some(duration)) => relative - self.last_key_us >= (duration * 1000.0) as i64,
                (None, None) => self.frames > self.last_key_frame + 100,
            };
        let Some((encoder, _, _)) = self.video.as_mut() else {
            return;
        };
        let result = encoder.encode(&image, relative, key);
        self.deliver_video(result);
    }

    fn deliver_video(&mut self, result: Result<Vec<Packet>, String>) {
        match result {
            Ok(packets) => {
                for packet in packets {
                    let Some((encoder, _, _)) = self.video.as_ref() else {
                        return;
                    };
                    let format = encoder.format();
                    if packet.key {
                        self.last_key_frame = self.frames;
                        self.last_key_us = packet.timestamp_us;
                        if format.codec == VideoCodec::H264 && format.private.len() > 3 {
                            self.shared
                                .level
                                .store(u32::from(format.private[3]), Ordering::Release);
                        }
                    }
                    self.write_video(format, packet);
                }
            }
            Err(message) => self.fail(message),
        }
    }

    fn audio(&mut self, samples: Vec<i16>, channels: u32, rate: u32, timestamp: i64) {
        let Some(config) = self.config.audio else {
            return;
        };
        let origin = self.origin(timestamp);
        if self.audio.is_none() {
            match audio_encoder(&config, rate, channels) {
                Ok(encoder) => {
                    let format = encoder.format();
                    self.resampler = audio::Buffer::new(
                        rate,
                        channels,
                        format.sample_rate,
                        format.channels,
                        encoder.frame_size(),
                        timestamp - origin,
                    );
                    self.audio = Some((encoder, rate, channels));
                }
                Err(message) => return self.fail(message),
            }
        }
        self.resampler.push(&samples, channels);
        while let Some((chunk, at)) = self.resampler.next() {
            let Some((encoder, _, _)) = self.audio.as_mut() else {
                return;
            };
            let result = encoder.encode(&chunk, at);
            self.deliver_audio(result);
        }
    }

    fn deliver_audio(&mut self, result: Result<Vec<Packet>, String>) {
        match result {
            Ok(packets) => {
                for packet in packets {
                    let Some((encoder, _, _)) = self.audio.as_ref() else {
                        return;
                    };
                    let format = encoder.format();
                    self.write_audio(&format, packet);
                }
            }
            Err(message) => self.fail(message),
        }
    }

    fn write_video(&mut self, format: VideoFormat, packet: Packet) {
        if self.config.audio.is_some() && self.shift_us.is_none() {
            if packet.key {
                self.held.clear();
            }
            self.held.push((format, packet));
            return;
        }
        let shift = *self.shift_us.get_or_insert(packet.timestamp_us);
        self.queued_video
            .push_back((format, shifted(packet, shift)));
        self.interleave(false);
    }

    fn write_audio(&mut self, format: &AudioFormat, packet: Packet) {
        if self.shift_us.is_none() {
            let first = self
                .held
                .first()
                .map_or(packet.timestamp_us, |(_, held)| held.timestamp_us);
            self.shift_us = Some(first.min(packet.timestamp_us));
            self.release_held();
        }
        let shift = self.shift_us.unwrap_or(0);
        self.queued_audio
            .push_back((format.clone(), shifted(packet, shift)));
        self.interleave(false);
    }

    fn interleave(&mut self, all: bool) {
        loop {
            let is_video = match (self.queued_video.front(), self.queued_audio.front()) {
                (Some((_, video)), Some((_, audio))) => video.timestamp_us <= audio.timestamp_us,
                (Some(_), None)
                    if all || self.config.audio.is_none() || is_stale(&self.queued_video) =>
                {
                    true
                }
                (None, Some(_))
                    if all || self.config.video.is_none() || is_stale(&self.queued_audio) =>
                {
                    false
                }
                _ => return,
            };
            if is_video {
                if let Some((format, packet)) = self.queued_video.pop_front() {
                    self.muxer.video(&format, packet);
                }
            } else if let Some((format, packet)) = self.queued_audio.pop_front() {
                self.muxer.audio(&format, packet);
            }
        }
    }

    fn release_held(&mut self) {
        let Some((_, first)) = self.held.first() else {
            return;
        };
        let shift = *self.shift_us.get_or_insert(first.timestamp_us);
        for (format, packet) in std::mem::take(&mut self.held) {
            self.queued_video
                .push_back((format, shifted(packet, shift)));
        }
    }

    fn publish(&mut self) {
        let bytes = self.muxer.take();
        if !self.announced && self.muxer.is_started() {
            self.announced = true;
            if bytes.is_empty() {
                (self.shared.events)(STARTED, 0.0);
            }
        }
        if bytes.is_empty() {
            return;
        }
        lock(&self.shared.bytes).extend_from_slice(&bytes);
        (self.shared.events)(DATA, 0.0);
    }

    fn finish(&mut self, end_us: i64) {
        if let Some((encoder, _, _)) = self.video.as_mut() {
            let result = encoder.flush();
            self.deliver_video(result);
        }
        if let Some((encoder, _, _)) = self.audio.as_mut() {
            let result = encoder.flush();
            self.deliver_audio(result);
        }
        self.release_held();
        self.interleave(true);
        let origin = self.first_us.unwrap_or(end_us) + self.shift_us.unwrap_or(0);
        self.muxer.finish((end_us - origin).max(0));
        let bytes = self.muxer.take();
        lock(&self.shared.bytes).extend_from_slice(&bytes);
    }

    fn run(mut self, inputs: Receiver<Input>) {
        for input in inputs {
            match input {
                Input::Video(image, timestamp) => {
                    self.clock.pending_video.fetch_sub(1, Ordering::AcqRel);
                    if !self.failed {
                        self.video(image, timestamp);
                    }
                }
                Input::Audio(samples, channels, rate, timestamp) => {
                    if !self.failed {
                        self.audio(samples, channels, rate, timestamp);
                    }
                }
                Input::Flush(done) => {
                    self.muxer.disable_seeking();
                    let bytes = self.muxer.take();
                    lock(&self.shared.bytes).extend_from_slice(&bytes);
                    let _ = done.send(());
                    continue;
                }
                Input::Stop(end_us, done) => {
                    if !self.failed {
                        self.finish(end_us);
                    }
                    let _ = done.send(());
                    return;
                }
            }
            self.publish();
        }
    }
}

pub fn create(config_json: &str, events: Events) -> Result<u32, String> {
    let config: Config = serde_json::from_str(config_json).map_err(|error| error.to_string())?;
    let table = table()?;
    let has_video = config.video.is_some();
    let has_audio = config.audio.is_some();
    let seekable = config.slice_ms.is_none();
    let muxer = match config.container {
        Container::Mp4 => Muxer::Mp4(mp4::Mp4::new(
            has_video,
            has_audio,
            config.slice_ms.map(|ms| (ms * 1000.0) as i64),
        )),
        Container::Webm => Muxer::Webm(webm::Webm::new("webm", has_video, has_audio, seekable)),
        Container::Matroska => {
            Muxer::Webm(webm::Webm::new("matroska", has_video, has_audio, seekable))
        }
    };
    let shared = Arc::new(Shared {
        bytes: Mutex::new(Vec::new()),
        error: Mutex::new(None),
        level: AtomicU32::new(0),
        events,
    });
    let clock = Arc::new(Clock {
        origin: Instant::now(),
        paused: AtomicBool::new(false),
        pause: Mutex::new((None, 0)),
        pending_video: AtomicUsize::new(0),
    });
    let (sender, receiver) = channel();
    let worker = Worker {
        config,
        shared: Arc::clone(&shared),
        clock: Arc::clone(&clock),
        muxer,
        video: None,
        audio: None,
        resampler: audio::Buffer::default(),
        frames: 0,
        last_key_frame: 0,
        last_key_us: 0,
        first_us: None,
        held: Vec::new(),
        shift_us: None,
        queued_video: VecDeque::new(),
        queued_audio: VecDeque::new(),
        failed: false,
        announced: false,
    };
    let thread = std::thread::Builder::new()
        .name("nativium-recorder".into())
        .spawn(move || worker.run(receiver))
        .map_err(|error| error.to_string())?;
    let mut sinks = Vec::new();
    for (track, is_video) in [
        (config.video.map(|video| video.track), true),
        (config.audio.map(|audio| audio.track), false),
    ] {
        let Some(track) = track else {
            continue;
        };
        let state = Box::into_raw(Box::new(SinkState {
            clock: Arc::clone(&clock),
            sender: Mutex::new(sender.clone()),
        }));
        let sink = SnTrackSink {
            context: state.cast(),
            video: if is_video { Some(on_video) } else { None },
            audio: if is_video { None } else { Some(on_audio) },
            event: None,
            release: Some(on_release),
        };
        let id = unsafe { (table.track_add_sink)(track, sink) };
        if id == 0 {
            on_release(state.cast());
        } else {
            sinks.push((track, id));
        }
    }
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    recorders().insert(
        id,
        Recorder {
            clock,
            shared,
            sender,
            thread: Some(thread),
            sinks,
            table,
        },
    );
    Ok(id)
}

fn with<T>(id: u32, body: impl FnOnce(&mut Recorder) -> T) -> Option<T> {
    recorders().get_mut(&id).map(body)
}

pub fn pause(id: u32) {
    with(id, |recorder| {
        let mut pause = lock(&recorder.clock.pause);
        if pause.0.is_none() {
            pause.0 = Some(Instant::now());
            recorder.clock.paused.store(true, Ordering::Release);
        }
    });
}

pub fn resume(id: u32) {
    with(id, |recorder| {
        let mut pause = lock(&recorder.clock.pause);
        if let Some(started) = pause.0.take() {
            pause.1 += started.elapsed().as_micros() as u64;
            recorder.clock.paused.store(false, Ordering::Release);
        }
    });
}

fn detach(recorder: &mut Recorder) {
    for (track, sink) in recorder.sinks.drain(..) {
        unsafe { (recorder.table.track_remove_sink)(track, sink) };
    }
}

pub fn flush(id: u32) {
    let waiting = with(id, |recorder| {
        let (done, wait) = channel();
        recorder.sender.send(Input::Flush(done)).ok().map(|()| wait)
    })
    .flatten();
    if let Some(wait) = waiting {
        let _ = wait.recv();
    }
}

pub fn stop(id: u32) {
    let thread = with(id, |recorder| {
        detach(recorder);
        let end = recorder.clock.now_us().unwrap_or_else(|| {
            let pause = lock(&recorder.clock.pause);
            let paused_at = pause.0.map_or(0, |at| {
                at.duration_since(recorder.clock.origin).as_micros() as i64
            });
            paused_at - pause.1 as i64
        });
        let (done, wait) = channel();
        let _ = recorder.sender.send(Input::Stop(end, done));
        (wait, recorder.thread.take())
    });
    if let Some((wait, thread)) = thread {
        let _ = wait.recv();
        if let Some(thread) = thread {
            let _ = thread.join();
        }
    }
}

pub fn take(id: u32) -> Vec<u8> {
    with(id, |recorder| {
        std::mem::take(&mut *lock(&recorder.shared.bytes))
    })
    .unwrap_or_default()
}

pub fn level(id: u32) -> u32 {
    with(id, |recorder| recorder.shared.level.load(Ordering::Acquire)).unwrap_or(0)
}

pub fn error(id: u32) -> String {
    with(id, |recorder| lock(&recorder.shared.error).clone())
        .flatten()
        .unwrap_or_default()
}

pub fn release(id: u32) {
    let removed = recorders().remove(&id);
    if let Some(mut recorder) = removed {
        detach(&mut recorder);
        let (done, _) = channel();
        let _ = recorder.sender.send(Input::Stop(0, done));
        if let Some(thread) = recorder.thread.take() {
            let _ = thread.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(config: &str, seconds: f64) -> Vec<u8> {
        record_from(config, seconds, 0)
    }

    fn record_from(config: &str, seconds: f64, video_start_us: i64) -> Vec<u8> {
        let config: Config = serde_json::from_str(config).expect("config parses");
        let shared = Arc::new(Shared {
            bytes: Mutex::new(Vec::new()),
            error: Mutex::new(None),
            level: AtomicU32::new(0),
            events: Arc::new(|_, _| {}),
        });
        let clock = Arc::new(Clock {
            origin: Instant::now(),
            paused: AtomicBool::new(false),
            pause: Mutex::new((None, 0)),
            pending_video: AtomicUsize::new(0),
        });
        let muxer = match config.container {
            Container::Mp4 => Muxer::Mp4(mp4::Mp4::new(
                config.video.is_some(),
                config.audio.is_some(),
                config.slice_ms.map(|ms| (ms * 1000.0) as i64),
            )),
            _ => Muxer::Webm(webm::Webm::new(
                "webm",
                config.video.is_some(),
                config.audio.is_some(),
                config.slice_ms.is_none(),
            )),
        };
        let worker = Worker {
            config,
            shared: Arc::clone(&shared),
            clock: Arc::clone(&clock),
            muxer,
            video: None,
            audio: None,
            resampler: audio::Buffer::default(),
            frames: 0,
            last_key_frame: 0,
            last_key_us: 0,
            first_us: None,
            held: Vec::new(),
            shift_us: None,
            queued_video: VecDeque::new(),
            queued_audio: VecDeque::new(),
            failed: false,
            announced: false,
        };
        let (sender, receiver) = channel();
        let thread = std::thread::spawn(move || worker.run(receiver));
        let end = (seconds * 1_000_000.0) as i64;
        let mut video_at = video_start_us;
        let mut audio_at = 0;
        let mut frame = 0u32;
        while video_at < end || audio_at < end {
            if config.video.is_some() && video_at <= audio_at {
                let mut image = I420::black(320, 240);
                for (index, value) in image.y.iter_mut().enumerate() {
                    *value = ((index as u32 % 320 + frame * 4) % 220 + 16) as u8;
                }
                clock.pending_video.fetch_add(1, Ordering::AcqRel);
                sender.send(Input::Video(image, video_at)).expect("sends");
                frame += 1;
                video_at += 33_333;
            } else if config.audio.is_some() {
                let samples: Vec<i16> = (0..480)
                    .map(|index| {
                        ((f64::from(index) / 48.0 * std::f64::consts::TAU).sin() * 8000.0) as i16
                    })
                    .collect();
                sender
                    .send(Input::Audio(samples, 1, 48_000, audio_at))
                    .expect("sends");
                audio_at += 10_000;
            } else {
                audio_at = end;
            }
            if config.video.is_none() {
                video_at = end;
            }
        }
        let (done, wait) = channel();
        sender.send(Input::Stop(end, done)).expect("sends");
        wait.recv().expect("stops");
        thread.join().expect("joins");
        assert!(lock(&shared.error).is_none(), "{:?}", lock(&shared.error));
        std::mem::take(&mut *lock(&shared.bytes))
    }

    fn element(bytes: &[u8], at: usize, is_id: bool) -> (u64, usize) {
        let length = bytes[at].leading_zeros() as usize + 1;
        let mut value = if is_id {
            u64::from(bytes[at])
        } else {
            u64::from(bytes[at] & (0xFF >> length))
        };
        for byte in &bytes[at + 1..at + length] {
            value = (value << 8) | u64::from(*byte);
        }
        (value, length)
    }

    fn block_times(bytes: &[u8]) -> Vec<(u64, i64)> {
        let mut times = Vec::new();
        let mut cluster = 0;
        let mut at = 0;
        while at < bytes.len() {
            let (id, id_length) = element(bytes, at, true);
            let (size, size_length) = element(bytes, at + id_length, false);
            let body = at + id_length + size_length;
            match id {
                0x1853_8067 | 0x1F43_B675 => {
                    at = body;
                    continue;
                }
                0xE7 => {
                    cluster = 0;
                    for byte in &bytes[body..body + size as usize] {
                        cluster = (cluster << 8) | i64::from(*byte);
                    }
                }
                0xA3 => {
                    let (track, track_length) = element(bytes, body, false);
                    let start = body + track_length;
                    let relative = i16::from_be_bytes([bytes[start], bytes[start + 1]]);
                    times.push((track, cluster + i64::from(relative)));
                }
                _ => {}
            }
            at = body + size as usize;
        }
        times
    }

    #[cfg(all(has_vpx, has_opus))]
    #[test]
    fn interleaves_webm_blocks_in_time_order_as_chromium_does() {
        for video_start_us in [0, 3_000, 150_000] {
            let bytes = record_from(
                r#"{"container":"webm","video":{"track":1,"codec":"vp8","bitrate":1000000},"audio":{"track":2,"codec":"opus","bitrate":128000},"sliceMs":null}"#,
                4.0,
                video_start_us,
            );
            let times = block_times(&bytes);
            assert!(times.iter().any(|(track, _)| *track == 1));
            assert!(times.iter().any(|(track, _)| *track == 2));
            assert_eq!(times.first().map(|(_, time)| *time), Some(0));
            for pair in times.windows(2) {
                assert!(pair[0].1 <= pair[1].1, "{video_start_us}: {pair:?}");
            }
        }
    }

    fn save(name: &str, bytes: &[u8]) {
        if let Some(directory) = std::env::var_os("NATIVIUM_RECORDER_OUT") {
            std::fs::write(std::path::Path::new(&directory).join(name), bytes).expect("writes");
        }
    }

    #[test]
    fn records_pcm_into_webm() {
        let bytes = record(
            r#"{"container":"webm","audio":{"track":1,"codec":"pcm","bitrate":128000}}"#,
            1.0,
        );
        assert_eq!(&bytes[..4], &[0x1A, 0x45, 0xDF, 0xA3]);
        save("pcm.webm", &bytes);
    }

    #[cfg(all(has_vpx, has_opus))]
    #[test]
    fn records_vp8_and_opus_into_webm() {
        for (name, slice) in [("vp8-opus.webm", "null"), ("vp8-opus-live.webm", "100")] {
            let bytes = record(
                &format!(
                    r#"{{"container":"webm","video":{{"track":1,"codec":"vp8","bitrate":1000000}},"audio":{{"track":2,"codec":"opus","bitrate":128000}},"sliceMs":{slice}}}"#
                ),
                2.0,
            );
            assert!(bytes.len() > 10_000);
            save(name, &bytes);
        }
    }

    #[cfg(all(has_vpx, has_opus))]
    #[test]
    fn records_vp9_and_opus_into_mp4() {
        for (name, slice) in [("vp9-opus.mp4", "null"), ("vp9-opus-live.mp4", "100")] {
            let bytes = record(
                &format!(
                    r#"{{"container":"mp4","video":{{"track":1,"codec":"vp9","bitrate":1000000}},"audio":{{"track":2,"codec":"opus","bitrate":128000}},"sliceMs":{slice}}}"#
                ),
                2.0,
            );
            assert_eq!(&bytes[4..8], b"ftyp");
            save(name, &bytes);
        }
    }

    #[cfg(has_aom)]
    #[test]
    fn records_av1_into_webm_and_mp4() {
        let bytes = record(
            r#"{"container":"webm","video":{"track":1,"codec":"av1","bitrate":1000000},"audio":{"track":2,"codec":"pcm","bitrate":128000}}"#,
            1.0,
        );
        save("av1.webm", &bytes);
        let bytes = record(
            r#"{"container":"mp4","video":{"track":1,"codec":"av1","bitrate":1000000}}"#,
            1.0,
        );
        save("av1.mp4", &bytes);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn records_h264_and_aac_into_mp4() {
        let bytes = record(
            r#"{"container":"mp4","video":{"track":1,"codec":"h264","bitrate":1000000},"audio":{"track":2,"codec":"aac","bitrate":128000}}"#,
            2.0,
        );
        assert_eq!(&bytes[4..8], b"ftyp");
        save("h264-aac.mp4", &bytes);
        let bytes = record(
            r#"{"container":"matroska","video":{"track":1,"codec":"h264","bitrate":1000000}}"#,
            1.0,
        );
        save("h264.mkv", &bytes);
    }
}
