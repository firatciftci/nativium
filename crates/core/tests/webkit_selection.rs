use std::cell::Cell;
use std::rc::Rc;

use nativium_core::ffi::{Committed, Frames, SnSelection, commit, sn_commit_selection};
use nativium_core::style::{ComputedStyle, Env, Profile};
use nativium_core::text::{Ahem, Measured, TextMeasurer};
use nativium_core::tree::{BODY, HTML};
use nativium_core::{Core, op};
use serde_json::json;

const LEAD: u32 = 3;
const BOX: u32 = 4;
const FIRST: u32 = 6;
const SECOND: u32 = 8;
const THIRD: u32 = 10;

#[derive(Debug, PartialEq)]
struct Shown {
    container: u32,
    scrollers: [u32; 2],
    rects: Vec<[f32; 4]>,
}

struct Counting(Rc<Cell<usize>>);

impl TextMeasurer for Counting {
    fn measure(&self, text: &str, style: &ComputedStyle) -> Measured {
        Ahem.measure(text, style)
    }

    fn carets(&self, text: &str, style: &ComputedStyle, _rtl: bool) -> Option<Vec<f32>> {
        self.0.set(self.0.get() + 1);
        let letter = Ahem.measure("a", style).width;
        Some(
            (0..=text.encode_utf16().count())
                .map(|at| at as f32 * letter)
                .collect(),
        )
    }
}

struct Page {
    core: Core,
    frames: Frames,
    committed: Committed,
    measured: Rc<Cell<usize>>,
}

impl Page {
    fn new(css: &str, profile: Profile) -> Self {
        let css = format!("body {{ margin: 0; font: 10px/20px Ahem }} {css}");
        let strings: Vec<String> = ["div", "aaaa", "bbbb", "cccc", "dddd", "class", "box", &css]
            .map(str::to_owned)
            .to_vec();
        let mut words = vec![op::ADD_SHEET, 1, 7];
        for (parent, id) in [(BODY, 2), (BODY, BOX), (BOX, 5), (BOX, 7), (BOX, 9)] {
            words.extend([op::CREATE_ELEMENT, id, 0, op::INSERT, parent, id, op::NONE]);
        }
        words.extend([op::SET_ATTR, BOX, 5, 6]);
        for (parent, id, text) in [(2, LEAD, 1), (5, FIRST, 2), (7, SECOND, 3), (9, THIRD, 4)] {
            words.extend([op::CREATE_TEXT, id, text, op::INSERT, parent, id, op::NONE]);
        }
        let measured = Rc::new(Cell::new(0));
        let mut core = Core::new(Box::new(Counting(measured.clone())));
        core.set_env(Env {
            width: 200.0,
            height: 400.0,
            profile,
            ..Env::default()
        });
        core.apply(&words, &strings).expect("ops apply");
        Self {
            core,
            frames: Frames::default(),
            committed: Committed::default(),
            measured,
        }
    }

    fn select(&mut self, parts: &[[u32; 4]]) {
        let request = json!({"op": "selection", "parts": parts});
        self.core.text_request(&request.to_string());
    }

    fn pieces(&mut self, parts: &[[u32; 4]]) -> Vec<[f32; 4]> {
        let parts: Vec<_> = parts.iter().map(|part| &part[..3]).collect();
        let request = json!({"op": "pieces", "parts": parts});
        let answer = self.core.text_request(&request.to_string());
        let lists: Vec<Vec<[f32; 4]>> = serde_json::from_str(&answer).expect("rectangles");
        lists.into_iter().flatten().collect()
    }

    fn commit(&mut self) -> Option<Shown> {
        let committed = Some(&mut self.committed);
        let out = commit(&mut self.core, &mut self.frames, committed, true, true);
        let selection = unsafe { sn_commit_selection(&raw const out) };
        assert_eq!(selection.rects.is_null(), selection.count == 0);
        shown(&selection)
    }
}

fn shown(selection: &SnSelection) -> Option<Shown> {
    selection.changed.then(|| Shown {
        container: selection.container,
        scrollers: selection.scrollers,
        rects: if selection.count == 0 {
            Vec::new()
        } else {
            unsafe { std::slice::from_raw_parts(selection.rects, selection.count) }.to_vec()
        },
    })
}

const INSIDE: [[u32; 4]; 2] = [[FIRST, 1, 4, 2], [SECOND, 0, 2, 0]];
const ACROSS: [[u32; 4]; 2] = [[LEAD, 1, 4, 2], [FIRST, 0, 2, 0]];
const SCROLLER: &str = ".box { overflow: auto; height: 30px; border: 2px solid; padding: 4px }";

#[test]
fn a_commit_carries_the_highlight_only_when_it_changes() {
    let mut page = Page::new("", Profile::Ios);
    assert_eq!(page.commit(), None);
    page.select(&ACROSS);
    let across = Shown {
        container: HTML,
        scrollers: [op::NONE; 2],
        rects: vec![[10.0, 5.0, 190.0, 10.0], [0.0, 15.0, 20.0, 20.0]],
    };
    assert_eq!(page.commit(), Some(across));
    assert_eq!(page.commit(), None);
    page.select(&[]);
    let cleared = Shown {
        container: HTML,
        scrollers: [op::NONE; 2],
        rects: Vec::new(),
    };
    assert_eq!(page.commit(), Some(cleared));
    assert_eq!(page.commit(), None);
}

#[test]
fn a_highlight_inside_a_scroller_scrolls_with_it() {
    let mut page = Page::new(SCROLLER, Profile::Ios);
    page.select(&INSIDE);
    let inside = page.commit().expect("a highlight");
    assert_eq!((inside.container, inside.scrollers), (BOX, [op::NONE; 2]));
    page.core.set_scroll(BOX, 0.0, 10.0);
    assert_eq!(page.commit(), None);
}

