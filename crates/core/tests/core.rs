use nativium_core::ffi::{committed_data, sn_commit_free, sn_core_commit, sn_node_data_paint};
use nativium_core::layout::Frame;
use nativium_core::style::Env;
use nativium_core::text::Ahem;
use nativium_core::tree::BODY;
use nativium_core::{Core, op};

struct Builder {
    words: Vec<u32>,
    strings: Vec<String>,
    next: u32,
    svg: Vec<u32>,
}

impl Builder {
    fn new() -> Self {
        Self {
            words: Vec::new(),
            strings: Vec::new(),
            next: 2,
            svg: Vec::new(),
        }
    }

    fn string(&mut self, value: &str) -> u32 {
        self.strings.push(value.to_owned());
        (self.strings.len() - 1) as u32
    }

    fn element(&mut self, parent: u32, tag: &str, attrs: &[(&str, &str)]) -> u32 {
        let id = self.next;
        self.next += 1;
        let is_svg = tag == "svg" || self.svg.contains(&parent);
        if is_svg && tag != "foreignObject" {
            self.svg.push(id);
        }
        let name = self.string(tag);
        if is_svg {
            let namespace = self.string("http://www.w3.org/2000/svg");
            self.words
                .extend([op::CREATE_ELEMENT_NS, id, name, namespace]);
        } else {
            self.words.extend([op::CREATE_ELEMENT, id, name]);
        }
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

    fn core_with(&self, measurer: Box<dyn nativium_core::text::TextMeasurer>) -> Core {
        let mut core = Core::new(measurer);
        core.set_env(Env {
            width: 400.0,
            height: 800.0,
            ..Env::default()
        });
        core.apply(&self.words, &self.strings).expect("ops apply");
        core
    }

    fn ffi(&self) -> *mut nativium_core::ffi::SnCore {
        use nativium_core::ffi::{SnFont, SnMeasured, SnStr, sn_core_apply, sn_core_new};
        extern "C" fn measure(
            _: *mut std::ffi::c_void,
            text: SnStr,
            font: *const SnFont,
        ) -> SnMeasured {
            let size = unsafe { &*font }.size;
            let text = unsafe { std::slice::from_raw_parts(text.ptr, text.len) };
            SnMeasured {
                width: std::str::from_utf8(text).map_or(0, |text| text.chars().count()) as f32
                    * size,
                ascent: size * 0.8,
                descent: size * 0.2,
                line_height: size,
                x_height: size * 0.8,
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
        let strings: Vec<SnStr> = self
            .strings
            .iter()
            .map(|text| SnStr {
                ptr: text.as_ptr(),
                len: text.len(),
            })
            .collect();
        unsafe {
            let core = sn_core_new(std::ptr::null_mut(), measure, None);
            assert!(sn_core_apply(
                core,
                self.words.as_ptr(),
                self.words.len(),
                strings.as_ptr(),
                strings.len(),
            ));
            sn_commit_free(sn_core_commit(core, true, false));
            core
        }
    }
}

fn frame(x: f32, y: f32, width: f32, height: f32) -> Option<Frame> {
    Some(Frame {
        x,
        y,
        width,
        height,
    })
}

#[test]
fn body_margin_and_block_width() {
    let mut b = Builder::new();
    let div = b.element(BODY, "div", &[("style", "height: 10px")]);
    let mut core = b.core();
    assert_eq!(core.absolute_frame(BODY), frame(8.0, 8.0, 384.0, 10.0));
    assert_eq!(core.absolute_frame(div), frame(8.0, 8.0, 384.0, 10.0));
}

#[test]
fn ahem_text_metrics() {
    let mut b = Builder::new();
    let div = b.element(BODY, "div", &[]);
    let text = b.text(div, "  Hello   world ");
    let mut core = b.core();
    assert_eq!(core.frame(text), frame(0.0, 0.0, 176.0, 16.0));
    assert_eq!(core.absolute_frame(div), frame(8.0, 8.0, 384.0, 16.0));
}

#[test]
fn text_wraps_at_container_width() {
    let mut b = Builder::new();
    let div = b.element(BODY, "div", &[("style", "width: 100px")]);
    let text = b.text(div, "aaaa bbbb cc");
    let mut core = b.core();
    assert_eq!(core.frame(text), frame(0.0, 0.0, 64.0, 48.0));
}

#[test]
fn cascade_specificity_importance_and_layers() {
    let mut b = Builder::new();
    b.sheet(
        "@layer base, utilities;
         @layer utilities { .a { color: red; padding: 1px; } }
         @layer base { div { color: blue; padding: 2px !important; } }
         #x { color: green; }
         .a.b { margin: 3px; }
         .a { margin: 4px; }",
    );
    let div = b.element(BODY, "div", &[("class", "a b"), ("id", "x")]);
    let mut core = b.core();
    let style = core.computed(div).expect("styled");
    assert_eq!(style.css_value("color").as_deref(), Some("rgb(0, 128, 0)"));
    assert_eq!(style.css_value("padding-top").as_deref(), Some("2px"));
    assert_eq!(style.css_value("margin-left").as_deref(), Some("3px"));
}

#[test]
fn nested_rules_resolve_against_their_parents() {
    let mut b = Builder::new();
    b.sheet(
        ".card { padding-top: 1px; .title { margin-top: 2px; } &.wide { width: 30px; } \
         > p { margin-left: 3px; } @media (min-width: 1px) { padding-left: 4px; .title { margin-left: 5px; } } \
         .a, .b { & + & { height: 6px; } } } \
         .x { --tone: #ff0000 /* red */; border-color: var(--tone); border-style: solid; }",
    );
    let card = b.element(BODY, "div", &[("class", "card wide x")]);
    let title = b.element(card, "p", &[("class", "title")]);
    let first = b.element(card, "i", &[("class", "a")]);
    let second = b.element(card, "i", &[("class", "b")]);
    let mut core = b.core();
    let card_style = core.computed(card).expect("styled");
    assert_eq!(card_style.css_value("padding-top").as_deref(), Some("1px"));
    assert_eq!(card_style.css_value("padding-left").as_deref(), Some("4px"));
    assert_eq!(card_style.css_value("width").as_deref(), Some("30px"));
    assert_eq!(
        card_style.css_value("border-bottom-color").as_deref(),
        Some("rgb(255, 0, 0)")
    );
    let title_style = core.computed(title).expect("styled");
    assert_eq!(title_style.css_value("margin-top").as_deref(), Some("2px"));
    assert_eq!(title_style.css_value("margin-left").as_deref(), Some("5px"));
    assert_eq!(
        core.computed(first)
            .expect("styled")
            .css_value("height")
            .as_deref(),
        Some("auto")
    );
    assert_eq!(
        core.computed(second)
            .expect("styled")
            .css_value("height")
            .as_deref(),
        Some("6px")
    );
}

#[test]
fn tailwind_variables_and_calc() {
    let mut b = Builder::new();
    b.sheet(
        "@layer theme { :root { --spacing: 0.25rem; --color-blue-500: oklch(62.3% 0.214 259.815); } }
         @layer utilities {
           .p-4 { padding: calc(var(--spacing) * 4); }
           .bg-blue-500 { background-color: var(--color-blue-500); }
           .w-full { width: 100%; }
           .text-lg { font-size: var(--text-lg, 1.125rem); line-height: var(--tw-leading, calc(1.75 / 1.125)); }
         }",
    );
    let div = b.element(BODY, "div", &[("class", "p-4 bg-blue-500 text-lg")]);
    let mut core = b.core();
    let style = core.computed(div).expect("styled");
    assert_eq!(style.css_value("padding-left").as_deref(), Some("16px"));
    assert_eq!(style.css_value("font-size").as_deref(), Some("18px"));
    assert_eq!(style.css_value("line-height").as_deref(), Some("28px"));
    assert_eq!(
        style.css_value("background-color").as_deref(),
        Some("oklch(0.623 0.214 259.815)")
    );
}

#[test]
fn media_queries_follow_the_viewport() {
    let mut b = Builder::new();
    b.sheet(
        ".box { width: 10px; }
         @media (width >= 40rem) { .box { width: 20px; } }
         @media (max-width: 500px) { .box { height: 5px; } }",
    );
    let div = b.element(BODY, "div", &[("class", "box")]);
    let mut core = b.core();
    assert_eq!(
        core.frame(div).map(|f| (f.width, f.height)),
        Some((10.0, 5.0))
    );
    core.set_env(Env {
        width: 800.0,
        height: 800.0,
        ..Env::default()
    });
    assert_eq!(
        core.frame(div).map(|f| (f.width, f.height)),
        Some((20.0, 0.0))
    );
}

#[test]
fn flex_centering() {
    let mut b = Builder::new();
    b.sheet(".c { display: flex; justify-content: center; align-items: center; height: 100px; } .i { width: 20px; height: 10px; }");
    let container = b.element(BODY, "div", &[("class", "c")]);
    let item = b.element(container, "div", &[("class", "i")]);
    let mut core = b.core();
    assert_eq!(core.frame(item), frame(182.0, 45.0, 20.0, 10.0));
}

#[test]
fn button_shrinks_to_fit_its_label() {
    let mut b = Builder::new();
    let button = b.element(BODY, "button", &[]);
    let label = b.text(button, "Count: 0");
    let mut core = b.core();
    let f = core.frame(button).expect("button frame");
    assert_eq!((f.width, f.height), (6825.0 / 64.0 + 16.0, 14.0 + 6.0));
    assert_eq!(core.frame(label).map(|l| (l.x, l.y)), Some((8.0, 3.0)));
}

#[test]
fn text_updates_relayout() {
    let mut b = Builder::new();
    let span = b.element(BODY, "span", &[]);
    let text = b.text(span, "1");
    let mut core = b.core();
    assert_eq!(core.frame(span).map(|f| f.width), Some(16.0));
    let strings = vec!["123".to_owned()];
    core.apply(&[op::SET_TEXT, text, 0], &strings)
        .expect("set text");
    assert_eq!(core.frame(span).map(|f| f.width), Some(48.0));
}

#[test]
fn query_matches_selectors_in_tree_order() {
    let mut b = Builder::new();
    let list = b.element(BODY, "ul", &[]);
    let first = b.element(list, "li", &[("data-title", "Buy milk")]);
    let first_input = b.element(first, "input", &[]);
    let second = b.element(list, "li", &[("data-title", "Call mom")]);
    let second_input = b.element(second, "input", &[]);
    let core = b.core();
    assert_eq!(
        core.query(BODY, "li:nth-child(2) input"),
        Some(vec![second_input])
    );
    assert_eq!(
        core.query(BODY, "[data-title='Buy milk'] input, li:last-child"),
        Some(vec![first_input, second])
    );
    assert_eq!(core.query(list, "ul li"), Some(vec![first, second]));
    assert_eq!(core.query(BODY, "li["), None);
}

#[test]
fn incremental_updates_match_a_full_update() {
    let sheets = [
        ".c + .c { border-top: 1px solid } li:first-child { height: 11px } li:last-child { height: 14px }",
        ".a ~ .d { width: 50px } li:nth-child(2n) { height: 12px } div:nth-last-child(3n) { padding-top: 2px }",
        ".b + .d .c { margin-right: 6px } li:first-child .c { width: 9px }",
        "div:has(> .x) { padding-left: 7px } .a:has(.e) .c { width: 13px } li:has(+ .b) { height: 15px } :has(> input:last-child) ~ p { margin-left: 3px } p:has(span:empty) { padding-top: 5px }",
        "[data-on] .c { margin-left: 4px } .a > [data-on=y] { width: 21px } [data-on] + .b { height: 17px } :is(.e, [data-on]) .d { padding-top: 3px } li:not(.a) > .c { opacity: 0.7 } .d:where(:not([data-on])) ~ .e .c { width: 8px } #i .c { margin-top: 5px } .d { padding-left: inherit } :nth-child(odd of [data-on], .b) { padding-bottom: 6px } .e:nth-last-child(1 of .d) .c { height: 11px }",
    ];
    let seeds = (1..7u32).map(|n| n.wrapping_mul(0x9e37_79b9) ^ 0x5bd1_e995);
    let patched: u32 = in_parallel(
        seeds.chain([
            0x2545_f491,
            0x9e37_79b9,
            0x85eb_ca6b,
            0xc2b2_ae35,
            0x27d4_eb2f,
            0x1656_67b1,
        ]),
        |seed| {
            sheets
                .iter()
                .map(|sheet| incremental_round_trip(seed, sheet, &["data-on", "id"]))
                .sum::<u32>()
        },
    )
    .into_iter()
    .sum();
    assert!(patched > 1200, "only {patched} layouts were patched");
}

fn in_parallel<T: Send>(seeds: impl Iterator<Item = u32>, run: impl Fn(u32) -> T + Sync) -> Vec<T> {
    std::thread::scope(|scope| {
        let run = &run;
        let handles: Vec<_> = seeds.map(|seed| scope.spawn(move || run(seed))).collect();
        handles
            .into_iter()
            .map(|handle| handle.join().expect("round trip thread"))
            .collect()
    })
}

#[test]
fn incremental_updates_with_shadow_roots_match_a_full_update() {
    let sheets = [
        ".a::part(p) { width: 11px } ::part(p) { margin-right: 2px } .b ::part(p) { height: 6px }",
        ".x .c { padding-top: 3px } [data-on]::part(p) { margin-left: 4px } [slot] { width: 15px }",
    ];
    in_parallel(
        (1..9u32).map(|n| n.wrapping_mul(0x85eb_ca6b) ^ 0x27d4_eb2f),
        |seed| {
            for sheet in sheets {
                incremental_round_trip(seed, sheet, &["data-on", "id", "slot"]);
            }
        },
    );
}

#[test]
fn incremental_hit_tests_match_a_full_update() {
    let sheets = [
        ".a { touch-action: pan-x } .x { touch-action: none } .e { pointer-events: none } .d { pointer-events: auto; border-radius: 40% } .b { overflow: scroll; height: 40px } li { corner-shape: bevel; border-radius: 9px }",
        ".c { clip-path: circle(40%) } .box { overflow: hidden; resize: both; height: 30px } .z { position: sticky; top: 3px } .abs { position: fixed; touch-action: pan-y } .d { visibility: hidden } .e { display: contents; touch-action: none } p { height: 14px; overflow: clip }",
    ];
    in_parallel(
        (1..9u32).map(|n| n.wrapping_mul(0xc2b2_ae35) ^ 0x1656_67b1),
        |seed| {
            for sheet in sheets {
                incremental_round_trip(seed, sheet, &["data-on", "inert"]);
            }
        },
    );
}

type Stage = fn(&mut Builder);

fn turned(b: &mut Builder) {
    for _ in 0..3 {
        let outer = b.element(BODY, "div", &[]);
        let deep = b.element(outer, "div", &[("class", "deep")]);
        for class in ["flat", "flat deep", "solid"] {
            let inner = b.element(deep, "div", &[("class", class)]);
            let last = b.element(inner, "div", &[("class", "flat")]);
            b.text(last, "turned");
        }
    }
}

fn shapes(b: &mut Builder) {
    for id in ["one", "two", "three"] {
        let svg = b.element(BODY, "svg", &[("width", "390"), ("height", "130")]);
        b.element(svg, "rect", &[("width", "150"), ("height", "120")]);
        let group = b.element(svg, "g", &[]);
        b.element(group, "circle", &[("id", id), ("cx", "240"), ("r", "60")]);
        let foreign = b.element(
            svg,
            "foreignObject",
            &[("x", "100"), ("width", "120"), ("height", "90")],
        );
        b.element(foreign, "div", &[]);
        b.element(svg, "ellipse", &[("cx", "300"), ("rx", "80"), ("ry", "60")]);
        let sprite = b.element(BODY, "svg", &[("width", "390"), ("height", "130")]);
        b.element(sprite, "use", &[("href", &format!("#{id}"))]);
    }
}

#[test]
fn patched_hit_tests_follow_transforms_and_shapes() {
    let cases: [(Stage, &str); 2] = [
        (
            turned,
            "div { min-height: 9px } .deep { perspective: 70px } .flat { transform: rotateY(40deg) scale(0.9); width: 60% } .solid { transform: rotateX(20deg) } .a { padding: 3.3px } .b { margin-top: 2.7px } .c { perspective: 200px } .d { transform: scale(1.3) } .e { transform: none }",
        ),
        (
            shapes,
            ".a { pointer-events: none } .b { pointer-events: all } .c { touch-action: none } .d { visibility: hidden } .e { transform: translate(60px, 20px) }",
        ),
    ];
    let patches = in_parallel(
        (1..9u32).map(|n| n.wrapping_mul(0x1b87_3593) ^ 0x7fed_c0a1),
        |seed| cases.map(|(stage, css)| patched_round_trip(seed, stage, css)),
    );
    for patched in patches {
        assert!(patched.iter().all(|&count| count > 30), "{patched:?}");
    }
}

#[test]
fn a_host_view_follows_the_pixel_that_its_transform_starts_on() {
    let mut b = Builder::new();
    b.sheet(
        ".deep { perspective: 70px; padding: 4px } .turned { transform: rotateY(40deg) scale(0.9) }
        .clip { overflow: hidden } .tilted { transform: rotate(3deg) } .low { margin-top: 2.7px }",
    );
    let deep = b.element(BODY, "div", &[("class", "deep")]);
    let turned = b.element(deep, "div", &[("class", "deep turned")]);
    let spacer = b.element(turned, "div", &[("class", "low")]);
    let clip = b.element(turned, "div", &[("class", "clip")]);
    b.element(clip, "div", &[("class", "tilted")]);
    let mut core = b.core();
    let mut frames = nativium_core::ffi::Frames::default();
    core.update();
    frames.collect(&mut core);
    set_class(&mut core, spacer, "");
    core.update();
    frames.collect(&mut core);
    assert!(frames.can_patch_hits());
    let mut fresh = nativium_core::ffi::Frames::default();
    fresh.collect(&mut core);
    assert_eq!(frames.known(), fresh.known());
}

#[test]
fn only_the_host_view_that_changed_is_sent_again() {
    let mut b = Builder::new();
    b.sheet(
        ".deep { perspective: 70px } .turned { transform: rotateY(180deg) scale(0.9) }
        .box { height: 9px } .red { background: red } .above { z-index: 1; position: relative }
        .faded { opacity: 0.5 } .small { transform: scale(0.5) }",
    );
    let mut boxes = Vec::new();
    for at in 0..2500 {
        let deep = b.element(BODY, "div", &[("class", "box deep")]);
        let class = if at % 2 == 0 { "box turned" } else { "box" };
        boxes.push(b.element(deep, "div", &[("class", class)]));
    }
    let mut core = b.core();
    let mut frames = nativium_core::ffi::Frames::default();
    core.update();
    frames.collect(&mut core);
    assert!(frames.nodes.len() > 5000);
    let target = boxes[1250];
    for class in ["red", "small", "above", "faded", ""] {
        set_class(&mut core, target, &format!("box {class}"));
        core.update();
        frames.collect(&mut core);
        let sent: Vec<u32> = frames.nodes.iter().map(|node| node.id).collect();
        assert_eq!(sent, [target], "class {class:?}");
        assert!(frames.removed.is_empty());
    }
}

fn set_class(core: &mut Core, id: u32, value: &str) {
    let mut batch = Builder::new();
    let (name, value) = (batch.string("class"), batch.string(value));
    batch.words.extend([op::SET_ATTR, id, name, value]);
    core.apply(&batch.words, &batch.strings).unwrap();
}

fn patched_round_trip(mut seed: u32, stage: Stage, css: &str) -> u32 {
    let mut random = move |bound: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed as usize % bound
    };
    let mut setup = Builder::new();
    setup.sheet(css);
    stage(&mut setup);
    let mut core = setup.core();
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        scale: 2.625,
        ..Env::default()
    });
    let elements: Vec<u32> = (BODY + 1..setup.next)
        .filter(|&id| core.tag(id).is_some())
        .collect();
    let classes: Vec<Option<String>> = elements
        .iter()
        .map(|&id| core.tree().element(id)?.attr("class").map(str::to_owned))
        .collect();
    let mut frames = nativium_core::ffi::Frames::default();
    let mut scene = None;
    let mut patched = 0;
    for round in 0..120 {
        core.update();
        frames.collect(&mut core);
        let hits = frames.hits(&core, scene.as_ref());
        let is_patched = frames.can_patch_hits();
        assert_eq!(
            hits.difference(&core.whole_hits()),
            None,
            "round {round}, patched: {is_patched}"
        );
        patched += u32::from(is_patched);
        scene = Some(hits);
        let at = random(elements.len());
        let own = classes[at].as_deref().unwrap_or_default();
        let mut batch = Builder::new();
        let name = batch.string("class");
        let value = batch.string(&format!(
            "{own} {}",
            ["a", "b", "c", "d", "e", ""][random(6)]
        ));
        batch
            .words
            .extend([op::SET_ATTR, elements[at], name, value]);
        core.apply(&batch.words, &batch.strings).unwrap();
    }
    patched
}

