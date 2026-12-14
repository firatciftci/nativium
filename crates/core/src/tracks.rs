use rustc_hash::FxHashMap as HashMap;
use std::ffi::c_void;
use std::sync::{Mutex, MutexGuard, OnceLock, RwLock};

static DELIVERY: RwLock<()> = RwLock::new(());

pub const KIND_AUDIO: u32 = 0;
pub const KIND_VIDEO: u32 = 1;

pub const FORMAT_I420: u32 = 0;
pub const FORMAT_NV12: u32 = 1;
pub const FORMAT_BGRA: u32 = 2;
pub const FORMAT_NATIVE: u32 = 3;
pub const FORMAT_BLACK: u32 = 4;

pub const STATE_ENDED: u32 = 1;
pub const STATE_MUTED: u32 = 2;
pub const STATE_ENABLED: u32 = 4;

pub const EVENT_ENDED: u32 = 0;
pub const EVENT_MUTE: u32 = 1;
pub const EVENT_UNMUTE: u32 = 2;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct SnVideoFrame {
    pub format: u32,
    pub width: u32,
    pub height: u32,
    pub rotation: u32,
    pub timestamp_us: i64,
    pub planes: [*const u8; 3],
    pub strides: [i32; 3],
    pub handle: *mut c_void,
}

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
    pub video: Option<extern "C" fn(*mut c_void, *const SnVideoFrame)>,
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
    pub source_create: extern "C" fn(u32, SnTrackSource) -> u32,
    pub source_push_video: unsafe extern "C" fn(u32, *const SnVideoFrame),
    pub source_push_audio: unsafe extern "C" fn(u32, *const SnAudioFrame),
    pub source_set_muted: extern "C" fn(u32, bool),
    pub source_set_settings: extern "C" fn(u32, SnTrackSettings),
    pub source_end: extern "C" fn(u32),
    pub track_create: extern "C" fn(u32) -> u32,
    pub track_clone: extern "C" fn(u32) -> u32,
    pub track_stop: extern "C" fn(u32),
    pub track_release: extern "C" fn(u32),
    pub track_set_enabled: extern "C" fn(u32, bool),
    pub track_state: extern "C" fn(u32) -> u32,
    pub track_kind: extern "C" fn(u32) -> u32,
    pub track_settings: extern "C" fn(u32) -> SnTrackSettings,
    pub track_add_sink: extern "C" fn(u32, SnTrackSink) -> u32,
    pub track_remove_sink: extern "C" fn(u32, u32),
}

unsafe impl Send for SnTrackSource {}
unsafe impl Send for SnTrackSink {}

struct Source {
    kind: u32,
    control: SnTrackSource,
    muted: bool,
    ended: bool,
    settings: SnTrackSettings,
    tracks: Vec<u32>,
    version: u64,
}

struct Track {
    source: u32,
    enabled: bool,
    ended: bool,
    sinks: Vec<(u32, SnTrackSink)>,
}

#[derive(Default)]
struct Registry {
    sources: HashMap<u32, Source>,
    tracks: HashMap<u32, Track>,
    next: u32,
    silence: Vec<i16>,
}

const NO_SETTINGS: SnTrackSettings = SnTrackSettings {
    width: 0,
    height: 0,
    frame_rate: 0.0,
    sample_rate: 0,
    channel_count: 0,
};

fn registry() -> MutexGuard<'static, Registry> {
    static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();
    REGISTRY
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Registry {
    fn id(&mut self) -> u32 {
        self.next += 1;
        self.next
    }

    fn sinks(&self, source: u32) -> Vec<(bool, SnTrackSink)> {
        let Some(source) = self.sources.get(&source) else {
            return Vec::new();
        };
        let mut found = Vec::new();
        for id in &source.tracks {
            if let Some(track) = self.tracks.get(id).filter(|track| !track.ended) {
                for (_, sink) in &track.sinks {
                    found.push((track.enabled, *sink));
                }
            }
        }
        found
    }

    fn detach(&mut self, track: u32) -> Option<SnTrackSource> {
        let source_id = self.tracks.get(&track)?.source;
        let source = self.sources.get_mut(&source_id)?;
        source.tracks.retain(|id| *id != track);
        let is_live = source
            .tracks
            .iter()
            .any(|id| self.tracks.get(id).is_some_and(|track| !track.ended));
        if is_live || source.ended {
            return None;
        }
        Some(source.control)
    }
}

fn event_sinks(source: u32, event: u32) {
    let sinks = {
        let registry = registry();
        registry.sinks(source)
    };
    for (_, sink) in sinks {
        if let Some(notify) = sink.event {
            notify(sink.context, event);
        }
    }
}

pub extern "C" fn sn_source_create(kind: u32, control: SnTrackSource) -> u32 {
    let mut registry = registry();
    let id = registry.id();
    registry.sources.insert(
        id,
        Source {
            kind,
            control,
            muted: false,
            ended: false,
            settings: NO_SETTINGS,
            tracks: Vec::new(),
            version: 0,
        },
    );
    id
}

