use nativium_core::parts::Region;
use nativium_core::style::Env;
use nativium_core::text::Ahem;
use nativium_core::tree::{BODY, HTML};
use nativium_core::{Core, op};

#[derive(Default)]
struct Ops {
    words: Vec<u32>,
    strings: Vec<String>,
    next: u32,
}

impl Ops {
    fn new() -> Self {
        Self {
            next: 2,
            ..Self::default()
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

    fn text(&mut self, parent: u32, value: &str) -> u32 {
        let id = self.next;
        self.next += 1;
        let text = self.string(value);
        self.words
            .extend([op::CREATE_TEXT, id, text, op::INSERT, parent, id, op::NONE]);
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

    fn set_text(&mut self, id: u32, value: &str) {
        let value = self.string(value);
        self.words.extend([op::SET_TEXT, id, value]);
    }

    fn remove(&mut self, id: u32) {
        self.words.extend([op::REMOVE, id]);
    }

    fn core(&self) -> Core {
        let mut core = Core::new(Box::new(Ahem));
        core.set_env(Env {
            width: 400.0,
            height: 300.0,
            ..Env::default()
        });
        core.apply(&self.words, &self.strings).expect("ops apply");
        core
    }

    fn flush(&mut self, core: &mut Core) {
        core.apply(&self.words, &self.strings).expect("ops apply");
        self.words.clear();
    }
}

fn line(core: &mut Core, id: u32) -> String {
    let a11y = core.accessibility();
    let node = a11y.node(id).expect("node in tree");
    let mut out = format!("{:?}", node.role());
    if let Some(label) = node.label() {
        out.push_str(&format!(" {label:?}"));
    }
    if let Some(value) = node.value() {
        out.push_str(&format!(" value={value:?}"));
    }
    if let Some(description) = node.description() {
        out.push_str(&format!(" description={description:?}"));
    }
    out
}

fn included(core: &mut Core, id: u32) -> bool {
    core.accessibility().node(id).is_some()
}

fn children(core: &mut Core, id: u32) -> Vec<u32> {
    core.accessibility()
        .node(id)
        .expect("node in tree")
        .children()
        .iter()
        .map(|child| child.0 as u32)
        .collect()
}

#[test]
fn roles_follow_html_aam_context() {
    let mut ops = Ops::new();
    let header = ops.element(BODY, "header", &[]);
    let article = ops.element(BODY, "article", &[]);
    let inner = ops.element(article, "header", &[]);
    let section = ops.element(BODY, "section", &[]);
    let named = ops.element(BODY, "section", &[("aria-label", "Named")]);
    let link = ops.element(BODY, "a", &[("href", "/x")]);
    let anchor = ops.element(BODY, "a", &[]);
    let decorative = ops.element(BODY, "img", &[("alt", "")]);
    let range = ops.element(BODY, "input", &[("type", "range")]);
    let select = ops.element(BODY, "select", &[]);
    ops.element(select, "option", &[]);
    let listbox = ops.element(BODY, "select", &[("multiple", "")]);
    let fallback = ops.element(BODY, "div", &[("role", "bogus button")]);
    let mut core = ops.core();
    assert_eq!(line(&mut core, header), "Banner");
    assert_eq!(line(&mut core, inner), "SectionHeader");
    assert_eq!(line(&mut core, section), "Section");
    assert_eq!(line(&mut core, named), "Region \"Named\"");
    assert_eq!(line(&mut core, link), "Link");
    assert!(!included(&mut core, anchor));
    assert!(!included(&mut core, decorative));
    assert_eq!(line(&mut core, range), "Slider");
    assert_eq!(line(&mut core, select), "ComboBox value=\"\"");
    assert_eq!(line(&mut core, listbox), "ListBox");
    assert_eq!(line(&mut core, fallback), "Button");
    let popup = children(&mut core, select);
    assert_eq!(popup.len(), 1);
    assert_eq!(line(&mut core, popup[0]), "MenuListPopup");
}

#[test]
fn tables_become_layout_tables_without_data_signals() {
    let mut ops = Ops::new();
    let layout = ops.element(BODY, "table", &[]);
    let row = ops.element(layout, "tr", &[]);
    let cell = ops.element(row, "td", &[]);
    ops.text(cell, "Only");
    let data = ops.element(BODY, "table", &[]);
    let head = ops.element(data, "thead", &[]);
    let head_row = ops.element(head, "tr", &[]);
    let header = ops.element(head_row, "th", &[]);
    ops.text(header, "Name");
    let mut core = ops.core();
    assert_eq!(line(&mut core, layout), "LayoutTable");
    assert_eq!(line(&mut core, cell), "LayoutTableCell \"Only\"");
    assert_eq!(line(&mut core, data), "Table");
    assert_eq!(line(&mut core, header), "ColumnHeader \"Name\"");
}

#[test]
fn a_table_keeps_its_caption_before_the_header_group_across_blank_text() {
    let mut ops = Ops::new();
    let table = ops.element(BODY, "table", &[]);
    ops.text(table, "\n");
    let caption = ops.element(table, "caption", &[]);
    ops.text(caption, "Caption");
    ops.text(table, "\n");
    let body = ops.element(table, "tbody", &[]);
    let row = ops.element(body, "tr", &[]);
    let cell = ops.element(row, "td", &[]);
    ops.text(cell, "Cell");
    ops.text(table, "\n");
    let head = ops.element(table, "thead", &[]);
    let head_row = ops.element(head, "tr", &[]);
    let header = ops.element(head_row, "th", &[]);
    ops.text(header, "Name");
    let mut core = ops.core();
    assert_eq!(children(&mut core, table), vec![caption, head, row]);
}

#[test]
fn names_follow_accname() {
    let mut ops = Ops::new();
    let hidden = ops.element(BODY, "span", &[("id", "hidden"), ("hidden", "")]);
    ops.text(hidden, "Hidden label");
    let one = ops.element(BODY, "span", &[("id", "one")]);
    ops.text(one, "One");
    let referenced = ops.element(BODY, "button", &[("aria-labelledby", "one hidden")]);
    let labeled = ops.element(BODY, "label", &[("for", "field")]);
    ops.text(labeled, "Email");
    let field = ops.element(BODY, "input", &[("id", "field"), ("placeholder", "you@")]);
    let wrapper = ops.element(BODY, "label", &[]);
    ops.text(wrapper, "Count ");
    let count = ops.element(wrapper, "input", &[("type", "number"), ("value", "3")]);
    let link = ops.element(BODY, "a", &[("href", "/a")]);
    ops.text(link, "Flash ");
    ops.element(link, "input", &[("value", "3")]);
    ops.text(link, " times");
    let placeholder = ops.element(BODY, "input", &[("placeholder", "Search")]);
    let titled = ops.element(BODY, "button", &[("title", "Tip")]);
    let content = ops.element(BODY, "button", &[("title", "Tip")]);
    ops.text(content, "Go");
    let mut core = ops.core();
    assert_eq!(line(&mut core, referenced), "Button \"One Hidden label\"");
    assert_eq!(line(&mut core, field), "TextInput \"Email\" value=\"\"");
    assert_eq!(line(&mut core, count), "SpinButton \"Count\"");
    assert_eq!(line(&mut core, link), "Link \"Flash 3 times\"");
    assert_eq!(
        line(&mut core, placeholder),
        "TextInput \"Search\" value=\"\""
    );
    assert_eq!(line(&mut core, titled), "Button \"Tip\"");
    assert_eq!(
        line(&mut core, content),
        "Button \"Go\" description=\"Tip\""
    );
}

#[test]
fn reference_cycles_terminate() {
    let mut ops = Ops::new();
    let first = ops.element(BODY, "span", &[("id", "a"), ("aria-labelledby", "b")]);
    ops.text(first, "A");
    let second = ops.element(BODY, "span", &[("id", "b"), ("aria-labelledby", "a")]);
    ops.text(second, "B");
    let button = ops.element(
        BODY,
        "button",
        &[
            ("id", "self"),
            ("aria-labelledby", "self a"),
            ("aria-describedby", "self"),
        ],
    );
    ops.text(button, "Own");
    let mut core = ops.core();
    assert_eq!(
        line(&mut core, button),
        "Button \"Own A\" description=\"Own\""
    );
    assert_eq!(line(&mut core, first), "GenericContainer \"B\"");
}

#[test]
fn pruning_drops_hidden_and_flattens_generic_containers() {
    let mut ops = Ops::new();
    let none = ops.element(BODY, "div", &[("style", "display: none")]);
    let gone = ops.element(none, "button", &[]);
    let aria = ops.element(BODY, "div", &[("aria-hidden", "true")]);
    let masked = ops.element(aria, "button", &[]);
    let inert = ops.element(BODY, "div", &[("inert", "")]);
    let frozen = ops.element(inert, "button", &[]);
    let wrapper = ops.element(BODY, "div", &[]);
    let inner = ops.element(wrapper, "div", &[]);
    let button = ops.element(inner, "button", &[]);
    ops.text(button, "Kept");
    let presentational = ops.element(BODY, "h2", &[("role", "none")]);
    let conflict = ops.element(BODY, "h2", &[("role", "none"), ("aria-label", "Global")]);
    let mut core = ops.core();
    for id in [
        none,
        gone,
        aria,
        masked,
        inert,
        frozen,
        wrapper,
        presentational,
    ] {
        assert!(!included(&mut core, id), "{id} should be pruned");
    }
    assert!(children(&mut core, HTML).contains(&inner));
    assert_eq!(children(&mut core, inner), vec![button]);
    assert_eq!(line(&mut core, conflict), "Heading \"Global\"");
}

#[test]
fn blank_text_between_many_out_of_flow_boxes_is_linear() {
    let mut ops = Ops::new();
    for _ in 0..200 {
        ops.text(BODY, "\n  ");
        ops.element(BODY, "div", &[("style", "position: absolute")]);
    }
    let paragraph = ops.element(BODY, "p", &[]);
    ops.text(paragraph, "End");
    let mut core = ops.core();
    assert_eq!(line(&mut core, paragraph), "Paragraph");
}

#[test]
fn states_come_from_html_and_aria() {
    let mut ops = Ops::new();
    let mixed = ops.element(
        BODY,
        "div",
        &[("role", "checkbox"), ("aria-checked", "mixed")],
    );
    let fieldset = ops.element(BODY, "fieldset", &[("disabled", "")]);
    let legend = ops.element(fieldset, "legend", &[]);
    let in_legend = ops.element(legend, "button", &[]);
    let inside = ops.element(fieldset, "input", &[]);
    let heading = ops.element(BODY, "div", &[("role", "heading")]);
    let mut core = ops.core();
    let a11y = core.accessibility();
    assert_eq!(
        format!("{:?}", a11y.node(mixed).and_then(|node| node.toggled())),
        "Some(Mixed)"
    );
    assert!(a11y.node(inside).is_some_and(|node| node.is_disabled()));
    assert!(a11y.node(in_legend).is_some_and(|node| !node.is_disabled()));
    assert_eq!(a11y.node(heading).and_then(|node| node.level()), Some(2));
}

#[test]
fn focus_order_puts_positive_tabindex_first_and_keeps_one_radio() {
    let mut ops = Ops::new();
    let zero = ops.element(BODY, "button", &[]);
    let two = ops.element(BODY, "div", &[("tabindex", "2")]);
    let one = ops.element(BODY, "div", &[("tabindex", "1")]);
    ops.element(BODY, "div", &[("tabindex", "-1")]);
    let first = ops.element(BODY, "input", &[("type", "radio"), ("name", "r")]);
    ops.element(BODY, "input", &[("type", "radio"), ("name", "r")]);
    ops.element(BODY, "button", &[("disabled", "")]);
    let mut core = ops.core();
    assert_eq!(core.focus_order(), vec![one, two, zero, first]);
}

#[test]
fn diffs_carry_only_changed_nodes() {
    let mut ops = Ops::new();
    let list = ops.element(BODY, "ul", &[]);
    let mut texts = Vec::new();
    for index in 0..50 {
        let item = ops.element(list, "li", &[]);
        texts.push(ops.text(item, &format!("Item {index}")));
    }
    let button = ops.element(BODY, "button", &[]);
    let label = ops.text(button, "Save");
    let mut core = ops.core();
    ops.words.clear();
    let first = core.accessibility_changes();
    assert!(first.full);
    assert!(first.nodes.len() > 100);
    assert!(core.accessibility_changes().nodes.is_empty());
    ops.set_text(label, "Saved");
    ops.flush(&mut core);
    let diff = core.accessibility_changes();
    assert!(!diff.full);
    assert!(diff.nodes.contains(&label) && diff.nodes.contains(&button));
    assert!(diff.nodes.len() <= 3, "{:?}", diff.nodes);
    ops.attr(button, "aria-pressed", "true");
    ops.flush(&mut core);
    assert_eq!(core.accessibility_changes().nodes, vec![button]);
    ops.remove(button);
    ops.flush(&mut core);
    let diff = core.accessibility_changes();
    assert!(diff.removed.contains(&button) && diff.removed.contains(&label));
    assert!(diff.nodes.contains(&HTML));
}

#[test]
fn scrolling_changes_only_the_scroller() {
    let mut ops = Ops::new();
    let scroller = ops.element(BODY, "div", &[("style", "height: 50px; overflow: auto")]);
    for index in 0..20 {
        let item = ops.element(scroller, "p", &[("style", "height: 30px")]);
        ops.text(item, &format!("Row {index}"));
    }
    let mut core = ops.core();
    core.accessibility_changes();
    core.set_scroll(scroller, 0.0, 120.0);
    assert_eq!(core.accessibility_changes().nodes, vec![scroller]);
}

#[test]
fn rtl_scrollers_scroll_toward_negative_offsets() {
    let mut ops = Ops::new();
    let scroller = ops.element(
        BODY,
        "div",
        &[
            ("dir", "rtl"),
            ("style", "width: 100px; height: 20px; overflow-x: auto"),
        ],
    );
    let wide = ops.element(scroller, "div", &[("style", "width: 250px; height: 20px")]);
    let mut core = ops.core();
    assert_eq!(core.scroll_size(scroller), Some([250.0, 20.0, 150.0, 0.0]));
    let start = core.absolute_frame(wide).expect("laid out").x;
    core.set_scroll(scroller, -150.0, 0.0);
    assert_eq!(
        core.absolute_frame(wide).expect("laid out").x,
        start + 150.0
    );
    let a11y = core.accessibility();
    let node = a11y.node(scroller).expect("scroller in tree");
    assert_eq!(node.scroll_x(), Some(-150.0));
    assert_eq!(node.scroll_x_min(), Some(-150.0));
    assert_eq!(node.scroll_x_max(), Some(0.0));
}

#[test]
fn incremental_updates_match_a_full_rebuild() {
    let mut ops = Ops::new();
    let list = ops.element(BODY, "ul", &[("style", "list-style: none")]);
    let mut items = Vec::new();
    for index in 0..12 {
        let item = ops.element(list, "li", &[]);
        let button = ops.element(item, "button", &[]);
        let text = ops.text(button, &format!("Item {index}"));
        items.push((item, button, text));
    }
    let label = ops.element(BODY, "span", &[("id", "label")]);
    let label_text = ops.text(label, "Label");
    let target = ops.element(BODY, "input", &[("aria-labelledby", "label")]);
    let mut all = ops.words.clone();
    let mut core = ops.core();
    core.accessibility();
    ops.words.clear();
    let mut seed: u32 = 0x9e37_79b9;
    for step in 0..60 {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        let (item, button, text) = items[seed as usize % items.len()];
        match step % 6 {
            0 => ops.set_text(text, &format!("Changed {step}")),
            1 => ops.attr(item, "style", "display: none"),
            2 => ops.remove_attr(item, "style"),
            3 => ops.attr(button, "aria-hidden", "true"),
            4 => ops.remove_attr(button, "aria-hidden"),
            _ => ops.set_text(label_text, &format!("Label {step}")),
        }
        all.extend(&ops.words);
        ops.flush(&mut core);
        core.accessibility();
    }
    let mut fresh = Ops {
        words: all,
        strings: ops.strings.clone(),
        next: ops.next,
    }
    .core();
    let expected = fresh.accessibility();
    let order = expected.order();
    let actual = core.accessibility();
    assert_eq!(actual.order(), order);
    for id in order {
        assert_eq!(actual.node(id), expected.node(id), "node {id}");
    }
    assert!(actual.node(target).is_some());
}

#[test]
fn surface_roots_carry_modal_semantics_and_surface_relative_rects() {
    let mut ops = Ops::new();
    let main = ops.element(BODY, "main", &[("inert", "")]);
    let behind = ops.element(main, "button", &[]);
    ops.text(behind, "Behind");
    let dialog = ops.element(
        BODY,
        "div",
        &[
            ("role", "dialog"),
            ("aria-modal", "true"),
            ("aria-labelledby", "title"),
            ("data-nativium-surface", "fit"),
            (
                "style",
                "position: fixed; top: 100px; left: 50px; width: 200px; height: 100px",
            ),
        ],
    );
    let title = ops.element(
        dialog,
        "span",
        &[("id", "title"), ("style", "display: block; height: 10px")],
    );
    ops.text(title, "Settings");
    let button = ops.element(
        dialog,
        "button",
        &[(
            "style",
            "display: block; margin: 30px 0 0 10px; width: 50px; height: 20px",
        )],
    );
    ops.text(button, "Save");
    let sheet = ops.element(BODY, "div", &[("data-nativium-surface", "")]);
    let inside = ops.element(sheet, "p", &[]);
    ops.text(inside, "Done");
    let mut core = ops.core();
    ops.words.clear();
    assert!(!included(&mut core, main));
    assert!(!included(&mut core, behind));
    assert_eq!(line(&mut core, dialog), "Dialog \"Settings\"");
    let a11y = core.accessibility();
    let node = a11y.node(dialog).expect("dialog");
    assert!(node.is_modal());
    assert!(a11y.is_surface(dialog));
    assert!(!a11y.is_surface(button));
    let bounds = node.bounds().expect("dialog bounds");
    assert_eq!(
        (bounds.x0, bounds.y0, bounds.width(), bounds.height()),
        (0.0, 0.0, 200.0, 100.0)
    );
    let placed = a11y.node(button).and_then(|node| {
        let bounds = node.bounds()?;
        let shift = node
            .transform()
            .map_or([0.0; 6], |transform| transform.as_coeffs());
        Some((bounds.x0 + shift[4], bounds.y0 + shift[5]))
    });
    assert_eq!(placed, Some((10.0, 40.0)));
    assert!(a11y.is_surface(sheet));
    assert_eq!(line(&mut core, sheet), "GenericContainer");
    assert_eq!(children(&mut core, sheet), vec![inside]);
    core.accessibility_changes();

    ops.remove_attr(sheet, "data-nativium-surface");
    ops.remove_attr(main, "inert");
    ops.flush(&mut core);
    let diff = core.accessibility_changes();
    assert!(!core.accessibility().is_surface(sheet));
    assert!(diff.removed.contains(&sheet));
    assert!(included(&mut core, behind));

    ops.remove_attr(dialog, "data-nativium-surface");
    ops.flush(&mut core);
    assert!(core.accessibility_changes().nodes.contains(&dialog));
    assert!(!core.accessibility().is_surface(dialog));
    ops.attr(dialog, "data-nativium-surface", "fill");
    ops.flush(&mut core);
    assert!(core.accessibility_changes().nodes.contains(&dialog));
    assert!(core.accessibility().is_surface(dialog));
}

#[test]
fn element_search_follows_tree_order_like_chromium() {
    let mut ops = Ops::new();
    let title = ops.element(BODY, "h1", &[]);
    ops.text(title, "Title");
    let paragraph = ops.element(BODY, "p", &[]);
    let first = ops.element(paragraph, "a", &[("href", "#one")]);
    ops.text(first, "first");
    let nav = ops.element(BODY, "nav", &[("aria-label", "Site")]);
    let second = ops.element(nav, "a", &[("href", "#two")]);
    ops.text(second, "second");
    let section = ops.element(BODY, "h2", &[]);
    ops.text(section, "Section");
    let main = ops.element(BODY, "main", &[]);
    let deep = ops.element(main, "h3", &[]);
    ops.text(deep, "Deep");
    let button = ops.element(main, "button", &[]);
    ops.text(button, "Press");
    let entry = ops.element(main, "input", &[("aria-label", "Entry")]);
    let mut core = ops.core();
    let a11y = core.accessibility();
    let walk = |key: &str, forwards: bool| {
        let mut found = Vec::new();
        let mut at = HTML;
        while let Some(next) = a11y.find(at, key, forwards) {
            found.push(next);
            at = next;
        }
        found
    };
    assert_eq!(walk("HEADING", true), vec![title, section, deep]);
    assert_eq!(walk("HEADING", false), vec![deep, section, title]);
    assert_eq!(walk("LINK", true), vec![first, second]);
    assert_eq!(walk("LANDMARK", true), vec![nav, main]);
    assert_eq!(walk("CONTROL", true), vec![button, entry]);
    assert_eq!(walk("H2", true), vec![section]);
    assert_eq!(
        walk("PARAGRAPH", true),
        vec![title, paragraph, nav, section, deep]
    );
    assert_eq!(a11y.find(section, "HEADING_SAME", true), None);
    assert_eq!(a11y.find(HTML, "BOGUS", true), None);
}

#[test]
fn text_stitches_within_its_layout_block() {
    let mut ops = Ops::new();
    let header = ops.element(BODY, "header", &[("style", "display: flex")]);
    let name = ops.element(header, "span", &[]);
    let alone = ops.text(name, "Pia Park");
    let meta = ops.element(header, "span", &[]);
    let first = ops.text(meta, "@piapar · ");
    let time = ops.element(meta, "time", &[]);
    let second = ops.text(time, "5m");
    let mut core = ops.core();
    let blocks = [alone, first, second].map(|id| core.accessibility().side(id).block);
    assert_eq!(blocks, [name, meta, meta]);
    assert!(!included(&mut core, meta));
}

#[test]
fn table_cells_carry_their_spans() {
    let mut ops = Ops::new();
    let table = ops.element(BODY, "table", &[]);
    let body = ops.element(table, "tbody", &[]);
    let row = ops.element(body, "tr", &[]);
    let wide = ops.element(row, "th", &[("colspan", "2"), ("rowspan", "0")]);
    ops.text(wide, "Sales");
    let tall = ops.element(row, "td", &[("rowspan", "3"), ("colspan", "x")]);
    ops.text(tall, "North");
    let grid = ops.element(BODY, "div", &[("role", "grid")]);
    let line = ops.element(grid, "div", &[("role", "row")]);
    let cell = ops.element(line, "div", &[("role", "gridcell"), ("aria-colspan", "4")]);
    ops.text(cell, "Cell");
    let mut core = ops.core();
    let spans = [wide, tall, cell].map(|id| {
        let node = core.accessibility().node(id).cloned().unwrap();
        (node.row_span(), node.column_span())
    });
    assert_eq!(spans, [(None, Some(2)), (Some(3), None), (None, Some(4))]);
}

#[test]
fn a_meter_that_names_its_ranges_says_which_one_it_is_in() {
    let mut ops = Ops::new();
    let ranges = [("low", "0.7"), ("high", "0.8"), ("optimum", "0.9")];
    let plain = ops.element(BODY, "meter", &[("value", "0.6")]);
    let levels = ["0.6", "0.75", "0.85"].map(|value| {
        let attrs = [&[("value", value)][..], &ranges[..]].concat();
        ops.element(BODY, "meter", &attrs)
    });
    let mut core = ops.core();
    assert_eq!(core.accessibility().side(plain).gauge, None);
    assert_eq!(
        levels.map(|id| core.accessibility().side(id).gauge),
        [
            Some(Region::EvenLessGood),
            Some(Region::Suboptimum),
            Some(Region::Optimum)
        ]
    );
    core.accessibility_changes();
    let mut ops = Ops::new();
    ops.attr(levels[0], "value", "0.9");
    ops.flush(&mut core);
    assert_eq!(core.accessibility_changes().nodes, vec![levels[0]]);
    assert_eq!(
        core.accessibility().side(levels[0]).gauge,
        Some(Region::Optimum)
    );
}
