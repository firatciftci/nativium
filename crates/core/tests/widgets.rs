use nativium_core::layout::Frame;
use nativium_core::paint::{Image, Size};
use nativium_core::style::{ComputedStyle, Env, Profile};
use nativium_core::text::Ahem;
use nativium_core::tree::{BODY, Pseudo};
use nativium_core::values::{ColorValue, Rgba};
use nativium_core::{Core, op};

struct Builder {
    words: Vec<u32>,
    strings: Vec<String>,
    next: u32,
}

impl Builder {
    fn new() -> Self {
        Self {
            words: Vec::new(),
            strings: Vec::new(),
            next: 2,
        }
    }

    fn string(&mut self, value: &str) -> u32 {
        self.strings.push(value.to_owned());
        (self.strings.len() - 1) as u32
    }

    fn element(&mut self, tag: &str, attrs: &[(&str, &str)]) -> u32 {
        let id = self.next;
        self.next += 1;
        let tag = self.string(tag);
        self.words.extend([op::CREATE_ELEMENT, id, tag]);
        for (name, value) in attrs {
            let (name, value) = (self.string(name), self.string(value));
            self.words.extend([op::SET_ATTR, id, name, value]);
        }
        self.words.extend([op::INSERT, BODY, id, op::NONE]);
        id
    }

    fn core(&self) -> Core {
        let mut core = Core::new(Box::new(Ahem));
        core.set_env(Env {
            width: 400.0,
            height: 800.0,
            ..Env::default()
        });
        core.apply(&self.words, &self.strings).expect("ops apply");
        core
    }
}

fn set(core: &mut Core, id: u32, name: &str, value: &str) {
    let strings = vec![name.to_owned(), value.to_owned()];
    core.apply(&[op::SET_ATTR, id, 0, 1], &strings)
        .expect("ops apply");
}

fn part(core: &mut Core, id: u32, pseudo: Pseudo) -> Option<u32> {
    core.frame(id);
    core.tree().pseudo(id, pseudo)
}

fn local(core: &mut Core, id: u32, pseudo: Pseudo) -> [f32; 4] {
    let host = core.absolute_frame(id).expect("host frame");
    let node = part(core, id, pseudo).expect("part");
    let Frame {
        x,
        y,
        width,
        height,
    } = core.absolute_frame(node).expect("part frame");
    [x - host.x, y - host.y, width, height]
}

fn style(core: &mut Core, id: u32, pseudo: Pseudo) -> ComputedStyle {
    let node = part(core, id, pseudo).expect("part");
    core.style(node).expect("part style").clone()
}

fn rgba(color: ColorValue) -> [u8; 4] {
    let ColorValue::Rgba(Rgba { r, g, b, a, .. }) = color else {
        panic!("not a color: {color:?}");
    };
    [r, g, b, a].map(|channel| (channel * 255.0).round() as u8)
}

fn fill(style: &ComputedStyle, basis: f32) -> ([u8; 4], f32, bool) {
    let Image::Gradient(gradient) = &style.paint.images[0] else {
        panic!("no value layer");
    };
    let Size::Explicit(Some(width), _) = style.paint.sizes[0] else {
        panic!("no value width");
    };
    let color = gradient.stops[0].color.expect("stop color");
    (
        rgba(color),
        width.resolve(basis),
        style.paint.positions[0][0].pct > 0.0,
    )
}

fn close(actual: f32, expected: f32) -> bool {
    (actual - expected).abs() < 0.01
}

#[test]
fn range_paints_no_box_of_its_own() {
    let mut b = Builder::new();
    let range = b.element(
        "input",
        &[
            ("type", "range"),
            ("style", "background: blue; border: 2px solid green"),
        ],
    );
    let plain = b.element("input", &[("type", "range"), ("style", "appearance: none")]);
    let mut core = b.core();
    core.frame(range);
    let themed = core.computed(range).expect("style").clone();
    let look = core.theme(range, &themed, [133.0, 20.0]).expect("look");
    assert_eq!(look.fill, Rgba::TRANSPARENT);
    assert_eq!(look.border, None);
    let bare = core.computed(plain).expect("style").clone();
    assert!(core.theme(plain, &bare, [129.0, 16.0]).is_none());
}

