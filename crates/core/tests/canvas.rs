use nativium_core::canvas::{op, run};

fn numbers(bytes: &[u8]) -> Vec<f64> {
    bytes
        .as_chunks::<8>()
        .0
        .iter()
        .map(|chunk| f64::from_le_bytes(*chunk))
        .collect()
}

fn create(width: f64, height: f64) -> f64 {
    numbers(&run(&[f64::from(op::CREATE), width, height], &[], &[]))[0]
}

fn pixel(id: f64, x: f64, y: f64) -> Vec<u8> {
    run(
        &[
            f64::from(op::TARGET),
            id,
            f64::from(op::GET_IMAGE_DATA),
            x,
            y,
            1.0,
            1.0,
        ],
        &[],
        &[],
    )
}

fn color(r: f64, g: f64, b: f64, a: f64) -> Vec<f64> {
    vec![f64::from(op::STYLE), 0.0, 0.0, r, g, b, a]
}

#[test]
fn fill_rect_writes_unpremultiplied_pixels() {
    let id = create(20.0, 20.0);
    let mut commands = vec![f64::from(op::TARGET), id];
    commands.extend(color(1.0, 0.0, 0.0, 0.5));
    commands.extend([f64::from(op::FILL_RECT), 0.0, 0.0, 10.0, 10.0]);
    run(&commands, &[], &[]);
    assert_eq!(pixel(id, 5.0, 5.0), vec![255, 0, 0, 128]);
    assert_eq!(pixel(id, 15.0, 15.0), vec![0, 0, 0, 0]);
}

#[test]
fn arc_fill_covers_center_only() {
    let id = create(40.0, 40.0);
    let mut commands = vec![f64::from(op::TARGET), id];
    commands.extend(color(0.0, 0.0, 1.0, 1.0));
    commands.extend([
        f64::from(op::BEGIN),
        f64::from(op::ARC),
        20.0,
        20.0,
        10.0,
        0.0,
        std::f64::consts::TAU,
        0.0,
        f64::from(op::FILL),
        0.0,
        0.0,
    ]);
    run(&commands, &[], &[]);
    assert_eq!(pixel(id, 20.0, 20.0), vec![0, 0, 255, 255]);
    assert_eq!(pixel(id, 2.0, 2.0), vec![0, 0, 0, 0]);
}

#[test]
fn transform_and_restore() {
    let id = create(40.0, 40.0);
    let mut commands = vec![f64::from(op::TARGET), id, f64::from(op::SAVE)];
    commands.extend([f64::from(op::TRANSFORM), 1.0, 0.0, 0.0, 1.0, 20.0, 20.0]);
    commands.extend(color(0.0, 1.0, 0.0, 1.0));
    commands.extend([f64::from(op::FILL_RECT), 0.0, 0.0, 5.0, 5.0]);
    commands.push(f64::from(op::RESTORE));
    commands.extend([f64::from(op::FILL_RECT), 0.0, 0.0, 5.0, 5.0]);
    run(&commands, &[], &[]);
    assert_eq!(pixel(id, 22.0, 22.0), vec![0, 255, 0, 255]);
    assert_eq!(pixel(id, 2.0, 2.0), vec![0, 0, 0, 255]);
}

#[test]
fn measure_text_uses_ahem_metrics() {
    let id = create(10.0, 10.0);
    let metrics = numbers(&run(
        &[
            f64::from(op::TARGET),
            id,
            f64::from(op::FONT),
            0.0,
            10.0,
            0.0,
            100.0,
            f64::from(op::MEASURE),
            1.0,
        ],
        &["20px sans-serif", "abc"],
        &[],
    ));
    assert_eq!(metrics.len(), 12);
    assert_eq!(metrics[0], 60.0);
    assert_eq!(metrics[3], 16.0);
    assert_eq!(metrics[4], 4.0);
}

#[test]
fn font_parsing_serializes_like_chromium() {
    let parsed = run(
        &[f64::from(op::PARSE_FONT), 0.0, 10.0],
        &["bold italic condensed 2em  Helvetica, sans-serif"],
        &[],
    );
    assert_eq!(
        String::from_utf8(parsed).unwrap(),
        "italic bold 20px Helvetica, sans-serif\n75"
    );
    assert!(run(&[f64::from(op::PARSE_FONT), 0.0, 10.0], &["nonsense"], &[]).is_empty());
}

#[test]
#[cfg(feature = "codecs")]
fn png_round_trip() {
    let id = create(4.0, 4.0);
    let mut commands = vec![f64::from(op::TARGET), id];
    commands.extend(color(0.0, 0.5, 1.0, 1.0));
    commands.extend([f64::from(op::FILL_RECT), 0.0, 0.0, 4.0, 4.0]);
    commands.extend([f64::from(op::ENCODE), 0.0, 0.0]);
    let png = run(&commands, &[], &[]);
    assert_eq!(&png[1..4], b"PNG");
    let decoded = numbers(&run(&[f64::from(op::DECODE)], &[], &png));
    assert_eq!(decoded[1..], [4.0, 4.0]);
}

#[test]
fn path_data_and_point_in_path() {
    let id = create(40.0, 40.0);
    let inside = run(
        &[
            f64::from(op::TARGET),
            id,
            f64::from(op::SCRATCH),
            f64::from(op::PATH_DATA),
            0.0,
            f64::from(op::SCRATCH_END),
            f64::from(op::IN_PATH),
            15.0,
            15.0,
            0.0,
            1.0,
            f64::from(op::IN_PATH),
            35.0,
            35.0,
            0.0,
            1.0,
        ],
        &["M10 10 h20 v20 h-20 Z"],
        &[],
    );
    assert_eq!(inside, vec![1, 0]);
}
