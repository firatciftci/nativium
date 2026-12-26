use nativium_core::ffi::{
    committed_data, sn_commit_changes, sn_commit_free, sn_core_commit, sn_node_data_paint,
};
use nativium_core::style::Env;
use nativium_core::text::Ahem;
use nativium_core::tree::BODY;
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

    fn element(&mut self, parent: u32, tag: &str, attrs: &[(&str, &str)]) -> u32 {
        let id = self.next;
        self.next += 1;
        let tag = self.string(tag);
        self.words.extend([op::CREATE_ELEMENT, id, tag]);
        for (name, value) in attrs {
            let (name, value) = (self.string(name), self.string(value));
            self.words.extend([op::SET_ATTR, id, name, value]);
        }
        self.words.extend([op::INSERT, parent, id, op::NONE]);
        id
    }

    fn text(&mut self, parent: u32, value: &str) -> u32 {
        let id = self.next;
        self.next += 1;
        let text = self.string(value);
        self.words
            .extend([op::CREATE_TEXT, id, text, op::INSERT, parent, id, op::NONE]);
        id
    }

    fn sheet(&mut self, css: &str) {
        let css = self.string(css);
        self.words.extend([op::ADD_SHEET, 1, css]);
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

fn set_attr(core: &mut Core, id: u32, name: &str, value: &str) {
    let strings = vec![name.to_owned(), value.to_owned()];
    core.apply(&[op::SET_ATTR, id, 0, 1], &strings)
        .expect("set attribute");
}

fn value(core: &mut Core, id: u32, name: &str) -> String {
    core.css_value(id, name).unwrap_or_default()
}

#[test]
fn container_queries_follow_the_container_size() {
    let mut b = Builder::new();
    b.sheet(
        ".c { container-type: inline-size; }
         .named { container: card / inline-size; }
         .item { color: red; width: 50cqw; }
         @container (width >= 200px) { .item { color: blue; } }
         @container (min-width: 10rem) and (not (min-width: 300px)) { .item { height: 7px; } }
         @container card (100px <= width < 250px) { .item { margin-left: 3px; } }
         @container other (width > 0) { .item { padding-left: 9px; } }
         @layer x { @media (width > 1px) { @container (width < 120px) { .item { font-size: 20px; } } } }",
    );
    let wide = b.element(BODY, "div", &[("class", "c"), ("style", "width: 220px")]);
    let wide_item = b.element(wide, "div", &[("class", "item")]);
    let narrow = b.element(
        BODY,
        "div",
        &[("class", "named"), ("style", "width: 100px")],
    );
    let narrow_item = b.element(narrow, "div", &[("class", "item")]);
    let mut core = b.core();
    assert_eq!(value(&mut core, wide_item, "color"), "rgb(0, 0, 255)");
    assert_eq!(core.frame(wide_item).map(|f| f.height), Some(7.0));
    assert_eq!(value(&mut core, wide_item, "padding-left"), "0px");
    assert_eq!(core.frame(wide_item).map(|f| f.width), Some(110.0));
    assert_eq!(value(&mut core, narrow_item, "color"), "rgb(255, 0, 0)");
    assert_eq!(value(&mut core, narrow_item, "margin-left"), "3px");
    assert_eq!(value(&mut core, narrow_item, "font-size"), "20px");
    assert_eq!(core.frame(narrow_item).map(|f| f.width), Some(50.0));

    set_attr(&mut core, wide, "style", "width: 150px");
    assert_eq!(value(&mut core, wide_item, "color"), "rgb(255, 0, 0)");
    assert_eq!(core.frame(wide_item).map(|f| f.height), Some(0.0));
    assert_eq!(core.frame(wide_item).map(|f| f.width), Some(75.0));
    set_attr(
        &mut core,
        narrow,
        "style",
        "width: 240px; padding: 0 20px; box-sizing: border-box",
    );
    assert_eq!(value(&mut core, narrow_item, "color"), "rgb(0, 0, 255)");
    assert_eq!(value(&mut core, narrow_item, "margin-left"), "3px");
    assert_eq!(value(&mut core, narrow_item, "font-size"), "16px");
}

#[test]
fn container_queries_pick_a_container_that_supports_the_axis() {
    let mut b = Builder::new();
    b.sheet(
        ".size { container-type: size; width: 300px; height: 100px; }
         .inline { container-type: inline-size; width: 50px; }
         @container (height > 50px) { .item { color: blue; } }
         @container (orientation: landscape) { .item { margin-top: 2px; } }
         @container (aspect-ratio > 2/1) { .item { margin-bottom: 4px; } }
         @container (width < 60px) { .item { margin-right: 5px; } }",
    );
    let size = b.element(BODY, "div", &[("class", "size")]);
    let inline = b.element(size, "div", &[("class", "inline")]);
    let item = b.element(inline, "div", &[("class", "item")]);
    b.text(item, "x");
    let mut core = b.core();
    assert_eq!(value(&mut core, item, "color"), "rgb(0, 0, 255)");
    assert_eq!(value(&mut core, item, "margin-top"), "2px");
    assert_eq!(value(&mut core, item, "margin-bottom"), "4px");
    assert_eq!(value(&mut core, item, "margin-right"), "5px");
    assert_eq!(value(&mut core, size, "container-type"), "size");
    assert_eq!(value(&mut core, inline, "container-name"), "none");
}

#[test]
fn grid_tracks_placement_and_computed_values() {
    let mut b = Builder::new();
    b.sheet(
        ".g { display: grid; width: 300px; grid-template-columns: [a] 100px [b] 1fr 2fr [c]; grid-auto-rows: 10px; }
         .x { grid-column: b / span 2; grid-row: 2; }
         .y { grid-area: 1 / 1 / 3 / 2; }
         .t { grid-template: \"h h\" 20px [m] \"n .\" / 1fr 1fr; grid-row: span 3 / -1; grid-column: x 2 / auto; }",
    );
    let g = b.element(BODY, "div", &[("class", "g")]);
    let x = b.element(g, "div", &[("class", "x")]);
    let y = b.element(g, "div", &[("class", "y")]);
    let t = b.element(BODY, "div", &[("class", "t")]);
    let mut core = b.core();
    assert_eq!(
        core.frame(x).map(|f| (f.x, f.y, f.width, f.height)),
        Some((100.0, 10.0, 200.0, 10.0))
    );
    assert_eq!(core.frame(y).map(|f| (f.x, f.height)), Some((0.0, 20.0)));
    assert_eq!(
        value(&mut core, g, "grid-template-columns"),
        "[a] 100px [b] 66.6562px 133.344px [c]"
    );
    assert_eq!(value(&mut core, g, "grid-template-rows"), "10px 10px");
    assert_eq!(value(&mut core, x, "grid-column-start"), "b");
    assert_eq!(value(&mut core, x, "grid-column-end"), "span 2");
    assert_eq!(value(&mut core, y, "grid-row-end"), "3");
    assert_eq!(
        value(&mut core, t, "grid-template-areas"),
        "\"h h\" \"n .\""
    );
    assert_eq!(value(&mut core, t, "grid-template-rows"), "20px [m] auto");
    assert_eq!(value(&mut core, t, "grid-template-columns"), "1fr 1fr");
    assert_eq!(value(&mut core, t, "grid-row-start"), "span 3");
    assert_eq!(value(&mut core, t, "grid-row-end"), "-1");
    assert_eq!(value(&mut core, t, "grid-column-start"), "2 x");
}

extern "C" fn measure(
    _context: *mut std::ffi::c_void,
    _text: nativium_core::ffi::SnStr,
    font: *const nativium_core::ffi::SnFont,
) -> nativium_core::ffi::SnMeasured {
    let size = unsafe { (*font).size };
    nativium_core::ffi::SnMeasured {
        width: size,
        ascent: size * 0.8,
        descent: size * 0.2,
        line_height: size,
        x_height: size * 0.5,
        avg_char_width: size,
        max_char_width: size * 0.8,
        vertical: 0.0,
        float_ascent: 0.0,
        underline_position: 0.0,
        underline_thickness: 0.0,
        cap_height: 0.0,
        used: [0.0, 0.0],
        typo: [0.0; 2],
    }
}

fn str_of(text: &str) -> nativium_core::ffi::SnStr {
    nativium_core::ffi::SnStr {
        ptr: text.as_ptr(),
        len: text.len(),
    }
}

fn string_of(text: nativium_core::ffi::SnStr) -> String {
    if text.ptr.is_null() {
        return String::new();
    }
    let bytes = unsafe { std::slice::from_raw_parts(text.ptr, text.len) };
    String::from_utf8_lossy(bytes).into_owned()
}

#[test]
fn font_faces_reach_the_host() {
    use nativium_core::ffi::{sn_core_apply, sn_core_font_faces, sn_core_free, sn_core_new};
    let css = "@font-face { font-family: \"Inter Var\"; src: local(Inter), url(/fonts/inter.woff2) format(\"woff2\"), url('inter.ttf') format(truetype); font-weight: 100 900; font-style: oblique 0deg 10deg; font-stretch: 75% 125%; unicode-range: U+0000-00FF, U+0131, U+4??; font-display: swap; }
               @font-face { font-family: Mono; src: url(mono.ttf); }
               @font-face { src: url(missing-family.ttf); }";
    let strings = [str_of(css)];
    let words = [op::ADD_SHEET, 1, 0];
    unsafe {
        let core = sn_core_new(std::ptr::null_mut(), measure, None);
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            1
        ));
        let faces = sn_core_font_faces(core);
        assert_eq!((faces.count, faces.generation), (2, 1));
        let all = std::slice::from_raw_parts(faces.faces, faces.count);
        let inter = all[0];
        assert_eq!(string_of(inter.family), "Inter Var");
        let sources = std::slice::from_raw_parts(inter.sources, inter.source_count);
        let described: Vec<(String, String, bool)> = sources
            .iter()
            .map(|s| (string_of(s.url), string_of(s.format), s.local))
            .collect();
        assert_eq!(
            described,
            vec![
                ("Inter".to_owned(), String::new(), true),
                ("/fonts/inter.woff2".to_owned(), "woff2".to_owned(), false),
                ("inter.ttf".to_owned(), "truetype".to_owned(), false),
            ]
        );
        assert_eq!(inter.weight, [100.0, 900.0]);
        assert_eq!((inter.style, inter.oblique), (2, [0.0, 10.0]));
        assert_eq!(inter.stretch, [75.0, 125.0]);
        assert_eq!(inter.display, 2);
        let ranges = std::slice::from_raw_parts(inter.ranges, inter.range_count * 2);
        assert_eq!(ranges, &[0, 0xFF, 0x131, 0x131, 0x400, 0x4FF]);
        let mono = all[1];
        assert_eq!(string_of(mono.family), "Mono");
        assert_eq!(mono.weight, [400.0, 400.0]);
        let ranges = std::slice::from_raw_parts(mono.ranges, mono.range_count * 2);
        assert_eq!(ranges, &[0, 0x10FFFF]);
        sn_core_free(core);
    }
}

fn close(actual: f32, expected: f32) -> bool {
    (actual - expected).abs() < 1e-3
}

#[test]
fn transforms_move_rects_and_hit_testing_follows_paint_order() {
    let mut b = Builder::new();
    b.sheet(
        "body { margin: 0; }
         .spin { width: 100px; height: 20px; transform: rotate(90deg); }
         .parts { width: 100px; height: 20px; translate: 10px 50%; scale: 2; transform-origin: 0 0; }
         .stack { position: relative; height: 50px; }
         .stack > div { position: absolute; top: 0; left: 0; width: 50px; height: 50px; }
         .top { z-index: 2; }
         .bottom { z-index: 1; }
         .ghost { z-index: 3; pointer-events: none; }
         .hidden { z-index: 4; visibility: hidden; }",
    );
    let spin = b.element(BODY, "div", &[("class", "spin")]);
    let parts = b.element(BODY, "div", &[("class", "parts")]);
    let stack = b.element(BODY, "div", &[("class", "stack")]);
    let top = b.element(stack, "div", &[("class", "top")]);
    let bottom = b.element(stack, "div", &[("class", "bottom")]);
    let ghost = b.element(stack, "div", &[("class", "ghost")]);
    let hidden = b.element(stack, "div", &[("class", "hidden")]);
    let mut core = b.core();
    let rect = core.absolute_frame(spin).expect("spin rect");
    assert!(close(rect.x, 40.0) && close(rect.y, -40.0));
    assert!(close(rect.width, 20.0) && close(rect.height, 100.0));
    let rect = core.absolute_frame(parts).expect("parts rect");
    assert!(close(rect.x, 10.0) && close(rect.y, 30.0));
    assert!(close(rect.width, 200.0) && close(rect.height, 40.0));
    assert_eq!(
        value(&mut core, spin, "transform"),
        "matrix(0, 1, -1, 0, 0, 0)"
    );
    assert_eq!(value(&mut core, spin, "transform-origin"), "50px 10px");
    assert_eq!(value(&mut core, parts, "translate"), "10px 50%");
    assert_eq!(value(&mut core, parts, "scale"), "2");
    assert_eq!(core.hit_test(45.0, 5.0), Some(spin));
    assert_eq!(core.hit_test(150.0, 35.0), Some(parts));
    assert_eq!(core.hit_test(150.0, 50.0), Some(stack));
    assert_eq!(core.hit_test(10.0, 80.0), Some(top));
    set_attr(&mut core, top, "style", "z-index: 0");
    assert_eq!(core.hit_test(10.0, 80.0), Some(bottom));
    set_attr(&mut core, top, "style", "z-index: calc(1 * 5)");
    assert_eq!(value(&mut core, top, "z-index"), "5");
    assert_eq!(core.hit_test(10.0, 80.0), Some(top));
    set_attr(&mut core, top, "style", "z-index: 0");
    set_attr(&mut core, ghost, "style", "pointer-events: auto");
    assert_eq!(core.hit_test(10.0, 80.0), Some(ghost));
    set_attr(&mut core, hidden, "style", "visibility: visible");
    assert_eq!(core.hit_test(10.0, 80.0), Some(hidden));
    assert_eq!(core.hit_test(500.0, 80.0), None);
}

