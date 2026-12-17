use std::sync::RwLock;

type Lookup = Box<dyn Fn(&str) -> bool + Send + Sync>;

static HOST: RwLock<Option<Lookup>> = RwLock::new(None);

pub fn install(lookup: Lookup) {
    if let Ok(mut slot) = HOST.write() {
        *slot = Some(lookup);
    }
}

pub fn exists(name: &str) -> bool {
    if let Ok(slot) = HOST.read()
        && let Some(lookup) = slot.as_ref()
    {
        return lookup(name);
    }
    find(name).is_some()
}

#[cfg(target_os = "android")]
pub fn find(name: &str) -> Option<(String, u32)> {
    use std::collections::HashMap;
    use std::sync::OnceLock;
    static INDEX: OnceLock<HashMap<String, (String, u32)>> = OnceLock::new();
    INDEX
        .get_or_init(|| {
            let mut index = HashMap::new();
            for directory in ["/system/fonts", "/product/fonts"] {
                let Ok(entries) = std::fs::read_dir(directory) else {
                    continue;
                };
                let mut paths: Vec<_> = entries.flatten().map(|entry| entry.path()).collect();
                paths.sort();
                for path in paths {
                    let Ok(mut file) = std::fs::File::open(&path) else {
                        continue;
                    };
                    let mut read = |offset: u64, len: usize| read_at(&mut file, offset, len);
                    for (face, names) in file_names(&mut read) {
                        for name in names {
                            index
                                .entry(name)
                                .or_insert_with(|| (path.to_string_lossy().into_owned(), face));
                        }
                    }
                }
            }
            index
        })
        .get(&fold(name))
        .cloned()
}

#[cfg(not(target_os = "android"))]
pub fn find(_name: &str) -> Option<(String, u32)> {
    None
}

#[cfg(target_os = "android")]
fn read_at(file: &mut std::fs::File, offset: u64, len: usize) -> Option<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};
    file.seek(SeekFrom::Start(offset)).ok()?;
    let mut buffer = vec![0; len];
    file.read_exact(&mut buffer).ok()?;
    Some(buffer)
}

fn fold(name: &str) -> String {
    name.trim().to_lowercase()
}

fn u16_at(data: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(data.get(at..at + 2)?.try_into().ok()?))
}

fn u32_at(data: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(data.get(at..at + 4)?.try_into().ok()?))
}

pub fn file_names(read: &mut impl FnMut(u64, usize) -> Option<Vec<u8>>) -> Vec<(u32, Vec<String>)> {
    let Some(head) = read(0, 12) else {
        return Vec::new();
    };
    let offsets = if head.get(..4) == Some(b"ttcf") {
        let count = u32_at(&head, 8).unwrap_or(0).min(256) as usize;
        let Some(list) = read(12, count * 4) else {
            return Vec::new();
        };
        (0..count)
            .filter_map(|face| u32_at(&list, face * 4))
            .collect()
    } else {
        vec![0]
    };
    let mut faces = Vec::new();
    for (face, offset) in offsets.into_iter().enumerate() {
        if let Some(names) = face_names(read, u64::from(offset)) {
            faces.push((face as u32, names));
        }
    }
    faces
}

fn face_names(
    read: &mut impl FnMut(u64, usize) -> Option<Vec<u8>>,
    offset: u64,
) -> Option<Vec<String>> {
    let header = read(offset, 12)?;
    let tables = usize::from(u16_at(&header, 4)?);
    let directory = read(offset + 12, tables * 16)?;
    let entry =
        (0..tables).find(|table| directory.get(table * 16..table * 16 + 4) == Some(b"name"))?;
    let start = u32_at(&directory, entry * 16 + 8)?;
    let len = u32_at(&directory, entry * 16 + 12)?;
    let data = read(u64::from(start), len as usize)?;
    let table = ttf_parser::name::Table::parse(&data)?;
    let mut names: Vec<String> = Vec::new();
    for record in table.names {
        if record.name_id != ttf_parser::name_id::FULL_NAME
            && record.name_id != ttf_parser::name_id::POST_SCRIPT_NAME
        {
            continue;
        }
        let Some(text) = record.to_string() else {
            continue;
        };
        let folded = fold(&text);
        if !folded.is_empty() && !names.contains(&folded) {
            names.push(folded);
        }
    }
    Some(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn name_record(id: u16, text: &str, offset: usize) -> (Vec<u8>, Vec<u8>) {
        let encoded: Vec<u8> = text.encode_utf16().flat_map(u16::to_be_bytes).collect();
        let mut record = Vec::new();
        for value in [3, 1, 0x409, id, encoded.len() as u16, offset as u16] {
            record.extend(u16::to_be_bytes(value));
        }
        (record, encoded)
    }

    fn font(full: &str, postscript: &str) -> Vec<u8> {
        let (first, first_text) = name_record(4, full, 0);
        let (second, second_text) = name_record(6, postscript, first_text.len());
        let mut name = Vec::new();
        for value in [0_u16, 2, 6 + 24] {
            name.extend(value.to_be_bytes());
        }
        name.extend(first);
        name.extend(second);
        name.extend(first_text);
        name.extend(second_text);
        let mut data = Vec::new();
        data.extend(0x0001_0000_u32.to_be_bytes());
        for value in [1_u16, 16, 0, 0] {
            data.extend(value.to_be_bytes());
        }
        data.extend(b"name");
        data.extend(0_u32.to_be_bytes());
        data.extend(28_u32.to_be_bytes());
        data.extend((name.len() as u32).to_be_bytes());
        data.extend(name);
        data
    }

    #[test]
    fn reads_full_and_postscript_names_folded() {
        let data = font("Probe Sans Bold", "ProbeSans-Bold");
        let mut read = |offset: u64, len: usize| {
            data.get(offset as usize..offset as usize + len)
                .map(<[u8]>::to_vec)
        };
        assert_eq!(
            file_names(&mut read),
            vec![(
                0,
                vec!["probe sans bold".to_owned(), "probesans-bold".to_owned()]
            )]
        );
    }

    #[test]
    fn reads_every_face_of_a_collection() {
        let first = font("One", "One-Regular");
        let second = font("Two", "Two-Regular");
        let mut data = Vec::new();
        data.extend(b"ttcf");
        data.extend(0x0001_0000_u32.to_be_bytes());
        data.extend(2_u32.to_be_bytes());
        let base = 20;
        data.extend((base as u32).to_be_bytes());
        data.extend(((base + first.len()) as u32).to_be_bytes());
        let shift = |mut font: Vec<u8>, by: usize| {
            let at = 12 + 8;
            let start = u32_at(&font, at).unwrap_or(0) + by as u32;
            font[at..at + 4].copy_from_slice(&start.to_be_bytes());
            font
        };
        data.extend(shift(first.clone(), base));
        data.extend(shift(second, base + first.len()));
        let mut read = |offset: u64, len: usize| {
            data.get(offset as usize..offset as usize + len)
                .map(<[u8]>::to_vec)
        };
        let faces = file_names(&mut read);
        assert_eq!(
            faces,
            vec![
                (0, vec!["one".to_owned(), "one-regular".to_owned()]),
                (1, vec!["two".to_owned(), "two-regular".to_owned()]),
            ]
        );
        assert!(!exists("One"));
    }
}
