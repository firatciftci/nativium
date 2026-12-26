use nativium_core::ffi::{
    SnHit, SnHits, SnShown, SnTrack, committed_data, sn_commit_changes, sn_commit_free,
    sn_commit_hits, sn_commit_node_data, sn_commit_stale_captures, sn_commit_tracks,
    sn_core_commit, sn_core_observe, sn_core_resize_from, sn_core_resize_move, sn_core_resizer_at,
    sn_core_touch_action, sn_core_want_hits, sn_hits_at, sn_hits_free, sn_node_data_attribute,
    sn_node_data_clip, sn_node_data_mask, sn_node_data_paint, sn_node_data_release,
    sn_node_data_svg,
};
use std::ffi::c_void;

use nativium_core::ffi::{
    SnCore, SnEnv, SnFont, SnMeasured, SnNode, SnStr, sn_commit_a11y, sn_commit_a11y_full,
    sn_commit_body, sn_commit_keyboard_mode, sn_commit_theme_color, sn_commit_viewport_fit,
    sn_core_a11y_tree, sn_core_animations, sn_core_apply, sn_core_computed, sn_core_free,
    sn_core_hit_test, sn_core_hit_test_surface, sn_core_invalidate_fonts, sn_core_new,
    sn_core_press, sn_core_query, sn_core_rect, sn_core_scroll_size, sn_core_set_env,
    sn_core_set_reader, sn_core_set_scroll, sn_core_set_surface, sn_core_svg_image, sn_core_tick,
    sn_svg_image_free, sn_svg_image_svg,
};
use nativium_core::op;

extern "C" fn measure(context: *mut c_void, text: SnStr, font: *const SnFont) -> SnMeasured {
    let calls = unsafe { &mut *context.cast::<u32>() };
    *calls += 1;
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

fn str_of(text: &str) -> SnStr {
    SnStr {
        ptr: text.as_ptr(),
        len: text.len(),
    }
}

#[test]
fn host_drives_the_core_through_the_c_abi() {
    let strings = [
        "button",
        "Tap",
        "button { background: rgb(255 0 0); border-radius: 4px; } button:active { background: rgb(0 255 0); }",
        "background-color",
        "disabled",
        "",
        "hidden",
    ];
    let words = [
        op::ADD_SHEET,
        1,
        2,
        op::CREATE_ELEMENT,
        2,
        0,
        op::CREATE_TEXT,
        3,
        1,
        op::INSERT,
        2,
        3,
        op::NONE,
        op::INSERT,
        1,
        2,
        op::NONE,
    ];
    let ffi_strings: Vec<SnStr> = strings.iter().map(|text| str_of(text)).collect();
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        sn_core_set_env(
            core,
            SnEnv {
                width: 300.0,
                height: 600.0,
                font_scale: 1.0,
                dark: false,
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
            words.as_ptr(),
            words.len(),
            ffi_strings.as_ptr(),
            ffi_strings.len(),
        ));

        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let button = nodes
            .iter()
            .find(|node| node.id == 2)
            .expect("button rendered");
        assert_eq!(button.background.r, 1.0);
        assert_eq!(button.border_radius, [4.0; 8]);
        assert_eq!(button.parent, 1);
        assert_eq!(
            std::slice::from_raw_parts(button.tag.ptr, button.tag.len),
            b"button"
        );
        assert!(!button.disabled);
        assert_eq!(button.padding, [1.0, 6.0, 1.0, 6.0]);
        assert!(calls > 0);

        let label = nodes.iter().find(|node| node.text.len > 0).expect("label");
        let text = std::slice::from_raw_parts(label.text.ptr, label.text.len);
        assert_eq!(text, b"Tap");
        assert_eq!(label.tag.len, 0);
        assert!(!label.rtl);

        assert_eq!(sn_core_hit_test(core, 8.0 + 4.0, 8.0 + 4.0), 2);
        assert_eq!(sn_core_hit_test(core, 299.0, 599.0), 0);

        sn_core_press(core, 3);
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let pressed = nodes.iter().find(|node| node.id == 2).expect("button");
        assert_eq!(pressed.background.g, 1.0);
        sn_core_press(core, u32::MAX);
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        assert_eq!(nodes.len(), 1);
        assert_eq!(nodes[0].id, 2);
        assert_eq!(changes.removed_count, 0);
        assert_eq!(
            sn_commit_changes(sn_core_commit(core, true, false)).count,
            0
        );

        let value = sn_core_computed(core, 2, str_of(strings[3]));
        let value = std::slice::from_raw_parts(value.ptr, value.len);
        assert_eq!(value, b"rgb(255, 0, 0)");

        let disable = [op::SET_ATTR, 2, 4, 5];
        assert!(sn_core_apply(
            core,
            disable.as_ptr(),
            disable.len(),
            ffi_strings.as_ptr(),
            ffi_strings.len(),
        ));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        assert!(
            nodes
                .iter()
                .find(|node| node.id == 2)
                .expect("button")
                .disabled
        );

        let hide = [op::SET_ATTR, 2, 6, 5];
        assert!(sn_core_apply(
            core,
            hide.as_ptr(),
            hide.len(),
            ffi_strings.as_ptr(),
            ffi_strings.len(),
        ));
        assert_eq!(sn_core_hit_test(core, 8.0 + 4.0, 8.0 + 4.0), 0);
        sn_core_free(core);
    }
}

#[test]
fn checkboxes_keep_native_appearance_under_author_borders() {
    let strings = [
        "input { border: 1px solid rgb(0 0 0); background: rgb(255 255 255); }",
        "input",
        "type",
        "checkbox",
        "text",
    ];
    let words = [
        op::ADD_SHEET,
        1,
        0,
        op::CREATE_ELEMENT,
        2,
        1,
        op::SET_ATTR,
        2,
        2,
        3,
        op::INSERT,
        1,
        2,
        op::NONE,
        op::CREATE_ELEMENT,
        3,
        1,
        op::SET_ATTR,
        3,
        2,
        4,
        op::INSERT,
        1,
        3,
        op::NONE,
    ];
    let ffi_strings: Vec<SnStr> = strings.iter().map(|text| str_of(text)).collect();
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        assert!(sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            ffi_strings.as_ptr(),
            ffi_strings.len(),
        ));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let appearance = |id: u32| {
            nodes
                .iter()
                .find(|node| node.id == id)
                .expect("input rendered")
                .appearance
        };
        assert!(appearance(2));
        assert!(!appearance(3));
        sn_core_free(core);
    }
}

unsafe fn apply(core: *mut SnCore, words: &[u32], strings: &[&str]) -> bool {
    let strings: Vec<SnStr> = strings.iter().map(|text| str_of(text)).collect();
    unsafe {
        sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            strings.as_ptr(),
            strings.len(),
        )
    }
}

