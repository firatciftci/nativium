use crate::{AudioCodec, AudioFormat, Packet, VideoCodec, VideoFormat};

const EBML: u32 = 0x1A45_DFA3;
const SEGMENT: u32 = 0x1853_8067;
const SEEK_HEAD: u32 = 0x114D_9B74;
const SEEK: u32 = 0x4DBB;
const SEEK_ID: u32 = 0x53AB;
const SEEK_POSITION: u32 = 0x53AC;
const INFO: u32 = 0x1549_A966;
const TRACKS: u32 = 0x1654_AE6B;
const CLUSTER: u32 = 0x1F43_B675;
const CUES: u32 = 0x1C53_BB6B;
const UNKNOWN: u64 = 0x00FF_FFFF_FFFF_FFFF;
const CLUSTER_LIMIT_MS: i64 = 30_000;
const PENDING_LIMIT: usize = 120;

pub struct Writer(Vec<u8>);

impl Writer {
    pub fn new() -> Self {
        Self(Vec::new())
    }

    pub fn bytes(self) -> Vec<u8> {
        self.0
    }

    fn id(&mut self, id: u32) {
        let bytes = id.to_be_bytes();
        let skip = bytes.iter().position(|&byte| byte != 0).unwrap_or(3);
        self.0.extend_from_slice(&bytes[skip..]);
    }

    fn size(&mut self, size: u64) {
        if size == UNKNOWN {
            self.0.push(0x01);
            self.0.extend_from_slice(&[0xFF; 7]);
            return;
        }
        let mut length = 1;
        while length < 8 && size >= (1u64 << (7 * length)) - 1 {
            length += 1;
        }
        let marked = size | (1u64 << (7 * length));
        self.0
            .extend_from_slice(&marked.to_be_bytes()[8 - length as usize..]);
    }

    fn element(&mut self, id: u32, body: &[u8]) {
        self.id(id);
        self.size(body.len() as u64);
        self.0.extend_from_slice(body);
    }

    fn master(&mut self, id: u32, build: impl FnOnce(&mut Writer)) {
        let mut inner = Writer::new();
        build(&mut inner);
        self.element(id, &inner.0);
    }

    fn uint(&mut self, id: u32, value: u64) {
        let bytes = value.to_be_bytes();
        let skip = bytes.iter().position(|&byte| byte != 0).unwrap_or(7);
        self.element(id, &bytes[skip..]);
    }

    fn fixed(&mut self, id: u32, value: u64) {
        self.element(id, &value.to_be_bytes());
    }

    fn float(&mut self, id: u32, value: f64) {
        self.element(id, &value.to_be_bytes());
    }

    fn string(&mut self, id: u32, value: &str) {
        self.element(id, value.as_bytes());
    }
}

fn header(doc_type: &str) -> Vec<u8> {
    let mut writer = Writer::new();
    writer.master(EBML, |ebml| {
        ebml.uint(0x4286, 1);
        ebml.uint(0x42F7, 1);
        ebml.uint(0x42F2, 4);
        ebml.uint(0x42F3, 8);
        ebml.string(0x4282, doc_type);
        ebml.uint(0x4287, 4);
        ebml.uint(0x4285, 2);
    });
    writer.bytes()
}

fn info(duration: Option<f64>) -> Vec<u8> {
    let mut writer = Writer::new();
    writer.master(INFO, |info| {
        info.uint(0x2AD7B1, 1_000_000);
        if let Some(duration) = duration {
            info.float(0x4489, duration);
        }
        info.string(0x4D80, "Nativium");
        info.string(0x5741, "Nativium");
    });
    writer.bytes()
}

fn tracks(video: Option<&VideoFormat>, audio: Option<&AudioFormat>) -> Vec<u8> {
    let mut writer = Writer::new();
    writer.master(TRACKS, |tracks| {
        if let Some(video) = video {
            tracks.master(0xAE, |entry| {
                entry.uint(0xD7, 1);
                entry.uint(0x73C5, 1);
                entry.uint(0x83, 1);
                entry.string(
                    0x86,
                    match video.codec {
                        VideoCodec::Vp8 => "V_VP8",
                        VideoCodec::Vp9 => "V_VP9",
                        VideoCodec::H264 => "V_MPEG4/ISO/AVC",
                        VideoCodec::Av1 => "V_AV1",
                    },
                );
                if !video.private.is_empty() {
                    entry.element(0x63A2, &video.private);
                }
                entry.master(0xE0, |details| {
                    details.uint(0xB0, u64::from(video.width));
                    details.uint(0xBA, u64::from(video.height));
                });
            });
        }
        if let Some(audio) = audio {
            tracks.master(0xAE, |entry| {
                let number = if video.is_some() { 2 } else { 1 };
                entry.uint(0xD7, number);
                entry.uint(0x73C5, number);
                entry.uint(0x83, 2);
                match audio.codec {
                    AudioCodec::Opus => {
                        entry.string(0x86, "A_OPUS");
                        entry.uint(0x56AA, crate::OPUS_PRE_SKIP_NS);
                        entry.uint(0x56BB, 80_000_000);
                    }
                    AudioCodec::Pcm => entry.string(0x86, "A_PCM/FLOAT/IEEE"),
                    AudioCodec::Aac => entry.string(0x86, "A_AAC"),
                }
                if !audio.private.is_empty() {
                    entry.element(0x63A2, &audio.private);
                }
                entry.master(0xE1, |details| {
                    details.float(0xB5, f64::from(audio.sample_rate));
                    details.uint(0x9F, u64::from(audio.channels));
                    if audio.codec == AudioCodec::Pcm {
                        details.uint(0x6264, 32);
                    }
                });
            });
        }
    });
    writer.bytes()
}

