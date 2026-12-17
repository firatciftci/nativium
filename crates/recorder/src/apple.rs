use core::ffi::c_void;
use std::sync::Mutex;

use crate::audio::{Settings as AudioSettings, opus_head};
use crate::frame::Settings;
use crate::{
    AudioCodec, AudioEncoder, AudioFormat, I420, Packet, VideoCodec, VideoEncoder, VideoFormat,
};

type CFTypeRef = *const c_void;
type OSStatus = i32;

#[repr(C)]
#[derive(Clone, Copy)]
struct CMTime {
    value: i64,
    timescale: i32,
    flags: u32,
    epoch: i64,
}

#[repr(C)]
struct AudioStreamBasicDescription {
    sample_rate: f64,
    format_id: u32,
    format_flags: u32,
    bytes_per_packet: u32,
    frames_per_packet: u32,
    bytes_per_frame: u32,
    channels_per_frame: u32,
    bits_per_channel: u32,
    reserved: u32,
}

#[repr(C)]
struct AudioBuffer {
    channels: u32,
    size: u32,
    data: *mut c_void,
}

#[repr(C)]
struct AudioBufferList {
    count: u32,
    buffers: [AudioBuffer; 1],
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct AudioStreamPacketDescription {
    start: i64,
    variable_frames: u32,
    size: u32,
}

type OutputCallback = extern "C" fn(*mut c_void, *mut c_void, OSStatus, u32, CFTypeRef);
type InputProc = extern "C" fn(
    CFTypeRef,
    *mut u32,
    *mut AudioBufferList,
    *mut *mut AudioStreamPacketDescription,
    *mut c_void,
) -> OSStatus;

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    static kCFBooleanTrue: CFTypeRef;
    static kCFBooleanFalse: CFTypeRef;
    static kCFTypeDictionaryKeyCallBacks: c_void;
    static kCFTypeDictionaryValueCallBacks: c_void;
    fn CFDictionaryCreateMutable(
        allocator: CFTypeRef,
        capacity: isize,
        keys: *const c_void,
        values: *const c_void,
    ) -> CFTypeRef;
    fn CFDictionarySetValue(dictionary: CFTypeRef, key: CFTypeRef, value: CFTypeRef);
    fn CFDictionaryContainsKey(dictionary: CFTypeRef, key: CFTypeRef) -> u8;
    fn CFNumberCreate(allocator: CFTypeRef, kind: isize, value: *const c_void) -> CFTypeRef;
    fn CFArrayGetCount(array: CFTypeRef) -> isize;
    fn CFArrayGetValueAtIndex(array: CFTypeRef, index: isize) -> CFTypeRef;
    fn CFRelease(value: CFTypeRef);
}

#[link(name = "CoreMedia", kind = "framework")]
unsafe extern "C" {
    static kCMSampleAttachmentKey_NotSync: CFTypeRef;
    static kCMTimeInvalid: CMTime;
    fn CMTimeMake(value: i64, timescale: i32) -> CMTime;
    fn CMSampleBufferGetDataBuffer(sample: CFTypeRef) -> CFTypeRef;
    fn CMSampleBufferGetFormatDescription(sample: CFTypeRef) -> CFTypeRef;
    fn CMSampleBufferGetSampleAttachmentsArray(sample: CFTypeRef, create: u8) -> CFTypeRef;
    fn CMSampleBufferGetPresentationTimeStamp(sample: CFTypeRef) -> CMTime;
    fn CMBlockBufferGetDataLength(buffer: CFTypeRef) -> usize;
    fn CMBlockBufferCopyDataBytes(
        buffer: CFTypeRef,
        offset: usize,
        length: usize,
        destination: *mut c_void,
    ) -> OSStatus;
    fn CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
        description: CFTypeRef,
        index: usize,
        pointer: *mut *const u8,
        size: *mut usize,
        count: *mut usize,
        header_length: *mut i32,
    ) -> OSStatus;
}

#[link(name = "CoreVideo", kind = "framework")]
unsafe extern "C" {
    fn CVPixelBufferCreate(
        allocator: CFTypeRef,
        width: usize,
        height: usize,
        format: u32,
        attributes: CFTypeRef,
        out: *mut CFTypeRef,
    ) -> i32;
    fn CVPixelBufferLockBaseAddress(buffer: CFTypeRef, flags: u64) -> i32;
    fn CVPixelBufferUnlockBaseAddress(buffer: CFTypeRef, flags: u64) -> i32;
    fn CVPixelBufferGetBaseAddressOfPlane(buffer: CFTypeRef, plane: usize) -> *mut u8;
    fn CVPixelBufferGetBytesPerRowOfPlane(buffer: CFTypeRef, plane: usize) -> usize;
}

