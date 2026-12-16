use core::ffi::c_void;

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
pub struct SnTrackSink {
    pub context: *mut c_void,
    pub video: Option<extern "C" fn(*mut c_void, *const SnVideoFrame)>,
    pub audio: Option<extern "C" fn(*mut c_void, *const SnAudioFrame)>,
    pub event: Option<extern "C" fn(*mut c_void, u32)>,
    pub release: Option<extern "C" fn(*mut c_void)>,
}

#[repr(C)]
pub struct SnMediaTracks {
    pub version: u32,
    pub source_create: *const c_void,
    pub source_push_video: *const c_void,
    pub source_push_audio: *const c_void,
    pub source_set_muted: *const c_void,
    pub source_set_settings: *const c_void,
    pub source_end: *const c_void,
    pub track_create: *const c_void,
    pub track_clone: *const c_void,
    pub track_stop: *const c_void,
    pub track_release: *const c_void,
    pub track_set_enabled: *const c_void,
    pub track_state: *const c_void,
    pub track_kind: *const c_void,
    pub track_settings: *const c_void,
    pub track_add_sink: unsafe extern "C" fn(u32, SnTrackSink) -> u32,
    pub track_remove_sink: unsafe extern "C" fn(u32, u32),
}

unsafe impl Sync for SnMediaTracks {}
