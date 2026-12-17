use std::collections::HashMap;
use std::sync::{Arc, Mutex};

pub const SCHEME: &str = "nativium-font:";

struct Store {
    next: u64,
    faces: HashMap<u64, Option<Arc<[u8]>>>,
}

static STORE: Mutex<Option<Store>> = Mutex::new(None);

fn with<R>(body: impl FnOnce(&mut Store) -> R) -> R {
    let mut guard = STORE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    body(guard.get_or_insert_with(|| Store {
        next: 0,
        faces: HashMap::new(),
    }))
}

pub fn sanitize(bytes: &[u8]) -> Option<Vec<u8>> {
    let decoded = match bytes.get(..4) {
        Some(b"wOFF") => wuff::decompress_woff1(bytes).ok()?,
        Some(b"wOF2") => wuff::decompress_woff2(bytes).ok()?,
        _ => bytes.to_vec(),
    };
    let face = ttf_parser::Face::parse(&decoded, 0).ok()?;
    let has = |tag: &[u8; 4]| {
        face.raw_face()
            .table(ttf_parser::Tag::from_bytes(tag))
            .is_some()
    };
    let outlines = has(b"glyf") || has(b"CFF ") || has(b"CFF2");
    (has(b"cmap") && outlines).then_some(decoded)
}

pub fn store(bytes: &[u8]) -> u64 {
    let Some(data) = sanitize(bytes) else {
        return 0;
    };
    insert(Some(Arc::from(data)))
}

pub fn reserve() -> u64 {
    insert(None)
}

fn insert(data: Option<Arc<[u8]>>) -> u64 {
    with(|store| {
        store.next += 1;
        store.faces.insert(store.next, data);
        store.next
    })
}

pub fn release(id: u64) {
    with(|store| store.faces.remove(&id));
}

pub fn id(url: &str) -> Option<u64> {
    url.strip_prefix(SCHEME)?.parse().ok()
}

pub fn data(url: &str) -> Option<Arc<[u8]>> {
    let id = id(url)?;
    with(|store| store.faces.get(&id).cloned().flatten())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_valid_fonts_and_refuses_others() {
        assert_eq!(store(&[1, 2, 3, 4]), 0);
        let pending = reserve();
        let url = format!("{SCHEME}{pending}");
        assert!(id(&url).is_some());
        assert!(data(&url).is_none());
        release(pending);
        assert!(id("https://app.test/font.woff2").is_none());
    }
}