#[test]
fn paint_reaches_the_host() {
    use nativium_core::ffi::{
        SN_EFFECT_BACKGROUND_IMAGES, SN_EFFECT_FILTERS, SN_EFFECT_SHADOWS, sn_core_apply,
        sn_core_free, sn_core_new,
    };
    let css = "body { margin: 0; }
               .card { width: 200px; height: 100px; padding: 10px; color: rgb(255, 0, 0);
                 box-shadow: 0 1px 2px rgb(0 0 0 / 0.5), inset 0 0 0 1px currentcolor;
                 background: linear-gradient(to right, red, 25%, blue 50%, green) 0 0 / 50% 100% no-repeat content-box, radial-gradient(circle closest-side at 20px 30px, red, blue) padding-box;
                 filter: blur(2px) drop-shadow(0 0 3px currentcolor);
                 outline: 2px dashed blue; outline-offset: 3px;
                 transform: translateX(10px); position: relative; z-index: 3; overscroll-behavior: contain none; }";
    let strings = [str_of(css), str_of("div"), str_of("class"), str_of("card")];
    let card = 2;
    let words = [
        op::ADD_SHEET,
        1,
        0,
        op::CREATE_ELEMENT,
        card,
        1,
        op::SET_ATTR,
        card,
        2,
        3,
        op::INSERT,
        BODY,
        card,
        op::NONE,
    ];
    unsafe {
        let core = sn_core_new(std::ptr::null_mut(), measure, None);
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            strings.len()
        ));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let node = nodes
            .iter()
            .find(|node| node.id == card)
            .expect("card node");
        assert_eq!(
            node.effects,
            SN_EFFECT_SHADOWS | SN_EFFECT_BACKGROUND_IMAGES | SN_EFFECT_FILTERS
        );
        assert_ne!(node.effects_key, 0);
        assert_eq!(node.transform, [1.0, 0.0, 0.0, 1.0, 10.0, 0.0]);
        assert_eq!(node.paint_order, 4);
        assert_eq!(
            (node.outline_width, node.outline_style, node.outline_offset),
            (2.0, 3, 3.0)
        );
        assert_eq!(node.overscroll, [1, 2]);
        let paint = sn_node_data_paint(committed_data(core, card));
        let shadows = std::slice::from_raw_parts(paint.shadows, paint.shadow_count);
        assert_eq!(shadows.len(), 2);
        assert_eq!(
            (shadows[0].y, shadows[0].blur, shadows[0].color.a),
            (1.0, 2.0, 0.5)
        );
        assert!(shadows[1].inset && shadows[1].spread == 1.0 && shadows[1].color.r == 1.0);
        let filters = std::slice::from_raw_parts(paint.filters, paint.filter_count);
        assert_eq!((filters[0].kind, filters[0].amount), (0, 2.0));
        assert_eq!((filters[1].kind, filters[1].shadow.blur), (9, 3.0));
        let layers = std::slice::from_raw_parts(paint.layers, paint.layer_count);
        assert_eq!(layers.len(), 2);
        let linear = layers[0];
        assert_eq!((linear.kind, linear.clip, linear.repeat), (2, 2, [3, 3]));
        assert_eq!(linear.tile, [10.0, 10.0, 100.0, 100.0]);
        assert_eq!((linear.start, linear.end), ([0.0, 50.0], [100.0, 50.0]));
        let stops = std::slice::from_raw_parts(linear.stops, linear.stop_count);
        let offsets: Vec<f32> = stops.iter().map(|stop| stop.offset).collect();
        assert_eq!(offsets, vec![0.0, 0.5, 1.0]);
        assert_eq!((stops[1].color.r, stops[1].color.b), (0.0, 1.0));
        let radial = layers[1];
        assert_eq!((radial.kind, radial.clip), (3, 1));
        assert_eq!(radial.tile, [0.0, 0.0, 220.0, 120.0]);
        let extent = 10.0_f32.hypot(4.5);
        assert_eq!(radial.center, [20.0, 30.0]);
        assert!(close(radial.radius[0], 20.0 * extent) && close(radial.radius[1], 20.0 * extent));
        let stops = std::slice::from_raw_parts(radial.stops, radial.stop_count);
        assert!(close(stops[1].offset, 1.0 / extent) && stops[1].color.b == 1.0);
        assert_eq!(filters[0].matrix, nativium_core::paint::IDENTITY_COLORS);
        sn_core_free(core);
    }
}

#[test]
fn every_size_dependent_paint_follows_a_resize() {
    use nativium_core::ffi::{SnNode, SnPaint, sn_core_apply, sn_core_free, sn_core_new};
    type Read = Option<fn(&SnNode) -> Vec<u64>>;
    let cases: [(&str, Read); 10] = [
        (
            "background: linear-gradient(red calc(100% - 10px), transparent 0)",
            None,
        ),
        ("background: radial-gradient(red, blue)", None),
        ("background: conic-gradient(red, blue)", None),
        ("box-shadow: 0 2px 4px red", None),
        ("filter: blur(2px)", None),
        ("backdrop-filter: blur(2px)", None),
        (
            "border-radius: 50%",
            Some(|node| {
                node.border_radius
                    .iter()
                    .map(|radius| u64::from(radius.to_bits()))
                    .collect()
            }),
        ),
        ("clip-path: inset(10%)", Some(|node| vec![node.clip])),
        ("clip-path: circle(50%)", Some(|node| vec![node.clip])),
        (
            "mask-image: radial-gradient(black, transparent)",
            Some(|node| vec![node.mask]),
        ),
    ];
    let geometry = |paint: &SnPaint| unsafe {
        let mut values = paint.area.to_vec();
        for layer in std::slice::from_raw_parts(paint.layers, paint.layer_count) {
            values.extend(layer.origin);
            values.extend(layer.size);
            values.extend(layer.tile);
            values.extend(layer.step);
            values.extend(layer.start);
            values.extend(layer.end);
            values.extend(layer.center);
            values.extend(layer.radius);
            values.push(layer.angle);
        }
        for shadow in std::slice::from_raw_parts(paint.shadows, paint.shadow_count) {
            values.extend([shadow.x, shadow.y, shadow.blur, shadow.spread]);
        }
        let filters = paint.filter_count + paint.backdrop_count;
        for filter in std::slice::from_raw_parts(paint.filters, filters) {
            values.push(filter.amount);
        }
        values.into_iter().map(f32::to_bits).collect::<Vec<u32>>()
    };
    for (paint, read) in cases {
        let tall = format!("width: 100px; height: 50px; {paint}");
        let short = format!("width: 100px; height: 30px; {paint}");
        let strings = [
            str_of(""),
            str_of("div"),
            str_of("style"),
            str_of(&tall),
            str_of(&short),
        ];
        let create = [
            op::CREATE_ELEMENT,
            2,
            1,
            op::SET_ATTR,
            2,
            2,
            3,
            op::INSERT,
            BODY,
            2,
            op::NONE,
        ];
        let resize = [op::SET_ATTR, 2, 2, 4];
        unsafe {
            let core = sn_core_new(std::ptr::null_mut(), measure, None);
            let sent = |words: &[u32]| {
                assert!(sn_core_apply(
                    core,
                    words.as_ptr(),
                    words.len(),
                    strings.as_ptr(),
                    strings.len()
                ));
                let changes = sn_commit_changes(sn_core_commit(core, true, false));
                let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
                let node = *nodes.iter().find(|node| node.id == 2).expect("box");
                (node, geometry(&sn_node_data_paint(committed_data(core, 2))))
            };
            let (tall, tall_paint) = sent(&create);
            let (short, short_paint) = sent(&resize);
            if tall.effects_key == short.effects_key {
                assert_eq!(tall_paint, short_paint, "{paint}");
            }
            match read {
                Some(read) => {
                    assert!(read(&tall).iter().any(|value| *value != 0), "{paint}");
                    assert_ne!(read(&tall), read(&short), "{paint}");
                }
                None => assert_ne!(tall.effects, 0, "{paint}"),
            }
            sn_core_free(core);
        }
    }
}

fn layer_stops(css: &str) -> Vec<(f32, [f32; 4])> {
    use nativium_core::ffi::{sn_core_apply, sn_core_free, sn_core_new};
    let style = format!("width: 100px; height: 50px; background: {css}");
    let strings = [str_of(css), str_of("div"), str_of("style"), str_of(&style)];
    let words = [
        op::CREATE_ELEMENT,
        2,
        1,
        op::SET_ATTR,
        2,
        2,
        3,
        op::INSERT,
        BODY,
        2,
        op::NONE,
    ];
    unsafe {
        let core = sn_core_new(std::ptr::null_mut(), measure, None);
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            strings.len()
        ));
        sn_commit_free(sn_core_commit(core, true, false));
        let paint = sn_node_data_paint(committed_data(core, 2));
        let layer = *paint.layers;
        let stops = std::slice::from_raw_parts(layer.stops, layer.stop_count)
            .iter()
            .map(|stop| {
                (
                    stop.offset,
                    [stop.color.r, stop.color.g, stop.color.b, stop.color.a],
                )
            })
            .collect();
        sn_core_free(core);
        stops
    }
}

#[test]
fn gradient_stops_reach_the_host_unrepeated_and_in_srgb() {
    let stops = layer_stops("repeating-linear-gradient(90deg, red 0 10px, blue 10px 20px)");
    assert_eq!(stops.len(), 20);
    assert_eq!(stops[2], (0.1, [0.0, 0.0, 1.0, 1.0]));
    assert_eq!(stops[19], (1.0, [0.0, 0.0, 1.0, 1.0]));
    let stops = layer_stops("linear-gradient(90deg, red -50%, blue 150%)");
    assert_eq!(stops.len(), 2);
    assert!(close(stops[0].1[0], 0.75) && close(stops[1].1[2], 0.75));
    let stops = layer_stops("linear-gradient(in oklab, white, black)");
    assert_eq!(stops.len(), 10);
    let middle = stops[4].1[0];
    assert!(middle > 0.4 && middle < 0.5, "{middle}");
    let stops = layer_stops("linear-gradient(transparent, rgb(0 0 255))");
    assert_eq!(stops.len(), 10);
    assert!(
        stops
            .iter()
            .all(|(_, color)| color[2] == 1.0 || color[3] == 0.0)
    );
    let stops = layer_stops("linear-gradient(in oklch longer hue, red, blue)");
    assert!(stops[4].1[1] > 0.3, "{:?}", stops[4]);
    assert_eq!(
        layer_stops("linear-gradient(in oklab 90deg, white, black)"),
        layer_stops("linear-gradient(90deg in oklab, white, black)")
    );
    assert_eq!(
        layer_stops("linear-gradient(in oklab 90deg, white, black)").len(),
        10
    );
}

#[test]
fn gradient_hints_expand_into_stops_along_the_hint_curve() {
    let stops = layer_stops("linear-gradient(90deg, red, 25%, blue)");
    assert_eq!(stops.len(), 11, "{stops:?}");
    let (offset, color) = stops[1];
    assert!(close(offset, 0.25 / 3.0));
    let weight = (0.25_f32 / 3.0).sqrt();
    assert!(
        close(color[0], 1.0 - weight) && close(color[2], weight),
        "{color:?}"
    );
    let (offset, color) = stops[3];
    assert!(close(offset, 0.25) && close(color[0], 0.5) && close(color[2], 0.5));
    assert!(close(stops[9].0, 0.25 + 0.75 * 6.0 / 13.0));
    let stops = layer_stops("linear-gradient(90deg, red, 75%, blue)");
    assert_eq!(stops.len(), 11);
    assert!(close(stops[1].0, 0.75 * 7.0 / 13.0) && close(stops[8].0, 0.75 + 0.25 / 3.0));
    assert_eq!(
        layer_stops("linear-gradient(90deg, red, 50%, blue)").len(),
        2
    );
    let stops = layer_stops("linear-gradient(90deg, red 20%, 20%, blue)");
    assert_eq!(stops[1], (0.2, [0.0, 0.0, 1.0, 1.0]));
}

static GENERATION: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);

extern "C" fn generational(
    _context: *mut std::ffi::c_void,
    text: nativium_core::ffi::SnStr,
    font: *const nativium_core::ffi::SnFont,
) -> nativium_core::ffi::SnMeasured {
    let size = unsafe { (*font).size };
    let scale = GENERATION.load(std::sync::atomic::Ordering::Relaxed) as f32;
    nativium_core::ffi::SnMeasured {
        width: text.len as f32 * size * scale,
        ascent: size * 0.8,
        descent: size * 0.2,
        line_height: size,
        x_height: size * 0.5,
        avg_char_width: size,
        max_char_width: size * 0.8,
        vertical: 0.0,
        float_ascent: 0.0,
        underline_position: 0.0,
        underline_thickness: 0.0,
        cap_height: 0.0,
        used: [0.0, 0.0],
        typo: [0.0; 2],
    }
}

#[test]
fn loaded_fonts_relayout_text() {
    use nativium_core::ffi::{
        sn_core_apply, sn_core_free, sn_core_invalidate_fonts, sn_core_new, sn_decode_font,
    };
    let css = "@font-face { font-family: Web; src: url(web.woff2); } span { font: 10px Web; }";
    let strings = [str_of(css), str_of("span"), str_of("abc")];
    let words = [
        op::ADD_SHEET,
        1,
        0,
        op::CREATE_ELEMENT,
        2,
        1,
        op::INSERT,
        BODY,
        2,
        op::NONE,
        op::CREATE_TEXT,
        3,
        2,
        op::INSERT,
        2,
        3,
        op::NONE,
    ];
    unsafe {
        let core = sn_core_new(std::ptr::null_mut(), generational, None);
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            strings.len()
        ));
        let width = |core| {
            let changes = sn_commit_changes(sn_core_commit(core, true, false));
            std::slice::from_raw_parts(changes.nodes, changes.count)
                .iter()
                .find(|node| node.id == 2)
                .map(|node| node.width)
        };
        assert_eq!(width(core), Some(30.0));
        assert_eq!(width(core), None);
        GENERATION.store(2, std::sync::atomic::Ordering::Relaxed);
        sn_core_invalidate_fonts(core);
        assert_eq!(width(core), Some(60.0));
        let plain = b"\0\x01\0\0rest";
        let decoded = sn_decode_font(plain.as_ptr(), plain.len());
        assert_eq!(std::slice::from_raw_parts(decoded.ptr, decoded.len), plain);
        let broken = b"wOF2broken";
        assert_eq!(sn_decode_font(broken.as_ptr(), broken.len()).len, 0);
        sn_core_free(core);
    }
}

static REPORTING: std::sync::atomic::AtomicPtr<nativium_core::ffi::SnCore> =
    std::sync::atomic::AtomicPtr::new(std::ptr::null_mut());

extern "C" fn reporting(
    _context: *mut std::ffi::c_void,
    _text: nativium_core::ffi::SnStr,
    font: *const nativium_core::ffi::SnFont,
) -> nativium_core::ffi::SnMeasured {
    let size = unsafe { (*font).size };
    unsafe {
        nativium_core::ffi::sn_core_set_font_status(
            REPORTING.load(std::sync::atomic::Ordering::Relaxed),
            0,
            1 + (size as u8 & 1),
        );
    }
    nativium_core::ffi::SnMeasured {
        width: size,
        ascent: size * 0.8,
        descent: size * 0.2,
        line_height: size,
        x_height: size * 0.5,
        avg_char_width: size,
        max_char_width: size,
        vertical: 0.0,
        float_ascent: 0.0,
        underline_position: 0.0,
        underline_thickness: 0.0,
        cap_height: 0.0,
        used: [0.0, 0.0],
        typo: [0.0; 2],
    }
}

#[test]
fn a_font_status_reported_while_measuring_waits_for_the_next_update() {
    use nativium_core::ffi::{sn_core_apply, sn_core_free, sn_core_new};
    let css = "@font-face { font-family: Web; src: url(web.woff2); font-display: block; }
               span { font: 10px Web; } .a { font-size: 11px } .b { font-size: 13px; font-weight: 100 }";
    let strings = [
        str_of(css),
        str_of("span"),
        str_of("abc"),
        str_of("class"),
        str_of("a"),
        str_of("b"),
    ];
    let mut words = vec![op::ADD_SHEET, 1, 0];
    for (id, class) in [(2, None), (4, Some(4)), (6, Some(5))] {
        words.extend([op::CREATE_ELEMENT, id, 1]);
        if let Some(class) = class {
            words.extend([op::SET_ATTR, id, 3, class]);
        }
        words.extend([op::INSERT, BODY, id, op::NONE, op::CREATE_TEXT, id + 1, 2]);
        words.extend([op::INSERT, id, id + 1, op::NONE]);
    }
    unsafe {
        let core = sn_core_new(std::ptr::null_mut(), reporting, None);
        REPORTING.store(core, std::sync::atomic::Ordering::Relaxed);
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            strings.len()
        ));
        for _ in 0..3 {
            let changes = sn_commit_changes(sn_core_commit(core, true, false));
            assert!(changes.count < 100);
        }
        sn_core_free(core);
    }
}