fn hits_over_the_page(scene: &std::sync::Arc<nativium_core::hits::Scene>) -> Vec<(u32, u8)> {
    let placed = scene
        .place(
            0,
            |id| {
                if id < nativium_core::tree::PSEUDO {
                    [0.0, (id % 5) as f32 * 3.0]
                } else {
                    [0.0, 0.0]
                }
            },
            |_| None,
        )
        .expect("the page has a root");
    (0..120)
        .map(|at| {
            let (column, row) = ((at % 8) as f32, (at / 8) as f32);
            placed
                .walk(None)
                .hit_page(column * 47.0 + 9.0, row * row * 3.5 + 9.0)
                .map_or((u32::MAX, 0), |hit| {
                    let is_pseudo = nativium_core::tree::is_pseudo(hit.target);
                    let target = if is_pseudo {
                        nativium_core::tree::PSEUDO
                    } else {
                        hit.target
                    };
                    (target, hit.touch)
                })
        })
        .collect()
}

const SHADOW_CSS: &str = "
    :host { padding-top: 3px }
    :host(.a) { margin-left: 5px }
    :host(.x) .c { width: 7px }
    :host([data-on]) span { height: 8px }
    ::slotted(.c) { height: 9px }
    ::slotted(*) { padding-left: 1px }
    ::slotted([data-on]) { margin-top: 2px }
    .c { border-left: 2px solid }
    span { color: blue }
    :host-context(.b) span { margin-top: 4px }
    :host-context([data-on]) .c { padding-bottom: 3px }
";

fn assignments(core: &Core, hosts: &[(u32, u32)], batch: &mut Builder) {
    let tree = core.tree();
    for &(host, root) in hosts {
        if tree.get(host).is_none() || tree.get(root).is_none() {
            continue;
        }
        let mut slots = Vec::new();
        let mut stack: Vec<u32> = tree.dom_children(root).collect();
        stack.reverse();
        while let Some(id) = stack.pop() {
            if tree
                .element(id)
                .is_some_and(|element| element.tag == "slot")
            {
                slots.push(id);
            }
            let start = stack.len();
            stack.extend(tree.dom_children(id));
            stack[start..].reverse();
        }
        let mut taken = Vec::new();
        for slot in slots {
            let name = tree
                .element(slot)
                .and_then(|element| element.attr("name"))
                .unwrap_or("")
                .to_owned();
            batch.words.extend([op::ASSIGN_SLOT, slot, op::NONE]);
            if taken.contains(&name) {
                continue;
            }
            for child in tree.dom_children(host) {
                let wanted = match &tree.node(child).kind {
                    nativium_core::tree::Kind::Element(element) => {
                        element.attr("slot").unwrap_or("")
                    }
                    nativium_core::tree::Kind::Text(_) => "",
                    _ => continue,
                };
                if wanted == name {
                    batch.words.extend([op::ASSIGN_SLOT, slot, child]);
                }
            }
            taken.push(name);
        }
    }
}

