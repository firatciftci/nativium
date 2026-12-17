use nativium_core::layout::Frame;
use nativium_core::style::{Env, Profile};
use nativium_core::text::Ahem;
use nativium_core::tree::{BODY, State};
use nativium_core::{Core, op};

struct Page {
    words: Vec<u32>,
    strings: Vec<String>,
    next: u32,
}

impl Page {
    fn new(css: &str) -> Self {
        let mut page = Self {
            words: Vec::new(),
            strings: Vec::new(),
            next: 2,
        };
        let css = page.string(css);
        page.words.extend([op::ADD_SHEET, 1, css]);
        page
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

    fn text(&mut self, parent: u32, text: &str) {
        let id = self.next;
        self.next += 1;
        let text = self.string(text);
        self.words
            .extend([op::CREATE_TEXT, id, text, op::INSERT, parent, id, op::NONE]);
    }

    fn state(&mut self, id: u32, state: u32) {
        self.words.extend([op::SET_STATE, id, state]);
    }

    fn core(&self, profile: Profile) -> Core {
        let mut core = Core::new(Box::new(Ahem));
        core.set_env(Env {
            width: 400.0,
            height: 800.0,
            profile,
            ..Env::default()
        });
        core.apply(&self.words, &self.strings).expect("ops apply");
        core
    }
}

const CSS: &str = "body { margin: 0; font: 10px/10px Ahem } div { width: 40px; height: 20px }";

fn frame(x: f32, y: f32, width: f32, height: f32) -> Frame {
    Frame {
        x,
        y,
        width,
        height,
    }
}

#[test]
fn safari_highlights_the_nearest_node_that_responds_to_clicks() {
    let mut page = Page::new(CSS);
    let link = page.element(BODY, "a", &[("href", "#a")]);
    page.text(link, "XX");
    let listened = page.element(BODY, "div", &[("style", "border-radius: 4px")]);
    let inner = page.element(listened, "span", &[]);
    page.text(inner, "X");
    page.state(listened, State::CLICK_LISTENER);
    let plain = page.element(BODY, "div", &[]);
    let input = page.element(BODY, "input", &[]);
    let focused = page.element(BODY, "input", &[]);
    page.state(focused, State::FOCUS);
    let mut core = page.core(Profile::Ios);

    let highlight = core.tap_highlight(link).expect("link highlight");
    assert_eq!(highlight.rects, vec![frame(-2.0, -2.0, 24.0, 14.0)]);
    assert_eq!(highlight.radii, [2.0; 8]);
    assert_eq!(highlight.stroke, 1.0);
    assert_eq!(
        [
            highlight.color.r,
            highlight.color.g,
            highlight.color.b,
            highlight.color.a
        ],
        [0.0, 0.0, 0.0, 0.4]
    );
    assert_eq!(
        core.css_value(link, "-webkit-tap-highlight-color")
            .as_deref(),
        Some("rgba(0, 0, 0, 0.4)")
    );

    let highlight = core.tap_highlight(inner).expect("listened ancestor");
    assert_eq!(highlight.rects, vec![frame(-2.0, 8.0, 44.0, 24.0)]);
    assert_eq!(highlight.radii, [6.0; 8]);

    assert_eq!(core.tap_highlight(plain), None);
    assert!(core.tap_highlight(input).is_some());
    assert_eq!(core.tap_highlight(focused), None);
}

#[test]
fn safari_skips_large_nodes_without_built_in_click_handling() {
    let mut page = Page::new(&format!("{CSS} .big {{ width: 200px; height: 300px }}"));
    let big = page.element(BODY, "div", &[("class", "big")]);
    page.state(big, State::CLICK_LISTENER);
    let link = page.element(
        BODY,
        "a",
        &[
            ("href", "#a"),
            ("class", "big"),
            ("style", "display: block"),
        ],
    );
    let mut core = page.core(Profile::Ios);
    assert_eq!(core.tap_highlight(big), None);
    assert!(core.tap_highlight(link).is_some());
}

#[test]
fn chromium_needs_a_hand_cursor_and_keeps_the_outermost() {
    let mut page = Page::new(&format!("{CSS} .hand {{ cursor: pointer }}"));
    let outer = page.element(BODY, "div", &[("class", "hand")]);
    let inner = page.element(outer, "span", &[("class", "hand")]);
    page.text(inner, "X");
    let listened = page.element(BODY, "div", &[]);
    page.state(listened, State::CLICK_LISTENER);
    let mut core = page.core(Profile::Android);
    let highlight = core.tap_highlight(inner).expect("hand cursor");
    assert_eq!(
        highlight.rects,
        vec![frame(0.0, 0.0, 40.0, 20.0), frame(0.0, 0.0, 10.0, 10.0)]
    );
    assert_eq!(highlight.radii, [0.0; 8]);
    assert_eq!(highlight.stroke, 0.0);
    assert_eq!(core.tap_highlight(listened), None);
    assert_eq!(
        core.css_value(outer, "-webkit-tap-highlight-color")
            .as_deref(),
        Some("rgba(51, 181, 229, 0.4)")
    );
}