#[test]
fn transitions_animations_and_keyframes_are_stored() {
    let mut b = Builder::new();
    b.sheet(
        "@property --angle { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
         @keyframes pulse { from, 50% { opacity: 1; } to { opacity: 0.5; } }
         .a { transition: opacity 200ms ease-in, transform .3s cubic-bezier(.4,0,.2,1) 50ms;
              animation: 2s ease-in-out 0.5s 3 reverse both paused pulse, fade 1s; }",
    );
    let a = b.element(BODY, "div", &[("class", "a")]);
    let mut core = b.core();
    assert_eq!(
        value(&mut core, a, "transition-property"),
        "opacity, transform"
    );
    assert_eq!(value(&mut core, a, "transition-duration"), "0.2s, 0.3s");
    assert_eq!(
        value(&mut core, a, "transition-timing-function"),
        "ease-in, cubic-bezier(0.4, 0, 0.2, 1)"
    );
    assert_eq!(value(&mut core, a, "transition-delay"), "0s, 0.05s");
    assert_eq!(value(&mut core, a, "animation-name"), "pulse, fade");
    assert_eq!(value(&mut core, a, "animation-iteration-count"), "3, 1");
    assert_eq!(value(&mut core, a, "animation-fill-mode"), "both, none");
    let pulse = core.keyframes("pulse").expect("keyframes");
    let offsets: Vec<Vec<f32>> = pulse.frames.iter().map(|(at, _)| at.clone()).collect();
    assert_eq!(offsets, vec![vec![0.0, 0.5], vec![1.0]]);
    assert_eq!(pulse.frames[1].1[0].value.trim(), "0.5");
    assert!(nativium_core::style::supports_declaration(
        "transition",
        "opacity 1s"
    ));
    assert!(nativium_core::style::supports_declaration(
        "animation-timing-function",
        "linear(0, 0.5 50%, 1)"
    ));
    assert!(!nativium_core::style::supports_declaration(
        "animation-duration",
        "fast"
    ));
}

#[test]
fn selector_lists_keep_rules_with_pseudos_chromium_accepts() {
    let mut b = Builder::new();
    b.sheet(
        "*, ::after, ::before, ::backdrop, ::file-selector-button { margin: 0; }
         :root, :host { --spacing: 4px; }
         ::-webkit-inner-spin-button, .box { height: 9px; }
         :-moz-focusring, .box { color: red; }
         .box { width: calc(var(--spacing) * 10); }
         a:any-link { color: blue; }
         input:read-write { margin-right: 5px; }
         input:read-only { margin-right: 6px; }
         input:required:not(:valid):not(:user-invalid) { margin-left: 3px; }
         details:open, :visited, :target { color: green; }",
    );
    let box_ = b.element(BODY, "div", &[("class", "box")]);
    let link = b.element(BODY, "a", &[("href", "/next")]);
    let field = b.element(BODY, "input", &[("required", "")]);
    let locked = b.element(BODY, "input", &[("readonly", "")]);
    let details = b.element(BODY, "details", &[("open", "")]);
    let mut core = b.core();
    assert_eq!(value(&mut core, BODY, "margin-top"), "0px");
    assert_eq!(
        core.frame(box_).map(|f| (f.width, f.height)),
        Some((40.0, 9.0))
    );
    assert_eq!(value(&mut core, box_, "color"), "rgb(0, 0, 0)");
    assert_eq!(value(&mut core, link, "color"), "rgb(0, 0, 255)");
    assert_eq!(value(&mut core, field, "margin-left"), "3px");
    assert_eq!(value(&mut core, field, "margin-right"), "5px");
    assert_eq!(value(&mut core, locked, "margin-right"), "6px");
    assert_eq!(value(&mut core, details, "color"), "rgb(0, 128, 0)");
}

#[test]
fn negative_z_children_know_whether_their_parent_is_a_stacking_context() {
    let mut b = Builder::new();
    b.sheet(
        ".isolated { isolation: isolate; }
         .faded { opacity: 0.5; }
         .layer { position: relative; z-index: 0; }
         .back { position: absolute; z-index: -1; }",
    );
    let plain = b.element(BODY, "div", &[]);
    let isolated = b.element(BODY, "div", &[("class", "isolated")]);
    let faded = b.element(BODY, "div", &[("class", "faded")]);
    let layer = b.element(BODY, "div", &[("class", "layer")]);
    let back = b.element(isolated, "div", &[("class", "back")]);
    let mut core = b.core();
    core.render_nodes();
    let stacking =
        |core: &Core, id: u32| core.is_stacking_context(core.render_node(id).expect("render node"));
    assert!(!stacking(&core, plain));
    assert!(stacking(&core, isolated));
    assert!(stacking(&core, faded));
    assert!(stacking(&core, layer));
    assert!(stacking(&core, back));
    assert_eq!(core.paint_order(core.render_node(back).expect("back")), -1);
}

#[test]
fn placeholder_rules_style_only_the_placeholder_of_text_fields() {
    let mut b = Builder::new();
    b.sheet(
        ".field { color: rgb(255 0 0); font-family: serif; }
         .field::placeholder { color: rgb(0 0 255); opacity: 0.5; font-weight: 700; }
         .plain::placeholder { letter-spacing: 2px; }",
    );
    let field = b.element(BODY, "input", &[("class", "field"), ("placeholder", "x")]);
    let plain = b.element(BODY, "textarea", &[("class", "plain")]);
    let box_ = b.element(BODY, "div", &[("class", "field")]);
    let mut core = b.core();
    core.update();
    let style = core.style(field).expect("field style");
    assert!(close(style.color.r, 1.0) && close(style.color.b, 0.0));
    let placeholder = style.placeholder.clone().expect("field placeholder");
    assert!(close(placeholder.color.b, 1.0) && close(placeholder.color.a, 0.5));
    assert_eq!(placeholder.font_weight, 700.0);
    assert_eq!(&*placeholder.font_family, "serif");
    let plain = core
        .style(plain)
        .and_then(|style| style.placeholder.clone())
        .expect("plain placeholder");
    assert!(close(plain.color.r, 117.0 / 255.0));
    assert!(close(plain.letter_spacing, 2.0));
    assert!(core.style(box_).expect("div style").placeholder.is_none());
}

#[test]
fn webkit_input_placeholder_styles_the_placeholder() {
    let mut b = Builder::new();
    b.sheet(".field::-webkit-input-placeholder { color: rgb(0 0 255); }");
    let field = b.element(BODY, "input", &[("class", "field"), ("placeholder", "x")]);
    let mut core = b.core();
    core.update();
    let placeholder = core
        .style(field)
        .and_then(|style| style.placeholder.clone())
        .expect("field placeholder");
    assert!(close(placeholder.color.b, 1.0) && close(placeholder.color.r, 0.0));
}