#[link(name = "VideoToolbox", kind = "framework")]
unsafe extern "C" {
    static kVTCompressionPropertyKey_RealTime: CFTypeRef;
    static kVTCompressionPropertyKey_ProfileLevel: CFTypeRef;
    static kVTCompressionPropertyKey_AverageBitRate: CFTypeRef;
    static kVTCompressionPropertyKey_AllowFrameReordering: CFTypeRef;
    static kVTCompressionPropertyKey_MaxKeyFrameInterval: CFTypeRef;
    static kVTProfileLevel_H264_Baseline_AutoLevel: CFTypeRef;
    static kVTProfileLevel_H264_Main_AutoLevel: CFTypeRef;
    static kVTProfileLevel_H264_High_AutoLevel: CFTypeRef;
    static kVTProfileLevel_H264_Baseline_3_1: CFTypeRef;
    static kVTProfileLevel_H264_Main_3_1: CFTypeRef;
    static kVTProfileLevel_H264_High_3_1: CFTypeRef;
    static kVTEncodeFrameOptionKey_ForceKeyFrame: CFTypeRef;
    fn VTCompressionSessionCreate(
        allocator: CFTypeRef,
        width: i32,
        height: i32,
        codec: u32,
        specification: CFTypeRef,
        attributes: CFTypeRef,
        data_allocator: CFTypeRef,
        output: OutputCallback,
        refcon: *mut c_void,
        session: *mut CFTypeRef,
    ) -> OSStatus;
    fn VTSessionSetProperty(session: CFTypeRef, key: CFTypeRef, value: CFTypeRef) -> OSStatus;
    fn VTCompressionSessionPrepareToEncodeFrames(session: CFTypeRef) -> OSStatus;
    fn VTCompressionSessionEncodeFrame(
        session: CFTypeRef,
        image: CFTypeRef,
        pts: CMTime,
        duration: CMTime,
        properties: CFTypeRef,
        source: *mut c_void,
        flags: *mut u32,
    ) -> OSStatus;
    fn VTCompressionSessionCompleteFrames(session: CFTypeRef, until: CMTime) -> OSStatus;
    fn VTCompressionSessionInvalidate(session: CFTypeRef);
}

#[link(name = "AudioToolbox", kind = "framework")]
unsafe extern "C" {
    fn AudioConverterNew(
        source: *const AudioStreamBasicDescription,
        destination: *const AudioStreamBasicDescription,
        converter: *mut CFTypeRef,
    ) -> OSStatus;
    fn AudioConverterSetProperty(
        converter: CFTypeRef,
        id: u32,
        size: u32,
        data: *const c_void,
    ) -> OSStatus;
    fn AudioConverterFillComplexBuffer(
        converter: CFTypeRef,
        input: InputProc,
        user: *mut c_void,
        packets: *mut u32,
        output: *mut AudioBufferList,
        descriptions: *mut AudioStreamPacketDescription,
    ) -> OSStatus;
    fn AudioConverterDispose(converter: CFTypeRef) -> OSStatus;
}

const fn four(code: &[u8; 4]) -> u32 {
    u32::from_be_bytes(*code)
}

fn dictionary() -> CFTypeRef {
    unsafe {
        CFDictionaryCreateMutable(
            std::ptr::null(),
            0,
            (&raw const kCFTypeDictionaryKeyCallBacks).cast(),
            (&raw const kCFTypeDictionaryValueCallBacks).cast(),
        )
    }
}

fn number(value: i32) -> CFTypeRef {
    unsafe { CFNumberCreate(std::ptr::null(), 3, (&raw const value).cast()) }
}

struct Output {
    packets: Vec<Packet>,
    parameters: Option<(Vec<u8>, Vec<u8>)>,
    failed: bool,
}

pub struct H264 {
    session: CFTypeRef,
    output: Box<Mutex<Output>>,
    width: u32,
    height: u32,
    in_band: bool,
}

unsafe impl Send for H264 {}

