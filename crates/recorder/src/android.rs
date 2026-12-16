use core::ffi::{c_char, c_void};
use std::ffi::CString;

use crate::audio::Settings as AudioSettings;
use crate::frame::Settings;
use crate::{
    AudioCodec, AudioEncoder, AudioFormat, I420, Packet, VideoCodec, VideoEncoder, VideoFormat,
};

#[repr(C)]
struct BufferInfo {
    offset: i32,
    size: i32,
    presentation_us: i64,
    flags: u32,
}

const CONFIGURE_ENCODE: u32 = 1;
const FLAG_KEY: u32 = 1;
const FLAG_CODEC_CONFIG: u32 = 2;
const FLAG_END: u32 = 4;
const TRY_AGAIN: isize = -1;
const NV12: i32 = 21;
const VBR: i32 = 1;
const CBR: i32 = 2;

#[link(name = "mediandk")]
unsafe extern "C" {
    fn AMediaCodec_createEncoderByType(mime: *const c_char) -> *mut c_void;
    fn AMediaCodec_configure(
        codec: *mut c_void,
        format: *const c_void,
        surface: *mut c_void,
        crypto: *mut c_void,
        flags: u32,
    ) -> i32;
    fn AMediaCodec_start(codec: *mut c_void) -> i32;
    fn AMediaCodec_stop(codec: *mut c_void) -> i32;
    fn AMediaCodec_delete(codec: *mut c_void) -> i32;
    fn AMediaCodec_dequeueInputBuffer(codec: *mut c_void, timeout_us: i64) -> isize;
    fn AMediaCodec_getInputBuffer(codec: *mut c_void, index: usize, size: *mut usize) -> *mut u8;
    fn AMediaCodec_queueInputBuffer(
        codec: *mut c_void,
        index: usize,
        offset: i64,
        size: usize,
        time: u64,
        flags: u32,
    ) -> i32;
    fn AMediaCodec_dequeueOutputBuffer(
        codec: *mut c_void,
        info: *mut BufferInfo,
        timeout_us: i64,
    ) -> isize;
    fn AMediaCodec_getOutputBuffer(codec: *mut c_void, index: usize, size: *mut usize) -> *mut u8;
    fn AMediaCodec_releaseOutputBuffer(codec: *mut c_void, index: usize, render: bool) -> i32;
    fn AMediaCodec_getInputFormat(codec: *mut c_void) -> *mut c_void;
    fn AMediaCodec_setParameters(codec: *mut c_void, format: *const c_void) -> i32;
    fn AMediaFormat_new() -> *mut c_void;
    fn AMediaFormat_delete(format: *mut c_void) -> i32;
    fn AMediaFormat_setString(format: *mut c_void, name: *const c_char, value: *const c_char);
    fn AMediaFormat_setInt32(format: *mut c_void, name: *const c_char, value: i32);
    fn AMediaFormat_getInt32(format: *mut c_void, name: *const c_char, out: *mut i32) -> bool;
}

fn key(name: &str) -> CString {
    CString::new(name).unwrap_or_default()
}

struct Format(*mut c_void);

impl Format {
    fn new() -> Self {
        Self(unsafe { AMediaFormat_new() })
    }

    fn string(&self, name: &str, value: &str) -> &Self {
        let value = CString::new(value).unwrap_or_default();
        unsafe { AMediaFormat_setString(self.0, key(name).as_ptr(), value.as_ptr()) };
        self
    }

    fn int(&self, name: &str, value: i32) -> &Self {
        unsafe { AMediaFormat_setInt32(self.0, key(name).as_ptr(), value) };
        self
    }
}

impl Drop for Format {
    fn drop(&mut self) {
        unsafe { AMediaFormat_delete(self.0) };
    }
}

struct Codec(*mut c_void);

unsafe impl Send for Codec {}