#[test]
fn computed_values_cover_every_supported_property() {
    let mut b = Builder::new();
    b.sheet(
        ".f { display: flex; flex-flow: column wrap; align-items: flex-end; justify-content: safe center; gap: 4px 6px; }
         .i { flex: 1; align-self: baseline; min-height: 10%; max-width: 50%; }
         .t { font-family: Helvetica Neue, 'serif', sans-serif, \"Inter\", 'a\"b', -apple-system;
              font-feature-settings: 'tnum', 'liga' 0, 'ss01' 2; font-variant-numeric: tabular-nums;
              letter-spacing: 0; white-space: pre-line; text-align: center; text-transform: uppercase;
              word-break: break-all; overflow-wrap: anywhere; --gap: 2px 3px; }
         .o { overflow: hidden auto; aspect-ratio: 16 / 9; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
         .v { overflow-x: hidden; }
         .d { text-decoration: underline dotted; outline: 2px dashed red; margin: 1px 2px 3px; border-top: 1px solid red; }
         .m { transition: opacity 1s, color 2s ease-in 1s; animation: spin 1s linear infinite; container: card / inline-size; }
         .r { direction: rtl; padding-left: 4px; }",
    );
    let f = b.element(BODY, "div", &[("class", "f")]);
    let i = b.element(f, "div", &[("class", "i")]);
    let hidden = b.element(f, "div", &[("style", "display: none")]);
    let t = b.element(BODY, "p", &[("class", "t")]);
    let o = b.element(BODY, "div", &[("class", "o")]);
    let v = b.element(BODY, "div", &[("class", "v")]);
    let d = b.element(BODY, "div", &[("class", "d")]);
    let m = b.element(BODY, "div", &[("class", "m")]);
    let r = b.element(BODY, "div", &[("class", "r")]);
    let mut core = b.core();
    let expected = [
        (f, "flex-direction", "column"),
        (f, "flex-wrap", "wrap"),
        (f, "flex-flow", "column wrap"),
        (f, "align-items", "flow-end"),
        (f, "justify-content", "safe center"),
        (f, "row-gap", "4px"),
        (f, "gap", "4px 6px"),
        (f, "place-items", "flow-end normal"),
        (f, "min-width", "0px"),
        (i, "min-width", "auto"),
        (i, "min-height", "10%"),
        (i, "max-width", "50%"),
        (i, "max-height", "none"),
        (i, "flex-basis", "0%"),
        (i, "flex", "1 1 0%"),
        (i, "align-self", "baseline"),
        (i, "justify-self", "auto"),
        (hidden, "min-width", "0px"),
        (
            t,
            "font-family",
            "\"Helvetica Neue\", \"serif\", sans-serif, Inter, \"a\\\"b\", -apple-system",
        ),
        (
            t,
            "font-feature-settings",
            "\"liga\" 0, \"ss01\" 2, \"tnum\"",
        ),
        (t, "font-variant-numeric", "tabular-nums"),
        (t, "font", ""),
        (t, "letter-spacing", "normal"),
        (t, "white-space", "pre-line"),
        (t, "white-space-collapse", "preserve-breaks"),
        (t, "text-wrap-mode", "wrap"),
        (t, "text-align", "center"),
        (t, "text-transform", "uppercase"),
        (t, "word-break", "break-all"),
        (t, "overflow-wrap", "anywhere"),
        (t, "--gap", "2px 3px"),
        (t, "--missing", ""),
        (o, "overflow-x", "hidden"),
        (o, "overflow-y", "auto"),
        (o, "overflow", "hidden auto"),
        (o, "aspect-ratio", "16 / 9"),
        (o, "-webkit-line-clamp", "2"),
        (o, "-webkit-box-orient", "vertical"),
        (v, "overflow", "hidden auto"),
        (d, "text-decoration", "underline dotted"),
        (d, "outline", "2px dashed rgb(255, 0, 0)"),
        (d, "margin", "1px 2px 3px"),
        (d, "border-top", "1px solid rgb(255, 0, 0)"),
        (d, "border", ""),
        (d, "border-width", "1px 0px 0px"),
        (m, "transition", "opacity 1s, color 2s ease-in 1s"),
        (m, "animation", "1s linear infinite spin"),
        (m, "container", "card / inline-size"),
        (
            m,
            "background",
            "rgba(0, 0, 0, 0) none repeat scroll 0% 0% / auto padding-box border-box",
        ),
        (m, "font", "16px Times"),
        (r, "padding-inline-end", "4px"),
        (r, "padding-inline", "0px 4px"),
        (r, "inline-size", "380px"),
    ];
    for (id, name, want) in expected {
        assert_eq!(value(&mut core, id, name), want, "{name}");
    }
}

#[test]
fn layout_dependent_insets_resolve_to_used_values() {
    let mut b = Builder::new();
    b.sheet(
        "body { margin: 0; }
         .cb { position: relative; width: 300px; height: 200px; padding: 5px; border: 3px solid; }
         .a { position: absolute; width: 50px; height: 20px; margin: 7px; }
         .e { position: absolute; width: 50px; height: 20px; right: 10%; bottom: 4px; }
         .r { position: relative; left: 10px; top: 10%; }
         .s { position: static; left: 10%; }",
    );
    let cb = b.element(BODY, "div", &[("class", "cb")]);
    let a = b.element(cb, "div", &[("class", "a")]);
    let e = b.element(cb, "div", &[("class", "e")]);
    let r = b.element(cb, "div", &[("class", "r")]);
    let s = b.element(cb, "div", &[("class", "s")]);
    let gone = b.element(cb, "div", &[("class", "r"), ("style", "display: none")]);
    let mut core = b.core();
    let expected = [
        (a, "top", "5px"),
        (a, "left", "5px"),
        (a, "right", "241px"),
        (a, "bottom", "171px"),
        (a, "inset", "5px 241px 171px 5px"),
        (e, "right", "31px"),
        (e, "bottom", "4px"),
        (e, "top", "186px"),
        (e, "left", "229px"),
        (r, "top", "20px"),
        (r, "left", "10px"),
        (r, "right", "-10px"),
        (r, "bottom", "-20px"),
        (s, "left", "10%"),
        (s, "top", "auto"),
        (gone, "top", "10%"),
        (gone, "width", "auto"),
        (cb, "width", "300px"),
    ];
    for (id, name, want) in expected {
        assert_eq!(value(&mut core, id, name), want, "{name}");
    }
}

#[test]
fn font_faces_report_declared_descriptors_and_host_load_status() {
    let mut b = Builder::new();
    b.sheet(
        "@font-face { font-family: 'Face'; src: url(a.woff2); font-weight: 300  BOLD; unicode-range: U+0-FF, U+131; font-display: swap; }
         @font-face { font-family: Face; src: url(b.woff2); font-style: oblique 10deg; }",
    );
    let mut core = b.core();
    core.update();
    let report = |core: &nativium_core::Core| -> serde_json::Value {
        serde_json::from_str(&core.fonts_report()).expect("json")
    };
    let faces = report(&core);
    assert_eq!(faces[0]["weight"], "300 bold");
    assert_eq!(faces[0]["unicodeRange"], "U+0-FF, U+131");
    assert_eq!(faces[0]["display"], "swap");
    assert_eq!(faces[1]["style"], "oblique 10deg");
    assert_eq!(faces[1]["weight"], "normal");
    assert_eq!(faces[1]["status"], "unloaded");
    core.set_font_status(1, 2);
    core.update();
    let faces = report(&core);
    assert_eq!(faces[0]["status"], "unloaded");
    assert_eq!(faces[1]["status"], "loaded");
}

#[test]
fn a_resize_restyles_only_what_depends_on_the_viewport() {
    let resize = |core: &mut Core, width: f32| {
        core.set_env(Env {
            width,
            height: 800.0,
            ..Env::default()
        });
        core.update();
        core.take_stats()
    };

    let mut b = Builder::new();
    b.sheet(".box { width: 50%; height: 10px; }");
    let plain = b.element(BODY, "div", &[("class", "box")]);
    let mut core = b.core();
    core.update();
    core.take_stats();
    assert_eq!(resize(&mut core, 300.0).restyled, 0);
    assert_eq!(core.frame(plain).map(|f| f.width), Some(142.0));

    let mut b = Builder::new();
    b.sheet(".box { color: red; } @media (width < 350px) { .box { color: blue; } }");
    let media = b.element(BODY, "div", &[("class", "box")]);
    let mut core = b.core();
    assert_eq!(value(&mut core, media, "color"), "rgb(255, 0, 0)");
    assert!(resize(&mut core, 300.0).restyled > 0);
    assert_eq!(value(&mut core, media, "color"), "rgb(0, 0, 255)");

    let mut b = Builder::new();
    b.sheet(".box { width: 10vw; }");
    let units = b.element(BODY, "div", &[("class", "box")]);
    let inline = b.element(BODY, "div", &[("style", "width: 20vw")]);
    let mut core = b.core();
    resize(&mut core, 300.0);
    assert_eq!(core.frame(units).map(|f| f.width), Some(30.0));
    assert_eq!(core.frame(inline).map(|f| f.width), Some(60.0));
}

#[test]
fn var_with_an_empty_fallback_substitutes_nothing() {
    let mut b = Builder::new();
    b.sheet(
        ".dim { --tw-blur: blur(0.5px); --tw-grayscale: grayscale(100%); filter: var(--tw-blur,) var(--tw-brightness,) var(--tw-grayscale,) var(--tw-sepia,); }
         .none { filter: var(--tw-blur,) var(--tw-sepia,); }",
    );
    let dim = b.element(BODY, "div", &[("class", "dim")]);
    let none = b.element(BODY, "div", &[("class", "none")]);
    let mut core = b.core();
    assert_eq!(value(&mut core, dim, "filter"), "blur(0.5px) grayscale(1)");
    assert_eq!(value(&mut core, none, "filter"), "none");
}

#[test]
fn has_matches_relative_selectors_and_follows_changes() {
    let mut b = Builder::new();
    b.sheet(
        ".item { margin-bottom: 16px; }
         .item:last-child:has(> div:empty) { margin-bottom: 0; }
         .card:has(.on) .label { color: red; }",
    );
    let form = b.element(BODY, "form", &[]);
    let item = b.element(form, "p", &[("class", "item")]);
    let message = b.element(item, "div", &[]);
    let card = b.element(BODY, "section", &[("class", "card")]);
    let toggle = b.element(card, "span", &[]);
    let label = b.element(card, "b", &[("class", "label")]);
    let mut core = b.core();
    assert_eq!(value(&mut core, item, "margin-bottom"), "0px");
    assert_eq!(value(&mut core, label, "color"), "rgb(0, 0, 0)");
    set_attr(&mut core, toggle, "class", "on");
    assert_eq!(value(&mut core, label, "color"), "rgb(255, 0, 0)");
    let strings = vec!["Required".to_owned()];
    core.apply(
        &[op::CREATE_TEXT, 99, 0, op::INSERT, message, 99, op::NONE],
        &strings,
    )
    .expect("insert text");
    assert_eq!(value(&mut core, item, "margin-bottom"), "16px");
}

#[test]
fn z_index_lifts_an_element_out_of_a_parent_that_is_not_a_stacking_context() {
    let mut b = Builder::new();
    b.sheet(
        "body { margin: 0; }
         .card { height: 50px; }
         .badge { position: absolute; top: 30px; left: 0; width: 40px; height: 40px; z-index: 1; }
         .next { position: relative; height: 50px; }
         .faded { opacity: 0.9; height: 50px; }
         .plain { height: 50px; background: red; }
         .under { position: absolute; z-index: -1; top: 230px; width: 40px; height: 40px; }",
    );
    let card = b.element(BODY, "div", &[("class", "card")]);
    let badge = b.element(card, "div", &[("class", "badge")]);
    let next = b.element(BODY, "div", &[("class", "next")]);
    let faded = b.element(BODY, "div", &[("class", "faded")]);
    let trapped = b.element(
        faded,
        "div",
        &[("class", "badge"), ("style", "top: 130px; z-index: 9")],
    );
    let later = b.element(BODY, "div", &[("class", "next"), ("style", "z-index: 1")]);
    let plain = b.element(BODY, "div", &[("class", "plain")]);
    let under = b.element(plain, "div", &[("class", "under")]);
    let mut core = b.core();
    assert_eq!(core.hit_test(10.0, 60.0), Some(badge));
    assert_eq!(core.hit_test(60.0, 60.0), Some(next));
    assert_eq!(core.hit_test(10.0, 160.0), Some(later));
    assert_eq!(core.hit_test(10.0, 240.0), Some(plain));
    assert_eq!(core.hit_test(10.0, 260.0), Some(under));
    let layers = core.paint_layers();
    let layer = |id: u32| {
        layers
            .iter()
            .find(|(node, _)| *node == id)
            .expect("layer")
            .1
    };
    assert_eq!(
        [card, plain, under, next, faded, trapped, badge, later].map(layer),
        [1, 1, 2, 3, 4, 5, 6, 7]
    );
    let mut frames = nativium_core::ffi::Frames::default();
    frames.collect(&mut core);
    let sent = |frames: &nativium_core::ffi::Frames, id: u32| {
        *frames
            .nodes
            .iter()
            .find(|node| node.id == id)
            .expect("sent node")
    };
    let hoisted = sent(&frames, badge);
    assert_eq!(hoisted.parent, 0);
    assert_eq!((hoisted.x, hoisted.y), (0.0, 30.0));
    assert_eq!(sent(&frames, trapped).parent, faded);
    assert_eq!(sent(&frames, under).parent, 0);
    assert!(sent(&frames, under).paint_order < 0);
    let siblings = |parent: u32| {
        let mut list: Vec<_> = frames
            .nodes
            .iter()
            .filter(|node| node.parent == parent)
            .map(|node| (node.paint_order, node.index, node.id))
            .collect();
        list.sort_unstable();
        list.into_iter().map(|(_, _, id)| id).collect::<Vec<u32>>()
    };
    assert_eq!(siblings(0), vec![under, BODY, next, faded, badge, later]);
    set_attr(&mut core, card, "style", "isolation: isolate");
    frames.collect(&mut core);
    assert_eq!(sent(&frames, badge).parent, card);
    assert_eq!(core.hit_test(10.0, 60.0), Some(next));
}

#[test]
fn a_new_device_scale_sends_every_node_to_the_host_again() {
    let mut b = Builder::new();
    b.sheet("body { margin: 0 } div { width: 40px; height: 20px; background: red }");
    let first = b.element(BODY, "div", &[]);
    let second = b.element(BODY, "div", &[]);
    let mut core = b.core();
    let mut env = Env {
        width: 400.0,
        height: 800.0,
        scale: 2.0,
        ..Env::default()
    };
    core.set_env(env);
    let mut frames = nativium_core::ffi::Frames::default();
    let mut sent = |core: &mut Core| {
        frames.collect(core);
        let mut ids: Vec<u32> = frames.nodes.iter().map(|node| node.id).collect();
        ids.sort_unstable();
        ids
    };
    let all = sent(&mut core);
    assert!(all.contains(&first) && all.contains(&second));
    core.set_env(env);
    assert_eq!(sent(&mut core), Vec::<u32>::new());
    env.scale = 3.0;
    core.set_env(env);
    assert_eq!(sent(&mut core), all);
    core.set_env(env);
    assert_eq!(sent(&mut core), Vec::<u32>::new());
}

#[test]
fn layers_in_clippers_reach_the_host_inside_their_clipper() {
    let mut b = Builder::new();
    b.sheet(
        "body { margin: 0; }
         .row { position: relative; height: 60px; isolation: isolate; }
         .clip { overflow: hidden; height: 40px; }
         .scroll { overflow: auto; height: 40px; }
         .raised { position: relative; z-index: 1; height: 30px; }
         .after { margin-top: -20px; height: 30px; background: red; }
         .escape { position: absolute; top: 20px; width: 40px; height: 60px; }",
    );
    let row = b.element(BODY, "div", &[("class", "row")]);
    let clip = b.element(row, "div", &[("class", "clip")]);
    let raised = b.element(clip, "div", &[("class", "raised")]);
    let after = b.element(row, "div", &[("class", "after")]);
    let scrolled = b.element(BODY, "div", &[("class", "row")]);
    let scroll = b.element(scrolled, "div", &[("class", "scroll")]);
    let inner = b.element(scroll, "div", &[("class", "raised")]);
    let fixed = b.element(BODY, "div", &[("class", "row")]);
    let plain = b.element(fixed, "div", &[("class", "clip")]);
    let escape = b.element(plain, "div", &[("class", "escape")]);
    let mut core = b.core();
    assert_eq!(core.hit_test(5.0, 25.0), Some(raised));
    assert_eq!(core.hit_test(5.0, 165.0), Some(escape));
    let mut frames = nativium_core::ffi::Frames::default();
    frames.collect(&mut core);
    let sent = |id: u32| {
        *frames
            .nodes
            .iter()
            .find(|node| node.id == id)
            .expect("sent node")
    };
    assert_eq!(sent(raised).parent, clip);
    assert_eq!(sent(inner).parent, scroll);
    assert_eq!((sent(inner).x, sent(inner).y), (0.0, 0.0));
    assert_eq!(sent(escape).parent, fixed);
    assert_eq!(sent(after).parent, row);
}

#[test]
fn preserve_3d_sorts_participants_by_depth_beside_the_context_root() {
    let mut b = Builder::new();
    b.sheet(
        "body { margin: 0; }
         .scene { position: relative; height: 100px; perspective: 400px; }
         .stage { width: 200px; height: 80px; transform-style: preserve-3d; }
         .sheet { position: absolute; top: 10px; left: 10px; width: 80px; height: 40px; }
         .behind { transform: translateZ(-30px); }
         .front { transform: translateZ(30px); }
         .away { transform: rotateY(180deg); backface-visibility: hidden; }",
    );
    let scene = b.element(BODY, "div", &[("class", "scene")]);
    let stage = b.element(scene, "div", &[("class", "stage")]);
    let front = b.element(stage, "div", &[("class", "sheet front")]);
    let behind = b.element(stage, "div", &[("class", "sheet behind")]);
    let away = b.element(stage, "div", &[("class", "sheet away")]);
    let mut core = b.core();
    assert_eq!(core.hit_test(50.0, 30.0), Some(front));
    assert_eq!(core.hit_test(5.0, 5.0), Some(stage));
    let mut frames = nativium_core::ffi::Frames::default();
    frames.collect(&mut core);
    let sent = |id: u32| {
        *frames
            .nodes
            .iter()
            .find(|node| node.id == id)
            .expect("sent node")
    };
    for id in [stage, front, behind, away] {
        assert_eq!(sent(id).parent, scene);
    }
    assert!(sent(behind).index < sent(stage).index);
    assert!(sent(stage).index < sent(front).index);
    assert_eq!(sent(away).opacity, 0.0);
    assert!(sent(front).perspective[2] < 1.0);
    assert!(sent(behind).perspective[2] > 1.0);
}

#[test]
fn wrapped_layers_reach_the_host_with_their_clip_chain() {
    let mut b = Builder::new();
    b.sheet(
        "body { margin: 0; }
         .row { position: relative; isolation: isolate; }
         .clip { overflow: hidden; height: 40px; }
         .scroll { overflow: auto; height: 30px; }
         .raised { position: relative; z-index: 1; height: 60px; }
         .after { height: 20px; }",
    );
    let row = b.element(BODY, "div", &[("class", "row")]);
    let clip = b.element(row, "div", &[("class", "clip")]);
    let scroll = b.element(clip, "div", &[("class", "scroll")]);
    let raised = b.element(scroll, "div", &[("class", "raised")]);
    let after = b.element(row, "div", &[("class", "after")]);
    let mut core = b.core();
    let mut frames = nativium_core::ffi::Frames::default();
    frames.collect(&mut core);
    let sent = |id: u32| {
        *frames
            .nodes
            .iter()
            .find(|node| node.id == id)
            .expect("sent node")
    };
    let layer = sent(raised);
    assert_eq!(layer.parent, scroll);
    assert_eq!(layer.layer_parent, row);
    assert_eq!(layer.chain, scroll);
    assert_eq!(layer.proxies, 2);
    assert_eq!(sent(scroll).chain, clip);
    assert_eq!(sent(after).proxies, 0);
    assert!(sent(after).index < layer.index);
    assert!(sent(clip).index < sent(after).index);
}

#[test]
fn perspective_projects_rects_and_hit_testing() {
    let mut b = Builder::new();
    b.sheet(
        "body { margin: 0; }
         .scene { width: 200px; height: 100px; margin-top: 50px; perspective: 400px; perspective-origin: 0 50%; }
         .card { width: 200px; height: 100px; transform: rotateY(-30deg); transform-origin: 0 0; }",
    );
    let scene = b.element(BODY, "div", &[("class", "scene")]);
    let card = b.element(scene, "div", &[("class", "card")]);
    let mut core = b.core();
    let rect = core.absolute_frame(card).expect("card rect");
    let angle = 30f32.to_radians();
    let (x, z) = (200.0 * angle.cos(), 200.0 * angle.sin());
    let w = 1.0 - z / 400.0;
    assert!(close(rect.x, 0.0));
    assert!(close(rect.width, x / w));
    assert!(close(rect.y, 100.0 - 50.0 / w) && close(rect.height, 100.0 / w));
    assert_eq!(core.hit_test(rect.width - 2.0, 100.0), Some(card));
    assert_eq!(core.hit_test(rect.width - 5.0, 165.0), Some(card));
    assert_eq!(core.hit_test(10.0, 155.0), Some(0));
    assert_eq!(value(&mut core, scene, "perspective"), "400px");
    assert_eq!(value(&mut core, scene, "perspective-origin"), "0px 50px");
    let mut frames = nativium_core::ffi::Frames::default();
    frames.collect(&mut core);
    let node = frames
        .nodes
        .iter()
        .find(|node| node.id == card)
        .expect("card node");
    assert!(node.perspective[0] < 0.0);
    assert!(node.stacking);
}

#[test]
fn predefined_color_spaces_convert_to_srgb() {
    use nativium_core::values::{ColorValue, Rgba, color};
    let bytes = |css: &str| match color(css, Rgba::BLACK, false) {
        Some(ColorValue::Rgba(rgba)) => {
            [rgba.r, rgba.g, rgba.b].map(|channel| (channel * 255.0).round() as u8)
        }
        _ => panic!("{css} does not parse"),
    };
    assert_eq!(bytes("color(xyz 0.2 0.3 0.4)"), [0, 167, 164]);
    assert_eq!(bytes("color(xyz-d50 0.2 0.3 0.4)"), [0, 168, 189]);
    assert_eq!(bytes("color(a98-rgb 0.2 0.3 0.4)"), [29, 75, 103]);
    assert_eq!(bytes("color(prophoto-rgb 0.2 0.3 0.4)"), [0, 100, 125]);
    assert_eq!(bytes("color(rec2020 0.2 0.3 0.4)"), [36, 94, 118]);
    assert_eq!(bytes("color(prophoto-rgb 0.9 0.1 0.1)"), [255, 0, 24]);
}

#[test]
fn form_controls_take_the_user_agent_font() {
    let mut b = Builder::new();
    b.sheet(
        "body { font: italic 700 20px/3 Georgia; letter-spacing: 2px; word-spacing: 3px;
                text-indent: 5px; text-transform: uppercase; }",
    );
    let controls = ["button", "input", "select", "textarea"].map(|tag| b.element(BODY, tag, &[]));
    let mut core = b.core();
    core.update();
    for (control, family) in controls
        .into_iter()
        .zip(["Arial", "Arial", "Arial", "monospace"])
    {
        for (name, expected) in [
            ("font-family", family),
            ("font-size", "13.3333px"),
            ("font-weight", "400"),
            ("font-style", "normal"),
            ("line-height", "normal"),
            ("letter-spacing", "normal"),
            ("word-spacing", "0px"),
            ("text-indent", "0px"),
            ("text-transform", "none"),
        ] {
            assert_eq!(
                value(&mut core, control, name),
                expected,
                "{name} of {control}"
            );
        }
    }
}

#[test]
fn controls_in_a_disabled_fieldset_are_disabled_outside_its_first_legend() {
    let mut b = Builder::new();
    b.sheet(
        "button:active { color: rgb(255 0 0); }
         :disabled { opacity: 0.5; }
         :enabled { outline-offset: 9px; }",
    );
    let fieldset = b.element(BODY, "fieldset", &[("disabled", "")]);
    let legend = b.element(fieldset, "legend", &[]);
    let inside_legend = b.element(legend, "button", &[]);
    let button = b.element(fieldset, "button", &[]);
    let nested = b.element(fieldset, "fieldset", &[]);
    let div = b.element(BODY, "div", &[]);
    let mut core = b.core();
    core.update();
    assert!(core.is_disabled(button) && core.is_disabled(nested));
    assert!(!core.is_disabled(inside_legend));
    assert_eq!(value(&mut core, button, "opacity"), "0.5");
    assert_eq!(value(&mut core, inside_legend, "outline-offset"), "9px");
    assert_eq!(value(&mut core, div, "outline-offset"), "0px");
    core.press(Some(button));
    assert_eq!(value(&mut core, button, "color"), "rgba(16, 16, 16, 0.3)");
    core.press(Some(inside_legend));
    assert_eq!(value(&mut core, inside_legend, "color"), "rgb(255, 0, 0)");
}

#[test]
fn container_query_units_in_style_attributes_follow_the_container() {
    let mut b = Builder::new();
    let container = b.element(
        BODY,
        "div",
        &[("style", "container-type: size; width: 200px; height: 100px")],
    );
    let item = b.element(
        container,
        "div",
        &[("style", "width: 50cqw; height: 10cqh")],
    );
    let mut core = b.core();
    assert_eq!(
        core.frame(item).map(|f| (f.width, f.height)),
        Some((100.0, 10.0))
    );
    set_attr(
        &mut core,
        container,
        "style",
        "container-type: size; width: 300px; height: 50px",
    );
    assert_eq!(
        core.frame(item).map(|f| (f.width, f.height)),
        Some((150.0, 5.0))
    );
}