extern "C" fn encoded(
    refcon: *mut c_void,
    _: *mut c_void,
    status: OSStatus,
    _: u32,
    sample: CFTypeRef,
) {
    let output = unsafe { &*(refcon as *const Mutex<Output>) };
    let mut output = output
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if status != 0 || sample.is_null() {
        output.failed = status != 0;
        return;
    }
    unsafe {
        let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, 0);
        let key = attachments.is_null()
            || CFArrayGetCount(attachments) == 0
            || CFDictionaryContainsKey(
                CFArrayGetValueAtIndex(attachments, 0),
                kCMSampleAttachmentKey_NotSync,
            ) == 0;
        if key {
            let description = CMSampleBufferGetFormatDescription(sample);
            let mut sets = Vec::new();
            for index in 0..2 {
                let mut pointer = std::ptr::null();
                let mut size = 0;
                if CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
                    description,
                    index,
                    &mut pointer,
                    &mut size,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                ) == 0
                {
                    sets.push(std::slice::from_raw_parts(pointer, size).to_vec());
                }
            }
            if let [sps, pps] = sets.as_slice() {
                output.parameters = Some((sps.clone(), pps.clone()));
            }
        }
        let buffer = CMSampleBufferGetDataBuffer(sample);
        let length = CMBlockBufferGetDataLength(buffer);
        let mut data = vec![0u8; length];
        CMBlockBufferCopyDataBytes(buffer, 0, length, data.as_mut_ptr().cast());
        let time = CMSampleBufferGetPresentationTimeStamp(sample);
        output.packets.push(Packet {
            data,
            timestamp_us: time.value,
            key,
        });
    }
}

fn avcc(sps: &[u8], pps: &[u8]) -> Vec<u8> {
    let mut record = vec![
        1,
        sps.get(1).copied().unwrap_or(66),
        sps.get(2).copied().unwrap_or(0),
        sps.get(3).copied().unwrap_or(31),
        0xFF,
        0xE1,
    ];
    record.extend_from_slice(&(sps.len() as u16).to_be_bytes());
    record.extend_from_slice(sps);
    record.push(1);
    record.extend_from_slice(&(pps.len() as u16).to_be_bytes());
    record.extend_from_slice(pps);
    record
}

impl H264 {
    pub fn new(settings: &Settings) -> Result<Self, String> {
        let output = Box::new(Mutex::new(Output {
            packets: Vec::new(),
            parameters: None,
            failed: false,
        }));
        let mut session: CFTypeRef = std::ptr::null();
        let status = unsafe {
            VTCompressionSessionCreate(
                std::ptr::null(),
                settings.width as i32,
                settings.height as i32,
                four(b"avc1"),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                encoded,
                (&raw const *output).cast_mut().cast(),
                &mut session,
            )
        };
        if status != 0 || session.is_null() {
            return Err("EncoderInitializationError".into());
        }
        unsafe {
            let fits = settings.width.div_ceil(16) * settings.height.div_ceil(16) <= 3600;
            let profile = match (settings.profile, fits) {
                (Some(77), true) => kVTProfileLevel_H264_Main_3_1,
                (Some(77), false) => kVTProfileLevel_H264_Main_AutoLevel,
                (Some(100), true) => kVTProfileLevel_H264_High_3_1,
                (Some(100), false) => kVTProfileLevel_H264_High_AutoLevel,
                (_, true) => kVTProfileLevel_H264_Baseline_3_1,
                (_, false) => kVTProfileLevel_H264_Baseline_AutoLevel,
            };
            VTSessionSetProperty(session, kVTCompressionPropertyKey_RealTime, kCFBooleanTrue);
            VTSessionSetProperty(session, kVTCompressionPropertyKey_ProfileLevel, profile);
            VTSessionSetProperty(
                session,
                kVTCompressionPropertyKey_AllowFrameReordering,
                kCFBooleanFalse,
            );
            let rate = number(settings.bitrate.min(i32::MAX as u32) as i32);
            VTSessionSetProperty(session, kVTCompressionPropertyKey_AverageBitRate, rate);
            CFRelease(rate);
            let interval = number(i32::MAX);
            VTSessionSetProperty(
                session,
                kVTCompressionPropertyKey_MaxKeyFrameInterval,
                interval,
            );
            CFRelease(interval);
            VTCompressionSessionPrepareToEncodeFrames(session);
        }
        Ok(Self {
            session,
            output,
            width: settings.width,
            height: settings.height,
            in_band: settings.in_band,
        })
    }

    fn drain(&mut self) -> Result<Vec<Packet>, String> {
        let mut output = self
            .output
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if output.failed {
            return Err("EncoderFailedEncode".into());
        }
        let mut packets = std::mem::take(&mut output.packets);
        if self.in_band
            && let Some((sps, pps)) = &output.parameters
        {
            for packet in &mut packets {
                if !packet.key {
                    continue;
                }
                let mut data = Vec::with_capacity(packet.data.len() + sps.len() + pps.len() + 8);
                for set in [sps, pps] {
                    data.extend_from_slice(&(set.len() as u32).to_be_bytes());
                    data.extend_from_slice(set);
                }
                data.extend_from_slice(&packet.data);
                packet.data = data;
            }
        }
        Ok(packets)
    }
}