impl Codec {
    fn new(mime: &str, format: &Format) -> Result<Self, String> {
        let mime = CString::new(mime).unwrap_or_default();
        let codec = unsafe { AMediaCodec_createEncoderByType(mime.as_ptr()) };
        if codec.is_null() {
            return Err("EncoderInitializationError".into());
        }
        let codec = Self(codec);
        let configured = unsafe {
            AMediaCodec_configure(
                codec.0,
                format.0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                CONFIGURE_ENCODE,
            )
        };
        if configured != 0 || unsafe { AMediaCodec_start(codec.0) } != 0 {
            return Err("EncoderInitializationError".into());
        }
        Ok(codec)
    }

    fn queue(
        &self,
        timestamp_us: i64,
        flags: u32,
        fill: impl FnOnce(&mut [u8]) -> usize,
    ) -> Result<(), String> {
        let index = unsafe { AMediaCodec_dequeueInputBuffer(self.0, 100_000) };
        if index < 0 {
            return Err("EncoderFailedEncode".into());
        }
        let mut capacity = 0;
        let buffer = unsafe { AMediaCodec_getInputBuffer(self.0, index as usize, &mut capacity) };
        if buffer.is_null() {
            return Err("EncoderFailedEncode".into());
        }
        let used = fill(unsafe { std::slice::from_raw_parts_mut(buffer, capacity) });
        let status = unsafe {
            AMediaCodec_queueInputBuffer(
                self.0,
                index as usize,
                0,
                used,
                timestamp_us.max(0) as u64,
                flags,
            )
        };
        if status != 0 {
            return Err("EncoderFailedEncode".into());
        }
        Ok(())
    }

    fn drain(&self, wait_for_end: bool, mut each: impl FnMut(&[u8], &BufferInfo)) {
        loop {
            let mut info = BufferInfo {
                offset: 0,
                size: 0,
                presentation_us: 0,
                flags: 0,
            };
            let index = unsafe {
                AMediaCodec_dequeueOutputBuffer(
                    self.0,
                    &mut info,
                    if wait_for_end { 100_000 } else { 0 },
                )
            };
            if index == TRY_AGAIN {
                if wait_for_end {
                    continue;
                }
                return;
            }
            if index < 0 {
                continue;
            }
            let mut capacity = 0;
            let buffer =
                unsafe { AMediaCodec_getOutputBuffer(self.0, index as usize, &mut capacity) };
            if !buffer.is_null() && info.size > 0 {
                let data = unsafe {
                    std::slice::from_raw_parts(buffer.add(info.offset as usize), info.size as usize)
                };
                each(data, &info);
            }
            unsafe { AMediaCodec_releaseOutputBuffer(self.0, index as usize, false) };
            if info.flags & FLAG_END != 0 {
                return;
            }
        }
    }
}

impl Drop for Codec {
    fn drop(&mut self) {
        unsafe {
            AMediaCodec_stop(self.0);
            AMediaCodec_delete(self.0);
        }
    }
}

fn nal_units(data: &[u8]) -> Vec<&[u8]> {
    let mut starts = Vec::new();
    let mut index = 0;
    while index + 3 <= data.len() {
        if data[index] == 0 && data[index + 1] == 0 && data[index + 2] == 1 {
            starts.push((index, index + 3));
            index += 3;
        } else {
            index += 1;
        }
    }
    let mut units = Vec::new();
    for (position, &(_, start)) in starts.iter().enumerate() {
        let mut end = starts
            .get(position + 1)
            .map_or(data.len(), |&(next, _)| next);
        while end > start && data[end - 1] == 0 {
            end -= 1;
        }
        if end > start {
            units.push(&data[start..end]);
        }
    }
    units
}

fn length_prefixed(units: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::new();
    for unit in units {
        out.extend_from_slice(&(unit.len() as u32).to_be_bytes());
        out.extend_from_slice(unit);
    }
    out
}

pub struct Video {
    codec: Codec,
    kind: VideoCodec,
    width: u32,
    height: u32,
    stride: usize,
    slice_height: usize,
    in_band: bool,
    sps: Vec<u8>,
    pps: Vec<u8>,
}