#[test]
fn text_decorations_skip_atomic_inlines_and_out_of_flow_descendants() {
    let mut b = Builder::new();
    b.sheet(".u { text-decoration: underline; position: relative; }");
    let parent = b.element(BODY, "div", &[("class", "u")]);
    let span = b.element(parent, "span", &[]);
    let block = b.element(parent, "div", &[]);
    let inline_block = b.element(parent, "span", &[("style", "display: inline-block")]);
    let inside = b.element(inline_block, "span", &[]);
    let inline_flex = b.element(parent, "span", &[("style", "display: inline-flex")]);
    let absolute = b.element(parent, "div", &[("style", "position: absolute")]);
    let fixed = b.element(parent, "span", &[("style", "position: fixed")]);
    let mut core = b.core();
    core.update();
    let lines = |core: &nativium_core::Core, id: u32| {
        core.style(id).expect("style").used_decoration().lines
    };
    assert_eq!(lines(&core, span), 1);
    assert_eq!(lines(&core, block), 1);
    for id in [inline_block, inside, inline_flex, absolute, fixed] {
        assert_eq!(lines(&core, id), 0, "node {id}");
    }
}

#[test]
fn textareas_reserve_the_overlay_scrollbar_in_their_intrinsic_size() {
    let mut b = Builder::new();
    let plain = b.element(BODY, "textarea", &[]);
    let hidden = b.element(BODY, "textarea", &[("style", "overflow: hidden")]);
    let scroll = b.element(
        BODY,
        "textarea",
        &[("style", "overflow: scroll"), ("rows", "3")],
    );
    let tall = b.element(
        BODY,
        "textarea",
        &[("style", "overflow: hidden"), ("rows", "3")],
    );
    let mut core = b.core();
    assert_eq!(value(&mut core, plain, "width"), "271px");
    assert_eq!(value(&mut core, hidden, "width"), "267px");
    assert_eq!(value(&mut core, scroll, "width"), "271px");
    let height = |core: &mut nativium_core::Core, id: u32| core.frame(id).map(|frame| frame.height);
    assert_eq!(
        height(&mut core, scroll)
            .zip(height(&mut core, tall))
            .map(|(a, b)| a - b),
        Some(4.0)
    );
}

#[test]
fn urls_resolve_against_the_document_base_url_when_parsed() {
    let mut b = Builder::new();
    let base = b.string("https://example.com/app/page?x=1");
    b.words.extend([op::SET_BASE_URL, base]);
    b.sheet(
        ".sheet { background-image: url(images/a.png); }
         .layers { background: url('/b.png'), linear-gradient(red, blue); }",
    );
    let sheet = b.element(BODY, "div", &[("class", "sheet")]);
    let layers = b.element(BODY, "div", &[("class", "layers")]);
    let inline = b.element(
        BODY,
        "div",
        &[(
            "style",
            "background-image: url(\"../c.png\"), url(data:image/png;base64,AA==)",
        )],
    );
    let mut core = b.core();
    assert_eq!(
        value(&mut core, sheet, "background-image"),
        "url(\"https://example.com/app/images/a.png\")"
    );
    assert_eq!(
        value(&mut core, layers, "background-image"),
        "url(\"https://example.com/b.png\"), linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255))"
    );
    assert_eq!(
        value(&mut core, inline, "background-image"),
        "url(\"https://example.com/c.png\"), url(\"data:image/png;base64,AA==\")"
    );
}

#[test]
fn each_part_of_a_sheet_resolves_its_urls_against_its_own_base() {
    let css = r#"
        @media all {
            @-sn-base "https://cdn.example/theme/inner.css";
            .imported { background-image: url(a.png); }
        }
        .page { background-image: url(a.png); }
        @-sn-base "https://example.com/deep/a/style.css";
        @font-face { font-family: Icons; src: url("../f/icons.woff2"); }
        .own { background-image: url(a.png); }
        .set { background-image: image-set("a.png" 1x, "b.png" type("image/png") 2x); }
    "#;
    for has_page in [true, false] {
        let mut b = Builder::new();
        if has_page {
            let base = b.string("https://example.com/app/page");
            b.words.extend([op::SET_BASE_URL, base]);
        }
        b.sheet(css);
        let [imported, page, own, set] = ["imported", "page", "own", "set"]
            .map(|class| b.element(BODY, "div", &[("class", class)]));
        let mut core = b.core();
        let mut image = |id| value(&mut core, id, "background-image");
        assert_eq!(image(imported), "url(\"https://cdn.example/theme/a.png\")");
        assert_eq!(
            image(page),
            if has_page {
                "url(\"https://example.com/app/a.png\")"
            } else {
                "url(\"a.png\")"
            }
        );
        assert_eq!(image(own), "url(\"https://example.com/deep/a/a.png\")");
        assert!(image(set).contains("url(\"https://example.com/deep/a/a.png\")"));
        let faces: Vec<String> = core.font_faces().map(|face| face.key()).collect();
        assert_eq!(faces.len(), 1);
        assert!(faces[0].contains("https://example.com/deep/f/icons.woff2"));
    }
}

fn with_card(
    css: &str,
    check: impl FnOnce(
        *mut nativium_core::ffi::SnCore,
        &nativium_core::ffi::SnNode,
        &nativium_core::ffi::SnPaint,
    ),
) {
    use nativium_core::ffi::{sn_core_apply, sn_core_free, sn_core_new};
    let style = format!("body {{ margin: 0; }} .card {{ {css} }}");
    let strings = [
        str_of(&style),
        str_of("div"),
        str_of("class"),
        str_of("card"),
    ];
    let card = 2;
    let words = [
        op::ADD_SHEET,
        1,
        0,
        op::CREATE_ELEMENT,
        card,
        1,
        op::SET_ATTR,
        card,
        2,
        3,
        op::INSERT,
        BODY,
        card,
        op::NONE,
    ];
    unsafe {
        let core = sn_core_new(std::ptr::null_mut(), measure, None);
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            strings.len()
        ));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let node = *std::slice::from_raw_parts(changes.nodes, changes.count)
            .iter()
            .find(|node| node.id == card)
            .expect("card node");
        let paint = sn_node_data_paint(committed_data(core, card));
        check(core, &node, &paint);
        sn_core_free(core);
    }
}

#[test]
fn corner_radii_resolve_per_axis_and_shrink_together() {
    with_card(
        "width: 200px; height: 100px; border-radius: 50%",
        |_, node, _| {
            assert_eq!(
                node.border_radius,
                [100.0, 50.0, 100.0, 50.0, 100.0, 50.0, 100.0, 50.0]
            );
        },
    );
    with_card(
        "width: 200px; height: 100px; border-radius: 10px 20px / 5px 30%",
        |_, node, _| {
            let expected = [10.0, 5.0, 20.0, 30.0, 10.0, 5.0, 20.0, 30.0];
            assert!(
                node.border_radius
                    .iter()
                    .zip(expected)
                    .all(|(a, b)| close(*a, b))
            );
        },
    );
    with_card(
        "width: 100px; height: 50px; border-radius: 60px",
        |_, node, _| {
            let scale = 50.0 / 120.0;
            assert!(node.border_radius.iter().all(|r| close(*r, 60.0 * scale)));
        },
    );
    let mut b = Builder::new();
    b.sheet(".a { border-radius: 10px 20px / 5px 30%; } .b { border-top-left-radius: 4px 8px; }");
    let a = b.element(BODY, "div", &[("class", "a")]);
    let c = b.element(BODY, "div", &[("class", "b")]);
    let mut core = b.core();
    assert_eq!(value(&mut core, a, "border-radius"), "10px 20px / 5px 30%");
    assert_eq!(value(&mut core, a, "border-top-right-radius"), "20px 30%");
    assert_eq!(value(&mut core, c, "border-top-left-radius"), "4px 8px");
}

#[test]
fn beveled_border_and_outline_styles_shade_like_chromium() {
    let byte = |c: nativium_core::ffi::SnColor| [c.r, c.g, c.b].map(|v| (v * 255.0).round() as u8);
    with_card(
        "border: 10px inset rgb(200, 30, 60); outline: 4px groove rgb(128, 128, 128)",
        |_, node, _| {
            assert_eq!(node.border_style, [0; 4]);
            assert_eq!(byte(node.border_color[0]), [116, 17, 34]);
            assert_eq!(byte(node.border_color[3]), [116, 17, 34]);
            assert_eq!(byte(node.border_color[1]), [255, 38, 76]);
            assert_eq!(node.outline_style, 6);
            assert_eq!(byte(node.outline_shades[0]), [44, 44, 44]);
            assert_eq!(byte(node.outline_shades[1]), [212, 212, 212]);
        },
    );
    with_card("border: 3px ridge rgb(10, 10, 10)", |_, node, _| {
        assert_eq!(node.border_style, [4; 4]);
        assert_eq!(byte(node.border_color[0]), [178, 178, 178]);
        assert_eq!(byte(node.border_inner_color[0]), [94, 94, 94]);
        assert_eq!(byte(node.border_color[2]), [94, 94, 94]);
        assert_eq!(byte(node.border_inner_color[2]), [178, 178, 178]);
    });
    with_card(
        "border: 1px groove black; outline: 1px ridge black",
        |_, node, _| {
            assert_eq!(node.border_style, [0; 4]);
            assert_eq!(byte(node.border_color[0]), [0, 0, 0]);
            assert_eq!(node.outline_style, 2);
        },
    );
}

#[test]
fn space_and_round_place_background_tiles() {
    use nativium_core::ffi::sn_layer_tile;
    with_card(
        "width: 100px; height: 50px; background: linear-gradient(red, blue) 0 0 / 30px 20px space",
        |_, _, paint| {
            let layer = unsafe { *paint.layers };
            assert_eq!(layer.tile, [0.0, 0.0, 30.0, 20.0]);
            assert_eq!(layer.step, [35.0, 30.0]);
        },
    );
    with_card(
        "width: 100px; height: 50px; background: linear-gradient(red, blue) center / 30px 20px round",
        |_, _, paint| {
            let layer = unsafe { *paint.layers };
            assert!(close(layer.tile[2], 100.0 / 3.0) && close(layer.tile[3], 50.0 / 3.0));
            assert!(close(layer.step[0], 100.0 / 3.0));
        },
    );
    with_card(
        "width: 100px; height: 50px; background: url(a.png) 0 0 round no-repeat; background-repeat: round no-repeat",
        |_, _, paint| {
            let layer = unsafe { *paint.layers };
            assert_eq!(layer.kind, 1);
            let mut out = [0.0_f32; 6];
            unsafe { sn_layer_tile(paint.layers, 40.0, 20.0, 2.0, out.as_mut_ptr()) };
            assert!(close(out[2], 100.0 / 3.0) && close(out[3], 20.0 * 100.0 / 120.0));
            assert_eq!(out[5], 0.0);
            unsafe { sn_layer_tile(paint.layers, 400.0, 100.0, 4.0, out.as_mut_ptr()) };
            assert_eq!(&out[2..4], &[100.0, 25.0]);
        },
    );
    with_card(
        "width: 100px; height: 50px; background: url(a.png) right bottom / contain space",
        |_, _, paint| {
            let mut out = [0.0_f32; 6];
            unsafe { sn_layer_tile(paint.layers, 10.0, 10.0, 1.0, out.as_mut_ptr()) };
            assert_eq!(out, [0.0, 0.0, 50.0, 50.0, 50.0, 0.0]);
        },
    );
    with_card(
        "width: 100px; height: 100px; background: url(a.svg) no-repeat",
        |_, _, paint| {
            let mut out = [0.0_f32; 6];
            for (intrinsic, tile) in [
                ([-1.0, -1.0, 2.0], [0.0, 0.0, 100.0, 50.0]),
                ([-1.0, -1.0, 0.0], [0.0, 0.0, 100.0, 100.0]),
                ([40.0, -1.0, 0.0], [0.0, 0.0, 40.0, 100.0]),
                ([40.0, 20.0, 2.0], [0.0, 0.0, 40.0, 20.0]),
            ] {
                let [width, height, ratio] = intrinsic;
                unsafe { sn_layer_tile(paint.layers, width, height, ratio, out.as_mut_ptr()) };
                assert_eq!(out[..4], tile);
            }
        },
    );
    with_card(
        "width: 100px; height: 100px; background: url(a.svg) 0 0 / 50px auto no-repeat",
        |_, _, paint| {
            let mut out = [0.0_f32; 6];
            unsafe { sn_layer_tile(paint.layers, -1.0, -1.0, 2.0, out.as_mut_ptr()) };
            assert_eq!(out[..4], [0.0, 0.0, 50.0, 25.0]);
            unsafe { sn_layer_tile(paint.layers, 40.0, -1.0, 0.0, out.as_mut_ptr()) };
            assert_eq!(out[..4], [0.0, 0.0, 50.0, 100.0]);
        },
    );
}

#[test]
fn blend_modes_and_backdrop_filters_reach_the_host() {
    use nativium_core::ffi::{SN_EFFECT_BACKDROP, SN_EFFECT_FILTERS};
    with_card(
        "mix-blend-mode: multiply; backdrop-filter: blur(4px) saturate(1.5); filter: grayscale(1)",
        |_, node, paint| {
            assert_eq!(node.blend, 1);
            assert!(node.stacking);
            assert_eq!(node.effects, SN_EFFECT_FILTERS | SN_EFFECT_BACKDROP);
            assert_eq!((paint.filter_count, paint.backdrop_count), (1, 2));
            let backdrop = unsafe { std::slice::from_raw_parts(paint.backdrop, 2) };
            assert_eq!((backdrop[0].kind, backdrop[0].amount), (0, 4.0));
            assert_eq!(backdrop[1].kind, 7);
        },
    );
    let mut b = Builder::new();
    b.sheet(".a { mix-blend-mode: screen; backdrop-filter: blur(2px); }");
    let a = b.element(BODY, "div", &[("class", "a")]);
    let mut core = b.core();
    assert_eq!(value(&mut core, a, "mix-blend-mode"), "screen");
    assert_eq!(value(&mut core, a, "backdrop-filter"), "blur(2px)");
}

#[test]
fn pressed_controls_reach_the_host() {
    use nativium_core::ffi::{sn_core_apply, sn_core_free, sn_core_new, sn_core_press};
    let strings = [
        str_of("input"),
        str_of("type"),
        str_of("checkbox"),
        str_of("fieldset"),
        str_of("disabled"),
        str_of(""),
    ];
    let (checkbox, fieldset, locked) = (2, 3, 4);
    let words = [
        op::CREATE_ELEMENT,
        checkbox,
        0,
        op::SET_ATTR,
        checkbox,
        1,
        2,
        op::INSERT,
        BODY,
        checkbox,
        op::NONE,
        op::CREATE_ELEMENT,
        fieldset,
        3,
        op::SET_ATTR,
        fieldset,
        4,
        5,
        op::INSERT,
        BODY,
        fieldset,
        op::NONE,
        op::CREATE_ELEMENT,
        locked,
        0,
        op::SET_ATTR,
        locked,
        1,
        2,
        op::INSERT,
        fieldset,
        locked,
        op::NONE,
    ];
    let pressed = |core: *mut nativium_core::ffi::SnCore, id: u32| unsafe {
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        std::slice::from_raw_parts(changes.nodes, changes.count)
            .iter()
            .find(|node| node.id == id)
            .map(|node| node.pressed)
    };
    unsafe {
        let core = sn_core_new(std::ptr::null_mut(), measure, None);
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            strings.len()
        ));
        assert_eq!(pressed(core, checkbox), Some(false));
        sn_core_press(core, checkbox);
        assert_eq!(pressed(core, checkbox), Some(true));
        sn_core_press(core, u32::MAX);
        assert_eq!(pressed(core, checkbox), Some(false));
        sn_core_press(core, locked);
        assert_eq!(pressed(core, locked), None);
        sn_core_free(core);
    }
}