fn incremental_round_trip(seed: u32, extra: &str, names: &[&str]) -> u32 {
    let shadow = names.contains(&"slot");
    let css = "
        :root { --gap: 4px; font-size: 16px }
        .a { color: red; padding: var(--gap) }
        .b { font-size: 2em; --gap: 9px }
        .a .c { margin-left: 3px }
        .b > .c { margin-top: 1em }
        p:empty { height: 13px }
        .x:active .c { opacity: 0.5 }
        .x:focus-within { padding-left: 7px }
        input:focus { outline: none; width: 20px }
        .wide { font-size: 3rem }
        .e .c { margin-bottom: 2px }
        .hide { display: none }
        .inl { display: inline }
        .flex { display: flex; gap: 3px }
        .abs { position: absolute; top: 5px }
        .rtl { direction: rtl }
        .sup { vertical-align: super; font-size: 10px }
        .ib { display: inline-block; padding: 2px }
        .pw { white-space: pre-wrap }
        .j { text-align: justify; width: 90px }
        .clip { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; width: 50px }
        .box { padding: 0 3px; border: 1px solid; margin: 0 2px }
        .pct { width: 60%; text-indent: 5% }
        .vw { width: 30vw }
        .rel { position: relative; left: 2px }
        .z { position: relative; z-index: 2 }
        .neg { position: relative; z-index: -1; top: 3px }
        .fade { opacity: 0.5 }
        .turn { transform: rotate(3deg) }
        .deep { perspective: 100px }
        .tilt { transform: rotateY(20deg) }
        @media (width < 360px) { .d { padding-left: 11px } }
    ";
    let classes = [
        "a", "b", "c", "d", "e", "x", "wide", "a c", "b x", "e c", "hide", "inl", "flex", "abs",
        "inl c", "inl rtl", "inl sup", "ib", "pw", "j", "clip", "inl box", "pct", "vw", "rel", "z",
        "neg", "fade", "turn", "deep", "tilt", "rel a", "z c", "",
    ];
    let tags = ["div", "li", "p", "span", "input"];
    let mut seed = seed;
    let mut random = move |bound: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed as usize % bound
    };
    let mut setup = Builder::new();
    setup.sheet(&format!("{css}{extra}"));
    let mut incremental = setup.core();
    let mut batches = vec![(setup.words.clone(), setup.strings.clone(), None)];
    incremental.apply(&setup.words, &setup.strings).unwrap();
    let mut next = setup.next;
    let mut frames = nativium_core::ffi::Frames::default();
    let mut scene = None;
    let mut patched = 0;
    let mut width = 400.0;
    let mut hosts: Vec<(u32, u32)> = Vec::new();
    for round in 0..120 {
        let live: Vec<u32> = (BODY..next)
            .filter(|&id| incremental.tree().is_attached(id) && incremental.tag(id).is_some())
            .collect();
        let mut batch = Builder::new();
        batch.next = next;
        let mut removed = Vec::new();
        let quiet = round % 2 == 1;
        if shadow && !quiet && random(3) == 0 {
            let target = live[random(live.len())];
            let has_shadow = incremental
                .tree()
                .element(target)
                .is_none_or(|element| element.shadow.is_some() || element.tag == "input");
            if target != BODY && !has_shadow {
                let root = batch.next;
                batch.next += 1;
                let css = batch.string(SHADOW_CSS);
                batch.words.extend([
                    op::ATTACH_SHADOW,
                    target,
                    root,
                    op::ADD_SCOPED_SHEET,
                    10_000 + root,
                    css,
                    root,
                ]);
                let wrap = batch.element(root, "div", &[("class", "c")]);
                batch.element(wrap, "span", &[("part", "p")]);
                batch.element(wrap, "slot", &[]);
                batch.element(root, "slot", &[("name", "n")]);
                batch.element(root, "span", &[("class", "c"), ("part", "p q")]);
                hosts.push((target, root));
            }
        }
        for _ in 0..1 + random(4) {
            let target = live[random(live.len())];
            let target = match incremental.tree().element(target).and_then(|e| e.shadow) {
                Some(root) if shadow && random(2) == 0 => root,
                _ => target,
            };
            match if quiet { 5 + random(5) } else { random(10) } {
                0..=3 => {
                    let class = classes[random(classes.len())];
                    let tag = tags[random(tags.len())];
                    let id = batch.element(target, tag, &[("class", class)]);
                    let siblings: Vec<u32> = incremental
                        .tree()
                        .dom_element_children(target)
                        .filter(|sibling| !removed.contains(sibling))
                        .collect();
                    if !siblings.is_empty() {
                        let anchor = siblings[random(siblings.len())];
                        batch.words.extend([op::INSERT, target, id, anchor]);
                    }
                }
                6 | 7 if target != BODY => {
                    let (name, value) = (
                        batch.string("class"),
                        batch.string(classes[random(classes.len())]),
                    );
                    batch.words.extend([op::SET_ATTR, target, name, value]);
                }
                4 if target != BODY => {
                    batch.words.extend([op::REMOVE, target]);
                    removed.push(target);
                }
                5 if quiet || random(2) == 0 => {
                    let texts: Vec<u32> = incremental
                        .tree()
                        .children(target)
                        .filter(|&child| {
                            matches!(
                                incremental.tree().node(child).kind,
                                nativium_core::tree::Kind::Text(_)
                            )
                        })
                        .collect();
                    if let Some(&text) = texts.first() {
                        let value = batch.string(["hi", "hello there", "", "x"][random(4)]);
                        batch.words.extend([op::SET_TEXT, text, value]);
                    }
                }
                5 => {
                    batch.text(
                        target,
                        [
                            "hi",
                            "a longer run of words to wrap",
                            " ",
                            "\u{5e9}\u{5dc}\u{5d5}\u{5dd} world",
                        ][random(4)],
                    );
                }
                8 if target != BODY && random(3) == 0 => {
                    let name = batch.string(names[random(names.len())]);
                    match random(3) {
                        0 => batch.words.extend([op::REMOVE_ATTR, target, name]),
                        choice => {
                            let value = batch.string(["y", "i"][choice - 1]);
                            batch.words.extend([op::SET_ATTR, target, name, value]);
                        }
                    }
                }
                _ if target != BODY => {
                    batch
                        .words
                        .extend([op::SET_STATE, target, random(4) as u32]);
                }
                _ => {}
            }
        }
        next = batch.next;
        incremental.apply(&batch.words, &batch.strings).unwrap();
        if shadow {
            let mut assigned = Builder::new();
            assignments(&incremental, &hosts, &mut assigned);
            incremental
                .apply(&assigned.words, &assigned.strings)
                .unwrap();
            batch.words.extend_from_slice(&assigned.words);
        }
        let press = (round % 7 == 0).then(|| live.get(random(live.len())).copied());
        if let Some(target) = press {
            incremental.press(target);
        }
        if round % 4 == 2 {
            width = [400.0, 320.0, 377.5, 410.0, 150.0][random(5)];
            incremental.set_env(Env {
                width,
                height: 800.0,
                ..Env::default()
            });
        }
        incremental.update();
        frames.collect(&mut incremental);
        let hits = frames.hits(&incremental, scene.as_ref());
        assert_eq!(
            hits.difference(&incremental.whole_hits()),
            None,
            "round {round} patched hit tests"
        );
        scene = Some(hits);
        incremental.accessibility_changes();
        let stats = incremental.take_stats();
        if stats.laid_out > 0 && stats.full == 0 {
            patched += 1;
        }
        batches.push((batch.words, batch.strings, press));
        let mut full = setup.core();
        for (words, strings, press) in &batches {
            full.apply(words, strings).unwrap();
            if let Some(target) = press {
                full.press(*target);
            }
        }
        full.set_env(Env {
            width,
            height: 800.0,
            ..Env::default()
        });
        full.update();
        let normalize = |nodes: &[nativium_core::layout::RenderNode]| {
            nodes
                .iter()
                .map(|node| {
                    let pseudo = |id: u32| {
                        if nativium_core::tree::is_pseudo(id) {
                            nativium_core::tree::PSEUDO
                        } else {
                            id
                        }
                    };
                    let mut node = node.clone();
                    node.id = pseudo(node.id.min(nativium_core::layout::SYNTHETIC));
                    node.node = pseudo(node.node);
                    node.style_of = pseudo(node.style_of);
                    node.parent = node.parent.map(pseudo);
                    node
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(
            normalize(incremental.render_nodes()),
            normalize(full.render_nodes()),
            "round {round} layout"
        );
        for id in 0..next {
            if !incremental.tree().is_attached(id) {
                continue;
            }
            assert_eq!(
                incremental.style(id),
                full.style(id),
                "round {round}, node {id}"
            );
        }
        let whole = full.whole_hits();
        assert_eq!(
            scene.as_ref().map(hits_over_the_page),
            Some(hits_over_the_page(&whole)),
            "round {round} hit tests"
        );
        let mut fresh = nativium_core::ffi::Frames::default();
        fresh.collect(&mut incremental);
        assert_eq!(frames.known(), fresh.known(), "round {round} host views");
        if extra.contains("display: contents") {
            continue;
        }
        let geometry = |core: &mut Core| {
            (0..next)
                .filter_map(|id| {
                    let node = core.accessibility().node(id)?;
                    Some((id, node.bounds(), node.transform().copied()))
                })
                .collect::<Vec<_>>()
        };
        let updated = geometry(&mut incremental);
        incremental.rebuild_accessibility();
        let rebuilt = geometry(&mut incremental);
        for entry in &updated {
            if let Some(other) = rebuilt.iter().find(|other| other.0 == entry.0) {
                assert_eq!(entry, other, "round {round} accessibility bounds");
            }
        }
    }
    patched
}

#[test]
fn recreating_an_inserted_element_keeps_the_tree_acyclic() {
    let mut b = Builder::new();
    let head = b.string("head");
    let div = b.element(BODY, "div", &[("style", "height: 10px")]);
    for _ in 0..2 {
        b.words.extend([op::CREATE_ELEMENT, 100, head]);
        b.words.extend([op::INSERT, 0, 100, BODY]);
    }
    let mut core = b.core();
    assert_eq!(core.absolute_frame(div), frame(8.0, 8.0, 384.0, 10.0));
    assert_eq!(core.query(0, "head").map(|ids| ids.len()), Some(1));
}

fn fragments(core: &mut Core, id: u32) -> Vec<(String, Frame)> {
    let texts: Vec<String> = core
        .fragments(id)
        .iter()
        .map(|fragment| fragment.text().unwrap_or_default().to_owned())
        .collect();
    texts.into_iter().zip(core.absolute_fragments(id)).collect()
}

#[test]
fn nested_inline_elements_break_across_lines() {
    let mut b = Builder::new();
    let div = b.element(BODY, "div", &[("style", "width: 100px")]);
    b.text(div, "aaa ");
    let span = b.element(div, "span", &[("style", "padding: 0 2px")]);
    let inner = b.text(span, "bb ");
    let bold = b.element(span, "b", &[]);
    let words = b.text(bold, "cc dd ee ff");
    let mut core = b.core();
    core.update();
    let lines: Vec<(String, f32)> = fragments(&mut core, words)
        .into_iter()
        .map(|(text, frame)| (text, frame.y))
        .collect();
    assert_eq!(
        lines,
        [("cc dd".to_owned(), 24.0), ("ee ff".to_owned(), 40.0)]
    );
    let inner = fragments(&mut core, inner);
    assert_eq!(inner.len(), 1);
    assert_eq!(
        inner[0].1,
        Frame {
            x: 74.0,
            y: 8.0,
            width: 32.0,
            height: 16.0
        }
    );
    let boxes = core.absolute_fragments(span);
    assert_eq!(boxes.len(), 3);
    assert_eq!(boxes[0].x, 72.0);
    assert_eq!(boxes[2].width, 82.0);
    assert_eq!(
        core.absolute_frame(span).map(|frame| frame.height),
        Some(48.0)
    );
}

#[test]
fn spaces_collapse_across_elements() {
    let mut b = Builder::new();
    let div = b.element(BODY, "div", &[]);
    let first = b.text(div, "a  ");
    let span = b.element(div, "span", &[]);
    let second = b.text(span, "  b  ");
    let third = b.text(div, "  c");
    let mut core = b.core();
    core.update();
    let positions: Vec<(String, f32, f32)> = [first, second, third]
        .into_iter()
        .flat_map(|id| fragments(&mut core, id))
        .map(|(text, frame)| (text, frame.x, frame.width))
        .collect();
    assert_eq!(
        positions,
        [
            ("a ".to_owned(), 8.0, 32.0),
            ("b ".to_owned(), 40.0, 32.0),
            ("c".to_owned(), 72.0, 16.0),
        ]
    );
}

#[test]
fn overflow_wrap_anywhere_splits_words() {
    let mut b = Builder::new();
    let div = b.element(
        BODY,
        "div",
        &[("style", "width: 50px; overflow-wrap: anywhere")],
    );
    let text = b.text(div, "abcdefgh");
    let mut core = b.core();
    core.update();
    let lines: Vec<String> = fragments(&mut core, text)
        .into_iter()
        .map(|(text, _)| text)
        .collect();
    assert_eq!(lines, ["abc", "def", "gh"]);
}

#[test]
fn bidi_runs_reorder_visually() {
    let mut b = Builder::new();
    let div = b.element(BODY, "div", &[("dir", "rtl")]);
    let text = b.text(div, "\u{5d0}\u{5d1} abc \u{5d2}");
    let mut core = b.core();
    core.update();
    let mut runs = fragments(&mut core, text);
    runs.sort_by(|a, b| a.1.x.total_cmp(&b.1.x));
    let texts: Vec<&str> = runs.iter().map(|(text, _)| text.as_str()).collect();
    assert_eq!(texts, [" \u{5d2}", "abc", "\u{5d0}\u{5d1} "]);
    assert_eq!(runs[2].1.x + runs[2].1.width, 392.0);
    let rtl: Vec<bool> = core
        .fragments(text)
        .iter()
        .map(|fragment| {
            matches!(
                fragment.paint,
                nativium_core::layout::Paint::Text { rtl: true, .. }
            )
        })
        .collect();
    assert_eq!(rtl.iter().filter(|&&rtl| rtl).count(), 2);
}

#[test]
fn forced_breaks_and_preserved_newlines() {
    let mut b = Builder::new();
    let div = b.element(BODY, "div", &[]);
    b.text(div, "one");
    b.element(div, "br", &[]);
    b.element(div, "br", &[]);
    b.text(div, "two");
    let pre = b.element(BODY, "div", &[("style", "white-space: pre")]);
    let lines = b.text(pre, "x  y\nz");
    let mut core = b.core();
    assert_eq!(
        core.absolute_frame(div).map(|frame| frame.height),
        Some(48.0)
    );
    let texts: Vec<String> = fragments(&mut core, lines)
        .into_iter()
        .map(|(text, _)| text)
        .collect();
    assert_eq!(texts, ["x  y", "\n", "z"]);
}

#[test]
fn svg_sizes_like_a_replaced_element() {
    let mut b = Builder::new();
    let div = b.element(BODY, "div", &[("style", "width: 100px")]);
    let fill = b.element(div, "svg", &[("viewBox", "0 0 40 20")]);
    let icon = b.element(
        BODY,
        "svg",
        &[("width", "24"), ("height", "24"), ("class", "size-4")],
    );
    let blank = b.element(BODY, "svg", &[("style", "display: block")]);
    b.sheet(".size-4 { width: 16px; height: 16px; }");
    let mut core = b.core();
    assert_eq!(core.absolute_frame(fill), frame(8.0, 8.0, 100.0, 50.0));
    assert_eq!(
        core.frame(icon).map(|f| (f.width, f.height)),
        Some((16.0, 16.0))
    );
    assert_eq!(
        core.frame(blank).map(|f| (f.width, f.height)),
        Some((300.0, 150.0))
    );
}

#[test]
fn svg_presentation_attributes_sit_below_author_css() {
    let mut b = Builder::new();
    b.sheet(".thin { stroke-width: 1.5; } .muted { color: rgb(1, 2, 3); }");
    let svg = b.element(
        BODY,
        "svg",
        &[
            ("stroke", "currentColor"),
            ("stroke-width", "2"),
            ("fill", "none"),
            ("class", "muted"),
        ],
    );
    let gradient = b.element(svg, "linearGradient", &[("id", "g")]);
    let stop = b.element(gradient, "stop", &[("stop-color", "red")]);
    let path = b.element(
        svg,
        "path",
        &[("class", "thin"), ("transform", "rotate(90 12 12)")],
    );
    let mut core = b.core();
    assert_eq!(core.tag(gradient), Some("linearGradient"));
    let value = |core: &mut Core, id: u32, name: &str| core.css_value(id, name);
    assert_eq!(
        value(&mut core, path, "stroke-width").as_deref(),
        Some("1.5px")
    );
    assert_eq!(
        value(&mut core, path, "stroke").as_deref(),
        Some("rgb(1, 2, 3)")
    );
    assert_eq!(value(&mut core, path, "fill").as_deref(), Some("none"));
    assert_eq!(
        value(&mut core, stop, "stop-color").as_deref(),
        Some("rgb(255, 0, 0)")
    );
    assert_eq!(
        value(&mut core, path, "transform-origin").as_deref(),
        Some("0px 0px")
    );
    assert_eq!(
        value(&mut core, path, "transform").as_deref(),
        Some("matrix(0, 1, -1, 0, 24, 0)")
    );
    assert_eq!(core.frame(path), None);
}

#[test]
fn svg_drawings_change_only_with_their_subtree() {
    let mut b = Builder::new();
    let svg = b.element(
        BODY,
        "svg",
        &[
            ("width", "24"),
            ("height", "24"),
            ("stroke", "currentColor"),
        ],
    );
    let path = b.element(svg, "path", &[("d", "M0 0L24 24")]);
    let text = b.element(BODY, "p", &[]);
    b.text(text, "hello");
    let mut core = b.core();
    core.update();
    let key = core.drawing_key(svg);
    assert_ne!(key, 0);
    assert_eq!(core.drawing(svg).map(|list| list.commands.len()), Some(3));

    let mut more = Builder::new();
    more.next = 100;
    more.text(text, " world");
    core.apply(&more.words, &more.strings).expect("ops apply");
    core.update();
    assert_eq!(core.drawing_key(svg), key);

    let mut change = Builder::new();
    let (name, value) = (change.string("d"), change.string("M0 0L12 12"));
    change.words.extend([op::SET_ATTR, path, name, value]);
    core.apply(&change.words, &change.strings)
        .expect("ops apply");
    core.update();
    assert_ne!(core.drawing_key(svg), key);
}

#[test]
fn svg_drawings_redraw_when_a_web_font_loads() {
    let mut b = Builder::new();
    b.sheet(
        "@font-face { font-family: Late; src: url(late.woff2); font-display: swap; }
         text { font-family: Late, serif; }",
    );
    let svg = b.element(BODY, "svg", &[("width", "120"), ("height", "40")]);
    let text = b.element(svg, "text", &[("y", "30")]);
    b.text(text, "late");
    let mut core = b.core();
    core.set_font_status(0, 1);
    core.update();
    let (key, generation) = (core.drawing_key(svg), core.svg_generation());
    assert_ne!(key, 0);
    core.set_font_status(0, 2);
    core.update();
    assert_ne!(core.drawing_key(svg), key);
    assert_ne!(core.svg_generation(), generation);
    let (key, generation) = (core.drawing_key(svg), core.svg_generation());
    core.invalidate_fonts();
    core.update();
    assert_ne!(core.drawing_key(svg), key);
    assert_ne!(core.svg_generation(), generation);
}

#[test]
fn inline_fragments_follow_transformed_ancestors() {
    let mut b = Builder::new();
    let div = b.element(
        BODY,
        "div",
        &[("style", "width: 100px; transform: translate(10px, 20px)")],
    );
    b.text(div, "aaa ");
    let span = b.element(div, "span", &[("style", "padding: 0 2px")]);
    let words = b.text(span, "bb cc dd");
    let mut core = b.core();
    core.update();
    let lines: Vec<(f32, f32)> = core
        .absolute_fragments(words)
        .into_iter()
        .map(|frame| (frame.x, frame.y))
        .collect();
    assert_eq!(lines, [(84.0, 28.0), (18.0, 44.0)]);
    let boxes: Vec<(f32, f32)> = core
        .absolute_fragments(span)
        .into_iter()
        .map(|frame| (frame.x, frame.y))
        .collect();
    assert_eq!(boxes, [(82.0, 28.0), (18.0, 44.0)]);
    assert_eq!(core.hit_test(90.0, 30.0), Some(span));
    assert_eq!(core.hit_test(30.0, 50.0), Some(span));
    assert_eq!(core.hit_test(20.0, 30.0), Some(div));
    assert_eq!(core.hit_test(12.0, 30.0), Some(BODY));
}

#[test]
fn mixed_percentage_and_length_sizes() {
    let mut b = Builder::new();
    let outer = b.element(
        BODY,
        "div",
        &[(
            "style",
            "width: 200px; display: grid; justify-items: center",
        )],
    );
    let wide = b.element(
        outer,
        "div",
        &[("style", "width: calc(100% + 16px); height: 10px")],
    );
    let block = b.element(BODY, "div", &[("style", "width: 200px")]);
    let shifted = b.element(
        block,
        "div",
        &[(
            "style",
            "width: 20px; height: 10px; margin-left: calc(50% - 8px)",
        )],
    );
    let mut core = b.core();
    assert_eq!(core.frame(wide), frame(-8.0, 0.0, 216.0, 10.0));
    assert_eq!(core.frame(shifted), frame(92.0, 0.0, 20.0, 10.0));
}

#[test]
fn hidden_svg_draws_as_an_image_at_the_requested_size() {
    let mut b = Builder::new();
    let menu = b.element(BODY, "div", &[("hidden", "")]);
    let svg = b.element(
        menu,
        "svg",
        &[
            ("viewBox", "0 0 24 24"),
            ("fill", "none"),
            ("stroke", "currentColor"),
        ],
    );
    b.element(svg, "path", &[("d", "M0 0L24 24")]);
    let text = b.element(menu, "span", &[]);
    let mut core = b.core();
    core.update();
    assert_eq!(core.drawing_key(svg), 0);
    let list = core.svg_image(svg, [48.0, 48.0]).expect("an svg");
    let [
        nativium_core::vector::Command::Stroke { shape, .. },
        nativium_core::vector::Command::Shape { .. },
    ] = list.commands.as_slice()
    else {
        panic!("one stroke: {:?}", list.commands);
    };
    assert_eq!(shape.transform, [2.0, 0.0, 0.0, 2.0, 0.0, 0.0]);
    assert!(core.svg_image(text, [48.0, 48.0]).is_none());
}

#[test]
fn svg_clip_paths_and_geometry_apply_from_css() {
    let mut b = Builder::new();
    b.sheet(".clipped { clip-path: url(#half); clip-rule: evenodd; } .dot { r: 5px; cx: 10px; cy: 10px; }");
    let svg = b.element(BODY, "svg", &[("width", "20"), ("height", "20")]);
    let clip = b.element(svg, "clipPath", &[("id", "half")]);
    b.element(clip, "rect", &[("width", "10"), ("height", "20")]);
    let group = b.element(svg, "g", &[("class", "clipped")]);
    let dot = b.element(group, "circle", &[("class", "dot"), ("r", "1")]);
    let mut core = b.core();
    core.update();
    let list = core.drawing(svg).expect("drawing").clone();
    assert!(matches!(
        list.commands[0],
        nativium_core::vector::Command::Push { clips: (_, 1), .. }
    ));
    let bounds = list.commands.iter().find_map(|command| match command {
        nativium_core::vector::Command::Fill { node, shape, .. } if *node == dot => {
            list.bounds(shape)
        }
        _ => None,
    });
    assert_eq!(bounds, Some([5.0, 5.0, 10.0, 10.0]));
    assert_eq!(core.css_value(dot, "clip-rule").as_deref(), Some("evenodd"));
}

#[test]
fn svg_filters_from_attributes_and_css_draw_as_bitmaps() {
    let mut b = Builder::new();
    b.sheet(".soft { filter: blur(2px); }");
    let svg = b.element(BODY, "svg", &[("width", "60"), ("height", "20")]);
    let defs = b.element(svg, "defs", &[]);
    let filter = b.element(defs, "filter", &[("id", "shadow")]);
    b.element(
        filter,
        "feDropShadow",
        &[
            ("dx", "2"),
            ("dy", "2"),
            ("stdDeviation", "1"),
            ("flood-color", "blue"),
        ],
    );
    b.element(
        svg,
        "rect",
        &[
            ("width", "10"),
            ("height", "10"),
            ("filter", "url(#shadow)"),
        ],
    );
    b.element(
        svg,
        "rect",
        &[
            ("x", "30"),
            ("width", "10"),
            ("height", "10"),
            ("class", "soft"),
        ],
    );
    let mut core = b.core();
    core.update();
    let list = core.drawing(svg).expect("drawing").clone();
    let rects: Vec<[f32; 4]> = list
        .commands
        .iter()
        .filter_map(|command| match command {
            nativium_core::vector::Command::Image { rect, .. } => Some(*rect),
            _ => None,
        })
        .collect();
    assert_eq!(rects.len(), 2);
    assert!(rects[0][2] > 10.0 && rects[1][2] > 10.0, "{rects:?}");
}

#[test]
fn svg_text_and_images_inside_filters_draw_into_the_bitmap() {
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[("width", "40"), ("height", "20")]);
    let defs = b.element(svg, "defs", &[]);
    let filter = b.element(defs, "filter", &[("id", "shift")]);
    b.element(filter, "feOffset", &[("dx", "0")]);
    let group = b.element(svg, "g", &[("filter", "url(#shift)")]);
    b.element(
        group,
        "image",
        &[
            ("width", "10"),
            ("height", "10"),
            ("href", "https://example.test/red.png"),
        ],
    );
    let text = b.element(
        group,
        "text",
        &[
            ("x", "20"),
            ("y", "16"),
            ("font-size", "16"),
            ("fill", "#0000ff"),
        ],
    );
    b.text(text, "X");
    let mut core = b.core();
    core.update();
    assert_eq!(
        core.take_wanted_images()
            .iter()
            .map(|url| url.to_string())
            .collect::<Vec<_>>(),
        ["https://example.test/red.png"]
    );
    let pixel = |core: &mut nativium_core::Core, x: f32, y: f32| {
        let list = core.drawing(svg).expect("drawing").clone();
        list.commands
            .iter()
            .find_map(|command| match command {
                nativium_core::vector::Command::Image { rect, bitmap, .. } => {
                    let bitmap = &list.bitmaps[*bitmap];
                    let column = ((x - rect[0]) * bitmap.width as f32 / rect[2]) as usize;
                    let row = ((y - rect[1]) * bitmap.height as f32 / rect[3]) as usize;
                    let at = (row * bitmap.width as usize + column) * 4;
                    Some([0, 1, 2, 3].map(|channel| bitmap.pixels[at + channel]))
                }
                _ => None,
            })
            .expect("a bitmap")
    };
    assert_eq!(pixel(&mut core, 5.0, 5.0)[3], 0);
    assert_eq!(pixel(&mut core, 25.0, 10.0), [0, 0, 255, 255]);
    let mut red = tiny_skia::Pixmap::new(2, 2).expect("pixmap");
    red.fill(tiny_skia::Color::from_rgba8(255, 0, 0, 255));
    core.set_image("https://example.test/red.png", Some(red));
    core.update();
    assert_eq!(pixel(&mut core, 5.0, 5.0), [255, 0, 0, 255]);
}

#[test]
fn svg_text_collapses_spaces_and_follows_rotate_and_text_paths() {
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[("width", "200"), ("height", "100")]);
    let text = b.element(svg, "text", &[("x", "10"), ("y", "20")]);
    b.text(text, "  a  ");
    let span = b.element(text, "tspan", &[("fill", "red")]);
    b.text(span, "b");
    b.text(text, "  c ");
    let turned = b.element(svg, "text", &[("x", "50"), ("y", "50"), ("rotate", "90")]);
    b.text(turned, "R");
    let defs = b.element(svg, "defs", &[]);
    b.element(defs, "path", &[("id", "line"), ("d", "M0 80 H100")]);
    let along = b.element(svg, "text", &[]);
    let path = b.element(
        along,
        "textPath",
        &[("href", "#line"), ("startOffset", "10")],
    );
    b.text(path, "xy");
    let mut core = b.core();
    core.update();
    let list = core.drawing(svg).expect("drawing").clone();
    let runs: Vec<(u32, String, [f32; 4], [f32; 6])> = list
        .commands
        .iter()
        .filter_map(|command| match command {
            nativium_core::vector::Command::Text {
                node,
                run,
                transform,
                ..
            } => {
                let run = &list.runs[*run];
                Some((*node, run.text.clone(), run.bounds(), *transform))
            }
            _ => None,
        })
        .collect();
    let texts: Vec<&str> = runs.iter().map(|run| run.1.as_str()).collect();
    assert_eq!(texts, ["a ", "b", " c", "R", "x", "y"]);
    assert_eq!(runs[1].0, span);
    assert_eq!(runs[0].2, [10.0, 7.0, 32.0, 16.0]);
    assert_eq!(runs[1].2, [42.0, 7.0, 16.0, 16.0]);
    assert_eq!(runs[3].2.map(f32::round), [47.0, 50.0, 16.0, 16.0]);
    let [x, y, width, height] = runs[4].2;
    assert_eq!([x, y, width, height], [10.0, 67.0, 16.0, 16.0]);
    assert_eq!(runs[5].2[0], 26.0);
    assert_eq!(
        core.css_value(span, "fill").as_deref(),
        Some("rgb(255, 0, 0)")
    );
}

#[test]
fn svg_text_shifts_and_realigns_runs_like_chromium() {
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[("width", "400"), ("height", "100")]);
    let text = b.element(
        svg,
        "text",
        &[("x", "10"), ("y", "50"), ("font-size", "20")],
    );
    b.text(text, "A");
    let sub = b.element(text, "tspan", &[("baseline-shift", "sub")]);
    b.text(sub, "B");
    let outer = b.element(text, "tspan", &[("baseline-shift", "25%")]);
    let inner = b.element(outer, "tspan", &[("baseline-shift", "super")]);
    b.text(inner, "C");
    let hanging = b.element(text, "tspan", &[("alignment-baseline", "hanging")]);
    let plain = b.element(hanging, "tspan", &[]);
    b.text(plain, "D");
    b.text(hanging, "E");
    let kept = b.element(text, "tspan", &[("dominant-baseline", "no-change")]);
    b.text(kept, "F");
    let mut core = b.core();
    core.update();
    let list = core.drawing(svg).expect("drawing").clone();
    let lines: Vec<(String, f32)> = list
        .runs
        .iter()
        .map(|run| (run.text.clone(), run.y))
        .collect();
    let texts: Vec<&str> = lines.iter().map(|line| line.0.as_str()).collect();
    assert_eq!(texts, ["A", "B", "C", "D", "E", "F"]);
    let rises: Vec<f32> = lines.iter().map(|line| 50.0 - line.1).collect();
    assert_eq!(rises, [0.0, -10.0, 15.0, 0.0, -12.796875, 0.0]);
    assert_eq!(
        core.css_value(sub, "baseline-shift").as_deref(),
        Some("sub")
    );
    assert_eq!(
        core.css_value(outer, "baseline-shift").as_deref(),
        Some("25%")
    );
    assert_eq!(
        core.css_value(plain, "baseline-shift").as_deref(),
        Some("0px")
    );
    assert_eq!(
        core.css_value(hanging, "alignment-baseline").as_deref(),
        Some("hanging")
    );
    assert_eq!(
        core.css_value(plain, "alignment-baseline").as_deref(),
        Some("auto")
    );
    assert_eq!(
        core.css_value(kept, "dominant-baseline").as_deref(),
        Some("no-change")
    );
}

