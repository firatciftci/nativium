use nativium_core::ffi::{committed_data, sn_commit_changes, sn_core_commit, sn_node_data_paint};
use std::ffi::c_void;

use nativium_core::ffi::{
    SN_EFFECT_TABLE, SnCore, SnEdge, SnFont, SnMeasured, SnNode, SnStr, sn_core_apply,
    sn_core_free, sn_core_new, sn_core_rect,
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
    fn new(css: &str) -> Self {
        let mut page = Self {
            words: Vec::new(),
            strings: Vec::new(),
            next: 2,
        };
        let css = page.string(&format!("body {{ margin: 0; }} {css}"));
        page.words.extend([op::ADD_SHEET, 1, css]);
        page
    }

    fn string(&mut self, value: &str) -> u32 {
        self.strings.push(value.to_owned());
        (self.strings.len() - 1) as u32
    }

    fn element(&mut self, parent: u32, tag: &str, class: &str) -> u32 {
        let id = self.next;
        self.next += 1;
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
        let text = self.string(value);
        self.words
            .extend([op::CREATE_TEXT, id, text, op::INSERT, parent, id, op::NONE]);
    }

    fn render(&self) -> Rendered {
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
            let changes = sn_commit_changes(sn_core_commit(core, true, false));
            let nodes = std::slice::from_raw_parts(changes.nodes, changes.count).to_vec();
            Rendered { core, nodes }
        }
    }
}

struct Rendered {
    core: *mut SnCore,
    nodes: Vec<SnNode>,
}

impl Rendered {
    fn node(&self, id: u32) -> &SnNode {
        self.nodes
            .iter()
            .find(|node| node.id == id)
            .expect("node rendered")
    }

    fn area(&self, id: u32) -> [f32; 4] {
        unsafe { sn_node_data_paint(committed_data(self.core, id)).area }
    }

    fn edges(&self, id: u32) -> Vec<SnEdge> {
        unsafe {
            let paint = sn_node_data_paint(committed_data(self.core, id));
            std::slice::from_raw_parts(paint.edges, paint.edge_count).to_vec()
        }
    }

    fn holes(&self, id: u32) -> Vec<[f32; 4]> {
        unsafe {
            let paint = sn_node_data_paint(committed_data(self.core, id));
            std::slice::from_raw_parts(paint.holes, paint.hole_count).to_vec()
        }
    }

    fn clips(&self, id: u32) -> Vec<[f32; 4]> {
        unsafe {
            let paint = sn_node_data_paint(committed_data(self.core, id));
            if paint.clip_count == 0 {
                return Vec::new();
            }
            std::slice::from_raw_parts(paint.clips, paint.clip_count).to_vec()
        }
    }

    fn rect(&self, id: u32) -> [f32; 4] {
        let mut rect = [0.0; 4];
        unsafe { assert!(sn_core_rect(self.core, id, rect.as_mut_ptr())) };
        rect
    }
}

impl Drop for Rendered {
    fn drop(&mut self) {
        unsafe { sn_core_free(self.core) };
    }
}

fn rgb(edge: &SnEdge) -> [u8; 3] {
    [edge.color.r, edge.color.g, edge.color.b].map(|value| (value * 255.0).round() as u8)
}

#[test]
fn table_background_and_border_skip_the_caption() {
    let mut page = Page::new(
        "table { border: 4px solid red; background: blue; border-spacing: 0; }
         caption { height: 30px; } td { width: 50px; height: 20px; padding: 0; }",
    );
    let table = page.element(BODY, "table", "");
    let caption = page.element(table, "caption", "");
    page.text(caption, "T");
    let row = page.element(table, "tr", "");
    page.element(row, "td", "");
    let rendered = page.render();
    let node = rendered.node(table);
    assert_ne!(node.effects & SN_EFFECT_TABLE, 0);
    assert_eq!(rendered.rect(table), [0.0, 0.0, 58.0, 58.0]);
    assert_eq!(rendered.area(table), [0.0, 30.0, 58.0, 28.0]);
}

#[test]
fn separated_rows_and_row_groups_draw_no_borders() {
    let mut page = Page::new(
        "table, tbody, tr, td { border: 3px solid red; } td { width: 10px; height: 10px; }",
    );
    let table = page.element(BODY, "table", "");
    let body = page.element(table, "tbody", "");
    let row = page.element(body, "tr", "");
    let cell = page.element(row, "td", "");
    let rendered = page.render();
    assert_eq!(rendered.node(body).border_width, [0.0; 4]);
    assert_eq!(rendered.node(row).border_width, [0.0; 4]);
    assert_eq!(rendered.node(cell).border_width, [3.0; 4]);
    assert_eq!(rendered.node(table).border_width, [3.0; 4]);
}

#[test]
fn empty_cells_hide_only_in_the_separated_model() {
    let css = "table { empty-cells: hide; } td { border: 1px solid red; background: blue; }";
    for (collapse, hidden) in [(false, true), (true, false)] {
        let mut page = Page::new(&if collapse {
            format!("{css} table {{ border-collapse: collapse; }}")
        } else {
            css.to_owned()
        });
        let table = page.element(BODY, "table", "");
        let row = page.element(table, "tr", "");
        let empty = page.element(row, "td", "");
        let filled = page.element(row, "td", "");
        page.text(filled, "x");
        let rendered = page.render();
        assert_eq!(rendered.node(empty).visible, !hidden);
        assert!(rendered.node(filled).visible);
    }
}