/// # Safety
/// `frame` must point to a valid frame whose planes stay readable for the call.
pub unsafe extern "C" fn sn_source_push_video(source: u32, frame: *const SnVideoFrame) {
    let frame = unsafe { *frame };
    let black = SnVideoFrame {
        format: FORMAT_BLACK,
        planes: [std::ptr::null(); 3],
        strides: [0; 3],
        handle: std::ptr::null_mut(),
        ..frame
    };
    let sinks = registry().sinks(source);
    let _delivering = DELIVERY.read();
    for (enabled, sink) in sinks {
        if let Some(video) = sink.video {
            video(sink.context, if enabled { &frame } else { &black });
        }
    }
}

/// # Safety
/// `frame` must point to a valid frame whose samples stay readable for the call.
pub unsafe extern "C" fn sn_source_push_audio(source: u32, frame: *const SnAudioFrame) {
    let frame = unsafe { *frame };
    let (sinks, silence) = {
        let mut registry = registry();
        let count = (frame.frames * frame.channels) as usize;
        if registry.silence.len() < count {
            registry.silence.resize(count, 0);
        }
        (registry.sinks(source), registry.silence.as_ptr())
    };
    let quiet = SnAudioFrame {
        samples: silence,
        ..frame
    };
    let _delivering = DELIVERY.read();
    for (enabled, sink) in sinks {
        if let Some(audio) = sink.audio {
            audio(sink.context, if enabled { &frame } else { &quiet });
        }
    }
}

pub extern "C" fn sn_source_set_muted(source: u32, muted: bool) {
    {
        let mut registry = registry();
        let Some(found) = registry.sources.get_mut(&source) else {
            return;
        };
        if found.muted == muted || found.ended {
            return;
        }
        found.muted = muted;
    }
    event_sinks(source, if muted { EVENT_MUTE } else { EVENT_UNMUTE });
}

pub extern "C" fn sn_source_set_settings(source: u32, settings: SnTrackSettings) {
    if let Some(found) = registry().sources.get_mut(&source) {
        found.settings = settings;
    }
}

pub extern "C" fn sn_source_end(source: u32) {
    let sinks = {
        let mut registry = registry();
        let sinks = registry.sinks(source);
        let Some(found) = registry.sources.get_mut(&source) else {
            return;
        };
        if found.ended {
            return;
        }
        found.ended = true;
        let tracks = found.tracks.clone();
        for id in tracks {
            if let Some(track) = registry.tracks.get_mut(&id) {
                track.ended = true;
            }
        }
        sinks
    };
    for (_, sink) in sinks {
        if let Some(notify) = sink.event {
            notify(sink.context, EVENT_ENDED);
        }
    }
}

pub extern "C" fn sn_track_create(source: u32) -> u32 {
    let mut registry = registry();
    let id = registry.id();
    let Some(found) = registry.sources.get_mut(&source) else {
        return 0;
    };
    found.tracks.push(id);
    let ended = found.ended;
    registry.tracks.insert(
        id,
        Track {
            source,
            enabled: true,
            ended,
            sinks: Vec::new(),
        },
    );
    id
}

pub extern "C" fn sn_track_clone(track: u32) -> u32 {
    let (source, enabled, ended) = {
        let registry = registry();
        let Some(found) = registry.tracks.get(&track) else {
            return 0;
        };
        (found.source, found.enabled, found.ended)
    };
    let id = sn_track_create(source);
    if let Some(clone) = registry().tracks.get_mut(&id) {
        clone.enabled = enabled;
        clone.ended = ended;
    }
    id
}

fn stop_source(control: Option<SnTrackSource>) {
    if let Some(control) = control
        && let Some(stop) = control.stop
    {
        stop(control.context);
    }
}

pub extern "C" fn sn_track_stop(track: u32) {
    let control = {
        let mut registry = registry();
        let Some(found) = registry.tracks.get_mut(&track) else {
            return;
        };
        if found.ended {
            return;
        }
        found.ended = true;
        let source = found.source;
        let control = registry.detach(track);
        if let Some(found) = registry.sources.get_mut(&source)
            && control.is_some()
        {
            found.ended = true;
        }
        control
    };
    stop_source(control);
}

pub extern "C" fn sn_track_release(track: u32) {
    let (control, sinks, released) = {
        let mut registry = registry();
        let control = registry.detach(track);
        let Some(found) = registry.tracks.remove(&track) else {
            return;
        };
        if let Some(source) = registry.sources.get_mut(&found.source)
            && control.is_some()
        {
            source.ended = true;
        }
        let released = registry
            .sources
            .get(&found.source)
            .filter(|source| source.tracks.is_empty())
            .map(|source| source.control);
        if released.is_some() {
            registry.sources.remove(&found.source);
        }
        (control, found.sinks, released)
    };
    stop_source(control);
    {
        let _releasing = DELIVERY.write();
        for (_, sink) in sinks {
            if let Some(release) = sink.release {
                release(sink.context);
            }
        }
    }
    if let Some(control) = released
        && let Some(release) = control.release
    {
        release(control.context);
    }
}

