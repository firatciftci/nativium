use nativium_core::style::Env;
use nativium_core::text::Ahem;
use nativium_core::tree::{BODY, Pseudo, State};
use nativium_core::{Core, op};
use std::time::Instant;

const TAILWIND: &str = include_str!("fixtures/tailwind.css");
const CONTAINERS: &str = "@container (min-width: 10px) { .never { color: red } }";

struct Page {
    words: Vec<u32>,
    strings: Vec<String>,
    next: u32,
    nodes: u32,
}

impl Page {
    fn string(&mut self, value: &str) -> u32 {
        self.strings.push(value.to_owned());
        (self.strings.len() - 1) as u32
    }

    fn element(&mut self, parent: u32, tag: &str, class: &str) -> u32 {
        let id = self.next;
        self.next += 1;
        self.nodes += 1;
        let tag = self.string(tag);
        self.words.extend([op::CREATE_ELEMENT, id, tag]);
        if !class.is_empty() {
            let (name, value) = (self.string("class"), self.string(class));
            self.words.extend([op::SET_ATTR, id, name, value]);
        }
        self.words.extend([op::INSERT, parent, id, op::NONE]);
        id
    }

    fn text(&mut self, parent: u32, value: &str) {
        let id = self.next;
        self.next += 1;
        self.nodes += 1;
        let text = self.string(value);
        self.words
            .extend([op::CREATE_TEXT, id, text, op::INSERT, parent, id, op::NONE]);
    }
}

fn page() -> (Core, Vec<u32>, u32) {
    page_with("")
}

fn page_with(extra: &str) -> (Core, Vec<u32>, u32) {
    let mut page = Page {
        words: Vec::new(),
        strings: Vec::new(),
        next: 2,
        nodes: 0,
    };
    let css = page.string(&format!("{TAILWIND}{extra}"));
    page.words.extend([op::ADD_SHEET, 1, css]);
    let main = page.element(BODY, "main", "mx-auto flex max-w-lg flex-col gap-6 p-4");
    let mut paragraphs = Vec::new();
    for section in 0..30 {
        let card = page.element(
            main,
            "section",
            "flex flex-col gap-3 rounded-lg border border-border p-4",
        );
        let heading = page.element(card, "h2", "font-medium");
        page.text(heading, &format!("Section {section}"));
        let paragraph = page.element(card, "p", "text-sm text-muted-foreground");
        page.text(paragraph, "A paragraph that describes the section.");
        paragraphs.push(paragraph);
        if section == 12 {
            for word in 0..70 {
                let link = page.element(paragraph, "a", "underline");
                page.text(link, &format!("word {word}"));
                let note = page.element(paragraph, "span", "text-xs");
                let emphasis = page.element(note, "i", "");
                page.text(emphasis, "note");
            }
        }
        let list = page.element(card, "ol", "flex flex-col text-sm");
        for item in 0..8 {
            let row = page.element(
                list,
                "li",
                "flex justify-between border-b border-border py-2",
            );
            let name = page.element(row, "span", "");
            page.text(name, &format!("Item {item}"));
            let score = page.element(row, "span", "text-muted-foreground");
            page.text(score, &format!("{}", item * 7));
        }
    }
    let mut core = Core::new(Box::new(Ahem));
    core.set_env(Env {
        width: 390.0,
        height: 844.0,
        ..Env::default()
    });
    core.apply(&page.words, &page.strings).expect("ops apply");
    core.update();
    core.take_stats();
    (core, paragraphs, page.nodes)
}

fn set_class(core: &mut Core, id: u32, class: &str) {
    let strings = vec!["class".to_owned(), class.to_owned()];
    core.apply(&[op::SET_ATTR, id, 0, 1], &strings)
        .expect("set class");
}

fn set_attribute(core: &mut Core, id: u32, name: &str, value: &str) {
    let strings = vec![name.to_owned(), value.to_owned()];
    core.apply(&[op::SET_ATTR, id, 0, 1], &strings)
        .expect("set attribute");
}

fn restyled(core: &mut Core) -> u32 {
    core.update();
    core.take_stats().restyled
}

