use core::ffi::c_void;

use crate::frame::Settings;
use crate::{I420, Packet, VideoCodec, VideoEncoder, VideoFormat};

type OnPacket = extern "C" fn(*mut c_void, *const u8, usize, i64, i32);

unsafe extern "C" {
    fn sn_aom_create(width: u32, height: u32, bitrate: u32, threads: u32) -> *mut c_void;
    #[allow(clippy::too_many_arguments)]
    fn sn_aom_encode(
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
    fn sn_aom_flush(handle: *mut c_void, packet: OnPacket, context: *mut c_void) -> i32;
    fn sn_aom_header(handle: *mut c_void, out: *mut u8, capacity: usize) -> usize;
    fn sn_aom_destroy(handle: *mut c_void);
}

extern "C" fn collect(context: *mut c_void, data: *const u8, length: usize, pts: i64, key: i32) {
    let packets = unsafe { &mut *(context as *mut Vec<Packet>) };
    packets.push(Packet {
        data: unsafe { std::slice::from_raw_parts(data, length) }.to_vec(),
        timestamp_us: pts,
        key: key != 0,
    });
}

struct Bits<'a> {
    data: &'a [u8],
    position: usize,
}

impl Bits<'_> {
    fn read(&mut self, count: usize) -> u32 {
        let mut value = 0;
        for _ in 0..count {
            let byte = self.data.get(self.position / 8).copied().unwrap_or(0);
            value = (value << 1) | u32::from((byte >> (7 - self.position % 8)) & 1);
            self.position += 1;
        }
        value
    }
}

fn configuration(header: &[u8]) -> Vec<u8> {
    let mut offset = 1;
    if header.first().is_some_and(|byte| byte & 0x04 != 0) {
        offset += 1;
    }
    if header.first().is_some_and(|byte| byte & 0x02 != 0) {
        while header.get(offset).is_some_and(|byte| byte & 0x80 != 0) {
            offset += 1;
        }
        offset += 1;
    }
    let mut bits = Bits {
        data: header.get(offset..).unwrap_or_default(),
        position: 0,
    };
    let profile = bits.read(3) as u8;
    bits.read(1);
    let reduced = bits.read(1) == 1;
    let mut level = 0u8;
    let mut tier = 0u8;
    if reduced {
        level = bits.read(5) as u8;
    } else if bits.read(1) == 0 {
        let has_delay = bits.read(1) == 1;
        let points = bits.read(5) + 1;
        for index in 0..points {
            bits.read(12);
            let point_level = bits.read(5) as u8;
            let point_tier = if point_level > 7 {
                bits.read(1) as u8
            } else {
                0
            };
            if has_delay && bits.read(1) == 1 {
                bits.read(4);
            }
            if index == 0 {
                level = point_level;
                tier = point_tier;
            }
        }
    }
    let mut record = vec![0x81, (profile << 5) | level, (tier << 7) | 0x0C, 0];
    record.extend_from_slice(header);
    record
}

pub struct Aom {
    handle: *mut c_void,
    width: u32,
    height: u32,
    last_us: i64,
    private: Vec<u8>,
}

unsafe impl Send for Aom {}

impl Aom {
    pub fn new(settings: &Settings) -> Result<Self, String> {
        let threads =
            std::thread::available_parallelism().map_or(1, |count| count.get().clamp(1, 4)) as u32;
        let handle =
            unsafe { sn_aom_create(settings.width, settings.height, settings.bitrate, threads) };
        if handle.is_null() {
            return Err("EncoderInitializationError".into());
        }
        let mut header = vec![0u8; 256];
        let length = unsafe { sn_aom_header(handle, header.as_mut_ptr(), header.len()) };
        header.truncate(length.min(header.len()));
        Ok(Self {
            handle,
            width: settings.width,
            height: settings.height,
            last_us: 0,
            private: configuration(&header),
        })
    }
}

impl VideoEncoder for Aom {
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
            sn_aom_encode(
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
        unsafe { sn_aom_flush(self.handle, collect, (&raw mut packets).cast()) };
        Ok(packets)
    }

    fn format(&self) -> VideoFormat {
        VideoFormat {
            codec: VideoCodec::Av1,
            width: self.width,
            height: self.height,
            private: self.private.clone(),
            in_band: false,
        }
    }
}

impl Drop for Aom {
    fn drop(&mut self) {
        unsafe { sn_aom_destroy(self.handle) };
    }
}