#[test]
fn background_shorthand_takes_text_clip() {
    with_card(
        "background: linear-gradient(#111827, #ef4444) text;",
        |_, _, paint| {
            assert_eq!(paint.layer_count, 1);
            let layer = unsafe { *paint.layers };
            assert_eq!((layer.kind, layer.clip), (2, 3));
        },
    );
    with_card("background: url(a.png) content-box text;", |_, _, paint| {
        let layer = unsafe { *paint.layers };
        assert_eq!(layer.clip, 3);
    });
}

#[test]
fn resolution_media_queries_follow_the_screen_scale() {
    use nativium_core::style::media_matches;
    let env = Env {
        scale: 3.0,
        ..Env::default()
    };
    let cases = [
        ("(resolution: 3dppx)", true),
        ("(resolution: 3x)", true),
        ("(resolution: 288dpi)", true),
        ("(min-resolution: 2dppx)", true),
        ("(max-resolution: 2dppx)", false),
        ("(min-resolution: 192dpi)", true),
        ("(resolution >= 2x)", true),
        ("(2x < resolution < 4x)", true),
        ("(resolution < 3x)", false),
        ("(-webkit-min-device-pixel-ratio: 2)", true),
        ("(-webkit-device-pixel-ratio: 3)", true),
        ("(-webkit-max-device-pixel-ratio: 2)", false),
        ("(min-width: 2x)", false),
        ("(width >= 2x)", false),
    ];
    for (query, expected) in cases {
        assert_eq!(media_matches(query, &env), expected, "{query}");
    }
    let low = Env {
        scale: 1.0,
        ..Env::default()
    };
    assert!(media_matches("(max-resolution: 1.5dppx)", &low));
}

#[test]
fn contrast_and_transparency_follow_the_system_settings() {
    use nativium_core::style::media_matches;
    let env = Env {
        more_contrast: true,
        reduced_transparency: true,
        ..Env::default()
    };
    let cases = [
        ("(prefers-contrast)", true),
        ("(prefers-contrast: more)", true),
        ("(prefers-contrast: less)", false),
        ("(prefers-contrast: custom)", false),
        ("(prefers-contrast: no-preference)", false),
        ("(prefers-reduced-transparency)", true),
        ("(prefers-reduced-transparency: reduce)", true),
        ("(prefers-reduced-transparency: no-preference)", false),
    ];
    for (query, expected) in cases {
        assert_eq!(media_matches(query, &env), expected, "{query}");
    }
}

#[test]
fn dynamic_range_and_inverted_colors_follow_the_display_and_smart_invert() {
    use nativium_core::style::{Profile, media_matches};
    let standard = Env {
        profile: Profile::Android,
        ..Env::default()
    };
    let high = Env {
        high_dynamic_range: true,
        inverted_colors: true,
        ..standard
    };
    let ios = Env {
        profile: Profile::Ios,
        ..high
    };
    let cases = [
        ("(dynamic-range: standard)", &standard, true),
        ("(dynamic-range: high)", &standard, false),
        ("(dynamic-range: standard)", &high, true),
        ("(dynamic-range: high)", &high, true),
        ("(dynamic-range)", &standard, true),
        ("(inverted-colors)", &high, false),
        ("(inverted-colors: inverted)", &high, false),
        ("(inverted-colors: inverted)", &ios, true),
        ("(inverted-colors: none)", &ios, false),
        (
            "(inverted-colors: none)",
            &Env {
                inverted_colors: false,
                ..ios
            },
            true,
        ),
    ];
    for (query, env, expected) in cases {
        assert_eq!(media_matches(query, env), expected, "{query}");
    }
}

#[test]
fn any_pointer_and_any_hover_report_every_attached_input_while_the_primary_stays_touch() {
    use nativium_core::style::media_matches;
    let touch = Env::default();
    let mouse = Env {
        any_hover: true,
        any_fine_pointer: true,
        ..touch
    };
    let pencil = Env {
        any_fine_pointer: true,
        ..touch
    };
    let cases = [
        ("(any-pointer: coarse)", &touch, true),
        ("(any-pointer: fine)", &touch, false),
        ("(any-hover: none)", &touch, true),
        ("(any-hover)", &touch, false),
        ("(pointer: coarse)", &mouse, true),
        ("(pointer: fine)", &mouse, false),
        ("(hover: none)", &mouse, true),
        ("(hover)", &mouse, false),
        ("(any-pointer: coarse)", &mouse, true),
        ("(any-pointer: fine)", &mouse, true),
        ("(any-pointer)", &mouse, true),
        ("(any-hover: hover)", &mouse, true),
        ("(any-hover: none)", &mouse, false),
        ("(any-hover)", &mouse, true),
        ("(any-pointer: fine)", &pencil, true),
        ("(any-hover: hover)", &pencil, false),
        ("(any-pointer: none)", &pencil, false),
    ];
    for (query, env, expected) in cases {
        assert_eq!(media_matches(query, env), expected, "{query}");
    }
}

#[test]
fn media_features_match_chromium_on_a_phone() {
    use nativium_core::style::media_matches;
    let env = Env {
        scale: 3.0,
        ..Env::default()
    };
    let cases = [
        ("(aspect-ratio)", true),
        ("(aspect-ratio: 390/844)", true),
        ("(min-aspect-ratio: 1/3)", true),
        ("(max-aspect-ratio: 1/2)", true),
        ("(aspect-ratio > 1/3)", true),
        ("(aspect-ratio: 0.462)", false),
        ("(aspect-ratio: 390 / 844)", true),
        ("(device-width: 390px)", true),
        ("(device-height: 844px)", true),
        ("(min-device-width: 300px)", true),
        ("(device-aspect-ratio: 390/844)", true),
        ("(device-width)", true),
        ("(color-gamut)", true),
        ("(color-gamut: srgb)", true),
        ("(color-gamut: p3)", false),
        ("(color-index)", false),
        ("(color-index: 0)", true),
        ("(min-color-index: 0)", true),
        ("(monochrome)", false),
        ("(monochrome: 0)", true),
        ("(dynamic-range: standard)", true),
        ("(dynamic-range: high)", false),
        ("(dynamic-range)", true),
        ("(prefers-contrast)", false),
        ("(prefers-contrast: no-preference)", true),
        ("(prefers-contrast: more)", false),
        ("(prefers-reduced-transparency: no-preference)", true),
        ("(prefers-reduced-transparency)", false),
        ("(scan)", false),
        ("(scan: progressive)", false),
        ("(scan: interlace)", false),
        ("(update)", true),
        ("(update: fast)", true),
        ("(update: slow)", false),
        ("(grid)", false),
        ("(grid: 0)", true),
        ("(grid: 1)", false),
        ("(overflow-block: scroll)", true),
        ("(overflow-block)", true),
        ("(overflow-inline: scroll)", true),
        ("(display-mode)", true),
        ("(-webkit-transform-3d)", true),
        ("(-webkit-transform-3d: 1)", true),
        ("(-webkit-transform-3d: 0)", false),
        ("(horizontal-viewport-segments: 1)", true),
        ("(vertical-viewport-segments: 1)", true),
        ("(horizontal-viewport-segments)", true),
        ("not (foo)", false),
        ("(foo)", false),
        ("(color: 8)", true),
        ("(min-color: 1)", true),
        ("(color)", true),
        ("(width: 390px) and (foo)", false),
        ("(width > 1px) or (foo)", true),
        ("(300px < width <= 390px)", true),
        ("(width: 390px)", true),
        ("(orientation: portrait)", true),
        ("(hover: none)", true),
        ("(pointer: coarse)", true),
        ("not (hover)", true),
        ("(min-grid: 0)", false),
        ("screen and (min-aspect-ratio: 1/3)", true),
    ];
    for (query, expected) in cases {
        assert_eq!(media_matches(query, &env), expected, "{query}");
    }
}

#[test]
fn wide_gamut_colors_reach_the_hosts_as_extended_srgb() {
    with_card("background: color(display-p3 1 0 0)", |_, node, _| {
        let color = node.background;
        assert!(color.r > 1.08 && color.r < 1.1, "{}", color.r);
        assert!(color.g < -0.2 && color.b < -0.1, "{} {}", color.g, color.b);
    });
    with_card("background: color(rec2020 0 1 0)", |_, node, _| {
        assert!(node.background.g > 1.0 && node.background.r < 0.0);
    });
    with_card("background: rgb(255 0 0)", |_, node, _| {
        let color = node.background;
        assert_eq!((color.r, color.g, color.b), (1.0, 0.0, 0.0));
    });
}

#[test]
fn text_decorations_reach_blockified_flex_items() {
    let mut b = Builder::new();
    b.sheet(".u { display: flex; text-decoration: underline; }");
    let parent = b.element(BODY, "div", &[("class", "u")]);
    let item = b.element(parent, "span", &[("style", "display: inline-block")]);
    let absolute = b.element(parent, "span", &[("style", "position: absolute")]);
    let mut core = b.core();
    core.update();
    let lines = |id: u32| core.style(id).expect("style").used_decoration().lines;
    assert_eq!(lines(item), 1);
    assert_eq!(lines(absolute), 0);
}

#[test]
fn each_decorating_box_keeps_its_own_style_and_color() {
    let mut b = Builder::new();
    b.sheet(
        ".outer { text-decoration: underline red; } .inner { color: blue; text-decoration: line-through; } .wavy { text-decoration: underline wavy green; }",
    );
    let outer = b.element(BODY, "p", &[("class", "outer")]);
    let inner = b.element(outer, "span", &[("class", "inner")]);
    let wavy = b.element(inner, "span", &[("class", "wavy")]);
    let mut core = b.core();
    core.update();
    let applied = core.style(wavy).expect("style").used_decoration();
    assert_eq!(applied.lines, 5);
    let summary: Vec<(u8, u8, [u8; 3])> = applied
        .applied
        .iter()
        .map(|item| {
            let color = item.color;
            let byte = |value: f32| (value * 255.0).round() as u8;
            (
                item.lines,
                item.style,
                [byte(color.r), byte(color.g), byte(color.b)],
            )
        })
        .collect();
    assert_eq!(
        summary,
        vec![
            (1, 0, [255, 0, 0]),
            (4, 0, [0, 0, 255]),
            (1, 4, [0, 128, 0])
        ]
    );
    assert_eq!(core.style(inner).expect("style").used_decoration().lines, 5);
}

#[test]
fn fonts_default_to_times_and_controls_to_arial() {
    let mut b = Builder::new();
    b.sheet(".p { font-family: Inter; }");
    let div = b.element(BODY, "div", &[]);
    let p = b.element(BODY, "div", &[("class", "p")]);
    let button = b.element(p, "button", &[]);
    let input = b.element(p, "input", &[]);
    let select = b.element(p, "select", &[]);
    let area = b.element(p, "textarea", &[]);
    let mut core = b.core();
    core.update();
    assert_eq!(value(&mut core, div, "font"), "16px Times");
    assert_eq!(value(&mut core, div, "font-family"), "Times");
    assert_eq!(value(&mut core, p, "font-family"), "Inter");
    for id in [button, input, select] {
        assert_eq!(value(&mut core, id, "font"), "13.3333px Arial");
    }
    assert_eq!(value(&mut core, area, "font"), "13.3333px monospace");
}

struct Proportional;

impl nativium_core::text::TextMeasurer for Proportional {
    fn measure(
        &self,
        text: &str,
        style: &nativium_core::style::ComputedStyle,
    ) -> nativium_core::text::Measured {
        let size = style.font_size;
        nativium_core::text::Measured {
            width: text.chars().count() as f32 * size * 0.6,
            ascent: size * 0.8,
            descent: size * 0.2,
            line_height: size,
            x_height: size * 0.5,
            avg_char_width: (size * 0.5).round().max(size * 0.5),
            max_char_width: size * 0.9,
            vertical: 0.0,
            float_ascent: 0.0,
            underline_position: 0.0,
            underline_thickness: 0.0,
            cap_height: 0.0,
            used: [0.0, 0.0],
            typo: [0.0; 2],
        }
    }
}

#[test]
fn text_controls_size_from_the_average_character_width() {
    let mut b = Builder::new();
    b.sheet("input, textarea { font: 10px Sans; overflow: hidden } .odd { font-size: 9px } .listed { font-family: Helvetica, Sans }");
    let input = b.element(BODY, "input", &[]);
    let short = b.element(BODY, "input", &[("size", "4")]);
    let listed = b.element(BODY, "input", &[("class", "listed")]);
    let odd_input = b.element(BODY, "input", &[("size", "4"), ("class", "odd")]);
    let area = b.element(BODY, "textarea", &[("cols", "10")]);
    let odd = b.element(BODY, "textarea", &[("cols", "10"), ("class", "odd")]);
    let listed_area = b.element(BODY, "textarea", &[("cols", "10"), ("class", "listed")]);
    let mut core = Core::new(Box::new(Proportional));
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        ..Env::default()
    });
    core.apply(&b.words, &b.strings).expect("ops apply");
    assert_eq!(value(&mut core, input, "width"), "104px");
    assert_eq!(value(&mut core, short, "width"), "24px");
    assert_eq!(value(&mut core, listed, "width"), "120px");
    assert_eq!(value(&mut core, odd_input, "width"), "24px");
    assert_eq!(value(&mut core, area, "width"), "50px");
    assert_eq!(value(&mut core, odd, "width"), "50px");
    assert_eq!(value(&mut core, listed_area, "width"), "60px");
}

#[test]
fn a_scroller_on_one_axis_clips_hit_testing_on_both() {
    let mut b = Builder::new();
    b.sheet(
        "body { margin: 0; }
         .scroller { position: relative; height: 40px; overflow-y: auto; }
         .scroller > div { height: 100px; }
         .after { height: 20px; }",
    );
    let scroller = b.element(BODY, "div", &[("class", "scroller")]);
    b.element(scroller, "div", &[]);
    let after = b.element(BODY, "div", &[("class", "after")]);
    let mut core = b.core();
    assert_eq!(core.hit_test(10.0, 50.0), Some(after));
}

#[test]
fn the_page_or_the_body_scrolls_but_never_both_for_one_overflow() {
    let axes = |css: &str| {
        let mut b = Builder::new();
        b.sheet(&format!(
            "html, body {{ height: 100%; margin: 0 }} div {{ height: 3000px }} {css}"
        ));
        b.element(BODY, "div", &[]);
        let mut core = b.core();
        core.update();
        let of = |id: u32| {
            let node = core.rendered().iter().find(|node| node.id == id).unwrap();
            core.scroll_axes(node)
        };
        [of(nativium_core::tree::HTML), of(BODY)]
    };
    assert_eq!(axes(""), [2, 0]);
    assert_eq!(axes("body { overflow: auto }"), [2, 0]);
    assert_eq!(axes("body { overflow-x: hidden }"), [2, 0]);
    assert_eq!(axes("body { overflow: hidden }"), [0, 0]);
    assert_eq!(axes("html { overflow: hidden }"), [0, 0]);
    assert_eq!(
        axes("html { overflow: hidden } body { overflow: hidden scroll }"),
        [0, 2]
    );
    assert_eq!(
        axes("html { overflow: auto } body { overflow: hidden }"),
        [0, 0]
    );
}