#[test]
fn a_class_or_attribute_change_restyles_only_what_its_selectors_reach() {
    let (mut core, paragraphs, nodes) = page();
    assert!(nodes > 1_600);
    set_class(
        &mut core,
        paragraphs[11],
        "text-sm text-muted-foreground rounded",
    );
    assert_eq!(restyled(&mut core), 1);
    let paragraph = paragraphs[12];
    set_class(
        &mut core,
        paragraph,
        "text-sm text-muted-foreground rounded",
    );
    assert_eq!(restyled(&mut core), 71);
    set_attribute(&mut core, paragraph, "data-state", "open");
    assert_eq!(restyled(&mut core), 1);
    set_attribute(&mut core, paragraph, "title", "Section");
    assert_eq!(restyled(&mut core), 1);
    set_class(&mut core, paragraph, "text-sm text-destructive rounded");
    assert_eq!(restyled(&mut core), 211);
}

fn family(css: &str) -> (Core, [u32; 6]) {
    let mut page = Page {
        words: Vec::new(),
        strings: Vec::new(),
        next: 2,
        nodes: 0,
    };
    let sheet = page.string(css);
    page.words.extend([op::ADD_SHEET, 1, sheet]);
    let first = page.element(BODY, "div", "");
    let target = page.element(BODY, "div", "");
    let child = page.element(target, "p", "");
    let grandchild = page.element(child, "span", "");
    let next = page.element(BODY, "div", "");
    let last = page.element(BODY, "div", "");
    let mut core = Core::new(Box::new(Ahem));
    core.apply(&page.words, &page.strings).expect("ops apply");
    core.update();
    core.take_stats();
    (core, [first, target, child, grandchild, next, last])
}

#[test]
fn invalidation_follows_the_combinators_after_a_changed_class() {
    let cases = [
        (".on { width: 1px }", 1),
        (".on { color: red }", 3),
        (".on > p { width: 1px }", 2),
        (".on span { width: 1px }", 2),
        (".on + div { width: 1px }", 2),
        (".on ~ div { width: 1px }", 3),
        (".on + div p { width: 1px }", 2),
        (".on ~ div span { width: 1px }", 3),
        (":is(.on, .off) span { width: 1px }", 2),
        ("div:not(.on) > p { width: 1px }", 2),
        (".other { width: 1px }", 1),
    ];
    for (css, expected) in cases {
        let (mut core, [_, target, ..]) = family(css);
        set_class(&mut core, target, "on");
        assert_eq!(restyled(&mut core), expected, "{css}");
    }
}

#[test]
fn invalidation_follows_attribute_and_id_selectors() {
    let (mut core, [first, target, _, grandchild, ..]) =
        family("[data-open] span { margin-left: 4px } #hero ~ div { width: 3px }");
    set_attribute(&mut core, target, "data-open", "");
    assert_eq!(restyled(&mut core), 2);
    assert_eq!(
        core.css_value(grandchild, "margin-left").as_deref(),
        Some("4px")
    );
    set_attribute(&mut core, target, "data-closed", "");
    assert_eq!(restyled(&mut core), 1);
    set_attribute(&mut core, first, "id", "hero");
    assert_eq!(restyled(&mut core), 4);
    assert_eq!(core.frame(target).map(|frame| frame.width), Some(3.0));
}

fn set_state(core: &mut Core, id: u32, state: u32) {
    core.apply(&[op::SET_STATE, id, state], &[])
        .expect("set state");
}

#[test]
fn a_focus_or_hover_change_restyles_only_what_its_selectors_reach() {
    let cases = [
        ("", State::FOCUS, 1),
        (".other:focus { width: 1px }", State::FOCUS, 1),
        (":focus { width: 1px }", State::FOCUS, 1),
        (":focus span { margin-left: 4px }", State::FOCUS, 2),
        (":hover > p { width: 1px }", State::HOVER, 2),
        (
            ":focus-visible + div { width: 1px }",
            State::FOCUS_VISIBLE,
            2,
        ),
        (":hover ~ div span { width: 1px }", State::HOVER, 3),
    ];
    for (css, state, expected) in cases {
        let (mut core, [_, target, ..]) = family(css);
        set_state(&mut core, target, state);
        assert_eq!(restyled(&mut core), expected, "{css}");
    }
    let (mut core, [_, target, _, grandchild, ..]) = family(":focus span { margin-left: 4px }");
    set_state(&mut core, target, State::FOCUS);
    core.update();
    assert_eq!(
        core.css_value(grandchild, "margin-left").as_deref(),
        Some("4px")
    );
    set_state(&mut core, target, 0);
    core.update();
    assert_eq!(
        core.css_value(grandchild, "margin-left").as_deref(),
        Some("0px")
    );
    let (mut core, [_, target, child, grandchild, ..]) =
        family("div:focus-within { width: 1px } :focus-within > p { margin-left: 2px }");
    set_state(&mut core, grandchild, State::FOCUS);
    core.update();
    assert_eq!(core.frame(target).map(|frame| frame.width), Some(1.0));
    assert_eq!(core.css_value(child, "margin-left").as_deref(), Some("2px"));
    let (mut core, _, nodes) = page();
    set_state(&mut core, BODY, State::FOCUS);
    let count = restyled(&mut core);
    assert!(count < 5, "{count} of {nodes}");
}