#[test]
fn svg_text_length_spaces_or_stretches_runs_like_chromium() {
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[("width", "400"), ("height", "100")]);
    let spaced = b.element(
        svg,
        "text",
        &[("x", "10"), ("y", "20"), ("textLength", "300")],
    );
    b.text(spaced, "AB");
    let inner = b.element(spaced, "tspan", &[("textLength", "100")]);
    b.text(inner, "CD");
    b.text(spaced, "EF");
    let stretched = b.element(
        svg,
        "text",
        &[
            ("x", "10"),
            ("y", "60"),
            ("textLength", "200"),
            ("lengthAdjust", "spacingAndGlyphs"),
        ],
    );
    b.text(stretched, "ABCD");
    let mut core = b.core();
    core.update();
    let list = core.drawing(svg).expect("drawing").clone();
    let runs: Vec<(String, f32, f32, Option<[f32; 6]>)> = list
        .runs
        .iter()
        .map(|run| (run.text.clone(), run.x, run.letter_spacing, run.local))
        .collect();
    let texts: Vec<&str> = runs.iter().map(|run| run.0.as_str()).collect();
    assert_eq!(texts, ["A", "B", "C", "D", "E", "F", "ABCD"]);
    let starts: Vec<f32> = runs.iter().map(|run| run.1).collect();
    assert_eq!(starts, [10.0, 43.0, 76.0, 177.0, 261.0, 294.0, 10.0]);
    assert_eq!(runs[0].2, 17.0);
    assert_eq!(runs[5].2, 17.0);
    assert_eq!(runs[6].3, Some([3.125, 0.0, 0.0, 1.0, -21.25, 0.0]));
    assert_eq!(list.runs[6].bounds()[2], 200.0);
}

#[test]
fn svg_vertical_text_turns_sideways_runs_and_stands_upright_ones() {
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[("width", "400"), ("height", "400")]);
    let mixed = b.element(
        svg,
        "text",
        &[("x", "50"), ("y", "20"), ("writing-mode", "tb")],
    );
    b.text(mixed, "AB\u{4e00}");
    let upward = b.element(
        svg,
        "text",
        &[("x", "100"), ("y", "200"), ("writing-mode", "sideways-lr")],
    );
    b.text(upward, "AB");
    let standing = b.element(
        svg,
        "text",
        &[
            ("x", "150"),
            ("y", "20"),
            (
                "style",
                "writing-mode: vertical-rl; text-orientation: upright",
            ),
        ],
    );
    b.text(standing, "AB");
    let mut core = b.core();
    core.update();
    assert_eq!(
        core.css_value(mixed, "writing-mode").as_deref(),
        Some("vertical-rl")
    );
    assert_eq!(
        core.css_value(standing, "-webkit-text-orientation")
            .as_deref(),
        Some("upright")
    );
    let list = core.drawing(svg).expect("drawing").clone();
    let runs = &list.runs;
    let texts: Vec<&str> = runs.iter().map(|run| run.text.as_str()).collect();
    assert_eq!(texts, ["AB", "\u{4e00}", "AB", "A", "B"]);
    assert_eq!(runs[0].local, Some([0.0, 1.0, -1.0, 0.0, 45.0, 20.0]));
    assert_eq!(runs[0].bounds(), [42.0, 20.0, 16.0, 32.0]);
    assert_eq!(runs[1].local, None);
    assert_eq!(runs[1].features, "chws=1,vert=1");
    assert_eq!(runs[1].bounds(), [42.0, 52.0, 16.0, 16.0]);
    assert_eq!(runs[2].local, Some([0.0, -1.0, 1.0, 0.0, 100.0, 200.0]));
    assert_eq!(runs[2].bounds(), [87.0, 168.0, 16.0, 32.0]);
    assert_eq!(runs[4].bounds(), [142.0, 36.0, 16.0, 16.0]);
}

#[test]
fn user_agent_svg_rules_match_only_svg_elements() {
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[]);
    let title = b.element(svg, "title", &[]);
    let image = b.element(svg, "image", &[]);
    let object = b.element(svg, "foreignObject", &[]);
    let text = b.element(svg, "text", &[]);
    let tspan = b.element(text, "tspan", &[]);
    let html_image = b.element(BODY, "image", &[]);
    let html_title = b.element(BODY, "title", &[]);
    let mut core = b.core();
    let mut value = |id: u32, name: &str| core.css_value(id, name).unwrap_or_default();
    assert_eq!(value(title, "display"), "inline");
    assert_eq!(value(html_title, "display"), "none");
    assert_eq!(value(image, "overflow"), "hidden");
    assert_eq!(value(html_image, "overflow"), "visible");
    assert_eq!(value(object, "overflow"), "hidden");
    assert_eq!(value(object, "display"), "block");
    assert_eq!(value(text, "display"), "block");
    assert_eq!(value(text, "white-space"), "nowrap");
    assert_eq!(value(tspan, "white-space"), "nowrap");
    assert_eq!(value(text, "text-wrap-mode"), "nowrap");
    assert_eq!(value(tspan, "text-wrap-mode"), "nowrap");
}

#[test]
fn computed_keywords_serialize_as_chromium() {
    let mut b = Builder::new();
    b.sheet(
        ".grid { display: grid; place-items: last baseline right; justify-self: left; }
         .legacy { justify-items: legacy left; }
         .min { width: min-content; max-width: fit-content; }
         .spaces { white-space: break-spaces; font-style: oblique 10deg; }",
    );
    let grid = b.element(BODY, "div", &[("class", "grid")]);
    let legacy = b.element(BODY, "div", &[("class", "legacy")]);
    let inner = b.element(legacy, "span", &[]);
    let min = b.element(BODY, "div", &[("class", "min")]);
    b.text(min, "min content");
    let spaces = b.element(BODY, "p", &[("class", "spaces")]);
    let image = b.element(BODY, "img", &[("width", "40"), ("height", "30")]);
    let abbr = b.element(BODY, "abbr", &[("title", "title")]);
    let submit = b.element(BODY, "input", &[("type", "image"), ("alt", "go")]);
    let mut core = b.core();
    let mut value = |id: u32, name: &str| core.css_value(id, name).unwrap_or_default();
    assert_eq!(value(grid, "justify-items"), "right");
    assert_eq!(value(grid, "align-items"), "last baseline");
    assert_eq!(value(grid, "place-items"), "last baseline right");
    assert_eq!(value(grid, "justify-self"), "left");
    assert_eq!(value(inner, "justify-items"), "legacy left");
    assert_eq!(value(min, "width"), "112px");
    assert_eq!(value(min, "max-width"), "fit-content");
    assert_eq!(value(spaces, "white-space"), "break-spaces");
    assert_eq!(value(spaces, "font-style"), "oblique 10deg");
    assert_eq!(value(image, "aspect-ratio"), "auto 40 / 30");
    assert_eq!(value(image, "overflow"), "clip");
    assert_eq!(value(abbr, "text-decoration"), "underline dotted");
    assert_eq!(value(submit, "cursor"), "pointer");
    assert_eq!(core.frame(min).map(|frame| frame.width), Some(112.0));
}

#[test]
fn font_display_gates_web_fonts_by_period() {
    let mut b = Builder::new();
    b.sheet(
        "@font-face { font-family: Late; src: url(late.woff2); font-display: optional; }
         @font-face { font-family: Slow; src: url(slow.woff2); font-display: fallback; }
         @font-face { font-family: Wait; src: url(wait.woff2); font-display: block; }
         .late { font-family: Late, serif; }
         .slow { font-family: Slow, serif; }
         .wait { font-family: Wait, serif; }",
    );
    let late = b.element(BODY, "p", &[("class", "late")]);
    b.text(late, "late");
    let slow = b.element(BODY, "p", &[("class", "slow")]);
    b.text(slow, "slow");
    let wait = b.element(BODY, "p", &[("class", "wait")]);
    b.text(wait, "wait");
    let mut core = b.core();
    core.tick(0.0);
    for index in 0..3 {
        core.set_font_status(index, 1);
    }
    let used = |core: &mut nativium_core::Core, id: u32| {
        let style = core.computed(id).expect("styled");
        (style.font_family.to_string(), style.font_blocked)
    };
    core.tick(50.0);
    assert_eq!(used(&mut core, late), ("Late, serif".to_owned(), true));
    assert_eq!(used(&mut core, slow), ("Slow, serif".to_owned(), true));
    core.tick(150.0);
    assert_eq!(used(&mut core, late), ("serif".to_owned(), false));
    assert_eq!(used(&mut core, slow), ("Slow, serif".to_owned(), false));
    assert_eq!(used(&mut core, wait), ("Wait, serif".to_owned(), true));
    core.set_font_status(0, 2);
    assert_eq!(used(&mut core, late), ("serif".to_owned(), false));
    assert_eq!(
        core.css_value(late, "font-family").as_deref(),
        Some("Late, serif")
    );
    core.tick(3200.0);
    assert_eq!(used(&mut core, slow), ("serif".to_owned(), false));
    assert_eq!(used(&mut core, wait), ("Wait, serif".to_owned(), false));
    core.set_font_status(2, 2);
    assert_eq!(used(&mut core, wait), ("Wait, serif".to_owned(), false));
}

#[test]
fn font_axes_reach_the_host_settings() {
    let mut b = Builder::new();
    b.sheet(
        "p { font-stretch: condensed; font-optical-sizing: none; font-feature-settings: 'liga' 0;
             font-variation-settings: 'wdth' 80, 'GRAD' 50; }
         span { font-variation-settings: normal; font-optical-sizing: auto; }",
    );
    let p = b.element(BODY, "p", &[]);
    let span = b.element(p, "span", &[]);
    let mut core = b.core();
    core.tick(0.0);
    let settings = |core: &mut nativium_core::Core, id: u32| {
        core.computed(id).expect("styled").font_settings.to_string()
    };
    assert_eq!(
        settings(&mut core, p),
        "liga=0,chws=1,opsz:none,wdth:80,GRAD:50"
    );
    assert_eq!(settings(&mut core, span), "liga=0,chws=1,wdth:75");
}

#[test]
fn foreign_objects_lay_out_html_inside_the_svg_and_follow_changes() {
    let mut b = Builder::new();
    let svg = b.element(
        BODY,
        "svg",
        &[
            ("width", "200"),
            ("height", "100"),
            ("viewBox", "0 0 100 50"),
        ],
    );
    let group = b.element(svg, "g", &[("transform", "translate(5 0)")]);
    let object = b.element(
        group,
        "foreignObject",
        &[("x", "10"), ("y", "5"), ("width", "50"), ("height", "20")],
    );
    let div = b.element(object, "div", &[("style", "height: 10px")]);
    b.text(div, "hi");
    let mut core = b.core();
    core.update();
    let origin = core.absolute_frame(svg).expect("svg");
    let placed = core.absolute_frame(div).expect("div");
    assert_eq!(
        [
            placed.x - origin.x,
            placed.y - origin.y,
            placed.width,
            placed.height
        ],
        [30.0, 10.0, 100.0, 20.0]
    );
    assert_eq!(core.hit_test(origin.x + 40.0, origin.y + 15.0), Some(div));
    assert_eq!(
        core.hit_test(origin.x + 40.0, origin.y + 45.0),
        Some(object)
    );

    let mut change = Builder::new();
    let (name, value) = (change.string("x"), change.string("20"));
    change.words.extend([op::SET_ATTR, object, name, value]);
    core.apply(&change.words, &change.strings)
        .expect("ops apply");
    core.update();
    let placed = core.absolute_frame(div).expect("div");
    assert_eq!(placed.x - origin.x, 50.0);

    let mut hide = Builder::new();
    let (name, value) = (hide.string("display"), hide.string("none"));
    hide.words.extend([op::SET_ATTR, group, name, value]);
    core.apply(&hide.words, &hide.strings).expect("ops apply");
    core.update();
    assert_eq!(core.absolute_frame(div), None);
}

#[test]
fn absolute_boxes_follow_their_relative_inline_ancestor() {
    let mut b = Builder::new();
    b.sheet(".anchor { position: relative } .pin { position: absolute; left: 0; right: 0; top: 0; bottom: 0 }");
    let line = b.element(BODY, "div", &[]);
    b.text(line, "aa ");
    let anchor = b.element(line, "span", &[("class", "anchor")]);
    let text = b.text(anchor, "b");
    let pin = b.element(anchor, "span", &[("class", "pin")]);
    let mut core = b.core();
    assert_eq!(core.frame(pin), frame(48.0, 0.0, 16.0, 16.0));
    let strings = vec!["bbb".to_owned()];
    core.apply(&[op::SET_TEXT, text, 0], &strings)
        .expect("set text");
    assert_eq!(core.frame(pin), frame(48.0, 0.0, 48.0, 16.0));
}

#[test]
fn shadow_trees_scope_styles_and_render_slotted_children() {
    let mut b = Builder::new();
    b.sheet(
        ".c { width: 20px } #host { padding-top: 10px; color: rgb(255, 0, 0) !important } \
         ::part(p) { margin-top: 2px } .a::part(q) { margin-top: 6px } span { height: 1px } \
         :state(on) { margin-right: 3px }",
    );
    let host = b.element(BODY, "div", &[("id", "host"), ("class", "a")]);
    let light = b.element(host, "p", &[("class", "c"), ("slot", "n")]);
    let plain = b.element(host, "span", &[]);
    let hidden = b.element(host, "b", &[("slot", "missing")]);
    let root = b.next;
    b.next += 1;
    let css = b.string(
        ":host { padding-top: 3px; color: rgb(0, 0, 255) !important } :host(.a) { margin-left: 5px } \
         .c { width: 7px } ::slotted(.c) { height: 9px } span { height: 4px } \
         :host-context(body) .c { padding-left: 1px }",
    );
    b.words.extend([
        op::ATTACH_SHADOW,
        host,
        root,
        op::ADD_SCOPED_SHEET,
        99,
        css,
        root,
    ]);
    let inner = b.element(root, "div", &[("class", "c"), ("part", "p q")]);
    let named = b.element(inner, "slot", &[("name", "n")]);
    let default = b.element(root, "slot", &[]);
    b.words.extend([
        op::ASSIGN_SLOT,
        named,
        op::NONE,
        op::ASSIGN_SLOT,
        named,
        light,
        op::ASSIGN_SLOT,
        default,
        op::NONE,
        op::ASSIGN_SLOT,
        default,
        plain,
    ]);
    let mut core = b.core();
    core.update();
    let value = |core: &mut Core, id: u32, name: &str| core.css_value(id, name);
    assert_eq!(value(&mut core, inner, "width").as_deref(), Some("7px"));
    assert_eq!(
        value(&mut core, inner, "padding-left").as_deref(),
        Some("1px")
    );
    assert_eq!(
        value(&mut core, inner, "margin-top").as_deref(),
        Some("6px")
    );
    assert_eq!(
        value(&mut core, host, "padding-top").as_deref(),
        Some("10px")
    );
    assert_eq!(
        value(&mut core, host, "margin-left").as_deref(),
        Some("5px")
    );
    assert_eq!(
        value(&mut core, host, "color").as_deref(),
        Some("rgb(0, 0, 255)")
    );
    assert_eq!(value(&mut core, light, "height").as_deref(), Some("9px"));
    assert_eq!(value(&mut core, light, "width").as_deref(), Some("20px"));
    assert_eq!(value(&mut core, plain, "height").as_deref(), Some("1px"));
    assert!(core.frame(hidden).is_none());
    let light_frame = core
        .absolute_frame(light)
        .expect("slotted child is laid out");
    let inner_frame = core
        .absolute_frame(inner)
        .expect("shadow child is laid out");
    assert_eq!(light_frame.y, inner_frame.y);
    assert_eq!(core.query(BODY, ".c"), Some(vec![light]));
    assert_eq!(core.query(root, ".c"), Some(vec![inner]));
    let states = b.string("on");
    core.apply(&[op::SET_CUSTOM_STATES, plain, states], &b.strings)
        .expect("states apply");
    core.update();
    assert_eq!(
        value(&mut core, plain, "margin-right").as_deref(),
        Some("3px")
    );
    core.apply(&[op::ASSIGN_SLOT, named, op::NONE], &b.strings)
        .expect("unassign");
    core.update();
    assert!(core.frame(light).is_none());
}

#[test]
fn identical_sheets_in_separate_scopes_stay_scoped_and_share_safely() {
    let mut b = Builder::new();
    let shared = ".s { width: 12px } :host(.big) .s { width: 30px }";
    b.sheet(shared);
    let mut spans = Vec::new();
    for class in ["big", "small"] {
        let host = b.element(BODY, "div", &[("class", class)]);
        let root = b.next;
        b.next += 1;
        let css = b.string(shared);
        b.words.extend([
            op::ATTACH_SHADOW,
            host,
            root,
            op::ADD_SCOPED_SHEET,
            200 + root,
            css,
            root,
        ]);
        spans.push(b.element(root, "span", &[("class", "s")]));
    }
    let light = b.element(BODY, "span", &[("class", "s")]);
    let mut core = b.core();
    core.update();
    assert_eq!(core.css_value(spans[0], "width").as_deref(), Some("30px"));
    assert_eq!(core.css_value(spans[1], "width").as_deref(), Some("12px"));
    assert_eq!(core.css_value(light, "width").as_deref(), Some("12px"));
    let class = b.string("class");
    let big = b.string("big");
    let host = core
        .tree()
        .host_of(core.tree().containing_root(spans[1]).unwrap())
        .unwrap();
    core.apply(&[op::SET_ATTR, host, class, big], &b.strings)
        .expect("class change");
    core.update();
    assert_eq!(core.css_value(spans[1], "width").as_deref(), Some("30px"));
}