#[test]
fn range_draws_chromium_track_value_and_thumb() {
    let mut b = Builder::new();
    let range = b.element("input", &[("type", "range")]);
    let mut core = b.core();
    let host = core.absolute_frame(range).expect("frame");
    assert_eq!((host.width, host.height), (129.0, 16.0));
    assert_eq!(
        local(&mut core, range, Pseudo::Before),
        [1.0, 4.0, 127.0, 8.0]
    );
    assert_eq!(
        local(&mut core, range, Pseudo::After),
        [57.0, 0.5, 15.0, 15.0]
    );
    let track = style(&mut core, range, Pseudo::Before);
    assert_eq!(rgba(track.background_color), [239, 239, 239, 255]);
    assert_eq!(rgba(track.border_color[0]), [118, 118, 118, 128]);
    assert_eq!(track.border_width, [1.0; 4]);
    let (color, width, from_end) = fill(&track, 127.0);
    assert_eq!(color, [0, 117, 255, 255]);
    assert!(close(width, 59.5), "{width}");
    assert!(!from_end);
    let thumb = style(&mut core, range, Pseudo::After);
    assert_eq!(rgba(thumb.background_color), [0, 117, 255, 255]);
    assert!(core.pseudo_node(range, "::before").is_none());
}

#[test]
fn range_follows_value_step_direction_and_size() {
    let mut b = Builder::new();
    let stepped = b.element(
        "input",
        &[
            ("type", "range"),
            ("max", "10"),
            ("step", "3"),
            ("value", "10"),
        ],
    );
    let rtl = b.element(
        "input",
        &[("type", "range"), ("value", "20"), ("dir", "rtl")],
    );
    let sized = b.element(
        "input",
        &[
            ("type", "range"),
            ("style", "width: 200px; height: 30px; padding: 0 5px"),
        ],
    );
    let mut core = b.core();
    let thumb = local(&mut core, stepped, Pseudo::After);
    assert!(close(thumb[0], 0.9 * 113.0 + 0.5), "{thumb:?}");
    let thumb = local(&mut core, rtl, Pseudo::After);
    assert!(close(thumb[0], 0.8 * 113.0 + 0.5), "{thumb:?}");
    let (_, width, from_end) = fill(&style(&mut core, rtl, Pseudo::Before), 127.0);
    assert!(close(width, 33.6), "{width}");
    assert!(from_end);
    assert_eq!(
        local(&mut core, sized, Pseudo::Before),
        [1.0, 11.0, 208.0, 8.0]
    );
    assert_eq!(
        local(&mut core, sized, Pseudo::After),
        [97.5, 7.5, 15.0, 15.0]
    );
    let (_, width, _) = fill(&style(&mut core, sized, Pseudo::Before), 208.0);
    assert!(close(width, 100.0), "{width}");
    set(&mut core, stepped, "value", "0");
    let thumb = local(&mut core, stepped, Pseudo::After);
    assert!(close(thumb[0], 0.5), "{thumb:?}");
}

#[test]
fn range_colors_follow_accent_disabled_and_appearance() {
    let mut b = Builder::new();
    let accent = b.element(
        "input",
        &[("type", "range"), ("style", "accent-color: red")],
    );
    let disabled = b.element(
        "input",
        &[
            ("type", "range"),
            ("disabled", ""),
            ("style", "accent-color: red"),
        ],
    );
    let bare = b.element("input", &[("type", "range"), ("style", "appearance: none")]);
    let mut core = b.core();
    let track = style(&mut core, accent, Pseudo::Before);
    assert_eq!(fill(&track, 127.0).0, [255, 0, 0, 255]);
    let thumb = style(&mut core, accent, Pseudo::After);
    assert_eq!(rgba(thumb.background_color), [255, 0, 0, 255]);
    let track = style(&mut core, disabled, Pseudo::Before);
    assert_eq!(rgba(track.background_color), [239, 239, 239, 77]);
    assert_eq!(rgba(track.border_color[0]), [118, 118, 118, 77]);
    assert_eq!(fill(&track, 127.0).0, [203, 203, 203, 255]);
    let thumb = style(&mut core, disabled, Pseudo::After);
    assert_eq!(rgba(thumb.background_color), [203, 203, 203, 255]);
    let track = style(&mut core, bare, Pseudo::Before);
    assert_eq!([0, 1, 2, 3].map(|side| track.border(side)), [0.0; 4]);
    assert!(!track.paint.has_background_image());
    let thumb = style(&mut core, bare, Pseudo::After);
    assert_eq!(rgba(thumb.background_color), [0, 117, 255, 255]);
}

#[test]
fn color_input_draws_a_swatch_of_its_value() {
    let mut b = Builder::new();
    let plain = b.element("input", &[("type", "color")]);
    let orange = b.element("input", &[("type", "color"), ("value", "#FF8800")]);
    let mut core = b.core();
    let host = core.absolute_frame(plain).expect("frame");
    assert_eq!((host.width, host.height), (50.0, 27.0));
    assert_eq!(
        local(&mut core, plain, Pseudo::Before),
        [5.0, 6.0, 40.0, 15.0]
    );
    let swatch = style(&mut core, plain, Pseudo::Before);
    assert_eq!(rgba(swatch.background_color), [0, 0, 0, 255]);
    assert_eq!(rgba(swatch.border_color[0]), [119, 119, 119, 255]);
    let swatch = style(&mut core, orange, Pseudo::Before);
    assert_eq!(rgba(swatch.background_color), [255, 136, 0, 255]);
}