fn list(css: &str) -> (Core, u32, Vec<u32>) {
    let mut page = Page {
        words: Vec::new(),
        strings: Vec::new(),
        next: 2,
        nodes: 0,
    };
    let sheet = page.string(css);
    page.words.extend([op::ADD_SHEET, 1, sheet]);
    let other = page.element(BODY, "section", "");
    for _ in 0..20 {
        let item = page.element(other, "p", "");
        page.element(item, "span", "");
    }
    let parent = page.element(BODY, "ul", "");
    let mut items = Vec::new();
    for _ in 0..20 {
        let item = page.element(parent, "li", "");
        page.element(item, "span", "");
        items.push(item);
    }
    let mut core = Core::new(Box::new(Ahem));
    core.apply(&page.words, &page.strings).expect("ops apply");
    core.update();
    core.take_stats();
    (core, parent, items)
}

fn insert_before(core: &mut Core, parent: u32, anchor: Option<u32>) -> u32 {
    let strings = vec!["li".to_owned()];
    core.apply(
        &[
            op::CREATE_ELEMENT,
            900,
            0,
            op::INSERT,
            parent,
            900,
            anchor.unwrap_or(op::NONE),
        ],
        &strings,
    )
    .expect("insert");
    900
}

#[test]
fn an_insertion_restyles_only_the_siblings_that_positional_selectors_matched() {
    let cases = [
        ("", Some(0), 2),
        ("section > p:first-child { width: 1px }", Some(0), 2),
        ("li:first-child { width: 1px }", Some(0), 3),
        ("li:first-child { width: 1px }", Some(10), 2),
        ("li:last-child { width: 1px }", Some(10), 2),
        ("li:last-child { width: 1px }", None, 3),
        ("li:nth-child(2n) { width: 1px }", Some(10), 12),
        ("li:nth-last-child(2n) { width: 1px }", Some(10), 22),
        ("li + li { width: 1px }", Some(10), 12),
    ];
    for (css, at, expected) in cases {
        let (mut core, parent, items) = list(css);
        insert_before(&mut core, parent, at.map(|at| items[at]));
        assert_eq!(restyled(&mut core), expected, "{css} before {at:?}");
    }
    let (mut core, parent, items) = list("li:first-child { margin-left: 3px }");
    let inserted = insert_before(&mut core, parent, Some(items[0]));
    core.update();
    assert_eq!(
        core.css_value(inserted, "margin-left").as_deref(),
        Some("3px")
    );
    assert_eq!(
        core.css_value(items[0], "margin-left").as_deref(),
        Some("0px")
    );
    let (mut core, parent, items) = list("li:last-child { margin-left: 3px }");
    let inserted = insert_before(&mut core, parent, None);
    core.update();
    assert_eq!(
        core.css_value(inserted, "margin-left").as_deref(),
        Some("3px")
    );
    assert_eq!(
        core.css_value(items[19], "margin-left").as_deref(),
        Some("0px")
    );
    let (mut core, parent, items) = list("li:nth-child(odd) { margin-left: 3px }");
    insert_before(&mut core, parent, Some(items[5]));
    core.update();
    assert_eq!(
        core.css_value(items[5], "margin-left").as_deref(),
        Some("3px")
    );
    assert_eq!(
        core.css_value(items[6], "margin-left").as_deref(),
        Some("0px")
    );
}