pub fn video(kind: VideoCodec, settings: &Settings) -> Result<Box<dyn VideoEncoder>, String> {
    let mime = if kind == VideoCodec::H264 {
        "video/avc"
    } else {
        "video/x-vnd.on2.vp8"
    };
    let format = Format::new();
    format
        .string("mime", mime)
        .int("width", settings.width as i32)
        .int("height", settings.height as i32)
        .int("bitrate", settings.bitrate.min(i32::MAX as u32) as i32)
        .int("bitrate-mode", VBR)
        .int("frame-rate", 30)
        .int("i-frame-interval", 3600)
        .int("color-format", NV12);
    if kind == VideoCodec::H264 {
        let profile = match settings.profile {
            Some(77) => 2,
            Some(88) => 4,
            Some(100) => 8,
            _ => 1,
        };
        format.int("profile", profile);
    }
    let codec = Codec::new(mime, &format)?;
    let input = unsafe { AMediaCodec_getInputFormat(codec.0) };
    let mut stride = settings.width as i32;
    let mut slice_height = settings.height as i32;
    if !input.is_null() {
        unsafe {
            AMediaFormat_getInt32(input, key("stride").as_ptr(), &mut stride);
            AMediaFormat_getInt32(input, key("slice-height").as_ptr(), &mut slice_height);
            AMediaFormat_delete(input);
        }
    }
    Ok(Box::new(Video {
        codec,
        kind,
        width: settings.width,
        height: settings.height,
        stride: (stride.max(settings.width as i32)) as usize,
        slice_height: (slice_height.max(settings.height as i32)) as usize,
        in_band: settings.in_band,
        sps: Vec::new(),
        pps: Vec::new(),
    }))
}

impl Video {
    fn collect(&mut self, wait_for_end: bool) -> Vec<Packet> {
        let mut packets = Vec::new();
        let mut configs = Vec::new();
        let kind = self.kind;
        self.codec.drain(wait_for_end, |data, info| {
            if info.flags & FLAG_CODEC_CONFIG != 0 {
                configs.push(data.to_vec());
                return;
            }
            packets.push(Packet {
                data: data.to_vec(),
                timestamp_us: info.presentation_us,
                key: info.flags & FLAG_KEY != 0,
            });
        });
        if kind != VideoCodec::H264 {
            return packets;
        }
        for config in &configs {
            for unit in nal_units(config) {
                match unit.first().map(|byte| byte & 0x1F) {
                    Some(7) => self.sps = unit.to_vec(),
                    Some(8) => self.pps = unit.to_vec(),
                    _ => {}
                }
            }
        }
        for packet in &mut packets {
            let units = nal_units(&packet.data);
            let mut kept: Vec<&[u8]> = Vec::new();
            for unit in &units {
                match unit.first().map(|byte| byte & 0x1F) {
                    Some(7) => self.sps = unit.to_vec(),
                    Some(8) => self.pps = unit.to_vec(),
                    _ => kept.push(unit),
                }
            }
            if self.in_band && packet.key && !self.sps.is_empty() {
                kept.insert(0, &self.pps);
                kept.insert(0, &self.sps);
            }
            packet.data = length_prefixed(&kept);
        }
        packets
    }
}

impl VideoEncoder for Video {
    fn encode(
        &mut self,
        frame: &I420,
        timestamp_us: i64,
        key: bool,
    ) -> Result<Vec<Packet>, String> {
        if key {
            let parameters = Format::new();
            parameters.int("request-sync", 0);
            unsafe { AMediaCodec_setParameters(self.codec.0, parameters.0) };
        }
        let (stride, slice_height) = (self.stride, self.slice_height);
        let (width, height) = (frame.width as usize, frame.height as usize);
        let (chroma_width, chroma_height) = (frame.chroma_width(), frame.chroma_height());
        self.codec.queue(timestamp_us, 0, |buffer| {
            let needed = stride * slice_height + stride * chroma_height;
            if buffer.len() < needed {
                return 0;
            }
            for row in 0..height {
                buffer[row * stride..row * stride + width]
                    .copy_from_slice(&frame.y[row * width..(row + 1) * width]);
            }
            let base = stride * slice_height;
            for row in 0..chroma_height {
                let line = &mut buffer[base + row * stride..];
                for column in 0..chroma_width {
                    line[column * 2] = frame.u[row * chroma_width + column];
                    line[column * 2 + 1] = frame.v[row * chroma_width + column];
                }
            }
            needed
        })?;
        Ok(self.collect(false))
    }