#[test]
fn a_highlight_that_only_reaches_into_a_scroller_stays_on_the_page() {
    let mut page = Page::new(SCROLLER, Profile::Ios);
    page.select(&ACROSS);
    let across = page.commit().expect("a highlight");
    assert_eq!(
        (across.container, across.scrollers),
        (HTML, [op::NONE, BOX])
    );
    page.core.set_scroll(BOX, 0.0, 10.0);
    let scrolled = page.commit().expect("a highlight");
    assert_eq!(scrolled.rects[1][1], across.rects[1][1]);
    assert_eq!(scrolled.rects[1][3], across.rects[1][3] - 10.0);
}

#[test]
fn a_highlight_names_the_innermost_scroller_of_each_end() {
    let css = "body { overflow: auto; height: 100px } .box { overflow: auto; height: 60px } .box > div { overflow: auto; height: 10px }";
    let mut page = Page::new(css, Profile::Ios);
    page.select(&INSIDE);
    let inside = page.commit().expect("a highlight");
    assert_eq!((inside.container, inside.scrollers), (BOX, [5, 7]));
    page.select(&ACROSS);
    let across = page.commit().expect("a highlight");
    assert_eq!(across.scrollers[1], 5);
    assert_ne!(across.container, BOX);
}

#[test]
fn a_highlight_goes_with_the_box_that_moves_without_a_commit() {
    let boxes = [
        ".box { position: fixed; top: 50px; left: 10px }",
        ".box { position: sticky; top: 0 }",
        "@keyframes slide { to { transform: translateX(90px) rotate(90deg) } } .box { animation: slide 1s linear infinite }",
        "@keyframes fade { to { opacity: 0.5 } } .box { animation: fade 1s linear infinite }",
    ];
    for css in boxes {
        let mut page = Page::new(css, Profile::Ios);
        page.core.tick(1000.0);
        page.core.tick(1000.0);
        page.commit();
        page.select(&INSIDE);
        let inside = page.commit().expect("a highlight");
        assert_eq!(inside.container, BOX, "{css}");
        assert_eq!(inside.rects[1], [0.0, 15.0, 20.0, 20.0], "{css}");
        page.core.tick(1400.0);
        page.core.set_scroll(HTML, 0.0, 5.0);
        assert_eq!(page.commit(), None, "{css}");
    }
}

#[test]
fn a_highlight_is_hidden_while_neither_end_can_be_seen() {
    let mut page = Page::new(SCROLLER, Profile::Ios);
    page.select(&[[FIRST, 1, 4, 2], [SECOND, 0, 4, 2], [THIRD, 0, 2, 0]]);
    assert!(!page.commit().expect("a highlight").rects.is_empty());
    let mut page = Page::new(
        ".box { overflow: auto; height: 10px } .box > div { margin: 10px 0 }",
        Profile::Ios,
    );
    page.select(&[[FIRST, 1, 4, 2], [SECOND, 0, 4, 2], [THIRD, 0, 2, 0]]);
    page.core.set_scroll(BOX, 0.0, 40.0);
    assert!(page.commit().is_none_or(|shown| shown.rects.is_empty()));
    let mut page = Page::new(".box { opacity: 0 }", Profile::Ios);
    page.select(&INSIDE);
    assert!(page.commit().is_none_or(|shown| shown.rects.is_empty()));
}

#[test]
fn the_handles_and_the_menu_go_only_when_neither_end_can_be_seen() {
    let ends = [[FIRST, 1, 4, 2], [SECOND, 0, 4, 2], [THIRD, 0, 2, 0]];
    let mut page = Page::new(".box { overflow: auto; height: 20px }", Profile::Ios);
    page.select(&ends);
    page.commit();
    for (y, sees_an_end) in [(0.0, true), (20.0, false), (40.0, true)] {
        page.core.set_scroll(BOX, 0.0, y);
        let expected = if sees_an_end {
            vec![
                [10.0, 25.0 - y, 190.0, 10.0],
                [0.0, 35.0 - y, 200.0, 20.0],
                [0.0, 55.0 - y, 20.0, 20.0],
            ]
        } else {
            Vec::new()
        };
        assert_eq!(page.pieces(&ends), expected, "scrolled by {y}");
    }
}

#[test]
fn a_selection_measures_only_the_lines_it_cuts() {
    const LINES: usize = 1000;
    let mut page = Page::new("", Profile::Ios);
    let text = "aaaa bbbb cccc dddd eeee ffff";
    let strings = vec!["div".to_owned(), text.to_owned()];
    let mut words = Vec::new();
    let mut parts = Vec::new();
    for at in 0..LINES as u32 / 2 {
        let (block, leaf) = (100 + at * 2, 101 + at * 2);
        words.extend([
            op::CREATE_ELEMENT,
            block,
            0,
            op::INSERT,
            BODY,
            block,
            op::NONE,
        ]);
        words.extend([op::CREATE_TEXT, leaf, 1, op::INSERT, block, leaf, op::NONE]);
        parts.push([leaf, 0, text.len() as u32, 2]);
    }
    page.core.apply(&words, &strings).expect("ops apply");
    parts[0][1] = 2;
    page.select(&parts);
    page.commit();
    page.measured.set(0);
    page.core.set_scroll(HTML, 0.0, 10.0);
    page.commit();
    let in_commit = page.measured.replace(0);
    page.pieces(&parts);
    let in_query = page.measured.get();
    assert_eq!([in_commit, in_query], [2, 2], "for {LINES} selected lines");
}

#[test]
fn android_paints_the_highlight_with_the_text() {
    let mut page = Page::new("", Profile::Android);
    page.select(&ACROSS);
    assert_eq!(page.commit(), None);
}