#[test]
fn stale_ids_are_ignored_across_the_c_abi() {
    let strings = ["div", "text", "inert", "", "p", "color", "*"];
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        let build = [
            op::CREATE_ELEMENT,
            2,
            0,
            op::CREATE_TEXT,
            3,
            1,
            op::INSERT,
            2,
            3,
            op::NONE,
            op::INSERT,
            1,
            2,
            op::NONE,
            op::CREATE_ELEMENT,
            4,
            4,
            op::INSERT,
            1,
            4,
            op::NONE,
        ];
        assert!(apply(core, &build, &strings));
        sn_commit_free(sn_core_commit(core, true, false));

        let teardown = [
            op::SET_ATTR,
            2,
            2,
            3,
            op::REMOVE_ATTR,
            2,
            2,
            op::REMOVE,
            2,
            op::DESTROY,
            2,
        ];
        assert!(apply(core, &teardown, &strings));
        let late = [
            op::SET_ATTR,
            2,
            2,
            3,
            op::REMOVE_ATTR,
            3,
            2,
            op::SET_STATE,
            2,
            4,
            op::SET_TEXT,
            3,
            1,
            op::SET_NATURAL_SIZE,
            2,
            10,
            10,
            op::SET_INTRINSIC_SIZE,
            2,
            0,
            0,
            0,
        ];
        assert!(apply(core, &late, &strings));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let removed = std::slice::from_raw_parts(changes.removed, changes.removed_count);
        assert!(removed.contains(&2) && removed.contains(&3));

        let mut rect = [0.0f32; 4];
        for id in [2, 3, 99] {
            assert!(!sn_core_rect(core, id, rect.as_mut_ptr()));
            assert!(!sn_core_scroll_size(core, id, rect.as_mut_ptr()));
            assert_eq!(sn_core_hit_test_surface(core, id, 1.0, 1.0), u32::MAX);
            sn_core_set_surface(core, id, 200.0, std::ptr::null());
            sn_core_set_surface(core, id, -1.0, std::ptr::null());
            sn_core_set_scroll(core, id, 0.0, 10.0);
            sn_core_press(core, id);
            sn_core_press(core, u32::MAX);
            assert_eq!(sn_core_computed(core, id, str_of(strings[5])).len, 0);
            assert_eq!(
                sn_node_data_attribute(committed_data(core, id), str_of(strings[2])).len,
                0
            );
            assert_eq!(sn_core_query(core, id, str_of(strings[6])).len, 0);
            assert_eq!(sn_node_data_paint(committed_data(core, id)).layer_count, 0);
            assert_eq!(sn_node_data_svg(committed_data(core, id)).count, 0);
            let image = sn_core_svg_image(core, id, 10.0, 10.0);
            assert_eq!(sn_svg_image_svg(image).count, 0);
            sn_svg_image_free(image);
        }
        sn_core_a11y_tree(core);
        sn_core_set_reader(core, true);
        let commit = sn_core_commit(core, true, false);
        let changes = sn_commit_changes(commit);
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        assert!(nodes.iter().all(|node| node.id != 2 && node.id != 3));
        assert!(sn_commit_a11y_full(commit) && sn_commit_a11y(commit).len > 0);
        sn_commit_free(commit);
        let commit = sn_core_commit(core, true, false);
        assert!(!sn_commit_a11y_full(commit));
        sn_commit_free(commit);
        sn_core_set_reader(core, false);
        let commit = sn_core_commit(core, true, false);
        assert_eq!(sn_commit_a11y(commit).len, 0);
        sn_commit_free(commit);
        sn_core_free(core);
    }
}

#[test]
fn changes_list_a_new_parent_before_its_children() {
    let strings = [
        "p", "first", "div", "label", "input", "type", "checkbox", " Label",
    ];
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        let page = [
            op::CREATE_ELEMENT,
            2,
            0,
            op::CREATE_TEXT,
            3,
            1,
            op::INSERT,
            2,
            3,
            op::NONE,
            op::INSERT,
            1,
            2,
            op::NONE,
        ];
        assert!(apply(core, &page, &strings));
        sn_commit_free(sn_core_commit(core, true, false));

        let checkbox = [
            op::CREATE_ELEMENT,
            4,
            2,
            op::CREATE_ELEMENT,
            5,
            3,
            op::CREATE_ELEMENT,
            6,
            4,
            op::SET_ATTR,
            6,
            5,
            6,
            op::CREATE_TEXT,
            7,
            7,
            op::INSERT,
            5,
            6,
            op::NONE,
            op::INSERT,
            5,
            7,
            op::NONE,
            op::INSERT,
            4,
            5,
            op::NONE,
            op::INSERT,
            1,
            4,
            op::NONE,
        ];
        assert!(apply(core, &checkbox, &strings));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let sent: Vec<u32> = nodes.iter().map(|node| node.id).collect();
        let input = nodes
            .iter()
            .find(|node| node.id == 6)
            .expect("checkbox sent");
        assert_eq!(input.control, 3);
        let parent = sent
            .iter()
            .position(|&id| id == input.parent)
            .expect("parent sent");
        let child = sent.iter().position(|&id| id == 6).expect("child sent");
        assert!(parent < child, "{sent:?}");
        sn_core_free(core);
    }
}

#[test]
fn border_dashes_follow_chromium_gap_selection() {
    use nativium_core::ffi::{SnBorderLine, sn_border_line, sn_rounded_dashes};
    let close = |a: f32, b: f32| (a - b).abs() < 1e-3;
    let rounded = |dotted: bool, thickness: f32| {
        let result = unsafe {
            sn_rounded_dashes(
                dotted,
                thickness,
                [0.0, 0.0, 40.0, 20.0].as_ptr(),
                [10.0; 8].as_ptr(),
                1.0,
            )
        };
        let data = unsafe { std::slice::from_raw_parts(result.data, result.len) }.to_vec();
        let mut pieces = Vec::new();
        let mut rest = data.as_slice();
        while let Some((&count, tail)) = rest.split_first() {
            let (points, next) = tail.split_at(count as usize * 2);
            pieces.push(points.to_vec());
            rest = next;
        }
        (result.kind, pieces)
    };
    let (kind, dashes) = rounded(false, 1.0);
    assert_eq!((kind, dashes.len()), (1, 21));
    let first = &dashes[0];
    assert!(close(first[0], 10.0) && close(first[1], 0.0), "{first:?}");
    assert!(close(first[first.len() - 2], 13.0), "{first:?}");
    assert!(close(dashes[1][0], 15.1), "{:?}", dashes[1]);
    let (kind, dots) = rounded(true, 4.0);
    assert_eq!(kind, 2);
    assert!(dots.iter().all(|dot| dot.len() == 2));
    let line = |dotted: bool, rect: [f32; 4], horizontal: bool, scale: f32| {
        let mut out = SnBorderLine::default();
        let drawn = unsafe { sn_border_line(dotted, rect.as_ptr(), horizontal, scale, &mut out) };
        assert!(drawn);
        out
    };
    let top = line(false, [0.0, 0.0, 119.0 / 2.625, 7.0 / 2.625], true, 2.625);
    assert_eq!(top.kind, 1);
    assert!(close(top.intervals[0] * 2.625, 14.0) && close(top.intervals[1] * 2.625, 7.0));
    assert!(close(top.from[1] * 2.625, 3.5) && close(top.width * 2.625, 7.0));
    let thin = line(false, [0.0, 0.0, 100.0, 1.0], true, 1.0);
    assert!(close(thin.intervals[0], 3.0) && close(thin.intervals[1], 40.0 / 19.0));
    assert!(close(thin.from[1], 0.5));
    let dots = line(true, [0.0, 0.0, 2.0, 28.0], false, 1.0);
    assert_eq!((dots.kind, dots.dot_count), (1, 2));
    assert_eq!(dots.dots, [[0.0, 0.0, 2.0, 2.0], [0.0, 26.0, 2.0, 2.0]]);
    assert!(close(dots.from[1], 3.0) && close(dots.to[1], 25.0) && close(dots.from[0], 1.0));
    let round = line(true, [0.0, 0.0, 100.0, 4.0], true, 1.0);
    assert_eq!((round.kind, round.dot_count), (2, 0));
    assert!(close(round.from[0], 2.0) && close(round.to[0], 98.0));
    assert!(close(round.intervals[1], 7.99), "{round:?}");
    assert_eq!(line(false, [0.0, 0.0, 15.0, 4.0], true, 1.0).kind, 0);
}