#[test]
fn part_and_host_context_rules_follow_outer_attribute_changes() {
    let mut b = Builder::new();
    b.sheet(".q::part(p) { width: 11px } [data-x] > div::part(p) { height: 7px }");
    let outer = b.element(BODY, "section", &[]);
    let host = b.element(outer, "div", &[]);
    let root = b.next;
    b.next += 1;
    let css = b.string(":host-context(.ctx) span { margin-left: 4px }");
    b.words.extend([
        op::ATTACH_SHADOW,
        host,
        root,
        op::ADD_SCOPED_SHEET,
        300,
        css,
        root,
    ]);
    let span = b.element(root, "span", &[("part", "p")]);
    let mut core = b.core();
    core.update();
    assert_eq!(core.css_value(span, "width").as_deref(), Some("auto"));
    let class = b.string("class");
    let q = b.string("q");
    let ctx = b.string("ctx");
    let data = b.string("data-x");
    let empty = b.string("");
    for (target, name, value, property, expected) in [
        (host, class, q, "width", "11px"),
        (outer, class, ctx, "margin-left", "4px"),
        (outer, data, empty, "height", "7px"),
    ] {
        core.apply(&[op::SET_ATTR, target, name, value], &b.strings)
            .expect("attribute change");
        core.update();
        assert_eq!(core.css_value(span, property).as_deref(), Some(expected));
    }
}

#[test]
fn touch_action_computes_and_intersects_up_to_the_scroller() {
    let mut b = Builder::new();
    b.sheet(
        ".pad { touch-action: none } .x { touch-action: pan-x } .y { touch-action: pan-y pinch-zoom } \
         .m { touch-action: manipulation } .bad { touch-action: pan-x pan-x } .scroller { overflow: auto; touch-action: pan-x } \
         .left { touch-action: pan-left } .corner { touch-action: pinch-zoom pan-down pan-right } \
         .twice { touch-action: pan-left pan-right }",
    );
    let pad = b.element(BODY, "div", &[("class", "pad")]);
    let inner = b.element(pad, "span", &[]);
    let x = b.element(BODY, "div", &[("class", "x")]);
    let both = b.element(x, "div", &[("class", "y")]);
    let manipulation = b.element(BODY, "div", &[("class", "m")]);
    let bad = b.element(BODY, "div", &[("class", "bad")]);
    let scroller = b.element(pad, "div", &[("class", "scroller")]);
    let inside = b.element(scroller, "div", &[]);
    let left = b.element(BODY, "div", &[("class", "left")]);
    let corner = b.element(BODY, "div", &[("class", "corner")]);
    let twice = b.element(BODY, "div", &[("class", "twice")]);
    let mut core = b.core();
    let value = |core: &mut Core, id: u32| core.css_value(id, "touch-action");
    assert_eq!(value(&mut core, pad).as_deref(), Some("none"));
    assert_eq!(value(&mut core, inner).as_deref(), Some("auto"));
    assert_eq!(value(&mut core, x).as_deref(), Some("pan-x"));
    assert_eq!(value(&mut core, both).as_deref(), Some("pan-y pinch-zoom"));
    assert_eq!(
        value(&mut core, manipulation).as_deref(),
        Some("manipulation")
    );
    assert_eq!(value(&mut core, bad).as_deref(), Some("auto"));
    assert_eq!(core.touch_action(inner), 0);
    assert_eq!(core.touch_action(both), 0);
    assert_eq!(core.touch_action(x), 3);
    assert_eq!(core.touch_action(manipulation), 31);
    assert_eq!(core.touch_action(BODY), 63);
    assert_eq!(core.touch_action(inside), 3);
    assert_eq!(value(&mut core, left).as_deref(), Some("pan-left"));
    assert_eq!(
        value(&mut core, corner).as_deref(),
        Some("pan-right pan-down pinch-zoom")
    );
    assert_eq!(value(&mut core, twice).as_deref(), Some("auto"));
    assert_eq!(core.touch_action(left), 1);
    assert_eq!(core.touch_action(corner), 26);
}

#[test]
fn destroying_a_subtree_then_its_children_is_quiet() {
    let mut b = Builder::new();
    let parent = b.element(BODY, "div", &[]);
    let child = b.element(parent, "span", &[]);
    let kept = b.element(BODY, "p", &[]);
    let mut core = b.core();
    let words = [
        op::REMOVE,
        parent,
        op::DESTROY,
        parent,
        op::DESTROY,
        child,
        op::DESTROY,
        child,
    ];
    core.apply(&words, &[])
        .expect("destroying freed nodes applies");
    assert!(core.absolute_frame(parent).is_none());
    assert!(core.absolute_frame(child).is_none());
    assert!(core.absolute_frame(kept).is_some());
}

#[test]
fn destroying_pinned_nodes_before_layout_is_safe() {
    let mut b = Builder::new();
    let scroller = b.element(BODY, "div", &[("style", "height: 50px; overflow: auto")]);
    let sticky = b.element(
        scroller,
        "div",
        &[("style", "position: sticky; top: 0; height: 10px")],
    );
    let fixed = b.element(
        scroller,
        "div",
        &[("style", "position: fixed; top: 0; width: 5px; height: 5px")],
    );
    b.element(scroller, "div", &[("style", "height: 200px")]);
    let mut core = b.core();
    core.update();
    core.set_scroll(scroller, 0.0, 20.0);
    core.update();
    let words = [
        op::REMOVE,
        sticky,
        op::REMOVE,
        fixed,
        op::DESTROY,
        sticky,
        op::DESTROY,
        fixed,
    ];
    core.apply(&words, &[])
        .expect("removing and destroying applies");
    core.set_scroll(scroller, 0.0, 30.0);
    assert_ne!(core.hit_test(12.0, 12.0), Some(sticky));
    core.update();
    assert!(core.absolute_frame(sticky).is_none());
    assert!(core.absolute_frame(fixed).is_none());
}

#[test]
fn scrolling_under_a_sticky_header_moves_it_without_rebuilding_the_paint_tree() {
    let mut b = Builder::new();
    let scroller = b.element(
        BODY,
        "div",
        &[("style", "height: 50px; overflow: auto; margin: 0")],
    );
    let header = b.element(
        scroller,
        "div",
        &[("style", "position: sticky; top: 0; height: 10px")],
    );
    let content = b.element(scroller, "div", &[("style", "height: 200px")]);
    let mut core = b.core();
    assert_eq!(core.hit_test(20.0, 12.0), Some(header));
    core.take_changes();
    core.take_stats();
    assert!(!core.set_scroll(scroller, 0.0, 30.0));
    assert_eq!(core.hit_test(20.0, 12.0), Some(header));
    assert_eq!(core.hit_test(20.0, 40.0), Some(content));
    assert!(core.take_changes().touched.contains(&header));
    assert_eq!(core.take_stats().painted, 0);
}

#[test]
fn a_style_change_beside_a_css_mask_builds_one_paint_tree() {
    let mut b = Builder::new();
    b.element(
        BODY,
        "div",
        &[(
            "style",
            "width: 40px; height: 40px; mask-image: linear-gradient(black, transparent)",
        )],
    );
    let other = b.element(BODY, "div", &[("style", "width: 40px; height: 40px")]);
    let mut core = b.core();
    core.hit_test(20.0, 20.0);
    core.take_stats();
    let strings = ["style", "width: 40px; height: 40px; color: red"].map(str::to_owned);
    core.apply(&[op::SET_ATTR, other, 0, 1], &strings)
        .expect("restyling applies");
    assert_eq!(core.hit_test(20.0, 60.0), Some(other));
    assert_eq!(core.take_stats().painted, 1);
}

#[test]
fn hit_testing_follows_scrolling_and_mutations() {
    let mut b = Builder::new();
    let scroller = b.element(
        BODY,
        "div",
        &[("style", "height: 50px; overflow: auto; margin: 0")],
    );
    let first = b.element(scroller, "div", &[("style", "height: 40px")]);
    let second = b.element(scroller, "div", &[("style", "height: 40px")]);
    let mut core = b.core();
    assert_eq!(core.hit_test(20.0, 20.0), Some(first));
    core.set_scroll(scroller, 0.0, 30.0);
    assert_eq!(core.hit_test(20.0, 20.0), Some(second));
    core.set_scroll(scroller, 0.0, 0.0);
    assert_eq!(core.hit_test(20.0, 20.0), Some(first));
    core.apply(&[op::REMOVE, first], &[])
        .expect("removing applies");
    assert_eq!(core.hit_test(20.0, 20.0), Some(second));
}

#[test]
fn destroying_a_shadow_root_before_its_host_is_safe() {
    let mut b = Builder::new();
    let host = b.element(BODY, "div", &[]);
    let light = b.element(host, "p", &[]);
    let root = b.next;
    b.next += 1;
    b.words.extend([op::ATTACH_SHADOW, host, root]);
    let inner = b.element(root, "div", &[]);
    let slot = b.element(inner, "slot", &[]);
    b.words.extend([
        op::ASSIGN_SLOT,
        slot,
        op::NONE,
        op::ASSIGN_SLOT,
        slot,
        light,
    ]);
    let mut core = b.core();
    core.update();
    let words = [
        op::REMOVE,
        host,
        op::DESTROY,
        root,
        op::DESTROY,
        host,
        op::DESTROY,
        inner,
        op::DESTROY,
        light,
    ];
    core.apply(&words, &[])
        .expect("destroying in any order applies");
    core.update();
    for id in [host, light, root, inner, slot] {
        assert!(core.absolute_frame(id).is_none());
    }
}

#[test]
fn resize_computes_like_chromium_and_flags_resizable_scrollers() {
    let mut b = Builder::new();
    b.sheet(
        ".auto { resize: auto } .x { resize: horizontal; overflow: auto } .y { resize: vertical; overflow: hidden } \
         .block { resize: block; overflow: scroll } .inline { resize: inline; overflow: auto } .bad { resize: sideways } \
         .visible { resize: both } .clip { resize: both; overflow: clip } .span { resize: both; overflow: auto } \
         .none { resize: none } .cut { resize: both; overflow-x: hidden }",
    );
    let area = b.element(BODY, "textarea", &[]);
    let rtl = b.element(BODY, "textarea", &[("dir", "rtl")]);
    let none = b.element(BODY, "textarea", &[("class", "none")]);
    let plain = b.element(BODY, "div", &[]);
    let auto = b.element(BODY, "div", &[("class", "auto")]);
    let x = b.element(BODY, "div", &[("class", "x")]);
    let y = b.element(BODY, "div", &[("class", "y")]);
    let block = b.element(BODY, "div", &[("class", "block")]);
    let inline = b.element(BODY, "div", &[("class", "inline")]);
    let bad = b.element(BODY, "div", &[("class", "bad")]);
    let visible = b.element(BODY, "div", &[("class", "visible")]);
    let clip = b.element(BODY, "div", &[("class", "clip")]);
    let span = b.element(BODY, "span", &[("class", "span")]);
    let cut = b.element(BODY, "div", &[("class", "cut")]);
    let mut core = b.core();
    for (id, value, flags) in [
        (area, "both", 3),
        (rtl, "both", 7),
        (none, "none", 0),
        (plain, "none", 0),
        (auto, "both", 0),
        (x, "horizontal", 1),
        (y, "vertical", 2),
        (block, "block", 2),
        (inline, "inline", 1),
        (bad, "none", 0),
        (visible, "both", 0),
        (clip, "both", 0),
        (span, "both", 0),
        (cut, "both", 3),
    ] {
        assert_eq!(core.css_value(id, "resize").as_deref(), Some(value));
        assert_eq!(core.resizer(id), flags);
    }
}

#[test]
fn resizer_drags_write_chromium_sizes() {
    let mut b = Builder::new();
    b.sheet(
        ".box { position: absolute; left: 100px; top: 100px; width: 100px; height: 50px; border: 3px solid; \
         padding: 2px; overflow: auto; resize: both } .border { box-sizing: border-box } .tall { resize: vertical }",
    );
    let content = b.element(BODY, "div", &[("class", "box")]);
    let mut core = b.core();
    assert_eq!(core.resizer_at(None, 200.0, 150.0), Some(content));
    assert_eq!(core.resizer_at(None, 177.5, 127.5), Some(content));
    assert_eq!(core.resizer_at(None, 176.5, 150.0), None);
    assert_eq!(core.resizer_at(None, 207.5, 150.0), None);
    assert_eq!(core.resizer_at(None, 150.0, 120.0), None);
    assert_eq!(core.resize_begin(None, 200.0, 150.0), Some(content));
    assert_eq!(core.resize_move(200.0, 150.0), [None, None]);
    assert_eq!(core.resize_move(250.0, 200.0), [Some(150.0), Some(100.0)]);
    assert_eq!(core.resize_move(220.7, 140.2), [Some(121.0), Some(40.0)]);
    assert_eq!(core.resize_move(220.4, 140.6), [Some(120.0), Some(41.0)]);
    assert_eq!(core.resize_move(0.0, 0.0), [Some(5.0), Some(5.0)]);

    let mut b = Builder::new();
    b.sheet(
        ".box { position: absolute; left: 100px; top: 100px; width: 100px; height: 50px; border: 3px solid; \
         padding: 2px; overflow: auto; resize: both } .border { box-sizing: border-box } .tall { resize: vertical }",
    );
    let border = b.element(BODY, "div", &[("class", "box border")]);
    let tall = b.element(
        BODY,
        "div",
        &[("class", "box tall"), ("style", "top: 300px")],
    );
    let rtl = b.element(
        BODY,
        "div",
        &[("class", "box"), ("dir", "rtl"), ("style", "top: 500px")],
    );
    let mut core = b.core();
    assert_eq!(core.resize_begin(None, 196.0, 146.0), Some(border));
    assert_eq!(core.resize_move(246.0, 196.0), [Some(150.0), Some(100.0)]);
    assert_eq!(core.resize_move(0.0, 0.0), [Some(15.0), Some(15.0)]);
    assert_eq!(core.resize_begin(None, 200.0, 350.0), Some(tall));
    assert_eq!(core.resize_move(250.0, 400.0), [None, Some(100.0)]);
    assert_eq!(core.resizer_at(None, 200.0, 550.0), None);
    assert_eq!(core.resize_begin(None, 105.0, 550.0), Some(rtl));
    assert_eq!(core.resize_move(55.0, 600.0), [Some(150.0), Some(100.0)]);
    assert_eq!(core.resize_move(155.0, 600.0), [Some(50.0), Some(100.0)]);
}

#[test]
fn reference_paint_applies_node_opacity_and_transform() {
    let mut b = Builder::new();
    let group = b.element(
        BODY,
        "div",
        &[("style", "opacity: 0.5; transform: translateX(10px)")],
    );
    let svg = b.element(
        group,
        "svg",
        &[
            ("width", "20"),
            ("height", "20"),
            ("style", "display: block"),
        ],
    );
    b.element(
        svg,
        "rect",
        &[("width", "20"), ("height", "20"), ("fill", "red")],
    );
    let mut core = b.core();
    let pixmap = nativium_core::reference::paint(&mut core, group, [8.0, 8.0, 40.0, 20.0], 2.0)
        .expect("painted")
        .pixmap;
    assert_eq!((pixmap.width(), pixmap.height()), (80, 40));
    let pixel = |x: u32, y: u32| {
        let color = pixmap.pixel(x, y).expect("in bounds");
        [color.red(), color.green(), color.blue(), color.alpha()]
    };
    assert_eq!(pixel(10, 10), [0, 0, 0, 0]);
    assert_eq!(pixel(30, 10), [128, 0, 0, 128]);
    assert_eq!(pixel(70, 30), [0, 0, 0, 0]);
}

#[test]
fn foreign_objects_interleave_with_shapes_in_document_order() {
    use nativium_core::{Member, Role};
    let mut b = Builder::new();
    let svg = b.element(
        BODY,
        "svg",
        &[
            ("width", "300"),
            ("height", "200"),
            ("viewBox", "0 0 150 100"),
        ],
    );
    let under = b.element(
        svg,
        "rect",
        &[("width", "60"), ("height", "40"), ("fill", "red")],
    );
    let first = b.element(
        svg,
        "foreignObject",
        &[("x", "20"), ("y", "10"), ("width", "60"), ("height", "40")],
    );
    let div = b.element(first, "div", &[("style", "height: 30px")]);
    let circle = b.element(
        svg,
        "circle",
        &[("cx", "70"), ("cy", "40"), ("r", "15"), ("fill", "blue")],
    );
    let group = b.element(svg, "g", &[("opacity", "0.5")]);
    let green = b.element(
        group,
        "rect",
        &[
            ("x", "90"),
            ("y", "5"),
            ("width", "40"),
            ("height", "40"),
            ("fill", "green"),
        ],
    );
    let inner = b.element(group, "g", &[("opacity", "0.5")]);
    let second = b.element(
        inner,
        "foreignObject",
        &[("x", "100"), ("y", "20"), ("width", "45"), ("height", "30")],
    );
    let field = b.element(second, "div", &[("style", "height: 5px")]);
    let line = b.element(
        group,
        "path",
        &[
            ("d", "M95 60 L145 60"),
            ("stroke", "black"),
            ("stroke-width", "6"),
            ("fill", "none"),
        ],
    );
    let frame_rect = b.element(
        svg,
        "rect",
        &[
            ("x", "10"),
            ("y", "60"),
            ("width", "50"),
            ("height", "30"),
            ("fill", "none"),
            ("stroke", "purple"),
            ("stroke-width", "4"),
        ],
    );
    b.element(
        svg,
        "rect",
        &[
            ("x", "70"),
            ("y", "70"),
            ("width", "10"),
            ("height", "10"),
            ("fill", "orange"),
            ("pointer-events", "none"),
        ],
    );
    b.element(
        svg,
        "rect",
        &[
            ("x", "85"),
            ("y", "70"),
            ("width", "10"),
            ("height", "10"),
            ("fill", "teal"),
            ("visibility", "hidden"),
        ],
    );
    let mut core = b.core();
    core.update();
    let nodes: Vec<(u32, u32, Option<u32>)> = core
        .render_nodes()
        .iter()
        .map(|node| (node.id, node.node, node.parent))
        .collect();
    let at = nodes.iter().position(|&(id, ..)| id == svg).expect("svg");
    let parts: Vec<(u32, Option<u32>)> = nodes[at + 1..]
        .iter()
        .map(|&(_, node, parent)| (node, parent))
        .collect();
    assert_eq!(
        parts,
        [
            (under, Some(svg)),
            (first, Some(svg)),
            (div, Some(first)),
            (circle, Some(svg)),
            (group, Some(svg)),
            (green, Some(group)),
            (second, Some(group)),
            (field, Some(second)),
            (line, Some(group)),
            (frame_rect, Some(svg)),
        ]
    );
    let run = nodes[at + 1].0;
    assert!(run >= 0x8000_0000);
    assert_eq!(core.svg_key(svg), 0);
    assert_ne!(core.svg_key(run), 0);
    assert!(matches!(
        core.member(group),
        Some(Member { role: Role::Group { opacity, clip: 0, .. }, .. }) if *opacity == 0.5
    ));
    assert!(matches!(
        core.member(second),
        Some(Member { role: Role::Foreign { opacity }, parent, .. })
            if *opacity == 0.5 && *parent == group
    ));
    assert_eq!(core.member(inner), None);

    let origin = core.absolute_frame(svg).expect("svg");
    let at = |core: &mut nativium_core::Core, x: f32, y: f32| {
        core.hit_test(origin.x + x * 2.0, origin.y + y * 2.0)
    };
    assert_eq!(at(&mut core, 5.0, 5.0), Some(under));
    assert_eq!(at(&mut core, 30.0, 20.0), Some(div));
    assert_eq!(at(&mut core, 30.0, 45.0), Some(first));
    assert_eq!(at(&mut core, 60.0, 35.0), Some(circle));
    assert_eq!(at(&mut core, 110.0, 21.0), Some(field));
    assert_eq!(at(&mut core, 110.0, 30.0), Some(second));
    assert_eq!(at(&mut core, 92.0, 10.0), Some(green));
    assert_eq!(at(&mut core, 120.0, 60.0), Some(line));
    assert_eq!(at(&mut core, 120.0, 65.0), Some(svg));
    assert_eq!(at(&mut core, 10.0, 75.0), Some(frame_rect));
    assert_eq!(at(&mut core, 30.0, 75.0), Some(svg));
    assert_eq!(at(&mut core, 75.0, 75.0), Some(svg));
    assert_eq!(at(&mut core, 90.0, 75.0), Some(svg));

    let bounds = core.absolute_frame(group).expect("group");
    assert_eq!(
        [
            bounds.x - origin.x,
            bounds.y - origin.y,
            bounds.width,
            bounds.height
        ],
        [180.0, 10.0, 110.0, 110.0]
    );
    let layers: std::collections::HashMap<u32, u32> = core.paint_layers().into_iter().collect();
    assert_eq!(layers[&under], layers[&svg]);
    assert_eq!(layers[&group], layers[&svg]);
    assert_eq!(layers[&line], layers[&svg]);
    assert_ne!(layers[&first], layers[&svg]);
    assert_ne!(layers[&second], layers[&first]);

    let mut hide = Builder::new();
    let (name, value) = (hide.string("display"), hide.string("none"));
    hide.words.extend([
        op::SET_ATTR,
        first,
        name,
        value,
        op::SET_ATTR,
        second,
        name,
        value,
    ]);
    core.apply(&hide.words, &hide.strings).expect("ops apply");
    core.update();
    assert_eq!(core.member(group), None);
    assert_ne!(core.svg_key(svg), 0);
    assert!(core.render_nodes().iter().all(|node| node.id < 0x8000_0000));
    assert_eq!(core.hit_test(origin.x + 10.0, origin.y + 10.0), Some(under));
}