#[test]
fn a_scroll_asks_for_its_snap_target_without_restyling_when_nothing_can_snap() {
    let cases = [
        ("", None, false),
        (".never { scroll-snap-type: y mandatory }", None, true),
        ("@keyframes snap { to { scroll-snap-type: x } }", None, true),
        ("", Some("scroll-snap-type: y"), true),
    ];
    for (css, inline, restyles) in cases {
        let (mut core, paragraphs, _) = page_with(css);
        if let Some(inline) = inline {
            set_attribute(&mut core, paragraphs[1], "style", inline);
        }
        core.update();
        core.take_stats();
        set_class(&mut core, paragraphs[0], "text-lg");
        let pending = core.animation_request(&format!(
            r#"{{"op":"pending","id":{BODY},"left":0,"top":40,"x":false,"y":true}}"#
        ));
        assert_eq!(pending, "null", "{css} {inline:?}");
        assert_eq!(core.take_stats().restyled > 0, restyles, "{css} {inline:?}");
    }
}

#[test]
fn an_ancestor_attribute_restyles_only_the_descendants_its_selectors_can_match() {
    let mut page = Page {
        words: Vec::new(),
        strings: Vec::new(),
        next: 2,
        nodes: 0,
    };
    let sheet = page.string(
        ".hide:is(:where(.group)[data-collapsed] *) { display: none } \
         .row:is(:where(.group)[data-collapsed] *) > :not(:last-child) { opacity: 0 } \
         [data-collapsed] .tint { color: red }",
    );
    page.words.extend([op::ADD_SHEET, 1, sheet]);
    let group = page.element(BODY, "nav", "group");
    let hidden = page.element(group, "p", "hide");
    let plain = page.element(group, "div", "");
    for _ in 0..3 {
        page.element(plain, "span", "");
    }
    let row = page.element(group, "div", "row");
    let first = page.element(row, "span", "");
    page.element(row, "span", "");
    let last = page.element(row, "span", "");
    let tint = page.element(group, "div", "tint");
    let inner = page.element(tint, "b", "");
    let mut core = Core::new(Box::new(Ahem));
    core.apply(&page.words, &page.strings).expect("ops apply");
    core.update();
    core.take_stats();
    set_attribute(&mut core, group, "data-collapsed", "");
    assert_eq!(restyled(&mut core), 7);
    assert_eq!(core.css_value(hidden, "display").as_deref(), Some("none"));
    assert_eq!(core.css_value(first, "opacity").as_deref(), Some("0"));
    assert_eq!(core.css_value(last, "opacity").as_deref(), Some("1"));
    assert_eq!(
        core.css_value(inner, "color").as_deref(),
        Some("rgb(255, 0, 0)")
    );
}

#[test]
fn pointer_events_and_visibility_reach_descendants_without_a_cascade() {
    let mut page = Page {
        words: Vec::new(),
        strings: Vec::new(),
        next: 2,
        nodes: 0,
    };
    let sheet = page.string(
        ".off { pointer-events: none; visibility: hidden; --tint: red } \
         .keep { pointer-events: auto } .slow { transition: visibility 1s } \
         .follow { pointer-events: inherit } .fade { transition: opacity 1s } \
         .reader { color: var(--tint, blue) }",
    );
    page.words.extend([op::ADD_SHEET, 1, sheet]);
    let parent = page.element(BODY, "div", "");
    let mut leaves = Vec::new();
    for _ in 0..4 {
        let row = page.element(parent, "div", "");
        for _ in 0..3 {
            leaves.push(page.element(row, "span", ""));
        }
    }
    let keep = page.element(parent, "div", "keep");
    let kept = page.element(keep, "span", "");
    let slow = page.element(parent, "div", "slow");
    let follow = page.element(parent, "span", "follow");
    let fade = page.element(parent, "span", "fade");
    let reader = page.element(parent, "span", "reader");
    let mut core = Core::new(Box::new(Ahem));
    core.apply(&page.words, &page.strings).expect("ops apply");
    core.update();
    core.take_stats();
    let value = |core: &mut Core, id: u32, name: &str| core.css_value(id, name).unwrap_or_default();
    set_class(&mut core, parent, "off");
    assert_eq!(restyled(&mut core), 3);
    for &leaf in &leaves {
        assert_eq!(value(&mut core, leaf, "pointer-events"), "none");
        assert_eq!(value(&mut core, leaf, "visibility"), "hidden");
    }
    assert_eq!(value(&mut core, keep, "pointer-events"), "auto");
    assert_eq!(value(&mut core, kept, "pointer-events"), "auto");
    assert_eq!(value(&mut core, kept, "visibility"), "hidden");
    assert_eq!(value(&mut core, slow, "pointer-events"), "none");
    assert_eq!(value(&mut core, follow, "pointer-events"), "none");
    assert_eq!(value(&mut core, fade, "visibility"), "hidden");
    assert_eq!(value(&mut core, reader, "pointer-events"), "none");
    assert_eq!(value(&mut core, reader, "color"), "rgb(255, 0, 0)");
    set_class(&mut core, parent, "");
    assert_eq!(restyled(&mut core), 3);
    assert_eq!(value(&mut core, leaves[11], "pointer-events"), "auto");
    assert_eq!(value(&mut core, leaves[11], "visibility"), "visible");
    assert_eq!(value(&mut core, kept, "visibility"), "visible");
}