pub extern "C" fn sn_track_set_enabled(track: u32, enabled: bool) {
    if let Some(found) = registry().tracks.get_mut(&track) {
        found.enabled = enabled;
    }
}

pub extern "C" fn sn_track_state(track: u32) -> u32 {
    let registry = registry();
    let Some(found) = registry.tracks.get(&track) else {
        return STATE_ENDED;
    };
    let muted = registry
        .sources
        .get(&found.source)
        .is_some_and(|source| source.muted);
    let mut state = 0;
    if found.ended {
        state |= STATE_ENDED;
    }
    if muted {
        state |= STATE_MUTED;
    }
    if found.enabled {
        state |= STATE_ENABLED;
    }
    state
}

pub extern "C" fn sn_track_kind(track: u32) -> u32 {
    let registry = registry();
    registry
        .tracks
        .get(&track)
        .and_then(|found| registry.sources.get(&found.source))
        .map_or(KIND_AUDIO, |source| source.kind)
}

pub extern "C" fn sn_track_settings(track: u32) -> SnTrackSettings {
    let registry = registry();
    registry
        .tracks
        .get(&track)
        .and_then(|found| registry.sources.get(&found.source))
        .map_or(NO_SETTINGS, |source| source.settings)
}

pub extern "C" fn sn_track_add_sink(track: u32, sink: SnTrackSink) -> u32 {
    let mut registry = registry();
    let id = registry.id();
    match registry.tracks.get_mut(&track) {
        Some(found) => {
            found.sinks.push((id, sink));
            id
        }
        None => 0,
    }
}

pub extern "C" fn sn_track_remove_sink(track: u32, sink: u32) {
    let removed = {
        let mut registry = registry();
        let Some(found) = registry.tracks.get_mut(&track) else {
            return;
        };
        let removed: Vec<SnTrackSink> = found
            .sinks
            .iter()
            .filter(|(id, _)| *id == sink)
            .map(|(_, sink)| *sink)
            .collect();
        found.sinks.retain(|(id, _)| *id != sink);
        removed
    };
    let _releasing = DELIVERY.write();
    for sink in removed {
        if let Some(release) = sink.release {
            release(sink.context);
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_canvas_capture(frame_rate: f64) -> u32 {
    let source = sn_source_create(
        KIND_VIDEO,
        SnTrackSource {
            context: std::ptr::null_mut(),
            stop: None,
            release: None,
        },
    );
    if let Some(found) = registry().sources.get_mut(&source) {
        found.settings.frame_rate = frame_rate;
    }
    source
}

#[unsafe(no_mangle)]
pub extern "C" fn sn_canvas_capture_push(source: u32, canvas: u32, timestamp_us: i64) -> bool {
    let Some(info) = crate::canvas::info(canvas).filter(|info| info.width > 0 && info.height > 0)
    else {
        return false;
    };
    {
        let mut registry = registry();
        let Some(found) = registry.sources.get_mut(&source) else {
            return false;
        };
        if found.ended || found.version == info.version {
            return false;
        }
        found.version = info.version;
        found.settings.width = info.width;
        found.settings.height = info.height;
    }
    let mut pixels = vec![0u8; info.width as usize * info.height as usize * 4];
    if crate::canvas::read(canvas, &mut pixels).is_none() {
        return false;
    }
    for pixel in pixels.as_chunks_mut::<4>().0 {
        pixel.swap(0, 2);
    }
    let frame = SnVideoFrame {
        format: FORMAT_BGRA,
        width: info.width,
        height: info.height,
        rotation: 0,
        timestamp_us,
        planes: [pixels.as_ptr(), std::ptr::null(), std::ptr::null()],
        strides: [info.width as i32 * 4, 0, 0],
        handle: std::ptr::null_mut(),
    };
    unsafe { sn_source_push_video(source, &frame) };
    true
}

pub static TRACKS: SnMediaTracks = SnMediaTracks {
    version: 1,
    source_create: sn_source_create,
    source_push_video: sn_source_push_video,
    source_push_audio: sn_source_push_audio,
    source_set_muted: sn_source_set_muted,
    source_set_settings: sn_source_set_settings,
    source_end: sn_source_end,
    track_create: sn_track_create,
    track_clone: sn_track_clone,
    track_stop: sn_track_stop,
    track_release: sn_track_release,
    track_set_enabled: sn_track_set_enabled,
    track_state: sn_track_state,
    track_kind: sn_track_kind,
    track_settings: sn_track_settings,
    track_add_sink: sn_track_add_sink,
    track_remove_sink: sn_track_remove_sink,
};

#[unsafe(no_mangle)]
pub extern "C" fn sn_media_tracks() -> *const SnMediaTracks {
    &TRACKS
}
