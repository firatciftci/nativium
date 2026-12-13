use nativium_core::layout::Paint;
use nativium_core::style::{Env, Profile};
use nativium_core::text::Ahem;
use nativium_core::tree::{BODY, Pseudo};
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