#[test]
fn children_that_inherit_a_reset_property_follow_their_parent() {
    let (mut core, [_, target, child, grandchild, ..]) =
        family(".pad { padding-left: 9px } p { padding-left: inherit }");
    set_class(&mut core, target, "pad");
    assert_eq!(restyled(&mut core), 2);
    assert_eq!(
        core.css_value(child, "padding-left").as_deref(),
        Some("9px")
    );
    assert_eq!(
        core.css_value(grandchild, "padding-left").as_deref(),
        Some("0px")
    );
}

#[test]
fn a_custom_property_change_recascades_only_the_elements_that_read_it() {
    let (mut core, [first, target, child, grandchild, next, _]) = family(
        "@property --size { syntax: '<length>'; inherits: false; initial-value: 0px } \
         body > div:first-child { width: var(--w, 1px) } \
         div { --size: 3px; text-decoration: inherit } \
         p { --w: 2px; --size: 3px } \
         span { display: block; width: var(--w); --size: 3px }",
    );
    set_attribute(&mut core, nativium_core::tree::HTML, "style", "--w: 7px");
    assert_eq!(restyled(&mut core), 3);
    assert_eq!(core.frame(first).map(|frame| frame.width), Some(7.0));
    assert_eq!(core.frame(grandchild).map(|frame| frame.width), Some(2.0));
    assert_eq!(core.css_value(next, "--w").as_deref(), Some("7px"));
    assert_eq!(core.css_value(target, "--w").as_deref(), Some("7px"));
    assert_eq!(core.css_value(child, "--w").as_deref(), Some("2px"));
    assert_eq!(core.css_value(next, "--size").as_deref(), Some("3px"));
    set_attribute(&mut core, target, "style", "--size: 5px");
    assert_eq!(restyled(&mut core), 1);
    assert_eq!(core.css_value(target, "--size").as_deref(), Some("5px"));
    assert_eq!(core.css_value(child, "--size").as_deref(), Some("3px"));
    set_attribute(&mut core, child, "style", "--size: 4px; --v: 1px");
    assert_eq!(restyled(&mut core), 1);
    assert_eq!(core.css_value(grandchild, "--v").as_deref(), Some("1px"));
    assert_eq!(core.css_value(grandchild, "--size").as_deref(), Some("3px"));
}

#[test]
fn removing_a_sheet_drops_its_registered_properties_and_layer_order() {
    let (mut core, [_, target, ..]) = family(
        "@layer a, b; @property --size { syntax: '<length>'; inherits: false; initial-value: 0px }",
    );
    let strings = vec![
        "@layer b { div { width: 2px } } @layer a { div { width: 1px } } div { --size: 1em }"
            .to_owned(),
    ];
    core.apply(&[op::ADD_SHEET, 2, 0], &strings)
        .expect("add sheet");
    core.update();
    assert_eq!(core.frame(target).map(|frame| frame.width), Some(2.0));
    assert_eq!(core.css_value(target, "--size").as_deref(), Some("16px"));
    core.apply(&[op::REMOVE_SHEET, 1], &[])
        .expect("remove sheet");
    core.update();
    assert_eq!(core.frame(target).map(|frame| frame.width), Some(1.0));
    assert_eq!(core.css_value(target, "--size").as_deref(), Some("1em"));
}

