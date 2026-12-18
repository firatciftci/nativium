use nativium_core::layout::Frame;
use nativium_core::style::Env;
use nativium_core::text::Ahem;
use nativium_core::tree::{BODY, HTML};
use nativium_core::{Core, Surface, op};

struct Ops {
    words: Vec<u32>,
    strings: Vec<String>,
    next: u32,
}

impl Ops {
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
            self.attr(id, name, value);
        }
        self.words.extend([op::INSERT, parent, id, op::NONE]);
        id
    }

    fn attr(&mut self, id: u32, name: &str, value: &str) {
        let (name, value) = (self.string(name), self.string(value));
        self.words.extend([op::SET_ATTR, id, name, value]);
    }

    fn remove_attr(&mut self, id: u32, name: &str) {
        let name = self.string(name);
        self.words.extend([op::REMOVE_ATTR, id, name]);
    }

    fn text(&mut self, parent: u32, value: &str) {
        let id = self.next;
        self.next += 1;
        let text = self.string(value);
        self.words
            .extend([op::CREATE_TEXT, id, text, op::INSERT, parent, id, op::NONE]);
    }

    fn sheet(&mut self, css: &str) {
        let css = self.string(css);
        self.words.extend([op::ADD_SHEET, 1, css]);
    }

    fn flush(&mut self, core: &mut Core) {
        core.apply(&self.words, &self.strings).expect("ops apply");
        self.words.clear();
        self.strings.clear();
    }
}

