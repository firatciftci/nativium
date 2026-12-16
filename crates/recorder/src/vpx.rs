use core::ffi::c_void;

use crate::frame::Settings;
use crate::{I420, Packet, VideoCodec, VideoEncoder, VideoFormat};

type OnPacket = extern "C" fn(*mut c_void, *const u8, usize, i64, i32);

unsafe extern "C" {
    fn sn_vpx_create(vp9: i32, width: u32, height: u32, bitrate: u32, threads: u32) -> *mut c_void;
    #[allow(clippy::too_many_arguments)]
    fn sn_vpx_encode(
        handle: *mut c_void,
        y: *const u8,
        u: *const u8,
        v: *const u8,
        width: u32,
        height: u32,
        pts: i64,
        duration: i64,
        key: i32,
        packet: OnPacket,
        context: *mut c_void,
    ) -> i32;
    fn sn_vpx_flush(handle: *mut c_void, packet: OnPacket, context: *mut c_void) -> i32;
    fn sn_vpx_destroy(handle: *mut c_void);
}

extern "C" fn collect(context: *mut c_void, data: *const u8, length: usize, pts: i64, key: i32) {
    let packets = unsafe { &mut *(context as *mut Vec<Packet>) };
    packets.push(Packet {
        data: unsafe { std::slice::from_raw_parts(data, length) }.to_vec(),
        timestamp_us: pts,
        key: key != 0,
    });
}

pub struct Vpx {
    handle: *mut c_void,
    codec: VideoCodec,
    width: u32,
    height: u32,
    last_us: i64,
}

unsafe impl Send for Vpx {}

impl Vpx {
    pub fn new(codec: VideoCodec, settings: &Settings) -> Result<Self, String> {
        let threads =
            std::thread::available_parallelism().map_or(1, |count| count.get().clamp(1, 4)) as u32;
        let handle = unsafe {
            sn_vpx_create(
                i32::from(codec == VideoCodec::Vp9),
                settings.width,
                settings.height,
                settings.bitrate,
                threads,
            )
        };
        if handle.is_null() {
            return Err("EncoderInitializationError".into());
        }
        Ok(Self {
            handle,
            codec,
            width: settings.width,
            height: settings.height,
            last_us: 0,
        })
    }
}

impl VideoEncoder for Vpx {
    fn encode(
        &mut self,
        frame: &I420,
        timestamp_us: i64,
        key: bool,
    ) -> Result<Vec<Packet>, String> {
        let mut packets = Vec::new();
        let duration = (timestamp_us - self.last_us).max(1);
        self.last_us = timestamp_us;
        let result = unsafe {
            sn_vpx_encode(
                self.handle,
                frame.y.as_ptr(),
                frame.u.as_ptr(),
                frame.v.as_ptr(),
                frame.width,
                frame.height,
                timestamp_us,
                duration,
                i32::from(key),
                collect,
                (&raw mut packets).cast(),
            )
        };
        if result != 0 {
            return Err("EncoderFailedEncode".into());
        }
        Ok(packets)
    }

    fn flush(&mut self) -> Result<Vec<Packet>, String> {
        let mut packets = Vec::new();
        unsafe { sn_vpx_flush(self.handle, collect, (&raw mut packets).cast()) };
        Ok(packets)
    }

    fn format(&self) -> VideoFormat {
        VideoFormat {
            codec: self.codec,
            width: self.width,
            height: self.height,
            private: Vec::new(),
            in_band: false,
        }
    }
}

impl Drop for Vpx {
    fn drop(&mut self) {
        unsafe { sn_vpx_destroy(self.handle) };
    }
}