#[test]
#[ignore = "benchmark: cargo test --release --test restyle -- --ignored --nocapture"]
fn class_toggle_benchmark() {
    let (mut core, paragraphs, nodes) = page();
    let runs: usize = std::env::var("RUNS")
        .ok()
        .and_then(|runs| runs.parse().ok())
        .unwrap_or(200);
    let mut restyled = 0;
    let start = Instant::now();
    for run in 0..runs {
        let paragraph = paragraphs[12];
        let class = if run % 2 == 0 {
            "text-sm text-destructive"
        } else {
            "text-sm text-muted-foreground"
        };
        set_class(&mut core, paragraph, class);
        core.update();
        restyled += core.take_stats().restyled;
    }
    let elapsed = start.elapsed().as_secs_f64() * 1000.0 / runs as f64;
    println!(
        "{nodes} nodes: {elapsed:.3} ms per class toggle, {} restyled",
        restyled as f64 / runs as f64
    );
    let start = Instant::now();
    for run in 0..runs {
        set_attribute(&mut core, paragraphs[12], "data-run", &run.to_string());
        core.update();
    }
    let elapsed = start.elapsed().as_secs_f64() * 1000.0 / runs as f64;
    println!("{elapsed:.3} ms per attribute change");
}

#[test]
#[ignore = "benchmark: cargo test --release --test restyle -- --ignored --nocapture"]
fn root_custom_property_benchmark() {
    let runs: usize = std::env::var("RUNS")
        .ok()
        .and_then(|runs| runs.parse().ok())
        .unwrap_or(200);
    let start = Instant::now();
    for _ in 0..runs / 10 {
        page_with(CONTAINERS);
    }
    let elapsed = start.elapsed().as_secs_f64() * 10_000.0 / runs as f64;
    let (mut core, _, nodes) = page_with(CONTAINERS);
    println!("{nodes} nodes with container queries: {elapsed:.3} ms to style and lay out");
    let mut restyled = 0;
    let start = Instant::now();
    for run in 0..runs {
        set_attribute(
            &mut core,
            nativium_core::tree::HTML,
            "style",
            &format!("--header-height: {run}px"),
        );
        core.update();
        restyled += core.take_stats().restyled;
    }
    let elapsed = start.elapsed().as_secs_f64() * 1000.0 / runs as f64;
    println!(
        "{elapsed:.3} ms per root custom property change, {} restyled",
        restyled as f64 / runs as f64
    );
}

#[test]
fn a_selection_rule_keeps_custom_property_changes_to_their_readers() {
    let (mut core, [first, _, _, grandchild, ..]) = family(
        ".never::selection { color: red } \
         span::selection { background-color: var(--c, blue) } \
         body > div:first-child { width: var(--w, 1px) } \
         p { --w: 2px } \
         span { display: block; width: var(--w) }",
    );
    set_attribute(&mut core, nativium_core::tree::HTML, "style", "--w: 7px");
    assert_eq!(restyled(&mut core), 3);
    assert_eq!(core.frame(first).map(|frame| frame.width), Some(7.0));
    let background = |core: &mut Core| {
        core.style(grandchild)
            .and_then(|style| style.highlight.as_deref().copied())
            .and_then(|[_, background]| background)
            .map(|color| color.to_css())
    };
    assert_eq!(background(&mut core).as_deref(), Some("rgb(0, 0, 255)"));
    set_attribute(
        &mut core,
        nativium_core::tree::HTML,
        "style",
        "--w: 7px; --c: red",
    );
    restyled(&mut core);
    assert_eq!(background(&mut core).as_deref(), Some("rgb(255, 0, 0)"));
}

#[test]
fn a_custom_property_change_skips_animated_elements_that_do_not_read_it() {
    let (mut core, [first, _, child, grandchild, ..]) = family(
        "@keyframes spin { to { rotate: 1turn } } \
         @keyframes grow { from { width: var(--w, 1px) } to { width: var(--w, 1px) } } \
         body > div:first-child { width: var(--w, 1px) } \
         p { animation: spin 10s infinite } \
         span { display: block; animation: grow 10s infinite }",
    );
    core.tick(16.0);
    core.update();
    core.take_stats();
    set_attribute(&mut core, nativium_core::tree::HTML, "style", "--w: 7px");
    assert_eq!(restyled(&mut core), 3);
    assert_eq!(core.frame(first).map(|frame| frame.width), Some(7.0));
    assert_eq!(core.frame(grandchild).map(|frame| frame.width), Some(7.0));
    assert_eq!(core.css_value(child, "--w").as_deref(), Some("7px"));
    core.tick(1000.0);
    core.update();
    assert_eq!(core.css_value(child, "--w").as_deref(), Some("7px"));
    assert_eq!(core.frame(grandchild).map(|frame| frame.width), Some(7.0));
}