fn core() -> Core {
    let mut core = Core::new(Box::new(Ahem));
    core.set_env(Env {
        width: 400.0,
        height: 800.0,
        safe_area: [40.0, 0.0, 30.0, 0.0],
        ..Env::default()
    });
    core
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
fn a_surface_leaves_the_main_flow_and_lays_out_at_its_own_width() {
    let mut core = core();
    let mut ops = Ops::new();
    ops.sheet(
        "body { margin: 0 } .main { height: 100px } .card { width: 250px; max-width: 100px; height: 60px } \
         .sheet { height: 120px }",
    );
    let main = ops.element(BODY, "div", &[("class", "main")]);
    let card = ops.element(
        BODY,
        "div",
        &[("class", "card"), ("data-nativium-surface", "fit")],
    );
    let after = ops.element(BODY, "div", &[("class", "main")]);
    let sheet = ops.element(
        BODY,
        "div",
        &[("class", "sheet"), ("data-nativium-surface", "")],
    );
    ops.flush(&mut core);
    assert_eq!(core.frame(main), frame(0.0, 0.0, 400.0, 100.0));
    assert_eq!(core.frame(after), frame(0.0, 100.0, 400.0, 100.0));
    assert_eq!(core.absolute_frame(card), frame(0.0, 0.0, 250.0, 60.0));
    assert_eq!(core.absolute_frame(sheet), frame(0.0, 0.0, 400.0, 120.0));
    assert_eq!(core.surface_roots(), vec![card, sheet]);

    core.set_surface(
        sheet,
        Some(Surface {
            width: 300.0,
            insets: [0.0; 4],
        }),
    );
    assert_eq!(core.absolute_frame(sheet), frame(0.0, 0.0, 300.0, 120.0));
    assert_eq!(core.frame(after), frame(0.0, 100.0, 400.0, 100.0));
}

#[test]
fn fit_surfaces_shrink_to_their_content() {
    let mut core = core();
    let mut ops = Ops::new();
    ops.sheet("body { margin: 0; font: 10px/10px Ahem } .tip { padding: 4px }");
    let tip = ops.element(
        BODY,
        "div",
        &[("class", "tip"), ("data-nativium-surface", "fit")],
    );
    ops.text(tip, "hello");
    let fill = ops.element(
        BODY,
        "div",
        &[("class", "tip"), ("data-nativium-surface", "fill")],
    );
    ops.text(fill, "hello");
    ops.flush(&mut core);
    assert_eq!(core.absolute_frame(tip), frame(0.0, 0.0, 58.0, 18.0));
    assert_eq!(core.absolute_frame(fill), frame(0.0, 0.0, 400.0, 18.0));
}

#[test]
fn surface_content_ignores_its_own_placement() {
    let mut core = core();
    let mut ops = Ops::new();
    ops.sheet(
        "body { margin: 0 } .dialog { position: fixed; top: 50%; left: 50%; translate: -50% -50%; \
         margin: 20px; width: 200px; height: 100px } .close { position: absolute; top: 4px; right: 4px; \
         width: 10px; height: 10px }",
    );
    let dialog = ops.element(
        BODY,
        "div",
        &[("class", "dialog"), ("data-nativium-surface", "fit")],
    );
    let close = ops.element(dialog, "span", &[("class", "close")]);
    ops.flush(&mut core);
    assert_eq!(core.absolute_frame(dialog), frame(0.0, 0.0, 200.0, 100.0));
    assert_eq!(core.absolute_frame(close), frame(186.0, 4.0, 10.0, 10.0));
}

#[test]
fn hit_testing_stays_within_each_surface() {
    let mut core = core();
    let mut ops = Ops::new();
    ops.sheet("body { margin: 0 } div { height: 100px } button { display: block; width: 50px; height: 50px }");
    let main = ops.element(BODY, "div", &[]);
    let sheet = ops.element(BODY, "div", &[("data-nativium-surface", "")]);
    let button = ops.element(sheet, "button", &[]);
    ops.flush(&mut core);
    assert_eq!(core.hit_test(10.0, 10.0), Some(main));
    assert_eq!(core.hit_test(10.0, 150.0), Some(HTML));
    assert_eq!(core.hit_test_surface(sheet, 10.0, 10.0), Some(button));
    assert_eq!(core.hit_test_surface(sheet, 100.0, 10.0), Some(sheet));
    assert_eq!(core.hit_test_surface(sheet, 10.0, 150.0), None);
    assert_eq!(core.hit_test_surface(main, 10.0, 10.0), None);

    ops.attr(main, "inert", "");
    ops.flush(&mut core);
    assert_eq!(core.hit_test(10.0, 10.0), Some(BODY));
}

#[test]
fn a_surface_rejoins_the_main_flow_when_it_stops_being_one() {
    let mut core = core();
    let mut ops = Ops::new();
    ops.sheet("body { margin: 0 } div { height: 100px }");
    let first = ops.element(BODY, "div", &[("data-nativium-surface", "")]);
    let second = ops.element(BODY, "div", &[]);
    ops.flush(&mut core);
    assert_eq!(core.frame(second), frame(0.0, 0.0, 400.0, 100.0));
    ops.remove_attr(first, "data-nativium-surface");
    ops.flush(&mut core);
    assert!(core.surface_roots().is_empty());
    assert_eq!(core.absolute_frame(first), frame(0.0, 0.0, 400.0, 100.0));
    assert_eq!(core.frame(second), frame(0.0, 100.0, 400.0, 100.0));
    ops.attr(first, "data-nativium-surface", "");
    ops.flush(&mut core);
    assert_eq!(core.frame(second), frame(0.0, 0.0, 400.0, 100.0));
    assert_eq!(core.absolute_frame(first), frame(0.0, 0.0, 400.0, 100.0));
}

#[test]
fn surface_changes_leave_the_main_layout_alone() {
    let mut core = core();
    let mut ops = Ops::new();
    ops.sheet("body { margin: 0 }");
    let main = ops.element(BODY, "p", &[]);
    ops.text(main, "main");
    let sheet = ops.element(BODY, "div", &[("data-nativium-surface", "")]);
    let label = ops.element(sheet, "p", &[]);
    ops.text(label, "sheet");
    ops.flush(&mut core);
    let before: Vec<_> = core
        .render_nodes()
        .iter()
        .filter(|node| node.node == main || node.node == HTML)
        .cloned()
        .collect();
    core.take_changes();
    ops.attr(label, "style", "height: 300px");
    ops.flush(&mut core);
    let changes = core.take_changes();
    assert!(changes.layout);
    let after: Vec<_> = core
        .render_nodes()
        .iter()
        .filter(|node| node.node == main || node.node == HTML)
        .cloned()
        .collect();
    assert_eq!(before, after);
    assert_eq!(core.absolute_frame(sheet), frame(0.0, 0.0, 400.0, 332.0));
}

#[test]
fn safe_area_insets_come_from_the_surface() {
    let mut core = core();
    let mut ops = Ops::new();
    ops.sheet(".pad { padding-bottom: env(safe-area-inset-bottom) } body { margin: 0 }");
    ops.element(
        BODY,
        "meta",
        &[("name", "viewport"), ("content", "viewport-fit=cover")],
    );
    let main = ops.element(BODY, "div", &[("class", "pad")]);
    let sheet = ops.element(
        BODY,
        "div",
        &[("class", "pad"), ("data-nativium-surface", "")],
    );
    ops.flush(&mut core);
    assert_eq!(
        core.css_value(main, "padding-bottom").as_deref(),
        Some("30px")
    );
    assert_eq!(
        core.css_value(sheet, "padding-bottom").as_deref(),
        Some("0px")
    );
    core.set_surface(
        sheet,
        Some(Surface {
            width: 400.0,
            insets: [0.0, 0.0, 34.0, 0.0],
        }),
    );
    assert_eq!(
        core.css_value(sheet, "padding-bottom").as_deref(),
        Some("34px")
    );
    assert_eq!(core.absolute_frame(sheet), frame(0.0, 0.0, 400.0, 34.0));
}

#[test]
fn destroying_a_surface_forgets_it() {
    let mut core = core();
    let mut ops = Ops::new();
    let sheet = ops.element(BODY, "div", &[("data-nativium-surface", "")]);
    ops.flush(&mut core);
    assert_eq!(core.surface_roots(), vec![sheet]);
    core.apply(&[op::DESTROY, sheet], &[]).expect("destroy");
    assert!(core.surface_roots().is_empty());
    assert_eq!(core.absolute_frame(sheet), None);
    assert!(core.hit_test_surface(sheet, 1.0, 1.0).is_none());
}
