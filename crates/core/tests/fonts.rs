use nativium_core::font::coverage;

fn u16s(out: &mut Vec<u8>, values: &[u16]) {
    for value in values {
        out.extend(value.to_be_bytes());
    }
}

fn u32s(out: &mut Vec<u8>, values: &[u32]) {
    for value in values {
        out.extend(value.to_be_bytes());
    }
}

fn font(subtables: &[(u16, u16, Vec<u8>)]) -> Vec<u8> {
    let mut cmap = Vec::new();
    u16s(&mut cmap, &[0, subtables.len() as u16]);
    let mut offset = 4 + 8 * subtables.len() as u32;
    for (platform, encoding, data) in subtables {
        u16s(&mut cmap, &[*platform, *encoding]);
        u32s(&mut cmap, &[offset]);
        offset += data.len() as u32;
    }
    for (_, _, data) in subtables {
        cmap.extend(data);
    }
    let mut out = Vec::new();
    u32s(&mut out, &[0x0001_0000]);
    u16s(&mut out, &[1, 16, 0, 0]);
    out.extend(b"cmap");
    u32s(&mut out, &[0, 28, cmap.len() as u32]);
    out.extend(cmap);
    out
}

fn format0(mapped: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    u16s(&mut out, &[0, 262, 0]);
    let mut glyphs = [0u8; 256];
    for (index, &code) in mapped.iter().enumerate() {
        glyphs[usize::from(code)] = index as u8 + 1;
    }
    out.extend(glyphs);
    out
}

fn format4(segments: &[(u16, u16)]) -> Vec<u8> {
    let mut all = segments.to_vec();
    all.push((0xFFFF, 0xFFFF));
    let count = all.len() as u16;
    let mut out = Vec::new();
    u16s(&mut out, &[4, 16 + 8 * count, 0, count * 2, 0, 0, 0]);
    u16s(
        &mut out,
        &all.iter().map(|segment| segment.1).collect::<Vec<_>>(),
    );
    u16s(&mut out, &[0]);
    u16s(
        &mut out,
        &all.iter().map(|segment| segment.0).collect::<Vec<_>>(),
    );
    let deltas: Vec<u16> = all
        .iter()
        .map(|segment| 1u16.wrapping_sub(segment.0))
        .collect();
    u16s(&mut out, &deltas);
    u16s(&mut out, &vec![0; all.len()]);
    out
}

fn format6(first: u16, glyphs: &[u16]) -> Vec<u8> {
    let mut out = Vec::new();
    u16s(
        &mut out,
        &[
            6,
            10 + 2 * glyphs.len() as u16,
            0,
            first,
            glyphs.len() as u16,
        ],
    );
    u16s(&mut out, glyphs);
    out
}

fn format10(first: u32, glyphs: &[u16]) -> Vec<u8> {
    let mut out = Vec::new();
    u16s(&mut out, &[10, 0]);
    u32s(
        &mut out,
        &[20 + 2 * glyphs.len() as u32, 0, first, glyphs.len() as u32],
    );
    u16s(&mut out, glyphs);
    out
}

fn groups(format: u16, groups: &[(u32, u32)]) -> Vec<u8> {
    let mut out = Vec::new();
    u16s(&mut out, &[format, 0]);
    u32s(
        &mut out,
        &[16 + 12 * groups.len() as u32, 0, groups.len() as u32],
    );
    for &(start, end) in groups {
        u32s(&mut out, &[start, end, 1]);
    }
    out
}

fn format14() -> Vec<u8> {
    let mut out = Vec::new();
    u16s(&mut out, &[14]);
    u32s(&mut out, &[10, 0]);
    out
}

#[test]
fn coverage_reads_segment_tables() {
    let data = font(&[(3, 1, format4(&[(0x41, 0x43), (0x3B1, 0x3B2)]))]);
    assert_eq!(coverage(&data), Some(vec![[0x41, 0x43], [0x3B1, 0x3B2]]));
}

#[test]
fn coverage_reads_byte_and_trimmed_tables() {
    let data = font(&[(0, 3, format0(b"ab")), (3, 1, format6(0x100, &[0, 3, 4]))]);
    assert_eq!(coverage(&data), Some(vec![[0x61, 0x62], [0x101, 0x102]]));
}

#[test]
fn coverage_reads_trimmed_arrays_and_group_tables() {
    let data = font(&[
        (0, 4, format10(0x1F600, &[5, 0, 6])),
        (3, 10, groups(12, &[(0x20, 0x22)])),
        (0, 6, groups(13, &[(0x10000, 0x10003)])),
    ]);
    assert_eq!(
        coverage(&data),
        Some(vec![
            [0x20, 0x22],
            [0x10000, 0x10003],
            [0x1F600, 0x1F600],
            [0x1F602, 0x1F602]
        ])
    );
}

#[test]
fn coverage_counts_variation_selectors_for_fonts_with_sequences() {
    let data = font(&[(3, 1, format4(&[(0x263A, 0x263A)])), (0, 5, format14())]);
    assert_eq!(
        coverage(&data),
        Some(vec![[0x263A, 0x263A], [0xFE00, 0xFE0F], [0xE0100, 0xE01EF]])
    );
}

#[test]
fn coverage_maps_symbol_and_mac_roman_tables() {
    let symbol = font(&[(3, 0, format4(&[(0xF041, 0xF042)]))]);
    assert_eq!(
        coverage(&symbol),
        Some(vec![[0x41, 0x42], [0xF041, 0xF042]])
    );
    let roman = font(&[(1, 0, format0(&[0x41, 0x80, 0xDB]))]);
    assert_eq!(
        coverage(&roman),
        Some(vec![[0x41, 0x41], [0xC4, 0xC4], [0x20AC, 0x20AC]])
    );
}

#[test]
fn coverage_is_unknown_without_a_cmap() {
    assert_eq!(coverage(b"not a font"), None);
}