#[test]
fn meter_picks_its_region_color_and_width() {
    let mut b = Builder::new();
    let optimum = b.element("meter", &[("value", "0.6")]);
    let middle = b.element(
        "meter",
        &[
            ("value", "5"),
            ("min", "2"),
            ("max", "8"),
            ("low", "3"),
            ("high", "7"),
        ],
    );
    let worse = b.element(
        "meter",
        &[
            ("value", "0.1"),
            ("low", "0.3"),
            ("high", "0.7"),
            ("optimum", "0.9"),
        ],
    );
    let sub = b.element(
        "meter",
        &[
            ("value", "0.5"),
            ("low", "0.3"),
            ("high", "0.7"),
            ("optimum", "0.9"),
        ],
    );
    let mut core = b.core();
    assert_eq!(
        local(&mut core, optimum, Pseudo::Before),
        [0.0, 4.0, 80.0, 8.0]
    );
    let bar = style(&mut core, optimum, Pseudo::Before);
    assert_eq!(rgba(bar.background_color), [239, 239, 239, 255]);
    assert_eq!(rgba(bar.border_color[0]), [118, 118, 118, 77]);
    let (color, width, _) = fill(&bar, 78.0);
    assert_eq!(color, [16, 124, 16, 255]);
    assert!(close(width, 46.8), "{width}");
    let (color, width, _) = fill(&style(&mut core, middle, Pseudo::Before), 78.0);
    assert_eq!(color, [16, 124, 16, 255]);
    assert!(close(width, 39.0), "{width}");
    assert_eq!(
        fill(&style(&mut core, worse, Pseudo::Before), 78.0).0,
        [216, 59, 1, 255]
    );
    assert_eq!(
        fill(&style(&mut core, sub, Pseudo::Before), 78.0).0,
        [255, 185, 0, 255]
    );
}

#[test]
fn progress_fills_with_accent_and_animates_when_indeterminate() {
    let mut b = Builder::new();
    let determinate = b.element("progress", &[("value", "0.3")]);
    let busy = b.element("progress", &[]);
    let bare = b.element(
        "progress",
        &[("value", "3"), ("max", "4"), ("style", "appearance: none")],
    );
    let mut core = b.core();
    assert_eq!(
        local(&mut core, determinate, Pseudo::Before),
        [0.0, 4.0, 160.0, 8.0]
    );
    let bar = style(&mut core, determinate, Pseudo::Before);
    assert_eq!(rgba(bar.border_color[0]), [118, 118, 118, 128]);
    let (color, width, _) = fill(&bar, 160.0);
    assert_eq!(color, [0, 117, 255, 255]);
    assert!(close(width, 48.0), "{width}");
    assert!(part(&mut core, determinate, Pseudo::After).is_none());
    assert!(
        !style(&mut core, busy, Pseudo::Before)
            .paint
            .has_background_image()
    );
    assert_eq!(local(&mut core, busy, Pseudo::After), [0.0, 4.0, 32.0, 8.0]);
    assert!(core.animating());
    core.tick(375.0);
    let pill = local(&mut core, busy, Pseudo::After);
    assert!(close(pill[0], 0.3 * 128.0), "{pill:?}");
    core.tick(1875.0);
    let pill = local(&mut core, busy, Pseudo::After);
    assert!(close(pill[0], 0.5 * 128.0), "{pill:?}");
    assert_eq!(
        local(&mut core, bare, Pseudo::Before),
        [0.0, 0.0, 160.0, 16.0]
    );
    let bar = style(&mut core, bare, Pseudo::Before);
    assert_eq!(rgba(bar.background_color), [128, 128, 128, 255]);
    let (color, width, _) = fill(&bar, 160.0);
    assert_eq!(color, [0, 128, 0, 255]);
    assert!(close(width, 120.0), "{width}");
    set(&mut core, busy, "value", "1");
    assert!(part(&mut core, busy, Pseudo::After).is_none());
    assert!(!core.animating());
}