    fn flush(&mut self) -> Result<Vec<Packet>, String> {
        self.codec.queue(0, FLAG_END, |_| 0)?;
        Ok(self.collect(true))
    }

    fn format(&self) -> VideoFormat {
        let private = if self.kind == VideoCodec::H264 && !self.sps.is_empty() {
            let mut record = vec![
                1,
                self.sps.get(1).copied().unwrap_or(66),
                self.sps.get(2).copied().unwrap_or(0),
                self.sps.get(3).copied().unwrap_or(31),
                0xFF,
                0xE1,
            ];
            record.extend_from_slice(&(self.sps.len() as u16).to_be_bytes());
            record.extend_from_slice(&self.sps);
            record.push(1);
            record.extend_from_slice(&(self.pps.len() as u16).to_be_bytes());
            record.extend_from_slice(&self.pps);
            record
        } else {
            Vec::new()
        };
        VideoFormat {
            codec: self.kind,
            width: self.width,
            height: self.height,
            private,
            in_band: self.in_band,
        }
    }
}

const RATES: [u32; 12] = [
    96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8_000,
];

pub struct Aac {
    codec: Codec,
    rate: u32,
    channels: u32,
    input_rate: u32,
    bitrate: u32,
    private: Vec<u8>,
}

pub fn audio(_: AudioCodec, settings: &AudioSettings) -> Result<Box<dyn AudioEncoder>, String> {
    let rate = if RATES.contains(&settings.rate) {
        settings.rate
    } else {
        48_000
    };
    let format = Format::new();
    format
        .string("mime", "audio/mp4a-latm")
        .int("sample-rate", rate as i32)
        .int("channel-count", settings.channels as i32)
        .int("bitrate", settings.bitrate.min(i32::MAX as u32) as i32)
        .int("aac-profile", 2)
        .int("bitrate-mode", if settings.constant { CBR } else { VBR })
        .int("max-input-size", 16_384);
    let codec = Codec::new("audio/mp4a-latm", &format)?;
    let index = RATES.iter().position(|&known| known == rate).unwrap_or(3) as u16;
    let config = (2u16 << 11) | (index << 7) | ((settings.channels as u16) << 3);
    Ok(Box::new(Aac {
        codec,
        rate,
        channels: settings.channels,
        input_rate: settings.rate,
        bitrate: settings.bitrate,
        private: config.to_be_bytes().to_vec(),
    }))
}

impl Aac {
    fn collect(&mut self, wait_for_end: bool) -> Vec<Packet> {
        let mut packets = Vec::new();
        let mut private = None;
        self.codec.drain(wait_for_end, |data, info| {
            if info.flags & FLAG_CODEC_CONFIG != 0 {
                private = Some(data.to_vec());
                return;
            }
            packets.push(Packet {
                data: data.to_vec(),
                timestamp_us: info.presentation_us,
                key: true,
            });
        });
        if let Some(private) = private {
            self.private = private;
        }
        packets
    }
}

impl AudioEncoder for Aac {
    fn frame_size(&self) -> usize {
        1024
    }

    fn encode(&mut self, samples: &[f32], timestamp_us: i64) -> Result<Vec<Packet>, String> {
        self.codec.queue(timestamp_us, 0, |buffer| {
            let count = samples.len().min(buffer.len() / 2);
            for (index, sample) in samples.iter().take(count).enumerate() {
                let value = (sample.clamp(-1.0, 1.0) * 32767.0) as i16;
                buffer[index * 2..index * 2 + 2].copy_from_slice(&value.to_le_bytes());
            }
            count * 2
        })?;
        Ok(self.collect(false))
    }

    fn flush(&mut self) -> Result<Vec<Packet>, String> {
        self.codec.queue(0, FLAG_END, |_| 0)?;
        Ok(self.collect(true))
    }

    fn format(&self) -> AudioFormat {
        AudioFormat {
            codec: AudioCodec::Aac,
            sample_rate: self.rate,
            channels: self.channels,
            input_rate: self.input_rate,
            bitrate: self.bitrate,
            private: self.private.clone(),
        }
    }
}
