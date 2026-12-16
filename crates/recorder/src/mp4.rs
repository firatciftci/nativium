use crate::{AudioCodec, AudioFormat, Packet, VideoCodec, VideoFormat};

const VIDEO_SCALE: u32 = 90_000;

struct Boxes(Vec<u8>);

impl Boxes {
    fn new() -> Self {
        Self(Vec::new())
    }

    fn put(&mut self, kind: &[u8; 4], build: impl FnOnce(&mut Boxes)) {
        let start = self.0.len();
        self.0.extend_from_slice(&[0; 4]);
        self.0.extend_from_slice(kind);
        build(self);
        let size = (self.0.len() - start) as u32;
        self.0[start..start + 4].copy_from_slice(&size.to_be_bytes());
    }

    fn full(&mut self, kind: &[u8; 4], version: u8, flags: u32, build: impl FnOnce(&mut Boxes)) {
        self.put(kind, |inner| {
            inner.u32((u32::from(version) << 24) | flags);
            build(inner);
        });
    }

    fn u8(&mut self, value: u8) {
        self.0.push(value);
    }

    fn u16(&mut self, value: u16) {
        self.0.extend_from_slice(&value.to_be_bytes());
    }

    fn u32(&mut self, value: u32) {
        self.0.extend_from_slice(&value.to_be_bytes());
    }

    fn u64(&mut self, value: u64) {
        self.0.extend_from_slice(&value.to_be_bytes());
    }

    fn bytes(&mut self, value: &[u8]) {
        self.0.extend_from_slice(value);
    }

    fn zeros(&mut self, count: usize) {
        self.0.resize(self.0.len() + count, 0);
    }

    fn matrix(&mut self) {
        for value in [0x0001_0000u32, 0, 0, 0, 0x0001_0000, 0, 0, 0, 0x4000_0000] {
            self.u32(value);
        }
    }
}

struct Sample {
    data: Vec<u8>,
    time: u64,
    key: bool,
}

struct Track {
    id: u32,
    scale: u32,
    samples: Vec<Sample>,
    decoded: u64,
    last_duration: u32,
}

impl Track {
    fn new(id: u32, scale: u32) -> Self {
        Self {
            id,
            scale,
            samples: Vec::new(),
            decoded: 0,
            last_duration: 0,
        }
    }

    fn time(&self, timestamp_us: i64) -> u64 {
        (timestamp_us.max(0) as u128 * u128::from(self.scale) / 1_000_000) as u64
    }
}

pub struct Mp4 {
    has_video: bool,
    has_audio: bool,
    video: Option<VideoFormat>,
    audio: Option<AudioFormat>,
    video_track: Track,
    audio_track: Track,
    live: bool,
    slice_us: Option<i64>,
    fragment_start_us: i64,
    sequence: u32,
    started: bool,
    header_written: bool,
    out: Vec<u8>,
    fragments: Vec<u8>,
    end_us: i64,
}

impl Mp4 {
    pub fn new(has_video: bool, has_audio: bool, slice_us: Option<i64>) -> Self {
        Self {
            has_video,
            has_audio,
            video: None,
            audio: None,
            video_track: Track::new(1, VIDEO_SCALE),
            audio_track: Track::new(if has_video { 2 } else { 1 }, 48_000),
            live: slice_us.is_some(),
            slice_us,
            fragment_start_us: 0,
            sequence: 0,
            started: false,
            header_written: false,
            out: Vec::new(),
            fragments: Vec::new(),
            end_us: 0,
        }
    }

    pub fn is_started(&self) -> bool {
        self.started
    }

