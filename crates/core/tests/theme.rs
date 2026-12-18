use nativium_core::ffi::{sn_commit_changes, sn_core_commit};
use std::ffi::c_void;

use nativium_core::ffi::{
    SnColor, SnCore, SnEnv, SnFont, SnMeasured, SnNode, SnStr, sn_core_apply, sn_core_free,
    sn_core_new, sn_core_press, sn_core_set_env,
};
use nativium_core::op;
use nativium_core::tree::BODY;

extern "C" fn measure(_: *mut c_void, text: SnStr, font: *const SnFont) -> SnMeasured {
    let font = unsafe { &*font };
    let text = unsafe { std::slice::from_raw_parts(text.ptr, text.len) };
    let chars = std::str::from_utf8(text).expect("utf-8").chars().count() as f32;
    SnMeasured {
        width: chars * font.size,
        ascent: font.size * 0.8,
        descent: font.size * 0.2,
        line_height: font.size,
        x_height: font.size * 0.8,
        avg_char_width: font.size,
        max_char_width: font.size * 0.8,
        vertical: 0.0,
        float_ascent: 0.0,
        underline_position: 0.0,
        underline_thickness: 0.0,
        cap_height: 0.0,
        used: [0.0, 0.0],
        typo: [0.0; 2],
    }
}

struct Page {
    words: Vec<u32>,
    strings: Vec<String>,
    next: u32,
}

impl Page {
    fn new(sheet: &str) -> Self {
        let mut page = Self {
            words: Vec::new(),
            strings: Vec::new(),
            next: 2,
        };
        if !sheet.is_empty() {
            let sheet = page.string(sheet);
            page.words.extend([op::ADD_SHEET, 1, sheet]);
        }
        page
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

    fn render(&self, dark: bool) -> Rendered {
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
            sn_core_set_env(
                core,
                SnEnv {
                    width: 400.0,
                    height: 800.0,
                    font_scale: 1.0,
                    dark,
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
                    scale: 3.0,
                },
            );
            assert!(sn_core_apply(
                core,
                self.words.as_ptr(),
                self.words.len(),
                strings.as_ptr(),
                strings.len(),
            ));
            let mut rendered = Rendered {
                core,
                nodes: Vec::new(),
            };
            rendered.refresh();
            rendered
        }
    }
}

struct Rendered {
    core: *mut SnCore,
    nodes: Vec<SnNode>,
}

impl Rendered {
    fn refresh(&mut self) {
        unsafe {
            let changes = sn_commit_changes(sn_core_commit(self.core, true, false));
            for node in std::slice::from_raw_parts(changes.nodes, changes.count) {
                match self.nodes.iter_mut().find(|known| known.id == node.id) {
                    Some(known) => *known = *node,
                    None => self.nodes.push(*node),
                }
            }
        }
    }

    fn node(&self, id: u32) -> SnNode {
        *self
            .nodes
            .iter()
            .find(|node| node.id == id)
            .expect("node rendered")
    }

    fn part(&self, parent: u32) -> SnNode {
        *self
            .nodes
            .iter()
            .find(|node| {
                node.parent == parent
                    && unsafe { std::slice::from_raw_parts(node.tag.ptr, node.tag.len) }
                        == b"::before"
            })
            .expect("part rendered")
    }

    fn press(&mut self, id: u32) {
        unsafe { sn_core_press(self.core, id) };
        self.refresh();
    }
}

impl Drop for Rendered {
    fn drop(&mut self) {
        unsafe { sn_core_free(self.core) };
    }
}

fn rgba(color: SnColor) -> [u8; 4] {
    [color.r, color.g, color.b, color.a].map(|channel| (channel * 255.0).round() as u8)
}

fn themed(node: SnNode, fill: [u8; 4], border: [u8; 4], width: f32) {
    assert_eq!(rgba(node.background), fill);
    assert_eq!(node.border_width, [width.min(1.0); 4]);
    for side in 0..4 {
        assert_eq!(rgba(node.border_color[side]), border);
    }
    assert_eq!(node.border_style, [0; 4]);
    assert_eq!(node.border_radius, [2.5; 8]);
}

#[test]
fn buttons_paint_chromium_native_theme() {
    let mut page = Page::new("");
    let button = page.element("button", &[]);
    let submit = page.element("input", &[("type", "submit")]);
    let color = page.element("input", &[("type", "color")]);
    let file = page.element("input", &[("type", "file")]);
    let rendered = page.render(false);
    for id in [button, submit] {
        themed(
            rendered.node(id),
            [239, 239, 239, 255],
            [118, 118, 118, 255],
            2.0,
        );
    }
    themed(
        rendered.node(color),
        [239, 239, 239, 255],
        [118, 118, 118, 255],
        1.0,
    );
    themed(
        rendered.part(file),
        [239, 239, 239, 255],
        [118, 118, 118, 255],
        2.0,
    );
    assert_eq!(rendered.node(button).padding, [2.0, 7.0, 2.0, 7.0]);
}