#[test]
fn a_custom_property_change_reports_no_style_change_for_markers_that_do_not_read_it() {
    let (mut core, _, items) = list("li::marker { color: var(--c, blue) } ul { --unused: 0 }");
    let markers: Vec<u32> = items
        .iter()
        .map(|&item| core.tree().pseudo(item, Pseudo::Marker).expect("marker"))
        .collect();
    core.take_changes();
    for round in 1..4 {
        set_attribute(
            &mut core,
            nativium_core::tree::HTML,
            "style",
            &format!("--other: {round}"),
        );
        let changes = core.take_changes();
        assert!(
            markers
                .iter()
                .all(|marker| !changes.styles.contains(marker))
        );
        assert_eq!(
            core.css_value(markers[0], "--other").as_deref(),
            Some(round.to_string().as_str())
        );
    }
    set_attribute(&mut core, nativium_core::tree::HTML, "style", "--c: red");
    let changes = core.take_changes();
    assert!(markers.iter().all(|marker| changes.styles.contains(marker)));
}

#[test]
fn a_change_of_the_bodys_overflow_reports_the_page_that_scrolls_by_it() {
    let (mut core, ..) = list("html, body { height: 100%; margin: 0 } ul { height: 3000px }");
    let axes = |core: &Core| {
        let html = nativium_core::tree::HTML;
        core.scroll_axes(core.render_node(html).expect("html"))
    };
    assert_eq!(axes(&core), 2);
    core.take_changes();
    for (value, expected) in [("overflow: hidden", 0), ("overflow: auto", 2)] {
        set_attribute(&mut core, BODY, "style", value);
        let changes = core.take_changes();
        assert!(changes.styles.contains(&nativium_core::tree::HTML));
        assert_eq!(axes(&core), expected);
    }
}

#[test]
fn a_root_custom_property_reaches_generated_content() {
    let (mut core, [first, _, child, grandchild, ..]) = family(
        "div::before { content: 'a'; display: block; width: 1px } \
         p { --own: 1 } \
         p::after { content: 'b'; display: block; width: var(--w, 1px) } \
         span { display: list-item; --own: 2 } \
         span::marker { color: var(--c, blue) }",
    );
    let pseudo = |core: &Core, id: u32, kind: Pseudo| core.tree().pseudo(id, kind).expect("pseudo");
    let before = pseudo(&core, first, Pseudo::Before);
    let after = pseudo(&core, child, Pseudo::After);
    let marker = pseudo(&core, grandchild, Pseudo::Marker);
    for round in 1..4 {
        set_attribute(
            &mut core,
            nativium_core::tree::HTML,
            "style",
            &format!("--w: {round}0px; --c: rgb({round}, 0, 0)"),
        );
        core.update();
        let width = format!("{round}0px");
        assert_eq!(core.css_value(before, "--w"), Some(width.clone()));
        assert_eq!(core.frame(before).map(|frame| frame.width), Some(1.0));
        assert_eq!(core.css_value(after, "--w"), Some(width.clone()));
        assert_eq!(
            core.frame(after).map(|frame| frame.width),
            Some(round as f32 * 10.0)
        );
        assert_eq!(core.css_value(after, "--own").as_deref(), Some("1"));
        assert_eq!(core.css_value(marker, "--own").as_deref(), Some("2"));
        assert_eq!(
            core.style(marker).map(|style| style.color.to_css()),
            Some(format!("rgb({round}, 0, 0)"))
        );
    }
}

fn cells_page(sized: bool) -> (Core, u32) {
    cells_page_with(sized, "")
}

fn cells_page_with(sized: bool, sheet: &str) -> (Core, u32) {
    let mut page = Page {
        words: Vec::new(),
        strings: Vec::new(),
        next: 2,
        nodes: 0,
    };
    let containment = if sized {
        ".cell { container-type: size; }"
    } else {
        ""
    };
    let css = page.string(&format!(
        "{sheet} .grid {{ display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; }}
         .cell {{ height: 60px; padding: 2px; }} {containment}
         .label {{ font-size: 12cqi; padding: 2cqi; }} .bar {{ height: 4cqb; width: 50cqi; }}"
    ));
    page.words.extend([op::ADD_SHEET, 1, css]);
    let grid = page.element(BODY, "div", "grid");
    for index in 0..120 {
        let cell = page.element(grid, "div", "cell");
        for line in 0..4 {
            let label = page.element(cell, "span", "label");
            page.text(label, &format!("{index}.{line}"));
        }
        page.element(cell, "div", "bar");
    }
    let mut core = Core::new(Box::new(Ahem));
    core.set_env(Env {
        width: 390.0,
        height: 844.0,
        ..Env::default()
    });
    core.apply(&page.words, &page.strings).expect("ops apply");
    (core, page.nodes)
}