impl VideoEncoder for H264 {
    fn encode(
        &mut self,
        frame: &I420,
        timestamp_us: i64,
        key: bool,
    ) -> Result<Vec<Packet>, String> {
        unsafe {
            let mut buffer: CFTypeRef = std::ptr::null();
            if CVPixelBufferCreate(
                std::ptr::null(),
                frame.width as usize,
                frame.height as usize,
                four(b"420v"),
                std::ptr::null(),
                &mut buffer,
            ) != 0
            {
                return Err("EncoderFailedEncode".into());
            }
            CVPixelBufferLockBaseAddress(buffer, 0);
            let (w, h) = (frame.width as usize, frame.height as usize);
            let luma = CVPixelBufferGetBaseAddressOfPlane(buffer, 0);
            let luma_stride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0);
            for row in 0..h {
                std::ptr::copy_nonoverlapping(
                    frame.y.as_ptr().add(row * w),
                    luma.add(row * luma_stride),
                    w,
                );
            }
            let chroma = CVPixelBufferGetBaseAddressOfPlane(buffer, 1);
            let chroma_stride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 1);
            let (cw, ch) = (frame.chroma_width(), frame.chroma_height());
            for row in 0..ch {
                let line = chroma.add(row * chroma_stride);
                for column in 0..cw {
                    *line.add(column * 2) = frame.u[row * cw + column];
                    *line.add(column * 2 + 1) = frame.v[row * cw + column];
                }
            }
            CVPixelBufferUnlockBaseAddress(buffer, 0);
            let properties = if key {
                let properties = dictionary();
                CFDictionarySetValue(
                    properties,
                    kVTEncodeFrameOptionKey_ForceKeyFrame,
                    kCFBooleanTrue,
                );
                properties
            } else {
                std::ptr::null()
            };
            let status = VTCompressionSessionEncodeFrame(
                self.session,
                buffer,
                CMTimeMake(timestamp_us, 1_000_000),
                kCMTimeInvalid,
                properties,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            );
            if !properties.is_null() {
                CFRelease(properties);
            }
            CFRelease(buffer);
            if status != 0 {
                return Err("EncoderFailedEncode".into());
            }
            VTCompressionSessionCompleteFrames(self.session, kCMTimeInvalid);
        }
        self.drain()
    }

    fn flush(&mut self) -> Result<Vec<Packet>, String> {
        unsafe { VTCompressionSessionCompleteFrames(self.session, kCMTimeInvalid) };
        self.drain()
    }

    fn format(&self) -> VideoFormat {
        let output = self
            .output
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        VideoFormat {
            codec: VideoCodec::H264,
            width: self.width,
            height: self.height,
            private: output
                .parameters
                .as_ref()
                .map(|(sps, pps)| avcc(sps, pps))
                .unwrap_or_default(),
            in_band: self.in_band,
        }
    }
}

impl Drop for H264 {
    fn drop(&mut self) {
        unsafe {
            VTCompressionSessionInvalidate(self.session);
            CFRelease(self.session);
        }
    }
}

struct Feed {
    samples: Vec<f32>,
    channels: u32,
    used: bool,
    description: AudioStreamPacketDescription,
}

const NO_MORE: OSStatus = 0x6E6F_6D6F;

extern "C" fn provide(
    _: CFTypeRef,
    packets: *mut u32,
    data: *mut AudioBufferList,
    descriptions: *mut *mut AudioStreamPacketDescription,
    user: *mut c_void,
) -> OSStatus {
    let feed = unsafe { &mut *(user as *mut Feed) };
    if feed.used || feed.samples.is_empty() {
        unsafe { *packets = 0 };
        return NO_MORE;
    }
    feed.used = true;
    unsafe {
        let list = &mut *data;
        list.count = 1;
        list.buffers[0] = AudioBuffer {
            channels: feed.channels,
            size: (feed.samples.len() * 4) as u32,
            data: feed.samples.as_mut_ptr().cast(),
        };
        *packets = (feed.samples.len() / feed.channels as usize) as u32;
        if !descriptions.is_null() {
            *descriptions = &raw mut feed.description;
        }
    }
    0
}

pub struct Audio {
    converter: CFTypeRef,
    codec: AudioCodec,
    rate: u32,
    channels: u32,
    input_rate: u32,
    bitrate: u32,
    frame_size: usize,
    emitted: u64,
    start_us: Option<i64>,
}

unsafe impl Send for Audio {}

const RATES: [u32; 12] = [
    96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8_000,
];

