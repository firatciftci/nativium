use nativium_core::layout::Paint;
use nativium_core::style::{Env, Profile};
use nativium_core::text::Ahem;
use nativium_core::tree::{BODY, Pseudo, State};
use nativium_core::values::Rgba;
use nativium_core::vector::Command;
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

    fn child(&mut self, parent: u32, tag: &str, attrs: &[(&str, &str)]) -> u32 {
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

    fn element(&mut self, tag: &str, attrs: &[(&str, &str)]) -> u32 {
        self.child(BODY, tag, attrs)
    }

    fn text(&mut self, parent: u32, text: &str) -> u32 {
        let id = self.next;
        self.next += 1;
        let text = self.string(text);
        self.words.extend([op::CREATE_TEXT, id, text]);
        self.words.extend([op::INSERT, parent, id, op::NONE]);
        id
    }

    fn label(&mut self, id: u32, label: &str) {
        let label = self.string(label);
        self.words.extend([op::SET_LABEL, id, label]);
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

fn width(core: &mut Core, id: u32) -> f32 {
    core.absolute_frame(id).expect("frame").width
}

fn bounds(core: &mut Core, id: u32) -> [f32; 4] {
    let list = core.drawing(id).expect("drawing");
    let mut fills = list.commands.iter().filter_map(|command| match command {
        Command::Fill { shape, .. } => Some(shape),
        _ => None,
    });
    let shape = fills.next().expect("one fill");
    assert!(fills.next().is_none());
    let points = &list.points[shape.points.0..shape.points.1];
    let [a, b, c, d, e, f] = shape.transform;
    let mut out = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
    for point in points.chunks(2) {
        let (x, y) = (
            a * point[0] + c * point[1] + e,
            b * point[0] + d * point[1] + f,
        );
        out = [out[0].min(x), out[1].min(y), out[2].max(x), out[3].max(y)];
    }
    out
}

#[test]
fn number_inputs_size_from_min_max_and_step_digits() {
    let mut b = Builder::new();
    let small = b.element("input", &[("type", "number"), ("min", "0"), ("max", "10")]);
    let fractional = b.element(
        "input",
        &[
            ("type", "number"),
            ("min", "-5"),
            ("max", "100"),
            ("step", "0.25"),
        ],
    );
    let any = b.element(
        "input",
        &[
            ("type", "number"),
            ("min", "0"),
            ("max", "10"),
            ("step", "any"),
        ],
    );
    let text = b.element("input", &[]);
    let mut core = b.core();
    assert_eq!(width(&mut core, small), 35.0);
    assert_eq!(width(&mut core, fractional), 88.0);
    let text_width = width(&mut core, text);
    assert_eq!(width(&mut core, any), text_width);
}

#[test]
fn textarea_value_defaults_to_its_child_text() {
    let mut b = Builder::new();
    let area = b.element("textarea", &[]);
    b.text(area, "multi\nline");
    let mut core = b.core();
    assert_eq!(
        core.attribute(area, "value").as_deref(),
        Some("multi\nline")
    );
    core.apply(
        &[op::SET_ATTR, area, 0, 1],
        &["value".to_owned(), "typed".to_owned()],
    )
    .expect("ops apply");
    assert_eq!(core.attribute(area, "value").as_deref(), Some("typed"));
}

fn chooser_text(core: &mut Core, id: u32) -> Option<String> {
    core.frame(id);
    let value = core.tree().pseudo(id, Pseudo::Before)?;
    core.tree()
        .children(value)
        .flat_map(|child| core.fragments(child).to_vec())
        .find_map(|fragment| fragment.text().map(str::to_owned))
}

#[test]
fn temporal_inputs_show_chooser_text_sized_per_profile() {
    let mut b = Builder::new();
    let date = b.element("input", &[("type", "date"), ("value", "2026-12-10")]);
    b.label(
        date,
        "12/10/2026\u{1e}0\u{1f}1\u{1f}2\u{1f}3\u{1f}4\u{1f}5\u{1f}6\u{1f}7\u{1f}8\u{1f}9\u{1e}Sep 19, 2025\u{1e}May 19, 2025",
    );
    let local = b.element("input", &[("type", "datetime-local")]);
    let mut core = b.core();
    assert!((width(&mut core, date) - 139.333).abs() < 0.01);
    assert!((width(&mut core, local) - 206.0).abs() < 0.01);
    assert_eq!(chooser_text(&mut core, date).as_deref(), Some("12/10/2026"));
    assert!(core.tree().pseudo(date, Pseudo::After).is_none());
    core.set_env(Env {
        profile: Profile::Ios,
        ..core.env()
    });
    assert_eq!(width(&mut core, date), 144.0);
    assert_eq!(core.absolute_frame(date).expect("frame").height, 22.0);
    assert_eq!(chooser_text(&mut core, date).as_deref(), Some("12/10/2026"));
}

#[test]
fn disclosure_markers_draw_chromium_triangles() {
    let mut b = Builder::new();
    let details = b.element("details", &[]);
    let summary = b.child(details, "summary", &[]);
    b.text(summary, "More");
    let mut core = b.core();
    core.frame(summary);
    let marker = core.tree().pseudo(summary, Pseudo::Marker).expect("marker");
    let [left, top, right, bottom] = bounds(&mut core, marker);
    let side = (16.0f32 * 0.66 * 64.0).floor() / 64.0;
    assert!(left.abs() < 0.01 && (right - 0.86 * side).abs() < 0.01);
    assert!((bottom - top - side).abs() < 0.01 && (bottom - 13.0).abs() < 0.01);
    let hidden = core.tree().children(marker).all(|child| {
        core.fragments(child)
            .iter()
            .all(|fragment| match fragment.paint {
                Paint::Text { opacity, .. } => opacity == 0.0,
                _ => true,
            })
    });
    assert!(hidden);
    let label = core
        .tree()
        .children(summary)
        .flat_map(|child| core.fragments(child).to_vec())
        .find_map(|fragment| match fragment.paint {
            Paint::Text { text, opacity, .. } => Some((text.to_string(), opacity)),
            _ => None,
        });
    assert_eq!(label, Some(("More".to_owned(), 1.0)));
    core.apply(
        &[op::SET_ATTR, details, 0, 1],
        &["open".to_owned(), String::new()],
    )
    .expect("ops apply");
    core.frame(summary);
    let [left, top, right, bottom] = bounds(&mut core, marker);
    assert!(left.abs() < 0.01 && (right - side).abs() < 0.01);
    assert!((bottom - top - 0.86 * side).abs() < 0.01);
}

#[test]
fn temporal_inputs_without_appearance_drop_the_chooser_look() {
    let words_and_strings = |style: &str| {
        let strings = vec![
            "input".to_owned(),
            "type".to_owned(),
            "date".to_owned(),
            "style".to_owned(),
            style.to_owned(),
        ];
        let words = vec![
            op::CREATE_ELEMENT,
            2,
            0,
            op::SET_ATTR,
            2,
            1,
            2,
            op::SET_ATTR,
            2,
            3,
            4,
            op::INSERT,
            BODY,
            2,
            op::NONE,
        ];
        (words, strings)
    };
    let computed = |profile: Profile, style: &str, names: &[&str]| {
        let mut core = Core::new(Box::new(Ahem));
        core.set_env(Env {
            profile,
            ..Env::default()
        });
        let (words, strings) = words_and_strings(style);
        core.apply(&words, &strings).expect("ops apply");
        names
            .iter()
            .map(|name| core.css_value(2, name).unwrap_or_default())
            .collect::<Vec<_>>()
    };
    let ios = ["padding-top", "padding-left", "min-height", "color"];
    assert_eq!(
        computed(Profile::Ios, "appearance: none", &ios),
        ["2.2px", "5.5px", "0px", "rgb(0, 136, 255)"]
    );
    assert_eq!(
        computed(
            Profile::Ios,
            "appearance: none; padding: 1px; color: red",
            &ios
        ),
        ["1px", "1px", "0px", "rgb(255, 0, 0)"]
    );
    assert_eq!(
        computed(Profile::Ios, "", &ios),
        ["0px", "5px", "20px", "rgb(0, 0, 0)"]
    );
    assert_eq!(
        computed(Profile::Android, "appearance: none", &["overflow-x"]),
        ["clip"]
    );
    assert_eq!(computed(Profile::Android, "", &["overflow-x"]), ["visible"]);
}

type Attrs = &'static [(&'static str, &'static str)];
type Painted = (bool, Attrs, [f32; 2], [u8; 4], f32);

fn apple_control(tag: &str, attrs: &[(&str, &str)]) -> (Core, u32) {
    let mut b = Builder::new();
    let id = b.element(tag, attrs);
    if tag == "button" {
        b.text(id, "Edit");
    }
    let mut core = b.core();
    core.set_env(Env {
        profile: Profile::Ios,
        ..core.env()
    });
    (core, id)
}

#[test]
fn ios_buttons_take_the_styles_safari_computes() {
    let names = [
        "height",
        "min-height",
        "padding-top",
        "padding-left",
        "background-color",
        "color",
    ];
    let gray = "rgb(233, 233, 234)";
    let blue = "rgb(0, 136, 255)";
    let label = "rgb(0, 0, 0)";
    let cases: [(&str, Attrs, [&str; 6]); 17] = [
        ("button", &[], ["20px", "20px", "0px", "11px", gray, label]),
        (
            "button",
            &[("disabled", "")],
            [
                "20px",
                "20px",
                "0px",
                "11px",
                "rgb(238, 238, 239)",
                "rgba(60, 60, 67, 0.298)",
            ],
        ),
        (
            "button",
            &[("type", "submit")],
            ["20px", "20px", "0px", "11px", blue, "rgb(255, 255, 255)"],
        ),
        (
            "input",
            &[("type", "reset")],
            ["20px", "20px", "0px", "11px", gray, label],
        ),
        (
            "button",
            &[("style", "background: rgb(0, 128, 0)")],
            ["13px", "0px", "0px", "6px", "rgb(0, 128, 0)", blue],
        ),
        (
            "button",
            &[("style", "border-radius: 4px")],
            ["13px", "0px", "0px", "6px", gray, blue],
        ),
        (
            "button",
            &[("style", "appearance: none")],
            ["13px", "0px", "0px", "6px", gray, blue],
        ),
        (
            "button",
            &[(
                "style",
                "border: 0; color: -apple-system-label; padding: 0 1em",
            )],
            ["11px", "0px", "0px", "11px", gray, label],
        ),
        (
            "button",
            &[("style", "color: rgb(255, 0, 0)")],
            ["20px", "20px", "0px", "11px", gray, "rgb(255, 0, 0)"],
        ),
        (
            "button",
            &[("style", "padding: 4px 20px")],
            ["21px", "20px", "4px", "20px", gray, label],
        ),
        (
            "button",
            &[("style", "font-size: 17px")],
            ["30.9062px", "30.9091px", "0px", "17px", gray, label],
        ),
        (
            "button",
            &[("style", "height: 60px")],
            ["60px", "20px", "0px", "11px", gray, label],
        ),
        (
            "button",
            &[("style", "height: 10px; width: 120px")],
            ["10px", "0px", "0px", "11px", gray, label],
        ),
        (
            "button",
            &[("style", "min-height: 44px")],
            ["44px", "44px", "0px", "11px", gray, label],
        ),
        (
            "button",
            &[("style", "min-height: 5px")],
            ["20px", "20px", "0px", "11px", gray, label],
        ),
        (
            "button",
            &[("style", "box-shadow: 0 0 0 2px red")],
            ["20px", "20px", "0px", "11px", gray, label],
        ),
        (
            "button",
            &[("style", "accent-color: red"), ("type", "submit")],
            ["20px", "20px", "0px", "11px", blue, "rgb(255, 255, 255)"],
        ),
    ];
    for (tag, attrs, expected) in cases {
        let (mut core, id) = apple_control(tag, attrs);
        core.frame(id);
        let actual = names.map(|name| core.css_value(id, name).unwrap_or_default());
        assert_eq!(actual, expected, "{tag} {attrs:?}");
    }
}

#[test]
fn ios_controls_with_safaris_look_take_no_box_shadow() {
    let cases: [(&str, Attrs, &str); 3] = [
        ("button", &[("style", "box-shadow: 0 0 0 2px red")], "none"),
        (
            "input",
            &[
                ("type", "checkbox"),
                ("switch", ""),
                ("style", "box-shadow: 0 0 0 2px red"),
            ],
            "none",
        ),
        (
            "button",
            &[("style", "border: 0; box-shadow: 0 0 0 2px red")],
            "rgb(255, 0, 0) 0px 0px 0px 2px",
        ),
    ];
    for (tag, attrs, expected) in cases {
        let (mut core, id) = apple_control(tag, attrs);
        core.frame(id);
        assert_eq!(
            core.css_value(id, "box-shadow").as_deref(),
            Some(expected),
            "{tag} {attrs:?}"
        );
    }
}

#[test]
fn an_ios_switch_shows_none_of_its_own_background() {
    let attrs: [(&str, &str); 4] = [
        ("type", "checkbox"),
        ("switch", ""),
        ("disabled", ""),
        ("style", "background: red; border: 2px solid red"),
    ];
    let (mut core, id) = apple_control("input", &attrs);
    core.frame(id);
    let style = core.style(id).expect("style").clone();
    let look = core.theme(id, &style, [70.0, 31.0]).expect("look");
    assert_eq!((look.fill, look.border), (Rgba::TRANSPARENT, None));
}

#[test]
fn ios_focus_rings_are_safaris_blue() {
    let (mut core, id) = apple_control("button", &[]);
    core.apply(&[op::SET_STATE, id, State::FOCUS_VISIBLE], &[])
        .expect("set state");
    core.frame(id);
    assert_eq!(
        core.css_value(id, "outline").as_deref(),
        Some("3px auto rgb(0, 136, 255)")
    );
}

#[test]
fn ios_buttons_are_painted_as_safari_paints_them() {
    let gray = [233, 233, 234, 255];
    let cases: [Painted; 12] = [
        (false, &[], [44.0, 20.0], gray, 10.0),
        (false, &[], [24.0, 20.0], gray, 3.5),
        (false, &[], [120.0, 60.0], gray, 10.5),
        (
            true,
            &[("style", "color-scheme: dark")],
            [44.0, 20.0],
            [38, 38, 41, 255],
            10.0,
        ),
        (
            false,
            &[("disabled", "")],
            [44.0, 20.0],
            [233, 233, 234, 102],
            10.0,
        ),
        (
            false,
            &[("type", "submit")],
            [44.0, 20.0],
            [0, 136, 255, 255],
            10.0,
        ),
        (
            true,
            &[
                ("type", "submit"),
                ("disabled", ""),
                ("style", "color-scheme: dark"),
            ],
            [44.0, 20.0],
            [0, 145, 255, 102],
            10.0,
        ),
        (
            false,
            &[
                ("type", "submit"),
                ("style", "accent-color: rgb(255, 0, 0)"),
            ],
            [44.0, 20.0],
            [255, 0, 0, 255],
            10.0,
        ),
        (
            false,
            &[("style", "accent-color: rgb(255, 0, 0)")],
            [44.0, 20.0],
            gray,
            10.0,
        ),
        (
            false,
            &[
                ("type", "submit"),
                ("style", "accent-color: rgb(255, 230, 0)"),
            ],
            [44.0, 20.0],
            [210, 189, 0, 255],
            10.0,
        ),
        (
            true,
            &[
                ("type", "submit"),
                (
                    "style",
                    "color-scheme: dark; accent-color: rgb(255, 230, 0)",
                ),
            ],
            [44.0, 20.0],
            [255, 230, 0, 255],
            10.0,
        ),
        (
            true,
            &[
                ("type", "submit"),
                ("style", "color-scheme: dark; accent-color: black"),
            ],
            [44.0, 20.0],
            [204, 183, 180, 255],
            10.0,
        ),
    ];
    for (dark, attrs, size, fill, radius) in cases {
        let (mut core, id) = apple_control("button", attrs);
        core.frame(id);
        let style = core.style(id).expect("style").clone();
        let look = core.theme(id, &style, size).expect("look");
        let bytes = |color: Rgba| {
            [color.r, color.g, color.b, color.a].map(|part| (part * 255.0).round() as u8)
        };
        assert_eq!(bytes(look.fill), fill, "{attrs:?}");
        assert!((look.radius - radius).abs() < 0.01, "{attrs:?}: {look:?}");
        let ground = if dark { 0 } else { 255 };
        assert_eq!(look.border.map(bytes), Some([ground, ground, ground, 255]));
    }
    let (mut core, id) = apple_control("button", &[("style", "border: 0")]);
    core.frame(id);
    let style = core.style(id).expect("style").clone();
    assert!(core.theme(id, &style, [44.0, 20.0]).is_none());
}

#[test]
fn ios_submit_text_stands_out_from_its_tint() {
    let cases: [(Attrs, &str); 6] = [
        (&[("type", "submit")], "rgb(255, 255, 255)"),
        (
            &[
                ("type", "submit"),
                ("style", "accent-color: rgb(255, 230, 0)"),
            ],
            "rgb(255, 255, 255)",
        ),
        (
            &[("type", "submit"), ("disabled", "")],
            "rgba(255, 255, 255, 0.6)",
        ),
        (
            &[
                ("type", "submit"),
                (
                    "style",
                    "color-scheme: dark; accent-color: rgb(255, 230, 0)",
                ),
            ],
            "rgb(0, 0, 0)",
        ),
        (
            &[
                ("type", "submit"),
                ("disabled", ""),
                (
                    "style",
                    "color-scheme: dark; accent-color: rgb(255, 230, 0)",
                ),
            ],
            "rgba(0, 0, 0, 0.3)",
        ),
        (
            &[("type", "submit"), ("style", "color: rgb(255, 0, 0)")],
            "rgb(255, 0, 0)",
        ),
    ];
    for (attrs, expected) in cases {
        let (mut core, id) = apple_control("button", attrs);
        core.frame(id);
        assert_eq!(
            core.css_value(id, "-webkit-text-fill-color").as_deref(),
            Some(expected),
            "{attrs:?}"
        );
    }
}

#[test]
fn ios_switches_keep_safaris_size_until_both_sides_are_set() {
    let cases = [
        ("", [70.84, 31.0]),
        ("width: 40px", [70.84, 31.0]),
        ("height: 20px", [70.84, 31.0]),
        ("width: 100px; height: 50px", [100.0, 50.0]),
        ("border: 2px solid red; background: blue", [70.84, 31.0]),
        ("font-size: 32px", [70.84, 31.0]),
        ("zoom: 2", [141.7, 62.0]),
        ("writing-mode: vertical-rl", [31.0, 70.84]),
        ("appearance: none", [0.0, 0.0]),
    ];
    for (style, expected) in cases {
        let (mut core, id) = apple_control(
            "input",
            &[("type", "checkbox"), ("switch", ""), ("style", style)],
        );
        let frame = core.absolute_frame(id).expect("frame");
        assert!(
            (frame.width - expected[0]).abs() < 0.03 && (frame.height - expected[1]).abs() < 0.03,
            "{style}: {frame:?}"
        );
    }
    let (mut core, id) = apple_control("input", &[("type", "checkbox"), ("switch", "")]);
    core.set_env(Env {
        profile: Profile::Android,
        ..core.env()
    });
    assert_eq!(width(&mut core, id), 13.0);
}

#[test]
fn vertical_symbol_markers_take_their_size_along_the_inline_axis() {
    let mut b = Builder::new();
    let list = b.element(
        "ul",
        &[(
            "style",
            "writing-mode: vertical-rl; list-style-position: inside; font: 16px/20px Ahem",
        )],
    );
    let item = b.child(list, "li", &[]);
    b.text(item, "x");
    let mut core = b.core();
    core.frame(item);
    let marker = core.tree().pseudo(item, Pseudo::Marker).expect("marker");
    let frame = core.absolute_frame(marker).expect("frame");
    assert!(frame.height < 10.0 && frame.width > 10.0, "{frame:?}");
}