#[test]
#[ignore = "benchmark: cargo test --release --test restyle -- --ignored --nocapture"]
fn container_size_benchmark() {
    let runs: usize = std::env::var("RUNS")
        .ok()
        .and_then(|runs| runs.parse().ok())
        .unwrap_or(50);
    let sheet = if std::env::var("TAILWIND").is_ok() {
        TAILWIND
    } else {
        ""
    };
    for sized in [false, true] {
        let mut first = 0.0;
        let mut resize = 0.0;
        for run in 0..runs {
            let (mut core, nodes) = cells_page_with(sized, sheet);
            let start = Instant::now();
            core.update();
            first += start.elapsed().as_secs_f64() * 1000.0;
            core.set_env(Env {
                width: 360.0 + run as f32 % 7.0,
                height: 844.0,
                ..Env::default()
            });
            let start = Instant::now();
            core.update();
            resize += start.elapsed().as_secs_f64() * 1000.0;
            if run == 0 {
                println!("{nodes} nodes, size containers {sized}");
            }
        }
        println!(
            "  {:.3} ms first style and layout, {:.3} ms per viewport resize",
            first / runs as f64,
            resize / runs as f64
        );
    }
}

#[test]
fn change_lists_stay_bounded_between_host_applies() {
    let (mut core, _) = cells_page(true);
    core.update();
    let _ = core.take_changes();
    for run in 0..40 {
        core.set_env(Env {
            width: 300.0 + run as f32,
            height: 844.0,
            ..Env::default()
        });
        core.update();
    }
    let rendered = core.rendered().len();
    let changes = core.take_changes();
    assert!(changes.layout);
    assert!(changes.moved.len() + changes.inserted.len() <= rendered + 64);
    assert!(changes.styles.len() <= 2 * rendered + 128);
}

#[test]
fn size_containers_style_their_contents_once() {
    let (mut core, nodes) = cells_page(true);
    core.update();
    assert!(core.take_stats().restyled < nodes);
    let size = core.style(4).map(|style| style.font_size).expect("styled");
    assert!((size - 55.0 * 0.12).abs() < 0.01, "{size}");
}

#[test]
fn hidden_size_containers_still_style_their_contents() {
    let mut page = Page {
        words: Vec::new(),
        strings: Vec::new(),
        next: 2,
        nodes: 0,
    };
    let css = page.string(
        ".hidden { display: none; container-type: size; width: 100px; } .label { font-size: 10cqi; }",
    );
    page.words.extend([op::ADD_SHEET, 1, css]);
    let hidden = page.element(BODY, "div", "hidden");
    let label = page.element(hidden, "span", "label");
    let mut core = Core::new(Box::new(Ahem));
    core.set_env(Env {
        width: 390.0,
        height: 844.0,
        ..Env::default()
    });
    core.apply(&page.words, &page.strings).expect("ops apply");
    core.update();
    let size = core
        .style(label)
        .map(|style| style.font_size)
        .expect("styled");
    assert!((size - 39.0).abs() < 0.01, "{size}");
}

#[test]
fn same_class_children_of_different_containers_keep_their_own_query_units() {
    let mut page = Page {
        words: Vec::new(),
        strings: Vec::new(),
        next: 2,
        nodes: 0,
    };
    let css = page.string(
        ".box { container-type: inline-size; } .narrow { width: 100px; } .wide { width: 200px; } .label { font-size: 10cqi; }",
    );
    page.words.extend([op::ADD_SHEET, 1, css]);
    let narrow = page.element(BODY, "div", "box narrow");
    let wide = page.element(BODY, "div", "box wide");
    let first = page.element(narrow, "span", "label");
    let second = page.element(wide, "span", "label");
    let mut core = Core::new(Box::new(Ahem));
    core.set_env(Env {
        width: 390.0,
        height: 844.0,
        ..Env::default()
    });
    core.apply(&page.words, &page.strings).expect("ops apply");
    core.update();
    let size = |id| core.style(id).map(|style| style.font_size).expect("styled");
    assert!((size(first) - 10.0).abs() < 0.01, "{}", size(first));
    assert!((size(second) - 20.0).abs() < 0.01, "{}", size(second));
}