fn block(track: u64, relative: i16, packet: &Packet) -> Vec<u8> {
    let mut writer = Writer::new();
    let mut body = Vec::with_capacity(packet.data.len() + 4);
    body.push(0x80 | track as u8);
    body.extend_from_slice(&relative.to_be_bytes());
    body.push(if packet.key { 0x80 } else { 0 });
    body.extend_from_slice(&packet.data);
    writer.element(0xA3, &body);
    writer.bytes()
}

struct Cluster {
    start_ms: i64,
    body: Vec<u8>,
    key: bool,
}

pub struct Webm {
    doc_type: &'static str,
    has_video: bool,
    has_audio: bool,
    video: Option<VideoFormat>,
    audio: Option<AudioFormat>,
    seekable: bool,
    pending: Vec<(bool, Packet)>,
    started: bool,
    out: Vec<u8>,
    clusters: Vec<Cluster>,
    cluster: Option<Cluster>,
    last_ms: i64,
}

impl Webm {
    pub fn new(doc_type: &'static str, has_video: bool, has_audio: bool, seekable: bool) -> Self {
        Self {
            doc_type,
            has_video,
            has_audio,
            video: None,
            audio: None,
            seekable,
            pending: Vec::new(),
            started: false,
            out: Vec::new(),
            clusters: Vec::new(),
            cluster: None,
            last_ms: 0,
        }
    }

    pub fn is_started(&self) -> bool {
        self.started
    }

    pub fn video(&mut self, format: &VideoFormat, packet: Packet) {
        if self.video.is_none() {
            self.video = Some(format.clone());
        }
        self.push(true, packet);
    }

    pub fn audio(&mut self, format: &AudioFormat, packet: Packet) {
        if self.audio.is_none() {
            self.audio = Some(format.clone());
        }
        self.push(false, packet);
    }

    fn push(&mut self, is_video: bool, packet: Packet) {
        if self.started {
            self.write(is_video, packet);
            return;
        }
        self.pending.push((is_video, packet));
        let video_ready = !self.has_video || self.video.is_some();
        let audio_ready = !self.has_audio || self.audio.is_some();
        if video_ready && (audio_ready || self.pending.len() > PENDING_LIMIT) {
            self.start();
        }
    }

    fn start(&mut self) {
        self.started = true;
        if !self.seekable {
            self.out.extend_from_slice(&self.live_header());
        }
        for (is_video, packet) in std::mem::take(&mut self.pending) {
            self.write(is_video, packet);
        }
    }

    fn live_header(&self) -> Vec<u8> {
        let mut bytes = header(self.doc_type);
        let mut writer = Writer::new();
        writer.id(SEGMENT);
        writer.size(UNKNOWN);
        bytes.extend_from_slice(&writer.bytes());
        bytes.extend_from_slice(&info(None));
        bytes.extend_from_slice(&tracks(self.video.as_ref(), self.audio.as_ref()));
        bytes
    }

    fn write(&mut self, is_video: bool, packet: Packet) {
        let ms = packet.timestamp_us.div_euclid(1000).max(0);
        let key = packet.key && (is_video || !self.has_video);
        let needs_cluster = match &self.cluster {
            None => true,
            Some(cluster) => {
                key && is_video || ms - cluster.start_ms > CLUSTER_LIMIT_MS || ms < cluster.start_ms
            }
        };
        if needs_cluster {
            self.close_cluster();
            let cluster = Cluster {
                start_ms: ms,
                body: Vec::new(),
                key,
            };
            if !self.seekable {
                let mut writer = Writer::new();
                writer.id(CLUSTER);
                writer.size(UNKNOWN);
                writer.uint(0xE7, ms as u64);
                self.out.extend_from_slice(&writer.bytes());
            }
            self.cluster = Some(cluster);
        }
        let track = if is_video || !self.has_video { 1 } else { 2 };
        let Some(cluster) = self.cluster.as_mut() else {
            return;
        };
        let relative = (ms - cluster.start_ms).clamp(0, i64::from(i16::MAX)) as i16;
        let bytes = block(track, relative, &packet);
        if self.seekable {
            cluster.body.extend_from_slice(&bytes);
        } else {
            self.out.extend_from_slice(&bytes);
        }
        self.last_ms = self.last_ms.max(ms);
    }