    pub fn take(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.out)
    }

    pub fn disable_seeking(&mut self) {
        if self.live {
            return;
        }
        self.live = true;
        if self.header_written {
            let fragments = std::mem::take(&mut self.fragments);
            self.out.extend_from_slice(&self.header(0));
            self.out.extend_from_slice(&fragments);
        }
    }

    pub fn video(&mut self, format: &VideoFormat, packet: Packet) {
        if self.video.is_none() {
            self.video = Some(format.clone());
        }
        self.push(true, packet);
    }

    pub fn audio(&mut self, format: &AudioFormat, packet: Packet) {
        if self.audio.is_none() {
            self.audio_track.scale = format.sample_rate;
            self.audio = Some(format.clone());
        }
        self.push(false, packet);
    }

    fn ready(&self) -> bool {
        (!self.has_video || self.video.is_some()) && (!self.has_audio || self.audio.is_some())
    }

    fn push(&mut self, is_video: bool, packet: Packet) {
        self.end_us = self.end_us.max(packet.timestamp_us);
        let boundary = if self.has_video {
            is_video && packet.key
        } else {
            packet.timestamp_us - self.fragment_start_us >= 1_000_000
        };
        let sliced = self
            .slice_us
            .is_some_and(|slice| packet.timestamp_us - self.fragment_start_us >= slice);
        if (boundary || sliced) && self.ready() && self.has_samples() {
            self.flush_fragment(packet.timestamp_us);
        }
        if !self.started && (!self.has_video || is_video) {
            self.started = true;
            self.fragment_start_us = packet.timestamp_us;
        }
        let track = if is_video {
            &mut self.video_track
        } else {
            &mut self.audio_track
        };
        let time = track.time(packet.timestamp_us);
        track.samples.push(Sample {
            data: packet.data,
            time,
            key: packet.key,
        });
    }

    fn has_samples(&self) -> bool {
        !self.video_track.samples.is_empty() || !self.audio_track.samples.is_empty()
    }

    fn flush_fragment(&mut self, next_us: i64) {
        if !self.header_written {
            self.header_written = true;
            if self.live {
                self.out.extend_from_slice(&self.header(0));
            }
        }
        self.sequence += 1;
        let mut moof = Boxes::new();
        let mut runs: Vec<(usize, Vec<u8>)> = Vec::new();
        let video_next = self.video_track.time(next_us);
        let audio_next = self.audio_track.time(next_us);
        let mut mdat = Vec::new();
        moof.put(b"moof", |moof| {
            moof.full(b"mfhd", 0, 0, |mfhd| mfhd.u32(self.sequence));
            for (track, next, is_video) in [
                (&mut self.video_track, video_next, true),
                (&mut self.audio_track, audio_next, false),
            ] {
                if track.samples.is_empty() {
                    continue;
                }
                let samples = std::mem::take(&mut track.samples);
                let base = samples[0].time.max(track.decoded);
                moof.put(b"traf", |traf| {
                    traf.full(b"tfhd", 0, 0x02_0000, |tfhd| tfhd.u32(track.id));
                    traf.full(b"tfdt", 1, 0, |tfdt| tfdt.u64(base));
                    traf.full(b"trun", 0, 0x701, |trun| {
                        trun.u32(samples.len() as u32);
                        let offset_at = trun.0.len();
                        trun.u32(0);
                        let mut decoded = base;
                        for (index, sample) in samples.iter().enumerate() {
                            let end = samples
                                .get(index + 1)
                                .map_or(next, |following| following.time);
                            let mut duration = end.saturating_sub(decoded) as u32;
                            if duration == 0 {
                                duration = track.last_duration.max(1);
                            }
                            track.last_duration = duration;
                            decoded += u64::from(duration);
                            trun.u32(duration);
                            trun.u32(sample.data.len() as u32);
                            trun.u32(if !is_video || sample.key {
                                0x0200_0000
                            } else {
                                0x0101_0000
                            });
                        }
                        track.decoded = decoded;
                        let mut data = Vec::new();
                        for sample in &samples {
                            data.extend_from_slice(&sample.data);
                        }
                        runs.push((offset_at, data));
                    });
                });
            }
        });
        let mut moof = moof.0;
        let moof_size = moof.len();
        let mut data_offset = moof_size + 8;
        let mut fixups = Vec::new();
        for (offset_at, data) in &runs {
            fixups.push((*offset_at, data_offset as u32));
            data_offset += data.len();
            mdat.extend_from_slice(data);
        }
        for (offset_at, value) in fixups {
            moof[offset_at..offset_at + 4].copy_from_slice(&value.to_be_bytes());
        }
        let target = if self.live {
            &mut self.out
        } else {
            &mut self.fragments
        };
        target.extend_from_slice(&moof);
        target.extend_from_slice(&((mdat.len() + 8) as u32).to_be_bytes());
        target.extend_from_slice(b"mdat");
        target.extend_from_slice(&mdat);
        self.fragment_start_us = next_us;
    }

    pub fn finish(&mut self, end_us: i64) {
        let end_us = end_us.max(self.end_us);
        if !self.has_samples() && !self.header_written {
            return;
        }
        if self.ready() && self.has_samples() {
            self.flush_fragment(end_us);
        }
        if !self.live {
            let fragments = std::mem::take(&mut self.fragments);
            self.out.extend_from_slice(&self.header(end_us));
            self.out.extend_from_slice(&fragments);
        }
    }

    fn header(&self, duration_us: i64) -> Vec<u8> {
        let mut boxes = Boxes::new();
        boxes.put(b"ftyp", |ftyp| {
            ftyp.bytes(b"isom");
            ftyp.u32(0x200);
            for brand in [b"isom", b"iso6", b"iso2", b"mp41"] {
                ftyp.bytes(brand);
            }
        });
        let duration_ms = (duration_us.max(0) / 1000) as u32;
        let next_id = if self.has_video && self.has_audio {
            3
        } else {
            2
        };
        boxes.put(b"moov", |moov| {
            moov.full(b"mvhd", 0, 0, |mvhd| {
                mvhd.u32(0);
                mvhd.u32(0);
                mvhd.u32(1000);
                mvhd.u32(duration_ms);
                mvhd.u32(0x0001_0000);
                mvhd.u16(0x0100);
                mvhd.zeros(10);
                mvhd.matrix();
                mvhd.zeros(24);
                mvhd.u32(next_id);
            });
            if let Some(video) = &self.video {
                trak(
                    moov,
                    self.video_track.id,
                    VIDEO_SCALE,
                    duration_ms,
                    duration_us,
                    Some(video),
                    None,
                );
            }
            if let Some(audio) = &self.audio {
                trak(
                    moov,
                    self.audio_track.id,
                    audio.sample_rate,
                    duration_ms,
                    duration_us,
                    None,
                    Some(audio),
                );
            }
            moov.put(b"mvex", |mvex| {
                if duration_us > 0 {
                    mvex.full(b"mehd", 0, 0, |mehd| mehd.u32(duration_ms));
                }
                for (present, id) in [
                    (self.video.is_some(), self.video_track.id),
                    (self.audio.is_some(), self.audio_track.id),
                ] {
                    if !present {
                        continue;
                    }
                    mvex.full(b"trex", 0, 0, |trex| {
                        trex.u32(id);
                        trex.u32(1);
                        trex.u32(0);
                        trex.u32(0);
                        trex.u32(0);
                    });
                }
            });
        });
        boxes.0
    }
}

