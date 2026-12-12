pub(crate) struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    pub fn new(bytes: &'a [u8]) -> Reader<'a> {
        Reader { bytes, at: 0 }
    }

    pub fn f64(&mut self) -> f64 {
        let Some(chunk) = self.bytes.get(self.at..self.at + 8) else {
            return 0.0;
        };
        self.at += 8;
        f64::from_le_bytes(chunk.try_into().unwrap_or_default())
    }

    pub fn u32(&mut self) -> u32 {
        let value = self.f64();
        if value >= f64::from(u32::MAX) {
            u32::MAX
        } else if value <= 0.0 {
            0
        } else {
            value as u32
        }
    }

    pub fn i32(&mut self) -> i32 {
        self.f64() as i32
    }

    pub fn f32(&mut self) -> f32 {
        self.f64() as f32
    }

    pub fn u64(&mut self) -> u64 {
        let value = self.f64();
        if value < 0.0 { u64::MAX } else { value as u64 }
    }

    pub fn usize(&mut self) -> usize {
        let value = self.f64();
        if value < 0.0 {
            usize::MAX
        } else {
            value as usize
        }
    }

    pub fn bool(&mut self) -> u32 {
        u32::from(self.f64() != 0.0)
    }

    pub fn str(&mut self) -> &'a str {
        let length = self.usize();
        let start = self.at;
        let end = start.saturating_add(length).min(self.bytes.len());
        self.at = start + length.div_ceil(8) * 8;
        core::str::from_utf8(&self.bytes[start..end]).unwrap_or_default()
    }
}

#[derive(Default)]
pub(crate) struct Writer {
    bytes: Vec<u8>,
}

impl Writer {
    pub fn f64(&mut self, value: f64) {
        self.bytes.extend_from_slice(&value.to_le_bytes());
    }

    pub fn str(&mut self, text: &str) {
        self.f64(text.len() as f64);
        self.bytes.extend_from_slice(text.as_bytes());
        let padding = text.len().div_ceil(8) * 8 - text.len();
        self.bytes.extend(core::iter::repeat_n(0, padding));
    }

    pub fn drain_into(&mut self, out: &mut [u8]) -> usize {
        let length = self.bytes.len();
        if length <= out.len() {
            out[..length].copy_from_slice(&self.bytes);
            self.bytes.clear();
        }
        length
    }

    pub fn copy_into(&self, out: &mut [u8]) -> usize {
        let length = self.bytes.len().min(out.len());
        out[..length].copy_from_slice(&self.bytes[..length]);
        self.bytes.len()
    }
}