#[test]
fn plain_svg_hits_the_shape_under_the_point() {
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[("width", "100"), ("height", "50")]);
    let rect = b.element(
        svg,
        "rect",
        &[("width", "40"), ("height", "20"), ("fill", "gray")],
    );
    let ring = b.element(
        svg,
        "circle",
        &[
            ("cx", "70"),
            ("cy", "25"),
            ("r", "15"),
            ("fill", "none"),
            ("stroke", "black"),
            ("stroke-width", "4"),
        ],
    );
    let mut core = b.core();
    core.update();
    let origin = core.absolute_frame(svg).expect("svg");
    let mut at = |x: f32, y: f32| core.hit_test(origin.x + x, origin.y + y);
    assert_eq!(at(10.0, 10.0), Some(rect));
    assert_eq!(at(10.0, 30.0), Some(svg));
    assert_eq!(at(55.0, 25.0), Some(ring));
    assert_eq!(at(70.0, 25.0), Some(svg));
}

#[test]
fn outer_svgs_clip_foreign_objects_at_their_content_box() {
    let mut b = Builder::new();
    let svg = b.element(
        BODY,
        "svg",
        &[
            ("width", "100"),
            ("height", "100"),
            ("style", "padding: 10px; border: 2px solid black"),
        ],
    );
    let object = b.element(
        svg,
        "foreignObject",
        &[
            ("x", "-20"),
            ("y", "-20"),
            ("width", "140"),
            ("height", "140"),
        ],
    );
    let inside = b.element(object, "div", &[("style", "height: 140px")]);
    let mut core = b.core();
    core.update();
    let origin = core.absolute_frame(svg).expect("svg");
    let mut at = |x: f32, y: f32| core.hit_test(origin.x + x, origin.y + y);
    assert_eq!(at(13.0, 13.0), Some(inside));
    assert_eq!(at(60.0, 60.0), Some(inside));
    assert_eq!(at(6.0, 60.0), Some(svg));
    assert_eq!(at(60.0, 115.0), Some(svg));
    assert_eq!(at(1.0, 1.0), Some(svg));
}

#[test]
fn css_clip_paths_clip_html_hits() {
    let mut b = Builder::new();
    let round = b.element(
        BODY,
        "div",
        &[(
            "style",
            "width: 50px; height: 50px; clip-path: circle(20px at 25px 25px)",
        )],
    );
    let child = b.element(round, "div", &[("style", "height: 50px; background: red")]);
    let mut core = b.core();
    core.update();
    let (list, levels) = core.svg_clip(round).expect("clip");
    assert_eq!(levels.len(), 1);
    assert!(list.within(levels, 25.0, 25.0));
    assert!(!list.within(levels, 2.0, 2.0));
    let origin = core.absolute_frame(round).expect("round");
    assert_eq!(core.hit_test(origin.x + 25.0, origin.y + 25.0), Some(child));
    assert_ne!(core.hit_test(origin.x + 2.0, origin.y + 2.0), Some(child));
    assert_ne!(core.hit_test(origin.x + 2.0, origin.y + 2.0), Some(round));
    let painted =
        nativium_core::reference::paint(&mut core, round, [origin.x, origin.y, 50.0, 50.0], 1.0)
            .expect("painted");
    let alpha = |x: u32, y: u32| painted.pixmap.pixel(x, y).expect("pixel").alpha();
    assert_eq!(alpha(25, 25), 255);
    assert_eq!(alpha(2, 2), 0);
}

#[test]
fn css_masks_cover_html_elements() {
    let mut b = Builder::new();
    let faded = b.element(
        BODY,
        "div",
        &[(
            "style",
            "width: 40px; height: 40px; mask: linear-gradient(black, transparent) 0 0 / 100% 50% no-repeat",
        )],
    );
    let pair = b.element(
        BODY,
        "div",
        &[(
            "style",
            "width: 40px; height: 40px; mask-image: linear-gradient(black, black), linear-gradient(to right, transparent 25%, black 25%); mask-size: 50% 100%, auto; mask-repeat: no-repeat; mask-composite: exclude",
        )],
    );
    let dotted = b.element(
        BODY,
        "div",
        &[(
            "style",
            "width: 40px; height: 40px; mask-image: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20'%3E%3Crect width='10' height='10'/%3E%3C/svg%3E\")",
        )],
    );
    let mut core = b.core();
    core.update();
    assert_eq!(
        core.css_value(faded, "mask-size").as_deref(),
        Some("100% 50%")
    );
    assert_eq!(
        core.css_value(faded, "mask-repeat").as_deref(),
        Some("no-repeat")
    );
    assert_eq!(
        core.css_value(pair, "mask-composite").as_deref(),
        Some("exclude, exclude")
    );
    let alpha = |core: &nativium_core::Core, id, x: f32, y: f32| {
        let mask = core.svg_mask(id).expect("mask");
        let column = ((x - mask.rect[0]) / mask.rect[2] * mask.width as f32) as usize;
        let row = ((y - mask.rect[1]) / mask.rect[3] * mask.height as f32) as usize;
        mask.alpha[row * mask.width as usize + column]
    };
    assert!(alpha(&core, faded, 20.0, 0.0) > 240);
    assert!(alpha(&core, faded, 20.0, 18.0) < 30);
    assert_eq!(alpha(&core, faded, 20.0, 30.0), 0);
    assert_eq!(alpha(&core, pair, 5.0, 20.0), 255);
    assert_eq!(alpha(&core, pair, 15.0, 20.0), 0);
    assert_eq!(alpha(&core, pair, 30.0, 20.0), 255);
    assert_eq!(alpha(&core, dotted, 5.0, 5.0), 255);
    assert_eq!(alpha(&core, dotted, 15.0, 5.0), 0);
    assert_eq!(alpha(&core, dotted, 25.0, 25.0), 255);
    let origin = core.absolute_frame(faded).expect("faded");
    assert_eq!(core.hit_test(origin.x + 20.0, origin.y + 30.0), Some(faded));
}

#[test]
fn gradient_masks_that_vary_along_one_axis_stay_one_pixel_strips() {
    let mut b = Builder::new();
    let fade = "linear-gradient(to top, black, black 50%, transparent), linear-gradient(to bottom, black, black 100%, transparent), linear-gradient(to left, black, black 100%, transparent), linear-gradient(to right, black, black 100%, transparent)";
    let column = b.element(
        BODY,
        "div",
        &[(
            "style",
            &format!("width: 40px; height: 80px; mask-image: {fade}; mask-composite: intersect"),
        )],
    );
    let grid = b.element(
        BODY,
        "div",
        &[(
            "style",
            "width: 40px; height: 80px; mask-image: linear-gradient(to top, black 50%, transparent), linear-gradient(to left, black 50%, transparent); mask-composite: intersect",
        )],
    );
    let mut core = b.core();
    core.update();
    let column = core.svg_mask(column).expect("column");
    assert_eq!((column.width, column.height), (1, 80));
    assert_eq!(column.alpha.len(), 80);
    assert!(column.alpha[0] < 10);
    assert!(column.alpha[20] > 120 && column.alpha[20] < 135);
    assert_eq!(column.alpha[60], 255);
    let grid = core.svg_mask(grid).expect("grid");
    assert_eq!((grid.width, grid.height), (40, 80));
}

#[test]
fn masked_groups_carry_their_mask_coverage() {
    use nativium_core::{Member, Role};
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[("width", "200"), ("height", "100")]);
    let defs = b.element(svg, "defs", &[]);
    let half = b.element(
        defs,
        "mask",
        &[
            ("id", "half"),
            ("maskUnits", "userSpaceOnUse"),
            ("x", "0"),
            ("y", "0"),
            ("width", "100"),
            ("height", "100"),
        ],
    );
    b.element(
        half,
        "rect",
        &[("width", "50"), ("height", "100"), ("fill", "white")],
    );
    let faded = b.element(
        defs,
        "mask",
        &[
            ("id", "faded"),
            ("mask-type", "alpha"),
            ("maskUnits", "userSpaceOnUse"),
            ("x", "100"),
            ("y", "0"),
            ("width", "100"),
            ("height", "100"),
        ],
    );
    b.element(
        faded,
        "rect",
        &[
            ("x", "100"),
            ("width", "100"),
            ("height", "100"),
            ("fill", "black"),
            ("fill-opacity", "0.5"),
        ],
    );
    let left = b.element(svg, "g", &[("mask", "url(#half)")]);
    let first = b.element(
        left,
        "foreignObject",
        &[("width", "100"), ("height", "100")],
    );
    let inside = b.element(first, "div", &[("style", "height: 100px")]);
    let right = b.element(svg, "g", &[("mask", "url(#faded)")]);
    let second = b.element(
        right,
        "foreignObject",
        &[("x", "100"), ("width", "100"), ("height", "100")],
    );
    b.element(second, "div", &[("style", "height: 100px")]);
    let mut core = b.core();
    core.update();
    assert!(matches!(
        core.member(left),
        Some(Member { role: Role::Group { mask: Some(_), mask_key, .. }, .. }) if *mask_key != 0
    ));
    let mask = core.svg_mask(left).expect("left mask");
    assert_eq!(mask.rect, [0.0, 0.0, 100.0, 100.0]);
    let (width, height) = (mask.width as usize, mask.height as usize);
    assert_eq!(mask.alpha.len(), width * height);
    let row = height / 2 * width;
    assert_eq!(mask.alpha[row + width / 4], 255);
    assert_eq!(mask.alpha[row + width * 3 / 4], 0);
    let mask = core.svg_mask(right).expect("right mask");
    assert_eq!(mask.rect, [100.0, 0.0, 100.0, 100.0]);
    assert!(mask.alpha.iter().all(|&value| value.abs_diff(128) <= 1));
    assert!(core.svg_mask(inside).is_none());
    let origin = core.absolute_frame(svg).expect("svg");
    assert_eq!(
        core.hit_test(origin.x + 75.0, origin.y + 50.0),
        Some(inside)
    );
}

#[test]
fn clipped_groups_clip_their_foreign_objects_for_hits() {
    use nativium_core::{Member, Role};
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[("width", "200"), ("height", "100")]);
    let defs = b.element(svg, "defs", &[]);
    let circle_clip = b.element(defs, "clipPath", &[("id", "circle")]);
    b.element(
        circle_clip,
        "circle",
        &[("cx", "50"), ("cy", "50"), ("r", "40")],
    );
    let band = b.element(defs, "clipPath", &[("id", "band")]);
    b.element(
        band,
        "rect",
        &[("x", "0"), ("y", "30"), ("width", "200"), ("height", "40")],
    );
    let word = b.element(
        defs,
        "clipPath",
        &[("id", "word"), ("clip-path", "url(#band)")],
    );
    let text = b.element(
        word,
        "text",
        &[("x", "110"), ("y", "80"), ("font-size", "40")],
    );
    b.text(text, "AB");
    let round = b.element(svg, "g", &[("clip-path", "url(#circle)")]);
    let first = b.element(
        round,
        "foreignObject",
        &[("width", "100"), ("height", "100")],
    );
    let inside = b.element(first, "div", &[("style", "height: 100px")]);
    let lettered = b.element(svg, "g", &[("clip-path", "url(#word)")]);
    let second = b.element(
        lettered,
        "foreignObject",
        &[("x", "100"), ("width", "100"), ("height", "100")],
    );
    let behind = b.element(second, "div", &[("style", "height: 100px")]);
    let mut core = b.core();
    core.update();
    assert!(matches!(
        core.member(round),
        Some(Member { role: Role::Group { clips, clip, .. }, .. }) if clips.len() == 1 && *clip != 0
    ));
    assert!(matches!(
        core.member(lettered),
        Some(Member { role: Role::Group { clips, .. }, .. }) if clips.len() == 2
    ));
    let origin = core.absolute_frame(svg).expect("svg");
    let mut at = |x: f32, y: f32| core.hit_test(origin.x + x, origin.y + y);
    assert_eq!(at(50.0, 50.0), Some(inside));
    assert_eq!(at(5.0, 5.0), Some(svg));
    assert_eq!(at(120.0, 60.0), Some(behind));
    assert_eq!(at(120.0, 75.0), Some(svg));
    assert_eq!(at(120.0, 40.0), Some(svg));
    assert_eq!(at(155.0, 60.0), Some(behind));
    assert_eq!(at(195.0, 60.0), Some(svg));
}

struct WidthOnly;

impl nativium_core::text::TextMeasurer for WidthOnly {
    fn measure(
        &self,
        text: &str,
        style: &nativium_core::style::ComputedStyle,
    ) -> nativium_core::text::Measured {
        let size = style.font_size;
        if !text.is_empty() {
            return nativium_core::text::Measured {
                width: text.chars().count() as f32 * size,
                ..nativium_core::text::Measured::default()
            };
        }
        nativium_core::text::Measured {
            ascent: size * 0.8,
            descent: size * 0.2,
            line_height: size,
            x_height: size * 0.8,
            avg_char_width: size,
            max_char_width: size,
            ..nativium_core::text::Measured::default()
        }
    }
}

#[test]
fn svg_text_takes_font_metrics_from_the_empty_measure() {
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[("width", "200"), ("height", "100")]);
    let text = b.element(
        svg,
        "text",
        &[("x", "10"), ("y", "40"), ("font-size", "20")],
    );
    b.text(text, "ABC");
    let mut core = Core::new(Box::new(WidthOnly));
    core.apply(&b.words, &b.strings).expect("ops apply");
    core.update();
    let list = core.drawing(svg).expect("drawing");
    let run = &list.runs[0];
    assert_eq!((run.width, run.ascent, run.descent), (60.0, 16.0, 4.0));
}

#[test]
fn ex_comes_from_the_empty_measure_and_ch_from_the_zero_glyph() {
    let mut b = Builder::new();
    let div = b.element(
        BODY,
        "div",
        &[("style", "font-size: 20px; width: 3ch; height: 2ex")],
    );
    let mut core = Core::new(Box::new(WidthOnly));
    core.apply(&b.words, &b.strings).expect("ops apply");
    core.update();
    let frame = core.frame(div).expect("frame");
    assert_eq!((frame.width, frame.height), (60.0, 32.0));
}

struct Counted {
    zeros: std::rc::Rc<std::cell::Cell<u32>>,
    advance: std::rc::Rc<std::cell::Cell<f32>>,
}

impl nativium_core::text::TextMeasurer for Counted {
    fn measure(
        &self,
        text: &str,
        style: &nativium_core::style::ComputedStyle,
    ) -> nativium_core::text::Measured {
        if text == "0" {
            self.zeros.set(self.zeros.get() + 1);
        }
        nativium_core::text::Measured {
            width: text.chars().count() as f32 * style.font_size * self.advance.get(),
            x_height: style.font_size * 0.5,
            ..nativium_core::text::Measured::default()
        }
    }
}

#[test]
fn ch_is_measured_once_per_font_and_again_after_fonts_change() {
    let zeros = std::rc::Rc::new(std::cell::Cell::new(0));
    let advance = std::rc::Rc::new(std::cell::Cell::new(1.0));
    let mut b = Builder::new();
    let boxes: Vec<_> = (0..6)
        .map(|index| {
            let style = format!("font-size: 20px; width: {}ch", index + 1);
            b.element(BODY, "div", &[("style", style.as_str())])
        })
        .collect();
    let large = b.element(BODY, "div", &[("style", "font-size: 40px; width: 2ch")]);
    let mut core = Core::new(Box::new(Counted {
        zeros: zeros.clone(),
        advance: advance.clone(),
    }));
    core.apply(&b.words, &b.strings).expect("ops apply");
    core.update();
    let width = |core: &mut Core, id| core.frame(id).expect("frame").width;
    assert_eq!(width(&mut core, boxes[2]), 60.0);
    assert_eq!(width(&mut core, large), 80.0);
    let measured = zeros.get();
    assert!(measured <= 3, "{measured} measurements");
    advance.set(0.5);
    core.invalidate_fonts();
    core.update();
    assert_eq!(width(&mut core, boxes[2]), 30.0);
    assert_eq!(width(&mut core, large), 40.0);
    assert_eq!(zeros.get(), measured * 2);
}

