use std::collections::VecDeque;
use std::ffi::c_void;
use std::sync::{Arc, Mutex, OnceLock};

use web_audio_api::worklet::{AudioParamValues, AudioWorkletGlobalScope, AudioWorkletProcessor};

const KIND_AUDIO: u32 = 0;
const LIMIT_SECONDS: f32 = 0.5;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnAudioFrame {
    pub samples: *const i16,
    pub frames: u32,
    pub channels: u32,
    pub sample_rate: u32,
    pub timestamp_us: i64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnTrackSource {
    pub context: *mut c_void,
    pub stop: Option<extern "C" fn(*mut c_void)>,
    pub release: Option<extern "C" fn(*mut c_void)>,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnTrackSink {
    pub context: *mut c_void,
    pub video: Option<extern "C" fn(*mut c_void, *const c_void)>,
    pub audio: Option<extern "C" fn(*mut c_void, *const SnAudioFrame)>,
    pub event: Option<extern "C" fn(*mut c_void, u32)>,
    pub release: Option<extern "C" fn(*mut c_void)>,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnTrackSettings {
    pub width: u32,
    pub height: u32,
    pub frame_rate: f64,
    pub sample_rate: u32,
    pub channel_count: u32,
}

#[repr(C)]
pub struct SnMediaTracks {
    pub version: u32,
    pub source_create: unsafe extern "C" fn(u32, SnTrackSource) -> u32,
    pub source_push_video: *const c_void,
    pub source_push_audio: unsafe extern "C" fn(u32, *const SnAudioFrame),
    pub source_set_muted: *const c_void,
    pub source_set_settings: unsafe extern "C" fn(u32, SnTrackSettings),
    pub source_end: unsafe extern "C" fn(u32),
    pub track_create: unsafe extern "C" fn(u32) -> u32,
    pub track_clone: *const c_void,
    pub track_stop: *const c_void,
    pub track_release: unsafe extern "C" fn(u32),
    pub track_set_enabled: *const c_void,
    pub track_state: *const c_void,
    pub track_kind: *const c_void,
    pub track_settings: unsafe extern "C" fn(u32) -> SnTrackSettings,
    pub track_add_sink: unsafe extern "C" fn(u32, SnTrackSink) -> u32,
    pub track_remove_sink: unsafe extern "C" fn(u32, u32),
}

struct Table(*const SnMediaTracks);

unsafe impl Send for Table {}
unsafe impl Sync for Table {}

static TRACKS: OnceLock<Table> = OnceLock::new();

pub fn set_tracks(tracks: *const SnMediaTracks) {
    if !tracks.is_null() {
        let _ = TRACKS.set(Table(tracks));
    }
}

fn table() -> Result<&'static SnMediaTracks, String> {
    TRACKS
        .get()
        .map(|table| unsafe { &*table.0 })
        .ok_or_else(|| "media tracks are unavailable".to_owned())
}

struct Resampler {
    position: f64,
    previous: Vec<f32>,
}

pub struct Feed {
    channels: usize,
    rate: f32,
    queues: Mutex<(Vec<VecDeque<f32>>, Resampler)>,
}

impl Feed {
    fn push(&self, frame: &SnAudioFrame) {
        if frame.samples.is_null() || frame.channels == 0 || frame.sample_rate == 0 {
            return;
        }
        let count = (frame.frames * frame.channels) as usize;
        let samples = unsafe { std::slice::from_raw_parts(frame.samples, count) };
        let source = frame.channels as usize;
        let step = f64::from(frame.sample_rate) / f64::from(self.rate);
        let limit = (self.rate * LIMIT_SECONDS) as usize;
        let mut guard = self
            .queues
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let (queues, resampler) = &mut *guard;
        let read = |index: isize, channel: usize, previous: &[f32]| -> f32 {
            let channel = channel.min(source - 1);
            if index < 0 {
                return previous.get(channel).copied().unwrap_or(0.);
            }
            f32::from(samples[index as usize * source + channel]) / 32768.
        };
        let frames = frame.frames as f64;
        while resampler.position < frames - 1. + f64::EPSILON || resampler.position < 0. {
            let base = resampler.position.floor();
            let fraction = (resampler.position - base) as f32;
            let index = base as isize;
            for (channel, queue) in queues.iter_mut().enumerate() {
                let a = read(index, channel, &resampler.previous);
                let b = read(
                    (index + 1).min(frame.frames as isize - 1),
                    channel,
                    &resampler.previous,
                );
                queue.push_back(a + (b - a) * fraction);
                while queue.len() > limit {
                    queue.pop_front();
                }
            }
            resampler.position += step;
        }
        resampler.position -= frames;
        let last = frame.frames as isize - 1;
        resampler.previous = (0..self.channels)
            .map(|channel| read(last, channel, &[]))
            .collect();
    }
}

extern "C" fn deliver(context: *mut c_void, frame: *const SnAudioFrame) {
    if context.is_null() || frame.is_null() {
        return;
    }
    let feed = unsafe { &*context.cast::<Feed>() };
    feed.push(unsafe { &*frame });
}

extern "C" fn drop_feed(context: *mut c_void) {
    if !context.is_null() {
        drop(unsafe { Arc::from_raw(context.cast::<Feed>()) });
    }
}

pub enum Link {
    Sink { track: u32, sink: u32 },
    Source { source: u32, track: u32 },
}

impl Drop for Link {
    fn drop(&mut self) {
        let Ok(table) = table() else { return };
        match *self {
            Link::Sink { track, sink } => unsafe { (table.track_remove_sink)(track, sink) },
            Link::Source { source, track } => unsafe {
                (table.source_end)(source);
                (table.track_release)(track);
            },
        }
    }
}

pub fn track_channels(track: u32) -> Result<usize, String> {
    let table = table()?;
    let settings = unsafe { (table.track_settings)(track) };
    Ok(settings.channel_count.clamp(1, 32) as usize)
}

pub fn listen(track: u32, channels: usize, rate: f32) -> Result<(Arc<Feed>, Link), String> {
    let table = table()?;
    let feed = Arc::new(Feed {
        channels,
        rate,
        queues: Mutex::new((
            vec![VecDeque::new(); channels],
            Resampler {
                position: 0.,
                previous: vec![0.; channels],
            },
        )),
    });
    let context = Arc::into_raw(Arc::clone(&feed)).cast_mut().cast::<c_void>();
    let sink = unsafe {
        (table.track_add_sink)(
            track,
            SnTrackSink {
                context,
                video: None,
                audio: Some(deliver),
                event: None,
                release: Some(drop_feed),
            },
        )
    };
    Ok((feed, Link::Sink { track, sink }))
}

pub fn publish(channels: usize, rate: f32) -> Result<(u32, u32, Link), String> {
    let table = table()?;
    let source = unsafe {
        (table.source_create)(
            KIND_AUDIO,
            SnTrackSource {
                context: std::ptr::null_mut(),
                stop: None,
                release: None,
            },
        )
    };
    unsafe {
        (table.source_set_settings)(
            source,
            SnTrackSettings {
                width: 0,
                height: 0,
                frame_rate: 0.,
                sample_rate: rate as u32,
                channel_count: channels as u32,
            },
        )
    };
    let track = unsafe { (table.track_create)(source) };
    Ok((source, track, Link::Source { source, track }))
}

pub struct TrackSource {
    feed: Arc<Feed>,
}

impl AudioWorkletProcessor for TrackSource {
    type ProcessorOptions = Arc<Feed>;

    fn constructor(feed: Arc<Feed>) -> Self {
        Self { feed }
    }

    fn process<'a, 'b>(
        &mut self,
        _inputs: &'b [&'a [&'a [f32]]],
        outputs: &'b mut [&'a mut [&'a mut [f32]]],
        _params: AudioParamValues<'b>,
        _scope: &'b AudioWorkletGlobalScope,
    ) -> bool {
        let mut guard = self
            .feed
            .queues
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let (queues, _) = &mut *guard;
        let ready = queues.iter().map(VecDeque::len).min().unwrap_or(0);
        let last = queues.len().saturating_sub(1);
        if let Some(output) = outputs.first_mut() {
            for (channel, samples) in output.iter_mut().enumerate() {
                let queue = &mut queues[channel.min(last)];
                for sample in samples.iter_mut() {
                    *sample = if ready >= 128 {
                        queue.pop_front().unwrap_or(0.)
                    } else {
                        0.
                    };
                }
            }
        }
        true
    }
}

pub struct TrackDestination {
    source: u32,
    samples: Vec<i16>,
}

impl AudioWorkletProcessor for TrackDestination {
    type ProcessorOptions = u32;

    fn constructor(source: u32) -> Self {
        Self {
            source,
            samples: Vec::new(),
        }
    }

    fn process<'a, 'b>(
        &mut self,
        inputs: &'b [&'a [&'a [f32]]],
        _outputs: &'b mut [&'a mut [&'a mut [f32]]],
        _params: AudioParamValues<'b>,
        scope: &'b AudioWorkletGlobalScope,
    ) -> bool {
        let Ok(table) = table() else { return true };
        let input = inputs.first().copied().unwrap_or(&[]);
        let channels = input.len().max(1);
        let frames = input.first().map_or(128, |channel| channel.len());
        self.samples.clear();
        for frame in 0..frames {
            for channel in 0..channels {
                let value = input.get(channel).map_or(0., |samples| samples[frame]);
                self.samples.push((value.clamp(-1., 1.) * 32767.) as i16);
            }
        }
        let frame = SnAudioFrame {
            samples: self.samples.as_ptr(),
            frames: frames as u32,
            channels: channels as u32,
            sample_rate: scope.sample_rate as u32,
            timestamp_us: (scope.current_time * 1e6) as i64,
        };
        unsafe { (table.source_push_audio)(self.source, &frame) };
        true
    }
}