#[test]
fn text_fields_paint_chromium_native_theme() {
    let mut page = Page::new("");
    let text = page.element("input", &[]);
    let date = page.element("input", &[("type", "date")]);
    let area = page.element("textarea", &[]);
    let rendered = page.render(false);
    themed(
        rendered.node(text),
        [255, 255, 255, 255],
        [118, 118, 118, 255],
        2.0,
    );
    themed(
        rendered.node(date),
        [255, 255, 255, 255],
        [118, 118, 118, 255],
        1.0,
    );
    themed(
        rendered.node(area),
        [255, 255, 255, 255],
        [118, 118, 118, 255],
        1.0,
    );
    assert!(rendered.node(text).appearance);
    assert!(rendered.node(area).appearance);
}

#[test]
fn themed_controls_follow_disabled_pressed_and_dark_states() {
    let build = |sheet: &str| {
        let mut page = Page::new(sheet);
        let ids = [
            page.element("button", &[]),
            page.element("button", &[("disabled", "")]),
            page.element("input", &[]),
            page.element("input", &[("disabled", "")]),
        ];
        (page, ids)
    };
    let (page, [button, off, text, field]) = build("");
    let mut rendered = page.render(false);
    themed(
        rendered.node(off),
        [217, 217, 217, 113],
        [118, 118, 118, 77],
        2.0,
    );
    themed(
        rendered.node(field),
        [245, 245, 245, 173],
        [118, 118, 118, 77],
        2.0,
    );
    rendered.press(button);
    themed(
        rendered.node(button),
        [245, 245, 245, 255],
        [141, 141, 141, 255],
        2.0,
    );
    rendered.press(text);
    themed(
        rendered.node(text),
        [255, 255, 255, 255],
        [141, 141, 141, 255],
        2.0,
    );
    let dark = build(":root { color-scheme: dark; }").0.render(true);
    themed(
        dark.node(button),
        [107, 107, 107, 255],
        [107, 107, 107, 255],
        2.0,
    );
    themed(dark.node(off), [54, 54, 54, 255], [54, 54, 54, 255], 2.0);
    themed(
        dark.node(text),
        [59, 59, 59, 255],
        [133, 133, 133, 255],
        2.0,
    );
    themed(dark.node(field), [59, 59, 59, 173], [98, 98, 98, 255], 2.0);
}

#[test]
fn author_styled_controls_keep_css_painting() {
    let mut page = Page::new(
        ".round { border-radius: 4px; } .shadow { box-shadow: 0 0 1px red; } .tint { color: red; } .none { appearance: none; }",
    );
    let round = page.element("button", &[("class", "round")]);
    let shadow = page.element("input", &[("class", "shadow")]);
    let shadowed = page.element("button", &[("class", "shadow")]);
    let tint = page.element("button", &[("class", "tint")]);
    let none = page.element("input", &[("class", "none")]);
    let rendered = page.render(false);
    let round = rendered.node(round);
    assert_ne!(round.border_radius, [2.5; 8]);
    assert_eq!(round.border_style, [0; 4]);
    assert_ne!(rgba(round.border_color[0]), [118, 118, 118, 255]);
    let shadow = rendered.node(shadow);
    assert!(!shadow.appearance);
    assert_eq!(shadow.border_radius, [0.0; 8]);
    themed(
        rendered.node(shadowed),
        [239, 239, 239, 255],
        [118, 118, 118, 255],
        2.0,
    );
    themed(
        rendered.node(tint),
        [239, 239, 239, 255],
        [118, 118, 118, 255],
        2.0,
    );
    let none = rendered.node(none);
    assert!(!none.appearance);
    assert_eq!(none.border_radius, [0.0; 8]);
}

#[test]
fn tiny_buttons_fill_without_a_border() {
    let mut page = Page::new("");
    let tiny = page.element(
        "button",
        &[("style", "width: 4px; height: 4px; padding: 0")],
    );
    let small = page.element("button", &[]);
    let rendered = page.render(false);
    let tiny = rendered.node(tiny);
    assert_eq!(tiny.border_style, [0; 4]);
    assert_eq!(tiny.border_radius, [0.0; 8]);
    assert_eq!(rgba(tiny.background), [239, 239, 239, 255]);
    assert_eq!(rgba(tiny.border_color[0]), [239, 239, 239, 255]);
    themed(
        rendered.node(small),
        [239, 239, 239, 255],
        [118, 118, 118, 255],
        2.0,
    );
}