impl Audio {
    pub fn new(codec: AudioCodec, settings: &AudioSettings) -> Result<Self, String> {
        let rate = if codec == AudioCodec::Opus {
            48_000
        } else if RATES.contains(&settings.rate) {
            settings.rate
        } else {
            48_000
        };
        let frame_size = if codec == AudioCodec::Opus { 960 } else { 1024 };
        let source = AudioStreamBasicDescription {
            sample_rate: f64::from(rate),
            format_id: four(b"lpcm"),
            format_flags: 1 | 8,
            bytes_per_packet: 4 * settings.channels,
            frames_per_packet: 1,
            bytes_per_frame: 4 * settings.channels,
            channels_per_frame: settings.channels,
            bits_per_channel: 32,
            reserved: 0,
        };
        let destination = AudioStreamBasicDescription {
            sample_rate: f64::from(rate),
            format_id: if codec == AudioCodec::Opus {
                four(b"opus")
            } else {
                four(b"aac ")
            },
            format_flags: if codec == AudioCodec::Opus { 0 } else { 2 },
            bytes_per_packet: 0,
            frames_per_packet: frame_size as u32,
            bytes_per_frame: 0,
            channels_per_frame: settings.channels,
            bits_per_channel: 0,
            reserved: 0,
        };
        let mut converter: CFTypeRef = std::ptr::null();
        if unsafe { AudioConverterNew(&source, &destination, &mut converter) } != 0
            || converter.is_null()
        {
            return Err("EncoderInitializationError".into());
        }
        let bitrate = settings.bitrate;
        unsafe {
            AudioConverterSetProperty(converter, four(b"brat"), 4, (&raw const bitrate).cast());
        }
        Ok(Self {
            converter,
            codec,
            rate,
            channels: settings.channels,
            input_rate: settings.rate,
            bitrate,
            frame_size,
            emitted: 0,
            start_us: None,
        })
    }

    fn convert(&mut self, samples: Vec<f32>) -> Result<Vec<Packet>, String> {
        let mut feed = Feed {
            samples,
            channels: self.channels,
            used: false,
            description: AudioStreamPacketDescription::default(),
        };
        let mut packets = Vec::new();
        loop {
            let mut storage = vec![0u8; 8192];
            let mut list = AudioBufferList {
                count: 1,
                buffers: [AudioBuffer {
                    channels: self.channels,
                    size: storage.len() as u32,
                    data: storage.as_mut_ptr().cast(),
                }],
            };
            let mut count = 1u32;
            let mut description = AudioStreamPacketDescription::default();
            let status = unsafe {
                AudioConverterFillComplexBuffer(
                    self.converter,
                    provide,
                    (&raw mut feed).cast(),
                    &mut count,
                    &mut list,
                    &mut description,
                )
            };
            if status != 0 && status != NO_MORE {
                return Err("EncoderFailedEncode".into());
            }
            if count == 0 {
                break;
            }
            let size = if description.size > 0 {
                description.size
            } else {
                list.buffers[0].size
            } as usize;
            storage.truncate(size);
            let start = self.start_us.unwrap_or(0);
            packets.push(Packet {
                data: storage,
                timestamp_us: start
                    + (self.emitted as i128 * 1_000_000 / i128::from(self.rate)) as i64,
                key: true,
            });
            self.emitted += self.frame_size as u64;
            if status == NO_MORE {
                break;
            }
        }
        Ok(packets)
    }
}

impl AudioEncoder for Audio {
    fn frame_size(&self) -> usize {
        self.frame_size
    }

    fn encode(&mut self, samples: &[f32], timestamp_us: i64) -> Result<Vec<Packet>, String> {
        self.start_us.get_or_insert(timestamp_us);
        self.convert(samples.to_vec())
    }

    fn flush(&mut self) -> Result<Vec<Packet>, String> {
        Ok(Vec::new())
    }

    fn format(&self) -> AudioFormat {
        let private = match self.codec {
            AudioCodec::Opus => opus_head(self.channels, self.input_rate),
            _ => {
                let index = RATES
                    .iter()
                    .position(|&rate| rate == self.rate)
                    .unwrap_or(3) as u16;
                let config = (2u16 << 11) | (index << 7) | ((self.channels as u16) << 3);
                config.to_be_bytes().to_vec()
            }
        };
        AudioFormat {
            codec: self.codec,
            sample_rate: self.rate,
            channels: self.channels,
            input_rate: self.input_rate,
            bitrate: self.bitrate,
            private,
        }
    }
}

impl Drop for Audio {
    fn drop(&mut self) {
        unsafe { AudioConverterDispose(self.converter) };
    }
}