    fn close_cluster(&mut self) {
        if let Some(cluster) = self.cluster.take()
            && self.seekable
        {
            self.clusters.push(cluster);
        }
    }

    pub fn take(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.out)
    }

    pub fn disable_seeking(&mut self) {
        if !self.seekable {
            return;
        }
        self.seekable = false;
        if !self.started {
            return;
        }
        self.out.extend_from_slice(&self.live_header());
        let open = self.cluster.take();
        for cluster in std::mem::take(&mut self.clusters)
            .into_iter()
            .chain(open.iter().map(|cluster| Cluster {
                start_ms: cluster.start_ms,
                body: cluster.body.clone(),
                key: cluster.key,
            }))
        {
            let mut writer = Writer::new();
            writer.id(CLUSTER);
            writer.size(UNKNOWN);
            writer.uint(0xE7, cluster.start_ms as u64);
            self.out.extend_from_slice(&writer.bytes());
            self.out.extend_from_slice(&cluster.body);
        }
        if let Some(cluster) = open {
            self.cluster = Some(Cluster {
                start_ms: cluster.start_ms,
                body: Vec::new(),
                key: cluster.key,
            });
        }
    }

    pub fn finish(&mut self, end_us: i64) {
        if !self.started {
            if self.pending.is_empty() {
                return;
            }
            self.start();
        }
        if !self.seekable {
            return;
        }
        self.close_cluster();
        let duration = (end_us as f64 / 1000.0).max(self.last_ms as f64);
        let info = info(Some(duration));
        let tracks = tracks(self.video.as_ref(), self.audio.as_ref());
        let mut clusters = Vec::new();
        let mut positions = Vec::new();
        for cluster in &self.clusters {
            positions.push((cluster.start_ms, clusters.len() as u64, cluster.key));
            let mut writer = Writer::new();
            writer.master(CLUSTER, |inner| {
                inner.uint(0xE7, cluster.start_ms as u64);
                inner.0.extend_from_slice(&cluster.body);
            });
            clusters.extend_from_slice(&writer.bytes());
        }
        let seek_head_size = seek_head(0, 0, 0).len() as u64;
        let info_at = seek_head_size;
        let tracks_at = info_at + info.len() as u64;
        let clusters_at = tracks_at + tracks.len() as u64;
        let cues_at = clusters_at + clusters.len() as u64;
        let mut cues = Writer::new();
        cues.master(CUES, |cues| {
            for (time, offset, key) in &positions {
                if self.has_video && !key {
                    continue;
                }
                cues.master(0xBB, |point| {
                    point.uint(0xB3, *time as u64);
                    point.master(0xB7, |position| {
                        position.uint(0xF7, 1);
                        position.uint(0xF1, clusters_at + offset);
                    });
                });
            }
        });
        let cues = cues.bytes();
        let mut segment = seek_head(info_at, tracks_at, cues_at);
        segment.extend_from_slice(&info);
        segment.extend_from_slice(&tracks);
        segment.extend_from_slice(&clusters);
        segment.extend_from_slice(&cues);
        self.out.extend_from_slice(&header(self.doc_type));
        let mut writer = Writer::new();
        writer.element(SEGMENT, &segment);
        self.out.extend_from_slice(&writer.bytes());
        self.clusters.clear();
    }
}

fn seek_head(info: u64, tracks: u64, cues: u64) -> Vec<u8> {
    let mut writer = Writer::new();
    writer.master(SEEK_HEAD, |head| {
        for (id, position) in [(INFO, info), (TRACKS, tracks), (CUES, cues)] {
            head.master(SEEK, |seek| {
                seek.element(SEEK_ID, &id.to_be_bytes());
                seek.fixed(SEEK_POSITION, position);
            });
        }
    });
    writer.bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_use_the_shortest_marker() {
        let mut writer = Writer::new();
        writer.size(5);
        writer.size(126);
        writer.size(127);
        writer.size(300);
        assert_eq!(writer.bytes(), vec![0x85, 0xFE, 0x40, 0x7F, 0x41, 0x2C]);
    }

    #[test]
    fn ids_keep_their_marker() {
        let mut writer = Writer::new();
        writer.id(EBML);
        writer.id(0xA3);
        assert_eq!(writer.bytes(), vec![0x1A, 0x45, 0xDF, 0xA3, 0xA3]);
    }
}