#[test]
fn crossing_planes_draw_as_interleaved_fragments() {
    let mut b = Builder::new();
    b.sheet(
        ".scene { width: 240px; height: 160px; perspective: 500px; }
         .stage { position: relative; width: 240px; height: 160px; transform-style: preserve-3d; }
         .plane { position: absolute; left: 40px; top: 20px; width: 160px; height: 120px; }
         .first { background: crimson; transform: rotateY(40deg); }
         .second { background: royalblue; transform: rotateY(-40deg); }",
    );
    let scene = b.element(BODY, "div", &[("class", "scene")]);
    let stage = b.element(scene, "div", &[("class", "stage")]);
    let first = b.element(stage, "div", &[("class", "plane first")]);
    let second = b.element(stage, "div", &[("class", "plane second")]);
    let mut core = b.core();
    let mut frames = nativium_core::ffi::Frames::default();
    frames.collect(&mut core);
    let order = |id: u32| {
        let pieces = &frames.pieces[&id];
        assert_eq!(pieces[0].to_bits(), stage);
        let mut out = Vec::new();
        let mut at = 1;
        while at < pieces.len() {
            out.push(pieces[at]);
            at += 2 + 2 * pieces[at + 1] as usize;
        }
        out
    };
    let (a, b) = (order(first), order(second));
    assert!(a.len() > 1 && b.len() > 1);
    let low = |list: &[f32]| list.iter().copied().fold(f32::MAX, f32::min);
    let high = |list: &[f32]| list.iter().copied().fold(f32::MIN, f32::max);
    assert!(low(&a) < high(&b) && low(&b) < high(&a));
}

#[test]
fn all_resets_every_property_but_direction() {
    let mut b = Builder::new();
    b.sheet(
        ".outer { color: rgb(1, 2, 3); font-weight: 700; direction: rtl; margin-left: 4px; }
         .reset { all: initial; margin-left: 2px; }
         .inherit { all: inherit; }
         .unset { margin-left: 9px; all: unset; }
         .late { all: initial; }
         .late { color: rgb(0, 128, 0); }",
    );
    let outer = b.element(BODY, "div", &[("class", "outer")]);
    let reset = b.element(outer, "div", &[("class", "reset")]);
    let inherit = b.element(outer, "p", &[("class", "inherit")]);
    let unset = b.element(outer, "div", &[("class", "unset")]);
    let late = b.element(outer, "div", &[("class", "late")]);
    let mut core = b.core();
    assert_eq!(value(&mut core, reset, "color"), "rgb(0, 0, 0)");
    assert_eq!(value(&mut core, reset, "font-weight"), "400");
    assert_eq!(value(&mut core, reset, "display"), "inline");
    assert_eq!(value(&mut core, reset, "margin-left"), "2px");
    assert_eq!(value(&mut core, reset, "direction"), "rtl");
    assert_eq!(value(&mut core, inherit, "margin-left"), "4px");
    assert_eq!(value(&mut core, inherit, "margin-top"), "0px");
    assert_eq!(value(&mut core, unset, "color"), "rgb(1, 2, 3)");
    assert_eq!(value(&mut core, unset, "margin-left"), "0px");
    assert_eq!(value(&mut core, unset, "display"), "inline");
    assert_eq!(value(&mut core, late, "color"), "rgb(0, 128, 0)");
    assert_eq!(value(&mut core, late, "font-weight"), "400");
}

#[test]
fn the_platform_media_feature_follows_the_profile() {
    use nativium_core::style::{Profile, media_matches};
    for (profile, name, other) in [
        (Profile::Ios, "ios", "android"),
        (Profile::Android, "android", "ios"),
    ] {
        let env = Env {
            profile,
            ..Env::default()
        };
        assert!(media_matches(
            &format!("(-nativium-platform: {name})"),
            &env
        ));
        assert!(!media_matches(
            &format!("(-nativium-platform: {other})"),
            &env
        ));
        assert!(media_matches(
            &format!("not (-nativium-platform: {other})"),
            &env
        ));
        assert!(!media_matches("(-nativium-platform: web)", &env));
    }
}

#[test]
fn line_boxes_keep_fractions_of_a_pixel_on_every_platform() {
    use nativium_core::style::Profile;
    for profile in [Profile::Ios, Profile::Android] {
        for (font, height) in [("17px/1.4", 71.390_625), ("17px/23.8px", 71.390_625)] {
            let mut b = Builder::new();
            let text = b.element(BODY, "div", &[("style", &format!("font: {font} Ahem"))]);
            for line in ["one", "two", "three"] {
                b.text(text, line);
                b.element(text, "br", &[]);
            }
            let mut core = b.core();
            core.set_env(Env {
                profile,
                scale: 3.0,
                ..Env::default()
            });
            core.update();
            assert_eq!(core.absolute_frame(text).expect("frame").height, height);
        }
    }
}

#[test]
fn ios_reports_a_p3_screen_as_safari_does() {
    use nativium_core::style::{Profile, media_matches};
    let ios = Env {
        profile: Profile::Ios,
        ..Env::default()
    };
    for (query, expected) in [
        ("(color-gamut)", true),
        ("(color-gamut: srgb)", true),
        ("(color-gamut: p3)", true),
        ("(color-gamut: rec2020)", false),
        ("(color-gamut: other)", false),
    ] {
        assert_eq!(media_matches(query, &ios), expected, "{query}");
    }
}

#[test]
fn internal_media_features_match_only_in_the_user_agent_sheet() {
    use nativium_core::style::media_matches;
    let mut b = Builder::new();
    b.sheet(
        ".a { color: red; }
         @media (-internal-profile: android) { .a { color: blue; } }
         @media not (-internal-profile: ios) { .a { width: 7px; } }",
    );
    let a = b.element(BODY, "div", &[("class", "a")]);
    let date = b.element(BODY, "input", &[("type", "date")]);
    let mut core = b.core();
    assert_eq!(value(&mut core, a, "color"), "rgb(255, 0, 0)");
    assert_eq!(value(&mut core, a, "width"), "384px");
    assert_eq!(
        value(&mut core, date, "background-color"),
        "rgb(239, 239, 239)"
    );
    let env = Env::default();
    for query in [
        "(-internal-profile: android)",
        "not (-internal-profile: ios)",
        "(-internal-profile)",
        "(-INTERNAL-PROFILE: android)",
    ] {
        assert!(!media_matches(query, &env), "{query}");
    }
}

#[test]
fn read_write_follows_the_nearest_valid_contenteditable_like_chromium() {
    let mut b = Builder::new();
    b.sheet(":read-write { margin-left: 1px; }");
    let mut matched = Vec::new();
    for (outer, inner) in [
        ("", None),
        ("TRUE", None),
        ("false", None),
        ("plaintext-only", None),
        ("PLAINTEXT-ONLY", None),
        ("bogus", None),
        ("", Some("bogus")),
        ("false", Some("bogus")),
        ("true", Some("false")),
    ] {
        let host = b.element(BODY, "div", &[("contenteditable", outer)]);
        let parent = match inner {
            Some(value) => b.element(host, "div", &[("contenteditable", value)]),
            None => host,
        };
        let child = b.element(parent, "span", &[]);
        matched.push((parent, child));
    }
    let mut core = b.core();
    let found: Vec<(bool, bool)> = matched
        .into_iter()
        .map(|(parent, child)| {
            (
                value(&mut core, parent, "margin-left") == "1px",
                value(&mut core, child, "margin-left") == "1px",
            )
        })
        .collect();
    assert_eq!(
        found,
        vec![
            (true, true),
            (true, true),
            (false, false),
            (true, true),
            (true, true),
            (false, false),
            (true, true),
            (false, false),
            (false, false),
        ]
    );
}

#[test]
fn read_write_updates_descendants_when_contenteditable_changes() {
    let mut b = Builder::new();
    b.sheet(":read-write { margin-left: 1px; }");
    let host = b.element(BODY, "div", &[]);
    let middle = b.element(host, "div", &[("contenteditable", "bogus")]);
    let child = b.element(middle, "span", &[]);
    let mut core = b.core();
    assert_eq!(value(&mut core, child, "margin-left"), "0px");
    set_attr(&mut core, host, "contenteditable", "true");
    assert_eq!(value(&mut core, child, "margin-left"), "1px");
    set_attr(&mut core, middle, "contenteditable", "false");
    assert_eq!(value(&mut core, child, "margin-left"), "0px");
}

struct Fallback;

impl nativium_core::text::TextMeasurer for Fallback {
    fn measure(
        &self,
        text: &str,
        style: &nativium_core::style::ComputedStyle,
    ) -> nativium_core::text::Measured {
        let measured = Ahem.measure(text, style);
        if text.contains('文') {
            nativium_core::text::Measured {
                used: [style.font_size * 1.25, style.font_size * 0.5],
                ..measured
            }
        } else {
            measured
        }
    }
}

#[test]
fn normal_line_height_makes_room_for_fallback_fonts() {
    let mut b = Builder::new();
    b.sheet("div { font: 20px/normal Ahem; width: 300px }");
    let plain = b.element(BODY, "div", &[]);
    b.text(plain, "ab");
    let mixed = b.element(BODY, "div", &[]);
    b.text(mixed, "a文");
    let fixed = b.element(BODY, "div", &[("style", "line-height: 20px")]);
    b.text(fixed, "a文");
    let nested = b.element(BODY, "div", &[("style", "line-height: 20px")]);
    let span = b.element(nested, "span", &[("style", "line-height: normal")]);
    b.text(span, "a文");
    let wrapped = b.element(BODY, "div", &[("style", "width: 40px")]);
    b.text(wrapped, "ab 文");
    let mut core = Core::new(Box::new(Fallback));
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        ..Env::default()
    });
    core.apply(&b.words, &b.strings).expect("ops apply");
    let mut height = |id| core.frame(id).map(|frame| frame.height);
    assert_eq!(height(plain), Some(20.0));
    assert_eq!(height(mixed), Some(35.0));
    assert_eq!(height(fixed), Some(20.0));
    assert_eq!(height(nested), Some(35.0));
    assert_eq!(height(wrapped), Some(55.0));
}

struct Primary;

impl nativium_core::text::TextMeasurer for Primary {
    fn measure(
        &self,
        text: &str,
        style: &nativium_core::style::ComputedStyle,
    ) -> nativium_core::text::Measured {
        nativium_core::text::Measured {
            used: [style.font_size * 0.8, style.font_size * 0.2],
            ..Ahem.measure(text, style)
        }
    }
}

#[test]
fn text_fit_scales_the_used_font_extents() {
    let heights = |measurer: Box<dyn nativium_core::text::TextMeasurer>| {
        let mut b = Builder::new();
        b.sheet("div { font: 20px/normal Ahem; width: 100px; white-space: nowrap }");
        let shrink = b.element(BODY, "div", &[("style", "text-fit: shrink")]);
        b.text(shrink, "XXXXXXXXXX");
        let grow = b.element(BODY, "div", &[("style", "text-fit: grow")]);
        b.text(grow, "XXX");
        let mut core = Core::new(measurer);
        core.set_env(Env {
            width: 400.0,
            height: 800.0,
            ..Env::default()
        });
        core.apply(&b.words, &b.strings).expect("ops apply");
        [shrink, grow].map(|id| core.frame(id).map(|frame| frame.height))
    };
    let plain = heights(Box::new(Ahem));
    assert!(plain[0].is_some_and(|height| height < 20.0), "{plain:?}");
    assert_eq!(heights(Box::new(Primary)), plain);
}

#[test]
fn background_layers_fill_the_snapped_box_at_fractional_device_pixels() {
    use nativium_core::ffi::{SnEnv, sn_core_apply, sn_core_free, sn_core_new, sn_core_set_env};
    let style =
        "margin-top: 10.1px; width: 30px; height: 20px; background: linear-gradient(red, blue)";
    let strings = [str_of("div"), str_of("style"), str_of(style)];
    let words = [
        op::CREATE_ELEMENT,
        2,
        0,
        op::SET_ATTR,
        2,
        1,
        2,
        op::INSERT,
        BODY,
        2,
        op::NONE,
    ];
    unsafe {
        let core = sn_core_new(std::ptr::null_mut(), measure, None);
        sn_core_set_env(
            core,
            SnEnv {
                width: 390.0,
                height: 800.0,
                font_scale: 1.0,
                dark: false,
                hover: false,
                coarse_pointer: true,
                any_hover: false,
                any_fine_pointer: false,
                reduced_motion: false,
                more_contrast: false,
                reduced_transparency: false,
                inverted_colors: false,
                high_dynamic_range: false,
                safe_area: [0.0; 4],
                scale: 2.625,
            },
        );
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            strings.len()
        ));
        sn_commit_free(sn_core_commit(core, true, false));
        let layer = *sn_node_data_paint(committed_data(core, 2)).layers;
        let [width, height] = [layer.tile[2] * 2.625, layer.tile[3] * 2.625];
        assert!(
            (width - width.round()).abs() < 1e-3 && (height - height.round()).abs() < 1e-3,
            "{width} x {height}"
        );
        sn_core_free(core);
    }
}

#[test]
fn math_in_angle_contexts_matches_the_plain_values() {
    let pairs = [
        (
            "background-color",
            "hsl(calc(90deg + 30deg) 50% 50%)",
            "hsl(120deg 50% 50%)",
        ),
        (
            "background-color",
            "hsl(calc(100 + 20) 50% 50%)",
            "hsl(120 50% 50%)",
        ),
        (
            "background-color",
            "hsl(calc(60deg * 2), 50%, 50%)",
            "hsl(120deg, 50%, 50%)",
        ),
        (
            "background-color",
            "hwb(calc(200deg - 0.1turn) 20% 10%)",
            "hwb(164deg 20% 10%)",
        ),
        (
            "background-color",
            "oklch(0.6 0.1 calc(45deg * 3))",
            "oklch(0.6 0.1 135deg)",
        ),
        (
            "background-color",
            "hsl(atan2(1, 1) 70% 50%)",
            "hsl(45deg 70% 50%)",
        ),
        (
            "background-color",
            "rgb(calc(100 + 20) 0 0)",
            "rgb(120 0 0)",
        ),
        (
            "background-color",
            "hsl(120deg calc(25% * 2) 50%)",
            "hsl(120deg 50% 50%)",
        ),
        (
            "background-image",
            "linear-gradient(calc(45deg + 45deg), red, blue)",
            "linear-gradient(90deg, red, blue)",
        ),
        (
            "background-image",
            "conic-gradient(from calc(90deg / 2), red, blue)",
            "conic-gradient(from 45deg, red, blue)",
        ),
        (
            "background-image",
            "conic-gradient(red calc(45deg + 45deg), blue calc(0.5turn))",
            "conic-gradient(red 90deg, blue 180deg)",
        ),
        ("font-style", "oblique calc(10deg + 4deg)", "oblique 14deg"),
    ];
    let mut builder = Builder::new();
    let ids: Vec<(u32, u32)> = pairs
        .iter()
        .map(|(property, math, plain)| {
            let math = format!("{property}: {math}");
            let plain = format!("{property}: {plain}");
            (
                builder.element(BODY, "div", &[("style", &math)]),
                builder.element(BODY, "div", &[("style", &plain)]),
            )
        })
        .collect();
    let mut core = builder.core();
    core.update();
    for ((property, math, _), (with, without)) in pairs.iter().zip(ids) {
        let expected = value(&mut core, without, property);
        assert_ne!(expected, "", "{property}: {math}");
        assert_eq!(
            value(&mut core, with, property),
            expected,
            "{property}: {math}"
        );
    }
}

#[test]
fn view_transition_rules_keep_valid_descriptors_as_chromium_does() {
    let sheet = nativium_core::css::parse_sheet(
        "@view-transition { navigation: auto; types: slide fade; }
         @view-transition { navigation: AUTO; types: none; }
         @view-transition { navigation: sideways; types: a, b; }
         @view-transition { navigation: auto !important; types: -ua-x; }
         @view-transition { types: a none; }
         @view-transition { types: initial; }
         @view-transition x { navigation: auto; }
         @media (min-width: 1px) { @view-transition { navigation: auto; types: wide; } }",
        &|_, _| true,
    );
    let rules: Vec<(bool, Vec<String>, usize)> = sheet
        .view_transitions
        .iter()
        .map(|rule| (rule.navigation, rule.types.clone(), rule.media.len()))
        .collect();
    let owned = |types: &[&str]| {
        types
            .iter()
            .map(|&name| name.to_owned())
            .collect::<Vec<_>>()
    };
    assert_eq!(
        rules,
        vec![
            (true, owned(&["slide", "fade"]), 0),
            (true, Vec::new(), 0),
            (false, Vec::new(), 0),
            (false, Vec::new(), 0),
            (false, Vec::new(), 0),
            (false, Vec::new(), 0),
            (true, owned(&["wide"]), 1),
        ]
    );
}