fn trak(
    moov: &mut Boxes,
    id: u32,
    scale: u32,
    duration_ms: u32,
    duration_us: i64,
    video: Option<&VideoFormat>,
    audio: Option<&AudioFormat>,
) {
    let media_duration = (duration_us.max(0) as u128 * u128::from(scale) / 1_000_000) as u32;
    moov.put(b"trak", |trak| {
        trak.full(b"tkhd", 0, 3, |tkhd| {
            tkhd.u32(0);
            tkhd.u32(0);
            tkhd.u32(id);
            tkhd.u32(0);
            tkhd.u32(duration_ms);
            tkhd.zeros(8);
            tkhd.u16(0);
            tkhd.u16(0);
            tkhd.u16(if audio.is_some() { 0x0100 } else { 0 });
            tkhd.u16(0);
            tkhd.matrix();
            let (width, height) = video.map_or((0, 0), |video| (video.width, video.height));
            tkhd.u32(width << 16);
            tkhd.u32(height << 16);
        });
        trak.put(b"mdia", |mdia| {
            mdia.full(b"mdhd", 0, 0, |mdhd| {
                mdhd.u32(0);
                mdhd.u32(0);
                mdhd.u32(scale);
                mdhd.u32(media_duration);
                mdhd.u16(0x55C4);
                mdhd.u16(0);
            });
            mdia.full(b"hdlr", 0, 0, |hdlr| {
                hdlr.u32(0);
                hdlr.bytes(if video.is_some() { b"vide" } else { b"soun" });
                hdlr.zeros(12);
                hdlr.bytes(if video.is_some() {
                    b"VideoHandler\0"
                } else {
                    b"SoundHandler\0"
                });
            });
            mdia.put(b"minf", |minf| {
                if video.is_some() {
                    minf.full(b"vmhd", 0, 1, |vmhd| vmhd.zeros(8));
                } else {
                    minf.full(b"smhd", 0, 0, |smhd| smhd.zeros(4));
                }
                minf.put(b"dinf", |dinf| {
                    dinf.full(b"dref", 0, 0, |dref| {
                        dref.u32(1);
                        dref.full(b"url ", 0, 1, |_| {});
                    });
                });
                minf.put(b"stbl", |stbl| {
                    stbl.full(b"stsd", 0, 0, |stsd| {
                        stsd.u32(1);
                        if let Some(video) = video {
                            visual(stsd, video);
                        }
                        if let Some(audio) = audio {
                            sound(stsd, audio);
                        }
                    });
                    for kind in [b"stts", b"stsc", b"stco"] {
                        stbl.full(kind, 0, 0, |table| table.u32(0));
                    }
                    stbl.full(b"stsz", 0, 0, |stsz| {
                        stsz.u32(0);
                        stsz.u32(0);
                    });
                });
            });
        });
    });
}

