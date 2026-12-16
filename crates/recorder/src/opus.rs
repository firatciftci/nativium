use core::ffi::c_void;

use crate::audio::{Settings, opus_head};
use crate::{AudioCodec, AudioEncoder, AudioFormat, Packet};

unsafe extern "C" {
    fn sn_opus_create(rate: i32, channels: i32, bitrate: i32, constant: i32) -> *mut c_void;
    fn sn_opus_encode(
        handle: *mut c_void,
        samples: *const f32,
        frames: i32,
        out: *mut u8,
        capacity: i32,
    ) -> i32;
    fn sn_opus_destroy(handle: *mut c_void);
}

const RATE: u32 = 48_000;
const FRAME: usize = 2_880;

pub struct Opus {
    handle: *mut c_void,
    channels: u32,
    input_rate: u32,
    bitrate: u32,
}

unsafe impl Send for Opus {}

impl Opus {
    pub fn new(settings: &Settings) -> Result<Self, String> {
        let handle = unsafe {
            sn_opus_create(
                RATE as i32,
                settings.channels as i32,
                settings.bitrate as i32,
                i32::from(settings.constant),
            )
        };
        if handle.is_null() {
            return Err("EncoderInitializationError".into());
        }
        Ok(Self {
            handle,
            channels: settings.channels,
            input_rate: settings.rate,
            bitrate: settings.bitrate,
        })
    }
}

impl AudioEncoder for Opus {
    fn frame_size(&self) -> usize {
        FRAME
    }

    fn encode(&mut self, samples: &[f32], timestamp_us: i64) -> Result<Vec<Packet>, String> {
        let mut out = vec![0u8; 4000];
        let length = unsafe {
            sn_opus_encode(
                self.handle,
                samples.as_ptr(),
                (samples.len() / self.channels as usize) as i32,
                out.as_mut_ptr(),
                out.len() as i32,
            )
        };
        if length < 0 {
            return Err("EncoderFailedEncode".into());
        }
        out.truncate(length as usize);
        Ok(vec![Packet {
            data: out,
            timestamp_us,
            key: true,
        }])
    }

    fn flush(&mut self) -> Result<Vec<Packet>, String> {
        Ok(Vec::new())
    }

    fn format(&self) -> AudioFormat {
        AudioFormat {
            codec: AudioCodec::Opus,
            sample_rate: RATE,
            channels: self.channels,
            input_rate: self.input_rate,
            bitrate: self.bitrate,
            private: opus_head(self.channels, self.input_rate),
        }
    }
}

impl Drop for Opus {
    fn drop(&mut self) {
        unsafe { sn_opus_destroy(self.handle) };
    }
}