#[test]
fn the_top_layer_and_its_anchors_outlive_a_font_change() {
    let mut b = Builder::new();
    let parent = b.element(
        BODY,
        "div",
        &[("style", "position: absolute; left: 100px; top: 50px")],
    );
    let anchor = b.element(parent, "div", &[("style", "width: 30px; height: 10px")]);
    let open = b.element(
        parent,
        "div",
        &[(
            "style",
            "position: absolute; left: 20px; top: 10px; width: 5px; height: 5px",
        )],
    );
    let anchored = b.element(
        parent,
        "div",
        &[(
            "style",
            "position: absolute; position-anchor: auto; left: anchor(right); top: anchor(bottom); width: 5px; height: 5px",
        )],
    );
    let layer = b.string(&format!("{open} {anchored}:{anchor}"));
    b.words.extend([op::SET_TOP_LAYER, layer]);
    let mut core = b.core();
    core.update();
    let place = |core: &mut Core, id| {
        let frame = core.absolute_frame(id).expect("frame");
        (frame.x, frame.y)
    };
    assert_eq!(place(&mut core, open), (20.0, 10.0));
    assert_eq!(place(&mut core, anchored), (130.0, 60.0));
    core.invalidate_fonts();
    core.update();
    assert_eq!(place(&mut core, open), (20.0, 10.0));
    assert_eq!(place(&mut core, anchored), (130.0, 60.0));
}

#[test]
fn the_top_layer_paints_above_the_largest_z_index() {
    let mut b = Builder::new();
    let boxed = |b: &mut Builder, z: &str| {
        let style = format!("position: fixed; inset: 0; z-index: {z}");
        b.element(BODY, "div", &[("style", &style)])
    };
    let dialog = boxed(&mut b, "0");
    let popover = boxed(&mut b, "auto");
    let highest = boxed(&mut b, "2147483647");
    let below = boxed(&mut b, "2147483646");
    let clamped = boxed(&mut b, "99999999999");
    let layer = b.string(&format!("{dialog} {popover}"));
    b.words.extend([op::SET_TOP_LAYER, layer]);
    let layers = b.core().paint_layers();
    let mut order = [dialog, popover, highest, below, clamped];
    order.sort_by_key(|&id| {
        layers
            .iter()
            .find(|(node, _)| *node == id)
            .expect("layer")
            .1
    });
    assert_eq!(order, [below, highest, clamped, dialog, popover]);
}

#[test]
fn svg_filters_cover_foreign_objects_and_html_elements() {
    let mut b = Builder::new();
    let svg = b.element(
        BODY,
        "svg",
        &[("width", "100"), ("height", "60"), ("aria-hidden", "true")],
    );
    let defs = b.element(svg, "defs", &[]);
    let shifted = b.element(
        defs,
        "filter",
        &[("id", "shifted"), ("x", "-50%"), ("width", "200%")],
    );
    b.element(shifted, "feOffset", &[("dx", "10")]);
    let group = b.element(svg, "g", &[("filter", "url(#shifted)")]);
    let object = b.element(
        group,
        "foreignObject",
        &[("x", "20"), ("y", "10"), ("width", "20"), ("height", "20")],
    );
    b.element(object, "div", &[("style", "height: 20px; background: red")]);
    let box_ = b.element(
        BODY,
        "div",
        &[(
            "style",
            "width: 20px; height: 20px; background: blue; filter: url(#shifted)",
        )],
    );
    let mut core = b.core();
    core.update();
    assert_eq!(
        core.css_value(group, "filter").as_deref(),
        Some("url(\"#shifted\")")
    );
    assert_eq!(
        core.css_value(box_, "filter").as_deref(),
        Some("url(\"#shifted\")")
    );
    let paint = |core: &mut nativium_core::Core, id, width: f32, height: f32| {
        let origin = core.absolute_frame(id).expect("frame");
        nativium_core::reference::paint(core, id, [origin.x, origin.y, width, height], 1.0)
            .expect("painted")
    };
    let painted = paint(&mut core, svg, 100.0, 60.0);
    let alpha = |x: u32, y: u32| painted.pixmap.pixel(x, y).expect("pixel").alpha();
    assert_eq!(alpha(25, 20), 0);
    assert_eq!(alpha(35, 20), 255);
    assert_eq!(alpha(45, 20), 255);
    let painted = paint(&mut core, box_, 40.0, 20.0);
    let alpha = |x: u32, y: u32| painted.pixmap.pixel(x, y).expect("pixel").alpha();
    assert_eq!(alpha(5, 10), 0);
    assert_eq!(alpha(15, 10), 255);
    assert_eq!(alpha(25, 10), 255);
    let host = b.ffi();
    for id in [group, box_] {
        let paint = unsafe { sn_node_data_paint(committed_data(host, id)) };
        let filters = unsafe { std::slice::from_raw_parts(paint.filters, paint.filter_count) };
        assert_eq!(
            filters.iter().map(|filter| filter.kind).collect::<Vec<_>>(),
            [nativium_core::ffi::SN_FILTER_SVG]
        );
    }
    unsafe { nativium_core::ffi::sn_core_free(host) };
}

#[test]
fn svg_references_follow_the_first_id_in_the_document() {
    let mut b = Builder::new();
    let svg = b.element(BODY, "svg", &[("width", "20"), ("height", "20")]);
    let gradient = b.element(svg, "linearGradient", &[("id", "paint")]);
    b.element(gradient, "stop", &[("stop-color", "rgb(0 255 0)")]);
    b.element(
        svg,
        "rect",
        &[("width", "20"), ("height", "20"), ("fill", "url(#paint)")],
    );
    let earlier = b.element(BODY, "svg", &[("width", "0"), ("height", "0")]);
    let gradient = b.element(earlier, "linearGradient", &[("id", "paint")]);
    b.element(gradient, "stop", &[("stop-color", "rgb(255 0 0)")]);
    let mut core = b.core();
    let color = |core: &mut nativium_core::Core| {
        core.update();
        let origin = core.absolute_frame(svg).expect("frame");
        let painted =
            nativium_core::reference::paint(core, svg, [origin.x, origin.y, 20.0, 20.0], 1.0)
                .expect("painted");
        let pixel = painted.pixmap.pixel(10, 10).expect("pixel");
        (pixel.red(), pixel.green())
    };
    assert_eq!(color(&mut core), (0, 255));
    core.apply(&[op::INSERT, BODY, earlier, svg], &[])
        .expect("moved");
    assert_eq!(color(&mut core), (255, 0));
    core.apply(&[op::REMOVE, earlier], &[]).expect("removed");
    assert_eq!(color(&mut core), (0, 255));
}

#[test]
fn hit_probes_ignore_float_error_at_device_pixel_edges() {
    let mut b = Builder::new();
    b.sheet(
        "body { margin: 0 } .box { height: 600px } .top { height: calc(1492px / 3) } .edge { height: 16px }",
    );
    let container = b.element(BODY, "div", &[("class", "box")]);
    b.element(container, "div", &[("class", "top")]);
    let edge = b.element(container, "div", &[("class", "edge")]);
    let mut core = b.core();
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        scale: 3.0,
        ..Env::default()
    });
    for y in [(1540.0_f32 / 3.0).next_up(), 513.3334, 513.334] {
        assert_eq!(core.hit_test(10.0, y), Some(container), "{y}");
    }
    assert_eq!(core.hit_test(10.0, 513.0), Some(edge));
}

#[test]
fn em_sized_line_heights_and_temporal_inputs_truncate_in_device_units() {
    let mut b = Builder::new();
    b.sheet("body { margin: 0 } p { margin: 0; width: 300px; font-size: 16px; line-height: 1.5 }");
    let raised = b.element(BODY, "p", &[]);
    b.text(raised, "ab ");
    let sup = b.element(raised, "sup", &[]);
    b.text(sup, "1");
    let lowered = b.element(BODY, "p", &[]);
    b.text(lowered, "ab ");
    let sub = b.element(lowered, "sub", &[]);
    b.text(sub, "1");
    let date = b.element(BODY, "input", &[("type", "date"), ("value", "2026-12-10")]);
    let mut core = b.core();
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        scale: 2.0,
        ..Env::default()
    });
    let height = |core: &mut Core, id| core.frame(id).map(|frame| frame.height);
    assert_eq!(height(&mut core, raised), Some(26.828_125));
    assert_eq!(height(&mut core, lowered), Some(3417.0 / 128.0));
    assert_eq!(height(&mut core, date), Some(19.0));
}

#[test]
fn ahem_ascents_round_half_down_in_device_pixels() {
    let mut b = Builder::new();
    b.sheet("body { margin: 0 } div { font-size: 15px } p { margin: 0; font-size: 20px }");
    let small = b.element(BODY, "div", &[]);
    b.text(small, "X");
    let large = b.element(BODY, "p", &[]);
    b.text(large, "X");
    let mut core = b.core();
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        scale: 2.625,
        ..Env::default()
    });
    let height = |core: &mut Core, id| core.frame(id).map(|frame| frame.height * 2.625);
    assert_eq!(height(&mut core, small), Some(39.0));
    assert_eq!(height(&mut core, large), Some(53.0));
}

#[test]
fn lines_fit_within_one_device_layout_unit_like_blink() {
    let mut b = Builder::new();
    b.sheet("body { margin: 0 } div { font: 16px/1 Ahem }");
    let widths = [48.0 - 1.0 / 168.0, 48.0 - 2.0 / 168.0];
    let ids: Vec<u32> = widths
        .iter()
        .map(|width| {
            let div = b.element(BODY, "div", &[("style", &format!("width: {width}px"))]);
            b.text(div, "X X");
            div
        })
        .collect();
    let mut core = b.core();
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        scale: 2.625,
        ..Env::default()
    });
    let heights: Vec<f32> = ids
        .iter()
        .map(|&id| core.frame(id).map_or(0.0, |frame| frame.height))
        .collect();
    assert_eq!(heights, [16.0, 32.0]);
}

#[test]
fn the_root_language_reaches_hyphenation_and_line_breaking() {
    let layout = |root: Option<&str>, own: Option<&str>, style: &str, text: &str| {
        let mut b = Builder::new();
        if let Some(language) = root {
            let (name, value) = (b.string("lang"), b.string(language));
            b.words.extend([op::SET_ATTR, 0, name, value]);
        }
        let mut attrs = vec![("style", style)];
        attrs.extend(own.map(|language| ("lang", language)));
        let div = b.element(BODY, "div", &attrs);
        let node = b.text(div, text);
        let mut core = b.core();
        core.update();
        fragments(&mut core, node)
    };
    for (language, style, text) in [
        (
            "en",
            "width: 200px; hyphens: auto",
            "internationalization hyphenation",
        ),
        ("ja", "width: 48px; line-break: normal", "あ〜あ〜あ〜あ〜"),
    ]
    .into_iter()
    .filter(|(language, ..)| {
        cfg!(any(target_vendor = "apple", target_os = "android")) || *language != "en"
    }) {
        let rooted = layout(Some(language), None, style, text);
        assert_eq!(rooted, layout(None, Some(language), style, text));
        assert_ne!(rooted, layout(None, None, style, text));
        let mut b = Builder::new();
        let div = b.element(BODY, "div", &[("style", style)]);
        let node = b.text(div, text);
        let mut core = b.core();
        core.update();
        let (name, value) = (b.string("lang"), b.string(language));
        core.apply(&[op::SET_ATTR, 0, name, value], &b.strings)
            .expect("ops apply");
        core.update();
        assert_eq!(rooted, fragments(&mut core, node));
    }
}

#[test]
fn auto_phrase_breaks_where_chromium_does() {
    let expected = [
        "今日は|天気です。|あなたに|寄り添う|最先端の|テクノロジー。",
        "テスト|ABCと|テスト|123です",
        "ABCテストです",
        "「今日」|は|（晴れ）|です、|明日も。",
        "東京都に|住んでいます。|ｶﾀｶﾅも|ﾃｽﾄです",
        "私は|Svelteで|2025年に|アプリを|作りました",
        "これは|😀|絵文字ですね",
        "日本語の|テキストです",
        "ﾃｽﾄ|（テスト）|です。",
        "今日、|雨が|降った。",
        "ウェブブラウザ",
    ];
    for sample in expected {
        let body: String = sample.chars().filter(|&ch| ch != '|').collect();
        let text = format!("A {body}");
        let count = text.chars().count();
        let mut found = String::new();
        for (index, ch) in body.chars().enumerate() {
            let at = index + 2;
            if index > 0 && at < count {
                let mut b = Builder::new();
                let style = format!("width: {}px; word-break: auto-phrase", at * 16);
                let div = b.element(BODY, "div", &[("lang", "ja"), ("style", &style)]);
                let node = b.text(div, &text);
                let mut core = b.core();
                core.update();
                let lines = fragments(&mut core, node);
                let first = lines[0].1.y;
                let line: String = lines
                    .iter()
                    .filter(|(_, frame)| frame.y == first)
                    .map(|(text, _)| text.as_str())
                    .collect();
                if line.trim_end().chars().count() == at {
                    found.push('|');
                }
            }
            found.push(ch);
        }
        assert_eq!(found, sample);
    }
}

#[test]
fn content_language_reaches_the_host_font() {
    let mut b = Builder::new();
    let plain = b.element(BODY, "p", &[]);
    let japanese = b.element(BODY, "p", &[("lang", "ja")]);
    let chinese = b.element(
        BODY,
        "p",
        &[
            ("lang", "zh-Hant"),
            ("style", "font-feature-settings: \"liga\" 0"),
        ],
    );
    let inner = b.element(chinese, "span", &[]);
    let unknown = b.element(chinese, "span", &[("lang", "")]);
    let mut core = b.core();
    core.update();
    let settings = |id| core.style(id).unwrap().font_settings.to_string();
    assert_eq!(settings(plain), "chws=1");
    assert_eq!(settings(japanese), "chws=1,#ja");
    assert_eq!(settings(chinese), "liga=0,chws=1,#zh-Hant");
    assert_eq!(settings(inner), "liga=0,chws=1,#zh-Hant");
    assert_eq!(settings(unknown), "liga=0,chws=1");
}

#[test]
fn font_variants_reach_the_host_as_features_and_directives() {
    let mut b = Builder::new();
    let caps = b.element(
        BODY,
        "p",
        &[(
            "style",
            "font-variant: small-caps no-common-ligatures super emoji; font-kerning: none; font-language-override: \"SRB\"",
        )],
    );
    let spaced = b.element(
        BODY,
        "p",
        &[("style", "font-variant-caps: all-petite-caps; font-synthesis: none; letter-spacing: 1px; font-size-adjust: cap-height 0.7")],
    );
    let mut core = b.core();
    core.update();
    let settings = |id| core.style(id).unwrap().font_settings.to_string();
    assert_eq!(
        settings(caps),
        "kern=0,liga=0,clig=0,chws=1,sups=1,%emoji,^1,&sr"
    );
    assert_eq!(
        settings(spaced),
        "liga=0,clig=0,calt=0,chws=1,^4!,@1:0.7,~3"
    );
}

#[test]
fn font_feature_values_resolve_for_each_family() {
    let mut b = Builder::new();
    b.sheet(
        "@font-feature-values Alt, \"Two Words\" { @stylistic { one: 1; Up: 2; } @stylistic { bad: 1 2; one: 9; } @styleset { nice: 2 21 3; } @swash { s: 2; } @character-variant { c: 4 2; } @character-variant { d: 100 1; } }
         @font-feature-values alt { @swash { dropped: 1; bad: x; } }
         @font-feature-values alt { @stylistic { one: 3; } @ornaments { o: 4; } @annotation { n: 5; } }
         @font-feature-values Other { @stylistic { other: 2; } }",
    );
    let all = b.element(
        BODY,
        "p",
        &[(
            "style",
            "font-family: Other, ALT; font-variant-alternates: stylistic(one) styleset(nice, missing) swash(s) ornaments(o) annotation(n) character-variant(c) historical-forms",
        )],
    );
    let case = b.element(
        BODY,
        "p",
        &[(
            "style",
            "font-family: 'two words'; font-variant-alternates: stylistic(up)",
        )],
    );
    let child = b.element(all, "span", &[("style", "font-family: Alt")]);
    let mut core = b.core();
    core.update();
    let settings = |id| core.style(id).unwrap().font_settings.to_string();
    assert_eq!(
        settings(all),
        "hist=1,chws=1,$alt:salt=3;swsh=2;cswh=2;ornm=4;nalt=5;ss02=1;ss03=1;cv04=2"
    );
    assert_eq!(settings(case), "chws=1");
    assert_eq!(
        settings(child),
        "hist=1,chws=1,$alt:salt=3;swsh=2;cswh=2;ornm=4;nalt=5;ss02=1;ss03=1;cv04=2"
    );
}