#[test]
fn row_group_and_column_backgrounds_clip_to_their_cells() {
    let mut page = Page::new(
        "table { border-spacing: 4px 2px; } td { width: 10px; height: 10px; padding: 0; } \
         .back { background: red; } .plain { background: none; }",
    );
    let table = page.element(BODY, "table", "");
    let group = page.element(table, "colgroup", "");
    let first = page.element(group, "col", "back");
    let second = page.element(group, "col", "");
    let body = page.element(table, "tbody", "back");
    let top = page.element(body, "tr", "back");
    page.element(top, "td", "");
    page.element(top, "td", "");
    let bottom = page.element(body, "tr", "plain");
    page.element(bottom, "td", "");
    let rendered = page.render();
    assert_eq!(rendered.rect(top)[0], 4.0);
    assert_eq!(
        rendered.clips(top),
        vec![[0.0, 0.0, 10.0, 10.0], [14.0, 0.0, 10.0, 10.0]]
    );
    assert_eq!(
        rendered.clips(body),
        vec![
            [0.0, 0.0, 10.0, 10.0],
            [14.0, 0.0, 10.0, 10.0],
            [0.0, 12.0, 10.0, 10.0]
        ]
    );
    assert_eq!(
        rendered.clips(first),
        vec![[0.0, 0.0, 10.0, 10.0], [0.0, 12.0, 10.0, 10.0]]
    );
    assert!(rendered.clips(second).is_empty());
    assert!(rendered.clips(bottom).is_empty());
}

#[test]
fn cells_in_only_collapsed_columns_hide_their_in_flow_descendants() {
    let mut page = Page::new(".gone { visibility: collapse; } .pos { position: relative; }");
    let table = page.element(BODY, "table", "");
    let group = page.element(table, "colgroup", "");
    page.element(group, "col", "gone");
    page.element(group, "col", "");
    let row = page.element(table, "tr", "");
    let hidden = page.element(row, "td", "");
    let inner = page.element(hidden, "div", "");
    page.text(inner, "x");
    let positioned = page.element(hidden, "span", "pos");
    let shown = page.element(row, "td", "");
    let kept = page.element(shown, "div", "");
    page.text(kept, "y");
    let rendered = page.render();
    assert!(!rendered.node(hidden).visible);
    assert!(!rendered.node(inner).visible);
    assert!(!rendered.node(inner + 1).visible);
    assert!(rendered.node(positioned).visible);
    assert!(rendered.node(shown).visible);
    assert!(rendered.node(kept).visible);
    assert!(rendered.node(kept + 1).visible);
}

#[test]
fn collapsed_borders_draw_each_edge_once_with_its_style() {
    let mut page = Page::new(
        "table { border-collapse: collapse; border: 6px double rgb(255, 0, 0); }
         td { width: 40px; height: 20px; padding: 0; border: 2px dashed rgb(0, 0, 255); }
         .b { border-left: 4px dotted rgb(0, 128, 0); }",
    );
    let table = page.element(BODY, "table", "");
    let row = page.element(table, "tr", "");
    let a = page.element(row, "td", "");
    let b = page.element(row, "td", "b");
    let rendered = page.render();
    let node = rendered.node(table);
    assert_eq!(node.border_width, [3.0; 4]);
    assert!(node.border_color.iter().all(|color| color.a == 0.0));
    assert_eq!(rendered.node(a).border_width, [3.0, 2.0, 3.0, 3.0]);
    assert!(
        rendered
            .node(a)
            .border_color
            .iter()
            .all(|color| color.a == 0.0)
    );

    let edges = rendered.edges(table);
    let fills: Vec<[f32; 4]> = edges
        .iter()
        .filter(|edge| edge.kind == 0 && rgb(edge) == [255, 0, 0])
        .map(|edge| edge.rect)
        .collect();
    assert!(fills.contains(&[0.0, 0.0, 50.0, 2.0]));
    assert!(fills.contains(&[0.0, 4.0, 50.0, 2.0]));
    let dotted: Vec<&SnEdge> = edges.iter().filter(|edge| edge.kind == 2).collect();
    assert_eq!(dotted.len(), 1);
    assert_eq!(dotted[0].rect, [48.0, 8.0, 48.0, 24.0]);
    assert_eq!(dotted[0].width, 4.0);
    assert_eq!(rgb(dotted[0]), [0, 128, 0]);
    assert!(edges.iter().all(|edge| rgb(edge) != [0, 0, 255]));
    assert_eq!(rendered.holes(table).len(), 2);

    let own = rendered.edges(a);
    let line = own.iter().find(|edge| edge.kind == 2).expect("shared edge");
    assert_eq!(line.rect, [45.0, 5.0, 45.0, 21.0]);
    assert!(rendered.edges(b).iter().any(|edge| edge.kind == 2));
}

#[test]
fn collapsed_dashed_edges_carry_their_dash_pattern() {
    let mut page = Page::new(
        "table { border-collapse: collapse; }
         td { width: 60px; height: 20px; padding: 0; border: 2px dashed rgb(0, 0, 255); }",
    );
    let table = page.element(BODY, "table", "");
    let row = page.element(table, "tr", "");
    page.element(row, "td", "");
    let rendered = page.render();
    let dashed: Vec<SnEdge> = rendered
        .edges(table)
        .into_iter()
        .filter(|edge| edge.kind == 1)
        .collect();
    assert_eq!(dashed.len(), 4);
    assert!(
        dashed
            .iter()
            .all(|edge| edge.width == 2.0 && edge.intervals == [6.0, edge.intervals[1]])
    );
}