fn visual(stsd: &mut Boxes, video: &VideoFormat) {
    let kind = match video.codec {
        VideoCodec::H264 => {
            if video.in_band {
                b"avc3"
            } else {
                b"avc1"
            }
        }
        VideoCodec::Vp9 | VideoCodec::Vp8 => b"vp09",
        VideoCodec::Av1 => b"av01",
    };
    stsd.put(kind, |entry| {
        entry.zeros(6);
        entry.u16(1);
        entry.zeros(16);
        entry.u16(video.width as u16);
        entry.u16(video.height as u16);
        entry.u32(0x0048_0000);
        entry.u32(0x0048_0000);
        entry.u32(0);
        entry.u16(1);
        entry.zeros(32);
        entry.u16(0x18);
        entry.u16(0xFFFF);
        match video.codec {
            VideoCodec::H264 => entry.put(b"avcC", |avcc| avcc.bytes(&video.private)),
            VideoCodec::Vp9 | VideoCodec::Vp8 => entry.full(b"vpcC", 1, 0, |vpcc| {
                vpcc.u8(0);
                vpcc.u8(10);
                vpcc.u8(0x80 | 0x02);
                vpcc.u8(1);
                vpcc.u8(1);
                vpcc.u8(1);
                vpcc.u16(0);
            }),
            VideoCodec::Av1 => entry.put(b"av1C", |av1c| av1c.bytes(&video.private)),
        }
    });
}

fn sound(stsd: &mut Boxes, audio: &AudioFormat) {
    let kind = match audio.codec {
        AudioCodec::Opus => b"Opus",
        AudioCodec::Aac | AudioCodec::Pcm => b"mp4a",
    };
    stsd.put(kind, |entry| {
        entry.zeros(6);
        entry.u16(1);
        entry.zeros(8);
        entry.u16(audio.channels as u16);
        entry.u16(16);
        entry.zeros(4);
        entry.u32(audio.sample_rate.min(0xFFFF) << 16);
        match audio.codec {
            AudioCodec::Opus => entry.put(b"dOps", |dops| {
                dops.u8(0);
                dops.u8(audio.channels as u8);
                dops.u16(crate::OPUS_PRE_SKIP);
                dops.u32(audio.input_rate);
                dops.u16(0);
                dops.u8(0);
            }),
            AudioCodec::Aac | AudioCodec::Pcm => entry.full(b"esds", 0, 0, |esds| {
                let config = &audio.private;
                let decoder_length = 13 + 2 + config.len();
                let es_length = 3 + 2 + decoder_length + 3;
                esds.u8(0x03);
                esds.u8(es_length as u8);
                esds.u16(0);
                esds.u8(0);
                esds.u8(0x04);
                esds.u8(decoder_length as u8);
                esds.u8(0x40);
                esds.u8(0x15);
                esds.zeros(3);
                esds.u32(audio.bitrate);
                esds.u32(audio.bitrate);
                esds.u8(0x05);
                esds.u8(config.len() as u8);
                esds.bytes(config);
                esds.u8(0x06);
                esds.u8(1);
                esds.u8(2);
            }),
        }
    });
}