#[test]
fn scrollbar_width_none_hides_scroll_indicators() {
    use nativium_core::ffi::{SN_SCROLL_NO_SCROLLBARS, sn_core_apply, sn_core_free, sn_core_new};
    let css = "body { margin: 0; }
               div { width: 100px; height: 50px; overflow: auto; }
               p { height: 200px; margin: 0; }
               .none { scrollbar-width: none; }";
    let strings = [
        str_of(css),
        str_of("div"),
        str_of("p"),
        str_of("class"),
        str_of("none"),
    ];
    let (hidden, shown, first, second) = (2, 3, 4, 5);
    let words = [
        op::ADD_SHEET,
        1,
        0,
        op::CREATE_ELEMENT,
        hidden,
        1,
        op::SET_ATTR,
        hidden,
        3,
        4,
        op::CREATE_ELEMENT,
        shown,
        1,
        op::CREATE_ELEMENT,
        first,
        2,
        op::CREATE_ELEMENT,
        second,
        2,
        op::INSERT,
        hidden,
        first,
        op::NONE,
        op::INSERT,
        shown,
        second,
        op::NONE,
        op::INSERT,
        BODY,
        hidden,
        op::NONE,
        op::INSERT,
        BODY,
        shown,
        op::NONE,
    ];
    unsafe {
        let core = sn_core_new(std::ptr::null_mut(), measure, None);
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            strings.len()
        ));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let scroll = |id: u32| {
            nodes
                .iter()
                .find(|node| node.id == id)
                .map(|node| node.scroll)
        };
        assert_eq!(
            scroll(hidden),
            scroll(shown).map(|axes| axes | SN_SCROLL_NO_SCROLLBARS)
        );
        assert_eq!(
            scroll(shown).map(|axes| axes & SN_SCROLL_NO_SCROLLBARS),
            Some(0)
        );
        assert_ne!(scroll(shown), Some(0));
        sn_core_free(core);
    }
}

#[test]
fn border_image_pieces_follow_the_repeat_rules() {
    use nativium_core::paint::border_image_pieces;
    let area = [0.0, 0.0, 80.0, 60.0];
    let stretch = border_image_pieces([30.0, 30.0], [10.0; 4], false, [10.0; 4], area, [0, 0]);
    assert_eq!(stretch.len(), 8);
    assert_eq!(stretch[4].source, [10.0, 0.0, 10.0, 10.0]);
    assert_eq!(stretch[4].dest, [10.0, 0.0, 60.0, 10.0]);
    assert_eq!(stretch[4].tile, [60.0, 10.0]);
    let repeat = border_image_pieces([30.0, 30.0], [10.0; 4], true, [5.0; 4], area, [1, 1]);
    assert_eq!(repeat.len(), 9);
    assert_eq!(repeat[4].tile, [5.0, 5.0]);
    assert_eq!(repeat[4].start, [2.5, 0.0]);
    assert_eq!(repeat[8].tile, [5.0, 5.0]);
    let round = border_image_pieces([30.0, 30.0], [10.0; 4], false, [8.0; 4], area, [2, 2]);
    assert_eq!(round[4].tile, [64.0 / 8.0, 8.0]);
    assert_eq!(round[6].tile, [8.0, 44.0 / 6.0]);
    let space = border_image_pieces([30.0, 30.0], [10.0; 4], false, [7.0; 4], area, [3, 3]);
    assert_eq!(space[4].tile, [7.0, 7.0]);
    assert_eq!(space[4].start[0], 7.0 + (66.0 - 63.0) / 10.0);
    assert_eq!(space[4].step[0], 7.0 + 0.3);
    let crowded = border_image_pieces([30.0, 30.0], [10.0; 4], false, [50.0; 4], area, [0, 0]);
    assert!(
        crowded[0].dest[2..]
            .iter()
            .all(|side| (side - 30.0).abs() < 1e-4)
    );
}

#[test]
fn border_image_edge_widths_snap_like_blink() {
    use nativium_core::paint::snap_edge_widths;
    assert_eq!(
        snap_edge_widths([10.5; 4], [0.0, 0.0, 42.0, 42.0]),
        [10.0; 4]
    );
    assert_eq!(
        snap_edge_widths([10.5, 21.0, 10.5, 21.0], [0.0, 0.0, 42.0, 21.0]),
        [11.0, 21.0, 10.0, 21.0]
    );
}

#[test]
fn background_attachment_places_layers_against_the_viewport_and_the_scrolled_content() {
    use nativium_core::ffi::{
        sn_commit_scroll, sn_commit_scroll_count, sn_core_apply, sn_core_free, sn_core_new,
        sn_core_request_scroll, sn_core_set_scroll, sn_core_tick,
    };
    let css = "body { margin: 0; }
               .fixed { margin: 50px 0 0 20px; width: 100px; height: 100px;
                 background: linear-gradient(red, blue) fixed; }
               .local { width: 100px; height: 100px; border: 5px solid; padding: 10px;
                 overflow: auto; background: linear-gradient(red, blue) local content-box; }
               .tall { height: 300px; }";
    let strings = [
        str_of(css),
        str_of("div"),
        str_of("class"),
        str_of("fixed"),
        str_of("local"),
        str_of("tall"),
    ];
    let (fixed, local, tall) = (2, 3, 4);
    let mut words = vec![op::ADD_SHEET, 1, 0];
    for (id, class) in [(fixed, 3), (local, 4), (tall, 5)] {
        words.extend([op::CREATE_ELEMENT, id, 1, op::SET_ATTR, id, 2, class]);
    }
    words.extend([
        op::INSERT,
        BODY,
        fixed,
        op::NONE,
        op::INSERT,
        BODY,
        local,
        op::NONE,
        op::INSERT,
        local,
        tall,
        op::NONE,
    ]);
    unsafe {
        let core = sn_core_new(std::ptr::null_mut(), measure, None);
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            strings.len()
        ));
        sn_commit_free(sn_core_commit(core, true, false));
        let paint = sn_node_data_paint(committed_data(core, fixed));
        let layer = std::slice::from_raw_parts(paint.layers, paint.layer_count)[0];
        assert_eq!(layer.origin[..2], [-20.0, -50.0]);
        let paint = sn_node_data_paint(committed_data(core, local));
        let layer = std::slice::from_raw_parts(paint.layers, paint.layer_count)[0];
        assert_eq!((layer.origin, layer.clip), ([15.0, 15.0, 100.0, 300.0], 2));
        assert!(sn_core_set_scroll(core, local, 0.0, 30.0));
        sn_core_tick(core, 0.0);
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        assert!(nodes.iter().any(|node| node.id == local));
        let paint = sn_node_data_paint(committed_data(core, local));
        let layer = std::slice::from_raw_parts(paint.layers, paint.layer_count)[0];
        assert_eq!(layer.origin, [15.0, -15.0, 100.0, 300.0]);
        let paint = sn_node_data_paint(committed_data(core, fixed));
        let layer = std::slice::from_raw_parts(paint.layers, paint.layer_count)[0];
        assert_eq!(layer.origin[..2], [-20.0, -50.0]);
        assert!(sn_core_set_scroll(
            core,
            nativium_core::tree::HTML,
            0.0,
            40.0
        ));
        sn_core_tick(core, 0.0);
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        assert!(nodes.iter().any(|node| node.id == fixed));
        let paint = sn_node_data_paint(committed_data(core, fixed));
        let layer = std::slice::from_raw_parts(paint.layers, paint.layer_count)[0];
        assert_eq!(layer.origin[..2], [-20.0, -10.0]);
        sn_core_request_scroll(core, local, 0.0, 50.0);
        let commit = sn_core_commit(core, true, false);
        assert_eq!(sn_commit_scroll_count(commit), 1);
        let (mut id, mut offset) = (0, [0.0f32; 2]);
        sn_commit_scroll(commit, 0, &raw mut id, offset.as_mut_ptr());
        assert_eq!((id, offset), (local, [0.0, 50.0]));
        let paint = sn_node_data_paint(committed_data(core, local));
        let layer = std::slice::from_raw_parts(paint.layers, paint.layer_count)[0];
        assert_eq!(layer.origin, [15.0, -35.0, 100.0, 300.0]);
        sn_commit_free(commit);
        let commit = sn_core_commit(core, true, false);
        assert_eq!(sn_commit_scroll_count(commit), 0);
        sn_commit_free(commit);
        sn_core_free(core);
    }
}

fn profiled(b: &Builder, env: Env) -> Core {
    let mut core = Core::new(Box::new(Ahem));
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        ..env
    });
    core.apply(&b.words, &b.strings).expect("ops apply");
    core
}

#[test]
fn apple_system_colors_resolve_on_ios_as_in_safari() {
    use nativium_core::style::Profile;
    let mut b = Builder::new();
    b.sheet(
        ".l { color: -apple-system-secondary-label; background-color: -apple-system-opaque-fill; }
         .d { color-scheme: dark; color: -apple-system-blue; border-top-color: -APPLE-SYSTEM-separator; }
         .f { color: rgb(1, 2, 3); color: -apple-system-tertiary-fill; background-color: -apple-system-quinary-label; }
         @supports (color: -apple-system-label) { .s { width: 7px; } }",
    );
    let light = b.element(BODY, "div", &[("class", "l")]);
    let dark = b.element(BODY, "div", &[("class", "d")]);
    let fill = b.element(BODY, "div", &[("class", "f")]);
    let supports = b.element(BODY, "div", &[("class", "s")]);
    let ios = Env {
        profile: Profile::Ios,
        ..Env::default()
    };
    let mut core = profiled(&b, ios);
    assert_eq!(value(&mut core, light, "color"), "rgba(60, 60, 67, 0.6)");
    assert_eq!(
        value(&mut core, light, "background-color"),
        "rgb(228, 228, 229)"
    );
    assert_eq!(value(&mut core, dark, "color"), "rgb(0, 145, 255)");
    assert_eq!(
        value(&mut core, dark, "border-top-color"),
        "rgba(84, 84, 88, 0.5)"
    );
    assert_eq!(value(&mut core, fill, "color"), "rgb(1, 2, 3)");
    assert_eq!(
        value(&mut core, fill, "background-color"),
        "rgba(0, 0, 0, 0)"
    );
    assert_eq!(value(&mut core, supports, "width"), "7px");
    let mut contrast = profiled(
        &b,
        Env {
            more_contrast: true,
            ..ios
        },
    );
    assert_eq!(
        value(&mut contrast, light, "color"),
        "rgba(60, 60, 67, 0.8)"
    );
    assert_eq!(value(&mut contrast, dark, "color"), "rgb(92, 184, 255)");
    let mut android = profiled(
        &b,
        Env {
            profile: Profile::Android,
            ..Env::default()
        },
    );
    assert_eq!(value(&mut android, light, "color"), "rgb(0, 0, 0)");
    assert_eq!(value(&mut android, supports, "width"), "384px");
}

#[test]
fn medium_rounds_the_scaled_font_size_as_in_chrome() {
    let mut b = Builder::new();
    b.sheet("div { width: 1rem; } p { width: calc(env(preferred-text-scale) * 100px); }");
    let div = b.element(BODY, "div", &[]);
    let p = b.element(BODY, "p", &[]);
    for (scale, rem, text) in [
        (1.3, "21px", "130px"),
        (1.15, "18px", "115px"),
        (0.85, "14px", "85px"),
    ] {
        let mut core = profiled(
            &b,
            Env {
                font_scale: scale,
                ..Env::default()
            },
        );
        assert_eq!(value(&mut core, div, "width"), rem);
        assert_eq!(value(&mut core, p, "width"), text);
    }
}

#[test]
fn system_font_keywords_resolve_as_in_chromium() {
    let mut b = Builder::new();
    b.sheet(
        "div { font: italic small-caps bold 20px/30px serif; }
         .c { font: caption; }
         .w { font: -WEBKIT-control; }
         .x { font: caption serif; }",
    );
    let caption = b.element(BODY, "div", &[("class", "c")]);
    let control = b.element(BODY, "div", &[("class", "w")]);
    let invalid = b.element(BODY, "div", &[("class", "x")]);
    let mut core = b.core();
    for (property, expected) in [
        ("font-family", "Arial"),
        ("font-size", "16px"),
        ("font-weight", "400"),
        ("font-style", "normal"),
        ("font-variant-caps", "normal"),
        ("line-height", "normal"),
    ] {
        assert_eq!(value(&mut core, caption, property), expected);
    }
    assert_eq!(value(&mut core, control, "font-size"), "13.3333px");
    assert_eq!(value(&mut core, invalid, "font-size"), "20px");
}

#[test]
fn apple_text_styles_follow_dynamic_type_on_ios() {
    use nativium_core::style::Profile;
    let mut b = Builder::new();
    b.sheet(
        ".h { font: bold 30px serif; line-height: 3; font: -apple-system-headline; }
         .b { font: -apple-system-body; }
         .t { font: -apple-system-title4; }
         .x { font: 10px serif; font: -apple-system-body serif; font-size: -apple-system-body; }",
    );
    let headline = b.element(BODY, "div", &[("class", "h")]);
    let body = b.element(BODY, "div", &[("class", "b")]);
    let title = b.element(BODY, "div", &[("class", "t")]);
    let invalid = b.element(BODY, "div", &[("class", "x")]);
    let ios = Env {
        profile: Profile::Ios,
        ..Env::default()
    };
    let mut core = profiled(&b, ios);
    assert_eq!(
        value(&mut core, headline, "font-family"),
        "UICTFontTextStyleHeadline"
    );
    assert_eq!(value(&mut core, headline, "font-size"), "17px");
    assert_eq!(value(&mut core, headline, "font-weight"), "590");
    assert_eq!(value(&mut core, headline, "line-height"), "normal");
    assert_eq!(value(&mut core, body, "font-weight"), "400");
    assert_eq!(value(&mut core, title, "font-size"), "38px");
    assert_eq!(value(&mut core, title, "font-weight"), "860");
    assert_eq!(value(&mut core, invalid, "font-size"), "10px");
    let mut large = profiled(
        &b,
        Env {
            font_scale: 2.816_667,
            ..ios
        },
    );
    assert_eq!(value(&mut large, body, "font-size"), "53px");
    assert_eq!(value(&mut large, title, "font-size"), "38px");
    let mut small = profiled(
        &b,
        Env {
            font_scale: 0.863_333,
            ..ios
        },
    );
    assert_eq!(value(&mut small, headline, "font-size"), "14px");
    let mut android = profiled(
        &b,
        Env {
            profile: Profile::Android,
            ..Env::default()
        },
    );
    assert_eq!(value(&mut android, body, "font-size"), "16px");
}

#[test]
fn the_system_sheet_sets_agent_custom_properties() {
    let mut b = Builder::new();
    b.sheet(
        ".a { color: var(--md-sys-color-primary); } .b { --md-sys-color-primary: rgb(1, 2, 3); }",
    );
    let a = b.element(BODY, "div", &[("class", "a")]);
    let dark = b.element(
        BODY,
        "div",
        &[("class", "a"), ("style", "color-scheme: dark")],
    );
    let author = b.element(BODY, "div", &[("class", "a b")]);
    let mut core = b.core();
    assert_eq!(value(&mut core, a, "color"), "rgb(0, 0, 0)");
    core.set_system_sheet(":root { --md-sys-color-primary: light-dark(#6750a4, #d0bcff); }");
    assert_eq!(value(&mut core, a, "color"), "rgb(103, 80, 164)");
    assert_eq!(value(&mut core, dark, "color"), "rgb(208, 188, 255)");
    assert_eq!(value(&mut core, author, "color"), "rgb(1, 2, 3)");
    core.set_system_sheet("");
    assert_eq!(value(&mut core, a, "color"), "rgb(0, 0, 0)");
}