#[test]
fn font_palettes_resolve_against_cpal() {
    use nativium_core::palette::colors;
    let mut b = Builder::new();
    b.sheet(
        "@font-palette-values --two { font-family: P; base-palette: 2; }
         @font-palette-values --two { font-family: p, Other; base-palette: 1; override-colors: 1 #808080; }
         @font-palette-values --cur { font-family: P; override-colors: 0 currentcolor; }
         @font-palette-values --none { base-palette: 2; }",
    );
    let named = b.element(
        BODY,
        "p",
        &[("style", "font-family: Q, P; font-palette: --two")],
    );
    let mixed = b.element(
        BODY,
        "p",
        &[(
            "style",
            "font-family: P; font-palette: palette-mix(in srgb, light 25%, --two)",
        )],
    );
    let ignored = b.element(
        BODY,
        "p",
        &[("style", "font-family: P; font-palette: --cur")],
    );
    let unnamed = b.element(
        BODY,
        "p",
        &[("style", "font-family: P; font-palette: --none")],
    );
    let mut core = b.core();
    core.update();
    let settings = |id| core.style(id).unwrap().font_settings.to_string();
    assert_eq!(settings(named), "chws=1,*p:i1 o1=808080ff");
    assert_eq!(
        settings(mixed),
        "chws=1,*:m0.75~srgb~ l n,*p:m0.75~srgb~ l i1 o1=808080ff"
    );
    assert_eq!(settings(ignored), "chws=1,*p:n");
    assert_eq!(settings(unnamed), "chws=1");
    let mut table = vec![
        0, 1, 0, 2, 0, 3, 0, 6, 0, 0, 0, 30, 0, 0, 0, 2, 0, 4, 0, 0, 0, 54, 0, 0, 0, 0, 0, 0, 0, 0,
    ];
    for bgra in [
        [0, 0, 255, 255],
        [0, 128, 0, 255],
        [0, 0, 0, 255],
        [255, 0, 0, 255],
        [255, 255, 255, 255],
        [0, 255, 255, 255],
    ] {
        table.extend(bgra);
    }
    table.extend([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2]);
    assert_eq!(colors("n", &table), Some(vec![0xff0000ff, 0x008000ff]));
    assert_eq!(colors("l", &table), Some(vec![0x000000ff, 0x0000ffff]));
    assert_eq!(colors("d", &table), Some(vec![0xffffffff, 0xffff00ff]));
    assert_eq!(colors("i9", &table), Some(vec![0xff0000ff, 0x008000ff]));
    assert_eq!(
        colors("i1 o1=808080ff o7=ffffffff", &table),
        Some(vec![0x000000ff, 0x808080ff])
    );
    assert_eq!(
        colors("m0.5~srgb~ n d", &table),
        Some(vec![0xff8080ff, 0x80c000ff])
    );
}

#[test]
fn small_caps_synthesis_follows_blink() {
    use nativium_core::variant::{SMCP, synthesize};
    let parts = |text, caps, allowed, support| synthesize(text, caps, allowed, support);
    assert_eq!(
        parts("aB c", 1, true, 0),
        vec![("A".into(), true), ("B ".into(), false), ("C".into(), true)]
    );
    assert_eq!(parts("aB", 1, true, SMCP), vec![("aB".into(), false)]);
    assert_eq!(
        parts("aB", 2, true, 0),
        vec![("A".into(), true), ("B".into(), true)]
    );
    assert_eq!(
        parts("aB", 5, true, SMCP),
        vec![("a".into(), false), ("b".into(), false)]
    );
    assert_eq!(
        parts("aB", 1, false, 0),
        vec![("a".into(), false), ("B".into(), false)]
    );
}

struct HaltFont;

impl nativium_core::text::TextMeasurer for HaltFont {
    fn measure(
        &self,
        text: &str,
        style: &nativium_core::style::ComputedStyle,
    ) -> nativium_core::text::Measured {
        let size = style.font_size;
        let features: Vec<&str> = style.font_settings.split(',').collect();
        let halt = features.contains(&"halt=1");
        let chws = features.contains(&"chws=1") && style.font_family.contains("Chws");
        let kind = |ch: char| match ch {
            '\u{300C}' | '\u{FF08}' | '\u{3010}' => 'o',
            '\u{300D}' | '\u{FF09}' | '\u{3011}' | '\u{3001}' | '\u{3002}' | '\u{FF0C}'
            | '\u{FF0E}' => 'c',
            '\u{FF1A}' | '\u{FF1B}' | '\u{30FB}' => 'm',
            '\u{201C}' | '\u{2018}' | '\u{201D}' | '\u{2019}' | '\u{6587}' | '\u{3000}' => 'f',
            _ => 'n',
        };
        let chars: Vec<char> = text.chars().collect();
        let mut width = 0.0;
        let excess = if style.font_family.contains("Android") {
            size * 2.906_44e-7
        } else {
            0.0
        };
        for (index, &ch) in chars.iter().enumerate() {
            let full = if kind(ch) == 'n' {
                size / 2.0
            } else {
                size + excess
            };
            let kerned = halt && matches!(kind(ch), 'o' | 'c' | 'm')
                || chws
                    && (kind(ch) == 'c'
                        && chars
                            .get(index + 1)
                            .is_some_and(|&next| matches!(kind(next), 'c' | 'm'))
                        || kind(ch) == 'o'
                            && index > 0
                            && matches!(kind(chars[index - 1]), 'o' | 'c' | 'm'));
            width += if kerned { full - size / 2.0 } else { full };
        }
        nativium_core::text::Measured {
            width,
            ascent: size * 0.88,
            descent: size * 0.12,
            line_height: size,
            ..Default::default()
        }
    }
}

#[test]
fn text_spacing_trim_kerns_like_blink() {
    let cases: [(&str, &str, f32, f32); 18] = [
        ("", "\u{6587}\u{300D}\u{300C}\u{6587}", 70.0, 20.0),
        ("", "\u{6587}\u{3002}\u{300D}\u{6587}", 70.0, 20.0),
        ("", "\u{6587}\u{FF08}\u{300C}\u{6587}", 70.0, 20.0),
        ("", "\u{6587}\u{300D}\u{30FB}\u{6587}", 70.0, 20.0),
        ("", "\u{6587}\u{FF1A}\u{300D}\u{6587}", 70.0, 20.0),
        ("", "\u{6587}\u{201D}\u{300C}\u{6587}", 80.0, 20.0),
        ("", "\u{6587}\u{201C}\u{300C}\u{6587}", 70.0, 20.0),
        ("", "\u{300C}\u{6587}", 40.0, 20.0),
        (
            "text-spacing-trim: trim-start",
            "\u{300C}\u{6587}",
            30.0,
            20.0,
        ),
        (
            "text-spacing-trim: space-first",
            "\u{300C}\u{6587}",
            40.0,
            20.0,
        ),
        (
            "text-spacing-trim: space-all",
            "\u{6587}\u{300D}\u{300C}\u{6587}",
            80.0,
            20.0,
        ),
        (
            "font-feature-settings: 'palt'",
            "\u{6587}\u{300D}\u{300C}\u{6587}",
            80.0,
            20.0,
        ),
        (
            "width: 75px",
            "\u{6587}\u{6587}\u{6587}\u{300D}\u{6587}",
            75.0,
            40.0,
        ),
        (
            "width: 75px",
            "\u{6587}\u{6587}\u{6587}\u{3002}\u{6587}",
            75.0,
            40.0,
        ),
        (
            "width: 75px; text-spacing-trim: space-all",
            "\u{6587}\u{6587}\u{6587}\u{300D}\u{6587}",
            75.0,
            40.0,
        ),
        (
            "width: 60px; text-spacing-trim: space-first",
            "\u{6587}\u{6587}\u{6587}\u{300C}\u{6587}\u{6587}",
            60.0,
            40.0,
        ),
        (
            "font-family: HaltChws",
            "\u{6587}\u{300D}\u{300C}\u{6587}",
            70.0,
            20.0,
        ),
        (
            "font-family: HaltChws",
            "\u{6587}\u{3000}\u{300C}\u{6587}",
            80.0,
            20.0,
        ),
    ];
    let mut b = Builder::new();
    let ids: Vec<u32> = cases
        .iter()
        .map(|(style, text, _, _)| {
            let id = b.element(
                BODY,
                "div",
                &[(
                    "style",
                    &format!("font: 20px/1 Halt; width: max-content; {style}"),
                )],
            );
            b.text(id, text);
            id
        })
        .collect();
    let mut core = b.core_with(Box::new(HaltFont));
    core.update();
    for (id, (style, text, width, height)) in ids.iter().zip(cases) {
        let frame = core.frame(*id).expect("laid out");
        assert_eq!(
            (frame.width, frame.height),
            (width, height),
            "{style} {text}"
        );
    }
    let wrapped = ids[15];
    let fragments = fragments(&mut core, wrapped + 1);
    let open = fragments
        .iter()
        .find(|(text, _)| text.starts_with('\u{300C}'))
        .unwrap_or_else(|| panic!("{fragments:?}"));
    assert_eq!(open.1.x, -2.0, "{fragments:?}");
}

#[test]
fn text_spacing_trim_fits_line_ends_in_ceiled_layout_units_like_blink() {
    let cases = [
        (
            "60px",
            "\u{6587}\u{6587}\u{300D}\u{300C}\u{6587}\u{6587}",
            "\u{6587}",
        ),
        (
            "70px",
            "\u{6587}\u{6587}\u{6587}\u{300D}\u{6587}",
            "\u{6587}\u{6587}",
        ),
        (
            "75px",
            "\u{6587}\u{6587}\u{6587}\u{300D}\u{6587}",
            "\u{6587}\u{6587}\u{6587}\u{300D}",
        ),
        (
            "80px",
            "\u{6587}\u{6587}\u{6587}\u{201D}\u{6587}",
            "\u{6587}\u{6587}\u{6587}\u{201D}",
        ),
        (
            "60px",
            "\u{6587}\u{6587}\u{6587}\u{201C}\u{6587}\u{6587}",
            "\u{6587}\u{6587}\u{6587}",
        ),
    ];
    let mut b = Builder::new();
    b.sheet("body { margin: 0 }");
    let mut ids = Vec::new();
    for family in ["HaltAndroid", "HaltChwsAndroid"] {
        for (width, text, _) in cases {
            let id = b.element(
                BODY,
                "div",
                &[("style", &format!("font: 20px/1 {family}; width: {width}"))],
            );
            b.text(id, text);
            ids.push(id);
        }
    }
    let mut core = b.core_with(Box::new(HaltFont));
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        scale: 2.625,
        ..Env::default()
    });
    core.update();
    for (id, (width, text, first)) in ids.iter().zip(cases.iter().cycle()) {
        let fragments = fragments(&mut core, id + 1);
        let top = fragments.first().map_or(0.0, |(_, frame)| frame.y);
        let line: String = fragments
            .iter()
            .filter(|(_, frame)| frame.y == top)
            .map(|(text, _)| text.as_str())
            .collect();
        assert_eq!(line, *first, "{width} {text} {fragments:?}");
    }
}

#[test]
fn text_widths_ceil_a_fraction_of_a_layout_unit_like_blink() {
    let mut b = Builder::new();
    b.sheet("body { margin: 0 }");
    let one = b.element(
        BODY,
        "div",
        &[("style", "font: 20px/1 HaltAndroid; width: max-content")],
    );
    b.text(one, "\u{6587}");
    let two = b.element(
        BODY,
        "div",
        &[("style", "font: 20px/1 HaltAndroid; width: max-content")],
    );
    b.text(two, "\u{6587}\u{6587}");
    let mut core = b.core_with(Box::new(HaltFont));
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        scale: 2.625,
        ..Env::default()
    });
    core.update();
    let units = 64.0 * 2.625;
    for (id, expected) in [(one, 3361.0), (two, 6721.0)] {
        let width = core.frame(id).map_or(0.0, |frame| frame.width);
        assert!((width * units - expected).abs() < 1e-2, "{width}");
    }
}

#[test]
fn fit_content_width_wraps_at_the_available_width() {
    let mut b = Builder::new();
    let outer = b.element(BODY, "div", &[("style", "width: 100px; font-size: 10px")]);
    let block = b.element(outer, "div", &[("style", "width: fit-content")]);
    b.text(block, "aaaa bbbb cccc dddd eeee ffff");
    let flex = b.element(
        outer,
        "div",
        &[("style", "display: flex; width: fit-content")],
    );
    let span = b.element(flex, "span", &[]);
    b.text(span, "aaaa bbbb cccc dddd eeee ffff");
    let grid = b.element(outer, "div", &[("style", "display: grid")]);
    let item = b.element(
        grid,
        "div",
        &[("style", "display: flex; width: fit-content")],
    );
    let inner = b.element(item, "span", &[]);
    b.text(inner, "aaaa bbbb cccc dddd eeee ffff");
    let short = b.element(outer, "div", &[("style", "width: fit-content")]);
    let paragraph = b.element(short, "p", &[("style", "margin: 0")]);
    b.text(paragraph, "aa");
    let wrapper = b.element(outer, "div", &[]);
    let float = b.element(wrapper, "div", &[("style", "float: left; display: flex")]);
    let floated = b.element(float, "span", &[]);
    b.text(floated, "aaaa bbbb cccc dddd eeee ffff");
    let inline = b.element(outer, "div", &[("style", "display: inline-flex")]);
    let spanned = b.element(inline, "span", &[]);
    b.text(spanned, "aaaa bbbb cccc dddd eeee ffff");
    let mut core = b.core();
    let widths =
        [block, flex, item, short, float, inline].map(|id| core.frame(id).map(|frame| frame.width));
    assert_eq!(widths, [100.0, 100.0, 100.0, 20.0, 100.0, 100.0].map(Some));
}

#[test]
fn native_views_measure_in_the_layout_pass() {
    let mut b = Builder::new();
    let block = b.element(BODY, "div", &[("data-nativium-view", "Probe")]);
    let sized = b.element(
        BODY,
        "div",
        &[("data-nativium-view", "Probe"), ("style", "width: 100px")],
    );
    let row = b.element(BODY, "div", &[("style", "display: flex")]);
    let item = b.element(row, "div", &[("data-nativium-view", "Probe")]);
    let plain = b.element(BODY, "div", &[("data-nativium-view", "Probe")]);
    let mut core = b.core();
    core.set_view_measure(Some(Box::new(move |node, known, available, _| {
        if node == plain {
            return None;
        }
        let width = known[0].unwrap_or(if available[0].is_finite() {
            available[0]
        } else {
            200.0
        });
        Some([width, if width < 150.0 { 88.0 } else { 44.0 }])
    })));
    assert_eq!(core.absolute_frame(block), frame(8.0, 8.0, 384.0, 44.0));
    assert_eq!(core.absolute_frame(sized), frame(8.0, 52.0, 100.0, 88.0));
    assert_eq!(core.absolute_frame(item), frame(8.0, 140.0, 200.0, 44.0));
    assert_eq!(core.absolute_frame(plain), frame(8.0, 184.0, 384.0, 0.0));
}

#[test]
fn committed_snap_data_lands_where_the_live_core_does() {
    use nativium_core::ffi::{
        Committed, Frames, commit, sn_commit_snap, sn_commit_snap_count, sn_snap_land,
        sn_snap_release,
    };
    let mut b = Builder::new();
    b.sheet(
        ".s { width: 300px; height: 100px; overflow-x: auto; display: flex; \
         scroll-snap-type: x mandatory } .s > div { flex: none; width: 300px; height: 100px; \
         scroll-snap-align: start }",
    );
    let scroller = b.element(BODY, "div", &[("class", "s")]);
    for _ in 0..4 {
        b.element(scroller, "div", &[]);
    }
    let mut core = b.core();
    let mut frames = Frames::default();
    let mut committed = Committed::default();
    let snapshot = commit(&mut core, &mut frames, Some(&mut committed), true, false);
    unsafe {
        let mut snap = std::ptr::null();
        for index in 0..sn_commit_snap_count(&snapshot) {
            let mut id = 0;
            let found = sn_commit_snap(&snapshot, index, &mut id);
            if id == scroller {
                snap = found;
            } else {
                sn_snap_release(found);
            }
        }
        assert!(!snap.is_null());
        for (x, dx) in [(200.0, 0.0), (100.0, 0.0), (310.0, 80.0), (590.0, -40.0)] {
            let mut out = [0.0f32; 2];
            let mut targets = [0u32; 2];
            let landed = sn_snap_land(
                snap,
                x,
                0.0,
                dx,
                0.0,
                targets.as_mut_ptr(),
                out.as_mut_ptr(),
            );
            core.snapped(scroller, [None, None]);
            let live = core.snap_release(scroller, [x, 0.0], [dx, 0.0]);
            assert_eq!(landed.then_some(out), live, "{x} {dx}");
            assert!(live.is_some());
            assert_ne!(targets[0], u32::MAX);
        }
        sn_snap_release(snap);
    }
}

#[test]
fn committed_pins_move_boxes_where_the_live_core_does() {
    use nativium_core::ffi::{
        Committed, Frames, SnCommit, commit, sn_commit_changes, sn_commit_pin, sn_commit_pin_count,
        sn_pin_release, sn_pin_scrollers, sn_pin_shift,
    };
    use nativium_core::tree::HTML;
    let mut b = Builder::new();
    b.sheet(
        "body { margin: 0; height: 3000px } \
         .f { position: fixed; top: 10px; left: 0; width: 50px; height: 20px } \
         .s { overflow: auto; height: 200px; width: 200px } .s > div { height: 100px } \
         .k { position: sticky; top: 0; height: 20px } .p { position: sticky; top: 5px; height: 10px } \
         .t { height: 1000px }",
    );
    let fixed = b.element(BODY, "div", &[("class", "f")]);
    let scroller = b.element(BODY, "div", &[("class", "s")]);
    b.element(scroller, "div", &[]);
    let sticky = b.element(scroller, "div", &[("class", "k")]);
    b.element(scroller, "div", &[("class", "t")]);
    let page = b.element(BODY, "div", &[("class", "p")]);
    let mut core = b.core();
    let mut frames = Frames::default();
    let mut committed = Committed::default();
    let placed = |snapshot: &SnCommit| {
        let changes = unsafe { sn_commit_changes(snapshot) };
        let nodes = unsafe { std::slice::from_raw_parts(changes.nodes, changes.count) };
        nodes
            .iter()
            .map(|node| (node.id, [node.x, node.y]))
            .collect::<std::collections::HashMap<u32, [f32; 2]>>()
    };
    let first = commit(&mut core, &mut frames, Some(&mut committed), true, false);
    let before = placed(&first);
    let mut pins = std::collections::HashMap::new();
    unsafe {
        for index in 0..sn_commit_pin_count(&first) {
            let mut id = 0;
            let pin = sn_commit_pin(&first, index, &mut id);
            assert!(!pin.is_null());
            pins.insert(id, pin);
        }
    }
    for id in [fixed, sticky, page] {
        assert!(pins.contains_key(&id), "{id}");
    }
    assert!(!core.set_scroll(HTML, 0.0, 400.0));
    assert!(!core.set_scroll(scroller, 0.0, 150.0));
    core.update();
    let second = commit(&mut core, &mut frames, Some(&mut committed), true, false);
    let after = placed(&second);
    for (&id, &pin) in &pins {
        let mut shift = [0.0f32; 2];
        unsafe {
            let scrollers = sn_pin_scrollers(pin);
            let offsets: Vec<f32> = std::slice::from_raw_parts(scrollers.ptr, scrollers.len)
                .iter()
                .flat_map(|&scroller| {
                    let (x, y) = core.scroll_offset(scroller);
                    [x, y]
                })
                .collect();
            sn_pin_shift(pin, offsets.as_ptr(), shift.as_mut_ptr());
            sn_pin_release(pin);
        }
        assert_ne!(shift, [0.0, 0.0], "{id}");
        let [x, y] = before[&id];
        assert_eq!(Some(&[x + shift[0], y + shift[1]]), after.get(&id), "{id}");
    }
    unsafe {
        for index in 0..sn_commit_pin_count(&second) {
            let mut id = 0;
            sn_pin_release(sn_commit_pin(&second, index, &mut id));
        }
    }
}