fn svg(attributes: &str, body: &str) -> String {
    format!(r#"<svg xmlns="http://www.w3.org/2000/svg" {attributes}>{body}</svg>"#)
}

#[test]
fn svg_images_report_chromium_sizes() {
    use nativium_core::ffi::{SnImageSize, sn_svg_size};
    let size = |data: &[u8]| {
        let mut out = SnImageSize {
            natural_width: 0.0,
            natural_height: 0.0,
            width: 0.0,
            height: 0.0,
            ratio: 0.0,
        };
        let found = unsafe { sn_svg_size(data.as_ptr(), data.len(), &raw mut out) };
        found.then_some([
            out.natural_width,
            out.natural_height,
            out.width,
            out.height,
            out.ratio,
        ])
    };
    let shape = r#"<rect width="24" height="24"/>"#;
    let cases: [(&str, [f32; 5]); 13] = [
        (r#"width="40" height="20""#, [40.0, 20.0, 40.0, 20.0, 2.0]),
        (
            r#"width="40" height="20" viewBox="0 0 10 10""#,
            [40.0, 20.0, 40.0, 20.0, 2.0],
        ),
        (r#"viewBox="0 0 100 50""#, [300.0, 150.0, -1.0, -1.0, 2.0]),
        (r#"viewBox="0 0 50 100""#, [75.0, 150.0, -1.0, -1.0, 0.5]),
        (r#"viewBox="0 0 24 24""#, [150.0, 150.0, -1.0, -1.0, 1.0]),
        ("", [300.0, 150.0, -1.0, -1.0, 0.0]),
        (r#"width="40""#, [40.0, 150.0, 40.0, -1.0, 0.0]),
        (
            r#"width="40" viewBox="0 0 100 50""#,
            [40.0, 20.0, 40.0, -1.0, 2.0],
        ),
        (
            r#"height="40" viewBox="0 0 100 50""#,
            [80.0, 40.0, -1.0, 40.0, 2.0],
        ),
        (
            r#"width="50%" height="100%" viewBox="0 0 100 50""#,
            [300.0, 150.0, -1.0, -1.0, 2.0],
        ),
        (r#"width="1in" height="2em""#, [96.0, 32.0, 96.0, 32.0, 3.0]),
        (r#"width="0" height="10""#, [0.0, 10.0, 0.0, 10.0, 0.0]),
        (
            r#"width="10.6" height="20.4""#,
            [11.0, 20.0, 10.6, 20.4, 10.6 / 20.4],
        ),
    ];
    for (attributes, expected) in cases {
        assert_eq!(
            size(svg(attributes, shape).as_bytes()),
            Some(expected),
            "{attributes}"
        );
    }
    assert_eq!(
        size(br#"<svg xmlns="http://www.w3.org/2000/svg" width="10"><rect"#),
        None
    );
    assert_eq!(size(br#"<svg width="10" height="20"></svg>"#), None);
    assert_eq!(size(b"\x89PNG\r\n\x1a\n"), None);
    assert_eq!(size(b""), None);
}

#[test]
fn svg_images_draw_into_their_concrete_object_size() {
    use nativium_core::ffi::sn_svg_render;
    let halves = r#"<rect width="20" height="20" fill="red"/><rect x="20" width="20" height="20" fill="blue"/>"#;
    let render = |attributes: &str, viewport: [f32; 2], pixels: [u32; 2]| {
        let data = svg(attributes, halves);
        let mut target = vec![0_u8; (pixels[0] * pixels[1] * 4) as usize];
        let drawn = unsafe {
            sn_svg_render(
                data.as_ptr(),
                data.len(),
                viewport[0],
                viewport[1],
                pixels[0],
                pixels[1],
                target.as_mut_ptr(),
            )
        };
        assert!(drawn, "{attributes}");
        move |x: u32, y: u32| {
            let at = ((y * pixels[0] + x) * 4) as usize;
            match target[at..at + 4] {
                [255, 0, 0, 255] => 'r',
                [0, 0, 255, 255] => 'b',
                [0, 0, 0, 0] => '.',
                _ => '?',
            }
        }
    };
    let letterboxed = render(r#"viewBox="0 0 40 20""#, [100.0, 100.0], [100, 100]);
    assert_eq!(
        [(25, 10), (25, 50), (75, 50), (75, 90)].map(|(x, y)| letterboxed(x, y)),
        ['.', 'r', 'b', '.']
    );
    let sharp = render(r#"viewBox="0 0 40 20""#, [100.0, 100.0], [300, 300]);
    assert_eq!(
        [(75, 30), (75, 150), (225, 150), (225, 270)].map(|(x, y)| sharp(x, y)),
        ['.', 'r', 'b', '.']
    );
    let stretched = render(
        r#"viewBox="0 0 40 20" preserveAspectRatio="none""#,
        [100.0, 100.0],
        [100, 100],
    );
    assert_eq!(
        [(25, 5), (75, 95)].map(|(x, y)| stretched(x, y)),
        ['r', 'b']
    );
    let sliced = render(
        r#"width="40" height="20" viewBox="0 0 40 20" preserveAspectRatio="xMinYMin slice""#,
        [100.0, 100.0],
        [100, 100],
    );
    assert_eq!([(10, 90), (90, 90)].map(|(x, y)| sliced(x, y)), ['r', 'r']);
    let scaled = render(r#"width="40" height="20""#, [80.0, 80.0], [80, 80]);
    assert_eq!([(20, 70), (60, 70)].map(|(x, y)| scaled(x, y)), ['r', 'b']);
    let partial = render(r#"width="40""#, [80.0, 100.0], [80, 100]);
    assert_eq!(
        [(30, 10), (50, 10), (30, 50)].map(|(x, y)| partial(x, y)),
        ['r', 'b', '.']
    );
    let bare = render("", [100.0, 60.0], [200, 120]);
    assert_eq!(
        [(30, 30), (50, 30), (90, 30), (30, 50)].map(|(x, y)| bare(x, y)),
        ['r', 'b', '.', '.']
    );
    let mut target = [0_u8; 4];
    let text = b"not an svg";
    assert!(!unsafe {
        sn_svg_render(
            text.as_ptr(),
            text.len(),
            1.0,
            1.0,
            1,
            1,
            target.as_mut_ptr(),
        )
    });
}

#[test]
fn svg_images_lay_out_and_fit_like_chromium() {
    let strings = [
        "div",
        "style",
        "width: 200px",
        "img",
        "src",
        "a.svg",
        "display: block; width: 100px; height: 100px; object-fit: none",
        "display: block; width: 100px; height: 100px; object-fit: cover",
        "display: block; width: 100px; height: 100px",
    ];
    let ratio_only = [-1.0_f32, -1.0, 2.0].map(f32::to_bits);
    let mut words = vec![
        op::CREATE_ELEMENT,
        2,
        0,
        op::SET_ATTR,
        2,
        1,
        2,
        op::INSERT,
        1,
        2,
        op::NONE,
    ];
    for (id, style) in [(3, None), (4, Some(6)), (5, Some(7)), (6, Some(8))] {
        words.extend([op::CREATE_ELEMENT, id, 3, op::SET_ATTR, id, 4, 5]);
        if let Some(style) = style {
            words.extend([op::SET_ATTR, id, 1, style]);
        }
        words.extend([
            op::INSERT,
            2,
            id,
            op::NONE,
            op::SET_NATURAL_SIZE,
            id,
            300,
            150,
            op::SET_INTRINSIC_SIZE,
            id,
            ratio_only[0],
            ratio_only[1],
            ratio_only[2],
        ]);
    }
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        assert!(apply(core, &words, &strings));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let fitted = |id: u32| {
            nodes
                .iter()
                .find(|node| node.id == id)
                .map(|node| node.image_rect)
        };
        let mut rect = [0.0_f32; 4];
        assert!(sn_core_rect(core, 3, rect.as_mut_ptr()));
        assert_eq!(rect[2..], [200.0, 100.0]);
        assert_eq!(fitted(4), Some([0.0, 25.0, 100.0, 50.0]));
        assert_eq!(fitted(5), Some([-50.0, 0.0, 200.0, 100.0]));
        assert_eq!(fitted(6), Some([0.0, 0.0, 100.0, 100.0]));
        sn_core_free(core);
    }
}

#[test]
fn foreign_object_svgs_send_runs_and_groups_to_the_host() {
    let strings = [
        "svg",
        "width",
        "100",
        "height",
        "50",
        "rect",
        "x",
        "10",
        "fill",
        "red",
        "foreignObject",
        "40",
        "g",
        "opacity",
        "0.5",
        "circle",
        "cx",
        "cy",
        "r",
        "5",
        "div",
        "http://www.w3.org/2000/svg",
        "defs",
        "clipPath",
        "id",
        "c",
        "clip-path",
        "url(#c)",
        "45",
        "mask",
        "m",
        "url(#m)",
        "white",
    ];
    let s = |text: &str| {
        strings
            .iter()
            .position(|item| *item == text)
            .expect("string") as u32
    };
    let mut words = Vec::new();
    let mut element = |id: u32, parent: u32, tag: &str, attrs: &[(&str, &str)]| {
        if tag == "div" {
            words.extend([op::CREATE_ELEMENT, id, s(tag)]);
        } else {
            words.extend([
                op::CREATE_ELEMENT_NS,
                id,
                s(tag),
                s("http://www.w3.org/2000/svg"),
            ]);
        }
        for (name, value) in attrs {
            words.extend([op::SET_ATTR, id, s(name), s(value)]);
        }
        words.extend([op::INSERT, parent, id, op::NONE]);
    };
    element(2, 1, "svg", &[("width", "100"), ("height", "50")]);
    element(
        3,
        2,
        "rect",
        &[
            ("x", "10"),
            ("width", "10"),
            ("height", "10"),
            ("fill", "red"),
        ],
    );
    element(
        4,
        2,
        "g",
        &[
            ("opacity", "0.5"),
            ("clip-path", "url(#c)"),
            ("mask", "url(#m)"),
        ],
    );
    element(5, 4, "foreignObject", &[("width", "40"), ("height", "40")]);
    element(6, 5, "div", &[]);
    element(
        7,
        4,
        "circle",
        &[("cx", "40"), ("cy", "40"), ("r", "5"), ("fill", "red")],
    );
    element(8, 2, "defs", &[]);
    element(9, 8, "clipPath", &[("id", "c")]);
    element(10, 9, "rect", &[("width", "45"), ("height", "45")]);
    element(11, 8, "mask", &[("id", "m")]);
    element(
        12,
        11,
        "rect",
        &[("width", "45"), ("height", "45"), ("fill", "white")],
    );
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        assert!(apply(core, &words, &strings));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let node = |id: u32| nodes.iter().find(|node| node.id == id).expect("sent");
        assert_eq!(node(2).svg, 0);
        assert_eq!(node(4).opacity, 0.5);
        assert_eq!(node(4).parent, 2);
        assert_eq!(node(5).parent, 4);
        let runs: Vec<&SnNode> = nodes.iter().filter(|node| node.svg != 0).collect();
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].parent, 2);
        assert_eq!(runs[1].parent, 4);
        assert!(runs[0].index < node(4).index);
        assert!(node(5).index < runs[1].index);
        assert_eq!([runs[0].x, runs[0].y, runs[0].height], [9.0, 0.0, 11.0]);
        let drawn = sn_node_data_svg(committed_data(core, runs[0].id));
        assert_eq!(drawn.key, runs[0].svg);
        let commands = std::slice::from_raw_parts(drawn.commands, drawn.count);
        assert_eq!(commands.len(), 1);
        assert_eq!(commands[0].path.transform, [1.0, 0.0, 0.0, 1.0, -9.0, 0.0]);
        let hit = sn_core_hit_test(core, 40.0 + 8.0, 40.0 + 8.0);
        assert_eq!(hit, 7);
        assert_ne!(node(4).clip, 0);
        assert_eq!(node(5).clip, 0);
        let clip = sn_node_data_clip(committed_data(core, 4));
        assert_eq!(
            std::slice::from_raw_parts(clip.levels, clip.level_count),
            [1]
        );
        let path = &std::slice::from_raw_parts(clip.paths, clip.count)[0];
        assert_eq!(
            std::slice::from_raw_parts(path.points, path.point_count * 2),
            [0.0, 0.0, 45.0, 0.0, 45.0, 45.0, 0.0, 45.0]
        );
        assert_eq!(path.transform, [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        assert_ne!(node(4).mask, 0);
        assert_eq!(node(5).mask, 0);
        assert_eq!(sn_node_data_mask(committed_data(core, 5)).width, 0);
        let mask = sn_node_data_mask(committed_data(core, 4));
        assert_eq!(
            mask.rect.map(|value| (value * 10.0).round()),
            [-50.0, -50.0, 550.0, 550.0]
        );
        let (width, height) = (mask.width as usize, mask.height as usize);
        let alpha = std::slice::from_raw_parts(mask.alpha, width * height);
        assert_eq!(alpha[0], 0);
        assert_eq!(alpha[height / 2 * width + width / 2], 255);
        assert_eq!(sn_core_hit_test(core, 43.0 + 8.0, 43.0 + 8.0), 7);
        assert_eq!(sn_core_hit_test(core, 46.0 + 8.0, 40.0 + 8.0), 2);
        sn_core_free(core);
    }
}

#[test]
fn boxes_snap_to_device_pixels_from_their_exact_position() {
    let strings = [
        "div",
        "style",
        "position: absolute; left: 0.2px; top: 0.2px; width: 10px; height: 10px",
        "margin: 0.2px; width: 5.1px; height: 5.1px",
        "body { margin: 0 }",
    ];
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        sn_core_set_env(
            core,
            SnEnv {
                width: 300.0,
                height: 600.0,
                font_scale: 1.0,
                dark: false,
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
                scale: 2.625,
            },
        );
        let page = [
            op::ADD_SHEET,
            1,
            4,
            op::CREATE_ELEMENT,
            2,
            0,
            op::SET_ATTR,
            2,
            1,
            2,
            op::CREATE_ELEMENT,
            3,
            0,
            op::SET_ATTR,
            3,
            1,
            3,
            op::INSERT,
            2,
            3,
            op::NONE,
            op::INSERT,
            1,
            2,
            op::NONE,
        ];
        assert!(apply(core, &page, &strings));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let device = |id: u32| {
            let node = nodes.iter().find(|node| node.id == id).expect("sent");
            [node.x, node.y, node.width, node.height].map(|value| value * 2.625)
        };
        let close = |found: [f32; 4], expected: [f32; 4]| {
            assert!(
                found
                    .iter()
                    .zip(expected)
                    .all(|(found, expected)| (found - expected).abs() < 1e-3),
                "{found:?} != {expected:?}"
            );
        };
        close(device(2), [1.0, 1.0, 26.0, 26.0]);
        close(device(3), [0.0, 0.0, 13.0, 13.0]);
        sn_core_free(core);
    }
}

#[test]
fn column_fragments_snap_from_their_exact_position() {
    let strings = [
        "div",
        "style",
        "position: absolute; left: 4px; top: 0; width: 300px; height: 40px; columns: 3; column-gap: 8px",
        "border: 3px solid; padding: 4px; height: 100px",
        "body { margin: 0 }",
    ];
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        sn_core_set_env(
            core,
            SnEnv {
                width: 411.0,
                height: 600.0,
                font_scale: 1.0,
                dark: false,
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
                scale: 2.625,
            },
        );
        let page = [
            op::ADD_SHEET,
            1,
            4,
            op::CREATE_ELEMENT,
            2,
            0,
            op::SET_ATTR,
            2,
            1,
            2,
            op::CREATE_ELEMENT,
            3,
            0,
            op::SET_ATTR,
            3,
            1,
            3,
            op::INSERT,
            2,
            3,
            op::NONE,
            op::INSERT,
            1,
            2,
            op::NONE,
        ];
        assert!(apply(core, &page, &strings));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let mut columns: Vec<[f32; 2]> = nodes
            .iter()
            .filter(|node| node.parent == 2)
            .map(|node| [node.x * 2.625, node.width * 2.625])
            .collect();
        columns.sort_by(|a, b| a[0].total_cmp(&b[0]));
        let rounded: Vec<[f32; 2]> = columns
            .iter()
            .map(|column| column.map(|value| (value * 1000.0).round() / 1000.0))
            .collect();
        assert_eq!(rounded, vec![[0.0, 248.0], [269.0, 249.0], [539.0, 248.0]]);
        sn_core_free(core);
    }
}

#[test]
fn groove_and_double_borders_pick_their_style_in_device_pixels() {
    let strings = [
        "div",
        "style",
        "border: 1px groove rgb(0 0 255); width: 10px; height: 10px",
        "border: 1.2px double rgb(0 0 255); width: 10px; height: 10px",
        "border: 1px double rgb(0 0 255); width: 10px; height: 10px",
    ];
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        sn_core_set_env(
            core,
            SnEnv {
                width: 300.0,
                height: 600.0,
                font_scale: 1.0,
                dark: false,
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
                scale: 2.625,
            },
        );
        let mut page = Vec::new();
        for (id, style) in [(2, 2), (3, 3), (4, 4)] {
            page.extend([
                op::CREATE_ELEMENT,
                id,
                0,
                op::SET_ATTR,
                id,
                1,
                style,
                op::INSERT,
                1,
                id,
                op::NONE,
            ]);
        }
        assert!(apply(core, &page, &strings));
        let changes = sn_commit_changes(sn_core_commit(core, true, false));
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let style = |id: u32| {
            nodes
                .iter()
                .find(|node| node.id == id)
                .expect("sent")
                .border_style
        };
        assert_eq!([style(2), style(3), style(4)], [[4; 4], [3; 4], [0; 4]]);
        sn_core_free(core);
    }
}

#[test]
fn a_live_capture_goes_stale_when_a_wrapped_inline_inside_it_changes() {
    let strings = [
        "div",
        "id",
        "a",
        "span",
        "#a { view-transition-name: a; width: 50px } span { background: blue } .x { color: red }",
        "class",
        "x",
        "aa bb cc dd",
    ];
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        let build = [
            op::ADD_SHEET,
            1,
            4,
            op::CREATE_ELEMENT,
            2,
            0,
            op::SET_ATTR,
            2,
            1,
            2,
            op::CREATE_ELEMENT,
            3,
            3,
            op::CREATE_TEXT,
            4,
            7,
            op::INSERT,
            3,
            4,
            op::NONE,
            op::INSERT,
            2,
            3,
            op::NONE,
            op::INSERT,
            1,
            2,
            op::NONE,
        ];
        assert!(apply(core, &build, &strings));
        sn_commit_free(sn_core_commit(core, true, false));
        for step in ["transitionBegin", "transitionCapture", "transitionStart"] {
            let body = format!(r#"{{"op":"{step}"}}"#);
            sn_core_animations(core, str_of(&body));
        }
        sn_commit_free(sn_core_commit(core, true, false));
        sn_core_tick(core, 50.0);
        sn_commit_free(sn_core_commit(core, true, false));
        assert!(apply(core, &[op::SET_ATTR, 3, 5, 6], &strings));
        sn_core_tick(core, 66.0);
        let commit = sn_core_commit(core, true, false);
        let changes = sn_commit_changes(commit);
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        assert!(nodes.iter().any(|node| node.id & 0x8000_0000 != 0));
        let ids = sn_commit_stale_captures(commit);
        assert_eq!(std::slice::from_raw_parts(ids.ptr, ids.len), [2]);
        sn_core_free(core);
    }
}

#[test]
fn a_view_transition_refreshes_a_live_capture_only_when_its_element_changes() {
    let strings = [
        "div",
        "id",
        "a",
        "span",
        "#a { view-transition-name: a } .x { color: red }",
        "class",
        "x",
        "text",
    ];
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        let build = [
            op::ADD_SHEET,
            1,
            4,
            op::CREATE_ELEMENT,
            2,
            0,
            op::SET_ATTR,
            2,
            1,
            2,
            op::CREATE_ELEMENT,
            3,
            3,
            op::CREATE_TEXT,
            4,
            7,
            op::INSERT,
            3,
            4,
            op::NONE,
            op::INSERT,
            2,
            3,
            op::NONE,
            op::INSERT,
            1,
            2,
            op::NONE,
        ];
        assert!(apply(core, &build, &strings));
        sn_commit_free(sn_core_commit(core, true, false));
        for step in ["transitionBegin", "transitionCapture", "transitionStart"] {
            let body = format!(r#"{{"op":"{step}"}}"#);
            sn_core_animations(core, str_of(&body));
        }
        sn_commit_free(sn_core_commit(core, true, false));
        let stale = |core: *mut SnCore| {
            let commit = sn_core_commit(core, true, false);
            let ids = sn_commit_stale_captures(commit);
            let out = std::slice::from_raw_parts(ids.ptr, ids.len).to_vec();
            sn_commit_free(commit);
            out
        };
        sn_core_tick(core, 50.0);
        assert_eq!(stale(core), Vec::<u32>::new());
        assert!(apply(core, &[op::SET_ATTR, 3, 5, 6], &strings));
        sn_core_tick(core, 66.0);
        assert_eq!(stale(core), vec![2]);
        sn_core_tick(core, 83.0);
        assert_eq!(stale(core), Vec::<u32>::new());
        sn_core_free(core);
    }
}

struct Reentrant {
    core: *mut SnCore,
    reenter: Option<unsafe extern "C" fn(*mut SnCore)>,
    fonts: u32,
}

unsafe extern "C" fn update(core: *mut SnCore) {
    unsafe { sn_commit_changes(sn_core_commit(core, true, false)) };
}

extern "C" fn reentrant_measure(
    context: *mut c_void,
    text: SnStr,
    font: *const SnFont,
) -> SnMeasured {
    let host = unsafe { &mut *context.cast::<Reentrant>() };
    if text.len == 0 {
        host.fonts += 1;
        if let Some(reenter) = host.reenter {
            unsafe { reenter(host.core) };
        }
    }
    let mut calls = 0u32;
    measure((&raw mut calls).cast(), text, font)
}

fn reenter_from_measure(reenter: unsafe extern "C" fn(*mut SnCore)) -> [u32; 2] {
    let strings = [
        "p",
        "span",
        "b",
        "x",
        "p { font-size: 10px } span { font-size: 20px } b { font-size: 30px }",
    ];
    let mut host = Reentrant {
        core: std::ptr::null_mut(),
        reenter: None,
        fonts: 0,
    };
    unsafe {
        let core = sn_core_new((&raw mut host).cast(), reentrant_measure, None);
        host.core = core;
        let build = [
            op::ADD_SHEET,
            1,
            4,
            op::CREATE_ELEMENT,
            2,
            0,
            op::CREATE_TEXT,
            3,
            3,
            op::INSERT,
            2,
            3,
            op::NONE,
            op::CREATE_ELEMENT,
            4,
            1,
            op::CREATE_TEXT,
            5,
            3,
            op::INSERT,
            4,
            5,
            op::NONE,
            op::CREATE_ELEMENT,
            6,
            2,
            op::CREATE_TEXT,
            7,
            3,
            op::INSERT,
            6,
            7,
            op::NONE,
            op::INSERT,
            1,
            2,
            op::NONE,
            op::INSERT,
            1,
            4,
            op::NONE,
            op::INSERT,
            1,
            6,
            op::NONE,
        ];
        assert!(apply(core, &build, &strings));
        host.reenter = Some(reenter);
        assert!(sn_commit_changes(sn_core_commit(core, true, false)).count > 0);
        host.reenter = None;
        let first = host.fonts;
        assert!(first >= 3);
        sn_commit_free(sn_core_commit(core, true, false));
        sn_core_free(core);
        [first, host.fonts]
    }
}

#[test]
fn a_measure_that_invalidates_fonts_defers_the_reset_until_layout_ends() {
    let [first, after] = reenter_from_measure(sn_core_invalidate_fonts);
    assert!(after > first);
}

#[test]
fn a_measure_that_updates_the_core_skips_the_nested_update() {
    let [first, after] = reenter_from_measure(update);
    assert_eq!(after, first);
}

#[test]
fn a_commit_owns_what_it_points_to_after_the_core_moves_on() {
    let strings = [
        "div",
        "style",
        "width: 40px; height: 20px; box-shadow: 0 0 4px red; background: linear-gradient(red, blue)",
        "Hello",
        "aria-label",
        "Card",
        "width: 60px; height: 20px; box-shadow: 0 0 4px red; background: linear-gradient(red, blue)",
        "left: 0",
    ];
    let ffi_strings: Vec<SnStr> = strings.iter().map(|text| str_of(text)).collect();
    let apply = |core: *mut SnCore, words: &[u32]| unsafe {
        sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            ffi_strings.as_ptr(),
            ffi_strings.len(),
        )
    };
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        assert!(apply(
            core,
            &[
                op::CREATE_ELEMENT,
                2,
                0,
                op::SET_ATTR,
                2,
                1,
                2,
                op::SET_ATTR,
                2,
                4,
                5,
                op::CREATE_TEXT,
                3,
                3,
                op::INSERT,
                2,
                3,
                op::NONE,
                op::INSERT,
                1,
                2,
                op::NONE,
            ],
        ));
        let first = sn_core_commit(core, true, false);
        let changes = sn_commit_changes(first);
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let index = nodes.iter().position(|node| node.id == 2).expect("box");
        let card = sn_commit_node_data(first, index);
        let label = sn_node_data_attribute(card, str_of("aria-label"));
        assert_eq!(std::slice::from_raw_parts(label.ptr, label.len), b"Card");
        let paint = sn_node_data_paint(card);
        assert_eq!(paint.shadow_count, 1);
        assert_eq!(paint.layer_count, 1);
        assert_eq!(nodes[index].width, 40.0);

        assert!(apply(core, &[op::SET_ATTR, 2, 1, 6, op::SET_ATTR, 2, 4, 7]));
        let second = sn_core_commit(core, true, false);
        let moved = std::slice::from_raw_parts(
            sn_commit_changes(second).nodes,
            sn_commit_changes(second).count,
        );
        assert_eq!(
            moved.iter().find(|node| node.id == 2).expect("box").width,
            60.0
        );
        assert_eq!(nodes[index].width, 40.0);
        assert_eq!(
            std::slice::from_raw_parts(nodes[index].tag.ptr, nodes[index].tag.len),
            b"div"
        );
        sn_commit_free(second);
        sn_core_free(core);

        assert_eq!(std::slice::from_raw_parts(label.ptr, label.len), b"Card");
        let layers = std::slice::from_raw_parts(paint.layers, paint.layer_count);
        assert_eq!(layers[0].stop_count, 2);
        sn_commit_free(first);
        assert_eq!(sn_node_data_paint(card).shadow_count, 1);
        sn_node_data_release(card);
    }
}

#[test]
fn a_commit_shares_the_parts_whose_keys_did_not_change() {
    let strings = [
        "div",
        "style",
        "width: 40px; height: 20px; box-shadow: 0 0 4px red",
        "title",
        "a",
        "b",
    ];
    let ffi_strings: Vec<SnStr> = strings.iter().map(|text| str_of(text)).collect();
    let apply = |core: *mut SnCore, words: &[u32]| unsafe {
        sn_core_apply(
            core,
            words.as_ptr(),
            words.len(),
            ffi_strings.as_ptr(),
            ffi_strings.len(),
        )
    };
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        assert!(apply(
            core,
            &[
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
                1,
                2,
                op::NONE,
            ],
        ));
        sn_commit_free(sn_core_commit(core, true, false));
        let before = sn_node_data_paint(committed_data(core, 2)).shadows;
        assert!(apply(core, &[op::SET_ATTR, 2, 3, 5]));
        let commit = sn_core_commit(core, true, false);
        assert!(
            std::slice::from_raw_parts(
                sn_commit_changes(commit).nodes,
                sn_commit_changes(commit).count
            )
            .iter()
            .any(|node| node.id == 2)
        );
        let title = sn_node_data_attribute(committed_data(core, 2), str_of("title"));
        assert_eq!(std::slice::from_raw_parts(title.ptr, title.len), b"b");
        assert_eq!(sn_node_data_paint(committed_data(core, 2)).shadows, before);
        sn_commit_free(commit);
        sn_core_free(core);
    }
}

static INVALIDATED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

unsafe extern "C" fn invalidate_once(core: *mut SnCore) {
    if !INVALIDATED.swap(true, std::sync::atomic::Ordering::Relaxed) {
        unsafe { sn_core_invalidate_fonts(core) };
    }
}

#[test]
fn texts_survive_a_font_swap_during_the_commit() {
    let words_text: Vec<String> = (0..24)
        .map(|index| format!("Words of line {index}"))
        .collect();
    let mut strings: Vec<&str> = vec!["div", "div { text-decoration: underline; }"];
    strings.extend(words_text.iter().map(String::as_str));
    let mut words = vec![op::ADD_SHEET, 1, 1];
    for index in 0..words_text.len() as u32 {
        let element = 2 + 2 * index;
        words.extend([
            op::CREATE_ELEMENT,
            element,
            0,
            op::CREATE_TEXT,
            element + 1,
            2 + index,
            op::INSERT,
            element,
            element + 1,
            op::NONE,
            op::INSERT,
            1,
            element,
            op::NONE,
        ]);
    }
    let mut host = Reentrant {
        core: std::ptr::null_mut(),
        reenter: None,
        fonts: 0,
    };
    unsafe {
        let core = sn_core_new((&raw mut host).cast(), reentrant_measure, None);
        host.core = core;
        assert!(apply(core, &words, &strings));
        host.reenter = Some(invalidate_once);
        let commit = sn_core_commit(core, true, false);
        host.reenter = None;
        let changes = sn_commit_changes(commit);
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let mut texts: Vec<String> = nodes
            .iter()
            .filter(|node| node.text.len > 0)
            .map(|node| {
                String::from_utf8_lossy(std::slice::from_raw_parts(node.text.ptr, node.text.len))
                    .into_owned()
            })
            .collect();
        texts.sort();
        let mut expected = words_text.clone();
        expected.sort();
        assert!(host.fonts > 0 && INVALIDATED.load(std::sync::atomic::Ordering::Relaxed));
        assert_eq!(texts, expected);
        sn_commit_free(commit);
        sn_core_free(core);
    }
}

struct Swapping {
    core: *mut SnCore,
    swapped: bool,
}

extern "C" fn swapping_measure(
    context: *mut c_void,
    text: SnStr,
    font: *const SnFont,
) -> SnMeasured {
    let host = unsafe { &mut *context.cast::<Swapping>() };
    let scale = if host.swapped { 2.0 } else { 1.0 };
    if text.len > 0 && !host.swapped {
        host.swapped = true;
        unsafe { sn_core_invalidate_fonts(host.core) };
    }
    let mut calls = 0u32;
    let measured = measure((&raw mut calls).cast(), text, font);
    SnMeasured {
        width: measured.width * scale,
        ..measured
    }
}

#[test]
fn a_commit_settles_a_font_swap_before_it_collects_frames() {
    let words_text = ["one", "two", "six", "ten"];
    let mut strings = vec!["div", "div { font-size: 10px; width: max-content; }"];
    strings.extend(words_text);
    let mut words = vec![op::ADD_SHEET, 1, 1];
    for index in 0..words_text.len() as u32 {
        let element = 2 + 2 * index;
        words.extend([
            op::CREATE_ELEMENT,
            element,
            0,
            op::CREATE_TEXT,
            element + 1,
            2 + index,
            op::INSERT,
            element,
            element + 1,
            op::NONE,
            op::INSERT,
            1,
            element,
            op::NONE,
        ]);
    }
    let mut host = Swapping {
        core: std::ptr::null_mut(),
        swapped: false,
    };
    unsafe {
        let core = sn_core_new((&raw mut host).cast(), swapping_measure, None);
        host.core = core;
        assert!(apply(core, &words, &strings));
        let commit = sn_core_commit(core, true, false);
        let changes = sn_commit_changes(commit);
        let nodes = std::slice::from_raw_parts(changes.nodes, changes.count);
        let widths: Vec<f32> = nodes
            .iter()
            .filter(|node| node.text.len > 0)
            .map(|node| node.width)
            .collect();
        assert!(host.swapped);
        assert_eq!(widths, vec![60.0; 4]);
        sn_commit_free(commit);
        sn_core_free(core);
    }
}

#[test]
fn a_core_made_on_one_thread_updates_on_another() {
    let mut calls = 0u32;
    let core = unsafe { sn_core_new((&raw mut calls).cast(), measure, None) } as usize;
    std::thread::spawn(move || unsafe {
        let core = core as *mut SnCore;
        sn_commit_free(sn_core_commit(core, true, false));
        sn_core_free(core);
    })
    .join()
    .expect("the other thread updates the core");
}

#[test]
fn a_commit_keeps_the_viewport_mode_it_was_made_with() {
    let strings = [
        "meta",
        "name",
        "viewport",
        "content",
        "viewport-fit=cover, interactive-widget=resizes-content",
        "viewport-fit=contain",
    ];
    unsafe {
        let mut calls = 0u32;
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        let build = [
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
            1,
            2,
            op::NONE,
        ];
        assert!(apply(core, &build, &strings));
        let first = sn_core_commit(core, true, false);
        assert!(apply(core, &[op::SET_ATTR, 2, 3, 5], &strings));
        let second = sn_core_commit(core, true, false);
        sn_core_free(core);
        assert_eq!(sn_commit_viewport_fit(first), 2);
        assert_eq!(sn_commit_keyboard_mode(first), 1);
        assert_eq!(sn_commit_viewport_fit(second), 1);
        assert_eq!(sn_commit_keyboard_mode(second), 0);
        sn_commit_free(first);
        sn_commit_free(second);
    }
}

#[test]
fn a_commit_names_the_first_body_of_the_page() {
    let strings = ["body", "div"];
    unsafe {
        let mut calls = 0u32;
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        let body_after = |words: &[u32]| {
            assert!(apply(core, words, &strings));
            let commit = sn_core_commit(core, true, false);
            let body = sn_commit_body(commit);
            sn_commit_free(commit);
            body
        };
        assert_eq!(body_after(&[]), 1);
        let second = [op::CREATE_ELEMENT, 2, 0, op::INSERT, 0, 2, op::NONE];
        assert_eq!(body_after(&second), 1);
        assert_eq!(body_after(&[op::REMOVE, 1]), 2);
        let inner = [op::CREATE_ELEMENT, 3, 1, op::INSERT, 0, 3, 2];
        assert_eq!(body_after(&inner), 2);
        assert_eq!(body_after(&[op::INSERT, 3, 1, op::NONE]), 2);
        assert_eq!(body_after(&[op::REMOVE, 2]), u32::MAX);
        assert_eq!(body_after(&[op::INSERT, 0, 1, op::NONE]), 1);
        sn_core_free(core);
    }
}

#[test]
fn a_commit_keeps_the_theme_color_it_was_made_with() {
    let strings = [
        "meta",
        "name",
        "theme-color",
        "content",
        "#ff0000",
        "#0000ff",
    ];
    unsafe {
        let mut calls = 0u32;
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        let build = [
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
            1,
            2,
            op::NONE,
        ];
        let bare = sn_core_commit(core, true, false);
        assert!(apply(core, &build, &strings));
        let first = sn_core_commit(core, true, false);
        assert!(apply(core, &[op::SET_ATTR, 2, 3, 5], &strings));
        let second = sn_core_commit(core, true, false);
        sn_core_free(core);
        let parts = |commit| {
            let color = sn_commit_theme_color(commit);
            [color.r, color.g, color.b, color.a]
        };
        assert_eq!(parts(bare)[3], 0.0);
        assert_eq!(parts(first), [1.0, 0.0, 0.0, 1.0]);
        assert_eq!(parts(second), [0.0, 0.0, 1.0, 1.0]);
        sn_commit_free(bare);
        sn_commit_free(first);
        sn_commit_free(second);
    }
}

const AT_REST: SnShown = SnShown {
    scrollers: std::ptr::null(),
    offsets: std::ptr::null(),
    scroller_count: 0,
    played: std::ptr::null(),
    transforms: std::ptr::null(),
    played_count: 0,
};

struct Playing {
    node: u32,
    scroller: u32,
    begin: f64,
    period: f64,
    times: Vec<f32>,
    values: Vec<f32>,
}

impl Playing {
    fn of(track: &SnTrack) -> Self {
        let count = track.count as usize;
        assert_eq!(track.property, 0);
        Self {
            node: track.node,
            scroller: track.scroller,
            begin: track.begin,
            period: track.period,
            times: unsafe { std::slice::from_raw_parts(track.times, count) }.to_vec(),
            values: unsafe { std::slice::from_raw_parts(track.values, count * 9) }.to_vec(),
        }
    }

    fn at(&self, position: f64) -> [f32; 9] {
        let phase = ((position - self.begin) / self.period) as f32;
        let index = self
            .times
            .windows(2)
            .position(|pair| pair[0] <= phase && phase <= pair[1])
            .expect("inside the period");
        let share = (phase - self.times[index]) / (self.times[index + 1] - self.times[index]);
        std::array::from_fn(|component| {
            let from = self.values[index * 9 + component];
            from + (self.values[(index + 1) * 9 + component] - from) * share
        })
    }
}

#[test]
fn a_commit_answers_hit_tests_where_its_tracks_have_moved_the_boxes() {
    let strings = [
        "div",
        "class",
        "@keyframes go { from { transform: translateX(0) } to { transform: translateX(200px) scale(1.5) } } @keyframes sink { to { transform: translateY(900px) } } div { position: absolute; left: 0; width: 50px; height: 50px } .timed { top: 0; animation: go 10s linear infinite } .inner { left: 60px; top: 0 } .scroller { top: 200px; width: 100px; height: 400px; overflow: scroll } .long { height: 1000px } .driven { top: 0; animation: sink linear both; animation-timeline: scroll() }",
        "timed",
        "inner",
        "scroller",
        "long",
        "driven",
        "[{\"op\":\"events\"}]",
    ];
    let mut words = vec![op::ADD_SHEET, 1, 2];
    for (id, class, parent) in [(2, 3, 1), (3, 4, 2), (4, 5, 1), (5, 6, 4), (6, 7, 4)] {
        words.extend([op::CREATE_ELEMENT, id, 0]);
        words.extend([op::SET_ATTR, id, 1, class]);
        words.extend([op::INSERT, parent, id, op::NONE]);
    }
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        sn_core_set_env(
            core,
            SnEnv {
                width: 400.0,
                height: 700.0,
                font_scale: 1.0,
                dark: false,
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
                scale: 2.625,
            },
        );
        assert!(apply(core, &words, &strings));
        sn_core_want_hits(core);
        sn_core_tick(core, 1000.0);
        let commit = sn_core_commit(core, true, true);
        let hits = sn_commit_hits(commit);
        assert!(!hits.is_null());
        let list = sn_commit_tracks(commit);
        let tracks: Vec<Playing> = std::slice::from_raw_parts(list.tracks, list.count)
            .iter()
            .map(Playing::of)
            .collect();
        assert_eq!(
            tracks.iter().map(|track| track.node).collect::<Vec<_>>(),
            [2, 6]
        );
        sn_commit_free(commit);
        sn_core_animations(core, str_of(strings[8]));
        let timed = |now: f64| ((now - 1000.0) / 50.0) as f32 + 25.0;
        let mut now = 1000.0;
        for scroll in [0.0f32, 120.0, 500.0] {
            now += 3000.0;
            let played: Vec<u32> = tracks.iter().map(|track| track.node).collect();
            let transforms: Vec<f32> = tracks
                .iter()
                .flat_map(|track| {
                    track.at(if track.scroller == 4 {
                        f64::from(scroll)
                    } else {
                        now
                    })
                })
                .collect();
            let offsets = [0.0, scroll];
            let shown = SnShown {
                scrollers: [4].as_ptr(),
                offsets: offsets.as_ptr(),
                scroller_count: 1,
                played: played.as_ptr(),
                transforms: transforms.as_ptr(),
                played_count: played.len(),
            };
            sn_core_set_scroll(core, 4, 0.0, scroll);
            sn_core_tick(core, now);
            sn_core_observe(core, now);
            let mut found = Vec::new();
            for (x, y) in (0..40)
                .flat_map(|column| (0..70).map(move |row| (column, row)))
                .map(|(column, row)| (column as f32 * 10.0 + 4.7, row as f32 * 10.0 + 4.7))
            {
                let target = sn_hits_at(hits, u32::MAX, x, y, shown).target;
                assert_eq!(
                    target,
                    sn_core_hit_test(core, x, y),
                    "{x}, {y} at {now}, scrolled by {scroll}"
                );
                found.push(target);
            }
            assert!([2, 3, 5, 6].iter().all(|id| found.contains(id)));
            assert_eq!(
                sn_hits_at(hits, u32::MAX, timed(now), 25.0, shown).target,
                2
            );
            assert_eq!(sn_hits_at(hits, u32::MAX, 5.0, 25.0, shown).target, 0);
        }
        sn_hits_free(hits);
        sn_core_free(core);
    }
}

#[test]
fn a_resize_drag_keeps_the_element_it_began_on() {
    let strings = [
        "div",
        "class",
        "div { position: absolute; left: 0; width: 100px; height: 100px; overflow: hidden; resize: both } .first { top: 0 } .second { top: 200px; height: 60px } .far { top: 400px } .near { top: 40px; height: 60px }",
        "first",
        "second",
        "far",
        "near",
    ];
    let mut words = vec![op::ADD_SHEET, 1, 2];
    for (id, class) in [(2, 3), (3, 4)] {
        words.extend([op::CREATE_ELEMENT, id, 0]);
        words.extend([op::SET_ATTR, id, 1, class]);
        words.extend([op::INSERT, 1, id, op::NONE]);
    }
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        assert!(apply(core, &words, &strings));
        sn_core_want_hits(core);
        let commit = sn_core_commit(core, true, false);
        let hits = sn_commit_hits(commit);
        sn_commit_free(commit);
        let found = sn_hits_at(hits, u32::MAX, 95.0, 95.0, AT_REST).resizer;
        assert_eq!(found, 2);
        assert!(apply(
            core,
            &[op::SET_ATTR, 2, 1, 5, op::SET_ATTR, 3, 1, 6],
            &strings
        ));
        assert_eq!(sn_core_resizer_at(core, u32::MAX, 95.0, 95.0), 3);
        assert!(sn_core_resize_from(core, found, 95.0, 95.0));
        let mut size = [0.0; 2];
        assert!(sn_core_resize_move(core, 115.0, 105.0, size.as_mut_ptr()));
        assert_eq!(size, [120.0, 110.0]);
        assert!(apply(core, &[op::REMOVE, 2], &strings));
        assert!(!sn_core_resize_from(core, found, 95.0, 95.0));
        assert!(!sn_core_resize_move(core, 115.0, 105.0, size.as_mut_ptr()));
        sn_hits_free(hits);
        sn_core_free(core);
    }
}

#[test]
fn a_commit_answers_hit_tests_without_the_core() {
    let strings = [
        "div",
        "class",
        "div { position: absolute; left: 0; width: 100px; height: 100px } .scroller { top: 0; overflow: scroll; touch-action: pan-y } .first { top: 0 } .second { top: 100px } .resizable { top: 200px; overflow: hidden; resize: both; touch-action: none }",
        "scroller",
        "first",
        "second",
        "resizable",
        "hidden",
        "",
    ];
    let mut words = vec![op::ADD_SHEET, 1, 2];
    for (id, class, parent) in [(2, 3, 1), (3, 4, 2), (4, 5, 2), (5, 6, 1)] {
        words.extend([op::CREATE_ELEMENT, id, 0]);
        words.extend([op::SET_ATTR, id, 1, class]);
        words.extend([op::INSERT, parent, id, op::NONE]);
    }
    let mut calls = 0u32;
    unsafe {
        let core = sn_core_new((&raw mut calls).cast(), measure, None);
        sn_core_set_env(
            core,
            SnEnv {
                width: 300.0,
                height: 600.0,
                font_scale: 1.0,
                dark: false,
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
                scale: 2.625,
            },
        );
        assert!(apply(core, &words, &strings));
        let commit = sn_core_commit(core, true, false);
        assert!(sn_commit_hits(commit).is_null());
        sn_commit_free(commit);

        sn_core_want_hits(core);
        let taken = |core: *mut SnCore| {
            let commit = sn_core_commit(core, true, false);
            let hits = sn_commit_hits(commit);
            sn_commit_free(commit);
            hits
        };
        let at = |hits: *const SnHits, x: f32, y: f32, scroll: f32| {
            sn_hits_at(
                hits,
                u32::MAX,
                x,
                y,
                SnShown {
                    scrollers: [2].as_ptr(),
                    offsets: [0.0, scroll].as_ptr(),
                    scroller_count: 1,
                    ..AT_REST
                },
            )
        };
        let before = taken(core);
        assert!(!before.is_null());
        assert!(taken(core).is_null());
        let hit = |target, resizer, touch_action| SnHit {
            target,
            resizer,
            touch_action,
        };
        let [pan_y, none] = [2, 5].map(|id| sn_core_touch_action(core, id));
        assert_ne!(pan_y, none);
        assert_eq!(at(before, 10.0, 90.0, 0.0), hit(3, u32::MAX, pan_y));
        assert_eq!(at(before, 10.0, 90.0, 50.0), hit(4, u32::MAX, pan_y));
        assert_eq!(at(before, 10.0, 210.0, 0.0), hit(5, u32::MAX, none));
        assert_eq!(at(before, 95.0, 295.0, 0.0), hit(5, 5, none));
        assert_eq!(sn_core_resizer_at(core, u32::MAX, 95.0, 295.0), 5);
        assert_eq!(at(before, 1000.0, 10.0, 0.0).target, u32::MAX);
        assert_eq!(sn_hits_at(before, 4, 10.0, 10.0, AT_REST).target, u32::MAX);

        assert!(apply(core, &[op::SET_ATTR, 5, 7, 8], &strings));
        let after = taken(core);
        assert_eq!(at(after, 10.0, 210.0, 0.0).target, 0);
        assert_eq!(at(before, 10.0, 210.0, 0.0).target, 5);
        sn_core_free(core);
        assert_eq!(at(before, 10.0, 90.0, 50.0).target, 4);
        sn_hits_free(before);
        sn_hits_free(after);
        sn_hits_free(std::ptr::null_mut());
    }
}