#[test]
fn ios_gauges_are_drawn_as_safari_draws_them() {
    let mut b = Builder::new();
    let quarter = b.element("progress", &[("value", "0.25")]);
    let busy = b.element("progress", &[]);
    let empty = b.element("progress", &[("value", "0")]);
    let styled = b.element("progress", &[("value", "0.25"), ("style", "border: 0")]);
    let mirrored = b.element("progress", &[("value", "0.25"), ("dir", "rtl")]);
    let good = b.element("meter", &[("value", "0.75")]);
    let bad = b.element(
        "meter",
        &[
            ("value", "0.2"),
            ("low", "0.4"),
            ("high", "0.8"),
            ("optimum", "0.9"),
        ],
    );
    let none = b.element("meter", &[]);
    let mut core = b.core();
    core.set_env(Env {
        profile: Profile::Ios,
        ..core.env()
    });
    assert_eq!(
        local(&mut core, quarter, Pseudo::Before),
        [0.0, 3.0, 160.0, 10.0]
    );
    let track = style(&mut core, quarter, Pseudo::Before);
    assert_eq!(rgba(track.border_color[0]), [255, 255, 255, 255]);
    assert_eq!(rgba(track.background_color), [228, 228, 229, 255]);
    assert_eq!(
        local(&mut core, quarter, Pseudo::After),
        [1.0, 4.0, 39.5, 8.0]
    );
    assert_eq!(
        rgba(style(&mut core, quarter, Pseudo::After).background_color),
        [0, 136, 255, 255]
    );
    assert_eq!(
        local(&mut core, mirrored, Pseudo::After),
        [119.5, 4.0, 39.5, 8.0]
    );
    assert!(part(&mut core, empty, Pseudo::After).is_none());
    assert_eq!(
        rgba(style(&mut core, styled, Pseudo::Before).background_color),
        [128, 128, 128, 255]
    );
    assert_eq!(local(&mut core, busy, Pseudo::After), [1.0, 4.0, 39.5, 8.0]);
    core.tick(501.0);
    let bar = local(&mut core, busy, Pseudo::After);
    assert!(close(bar[0], 1.0 + 0.5 * 118.5), "{bar:?}");
    core.tick(1751.0);
    let bar = local(&mut core, busy, Pseudo::After);
    assert!(close(bar[0], 1.0 + 0.25 * 118.5), "{bar:?}");
    assert_eq!(
        local(&mut core, good, Pseudo::Before),
        [1.0, 1.0, 78.0, 14.0]
    );
    assert_eq!(
        local(&mut core, good, Pseudo::After),
        [-18.5, 1.0, 78.0, 14.0]
    );
    let value = style(&mut core, good, Pseudo::After);
    assert_eq!(rgba(value.background_color), [52, 199, 89, 255]);
    assert!(value.svg.clip_shape.is_some());
    assert_eq!(
        rgba(style(&mut core, bad, Pseudo::After).background_color),
        [255, 56, 60, 255]
    );
    assert!(part(&mut core, none, Pseudo::After).is_none());
}

#[test]
fn image_input_shows_alt_text_until_its_image_loads() {
    let mut b = Builder::new();
    let image = b.element(
        "input",
        &[("type", "image"), ("alt", "Go"), ("src", "a.png")],
    );
    let unnamed = b.element("input", &[("type", "image")]);
    let titled = b.element(
        "input",
        &[("type", "image"), ("title", "Titled"), ("value", "V")],
    );
    let empty = b.element("input", &[("type", "image"), ("alt", "")]);
    let mut core = b.core();
    assert_eq!(
        local(&mut core, image, Pseudo::Before),
        [0.0, 0.0, 16.0, 16.0]
    );
    let alt = part(&mut core, image, Pseudo::After).expect("alt");
    let text = core.tree().children(alt).next().expect("alt text");
    assert!(matches!(
        &core.tree().node(text).kind,
        nativium_core::tree::Kind::Text(text) if text == "Go"
    ));
    let unnamed_alt = part(&mut core, unnamed, Pseudo::After).expect("alt");
    let text = core.tree().children(unnamed_alt).next().expect("alt text");
    assert!(matches!(
        &core.tree().node(text).kind,
        nativium_core::tree::Kind::Text(text) if text == "Submit"
    ));
    let titled_alt = part(&mut core, titled, Pseudo::After).expect("alt");
    let text = core.tree().children(titled_alt).next().expect("alt text");
    assert!(matches!(
        &core.tree().node(text).kind,
        nativium_core::tree::Kind::Text(text) if text == "Titled"
    ));
    let frame = core.absolute_frame(empty).expect("frame");
    assert_eq!((frame.width, frame.height), (0.0, 0.0));
    assert!(part(&mut core, empty, Pseudo::Before).is_none());
    core.apply(&[op::SET_NATURAL_SIZE, image, 30, 20], &[])
        .expect("ops apply");
    assert!(part(&mut core, image, Pseudo::Before).is_none());
    assert!(part(&mut core, image, Pseudo::After).is_none());
    let frame = core.absolute_frame(image).expect("frame");
    assert_eq!((frame.width, frame.height), (30.0, 20.0));
}
