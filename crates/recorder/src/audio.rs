use crate::{AudioCodec, AudioEncoder, AudioFormat, Packet};

pub struct Settings {
    pub rate: u32,
    pub channels: u32,
    pub bitrate: u32,
    pub constant: bool,
}

#[derive(Default)]
pub struct Buffer {
    input_rate: u32,
    output_rate: u32,
    channels: u32,
    frame_size: usize,
    start_us: i64,
    emitted: u64,
    position: f64,
    previous: Vec<f32>,
    pending: Vec<f32>,
}

impl Buffer {
    pub fn new(
        input_rate: u32,
        _input_channels: u32,
        output_rate: u32,
        channels: u32,
        frame_size: usize,
        start_us: i64,
    ) -> Self {
        Self {
            input_rate,
            output_rate,
            channels,
            frame_size,
            start_us,
            emitted: 0,
            position: 0.0,
            previous: vec![0.0; channels as usize],
            pending: Vec::new(),
        }
    }

    pub fn push(&mut self, samples: &[i16], input_channels: u32) {
        let channels = self.channels as usize;
        let input_channels = input_channels.max(1) as usize;
        let frames = samples.len() / input_channels;
        let mut converted = Vec::with_capacity(frames * channels);
        for frame in samples.chunks_exact(input_channels) {
            for channel in 0..channels {
                let value = if input_channels == 1 {
                    f32::from(frame[0])
                } else if channels == 1 {
                    frame.iter().map(|&sample| f32::from(sample)).sum::<f32>()
                        / input_channels as f32
                } else {
                    f32::from(frame[channel.min(input_channels - 1)])
                };
                converted.push(value / 32768.0);
            }
        }
        if self.input_rate == self.output_rate || self.input_rate == 0 {
            self.pending.extend_from_slice(&converted);
            return;
        }
        let step = f64::from(self.input_rate) / f64::from(self.output_rate);
        let available = converted.len() / channels;
        while self.position < available as f64 {
            let index = self.position.floor();
            let fraction = (self.position - index) as f32;
            let index = index as isize;
            for channel in 0..channels {
                let sample = |at: isize| {
                    if at < 0 {
                        self.previous[channel]
                    } else {
                        converted[at as usize * channels + channel]
                    }
                };
                let next = if index + 1 < available as isize {
                    sample(index + 1)
                } else {
                    sample(index)
                };
                self.pending
                    .push(sample(index) + (next - sample(index)) * fraction);
            }
            self.position += step;
        }
        self.position -= available as f64;
        if available > 0 {
            self.previous = converted[(available - 1) * channels..].to_vec();
        }
    }

    pub fn next(&mut self) -> Option<(Vec<f32>, i64)> {
        let size = self.frame_size * self.channels as usize;
        if size == 0 || self.pending.len() < size {
            return None;
        }
        let chunk: Vec<f32> = self.pending.drain(..size).collect();
        let at = self.start_us
            + (self.emitted as i128 * 1_000_000 / i128::from(self.output_rate.max(1))) as i64;
        self.emitted += self.frame_size as u64;
        Some((chunk, at))
    }
}

pub struct Pcm {
    rate: u32,
    channels: u32,
}

impl Pcm {
    pub fn new(settings: &Settings) -> Self {
        Self {
            rate: settings.rate,
            channels: settings.channels,
        }
    }
}

impl AudioEncoder for Pcm {
    fn frame_size(&self) -> usize {
        (self.rate / 100).max(1) as usize
    }

    fn encode(&mut self, samples: &[f32], timestamp_us: i64) -> Result<Vec<Packet>, String> {
        let mut data = Vec::with_capacity(samples.len() * 4);
        for sample in samples {
            data.extend_from_slice(&sample.to_le_bytes());
        }
        Ok(vec![Packet {
            data,
            timestamp_us,
            key: true,
        }])
    }

    fn flush(&mut self) -> Result<Vec<Packet>, String> {
        Ok(Vec::new())
    }

    fn format(&self) -> AudioFormat {
        AudioFormat {
            codec: AudioCodec::Pcm,
            sample_rate: self.rate,
            channels: self.channels,
            input_rate: self.rate,
            bitrate: 0,
            private: Vec::new(),
        }
    }
}

pub fn opus_head(channels: u32, input_rate: u32) -> Vec<u8> {
    let mut head = b"OpusHead".to_vec();
    head.push(1);
    head.push(channels as u8);
    head.extend_from_slice(&crate::OPUS_PRE_SKIP.to_le_bytes());
    head.extend_from_slice(&input_rate.to_le_bytes());
    head.extend_from_slice(&0u16.to_le_bytes());
    head.push(0);
    head
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resamples_to_whole_frames_with_timestamps() {
        let mut buffer = Buffer::new(44_100, 1, 48_000, 1, 480, 1_000);
        buffer.push(&vec![1000; 4410], 1);
        let (chunk, at) = buffer.next().expect("a frame");
        assert_eq!(chunk.len(), 480);
        assert_eq!(at, 1_000);
        let (_, at) = buffer.next().expect("a second frame");
        assert_eq!(at, 11_000);
        assert!((chunk[100] - 1000.0 / 32768.0).abs() < 1e-6);
    }
}
